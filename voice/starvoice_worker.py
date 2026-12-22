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


def send(obj: dict) -> None:
    try:
        _PROTO_OUT.write(json.dumps(obj, ensure_ascii=False) + "\n")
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
        return {
            "ready": True,
            "worker": "verse-engine",
            "voice_version": "0.2.1",
            "worker_pid": os.getpid(),
            "uptime_s": int(time.time() - self.started_at),
            "telemetry_started": self.started,
            "telemetry": self._bridge_state(),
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
        worker.bridge.stop()
    except Exception:
        pass
    return 0


if __name__ == "__main__":
    raise SystemExit(main())