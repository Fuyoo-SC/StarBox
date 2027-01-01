"""星声只保留用户显式的模型目录测试、脱敏和本机状态分段播报。"""
from __future__ import annotations

import json
import re
import urllib.error
import urllib.parse
import urllib.request


DEFAULT_URL = "https://api.deepseek.com"
DEFAULT_MODEL = "deepseek-chat"


def redact(text, config):
    for field in ("deepseek_api_key", "passphrase"):
        secret = config.get(field)
        if isinstance(secret, str) and secret.strip():
            text = text.replace(secret.strip(), "[已隐藏]")
    return text


def _local(url):
    return urllib.parse.urlsplit(url).hostname in ("127.0.0.1", "::1", "localhost")


class _NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


def valid_url(base: str) -> bool:
    try:
        url = urllib.parse.urlsplit(base)
        return bool(url.hostname and url.username is None and not url.query and not url.fragment
                    and not any(c.isspace() for c in base)
                    and (url.scheme == "https" or (url.scheme == "http" and _local(base))))
    except ValueError:
        return False


def _request(key, base, path, payload=None):
    parsed = urllib.parse.urlsplit(base)
    local = _local(base)
    if (not parsed.hostname or parsed.username is not None or parsed.query or parsed.fragment
            or (parsed.scheme != "https" and not (local and parsed.scheme == "http"))):
        raise ValueError("Invalid endpoint")
    handlers = [_NoRedirect()]
    if local:
        handlers.append(urllib.request.ProxyHandler({}))
    opener = urllib.request.build_opener(*handlers)
    req = urllib.request.Request(
        base.rstrip("/") + "/" + path,
        data=None if payload is None else json.dumps(payload, ensure_ascii=False).encode(),
        headers={"Accept": "application/json", "Content-Type": "application/json",
                 "Authorization": "Bearer " + key.strip()})
    with opener.open(req, timeout=8) as response:
        if not 200 <= response.status < 300:
            raise ValueError("Invalid response")
        return json.loads(response.read(1024 * 1024))


def test_connection(api_key, base_url=DEFAULT_URL, model=DEFAULT_MODEL):
    """Verify the model listing. Neither errors nor server-supplied strings escape."""
    if not isinstance(api_key, str) or not api_key.strip():
        return {"ok": False, "message": "未配置 API 凭据。"}
    try:
        data = _request(api_key, base_url or DEFAULT_URL, "models")
        if any(item.get("id") == model for item in data["data"]):
            return {"ok": True, "message": "连接正常，已找到指定模型。"}
        return {"ok": False, "message": "已连接，模型列表中没有指定模型。"}
    except urllib.error.HTTPError as error:
        return {"ok": False, "message": f"服务返回 HTTP {int(error.code)}。"}
    except Exception:
        return {"ok": False, "message": "无法连接或响应格式异常，请检查地址和网络。"}


def _heading_dir(deg: float) -> str:
    dirs = ("正北", "东北", "正东", "东南", "正南", "西南", "正西", "西北")
    return dirs[int(((deg % 360) + 22.5) // 45) % 8]


def _nav_report(state):
    if state.get("mode") == "disconnected":
        return "遥测未连接，暂时无法读取航向与飞行数据。"
    parts = []
    hdg = state.get("heading_deg")
    if hdg is not None:
        parts.append(f"当前航向{_heading_dir(hdg)}{int(round(hdg))}度")
    alt = state.get("altitude_m")
    if alt is not None:
        parts.append(f"雷达离地高度{int(round(alt))}米")
    sea = state.get("sea_altitude_m")
    if sea is not None:
        parts.append(f"海拔高度{int(round(sea))}米")
    spd = state.get("speed_mps")
    if spd is not None:
        parts.append(f"空速{int(round(spd))}米每秒")
    vsi = state.get("vertical_speed_mps")
    if vsi is not None and abs(vsi) >= 0.5:
        parts.append(f"{'爬升' if vsi > 0 else '下降'}速率{abs(vsi):.1f}米每秒")
    boost = (state.get("boost") or {}).get("reserves_pct")
    if boost is not None:
        parts.append(f"加力槽剩余{int(round(boost))}%")
    return ("，".join(parts) + "。") if parts else "当前未读取到飞船航向与飞行仪表数据。"


def _survival_report(state):
    if state.get("mode") == "disconnected":
        return "遥测未连接，暂时无法读取体征数据。"
    v = state.get("vitals") or {}
    parts = []
    def _fmt_eta_min(sec):
        if sec is None or sec <= 0:
            return ""
        mins = max(1, int(round(sec / 60.0)))
        if mins >= 60:
            h, m = divmod(mins, 60)
            return f"（预计还能坚持约{h}小时{m}分钟）" if m else f"（预计还能坚持约{h}小时）"
        return f"（预计还能坚持约{mins}分钟）"

    if v.get("body_temp_c") is not None:
        parts.append(f"核心体温{v['body_temp_c']:.1f}度")
    if v.get("hunger_pct") is not None:
        parts.append(f"饥饿度{int(round(v['hunger_pct']))}%{_fmt_eta_min(v.get('hunger_eta_s'))}")
    if v.get("thirst_pct") is not None:
        parts.append(f"水分{int(round(v['thirst_pct']))}%{_fmt_eta_min(v.get('thirst_eta_s'))}")
    intox = v.get("intoxication_level")
    if intox is not None and int(intox) > 0:
        parts.append(f"药物中毒{int(intox)}级")
    return ("，".join(parts) + "。") if parts else "当前未读取到角色体温与饮食数据。"


def _debrief_report(state):
    db = state.get("debrief")
    if not isinstance(db, dict):
        return "当前尚未记录实机飞行黑匣子数据。"
    mins, secs = divmod(int(db.get("duration_s") or 0), 60)
    dur = f"{mins}分{secs}秒" if mins else f"{secs}秒"
    parts = [f"本次航程总耗时{dur}"]
    if db.get("max_speed_mps"):
        parts.append(f"最高空速{int(round(db['max_speed_mps']))}米每秒")
    if db.get("peak_g"):
        parts.append(f"峰值过载{db['peak_g']:.1f}G")
    if db.get("min_shield_pct") is not None:
        parts.append(f"护盾最低降至{int(round(db['min_shield_pct']))}%")
    if db.get("earned_uec"):
        parts.append(f"累计入账{int(db['earned_uec']):,}信用点")
    return "，".join(parts) + "。"


def _ship_systems_report(state):
    if state.get("mode") == "disconnected":
        return "遥测未连接，暂时无法读取飞船系统状态。"
    parts = []
    wp = state.get("weapons") or {}
    if wp.get("total"):
        preset = f"编组{wp['preset']}，" if wp.get("preset") else ""
        gimbal = "，万向节已锁定" if wp.get("gimbals_locked") is True else ("，万向节自由追踪" if wp.get("gimbals_locked") is False else "")
        parts.append(f"武器{preset}共{wp['total']}门，就绪{wp['ready']}门{gimbal}")
    doors = state.get("doors") or {}
    if doors.get("open") is not None:
        d_txt = "已打开" if doors["open"] else "已关闭"
        if doors.get("locked") is not None:
            d_txt += "且已锁定" if doors["locked"] else "未锁定"
        parts.append(f"舱门{d_txt}")
    fs = state.get("flight_settings") or {}
    if fs.get("coupled") is not None:
        parts.append("耦合模式" if fs["coupled"] else "解耦模式")
    if fs.get("cruise") is True:
        parts.append("巡航已开启")
    if fs.get("g_safe") is not None:
        parts.append("过载保护开启" if fs["g_safe"] else "过载保护关闭")
    if state.get("life_support_on") is not None:
        parts.append("维生正常" if state["life_support_on"] else "维生已关闭")
    if state.get("gravity_gen_on") is not None:
        parts.append("人工重力正常" if state["gravity_gen_on"] else "人工重力已关闭")
    return ("，".join(parts) + "。") if parts else "当前未读取到飞船武器与舱门系统状态。"


def _perf_report(state):
    if state.get("mode") == "disconnected":
        return "遥测未连接，无法读取性能与服务器数据。"
    p = state.get("perf") or {}
    parts = []
    if p.get("fps") is not None:
        parts.append(f"客户端帧率{int(round(p['fps']))}帧")
    if p.get("sfps") is not None:
        parts.append(f"服务器帧率{p['sfps']:.1f}帧")
    if p.get("ping_ms") is not None:
        parts.append(f"网络延迟{int(round(p['ping_ms']))}毫秒")
    if p.get("packet_loss_pct") is not None and p["packet_loss_pct"] > 0:
        parts.append(f"丢包率{p['packet_loss_pct']:.1f}%")
    if p.get("shard_name"):
        parts.append(f"所在分片{p['shard_name']}")
    if not parts:
        return "当前未收到性能遥测数据，请在游戏控制台开启 displayinfo 后即可读取帧率与延迟。"
    return "，".join(parts) + "。"


def _contract_report(state):
    if state.get("mode") == "disconnected":
        return "遥测未连接，暂时无法读取任务与账户数据。"
    c = state.get("contract")
    parts = []
    if isinstance(c, dict) and (c.get("title") or c.get("id")):
        title = (c.get("title") or c.get("id") or "").strip()
        parts.append(f"当前追踪任务：{title}")
        giver = (c.get("giver") or "").strip()
        if giver:
            parts.append(f"发布方{giver}")
        done, total = c.get("completed"), c.get("total")
        if total and total > 0:
            parts.append(f"进度{done or 0}/{total}")
        obj = (c.get("objective") or "").strip()
        if obj:
            parts.append(f"当前目标：{obj}")
        rem = c.get("remaining_s")
        if rem is not None and rem > 0:
            mins, secs = divmod(int(round(rem)), 60)
            parts.append(f"剩余时间{mins}分{secs}秒" if mins else f"剩余时间{secs}秒")
    else:
        parts.append("当前没有正在追踪的任务")
    uec = state.get("uec_balance")
    if uec is not None:
        parts.append(f"账户余额{int(uec):,}信用点")
    cs = state.get("crime_stat")
    if cs and int(cs) > 0:
        parts.append(f"当前犯罪等级{int(cs)}级")
    return "，".join(parts) + "。"


def _env_report(state):
    if state.get("mode") == "disconnected":
        return "遥测未连接，暂时无法读取位置与环境数据。"
    loc_path = (state.get("location_path") or state.get("location_name") or "").strip()
    jur = (state.get("jurisdiction") or "").strip()
    arm = state.get("armistice_zone")
    env = state.get("environment") or {}
    parts = []
    if loc_path:
        parts.append(f"当前位置：{loc_path}")
    if jur:
        parts.append(f"辖区为{jur}")
    if arm is True:
        parts.append("处于停火区")
    temp = env.get("temperature_c")
    if temp is not None:
        t_int = int(round(temp))
        parts.append(f"室外温度零下{abs(t_int)}摄氏度" if t_int < 0 else f"室外温度{t_int}摄氏度")
    grav = env.get("gravity_g")
    if grav is not None:
        parts.append(f"重力{grav:g}G")
    pres = env.get("pressure_atm")
    if pres is not None:
        parts.append(f"气压{pres:g}个大气压")
    breath = env.get("breathable")
    if breath is True:
        parts.append("大气可呼吸，可摘下头盔")
    elif breath is False:
        parts.append("不可呼吸环境，请保持头盔密闭")
    rad = env.get("radiation")
    if rad is not None and rad > 0.1:
        parts.append(f"环境辐射{rad:g}")
    return ("，".join(parts) + "。") if parts else "当前未读取到环境与位置数据。"


def _report(state):
    if state.get("mode") == "disconnected":
        return "遥测未连接。"
    prefix = "模拟数据。" if state.get("mode") == "mock" else ""

    def reading(value, unit):
        return "未知" if value is None else f"{value:g}{unit}"

    fuel = state.get("fuel", {})
    vitals = state.get("vitals", {})
    cm = state.get("countermeasures", {})
    _WARN_ZH = {
        "SHIELD_LOW": "护盾偏低", "SHIELD_CRITICAL": "护盾濒临失效",
        "HYDROGEN_LOW": "氢燃料不足", "QUANTUM_LOW": "量子燃料不足",
        "HEALTH_LOW": "生命值偏低", "OXYGEN_LOW": "血氧偏低",
        "G_FORCE_HIGH": "过载过高", "HEART_RATE_ABNORMAL": "心率异常",
        "FLARES_LOW": "诱饵弹偏低", "NOISE_LOW": "噪声弹偏低",
        "PROX": "碰撞预警", "HIT": "受击", "MISL": "导弹来袭", "MISL_CRITICAL": "导弹逼近",
        "SHIELD_ALERT": "护盾告警", "WEAPON_ALERT": "武器告警", "ENGINE_ALERT": "引擎告警",
    }
    raw_warns = state.get("warnings", [])
    warnings = "、".join(_WARN_ZH.get(w, w) for w in raw_warns) or "一切正常"
    gear = {True: "已放下", False: "已收起", None: "状态未知"}.get(state.get("landing_gear_down"))
    return (f"{prefix}当前高度{reading(state.get('altitude_m'), '米')}，"
            f"速度{reading(state.get('speed_mps'), '米每秒')}，起落架{gear}。"
            f"护盾{reading(state.get('shields', {}).get('avg'), '%')}，"
            f"氢燃料{reading(fuel.get('hydrogen_pct'), '%')}，量子燃料{reading(fuel.get('quantum_pct'), '%')}。"
            f"生命{reading(vitals.get('health_pct'), '%')}，血氧{reading(vitals.get('oxygen_pct'), '%')}。"
            f"告警状态：{warnings}。")


def _split_speech_segment(text, limit=280):
    """Split one long report into <= limit-char chunks at Chinese punctuation boundaries."""
    text = str(text or "").strip()
    if len(text) <= limit:
        return [text] if text else []
    chunks, cur = [], ""
    for piece in re.split(r"(?<=[，；。])", text):
        if not piece:
            continue
        if len(cur) + len(piece) > limit and cur:
            chunks.append(cur)
            cur = piece
        else:
            cur += piece
    if cur:
        chunks.append(cur)
    return chunks


def ship_status_segments(state):
    """逐项生成“一键播报飞船状态”的分段文案：每段不超过 280 字，缺失字段整项跳过，不硬报未知。"""
    state = state or {}
    if state.get("mode") == "disconnected" or not state.get("connected"):
        return ["遥测未连接，状态未知。"]
    segs = []

    # 1) 飞行与防护
    p = []
    hdg = state.get("heading_deg")
    if hdg is not None:
        p.append(f"航向{_heading_dir(hdg)}{int(round(hdg))}度")
    alt = state.get("altitude_m")
    if alt is not None:
        p.append(f"离地高度{int(round(alt))}米")
    spd = state.get("speed_mps")
    if spd is not None:
        p.append(f"速度{int(round(spd))}米每秒")
    vsi = state.get("vertical_speed_mps")
    if vsi is not None and abs(vsi) >= 0.5:
        p.append(f"{'爬升' if vsi > 0 else '下降'}速率{abs(vsi):.1f}米每秒")
    gear = state.get("landing_gear_down")
    if gear is not None:
        p.append("起落架" + ("已放下" if gear else "已收起"))
    hull = state.get("hull_health_pct")
    if hull is not None:
        p.append(f"船体{int(round(hull))}%")
    sh = (state.get("shields") or {}).get("avg")
    if sh is not None:
        p.append(f"护盾{int(round(sh))}%")
    fuel = state.get("fuel") or {}
    if fuel.get("hydrogen_pct") is not None:
        p.append(f"氢燃料{int(round(fuel['hydrogen_pct']))}%")
    if fuel.get("quantum_pct") is not None:
        p.append(f"量子燃料{int(round(fuel['quantum_pct']))}%")
    if p:
        segs.append("飞行与防护：" + "，".join(p) + "。")

    # 2) 推进与量子
    p = []
    boost = state.get("boost") or {}
    if boost.get("reserves_pct") is not None:
        p.append(f"加力槽{int(round(boost['reserves_pct']))}%" + ("，加力中" if boost.get("engaged") else ""))
    mm = state.get("master_mode")
    if mm:
        p.append("主模式" + {"SCM": "SCM 飞行模式", "NAV": "量子导航模式", "QT": "量子跃迁模式"}.get(str(mm).upper(), str(mm)))
    qs = str(state.get("quantum_state") or "").lower()
    q_label = {"off": "已关闭", "idle": "就绪待机", "aligning": "校准中",
               "traveling": "跃迁航行中", "cooldown": "冷却中"}.get(qs, "")
    if q_label:
        p.append("量子驱动" + q_label)
    dest = (state.get("quantum_destination") or "").strip()
    if dest:
        p.append("目的地" + dest)
    sp = state.get("quantum_spool_pct")
    if sp is not None:
        p.append(f"蓄能{int(round(sp))}%")
    cp = state.get("quantum_cal_pct")
    if cp is not None:
        p.append(f"校准{int(round(cp))}%")
    eta = state.get("quantum_eta_s")
    if eta is not None and eta > 0 and qs == "traveling":
        mins, secs = divmod(int(round(eta)), 60)
        p.append(f"预计到达还剩{mins}分{secs}秒" if mins else f"预计到达还剩{secs}秒")
    if p:
        segs.append("推进与量子：" + "，".join(p) + "。")

    # 3) 飞船系统：武器 / 舱门 / 耦合 / 维生 / 人工重力
    sys_txt = _ship_systems_report(state).strip()
    if sys_txt and not sys_txt.startswith("当前未读取"):
        segs.append("飞船系统：" + sys_txt)

    # 4) 生命体征
    v = state.get("vitals") or {}
    p = []
    if v.get("health_pct") is not None:
        p.append(f"生命{int(round(v['health_pct']))}%")
    if v.get("oxygen_pct") is not None:
        p.append(f"血氧{int(round(v['oxygen_pct']))}%")
    if v.get("heart_rate") is not None:
        p.append(f"心率{int(round(v['heart_rate']))}")
    if v.get("g_force") is not None:
        p.append(f"过载{v['g_force']:.1f}G")
    rest = _survival_report(state).strip()
    if rest and not rest.startswith("当前未读取"):
        p.append(rest.rstrip("。"))
    if p:
        segs.append("生命体征：" + "，".join(p) + "。")

    # 5) 告警状态
    warn_zh = {
        "SHIELD_LOW": "护盾偏低", "SHIELD_CRITICAL": "护盾濒临失效",
        "HYDROGEN_LOW": "氢燃料不足", "QUANTUM_LOW": "量子燃料不足",
        "HEALTH_LOW": "生命值偏低", "OXYGEN_LOW": "血氧偏低",
        "G_FORCE_HIGH": "过载过高", "HEART_RATE_ABNORMAL": "心率异常",
        "FLARES_LOW": "诱饵弹偏低", "NOISE_LOW": "噪声弹偏低",
        "PROX": "碰撞预警", "HIT": "受击", "MISL": "导弹来袭", "MISL_CRITICAL": "导弹逼近",
        "SHIELD_ALERT": "护盾告警", "WEAPON_ALERT": "武器告警", "ENGINE_ALERT": "引擎告警",
    }
    warns = [warn_zh.get(w, str(w)) for w in (state.get("warnings") or [])]
    segs.append("告警状态：" + ("、".join(warns) if warns else "一切正常") + "。")

    # 6) 位置与环境
    env_txt = _env_report(state).strip()
    if env_txt and not env_txt.startswith("当前未读取"):
        segs.append("位置环境：" + env_txt)

    out = []
    for seg in segs:
        out.extend(_split_speech_segment(seg))
    return out or ["遥测未连接，状态未知。"]

