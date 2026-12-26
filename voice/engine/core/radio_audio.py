"""StarBox 17.0.6Beta 小队 · 对讲机（Radio）音频模块
===========================================================================
由 voice/starvoice_worker.py 在内部使用（不开新端口，不复用 PTT 热键路径）：

  - 采集：PCM s16le 单声道 8000 Hz，20 ms/帧（160 样本 = 320 字节），音量按 micVolume(0..200%) 缩放；
  - 播放：收到对端帧后按 speakerVolume(0..200%) 缩放播放，队列上限 10 帧（≈200 ms），满了丢最旧的，防止堆积延迟；
  - 设备缺失 / sounddevice 不可用时绝不崩溃：available=false + 可读 message，语音播报与 PTT 不受影响；
  - 离线自测：环境变量 SB_SQUAD_RADIO_LOOPBACK=1 时不碰真实声卡，采集线程产生确定性测试帧，
    播放线程只计数（rxFrames / rxBytes / rxFirstHex），供 tools/squad-selftest.js 验证三条链路转发；
  - 不打印、不落盘任何音频内容。
"""
from __future__ import annotations

import array
import base64
import os
import queue
import struct
import sys
import threading
import time

SAMPLE_RATE = 8000
FRAME_SAMPLES = 160
FRAME_BYTES = 320          # 20 ms · s16le · mono
QUEUE_MAX_FRAMES = 10      # ≈200 ms 缓冲上限

# 回环自测帧：前 8 字节 = b"SBRD" + u32le(seq)，其余为确定性填充
LOOPBACK_MAGIC = b"SBRD"
LOOPBACK_FIRST_HEX = "5342524401000000"


def _short(exc, limit: int = 72) -> str:
    s = str(exc or "").strip().replace("\n", " ")
    return s[:limit]


def apply_gain(pcm: bytes, volume: int) -> bytes:
    """int16le 采样按 volume%（0..200）线性缩放并饱和；100% 原样返回。"""
    if not pcm or volume == 100:
        return pcm
    usable = len(pcm) - (len(pcm) % 2)
    if usable <= 0:
        return pcm
    arr = array.array("h")
    arr.frombytes(pcm[:usable])
    if sys.byteorder != "little":
        arr.byteswap()
    g = max(0, min(200, int(volume))) / 100.0
    for i in range(len(arr)):
        v = int(arr[i] * g)
        if v > 32767:
            v = 32767
        elif v < -32768:
            v = -32768
        arr[i] = v
    if sys.byteorder != "little":
        arr.byteswap()
    return arr.tobytes()


def loopback_frame(seq: int) -> bytes:
    header = struct.pack("<4sI", LOOPBACK_MAGIC, int(seq) & 0xFFFFFFFF)
    body = bytes(((i * 7 + seq * 13) & 0xFF) for i in range(FRAME_BYTES - len(header)))
    return header + body


class RadioAudio:
    def __init__(self, on_frame=None, on_error=None):
        """on_frame(b64: str) 采集到一帧时回调；on_error(code: str, message: str) 设备异常时回调。"""
        self._on_frame = on_frame
        self._on_error = on_error
        self._lock = threading.RLock()
        self.loopback = os.environ.get("SB_SQUAD_RADIO_LOOPBACK") == "1"

        self.capture_enabled = False   # Node 侧决定：vox&micOn 或 ptt 按住中（且未被语音识别挂起）
        self.capturing = False
        self.mic_volume = 100
        self.speaker_volume = 100

        self.available = False
        self.capture_ok = False
        self.playback_ok = False
        self.message = ""
        self.device = ""
        # v4：用户选择的设备（空串 = 跟随系统默认；否则为 sounddevice 设备索引字符串）
        self.mic_device = ""
        self.speaker_device = ""
        self._mic_ok = False
        self._spk_ok = False
        self._pd = None            # 已解析的 sounddevice 模块

        self.txFrames = 0
        self.txBytes = 0
        self.rxFrames = 0
        self.rxBytes = 0
        self.dropFrames = 0
        self.txFirstHex = ""
        self.rxFirstHex = ""
        self._tx_seq = 0
        self._lb_next = None

        self._cap_wake = threading.Event()
        self._stop = threading.Event()
        self._q: "queue.Queue[bytes]" = queue.Queue(maxsize=QUEUE_MAX_FRAMES)
        self._sd = None
        self._in_stream = None
        self._out_stream = None
        self._capture_thread = None
        self._play_thread = None

        self._probe()
        self._start_threads()

    # ------------------------------------------------------------------ 设备探测
    def _probe(self) -> None:
        if self.loopback:
            self.available = True
            self.capture_ok = True
            self.playback_ok = True
            self._mic_ok = True
            self._spk_ok = True
            self.device = "loopback"
            self.message = ""
            return
        try:
            import sounddevice as sd  # type: ignore
        except Exception:
            self.message = "音频组件 sounddevice 不可用，对讲机暂不可用（语音播报与按住说话不受影响）。"
            return
        self._sd = sd
        self._pd = sd
        try:
            sd.query_devices()
        except Exception as exc:
            self.message = f"音频设备查询失败：{_short(exc)}"
            return
        self._recompute_ok_locked()
        try:
            din, dout = sd.default.device
            self.device = f"in={din},out={dout}"
        except Exception:
            self.device = ""
        self._recalc_message_locked()

    # ---- v4：音频设备枚举 / 选择 ------------------------------------------------
    def _device_table(self):
        """[(idx, name, hostapi, in_ch, out_ch)]；失败返回 None。"""
        if self.loopback:
            return []
        sd = self._sd
        if sd is None:
            return None
        try:
            devs = sd.query_devices()
            apis = sd.query_hostapis()
        except Exception:
            return None
        table = []
        for idx, d in enumerate(devs):
            try:
                api = ""
                try:
                    api = str(apis[int(d.get("hostapi", 0))].get("name") or "")
                except Exception:
                    api = ""
                table.append((
                    int(idx), str(d.get("name") or ("设备 " + str(idx))), api,
                    int(d.get("max_input_channels") or 0), int(d.get("max_output_channels") or 0),
                ))
            except Exception:
                continue
        return table

    @staticmethod
    def _clean_dev(v) -> str:
        if v is None:
            return ""
        if isinstance(v, bool):
            return ""
        s = str(v).strip()
        if not s or s.lower() in ("auto", "default", "-1"):
            return ""
        try:
            n = int(s)
        except Exception:
            return ""
        return str(n) if n >= 0 else ""

    def _device_names(self):
        sd = self._sd
        try:
            din, dout = sd.default.device
        except Exception:
            din, dout = -1, -1
        return din, dout

    def _dev_by_id(self, dev_id: str, kind: str):
        """按用户选择的设备 id 查设备；无效返回 None。kind: 'in' | 'out'。"""
        table = self._device_table()
        if not table or not dev_id:
            return None
        try:
            want = int(dev_id)
        except Exception:
            return None
        for idx, name, api, ic, oc in table:
            if idx == want:
                if kind == "in" and ic > 0:
                    return (idx, name)
                if kind == "out" and oc > 0:
                    return (idx, name)
        return None

    def _recompute_ok_locked(self) -> None:
        table = self._device_table()
        if table is None:
            self.capture_ok = False
            self.playback_ok = False
            self._mic_ok = False
            self._spk_ok = False
            self.available = False
            return
        if self.loopback:
            self.capture_ok = self.playback_ok = self._mic_ok = self._spk_ok = self.available = True
            return
        any_in = any(r[3] > 0 for r in table)
        any_out = any(r[4] > 0 for r in table)
        din, dout = self._device_names()
        if self.mic_device and self._dev_by_id(self.mic_device, "in") is None:
            self.mic_device = ""
        if self.speaker_device and self._dev_by_id(self.speaker_device, "out") is None:
            self.speaker_device = ""
        if self.mic_device:
            self.capture_ok = True
        else:
            self.capture_ok = bool(any_in or (isinstance(din, int) and din >= 0))
        if self.speaker_device:
            self.playback_ok = True
        else:
            self.playback_ok = bool(any_out or (isinstance(dout, int) and dout >= 0))
        self._mic_ok = self.capture_ok
        self._spk_ok = self.playback_ok
        self.available = bool(self.capture_ok or self.playback_ok)

    def list_devices(self) -> dict:
        """枚举可供选择的麦克风 / 扬声器设备（v4）。默认设备排在最前（default=True）。"""
        with self._lock:
            if self.loopback:
                return {
                    "ok": True, "devices": [
                        {"id": "lb-in", "name": "Loopback Microphone", "kind": "in", "hostapi": "loopback", "default": True},
                        {"id": "lb-out", "name": "Loopback Speaker", "kind": "out", "hostapi": "loopback", "default": True},
                    ],
                    "micDevice": "", "speakerDevice": "",
                    "defaultMic": "lb-in", "defaultSpeaker": "lb-out",
                }
            table = self._device_table()
            if table is None:
                return {"ok": False, "devices": [], "micDevice": self.mic_device, "speakerDevice": self.speaker_device,
                        "message": self.message or "无法枚举音频设备"}
            try:
                din, dout = self._device_names()
            except Exception:
                din, dout = -1, -1
            devs = []
            for idx, name, api, ic, oc in table:
                if ic > 0:
                    devs.append({"id": str(idx), "name": name, "kind": "in", "hostapi": api, "default": idx == din})
                if oc > 0:
                    devs.append({"id": str(idx), "name": name, "kind": "out", "hostapi": api, "default": idx == dout})
            # 默认设备靠前：同类里 default=True 优先（排序稳定）
            devs.sort(key=lambda d: (0 if d["kind"] == "in" else 1, 0 if d["default"] else 1))
            return {
                "ok": True, "devices": devs,
                "micDevice": self.mic_device, "speakerDevice": self.speaker_device,
                "defaultMic": str(din) if isinstance(din, int) and din >= 0 else "",
                "defaultSpeaker": str(dout) if isinstance(dout, int) and dout >= 0 else "",
                "micDeviceName": self._label_for("in", self.mic_device, table, din, bool(self.capture_ok)),
                "speakerDeviceName": self._label_for("out", self.speaker_device, table, dout, bool(self.playback_ok)),
            }

    def _label_for(self, kind: str, dev_id: str, table, default_idx, ok: bool) -> str:
        if not ok:
            return ""
        target = dev_id
        if not target:
            target = str(default_idx) if isinstance(default_idx, int) and default_idx >= 0 else ""
        for idx, name, api, ic, oc in table or []:
            if str(idx) == target and ((kind == "in" and ic > 0) or (kind == "out" and oc > 0)):
                return name
        return ""

    def _stream_device(self, kind: str):
        """采集 / 播放流使用的设备参数：用户已选且有效 → 索引；否则 None（跟随系统默认）。"""
        dev_id = self.mic_device if kind == "in" else self.speaker_device
        if not dev_id:
            return None
        found = self._dev_by_id(dev_id, kind)
        if found is None:
            return None
        return int(found[0])

    def _recalc_message_locked(self) -> None:
        if self.loopback:
            self.available = True
            self.capture_ok = True
            self.playback_ok = True
            self.message = ""
            return
        self.available = bool(self.capture_ok or self.playback_ok)
        if not self.capture_ok and not self.playback_ok:
            self.message = self.message or "未检测到可用的音频设备（麦克风 / 扬声器），对讲机暂不可用。"
        elif not self.capture_ok:
            self.message = "未检测到麦克风，对讲机目前只能收听。"
        elif not self.playback_ok:
            self.message = "未检测到扬声器，对讲机目前只能发送。"
        else:
            self.message = ""

    def _emit_error(self, code: str, message: str) -> None:
        cb = self._on_error
        if cb is None:
            return
        try:
            cb(code, message)
        except Exception:
            pass

    # ------------------------------------------------------------------ 线程
    def _start_threads(self) -> None:
        self._capture_thread = threading.Thread(target=self._capture_loop, daemon=True, name="SquadRadioCapture")
        self._play_thread = threading.Thread(target=self._playback_loop, daemon=True, name="SquadRadioPlayback")
        self._capture_thread.start()
        self._play_thread.start()

    def stop(self) -> None:
        self._stop.set()
        self._cap_wake.set()
        try:
            self._q.put_nowait(b"")
        except Exception:
            pass
        for t in (self._capture_thread, self._play_thread):
            if t is not None and t is not threading.current_thread():
                try:
                    t.join(timeout=0.4)
                except Exception:
                    pass
        self._close_input()
        self._close_output()

    # ------------------------------------------------------------------ 配置 / 状态
    def set_config(self, capture=None, mic_volume=None, speaker_volume=None, mic_device=None, speaker_device=None) -> dict:
        reset_in = False
        reset_out = False
        with self._lock:
            if mic_volume is not None:
                try:
                    self.mic_volume = max(0, min(200, int(round(float(mic_volume)))))
                except (TypeError, ValueError):
                    pass
            if speaker_volume is not None:
                try:
                    self.speaker_volume = max(0, min(200, int(round(float(speaker_volume)))))
                except (TypeError, ValueError):
                    pass
            # v4：设备切换（空串 / auto / -1 = 跟随系统默认），切换后关闭旧流，下次采集/播放用新设备重开
            if not self.loopback and self._sd is not None:
                if mic_device is not None:
                    want = self._clean_dev(mic_device)
                    if want != self.mic_device:
                        self.mic_device = want
                        reset_in = True
                if speaker_device is not None:
                    want = self._clean_dev(speaker_device)
                    if want != self.speaker_device:
                        self.speaker_device = want
                        reset_out = True
                if reset_in or reset_out:
                    self._recompute_ok_locked()
                    self._recalc_message_locked()
            elif self.loopback:
                if mic_device is not None:
                    self.mic_device = self._clean_dev(mic_device)
                if speaker_device is not None:
                    self.speaker_device = self._clean_dev(speaker_device)
            if capture is not None:
                self.capture_enabled = bool(capture) and bool(self.capture_ok)
                self._cap_wake.set()
        if reset_in:
            self._close_input()
        if reset_out:
            self._close_output()
        return self.status()

    def status(self) -> dict:
        with self._lock:
            table = self._device_table() if not self.loopback else []
            try:
                din, dout = self._device_names() if not self.loopback and self._sd is not None else (None, None)
            except Exception:
                din, dout = None, None
            return {
                "available": bool(self.available),
                "captureOk": bool(self.capture_ok),
                "playbackOk": bool(self.playback_ok),
                "capturing": bool(self.capturing),
                "micVolume": int(self.mic_volume),
                "speakerVolume": int(self.speaker_volume),
                "micDevice": "" if self.loopback else self.mic_device,
                "speakerDevice": "" if self.loopback else self.speaker_device,
                "micDeviceName": ("Loopback Microphone" if self.loopback else self._label_for("in", self.mic_device, table, din, bool(self.capture_ok))),
                "speakerDeviceName": ("Loopback Speaker" if self.loopback else self._label_for("out", self.speaker_device, table, dout, bool(self.playback_ok))),
                "message": self.message or "",
                "device": self.device or "",
                "loopback": bool(self.loopback),
                "txFrames": int(self.txFrames),
                "txBytes": int(self.txBytes),
                "rxFrames": int(self.rxFrames),
                "rxBytes": int(self.rxBytes),
                "dropFrames": int(self.dropFrames),
                "txFirstHex": self.txFirstHex,
                "rxFirstHex": self.rxFirstHex,
            }

    # ------------------------------------------------------------------ 采集
    def _record_tx_locked(self, frame: bytes) -> None:
        if not self.txFirstHex and len(frame) >= 16:
            self.txFirstHex = frame[:16].hex()
        self.txFrames += 1
        self.txBytes += len(frame)

    def _emit_frame(self, frame: bytes) -> None:
        cb = self._on_frame
        if cb is None:
            return
        try:
            cb(base64.b64encode(frame).decode("ascii"))
        except Exception:
            pass

    def _capture_loop(self) -> None:
        while not self._stop.is_set():
            with self._lock:
                want = bool(self.capture_enabled and self.capture_ok)
            if not want:
                self._close_input()
                self._cap_wake.wait(0.1)
                self._cap_wake.clear()
                continue
            if self.loopback:
                self._loopback_capture_once()
            else:
                self._real_capture_once()

    def _loopback_capture_once(self) -> None:
        now = time.monotonic()
        if self._lb_next is None or self._lb_next < now - 0.1:
            self._lb_next = now
        with self._lock:
            self._tx_seq += 1
            raw = loopback_frame(self._tx_seq)
            frame = apply_gain(raw, self.mic_volume)
            self.capturing = True
            self._record_tx_locked(frame)
        self._emit_frame(frame)
        # 20 ms 节拍（约 50 帧/秒），按截止时间自校正；落后超过 100ms 则重新对齐避免突发
        self._lb_next += 0.02
        remain = self._lb_next - time.monotonic()
        if remain > 0:
            self._stop.wait(remain)

    def _real_capture_once(self) -> None:
        try:
            sd = self._sd
            if self._in_stream is None:
                dev = self._stream_device("in")
                if dev is not None:
                    self._in_stream = sd.RawInputStream(
                        samplerate=SAMPLE_RATE, channels=1, dtype="int16", blocksize=FRAME_SAMPLES, device=dev,
                    )
                else:
                    self._in_stream = sd.RawInputStream(
                        samplerate=SAMPLE_RATE, channels=1, dtype="int16", blocksize=FRAME_SAMPLES,
                    )
                self._in_stream.start()
            data, _overflowed = self._in_stream.read(FRAME_SAMPLES)
            raw = bytes(data)
            if len(raw) < FRAME_BYTES:
                return
            raw = raw[:FRAME_BYTES]
            with self._lock:
                frame = apply_gain(raw, self.mic_volume)
                self.capturing = True
                self._record_tx_locked(frame)
            self._emit_frame(frame)
        except Exception as exc:
            self._close_input()
            with self._lock:
                self.capture_ok = False
                self.capture_enabled = False
                self._recalc_message_locked()
                msg = self.message or "麦克风采集失败，对讲机暂不可用。"
            self._emit_error("capture_failed", f"麦克风采集失败：{_short(exc)}；{msg}")
            time.sleep(0.3)

    def _close_input(self) -> None:
        stream, self._in_stream = self._in_stream, None
        if stream is not None:
            try:
                stream.stop()
            except Exception:
                pass
            try:
                stream.close()
            except Exception:
                pass
        with self._lock:
            self.capturing = False

    # ------------------------------------------------------------------ 播放
    def play(self, pcm_b64: str) -> bool:
        """把一帧 base64 PCM 放入播放队列；队列满时丢最旧帧（保持 ≤200ms 延迟）。"""
        if not isinstance(pcm_b64, str) or not pcm_b64 or len(pcm_b64) > 700:
            return False
        try:
            frame = base64.b64decode(pcm_b64, validate=True)
        except Exception:
            return False
        if len(frame) < 64 or len(frame) > 480 or (len(frame) % 2) != 0:
            return False
        with self._lock:
            if not self.playback_ok:
                self.dropFrames += 1
                return False
            if not self.rxFirstHex and len(frame) >= 16:
                self.rxFirstHex = frame[:16].hex()
        try:
            self._q.put_nowait(frame)
        except queue.Full:
            try:
                self._q.get_nowait()
                with self._lock:
                    self.dropFrames += 1
            except Exception:
                pass
            try:
                self._q.put_nowait(frame)
            except Exception:
                return False
        return True

    def _playback_loop(self) -> None:
        while not self._stop.is_set():
            try:
                frame = self._q.get(timeout=0.2)
            except queue.Empty:
                continue
            if not frame:
                continue
            if self.loopback:
                with self._lock:
                    out = apply_gain(frame, self.speaker_volume)
                    self.rxFrames += 1
                    self.rxBytes += len(out)
                self._stop.wait(0.02)
                continue
            with self._lock:
                ok = self.playback_ok
            if not ok:
                with self._lock:
                    self.dropFrames += 1
                continue
            try:
                sd = self._sd
                if self._out_stream is None:
                    dev = self._stream_device("out")
                    if dev is not None:
                        self._out_stream = sd.RawOutputStream(
                            samplerate=SAMPLE_RATE, channels=1, dtype="int16", blocksize=FRAME_SAMPLES, device=dev,
                        )
                    else:
                        self._out_stream = sd.RawOutputStream(
                            samplerate=SAMPLE_RATE, channels=1, dtype="int16", blocksize=FRAME_SAMPLES,
                        )
                    self._out_stream.start()
                with self._lock:
                    out = apply_gain(frame, self.speaker_volume)
                self._out_stream.write(out)
                with self._lock:
                    self.rxFrames += 1
                    self.rxBytes += len(out)
            except Exception as exc:
                self._close_output()
                with self._lock:
                    self.playback_ok = False
                    self.dropFrames += 1
                    self._recalc_message_locked()
                    msg = self.message or "扬声器播放失败。"
                self._emit_error("playback_failed", f"扬声器播放失败：{_short(exc)}；{msg}")
                time.sleep(0.15)

    def _close_output(self) -> None:
        stream, self._out_stream = self._out_stream, None
        if stream is not None:
            try:
                stream.stop()
            except Exception:
                pass
            try:
                stream.close()
            except Exception:
                pass