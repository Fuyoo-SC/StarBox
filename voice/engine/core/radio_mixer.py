"""小队音频逐源排队、去重和混音。无设备依赖，不持久化音频。"""
from __future__ import annotations

import base64
from collections import deque
from dataclasses import dataclass, field
import struct
import time

SAMPLE_RATE = 8000
FRAME_SAMPLES = 160
FRAME_BYTES = 320
FRAME_MS = 20
PREFILL_MS = 90
REORDER_MS = 100
PER_SOURCE_LIMIT = 60
MAX_AGE_MS = 1200
_FMT = "<160h"


def volume(value, default=100):
    if not isinstance(value, (int, float)) or isinstance(value, bool) or not 0 <= value <= 200:
        return default
    return round(value)


def mix_pcm(inputs: list[tuple[bytes, int]], master: int = 100) -> bytes:
    """每名玩家先按个人增益混入宽整数累加器，再应用总增益，只在输出时饱和。"""
    acc = [0] * FRAME_SAMPLES
    for pcm, gain in inputs:
        if gain == 0 or len(pcm) != FRAME_BYTES:
            continue
        samples = struct.unpack(_FMT, pcm)
        for i, value in enumerate(samples):
            acc[i] += value * gain
    return struct.pack(_FMT, *(max(-32768, min(32767, int(v * master / 10000))) for v in acc))


def apply_gain(data, gain):
    return mix_pcm([(data, volume(gain))])


@dataclass
class Segment:
    stream: str
    ready_at: float
    next_seq: int = 0
    gap_since: float = -1
    last_played: float = -1
    frames: dict = field(default_factory=dict)


@dataclass
class Source:
    max_at: int = 0
    queued: int = 0
    retired: deque = field(default_factory=lambda: deque(maxlen=128))
    segments: deque = field(default_factory=deque)
    stats: dict = field(default_factory=lambda: dict(
        received=0, enqueued=0, duplicate=0, late=0, missing=0, overflow=0, reset=0,
        played=0, muted=0, peakQueue=0, peakDelayMs=0
    ))

    def feed(self, stream: str, seq: int, sample_at: int, pcm: bytes, now: float):
        self.stats["received"] += 1
        tail = self.segments[-1] if self.segments else None
        if tail is None or stream != tail.stream:
            if stream in self.retired or sample_at < self.max_at:
                self.stats["late"] += 1
                return False
            # 快速松按后新段从 1 开始。保留前一段已接收的尾音，仍拒绝迟到的旧流。
            if tail is not None:
                self.retired.append(tail.stream)
                if not tail.frames:
                    self.segments.pop()
            tail = Segment(stream, now + PREFILL_MS)
            self.segments.append(tail)
        if seq in tail.frames:
            self.stats["duplicate"] += 1
            return False
        if seq < tail.next_seq:
            self.stats["late"] += 1
            return False
        if not tail.frames and tail.last_played >= 0 and now - tail.last_played > PREFILL_MS:
            tail.ready_at = now + PREFILL_MS
        tail.frames[seq] = (pcm, now)
        self.queued += 1
        self.max_at = max(self.max_at, sample_at)
        if self.queued > PER_SOURCE_LIMIT:
            first = self.segments[0]
            oldest = min(first.frames)
            del first.frames[oldest]
            first.next_seq = oldest + 1
            self.queued -= 1
            if not first.frames and len(self.segments) > 1:
                self.segments.popleft()
            self.stats["overflow"] += 1
        self.stats["enqueued"] += 1
        self.stats["peakQueue"] = max(self.stats["peakQueue"], self.queued)
        return True

    def take(self, now: float):
        while self.segments:
            segment = self.segments[0]
            if not segment.frames:
                if len(self.segments) == 1:
                    return None
                self.segments.popleft()
                continue
            if now < segment.ready_at:
                return None
            seq = min(segment.frames)
            pcm, arrival = segment.frames[seq]
            expired = now - arrival > MAX_AGE_MS
            if not expired and segment.next_seq and seq > segment.next_seq:
                if segment.gap_since < 0:
                    segment.gap_since = now
                if now - segment.gap_since < REORDER_MS and len(segment.frames) < 32:
                    return None
                self.stats["missing"] += seq - segment.next_seq
            del segment.frames[seq]
            self.queued -= 1
            segment.next_seq = seq + 1
            segment.gap_since = -1
            if not segment.frames and len(self.segments) > 1:
                self.segments.popleft()
            if expired:
                self.stats["late"] += 1
                continue
            segment.last_played = now
            self.stats["peakDelayMs"] = max(self.stats["peakDelayMs"], round(now-arrival))
            self.stats["played"] += 1
            return pcm
        return None


class SourceMixer:
    """调用方持有同一把锁。仅接收当前房间及已授权成员。"""
    def __init__(self):
        self.epoch = ""
        self.lease = 0
        self.members = set()
        self.sources = {}
        self.gains = {}
        self.master = 100
        self.rejected = 0

    def configure(self, epoch: str, lease: int, members, mix, master):
        if self.epoch != epoch or self.lease != lease:
            self.sources.clear()
        self.epoch, self.lease = epoch, lease
        self.members = set(members[:7])
        self.gains = {key: (0 if value.get("muted") is True else volume(value.get("volume")))
                      for key, value in mix.items() if key in self.members and isinstance(value, dict)}
        self.master = volume(master)
        for key in set(self.sources)-self.members:
            del self.sources[key]

    def push(self, frame, now=None, wall=None):
        if now is None:
            now = time.monotonic() * 1000
        if wall is None:
            wall = time.time() * 1000
        key, stream = frame.get("from"), frame.get("stream")
        seq, stamp = frame.get("seq"), frame.get("at")
        pcm = frame.get("pcm")
        if (not isinstance(key, str) or key not in self.members or not self.epoch
                or frame.get("epoch") != self.epoch or frame.get("lease") != self.lease
                or not isinstance(stream, str) or not 1 <= len(stream) <= 96
                or type(seq) is not int or not 0 < seq < 2**53
                or type(stamp) is not int or abs(wall-stamp) > MAX_AGE_MS
                or not isinstance(pcm, str) or len(pcm) != 428):
            self.rejected += 1
            return False
        try:
            raw = base64.b64decode(pcm, validate=True)
            if len(raw) != FRAME_BYTES:
                raise ValueError()
        except (TypeError, ValueError):
            self.rejected += 1
            return False
        if key not in self.sources:
            self.sources[key] = Source()
        return self.sources[key].feed(stream, seq, stamp, raw, now)

    def render(self, now=None):
        if now is None:
            now = time.monotonic() * 1000
        inputs = []
        for key, track in self.sources.items():
            pcm = track.take(now)
            if pcm is None:
                continue
            gain = self.gains.get(key, 100)
            if gain == 0 or self.master == 0:
                track.stats["muted"] += 1
            inputs.append((pcm, gain))
        return mix_pcm(inputs, self.master) if inputs else None

    def stats(self):
        return {key: {**t.stats, "queue": t.queued} for key, t in self.sources.items()}

