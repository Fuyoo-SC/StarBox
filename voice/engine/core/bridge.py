"""星声服务。独立的只读遥测、告警、试听和偏好设置。"""
from __future__ import annotations

from collections import deque
from copy import deepcopy
import os
from pathlib import Path
import re
import threading
import time

from . import ai_brain, voice_config
from .fast_alerts import FastAlerts, SpeechQueue, HF_ALERT_FREQ_CHOICES, HF_ALERT_DEFAULT_FREQ, hf_freq_value, hf_default_for
from .sfx import CockpitSfx
from .telemetry import STALE_SECONDS, TelemetryClient, empty_state

def _alert_default(key: str) -> bool:
    # 17.0.6Sigma-r18：飞船自检语音恢复默认开启（可在环菜单播报项目中手动关闭）
    return True


ALL_ALERT_TOGGLES: tuple[str, ...] = (
    "enable_landing_callouts",
    "enable_braking_alerts",
    "enable_shield_alerts",
    "enable_fuel_alerts",
    "enable_quantum_alerts",
    "enable_vitals_alerts",
    "enable_warning_lights",
    "enable_countermeasure_alerts",
    "enable_cabin_env_alerts",
    "enable_boarding_alerts",
    "enable_ship_self_check",
    "enable_weapon_self_check",
    "enable_contract_alerts",
    "enable_ship_state_alerts",
    "enable_traffic_easter_egg",
    "enable_gear_check",
)

STARVOICE_VOICES: tuple[dict, ...] = (
    {"id": "beichen_1978_v2|beichen_1978_v2", "engine": "beichen_1978_v2", "voice_name": "beichen_1978_v2", "label": "北辰 1978", "sub": "复古中文广播女声 · 离线", "kind": "offline", "lang": "zh"},
    {"id": "soft_v2|soft_v2", "engine": "soft_v2", "voice_name": "soft_v2", "label": "低电音 V2", "sub": "舰载男声 · 离线", "kind": "offline", "lang": "zh"},
    {"id": "edge_tts|zh-CN-XiaoyiNeural", "engine": "edge_tts", "voice_name": "zh-CN-XiaoyiNeural", "label": "晓伊", "sub": "自然女声 · 在线", "kind": "edge", "lang": "zh"},
    {"id": "edge_tts|zh-CN-XiaoxiaoNeural", "engine": "edge_tts", "voice_name": "zh-CN-XiaoxiaoNeural", "label": "晓晓", "sub": "明亮女声 · 在线", "kind": "edge", "lang": "zh"},
    {"id": "edge_tts|zh-CN-YunyangNeural", "engine": "edge_tts", "voice_name": "zh-CN-YunyangNeural", "label": "云扬", "sub": "儒雅播音男声 · 在线", "kind": "edge", "lang": "zh"},
    {"id": "edge_tts|zh-CN-YunxiNeural", "engine": "edge_tts", "voice_name": "zh-CN-YunxiNeural", "label": "云希", "sub": "沉稳男声 · 在线", "kind": "edge", "lang": "zh"},
    {"id": "edge_tts|zh-CN-YunjianNeural", "engine": "edge_tts", "voice_name": "zh-CN-YunjianNeural", "label": "云健", "sub": "指挥官男声 · 在线", "kind": "edge", "lang": "zh"},
    {"id": "edge_tts|en-US-AriaNeural", "engine": "edge_tts", "voice_name": "en-US-AriaNeural", "label": "Aria", "sub": "English Female · 经典女副驾", "kind": "edge", "lang": "en"},
    {"id": "edge_tts|en-GB-SoniaNeural", "engine": "edge_tts", "voice_name": "en-GB-SoniaNeural", "label": "Sonia", "sub": "English Female · 空间站 AI", "kind": "edge", "lang": "en"},
    {"id": "edge_tts|en-GB-RyanNeural", "engine": "edge_tts", "voice_name": "en-GB-RyanNeural", "label": "Ryan", "sub": "English Male · 贾维斯管家", "kind": "edge", "lang": "en"},
    {"id": "edge_tts|en-US-GuyNeural", "engine": "edge_tts", "voice_name": "en-US-GuyNeural", "label": "Guy", "sub": "English Male · 沉稳指挥官", "kind": "edge", "lang": "en"},
    {"id": "edge_tts|en-AU-NatashaNeural", "engine": "edge_tts", "voice_name": "en-AU-NatashaNeural", "label": "Natasha", "sub": "English Female · 清脆副驾", "kind": "edge", "lang": "en"},
    {"id": "sapi5|sapi5", "engine": "sapi5", "voice_name": "sapi5", "label": "系统离线", "sub": "Windows SAPI5 · 保底", "kind": "system", "lang": "zh"},
)

STARVOICE_FX: tuple[dict, ...] = (
    {"id": "titan_v2", "label": "钛核 V2", "sub": "冷静舰载 AI"},
    {"id": "moss", "label": "MOSS", "sub": "冷峻空间站 AI"},
    {"id": "jarvis", "label": "贾维斯", "sub": "战甲全息管家"},
    {"id": "friday", "label": "星期五", "sub": "战术头盔女声"},
    {"id": "radio", "label": "战术无线电", "sub": "空管对讲质感"},
    {"id": "none", "label": "纯净原声", "sub": "关闭滤镜"},
)

STARVOICE_PRESET_BASE = (
    "你是星际公民 5.0 飞船的冷静专业 AI 副驾 VerseCopilot。用简短、清晰、有沉浸感的中文无线电口吻汇报飞船状态与异常，绝不废话；严禁执行或建议任何自动化战斗操作。所有飞船操作由玩家手动完成。"
)

STARVOICE_PRESETS: dict[str, dict] = {
    "chatty": {
        "id": "chatty", "label": "话痨", "sub": "高频 · 多聊两句",
        "rate": 208, "cooldown": 2.2,
        "prompt": STARVOICE_PRESET_BASE + " 当前为话痨模式：语气热络、乐于主动补充提醒与航行观察，在不干扰驾驶的前提下可以多说一两句。",
    },
    "normal": {
        "id": "normal", "label": "普通", "sub": "均衡 · 标准副驾",
        "rate": 190, "cooldown": 5.0,
        "prompt": STARVOICE_PRESET_BASE,
    },
    "aloof": {
        "id": "aloof", "label": "高冷", "sub": "低频 · 惜字如金",
        "rate": 168, "cooldown": 9.0,
        "prompt": STARVOICE_PRESET_BASE + " 当前为高冷模式：语气克制、冷静、惜字如金，只播报关键信息，不寒暄、不展开、不重复。",
    },
}

STARVOICE_ALERTS: tuple[tuple[str, str, str], ...] = (
    ("enable_landing_callouts", "高度与防撞", "高度倒数 / 拉起提醒"),
    ("enable_braking_alerts", "刹车减速", "制动距离 / 减速提醒"),
    ("enable_ship_self_check", "飞船自检", "上电飞船系统自检"),
    ("enable_shield_alerts", "护盾告警", "护盾低电量 / 破盾"),
    ("enable_fuel_alerts", "燃料续航", "氢燃料 / 量子燃料不足"),
    ("enable_quantum_alerts", "量子驱动", "量子跃迁 / 故障提醒"),
    ("enable_vitals_alerts", "生命体征", "血量 / 血氧 / 过载"),
    ("enable_warning_lights", "告警灯光", "仪表告警灯 / 导弹 / 碰撞"),
    ("enable_countermeasure_alerts", "反制弹药", "诱饵 / 干扰弹余量"),
    ("enable_cabin_env_alerts", "舱内环境", "离舰 / 出舱 / 起火"),
    ("enable_boarding_alerts", "登船播报", "进入飞船内部 / 维生状态"),
    ("enable_weapon_self_check", "武器自检", "上电武器组自检"),
    ("enable_contract_alerts", "任务合约", "任务 / 赏金 / 进账"),
    ("enable_ship_state_alerts", "飞船状态", "起落架 / 大气 / 模式切换"),
    ("enable_traffic_easter_egg", "安全彩蛋", "交通委彩蛋播报"),
    ("enable_gear_check", "装备检查", "补给 / 弹药 / 装备提醒"),
)

ALERT_FREQ_CHOICES = (5, 15, 30, 60, 180)
# 高频警告（旧“语音播报设置”改为逐项频率菜单）。
# 17.0.6-Alpha1261230_8 T09d：4 档 10/60/180/300 改为 5 档 5/15/30/60/180，与 fast_alerts 同表。
HF_ALERTS: tuple[tuple[str, str, str], ...] = (
    ("THIRST_LOW", "水分低", "THIRST LOW"),
    ("HUNGER_LOW", "饥饿度低", "HUNGER LOW"),
    ("HEALTH_LOW", "生命值低", "HEALTH LOW"),
    ("OXYGEN_LOW", "血氧低", "OXYGEN LOW"),
    ("SHIELD_LOW", "护盾偏低", "SHIELD LOW"),
    ("SHIELD_CRITICAL", "护盾临界", "SHIELD CRITICAL"),
    ("HYDROGEN_LOW", "氢燃料低", "HYDROGEN LOW"),
    ("QUANTUM_LOW", "量子燃料低", "QUANTUM LOW"),
    ("BODY_TEMP_HIGH", "体温过高", "BODY TEMP HIGH"),
    ("BODY_TEMP_LOW", "体温过低", "BODY TEMP LOW"),
    ("HEART_RATE_ABNORMAL", "心率异常", "HEART RATE"),
    ("HYDROGEN_ETA_LOW", "氢燃料续航低", "HYDROGEN ETA LOW"),
    # 17.0.6Sigma-r10：可持续重复的告警灯与续航告警同样开放逐项频率
    ("THIRST_ETA_LOW", "水分续航低", "THIRST ETA LOW"),
    ("HUNGER_ETA_LOW", "饱食续航低", "HUNGER ETA LOW"),
    ("RADR", "雷达被探测", "RADAR DETECTED"),
    ("RADR_CRITICAL", "火控雷达锁定", "RADAR LOCK"),
    ("MISL", "导弹锁定", "MISSILE LOCK"),
    ("MISL_CRITICAL", "导弹来袭", "MISSILE"),
    ("HIT", "被击中", "HIT"),
    ("HIT_CRITICAL", "严重中弹", "HIT CRITICAL"),
    ("PROX", "接近告警", "PROXIMITY"),
    ("PROX_CRITICAL", "碰撞告警", "PROXIMITY CRITICAL"),
    # r19：舱内低温 / 维生环境异常纳入高频警告环形菜单
    ("CABIN_COLD", "舱内环境异常", "CABIN ENV COLD"),
    # R8：新增三类系统级高频告警（与 Android VoiceState / Web 高频表同 code）
    ("SHIELD_ALERT", "护盾告警", "SHIELD ALERT"),
    ("WEAPON_ALERT", "武器告警", "WEAPON ALERT"),
    ("ENGINE_ALERT", "引擎告警", "ENGINE ALERT"),
)
HF_ALERT_CODES = tuple(x[0] for x in HF_ALERTS)
# 旧“语音播报设置”里的参数锁定为官方默认值，不再随配置或界面设置变化。
LOCKED_TUNING_DEFAULTS = {
    "voice_rate": 190, "alert_frequency": 15, "cooldown_seconds": 5,
    "shield_critical_pct": 15, "hydrogen_fuel_low_pct": 25, "quantum_fuel_low_pct": 20,
    "thirst_low_pct": 50, "hunger_low_pct": 25, "countermeasure_low_count": 2,
}
DEFAULT_VOICE_ID = "edge_tts|zh-CN-XiaoyiNeural"
# 17.0.6-Alpha1261230_8 T09a：三端统一的试听全文（APK 试听空文本时引擎侧的兜底串）。
VOICE_TEST_TEXT = "星盒语音播报测试，机长您好，当前播报链路正常"


def hf_freq_label(v) -> str:
    n = hf_freq_value(v)
    return {5: "每 5 秒", 15: "每 15 秒", 30: "每 30 秒", 60: "每 60 秒", 180: "每 3 分钟"}.get(n, "每 15 秒")
STARVOICE_TUNING: tuple[dict, ...] = (
    {"key": "voice_rate", "label": "语速", "sub": "VOICE RATE", "min": 110, "max": 280, "step": 10, "unit": ""},
    {"key": "volume", "label": "音量", "sub": "VOLUME", "min": 0, "max": 100, "step": 10, "unit": "%"},
    {"key": "alert_frequency", "label": "告警频率", "sub": "ALERT RATE", "min": 5, "max": 180, "step": 15, "choices": list(ALERT_FREQ_CHOICES)},
    {"key": "cooldown_seconds", "label": "防刷屏冷却", "sub": "ANTI-SPAM COOLDOWN", "min": 1, "max": 30, "step": 1, "unit": "s"},
    {"key": "shield_critical_pct", "label": "护盾危险阈值", "sub": "SHIELD CRITICAL", "min": 5, "max": 50, "step": 5, "unit": "%"},
    {"key": "hydrogen_fuel_low_pct", "label": "氢燃料低量", "sub": "HYDROGEN LOW", "min": 5, "max": 60, "step": 5, "unit": "%"},
    {"key": "quantum_fuel_low_pct", "label": "量子燃料低量", "sub": "QUANTUM LOW", "min": 5, "max": 50, "step": 5, "unit": "%"},
    {"key": "thirst_low_pct", "label": "水分提醒阈值", "sub": "THIRST LOW", "min": 5, "max": 60, "step": 5, "unit": "%"},
    {"key": "hunger_low_pct", "label": "饥饿提醒阈值", "sub": "HUNGER LOW", "min": 5, "max": 60, "step": 5, "unit": "%"},
    {"key": "countermeasure_low_count", "label": "诱饵余量提醒", "sub": "COUNTERMEASURE LOW", "min": 1, "max": 10, "step": 1, "unit": "发"},
)


def alert_freq_label(v) -> str:
    try:
        n = int(float(v))
    except Exception:
        n = 15
    return {5: "每 5 秒", 15: "每 15 秒", 30: "每 30 秒", 60: "每 60 秒", 180: "每 3 分钟"}.get(n, "每 15 秒")


def alert_freq_cycle(v, direction: int) -> int:
    try:
        n = int(float(v))
    except Exception:
        n = 15
    if n not in ALERT_FREQ_CHOICES:
        n = 15
    i = ALERT_FREQ_CHOICES.index(n) + (1 if direction > 0 else -1)
    return ALERT_FREQ_CHOICES[max(0, min(len(ALERT_FREQ_CHOICES) - 1, i))]


class VerseBridge:
    def __init__(self, config_path="config.json", *, legacy_config=None):
        self.config_path = Path(config_path)
        self._lifecycle = threading.RLock()
        self._lock = threading.RLock()
        self._logs = deque(maxlen=50)
        self._state = empty_state()
        self._client = self._session = None
        self._last_frame = 0.0
        self._last_alert_say_at = -1e9
        self.dialogue_sink = None
        # 17.0.6-Alpha1261230_8 T09g：队列快照出口，由星声 worker 注入（同 dialogue_sink 模式）。
        self.queue_sink = None
        self._turn = 0
        self._turn_lock = threading.Lock()
        self._cfg, self._config_warning = voice_config.load(self.config_path, legacy_config)
        if self._config_warning:
            self._log("warn", "sys", self._config_warning)
        self._alerts = FastAlerts(self._cfg.get("alert_thresholds"))
        self._speech = self._new_speech()
        self._sfx = CockpitSfx(self._cfg.get("tts"), app_root=self.config_path.resolve().parent)
        self._debrief = {
            "started_at": time.time(), "max_speed_mps": 0.0, "peak_g": 0.0,
            "min_shield_pct": None, "earned_uec": 0, "base_uec": None,
        }
        self._autoland = {"active": False, "stage": "idle"}

    def get_mobile_bridge_info(self) -> dict:
        return {"enabled": False, "running": False}

    def _get_sanitized_toggle_config(self) -> dict:
        with self._lock:
            tts = self._cfg.get("tts") or {}
            th = self._cfg.get("alert_thresholds") or {}
            return {"mute": bool(tts.get("mute", False)), "sfx_enabled": bool(tts.get("sfx_enabled", True)),
                    "toggles": {k: bool(th.get(k, _alert_default(k))) for k in ALL_ALERT_TOGGLES}}

    def _persist_config_unlocked(self) -> bool:
        try:
            voice_config.persist(self.config_path, self._cfg)
            self._config_warning = ""
            return True
        except (OSError, ValueError, TypeError, OverflowError):
            self._config_warning = "星声设置保存失败，已保留上次有效值。"
            self._log("warn", "sys", self._config_warning)
            return False

    def _commit_settings(self, candidate: dict) -> bool:
        """先验证临时设置，持久化成功再更新播放、音效和告警。"""
        old = self._cfg
        previous = old.get("tts", {})
        current = candidate.get("tts", {})
        rebuild = any(previous.get(k) != current.get(k) for k in
                      ("engine", "voice_name", "voice_rate", "voice_fx", "mute"))
        prior_speech = self._speech
        self._cfg = candidate
        replacement = None
        try:
            if rebuild:
                replacement = self._new_speech()
            if not self._persist_config_unlocked():
                raise ValueError("persistence")
        except Exception:
            self._cfg = old
            if replacement is not None:
                replacement.close()
            return False
        if replacement is not None:
            self._speech = replacement
            prior_speech.close()
        self._speech.volume = current.get("voice_volume", 0.9)
        self._sfx.update_config(current)
        if old.get("alert_thresholds") != candidate.get("alert_thresholds"):
            self._alerts.update_config(candidate.get("alert_thresholds"))
            if not candidate["alert_thresholds"].get("enable_warning_lights", True):
                self._speech.keep_components(())
        return True

    def apply_toggle(self, key: str, value: bool) -> dict:
        if not isinstance(value, bool):
            return {"ok": False, "error": "开关值无效"}
        with self._lock:
            candidate = deepcopy(self._cfg)
            tts = candidate["tts"]
            th = candidate["alert_thresholds"]
            if key == "mute":
                tts["mute"] = value
            elif key in ("sfx", "sfx_enabled"):
                tts["sfx_enabled"] = value
            elif key == "all_alerts":
                th.update({k: value for k in ALL_ALERT_TOGGLES})
            elif key in ALL_ALERT_TOGGLES:
                th[key] = value
            else:
                return {"ok": False, "error": "未知播报项目"}
            if not self._commit_settings(candidate):
                return {"ok": False, "error": "设置保存失败，已保留原值"}
            return {"ok": True, **self._get_sanitized_toggle_config()}

    def _voice_roots(self) -> tuple[Path, ...]:
        return self.config_path.resolve().parent, voice_config.ENGINE_DIR, voice_config.ENGINE_DIR.parent

    def _offline_voice_available(self, engine: str) -> bool:
        try:
            if engine == "soft_v2":
                from .softvoice import find_exe
            elif engine == "beichen_1978_v2":
                from .beichen import find_exe
            else:
                return False
            return any(find_exe(root) for root in self._voice_roots())
        except Exception:
            return False

    def _voice_catalog(self) -> list[dict]:
        from .custom_voices import list_custom_voices
        from importlib.util import find_spec
        online = find_spec("edge_tts") is not None and os.name == "nt"
        entries = []
        for v in STARVOICE_VOICES:
            if v["kind"] == "offline":
                if not self._offline_voice_available(v["engine"]):
                    continue
                available = True
            elif v["kind"] == "system":
                if os.name != "nt":
                    continue
                available = find_spec("comtypes") is not None
            else:
                available = online
            entries.append({**v, "available": available})
        seen = set()
        for root in self._voice_roots():
            try:
                local = list_custom_voices(root)
            except OSError:
                continue
            for item in local:
                key = item["id"]
                if key in seen or not re.fullmatch(r"[A-Za-z0-9_\-\u4e00-\u9fff]{1,48}", key):
                    continue
                seen.add(key)
                entries.append({"id": "custom_voice|" + key, "engine": "custom_voice", "voice_name": key,
                                "label": item["name"][:48], "kind": "custom", "lang": "zh",
                                "sub": "本机已安装的自定义音色", "available": os.name == "nt"})
        return entries

    @staticmethod
    def _mask_key(key: str) -> str:
        return "已保存" if key.strip() else ""



    def _get_voice_settings_unlocked(self) -> dict:
        tts = self._cfg.get("tts") or {}
        th = self._cfg.get("alert_thresholds") or {}
        sv = self._cfg.get("starvoice") if isinstance(self._cfg.get("starvoice"), dict) else {}
        engine = str(tts.get("engine") or "edge_tts").strip().lower()
        ctrl = self._cfg.get("controls") if isinstance(self._cfg.get("controls"), dict) else {}
        lang = "en" if str(ctrl.get("ui_language") or "").startswith("en") else "zh"
        voice_name = str(tts.get("voice_name") or "zh-CN-XiaoyiNeural").strip()
        voice_id = f"{engine}|{voice_name}"
        catalog = self._voice_catalog()
        current = next((v for v in catalog if v["id"] == voice_id), None)
        if current is None:
            current = {"label": voice_name, "sub": "未找到本机音色包，将尝试系统语音", "available": False}
        preset_id = str(sv.get("preset") or "normal").lower()
        if preset_id not in STARVOICE_PRESETS:
            preset_id = "normal"
        key = str(self._cfg.get("deepseek_api_key") or "").strip()
        volume = max(0, min(100, int(round(float(tts.get("voice_volume", 0.9) or 0) * 100))))
        rate = int(float(tts.get("voice_rate", 190) or 190))
        raw_tune = {**LOCKED_TUNING_DEFAULTS, **th, "voice_rate": rate, "volume": volume,
                    "alert_frequency": th.get("alert_frequency_s", LOCKED_TUNING_DEFAULTS["alert_frequency"])}
        tuning = []
        for spec in STARVOICE_TUNING:
            k = spec["key"]
            val = raw_tune.get(k, spec.get("min", 0))
            if k == "alert_frequency":
                disp = alert_freq_label(val)
            else:
                disp = f"{val}{spec.get('unit') or ''}"
            locked = False
            tuning.append({**spec, "value": val, "display": disp, "locked": locked})
        hf_raw = th.get("hf_alert_freqs") if isinstance(th.get("hf_alert_freqs"), dict) else {}
        hf_alerts = []
        for code, label, sub in HF_ALERTS:
            fv = hf_freq_value(hf_raw.get(code, hf_default_for(code)))
            hf_alerts.append({"code": code, "label": label, "sub": sub, "freq": fv, "display": hf_freq_label(fv)})
        return {
            "language": lang,
            "lang_label": "English" if lang == "en" else "中文",
            "squad_alerts": bool(sv.get("squad_alerts", True)),
            "mute": bool(tts.get("mute", False)),
            "volume": volume,
            "voice_rate": rate,
            "alert_frequency": raw_tune["alert_frequency"],
            "alert_frequency_label": alert_freq_label(raw_tune["alert_frequency"]),
            "tuning": tuning,
            "hf_alerts": hf_alerts,
            "config_warning": getattr(self, "_config_warning", ""),
            "voice_fx": str(tts.get("voice_fx") or "titan_v2").strip().lower(),
            "engine": engine,
            "voice_name": voice_name,
            "voice_id": voice_id,
            "voice_label": (current or {}).get("label") or voice_name,
            "voice_sub": (current or {}).get("sub") or engine,
            "voice_available": bool((current or {}).get("available", True)),
            "sfx_enabled": bool(tts.get("sfx_enabled", True)),
            "preset": preset_id,
            "preset_label": STARVOICE_PRESETS[preset_id]["label"],
            "alerts": {k: bool(th.get(k, _alert_default(k))) for k, _l, _s in STARVOICE_ALERTS},
            "ai_brain": {
                "configured": bool(key),
                "key_hint": self._mask_key(key),
                "base_url": str(self._cfg.get("deepseek_base_url") or ai_brain.DEFAULT_URL),
                "model": str(self._cfg.get("deepseek_model") or ai_brain.DEFAULT_MODEL),
            },
            "speech_ready": self._speech is not None,
            "voices": catalog,
            "fx_options": [dict(x) for x in STARVOICE_FX],
            "alerts_meta": [
                {"key": k, "label": label, "sub": sub, "enabled": bool(th.get(k, _alert_default(k)))}
                for k, label, sub in STARVOICE_ALERTS
            ],
            "presets": [
                {"id": pid, "label": p["label"], "sub": p["sub"], "rate": p["rate"], "cooldown": p["cooldown"]}
                for pid, p in STARVOICE_PRESETS.items()
            ],
        }

    def get_voice_settings(self) -> dict:
        with self._lock:
            return self._get_voice_settings_unlocked()

    def update_voice_settings(self, payload: dict | None = None) -> dict:
        if not isinstance(payload, dict):
            return {"ok": False, "error": "设置格式无效"}
        with self._lock:
            candidate = deepcopy(self._cfg)
            tts = candidate["tts"]
            th = candidate["alert_thresholds"]
            sv = candidate["starvoice"]
            # 一个请求只提交一次。预设提供初值，同次提交的逐项调整覆盖这些值。
            if "preset" in payload:
                pid = str(payload["preset"] or "").strip().lower()
                preset = STARVOICE_PRESETS.get(pid)
                if not preset:
                    return {"ok": False, "saved": False, "error": "未知说话预设"}
                sv["preset"] = pid
                tts["voice_rate"] = preset["rate"]
                th["cooldown_seconds"] = preset["cooldown"]
                candidate["persona_prompt"] = preset["prompt"]
            for key in ("mute", "sfx_enabled", "squad_alerts"):
                if key in payload:
                    if not isinstance(payload[key], bool):
                        return {"ok": False, "error": "语音开关无效"}
                    (sv if key == "squad_alerts" else tts)[key] = payload[key]
            voice_id = payload.get("voice_id")
            if "language" in payload:
                lang = "en" if str(payload["language"]).startswith("en") else "zh"
                candidate["controls"]["ui_language"] = lang
                if not voice_id and not str(tts.get("voice_name", "")).startswith(lang + "-"):
                    voice_id = "edge_tts|en-US-AriaNeural" if lang == "en" else DEFAULT_VOICE_ID
            if voice_id is not None:
                item = next((v for v in self._voice_catalog() if v["id"] == voice_id), None)
                if not item or not item["available"]:
                    return {"ok": False, "error": "音色不存在或所需语音包未安装，请检查可用音色"}
                tts.update(engine=item["engine"], voice_name=item["voice_name"])
                if item["kind"] in ("offline", "custom"):
                    tts["voice_fx"] = "none"
            if "voice_fx" in payload:
                fx = str(payload["voice_fx"]).strip().lower()
                if fx not in {x["id"] for x in STARVOICE_FX}:
                    return {"ok": False, "error": "不支持此音效滤镜"}
                tts["voice_fx"] = fx
            try:
                if "hf_alert_freqs" in payload:
                    levels = payload["hf_alert_freqs"]
                    if not isinstance(levels, dict):
                        raise ValueError
                    for key, value in levels.items():
                        if not isinstance(key, str) or isinstance(value, bool):
                            raise ValueError
                        code = key.strip().upper()
                        if code not in HF_ALERT_CODES or float(value) not in HF_ALERT_FREQ_CHOICES:
                            raise ValueError
                        th["hf_alert_freqs"][code] = int(float(value))
                for spec in STARVOICE_TUNING:
                    k = spec["key"]
                    if k not in payload:
                        continue
                    raw = payload[k]
                    if isinstance(raw, bool) or not spec["min"] <= float(raw) <= spec["max"]:
                        raise ValueError
                    value = int(round(float(raw)))
                    if k == "voice_rate":
                        tts["voice_rate"] = value
                        continue
                    if k == "volume":
                        tts["voice_volume"] = value / 100
                        continue
                    if k == "alert_frequency":
                        if float(raw) not in ALERT_FREQ_CHOICES:
                            raise ValueError
                        th["alert_frequency_s"] = value
                    else:
                        th[k] = float(raw) if k == "cooldown_seconds" else value
            except (ValueError, TypeError, OverflowError):
                return {"ok": False, "error": "语音调节数值或高频警告频率无效"}
            if not self._commit_settings(candidate):
                return {"ok": False, "error": "配置保存失败，已保留原设置", "saved": False}
            return {"ok": True, "saved": True, **self._get_voice_settings_unlocked()}

    def apply_voice_preset(self, name: str) -> dict:
        result = self.update_voice_settings({"preset": name})
        if result.get("ok"):
            result["message"] = f"已切换为「{result['preset_label']}」预设"
        return result

    def configure_ai_brain(self, api_key=None, base_url=None, model=None, clear: bool = False, test: bool = False) -> dict:
        """对模型目录做显式连通测试。独立报告保存与测试，绝不打开输入设备。"""
        with self._lock:
            candidate = deepcopy(self._cfg)
            if clear:
                candidate["deepseek_api_key"] = ""
            elif api_key is not None:
                candidate["deepseek_api_key"] = str(api_key or "").strip()
            if base_url is not None and str(base_url).strip():
                url = str(base_url).strip().rstrip("/")
                old_url = str(candidate.get("deepseek_base_url") or ai_brain.DEFAULT_URL).rstrip("/")
                if not ai_brain.valid_url(url):
                    return {"ok": False, "saved": False, "error": "请使用 HTTPS 地址或本机测试地址"}
                if url != old_url and api_key is None and candidate.get("deepseek_api_key"):
                    return {"ok": False, "saved": False, "error": "更换地址时请同时提供对应的 API 凭据"}
                candidate["deepseek_base_url"] = url
            if model is not None and str(model).strip():
                candidate["deepseek_model"] = str(model).strip()[:128]
            if not self._commit_settings(candidate):
                return {"ok": False, "saved": False, "test_ok": None, "error": "AI 配置保存失败，未发起测试"}
            brain = self._get_voice_settings_unlocked()["ai_brain"]
            result = {"ok": True, "saved": True, "test_ok": None, "ai_brain": brain}
        if clear:
            return {**result, "message": "已断开 AI 服务，本地播报仍可正常使用。"}
        if test and brain["configured"]:
            check = self.test_deepseek()
            return {**result, "test_ok": bool(check.get("ok")), "message": "设置已保存。" + str(check.get("message") or "连接测试失败。")}
        return {**result, "message": "AI 设置已保存，未测试连接。" if brain["configured"] else "未配置 AI 服务，本地播报不受影响。"}

    def landing_hint(self, action: str) -> dict:
        with self._lock:
            if action == "stop":
                self._autoland = {"active": False, "stage": "idle"}
                return {"ok": True, "message": "已关闭辅助降落提示。"}
            if action != "start" or self._cfg.get("auto_landing", {}).get("enabled") is False:
                return {"ok": False, "message": "辅助降落提示未开启。"}
            if not self._fresh() or self._state.get("pilot") is not True:
                return {"ok": False, "message": "请在驾驶席连接遥测后开启辅助降落提示。"}
            self._autoland = {"active": True, "stage": "approach", "ship": self._landing_context(self._state),
                              "speed_warned": False, "nav_warned": False, "gear_warned": False, "landed_since": None}
            return {"ok": True, "message": "辅助降落提示已开启，请手动操作起落架和引擎。"}

    @staticmethod
    def _landing_context(snapshot):
        return (snapshot.get("ship_class"), snapshot.get("ship_name"), snapshot.get("player_name"))

    def _tick_landing_hint_unlocked(self, snapshot: dict) -> list[str]:
        state = self._autoland
        if not state["active"]:
            return []
        if (not snapshot.get("connected") or snapshot.get("pilot") is not True or
                self._landing_context(snapshot) != state.get("ship") or
                self._cfg.get("auto_landing", {}).get("enabled") is False):
            self._autoland = {"active": False, "stage": "idle"}
            return []
        speed = snapshot.get("speed_mps")
        now = time.monotonic()
        if snapshot.get("is_landed") is True and speed is not None and speed < 2.5:
            state["landed_since"] = now if state["landed_since"] is None else state["landed_since"]
            if now - state["landed_since"] >= 0.8:
                self._autoland = {"active": False, "stage": "landed"}
                return ["已安全着陆，请按需要手动关闭引擎。"]
            return []
        state["landed_since"] = None
        messages = []
        if speed is not None and speed >= 90 and not state["speed_warned"]:
            state["speed_warned"] = True
            messages.append("当前空速偏高，请提前减速进近。")
        if snapshot.get("master_mode") == "navigation" and not state["nav_warned"]:
            state["nav_warned"] = True
            messages.append("当前处于导航模式，请检查起落架部署条件。")
        altitude = snapshot.get("altitude_m")
        limit = max(30, min(200, self._cfg.get("auto_landing", {}).get("gear_deploy_alt_m", 80)))
        proximity = any(w in ("PROX", "PROX_CRITICAL") for w in snapshot.get("warnings") or ())
        if snapshot.get("landing_gear_down") is True:
            state["stage"] = "gear_deployed"
        elif (altitude is not None and altitude <= limit) or (altitude is None and proximity):
            state["stage"] = "gear_check"
            if not state["gear_warned"]:
                state["gear_warned"] = True
                messages.append("进入进近区，请手动确认并放下起落架。")
        return messages

    def speak_text(self, text: str, ttl: float = 20, priority: int = 2) -> dict:
        with self._lock:
            if self._cfg["starvoice"].get("squad_alerts", True) is False:
                return {"ok": False, "message": "小队播报已关闭"}
            clean = ai_brain.redact(str(text or "").strip()[:300], self._cfg)
            accepted = bool(clean and self._speech.say(clean, ttl=max(1, min(float(ttl), 120)),
                                                       priority=max(1, min(int(priority), 2))))
            return {"ok": accepted, "message": "已加入语音队列" if accepted else "语音静音或设备不可用"}

    def _begin_dialogue(self):
        # #18 的轮次隔离。仅在播放设备接受播报后产生 reply，绝不模拟唤醒或识别。
        with self._turn_lock:
            self._turn += 1
            turn = self._turn
        ended = False
        seq = 0

        def emit(phase, text=None, level=None):
            nonlocal ended, seq
            with self._turn_lock:
                if ended or turn != self._turn or self.dialogue_sink is None:
                    return
                if phase == "end":
                    ended = True
                seq += 1
                packet = {"phase": phase, "turn": turn, "seq": seq, "at": int(time.time()*1000),
                          "source": "speech"}
                if text is not None:
                    packet["text"] = ai_brain.redact(str(text), self._cfg)[:320]
                if level is not None:
                    packet["level"] = round(max(0, min(1, float(level))), 3)
                self.dialogue_sink(packet)
        return emit

    def _new_speech(self):
        return SpeechQueue(self._cfg.get("tts"), lambda msg: self._log("warn", "fast", msg),
                           dialogue_factory=self._begin_dialogue, state_dir=self.config_path.resolve().parent,
                           queue_sink=self._emit_speech_queue)

    def _emit_speech_queue(self, snapshot: dict) -> None:
        # 17.0.6-Alpha1261230_8 T09g：SpeechQueue 重建后仍指向当前 worker 注入的 sink。
        sink = getattr(self, "queue_sink", None)
        if sink is not None:
            try:
                sink(snapshot)
            except Exception:
                pass

    def speech_snapshot(self) -> dict:
        """state 接口兜底用的最新队列快照（事件可能丢，这里每次都取实时值）。"""
        with self._lock:
            speech = self._speech
        if speech is None:
            return {"seq": 0, "queue": [], "current": ""}
        try:
            return speech.snapshot()
        except Exception:
            return {"seq": 0, "queue": [], "current": ""}


    def _log(self, level, source, message):
        with self._lock:
            self._logs.append({"ts": time.strftime("%H:%M:%S"), "level": level,
                               "source": source, "message": ai_brain.redact(message, self._cfg)})

    def _on_frame(self, client, snapshot, session):
        with self._lock:
            if client is not self._client:
                return
            if session is not self._session:
                self._session = session
                self._autoland = {"active": False, "stage": "idle"}
                self._speech.keep_components(())
                self._alerts = FastAlerts(self._cfg.get("alert_thresholds"))
            if snapshot["status_text"] != self._state["status_text"]:
                self._log("info" if snapshot["connected"] else "warn", "sys", snapshot["status_text"])
            snapshot["ship_name"] = ai_brain.redact(snapshot["ship_name"], self._cfg)
            active_lights = ()
            try:
                messages = self._alerts.evaluate(snapshot)
                if snapshot["connected"] and self._cfg["alert_thresholds"].get("enable_warning_lights", True):
                    active_lights = self._alerts.warnings
            except Exception as exc:
                # 单个告警评估异常绝不能杀死遥测线程，否则内核仍在线、试听正常，但所有自动播报都停止。
                self._log("error", "fast", f"告警评估异常（已跳过本帧）：{type(exc).__name__}: {exc}")
                messages = []
            self._speech.keep_components(active_lights)
            autoland_msgs = self._tick_landing_hint_unlocked(snapshot)
            if autoland_msgs:
                messages = list(messages) + autoland_msgs
            snapshot["warnings"] = list(self._alerts.warnings)
            # Update lightweight flight black-box debrief stats
            if snapshot.get("mode") == "live":
                db = self._debrief
                spd_v = snapshot.get("speed_mps")
                if spd_v is not None and spd_v > db["max_speed_mps"]:
                    db["max_speed_mps"] = round(float(spd_v), 1)
                g_v = (snapshot.get("vitals") or {}).get("g_force")
                if g_v is not None and abs(g_v) > db["peak_g"]:
                    db["peak_g"] = round(abs(float(g_v)), 2)
                sh_v = (snapshot.get("shields") or {}).get("avg")
                if sh_v is not None and snapshot.get("shields_powered") is True:
                    if db["min_shield_pct"] is None or sh_v < db["min_shield_pct"]:
                        db["min_shield_pct"] = round(float(sh_v), 1)
                uec_v = snapshot.get("uec_balance")
                if uec_v is not None:
                    if db["base_uec"] is None:
                        db["base_uec"] = int(uec_v)
                    else:
                        delta = int(uec_v) - db["base_uec"]
                        if delta > db["earned_uec"]:
                            db["earned_uec"] = delta
                snapshot["debrief"] = {
                    "duration_s": int(max(0, time.time() - db["started_at"])),
                    "max_speed_mps": db["max_speed_mps"],
                    "peak_g": db["peak_g"],
                    "min_shield_pct": db["min_shield_pct"],
                    "earned_uec": db["earned_uec"],
                }
            self._state = snapshot
            self._last_frame = time.monotonic()
            # Silent automatic fallback: simulated warnings must not sound like live ones.
            # 17.0.6Sigma-r2：彻底移除全局 5 秒播报闸门；事件/模式/登船/紧急/高度各自直接入队，
            # 高频持续告警由 FastAlerts 的逐项频率计时器控制。
            if snapshot["connected"]:
                urgent_terms = (
                    "生命值", "血氧", "濒临失效", "导弹", "雷达锁定", "雷达照射", "受击", "拉起", "撞地", "碰撞预警",
                    "黑视", "红视", "松杆", "损毁", "严重受损", "受损失效", "异常自转",
                    "震荡自转", "力矩失衡", "疑似起火", "座舱起火", "引擎故障", "电源故障",
                    "下沉率过大", "不要下沉", "生命维持系统受损", "重力发生器受损",
                    "驾驶员已倒地", "高度过低", "下降速率偏高", "请放下起落架",
                )
                def _msg_rank(m):
                    if any(k in m for k in urgent_terms):
                        return -1
                    if "检测到已登舰" in m or "欢迎登舰" in m or "欢迎登船" in m:
                        return 0
                    if ("已切换至导航模式" in m) or ("已切回战斗模式" in m):
                        return 1
                    if "已安全着陆" in m:
                        return 2
                    if any(k in m for k in ("请检查补给品", "交通委", "航道千万条", "道路千万条", "武器自检", "飞船系统正在自检", "自检完成")):
                        return 4
                    if any(k in m for k in ("已锁定 ", "校准完成", "跃迁", "后抵达", "已抵达 ")):
                        return 5
                    if m.startswith("高度") and not any(k in m for k in ("过低", "起落架")):
                        return 6
                    return 7
                for message in sorted(messages, key=_msg_rank):
                    self._log("warn", "fast", message)
                    is_alt = message.startswith("高度") and not any(k in message for k in ("过低", "起落架"))
                    is_landed_msg = "已安全着陆" in message
                    is_mode_switch = ("已切换至导航模式" in message) or ("已切回战斗模式" in message)
                    is_boarding = ("检测到已登舰" in message) or ("欢迎登舰" in message) or ("欢迎登船" in message)
                    is_boarding_event = is_boarding or any(k in message for k in (
                        "请检查补给品", "交通委", "航道千万条", "道路千万条", "武器自检", "飞船系统正在自检", "自检完成",
                    ))
                    qt_kws = ("已锁定 ", "校准完成", "跃迁", "后抵达", "已抵达 ")
                    is_qt_msg = (not is_mode_switch) and any(k in message for k in qt_kws)
                    is_urgent = any(k in message for k in urgent_terms)
                    is_gpws_sfx = any(k in message for k in (
                        "立即拉起", "撞地", "碰撞预警", "下降速率偏高", "不要下沉", "请放下起落架", "高度过低",
                    ))
                    # Aviation EGPWS style: play Whoop-Whoop simultaneously with altitude callouts when descending fast
                    fast_descent_alt = (
                        is_alt
                        and (
                            snapshot.get("impact_risk") in ("pull_up", "caution")
                            or (snapshot.get("vertical_speed_mps") is not None and snapshot.get("vertical_speed_mps") <= -12.0)
                        )
                    )
                    spoken = False
                    # 17.0.6-Alpha1261230_8 T09f：把 FastAlerts 带出的告警来源码传给队列做同源压缩。
                    say_code = getattr(message, "code", None)
                    if is_boarding or is_boarding_event:
                        # 登船欢迎/彩蛋/补给检查：每次入座事件必播；r19：只有欢迎语可打断当前播报，
                        # 彩蛋/装备检查/自检开始/自检完成只排队，确保含船名的欢迎语整句播完、不被自检语音切断。
                        spoken = self._speech.say(
                            message,
                            ttl=45.0,
                            priority=0,
                            replace_same_priority=False,
                            interrupt_current=is_boarding,
                            interrupt_lower_only=True,
                            alert=False,
                            code=say_code,
                        )
                    elif is_landed_msg:
                        self._sfx.play("touchdown")
                        spoken = self._speech.say(
                            message,
                            ttl=6.0,
                            priority=0,
                            replace_same_priority=False,
                            drop_keywords=("高度", "下降", "拉起", "撞地", "碰撞预警", "已离地升空"),
                            interrupt_current=True,
                            interrupt_lower_only=True,
                            alert=False,
                            code=say_code,
                        )
                    elif is_mode_switch:
                        # 模式切换优先于普通播报，保留飞行紧急警告。
                        spoken = self._speech.say(
                            message,
                            ttl=10.0,
                            priority=0,
                            replace_same_priority=False,
                            interrupt_current=True,
                            interrupt_lower_only=True,
                            alert=False,
                            code=say_code,
                        )
                    elif is_urgent:
                        spoken = self._speech.say(
                            message,
                            ttl=12.0,
                            priority=-1,
                            replace_same_priority=False,
                            interrupt_current=True,
                            interrupt_lower_only=True,
                            alert=False,
                            code=say_code,
                        )
                        if spoken:
                            if is_gpws_sfx:
                                self._sfx.play("gpws")
                            elif "敌方导弹" in message:
                                self._sfx.play("rwr_missile")
                            elif "导弹锁定" in message or "雷达锁定" in message or "雷达照射" in message:
                                self._sfx.play("rwr_lock")
                    elif is_qt_msg:
                        self._speech.say(
                            message,
                            ttl=7.0,
                            priority=1,
                            drop_keywords=qt_kws,
                            interrupt_if_matching=qt_kws,
                            interrupt_current=False,
                            alert=False,
                            code=say_code,
                        )
                    elif is_alt:
                        spoken = self._speech.say(
                            message,
                            ttl=4.0,
                            priority=1,
                            replace_same_priority=False,
                            interrupt_current=True,
                            interrupt_lower_only=True,
                            alert=False,
                            code=say_code,
                        )
                        if spoken and fast_descent_alt:
                            self._sfx.play("gpws")
                    else:
                        spoken = self._speech.say(
                            message,
                            ttl=120.0,
                            priority=2,
                            replace_same_priority=False,
                            interrupt_current=False,
                            alert=True,
                            code=say_code,
                        )
                        if spoken and is_gpws_sfx:
                            self._sfx.play("gpws")

    def _fresh(self):
        # 只看遥测帧新鲜度：动作清单拉取失败不应被判成“遥测未连接”。
        return (self._last_frame > 0
                and self._state.get("connected") is True
                and time.monotonic() - self._last_frame < STALE_SECONDS)

    def get_state(self) -> dict:
        with self._lock:
            state = deepcopy(self._state)
            state["recent_logs"] = deepcopy(list(self._logs))
            state["mobile_bridge"] = self.get_mobile_bridge_info()
            if not self._fresh():
                self._autoland = {"active": False, "stage": "idle"}
            stage_labels = {"idle": "待命", "approach": "下滑道进近中", "gear_check": "请检查起落架", "gear_deployed": "起落架已部署 · 等待接地", "landed": "已着陆"}
            state["auto_landing"] = {
                "active": bool(self._autoland.get("active")),
                "stage": self._autoland.get("stage", "idle"),
                "stage_text": stage_labels.get(self._autoland.get("stage", "idle"), "待命"),
            }
            return state

    def start(self, mock: bool = False) -> dict:
        with self._lifecycle:
            if self._client and self._client.mock == bool(mock):
                return {"ok": True, "mode": self.get_state()["mode"]}
            if self._client:
                self.stop()
            with self._lock:
                client = TelemetryClient(
                    self._cfg, lambda state, session: self._on_frame(client, state, session),
                    mock=bool(mock))
                self._client = client
            client.start()
            return {"ok": True, "mode": self.get_state()["mode"]}

    def stop(self) -> dict:
        with self._lifecycle:
            with self._lock:
                client, self._client = self._client, None
                self._session = None
                self._last_frame = 0
                self._autoland = {"active": False, "stage": "idle"}
                self._state = empty_state()
                speech, self._speech = self._speech, self._new_speech()
                if client:
                    self._log("info", "sys", "遥测监听已停止。")
            if client:
                client.stop()
            speech.close()
            return {"ok": True, "mode": "disconnected"}

    def reload_config(self) -> dict:
        with self._lifecycle, self._lock:
            try:
                cfg = voice_config.read_config(self.config_path)
            except (ValueError, OSError, OverflowError):
                self._config_warning = "配置读取失败，已保留原设置。"
                return {"ok": False, "message": self._config_warning}
            for key in ("telemetry_host", "telemetry_port", "passphrase"):
                cfg[key] = self._cfg.get(key)
            previous = self._cfg
            self._cfg = cfg
            if cfg["alert_thresholds"] != previous["alert_thresholds"]:
                self._alerts.update_config(cfg["alert_thresholds"])
                if not cfg["alert_thresholds"].get("enable_warning_lights", True):
                    self._speech.keep_components(())
            if cfg["tts"] != previous["tts"]:
                old, self._speech = self._speech, self._new_speech()
                self._sfx.update_config(cfg["tts"])
                old.close()
            self._config_warning = ""
            return {"ok": True}

    def clear_speech(self) -> dict:
        with self._lock:
            self._speech.clear_queue()
        self._log("info", "fast", "已停止当前播报并清空待播队列。")
        return {"ok": True, "message": "已停止当前播报并清空待播队列。"}

    def test_tts(self, text: str = VOICE_TEST_TEXT) -> dict:
        with self._lock:
            ok = self._speech.say(ai_brain.redact(str(text or ""), self._cfg), ttl=35, priority=0, interrupt_current=True)
            message = "测试语音已排队。" if ok else "语音已静音、设备不可用或队列已满。"
            self._log("info" if ok else "warn", "fast", message)
            return {"ok": ok, "message": message}

    def status_report(self) -> dict:
        """一键播报飞船状态：按快照逐项生成状态文案并排队播报（人工触发，不占告警节流）。"""
        # 刚连上游戏的瞬间可能尚未收到 Python 侧首帧；最多等 1.5 秒，不要误报“遥测未连接”。
        # 注意：等待期间必须释放 self._lock，否则 _on_frame 无法写入首帧，会造成必然超时。
        wait_until = time.monotonic() + 1.5
        while True:
            with self._lock:
                if self._fresh():
                    break
            if time.monotonic() >= wait_until:
                break
            time.sleep(0.05)
        with self._lock:
            speech = self._speech
            fresh = self._fresh()
            state = deepcopy(self._state) if fresh else {"mode": "disconnected", "connected": False}
        if speech is None or getattr(speech, "muted", False):
            return {"ok": False, "speak_ok": False, "message": "语音已静音或不可用，请先开启语音播报。"}
        if not fresh:
            message = "遥测首帧尚未到达，请稍后再试。"
            self._log("warn", "fast", message)
            return {"ok": False, "speak_ok": False, "message": message}
        segments = ai_brain.ship_status_segments(state)
        queued = 0
        for i, seg in enumerate(segments):
            first = i == 0
            ok = speech.say(
                seg,
                ttl=90.0,
                priority=1,
                replace_same_priority=first,
                interrupt_current=first,
                alert=False,
            )
            if ok:
                queued += 1
        if not queued:
            message = "语音队列已满或设备不可用，未能播报飞船状态。"
            self._log("warn", "fast", message)
            return {"ok": False, "speak_ok": False, "message": message, "segments": []}
        if not fresh:
            message = "遥测未连接，状态未知。"
        elif len(segments) > 1:
            message = f"正在逐项播报飞船状态（共 {len(segments)} 段）。"
        else:
            message = "正在播报飞船状态。"
        self._log("info", "fast", "已触发一键播报飞船状态。")
        return {"ok": True, "speak_ok": True, "message": message, "segments": segments}

    def test_sfx(self, cue: str = "gpws") -> dict:
        ok = self._sfx.play(cue, force=True)
        return {"ok": ok, "message": f"音效 {cue} 已播放。" if ok else f"未找到音效文件 {cue}。"}

    def test_deepseek(self, api_key=None, base_url=None, model=None) -> dict:
        with self._lock:
            cfg = self._cfg
        configured_url = cfg.get("deepseek_base_url") or ai_brain.DEFAULT_URL
        if api_key is None and base_url and base_url.rstrip("/") != configured_url.rstrip("/"):
            return {"ok": False, "message": "更换地址时请同时提供对应的 API 凭据。"}
        result = ai_brain.test_connection(
            cfg.get("deepseek_api_key", "") if api_key is None else api_key,
            base_url or configured_url, model or cfg.get("deepseek_model") or ai_brain.DEFAULT_MODEL)
        self._log("ai" if result["ok"] else "warn", "ai", result["message"])
        return result
