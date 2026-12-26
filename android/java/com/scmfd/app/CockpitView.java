package com.fuyoo.starbox;

import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.Rect;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.os.Handler;
import android.os.Looper;
import android.view.HapticFeedbackConstants;
import android.view.MotionEvent;
import android.view.View;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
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
        /** 17.0.4-r2: same as above, with the caret placed at {@code cursor} (tap inside existing text). */
        default void onInputRequested(String field, String current, int cursor) { onInputRequested(field, current); }
        /** 17.0.4-r2: open the feedback form in the browser. */
        default void onOpenFeedback() {}
        /** 17.0.4-r3: long-press "自定义音效" → open the system audio file picker. */
        default void onPickCustomSound() {}
        /** 17.0.4-r3: mobile playback source changed (0 = bridge PC, 1 = this device, -1 = off). */
        default void onKeySoundSourceChanged(int source) {}
        /** The user pressed 连接: apply bridge host + telemetry passphrase. */
        void onLinkApply(String host, String passphrase, String token);
        /** The user tapped 检测新版本 in the language panel: check for a newer release now. */
        void onCheckUpdate();
        /** The user answered the update prompt: true → open {@code url}; false → remember {@code version}. */
        void onUpdateChoice(boolean update, String version, String url);
        /** The user picked a theme colour or toggled 跟随游戏所驾驶船舶配色 (persisted by the activity). */
        void onThemeChanged(boolean followShip, String key);
        /** The user dropped a colour onto the player-mode theme tile (empty string = default). */
        default void onPlayerThemeChanged(String key) {}
        // ---- VerseCopilot voice ring (single bridge /api/voice/*, or local preview queue)
        default void onVoiceSet(String field, String value) {}
        default void onVoiceToggle(String key, boolean value) {}
        default void onVoicePreset(String preset) {}
        default void onVoiceAi(String apiKey, String baseUrl, String model, boolean clear, boolean test) {}
        default void onVoiceTest(String text) {}
        default void onVoiceRestart() {}
        default void onVoiceAutoland(boolean start) {}
        /** Persistent preview queue changed (never contains the API key itself). */
        default void onVoicePendingChanged() {}
        /** Key feedback: sound preset index (0 off), vibration on/off and strength (0-100). */
        default void onKeyFeedback(int sound, boolean haptic, int level) {}
        /** Key feedback with explicit sound volume (0-100). */
        default void onKeyFeedback(int sound, boolean haptic, int level, int volume) { onKeyFeedback(sound, haptic, level); }
        /** Play the key tone only (no save, no vibration) for ordinary action taps. */
        default void onKeySound(int sound, int volume) {}
        /** Open the author's support page (爱发电). */
        default void onOpenSupport() {}
        /** Open the author's Ko-fi support page. */
        default void onOpenKofi() {}
        /** Bring up the system vibration / touch-feedback settings when the system blocks haptics. */
        default void onOpenSystemHaptics() {}
        // ---- 17.0.6Beta 小队远程信息共享（本机桥接 /api/squad/* + /api/voice/ptt|speak）
        default void onSquadApi(String action, JSONObject body) {}
        default void onSquadInvite() {}
        default void onSquadPtt(boolean press) {}
        default void onSquadSpeak(String text) {}
        default void onSquadCopy(String text) {}
        default void onSquadClipboard() {}
        default void onSquadVoiceAlerts(boolean enabled) {}
        // ---- 离线语音指令 / 语音唤醒（17.0.6-beta）
        default void onVoiceCmdSettingChanged(boolean enabled, boolean debug, boolean confirm, boolean pinyin) {}
        default void onVoiceCmdStart() {}   // 按住说话
        default void onVoiceCmdStop() {}    // 松手，出结果
        default void onVoiceCmdCancel() {}
        default void onVoiceCmdReload() {}  // 丢掉已加载的模型，下次重新加载
        default void onVoiceCmdWarm() {}    // 进到语音指令页，提前把模型加载好
        default void onVoiceCmdModelChanged(String key) {}
        default void onWakeSettingChanged(boolean enabled, String presetsCsv, String custom, int sensitivity) {}
        // ---- 识别设置：语音助手扩展包 / 热词 / 声纹
        default void onRecogSourceChanged(boolean bridge) {}
        default void onAsstRefresh() {}
        default void onAsstInstall() {}
        default void onAsstUninstall() {}
        default void onAsstModelSelect(String name) {}
        default void onAsstDownloadModel(String name) {}
        default void onAsstConfig(String model, String llmMode, String baseUrl, String llmModel, String apiKey, boolean clearKey) {}
        default void onAsstTest(String kind) {}
        default void onHotSettingChanged(boolean on, String custom) {}
        default void onVpSettingChanged(int mode, int location, int thrLevel) {}
        default void onVpEnrollReset() {}
        default void onVpEnrollStart() {}
        default void onVpEnrollStop() {}
        default void onVpDelete() {}
        default void onVpRefresh() {}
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
    // StarBoxV voice ring (VerseCopilot console, same geometry as the web cockpit 18.0.0V). R_IN keeps
    // the shield / vitals rim clear; the enlarged ring fills the centre band and is allowed to sit over
    // the top notification bar / bottom speed row while leaving the side columns untouched.
    private static final float RING_RIN = 206f, RING_ROUT = 390f, RING_HALO = 416f;
    private static final long RING_OPEN_MS = 240L, RING_CLOSE_MS = 160L;
    private static final int RING_ROOT = 0, RING_VOICE = 1, RING_ALERTS = 2, RING_VOLUME = 3, RING_PRESET = 4, RING_STATUS = 5;
    private static final String K_RING_CENTER = "__ringcenter";
    private static final long SPLASH_MS = 2600L, REVEAL_MS = 1200L, BOOT_MS = 1300L, HOLD_MS = 1500L;
    /** Page / mode cross-fade: the old scene fades out while the new one fades in, background untouched. */
    private static final long XFADE_MS = 190L;
    /** How long a raw mode change must hold before the scene switches to it. */
    private static final long MODE_SETTLE_MS = 320L;
    /** Minimum time the waiting screen stays up after leaving the seat (telemetry may already say on foot). */
    private static final long EXIT_MIN_MS = 800L;
    /** Upper bound when the game does not report a locomotion state at all. */
    private static final long EXIT_MAX_MS = 1800L;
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
        /** 0 = rectangle, 1 = circle (centre ring toggle), 2 = annular sector (ring button). */
        final int shape;
        final float cx, cy, cr, r0, r1, ac, ah;
        Hit(String k, float l, float t, float r, float b) {
            key = k; this.l = l; this.t = t; this.r = r; this.b = b;
            shape = 0; cx = 0f; cy = 0f; cr = 0f; r0 = 0f; r1 = 0f; ac = 0f; ah = 0f;
        }
        private Hit(String k, int shape, float ax, float ay, float cr, float r0, float r1, float ac, float ah) {
            key = k; this.shape = shape; this.cx = ax; this.cy = ay; this.cr = cr;
            this.r0 = r0; this.r1 = r1; this.ac = ac; this.ah = ah;
            float rad = Math.max(cr, r1);
            l = ax - rad; t = ay - rad; r = ax + rad; b = ay + rad;
        }
        static Hit circle(String k, float cx, float cy, float cr) {
            return new Hit(k, 1, cx, cy, cr, 0f, 0f, 0f, 0f);
        }
        static Hit sector(String k, float cx, float cy, float r0, float r1, float ac, float ah) {
            return new Hit(k, 2, cx, cy, 0f, r0, r1, ac, ah);
        }
        boolean has(float x, float y) {
            if (shape == 1) {
                float dx = x - cx, dy = y - cy;
                return dx * dx + dy * dy <= cr * cr;
            }
            if (shape == 2) {
                float dx = x - cx, dy = y - cy;
                float rr = (float) Math.hypot(dx, dy);
                if (rr < r0 || rr > r1) return false;
                float da = (float) Math.atan2(dy, dx) - ac;
                float norm = (float) Math.atan2(Math.sin(da), Math.cos(da));
                return Math.abs(norm) <= ah;
            }
            return x >= l && x <= r && y >= t && y <= b;
        }
    }

    /** One sector of the voice ring (built fresh each frame from the live voice state). */
    private static class RingItem {
        String key = "", icon = "", label = "", val = "", sub = "", badge = "";
        boolean on = false, disabled = false, accent = false, back = false, noop = false, adjust = false;
        String tuneKey = "";
    }

    private static class RingModel {
        final List<RingItem> items = new ArrayList<>();
        String title = "", sub = "";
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
            {"flight", "飞行", "FLIGHT"}, {"power", "能量", "POWER"}, {"doors", "系统", "SYSTEM"},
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
                    "v_atc_loading_area_request", "v_light_amplification_toggle", "v_lock_all_ports", "v_unlock_all_ports"},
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
    private final String[] pageEn = {"FLIGHT", "POWER", "SYSTEM", "COMBAT"};
    // StarBoxV voice ring state (VerseCopilot console)
    private boolean ringOpen = false;
    private int ringView = RING_ROOT, ringPage = 0, ringMode = MODE_SHIP;
    private long ringAt = 0L, ringCloseAt = 0L;
    private boolean ringKeep = false;
    private VoiceState voice = new VoiceState();
    private final VoicePending vPending = new VoicePending();
    private boolean aiOpen = false;
    private long aiAt = 0L;
    private String aiDraftKey = "", aiDraftBase = "", aiDraftModel = "";
    private final float[] aiPanelR = new float[4], aiClearR = new float[4], aiCancelR = new float[4],
            aiSaveR = new float[4], aiSaveTestR = new float[4], aiNoteR = new float[4];
    private final float[][] aiFieldR = new float[][]{new float[4], new float[4], new float[4]};
    private final Path ringPath = new Path(), ringClip = new Path();
    private final RectF ringRect = new RectF(), ringOuter = new RectF(), ringInner = new RectF();
    private final Paint ringPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint ringHaloPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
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
    private int inputCursor = 0;
    // 17.0.4-r2: eye toggles for passphrase / pairing code, golden feedback button
    private boolean linkEyePass = false, linkEyeToken = false;
    private final float[] setFeedbackR = new float[4];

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
    /** Non-null placeholder used only while drawing offline preview before any telemetry arrives. */
    private final Snapshot emptySnap = new Snapshot();
    private String host = "192.168.137.1:8787";
    private boolean passphraseSet = false;
    private int page = 0;
    private Set<String> avail = null;
    /** Combat / self-destruct style controls stay dim on ground vehicles (never exposed by the bridge). */
    private static final String[] GROUND_BLOCKED = {"v_self_destruct", "v_eject", "__turret"};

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
    // ---- 17.0.6Beta 小队屏（与 Web cockpit.js 同版式；调整轮：单列可折叠成员栏 + 对讲机）
    private boolean squadOpen = false, squadVoiceAlerts = true;
    private long squadAt = 0L, squadToastAt = 0L, squadKickAt = 0L;
    private SquadState.Ui squadUi = new SquadState.Ui();
    private String squadBusy = null, squadErrMsg = "", squadToast = "", squadToastType = "", squadKickAsk = "";
    private String squadFormRoom = "", squadFormHost = "", squadFormCode = "", squadFormInvite = "";
    private static final String[] SQUAD_INPUT_KEYS = {"sq_room", "sq_host", "sq_code", "sq_invite"};
    private final float[] squadBtnR = new float[4], squadBackR = new float[4], squadCreateR = new float[4], squadJoinR = new float[4],
            squadLeaveR = new float[4], squadRotateR = new float[4], squadInviteR = new float[4], squadPttR = new float[4], squadAlertsR = new float[4],
            sigR = new float[4];
    private final float[][] squadFieldR = new float[4][4];     // 0 room, 1 host, 2 code, 3 invite
    private final List<float[]> squadCardR = new ArrayList<>();
    private final List<float[]> squadKickR = new ArrayList<>();
    private final List<String> squadKickId = new ArrayList<>();
    private boolean squadJoinRequested = false;
    // ---- 17.0.6Beta adjust：成员栏（单列、可折叠、可滚动）+ 对讲机
    // 17.0.6Beta adjust（移动端）：成员栏 / 底栏加高、字号放大（易读易操作）；成员栏与小队人数不设显示上限（16 仅用于中心圈小光点）
    private static final float SQ_BAR_H = 108f, SQ_MEMBER_H = 166f, SQ_MEMBER_GAP = 12f, SQ_PANEL_GAP = 10f;
    private static final int SQ_ORBIT_MAX = 16;
    private static final float SQ_FIELD_FS = 27f, SQ_FIELD_MIN = 16f, SQ_FIELD_PAD = 18f;
    // 量子中断（成员 id → 到期时间戳）：黄色成员栏警告持续 4 秒
    private final java.util.Map<String, Long> sqInterruptAt = new java.util.HashMap<>();
    // 移动端未连接页：上下两板块 + 滚动（内容坐标 → 屏幕坐标需减去 sqFormScroll）
    private float sqFormScroll = 0f, sqFormScrollTarget = 0f, sqFormScrollMax = 0f, sqFormDragStart = 0f, sqFormDownX = 0f, sqFormDownY = 0f;
    private boolean sqFormDragging = false, sqFormMoved = false;
    private String sqFormPress = null;
    private long sqFormLast = 0L;
    // 中心圈小队光点（Web drawSquadOrbitDots 的 Android 版；每名成员一个，显示上限 16）
    private static final class SqDot { float ang, rad, alpha, sc, seed, fx, fy, vx, vy; boolean leaving; int col = C.MINT; }
    private final java.util.Map<String, SqDot> sqOrbit = new java.util.HashMap<>();
    private final java.util.List<SqDot> sqOrbitOut = new java.util.ArrayList<>();
    private int sqOrbitScene = -1;
    private long sqOrbitLast = 0L;
    // v5：光点固定在槽位原地漂浮（不再公转）；点击光点 → 在其旁显示对应成员 ID 3 秒
    private static final long ORBIT_LABEL_MS = 3000L;
    private final java.util.Map<String, float[]> sqOrbitHits = new java.util.HashMap<>();   // id → {x, y, r}（屏幕坐标，仅 alpha > 0.25）
    private String sqOrbitLabelId = "";
    private long sqOrbitLabelUntil = 0L;
    private float sqOrbitLabelX = 0f, sqOrbitLabelY = 0f, sqOrbitLabelR = 0f;
    private String sqDotDownId = "";
    private float sqDotDownX = 0f, sqDotDownY = 0f;
    private boolean sqDotMoved = false;

    private boolean sqInterruptActive(String id, long now) {
        if (id == null) return false;
        Long u = sqInterruptAt.get(id);
        return u != null && u > now;
    }
    private final java.util.Map<String, Boolean> sqExpanded = new java.util.HashMap<>();
    private final java.util.Map<String, Float> sqExpAnim = new java.util.HashMap<>();
    private float sqScroll = 0f, sqScrollTarget = 0f, sqScrollMax = 0f;
    private long sqLastFrame = 0L;
    private boolean sqDragScroll = false, sqTapMoved = false;
    private float sqDownY = 0f, sqDownX = 0f, sqDragStartTarget = 0f;
    private String sqTapId = null;
    private boolean sqPttVoxDown = false;
    private String sqSliderDrag = null;
    private final float[][] sqSliderR = new float[2][4];       // 0 麦克风音量, 1 接收音量
    private final float[] sqRadioOffR = new float[4], sqRadioVoxR = new float[4], sqRadioPttModeR = new float[4],
            sqMicR = new float[4], sqSpkR = new float[4], sqPttBtnR = new float[4];
    // ---- 17.0.6Beta v4：音频设备选择（点音量块图案标志上方倒三角 → 拉出设备菜单）+ 自动组队
    private final float[] sqDevMicR = new float[4], sqDevSpkR = new float[4], sqDevPanelR = new float[4], sqDevRefreshR = new float[4];
    private final List<float[]> sqDevItemR = new ArrayList<>();
    private final List<String> sqDevItemKey = new ArrayList<>();
    private String sqDevMenu = null, sqDevMsg = "";
    private long sqDevAt = 0L, sqDevReqAt = 0L;
    private JSONArray sqDevList = null;
    private float sqListTop = 162f, sqListBottom = 600f, sqBarTop = 690f;
    private final List<String> sqRowId = new ArrayList<>();
    private final java.util.Map<String, float[]> sqTrack = new java.util.HashMap<>();  // id → {hp,shd,hull,flashCol,flashAt,healUntil}
    // ---- 17.0.6Beta adjust：长按主界面中心圈 → 语音识别大气泡
    private boolean vbActive = false, vbDown = false;
    private String vbState = "", vbText = "", vbReply = "", vbMsg = "";
    private long vbAt = 0L, vbUntil = 0L;
    private final Runnable vbLong = new Runnable() {
        @Override public void run() {
            if (lpFired || pressedKey == null || !K_RING_CENTER.equals(pressedKey)) return;
            if (!ringAllowed()) return;
            lpFired = true; pressedKey = null;
            if (ringOpen) closeRing(false);
            vbBegin();
        }
    };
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
    /** 玩家模式主题色: brand key dropped onto the player-mode tile ("" = default on-foot palette). */
    private String playerThemeKey = "";
    private final float[] themePlayerR = new float[4];
    private String themePendingKey = null;     // colour tile held under the finger (long-press timer running)
    private boolean themeDragging = false, themeDropHot = false;
    private long themePressAt = 0, themeDropFlashAt = 0;
    private float themeDownX = 0f, themeDownY = 0f, themeGhostX = 0f, themeGhostY = 0f;
    private void tickThemeLongPress(long t) {
        if (themePendingKey == null || themeDragging || !settingsOpen || settingsTab != 1) return;
        if (t - themePressAt < 420L) return;
        themeDragging = true;
        themeGhostX = themeDownX; themeGhostY = themeDownY;
        themeDropHot = inRect(themePlayerR, themeGhostX, themeGhostY);
        haptic(22);
        invalidate();
    }
    // ---- full-screen settings page (17.0.0): left square tabs, right content, red exit top-right
    private boolean settingsOpen = false;
    private int settingsTab = 0;
    private long settingsAt = 0, settingsTabAt = 0;
    private float settingsScroll = 0f, settingsContentH = 0f;
    private float settingsDownY = 0f, settingsScroll0 = 0f; private boolean settingsScrolled = false;
    private final float[] setExitR = new float[4], setContentR = new float[4], setSupportR = new float[4], setKofiR = new float[4], setUpdateR = new float[4];
    private float setAuthorTitleY = 0f, setAuthorBodyY = 0f, setSupportY = 870f;
    private final float[][] setTabR = new float[6][4];
    // ---- 离线语音指令（设置第 4 个标签「语音指令」）
    private final float[] vcPttR = new float[4], vcStatusR = new float[4], vcEnableR = new float[4], vcConfirmR = new float[4], vcDebugR = new float[4], vcPinyinR = new float[4];
    private final float[] vcResultR = new float[4], vcConfirmYesR = new float[4], vcConfirmNoR = new float[4], vcReloadR = new float[4];
    private final float[] vcTextR = new float[4], vcSendR = new float[4];
    private final float[] vcModel14R = new float[4], vcModelCtcR = new float[4];
    private float vcListY = 0f, vcContentH = 0f;
    private boolean vcEnabled = true, vcDebug = false, vcConfirm = true, vcPinyin = false;
    private String vcModel = "zh14m";
    private int vcStateVal = 0;            // 0 idle · 1 loading · 2 listening · 3 finishing
    private String vcPartial = "", vcRaw = "", vcNorm = "", vcMatchedLabel = "", vcMatchedAction = "", vcMethod = "", vcResultText = "", vcError = "", vcInput = "";
    private boolean vcHasResult = false, vcResultOk = false, vcPttHeld = false;
    private String vcConfirmPending = null, vcConfirmLabel = "";
    private long vcConfirmUntil = 0L, vcLastExec = 0L, vcLastMs = 0L;
    private final java.util.ArrayList<String> vcLog = new java.util.ArrayList<>();
    // ---- 语音唤醒（设置页在「语音指令」页里，主驾驶舱页只显示一个小状态胶囊）
    private final float[] vcWakeR = new float[4];
    private final float[][] vcWakePresetR = new float[4][4], vcWakeSensR = new float[3][4];
    private final float[] vcWakeTextR = new float[4], vcWakeSaveR = new float[4];
    private boolean vcWake = false;
    private String vcWakePresets = "星盒", vcWakeCustom = "";
    private int vcWakeSens = 1;
    private int wakeStateVal = 0;          // 0 关闭 1 准备 2 待唤醒 3 识别中 4 我在听
    private String wakeNote = "", wakePartial = "", wakeHitWord = "", wakeFlash = "";
    private long wakeFlashUntil = 0L;
    // ---- 识别设置（第 5 个标签：本地模型 / 热词 / 语音助手扩展包 / 唤醒 / 声纹）
    private float recogContentH = 0f;
    private final float[] rsLocalR = new float[4], rsBridgeR = new float[4], rsCheckR = new float[4], rsInstallR = new float[4];
    private final float[][] rsPcModelR = new float[4][4];
    private final float[] rsDlSmallR = new float[4];
    private final float[] rsHotToggleR = new float[4], rsHotTextR = new float[4], rsHotSaveR = new float[4], rsHotResetR = new float[4];
    private final float[][] rsLlmModeR = new float[3][4];
    private final float[] rsLlmUrlR = new float[4], rsLlmModelR = new float[4], rsLlmKeyR = new float[4];
    private final float[] rsLlmSaveR = new float[4], rsLlmTestR = new float[4], rsLlmClearR = new float[4];
    private final float[][] rsVpModeR = new float[3][4], rsVpLocR = new float[2][4], rsVpThrR = new float[3][4];
    private final float[] rsVpEnrollR = new float[4], rsVpDelR = new float[4], rsVpHoldR = new float[4];
    private boolean vcHotOn = true;
    private String vcHotCustom = "";
    private boolean vcBridgeMode = false;
    private boolean asstInstalled = false, asstAsrReady = false, asstLlmConfigured = false;
    private String asstModel = "base", asstError = "", asstNote = "", asstDownload = "";
    private long asstNoteUntil = 0L;
    private String[] asstModels = {"base"};
    private String asstLlmMode = "off", asstLlmUrlDraft = "", asstLlmModelDraft = "", asstLlmKeyDraft = "";
    private boolean asstKeyHasNew = false;
    private int vpMode = 0, vpLoc = 0, vpThr = 1;
    private boolean vpLocalEnrolled = false, vpRemoteEnrolled = false, vpRemoteReady = false;
    private long vpLocalAt = 0L, vpRemoteAt = 0L;
    private int vpRemoteDim = 0;
    private int vpEnrollPass = 0, vpEnrollBusy = 0;
    private String vpNote = "";
    private boolean vpHeld = false;
    private static final String VP_READ_TEXT = "星盒你好，我是机长，请打开护盾，关闭主电源";
    private final float[][] soundOptR = new float[6][4];
    private final float[] soundSrcPcR = new float[4], soundSrcDevR = new float[4];
    private int keySoundSource = 1; // 0 = 桥接电脑, 1 = 此设备, -1 = 关闭
    private String customSoundName = "";
    private final float[] hapticToggleR = new float[4], sysVibR = new float[4];
    private final float[] volSliderR = new float[4], hapticSliderR = new float[4];
    private int sliderDrag = 0;             // 1 = key volume, 2 = haptic strength
    private int keySound = 1;               // 0 off, 1 crisp, 2 bubble, 3 mech, 4 chord
    private boolean keyHaptic = true;
    private int keyHapticLevel = 60;        // 0-100 strength
    private int keyVolume = 80;             // 0-100 key sound volume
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
    /** 飞船护盾恢复告警抑制：护盾数值持续上升时暂停低盾/破盾告警，停止恢复后再恢复判定。 */
    private float lastShieldFrac = -1f;
    private long shieldRecoverUntil = 0L;
    private static final long SHIELD_RECOVER_HOLD_MS = 700L;
    // ---- preview mode (link-lost screen): explore / customise the cockpit, never send input to the game
    private boolean preview = false;
    private int previewMode = MODE_SHIP;
    private final float[] previewBtnR = new float[4];
    // ---- update prompt (drawn above every other layer, modal)
    private final float[] updatePanelR = new float[4], updateYesR = new float[4], updateNoR = new float[4];
    private boolean updateOpen = false;
    private long updateAt = 0;
    private String updateVer = "", updatePage = "";

    private String pressedKey = null;
    private boolean lpFired = false;
    private long customPressAt = 0;   // 自定义音效长按进度条起点（650ms 满格）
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
    /** One-key start for spaceships: gen invalidates queued follow-ups on U / power off / seat exit. */
    private int shipStartGen = 0;
    private String shipStartCls = "";
    private String shipStartPowerAct = "";
    private int shipStartPowerTries = 0;
    private int shipStartPoll = 0;
    private boolean shipStartThrSent = false;
    /** Re-seat power recall: remember the pilot-seat one-key-start state across stepping out. */
    private final java.util.HashMap<String, Boolean> seatPowerWasOff = new java.util.HashMap<>();
    private final java.util.HashMap<String, String> seatPowerWasSig = new java.util.HashMap<>();
    private String seatHoldKey = "", seatHoldEntrySig = "", leftPilotKey = "";
    private int seatHoldEntrySub = 0;
    private long seatHoldSince = 0L, seatHoldUserAt = 0L, seatHoldCandAt = 0L;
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
    private boolean leaveByVehLoss = false;   // leaveAt came only from a dropped vehicle.state (may be a blip)
    private long enterAt = 0;                 // when the enter-seat transition started (0 = not entering)
    private String waitWhy = null;            // extra reason shown on the waiting screen

    // ---- StarBoxVM boarding sequence (17.0.0 final): sitting down from on-foot first shows the
    //      WAITING page (player mode lost), then once telemetry identifies the vehicle — or after a
    //      short grace period when a ground vehicle only exposes actor.seated — the boarding
    //      animation runs for 2.5 s with a linear 0→100% progress bar and only then hands over to
    //      载具模式. It cannot be skipped by tapping.
    private static final long BOARD_MS = 2500L;
    private static final long BOARD_FADE_MS = 320L;
    private static final long BOARD_MAX_MS = 24000L;   // hard stop if the cockpit never arrives
    private static final long WAIT_BEFORE_BOARD_MS = 900L; // waiting page beat before the vehicle is identified
    // RSI Ursa & some other ground vehicles can stay actor.seated without a vehicle.state frame until
    // powered on — wait briefly for the real identity, then run the boarding card with a generic
    // "VEHICLE" label and live-upgrade it the moment the real vehicle frame arrives.
    private static final long SEAT_BOARD_WAIT_MS = 1700L;
    private static final long ENTER_BOARD_MAX_MS = 12000L;
    private long boardAt = 0L;
    private boolean boardHold = false;                 // 2.5 s boarding animation is running
    private boolean boardPending = false;              // entering wait page, vehicle not identified yet
    private boolean enterFromPlayer = false;           // the enter-seat transition came from on-foot mode
    private long boardDoneAt = 0L;                     // when 100% was reached → fade-out starts
    private float boardProgAtDone = 1f;
    private String boardName = "", boardMaker = "", boardClass = "", boardBrandKey = "RSI";
    // Local ground-vehicle power model: ground telemetry frequently omits the power/flight blocks.
    // It is used only when a ground vehicle reports no power block, and mirrors real button presses.
    private boolean groundSimActive = false;
    private String groundSimKey = "";
    private boolean gsPwr = false, gsWpn = false, gsThr = false, gsShld = false, gsCool = false;
    private boolean gsLife = false, gsGrav = false, gsRadr = false, gsEmit = false;
    private boolean gsLights = false;
    private String gsDoorLock = "", gsDoorOpen = "", gsPortLock = "";
    private String groundSpeedNoticeKey = "";
    private boolean lightsOptActive = false, lightsOptVal = false;
    private long lightsOptAt = 0L;
    private boolean doorOptActive = false;
    private String doorOptLock = "", doorOptOpen = "";
    private long doorOptAt = 0L;
    private String doorAnimTarget = "";
    private long doorAnimAt = 0L;
    private String doorLocalState = "CLOSED";
    private String doorLocalShipKey = "";
    private long doorLocalAt = 0L;
    // Ship hull port locks (端口全锁 / 端口全解 / 切换端口锁): the game sends no telemetry for them,
    // so they keep their own optimistic state — completely separate from the interior door lock.
    private String portOptLock = "";
    private String portOptShipKey = "";
    private String lastShipName = "", lastShipMaker = "", lastShipClass = "";
    private long lastShipAt = 0L;

    /** True for seat-label tokens that carry no vehicle name (e.g. ANVL_Paladin_co_pilot_seat_…). */
    private static boolean seatRoleToken(String tok) {
        return Snapshot.isSeatRoleToken(tok);
    }

    /**
     * Recover a vehicle identity from a seat label alone, e.g. RSI_Ursa_Driver → {Ursa, RSI,
     * RSI_Ursa}. Returns null for generic labels (Pilot, Driver, ANVL_xxx_Pilot) with no model part.
     */
    private static String[] seatLabelIdentity(String seatRaw) {
        String seat = seatRaw == null ? "" : seatRaw.trim();
        if (seat.isEmpty()) return null;
        String[] parts = seat.split("_");
        int end = parts.length;
        while (end > 0 && seatRoleToken(parts[end - 1])) end--;
        if (end < 2) return null;
        String code = parts[0].toUpperCase(java.util.Locale.US);
        StringBuilder cls = new StringBuilder(code);
        StringBuilder disp = new StringBuilder();
        for (int i = 1; i < end; i++) {
            cls.append('_').append(parts[i]);
            if (disp.length() > 0) disp.append(' ');
            String w = parts[i].toLowerCase(java.util.Locale.US);
            disp.append(w.substring(0, 1).toUpperCase(java.util.Locale.US)).append(w.substring(1));
        }
        return new String[]{disp.toString(), code, cls.toString()};
    }

    /** Pure English model name for the boarding title card, e.g. ANVL_Paladin → PALADIN,
     *  ANVL_Paladin_Mk2 → PALADIN MK2, RSI_Ursa → URSA (uppercase card title). Localized vehicle.state.name (like
     *  "铁砧 圣骑士") is deliberately NOT used so the card never swaps to a mixed/localized name. */
    private static String classToModelName(String raw) {
        String c = raw == null ? "" : raw.trim();
        if (c.isEmpty()) return "";
        String[] parts = c.split("_");
        int end = parts.length;
        while (end > 0 && seatRoleToken(parts[end - 1])) end--;
        if (end <= 0) return "";
        int start = 0;
        if (end >= 2) {
            String first = parts[0];
            // Strip manufacturer code prefixes such as ANVL / RSI / MISC, but keep a model word
            // like Aurora in Aurora_Mk2 (mixed case).
            if (first.matches("[A-Z]{2,6}") && !first.matches(".*\\d.*")) start = 1;
        }
        StringBuilder out = new StringBuilder();
        for (int i = start; i < end; i++) {
            String tok = parts[i] == null ? "" : parts[i].trim();
            if (tok.isEmpty()) continue;
            if (out.length() > 0) out.append(' ');
            out.append(tok.toUpperCase(java.util.Locale.US));
        }
        return out.toString().trim();
    }

    private static boolean hasCjk(String v) {
        if (v == null) return false;
        for (int i = 0; i < v.length(); i++) {
            char ch = v.charAt(i);
            if (ch >= 0x2E80 && ch <= 0x9FFF) return true;
        }
        return false;
    }

    /**
     * Resolve the piloted vehicle's boarding identity. Prefer real vehicle.state fields; when a
     * ground vehicle only exposes actor.seated + seatName (RSI Ursa before power-on), recover the
     * class/name from the seat label so the dedicated boarding card is still shown instead of the
     * generic "VEHICLE" fallback. Returns {name, maker, class} or null when nothing is known.
     */
    private String[] boardingIdentity(Snapshot s) {
        if (s == null) return null;
        String nm = Snapshot.cleanVehicleName(s.shipName);
        String mk = s.shipMaker == null ? "" : s.shipMaker.trim();
        String cl = Snapshot.cleanVehicleClass(s.shipClass);
        // Boarding cards always use a pure English model name. Derive it from the internal class
        // name first (ANVL_Paladin -> Paladin); fall back to an ASCII name, then to the seat label.
        String model = classToModelName(cl);
        if (!model.isEmpty()) {
            return new String[]{model, mk, cl};
        }
        if (hasCjk(nm)) nm = "";
        if (!nm.isEmpty() || !mk.isEmpty() || !cl.isEmpty()) {
            if (nm.isEmpty() && cl.isEmpty()) return null;
            return new String[]{nm, mk, cl};
        }
        String[] fromSeat = seatLabelIdentity(s.seatName);
        if (fromSeat != null) return fromSeat;
        // very recent vehicle.state from the same cockpit beat (e.g. a frame right before seating)
        if (!lastShipName.isEmpty() && lastShipAt > 0L && now() - lastShipAt < 12000L) {
            String lm = classToModelName(lastShipClass);
            if (!lm.isEmpty()) return new String[]{lm, lastShipMaker, lastShipClass};
            if (hasCjk(lastShipName)) return null;
            return new String[]{lastShipName, lastShipMaker, lastShipClass};
        }
        return null;
    }

    /** Seat-only ground vehicles have no vehicle.state yet — backfill their identity so the star
     *  bar, theme and panels show the real vehicle name / manufacturer instead of STARBOX defaults. */
    private void applySeatIdentity(Snapshot s) {
        if (s == null || s.hasVehicle) return;
        String nm = Snapshot.cleanVehicleName(s.shipName);
        String mk = s.shipMaker == null ? "" : s.shipMaker.trim();
        String cl = Snapshot.cleanVehicleClass(s.shipClass);
        if (!nm.isEmpty() || !mk.isEmpty() || !cl.isEmpty()) return;
        String[] id = seatLabelIdentity(s.seatName);
        if (id == null) return;
        s.shipName = id[0]; s.shipMaker = id[1]; s.shipClass = id[2];
    }

    /** True when the boarding card's 100% hand-over can show a populated vehicle panel.
     *  A real vehicle.state with identity is required: seat-only snapshots must keep the bar at
     *  99% until the real telemetry frame arrives (ground vehicles are promoted to a synthesized
     *  full vehicle snapshot by prepareGroundSnapshot before this check). */
    private boolean boardInfoReady(Snapshot s) {
        if (s == null) return false;
        String[] id = boardingIdentity(s);
        boolean named = id != null && ((id[0] != null && !id[0].trim().isEmpty())
                || (id[2] != null && !id[2].trim().isEmpty()));
        return named && s.hasVehicle;
    }

    /** Ground vehicles often omit power / flight / health / shields fields. Promote a seat-only
     *  ground vehicle to a normal vehicle snapshot (so it never shows the empty "telemetry pending"
     *  panel), synthesize a local power model when the game sends no power block, and fill only the
     *  missing readouts so every panel behaves exactly like a spaceship cockpit. */
    private void prepareGroundSnapshot(Snapshot s) {
        if (s == null) return;
        if (!isGroundVehicle(s)) { groundSimActive = false; groundSimKey = ""; return; }
        if (!s.hasVehicle) {
            // applySeatIdentity() already backfilled the name / maker / class from the seat label.
            if ((s.shipName == null || s.shipName.trim().isEmpty())
                    && (s.shipClass == null || s.shipClass.trim().isEmpty())) return;
            s.seatOnly = false;
            s.hasVehicle = true;
            s.groundSynthetic = true;
            s.shipType = "VEHICLE_TYPE_GROUND";
        }
        String key = ((s.shipClass == null ? "" : s.shipClass) + "|" + (s.shipName == null ? "" : s.shipName))
                .trim().toLowerCase(java.util.Locale.US);
        if (!key.equals(groundSimKey)) {
            groundSimKey = key;
            gsPwr = gsWpn = gsThr = gsShld = gsCool = gsLife = gsGrav = gsRadr = gsEmit = false;
            gsLights = false; gsDoorLock = ""; gsDoorOpen = ""; gsPortLock = "";
            groundSimActive = false;
        }
        if (!s.hasPower && !s.groundSynthetic) {
            // Some ground vehicles report no power block even while already powered. Positive speed,
            // live lights, or positive shields / a NOMINAL lamp prove the vehicle is switched on;
            // an explicit OFF lamp (e.g. keyboard U cuts main power) switches the local model off.
            String ap = s.annPwr == null ? "" : s.annPwr.toUpperCase(java.util.Locale.US);
            boolean annNominal = ap.contains("NOMINAL");
            boolean annOff = ap.endsWith("_OFF");
            boolean poweredHint = annNominal
                    || (s.hasSpeed && s.speed > 0.5f)
                    || (s.hasLights && s.lightsOn)
                    || (s.hasShield && s.shieldLevel > 0.05f);
            if (poweredHint) {
                gsPwr = gsWpn = gsThr = gsShld = gsCool = gsLife = gsGrav = gsRadr = gsEmit = true;
                if (s.hasLights && s.lightsOn) gsLights = true;
                groundSimActive = true;
            } else if (annOff && groundSimActive) {
                groundSimAll(false);
                gsLights = false;
            }
        }
        if (!s.hasPower || s.groundSynthetic) {
            groundSimActive = true;
            applyGroundLocalPower(s);
        } else {
            // A real telemetry power block is authoritative and must replace any earlier synthetic
            // local model, otherwise a powered vehicle would stay stuck on the one-key start plate.
            // Mirror it into the local model too so a later seat-only / synthetic frame cannot revert
            // the panel to a stale power state (e.g. after toggling the ground vehicle with U).
            groundSimActive = false;
            boolean on = s.powerOn();
            gsPwr = gsWpn = gsThr = gsShld = gsCool = gsLife = gsGrav = gsRadr = gsEmit = on;
            if (s.hasLights) gsLights = s.lightsOn;
        }
        if (!s.hasHealth) { s.hasHealth = true; s.health = 1f; }
        boolean power = s.powerOn() && s.pwShld;
        if (!s.hasShield || ((s.shieldFaces == null || s.shieldFaces.length == 0) && s.shieldLevel <= 0f)) {
            float lv = power ? 1f : 0f;
            s.hasShield = true; s.shieldLevel = lv; s.shieldFaces = new float[]{lv};
        }
        // Remember locally mirrored light/lock state on every freshly parsed frame so clicking the
        // controls gives immediate feedback even when the game omits those optional fields.
        if (groundSimActive) {
            s.hasLights = true; s.lightsOn = gsLights;
            if (gsDoorLock != null && !gsDoorLock.isEmpty()) {
                s.hasDoors = true; s.doorLock = gsDoorLock;
                s.doorOpen = (gsDoorOpen == null || gsDoorOpen.isEmpty()) ? "CLOSED" : gsDoorOpen;
            }
        }
        if (gsPortLock != null && !gsPortLock.isEmpty()) {
            s.hasPortLock = true; s.portLock = gsPortLock;
        }
        if (!s.hasSpeed) { s.hasSpeed = true; s.speed = 0f; }
        if (!s.hasRadarAlt) { s.hasRadarAlt = true; s.radarAlt = 0f; }
        if (!s.hasAltitude) { s.hasAltitude = true; s.altitude = 0f; }
    }

    private static final String ANN_NOMINAL = "ANNUNCIATOR_STATE_NOMINAL";
    private static final String ANN_OFF = "ANNUNCIATOR_STATE_OFF";

    private void applyGroundLocalPower(Snapshot s) {
        s.hasPower = true;
        s.pwPwr = gsPwr; s.pwWpn = gsWpn; s.pwThr = gsThr; s.pwShld = gsShld;
        s.pwCool = gsCool; s.pwQdrv = false; s.pwRadr = gsRadr; s.pwLife = gsLife;
        s.pwGrav = gsGrav; s.pwEmit = gsEmit;
        s.annPwr = gsPwr ? ANN_NOMINAL : ANN_OFF;
        s.annWpn = gsWpn ? ANN_NOMINAL : ANN_OFF;
        s.annThr = gsThr ? ANN_NOMINAL : ANN_OFF;
        s.annShld = gsShld ? ANN_NOMINAL : ANN_OFF;
        s.annCool = gsCool ? ANN_NOMINAL : ANN_OFF;
        s.annRadr = gsRadr ? ANN_NOMINAL : ANN_OFF;
        s.annQdrv = ANN_OFF;
        s.annProx = ANN_NOMINAL;
        s.annHit = ANN_NOMINAL;
        s.annMisl = gsWpn ? ANN_NOMINAL : ANN_OFF;
        s.hasLights = true; s.lightsOn = gsLights;
        if (gsDoorLock != null && !gsDoorLock.isEmpty()) {
            s.hasDoors = true; s.doorLock = gsDoorLock;
            s.doorOpen = (gsDoorOpen == null || gsDoorOpen.isEmpty()) ? "CLOSED" : gsDoorOpen;
        }
    }

    private void groundSimAll(boolean on) {
        gsPwr = gsWpn = gsThr = gsShld = gsCool = gsLife = gsGrav = gsRadr = gsEmit = on;
        if (!on) gsLights = false;
    }

    /** Mirror a pilot power-button press into the local ground-vehicle power model. Returns true
     *  when the snapshot was changed and should be re-rendered immediately. */
    private boolean groundSimAction(String id) {
        if (id == null || snap == null || !isGroundVehicle(snap)) return false;
        // Port locks are mirrored separately from door locks on ground vehicles: they send the
        // official port action on the wire and update an independent local state, so pressing
        // door lock buttons never flips the port indicators and vice versa.
        if ("v_unlock_all_ports".equals(id)) { gsPortLock = "UNLOCKED"; snap.hasPortLock = true; snap.portLock = gsPortLock; return true; }
        if ("v_lock_all_ports".equals(id)) { gsPortLock = "LOCKED"; snap.hasPortLock = true; snap.portLock = gsPortLock; return true; }
        if ("v_toggle_all_portlocks".equals(id)) {
            // unknown counts as locked so the first press unlocks
            gsPortLock = "UNLOCKED".equals(gsPortLock) ? "LOCKED" : "UNLOCKED";
            snap.hasPortLock = true; snap.portLock = gsPortLock; return true;
        }
        if (!groundSimActive) return false;
        switch (id) {
            case K_START: groundSimAll(true); break;
            case "v_power_toggle": groundSimAll(!gsPwr); break;
            case "v_flightready": case "v_power_set_on": groundSimAll(true); break;
            case "v_power_set_off": groundSimAll(false); break;
            case "v_power_toggle_weapons": gsWpn = !gsWpn; break;
            case "v_power_set_weapons_on": gsWpn = true; break;
            case "v_power_set_weapons_off": gsWpn = false; break;
            case "v_power_toggle_thrusters": gsThr = !gsThr; break;
            case "v_power_set_thrusters_on": gsThr = true; break;
            case "v_power_set_thrusters_off": gsThr = false; break;
            case "v_power_toggle_shields": gsShld = !gsShld; break;
            case "v_power_set_shields_on": gsShld = true; break;
            case "v_power_set_shields_off": gsShld = false; break;
            case "v_power_toggle_lifesupport": gsLife = !gsLife; break;
            case "v_power_set_lifesupport_on": gsLife = true; break;
            case "v_power_set_lifesupport_off": gsLife = false; break;
            case "v_power_toggle_coolers": gsCool = !gsCool; break;
            case "v_power_set_coolers_on": gsCool = true; break;
            case "v_power_set_coolers_off": gsCool = false; break;
            case "v_lights": gsLights = gsPwr && !gsLights; break;
            case "v_lights_on": gsLights = gsPwr; break;
            case "v_lights_off": gsLights = false; break;
            case "v_unlock_all_doors": gsDoorLock = "UNLOCKED"; break;
            case "v_lock_all_doors": gsDoorLock = "LOCKED"; break;
            case "v_toggle_all_doorlocks":
                gsDoorLock = "UNLOCKED".equals(gsDoorLock) ? "LOCKED" : "UNLOCKED"; break;   // unknown counts as locked -> first press unlocks
            case "v_open_all_doors": gsDoorOpen = "OPENED"; break;
            case "v_close_all_doors": gsDoorOpen = "CLOSED"; break;
            case "v_toggle_all_doors":
                gsDoorOpen = "OPENED".equals(gsDoorOpen) ? "CLOSED" : "OPENED"; break;
            default: return false;
        }
        if (!K_START.equals(id)) bootStart = 0L;   // only one-key start plays the boot animation
        applyGroundLocalPower(snap);
        // Reflect the new power state in the hull / shield fallbacks immediately.
        boolean power = snap.powerOn() && snap.pwShld;
        if (snap.hasShield) {
            snap.shieldLevel = power ? 1f : 0f;
            snap.shieldFaces = new float[]{snap.shieldLevel};
        }
        return true;
    }

    /** Ground and ship vehicles share the official port action names. Port-lock buttons must
     *  send the port action itself (never a door action) so they only operate assembly ports and
     *  stay independent from the lock/unlock-all-doors buttons. */
    private String resolveGroundAction(String id) {
        return id;
    }

    /** True while the boarding title card is on screen (blocks taps so it can never be skipped). */
    private boolean boardActive(long t) {
        if (boardAt <= 0L) return false;
        if (boardHold) {
            if (t - boardAt > BOARD_MAX_MS) {
                boardHold = false; boardDoneAt = t; boardProgAtDone = 1f;
            } else return true;
        }
        if (boardDoneAt > 0L) {
            if (t - boardDoneAt < BOARD_FADE_MS) return true;
            boardAt = 0L; boardDoneAt = 0L; boardHold = false; return false;
        }
        boardAt = 0L; return false;
    }

    /** Begin the 2.5 s boarding title card, or refresh its contents in place if it is still running. */
    private void startBoarding(String name, String maker, String cls) {
        long tn = now();
        boolean cont = boardHold && boardAt > 0L;      // never restart the animation for the same boarding
        if (!cont) {
            boardAt = tn; boardHold = true; boardDoneAt = 0L; boardProgAtDone = 0f;
            boardName = ""; boardMaker = ""; boardClass = "";
        }
        if (name != null && !name.trim().isEmpty()) boardName = Snapshot.cleanVehicleName(name);
        if (maker != null && !maker.trim().isEmpty()) boardMaker = maker.trim();
        if (cls != null && !cls.trim().isEmpty()) {
            String cleanCls = Snapshot.cleanVehicleClass(cls);
            if (!cleanCls.isEmpty()) boardClass = cleanCls;
        }
        boardBrandKey = !followGameTheme ? themeChoice : Theme.detect(boardMaker, boardClass);
        // manufacturer detected the moment the vehicle is identified: retint the whole app right away
        if (!preview && (boardMaker != null && !boardMaker.trim().isEmpty()
                || boardClass != null && !boardClass.trim().isEmpty())) {
            applyTheme(boardMaker, boardClass, false);
        }
        boardPending = false; enterAt = 0; enterFromPlayer = false;
        invalidate();
    }

    private boolean genericBoardName(String nm) {
        String v = nm == null ? "" : nm.trim();
        return v.isEmpty() || "VEHICLE".equalsIgnoreCase(v) || "载具".equals(v) || "飞行器".equals(v);
    }

    /** A real vehicle frame may arrive while the generic fallback boarding card is running. Only
     *  fill a missing/generic title once; an established English model name is never replaced, so
     *  the card cannot flash a second localized name right before the panel appears. */
    private void refreshBoardingIdentity(Snapshot s) {
        if (!boardHold || boardAt <= 0L || s == null) return;
        if (!genericBoardName(boardName)) return;
        String[] id = boardingIdentity(s);
        if (id == null) return;
        String nm = Snapshot.cleanVehicleName(id[0] == null ? "" : id[0]);
        if (nm.isEmpty() || genericBoardName(nm)) return;
        if (!nm.equals(boardName)) { boardName = nm; invalidate(); }
    }

    /** Reaches 100% at t = boardAt + BOARD_MS; the caller commits 载具模式 on the same frame. */
    private void finishBoarding(Snapshot s) {
        if (!boardHold || boardAt <= 0L) return;
        if (genericBoardName(boardName)) {
            String[] id = boardingIdentity(s);
            if (id != null && id[0] != null && !id[0].trim().isEmpty()
                    && !genericBoardName(id[0])) {
                boardName = Snapshot.cleanVehicleName(id[0]);
            }
        }
        boardBrandKey = !followGameTheme ? themeChoice : Theme.detect(boardMaker, boardClass);
        long tn = now();
        boardProgAtDone = 1f;
        boardHold = false; boardDoneAt = tn; boardPending = false;
    }

    private void cancelBoarding() {
        boardAt = 0L; boardHold = false; boardDoneAt = 0L; boardProgAtDone = 0f;
        boardPending = false; enterFromPlayer = false;
    }

    /** Clock-drive the waiting beat → 2.5 s boarding → 100% → 载具模式 hand-over. */
    private void tickBoardClock(long t) {
        if (preview) return;
        Snapshot s = snap;
        if (boardPending && !boardHold && s != null && enterAt > 0) {
            String[] id = boardingIdentity(s);
            boolean identified = id != null && ((id[0] != null && !id[0].trim().isEmpty())
                    || (id[2] != null && !id[2].trim().isEmpty()));
            boolean seatedFallback = s.hasActor && s.seated();
            long waitMs = identified ? WAIT_BEFORE_BOARD_MS : SEAT_BOARD_WAIT_MS;
            if ((identified || seatedFallback) && t - enterAt >= waitMs) {
                if (identified) startBoarding(id[0], id[1], id[2]);
                else startBoarding("VEHICLE", s.shipMaker, s.shipClass);
            }
        }
        if (boardHold && boardAt > 0L) {
            if (s == null) return;
            refreshBoardingIdentity(s);
            // Some ground vehicles expose actor.seated without a vehicle.state frame; stay in the
            // boarding card until 100% as long as the player is still seated, then hand over.
            boolean stillInSeat = s.hasVehicle || (s.hasActor && s.seated());
            if (!stillInSeat) return;
            if (t - boardAt >= BOARD_MS) {
                // At 2.5 s the bar sits at 99% until the real vehicle panel (identity + state) is
                // available, so an empty no-power panel can never flash before the normal one.
                // boardInfoReady also accepts seat-only ground vehicles with a seatName identity;
                // BOARD_MAX_MS is the final safety stop so the flow can never hang forever.
                if (boardInfoReady(s) || t - boardAt >= BOARD_MAX_MS) {
                    finishBoarding(s);
                    if (lastMode != MODE_SHIP) commitMode(MODE_SHIP);   // exact 100% hand-over, no settle lag
                    invalidate();
                } else {
                    invalidate();
                }
            }
        }
    }

    // ---- StarBoxVM 星动栏 (Star Bar): replaces the whole notification centre. No notification list,
    //      no notification settings — only live state: ship builder highlight, quantum jump, landing,
    //      boost, missile warning, plus a one-flash hit frame and a small failure bubble.
    private static final int SB_IDLE = 0, SB_MAKER = 1, SB_QUANTUM = 2, SB_LANDING = 3, SB_BOOST = 4, SB_MISSILE = 5, SB_PLAYER = 6;
    private int starState = SB_IDLE, starPrevState = SB_IDLE;
    private long starStateAt = 0L, starShieldHitAt = 0L, starHullHitAt = 0L, starQAt = 0L;
    private String starQDest = "";
    private float starQTotal = 0f;
    private final Fx.Tween starBoostTw = new Fx.Tween(), starGearTw = new Fx.Tween(), starQProgTw = new Fx.Tween();
    private String failMsg = "";
    private long failAt = 0L;
    private boolean failInfo = false;

    private static final long STAR_LANDED_HOLD_MS = 3000L;
    private long starLandedAt = 0L;
    private static boolean starTouchingDown(Snapshot s) {
        if (s == null || !s.hasVehicle || isGroundVehicle(s)) return false;
        if (s.isLanded) return true;
        String g = s.gear == null ? "" : s.gear.toUpperCase(java.util.Locale.US);
        boolean gearOut = g.contains("DEPLOYED") || g.contains("DEPLOYING");
        return gearOut && s.hasRadarAlt && s.radarAlt >= -0.5f && s.radarAlt <= 0.5f;
    }
    /** After touchdown (0 m) the landing card rests for 3 s, then the default maker/idle card returns. */
    private void tickStarLanding(long t) {
        Snapshot s = snap;
        boolean live = "live".equals(s == null ? "" : s.bridgeStatus);
        if (!live || !starTouchingDown(s)) { starLandedAt = 0L; return; }
        if (starLandedAt == 0L) starLandedAt = t;
        if (starState == SB_LANDING && t - starLandedAt >= STAR_LANDED_HOLD_MS) {
            starPrevState = starState; starState = SB_MAKER; starStateAt = t;
        }
    }
    private static boolean starLandingActive(Snapshot s) {
        if (s == null || !s.hasVehicle || isGroundVehicle(s)) return false;
        // Once landed (`isLanded`) the bar stays on the landing card (已着陆 / 距接触面距离 0M).
        // Several ships report radarAltitude as the float sentinel until very close to the ground —
        // `hasRadarAlt` is false there, so gear deployed must still enter landing state instead of
        // falling through to the default maker card.
        if (s.isLanded) return true;
        String g = s.gear == null ? "" : s.gear.toUpperCase(java.util.Locale.US);
        boolean gearOut = g.contains("DEPLOYED") || g.contains("DEPLOYING");
        if (!gearOut) return false;
        if (!s.hasRadarAlt) return true;
        return s.radarAlt >= 0f && s.radarAlt < 450f;
    }

    /** ATLS / ATLAS / HM6 platforms are intentionally excluded from the dedicated ground-vehicle layout. */
    private static boolean isExcludedAtlas(Snapshot s) {
        if (s == null) return false;
        String k = ((s.shipClass == null ? "" : s.shipClass) + " " + (s.shipName == null ? "" : s.shipName)
                + " " + (s.shipMaker == null ? "" : s.shipMaker)).toLowerCase(java.util.Locale.US);
        return k.contains("atls") || k.contains("atlas") || k.contains("hm6")
                || k.contains("ballista") || k.contains("centurion") || k.contains("spartan")
                || k.contains("弩炮") || k.contains("百夫长") || k.contains("斯巴达");
    }

    /**
     * 17.0.0 载具模式: every registered ground vehicle (wheeled / tracked / gravlev / boat) shares
     * the 载具 layout. The canonical list is checked before shipType so a stale/incorrect
     * VEHICLE_TYPE_SPACESHIP enum can no longer turn RSI Ursa / Cyclone / Lynx into a spacecraft.
     * ATLS / ATLAS / HM6 stay on the standard vehicle layout (explicitly excluded by the user).
     */
    static boolean isGroundVehicle(Snapshot s) {
        if (s == null || isExcludedAtlas(s)) return false;
        // Seat-only fallback (no vehicle.state frame yet): only classify as a ground vehicle when the
        // seat label really names one of the registered ground vehicles (RSI Ursa, Cyclone, ...).
        // A spaceship seat label such as RSI_Galaxy_Pilot must stay a ship and wait for its real
        // vehicle.state frame instead of being mistaken for a ground vehicle.
        if (s.seatOnly) {
            String seatCn = ((s.shipClass == null ? "" : s.shipClass) + " "
                    + (s.shipName == null ? "" : s.shipName)).trim();
            if (!seatCn.isEmpty() && Snapshot.GROUND_PATTERN.matcher(seatCn).find()) return true;
            String[] id = seatLabelIdentity(s.seatName);
            if (id == null) return false;
            String sc = (id[1] == null ? "" : id[1]) + " " + (id[2] == null ? "" : id[2]) + " " + (id[0] == null ? "" : id[0]);
            return Snapshot.GROUND_PATTERN.matcher(sc).find();
        }
        if (!s.hasVehicle) return false;
        String cn = ((s.shipClass == null ? "" : s.shipClass) + " "
                + (s.shipName == null ? "" : s.shipName)).trim();
        if (!cn.isEmpty() && Snapshot.GROUND_PATTERN.matcher(cn).find()) return true;
        String t = s.shipType == null ? "" : s.shipType.toLowerCase(java.util.Locale.US);
        // Telemetry shipType uses protobuf enum names such as VEHICLE_TYPE_SPACESHIP — never match
        // the generic "vehicle" word here or every spaceship turns into a ground vehicle.
        if (t.contains("spaceship")) return false;
        return t.contains("ground") || t.contains("gravlev") || t.contains("boat")
                || t.contains("wheel") || t.contains("rover") || t.contains("hover");
    }

    /** 玩家模式（下船/步行/EVA）：星动栏改为显示当前位置。 */
    private static boolean starPlayerMode(Snapshot s) {
        if (s == null || !s.hasActor) return false;
        if (s.onFoot()) return true;
        return !s.hasVehicle && !s.seated() && s.locomotion != null && !s.locomotion.isEmpty();
    }

    private void trackStarBar(Snapshot prev, Snapshot s, boolean live) {
        long tn = now();
        // one-shot hit flashes: any drop in shield faces/level → shield flash; hull drop → pale red flash
        if (live && prev != null && s != null && s.hasFrame) {
            if (prev.hasHealth && s.hasHealth && s.health < prev.health - 0.0005f) starHullHitAt = tn;
            if (prev.hasShield && s.hasShield) {
                boolean drop = s.shieldLevel < prev.shieldLevel - 0.002f;
                if (!drop && prev.shieldFaceCount() == s.shieldFaceCount()) {
                    for (int i = 0; i < s.shieldFaceCount(); i++) {
                        if (s.shieldFace(i) < prev.shieldFace(i) - 0.004f) { drop = true; break; }
                    }
                }
                if (drop) starShieldHitAt = tn;
            }
        }
        boolean qJump = false;
        if (live && s != null && s.hasQuantum) {
            String qs = s.qState == null ? "" : s.qState.toUpperCase(java.util.Locale.US);
            // NOTE: every enum value starts with QUANTUM_TRAVEL_STATE_, so a plain contains("TRAVEL")
            // matched IDLE / SPOOLING / CALIBRATING too and showed “跃迁中” while just sitting down.
            boolean qTravel = qs.endsWith("TRAVELING") || "TRAVEL".equals(qs);
            boolean qLegacyJump = qs.endsWith("JUMP") || qs.endsWith("JUMPING") || "JUMP".equals(qs);
            boolean qIdleLike = qs.contains("SPOOL") || qs.contains("CALIB") || qs.contains("IDLE")
                    || qs.contains("ALIGN") || qs.contains("OFF") || qs.contains("COOLDOWN");
            boolean destOk = s.qDest != null && !s.qDest.trim().isEmpty();
            // Only truly in-transit states count; ETA+destination alone should not claim a jump when
            // the game still reports a non-traveling state (idle / spooling / aligning / landed).
            boolean etaOk = s.hasEta && s.eta > 0.5f && destOk && !qIdleLike && (qs.isEmpty() || qTravel);
            qJump = qTravel || qLegacyJump || etaOk;
            if (qJump) {
                String d = s.qDest == null ? "" : s.qDest.trim();
                if (starQAt == 0L || !d.equals(starQDest)) {
                    starQAt = tn; starQDest = d;
                    starQTotal = (s.hasEta && s.eta > 0f) ? s.eta : 0f;
                }
                if (s.hasEta && s.eta > starQTotal) starQTotal = s.eta;
            } else {
                starQAt = 0L; starQDest = ""; starQTotal = 0f;
            }
        } else {
            starQAt = 0L; starQDest = ""; starQTotal = 0f;
        }
        if (live && starTouchingDown(s)) {
            if (starLandedAt == 0L) starLandedAt = tn;
        } else starLandedAt = 0L;
        boolean landedDone = live && starLandedAt > 0L && tn - starLandedAt >= STAR_LANDED_HOLD_MS;
        int target = SB_IDLE;
        if (live && s != null) {
            if (starPlayerMode(s)) target = SB_PLAYER;
            else if (s.hasVehicle && s.missileWarning()) target = SB_MISSILE;
            else if (qJump) target = SB_QUANTUM;
            else if (starLandingActive(s) && !landedDone) target = SB_LANDING;
            else if (s.hasVehicle && s.hasBoost && s.boostEngaged && s.boostReserves > 0.001f) target = SB_BOOST;
            else if (s.hasVehicle || s.seatOnly) target = SB_MAKER;
        }
        if (target != starState) {
            starPrevState = starState; starState = target; starStateAt = tn;
        }
    }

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
    private boolean introArmed = false;
    private Long introOverride = null;

    // theme cross-fade (palette animates between two brand themes)
    private int[] palFrom = null, palTo = null;
    private long palStart = 0;
    /** False until the first theme has been applied — the first one is never cross-faded. */
    private boolean themeSeeded = false;

    // shield face tracking
    private float[] facePrev = null;
    private final long[] faceFlash = new long[4];

    // ---------------------------------------------------------------- StarBoxVM motion state
    // (see Fx.java) Every value below only drives decoration; telemetry, hit boxes and button
    // states stay exactly where they were, so motion can never delay or block a touch.
    private final Fx.Tween[] shieldTw = {new Fx.Tween(), new Fx.Tween(), new Fx.Tween(), new Fx.Tween()};
    private final Fx.Tween speedBarTw = new Fx.Tween();
    private final Fx.Tween boostBarTw = new Fx.Tween();
    private final Fx.Tween heatTw = new Fx.Tween();
    private final Fx.Roll rollHull = new Fx.Roll(300);
    private final Fx.Roll rollLife = new Fx.Roll(300);
    private final Fx.Roll rollSpeed = new Fx.Roll(240);
    private final Fx.Roll rollHeart = new Fx.Roll(180);
    private final Fx.Roll rollHealthCard = new Fx.Roll(240);
    private final long[] faceRippleAt = new long[4];
    private long hullHitAt = 0L, lifeHitAt = 0L, paletteSweepAt = 0L;
    private float lastHullF = -1f, lastLifeF = -1f, lastHeartV = -1f, lastSpeedV = -1f, lastHealthCardV = -1f;
    private final java.util.HashMap<String, String> rowPrev = new java.util.HashMap<>();
    private final java.util.HashMap<String, Long> rowFlashAt = new java.util.HashMap<>();
    private int pageDir = 1;
    private long pressAt = 0L;
    private String lastPressedKey = null;
    private final Path fxPath = new Path();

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
                // StarBoxVM: the notification centre is gone — the 星动栏 has no long-press settings
                lpFired = true; pressedKey = null;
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
            } else if ("__setcustom".equals(pressedKey)) {
                // 17.0.4-r3：长按「自定义音效」→ 打开系统文件选择器（仅音频）
                lpFired = true; pressedKey = null; haptic(28);
                if (listener != null) listener.onPickCustomSound();
                rebuildHits(); invalidate();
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
    public boolean isAiOpen() { return aiOpen; }
    public void closeAi() { closeAiModal(); }
    public void setOverlay(boolean b) {
        if (overlay == b) return;
        overlay = b; inputField = null; ovAt = now();
        rebuildHits(); invalidate();
    }

    /** Live text from the hidden EditText while a field is being edited. */
    public void setInputText(String s) {
        inputText = s == null ? "" : s;
        if (inputCursor > inputText.length()) inputCursor = inputText.length();
        if ("host".equals(inputField)) linkHost = inputText;
        else if ("passphrase".equals(inputField)) linkPass = inputText;
        else if ("token".equals(inputField)) linkToken = inputText;
        else if ("ai_key".equals(inputField)) aiDraftKey = inputText;
        else if ("ai_base".equals(inputField)) aiDraftBase = inputText;
        else if ("ai_model".equals(inputField)) aiDraftModel = inputText;
        else if ("vc_text".equals(inputField)) vcInput = inputText;
        else if ("sq_code".equals(inputField)) {
            String v = inputText.replaceAll("\\D", "");
            if (v.length() > 6) v = v.substring(0, 6);
            inputText = v; squadFormCode = v;
        } else if ("sq_room".equals(inputField)) {
            if (inputText.length() > 24) inputText = inputText.substring(0, 24);
            squadFormRoom = inputText;
        } else if ("sq_host".equals(inputField)) {
            String v = inputText.replaceAll("\\s+", "");
            if (v.length() > 64) v = v.substring(0, 64);
            inputText = v; squadFormHost = v;
        } else if ("sq_invite".equals(inputField)) {
            String v = inputText.replaceAll("\\s+", "");
            if (v.length() > 2048) v = v.substring(0, 2048);
            inputText = v; squadFormInvite = v;
        }
        if (inputCursor > inputText.length()) inputCursor = inputText.length();
        invalidate();
    }

    /** 17.0.4-r2: caret position reported by the hidden EditText (tap in the middle of existing text). */
    public void setInputCursor(int pos) {
        inputCursor = Math.max(0, pos);
        invalidate();
    }

    /** IME done / focus lost: keep the value, stop editing. */
    public void commitInput() {
        if (inputField == null) return;
        if ("host".equals(inputField)) linkHost = inputText;
        else if ("passphrase".equals(inputField)) linkPass = inputText;
        else if ("token".equals(inputField)) linkToken = inputText;
        else if ("ai_key".equals(inputField)) aiDraftKey = inputText;
        else if ("ai_base".equals(inputField)) aiDraftBase = inputText;
        else if ("ai_model".equals(inputField)) aiDraftModel = inputText;
        else if ("vc_text".equals(inputField)) {
            vcInput = inputText == null ? "" : inputText;
            inputField = null;
            invalidate();
            runVoiceTextSim();
            return;
        } else if ("vc_wake_text".equals(inputField)) {
            commitWakeCustom(inputText);
            return;
        } else if ("vc_hot_text".equals(inputField)) {
            vcHotCustom = inputText == null ? "" : inputText.trim();
            inputField = null;
            if (listener != null) listener.onHotSettingChanged(vcHotOn, vcHotCustom);
            invalidate();
            return;
        } else if ("asst_url".equals(inputField)) {
            asstLlmUrlDraft = inputText == null ? "" : inputText.trim();
            inputField = null; invalidate(); return;
        } else if ("asst_model".equals(inputField)) {
            asstLlmModelDraft = inputText == null ? "" : inputText.trim();
            inputField = null; invalidate(); return;
        } else if ("asst_key".equals(inputField)) {
            asstLlmKeyDraft = inputText == null ? "" : inputText.trim();
            asstKeyHasNew = !asstLlmKeyDraft.isEmpty();
            inputField = null; invalidate(); return;
        } else if ("sq_empty".equals(inputField)) { /* placeholder */ }
        else if ("sq_room".equals(inputField)) squadFormRoom = inputText == null ? "" : inputText;
        else if ("sq_host".equals(inputField)) squadFormHost = inputText == null ? "" : inputText.replaceAll("\\s+", "");
        else if ("sq_code".equals(inputField)) { String v = inputText == null ? "" : inputText.replaceAll("\\D", ""); squadFormCode = v.length() > 6 ? v.substring(0, 6) : v; }
        else if ("sq_invite".equals(inputField)) squadFormInvite = inputText == null ? "" : inputText.replaceAll("\\s+", "");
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
        if (b) closeRing(false);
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

    // ---- full-screen settings page
    public boolean isSettingsOpen() { return settingsOpen; }
    public void setSettingsOpen(boolean b) {
        if (settingsOpen == b) return;
        if (!b) cancelVoiceSession();
        settingsOpen = b; settingsAt = now(); settingsScroll = 0f; settingsScrolled = false;
        if (!b) {
            langOpen = false; themeOpen = false; cancelThemeDrag(false);
            if ("vc_text".equals(inputField) || "vc_wake_text".equals(inputField)) inputField = null;
        }
        rebuildHits(); invalidate();
    }
    private void cancelThemeDrag(boolean redraw) {
        themePendingKey = null; themeDragging = false; themeDropHot = false;
        if (redraw) invalidate();
    }
    public void setSettingsTab(int tab) {
        cancelThemeDrag(false);
        settingsTab = Math.max(0, Math.min(5, tab));
        settingsTabAt = now();
        settingsScroll = 0f;
        layoutSettingsContent();
        // 刚进「语音指令 / 识别设置」页就顺手把模型预热，省得第一次按住干等
        if ((settingsTab == 3 || settingsTab == 4) && listener != null) listener.onVoiceCmdWarm();
        if (settingsTab == 4 && listener != null) listener.onVpRefresh();
        rebuildHits(); invalidate();
    }
    public void setKeyFeedback(int sound, boolean haptic, int level) {
        keySound = Math.max(0, Math.min(5, sound)); keyHaptic = haptic; keyHapticLevel = Math.max(0, Math.min(100, level));
        invalidate();
    }
    public void setKeyFeedback(int sound, boolean haptic, int level, int volume) {
        keySound = Math.max(0, Math.min(5, sound)); keyHaptic = haptic;
        keyHapticLevel = Math.max(0, Math.min(100, level));
        keyVolume = Math.max(0, Math.min(100, volume));
        invalidate();
    }
    /** 17.0.4-r3: set the mobile key-sound playback source / uploaded custom sound label. */
    public void setKeySoundSource(int source) { keySoundSource = (source == 0 || source == 1 || source == -1) ? source : 1; rebuildHits(); invalidate(); }
    public void setCustomSoundName(String name) { customSoundName = name == null ? "" : name; rebuildHits(); invalidate(); }
    /** Test / preview helper for the settings page. */
    public void openSettingsPreview(int tab) { settingsOpen = true; settingsTab = tab; settingsAt = now(); settingsTabAt = now(); layoutSettingsContent(); rebuildHits(); invalidate(); }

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
    public String getPlayerThemeKey() { return playerThemeKey; }
    /** Restore the saved player-mode theme colour ("" = the default on-foot palette). */
    public void setPlayerThemeKey(String key) {
        playerThemeKey = key != null && Theme.has(key) ? key : "";
        applyTheme(snap == null ? null : snap.shipMaker, snap == null ? null : snap.shipClass, shownMode == MODE_PLAYER);
        rebuildHits(); invalidate();
    }
    private void setPlayerTheme(String key, boolean notifyUser) {
        if (!Theme.has(key)) return;
        playerThemeKey = key;
        applyTheme(snap == null ? null : snap.shipMaker, snap == null ? null : snap.shipClass, shownMode == MODE_PLAYER);
        rebuildHits(); invalidate();
        if (listener != null) listener.onPlayerThemeChanged(key);
        if (notifyUser) notify("主题色已设置", true);
    }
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
        closeRing(false);
        preview = true; previewMode = MODE_SHIP;
        applyPendingToVoice();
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
        closeRing(false);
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
        closeRing(false);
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
        // U / explicit power-off cancels any pending one-key-start follow-up so a queued thruster
        // command can never fight the player's power-off.
        if ("v_power_set_off".equals(act) || ("v_power_toggle".equals(act) && snap != null && snap.powerOn()))
            cancelShipStart();
        if (!seatHoldKey.isEmpty() && ("v_power_set_off".equals(act) || "v_power_set_on".equals(act)
                || "v_power_toggle".equals(act) || "v_power_set_thrusters_on".equals(act)
                || "v_power_toggle_thrusters".equals(act) || "v_flightready".equals(act)))
            seatHoldUserAt = now();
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

    /** Action list not loaded yet (null/empty): optimistically allow official action names. */
    private static boolean startHasAction(Set<String> av, String act) {
        return av == null || av.isEmpty() || av.contains(act);
    }
    private void cancelShipStart() {
        shipStartGen++;
        shipStartCls = ""; shipStartPowerAct = ""; shipStartPowerTries = 0; shipStartPoll = 0; shipStartThrSent = false;
    }
    private String pickPowerStartAction() {
        if (startHasAction(avail, "v_power_set_on")) return "v_power_set_on";
        // A toggle is only safe while power is actually off (otherwise it would switch power OFF).
        if (snap != null && !snap.powerOn() && avail != null && avail.contains("v_power_toggle")) return "v_power_toggle";
        if (startHasAction(avail, "v_flightready")) return "v_flightready";
        return "v_power_set_on";
    }
    private void beginShipStart() {
        if (preview) return;
        final int gen = ++shipStartGen;
        Snapshot s = snap;
        shipStartCls = s == null || s.shipClass == null ? "" : s.shipClass;
        shipStartThrSent = false; shipStartPowerTries = 0; shipStartPoll = 0;
        String act = pickPowerStartAction();
        shipStartPowerAct = act;
        sendAction(act);
        new Handler(Looper.getMainLooper()).postDelayed(() -> shipStartTick(gen), 850L);
    }
    private void shipStartTick(final int gen) {
        if (preview || gen != shipStartGen) return;
        Snapshot s = snap;
        if (s == null || !s.hasVehicle || isGroundVehicle(s)) return;
        String cls = s.shipClass == null ? "" : s.shipClass;
        if (!cls.equals(shipStartCls)) return;                 // changed vehicle
        if (s.hasActor && !s.seated()) return;                 // left the pilot seat
        if (!s.powerOn()) {
            // Explicit pwr OFF means the player pressed U (or the ship is cold): never re-fire power
            // against that. Only when telemetry has no OFF confirmation retry the idempotent SET once.
            String pwrOff = s.annPwr == null ? "" : s.annPwr.toUpperCase(java.util.Locale.US);
            if (!pwrOff.endsWith("_OFF") && "v_power_set_on".equals(shipStartPowerAct)
                    && shipStartPowerTries < 1 && startHasAction(avail, "v_power_set_on")) {
                shipStartPowerTries++;
                sendAction("v_power_set_on");
                new Handler(Looper.getMainLooper()).postDelayed(() -> shipStartTick(gen), 900L);
            } else if (shipStartPoll < 4) {
                // Wait for the reactor to spin up (or for telemetry to confirm OFF) without sending
                // anything else; a later U keeps this poll harmless because it only observes.
                shipStartPoll++;
                new Handler(Looper.getMainLooper()).postDelayed(() -> shipStartTick(gen), 650L);
            }
            return;
        }
        if (!s.hasPower || s.pwThr) return;                    // main power + engines already up
        if (shipStartThrSent) return;
        String act = null;
        if (startHasAction(avail, "v_power_set_thrusters_on")) act = "v_power_set_thrusters_on";
        else if (avail != null && avail.contains("v_power_toggle_thrusters")) act = "v_power_toggle_thrusters";
        if (act == null) return;
        shipStartThrSent = true;
        sendAction(act);
        if ("v_power_set_thrusters_on".equals(act))
            new Handler(Looper.getMainLooper()).postDelayed(() -> shipStartAfterThrusters(gen, true), 900L);
    }
    private void shipStartAfterThrusters(final int gen, final boolean allowRetry) {
        if (preview || gen != shipStartGen) return;
        Snapshot s = snap;
        if (s == null || !s.hasVehicle || isGroundVehicle(s)) return;
        String cls = s.shipClass == null ? "" : s.shipClass;
        if (!cls.equals(shipStartCls)) return;
        if (s.hasActor && !s.seated()) return;
        if (!s.powerOn() || !s.hasPower || s.pwThr) return;
        if (allowRetry && startHasAction(avail, "v_power_set_thrusters_on")) {
            sendAction("v_power_set_thrusters_on");
            new Handler(Looper.getMainLooper()).postDelayed(() -> shipStartAfterThrusters(gen, false), 900L);
        }
    }

    // ---- update prompt
    public boolean isUpdateOpen() { return updateOpen; }
    public void setUpdateOpen(boolean b) {
        if (updateOpen == b) return;
        updateOpen = b; updateAt = now(); pressedKey = null;
        rebuildHits(); invalidate();
    }
    /** Show the modal "new version v{version} — install?" prompt above every other layer. */
    public void promptUpdate(String version, String pageUrl) {
        updateVer = version == null ? "" : version.trim();
        updatePage = pageUrl == null ? "" : pageUrl.trim();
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

    /** StarBoxVM: notifications are gone — only a failed action or an essential notice (e.g. a new
     *  version) shows a small bubble under the 星动栏, drawn above every other layer. */
    public void notify(String text, boolean ok) {
        if (ok) return;
        failMsg = text == null ? "" : text.replace("\n", " ").trim();
        failInfo = false;
        failAt = now();
        invalidate();
    }

    /** Essential notice that must surface even when the action succeeded (update available, latest…). */
    public void notifyEssential(String text, boolean error) {
        if (text == null || text.trim().isEmpty()) return;
        failMsg = text.replace("\n", " ").trim();
        failInfo = !error;
        failAt = now();
        invalidate();
    }

    public void setPage(int p) {
        setPage(p, 0);
    }

    /**
     * Switch ship page. {@code dir} is the visual travel direction (+1 = next, -1 = previous, 0 = derive
     * from the index delta). The arrows pass it explicitly so wrapping last → first keeps sliding the
     * same way instead of snapping back.
     */
    public void setPage(int p, int dir) {
        if (p < 0) p = 0;
        if (p > PAGES - 1) p = PAGES - 1;
        if (p == page) return;
        pageDir = dir != 0 ? (dir > 0 ? 1 : -1) : (p > page ? 1 : -1);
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
        return setPlayerPage(p, 0);
    }

    /** On-foot emote page with explicit travel direction (see {@link #setPage(int, int)}). */
    public boolean setPlayerPage(int p, int dir) {
        int max = playerPages() - 1;
        if (p < 0) p = 0;
        if (p > max) p = max;
        if (p == ppage) return false;
        pageDir = dir != 0 ? (dir > 0 ? 1 : -1) : (p > ppage ? 1 : -1);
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
        refreshAvailability();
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
        // Resolve the seat-only identity before the star bar runs so the very first 载具模式 frame
        // already knows the vehicle name / manufacturer (no one-frame STARBOX fallback).
        if (s != null && s.hasActor && s.seated() && !s.hasVehicle) {
            s.seatOnly = true;
            applySeatIdentity(s);
        }
        if (s != null) {
            boolean wasGroundSim = groundSimActive;
            prepareGroundSnapshot(s);
            // A real telemetry power block is authoritative; if it replaced our local model, drop
            // any one-key-start boot beat so the speedometer follows real power immediately.
            if (!groundSimActive && wasGroundSim) bootStart = 0L;
            if (lightsOptActive) {
                if (now() - lightsOptAt > 2500L) lightsOptActive = false;
                else if (s.hasLights && s.lightsOn == lightsOptVal) lightsOptActive = false;
                else { s.hasLights = true; s.lightsOn = lightsOptVal; }
            }
            if (doorOptActive) {
                if (now() - doorOptAt > 2500L) doorOptActive = false;
                else if (s.hasDoors && (doorOptLock.isEmpty() || doorOptLock.equals(stripEnum(s.doorLock)))) doorOptActive = false;
                else {
                    s.hasDoors = true;
                    if (!doorOptLock.isEmpty()) s.doorLock = doorOptLock;
                    if (!doorOptOpen.isEmpty()) s.doorOpen = doorOptOpen;
                }
            }
            // hull port lock: remembered per ship (cleared when the ship changes), never linked to doors
            String pk0 = (s.shipClass == null ? "" : s.shipClass) + "|" + (s.shipName == null ? "" : s.shipName);
            if (!portOptLock.isEmpty() && !pk0.equals(portOptShipKey)) { portOptLock = ""; portOptShipKey = ""; }
            if (!portOptLock.isEmpty() && !isGroundVehicle(s)) { s.hasPortLock = true; s.portLock = portOptLock; }
            refreshAvailability();
        }
        if (s != null && s.hasFrame && live) {
            trackShields(prev, s);
        }
        // a lost link is no longer a timed splash: the waiting screen itself shows 已断开连接 for as
        // long as the game / bridge is unreachable
        wasLive = live;
        if (live && s != null && s.hasVehicle) {
            if (s.shipName != null && !s.shipName.trim().isEmpty()) lastShipName = s.shipName.replace("\n", " ").trim();
            if (s.shipMaker != null && !s.shipMaker.trim().isEmpty()) lastShipMaker = s.shipMaker.trim();
            if (s.shipClass != null && !s.shipClass.trim().isEmpty()) lastShipClass = s.shipClass.trim();
            lastShipAt = now();
        }
        trackStarBar(prev, s, live);
        trackSeat(prev, s, live);
        trackPilotPowerMemory(prev, s, live);
        tickBoardClock(now());

        // data updates stay silent: only a mode change that proves itself switches the scene
        settleMode(mode(s), false);
        // Ground speed telemetry is not available reliably: show one bubble per driver-seat entry.
        if (s != null && live && !preview && shownMode == MODE_SHIP && isGroundVehicle(s)) {
            String gk = ((s.shipClass == null ? "" : s.shipClass) + "|" + (s.shipName == null ? "" : s.shipName)
                    + "|" + (s.seatName == null ? "" : s.seatName)).trim().toLowerCase(java.util.Locale.US);
            if (!gk.isEmpty() && !gk.equals(groundSpeedNoticeKey)) {
                groundSpeedNoticeKey = gk;
                notify(Lang.t("地面载具暂无速度数据"), false);
            }
        } else if (s == null || shownMode != MODE_SHIP || leaveAt > 0L || !isGroundVehicle(s)) {
            groundSpeedNoticeKey = "";
        }
        if (boardActive(now())) {
            // StarBoxVM: the boarding card owns the palette — keep the detected vehicle's colours applied
            if (s != null && s.hasVehicle) applyTheme(s.shipMaker, s.shipClass, false);
            else if (!followGameTheme) applyTheme(null, null, false);
        } else if (shownMode == MODE_SHIP && s != null) applyTheme(s.shipMaker, s.shipClass, false);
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
        closeRing(false);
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
        if (!live || s == null) {
            leaveAt = 0; leaveByVehLoss = false; enterAt = 0; boardPending = false; enterFromPlayer = false;
            if (!live) cancelBoarding();
            return;
        }
        if (preview || instantMode) { leaveAt = 0; leaveByVehLoss = false; enterAt = 0; boardPending = false; enterFromPlayer = false; return; }
        // Ground vehicles such as the RSI Ursa can report actor.seated without a vehicle.state frame
        // until powered on — remember this so mode() / panels can degrade gracefully instead of
        // staying stuck on the WAITING page forever.
        s.seatOnly = !s.hasVehicle && s.hasActor && s.seated();
        boolean enterEv = false, leaveEv = false;
        for (String e : s.events) {
            if (e.contains("ENTER_SEAT")) enterEv = true;
            if (e.contains("LEAVE_SEAT")) leaveEv = true;
        }
        boolean seatedNow = s.hasActor && s.seated();
        boolean wasSeated = prev != null && prev.hasActor && prev.seated();
        boolean realVeh = s.hasVehicle && !s.groundSynthetic;
        boolean hadVeh = prev != null && prev.hasVehicle && !prev.groundSynthetic;
        boolean anyVeh = s.hasVehicle;
        boolean hadAnyVeh = prev != null && prev.hasVehicle;
        boolean prevOnFoot = prev != null && prev.hasActor && prev.onFoot();
        boolean wasPlayerScene = lastMode == MODE_PLAYER || shownMode == MODE_PLAYER;
        boolean enteringNow = enterEv || (seatedNow && !wasSeated);
        boolean introDone = introElapsed() > SPLASH_MS + REVEAL_MS;
        // From on-foot (or straight out of the player cockpit scene) counts as boarding; switching seats
        // inside a vehicle does not replay the animation.
        boolean fromPlayer = live && introDone && (enteringNow || (realVeh && !hadVeh))
                && (wasPlayerScene || prevOnFoot);
        if (enteringNow) {
            enterAt = now(); leaveAt = 0; leaveByVehLoss = false;
            if (fromPlayer) enterFromPlayer = true;
        } else if (fromPlayer && !boardHold && !boardActive(now())) {
            enterAt = now(); enterFromPlayer = true;
        }
        boolean leavingNow = leaveEv || (leaveAt == 0L && wasSeated && !seatedNow && !enterFromPlayer)
                // The game can drop vehicle.state the instant the player clicks "leave seat" while
                // actor.locomotion still reads SEATED for another beat — treat that lost vehicle
                // info as the exit signal right away (no need to wait for ON_FOOT / player mode).
                || (leaveAt == 0L && (((hadAnyVeh && !anyVeh) || (hadVeh && s.groundSynthetic)) && !enterFromPlayer));
        if (leavingNow) {
            boolean vehicleLossOnly = !leaveEv && !(wasSeated && !seatedNow);
            if (leaveAt == 0L) { leaveAt = now(); leaveByVehLoss = vehicleLossOnly; }
            else if (leaveEv) leaveByVehLoss = false;
            enterAt = 0; boardPending = false; enterFromPlayer = false;
            cancelBoarding();                // leaving cancels any boarding card
            // Don't wait for the 320 ms mode-settle beat: the exit WAITING page must appear at once.
            if (!instantMode && shownMode != MODE_WAIT) commitMode(MODE_WAIT);
        }
        if (realVeh) {
            // NOTE: do NOT clear leaveAt here — right after pressing exit the game keeps reporting
            // vehicle.state for several frames, which used to snap the UI back to 载具模式. Hold the
            // WAITING / 正在离开驾驶位 screen until the actor is on foot (or the stale guard ends).
            if (leaveAt == 0L) {
                // vehicle identified while boarding from on-foot: hold the waiting page beat, then the
                // clock starts the 2.5 s boarding animation with this vehicle's real name/theme.
                if (enterFromPlayer && !boardHold && !boardActive(now())) {
                    if (enterAt == 0) enterAt = now();
                    boardPending = true;
                } else {
                    boardPending = false;
                }
            }
            if (leaveAt > 0L && now() - leaveAt > 8000L) { leaveAt = 0L; leaveByVehLoss = false; }
            return;
        }
        // still seated / no vehicle frame yet: wait on the WAITING page while the vehicle is identified
        if (enterFromPlayer && enterAt > 0 && now() - enterAt < ENTER_BOARD_MAX_MS) {
            boardPending = true;
        } else if (boardPending && !enterFromPlayer) {
            boardPending = false;
        }
        if (leaveAt > 0 && now() - leaveAt > 8000L) { leaveAt = 0; leaveByVehLoss = false; }     // stale guard
        if (enterAt > 0 && now() - enterAt > ENTER_BOARD_MAX_MS) {
            enterAt = 0; boardPending = false; enterFromPlayer = false;
        }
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
        // A seat-exit transition always owns the screen until the game reports the character on foot
        // (or the stale guard ends) — even while a stale vehicle.state frame is still arriving.
        if (leaveAt > 0L) {
            long el = now() - leaveAt;
            if (el < EXIT_MIN_MS) return MODE_WAIT;
            if (s.hasActor && s.onFoot()) return MODE_PLAYER;
            boolean stillSeated = s.hasActor && s.seated();
            // Actor already stood up (even if a stale vehicle.state lingers) → player mode.
            if (s.hasActor && !stillSeated) return MODE_PLAYER;
            // Seat label still says SEATED with no vehicle frame: stay on WAITING until on-foot or
            // the stale guard (the 8 s guard in trackSeat clears leaveAt) — never snap back to 载具.
            if (stillSeated && !(s.hasVehicle && !s.groundSynthetic)) return MODE_WAIT;
            // If the vehicle frame returns while still SEATED after a vehicle-loss trigger, the drop was a
            // short telemetry blip: resume 载具模式 after a 600 ms confirmation. A real exit keeps the
            // lost-vehicle state (or was started by LEAVE_SEAT / standing up), so it stays on WAITING.
            if (stillSeated && s.hasVehicle && !s.groundSynthetic) {
                if (leaveByVehLoss && el > 600L) { leaveAt = 0L; leaveByVehLoss = false; }
                else return MODE_WAIT;
            }
        }
        // new boarding sequence: keep the waiting page up through the identification beat (boardPending)
        // and through the 2.5 s boarding animation (boardHold) until 100% is reached.
        if (!instantMode && (boardHold || boardPending)) return MODE_WAIT;
        if (s.hasVehicle) return MODE_SHIP;
        // seat-only fallback: seated pilot/driver without vehicle.state still enters 载具模式
        if (s.hasActor && s.seated()) return MODE_SHIP;
        if (enterAt > 0 && now() - enterAt < ENTER_MAX_MS) return MODE_WAIT;   // 正在进入驾驶位
        if (s.hasActor && !s.seated()) return MODE_PLAYER;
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
     * usable on ships that expose any one of them. Ground vehicles expose a tiny, seat-specific
     * action list from the game; the panel mirrors the spaceship layout/controls instead of dimming
     * every side button, while combat/eject controls stay disabled.
     */
    private boolean availFor(String id) {
        if (isGroundVehicle(snap) && !contains(GROUND_BLOCKED, id)) return true;
        if (avail == null) return true;
        if (K_MINING.equals(id)) return avail.contains("v_set_mining_mode");
        if (K_SALVAGE.equals(id)) return avail.contains("v_set_salvage_mode");
        if (K_TURRET.equals(id)) return turretCount() > 0;
        if (contains(LIFE_IDS, id)) return anyAvail(LIFE_IDS);
        if (contains(COOL_IDS, id)) return anyAvail(COOL_IDS);
        return avail.contains(id);
    }

    private void refreshAvailability() {
        for (Btn b : all) b.available = b.alwaysAvail || b.empty || availFor(b.id);
        for (Btn b : playerBtns) b.available = b.empty || availFor(b.id);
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
        if ("v_toggle_all_doors".equals(shipSlots[2][5])) { shipSlots[2][5] = "v_light_amplification_toggle"; migrated = true; }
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
        // enough for the longest reading and never overlap the settings button or the notification bar
        float statusW = 226f, sideW = topH, starH = topH + 8f;
        set(statusR, M, M, statusW, topH);
        set(langR, statusR[2] + G, M, sideW, topH);
        // 17.0.6Beta adjust (图2): [状态][设置][星动栏(绿框)][小队键(红框)][游戏连接(黄框，与正式版同一个盒子，含标题+状态+信号条)]
        // 游戏连接 = 正式版宽度 330 - 小队键 96 - 间隔 6 = 228；星动栏保持正式版宽度。
        float linkW = 228f;
        set(teleR, W - M - linkW, M, linkW, topH);
        set(squadBtnR, teleR[0] - 6f - sideW, M, sideW, topH);
        set(notifR, langR[2] + 6f, M, Math.max(120f, squadBtnR[0] - 6f - (langR[2] + 6f)), starH);
        set(sigR, 0, 0, 0, 0);
        set(themeR, 0, 0, 0, 0);   // 17.0.0: the C colour button moved into 设置 → 配色
        layoutSquad();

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
        float py2 = Math.min(DH - M - pbh - 8f, logoCy + logoSize * 0.5f + 44f);
        set(previewBtnR, (W - pbw) / 2f, py2, pbw, pbh);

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
        // 17.0.4-r2: 设置页右下角金色反馈按钮（作者署名上移，原位置放反馈）
        set(setFeedbackR, W - M - 186f - 88f, DH - M - 22f - 46f, 176f, 46f);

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

        layoutAi();
        layoutEmotes();
        layoutCust();
        layoutSettingsContent();
        rebuildHits();
    }

    /** Geometry for the full-screen 17.0.0 settings page: square left tabs + right content. */
    private void layoutSettingsContent() {
        float lx = M + 6f, ly = 118f;
        // 六个方块标签（语言 / 配色 / 声音与反馈 / 语音指令 / 识别设置 / 关于星盒）自动缩放到刚好放下
        float availTabH = DH - ly - M - 8f;
        float sqFit = (availTabH - 5f * G) / 6f;
        float sq = Math.min(Math.max(92f, bh), sqFit);
        for (int i = 0; i < 6; i++) set(setTabR[i], lx, ly + i * (sq + G), sq, sq);
        // 17.0.0 final: exit sits in the top bar (vertically centred on its midline) and is
        // shifted left by half its own width, clear of the header underline
        set(setExitR, W - M - 186f - 88f, 23f, 176f, 48f);
        float cx0 = lx + sq + 42f, cy0 = 104f;
        set(setContentR, cx0, cy0, W - M - 18f - cx0, DH - cy0 - M + 8f);
        float cw = setContentR[2] - setContentR[0];

        // language tiles: 4 columns inside the right content area
        langBtnR.clear(); langBtnId.clear();
        int lcols = cw < 900f ? 3 : 4;
        float lg = 16f, lbw = (cw - 24f - (lcols - 1) * lg) / lcols, lbh = 76f;
        for (int i = 0; i < Lang.LANGS.length; i++) {
            int col = i % lcols, row = i / lcols;
            float x = setContentR[0] + 12f + col * (lbw + lg), y = setContentR[1] + 88f + row * (lbh + lg);
            langBtnR.add(new float[]{x, y, x + lbw, y + lbh});
            langBtnId.add(Lang.LANGS[i][0]);
        }

        // palette tiles: 6 ship columns + neutral column on the right
        themeBtnR.clear(); themeBtnKey.clear();
        float tinL = setContentR[0] + 12f, tinR = setContentR[2] - 12f;
        int tcols = 6;
        float tbw = ((tinR - tinL) - tcols * lg) / (float) (tcols + 1), tbh = 96f;
        int shipCount = Math.min(Theme.SHIP_COUNT, Theme.count());
        for (int i = 0; i < shipCount; i++) {
            int col = i % tcols, row = i / tcols;
            float x = tinL + col * (tbw + lg), y = setContentR[1] + 86f + row * (tbh + lg);
            themeBtnR.add(new float[]{x, y, x + tbw, y + tbh});
            themeBtnKey.add(Theme.keyAt(i));
        }
        for (int j = 0; j < Theme.count() - shipCount; j++) {
            int i = shipCount + j;
            float x = tinR - tbw, y = setContentR[1] + 86f + j * (tbh + lg);
            themeBtnR.add(new float[]{x, y, x + tbw, y + tbh});
            themeBtnKey.add(Theme.keyAt(i));
        }
        // two equal tiles mirrored about the content centre: 跟随飞船 on the left, player-mode
        // colour drop target on the right (stacked on very narrow layouts so text stays readable)
        float fRowY = setContentR[1] + 86f + 3 * (tbh + lg) + 18f;
        float faw = cw - 24f;
        float fw2 = Math.min((faw - lg) / 2f, 620f);
        if (fw2 < 250f) {
            fw2 = Math.min(faw, 420f);
            float fx = setContentR[0] + 12f + (faw - fw2) / 2f;
            set(themeFollowR, fx, fRowY, fw2, 88f);
            set(themePlayerR, fx, fRowY + 88f + lg, fw2, 88f);
        } else {
            float total = fw2 * 2f + lg;
            float fx0 = setContentR[0] + 12f + (faw - total) / 2f;
            set(themeFollowR, fx0, fRowY, fw2, 88f);
            set(themePlayerR, fx0 + fw2 + lg, fRowY, fw2, 88f);
        }

        // sound & feedback tiles
        float sx = setContentR[0] + 12f, sy = setContentR[1] + 196f;
        float gapS = 12f, cwRatio = 1.36f;
        float bw2 = Math.min(170f, (cw - 24f - 5 * gapS) / (5f + cwRatio));
        float cw2 = bw2 * cwRatio;
        float bx = sx;
        for (int i = 0; i < 6; i++) {
            float ww = i == 5 ? cw2 : bw2;
            set(soundOptR[i], bx, sy, ww, 88f);
            bx += ww + gapS;
        }
        // 音效播放源（移动全端）：位于音效选择横栏上方靠左
        float srcY = setContentR[1] + 112f;
        float srcW1 = 86f, srcW2 = 102f;
        float srcX = sx + measure("音效播放源：", 17f, true, false) + 12f;
        set(soundSrcPcR, srcX, srcY, srcW1, 38f);
        set(soundSrcDevR, srcX + srcW1 + 10f, srcY, srcW2, 38f);
        set(hapticToggleR, sx, sy + 120f, 260f, 80f);
        set(sysVibR, sx + 300f, sy + 120f, 360f, 80f);
        float sw = Math.min(760f, cw - 24f);
        set(volSliderR, sx, sy + 228f, sw, 84f);
        set(hapticSliderR, sx, sy + 330f, sw, 84f);

        // about: 作者的话板块（蓝色标题 + 橙色正文）在致谢内容之后、支持按钮之前；位置按实际换行高度计算
        set(setUpdateR, setContentR[0] + 12f, setContentR[1] + 114f, 268f, 78f);
        float sbw = Math.min(392f, Math.max(230f, (cw - 24f - 16f) / 2f));
        float aboutAx = setContentR[0] + 12f, aboutPw = setContentR[2] - aboutAx - 28f;
        float ay0 = setContentR[1];
        float ayY1 = ay0 + 382f + paragraphHeight(CREDIT_VERSE_PARA, 21f, 32f, aboutPw, false);
        float ayY2 = ayY1 + 26f;
        float ayY3 = ayY2 + 108f + paragraphHeight(CREDIT_MERIDIAN_PARA, 21f, 32f, aboutPw, false);
        float ayContrib = ayY3 + 14f + paragraphHeight(CREDIT_CONTRIB_PARA, 19f, 28f, aboutPw, false);
        setAuthorTitleY = ayContrib + 26f;
        setAuthorBodyY = setAuthorTitleY + 44f;
        float ayy = setAuthorBodyY;
        for (int ai = 0; ai < AUTHOR_PARAS.length; ai++) {
            ayy += paragraphHeight(AUTHOR_PARAS[ai], 20f, 28f, aboutPw, true);
            if (ai < AUTHOR_PARAS.length - 1) ayy += 12f;
        }
        setSupportY = ayy + 24f;
        set(setSupportR, aboutAx, setSupportY, sbw, 86f);
        set(setKofiR, aboutAx + sbw + 16f, setSupportY, sbw, 86f);
        float aboutH = setSupportY + 86f + 150f;
        layoutVoiceTab();
        layoutRecogTab();
        settingsContentH = (settingsTab == 3) ? vcContentH : (settingsTab == 4 ? recogContentH : aboutH);
        settingsScroll = clamp(settingsScroll, 0f, Math.max(0f, settingsContentH - (setContentR[3] - setContentR[1])));
    }

    // 语音指令页布局：只留按住说话 / 调试 / 指令表（识别相关都搬到「识别设置」）
    private void layoutVoiceTab() {
        float vx = setContentR[0] + 12f, vxr = setContentR[2] - 12f, vy = setContentR[1], vw = vxr - vx;
        set(vcReloadR, vxr - 176f, vy + 4f, 176f, 42f);
        float rowY = vy + (vcDebug ? 100f : 62f);     // 调试模式开着时给上面那条红色提示条让位
        set(vcPttR, vx, rowY, 430f, 124f);
        set(vcStatusR, vx + 450f, rowY, vw - 450f, 124f);
        float togY = rowY + 140f, tg = 12f;
        float tw = Math.min(300f, (vw - 2f * tg) / 3f);
        set(vcEnableR, vx, togY, tw, 54f);
        set(vcConfirmR, vx + tw + tg, togY, tw, 54f);
        set(vcDebugR, vx + 2f * (tw + tg), togY, tw, 54f);
        float resY = togY + 54f + 16f;
        set(vcResultR, vx, resY, vw, 176f);
        set(vcConfirmYesR, vxr - 404f, resY + 120f, 190f, 46f);
        set(vcConfirmNoR, vxr - 204f, resY + 120f, 190f, 46f);
        float dbgY = resY + 190f;
        set(vcTextR, vx, dbgY + 34f, 620f, 56f);
        set(vcSendR, vx + 632f, dbgY + 34f, 150f, 56f);
        vcListY = dbgY + (vcDebug ? 254f : 20f);
        int cols = vw >= 1180f ? 2 : 1;
        int n = VoiceCommandsData.COMMANDS.length;
        int rows = (n + cols - 1) / cols;
        vcContentH = (vcListY - vy) + rows * 56f + 46f;
    }

    // 识别设置页布局（第 5 个标签，整页可滚动）
    private void layoutRecogTab() {
        float vx = setContentR[0] + 12f, vxr = setContentR[2] - 12f, vy = setContentR[1], vw = vxr - vx;
        float y = vy + 54f;
        // 1 识别方式
        float sec = y;
        set(rsLocalR, vx, sec + 22f, 190f, 44f);
        set(rsBridgeR, vx + 200f, sec + 22f, 210f, 44f);
        set(rsCheckR, vx + 420f, sec + 22f, 96f, 44f);
        set(rsInstallR, vx + 524f, sec + 22f, 156f, 44f);
        y += 128f;
        // 2 本地离线识别
        sec = y;
        set(vcModel14R, vx + 96f, sec + 22f, 190f, 44f);
        set(vcModelCtcR, vx + 296f, sec + 22f, 190f, 44f);
        set(vcPinyinR, vxr - 210f, sec + 22f, 210f, 44f);
        y += 88f;
        // 3 热词与提示词
        sec = y;
        set(rsHotToggleR, vx, sec + 22f, 190f, 44f);
        float htx = vx + 96f;
        float htw = Math.max(220f, Math.min(500f, vw - 96f - 96f - 110f - 20f));
        set(rsHotTextR, htx, sec + 74f, htw, 44f);
        set(rsHotSaveR, htx + htw + 10f, sec + 74f, 86f, 44f);
        set(rsHotResetR, htx + htw + 106f, sec + 74f, Math.max(80f, Math.min(110f, vxr - (htx + htw + 106f))), 44f);
        y += 138f;
        // 4 语音助手扩展包 · 调整
        sec = y;
        int mc = Math.min(4, Math.max(1, asstModels == null ? 1 : asstModels.length));
        for (int i = 0; i < 4; i++) {
            if (i < mc) set(rsPcModelR[i], vx + 90f + i * 156f, sec + 22f, 146f, 42f);
            else set(rsPcModelR[i], 0, 0, 0, 0);
        }
        set(rsDlSmallR, vx + 90f + 4 * 156f + 6f, sec + 22f, 128f, 42f);
        for (int i = 0; i < 3; i++) set(rsLlmModeR[i], vx + 90f + i * 158f, sec + 72f, 150f, 42f);
        set(rsLlmUrlR, vx, sec + 126f, 400f, 42f);
        float lx = vx + 410f;
        set(rsLlmModelR, lx, sec + 126f, 180f, 42f);
        float kx = lx + 190f;
        float kw = Math.max(160f, Math.min(230f, vxr - kx));
        set(rsLlmKeyR, kx, sec + 126f, kw, 42f);
        set(rsLlmSaveR, vx, sec + 178f, 108f, 40f);
        set(rsLlmTestR, vx + 118f, sec + 178f, 126f, 40f);
        set(rsLlmClearR, vx + 254f, sec + 178f, 126f, 40f);
        y += 232f;
        // 5 语音唤醒
        sec = y;
        float wakeY = sec + 24f;
        set(vcWakeR, vx, wakeY, 224f, 44f);
        float sensW = 52f + 3f * 58f + 2f * 6f;
        float psL = vcWakeR[2] + 10f;
        float psR = vxr - sensW - 10f;
        float psw = Math.max(92f, Math.min(236f, (psR - psL - 3f * 6f) / 4f));
        for (int i = 0; i < 4; i++) set(vcWakePresetR[i], psL + i * (psw + 6f), wakeY, psw, 44f);
        float sx0 = vxr - sensW + 52f;
        for (int i = 0; i < 3; i++) set(vcWakeSensR[i], sx0 + i * 64f, wakeY, 58f, 44f);
        float wrow2 = wakeY + 44f + 8f;
        set(vcWakeTextR, vx + 114f, wrow2, 360f, 44f);
        set(vcWakeSaveR, vcWakeTextR[2] + 8f, wrow2, 96f, 44f);
        y += 142f;
        // 6 声纹
        sec = y;
        for (int i = 0; i < 3; i++) set(rsVpModeR[i], vx + 52f + i * 102f, sec + 24f, 96f, 42f);
        for (int i = 0; i < 2; i++) set(rsVpLocR[i], vx + 430f + i * 112f, sec + 24f, 104f, 42f);
        for (int i = 0; i < 3; i++) set(rsVpThrR[i], vx + 722f + i * 102f, sec + 24f, 96f, 42f);
        set(rsVpEnrollR, vxr - 330f, sec + 76f, 156f, 42f);
        set(rsVpDelR, vxr - 162f, sec + 76f, 162f, 42f);
        set(rsVpHoldR, vx, sec + 138f, 300f, 52f);
        y += 210f;
        recogContentH = (y - vy) + 30f;
    }

    /** Geometry of the AI brain modal (centred, above the ring, below the update prompt). */
    private void layoutAi() {
        float pw = Math.min(W - 100f, 590f), ph = Math.min(DH - 80f, 466f);
        float x = (W - pw) / 2f, y = (DH - ph) / 2f;
        set(aiPanelR, x, y, pw, ph);
        float l = x + 28f, r = x + pw - 28f, inner = pw - 56f;
        set(aiFieldR[0], l, y + 142f, inner, 70f);
        float half = (inner - 12f) / 2f;
        set(aiFieldR[1], l, y + 224f, half, 70f);
        set(aiFieldR[2], l + half + 12f, y + 224f, half, 70f);
        set(aiNoteR, l, y + 308f, inner, 54f);
        float by = y + ph - 68f;
        set(aiClearR, l, by, 118f, 58f);
        set(aiCancelR, l + 130f, by, 96f, 58f);
        set(aiSaveR, l + 238f, by, 96f, 58f);
        set(aiSaveTestR, l + 346f, by, r - (l + 346f), 58f);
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
        final float cm = 22f;
        set(custCloseR, custR[2] - cm - 176f, custR[1] + cm, 176f, 58f);

        custTabR.clear(); custTabIds.clear();
        float gy;
        if (custMode == MODE_PLAYER) {
            // on-foot customiser: no category tabs — the grid starts right under the title
            gy = custR[1] + cm + 58f + cm;
        } else {
            float x = custR[0] + 22f, y = custR[1] + cm + 58f + cm;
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

    // =============================================================== StarBoxV voice ring (VerseCopilot)
    private boolean ringAllowed() {
        // 17.0.0 final: the voice ring can also be summoned from the WAITING / DISCONNECTED radar
        return !updateOpen && !overlay && !notifSettings && !langOpen
                && !themeOpen && !settingsOpen && !custOpen && !custDrag && !vitalsOpen && !vitalsDrag;
    }

    /** True only when the bridge is streaming live telemetry (preview edits never reach the PC). */
    private boolean voiceLive() {
        return !preview && snap != null && "live".equals(snap.bridgeStatus);
    }

    private void closeRing(boolean animate) {
        if (inputField != null && inputField.startsWith("ai_")) inputField = null;
        aiOpen = false;
        if (!ringOpen) {
            if (!animate) ringCloseAt = 0L;
            return;
        }
        ringOpen = false;
        ringView = RING_ROOT;
        ringPage = 0;
        ringCloseAt = animate ? now() : 0L;
    }

    private void toggleRing() {
        if (!ringAllowed()) return;
        if (ringOpen) {
            closeRing(true);
        } else {
            ringMode = shownMode;
            ringOpen = true;
            ringView = RING_ROOT;
            ringPage = 0;
            ringAt = now();
            ringCloseAt = 0L;
        }
        rebuildHits();
        invalidate();
    }

    // ---- voice state supplied by MainActivity / VoiceClient
    public void setVoiceState(VoiceState s) {
        if (s == null) return;
        s.ensureDefaults();
        voice = s;
        rebuildHits();
        invalidate();
    }

    public VoiceState getVoiceState() { return voice; }

    public VoicePending getVoicePending() { return vPending; }

    /** Restore locally queued preview changes (AI key itself is never persisted). */
    public void setVoicePending(VoicePending p) {
        vPending.copyFrom(p);
        if (!voiceLive()) applyPendingToVoice();
        rebuildHits();
        invalidate();
    }

    private void applyPendingToVoice() {
        if (vPending.muteSet) voice.mute = vPending.mute;
        if (vPending.volumeSet) voice.volume = clampInt(vPending.volume, 0, 100);
        if (vPending.rateSet) voice.voiceRate = clampInt(vPending.rate, 80, 320);
        if (!vPending.voiceId.isEmpty()) applyLocalSetting("voice_id", vPending.voiceId);
        if (!vPending.voiceFx.isEmpty()) voice.voiceFx = vPending.voiceFx;
        if (!vPending.language.isEmpty()) applyLocalSetting("language", vPending.language);
        if (vPending.sfxSet) voice.sfxEnabled = vPending.sfx;
        if (!vPending.preset.isEmpty()) applyLocalPreset(vPending.preset);
        for (Map.Entry<String, String> e : vPending.tune.entrySet()) applyLocalSetting(e.getKey(), e.getValue());
        for (Map.Entry<String, Boolean> e : vPending.alerts.entrySet()) voice.alerts.put(e.getKey(), e.getValue());
        if (vPending.ai) {
            voice.aiConfigured = true;
            if (!vPending.aiHint.isEmpty()) voice.aiHint = vPending.aiHint;
            if (!vPending.aiBase.isEmpty()) voice.aiBase = vPending.aiBase;
            if (!vPending.aiModel.isEmpty()) voice.aiModel = vPending.aiModel;
        }
    }

    private static int clampInt(int v, int lo, int hi) { return v < lo ? lo : (v > hi ? hi : v); }

    private void applyLocalSetting(String field, String val) {
        if ("mute".equals(field)) voice.mute = "1".equals(val) || "true".equalsIgnoreCase(val);
        else if ("volume".equals(field)) voice.volume = clampInt(parseIntSafe(val, voice.volume), 0, 100);
        else if ("voice_rate".equals(field)) voice.voiceRate = clampInt(parseIntSafe(val, voice.voiceRate), 110, 280);
        else if ("alert_frequency".equals(field)) { voice.alertFrequency = parseIntSafe(val, voice.alertFrequency); voice.syncTuning(); }
        else if ("cooldown_seconds".equals(field) || "shield_critical_pct".equals(field) || "hydrogen_fuel_low_pct".equals(field)
                || "quantum_fuel_low_pct".equals(field) || "thirst_low_pct".equals(field) || "hunger_low_pct".equals(field)
                || "countermeasure_low_count".equals(field)) {
            VoiceState.Tune tu = voice.findTune(field);
            int nv = parseIntSafe(val, tu == null ? 0 : tu.value);
            if (tu != null) nv = clampInt(nv, tu.min, tu.max);
            voice.applyTune(field, nv);
        }
        else if ("sfx_enabled".equals(field)) voice.sfxEnabled = "1".equals(val) || "true".equalsIgnoreCase(val);
        else if ("voice_fx".equals(field)) voice.voiceFx = val == null ? "" : val;
        else if ("language".equals(field)) {
            voice.language = "en".equalsIgnoreCase(val) ? "en" : "zh";
            voice.langLabel = "en".equals(voice.language) ? "English" : "中文";
            VoiceState.Option cur = voice.findVoice(voice.voiceId);
            if (cur == null || !voice.language.equals(cur.lang)) {
                String def = "en".equals(voice.language) ? "edge_tts|en-US-AriaNeural" : "edge_tts|zh-CN-XiaoyiNeural";
                VoiceState.Option o = voice.findVoice(def);
                if (o != null) {
                    voice.voiceId = o.id; voice.voiceLabel = o.label; voice.voiceSub = o.sub; voice.voiceAvailable = o.available;
                }
            }
        }
        else if ("voice_id".equals(field)) {
            VoiceState.Option o = voice.findVoice(val);
            if (o != null) {
                voice.voiceId = o.id;
                voice.voiceLabel = o.label;
                voice.voiceSub = o.sub;
                voice.voiceAvailable = o.available;
            }
        }
    }

    private void applyLocalPreset(String id) {
        VoiceState.Preset p = voice.findPreset(id);
        if (p == null) return;
        voice.preset = p.id;
        voice.presetLabel = p.label;
        voice.voiceRate = p.rate;
    }

    private static int parseIntSafe(String s, int fallback) {
        try { return Integer.parseInt(s == null ? "" : s.trim()); } catch (Exception e) { return fallback; }
    }

    private static String maskKey(String key) {
        if (key == null) return "";
        String k = key.trim();
        if (k.isEmpty()) return "";
        if (k.length() <= 4) return "••••";
        String head = k.length() > 8 ? (k.startsWith("sk-") ? "sk-" : k.substring(0, 2)) : "";
        return head + "••••" + k.substring(k.length() - 4);
    }

    /** Local state + pending queue when previewing; otherwise optimistic local state and a bridge call. */
    private void applyVoiceSetting(String field, String val) {
        boolean local = preview || !voiceLive();
        if (local) {
            applyLocalSetting(field, val);
            if ("mute".equals(field)) { vPending.muteSet = true; vPending.mute = voice.mute; }
            else if ("volume".equals(field)) { vPending.volumeSet = true; vPending.volume = voice.volume; }
            else if ("voice_rate".equals(field)) { vPending.rateSet = true; vPending.rate = voice.voiceRate; }
            else if ("voice_id".equals(field)) { vPending.voiceId = val; }
            else if ("voice_fx".equals(field)) { vPending.voiceFx = val; }
            else if ("language".equals(field)) { vPending.language = val; }
            else if ("sfx_enabled".equals(field)) { vPending.sfxSet = true; vPending.sfx = voice.sfxEnabled; }
            else if ("alert_frequency".equals(field) || "cooldown_seconds".equals(field) || "shield_critical_pct".equals(field)
                    || "hydrogen_fuel_low_pct".equals(field) || "quantum_fuel_low_pct".equals(field) || "thirst_low_pct".equals(field)
                    || "hunger_low_pct".equals(field) || "countermeasure_low_count".equals(field)) {
                VoiceState.Tune tu = voice.findTune(field);
                vPending.tune.put(field, String.valueOf(tu == null ? 0 : tu.value));
            }
            notify("已保存本机设置 · 连接桥接后同步", true);
            rebuildHits();
            invalidate();
            if (listener != null) listener.onVoicePendingChanged();
        } else {
            applyLocalSetting(field, val);
            rebuildHits();
            invalidate();
            if (listener != null) listener.onVoiceSet(field, val);
        }
    }

    private void applyVoiceAlert(String key, boolean value) {
        boolean local = preview || !voiceLive();
        voice.alerts.put(key, value);
        if (local) {
            vPending.alerts.put(key, value);
            notify("已保存本机设置 · 连接桥接后同步", true);
            if (listener != null) listener.onVoicePendingChanged();
        } else if (listener != null) {
            listener.onVoiceToggle(key, value);
        }
        rebuildHits();
        invalidate();
    }

    private void applyVoicePreset(String id) {
        boolean local = preview || !voiceLive();
        applyLocalPreset(id);
        if (local) {
            vPending.preset = id;
            notify("已保存本机设置 · 连接桥接后同步", true);
            if (listener != null) listener.onVoicePendingChanged();
        } else if (listener != null) {
            listener.onVoicePreset(id);
        }
        rebuildHits();
        invalidate();
    }

    // ---- ring item builders (same contents and order as the web cockpit)
    private static RingItem ringItem(String key, String icon, String label, String val, String sub) {
        RingItem it = new RingItem();
        it.key = key; it.icon = icon; it.label = label == null ? "" : label;
        it.val = val == null ? "" : val; it.sub = sub == null ? "" : sub;
        return it;
    }

    private static RingItem ringBack() {
        RingItem it = ringItem("__ring:back", "back", "返回", "BACK", "");
        it.back = true;
        return it;
    }

    private int ringAlertPages() {
        int total = Math.max(1, voice.alertsMeta.size());
        return Math.max(1, (total + 6) / 7);
    }

    private int ringTunePages() {
        voice.syncTuning();
        return Math.max(1, (voice.tuning.size() + 4) / 5);
    }

    private RingModel ringModel() {
        RingModel m = new RingModel();
        int total = Math.max(0, voice.alertsMeta.size());
        int onCnt = voice.enabledAlerts();
        boolean live = voiceLive();
        if (ringView == RING_ROOT) {
            RingItem master = ringItem("__ring:master", "master", "播报总开关",
                    voice.mute ? "已静音" : "播报中", voice.mute ? "MASTER VOICE OFF" : "MASTER VOICE ON");
            master.on = !voice.mute;
            m.items.add(master);

            RingItem vc = ringItem("__ring:go:voice", "voice", "AI 音色", voice.voiceLabel,
                    Lang.t("点按切换 · ") + Math.max(1, voice.voices.size()) + Lang.t(" 种"));
            vc.on = true;
            m.items.add(vc);

            RingItem lg = ringItem("__ring:lang", "lang", "识别语言", voice.langLabel,
                    "English".equals(voice.langLabel) ? "点按切回中文" : "点按切到 English");
            lg.on = true;
            m.items.add(lg);

            RingItem auto = ringItem("__ring:autoland", "autoland", "辅助降落",
                    voice.autoLandingActive ? voice.autoLandingText : "待命",
                    voice.autoLandingActive ? "点按取消辅助降落" : "一键辅助降落");
            auto.on = voice.autoLandingActive;
            auto.accent = true;
            m.items.add(auto);

            RingItem al = ringItem("__ring:go:alerts", "list", "播报项目", onCnt + " / " + total + " 项", "ALERT ITEMS");
            al.on = onCnt > 0;
            m.items.add(al);

            RingItem test = ringItem("__ring:test", "test", "试听播报", "电脑端试听", "TEST VOICE");
            test.accent = true;
            m.items.add(test);

            boolean aiOn = voice.aiConfigured;
            String aiVal = aiOn ? (preview && vPending.ai ? "待同步" : "已接入") : "未接入";
            String aiSub = aiOn ? (preview && vPending.ai ? "本机草稿 · 连桥接生效" : (voice.aiHint.isEmpty() ? "已配置 Key" : voice.aiHint)) : "可选 · 不接也能播";
            RingItem ai = ringItem("__ring:ai", "ai", "AI 大脑", aiVal, aiSub);
            ai.on = aiOn;
            m.items.add(ai);

            RingItem tune = ringItem("__ring:go:tune", "preset", "语音播报设置", Lang.t("语速 ") + voice.voiceRate + " · " + Lang.t("音量 ") + voice.volume + "%", "语速 / 音量 / 告警频率");
            tune.on = true;
            m.items.add(tune);

            boolean stOn = preview || voice.engineReady;
            RingItem st = ringItem("__ring:go:status", "status", "语音状态",
                    preview ? "预览就绪" : (voice.engineReady ? "在线" : "离线"),
                    preview ? "本机设置 · 连接后同步" : "单桥接 · 星声内核");
            st.on = stOn;
            m.items.add(st);

            m.title = "语音播报";
            m.sub = "VERSE COPILOT";
            return m;
        }
        if (ringView == RING_VOICE) {
            List<VoiceState.Option> list = voice.voices;
            RingItem swLang = ringItem("__ring:lang", "lang", "切换语言 / Language",
                    voice.langLabel, "当前识别语言 · 点按切换");
            swLang.on = true;
            m.items.add(swLang);
            int shown = 0;
            for (VoiceState.Option vo : list) {
                if (!voice.language.equals(vo.lang == null || vo.lang.isEmpty() ? "zh" : vo.lang)) continue;
                boolean active = vo.id.equals(voice.voiceId);
                boolean offBad = !vo.available;
                RingItem it = ringItem("__ring:voice:" + vo.id, "offline".equals(vo.kind) ? "wave" : "voice",
                        vo.label, "offline".equals(vo.kind) ? "离线引擎" : ("system".equals(vo.kind) ? "系统保底" : "在线音色"), vo.sub);
                it.on = active;
                it.disabled = offBad;
                it.badge = active ? "当前" : (offBad ? "未安装" : "");
                m.items.add(it);
                shown++;
            }
            RingItem test = ringItem("__ring:test", "test", "试听", "当前音色", "TEST");
            test.accent = true;
            m.items.add(test);
            m.items.add(ringBack());
            m.title = "AI 音色";
            m.sub = Lang.t("点按即时切换 · 当前语言共 ") + Math.max(1, shown) + Lang.t(" 种");
            return m;
        }
        if (ringView == RING_ALERTS) {
            int pages = ringAlertPages();
            ringPage = clampInt(ringPage, 0, pages - 1);
            int start = ringPage * 7;
            for (int i = 0; i < 7; i++) {
                int idx = start + i;
                if (idx < voice.alertsMeta.size()) {
                    VoiceState.AlertDef a = voice.alertsMeta.get(idx);
                    boolean on = Boolean.TRUE.equals(voice.alerts.get(a.key));
                    RingItem it = ringItem("__ring:alert:" + a.key, "bell", a.label, on ? "已开启" : "已关闭", a.sub);
                    it.on = on;
                    m.items.add(it);
                } else {
                    RingItem it = ringItem("__ring:noop", "bell", "", "", "");
                    it.disabled = true; it.noop = true;
                    m.items.add(it);
                }
            }
            RingItem prev = ringItem("__ring:alertpage:" + (ringPage - 1), "prev", "上一页",
                    ringPage <= 0 ? Lang.t("已是首页") : (Lang.t("第 ") + ringPage + Lang.t(" 页")), "PREV");
            prev.disabled = ringPage <= 0;
            m.items.add(prev);
            RingItem next = ringItem("__ring:alertpage:" + (ringPage + 1), "next", "下一页",
                    ringPage >= pages - 1 ? Lang.t("已是末页") : (Lang.t("第 ") + (ringPage + 2) + Lang.t(" 页")), "NEXT");
            next.disabled = ringPage >= pages - 1;
            m.items.add(next);
            m.items.add(ringBack());
            m.title = "播报项目";
            m.sub = Lang.t("第 ") + (ringPage + 1) + Lang.t(" 页 · ") + onCnt + " / " + total + Lang.t(" 项开启");
            return m;
        }
        if (ringView == RING_VOLUME) {
            m.items.add(ringBack());
            RingItem up = ringItem("__ring:volstep:+10", "plus", "音量 +", "+10%", "调高");
            up.accent = true;
            m.items.add(up);
            int[] presets = {100, 75, 50, 25, 10};
            String[] names = {"最大", "标准", "标准", "轻声", "轻声"};
            for (int i = 0; i < presets.length; i++) {
                RingItem it = ringItem("__ring:vol:set:" + presets[i], "volume", presets[i] + "%", "预设音量", names[i]);
                it.on = voice.volume == presets[i];
                m.items.add(it);
            }
            RingItem dn = ringItem("__ring:volstep:-10", "minus", "音量 -", "-10%", "调低");
            dn.accent = true;
            m.items.add(dn);
            m.title = "声音大小";
            m.sub = Lang.t("当前 ") + voice.volume + "% · " + Lang.t("电脑音频输出");
            return m;
        }
        if (ringView == RING_PRESET) {
            voice.syncTuning();
            int pages = ringTunePages();
            ringPage = clampInt(ringPage, 0, pages - 1);
            int start = ringPage * 5;
            for (int i = 0; i < 5; i++) {
                int idx = start + i;
                if (idx < voice.tuning.size()) {
                    VoiceState.Tune tu = voice.tuning.get(idx);
                    String ic = "voice_rate".equals(tu.key) ? "wave" : ("volume".equals(tu.key) ? "volume" : ("alert_frequency".equals(tu.key) ? "bell" : ("cooldown_seconds".equals(tu.key) ? "status" : "preset")));
                    RingItem it = ringItem("__ring:tune:info:" + tu.key, ic, Lang.t(tu.label), Lang.t(tu.display), tu.sub);
                    it.on = true;
                    it.adjust = true;
                    it.tuneKey = tu.key;
                    m.items.add(it);
                } else {
                    RingItem it = ringItem("__ring:noop", "preset", "", "", "");
                    it.disabled = true; it.noop = true;
                    m.items.add(it);
                }
            }
            RingItem prev = ringItem("__ring:tunepage:" + (ringPage - 1), "prev", "上一页",
                    ringPage <= 0 ? Lang.t("已是首页") : (Lang.t("第 ") + ringPage + Lang.t(" 页")), "PREV");
            prev.disabled = ringPage <= 0;
            m.items.add(prev);
            RingItem next = ringItem("__ring:tunepage:" + (ringPage + 1), "next", "下一页",
                    ringPage >= pages - 1 ? Lang.t("已是末页") : (Lang.t("第 ") + (ringPage + 2) + Lang.t(" 页")), "NEXT");
            next.disabled = ringPage >= pages - 1;
            m.items.add(next);
            m.items.add(ringBack());
            m.title = "语音播报设置";
            m.sub = Lang.t("内侧 − 调低 · 外侧 + 调高") + " · " + Lang.t("第 ") + (ringPage + 1) + " / " + pages + Lang.t(" 页");
            return m;
        }
        // RING_STATUS
        m.items.add(ringBack());
        boolean engReady = preview || voice.engineReady;
        RingItem eng = ringItem("__ring:info:engine", "status", "语音引擎",
                preview ? "预览模式" : (voice.engineReady ? "在线" : "离线"),
                preview ? "连接桥接后启用" : (voice.engineReady ? ("bundled".equals(voice.enginePython) ? "内置 Python" : "系统 Python")
                        : (voice.engineError.isEmpty() ? "未就绪" : voice.engineError)));
        eng.on = engReady;
        m.items.add(eng);
        RingItem br = ringItem("__ring:info:bridge", "link", "单桥接",
                preview ? "预览" : (live ? "已连接" : "未连接"),
                preview ? "本机设置" : ("StarBoxV " + (voice.bridgeVersion.isEmpty() ? "2.0.0V" : voice.bridgeVersion)));
        br.on = live || preview;
        m.items.add(br);
        RingItem tel = ringItem("__ring:info:telemetry", "radar", "游戏遥测",
                preview ? "模拟数据" : (voice.telemetryConnected ? "已连接" : "待机"),
                preview ? "预览驾驶舱" : (voice.shipName == null || voice.shipName.isEmpty() ? "等待游戏遥测" : voice.shipName));
        tel.on = preview || voice.telemetryConnected;
        m.items.add(tel);
        RingItem ai = ringItem("__ring:info:ai", "ai", "AI 大脑",
                voice.aiConfigured ? (preview && vPending.ai ? "待同步" : "已接入") : "未接入",
                voice.aiConfigured ? (preview && vPending.ai ? "本机草稿 · 连桥接生效" : (voice.aiHint.isEmpty() ? "已配置 Key" : voice.aiHint)) : "不影响基础播报");
        ai.on = voice.aiConfigured;
        m.items.add(ai);
        int offs = voice.offlineReadyCount();
        int offTotal = 0;
        for (VoiceState.Option o : voice.voices) if ("offline".equals(o.kind)) offTotal++;
        RingItem off = ringItem("__ring:info:offline", "wave", "离线语音包", offs + " / " + Math.max(2, offTotal) + " 套", "北辰1978 · 低电音V2");
        off.on = offs > 0;
        m.items.add(off);
        RingItem rs = ringItem("__ring:restart", "restart", "重连引擎", "点按重载", "RELOAD ENGINE");
        rs.accent = true;
        rs.disabled = preview;
        m.items.add(rs);
        RingItem ts = ringItem("__ring:test", "test", "试听播报", "电脑端试听", "TEST VOICE");
        ts.accent = true;
        m.items.add(ts);
        m.title = "语音状态";
        m.sub = "VerseCopilot " + (voice.engineVersion == null || voice.engineVersion.isEmpty() ? "0.2.1" : voice.engineVersion) + " · " + voice.langLabel + " · " + onCnt + "/" + total + " 项开启";
        return m;
    }

    private void appendRingHits() {
        hits.add(Hit.circle(K_RING_CENTER, logoCx, logoCy, logoSize * 0.5f - 2f));
        if (!ringOpen) return;
        RingModel m = ringModel();
        int n = m.items.size();
        if (n <= 0) return;
        float span = (float) (Math.PI * 2.0 / n);
        float half = span / 2f - ringGap(n);
        for (int i = 0; i < n; i++) {
            float ac = ringAngle(i, n);
            hits.add(Hit.sector(m.items.get(i).key, logoCx, logoCy, RING_RIN - 1f, RING_ROUT + 1f, ac, half + ringGap(n) * 0.15f));
        }
        // +/- sub-buttons are appended after the sectors so they win hit testing near the inner/outer edges
        for (int i = 0; i < n; i++) {
            RingItem it = m.items.get(i);
            if (!it.adjust || it.disabled) continue;
            float ac = ringAngle(i, n);
            for (int side : new int[]{-1, 1}) {
                float[] b = ringTuneBtn(ac, side);
                hits.add(Hit.circle("__ring:tune:" + it.tuneKey + ":" + side, b[0], b[1], b[2] + 3f));
            }
        }
    }

    private float[] ringTuneBtn(float ac, int side) {
        float r0 = RING_RIN + 3f, r1 = RING_ROUT - 3f;
        float br = Math.max(13f, Math.min(18f, (r1 - r0) * 0.095f));
        float rr = side < 0 ? r0 + br + 8f : r1 - br - 8f;
        return new float[]{logoCx + (float) Math.cos(ac) * rr, logoCy + (float) Math.sin(ac) * rr, br};
    }

    private void ringSectorPath(Path p, float cx, float cy, float r0, float r1, float a0, float a1) {
        p.reset();
        float deg0 = (float) Math.toDegrees(a0), sweep = (float) Math.toDegrees(a1 - a0);
        p.moveTo(cx + (float) Math.cos(a0) * r1, cy + (float) Math.sin(a0) * r1);
        ringOuter.set(cx - r1, cy - r1, cx + r1, cy + r1);
        p.arcTo(ringOuter, deg0, sweep, false);
        p.lineTo(cx + (float) Math.cos(a1) * r0, cy + (float) Math.sin(a1) * r0);
        ringInner.set(cx - r0, cy - r0, cx + r0, cy + r0);
        p.arcTo(ringInner, deg0 + sweep, -sweep, false);
        p.close();
    }

    private static float ringGap(int n) {
        if (n <= 4) return (float) Math.toRadians(1.9);
        if (n <= 8) return (float) Math.toRadians(1.5);
        return (float) Math.toRadians(1.25);
    }

    private static float ringAngle(int i, int n) {
        return (float) (-Math.PI / 2.0 + i * (Math.PI * 2.0 / n));
    }

    private void drawRingBackdrop(Canvas c, float cx, float cy) {
        float R = RING_HALO;
        ringHaloPaint.setShader(new RadialGradient(cx, cy, R,
                new int[]{0x00000000, 0x00000000, 0x8A000000, 0xA8000000, 0x00000000},
                new float[]{0f, RING_RIN / R, (RING_RIN + 4f) / R, (RING_ROUT + 2f) / R, 1f},
                Shader.TileMode.CLAMP));
        c.drawCircle(cx, cy, R, ringHaloPaint);
        ringHaloPaint.setShader(null);
    }

    private void drawRingBoard(Canvas c, float cx, float cy, long t) {
        float r0 = RING_RIN - 4f, r1 = RING_ROUT + 7f;
        float beat = 0.5f + 0.5f * (float) Math.sin(t * 0.0022f);
        // full circular base ring: two half-annuli so the centre stays completely open
        for (int half = 0; half < 2; half++) {
            float a0 = half == 0 ? (float) (-Math.PI / 2.0) : (float) (Math.PI / 2.0);
            ringSectorPath(ringPath, cx, cy, r0, r1, a0, a0 + (float) Math.PI);
            ringPaint.setStyle(Paint.Style.FILL);
            ringPaint.setStrokeWidth(0f);
            ringPaint.setColor(C.al(C.mix(C.PANEL, C.BG, 0.14f), 242));
            c.drawPath(ringPath, ringPaint);
            ringPaint.setStyle(Paint.Style.STROKE);
            ringPaint.setColor(C.al(C.LINE2, 178));
            ringPaint.setStrokeWidth(1.7f);
            c.drawPath(ringPath, ringPaint);
        }
        arc(c, cx, cy, r1 - 3.2f, 0f, 360f, C.al(C.LINE2, 128), 1.3f);
        arc(c, cx, cy, r0 + 3.2f, 0f, 360f, C.al(C.LINE, 150), 1.2f);
        int steps = 72;
        for (int i = 0; i < steps; i++) {
            float a = ringAngle(i, steps);
            boolean major = i % 6 == 0;
            float rr0 = r1 - (major ? 10f : 6.2f);
            int aCol = major ? C.al(C.LINE2, 185 + (int) (40f * beat)) : C.al(C.LINE2, 100);
            line(c, cx + (float) Math.cos(a) * rr0, cy + (float) Math.sin(a) * rr0,
                    cx + (float) Math.cos(a) * (r1 - 1.4f), cy + (float) Math.sin(a) * (r1 - 1.4f),
                    aCol, major ? 1.5f : 1f);
        }
        for (int i = 0; i < 12; i++) {
            float a = ringAngle(i, 12);
            float mx = cx + (float) Math.cos(a) * ((r0 + r1) / 2f);
            float my = cy + (float) Math.sin(a) * ((r0 + r1) / 2f);
            dot(c, mx, my, 1.8f, C.al(C.MINT, 120));
        }
    }

    private void drawRingIcon(Canvas c, String icon, float x, float y, float s, int col, float sw) {
        if (icon == null) icon = "";
        if ("back".equals(icon)) {
            line(c, x - s * 0.55f, y, x + s * 0.62f, y, col, sw);
            line(c, x - s * 0.55f, y, x - s * 0.12f, y - s * 0.42f, col, sw);
            line(c, x - s * 0.55f, y, x - s * 0.12f, y + s * 0.42f, col, sw);
        } else if ("prev".equals(icon) || "next".equals(icon)) {
            float d = "prev".equals(icon) ? -1f : 1f;
            Path p = ringPath; p.reset();
            p.moveTo(x + d * s * 0.42f, y - s * 0.56f);
            p.lineTo(x - d * s * 0.46f, y);
            p.lineTo(x + d * s * 0.42f, y + s * 0.56f);
            ringPaint.setStyle(Paint.Style.STROKE); ringPaint.setColor(col); ringPaint.setStrokeWidth(sw);
            ringPaint.setStrokeJoin(Paint.Join.ROUND);
            c.drawPath(p, ringPaint);
            line(c, x + d * s * 0.42f, y - s * 0.56f, x + d * s * 0.42f, y + s * 0.56f, col, sw);
        } else if ("master".equals(icon)) {
            arc(c, x, y - s * 0.05f, s * 0.62f, -58f, 296f, col, sw);
            line(c, x, y - s * 0.72f, x, y - s * 0.02f, col, sw);
        } else if ("voice".equals(icon)) {
            float[] hs = {0.34f, 0.72f, 0.48f, 0.86f, 0.38f};
            for (int i = 0; i < hs.length; i++) {
                float lx = x + (i - 2) * s * 0.32f;
                line(c, lx, y - s * hs[i] * 0.5f, lx, y + s * hs[i] * 0.5f, col, sw);
            }
        } else if ("wave".equals(icon)) {
            float[] hs = {0.30f, 0.62f, 0.92f, 0.54f, 0.78f, 0.36f};
            for (int i = 0; i < hs.length; i++) {
                float lx = x + (i - 2.5f) * s * 0.28f;
                line(c, lx, y - s * hs[i] * 0.5f, lx, y + s * hs[i] * 0.5f, col, sw);
            }
        } else if ("list".equals(icon)) {
            for (int i = -1; i <= 1; i++) {
                float ly = y + i * s * 0.42f;
                dot(c, x - s * 0.62f, ly, sw * 0.85f, col);
                line(c, x - s * 0.34f, ly, x + s * 0.68f, ly, col, sw);
            }
        } else if ("volume".equals(icon)) {
            Path p = ringPath; p.reset();
            p.moveTo(x - s * 0.72f, y - s * 0.20f);
            p.lineTo(x - s * 0.36f, y - s * 0.20f);
            p.lineTo(x + s * 0.02f, y - s * 0.56f);
            p.lineTo(x + s * 0.02f, y + s * 0.56f);
            p.lineTo(x - s * 0.36f, y + s * 0.20f);
            p.lineTo(x - s * 0.72f, y + s * 0.20f);
            p.close();
            ringPaint.setStyle(Paint.Style.STROKE); ringPaint.setColor(col); ringPaint.setStrokeWidth(sw);
            ringPaint.setStrokeJoin(Paint.Join.ROUND);
            c.drawPath(p, ringPaint);
            arc(c, x + s * 0.12f, y, s * 0.42f, -48f, 96f, col, sw);
            arc(c, x + s * 0.12f, y, s * 0.72f, -46f, 92f, col, sw);
        } else if ("test".equals(icon)) {
            ring(c, x, y, s * 0.74f, col, sw);
            Path p = ringPath; p.reset();
            p.moveTo(x - s * 0.18f, y - s * 0.34f);
            p.lineTo(x + s * 0.42f, y);
            p.lineTo(x - s * 0.18f, y + s * 0.34f);
            p.close();
            dot(c, x, y, 0f, col);
            ringPaint.setStyle(Paint.Style.FILL); ringPaint.setColor(col);
            c.drawPath(p, ringPaint);
        } else if ("ai".equals(icon)) {
            float q = s * 0.48f;
            rrS(c, x - q, y - q, x + q, y + q, 2.5f, col, sw);
            rrS(c, x - q * 0.42f, y - q * 0.42f, x + q * 0.42f, y + q * 0.42f, 1.5f, col, sw * 0.9f);
            for (int i = -1; i <= 1; i++) {
                float o = i * s * 0.28f;
                line(c, x + o, y - q - s * 0.24f, x + o, y - q, col, sw * 0.9f);
                line(c, x + o, y + q, x + o, y + q + s * 0.24f, col, sw * 0.9f);
                line(c, x - q - s * 0.24f, y + o, x - q, y + o, col, sw * 0.9f);
                line(c, x + q, y + o, x + q + s * 0.24f, y + o, col, sw * 0.9f);
            }
        } else if ("preset".equals(icon)) {
            for (int i = -1; i <= 1; i++) {
                float ly = y + i * s * 0.42f;
                line(c, x - s * 0.72f, ly, x + s * 0.72f, ly, col, sw * 0.9f);
                float kx = x + (i == -1 ? -s * 0.28f : (i == 0 ? s * 0.22f : -s * 0.06f));
                dot(c, kx, ly, s * 0.15f, col);
            }
        } else if ("status".equals(icon)) {
            Path p = ringPath; p.reset();
            p.moveTo(x - s * 0.82f, y);
            p.lineTo(x - s * 0.38f, y);
            p.lineTo(x - s * 0.16f, y - s * 0.50f);
            p.lineTo(x + s * 0.12f, y + s * 0.50f);
            p.lineTo(x + s * 0.34f, y);
            p.lineTo(x + s * 0.82f, y);
            ringPaint.setStyle(Paint.Style.STROKE); ringPaint.setColor(col); ringPaint.setStrokeWidth(sw);
            ringPaint.setStrokeJoin(Paint.Join.ROUND);
            c.drawPath(p, ringPaint);
        } else if ("bell".equals(icon)) {
            arc(c, x, y - s * 0.12f, s * 0.44f, 180f, 180f, col, sw);
            line(c, x - s * 0.44f, y - s * 0.12f, x - s * 0.44f, y + s * 0.22f, col, sw);
            line(c, x + s * 0.44f, y - s * 0.12f, x + s * 0.44f, y + s * 0.22f, col, sw);
            line(c, x - s * 0.62f, y + s * 0.22f, x + s * 0.62f, y + s * 0.22f, col, sw);
            line(c, x, y - s * 0.62f, x, y - s * 0.56f, col, sw);
            dot(c, x, y + s * 0.44f, s * 0.13f, col);
        } else if ("restart".equals(icon)) {
            arc(c, x, y, s * 0.58f, -52f, 288f, col, sw);
            float ax = x + (float) Math.cos(Math.toRadians(-52f)) * s * 0.58f;
            float ay = y + (float) Math.sin(Math.toRadians(-52f)) * s * 0.58f;
            line(c, ax, ay, ax + s * 0.34f, ay - s * 0.06f, col, sw);
            line(c, ax, ay, ax + s * 0.08f, ay - s * 0.36f, col, sw);
        } else if ("link".equals(icon)) {
            ring(c, x, y, s * 0.30f, col, sw);
            line(c, x, y - s * 0.78f, x, y - s * 0.30f, col, sw);
            line(c, x, y + s * 0.30f, x, y + s * 0.78f, col, sw);
            line(c, x - s * 0.78f, y, x - s * 0.30f, y, col, sw);
            line(c, x + s * 0.30f, y, x + s * 0.78f, y, col, sw);
        } else if ("radar".equals(icon)) {
            ring(c, x, y, s * 0.70f, col, sw);
            ring(c, x, y, s * 0.34f, C.al(col, 170), sw * 0.8f);
            line(c, x, y, x + s * 0.50f, y - s * 0.48f, col, sw);
            dot(c, x - s * 0.22f, y + s * 0.16f, s * 0.10f, col);
        } else if ("plus".equals(icon)) {
            line(c, x - s * 0.58f, y, x + s * 0.58f, y, col, sw);
            line(c, x, y - s * 0.58f, x, y + s * 0.58f, col, sw);
        } else if ("lang".equals(icon)) {
            ring(c, x, y, s * 0.68f, col, sw);
            line(c, x - s * 0.66f, y, x + s * 0.66f, y, col, sw);
            line(c, x, y - s * 0.68f, x, y + s * 0.68f, col, sw * 0.85f);
            arc(c, x - s * 0.70f, y, s * 0.72f, -52f, 104f, col, sw * 0.85f);
            arc(c, x + s * 0.70f, y, s * 0.72f, 128f, 104f, col, sw * 0.85f);
        } else if ("autoland".equals(icon)) {
            line(c, x, y - s * 0.78f, x, y + s * 0.20f, col, sw);
            line(c, x, y + s * 0.22f, x - s * 0.36f, y - s * 0.14f, col, sw);
            line(c, x, y + s * 0.22f, x + s * 0.36f, y - s * 0.14f, col, sw);
            line(c, x - s * 0.74f, y + s * 0.56f, x + s * 0.74f, y + s * 0.56f, col, sw);
            dot(c, x - s * 0.28f, y + s * 0.26f, s * 0.08f, col);
            dot(c, x + s * 0.28f, y + s * 0.26f, s * 0.08f, col);
        } else if ("minus".equals(icon)) {
            line(c, x - s * 0.58f, y, x + s * 0.58f, y, col, sw);
        } else {
            ring(c, x, y, s * 0.55f, col, sw);
        }
    }

    private void drawRingCheck(Canvas c, float x, float y, float r) {
        dot(c, x, y, r, C.al(C.MINT, 245));
        Path p = ringPath; p.reset();
        p.moveTo(x - r * 0.48f, y + r * 0.02f);
        p.lineTo(x - r * 0.10f, y + r * 0.38f);
        p.lineTo(x + r * 0.52f, y - r * 0.36f);
        ringPaint.setStyle(Paint.Style.STROKE);
        ringPaint.setColor(ink());
        ringPaint.setStrokeWidth(Math.max(1.8f, r * 0.24f));
        ringPaint.setStrokeJoin(Paint.Join.ROUND);
        c.drawPath(p, ringPaint);
    }

    private void drawRingSector(Canvas c, RingItem it, float ac, float ah, int n, boolean root, long t) {
        float cx = logoCx, cy = logoCy;
        float r0 = RING_RIN + 3f, r1 = RING_ROUT - 3f;
        boolean dim = it.disabled || it.noop;
        boolean pr = !dim && it.key.equals(pressedKey);
        boolean on = it.on && !dim;
        int fill, stroke, textCol, valCol, subCol, iconCol;
        float sw;
        if (dim) {
            fill = C.al(C.mix(C.PANEL, C.BG, 0.25f), 235);
            stroke = C.al(C.LINE, 185);
            textCol = C.al(C.DIM2, 205);
            valCol = C.al(C.DIM2, 185);
            subCol = C.al(C.DIM2, 150);
            iconCol = C.al(C.DIM2, 190);
            sw = 1.4f;
        } else if (it.accent) {
            fill = C.al(C.mix(C.PANEL2, C.HOT, 0.15f), 246);
            stroke = pr ? C.lighten(C.HOT, 0.25f) : C.al(C.HOT, 232);
            textCol = C.CREAM;
            valCol = pr ? C.lighten(C.HOT, 0.22f) : C.HOT;
            subCol = C.al(C.HOT, 205);
            iconCol = valCol;
            sw = pr ? 3.0f : 2.2f;
        } else if (on && root) {
            fill = C.al(C.mix(C.PANEL2, C.MINT, pr ? 0.52f : 0.36f), 246);
            stroke = pr ? C.lighten(C.CREAM, 0.35f) : C.al(C.lighten(C.MINT, 0.12f), 240);
            textCol = C.CREAM;
            valCol = C.lighten(C.MINT, 0.26f);
            subCol = C.al(C.CREAM, 190);
            iconCol = C.lighten(C.MINT, 0.26f);
            sw = pr ? 3.0f : 2.1f;
        } else if (on) {
            fill = C.al(C.lighten(C.MINT, 0.50f), 234);
            stroke = pr ? C.lighten(C.CREAM, 0.3f) : C.lighten(C.MINT, 0.25f);
            textCol = ink();
            valCol = C.al(ink(), 220);
            subCol = C.al(ink(), 175);
            iconCol = ink();
            sw = pr ? 3.2f : 2.6f;
        } else if (pr) {
            fill = C.al(C.lighten(C.PANEL2, 0.12f), 255);
            stroke = C.lighten(C.MINT, 0.2f);
            textCol = C.CREAM;
            valCol = C.MINT;
            subCol = C.al(C.CREAM, 190);
            iconCol = C.MINT;
            sw = 2.6f;
        } else {
            fill = C.al(C.lighten(C.PANEL2, 0.06f), 245);
            stroke = C.al(C.LINE2, 230);
            textCol = C.CREAM;
            valCol = C.DIM;
            subCol = C.al(C.DIM, 195);
            iconCol = C.MINT;
            sw = 1.8f;
        }
        ringSectorPath(ringPath, cx, cy, r0, r1, ac - ah, ac + ah);
        if (!dim && (on || pr || it.accent)) {
            ringPaint.setStyle(Paint.Style.STROKE);
            ringPaint.setStrokeWidth(10f);
            ringPaint.setColor(C.al(stroke, 46));
            c.drawPath(ringPath, ringPaint);
        }
        ringPaint.setStyle(Paint.Style.FILL);
        ringPaint.setColor(fill);
        c.drawPath(ringPath, ringPaint);
        ringPaint.setStyle(Paint.Style.STROKE);
        ringPaint.setColor(stroke);
        ringPaint.setStrokeWidth(sw);
        c.drawPath(ringPath, ringPaint);

        float d0 = (float) Math.toDegrees(ac - ah), dSweep = (float) Math.toDegrees(ah * 2f);
        arc(c, cx, cy, r0 + 4.8f, d0 + 3.2f, Math.max(1f, dSweep - 6.4f), C.al(dim ? C.LINE : C.LINE2, 145), 1.15f);
        float tSweep = Math.max(2f, dSweep * 0.42f);
        float tStart = (float) Math.toDegrees(ac) - tSweep / 2f;
        arc(c, cx, cy, r0 + 5.8f, tStart, tSweep, C.al(dim ? C.LINE : stroke, dim ? 130 : 210), 1.7f);
        if (on && !it.accent) {
            float onSweep = Math.max(2f, dSweep * 0.62f);
            arc(c, cx, cy, r1 - 2.6f, (float) Math.toDegrees(ac) - onSweep / 2f, onSweep, C.al(stroke, 238), 2.8f);
        }
        if (pr) {
            float prSweep = Math.max(2f, dSweep - 12f);
            arc(c, cx, cy, r0 + 1.8f, d0 + 6f, prSweep, C.al(C.CREAM, 178), 1.9f);
        }

        if (it.noop) return;
        // sector-local stack: icon, label, value, sub — stacked vertically on screen so side sectors stay readable
        float rm = (r0 + r1) / 2f;
        float px = cx + (float) Math.cos(ac) * rm, py = cy + (float) Math.sin(ac) * rm;
        float maxW = Math.max(72f, 2f * rm * (float) Math.sin(Math.min(ah, 0.56f)) * 0.90f);
        float iconDy, labelDy, valDy, subDy, labelSz, valSz, subSz, iconSz;
        if (n <= 4) {
            iconDy = -62f; labelDy = -21f; valDy = 13f; subDy = 42f;
            labelSz = 25f; valSz = 14.5f; subSz = 11.6f; iconSz = 17f;
        } else if (n <= 8) {
            iconDy = -50f; labelDy = -20f; valDy = 2f; subDy = 24f;
            labelSz = 21f; valSz = 13.8f; subSz = 10.7f; iconSz = 15.5f;
        } else {
            iconDy = -46f; labelDy = -18f; valDy = 3f; subDy = 23f;
            labelSz = 17.6f; valSz = 12.2f; subSz = 9.7f; iconSz = 12.8f;
        }
        boolean hasVal = it.val != null && !it.val.isEmpty();
        boolean hasSub = it.sub != null && !it.sub.isEmpty();
        drawRingIcon(c, it.icon, px, py + iconDy, iconSz, iconCol, n <= 4 ? 2.6f : 2.3f);
        textCShrink(c, it.label, px, py + labelDy + labelSz * 0.34f, labelSz, labelSz * 0.64f, textCol, Paint.Align.CENTER, true, maxW);
        if (hasVal) {
            textCShrink(c, it.val, px, py + valDy + valSz * 0.34f, valSz, valSz * 0.68f, valCol, Paint.Align.CENTER, true, maxW + 8f);
        }
        if (hasSub) {
            textCShrink(c, it.sub, px, py + subDy + subSz * 0.34f, subSz, subSz * 0.70f, subCol, Paint.Align.CENTER, false, maxW + 10f);
        }

        if (it.adjust && !dim) {
            for (int side : new int[]{-1, 1}) {
                float[] b = ringTuneBtn(ac, side);
                String k = "__ring:tune:" + it.tuneKey + ":" + side;
                boolean bp = k.equals(pressedKey);
                ringPaint.setStyle(Paint.Style.FILL);
                ringPaint.setColor(C.al(bp ? C.mix(C.PANEL2, C.MINT, 0.32f) : C.mix(C.PANEL, C.BG, 0.22f), 252));
                c.drawCircle(b[0], b[1], b[2], ringPaint);
                ringPaint.setStyle(Paint.Style.STROKE);
                ringPaint.setColor(bp ? C.lighten(C.MINT, 0.25f) : C.al(C.MINT, 195));
                ringPaint.setStrokeWidth(bp ? 2.4f : 1.7f);
                c.drawCircle(b[0], b[1], b[2], ringPaint);
                drawRingIcon(c, side < 0 ? "minus" : "plus", b[0], b[1], b[2] * 0.46f, C.al(C.CREAM, 250), 2.4f);
            }
        }

        // selected check badge (sub-menus only; the root has no check marks)
        if (!root && on && !it.accent && !it.back && !it.disabled && !it.adjust) {
            float ba = ac + ah * 0.56f, br = r1 - (n <= 8 ? 24f : 21f);
            float bx = cx + (float) Math.cos(ba) * br, by = cy + (float) Math.sin(ba) * br;
            drawRingCheck(c, bx, by, n <= 8 ? 9.5f : 8.6f);
        }
        // text badge ("当前" / "未安装")
        if (it.badge != null && !it.badge.isEmpty()) {
            float bw = 38f + Math.max(0, it.badge.length() - 2) * 9f, bh = 18f;
            float ba = ac + ah * 0.55f, br = r1 - (n <= 8 ? 24f : 21f);
            float bx = cx + (float) Math.cos(ba) * br, by = cy + (float) Math.sin(ba) * br;
            int bfill = dim ? C.al(C.PANEL, 240) : (on ? C.al(ink(), 215) : C.al(C.AMBER, 230));
            int btxt = dim ? C.al(C.DIM, 230) : (on ? C.lighten(C.MINT, 0.55f) : C.BG);
            rr(c, bx - bw / 2f, by - bh / 2f, bx + bw / 2f, by + bh / 2f, 9f, bfill);
            textC(c, it.badge, bx, by + 4.2f, 10.8f, btxt, Paint.Align.CENTER, true);
        }
    }

    private void drawRingChip(Canvas c, float cx, float y, String text, int color, float size, boolean strong) {
        if (text == null || text.isEmpty()) return;
        float tw = measureRaw(text, size, strong, true);
        float w = Math.min(RING_ROUT * 1.5f, tw + 34f), h = 28f;
        rr(c, cx - w / 2f, y - h / 2f, cx + w / 2f, y + h / 2f, 10f, C.al(C.BG, 214));
        rrS(c, cx - w / 2f, y - h / 2f, cx + w / 2f, y + h / 2f, 10f, C.al(C.LINE2, 175), 1.3f);
        textCShrink(c, text, cx, y + size * 0.36f, size, size * 0.74f, color, Paint.Align.CENTER, strong, w - 18f);
    }

    private void drawRingMenu(Canvas c, long t) {
        if (!ringAllowed()) return;
        long tm = now();
        boolean closing = !ringOpen;
        long at = closing ? ringCloseAt : ringAt;
        long dur = closing ? RING_CLOSE_MS : RING_OPEN_MS;
        if (closing && (at <= 0L || tm - at >= dur)) return;
        float p = clamp01((tm - at) / (float) dur);
        float k = closing ? 1f - easeOut(p) : easeOut(p);
        if (k <= 0.002f) return;
        RingModel m = ringModel();
        float cx = logoCx, cy = logoCy;
        c.save();
        c.translate(cx, cy);
        float sc = 0.92f + 0.08f * k;
        c.scale(sc, sc);
        c.translate(-cx, -cy);
        boolean l = layer(c, k);
        drawRingBackdrop(c, cx, cy);
        drawRingBoard(c, cx, cy, t);
        int n = m.items.size();
        boolean root = ringView == RING_ROOT;
        for (int i = 0; i < n; i++) {
            float ac = ringAngle(i, n);
            float ah = (float) (Math.PI / n) - ringGap(n);
            drawRingSector(c, m.items.get(i), ac, ah, n, root, t);
        }
        // centre gap labels: top = product tag, bottom = current page / close hint (clear of the shield ring)
        drawRingChip(c, cx, cy - 177f, "VERSE COPILOT · 语音播报", C.al(C.CREAM, 238), 12.2f, true);
        if (root) {
            drawRingChip(c, cx, cy + 177f, "点中心收回", C.al(C.DIM, 245), 12.5f, false);
        } else {
            drawRingChip(c, cx, cy + 177f, m.title + " · " + m.sub, C.al(C.CREAM, 238), 12.2f, true);
        }
        if (l) c.restore();
        c.restore();
    }

    // ---- AI brain modal
    private void openAiModal() {
        aiOpen = true;
        aiAt = now();
        inputField = null;
        if (preview && vPending.ai) {
            aiDraftKey = vPending.aiKey == null ? "" : vPending.aiKey;
            aiDraftBase = vPending.aiBase == null || vPending.aiBase.isEmpty() ? voice.aiBase : vPending.aiBase;
            aiDraftModel = vPending.aiModel == null || vPending.aiModel.isEmpty() ? voice.aiModel : vPending.aiModel;
        } else {
            aiDraftKey = "";
            aiDraftBase = voice.aiBase == null || voice.aiBase.isEmpty() ? "https://api.deepseek.com" : voice.aiBase;
            aiDraftModel = voice.aiModel == null || voice.aiModel.isEmpty() ? "deepseek-flash" : voice.aiModel;
        }
        rebuildHits();
        invalidate();
    }

    private void closeAiModal() {
        if (inputField != null && inputField.startsWith("ai_")) inputField = null;
        aiOpen = false;
        rebuildHits();
        invalidate();
    }

    private void commitAiModal(boolean test) {
        String key = aiDraftKey == null ? "" : aiDraftKey.trim();
        String base = aiDraftBase == null ? "" : aiDraftBase.trim();
        String model = aiDraftModel == null ? "" : aiDraftModel.trim();
        if (base.isEmpty()) base = "https://api.deepseek.com";
        if (model.isEmpty()) model = "deepseek-flash";
        boolean already = voice.aiConfigured || (preview && vPending.ai);
        if (key.isEmpty() && !already) {
            notify("请先填入 API Key", false);
            return;
        }
        if (preview || !voiceLive()) {
            if (!key.isEmpty()) {
                vPending.ai = true;
                vPending.aiKey = key;
                vPending.aiHint = maskKey(key);
            }
            vPending.aiBase = base;
            vPending.aiModel = model;
            voice.aiBase = base;
            voice.aiModel = model;
            if (vPending.ai) {
                voice.aiConfigured = true;
                voice.aiHint = vPending.aiHint;
            }
            if (inputField != null && inputField.startsWith("ai_")) inputField = null;
            aiOpen = false;
            notify("AI 大脑设置已暂存 · 连接桥接后写入电脑", true);
            rebuildHits();
            invalidate();
            if (listener != null) listener.onVoicePendingChanged();
            return;
        }
        if (!key.isEmpty()) {
            voice.aiConfigured = true;
            voice.aiHint = maskKey(key);
        }
        voice.aiBase = base;
        voice.aiModel = model;
        if (inputField != null && inputField.startsWith("ai_")) inputField = null;
        aiOpen = false;
        notify(test ? "正在保存并测试 AI 大脑…" : "已保存 AI 大脑设置", true);
        rebuildHits();
        invalidate();
        if (listener != null) listener.onVoiceAi(key, base, model, false, test);
    }

    private void clearAiBrain() {
        if (preview || !voiceLive()) {
            vPending.ai = false;
            vPending.aiKey = "";
            vPending.aiHint = "";
            vPending.aiBase = "";
            vPending.aiModel = "";
            voice.aiConfigured = false;
            voice.aiHint = "";
            aiDraftKey = "";
            if (inputField != null && inputField.startsWith("ai_")) inputField = null;
            aiOpen = false;
            notify("已断开 AI 大脑 · 基础播报不受影响", true);
            rebuildHits();
            invalidate();
            if (listener != null) listener.onVoicePendingChanged();
            return;
        }
        voice.aiConfigured = false;
        voice.aiHint = "";
        aiDraftKey = "";
        if (inputField != null && inputField.startsWith("ai_")) inputField = null;
        aiOpen = false;
        notify("已断开 AI 大脑 · 基础播报不受影响", true);
        rebuildHits();
        invalidate();
        if (listener != null) listener.onVoiceAi("", "", "", true, false);
    }

    private void drawAiButton(Canvas c, float[] r, String label, boolean primary, boolean danger, String key) {
        boolean pr = key.equals(pressedKey);
        int fill, stroke, col;
        if (primary) {
            fill = C.al(C.MINT, pr ? 105 : 62);
            stroke = C.lighten(C.MINT, 0.22f);
            col = C.CREAM;
        } else if (danger) {
            fill = pr ? C.al(C.RED, 70) : C.al(C.PANEL2, 225);
            stroke = C.al(C.RED, 210);
            col = C.al(C.CREAM, 235);
        } else {
            fill = pr ? C.al(C.PANEL2, 255) : C.al(C.PANEL2, 225);
            stroke = C.al(C.LINE2, 235);
            col = C.CREAM;
        }
        bevel(c, r[0], r[1], r[2], r[3], 11f, fill, stroke, pr ? 2.8f : 1.9f);
        textCShrink(c, label, (r[0] + r[2]) / 2f, (r[1] + r[3]) / 2f + 6.5f, 17.5f, 11.5f, col, Paint.Align.CENTER, true, r[2] - r[0] - 16f);
    }

    private void drawAiField(Canvas c, float[] r, String label, String value, String placeholder, String fieldKey, boolean secret, long t) {
        boolean editing = fieldKey.equals(inputField);
        boolean p = ("aifield:" + fieldKey).equals(pressedKey) || editing;
        bevel(c, r[0], r[1], r[2], r[3], 12f, p ? C.al(C.PANEL2, 255) : C.al(C.mix(C.PANEL2, C.BG, 0.25f), 240),
                p ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 225), p ? 2.6f : 1.7f);
        line(c, r[0] + 16f, r[1] + 1.2f, r[0] + 48f, r[1] + 1.2f, C.al(C.MINT, 215), 2.2f);
        textC(c, label, r[0] + 16f, r[1] + 25f, 12.5f, C.al(C.DIM, 240), Paint.Align.LEFT, true);
        String val = value == null ? "" : value;
        boolean empty = val.isEmpty();
        String shown;
        if (secret && !editing) {
            shown = empty ? placeholder : val;
        } else {
            shown = empty ? placeholder : val;
        }
        float maxW = r[2] - r[0] - 32f;
        float sz = fitSize(shown, 19f, 11f, true, false, maxW);
        textMShrink(c, shown, r[0] + 16f, r[1] + 53f, sz, 9.5f, empty ? C.al(C.DIM2, 235) : (secret && !editing ? C.al(C.MINT, 240) : C.al(C.CREAM, 245)),
                Paint.Align.LEFT, true, maxW);
        if (editing && ((t / 500) % 2 == 0)) {
            float cx = r[0] + 16f + Math.min(maxW, measureRaw(shown, sz, true, false)) + 4f;
            line(c, cx, r[1] + 34f, cx, r[1] + 58f, C.CREAM, 2.4f);
        }
    }

    private void drawAiModal(Canvas c, long t) {
        rr(c, 0f, 0f, W, DH, 0f, C.al(C.BG, 196));
        float l = aiPanelR[0], tp = aiPanelR[1], r = aiPanelR[2], b = aiPanelR[3];
        bevel(c, l, tp, r, b, 20f, C.al(C.PANEL, 252), C.al(C.LINE2, 235), 2f);
        brackets(c, l + 12f, tp + 12f, r - 12f, b - 12f, 20f, C.al(C.MINT, 170), 1.6f);
        line(c, l + 28f, tp + 1.2f, l + 84f, tp + 1.2f, C.al(C.MINT, 225), 3f);

        textC(c, "AI 大脑接入", l + 30f, tp + 54f, 28f, C.CREAM, Paint.Align.LEFT, true);
        textM(c, "VERSE COPILOT  ·  AI 音色与播报增强", l + 32f, tp + 78f, 11.5f, C.al(C.MINT, 225), Paint.Align.LEFT, false);

        boolean on = voice.aiConfigured || (preview && vPending.ai);
        String pill = on ? (preview && vPending.ai ? "待同步" : "已接入") : "未接入";
        int pcol = on ? C.MINT : C.RED;
        float pw = 74f, ph = 28f, px = r - 28f - pw, py = tp + 28f;
        rr(c, px, py, px + pw, py + ph, 14f, C.al(pcol, on ? 42 : 34));
        rrS(c, px, py, px + pw, py + ph, 14f, C.al(pcol, 230), 1.6f);
        textC(c, pill, px + pw / 2f, py + 19f, 13f, on ? C.lighten(C.MINT, 0.28f) : C.RED, Paint.Align.CENTER, true);

        textCShrink(c, "可选增强：AI 大脑负责副驾驶对话、音色语气与播报风格。不接入也能正常使用", l + 30f, tp + 108f, 13.2f, 10f,
                C.al(C.CREAM, 228), Paint.Align.LEFT, false, r - l - 60f);
        textCShrink(c, "音色、音量、14 项告警播报与试听；接入后 API Key 只保存在电脑端桥接配置。", l + 30f, tp + 128f, 13.2f, 10f,
                C.al(C.CREAM, 228), Paint.Align.LEFT, false, r - l - 60f);

        String keyHint = preview && vPending.ai ? Lang.t(" · 草稿已暂存") : (on && !voice.aiHint.isEmpty() ? Lang.t(" · 当前 ") + voice.aiHint : Lang.t(" · 留空将继续无 AI 使用"));
        String kLabel = "API Key" + keyHint;
        drawAiField(c, aiFieldR[0], kLabel, aiDraftKey, on && !aiDraftKey.isEmpty() ? aiDraftKey : "sk-...", "ai_key", true, t);
        drawAiField(c, aiFieldR[1], "接口地址", aiDraftBase, "https://api.deepseek.com", "ai_base", false, t);
        drawAiField(c, aiFieldR[2], "模型", aiDraftModel, "deepseek-flash", "ai_model", false, t);

        // note box
        float nx0 = l + 28f, nx1 = r - 28f, ny0 = aiNoteR[1], ny1 = aiNoteR[3];
        rr(c, nx0, ny0, nx1, ny1, 9f, C.al(C.PANEL2, 105));
        line(c, nx0 + 1.6f, ny0 + 8f, nx0 + 1.6f, ny1 - 8f, C.al(C.MINT, 200), 2.4f);
        String note = preview
                ? "当前为预览/未连接桥接：Key 只保留在本次会话，连接桥接后写入电脑端配置；不接入也能正常播报。"
                : "Key 仅保存在电脑端桥接配置中，手机不回显明文；不接入也能正常播报与试听。";
        textMShrink(c, note, nx0 + 16f, ny0 + 23f, 11.6f, 8.6f, C.al(C.DIM, 240), Paint.Align.LEFT, false, nx1 - nx0 - 30f);
        textMShrink(c, preview ? "保存后点中心收回，点一下「一键桥接」即可把这些设置写入电脑。" : "保存后立即生效；「保存并测试」会清空旧 Key 缓存并检查连接。",
                nx0 + 16f, ny0 + 43f, 11.6f, 8.6f, C.al(C.DIM, 240), Paint.Align.LEFT, false, nx1 - nx0 - 30f);

        drawAiButton(c, aiClearR, "断开 AI", false, true, "ai:clear");
        drawAiButton(c, aiCancelR, "取消", false, false, "ai:cancel");
        drawAiButton(c, aiSaveR, "仅保存", false, false, "ai:save");
        drawAiButton(c, aiSaveTestR, "保存并测试", true, false, "ai:save_test");
    }

    private void fireRing(String key) {
        if (key == null) return;
        long t = now();
        if ("__ring:noop".equals(key)) return;
        haptic(10);
        if ("__ring:back".equals(key)) {
            ringView = RING_ROOT;
            ringPage = 0;
            ringAt = t;
            rebuildHits();
            invalidate();
            return;
        }
        if ("__ring:master".equals(key)) {
            applyVoiceSetting("mute", voice.mute ? "0" : "1");
            return;
        }
        if (key.startsWith("__ring:go:")) {
            String v = key.substring("__ring:go:".length());
            if ("voice".equals(v)) ringView = RING_VOICE;
            else if ("alerts".equals(v)) { ringView = RING_ALERTS; ringPage = 0; }
            else if ("volume".equals(v)) ringView = RING_VOLUME;
            else if ("preset".equals(v) || "tune".equals(v)) { ringView = RING_PRESET; ringPage = 0; }
            else if ("status".equals(v)) ringView = RING_STATUS;
            ringAt = t;
            rebuildHits();
            invalidate();
            return;
        }
        if ("__ring:test".equals(key)) {
            if (voiceLive()) {
                notify("正在电脑端试听当前音色…", true);
                if (listener != null) listener.onVoiceTest("");
            } else {
                notify("预览模式 · 连接桥接后由电脑端试听当前音色", true);
            }
            invalidate();
            return;
        }
        if ("__ring:ai".equals(key)) {
            openAiModal();
            return;
        }
        if ("__ring:restart".equals(key)) {
            if (preview) { notify("预览模式无法重连语音引擎", false); return; }
            notify("正在重连语音引擎…", true);
            if (listener != null) listener.onVoiceRestart();
            return;
        }
        if ("__ring:lang".equals(key)) {
            String next = "en".equals(voice.language) ? "zh" : "en";
            applyVoiceSetting("language", next);
            return;
        }
        if ("__ring:autoland".equals(key)) {
            if (!voiceLive()) { notify("辅助降落需连接电脑端语音引擎", false); return; }
            if (listener != null) listener.onVoiceAutoland(!voice.autoLandingActive);
            return;
        }
        if (key.startsWith("__ring:voice:")) {
            String id = key.substring("__ring:voice:".length());
            VoiceState.Option vo = voice.findVoice(id);
            if (vo == null) return;
            if (!vo.available) { notify(Lang.t("离线语音包未安装 · ") + vo.label + Lang.t(" · 可先用在线音色或系统离线"), false); return; }
            if (id.equals(voice.voiceId)) { notify(Lang.t("当前已是 · ") + vo.label, true); return; }
            applyVoiceSetting("voice_id", id);
            return;
        }
        if (key.startsWith("__ring:alert:")) {
            String k = key.substring("__ring:alert:".length());
            boolean cur = Boolean.TRUE.equals(voice.alerts.get(k));
            applyVoiceAlert(k, !cur);
            return;
        }
        if (key.startsWith("__ring:alertpage:")) {
            int n = parseIntSafe(key.substring("__ring:alertpage:".length()), 0);
            ringPage = clampInt(n, 0, ringAlertPages() - 1);
            ringAt = t;
            rebuildHits();
            invalidate();
            return;
        }
        if (key.startsWith("__ring:tunepage:")) {
            int n = parseIntSafe(key.substring("__ring:tunepage:".length()), 0);
            ringPage = clampInt(n, 0, ringTunePages() - 1);
            ringAt = t;
            rebuildHits();
            invalidate();
            return;
        }
        if (key.startsWith("__ring:tune:info:")) {
            String fk = key.substring("__ring:tune:info:".length());
            VoiceState.Tune tu = voice.findTune(fk);
            if (tu != null) notifyEssential(Lang.t(tu.label) + " · " + Lang.t(tu.display) + (tu.sub == null || tu.sub.isEmpty() ? "" : " · " + tu.sub), false);
            return;
        }
        if (key.startsWith("__ring:tune:")) {
            String rest = key.substring("__ring:tune:".length());
            int ci = rest.lastIndexOf(':');
            if (ci <= 0) return;
            String fk = rest.substring(0, ci);
            int dir = parseIntSafe(rest.substring(ci + 1), 0);
            VoiceState.Tune tu = voice.findTune(fk);
            if (tu == null || dir == 0) return;
            int nv;
            if (tu.choices != null && tu.choices.length > 0) {
                int idx = 0;
                for (int i = 0; i < tu.choices.length; i++) if (tu.choices[i] == tu.value) { idx = i; break; }
                idx = clampInt(idx + dir, 0, tu.choices.length - 1);
                nv = tu.choices[idx];
            } else {
                nv = clampInt(tu.value + dir * Math.max(1, tu.step), tu.min, tu.max);
            }
            boolean changed = nv != tu.value;
            if (changed) applyVoiceSetting(fk, String.valueOf(nv));
            VoiceState.Tune now = voice.findTune(fk);
            String disp = now == null ? String.valueOf(nv) : now.display;
            notifyEssential(Lang.t(tu.label) + " · " + Lang.t(disp) + (changed ? "" : " · " + Lang.t("已到边界")), false);
            return;
        }
        if (key.startsWith("__ring:volstep:")) {
            String d = key.substring("__ring:volstep:".length());
            int nv = clampInt(voice.volume + ("+10".equals(d) ? 10 : -10), 0, 100);
            applyVoiceSetting("volume", String.valueOf(nv));
            return;
        }
        if (key.startsWith("__ring:vol:set:")) {
            int n = clampInt(parseIntSafe(key.substring("__ring:vol:set:".length()), voice.volume), 0, 100);
            applyVoiceSetting("volume", String.valueOf(n));
            return;
        }
        if (key.startsWith("__ring:preset:")) {
            String id = key.substring("__ring:preset:".length());
            if (id.equals(voice.preset)) { notify(Lang.t("当前已是「") + voice.presetLabel + Lang.t("」预设"), true); return; }
            applyVoicePreset(id);
            return;
        }
        if (key.startsWith("__ring:info:")) {
            return;     // status read-outs: informational only
        }
        invalidate();
    }

    private void rebuildHits() {
        hits.clear();
        topHits.clear();
        if (ringOpen && !aiOpen && (updateOpen || overlay || notifSettings || langOpen || themeOpen || settingsOpen || custOpen || squadOpen)) {
            closeRing(false);
        }

        if (squadOpen) {
            hits.add(new Hit("sq:back", squadBackR[0], squadBackR[1], squadBackR[2], squadBackR[3]));
            if (!squadJoined()) {
                for (int i = 0; i < 4; i++) {
                    float[] q = squadFieldR[i];
                    hits.add(new Hit("sqfield:" + i, q[0], q[1], q[2], q[3]));
                }
                hits.add(new Hit("sq:create", squadCreateR[0], squadCreateR[1], squadCreateR[2], squadCreateR[3]));
                hits.add(new Hit("sq:join", squadJoinR[0], squadJoinR[1], squadJoinR[2], squadJoinR[3]));
            } else {
                if ("host".equals(squadUi.role)) {
                    hits.add(new Hit("sq:rotate", squadRotateR[0], squadRotateR[1], squadRotateR[2], squadRotateR[3]));
                    hits.add(new Hit("sq:invite", squadInviteR[0], squadInviteR[1], squadInviteR[2], squadInviteR[3]));
                }
                hits.add(new Hit("sq:leave", squadLeaveR[0], squadLeaveR[1], squadLeaveR[2], squadLeaveR[3]));
                for (int i = 0; i < squadKickR.size() && i < squadKickId.size(); i++) {
                    float[] q = squadKickR.get(i);
                    hits.add(new Hit("sq:kick:" + squadKickId.get(i), q[0], q[1], q[2], q[3]));
                }
                hits.add(new Hit("sq:alerts", squadAlertsR[0], squadAlertsR[1], squadAlertsR[2], squadAlertsR[3]));
                // 17.0.6Beta adjust: 对讲机控件（模式三段 / 麦克风 / 扬声器 / 按住说话 / 两条音量滑条）
                hits.add(new Hit("sq:radio:off", sqRadioOffR[0], sqRadioOffR[1], sqRadioOffR[2], sqRadioOffR[3]));
                hits.add(new Hit("sq:radio:vox", sqRadioVoxR[0], sqRadioVoxR[1], sqRadioVoxR[2], sqRadioVoxR[3]));
                hits.add(new Hit("sq:radio:ptt", sqRadioPttModeR[0], sqRadioPttModeR[1], sqRadioPttModeR[2], sqRadioPttModeR[3]));
                hits.add(new Hit("sq:radio:mic", sqMicR[0], sqMicR[1], sqMicR[2], sqMicR[3]));
                hits.add(new Hit("sq:radio:spk", sqSpkR[0], sqSpkR[1], sqSpkR[2], sqSpkR[3]));
                hits.add(new Hit("sq:radio:pttv", sqPttBtnR[0], sqPttBtnR[1], sqPttBtnR[2], sqPttBtnR[3]));
                hits.add(new Hit("sq:slider:mic", sqSliderR[0][0], sqSliderR[0][1] - 14f, sqSliderR[0][2], sqSliderR[0][3] + 14f));
                hits.add(new Hit("sq:slider:spk", sqSliderR[1][0], sqSliderR[1][1] - 14f, sqSliderR[1][2], sqSliderR[1][3] + 14f));
            }
            return;
        }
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
            // 眼睛按钮排在输入框之后：findHit 反向遍历，优先命中眼睛而不是整行输入框
            float[] er1 = linkEyeRect(1), er2 = linkEyeRect(2);
            hits.add(new Hit("eye:passphrase", er1[0], er1[1], er1[2], er1[3]));
            hits.add(new Hit("eye:token", er2[0], er2[1], er2[2], er2[3]));
            hits.add(new Hit(K_APPLY, ovApplyR[0], ovApplyR[1], ovApplyR[2], ovApplyR[3]));
            return;
        }
        if (settingsOpen) {
            hits.add(new Hit("__setexit", setExitR[0], setExitR[1], setExitR[2], setExitR[3]));
            for (int i = 0; i < 6; i++) hits.add(new Hit("__settab:" + i, setTabR[i][0], setTabR[i][1], setTabR[i][2], setTabR[i][3]));
            if (settingsTab == 0) {
                for (int i = 0; i < langBtnR.size(); i++) {
                    float[] r = langBtnR.get(i);
                    hits.add(new Hit("lang:" + langBtnId.get(i), r[0], r[1], r[2], r[3]));
                }
            } else if (settingsTab == 1) {
                for (int i = 0; i < themeBtnR.size(); i++) {
                    float[] r = themeBtnR.get(i);
                    hits.add(new Hit("theme:" + themeBtnKey.get(i), r[0], r[1], r[2], r[3]));
                }
                hits.add(new Hit(K_THEME_FOLLOW, themeFollowR[0], themeFollowR[1], themeFollowR[2], themeFollowR[3]));
            } else if (settingsTab == 2) {
                for (int i = 0; i < 6; i++) hits.add(new Hit(i == 5 ? "__setcustom" : "__setsnd:" + i, soundOptR[i][0], soundOptR[i][1], soundOptR[i][2], soundOptR[i][3]));
                hits.add(new Hit("__sound_src:pc", soundSrcPcR[0], soundSrcPcR[1], soundSrcPcR[2], soundSrcPcR[3]));
                hits.add(new Hit("__sound_src:device", soundSrcDevR[0], soundSrcDevR[1], soundSrcDevR[2], soundSrcDevR[3]));
                hits.add(new Hit("__sethap", hapticToggleR[0], hapticToggleR[1], hapticToggleR[2], hapticToggleR[3]));
                
                hits.add(new Hit("__setsysvib", sysVibR[0], sysVibR[1], sysVibR[2], sysVibR[3]));
            } else if (settingsTab == 3) {
                float dy = -settingsScroll;
                hits.add(new Hit("__vc:ptt", vcPttR[0], vcPttR[1] + dy, vcPttR[2], vcPttR[3] + dy));
                hits.add(new Hit("__vc:enable", vcEnableR[0], vcEnableR[1] + dy, vcEnableR[2], vcEnableR[3] + dy));
                hits.add(new Hit("__vc:confirm_toggle", vcConfirmR[0], vcConfirmR[1] + dy, vcConfirmR[2], vcConfirmR[3] + dy));
                hits.add(new Hit("__vc:debug", vcDebugR[0], vcDebugR[1] + dy, vcDebugR[2], vcDebugR[3] + dy));
                hits.add(new Hit("__vc:reload", vcReloadR[0], vcReloadR[1] + dy, vcReloadR[2], vcReloadR[3] + dy));
                if (vcConfirmPending != null) {
                    hits.add(new Hit("__vc:confirm_yes", vcConfirmYesR[0], vcConfirmYesR[1] + dy, vcConfirmYesR[2], vcConfirmYesR[3] + dy));
                    hits.add(new Hit("__vc:confirm_no", vcConfirmNoR[0], vcConfirmNoR[1] + dy, vcConfirmNoR[2], vcConfirmNoR[3] + dy));
                }
                if (vcDebug) {
                    hits.add(new Hit("__vc:text", vcTextR[0], vcTextR[1] + dy, vcTextR[2], vcTextR[3] + dy));
                    hits.add(new Hit("__vc:send", vcSendR[0], vcSendR[1] + dy, vcSendR[2], vcSendR[3] + dy));
                }
            } else if (settingsTab == 4) {
                float dy = -settingsScroll;
                hits.add(new Hit("__vc:r:source:local", rsLocalR[0], rsLocalR[1] + dy, rsLocalR[2], rsLocalR[3] + dy));
                hits.add(new Hit("__vc:r:source:bridge", rsBridgeR[0], rsBridgeR[1] + dy, rsBridgeR[2], rsBridgeR[3] + dy));
                hits.add(new Hit("__vc:r:check", rsCheckR[0], rsCheckR[1] + dy, rsCheckR[2], rsCheckR[3] + dy));
                hits.add(new Hit("__vc:r:install", rsInstallR[0], rsInstallR[1] + dy, rsInstallR[2], rsInstallR[3] + dy));
                hits.add(new Hit("__vc:model:zh14m", vcModel14R[0], vcModel14R[1] + dy, vcModel14R[2], vcModel14R[3] + dy));
                hits.add(new Hit("__vc:model:smallctc", vcModelCtcR[0], vcModelCtcR[1] + dy, vcModelCtcR[2], vcModelCtcR[3] + dy));
                hits.add(new Hit("__vc:pinyin", vcPinyinR[0], vcPinyinR[1] + dy, vcPinyinR[2], vcPinyinR[3] + dy));
                hits.add(new Hit("__vc:r:hottoggle", rsHotToggleR[0], rsHotToggleR[1] + dy, rsHotToggleR[2], rsHotToggleR[3] + dy));
                hits.add(new Hit("__vc:r:hottxt", rsHotTextR[0], rsHotTextR[1] + dy, rsHotTextR[2], rsHotTextR[3] + dy));
                hits.add(new Hit("__vc:r:hotsave", rsHotSaveR[0], rsHotSaveR[1] + dy, rsHotSaveR[2], rsHotSaveR[3] + dy));
                hits.add(new Hit("__vc:r:hotreset", rsHotResetR[0], rsHotResetR[1] + dy, rsHotResetR[2], rsHotResetR[3] + dy));
                int mc = Math.min(4, asstModels == null ? 0 : asstModels.length);
                for (int i = 0; i < mc; i++) {
                    float[] q = rsPcModelR[i];
                    hits.add(new Hit("__vc:r:pcmodel:" + asstModels[i], q[0], q[1] + dy, q[2], q[3] + dy));
                }
                hits.add(new Hit("__vc:r:dl:small", rsDlSmallR[0], rsDlSmallR[1] + dy, rsDlSmallR[2], rsDlSmallR[3] + dy));
                String[] llmModes = {"off", "correct", "assistant"};
                for (int i = 0; i < 3; i++) hits.add(new Hit("__vc:r:llmmode:" + llmModes[i], rsLlmModeR[i][0], rsLlmModeR[i][1] + dy, rsLlmModeR[i][2], rsLlmModeR[i][3] + dy));
                hits.add(new Hit("__vc:r:llmurl", rsLlmUrlR[0], rsLlmUrlR[1] + dy, rsLlmUrlR[2], rsLlmUrlR[3] + dy));
                hits.add(new Hit("__vc:r:llmmodel", rsLlmModelR[0], rsLlmModelR[1] + dy, rsLlmModelR[2], rsLlmModelR[3] + dy));
                hits.add(new Hit("__vc:r:llmkey", rsLlmKeyR[0], rsLlmKeyR[1] + dy, rsLlmKeyR[2], rsLlmKeyR[3] + dy));
                hits.add(new Hit("__vc:r:llmsave", rsLlmSaveR[0], rsLlmSaveR[1] + dy, rsLlmSaveR[2], rsLlmSaveR[3] + dy));
                hits.add(new Hit("__vc:r:llmtest", rsLlmTestR[0], rsLlmTestR[1] + dy, rsLlmTestR[2], rsLlmTestR[3] + dy));
                hits.add(new Hit("__vc:r:llmclear", rsLlmClearR[0], rsLlmClearR[1] + dy, rsLlmClearR[2], rsLlmClearR[3] + dy));
                hits.add(new Hit("__vc:wake", vcWakeR[0], vcWakeR[1] + dy, vcWakeR[2], vcWakeR[3] + dy));
                for (int i = 0; i < 4; i++) hits.add(new Hit("__vc:wpreset:" + i, vcWakePresetR[i][0], vcWakePresetR[i][1] + dy, vcWakePresetR[i][2], vcWakePresetR[i][3] + dy));
                for (int i = 0; i < 3; i++) hits.add(new Hit("__vc:wsens:" + i, vcWakeSensR[i][0], vcWakeSensR[i][1] + dy, vcWakeSensR[i][2], vcWakeSensR[i][3] + dy));
                hits.add(new Hit("__vc:wtext", vcWakeTextR[0], vcWakeTextR[1] + dy, vcWakeTextR[2], vcWakeTextR[3] + dy));
                hits.add(new Hit("__vc:wsave", vcWakeSaveR[0], vcWakeSaveR[1] + dy, vcWakeSaveR[2], vcWakeSaveR[3] + dy));
                for (int i = 0; i < 3; i++) hits.add(new Hit("__vc:r:vpmode:" + i, rsVpModeR[i][0], rsVpModeR[i][1] + dy, rsVpModeR[i][2], rsVpModeR[i][3] + dy));
                for (int i = 0; i < 2; i++) hits.add(new Hit("__vc:r:vploc:" + i, rsVpLocR[i][0], rsVpLocR[i][1] + dy, rsVpLocR[i][2], rsVpLocR[i][3] + dy));
                for (int i = 0; i < 3; i++) hits.add(new Hit("__vc:r:vpthr:" + i, rsVpThrR[i][0], rsVpThrR[i][1] + dy, rsVpThrR[i][2], rsVpThrR[i][3] + dy));
                hits.add(new Hit("__vc:r:vpenroll", rsVpEnrollR[0], rsVpEnrollR[1] + dy, rsVpEnrollR[2], rsVpEnrollR[3] + dy));
                hits.add(new Hit("__vc:r:vpdel", rsVpDelR[0], rsVpDelR[1] + dy, rsVpDelR[2], rsVpDelR[3] + dy));
                hits.add(new Hit("__vc:r:vp:hold", rsVpHoldR[0], rsVpHoldR[1] + dy, rsVpHoldR[2], rsVpHoldR[3] + dy));
            } else {
                float dy = -settingsScroll;
                hits.add(new Hit(K_CHECK_UPDATE, setUpdateR[0], setUpdateR[1] + dy, setUpdateR[2], setUpdateR[3] + dy));
                hits.add(new Hit("__setsupport", setSupportR[0], setSupportR[1] + dy, setSupportR[2], setSupportR[3] + dy));
                hits.add(new Hit("__setkofi", setKofiR[0], setKofiR[1] + dy, setKofiR[2], setKofiR[3] + dy));
            }
            if (settingsTab != 4) hits.add(new Hit("__setfeedback", setFeedbackR[0], setFeedbackR[1], setFeedbackR[2], setFeedbackR[3]));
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
        if (aiOpen) {
            for (int i = 0; i < 3; i++) {
                float[] r = aiFieldR[i];
                hits.add(new Hit("aifield:" + new String[]{"ai_key", "ai_base", "ai_model"}[i], r[0], r[1], r[2], r[3]));
            }
            hits.add(new Hit("ai:clear", aiClearR[0], aiClearR[1], aiClearR[2], aiClearR[3]));
            hits.add(new Hit("ai:cancel", aiCancelR[0], aiCancelR[1], aiCancelR[2], aiCancelR[3]));
            hits.add(new Hit("ai:save", aiSaveR[0], aiSaveR[1], aiSaveR[2], aiSaveR[3]));
            hits.add(new Hit("ai:save_test", aiSaveTestR[0], aiSaveTestR[1], aiSaveTestR[2], aiSaveTestR[3]));
            return;
        }
        if (custOpen) return;      // the customiser handles its own touches (see onCustTouch)

        hits.add(new Hit(K_SETTINGS, statusR[0], statusR[1], statusR[2], statusR[3]));
        hits.add(new Hit("__setopen", langR[0], langR[1], langR[2], langR[3]));
        hits.add(new Hit("__squadopen", squadBtnR[0], squadBtnR[1], squadBtnR[2], squadBtnR[3]));
        hits.add(new Hit(K_LINK, teleR[0], teleR[1], teleR[2], teleR[3]));
        // StarBoxVM: 星动栏 is a pure display — no tap / long-press hit box

        int mode = shownMode;
        if (mode == MODE_WAIT) {
            // 等待中与断线页均提供 预览模式 入口
            if (!preview) {
                hits.add(new Hit(K_PREVIEW, previewBtnR[0], previewBtnR[1], previewBtnR[2], previewBtnR[3]));
            }
            // 17.0.0 final: the WAITING / DISCONNECTED centre radar is also a voice-ring trigger,
            // identical to 玩家模式 / 载具模式 — register the centre circle + open ring sector hits.
            appendRingHits();
            if (ringOpen) {
                RingModel rm = ringModel();
                if (rm.items.isEmpty()) closeRing(false);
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
            if (ringOpen) {
                RingModel rm = ringModel();
                appendRingHits();
                if (rm.items.isEmpty()) closeRing(false);
            } else {
                appendRingHits();
            }
            return;
        }

        for (Btn b : sideL.get(page)) if (!b.empty) hits.add(new Hit(b.id, b.r[0], b.r[1], b.r[2], b.r[3]));
        for (Btn b : sideR.get(page)) if (!b.empty) hits.add(new Hit(b.id, b.r[0], b.r[1], b.r[2], b.r[3]));
        hits.add(new Hit(K_MODE, modeR[0], modeR[1], modeR[2], modeR[3]));
        // the start button is drawn whenever main power is off, even before a power block arrives:
        // it must stay tappable in that state too
        if (bottomShowsStart(snap)) {
            hits.add(new Hit(K_START, speedoR[0], speedoR[1], speedoR[2], speedoR[3]));
        }
        hits.add(new Hit(atc.id, atcR[0], atcR[1], atcR[2], atcR[3]));
        if (turretOpen) {
            for (int i = 0; i < turretCount(); i++) {
                hits.add(new Hit(turret[i].id, turretR[i][0], turretR[i][1], turretR[i][2], turretR[i][3]));
            }
        }
        appendRingHits();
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

    /** 17.0.0 final: 非驾驶状态 covers the player screen, the waiting / disconnected pages and every
     *  settings overlay. The colour dropped on the right tile in 配色 sets this theme; a plain tap
     *  on a colour tile only changes the driving (vehicle-mode) theme. */
    private boolean nonDriveContext() {
        if (settingsOpen) return true;
        if (preview) return previewMode == MODE_PLAYER;
        if (shownMode == MODE_PLAYER) return true;
        if (shownMode == MODE_WAIT) {
            if (snap != null && snap.hasVehicle && boardActive(now())) return false;   // 登机动画 keeps the ship colours
            return true;
        }
        return false;
    }

    private void applyTheme(String maker, String cls, boolean player) {
        // manual choice wins over the lookups; otherwise follow the vehicle (or the non-driving palette).
        boolean nd = nonDriveContext() || (preview && previewMode == MODE_PLAYER);
        String key;
        if (nd) {
            key = (playerThemeKey != null && !playerThemeKey.isEmpty() && Theme.has(playerThemeKey)) ? playerThemeKey : "PLAYER";
        } else {
            key = !followGameTheme ? themeChoice : Theme.detect(maker, cls);
        }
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
        paletteSweepAt = palStart + 480L;      // StarBoxVM: one light band wipes across once the new palette lands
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
        // 启动动画从真正画出第一帧开始计时：冷启动慢（首次扫描大 APK、低端机）时也不会还没显示就播完了
        if (!introArmed && getWidth() > 0 && getHeight() > 0) {
            introArmed = true;
            if (introOverride == null) introStart = System.currentTimeMillis();
        }
        tickBoardClock(t);                   // 2.5 s boarding clock: 100% hand-over happens on time
        tickStarLanding(t);                  // landing card returns to default 3 s after touchdown
        tickThemeLongPress(t);               // 配色页长按色块计时（由逐帧动画驱动）
        tickVoiceConfirm(t);                 // 语音指令二次确认超时计时
        // StarBoxVM: every new press starts its ripple on this very frame — the ripple is decoration only
        if (pressedKey != null && !pressedKey.equals(lastPressedKey)) pressAt = t;
        lastPressedKey = pressedKey;
        long intro = introElapsed();
        Snapshot s = snap;
        if (preview && s == null) s = emptySnap;
        settleMode(mode(s), false);          // a mode change only lands once it has proved stable
        int mode = shownMode;
        // keep the palette in step with the scene that is actually on screen (player / waiting /
        // disconnected / settings → 非驾驶状态 theme, ship & ground → driving theme)
        applyTheme(s == null ? null : s.shipMaker, s == null ? null : s.shipClass, mode == MODE_PLAYER);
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
        drawBackdrop(canvas, t);

        // overall alert (ship collision/shield/hull; on-foot health/recovery): only starts once the
        // entry animation has fully revealed the cockpit, and fades in/out quickly (170 ms)
        if (preview) {
            lastPHealthFrac = -1f; playerRecoverUntil = 0L;
            lastShieldFrac = -1f; shieldRecoverUntil = 0L;
        } else if (mode == MODE_PLAYER) {
            trackPlayerRecovery(s, t);
        } else {
            lastPHealthFrac = -1f; playerRecoverUntil = 0L;
            trackShieldRecovery(s, t);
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
                    if (mode == MODE_SHIP) drawShipTitle(canvas, s, t);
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
                drawStarBar(canvas, t);
                drawPreviewTip(canvas);
                if (l) canvas.restore();
            }
        } else {
            // steady state — page / mode switches cross-fade over an untouched background:
            // the outgoing scene fades out while the incoming one fades in (never through black).
            // StarBoxVM: eases are smootherstep, page turns also slide a short distance in the turn
            // direction (28 dp, 190 ms) and mode switches get a soft scale pop — short enough that a
            // quick double-tap never feels held back.
            float fade = clamp01((t - transAt) / (float) XFADE_MS);
            float ke = Fx.smooth(fade);
            boolean xf = hasPrev && fade < 0.999f;
            if (xf && prevMode != mode) {
                float cx = W / 2f, cy = DH / 2f;
                float so = 1f + 0.035f * ke;
                canvas.save(); canvas.translate(cx, cy); canvas.scale(so, so); canvas.translate(-cx, -cy);
                drawFullScene(canvas, s, t, prevMode, prevPage, prevPpage, prevTurret, prevPL, prevPR, prevEmotes, 1f - ke);
                canvas.restore();
                float si = 0.965f + 0.035f * ke;
                canvas.save(); canvas.translate(cx, cy); canvas.scale(si, si); canvas.translate(-cx, -cy);
                drawFullScene(canvas, s, t, mode, page, ppage, turretOpen, panelL, panelR, emoteBtns, ke);
                canvas.restore();
            } else {
                if (xf) {
                    // old page slides out against the turn direction, new one slides in from ahead
                    float slide = 30f;
                    canvas.save();
                    canvas.translate(-pageDir * slide * ke, 0f);
                    boolean l = layer(canvas, 1f - ke);
                    drawPagePart(canvas, s, t, prevMode, prevPage, prevPpage, prevTurret, prevPL, prevPR, prevEmotes);
                    if (l) canvas.restore();
                    canvas.restore();
                    canvas.save();
                    canvas.translate(pageDir * slide * (1f - ke), 0f);
                    boolean l2 = layer(canvas, ke);
                    drawPagePart(canvas, s, t, mode, page, ppage, turretOpen, panelL, panelR, emoteBtns);
                    if (l2) canvas.restore();
                    canvas.restore();
                } else {
                    drawPagePart(canvas, s, t, mode, page, ppage, turretOpen, panelL, panelR, emoteBtns);
                }
                drawChrome(canvas, s, t, mode, page, ppage);
            }
            drawStarBar(canvas, t);
            drawPreviewTip(canvas);
        }
        // StarBoxVM: one-shot light band when the ship / theme changes palette (drawn under the UI layers)
        drawThemeSweep(canvas, t);
        if (intro >= SPLASH_MS + REVEAL_MS) drawRingMenu(canvas, t);
        else closeRing(false);
        // v5：点击光点 → 光点旁显示成员 ID（3 秒，位于环形菜单之上、各覆盖层之下）
        if (!overlay && !langOpen && !themeOpen && !settingsOpen && !custOpen && !squadOpen && !aiOpen) drawOrbitDotLabel(canvas, t);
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
        // 17.0.6Beta adjust: 中心圈长按语音气泡（在环形菜单之上、各覆盖层之下）
        if (!overlay && !langOpen && !themeOpen && !settingsOpen && !custOpen && !squadOpen && !aiOpen) drawVoiceBubble(canvas, t);
        if (!overlay && !langOpen && !themeOpen && !settingsOpen && !custOpen && !squadOpen && !aiOpen && !updateOpen) drawWakeCapsule(canvas, t);

        // StarBoxVM: notification settings page removed with the notification centre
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
        if (settingsOpen) {
            float a = clamp01((t - settingsAt) / (float) XFADE_MS);
            boolean l = layer(canvas, a);
            drawSettingsPanel(canvas, t);
            if (l) canvas.restore();
        }
        if (squadOpen) {
            float a = clamp01((t - squadAt) / (float) XFADE_MS);
            boolean l = layer(canvas, a);
            drawSquadPanel(canvas, t);
            if (l) canvas.restore();
        }
        if (aiOpen) {
            float a = clamp01((t - aiAt) / (float) XFADE_MS);
            boolean l = layer(canvas, a);
            drawAiModal(canvas, t);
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
        // StarBoxVM: boarding title card sits above the whole cockpit; any tap skips it
        if (boardAt > 0L) drawBoarding(canvas, t);
        // essential notices / failures stay on the very top layer
        drawStarFail(canvas, t, notifR[0], notifR[3], notifR[2]);
        canvas.restore();
        postInvalidateOnAnimation();
    }

    // ---- scene composition -------------------------------------------------
    private void drawEmblemFor(Canvas c, Snapshot s, long t, int md) {
        // 17.0.0 final: 等待中 / 连接断开 share the same animated circular radar as the cockpit modes;
        // behind it a giant WAITING / DISCONNECTED marquee fills the band from just below the
        // star bar to the bottom edge and drifts slowly from left to right.
        if (md == MODE_WAIT) {
            boolean live = s != null && "live".equals(s.bridgeStatus);
            drawGiantMarquee(c, live ? "WAITING" : "DISCONNECTED", t, live ? C.MINT : C.RED);
        }
        drawEmblem(c, logoCx, logoCy, logoSize, t, 1f, s, md, false);
    }

    /** Shared slow breathing for the giant background words (8.4 s cycle, dark, no glow). */
    private static final long GIANT_BREATH_MS = 8400L;

    /**
     * Giant background marquee used by WAITING, DISCONNECTED and the boarding card: the visible
     * glyph bounds fill the band [below star bar, bottom edge], repeated with a generous gap and
     * scrolling slowly left→right. Colour stays dark (alpha 10..26) and breathes slowly in unison.
     */
    private void drawGiantMarquee(Canvas c, String word, long t, int rgb) {
        if (word == null || word.isEmpty()) return;
        float bandTop = notifR[3] + 8f;
        float bandBottom = DH - 8f;
        float bandH = Math.max(48f, bandBottom - bandTop);
        // Measure the exact uppercase glyph box of the condensed bold face so the visible letters —
        // not just the em box — sit flush under the star bar and at the bottom edge.
        Paint p = tp;
        p.reset(); p.setAntiAlias(true); p.setTypeface(condBold); p.setTextSize(100f);
        Rect rb = new Rect();
        p.getTextBounds(word, 0, word.length(), rb);
        float gh = Math.max(1f, rb.bottom - rb.top);
        // 17.0.0 acceptance: the giant word was 20% too large — keep 80% of the band height and
        // centre the glyph box vertically inside the band (still spanning star-bar-bottom → bottom).
        float glyphH = bandH * 0.80f;
        float factor = glyphH / gh;
        float size = 100f * factor;
        // 17.0.0 r6: the marquee axis is always the centre-circle dot (logoCy / W/2), whatever the
        // viewport size or aspect ratio, on waiting, disconnected and every boarding backdrop.
        float centerY = logoCy;
        float baselineY = centerY - (rb.top + rb.bottom) * 0.5f * factor;
        float tw = measureRaw(word, size, true, true);
        if (tw <= 1f) return;
        float gap = size * 0.62f, unit = tw + gap;
        float speed = W * 0.020f;                         // slightly quicker ticker: 20% of width/s
        // Double precision on the absolute epoch timestamp: float(t * speed) froze the marquee
        // (float only has ~7 digits, t is ~1.7e12 ms). Modulate the phase in double before casting.
        double offD = ((double) t * (double) speed / 1000.0) % (double) unit;
        if (offD < 0.0) offD += (double) unit;
        float off = (float) offD;
        float breath = Fx.wave(t, GIANT_BREATH_MS, 0f);   // unified slow breathing
        int alpha = 10 + (int) (16f * breath);           // stays dark, same range on every page
        int color = C.al(rgb, alpha);
        for (float x0 = W * 0.5f - tw * 0.5f - unit + off; x0 < W + tw; x0 += unit) {
            textC(c, word, x0, baselineY, size, color, Paint.Align.LEFT, true);
        }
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
        if (md == MODE_SHIP) drawShipTitle(c, s, t);      // never slides on page turns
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
    /**
     * Theme-change wipe (StarBoxVM): a single soft diagonal light band crosses the screen once in
     * ~620 ms right after a new manufacturer palette finishes fading in. Purely decorative — the
     * palette itself still cross-fades over 700 ms as before, so nothing is delayed by this.
     */
    private void drawThemeSweep(Canvas c, long t) {
        if (paletteSweepAt <= 0L) return;
        float p = (t - paletteSweepAt) / 620f;
        if (p <= 0f || p >= 1f) { if (p >= 1f) paletteSweepAt = 0L; return; }
        float e = Fx.smooth(p);
        float cx = Fx.mix(-W * 0.15f, W * 1.15f, e);
        float band = W * 0.085f, skew = DH * 0.42f;
        int a = (int) (30 * Math.sin(Math.PI * p));
        if (a <= 1) return;
        for (int k = -2; k <= 2; k++) {
            float off = k * band * 0.62f;
            float fall = 1f - Math.abs(k) / 3f;
            Path q = path; q.reset();
            q.moveTo(cx + off + skew, 0f); q.lineTo(cx + off + skew + band, 0f);
            q.lineTo(cx + off + band, DH); q.lineTo(cx + off, DH); q.close();
            fp.reset(); fp.setAntiAlias(true); fp.setStyle(Paint.Style.FILL);
            fp.setColor(C.al(C.mix(C.MINT, C.CREAM, 0.55f), (int) (a * fall)));
            c.drawPath(q, fp);
        }
    }

    private void drawBackdrop(Canvas c, long t) {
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

        // ---- StarBoxVM ambient motion (slow, low-contrast, behind every control) ----
        // 1) a radar horizon line drifting top → bottom with a fading wake
        float scanY = (float) ((t % 8400L) / 8400.0) * DH;
        for (int k = 0; k < 5; k++) {
            float yy = scanY - k * 4f;
            if (yy < 0f || yy > DH) continue;
            int a = (k == 0 ? 30 : 22 - k * 5);
            line(c, W * 0.13f, yy, W * 0.87f, yy, C.al(C.MINT, a), 1.4f);
        }
        dot(c, W * 0.5f, scanY, 2.2f, C.al(C.MINT, 60));
        // 2) data pulses climbing the two side ornaments
        for (int sd = -1; sd <= 1; sd += 2) {
            float ax = sd < 0 ? x0 : W - x0;
            float ph = (float) ((t % 4200L) / 4200.0);
            float yy = Fx.mix(yb, yt, ph);
            rr(c, ax - 2.5f, yy - 20f, ax + 2.5f, yy + 20f, 2.5f, C.al(C.MINT, 70));
            float yy2 = Fx.mix(yb, yt, (ph + 0.5f) % 1f);
            rr(c, ax - 2f, yy2 - 9f, ax + 2f, yy2 + 9f, 2f, C.al(C.MINT, 38));
        }
        // 3) corner tick glints breathing out of phase
        float g1 = Fx.wave(t, 3400f, 0f), g2 = Fx.wave(t, 3400f, 0.5f);
        line(c, x1 + 6f, yt, x1 + 40f, yt, C.al(C.MINT, (int) (30 + 80 * g1)), 1.8f);
        line(c, W - x1 - 6f, yb, W - x1 - 40f, yb, C.al(C.MINT, (int) (30 + 80 * g2)), 1.8f);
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

    private void trackShieldRecovery(Snapshot s, long t) {
        if (s == null || !s.hasShield) { lastShieldFrac = -1f; shieldRecoverUntil = 0L; return; }
        float cur = clamp01(s.shieldLevel);
        if (s.shieldFaces != null && s.shieldFaces.length > 0) {
            float sum = 0f;
            for (float v : s.shieldFaces) sum += clamp01(v);
            cur = clamp01(sum / s.shieldFaces.length);
        }
        if (lastShieldFrac >= 0f && cur > lastShieldFrac + 0.0005f) shieldRecoverUntil = t + SHIELD_RECOVER_HOLD_MS;
        else if (lastShieldFrac >= 0f && cur < lastShieldFrac - 0.002f) shieldRecoverUntil = 0L;
        lastShieldFrac = cur;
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
            // 护盾正在恢复时不再持续低盾/破盾告警
            if (s.hasShield && now() >= shieldRecoverUntil) {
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
        // StarBoxVM: player mode — the halo also beats with the R-wave of the on-screen ECG
        float hbPulse = 0f;
        if (mode == MODE_PLAYER && !splash && s != null && s.hasHeart && s.pHeart > 0f && !heartStopped(s)) {
            float ph = Fx.frac((t % 600000L) / 60000.0 * s.pHeart);
            hbPulse = Fx.bump(ph, 0.335f, 0.055f);
        }
        if (haloShader == null || Math.abs(haloShaderSize - size) > 0.5f
                || Math.abs(haloShaderX - cx) > 0.5f || Math.abs(haloShaderY - cy) > 0.5f) {
            haloShaderSize = size; haloShaderX = cx; haloShaderY = cy;
            haloShader = new RadialGradient(cx, cy, size * 0.62f,
                    new int[]{C.al(C.MINT, 62), C.al(C.MINT, 20), C.al(C.MINT, 0)},
                    new float[]{0f, 0.6f, 1f}, Shader.TileMode.CLAMP);
        }
        hp.reset(); hp.setAntiAlias(true); hp.setShader(haloShader);
        hp.setAlpha((int) ((120 + 95 * beat + 70 * hbPulse) * gain));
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

        // ---- StarBoxVM emblem motion ----
        // comet head riding the tip of the radar sweep, with a bright short trail
        int ca = (int) (190 * gain);
        dot(c, cx + (float) Math.cos(la) * outer, cy + (float) Math.sin(la) * outer, 2.6f, C.al(C.lighten(C.SKY, 0.45f), ca));
        arc(c, cx, cy, size * 0.33f, sweep - 16f, 16f, C.al(C.lighten(C.MINT, 0.4f), (int) (170 * gain)), 2.6f);
        arc(c, cx, cy, size * 0.33f, sweep - 36f, 20f, C.al(C.MINT, (int) (80 * gain)), 2f);
        // counter-rotating broken ring just inside the ticks (MERIDIAN-style orbit feel)
        float orbit = -(float) ((t / 16000.0) % 1.0) * 360f;
        for (int i = 0; i < 12; i++) {
            int al = (i % 3 == 0) ? 92 : 40;
            arc(c, cx, cy, size * 0.452f, orbit + i * 30f, i % 3 == 0 ? 10f : 5f, C.al(C.MINT, (int) (al * gain)), 1.8f);
        }
        // heartbeat: the halo swells on every R-wave of the ECG (player mode only)
        if (mode == MODE_PLAYER && s != null && s.hasHeart && s.pHeart > 0f && !heartStopped(s)) {
            float ph = Fx.frac((t % 600000L) / 60000.0 * s.pHeart);
            float hb = Fx.bump(ph, 0.335f, 0.055f);
            if (hb > 0.02f) {
                ring(c, cx, cy, outer + 6f + 7f * hb, C.al(C.PINK, (int) (120 * hb * gain)), 2.2f);
            }
        }
        // impact shockwave: hull drop (ship) / life drop (on foot) / strongest recent shield hit
        long hitAt = Math.max(hullHitAt, lifeHitAt);
        for (int i = 0; i < faceRippleAt.length; i++) hitAt = Math.max(hitAt, faceRippleAt[i]);
        float hp = Fx.burst(t, hitAt, 560);
        if (hp < 1f) {
            float R = size * (0.34f + 0.32f * Fx.outCubic(hp));
            int aa = (int) (210 * (1f - hp) * (1f - hp) * gain);
            if (aa > 2) {
                ring(c, cx, cy, R, C.al(C.RED, aa), 3f);
                ring(c, cx, cy, R * 0.93f, C.al(C.RED, aa / 4), 8f);
            }
        }

        ring(c, cx, cy, size * 0.325f, C.al(C.MINT, (int) (235 * gain)), 2f);
        ring(c, cx, cy, size * 0.298f, C.al(C.MINT, (int) (105 * gain)), 1f);
        // 17.0.6Beta v4：加入小队后，等待页 / 玩家模式 / 载具模式内环与蓝圈之间无缝显示动态小光点；切场景时旧点飞出淡出、新点渐显
        if (!splash) drawSquadOrbitDots(c, cx, cy, size, t, mode);

        if (splash) {
            // entry animation: the manufacturer's English name, wrapped and shrunk so the whole
            // name is always visible (never truncated, no Chinese sub-label)
            drawBrandName(c, Theme.brandEn(), cx, cy, size, C.CREAM);
        } else if (mode == MODE_SHIP && s != null) {
            drawHull(c, cx, cy, size, t, s);
        } else if (mode == MODE_PLAYER) {
            drawPlayerHull(c, cx, cy, size, t, s);
        } else if (mode == MODE_WAIT) {
            boolean liveW = s != null && "live".equals(s.bridgeStatus);
            String head = liveW ? "等待中" : "连接断开";
            float hfs = fitSize(head, size * 0.128f, size * 0.075f, true, true, size * 0.66f - 12f);
            textCShrink(c, head, cx, cy + size * 0.035f, hfs, hfs * 0.80f,
                    C.al(liveW ? C.CREAM : C.RED, 242), Paint.Align.CENTER, true, size * 0.64f);
            textM(c, liveW ? "WAITING" : "DISCONNECTED", cx, cy + size * 0.155f, Math.min(17f, size * 0.052f),
                    C.al(liveW ? C.MINT : C.RED, 225), Paint.Align.CENTER, true);
        } else {
            textC(c, Lang.t("等待中") + dots(t), cx, cy + size * 0.045f, size * 0.115f, C.al(C.CREAM, 240), Paint.Align.CENTER, true);
            textM(c, "WAITING", cx, cy + size * 0.135f, size * 0.046f, C.al(C.DIM, 230), Paint.Align.CENTER, true);
        }
    }

    /** 小光点配色（与 Web squadMemberTone 一致）：阵亡红、量子中断/异常黄、受击闪光色、回血绿、正常绿。 */
    private int squadDotTone(SquadState.Member m, long n) {
        if (m == null) return C.DIM2;
        String disp = SquadState.dispState(m);
        boolean dead = m.online && (m.dead || "dead".equals(disp) || (m.vitals != null && m.vitals.has && m.vitals.health <= 0f));
        if (dead) return C.lighten(C.RED, 0.12f);
        if ("dead".equals(disp) && m.online) return C.lighten(C.RED, 0.12f);
        if (sqInterruptActive(m.id, n) || (m.online && !SquadState.abnormalChips(m).isEmpty())) return C.YELLOW;
        float[] tr = sqTrack.get(m.id == null ? "" : m.id);
        if (tr != null) {
            long fdt = n - (long) tr[4];
            if (tr[3] != 0f && tr[4] > 0 && fdt >= 0 && fdt < 680) return (int) tr[3];
            if (tr[5] > n && tr[5] - n <= 900) return C.LIME;
        }
        // v4：正常状态纯白（与 Web squadMemberTone 一致）；离线/陈旧不再变暗色，保持白色但低透明度由 alpha 区分（此处仍返回白）
        if ("ok".equals(disp) || "offline".equals(disp) || "stale".equals(disp)) return 0xFFFFFFFF;
        return squadDispColor(disp);
    }

    /**
     * 中心圈小队光点（Android 版，与 Web drawSquadOrbitDots 同算法）：
     * 每名成员一个（显示上限 16，成员/小队本身不设上限），置于内环边界(0.325*size)与护盾/生命蓝圈之间的环形带中线；
     * 均匀环绕 + 缓慢公转 + 悬浮微动 + 柔光晕；进入界面渐显放大，离开界面/切换场景向随机方向飞出并淡出。
     * 注意：t 为开机毫秒（~1e12），用 float 做相位运算会因精度丢失而完全冻结（v3 移动端光点不动的根因），这里全部改用 double。
     */
    private void drawSquadOrbitDots(Canvas c, float cx, float cy, float size, long t, int mode) {
        long prev = sqOrbitLast;
        double dt = prev > 0L && t >= prev ? Math.max(0.001, Math.min(0.05, (t - prev) / 1000.0)) : 0.016;
        sqOrbitLast = t;
        long n = now();
        boolean joined = squadJoined() && squadUi.room != null && squadUi.room.members != null && !squadUi.room.members.isEmpty();
        int scene = joined ? mode : -1;
        if (scene != sqOrbitScene) {
            // 进入 / 离开 / 切换「等待页·玩家模式·载具模式」：旧光点全部飞出淡出（离场动画），新场景光点从 alpha 0 渐显（进场动画）
            for (SqDot d : sqOrbit.values()) spawnOrbitOut(d, cx, cy);
            sqOrbit.clear();
            sqOrbitScene = scene;
        }
        List<SquadState.Member> members = new ArrayList<>();
        if (joined) {
            for (SquadState.Member m : squadUi.room.members) {
                if (m == null) continue;
                members.add(m);
                if (members.size() >= SQ_ORBIT_MAX) break;
            }
        }
        int cnt = members.size();
        sqOrbitHits.clear();
        float rMid = size * 0.4125f + 9f;
        float dotR = Math.max(6.5f, Math.min(10.5f, size * 0.0175f));
        java.util.Set<String> want = new java.util.HashSet<>();
        for (int i = 0; i < cnt; i++) {
            SquadState.Member m = members.get(i);
            String id = m.id == null || m.id.isEmpty() ? ("i" + i) : m.id;
            want.add(id);
            SqDot d = sqOrbit.get(id);
            if (d == null) {
                int s0 = 7;
                for (int k = 0; k < id.length(); k++) s0 = (s0 * 31 + id.charAt(k)) & 0xffff;
                d = new SqDot();
                // v5：固定在槽位原地漂浮（不再绕圈公转）
                d.ang = (float) (i * (Math.PI * 2) / cnt);
                d.rad = size * 0.352f; d.alpha = 0f; d.sc = 0.35f; d.seed = (s0 % 628) / 100f; d.col = 0xFFFFFFFF;
                sqOrbit.put(id, d);
            }
            double wantAng = i * (Math.PI * 2) / cnt;
            double da = Math.atan2(Math.sin(wantAng - d.ang), Math.cos(wantAng - d.ang));
            d.ang += (float) (da * (1.0 - Math.exp(-dt * 3.2)));
            d.rad += (rMid - d.rad) * (float) (1.0 - Math.exp(-dt * 2.4));
            d.alpha = Math.min(1f, d.alpha + (float) dt / 0.75f);
            d.sc = Math.min(1f, d.sc + (float) dt / 0.75f);
        }
        java.util.Iterator<java.util.Map.Entry<String, SqDot>> it = sqOrbit.entrySet().iterator();
        while (it.hasNext()) {
            java.util.Map.Entry<String, SqDot> e = it.next();
            if (want.contains(e.getKey())) continue;
            spawnOrbitOut(e.getValue(), cx, cy);
            it.remove();
        }
        for (int i = sqOrbitOut.size() - 1; i >= 0; i--) {
            SqDot d = sqOrbitOut.get(i);
            d.fx += (float) (d.vx * dt); d.fy += (float) (d.vy * dt);
            d.alpha -= (float) dt / 0.46f;
            boolean off = d.fx < -40f || d.fx > W + 40f || d.fy < -40f || d.fy > DH + 40f;
            if (d.alpha <= 0f || off) sqOrbitOut.remove(i);
        }
        if (sqOrbit.isEmpty() && sqOrbitOut.isEmpty()) return;
        int sc = c.save();
        Paint gp = new Paint(Paint.ANTI_ALIAS_FLAG);
        for (SqDot d : sqOrbitOut) drawOrbitDot(c, gp, d.fx, d.fy, dotR * d.sc, Math.max(0f, d.alpha), d.col);
        double ts = t / 1000.0;
        for (int i = 0; i < cnt; i++) {
            SquadState.Member m = members.get(i);
            String id = m.id == null || m.id.isEmpty() ? ("i" + i) : m.id;
            SqDot d = sqOrbit.get(id);
            if (d == null) continue;
            d.col = squadDotTone(m, n);
            double wob = Math.sin(ts * 1.6 + d.seed * 3.1) * 0.026 + Math.cos(ts * 0.9 + d.seed * 1.7) * 0.016;
            float rad = d.rad + (float) Math.sin(ts * 1.3 + d.seed * 2.3) * size * 0.006f;
            float x = cx + (float) Math.cos(d.ang + wob) * rad, y = cy + (float) Math.sin(d.ang + wob) * rad;
            float dr = dotR * d.sc;
            if (d.alpha > 0.25f) sqOrbitHits.put(id, new float[]{x, y, dr});
            drawOrbitDot(c, gp, x, y, dr, d.alpha, d.col);
        }
        c.restoreToCount(sc);
    }

    private String orbitDotAt(float px, float py) {
        String best = null;
        float bestD = 1e9f;
        for (java.util.Map.Entry<String, float[]> e : sqOrbitHits.entrySet()) {
            float[] h = e.getValue();
            if (h == null) continue;
            float dx = px - h[0], dy = py - h[1];
            float rr = Math.max(h[2] * 2.6f, 34f);
            float dd = dx * dx + dy * dy;
            if (dd <= rr * rr && dd < bestD) { bestD = dd; best = e.getKey(); }
        }
        return best;
    }

    /** v5：点击光点 → 在光点旁显示对应成员 ID 3 秒（最后 300ms 淡出）。 */
    private void drawOrbitDotLabel(Canvas c, long t) {
        if (sqOrbitLabelId == null || sqOrbitLabelId.isEmpty()) return;
        long n = now();
        if (n >= sqOrbitLabelUntil) { sqOrbitLabelId = ""; return; }
        float fade = Math.min(1f, (sqOrbitLabelUntil - n) / 300f);
        // 若光点还在屏幕上，标签跟随光点
        float[] h = sqOrbitHits.get(sqOrbitLabelId);
        float x = h != null ? h[0] : sqOrbitLabelX, y = h != null ? h[1] : sqOrbitLabelY, r = h != null ? h[2] : sqOrbitLabelR;
        String s = "ID: " + sqOrbitLabelId;
        float fs = clamp(r * 1.75f, 14f, 22f);
        float tw = measureRaw(s, fs, true, false) + 26f, th = fs + 14f;
        boolean left = x >= W * 0.5f;
        float px = left ? x - r - 14f - tw : x + r + 14f;
        float py = y - th / 2f;
        px = clamp(px, 10f, W - tw - 10f);
        py = clamp(py, 10f, DH - th - 10f);
        int aa = (int) (fade * 255f);
        // 引导线
        line(c, left ? px + tw : px, y, left ? x - r - 2f : x + r + 2f, y, C.al(C.MINT, (int) (0.55f * aa)), 1.6f);
        bevel(c, px, py, px + tw, py + th, 9f, C.al(C.mix(C.PANEL2, C.BG, 0.35f), (int) (0.94f * aa)), C.al(C.MINT, (int) (0.85f * aa)), 1.6f);
        textC(c, s, px + tw / 2f, py + th * 0.5f + fs * 0.36f, fs, C.al(C.CREAM, aa), Paint.Align.CENTER, true);
    }

    private void spawnOrbitOut(SqDot d, float cx, float cy) {
        d.fx = cx + (float) Math.cos(d.ang) * d.rad; d.fy = cy + (float) Math.sin(d.ang) * d.rad;
        double a = Math.random() * Math.PI * 2, sp = 1250 + Math.random() * 900;
        d.vx = (float) (Math.cos(a) * sp); d.vy = (float) (Math.sin(a) * sp);
    }

    private void drawOrbitDot(Canvas c, Paint gp, float x, float y, float r, float a, int col) {
        float aCl = Math.min(1f, a);
        if (aCl <= 0.01f || r <= 0.3f) return;
        // v4：扁平纯色光点 + 柔光晕 —— 去掉高光圆点与球体明暗（不再是 3D 球状模拟阴影）
        float halo = r * 2.5f;
        gp.reset(); gp.setAntiAlias(true); gp.setStyle(Paint.Style.FILL);
        gp.setShader(new RadialGradient(x, y, halo,
                new int[]{C.al(col, (int) (0.40f * aCl * 255)), C.al(col, (int) (0.15f * aCl * 255)), C.al(col, 0)},
                new float[]{0f, 0.55f, 1f}, Shader.TileMode.CLAMP));
        c.drawCircle(x, y, halo, gp);
        gp.setShader(null);
        gp.setColor(C.al(col, (int) (0.98f * aCl * 255))); c.drawCircle(x, y, r, gp);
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

    /**
     * StarBoxVM odometer text (after MERIDIAN's roll()): when the rolled value changed, each changed
     * digit slides up out of its slot while the new one rises from below — least-significant digit
     * first, ~300 ms total, clipped per slot. Same-length values only; anything else swaps on the
     * spot so a readout is never unreadable for more than a blink.
     */
    private void textRollC(Canvas c, Fx.Roll roll, float x, float y, float size, int color, Paint.Align align) {
        String nx = roll.cur, pv = roll.prev;
        float p = roll.p(now());
        if (p >= 1f || pv == null || pv.isEmpty() || pv.length() != nx.length()) {
            textC(c, nx, x, y, size, color, align, true);
            return;
        }
        int n = nx.length();
        float total = measureRaw(nx, size, true, true);
        float sx = align == Paint.Align.CENTER ? x - total / 2f : (align == Paint.Align.RIGHT ? x - total : x);
        float shift = size * 1.05f;
        for (int i = 0; i < n; i++) {
            String a = nx.substring(i, i + 1), b = pv.substring(i, i + 1);
            float cw = measureRaw(a, size, true, true);
            if (!a.equals(b)) {
                float lag = (n - 1 - i) * 0.045f;
                float span = 0.84f + (n - 1 - i) * 0.04f - lag;
                float d = Fx.smooth(Fx.clamp01((p - lag) / span));
                if (d > 0f && d < 1f) {
                    c.save();
                    c.clipRect(sx - 3f, y - size * 1.04f, sx + cw + 4f, y + size * 0.26f);
                    textC(c, b, sx, y - shift * d, size, color, Paint.Align.LEFT, true);
                    textC(c, a, sx, y + shift * (1f - d), size, color, Paint.Align.LEFT, true);
                    c.restore();
                    sx += cw;
                    continue;
                }
            }
            textC(c, nx.substring(i, i + 1), sx, y, size, color, Paint.Align.LEFT, true);
            sx += cw;
        }
    }

    private void drawHull(Canvas c, float cx, float cy, float size, long t, Snapshot s) {
        boolean power = s.powerOn();
        boolean booting = bootStart > 0 && (t - bootStart) < BOOT_MS;
        if (booting) {
            float p = clamp01((t - bootStart) / (float) BOOT_MS);
            arc(c, cx, cy, size * 0.36f, -90f, 360f * p, C.al(C.HOT, 240), 7f);
            arc(c, cx, cy, size * 0.36f, -90f, 360f, C.al(C.LINE2, 90), 7f);
            textC(c, "启动中", cx, cy + size * 0.03f, size * 0.115f, C.CREAM, Paint.Align.CENTER, true);
            textM(c, String.format(Locale.US, "%d%%", (int) (p * 100f)), cx, cy + size * 0.13f, size * 0.055f,
                    C.al(C.HOT, 240), Paint.Align.CENTER, true);
            return;
        }
        if (!power && !isGroundVehicle(s)) {
            textC(c, "主电源关闭", cx, cy - size * 0.01f, size * 0.105f, C.al(C.CREAM, 235), Paint.Align.CENTER, true);
            textM(c, "POWER OFF", cx, cy + size * 0.085f, size * 0.048f, C.al(C.DIM, 235), Paint.Align.CENTER, true);
            textM(c, "按下下方「一键启动」", cx, cy + size * 0.165f, size * 0.042f, C.al(C.DIM2, 245), Paint.Align.CENTER, false);
            return;
        }

        float hull = s.hasHealth ? clamp01(s.health) : -1f;
        String hv = hull < 0f ? "—" : String.valueOf(Math.round(hull * 100f));
        // StarBoxVM: hull drop → impact shockwave on the emblem + number pop / red flash
        if (hull >= 0f) {
            if (lastHullF >= 0f && hull < lastHullF - 0.004f) hullHitAt = t;
            lastHullF = hull;
            if (hull > 0.995f && hullHitAt > 0L && t - hullHitAt > 1200L) hullHitAt = 0L;
        } else lastHullF = -1f;
        rollHull.update(hv, t);
        float hp = Fx.burst(t, hullHitAt, 460);
        float pop = hp < 1f ? (1f - Fx.outCubic(hp)) : 0f;
        float ts = size * 0.44f;
        float w = measure(hv, ts, true, true);
        float maxW = size * 0.54f;
        if (w > maxW) { ts *= maxW / w; w = maxW; }
        ts *= 1f + 0.07f * pop;
        int col = hull < 0f ? C.DIM : (hull < 0.3f ? C.RED : C.mix(C.CREAM, C.RED, 0.60f * pop));
        int glowC = C.al(hull < 0.3f || pop > 0.2f ? C.RED : C.MINT, 120 + (int) (95 * pop));
        float baseY = cy + ts * 0.34f;
        if (rollHull.rolling(t)) textRollC(c, rollHull, cx, baseY, ts, col, Paint.Align.CENTER);
        else textGlow(c, hv, cx, baseY, ts, col, glowC);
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
        // StarBoxVM: life drop → shockwave + number pop / red flash; every heart beat gives the
        // number a tiny swell and the life arc a bright leading edge
        if (has) {
            if (lastLifeF >= 0f && frac < lastLifeF - 0.004f) lifeHitAt = t;
            lastLifeF = frac;
        } else lastLifeF = -1f;
        rollLife.update(hv, t);
        float hp = Fx.burst(t, lifeHitAt, 500);
        float pop = hp < 1f ? (1f - Fx.outCubic(hp)) : 0f;
        float hb = 0f;
        if (has && s.hasHeart && s.pHeart > 0f && !heartStopped(s)) {
            float ph = Fx.frac((t % 600000L) / 60000.0 * s.pHeart);
            hb = Fx.bump(ph, 0.335f, 0.055f);
        }
        float ts = size * 0.44f;
        float w = measure(hv, ts, true, true);
        float maxW = size * 0.54f;
        if (w > maxW && w > 0f) { ts *= maxW / w; }
        ts *= 1f + 0.032f * hb + 0.07f * pop;
        int dcol = pop > 0.05f ? C.mix(col, C.RED, 0.65f * pop) : col;
        int dglow = C.al(aCol != 0 ? aCol : (pop > 0.2f ? C.RED : C.MINT), 120 + (int) (100 * pop + 45 * hb));
        float baseY = cy + ts * 0.34f;
        if (rollLife.rolling(t)) textRollC(c, rollLife, cx, baseY, ts, dcol, Paint.Align.CENTER);
        else textGlow(c, hv, cx, baseY, ts, dcol, dglow);
        if (s != null && s.hasOxygen && s.pOxygenMax > 0f) {
            float ox = clamp01(s.pOxygen / s.pOxygenMax);
            textM(c, Lang.f("血氧 {0}", pct(ox)), cx, cy + ts * 0.34f + size * 0.085f, size * 0.045f,
                    ox < 0.30f ? C.RED : C.al(C.SKY, 235), Paint.Align.CENTER, true);
        }
        // outer life arc: same single-ring language as the ship's bubble shield, coloured by alert
        // StarBoxVM: the fill eases to the new value (retargetable tween) and gets a soft comet head
        float r = size * 0.5f + 18f, sw = 16f;
        int ringCol = aCol != 0 ? aCol : C.SKY;
        heatTw.set(has ? frac : 0f, t, 260);
        float shown = Fx.clamp01(heatTw.sample(t));
        arc(c, cx, cy, r, 0f, 360f, C.al(C.LINE2, 95), sw);
        if (has && shown > 0.001f) {
            arc(c, cx, cy, r, -90f, 360f * shown, C.al(ringCol, 235), sw);
            if (shown > 0.02f) {
                // leading edge: short bright cap + halo, brightened by the heartbeat
                float end = -90f + 360f * shown;
                int capCol = C.lighten(ringCol, 0.55f + 0.25f * hb);
                arc(c, cx, cy, r, end - 4f, 4f, C.al(capCol, 245), sw + 1.5f);
                arc(c, cx, cy, r, end - 16f, 12f, C.al(C.lighten(ringCol, 0.4f), (int) (120 + 90 * hb)), sw * 0.45f);
            }
        }
        ring(c, cx, cy, r + 17f, C.al(ringCol, (int) (60 + 90 * hb + 70 * pop)), 1.2f + 0.9f * hb);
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
            int fi = Math.min(face, 3);
            float v = clamp01(s.shieldFace(face));
            float start, sweep;
            if (n == 2) { start = arcIdx == 0 ? -174f : 6f; sweep = 168f; }
            else { start = -90f + arcIdx * 90f - 41f; sweep = 82f; }

            // StarBoxVM: the arc glides to its new value; a quick drop fires a ripple that runs
            // outward from the hit face, and a soft highlight keeps sliding around live arcs
            float prevShown = shieldTw[fi].sample(t);
            if (shieldTw[fi].ready() && v < prevShown - 0.012f) faceRippleAt[fi] = t;
            shieldTw[fi].set(v, t, 280);
            float sv = Fx.clamp01(shieldTw[fi].sample(t));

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
            if (!down) {
                arc(c, cx, cy, r, start, sweep * sv, C.al(col, 235 * a), sw);
                if (sv > 0.01f) {
                    // comet head at the arc's leading edge
                    float end = start + sweep * sv;
                    arc(c, cx, cy, r, end - 3.5f, 3.5f, C.al(C.lighten(col, 0.6f), 245 * a), sw + 1.5f);
                    arc(c, cx, cy, r, end - 14f, 10f, C.al(C.lighten(col, 0.45f), 110 * a), sw * 0.45f);
                    // sliding sheen inside the filled span
                    if (sv > 0.2f && !dropping) {
                        float ph = (float) (((t / 2100.0) + arcIdx * 0.27) % 1.0);
                        float sh = start + sweep * sv * ph;
                        arc(c, cx, cy, r, sh - 9f, 18f, C.al(C.lighten(col, 0.7f), 95 * a), sw * 0.44f);
                    }
                }
            } else arc(c, cx, cy, r, start, sweep, C.al(C.RED, 120 * a), sw);

            // impact ripple: expanding stroke + inner flash, 640 ms, one-shot
            float rp = Fx.burst(t, faceRippleAt[fi], 640);
            if (rp < 1f) {
                float e = Fx.outCubic(rp);
                int ra = (int) (220 * (1f - rp) * (1f - rp));
                if (ra > 2) {
                    arc(c, cx, cy, r + 26f * e, start + 2f, sweep - 4f, C.al(C.lighten(col, 0.35f), ra), 3.2f);
                    arc(c, cx, cy, r - 4f + 10f * e, start + 4f, sweep - 8f, C.al(C.RED, ra / 3), 7f);
                }
            }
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
        // StarBoxVM: a glowing hot tail trails the fill head, and a quick sweep highlight runs over
        // the lit cells so the boot bar feels like energy filling up (not just a progress readout)
        float headX = bx + p * barW;
        for (int k = 1; k <= 5; k++) {
            float x1 = Math.max(bx, headX - k * 7f), x0 = Math.max(bx, headX - (k + 1) * 7f);
            if (x1 - x0 > 0.5f) rr(c, x0 + 0.8f, by + 1.5f, x1 - 0.8f, by + barH - 1.5f, 1.4f, C.al(C.CREAM, 150 - k * 26));
        }
        float swp = Fx.frac((double) t / 1800.0);
        float sx0 = bx + swp * barW;
        for (int k = 0; k < 6; k++) {
            float xx = sx0 + k * 3.5f;
            if (xx > bx && xx < Math.min(bx + barW, headX)) line(c, xx, by - 2f, xx, by + barH + 2f, C.al(C.CREAM, 90 - k * 14), 2f);
        }
        float pb = Fx.wave(t, 900f, 0f);
        ring(c, bx - 26f, by + barH / 2f, 7f + 5f * pb, C.al(C.MINT, (int) (110 + 100 * pb)), 2f);
        dot(c, bx - 26f, by + barH / 2f, 4f, C.MINT);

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

    // ---- StarBoxVM boarding title card (player climbs into a ship)
    // Full-screen card in the detected manufacturer's palette, MERIDIAN motion language: letterbox bars
    // slide in, a giant brand monogram drifts behind counter-rotating arcs, the English ship name rises
    // through a clip mask, a light band sweeps across the settled letters, then a glowing segmented
    // progress bar. Runs BOARD_MS (2.5 s) and any tap during it is swallowed — it can never be skipped.
    private void drawBoarding(Canvas c, long t) {
        if (boardAt <= 0L) return;
        long el = t - boardAt;
        if (el < 0L) return;
        float out;
        if (boardHold) out = 0f;
        else {
            long fe = t - boardDoneAt;
            if (fe < 0L || fe >= BOARD_FADE_MS) { boardAt = 0L; boardDoneAt = 0L; return; }
            out = Fx.smooth(clamp01(fe / (float) BOARD_FADE_MS));
        }
        String key = boardBrandKey == null ? "RSI" : boardBrandKey;
        // the giant letters behind the ship name always follow the piloted ship's manufacturer —
        // never the selected theme (switching themes must not change the monogram)
        String monoKey = Theme.detect(boardMaker, boardClass);
        int bBg = Theme.bgOf(key), bPanel = Theme.panelOf(key), bPanel2 = Theme.panel2Of(key),
                bLine2 = Theme.line2Of(key), bAcc = Theme.accentOf(key), bText = Theme.textOf(key),
                bDim = Theme.dimOf(key), bHot = Theme.hotOf(key);
        float in = Fx.smooth(clamp01(el / 180f));
        float ga = in * (1f - out);
        if (ga <= 0.003f) return;
        boolean lay = layer(c, ga);

        float cx = W / 2f, cy = DH * 0.46f;
        // 1) opaque themed backdrop + breathing radial glow in the brand accent
        rr(c, 0f, 0f, W, DH, 0f, C.al(bBg, 255));
        float br = Fx.wave(t, 2600f, 0f);
        try {
            RadialGradient rg = new RadialGradient(cx, cy, Math.max(W, DH) * 0.62f,
                    new int[]{C.al(bAcc, (int) (46 + 24 * br)), C.al(bPanel2, 30), C.al(bBg, 0)},
                    new float[]{0f, 0.46f, 1f}, Shader.TileMode.CLAMP);
            fp.reset(); fp.setAntiAlias(true); fp.setStyle(Paint.Style.FILL); fp.setShader(rg);
            c.drawRect(0f, 0f, W, DH, fp); fp.setShader(null);
        } catch (Throwable ignored) {}

        // 2) giant manufacturer monogram ghost — shares the WAITING page's full-band slow marquee,
// slow 8.4 s breathing and dark alpha (no glow), filling star-bar-bottom → screen bottom
        String mono = monoKey.toUpperCase(Locale.US);
        drawGiantMarquee(c, mono, t, bAcc);

        // 3) counter-rotating arc pair around the title
        float rr0 = Math.min(W * 0.42f, DH * 0.60f);
        float rotA = (t % 24000L) / 24000f * 360f;
        arc(c, cx, cy, rr0, rotA, 96f, C.al(bAcc, 70), 2.2f);
        arc(c, cx, cy, rr0, rotA + 180f, 46f, C.al(bAcc, 46), 1.8f);
        float rotB = (720f - rotA * 0.6f) % 360f;
        arc(c, cx, cy, rr0 * 0.78f, rotB, 120f, C.al(bLine2, 110), 1.6f);
        arc(c, cx, cy, rr0 * 0.78f, rotB + 200f, 60f, C.al(bAcc, 40), 1.6f);

        // 4) top / bottom letterbox bars slide in with the brand's edge colour + scrolling micro ticks
        float barH = DH * 0.052f;
        float slide = Fx.outCubic(clamp01(el / 340f));
        float topH = barH * slide;
        rr(c, 0f, 0f, W, topH, 0f, C.al(bPanel, 255));
        line(c, 0f, topH, W, topH, C.al(bAcc, 140), 1.6f);
        float botY = DH - topH;
        rr(c, 0f, botY, W, DH, 0f, C.al(bPanel, 255));
        line(c, 0f, botY, W, botY, C.al(bAcc, 140), 1.6f);
        float tickShift = (t * 0.045f) % 34f;
        for (float x = -tickShift; x < W; x += 34f) {
            int a = 70 + (int) (60 * Fx.hash((int) (x + tickShift) * 13 + 7));
            if (topH > 4f) {
                line(c, x, topH - 5f, x + 12f, topH - 5f, C.al(bAcc, a), 1.6f);
                line(c, x + 8f, botY + 5f, x + 20f, botY + 5f, C.al(bAcc, a), 1.6f);
            }
        }
        if (topH > barH * 0.7f) {
            float ts = Math.max(11f, barH * 0.40f);
            textM(c, Theme.enOf(key).toUpperCase(Locale.US), 30f, topH * 0.66f, ts, C.al(bAcc, 235), Paint.Align.LEFT, true);
            textM(c, "BOARDING SEQUENCE", W - 30f, topH * 0.66f, ts, C.al(bText, 210), Paint.Align.RIGHT, false);
            float bs = Math.max(10f, barH * 0.34f);
            textM(c, "STARBOX  //  BOARDING LINK", 30f, botY + topH * 0.64f, bs, C.al(bDim, 220), Paint.Align.LEFT, false);
            String clsU = boardClass == null ? "" : boardClass.toUpperCase(Locale.US);
            textM(c, clsU, W - 30f, botY + topH * 0.64f, bs, C.al(bDim, 220), Paint.Align.RIGHT, false);
        }
        float cb = Fx.wave(t, 2200f, 0f);
        brackets(c, 18f, 18f, W - 18f, DH - 18f, 54f, C.al(bAcc, (int) (50 + 50 * cb)), 2f);

        // 5) the English ship name: the hero, as large as the screen allows
        String nm = boardName == null ? "" : boardName.replace("\n", " ").trim();
        if (nm.isEmpty()) nm = "BOARDING";
        nm = nm.toUpperCase(Locale.US);
        float maxW = W * 0.86f;
        float size = fitSize(nm, 300f, 72f, true, true, maxW);
        size = Math.min(size, DH * 0.30f);
        float nw = measure(nm, size, true, true);
        float titleY = cy + size * 0.34f;

        // brand line (EN // CN) rides up above the name
        float bp = Fx.outCubic(clamp01((el - 120f) / 380f));
        if (bp > 0.001f) {
            float by0 = titleY - size * 0.92f + (1f - bp) * 14f;
            String brandLine = (Theme.enOf(key) + "   //   " + Theme.cnOf(key)).toUpperCase(Locale.US);
            textMShrink(c, brandLine, cx, by0, 19f, 11f, C.al(bAcc, (int) (238 * bp)), Paint.Align.CENTER, true, maxW);
            line(c, cx - 26f * bp, by0 + 12f, cx + 26f * bp, by0 + 12f, C.al(bHot, (int) (200 * bp)), 2f);
        }
        // name rises through a clip mask (slide-up reveal, out-cubic ~480 ms)
        float tp = Fx.outCubic(clamp01((el - 170f) / 480f));
        if (tp > 0.001f) {
            c.save();
            c.clipRect(cx - maxW / 2f - 24f, cy - size * 0.66f, cx + maxW / 2f + 24f, cy + size * 0.60f);
            float dy = (1f - tp) * size * 0.64f;
            textC(c, nm, cx, titleY + dy, size, C.al(bText, 255), Paint.Align.CENTER, true);
            c.restore();
        }
        // light band sweeps across the settled letters once
        float sp = clamp01((el - 620f) / 560f);
        if (sp > 0f && sp < 1f && tp > 0.99f) {
            float bandW = Math.max(58f, nw * 0.12f);
            float bx = (cx - nw / 2f) - bandW + (nw + bandW * 2f) * Fx.outCubic(sp);
            float cl = Math.max(cx - nw / 2f - 4f, bx - bandW * 0.5f);
            float cr = Math.min(cx + nw / 2f + 4f, bx + bandW * 0.5f);
            if (cr > cl) {
                c.save();
                c.clipRect(cl, cy - size * 0.66f, cr, cy + size * 0.60f);
                textC(c, nm, cx, titleY, size, C.al(C.lighten(bText, 0.75f), 255), Paint.Align.CENTER, true);
                c.restore();
            }
        }
        // accent rules grow out from the centre once the name lands, tips breathe
        float up = Fx.outCubic(clamp01((el - 460f) / 360f));
        if (up > 0.001f) {
            float hw = (nw * 0.5f + 30f) * up;
            float uy = titleY + size * 0.17f;
            line(c, cx - hw, uy, cx - 10f, uy, C.al(bAcc, 235), 2.6f);
            line(c, cx + 10f, uy, cx + hw, uy, C.al(bAcc, 235), 2.6f);
            dot(c, cx - hw, uy, 3.4f + 1.2f * br, C.al(bHot, 245));
            dot(c, cx + hw, uy, 3.4f + 1.2f * br, C.al(bHot, 245));
        }
        float zp = Fx.outCubic(clamp01((el - 520f) / 360f));
        if (zp > 0.001f) {
            String sub = Theme.cnOf(key) + (boardClass != null && !boardClass.isEmpty() ? "  ·  " + boardClass : "");
            textMShrink(c, sub, cx, titleY + size * 0.34f, 16f, 11f, C.al(bDim, (int) (235 * zp)), Paint.Align.CENTER, false, maxW);
        }

        // 6) segmented progress bar under the name, glowing head + tail + sweep + percent
        float pw = Math.min(W * 0.64f, 980f);
        float px0 = cx - pw / 2f, px1 = cx + pw / 2f;
        float pby = Math.min(titleY + size * 0.34f + 86f, DH - DH * 0.16f);
        float pbarH = 12f;
        float bpp = Fx.outCubic(clamp01((el - 600f) / 340f));
        if (bpp > 0.001f) {
            brackets(c, px0 - 16f, pby - 16f, px1 + 16f, pby + pbarH + 16f, Math.max(4f, 16f * bpp), C.al(bLine2, (int) (210 * bpp)), 1.6f);
            int cells = 64;
            float cw = pw / cells;
            // 2.5 s boarding animation: the bar climbs LINEARLY 0→99% and holds at 99% until the real
            // vehicle panel is ready; only then does it jump to 100% on the exact 载具模式 frame.
        float prog = boardHold ? clamp01(el / (float) BOARD_MS) * 0.99f
                : Math.min(1f, boardProgAtDone + (1f - boardProgAtDone) * clamp01((t - boardDoneAt) / 220f));
            int lit = (int) (prog * cells);
            float headX = px0 + prog * pw;
            for (int i = 0; i < cells; i++) {
                float x = px0 + i * cw;
                boolean on = i < lit, head = i == lit;
                rr(c, x + 1.5f, pby, x + cw - 1.5f, pby + pbarH, 1.5f,
                        head ? C.al(C.mix(bHot, bText, 0.6f), 255) : (on ? C.al(bAcc, 235) : C.al(bPanel2, 210)));
            }
            for (int k = 1; k <= 5; k++) {
                float x1 = Math.max(px0, headX - k * 7f), x0 = Math.max(px0, headX - (k + 1) * 7f);
                if (x1 - x0 > 0.5f) rr(c, x0 + 0.8f, pby + 1.5f, x1 - 0.8f, pby + pbarH - 1.5f, 1.4f, C.al(C.lighten(bHot, 0.45f), 150 - k * 26));
            }
            float swp = Fx.frac((double) t / 1500.0);
            float sx0 = px0 + swp * pw;
            for (int k = 0; k < 6; k++) {
                float xx = sx0 + k * 3.5f;
                if (xx > px0 && xx < Math.min(px1, headX)) line(c, xx, pby - 2f, xx, pby + pbarH + 2f, C.al(bText, 100 - k * 15), 2f);
            }
            float pbp = Fx.wave(t, 820f, 0f);
            ring(c, px0 - 26f, pby + pbarH / 2f, 7f + 5f * pbp, C.al(bAcc, (int) (110 + 100 * pbp)), 2f);
            dot(c, px0 - 26f, pby + pbarH / 2f, 4f, C.al(bAcc, 255));
            String st;
            if (!boardHold) st = "VEHICLE LINKED";
            else if (el < BOARD_MS * 0.35f) st = "LINKING TELEMETRY";
            else if (el < BOARD_MS * 0.72f) st = "SYNCING VEHICLE";
            else st = "FINALIZING SEAT LINK";
            textM(c, st + dots(t), px0, pby + pbarH + 38f, 14f, C.al(bDim, 235), Paint.Align.LEFT, false);
            textM(c, String.format(Locale.US, "%d%%", (int) (prog * 100f)), px1, pby + pbarH + 38f, 15f, C.al(bText, 245), Paint.Align.RIGHT, true);
        }
        if (lay) c.restore();
    }

    // ---- waiting / link-lost screen (17.0.0 final): the same animated circular radar as the
    // cockpit modes sits in the centre with 等待中 / 连接断开 inside the ring; a giant WAITING /
    // DISCONNECTED marquee drifts left→right behind it (drawn in drawEmblemFor) and the waiting
    // page keeps its live audio-spectrum waveform below the radar. The whole radar is tappable
    // to summon the VerseCopilot voice ring.
    private void drawWaiting(Canvas c, Snapshot s, long t) {
        String bs = s == null ? "none" : s.bridgeStatus;
        boolean live = "live".equals(bs);
        long el = leaveAt > 0 ? t - leaveAt : -1L;
        boolean entering = live && enterAt > 0 && t - enterAt < ENTER_BOARD_MAX_MS;
        boolean stage1 = live && el >= 0 && el < 200L;
        boolean leaving = live && el >= 200L && el < 8000L;
        int wcol = live ? C.MINT : C.RED;

        // soft top/bottom vignette only — the radar and rammarquee stay bright behind it
        float radarTop = logoCy - logoSize * 0.5f;
        float infoY = Math.max(midT + 30f, radarTop - 88f);
        float infoAlpha = 1f;
        String tag = live
                ? (entering ? "ENTERING VEHICLE" : (stage1 ? "NOT IN SEAT" : (leaving ? "LEAVING SEAT" : "WAITING")))
                : "LINK LOST";
        String why = live
                ? (entering ? (boardPending ? "已检测到进入载具，正在识别载具…" : "正在进入驾驶位…")
                : (stage1 ? "当前不在驾驶位"
                : (leaving ? "正在离开驾驶位…"
                : "已在游戏内，但当前不在驾驶位")))
                : ("auth_error".equals(bs) ? "遥测口令被拒绝"
                : ("offline".equals(bs) ? "游戏未运行或遥测未开启"
                : ("stale".equals(bs) ? "遥测数据停更" : "未连接电脑桥接")));
        float blink = live && !entering && !stage1 && !leaving ? (0.72f + 0.28f * Fx.wave(t, 1200f, 0f)) : 1f;
        textM(c, tag, W / 2f, infoY, 16.5f, C.al(wcol, (int) (235 * blink)), Paint.Align.CENTER, true);
        // tiny progress dots under the tag: left→right sweep while waiting (MERIDIAN-style micro motion)
        float dotY = infoY + 12f, dotStep = 16f, dot0 = W / 2f - dotStep * 2f;
        for (int i = 0; i < 5; i++) {
            float ph = Fx.frac(t / 1400.0 - i * 0.12);
            float a = live ? 46f + 160f * (float) Math.pow(Math.max(0f, 1f - Math.abs(ph - 0.5f) * 2f), 3f) : 36f;
            dot(c, dot0 + i * dotStep, dotY, 2.2f, C.al(wcol, (int) a));
        }
        textCShrink(c, why, W / 2f, infoY + 40f, 26f, 16f, C.al(C.CREAM, 238), Paint.Align.CENTER, true, W * 0.8f);
        textMShrink(c, "点击中心雷达呼出语音播报 · 右上角「游戏连接」可填写桥接地址与遥测口令", W / 2f, infoY + 66f, 13.5f, 9.5f,
                C.al(C.DIM, 232), Paint.Align.CENTER, false, W * 0.86f);
        drawPreviewBtn(c, t);          // 断开页与等待页均提供预览模式入口
        if (live) {
            // 等待中 audio-spectrum 波形放在预览按钮下方，空间不足时自动让位，避免与按钮重叠
            float sy = Math.min(DH - M - 44f, logoCy + logoSize * 0.5f + 122f);
            float pvBottom = previewBtnR[1] + previewBtnR[3];
            if (sy - 66f < pvBottom + 8f) sy = pvBottom + 76f;
            if (sy - 66f >= pvBottom + 8f && sy + 24f <= DH - 2f)
                drawSpectrum(c, W / 2f, sy, Math.min(W * 0.62f, 920f), t);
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
        drawLangBtn(c, t);                 // 17.0.0: L → 设置 (gear icon)
        // 17.0.6Beta adjust (图2): 星动栏（稍后绘制）→ 小队键 → 游戏连接（正式版盒子，含信号条）
        drawSquadBtn(c, t);
        drawLinkBtn(c, s, t);
    }

    /** 顶部信号角（已并入游戏连接盒子，保留方法仅为兼容旧调用）。 */
    private void drawSigBox(Canvas c, Snapshot s, long t) {
        float l = sigR[0], tp = sigR[1], r = sigR[2], b = sigR[3];
        boolean pressed = false;
        String bs = s == null ? "none" : s.bridgeStatus;
        int col = "live".equals(bs) ? C.MINT : "auth_error".equals(bs) ? C.RED
                : ("stale".equals(bs) || "offline".equals(bs)) ? C.HOT : C.DIM;
        bevel(c, l, tp, r, b, 16f, pressed ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 215),
                pressed ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 215), pressed ? 2.6f : 1.6f);
        float bw2 = 7.2f, bgap = 7.2f;
        float total = bw2 * 4f + bgap * 3f;
        float bx = l + (r - l - total) / 2f, by = b - 26f;
        for (int i = 0; i < 4; i++) {
            float ph = (float) (((t / 620.0) + i * 0.22) % 1.0);
            float hh = 8f + 22f * (0.35f + 0.65f * (float) Math.abs(Math.sin(ph * Math.PI)));
            if (!"live".equals(bs)) hh = 6f + i * 2.5f;
            rr(c, bx + i * (bw2 + bgap), by - hh, bx + i * (bw2 + bgap) + bw2, by, 2f, C.al(col, "live".equals(bs) ? 235 : 150));
        }
        dot(c, (l + r) / 2f, tp + 22f, 6f, col);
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
        float cx = (notifR[0] + notifR[2]) / 2f, y = notifR[3] + 16f;
        textCShrink(c, "当前为预览模式，可熟悉星盒操作并自定义键位，长按左上角模式区域退出", cx, y, 12.5f, 9f,
                C.al(C.lighten(C.MINT, 0.3f), 236), Paint.Align.CENTER, true, W - 2f * M - 40f);
    }

    /** Small "L" button right of the status capsule: opens the language panel. */
    /** Settings entry (replaces the old L button): a compact gear glyph matching the top-band buttons. */
    private void drawLangBtn(Canvas c, long t) {
        float l = langR[0], tp = langR[1], r = langR[2], b = langR[3];
        boolean pr = "__setopen".equals(pressedKey) || settingsOpen;
        bevel(c, l, tp, r, b, 16f, pr ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 215),
                pr ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 210), pr ? 2.4f : 1.6f);
        float cx = (l + r) / 2f, cy = (tp + b) / 2f - 4f;
        int gc = pr ? C.CREAM : C.al(C.MINT, 240);
        float rot = pr ? (float) (Fx.frac((double) t / 7000.0) * Math.PI * 2.0) : 0f;
        for (int i = 0; i < 8; i++) {
            double a = rot + i * Math.PI / 4.0;
            float x1 = cx + (float) Math.cos(a) * 10.5f, y1 = cy + (float) Math.sin(a) * 10.5f;
            float x2 = cx + (float) Math.cos(a) * 15.5f, y2 = cy + (float) Math.sin(a) * 15.5f;
            line(c, x1, y1, x2, y2, gc, 3.2f);
        }
        ring(c, cx, cy, 10.5f, gc, 2.6f);
        dot(c, cx, cy, 3.2f, gc);
        textC(c, "设置", cx, b - 12f, 11f, C.al(C.DIM, 228), Paint.Align.CENTER, true);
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

    // ---- 17.0.0 full-screen settings page (settingsOpen)
    private static final String[] SET_TABS = {"语言", "配色", "声音与反馈", "语音指令", "识别设置", "关于星盒"};
    private static final String[] SET_TAB_EN = {"LANGUAGE", "COLOUR", "SOUND & HAPTICS", "VOICE COMMAND", "RECOGNITION", "ABOUT"};
    private static final String[] AUTHOR_PARAS = {
            "星盒制作非常非常不易，拿豆包做的 {悲} ，不是手搓的但胜似手搓的了，17.0.0经作者一个人连续和豆包鏖战数天熬大夜做出，希望能带给您不错的星际公民移动遥测体验",
            "若对星盒使用较满意，有意愿资助的支持者可以点击下方两个按钮：左：（国内）爱发电，右：（国外）ko-fi。作者在这里祝所有玩家：使用愉快！",
            "星盒官方QQ群号：1138724942，在群内提供您的宝贵建议并其他支持者交流，本项目为开源，但严禁未经作者允许将本项目用于任何商业行为",
            "作者游戏内ID为Fuyoo，可以添加作者好友一同进行游戏内星盒体验"
    };
    private static final String CREDIT_VERSE_PARA = "VerseCopilot 是小黑开发的开源《星际公民》语音播报与辅助工具，提供飞船、告警、星图等语音能力。星盒内置的语音播报内核来自该项目，当前内置版本为 v0.2.1：进入座舱后点击环形语音工具栏，即可使用语音播报、语言切换、辅助降落与告警音。推荐前往项目主页体验与支持。";
    private static final String CREDIT_MERIDIAN_PARA = "MERIDIAN 是喵5开发的开源界面与动效项目，以克制的排版、状态驱动的转场、呼吸与扫光细节见长。星盒 17.0.0 的动效语言与星动栏信息显示均从该项目获得灵感，特此致谢并推荐前往体验。";
    private static final String CREDIT_CONTRIB_PARA = "贡献者：Chinese-Ma（https://github.com/Chinese-Ma）—— 17.0.6-beta 安卓离线中文语音指令、强制横屏与调试模式。";
    private static final String[] SET_TAB_GLYPH = {"文", "色", "声", "话", "识", "i"};
    private static final String[] SOUND_NAMES = {"关闭", "清脆", "气泡", "机械", "和弦"};

    private static RectF rectF(float l, float t, float r, float b) { RectF q = new RectF(); q.set(l, t, r, b); return q; }
    /** 17.0.0: pattern icons for the four settings tabs (no more text glyphs). */
    private void drawSetTabIcon(Canvas c, int idx, float x, float y, float s, int col) {
        Paint p = new Paint(Paint.ANTI_ALIAS_FLAG);
        p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(Math.max(2.2f, s * 0.11f)); p.setStrokeCap(Paint.Cap.ROUND); p.setColor(col);
        float r = s * 0.42f;
        if (idx == 0) {                          // globe → language
            c.drawCircle(x, y, r, p);
            c.drawLine(x, y - r, x, y + r, p);
            c.drawLine(x - r, y, x + r, y, p);
            c.drawLine(x - r * 0.86f, y - r * 0.46f, x + r * 0.86f, y - r * 0.46f, p);
            c.drawLine(x - r * 0.86f, y + r * 0.46f, x + r * 0.86f, y + r * 0.46f, p);
        } else if (idx == 1) {                   // swatch board → colour
            c.drawRoundRect(rectF(x - r, y - r, x + r, y + r), r * 0.6f, r * 0.6f, p);
            Paint f = new Paint(Paint.ANTI_ALIAS_FLAG);
            float q = r * 0.34f;
            f.setColor(C.MINT); c.drawCircle(x - q, y - q, q, f);
            f.setColor(C.ORANGE); c.drawCircle(x + q, y - q, q, f);
            f.setColor(C.RED); c.drawCircle(x - q, y + q, q, f);
            f.setColor(C.CREAM); c.drawCircle(x + q, y + q, q, f);
        } else if (idx == 2) {                   // waveform bars → sound & haptics
            Paint f = new Paint(Paint.ANTI_ALIAS_FLAG); f.setColor(col);
            float bh[] = {0.5f, 1.15f, 1.8f, 1.1f, 0.65f};
            float gap = s * 0.20f, bw = s * 0.11f, x0 = x - gap * 2f;
            for (int i = 0; i < 5; i++) {
                float hh = r * bh[i];
                c.drawRoundRect(rectF(x0 + i * gap - bw / 2f, y - hh, x0 + i * gap + bw / 2f, y + hh), bw, bw, f);
            }
        } else if (idx == 3) {                   // microphone → offline voice commands
            Paint f = new Paint(Paint.ANTI_ALIAS_FLAG); f.setColor(col);
            c.drawRoundRect(rectF(x - r * 0.34f, y - r * 1.02f, x + r * 0.34f, y + r * 0.18f), r * 0.34f, r * 0.34f, f);
            c.drawArc(rectF(x - r * 0.72f, y - r * 0.50f, x + r * 0.72f, y + r * 0.62f), 0f, 180f, false, p);
            c.drawLine(x, y + r * 0.62f, x, y + r * 1.04f, p);
            c.drawLine(x - r * 0.40f, y + r * 1.04f, x + r * 0.40f, y + r * 1.04f, p);
        } else if (idx == 4) {                   // sliders → recognition settings
            Paint f = new Paint(Paint.ANTI_ALIAS_FLAG); f.setColor(col);
            for (int i = 0; i < 3; i++) {
                float ly = y - r * 0.62f + i * r * 0.62f;
                c.drawLine(x - r, ly, x + r, ly, p);
                float kx = x + (i == 0 ? -r * 0.42f : i == 1 ? r * 0.42f : -r * 0.08f);
                c.drawCircle(kx, ly, Math.max(2.6f, s * 0.11f), f);
            }
        } else {                                 // info ring → about
            c.drawCircle(x, y, r, p);
            Paint f = new Paint(Paint.ANTI_ALIAS_FLAG); f.setColor(col);
            c.drawCircle(x, y - r * 0.46f, Math.max(1.8f, s * 0.075f), f);
            p.setStrokeWidth(Math.max(2.4f, s * 0.125f));
            c.drawLine(x, y - r * 0.08f, x, y + r * 0.55f, p);
        }
    }

    /** Segmented slider styled after the boarding progress cells. */
    private void sunHapticSlider(Canvas c, float[] q, String label, String en, int value, boolean active, boolean hapticIcon) {
        boolean on = value > 0;
        bevel(c, q[0], q[1], q[2], q[3], 14f, active ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 228),
                active ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 205), active ? 2.2f : 1.4f);
        textC(c, label, q[0] + 16f, q[1] + 30f, 19f, C.al(C.CREAM, 238), Paint.Align.LEFT, true);
        textM(c, en, q[0] + 16f + measure(label, 19f, true, false) + 12f, q[1] + 28f, 10.5f, C.al(C.DIM, 215), Paint.Align.LEFT, false);
        String pct = value + "%";
        textC(c, pct, q[2] - 16f, q[1] + 30f, 20f, on ? C.MINT : C.al(C.DIM, 220), Paint.Align.RIGHT, true);
        float bx0 = q[0] + 16f, bx1 = q[2] - 16f, by = q[1] + 46f, bh = 22f;
        int cells = 20, cw = (int) bx1 - (int) bx0, gap = 3;
        float cellW = (cw - (float) gap * (cells - 1)) / cells;
        int lit = Math.round(value / 100f * cells);
        for (int i = 0; i < cells; i++) {
            float x = bx0 + i * (cellW + gap);
            boolean f = i < lit;
            rr(c, x, by, x + cellW, by + bh, 4f, f ? C.al(C.MINT, 240) : C.al(C.PANEL2, 235));
        }
    }

    /** Character-level paragraph wrap so enlarged about text stays inside the content column. */
    private float drawParagraph(Canvas c, String text, float x, float y, int col, float size, float lineH, float maxW, boolean bold) {
        // Translate the whole paragraph first: wrapped fragments cannot be looked up in the table.
        text = Lang.t(text);
        StringBuilder ln = new StringBuilder();
        float yy = y;
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (ch == '\n') { textC(c, ln.toString(), x, yy, size, col, Paint.Align.LEFT, bold); ln.setLength(0); yy += lineH; continue; }
            ln.append(ch);
            if (measure(ln.toString(), size, bold, false) > maxW && ln.length() > 1) {
                ln.setLength(ln.length() - 1);
                textC(c, ln.toString(), x, yy, size, col, Paint.Align.LEFT, bold);
                ln.setLength(0); ln.append(ch); yy += lineH;
            }
        }
        if (ln.length() > 0) { textC(c, ln.toString(), x, yy, size, col, Paint.Align.LEFT, bold); yy += lineH; }
        return yy;
    }

    /** Height of a wrapped paragraph without drawing (same wrap rule as drawParagraph). */
    private float paragraphHeight(String text, float size, float lineH, float maxW, boolean bold) {
        text = Lang.t(text);
        StringBuilder ln = new StringBuilder();
        float h = 0f;
        for (int i = 0; i < text.length(); i++) {
            char ch = text.charAt(i);
            if (ch == '\n') { ln.setLength(0); h += lineH; continue; }
            ln.append(ch);
            if (measure(ln.toString(), size, bold, false) > maxW && ln.length() > 1) {
                ln.setLength(ln.length() - 1);
                ln.setLength(0); ln.append(ch); h += lineH;
            }
        }
        if (ln.length() > 0) h += lineH;
        return h;
    }

    private void drawSettingsPanel(Canvas c, long t) {
        float inP = Fx.smooth(clamp01((t - settingsAt) / 280f));
        rr(c, 0, 0, W, DH, 0, C.al(C.BG, 248));
        // subtle Meridian-style grid lines entering from the left
        for (int i = 0; i < 5; i++) {
            float x = -W * 0.2f + (W * 1.4f) * Fx.smooth(clamp01((t - settingsAt) / 520f)) + i * 90f;
            line(c, x, 0, x - 120f, DH, C.al(C.LINE2, 26), 1f);
        }
        brackets(c, M - 2f, M - 2f, W - M + 2f, DH - M + 2f, 22f, C.al(C.MINT, 150), 1.6f);
        // header — 顶栏：左「设置」· 中 StarBox · 右退出（退出键与 StarBox 在顶栏上下居中）
        textC(c, "设置", M + 10f, 56f, 32f, C.CREAM, Paint.Align.LEFT, true);
        textM(c, "SETTINGS  ·  STARBOX " + BuildInfo.VERSION, M + 10f + measure("设置", 32f, true, true) + 16f, 52f, 13f,
                C.al(C.DIM, 228), Paint.Align.LEFT, false);
        textC(c, "StarBox", W / 2f, 52f, 36f, C.al(C.CREAM, 242), Paint.Align.CENTER, true);
        line(c, W / 2f - 46f, 68f, W / 2f + 46f, 68f, C.al(C.MINT, 215), 2.4f);
        line(c, M + 10f, 82f, W - M - 10f, 82f, C.al(C.LINE2, 120), 1.2f);
        // red exit button — 下方边缘收在顶栏指示线之内
        boolean ex = "__setexit".equals(pressedKey);
        bevel(c, setExitR[0], setExitR[1], setExitR[2], setExitR[3], 14f,
                ex ? C.al(C.RED, 235) : C.al(C.mix(C.RED, C.BG, 0.30f), 235),
                C.lighten(C.RED, ex ? 0.25f : 0.05f), ex ? 2.6f : 1.8f);
        float exx = setExitR[0] + 30f, exy = (setExitR[1] + setExitR[3]) / 2f;
        line(c, exx - 6f, exy - 6f, exx + 6f, exy + 6f, C.al(C.CREAM, 240), 2.2f);
        line(c, exx + 6f, exy - 6f, exx - 6f, exy + 6f, C.al(C.CREAM, 240), 2.2f);
        textC(c, "退出", setExitR[0] + 52f, exy + 8f, 22f, C.CREAM, Paint.Align.LEFT, true);

        // left tab column: square tiles matching the ship side-button height
        for (int i = 0; i < 6; i++) {
            float[] q = setTabR[i];
            boolean on = settingsTab == i, pr = ("__settab:" + i).equals(pressedKey);
            if (on) bevel(c, q[0] - 3f, q[1] - 3f, q[2] + 3f, q[3] + 3f, 18f, 0, C.al(C.MINT, 52), 5f);
            bevel(c, q[0], q[1], q[2], q[3], 16f,
                    on ? C.al(C.mix(C.MINT, C.PANEL2, 0.62f), 248) : (pr ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 225)),
                    on ? C.lighten(C.MINT, 0.25f) : C.al(C.LINE2, 205), on ? 2.4f : 1.4f);
            float qx = (q[0] + q[2]) / 2f;
            drawSetTabIcon(c, i, qx, q[1] + (q[3] - q[1]) * 0.34f, Math.min(38f, (q[3] - q[1]) * 0.40f), on ? C.MINT : C.al(C.MINT, 225));
            textC(c, SET_TABS[i], qx, q[1] + (q[3] - q[1]) * 0.66f, 18f, on ? C.CREAM : C.al(C.CREAM, 225), Paint.Align.CENTER, true);
            textM(c, SET_TAB_EN[i], qx, q[3] - 13f, 9.5f, C.al(C.DIM, 210), Paint.Align.CENTER, true);
        }

        float cx = setContentR[0], cy = setContentR[1], cr = setContentR[2], cb = setContentR[3];
        float fade = Fx.smooth(clamp01((t - settingsTabAt) / 220f));
        boolean lay = layer(c, fade);
        c.save();
        c.translate((1f - fade) * 18f, 0f);

        if (settingsTab == 0) {
            textC(c, "语言", cx + 12f, cy + 34f, 27f, C.CREAM, Paint.Align.LEFT, true);
            textM(c, "界面语言即时切换并自动记忆", cx + 96f, cy + 32f, 12.5f, C.al(C.DIM, 228), Paint.Align.LEFT, false);
            for (int i = 0; i < langBtnR.size(); i++) {
                float[] q = langBtnR.get(i);
                String id = langBtnId.get(i);
                boolean on = id.equals(Lang.code()), pr = ("lang:" + id).equals(pressedKey);
                bevel(c, q[0], q[1], q[2], q[3], 12f, on ? C.al(C.MINT, 70) : (pr ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 235)),
                        on ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 205), on ? 2.2f : 1.4f);
                textC(c, Lang.LANGS[i][1], (q[0] + q[2]) / 2f, q[1] + 33f, 20f, on ? C.CREAM : C.al(C.CREAM, 225), Paint.Align.CENTER, true);
                textM(c, Lang.LANGS[i][2], (q[0] + q[2]) / 2f, q[3] - 12f, 10.5f, C.al(C.DIM, 215), Paint.Align.CENTER, false);
                if (on) dot(c, q[2] - 15f, q[1] + 15f, 4.5f, C.al(C.MINT, 245));
            }
        } else if (settingsTab == 1) {
            textC(c, "配色", cx + 12f, cy + 34f, 27f, C.CREAM, Paint.Align.LEFT, true);
            textM(c, "点击船厂固定使用其配色 · 下方可恢复跟随飞船", cx + 96f, cy + 32f, 12.5f, C.al(C.DIM, 228), Paint.Align.LEFT, false);
            textM(c, "点按为载具模式配色", cx + 12f, cy + 58f, 12.5f, C.al(C.DIM, 228), Paint.Align.LEFT, false);
            for (int i = 0; i < themeBtnR.size(); i++) {
                float[] q = themeBtnR.get(i);
                String key = themeBtnKey.get(i);
                boolean on = !followGameTheme && key.equals(themeChoice), pr = ("theme:" + key).equals(pressedKey);
                boolean held = themeDragging && key.equals(themePendingKey);
                int accent = Theme.accentAt(i), fill = Theme.fillAt(i), txt = Theme.textAt(i);
                if (on) bevel(c, q[0] - 3f, q[1] - 3f, q[2] + 3f, q[3] + 3f, 14f, 0, C.al(accent, 70), 5f);
                int tileFill = held ? C.mix(fill, C.BG, 0.58f) : (pr ? C.lighten(fill, 0.2f) : fill);
                int tileStroke = held ? C.al(accent, 140) : (on ? C.lighten(accent, 0.4f) : C.al(accent, 215));
                bevel(c, q[0], q[1], q[2], q[3], 12f, tileFill, tileStroke, on ? 3.4f : 1.8f);
                line(c, q[0] + 18f, q[1] + 7f, q[0] + 44f, q[1] + 7f, C.al(accent, held ? 80 : 160), 1.6f);
                line(c, q[2] - 18f, q[3] - 7f, q[2] - 44f, q[3] - 7f, C.al(accent, held ? 80 : 160), 1.6f);
                String label = Theme.shortAt(i);
                float size = Math.min((q[2] - q[0]) * 0.30f, 30f);
                textCShrink(c, label, (q[0] + q[2]) / 2f, (q[1] + q[3]) / 2f + size * 0.36f, size, 13f,
                        C.al(txt, held ? 125 : 255), Paint.Align.CENTER, true, (q[2] - q[0]) - 20f);
                if (on) dot(c, q[2] - 15f, q[1] + 15f, 5f, C.lighten(accent, 0.45f));
                if (playerThemeKey != null && !playerThemeKey.isEmpty() && key.equals(playerThemeKey))
                    ring(c, q[0] + 15f, q[1] + 15f, 4.5f, C.al(C.lighten(accent, 0.45f), 245), 2f);
            }
            float[] f = themeFollowR;
            boolean on = followGameTheme, pr = K_THEME_FOLLOW.equals(pressedKey);
            bevel(c, f[0], f[1], f[2], f[3], 16f,
                    on ? C.al(C.lighten(C.MINT, 0.52f), pr ? 255 : 232) : (pr ? C.al(C.PANEL2, 255) : C.al(C.lighten(C.PANEL2, 0.06f), 225)),
                    on ? C.lighten(C.MINT, 0.25f) : (pr ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 230)), on ? 2.6f : 1.8f);
            textCShrink(c, "跟随游戏所驾驶船舶配色", (f[0] + f[2]) / 2f, f[1] + 39f, 24f, 18f, on ? ink() : C.CREAM, Paint.Align.CENTER, true, (f[2] - f[0]) - 78f);
            textMShrink(c, "FOLLOW SHIP COLOURS", (f[0] + f[2]) / 2f, f[3] - 13f, 11.5f, 8.5f, on ? C.al(ink(), 180) : C.al(C.DIM, 225), Paint.Align.CENTER, true, (f[2] - f[0]) - 30f);
            dot(c, f[0] + 32f, (f[1] + f[3]) / 2f, 7f, on ? ink() : C.al(C.LINE2, 235));
            // ---- player-mode theme drop target, mirrored across the content centre
            drawPlayerThemeTarget(c, themePlayerR, t);
        } else if (settingsTab == 2) {
            textC(c, "声音与反馈", cx + 12f, cy + 34f, 27f, C.CREAM, Paint.Align.LEFT, true);
            textM(c, "按键音效与震动 · 触感反馈", cx + 164f, cy + 32f, 12.5f, C.al(C.DIM, 228), Paint.Align.LEFT, false);
            textC(c, "按键音效", cx + 12f, cy + 90f, 17f, C.al(C.MINT, 235), Paint.Align.LEFT, true);
            // 17.0.4-r3：音效播放源（移动全端）——位于音效选择横栏上方靠左
            textC(c, "音效播放源：", cx + 12f, soundSrcPcR[1] + 25f, 17f, C.al(C.MINT, 235), Paint.Align.LEFT, true);
            float[][] srcRs = {soundSrcPcR, soundSrcDevR};
            String[] srcIds = {"__sound_src:pc", "__sound_src:device"};
            String[] srcCn = {"电脑", "此设备"};
            int[] srcVal = {0, 1};
            for (int si = 0; si < 2; si++) {
                float[] sr = srcRs[si];
                boolean on = keySoundSource == srcVal[si], pr = srcIds[si].equals(pressedKey);
                bevel(c, sr[0], sr[1], sr[2], sr[3], 10f, on ? C.al(C.MINT, 64) : (pr ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 228)),
                        on ? C.lighten(C.MINT, 0.25f) : C.al(C.LINE2, 205), on ? 2.0f : 1.2f);
                textC(c, srcCn[si], (sr[0] + sr[2]) / 2f, sr[1] + 25f, 17f, on ? C.CREAM : C.al(C.CREAM, 225), Paint.Align.CENTER, true);
                if (on) dot(c, sr[2] - 9f, sr[1] + 9f, 3.2f, C.al(C.MINT, 245));
            }
            String[] sndCn = {"关闭音效", "清脆", "气泡", "机械", "和弦", "自定义音效"};
            String[] sndEn = {"SILENT", "CLICK", "POP", "TICK", "CHIME", "CUSTOM"};
            for (int i = 0; i < 6; i++) {
                float[] q = soundOptR[i];
                boolean on = keySound == i, pr = (i == 5 ? "__setcustom" : "__setsnd:" + i).equals(pressedKey);
                int acc = i == 0 ? C.RED : C.MINT;
                boolean customHolding = i == 5 && pr;
                float customProg = customHolding ? clamp01((now() - customPressAt) / 650f) : 0f;
                bevel(c, q[0], q[1], q[2], q[3], 14f, on ? C.al(acc, 64) : (pr ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 228)),
                        on ? C.lighten(acc, 0.25f) : C.al(C.LINE2, 205), on ? 2.4f : 1.4f);
                textCShrink(c, i == 5 ? "自定义音效" : sndCn[i], (q[0] + q[2]) / 2f, q[1] + 40f, i == 5 ? 20f : 22f, 14f,
                        on ? C.CREAM : C.al(C.CREAM, 225), Paint.Align.CENTER, true, (q[2] - q[0]) - 20f);
                textM(c, sndEn[i], (q[0] + q[2]) / 2f, q[3] - 15f, 11f, C.al(C.DIM, 215), Paint.Align.CENTER, false);
                if (on) dot(c, q[2] - 15f, q[1] + 15f, 4.5f, C.al(acc, 245));
                if (customHolding) {
                    // 长按进度条：按住时在按钮底部填充，满格后提示松手选择音频
                    float bx = q[0] + 14f, by = q[3] - 11f, bwid = (q[2] - q[0]) - 28f;
                    rr(c, bx, by, bx + bwid, by + 4f, 2f, C.al(C.PANEL2, 235));
                    if (customProg > 0f) rr(c, bx, by, bx + Math.max(2f, bwid * customProg), by + 4f, 2f, C.al(C.lighten(C.MINT, 0.35f), 250));
                }
                if (i == 5) {
                    String customHint = customHolding && customProg >= 1f ? "松开选择音频文件"
                            : (customSoundName.isEmpty() ? "长按设置，点按播放" : "长按更换 · " + customSoundName);
                    textCShrink(c, customHint, (q[0] + q[2]) / 2f, q[3] + 17f, 12f, 9.5f,
                            C.al(customHolding ? C.lighten(C.MINT, 0.3f) : C.DIM, 225), Paint.Align.CENTER, false, (q[2] - q[0]) + 34f);
                }
            }

            // vibration master switch + system settings shortcut
            float[] h = hapticToggleR;
            boolean hp = "__sethap".equals(pressedKey);
            bevel(c, h[0], h[1], h[2], h[3], 14f, keyHaptic ? C.al(C.MINT, 64) : (hp ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 228)),
                    keyHaptic ? C.lighten(C.MINT, 0.25f) : C.al(C.LINE2, 205), keyHaptic ? 2.4f : 1.4f);
            textC(c, Lang.t("震动反馈  ") + (keyHaptic ? Lang.t("开") : Lang.t("关")), (h[0] + h[2]) / 2f, h[1] + 44f, 23f, keyHaptic ? C.CREAM : C.al(C.CREAM, 225), Paint.Align.CENTER, true);
            float[] sv = sysVibR;
            boolean sp = "__setsysvib".equals(pressedKey);
            bevel(c, sv[0], sv[1], sv[2], sv[3], 14f, sp ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 228), C.al(C.LINE2, 205), sp ? 2.2f : 1.4f);
            textC(c, "系统震动被关闭？前往系统震动设置", (sv[0] + sv[2]) / 2f, sv[1] + 34f, 19f, C.al(C.CREAM, 232), Paint.Align.CENTER, true);
            textM(c, "SYSTEM VIBRATION SETTINGS", (sv[0] + sv[2]) / 2f, sv[3] - 14f, 10.5f, C.al(C.DIM, 215), Paint.Align.CENTER, false);

            // 17.0.0: sliders instead of 3 chips — segmented bars modelled on the loading progress cells
            sunHapticSlider(c, volSliderR, "按键音量", "KEY VOLUME", keyVolume, sliderDrag == 1, false);
            sunHapticSlider(c, hapticSliderR, "震动强度", "HAPTIC STRENGTH", keyHapticLevel, sliderDrag == 2, true);
            textM(c, "滑动调节 · 按键音效与震动仅作用于星盒界面按钮，不影响游戏内声音。", cx + 12f, cy + 664f, 12.5f, C.al(C.DIM, 220), Paint.Align.LEFT, false);
        } else if (settingsTab == 3) {
            drawVoiceTab(c, t);
        } else if (settingsTab == 4) {
            drawRecogTab(c, t);
        } else {
            c.save();
            c.clipRect(setContentR[0], setContentR[1], setContentR[2], setContentR[3]);
            c.translate(0f, -settingsScroll);
            float ax = cx + 12f, ay = cy;
            textC(c, "关于星盒", ax, ay + 34f, 27f, C.CREAM, Paint.Align.LEFT, true);
            textM(c, "STARBOX " + BuildInfo.VERSION + "  ·  FOR STAR CITIZEN", ax + 120f, ay + 32f, 12.5f, C.al(C.DIM, 228), Paint.Align.LEFT, false);
            textC(c, "当前版本", ax, ay + 82f, 17f, C.al(C.MINT, 235), Paint.Align.LEFT, true);
            textC(c, "v" + BuildInfo.VERSION + "  ·  Android / iOS PWA / HarmonyOS NEXT", ax + 94f, ay + 82f, 18f, C.CREAM, Paint.Align.LEFT, true);
            boolean up = K_CHECK_UPDATE.equals(pressedKey);
            bevel(c, setUpdateR[0], setUpdateR[1], setUpdateR[2], setUpdateR[3], 14f,
                    up ? C.al(C.MINT, 235) : C.al(C.MINT, 190), C.lighten(C.MINT, 0.25f), up ? 2.6f : 1.8f);
            textC(c, "检测新版本", (setUpdateR[0] + setUpdateR[2]) / 2f, setUpdateR[1] + 48f, 22f, C.BG, Paint.Align.CENTER, true);

            float pw = cr - ax - 28f;
            textC(c, "致谢与灵感来源", ax, ay + 246f, 26f, C.al(C.MINT, 240), Paint.Align.LEFT, true);
            line(c, ax, ay + 262f, cr - 12f, ay + 262f, C.al(C.LINE2, 130), 1.2f);
            textC(c, "VerseCopilot  ·  作者 小黑", ax, ay + 310f, 32f, C.CREAM, Paint.Align.LEFT, true);
            textM(c, "https://github.com/fuchunqing/VerseCopilot", ax, ay + 342f, 17f, C.al(C.MINT, 232), Paint.Align.LEFT, false);
            float y1 = drawParagraph(c, CREDIT_VERSE_PARA,
                    ax, ay + 382f, C.al(C.CREAM, 228), 21f, 32f, pw, false);
            float y2 = y1 + 26f;
            textC(c, "MERIDIAN  ·  作者 喵5", ax, y2 + 36f, 32f, C.CREAM, Paint.Align.LEFT, true);
            textM(c, "https://github.com/NoctiluxM5/MERIDIAN", ax, y2 + 68f, 17f, C.al(C.MINT, 232), Paint.Align.LEFT, false);
            float y3 = drawParagraph(c, CREDIT_MERIDIAN_PARA,
                    ax, y2 + 108f, C.al(C.CREAM, 228), 21f, 32f, pw, false);
            // 贡献者署名
            drawParagraph(c, CREDIT_CONTRIB_PARA, ax, y3 + 14f, C.al(C.MINT, 242), 19f, 28f, pw, false);
            // 作者的话：蓝色标题 + 橙色正文（沿用原橙色字 20 / 行高 28 / 粗体），替代原橙色段落位置
            textC(c, "作者的话", ax, setAuthorTitleY, 26f, C.al(C.BLUE, 248), Paint.Align.LEFT, true);
            float ayy = setAuthorBodyY;
            for (int ai = 0; ai < AUTHOR_PARAS.length; ai++) {
                ayy = drawParagraph(c, AUTHOR_PARAS[ai], ax, ayy, C.al(C.ORANGE, 248), 20f, 28f, pw, true);
                if (ai < AUTHOR_PARAS.length - 1) ayy += 12f;
            }

            float[] sp = setSupportR;
            boolean spr = "__setsupport".equals(pressedKey);
            bevel(c, sp[0] - 3f, sp[1] - 3f, sp[2] + 3f, sp[3] + 3f, 18f, 0, C.al(C.ORANGE, 40), 5f);
            bevel(c, sp[0], sp[1], sp[2], sp[3], 16f, spr ? C.al(C.ORANGE, 235) : C.al(C.mix(C.ORANGE, C.PANEL, 0.38f), 240),
                    C.lighten(C.ORANGE, 0.2f), spr ? 2.6f : 1.8f);
            textC(c, "支持作者 · 爱发电", (sp[0] + sp[2]) / 2f, sp[1] + 40f, 25f, C.CREAM, Paint.Align.CENTER, true);
            textM(c, "ifdian.net/a/StarBoxSC/plan", (sp[0] + sp[2]) / 2f, sp[3] - 16f, 11.5f, C.al(C.CREAM, 205), Paint.Align.CENTER, false);
            float[] kp = setKofiR;
            boolean kpr = "__setkofi".equals(pressedKey);
            bevel(c, kp[0] - 3f, kp[1] - 3f, kp[2] + 3f, kp[3] + 3f, 18f, 0, C.al(C.BLUE, 40), 5f);
            bevel(c, kp[0], kp[1], kp[2], kp[3], 16f, kpr ? C.al(C.BLUE, 235) : C.al(C.mix(C.BLUE, C.PANEL, 0.34f), 240),
                    C.lighten(C.BLUE, 0.2f), kpr ? 2.6f : 1.8f);
            textC(c, "支持作者 · Ko-fi", (kp[0] + kp[2]) / 2f, kp[1] + 40f, 25f, C.CREAM, Paint.Align.CENTER, true);
            textM(c, "ko-fi.com/fuyoosc", (kp[0] + kp[2]) / 2f, kp[3] - 16f, 11.5f, C.al(C.CREAM, 205), Paint.Align.CENTER, false);
            textC(c, "点击投喂作者，加速星盒开发（和让作者熬更多的夜）！", (sp[0] + sp[2]) / 2f, sp[3] + 26f, 13f,
                    C.al(C.DIM, 225), Paint.Align.CENTER, false);
            c.restore();
        }
        c.restore();
        if (lay) c.restore();
        // 17.0.4-r2：作者署名整体上移；原位置放金色「反馈」按钮（与 Web 端同位置、同尺寸、同配色）
        if (settingsTab != 4) {
        float[] fb = setFeedbackR;
        textC(c, "作者: FUYOO", fb[2], fb[1] - 24f, 20f,
                C.al(C.lighten(C.mix(C.MINT, C.CREAM, 0.5f), 0.28f), 255), Paint.Align.RIGHT, true);
        boolean fpr = "__setfeedback".equals(pressedKey);
        int g1 = C.mix(0xFFF6C95A, C.PANEL, fpr ? 0.32f : 0.16f);
        int g2 = C.mix(0xFFC46A1E, C.PANEL, fpr ? 0.38f : 0.22f);
        bevel(c, fb[0], fb[1], fb[2], fb[3], 11f, C.al(g1, 246), C.al(0xFFFFE08A, 246), fpr ? 2.2f : 1.6f);
        float dxS = fpr ? 1.5f : 0f;   // slight press travel, same feel as the other stateless keys
        float dyS = fpr ? 1.5f : 0f;
        bevel(c, fb[0] + 2f + dxS, fb[1] + 2f + dyS, fb[2] - 2f + dxS, fb[3] - 2f + dyS, 9f, 0, C.al(g2, 120), 1.1f);
        int inkC = 0xFF3A2404;
        float ix = fb[0] + 26f + dxS, iy = (fb[1] + fb[3]) / 2f + dyS;
        Path bp = new Path();
        bp.moveTo(ix - 8f, iy - 7f); bp.lineTo(ix + 8f, iy - 7f); bp.lineTo(ix + 8f, iy + 4f);
        bp.lineTo(ix - 1f, iy + 4f); bp.lineTo(ix - 6f, iy + 8f); bp.lineTo(ix - 6f, iy + 4f);
        bp.lineTo(ix - 8f, iy + 4f); bp.close();
        tp.reset(); tp.setAntiAlias(true); tp.setStyle(Paint.Style.STROKE); tp.setStrokeWidth(2f);
        tp.setColor(C.al(inkC, 235)); tp.setStrokeJoin(Paint.Join.ROUND);
        c.drawPath(bp, tp);
        tp.setStyle(Paint.Style.FILL); tp.setColor(C.al(inkC, 230));
        for (int dxi = -1; dxi <= 1; dxi++) c.drawCircle(ix + dxi * 3f, iy - 1.5f, 1.1f, tp);
        textC(c, Lang.t("反馈"), fb[0] + (fb[2] - fb[0]) / 2f + 16f + dxS, fb[1] + 30f + dyS, 21f,
                C.al(inkC, 245), Paint.Align.CENTER, true);
        }
        drawThemeGhost(c, t);
    }

    private int themeIndex(String key) {
        if (key == null) return -1;
        for (int i = 0; i < Theme.count(); i++) if (key.equals(Theme.keyAt(i))) return i;
        return -1;
    }

    /** 配色页右侧：非驾驶状态主题色拖放目标（与左侧「跟随飞船」等大、关于中轴对称）。 */
    private void drawPlayerThemeTarget(Canvas c, float[] r, long t) {
        boolean has = playerThemeKey != null && !playerThemeKey.isEmpty() && Theme.has(playerThemeKey);
        int idx = has ? themeIndex(playerThemeKey) : -1;
        int accent = idx >= 0 ? Theme.accentAt(idx) : C.MINT;
        int fill = idx >= 0 ? Theme.fillAt(idx) : C.PANEL2;
        float pulse = 0.5f + 0.5f * Fx.wave(t, 1600f, 0f);
        boolean hot = themeDropHot && themeDragging;
        float cut = 16f;
        // soft breathing rim invites a drop; while hovering it turns into a strong glow
        int glowA = hot ? (int) (125 + 70 * pulse) : (int) (26 + 30 * pulse);
        bevel(c, r[0] - 4f, r[1] - 4f, r[2] + 4f, r[3] + 4f, cut + 3f, 0, C.al(hot ? accent : C.MINT, glowA), hot ? 6f : 3.2f);
        float fl = Fx.burst(t, themeDropFlashAt, 640);
        if (fl < 1f) {
            float grow = 8f + 20f * Fx.outCubic(fl);
            bevel(c, r[0] - grow, r[1] - grow, r[2] + grow, r[3] + grow, cut + 6f, 0,
                    C.al(accent, (int) (210 * (1f - fl))), 3.4f);
        }
        int baseFill = hot ? C.al(C.mix(C.PANEL2, accent, 0.34f), 248) : C.al(C.lighten(C.PANEL2, 0.05f), 228);
        bevel(c, r[0], r[1], r[2], r[3], cut, baseFill,
                hot ? C.lighten(accent, 0.30f) : (has ? C.al(accent, 190) : C.al(C.LINE2, 230)), hot ? 3.4f : 1.8f);
        line(c, r[0] + cut + 6f, r[1] + 7f, r[0] + cut + 24f, r[1] + 7f, C.al(hot ? accent : C.LINE2, 155), 1.5f);
        line(c, r[2] - cut - 6f, r[3] - 7f, r[2] - cut - 24f, r[3] - 7f, C.al(hot ? accent : C.LINE2, 155), 1.5f);

        float sx = r[0] + 32f, sy = (r[1] + r[3]) / 2f;
        if (has) {
            ring(c, sx, sy, 13f, C.al(accent, 235), 2.2f);
            dot(c, sx, sy, 8.5f, fill);
        } else {
            ring(c, sx, sy, 13f, C.al(C.DIM, 225), 1.8f);
            dot(c, sx, sy, 3.2f + 1.2f * pulse, C.al(C.DIM, 190));
        }
        float w = r[2] - r[0];
        if (w < 430f) {
            textCShrink(c, "按住色块拖动至此", (r[0] + r[2]) / 2f, r[1] + 31f, 21f, 15f,
                    hot ? C.CREAM : C.al(C.CREAM, 240), Paint.Align.CENTER, true, w - 72f);
            textCShrink(c, "设置非驾驶状态主题色", (r[0] + r[2]) / 2f, r[1] + 56f, 21f, 15f,
                    hot ? C.CREAM : C.al(C.CREAM, 240), Paint.Align.CENTER, true, w - 24f);
        } else {
            textCShrink(c, "按住色块拖动至此设置非驾驶状态主题色", (r[0] + r[2]) / 2f, r[1] + 39f, 24f, 17f,
                    hot ? C.CREAM : C.al(C.CREAM, 242), Paint.Align.CENTER, true, w - 78f);
        }
        textMShrink(c, "DROP COLOUR · NON-PILOT THEME", (r[0] + r[2]) / 2f, r[3] - 13f, 11.5f, 8.5f,
                C.al(has ? accent : C.DIM, 225), Paint.Align.CENTER, true, w - 28f);
    }

    /** Ghost colour disc that follows the finger after a long press on a colour tile. */
    private void drawThemeGhost(Canvas c, long t) {
        if (!themeDragging || themePendingKey == null) return;
        int idx = themeIndex(themePendingKey);
        if (idx < 0) return;
        int accent = Theme.accentAt(idx), fill = Theme.fillAt(idx);
        float dia = !themeBtnR.isEmpty() ? (themeBtnR.get(0)[2] - themeBtnR.get(0)[0]) : 120f;
        float rad = Math.max(44f, Math.min(dia * 0.5f, 92f));
        float x = themeGhostX, y = themeGhostY;
        float pulse = 0.5f + 0.5f * Fx.wave(t, 900f, 0f);
        dot(c, x, y, rad + 12f + 4f * pulse, C.al(accent, (int) (26 + 18 * pulse)));
        dot(c, x, y, rad, C.al(fill, 150));
        ring(c, x, y, rad, C.al(C.lighten(accent, 0.28f), 240), 3.2f);
        ring(c, x, y, Math.max(2f, rad - 6f), C.al(accent, 110), 1.4f);
        ring(c, x, y, Math.max(1f, rad - 12f), C.al(C.CREAM, 42), 1f);
        arc(c, x, y, rad - 3f, -70f + 30f * pulse, 60f, C.al(C.CREAM, 190), 2.2f);
        if (themeDropHot) {
            dot(c, x, y, rad + 22f + 6f * pulse, C.al(accent, 34));
            ring(c, x, y, rad + 12f, C.al(C.lighten(accent, 0.35f), 160), 1.8f);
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
                ? (mode == MODE_PLAYER ? "玩家模式" : "载具模式")
                : (mode == MODE_SHIP ? "载具模式" : (mode == MODE_PLAYER ? "玩家模式" : (live ? "等待中" : "连接断开")));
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
        // 17.0.6Beta adjust (图2): 与正式版一致的游戏连接盒子（标题 + 状态/FPS + 右侧 4 根信号条 + 状态点），
        // 宽度 228（正式版 330 减去小队键 96 与间隔 6）。
        float l = teleR[0], tp = teleR[1], r = teleR[2], b = teleR[3];
        boolean pressed = K_LINK.equals(pressedKey) || overlay;
        float lw = r - l, lh = b - tp;
        String bs = s == null ? "none" : s.bridgeStatus;
        boolean live = "live".equals(bs);
        int col = live ? C.MINT : "auth_error".equals(bs) ? C.RED
                : (("stale".equals(bs) || "offline".equals(bs)) ? C.HOT : C.DIM);
        bevel(c, l, tp, r, b, 16f, pressed ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 215),
                pressed ? C.lighten(C.MINT, 0.2f) : C.al(C.LINE2, 215), pressed ? 2.6f : 1.6f);
        float u = clamp(lw / 226f, 0.88f, 1.28f);
        float tfs = Math.min(25f, 21f * u);
        textCShrink(c, Lang.t("游戏连接"), l + 14f, tp + lh * 0.44f, tfs, 14f, C.CREAM, Paint.Align.LEFT, true, lw - 68f);
        String sub;
        if (preview) sub = Lang.t("预览模式");
        else if (live) sub = perfSub(s);
        else sub = "auth_error".equals(bs) ? Lang.t("口令被拒") : (("stale".equals(bs) || "offline".equals(bs)) ? Lang.t("数据停更") : Lang.t("等待游戏"));
        textCShrink(c, sub, l + 14f, tp + lh * 0.80f, Math.min(17.5f, 15.5f * u), 9.5f,
                live || preview ? C.CREAM : C.al(C.DIM, 235), Paint.Align.LEFT, true, lw - 68f);
        // 信号条 + 状态点（同正式版盒子，仅按 228 宽缩放）
        float bu = Math.min(1.16f, u), bw2 = 6f * bu, bgap = 9f * bu;
        float sx = r - 12f - (3f * bgap + bw2), base = tp + lh * 0.42f;
        for (int i = 0; i < 4; i++) {
            float hh = (7f + i * 5.5f) * bu;
            if (live) {
                double ph = ((t / 620.0) + i * 0.22) % 1.0;
                hh *= 0.72f + 0.28f * (float) Math.abs(Math.sin(ph * Math.PI));
            }
            boolean on = live || preview || ("connecting".equals(bs) && i < 2);
            rr(c, sx + i * (bw2 + bgap), base - hh, sx + i * (bw2 + bgap) + bw2, base, 1.5f * bu,
                    C.al(on ? C.MINT : C.LINE2, on ? 235 : 120));
        }
        dot(c, r - 14f, tp + 20f, 3.6f * Math.min(1.2f, u), col);
    }

    /**
     * Notification stack. Collapsed: only the newest card is drawn — it fills the whole bar and slides in
     * from the top, so a new notification completely covers the previous one. Expanded: every card is
     * listed under the bar, newest first; a tap anywhere on the stack folds it back.
     */
    private void drawStarBar(Canvas c, long t) {
        float l = notifR[0], tp = notifR[1], r = notifR[2], b = notifR[3];
        Snapshot s = snap;
        int st = starState;
        boolean hasShip = s != null && (s.hasVehicle || s.seatOnly) && st != SB_PLAYER;
        String makerKey = hasShip ? Theme.detect(s.shipMaker, s.shipClass) : null;
        int accent = makerKey != null ? Theme.accentOf(makerKey) : C.MINT;
        int borderCol = accent;
        if (st == SB_MISSILE) borderCol = C.RED;
        else if (st == SB_BOOST && s != null && s.boostReserves < 0.25f) borderCol = C.ORANGE;

        int fill = C.al(C.mix(C.PANEL, C.BG, 0.62f), 248);
        bevel(c, l, tp, r, b, 16f, fill, C.al(borderCol, 210), 1.7f);
        float glow = Fx.wave(t, 2800f, 0f);
        int glowA = 16 + (int) (14 * glow);
        if (st == SB_MISSILE) glowA += (int) (44 * (0.5f + 0.5f * Fx.wave(t, 620f, 0f)));
        bevel(c, l - 2.5f, tp - 2.5f, r + 2.5f, b + 2.5f, 18f, 0, C.al(borderCol, glowA), 3.6f);

        c.save();
        c.clipRect(l + 2f, tp + 2f, r - 2f, b - 2f);
        // MERIDIAN-style state swap: the outgoing state glides up while fading, the incoming one rises in
        float p = Fx.smooth(clamp01((t - starStateAt) / 260f));
        if (starPrevState != st && p < 0.999f) drawStarContent(c, starPrevState, s, t, l, tp, r, b, 1f - p, -5f * p, makerKey);
        drawStarContent(c, st, s, t, l, tp, r, b, p, (1f - p) * 9f, makerKey);
        c.restore();

        drawStarHit(c, t, l, tp, r, b, borderCol);
        drawStarHitBand(c, t, borderCol);
    }

    private static String starEta(float sec) {
        int s = (int) Math.max(0f, Math.ceil(sec));
        return String.format(Locale.US, "%02d:%02d", s / 60, s % 60);
    }

    /** One 星动栏 state, drawn into the bar rect with an alpha / vertical offset for the swap. */
    private void drawStarContent(Canvas c, int state, Snapshot s, long t, float l, float tp, float r, float b,
                                 float alpha, float dy, String makerKey) {
        if (alpha <= 0.004f) return;
        boolean lay = layer(c, alpha);
        c.save();
        c.translate(0f, dy);
        float w = r - l, h = b - tp, cy = (tp + b) / 2f;
        int accent = makerKey != null ? Theme.accentOf(makerKey) : C.MINT;
        int hot = makerKey != null ? Theme.hotOf(makerKey) : C.HOT;
        float br = Fx.wave(t, 2400f, 0f);

        switch (state) {
            case SB_MAKER: {
                String en = Theme.enOf(makerKey).toUpperCase(Locale.US);
                String cn = Theme.cnOf(makerKey);
                // breathing accent rail on the left edge
                rr(c, l + 12f, tp + 18f, l + 18f, b - 18f, 3f, C.al(accent, (int) (160 + 80 * br)));
                float ox = l + 30f;
                boolean gv = isGroundVehicle(s);
                String gn = s != null && s.shipName != null ? s.shipName.replace("\n", " ").trim() : "";
                String head = gv ? (!gn.isEmpty() ? gn.toUpperCase(Locale.US) + "  ·  VEHICLE"
                        : "载具制造商  ·  VEHICLE MAKER")
                        : "飞船制造商  ·  SHIP MANUFACTURER";
                if (gv) textCShrink(c, head, ox, tp + 25f, 11.5f, 8.5f, C.al(C.DIM, 230), Paint.Align.LEFT, true, Math.max(70f, w - 196f));
                else textC(c, head, ox, tp + 25f, 11.5f, C.al(C.DIM, 230), Paint.Align.LEFT, true);
                textC(c, cn, r - 22f, tp + 25f, 12f, C.al(C.mix(accent, C.CREAM, 0.35f), 238), Paint.Align.RIGHT, true);
                float maxW = Math.max(80f, w - 152f);
                float fs = Math.min(38f, fitSize(en, 38f, 17f, true, true, maxW));
                float tw = measure(en, fs, true, true);
                float by = tp + 68f;
                textC(c, en, ox, by, fs, C.al(C.mix(C.CREAM, accent, 0.22f), 246), Paint.Align.LEFT, true);
                // MERIDIAN loop: a light band sweeps across the builder name every 3.3 s
                float cyc = Fx.frac((double) t / 3300.0);
                if (cyc > 0.18f && cyc < 0.50f) {
                    float sw = Fx.smooth(clamp01((cyc - 0.18f) / 0.32f));
                    float bandW = Math.max(56f, tw * 0.16f);
                    float bx = ox - bandW + (tw + bandW * 2f) * sw;
                    float cl = Math.max(ox, bx - bandW * 0.5f), cr = Math.min(ox + tw, bx + bandW * 0.5f);
                    if (cr > cl) {
                        c.save(); c.clipRect(cl, by - fs * 0.95f, cr, by + fs * 0.30f);
                        textC(c, en, ox, by, fs, C.al(C.lighten(C.CREAM, 0.7f), 232), Paint.Align.LEFT, true);
                        c.restore();
                    }
                }
                // underline grows with the breath; a spark keeps travelling along it
                float uw = Math.min(maxW, tw + 6f);
                line(c, ox, b - 15f, ox + uw * (0.72f + 0.28f * br), b - 15f, C.al(accent, 150), 1.6f);
                dot(c, ox + uw * Fx.frac((double) t / 2600.0), b - 15f, 2.6f, C.al(hot, 240));
                // brand monogram chip on the right
                float cw = 88f, ch = 38f;
                float chx = r - 20f - cw, chy = tp + 37f;
                bevel(c, chx, chy, chx + cw, chy + ch, 10f, C.al(C.BG, 185), C.al(accent, 175), 1.4f);
                textC(c, makerKey, chx + cw / 2f, chy + ch / 2f + 6.5f, 19f, C.al(C.lighten(accent, 0.15f), 250), Paint.Align.CENTER, true);
                break;
            }
            case SB_QUANTUM: {
                String dest = s != null && s.qDest != null && !s.qDest.trim().isEmpty() ? s.qDest.trim() : "跃迁中";
                float progRaw;
                if (starQTotal > 0.05f && s != null && s.hasEta) progRaw = clamp01(1f - s.eta / starQTotal);
                else progRaw = clamp01((t - starQAt) / 30000f) * 0.9f;
                starQProgTw.set(progRaw, t, 320);
                float prog = clamp01(starQProgTw.sample(t));
                textC(c, "量子跃迁  ·  QUANTUM JUMP", l + 26f, tp + 25f, 11.5f, C.al(C.DIM, 230), Paint.Align.LEFT, true);
                String ds = "→ " + dest;
                float dmax = Math.max(80f, w - 246f);
                float dfs = Math.min(32f, fitSize(ds, 32f, 17f, true, true, dmax));
                textC(c, ds, l + 26f, tp + 60f, dfs, C.al(C.CREAM, 246), Paint.Align.LEFT, true);
                textC(c, "预计到达  ETA", r - 26f, tp + 25f, 11.5f, C.al(C.DIM, 230), Paint.Align.RIGHT, true);
                textC(c, s != null && s.hasEta ? starEta(s.eta) : "--:--", r - 26f, tp + 58f, 27f, C.al(C.mix(accent, C.CREAM, 0.25f), 248), Paint.Align.RIGHT, true);
                float bx0 = l + 26f, bx1 = r - 26f, bw = bx1 - bx0, pby = b - 25f, ph = 8f;
                rr(c, bx0, pby, bx1, pby + ph, 4f, C.al(C.BG, 232));
                rrS(c, bx0, pby, bx1, pby + ph, 4f, C.al(C.LINE2, 190), 1.2f);
                float hx = bx0 + bw * prog;
                if (hx > bx0 + 1f) {
                    rr(c, bx0, pby, hx, pby + ph, 4f, C.al(C.mix(accent, C.CREAM, 0.20f), 240));
                    rr(c, Math.max(bx0, hx - 26f), pby, hx, pby + ph, 4f, C.al(C.lighten(accent, 0.55f), 232));
                }
                // scanning shimmer inside the filled part (real-time position feel)
                float sw = Fx.frac((double) t / 1600.0), sx0 = bx0 + sw * bw;
                for (int k = 0; k < 5; k++) {
                    float xx = sx0 + k * 3f;
                    if (xx > bx0 && xx < hx) line(c, xx, pby - 2f, xx, pby + ph + 2f, C.al(C.CREAM, 92 - k * 16), 1.6f);
                }
                dot(c, bx0, pby + ph / 2f, 4.2f, C.al(C.DIM, 240));
                float ep = 0.5f + 0.5f * Fx.wave(t, 1200f, 0f);
                ring(c, bx1, pby + ph / 2f, 4f + 3.2f * ep, C.al(accent, (int) (165 - 120 * ep)), 1.6f);
                dot(c, bx1, pby + ph / 2f, 3.6f, C.al(accent, 250));
                // ship marker riding the bar
                dot(c, hx, pby + ph / 2f, 6.8f, C.al(C.BG, 255));
                ring(c, hx, pby + ph / 2f, 5.4f, C.al(C.CREAM, 250), 2f);
                textC(c, "起点", bx0, b - 6f, 9.5f, C.al(C.DIM, 215), Paint.Align.LEFT, false);
                textC(c, "终点", bx1, b - 6f, 9.5f, C.al(C.DIM, 215), Paint.Align.RIGHT, false);
                break;
            }
            case SB_LANDING: {
                boolean landed = s != null && s.isLanded;
                boolean hasAlt = s != null && s.hasRadarAlt;
                float alt = landed ? 0f : (hasAlt ? Math.max(0f, s.radarAlt) : 0f);
                // 17.0.0 final: the left side mirrors the gear readout on the right — one prominent
                // line in the same size / baseline / pulse, full text 距接触面距离：xxM.
                String apre = "距接触面距离：";
                String alts = landed ? "0M" : (hasAlt ? String.format(Locale.US, "%.0fM", alt) : "--M");
                float apulse = landed ? 1f : 0.82f + 0.18f * Fx.wave(t, 900f, 0f);
                float amax = Math.max(150f, w * 0.36f);
                float afs = fitSize(apre + alts, 34f, 18f, true, true, amax);
                afs = Math.min(afs, h * 0.42f);
                float apw = measure(apre, afs, true, true), avw = measure(alts, afs, true, true);
                float ax = l + 24f, ay = tp + h * 0.62f;
                textC(c, apre, ax, ay, afs, C.al(C.CREAM, 242), Paint.Align.LEFT, true);
                textC(c, alts, ax + apw, ay, afs, C.al(accent, (int) (250 * apulse)), Paint.Align.LEFT, true);
                textC(c, landed ? "已着陆  ·  LANDED" : "雷达高度  ·  RADAR ALT", ax, tp + h * 0.87f, Math.min(12.5f, h * 0.15f),
                        C.al(C.mix(accent, C.CREAM, 0.30f), 230), Paint.Align.LEFT, true);
                // Prominent gear status across the middle / centre-right: 起落架状态：展开 / 收回
                String g = s != null && s.gear != null ? s.gear.toUpperCase(Locale.US) : "";
                String gtxt, gsub; int gcol; float pulse = 0.82f + 0.18f * Fx.wave(t, 900f, 0f);
                if (g.contains("DEPLOYING")) { gtxt = "展开"; gsub = "展开中  ·  DEPLOYING"; gcol = C.LIME; }
                else if (g.contains("DEPLOYED")) { gtxt = "展开"; gsub = "已放下  ·  DEPLOYED"; gcol = C.LIME; }
                else if (g.contains("RETRACTING")) { gtxt = "收回"; gsub = "收回中  ·  RETRACTING"; gcol = C.ORANGE; }
                else if (g.contains("RETRACTED")) { gtxt = "收回"; gsub = "已收起  ·  RETRACTED"; gcol = C.ORANGE; }
                else { gtxt = "—"; gsub = "状态未知  ·  UNKNOWN"; gcol = C.DIM; pulse = 1f; }
                String pre = "起落架状态：";
                float gmax = Math.max(140f, w * 0.36f);
                float gfs = fitSize(pre + gtxt, 34f, 19f, true, true, gmax);
                float pw = measure(pre, gfs, true, true), vw = measure(gtxt, gfs, true, true);
                float gx = r - 24f - (pw + vw), gy = tp + h * 0.62f;   // hug the right edge
                textC(c, pre, gx, gy, gfs, C.al(C.CREAM, 242), Paint.Align.LEFT, true);
                textC(c, gtxt, gx + pw, gy, gfs, C.al(gcol, (int) (250 * pulse)), Paint.Align.LEFT, true);
                textC(c, gsub, r - 24f, tp + h * 0.87f, Math.min(12.5f, h * 0.15f), C.al(C.mix(gcol, C.CREAM, 0.30f), 230), Paint.Align.RIGHT, true);
                // centre gap gets the same dim breathing STARBOX mark as player mode when there is room
                float leftEnd = ax + apw + avw;
                if (gx - leftEnd > 140f) {
                    float cxk = (l + r) / 2f, br2 = 0.5f + 0.5f * Fx.wave(t, 2600f, 0f);
                    float cfs = Math.min(20f, Math.max(13f, w * 0.022f));
                    int ccol = C.al(C.mix(accent, C.DIM, 0.45f), (int) (72 + 78 * br2));
                    textC(c, "STARBOX", cxk, cy + 4f, cfs, ccol, Paint.Align.CENTER, true);
                    float hw2 = Math.max(24f, measure("STARBOX", cfs, true, true) * 0.5f + 8f + 4f * br2);
                    line(c, cxk - hw2, tp + 22f, cxk + hw2, tp + 22f, C.al(accent, (int) (34 + 40 * br2)), 1.2f);
                    line(c, cxk - hw2, b - 18f, cxk + hw2, b - 18f, C.al(accent, (int) (34 + 40 * br2)), 1.2f);
                    dot(c, cxk, tp + 22f, 1.8f + 1.0f * br2, C.al(accent, (int) (90 + 90 * br2)));
                }
                break;
            }
            case SB_BOOST: {
                float res = s != null && s.hasBoost ? clamp01(s.boostReserves) : 0f;
                starBoostTw.set(res, t, 190);
                float val = clamp01(starBoostTw.sample(t));
                boolean low = res < 0.25f;
                int bcol = low ? C.ORANGE : accent;
                float pulse = low ? (0.55f + 0.45f * Fx.wave(t, 520f, 0f)) : 1f;
                textC(c, "加力  ·  BOOST", l + 26f, tp + 27f, 13.5f, C.al(low ? C.ORANGE : C.DIM, 238), Paint.Align.LEFT, true);
                textC(c, String.format(Locale.US, "%d%%", Math.round(res * 100f)), r - 26f, tp + 34f, 25f,
                        C.al(low ? C.lighten(C.ORANGE, 0.25f) : C.CREAM, 250), Paint.Align.RIGHT, true);
                float bx0 = l + 26f, bx1 = r - 26f, pby = tp + 48f, ph = 22f;
                rr(c, bx0, pby, bx1, pby + ph, 6f, C.al(C.BG, 230));
                rrS(c, bx0, pby, bx1, pby + ph, 6f, C.al(C.mix(bcol, C.LINE2, 0.4f), 205), 1.4f);
                float hx = bx0 + (bx1 - bx0) * val;
                if (hx > bx0 + 1f) {
                    rr(c, bx0, pby, hx, pby + ph, 6f, C.al(C.mix(bcol, C.BG, 0.12f), (int) (195 + 50 * pulse)));
                    rr(c, Math.max(bx0, hx - 30f), pby, hx, pby + ph, 6f, C.al(C.lighten(bcol, 0.55f), 236));
                    c.save(); c.clipRect(bx0, pby, hx, pby + ph);
                    float off = (float) (Fx.frac((double) t / 700.0) * 24f);
                    for (float sx = bx0 - 40f + off; sx < hx; sx += 24f) line(c, sx, pby + ph, sx + 14f, pby, C.al(C.BG, 72), 4f);
                    c.restore();
                }
                for (int i = 1; i < 10; i++) {
                    float tx = bx0 + (bx1 - bx0) * i / 10f;
                    line(c, tx, pby - 3f, tx, pby + ph + 3f, C.al(C.LINE2, 125), 1.2f);
                }
                dot(c, hx, pby + ph / 2f, 5.8f, C.al(C.BG, 255));
                ring(c, hx, pby + ph / 2f, 5.0f, C.al(C.lighten(bcol, 0.5f), 250), 2f);
                if (low) textC(c, "加力不足", r - 26f, b - 7f, 10.5f, C.al(C.ORANGE, (int) (175 + 75 * pulse)), Paint.Align.RIGHT, true);
                break;
            }
            case SB_MISSILE: {
                float strobe = 0.5f + 0.5f * Fx.wave(t, 520f, 0f);
                float pulse = 0.6f + 0.4f * Fx.wave(t, 900f, 0f);
                bevel(c, l + 3f, tp + 3f, r - 3f, b - 3f, 14f, C.al(C.RED, (int) (22 + 24 * strobe)), 0, 0f);
                // scrolling hazard stripes (clipped to the bar interior)
                c.save(); c.clipRect(l + 18f, tp + 12f, r - 18f, b - 12f);
                float off = (float) (Fx.frac((double) t / 900.0) * 34f);
                for (float sx = l - 60f + off; sx < r + 60f; sx += 34f) {
                    line(c, sx, b, sx + 26f, tp, C.al(C.RED, 26), 8f);
                }
                c.restore();
                brackets(c, l + 14f, tp + 12f, r - 14f, b - 12f, 24f, C.al(C.RED, (int) (130 + 110 * pulse)), 2.2f);
                float tx = l + 56f, ty = cy;
                float tw = 25f + 2.4f * strobe;
                int wc = C.al(C.lighten(C.RED, 0.35f), 250);
                line(c, tx - tw * 0.55f, ty + tw * 0.48f, tx, ty - tw * 0.52f, wc, 3.2f);
                line(c, tx, ty - tw * 0.52f, tx + tw * 0.55f, ty + tw * 0.48f, wc, 3.2f);
                line(c, tx - tw * 0.55f, ty + tw * 0.48f, tx + tw * 0.55f, ty + tw * 0.48f, wc, 3.2f);
                line(c, tx, ty - tw * 0.16f, tx, ty + tw * 0.16f, wc, 3f);
                dot(c, tx, ty + tw * 0.33f, 2.0f, wc);
                float avail = Math.max(100f, w - 220f);
                float fs = Math.min(44f, fitSize("导弹预警", 44f, 20f, true, true, avail));
                textC(c, "导弹预警", l + 92f, tp + 61f, fs, C.al(C.lighten(C.RED, 0.30f + 0.20f * strobe), 250), Paint.Align.LEFT, true);
                float efs = Math.min(17f, Math.max(10f, w * 0.027f));
                textC(c, "MISSILE WARNING", r - 28f, tp + 43f, efs, C.al(C.lighten(C.RED, 0.45f), 238), Paint.Align.RIGHT, true);
                float ba = 0.4f + 0.6f * (Fx.frac((double) t / 700.0) < 0.5 ? 1f : 0.35f);
                textC(c, "导弹来袭  ·  立即规避", r - 28f, tp + 67f, 11.5f,
                        C.al(C.mix(C.RED, C.CREAM, 0.25f), (int) (235 * ba)), Paint.Align.RIGHT, true);
                break;
            }
            case SB_PLAYER: {
                String loc = s != null && s.locName != null && !s.locName.trim().isEmpty() ? s.locName.trim() : "位置未知";
                String pname = s != null && s.playerName != null && !s.playerName.trim().isEmpty() ? s.playerName.trim() : "玩家";
                float cx = (l + r) / 2f;
                float cfs = Math.min(19f, Math.max(12f, w * 0.022f));
                float markHalf = measureRaw("STARBOX", cfs, true, true) * 0.5f + 8f;
                float centerKeep = Math.max(markHalf + 14f, Math.min(66f, w * 0.085f));
                float leftX = l + 30f, rightX = r - 30f;
                float sideMax = Math.max(118f, cx - centerKeep - leftX);
                float rightMax = Math.max(110f, rightX - (cx + centerKeep));
                // 17.0.0 final: split a bilingual location (中文站名 + English name) into two
                // large stacked lines instead of shrinking one long line to ~13sp. The main line
                // targets ~3x the old size; short addresses (Area18 …) still use a single big line.
                String cnPart = loc, enPart = "";
                boolean hasCjk = false;
                for (int i = 0; i < loc.length(); i++) {
                    char ch = loc.charAt(i);
                    if (ch >= 0x3400 && ch <= 0x9FFF) { hasCjk = true; break; }
                }
                if (hasCjk) {
                    boolean seenCjk = false, split = false;
                    for (int i = 0; i < loc.length(); i++) {
                        char ch = loc.charAt(i);
                        if (ch >= 0x3400 && ch <= 0x9FFF) { seenCjk = true; continue; }
                        if (seenCjk && !split && ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z'))) {
                            cnPart = loc.substring(0, i).trim();
                            enPart = loc.substring(i).trim();
                            split = true;
                            break;
                        }
                    }
                }
                boolean stacked = !enPart.isEmpty() && cnPart.length() > 0 && !cnPart.equals(loc);
                // ---- left: current location, prominent
                rr(c, l + 12f, tp + 18f, l + 18f, b - 18f, 3f, C.al(accent, (int) (150 + 70 * br)));
                textC(c, "当前位置  ·  CURRENT LOCATION", leftX, tp + 23f, 10.5f, C.al(C.DIM, 225), Paint.Align.LEFT, true);
                float lsz, ltw, lby;
                float mainMaxW;
                if (stacked) {
                    lsz = fitSize(cnPart, 38f, 18f, true, false, sideMax);
                    float esz = fitSize(enPart, 21f, 11f, true, false, sideMax);
                    lby = tp + 56f;
                    textC(c, cnPart, leftX, lby, lsz, C.al(C.CREAM, 246), Paint.Align.LEFT, false);
                    textC(c, enPart, leftX, tp + 81f, esz, C.al(C.mix(C.CREAM, accent, 0.25f), 232), Paint.Align.LEFT, false);
                    ltw = Math.max(measure(cnPart, lsz, true, false), measure(enPart, esz, true, false));
                    mainMaxW = measure(cnPart, lsz, true, false);
                } else {
                    lsz = fitSize(loc, 38f, 16f, true, false, sideMax);
                    lby = tp + 65f;
                    textC(c, loc, leftX, lby, lsz, C.al(C.CREAM, 246), Paint.Align.LEFT, false);
                    ltw = measure(loc, lsz, true, false);
                    mainMaxW = ltw;
                }
                ltw = Math.min(sideMax, ltw);
                float uy = b - 13f;
                rr(c, leftX, uy - 1f, leftX + ltw * (0.72f + 0.28f * br), uy + 1f, 1f, C.al(accent, 150));
                dot(c, leftX + ltw * Fx.frac((double) t / 2600.0), uy, 2.6f, C.al(hot, 240));
                float cyc = Fx.frac((double) t / 3300.0);
                if (cyc > 0.18f && cyc < 0.50f && mainMaxW > 1f) {
                    float sw = Fx.smooth(clamp01((cyc - 0.18f) / 0.32f));
                    float bandW = Math.max(50f, mainMaxW * 0.16f), bx = leftX - bandW + (mainMaxW + bandW * 2f) * sw;
                    float cl = Math.max(leftX, bx - bandW * 0.5f), cr2 = Math.min(leftX + mainMaxW, bx + bandW * 0.5f);
                    if (cr2 > cl) {
                        c.save(); c.clipRect(cl, lby - lsz * 0.95f, cr2, lby + lsz * 0.30f);
                        textC(c, cnPart, leftX, lby, lsz, C.al(C.lighten(C.CREAM, 0.7f), 234), Paint.Align.LEFT, false);
                        c.restore();
                    }
                }
                // ---- right: player name, same prominence / typographic format as the location
                textC(c, "玩家  ·  PILOT", rightX, tp + 23f, 10.5f, C.al(C.DIM, 225), Paint.Align.RIGHT, true);
                float rsz = fitSize(pname, 38f, 16f, true, false, rightMax);
                float rby = tp + 65f;
                textC(c, pname, rightX, rby, rsz, C.al(C.CREAM, 246), Paint.Align.RIGHT, false);
                float rtw = Math.min(rightMax, measure(pname, rsz, true, false));
                rr(c, rightX - rtw * (0.72f + 0.28f * br), uy - 1f, rightX, uy + 1f, 1f, C.al(accent, 150));
                dot(c, rightX - rtw * Fx.frac((double) t / 2600.0), uy, 2.6f, C.al(hot, 240));
                if (cyc > 0.18f && cyc < 0.50f && rtw > 1f) {
                    float sw = Fx.smooth(clamp01((cyc - 0.18f) / 0.32f));
                    float bandW = Math.max(50f, rtw * 0.16f), bx = rightX + bandW - (rtw + bandW * 2f) * sw;
                    float cl = Math.max(rightX - rtw, bx - bandW * 0.5f), cr2 = Math.min(rightX, bx + bandW * 0.5f);
                    if (cr2 > cl) {
                        c.save(); c.clipRect(cl, rby - rsz * 0.95f, cr2, rby + rsz * 0.30f);
                        textC(c, pname, rightX, rby, rsz, C.al(C.lighten(C.CREAM, 0.7f), 234), Paint.Align.RIGHT, false);
                        c.restore();
                    }
                }
                // ---- centre: small, dim, breathing STARBOX mark
                float br2 = 0.5f + 0.5f * Fx.wave(t, 2600f, 0f);
                int ccol = C.al(C.mix(accent, C.DIM, 0.45f), (int) (72 + 78 * br2));
                textC(c, "STARBOX", cx, cy + 4f, cfs, ccol, Paint.Align.CENTER, true);
                float hw2 = Math.max(22f, markHalf + 4f * br2);
                line(c, cx - hw2, tp + 22f, cx + hw2, tp + 22f, C.al(accent, (int) (34 + 40 * br2)), 1.2f);
                line(c, cx - hw2, b - 18f, cx + hw2, b - 18f, C.al(accent, (int) (34 + 40 * br2)), 1.2f);
                dot(c, cx, tp + 22f, 1.8f + 1.0f * br2, C.al(accent, (int) (90 + 90 * br2)));
                break;
            }
            case SB_IDLE:
            default: {
                rr(c, l + 12f, tp + 18f, l + 18f, b - 18f, 3f, C.al(accent, (int) (150 + 70 * br)));
                textC(c, "星动栏  ·  STAR BAR", l + 30f, tp + 25f, 11.5f, C.al(C.DIM, 230), Paint.Align.LEFT, true);
                float fsz = Math.min(36f, fitSize("STARBOX", 36f, 18f, true, true, Math.max(90f, w - 170f)));
                textC(c, "STARBOX", l + 30f, tp + 63f, fsz, C.al(C.CREAM, 242), Paint.Align.LEFT, true);
                float tw = measure("STARBOX", fsz, true, true);
                float cyc = Fx.frac((double) t / 3300.0);
                if (cyc > 0.18f && cyc < 0.50f) {
                    float sw = Fx.smooth(clamp01((cyc - 0.18f) / 0.32f));
                    float bandW = Math.max(50f, tw * 0.16f), bx = l + 30f - bandW + (tw + bandW * 2f) * sw;
                    float cl = Math.max(l + 30f, bx - bandW * 0.5f), cr = Math.min(l + 30f + tw, bx + bandW * 0.5f);
                    if (cr > cl) {
                        c.save(); c.clipRect(cl, tp + 63f - fsz * 0.95f, cr, tp + 63f + fsz * 0.30f);
                        textC(c, "STARBOX", l + 30f, tp + 63f, fsz, C.al(C.lighten(C.CREAM, 0.7f), 232), Paint.Align.LEFT, true);
                        c.restore();
                    }
                }
                for (int i = 0; i < 3; i++) {
                    float hh = 7f + 17f * Fx.wave(t + i * 210L, 1500f, 0f);
                    float dx = r - 74f + i * 17f;
                    rr(c, dx, cy + 14f - hh, dx + 9f, cy + 14f, 3f, C.al(accent, 185));
                }
                break;
            }
        }
        c.restore();
        if (lay) c.restore();
    }

    /** One flash per hit on top of whatever the 星动栏 is showing: shield = border accent, hull = pale red. */
    private void drawStarHit(Canvas c, long t, float l, float tp, float r, float b, int borderCol) {
        float hs = starShieldHitAt > 0L ? 1f - clamp01((t - starShieldHitAt) / 460f) : 0f;
        if (hs > 0.001f && hs < 1f) {
            float e = Fx.outCubic(hs);
            int col = C.lighten(borderCol, 0.4f);
            bevel(c, l - 2.5f, tp - 2.5f, r + 2.5f, b + 2.5f, 18f, 0, C.al(col, (int) (72 * e)), 9f);
            bevel(c, l, tp, r, b, 16f, 0, C.al(C.lighten(col, 0.25f), (int) (238 * e)), 2f + 2.6f * e);
        }
        float hh = starHullHitAt > 0L ? 1f - clamp01((t - starHullHitAt) / 460f) : 0f;
        if (hh > 0.001f && hh < 1f) {
            float e = Fx.outCubic(hh);
            int pale = 0xFFFFC9C9;
            bevel(c, l, tp, r, b, 16f, C.al(pale, (int) (48 * e)), 0, 0f);
            bevel(c, l - 2.5f, tp - 2.5f, r + 2.5f, b + 2.5f, 18f, 0, C.al(pale, (int) (86 * e)), 9f);
            bevel(c, l, tp, r, b, 16f, 0, C.al(pale, (int) (240 * e)), 2f + 2.6f * e);
        }
    }

    /** Subtle in-app alert light band sweeping across the screen once per hit. */
    private void drawStarHitBand(Canvas c, long t, int borderCol) {
        boolean hull = starHullHitAt >= starShieldHitAt;
        long at = hull ? starHullHitAt : starShieldHitAt;
        if (at <= 0L) return;
        float p = (t - at) / 560f;
        if (p < 0f || p >= 1f) return;
        float e = 1f - Fx.outCubic(p);
        int col = hull ? 0xFFFFC9C9 : C.lighten(borderCol, 0.35f);
        float bw = W * 0.30f;
        float bx = -bw * 0.5f + (W + bw) * Fx.outCubic(p);
        // soft horizontal light band: three nested slabs approximate a gradient without shaders
        float bh = DH * 0.30f;
        float x0 = bx - bw * 0.5f, x1 = bx + bw * 0.5f;
        rr(c, x0, 0f, x1, bh, 0f, C.al(col, (int) (14 * e)));
        rr(c, x0 + bw * 0.18f, 0f, x1 - bw * 0.18f, bh, 0f, C.al(col, (int) (18 * e)));
        rr(c, x0 + bw * 0.34f, 0f, x1 - bw * 0.34f, bh, 0f, C.al(col, (int) (22 * e)));
        // faint app-wide frame in the same flash colour (very light, one pulse)
        int fc = C.al(col, (int) (52 * e));
        c.drawRect(0f, 0f, W, 3f, edgePaint(fc));
        c.drawRect(0f, DH - 3f, W, DH, edgePaint(fc));
        c.drawRect(0f, 0f, 3f, DH, edgePaint(fc));
        c.drawRect(W - 3f, 0f, W, DH, edgePaint(fc));
    }

    private Paint edgeP = null;
    private Paint edgePaint(int color) {
        if (edgeP == null) { edgeP = new Paint(); edgeP.setStyle(Paint.Style.FILL); }
        edgeP.setColor(color);
        return edgeP;
    }

    /** Small-text failure bubble under the 星动栏; the only notification-like element left. */
    private void drawStarFail(Canvas c, long t, float l, float b, float r) {
        if (failAt <= 0L || failMsg == null || failMsg.isEmpty()) return;
        long age = t - failAt;
        final long dur = 3400L;
        if (age < 0L || age >= dur) { failAt = 0L; return; }
        float a = Fx.smooth(clamp01(age / 160f)) * (1f - Fx.smooth(clamp01((age - (dur - 320f)) / 320f)));
        if (a <= 0.004f) return;
        boolean lay = layer(c, a);
        int col = failInfo ? C.MINT : C.RED;
        float fs = 14.5f;
        float maxText = Math.max(80f, (r - l) - 64f);
        float tw = Math.min(maxText, measure(failMsg, fs, false, false));
        float bw = Math.min(r - l, tw + 58f);
        float bh = 36f;
        float x0 = l + ((r - l) - bw) / 2f;
        float y0 = b + 8f + (1f - Fx.outCubic(clamp01(age / 200f))) * 5f;
        bevel(c, x0, y0, x0 + bw, y0 + bh, 10f, C.al(C.mix(C.PANEL, C.BG, 0.35f), 244), C.al(col, 190), 1.4f);
        dot(c, x0 + 16f, y0 + bh / 2f, 4f, C.al(col, 245));
        textMShrink(c, failMsg, x0 + 28f, y0 + bh / 2f + 5f, fs, 10.5f,
                C.al(C.mix(col, C.CREAM, 0.38f), 242), Paint.Align.LEFT, false, bw - 42f);
        if (lay) c.restore();
    }

    private void drawNotifCard(Canvas c, Notif.Item it, float l, float tp, float r, float b, boolean pressed, boolean newest) {
        int col = levelColor(it.level);
        int fill = C.al(C.mix(C.PANEL2, C.BG, newest ? 0.10f : 0.38f), 252);
        // StarBoxVM: the newest card breathes a soft outer glow and flashes once as it lands
        if (newest) {
            long tn = now();
            float np = Fx.burst(tn, it.at, 560);
            float gl = Fx.wave(tn, 2400f, 0f);
            int ga = (int) (24 + 26 * gl + 150 * (1f - Fx.outCubic(np)));
            bevel(c, l - 3f, tp - 3f, r + 3f, b + 3f, 18f, 0, C.al(col, Math.min(230, ga)), 5f + 2f * (1f - np));
        }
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
    /**
     * StarBoxVM: chevrons that light up one after another along the travel direction (MERIDIAN's
     * staged pulses). {@code periodMs} is the time for one pulse to travel the whole run; the
     * chevron shape and position never move, only opacity pulses — so the glyph stays crisp and
     * the hit box is untouched.
     */
    private void chevronsFlow(Canvas c, float cx, float cy, int dir, int count, float size, int color, float sw, long t, float periodMs) {
        float gap = size * 1.28f;
        float span = (count - 1) * gap + size;
        float tip0 = dir < 0 ? cx - span / 2f : cx + span / 2f;
        Path p = fxPath;
        for (int k = 0; k < count; k++) {
            // travel runs from the back chevron to the leading one
            float order = (span - Math.abs(k * gap)) / span;   // 0 at trailing chevron .. 1 at leading chevron
            float ph = Fx.frac((double) t / periodMs - order * 0.55 + 1.0);
            float pulse = Fx.bump(ph, 0.52f, 0.20f);
            float a = 0.34f + 0.66f * pulse;
            int col = C.mix(color, C.lighten(color, 0.75f), 0.55f * pulse);
            sp.reset(); sp.setAntiAlias(true); sp.setStyle(Paint.Style.STROKE);
            sp.setColor(C.al(col, (int) (255 * a)));
            sp.setStrokeWidth(sw); sp.setStrokeCap(Paint.Cap.ROUND); sp.setStrokeJoin(Paint.Join.ROUND);
            float tip = tip0 - dir * (k * gap);
            p.reset();
            if (dir < 0) { p.moveTo(tip + size, cy - size); p.lineTo(tip, cy); p.lineTo(tip + size, cy + size); }
            else { p.moveTo(tip - size, cy - size); p.lineTo(tip, cy); p.lineTo(tip - size, cy + size); }
            c.drawPath(p, sp);
        }
    }

    private void drawArrows(Canvas c, long t, int md, int pg, int pp) {
        int pages = md == MODE_PLAYER ? playerPages() : PAGES;
        int cur = md == MODE_PLAYER ? pp : pg;
        // pages wrap around in both directions: last → first on 下一页, first → last on 上一页
        drawArrow(c, prevR, -1, K_PREV.equals(pressedKey), false, t);
        drawArrow(c, nextR, 1, K_NEXT.equals(pressedKey), false, t);
    }

    private void drawArrow(Canvas c, float[] r, int dir, boolean pressed, boolean edge, long t) {
        float l = r[0], tp = r[1], rt = r[2], b = r[3];
        float h = b - tp, w = rt - l;
        float cut = Math.min(22f, h * 0.2f), slant = Math.min(30f, w * 0.2f);
        // 17.0.0 final: pressed state only shifts the fill + chevron tone. No brighter border, no
        // ripple outline — users read the old bright stroke / expanding inner box as a white flash.
        int fill = pressed ? C.mix(C.BG, C.PANEL2, 0.45f) : C.al(C.BG, 235);
        int stroke = edge ? C.al(C.LINE2, 110) : C.al(C.SKY, pressed ? 170 : 215);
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
        sp.setStrokeWidth(2.2f); sp.setStrokeJoin(Paint.Join.ROUND);
        c.drawPath(p, sp);

        int tick = edge ? C.al(C.DIM2, 150) : C.al(C.SKY, 190);
        line(c, l + cut + 8f, tp + 9f, l + cut + 34f, tp + 9f, tick, 2f);
        line(c, rt - cut - 8f, b - 9f, rt - cut - 34f, b - 9f, tick, 2f);
        float size = Math.min(h * 0.17f, w * 0.10f);
        // StarBoxVM: chevrons pulse along the direction of travel; pressing speeds the pulse up
        chevronsFlow(c, (l + rt) / 2f + (dir < 0 ? -slant * 0.25f : slant * 0.25f), (tp + b) / 2f, dir, 3, size, chev,
                Math.max(4f, size * 0.34f), t, pressed ? 520f : 1500f);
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
    // ---- re-seat power recall
    private static String pilotShipKey(Snapshot s) {
        if (s == null) return "";
        return ((s.shipClass == null ? "" : s.shipClass) + "|" + (s.shipName == null ? "" : s.shipName))
                .trim().toLowerCase(Locale.US);
    }
    private boolean isPilotSeatSpaceship(Snapshot s) {
        if (s == null || !s.hasVehicle || s.groundSynthetic || !s.hasActor || !s.seated() || isGroundVehicle(s)) return false;
        String role = s.crewRole == null ? "" : s.crewRole.toUpperCase(Locale.US);
        String seat = s.seatName == null ? "" : s.seatName.toLowerCase(Locale.US);
        if (role.contains("GUNNER") || seat.contains("turret")) return false;
        if (role.contains("PILOT") || seat.contains("pilot") || seat.contains("driver")) return true;
        return role.isEmpty() && seat.isEmpty();
    }
    private static int shipSubOnCount(Snapshot s) {
        String[] sub = {s.annThr, s.annWpn, s.annShld, s.annCool, s.annQdrv, s.annRadr};
        int n = 0;
        for (String raw : sub) {
            String v = raw == null ? "" : raw.trim().toUpperCase(Locale.US);
            if (!v.isEmpty() && !v.contains("UNSPECIFIED") && !v.contains("OFF")) n++;
        }
        return n;
    }
    private static String shipPowerSig(Snapshot s) {
        String an = (s.annPwr == null ? "" : s.annPwr.toUpperCase(Locale.US)) + ","
                + (s.annThr == null ? "" : s.annThr.toUpperCase(Locale.US)) + ","
                + (s.annWpn == null ? "" : s.annWpn.toUpperCase(Locale.US)) + ","
                + (s.annShld == null ? "" : s.annShld.toUpperCase(Locale.US)) + ","
                + (s.annCool == null ? "" : s.annCool.toUpperCase(Locale.US)) + ","
                + (s.annQdrv == null ? "" : s.annQdrv.toUpperCase(Locale.US)) + ","
                + (s.annRadr == null ? "" : s.annRadr.toUpperCase(Locale.US));
        String pw = (s.pwPwr ? "1" : "0") + (s.pwWpn ? "1" : "0") + (s.pwThr ? "1" : "0")
                + (s.pwShld ? "1" : "0") + (s.pwCool ? "1" : "0") + (s.pwQdrv ? "1" : "0")
                + (s.pwRadr ? "1" : "0") + (s.pwLife ? "1" : "0") + (s.pwGrav ? "1" : "0") + (s.pwEmit ? "1" : "0");
        return an + "|" + pw;
    }
    private void trackPilotPowerMemory(Snapshot prev, Snapshot s, boolean live) {
        if (!live || preview || s == null) return;
        long t = now();
        boolean pilot = isPilotSeatSpaceship(s);
        String key = pilot ? pilotShipKey(s) : "";
        boolean prevPilot = prev != null && isPilotSeatSpaceship(prev);
        String prevKey = prevPilot ? pilotShipKey(prev) : "";
        if (pilot) {
            boolean curOn = s.powerOn();
            String sig = shipPowerSig(s);
            if (key.isEmpty()) return;
            if (!prevPilot || !key.equals(prevKey)) {
                Boolean memOff = seatPowerWasOff.get(key);
                boolean returning = key.equals(leftPilotKey) || (prev != null && (!prevPilot || !key.equals(prevKey)));
                if (returning && Boolean.TRUE.equals(memOff)) {
                    seatHoldKey = key; seatHoldEntrySig = sig; seatHoldEntrySub = shipSubOnCount(s);
                    seatHoldSince = t; seatHoldUserAt = 0L; seatHoldCandAt = 0L;
                }
            }
            if (key.equals(seatHoldKey)) {
                if (curOn) {
                    boolean userClear = seatHoldUserAt > 0L && t - seatHoldUserAt > 350L;
                    boolean transClear = t - seatHoldSince > 800L && !sig.equals(seatHoldEntrySig)
                            && shipSubOnCount(s) >= seatHoldEntrySub;
                    if (userClear || transClear) {
                        if (seatHoldCandAt == 0L) seatHoldCandAt = t;
                        if (t - seatHoldCandAt > 350L) { seatHoldKey = ""; seatHoldEntrySig = ""; leftPilotKey = ""; }
                    } else seatHoldCandAt = 0L;
                } else seatHoldCandAt = 0L;
            } else {
                seatPowerWasOff.put(key, !curOn);
                seatPowerWasSig.put(key, sig);
            }
            if (key.equals(leftPilotKey)) leftPilotKey = "";
        } else {
            if (prevPilot && !prevKey.isEmpty()) leftPilotKey = prevKey;
            if (!seatHoldKey.isEmpty() && !key.equals(seatHoldKey)) { seatHoldKey = ""; seatHoldEntrySig = ""; }
        }
    }
    private boolean seatPowerHeld(Snapshot s) {
        return s != null && !seatHoldKey.isEmpty() && seatHoldKey.equals(pilotShipKey(s)) && isPilotSeatSpaceship(s);
    }

    /** Speed panel becomes the one-key start plate whenever main power is off. Seat-only ground
     *  vehicles never report a power block, so after the 1.3 s one-key-start animation we switch to
     *  the speed panel locally once the command was sent instead of staying on the start plate. */
    private boolean bottomShowsStart(Snapshot s) {
        if (s == null) return false;
        if (seatPowerHeld(s)) return true;
        if (groundSimActive) {
            if (!s.powerOn()) return true;
            return bootStart > 0L && now() - bootStart < BOOT_MS;
        }
        return !s.powerOn();
    }

    private void drawBottomRow(Canvas c, Snapshot s, long t) {
        boolean power = !bottomShowsStart(s);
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
        float ix = cx - measure("一键启动", 30f, true, true) / 2f - rad - 22f;
        ring(c, ix, cy, rad, C.HOT, 3f);
        line(c, ix, cy - rad, ix, cy - rad * 0.2f, C.HOT, 3f);
        // StarBoxVM: the power glyph gets a rotating segmented halo (slow when idle, fast while
        // booting) and the plate gets a periodic sheen sweep — reads as "armed and ready"
        float spin = (float) (((t / (busy ? 2.4 : 26.0)) % 360.0));
        arc(c, ix, cy, rad + 8f, spin, 76f, C.al(C.HOT, 230), 2.6f);
        arc(c, ix, cy, rad + 8f, spin + 120f, 34f, C.al(C.HOT, 130), 2.6f);
        arc(c, ix, cy, rad + 8f, spin + 200f, 16f, C.al(C.HOT, 70), 2.6f);
        if (pulse > 0.2f) {
            // expanding halo ring once per pulse cycle
            float hp2 = Fx.frac(t / 1000.0);
            ring(c, ix, cy, rad + 8f + 14f * hp2, C.al(C.HOT, (int) (120 * (1f - hp2))), 2f);
        }
        float phS = Fx.frac((double) t / 3000.0);
        if (phS < 0.26f) {
            float pSh = phS / 0.26f;
            float x = l - 40f + (r - l + 80f) * Fx.smooth(pSh);
            float tw = 30f + 0.14f * (b - tp);
            bevelPath(l, tp, r, b, 22f);
            c.save(); c.clipPath(path); c.translate(x, (tp + b) / 2f); c.rotate(-24f, 0f, 0f);
            rr(c, -tw * 0.5f, -(b - tp) * 0.9f, tw * 0.5f, (b - tp) * 0.9f, 0f, C.al(C.CREAM, 24));
            c.restore();
        }
        textC(c, "一键启动", cx + 14f, cy + 10f, 30f, C.mix(C.CREAM, C.HOT, 0.35f * pulse), Paint.Align.CENTER, true);
        textM(c, busy ? "启动中" : "ONE-KEY START", cx + 14f, b - 16f, 12f, C.al(C.HOT, 235), Paint.Align.CENTER, true);
        if (busy) {
            float bp = clamp01((t - bootStart) / (float) BOOT_MS);
            rr(c, l + 18f, b - 8f, r - 18f, b - 4f, 2f, C.al(C.PANEL2, 200));
            rr(c, l + 18f, b - 8f, l + 18f + (r - l - 36f) * bp, b - 4f, 2f, C.al(C.HOT, 245));
        }
    }

    private void drawSpeedo(Canvas c, Snapshot s, long t) {
        float l = speedoR[0], tp = speedoR[1], r = speedoR[2], b = speedoR[3];
        boolean boost = s.hasBoost && s.boostEngaged;
        int stroke = boost ? C.HOT : C.al(C.LINE2, 230);
        bevel(c, l, tp, r, b, 22f, boost ? C.al(C.mix(C.PANEL, C.HOT, 0.14f), 240) : C.al(C.PANEL, 235), stroke, boost ? 3.2f : 2f);
        line(c, l + 24f, tp + 1.2f, l + 70f, tp + 1.2f, C.al(boost ? C.HOT : C.MINT, 225), 2.8f);

        String sp = s.hasSpeed ? num(s.speed, 0) : "—";
        rollSpeed.update(sp, t);
        float numSize = Math.min((b - tp) * 0.58f, 86f);
        float nw = measure(sp, numSize, true, true);
        float maxNumW = Math.max(120f, (r - l) * 0.42f);
        if (nw > maxNumW) { numSize *= maxNumW / nw; nw = measure(sp, numSize, true, true); }
        textM(c, "速度 SPEED", l + 24f, tp + 26f, 12f, C.al(C.DIM, 215), Paint.Align.LEFT, false);
        // StarBoxVM: the speed readout rolls like an odometer instead of snapping
        float spY = tp + (b - tp) * 0.70f;
        int spCol = boost ? C.mix(C.HOT, C.CREAM, 0.25f * Fx.wave(t, 420f, 0f)) : C.CREAM;
        if (rollSpeed.rolling(t)) textRollC(c, rollSpeed, l + 24f, spY, numSize, spCol, Paint.Align.LEFT);
        else textC(c, sp, l + 24f, spY, numSize, spCol, Paint.Align.LEFT, true);
        textM(c, "m/s", l + 30f + nw, spY, 20f, C.al(boost ? C.HOT : C.MINT, 235), Paint.Align.LEFT, true);

        // segmented bar
        float bx0 = l + 24f + Math.max(nw + 54f, (r - l) * 0.32f);
        float bx1 = r - 24f;
        float by = tp + (b - tp) * 0.52f;
        float cells = 34f;
        float cw = (bx1 - bx0) / cells;
        float max = Math.max(400f, s.speed * 1.25f);
        // StarBoxVM: cells ease toward the new level; the leading cell fills partially and carries a spark
        float litF = s.hasSpeed ? clamp01(s.speed / max) * cells : 0f;
        speedBarTw.set(litF, t, 260);
        float lf = speedBarTw.sample(t);
        int barCol = boost ? C.HOT : C.MINT;
        for (int i = 0; i < cells; i++) {
            float x = bx0 + i * cw;
            float f = Fx.clamp01(lf - i);
            rr(c, x + 1.5f, by - 13f, x + cw - 1.5f, by + 13f, 2f, C.al(C.PANEL2, 210));
            if (f > 0f) {
                float x1 = x + 1.5f + (cw - 3f) * f;
                rr(c, x + 1.5f, by - 13f, x1, by + 13f, 2f, C.al(barCol, 235));
                if (f < 0.999f) {
                    // spark at the filling head
                    dot(c, x1, by, 4.2f, C.al(C.lighten(barCol, 0.65f), 235));
                    dot(c, x1, by, 8f, C.al(barCol, 60));
                }
            }
        }
        // slow highlight sweeping along the lit part of the bar (reads as live current)
        if (lf > 1f) {
            float sweepX = bx0 + (cw * lf) * Fx.frac(t / 1900.0 + 0.15);
            for (int k = -2; k <= 2; k++) {
                float xx = sweepX + k * 3f;
                if (xx > bx0 && xx < bx0 + cw * lf) line(c, xx, by - 11f, xx, by + 11f, C.al(C.lighten(barCol, 0.7f), 70 - Math.abs(k) * 18), 2f);
            }
        }
        textM(c, boost ? "加力 BOOST" : (s.hasBoost ? Lang.f("推力 {0}", pct(s.boostOutput)) : "推力 —"), bx0, b - 18f, 12.5f,
                boost ? C.HOT : C.al(C.DIM, 225), Paint.Align.LEFT, true);
        textM(c, s.hasBoost ? Lang.f("加力储备 {0}", pct(s.boostReserves)) : "加力储备 —", bx1, b - 18f, 12.5f,
                s.hasBoost && s.boostCritical ? C.RED : C.al(C.DIM, 225), Paint.Align.RIGHT, true);

        if (boost) {
            // speed streaks: fast lines sweeping across the cluster (StarBoxVM: 22 streaks with
            // tapered tails + faster flow toward the rear, so boosting visibly "pours" backwards)
            float w = r - l;
            for (int i = 0; i < 22; i++) {
                float y = tp + 10f + i * ((b - tp - 20f) / 21f);
                float len = 36f + (i % 5) * 26f;
                float spd = 1.9f + (i % 4) * 0.55f;
                float ph = ((t * spd + i * 131f) % (w + len));
                float x = r - ph;
                int a = (int) (40 + 150 * Fx.hash(i * 7 + 3));
                line(c, x, y, x + len, y, C.al(C.HOT, a), 2f);
                line(c, x - len * 0.9f, y, x - 4f, y, C.al(C.HOT, a / 4), 2f);
                line(c, x - len * 1.8f, y, x - len, y, C.al(C.HOT, a / 10), 2f);
            }
            float gx = l + ((t / 2.2f) % (w + 120f)) - 60f;
            line(c, gx, tp + 6f, gx, b - 6f, C.al(C.CREAM, 90), 3f);
            chevronsFlow(c, bx1 - 26f, tp + 26f, 1, 3, 8f, C.HOT, 3f, t, 760f);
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
        // StarBoxVM: the ship name block (title + maker · class + shield kind) is page-independent:
        // it lives in drawShipTitle()/drawChrome() so page turns never slide it.
        float ty = aT + (aB - aT) * 0.46f;
        float bT = belowR[1], bB = belowR[3], bCx = (belowR[0] + belowR[2]) / 2f;
        float cy = bT + (bB - bT) * 0.42f;
        float tw = measure(pageCn[pg], 28f, true, true);
        float tw2 = measure(pageEn[pg], 13f, false, false);
        float x0 = bCx - (tw + 14f + tw2) / 2f;
        textC(c, pageCn[pg], x0, cy, 28f, C.CREAM, Paint.Align.LEFT, true);
        textM(c, pageEn[pg], x0 + tw + 14f, cy, 13f, C.al(C.DIM, 225), Paint.Align.LEFT, false);
        float dotGap = 26f, dx0 = bCx - dotGap * (PAGES - 1) / 2f;
        float dotPulse = Fx.wave(t, 1300f, 0f);
        for (int i = 0; i < PAGES; i++) {
            boolean cur = i == pg;
            // StarBoxVM: the active page dot breathes and carries a halo ring
            if (cur) {
                float rr0 = 9f + 3f * dotPulse;
                ring(c, dx0 + i * dotGap, cy + 24f, rr0, C.al(C.MINT, (int) (90 + 70 * dotPulse)), 1.6f);
            }
            dot(c, dx0 + i * dotGap, cy + 24f, cur ? 5.4f + 1.2f * dotPulse : 3.6f,
                    cur ? C.mix(C.MINT, C.lighten(C.MINT, 0.6f), 0.5f * dotPulse) : C.al(C.DIM2, 230));
        }
    }

    /** Ship name block above the emblem — page-independent so page turns never slide it. */
    private void drawShipTitle(Canvas c, Snapshot s, long t) {
        if (s == null) return;
        float aT = aboveR[1], aB = aboveR[3], aCx = (aboveR[0] + aboveR[2]) / 2f;
        String title = s.seatOnly ? "载具"
                : (s.shipName == null ? "" : s.shipName.replace("\n", "  ·  "));
        float ty = aT + (aB - aT) * 0.46f;
        textCShrink(c, title, aCx, ty, 27f, 17f, C.CREAM, Paint.Align.CENTER, true, logoSize + 60f);
        String subT = s.seatOnly ? "遥测接入中  ·  TELEMETRY PENDING"
                : ((s.shipMaker == null ? "" : s.shipMaker)
                + (s.shipClass == null || s.shipClass.isEmpty() ? "" : "  ·  " + s.shipClass));
        textMShrink(c, subT, aCx, ty + 22f, 12f, 8.5f, C.al(C.DIM, 225), Paint.Align.CENTER, false, logoSize + 60f);
        String shieldKind = s.shieldFaceCount() == 1 ? "泡泡盾" : (s.shieldFaceCount() == 2 ? "前后盾" : (s.shieldFaceCount() >= 4 ? "四面盾" : ""));
        if (isGroundVehicle(s)) {
            textMShrink(c, "地面载具  ·  GROUND VEHICLE", aCx, ty + 40f, 11.5f, 8.5f, C.al(C.MINT, 225), Paint.Align.CENTER, false, logoSize + 60f);
        } else if (!shieldKind.isEmpty() && s.powerOn()) {
            textMShrink(c, shieldKind, aCx, ty + 40f, 11.5f, 8.5f, C.al(C.SKY, 215), Paint.Align.CENTER, false, logoSize + 60f);
        }
    }

    /** Shared flat info-panel header (title + English tag + rule with mint lead-in). Returns content top. */
    private float panelHeader(Canvas c, float[] r, String cn, String en) {
        float l = r[0] + 8f, rt = r[2] - 8f, tp = r[1] + 14f;
        textC(c, cn, l, tp + 24f, 24f, C.CREAM, Paint.Align.LEFT, true);
        float tw = measure(cn, 24f, true, true);
        textM(c, Lang.tEn(en), l + tw + 10f, tp + 22f, 13f, C.al(C.DIM, 205), Paint.Align.LEFT, false);
        line(c, l, tp + 36f, rt, tp + 36f, C.al(C.LINE2, 120), 1f);
        // StarBoxVM: the mint lead-in grows out from the left when the page arrives (260 ms), with a
        // tiny bright tip at its end while it is still drawing
        float e = Fx.eased(now(), transAt, 260);
        float lead = 44f * e;
        if (lead > 0.5f) {
            line(c, l, tp + 36f, l + lead, tp + 36f, C.al(C.MINT, 225), 2.4f);
            if (e < 0.999f) dot(c, l + lead, tp + 36f, 2.4f, C.al(C.lighten(C.MINT, 0.6f), 240));
        }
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
        long tn = now();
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
            // StarBoxVM: a value that just changed flashes bright for ~0.5 s (ease-out) so the eye
            // catches the new reading without any layout shift or extra dwell time
            String rk = row.k + "|" + Math.round(l);
            String pv = rowPrev.get(rk);
            Long pa = rowFlashAt.get(rk);
            long fa = pa == null ? 0L : pa;
            if (pv != null && !pv.equals(vTxt)) { fa = tn; rowFlashAt.put(rk, fa); }
            rowPrev.put(rk, vTxt);
            float fp = Fx.burst(tn, fa, 520);
            if (fp < 1f) {
                float fe = 1f - Fx.outCubic(fp);
                int fc = C.mix(row.col, C.lighten(row.col, 0.9f), 0.72f * fe);
                textC(c, vTxt, rt, mid + ts * 0.36f, ts, fc, Paint.Align.RIGHT, true);
                line(c, rt - Math.min(vw, 120f), mid + ts * 0.62f, rt, mid + ts * 0.62f, C.al(fc, (int) (190 * fe)), 1.8f);
            } else {
                textC(c, vTxt, rt, mid + ts * 0.36f, ts, row.col, Paint.Align.RIGHT, true);
            }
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
        boolean stopped = heartStopped(s);
        float blink = alert != 0 && !stopped ? heartBlink(t) : 0f;
        int pc = stopped ? C.RED : (alert != 0 ? C.lighten(alert, 0.24f) : C.lighten(C.PINK, 0.18f));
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
        String num = stopped ? "0" : (hasH ? String.valueOf(Math.round(s.pHeart)) : "—");
        int numCol = stopped ? C.RED : (alert != 0 ? C.al(C.lighten(alert, 0.30f), 220 + (int) (35f * blink))
                : (hasH ? pc : C.lighten(C.DIM, 0.1f)));
        textC(c, num, l + 2f, baseY, bigV, numCol, Paint.Align.LEFT, true);
        if (hasH || stopped) {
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
    /** 17.0.4-r2: 输入框右侧小眼睛的命中区域（与 Web 端 .link-eye 同位置同尺寸）。 */
    private float[] linkEyeRect(int i) {
        float[] fr = ovFieldR[Math.max(0, Math.min(i, ovFieldR.length - 1))];
        return new float[]{fr[2] - 88f, fr[1] + 46f, fr[2] - 12f, fr[1] + 112f};
    }

    /** 小眼睛图标：睁眼（显示内容）为完整眼圈+瞳孔，闭眼（隐藏内容）加斜杠，配色沿用面板浅色/薄荷。 */
    private void drawLinkEye(Canvas c, float[] er, boolean open, String key) {
        float cx = (er[0] + er[2]) / 2f, cy = (er[1] + er[3]) / 2f;
        boolean pr = key.equals(pressedKey);
        int col = pr ? C.lighten(C.MINT, 0.25f) : (open ? C.al(C.MINT, 245) : C.al(C.DIM, 235));
        if (pr) rr(c, er[0] + 2f, er[1] + 2f, er[2] - 2f, er[3] - 2f, 12f, C.al(C.MINT, 32));
        tp.reset(); tp.setAntiAlias(true); tp.setStyle(Paint.Style.STROKE); tp.setStrokeWidth(2.4f); tp.setColor(col);
        Path p = new Path();
        p.moveTo(cx - 15f, cy);
        p.quadTo(cx, cy - 12f, cx + 15f, cy);
        p.quadTo(cx, cy + 12f, cx - 15f, cy);
        p.close();
        c.drawPath(p, tp);
        tp.setStyle(Paint.Style.FILL);
        c.drawCircle(cx, cy, open ? 4.6f : 2.2f, tp);
        if (!open) {
            line(c, cx - 13f, cy + 13f, cx + 13f, cy - 13f, col, 2.6f);
        }
        tp.setStyle(Paint.Style.FILL);
    }

    /** 17.0.4-r2: 点击已输入文本的中间位置时，按点击 x 坐标换算光标字符下标（而不是固定末尾）。 */
    private int linkCursorAt(String f, float touchX) {
        int i = "host".equals(f) ? 0 : "passphrase".equals(f) ? 1 : 2;
        float[] fr = ovFieldR[i];
        String val = i == 0 ? linkHost : i == 1 ? linkPass : linkToken;
        if (val == null) val = "";
        if (val.isEmpty()) return 0;
        String draw = Lang.t(val);
        float fMax = fr[2] - fr[0] - (i >= 1 ? 92f : 46f);
        float fsz = squeeze(draw, fitSize(draw, 26f, 16f, true, true, fMax), true, true, fMax);
        float rel = touchX - (fr[0] + 22f);
        if (rel <= 0f) return 0;
        float prev = 0f;
        for (int k = 1; k <= draw.length(); k++) {
            float w = measureRaw(draw.substring(0, k), fsz, true, true);
            if (w >= rel) return (w - rel <= rel - prev) ? k : k - 1;
            prev = w;
        }
        return draw.length();
    }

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
            textM(c, LINK_EN[i], (i >= 1 ? fr[2] - 92f : fr[2] - 22f), fr[1] + 48f, 12f, C.al(C.DIM, 205), Paint.Align.RIGHT, false);

            String val = editing ? inputText : (i == 0 ? linkHost : i == 1 ? linkPass : linkToken);
            if (val == null) val = "";
            boolean eyeOn = i == 1 ? linkEyePass : linkEyeToken;
            boolean secret = i >= 1 && !editing && !eyeOn;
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
            float fMax = fr[2] - fr[0] - (i >= 1 ? 92f : 46f);
            String draw = Lang.t(shown);
            float fsz = squeeze(draw, fitSize(draw, 26f, 16f, true, true, fMax), true, true, fMax);
            textC(c, draw, fr[0] + 22f, fr[1] + 94f, fsz,
                    placeholder ? C.al(C.DIM, 235) : C.al(C.MINT, 245), Paint.Align.LEFT, true);
            // 17.0.4-r2: 遥测口令 / 配对码右侧的小眼睛（显示或隐藏输入内容）
            if (i >= 1) drawLinkEye(c, linkEyeRect(i), eyeOn || editing, "eye:" + LINK_FIELDS[i]);
            if (editing && ((t / 500) % 2 == 0)) {
                int cur = Math.max(0, Math.min(inputCursor, inputText.length()));
                float cx = fr[0] + 22f + measureRaw(inputText.substring(0, cur), fsz, true, true) + 3f;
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
        if (hover) dropFrame(c, l, tp, rt, b, cut);
    }

    /** Health at zero: heartbeat is shown as a static red 0 with a flat red ECG trace. */
    private static boolean heartStopped(Snapshot s) {
        return s != null && s.hasPHealth && s.pHealth <= 0.0001f;
    }

    /** Heart-rate alert colour: red at 170+, yellow at 95+, 0 = normal. */
    private static int heartAlertCol(Snapshot s) {
        if (heartStopped(s)) return C.RED;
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
        float blink = alert != 0 && !heartStopped(s) ? heartBlink(t) : 0f;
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
            if (heartStopped(s)) {
                v.has = true; v.value = "0"; v.unit = "BPM"; v.full = "0 BPM"; v.col = C.RED;
            } else if (live && s.hasHeart) {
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
        // StarBoxVM: the board rises the last 36 dp while it fades in (out-cubic, 150 ms)
        float slide = (1f - Fx.outCubic(a)) * 36f;
        c.save();
        c.translate(0f, slide);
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
        c.restore();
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
        boolean stopped = heartStopped(s);
        int pc = stopped ? C.RED : (alert != 0 ? C.lighten(alert, 0.24f) : C.lighten(C.PINK, 0.18f));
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
        String num = stopped ? "0" : (has ? String.valueOf(Math.round(s.pHeart)) : "—");
        int numCol = stopped ? C.RED : (alert != 0 ? C.al(C.lighten(alert, 0.30f), 220 + (int) (35f * blink))
                : (has ? pc : C.lighten(C.DIM, 0.1f)));
        // StarBoxVM: BPM rolls on change and swells a little on every heartbeat (R-wave), so the
        // card visibly beats in sync with the ECG below it
        rollHeart.update(num, t);
        float hb = 0f;
        if (has && s.pHeart > 0f && !stopped) hb = Fx.bump(Fx.frac((t % 600000L) / 60000.0 * s.pHeart), 0.335f, 0.055f);
        float hv2 = bigV * (1f + 0.05f * hb);
        float baseY2 = baseY - (hv2 - bigV) * 0.62f;
        int numCol2 = has ? C.mix(numCol, C.lighten(pc, 0.5f), 0.45f * hb) : numCol;
        if (rollHeart.rolling(t)) textRollC(c, rollHeart, l + 16f, baseY2, hv2, numCol2, Paint.Align.LEFT);
        else textC(c, num, l + 16f, baseY2, hv2, numCol2, Paint.Align.LEFT, true);
        if (has || stopped) {
            float nw = measureRaw(num, hv2, true, true);
            int bpmCol = stopped ? C.RED : (alert != 0 ? C.lighten(alert, 0.26f) : pc);
            textM(c, "BPM", l + 16f + nw + (big ? 10f : 8f), baseY2 - (big ? 7f : 3f),
                    big ? clamp(bigV * 0.24f, 15f, 23f) : 12f, C.al(bpmCol, 240), Paint.Align.LEFT, true);
        }
        float gy0 = baseY + (big ? 12f : 7f), gy1 = b - (big ? 18f : 12f);
        if (gy1 - gy0 < 14f) return;
        drawEcg(c, l + 16f, gy0, rt - 16f, gy1, s, has, t, pc, big, alert, blink);
    }

    /** Scrolling ECG trace: beat rate follows heartRate, waveform drawn as a polyline. */
    private void drawEcg(Canvas c, float l, float tp, float r, float b, Snapshot s, boolean has,
                         long now, int col, boolean big, int alert, float blink) {
        if (heartStopped(s)) {
            // Asystole: flat red trace, no scroll, no probe / glow animation.
            float midY = (tp + b) / 2f;
            if (big) {
                for (int i = 1; i <= 2; i++) {
                    float y = tp + (b - tp) * i / 3f;
                    line(c, l, y, r, y, C.al(C.RED, 44), 1.3f);
                }
                for (int i = 1; i <= 4; i++) {
                    float x = l + (r - l) * i / 5f;
                    line(c, x, tp, x, b, C.al(C.RED, 36), 1.3f);
                }
            }
            line(c, l, midY, r, midY, C.al(C.RED, 90), big ? 5f : 4f);
            line(c, l, midY, r, midY, C.RED, big ? 2.6f : 2.2f);
            return;
        }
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
        // StarBoxVM: a glowing probe rides the newest end of the trace — the monitor "pen"
        double phEnd = cycles - shift;
        float fEnd = (float) (phEnd - Math.floor(phEnd));
        float yEnd = mid - amp * ecgShape(fEnd);
        dot(c, r, yEnd, big ? 4.4f : 3.4f, C.al(C.lighten(col, 0.55f), 250));
        ring(c, r, yEnd, (big ? 10f : 8f) + 3f * Fx.wave(now, 720f, 0f), C.al(col, 120), 1.8f);
        // soft vertical glow right behind the pen
        for (int k = 1; k <= 4; k++) {
            line(c, r - k * 5f, tp, r - k * 5f, b, C.al(col, 34 - k * 7), 2f);
        }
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
        // StarBoxVM: health card value rolls on change and flashes red for a moment after a drop
        if (has) {
            if (lastHealthCardV >= 0f && f < lastHealthCardV - 0.004f) lifeHitAt = t;
            lastHealthCardV = f;
        } else lastHealthCardV = -1f;
        rollHealthCard.update(hv, t);
        float hp = Fx.burst(t, lifeHitAt, 460);
        float pop = hp < 1f ? (1f - Fx.outCubic(hp)) : 0f;
        float ts = Math.min(h * 0.56f, 78f) * (1f + 0.06f * pop);
        float by = tp + h * 0.72f;
        int hvCol = has ? C.mix(C.CREAM, C.RED, 0.7f * pop) : C.DIM;
        if (rollHealthCard.rolling(t)) textRollC(c, rollHealthCard, l + 22f, by, ts, hvCol, Paint.Align.LEFT);
        else textC(c, hv, l + 22f, by, ts, hvCol, Paint.Align.LEFT, true);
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
        boolean holding = b.hold && holdBtn == b;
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
        if (lit && b.available) {
            // StarBoxVM: lit buttons get a slow breathing halo instead of a static glow
            float breath = Fx.wave(t, 2800f, 0.12f);
            bevel(c, l - 3f, tp - 3f, r + 3f, bt + 3f, cut + 2f, 0, C.al(hot, (int) (28 + 34 * breath)), 5f + 1.6f * breath);
        }
        if (holding && b.available) {
            boolean hb = ((int) (t / 140)) % 2 == 0;
            fill = C.al(C.RED, hb ? 92 : 34); stroke = C.lighten(C.RED, hb ? 0.30f : 0.05f);
            textCol = hb ? ink() : C.CREAM; valCol = hb ? C.al(ink(), 220) : C.lighten(C.RED, 0.35f); sw = 2.8f;
        }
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
        if (holding && b.available) {
            boolean hb2 = ((int) (t / 140)) % 2 == 0;
            bevel(c, l - 4f, tp - 4f, r + 4f, bt + 4f, cut + 3f, 0, C.al(C.RED, hb2 ? 235 : 80), hb2 ? 6f : 4f);
        }
        bevel(c, l, tp, r, bt, cut, fill, stroke, sw);
        line(c, l + cut + 6f, tp + 7f, l + cut + 24f, tp + 7f, C.al(stroke, 150), 1.5f);
        line(c, r - cut - 6f, bt - 7f, r - cut - 24f, bt - 7f, C.al(stroke, 150), 1.5f);
        // StarBoxVM: a soft sheen wipes across every usable button once in a while (staggered per
        // button via its id hash, ~250 ms crossing, clipped to the bevel) — glass, not noise
        if (b.available && r - l > 56f && bt - tp > 34f) {
            float seed = Fx.hash(b.id.hashCode() & 0x7FFF);
            float ph = Fx.frac((double) t / 4200.0 + seed);
            float pSh = (ph - 0.78f) / 0.10f;                  // visible during a short window per cycle
            if (pSh > 0f && pSh < 1f) {
                float tw = 22f + 0.14f * (bt - tp);
                float x = l - 30f + (r - l + 60f) * Fx.smooth(pSh);
                float midY = (tp + bt) / 2f;
                bevelPath(l, tp, r, bt, cut);
                c.save();
                c.clipPath(path);
                c.translate(x, midY);
                c.rotate(-24f, 0f, 0f);
                int shA = lit ? 58 : 26;
                rr(c, -tw * 0.5f, -(bt - tp) * 0.85f, tw * 0.5f, (bt - tp) * 0.85f, 0f, C.al(C.mix(stroke, C.CREAM, 0.7f), shA));
                c.restore();
            }
        }
        // 17.0.0 final: the pressed state is conveyed by the fill/border colour only — no white
        // inner frame and no expanding cream outline (users read the old outline as a flash box).
        if (pressed) {
            float prp = Fx.burst(t, pressAt, 340);
            if (prp < 1f) {
                float edge = Math.min(18f, Math.min(r - l, bt - tp) * 0.12f);
                bevel(c, l + 1.5f, tp + 1.5f, r - 1.5f, bt - 1.5f, edge, C.al(C.CREAM, (int) (24 * (1f - prp))), 0, 0f);
            }
        }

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
            // StarBoxVM: the action chevrons keep marching while the button is idle
            chevronsFlow(c, cx, tp + h * 0.68f, 1, 3, vs * 0.32f, C.al(valCol, 255), Math.max(2f, vs * 0.13f), t, 1500f);
        }
        // StarBoxVM: busy buttons get a rotating progress arc in the top-right corner instead of a
        // bare blink (the blink stays, dimmer, so the state still reads on a still screenshot)
        if (b.available && b.state == ST_BUSY) {
            float spin = (float) ((t / 3.2) % 360.0);
            float ox = r - 20f - cut * 0.4f, oy = tp + 20f + cut * 0.2f, rr0 = 8.5f;
            arc(c, ox, oy, rr0, 0f, 360f, C.al(C.HOT, 70), 2.2f);
            arc(c, ox, oy, rr0, spin, 100f, C.HOT, 2.8f);
            arc(c, ox, oy, rr0, spin + 100f, 150f, C.al(C.HOT, 130), 2.8f);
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

    /** Port-lock state: ground telemetry when available, otherwise the ship's own optimistic port
     *  state — never the interior door lock (全部上锁 / 全部解锁). */
    private String portStateOf(Snapshot s) {
        if (s == null || !s.hasVehicle) return "";
        if (isGroundVehicle(s)) return s.hasPortLock ? stripEnum(s.portLock) : "";
        if (portOptLock != null && !portOptLock.isEmpty()) return stripEnum(portOptLock);
        return s.hasPortLock ? stripEnum(s.portLock) : "";
    }

    private String doorActual(Snapshot s) {
        String raw = s != null && s.hasDoors ? stripEnum(s.doorOpen) : "";
        return ("OPENED".equals(raw) || "OPEN".equals(raw)) ? "OPENED" : "CLOSED";
    }
    private String doorShipKey(Snapshot s) {
        return s == null ? "" : (s.shipName + "|" + s.shipClass + "|" + s.shipType);
    }
    /**
     * 17.0.2 与桌面端同步：开/关舱门是 3 秒过程键（与起落架同款闪烁），期间不被遥测提前打断；
     * 结束后保持本地目标状态并亮起；遥测缺失时默认关闭，遥测连续 6 秒与本地不一致才单向同步。
     */
    private String doorProc(Snapshot s) {
        String sk = doorShipKey(s);
        if (!sk.equals(doorLocalShipKey)) {
            doorLocalShipKey = sk; doorLocalState = "CLOSED"; doorLocalAt = 0L;
            doorAnimTarget = ""; doorAnimAt = 0L;
        }
        long tn = now();
        boolean hasV = s != null && s.hasVehicle;
        String raw = s != null && s.hasDoors ? stripEnum(s.doorOpen) : "";
        boolean telKnown = hasV && !raw.isEmpty();
        String telActual = (raw.contains("OPEN") && !raw.contains("CLOSED")) ? "OPENED" : "CLOSED";
        if (hasV && !doorAnimTarget.isEmpty()) {
            long el = tn - doorAnimAt;
            if (el < 3000L) {
                return "OPENED".equals(doorAnimTarget) ? "OPENING" : "CLOSING";
            }
            // 3 秒结束：目标键亮起并保持，直到另一个键被按下
            doorLocalState = doorAnimTarget; doorLocalAt = tn;
            doorAnimTarget = ""; doorAnimAt = 0L;
        }
        if (telKnown && !telActual.equals(doorLocalState) && tn - doorLocalAt > 6000L) doorLocalState = telActual;
        else if (telKnown && telActual.equals(doorLocalState)) doorLocalAt = tn;
        return doorLocalState;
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
                case "v_power_set_on":
                case "v_flightready":
                    if (isGroundVehicle(s) && hasP) {
                        boolean on = s.powerOn();
                        b.state = on ? ST_ON : ST_NONE;
                        b.value = on ? "在线" : "离线";
                    }
                    break;
                case "v_power_set_off":
                    if (isGroundVehicle(s) && hasP) {
                        boolean off = !s.powerOn();
                        b.state = off ? ST_ON : ST_NONE;
                        b.value = off ? "已关闭" : "在线";
                    }
                    break;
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
                    if (!hasV) { b.value = "—"; break; }
                    String d = doorProc(s);
                    if ("OPENING".equals(d)) { b.state = 3; b.value = "开启中"; }
                    else if ("OPENED".equals(d)) { b.state = ST_ON; b.value = "已打开"; }
                    else { b.state = ST_NONE; b.value = "打开"; }
                    break;
                }
                case "v_close_all_doors": {
                    if (!hasV) { b.value = "—"; break; }
                    String d = doorProc(s);
                    if ("CLOSING".equals(d)) { b.state = 3; b.value = "关闭中"; }
                    else if ("CLOSED".equals(d)) { b.state = ST_ON; b.value = "已关闭"; }
                    else { b.state = ST_NONE; b.value = "关闭"; }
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
                case "v_lock_all_ports": {
                    String k = hasV ? portStateOf(s) : "";
                    if ("LOCKED".equals(k)) { b.state = ST_ON; b.value = "已上锁"; } else { b.state = ST_NONE; b.value = hasV ? "端口全锁" : "—"; }
                    break;
                }
                case "v_unlock_all_ports": {
                    String k = hasV ? portStateOf(s) : "";
                    if ("UNLOCKED".equals(k)) { b.state = ST_ON; b.value = "已解锁"; } else { b.state = ST_NONE; b.value = hasV ? "端口全解" : "—"; }
                    break;
                }
                case "v_toggle_all_portlocks": {
                    String k = hasV ? portStateOf(s) : "";
                    if ("LOCKED".equals(k)) { b.state = ST_ON; b.value = "已上锁"; } else { b.state = ST_NONE; b.value = hasV ? "未上锁" : "—"; }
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
        boolean ground = isGroundVehicle(s);

        switch (page) {
            case 0: {   // flight / driving
                if (ground) {
                    panelL.title("行驶数据", "DRIVING DATA");
                    panelL.hero("当前速度", hasV && s.hasSpeed ? num(s.speed, 0) + " m/s" : "—", "");
                    boolean hasAlt = hasV && (s.hasRadarAlt || s.hasAltitude);
                    panelL.row("离地高度", hasV && s.hasRadarAlt ? num(s.radarAlt, 0) + " m"
                            : (hasV && s.hasAltitude ? num(s.altitude, 0) + " m" : "—"), hasAlt ? C.CREAM : C.DIM);
                    panelL.row("垂直速度", hasV ? String.format(Locale.US, "%+.1f m/s", s.vsi) : "—", hasV ? C.CREAM : C.DIM);
                    panelL.row("航向", hasV ? String.format(Locale.US, "%03.0f°", s.heading) : "—", hasV ? C.CREAM : C.DIM);
                    panelL.row("大气密度", hasV ? num(s.atmDensity, 2) : "—", hasV ? C.CREAM : C.DIM);
                    panelL.row("状态", hasV ? (s.isLanded ? "已停放" : "行驶中") : "—", hasV ? C.MINT : C.DIM);

                    panelR.title("动力与燃料", "POWER & FUEL");
                    panelR.row("G 当前", hasV && s.hasG ? num(s.gCurrent, 1) : "—", hasV ? C.CREAM : C.DIM);
                    panelR.row("G 峰值", hasV && s.hasG ? num(s.gMax, 1) : "—", hasV && s.hasG && s.gMax > 8f ? C.HOT : (hasV ? C.CREAM : C.DIM));
                    panelR.row("加力储备", hasV && s.hasBoost ? pct(s.boostReserves) : "—",
                            hasV && s.hasBoost && s.boostCritical ? C.RED : (hasV ? C.CREAM : C.DIM));
                    panelR.row("推力输出", hasV && s.hasBoost ? pct(s.boostOutput) : "—", hasV ? C.CREAM : C.DIM);
                    panelR.row("氢燃料", hasV && s.hasHydrogen ? pct(s.hydrogenFuel) : "—", hasV ? C.CREAM : C.DIM);
                    panelR.row("主模式", hasV ? Notif.masterCn(s.masterMode) : "—", hasV ? C.MINT : C.DIM);
                    panelR.row("载具类型", "地面载具", C.MINT);
                    break;
                }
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
                panelL.title("系统与灯光", "SYSTEM & LIGHTS");
                String open = hasV && s.hasDoors ? stripEnum(s.doorOpen) : "";
                String lock = hasV && s.hasDoors ? stripEnum(s.doorLock) : "";
                String dp = hasV ? doorProc(s) : "";
                panelL.row("舱门开合", !hasV ? "—" : ("OPENING".equals(dp) ? "开启中" : ("CLOSING".equals(dp) ? "关闭中" : ("OPENED".equals(dp) ? "已打开" : "已关闭"))),
                        !hasV ? C.DIM2 : ("OPENED".equals(dp) ? C.MINT : ("OPENED".equals(doorAnimTarget) || "CLOSING".equals(dp) ? C.HOT : C.DIM2)));
                panelL.row("舱门锁", hasV && s.hasDoors ? ("LOCKED".equals(lock) ? "已上锁" : "未上锁") : "—",
                        hasV && s.hasDoors ? ("LOCKED".equals(lock) ? C.MINT : C.HOT) : C.DIM2);
                panelL.row("船灯", hasV && s.hasLights ? (s.lightsOn ? "开" : "关") : "—", hasV && s.hasLights && s.lightsOn ? C.MINT : C.DIM);
                panelL.row("夜视", hasS ? (s.nightVision ? "开" : "关") : "—", hasS && s.nightVision ? C.MINT : C.DIM);
                panelL.row("高级 HUD", hasS ? (advHudOn(s) ? "开" : "关") : "—", hasS && advHudOn(s) ? C.MINT : C.DIM);
                panelL.row("停火区", hasA ? (s.armistice ? "是" : "否") : "—", hasA && s.armistice ? C.LIME : C.DIM);
                panelL.row("位置", hasA && s.locName != null && !s.locName.isEmpty() ? s.locName : "—", hasA ? C.CREAM : C.DIM2);

                if (ground) {
                    panelR.title("载具信息", "VEHICLE INFO");
                    panelR.row("类型", "地面载具", C.MINT);
                    panelR.row("制造商", hasV && s.shipMaker != null && !s.shipMaker.isEmpty() ? s.shipMaker : "—", hasV ? C.CREAM : C.DIM2);
                    panelR.row("型号", hasV && s.shipClass != null && !s.shipClass.isEmpty() ? s.shipClass
                            : (hasV && s.shipName != null ? s.shipName : "—"), hasV ? C.CREAM : C.DIM2);
                    panelR.row("驾驶员", hasA && s.playerName != null && !s.playerName.isEmpty() ? s.playerName : "—", hasA ? C.CREAM : C.DIM2);
                    panelR.row("位置", hasA && s.locName != null && !s.locName.isEmpty() ? s.locName : "—", hasA ? C.CREAM : C.DIM2);
                    panelR.row("状态", hasV ? (s.isLanded ? "已停放" : "行驶中") : "—", hasV ? C.MINT : C.DIM2);
                    break;
                }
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
    private static boolean inRect(float[] q, float x, float y) {
        return q[2] > q[0] && x >= q[0] && x <= q[2] && y >= q[1] && y <= q[3];
    }
    private void setSliderFromX(int which, float px) {
        float[] q = which == 1 ? volSliderR : hapticSliderR;
        float pad = 16f;
        int v = Math.round(clamp01((px - q[0] - pad) / Math.max(1f, q[2] - q[0] - 2f * pad)) * 100f);
        if (which == 1) keyVolume = v;
        else keyHapticLevel = v;   // adjusting strength must never re-enable vibration by itself
    }
    private void saveFeedback() {
        rebuildHits(); invalidate();
        if (listener != null) listener.onKeyFeedback(keySound, keyHaptic, keyHapticLevel, keyVolume);
    }
    private void haptic(int ms) {
        if (listener != null) { listener.onKeyFeedback(-1, keyHaptic, keyHapticLevel, keyVolume); return; }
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

    private boolean onSettingsTouch(MotionEvent ev, float px, float py) {
        switch (ev.getActionMasked()) {
            case MotionEvent.ACTION_DOWN:
                settingsDownY = py; settingsScroll0 = settingsScroll; settingsScrolled = false;
                lpFired = false;
                if (settingsTab == 2) {
                    if (inRect(volSliderR, px, py)) { sliderDrag = 1; pressedKey = null; setSliderFromX(1, px); invalidate(); return true; }
                    if (inRect(hapticSliderR, px, py)) { sliderDrag = 2; pressedKey = null; setSliderFromX(2, px); invalidate(); return true; }
                }
                Hit h = findHit(px, py);
                if (settingsTab == 3 && h != null && "__vc:ptt".equals(h.key)) {
                    if (!vcEnabled) { notify("语音指令已关闭，请先点「启用语音指令」", false); invalidate(); return true; }
                    if (vcConfirmPending != null) { doConfirmPending(false); }
                    vcPttHeld = true; pressedKey = h.key; vcError = "";
                    haptic(12);
                    if (listener != null) listener.onVoiceCmdStart();
                    invalidate();
                    return true;
                }
                if (settingsTab == 3 && (vcStateVal == 1 || vcStateVal == 2 || vcStateVal == 3)) {
                    if (listener != null) listener.onVoiceCmdCancel();
                    vcStateVal = 0; vcPartial = ""; vcPttHeld = false; pressedKey = null;
                    invalidate(); return true;
                }
                if (settingsTab == 4 && h != null && "__vc:r:vp:hold".equals(h.key)) {
                    if (vpEnrollBusy != 0) return true;
                    if (vpEnrollPass == 0) vpEnrollPass = 1;
                    vpHeld = true; pressedKey = h.key; vpNote = "正在录音…读完松开";
                    haptic(12);
                    if (listener != null) listener.onVpEnrollStart();
                    invalidate(); return true;
                }
                if (settingsTab == 1 && h != null && h.key != null && h.key.startsWith("theme:") && !K_THEME_FOLLOW.equals(h.key)) {
                    // 配色页：长按色块 → 置暗并产生跟随指尖的幽灵色块；短按仍然直接选择船厂主题
                    themePendingKey = h.key.substring(6);
                    themePressAt = now(); themeDownX = px; themeDownY = py;
                    themeDragging = false; themeDropHot = false;
                    pressedKey = null;
                    invalidate(); return true;
                }
                cancelThemeDrag(false);
                pressedKey = h == null ? null : h.key;
                if ("__setcustom".equals(pressedKey)) { customPressAt = now(); handler.postDelayed(longPress, 650); }
                invalidate(); return true;
            case MotionEvent.ACTION_MOVE: {
                if (vpHeld) return true;
                if (vcPttHeld) {
                    if (px < vcPttR[0] - 60f || px > vcPttR[2] + 60f || py < vcPttR[1] - 90f || py > vcPttR[3] + 90f) {
                        vcPttHeld = false; pressedKey = null;
                        if (listener != null) listener.onVoiceCmdCancel();
                        vcStateVal = 0; vcPartial = ""; invalidate();
                    }
                    return true;
                }
                if (sliderDrag > 0) { setSliderFromX(sliderDrag, px); invalidate(); return true; }
                if (themePendingKey != null) {
                    if (themeDragging) {
                        themeGhostX = px; themeGhostY = py;
                        themeDropHot = inRect(themePlayerR, px, py);
                        invalidate(); return true;
                    }
                    float mdx = px - themeDownX, mdy = py - themeDownY;
                    // 17.0.0 final: direct drag — moving the finger > 12 px starts carrying the colour
                    // right away (no long-press prerequisite); a still tap still selects the theme.
                    if (mdx * mdx + mdy * mdy > 12f * 12f) {
                        themeDragging = true;
                        themeGhostX = px; themeGhostY = py;
                        themeDropHot = inRect(themePlayerR, px, py);
                    }
                    return true;
                }
                float dy = settingsDownY - py;
                if ((settingsTab == 3 || settingsTab == 4 || settingsTab == 5) && Math.abs(dy) > 8f) {
                    settingsScrolled = true; pressedKey = null;
                    float max = Math.max(0f, settingsContentH - (setContentR[3] - setContentR[1]));
                    settingsScroll = clamp(settingsScroll0 + dy, 0f, max);
                    invalidate();
                }
                return true;
            }
            case MotionEvent.ACTION_UP: {
                if (vpHeld) {
                    vpHeld = false; pressedKey = null;
                    if (listener != null) listener.onVpEnrollStop();
                    invalidate(); return true;
                }
                if (vcPttHeld) {
                    vcPttHeld = false; pressedKey = null;
                    if (listener != null) listener.onVoiceCmdStop();
                    invalidate(); return true;
                }
                if (sliderDrag > 0) {
                    int which = sliderDrag; sliderDrag = 0;
                    if (which == 1) saveFeedback();
                    else if (listener != null) listener.onKeyFeedback(-1, keyHaptic, keyHapticLevel, keyVolume);
                    else haptic(12);
                    invalidate(); return true;
                }
                if (themePendingKey != null) {
                    boolean wasDrag = themeDragging;
                    String heldKey = themePendingKey;
                    boolean dropped = wasDrag && (inRect(themePlayerR, px, py) || themeDropHot);
                    themePendingKey = null; themeDragging = false; themeDropHot = false;
                    themeGhostX = px; themeGhostY = py;
                    if (dropped) {
                        themeDropFlashAt = now();
                        haptic(16);
                        setPlayerTheme(heldKey, true);
                    } else if (!wasDrag) {
                        fire("theme:" + heldKey);
                    }
                    invalidate(); return true;
                }
                String k = pressedKey; pressedKey = null; customPressAt = 0;
                handler.removeCallbacks(longPress);
                if (!settingsScrolled && !lpFired && k != null) fire(k);
                invalidate(); return true;
            }
            case MotionEvent.ACTION_CANCEL:
                handler.removeCallbacks(longPress); customPressAt = 0;
                if (vpHeld) { vpHeld = false; if (listener != null) listener.onVpEnrollStop(); }
                if (vcPttHeld) {
                    vcPttHeld = false;
                    if (listener != null) listener.onVoiceCmdCancel();
                    vcStateVal = 0; vcPartial = ""; invalidate();
                }
                if (sliderDrag > 0) {
                    int sw = sliderDrag; sliderDrag = 0;
                    if (listener != null) listener.onKeyFeedback(sw == 1 ? keySound : -1, keyHaptic, keyHapticLevel, keyVolume);
                }
                pressedKey = null; cancelThemeDrag(true); return true;
        }
        return true;
    }

    @Override
    public boolean onTouchEvent(MotionEvent ev) {
        // StarBoxVM: boarding title card — taps are swallowed while it runs; it can no longer be
        // skipped with a click (17.0.0 final) and never reach a button underneath.
        if (boardActive(now())) {
            if (ev.getActionMasked() == MotionEvent.ACTION_DOWN) {
                pressedKey = null; holdBtn = null; holdFired = false;
                rebuildHits(); invalidate();
            }
            return true;
        }
        float px = ev.getX() / scale, py = ev.getY() / scale;
        if (squadOpen) return onSquadTouch(ev, px, py);
        if (settingsOpen) return onSettingsTouch(ev, px, py);
        if (custOpen) return onCustTouch(ev, px, py);
        switch (ev.getActionMasked()) {
            case MotionEvent.ACTION_DOWN: {
                lpFired = false;
                holdBtn = null; holdFired = false;
                // v5：点在中心圈光点上 → 记录，抬起时在光点旁显示成员 ID 3 秒
                String dotHit = (!ringOpen && !vbActive && !overlay && !aiOpen) ? orbitDotAt(px, py) : null;
                if (dotHit != null) {
                    sqDotDownId = dotHit; sqDotDownX = px; sqDotDownY = py; sqDotMoved = false;
                    pressedKey = null; downX = px; downY = py;
                    invalidate();
                    return true;
                }
                sqDotDownId = "";
                Hit h = findHit(px, py);
                pressedKey = h == null ? null : h.key;
                downX = px; downY = py;
                if (K_SETTINGS.equals(pressedKey) || K_NOTIF.equals(pressedKey)
                        || (pressedKey != null && (pressedKey.startsWith("emote:") || pressedKey.startsWith("ndel:")))) {
                    handler.postDelayed(longPress, pressedKey != null && pressedKey.startsWith("emote:") ? 420 : 650);
                }
                // 17.0.6Beta adjust: 长按中心圈 → 中心圈下方弹出语音识别大气泡（短按仍开/关环形菜单）
                if (K_RING_CENTER.equals(pressedKey) && ringAllowed() && !aiOpen) {
                    vbDown = true;
                    handler.removeCallbacks(vbLong);
                    handler.postDelayed(vbLong, 460);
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
                if (!sqDotDownId.isEmpty()) {
                    float mdx = px - sqDotDownX, mdy = py - sqDotDownY;
                    if (mdx * mdx + mdy * mdy > 12f * 12f) { sqDotDownId = ""; sqDotMoved = true; }
                    return true;
                }
                if (vbDown && !vbActive) {
                    float ddx = px - downX, ddy = py - downY;
                    if (ddx * ddx + ddy * ddy > 14f * 14f) { vbDown = false; handler.removeCallbacks(vbLong); pressedKey = null; invalidate(); }
                    return true;
                }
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
                if (sqDotDownId != null && !sqDotDownId.isEmpty()) {
                    String id = sqDotDownId; sqDotDownId = "";
                    if (!sqDotMoved) {
                        float[] hit = sqOrbitHits.get(id);
                        sqOrbitLabelId = id;
                        sqOrbitLabelUntil = now() + ORBIT_LABEL_MS;
                        if (hit != null) { sqOrbitLabelX = hit[0]; sqOrbitLabelY = hit[1]; sqOrbitLabelR = hit[2]; }
                        haptic(10);
                    }
                    invalidate();
                    return true;
                }
                if (vbDown) {
                    // v4 修复：长按已触发（lpFired/vbActive）→ 收尾语音气泡；短按（未触发长按）→ 正常开/关语音播报环形菜单（等待/断开/玩家/载具页均生效）
                    vbDown = false;
                    handler.removeCallbacks(vbLong);
                    boolean wasLong = lpFired || vbActive;
                    if (vbActive && "listening".equals(vbState)) vbEnd();
                    if (!wasLong) {
                        lpFired = false; pressedKey = null;
                        haptic(14); toggleRing();
                    }
                    invalidate();
                    return true;
                }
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
                sqDotDownId = "";
                if (vbDown || vbActive) {
                    vbDown = false;
                    handler.removeCallbacks(vbLong);
                    if ("listening".equals(vbState)) vbEnd();
                }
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
        // 语音指令 / 识别设置页的按钮
        if (k != null && k.startsWith("__vc:r:")) { fireRecogTab(k); return; }
        if (k != null && k.startsWith("__vc:")) { fireVoiceTab(k); return; }
        // 17.0.6Beta 小队屏 entry + overlay keys
        if ("__squadopen".equals(k)) {
            haptic(12);
            commitInput();
            if (settingsOpen || themeOpen || langOpen || custOpen || overlay) {
                settingsOpen = false; themeOpen = false; langOpen = false; custOpen = false; overlay = false;
            }
            squadOpen = true; squadAt = now(); squadErrMsg = ""; squadKickAsk = "";
            sqOrbit.clear(); sqOrbitOut.clear(); sqOrbitScene = -1;
            sqOrbitHits.clear(); sqOrbitLabelId = ""; sqOrbitLabelUntil = 0L;
            sqDevMenu = null; sqDevMsg = ""; sqDevAt = 0L;
            vbActive = false; vbDown = false; handler.removeCallbacks(vbLong);
            rebuildHits(); invalidate();
            if (listener != null) listener.onSquadApi("state", new JSONObject());
            if (!preview && listener != null) {
                // v5：不再自动建房/自动读剪贴板 —— 由用户在「创建小队 / 加入小队」页手动操作
                sqDevList = null; sqDevRequest(false);
            }
            return;
        }
        if (k != null && (k.startsWith("sq:") || k.startsWith("sqfield:"))) { haptic(12); fireSquad(k); return; }
        // 17.0.0 settings page navigation & actions
        if ("__setopen".equals(k)) { haptic(12); settingsOpen = true; settingsAt = now(); settingsTabAt = now(); settingsScroll = 0f; if ((settingsTab == 3 || settingsTab == 4) && listener != null) listener.onVoiceCmdWarm(); rebuildHits(); invalidate(); return; }
        if ("__setexit".equals(k)) { haptic(12); setSettingsOpen(false); return; }
        if (k != null && k.startsWith("__settab:")) {
            haptic(12);
            try { setSettingsTab(Integer.parseInt(k.substring(9))); } catch (Exception ignored) {}
            return;
        }
        if (k != null && k.startsWith("__setsnd:")) {
            try { keySound = Integer.parseInt(k.substring(9)); } catch (Exception ignored) {}
            keySound = Math.max(0, Math.min(4, keySound));
            saveFeedback();
            return;
        }
        if ("__setcustom".equals(k)) {
            // 点按：设置并播放已上传的自定义音效；尚未上传时先打开文件选择器
            haptic(12);
            if (customSoundName == null || customSoundName.isEmpty()) {
                if (listener != null) listener.onPickCustomSound();
                return;
            }
            keySound = 5;
            saveFeedback();
            return;
        }
        if (k != null && k.startsWith("__sound_src:")) {
            haptic(12);
            int want = k.endsWith(":pc") ? 0 : 1;
            keySoundSource = (keySoundSource == want) ? -1 : want;   // 再按一次取消激活
            rebuildHits(); invalidate();
            if (listener != null) listener.onKeySoundSourceChanged(keySoundSource);
            return;
        }
        if ("__sethap".equals(k)) {
            keyHaptic = !keyHaptic; rebuildHits(); invalidate();
            if (listener != null) listener.onKeyFeedback(-1, keyHaptic, keyHapticLevel, keyVolume);
            else haptic(12);
            return;
        }
        if (k != null && k.startsWith("__sethaplvl:")) {
            try { keyHapticLevel = Integer.parseInt(k.substring(12)); } catch (Exception ignored) {}
            keyHapticLevel = Math.max(0, Math.min(100, keyHapticLevel));
            saveFeedback(); haptic(12); return;
        }
        if ("__setsysvib".equals(k)) { haptic(12); if (listener != null) listener.onOpenSystemHaptics(); return; }
        if ("__setsupport".equals(k)) { haptic(12); if (listener != null) listener.onOpenSupport(); return; }
        if ("__setkofi".equals(k)) { haptic(12); if (listener != null) listener.onOpenKofi(); return; }
        if ("__setfeedback".equals(k)) { haptic(12); if (listener != null) listener.onOpenFeedback(); return; }
        if (listener != null && k != null && !k.startsWith("__set") && !k.startsWith("__sound_src:")) listener.onKeySound(keySound, keyVolume);
        if (k == null) return;
        if (K_RING_CENTER.equals(k)) { haptic(14); toggleRing(); return; }
        if (k != null && k.startsWith("__ring:")) { fireRing(k); return; }
        if (ringOpen && !ringKeep && !aiOpen) { closeRing(true); rebuildHits(); }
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
            // Updates open in the browser / GitHub release page; StarBox never installs APKs itself.
            String u = updatePage == null ? "" : updatePage;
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
        if (k.startsWith("aifield:")) {
            haptic(12);
            String f = k.substring(8);
            commitInput();
            inputField = f;
            inputText = "ai_key".equals(f) ? aiDraftKey : ("ai_base".equals(f) ? aiDraftBase : aiDraftModel);
            if (listener != null) listener.onInputRequested(f, inputText);
            invalidate();
            return;
        }
        if ("ai:close".equals(k) || "ai:cancel".equals(k)) {
            haptic(12);
            if (inputField != null && inputField.startsWith("ai_")) inputField = null;
            aiOpen = false;
            rebuildHits();
            invalidate();
            return;
        }
        if ("ai:clear".equals(k)) { haptic(16); clearAiBrain(); return; }
        if ("ai:save".equals(k)) { haptic(18); commitInput(); commitAiModal(false); return; }
        if ("ai:save_test".equals(k)) { haptic(18); commitInput(); commitAiModal(true); return; }
        if (K_LINK.equals(k)) { haptic(12); setOverlay(!overlay); return; }
        if (K_CLOSE.equals(k)) { haptic(12); setOverlay(false); return; }
        if (K_APPLY.equals(k)) {
            haptic(20);
            commitInput();
            if (listener != null) listener.onLinkApply(linkHost, linkPass, linkToken);
            setOverlay(false);
            return;
        }
        if (k.startsWith("eye:")) {
            // 17.0.4-r2: 小眼睛只切换明文/密文显示，不进入编辑、不弹键盘
            haptic(10);
            if ("eye:passphrase".equals(k)) linkEyePass = !linkEyePass; else linkEyeToken = !linkEyeToken;
            invalidate();
            return;
        }
        if (k.startsWith("field:")) {
            haptic(12);
            String f = k.substring(6);
            inputField = f;
            inputText = "host".equals(f) ? linkHost : "passphrase".equals(f) ? linkPass : linkToken;
            int cur = linkCursorAt(f, downX);
            inputCursor = Math.max(0, Math.min(cur, inputText.length()));
            if (listener != null) listener.onInputRequested(f, inputText, inputCursor);
            invalidate();
            return;
        }
        if (K_NOTIF.equals(k)) {
            // StarBoxVM: pure display 星动栏 — taps do nothing (no expandable notification stack)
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
            // StarBoxVM: explicit travel direction so a wrap-around keeps sliding the same way
            if (shownMode == MODE_PLAYER) {
                int pages = Math.max(1, playerPages());
                setPlayerPage(ppage <= 0 ? pages - 1 : ppage - 1, -1);
            } else {
                setPage(page <= 0 ? PAGES - 1 : page - 1, -1);
            }
            return;
        }
        if (K_NEXT.equals(k)) {
            haptic(12);
            if (shownMode == MODE_PLAYER) {
                int pages = Math.max(1, playerPages());
                setPlayerPage(ppage >= pages - 1 ? 0 : ppage + 1, 1);
            } else {
                setPage(page >= PAGES - 1 ? 0 : page + 1, 1);
            }
            return;
        }
        if (K_START.equals(k)) {
            haptic(20);
            bootStart = now();
            if (groundSimAction(K_START)) { updateStates(snap); fillPanels(snap); }
            if (preview) {
                sendAction("v_power_set_on");
            } else if (snap != null && snap.hasVehicle && !isGroundVehicle(snap)) {
                // Spaceships: main power FIRST, wait for telemetry to confirm the reactor is up,
                // then bring engines online (with one idempotent retry). v_flightready alone can be
                // rejected on a cold ship or only arm part of the systems, and firing two actions
                // 180ms apart runs into the official action rate limit.
                beginShipStart();
            } else {
                // Ground vehicles keep their existing local synthetic model + legacy fallback untouched.
                String act = null, follow = null;
                if (avail == null || avail.contains("v_flightready")) act = "v_flightready";
                else if (avail.contains("v_power_set_on")) {
                    act = "v_power_set_on";
                    if (avail.contains("v_power_set_thrusters_on")) follow = "v_power_set_thrusters_on";
                    else if (avail.contains("v_power_toggle_thrusters")) follow = "v_power_toggle_thrusters";
                } else if (avail.contains("v_power_toggle")) {
                    act = "v_power_toggle";
                    if (avail.contains("v_power_toggle_thrusters")) follow = "v_power_toggle_thrusters";
                } else act = "v_flightready";
                sendAction(act);
                if (follow != null) {
                    final String f = follow;
                    new Handler(Looper.getMainLooper()).postDelayed(() -> sendAction(f), 180L);
                }
            }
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
        String origId = b.id;
        String actOut = resolveGroundAction(origId);
        if ("v_open_all_doors".equals(actOut) || "v_close_all_doors".equals(actOut)
                || "v_toggle_all_doors".equals(origId)) {
            String curDoor = doorProc(snap);
            doorAnimTarget = "v_close_all_doors".equals(actOut) ? "CLOSED"
                    : ("v_open_all_doors".equals(actOut) ? "OPENED" : (("OPENED".equals(curDoor) || "OPENING".equals(curDoor)) ? "CLOSED" : "OPENED"));
            doorAnimAt = now();
            // 互斥：中途点另一个键时，前一个键立刻按新目标回到默认未激活状态
            doorOptOpen = ""; doorOptActive = false;
            updateStates(snap); fillPanels(snap); rebuildHits(); invalidate();
            sendAction(actOut);
            return;
        }
        boolean groundNow = snap != null && isGroundVehicle(snap);
        boolean portAction = origId.contains("_ports") || origId.contains("portlocks");
        // Optimistic light-state mirror: light up immediately on tap and follow the game telemetry
        // once it confirms the change (reverts after 2.5 s if the game did not switch lights on).
        if ("v_lights".equals(actOut) || "v_lights_on".equals(actOut) || "v_lights_off".equals(actOut)) {
            boolean cur = snap != null && snap.hasLights && snap.lightsOn;
            lightsOptVal = "v_lights_on".equals(actOut) ? true : ("v_lights_off".equals(actOut) ? false : !cur);
            lightsOptActive = true; lightsOptAt = now();
            if (snap != null) { snap.hasLights = true; snap.lightsOn = lightsOptVal; }
        }
        boolean doorMirror = !portAction
                && (actOut.startsWith("v_unlock_all_") || actOut.startsWith("v_lock_all_")
                || actOut.startsWith("v_toggle_all_door"));
        if (doorMirror) {
            String cl0 = snap != null && snap.hasDoors ? stripEnum(snap.doorLock) : "";
            String co0 = snap != null && snap.hasDoors ? stripEnum(snap.doorOpen) : "";
            if (actOut.contains("unlock")) doorOptLock = "UNLOCKED";
            else if (actOut.contains("lock") && actOut.contains("all_") && !actOut.contains("toggle")) doorOptLock = "LOCKED";
            else if (actOut.contains("toggle_all_doorlocks"))
                doorOptLock = "LOCKED".equals(cl0) ? "UNLOCKED" : "LOCKED";
            doorOptActive = true; doorOptAt = now();
            if (snap != null) {
                snap.hasDoors = true;
                if (!doorOptLock.isEmpty()) snap.doorLock = doorOptLock;
                if (!doorOptOpen.isEmpty()) snap.doorOpen = doorOptOpen;
            }
        }
        // Hull port locks on ships: keep an independent optimistic state (never touches doorLock).
        boolean portMirror = false;
        if (portAction && !groundNow && snap != null) {
            String cp = portOptLock == null ? "" : portOptLock;
            if (cp.isEmpty() && snap.hasPortLock) cp = stripEnum(snap.portLock);
            if (actOut.contains("unlock")) portOptLock = "UNLOCKED";
            else if (actOut.contains("toggle")) portOptLock = "LOCKED".equals(cp) ? "UNLOCKED" : "LOCKED";
            else if (actOut.contains("lock")) portOptLock = "LOCKED";
            portOptShipKey = (snap.shipClass == null ? "" : snap.shipClass) + "|" + (snap.shipName == null ? "" : snap.shipName);
            snap.hasPortLock = true; snap.portLock = portOptLock;
            portMirror = true;
        }
        // Local port mirror and wire action both use the original action id, so assembly ports
        // are controlled directly and never piggyback on the door lock actions.
        if (groundSimAction(origId) || doorMirror || portMirror) { updateStates(snap); fillPanels(snap); rebuildHits(); invalidate(); }
        sendAction(actOut);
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

    // ---- 离线语音指令（17.0.6-beta）
    public void setVoiceCmdPrefs(boolean enabled, boolean debug, boolean confirm, boolean pinyin) {
        vcEnabled = enabled; vcDebug = debug; vcConfirm = confirm; vcPinyin = pinyin;
        // 这里不用重排：onCreate 之后马上会走 onSizeChanged -> layout()，那边会按新的 vcDebug 算布局
        invalidate();
    }
    public void setVoiceCmdModel(String key) {
        vcModel = "smallctc".equals(key) ? "smallctc" : "zh14m";
        rebuildHits(); invalidate();
    }
    public void setVoiceWakePrefs(boolean enabled, String presets, String custom, int sensitivity) {
        vcWake = enabled;
        vcWakePresets = presets == null ? "" : presets;
        vcWakeCustom = custom == null ? "" : custom.trim();
        vcWakeSens = Math.max(0, Math.min(2, sensitivity));
        if (!vcWake) { wakeStateVal = 0; wakePartial = ""; wakeFlash = ""; wakeFlashUntil = 0L; }
        invalidate();
    }
    public void setWakeState(int state, String note) {
        wakeStateVal = state;
        wakeNote = note == null ? "" : note;
        if (state == 0 || state == 1 || state == 2) wakePartial = "";
        invalidate();
    }
    public void setWakePartial(String text) {
        wakePartial = text == null ? "" : text;
        invalidate();
    }
    // 唤醒命中后剥掉唤醒词、剩下的指令从这里进现有的匹配/确认/执行
    public void onWakeCommand(String wake, String raw, String command, long ms) {
        wakePartial = "";
        wakeHitWord = wake == null || wake.isEmpty() ? "唤醒" : wake;
        String r = raw == null ? "" : raw;
        String c = command == null ? "" : command.trim();
        if (c.isEmpty()) return;
        wakeFlash = ""; wakeFlashUntil = 0L;
        if (vcConfirmPending != null) {
            if (VoiceCommandMatcher.isConfirmWord(c)) { doConfirmPending(true); return; }
            if (VoiceCommandMatcher.isCancelWord(c)) { doConfirmPending(false); return; }
            vcConfirmPending = null;
            rebuildHits();
        }
        addVoiceLog("唤醒「" + wakeHitWord + "」原文「" + r + "」→ " + c);
        handleVoiceText(c, "唤醒", ms);
        if (vcHasResult && vcResultText != null && !vcResultText.isEmpty()) {
            wakeFlash = vcResultText;
            wakeFlashUntil = now() + 2600L;
        }
        invalidate();
    }
    public void onWakeIdle(String raw, boolean timeout) {
        wakePartial = "";
        if (timeout) addVoiceLog("唤醒只听到唤醒词，没有听到指令");
        invalidate();
    }
    public void setWakeError(String message) {
        wakeStateVal = 0; wakePartial = ""; wakeFlash = ""; wakeFlashUntil = 0L;
        String msg = message == null ? "" : message;
        if (!msg.isEmpty()) { addVoiceLog("唤醒错误：" + msg); notify(msg, false); }
        invalidate();
    }
    /** 主驾驶舱页（飞船/玩家模式）前台、没有弹层/输入框/环形菜单/官方语音气泡时才允许听唤醒词。 */
    public boolean isWakeAllowed() {
        if (settingsOpen || overlay || langOpen || themeOpen || custOpen || squadOpen || aiOpen || updateOpen) return false;
        if (inputField != null || ringOpen || vbActive || vbDown) return false;
        if (boardActive(now())) return false;
        return shownMode == MODE_SHIP || shownMode == MODE_PLAYER;
    }
    // 0 空闲 1 加载中 2 聆听 3 收尾
    public void setVoiceCmdState(int state, String note) {
        vcStateVal = state;
        if (state == 2) vcPartial = "";
        if (state == 0 && !vcPttHeld) vcPartial = "";
        invalidate();
    }
    public void setVoiceCmdPartial(String text) {
        vcPartial = text == null ? "" : text;
        invalidate();
    }
    public void setVoiceCmdError(String message) {
        vcStateVal = 0; vcPartial = "";
        String msg = message == null ? "" : message;
        vcError = msg;
        setVoiceResult(false, msg);
        addVoiceLog("错误：" + msg);
        invalidate();
    }
    // 识别出来的一句话，进匹配/确认/执行
    public void onVoiceCmdFinal(String text, long ms) {
        vcStateVal = 0; vcPartial = "";
        String t = text == null ? "" : text.trim();
        vcRaw = t; vcLastMs = ms;
        if (t.isEmpty()) {
            setVoiceResult(false, "未识别到语音内容，请靠近麦克风再说一次");
            addVoiceLog("空识别结果");
            invalidate();
            return;
        }
        if (vcConfirmPending != null) {
            if (VoiceCommandMatcher.isConfirmWord(t)) { doConfirmPending(true); return; }
            if (VoiceCommandMatcher.isCancelWord(t)) { doConfirmPending(false); return; }
            vcConfirmPending = null;    // a new command replaces the pending one
            rebuildHits();
        }
        handleVoiceText(t, "语音", ms);
    }
    private void cancelVoiceSession() {
        vcPttHeld = false;
        vcStateVal = 0; vcPartial = "";
        vcConfirmPending = null;
        if (listener != null) listener.onVoiceCmdCancel();
        rebuildHits();
    }
    private void persistVoicePrefs() {
        if (listener != null) listener.onVoiceCmdSettingChanged(vcEnabled, vcDebug, vcConfirm, vcPinyin);
    }
    private void setVoiceResult(boolean ok, String text) {
        vcHasResult = true; vcResultOk = ok; vcResultText = text == null ? "" : text;
        invalidate();
    }
    private void addVoiceLog(String s) {
        java.text.SimpleDateFormat f = new java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US);
        vcLog.add(0, f.format(new java.util.Date()) + "  " + s);
        while (vcLog.size() > 5) vcLog.remove(vcLog.size() - 1);
    }
    private void tickVoiceConfirm(long t) {
        if (vcConfirmPending != null && t > vcConfirmUntil) {
            String lbl = vcConfirmLabel;
            vcConfirmPending = null;
            setVoiceResult(false, "二次确认超时 · 已取消：" + lbl);
            addVoiceLog("确认超时取消 " + lbl);
            rebuildHits(); invalidate();
        }
    }
    // ---- 识别设置：语音助手扩展包 / 热词 / 声纹 ----
    public void setRecogPrefs(String source, boolean hotOn, String hotCustom) {
        vcBridgeMode = "bridge".equals(source);
        vcHotOn = hotOn;
        vcHotCustom = hotCustom == null ? "" : hotCustom;
        invalidate();
    }
    public void setHotPrefs(boolean on, String custom) {
        vcHotOn = on; vcHotCustom = custom == null ? "" : custom; invalidate();
    }
    public void setAssistantStatus(org.json.JSONObject j) {
        if (j == null) j = new org.json.JSONObject();
        boolean ok = j.optBoolean("ok", false);
        if (!ok) {
            String em = j.optString("message", j.optString("error", "未连接桥接"));
            if (em.contains("ConnectException") || em.contains("Failed to connect") || em.contains("timeout")
                    || em.contains("refused") || em.contains("UnknownHost") || em.contains("no_bridge") || em.contains("network"))
                em = "未连接桥接";
            asstError = em;
            asstAsrReady = false;
        } else {
            asstError = "";
            asstInstalled = j.optBoolean("installed", false);
            asstAsrReady = j.optBoolean("asrReady", false);
            org.json.JSONObject cfg = j.optJSONObject("config");
            if (cfg != null) { String m = cfg.optString("model", asstModel); if (m != null && !m.isEmpty()) asstModel = m; }
            org.json.JSONObject llm = j.optJSONObject("llm");
            if (llm != null) {
                asstLlmMode = llm.optString("mode", asstLlmMode);
                asstLlmConfigured = llm.optBoolean("configured", false);
                if (!"asst_url".equals(inputField)) asstLlmUrlDraft = llm.optString("baseUrl", asstLlmUrlDraft);
                if (!"asst_model".equals(inputField)) asstLlmModelDraft = llm.optString("model", asstLlmModelDraft);
            }
            org.json.JSONArray ma = j.optJSONArray("models");
            if (ma != null && ma.length() > 0) {
                int n = Math.min(4, ma.length());
                String[] arr = new String[n];
                for (int i = 0; i < n; i++) {
                    org.json.JSONObject o = ma.optJSONObject(i);
                    arr[i] = o != null ? o.optString("name", "?") : ma.optString(i, "?");
                }
                asstModels = arr;
            }
            org.json.JSONObject dl = j.optJSONObject("download");
            if (dl != null) {
                if (dl.optBoolean("active", false)) {
                    long rec = dl.optLong("received", 0), tot = dl.optLong("total", 0);
                    String pct = tot > 0 ? (" " + (rec * 100 / tot) + "%") : "";
                    asstDownload = "正在下载模型 " + dl.optString("model", "") + " · " + dl.optString("file", "") + pct;
                } else if (dl.optBoolean("done", false)) {
                    asstDownload = "模型 " + dl.optString("model", "") + " 下载完成，可点检测后切换";
                } else if (!dl.optString("error", "").isEmpty()) {
                    asstDownload = "模型下载失败：" + dl.optString("error", "");
                } else asstDownload = "";
            } else asstDownload = "";
            org.json.JSONObject vp = j.optJSONObject("voiceprint");
            if (vp != null) {
                vpRemoteEnrolled = vp.optBoolean("enrolled", false);
                vpRemoteDim = vp.optInt("dim", 0);
                vpRemoteAt = vp.optLong("updatedAt", 0L);
            }
            vpRemoteReady = j.optBoolean("voiceprintRuntime", false);
        }
        if (settingsOpen) { layoutRecogTab(); rebuildHits(); }
        invalidate();
    }
    public void setAssistantNote(String msg) {
        asstNote = msg == null ? "" : msg;
        asstNoteUntil = now() + 5000L;
        invalidate();
    }
    public void setVpPrefs(int mode, int loc, int thr) {
        vpMode = Math.max(0, Math.min(2, mode));
        vpLoc = loc == 1 ? 1 : 0;
        vpThr = Math.max(0, Math.min(2, thr));
        invalidate();
    }
    public void setVpStatus(boolean localEnrolled, long localAt, boolean remoteEnrolled, int remoteDim, long remoteAt, boolean remoteReady) {
        vpLocalEnrolled = localEnrolled; vpLocalAt = localAt;
        vpRemoteEnrolled = remoteEnrolled; vpRemoteDim = remoteDim; vpRemoteAt = remoteAt;
        vpRemoteReady = remoteReady;
        invalidate();
    }
    public void setVpEnrollState(int state, String note) {
        vpEnrollBusy = state;
        vpNote = note == null ? "" : note;
        invalidate();
    }
    public void onVpEnrollResult(int pass, boolean ok, float score, boolean saved, String message) {
        vpEnrollBusy = 0;
        vpNote = message == null ? "" : message;
        if (ok && saved) {
            vpEnrollPass = 0;
            if (vpLoc == 0) { vpLocalEnrolled = true; vpLocalAt = System.currentTimeMillis(); }
            else { vpRemoteEnrolled = true; vpRemoteAt = System.currentTimeMillis(); vpRemoteDim = 192; }
        } else if (ok && pass <= 1) {
            vpEnrollPass = 2;
        } else if (!ok) {
            if (pass >= 2) vpEnrollPass = 1;
            else if (vpEnrollPass == 0) vpEnrollPass = 1;
        }
        addVoiceLog("声纹：" + vpNote);
        if (!vpNote.isEmpty()) notify(vpNote, ok);
        rebuildHits(); invalidate();
    }
    public void onVpRejected(boolean wake, float score, float threshold) {
        String msg = "声纹不匹配，已忽略指令（" + String.format(java.util.Locale.US, "%.2f", score) + " / 阈值 " + String.format(java.util.Locale.US, "%.2f", threshold) + "）";
        addVoiceLog(msg);
        if (wake) { wakeFlash = msg; wakeFlashUntil = now() + 2400L; }
        else setVoiceResult(false, msg);
        notify(msg, false);
        invalidate();
    }
    public void onAsrNote(String message) {
        String msg = message == null ? "" : message;
        if (!msg.isEmpty()) { addVoiceLog(msg); notify(msg, true); }
        invalidate();
    }

    private static int rsParseInt(String s, int def) {
        try { return Integer.parseInt(s); } catch (Throwable t) { return def; }
    }
    private static int countHotWords(String s) {
        if (s == null || s.trim().isEmpty()) return 0;
        int n = 0;
        for (String x : s.trim().split("[,，、;；\\s]+")) if (x != null && !x.trim().isEmpty()) n++;
        return n;
    }
    private String llmModeLabel() {
        if ("correct".equals(asstLlmMode)) return asstLlmConfigured ? "指令纠错" : "指令纠错(未配置)";
        if ("assistant".equals(asstLlmMode)) return asstLlmConfigured ? "自由指令" : "自由指令(未配置)";
        return "关闭";
    }

    private void fireRecogTab(String k) {
        if (k == null) return;
        if (k.startsWith("__vc:r:source:")) {
            boolean bridge = k.endsWith("bridge");
            haptic(12);
            vcBridgeMode = bridge;
            if (listener != null) { listener.onRecogSourceChanged(bridge); if (bridge) listener.onAsstRefresh(); }
            rebuildHits(); invalidate();
            notify(bridge ? "识别方式：语音助手扩展包（失败自动回退手机离线）" : "识别方式：手机离线", true);
            return;
        }
        if ("__vc:r:check".equals(k)) {
            haptic(10); asstError = "";
            if (listener != null) { listener.onAsstRefresh(); listener.onVpRefresh(); }
            notify("正在检测语音助手扩展包…", true); invalidate(); return;
        }
        if ("__vc:r:install".equals(k)) {
            haptic(14);
            if (asstInstalled) { if (listener != null) listener.onAsstUninstall(); notify("正在卸载语音助手扩展包…", true); }
            else { if (listener != null) listener.onAsstInstall(); notify("正在安装语音助手扩展包…", true); }
            invalidate(); return;
        }
        if (k.startsWith("__vc:r:pcmodel:")) {
            String name = k.substring("__vc:r:pcmodel:".length());
            if (!asstInstalled) { notify("请先安装语音助手扩展包", false); return; }
            if (!name.equals(asstModel)) {
                haptic(12); asstModel = name;
                if (listener != null) listener.onAsstModelSelect(name);
                notify("正在切换电脑模型：" + name, true);
            }
            rebuildHits(); invalidate(); return;
        }
        if ("__vc:r:dl:small".equals(k)) {
            haptic(10);
            if (!asstInstalled) { notify("请先安装语音助手扩展包", false); return; }
            if (asstDownload != null && !asstDownload.isEmpty()) { notify("模型任务进行中：" + asstDownload, true); return; }
            if (listener != null) listener.onAsstDownloadModel("small");
            notify("已开始下载 small 模型（约 460MB）", true); return;
        }
        if (k.startsWith("__vc:r:llmmode:")) {
            String m = k.substring("__vc:r:llmmode:".length());
            if (m.equals("off") || m.equals("correct") || m.equals("assistant")) {
                haptic(10); asstLlmMode = m; invalidate();
            }
            return;
        }
        if ("__vc:r:llmurl".equals(k) || "__vc:r:llmmodel".equals(k) || "__vc:r:llmkey".equals(k)) {
            haptic(10);
            String f = k.endsWith("llmurl") ? "asst_url" : (k.endsWith("llmmodel") ? "asst_model" : "asst_key");
            inputField = f;
            inputText = f.equals("asst_url") ? asstLlmUrlDraft : (f.equals("asst_model") ? asstLlmModelDraft : asstLlmKeyDraft);
            inputCursor = inputText.length();
            if (listener != null) listener.onInputRequested(f, inputText, inputCursor);
            rebuildHits(); invalidate(); return;
        }
        if ("__vc:r:llmsave".equals(k)) {
            haptic(12);
            if ("asst_url".equals(inputField) || "asst_model".equals(inputField) || "asst_key".equals(inputField)) commitInput();
            if (!asstInstalled) { notify("请先安装语音助手扩展包", false); return; }
            if (listener != null) listener.onAsstConfig(asstModel, asstLlmMode, asstLlmUrlDraft, asstLlmModelDraft, asstLlmKeyDraft, false);
            asstLlmKeyDraft = ""; asstKeyHasNew = false;
            notify("正在保存语音助手配置…", true); invalidate(); return;
        }
        if ("__vc:r:llmclear".equals(k)) {
            haptic(12);
            asstLlmKeyDraft = ""; asstKeyHasNew = false;
            if (listener != null) listener.onAsstConfig(asstModel, asstLlmMode, asstLlmUrlDraft, asstLlmModelDraft, "", true);
            notify("正在清除电脑端保存的 API Key…", true); invalidate(); return;
        }
        if ("__vc:r:llmtest".equals(k)) {
            haptic(10);
            if (listener != null) listener.onAsstTest("llm");
            notify("正在测试大模型连接…", true); return;
        }
        if ("__vc:r:hottoggle".equals(k)) {
            haptic(12); vcHotOn = !vcHotOn;
            if (listener != null) listener.onHotSettingChanged(vcHotOn, vcHotCustom);
            rebuildHits(); invalidate(); return;
        }
        if ("__vc:r:hottxt".equals(k)) {
            haptic(10); inputField = "vc_hot_text";
            inputText = vcHotCustom == null ? "" : vcHotCustom; inputCursor = inputText.length();
            if (listener != null) listener.onInputRequested("vc_hot_text", inputText, inputCursor);
            rebuildHits(); invalidate(); return;
        }
        if ("__vc:r:hotsave".equals(k)) {
            haptic(12);
            if ("vc_hot_text".equals(inputField)) commitInput();
            else { if (listener != null) listener.onHotSettingChanged(vcHotOn, vcHotCustom); notify("热词已保存", true); invalidate(); }
            return;
        }
        if ("__vc:r:hotreset".equals(k)) {
            haptic(12);
            vcHotCustom = ""; if ("vc_hot_text".equals(inputField)) inputField = null;
            if (listener != null) listener.onHotSettingChanged(vcHotOn, vcHotCustom);
            notify("已恢复默认热词", true); rebuildHits(); invalidate(); return;
        }
        if (k.startsWith("__vc:r:vpmode:")) {
            int v = rsParseInt(k.substring("__vc:r:vpmode:".length()), -1);
            if (v < 0 || v > 2) return;
            haptic(12); vpMode = v;
            if (listener != null) listener.onVpSettingChanged(vpMode, vpLoc, vpThr);
            if (vpMode > 0 && vpLoc == 1 && listener != null) listener.onVpRefresh();
            rebuildHits(); invalidate();
            notify("声纹校验：" + new String[]{"关闭", "仅唤醒", "全部"}[vpMode], true); return;
        }
        if (k.startsWith("__vc:r:vploc:")) {
            int v = rsParseInt(k.substring("__vc:r:vploc:".length()), -1);
            if (v < 0 || v > 1) return;
            haptic(12); vpLoc = v;
            if (listener != null) { listener.onVpSettingChanged(vpMode, vpLoc, vpThr); listener.onVpRefresh(); }
            rebuildHits(); invalidate();
            notify("声纹位置：" + (v == 0 ? "手机本地" : "电脑远端"), true); return;
        }
        if (k.startsWith("__vc:r:vpthr:")) {
            int v = rsParseInt(k.substring("__vc:r:vpthr:".length()), -1);
            if (v < 0 || v > 2) return;
            haptic(12); vpThr = v;
            if (listener != null) listener.onVpSettingChanged(vpMode, vpLoc, vpThr);
            rebuildHits(); invalidate();
            notify("声纹阈值：" + new String[]{"宽松", "标准", "严格"}[vpThr], true); return;
        }
        if ("__vc:r:vpenroll".equals(k)) {
            haptic(12);
            if (vpLoc == 1 && !asstInstalled) { notify("电脑远端声纹需要先安装语音助手扩展包", false); return; }
            vpEnrollPass = 1; vpEnrollBusy = 0; vpNote = "按住下方「按住朗读」读完提示文字";
            if (listener != null) listener.onVpEnrollReset();
            rebuildHits(); invalidate(); return;
        }
        if ("__vc:r:vpdel".equals(k)) {
            haptic(12);
            vpEnrollPass = 0; vpEnrollBusy = 0; vpNote = "已删除声纹";
            vpLocalEnrolled = false; vpRemoteEnrolled = false; vpRemoteDim = 0; vpRemoteAt = 0;
            if (listener != null) listener.onVpDelete();
            notify("已删除声纹", true); rebuildHits(); invalidate(); return;
        }
    }

    private void drawRsChip(Canvas c, float[] q, String label, boolean on, boolean pressed) {
        bevel(c, q[0], q[1], q[2], q[3], 12f, on ? C.al(C.MINT, 58) : (pressed ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 228)),
                on ? C.lighten(C.MINT, 0.22f) : C.al(C.LINE2, 205), on ? 2f : 1.3f);
        textCShrink(c, label, (q[0] + q[2]) / 2f, (q[1] + q[3]) / 2f + 5f, 14f, 9.5f,
                on ? C.CREAM : C.al(C.CREAM, 228), Paint.Align.CENTER, on, (q[2] - q[0]) - 10f);
    }

    private void drawInputField(Canvas c, float[] q, String label, String value, String placeholder, String field) {
        boolean ed = field.equals(inputField);
        bevel(c, q[0], q[1], q[2], q[3], 12f, C.al(C.PANEL, 235), ed ? C.lighten(C.MINT, 0.25f) : C.al(C.LINE2, 205), ed ? 2.2f : 1.4f);
        String tv = ed ? inputText : value;
        boolean ph = tv == null || tv.isEmpty();
        String shown = ph ? placeholder : tv;
        textCShrink(c, shown, q[0] + 12f, (q[1] + q[3]) / 2f + 5f, 12.5f, 9.5f, ph ? C.al(C.DIM, 210) : C.al(C.CREAM, 242), Paint.Align.LEFT, false, (q[2] - q[0]) - 24f);
        if (ed) {
            String t2 = tv == null ? "" : tv;
            int cur = Math.max(0, Math.min(inputCursor, t2.length()));
            float cxp = q[0] + 12f + measureRaw(t2.substring(0, cur), 12.5f, false, false) + 2f;
            line(c, cxp, q[1] + 8f, cxp, q[3] - 8f, C.al(C.MINT, 235), 2f);
        }
    }

    private void drawWakeControls(Canvas c) {
        float vx = setContentR[0] + 12f, vxr = setContentR[2] - 12f;
        textC(c, "语音唤醒", vx, vcWakeR[1] - 6f, 16f, C.al(C.MINT, 232), Paint.Align.LEFT, true);
        textM(c, "WAKE WORD · 仅主驾驶舱页前台监听 · 默认关闭", vx + 80f, vcWakeR[1] - 7f, 11f, C.al(C.DIM, 222), Paint.Align.LEFT, false);
        drawVcToggle(c, vcWakeR, "语音唤醒", "主驾驶舱页 · 本地离线", vcWake, "__vc:wake", false);
        for (int i = 0; i < 4; i++) {
            boolean on = hasWakePreset(vcWakePresets, WakeWords.PRESETS[i]);
            boolean pr = ("__vc:wpreset:" + i).equals(pressedKey);
            drawWakeChip(c, vcWakePresetR[i], WakeWords.PRESETS[i], on, pr, false);
        }
        textC(c, "灵敏度", vcWakeSensR[0][0] - 44f, vcWakeR[1] + 29f, 13f, C.al(C.DIM, 230), Paint.Align.LEFT, true);
        for (int i = 0; i < 3; i++) drawWakeChip(c, vcWakeSensR[i], i == 0 ? "低" : (i == 1 ? "中" : "高"), vcWakeSens == i, ("__vc:wsens:" + i).equals(pressedKey), true);
        textC(c, "自定义唤醒词", vx, vcWakeTextR[1] + 28f, 15f, C.al(C.MINT, 232), Paint.Align.LEFT, true);
        boolean wEditing = "vc_wake_text".equals(inputField);
        float[] wf = vcWakeTextR;
        bevel(c, wf[0], wf[1], wf[2], wf[3], 12f, C.al(C.PANEL, 235),
                wEditing ? C.lighten(C.MINT, 0.25f) : C.al(C.LINE2, 205), wEditing ? 2.2f : 1.4f);
        String wtv = wEditing ? inputText : vcWakeCustom;
        if (wtv == null || wtv.isEmpty()) {
            textC(c, "2–4 个汉字，可留空", wf[0] + 14f, wf[1] + 28f, 14.5f, C.al(C.DIM, 206), Paint.Align.LEFT, false);
        } else {
            textCShrink(c, wtv, wf[0] + 14f, wf[1] + 28f, 16f, 11f, C.al(C.CREAM, 242), Paint.Align.LEFT, false, (wf[2] - wf[0]) - 28f);
        }
        if (wEditing) {
            int cur = Math.max(0, Math.min(inputCursor, wtv.length()));
            float cxp = wf[0] + 14f + measureRaw(wtv.substring(0, cur), 16f, false, false) + 2f;
            line(c, cxp, wf[1] + 12f, cxp, wf[3] - 10f, C.al(C.MINT, 235), 2f);
        }
        boolean wsp = "__vc:wsave".equals(pressedKey);
        bevel(c, vcWakeSaveR[0], vcWakeSaveR[1], vcWakeSaveR[2], vcWakeSaveR[3], 12f,
                wsp ? C.al(C.MINT, 235) : C.al(C.mix(C.MINT, C.PANEL, 0.5f), 235), C.lighten(C.MINT, 0.25f), 1.8f);
        textC(c, "保存", (vcWakeSaveR[0] + vcWakeSaveR[2]) / 2f, vcWakeSaveR[1] + 28f, 16f, C.CREAM, Paint.Align.CENTER, true);
        String wakeHint = vcWake
                ? ("已开启 · 唤醒后静音 1.3 秒收尾；当前唤醒词：" + wakeWordSummary())
                : "打开后仅主驾驶舱页前台监听，进设置 / 切后台自动暂停";
        textMShrink(c, wakeHint, vcWakeSaveR[2] + 14f, vcWakeTextR[1] + 28f, 12f, 9.5f, C.al(C.DIM, 224), Paint.Align.LEFT, false, vxr - vcWakeSaveR[2] - 16f);
    }

    private void drawRecogTab(Canvas c, long t) {
        float vx = setContentR[0] + 12f, vxr = setContentR[2] - 12f, cy = setContentR[1], vw = vxr - vx;
        c.save();
        c.clipRect(setContentR[0], setContentR[1], setContentR[2], setContentR[3]);
        c.translate(0f, -settingsScroll);
        long nw = now();
        textC(c, "识别设置", vx, cy + 34f, 27f, C.CREAM, Paint.Align.LEFT, true);
        textM(c, "RECOGNITION · 本地离线 / 语音助手扩展包 / 声纹", vx + 120f, cy + 32f, 12.5f, C.al(C.DIM, 228), Paint.Align.LEFT, false);

        // 1 识别方式
        float sec = cy + 54f;
        textC(c, "识别方式", vx, sec + 14f, 16f, C.al(C.MINT, 232), Paint.Align.LEFT, true);
        drawRsChip(c, rsLocalR, "手机离线", !vcBridgeMode, "__vc:r:source:local".equals(pressedKey));
        drawRsChip(c, rsBridgeR, "语音助手扩展包（电脑）", vcBridgeMode, "__vc:r:source:bridge".equals(pressedKey));
        drawRsChip(c, rsCheckR, "检测", false, "__vc:r:check".equals(pressedKey));
        drawRsChip(c, rsInstallR, asstInstalled ? "卸载扩展包" : "安装扩展包", asstInstalled, "__vc:r:install".equals(pressedKey));
        String stat; int stCol = C.al(C.DIM, 232);
        if (!asstError.isEmpty()) { stat = "扩展包：未连接或出错 · " + asstError; stCol = C.al(C.RED, 238); }
        else if (!asstInstalled) stat = "扩展包未安装 · 手机离线直接可用；安装后启用电脑识别 / 大模型 / 远端声纹";
        else { stat = "已安装 · 模型 " + asstModel + " · 电脑识别" + (asstAsrReady ? "已就绪" : "预热中") + " · 大模型" + llmModeLabel(); stCol = C.al(C.MINT, 235); }
        textCShrink(c, stat, vx, sec + 88f, 13f, 10f, stCol, Paint.Align.LEFT, false, vw);
        if (asstDownload != null && !asstDownload.isEmpty()) textCShrink(c, asstDownload, vx, sec + 108f, 12.5f, 9.5f, C.al(C.AMBER, 236), Paint.Align.LEFT, false, vw);
        else if (nw < asstNoteUntil && !asstNote.isEmpty()) textCShrink(c, asstNote, vx, sec + 108f, 12.5f, 9.5f, C.al(C.SKY, 236), Paint.Align.LEFT, false, vw);

        // 2 本地离线识别
        sec = cy + 54f + 128f;
        textC(c, "本地离线识别", vx, sec + 14f, 16f, C.al(C.MINT, 232), Paint.Align.LEFT, true);
        textC(c, "识别模型", vx, vcModel14R[1] + 27f, 14f, C.al(C.DIM, 230), Paint.Align.LEFT, true);
        drawVcModelTile(c, vcModel14R, "14M 标准", "更快 · 推荐", "zh14m", "__vc:model:zh14m");
        drawVcModelTile(c, vcModelCtcR, "small-CTC", "稍慢 · 略准", "smallctc", "__vc:model:smallctc");
        drawVcToggle(c, vcPinyinR, "拼音优先", "PINYIN FIRST", vcPinyin, "__vc:pinyin", false);

        // 3 热词与提示词
        sec = cy + 54f + 128f + 88f;
        textC(c, "热词与提示词（不训练）", vx, sec + 14f, 16f, C.al(C.MINT, 232), Paint.Align.LEFT, true);
        textM(c, "电脑 Whisper 提示词 / 大模型纠错词表；本地识别仍用内置词表 + 拼音后处理", vx + 180f, sec + 13f, 11f, C.al(C.DIM, 222), Paint.Align.LEFT, false);
        drawRsChip(c, rsHotToggleR, vcHotOn ? "热词提示词 开" : "热词提示词 关", vcHotOn, "__vc:r:hottoggle".equals(pressedKey));
        int hc = countHotWords(vcHotCustom);
        textCShrink(c, "内置 80 条指令 / 213 别名" + (hc > 0 ? " · 自定义 " + hc + " 个" : " · 可加自定义热词"), rsHotToggleR[2] + 14f, sec + 48f, 12.5f, 10f, C.al(C.DIM, 228), Paint.Align.LEFT, false, vxr - rsHotToggleR[2] - 16f);
        textC(c, "自定义热词", vx, rsHotTextR[1] + 28f, 14f, C.al(C.MINT, 232), Paint.Align.LEFT, true);
        boolean hEditing = "vc_hot_text".equals(inputField);
        float[] hf = rsHotTextR;
        bevel(c, hf[0], hf[1], hf[2], hf[3], 12f, C.al(C.PANEL, 235), hEditing ? C.lighten(C.MINT, 0.25f) : C.al(C.LINE2, 205), hEditing ? 2.2f : 1.4f);
        String htv = hEditing ? inputText : vcHotCustom;
        if (htv == null || htv.isEmpty()) textC(c, "逗号/空格分隔，可留空", hf[0] + 14f, hf[1] + 28f, 13.5f, C.al(C.DIM, 206), Paint.Align.LEFT, false);
        else textCShrink(c, htv, hf[0] + 14f, hf[1] + 28f, 15f, 10.5f, C.al(C.CREAM, 242), Paint.Align.LEFT, false, (hf[2] - hf[0]) - 28f);
        if (hEditing) {
            int cur = Math.max(0, Math.min(inputCursor, htv.length()));
            float cxp = hf[0] + 14f + measureRaw(htv.substring(0, cur), 15f, false, false) + 2f;
            line(c, cxp, hf[1] + 11f, cxp, hf[3] - 10f, C.al(C.MINT, 235), 2f);
        }
        drawRsChip(c, rsHotSaveR, "保存", false, "__vc:r:hotsave".equals(pressedKey));
        drawRsChip(c, rsHotResetR, "恢复默认", false, "__vc:r:hotreset".equals(pressedKey));

        // 4 语音助手扩展包 · 调整
        sec = cy + 54f + 128f + 88f + 138f;
        textC(c, "语音助手扩展包 · 调整", vx, sec + 14f, 16f, C.al(C.MINT, 232), Paint.Align.LEFT, true);
        textC(c, "电脑模型", vx, rsPcModelR[0][1] + 27f, 14f, C.al(C.MINT, 232), Paint.Align.LEFT, true);
        int mc = Math.min(4, asstModels == null ? 0 : asstModels.length);
        for (int i = 0; i < mc; i++) {
            String mn = asstModels[i];
            drawRsChip(c, rsPcModelR[i], mn, mn.equals(asstModel), ("__vc:r:pcmodel:" + mn).equals(pressedKey));
        }
        boolean smallPresent = false;
        for (String mn : asstModels) if ("small".equals(mn)) smallPresent = true;
        drawRsChip(c, rsDlSmallR, smallPresent ? "small 已装" : "下载 small", false, "__vc:r:dl:small".equals(pressedKey));
        textC(c, "大模型", vx, rsLlmModeR[0][1] + 27f, 14f, C.al(C.MINT, 232), Paint.Align.LEFT, true);
        String[] lm = {"off", "correct", "assistant"};
        String[] lmLbl = {"关闭", "指令纠错", "自由指令"};
        for (int i = 0; i < 3; i++) drawRsChip(c, rsLlmModeR[i], lmLbl[i], lm[i].equals(asstLlmMode), ("__vc:r:llmmode:" + lm[i]).equals(pressedKey));
        drawInputField(c, rsLlmUrlR, "Base URL", asstLlmUrlDraft, "Base URL，如 https://api.deepseek.com/v1", "asst_url");
        drawInputField(c, rsLlmModelR, "模型名", asstLlmModelDraft, "模型名，如 deepseek-chat", "asst_model");
        String keyShown = asstKeyHasNew ? "新 Key 待保存" : (asstLlmConfigured ? "API Key 已配置" : "API Key（本地模型可留空）");
        drawInputField(c, rsLlmKeyR, "API Key", asstKeyHasNew ? asstLlmKeyDraft : "", keyShown, "asst_key");
        drawRsChip(c, rsLlmSaveR, "保存配置", false, "__vc:r:llmsave".equals(pressedKey));
        drawRsChip(c, rsLlmTestR, "测试大模型", false, "__vc:r:llmtest".equals(pressedKey));
        drawRsChip(c, rsLlmClearR, "清除 Key", false, "__vc:r:llmclear".equals(pressedKey));
        String llmHint = "off".equals(asstLlmMode) ? "大模型未启用 · 支持 DeepSeek / OpenAI 兼容 / 本地 Ollama"
                : (asstLlmConfigured ? ("当前大模型：" + llmModeLabel() + " · " + (asstLlmModelDraft.isEmpty() ? "未填模型名" : asstLlmModelDraft) + "（只发识别文本，不传音频）")
                                     : "已选模式，还没填 Base URL / 模型名");
        textCShrink(c, llmHint, rsLlmClearR[2] + 14f, rsLlmSaveR[1] + 26f, 12.5f, 10f, C.al(C.DIM, 228), Paint.Align.LEFT, false, vxr - rsLlmClearR[2] - 16f);

        // 5 语音唤醒
        drawWakeControls(c);

        // 6 声纹
        sec = cy + 54f + 128f + 88f + 138f + 232f + 142f;
        textC(c, "声纹", vx, sec + 14f, 16f, C.al(C.MINT, 232), Paint.Align.LEFT, true);
        textM(c, "确认机主本人 · 校准麦克风（不改变识别词库）· 20 字两遍", vx + 46f, sec + 13f, 11f, C.al(C.DIM, 222), Paint.Align.LEFT, false);
        textC(c, "校验", vx, rsVpModeR[0][1] + 27f, 13f, C.al(C.MINT, 232), Paint.Align.LEFT, true);
        String[] vpm = {"关闭", "仅唤醒", "全部"};
        for (int i = 0; i < 3; i++) drawRsChip(c, rsVpModeR[i], vpm[i], vpMode == i, ("__vc:r:vpmode:" + i).equals(pressedKey));
        textC(c, "位置", vx + 372f, rsVpModeR[0][1] + 27f, 13f, C.al(C.MINT, 232), Paint.Align.LEFT, true);
        String[] vpl = {"手机本地", "电脑远端"};
        for (int i = 0; i < 2; i++) drawRsChip(c, rsVpLocR[i], vpl[i], vpLoc == i, ("__vc:r:vploc:" + i).equals(pressedKey));
        textC(c, "阈值", vx + 662f, rsVpModeR[0][1] + 27f, 13f, C.al(C.MINT, 232), Paint.Align.LEFT, true);
        String[] vpt = {"宽松", "标准", "严格"};
        for (int i = 0; i < 3; i++) drawRsChip(c, rsVpThrR[i], vpt[i], vpThr == i, ("__vc:r:vpthr:" + i).equals(pressedKey));
        String vpStatus;
        if (vpLoc == 0) vpStatus = vpLocalEnrolled ? "本地声纹：已录入（手机本地，不联网）" : "本地声纹：未录入";
        else vpStatus = asstInstalled ? (vpRemoteEnrolled ? "电脑远端声纹：已录入（" + vpRemoteDim + " 维）" : (vpRemoteReady ? "电脑远端声纹：未录入" : "电脑远端声纹：组件不可用")) : "电脑远端声纹：需先安装语音助手扩展包";
        textCShrink(c, vpStatus, vx, rsVpEnrollR[1] + 26f, 13.5f, 10f, C.al(C.DIM, 236), Paint.Align.LEFT, false, rsVpEnrollR[0] - vx - 16f);
        drawRsChip(c, rsVpEnrollR, (vpLocalEnrolled || vpRemoteEnrolled) ? "重新录入" : "开始录入", false, "__vc:r:vpenroll".equals(pressedKey));
        drawRsChip(c, rsVpDelR, "删除声纹", false, "__vc:r:vpdel".equals(pressedKey));
        float hy = rsVpHoldR[1];
        float tx = rsVpHoldR[2] + 16f, tw2 = vxr - tx;
        if (vpEnrollPass > 0) {
            String prompt = "第 " + (vpEnrollPass >= 2 ? 2 : 1) + "/2 遍：按住左侧按钮读完：" + VP_READ_TEXT;
            textCShrink(c, prompt, tx, hy + 20f, 14f, 10.5f, C.al(C.CREAM, 238), Paint.Align.LEFT, false, tw2);
            String note = vpEnrollBusy == 2 ? "正在提取声纹…" : (vpNote == null ? "" : vpNote);
            textCShrink(c, note, tx, hy + 42f, 12.5f, 9.5f, C.al(C.AMBER, 236), Paint.Align.LEFT, false, tw2);
        } else {
            String hint = (vpNote != null && !vpNote.isEmpty()) ? vpNote : "点「开始录入」后按住「按住朗读」读完 20 字，录两遍（相似度需 ≥0.60）";
            textCShrink(c, hint, tx, hy + 30f, 13f, 10f, C.al(C.DIM, 228), Paint.Align.LEFT, false, tw2);
        }
        boolean hp = vpHeld || "__vc:r:vp:hold".equals(pressedKey);
        boolean holdOn = vpEnrollPass > 0 && vpEnrollBusy != 2;
        bevel(c, rsVpHoldR[0], rsVpHoldR[1], rsVpHoldR[2], rsVpHoldR[3], 14f,
                hp ? C.al(C.AMBER, 70) : (holdOn ? C.al(C.PANEL, 235) : C.al(C.PANEL, 160)),
                holdOn ? C.al(hp ? C.AMBER : C.MINT, 215) : C.al(C.LINE2, 150), 1.8f);
        String hLabel = !holdOn ? "按住朗读" : (vpEnrollBusy == 1 ? "松开发送" : (vpEnrollBusy == 2 ? "处理中…" : ("按住朗读（第 " + (vpEnrollPass >= 2 ? 2 : 1) + " 遍）")));
        textCShrink(c, hLabel, (rsVpHoldR[0] + rsVpHoldR[2]) / 2f, rsVpHoldR[1] + 26f, 17f, 11f, holdOn ? C.CREAM : C.al(C.DIM, 220), Paint.Align.CENTER, true, (rsVpHoldR[2] - rsVpHoldR[0]) - 20f);
        textM(c, "HOLD TO ENROLL", (rsVpHoldR[0] + rsVpHoldR[2]) / 2f, rsVpHoldR[3] - 8f, 9f, C.al(C.DIM, 205), Paint.Align.CENTER, false);
        c.restore();
    }

    private void fireVoiceTab(String k) {
        if (k != null && k.startsWith("__vc:wpreset:")) {
            int idx;
            try { idx = Integer.parseInt(k.substring("__vc:wpreset:".length())); } catch (Exception e) { return; }
            if (idx < 0 || idx >= WakeWords.PRESETS.length) return;
            String w = WakeWords.PRESETS[idx];
            StringBuilder nb = new StringBuilder();
            for (String p : WakeWords.PRESETS) {
                boolean on = p.equals(w) ? !hasWakePreset(vcWakePresets, p) : hasWakePreset(vcWakePresets, p);
                if (on) { if (nb.length() > 0) nb.append('|'); nb.append(p); }
            }
            if (nb.length() == 0 && vcWakeCustom.isEmpty()) { notify("至少保留一个唤醒词（可先填自定义词）", false); return; }
            haptic(12);
            vcWakePresets = nb.toString();
            persistWakePrefs(); rebuildHits(); invalidate();
            return;
        }
        if (k != null && k.startsWith("__vc:wsens:")) {
            int idx;
            try { idx = Integer.parseInt(k.substring("__vc:wsens:".length())); } catch (Exception e) { return; }
            if (idx < 0 || idx > 2) return;
            haptic(12);
            vcWakeSens = idx;
            persistWakePrefs(); rebuildHits(); invalidate();
            notify("唤醒灵敏度：" + (idx == 0 ? "低" : (idx == 1 ? "中" : "高")), true);
            return;
        }
        if ("__vc:wake".equals(k)) {
            haptic(14);
            vcWake = !vcWake;
            if (vcWake) {
                if (vcWakePresets.isEmpty() && vcWakeCustom.isEmpty()) vcWakePresets = "星盒";
                wakeFlash = ""; wakeFlashUntil = 0L;
                if (wakeStateVal == 0) wakeStateVal = 1;
            } else {
                wakeStateVal = 0; wakePartial = ""; wakeFlash = ""; wakeFlashUntil = 0L;
            }
            persistWakePrefs(); rebuildHits(); invalidate();
            notify(vcWake ? ("语音唤醒已开启：回到主驾驶舱说「" + wakeWordSummary() + "」") : "语音唤醒已关闭", true);
            return;
        }
        if ("__vc:wtext".equals(k)) {
            haptic(10);
            inputField = "vc_wake_text";
            inputText = vcWakeCustom == null ? "" : vcWakeCustom;
            inputCursor = inputText.length();
            if (listener != null) listener.onInputRequested("vc_wake_text", inputText, inputCursor);
            rebuildHits(); invalidate();
            return;
        }
        if ("__vc:wsave".equals(k)) {
            haptic(12);
            if ("vc_wake_text".equals(inputField)) commitInput(); else commitWakeCustom(vcWakeCustom);
            return;
        }
        if (k != null && k.startsWith("__vc:model:")) {
            String want = k.endsWith("smallctc") ? "smallctc" : "zh14m";
            if (!want.equals(vcModel)) {
                haptic(12);
                vcModel = want;
                vcStateVal = 0; vcPartial = "";
                String label = "smallctc".equals(vcModel) ? "small-CTC" : "14M 标准";
                if (listener != null) listener.onVoiceCmdModelChanged(vcModel);
                setVoiceResult(true, "已切换识别模型：" + label + " · 正在准备…");
                addVoiceLog("切换模型 → " + label);
                rebuildHits(); invalidate();
            }
            return;
        }
        if ("__vc:enable".equals(k)) {
            haptic(12);
            vcEnabled = !vcEnabled;
            if (!vcEnabled) cancelVoiceSession();
            persistVoicePrefs(); rebuildHits(); invalidate();
            return;
        }
        if ("__vc:confirm_toggle".equals(k)) {
            haptic(12);
            vcConfirm = !vcConfirm;
            persistVoicePrefs(); rebuildHits(); invalidate();
            return;
        }
        if ("__vc:pinyin".equals(k)) {
            haptic(12);
            vcPinyin = !vcPinyin;
            persistVoicePrefs(); rebuildHits(); invalidate();
            notify(vcPinyin ? "拼音优先已开启：先按拼音锁定同音字指令" : "拼音优先已关闭", true);
            return;
        }
        if ("__vc:debug".equals(k)) {
            haptic(12);
            vcDebug = !vcDebug;
            if (!vcDebug) vcLog.clear();
            persistVoicePrefs(); layoutSettingsContent(); rebuildHits(); invalidate();
            notify(vcDebug ? "调试模式已开启：只识别与匹配，不发送动作" : "调试模式已关闭", true);
            return;
        }
        if ("__vc:reload".equals(k)) {
            haptic(12);
            vcError = ""; vcPartial = ""; vcStateVal = 0;
            if (listener != null) listener.onVoiceCmdReload();
            notify("正在重置离线识别引擎…", true);
            invalidate();
            return;
        }
        if ("__vc:text".equals(k)) {
            haptic(10);
            inputField = "vc_text";
            inputText = vcInput;
            inputCursor = inputText.length();
            if (listener != null) listener.onInputRequested("vc_text", inputText, inputCursor);
            rebuildHits(); invalidate();
            return;
        }
        if ("__vc:send".equals(k)) {
            haptic(12);
            if ("vc_text".equals(inputField)) commitInput(); else runVoiceTextSim();
            return;
        }
        if ("__vc:confirm_yes".equals(k)) { haptic(16); doConfirmPending(true); return; }
        if ("__vc:confirm_no".equals(k)) { haptic(12); doConfirmPending(false); return; }
    }
    private void runVoiceTextSim() {
        String t = vcInput == null ? "" : vcInput.trim();
        if (t.isEmpty()) { notify("请先在输入框里输入一句话", false); return; }
        if (vcConfirmPending != null) {
            if (VoiceCommandMatcher.isConfirmWord(t)) { doConfirmPending(true); return; }
            if (VoiceCommandMatcher.isCancelWord(t)) { doConfirmPending(false); return; }
            vcConfirmPending = null;
            rebuildHits();
        }
        vcRaw = t; vcLastMs = 0;
        handleVoiceText(t, "文字模拟", 0);
    }
    private void handleVoiceText(String raw, String source, long ms) {
        VoiceCommandMatcher.Match m = VoiceCommandMatcher.match(raw, vcPinyin);
        vcRaw = raw; vcNorm = m.norm; vcLastMs = ms;
        vcMatchedAction = m.action == null ? "" : m.action;
        vcMatchedLabel = m.label;
        vcMethod = m.method;
        if (m.ambiguous) {
            setVoiceResult(false, "有歧义：" + m.note + "，请说得更具体");
            addVoiceLog(source + "「" + raw + "」→ 歧义 " + m.note);
            return;
        }
        if (m.action == null) {
            setVoiceResult(false, "未识别指令：「" + raw + "」");
            addVoiceLog(source + "「" + raw + "」→ 未匹配");
            return;
        }
        if (vcConfirm && m.confirm) {
            vcConfirmPending = m.action;
            vcConfirmLabel = m.label;
            vcConfirmUntil = now() + 6000L;
            setVoiceResult(true, "识别为「" + m.label + "」· 需要二次确认：点「确认执行」或再说“确认”");
            addVoiceLog(source + "「" + raw + "」→ " + m.label + "（" + m.action + "）需确认");
            rebuildHits(); invalidate();
            return;
        }
        executeVoiceAction(m.action, m.label, source, raw);
    }
    private void doConfirmPending(boolean yes) {
        if (vcConfirmPending == null) return;
        String act = vcConfirmPending, lbl = vcConfirmLabel;
        vcConfirmPending = null;
        rebuildHits();
        if (yes) executeVoiceAction(act, lbl, "确认", lbl);
        else { setVoiceResult(false, "已取消执行：" + lbl); addVoiceLog("取消 " + lbl); invalidate(); }
    }
    private void executeVoiceAction(String action, String label, String source, String raw) {
        if (vcDebug) {
            setVoiceResult(true, "调试模式 · 将执行「" + label + "」(" + action + ") · 未发送");
            addVoiceLog(source + "「" + raw + "」→ " + label + " → 模拟执行（调试，不发送）");
            return;
        }
        if (preview) {
            setVoiceResult(true, "预览模式：未发送到游戏 · " + label);
            addVoiceLog(source + "「" + raw + "」→ " + label + " → 预览模式未发送");
            return;
        }
        Snapshot s = snap;
        if (s == null || !"live".equals(s.bridgeStatus)) {
            setVoiceResult(false, "未连接桥接，未发送：" + label);
            addVoiceLog(source + "「" + raw + "」→ " + label + " → 未连接桥接");
            return;
        }
        long t = now();
        if (t - vcLastExec < 1200L) {
            setVoiceResult(false, "操作太快 · 请稍等再试");
            return;
        }
        if (!K_START.equals(action) && !availFor(action)) {
            setVoiceResult(false, "「" + label + "」当前不可用");
            addVoiceLog(source + "「" + raw + "」→ " + label + " → 当前不可用");
            return;
        }
        vcLastExec = t;
        if (K_START.equals(action)) {
            fire(K_START);
        } else {
            Btn b = findBtn(action);
            if (b != null) {
                fire(action);
            } else {
                boolean gs = groundSimAction(action);
                String actOut = resolveGroundAction(action);
                if (gs) { updateStates(s); fillPanels(s); rebuildHits(); invalidate(); }
                sendAction(actOut);
            }
        }
        setVoiceResult(true, "已执行：「" + label + "」(" + action + ")");
        addVoiceLog(source + "「" + raw + "」→ " + label + " → 已执行");
    }

    // 语音指令页：按住说话 + 调试模式 + 指令表
    private void drawVoiceTab(Canvas c, long t) {
        float cx = setContentR[0], cy = setContentR[1], vx = cx + 12f, vxr = setContentR[2] - 12f, vw = vxr - vx;
        c.save();
        c.clipRect(setContentR[0], setContentR[1], setContentR[2], setContentR[3]);
        c.translate(0f, -settingsScroll);
        long nw = now();
        // header
        textC(c, "语音指令", vx, cy + 34f, 27f, C.CREAM, Paint.Align.LEFT, true);
        textM(c, "VOICE COMMAND · 按住说话调试 · 识别配置在「识别设置」", vx + 120f, cy + 32f, 12.5f, C.al(C.DIM, 228), Paint.Align.LEFT, false);
        boolean rl = "__vc:reload".equals(pressedKey);
        bevel(c, vcReloadR[0], vcReloadR[1], vcReloadR[2], vcReloadR[3], 12f,
                rl ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 228), C.al(C.LINE2, 205), rl ? 2.0f : 1.3f);
        textC(c, "重载识别引擎", (vcReloadR[0] + vcReloadR[2]) / 2f, vcReloadR[1] + 28f, 15f, C.al(C.CREAM, 232), Paint.Align.CENTER, true);
        // debug banner
        if (vcDebug) {
            float by0 = cy + 50f;
            bevel(c, vx, by0, vxr, by0 + 38f, 10f, C.al(C.RED, 40), C.al(C.RED, 220), 1.8f);
            textCShrink(c, "调试模式 · 只识别与匹配，不发送任何游戏动作（无需连接桥接或打开游戏）",
                    vx + 18f, by0 + 26f, 15.5f, 11f, C.al(C.lighten(C.RED, 0.28f), 248), Paint.Align.LEFT, true, vw - 36f);
        }
        // PTT button
        float[] p = vcPttR;
        boolean held = vcPttHeld || vcStateVal == 2;
        boolean loading = vcStateVal == 1, fin = vcStateVal == 3;
        float pulse = 0.5f + 0.5f * (float) Math.sin(nw / 190.0);
        int pttAcc = !vcEnabled ? C.DIM : (held ? C.AMBER : ((loading || fin) ? C.SKY : C.MINT));
        if (held) bevel(c, p[0] - 4f, p[1] - 4f, p[2] + 4f, p[3] + 4f, 20f, 0, C.al(pttAcc, 40 + (int) (70 * pulse)), 6f);
        bevel(c, p[0], p[1], p[2], p[3], 16f,
                held ? C.al(C.AMBER, 52) : C.al(C.PANEL, 232),
                C.al(pttAcc, held ? 245 : 205), held ? 2.8f : 1.8f);
        float mcx = p[0] + 62f, mcy = (p[1] + p[3]) / 2f;
        int micCol = held ? C.AMBER : C.al(pttAcc, 235);
        rr(c, mcx - 13f, mcy - 38f, mcx + 13f, mcy + 4f, 13f, C.al(micCol, held ? 242 : 205));
        ring(c, mcx, mcy - 16f, 24f, C.al(micCol, 220), 3.2f);
        line(c, mcx, mcy + 12f, mcx, mcy + 30f, micCol, 3.2f);
        line(c, mcx - 14f, mcy + 30f, mcx + 14f, mcy + 30f, micCol, 3.2f);
        String pttTxt = !vcEnabled ? "语音指令已关闭" : (held ? "松开发送" : (loading ? "准备中…" : (fin ? "识别中…" : "按住说话")));
        textC(c, pttTxt, p[0] + 116f, mcy + 8f, 31f, held ? C.CREAM : C.al(C.CREAM, 240), Paint.Align.LEFT, true);
        textM(c, "中文离线识别 · 按住说话，松开自动识别", p[0] + 116f, mcy + 38f, 12.5f, C.al(C.DIM, 226), Paint.Align.LEFT, false);
        // status box
        float[] st = vcStatusR;
        bevel(c, st[0], st[1], st[2], st[3], 14f, C.al(C.PANEL, 222), C.al(C.LINE2, 190), 1.4f);
        String stateTxt; int stateCol = C.al(C.MINT, 232);
        if (vcStateVal == 1) { stateTxt = "正在准备离线识别引擎（首次加载模型需 1–3 秒）…"; stateCol = C.al(C.SKY, 242); }
        else if (vcStateVal == 2) { stateTxt = "正在聆听…松开结束"; stateCol = C.al(C.AMBER, 246); }
        else if (vcStateVal == 3) { stateTxt = "识别中…"; stateCol = C.al(C.SKY, 242); }
        else { stateTxt = vcEnabled ? (vcDebug ? "调试模式 · 待命" : "待命 · 按住左侧按钮说话") : "语音指令已关闭"; stateCol = C.al(C.DIM, 236); }
        textCShrink(c, stateTxt, st[0] + 16f, st[1] + 28f, 15.5f, 11f, stateCol, Paint.Align.LEFT, true, (st[2] - st[0]) - 32f);
        String live = vcStateVal == 2 ? vcPartial : (vcStateVal == 3 ? "…" : vcRaw);
        if (live == null || live.isEmpty()) live = "（这里会显示识别到的文字）";
        textCShrink(c, live, st[0] + 16f, st[1] + 80f, 26f, 14f, C.al(C.CREAM, 244), Paint.Align.LEFT, true, (st[2] - st[0]) - 32f);
        if (vcLastMs > 0 && vcStateVal == 0 && vcRaw != null && !vcRaw.isEmpty()) {
            textM(c, "RECOGNIZED IN " + vcLastMs + " ms", st[0] + 16f, st[3] - 10f, 10.5f, C.al(C.DIM, 212), Paint.Align.LEFT, false);
        }
        // toggles
        drawVcToggle(c, vcEnableR, "启用语音指令", "ENABLED", vcEnabled, "__vc:enable", false);
        drawVcToggle(c, vcConfirmR, "二次确认", "CONFIRM DANGEROUS", vcConfirm, "__vc:confirm_toggle", false);
        drawVcToggle(c, vcDebugR, "调试模式", "DEBUG · 不发送动作", vcDebug, "__vc:debug", true);
        // result card
        float[] r = vcResultR;
        int cardAcc = vcConfirmPending != null ? C.AMBER : (vcHasResult ? (vcResultOk ? C.MINT : C.RED) : C.LINE2);
        bevel(c, r[0], r[1], r[2], r[3], 14f, C.al(C.PANEL, 224), C.al(cardAcc, 185), 1.6f);
        textC(c, "最近一次结果", r[0] + 16f, r[1] + 28f, 15f, C.al(C.MINT, 236), Paint.Align.LEFT, true);
        if (vcHasResult) {
            int rc = vcResultOk ? C.al(C.LIME, 246) : C.al(C.RED, 246);
            textCShrink(c, vcResultText, r[0] + 16f, r[1] + 62f, 21f, 12f, rc, Paint.Align.LEFT, true, (r[2] - r[0]) - 32f);
            String line1 = "归一化：" + (vcNorm == null || vcNorm.isEmpty() ? "—" : vcNorm) + "    耗时：" + (vcLastMs > 0 ? vcLastMs + " ms" : "—");
            String line2 = (vcMatchedAction == null || vcMatchedAction.isEmpty()) ? "匹配：—"
                    : ("匹配：" + vcMatchedLabel + "  →  " + vcMatchedAction + (vcMethod.isEmpty() ? "" : "  [" + vcMethod + "]"));
            float lineMaxW = (r[2] - r[0]) - (vcConfirmPending != null ? 440f : 32f);
            textCShrink(c, line1, r[0] + 16f, r[1] + 96f, 15f, 11f, C.al(C.CREAM, 228), Paint.Align.LEFT, false, lineMaxW);
            textCShrink(c, line2, r[0] + 16f, r[1] + 122f, 15f, 11f, C.al(C.CREAM, 228), Paint.Align.LEFT, false, lineMaxW);
        } else {
            textC(c, "按住「按住说话」开始，识别结果与匹配动作会显示在这里", r[0] + 16f, r[1] + 76f, 16f, C.al(C.DIM, 232), Paint.Align.LEFT, false);
            textM(c, "OFFLINE · SHERPA-ONNX · CHINESE STREAMING ZIPFORMER", r[0] + 16f, r[1] + 108f, 11f, C.al(C.DIM2, 235), Paint.Align.LEFT, false);
        }
        if (vcConfirmPending != null) {
            long leftMs = Math.max(0L, vcConfirmUntil - nw);
            textCShrink(c, "等待确认：" + vcConfirmLabel + " · " + ((leftMs + 999) / 1000) + " 秒内点确认 / 取消，也可说“确认”或“取消”",
                    r[0] + 16f, r[1] + 152f, 14.5f, 10.5f, C.al(C.AMBER, 242), Paint.Align.LEFT, true, (r[2] - r[0]) - 440f);
            boolean yp = "__vc:confirm_yes".equals(pressedKey), np = "__vc:confirm_no".equals(pressedKey);
            bevel(c, vcConfirmYesR[0], vcConfirmYesR[1], vcConfirmYesR[2], vcConfirmYesR[3], 12f,
                    yp ? C.al(C.AMBER, 235) : C.al(C.mix(C.AMBER, C.PANEL, 0.45f), 245), C.lighten(C.AMBER, 0.2f), 1.8f);
            textC(c, "确认执行", (vcConfirmYesR[0] + vcConfirmYesR[2]) / 2f, vcConfirmYesR[1] + 31f, 19f, C.CREAM, Paint.Align.CENTER, true);
            bevel(c, vcConfirmNoR[0], vcConfirmNoR[1], vcConfirmNoR[2], vcConfirmNoR[3], 12f,
                    np ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 235), C.al(C.LINE2, 210), 1.6f);
            textC(c, "取消", (vcConfirmNoR[0] + vcConfirmNoR[2]) / 2f, vcConfirmNoR[1] + 31f, 19f, C.al(C.CREAM, 235), Paint.Align.CENTER, true);
        }
        // debug tools
        if (vcDebug) {
            float dbgY = r[3] + 14f;
            textC(c, "调试工具", vx, dbgY + 20f, 17f, C.al(C.RED, 242), Paint.Align.LEFT, true);
            textM(c, "TEXT SIMULATION · 手输一句话测试匹配，不需要麦克风", vx + 86f, dbgY + 18f, 11f, C.al(C.DIM, 222), Paint.Align.LEFT, false);
            boolean editing = "vc_text".equals(inputField);
            float[] f = vcTextR;
            bevel(c, f[0], f[1], f[2], f[3], 12f, C.al(C.PANEL, 235),
                    editing ? C.lighten(C.MINT, 0.25f) : C.al(C.LINE2, 205), editing ? 2.2f : 1.4f);
            String tv = editing ? inputText : vcInput;
            if (tv == null || tv.isEmpty()) {
                textC(c, "点此输入一句话，例如：收起起落架 / 打开护盾 / 关闭主电源", f[2] - f[0] > 420f ? f[0] + 16f : f[0] + 16f, f[1] + 36f, 17f, C.al(C.DIM, 206), Paint.Align.LEFT, false);
            } else {
                textCShrink(c, tv, f[0] + 16f, f[1] + 36f, 19f, 12f, C.al(C.CREAM, 242), Paint.Align.LEFT, false, (f[2] - f[0]) - 32f);
            }
            if (editing) {
                int cur = Math.max(0, Math.min(inputCursor, tv.length()));
                float cxp = f[0] + 16f + measureRaw(tv.substring(0, cur), 19f, false, false) + 2f;
                line(c, cxp, f[1] + 16f, cxp, f[3] - 14f, C.al(C.MINT, 235), 2f);
            }
            boolean sp = "__vc:send".equals(pressedKey);
            bevel(c, vcSendR[0], vcSendR[1], vcSendR[2], vcSendR[3], 12f,
                    sp ? C.al(C.MINT, 235) : C.al(C.mix(C.MINT, C.PANEL, 0.5f), 235), C.lighten(C.MINT, 0.25f), 1.8f);
            textC(c, "模拟识别", (vcSendR[0] + vcSendR[2]) / 2f, vcSendR[1] + 34f, 18f, C.CREAM, Paint.Align.CENTER, true);
            // 最近 5 条调试日志
            if (vcLog.isEmpty()) {
                textC(c, "（暂无调试日志）", vx, dbgY + 134f, 14f, C.al(C.DIM, 210), Paint.Align.LEFT, false);
            } else {
                for (int i = 0; i < vcLog.size(); i++) {
                    textCShrink(c, vcLog.get(i), vx, dbgY + 134f + i * 22f, 14f, 10f, C.al(C.CREAM, 220), Paint.Align.LEFT, false, vw);
                }
            }
        }
        // command list
        textC(c, "支持的指令（" + VoiceCommandsData.COMMANDS.length + " 条 · 需确认的指令以橙色标注）", vx, vcListY - 14f, 18f, C.al(C.MINT, 240), Paint.Align.LEFT, true);
        int cols = vw >= 1180f ? 2 : 1;
        float gap = 12f, cellW = (vw - (cols - 1) * gap) / cols, cellH = 48f;
        for (int i = 0; i < VoiceCommandsData.COMMANDS.length; i++) {
            String[] cmd = VoiceCommandsData.COMMANDS[i];
            int col = i % cols, row = i / cols;
            float x = vx + col * (cellW + gap), y = vcListY + row * 56f;
            bevel(c, x, y, x + cellW, y + cellH, 10f, C.al(C.PANEL, 202), C.al(C.LINE2, 152), 1.1f);
            textC(c, cmd[1], x + 14f, y + 30f, 17f, C.al(C.CREAM, 238), Paint.Align.LEFT, true);
            float lw = measure(cmd[1], 17f, true, false);
            String al = cmd[3].replace('|', ' ');
            boolean cf = "1".equals(cmd[2]);
            if (cf) textC(c, "需确认", x + cellW - 12f, y + 30f, 12.5f, C.al(C.AMBER, 236), Paint.Align.RIGHT, true);
            textCShrink(c, al, x + 14f + lw + 14f, y + 29f, 13f, 9.5f,
                    cf ? C.al(C.AMBER, 226) : C.al(C.DIM, 222), Paint.Align.LEFT, false, cellW - lw - (cf ? 86f : 40f));
        }
        c.restore();
    }

    private static boolean hasWakePreset(String csv, String w) {
        return csv != null && ("|" + csv + "|").contains("|" + w + "|");
    }

    private String wakeWordSummary() {
        StringBuilder sb = new StringBuilder();
        String ps = vcWakePresets == null ? "" : vcWakePresets;
        if (!ps.isEmpty()) sb.append(ps.replace('|', '/'));
        if (vcWakeCustom != null && !vcWakeCustom.isEmpty()) {
            if (sb.length() > 0) sb.append("+");
            sb.append(vcWakeCustom);
        }
        return sb.length() == 0 ? "星盒" : sb.toString();
    }

    private void persistWakePrefs() {
        if (listener != null) listener.onWakeSettingChanged(vcWake, vcWakePresets, vcWakeCustom, vcWakeSens);
    }

    private void commitWakeCustom(String raw) {
        String w = raw == null ? "" : raw.trim();
        String err = WakeWords.validateCustom(w);
        inputField = null;
        if (!err.isEmpty()) {
            notify(err, false);
            invalidate();
            return;
        }
        vcWakeCustom = w;
        persistWakePrefs();
        rebuildHits(); invalidate();
        notify(w.isEmpty() ? "已清空自定义唤醒词" : "自定义唤醒词已保存：" + w, true);
    }

    private void drawWakeChip(Canvas c, float[] q, String label, boolean on, boolean pressed, boolean small) {
        bevel(c, q[0], q[1], q[2], q[3], 12f, on ? C.al(C.MINT, 58) : (pressed ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 228)),
                on ? C.lighten(C.MINT, 0.22f) : C.al(C.LINE2, 205), on ? 2f : 1.3f);
        textCShrink(c, label, (q[0] + q[2]) / 2f, q[1] + 28f, small ? 15f : 14.5f, 10f,
                on ? C.CREAM : C.al(C.CREAM, 224), Paint.Align.CENTER, on, (q[2] - q[0]) - 10f);
    }

    private void drawVcToggle(Canvas c, float[] q, String label, String en, boolean on, String key, boolean danger) {
        boolean pr = key.equals(pressedKey);
        int acc = danger ? C.RED : C.MINT;
        bevel(c, q[0], q[1], q[2], q[3], 12f, on ? C.al(acc, 58) : (pr ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 228)),
                on ? C.lighten(acc, 0.22f) : C.al(C.LINE2, 205), on ? 2.2f : 1.4f);
        dot(c, q[0] + 20f, (q[1] + q[3]) / 2f, 6.5f, on ? C.al(acc, 245) : C.al(C.LINE2, 235));
        textC(c, label + (on ? " 开" : " 关"), q[0] + 38f, q[1] + 24f, 17f, on ? C.CREAM : C.al(C.CREAM, 224), Paint.Align.LEFT, true);
        textM(c, en, q[0] + 38f, q[1] + 43f, 9.5f, C.al(C.DIM, 214), Paint.Align.LEFT, false);
    }

    private void drawVcModelTile(Canvas c, float[] q, String title, String sub, String key, String hitKey) {
        boolean on = key.equals(vcModel), pr = hitKey.equals(pressedKey);
        bevel(c, q[0], q[1], q[2], q[3], 12f, on ? C.al(C.MINT, 58) : (pr ? C.al(C.PANEL2, 255) : C.al(C.PANEL, 228)),
                on ? C.lighten(C.MINT, 0.22f) : C.al(C.LINE2, 205), on ? 2.2f : 1.4f);
        dot(c, q[0] + 18f, (q[1] + q[3]) / 2f, 5.5f, on ? C.al(C.MINT, 245) : C.al(C.LINE2, 235));
        textC(c, title, q[0] + 34f, q[1] + 21f, 15.5f, on ? C.CREAM : C.al(C.CREAM, 226), Paint.Align.LEFT, true);
        textC(c, sub, q[0] + 34f, q[1] + 38f, 11f, C.al(C.DIM, 220), Paint.Align.LEFT, false);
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

    // =====================================================================
    // 17.0.6Beta 小队远程信息共享 —— 全屏小队屏（与 app/public/cockpit.js 同版式同配色）
    // =====================================================================
    private static void set4(float[] r, float x, float y, float w, float h) { r[0] = x; r[1] = y; r[2] = x + w; r[3] = y + h; }

    /** Static geometry of the squad page (called from layout(); circles/toggles are drawn from these). */
    private void layoutSquad() {
        set4(squadBackR, W - M - 186f - 102f, 19f, 204f, 58f);
        float x0 = M + 10f, x1 = W - M - 10f, y0 = 96f, y1 = DH - M - 10f, gap = 18f;
        float pw = (x1 - x0 - gap) / 2f;
        float lx = x0, ly = y0;
        set4(squadFieldR[0], lx + 26f, ly + 140f, pw - 52f, 62f);
        set4(squadCreateR, lx + 26f, ly + 222f, pw - 52f, 70f);
        float rx = x0 + pw + gap, ry = y0;
        set4(squadFieldR[1], rx + 26f, ry + 140f, pw - 52f, 56f);
        float halfW = (pw - 52f - 14f) / 2f;
        set4(squadFieldR[2], rx + 26f, ry + 230f, halfW, 56f);
        set4(squadFieldR[3], rx + 26f + halfW + 14f, ry + 230f, halfW, 56f);
        set4(squadJoinR, rx + 26f, ry + 328f, pw - 52f, 70f);
        // 17.0.6Beta v5：移动端小队未连接页 = 上下两板块（创建在上 / 加入在下）可滑动，高度按教程换行动态计算
        layoutSquadForm(M + 10f, W - M - 10f, 96f);
        sqFormScrollMax = Math.max(0f, sqFormTotal - (y1 - y0));
        // ---- 已加入：顶条（重新生成 / 复制邀请码 / 离开 / 语音告警）+ 成员列表滚动区 + 对讲机底栏
        float xl0 = M + 10f, xl1 = W - M - 10f;
        // 17.0.6Beta adjust（移动端字号放大）：顶条更高、按钮更大
        float bh = 52f, by = 92f + 12f;
        float bx = xl1 - 12f;
        bx -= 168f; set4(squadLeaveR, bx, by, 168f, bh); bx -= 10f;
        bx -= 158f; set4(squadRotateR, bx, by, 158f, bh); bx -= 10f;
        bx -= 178f; set4(squadInviteR, bx, by, 178f, bh); bx -= 10f;
        bx -= 180f; set4(squadAlertsR, bx, by, 180f, bh);
        // list / bottom-bar bands (shared with drawSquadRoom + onSquadTouch)
        sqBarTop = DH - M - 10f - SQ_BAR_H;
        sqListTop = 176f;
        sqListBottom = sqBarTop - 12f;
        // radio bottom bar（v4 单行重排，无左侧文字列 / 无水印）：
        //   [关闭][保持开启][按下说话] | [麦克风 开][扬声器 开] | [图标+▼+麦克风音量] [图标+▼+接收音量] | [按住说话 / 状态]
        float rowH = 78f, rowY = sqBarTop + (SQ_BAR_H - rowH) / 2f;
        float barX = xl0 + 14f;
        float segW = 112f, segGap = 6f;
        set4(sqRadioOffR, barX, rowY, segW, rowH); barX += segW + segGap;
        set4(sqRadioVoxR, barX, rowY, segW, rowH); barX += segW + segGap;
        set4(sqRadioPttModeR, barX, rowY, segW, rowH); barX += segW + 12f;
        float togW = 150f, togGap = 6f;
        set4(sqMicR, barX, rowY, togW, rowH); barX += togW + togGap;
        set4(sqSpkR, barX, rowY, togW, rowH); barX += togW + 12f;
        float pttW = 196f;
        float pttX = xl1 - 14f - pttW;
        set4(sqPttBtnR, pttX, rowY, pttW, rowH);
        float volGap = 10f;
        float volW = Math.max(170f, (pttX - 12f - barX - volGap) / 2f);
        set4(sqSliderR[0], barX, rowY, volW, rowH); barX += volW + volGap;
        set4(sqSliderR[1], barX, rowY, Math.max(170f, pttX - 12f - barX), rowH);
        // 设备菜单触发区：音量块左侧的图案标志（含其正上方的倒三角 ▼）
        set4(sqDevMicR, sqSliderR[0][0], sqSliderR[0][1], 50f, rowH);
        set4(sqDevSpkR, sqSliderR[1][0], sqSliderR[1][1], 50f, rowH);
    }

    private boolean squadJoined() {
        return squadUi != null && squadUi.room != null && squadUi.room.members != null && !squadUi.room.members.isEmpty();
    }

    public boolean isSquadOpen() { return squadOpen; }

    /** Back key / back button: leave the squad page (never leaves the room). */
    public void closeSquad() {
        if (!squadOpen) return;
        commitInput();
        squadStopPttHold();
        squadOpen = false; pressedKey = null; squadKickAsk = ""; sqSliderDrag = null; sqTapId = null; sqDragScroll = false;
        // 从小队页返回主界面：光点重新从 0 渐显（进场动画可见）
        sqOrbit.clear(); sqOrbitOut.clear(); sqOrbitScene = -1;
        sqOrbitHits.clear(); sqOrbitLabelId = ""; sqOrbitLabelUntil = 0L;
        sqDevMenu = null;
        sqFormPress = null; sqFormDragging = false; sqFormMoved = false;
        rebuildHits(); invalidate();
    }

    /** Activity.onPause: never leave a press-to-talk / radio transmit request hanging in the background. */
    public void onAppPause() {
        squadStopPttHold();
        if (vbDown || "listening".equals(vbState)) {
            vbDown = false; handler.removeCallbacks(vbLong);
            if ("listening".equals(vbState)) vbEnd();
        }
        if (inputField != null && inputField.startsWith("sq_")) commitInput();
    }

    /** 松开对讲机“按住说话” / 关闭 PTT 模式 / 离开页面时收尾，保证不会一直处于发射状态。 */
    private void squadStopPttHold() {
        if (sqPttVoxDown) {
            sqPttVoxDown = false;
            squadRadioPost("ptt", false);
        }
        sqSliderDrag = null;
    }

    public void setSquadVoiceAlerts(boolean on) { squadVoiceAlerts = on; invalidate(); }

    private void squadToast(String text, String type) {
        squadToast = text == null ? "" : text; squadToastType = type == null ? "dim" : type; squadToastAt = now();
    }

    private static String squadErrText(String code) {
        if ("room_full".equals(code)) return Lang.t("房间已满");
        if ("bad_code".equals(code)) return Lang.t("小队码错误或房间已关闭");
        if ("unreachable".equals(code) || "p2p_failed".equals(code)) return Lang.t("无法连接房主，请检查同一 Wi‑Fi 与防火墙");
        if ("bad_request".equals(code)) return Lang.t("请填写房主地址与 6 位小队码");
        if ("squad_disabled".equals(code)) return Lang.t("当前版本桥接不支持小队");
        if ("net".equals(code)) return Lang.t("桥接未响应");
        return Lang.t("小队服务未就绪");
    }

    private void requestSquadState() { if (listener != null) listener.onSquadApi("state", new JSONObject()); }

    private void requestInviteIfNeeded() {
        if (squadUi == null || !"host".equals(squadUi.role)) return;
        if (squadUi.invite != null && !squadUi.invite.isEmpty()) return;
        if (listener != null) listener.onSquadInvite();
    }

    /** REST answers from MainActivity (state / create / join / leave / rotate / kick). */
    public void onSquadApiResult(String action, boolean ok, JSONObject json, String err) {
        boolean wasBusy = squadBusy != null;
        squadBusy = null;
        if ("state".equals(action)) {
            if (ok && json != null) applySquadState(SquadState.parseState(json));
            if (squadOpen && squadJoined() && !preview && "host".equals(squadUi.role)) requestInviteIfNeeded();
            invalidate();
            return;
        }
        if ("devices".equals(action)) {
            // v4：音频设备枚举结果
            if (ok && json != null) {
                JSONArray arr = json.optJSONArray("devices");
                sqDevList = arr == null ? new JSONArray() : arr;
                if (squadUi.radio == null) squadUi.radio = new SquadState.Radio();
                squadUi.radio.micDevice = json.optString("micDevice", "");
                squadUi.radio.speakerDevice = json.optString("speakerDevice", "");
                squadUi.radio.micDeviceName = json.optString("micDeviceName", "");
                squadUi.radio.speakerDeviceName = json.optString("speakerDeviceName", "");
                sqDevMsg = json.optString("message", "");
            } else {
                sqDevList = new JSONArray();
                sqDevMsg = squadErrText("net");
            }
            invalidate();
            return;
        }
        if ("radio".equals(action)) {
            // 17.0.6Beta adjust: 对讲机设置 / PTT 状态回包 —— 以桥接返回的 radio 为准
            if (ok && json != null) {
                JSONObject ro = json.optJSONObject("radio");
                if (ro != null) squadUi.radio = SquadState.parseRadio(ro);
                if (!json.optBoolean("ok", true)) {
                    String msg = json.optString("message", "");
                    if (msg.isEmpty()) msg = json.optString("hint", "");
                    squadToast(msg.isEmpty() ? squadErrText(json.optString("error", "")) : msg, "err");
                }
            } else {
                // 桥接没响应：本地态回滚为“关闭”，避免一直误以为在发射
                if (squadUi.radio != null) { squadUi.radio.mode = "off"; squadUi.radio.transmitting = false; squadUi.radio.active = false; }
                squadToast(squadErrText("net"), "err");
            }
            invalidate();
            return;
        }
        if (ok && json != null) {
            boolean success = json.optBoolean("ok", true);
            String ec = json.optString("error", "");
            if (!"join".equals(action) && "bad_code".equals(ec)) success = false;
            if ("create".equals(action) || "join".equals(action)) {
                if (success) {
                    applySquadState(SquadState.parseState(json));
                    squadErrMsg = "";
                    String okText;
                    if ("join".equals(action)) okText = Lang.t("已加入小队");
                    else okText = Lang.t("已创建小队，点「复制邀请码」发给队友");
                    squadToast(okText, "ok");
                    if ("host".equals(squadUi.role)) requestInviteIfNeeded();
                    else if (ok) requestSquadState();
                } else {
                    String hint = json.optString("hint", "");
                    squadErrMsg = hint.isEmpty() ? squadErrText(ec) : hint;
                }
            } else if ("leave".equals(action)) {
                boolean wasHost = "host".equals(squadUi.role);
                squadUi.room = null; squadUi.role = ""; squadUi.invite = ""; squadKickAsk = "";
                squadStopPttHold(); sqExpanded.clear(); sqExpAnim.clear(); sqTrack.clear(); sqScroll = sqScrollTarget = sqScrollMax = 0f;
                sqInterruptAt.clear(); sqOrbit.clear(); sqOrbitHits.clear(); sqOrbitLabelId = ""; sqOrbitLabelUntil = 0L;
                squadToast(Lang.t(wasHost ? "已解散小队" : "已离开小队"), "ok");
                requestSquadState();
            } else if ("rotate".equals(action)) {
                String inv = json.optString("invite", "");
                if (!inv.isEmpty()) squadUi.invite = inv; else requestInviteIfNeeded();
                squadToast(Lang.t("已重新生成邀请码"), "ok");
                requestSquadState();
            } else if ("kick".equals(action)) {
                squadKickAsk = "";
                squadToast(Lang.t("已移出该队员"), "dim");
                requestSquadState();
            }
        } else {
            String msg;
            if (!ok || json == null) msg = squadErrText("net");
            else {
                String hint = json.optString("hint", "");
                msg = hint.isEmpty() ? squadErrText(json.optString("error", "")) : hint;
            }
            if ("create".equals(action) || "join".equals(action)) squadErrMsg = msg; else squadToast(msg, "err");
        }
        if (wasBusy) rebuildHits();
        invalidate();
    }

    public void applySquadState(SquadState.Ui ui) {
        if (ui == null) return;
        String oldSelf = squadUi == null ? "" : squadUi.selfId;
        squadUi = ui;
        if (squadUi.selfId == null || squadUi.selfId.isEmpty()) squadUi.selfId = oldSelf;
        if (!squadJoined()) { squadUi.role = ""; squadUi.invite = ""; }
        else if (squadUi.role == null || squadUi.role.isEmpty()) {
            squadUi.role = (!squadUi.selfId.isEmpty() && squadUi.selfId.equals(squadUi.room.hostId)) ? "host" : "member";
        }
        if ("host".equals(squadUi.role) && squadOpen) requestInviteIfNeeded();
        if (squadUi.room == null || squadUi.room.members == null || squadUi.room.members.isEmpty()) {
            sqExpanded.clear(); sqExpAnim.clear(); sqTrack.clear(); sqScroll = sqScrollTarget = sqScrollMax = 0f;
            sqInterruptAt.clear(); sqOrbit.clear();
        }
        rebuildHits(); invalidate();
    }

    /** SSE `squad`: full room snapshot (selfId is injected by the local bridge). */
    public void onSquadRoom(SquadState.Room room) {
        if (room == null) return;
        if (squadUi == null) squadUi = new SquadState.Ui();
        squadUi.room = room;
        if (room.selfId != null && !room.selfId.isEmpty()) squadUi.selfId = room.selfId;
        String role = (!squadUi.selfId.isEmpty() && squadUi.selfId.equals(room.hostId)) ? "host" : "member";
        squadUi.role = role;
        if ("member".equals(role)) squadUi.invite = "";
        squadUi.error = "";
        if (squadBusy != null && ("create".equals(squadBusy) || "join".equals(squadBusy))) squadBusy = null;
        if ("host".equals(role) && squadOpen) requestInviteIfNeeded();
        rebuildHits(); invalidate();
    }

    /** SSE `squad_event`: teammate downed/dead/low hull/shield break/offline or self kicked/disbanded. */
    public void onSquadEvent(SquadState.Ev ev) {
        if (ev == null || ev.type == null || ev.type.isEmpty()) return;
        // 17.0.6Beta adjust：量子中断 —— 对应成员栏转黄并持续 4 秒（不弹横幅不播报）
        if ("member.quantum_interrupt".equals(ev.type)) {
            String mid = ev.memberId;
            if ((mid == null || mid.isEmpty()) && ev.name != null && squadUi.room != null && squadUi.room.members != null) {
                for (SquadState.Member mm : squadUi.room.members) if (ev.name.equals(mm.name)) { mid = mm.id; break; }
            }
            if (mid != null && !mid.isEmpty()) sqInterruptAt.put(mid, now() + 4000L);
            invalidate(); return;
        }
        boolean self = ev.memberId != null && !ev.memberId.isEmpty() && ev.memberId.equals(squadUi.selfId);
        String t = ev.type;
        if ("room.disbanded".equals(t)) {
            squadUi.room = null; squadUi.role = ""; squadUi.invite = ""; squadKickAsk = "";
            squadToast(Lang.t("小队已解散"), "red"); haptic(22);
            requestSquadState(); rebuildHits(); invalidate(); return;
        }
        if ("member.kicked".equals(t) && self) {
            squadUi.room = null; squadUi.role = ""; squadUi.invite = ""; squadKickAsk = "";
            squadToast(Lang.t("你已被房主移出小队"), "red"); haptic(22);
            requestSquadState(); rebuildHits(); invalidate(); return;
        }
        if (self) return;
        String n = ev.name == null || ev.name.isEmpty() ? Lang.t("队友") : ev.name;
        String text = null, type = "dim";
        boolean voice = false;
        if ("member.downed".equals(t)) { text = Lang.f("队友 {0} 倒地，注意救援！", n); type = "red"; voice = true; }
        else if ("member.dead".equals(t)) { text = Lang.f("队友 {0} 阵亡", n); type = "red"; voice = true; }
        else if ("member.respawn".equals(t)) { text = Lang.f("队友 {0} 已重生", n); type = "ok"; voice = true; }
        else if ("member.low_hull".equals(t)) { text = Lang.f("队友 {0} 船体过低", n); type = "orange"; voice = true; }
        else if ("member.shield_break".equals(t)) {
            // 17.0.6Beta adjust: 巡航模式 (NAV) 护盾关闭属正常现象 —— 不发提示、不播报
            if (SquadState.isNav(squadMember(ev.memberId))) return;
            text = Lang.f("队友 {0} 护盾被击破", n); type = "orange"; voice = true;
        }
        else if ("member.offline".equals(t)) { text = Lang.f("队友 {0} 已离线", n); type = "dim"; }
        else if ("member.online".equals(t)) { text = Lang.f("队友 {0} 已上线", n); type = "ok"; }
        else if ("member.kicked".equals(t)) { text = Lang.f("队友 {0} 已离开小队", n); type = "dim"; }
        if (text == null) return;
        squadToast(text, type);
        if ("red".equals(type)) haptic(22);
        if (voice && squadVoiceAlerts && listener != null) listener.onSquadSpeak(text);
        invalidate();
    }

    public void onSquadInvite(String invite) {
        if (invite != null && !invite.isEmpty()) {
            squadUi.invite = invite;   // v5：只回填，不自动复制；由用户点「复制邀请码」
            invalidate();
        }
    }

    // ---- 17.0.6Beta adjust: 长按主界面中心圈 → 语音识别大气泡（原小队界面的语音识别整体移到这里）
    private void vbBegin() {
        vbActive = true; vbAt = now(); vbUntil = 0L; vbText = ""; vbReply = ""; vbMsg = ""; vbState = "listening";
        haptic(20);
        if (preview || listener == null) {
            vbState = "error"; vbMsg = Lang.t("请先连接桥接以使用语音识别"); vbUntil = now() + 2600L;
            invalidate(); return;
        }
        listener.onSquadPtt(true);
        invalidate();
    }

    private void vbEnd() {
        if (!"listening".equals(vbState)) return;
        vbState = "busy"; vbAt = now();
        haptic(8);
        if (listener != null) listener.onSquadPtt(false);
        invalidate();
    }

    public void onSquadPttResult(boolean press, boolean ok, JSONObject json, String err) {
        if (!vbActive) { invalidate(); return; }
        if (press) {
            if (!"listening".equals(vbState)) { invalidate(); return; }
            boolean fail = !ok || json == null;
            String msg = "";
            if (!fail) {
                boolean jok = json.optBoolean("ok", true);
                String st = json.optString("status", "");
                if (!jok || (!st.isEmpty() && !"listening".equals(st))) {
                    fail = true;
                    msg = json.optString("message", "");
                    if (msg.isEmpty()) msg = json.optString("hint", "");
                }
            }
            if (fail) {
                vbState = "error"; vbAt = now(); vbUntil = now() + 4000L;
                vbMsg = msg.isEmpty() ? Lang.t("语音识别不可用") : msg;
            }
        } else {
            if (ok && json != null) {
                String text = json.optString("text", "");
                String reply = json.optString("reply", "");
                if (json.optBoolean("ok", false) || !text.isEmpty()) {
                    vbState = "result"; vbAt = now(); vbText = text; vbReply = reply; vbMsg = "";
                    vbUntil = now() + (reply.isEmpty() ? 7000L : 12000L);
                } else {
                    vbState = "error"; vbAt = now(); vbUntil = now() + 4500L;
                    String msg = json.optString("message", "");
                    if (msg.isEmpty()) msg = json.optString("hint", "");
                    vbMsg = msg.isEmpty() ? Lang.t("未识别到语音") : msg;
                }
            } else {
                vbState = "error"; vbAt = now(); vbUntil = now() + 4500L;
                vbMsg = Lang.t("未能连接语音服务");
            }
        }
        invalidate();
    }

    /** 主驾驶舱页上方的小状态胶囊：待唤醒 / 识别中 / 我在听… / 最近一次结果，不挡按钮。 */
    private void drawWakeCapsule(Canvas c, long t) {
        if (!vcWake) return;
        long n = now();
        boolean flash = wakeFlash != null && !wakeFlash.isEmpty() && n < wakeFlashUntil;
        if (wakeStateVal == 0 && !flash) return;
        if (shownMode != MODE_SHIP && shownMode != MODE_PLAYER) return;
        String txt; int acc;
        if (flash) { txt = wakeFlash; acc = C.MINT; }
        else if (wakeStateVal == 1) { txt = wakeNote.isEmpty() ? "语音唤醒准备中…" : wakeNote; acc = C.SKY; }
        else if (wakeStateVal == 2) { txt = "待唤醒 · 说「" + wakeWordSummary() + "」"; acc = C.MINT; }
        else if (wakeStateVal == 3) { txt = wakePartial.isEmpty() ? "识别中…" : wakePartial; acc = C.AMBER; }
        else if (wakeStateVal == 4) { txt = "我在听…"; acc = C.AMBER; }
        else { txt = "语音唤醒已关闭"; acc = C.DIM; }
        // 放在底部页点之下、下排按钮之上，避开顶部飞船名和预览提示
        float w = 280f, h = 28f;
        float x = logoCx - w / 2f, y = midB - h - 1f;
        bevel(c, x, y, x + w, y + h, 14f, C.al(C.PANEL, 228), C.al(acc, 190), 1.4f);
        float pulse = (wakeStateVal == 3 || wakeStateVal == 4) ? 1.4f * Fx.wave(t, 520f, 0f) : 0f;
        dot(c, x + 16f, y + h / 2f, 4.8f + pulse, C.al(acc, 244));
        textCShrink(c, txt, x + 29f, y + h / 2f + 4.5f, 13.5f, 9.5f, C.al(C.CREAM, 238), Paint.Align.LEFT, true, w - 40f);
    }

    /** 中心圈下方弹出的大语音气泡：listening（波形）/ busy（转圈）/ result（识别文本 + 星声回复）/ error。 */
    private void drawVoiceBubble(Canvas c, long t) {
        if (!vbActive) return;
        long n = now();
        boolean listening = "listening".equals(vbState), busy = "busy".equals(vbState), result = "result".equals(vbState);
        if (!listening && !busy && vbUntil > 0L && n > vbUntil) { vbActive = false; return; }
        float bw = clamp(W * 0.44f, 420f, 700f);
        float bh = result ? 150f : 128f;
        float bx = W / 2f - bw / 2f;
        float by = Math.min(logoCy + logoSize * 0.5f + 30f, DH - 20f - bh);
        float a = clamp01((n - vbAt) / 160f);
        float ea = Fx.smooth(a);
        int acc = result || listening || busy ? C.MINT : C.RED;
        float pul = Fx.wave(t, 900f, 0f);
        c.save();
        c.translate(W / 2f, by + bh);
        float sc = 0.94f + 0.06f * ea;
        c.scale(sc, sc);
        c.translate(-W / 2f, -(by + bh));
        // 尾巴（指向中心圈）
        Paint ptri = tp;
        ptri.reset(); ptri.setAntiAlias(true); ptri.setStyle(Paint.Style.FILL); ptri.setColor(C.al(acc, (int) (200 * ea)));
        android.graphics.Path tri = new android.graphics.Path();
        tri.moveTo(W / 2f - 13f, by + 2f); tri.lineTo(W / 2f + 13f, by + 2f); tri.lineTo(W / 2f, by - 14f); tri.close();
        c.drawPath(tri, ptri);
        int fill = listening || busy ? C.al(C.mix(C.PANEL2, acc, 0.16f), 250) : C.al(C.PANEL2, 248);
        bevel(c, bx, by, bx + bw, by + bh, 22f, fill, C.al(acc, listening ? (int) (200 + 55 * pul) : 235), listening ? 2.2f + 0.8f * pul : 2.0f);
        float lx = bx + 28f;
        // 标题行
        String title, sub;
        if (listening) { title = Lang.t("正在聆听…"); sub = Lang.t("松开结束 · 说出你的问题或指令"); }
        else if (busy) { title = Lang.t("识别中…"); sub = Lang.t("正在识别你的语音"); }
        else if (result) { title = Lang.t("语音识别"); sub = ""; }
        else { title = Lang.t("语音识别不可用"); sub = Lang.t("松开后自动收起重试 · 靠近麦克风说话"); }
        if (result) {
            String q = vbText == null || vbText.isEmpty() ? Lang.t("未识别到语音") : ("“" + vbText + "”");
            textCShrink(c, q, lx, by + 46f, 22f, 13f, C.al(C.CREAM, 250), Paint.Align.LEFT, true, bw - 56f);
            if (vbReply != null && !vbReply.isEmpty()) {
                textCShrink(c, Lang.t("星声：") + vbReply, lx, by + 78f, 16.5f, 11f, C.al(C.MINT, 248), Paint.Align.LEFT, true, bw - 56f);
            }
        } else if (!listening) {
            textCShrink(c, title, lx, by + 46f, 24f, 14f, C.al("error".equals(vbState) ? C.lighten(C.RED, 0.2f) : C.CREAM, 250), Paint.Align.LEFT, true, bw - 56f);
            textCShrink(c, sub, lx, by + 80f, 15.5f, 10f, C.al(C.DIM, 235), Paint.Align.LEFT, false, bw - 56f);
            if (busy) {
                for (int i = 0; i < 3; i++) {
                    float ph = (float) (((t / 520.0) + i * 0.22) % 1.0);
                    dot(c, bx + bw - 62f + i * 18f, by + 42f, 4.5f, C.al(C.MINT, 90 + (int) (150 * Math.abs(Math.sin(ph * Math.PI)))));
                }
            }
        } else {
            textCShrink(c, title, lx, by + 38f, 20f, 13f, C.al(C.lighten(C.MINT, 0.25f), 250), Paint.Align.LEFT, true, bw * 0.42f);
            float nBars = 23f, barW = 5f, gap = 7f, total = nBars * barW + (nBars - 1) * gap;
            float sx = W / 2f - total / 2f, midY = by + 84f;
            for (int i = 0; i < 23; i++) {
                float env = 0.45f + 0.55f * (float) Math.abs(Math.sin(i * 0.33 + 1.1));
                float ph = (float) Math.abs(Math.sin(t * 0.0072 + i * 0.62));
                float hh = 8f + 34f * ph * env;
                rr(c, sx + i * (barW + gap), midY - hh / 2f, sx + i * (barW + gap) + barW, midY + hh / 2f, barW / 2f, C.al(mintMix(i), 220));
            }
            textMShrink(c, sub, W / 2f, by + bh - 16f, 12.5f, 9f, C.al(C.DIM, 230), Paint.Align.CENTER, false, bw - 50f);
        }
        c.restore();
    }

    /** 波形柱配色：主体薄荷蓝，中段偶尔透出主题色高光（与星盒既有波形动效一致）。 */
    private int mintMix(int i) {
        if (i == 11 || i == 12) return C.lighten(C.MINT, 0.35f);
        return i < 4 || i > 18 ? C.al(C.MINT, 160) : C.MINT;
    }

    // ---- 17.0.6Beta adjust: 对讲机（保持开启 / 按下说话 / 麦克风 / 扬声器 / 两条音量滑条）
    private SquadState.Member squadMember(String id) {
        if (squadUi == null || squadUi.room == null || squadUi.room.members == null || id == null) return null;
        for (SquadState.Member m : squadUi.room.members) if (m != null && id.equals(m.id)) return m;
        return null;
    }

    /** 乐观更新本地 radio 状态 + 有桥接时 POST /api/squad/radio。 */
    private void squadRadioPost(String field, Object value) {
        if (squadUi.radio == null) squadUi.radio = new SquadState.Radio();
        SquadState.Radio rd = squadUi.radio;
        if ("mode".equals(field)) rd.mode = String.valueOf(value);
        else if ("micOn".equals(field)) rd.micOn = Boolean.TRUE.equals(value);
        else if ("speakerOn".equals(field)) rd.speakerOn = Boolean.TRUE.equals(value);
        else if ("micVolume".equals(field)) rd.micVolume = clampVol200(value);
        else if ("speakerVolume".equals(field)) rd.speakerVolume = clampVol200(value);
        else if ("micDevice".equals(field)) { rd.micDevice = value == null ? "" : String.valueOf(value); rd.micDeviceName = sqDevNameById("in", rd.micDevice); }
        else if ("speakerDevice".equals(field)) { rd.speakerDevice = value == null ? "" : String.valueOf(value); rd.speakerDeviceName = sqDevNameById("out", rd.speakerDevice); }
        else if ("ptt".equals(field)) { rd.transmitting = Boolean.TRUE.equals(value); rd.active = rd.transmitting || "vox".equals(rd.mode); }
        invalidate();
        if (preview || listener == null) return;
        JSONObject b = new JSONObject();
        try {
            if (value instanceof Boolean) b.put(field, (Boolean) value);
            else if (value instanceof Number) b.put(field, ((Number) value).doubleValue());
            else b.put(field, String.valueOf(value));
        } catch (Exception ignored) {}
        listener.onSquadApi("radio", b);
    }

    private static float clampVol200(Object v) {
        double d = v instanceof Number ? ((Number) v).doubleValue() : 100.0;
        if (Double.isNaN(d) || Double.isInfinite(d)) d = 100.0;
        return (float) Math.max(0.0, Math.min(200.0, d));
    }

    private void squadSliderFromX(float px, boolean mic) {
        float[] r = sqSliderR[mic ? 0 : 1];
        // v4：与 drawSquadVolBlock 同一映射（文字区起点 r[0]+58 → r[2]-10）
        float tx0 = r[0] + 58f, tx1 = r[2] - 10f;
        float f = clamp01((px - tx0) / Math.max(1f, tx1 - tx0));
        float vol = Math.round(f * 200f / 5f) * 5f;
        if (squadUi.radio == null) squadUi.radio = new SquadState.Radio();
        if (mic) squadUi.radio.micVolume = vol; else squadUi.radio.speakerVolume = vol;
        invalidate();
    }

    /** 从已拉取的设备列表中按 id 找名称（找不到返回空串）。 */
    private String sqDevNameById(String kind, String id) {
        if (id == null || id.isEmpty() || sqDevList == null) return "";
        try {
            for (int i = 0; i < sqDevList.length(); i++) {
                JSONObject d = sqDevList.optJSONObject(i);
                if (d == null || !kind.equals(d.optString("kind", ""))) continue;
                if (id.equals(d.optString("id", ""))) return d.optString("name", "");
            }
        } catch (Exception ignored) {}
        return "";
    }

    private void sqDevRequest(boolean force) {
        sqDevReqAt = now();
        if (force) { sqDevList = null; sqDevMsg = ""; }
        if (listener == null) { if (force) sqDevList = null; return; }
        JSONObject b = new JSONObject();
        try { b.put("force", force); } catch (Exception ignored) {}
        listener.onSquadApi("devices", b);
    }

    /** 从任意文本中提取 SBX1-... 邀请码。 */
    private static String sqExtractInvite(String text) {
        if (text == null || text.isEmpty()) return "";
        try {
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("SBX1-[A-Za-z0-9_\\-]+").matcher(text);
            if (m.find()) {
                String s = m.group();
                return s.length() > 2000 ? "" : s;
            }
        } catch (Exception ignored) {}
        return "";
    }

    /** v5：不再自动读剪贴板加入（保留空实现，兼容旧回调接口）。 */
    public void onSquadClipboard(String text) { }

    private void sqJoinNow(String inv, String host, String code) {
        if (inv == null) inv = "";
        if (host == null) host = "";
        if (code == null) code = "";
        if (preview || listener == null) return;
        if (squadBusy != null) {
            final String fi = inv, fh = host, fc = code;
            handler.postDelayed(new Runnable() {
                @Override public void run() {
                    if (squadOpen && listener != null && squadBusy != null) sqJoinNow(fi, fh, fc);
                }
            }, 450);
            return;
        }
        if (inv.isEmpty() && (host.isEmpty() || !code.matches("\\d{6}"))) {
            squadErrMsg = host.isEmpty() && code.isEmpty()
                    ? Lang.t("请把房主发来的邀请码粘贴到「邀请码」栏，再点「加入小队」")
                    : Lang.t("请填写房主地址与 6 位小队码");
            invalidate();
            return;
        }
        squadBusy = "join"; squadErrMsg = "";
        JSONObject b = new JSONObject();
        try {
            if (!inv.isEmpty()) { b.put("inviteCode", inv); b.put("auto", true); }
            else { b.put("host", host); b.put("code", code); }
        } catch (Exception ignored) {}
        rebuildHits(); invalidate();
        listener.onSquadApi("join", b);
    }

    private void fireSquad(String k) {
        if ("sq:back".equals(k)) { closeSquad(); return; }
        if ("sq:create".equals(k)) {
            commitInput();
            if (squadBusy != null) return;
            squadBusy = "create"; squadErrMsg = ""; haptic(12); rebuildHits(); invalidate();
            JSONObject b = new JSONObject();
            try { b.put("roomName", squadFormRoom == null ? "" : squadFormRoom.trim()); } catch (Exception ignored) {}
            if (listener != null) listener.onSquadApi("create", b);
            return;
        }
        if ("sq:join".equals(k)) {
            commitInput();
            if (squadBusy != null) return;
            String raw = squadFormInvite == null ? "" : squadFormInvite.trim();
            String inv = sqExtractInvite(raw);
            if (inv.isEmpty()) inv = raw;
            String host = squadFormHost == null ? "" : squadFormHost.trim();
            String code = squadFormCode == null ? "" : squadFormCode.trim();
            if (!inv.isEmpty() && !inv.startsWith("SBX1-")) {
                squadErrMsg = Lang.t("邀请码格式不正确：应以 SBX1- 开头");
                invalidate(); return;
            }
            sqJoinNow(inv, host, code);
            return;
        }
        if ("sq:leave".equals(k)) {
            commitInput();
            if (squadBusy != null) return;
            squadBusy = "leave"; squadErrMsg = ""; haptic(12); rebuildHits(); invalidate();
            if (listener != null) listener.onSquadApi("leave", new JSONObject());
            return;
        }
        if ("sq:rotate".equals(k)) {
            if (squadBusy != null) return;
            if (listener != null) listener.onSquadApi("rotate", new JSONObject());
            return;
        }
        if ("sq:devrefresh".equals(k)) {
            haptic(10); sqDevMsg = "";
            sqDevRequest(true);
            invalidate();
            return;
        }
        if ("sq:devclose".equals(k)) { sqDevMenu = null; pressedKey = null; invalidate(); return; }
        if ("sq:dev:mic".equals(k) || "sq:dev:spk".equals(k)) {
            String kind = k.endsWith("mic") ? "mic" : "spk";
            boolean opening = !kind.equals(sqDevMenu);
            sqDevMenu = opening ? kind : null;
            sqDevAt = now(); pressedKey = null; haptic(10);
            // 每次拉出菜单都刷新一次设备列表（8 秒缓存内不重复打桥接；上次失败或从未拉取则立即拉）
            if (opening && (sqDevList == null || now() - sqDevReqAt > 8000L)) sqDevRequest(false);
            invalidate();
            return;
        }
        if (k.startsWith("sq:devpick:")) {
            String rest = k.substring("sq:devpick:".length());
            int p = rest.indexOf(':');
            String kind = p < 0 ? "" : rest.substring(0, p), id = p < 0 ? "" : rest.substring(p + 1);
            sqDevMenu = null; pressedKey = null; haptic(12);
            if ("mic".equals(kind)) squadRadioPost("micDevice", id);
            else if ("spk".equals(kind)) squadRadioPost("speakerDevice", id);
            invalidate();
            return;
        }
        if ("sq:invite".equals(k)) {
            String inv = squadUi.invite == null ? "" : squadUi.invite;
            if (inv.isEmpty()) { requestInviteIfNeeded(); squadToast(Lang.t("正在生成邀请码…"), "dim"); invalidate(); return; }
            if (listener != null) listener.onSquadCopy(inv);
            squadToast(Lang.t("已复制邀请码，本局小队存续期间一直有效"), "ok"); invalidate();
            return;
        }
        if (k.startsWith("sq:radio:")) {
            // 17.0.6Beta adjust: 对讲机模式 / 麦克风 / 扬声器
            String what = k.substring(9);
            if ("mic".equals(what)) {
                squadRadioPost("micOn", !(squadUi.radio != null && squadUi.radio.micOn));
            } else if ("spk".equals(what)) {
                squadRadioPost("speakerOn", !(squadUi.radio != null && squadUi.radio.speakerOn));
            } else if ("off".equals(what) || "vox".equals(what) || "ptt".equals(what)) {
                if (!"ptt".equals(what)) squadStopPttHold();
                squadRadioPost("mode", what);
            }
            haptic(10); invalidate();
            return;
        }
        if ("sq:alerts".equals(k)) {
            squadVoiceAlerts = !squadVoiceAlerts;
            if (listener != null) listener.onSquadVoiceAlerts(squadVoiceAlerts);
            invalidate();
            return;
        }
        if (k.startsWith("sq:kick:")) {
            String id = k.substring(8);
            if (id.equals(squadKickAsk) && now() - squadKickAt < 4000) {
                squadKickAsk = ""; haptic(16);
                JSONObject b = new JSONObject();
                try { b.put("memberId", id); } catch (Exception ignored) {}
                if (listener != null) listener.onSquadApi("kick", b);
            } else {
                squadKickAsk = id; squadKickAt = now();
                squadToast(Lang.t("再次点击确认踢出"), "orange");
            }
            invalidate();
            return;
        }
        if (k.startsWith("sqfield:")) {
            int idx = 0;
            try { idx = Integer.parseInt(k.substring(8)); } catch (Exception ignored) {}
            idx = Math.max(0, Math.min(3, idx));
            commitInput();
            inputField = SQUAD_INPUT_KEYS[idx];
            String cur = idx == 0 ? squadFormRoom : (idx == 1 ? squadFormHost : (idx == 2 ? squadFormCode : squadFormInvite));
            inputText = cur == null ? "" : cur;
            inputCursor = inputText.length();
            squadErrMsg = "";
            if (listener != null) listener.onInputRequested(inputField, inputText, inputCursor);
            invalidate();
            return;
        }
    }

    private boolean onSquadTouch(MotionEvent ev, float px, float py) {
        switch (ev.getActionMasked()) {
            case MotionEvent.ACTION_DOWN: {
                if (!squadJoined()) {
                    // 17.0.6Beta adjust（项3）：未连接页 = 上下两板块可滑动；项2：点已聚焦字段 → 按点击位置定位光标（支持中间插入）
                    sqFormDownX = px; sqFormDownY = py; sqFormMoved = false; sqFormDragging = false;
                    sqFormDragStart = sqFormScrollTarget; sqFormPress = null;
                    if (inRect(squadBackR, px, py, 0f)) sqFormPress = "sq:back";
                    else {
                        float[][] fr = sqFormRects();
                        for (int i = 0; i < 4; i++) {
                            if (px >= fr[i][0] && px <= fr[i][2] && py >= fr[i][1] && py <= fr[i][3]) { sqFormPress = "sqfield:" + i; break; }
                        }
                        if (sqFormPress == null) {
                            float[] cb = sqCreateR(), jb = sqJoinR();
                            if (px >= cb[0] && px <= cb[2] && py >= cb[1] && py <= cb[3]) sqFormPress = "sq:create";
                            else if (px >= jb[0] && px <= jb[2] && py >= jb[1] && py <= jb[3]) sqFormPress = "sq:join";
                        }
                    }
                    pressedKey = sqFormPress;
                    invalidate();
                    return true;
                }
                sqDownX = px; sqDownY = py; sqTapMoved = false; sqTapId = null; sqDragScroll = false;
                SquadState.Radio rd = squadUi.radio == null ? new SquadState.Radio() : squadUi.radio;
                // 0) v4 设备菜单（打开时拦截全部点击）：条目 / 刷新 / 点菜单外任意处关闭
                if (sqDevMenu != null) {
                    pressedKey = null; sqTapId = null;
                    for (int i = 0; i < sqDevItemR.size() && i < sqDevItemKey.size(); i++) {
                        if (inRect(sqDevItemR.get(i), px, py, 2f)) { pressedKey = sqDevItemKey.get(i); invalidate(); return true; }
                    }
                    if (inRect(sqDevRefreshR, px, py, 2f)) { pressedKey = "sq:devrefresh"; invalidate(); return true; }
                    pressedKey = "sq:devclose";
                    invalidate();
                    return true;
                }
                // 0.5) v4 音量块左侧图案标志（正上方带倒三角 ▼）→ 拉出麦克风 / 扬声器设备菜单
                if (inRect(sqDevMicR, px, py, 2f)) { fire("sq:dev:mic"); return true; }
                if (inRect(sqDevSpkR, px, py, 2f)) { fire("sq:dev:spk"); return true; }
                // 1) 对讲机“按住说话”
                if ("ptt".equals(rd.mode) && inRect(sqPttBtnR, px, py, 0f)) {
                    if (!rd.available) { squadToast(rd.message == null || rd.message.isEmpty() ? Lang.t("音频不可用") : rd.message, "orange"); invalidate(); return true; }
                    pressedKey = null; haptic(14);
                    sqPttVoxDown = true;
                    squadRadioPost("ptt", true);
                    return true;
                }
                // 2) 音量滑条（麦克风 / 接收）
                for (int i = 0; i < 2; i++) {
                    if (inRect(sqSliderR[i], px, py, 14f)) {
                        pressedKey = null;
                        sqSliderDrag = i == 0 ? "mic" : "spk";
                        squadSliderFromX(px, i == 0);
                        return true;
                    }
                }
                // 3) 顶条按钮 / 对讲机模式 / 麦克风 / 扬声器 / 面板里的踢出按钮（静态命中）
                Hit h = findHit(px, py);
                pressedKey = h == null ? null : h.key;
                // 4) 成员栏（点按展开/折叠）与空白处（拖动滚动）
                sqTapId = null;
                if (pressedKey == null) {
                    for (int i = squadCardR.size() - 1; i >= 0; i--) {
                        if (inRect(squadCardR.get(i), px, py, 0f)) {
                            sqTapId = i < sqRowId.size() ? sqRowId.get(i) : null;
                            break;
                        }
                    }
                    if (sqTapId == null) sqTapId = "__list__";
                }
                invalidate();
                return true;
            }
            case MotionEvent.ACTION_MOVE: {
                if (!squadJoined()) {
                    if (!sqFormDragging && !sqFormMoved) {
                        float dy0 = py - sqFormDownY, dx0 = px - sqFormDownX;
                        if (dy0 * dy0 + dx0 * dx0 > 9f * 9f) { sqFormMoved = true; sqFormDragging = true; sqFormPress = null; pressedKey = null; }
                    }
                    if (sqFormDragging) {
                        sqFormScrollTarget = clamp(sqFormDragStart - (py - sqFormDownY), 0f, sqFormScrollMax);
                        sqFormScroll = sqFormScrollTarget;
                        sqFormLast = 0L;
                        invalidate();
                    }
                    return true;
                }
                if (sqPttVoxDown) {
                    // 手指滑出按钮较远 → 取消发射
                    if (py < sqPttBtnR[1] - 46f || py > sqPttBtnR[3] + 46f || px < sqPttBtnR[0] - 30f || px > sqPttBtnR[2] + 30f) squadStopPttHold();
                    return true;
                }
                if (sqDevMenu != null) return true;   // v4：设备菜单打开时不让滑动清掉按下的条目
                if (sqSliderDrag != null) { squadSliderFromX(px, "mic".equals(sqSliderDrag)); return true; }
                float dy = py - sqDownY, dx = px - sqDownX;
                if (!sqDragScroll && sqTapId != null && dx * dx + dy * dy > 9f * 9f) {
                    sqDragScroll = true; sqTapMoved = true; sqTapId = null; pressedKey = null;
                    sqDragStartTarget = sqScrollTarget;
                }
                if (sqDragScroll) {
                    sqScrollTarget = clamp(sqDragStartTarget - dy, 0f, sqScrollMax);
                    invalidate();
                    return true;
                }
                if (pressedKey != null) {
                    Hit cur = findHit(px, py);
                    if (cur == null || !cur.key.equals(pressedKey)) { pressedKey = null; invalidate(); }
                }
                return true;
            }
            case MotionEvent.ACTION_UP: {
                if (!squadJoined()) {
                    boolean wasDrag = sqFormDragging, moved = sqFormMoved;
                    sqFormDragging = false; sqFormMoved = false;
                    String k = sqFormPress; sqFormPress = null; pressedKey = null;
                    if (!wasDrag && !moved && k != null) {
                        if (k.startsWith("sqfield:")) {
                            int idx = 0;
                            try { idx = Integer.parseInt(k.substring(8)); } catch (Exception ignored) {}
                            idx = Math.max(0, Math.min(3, idx));
                            float[] fr = sqFormRects()[idx];
                            String cur = sqFormValue(idx);
                            int pos = sqFieldCursorAt(cur, px - fr[0], fr[2] - fr[0]);
                            String key = SQUAD_INPUT_KEYS[idx];
                            if (key.equals(inputField)) {
                                inputCursor = Math.max(0, Math.min(pos, inputText == null ? 0 : inputText.length()));
                                if (listener != null) listener.onInputRequested(inputField, inputText == null ? "" : inputText, inputCursor);
                            } else {
                                commitInput();
                                inputField = key;
                                inputText = cur == null ? "" : cur;
                                inputCursor = Math.max(0, Math.min(pos, inputText.length()));
                                squadErrMsg = "";
                                if (listener != null) listener.onInputRequested(inputField, inputText, inputCursor);
                            }
                        } else {
                            fire(k);
                        }
                    }
                    sqFormLast = 0L;
                    invalidate();
                    return true;
                }
                if (sqPttVoxDown) { squadStopPttHold(); invalidate(); return true; }
                if (sqSliderDrag != null) {
                    boolean mic = "mic".equals(sqSliderDrag);
                    sqSliderDrag = null;
                    float vol = squadUi.radio == null ? 100f : (mic ? squadUi.radio.micVolume : squadUi.radio.speakerVolume);
                    if (!preview && listener != null) {
                        JSONObject b = new JSONObject();
                        try { b.put(mic ? "micVolume" : "speakerVolume", Math.round(vol)); } catch (Exception ignored) {}
                        listener.onSquadApi("radio", b);
                    }
                    invalidate();
                    return true;
                }
                if (sqDragScroll) { sqDragScroll = false; sqTapId = null; pressedKey = null; invalidate(); return true; }
                String k = pressedKey; pressedKey = null;
                if (k != null) { fire(k); invalidate(); return true; }
                String id = sqTapId; sqTapId = null;
                if (id != null && !sqTapMoved && !"__list__".equals(id)) {
                    // 二级面板里的踢出按钮（动态矩形，随滚动偏移）优先于展开/折叠
                    boolean acted = false;
                    for (int i = squadKickR.size() - 1; i >= 0 && i < squadKickId.size(); i--) {
                        if (inRect(squadKickR.get(i), px, py, 4f)) { haptic(10); fire("sq:kick:" + squadKickId.get(i)); acted = true; break; }
                    }
                    if (!acted) {
                        boolean on = !Boolean.TRUE.equals(sqExpanded.get(id));
                        if (on) { sqExpanded.put(id, Boolean.TRUE); sqExpAnim.put(id, 0f); haptic(10); }
                        else { sqExpanded.put(id, Boolean.FALSE); }
                    }
                }
                invalidate();
                return true;
            }
            case MotionEvent.ACTION_CANCEL: {
                pressedKey = null; sqTapId = null; sqDragScroll = false; sqTapMoved = false;
                sqFormPress = null; sqFormDragging = false; sqFormMoved = false;
                if (sqPttVoxDown) squadStopPttHold();
                if (sqSliderDrag != null) sqSliderDrag = null;
                invalidate();
                return true;
            }
            default:
                return true;
        }
    }

    // ---- top-band entry
    private void drawSquadBtn(Canvas c, long t) {
        float l = squadBtnR[0], tp = squadBtnR[1], r = squadBtnR[2], b = squadBtnR[3];
        boolean joined = squadJoined();
        int alertN = 0;
        if (joined) {
            for (SquadState.Member m : squadUi.room.members) {
                if (m == null || m.id.equals(squadUi.selfId)) continue;
                String ds = SquadState.dispState(m);
                if ("downed".equals(ds) || "dead".equals(ds) || "critical".equals(ds)) alertN++;
            }
        }
        boolean pr = "__squadopen".equals(pressedKey) || squadOpen;
        float pul = Fx.wave(t, 900f, 0f);
        int acc = alertN > 0 ? C.mix(C.RED, C.HOT, 0.20f) : C.MINT;
        bevel(c, l, tp, r, b, 16f,
                pr ? C.al(C.PANEL2, 255) : C.al(alertN > 0 ? C.mix(C.PANEL, C.RED, 0.28f) : C.PANEL, 220),
                C.al(pr || alertN > 0 ? acc : C.LINE2, alertN > 0 ? (int) (150 + 90 * pul) : 205), alertN > 0 ? 2.2f : 1.6f);
        float cx = (l + r) / 2f, cy = tp + 31f;
        int ic = alertN > 0 ? acc : (pr ? C.CREAM : C.al(C.MINT, 240));
        dot(c, cx, cy - 6f, 6.0f, C.al(ic, 245));
        dot(c, cx - 15f, cy + 12f, 5.0f, C.al(ic, 225));
        dot(c, cx + 15f, cy + 12f, 5.0f, C.al(ic, 225));
        line(c, cx, cy - 2f, cx - 14f, cy + 11f, C.al(ic, 235), 2.4f);
        line(c, cx, cy - 2f, cx + 14f, cy + 11f, C.al(ic, 235), 2.4f);
        textC(c, Lang.t("小队"), cx, b - 12f, 11f, C.al(alertN > 0 ? C.lighten(acc, 0.3f) : C.DIM, 232), Paint.Align.CENTER, true);
        if (joined) {
            int n = squadUi.room.members.size();
            float bw2 = 26f, bx2 = r - bw2 - 4f, by2 = tp + 4f;
            bevel(c, bx2, by2, bx2 + bw2, by2 + 20f, 6f, C.al(alertN > 0 ? C.RED : C.MINT, 240), 0, 0f);
            textC(c, String.valueOf(n), bx2 + bw2 / 2f, by2 + 15f, 12.5f, C.al(C.BG, 250), Paint.Align.CENTER, true);
        }
    }

    // ---- palette helpers
    private int squadDispColor(String disp) {
        if ("offline".equals(disp)) return C.DIM2;
        if ("stale".equals(disp)) return C.DIM;
        if ("dead".equals(disp)) return C.lighten(C.RED, 0.12f);
        if ("downed".equals(disp) || "critical".equals(disp)) return C.RED;
        if ("hurt".equals(disp)) return C.ORANGE;
        return C.LIME;
    }

    private static String squadDispLabel(String disp) {
        if ("offline".equals(disp)) return Lang.t("离线");
        if ("stale".equals(disp)) return Lang.t("数据延迟");
        if ("dead".equals(disp)) return Lang.t("阵亡");
        if ("downed".equals(disp)) return Lang.t("倒地");
        if ("critical".equals(disp)) return Lang.t("危险");
        if ("hurt".equals(disp)) return Lang.t("受损");
        return Lang.t("正常");
    }

    private static String squadPct(float v, boolean has) { return !has ? "—" : (Math.round(clamp01(v) * 100f) + "%"); }

    private int squadFracColor(float v, boolean has) {
        if (!has) return C.DIM2;
        float f = clamp01(v);
        if (f <= 0.25f) return C.RED;
        if (f <= 0.6f) return C.ORANGE;
        return C.MINT;
    }

    private static String squadShipLine(SquadState.Member m) {
        if (m == null || m.ship == null) return "";
        String nm = m.ship.name == null || m.ship.name.isEmpty() ? (m.ship.className == null ? "" : m.ship.className) : m.ship.name;
        nm = nm.replace('\n', ' ').trim();
        if (nm.isEmpty()) return "";
        String mk = m.ship.maker == null ? "" : m.ship.maker.trim();
        return mk.isEmpty() ? nm : nm + " · " + mk;
    }

    private static String squadEta(float sec) {
        int s = Math.max(0, Math.round(sec));
        return String.format(java.util.Locale.US, "%02d:%02d", s / 60, s % 60);
    }

    private static String squadQuantumLine(SquadState.Member m) {
        if (m == null || m.ship == null || !m.ship.hasQuantum()) return "";
        String t = Lang.t("量子跃迁");
        if (m.ship.qDest != null && !m.ship.qDest.isEmpty()) {
            String d = m.ship.qDest;
            t += " → " + (d.length() > 22 ? d.substring(0, 22) : d);
        }
        if (m.ship.hasEta) t += "  ·  " + Lang.t("预计到达") + " " + squadEta(m.ship.qEta);
        return t;
    }

    private int squadToastColor(String type) {
        if ("red".equals(type) || "err".equals(type)) return C.RED;
        if ("orange".equals(type)) return C.ORANGE;
        if ("ok".equals(type)) return C.LIME;
        return C.DIM;
    }

    private void drawSquadPill(Canvas c, float cxRight, float cy, String text, int col) {
        drawSquadPill(c, cxRight, cy, text, col, 17.5f);
    }

    private void drawSquadPill(Canvas c, float cxRight, float cy, String text, int col, float fs) {
        float w = measure(text, fs, true, false) + fs * 1.75f, h = fs + 19f;
        float x = cxRight - w, y = cy - h / 2f;
        bevel(c, x, y, x + w, y + h, 9f, C.al(C.mix(col, C.BG, 0.68f), 242), C.al(col, 235), 1.6f);
        textC(c, text, x + w / 2f, y + h * 0.69f, fs, C.al(C.lighten(col, 0.38f), 250), Paint.Align.CENTER, true);
    }

    private float drawSquadBadge(Canvas c, float x, float y, String text, int col) {
        return drawSquadBadge(c, x, y, text, col, 14.5f);
    }

    private float drawSquadBadge(Canvas c, float x, float y, String text, int col, float fs) {
        float w = measure(text, fs, true, false) + fs * 1.15f, h = fs + 12f;
        bevel(c, x, y, x + w, y + h, 7f, C.al(C.mix(col, C.BG, 0.70f), 240), C.al(col, 220), 1.3f);
        textC(c, text, x + w / 2f, y + h * 0.71f, fs, C.al(C.lighten(col, 0.35f), 250), Paint.Align.CENTER, true);
        return w;
    }

    private void drawSquadBar(Canvas c, float x, float y, float w, float frac, boolean has, int col, float bh) {
        rr(c, x, y, x + w, y + bh, bh / 2f, C.al(C.BG, 220));
        rrS(c, x, y, x + w, y + bh, bh / 2f, C.al(C.LINE2, 108), 1f);
        if (has && frac > 0.004f) {
            float fw = Math.max(bh - 3f, (w - 3f) * clamp01(frac));
            rr(c, x + 1.5f, y + 1.5f, x + 1.5f + fw, y + bh - 1.5f, (bh - 3f) / 2f, C.al(col, 242));
        }
    }

    private float sqFieldFont(String v, float maxW) {
        String s = v == null ? "" : v;
        if (s.isEmpty()) return SQ_FIELD_FS;
        // 与 textC(bold=true) 完全一致：condBold 字体测量；逐步收缩到 SQ_FIELD_MIN，仍超宽则继续收紧
        float sz = SQ_FIELD_FS, w = measureRaw(s, sz, true, true);
        for (int i = 0; i < 14 && w > maxW && sz > SQ_FIELD_MIN && w > 0f; i++) {
            sz = Math.max(SQ_FIELD_MIN, sz * maxW / w * 0.985f);
            w = measureRaw(s, sz, true, true);
        }
        if (w > maxW && w > 0f) sz = Math.max(5f, sz * maxW / w * 0.985f);
        return sz;
    }

    /**
     * 17.0.6Beta adjust（项2）：输入框 —— 文本与光标使用同一字号（cond 字体，按实际绘制字号测量），
     * 光标始终紧贴光标位置（最后一个字符之后或中间插入点），不再随字符增多漂移。
     */
    private void drawSquadField(Canvas c, int idx, float[] r, String placeholder, String value, float fs, boolean hi) {
        boolean focused = SQUAD_INPUT_KEYS[idx].equals(inputField);
        int bgc = hi ? C.al(C.mix(C.BG, C.MINT, 0.10f), 215) : C.al(C.BG, 190);
        int brc = focused ? C.MINT : (hi ? C.lighten(C.MINT, 0.15f) : C.LINE2);
        bevel(c, r[0], r[1], r[2], r[3], 12f, bgc, C.al(brc, focused ? 245 : (hi ? 238 : 185)), focused ? 2.4f : (hi ? 2.2f : 1.6f));
        float pad = SQ_FIELD_PAD, maxW = (r[2] - r[0]) - pad * 2f;
        float ty = r[1] + (r[3] - r[1]) / 2f + fs * 0.34f;
        String v = value == null ? "" : value;
        if (v.isEmpty()) {
            float phSz = fitSize(placeholder, fs * 0.88f, SQ_FIELD_MIN, false, false, maxW);
            textMShrink(c, placeholder, r[0] + pad, r[1] + (r[3] - r[1]) / 2f + phSz * 0.34f, fs * 0.88f, SQ_FIELD_MIN, C.al(hi ? C.MINT : C.DIM, hi ? 205 : 180), Paint.Align.LEFT, false, maxW);
        } else {
            float sz = sqFieldFont(v, maxW);
            textC(c, v, r[0] + pad, r[1] + (r[3] - r[1]) / 2f + sz * 0.34f, sz, C.al(C.CREAM, 250), Paint.Align.LEFT, true);
            if (focused) {
                int cur = Math.max(0, Math.min(inputCursor, v.length()));
                String pre = v.substring(0, cur);
                float tw = Math.min(measureRaw(pre, sz, true, true), maxW);
                float cx = Math.min(r[2] - 10f, r[0] + pad + tw + 2f);
                line(c, cx, r[1] + 16f, cx, r[3] - 16f, C.al(C.MINT, 235), 2.6f);
            }
        }
        if (focused && v.isEmpty()) {
            float cx = r[0] + pad + 2f;
            line(c, cx, r[1] + 16f, cx, r[3] - 16f, C.al(C.MINT, 235), 2.6f);
        }
    }

    /** 按点击位置反算光标索引（与 drawSquadField 同字号同 cond 字体测量，支持点已输入文本中间插入）。 */
    private int sqFieldCursorAt(String value, float localX, float fieldW) {
        String v = value == null ? "" : value;
        if (v.isEmpty()) return 0;
        float pad = SQ_FIELD_PAD, maxW = Math.max(40f, fieldW - pad * 2f);
        float sz = sqFieldFont(v, maxW);
        float tx = localX - pad;
        int best = v.length();
        float bestD = 1e9f;
        for (int i = 0; i <= v.length(); i++) {
            float cw = Math.min(measureRaw(v.substring(0, i), sz, true, true), maxW);
            float d = Math.abs(cw - tx);
            if (d < bestD - 0.01f) { bestD = d; best = i; }
        }
        return best;
    }

    /** Generic button of the squad page (kind: 0 ghost, 1 primary, 2 danger, 3 toggle-on). */
    private void drawSquadBtn(Canvas c, float[] r, String label, String en, String key, int kind, float size) {
        boolean pr = key != null && key.equals(pressedKey);
        int fill, stroke, col; float sw = 1.6f;
        if (kind == 1) { fill = C.al(C.lighten(C.MINT, pr ? 0.30f : 0.18f), 246); stroke = C.lighten(C.MINT, 0.36f); col = C.al(C.BG, 246); sw = 2.0f; }
        else if (kind == 2) { fill = C.al(C.mix(C.RED, C.BG, 0.34f), 246); stroke = C.lighten(C.RED, pr ? 0.28f : 0.10f); col = C.al(C.CREAM, 248); sw = 1.8f; }
        else if (kind == 3) { fill = C.al(C.mix(C.PANEL2, C.MINT, 0.26f), 242); stroke = C.MINT; col = C.al(C.CREAM, 250); sw = 2.0f; }
        else { fill = C.al(pr ? C.PANEL2 : C.PANEL, 242); stroke = C.al(pr ? C.MINT : C.LINE2, 220); col = C.al(C.CREAM, 246); sw = 1.5f; }
        bevel(c, r[0], r[1], r[2], r[3], 14f, fill, stroke, sw);
        float cx = (r[0] + r[2]) / 2f, cy = (r[1] + r[3]) / 2f, h = r[3] - r[1];
        float maxW = (r[2] - r[0]) - 20f;
        if (en != null && !en.isEmpty()) {
            float lfs = Math.min(size * 1.06f, h * 0.40f);
            textCShrink(c, Lang.t(label), cx, r[1] + h * 0.46f, lfs, lfs * 0.62f, col, Paint.Align.CENTER, true, maxW);
            textM(c, en, cx, r[3] - 10f, Math.min(13.5f, h * 0.17f), kind == 1 ? C.al(C.BG, 175) : C.al(C.DIM, 232), Paint.Align.CENTER, true);
        } else {
            textCShrink(c, Lang.t(label), cx, cy + size * 0.36f, size, Math.max(10f, size * 0.62f), col, Paint.Align.CENTER, true, maxW);
        }
    }

    private void drawSquadPanel(Canvas c, long t) {
        rr(c, 0, 0, W, DH, 0, C.al(C.BG, 248));
        for (int i = 0; i < 5; i++) {
            float x = -W * 0.1f + (W * 1.25f) * Fx.smooth(clamp01((t - squadAt) / 520f)) + i * 90f;
            line(c, x, 0, x - 120f, DH, C.al(C.LINE2, 26), 1f);
        }
        brackets(c, M - 2f, M - 2f, W - M + 2f, DH - M + 2f, 22f, C.al(C.MINT, 150), 1.6f);
        textC(c, Lang.t("小队"), M + 10f, 62f, 32f, C.CREAM, Paint.Align.LEFT, true);
        textM(c, "SQUAD  ·  STARBOX " + BuildInfo.VERSION, M + 10f + measure(Lang.t("小队"), 32f, true, false) + 16f, 58f, 13f, C.al(C.DIM, 228), Paint.Align.LEFT, false);
        textC(c, "StarBox", W / 2f, 52f, 36f, C.al(C.CREAM, 242), Paint.Align.CENTER, true);
        line(c, W / 2f - 46f, 68f, W / 2f + 46f, 68f, C.al(C.MINT, 215), 2.4f);
        line(c, M + 10f, 80f, W - M - 10f, 80f, C.al(C.LINE2, 120), 1.2f);
        // back button (mint) —— v4：稍微放大（176×48 → 204×58，字号 21 → 25）
        boolean bp = "sq:back".equals(pressedKey);
        bevel(c, squadBackR[0], squadBackR[1], squadBackR[2], squadBackR[3], 16f,
                C.al(C.mix(C.PANEL2, C.MINT, bp ? 0.34f : 0.14f), 248), C.al(C.MINT, 238), bp ? 2.6f : 1.9f);
        float bx = squadBackR[0] + 34f, by = (squadBackR[1] + squadBackR[3]) / 2f;
        line(c, bx + 16f, by - 11f, bx, by, C.al(C.CREAM, 248), 2.8f);
        line(c, bx, by, bx + 16f, by + 11f, C.al(C.CREAM, 248), 2.8f);
        textC(c, Lang.t("返回"), squadBackR[0] + 68f, by + 9f, 25f, C.CREAM, Paint.Align.LEFT, true);

        squadCardR.clear(); squadKickR.clear(); squadKickId.clear();
        if (squadJoined()) drawSquadRoom(c, t); else drawSquadForm(c, t);
    }

    // ---- 未加入（v5：手动「创建小队 / 加入小队」+ 两版远程连接教程；上下两板块可滑动，高度按教程换行动态计算）
    private static final String[] SQ_HOST_STEPS = {
            "填写房间名（可留空），点「创建小队」。",
            "创建后点「复制邀请码」，把邀请码发给队友（微信、QQ 等都可以）。",
            "这条邀请码在本次小队存续期间一直有效：不用重复复制，队友掉线后仍可用同一条重新加入。",
            "保持星盒与桥接运行并留在小队页，队友加入后会自动出现在成员列表。",
            "同 Wi‑Fi 的队友自动走局域网；异网自动打洞，打洞失败自动改走中继。结束后点「解散小队」，邀请码随即失效。"
    };
    private static final String[] SQ_MEMBER_STEPS = {
            "向房主要这条邀请码（一整串 SBX1- 开头的字符）。",
            "把邀请码粘贴到「邀请码」栏（整段聊天文字直接粘贴也可以）。",
            "点「加入小队」并等待 2–20 秒：同 Wi‑Fi 秒连；异网自动打洞，失败自动改走中继。",
            "成功后即可看到队友；掉线或重进时粘贴同一条邀请码，再点「加入小队」即可。",
            "如果连不上：确认双方都运行新版星盒与桥接、房主留在小队页；仍失败请让房主配置中继后再试。"
    };
    private static final String SQ_INVITE_LABEL = "邀请码（房主发来的 SBX1- 开头的一整串字符）";
    private static final String SQ_INVITE_PH = "把房主发来的邀请码粘贴到这里";
    private static final String SQ_INVITE_HINT = "只需粘贴邀请码再点「加入小队」，其他都不用填";
    private static final String SQ_LAN_LABEL = "同一 Wi‑Fi 直连（可选，异网不用填）";
    private static final String SQ_HOST_SUB = "填写房间名并创建小队，然后把邀请码发给队友";
    private static final String SQ_MEMBER_SUB = "拿到房主的邀请码，粘贴到「邀请码」栏再点「加入小队」";
    private static final float SQ_FORM_PAD = 28f, SQ_FORM_GAP = 22f;
    private float sqFormTotal = 1400f;
    private final float[] sqFRoom = new float[4], sqFHost = new float[4], sqFCode = new float[4], sqFInvite = new float[4], sqFCreateR = new float[4], sqFJoinR = new float[4];
    private float sqFHTutTop = 370f, sqFCH = 500f, sqFJY = 600f, sqFJH = 700f, sqFJLabelTop = 0f, sqFJFieldTop = 0f, sqFJHintTop = 0f,
            sqFJBtnTop = 0f, sqFJErrTop = 0f, sqFJLanLabelTop = 0f, sqFJLanTop = 0f, sqFJTutTop = 0f;
    private List<String> sqFJLabelLines = new ArrayList<>();

    private String sqFormValue(int idx) {
        return idx == 0 ? squadFormRoom : (idx == 1 ? squadFormHost : (idx == 2 ? squadFormCode : squadFormInvite));
    }
    private float[] sqRoomFieldR() { return new float[]{sqFRoom[0], sqFRoom[1] + sqFormScroll, sqFRoom[2], sqFRoom[3] + sqFormScroll}; }
    private float[] sqCreateR() { return new float[]{sqFCreateR[0], sqFCreateR[1] + sqFormScroll, sqFCreateR[2], sqFCreateR[3] + sqFormScroll}; }
    private float[] sqHostFieldR() { return new float[]{sqFHost[0], sqFHost[1] + sqFormScroll, sqFHost[2], sqFHost[3] + sqFormScroll}; }
    private float[] sqCodeFieldR() { return new float[]{sqFCode[0], sqFCode[1] + sqFormScroll, sqFCode[2], sqFCode[3] + sqFormScroll}; }
    private float[] sqInviteFieldR() { return new float[]{sqFInvite[0], sqFInvite[1] + sqFormScroll, sqFInvite[2], sqFInvite[3] + sqFormScroll}; }
    private float[] sqJoinR() { return new float[]{sqFJoinR[0], sqFJoinR[1] + sqFormScroll, sqFJoinR[2], sqFJoinR[3] + sqFormScroll}; }
    private float[][] sqFormRects() { return new float[][]{sqRoomFieldR(), sqHostFieldR(), sqCodeFieldR(), sqInviteFieldR()}; }

    private List<String> sqWrapLines(String text, float size, boolean bold, float maxW) {
        List<String> out = new ArrayList<>();
        String s = Lang.t(text == null ? "" : text);
        StringBuilder ln = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            if (ch == '\n') { out.add(ln.toString()); ln.setLength(0); continue; }
            if (ln.length() > 0 && measureRaw(ln.toString() + ch, size, bold, false) > maxW) { out.add(ln.toString()); ln.setLength(0); }
            ln.append(ch);
        }
        if (ln.length() > 0) out.add(ln.toString());
        return out;
    }

    private float sqTutH(String[] steps, float headFs, float fs, float lineH, float gap, float w) {
        float h = 16f + headFs + 14f;
        for (String st : steps) h += sqWrapLines(st, fs, false, w - 46f).size() * lineH + gap;
        return h + 14f;
    }

    private void drawSqTut(Canvas c, float x, float y, float w, String head, String[] steps, float headFs, float fs, float lineH, float gap, int accent) {
        float h = sqTutH(steps, headFs, fs, lineH, gap, w);
        bevel(c, x, y, x + w, y + h, 14f, C.al(C.mix(C.PANEL2, C.BG, 0.25f), 232), C.al(C.LINE2, 150), 1.4f);
        rr(c, x + 14f, y + 16f, x + 18.5f, y + 16f + headFs, 2.2f, C.al(accent, 235));
        textC(c, Lang.t(head), x + 27f, y + 16f + headFs * 0.86f, headFs, C.al(accent, 248), Paint.Align.LEFT, true);
        float yy = y + 16f + headFs + 16f;
        for (int i = 0; i < steps.length; i++) {
            float nx = x + 26f;
            rr(c, nx, yy - fs * 0.84f, nx + fs * 0.98f, yy + fs * 0.30f, fs * 0.30f, C.al(accent, 42));
            textM(c, String.valueOf(i + 1), nx + fs * 0.49f, yy - fs * 0.06f, fs * 0.78f, C.al(accent, 250), Paint.Align.CENTER, true);
            List<String> lines = sqWrapLines(steps[i], fs, false, w - 46f);
            for (int k = 0; k < lines.size(); k++) {
                textM(c, lines.get(k), nx + fs * 1.38f, yy, fs, C.al(C.CREAM, 232), Paint.Align.LEFT, false);
                yy += lineH;
            }
            yy += gap;
        }
    }

    /** 计算未连接页两板块的几何（字段/按钮/教程位置）；绘制与触摸共用同一坐标（内容坐标，未减 sqFormScroll）。 */
    private void layoutSquadForm(float x0, float x1, float y0) {
        float pad = SQ_FORM_PAD, inW = (x1 - x0) - pad * 2f;
        // 创建卡
        sqFRoom[0] = x0 + pad; sqFRoom[1] = y0 + 166f; sqFRoom[2] = x1 - pad; sqFRoom[3] = y0 + 244f;
        sqFCreateR[0] = x0 + pad; sqFCreateR[1] = y0 + 260f; sqFCreateR[2] = x1 - pad; sqFCreateR[3] = y0 + 348f;
        sqFHTutTop = y0 + 372f;
        float hTutH = sqTutH(SQ_HOST_STEPS, 24f, 21f, 29f, 9f, inW + 8f);
        sqFCH = (sqFHTutTop - y0) + hTutH + 22f;
        // 加入卡
        float jy = y0 + sqFCH + SQ_FORM_GAP;
        sqFJY = jy;
        sqFJLabelLines = sqWrapLines(SQ_INVITE_LABEL, 25f, true, inW);
        float yy = 148f;
        sqFJLabelTop = yy; yy += sqFJLabelLines.size() * 33f + 10f;
        sqFJFieldTop = yy; yy += 86f + 10f;
        sqFJHintTop = yy; yy += sqWrapLines(SQ_INVITE_HINT, 21f, false, inW).size() * 29f + 14f;
        sqFJBtnTop = yy; yy += 92f + 12f;
        sqFJErrTop = yy; yy += 76f;
        sqFJLanLabelTop = yy; yy += 30f;
        sqFJLanTop = yy; yy += 70f + 20f;
        sqFJTutTop = yy;
        float jTutH = sqTutH(SQ_MEMBER_STEPS, 24f, 21f, 29f, 9f, inW + 8f);
        sqFJH = sqFJTutTop + jTutH + 22f;
        float hw = (inW - 16f) / 2f;
        sqFInvite[0] = x0 + pad; sqFInvite[1] = jy + sqFJFieldTop; sqFInvite[2] = x1 - pad; sqFInvite[3] = jy + sqFJFieldTop + 86f;
        sqFJoinR[0] = x0 + pad; sqFJoinR[1] = jy + sqFJBtnTop; sqFJoinR[2] = x1 - pad; sqFJoinR[3] = jy + sqFJBtnTop + 92f;
        sqFHost[0] = x0 + pad; sqFHost[1] = jy + sqFJLanTop; sqFHost[2] = x0 + pad + hw; sqFHost[3] = jy + sqFJLanTop + 70f;
        sqFCode[0] = x0 + pad + hw + 16f; sqFCode[1] = jy + sqFJLanTop; sqFCode[2] = x1 - pad; sqFCode[3] = jy + sqFJLanTop + 70f;
        sqFormTotal = (jy + sqFJH) - y0;
    }

    private void drawSquadFormCard(Canvas c, float x0, float y0, float x1, float y1, String title, String en, String sub) {
        float pad = SQ_FORM_PAD;
        bevel(c, x0, y0, x1, y1, 18f, C.al(C.PANEL, 222), C.al(C.LINE2, 150), 1.6f);
        rr(c, x0 + pad - 2f, y0 + 26f, x0 + pad + 5f, y0 + 68f, 3.5f, C.al(C.MINT, 232));
        float tfs = 36f;
        textC(c, Lang.t(title), x0 + pad + 16f, y0 + 58f, tfs, C.al(C.CREAM, 250), Paint.Align.LEFT, true);
        textM(c, en, Math.min(x1 - pad - 30f, x0 + pad + 16f + measureRaw(Lang.t(title), tfs, true, true) + 16f), y0 + 56f, 14f, C.al(C.DIM, 230), Paint.Align.LEFT, true);
        textMShrink(c, Lang.t(sub), x0 + pad, y0 + 100f, 20f, 14f, C.al(C.DIM, 242), Paint.Align.LEFT, false, (x1 - x0) - pad * 2f);
        line(c, x0 + pad, y0 + 114f, x1 - pad, y0 + 114f, C.al(C.LINE2, 110), 1.2f);
    }

    private void drawSquadForm(Canvas c, long t) {
        long n = now();
        if (sqFormLast <= 0L || n < sqFormLast) sqFormLast = n;
        float dt = clamp((n - sqFormLast) / 1000f, 0.001f, 0.05f);
        sqFormLast = n;
        float x0 = M + 10f, x1 = W - M - 10f, y0 = 96f, y1 = DH - M - 10f, pad = SQ_FORM_PAD, inW = (x1 - x0) - pad * 2f;
        layoutSquadForm(x0, x1, y0);
        sqFormScrollMax = Math.max(0f, sqFormTotal - (y1 - y0));
        sqFormScrollTarget = clamp(sqFormScrollTarget, 0f, sqFormScrollMax);
        if (!sqFormDragging) {
            sqFormScroll += (sqFormScrollTarget - sqFormScroll) * (1f - (float) Math.exp(-dt * 20f));
            if (Math.abs(sqFormScrollTarget - sqFormScroll) < 0.3f) sqFormScroll = sqFormScrollTarget;
        }
        sqFormScroll = clamp(sqFormScroll, 0f, sqFormScrollMax);
        float jy = sqFJY;
        int save = c.save();
        c.clipRect(0f, y0 - 6f, W, y1 + 6f);
        c.translate(0f, -sqFormScroll);

        // ---------- 上板块：创建小队（房主）
        drawSquadFormCard(c, x0, y0, x1, y0 + sqFCH, "创建小队", "CREATE SQUAD", SQ_HOST_SUB);
        textC(c, Lang.t("房间名"), x0 + pad, y0 + 152f, 27f, C.al(C.MINT, 242), Paint.Align.LEFT, true);
        drawSquadField(c, 0, sqFRoom, "可留空，默认自动起名", squadFormRoom, 27f, false);
        drawSquadBtn(c, sqFCreateR, squadBusy != null && "create".equals(squadBusy) ? "创建中…" : "创建小队", "CREATE SQUAD", "sq:create", 1, 32f);
        drawSqTut(c, x0 + pad - 4f, sqFHTutTop, inW + 8f, "如果您是房主", SQ_HOST_STEPS, 24f, 21f, 29f, 9f, C.MINT);

        // ---------- 下板块：加入小队（成员）
        drawSquadFormCard(c, x0, jy, x1, jy + sqFJH, "加入小队", "JOIN SQUAD", SQ_MEMBER_SUB);
        for (int i = 0; i < sqFJLabelLines.size(); i++)
            textC(c, sqFJLabelLines.get(i), x0 + pad, jy + sqFJLabelTop + 25f + i * 33f, 25f, C.al(C.MINT, 248), Paint.Align.LEFT, true);
        drawSquadField(c, 3, sqFInvite, SQ_INVITE_PH, squadFormInvite, 28f, true);
        List<String> hlines = sqWrapLines(SQ_INVITE_HINT, 21f, false, inW);
        for (int i = 0; i < hlines.size(); i++)
            textM(c, hlines.get(i), x0 + pad, jy + sqFJHintTop + 21f + i * 29f, 21f, C.al(C.MINT, 225), Paint.Align.LEFT, false);
        if (squadErrMsg != null && !squadErrMsg.isEmpty()) {
            List<String> el = sqWrapLines(squadErrMsg, 22f, true, inW);
            for (int i = 0; i < el.size() && i < 2; i++)
                textC(c, el.get(i), x0 + pad, jy + sqFJErrTop + 24f + i * 30f, 22f, C.al(C.RED, 250), Paint.Align.LEFT, true);
        }
        drawSquadBtn(c, sqFJoinR, squadBusy != null && "join".equals(squadBusy) ? "加入中…" : "加入小队", "JOIN SQUAD", "sq:join", 1, 32f);
        textC(c, Lang.t(SQ_LAN_LABEL), x0 + pad, jy + sqFJLanLabelTop + 22f, 21f, C.al(C.DIM, 238), Paint.Align.LEFT, true);
        drawSquadField(c, 1, sqFHost, "房主地址，如 192.168.1.20:8787", squadFormHost, 24f, false);
        drawSquadField(c, 2, sqFCode, "6 位小队码", squadFormCode, 24f, false);
        drawSqTut(c, x0 + pad - 4f, jy + sqFJTutTop, inW + 8f, "如果您是成员", SQ_MEMBER_STEPS, 24f, 21f, 29f, 9f, C.MINT);
        c.restoreToCount(save);

        // 右侧细滚动条（内容超出时）
        if (sqFormScrollMax > 0.5f) {
            float trackX = W - M + 1f, trackTop = y0 + 6f, trackBottom = y1 - 6f, trackH = trackBottom - trackTop;
            float thumbH = Math.max(56f, trackH * (y1 - y0) / sqFormTotal);
            float thumbY = trackTop + (trackH - thumbH) * clamp01(sqFormScroll / sqFormScrollMax);
            rr(c, trackX, trackTop, trackX + 4.5f, trackBottom, 2.2f, C.al(C.LINE2, 70));
            rr(c, trackX, thumbY, trackX + 4.5f, thumbY + thumbH, 2.2f, C.al(C.MINT, 160));
        }
        // 顶部渐隐提示仍可继续滑动
        if (sqFormScroll > 1f) rr(c, x0, y0 - 1f, x1, y0 + 1.5f, 0f, C.al(C.MINT, 120));
    }

// ---- 17.0.6Beta adjust：已加入 → 顶条 + 单列可折叠成员栏（滚动 / 挤压 / 补位）+ 对讲机底栏
    private static final class SqRow {
        SquadState.Member m;
        String id = "";
        float barH = SQ_MEMBER_H, panelH = 0f, an = 0f, curShd = -1f, curHull = -1f;
        List<String[]> abn = new ArrayList<>();
        List<String> chipText = new ArrayList<>();
        List<String> chipLevel = new ArrayList<>();
        List<float[]> chipR = new ArrayList<>();     // {x0, x1, rowY} 相对 chip 区左缘/顶缘
        boolean qActive = false, kick = false, intr = false;
    }

    /** 由成员快照构建成员栏（17.0.6Beta adjust：无人数上限；二级面板 = 左量子跃迁 / 右成员状态 左右两板块）。 */
    private List<SqRow> sqBuildRows(SquadState.Room room, boolean isHost, float listW) {
        List<SqRow> rows = new ArrayList<>();
        if (room == null || room.members == null) return rows;
        long n = now();
        String self = squadUi.selfId == null ? "" : squadUi.selfId;
        for (SquadState.Member m : room.members) {
            if (m == null) continue;
            SqRow r = new SqRow();
            r.m = m; r.id = m.id == null ? "" : m.id;
            r.abn = SquadState.abnormalChips(m);
            r.intr = sqInterruptActive(r.id, n);
            r.qActive = m.ship != null && m.ship.hasQuantum();
            r.kick = isHost && !r.id.equals(self);
            // 面板高：12 顶距 + 块高 178（标题 + 2×48 行）+ 踢出（12 + 46）或底距 10 + 8
            r.panelH = 12f + 178f + (r.kick ? 12f + 46f : 10f) + 8f;
            rows.add(r);
        }
        return rows;
    }

    private void drawSquadRoom(Canvas c, long t) {
        SquadState.Room room = squadUi.room;
        float x0 = M + 10f, x1 = W - M - 10f, listW = x1 - x0;
        boolean isHost = "host".equals(squadUi.role);
        // ---- 顶条（17.0.6Beta adjust：移动端字号/按钮放大）
        float sx = x0, sy = 92f, sw = listW, sh = 76f;
        bevel(c, sx, sy, sx + sw, sy + sh, 16f, C.al(C.PANEL, 222), C.al(C.LINE2, 150), 1.5f);
        rr(c, sx + 14f, sy + 14f, sx + 20f, sy + sh - 14f, 3f, C.al(C.MINT, 230));
        if (isHost) {
            drawSquadBtn(c, squadRotateR, "重新生成", null, "sq:rotate", 0, 22f);
            drawSquadBtn(c, squadInviteR, "复制邀请码", null, "sq:invite", 0, 22f);
        }
        drawSquadBtn(c, squadAlertsR, Lang.t("语音告警") + " " + Lang.t(squadVoiceAlerts ? "开" : "关"), null, "sq:alerts", squadVoiceAlerts ? 3 : 0, 21f);
        drawSquadBtn(c, squadLeaveR, isHost ? "解散小队" : "离开小队", null, "sq:leave", 2, 22f);
        float textX = sx + 26f;
        float btnX = (isHost ? squadRotateR[0] : squadAlertsR[0]) - 12f;
        float textMax = Math.max(140f, btnX - textX);
        String rn = room.roomName == null || room.roomName.isEmpty() ? Lang.t("小队") : room.roomName;
        textCShrink(c, rn, textX, sy + 36f, 29f, 17f, C.al(C.CREAM, 250), Paint.Align.LEFT, true, textMax);
        String trLbl = "lan".equals(squadUi.transport) ? Lang.t("局域网") : ("p2p".equals(squadUi.transport) ? Lang.t("直连") : ("relay".equals(squadUi.transport) ? Lang.t("中继") : Lang.t("本机")));
        String code = squadUi.code == null || squadUi.code.isEmpty() ? "------" : squadUi.code;
        // 人数不设上限：maxMembers<=0 只显示当前人数，不显示 "/8"
        String cnt = String.valueOf(room.members.size()) + (room.maxMembers > 0 ? "/" + room.maxMembers : "");
        String sub = (room.roomId == null ? "" : room.roomId) + "  ·  " + Lang.t("小队码") + " " + code + "  ·  " + Lang.t(isHost ? "房主" : "队员") + "  ·  " + trLbl + "  ·  " + cnt;
        textMShrink(c, sub, textX, sy + 64f, 17f, 11f, C.al(C.DIM, 242), Paint.Align.LEFT, false, textMax);

        // ---- 单列成员栏：展开动画、总高度、滚动回弹
        long n = now();
        if (sqLastFrame <= 0L || n < sqLastFrame) sqLastFrame = n;
        float dt = clamp((n - sqLastFrame) / 1000f, 0.001f, 0.05f);
        sqLastFrame = n;
        List<SqRow> rows = sqBuildRows(room, isHost, listW);
        float content = SQ_MEMBER_GAP;
        for (SqRow r : rows) {
            boolean open = Boolean.TRUE.equals(sqExpanded.get(r.id));
            float cur = sqExpAnim.containsKey(r.id) ? sqExpAnim.get(r.id) : 0f;
            float tgt = open ? 1f : 0f;
            cur += (tgt - cur) * (1f - (float) Math.exp(-dt * 16f));
            if (Math.abs(tgt - cur) < 0.002f) cur = tgt;
            sqExpAnim.put(r.id, cur);
            r.an = cur;
            content += r.barH + (r.panelH + SQ_PANEL_GAP) * cur + SQ_MEMBER_GAP;
        }
        float listH = sqListBottom - sqListTop;
        sqScrollMax = Math.max(0f, content - listH);
        sqScrollTarget = clamp(sqScrollTarget, 0f, sqScrollMax);
        sqScroll += (sqScrollTarget - sqScroll) * (1f - (float) Math.exp(-dt * 22f));
        if (Math.abs(sqScrollTarget - sqScroll) < 0.3f) sqScroll = sqScrollTarget;
        if (sqScroll < 0f) sqScroll = 0f;

        int save = c.save();
        c.clipRect(x0, sqListTop, x1, sqListBottom);
        squadCardR.clear(); squadKickR.clear(); squadKickId.clear(); sqRowId.clear();
        if (rows.isEmpty()) {
            textCShrink(c, Lang.t("等待队友加入…"), W / 2f, sqListTop + 120f, 23f, 15f, C.al(C.DIM, 235), Paint.Align.CENTER, true, listW - 60f);
        }
        float y = sqListTop + SQ_MEMBER_GAP - sqScroll;
        float[] barR = new float[4];
        for (int i = 0; i < rows.size(); i++) {
            SqRow r = rows.get(i);
            barR[0] = x0; barR[1] = y; barR[2] = x1; barR[3] = y + r.barH;
            if (barR[3] >= sqListTop - 4f && barR[1] <= sqListBottom + 4f) {
                drawSquadMemberBar(c, r, barR, isHost, t, n);
                if (r.an > 0.004f) {
                    float showH = (r.panelH + SQ_PANEL_GAP) * r.an;
                    float prTop = barR[3];
                    float prY = prTop + SQ_PANEL_GAP * 0.4f;
                    int s2 = c.save();
                    c.clipRect(x0, prTop - 1f, x1, prTop + showH);
                    float[] pr = {x0, prY, x1, prY + r.panelH};
                    drawSquadMemberPanel(c, r, pr, isHost, t, n);
                    c.restoreToCount(s2);
                }
                squadCardR.add(new float[]{barR[0], barR[1], barR[2], barR[3]});
                sqRowId.add(r.id);
            }
            y += r.barH + (r.panelH + SQ_PANEL_GAP) * r.an + SQ_MEMBER_GAP;
        }
        // 细滚动条（内容超出时）
        if (sqScrollMax > 0.5f) {
            float trackX = x1 + 4f, trackTop = sqListTop + 4f, trackBottom = sqListBottom - 4f;
            float trackH = trackBottom - trackTop;
            float thumbH = Math.max(42f, trackH * (listH / Math.max(listH, content)));
            float thumbY = trackTop + (trackH - thumbH) * clamp01(sqScroll / sqScrollMax);
            rr(c, trackX, trackTop, trackX + 3.5f, trackBottom, 1.8f, C.al(C.LINE2, 70));
            rr(c, trackX, thumbY, trackX + 3.5f, thumbY + thumbH, 1.8f, C.al(C.MINT, 150));
        }
        c.restoreToCount(save);

        // ---- 对讲机底栏
        drawSquadRadioBar(c, t, n, x0, x1);
    }

    /** 单个成员栏（细线描边）：名字 / 居中位置 / 倒三角 / 角标 / 状态 pill / 船名 / 三条量条 + 告警与回血光效。 */
    private void drawSquadMemberBar(Canvas c, SqRow r, float[] bar, boolean isHost, long t, long n) {
        SquadState.Member m = r.m;
        String disp = SquadState.dispState(m);
        boolean isSelf = m.id != null && m.id.equals(squadUi.selfId);
        boolean online = m.online;
        boolean dead = online && (m.dead || "dead".equals(disp) || (m.vitals != null && m.vitals.has && m.vitals.health <= 0f));
        boolean abnOn = online && !r.abn.isEmpty();
        boolean nav = SquadState.isNav(m);
        // ---- 光效：与上一帧摘要比较（血量降→红；船体降→>50% 橙 / ≤50% 红；护盾降且非巡航→>50% 白 / 25–50% 黄 / <25% 红；血量升→绿色回血光）
        float hp = m.vitals != null && m.vitals.has ? m.vitals.health : -1f;
        float shd = m.ship != null && m.ship.hasShield ? m.ship.shield : -1f;
        float hull = m.ship != null && m.ship.hasHealth ? m.ship.health : -1f;
        float[] tr = sqTrack.get(r.id);
        if (tr == null) { tr = new float[]{hp, shd, hull, 0f, 0f, 0f}; sqTrack.put(r.id, tr); }
        else {
            if (online && !dead) {
                final float EPS = 0.002f;
                if (hp >= 0f && tr[0] >= 0f && hp < tr[0] - EPS) { tr[3] = C.RED; tr[4] = n; tr[5] = 0f; }
                else if (hull >= 0f && tr[2] >= 0f && hull < tr[2] - EPS) { tr[3] = hull > 0.5f ? C.ORANGE : C.RED; tr[4] = n; tr[5] = 0f; }
                else if (!nav && shd >= 0f && tr[1] >= 0f && shd < tr[1] - EPS) {
                    tr[3] = shd > 0.5f ? 0xFFFFFFFF : (shd >= 0.25f ? C.YELLOW : C.RED); tr[4] = n; tr[5] = 0f;
                } else if (hp >= 0f && tr[0] >= 0f && hp > tr[0] + EPS) {
                    tr[5] = n + 900f;
                }
            }
            tr[0] = hp; tr[1] = shd; tr[2] = hull;
        }
        long flashDt = n - (long) tr[4];
        long healLeft = (long) tr[5] - n;
        boolean flash = tr[3] != 0f && flashDt >= 0 && flashDt < 680;
        boolean heal = healLeft > 0 && healLeft <= 900 && !dead && online;
        r.curShd = shd; r.curHull = hull;

        float l = bar[0], tp = bar[1], r2 = bar[2], b = bar[3];
        int dispCol = squadDispColor(disp);
        boolean intr = online && !dead && r.intr;   // 17.0.6Beta adjust：量子中断 → 黄色警告（持续 4 秒）
        boolean warn = abnOn || intr;
        int accent = dead ? C.lighten(C.RED, 0.08f) : (warn ? C.YELLOW : dispCol);
        int baseFill = dead ? C.mix(C.RED, C.BG, 0.64f) : (warn ? C.mix(C.YELLOW, C.BG, 0.80f) : (isSelf ? C.mix(C.PANEL2, C.MINT, 0.08f) : C.PANEL));
        float pul = intr ? Fx.wave(t, 760f, 0f) : 0f;
        int strokeA = dead ? 238 : (warn ? (intr ? (int) (205 + 45 * pul) : 205) : ("offline".equals(disp) ? 115 : 185));
        int baseStroke = dead ? C.al(C.RED, 238) : (warn ? C.al(C.YELLOW, strokeA) : C.al(dispCol, strokeA));
        float sw = (dead || warn) ? 2.0f : 1.5f;
        if ("downed".equals(disp) || "critical".equals(disp)) sw += 0.7f * Fx.wave(t, 700f, 0f);
        if (intr) sw += 0.5f * pul;
        int fa = "offline".equals(disp) ? 130 : ("stale".equals(disp) ? 198 : 255);
        int save = c.saveLayerAlpha(l - 6f, tp - 6f, r2 + 6f, b + 6f, fa);
        bevel(c, l, tp, r2, b, 16f, C.al(baseFill, 230), baseStroke, sw);
        rr(c, l + 11f, tp + 16f, l + 18f, b - 16f, 3.5f, C.al(accent, 240));
        if (intr) bevel(c, l, tp, r2, b, 16f, C.al(C.YELLOW, (int) ((0.07f + 0.09f * pul) * 255f)), C.al(C.YELLOW, (int) ((0.35f + 0.45f * pul) * 255f)), 3.0f);
        if (flash) {
            float ff = clamp01(1f - flashDt / 680f);
            bevel(c, l, tp, r2, b, 16f, C.al((int) tr[3], (int) (ff * ff * 0.22f * 255f)), C.al((int) tr[3], (int) ((0.35f + 0.65f * ff) * 255f)), 3.0f);
        }
        if (heal) {
            float rem = clamp01(healLeft / 600f);
            float hw = Fx.wave(t, 900f, 0f);
            bevel(c, l, tp, r2, b, 16f, C.al(C.LIME, (int) (0.16f * rem * (0.6f + 0.4f * hw) * 255f)), C.al(C.LIME, (int) (0.95f * rem * 255f)), 3.2f);
        }

        // ---- 17.0.6Beta adjust（移动端字号放大 + 小标紧贴名字徽标右侧）：行 1 名字 / 我·房主 / 麦克风·扬声器关闭小标 / 居中位置 / 状态 pill / 倒三角
        float rowCy = tp + 40f;
        float rowCx = (l + r2) / 2f;
        float chevX = r2 - 26f;
        c.save();
        c.rotate(r.an * 180f, chevX, rowCy);
        Paint pv = this.tp;
        pv.reset(); pv.setAntiAlias(true); pv.setStyle(Paint.Style.FILL);
        pv.setColor(C.al(r.an > 0.01f ? C.lighten(C.MINT, 0.15f) : C.CREAM, 195));
        android.graphics.Path tri = new android.graphics.Path();
        tri.moveTo(chevX - 11f, rowCy - 6.5f); tri.lineTo(chevX + 11f, rowCy - 6.5f); tri.lineTo(chevX, rowCy + 7.5f); tri.close();
        c.drawPath(tri, pv);
        c.restore();
        // 右侧：状态 pill 右对齐到倒三角左侧
        int pillCol = intr ? C.YELLOW : dispCol;
        float pillRight = chevX - 20f;
        drawSquadPill(c, pillRight, rowCy, squadDispLabel(disp), pillCol, 17.5f);

        // 左侧：名字 → 「我 / 房主」徽标 → 关闭麦克风 / 扬声器小标（有序排列在徽标右侧）
        float nx = l + 32f;
        String nm = m.name == null || m.name.isEmpty() ? "—" : m.name;
        float nameMax = Math.max(110f, rowCx - nx - 190f);
        float nmW = Math.min(nameMax, measureRaw(nm, 30f, true, true));
        textCShrink(c, nm, nx, rowCy + 10.5f, 30f, 17f, C.al(C.CREAM, 250), Paint.Align.LEFT, true, nameMax);
        nx += nmW + 10f;
        if (isSelf) nx += drawSquadBadge(c, nx, rowCy - 15f, Lang.t("我"), C.MINT, 15f) + 6f;
        if ("host".equals(m.role)) nx += drawSquadBadge(c, nx, rowCy - 15f, Lang.t("房主"), C.HOT, 15f) + 6f;
        if (!m.micOn) { drawSquadOffBadge(c, nx, rowCy - 16f, true, 32f); nx += 38f; }
        if (!m.speakerOn) { drawSquadOffBadge(c, nx, rowCy - 16f, false, 32f); nx += 38f; }
        String loc = m.location == null ? "" : m.location.trim();
        float locMax = Math.max(60f, Math.min(rowCx * 2f - (nx + 8f), pillRight - 140f));
        // 位置文本以整栏中线居中（不与左右元素重叠时收缩）
        textCShrink(c, loc.isEmpty() ? Lang.t("未知位置") : loc, rowCx, rowCy + 7.5f, 21f, 13f,
                C.al(loc.isEmpty() ? C.DIM : C.CREAM, loc.isEmpty() ? 195 : 218), Paint.Align.CENTER, true, Math.max(100f, Math.min(rowCx - nx - 6f, rowCx - 60f) * 2f));

        // ---- 船名行 + 连接方式
        String ship = squadShipLine(m);
        float shipMax = (r2 - l) - 68f - 108f;
        if (!ship.isEmpty()) textCShrink(c, ship, l + 32f, tp + 86f, 23f, 14f, C.al(C.CREAM, 240), Paint.Align.LEFT, true, shipMax);
        else textM(c, Lang.t("未驾驶飞船"), l + 32f, tp + 85f, 18f, C.al(C.DIM, 215), Paint.Align.LEFT, false);
        if (m.transport != null && !m.transport.isEmpty()) textM(c, m.transport.toUpperCase(java.util.Locale.US), r2 - 28f, tp + 85f, 13.5f, C.al(C.DIM, 215), Paint.Align.RIGHT, true);

        // ---- 三条量条（船体 / 护盾 / 血量；巡航模式护盾条置暗）
        drawSquadBars(c, m, l + 32f, (r2 - l) - 64f, tp + 112f, 14f, 17.5f, 19.5f, nav);
        c.restoreToCount(save);
    }

    /** 对讲机状态角标：麦克风关闭（红）/ 扬声器关闭（橙），在成员栏右侧显示。 */
    private void drawSquadOffBadge(Canvas c, float x, float y, boolean mic) { drawSquadOffBadge(c, x, y, mic, 32f); }

    private void drawSquadOffBadge(Canvas c, float x, float y, boolean mic, float sz) {
        int col = mic ? C.RED : C.ORANGE;
        float u = sz / 32f, cx = x + sz / 2f, cy = y + sz / 2f;
        bevel(c, x, y, x + sz, y + sz, 9f * u, C.al(C.mix(col, C.BG, 0.70f), 245), C.al(col, 235), 1.7f * u);
        Paint pv = this.tp;
        pv.reset(); pv.setAntiAlias(true); pv.setStyle(Paint.Style.FILL); pv.setColor(C.al(col, 245));
        if (mic) {
            rr(c, cx - 4.6f * u, cy - 10.5f * u, cx + 4.6f * u, cy + 2.6f * u, 4.6f * u, C.al(col, 245));
            line(c, cx, cy + 2.6f * u, cx, cy + 10f * u, C.al(col, 235), 2.4f * u);
            line(c, cx - 8f * u, cy + 10f * u, cx + 8f * u, cy + 10f * u, C.al(col, 235), 2.4f * u);
        } else {
            android.graphics.Path p = new android.graphics.Path();
            p.moveTo(cx - 11.5f * u, cy - 3.8f * u); p.lineTo(cx - 5f * u, cy - 3.8f * u); p.lineTo(cx + 2f * u, cy - 11.5f * u);
            p.lineTo(cx + 2f * u, cy + 11.5f * u); p.lineTo(cx - 5f * u, cy + 3.8f * u); p.lineTo(cx - 11.5f * u, cy + 3.8f * u); p.close();
            c.drawPath(p, pv);
        }
        line(c, x + 6.5f * u, y + 25.5f * u, x + 25.5f * u, y + 6.5f * u, C.al(C.lighten(col, 0.25f), 250), 3.1f * u);
    }

    /** 成员状态四格（与 Web squadVitalCells 一致）：饥饿值 / 水分值 / 血药浓度 / 辐射值 → {label, text, level}。 */
    private String[][] squadVitalCells(SquadState.Member m) {
        SquadState.Vitals v = m == null ? null : m.vitals;
        boolean has = m != null && m.online && v != null && v.has;
        String[] labels = {"饥饿值", "水分值", "血药浓度", "辐射值"};
        String[][] out = new String[4][3];
        for (int i = 0; i < 4; i++) { out[i][0] = labels[i]; out[i][1] = "—"; out[i][2] = "none"; }
        if (!has) return out;
        boolean hH = v.hasHunger && v.hunger >= 0f, hT = v.hasThirst && v.thirst >= 0f, hD = v.hasDrug && v.drug >= 0f, hR = v.hasRad && v.rad >= 0f;
        if (hH) { out[0][1] = Math.round(clamp01(v.hunger) * 100f) + "%"; if (v.hunger < 0.5f) out[0][2] = "orange"; }
        if (hT) { out[1][1] = Math.round(clamp01(v.thirst) * 100f) + "%"; if (v.thirst < 0.5f) out[1][2] = "orange"; }
        if (hD) { out[2][1] = Math.round(clamp01(v.drug) * 100f) + "%"; if (v.drug > 0.20f) out[2][2] = "yellow"; }
        if (hR) { out[3][1] = Math.round(clamp01(v.rad) * 100f) + "%"; if (v.rad > 0.1f) out[3][2] = "red"; }
        return out;
    }

    /**
     * 成员二级面板（17.0.6Beta adjust，与 Web 一致）：左右两块 ——
     * 左「量子跃迁」（宽约 1/3）：跃迁目的地 / 剩余到达时间，未跃迁显示 NONE；
     * 右「成员状态」：2×2 始终显示 饥饿值 / 水分值 / 血药浓度 / 辐射值，与左侧两行对齐；房主可踢出。
     */
    private void drawSquadMemberPanel(Canvas c, SqRow r, float[] pr, boolean isHost, long t, long n) {
        SquadState.Member m = r.m;
        SquadState.Ship sh = m.ship;
        boolean isSelf = m.id != null && m.id.equals(squadUi.selfId);
        boolean online = m.online;
        boolean dead = online && (m.dead || (m.vitals != null && m.vitals.has && m.vitals.health <= 0f));
        boolean intr = online && !dead && r.intr;
        boolean abnOn = online && (!r.abn.isEmpty() || intr);
        int strokeCol = dead ? C.al(C.RED, 190) : (abnOn ? C.al(C.YELLOW, 170) : C.al(C.LINE2, 165));
        int fill = dead ? C.mix(C.RED, C.BG, 0.80f) : (abnOn ? C.mix(C.YELLOW, C.BG, 0.92f) : C.PANEL);
        bevel(c, pr[0], pr[1] + 2f, pr[2], pr[3], 13f, C.al(fill, 238), strokeCol, 1.5f);
        float x0 = pr[0] + 20f, x1 = pr[2] - 20f, innerW = x1 - x0, gap = 16f;
        float leftW = Math.round((innerW - gap) / 3f), rightW = innerW - gap - leftW;
        float bx0 = x0, bx1 = bx0 + leftW, rx0 = bx1 + gap, rx1 = x1;
        float by = pr[1] + 12f, bh = 178f, rowH = 48f, top0 = by + 54f;
        bevel(c, bx0, by, bx1, by + bh, 11f, C.al(C.BG, 90), C.al(C.LINE2, 110), 1.3f);
        bevel(c, rx0, by, rx1, by + bh, 11f, C.al(C.BG, 90), C.al(C.LINE2, 110), 1.3f);
        float titleY = by + 32f, fsTitle = 19f, fsEn = 11.5f, fsLab = 18.5f, fsVal = 20.5f;

        // ---- 左块：量子跃迁
        float ltx = bx0 + 16f;
        rr(c, bx0 + 12f, titleY - 17f, bx0 + 16f, titleY + 3f, 2f, C.al(C.MINT, 235));
        String lTitle = Lang.t("量子跃迁");
        float ltW = measureRaw(lTitle, fsTitle, true, true);
        textC(c, lTitle, ltx, titleY, fsTitle, C.al(C.MINT, 242), Paint.Align.LEFT, true);
        if (ltx + ltW + 8f + measureRaw("QUANTUM JUMP", fsEn, true, false) < bx1 - 8f)
            textM(c, "QUANTUM JUMP", ltx + ltW + 8f, titleY, fsEn, C.al(C.DIM, 218), Paint.Align.LEFT, true);
        boolean qAct = sh != null && sh.hasQuantum();
        String qDest = qAct ? (sh.qDest == null || sh.qDest.isEmpty() ? "—" : sh.qDest.trim()) : "NONE";
        String qEta = qAct && sh.hasEta ? squadEta(sh.qEta) : "NONE";
        String[] labs = {Lang.t("跃迁目的地"), Lang.t("剩余到达时间")};
        String[] vals = {qDest, qEta};
        boolean[] hot = {qAct, qAct && sh.hasEta};
        for (int i = 0; i < 2; i++) {
            float top = top0 + i * rowH, base = top + rowH * 0.64f;
            if (i > 0) line(c, bx0 + 14f, top - 2f, bx1 - 14f, top - 2f, C.al(C.LINE2, 90), 1.1f);
            textCShrink(c, labs[i], bx0 + 16f, base, fsLab, 12f, C.al(C.CREAM, 185), Paint.Align.LEFT, true, leftW - 32f);
            float maxV = Math.max(44f, (bx1 - bx0) - 32f - measureRaw(labs[i], fsLab, true, true) - 12f);
            int vcol = hot[i] ? C.al(i == 1 ? C.lighten(C.MINT, 0.22f) : C.CREAM, 252) : C.al(C.DIM, 245);
            textCShrink(c, vals[i], bx1 - 16f, base, fsVal, 11f, vcol, Paint.Align.RIGHT, true, maxV);
        }

        // ---- 右块：成员状态 2×2
        rr(c, rx0 + 12f, titleY - 17f, rx0 + 16f, titleY + 3f, 2f, C.al(C.MINT, 235));
        String rTitle = Lang.t("成员状态");
        float rtW = measureRaw(rTitle, fsTitle, true, true);
        textC(c, rTitle, rx0 + 24f, titleY, fsTitle, C.al(abnOn ? C.YELLOW : C.MINT, 242), Paint.Align.LEFT, true);
        if (rx0 + 24f + rtW + 8f + measureRaw("MEMBER STATUS", fsEn, true, false) < rx1 - 8f)
            textM(c, "MEMBER STATUS", rx0 + 24f + rtW + 8f, titleY, fsEn, C.al(C.DIM, 218), Paint.Align.LEFT, true);
        String[][] cells = squadVitalCells(m);
        float cellW = (rightW - 24f - 12f) / 2f;
        for (int i = 0; i < 4; i++) {
            int row = i >> 1, colI = i & 1;
            float cx0 = rx0 + 12f + colI * (cellW + 12f);
            float top = top0 + row * rowH, base = top + rowH * 0.64f;
            if (row > 0 && colI == 0) line(c, rx0 + 14f, top - 2f, rx1 - 14f, top - 2f, C.al(C.LINE2, 90), 1.1f);
            if (colI == 1 && row == 0) line(c, cx0 - 6f, top + 4f, cx0 - 6f, top + rowH - 4f, C.al(C.LINE2, 80), 1.1f);
            String txt = cells[i][1], lvl = cells[i][2];
            boolean warn = !"none".equals(lvl);
            int col = "—".equals(txt) ? C.DIM2 : (warn ? ("red".equals(lvl) ? C.RED : ("yellow".equals(lvl) ? C.YELLOW : C.ORANGE)) : C.CREAM);
            dot(c, cx0 + 6f, base - 6f, 4f, C.al(col, 242));
            textCShrink(c, cells[i][0], cx0 + 16f, base, fsLab, 12f, C.al(warn ? C.lighten(col, 0.15f) : C.CREAM, warn ? 245 : 205), Paint.Align.LEFT, true, cellW - 58f);
            textCShrink(c, txt, cx0 + cellW - 8f, base, fsVal, 12f, C.al(warn ? C.lighten(col, 0.22f) : col, 250), Paint.Align.RIGHT, true, cellW * 0.52f);
        }

        // ---- 踢出（房主，仅二级面板）
        if (isHost && !isSelf && m.id != null && !m.id.isEmpty()) {
            boolean ask = m.id.equals(squadKickAsk);
            float kw = 124f, kh = 44f;
            float[] kr = {x1 - kw, pr[1] + r.panelH - 10f - kh, x1, pr[1] + r.panelH - 10f};
            drawSquadBtn(c, kr, ask ? "确认踢出？" : "踢出", null, "sq:kick:" + m.id, ask ? 2 : 0, 17.5f);
            if (kr[1] >= sqListTop - 2f && kr[3] <= sqListBottom + 2f) { squadKickR.add(kr); squadKickId.add(m.id); }
        }
    }

    private void drawSquadMiniRing(Canvas c, float cx, float cy, float r, float frac, int col) {
        rrS(c, cx - r, cy - r, cx + r, cy + r, r, C.al(C.LINE2, 150), 1.6f);
        float f = clamp01(frac);
        if (f > 0.02f) {
            Paint p = this.tp;
            p.reset(); p.setAntiAlias(true); p.setStyle(Paint.Style.STROKE); p.setStrokeWidth(2.0f);
            p.setStrokeCap(Paint.Cap.ROUND); p.setColor(col);
            android.graphics.RectF rf = new android.graphics.RectF(cx - r + 2.2f, cy - r + 2.2f, cx + r - 2.2f, cy + r - 2.2f);
            c.drawArc(rf, -90f, 360f * f, false, p);
        }
    }

    /** 对讲机底栏（v4）：去除左侧水印「SQUAD RADIO」与文字堆叠，全部通讯组件以一行高整齐排列；Toast 改为底栏上方浮动气泡。 */
    private void drawSquadRadioBar(Canvas c, long t, long n, float x0, float x1) {
        SquadState.Radio rd = squadUi.radio == null ? new SquadState.Radio() : squadUi.radio;
        float barY = sqBarTop, barH = SQ_BAR_H;
        bevel(c, x0, barY, x1, barY + barH, 16f, C.al(C.PANEL, 225), C.al(C.LINE2, 150), 1.6f);
        // 模式三段 + 麦克风 / 扬声器开关
        String[] modes = {"off", "vox", "ptt"};
        float[][] mr = {sqRadioOffR, sqRadioVoxR, sqRadioPttModeR};
        String[] ml = {"关闭", "保持开启", "按下说话"};
        for (int i = 0; i < 3; i++) drawSquadSeg(c, mr[i], Lang.t(ml[i]), "sq:radio:" + modes[i], modes[i].equals(rd.mode));
        drawSquadToggle(c, sqMicR, rd.micOn, Lang.t("麦克风"), true);
        drawSquadToggle(c, sqSpkR, rd.speakerOn, Lang.t("扬声器"), false);
        // 音量块：图案标志（上方倒三角 ▼ 可点）+ 设备名 + 数值 + 滑条
        drawSquadVolBlock(c, sqSliderR[0], Lang.t("麦克风音量"), rd.micVolume, true, rd.micDeviceName, "mic".equals(sqDevMenu), rd.micOn);
        drawSquadVolBlock(c, sqSliderR[1], Lang.t("接收音量"), rd.speakerVolume, false, rd.speakerDeviceName, "spk".equals(sqDevMenu), rd.speakerOn);
        float[] pr = sqPttBtnR;
        if ("ptt".equals(rd.mode)) {
            boolean down = sqPttVoxDown || rd.transmitting;
            boolean dis = !rd.available;
            if (down) bevel(c, pr[0] - 4f, pr[1] - 4f, pr[2] + 4f, pr[3] + 4f, 20f, 0, C.al(C.MINT, 150), 3.5f);
            bevel(c, pr[0], pr[1], pr[2], pr[3], 15f, C.al(C.mix(C.PANEL2, C.MINT, down ? 0.42f : 0.20f), 248), C.al(C.MINT, dis ? 120 : 235), down ? 2.4f : 1.8f);
            float rcx = (pr[0] + pr[2]) / 2f, cy2 = (pr[1] + pr[3]) / 2f;
            textCShrink(c, Lang.t(dis ? "音频不可用" : (down ? "正在发射…" : "按住说话")), rcx, cy2 + 8.5f, 24f, 15f, C.al(C.CREAM, 250), Paint.Align.CENTER, true, (pr[2] - pr[0]) - 26f);
        } else {
            String text;
            int col;
            if (!rd.available) { text = Lang.t("音频不可用"); col = C.ORANGE; }
            else if ("vox".equals(rd.mode)) { text = rd.active ? Lang.t("保持开启中") : Lang.t("对讲机未开启"); col = rd.active ? C.LIME : C.DIM; }
            else { text = Lang.t("对讲机未开启"); col = C.DIM; }
            bevel(c, pr[0], pr[1], pr[2], pr[3], 15f, C.al(C.PANEL2, 235), C.al(col, 200), 1.6f);
            float pul = Fx.wave(t, 800f, 0f);
            boolean live = "vox".equals(rd.mode) && rd.active;
            dot(c, pr[0] + 28f, (pr[1] + pr[3]) / 2f, 7f, C.al(col, live ? (int) (180 + 70 * pul) : 220));
            textCShrink(c, text, pr[0] + 46f, (pr[1] + pr[3]) / 2f + 8f, 22f, 13.5f, C.al(C.lighten(col, 0.25f), 246), Paint.Align.LEFT, true, (pr[2] - pr[0]) - 62f);
        }
        // 浮动提示气泡（底栏正上方居中）
        long age = n - squadToastAt;
        if (squadToast != null && !squadToast.isEmpty() && age < 4200L) {
            int tc = squadToastColor(squadToastType);
            float fs = 21f;
            float tw = Math.min((x1 - x0) - 80f, measureRaw(squadToast, fs, true, true) + 82f);
            float th = 48f, tx = (x0 + x1) / 2f - tw / 2f, ty = barY - 10f - th;
            float a = clamp01(age / 160f);
            int sc = c.save(); c.restoreToCount(sc);
            int layer = c.saveLayerAlpha(tx - 4f, ty - 4f, tx + tw + 4f, ty + th + 4f, (int) (a * 255f));
            bevel(c, tx, ty, tx + tw, ty + th, th / 2f, C.al(C.mix(tc, C.BG, 0.68f), 244), C.al(tc, 235), 1.8f);
            dot(c, tx + 26f, ty + th / 2f, 6.2f, C.al(tc, 245));
            textCShrink(c, squadToast, tx + 42f, ty + th / 2f + 7.5f, fs, 13f, C.al(C.lighten(tc, 0.36f), 250), Paint.Align.LEFT, true, tw - 58f);
            c.restoreToCount(layer);
        }
        drawSquadDevMenu(c, n);
    }

    /** v4：音量块 = 图案标志（正上方带可点击倒三角 ▼）+ 标签/数值/设备名 + 滑条。 */
    private void drawSquadVolBlock(Canvas c, float[] r, String label, float val, boolean mic, String devName, boolean open, boolean on) {
        int col = on ? (mic ? C.MINT : C.LIME) : C.ORANGE;
        float ix0 = r[0] + 1f, ix1 = r[0] + 50f;
        bevel(c, ix0, r[1] + 3f, ix1, r[3] - 3f, 12f,
                C.al(open ? C.mix(C.PANEL2, col, 0.26f) : C.BG, 190), C.al(col, open ? 240 : 155), open ? 2.2f : 1.4f);
        float icx = (ix0 + ix1) / 2f;
        // 倒三角 ▼：位于图案标志正上方（点击它或标志即可拉出设备菜单）
        Paint pv = this.tp;
        pv.reset(); pv.setAntiAlias(true); pv.setStyle(Paint.Style.FILL); pv.setColor(C.al(open ? C.lighten(col, 0.3f) : col, 246));
        android.graphics.Path tri = new android.graphics.Path();
        tri.moveTo(icx - 9f, r[1] + 12f); tri.lineTo(icx + 9f, r[1] + 12f); tri.lineTo(icx, r[1] + 23f); tri.close();
        c.drawPath(tri, pv);
        float icy = r[1] + 50f;
        if (mic) {
            rr(c, icx - 5f, icy - 15f, icx + 5f, icy + 1f, 5f, C.al(col, 242));
            line(c, icx, icy + 1f, icx, icy + 9f, C.al(col, 235), 2.6f);
            line(c, icx - 9f, icy + 9f, icx + 9f, icy + 9f, C.al(col, 235), 2.6f);
        } else {
            pv.setColor(C.al(col, 242));
            android.graphics.Path sp = new android.graphics.Path();
            sp.moveTo(icx - 13f, icy - 5f); sp.lineTo(icx - 5f, icy - 5f); sp.lineTo(icx + 5f, icy - 13f);
            sp.lineTo(icx + 5f, icy + 13f); sp.lineTo(icx - 5f, icy + 5f); sp.lineTo(icx - 13f, icy + 5f); sp.close();
            c.drawPath(sp, pv);
        }
        float tx0 = ix1 + 8f, tx1 = r[2] - 10f, tw = Math.max(60f, tx1 - tx0);
        float top = r[1] + 23f;
        textCShrink(c, label, tx0, top, 17f, 11f, C.al(C.CREAM, 232), Paint.Align.LEFT, true, tw * 0.56f);
        textC(c, Math.round(val) + "%", tx1, top, 18f, C.al(C.lighten(col, 0.22f), 248), Paint.Align.RIGHT, true);
        String dn = devName == null || devName.isEmpty() ? Lang.t("自动（系统默认）") : devName;
        textMShrink(c, dn, tx0, top + 21f, 13.5f, 8.5f, C.al(C.DIM, 232), Paint.Align.LEFT, false, tw);
        // 滑条（与 squadSliderFromX 同一映射：tx0 → tx1）
        float ty = r[3] - 20f, th = 10f;
        float f = clamp01(val / 200f);
        rr(c, tx0, ty - th / 2f, tx1, ty + th / 2f, th / 2f, C.al(C.BG, 228));
        rrS(c, tx0, ty - th / 2f, tx1, ty + th / 2f, th / 2f, C.al(C.LINE2, 125), 1.1f);
        if (f > 0.004f) rr(c, tx0 + 1.8f, ty - th / 2f + 1.8f, tx0 + 1.8f + Math.max(th - 3.6f, (tx1 - tx0 - 3.6f) * f), ty + th / 2f - 1.8f, (th - 3.6f) / 2f, C.al(col, 242));
        float kx = tx0 + (tx1 - tx0) * f;
        dot(c, kx, ty, 10f, C.al(C.CREAM, 250));
        dot(c, kx, ty, 5.2f, C.al(col, 250));
    }

    /** v4：设备选择菜单（点音量块图案标志上方倒三角拉出）—— 列出桥接电脑自动识别到的麦克风 / 扬声器。 */
    private void drawSquadDevMenu(Canvas c, long n) {
        if (sqDevMenu == null) return;
        boolean mic = "mic".equals(sqDevMenu);
        int col = mic ? C.MINT : C.LIME;
        SquadState.Radio rd = squadUi.radio == null ? new SquadState.Radio() : squadUi.radio;
        String curId = mic ? (rd.micDevice == null ? "" : rd.micDevice) : (rd.speakerDevice == null ? "" : rd.speakerDevice);
        List<String> ids = new ArrayList<>(), names = new ArrayList<>();
        ids.add(""); names.add(Lang.t("自动（系统默认）"));
        try {
            if (sqDevList != null) {
                String want = mic ? "in" : "out";
                for (int i = 0; i < sqDevList.length(); i++) {
                    JSONObject d = sqDevList.optJSONObject(i);
                    if (d == null) continue;
                    if (!want.equals(d.optString("kind", ""))) continue;
                    String id = d.optString("id", "");
                    String nm = d.optString("name", "");
                    if (nm.isEmpty()) nm = Lang.t("设备") + " " + id;
                    ids.add(id);
                    names.add((d.optBoolean("default", false) ? "★ " : "") + nm);
                }
            }
        } catch (Exception ignored) {}
        int maxItems = Math.min(ids.size(), 8);
        float mw = Math.min(520f, W - 120f), ih = 52f, hh = 52f;
        float ph = hh + Math.max(1, maxItems) * ih + 12f;
        float[] anchor = mic ? sqDevMicR : sqDevSpkR;
        float px = clamp(anchor[0] + (anchor[2] - anchor[0]) / 2f - mw / 2f, 20f, W - mw - 20f);
        float py = Math.max(88f, sqBarTop - 10f - ph);
        set4(sqDevPanelR, px, py, mw, ph);
        float a = clamp01((n - sqDevAt) / 140f);
        int layer = c.saveLayerAlpha(px - 6f, py - 6f, px + mw + 6f, py + ph + 6f, (int) (a * 250f));
        bevel(c, px, py, px + mw, py + ph, 16f, C.al(C.PANEL, 252), C.al(col, 222), 1.8f);
        textCShrink(c, Lang.t(mic ? "选择麦克风设备" : "选择扬声器设备"), px + 18f, py + 34f, 21f, 13f, C.al(C.lighten(col, 0.22f), 250), Paint.Align.LEFT, true, mw - 130f);
        set4(sqDevRefreshR, px + mw - 104f, py + 9f, 90f, hh - 18f);
        boolean rf = "sq:devrefresh".equals(pressedKey);
        bevel(c, sqDevRefreshR[0], sqDevRefreshR[1], sqDevRefreshR[2], sqDevRefreshR[3], 9f, C.al(rf ? C.PANEL2 : C.BG, 205), C.al(C.LINE2, rf ? 235 : 175), 1.3f);
        textCShrink(c, Lang.t("刷新列表"), (sqDevRefreshR[0] + sqDevRefreshR[2]) / 2f, (sqDevRefreshR[1] + sqDevRefreshR[3]) / 2f + 5.5f, 14.5f, 9.5f, C.al(C.CREAM, 235), Paint.Align.CENTER, true, 82f);
        boolean loading = sqDevList == null && n - sqDevReqAt < 1400L;
        sqDevItemR.clear(); sqDevItemKey.clear();
        if (sqDevList == null || maxItems <= 1) {
            String msg;
            if (loading) msg = Lang.t("正在识别音频设备…");
            else if (sqDevMsg != null && !sqDevMsg.isEmpty()) msg = sqDevMsg;
            else msg = sqDevList == null ? Lang.t("正在识别音频设备…") : Lang.t("未检测到音频设备");
            textMShrink(c, msg, px + 20f, py + hh + 32f, 17f, 11f, C.al(C.DIM, 242), Paint.Align.LEFT, false, mw - 40f);
        }
        for (int i = 0; i < maxItems; i++) {
            float iy = py + hh + i * ih;
            boolean on = ids.get(i).equals(curId);
            String key = "sq:devpick:" + sqDevMenu + ":" + ids.get(i);
            float[] ir = {px + 8f, iy + 2f, px + mw - 8f, iy + ih - 2f};
            boolean pr = key.equals(pressedKey);
            if (on) bevel(c, ir[0], ir[1], ir[2], ir[3], 10f, C.al(C.mix(C.PANEL2, col, 0.26f), 244), C.al(col, 232), 1.7f);
            else if (pr) bevel(c, ir[0], ir[1], ir[2], ir[3], 10f, C.al(C.PANEL2, 225), C.al(C.LINE2, 190), 1.3f);
            dot(c, ir[0] + 18f, iy + ih / 2f, 5.2f, C.al(on ? col : C.LINE2, on ? 250 : 225));
            textCShrink(c, names.get(i), ir[0] + 32f, iy + ih / 2f + 6.5f, 19f, 11f, C.al(on ? C.lighten(C.CREAM, 0.08f) : C.CREAM, 248), Paint.Align.LEFT, true, (ir[2] - ir[0]) - (on ? 64f : 44f));
            if (on) {
                float ck = ir[2] - 22f, cky = iy + ih / 2f;
                line(c, ck - 8f, cky, ck - 2f, cky + 6f, C.al(col, 250), 2.6f);
                line(c, ck - 2f, cky + 6f, ck + 9f, cky - 7f, C.al(col, 250), 2.6f);
            }
            sqDevItemR.add(ir); sqDevItemKey.add(key);
        }
        if (ids.size() > maxItems) textMShrink(c, Lang.t("仅显示前 8 个设备"), px + mw - 16f, py + ph - 9f, 12.5f, 8f, C.al(C.DIM, 220), Paint.Align.RIGHT, false, mw - 36f);
        c.restoreToCount(layer);
    }

    private void drawSquadSeg(Canvas c, float[] r, String label, String key, boolean on) {
        boolean pr = key.equals(pressedKey);
        bevel(c, r[0], r[1], r[2], r[3], 13f,
                C.al(on ? C.mix(C.PANEL2, C.MINT, 0.30f) : (pr ? C.PANEL2 : C.PANEL), 244),
                C.al(on ? C.MINT : C.LINE2, on ? 240 : 185), on ? 2.2f : 1.5f);
        textCShrink(c, label, (r[0] + r[2]) / 2f, (r[1] + r[3]) / 2f + 7.5f, 20f, 13f, C.al(on ? C.CREAM : C.DIM, on ? 252 : 232), Paint.Align.CENTER, true, (r[2] - r[0]) - 12f);
    }

    private void drawSquadToggle(Canvas c, float[] r, boolean on, String label, boolean mic) {
        boolean pr = (mic ? "sq:radio:mic" : "sq:radio:spk").equals(pressedKey);
        int col = on ? C.MINT : C.ORANGE;
        bevel(c, r[0], r[1], r[2], r[3], 13f, C.al(pr ? C.PANEL2 : (on ? C.PANEL : C.mix(C.PANEL, C.RED, 0.16f)), 244), C.al(col, on ? 200 : 235), on ? 1.6f : 2.0f);
        float cy = (r[1] + r[3]) / 2f, ix = r[0] + 28f;
        if (mic) {
            rr(c, ix - 4.5f, cy - 12f, ix + 4.5f, cy + 3f, 4.5f, C.al(col, 242));
            line(c, ix, cy + 3f, ix, cy + 9.5f, C.al(col, 235), 2.4f);
            line(c, ix - 8f, cy + 9.5f, ix + 8f, cy + 9.5f, C.al(col, 235), 2.4f);
        } else {
            Paint pv = this.tp;
            pv.reset(); pv.setAntiAlias(true); pv.setStyle(Paint.Style.FILL); pv.setColor(C.al(col, 242));
            android.graphics.Path p = new android.graphics.Path();
            p.moveTo(ix - 12f, cy - 4.5f); p.lineTo(ix - 4.5f, cy - 4.5f); p.lineTo(ix + 4.5f, cy - 12f);
            p.lineTo(ix + 4.5f, cy + 11f); p.lineTo(ix - 4.5f, cy + 3.5f); p.lineTo(ix - 12f, cy + 3.5f); p.close();
            c.drawPath(p, pv);
        }
        if (!on) line(c, ix - 13f, cy + 12f, ix + 12f, cy - 13f, C.al(C.lighten(col, 0.25f), 250), 2.8f);
        textCShrink(c, label + " " + Lang.t(on ? "开" : "关"), r[0] + 52f, cy + 7f, 19.5f, 12f, C.al(on ? C.CREAM : C.lighten(C.ORANGE, 0.25f), 248), Paint.Align.LEFT, true, (r[2] - r[0]) - 58f);
    }

    private void drawSquadVolume(Canvas c, float[] r, String label, float val, boolean mic) {
        float cy = (r[1] + r[3]) / 2f;
        textCShrink(c, label, r[0] + 12f, cy - 8f, 17.5f, 11f, C.al(C.DIM, 242), Paint.Align.LEFT, true, (r[2] - r[0]) - 84f);
        textC(c, Math.round(val) + "%", r[2] - 12f, cy - 8f, 18.5f, C.al(C.CREAM, 248), Paint.Align.RIGHT, true);
        float tx0 = r[0] + 14f, tx1 = r[2] - 14f, ty = cy + 12f, th = 9f;
        float f = clamp01(val / 200f);
        int col = mic ? C.MINT : C.LIME;
        rr(c, tx0, ty - th / 2f, tx1, ty + th / 2f, th / 2f, C.al(C.BG, 225));
        rrS(c, tx0, ty - th / 2f, tx1, ty + th / 2f, th / 2f, C.al(C.LINE2, 120), 1f);
        if (f > 0.004f) rr(c, tx0 + 1.8f, ty - th / 2f + 1.8f, tx0 + 1.8f + Math.max(th - 3.6f, (tx1 - tx0 - 3.6f) * f), ty + th / 2f - 1.8f, (th - 3.6f) / 2f, C.al(col, 242));
        float mx = tx0 + (tx1 - tx0) * 0.5f;
        line(c, mx, ty - th / 2f - 3f, mx, ty + th / 2f + 3f, C.al(C.CREAM, 105), 1.5f);
        float kx = tx0 + (tx1 - tx0) * f;
        dot(c, kx, ty, 10.5f, C.al(C.CREAM, 250));
        dot(c, kx, ty, 5.5f, C.al(col, 250));
    }

    private void drawSquadBars(Canvas c, SquadState.Member m, float x, float w, float y, float bh, float fsLabel, float fsVal, boolean nav) {
        float hull = m.ship != null && m.ship.hasHealth ? m.ship.health : -1f;
        float shd = m.ship != null && m.ship.hasShield ? m.ship.shield : -1f;
        float vit = m.vitals != null && m.vitals.has ? m.vitals.health : -1f;
        boolean hH = hull >= 0f, hS = shd >= 0f, hV = vit >= 0f;
        int cS = !hS ? C.DIM2 : (shd <= 0.05f ? C.RED : (shd <= 0.3f ? C.ORANGE : C.SKY));
        // 17.0.6Beta adjust：巡航模式护盾关闭属正常 —— 护盾条与百分比整体置暗，不再触发任何护盾告警
        if (nav) cS = C.mix(cS, C.DIM2, 0.72f);
        float gap = 20f;
        float colW = (w - gap * 2f) / 3f;
        String[] labels = {Lang.t("船体"), Lang.t("护盾"), Lang.t("血量")};
        int[] cols = {squadFracColor(hull, hH), cS, squadFracColor(vit, hV)};
        float[] vals = {hull, shd, vit};
        boolean[] has = {hH, hS, hV};
        for (int i = 0; i < 3; i++) {
            float cx = x + i * (colW + gap);
            textC(c, labels[i], cx, y, fsLabel, C.al(nav && i == 1 ? C.DIM2 : C.DIM, 242), Paint.Align.LEFT, true);
            textC(c, squadPct(vals[i], has[i]), cx + colW, y, fsVal, C.al(cols[i], nav && i == 1 ? 205 : 250), Paint.Align.RIGHT, true);
            drawSquadBar(c, cx, y + 8f, colW, vals[i], has[i], cols[i], bh);
        }
    }

}