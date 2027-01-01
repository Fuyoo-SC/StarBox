#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""17.0.6-Alpha1261230_8 T09 语音队列 / 频率挡位 / 首次必播自测。

不依赖音频设备与网络：用假的占位播报线程驱动 SpeechQueue（绝不合成、绝不播放），
用假遥测快照驱动 FastAlerts。运行：python -I -B tests\\speech_queue_test.py
"""
import sys
import threading
import time
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
ENGINE_DIR = ROOT / "voice" / "engine"
if str(ENGINE_DIR) not in sys.path:
    sys.path.insert(0, str(ENGINE_DIR))

from core.fast_alerts import (  # noqa: E402
    FastAlerts, SpeechQueue,
    HF_ALERT_CODE_DEFAULTS, HF_ALERT_DEFAULT_FREQ, HF_ALERT_FREQ_CHOICES,
    hf_migrate_freq,
)
from core import voice_config  # noqa: E402

FAILURES = []


def check(name, cond, detail=""):
    status = "PASS" if cond else "FAIL"
    print(f"[{status}] {name}" + (f"  {detail}" if detail and not cond else ""))
    if not cond:
        FAILURES.append(name)


def new_queue(sink=None):
    """构造一个不会真正合成/播放的队列：占住播报线程位，say() 就不会拉起 VerseTTS。"""
    q = SpeechQueue({}, on_error=None, queue_sink=sink)
    q.muted = False
    q._thread = threading.current_thread()
    return q


# ---------------------------------------------------------------------------
# T09e/T09f：队列上限 3、满时弃置、P-1/P0 顶替最低、同源压缩、相同文本合并
# ---------------------------------------------------------------------------
def test_capacity_and_eviction():
    q = new_queue()
    check("上限3-入队三条", all(q.say(t, priority=2) for t in ("一", "二", "三")))
    check("上限3-快照长度", q.snapshot()["queue"] == ["一", "二", "三"], str(q.snapshot()))
    check("普通满时弃置-返回False", q.say("四", priority=2) is False)
    check("普通满时弃置-队列不变", q.snapshot()["queue"] == ["一", "二", "三"])

    q = new_queue()
    for t in ("甲", "乙", "丙"):
        q.say(t, priority=2)
    check("P-1 不被弃置", q.say("紧急！导弹来袭", priority=-1, ttl=12.0) is True)
    snap = q.snapshot()["queue"]
    check("P-1 顶替最低优先级", snap[0] == "紧急！导弹来袭" and "甲" not in snap and len(snap) == 3, str(snap))

    q = new_queue()
    for t in ("甲", "乙", "丙"):
        q.say(t, priority=2)
    check("P0 不被弃置", q.say("欢迎登舰", priority=0) is True)
    snap = q.snapshot()["queue"]
    check("P0 顶替最低优先级", snap[0] == "欢迎登舰" and len(snap) == 3, str(snap))


def test_source_compression():
    q = new_queue()
    q.say("护盾偏低，剩余50%。", code="SHIELD_LOW")
    q.say("护盾偏低，剩余45%。", code="SHIELD_LOW")
    q.say("护盾偏低，剩余40%。", code="SHIELD_LOW")
    snap = q.snapshot()["queue"]
    check("同源压缩-只留最新一条", snap == ["护盾偏低，剩余40%。"], str(snap))

    q = new_queue()
    q.say("量子燃料不足。")
    q.say("量子燃料不足。")
    check("相同文本合并", q.snapshot()["queue"] == ["量子燃料不足。"])

    q = new_queue()
    check("P0 入队", q.say("检测到已登舰", priority=0, code="BOARD") is True)
    check("普通入队-同源不吞 P0", q.say("普通条目A", priority=2, code="BOARD") is True)
    snap = q.snapshot()["queue"]
    check("P0 不与普通条目合并", snap == ["检测到已登舰", "普通条目A"], str(snap))
    q.say("普通条目B", priority=2, code="BOARD")
    snap = q.snapshot()["queue"]
    check("同源压缩只替换普通条目", snap == ["检测到已登舰", "普通条目B"], str(snap))
    q.say("普通条目C", priority=2)
    q.say("普通条目D", priority=2)  # 满队后普通条目弃置，P0 仍在
    snap = q.snapshot()["queue"]
    check("满队弃置不影响 P0", snap[0] == "检测到已登舰" and len(snap) == 3, str(snap))


def test_snapshot_and_ttl():
    events = []
    q = new_queue(sink=events.append)
    check("快照-初始形状", q.snapshot() == {"seq": 0, "queue": [], "current": ""})
    q.say("第一条", priority=2)
    q.say("第二条", priority=2)
    q.say("第三条", priority=2)
    q.say("第四条", priority=2)  # 弃置，不改快照内容
    seqs = [e["seq"] for e in events]
    check("快照-seq 单调递增", all(b > a for a, b in zip(seqs, seqs[1:])) and len(seqs) >= 3, str(seqs))
    check("快照-事件即快照", all(set(e) == {"seq", "queue", "current"} for e in events))
    q.clear_queue()
    check("清空队列后快照为空", q.snapshot()["queue"] == [])

    q = new_queue()
    q.say("过期普通", priority=2, ttl=0.1)
    q.say("过期紧急", priority=-1, ttl=0.1)
    time.sleep(0.2)
    snap = q.snapshot()["queue"]
    check("TTL 到期-P2 丢弃", "过期普通" not in snap, str(snap))
    check("TTL 到期-P-1 不丢", "过期紧急" in snap, str(snap))


# ---------------------------------------------------------------------------
# T09c：首次必播（进入 / 间隔内抑制 / 恢复 / 再次进入）
# ---------------------------------------------------------------------------
def test_first_speech_always():
    fa = FastAlerts({"hf_alert_freqs": {"HEALTH_LOW": 180}})
    m1 = fa.evaluate({"vitals": {"health_pct": 40}}, now=100.0)
    check("首次跌破-必播", any("生命值" in m for m in m1), str(m1))
    check("文案带来源码", any(getattr(m, "code", None) == "HEALTH_LOW" for m in m1), str(m1))
    m2 = fa.evaluate({"vitals": {"health_pct": 39}}, now=101.0)
    check("间隔内-抑制重复", not any("生命值" in m for m in m2), str(m2))
    fa.evaluate({"vitals": {"health_pct": 90}}, now=102.0)  # 恢复（> 阈值 + 5）
    m3 = fa.evaluate({"vitals": {"health_pct": 41}}, now=103.0)
    check("恢复后再次跌破-必播", any("生命值" in m for m in m3), str(m3))
    m4 = fa.evaluate({"vitals": {"health_pct": 40}}, now=104.0)
    check("再次进入后的重复仍按间隔", not any("生命值" in m for m in m4), str(m4))


# ---------------------------------------------------------------------------
# T09d：挡位表 / 就近迁移 / 存档迁移
# ---------------------------------------------------------------------------
def test_freq_choices_and_migration():
    check("挡位表-5 档", HF_ALERT_FREQ_CHOICES == (5, 15, 30, 60, 180))
    check("默认档-15", HF_ALERT_DEFAULT_FREQ == 15)
    expected = {
        "THIRST_LOW": 180, "HUNGER_LOW": 180, "HEALTH_LOW": 180, "OXYGEN_LOW": 180,
        "SHIELD_LOW": 60, "SHIELD_CRITICAL": 15, "HYDROGEN_LOW": 180, "QUANTUM_LOW": 180,
        "BODY_TEMP_HIGH": 180, "BODY_TEMP_LOW": 180, "HEART_RATE_ABNORMAL": 15, "HYDROGEN_ETA_LOW": 180,
        "THIRST_ETA_LOW": 180, "HUNGER_ETA_LOW": 180,
        "RADR": 180, "RADR_CRITICAL": 180, "MISL": 15, "MISL_CRITICAL": 15,
        "HIT": 180, "HIT_CRITICAL": 180, "PROX": 15, "PROX_CRITICAL": 180,
        "CABIN_COLD": 180, "SHIELD_ALERT": 180, "WEAPON_ALERT": 180, "ENGINE_ALERT": 180,
    }
    check("26 项默认表", HF_ALERT_CODE_DEFAULTS == expected and len(expected) == 26)

    check("迁移 10→15", hf_migrate_freq(10) == 15)
    check("迁移 60→60", hf_migrate_freq(60) == 60)
    check("迁移 180→180", hf_migrate_freq(180) == 180)
    check("迁移 300→180", hf_migrate_freq(300) == 180)
    check("新值 5 保留", hf_migrate_freq(5) == 5)
    check("新值 15 保留", hf_migrate_freq(15) == 15)
    check("新值 30 保留", hf_migrate_freq(30) == 30)
    check("非法值回落默认", hf_migrate_freq(999) == 15 and hf_migrate_freq("abc") == 15)
    check("非法值回落传入默认", hf_migrate_freq(999, 60) == 60)
    check("-1 仅一次语义保留", hf_migrate_freq(-1) == -1)

    cfg = voice_config.safe_config({
        "controls": {}, "tts": {}, "mobile_bridge": {}, "auto_landing": {}, "starvoice": {},
        "alert_thresholds": {
            "alert_frequency_s": 10,
            "hf_alert_freqs": {"SHIELD_LOW": 300, "MISL": 10, "HIT": 180, "CABIN_COLD": 60, "BOGUS_CODE": 7},
        },
    })
    th = cfg["alert_thresholds"]
    check("存档迁移-全局 10→15", th["alert_frequency_s"] == 15)
    hf = th["hf_alert_freqs"]
    check("存档迁移-逐项", (hf["SHIELD_LOW"], hf["MISL"], hf["HIT"], hf["CABIN_COLD"]) == (180, 15, 180, 60), str(hf))
    check("存档迁移-非法值回落默认", hf["BOGUS_CODE"] == 15)
    # 显式保存过的值按映射迁移（SHIELD_LOW 300→180），不会被默认表 60 覆盖；缺省项才补默认表。
    check("存档迁移-显式值不被默认覆盖", hf["SHIELD_LOW"] == 180)
    check("存档迁移-缺省项补默认表",
          all(hf.get(code) == val for code, val in expected.items() if code not in
              ("SHIELD_LOW", "MISL", "HIT", "CABIN_COLD"))
          and len(hf) == len(expected) + 1, str(sorted(hf.items())))


# ---------------------------------------------------------------------------
# T09a：试听兜底全文（三端统一）
# ---------------------------------------------------------------------------
def test_voice_test_text():
    from core.bridge import VOICE_TEST_TEXT
    check("试听全文", VOICE_TEST_TEXT == "星盒语音播报测试，机长您好，当前播报链路正常")


def main() -> int:
    test_capacity_and_eviction()
    test_source_compression()
    test_snapshot_and_ttl()
    test_first_speech_always()
    test_freq_choices_and_migration()
    test_voice_test_text()
    print()
    if FAILURES:
        print(f"FAILED ({len(FAILURES)}): {FAILURES}")
        return 1
    print("ALL SPEECH QUEUE TESTS PASSED")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
