package com.scmfd.app;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.os.Handler;
import android.os.Looper;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * 星盒 v12 — the phone cockpit for Star Citizen.
 *
 *   [状态]            [ 通知栏 ]              [游戏连接]
 *   [左 4 键]   信息   ( 装甲血量 + 护盾环 )   信息   [右 4 键]
 *   [ <<< ] [申请降落/起飞][船灯][ 速度表 / 一键启动 ][夜视][模式切换] [ >>> ]
 *
 * Ship mode shows the hull value in the middle of the radar emblem, four (or two / one) shield bars
 * around it, four large buttons on each side, and a speedometer in the bottom centre. When the main
 * power is off the speedometer slot becomes a one-key start button and hull / shields stay hidden.
 * On foot the screen switches to a 2 × 5 emote grid with the pilot's vitals underneath.
 *
 * v10: page / mode switches cross-fade over an untouched background, leaving the seat shows 等待中
 * until the exit animation is over, and the on-foot buttons reuse the ship button geometry.
 * v11: the notification stack is back (newest covers the older ones, tap to expand / fold), the
 * waiting screen is plain text as large as 已断开连接 (no radar circle, spectrum waveform kept under
 * 等待中), and a lost game / bridge link keeps 已断开连接 on screen instead of a timed splash.
 * v12: seat transitions are driven by live telemetry (当前不在驾驶位 → 正在离开驾驶位 → 玩家模式,
 * 正在进入驾驶位 when boarding), the remote-turret picker shows exactly as many turrets as the ship
 * exposes, wing transformation is commanded explicitly so it cannot drift out of sync, and every
 * side / on-foot button can be re-assigned through a long-press customiser in the centre area.
 */
public class CockpitView extends View {
    public interface Listener {
        void onFireAction(String action);
        void onFireActionHold(String action, int holdMs);
        /** The player switched seat / turret: the game exposes a different action list, re-fetch it. */
        void onRefreshActions();
        void onPageChanged(int page);
        void onSettingsRequested();
        void onNotifSettingsChanged(Set<String> enabled);
        void onFavoritesChanged(List<String> favorites);
        /** The user re-arranged emotes (swapped two on the same page): CSV order of all emotes. */
        void onEmoteOrderChanged(String csv);
        /** The user re-assigned buttons in the customiser: CSV of the 4×8 ship slots + 3 on-foot slots. */
        void onSlotsChanged(String shipCsv, String playerCsv);
        /** The user reordered / swapped the customiser's catalogue locations (CSV of action ids). */
        void onCatalogOrderChanged(String csv);
        /** The user swapped the two cards beside the health box (water / hunger / a vital board). */
        void onVitalSlotsChanged(String csv);
        /** The user picked another UI language. */
        void onLanguageChanged(String code);
        /** The user tapped a field of the game-link panel: show the soft keyboard with {@code current}. */
        void onInputRequested(String field, String current);
        /** The user pressed 连接: apply bridge host + telemetry passphrase. */
        void onLinkApply(String host, String passphrase, String token);
        /** The user tapped 检测新版本 in the language panel: check for a newer release now. */
        void onCheckUpdate();
        /** The user answered the update prompt: true → open {@code url}; false → remember {@code version}. */
        void onUpdateChoice(boolean update, String version, String url);
        /** The user picked a theme colour or toggled 跟随游戏所驾驶船舶配色 (persisted by the activity). */
        void onThemeChanged(boolean followShip, String key);
    }

    /** Design height of the cockpit canvas; taller screens grow DH instead of squeezing the width. */
    private static final float BASE_H = 900f;
    /** Narrowest virtual canvas: keeps four columns + the bottom speedometer readable on tablets / foldables. */
    private static final float MIN_W = 1500f;
    public static final int PAGES = 4;
    /** Slots per side column (left 0-3, right 4-7). */
    public static final int SIDE_SLOTS = 8;
    public static final int PLAYER_SLOTS = 3;
    /** The emote side columns show 8 buttons per page (left 1-4 top-down, right 5-8 top-down). */
    private static final int EMOTE_PER = 8;
    /** Maximum number of favourited emotes (one full emote page). */
    private static final int FAV_MAX = 8;

    private static final String K_SETTINGS = "__settings";
    private static final String K_LINK = "__link";
    private static final String K_CLOSE = "__close";
    private static final String K_PREV = "__prev";
    private static final String K_NEXT = "__next";
    private static final String K_NOTIF = "__notif";
    private static final String K_SET_CLOSE = "__setclose";
    private static final String K_CUST_CLOSE = "__custclose";
    private static final String K_LANG = "__lang";
    private static final String K_LANG_CLOSE = "__langclose";
    /** "C" button right of the notification bar: opens the theme-colour picker. */
    private static final String K_THEME = "__theme";
    private static final String K_THEME_CLOSE = "__themeclose";
    private static final String K_THEME_FOLLOW = "theme:follow";
    /** "预览模式" button on the link-lost screen: explore the cockpit offline without sending input. */
    private static final String K_PREVIEW = "__preview";
    /** "检测新版本" button inside the language panel + the update prompt answers. */
    private static final String K_CHECK_UPDATE = "__checkupdate";
    private static final String K_UPDATE_YES = "__upyes";
    private static final String K_UPDATE_NO = "__upno";
    private static final String K_START = "__start";
    private static final String K_HEALTH = "__health";
    private static final String K_VWATER = "__vwater";
    private static final String K_VHUNGER = "__vhun";
    private static final String K_VPANEL = "__vpanel";
    private static final String K_VRESET = "__vreset";
    private static final String K_VTILE = "vtile:";
    private static final String K_MODE = "mode:toggle";
    private static final String K_APPLY = "__apply";
    private static final String K_TURRET = "__turret";
    /** Split industrial modes: each key enters its own mode; a second tap returns to the master mode. */
    private static final String K_MINING = "__mining";
    private static final String K_SALVAGE = "__salvage";
    /** Action names the game may expose for the life-support / cooler power groups. */
    private static final String[] LIFE_IDS = {"v_power_toggle_lifesupport", "v_power_set_lifesupport_on", "v_power_set_lifesupport_off"};
    private static final String[] COOL_IDS = {"v_power_toggle_coolers", "v_power_set_coolers_on", "v_power_set_coolers_off"};

    private static final float M = 14f, G = 12f, CORNER_W = 250f;
    private static final long SPLASH_MS = 2600L, REVEAL_MS = 1200L, BOOT_MS = 1300L, HOLD_MS = 1500L;
    /** Page / mode cross-fade: the old scene fades out while the new one fades in, background untouched. */
    private static final long XFADE_MS = 190L;
    /** How long a raw mode change must hold before the scene switches to it. */
    private static final long MODE_SETTLE_MS = 320L;
    /** Minimum time the waiting screen stays up after leaving the seat (telemetry may already say on foot). */
    private static final long EXIT_MIN_MS = 450L;
    /** Upper bound when the game does not report a locomotion state at all. */
    private static final long EXIT_MAX_MS = 1200L;
    /** How long 正在进入驾驶位 may stay up before the seat state decides (ship mode / on foot). */
    private static final long ENTER_MAX_MS = 4000L;
    /** Space reserved under the emote grid for the page dots + "第 N 页" line. */
    private static final float PLAYER_IND_H = 84f;

    private static final int MODE_WAIT = 0, MODE_SHIP = 1, MODE_PLAYER = 2;
    private static final int ST_NONE = 0, ST_ON = 1, ST_WARN = 2, ST_BUSY = 3;

    // ------------------------------------------------------------------ model
    private static class Btn {
        final String id;
        /** cn / en may be re-labelled at runtime (the mining / salvage switch shows what the ship offers). */
        String cn, en;
        final boolean oneShot, primary, square, hold;
        final float[] r = new float[4];
        String value = "";
        int state = ST_NONE;
        boolean available = true;
        boolean alwaysAvail = false; // never dimmed by the action list (e.g. the master-mode toggle)
        boolean solid = false;      // popup buttons are drawn opaque so nothing shows through
        boolean empty = false;      // an unassigned slot in the customisable columns
        float progress = 0f;
        /** Catalogue grid position this tile occupies while the customiser is open (-1 elsewhere). */
        int catPos = -1;

        Btn(String id, String cn, String en, boolean oneShot) { this(id, cn, en, oneShot, false, false, false); }
        Btn(String id, String cn, String en, boolean oneShot, boolean primary, boolean square, boolean hold) {
            this.id = id; this.cn = cn; this.en = en;
            this.oneShot = oneShot; this.primary = primary; this.square = square; this.hold = hold;
        }
        /** Snapshot copy (used to keep the outgoing scene alive during a cross-fade). */
        Btn copy() {
            Btn b = new Btn(id, cn, en, oneShot, primary, square, hold);
            System.arraycopy(r, 0, b.r, 0, 4);
            b.value = value; b.state = state; b.available = available;
            b.alwaysAvail = alwaysAvail; b.solid = solid; b.progress = progress; b.empty = empty;
            b.catPos = catPos;
            return b;
        }
    }

    private static class Row {
        final String k, v;
        final int col;
        Row(String k, String v, int col) { this.k = k; this.v = v; this.col = col; }
    }

    private static class Panel {
        String cn = "", en = "";
        boolean hero = false;
        String heroLabel = "", heroValue = "", heroUnit = "";
        final List<Row> rows = new ArrayList<>();

        void clear() {
            cn = ""; en = ""; hero = false; heroLabel = ""; heroValue = ""; heroUnit = "";
            rows.clear();
        }
        void copyFrom(Panel o) {
            clear();
            cn = o.cn; en = o.en; hero = o.hero;
            heroLabel = o.heroLabel; heroValue = o.heroValue; heroUnit = o.heroUnit;
            rows.addAll(o.rows);
        }
        void title(String cn, String en) { this.cn = cn; this.en = en; }
        void hero(String label, String value, String unit) { hero = true; heroLabel = label; heroValue = value; heroUnit = unit; }
        void row(String k, String v, int col) { rows.add(new Row(k, v, col)); }
    }

    /** One displayed reading on the vitals board (or on a replaced side card). */
    private static class VVal {
        String label = "", en = "", value = "—", unit = "", full = "—";
        boolean has = false;
        int col = C.DIM;
    }

    private static class Hit {
        final String key; final float l, t, r, b;
        Hit(String k, float l, float t, float r, float b) { key = k; this.l = l; this.t = t; this.r = r; this.b = b; }
        boolean has(float x, float y) { return x >= l && x <= r && y >= t && y <= b; }
    }

    /** Every emote the game exposes, with its Chinese label. */
    private static final String[][] EMOTES = {
            {"emote_agree", "同意"}, {"emote_angry", "生气"}, {"emote_atease", "稍息"}, {"emote_attention", "注意"},
            {"emote_blah", "废话"}, {"emote_bored", "无聊"}, {"emote_bow", "鞠躬"}, {"emote_burp", "打嗝"},
            {"emote_cheer", "欢呼"}, {"emote_chicken", "小鸡"}, {"emote_clap", "鼓掌"}, {"emote_come", "过来"},
            {"emote_cry", "哭"}, {"emote_dance", "跳舞"}, {"emote_disagree", "反对"}, {"emote_failure", "失败"},
            {"emote_flex", "秀肌肉"}, {"emote_flirt", "调情"}, {"emote_gasp", "倒吸气"}, {"emote_gloat", "得意"},
            {"emote_greet", "问候"}, {"emote_laugh", "大笑"}, {"emote_launch", "发射"}, {"emote_point", "指向"},
            {"emote_rude", "无礼"}, {"emote_salute", "敬礼"}, {"emote_sit", "坐"}, {"emote_sleep", "睡觉"},
            {"emote_smell", "闻"}, {"emote_taunt", "嘲讽"}, {"emote_threaten", "威胁"}, {"emote_wait", "等待"},
            {"emote_wave", "挥手"}, {"emote_whistle", "吹口哨"},
    };

    /** Categories shown as tabs on top of the button customiser. */
    private static final String[][] CATS = {
            {"flight", "飞行", "FLIGHT"}, {"power", "能量", "POWER"}, {"doors", "舱门", "DOORS"},
            {"seat", "模式/炮塔", "MODES"}, {"weapons", "武器", "WEAPONS"}, {"quantum", "量子", "QUANTUM"},
            {"mining", "采矿", "MINING"}, {"salvage", "打捞", "SALVAGE"}, {"scan", "扫描", "SCAN"},
            {"player", "玩家", "PLAYER"},
    };

    /** Every button the customiser can put on a slot: {action id, 中文, EN, category, hold?}. */
    private static final String[][] CATALOG = {
            // ---- flight
            {"v_toggle_landing_system", "起落架", "GEAR", "flight", ""},
            {"v_deploy_landing_system", "放下起落架", "GEAR DOWN", "flight", ""},
            {"v_retract_landing_system", "收起起落架", "GEAR UP", "flight", ""},
            {"v_vtol_toggle", "垂直起降", "VTOL", "flight", ""},
            {"v_vtol_on", "垂直起降开", "VTOL ON", "flight", ""},
            {"v_vtol_off", "垂直起降关", "VTOL OFF", "flight", ""},
            {"v_transform_cycle", "机翼变形", "WING", "flight", ""},
            {"v_transform_deploy", "机翼展开", "WING DEPLOY", "flight", ""},
            {"v_transform_retract", "机翼收起", "WING RETRACT", "flight", ""},
            {"v_ifcs_vector_decoupling_toggle", "耦合", "COUPLED", "flight", ""},
            {"v_ifcs_vector_decoupling_on", "耦合开", "COUPLE ON", "flight", ""},
            {"v_ifcs_vector_decoupling_off", "解耦", "COUPLE OFF", "flight", ""},
            {"v_ifcs_speed_limiter_toggle", "限速", "SPEED LIMIT", "flight", ""},
            {"v_ifcs_toggle_gforce_safety", "G 安全", "G-SAFE", "flight", ""},
            {"v_ifcs_toggle_esp", "ESP", "ESP", "flight", ""},
            {"v_ifcs_stability_toggle", "稳定辅助", "STABILITY", "flight", ""},
            {"v_ifcs_command_toggle", "指令辅助", "COMMAND", "flight", ""},
            {"v_ifcs_core_toggle", "核心辅助", "CORE", "flight", ""},
            {"v_ifcs_gravity_compensation_toggle", "重力补偿", "GRAV COMP", "flight", ""},
            {"v_ifcs_proximity_assist_toggle", "接近辅助", "PROX ASSIST", "flight", ""},
            {"v_ifcs_wind_compensation_toggle", "风补偿", "WIND COMP", "flight", ""},
            {"v_ifcs_reset_gmeter_max", "重置 G 峰值", "RESET G", "flight", ""},
            {"v_ifcs_throttle_swap_mode", "油门交换", "THROTTLE SWAP", "flight", ""},
            {"v_master_mode_cycle", "主模式循环", "MASTER CYCLE", "flight", ""},
            {"v_master_mode_set_nav", "导航模式", "NAV MODE", "flight", ""},
            {"v_master_mode_set_scm", "战斗模式", "SCM MODE", "flight", ""},
            {"v_atc_request", "申请降落/起飞", "ATC REQUEST", "flight", ""},
            {"v_atc_loading_area_request", "申请装卸区", "LOADING AREA", "flight", ""},
            {"v_toggle_docking_request", "停靠请求", "DOCKING", "flight", ""},
            {"v_flight_advanced_hud_toggle", "高级 HUD", "ADV HUD", "flight", ""},
            {"v_lights", "船灯", "LIGHTS", "flight", ""},
            {"v_lights_on", "船灯开", "LIGHTS ON", "flight", ""},
            {"v_lights_off", "船灯关", "LIGHTS OFF", "flight", ""},
            {"v_light_amplification_toggle", "夜视", "NIGHT VISION", "flight", ""},
            {"v_invoke_ping", "雷达脉冲", "PING", "flight", "1"},
            // ---- power
            {"v_power_toggle", "主电源", "POWER", "power", ""},
            {"v_power_toggle_weapons", "武器电源", "WEAPONS", "power", ""},
            {"v_power_toggle_thrusters", "推进电源", "THRUSTERS", "power", ""},
            {"v_power_toggle_shields", "护盾电源", "SHIELDS", "power", ""},
            {"v_power_set_on", "全部开启", "ALL ON", "power", ""},
            {"v_power_set_off", "全部关闭", "ALL OFF", "power", ""},
            {"v_power_set_weapons_on", "武器全开", "WEAPONS ON", "power", ""},
            {"v_power_set_weapons_off", "武器全关", "WEAPONS OFF", "power", ""},
            {"v_power_set_thrusters_on", "推进全开", "THRUSTERS ON", "power", ""},
            {"v_power_set_thrusters_off", "推进全关", "THRUSTERS OFF", "power", ""},
            {"v_power_set_shields_on", "护盾全开", "SHIELDS ON", "power", ""},
            {"v_power_set_shields_off", "护盾全关", "SHIELDS OFF", "power", ""},
            // life support / coolers — the game exposes these power groups in telemetry; the toggle
            // actions only show up in the action list on ships that actually allow switching them
            {"v_power_toggle_lifesupport", "维生电源", "LIFE SUPPORT", "power", ""},
            {"v_power_set_lifesupport_on", "维生开启", "LIFE SUPPORT ON", "power", ""},
            {"v_power_set_lifesupport_off", "维生关闭", "LIFE SUPPORT OFF", "power", ""},
            {"v_power_toggle_coolers", "冷却电源", "COOLERS", "power", ""},
            {"v_power_set_coolers_on", "冷却开启", "COOLERS ON", "power", ""},
            {"v_power_set_coolers_off", "冷却关闭", "COOLERS OFF", "power", ""},
            {"v_flightready", "起飞就绪", "FLIGHT READY", "power", ""},
            {"v_self_destruct", "自毁 · 长按", "SELF DESTRUCT · HOLD", "power", "1"},
            {"v_emergency_exit", "紧急离机", "EMERGENCY EXIT", "power", ""},
            {"v_eject", "弹射", "EJECT · 长按", "power", "1"},
            // ---- doors / hull
            {"v_open_all_doors", "舱门全开", "OPEN DOORS", "doors", ""},
            {"v_close_all_doors", "舱门全关", "CLOSE DOORS", "doors", ""},
            {"v_lock_all_doors", "全部上锁", "LOCK", "doors", ""},
            {"v_unlock_all_doors", "全部解锁", "UNLOCK", "doors", ""},
            {"v_toggle_all_doors", "切换舱门", "TOGGLE DOORS", "doors", ""},
            {"v_toggle_all_doorlocks", "切换门锁", "TOGGLE LOCKS", "doors", ""},
            {"v_lock_all_ports", "端口全锁", "LOCK PORTS", "doors", ""},
            {"v_unlock_all_ports", "端口全解", "UNLOCK PORTS", "doors", ""},
            {"v_toggle_all_portlocks", "切换端口锁", "TOGGLE PORTS", "doors", ""},
            // ---- seat / operator modes / turrets
            {"__mining", "采矿", "MINING", "seat", ""},
            {"__salvage", "打捞", "SALVAGE", "seat", ""},
            {"v_operator_mode_cycle_forward", "工作模式循环", "MODE CYCLE", "seat", ""},
            {"v_operator_mode_cycle_back", "工作模式后退", "MODE BACK", "seat", ""},
            {"v_set_flight_mode", "飞行模式", "FLIGHT MODE", "seat", ""},
            {"v_set_guns_mode", "炮术模式", "GUNS MODE", "seat", ""},
            {"v_set_mining_mode", "采矿模式", "MINING MODE", "seat", ""},
            {"v_set_salvage_mode", "打捞模式", "SALVAGE MODE", "seat", ""},
            {"v_set_scan_mode", "扫描模式", "SCAN MODE", "seat", ""},
            {"v_set_refuel_mode", "加油模式", "REFUEL MODE", "seat", ""},
            {"v_set_quantum_mode", "量子导航", "QUANTUM MODE", "seat", ""},
            {"__turret", "远程炮塔", "REMOTE TURRET", "seat", ""},
            // ---- weapons
            {"v_weapon_pip_toggle_lead_lag", "预瞄提前/滞后", "LEAD / LAG", "weapons", ""},
            {"v_weapon_pip_set_lead", "预瞄提前", "LEAD", "weapons", ""},
            {"v_weapon_pip_set_lag", "预瞄滞后", "LAG", "weapons", ""},
            {"v_weapon_pip_prec_line_toggle", "预判线", "PRECISION LINE", "weapons", ""},
            {"v_weapon_ui_scale_toggle", "准心放大", "MAGNIFY UI", "weapons", ""},
            {"v_weapon_staggered_fire_toggle", "交错开火", "STAGGERED FIRE", "weapons", ""},
            {"v_weapon_pip_combination_type_toggle", "准星组合", "SINGLE PIP", "weapons", ""},
            {"v_weapon_pip_fade_toggle", "准心淡出", "FADING PIPS", "weapons", ""},
            {"v_weapon_gimbals_state_toggle", "云台锁定", "GIMBAL LOCK", "weapons", ""},
            {"v_target_hail", "目标通讯", "HAIL", "weapons", ""},
            // ---- quantum
            {"v_toggle_qdrive_engagement", "量子引擎", "Q-DRIVE", "quantum", ""},
            // ---- mining
            {"v_toggle_mining_laser_type", "采矿激光类型", "LASER TYPE", "mining", ""},
            {"v_mining_use_consumable1", "消耗品 1", "CONSUMABLE 1", "mining", ""},
            {"v_mining_use_consumable2", "消耗品 2", "CONSUMABLE 2", "mining", ""},
            {"v_mining_use_consumable3", "消耗品 3", "CONSUMABLE 3", "mining", ""},
            {"v_mining_use_permanent_modifier", "永久改装", "PERMANENT MOD", "mining", ""},
            {"v_jettison_volatile_cargo", "抛卸挥发货物", "JETTISON CARGO", "mining", ""},
            // ---- salvage
            {"v_salvage_toggle_gimbal_mode", "打捞云台模式", "GIMBAL MODE", "salvage", ""},
            {"v_salvage_reset_gimbal", "重置云台", "RESET GIMBAL", "salvage", ""},
            {"v_salvage_increase_beam_spacing", "束间距 +", "BEAM SPACING +", "salvage", ""},
            {"v_salvage_decrease_beam_spacing", "束间距 −", "BEAM SPACING −", "salvage", ""},
            {"v_salvage_toggle_beam_spacing_axis", "束间距轴向", "SPACING AXIS", "salvage", ""},
            {"v_salvage_focus_all_heads", "聚焦全部", "FOCUS ALL", "salvage", ""},
            {"v_salvage_focus_left", "聚焦左侧", "FOCUS LEFT", "salvage", ""},
            {"v_salvage_focus_right", "聚焦右侧", "FOCUS RIGHT", "salvage", ""},
            {"v_salvage_focus_fracture", "聚焦断裂", "FRACTURE", "salvage", ""},
            {"v_salvage_focus_disintegrate", "聚焦分解", "DISINTEGRATE", "salvage", ""},
            {"v_salvage_cycle_modifiers_focused", "改装 · 聚焦", "MOD FOCUSED", "salvage", ""},
            {"v_salvage_cycle_modifiers_left", "改装 · 左", "MOD LEFT", "salvage", ""},
            {"v_salvage_cycle_modifiers_right", "改装 · 右", "MOD RIGHT", "salvage", ""},
            {"v_salvage_cycle_modifiers_structural", "改装 · 结构", "MOD STRUCTURAL", "salvage", ""},
            {"tractor_beam_vehicle_increase_distance", "牵引距离 +", "TRACTOR DIST +", "salvage", ""},
            {"tractor_beam_vehicle_decrease_distance", "牵引距离 −", "TRACTOR DIST −", "salvage", ""},
            // ---- scanning
            {"v_scanning_trigger_scan", "触发扫描", "SCAN", "scan", "1"},
            {"v_inc_scan_focus_level", "扫描聚焦 +", "FOCUS +", "scan", ""},
            {"v_dec_scan_focus_level", "扫描聚焦 −", "FOCUS −", "scan", ""},
            // ---- player (on foot)
            {"mobiglas", "手机界面", "MOBIGLAS", "player", ""},
            {"v_starmap", "星图", "STARMAP", "player", ""},
            {"pc_pit_inventory", "物品栏", "INVENTORY", "player", ""},
            {"toggle_flashlight", "手电", "FLASHLIGHT", "player", ""},
            {"toggleEquipHelmet", "头盔", "HELMET", "player", ""},
            {"visor_wipe", "擦面罩", "VISOR WIPE", "player", ""},
            {"foip_cyclechannel", "语音频道", "FOIP CHANNEL", "player", ""},
            {"headtrack_enabled", "头部追踪", "HEAD TRACK", "player", ""},
            {"headtrack_recenter_device", "头追归中", "RECENTER", "player", ""},
            {"hmd_toggle", "头显开关", "HMD", "player", ""},
            {"hmd_recenter", "头显归中", "HMD RECENTER", "player", ""},
            {"hmd_theater_mode_toggle", "头显影院模式", "THEATER", "player", ""},
    };

    /** Default slot assignment: 4 pages × 8 slots (left 0-3, right 4-7) and the 4 on-foot slots. */
    private static final String[][] DEFAULT_SHIP_SLOTS = {
            {"v_toggle_landing_system", "v_vtol_toggle", "v_transform_cycle", "v_ifcs_vector_decoupling_toggle",
                    "__mining", "__salvage", "v_flight_advanced_hud_toggle", "v_lights"},
            {"v_power_toggle", "v_power_toggle_weapons", "v_power_toggle_thrusters", "v_power_toggle_shields",
                    "v_power_set_on", "v_power_set_off", "v_emergency_exit", "v_self_destruct"},
            {"v_open_all_doors", "v_close_all_doors", "v_lock_all_doors", "v_unlock_all_doors",
                    "v_atc_loading_area_request", "v_toggle_all_doors", "v_lock_all_ports", "v_unlock_all_ports"},
            {"v_weapon_pip_toggle_lead_lag", "v_weapon_pip_prec_line_toggle", "v_weapon_ui_scale_toggle", "v_weapon_staggered_fire_toggle",
                    "v_weapon_pip_combination_type_toggle", "v_weapon_pip_fade_toggle", "__turret", "v_eject"},
    };
    /** Default on-foot bottom row: 手电 / 手机面板 / 物品栏. */
    private static final String[] DEFAULT_PLAYER_SLOTS = {"toggle_flashlight", "mobiglas", "pc_pit_inventory"};

    // ---- player vitals board (tap the health card): the nine telemetry readings it can show
    private static final String V_THIRST = "thirst", V_HUNGER = "hunger";
    private static final String[][] VITAL_INFO = {
            {"heart", "心率", "HEART RATE"},
            {"oxygen", "氧气", "OXYGEN"},
            {"bodytemp", "体温", "BODY TEMP"},
            {"gravity", "重力", "GRAVITY"},
            {"pressure", "气压", "PRESSURE"},
            {"intox", "血药浓度", "DRUG LEVEL"},
            {"rad", "辐射", "RADIATION"},
            {"exttemp", "外部温度", "EXT TEMP"},
            {"breath", "可呼吸", "BREATHABLE"},
    };
    private static final String[] VITAL_ALL_IDS = {V_THIRST, V_HUNGER, "heart", "oxygen", "bodytemp",
            "gravity", "pressure", "intox", "rad", "exttemp", "breath"};
    /**
     * Every indicator lives in exactly one "location": the nine board positions (0..8) plus the two
     * cards beside the health box. Dragging swaps the contents of any two locations.
     */
    private static final int LOC_CARD0 = VITAL_INFO.length, LOC_CARD1 = LOC_CARD0 + 1;

    // ------------------------------------------------------------------ state
    private final List<List<Btn>> sideL = new ArrayList<>(), sideR = new ArrayList<>();
    private final List<Btn> all = new ArrayList<>();
    private final Btn atc = new Btn("v_atc_request", "申请降落/起飞", "ATC REQUEST", true, true, false, false);
    private final Btn modeBtn = new Btn(K_MODE, "模式切换", "MASTER MODE", false, false, false, false);
    private final Btn[] turret = {
            new Btn("v_enter_remote_turret_1", "炮塔 1", "TURRET 1", true),
            new Btn("v_enter_remote_turret_2", "炮塔 2", "TURRET 2", true),
            new Btn("v_enter_remote_turret_3", "炮塔 3", "TURRET 3", true),
    };
    /** Slot assignment (persisted): 4 pages × 8 slots, plus the 4 on-foot slots. */
    private final String[][] shipSlots = new String[PAGES][SIDE_SLOTS];
    private final String[] playerSlots = new String[PLAYER_SLOTS];
    private final List<Btn> playerBtns = new ArrayList<>();

    // ---- button customiser (long-press any side / on-foot button)
    private boolean custOpen = false;
    private int custMode = MODE_SHIP;
    private String custCat = "flight";
    private float custScroll = 0f, custMaxScroll = 0f;
    private final float[] custR = new float[4], custCloseR = new float[4], custGridR = new float[4];
    private final List<float[]> custTabR = new ArrayList<>();
    private final List<String> custTabIds = new ArrayList<>();
    private final List<Btn> custTiles = new ArrayList<>();
    /**
     * Arrangement of the whole catalogue: index = fixed grid position (its category tab never
     * changes), value = the action id currently sitting at that position. It is always a full
     * permutation of CATALOG. Positions whose action is currently assigned to a slot are not shown
     * in the menu; swapping a menu tile with a side button swaps the two locations, so the replaced
     * side button appears in the menu tile's old spot, exactly like the vitals board.
     */
    private final List<String> catalogOrder = new ArrayList<>();
    private boolean custDrag = false, custMoved = false;
    private String custDragId = null, custPendingId = null;
    private float custDragX, custDragY, custDownX, custDownY, custLastY;
    private long custDragAt = 0, custAt = 0;
    /** Catalogue position the drag started from (-1 = not dragging a menu tile). */
    private int custDragPos = -1, custPendingPos = -1;
    /** Current drop target under the finger while dragging (-1 = none). */
    private int custHoverPos = -1, custHoverSlot = -1;
    /** Edit-mode side buttons shrink a little and get a softly lit rim, like the vitals board. */
    private static final float CUST_SLOT_SCALE = 0.92f;

    private final String[] pageCn = {"飞行", "能量", "系统", "战斗"};
    private final String[] pageEn = {"FLIGHT", "POWER", "SYSTEMS", "COMBAT"};
    private final Panel panelL = new Panel(), panelR = new Panel();
    private final List<Hit> hits = new ArrayList<>();
    /** Hits that win over everything underneath (the expanded notification stack). */
    private final List<Hit> topHits = new ArrayList<>();

    // notifications — the newest item fills the bar and completely covers the older ones; tap the bar to
    // expand the whole stack, tap again to fold it back, long-press for the settings page
    private final List<Notif.Item> notifs = new ArrayList<>();
    private Set<String> notifOn = Notif.defaults();
    private boolean notifSettings = false;
    private boolean notifExpand = false;
    private long notifAnimAt = 0;
    private long notifAt = 0, ovAt = 0, setAt = 0;
    /** How many cards the expanded stack shows at most (newest first). */
    private static final int NOTIF_MAX_SHOWN = 7;

    // game link panel (top-right button)
    private boolean overlay = false;
    private final float[] ovR = new float[4], ovCloseR = new float[4], ovApplyR = new float[4];
    private final float[][] ovFieldR = new float[3][];
    private static final String[] LINK_FIELDS = {"host", "passphrase", "token"};
    private static final String[] LINK_CN = {"桥接地址", "遥测口令", "配对码"};
    private static final String[] LINK_EN = {"BRIDGE HOST", "PASSPHRASE", "PAIRING CODE"};
    private String linkHost = "192.168.137.1:8787", linkPass = "", linkToken = "";
    private String inputField = null, inputText = "";

    // player mode
    private final List<String> favorites = new ArrayList<>();
    /** Full emote order (all 34 ids): favourites render first on page 0, the rest follow in this order. */
    private final List<String> emoteOrder = new ArrayList<>();
    private final List<Btn> emoteBtns = new ArrayList<>();
    private int ppage = 0;
    private String dragId = null;
    /** Emote under the drag finger on the same page (swap target, highlighted). */
    private String dragHoverEmote = null;
    private float dragX, dragY;
    private boolean dragging = false;
    /** Whether the drag finger is currently over the health card (also used for haptic ticks). */
    private boolean dragOver = false;

    // ---- player vitals board state
    private boolean vitalsOpen = false, vitalsDrag = false;
    private long vitalsAt = 0, vitalDragAt = 0;
    /** Layout of the expanded vitals board (0..3); 3 = the three grouped columns, the chosen default. */
    private int vitalsLayout = 3;
    private final String[] vitalSlot = {V_THIRST, V_HUNGER};
    /** Indicator currently sitting at each of the nine board positions (any two locations can be swapped). */
    private final String[] boardSlot = new String[VITAL_INFO.length];
    /** Location a drag comes from / is hovering over: 0..8 board position, LOC_CARD0 / LOC_CARD1 side card. */
    private int vitalDragLoc = -1, vitalPendingLoc = -1, vitalHover = -1;
    private float vitalDragX, vitalDragY;
    private final float[] vitalsPanelR = new float[4], vitalsBodyR = new float[4], vitalsFootR = new float[4];
    private final float[] vitalResetR = new float[4];
    private final float[][] vitalTileR = new float[VITAL_INFO.length][4];

    private Listener listener;
    private volatile Snapshot snap;
    private String host = "192.168.137.1:8787";
    private boolean passphraseSet = false;
    private int page = 0;
    private Set<String> avail = null;

    private float scale = 1f, W = 1600f, DH = BASE_H;
    private float topH = 96f, rowH = 135f, rowY = 751f, midT = 122f, midB = 739f;
    private float bh = 146f, bw = 365f;
    private float logoSize = 320f, logoCx = 800f, logoCy = 433f;
    private float waitSize = 420f, waitCy = 400f;
    private float embSize = 320f, embCy = 433f;
    private float arrowW = 338f, arrowH = 135f;
    private final float[] statusR = new float[4], teleR = new float[4], notifR = new float[4], themeR = new float[4];
    private final float[] prevR = new float[4], nextR = new float[4];
    private final float[] atcR = new float[4], speedoR = new float[4], modeR = new float[4];
    private final float[][] turretR = new float[3][];
    private final float[][] playerBtnR = new float[PLAYER_SLOTS][];
    private final float[] panelLR = new float[4], panelRR = new float[4], aboveR = new float[4], belowR = new float[4];
    private final float[] waterR = new float[4], healthR = new float[4], hungerR = new float[4];
    private final float[] setCloseR = new float[4];
    private final float[] langR = new float[4], langPanelR = new float[4], langCloseR = new float[4];
    private final float[] langCheckR = new float[4];
    private boolean langOpen = false;
    private long langAt = 0;
    private final List<float[]> langBtnR = new ArrayList<>();
    private final List<String> langBtnId = new ArrayList<>();
    // ---- theme colour picker (C button, right of the notification bar)
    private final float[] themePanelR = new float[4], themeCloseR = new float[4], themeFollowR = new float[4];
    private final List<float[]> themeBtnR = new ArrayList<>();
    private final List<String> themeBtnKey = new ArrayList<>();
    private boolean themeOpen = false;
    private long themeAt = 0;
    /** 跟随游戏所驾驶船舶配色: on by default; picking a brand turns it off. */
    private boolean followGameTheme = true;
    /** Brand key chosen manually in the theme picker. */
    private String themeChoice = "RSI";
    /** Alert level computed at the top of the current draw pass (used by the button tint). */
    private int curAlert = 0;
    /** Quick fade-in/out of the overall alert layers (previous level fades out while the new one fades in). */
    private int alertTarget = 0, alertPrev = 0;
    private float alertAlpha = 0f, alertPrevAlpha = 0f, alertPrevFrom = 0f;
    private long alertAnimAt = 0;
    private static final long ALERT_FADE_MS = 170L;
    /** Player health recovery alert state: health rising keeps the green alert alive briefly, then it ends. */
    private float lastPHealthFrac = -1f;
    private long playerRecoverUntil = 0L;
    private static final long PLAYER_RECOVER_HOLD_MS = 900L;
    // ---- preview mode (link-lost screen): explore / customise the cockpit, never send input to the game
    private boolean preview = false;
    private int previewMode = MODE_SHIP;
    private final float[] previewBtnR = new float[4];
    // ---- update prompt (drawn above every other layer, modal)
    private final float[] updatePanelR = new float[4], updateYesR = new float[4], updateNoR = new float[4];
    private boolean updateOpen = false;
    private long updateAt = 0;
    private String updateVer = "", updateApk = "", updatePage = "";

    private String pressedKey = null;
    private boolean lpFired = false;
    private float downX, downY;
    private int lastMode = -1;
    /**
     * Mode that is actually on screen. The raw mode of a frame may flip for a single update (the
     * bridge also pushes status-only events that carry no frame at all); such a blip must neither
     * flash the scene nor close an open panel, so a change is only committed once it has been
     * stable for {@link #MODE_SETTLE_MS}.
     */
    private int shownMode = MODE_WAIT;
    private int candMode = -1;
    private long candAt = 0;
    /** Desktop preview harness only: apply mode changes without the settle delay. */
    private boolean instantMode = false;
    private Btn holdBtn = null;
    private long holdStart = 0;
    private boolean holdFired = false;
    private long bootStart = 0;
    private boolean turretOpen = false;
    /** Remote turret the player is currently operating (0 = not in one); the button cycles 1 → 2 → 3 → exit. */
    private int turretIdx = 0;
    private String turretShip = "";
    /** Remote turrets the ship offered while the pilot was in the driving seat. */
    private int turretSeen = 0;
    /** Highest turret slot the game accepted on this ship/seat; lowered when a slot is rejected. */
    private int turretCap = 3;
    /** Telemetry currently reports a turret is being operated (tour → remote turret). */
    private boolean inTurret = false;
    /** Signature of the turret-relevant telemetry, used to re-fetch the action list on seat / turret changes. */
    private String turretCtxSig = "";
    /** Last turret command sent by the button, so a rejected action can roll the cycle back. */
    private String turretPendingAct = null;
    private int turretPendingIdx = 0;
    private boolean turretPendingExit = false;
    private long turretCmdAt = 0;
    private long turretExitAt = 0;
    private long transAt = 0;
    private final Handler handler = new Handler(Looper.getMainLooper());

    // ---- link / seat tracking (v10, reworked in v12)
    private boolean wasLive = false;          // bridge was streaming live telemetry last frame
    private long leaveAt = 0;                 // when the leave-seat transition started (0 = not leaving)
    private long enterAt = 0;                 // when the enter-seat transition started (0 = not entering)
    private String waitWhy = null;            // extra reason shown on the waiting screen

    // ---- cross-fade: the scene that is fading out while the current one fades in
    private boolean hasPrev = false;
    private int prevMode = MODE_WAIT, prevPage = 0, prevPpage = 0;
    private boolean prevTurret = false;
    private final Panel prevPL = new Panel(), prevPR = new Panel();
    private final List<Btn> prevEmotes = new ArrayList<>();

    // ---- wing transformation: optimistic local state when the game does not report it
    private boolean xformLocal = false;
    private long xformAt = 0;
    private String xformShip = "";
    /** Last wing command: when the explicit deploy / retract action does nothing, fall back to cycle. */
    private long xformCmdAt = 0;
    private boolean xformCmdExplicit = false;
    private boolean xformExpectDeployed = false;
    private boolean xformExplicitBroken = false;

    private long introStart = System.currentTimeMillis();
    private Long introOverride = null;

    // theme cross-fade (palette animates between two brand themes)
    private int[] palFrom = null, palTo = null;
    private long palStart = 0;
    /** False until the first theme has been applied — the first one is never cross-faded. */
    private boolean themeSeeded = false;

    // shield face tracking
    private float[] facePrev = null;
    private final long[] faceFlash = new long[4];

    // paints
    private final Paint tp = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint fp = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint sp = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint bgp = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint hp = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Typeface mono = Typeface.create("monospace", Typeface.NORMAL);
    private final Typeface monoBold = Typeface.create("monospace", Typeface.BOLD);
    private final Typeface condBold = Typeface.create("sans-serif-condensed", Typeface.BOLD);
    private final Path path = new Path();
    private final RectF rect = new RectF();
    private Shader bgShader, haloShader;
    private float bgShaderW = -1f, haloShaderSize = -1f, haloShaderX = -1f, haloShaderY = -1f;

    private final Runnable longPress = new Runnable() {
        @Override public void run() {
            if (lpFired || pressedKey == null) return;
            if (K_SETTINGS.equals(pressedKey)) {
                lpFired = true; pressedKey = null; haptic(28);
                // preview mode: long-press the mode capsule exits preview; normal mode opens the link panel
                if (preview) exitPreview();
                else if (listener != null) listener.onSettingsRequested();
                invalidate();
            } else if (K_NOTIF.equals(pressedKey)) {
                lpFired = true; pressedKey = null; haptic(28);
                notifSettings = true; setAt = now();
                rebuildHits(); invalidate();
            } else if (pressedKey.startsWith("ndel:")) {
                // long-pressing a delete cross wipes the whole stack
                lpFired = true; pressedKey = null; haptic(28);
                notifs.clear();
                notifExpand = false;
                rebuildHits(); invalidate();
            } else if (pressedKey.startsWith("emote:")) {
                lpFired = true; haptic(28);
                dragging = true; dragId = pressedKey.substring(6);
                dragX = downX; dragY = downY;
                dragOver = false; dragHoverEmote = null;
                invalidate();
            } else if (slotIndexOf(shownMode, pressedKey) >= 0) {
                // long-pressing any side / on-foot button opens the button customiser
                lpFired = true; pressedKey = null; haptic(28);
                setCustomiser(true, shownMode);
            }
        }
    };

    /**
     * Long-press on a board tile or on one of the two cards beside the health box: the item lifts off
     * and can be dropped on any other location — both swap their contents. Nothing wiggles; the
     * location under the finger is outlined instead and the outline disappears on release.
     */
    private final Runnable vitalLong = new Runnable() {
        @Override public void run() {
            if (vitalsDrag || vitalPendingLoc < 0 || pressedKey == null) return;
            if (!pressedKey.startsWith(K_VTILE) && !K_VWATER.equals(pressedKey) && !K_VHUNGER.equals(pressedKey)) return;
            if (!vitalsOpen) {                       // dragging a card also brings the board up as a drop target
                vitalsOpen = true; vitalsAt = now();
                layoutVitals(); rebuildHits();
            }
            vitalsDrag = true; vitalDragLoc = vitalPendingLoc;
            vitalDragX = downX; vitalDragY = downY;
            vitalDragAt = now(); vitalHover = -1; lpFired = true;
            haptic(28);
            invalidate();
        }
    };

    public CockpitView(Context ctx) {
        super(ctx);
        Theme.apply("RSI", null);
        resetVitalDefaults();
        resetCatalogOrder();
        resetEmoteOrder();
        build();
        for (int i = 0; i < ovFieldR.length; i++) ovFieldR[i] = new float[4];
        for (int i = 0; i < turretR.length; i++) turretR[i] = new float[4];
        for (int i = 0; i < playerBtnR.length; i++) playerBtnR[i] = new float[4];
    }

    // ------------------------------------------------------------------ api
    public void setListener(Listener l) { listener = l; }
    public String getHost() { return host; }
    public void setHost(String h) {
        host = h == null ? "" : h;
        linkHost = host;
        updateStates(snap); invalidate();
    }
    public void setPassphraseSet(boolean b) { passphraseSet = b; updateStates(snap); invalidate(); }
    /** Values shown in the game-link panel (saved passphrase may be empty = use the PC profile). */
    public void setLinkValues(String h, String pass) { setLinkValues(h, pass, linkToken); }
    public void setLinkValues(String h, String pass, String token) {
        linkHost = h == null ? "" : h;
        linkPass = pass == null ? "" : pass;
        linkToken = token == null ? "" : token;
        invalidate();
    }
    public String getLinkPass() { return linkPass; }
    public String getLinkToken() { return linkToken; }
    public int getPage() { return page; }
    public boolean isOverlayOpen() { return overlay; }
    public void setOverlay(boolean b) {
        if (overlay == b) return;
        overlay = b; inputField = null; ovAt = now();
        rebuildHits(); invalidate();
    }

    /** Live text from the hidden EditText while a field is being edited. */
    public void setInputText(String s) {
        inputText = s == null ? "" : s;
        if ("host".equals(inputField)) linkHost = inputText;
        else if ("passphrase".equals(inputField)) linkPass = inputText;
        else if ("token".equals(inputField)) linkToken = inputText;
        invalidate();
    }

    /** IME done / focus lost: keep the value, stop editing. */
    public void commitInput() {
        if (inputField == null) return;
        if ("host".equals(inputField)) linkHost = inputText;
        else if ("passphrase".equals(inputField)) linkPass = inputText;
        else if ("token".equals(inputField)) linkToken = inputText;
        inputField = null;
        invalidate();
    }

    public void setNotifEnabled(Set<String> s) {
        notifOn = (s == null) ? Notif.defaults() : new HashSet<>(s);
        rebuildHits(); invalidate();
    }
    public Set<String> getNotifEnabled() { return new HashSet<>(notifOn); }

    public void setFavorites(List<String> f) {
        favorites.clear();
        if (f != null) for (String id : f) {
            if (favorites.size() >= FAV_MAX) break;          // never keep more than one emote page
            if (id == null || favorites.contains(id)) continue;
            for (String[] e : EMOTES) if (e[0].equals(id)) { favorites.add(id); break; }
        }
        rebuildEmotes();
        rebuildHits(); invalidate();
    }
    public List<String> getFavorites() { return new ArrayList<>(favorites); }

    /** Default emote order: exactly the {@link #EMOTES} table order. */
    private void resetEmoteOrder() {
        emoteOrder.clear();
        for (String[] e : EMOTES) emoteOrder.add(e[0]);
    }

    /** Restore a saved emote arrangement; must be a full permutation of EMOTES, else defaults. */
    public void setEmoteOrder(String csv) {
        resetEmoteOrder();
        if (csv != null && !csv.isEmpty()) {
            String[] parts = csv.split(",", -1);
            if (parts.length == EMOTES.length) {
                List<String> next = new ArrayList<>();
                Set<String> seen = new HashSet<>();
                boolean ok = true;
                for (String p : parts) {
                    String id = p.trim();
                    boolean known = false;
                    for (String[] e : EMOTES) if (e[0].equals(id)) { known = true; break; }
                    if (!known || !seen.add(id)) { ok = false; break; }
                    next.add(id);
                }
                if (ok) { emoteOrder.clear(); emoteOrder.addAll(next); }
            }
        }
        rebuildEmotes();
        rebuildHits();
        invalidate();
    }

    /** CSV of the emote arrangement (index = display order, value = emote id). */
    public String getEmoteOrderCsv() {
        StringBuilder sb = new StringBuilder();
        for (String id : emoteOrder) {
            if (sb.length() > 0) sb.append(',');
            sb.append(id);
        }
        return sb.toString();
    }

    // ---- player vitals board
    public boolean isVitalsOpen() { return vitalsOpen; }
    /** True while a reading / card is being dragged (there is no separate "edit mode" any more). */
    public boolean isVitalsEditing() { return vitalsDrag; }
    /** Expand / fold the vitals board above the health card. */
    public void setVitalsOpen(boolean b) {
        if (vitalsOpen == b) return;
        cancelVitalDrag();
        vitalsOpen = b;
        if (b) vitalsAt = now();
        layoutVitals();
        rebuildHits(); invalidate();
    }
    /** Kept for callers that used to open the "replace mode": the board itself is the drop area now. */
    public void openVitalsEdit() { setVitalsOpen(true); }
    private void closeVitals() {
        vitalsOpen = false;
        cancelVitalDrag();
    }
    private void cancelVitalDrag() {
        handler.removeCallbacks(vitalLong);
        vitalsDrag = false;
        vitalDragLoc = -1; vitalPendingLoc = -1; vitalHover = -1;
    }
    /** Restore the saved side cards + board (CSV); malformed / unknown ids fall back to defaults. */
    public void setVitalSlots(String csv) {
        resetVitalDefaults();
        if (csv != null) {
            String[] p = csv.split(",", -1);
            if (p.length >= 2 + boardSlot.length) {
                String[] c = {p[0].trim(), p[1].trim()};
                String[] b = new String[boardSlot.length];
                boolean ok = isVitalId(c[0]) && isVitalId(c[1]) && !c[0].equals(c[1]);
                for (int i = 0; i < b.length && ok; i++) {
                    b[i] = p[2 + i].trim();
                    ok = isVitalId(b[i]);
                }
                if (ok && vitalPermutation(c, b)) {
                    vitalSlot[0] = c[0]; vitalSlot[1] = c[1];
                    System.arraycopy(b, 0, boardSlot, 0, b.length);
                }
            } else if (p.length == 2) {
                // legacy "cardA,cardB" (board was fixed): park the displaced defaults on the board
                String a = p[0].trim(), b = p[1].trim();
                if (isVitalId(a) && isVitalId(b) && !a.equals(b)) {
                    vitalSlot[0] = a; vitalSlot[1] = b;
                    String[] spare = new String[2];
                    int ns = 0;
                    if (!a.equals(V_THIRST) && !b.equals(V_THIRST)) spare[ns++] = V_THIRST;
                    if (!a.equals(V_HUNGER) && !b.equals(V_HUNGER)) spare[ns++] = V_HUNGER;
                    int si = 0;
                    for (int i = 0; i < boardSlot.length && si < ns; i++) {
                        if (boardSlot[i].equals(a) || boardSlot[i].equals(b)) boardSlot[i] = spare[si++];
                    }
                }
            }
        }
        layoutVitals();
        rebuildHits(); invalidate();
    }
    /** True when the two side cards and the nine board positions hold all eleven indicators once. */
    private boolean vitalPermutation(String[] c, String[] b) {
        boolean[] seen = new boolean[VITAL_ALL_IDS.length];
        for (int i = 0; i < 2 + b.length; i++) {
            String id = i < 2 ? c[i] : b[i - 2];
            int k = -1;
            for (int j = 0; j < VITAL_ALL_IDS.length; j++) if (VITAL_ALL_IDS[j].equals(id)) { k = j; break; }
            if (k < 0 || seen[k]) return false;
            seen[k] = true;
        }
        return true;
    }
    private void resetVitalDefaults() {
        vitalSlot[0] = V_THIRST; vitalSlot[1] = V_HUNGER;
        for (int i = 0; i < boardSlot.length; i++) boardSlot[i] = VITAL_INFO[i][0];
    }
    public String getVitalSlotsCsv() {
        StringBuilder sb = new StringBuilder(vitalSlot[0]).append(',').append(vitalSlot[1]);
        for (String id : boardSlot) sb.append(',').append(id);
        return sb.toString();
    }
    public String getVitalSlot(int i) { return vitalSlot[Math.max(0, Math.min(1, i))]; }
    /** Choose one of the four board layouts (preview / picking); persisted layout is compiled in. */
    public void setVitalsLayout(int n) {
        vitalsLayout = Math.max(0, Math.min(3, n));
        layoutVitals();
        rebuildHits(); invalidate();
    }
    public int getVitalsLayout() { return vitalsLayout; }
    private static boolean isVitalId(String id) {
        if (id == null) return false;
        for (String s : VITAL_ALL_IDS) if (s.equals(id)) return true;
        return false;
    }

    // ---- UI state (also driven by the desktop preview harness)
    public void setTurretOpen(boolean b) { turretOpen = b; rebuildHits(); invalidate(); }
    public void setNotifSettings(boolean b) {
        notifSettings = b; setAt = now();
        rebuildHits(); invalidate();
    }
    /** Expand / fold the notification stack (also driven by tapping the bar). */
    public void setNotifExpand(boolean b) {
        if (notifExpand == b) return;
        notifExpand = b; notifAnimAt = now();
        rebuildHits(); invalidate();
    }
    public boolean isNotifExpanded() { return notifExpand; }
    public List<Notif.Item> getNotifications() { return new ArrayList<>(notifs); }

    // ---- language
    public boolean isLangOpen() { return langOpen; }
    public void setLangOpen(boolean b) {
        if (langOpen == b) return;
        if (b) { themeOpen = false; }
        langOpen = b; langAt = now();
        rebuildHits(); invalidate();
    }
    public String getLanguage() { return Lang.code(); }
    /** Switch the UI language (persisted by the activity through {@link Listener#onLanguageChanged}). */
    public void setLanguage(String code) {
        Lang.set(code);
        langOpen = false; langAt = now();
        updateStates(snap);
        fillPanels(snap);
        rebuildHits(); invalidate();
        if (listener != null) listener.onLanguageChanged(Lang.code());
    }

    // ---- theme picker
    public boolean isThemeOpen() { return themeOpen; }
    public void setThemeOpen(boolean b) {
        if (themeOpen == b) return;
        if (b) { langOpen = false; }
        themeOpen = b; themeAt = now();
        rebuildHits(); invalidate();
    }
    public boolean isFollowGameTheme() { return followGameTheme; }
    public String getThemeChoice() { return themeChoice; }
    /**
     * Restore the saved colour preference (called once by the activity before the first frame).
     * 跟随游戏所驾驶船舶配色 is the default; a saved brand key is used whenever follow is off.
     */
    public void setThemeChoice(boolean follow, String key) {
        followGameTheme = follow;
        themeChoice = Theme.has(key) ? key : "RSI";
        applyTheme(snap == null ? null : snap.shipMaker, snap == null ? null : snap.shipClass, shownMode == MODE_PLAYER);
        invalidate();
    }
    /** Pick a brand colour: the app keeps it from now on and 跟随游戏所驾驶船舶配色 switches off. */
    private void chooseTheme(String key) {
        if (!Theme.has(key)) return;
        followGameTheme = false;
        themeChoice = key;
        applyTheme(snap == null ? null : snap.shipMaker, snap == null ? null : snap.shipClass, shownMode == MODE_PLAYER);
        rebuildHits(); invalidate();
        notify(Lang.f("已切换为「{0}」配色", Lang.t(Theme.shortOf(key))), true);
        if (listener != null) listener.onThemeChanged(false, key);
    }
    /** 跟随游戏所驾驶船舶配色: back to the palette of the ship being flown (or the on-foot palette). */
    private void setFollowTheme(boolean follow) {
        followGameTheme = follow;
        applyTheme(snap == null ? null : snap.shipMaker, snap == null ? null : snap.shipClass, shownMode == MODE_PLAYER);
        rebuildHits(); invalidate();
        if (listener != null) listener.onThemeChanged(follow, themeChoice);
        if (follow) notify("已跟随游戏所驾驶船舶配色", true);
    }

    // ---- preview mode
    public boolean isPreview() { return preview; }
    public int getPreviewMode() { return previewMode; }
    /**
     * Enter offline preview: the cockpit behaves like the connected one (pages, customiser, theme,
     * notifications, every gesture) but nothing is ever sent to the game.
     */
    public void enterPreview() {
        if (preview) return;
        preview = true; previewMode = MODE_SHIP;
        overlay = false; langOpen = false; themeOpen = false; notifSettings = false; notifExpand = false;
        cancelVitalDrag();
        pressedKey = null; holdBtn = null;
        candMode = -1;
        commitMode(MODE_SHIP);
        applyTheme(snap == null ? null : snap.shipMaker, snap == null ? null : snap.shipClass, false);
        updateStates(snap); fillPanels(snap);
        rebuildHits(); invalidate();
    }
    /** Leave preview (long-press the mode capsule) and return to whatever the link really is. */
    public void exitPreview() {
        if (!preview) return;
        preview = false; previewMode = MODE_SHIP;
        overlay = false; langOpen = false; themeOpen = false; notifSettings = false; notifExpand = false;
        cancelVitalDrag();
        pressedKey = null; holdBtn = null;
        candMode = -1;
        commitMode(mode(snap));
        if (shownMode == MODE_SHIP) applyTheme(snap == null ? null : snap.shipMaker, snap == null ? null : snap.shipClass, false);
        else if (shownMode == MODE_PLAYER) applyTheme(null, null, true);
        updateStates(snap); fillPanels(snap);
        rebuildHits(); invalidate();
        notify("已退出预览模式", true);
    }
    /** Tap the mode capsule in preview: switch between 飞船模式 and 玩家模式. */
    private void togglePreviewMode() {
        previewMode = previewMode == MODE_SHIP ? MODE_PLAYER : MODE_SHIP;
        candMode = -1;
        commitMode(previewMode);
        if (previewMode == MODE_SHIP) applyTheme(snap == null ? null : snap.shipMaker, snap == null ? null : snap.shipClass, false);
        else applyTheme(null, null, true);
        updateStates(snap); fillPanels(snap);
        rebuildHits(); invalidate();
    }

    /** Route every game command through here so preview mode can never send input to the game. */
    private void sendAction(String act) {
        if (act == null) return;
        if (preview) {
            String label = act.startsWith("v_enter_remote_turret_") ? "进入炮塔" : labelOf(act);
            notify(Lang.f("{0} · 预览模式（未发送到游戏）", Lang.t(label)), true);
            return;
        }
        if (listener != null) listener.onFireAction(act);
    }
    private void sendActionHold(String act, int ms) {
        if (act == null) return;
        if (preview) {
            notify(Lang.f("{0} · 预览模式（未发送到游戏）", Lang.t(labelOf(act))), true);
            return;
        }
        if (listener != null) listener.onFireActionHold(act, ms);
    }

    // ---- update prompt
    public boolean isUpdateOpen() { return updateOpen; }
    public void setUpdateOpen(boolean b) {
        if (updateOpen == b) return;
        updateOpen = b; updateAt = now(); pressedKey = null;
        rebuildHits(); invalidate();
    }
    /** Show the modal "new version v{version} — install?" prompt above every other layer. */
    public void promptUpdate(String version, String pageUrl, String apkUrl) {
        updateVer = version == null ? "" : version.trim();
        updatePage = pageUrl == null ? "" : pageUrl.trim();
        updateApk = apkUrl == null ? "" : apkUrl.trim();
        updateOpen = true; updateAt = now(); pressedKey = null;
        rebuildHits(); invalidate();
    }

    /** Chinese label of a button id (used for feedback messages). */
    public String labelOf(String id) {
        for (Btn b : all) if (b.id.equals(id)) return b.cn;
        if (K_MODE.equals(id)) return modeBtn.cn;
        if (K_START.equals(id)) return "一键启动";
        if ("turret_remote_exit".equals(id)) return "退出炮塔";
        for (Btn b : playerBtns) if (b.id.equals(id)) return b.cn;
        for (String[] e : EMOTES) if (e[0].equals(id)) return e[1];
        for (String[] e : VITAL_INFO) if (e[0].equals(id)) return e[1];
        if (V_THIRST.equals(id)) return "水分";
        if (V_HUNGER.equals(id)) return "饥饿";
        String[] c = catalogEntry(id);
        return c == null ? id : c[1];
    }

    /** Action feedback now goes into the notification bar instead of a floating toast. */
    public void notify(String text, boolean ok) {
        Notif.Item it = new Notif.Item("action", text, now(), ok ? Notif.LV_GOOD : Notif.LV_WARN);
        notifs.add(it);
        notifAt = it.at;
        while (notifs.size() > 60) notifs.remove(0);
        rebuildHits(); invalidate();
    }

    public void setPage(int p) {
        if (p < 0) p = 0;
        if (p > PAGES - 1) p = PAGES - 1;
        if (p == page) return;
        beginTransition();
        page = p;
        turretOpen = false;
        layout();
        fillPanels(snap);
        invalidate();
        if (listener != null) listener.onPageChanged(page);
    }

    /** On-foot emote page. Returns false (and plays no animation) when already at the edge. */
    public boolean setPlayerPage(int p) {
        int max = playerPages() - 1;
        if (p < 0) p = 0;
        if (p > max) p = max;
        if (p == ppage) return false;
        beginTransition();
        ppage = p;
        rebuildEmotes();
        rebuildHits();
        invalidate();
        return true;
    }

    /** Freeze the scene that is currently on screen so it can fade out under the incoming one. */
    private void beginTransition() {
        if (lastMode < 0) { hasPrev = false; return; }   // nothing was on screen yet
        prevMode = lastMode;
        prevPage = page;
        prevPpage = ppage;
        prevTurret = turretOpen;
        prevPL.copyFrom(panelL);
        prevPR.copyFrom(panelR);
        prevEmotes.clear();
        for (Btn b : emoteBtns) prevEmotes.add(b.copy());
        hasPrev = true;
        transAt = now();
    }

    /** Triggerable action names of the ship / player currently in the game (from the bridge). */
    public void setAvailableActions(Set<String> names) {
        avail = names == null || names.isEmpty() ? null : new HashSet<>(names);
        for (Btn b : all) b.available = b.alwaysAvail || b.empty || availFor(b.id);
        for (Btn b : playerBtns) b.available = b.empty || availFor(b.id);
        rebuildEmotes();
        // A freshly fetched list can reveal that the ship/seat has fewer turrets than we thought:
        // never let the cycle show a button past the last one.
        int tn = turretCount();
        if (tn > 0 && turretIdx > tn) turretIdx = tn;
        else if (tn <= 0 && turretIdx > 0 && !inTurret && now() - turretCmdAt > 1200) turretIdx = 0;
        updateStates(snap);      // the turret picker depends on how many remote turrets the ship exposes
        if (custOpen) layoutCust();
        rebuildHits();
        invalidate();
    }

    public void setSnapshot(Snapshot s) {
        Snapshot prev = snap;
        if (s != null && !s.hasFrame && prev != null && prev.hasFrame
                && ("live".equals(s.bridgeStatus) || "connecting".equals(s.bridgeStatus))) {
            // Status-only push from the bridge (heartbeat / reconnect notice): it carries no game
            // frame at all. Take the link fields over silently — the scene, the open panels and the
            // current page must not move, otherwise the display would blink at the bridge's cadence.
            prev.bridgeStatus = s.bridgeStatus;
            prev.hz = s.hz;
            prev.bridgeVersion = s.bridgeVersion;
            prev.passphraseSource = s.passphraseSource;
            prev.actionCount = s.actionCount;
            prev.lastStatusAt = s.lastStatusAt;
            invalidate();
            return;
        }
        snap = s;
        boolean live = s != null && "live".equals(s.bridgeStatus);
        if (s != null && s.hasFrame && live) {
            List<Notif.Item> fresh = new ArrayList<>();
            Notif.diff(prev, s, notifOn, fresh, System.currentTimeMillis());
            for (Notif.Item it : fresh) { notifs.add(it); notifAt = it.at; }
            while (notifs.size() > 60) notifs.remove(0);
            trackShields(prev, s);
        }
        // a lost link is no longer a timed splash: the waiting screen itself shows 已断开连接 for as
        // long as the game / bridge is unreachable
        wasLive = live;
        trackSeat(prev, s, live);

        // data updates stay silent: only a mode change that proves itself switches the scene
        settleMode(mode(s), false);
        if (shownMode == MODE_SHIP && s != null) applyTheme(s.shipMaker, s.shipClass, false);
        else if (shownMode == MODE_PLAYER) applyTheme(null, null, true);
        String cls = s == null ? "" : s.shipClass;
        // the turret cycle restarts when the ship changes or the player really leaves the seat — a
        // missing vehicle frame alone is not enough, operating a remote turret can drop it
        if (!cls.equals(turretShip)) {
            turretShip = cls; turretIdx = 0; turretSeen = 0; turretCap = 3;
            turretPendingAct = null; turretPendingIdx = 0; turretPendingExit = false;
            turretExitAt = 0; inTurret = false;
        }
        boolean wasInTurret = inTurret;
        inTurret = inRemoteTurret(s);
        if (s == null || (s.hasActor && s.onFoot())) {
            turretIdx = 0; turretPendingAct = null; turretPendingExit = false; turretExitAt = 0;
        } else {
            for (String e : s.events) {
                if (e.contains("LEAVE_SEAT") && !inTurret) {
                    turretIdx = 0; turretPendingAct = null; turretPendingExit = false; turretExitAt = 0;
                }
            }
            // Left the turret through the game itself / after a successful exit: the next press
            // starts over at turret 1 instead of staying on "退出炮塔".
            if (wasInTurret && !inTurret) {
                turretIdx = 0; turretPendingAct = null; turretPendingExit = false; turretExitAt = 0;
            }
            // Entered a remote turret outside the app (or after a lost reply): sync the cycle.
            if (inTurret && turretIdx == 0 && now() - turretExitAt > 2500) turretIdx = 1;
        }
        // Re-fetch triggerable actions when the seat / turret context changes: the list exposed by
        // the game differs between the driving seat, co-pilot seat and an operating turret.
        String sig = cls + "|" + (s == null ? "" : (s.hasTurret ? "1" : "0") + "|" + s.operatorMode
                + "|" + s.crewRole + "|" + s.seatName);
        if (!sig.equals(turretCtxSig)) {
            boolean first = turretCtxSig.isEmpty();
            turretCtxSig = sig;
            if (!first && listener != null) listener.onRefreshActions();
        }
        if (!cls.equals(xformShip)) {
            xformShip = cls; xformLocal = false; xformAt = 0;
            xformCmdAt = 0; xformCmdExplicit = false; xformExplicitBroken = false;
        }
        updateStates(s);
        fillPanels(s);
        rebuildHits();
        invalidate();
    }

    /**
     * Raw mode → mode on screen. A change only counts once the raw mode has been stable for
     * {@link #MODE_SETTLE_MS}, so one stray frame can neither cross-fade the scene nor fold an open
     * panel; the first mode of the session is committed at once. {@code force} skips the wait
     * (desktop preview harness).
     */
    private void settleMode(int raw, boolean force) {
        if (lastMode < 0 || force || instantMode) { commitMode(raw); return; }
        if (raw == lastMode) { candMode = -1; return; }
        if (raw != candMode) { candMode = raw; candAt = now(); return; }
        if (now() - candAt < MODE_SETTLE_MS) return;
        commitMode(raw);
    }

    private void commitMode(int m) {
        candMode = -1;
        if (m == lastMode) return;
        if (!instantMode) beginTransition();     // the preview harness renders settled frames only
        lastMode = m;
        shownMode = m;
        if (m == MODE_PLAYER) { ppage = 0; rebuildEmotes(); }
        else {
            if (m == MODE_SHIP) turretOpen = false;
            closeVitals();
        }
        rebuildHits();
    }

    /** Preview / test helper: apply the pending mode change without waiting for it to settle. */
    public void flushMode() { settleMode(mode(snap), true); }

    /** Preview / test helper: never wait for a mode change to prove itself. */
    public void setInstantMode(boolean b) { instantMode = b; }

    /**
     * Detects seat transitions from live telemetry: the enter / leave events, the seated flag and the
     * presence of a vehicle frame all mark the start of a transition. The waiting screen then shows
     * 当前不在驾驶位 → 正在离开驾驶位 (or 正在进入驾驶位) until the game reports the character on foot.
     */
    private void trackSeat(Snapshot prev, Snapshot s, boolean live) {
        if (!live || s == null) { leaveAt = 0; enterAt = 0; return; }
        boolean enterEv = false, leaveEv = false;
        for (String e : s.events) {
            if (e.contains("ENTER_SEAT")) enterEv = true;
            if (e.contains("LEAVE_SEAT")) leaveEv = true;
        }
        boolean seatedNow = s.hasActor && s.seated();
        boolean wasSeated = prev != null && prev.hasActor && prev.seated();
        boolean hadVeh = prev != null && prev.hasVehicle;

        if (enterEv || (seatedNow && !wasSeated)) { enterAt = now(); leaveAt = 0; }
        if (s.hasVehicle) { leaveAt = 0; enterAt = 0; return; }      // ship mode reached
        if (leaveEv || (wasSeated && !seatedNow) || (hadVeh && !s.hasVehicle)) {
            if (leaveAt == 0 || leaveEv) leaveAt = now();
            enterAt = 0;
        }
        if (leaveAt > 0 && now() - leaveAt > 8000L) leaveAt = 0;     // stale guard
        if (enterAt > 0 && now() - enterAt > ENTER_MAX_MS) enterAt = 0;
    }

    private void trackShields(Snapshot prev, Snapshot s) {
        if (!s.hasShield || s.shieldFaceCount() == 0) { facePrev = null; return; }
        int n = s.shieldFaceCount();
        if (facePrev != null && facePrev.length == n && prev != null && prev.hasShield) {
            long now = System.currentTimeMillis();
            for (int i = 0; i < n && i < faceFlash.length; i++) {
                if (s.shieldFace(i) < facePrev[i] - 0.004f) faceFlash[i] = now + 1500;
            }
        }
        facePrev = new float[n];
        for (int i = 0; i < n; i++) facePrev[i] = s.shieldFace(i);
    }

    // ------------------------------------------------------------------ intro
    public void setIntroElapsed(long ms) { introOverride = ms; invalidate(); }
    public void restartIntro() { introStart = System.currentTimeMillis(); introOverride = null; invalidate(); }
    private long introElapsed() {
        return introOverride != null ? introOverride : System.currentTimeMillis() - introStart;
    }

    private int mode(Snapshot s) {
        if (preview) return previewMode;                  // offline preview drives the scene itself
        if (s == null || !"live".equals(s.bridgeStatus)) return MODE_WAIT;
        if (s.hasVehicle) return MODE_SHIP;
        if (enterAt > 0 && now() - enterAt < ENTER_MAX_MS) return MODE_WAIT;   // 正在进入驾驶位
        if (s.hasActor && !s.seated()) {
            if (leaveAt > 0) {
                long el = now() - leaveAt;
                // hold the waiting screen just long enough for 当前不在驾驶位 → 正在离开驾驶位, then
                // switch as soon as the game reports that the player controls the character on foot
                if (el < EXIT_MIN_MS) return MODE_WAIT;
                if (el < EXIT_MAX_MS && !s.onFoot()) return MODE_WAIT;
            }
            return MODE_PLAYER;
        }
        return MODE_WAIT;
    }

    // ------------------------------------------------------------------ pages
    private void build() {
        for (int i = 0; i < PAGES; i++) { sideL.add(new ArrayList<Btn>()); sideR.add(new ArrayList<Btn>()); }
        for (int p = 0; p < PAGES; p++) System.arraycopy(DEFAULT_SHIP_SLOTS[p], 0, shipSlots[p], 0, SIDE_SLOTS);
        System.arraycopy(DEFAULT_PLAYER_SLOTS, 0, playerSlots, 0, PLAYER_SLOTS);
        modeBtn.alwaysAvail = true;   // the master-mode toggle is a UI action, not a ship action
        rebuildSides();
    }

    private static String[] catalogEntry(String id) {
        if (id == null) return null;
        for (String[] e : CATALOG) if (e[0].equals(id)) return e;
        return null;
    }

    private boolean anyAvail(String[] ids) {
        if (avail == null) return true;
        for (String s : ids) if (avail.contains(s)) return true;
        return false;
    }

    /**
     * Whether a button id can be used right now. Pseudo ids (turret picker, work mode) and the
     * life-support / cooler power groups are resolved through their real action names, so they stay
     * usable on ships that expose any one of them.
     */
    private boolean availFor(String id) {
        if (avail == null) return true;
        if (K_MINING.equals(id)) return avail.contains("v_set_mining_mode");
        if (K_SALVAGE.equals(id)) return avail.contains("v_set_salvage_mode");
        if (K_TURRET.equals(id)) return turretCount() > 0;
        if (contains(LIFE_IDS, id)) return anyAvail(LIFE_IDS);
        if (contains(COOL_IDS, id)) return anyAvail(COOL_IDS);
        return avail.contains(id);
    }

    private static boolean contains(String[] a, String s) {
        for (String x : a) if (x.equals(s)) return true;
        return false;
    }

    /** Build a slot button from the catalogue (an unknown / blank id becomes an empty slot). */
    private Btn makeBtn(String id) {
        if (id == null || id.isEmpty()) {
            Btn b = new Btn("", "空", "EMPTY", true);
            b.empty = true; b.available = false;
            return b;
        }
        String[] e = catalogEntry(id);
        if (e == null) {
            Btn b = new Btn(id, id, id.toUpperCase(Locale.US), true);
            b.available = availFor(id);
            return b;
        }
        Btn b = new Btn(e[0], e[1], e[2], true, false, false, "1".equals(e[4]));
        b.available = availFor(id);
        return b;
    }

    /** Rebuild every slot button from {@link #shipSlots} / {@link #playerSlots}. */
    private void rebuildSides() {
        for (int p = 0; p < PAGES; p++) { sideL.get(p).clear(); sideR.get(p).clear(); }
        all.clear();
        for (int p = 0; p < PAGES; p++) {
            for (int i = 0; i < SIDE_SLOTS; i++) {
                Btn b = makeBtn(shipSlots[p][i]);
                (i < 4 ? sideL : sideR).get(p).add(b);
                all.add(b);
            }
        }
        playerBtns.clear();
        for (int i = 0; i < PLAYER_SLOTS; i++) playerBtns.add(makeBtn(playerSlots[i]));
        all.add(atc); all.add(modeBtn);
        for (Btn b : turret) { all.add(b); b.solid = true; }
    }

    /** The button currently sitting in a slot (ship page slots use the page that is on screen). */
    private Btn slotBtn(int md, int idx) {
        if (md == MODE_PLAYER) return (idx >= 0 && idx < playerBtns.size()) ? playerBtns.get(idx) : null;
        if (idx < 0 || idx >= SIDE_SLOTS) return null;
        return idx < 4 ? sideL.get(page).get(idx) : sideR.get(page).get(idx - 4);
    }

    /** Slot index of a button id on the current screen, or -1 when it is not a slot button. */
    private int slotIndexOf(int md, String id) {
        if (id == null || id.isEmpty()) return -1;
        if (md == MODE_PLAYER) {
            for (int i = 0; i < playerBtns.size(); i++) if (playerBtns.get(i).id.equals(id)) return i;
            return -1;
        }
        for (int i = 0; i < SIDE_SLOTS; i++) {
            Btn b = slotBtn(md, i);
            if (b != null && b.id.equals(id)) return i;
        }
        return -1;
    }

    private boolean slotUsed(int md, String id) {
        if (md == MODE_PLAYER) {
            for (String s : playerSlots) if (s.equals(id)) return true;
            return false;
        }
        for (String[] page : shipSlots) for (String s : page) if (s.equals(id)) return true;
        return false;
    }

    private String shipSlotsCsv() {
        StringBuilder sb = new StringBuilder();
        for (int p = 0; p < PAGES; p++) for (int i = 0; i < SIDE_SLOTS; i++) {
            if (sb.length() > 0) sb.append(',');
            sb.append(shipSlots[p][i]);
        }
        return sb.toString();
    }

    private String playerSlotsCsv() {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < PLAYER_SLOTS; i++) {
            if (i > 0) sb.append(',');
            sb.append(playerSlots[i]);
        }
        return sb.toString();
    }

    /** Restore a saved slot assignment (blank / malformed input falls back to the defaults). */
    public void setSlots(String shipCsv, String playerCsv) {
        boolean migrated = false;
        if (shipCsv != null) {
            String[] parts = shipCsv.split(",", -1);
            if (parts.length == PAGES * SIDE_SLOTS) {
                for (int p = 0; p < PAGES; p++) for (int i = 0; i < SIDE_SLOTS; i++) shipSlots[p][i] = parts[p * SIDE_SLOTS + i].trim();
                // v12 → v13: the default work-mode slot becomes the mining / salvage switch and the
                // empty bottom-right slot of the power page becomes the self-destruct key
                if ("v_operator_mode_cycle_forward".equals(shipSlots[0][4])) { shipSlots[0][4] = K_MINING; migrated = true; }
                if (shipSlots[1][7] == null || shipSlots[1][7].isEmpty()) { shipSlots[1][7] = "v_self_destruct"; migrated = true; }
                // v16.2 → v16.3: the combined mining / salvage key is split into two keys. Turn any
                // saved __workmode into __mining and make room for __salvage next to it.
                for (int p = 0; p < PAGES; p++) {
                    for (int i = 0; i < SIDE_SLOTS; i++) {
                        if (!"__workmode".equals(shipSlots[p][i])) continue;
                        shipSlots[p][i] = K_MINING;
                        // the stock v16.2 right column: work / ADv HUD / lights / night vision
                        if (p == 0 && i == 4
                                && "v_flight_advanced_hud_toggle".equals(shipSlots[0][5])
                                && "v_lights".equals(shipSlots[0][6])
                                && "v_light_amplification_toggle".equals(shipSlots[0][7])) {
                            shipSlots[0][5] = K_SALVAGE;
                            shipSlots[0][6] = "v_flight_advanced_hud_toggle";
                            shipSlots[0][7] = "v_lights";
                        } else {
                            boolean placed = false;
                            // reuse the night-vision slot when it is still on this page
                            for (int j = SIDE_SLOTS - 1; j >= 0; j--) {
                                if ("v_light_amplification_toggle".equals(shipSlots[p][j])) { shipSlots[p][j] = K_SALVAGE; placed = true; break; }
                            }
                            if (!placed) for (int j = 0; j < SIDE_SLOTS; j++) {
                                if (shipSlots[p][j] == null || shipSlots[p][j].isEmpty()) { shipSlots[p][j] = K_SALVAGE; placed = true; break; }
                            }
                            if (!placed) shipSlots[p][(i + 1) % SIDE_SLOTS] = K_SALVAGE;
                        }
                        migrated = true;
                    }
                }
            }
        }
        if (playerCsv != null) {
            String[] parts = playerCsv.split(",", -1);
            if (parts.length == PLAYER_SLOTS) {
                for (int i = 0; i < PLAYER_SLOTS; i++) playerSlots[i] = parts[i].trim();
            } else if (parts.length == 4) {
                // v16.9.4 had a four-button player column; the v16.9.5 layout uses three bottom
                // buttons (手电 / 手机面板 / 物品栏) — start from those defaults and rewrite prefs
                for (int i = 0; i < PLAYER_SLOTS; i++) playerSlots[i] = DEFAULT_PLAYER_SLOTS[i];
                migrated = true;
            }
        }
        rebuildSides();
        layout();
        updateStates(snap);
        rebuildHits();
        invalidate();
        if (migrated && listener != null) listener.onSlotsChanged(shipSlotsCsv(), playerSlotsCsv());
    }

    /** Put {@code id} into a slot; if the button already sits somewhere else the two slots swap. */
    private void assignSlot(int md, int idx, String id) {
        if (md == MODE_PLAYER) {
            for (int i = 0; i < PLAYER_SLOTS; i++) {
                if (i != idx && playerSlots[i].equals(id)) { playerSlots[i] = playerSlots[idx]; break; }
            }
            playerSlots[idx] = id;
        } else {
            boolean swapped = false;
            for (int p = 0; p < PAGES && !swapped; p++) {
                for (int i = 0; i < SIDE_SLOTS; i++) {
                    if (p == page && i == idx) continue;
                    if (shipSlots[p][i].equals(id)) { shipSlots[p][i] = shipSlots[page][idx]; swapped = true; break; }
                }
            }
            shipSlots[page][idx] = id;
        }
        rebuildSides();
        layout();
        updateStates(snap);
        rebuildHits();
        invalidate();
        if (listener != null) listener.onSlotsChanged(shipSlotsCsv(), playerSlotsCsv());
        notify(Lang.f("已替换为「{0}」", Lang.t(labelOf(id))), true);
    }

    // ------------------------------------------------------------------ layout
    private static void set(float[] a, float x, float y, float w, float h) { a[0] = x; a[1] = y; a[2] = x + w; a[3] = y + h; }

    private void layout() {
        // ---- top band
        topH = 96f;
        // both corner boards carry two equally large lines (title + live reading), so they are wide
        // enough for the longest reading and never overlap the language button or the notification bar
        float statusW = 268f, linkW = 436f, sideW = 54f;
        set(statusR, M, M, statusW, topH);
        set(langR, statusR[2] + G, M, sideW, topH);
        // The notification bar keeps its original width: the "C" (theme colours) button is carved
        // out of the left end of the 游戏连接 board, mirroring the "L" button on the left side.
        float rightStart = W - M - linkW;
        set(notifR, langR[2] + G, M, rightStart - G - (langR[2] + G), topH);
        set(themeR, rightStart, M, sideW, topH);
        set(teleR, themeR[2] + G, M, linkW - sideW - G, topH);

        // ---- bottom row + page arrows (v7 size, big enough for a thumb)
        arrowH = 135f;
        rowH = arrowH;
        rowY = DH - M - rowH;
        arrowW = clamp((W - 2f * M) * 0.2f, 220f, 338f);
        set(prevR, M, DH - M - arrowH, arrowW, arrowH);
        set(nextR, W - M - arrowW, DH - M - arrowH, arrowW, arrowH);

        float innerL = M + arrowW + G, innerR = W - M - arrowW - G;
        float innerW = innerR - innerL;
        float side = clamp(innerW * 0.21f, 200f, 320f);
        float speedoW = innerW - 2f * side - 2f * G;
        set(atcR, innerL, rowY, side, rowH);
        set(speedoR, atcR[2] + G, rowY, speedoW, rowH);
        set(modeR, speedoR[2] + G, rowY, side, rowH);

        // ---- middle band
        midT = M + topH + G;
        midB = rowY - G;

        float midH = midB - midT;
        logoSize = clamp(Math.min(midH - 2f * 110f, Math.max(W * 0.19f, Math.min(midH * 0.26f, 320f))), 240f, 320f);
        float outer = logoSize + 52f;              // emblem + shield ring
        float infoMin = 260f;                      // keep both info panels wide enough for their rows
        float maxBw = (W - 2f * M - 4f * G - outer - 2f * infoMin) / 2f;
        bh = (midB - midT - 3f * G) / 4f;
        bw = Math.min(bh * 2.5f, maxBw);
        logoCx = W / 2f;
        logoCy = (midT + midB) / 2f;
        float half = outer / 2f;
        float logoL = logoCx - half, logoR = logoCx + half;
        float centerL = M + bw + G, centerR = W - M - bw - G;
        set(panelLR, centerL, midT, logoL - G - centerL, midB - midT);
        set(panelRR, logoR + G, midT, centerR - (logoR + G), midB - midT);
        set(aboveR, logoL, midT, logoR - logoL, logoCy - half - 8f - midT);
        set(belowR, logoL, logoCy + half + 8f, logoR - logoL, midB - (logoCy + half + 8f));

        // every page keeps its own rects so an outgoing page can still be drawn during a cross-fade
        for (int p = 0; p < PAGES; p++) {
            for (int i = 0; i < 4; i++) {
                float y = midT + i * (bh + G);
                if (i < sideL.get(p).size()) set(sideL.get(p).get(i).r, M, y, bw, bh);
                if (i < sideR.get(p).size()) set(sideR.get(p).get(i).r, W - M - bw, y, bw, bh);
            }
        }

        // ---- waiting screen: bigger emblem with a spectrum line underneath
        waitSize = clamp(midB - midT - 210f, 300f, 470f);
        waitCy = midT + waitSize * 0.5f + 10f;
        // preview button sits under the link-lost text (same centre line as the headline)
        float pbw = 340f, pbh = 88f;
        set(previewBtnR, (W - pbw) / 2f, DH * 0.47f + 172f, pbw, pbh);

        // ---- turret popup: exactly as many buttons as the ship exposes, next to the turret slot
        layoutTurret();

        // ---- player mode: three custom action keys occupy the bottom row's three centre cells,
        // on exactly the same grid as the ship's ATC / speed / master-mode boxes; the left/right
        // 8 emote buttons reuse the ship side-column geometry exactly (left 1-4, right 5-8).
        System.arraycopy(atcR, 0, playerBtnR[0], 0, 4);
        System.arraycopy(speedoR, 0, playerBtnR[1], 0, 4);
        System.arraycopy(modeR, 0, playerBtnR[2], 0, 4);
        System.arraycopy(playerBtnR[0], 0, waterR, 0, 4);
        System.arraycopy(playerBtnR[1], 0, healthR, 0, 4);
        System.arraycopy(playerBtnR[2], 0, hungerR, 0, 4);
        layoutVitals();

        // ---- game link panel
        float ow = Math.min(W - 80f, 1120f), oh = Math.min(DH - 70f, 760f);
        float ox = (W - ow) / 2f, oy = (DH - oh) / 2f;
        set(ovR, ox, oy, ow, oh);
        float cw = 160f, ch = 70f;
        set(ovCloseR, ox + ow - cw - 26f, oy + 22f, cw, ch);
        float fw = ow - 72f, fh = 118f, fy0 = oy + 172f;
        for (int i = 0; i < 3; i++) set(ovFieldR[i], ox + 36f, fy0 + i * (fh + 16f), fw, fh);
        set(ovApplyR, ox + 36f, ovFieldR[2][3] + 22f, fw, 104f);

        // ---- notification settings page
        set(setCloseR, W - M - 190f, M + 8f, 190f, 70f);

        // ---- language panel
        float lw = Math.min(W - 200f, 980f), lh = Math.min(DH - 170f, 560f);
        float lx = (W - lw) / 2f, ly = (DH - lh) / 2f;
        set(langPanelR, lx, ly, lw, lh);
        set(langCloseR, lx + lw - 176f - 26f, ly + 18f, 176f, 58f);
        set(langCheckR, langCloseR[0] - 14f - 236f, langCloseR[1], 236f, 58f);
        langBtnR.clear(); langBtnId.clear();
        int lcols = 4;
        float lbw = (lw - 72f - (lcols - 1) * G) / lcols, lbh = 74f;
        for (int i = 0; i < Lang.LANGS.length; i++) {
            int col = i % lcols, row = i / lcols;
            float x = lx + 36f + col * (lbw + G), y = ly + 132f + row * (lbh + G);
            langBtnR.add(new float[]{x, y, x + lbw, y + lbh});
            langBtnId.add(Lang.LANGS[i][0]);
        }

        // ---- theme colour panel: 6 × 3 brand tiles, 黑/白/灰 stacked on the right, follow toggle below
        float tw = Math.min(W - 120f, 1360f), th = Math.min(DH - 110f, 630f);
        float tx0 = (W - tw) / 2f, ty0 = (DH - th) / 2f;
        set(themePanelR, tx0, ty0, tw, th);
        set(themeCloseR, tx0 + tw - 176f - 26f, ty0 + 18f, 176f, 58f);
        themeBtnR.clear(); themeBtnKey.clear();
        int tcols = 6;
        float tinL = tx0 + 40f, tinR = tx0 + tw - 40f;
        // 6 grid columns + the 黑/白/灰 column, all seven the same width with the same gap
        float tbw = ((tinR - tinL) - (tcols) * G) / (float) (tcols + 1), tbh = 104f;
        float rightW = tbw;
        int shipCount = Math.min(Theme.SHIP_COUNT, Theme.count());
        for (int i = 0; i < shipCount; i++) {
            int col = i % tcols, row = i / tcols;
            float x = tinL + col * (tbw + G), y = ty0 + 116f + row * (tbh + G);
            themeBtnR.add(new float[]{x, y, x + tbw, y + tbh});
            themeBtnKey.add(Theme.keyAt(i));
        }
        // neutral themes (黑 / 白 / 灰): one vertical column on the right, aligned with the 3 grid rows
        for (int j = 0; j < Theme.count() - shipCount; j++) {
            int i = shipCount + j;
            float x = tinR - rightW, y = ty0 + 116f + j * (tbh + G);
            themeBtnR.add(new float[]{x, y, x + rightW, y + tbh});
            themeBtnKey.add(Theme.keyAt(i));
        }
        float fw2 = Math.min(tinR - tinL, 640f), fh2 = 94f;
        float fy2 = ty0 + 116f + 3 * (tbh + G) + 14f;
        set(themeFollowR, (W - fw2) / 2f, fy2, fw2, fh2);

        // ---- update prompt: centred modal, 是 / 否 at the bottom right
        float uw = Math.min(W - 240f, 880f), uh = Math.min(DH - 200f, 430f);
        float ux = (W - uw) / 2f, uy = (DH - uh) / 2f;
        set(updatePanelR, ux, uy, uw, uh);
        float ubw = 230f, ubh = 84f;
        set(updateYesR, ux + uw - 40f - ubw, uy + uh - 40f - ubh, ubw, ubh);
        set(updateNoR, updateYesR[0] - 20f - ubw, updateYesR[1], ubw, ubh);

        layoutEmotes();
        layoutCust();
        rebuildHits();
    }

    /**
     * Geometry of the expanded vitals board. It uses exactly the same frame as the button
     * customiser opened by long-pressing a side button, so it covers the emote grid only and never
     * the side buttons, the top band or the bottom row.
     */
    private void layoutVitals() {
        float l = M + bw + G, r = W - M - bw - G, t = midT, b = midB;
        vitalsPanelR[0] = l; vitalsPanelR[1] = t; vitalsPanelR[2] = r; vitalsPanelR[3] = b;
        float[] body = {l + 18f, t + 60f, r - 18f, b - 52f};
        System.arraycopy(body, 0, vitalsBodyR, 0, 4);
        float[] foot = {l + 18f, b - 46f, r - 18f, b - 10f};
        System.arraycopy(foot, 0, vitalsFootR, 0, 4);

        float bl = vitalsBodyR[0], bt = vitalsBodyR[1], br = vitalsBodyR[2], bb = vitalsBodyR[3];
        float bw = br - bl, bh = bb - bt;
        if (vitalsLayout == 0) {
            // layout 1: large heart card on the left, 2 × 4 grid on the right
            float lw = bw * 0.37f;
            putVitalRect("heart", bl, bt, bl + lw, bb);
            float gx = bl + lw + G, gw = br - gx;
            float cw = (gw - G) / 2f, ch = (bh - 3f * G) / 4f;
            String[] ids = {"oxygen", "bodytemp", "gravity", "pressure", "intox", "rad", "exttemp", "breath"};
            for (int i = 0; i < ids.length; i++) {
                int col = i % 2, row = i / 2;
                float x = gx + col * (cw + G), y = bt + row * (ch + G);
                putVitalRect(ids[i], x, y, x + cw, y + ch);
            }
        } else if (vitalsLayout == 1) {
            // layout 2: 3 × 3 equal grid (heart has its own compact trace)
            float cw = (bw - 2f * G) / 3f, ch = (bh - 2f * G) / 3f;
            String[] ids = {"heart", "oxygen", "bodytemp", "gravity", "pressure", "intox", "rad", "exttemp", "breath"};
            for (int i = 0; i < ids.length; i++) {
                int col = i % 3, row = i / 3;
                float x = bl + col * (cw + G), y = bt + row * (ch + G);
                putVitalRect(ids[i], x, y, x + cw, y + ch);
            }
        } else if (vitalsLayout == 2) {
            // layout 3: full-width heart strip on top, 4 × 2 grid below
            float hh = Math.min(122f, bh * 0.38f);
            putVitalRect("heart", bl, bt, br, bt + hh);
            float gy = bt + hh + G, gh = bb - gy;
            float cw = (bw - 3f * G) / 4f, ch = (gh - G) / 2f;
            String[] ids = {"oxygen", "bodytemp", "gravity", "pressure", "intox", "rad", "exttemp", "breath"};
            for (int i = 0; i < ids.length; i++) {
                int col = i % 4, row = i / 4;
                float x = bl + col * (cw + G), y = gy + row * (ch + G);
                putVitalRect(ids[i], x, y, x + cw, y + ch);
            }
        } else {
            // layout 4: three grouped columns (circulation · status · environment)
            float cw = (bw - 2f * G) / 3f;
            float x0 = bl, x1 = bl + cw + G, x2 = bl + 2f * (cw + G);
            float heartH = (bh - G) * 0.56f;
            putVitalRect("heart", x0, bt, x0 + cw, bt + heartH);
            putVitalRect("oxygen", x0, bt + heartH + G, x0 + cw, bb);
            float ch3 = (bh - 2f * G) / 3f;
            String[] c1 = {"bodytemp", "intox", "rad"};
            for (int i = 0; i < c1.length; i++) {
                float y = bt + i * (ch3 + G);
                putVitalRect(c1[i], x1, y, x1 + cw, y + ch3);
            }
            float ch4 = (bh - 3f * G) / 4f;
            String[] c2 = {"gravity", "pressure", "exttemp", "breath"};
            for (int i = 0; i < c2.length; i++) {
                float y = bt + i * (ch4 + G);
                putVitalRect(c2[i], x2, y, x2 + cw, y + ch4);
            }
        }
        // footer: the reset chip (shown whenever anything is not in its default place)
        float fy = vitalsFootR[1], fh = vitalsFootR[3] - vitalsFootR[1];
        vitalResetR[0] = vitalsFootR[2] - 168f; vitalResetR[1] = fy;
        vitalResetR[2] = vitalsFootR[2]; vitalResetR[3] = fy + fh;
    }

    /** Store the rectangle of board position {@code defaultId} (positions are named after the default indicators). */
    private void putVitalRect(String defaultId, float l, float t, float r, float b) {
        for (int i = 0; i < VITAL_INFO.length; i++) {
            if (VITAL_INFO[i][0].equals(defaultId)) {
                vitalTileR[i][0] = l; vitalTileR[i][1] = t; vitalTileR[i][2] = r; vitalTileR[i][3] = b;
                return;
            }
        }
    }

    private boolean vitalsDefault() {
        if (!V_THIRST.equals(vitalSlot[0]) || !V_HUNGER.equals(vitalSlot[1])) return false;
        for (int i = 0; i < boardSlot.length; i++) if (!VITAL_INFO[i][0].equals(boardSlot[i])) return false;
        return true;
    }

    // ---- locations: the nine board positions plus the two cards beside the health box
    private String locId(int loc) {
        return loc >= VITAL_INFO.length ? vitalSlot[loc - VITAL_INFO.length] : boardSlot[loc];
    }

    private void setLocId(int loc, String id) {
        if (loc >= VITAL_INFO.length) vitalSlot[loc - VITAL_INFO.length] = id;
        else boardSlot[loc] = id;
    }

    private float[] locRect(int loc) {
        if (loc == LOC_CARD0) return waterR;
        if (loc == LOC_CARD1) return hungerR;
        return vitalTileR[loc];
    }

    private static boolean inRect(float[] r, float x, float y, float pad) {
        return x >= r[0] - pad && x <= r[2] + pad && y >= r[1] - pad && y <= r[3] + pad;
    }

    /** Location under a point: a board tile (only while the board is open) or one of the two cards. */
    private int locAt(float x, float y) {
        if (vitalsOpen) {
            for (int i = 0; i < vitalTileR.length; i++) {
                float[] r = vitalTileR[i];
                if (r[2] > r[0] && inRect(r, x, y, 0f)) return i;
            }
        }
        if (inRect(waterR, x, y, 10f)) return LOC_CARD0;
        if (inRect(hungerR, x, y, 10f)) return LOC_CARD1;
        return -1;
    }

    /**
     * Swap the contents of two locations — board tile ↔ board tile, board tile ↔ side card and card ↔
     * card all work the same way, so every indicator always exists exactly once. Dragging "drug level"
     * onto the hunger card leaves hunger in the tile the drug level was taken from.
     */
    private void swapVitalLocs(int a, int b) {
        if (a < 0 || b < 0 || a == b) return;
        String ia = locId(a), ib = locId(b);
        if (ia.equals(ib)) return;
        setLocId(a, ib);
        setLocId(b, ia);
        layoutVitals();
        rebuildHits(); invalidate();
        if (listener != null) listener.onVitalSlotsChanged(getVitalSlotsCsv());
        notify(Lang.f("已互换「{0}」与「{1}」", Lang.t(labelOf(ia)), Lang.t(labelOf(ib))), true);
    }

    /**
     * How many remote turrets this ship offers. The enter actions only show up in the action list while
     * the pilot is in the driving seat — while a remote turret is being operated the list changes — so the
     * count seen there is remembered for as long as the ship stays the same.
     */
    /**
     * Remote turrets actually operable from the current seat, for ships whose generic action list
     * exposes all three v_enter_remote_turret_N slots even though the seat has fewer stations.
     * Returns -1 when the ship is not in this table (fall back to the action-list count).
     */
    private static int shipRemoteTurrets(String cls) {
        if (cls == null || cls.isEmpty()) return -1;
        String c = cls.toUpperCase(Locale.US);
        if (c.equals("ANVL_PALADIN") || c.startsWith("ANVL_PALADIN_")) return 1;   // co-pilot seat: single remote turret station
        if (c.equals("CRUS_STARLIFTER_C2") || c.startsWith("CRUS_STARLIFTER_C2_")) return 2; // co-pilot seat: two remote turret stations
        return -1;
    }

    private int turretCount() {
        int known = shipRemoteTurrets(snap == null ? null : snap.shipClass);
        if (known >= 0) {
            int n = Math.min(known, turretCap);
            turretSeen = n;
            return n;
        }
        if (avail == null) return turretSeen > 0 ? turretSeen : 1;   // unknown: assume the safe minimum
        int n = 0;
        for (int i = 1; i <= 3; i++) {
            if (!avail.contains("v_enter_remote_turret_" + i)) break;   // turrets are numbered 1..n
            n = i;
        }
        if (n > 0) turretSeen = n;
        if (turretSeen > turretCap) turretSeen = turretCap;
        // While operating a turret the game may hide the enter actions: keep the last count seen.
        return turretSeen;
    }

    /** Telemetry says the player is currently operating a turret (remote or manned). */
    private static boolean inRemoteTurret(Snapshot s) {
        if (s == null) return false;
        if (s.hasTurret) return true;
        if (!s.hasActor) return false;
        if (s.operatorMode != null && s.operatorMode.toUpperCase(Locale.US).contains("TURRET")) return true;
        if (s.crewRole != null && s.crewRole.toUpperCase(Locale.US).contains("GUNNER")) return true;
        String seat = s.seatName == null ? "" : s.seatName.toLowerCase(Locale.US);
        return seat.contains("turret");
    }

    /** In a turret either by telemetry or because the action list already switched to the turret seat. */
    private boolean likelyInTurret() {
        if (inTurret) return true;
        return avail != null && turretSeen > 0 && !avail.contains("v_enter_remote_turret_1")
                && now() - turretCmdAt < 8000;
    }

    /**
     * Engine action id of the game's "Exit Remote Turret" key binding (defaultProfile.xml →
     * turret_movement map, UI label @ui_CI_TurretRemoteExit). Measured against the live game while a
     * remote turret was being operated (Paladin co-pilot): TriggerGameAction answers UNKNOWN_ACTION for
     * this id — and for every other turret_* id (turret_remote_cycle_next, turret_recenter,
     * turret_gyromode, v_turret_remote_exit) — and ListTriggerableActions returns the very same 191
     * actions inside the turret as in the seat (no exit / leave action at all). It is therefore only a
     * candidate for the list check below: it is never fired unless the game itself lists it.
     */
    private static final String TURRET_EXIT_ENGINE = "turret_remote_exit";

    /** Shown when the player taps "退出炮塔" and the official API exposes no exit action to send. */
    private static final String TURRET_EXIT_TIP = "官方接口不支持退出炮塔，请在游戏内按 Y 退出";

    /** Actions that leave remote-turret control, in order of preference (only used when listed). */
    private static final String[] TURRET_EXIT_IDS = {
            TURRET_EXIT_ENGINE, "v_turret_remote_exit",
            "v_exit_remote_turret", "v_leave_remote_turret", "v_exit_turret", "v_leave_turret",
            "v_remote_turret_exit", "v_turret_exit", "v_exit_remote_control", "v_leave_remote_control",
    };

    /** Additional engine ids seen for the contextual "Exit Remote Turret" binding. */
    private static final String[] TURRET_EXIT_EXTRA = {
            "v_exit_remote_turret_mode", "v_leave_remote_turret_mode", "v_remote_turret_leave",
            "v_exit_turret_control", "v_leave_turret_control", "v_remote_turret_toggle",
            "v_toggle_remote_turret", "v_exit_remote_control_mode",
    };

    /** Actions that leave the SEAT. They must never be used to leave a remote turret. */
    private static final String[] SEAT_EXIT_IDS = {
            "v_emergency_exit", "v_eject", "v_exit_seat", "v_leave_seat",
    };

    /**
     * The action that ends remote-turret control — an action the game itself lists as triggerable,
     * or {@code null} when the official API exposes none. Nothing is ever guessed: a seat exit
     * (v_eject / v_emergency_exit) must never leave a remote turret (it drops the pilot out of the
     * seat) and an id the game does not list can only be answered UNKNOWN_ACTION ("未执行"), so when
     * no listed exit action exists the caller explains the in-game key instead of firing anything.
     */
    private String turretExitAction() {
        if (avail != null) {
            for (String id : TURRET_EXIT_IDS) if (avail.contains(id)) return id;
            for (String id : TURRET_EXIT_EXTRA) if (avail.contains(id)) return id;
            // any other exposed action that clearly ends turret control
            String best = null;
            for (String a : avail) {
                if (contains(SEAT_EXIT_IDS, a)) continue;
                String s = a.toLowerCase(Locale.US);
                if (!s.contains("turret") || s.contains("enter")) continue;
                if (s.contains("exit") || s.contains("leave") || s.contains("return")
                        || s.contains("back") || s.contains("stop")) {
                    if (best == null || a.length() < best.length()) best = a;
                }
            }
            if (best != null) return best;
        }
        return null;
    }

    /** Slot index of the 远程炮塔 button on the current page (-1 when it is not on this page). */
    private int turretSlot() { return slotIndexOf(MODE_SHIP, K_TURRET); }

    private void layoutTurret() {
        int idx = turretSlot();
        int n = turretCount();
        Btn slot = idx < 0 ? null : slotBtn(MODE_SHIP, idx);
        for (int i = 0; i < 3; i++) set(turretR[i], -999f, -999f, 0f, 0f);
        if (slot == null || n <= 0) return;
        float tw = 172f, th = 96f, tg = 10f;
        float tx = slot.r[0] - G - tw;
        float ty = slot.r[1] + (slot.r[3] - slot.r[1]) / 2f - (n * th + (n - 1) * tg) / 2f;
        for (int i = 0; i < n; i++) set(turretR[i], tx, ty + i * (th + tg), tw, th);
    }

    // ------------------------------------------------------------------ customiser
    private static String catCn(String id) {
        for (String[] c : CATS) if (c[0].equals(id)) return c[1];
        return id;
    }

    private static boolean inside(float[] r, float x, float y) {
        return r != null && x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];
    }

    /** Default catalogue arrangement: every position holds its own catalogue entry. */
    private void resetCatalogOrder() {
        catalogOrder.clear();
        for (String[] e : CATALOG) catalogOrder.add(e[0]);
    }

    /** Restore a saved catalogue arrangement; must be a full permutation of CATALOG, else defaults. */
    public void setCatalogOrder(String csv) {
        resetCatalogOrder();
        if (csv == null || csv.isEmpty()) { if (custOpen) layoutCust(); invalidate(); return; }
        String[] parts = csv.split(",", -1);
        if (parts.length != CATALOG.length) { if (custOpen) layoutCust(); invalidate(); return; }
        List<String> next = new ArrayList<>();
        Set<String> seen = new HashSet<>();
        for (String p : parts) {
            String id = p.trim();
            if (catalogEntry(id) == null || !seen.add(id)) { if (custOpen) layoutCust(); invalidate(); return; }
            next.add(id);
        }
        catalogOrder.clear();
        catalogOrder.addAll(next);
        if (custOpen) layoutCust();
        rebuildHits();
        invalidate();
    }

    /** CSV of the catalogue arrangement (index = fixed grid position, value = action id). */
    public String getCatalogOrderCsv() {
        StringBuilder sb = new StringBuilder();
        for (String id : catalogOrder) {
            if (sb.length() > 0) sb.append(',');
            sb.append(id);
        }
        return sb.toString();
    }

    /** Catalogue position currently holding {@code id}, or -1. */
    private int catalogPosOf(String id) {
        if (id == null) return -1;
        for (int i = 0; i < catalogOrder.size(); i++) if (catalogOrder.get(i).equals(id)) return i;
        return -1;
    }

    /** Action id sitting in a side slot on the shown layout ("" when the slot is empty). */
    private String slotGet(int md, int idx) {
        if (md == MODE_PLAYER) return idx >= 0 && idx < PLAYER_SLOTS ? playerSlots[idx] : "";
        if (idx < 0 || idx >= SIDE_SLOTS) return "";
        String v = shipSlots[page][idx];
        return v == null ? "" : v;
    }

    private void slotSet(int md, int idx, String id) {
        String v = id == null ? "" : id;
        if (md == MODE_PLAYER) { if (idx >= 0 && idx < PLAYER_SLOTS) playerSlots[idx] = v; return; }
        if (idx >= 0 && idx < SIDE_SLOTS) shipSlots[page][idx] = v;
    }

    /** Rebuild everything after a customiser swap and persist the new catalogue arrangement. */
    private void afterCustSwap(String moved, String displaced) {
        rebuildSides();
        layout();
        updateStates(snap);
        rebuildHits();
        invalidate();
        if (listener != null) listener.onCatalogOrderChanged(getCatalogOrderCsv());
        if (listener != null) listener.onSlotsChanged(shipSlotsCsv(), playerSlotsCsv());
        if (displaced != null && !displaced.isEmpty()) {
            notify(Lang.f("已互换「{0}」与「{1}」", Lang.t(labelOf(moved)), Lang.t(labelOf(displaced))), true);
        } else {
            notify(Lang.f("已替换为「{0}」", Lang.t(labelOf(moved))), true);
        }
    }

    /** Swap two menu tiles (same category): the two catalogue positions trade their actions. */
    private void swapCustTiles(int a, int b) {
        if (a < 0 || b < 0 || a == b || a >= catalogOrder.size() || b >= catalogOrder.size()) return;
        String ia = catalogOrder.get(a), ib = catalogOrder.get(b);
        if (ia.equals(ib)) return;
        catalogOrder.set(a, ib);
        catalogOrder.set(b, ia);
        afterCustSwap(ia, ib);
    }

    /**
     * Swap the menu tile at catalogue position {@code pos} with the side slot {@code slot}: the
     * slot receives the tile's action and the replaced side button appears at the tile's old menu
     * position (its own old menu position now holds the dragged action and disappears because
     * that action is in service). Dragging onto an empty slot simply moves the tile into service.
     */
    private void swapCustTileWithSlot(int pos, int slot) {
        if (pos < 0 || pos >= catalogOrder.size() || slot < 0) return;
        String tileId = catalogOrder.get(pos);
        if (tileId.isEmpty() || slotUsed(custMode, tileId)) return;
        String slotId = slotGet(custMode, slot);
        if (tileId.equals(slotId)) return;
        slotSet(custMode, slot, tileId);
        if (!slotId.isEmpty()) {
            int q = catalogPosOf(slotId);
            if (q >= 0 && q != pos) {
                catalogOrder.set(q, tileId);
                catalogOrder.set(pos, slotId);
            }
        }
        afterCustSwap(tileId, slotId);
    }

    /** Open the button customiser for the ship or the on-foot layout. */
    public void setCustomiser(boolean b, int md) {
        if (b == custOpen && (!b || md == custMode)) return;
        if (!b) { closeCust(); return; }
        custOpen = true;
        custMode = md;
        // the player customiser has no category tabs: it lists every on-foot action at once
        custCat = md == MODE_PLAYER ? "" : "flight";
        custScroll = 0f; custDrag = false; custDragId = null; custPendingId = null;
        custPendingPos = -1; custDragPos = -1; custHoverPos = -1; custHoverSlot = -1;
        custAt = now();
        turretOpen = false;
        layoutCust();
        rebuildHits();
        invalidate();
    }

    public boolean isCustomiserOpen() { return custOpen; }

    private void closeCust() {
        custOpen = false; custDrag = false; custDragId = null; custPendingId = null;
        custPendingPos = -1; custDragPos = -1; custHoverPos = -1; custHoverSlot = -1;
        handler.removeCallbacks(custLong);
        rebuildHits();
        invalidate();
    }

    private void layoutCust() {
        if (!custOpen) return;
        float l = M + bw + G, r = W - M - bw - G;
        set(custR, l, midT, r - l, midB - midT);
        set(custCloseR, custR[2] - 176f, custR[1] + 14f, 176f, 58f);

        custTabR.clear(); custTabIds.clear();
        float gy;
        if (custMode == MODE_PLAYER) {
            // on-foot customiser: no category tabs — the grid starts right under the title
            gy = custR[1] + 74f;
        } else {
            float x = custR[0] + 22f, y = custR[1] + 80f;
            float maxX = custR[2] - 22f;
            for (String[] cat : CATS) {
                float w = measure(cat[1], 20f, true, true) + 36f;
                if (x + w > maxX) { x = custR[0] + 22f; y += 54f; }
                custTabR.add(new float[]{x, y, x + w, y + 46f});
                custTabIds.add(cat[0]);
                x += w + 8f;
            }
            gy = y + 58f;
        }
        set(custGridR, custR[0] + 18f, gy, custR[2] - custR[0] - 36f, custR[3] - gy - 18f);

        custTiles.clear();
        int cols = 3;
        float gw = (custGridR[2] - custGridR[0] - (cols - 1) * G) / cols;
        float th = 86f;
        int ord = 0;
        for (int pos = 0; pos < CATALOG.length; pos++) {
            String[] e = CATALOG[pos];
            if (custMode == MODE_PLAYER) {
                if (!"player".equals(e[3])) continue;   // every on-foot action, no tabs
            } else if (!e[3].equals(custCat)) continue;  // grid positions stay pinned to their category tab
            String id = pos < catalogOrder.size() ? catalogOrder.get(pos) : e[0];
            if (slotUsed(custMode, id)) continue;    // in-service buttons are not shown in the menu
            String[] ce = catalogEntry(id);
            Btn bt = ce == null
                    ? new Btn(id, id, id, true)
                    : new Btn(ce[0], ce[1], ce[2], true, false, false, "1".equals(ce[4]));
            bt.available = availFor(id);
            bt.catPos = pos;
            int col = ord % cols, row = ord / cols;
            ord++;
            set(bt.r, custGridR[0] + col * (gw + G), custGridR[1] + row * (th + G), gw, th);
            custTiles.add(bt);
        }
        int rows = (ord + cols - 1) / cols;
        float contentH = rows * (th + G);
        custMaxScroll = Math.max(0f, contentH - (custGridR[3] - custGridR[1]));
        custScroll = clamp(custScroll, 0f, custMaxScroll);
    }

    private Btn custTileAt(float x, float y) {
        if (!inside(custGridR, x, y)) return null;
        float cy = y + custScroll;
        for (Btn b : custTiles) if (cy >= b.r[1] && cy <= b.r[3] && x >= b.r[0] && x <= b.r[2]) return b;
        return null;
    }

    /** Slot under a point on the current screen (-1 = none). */
    private int slotAt(int md, float x, float y) {
        if (md == MODE_PLAYER) {
            for (int i = 0; i < PLAYER_SLOTS; i++) if (inside(playerBtnR[i], x, y)) return i;
            return -1;
        }
        for (int i = 0; i < SIDE_SLOTS; i++) {
            Btn b = slotBtn(md, i);
            if (b != null && inside(b.r, x, y)) return i;
        }
        return -1;
    }

    /** Catalogue position of the menu tile under a point, ignoring the tile currently dragged. */
    private int hoverTilePos(float x, float y, int srcPos) {
        Btn t = custTileAt(x, y);
        return (t == null || t.catPos == srcPos) ? -1 : t.catPos;
    }

    private final Runnable custLong = new Runnable() {
        @Override public void run() {
            if (custDrag || custMoved || custPendingId == null || custPendingId.isEmpty()
                    || custPendingPos < 0) return;
            custDrag = true; custDragId = custPendingId; custDragPos = custPendingPos;
            custDragX = custDownX; custDragY = custDownY;
            custDragAt = now(); custHoverPos = -1; custHoverSlot = -1;
            haptic(28);
            invalidate();
        }
    };

    private boolean onCustTouch(MotionEvent ev, float px, float py) {
        switch (ev.getActionMasked()) {
            case MotionEvent.ACTION_DOWN: {
                pressedKey = null; lpFired = false;
                custDownX = px; custDownY = py; custLastY = py; custMoved = false;
                custPendingId = null; custPendingPos = -1;
                handler.removeCallbacks(custLong);
                if (inside(custCloseR, px, py)) { pressedKey = K_CUST_CLOSE; invalidate(); return true; }
                for (int i = 0; i < custTabR.size(); i++) {
                    if (inside(custTabR.get(i), px, py)) { pressedKey = "ctab:" + custTabIds.get(i); invalidate(); return true; }
                }
                Btn tile = custTileAt(px, py);
                if (tile != null && !tile.id.isEmpty()) {
                    custPendingId = tile.id; custPendingPos = tile.catPos;
                    handler.postDelayed(custLong, 380);
                }
                invalidate();
                return true;
            }
            case MotionEvent.ACTION_MOVE: {
                if (custDrag) {
                    custDragX = px; custDragY = py;
                    int hp = hoverTilePos(px, py, custDragPos);
                    int hs = hp >= 0 ? -1 : slotAt(custMode, px, py);
                    if (hp != custHoverPos || hs != custHoverSlot) {
                        custHoverPos = hp; custHoverSlot = hs;
                        if (hp >= 0 || hs >= 0) haptic(10);
                    }
                    invalidate();
                    return true;
                }
                float dy = py - custLastY;
                custLastY = py;
                if (!custMoved && Math.abs(py - custDownY) > 14f) {
                    custMoved = true;
                    handler.removeCallbacks(custLong);
                }
                if (custMoved) {
                    custScroll = clamp(custScroll - dy, 0f, custMaxScroll);
                    invalidate();
                }
                return true;
            }
            case MotionEvent.ACTION_UP: {
                handler.removeCallbacks(custLong);
                String k = pressedKey; pressedKey = null;
                if (custDrag) {
                    int srcPos = custDragPos;
                    custDrag = false; custDragId = null; custPendingId = null;
                    custPendingPos = -1; custDragPos = -1; custHoverPos = -1; custHoverSlot = -1;
                    int dp = hoverTilePos(px, py, srcPos);
                    int ds = dp >= 0 ? -1 : slotAt(custMode, px, py);
                    if (dp >= 0) swapCustTiles(srcPos, dp);
                    else if (ds >= 0) swapCustTileWithSlot(srcPos, ds);
                    else invalidate();
                    return true;
                }
                custPendingId = null; custPendingPos = -1;
                if (K_CUST_CLOSE.equals(k)) { haptic(12); closeCust(); return true; }
                if (k != null && k.startsWith("ctab:")) {
                    haptic(12);
                    custCat = k.substring(5);
                    custScroll = 0f;
                    layoutCust();
                    invalidate();
                    return true;
                }
                invalidate();
                return true;
            }
            case MotionEvent.ACTION_CANCEL: {
                handler.removeCallbacks(custLong);
                custDrag = false; custDragId = null; custPendingId = null;
                custPendingPos = -1; custDragPos = -1; custHoverPos = -1; custHoverSlot = -1;
                pressedKey = null;
                invalidate();
                return true;
            }
            default:
                return true;
        }
    }

    private void drawCust(Canvas c, long t) {
        float a = clamp01((t - custAt) / (float) XFADE_MS);
        boolean l = layer(c, a);
        rr(c, custR[0], custR[1], custR[2], custR[3], 18f, C.al(C.BG, 248));
        rrS(c, custR[0], custR[1], custR[2], custR[3], 18f, C.al(C.LINE2, 210), 1.8f);
        brackets(c, custR[0] + 12f, custR[1] + 12f, custR[2] - 12f, custR[3] - 12f, 20f, C.al(C.MINT, 160), 1.6f);
        line(c, custR[0] + 26f, custR[1] + 1.2f, custR[0] + 86f, custR[1] + 1.2f, C.al(C.MINT, 225), 3f);
        textC(c, "自定义按钮", custR[0] + 24f, custR[1] + 50f, 30f, C.CREAM, Paint.Align.LEFT, true);
        String custHint = custMode == MODE_PLAYER
                ? "长按按钮拖到下方按钮上即可互换 · 上下滑动浏览"
                : "长按按钮拖到同类按钮或左右两侧按钮上即可互换 · 上下滑动浏览";
        float custTitleW = measure("自定义按钮", 30f, true, true);
        float hintMaxW = custCloseR[0] - 16f - (custR[0] + 24f + custTitleW + 18f);
        textMShrink(c, custHint, custR[0] + 24f + custTitleW + 18f, custR[1] + 46f, 13f, 9f,
                C.al(C.DIM, 230), Paint.Align.LEFT, false, Math.max(80f, hintMaxW));
        drawCloseBtn(c, custCloseR, K_CUST_CLOSE, "完成");

        for (int i = 0; i < custTabR.size(); i++) {
            float[] r = custTabR.get(i);
            String id = custTabIds.get(i);
            boolean on = id.equals(custCat);
            boolean pr = ("ctab:" + id).equals(pressedKey);
            bevel(c, r[0], r[1], r[2], r[3], 10f, on ? C.al(C.MINT, 70) : (pr ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 235)),
                    on ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 205), on ? 2.2f : 1.4f);
            textC(c, catCn(id), (r[0] + r[2]) / 2f, r[1] + 31f, 20f, on ? C.CREAM : C.al(C.DIM, 235),
                    Paint.Align.CENTER, true);
        }

        c.save();
        c.clipRect(custGridR[0], custGridR[1], custGridR[2], custGridR[3]);
        for (Btn b : custTiles) {
            float y0 = b.r[1] - custScroll;
            float h = b.r[3] - b.r[1];
            if (y0 + h < custGridR[1] || y0 > custGridR[3]) continue;
            boolean lifted = custDrag && custDragPos >= 0 && b.catPos == custDragPos;
            boolean hover = custDrag && custHoverPos >= 0 && b.catPos == custHoverPos;
            drawCustTile(c, b, y0, lifted, hover);
        }
        c.restore();

        if (custMaxScroll > 1f) {
            float gh = custGridR[3] - custGridR[1];
            float bh = Math.max(40f, gh * gh / (gh + custMaxScroll));
            float by = custGridR[1] + (gh - bh) * (custScroll / custMaxScroll);
            rr(c, custGridR[2] + 4f, by, custGridR[2] + 9f, by + bh, 2.5f, C.al(C.MINT, 190));
        }

        // floating ghost of the held tile — same look as the vitals board: no wobble, flat frame,
        // riding above the finger so the outlined drop target underneath stays readable
        if (custDrag && custDragId != null) {
            String lab = labelOf(custDragId);
            float gw = 220f, gh = 82f;
            float x = clamp(custDragX - gw / 2f, 0f, W - gw);
            float y = clamp(custDragY - gh - 34f, 0f, DH - gh);
            bevel(c, x, y, x + gw, y + gh, 16f,
                    C.al(C.lighten(C.MINT, 0.12f), 120), C.lighten(C.MINT, 0.4f), 3f);
            float ls = squeeze(Lang.t(lab), fitSize(lab, 28f, 17f, true, true, gw - 24f), true, true, gw - 24f);
            textC(c, lab, x + gw / 2f, y + gh * 0.62f, ls, C.lighten(C.CREAM, 0.35f),
                    Paint.Align.CENTER, true);
        }
        if (l) c.restore();
    }

    private void drawCustTile(Canvas c, Btn b, float y0, boolean lifted, boolean hover) {
        float l = b.r[0], r = b.r[2], tp = y0, bt = y0 + (b.r[3] - b.r[1]);
        float cut = Math.min(18f, Math.min(r - l, bt - tp) * 0.12f);
        int fill, stroke;
        float sw;
        if (lifted) {
            fill = C.al(C.PANEL, 140); stroke = C.al(C.MINT, 130); sw = 1.6f;
        } else if (b.available) {
            fill = C.al(C.lighten(C.PANEL2, 0.06f), 236); stroke = C.al(C.LINE2, 232); sw = 1.8f;
        } else {
            fill = C.al(C.PANEL, 160); stroke = C.al(C.LINE, 190); sw = 1.4f;
        }
        bevel(c, l, tp, r, bt, cut, fill, stroke, sw);
        int accent = b.available ? C.MINT : C.DIM;
        line(c, l + cut + 6f, tp + 1.3f, l + cut + 34f, tp + 1.3f,
                C.al(accent, lifted ? 110 : 235), 2.8f);
        line(c, l + cut + 6f, tp + 8f, l + cut + 24f, tp + 8f, C.al(stroke, 150), 1.5f);
        line(c, r - cut - 6f, bt - 8f, r - cut - 24f, bt - 8f, C.al(stroke, 150), 1.5f);
        int tcol = lifted ? C.al(C.CREAM, 135) : (b.available ? C.CREAM : C.DIM2);
        int ecol = lifted ? C.al(C.DIM, 120) : C.al(C.DIM, 205);
        textCShrink(c, b.cn, (l + r) / 2f, tp + (bt - tp) * 0.46f, 22f, 15f, tcol,
                Paint.Align.CENTER, true, (r - l) - 26f);
        textMShrink(c, Lang.tEn(b.en), (l + r) / 2f, bt - 12f, 11.5f, 8.5f, ecol,
                Paint.Align.CENTER, false, (r - l) - 22f);
        if (hover) dropFrame(c, l, tp, r, bt, cut);
    }

    /** Emote side-column geometry is exactly the ship side-column geometry. */
    private void layoutEmotes() {
        for (int i = 0; i < emoteBtns.size(); i++) {
            if (i < 4) set(emoteBtns.get(i).r, M, midT + i * (bh + G), bw, bh);
            else set(emoteBtns.get(i).r, W - M - bw, midT + (i - 4) * (bh + G), bw, bh);
        }
    }

    /** Emotes shown on the current player page: page 0 = favourites (in favourites order), then the rest. */
    private void rebuildEmotes() {
        emoteBtns.clear();
        if (ppage > playerPages() - 1) ppage = Math.max(0, playerPages() - 1);
        List<String> pageIds = playerPageIds(ppage);
        for (String id : pageIds) {
            String cn = id;
            for (String[] e : EMOTES) if (e[0].equals(id)) { cn = e[1]; break; }
            Btn b = new Btn(id, cn, id.replace("emote_", "").toUpperCase(Locale.US), true);
            b.available = avail == null || avail.contains(id);
            emoteBtns.add(b);
        }
        layoutEmotes();
    }

    private List<String> playerPageIds(int p) {
        List<String> out = new ArrayList<>();
        if (p == 0) {
            // favourites first (their saved order sets slots 1..k), then other emotes fill the page
            for (String id : favorites) if (out.size() < EMOTE_PER) out.add(id);
            for (String id : emoteOrder) {
                if (out.size() >= EMOTE_PER) break;
                if (!favorites.contains(id)) out.add(id);
            }
        } else {
            int skip = Math.max(0, EMOTE_PER - favorites.size()) + (p - 1) * EMOTE_PER;
            int seen = 0;
            for (String id : emoteOrder) {
                if (favorites.contains(id)) continue;
                if (seen >= skip) {
                    out.add(id);
                    if (out.size() >= EMOTE_PER) break;
                }
                seen++;
            }
        }
        return out;
    }

    private int playerPages() {
        int rest = 0;
        for (String[] e : EMOTES) if (!favorites.contains(e[0])) rest++;
        int used = Math.max(0, EMOTE_PER - favorites.size());
        return 1 + (int) Math.ceil(Math.max(0, rest - used) / (double) EMOTE_PER);
    }

    /** Emote button under a point (-1 = none). */
    private int emoteIndexAt(float x, float y) {
        for (int i = 0; i < emoteBtns.size(); i++) {
            Btn b = emoteBtns.get(i);
            if (x >= b.r[0] && x <= b.r[2] && y >= b.r[1] && y <= b.r[3]) return i;
        }
        return -1;
    }

    /**
     * Swap two emotes shown on the same page. Two favourites trade places on the favourites page,
     * two normal emotes trade places in the saved emote order; a favourite swapped with a normal
     * emote on page 0 exchanges both slots (the favourite star follows its emote).
     */
    private void swapEmoteSlots(int a, int b) {
        if (a < 0 || b < 0 || a == b || a >= emoteBtns.size() || b >= emoteBtns.size()) return;
        String ia = emoteBtns.get(a).id, ib = emoteBtns.get(b).id;
        if (ia.equals(ib)) return;
        boolean fa = favorites.contains(ia), fb = favorites.contains(ib);
        boolean favChanged = false, orderChanged = false;
        if (fa && fb) {
            int fi = favorites.indexOf(ia), fj = favorites.indexOf(ib);
            if (fi >= 0 && fj >= 0) { favorites.set(fi, ib); favorites.set(fj, ia); favChanged = true; }
        } else {
            int pi = emoteOrder.indexOf(ia), pj = emoteOrder.indexOf(ib);
            if (pi >= 0 && pj >= 0) {
                emoteOrder.set(pi, ib); emoteOrder.set(pj, ia); orderChanged = true;
            }
            if (fa != fb) {
                String favId = fa ? ia : ib, nonId = fa ? ib : ia;
                int fi = favorites.indexOf(favId);
                if (fi >= 0) { favorites.set(fi, nonId); favChanged = true; }
            }
        }
        rebuildEmotes();
        rebuildHits();
        invalidate();
        if (favChanged && listener != null) listener.onFavoritesChanged(getFavorites());
        if (orderChanged && listener != null) listener.onEmoteOrderChanged(getEmoteOrderCsv());
        notify(Lang.f("已互换「{0}」与「{1}」", Lang.t(labelOf(ia)), Lang.t(labelOf(ib))), true);
    }

    private void rebuildHits() {
        hits.clear();
        topHits.clear();

        if (updateOpen) {
            hits.add(new Hit(K_UPDATE_YES, updateYesR[0], updateYesR[1], updateYesR[2], updateYesR[3]));
            hits.add(new Hit(K_UPDATE_NO, updateNoR[0], updateNoR[1], updateNoR[2], updateNoR[3]));
            return;
        }
        if (overlay) {
            hits.add(new Hit(K_CLOSE, ovCloseR[0], ovCloseR[1], ovCloseR[2], ovCloseR[3]));
            for (int i = 0; i < LINK_FIELDS.length; i++) {
                float[] r = ovFieldR[i];
                hits.add(new Hit("field:" + LINK_FIELDS[i], r[0], r[1], r[2], r[3]));
            }
            hits.add(new Hit(K_APPLY, ovApplyR[0], ovApplyR[1], ovApplyR[2], ovApplyR[3]));
            return;
        }
        if (notifSettings) {
            hits.add(new Hit(K_SET_CLOSE, setCloseR[0], setCloseR[1], setCloseR[2], setCloseR[3]));
            for (int i = 0; i < Notif.TYPES.length; i++) {
                float[] r = settingRowRect(i);
                hits.add(new Hit("ntog:" + Notif.TYPES[i].id, r[0], r[1], r[2], r[3]));
            }
            return;
        }
        if (langOpen) {
            hits.add(new Hit(K_LANG_CLOSE, langCloseR[0], langCloseR[1], langCloseR[2], langCloseR[3]));
            hits.add(new Hit(K_CHECK_UPDATE, langCheckR[0], langCheckR[1], langCheckR[2], langCheckR[3]));
            for (int i = 0; i < langBtnR.size(); i++) {
                float[] r = langBtnR.get(i);
                hits.add(new Hit("lang:" + langBtnId.get(i), r[0], r[1], r[2], r[3]));
            }
            return;
        }
        if (themeOpen) {
            hits.add(new Hit(K_THEME_CLOSE, themeCloseR[0], themeCloseR[1], themeCloseR[2], themeCloseR[3]));
            for (int i = 0; i < themeBtnR.size(); i++) {
                float[] r = themeBtnR.get(i);
                hits.add(new Hit("theme:" + themeBtnKey.get(i), r[0], r[1], r[2], r[3]));
            }
            hits.add(new Hit(K_THEME_FOLLOW, themeFollowR[0], themeFollowR[1], themeFollowR[2], themeFollowR[3]));
            return;
        }
        if (custOpen) return;      // the customiser handles its own touches (see onCustTouch)

        hits.add(new Hit(K_SETTINGS, statusR[0], statusR[1], statusR[2], statusR[3]));
        hits.add(new Hit(K_LANG, langR[0], langR[1], langR[2], langR[3]));
        hits.add(new Hit(K_THEME, themeR[0], themeR[1], themeR[2], themeR[3]));
        hits.add(new Hit(K_LINK, teleR[0], teleR[1], teleR[2], teleR[3]));
        hits.add(new Hit(K_NOTIF, notifR[0], notifR[1], notifR[2], notifR[3]));
        if (notifExpand && !notifs.isEmpty()) {
            // the whole expanded stack toggles back; the red cross on a card deletes just that item.
            // These live in topHits so they win over the page buttons underneath the stack.
            float[] lr = notifListRect();
            topHits.add(new Hit(K_NOTIF, lr[0], lr[1], lr[2], lr[3]));
            int shown = notifShown();
            for (int d = 0; d < shown; d++) {
                float[] r = notifCardRect(d);
                topHits.add(new Hit("ndel:" + notifIndex(d), r[2] - 96f, r[1], r[2], r[3]));
            }
        }

        int mode = shownMode;
        if (mode == MODE_WAIT) {
            // link-lost screen offers 预览模式; 等待中 (live, not in a seat) does not
            boolean liveNow = snap != null && "live".equals(snap.bridgeStatus);
            if (!liveNow && !preview) {
                hits.add(new Hit(K_PREVIEW, previewBtnR[0], previewBtnR[1], previewBtnR[2], previewBtnR[3]));
            }
            return;
        }

        hits.add(new Hit(K_PREV, prevR[0], prevR[1], prevR[2], prevR[3]));
        hits.add(new Hit(K_NEXT, nextR[0], nextR[1], nextR[2], nextR[3]));

        if (mode == MODE_PLAYER) {
            for (Btn b : emoteBtns) hits.add(new Hit("emote:" + b.id, b.r[0], b.r[1], b.r[2], b.r[3]));
            for (int i = 0; i < playerBtns.size(); i++) {
                Btn b = playerBtns.get(i);
                if (b.empty) continue;
                float[] r = playerBtnR[i];
                hits.add(new Hit(b.id, r[0], r[1], r[2], r[3]));
            }
            return;
        }

        for (Btn b : sideL.get(page)) if (!b.empty) hits.add(new Hit(b.id, b.r[0], b.r[1], b.r[2], b.r[3]));
        for (Btn b : sideR.get(page)) if (!b.empty) hits.add(new Hit(b.id, b.r[0], b.r[1], b.r[2], b.r[3]));
        hits.add(new Hit(K_MODE, modeR[0], modeR[1], modeR[2], modeR[3]));
        // the start button is drawn whenever main power is off, even before a power block arrives:
        // it must stay tappable in that state too
        if (snap != null && !snap.powerOn()) {
            hits.add(new Hit(K_START, speedoR[0], speedoR[1], speedoR[2], speedoR[3]));
        }
        hits.add(new Hit(atc.id, atcR[0], atcR[1], atcR[2], atcR[3]));
        if (turretOpen) {
            for (int i = 0; i < turretCount(); i++) {
                hits.add(new Hit(turret[i].id, turretR[i][0], turretR[i][1], turretR[i][2], turretR[i][3]));
            }
        }
    }

    // ---- notification stack: collapsed = the newest card fills the bar and covers the older ones,
    //      expanded = every card listed under the bar (newest first)

    private int notifShown() { return Math.min(NOTIF_MAX_SHOWN, notifs.size()); }
    private int notifIndex(int d) { return notifs.size() - 1 - d; }
    private float notifCardH() { return notifR[3] - notifR[1]; }

    /** Rect of display slot {@code d} (0 = newest) in the expanded stack. */
    private float[] notifCardRect(int d) {
        float l = notifR[0], tp = notifR[1] + d * (notifCardH() + G);
        return new float[]{l, tp, notifR[2], tp + notifCardH()};
    }

    /** Backdrop rect behind the expanded stack. */
    private float[] notifListRect() {
        float[] last = notifCardRect(Math.max(0, notifShown() - 1));
        return new float[]{notifR[0] - 10f, notifR[1] - 10f, notifR[2] + 10f, last[3] + 10f};
    }

    private float notifExpandAnim(long t) {
        float k = clamp01((t - notifAnimAt) / 220f);
        float e = k * k * (3f - 2f * k);
        return notifExpand ? e : 1f - e;
    }

    private float[] settingRowRect(int i) {
        int cols = 3;
        int col = i % cols, row = i / cols;
        float w = (W - 2f * M - 40f - 2f * G) / cols;
        float x = M + 20f + col * (w + G);
        float y = M + 100f + row * 72f;
        return new float[]{x, y, x + w, y + 64f};
    }

    @Override
    protected void onSizeChanged(int w, int h, int oldw, int oldh) {
        super.onSizeChanged(w, h, oldw, oldh);
        if (w <= 0 || h <= 0) return;
        // Fit the 900-high design to the screen height; when that would leave less than MIN_W of
        // virtual width (tablets 4:3 / 16:10, unfolded foldables) fit the width instead and let the
        // canvas grow taller (DH) so every column keeps its readable size.
        float s = h / BASE_H;
        float wv = w / s;
        if (wv < MIN_W) { s = w / MIN_W; wv = MIN_W; }
        scale = Math.max(0.05f, s);
        W = Math.max(900f, wv);
        DH = Math.max(BASE_H, h / scale);
        bgShaderW = -1f;
        layout();
    }

    private void updateBgShader() {
        if (bgShader != null && Math.abs(bgShaderW - W) < 1f) return;
        bgShaderW = W;
        bgShader = new RadialGradient(W * 0.5f, DH * 0.42f, W * 0.66f,
                new int[]{C.al(C.PANEL2, 62), C.al(C.PANEL, 105), C.BG},
                new float[]{0f, 0.45f, 1f}, Shader.TileMode.CLAMP);
    }

    // ---- theme cross-fade: the whole palette glides from one brand to the next
    private static int[] grabPalette() {
        return new int[]{C.BG, C.PANEL, C.PANEL2, C.LINE, C.LINE2, C.MINT, C.CREAM, C.DIM, C.DIM2,
                C.SKY, C.BLUE, C.VIOLET, C.PINK, C.AMBER, C.ORANGE, C.RED, C.LIME, C.YELLOW, C.HOT};
    }

    private static void putPalette(int[] p) {
        C.BG = p[0]; C.PANEL = p[1]; C.PANEL2 = p[2]; C.LINE = p[3]; C.LINE2 = p[4];
        C.MINT = p[5]; C.CREAM = p[6]; C.DIM = p[7]; C.DIM2 = p[8];
        C.SKY = p[9]; C.BLUE = p[10]; C.VIOLET = p[11]; C.PINK = p[12]; C.AMBER = p[13];
        C.ORANGE = p[14]; C.RED = p[15]; C.LIME = p[16]; C.YELLOW = p[17]; C.HOT = p[18];
    }

    private void applyTheme(String maker, String cls, boolean player) {
        // manual choice wins over the lookups; otherwise follow the vehicle (or the on-foot palette)
        String key = !followGameTheme ? themeChoice : (player ? "PLAYER" : Theme.detect(maker, cls));
        if (key.equals(Theme.current)) return;     // same brand: never stomp a running cross-fade
        // The very first theme of a session — and any change while the entry animation is still on
        // screen — is applied instantly: the app must open straight into the chosen / ship's colours
        // instead of fading in from the default blue.
        boolean instant = !themeSeeded || introElapsed() < SPLASH_MS + REVEAL_MS;
        themeSeeded = true;
        int[] from = grabPalette();
        if ("PLAYER".equals(key)) Theme.applyPlayer(); else Theme.applyKey(key);
        if (instant) {
            putPalette(grabPalette());
            palFrom = null; palTo = null;
            bgShaderW = -1f; haloShader = null;
            fillPanels(snap);          // panel row colours are cached values — refresh them for the new palette
            return;
        }
        palFrom = from;
        palTo = grabPalette();
        palStart = now();
    }

    private void tickPalette(long t) {
        if (palFrom == null) return;
        float k = clamp01((t - palStart) / 700f);
        if (k >= 1f) {
            putPalette(palTo);
            palFrom = null; palTo = null;
            bgShaderW = -1f; haloShader = null;
            fillPanels(snap);
            return;
        }
        float e = k * k * (3f - 2f * k);
        int[] cur = new int[19];
        for (int i = 0; i < 19; i++) cur[i] = C.mix(palFrom[i], palTo[i], e);
        putPalette(cur);
        bgShaderW = -1f;
        haloShader = null;
        fillPanels(snap);              // keep cached panel row colours in step with the cross-fade
    }

    // ------------------------------------------------------------- primitives
    // Every string is authored in Simplified Chinese and translated on the fly by Lang, so switching
    // the language only needs a redraw — no string tables scattered through the drawing code.
    private void text(Canvas c, String s, float x, float y, float size, int color, Paint.Align align, Typeface tf) {
        if (s == null) s = "";
        s = Lang.t(s);
        Paint p = tp;
        p.reset(); p.setAntiAlias(true); p.setColor(color); p.setTextSize(size); p.setTypeface(tf); p.setTextAlign(align);
        c.drawText(s, x, y, p);
    }
    private void textM(Canvas c, String s, float x, float y, float size, int color, Paint.Align align, boolean bold) {
        text(c, s, x, y, size, color, align, bold ? monoBold : mono);
    }
    private void textC(Canvas c, String s, float x, float y, float size, int color, Paint.Align align, boolean bold) {
        text(c, s, x, y, size, color, align, bold ? condBold : mono);
    }
    private float measureRaw(String s, float size, boolean bold, boolean cond) {
        Paint p = tp;
        p.reset(); p.setAntiAlias(true); p.setTextSize(size); p.setTypeface(cond ? (bold ? condBold : mono) : (bold ? monoBold : mono));
        return p.measureText(s == null ? "" : s);
    }
    private float measure(String s, float size, boolean bold, boolean cond) {
        return measureRaw(Lang.t(s), size, bold, cond);
    }
    /** Hard floor for font shrinking; below this text stops being readable. */
    private static final float MIN_FONT = 6.5f;
    /**
     * Shrink the font so the text fits maxW. {@code minSize} is only the preferred floor: if the
     * string still does not fit (narrow tablet / foldable panels, long translations) it keeps
     * shrinking down to {@link #MIN_FONT} so the full text is shown instead of "…"-truncated.
     */
    private float fitSize(String s, float size, float minSize, boolean bold, boolean cond, float maxW) {
        String tr = Lang.t(s);
        float sz = size, w = measureRaw(tr, sz, bold, cond);
        float floor = Math.min(minSize, MIN_FONT);
        for (int i = 0; i < 12 && w > maxW && sz > floor && w > 0f; i++) {
            sz = Math.max(floor, sz * maxW / w * 0.985f);
            w = measureRaw(tr, sz, bold, cond);
        }
        return sz;
    }
    /** Final emergency scale when even MIN_FONT is slightly too wide (never falls back to "…"). */
    private float squeeze(String tr, float sz, boolean bold, boolean cond, float maxW) {
        float w = measureRaw(tr, sz, bold, cond);
        if (w > maxW && w > 0f) sz = Math.max(5f, sz * maxW / w * 0.985f);
        return sz;
    }
    private void textMShrink(Canvas c, String s, float x, float y, float size, float minSize, int color, Paint.Align align, boolean bold, float maxW) {
        String tr = Lang.t(s);
        float sz = squeeze(tr, fitSize(tr, size, minSize, bold, false, maxW), bold, false, maxW);
        textM(c, tr, x, y, sz, color, align, bold);
    }
    private void textCShrink(Canvas c, String s, float x, float y, float size, float minSize, int color, Paint.Align align, boolean bold, float maxW) {
        String tr = Lang.t(s);
        float sz = squeeze(tr, fitSize(tr, size, minSize, bold, true, maxW), bold, true, maxW);
        textC(c, tr, x, y, sz, color, align, bold);
    }
    private void rr(Canvas c, float l, float t, float r, float b, float rad, int color) {
        fp.reset(); fp.setAntiAlias(true); fp.setStyle(Paint.Style.FILL); fp.setColor(color);
        rect.set(l, t, r, b); c.drawRoundRect(rect, rad, rad, fp);
    }
    private void rrS(Canvas c, float l, float t, float r, float b, float rad, int color, float sw) {
        sp.reset(); sp.setAntiAlias(true); sp.setStyle(Paint.Style.STROKE); sp.setColor(color); sp.setStrokeWidth(sw);
        rect.set(l, t, r, b); c.drawRoundRect(rect, rad, rad, sp);
    }
    private void line(Canvas c, float x1, float y1, float x2, float y2, int color, float sw) {
        sp.reset(); sp.setAntiAlias(true); sp.setStyle(Paint.Style.STROKE); sp.setColor(color); sp.setStrokeWidth(sw);
        sp.setStrokeCap(Paint.Cap.BUTT);
        c.drawLine(x1, y1, x2, y2, sp);
    }
    private void dot(Canvas c, float cx, float cy, float r, int color) {
        fp.reset(); fp.setAntiAlias(true); fp.setStyle(Paint.Style.FILL); fp.setColor(color);
        c.drawCircle(cx, cy, r, fp);
    }
    private void ring(Canvas c, float cx, float cy, float r, int color, float sw) {
        sp.reset(); sp.setAntiAlias(true); sp.setStyle(Paint.Style.STROKE); sp.setColor(color); sp.setStrokeWidth(sw);
        c.drawCircle(cx, cy, r, sp);
    }
    private void arc(Canvas c, float cx, float cy, float r, float startDeg, float sweepDeg, int color, float sw) {
        sp.reset(); sp.setAntiAlias(true); sp.setStyle(Paint.Style.STROKE); sp.setColor(color); sp.setStrokeWidth(sw);
        sp.setStrokeCap(Paint.Cap.BUTT);
        rect.set(cx - r, cy - r, cx + r, cy + r);
        c.drawArc(rect, startDeg, sweepDeg, false, sp);
    }
    private void chevrons(Canvas c, float cx, float cy, int dir, int count, float size, int color, float sw) {
        sp.reset(); sp.setAntiAlias(true); sp.setStyle(Paint.Style.STROKE); sp.setColor(color); sp.setStrokeWidth(sw);
        sp.setStrokeCap(Paint.Cap.ROUND); sp.setStrokeJoin(Paint.Join.ROUND);
        float gap = size * 1.28f;
        float span = (count - 1) * gap + size;
        float tip0 = dir < 0 ? cx - span / 2f : cx + span / 2f;
        for (int k = 0; k < count; k++) {
            float tip = tip0 - dir * (k * gap);
            Path p = path; p.reset();
            if (dir < 0) { p.moveTo(tip + size, cy - size); p.lineTo(tip, cy); p.lineTo(tip + size, cy + size); }
            else { p.moveTo(tip - size, cy - size); p.lineTo(tip, cy); p.lineTo(tip - size, cy + size); }
            c.drawPath(p, sp);
        }
    }
    private void bevelPath(float l, float t, float r, float b, float cut) {
        Path p = path; p.reset();
        p.moveTo(l + cut, t); p.lineTo(r - cut * 0.45f, t); p.lineTo(r, t + cut * 0.45f);
        p.lineTo(r, b - cut); p.lineTo(r - cut, b); p.lineTo(l + cut * 0.45f, b);
        p.lineTo(l, b - cut * 0.45f); p.lineTo(l, t + cut); p.close();
    }
    private void bevel(Canvas c, float l, float t, float r, float b, float cut, int fill, int stroke, float sw) {
        bevelPath(l, t, r, b, cut);
        if (fill != 0) {
            fp.reset(); fp.setAntiAlias(true); fp.setStyle(Paint.Style.FILL); fp.setColor(fill);
            c.drawPath(path, fp);
        }
        if (stroke != 0 && sw > 0f) {
            sp.reset(); sp.setAntiAlias(true); sp.setStyle(Paint.Style.STROKE); sp.setColor(stroke); sp.setStrokeWidth(sw);
            sp.setStrokeJoin(Paint.Join.ROUND);
            c.drawPath(path, sp);
        }
    }
    private void brackets(Canvas c, float l, float t, float r, float b, float len, int color, float sw) {
        line(c, l, t, l + len, t, color, sw); line(c, l, t, l, t + len, color, sw);
        line(c, r, t, r - len, t, color, sw); line(c, r, t, r, t + len, color, sw);
        line(c, l, b, l + len, b, color, sw); line(c, l, b, l, b - len, color, sw);
        line(c, r, b, r - len, b, color, sw); line(c, r, b, r, b - len, color, sw);
    }
    private static float clamp(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }
    private static float clamp01(float v) { return v < 0f ? 0f : (v > 1f ? 1f : v); }
    private static float easeOut(float v) { return 1f - (1f - v) * (1f - v); }

    /** Ink colour for text drawn on a bright filled button: dark on dark themes, deep ink on 纯白. */
    private static int ink() { return Theme.light() ? 0xFF0E141B : C.BG; }

    private long now() { return System.currentTimeMillis(); }

    // ------------------------------------------------------------------ draw
    @Override
    protected void onDraw(Canvas canvas) {
        super.onDraw(canvas);
        long t = now();
        long intro = introElapsed();
        Snapshot s = snap;
        settleMode(mode(s), false);          // a mode change only lands once it has proved stable
        int mode = shownMode;
        tickPalette(t);
        updateBgShader();
        canvas.save();
        canvas.scale(scale, scale);

        bgp.reset(); bgp.setAntiAlias(true); bgp.setShader(bgShader);
        rr(canvas, 0, 0, W, DH, 0, C.BG);          // opaque base under the translucent gradient
        canvas.drawRect(0, 0, W, DH, bgp);
        bgp.reset(); bgp.setColor(C.al(C.LINE, 26)); bgp.setStrokeWidth(1f);
        for (float gx = 0; gx <= W; gx += 90f) canvas.drawLine(gx, 0, gx, DH, bgp);
        for (float gy = 0; gy <= DH; gy += 90f) canvas.drawLine(0, gy, W, gy, bgp);
        drawBackdrop(canvas);

        // overall alert (ship collision/shield/hull; on-foot health/recovery): only starts once the
        // entry animation has fully revealed the cockpit, and fades in/out quickly (170 ms)
        if (preview) {
            lastPHealthFrac = -1f; playerRecoverUntil = 0L;
        } else if (mode == MODE_PLAYER) {
            trackPlayerRecovery(s, t);
        } else {
            lastPHealthFrac = -1f; playerRecoverUntil = 0L;
        }
        int alert = ALERT_NONE;
        if (intro >= SPLASH_MS + REVEAL_MS && !preview) {
            if (mode == MODE_SHIP) alert = shipAlertLevel(s);
            else if (mode == MODE_PLAYER) alert = playerAlertLevel(s, t);
        }
        if (alert != alertTarget) {
            if (curAlert != ALERT_NONE && alertAlpha > 0.01f) {
                alertPrev = curAlert; alertPrevFrom = alertAlpha;
            } else if (alertPrev != ALERT_NONE && alertPrevAlpha > 0.01f) {
                alertPrevFrom = alertPrevAlpha;          // keep the outgoing layer while it fades out
            } else {
                alertPrev = ALERT_NONE; alertPrevFrom = 0f; alertPrevAlpha = 0f;
            }
            curAlert = alert;
            alertTarget = alert;
            alertAlpha = 0f;
            alertAnimAt = t;
        }
        float alertP = clamp01((t - alertAnimAt) / (float) ALERT_FADE_MS);
        float alertE = easeOut(alertP);
        alertAlpha = curAlert == ALERT_NONE ? 0f : alertE;
        if (alertPrev != ALERT_NONE) {
            alertPrevAlpha = alertPrevFrom * (1f - alertE);
            if (alertP >= 1f) { alertPrev = ALERT_NONE; alertPrevAlpha = 0f; alertPrevFrom = 0f; }
        } else {
            alertPrevAlpha = 0f;
        }
        if (alertPrev != ALERT_NONE && alertPrevAlpha > 0.004f) {
            boolean l = layer(canvas, alertPrevAlpha);
            drawAlertBackdrop(canvas, t, alertPrev);
            if (l) canvas.restore();
        }
        if (curAlert != ALERT_NONE && alertAlpha > 0.004f) {
            boolean l = layer(canvas, alertAlpha);
            drawAlertBackdrop(canvas, t, curAlert);
            if (l) canvas.restore();
        }

        boolean splash = intro < SPLASH_MS;
        float rv = splash ? 0f : clamp01((intro - SPLASH_MS) / (float) REVEAL_MS);
        float grow = splash ? easeOut(clamp01(intro / 900f)) : 1f;

        tickHold();

        if (splash) {
            embSize = logoSize * 1.22f * (0.72f + 0.28f * grow);
            embCy = logoCy;
            drawEmblem(canvas, logoCx, embCy, embSize, t, 0.55f, s, mode, true);
            drawSplash(canvas, t, intro);
        } else if (rv < 1f) {
            // first reveal after the splash: panels arrive one after another
            float aA = clamp01(rv * 3f), aB = clamp01(rv * 3f - 1f), aC = clamp01(rv * 3f - 2f);
            drawEmblemFor(canvas, s, t, mode);
            if (mode == MODE_WAIT) {
                if (aA > 0.001f) { boolean l = layer(canvas, aA); drawBody(canvas, s, t, mode); if (l) canvas.restore(); }
            } else {
                if (aC > 0.001f) {
                    boolean l = layer(canvas, aC);
                    drawPagePart(canvas, s, t, mode, page, ppage, turretOpen, panelL, panelR, emoteBtns);
                    if (mode == MODE_PLAYER) drawPlayerInfo(canvas, s, t);
                    if (l) canvas.restore();
                }
                if (aB > 0.001f) { boolean l = layer(canvas, aB); drawBody(canvas, s, t, mode); if (l) canvas.restore(); }
                if (aA > 0.001f) {
                    boolean l = layer(canvas, aA);
                    drawTopBand(canvas, s, t); drawArrows(canvas, t, mode, page, ppage);
                    if (l) canvas.restore();
                }
            }
            // the notification bar is part of the last reveal beat, just like the side panels
            if (aC > 0.001f) {
                boolean l = layer(canvas, aC);
                drawNotifBar(canvas, t);
                drawPreviewTip(canvas);
                if (l) canvas.restore();
            }
        } else {
            // steady state — page / mode switches cross-fade over an untouched background:
            // the outgoing scene fades out while the incoming one fades in (never through black)
            float fade = clamp01((t - transAt) / (float) XFADE_MS);
            boolean xf = hasPrev && fade < 0.999f;
            if (xf && prevMode != mode) {
                drawFullScene(canvas, s, t, prevMode, prevPage, prevPpage, prevTurret, prevPL, prevPR, prevEmotes, 1f - fade);
                drawFullScene(canvas, s, t, mode, page, ppage, turretOpen, panelL, panelR, emoteBtns, fade);
            } else {
                if (xf) {
                    boolean l = layer(canvas, 1f - fade);
                    drawPagePart(canvas, s, t, prevMode, prevPage, prevPpage, prevTurret, prevPL, prevPR, prevEmotes);
                    if (l) canvas.restore();
                }
                if (xf) {
                    boolean l = layer(canvas, fade);
                    drawPagePart(canvas, s, t, mode, page, ppage, turretOpen, panelL, panelR, emoteBtns);
                    if (l) canvas.restore();
                } else {
                    drawPagePart(canvas, s, t, mode, page, ppage, turretOpen, panelL, panelR, emoteBtns);
                }
                drawChrome(canvas, s, t, mode, page, ppage);
            }
            drawNotifBar(canvas, t);
            drawPreviewTip(canvas);
        }
        // UI wash: shifts every button / panel / label slightly toward the alert colour as it breathes
        if (alertPrev != ALERT_NONE && alertPrevAlpha > 0.004f) {
            boolean l = layer(canvas, alertPrevAlpha);
            drawAlertWash(canvas, t, alertPrev);
            if (l) canvas.restore();
        }
        if (curAlert != ALERT_NONE && alertAlpha > 0.004f) {
            boolean l = layer(canvas, alertAlpha);
            drawAlertWash(canvas, t, curAlert);
            if (l) canvas.restore();
        }

        if (notifSettings) {
            float a = clamp01((t - setAt) / (float) XFADE_MS);
            boolean l = layer(canvas, a);
            drawNotifSettings(canvas, t);
            if (l) canvas.restore();
        }
        if (overlay) {
            float a = clamp01((t - ovAt) / (float) XFADE_MS);
            boolean l = layer(canvas, a);
            drawLinkPanel(canvas, s, t);
            if (l) canvas.restore();
        }
        if (langOpen) {
            float a = clamp01((t - langAt) / (float) XFADE_MS);
            boolean l = layer(canvas, a);
            drawLangPanel(canvas, t);
            if (l) canvas.restore();
        }
        if (themeOpen) {
            float a = clamp01((t - themeAt) / (float) XFADE_MS);
            boolean l = layer(canvas, a);
            drawThemePanel(canvas, t);
            if (l) canvas.restore();
        }
        // over the health box the box itself shows the emote name, so the floating ghost would only cover it
        if (dragging && !inHealthDrop(dragX, dragY) && dragHoverEmote == null) drawDragGhost(canvas, t);
        if (custOpen) drawCust(canvas, t);
        if (updateOpen) {
            float a = clamp01((t - updateAt) / (float) XFADE_MS);
            boolean l = layer(canvas, a);
            drawUpdateDialog(canvas, t);
            if (l) canvas.restore();
        }
        // the glowing edge band sits on top of everything, hugging the screen border
        if (alertPrev != ALERT_NONE && alertPrevAlpha > 0.004f) {
            boolean l = layer(canvas, alertPrevAlpha);
            drawAlertBand(canvas, t, alertPrev);
            if (l) canvas.restore();
        }
        if (curAlert != ALERT_NONE && alertAlpha > 0.004f) {
            boolean l = layer(canvas, alertAlpha);
            drawAlertBand(canvas, t, curAlert);
            if (l) canvas.restore();
        }
        canvas.restore();
        postInvalidateOnAnimation();
    }

    // ---- scene composition -------------------------------------------------
    private void drawEmblemFor(Canvas c, Snapshot s, long t, int md) {
        // the waiting / link-lost screen is plain text only: no radar circle, no animation.
        // both cockpit modes (ship / on-foot) share the same animated centre emblem.
        if (md == MODE_WAIT) return;
        drawEmblem(c, logoCx, logoCy, logoSize, t, 1f, s, md, false);
    }

    /** Page-independent body: waiting screen, ship bottom row or the on-foot vitals. */
    private void drawBody(Canvas c, Snapshot s, long t, int md) {
        if (md == MODE_WAIT) drawWaiting(c, s, t);
        else if (md == MODE_SHIP) drawBottomRow(c, s, t);
        else drawPlayerBody(c, s, t);
    }

    /** Everything that changes when the page changes. */
    private void drawPagePart(Canvas c, Snapshot s, long t, int md, int pg, int pp, boolean tur,
                              Panel pl, Panel pr, List<Btn> emotes) {
        if (md == MODE_SHIP) {
            drawInfo(c, s, t, pl, pr, pg);
            drawSideAt(c, pg, t);
            if (tur) drawTurretPopup(c, t);
        } else if (md == MODE_PLAYER) {
            drawEmoteGrid(c, s, t, emotes, pp);
        }
    }

    /** Page-independent chrome: emblem, body, top band and the page arrows. */
    private void drawChrome(Canvas c, Snapshot s, long t, int md, int pg, int pp) {
        drawEmblemFor(c, s, t, md);
        if (md == MODE_PLAYER) drawPlayerInfo(c, s, t);   // page-independent: never fades on page turns
        drawBody(c, s, t, md);
        drawTopBand(c, s, t);
        if (md != MODE_WAIT) drawArrows(c, t, md, pg, pp);
    }

    private void drawFullScene(Canvas c, Snapshot s, long t, int md, int pg, int pp, boolean tur,
                               Panel pl, Panel pr, List<Btn> emotes, float alpha) {
        if (alpha <= 0.004f) return;
        boolean l = layer(c, alpha);
        drawPagePart(c, s, t, md, pg, pp, tur, pl, pr, emotes);
        drawChrome(c, s, t, md, pg, pp);
        if (l) c.restore();
    }

    /** Symmetric line ornament (in-game MFD style) drawn over the backdrop; tinted by the theme. */
    private void drawBackdrop(Canvas c) {
        int col = C.al(C.LINE2, 52);
        int col2 = C.al(C.MINT, 30);
        float cx = W / 2f, cy = DH * 0.5f;
        float x0 = W * 0.045f, x1 = W * 0.118f, yt = DH * 0.085f, yb = DH * 0.915f, ch = 30f;
        for (int s = -1; s <= 1; s += 2) {
            float a = s < 0 ? x0 : W - x0, b = s < 0 ? x1 : W - x1;
            float d = s < 0 ? 1f : -1f;
            Path p = path; p.reset();
            p.moveTo(b, yt); p.lineTo(a + d * ch, yt); p.lineTo(a, yt + ch);
            p.lineTo(a, yb - ch); p.lineTo(a + d * ch, yb); p.lineTo(b, yb);
            sp.reset(); sp.setAntiAlias(true); sp.setStyle(Paint.Style.STROKE);
            sp.setColor(col); sp.setStrokeWidth(1.6f); sp.setStrokeJoin(Paint.Join.ROUND);
            c.drawPath(p, sp);
            // ticks at the open ends
            line(c, b, yt, b + d * 34f, yt, col2, 1.6f);
            line(c, b, yb, b + d * 34f, yb, col2, 1.6f);
            line(c, b + d * 12f, yt - 8f, b + d * 12f, yt + 8f, col2, 1.4f);
            line(c, b + d * 12f, yb - 8f, b + d * 12f, yb + 8f, col2, 1.4f);
            // mid horizontal line reaching toward the centre
            line(c, a + d * ch, cy, cx - d * W * 0.20f, cy, col, 1.6f);
            line(c, cx - d * W * 0.20f, cy - 9f, cx - d * W * 0.20f, cy + 9f, col2, 1.4f);
        }
        // four diagonals radiating from the centre
        for (int sx = -1; sx <= 1; sx += 2) {
            for (int sy = -1; sy <= 1; sy += 2) {
                float ax = cx + sx * W * 0.075f, ay = cy + sy * DH * 0.115f;
                float bx = cx + sx * W * 0.215f, by = cy + sy * DH * 0.30f;
                line(c, ax, ay, bx, by, col, 1.5f);
                line(c, bx, by, bx - sx * 16f, by + sy * 10f, col2, 1.4f);
            }
        }
        // short centre ticks
        line(c, cx - 26f, cy, cx + 26f, cy, col2, 1.4f);
        line(c, cx, cy - 26f, cx, cy + 26f, col2, 1.4f);
    }

    private boolean layer(Canvas c, float alpha) {
        if (alpha >= 0.999f) return false;
        c.saveLayerAlpha(0f, 0f, W, DH, (int) (alpha * 255f));
        return true;
    }

    // ------------------------------------------------------------ overall panel alerts
    // Yellow / orange / red / green follow the same visual language as the heart-rate card alert:
    // the border glows and breathes, the background and every UI layer take a wash of the alert
    // colour, and a luminous band hugs the screen edge. Blink periods grow shorter with the alert
    // level (2400 ms yellow → 1900 ms green → 1650 ms orange → 1150 ms red) but never strobe.
    // Every appearance / disappearance / level change fades over 170 ms (old layer cross-fades
    // out, new layer eases in) and both layers reset to zero once the fade finishes.
    private static final int ALERT_NONE = 0, ALERT_YELLOW = 1, ALERT_ORANGE = 2, ALERT_RED = 3, ALERT_GREEN = 4;

    /** Tracks whether on-foot health is currently rising; a green recovery alert ends once it stops. */
    private void trackPlayerRecovery(Snapshot s, long t) {
        if (s != null && s.hasPHealth && s.pHealthMax > 0f) {
            float f = clamp01(s.pHealth / s.pHealthMax);
            if (lastPHealthFrac >= 0f && f > lastPHealthFrac + 0.0002f) {
                playerRecoverUntil = t + PLAYER_RECOVER_HOLD_MS;
            }
            lastPHealthFrac = f;
        } else {
            lastPHealthFrac = -1f;
            playerRecoverUntil = 0L;
        }
    }

    /**
     * On-foot overall alert: healing = green; otherwise below 30 % red, below 60 % yellow.
     * Once health stops rising the green alert ends on its own (playerRecoverUntil expires).
     */
    private int playerAlertLevel(Snapshot s, long t) {
        if (s == null || !s.hasPHealth || s.pHealthMax <= 0f) return ALERT_NONE;
        float f = clamp01(s.pHealth / s.pHealthMax);
        if (t < playerRecoverUntil) return ALERT_GREEN;
        if (f < 0.30f) return ALERT_RED;
        if (f < 0.60f) return ALERT_YELLOW;
        return ALERT_NONE;
    }

    /** Visual weight of an alert level (green healing uses the gentle yellow-scale band, not red). */
    private static int alertWeight(int lvl) {
        return lvl == ALERT_GREEN ? 2 : lvl;
    }

    /** Alert level of the current ship telemetry (ship mode only; preview never alerts). */
    private int shipAlertLevel(Snapshot s) {
        if (s == null || !s.hasVehicle || !s.powerOn()) return ALERT_NONE;
        int lvl = ALERT_NONE;
        // collision / proximity warning lamp: MINOR = yellow, MAJOR = red
        String px = s.annRaw("prox");
        if (px != null) {
            if (px.contains("MAJOR")) lvl = Math.max(lvl, ALERT_RED);
            else if (px.contains("MINOR")) lvl = Math.max(lvl, ALERT_YELLOW);
        }
        String mm = s.masterMode == null ? "" : s.masterMode;
        boolean cruise = mm.contains("NAV") || (!mm.contains("SCM") && !mm.contains("STEALTH") && !s.hasShield);
        if (!cruise) {
            // combat (SCM / stealth): hull at or below 50 % is always red — it outranks the shield,
            // even when the shield is still intact; otherwise broken shield = orange, ≤30 % = yellow
            if (s.hasHealth && s.health <= 0.50f) lvl = Math.max(lvl, ALERT_RED);
            if (s.hasShield) {
                if (s.shieldBroken() || s.shieldLevel <= 0.001f) lvl = Math.max(lvl, ALERT_ORANGE);
                else if (s.shieldLevel <= 0.30f) lvl = Math.max(lvl, ALERT_YELLOW);
            }
        } else if (s.hasHealth) {
            // cruise (NAV, no shields): hull 70 % yellow → 50 % orange → 30 % red
            if (s.health <= 0.30f) lvl = Math.max(lvl, ALERT_RED);
            else if (s.health <= 0.50f) lvl = Math.max(lvl, ALERT_ORANGE);
            else if (s.health <= 0.70f) lvl = Math.max(lvl, ALERT_YELLOW);
        }
        return lvl;
    }

    private static int alertColor(int lvl) {
        switch (lvl) {
            case ALERT_RED: return C.RED;
            case ALERT_ORANGE: return C.ORANGE;
            case ALERT_YELLOW: return C.YELLOW;
            case ALERT_GREEN: return C.LIME;
            default: return 0;
        }
    }

    /** Full breathing period in ms: slow for yellow, faster for red, still nowhere near a strobe. */
    private static long alertPeriod(int lvl) {
        if (lvl == ALERT_RED) return 1150L;
        if (lvl == ALERT_ORANGE) return 1650L;
        if (lvl == ALERT_GREEN) return 1900L;
        return 2400L;
    }

    /** Smooth breathing curve 0..1 shared by the band, the washes and the button tint. */
    private static float alertBeat(long t, int lvl) {
        return 0.5f - 0.5f * (float) Math.cos(2.0 * Math.PI * t / (double) alertPeriod(lvl));
    }

    /** Background takes a gentle breathing wash toward the alert colour (drawn under the UI). */
    private void drawAlertBackdrop(Canvas c, long t, int lvl) {
        int col = alertColor(lvl);
        int w = alertWeight(lvl);
        float beat = alertBeat(t, lvl);
        float k = Theme.light() ? 0.65f : 1f;
        int a = Math.round((9 + 4 * w + (10 + 6 * w) * beat) * k);
        rr(c, 0, 0, W, DH, 0, C.al(col, a));
    }

    /** Translucent wash drawn over the scene so buttons, panels and labels pick up the alert hue. */
    private void drawAlertWash(Canvas c, long t, int lvl) {
        int col = alertColor(lvl);
        int w = alertWeight(lvl);
        float beat = alertBeat(t, lvl);
        float k = Theme.light() ? 0.55f : 1f;
        int a = Math.round((8 + 5 * w + (10 + 6 * w) * beat) * k);
        rr(c, 0, 0, W, DH, 0, C.al(col, a));
    }

    /**
     * Luminous alert band hugging all four screen edges: a soft outer glow, a bright inner rim
     * and an inward-fading light band (layered slices, no shader needed). Breathing with the level.
     */
    private void drawAlertBand(Canvas c, long t, int lvl) {
        int col = alertColor(lvl);
        float beat = alertBeat(t, lvl);
        float g = 0.28f + 0.72f * beat;              // highlight envelope
        float depth = 26f + 8f * alertWeight(lvl);   // band gets thicker with severity
        // outer glow: broad soft strokes centred on the edge (half clipped away)
        rrS(c, 4f, 4f, W - 4f, DH - 4f, 12f, C.al(col, 26 + 44 * g), depth * 1.05f + 12f);
        rrS(c, 5f, 5f, W - 5f, DH - 5f, 11f, C.al(col, 54 + 66 * g), depth * 0.55f + 4f);
        // inward-fading light band, brightest right at the screen edge
        int steps = 10;
        for (int i = 0; i < steps; i++) {
            float k0 = i / (float) steps, k1 = (i + 1) / (float) steps;
            float km = (k0 + k1) * 0.5f;
            float fall = (1f - km);
            int a = (int) ((64 + 96 * g) * fall * fall + 6);
            int slice = C.al(C.mix(col, 0xFFFFFFFF, 0.34f * fall), a);
            float y0 = depth * k0, y1 = depth * k1;
            rr(c, 0f, y0, W, y1, 0f, slice);                      // top
            rr(c, 0f, DH - y1, W, DH - y0, 0f, slice);            // bottom
            rr(c, y0, depth, y1, DH - depth, 0f, slice);          // left
            rr(c, W - y1, depth, W - y0, DH - depth, 0f, slice);  // right
        }
        // crisp bright rim + soft corner brackets (same bracket motif as the panels)
        rrS(c, 3.5f, 3.5f, W - 3.5f, DH - 3.5f, 10f, C.al(C.lighten(col, 0.42f), 150 + 96 * g), 4.2f);
        brackets(c, 10f, 10f, W - 10f, DH - 10f, 46f, C.al(C.lighten(col, 0.30f), 90 + 110 * g), 2.4f);
    }

    // ---- centre emblem: radar rings + hull value
    private void drawEmblem(Canvas c, float cx, float cy, float size, long t, float gain, Snapshot s, int mode, boolean splash) {
        double beat = 0.5 + 0.5 * Math.sin(t / 720.0);
        if (haloShader == null || Math.abs(haloShaderSize - size) > 0.5f
                || Math.abs(haloShaderX - cx) > 0.5f || Math.abs(haloShaderY - cy) > 0.5f) {
            haloShaderSize = size; haloShaderX = cx; haloShaderY = cy;
            haloShader = new RadialGradient(cx, cy, size * 0.62f,
                    new int[]{C.al(C.MINT, 62), C.al(C.MINT, 20), C.al(C.MINT, 0)},
                    new float[]{0f, 0.6f, 1f}, Shader.TileMode.CLAMP);
        }
        hp.reset(); hp.setAntiAlias(true); hp.setShader(haloShader);
        hp.setAlpha((int) ((120 + 95 * beat) * gain));
        c.drawCircle(cx, cy, size * 0.62f, hp);

        float outer = size * 0.50f;
        ring(c, cx, cy, size * 0.41f, C.al(C.MINT, (int) (44 * gain)), 1.1f);
        ring(c, cx, cy, outer, C.al(C.MINT, (int) (72 * gain)), 1.2f);
        for (int i = 0; i < 72; i++) {
            double a = i * Math.PI / 36.0;
            boolean major = i % 6 == 0;
            float r0 = outer - (major ? size * 0.030f : size * 0.012f);
            float ca = (float) Math.cos(a), sa = (float) Math.sin(a);
            line(c, cx + ca * r0, cy + sa * r0, cx + ca * outer, cy + sa * outer,
                    C.al(C.MINT, (int) ((major ? 120 : 60) * gain)), major ? 1.6f : 1f);
        }
        for (int i = 0; i < 4; i++) {
            double ph = ((t / 7200.0) + i / 4.0) % 1.0;
            float R = size * (0.335f + 0.165f * (float) ph);
            int alpha = (int) (190 * Math.pow(1 - ph, 1.6) * gain);
            if (alpha <= 2) continue;
            ring(c, cx, cy, R, C.al(C.MINT, alpha), 1.7f);
            ring(c, cx, cy, R + 2.5f, C.al(C.MINT, alpha / 4), 4.5f);
        }
        float sweep = (float) ((t / 9500.0) % 1.0) * 360f;
        int slices = 18;
        for (int k = 0; k < slices; k++) {
            float f = (k + 1) / (float) slices;
            int alpha = (int) (58 * f * f * gain);
            arc(c, cx, cy, size * 0.33f, sweep - 78f + (k * 78f / slices), 78f / slices + 0.6f, C.al(C.MINT, alpha), 2f);
        }
        double la = Math.toRadians(sweep);
        line(c, cx + (float) Math.cos(la) * size * 0.14f, cy + (float) Math.sin(la) * size * 0.14f,
                cx + (float) Math.cos(la) * outer, cy + (float) Math.sin(la) * outer, C.al(C.SKY, (int) (115 * gain)), 1.2f);

        ring(c, cx, cy, size * 0.325f, C.al(C.MINT, (int) (235 * gain)), 2f);
        ring(c, cx, cy, size * 0.298f, C.al(C.MINT, (int) (105 * gain)), 1f);

        if (splash) {
            // entry animation: the manufacturer's English name, wrapped and shrunk so the whole
            // name is always visible (never truncated, no Chinese sub-label)
            drawBrandName(c, Theme.brandEn(), cx, cy, size, C.CREAM);
        } else if (mode == MODE_SHIP && s != null) {
            drawHull(c, cx, cy, size, t, s);
        } else if (mode == MODE_PLAYER) {
            drawPlayerHull(c, cx, cy, size, t, s);
        } else {
            textC(c, Lang.t("等待中") + dots(t), cx, cy + size * 0.045f, size * 0.115f, C.al(C.CREAM, 240), Paint.Align.CENTER, true);
            textM(c, "WAITING", cx, cy + size * 0.135f, size * 0.046f, C.al(C.DIM, 230), Paint.Align.CENTER, true);
        }
    }

    /**
     * Draws the manufacturer name inside the emblem. The name is split into at most three lines and the
     * font is shrunk until every line fits the inner ring, so long names such as
     * ROBERTS SPACE INDUSTRIES are shown in full instead of being cut off.
     */
    private void drawBrandName(Canvas c, String name, float cx, float cy, float size, int color) {
        if (name == null) return;
        String[] words = name.trim().split("\\s+");
        if (words.length == 0 || words[0].isEmpty()) return;
        float maxH = size * 0.66f;
        int maxLines = Math.min(3, words.length);
        List<String> best = null;
        float bestFs = 0f;
        for (int lines = 1; lines <= maxLines; lines++) {
            List<String> parts = splitWords(words, lines);
            if (parts == null) continue;
            // the outer lines of a stack sit further from the centre, where the ring is narrower
            float maxW = size * (lines == 1 ? 0.92f : (lines == 2 ? 0.80f : 0.70f));
            float widest = 0f;
            for (String p : parts) widest = Math.max(widest, measureRaw(p, 100f, true, true));
            if (widest <= 0f) continue;
            float fs = Math.min(maxW * 100f / widest, maxH / (parts.size() * 1.16f));
            if (fs > bestFs) { bestFs = fs; best = parts; }
        }
        if (best == null) return;
        bestFs = Math.min(bestFs, size * 0.30f);
        float lh = bestFs * 1.16f;
        float y = cy - (best.size() - 1) * lh / 2f + bestFs * 0.35f;
        // the name wears the manufacturer's own accent colour, with a soft glow in the same hue
        int accent = C.MINT;
        int glow = C.al(accent, 70);
        for (int i = 0; i < best.size(); i++) {
            textGlow(c, best.get(i), cx, y + i * lh, bestFs, accent, glow);
        }
        // thin accent rules above and below, so the mark reads as a logo block
        float rw = Math.min(size * 0.62f, bestFs * 4.2f);
        float top = cy - (best.size() - 1) * lh / 2f - bestFs * 0.72f;
        float bot = cy + (best.size() - 1) * lh / 2f + bestFs * 0.86f;
        line(c, cx - rw / 2f, top, cx + rw / 2f, top, C.al(accent, 150), 2f);
        line(c, cx - rw / 2f, bot, cx + rw / 2f, bot, C.al(accent, 150), 2f);
    }

    /** Split {@code words} into exactly {@code lines} lines, choosing the split with the narrowest widest line. */
    private List<String> splitWords(String[] words, int lines) {
        if (lines <= 1) {
            List<String> one = new ArrayList<>();
            one.add(join(words, 0, words.length));
            return one;
        }
        if (lines > words.length) return null;
        List<String> best = null;
        float bestW = Float.MAX_VALUE;
        int[] cuts = new int[lines - 1];
        // words.length is tiny (<= 4 for every brand), so a plain enumeration is enough
        for (int i = 0; i < lines - 1; i++) cuts[i] = i + 1;
        while (true) {
            List<String> parts = new ArrayList<>();
            int from = 0;
            for (int i = 0; i < lines; i++) {
                int to = i == lines - 1 ? words.length : cuts[i];
                parts.add(join(words, from, to));
                from = to;
            }
            float w = 0f;
            for (String p : parts) w = Math.max(w, measureRaw(p, 100f, true, true));
            if (w < bestW) { bestW = w; best = parts; }
            int k = lines - 2;
            while (k >= 0) {
                int maxCut = (k == lines - 2 ? words.length - 1 : cuts[k + 1] - 1);
                if (cuts[k] < maxCut) { cuts[k]++; break; }
                cuts[k] = k + 1;
                k--;
            }
            if (k < 0) break;
        }
        return best;
    }

    private static String join(String[] words, int from, int to) {
        StringBuilder sb = new StringBuilder();
        for (int i = from; i < to; i++) {
            if (i > from) sb.append(' ');
            sb.append(words[i]);
        }
        return sb.toString();
    }

    private void drawHull(Canvas c, float cx, float cy, float size, long t, Snapshot s) {
        boolean power = s.powerOn();
        boolean booting = bootStart > 0 && (t - bootStart) < BOOT_MS;
        if (!power) {
            textC(c, "主电源关闭", cx, cy - size * 0.01f, size * 0.105f, C.al(C.CREAM, 235), Paint.Align.CENTER, true);
            textM(c, "POWER OFF", cx, cy + size * 0.085f, size * 0.048f, C.al(C.DIM, 235), Paint.Align.CENTER, true);
            textM(c, "按下下方「一键启动」", cx, cy + size * 0.165f, size * 0.042f, C.al(C.DIM2, 245), Paint.Align.CENTER, false);
            return;
        }
        if (booting) {
            float p = clamp01((t - bootStart) / (float) BOOT_MS);
            arc(c, cx, cy, size * 0.36f, -90f, 360f * p, C.al(C.HOT, 240), 7f);
            arc(c, cx, cy, size * 0.36f, -90f, 360f, C.al(C.LINE2, 90), 7f);
            textC(c, "启动中", cx, cy + size * 0.03f, size * 0.115f, C.CREAM, Paint.Align.CENTER, true);
            textM(c, String.format(Locale.US, "%d%%", (int) (p * 100f)), cx, cy + size * 0.13f, size * 0.055f,
                    C.al(C.HOT, 240), Paint.Align.CENTER, true);
            return;
        }

        float hull = s.hasHealth ? clamp01(s.health) : -1f;
        String hv = hull < 0f ? "—" : String.valueOf(Math.round(hull * 100f));
        float ts = size * 0.44f;
        float w = measure(hv, ts, true, true);
        float maxW = size * 0.54f;
        if (w > maxW) { ts *= maxW / w; w = maxW; }
        int col = hull < 0f ? C.DIM : (hull < 0.3f ? C.RED : C.CREAM);
        textGlow(c, hv, cx, cy + ts * 0.34f, ts, col, C.al(hull < 0.3f ? C.RED : C.MINT, 120));
        textM(c, "HULL · 装甲", cx, cy - ts * 0.62f, size * 0.042f, C.al(C.DIM, 225), Paint.Align.CENTER, true);
        if (s.hasShield) {
            String sv = Lang.f("护盾 {0}%", Math.round(clamp01(s.shieldLevel) * 100f));
            textM(c, sv, cx, cy + ts * 0.34f + size * 0.085f, size * 0.045f,
                    s.shieldBroken() ? C.RED : C.al(C.SKY, 235), Paint.Align.CENTER, true);
        }
        drawShields(c, cx, cy, size, t, s);
    }

    /** On-foot emblem centre: life value with the same glow/label language as the ship hull, plus a life arc ring. */
    private void drawPlayerHull(Canvas c, float cx, float cy, float size, long t, Snapshot s) {
        boolean has = s != null && s.hasPHealth && s.pHealthMax > 0f;
        float frac = has ? clamp01(s.pHealth / s.pHealthMax) : 0f;
        int alert = playerAlertLevel(s, t);
        int aCol = alert == ALERT_RED ? C.RED : (alert == ALERT_YELLOW ? C.YELLOW
                : (alert == ALERT_GREEN ? C.LIME : 0));
        int col = !has ? C.DIM : (aCol != 0 ? C.lighten(aCol, 0.12f) : C.CREAM);
        String hv = has ? String.valueOf(Math.round(frac * 100f)) : "—";
        float ts = size * 0.44f;
        float w = measure(hv, ts, true, true);
        float maxW = size * 0.54f;
        if (w > maxW && w > 0f) { ts *= maxW / w; }
        textGlow(c, hv, cx, cy + ts * 0.34f, ts, col, C.al(aCol != 0 ? aCol : C.MINT, 120));
        textM(c, "生命 HEALTH", cx, cy - ts * 0.62f, size * 0.042f, C.al(C.DIM, 225), Paint.Align.CENTER, true);
        if (s != null && s.hasOxygen && s.pOxygenMax > 0f) {
            float ox = clamp01(s.pOxygen / s.pOxygenMax);
            textM(c, Lang.f("血氧 {0}", pct(ox)), cx, cy + ts * 0.34f + size * 0.085f, size * 0.045f,
                    ox < 0.30f ? C.RED : C.al(C.SKY, 235), Paint.Align.CENTER, true);
        }
        // outer life arc: same single-ring language as the ship's bubble shield, coloured by alert
        float r = size * 0.5f + 18f, sw = 16f;
        int ringCol = aCol != 0 ? aCol : C.SKY;
        arc(c, cx, cy, r, 0f, 360f, C.al(C.LINE2, 95), sw);
        if (has && frac > 0f) arc(c, cx, cy, r, -90f, 360f * frac, C.al(ringCol, 235), sw);
        ring(c, cx, cy, r + 17f, C.al(ringCol, 60), 1.2f);
    }

    /** Shield bars around the emblem. 1 face = bubble, 2 = front/back, 4 = quadrant. */
    private void drawShields(Canvas c, float cx, float cy, float size, long t, Snapshot s) {
        int n = s.shieldFaceCount();
        if (n <= 0) return;
        float r = size * 0.5f + 18f;
        float sw = 16f;
        // arc index: 0 front(top) · 1 right · 2 back(bottom) · 3 left
        for (int arcIdx = 0; arcIdx < 4; arcIdx++) {
            int face = faceForArc(n, arcIdx);
            if (face < 0) continue;
            float v = clamp01(s.shieldFace(face));
            float start, sweep;
            if (n == 2) { start = arcIdx == 0 ? -174f : 6f; sweep = 168f; }
            else { start = -90f + arcIdx * 90f - 41f; sweep = 82f; }

            boolean down = v <= 0.001f;
            boolean low = !down && v < 0.3f;
            boolean dropping = faceFlash[Math.min(face, faceFlash.length - 1)] > t;
            int col;
            float a = 1f;
            if (down) { col = C.RED; a = 0.35f + 0.65f * (float) Math.abs(Math.sin(t / 90.0)); }
            else if (low) { col = C.RED; a = 0.45f + 0.55f * (float) Math.abs(Math.sin(t / 160.0)); }
            else if (dropping) { col = C.ORANGE; a = 0.45f + 0.55f * (float) Math.abs(Math.sin(t / 110.0)); }
            else col = C.SKY;

            arc(c, cx, cy, r, start, sweep, C.al(C.LINE2, 95), sw);
            if (!down) arc(c, cx, cy, r, start, sweep * v, C.al(col, 235 * a), sw);
            else arc(c, cx, cy, r, start, sweep, C.al(C.RED, 120 * a), sw);
        }
        if (n == 1) ring(c, cx, cy, r + 17f, C.al(C.SKY, 60), 1.2f);
    }

    private static int faceForArc(int n, int arcIdx) {
        if (n <= 1) return 0;
        if (n == 2) return arcIdx == 0 ? 0 : (arcIdx == 2 ? 1 : -1);
        return Math.min(arcIdx, n - 1);
    }

    private void textGlow(Canvas c, String s, float x, float y, float size, int color, int glow) {
        Paint p = tp;
        p.reset(); p.setAntiAlias(true); p.setColor(glow); p.setTextSize(size); p.setTypeface(condBold);
        p.setTextAlign(Paint.Align.CENTER); p.setStyle(Paint.Style.STROKE);
        p.setStrokeWidth(size * 0.09f); p.setStrokeJoin(Paint.Join.ROUND);
        c.drawText(s, x, y, p);
        p.reset(); p.setAntiAlias(true); p.setColor(color); p.setTextSize(size); p.setTypeface(condBold);
        p.setTextAlign(Paint.Align.CENTER);
        c.drawText(s, x, y, p);
    }

    // ---- entry animation
    private void drawSplash(Canvas c, long t, long intro) {
        float p = clamp01(intro / (float) SPLASH_MS);
        float barW = Math.min(820f, W * 0.48f);
        float bx = (W - barW) / 2f;
        float by = embCy + embSize / 2f + 96f;
        float barH = 12f;

        textC(c, "星盒 · 星际公民手机仪表盘", W / 2f, by - 34f, 21f, C.al(C.CREAM, 235), Paint.Align.CENTER, true);
        brackets(c, bx - 16f, by - 16f, bx + barW + 16f, by + barH + 16f, 16f, C.al(C.LINE2, 210), 1.6f);

        int cells = 64;
        float cw = barW / cells;
        int lit = (int) (p * cells);
        for (int i = 0; i < cells; i++) {
            float x = bx + i * cw;
            boolean on = i < lit, head = i == lit;
            rr(c, x + 1.5f, by, x + cw - 1.5f, by + barH, 1.5f,
                    head ? C.al(C.CREAM, 255) : (on ? C.al(C.MINT, 225) : C.al(C.PANEL2, 200)));
        }
        float hx = bx + ((t % 1500) / 1500f) * barW;
        line(c, hx, by - 8f, hx, by + barH + 8f, C.al(C.CREAM, 130), 1.6f);

        String st = p < 0.35f ? "正在连接遥测接口" : (p < 0.85f ? "正在同步驾驶舱数据" : "就绪");
        textM(c, st + dots(t), bx, by + barH + 40f, 14f, C.al(C.DIM, 235), Paint.Align.LEFT, false);
        textM(c, String.format(Locale.US, "%d%%", (int) (p * 100f)), bx + barW, by + barH + 40f, 15f, C.CREAM, Paint.Align.RIGHT, true);
    }

    private static String dots(long t) {
        int n = (int) ((t / 380) % 4);
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < n; i++) sb.append('.');
        return sb.toString();
    }

    // ---- waiting / link-lost screen: one big headline, same size as 连接断开 — no circle
    private void drawWaiting(Canvas c, Snapshot s, long t) {
        String bs = s == null ? "none" : s.bridgeStatus;
        boolean live = "live".equals(bs);
        long el = leaveAt > 0 ? t - leaveAt : -1L;
        boolean entering = live && enterAt > 0 && t - enterAt < ENTER_MAX_MS;
        boolean stage1 = live && el >= 0 && (el < 200L || (s != null && s.hasActor && s.seated()));
        boolean leaving = live && el >= 0 && el < EXIT_MAX_MS && !stage1;

        rr(c, 0, 0, W, DH, 0, C.al(C.BG, 208));          // dim whatever is behind the headline

        float cy = DH * 0.47f;
        String head = live ? "等待中" : "连接断开";
        int col = live ? C.al(C.MINT, 255) : C.al(C.RED, 255);
        textC(c, head, W / 2f, cy, 92f, col, Paint.Align.CENTER, true);
        float w = measure(head, 92f, true, true);
        float lw = Math.min(W * 0.5f, w + 220f);
        line(c, W / 2f - lw / 2f, cy + 30f, W / 2f + lw / 2f, cy + 30f, C.al(live ? C.MINT : C.RED, 220), 3f);

        // English tag + translated reason on two lines (the reason goes through Lang on its own)
        String tag = live
                ? (entering ? "ENTERING SEAT" : (stage1 ? "NOT IN SEAT" : (leaving ? "LEAVING SEAT" : "WAITING")))
                : "LINK LOST";
        String why = live
                ? (entering ? "正在进入驾驶位…"
                : (stage1 ? "当前不在驾驶位"
                : (leaving ? "正在离开驾驶位…"
                : "已在游戏内，但当前不在驾驶位")))
                : ("auth_error".equals(bs) ? "遥测口令被拒绝"
                : ("offline".equals(bs) ? "游戏未运行或遥测未开启"
                : ("stale".equals(bs) ? "遥测数据停更" : "未连接电脑桥接")));
        textM(c, tag, W / 2f, cy + 72f, 17f, C.al(live ? C.MINT : C.RED, 235), Paint.Align.CENTER, true);
        textCShrink(c, why, W / 2f, cy + 108f, 24f, 16f, C.al(C.CREAM, 235), Paint.Align.CENTER, true, W * 0.8f);
        textMShrink(c, "右上角「游戏连接」可填写桥接地址与遥测口令", W / 2f, cy + 140f, 14f, 10f,
                C.al(C.DIM, 235), Paint.Align.CENTER, false, W * 0.8f);
        if (!live) drawPreviewBtn(c, t);          // link lost: explore / customise without a game link
        if (live) {
            // 等待中 keeps its audio-spectrum waveform under the headline (连接断开 stays static)
            drawSpectrum(c, W / 2f, cy + 250f, Math.min(W * 0.62f, 920f), t);
        }
    }

    /** Audio-spectrum style waveform riding on a base line. */
    private void drawSpectrum(Canvas c, float cx, float y, float w, long t) {
        float x0 = cx - w / 2f;
        line(c, x0, y, x0 + w, y, C.al(C.LINE2, 190), 1.6f);
        line(c, x0 - 16f, y, x0, y, C.al(C.MINT, 220), 3f);
        line(c, x0 + w, y, x0 + w + 16f, y, C.al(C.MINT, 220), 3f);
        int bars = 76;
        float bw = w / bars;
        Path wave = path;
        wave.reset();
        for (int i = 0; i < bars; i++) {
            double ph = i * 0.37;
            double a = 0.5 + 0.5 * Math.sin(t / 260.0 + ph * 2.1);
            double b = 0.5 + 0.5 * Math.sin(t / 140.0 - ph * 3.3);
            double e = Math.sin(Math.PI * i / (bars - 1));
            double v = (0.30 * a + 0.70 * b) * (0.25 + 0.75 * e);
            float h = (float) (5 + 52 * v);
            float x = x0 + i * bw;
            rr(c, x + 1.2f, y - h, x + bw - 1.2f, y + h * 0.34f, 1.4f, C.al(C.MINT, 60 + 150 * (float) v));
            if (i == 0) wave.moveTo(x, y - h - 8f);
            else wave.lineTo(x, y - h - 8f);
        }
        sp.reset(); sp.setAntiAlias(true); sp.setStyle(Paint.Style.STROKE);
        sp.setColor(C.al(C.SKY, 120)); sp.setStrokeWidth(1.5f); sp.setStrokeJoin(Paint.Join.ROUND);
        c.drawPath(wave, sp);
        // travelling scan marker
        float sx = x0 + ((t / 2600f) % 1f) * w;
        line(c, sx, y - 62f, sx, y + 22f, C.al(C.CREAM, 150), 2f);
    }

    // ---- top band: status capsule · language switch · game link (the notification bar is drawn once, on top)
    private void drawTopBand(Canvas c, Snapshot s, long t) {
        drawStatus(c, s, t);
        drawLangBtn(c, t);
        drawThemeBtn(c, t);
        drawLinkBtn(c, s, t);
    }

    /** "C" button right of the notification bar: opens the theme-colour picker. */
    private void drawThemeBtn(Canvas c, long t) {
        float l = themeR[0], tp = themeR[1], r = themeR[2], b = themeR[3];
        boolean pr = K_THEME.equals(pressedKey) || themeOpen;
        bevel(c, l, tp, r, b, 16f, pr ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 215),
                pr ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 210), pr ? 2.4f : 1.6f);
        float cx = (l + r) / 2f, cy = (tp + b) / 2f;
        textC(c, "C", cx, cy + 11f, 34f, pr ? C.CREAM : C.al(C.MINT, 240), Paint.Align.CENTER, true);
        textM(c, followGameTheme ? "跟随" : (Theme.shortOf(themeChoice).isEmpty() ? themeChoice : Theme.shortOf(themeChoice)),
                cx, b - 12f, 11f, C.al(C.DIM, 225), Paint.Align.CENTER, true);
    }

    /** Small always-on caption under the notification bar while preview mode is active. */
    private void drawPreviewTip(Canvas c) {
        if (!preview) return;
        float cx = (notifR[0] + notifR[2]) / 2f, y = notifR[3] + 25f;
        textCShrink(c, "当前为预览模式，可熟悉星盒操作并自定义键位，长按左上角模式区域退出", cx, y, 14.5f, 9f,
                C.al(C.lighten(C.MINT, 0.3f), 240), Paint.Align.CENTER, true, W - 2f * M - 40f);
    }

    /** Small "L" button right of the status capsule: opens the language panel. */
    private void drawLangBtn(Canvas c, long t) {
        float l = langR[0], tp = langR[1], r = langR[2], b = langR[3];
        boolean pr = K_LANG.equals(pressedKey) || langOpen;
        bevel(c, l, tp, r, b, 16f, pr ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 215),
                pr ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 210), pr ? 2.4f : 1.6f);
        float cx = (l + r) / 2f, cy = (tp + b) / 2f;
        textC(c, "L", cx, cy + 11f, 34f, pr ? C.CREAM : C.al(C.MINT, 240), Paint.Align.CENTER, true);
        textM(c, Lang.code().toUpperCase(Locale.US), cx, b - 12f, 11f, C.al(C.DIM, 225), Paint.Align.CENTER, true);
    }

    /** Language picker: every supported language as its own button, current one highlighted. */
    private void drawLangPanel(Canvas c, long t) {
        float l = langPanelR[0], tp = langPanelR[1], r = langPanelR[2], b = langPanelR[3];
        rr(c, 0, 0, W, DH, 0, C.al(C.BG, 200));
        rr(c, l, tp, r, b, 18f, C.al(C.BG, 250));
        rrS(c, l, tp, r, b, 18f, C.al(C.LINE2, 215), 1.8f);
        brackets(c, l + 12f, tp + 12f, r - 12f, b - 12f, 20f, C.al(C.MINT, 160), 1.6f);
        line(c, l + 26f, tp + 1.2f, l + 86f, tp + 1.2f, C.al(C.MINT, 225), 3f);
        textC(c, "选择语言", l + 24f, tp + 56f, 30f, C.CREAM, Paint.Align.LEFT, true);
        textM(c, "LANGUAGE", l + 24f + measure("选择语言", 30f, true, true) + 16f, tp + 52f, 13f,
                C.al(C.DIM, 230), Paint.Align.LEFT, false);
        drawCloseBtn(c, langCloseR, K_LANG_CLOSE, "关闭");
        drawCloseBtn(c, langCheckR, K_CHECK_UPDATE, "检测新版本");

        for (int i = 0; i < langBtnR.size(); i++) {
            float[] q = langBtnR.get(i);
            String id = langBtnId.get(i);
            boolean on = id.equals(Lang.code());
            boolean pr = ("lang:" + id).equals(pressedKey);
            bevel(c, q[0], q[1], q[2], q[3], 12f, on ? C.al(C.MINT, 70) : (pr ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 235)),
                    on ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 205), on ? 2.2f : 1.4f);
            textC(c, Lang.LANGS[i][1], (q[0] + q[2]) / 2f, q[1] + 34f, 22f, on ? C.CREAM : C.al(C.CREAM, 225),
                    Paint.Align.CENTER, true);
            textM(c, Lang.LANGS[i][2], (q[0] + q[2]) / 2f, q[3] - 13f, 11f, C.al(C.DIM, 215),
                    Paint.Align.CENTER, false);
            if (on) dot(c, q[2] - 16f, q[1] + 16f, 5f, C.al(C.MINT, 245));
        }
    }

    /**
     * Update prompt: modal card above the whole cockpit, showing the new version number (and the
     * current one) with a clear 是 / 否 choice. 否 is remembered by the activity so the same
     * version is not offered again on the next launch.
     */
    private void drawUpdateDialog(Canvas c, long t) {
        rr(c, 0, 0, W, DH, 0, C.al(C.BG, 210));
        float l = updatePanelR[0], tp = updatePanelR[1], r = updatePanelR[2], b = updatePanelR[3];
        bevel(c, l, tp, r, b, 22f, C.al(C.PANEL, 252), C.al(C.MINT, 170), 2f);
        brackets(c, l + 14f, tp + 14f, r - 14f, b - 14f, 22f, C.al(C.MINT, 170), 1.6f);
        line(c, l + 30f, tp + 1.2f, l + 92f, tp + 1.2f, C.al(C.MINT, 225), 3f);

        textC(c, "发现新版本", l + 36f, tp + 70f, 34f, C.CREAM, Paint.Align.LEFT, true);
        textM(c, "UPDATE", l + 36f + measure("发现新版本", 34f, true, true) + 16f, tp + 66f, 14f,
                C.al(C.DIM, 220), Paint.Align.LEFT, false);

        textC(c, "v" + updateVer, l + 36f, tp + 178f, 64f, C.MINT, Paint.Align.LEFT, true);
        textC(c, Lang.f("当前版本 v{0}", BuildInfo.VERSION), l + 36f, tp + 232f, 22f,
                C.al(C.DIM, 235), Paint.Align.LEFT, true);
        textC(c, "是否更新到新版本？", l + 36f, tp + 288f, 25f, C.CREAM, Paint.Align.LEFT, true);

        boolean py = K_UPDATE_YES.equals(pressedKey);
        bevel(c, updateYesR[0], updateYesR[1], updateYesR[2], updateYesR[3], 14f,
                py ? C.al(C.MINT, 255) : C.al(C.MINT, 215), C.lighten(C.MINT, 0.25f), py ? 2.6f : 2f);
        textC(c, "是，更新", (updateYesR[0] + updateYesR[2]) / 2f, updateYesR[1] + 53f, 24f,
                C.BG, Paint.Align.CENTER, true);

        boolean pn = K_UPDATE_NO.equals(pressedKey);
        bevel(c, updateNoR[0], updateNoR[1], updateNoR[2], updateNoR[3], 14f,
                pn ? C.al(C.PANEL2, 255) : C.al(C.PANEL2, 215), C.al(C.LINE2, 235), pn ? 2.6f : 1.8f);
        textC(c, "否", (updateNoR[0] + updateNoR[2]) / 2f, updateNoR[1] + 53f, 24f,
                C.CREAM, Paint.Align.CENTER, true);
    }

    private void drawStatus(Canvas c, Snapshot s, long t) {
        float sl = statusR[0], st = statusR[1], sr = statusR[2], sb = statusR[3];
        int mode = shownMode;
        String bs = s == null ? "none" : s.bridgeStatus;
        boolean live = "live".equals(bs);
        String modeCn = preview
                ? (mode == MODE_PLAYER ? "玩家模式" : "飞船模式")
                : (mode == MODE_SHIP ? "飞船模式" : (mode == MODE_PLAYER ? "玩家模式" : (live ? "等待中" : "连接断开")));
        int stCol = preview ? C.MINT : (live ? C.MINT : ("auth_error".equals(bs) ? C.RED : ("stale".equals(bs) ? C.ORANGE : C.DIM)));
        boolean pr = K_SETTINGS.equals(pressedKey);
        boolean active = live || preview;
        bevel(c, sl, st, sr, sb, 16f, pr ? C.al(C.MINT, 46) : C.al(C.PANEL, 215), C.al(active ? C.MINT : C.LINE2, 210), 1.6f);
        float dx = sl + 26f, dy = st + 33f;
        if (active) {
            double ph = (t % 1800) / 1800.0;
            dot(c, dx, dy, (float) (5 + ph * 13), C.al(stCol, 105 * (1 - ph)));
        }
        dot(c, dx, dy, 5.5f, stCol);
        float tx = dx + 16f, maxW = sr - tx - 14f;
        textCShrink(c, modeCn, tx, st + 42f, 25f, 17f, active ? C.CREAM : stCol, Paint.Align.LEFT, true, maxW);
        // second line: latency only, as large as the title — native / server FPS live on the
        // connection board, so the two boards together show each of the three readings once
        String sub;
        if (preview) {
            sub = "点击切换 · 长按退出";
        } else if (!live) {
            sub = "auth_error".equals(bs) ? "口令被拒" : ("stale".equals(bs) ? "数据停更" : "等待游戏");
        } else {
            String p = s != null && s.hasDebug && s.ping >= 0f ? String.valueOf(Math.round(s.ping)) : "—";
            sub = Lang.f("延迟 {0} ms", p);
        }
        textCShrink(c, sub, tx, st + 78f, 25f, 15f,
                active ? C.al(C.MINT, 240) : C.al(C.DIM, 225), Paint.Align.LEFT, true, maxW);
    }

    /** "原生 60 FPS · 服务器 30 FPS" for the connection board (missing readings become a dash). */
    private String perfSub(Snapshot s) {
        String f = "—", sv = "—";
        if (s != null && s.hasDebug) {
            if (s.fps >= 0f) f = String.valueOf(Math.round(s.fps));
            if (s.srvFps >= 0f) sv = String.valueOf(Math.round(s.srvFps));
        }
        return Lang.f("原生 {0} FPS · 服务器 {1} FPS", f, sv);
    }

    private void drawLinkBtn(Canvas c, Snapshot s, long t) {
        float l = teleR[0], tp = teleR[1], r = teleR[2], b = teleR[3];
        boolean pressed = K_LINK.equals(pressedKey) || overlay;
        String bs = s == null ? "none" : s.bridgeStatus;
        int col = "live".equals(bs) ? C.MINT : "auth_error".equals(bs) ? C.RED
                : ("stale".equals(bs) || "offline".equals(bs)) ? C.HOT : C.DIM;
        bevel(c, l, tp, r, b, 16f, pressed ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 215),
                pressed ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 215), pressed ? 2.6f : 1.6f);
        line(c, l + 20f, tp + 1.2f, l + 58f, tp + 1.2f, C.al(C.MINT, 215), 2.6f);
        textC(c, "游戏连接", l + 20f, tp + 42f, 27f, C.CREAM, Paint.Align.LEFT, true);
        // signal bars + state dot stay on the title row so the second line is never crowded
        float bx = r - 92f, by = tp + 44f;
        for (int i = 0; i < 4; i++) {
            float ph = (float) (((t / 620.0) + i * 0.22) % 1.0);
            float h = 8f + 22f * (0.35f + 0.65f * (float) Math.abs(Math.sin(ph * Math.PI)));
            if (!"live".equals(bs)) h = 6f + i * 2.5f;
            rr(c, bx + i * 14f, by - h, bx + i * 14f + 9f, by, 2f, C.al(col, "live".equals(bs) ? 235 : 150));
        }
        dot(c, r - 22f, tp + 22f, 5f, col);
        // second line carries the remaining two readings (latency is on the mode board) at the same
        // size as the title; no ship name
        String sub = "live".equals(bs) ? perfSub(s)
                : ("auth_error".equals(bs) ? "口令被拒" : (("stale".equals(bs) || "offline".equals(bs)) ? "数据停更" : "等待游戏"));
        textCShrink(c, sub, l + 20f, tp + 78f, 27f, 16f,
                "live".equals(bs) ? C.al(C.MINT, 240) : C.al(C.DIM, 225), Paint.Align.LEFT, true, (r - l) - 40f);
    }

    /**
     * Notification stack. Collapsed: only the newest card is drawn — it fills the whole bar and slides in
     * from the top, so a new notification completely covers the previous one. Expanded: every card is
     * listed under the bar, newest first; a tap anywhere on the stack folds it back.
     */
    private void drawNotifBar(Canvas c, long t) {
        float l = notifR[0], tp = notifR[1], r = notifR[2], b = notifR[3];
        boolean pressed = K_NOTIF.equals(pressedKey);
        if (notifs.isEmpty()) {
            bevel(c, l, tp, r, b, 16f, pressed ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 205), C.al(C.LINE2, 205), 1.6f);
            line(c, l + 20f, tp + 1.2f, l + 62f, tp + 1.2f, C.al(C.MINT, 215), 2.6f);
            textM(c, "通知 NOTIFICATIONS", l + 20f, tp + 26f, 12f, C.al(C.DIM, 215), Paint.Align.LEFT, true);
            textC(c, "暂无通知", l + 20f, tp + 64f, 24f, C.al(C.DIM, 230), Paint.Align.LEFT, true);
            textM(c, "长按可设置通知类型", r - 20f, tp + 62f, 12.5f, C.al(C.DIM2, 240), Paint.Align.RIGHT, false);
            return;
        }
        float ex = notifExpandAnim(t);
        int shown = notifShown();
        if (ex > 0.01f) {
            float[] lr = notifListRect();
            rr(c, lr[0], lr[1], lr[2], lr[3], 18f, C.al(C.BG, 242 * ex));
            rrS(c, lr[0], lr[1], lr[2], lr[3], 18f, C.al(C.LINE2, 150 * ex), 1.6f);
        }
        // older cards only exist while the stack is expanded
        for (int d = shown - 1; d >= 1; d--) {
            if (ex <= 0.01f) break;
            Notif.Item it = notifs.get(notifIndex(d));
            float[] rc = notifCardRect(d);
            float y = tp + (rc[1] - tp) * ex;
            drawNotifCard(c, it, rc[0], y, rc[2], y + (rc[3] - rc[1]), false, false);
        }
        Notif.Item newest = notifs.get(notifs.size() - 1);
        float slide = (1f - easeOut(clamp01((t - newest.at) / 300f))) * ((b - tp) + 24f);
        drawNotifCard(c, newest, l, tp - slide, r, b - slide, pressed, true);
        if (notifExpand && notifs.size() > shown) {
            float[] last = notifCardRect(shown - 1);
            textM(c, Lang.f("… 另有 {0} 条较早的通知", notifs.size() - shown), W / 2f, last[3] + 22f, 12.5f,
                    C.al(C.DIM, 230), Paint.Align.CENTER, false);
        }
    }

    private void drawNotifCard(Canvas c, Notif.Item it, float l, float tp, float r, float b, boolean pressed, boolean newest) {
        int col = levelColor(it.level);
        int fill = C.al(C.mix(C.PANEL2, C.BG, newest ? 0.10f : 0.38f), 252);
        bevel(c, l, tp, r, b, 16f, fill, C.al(newest ? col : C.LINE2, newest ? 240 : 210),
                pressed ? 3.2f : (newest ? 2.4f : 1.6f));
        line(c, l + 18f, tp + 16f, l + 18f, b - 16f, col, 6f);
        float w = r - l;
        textCShrink(c, it.text, l + 40f, tp + (b - tp) * 0.50f, 32f, 21f, C.CREAM, Paint.Align.LEFT, true, w - 250f);
        String hint = notifExpand ? "点击收起 · 长按红叉清空全部"
                : (notifs.size() > 1 ? Lang.f("点击展开全部 {0} 条", notifs.size()) : "点击展开");
        textM(c, Notif.clock(it.at) + "  ·  " + Lang.t(typeCn(it.type)) + "  ·  " + Lang.t(hint), l + 40f, b - 14f, 12.5f,
                C.al(C.DIM, 230), Paint.Align.LEFT, false);
        if (notifExpand) {
            float xl = r - 88f, xt = tp + 14f, xr = r - 16f, xb = b - 14f;
            bevel(c, xl, xt, xr, xb, 8f, C.al(C.RED, 215), C.lighten(C.RED, 0.25f), 2f);
            float cx = (xl + xr) / 2f, cy = (xt + xb) / 2f, k = 12f;
            line(c, cx - k, cy - k, cx + k, cy + k, C.CREAM, 4f);
            line(c, cx - k, cy + k, cx + k, cy - k, C.CREAM, 4f);
        }
        if (newest && notifs.size() > 1) {
            String n = String.valueOf(notifs.size());
            float bw2 = measure(n, 14f, true, false) + 20f;
            rr(c, r - 104f - bw2, tp + 22f, r - 104f, tp + 48f, 4f, C.al(C.BG, 240));
            textM(c, n, r - 104f - bw2 / 2f, tp + 41f, 14f, C.al(C.MINT, 240), Paint.Align.CENTER, true);
        }
    }

    private static int levelColor(int level) {
        switch (level) {
            case Notif.LV_GOOD: return C.LIME;
            case Notif.LV_WARN: return C.HOT;
            case Notif.LV_DANGER: return C.RED;
            default: return C.MINT;
        }
    }

    // ---- page switchers: slanted plates like the in-game MFD footer buttons
    private void drawArrows(Canvas c, long t, int md, int pg, int pp) {
        int pages = md == MODE_PLAYER ? playerPages() : PAGES;
        int cur = md == MODE_PLAYER ? pp : pg;
        // pages wrap around in both directions: last → first on 下一页, first → last on 上一页
        drawArrow(c, prevR, -1, K_PREV.equals(pressedKey), false);
        drawArrow(c, nextR, 1, K_NEXT.equals(pressedKey), false);
    }

    private void drawArrow(Canvas c, float[] r, int dir, boolean pressed, boolean edge) {
        float l = r[0], tp = r[1], rt = r[2], b = r[3];
        float h = b - tp, w = rt - l;
        float cut = Math.min(22f, h * 0.2f), slant = Math.min(30f, w * 0.2f);
        int fill = pressed ? C.al(C.PANEL2, 255) : C.al(C.BG, 235);
        int stroke = edge ? C.al(C.LINE2, 110) : C.al(C.SKY, 215);
        int chev = edge ? C.al(C.DIM2, 195) : (pressed ? C.CREAM : C.lighten(C.SKY, 0.35f));

        Path p = path; p.reset();
        if (dir < 0) {
            p.moveTo(l, tp + cut); p.lineTo(l + cut, tp); p.lineTo(rt - slant, tp);
            p.lineTo(rt, b); p.lineTo(l + cut * 0.5f, b); p.lineTo(l, b - cut * 0.5f); p.close();
        } else {
            p.moveTo(rt, tp + cut); p.lineTo(rt - cut, tp); p.lineTo(l + slant, tp);
            p.lineTo(l, b); p.lineTo(rt - cut * 0.5f, b); p.lineTo(rt, b - cut * 0.5f); p.close();
        }
        fp.reset(); fp.setAntiAlias(true); fp.setStyle(Paint.Style.FILL); fp.setColor(fill);
        c.drawPath(p, fp);
        sp.reset(); sp.setAntiAlias(true); sp.setStyle(Paint.Style.STROKE); sp.setColor(stroke);
        sp.setStrokeWidth(pressed ? 3f : 2.2f); sp.setStrokeJoin(Paint.Join.ROUND);
        c.drawPath(p, sp);

        int tick = edge ? C.al(C.DIM2, 150) : C.al(C.SKY, 190);
        line(c, l + cut + 8f, tp + 9f, l + cut + 34f, tp + 9f, tick, 2f);
        line(c, rt - cut - 8f, b - 9f, rt - cut - 34f, b - 9f, tick, 2f);
        float size = Math.min(h * 0.17f, w * 0.10f);
        chevrons(c, (l + rt) / 2f + (dir < 0 ? -slant * 0.25f : slant * 0.25f), (tp + b) / 2f, dir, 3, size, chev,
                Math.max(4f, size * 0.34f));
    }

    // ---- side columns
    private void drawSideAt(Canvas c, int pg, long t) {
        boolean edit = custOpen && custMode == MODE_SHIP;
        List<Btn> left = sideL.get(pg), right = sideR.get(pg);
        for (int i = 0; i < left.size(); i++) {
            Btn b = left.get(i);
            if (edit) drawEditSlot(c, b, b.r, i, t);
            else drawBtn(c, b, t);
        }
        for (int i = 0; i < right.size(); i++) {
            Btn b = right.get(i);
            if (edit) drawEditSlot(c, b, b.r, 4 + i, t);
            else drawBtn(c, b, t);
        }
    }

    // ---- bottom row
    private void drawBottomRow(Canvas c, Snapshot s, long t) {
        boolean power = s != null && s.powerOn();
        drawBtnAt(c, atc, atcR, t, false);
        drawBtnAt(c, modeBtn, modeR, t, false);
        if (power) drawSpeedo(c, s, t);
        else drawStart(c, s, t);
        if (s != null && s.missileWarning()) drawMissileBars(c, t);
    }

    /** Remote-turret picker — one button per turret the ship exposes; part of the page it sits on. */
    private void drawTurretPopup(Canvas c, long t) {
        int n = turretCount();
        if (n <= 0 || turretR[0][2] - turretR[0][0] < 2f) return;
        rr(c, turretR[0][0] - 10f, turretR[0][1] - 10f, turretR[n - 1][2] + 10f, turretR[n - 1][3] + 10f, 12f, C.al(C.BG, 240));
        for (int i = 0; i < n; i++) drawBtnAt(c, turret[i], turretR[i], t, false);
    }

    private void drawBtnAt(Canvas c, Btn b, float[] r, long t, boolean open) {
        float[] keep = new float[4];
        System.arraycopy(b.r, 0, keep, 0, 4);
        System.arraycopy(r, 0, b.r, 0, 4);
        drawBtn(c, b, t, open);
        System.arraycopy(keep, 0, b.r, 0, 4);
    }

    /**
     * Edit-mode side button: every swappable button is slightly shrunk and gets a softly lit mint
     * rim (like the vitals board's lifted style); the slot under the finger during a drag is
     * outlined with the same bright drop frame as the vitals board's drop target.
     */
    private void drawEditSlot(Canvas c, Btn b, float[] base, int slot, long t) {
        boolean hover = custDrag && custHoverSlot == slot;
        if (b.empty) {
            drawBtnAt(c, b, base, t, false);
            if (hover) {
                float cut = Math.min(18f, Math.min(base[2] - base[0], base[3] - base[1]) * 0.12f);
                dropFrame(c, base[0], base[1], base[2], base[3], cut);
            }
            return;
        }
        float[] keep = new float[4];
        System.arraycopy(b.r, 0, keep, 0, 4);
        float cx = (base[0] + base[2]) / 2f, cy = (base[1] + base[3]) / 2f;
        float w = (base[2] - base[0]) * CUST_SLOT_SCALE, h = (base[3] - base[1]) * CUST_SLOT_SCALE;
        float l = cx - w / 2f, tp = cy - h / 2f, r = cx + w / 2f, bt = cy + h / 2f;
        System.arraycopy(new float[]{l, tp, r, bt}, 0, b.r, 0, 4);
        drawBtn(c, b, t, false);
        System.arraycopy(keep, 0, b.r, 0, 4);
        float cut = Math.min(18f, Math.min(w, h) * 0.12f);
        if (hover) {
            dropFrame(c, l, tp, r, bt, cut);
        } else {
            bevel(c, l - 3f, tp - 3f, r + 3f, bt + 3f, cut + 2f, 0, C.al(C.MINT, 46), 5.5f);
            bevel(c, l - 0.8f, tp - 0.8f, r + 0.8f, bt + 0.8f, cut + 1f, 0, C.al(C.MINT, 170), 2.4f);
        }
    }

    private void drawStart(Canvas c, Snapshot s, long t) {
        float l = speedoR[0], tp = speedoR[1], r = speedoR[2], b = speedoR[3];
        boolean pressed = K_START.equals(pressedKey);
        boolean busy = bootStart > 0 && (t - bootStart) < BOOT_MS;
        float pulse = 0.5f + 0.5f * (float) Math.sin(t / 500.0);
        int fill = pressed ? C.al(C.HOT, 90) : C.al(C.HOT, (int) (34 + 26 * pulse));
        bevel(c, l, tp, r, b, 22f, fill, C.HOT, pressed ? 3.4f : 2.6f);
        brackets(c, l + 14f, tp + 14f, r - 14f, b - 14f, 20f, C.al(C.HOT, 180), 1.8f);
        float cx = (l + r) / 2f, cy = (tp + b) / 2f;
        float rad = Math.min(28f, (b - tp) * 0.24f);
        ring(c, cx - measure("一键启动", 30f, true, true) / 2f - rad - 22f, cy, rad, C.HOT, 3f);
        line(c, cx - measure("一键启动", 30f, true, true) / 2f - rad - 22f, cy - rad, cx - measure("一键启动", 30f, true, true) / 2f - rad - 22f, cy - rad * 0.2f, C.HOT, 3f);
        textC(c, "一键启动", cx + 14f, cy + 10f, 30f, C.CREAM, Paint.Align.CENTER, true);
        textM(c, busy ? "启动中" : "ONE-KEY START", cx + 14f, b - 16f, 12f, C.al(C.HOT, 235), Paint.Align.CENTER, true);
    }

    private void drawSpeedo(Canvas c, Snapshot s, long t) {
        float l = speedoR[0], tp = speedoR[1], r = speedoR[2], b = speedoR[3];
        boolean boost = s.hasBoost && s.boostEngaged;
        int stroke = boost ? C.HOT : C.al(C.LINE2, 230);
        bevel(c, l, tp, r, b, 22f, boost ? C.al(C.mix(C.PANEL, C.HOT, 0.14f), 240) : C.al(C.PANEL, 235), stroke, boost ? 3.2f : 2f);
        line(c, l + 24f, tp + 1.2f, l + 70f, tp + 1.2f, C.al(boost ? C.HOT : C.MINT, 225), 2.8f);

        String sp = s.hasSpeed ? num(s.speed, 0) : "—";
        float numSize = Math.min((b - tp) * 0.58f, 86f);
        float nw = measure(sp, numSize, true, true);
        float maxNumW = Math.max(120f, (r - l) * 0.42f);
        if (nw > maxNumW) { numSize *= maxNumW / nw; nw = measure(sp, numSize, true, true); }
        textM(c, "速度 SPEED", l + 24f, tp + 26f, 12f, C.al(C.DIM, 215), Paint.Align.LEFT, false);
        textC(c, sp, l + 24f, tp + (b - tp) * 0.70f, numSize, boost ? C.HOT : C.CREAM, Paint.Align.LEFT, true);
        textM(c, "m/s", l + 30f + nw, tp + (b - tp) * 0.70f, 20f, C.al(boost ? C.HOT : C.MINT, 235), Paint.Align.LEFT, true);

        // segmented bar
        float bx0 = l + 24f + Math.max(nw + 54f, (r - l) * 0.32f);
        float bx1 = r - 24f;
        float by = tp + (b - tp) * 0.52f;
        float cells = 34f;
        float cw = (bx1 - bx0) / cells;
        float max = Math.max(400f, s.speed * 1.25f);
        int lit = s.hasSpeed ? (int) Math.round(clamp01(s.speed / max) * cells) : 0;
        for (int i = 0; i < cells; i++) {
            float x = bx0 + i * cw;
            boolean on = i < lit;
            rr(c, x + 1.5f, by - 13f, x + cw - 1.5f, by + 13f, 2f,
                    on ? C.al(boost ? C.HOT : C.MINT, 235) : C.al(C.PANEL2, 210));
        }
        textM(c, boost ? "加力 BOOST" : (s.hasBoost ? Lang.f("推力 {0}", pct(s.boostOutput)) : "推力 —"), bx0, b - 18f, 12.5f,
                boost ? C.HOT : C.al(C.DIM, 225), Paint.Align.LEFT, true);
        textM(c, s.hasBoost ? Lang.f("加力储备 {0}", pct(s.boostReserves)) : "加力储备 —", bx1, b - 18f, 12.5f,
                s.hasBoost && s.boostCritical ? C.RED : C.al(C.DIM, 225), Paint.Align.RIGHT, true);

        if (boost) {
            // speed streaks: fast lines sweeping across the cluster
            float w = r - l;
            for (int i = 0; i < 16; i++) {
                float y = tp + 12f + i * ((b - tp - 24f) / 15f);
                float len = 46f + (i % 4) * 34f;
                float ph = ((t * (1.5f + (i % 3) * 0.5f) + i * 131f) % (w + len));
                float x = r - ph;
                int a = (int) (150 - (i % 5) * 18);
                line(c, x, y, x + len, y, C.al(C.HOT, a), 2f);
                line(c, x - len * 0.8f, y, x - 4f, y, C.al(C.HOT, a / 4), 2f);
            }
            float gx = l + ((t / 2.2f) % (w + 120f)) - 60f;
            line(c, gx, tp + 6f, gx, b - 6f, C.al(C.CREAM, 90), 3f);
            chevrons(c, bx1 - 26f, tp + 26f, 1, 3, 8f, C.al(C.HOT, 235), 3f);
        }
    }

    private void drawMissileBars(Canvas c, long t) {
        float a = 0.45f + 0.55f * (float) Math.abs(Math.sin(t / 170.0));
        rr(c, M, midT - 6f, W - M, midT, 0, C.al(C.ORANGE, 235 * a));
        rr(c, M, midB, W - M, midB + 6f, 0, C.al(C.ORANGE, 235 * a));
        textC(c, "导弹来袭", W / 2f, midT + 22f, 20f, C.al(C.ORANGE, 255 * a), Paint.Align.CENTER, true);
        ring(c, logoCx, logoCy, logoSize * 0.5f + 34f, C.al(C.ORANGE, 200 * a), 3f);
    }

    // ---- info around the emblem
    private void drawInfo(Canvas c, Snapshot s, long t, Panel pl, Panel pr, int pg) {
        drawPanel(c, panelLR, pl);
        drawPanel(c, panelRR, pr);

        float aT = aboveR[1], aB = aboveR[3], aCx = (aboveR[0] + aboveR[2]) / 2f;
        String title = s.shipName == null ? "" : s.shipName.replace("\n", "  ·  ");
        float ty = aT + (aB - aT) * 0.46f;
        textCShrink(c, title, aCx, ty, 27f, 17f, C.CREAM, Paint.Align.CENTER, true, logoSize + 60f);
        String subT = (s.shipMaker == null ? "" : s.shipMaker)
                + (s.shipClass == null || s.shipClass.isEmpty() ? "" : "  ·  " + s.shipClass);
        textMShrink(c, subT, aCx, ty + 22f, 12f, 8.5f, C.al(C.DIM, 225), Paint.Align.CENTER, false, logoSize + 60f);
        String shieldKind = s.shieldFaceCount() == 1 ? "泡泡盾" : (s.shieldFaceCount() == 2 ? "前后盾" : (s.shieldFaceCount() >= 4 ? "四面盾" : ""));
        if (!shieldKind.isEmpty() && s.powerOn()) {
            textMShrink(c, shieldKind, aCx, ty + 40f, 11.5f, 8.5f, C.al(C.SKY, 215), Paint.Align.CENTER, false, logoSize + 60f);
        }

        float bT = belowR[1], bB = belowR[3], bCx = (belowR[0] + belowR[2]) / 2f;
        float cy = bT + (bB - bT) * 0.42f;
        float tw = measure(pageCn[pg], 28f, true, true);
        float tw2 = measure(pageEn[pg], 13f, false, false);
        float x0 = bCx - (tw + 14f + tw2) / 2f;
        textC(c, pageCn[pg], x0, cy, 28f, C.CREAM, Paint.Align.LEFT, true);
        textM(c, pageEn[pg], x0 + tw + 14f, cy, 13f, C.al(C.DIM, 225), Paint.Align.LEFT, false);
        float dotGap = 26f, dx0 = bCx - dotGap * (PAGES - 1) / 2f;
        for (int i = 0; i < PAGES; i++) {
            boolean cur = i == pg;
            dot(c, dx0 + i * dotGap, cy + 24f, cur ? 6f : 3.6f, cur ? C.MINT : C.al(C.DIM2, 230));
        }
    }

    /** Shared flat info-panel header (title + English tag + rule with mint lead-in). Returns content top. */
    private float panelHeader(Canvas c, float[] r, String cn, String en) {
        float l = r[0] + 8f, rt = r[2] - 8f, tp = r[1] + 14f;
        textC(c, cn, l, tp + 24f, 24f, C.CREAM, Paint.Align.LEFT, true);
        float tw = measure(cn, 24f, true, true);
        textM(c, Lang.tEn(en), l + tw + 10f, tp + 22f, 13f, C.al(C.DIM, 205), Paint.Align.LEFT, false);
        line(c, l, tp + 36f, rt, tp + 36f, C.al(C.LINE2, 120), 1f);
        line(c, l, tp + 36f, l + 44f, tp + 36f, C.al(C.MINT, 225), 2.4f);
        return tp + 50f;
    }

    /** Shared label-left / value-right rows used by both the ship panels and the on-foot vitals panels. */
    private void panelRows(Canvas c, float l, float rt, float tp, float b, List<Row> rows) {
        int n = rows.size();
        if (n <= 0) return;
        float w = rt - l;
        float avail = b - tp;
        float rh = Math.min(avail / n, 68f * clamp(DH / BASE_H, 1f, 1.35f));
        float y0 = tp + Math.max(0f, (avail - rh * n) / 2f);
        float maxTxt = Math.max(40f, w - 8f);
        for (int i = 0; i < n; i++) {
            Row row = rows.get(i);
            float mid = y0 + i * rh + rh / 2f;
            float ts = Math.min(rh * 0.50f, 26f);
            String kTxt = Lang.t(row.k), vTxt = Lang.t(row.v);
            float kw = measureRaw(kTxt, ts, true, true), vw = measureRaw(vTxt, ts, true, true);
            // narrow panels (tablets / foldables / long translations): shrink label + value
            // together without an ellipsis, down to MIN_FONT and a final squeeze if needed —
            // every character of the information stays on screen
            for (int k = 0; k < 12 && kw + vw > maxTxt && ts > MIN_FONT && kw + vw > 0f; k++) {
                ts = Math.max(MIN_FONT, ts * maxTxt / (kw + vw) * 0.985f);
                kw = measureRaw(kTxt, ts, true, true); vw = measureRaw(vTxt, ts, true, true);
            }
            if (kw + vw > maxTxt && kw + vw > 0f) {
                ts = Math.max(5f, ts * maxTxt / (kw + vw) * 0.985f);
            }
            textC(c, kTxt, l, mid + ts * 0.36f, ts, C.al(C.CREAM, 232), Paint.Align.LEFT, true);
            textC(c, vTxt, rt, mid + ts * 0.36f, ts, row.col, Paint.Align.RIGHT, true);
            if (i < n - 1) line(c, l, y0 + (i + 1) * rh, rt, y0 + (i + 1) * rh, C.al(C.LINE, 150), 1f);
        }
    }

    private void drawPanel(Canvas c, float[] r, Panel p) {
        float l = r[0] + 8f, rt = r[2] - 8f, b = r[3] - 10f;
        float w = rt - l;
        float tp = panelHeader(c, r, p.cn, p.en);
        if (p.hero) {
            textM(c, p.heroLabel, l, tp + 4f, 14f, C.al(C.DIM, 220), Paint.Align.LEFT, false);
            float vs = Math.min(80f, w * 0.36f);
            textC(c, p.heroValue, l, tp + 22f + vs * 0.82f, vs, C.CREAM, Paint.Align.LEFT, true);
            float vw = measure(p.heroValue, vs, true, true);
            if (!p.heroUnit.isEmpty()) {
                textM(c, p.heroUnit, l + vw + 10f, tp + 22f + vs * 0.82f, 21f, C.al(C.MINT, 235), Paint.Align.LEFT, true);
            }
            tp += 22f + vs + 12f;
            line(c, l, tp, rt, tp, C.al(C.LINE2, 110), 1f);
            tp += 8f;
        }
        panelRows(c, l, rt, tp, b, p.rows);
    }

    // ---- on-foot vitals: same flat info-panel language as the ship pages, page-independent
    private Row vRow(String id, Snapshot s) {
        VVal v = vval(id, s);
        return new Row(v.label, v.has ? v.full : "—", v.has ? v.col : C.DIM2);
    }

    /** Left on-foot panel: heart rate + ECG + alert, prominent hydration, then the other readings. */
    private void drawPlayerPhys(Canvas c, float[] r, Snapshot s, long t) {
        float l = r[0] + 8f, rt = r[2] - 8f, b = r[3] - 10f;
        float w = rt - l;
        float tp = panelHeader(c, r, "生理数据", "PHYSIOLOGY");
        float avail = Math.max(120f, b - tp);
        float heartH = avail * 0.40f;
        float waterH = avail * 0.20f;
        float hb = tp + heartH;
        float wb = hb + waterH;

        // heart rate block: same ECG + alert behaviour as the former heart card, no card frame
        int alert = heartAlertCol(s);
        float blink = alert != 0 ? heartBlink(t) : 0f;
        int pc = alert != 0 ? C.lighten(alert, 0.24f) : C.lighten(C.PINK, 0.18f);
        if (alert != 0) {
            rr(c, l - 6f, tp - 2f, rt + 6f, hb, 10f, C.al(alert, (int) (24 + 36 * blink)));
            rrS(c, l - 6f, tp - 2f, rt + 6f, hb, 10f, C.al(C.lighten(alert, 0.2f), (int) (140 + 95 * blink)), 2f);
        }
        boolean hasH = s != null && s.hasHeart;
        float ls = clamp(heartH * 0.095f, 17f, 23f);
        float labelBase = tp + Math.max(24f, heartH * 0.125f);
        int labelCol = alert != 0 ? C.al(C.lighten(alert, 0.36f), 225 + (int) (30f * blink))
                : C.lighten(C.CREAM, 0.25f);
        textC(c, "心率", l + 2f, labelBase, ls, labelCol, Paint.Align.LEFT, true);
        textM(c, "HEART RATE", rt, labelBase - 2f, 12.5f,
                alert != 0 ? C.al(C.lighten(alert, 0.22f), 215) : C.al(C.lighten(C.DIM, 0.28f), 228),
                Paint.Align.RIGHT, false);
        float bigV = clamp(heartH * 0.34f, 44f, 76f);
        float baseY = tp + heartH * 0.47f;
        String num = hasH ? String.valueOf(Math.round(s.pHeart)) : "—";
        int numCol = alert != 0 ? C.al(C.lighten(alert, 0.30f), 220 + (int) (35f * blink))
                : (hasH ? pc : C.lighten(C.DIM, 0.1f));
        textC(c, num, l + 2f, baseY, bigV, numCol, Paint.Align.LEFT, true);
        if (hasH) {
            float nw = measureRaw(num, bigV, true, true);
            textM(c, "BPM", l + 2f + nw + 8f, baseY - 6f, clamp(bigV * 0.26f, 14f, 21f),
                    C.al(alert != 0 ? C.lighten(alert, 0.26f) : pc, 240), Paint.Align.LEFT, true);
        }
        float gy0 = tp + heartH * 0.55f, gy1 = hb - 12f;
        if (gy1 - gy0 > 18f) drawEcg(c, l + 2f, gy0, rt - 2f, gy1, s, hasH, t, pc, true, alert, blink);
        line(c, l, hb, rt, hb, C.al(C.LINE2, 110), 1f);

        // hydration block: deliberately prominent (secondary hero)
        boolean hasW = s != null && s.hasThirst && s.pThirstMax > 0f;
        float wf = hasW ? clamp01(s.pThirst / s.pThirstMax) : 0f;
        boolean lowW = hasW && wf < 0.25f;
        float wlabBase = hb + Math.max(22f, waterH * 0.24f);
        float wls = clamp(waterH * 0.22f, 18f, 23f);
        textC(c, "水分", l + 2f, wlabBase, wls, C.CREAM, Paint.Align.LEFT, true);
        float wtw = measure("水分", wls, true, true);
        textM(c, "HYDRATION", l + 2f + wtw + 10f, wlabBase - 2f, 12.5f, C.al(C.DIM, 220),
                Paint.Align.LEFT, false);
        String wv = hasW ? (Math.round(wf * 100f) + "%") : "—";
        float wvs = clamp(waterH * 0.44f, 34f, 46f);
        float wvalBase = hb + waterH * 0.80f;
        textC(c, wv, l + 2f, wvalBase, wvs, lowW ? C.RED : (hasW ? C.lighten(C.SKY, 0.25f) : C.DIM),
                Paint.Align.LEFT, true);
        float wnumW = measure(wv, wvs, true, true);
        float barL = Math.max(l + wnumW + 16f, l + w * 0.44f);
        if (barL > rt - 54f) barL = rt - 54f;
        float barMid = hb + waterH * 0.56f;
        segBar(c, barL, barMid - 7f, rt, barMid + 7f, 16, wf, lowW ? C.RED : C.SKY, hasW);
        line(c, l, wb, rt, wb, C.al(C.LINE2, 110), 1f);

        List<Row> rows = new ArrayList<>();
        rows.add(vRow("oxygen", s));
        rows.add(vRow("hunger", s));
        rows.add(vRow("bodytemp", s));
        rows.add(vRow("intox", s));
        panelRows(c, l, rt, wb + 4f, b, rows);
    }

    /** Right on-foot panel: environment readings in the same rows as the ship side panels. */
    private void drawPlayerEnv(Canvas c, float[] r, Snapshot s) {
        float l = r[0] + 8f, rt = r[2] - 8f, b = r[3] - 10f;
        float tp = panelHeader(c, r, "环境数据", "ENVIRONMENT");
        List<Row> rows = new ArrayList<>();
        rows.add(vRow("gravity", s));
        rows.add(vRow("pressure", s));
        rows.add(vRow("exttemp", s));
        rows.add(vRow("breath", s));
        rows.add(vRow("rad", s));
        panelRows(c, l, rt, tp, b, rows);
    }

    /**
     * Page-independent on-foot vitals: both side panels and the caption above the emblem. Drawn
     * outside the page cross-fade so the readings never fade or change when the emote page turns.
     */
    private void drawPlayerInfo(Canvas c, Snapshot s, long t) {
        drawPlayerPhys(c, panelLR, s, t);
        drawPlayerEnv(c, panelRR, s);
        float aT = aboveR[1], aB = aboveR[3], aCx = (aboveR[0] + aboveR[2]) / 2f;
        float ty = aT + (aB - aT) * 0.46f;
        textCShrink(c, "生命体征", aCx, ty, 27f, 17f, C.CREAM, Paint.Align.CENTER, true, logoSize + 60f);
        textMShrink(c, "VITALS · ON FOOT", aCx, ty + 22f, 12f, 8.5f, C.al(C.DIM, 225), Paint.Align.CENTER, false, logoSize + 60f);
    }

    // ---- notification bar: drawn once, above everything else (see drawNotifBar)

    private void drawCloseBtn(Canvas c, float[] r, String key, String label) {
        boolean pr = key.equals(pressedKey);
        bevel(c, r[0], r[1], r[2], r[3], 12f, pr ? C.al(C.PANEL2, 255) : C.al(C.PANEL2, 215), C.al(C.LINE2, 235), pr ? 2.6f : 1.8f);
        textC(c, label, (r[0] + r[2]) / 2f, r[1] + 44f, 22f, C.CREAM, Paint.Align.CENTER, true);
    }

    private static String typeCn(String id) {
        if ("action".equals(id)) return "操作反馈";
        Notif.Type t = Notif.type(id);
        return t == null ? id : t.cn;
    }

    // ---- notification settings (long-press the bar)
    private void drawNotifSettings(Canvas c, long t) {
        rr(c, 0, 0, W, DH, 0, C.al(C.BG, 246));
        textC(c, "通知设置", M + 40f, M + 62f, 34f, C.CREAM, Paint.Align.LEFT, true);
        textM(c, "点击开关 · 只推送选中的类型", M + 40f + measure("通知设置", 34f, true, true) + 18f,
                M + 58f, 14f, C.al(C.DIM, 225), Paint.Align.LEFT, false);
        drawCloseBtn(c, setCloseR, K_SET_CLOSE, "关闭");

        for (int i = 0; i < Notif.TYPES.length; i++) {
            Notif.Type ty = Notif.TYPES[i];
            float[] r = settingRowRect(i);
            boolean on = notifOn.contains(ty.id);
            boolean pr = ("ntog:" + ty.id).equals(pressedKey);
            bevel(c, r[0], r[1], r[2], r[3], 12f, pr ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 235),
                    on ? C.al(C.MINT, 200) : C.al(C.LINE2, 190), on ? 2f : 1.4f);
            textCShrink(c, ty.cn, r[0] + 16f, r[1] + 41f, 20f, 13f,
                    on ? C.CREAM : C.al(C.DIM, 235), Paint.Align.LEFT, true, (r[2] - r[0]) - 84f);
            // square toggle
            float bx = r[2] - 56f, by = r[1] + 11f, bs = 42f;
            rr(c, bx, by, bx + bs, by + bs, 5f, on ? C.al(C.MINT, 235) : C.al(C.PANEL2, 235));
            rrS(c, bx, by, bx + bs, by + bs, 5f, on ? C.lighten(C.MINT, 0.3f) : C.al(C.LINE2, 220), 2f);
            if (on) line(c, bx + 11f, by + 22f, bx + 18f, by + 29f, C.BG, 4f);
            if (on) line(c, bx + 18f, by + 29f, bx + 31f, by + 13f, C.BG, 4f);
        }
    }

    // ---- game link panel: type the telemetry passphrase (and bridge address) straight into the slot
    private void drawLinkPanel(Canvas c, Snapshot s, long t) {
        rr(c, 0f, 0f, W, DH, 0f, C.al(C.BG, 208));
        float l = ovR[0], tp = ovR[1], r = ovR[2], b = ovR[3];
        bevel(c, l, tp, r, b, 22f, C.al(C.PANEL, 252), C.al(C.LINE2, 235), 2f);
        brackets(c, l + 14f, tp + 14f, r - 14f, b - 14f, 22f, C.al(C.MINT, 170), 1.6f);
        line(c, l + 30f, tp + 1.2f, l + 92f, tp + 1.2f, C.al(C.MINT, 225), 3f);

        textC(c, "游戏连接", l + 36f, tp + 64f, 34f, C.CREAM, Paint.Align.LEFT, true);
        textM(c, "GAME LINK", l + 36f + measure("游戏连接", 34f, true, true) + 16f, tp + 60f, 14f,
                C.al(C.DIM, 220), Paint.Align.LEFT, false);

        String bs = s == null ? "none" : s.bridgeStatus;
        String bsCn = "live".equals(bs) ? "已连接" : "stale".equals(bs) ? "数据停更"
                : "auth_error".equals(bs) ? "口令被拒" : "offline".equals(bs) ? "离线" : "等待连接";
        int bsCol = "live".equals(bs) ? C.MINT : "auth_error".equals(bs) ? C.RED
                : ("stale".equals(bs) || "offline".equals(bs)) ? C.HOT : C.DIM;
        String ship = s != null && s.hasVehicle && s.shipName != null ? s.shipName.replace("\n", " ") : "";
        dot(c, l + 44f, tp + 108f, 6f, bsCol);
        textMShrink(c, Lang.f("状态 {0}", Lang.t(bsCn)) + (ship.isEmpty() ? "" : "  ·  " + ship),
                l + 62f, tp + 114f, 15f, 10f, C.al(C.CREAM, 230), Paint.Align.LEFT, false, r - l - 90f);
        textM(c, "填这台电脑的遥测口令即可控制它的星际公民；另一台电脑请同时改桥接地址",
                l + 36f, tp + 148f, 14f, C.al(C.DIM, 230), Paint.Align.LEFT, false);

        boolean pr = K_CLOSE.equals(pressedKey);
        bevel(c, ovCloseR[0], ovCloseR[1], ovCloseR[2], ovCloseR[3], 12f,
                pr ? C.al(C.PANEL2, 255) : C.al(C.PANEL2, 215), C.al(C.LINE2, 235), pr ? 2.6f : 1.8f);
        textC(c, "关闭", (ovCloseR[0] + ovCloseR[2]) / 2f, ovCloseR[1] + 46f, 24f, C.CREAM, Paint.Align.CENTER, true);

        for (int i = 0; i < LINK_FIELDS.length; i++) {
            float[] fr = ovFieldR[i];
            boolean editing = LINK_FIELDS[i].equals(inputField);
            boolean p = ("field:" + LINK_FIELDS[i]).equals(pressedKey) || editing;
            bevel(c, fr[0], fr[1], fr[2], fr[3], 14f, p ? C.al(C.PANEL2, 255) : C.al(C.PANEL2, 228),
                    p ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 230), p ? 2.8f : 1.8f);
            line(c, fr[0] + 18f, fr[1] + 1.2f, fr[0] + 56f, fr[1] + 1.2f, C.al(C.MINT, 215), 2.6f);
            textC(c, LINK_CN[i], fr[0] + 22f, fr[1] + 50f, 26f, C.CREAM, Paint.Align.LEFT, true);
            textM(c, LINK_EN[i], fr[2] - 22f, fr[1] + 48f, 12f, C.al(C.DIM, 205), Paint.Align.RIGHT, false);

            String val = editing ? inputText : (i == 0 ? linkHost : i == 1 ? linkPass : linkToken);
            if (val == null) val = "";
            boolean secret = i >= 1 && !editing;
            String shown = val;
            if (secret) {
                StringBuilder sb = new StringBuilder();
                for (int k = 0; k < Math.min(val.length(), 26); k++) sb.append('•');
                shown = val.isEmpty() ? (i == 1 ? "点击输入口令" : "点击输入配对码") : sb.toString();
            } else if (val.isEmpty()) {
                shown = i == 0 ? "点击输入桥接地址"
                        : i == 1 ? "点击输入口令（留空 = 本机配置）" : "点击输入配对码";
            }
            boolean placeholder = shown.startsWith("点击输入");
            float fMax = fr[2] - fr[0] - 46f;
            String draw = Lang.t(shown);
            float fsz = squeeze(draw, fitSize(draw, 26f, 16f, true, true, fMax), true, true, fMax);
            textC(c, draw, fr[0] + 22f, fr[1] + 94f, fsz,
                    placeholder ? C.al(C.DIM, 235) : C.al(C.MINT, 245), Paint.Align.LEFT, true);
            if (editing && ((t / 500) % 2 == 0)) {
                float cx = fr[0] + 22f + measureRaw(draw, fsz, true, true) + 5f;
                line(c, cx, fr[1] + 68f, cx, fr[1] + 100f, C.CREAM, 3f);
            }
        }

        boolean pa = K_APPLY.equals(pressedKey);
        float[] ar = ovApplyR;
        bevel(c, ar[0], ar[1], ar[2], ar[3], 16f, pa ? C.al(C.MINT, 95) : C.al(C.MINT, 42),
                C.lighten(C.MINT, 0.2f), pa ? 3.2f : 2.4f);
        textC(c, "连接并保存口令", (ar[0] + ar[2]) / 2f, ar[1] + 64f, 32f, C.CREAM, Paint.Align.CENTER, true);

        textMShrink(c, "非官方工具 · 与 RSI / CIG 无关", (l + r) / 2f, b - 24f, 13f, 10f,
                C.al(C.DIM, 200), Paint.Align.CENTER, false, r - l - 72f);
    }

    // ---- player (on foot) mode
    /** Page-specific on-foot part: the 8 emote side buttons (left 1-4, right 5-8) and page indicator. */
    private void drawEmoteGrid(Canvas c, Snapshot s, long t, List<Btn> emotes, int pp) {
        for (Btn b : emotes) drawEmoteBtn(c, b, t);

        // page indicator below the emblem, in the same style as the ship's below-centre caption
        float bT = belowR[1], bB = belowR[3], bCx = (belowR[0] + belowR[2]) / 2f;
        float cy = bT + (bB - bT) * 0.42f;
        int pages = playerPages();
        String pg = pp == 0 ? "收藏" : Lang.f("第 {0} / {1} 页", pp + 1, pages);
        String en = pp == 0 ? ("FAVOURITES  ★ " + favorites.size() + " / " + FAV_MAX) : "PAGE";
        float maxW = belowR[2] - belowR[0] - 16f;
        float tw = measure(pg, 28f, true, true);
        float ew = measureRaw(en, 13f, false, false);
        if (tw + 14f + ew > maxW && tw + ew > 0f) {
            float k = (maxW - 14f) / (tw + ew);
            tw *= k; ew *= k;
        }
        float x0 = bCx - (tw + 14f + ew) / 2f;
        textCShrink(c, pg, x0, cy, 28f, 12f, C.CREAM, Paint.Align.LEFT, true, tw + 2f);
        textMShrink(c, en, x0 + tw + 14f, cy, 13f, 8f, C.al(C.DIM, 225), Paint.Align.LEFT, false, ew + 2f);
        float dotGap = 26f, dx0 = bCx - dotGap * (pages - 1) / 2f;
        for (int i = 0; i < pages; i++) {
            dot(c, dx0 + i * dotGap, cy + 24f, i == pp ? 6f : 3.6f, i == pp ? C.MINT : C.al(C.DIM2, 230));
        }
    }

    /** One emote button: identical bevel / typography / alert tint as the ship side buttons, plus a ★ when favourited. */
    private void drawEmoteBtn(Canvas c, Btn b, long t) {
        float l = b.r[0], tp = b.r[1], r = b.r[2], bt = b.r[3];
        if (r - l < 2f) return;
        boolean pressed = ("emote:" + b.id).equals(pressedKey) && !dragging;
        boolean dragged = dragging && b.id.equals(dragId);
        boolean hover = dragging && !dragged && dragHoverEmote != null && dragHoverEmote.equals(b.id);
        boolean fav = favorites.contains(b.id);
        float cut = Math.min(18f, Math.min(r - l, bt - tp) * 0.12f);
        int fill, stroke, textCol, enCol;
        float sw;
        if (!b.available) {
            fill = C.al(C.PANEL, 150); stroke = C.al(C.LINE, 190); sw = 1.4f;
        } else if (dragged) {
            // the held emote leaves a darkened, empty-looking slot behind while the ghost follows the finger
            fill = C.al(C.BG, 120); stroke = C.al(C.LINE2, 120); sw = 1.4f;
        } else if (pressed) {
            fill = C.al(C.lighten(C.PANEL2, 0.12f), 255); stroke = C.lighten(C.MINT, 0.2f); sw = 2.6f;
        } else if (hover) {
            fill = C.al(C.lighten(C.PANEL2, 0.18f), 250); stroke = C.lighten(C.MINT, 0.35f); sw = 2.8f;
        } else {
            fill = C.al(C.lighten(C.PANEL2, 0.06f), 215);
            stroke = fav ? C.al(C.MINT, 238) : C.al(C.LINE2, 230);
            sw = fav ? 2.2f : 1.8f;
        }
        textCol = !b.available ? C.DIM2 : (dragged ? C.al(C.DIM, 150) : C.CREAM);
        enCol = !b.available ? C.al(C.DIM2, 185) : (dragged ? C.al(C.DIM, 120) : C.al(C.DIM, 195));
        // overall alert tint (same proximity breathing as drawBtn), kept for the player mode too
        int tintLvl = curAlert != ALERT_NONE ? curAlert : alertPrev;
        float tintA = curAlert != ALERT_NONE ? alertAlpha : (alertPrev != ALERT_NONE ? alertPrevAlpha : 0f);
        if (tintLvl != ALERT_NONE && tintA > 0.004f && !dragged && b.available) {
            float prox = 1f - clamp01(Math.abs((l + r) / 2f - W / 2f) / (W / 2f));
            float blink = alertBeat(t, tintLvl);
            float k = (0.20f + 0.50f * prox) * (0.50f + 0.50f * blink) * tintA;
            int ac = alertColor(tintLvl);
            fill = C.mix(fill, ac, k * 0.32f);
            stroke = C.mix(stroke, ac, k);
            textCol = C.mix(textCol, ac, k * 0.45f);
            enCol = C.mix(enCol, ac, k * 0.45f);
        }
        bevel(c, l, tp, r, bt, cut, fill, stroke, sw);
        line(c, l + cut + 6f, tp + 7f, l + cut + 24f, tp + 7f, C.al(stroke, 150), 1.5f);
        line(c, r - cut - 6f, bt - 7f, r - cut - 24f, bt - 7f, C.al(stroke, 150), 1.5f);
        if (fav) line(c, l + cut + 6f, tp + 1.3f, l + cut + 38f, tp + 1.3f, C.al(dragged ? C.LINE2 : C.MINT, 235), 2.6f);
        if (pressed) rrS(c, l + 4f, tp + 4f, r - 4f, bt - 4f, cut * 0.6f, C.al(C.CREAM, 190), 2f);

        float cx = (l + r) / 2f, w = r - l, h = bt - tp;
        float ls = Math.min(w * 0.115f, Math.min(h * 0.30f, 40f));
        float enS = Math.min(w * 0.045f, 14f);
        textCShrink(c, b.cn, cx, tp + h * 0.52f, ls, ls * 0.64f, textCol, Paint.Align.CENTER, true, w - 20f);
        textMShrink(c, Lang.tEn(b.en), cx, bt - 12f, enS, enS * 0.74f, enCol, Paint.Align.CENTER, false, w - 18f);
        if (fav) {
            textC(c, "★", r - cut - 15f, tp + 24f, 17f, C.al(dragged ? C.LINE2 : C.MINT, dragged ? 150 : 240),
                    Paint.Align.CENTER, true);
        }
        if (hover) dropFrame(c, l, tp, r, bt, cut);
    }

    /** Page-independent body: the three custom on-foot action keys along the bottom row. */
    private void drawPlayerBody(Canvas c, Snapshot s, long t) {
        boolean edit = custOpen && custMode == MODE_PLAYER;
        for (int i = 0; i < playerBtns.size() && i < PLAYER_SLOTS; i++) {
            Btn b = playerBtns.get(i);
            if (edit) { drawEditSlot(c, b, playerBtnR[i], i, t); continue; }
            if (dragging && dragId != null && i == 1) { drawHealthDropHint(c, t); continue; }
            drawBtnAt(c, b, playerBtnR[i], t, false);
        }
    }
    /**
     * Ship-style frame for a player-mode card: cut corners, corner ticks and a coloured accent line —
     * the same visual language as the cockpit buttons. {@code hover} outlines the card as the current
     * drop target (only while something is being dragged, gone the moment the finger lifts) and
     * {@code lifted} dims the item that is being held.
     */
    private void cardFrame(Canvas c, float l, float tp, float rt, float b, int accent,
                           boolean pressed, boolean lifted, boolean hover) {
        cardFrame(c, l, tp, rt, b, accent, pressed, lifted, hover, 0, 0f);
    }

    /**
     * Same frame with an optional heart-rate alert wash ({@code alert} != 0): the card background
     * turns dark yellow / dark red, the rim and outer glow highlight and blink with {@code blink}
     * (0..1), and the top accent line follows the alert colour.
     */
    private void cardFrame(Canvas c, float l, float tp, float rt, float b, int accent,
                           boolean pressed, boolean lifted, boolean hover, int alert, float blink) {
        float cut = Math.min(20f, Math.min(rt - l, b - tp) * 0.14f);
        int fill, stroke;
        float sw;
        if (alert != 0) {
            fill = C.al(C.mix(C.PANEL, alert, 0.26f + 0.12f * blink), 238);
            stroke = C.al(C.mix(C.lighten(alert, 0.22f), C.CREAM, 0.18f * blink), 190 + (int) (65f * blink));
            sw = 2.2f + 1.2f * blink;
            if (lifted) fill = C.al(C.mix(C.PANEL, alert, 0.16f + 0.08f * blink), 175);
            bevel(c, l - 4f, tp - 4f, rt + 4f, b + 4f, cut + 3f, 0,
                    C.al(alert, 38 + (int) (62f * blink)), 6f + 4f * blink);
        } else {
            fill = pressed ? C.al(C.lighten(C.PANEL2, 0.14f), 255) : C.al(C.lighten(C.PANEL2, 0.06f), 236);
            stroke = pressed ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 232);
            sw = pressed ? 2.6f : 1.8f;
            if (lifted) { fill = C.al(C.PANEL, 140); stroke = C.al(C.MINT, 130); sw = 1.6f; }
        }
        bevel(c, l, tp, rt, b, cut, fill, stroke, sw);
        line(c, l + cut + 6f, tp + 1.3f, l + cut + 34f, tp + 1.3f,
                alert != 0 ? C.al(alert, 200 + (int) (55f * blink)) : C.al(accent, 235),
                alert != 0 ? 3.4f + 0.8f * blink : 2.8f);
        line(c, l + cut + 6f, tp + 8f, l + cut + 24f, tp + 8f, C.al(stroke, 150), 1.5f);
        line(c, rt - cut - 6f, b - 8f, rt - cut - 24f, b - 8f, C.al(stroke, 150), 1.5f);
        if (pressed && alert == 0) rrS(c, l + 4f, tp + 4f, rt - 4f, b - 4f, cut * 0.6f, C.al(C.CREAM, 190), 2f);
        if (hover) dropFrame(c, l, tp, rt, b, cut);
    }

    /** Heart-rate alert colour: red at 170+, yellow at 95+, 0 = normal. */
    private static int heartAlertCol(Snapshot s) {
        if (s == null || !s.hasHeart) return 0;
        if (s.pHeart >= 170f) return C.RED;
        if (s.pHeart >= 95f) return C.YELLOW;
        return 0;
    }

    /** Soft blink used by the heart-rate alert (0..1). */
    private static float heartBlink(long t) {
        return 0.5f + 0.5f * (float) Math.sin(t / 150.0);
    }

    /** Drop-target outline: bright rim, soft outer glow and inner brackets. */
    private void dropFrame(Canvas c, float l, float tp, float rt, float b, float cut) {
        bevel(c, l - 5f, tp - 5f, rt + 5f, b + 5f, cut + 4f, 0, C.al(C.MINT, 60), 11f);
        bevel(c, l - 2f, tp - 2f, rt + 2f, b + 2f, cut + 2f, 0, C.lighten(C.MINT, 0.45f), 4.2f);
        brackets(c, l + 8f, tp + 8f, rt - 8f, b - 8f, Math.min(18f, (b - tp) * 0.2f), C.al(C.CREAM, 215), 2f);
    }

    /** Segmented level bar — the same look as the ship's speed bar. */
    private void segBar(Canvas c, float x0, float y0, float x1, float y1, int cells, float frac, int col, boolean has) {
        float cw = (x1 - x0) / cells;
        int lit = has ? Math.round(clamp01(frac) * cells) : 0;
        float rad = Math.min(2f, (y1 - y0) * 0.3f);
        for (int i = 0; i < cells; i++) {
            float x = x0 + i * cw;
            rr(c, x + 1.3f, y0, x + cw - 1.3f, y1, rad, i < lit ? C.al(col, 240) : C.al(C.PANEL2, 220));
        }
    }

    /** One of the two cards flanking the health box: water, hunger, or a board reading. */
    private void drawVitalSlot(Canvas c, float[] r, String id, Snapshot s, int loc, long t) {
        boolean pressed = !vitalsDrag && (loc == LOC_CARD0 ? K_VWATER : K_VHUNGER).equals(pressedKey);
        boolean lifted = vitalsDrag && vitalDragLoc == loc;
        boolean hover = vitalsDrag && vitalHover == loc;
        if (V_THIRST.equals(id)) {
            drawVital(c, r, "水分", "HYDRATION", s != null && s.hasThirst,
                    s != null ? s.pThirst : 0f, s != null ? s.pThirstMax : 0f, C.SKY, pressed, lifted, hover);
        } else if (V_HUNGER.equals(id)) {
            drawVital(c, r, "饥饿", "HUNGER", s != null && s.hasHunger,
                    s != null ? s.pHunger : 0f, s != null ? s.pHungerMax : 0f, C.HOT, pressed, lifted, hover);
        } else if ("heart".equals(id)) {
            drawHeartCard(c, r, s, t, pressed, lifted, hover);
        } else {
            drawVitalInfoSlot(c, r, id, s, pressed, lifted, hover);
        }
    }

    /** Heart reading on one of the two bottom cards: heart tile content, ECG trace and alert state. */
    private void drawHeartCard(Canvas c, float[] r, Snapshot s, long t,
                               boolean pressed, boolean lifted, boolean hover) {
        int alert = heartAlertCol(s);
        float blink = alert != 0 ? heartBlink(t) : 0f;
        cardFrame(c, r[0], r[1], r[2], r[3], alert != 0 ? alert : C.PINK,
                pressed, lifted, hover, alert, blink);
        drawHeartTile(c, r[0], r[1], r[2], r[3], s, t, alert, blink);
    }

    /** A bottom card holding a board reading instead of water / hunger. */
    private void drawVitalInfoSlot(Canvas c, float[] r, String id, Snapshot s,
                                   boolean pressed, boolean lifted, boolean hover) {
        VVal v = vval(id, s);
        float l = r[0], tp = r[1], rt = r[2], b = r[3], w = rt - l, h = b - tp;
        cardFrame(c, l, tp, rt, b, v.has ? v.col : C.DIM, pressed, lifted, hover);
        float ls = Math.min(h * 0.24f, 27f);
        textCShrink(c, v.label, l + 22f, tp + h * 0.36f, ls, 14f, C.CREAM, Paint.Align.LEFT, true, w * 0.46f);
        textMShrink(c, v.en, l + 22f, b - 14f, 11.5f, 8f, C.al(C.DIM, 215), Paint.Align.LEFT, false, w * 0.6f);
        float valMax = Math.max(40f, w * 0.52f);
        textCShrink(c, v.full, rt - 22f, tp + h * 0.40f, Math.min(h * 0.27f, 30f), 14f,
                v.has ? v.col : C.DIM, Paint.Align.RIGHT, true, valMax);
        if (!v.has) textM(c, "遥测未提供", rt - 22f, b - 14f, 11.5f, C.al(C.DIM2, 240), Paint.Align.RIGHT, false);
    }

    /** All live readings, shared by the board tiles and the two side cards. */
    private static VVal vval(String id, Snapshot s) {
        VVal v = new VVal();
        for (String[] e : VITAL_INFO) if (e[0].equals(id)) { v.label = e[1]; v.en = e[2]; break; }
        boolean live = s != null && s.hasFrame;
        if (V_THIRST.equals(id)) {
            v.label = "水分"; v.en = "HYDRATION";
            if (live && s.hasThirst) {
                float f = s.pThirstMax > 0f ? clamp01(s.pThirst / s.pThirstMax) : 0f;
                v.has = true;
                v.value = String.valueOf(Math.round(f * 100f));
                v.unit = "%";
                v.full = v.value + "%";
                v.col = f < 0.25f ? C.RED : C.SKY;
            }
        } else if (V_HUNGER.equals(id)) {
            v.label = "饥饿"; v.en = "HUNGER";
            if (live && s.hasHunger) {
                float f = s.pHungerMax > 0f ? clamp01(s.pHunger / s.pHungerMax) : 0f;
                v.has = true;
                v.value = String.valueOf(Math.round(f * 100f));
                v.unit = "%";
                v.full = v.value + "%";
                v.col = f < 0.25f ? C.RED : C.HOT;
            }
        } else if ("heart".equals(id)) {
            if (live && s.hasHeart) {
                v.has = true;
                v.value = String.valueOf(Math.round(s.pHeart));
                v.unit = "BPM";
                v.full = v.value + " BPM";
                v.col = C.PINK;
            }
        } else if ("oxygen".equals(id)) {
            if (live && s.hasOxygen && s.pOxygenMax > 0f) {
                float f = clamp01(s.pOxygen / s.pOxygenMax);
                v.has = true;
                v.value = String.valueOf(Math.round(f * 100f));
                v.unit = "%";
                v.full = v.value + "%";
                v.col = f < 0.30f ? C.RED : (f < 0.55f ? C.HOT : C.MINT);
            }
        } else if ("bodytemp".equals(id)) {
            if (live && s.hasBodyTemp) {
                v.has = true;
                v.value = String.format(Locale.US, "%.1f", s.pTemp);
                v.unit = "°C";
                v.full = v.value + "°C";
                v.col = (s.pTemp < 35f || s.pTemp > 38.5f) ? C.RED : ((s.pTemp < 35.5f || s.pTemp > 38f) ? C.HOT : C.LIME);
            }
        } else if ("gravity".equals(id)) {
            if (live && s.hasGravity) {
                v.has = true;
                v.value = String.format(Locale.US, "%.2f", s.pGravity);
                v.unit = "G";
                v.full = v.value + " G";
                v.col = C.SKY;
            }
        } else if ("pressure".equals(id)) {
            if (live && s.hasPressure) {
                v.has = true;
                v.value = String.format(Locale.US, "%.2f", s.pPressure);
                v.unit = "atm";
                v.full = v.value + " atm";
                v.col = s.pPressure < 0.1f ? C.HOT : C.SKY;
            }
        } else if ("intox".equals(id)) {
            if (live && s.hasIntox) {
                int lv = Math.max(0, Math.min(3, s.pIntox));
                String[] state = {"清醒", "轻醉", "醉酒", "过量"};
                int[] cols = {C.LIME, C.YELLOW, C.ORANGE, C.RED};
                v.has = true;
                v.value = Lang.f("{0} 级", lv);
                v.unit = state[lv];
                v.full = Lang.f("{0} 级 · {1}", lv, Lang.t(state[lv]));
                v.col = cols[lv];
            }
        } else if ("rad".equals(id)) {
            if (live && s.hasEnvRad) {
                v.has = true;
                v.value = String.format(Locale.US, "%.3f", s.envRad);
                v.unit = "";
                v.full = v.value;
                v.col = s.envRad >= 1.5f ? C.RED : (s.envRad >= 0.7f ? C.ORANGE : (s.envRad >= 0.3f ? C.HOT : C.LIME));
            }
        } else if ("exttemp".equals(id)) {
            if (live && s.hasEnvTemp) {
                v.has = true;
                v.value = String.format(Locale.US, "%.1f", s.envTemp);
                v.unit = "°C";
                v.full = v.value + "°C";
                v.col = (s.envTemp < -20f || s.envTemp > 40f) ? C.HOT : C.SKY;
            }
        } else if ("breath".equals(id)) {
            if (live && s.hasEnvBreath) {
                v.has = true;
                v.value = s.envBreathable ? "是" : "否";
                v.unit = "";
                v.full = v.value;
                v.col = s.envBreathable ? C.LIME : C.RED;
            }
        }
        if (v.has && "intox".equals(id)) return v;   // already formatted with its state
        if (v.has && !v.unit.isEmpty()) {
            boolean tight = v.unit.equals("%") || v.unit.startsWith("°");
            v.full = v.value + (tight ? "" : " ") + v.unit;
        } else {
            v.full = v.value;
        }
        return v;
    }

    /** Full vitals board: same frame as the customiser, translucent so the emote grid stays hinted underneath. */
    private void drawVitalsPanel(Canvas c, Snapshot s, long t) {
        float a = clamp01((t - vitalsAt) / 150f);
        boolean lay = layer(c, a);
        float l = vitalsPanelR[0], tp = vitalsPanelR[1], r = vitalsPanelR[2], b = vitalsPanelR[3];
        int cream = C.lighten(C.CREAM, 0.35f);

        // soft drop shadow + translucent blue-glass body
        rr(c, l - 5f, tp - 4f, r + 5f, b + 6f, 28f, C.al(C.BG, 95));
        rr(c, l, tp, r, b, 24f, C.al(C.mix(C.BG, C.PANEL2, 0.36f), 212));
        rrS(c, l, tp, r, b, 24f, C.al(C.lighten(C.LINE2, 0.28f), 230), 2f);
        brackets(c, l + 12f, tp + 12f, r - 12f, b - 12f, 20f, C.al(C.lighten(C.MINT, 0.18f), 195), 1.8f);
        line(c, l + 26f, tp + 1.4f, l + 96f, tp + 1.4f, C.al(C.lighten(C.MINT, 0.22f), 240), 3.2f);

        // header: title + English tag on the left, fold hint on the right
        textC(c, "生命体征", l + 26f, tp + 45f, 32f, cream, Paint.Align.LEFT, true);
        float tw = measure("生命体征", 32f, true, true);
        textM(c, "VITALS", l + 26f + tw + 15f, tp + 42f, 13.5f, C.al(C.lighten(C.DIM, 0.3f), 235), Paint.Align.LEFT, false);
        textM(c, "点击生命值收起", r - 22f, tp + 38f, 14f, C.al(C.lighten(C.DIM, 0.3f), 230), Paint.Align.RIGHT, false);

        // the nine positions — each tile shows whatever indicator currently sits there
        for (int pos = 0; pos < boardSlot.length; pos++) {
            float[] q = vitalTileR[pos];
            if (q[2] <= q[0]) continue;
            drawVitalTile(c, pos, boardSlot[pos], q, s, t);
        }

        // footer: hint + reset
        float fl = vitalsFootR[0], ft = vitalsFootR[1], fr = vitalsFootR[2];
        boolean reset = !vitalsDefault();
        float end = reset ? vitalResetR[0] - 14f : fr;
        textMShrink(c, "长按任意信息块或左右卡片，拖到另一处即可互换", fl + 4f, ft + 24f, 14f, 9f,
                C.al(C.lighten(C.DIM, 0.3f), 235), Paint.Align.LEFT, false, Math.max(60f, end - fl - 8f));
        if (reset) {
            boolean pr = K_VRESET.equals(pressedKey);
            bevel(c, vitalResetR[0], vitalResetR[1], vitalResetR[2], vitalResetR[3], 10f,
                    pr ? C.al(C.lighten(C.PANEL2, 0.24f), 255) : C.al(C.lighten(C.PANEL2, 0.14f), 238),
                    C.al(pr ? C.lighten(C.MINT, 0.25f) : C.lighten(C.LINE2, 0.3f), 230), pr ? 2.2f : 1.6f);
            textC(c, "还原默认", (vitalResetR[0] + vitalResetR[2]) / 2f, ft + 24f, 14.5f,
                    pr ? cream : C.al(C.lighten(C.DIM, 0.35f), 245), Paint.Align.CENTER, true);
        }

        // floating ghost of the item being dragged — no wobble, the target outline is the feedback.
        // It rides above the finger so the highlighted drop target underneath stays readable.
        if (vitalsDrag && vitalDragLoc >= 0) {
            String lab = labelOf(locId(vitalDragLoc));
            float gw = 220f, gh = 82f;
            float x = clamp(vitalDragX - gw / 2f, 0f, W - gw);
            float y = clamp(vitalDragY - gh - 34f, 0f, DH - gh);
            bevel(c, x, y, x + gw, y + gh, 16f, C.al(C.lighten(C.MINT, 0.12f), 120), C.lighten(C.MINT, 0.4f), 3f);
            float ls = squeeze(Lang.t(lab), fitSize(lab, 28f, 17f, true, true, gw - 24f), true, true, gw - 24f);
            textC(c, lab, x + gw / 2f, y + gh * 0.62f, ls, cream, Paint.Align.CENTER, true);
        }
        if (lay) c.restore();
    }

    /** One reading tile on the board; sizes follow the tile height. */
    private void drawVitalTile(Canvas c, int pos, String id, float[] base, Snapshot s, long t) {
        float l = base[0], rt = base[2], tp = base[1], b = base[3], w = rt - l, h = b - tp;
        boolean pressed = !vitalsDrag && (K_VTILE + pos).equals(pressedKey);
        boolean lifted = vitalsDrag && vitalDragLoc == pos;
        boolean hover = vitalsDrag && vitalHover == pos;
        boolean heart = "heart".equals(id);
        if (heart) {
            int alert = heartAlertCol(s);
            float blink = alert != 0 ? heartBlink(t) : 0f;
            cardFrame(c, l, tp, rt, b, alert != 0 ? alert : C.PINK, pressed, lifted, hover, alert, blink);
            drawHeartTile(c, l, tp, rt, b, s, t, alert, blink);
            return;
        }
        VVal v = vval(id, s);
        cardFrame(c, l, tp, rt, b, v.has ? v.col : C.DIM, pressed, lifted, hover);

        int col = v.has ? C.lighten(v.col, 0.18f) : C.lighten(C.DIM, 0.1f);
        float ls = clamp(h * 0.145f, 18f, 27f);
        float labelY = tp + Math.max(27f, ls + 8f);
        textCShrink(c, v.label, l + 16f, labelY, ls, 12f, C.lighten(C.CREAM, 0.25f),
                Paint.Align.LEFT, true, w * 0.62f);
        float enS = clamp(h * 0.075f, 10.5f, 13.5f);
        textMShrink(c, v.en, rt - 14f, tp + Math.max(21f, ls * 0.82f + 2f), enS, 8f,
                C.al(C.lighten(C.DIM, 0.28f), 228), Paint.Align.RIGHT, false, w * 0.46f);

        float unitSz = clamp(h * 0.115f, 13f, 23f);
        float unitW = v.unit.isEmpty() ? 0f : measure(v.unit, unitSz, true, false);
        float maxV = Math.max(28f, w - 32f - unitW - (unitW > 0f ? 9f : 0f));
        float vs = clamp(h * 0.36f, 28f, 58f);
        vs = squeeze(Lang.t(v.value), fitSize(v.value, vs, 18f, true, true, maxV), true, true, maxV);
        float baseY = b - Math.max(15f, h * 0.16f);
        textC(c, v.value, l + 16f, baseY, vs, col, Paint.Align.LEFT, true);
        float vw = measureRaw(Lang.t(v.value), vs, true, true);
        if (!v.unit.isEmpty()) {
            float ur = rt - 16f;
            float maxU = Math.max(20f, ur - (l + 16f + vw + 8f));
            textMShrink(c, v.unit, l + 16f + vw + 8f, baseY - 2f, unitSz, 9f,
                    C.al(col, 240), Paint.Align.LEFT, true, maxU);
        }
    }

    private void drawHeartTile(Canvas c, float l, float tp, float rt, float b, Snapshot s, long t,
                               int alert, float blink) {
        float h = b - tp, w = rt - l;
        boolean has = s != null && s.hasHeart;
        int pc = alert != 0 ? C.lighten(alert, 0.24f) : C.lighten(C.PINK, 0.18f);
        boolean big = h >= 200f;
        float ls = big ? clamp(h * 0.10f, 22f, 29f) : clamp(h * 0.145f, 18f, 25f);
        float labelY = tp + Math.max(27f, ls + 8f);
        int labelCol = alert != 0 ? C.al(C.lighten(alert, 0.36f), 225 + (int) (30f * blink))
                : C.lighten(C.CREAM, 0.25f);
        textCShrink(c, "心率", l + 16f, labelY, ls, 12f, labelCol,
                Paint.Align.LEFT, true, w * 0.45f);
        float enS = clamp(h * 0.055f, 10.5f, 13.5f);
        int enCol = alert != 0 ? C.al(C.lighten(alert, 0.22f), 215) : C.al(C.lighten(C.DIM, 0.28f), 228);
        textMShrink(c, "HEART RATE", rt - 14f, tp + Math.max(21f, ls * 0.82f + 2f), enS, 8f,
                enCol, Paint.Align.RIGHT, false, w * 0.46f);

        float bigV = big ? clamp(h * 0.34f, 62f, 96f) : clamp(h * 0.30f, 26f, 42f);
        float baseY = big ? tp + clamp(h * 0.56f, 124f, 168f)
                : Math.min(b - 24f, labelY + bigV * 0.78f + 4f);
        String num = has ? String.valueOf(Math.round(s.pHeart)) : "—";
        int numCol = alert != 0 ? C.al(C.lighten(alert, 0.30f), 220 + (int) (35f * blink))
                : (has ? pc : C.lighten(C.DIM, 0.1f));
        textC(c, num, l + 16f, baseY, bigV, numCol, Paint.Align.LEFT, true);
        if (has) {
            float nw = measureRaw(num, bigV, true, true);
            int bpmCol = alert != 0 ? C.lighten(alert, 0.26f) : pc;
            textM(c, "BPM", l + 16f + nw + (big ? 10f : 8f), baseY - (big ? 7f : 3f),
                    big ? clamp(bigV * 0.24f, 15f, 23f) : 12f, C.al(bpmCol, 240), Paint.Align.LEFT, true);
        }
        float gy0 = baseY + (big ? 12f : 7f), gy1 = b - (big ? 18f : 12f);
        if (gy1 - gy0 < 14f) return;
        drawEcg(c, l + 16f, gy0, rt - 16f, gy1, s, has, t, pc, big, alert, blink);
    }

    /** Scrolling ECG trace: beat rate follows heartRate, waveform drawn as a polyline. */
    private void drawEcg(Canvas c, float l, float tp, float r, float b, Snapshot s, boolean has,
                         long now, int col, boolean big, int alert, float blink) {
        int gridCol = alert != 0 ? C.al(alert, 55 + (int) (55f * blink)) : C.al(C.lighten(C.LINE2, 0.15f), 105);
        if (big) {
            for (int i = 1; i <= 2; i++) {
                float y = tp + (b - tp) * i / 3f;
                line(c, l, y, r, y, gridCol, 1.3f);
            }
            int vg = alert != 0 ? C.al(alert, 45 + (int) (50f * blink)) : C.al(C.lighten(C.LINE2, 0.15f), 90);
            for (int i = 1; i <= 4; i++) {
                float x = l + (r - l) * i / 5f;
                line(c, x, tp, x, b, vg, 1.3f);
            }
        }
        float mid = (tp + b) / 2f;
        int midCol = alert != 0 ? C.al(alert, 120 + (int) (70f * blink))
                : C.al(C.lighten(C.DIM2, 0.35f), 150);
        line(c, l, mid, r, mid, midCol, 1.3f);
        if (!has || s == null) {
            line(c, l, mid, r, mid, C.al(C.lighten(C.DIM, 0.1f), 210), 1.8f);
            return;
        }
        float bpm = s.pHeart > 0f ? s.pHeart : 60f;
        float cycles = 2.4f;
        // keep the phase in double and modulo the clock first: float loses all fractional precision
        // when a raw epoch-millisecond timestamp is multiplied by the beat rate
        double seconds = (now % 600000L) / 1000.0;
        double shift = seconds * (bpm / 60.0);
        float amp = Math.max(5f, (b - tp) * 0.42f);
        int n = 220;
        Path p = path; p.reset();
        for (int i = 0; i <= n; i++) {
            float px = i / (float) n;
            double ph = px * cycles - shift;
            float f = (float) (ph - Math.floor(ph));
            float y = mid - amp * ecgShape(f);
            if (i == 0) p.moveTo(l + (r - l) * px, y); else p.lineTo(l + (r - l) * px, y);
        }
        sp.reset(); sp.setAntiAlias(true); sp.setStyle(Paint.Style.STROKE);
        sp.setColor(C.al(col, alert != 0 ? 58 + (int) (75f * blink) : 58));
        sp.setStrokeWidth((big ? 7f : 5f) + (alert != 0 ? 1.2f * blink : 0f));
        sp.setStrokeJoin(Paint.Join.ROUND); sp.setStrokeCap(Paint.Cap.ROUND);
        c.drawPath(p, sp);
        sp.setColor(col);
        sp.setStrokeWidth((big ? 2.6f : 2.2f) + (alert != 0 ? 0.7f * blink : 0f));
        c.drawPath(p, sp);
    }

    private static float bump(float x, float c, float w) {
        float d = (x - c) / w;
        return (float) Math.exp(-0.5f * d * d);
    }

    private static float ecgShape(float f) {
        return 0.16f * bump(f, 0.16f, 0.032f)
                - 0.22f * bump(f, 0.285f, 0.016f)
                + 1.00f * bump(f, 0.335f, 0.022f)
                - 0.30f * bump(f, 0.390f, 0.020f)
                + 0.24f * bump(f, 0.590f, 0.055f);
    }

    /** A big bottom card (water / hunger): ship-style frame, big value and a segmented bar. */
    private void drawVital(Canvas c, float[] r, String cn, String en, boolean has, float v, float max, int col,
                           boolean pressed, boolean lifted, boolean hover) {
        float l = r[0], tp = r[1], rt = r[2], b = r[3], h = b - tp;
        float f = has && max > 0f ? clamp01(v / max) : 0f;
        boolean low = has && f < 0.25f;
        cardFrame(c, l, tp, rt, b, !has ? C.DIM : (low ? C.RED : col), pressed, lifted, hover);
        textC(c, cn, l + 22f, tp + h * 0.36f, Math.min(h * 0.24f, 27f), C.CREAM, Paint.Align.LEFT, true);
        textM(c, en, l + 22f, b - 14f, 11.5f, C.al(C.DIM, 215), Paint.Align.LEFT, false);
        if (!has) {
            textC(c, "无数据", rt - 22f, tp + h * 0.38f, 23f, C.al(C.DIM, 230), Paint.Align.RIGHT, true);
            textM(c, "遥测未提供", rt - 22f, b - 14f, 11.5f, C.al(C.DIM2, 240), Paint.Align.RIGHT, false);
            segBar(c, l + 22f, b - 50f, rt - 22f, b - 34f, 24, 0f, C.DIM2, false);
            return;
        }
        textC(c, Math.round(f * 100f) + "%", rt - 22f, tp + h * 0.38f, Math.min(h * 0.26f, 29f),
                low ? C.RED : C.CREAM, Paint.Align.RIGHT, true);
        segBar(c, l + 22f, b - 50f, rt - 22f, b - 34f, 24, f, low ? C.RED : col, true);
    }

    private void drawHealth(Canvas c, Snapshot s, long t) {
        if (dragging && dragId != null) { drawHealthDropHint(c, t); return; }
        float l = healthR[0], tp = healthR[1], r = healthR[2], b = healthR[3], h = b - tp;
        boolean has = s != null && s.hasPHealth;
        float f = has && s.pHealthMax > 0f ? clamp01(s.pHealth / s.pHealthMax) : 0f;
        int col = !has ? C.DIM : (f < 0.3f ? C.RED : C.LIME);
        cardFrame(c, l, tp, r, b, col, K_HEALTH.equals(pressedKey), false, false);
        textM(c, "生命 HEALTH", l + 22f, tp + 27f, 12.5f, C.al(C.DIM, 220), Paint.Align.LEFT, false);
        String hv = has ? String.valueOf(Math.round(f * 100f)) : "—";
        float ts = Math.min(h * 0.56f, 78f);
        float by = tp + h * 0.72f;
        textC(c, hv, l + 22f, by, ts, has ? C.CREAM : C.DIM, Paint.Align.LEFT, true);
        float nw = measure(hv, ts, true, true);
        textM(c, "%", l + 28f + nw, by, 22f, C.al(col, 240), Paint.Align.LEFT, true);
        float bx0 = l + 22f + nw + 74f, bx1 = r - 22f, barY = by - ts * 0.44f;
        segBar(c, bx0, barY, bx1, barY + 16f, 30, f, col, has);
        textM(c, has ? (s.pOxygen > 0 && s.hasOxygen ? Lang.f("血氧 {0}", pct(s.pOxygen / Math.max(1f, s.pOxygenMax))) : "") : "遥测未提供",
                bx1, b - 15f, 12f, C.al(C.DIM, 220), Paint.Align.RIGHT, false);
        // caret: points up while the board is folded, down while it is open
        float cx = r - 28f, cy = tp + 22f, d = vitalsOpen ? 1f : -1f;
        line(c, cx - 8f, cy - 4f * d, cx, cy + 4f * d, C.al(C.MINT, 225), 2.4f);
        line(c, cx, cy + 4f * d, cx + 8f, cy - 4f * d, C.al(C.MINT, 225), 2.4f);
    }

    /** True while a dragged emote is over the health box (padded so the drop is easy to hit). */
    private boolean inHealthDrop(float x, float y) {
        float pad = 16f;
        return x >= healthR[0] - pad && x <= healthR[2] + pad && y >= healthR[1] - pad && y <= healthR[3] + pad;
    }

    private String dragEmoteName() {
        for (String[] e : EMOTES) if (e[0].equals(dragId)) return e[1];
        return dragId == null ? "" : dragId;
    }

    /**
     * While an emote is held the health value is hidden: its box becomes the drop target. Mint means
     * releasing adds the emote, amber means it removes an existing favourite (or that the list is full).
     * Guidance text tells what will happen; hovering lights the box up and makes the action explicit.
     */
    private void drawHealthDropHint(Canvas c, long t) {
        float l = healthR[0], tp = healthR[1], r = healthR[2], b = healthR[3];
        boolean fav = favorites.contains(dragId);
        boolean full = !fav && favorites.size() >= FAV_MAX;
        boolean hot = inHealthDrop(dragX, dragY);
        int col = fav || full ? C.HOT : C.MINT;
        float pulse = 0.5f + 0.5f * (float) Math.sin(t / 150.0);
        // hovering brightens the whole button face and thickens its rim with an outer glow
        int fill = C.al(C.mix(C.PANEL, col, hot ? 0.46f + 0.10f * pulse : 0.10f), hot ? 255 : 232);
        int stroke = C.al(col, hot ? 255 : 205);
        float cut = Math.min(18f, Math.min(r - l, b - tp) * 0.12f);
        if (hot) bevel(c, l - 5f, tp - 5f, r + 5f, b + 5f, cut + 4f, 0, C.al(col, 70 + (int) (70f * pulse)), 9f);
        bevel(c, l, tp, r, b, cut, fill, stroke, hot ? 4.2f : 2.6f);
        line(c, l + cut + 6f, tp + 1.4f, l + cut + 40f, tp + 1.4f, C.al(col, 235), 2.8f);

        String big, sub;
        if (fav) {
            big = Lang.t("取消收藏");
            sub = hot ? Lang.t("松手取消收藏") : dragEmoteName();
        } else if (full) {
            big = Lang.t("收藏已满");
            sub = Lang.t("先取消一个已收藏的表情");
        } else {
            big = Lang.t("收藏");
            sub = hot ? Lang.t("松手收藏") : dragEmoteName();
        }
        float cx = (l + r) / 2f, w = r - l, h = b - tp;
        float bs = Math.min(h * 0.44f, 42f);
        if (hot) textGlow(c, big, cx, tp + h * 0.48f, bs, C.lighten(C.CREAM, 0.30f), C.al(col, 200));
        else textCShrink(c, big, cx, tp + h * 0.48f, bs, bs * 0.62f, C.al(col, 250), Paint.Align.CENTER, true, w - 40f);
        float ss = Math.min(h * 0.19f, 18f);
        textMShrink(c, sub, cx, b - 20f, ss, ss * 0.72f, hot ? C.al(C.lighten(col, 0.35f), 255) : C.al(col, 205),
                Paint.Align.CENTER, false, w - 40f);
    }
    private void drawDragGhost(Canvas c, long t) {
        String cn = dragId;
        for (String[] e : EMOTES) if (e[0].equals(dragId)) { cn = e[1]; break; }
        float w = 220f, h = 110f;
        float x = clamp(dragX - w / 2f, 0f, W - w), y = clamp(dragY - h / 2f, 0f, DH - h);
        int col = favorites.contains(dragId) ? C.HOT : C.MINT;
        bevel(c, x, y, x + w, y + h, 16f, C.al(col, 90), C.lighten(col, 0.3f), 3f);
        textC(c, cn, x + w / 2f, y + h * 0.62f, 34f, C.CREAM, Paint.Align.CENTER, true);
    }

    // ---- buttons
    private void drawBtn(Canvas c, Btn b, long t) { drawBtn(c, b, t, false); }

    private void drawBtn(Canvas c, Btn b, long t, boolean open) {
        float l = b.r[0], tp = b.r[1], r = b.r[2], bt = b.r[3];
        if (r - l < 2f) return;
        if (b.empty) {
            bevel(c, l, tp, r, bt, Math.min(18f, (bt - tp) * 0.12f), C.al(C.PANEL, 110), C.al(C.LINE, 170), 1.4f);
            textC(c, "空", (l + r) / 2f, tp + (bt - tp) * 0.56f, 26f, C.al(C.DIM2, 220), Paint.Align.CENTER, true);
            textM(c, "长按任意按钮可自定义", (l + r) / 2f, bt - 14f, 11.5f, C.al(C.DIM2, 210), Paint.Align.CENTER, false);
            return;
        }
        boolean pressed = b.id.equals(pressedKey);
        float cut = Math.min(18f, Math.min(r - l, bt - tp) * 0.12f);
        int fill, stroke, textCol, valCol;
        float sw;
        boolean lit = b.state == ST_ON || b.state == ST_WARN;
        int hot = b.state == ST_WARN ? C.HOT : C.MINT;
        if (!b.available) {
            fill = C.al(C.PANEL, 150); stroke = C.al(C.LINE, 190); textCol = C.DIM2; valCol = C.DIM2; sw = 1.4f;
        } else if (lit) {
            fill = C.al(C.lighten(hot, 0.52f), 232); stroke = C.lighten(hot, 0.25f);
            textCol = ink(); valCol = C.al(ink(), 215); sw = 2.6f;
        } else if (b.state == ST_BUSY) {
            boolean blink = ((int) (t / 380)) % 2 == 0;
            fill = C.al(C.HOT, blink ? 62 : 28); stroke = C.HOT; textCol = C.CREAM; valCol = C.HOT; sw = 2.4f;
        } else {
            fill = pressed ? C.al(C.lighten(C.PANEL2, 0.12f), 255) : C.al(C.lighten(C.PANEL2, 0.06f), b.solid ? 255 : 215);
            stroke = pressed ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 230);
            textCol = C.CREAM; valCol = C.DIM; sw = pressed ? 2.6f : 1.8f;
        }
        if (lit && b.available) bevel(c, l - 3f, tp - 3f, r + 3f, bt + 3f, cut + 2f, 0, C.al(hot, 42), 5f);
        if (b.primary && b.available && !lit) {
            fill = pressed || open ? C.al(C.HOT, 70) : C.al(C.HOT, 28);
            stroke = C.HOT; valCol = C.HOT; sw = 2.6f;
        }
        // overall alert tint — stronger for buttons close to the emblem, breathing with the band;
        // follows the quick fade-in/out strength so buttons never flash either
        int tintLvl = curAlert != ALERT_NONE ? curAlert : alertPrev;
        float tintA = curAlert != ALERT_NONE ? alertAlpha : (alertPrev != ALERT_NONE ? alertPrevAlpha : 0f);
        if (tintLvl != ALERT_NONE && tintA > 0.004f) {
            float prox = 1f - clamp01(Math.abs((l + r) / 2f - W / 2f) / (W / 2f));
            float blink = alertBeat(t, tintLvl);
            float k = (0.20f + 0.50f * prox) * (0.50f + 0.50f * blink) * tintA;
            int ac = alertColor(tintLvl);
            if (!lit) {
                fill = C.mix(fill, ac, k * 0.32f);
                stroke = C.mix(stroke, ac, k);
            } else {
                fill = C.mix(fill, ac, k * 0.16f);
                stroke = C.mix(stroke, ac, k * 0.55f);
            }
            valCol = C.mix(valCol, ac, k * 0.45f);
        }
        bevel(c, l, tp, r, bt, cut, fill, stroke, sw);
        line(c, l + cut + 6f, tp + 7f, l + cut + 24f, tp + 7f, C.al(stroke, 150), 1.5f);
        line(c, r - cut - 6f, bt - 7f, r - cut - 24f, bt - 7f, C.al(stroke, 150), 1.5f);
        if (pressed) rrS(c, l + 4f, tp + 4f, r - 4f, bt - 4f, cut * 0.6f, C.al(C.CREAM, 190), 2f);

        float cx = (l + r) / 2f, w = r - l, h = bt - tp;
        String val = b.available ? b.value : "不可用";
        boolean hasVal = val != null && !val.isEmpty();
        float ls = Math.min(w * 0.115f, Math.min(h * 0.30f, 40f));
        if (b.square) ls = Math.min(w * 0.26f, Math.min(h * 0.30f, 38f));
        float vs = Math.min(w * 0.085f, Math.min(h * 0.22f, 26f));
        if (b.square) vs = Math.min(w * 0.19f, Math.min(h * 0.22f, 24f));
        float enS = Math.min(w * 0.045f, 14f);
        if (b.square) enS = Math.min(w * 0.10f, 13f);
        float yLabel = hasVal ? tp + h * 0.44f : tp + h * 0.52f;
        textCShrink(c, b.cn, cx, yLabel, ls, ls * 0.64f, textCol, Paint.Align.CENTER, true, w - 20f);
        if (hasVal) {
            textCShrink(c, val, cx, tp + h * 0.70f, vs, vs * 0.68f, valCol, Paint.Align.CENTER, true, w - 20f);
        } else if (b.oneShot && !b.hold) {
            chevrons(c, cx, tp + h * 0.68f, 1, 3, vs * 0.32f, C.al(valCol, 185), Math.max(2f, vs * 0.13f));
        }
        int enCol = lit ? C.al(ink(), 170) : (b.primary && b.available ? C.al(C.HOT, 235) : C.al(C.DIM, 195));
        textMShrink(c, Lang.tEn(b.en), cx, bt - 12f, enS, enS * 0.74f, enCol, Paint.Align.CENTER, false, w - 18f);

        if (b.hold && b.progress > 0f) {
            rr(c, l + 10f, bt - 26f, l + 10f + (w - 20f) * b.progress, bt - 18f, 3f, C.al(C.RED, 240));
            rr(c, l + 10f, bt - 26f, r - 10f, bt - 18f, 3f, C.al(C.PANEL2, 120));
        }
    }

    // --------------------------------------------------------------- states
    /** Leave remote-turret control; every failure is reported and the cycle is never left stuck. */
    private void exitRemoteTurret() {
        String act = turretExitAction();       // only an action the game itself lists, or null
        turretOpen = false;
        if (act == null) {
            // The official API exposes no "exit remote turret" action (see TURRET_EXIT_ENGINE): firing a
            // doomed id would only end in "未执行". Keep the cycle on "退出炮塔" and tell the pilot the one
            // way that works — the game's own key. The button resets by itself as soon as telemetry
            // reports the turret left (setSnapshot, wasInTurret && !inTurret).
            updateStates(snap);
            invalidate();
            notify(TURRET_EXIT_TIP, false);
            return;
        }
        turretIdx = 0;
        turretPendingAct = act; turretPendingIdx = 0; turretPendingExit = true;
        turretCmdAt = now(); turretExitAt = now();
        updateStates(snap);
        invalidate();
        sendAction(act);
        if (listener != null) listener.onRefreshActions();
    }

    /**
     * Bridge reply for a turret command. A rejected enter action means this ship / seat does not
     * expose that turret slot: shrink the count, step back to the last working turret and leave it.
     */
    public void onTurretActionResult(String action, boolean ok, String msg) {
        if (action == null || turretPendingAct == null || !action.equals(turretPendingAct)) return;
        if (ok) {
            turretPendingAct = null;
            return;
        }
        boolean wasExit = turretPendingExit;
        turretPendingAct = null; turretPendingExit = false;
        if (wasExit) {
            // Still inside a turret: keep offering the exit so the next press can retry; otherwise
            // restart from the entry state instead of getting stuck on "退出炮塔".
            turretIdx = (inTurret || likelyInTurret()) ? Math.max(1, turretSeen) : 0;
            updateStates(snap);
            invalidate();
            notify(msg != null && !msg.isEmpty()
                    ? Lang.f("{0} · 未执行", Lang.t("退出炮塔")) + Lang.f("（{0}）", msg)
                    : TURRET_EXIT_TIP, false);
            if (listener != null) listener.onRefreshActions();
            return;
        }
        if (action.startsWith("v_enter_remote_turret_")) {
            int failed = turretPendingIdx;
            turretCap = Math.max(0, Math.min(turretCap, failed - 1));
            if (failed > 1) {
                turretSeen = Math.min(turretSeen <= 0 ? failed - 1 : turretSeen, failed - 1);
                // there is no next turret: the same press should leave the current one
                if (inTurret || likelyInTurret()) exitRemoteTurret();
                else { turretIdx = 0; updateStates(snap); invalidate(); }
            } else {
                turretSeen = 0;
                turretIdx = 0;
                inTurret = false;
                updateStates(snap);
                invalidate();
            }
            if (listener != null) listener.onRefreshActions();
        }
    }

    private void updateStates(Snapshot s) {
        boolean hasV = s != null && s.hasVehicle;
        boolean hasP = hasV && s.hasPower;
        // did the last explicit deploy / retract command actually move the wings?
        if (xformCmdAt > 0 && now() - xformCmdAt > 2400L) {
            if (xformCmdExplicit && xformTeleKnown()) {
                if (xformTeleDeployed() != xformExpectDeployed) xformExplicitBroken = true;
            }
            xformCmdAt = 0;
        }
        for (Btn b : all) {
            b.state = ST_NONE;
            b.value = "";
            switch (b.id) {
                case "v_toggle_landing_system": {
                    String g = hasV ? stripEnum(s.gear) : "";
                    if ("DEPLOYED".equals(g)) { b.state = ST_WARN; b.value = "已放下"; }
                    else if ("DEPLOYING".equals(g)) { b.state = ST_BUSY; b.value = "展开中"; }
                    else if ("RETRACTING".equals(g)) { b.state = ST_BUSY; b.value = "收起中"; }
                    else if ("RETRACTED".equals(g)) b.value = "已收起";
                    else b.value = "—";
                    break;
                }
                case "v_vtol_toggle": {
                    String v = hasV ? stripEnum(s.vtol) : "";
                    if ("DEPLOYED".equals(v)) { b.state = ST_ON; b.value = "已开启"; }
                    else if ("DEPLOYING".equals(v)) { b.state = ST_BUSY; b.value = "展开中"; }
                    else if ("RETRACTING".equals(v)) { b.state = ST_BUSY; b.value = "收起中"; }
                    else if ("RETRACTED".equals(v)) b.value = "已关闭";
                    else b.value = "—";
                    break;
                }
                case "v_transform_cycle":
                case "v_transform_deploy":
                case "v_transform_retract": {
                    String tr = hasV && s.hasTransform ? stripEnum(s.transform) : "";
                    if (!tr.isEmpty() && !"UNSPECIFIED".equals(tr)) {
                        if ("DEPLOYED".equals(tr)) { b.state = ST_ON; b.value = "已展开"; }
                        else if ("DEPLOYING".equals(tr)) { b.state = ST_BUSY; b.value = "展开中"; }
                        else if ("RETRACTING".equals(tr)) { b.state = ST_BUSY; b.value = "收起中"; }
                        else b.value = "已收起";
                        xformLocal = "DEPLOYED".equals(tr) || "DEPLOYING".equals(tr);
                        xformAt = 0;
                        break;
                    }
                    // The game does not report a transformation state for this ship: fall back to the
                    // action list + the local state.
                    if (avail != null && !availFor(b.id)) { b.value = "不支持"; break; }
                    boolean busy = xformAt > 0 && (now() - xformAt) < 1600L;
                    if (busy) { b.state = ST_BUSY; b.value = xformLocal ? "展开中" : "收起中"; }
                    else { b.state = xformLocal ? ST_ON : ST_NONE; b.value = xformLocal ? "已展开" : "已收起"; }
                    break;
                }
                case "v_operator_mode_cycle_forward":
                case "v_operator_mode_cycle_back":
                case "v_set_flight_mode":
                case "v_set_guns_mode":
                case "v_set_mining_mode":
                case "v_set_salvage_mode":
                case "v_set_scan_mode":
                case "v_set_refuel_mode":
                case "v_set_quantum_mode": {
                    String om = s != null && s.hasActor && s.operatorMode != null && !s.operatorMode.isEmpty()
                            ? Notif.opCn(s.operatorMode) : "";
                    b.value = om.isEmpty() ? "—" : om;
                    if (!om.isEmpty() && !"飞行".equals(om) && !"—".equals(om)) b.state = ST_ON;
                    break;
                }
                case K_MINING:
                case K_SALVAGE: {
                    String raw = s != null && s.hasActor && s.operatorMode != null ? s.operatorMode : "";
                    boolean mining = K_MINING.equals(b.id);
                    boolean in = raw.contains(mining ? "MINING" : "SALVAGE");
                    b.available = availFor(b.id);
                    b.value = in ? Notif.opCn(raw) : "";
                    b.state = in ? ST_ON : ST_NONE;
                    break;
                }
                case K_TURRET: {
                    int n = turretCount();
                    b.available = n > 0;
                    if (n <= 0) { b.value = "不可用"; b.state = ST_NONE; }
                    else if (turretIdx >= n) { b.value = "退出炮塔"; b.state = ST_ON; }
                    else { b.value = Lang.f("进入炮塔 {0}", turretIdx + 1); b.state = turretIdx > 0 ? ST_ON : ST_NONE; }
                    break;
                }
                case "v_ifcs_vector_decoupling_toggle":
                    if (hasV && s.hasSetting("ifcsCoupled")) {
                        boolean on = s.settingOn("ifcsCoupled");
                        b.state = on ? ST_ON : ST_NONE;
                        b.value = on ? "耦合" : "解耦";
                    } else b.value = "—";
                    break;
                case "v_ifcs_speed_limiter_toggle":
                    if (hasV && s.hasSetting("ifcsSpeedLimiter")) {
                        boolean on = s.settingOn("ifcsSpeedLimiter");
                        b.state = on ? ST_ON : ST_NONE;
                        b.value = on ? "限速中" : "关闭";
                    } else b.value = "—";
                    break;
                case "v_toggle_qdrive_engagement": {
                    if (hasV && s.hasQuantum) {
                        String q = quantumCn(s.qState);
                        b.value = q;
                        if ("跃迁中".equals(q)) b.state = ST_ON;
                        else if (!"关闭".equals(q) && !"就绪".equals(q) && !"—".equals(q)) b.state = ST_BUSY;
                    } else b.value = "—";
                    break;
                }
                case "v_power_toggle":
                    setPower(b, hasV && (s.hasPower || !s.annPwr.isEmpty()), hasV && s.powerOn()); break;
                case "v_power_toggle_weapons": setPower(b, hasP, hasP && s.pwWpn); break;
                case "v_power_toggle_thrusters": setPower(b, hasP, hasP && s.pwThr); break;
                case "v_power_toggle_shields": setPower(b, hasP, hasP && s.pwShld); break;
                case "v_power_toggle_lifesupport":
                case "v_power_set_lifesupport_on":
                case "v_power_set_lifesupport_off": setPower(b, hasP, hasP && s.pwLife); break;
                case "v_power_toggle_coolers":
                case "v_power_set_coolers_on":
                case "v_power_set_coolers_off": setPower(b, hasP, hasP && s.pwCool); break;
                case "v_open_all_doors": {
                    String o = hasV && s.hasDoors ? stripEnum(s.doorOpen) : "";
                    if ("OPENED".equals(o)) { b.state = ST_ON; b.value = "已打开"; } else b.value = hasV ? "打开" : "—";
                    break;
                }
                case "v_close_all_doors": {
                    String o = hasV && s.hasDoors ? stripEnum(s.doorOpen) : "";
                    if ("CLOSED".equals(o)) { b.state = ST_ON; b.value = "已关闭"; } else b.value = hasV ? "关闭" : "—";
                    break;
                }
                case "v_lock_all_doors": {
                    String k = hasV && s.hasDoors ? stripEnum(s.doorLock) : "";
                    if ("LOCKED".equals(k)) { b.state = ST_ON; b.value = "已上锁"; } else b.value = hasV ? "上锁" : "—";
                    break;
                }
                case "v_unlock_all_doors": {
                    String k = hasV && s.hasDoors ? stripEnum(s.doorLock) : "";
                    if ("UNLOCKED".equals(k)) { b.state = ST_ON; b.value = "已解锁"; } else b.value = hasV ? "解锁" : "—";
                    break;
                }
                case "v_lights":
                    if (hasV && s.hasLights) { b.state = s.lightsOn ? ST_ON : ST_NONE; b.value = s.lightsOn ? "开" : "关"; }
                    else b.value = "—";
                    break;
                case "v_light_amplification_toggle":
                    if (hasV && s.hasSettings) { b.state = s.nightVision ? ST_ON : ST_NONE; b.value = s.nightVision ? "开" : "关"; }
                    else b.value = "—";
                    break;
                case "v_flight_advanced_hud_toggle":
                    if (hasV && s.hasSettings) { boolean on = advHudOn(s); b.state = on ? ST_ON : ST_NONE; b.value = on ? "开" : "关"; }
                    else b.value = "—";
                    break;
                case "v_weapon_pip_toggle_lead_lag":
                    if (hasV && s.hasWpnSettings) { b.state = s.wLagPips ? ST_ON : ST_NONE; b.value = s.wLagPips ? "滞后" : "提前"; }
                    else b.value = "—";
                    break;
                case "v_weapon_pip_prec_line_toggle":
                    if (hasV && s.hasWpnSettings) { b.state = s.wPrecision ? ST_ON : ST_NONE; b.value = s.wPrecision ? "开" : "关"; }
                    else b.value = "—";
                    break;
                case "v_weapon_ui_scale_toggle":
                    if (hasV && s.hasWpnSettings) { b.state = s.wMagnified ? ST_ON : ST_NONE; b.value = s.wMagnified ? "开" : "关"; }
                    else b.value = "—";
                    break;
                case "v_weapon_staggered_fire_toggle":
                    if (hasV && s.hasWpnSettings) { b.state = s.wStaggered ? ST_ON : ST_NONE; b.value = s.wStaggered ? "开" : "关"; }
                    else b.value = "—";
                    break;
                case "v_weapon_pip_combination_type_toggle":
                    if (hasV && s.hasWpnSettings) { b.state = s.wSinglePips ? ST_ON : ST_NONE; b.value = s.wSinglePips ? "单准星" : "分组"; }
                    else b.value = "—";
                    break;
                case "v_weapon_pip_fade_toggle":
                    if (hasV && s.hasWpnSettings) { b.state = s.wFadingPips ? ST_ON : ST_NONE; b.value = s.wFadingPips ? "开" : "关"; }
                    else b.value = "—";
                    break;
                default:
                    break;
            }
        }
        // bottom-row specials
        modeBtn.value = hasV ? Notif.masterCn(s.masterMode) : "—";
        modeBtn.state = hasV && s.masterMode != null && s.masterMode.contains("SCM") ? ST_WARN : ST_NONE;
    }

    /** Theme picker: every manufacturer as a swatch in its own colours + 跟随游戏所驾驶船舶配色. */
    private void drawThemePanel(Canvas c, long t) {
        float l = themePanelR[0], tp = themePanelR[1], r = themePanelR[2], b = themePanelR[3];
        rr(c, 0, 0, W, DH, 0, C.al(C.BG, 200));
        rr(c, l, tp, r, b, 18f, C.al(C.BG, 250));
        rrS(c, l, tp, r, b, 18f, C.al(C.LINE2, 215), 1.8f);
        brackets(c, l + 12f, tp + 12f, r - 12f, b - 12f, 20f, C.al(C.MINT, 160), 1.6f);
        line(c, l + 26f, tp + 1.2f, l + 86f, tp + 1.2f, C.al(C.MINT, 225), 3f);
        textC(c, "主题色", l + 40f, tp + 58f, 30f, C.CREAM, Paint.Align.LEFT, true);
        float ttW = measure("主题色", 30f, true, true);
        textM(c, "THEME COLOUR", l + 40f + ttW + 16f, tp + 54f, 13f, C.al(C.DIM, 230), Paint.Align.LEFT, false);
        textM(c, "点击船厂固定使用其配色 · 下方可恢复跟随飞船", r - 26f - 176f - 26f, tp + 54f, 12.5f,
                C.al(C.DIM, 225), Paint.Align.RIGHT, false);
        drawCloseBtn(c, themeCloseR, K_THEME_CLOSE, "关闭");

        for (int i = 0; i < themeBtnR.size(); i++) {
            float[] q = themeBtnR.get(i);
            String key = themeBtnKey.get(i);
            boolean on = !followGameTheme && key.equals(themeChoice);
            boolean pr = ("theme:" + key).equals(pressedKey);
            int accent = Theme.accentAt(i), fill = Theme.fillAt(i), txt = Theme.textAt(i);
            if (on) bevel(c, q[0] - 3f, q[1] - 3f, q[2] + 3f, q[3] + 3f, 14f, 0, C.al(accent, 70), 5f);
            bevel(c, q[0], q[1], q[2], q[3], 12f, pr ? C.lighten(fill, 0.2f) : fill,
                    on ? C.lighten(accent, 0.4f) : C.al(accent, 215), on ? 3.4f : 1.8f);
            line(c, q[0] + 18f, q[1] + 7f, q[0] + 44f, q[1] + 7f, C.al(accent, 160), 1.6f);
            line(c, q[2] - 18f, q[3] - 7f, q[2] - 44f, q[3] - 7f, C.al(accent, 160), 1.6f);
            String label = Theme.shortAt(i);
            float size = Math.min((q[2] - q[0]) * 0.30f, 32f);
            textCShrink(c, label, (q[0] + q[2]) / 2f, (q[1] + q[3]) / 2f + size * 0.36f, size, 14f,
                    txt, Paint.Align.CENTER, true, (q[2] - q[0]) - 22f);
            if (on) dot(c, q[2] - 16f, q[1] + 16f, 5f, C.lighten(accent, 0.45f));
        }

        // 跟随游戏所驾驶船舶配色 — lit like an active ship button while enabled
        float[] f = themeFollowR;
        boolean on = followGameTheme, pr = K_THEME_FOLLOW.equals(pressedKey);
        float cut = 16f;
        int fill, stroke, textCol, subCol;
        float sw;
        if (on) {
            bevel(c, f[0] - 3f, f[1] - 3f, f[2] + 3f, f[3] + 3f, cut + 2f, 0, C.al(C.MINT, 46), 5f);
            fill = C.al(C.lighten(C.MINT, 0.52f), pr ? 255 : 232);
            stroke = C.lighten(C.MINT, 0.25f);
            textCol = ink(); subCol = C.al(ink(), 180); sw = 2.6f;
        } else {
            fill = pr ? C.al(C.PANEL2, 255) : C.al(C.lighten(C.PANEL2, 0.06f), 225);
            stroke = pr ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 230);
            textCol = C.CREAM; subCol = C.al(C.DIM, 225); sw = pr ? 2.6f : 1.8f;
        }
        bevel(c, f[0], f[1], f[2], f[3], cut, fill, stroke, sw);
        line(c, f[0] + cut + 6f, f[1] + 7f, f[0] + cut + 24f, f[1] + 7f, C.al(stroke, 150), 1.5f);
        line(c, f[2] - cut - 6f, f[3] - 7f, f[2] - cut - 24f, f[3] - 7f, C.al(stroke, 150), 1.5f);
        textCShrink(c, "跟随游戏所驾驶船舶配色", (f[0] + f[2]) / 2f, f[1] + (f[3] - f[1]) * 0.46f, 30f, 18f,
                textCol, Paint.Align.CENTER, true, (f[2] - f[0]) - 84f);
        textM(c, "FOLLOW SHIP COLOURS", (f[0] + f[2]) / 2f, f[3] - 13f, 12.5f, subCol, Paint.Align.CENTER, true);
        dot(c, f[0] + 34f, (f[1] + f[3]) / 2f, 7f, on ? ink() : C.al(C.LINE2, 235));
        if (on) dot(c, f[0] + 34f, (f[1] + f[3]) / 2f, 3.2f, C.MINT);
    }

    /** 预览模式 button on the link-lost screen: lit fill derived from the page background. */
    private void drawPreviewBtn(Canvas c, long t) {
        float l = previewBtnR[0], tp = previewBtnR[1], r = previewBtnR[2], b = previewBtnR[3];
        boolean pr = K_PREVIEW.equals(pressedKey);
        int base = C.BG;
        int fill = C.lighten(base, pr ? 0.72f : 0.62f);       // light bright tint of the page background
        int stroke = C.lighten(base, 0.82f);
        float cut = 16f;
        bevel(c, l - 3f, tp - 3f, r + 3f, b + 3f, cut + 2f, 0, C.al(stroke, pr ? 80 : 52), 5f);
        bevel(c, l, tp, r, b, cut, C.al(fill, pr ? 255 : 235), stroke, pr ? 3.2f : 2f);
        line(c, l + cut + 6f, tp + 7f, l + cut + 24f, tp + 7f, C.al(stroke, 190), 1.5f);
        line(c, r - cut - 6f, b - 7f, r - cut - 24f, b - 7f, C.al(stroke, 190), 1.5f);
        float cx = (l + r) / 2f, h = b - tp;
        textC(c, "预览模式", cx, tp + h * 0.48f, 31f, ink(), Paint.Align.CENTER, true);
        textM(c, "PREVIEW MODE", cx, b - 13f, 12.5f, C.al(ink(), 185), Paint.Align.CENTER, true);
    }

    private void setPower(Btn b, boolean known, boolean on) {
        if (!known) { b.value = "—"; return; }
        b.state = on ? ST_ON : ST_NONE;
        b.value = on ? "在线" : "离线";
    }

    private boolean advHudOn(Snapshot s) {
        if (s == null) return false;
        boolean scm = s.masterMode == null || s.masterMode.contains("SCM");
        return scm ? s.advHudScm : s.advHudNav;
    }

    // --------------------------------------------------------------- panels
    private void fillPanels(Snapshot s) {
        panelL.clear();
        panelR.clear();
        boolean hasV = s != null && s.hasVehicle;
        boolean hasP = hasV && s.hasPower;
        boolean hasS = hasV && s.hasSettings;
        boolean hasA = s != null && s.hasActor;

        switch (page) {
            case 0: {   // flight
                panelL.title("飞行数据", "FLIGHT DATA");
                boolean hasCm = hasV && (s.hasDecoy || s.hasNoise);
                String cm = hasCm
                        ? (s.hasDecoy ? String.valueOf(s.decoy) : "—") + " / " + (s.hasNoise ? String.valueOf(s.noise) : "—")
                        : "— / —";
                panelL.hero("诱饵 / 噪声弹", cm, "");
                panelL.row("高度 ASL", hasV && s.hasAltitude ? num(s.altitude, 0) + " m" : "—", hasV ? C.CREAM : C.DIM);
                panelL.row("雷达高度", hasV && s.hasRadarAlt ? num(s.radarAlt, 0) + " m" : "—", hasV ? C.CREAM : C.DIM);
                panelL.row("垂直速度", hasV ? String.format(Locale.US, "%+.1f m/s", s.vsi) : "—", hasV ? C.CREAM : C.DIM);
                panelL.row("航向", hasV ? String.format(Locale.US, "%03.0f°", s.heading) : "—", hasV ? C.CREAM : C.DIM);
                panelL.row("大气密度", hasV ? num(s.atmDensity, 2) : "—", hasV ? C.CREAM : C.DIM);
                panelL.row("状态", hasV ? (s.isLanded ? "已着陆" : "飞行中") : "—", hasV ? C.MINT : C.DIM);

                panelR.title("动力与燃料", "POWER & FUEL");
                panelR.row("G 当前", hasV && s.hasG ? num(s.gCurrent, 1) : "—", hasV ? C.CREAM : C.DIM);
                panelR.row("G 峰值", hasV && s.hasG ? num(s.gMax, 1) : "—", hasV && s.hasG && s.gMax > 8f ? C.HOT : (hasV ? C.CREAM : C.DIM));
                panelR.row("加力储备", hasV && s.hasBoost ? pct(s.boostReserves) : "—",
                        hasV && s.hasBoost && s.boostCritical ? C.RED : (hasV ? C.CREAM : C.DIM));
                panelR.row("推力输出", hasV && s.hasBoost ? pct(s.boostOutput) : "—", hasV ? C.CREAM : C.DIM);
                panelR.row("氢燃料", hasV && s.hasHydrogen ? pct(s.hydrogenFuel) : "—", hasV ? C.CREAM : C.DIM);
                panelR.row("量子燃料", hasV && s.hasQuantumFuel ? pct(s.quantumFuel) : "—", hasV ? C.CREAM : C.DIM);
                panelR.row("主模式", hasV ? Notif.masterCn(s.masterMode) : "—", hasV ? C.MINT : C.DIM);
                break;
            }
            case 1: {   // power
                panelL.title("电源组件", "POWER");
                String[] names = {"发电机", "武器", "推进", "护盾", "冷却器", "生命维持", "重力发生器", "传感器", "护盾发射器"};
                boolean[] vals = hasP ? new boolean[]{s.pwPwr, s.pwWpn, s.pwThr, s.pwShld, s.pwCool, s.pwLife, s.pwGrav, s.pwRadr, s.pwEmit}
                        : new boolean[9];
                for (int i = 0; i < names.length; i++) {
                    panelL.row(names[i], hasP ? (vals[i] ? "在线" : "离线") : "—", hasP ? (vals[i] ? C.MINT : C.DIM) : C.DIM2);
                }
                panelR.title("系统告警", "WARNINGS");
                String[] keys = {"pwr", "wpn", "thr", "shld", "cool", "qdrv", "radr", "prox", "hit", "misl"};
                String[] labels = {"电力", "武器", "推进", "护盾", "冷却", "量子引擎", "雷达", "接近", "被击中", "导弹"};
                for (int i = 0; i < keys.length; i++) {
                    String raw = hasV ? s.annEffective(keys[i]) : "";
                    String st = stripEnum(raw);
                    String cn = st.contains("MAJOR") ? "严重" : st.contains("MINOR") ? "轻微" : st.contains("NOMINAL") ? "正常" : st.equals("OFF") ? "关" : "—";
                    int col = st.contains("MAJOR") ? C.RED : st.contains("MINOR") ? C.HOT : st.contains("NOMINAL") ? C.MINT : C.DIM2;
                    panelR.row(labels[i], hasV ? cn : "—", hasV ? col : C.DIM2);
                }
                break;
            }
            case 2: {   // systems
                panelL.title("舱门与灯光", "DOORS & LIGHTS");
                String open = hasV && s.hasDoors ? stripEnum(s.doorOpen) : "";
                String lock = hasV && s.hasDoors ? stripEnum(s.doorLock) : "";
                panelL.row("舱门开合", hasV && s.hasDoors ? ("OPENED".equals(open) ? "已打开" : "已关闭") : "—",
                        hasV && s.hasDoors ? ("OPENED".equals(open) ? C.HOT : C.MINT) : C.DIM2);
                panelL.row("舱门锁", hasV && s.hasDoors ? ("LOCKED".equals(lock) ? "已上锁" : "未上锁") : "—",
                        hasV && s.hasDoors ? ("LOCKED".equals(lock) ? C.MINT : C.HOT) : C.DIM2);
                panelL.row("船灯", hasV && s.hasLights ? (s.lightsOn ? "开" : "关") : "—", hasV && s.hasLights && s.lightsOn ? C.MINT : C.DIM);
                panelL.row("夜视", hasS ? (s.nightVision ? "开" : "关") : "—", hasS && s.nightVision ? C.MINT : C.DIM);
                panelL.row("高级 HUD", hasS ? (advHudOn(s) ? "开" : "关") : "—", hasS && advHudOn(s) ? C.MINT : C.DIM);
                panelL.row("停火区", hasA ? (s.armistice ? "是" : "否") : "—", hasA && s.armistice ? C.LIME : C.DIM);
                panelL.row("位置", hasA && s.locName != null && !s.locName.isEmpty() ? s.locName : "—", hasA ? C.CREAM : C.DIM2);

                panelR.title("量子引擎", "QUANTUM");
                boolean hasQ = hasV && s.hasQuantum;
                panelR.row("状态", hasQ ? quantumCn(s.qState) : "—", hasQ ? C.MINT : C.DIM2);
                panelR.row("目的地", hasQ && s.qDest != null && !s.qDest.isEmpty() ? s.qDest : "—", hasQ ? C.CREAM : C.DIM2);
                panelR.row("预计到达", hasQ && s.hasEta ? num(s.eta, 0) + " s" : "—", hasQ ? C.CREAM : C.DIM2);
                panelR.row("蓄能", hasQ ? pct(s.spoolRatio) : "—", hasQ ? C.CREAM : C.DIM2);
                panelR.row("校准", hasQ ? pct(s.calibRatio) : "—", hasQ ? C.CREAM : C.DIM2);
                panelR.row("作业模式", hasA && s.operatorMode != null && !s.operatorMode.isEmpty() ? Notif.opCn(s.operatorMode) : "—", hasA ? C.MINT : C.DIM2);
                panelR.row("驾驶员", hasA && s.playerName != null && !s.playerName.isEmpty() ? s.playerName : "—", hasA ? C.CREAM : C.DIM2);
                break;
            }
            default: {  // combat
                panelL.title("武器", "WEAPONS");
                boolean hasW = hasV && s.hasWeapons;
                panelL.row("就绪 / 总数", hasW ? s.wpnReady + " / " + s.wpnTotal : "—", hasW ? C.MINT : C.DIM2);
                panelL.row("预设", hasV && s.wpnPreset != null && !s.wpnPreset.isEmpty() ? s.wpnPreset : "—", hasV ? C.CREAM : C.DIM2);
                panelL.row("云台", hasV && s.hasWpnSettings ? (s.wGimbalsLocked ? "锁定" : "自由") : "—", hasV ? C.CREAM : C.DIM2);
                panelL.row("预瞄", hasV && s.hasWpnSettings ? (s.wLagPips ? "滞后" : "提前") : "—", hasV ? C.CREAM : C.DIM2);
                panelL.row("预判线", hasV && s.hasWpnSettings ? (s.wPrecision ? "开" : "关") : "—", hasV ? C.CREAM : C.DIM2);
                panelL.row("准心放大", hasV && s.hasWpnSettings ? (s.wMagnified ? "开" : "关") : "—", hasV ? C.CREAM : C.DIM2);
                panelL.row("交错开火", hasV && s.hasWpnSettings ? (s.wStaggered ? "开" : "关") : "—", hasV ? C.CREAM : C.DIM2);
                panelL.row("准星组合", hasV && s.hasWpnSettings ? (s.wSinglePips ? "单准星" : "分组") : "—", hasV ? C.CREAM : C.DIM2);
                panelL.row("准心淡出", hasV && s.hasWpnSettings ? (s.wFadingPips ? "开" : "关") : "—", hasV ? C.CREAM : C.DIM2);

                panelR.title("战斗读数", "COMBAT");
                panelR.row("护盾", hasV && s.hasShield ? pct(s.shieldLevel) : "—",
                        hasV && s.hasShield ? (s.shieldBroken() ? C.RED : C.SKY) : C.DIM2);
                panelR.row("船体", hasV && s.hasHealth ? pct(s.health) : "—",
                        hasV && s.hasHealth ? (s.health < 0.3f ? C.RED : C.CREAM) : C.DIM2);
                panelR.row("诱饵", hasV && s.hasDecoy ? String.valueOf(s.decoy) : "—", hasV ? C.CREAM : C.DIM2);
                panelR.row("噪声弹", hasV && s.hasNoise ? String.valueOf(s.noise) : "—", hasV ? C.CREAM : C.DIM2);
                String[] keys = {"prox", "hit", "misl"};
                String[] labels = {"接近告警", "被击中", "导弹"};
                for (int i = 0; i < keys.length; i++) {
                    String st = hasV ? stripEnum(s.annRaw(keys[i])) : "";
                    String cn = st.contains("MAJOR") ? "严重" : st.contains("MINOR") ? "轻微" : "正常";
                    int col = st.contains("MAJOR") ? C.RED : st.contains("MINOR") ? C.HOT : C.DIM;
                    panelR.row(labels[i], hasV ? cn : "—", hasV ? col : C.DIM2);
                }
                break;
            }
        }
    }

    // --------------------------------------------------------------- helpers
    private static String num(float v, int dec) {
        return String.format(Locale.US, "%." + dec + "f", v);
    }
    private static String pct(float v01) {
        return Math.round(clamp01(v01) * 100f) + "%";
    }
    private static String stripEnum(String raw) {
        if (raw == null) return "";
        int i = raw.lastIndexOf("_STATE_");
        if (i >= 0) return raw.substring(i + 7);
        return raw;
    }
    private static String fmtHz(float hz) {
        if (hz <= 0) return "0";
        return hz >= 10 ? String.valueOf(Math.round(hz)) : String.format(Locale.US, "%.1f", hz);
    }
    private static String quantumCn(String st) {
        if (st == null || st.isEmpty()) return "—";
        switch (st.replace("QUANTUM_TRAVEL_STATE_", "")) {
            case "OFF": return "关闭";
            case "IDLE": return "就绪";
            case "ALIGNING": return "校准中";
            case "CALIBRATING": return "校准中";
            case "TRAVELING": return "跃迁中";
            case "COOLDOWN": return "冷却中";
            case "SPOOLING": return "蓄能中";
            default: return stripEnum(st);
        }
    }
    private void haptic(int ms) {
        try {
            if (ms >= 20) performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
            else performHapticFeedback(HapticFeedbackConstants.VIRTUAL_KEY);
        } catch (Exception ignored) {}
    }

    // ----------------------------------------------------------------- touch
    private Hit findHit(float x, float y) {
        for (int i = topHits.size() - 1; i >= 0; i--) if (topHits.get(i).has(x, y)) return topHits.get(i);
        for (int i = hits.size() - 1; i >= 0; i--) if (hits.get(i).has(x, y)) return hits.get(i);
        return null;
    }

    private Btn findBtn(String id) {
        for (Btn b : all) if (b.id.equals(id)) return b;
        for (Btn b : playerBtns) if (b.id.equals(id)) return b;
        for (Btn b : emoteBtns) if (b.id.equals(id)) return b;
        return null;
    }

    @Override
    public boolean onTouchEvent(MotionEvent ev) {
        float px = ev.getX() / scale, py = ev.getY() / scale;
        if (custOpen) return onCustTouch(ev, px, py);
        switch (ev.getActionMasked()) {
            case MotionEvent.ACTION_DOWN: {
                lpFired = false;
                holdBtn = null; holdFired = false;
                Hit h = findHit(px, py);
                pressedKey = h == null ? null : h.key;
                downX = px; downY = py;
                if (K_SETTINGS.equals(pressedKey) || K_NOTIF.equals(pressedKey)
                        || (pressedKey != null && (pressedKey.startsWith("emote:") || pressedKey.startsWith("ndel:")))) {
                    handler.postDelayed(longPress, pressedKey != null && pressedKey.startsWith("emote:") ? 420 : 650);
                }
                // long-press any board tile or either card beside the health box → drag it to swap
                int pending = -1;
                if (pressedKey != null && pressedKey.startsWith(K_VTILE)) {
                    try { pending = Integer.parseInt(pressedKey.substring(K_VTILE.length())); } catch (Exception ignored) {}
                    if (pending < 0 || pending >= boardSlot.length) pending = -1;
                } else if (K_VWATER.equals(pressedKey)) pending = LOC_CARD0;
                else if (K_VHUNGER.equals(pressedKey)) pending = LOC_CARD1;
                if (pending >= 0) {
                    cancelVitalDrag();
                    vitalPendingLoc = pending;
                    handler.postDelayed(vitalLong, pressedKey != null && pressedKey.startsWith(K_VTILE) ? 380 : 450);
                }
                Btn b = pressedKey == null ? null : findBtn(pressedKey);
                if (b != null && b.hold) { holdBtn = b; holdStart = now(); b.progress = 0f; }
                else if (b != null && !b.empty && slotIndexOf(shownMode, pressedKey) >= 0) {
                    handler.postDelayed(longPress, 650);      // long-press a slot → button customiser
                }
                invalidate();
                return true;
            }
            case MotionEvent.ACTION_MOVE: {
                if (vitalsDrag) {
                    vitalDragX = px; vitalDragY = py;
                    int h = locAt(px, py);
                    if (h == vitalDragLoc) h = -1;               // never highlight the item being held
                    if (h != vitalHover) { vitalHover = h; if (h >= 0) haptic(10); }
                    invalidate();
                    return true;
                }
                if (dragging) {
                    dragX = px; dragY = py;
                    boolean over = inHealthDrop(px, py);
                    String hover = null;
                    if (!over) {
                        int idx = emoteIndexAt(px, py);
                        if (idx >= 0 && dragId != null && idx < emoteBtns.size()
                                && !emoteBtns.get(idx).id.equals(dragId)) hover = emoteBtns.get(idx).id;
                    }
                    if ((over && !dragOver) || (hover != null && !hover.equals(dragHoverEmote))) haptic(10);
                    dragOver = over;
                    dragHoverEmote = hover;
                    invalidate();
                    return true;
                }
                if (pressedKey != null && !lpFired && holdBtn == null && vitalPendingLoc < 0) {
                    Hit cur = findHit(px, py);
                    if (cur == null || !cur.key.equals(pressedKey)) {
                        pressedKey = null;
                        handler.removeCallbacks(longPress);
                        invalidate();
                    }
                }
                return true;
            }
            case MotionEvent.ACTION_UP: {
                handler.removeCallbacks(longPress);
                handler.removeCallbacks(vitalLong);
                if (vitalsDrag) {
                    int src = vitalDragLoc;
                    int dst = locAt(px, py);
                    // the highlight goes out with the release, whatever happens next
                    vitalsDrag = false; vitalDragLoc = -1; vitalPendingLoc = -1; vitalHover = -1;
                    pressedKey = null;
                    if (src >= 0 && dst >= 0 && dst != src) swapVitalLocs(src, dst);
                    else invalidate();
                    return true;
                }
                vitalPendingLoc = -1;
                if (dragging) {
                    boolean over = inHealthDrop(px, py);
                    String id = dragId;
                    int targetIdx = over ? -1 : emoteIndexAt(px, py);
                    dragging = false; dragId = null; dragHoverEmote = null; dragOver = false; pressedKey = null;
                    if (id != null) {
                        if (over) {
                            if (favorites.contains(id)) {
                                // a favourite dragged onto the centre key leaves the favourites and returns to the pool
                                favorites.remove(id);
                                rebuildEmotes();
                                rebuildHits();
                                if (listener != null) listener.onFavoritesChanged(getFavorites());
                                notify(Lang.f("已取消收藏表情：{0}", Lang.t(labelOf(id))), true);
                            } else if (favorites.size() >= FAV_MAX) {
                                notify(Lang.f("表情收藏已满 · 最多 {0} 个", FAV_MAX), false);
                            } else {
                                favorites.add(id);
                                ppage = 0;
                                rebuildEmotes();
                                rebuildHits();
                                if (listener != null) listener.onFavoritesChanged(getFavorites());
                                notify(Lang.f("已收藏表情：{0}", Lang.t(labelOf(id))), true);
                            }
                        } else if (targetIdx >= 0 && targetIdx < emoteBtns.size()) {
                            String tid = emoteBtns.get(targetIdx).id;
                            if (!tid.equals(id)) {
                                int srcIdx = -1;
                                for (int i = 0; i < emoteBtns.size(); i++) if (emoteBtns.get(i).id.equals(id)) { srcIdx = i; break; }
                                if (srcIdx >= 0) swapEmoteSlots(srcIdx, targetIdx);
                            }
                        }
                    }
                    rebuildHits();
                    invalidate();
                    return true;
                }
                String k = pressedKey;
                pressedKey = null;
                if (holdBtn != null) {
                    if (!holdFired) { holdBtn.progress = 0f; }
                    holdBtn = null;
                    invalidate();
                    return true;
                }
                if (k != null && !lpFired && (!K_SETTINGS.equals(k) || preview)) fire(k);
                invalidate();
                return true;
            }
            case MotionEvent.ACTION_CANCEL:
                handler.removeCallbacks(longPress);
                handler.removeCallbacks(vitalLong);
                if (vitalsDrag) { cancelVitalDrag(); pressedKey = null; invalidate(); return true; }
                if (holdBtn != null) { holdBtn.progress = 0f; holdBtn = null; }
                dragging = false; dragId = null; dragHoverEmote = null; dragOver = false; pressedKey = null;
                invalidate();
                return true;
            default:
                return super.onTouchEvent(ev);
        }
    }

    private void fire(String k) {
        if (K_SETTINGS.equals(k)) {
            // preview mode: a tap on the mode capsule switches 飞船模式 ⇄ 玩家模式
            if (preview) { haptic(12); togglePreviewMode(); }
            return;
        }
        if (K_PREVIEW.equals(k)) {
            haptic(20);
            enterPreview();
            return;
        }
        if (K_HEALTH.equals(k)) {
            haptic(12);
            setVitalsOpen(!vitalsOpen);
            return;
        }
        if (K_VWATER.equals(k) || K_VHUNGER.equals(k)) return;     // tap: nothing; long-press drags the card
        if (K_VPANEL.equals(k) || k.startsWith(K_VTILE)) return;   // panel body / tile tap: handled by press or drag
        if (K_VRESET.equals(k)) {
            haptic(12);
            resetVitalDefaults();
            layoutVitals(); rebuildHits(); invalidate();
            if (listener != null) listener.onVitalSlotsChanged(getVitalSlotsCsv());
            notify("已恢复为水分与饥饿", true);
            return;
        }
        if (K_UPDATE_YES.equals(k)) {
            haptic(20);
            String v = updateVer;
            String u = updateApk == null || updateApk.isEmpty() ? updatePage : updateApk;
            setUpdateOpen(false);
            if (listener != null) listener.onUpdateChoice(true, v, u);
            return;
        }
        if (K_UPDATE_NO.equals(k)) {
            haptic(12);
            String v = updateVer;
            setUpdateOpen(false);
            if (listener != null) listener.onUpdateChoice(false, v, "");
            return;
        }
        if (K_CHECK_UPDATE.equals(k)) {
            haptic(12);
            if (listener != null) listener.onCheckUpdate();
            return;
        }
        if (K_LANG.equals(k)) { haptic(12); setLangOpen(!langOpen); return; }
        if (K_LANG_CLOSE.equals(k)) { haptic(12); setLangOpen(false); return; }
        if (k.startsWith("lang:")) {
            haptic(12);
            setLanguage(k.substring(5));
            return;
        }
        if (K_THEME.equals(k)) { haptic(12); setThemeOpen(!themeOpen); return; }
        if (K_THEME_CLOSE.equals(k)) { haptic(12); setThemeOpen(false); return; }
        if (K_THEME_FOLLOW.equals(k)) {
            haptic(12);
            setFollowTheme(true);
            return;
        }
        if (k.startsWith("theme:")) {
            haptic(12);
            chooseTheme(k.substring(6));
            return;
        }
        if (K_LINK.equals(k)) { haptic(12); setOverlay(!overlay); return; }
        if (K_CLOSE.equals(k)) { haptic(12); setOverlay(false); return; }
        if (K_APPLY.equals(k)) {
            haptic(20);
            commitInput();
            if (listener != null) listener.onLinkApply(linkHost, linkPass, linkToken);
            setOverlay(false);
            return;
        }
        if (k.startsWith("field:")) {
            haptic(12);
            String f = k.substring(6);
            inputField = f;
            inputText = "host".equals(f) ? linkHost : "passphrase".equals(f) ? linkPass : linkToken;
            if (listener != null) listener.onInputRequested(f, inputText);
            invalidate();
            return;
        }
        if (K_NOTIF.equals(k)) {
            // tap the bar / the expanded stack: expand everything, tap again to fold it back
            haptic(12);
            if (notifs.isEmpty()) return;
            notifExpand = !notifExpand;
            notifAnimAt = now();
            rebuildHits(); invalidate();
            return;
        }
        if (k.startsWith("ndel:")) {
            haptic(12);
            int i = Integer.parseInt(k.substring(5));
            if (i >= 0 && i < notifs.size()) notifs.remove(i);
            if (notifs.isEmpty()) notifExpand = false;
            rebuildHits(); invalidate();
            return;
        }
        if (K_SET_CLOSE.equals(k)) { haptic(12); setNotifSettings(false); return; }
        if (k.startsWith("ntog:")) {
            haptic(12);
            String id = k.substring(5);
            if (notifOn.contains(id)) notifOn.remove(id); else notifOn.add(id);
            if (listener != null) listener.onNotifSettingsChanged(getNotifEnabled());
            invalidate();
            return;
        }
        if (K_PREV.equals(k)) {
            haptic(12);
            if (shownMode == MODE_PLAYER) {
                int pages = Math.max(1, playerPages());
                setPlayerPage(ppage <= 0 ? pages - 1 : ppage - 1);
            } else {
                setPage(page <= 0 ? PAGES - 1 : page - 1);
            }
            return;
        }
        if (K_NEXT.equals(k)) {
            haptic(12);
            if (shownMode == MODE_PLAYER) {
                int pages = Math.max(1, playerPages());
                setPlayerPage(ppage >= pages - 1 ? 0 : ppage + 1);
            } else {
                setPage(page >= PAGES - 1 ? 0 : page + 1);
            }
            return;
        }
        if (K_START.equals(k)) {
            haptic(20);
            bootStart = now();
            // main power is off here: a cold ship needs the power command first, v_flightready
            // only arms flight systems and can be rejected while the main switch is still off
            String act;
            if (avail == null || avail.contains("v_power_set_on")) act = "v_power_set_on";
            else if (avail.contains("v_power_toggle")) act = "v_power_toggle";
            else act = "v_flightready";
            sendAction(act);
            rebuildHits();
            invalidate();
            return;
        }
        if (K_MODE.equals(k)) {
            haptic(12);
            Snapshot s = snap;
            boolean scm = s != null && s.masterMode != null && s.masterMode.contains("SCM");
            sendAction(scm ? "v_master_mode_set_nav" : "v_master_mode_set_scm");
            return;
        }
        if (K_TURRET.equals(k)) {
            // one button: 1st turret → 2nd → … → leave remote-turret control, then start over.
            // Leaving a turret never leaves the seat.
            haptic(12);
            int n = turretCount();
            if (n <= 0) { notify("这艘飞船没有可用的远程炮塔", false); return; }
            if (listener == null && !preview) return;
            // telemetry says we are no longer in a turret (e.g. left with the game's own key):
            // the stale "next/exit" step must not fire a seat exit — start over at turret 1 instead
            if (!inTurret && !likelyInTurret() && turretIdx > 0 && now() - turretCmdAt > 2500) turretIdx = 0;
            if (turretIdx < n) {
                int nxt = turretIdx + 1;
                String act = "v_enter_remote_turret_" + nxt;
                turretIdx = nxt;
                turretPendingAct = act; turretPendingIdx = nxt; turretPendingExit = false;
                turretCmdAt = now(); turretExitAt = 0;
                turretOpen = false;
                updateStates(snap);
                invalidate();
                sendAction(act);
                listener.onRefreshActions();
                return;
            }
            exitRemoteTurret();
            return;
        }
        if (k.startsWith("emote:")) k = k.substring(6);
        Btn b = findBtn(k);
        if (b == null || (listener == null && !preview)) return;
        if (b.empty) return;
        haptic(12);
        if (!b.available) { notify(Lang.f("「{0}」当前不可用", Lang.t(b.cn)), false); return; }
        if (K_MINING.equals(b.id) || K_SALVAGE.equals(b.id)) {
            // each industrial key toggles its own mode: tap once to enter, tap again to return
            // to the master mode's primary operator mode (combat → guns/turret, cruise → quantum)
            boolean mining = K_MINING.equals(b.id);
            String raw = snap != null && snap.hasActor && snap.operatorMode != null ? snap.operatorMode : "";
            boolean active = raw.contains(mining ? "MINING" : "SALVAGE");
            if (active) {
                sendAction(masterReturnAction());
                notify("已返回主模式", true);
            } else {
                sendAction(mining ? "v_set_mining_mode" : "v_set_salvage_mode");
            }
            return;
        }
        if ("v_transform_cycle".equals(b.id)) {
            // Only command an explicit target state when telemetry tells us where the wings are; the
            // explicit deploy / retract actions are ignored by some ships, so a command that does not
            // move the wings switches the button back to the game's own cycle action.
            boolean deployed = xformBelieved();
            String act = "v_transform_cycle";
            boolean explicit = false;
            if (xformTeleKnown() && !xformExplicitBroken) {
                String want = deployed ? "v_transform_retract" : "v_transform_deploy";
                if (avail == null || avail.contains(want)) { act = want; explicit = true; }
            }
            xformLocal = !deployed;
            xformAt = now();
            xformCmdAt = xformAt;
            xformCmdExplicit = explicit;
            xformExpectDeployed = !deployed;
            updateStates(snap);
            invalidate();
            sendAction(act);
            return;
        }
        if ("v_transform_deploy".equals(b.id) || "v_transform_retract".equals(b.id)) {
            xformLocal = "v_transform_deploy".equals(b.id);
            xformAt = now();
            updateStates(snap);
            invalidate();
        }
        sendAction(b.id);
    }

    /**
     * Leaving mining / salvage returns to the operator mode tied to the current master mode:
     * combat (SCM) → guns / turret mode, cruise (NAV) → quantum navigation. Falls back to the
     * flight mode when the primary action is not exposed by the ship.
     */
    private String masterReturnAction() {
        Snapshot s = snap;
        String m = s != null && s.masterMode != null ? s.masterMode : "";
        String act;
        if (m.contains("NAV")) act = "v_set_quantum_mode";
        else if (m.contains("SCM")) act = "v_set_guns_mode";
        else act = "v_set_flight_mode";
        if (avail != null && !avail.contains(act)) {
            if (avail.contains("v_set_flight_mode")) act = "v_set_flight_mode";
            else if (m.contains("NAV") && avail.contains("v_set_guns_mode")) act = "v_set_guns_mode";
            else if (!m.contains("NAV") && avail.contains("v_set_quantum_mode")) act = "v_set_quantum_mode";
        }
        return act;
    }

    /** True when telemetry reports a definite wing state (not UNSPECIFIED / missing). */
    private boolean xformTeleKnown() {
        Snapshot s = snap;
        if (s == null || !s.hasTransform) return false;
        String tr = stripEnum(s.transform);
        return "DEPLOYED".equals(tr) || "DEPLOYING".equals(tr) || "RETRACTED".equals(tr) || "RETRACTING".equals(tr);
    }

    private boolean xformTeleDeployed() {
        String tr = stripEnum(snap.transform);
        return "DEPLOYED".equals(tr) || "DEPLOYING".equals(tr);
    }

    /** Wing state as far as we know it: telemetry first, the local belief otherwise. */
    private boolean xformBelieved() {
        if (xformTeleKnown()) return xformTeleDeployed();
        return xformLocal;
    }

    private static boolean apiHoldAction(String id) {
        // only these are listed as holdable by the telemetry API; the other hold keys (self-destruct,
        // eject) are local hold-to-confirm gestures and must be fired as a plain tap on release
        return "v_invoke_ping".equals(id) || "v_scanning_trigger_scan".equals(id);
    }

    /** Called from onDraw so the long-press progress bar animates. */
    private void tickHold() {
        if (holdBtn == null) return;
        float p = clamp01((now() - holdStart) / (float) HOLD_MS);
        holdBtn.progress = p;
        if (p >= 1f && !holdFired) {
            holdFired = true;
            haptic(28);
            if (apiHoldAction(holdBtn.id)) sendActionHold(holdBtn.id, (int) HOLD_MS);
            else sendAction(holdBtn.id);
        }
    }
}
