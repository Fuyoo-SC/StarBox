#!/usr/bin/env python3
"""星声进程，只接受本机星桥的 JSON 管道。对讲、播报和配置互相隔离。"""
from __future__ import annotations

import json
import os
import queue
import sys
import threading
import time
from pathlib import Path

VOICE_DIR = Path(__file__).resolve().parent
ENGINE_DIR = VOICE_DIR / "engine"
STATE_DIR = Path(os.getenv("SB_VOICE_STATE_DIR") or
                 (Path(os.getenv("SB_STATE_DIR") or (Path.home()/".starbox")) / "voice")).resolve()
CONFIG_PATH = STATE_DIR / "config.json"

# stdout 为严格的协议管道，任何第三方输出都不能污染 RPC。
_PROTO_OUT = sys.stdout
sys.stdout = sys.stderr
for pipe in (_PROTO_OUT, sys.stdin, sys.stderr):
    if hasattr(pipe, "reconfigure"):
        pipe.reconfigure(encoding="utf-8", errors="replace")
_WRITE_LOCK = threading.Lock()
sys.dont_write_bytecode = True
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from core.bridge import STARVOICE_ALERTS, VOICE_TEST_TEXT, VerseBridge
from core.radio_audio import RadioAudio


def send(packet: dict) -> None:
    try:
        payload = json.dumps(packet, ensure_ascii=False, allow_nan=False, separators=(",", ":")) + "\n"
        with _WRITE_LOCK:
            _PROTO_OUT.write(payload)
            _PROTO_OUT.flush()
    except (OSError, ValueError):
        pass


class Worker:
    def __init__(self) -> None:
        legacy = None if os.getenv("SB_VOICE_MIGRATE") == "0" else VOICE_DIR / "config.json"
        self.bridge = VerseBridge(CONFIG_PATH, legacy_config=legacy)
        self.started = False
        self.started_at = time.monotonic()
        self.link = {"host": "127.0.0.1", "port": 2942, "passphrase": "", "mock": False}
        self.events = queue.Queue(maxsize=32)
        self.bridge.dialogue_sink = self._dialogue
        # 17.0.6-Alpha1261230_8 T09g：语音队列快照直发星桥（全量 + seq）。
        # 不走上面那条会丢旧事件的 events 队列；state 接口每次都取最新快照兜底最终一致。
        self.bridge.queue_sink = self._speech_queue
        self.control = queue.Queue(maxsize=64)
        self.radio = RadioAudio(
            on_frame=lambda pcm, lease, stream: send({"event": "radio_audio", "pcm": pcm, "lease": lease, "stream": stream}),
            on_error=lambda code, message: send({"event": "radio_error", "code": code, "message": message}),
        )
        threading.Thread(target=self._publish_dialogue, name="CockpitDialogue", daemon=True).start()
        threading.Thread(target=self._serve_control, name="StarVoiceSettings", daemon=True).start()

    def _dialogue(self, data):
        try:
            self.events.put_nowait((time.monotonic(), data))
        except queue.Full:
            if data.get("phase") in ("end", "idle"):
                try:
                    self.events.get_nowait()
                    self.events.put_nowait((time.monotonic(), data))
                except (queue.Full, queue.Empty):
                    pass

    def _speech_queue(self, snapshot):
        # 直写协议管道（send 自带锁），入队/出队/开始播放/播放结束都会触发一次全量下发。
        send({"event": "speech_queue", "data": snapshot})

    def _publish_dialogue(self):
        while True:
            stamp, data = self.events.get()
            if time.monotonic()-stamp < 1:
                send({"event": "dialogue", "data": data})

    def _serve_control(self):
        while True:
            packet = self.control.get()
            if packet is None:
                break
            self.process(packet)

    def status(self):
        state = self.bridge.get_state()
        telemetry = {
            "mode": state.get("mode") or "disconnected", "telemetry_connected": bool(state.get("connected")),
            "status_text": state.get("status_text") or "", "ship_name": state.get("ship_name") or "",
            "mobile_bridge": {"enabled": False}, "auto_landing": state.get("auto_landing") or {},
        }
        speech = self.bridge.speech_snapshot()
        return {
            "ready": True, "worker": "verse-engine", "voice_version": "17.0.6",
            "worker_pid": os.getpid(), "uptime_s": int(time.monotonic()-self.started_at),
            "telemetry_started": self.started, "telemetry": telemetry,
            "offline_available": {key: self.bridge._offline_voice_available(key) for key in ("soft_v2", "beichen_1978_v2")},
            "settings": self.bridge.get_voice_settings(),
            # 17.0.6-Alpha1261230_8 T09a/T09g：state 接口兜底字段（每次都取最新快照）与三端统一试听全文。
            "queue": speech.get("queue", []), "current": speech.get("current", ""),
            "test_text": VOICE_TEST_TEXT,
        }

    def handle(self, cmd: str, args: dict) -> dict:
        if cmd == "radio_play":
            return {"ok": True, "data": {"queued": self.radio.play(args)}}
        if cmd == "radio_status":
            return {"ok": True, "data": {"radio": self.radio.status()}}
        if cmd == "radio_set":
            return {"ok": True, "data": {"radio": self.radio.set_config(args)}}
        if cmd == "radio_devices":
            return {"ok": True, "data": self.radio.list_devices()}
        if cmd == "status":
            return {"ok": True, "data": self.status()}
        if cmd == "speak":
            result = self.bridge.speak_text(args.get("text"), args.get("ttl", 20), args.get("priority", 2))
            return {"ok": True, "data": {"speak_ok": result["ok"], "message": result.get("message", "")}}
        if cmd == "start":
            self.link = {"host": str(args.get("host") or "127.0.0.1"), "port": int(args.get("port") or 2942),
                         "passphrase": str(args.get("passphrase") or ""), "mock": False}
            with self.bridge._lock:
                self.bridge._cfg.update(telemetry_host=self.link["host"], telemetry_port=self.link["port"],
                                        passphrase=self.link["passphrase"])
            result = self.bridge.start(mock=False)
            self.started = True
        elif cmd == "stop":
            result = self.bridge.stop()
            self.started = False
        elif cmd == "restart":
            self.bridge.stop()
            result = self.bridge.start(mock=False)
            self.started = True
        elif cmd == "settings":
            result = self.bridge.update_voice_settings(args)
            result.setdefault("message", "语音设置已保存")
        elif cmd == "toggle":
            key, val = args.get("key") or "", args.get("value")
            result = self.bridge.apply_toggle(key, val)
            label = next((x[1] for x in STARVOICE_ALERTS if x[0] == key), "静音" if key == "mute" else "语音设置")
            result.setdefault("message", f"{label}已{'开启' if val else '关闭'}")
        elif cmd == "preset":
            result = self.bridge.apply_voice_preset(args.get("preset") or "")
        elif cmd == "ai":
            result = self.bridge.configure_ai_brain(api_key=args.get("api_key"), base_url=args.get("base_url"),
                                                    model=args.get("model"), clear=args.get("clear") is True,
                                                    test=args.get("test") is True)
        elif cmd == "test":
            # 17.0.6-Alpha1261230_8 T09a：APK/网页试听发空文本时，引擎侧兜底为三端统一全文。
            result = self.bridge.test_tts(str(args.get("text") or VOICE_TEST_TEXT)[:300])
            result["speak_ok"] = bool(result.get("ok"))
        elif cmd == "report":
            result = self.bridge.status_report()
        elif cmd == "landing_hint":
            result = self.bridge.landing_hint(str(args.get("action") or ""))
        else:
            return {"ok": False, "error": "该语音入口未启用"}
        if not result.get("ok"):
            return {"ok": False, "error": result.get("error") or result.get("message") or "语音操作失败",
                    "saved": result.get("saved"), "test_ok": result.get("test_ok")}
        extra = {k: result[k] for k in ("message", "test_ok", "saved", "speak_ok") if k in result}
        return {"ok": True, "data": {**self.status(), **extra}}

    def process(self, packet):
        req_id = packet.get("id")
        try:
            args = packet.get("args") or {}
            if not isinstance(args, dict):
                raise ValueError("invalid")
            result = self.handle(str(packet.get("cmd") or ""), args)
            if req_id:
                send({"id": req_id, **result})
        except Exception:
            if req_id:
                send({"id": req_id, "ok": False, "error": "语音请求失败，请检查参数、音频设备和运行环境。"})

    def stop(self):
        self.radio.stop()
        self.bridge.dialogue_sink = None
        self.bridge.queue_sink = None
        self.bridge.stop()
        self.bridge._speech.close()


def main() -> int:
    try:
        worker = Worker()
    except Exception as exc:
        send({"ok": False, "error": "星声初始化失败，请检查运行环境。", "reason": type(exc).__name__})
        return 1
    send({"ok": True, "event": "ready", "pid": os.getpid()})
    try:
        for line in sys.stdin:
            try:
                packet = json.loads(line)
                if not isinstance(packet, dict):
                    continue
            except ValueError:
                continue
            cmd = packet.get("cmd")
            if cmd == "shutdown":
                break
            if cmd in ("radio_play", "radio_status", "radio_set", "radio_devices"):
                # AI 配置网络测试或长状态报告不会延迟关麦。
                worker.process(packet)
            else:
                try:
                    worker.control.put_nowait(packet)
                except queue.Full:
                    send({"id": packet.get("id"), "ok": False, "error": "语音请求过多，请稍后重试。"})
    finally:
        worker.stop()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

