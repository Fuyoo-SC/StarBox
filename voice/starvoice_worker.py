#!/usr/bin/env python3
"""StarBoxV 星声 worker: runs VerseCopilot's voice kernel as an internal child process.

The mobile app never talks to this process directly. StarBoxV's single bridge (Node, :8787)
speaks newline-delimited JSON to this worker over stdin/stdout and exposes /api/voice/*.
No HTTP listener is opened here, so there is only ONE bridge on the LAN.
"""
from __future__ import annotations

import json
import os
import sys
import threading
import time
import traceback
from pathlib import Path

VOICE_DIR = Path(__file__).resolve().parent
ENGINE_DIR = VOICE_DIR / "engine"
CONFIG_PATH = VOICE_DIR / "config.json"

# Protocol responses must be the only thing on stdout; everything else goes to stderr.
_PROTO_OUT = sys.stdout
sys.stdout = sys.stderr

if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from core.bridge import (  # noqa: E402
    ALL_ALERT_TOGGLES,
    STARVOICE_ALERTS,
    VerseBridge,
)
from core.radio_audio import RadioAudio  # noqa: E402


def _deep_merge(base: dict, extra: dict) -> dict:
    out = dict(base)
    for k, v in (extra or {}).items():
        if isinstance(v, dict) and isinstance(out.get(k), dict):
            out[k] = _deep_merge(out[k], v)
        else:
            out[k] = v
    return out


def ensure_config() -> None:
    defaults = json.loads((ENGINE_DIR / "config.example.json").read_text(encoding="utf-8-sig"))
    current = {}
    if CONFIG_PATH.is_file():
        try:
            current = json.loads(CONFIG_PATH.read_text(encoding="utf-8-sig"))
        except Exception:
            current = {}
    if not isinstance(current, dict):
        current = {}
    cfg = _deep_merge(defaults, current)
    cfg.setdefault("starvoice", {})
    cfg["starvoice"].setdefault("preset", "normal")
    # 17.0.6Beta 小队告警播报开关（端侧仍可只调 /api/voice/speak 自行控制；此处保存默认值）
    cfg["starvoice"].setdefault("squad_alerts", True)
    # The StarBoxV Node bridge is the only LAN bridge. Never let VerseCopilot open a second one.
    cfg["mobile_bridge"] = {**(cfg.get("mobile_bridge") or {}), "enabled": False, "port": 8799}
    cfg.setdefault("controls", {})["ptt_enabled"] = False
    cfg["auto_detect_passphrase"] = True
    th = cfg.setdefault("alert_thresholds", {})
    for key in ALL_ALERT_TOGGLES:
        th.setdefault(key, True)
    th.setdefault("thirst_low_pct", 25)
    th.setdefault("hunger_low_pct", 25)
    th.setdefault("alert_frequency_s", 0)
    tts = cfg.setdefault("tts", {})
    tts.setdefault("engine", "edge_tts")
    tts.setdefault("voice_name", "zh-CN-XiaoyiNeural")
    tts.setdefault("voice_fx", "titan_v2")
    tts.setdefault("voice_rate", 190)
    tts.setdefault("voice_volume", 0.9)
    tts.setdefault("mute", False)
    tts.setdefault("sfx_enabled", True)
    CONFIG_PATH.parent.mkdir(parents=True, exist_ok=True)
    tmp = CONFIG_PATH.with_suffix(".json.tmp")
    tmp.write_text(json.dumps(cfg, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    os.replace(tmp, CONFIG_PATH)


# 对讲机音频线程与主线程都会写协议输出，必须串行化（JSON 行不可交错）
_OUT_LOCK = threading.Lock()


def send(obj: dict) -> None:
    try:
        line = json.dumps(obj, ensure_ascii=False) + "\n"
        with _OUT_LOCK:
            _PROTO_OUT.write(line)
            _PROTO_OUT.flush()
    except Exception:
        pass


class Worker:
    def __init__(self) -> None:
        ensure_config()
        self.bridge = VerseBridge(CONFIG_PATH)
        self.link = {"host": "127.0.0.1", "port": 2942, "passphrase": "", "mock": False}
        self.started = False
        self.started_at = time.time()
        # v2 对讲机音频引擎（无设备/缺依赖时不崩：available=false + 可读 message）
        self.radio = RadioAudio(
            on_frame=lambda b64: send({"id": None, "event": "radio_audio", "pcm": b64}),
            on_error=lambda code, msg: send({"id": None, "event": "radio_error", "code": code, "message": msg}),
        )

    def _bridge_state(self) -> dict:
        try:
            st = self.bridge.get_state()
            return {
                "mode": st.get("mode") or "disconnected",
                "telemetry_connected": bool(st.get("connected")),
                "status_text": st.get("status_text") or "",
                "ship_name": st.get("ship_name") or "",
                "mobile_bridge": st.get("mobile_bridge") or {},
                "auto_landing": st.get("auto_landing") or {},
            }
        except Exception as exc:
            return {"mode": "error", "telemetry_connected": False, "status_text": str(exc), "mobile_bridge": {}}

    def _status_data(self) -> dict:
        settings = self.bridge.get_voice_settings()
        try:
            ptt = self.bridge.ptt_state()
        except Exception:
            ptt = {"status": "ready", "last_text": ""}
        return {
            "ready": True,
            "worker": "verse-engine",
            "voice_version": "0.2.1",
            "worker_pid": os.getpid(),
            "uptime_s": int(time.time() - self.started_at),
            "telemetry_started": self.started,
            "telemetry": self._bridge_state(),
            "ptt": ptt,
            "radio": self.radio.status(),
            "offline_available": {
                "soft_v2": self.bridge._offline_voice_available("soft_v2"),
                "beichen_1978_v2": self.bridge._offline_voice_available("beichen_1978_v2"),
            },
            "settings": settings,
        }

    def handle(self, cmd: str, args: dict) -> dict:
        args = args or {}
        if cmd == "status":
            return {"ok": True, "data": self._status_data()}
        if cmd == "start":
            self.link = {
                "host": str(args.get("host") or "127.0.0.1"),
                "port": int(args.get("port") or 2942),
                "passphrase": str(args.get("passphrase") or ""),
                "mock": bool(args.get("mock")),
            }
            with self.bridge._lock:
                self.bridge._cfg["telemetry_host"] = self.link["host"]
                self.bridge._cfg["telemetry_port"] = self.link["port"]
                if self.link["passphrase"]:
                    self.bridge._cfg["passphrase"] = self.link["passphrase"]
            res = self.bridge.start(mock=self.link["mock"])
            self.started = True
            return {"ok": True, "data": {"start": res, **self._status_data()}}
        if cmd == "stop":
            self.bridge.stop()
            self.started = False
            return {"ok": True, "data": self._status_data()}
        if cmd == "restart":
            self.bridge.stop()
            time.sleep(0.15)
            res = self.bridge.start(mock=self.link.get("mock", False))
            self.started = True
            return {"ok": True, "data": {"start": res, **self._status_data()}}
        if cmd == "settings":
            res = self.bridge.update_voice_settings(args)
            if not res.get("ok"):
                return res
            return {"ok": True, "data": {"message": "语音设置已应用", **self._status_data()}, "settings": res}
        if cmd == "toggle":
            key = str(args.get("key") or "")
            val = bool(args.get("value"))
            res = self.bridge.apply_toggle(key, val)
            if not res.get("ok"):
                return res
            label = next((x[1] for x in STARVOICE_ALERTS if x[0] == key), "播报总开关" if key == "mute" else key)
            return {"ok": True, "data": {"message": f"{label}已{'开启' if val else '关闭'}", **self._status_data()}}
        if cmd == "preset":
            res = self.bridge.apply_voice_preset(str(args.get("preset") or ""))
            if not res.get("ok"):
                return res
            return {"ok": True, "data": {"message": res.get("message") or "预设已应用", **self._status_data()}}
        if cmd == "ai":
            res = self.bridge.configure_ai_brain(
                api_key=args.get("api_key"),
                base_url=args.get("base_url"),
                model=args.get("model"),
                clear=bool(args.get("clear")),
                test=bool(args.get("test", True)),
            )
            if not res.get("ok"):
                return res
            return {"ok": True, "data": {"message": res.get("message") or "AI 大脑状态已更新", "test_ok": res.get("test_ok"), **self._status_data()}}
        if cmd == "test":
            text = str(args.get("text") or "星盒语音播报测试，机长您好，当前播报链路正常。")
            res = self.bridge.test_tts(text)
            return {"ok": True, "data": {"speak_ok": bool(res.get("ok")), "message": res.get("message") or "试听已发送", **self._status_data()}}
        if cmd == "autoland":
            action = str(args.get("action") or "").strip().lower()
            if action in ("cancel", "abort", "stop"):
                res = self.bridge.cancel_auto_landing()
                msg = res.get("message") or "辅助降落已取消"
            else:
                res = self.bridge.start_auto_landing()
                msg = res.get("message") or "辅助降落已启动"
            if not res.get("ok"):
                return {"ok": False, "error": msg}
            return {"ok": True, "data": {"message": msg, **self._status_data()}}
        if cmd == "ask":
            res = self.bridge.ask_copilot(str(args.get("text") or ""))
            return {"ok": True, "data": {"message": res.get("reply") or res.get("message") or "", "reply": res.get("reply") or "", **self._status_data()}}
        # 17.0.6Beta 小队：按住说话（由端侧按钮触发，不监听任何全局热键）与通用播报
        if cmd == "ptt_press":
            res = self.bridge.ptt_press()
            data = {"ok": bool(res.get("ok")), "status": str(res.get("status") or "unavailable"), **self._status_data()}
            if res.get("message"):
                data["message"] = res["message"]
            return {"ok": True, "data": data}
        if cmd == "ptt_release":
            res = self.bridge.ptt_release()
            ptt = self.bridge.ptt_state()
            data = {
                "ok": bool(res.get("ok")),
                "text": str(res.get("text") or ""),
                "reply": str(res.get("reply") or ""),
                "status": str(res.get("status") or ptt.get("status") or "ready"),
                "message": str(res.get("message") or ""),
                **self._status_data(),
            }
            return {"ok": True, "data": data}
        if cmd == "speak":
            res = self.bridge.speak_text(
                str(args.get("text") or ""),
                ttl=args.get("ttl") if args.get("ttl") is not None else 20,
                priority=args.get("priority") if args.get("priority") is not None else 2,
            )
            return {"ok": True, "data": {"ok": bool(res.get("ok")), "speak_ok": bool(res.get("ok")), "message": str(res.get("message") or "")}}
        # 17.0.6Beta v2 对讲机：音频引擎状态 / 采集与音量配置 / 播放一帧（均由本机桥接 RPC 驱动）
        if cmd == "radio_status":
            return {"ok": True, "data": {"radio": self.radio.status()}}
        if cmd == "radio_set":
            cap = args.get("capture") if "capture" in args else None
            st = self.radio.set_config(
                capture=cap,
                mic_volume=args.get("micVolume") if "micVolume" in args else None,
                speaker_volume=args.get("speakerVolume") if "speakerVolume" in args else None,
                mic_device=args.get("micDevice") if "micDevice" in args else None,
                speaker_device=args.get("speakerDevice") if "speakerDevice" in args else None,
            )
            return {"ok": True, "data": {"radio": st}}
        if cmd == "radio_devices":
            # v4：枚举可选的麦克风 / 扬声器设备（自动识别系统音频设备）
            return {"ok": True, "data": self.radio.list_devices()}
        if cmd == "radio_play":
            queued = self.radio.play(str(args.get("pcm") or ""))
            return {"ok": True, "data": {"queued": bool(queued)}}
        return {"ok": False, "error": f"unknown command: {cmd}"}


def main() -> int:
    try:
        worker = Worker()
    except Exception as exc:
        send({"id": None, "ok": False, "error": f"voice worker init failed: {exc}", "trace": traceback.format_exc()})
        return 1
    send({"id": None, "ok": True, "event": "ready", "pid": os.getpid()})
    for raw in sys.stdin:
        line = raw.strip()
        if not line:
            continue
        req_id = None
        try:
            req = json.loads(line)
            req_id = req.get("id")
            cmd = str(req.get("cmd") or "")
            if cmd == "shutdown":
                send({"id": req_id, "ok": True, "data": {"bye": True}})
                break
            result = worker.handle(cmd, req.get("args") or {})
            send({"id": req_id, **result})
        except Exception as exc:
            send({"id": req_id, "ok": False, "error": str(exc), "trace": traceback.format_exc()})
    try:
        worker.radio.stop()
    except Exception:
        pass
    try:
        worker.bridge.stop()
    except Exception:
        pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())