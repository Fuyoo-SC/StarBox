"""星声本机配置。读取异常保留原件，版本迁移不改写旧文件，写入成功后再切换内存设置。"""
from __future__ import annotations

from copy import deepcopy
from pathlib import Path
import hashlib
import json
import math
import os
import tempfile

from .fast_alerts import HF_ALERT_CODE_DEFAULTS, hf_default_for, hf_migrate_freq

SCHEMA = 2
ENGINE_DIR = Path(__file__).resolve().parent.parent
SECTIONS = ("controls", "tts", "alert_thresholds", "mobile_bridge", "auto_landing", "starvoice")


def _merge(base: dict, value: dict) -> dict:
    result = deepcopy(base)
    for key, item in value.items():
        if isinstance(item, dict) and isinstance(result.get(key), dict):
            result[key] = _merge(result[key], item)
        else:
            result[key] = deepcopy(item)
    return result


def _number(value, lo, hi) -> bool:
    return (isinstance(value, (int, float)) and not isinstance(value, bool)
            and math.isfinite(value) and lo <= value <= hi)


def validate(value: dict) -> None:
    if not isinstance(value, dict) or any(not isinstance(value.get(k, {}), dict) for k in SECTIONS):
        raise ValueError("配置结构无效")
    schema = value.get("starbox_voice_schema", 1)
    if type(schema) is not int or schema not in (1, SCHEMA):
        raise ValueError("配置版本不支持")
    for name in ("deepseek_api_key", "deepseek_base_url", "deepseek_model", "passphrase"):
        if not isinstance(value.get(name, ""), str):
            raise ValueError("连接字段无效")
    tts = value.get("tts", {})
    for field in ("engine", "voice_name", "voice_fx"):
        if not isinstance(tts.get(field, ""), str):
            raise ValueError("音色字段无效")
    for field in ("mute", "sfx_enabled"):
        if not isinstance(tts.get(field, False), bool):
            raise ValueError("语音开关无效")
    if not _number(tts.get("voice_volume", 0.9), 0, 1) or not _number(tts.get("voice_rate", 190), 60, 400):
        raise ValueError("音量或语速无效")
    threshold = value.get("alert_thresholds", {})
    frequencies = threshold.get("hf_alert_freqs", {})
    if not isinstance(frequencies, dict) or any(not _number(v, -1, 86400) for v in frequencies.values()):
        raise ValueError("高频警告格式无效")
    heights = threshold.get("landing_callouts_m", [])
    if not isinstance(heights, list) or any(not _number(v, 0, 100000) for v in heights):
        raise ValueError("降落高度设置无效")
    for field, item in threshold.items():
        if field.startswith("enable_") and not isinstance(item, bool):
            raise ValueError("告警开关无效")
        if field.endswith("_pct") and not _number(item, 0, 100):
            raise ValueError("告警阈值无效")
        if field.endswith("_interval_s") or field in ("cooldown_seconds", "alert_frequency_s", "countermeasure_low_count"):
            if not _number(item, -1, 86400):
                raise ValueError("告警参数无效")
    if not isinstance(value.get("starvoice", {}).get("squad_alerts", True), bool):
        raise ValueError("小队播报开关无效")
    if not isinstance(value.get("auto_landing", {}).get("enabled", True), bool):
        raise ValueError("进近提醒开关无效")
    if not _number(value.get("auto_landing", {}).get("gear_deploy_alt_m", 80), 0, 10000):
        raise ValueError("进近高度无效")


def safe_config(raw: dict) -> dict:
    validate(raw)
    cfg = deepcopy(raw)
    cfg["starbox_voice_schema"] = SCHEMA
    cfg.setdefault("controls", {}).update(ptt_enabled=False, wake_mode="off")
    cfg.setdefault("mobile_bridge", {}).update(enabled=False)
    cfg.setdefault("auto_landing", {}).update(auto_engine_off=False, auto_gear=False)
    cfg["auto_detect_passphrase"] = False
    cfg.setdefault("starvoice", {}).setdefault("preset", "normal")
    cfg.setdefault("tts", {}).setdefault("sfx_enabled", True)
    th = cfg.setdefault("alert_thresholds", {})
    th.setdefault("enable_ship_self_check", True)
    th.setdefault("enable_weapon_self_check", True)
    # 17.0.6-Alpha1261230_8 T09d：频率挡位 10/60/180/300 → 5/15/30/60/180。
    # 全局与逐项共用同一就近迁移（10→15、60→60、180→180、300→180），已是新档位值的保留，
    # 其它非法值回落该项默认；-1（仅播报一次）语义保留。
    th["alert_frequency_s"] = hf_migrate_freq(th.get("alert_frequency_s"))
    raw_hf = th.get("hf_alert_freqs")
    clean_hf = {}
    if isinstance(raw_hf, dict):
        for code, value in raw_hf.items():
            key = str(code).strip().upper()
            clean_hf[key] = hf_migrate_freq(value, hf_default_for(key))
    for code, default in HF_ALERT_CODE_DEFAULTS.items():
        clean_hf.setdefault(code, default)
    th["hf_alert_freqs"] = clean_hf
    cfg["alerts_defaults_v3"] = True
    cfg["hf_defaults_v2"] = True
    return cfg


def read_config(path: Path) -> dict:
    raw = json.loads(path.read_text(encoding="utf-8-sig"))
    validate(raw)
    defaults = json.loads((ENGINE_DIR / "config.example.json").read_text(encoding="utf-8-sig"))
    return safe_config(_merge(defaults, raw))


def _write(path: Path, data: bytes) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, name = tempfile.mkstemp(prefix=path.name + ".", suffix=".tmp", dir=path.parent)
    try:
        with os.fdopen(fd, "wb") as output:
            output.write(data)
            output.flush()
            os.fsync(output.fileno())
        os.replace(name, path)
    finally:
        try:
            os.unlink(name)
        except FileNotFoundError:
            pass


def invalid_backup(source: Path, dest: Path) -> None:
    original = source.read_bytes()
    marker = hashlib.sha256(original).hexdigest()[:16]
    backup = dest.with_name(dest.name + ".invalid-" + marker + ".bak")
    if not backup.exists() or backup.read_bytes() != original:
        _write(backup, original)


def persist(path: Path, config: dict) -> None:
    candidate = safe_config(config)
    # 游戏凭据始终由本机星桥在会话启动时传入，不复制到星声保存的偏好。
    candidate.pop("passphrase", None)
    candidate.pop("telemetry_host", None)
    candidate.pop("telemetry_port", None)
    data = (json.dumps(candidate, ensure_ascii=False, allow_nan=False, indent=2) + "\n").encode("utf-8")
    if path.exists():
        try:
            read_config(path)
        except (OSError, ValueError, OverflowError):
            invalid_backup(path, path)
    _write(path, data)
    # 提交之后才更新恢复副本。副本失败不改变主文件保存结果。
    try:
        _write(path.with_name(path.name + ".last-good"), data)
    except OSError:
        pass


def load(path: Path, legacy: Path | None = None) -> tuple[dict, str]:
    defaults = safe_config(json.loads((ENGINE_DIR / "config.example.json").read_text(encoding="utf-8-sig")))
    last_good = path.with_name(path.name + ".last-good")
    source = path if path.is_file() else (last_good if last_good.is_file() else legacy)
    if not source or not source.is_file():
        return defaults, ""
    try:
        cfg = read_config(source)
    except (OSError, ValueError, OverflowError):
        warning = "星声配置损坏，原件已保留。"
        try:
            invalid_backup(source, path)
        except OSError:
            warning += "备份失败，请检查目录写入权限。"
        if source != last_good and last_good.is_file():
            try:
                return read_config(last_good), warning + "已恢复上次有效设置。"
            except (OSError, ValueError, OverflowError):
                pass
        return defaults, warning + "暂用默认值，确认设置并保存后生效。"
    if source == legacy and source != path:
        try:
            persist(path, cfg)
        except (OSError, ValueError):
            return cfg, "已读取旧配置，但无法保存到新位置。原件未修改。"
        return cfg, "已迁移旧版偏好，原件未修改。语音输入保持关闭。"
    return cfg, "" if source == path else "已从上次有效设置恢复。"
