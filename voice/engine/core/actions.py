"""One explicit command = at most one official TriggerGameAction. No keyboard simulation."""
from __future__ import annotations

import random
import re
import threading

# A service can offer many more actions. Only exact reviewed identifiers qualify.
OFFICIAL = {
    # Flight, Landing, ATC & Docking
    "landing_gear_deploy": ("v_deploy_landing_system", "v_landing_gear_deploy"),
    "landing_gear_toggle": ("v_toggle_landing_system", "v_toggle_landing_gear",
                            "v_landing_gear_toggle", "landing_gear_toggle"),
    "atc_request": ("v_atc_request",),
    "atc_loading": ("v_atc_loading_area_request",),
    "docking_request": ("v_toggle_docking_request",),
    "flight_ready": ("v_flightready",),
    "vtol_toggle": ("v_vtol_toggle", "v_toggle_vtol", "v_toggle_vtol_flight", "vtol_toggle"),
    "vtol_on": ("v_vtol_on",),
    "vtol_off": ("v_vtol_off",),
    "transform_toggle": ("v_transform_cycle",),
    "decoupled_toggle": ("v_ifcs_vector_decoupling_toggle",),
    "decoupled_on": ("v_ifcs_vector_decoupling_on",),
    "decoupled_off": ("v_ifcs_vector_decoupling_off",),
    "gsafe_toggle": ("v_ifcs_toggle_gforce_safety",),
    "gsafe_on": ("v_ifcs_gsafe_on",),
    "gsafe_off": ("v_ifcs_gsafe_off",),
    "esp_toggle": ("v_ifcs_toggle_esp",),
    "speed_limiter_toggle": ("v_ifcs_speed_limiter_toggle",),
    "speed_limiter_on": ("v_ifcs_speed_limiter_on",),
    "speed_limiter_off": ("v_ifcs_speed_limiter_off",),
    "prox_assist_toggle": ("v_ifcs_proximity_assist_toggle",),
    "prox_assist_on": ("v_ifcs_proximity_assist_on",),
    "prox_assist_off": ("v_ifcs_proximity_assist_off",),
    "adv_hud_toggle": ("v_flight_advanced_hud_toggle",),
    "reset_gmeter": ("v_ifcs_reset_gmeter_max",),
    # Modes, Quantum, Radar & Scanning
    "quantum_mode": ("v_master_mode_set_nav", "v_set_quantum_mode"),
    "flight_mode": ("v_master_mode_set_scm", "v_set_flight_mode"),
    "quantum_engage": ("v_toggle_qdrive_engagement",),
    "scan_mode": ("v_set_scan_mode",),
    "mining_mode": ("v_set_mining_mode",),
    "salvage_mode": ("v_set_salvage_mode",),
    "refuel_mode": ("v_set_refuel_mode",),
    "radar_ping": ("v_invoke_ping",),
    "trigger_scan": ("v_scanning_trigger_scan",),
    # Power, Engines & Shields (non-combat power management)
    "power_on": ("v_power_set_on",),
    "power_off": ("v_power_set_off",),
    "power_toggle": ("v_power_toggle",),
    "engines_on": ("v_power_set_thrusters_on",),
    "engines_off": ("v_power_set_thrusters_off",),
    "engines_toggle": ("v_power_toggle_thrusters",),
    "shields_on": ("v_power_set_shields_on",),
    "shields_off": ("v_power_set_shields_off",),
    "shields_toggle": ("v_power_toggle_shields",),
    # Lights, Night Vision, Doors & Port Locks
    "ship_lights_toggle": ("v_lights", "v_toggle_lights", "v_lights_toggle",
                           "v_toggle_headlights", "ship_lights_toggle"),
    "night_vision_on": ("v_light_amplification_on",),
    "night_vision_off": ("v_light_amplification_off",),
    "night_vision_toggle": ("v_light_amplification_toggle",),
    "doors_open_all": ("v_open_all_doors", "v_doors_open_all", "doors_open_all"),
    "doors_close_all": ("v_close_all_doors", "v_doors_close_all", "doors_close_all"),
    "doors_lock_all": ("v_lock_all_doors",),
    "doors_unlock_all": ("v_unlock_all_doors",),
    "ports_lock_all": ("v_lock_all_ports",),
    "ports_unlock_all": ("v_unlock_all_ports",),
    "ports_toggle_lock": ("v_toggle_all_portlocks",),
    # Player, mobiGlas, Starmap, Helmet & Head-tracking
    "open_mobiglas": ("mobiglas",),
    "open_starmap": ("v_starmap",),
    "open_inventory": ("pc_pit_inventory",),
    "toggle_helmet": ("toggleEquipHelmet",),
    "toggle_flashlight": ("toggle_flashlight",),
    "wipe_visor": ("visor_wipe",),
    "headtrack_recenter": ("headtrack_recenter_device",),
    "headtrack_toggle": ("headtrack_enabled",),
    # Mining & Salvage
    "mining_laser_switch": ("v_toggle_mining_laser_type",),
    "jettison_volatile": ("v_jettison_volatile_cargo",),
    "salvage_fracture": ("v_salvage_focus_fracture",),
    "salvage_disintegrate": ("v_salvage_focus_disintegrate",),
}
# Explicit social gestures offered by the game. No blanket prefix matching.
for _gesture in ("agree angry atease attention blah bored bow burp cheer chicken clap come cry dance "
                 "disagree failure flex flirt gasp gloat greet laugh point rude salute sit sleep "
                 "smell taunt threaten wait wave whistle").split():
    OFFICIAL["emote_" + _gesture] = ("emote_" + _gesture,)
OFFICIAL["landing_gear_retract"] = ("v_retract_landing_system",)

BLOCKED = re.compile(
    r"combat|weapon|wpn|fire|missile|torpedo|flare|chaff|counter|decoy|noise|"
    r"gun|bomb|attack|target|turret|launch|shoot|ordnance|defen[cs]e|战斗|武器|开火|诱饵|干扰",
    re.I,
)
_ACTION_LABELS = {
    "landing_gear_deploy": "部署起落架",
    "landing_gear_toggle": "起落架",
    "ship_lights_toggle": "外部灯光",
    "vtol_toggle": "垂直起降模式", "vtol_on": "开启垂直起降", "vtol_off": "关闭垂直起降",
    "transform_toggle": "舰体变形",
    "decoupled_toggle": "解耦模式", "decoupled_on": "开启解耦", "decoupled_off": "开启耦合",
    "gsafe_toggle": "G力安全保护", "gsafe_on": "开启G力保护", "gsafe_off": "关闭G力保护",
    "esp_toggle": "ESP辅助",
    "speed_limiter_toggle": "限速器", "speed_limiter_on": "开启限速器", "speed_limiter_off": "关闭限速器",
    "prox_assist_toggle": "近地辅助", "prox_assist_on": "开启近地辅助", "prox_assist_off": "关闭近地辅助",
    "adv_hud_toggle": "高级HUD", "reset_gmeter": "重置G力峰值",
    "doors_open_all": "打开舱门", "doors_close_all": "关闭舱门",
    "doors_lock_all": "锁定舱门", "doors_unlock_all": "解锁舱门",
    "ports_lock_all": "锁定装配端口", "ports_unlock_all": "解锁装配端口", "ports_toggle_lock": "切换端口锁",
    "atc_request": "呼叫空管", "atc_loading": "呼叫装卸区空管", "docking_request": "请求对接",
    "flight_ready": "一键起飞准备",
    "quantum_mode": "量子模式", "flight_mode": "战斗模式", "quantum_engage": "量子跃迁",
    "scan_mode": "扫描模式", "mining_mode": "采矿模式", "salvage_mode": "打捞模式", "refuel_mode": "加油模式",
    "radar_ping": "雷达扫描", "trigger_scan": "深度扫描",
    "power_on": "开启主电源", "power_off": "关闭主电源", "power_toggle": "切换主电源",
    "engines_on": "启动引擎", "engines_off": "关闭引擎", "engines_toggle": "切换引擎",
    "shields_on": "开启护盾", "shields_off": "关闭护盾", "shields_toggle": "切换护盾",
    "night_vision_on": "打开夜视仪", "night_vision_off": "关闭夜视仪", "night_vision_toggle": "切换夜视仪",
    "open_mobiglas": "打开mobiGlas", "open_starmap": "打开星图", "open_inventory": "打开背包",
    "toggle_helmet": "头盔切换", "toggle_flashlight": "手电筒", "wipe_visor": "擦拭面罩",
    "headtrack_recenter": "头瞄回中", "headtrack_toggle": "头瞄开关",
    "mining_laser_switch": "切换采矿激光", "jettison_volatile": "抛弃不稳定矿石",
    "salvage_fracture": "船体拆解模式", "salvage_disintegrate": "船体粉碎模式",
}

_LIVE_REPLIES = {
    "landing_gear_deploy": ("起落架已部署，着陆姿态确认。",),
    "landing_gear_toggle": ("起落架状态已切换，飞行姿态确认。",),
    "ship_lights_toggle": ("外部照明阵列状态已更新。",),
    "vtol_toggle": ("垂直起降推进器已切换。", "矢量喷口姿态已更新。"),
    "vtol_on": ("垂直起降推进器已展开。",),
    "vtol_off": ("垂直起降推进器已收起。",),
    "transform_toggle": ("舰体变形指令已执行，正在调整气动构型。",),
    "decoupled_toggle": ("飞控耦合模式已切换。",),
    "decoupled_on": ("已切入解耦飞行模式，请注意惯性。",),
    "decoupled_off": ("已切回耦合飞行模式，姿态稳定已接管。",),
    "gsafe_toggle": ("过载安全保护已切换。",),
    "gsafe_on": ("过载安全保护已开启。",),
    "gsafe_off": ("过载安全保护已解除，注意高G黑视风险。",),
    "esp_toggle": ("ESP 姿态微调辅助已切换。",),
    "speed_limiter_toggle": ("速度限制器已切换。",),
    "speed_limiter_on": ("速度限制器已启用。",),
    "speed_limiter_off": ("速度限制器已解除。",),
    "prox_assist_toggle": ("近地减速辅助已切换。",),
    "prox_assist_on": ("近地减速辅助已开启。",),
    "prox_assist_off": ("近地减速辅助已关闭。",),
    "adv_hud_toggle": ("高级平显已切换。",),
    "reset_gmeter": ("峰值过载记录已清零。",),
    "doors_open_all": ("舱门联动控制已执行，请注意外部环境。",),
    "doors_close_all": ("全舰舱门已关闭，请确认气密状态。",),
    "doors_lock_all": ("舱门安全锁已上锁。",),
    "doors_unlock_all": ("舱门安全锁已解除，请确认登舰权限。",),
    "ports_lock_all": ("全舰装配端口已锁定。",),
    "ports_unlock_all": ("全舰装配端口已解锁。",),
    "ports_toggle_lock": ("装配端口锁状态已切换。",),
    "atc_request": (
        "正在呼叫空管，请等待塔台回应。",
        "降落许可请求已发送，请等待机库分配。",
        "正在接入塔台通讯频道，机长。",
    ),
    "atc_loading": ("正在呼叫装卸区空管，请等待回应。",),
    "docking_request": ("对接请求已发送，请对准对接环。",),
    "flight_ready": (
        "飞行就绪指令已发送，各系统进入待命状态。",
        "全舰系统上线，飞控待命，机长。",
    ),
    "quantum_mode": ("量子驱动正在预热，等待航线锁定。",),
    "flight_mode": ("已切回战斗模式，护盾与推进系统就绪。",),
    "quantum_engage": ("量子跃迁指令已提交，请保持航向稳定。",),
    "scan_mode": ("传感器已切入扫描模式。",),
    "mining_mode": ("已切入采矿作业模式。",),
    "salvage_mode": ("已切入打捞作业模式。",),
    "refuel_mode": ("已切入空中加油模式。",),
    "radar_ping": ("主动扫描脉冲已释放，正在读取回波。",),
    "trigger_scan": ("深度扫描已启动，请保持目标在准星内。",),
    "power_on": ("主电源已上线。",),
    "power_off": ("主电源已关闭。",),
    "power_toggle": ("主电源状态已切换。",),
    "engines_on": ("引擎已接入飞控，推力系统待命。",),
    "engines_off": ("引擎已关闭，请确认惯性与速度。",),
    "engines_toggle": ("引擎状态已切换。",),
    "shields_on": ("护盾发生器已上线，正在充能。",),
    "shields_off": ("护盾发生器已关闭。",),
    "shields_toggle": ("护盾供电状态已切换。",),
    "night_vision_on": ("夜视仪已开启，微光增强上线。",),
    "night_vision_off": ("夜视仪已关闭。",),
    "night_vision_toggle": ("夜视仪状态已切换。",),
    "open_mobiglas": ("正在展开 mobiGlas 终端。",),
    "open_starmap": ("星图已上线，请设定航线。",),
    "open_inventory": ("正在打开个人随身物品栏。",),
    "toggle_helmet": ("头盔穿戴状态已切换，请注意大气环境。",),
    "toggle_flashlight": ("头灯照明已切换。",),
    "wipe_visor": ("面罩已擦拭清洁。",),
    "headtrack_recenter": ("头瞄视角已回中校准。",),
    "headtrack_toggle": ("头瞄追踪已切换。",),
    "mining_laser_switch": ("采矿激光模式已切换。",),
    "jettison_volatile": ("警告，已抛弃不稳定高危矿石！",),
    "salvage_fracture": ("已切入船体拆解模式。",),
    "salvage_disintegrate": ("已切入船体粉碎分解模式。",),
}


def _natural_reply(name: str, dry_run: bool) -> str:
    label = _ACTION_LABELS.get(name, "指令")
    if dry_run:
        return f"模拟演练：{label}已执行。"
    choices = _LIVE_REPLIES.get(name)
    if choices:
        return random.choice(choices)
    return f"收到，{label}已执行。"


class ActionController:
    """Scoped to one authenticated stream or a completely isolated simulator."""

    def __init__(self, config, *, stub=None, metadata=(), dry_run=False):
        self._stub, self._metadata = stub, metadata
        self.dry_run = dry_run
        self._lock = threading.Lock()
        self._closed = threading.Event()
        self._official = {}
        self.mobile_actions = []
        self.list_failed = False
        if dry_run:
            self._official = {name: name for name in OFFICIAL}
        elif stub is not None:
            from proto.sc.game.telemetry.v1 import api_pb2 as api
            try:
                response = stub.ListTriggerableActions(
                    api.ListTriggerableActionsRequest(), metadata=metadata, timeout=1.5)
                self.mobile_actions = self._mobile_list(response)
                offered = {a.action_name for a in response.actions
                           if not BLOCKED.search(a.action_name + " " + a.category)}
                for name, ids in OFFICIAL.items():
                    for action_id in ids:
                        if action_id in offered:
                            self._official[name] = action_id
                            break
            except Exception:
                # A telemetry-only server remains useful. Never guess a trigger.
                self.list_failed = True

    @staticmethod
    def _mobile_list(response):
        return [{"actionName": a.action_name, "category": a.category,
                 "holdable": bool(getattr(a, "holdable", False))}
                for a in response.actions if not BLOCKED.search(a.action_name + " " + a.category)]

    def refresh_mobile_actions(self):
        if self._closed.is_set() or self.dry_run or self._stub is None:
            return
        from proto.sc.game.telemetry.v1 import api_pb2 as api
        response = self._stub.ListTriggerableActions(
            api.ListTriggerableActionsRequest(), metadata=self._metadata, timeout=1.5)
        offered = {a.action_name for a in response.actions
                   if not BLOCKED.search(a.action_name + " " + a.category)}
        self._official = {name: next(a for a in ids if a in offered)
                          for name, ids in OFFICIAL.items() if offered.intersection(ids)}
        self.mobile_actions = self._mobile_list(response)

    def close(self):
        self._closed.set()

    def available(self, *, pilot=False):
        if self._closed.is_set() or not (self.dry_run or self._stub is not None):
            return []
        return list(self._official)

    def trigger(self, name, *, player_initiated=False, pilot=False):
        def result(ok, message):
            return {"ok": ok, "message": message, "simulated": self.dry_run}

        if player_initiated is not True or name not in self.available(pilot=pilot):
            return result(False, "拒绝动作：缺少主动指令或动作不可用。")
        if not self._lock.acquire(blocking=False):
            return result(False, "上一条指令尚未完成。")
        try:
            if self._closed.is_set():
                return result(False, "连接已失效。")
            if self.dry_run:
                return result(True, _natural_reply(name, dry_run=True))
            from proto.sc.game.telemetry.v1 import api_pb2 as api
            response = self._stub.TriggerGameAction(
                api.TriggerGameActionRequest(action_name=self._official[name]),
                metadata=self._metadata, timeout=1.5)
            if response.status == api.TRIGGER_GAME_ACTION_STATUS_OK:
                return result(True, _natural_reply(name, dry_run=False))
            return result(False, "飞船暂时无法响应这项指令。")
        except Exception:
            return result(False, "动作结果未知，未重试。")
        finally:
            self._lock.release()
