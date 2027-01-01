"""星桥小队对讲。只有明确的 radio_set 授权才会创建采集流。
每源保留身份、代次、源序号和采样时刻。输入原幅传到星桥，接收端按 20 ms 混音。
"""
from __future__ import annotations
import base64
import os
import re
import struct
import threading
import time

from .radio_mixer import SourceMixer, SAMPLE_RATE, FRAME_SAMPLES, FRAME_BYTES, FRAME_MS


def loopback_frame(seq):
    # 仅隔离自测使用，不读取设备。稳定低幅样本便于测量增益。
    return struct.pack("<160h", *(int(((i+seq) % 32-16)*60) for i in range(FRAME_SAMPLES)))


def normalized_name(name):
    return re.sub(r"\s+", " ", str(name).replace("（", "(").replace("）", ")")).strip().casefold()


def api_rank(api):
    api = api.upper()
    for i, key in enumerate(("WASAPI", "DIRECTSOUND", "MME", "WDM")):
        if key in api:
            return i
    return 4


def primary_devices(rows):
    """跨 API 驱动合并，同一 API 中的真同名端点用序号区分。保留高级列表。"""
    grouped = {}
    ordinals = {}
    aliases = re.compile(r"sound mapper|primary sound|primary sound capture|主声音驱动|主声音捕获|声音映射器|立体声混音|stereo mix|loopback", re.I)
    for row in rows:
        if row.get("kind") not in ("in", "out") or not row.get("active", True):
            continue
        if aliases.search(row["name"]):
            continue
        name = normalized_name(row["name"])
        api_key = (row["kind"], name, row["api"])
        i = ordinals[api_key] = ordinals.get(api_key, 0) + 1
        key = (row["kind"], name, i)
        score = (not row["default"], api_rank(row["api"]), row["id"])
        if key not in grouped or score < grouped[key][0]:
            grouped[key] = (score, dict(row))
    visible = []
    for (kind, name, i), (_, row) in grouped.items():
        # MME 可能截断长设备名，只在唯一长名称匹配时合并。
        if row["api"].upper().endswith("MME") and len(name) >= 30:
            matches = [v[1] for (k, n, j), v in grouped.items() if k == kind and i == j and n != name and n.startswith(name)]
            if len(matches) == 1:
                if row["default"]:
                    matches[0]["default"] = True
                continue
        if i > 1:
            row["displayName"] = row["name"] + f" ({i})"
        visible.append(row)
    return sorted(visible, key=lambda r: (r["kind"], not r["default"], api_rank(r["api"]), r["name"], r["id"]))


def resample(data: bytes, src_count: int, dst_count: int, in_channels=1, out_channels=1) -> bytes:
    """适配仅支持系统原生采样率的声卡；仅队内音频使用。"""
    if src_count == dst_count and in_channels == out_channels == 1:
        return data
    import numpy as np
    x = np.frombuffer(data, dtype="<i2").astype(np.float64).reshape(src_count, in_channels).mean(axis=1)
    if dst_count < src_count:
        edges = np.linspace(0, src_count, dst_count+1)
        areas = np.interp(edges, np.arange(src_count+1), np.r_[0., x.cumsum()])
        out = np.diff(areas) * dst_count / src_count
    else:
        out = np.interp(np.arange(dst_count)*src_count/dst_count, np.arange(src_count), x)
    if out_channels > 1:
        out = np.repeat(out, out_channels)
    return np.clip(np.rint(out), -32768, 32767).astype("<i2").tobytes()


class RadioAudio:
    def __init__(self, on_frame=None, on_error=None):
        self._on_frame = on_frame
        self._on_error = on_error
        self._lock = threading.RLock()
        self._input_lock = threading.Lock()
        self._output_lock = threading.Lock()
        self._stop = threading.Event()
        self._wake = threading.Event()
        self._in_stream = self._out_stream = None
        self.loopback = os.environ.get("SB_SQUAD_RADIO_LOOPBACK") == "1"
        self._sd = None
        self._devices = []
        self._formats = {}
        self._active = {"in": None, "out": None}
        self._names = {"in": "", "out": ""}
        self._desired_names = {"in": "", "out": ""}
        self._selected = {"in": "", "out": ""}
        self._errors = {"in": "", "out": ""}
        self._blocked = set()
        self.capture_enabled = self.playback_enabled = self.capturing = False
        self._epoch = self._stream = ""
        self._lease = 0
        self.txFrames = self.rxFrames = self.dropFrames = 0
        self._mixer = SourceMixer()
        self._mixer.configure("", 0, [], {}, 100)
        self._last_probe = -1e9
        self._threads = [
            threading.Thread(target=self._capture_loop, daemon=True, name="SquadCapture"),
            threading.Thread(target=self._playback_loop, daemon=True, name="SquadPlayback"),
        ]
        for thread in self._threads:
            thread.start()

    def _format(self, idx, dev, kind):
        channels = int(dev.get("max_input_channels" if kind == "in" else "max_output_channels", 0))
        check = self._sd.check_input_settings if kind == "in" else self._sd.check_output_settings
        if channels < 1:
            return None
        for rate in dict.fromkeys((SAMPLE_RATE, int(dev.get("default_samplerate", 0) or 0), 48000, 44100)):
            if not 8000 <= rate <= 192000 or rate % 50:
                continue
            for count in range(1, min(2, channels)+1):
                try:
                    check(device=idx, channels=count, samplerate=rate, dtype="int16")
                    return rate, count
                except Exception:
                    continue
        return None

    def _enumerate(self):
        if self.loopback:
            return ([{"id": "lb-"+k, "kind": k, "api": "test", "name": "隔离模拟"+("麦克风" if k=="in" else "扬声器"),
                      "default": True} for k in ("in", "out")], {})
        if self._sd is None:
            import sounddevice
            self._sd = sounddevice
        devices = self._sd.query_devices()
        hosts = self._sd.query_hostapis()
        defaults = self._sd.default.device
        rows, formats = [], {}
        for idx, dev in enumerate(devices):
            api = str(hosts[dev.get("hostapi", 0)].get("name") or "")
            name = str(dev.get("name") or "").strip()
            if not name:
                continue
            for i, kind in enumerate(("in", "out")):
                fmt = self._format(idx, dev, kind)
                if not fmt:
                    continue
                formats[kind, str(idx)] = fmt
                rows.append({"id": str(idx), "kind": kind, "api": api, "name": name,
                             "default": idx == defaults[i]})
        return rows, formats

    def _probe(self, force=False):
        with self._lock:
            now = time.monotonic()
            if not force and now - self._last_probe < 5:
                return
            self._last_probe = now
            try:
                rows, formats = self._enumerate()
            except Exception:
                rows, formats = [], {}
            self._devices, self._formats = rows, formats
            for k in ("in", "out"):
                selected = self._selected[k]
                desired_name = self._desired_names[k]
                device = next((x for x in rows if x["kind"] == k and
                               (x["id"] == selected if selected else x["default"])), None)
                if device and desired_name and selected and normalized_name(device["name"]) != normalized_name(desired_name):
                    device = None
                idx = device["id"] if device else None
                name = device["name"] if device else ""
                if ((self._active[k] is not None and (idx != self._active[k] or name != self._names[k])) and
                        (self.capture_enabled if k=="in" else self.playback_enabled)):
                    self._blocked.add(k)
                    if k == "in":
                        self.capture_enabled = False
                    else:
                        self.playback_enabled = False
                    self._error(k, "电脑音频设备已变化，已停止使用，请重新选择。")
                self._active[k], self._names[k] = idx, name
                if k not in self._blocked:
                    self._errors[k] = "" if idx else ("未检测到可用麦克风，请检查权限和音频驱动。" if k=="in" else "未检测到可用扬声器，请检查连接。")
            if not rows and self._sd is None:
                self._errors["in"] = "音频运行环境不可用，请检查 sounddevice 和声卡驱动。"
                self._errors["out"] = ""

    def list_devices(self):
        self._probe(force=True)
        with self._lock:
            rows = list(self._devices)
            main = rows if self.loopback else primary_devices(rows)
            default_id = lambda kind: next((x["id"] for x in main if x["kind"] == kind and x["default"]), "")
            return {"ok": bool(rows), "devices": main, "advancedDevices": rows,
                    "defaultMic": default_id("in"), "defaultSpeaker": default_id("out"),
                    "micDevice": self._selected["in"], "speakerDevice": self._selected["out"],
                    "micDeviceName": self._names["in"], "speakerDeviceName": self._names["out"],
                    "message": " ".join(v for v in self._errors.values() if v)}

    def _ok(self, kind):
        return self._active[kind] is not None and kind not in self._blocked

    def status(self):
        self._probe()
        with self._lock:
            return {"available": self._ok("in") or self._ok("out"),
                    "captureOk": self._ok("in"), "playbackOk": self._ok("out"),
                    "capturing": self.capturing, "micDevice": self._selected["in"],
                    "speakerDevice": self._selected["out"], "micDeviceName": self._names["in"],
                    "speakerDeviceName": self._names["out"], "message": " ".join(v for v in self._errors.values() if v),
                    "txFrames": self.txFrames, "txBytes": self.txFrames*FRAME_BYTES,
                    "rxFrames": self.rxFrames, "rxBytes": self.rxFrames*FRAME_BYTES,
                    "dropFrames": self.dropFrames+self._mixer.rejected, "sources": self._mixer.stats()}

    def _error(self, kind, text):
        self._errors[kind] = text
        if self._on_error:
            self._on_error("capture_failed" if kind == "in" else "playback_failed", text)

    def _close(self, kind):
        attr = "_in_stream" if kind == "in" else "_out_stream"
        lock = self._input_lock if kind == "in" else self._output_lock
        with lock:
            stream = getattr(self, attr)
            setattr(self, attr, None)
            if stream is not None:
                try:
                    stream.abort()
                except Exception:
                    pass
                try:
                    stream.close()
                except Exception:
                    pass
        if kind == "in":
            with self._lock:
                self.capturing = False

    def set_config(self, cfg):
        """停止命令完成后才答复 Node，旧音频端在交接期间不得继续发送。"""
        epoch, lease, stream = str(cfg.get("epoch") or ""), int(cfg.get("lease") or 0), str(cfg.get("stream") or "")
        with self._lock:
            previous_epoch = self._epoch
            change = (self._epoch, self._lease) != (epoch, lease)
            mic, spk = str(cfg.get("micDevice") or ""), str(cfg.get("speakerDevice") or "")
            changed_in, changed_out = mic != self._selected["in"], spk != self._selected["out"]
            close_in = change or changed_in or not cfg.get("capture") or self._stream != stream
            close_out = change or changed_out or not cfg.get("playback")
            if close_in:
                self.capture_enabled = False
            if close_out:
                self.playback_enabled = False
                self._mixer.sources.clear()
            self._epoch, self._lease, self._stream = epoch, lease, stream
            self._selected = {"in": mic, "out": spk}
            self._desired_names = {"in": str(cfg.get("micDeviceLabel") or ""), "out": str(cfg.get("speakerDeviceLabel") or "")}
            if changed_in or cfg.get("selectMic"):
                self._blocked.discard("in")
            if changed_out or cfg.get("selectSpeaker"):
                self._blocked.discard("out")
            self._mixer.configure(epoch, lease, cfg.get("members") or [], cfg.get("mix") or {}, cfg.get("speakerVolume", 100))
        if close_in:
            self._close("in")
        if close_out:
            self._close("out")
        self._probe(force=changed_in or changed_out or bool(previous_epoch != epoch) or bool(cfg.get("selectMic") or cfg.get("selectSpeaker")))
        with self._lock:
            self.capture_enabled = bool(epoch and lease and stream and cfg.get("capture") is True and self._ok("in"))
            self.playback_enabled = bool(epoch and lease and cfg.get("playback") is True and self._ok("out"))
        self._wake.set()
        return self.status()

    def _ensure_stream(self, kind, device, fmt):
        attr = "_in_stream" if kind == "in" else "_out_stream"
        stream = getattr(self, attr)
        if stream is None:
            rate, count = fmt
            cls = self._sd.RawInputStream if kind == "in" else self._sd.RawOutputStream
            stream = cls(samplerate=rate, channels=count, dtype="int16", blocksize=rate//50, device=int(device))
            setattr(self, attr, stream)
            stream.start()
        return stream

    def _capture_loop(self):
        deadline = time.monotonic()
        while not self._stop.is_set():
            with self._lock:
                enabled = self.capture_enabled and self._ok("in")
                lease, stream = self._lease, self._stream
                device = self._active["in"]
                fmt = self._formats.get(("in", device))
            if not enabled:
                if self._in_stream is not None:
                    self._close("in")
                self._wake.wait(0.1)
                self._wake.clear()
                deadline = time.monotonic()
                continue
            try:
                if self.loopback:
                    pcm = loopback_frame(self.txFrames + 1)
                else:
                    with self._input_lock:
                        with self._lock:
                            if not self.capture_enabled or lease != self._lease or stream != self._stream:
                                continue
                        rate, channels = fmt
                        audio = self._ensure_stream("in", device, fmt)
                        data, overflowed = audio.read(rate//50)
                        pcm = resample(data, rate//50, FRAME_SAMPLES, channels)
                        if overflowed:
                            self.dropFrames += 1
                with self._lock:
                    if not self.capture_enabled or lease != self._lease or stream != self._stream:
                        continue
                    self.capturing = True
                    self.txFrames += 1
                if self._on_frame:
                    self._on_frame(base64.b64encode(pcm).decode("ascii"), lease, stream)
                if self.loopback:
                    deadline = max(time.monotonic(), deadline + FRAME_MS/1000)
                    self._stop.wait(max(0, deadline-time.monotonic()))
            except Exception:
                with self._lock:
                    self.capture_enabled = False
                    self._blocked.add("in")
                    self._error("in", "麦克风打开或采集失败，请检查权限、占用和设备选择。")
                self._close("in")

    def play(self, frame: dict):
        with self._lock:
            if not self.playback_enabled or not self._ok("out"):
                self.dropFrames += 1
                return False
            return self._mixer.push(frame)

    def _playback_loop(self):
        deadline = time.monotonic()
        while not self._stop.is_set():
            deadline += FRAME_MS/1000
            with self._lock:
                enabled = self.playback_enabled and self._ok("out")
                device = self._active["out"]
                fmt = self._formats.get(("out", device))
                lease = self._lease
                data = self._mixer.render() if enabled else None
            if not enabled and self._out_stream is not None:
                self._close("out")
            if data is not None:
                try:
                    if not self.loopback:
                        with self._output_lock:
                            with self._lock:
                                if not self.playback_enabled or self._lease != lease:
                                    continue
                            rate, channels = fmt
                            audio = self._ensure_stream("out", device, fmt)
                            audio.write(resample(data, FRAME_SAMPLES, rate//50, 1, channels))
                    self.rxFrames += 1
                except Exception:
                    with self._lock:
                        self.playback_enabled = False
                        self._blocked.add("out")
                        self._error("out", "扬声器打开或播放失败，请检查占用和设备选择。")
                    self._close("out")
            now = time.monotonic()
            if now-deadline > 0.1:
                deadline = now
            self._stop.wait(max(0, deadline-now))

    def stop(self):
        with self._lock:
            self.capture_enabled = self.playback_enabled = False
            self._mixer.sources.clear()
        self._stop.set()
        self._wake.set()
        for thread in self._threads:
            if thread is not threading.current_thread():
                thread.join(timeout=0.45)
        self._close("in")
        self._close("out")

