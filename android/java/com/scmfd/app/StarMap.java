package com.fuyoo.starbox;

import android.content.Context;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.graphics.*;
import android.os.Handler;
import android.os.Looper;
import android.view.MotionEvent;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.ParsePosition;
import java.text.SimpleDateFormat;
import java.util.*;

/**
 * Native Canvas star map for the Android cockpit.
 *
 * <p>17.0.6 2D-only chart. Two levels: GALAXY overview (systemPositions x/y, pan + pinch zoom,
 * pinch-in past 2.05x enters the nearest system) and SYSTEM 2D (catalog x/y, pan + pinch zoom to a
 * maximum of the station / moon tier at 48x; pinch-out returns to the galaxy overview). There is no
 * 3D focus page any more: tapping a place selects it and flies the 2D chart to its detail tier.
 * Orbit rings, the station halo around a planet/moon and the floating panels are all drawn on the
 * same transparent layer over CockpitView's unified MFD background.</p>
 */
final class StarMap {
    interface Callback {
        void message(String s);
        void openGameMap();
        void home();
        void rescues();
        void openSettings();
        void openLink();
        /** Star-bar page swipe: +1 = next page (map → cockpit), -1 = previous page (map → squad). */
        void swipePage(int dir);
        /** 17.0.6 星动栏左/中/右点击：dest 1=小队页, 0=主页面, 2=星图页。 */
        void tapStarPage(int page);
        /** 17.0.6-Alpha1261230_8：由 CockpitView 在星图顶栏星动栏矩形内绘制完整状态（SB_* 全部状态 + 激活展开态）；返回 false 表示未处理，StarMap 回退到自绘。 */
        default boolean drawStarBarState(android.graphics.Canvas c, float l, float t, float r, float b, boolean active) { return false; }
        /** 17.0.6-Alpha1261230_8：CockpitView 星动栏当前展开进度（0..1，已缓动）；星图页用它把星动栏点击/滑动热区随展开放大（与主页 starRectL/R/B 同口径）。 */
        default float starBarGrow() { return 0f; }
        /** 17.0.6：星图页星动栏跟手光/切页脉冲（与主页/小队页同一份效果；CockpitView 用上次
         *  绘制记录的 live 矩形自绘，星图页在 drawStarBarState 之后紧接着调用）。 */
        default void drawStarNavGlowState(android.graphics.Canvas c) { }
        /** 17.0.6-Alpha1261231_1 #20：通缉键 → 全屏游戏日志面板。 */
        default void openGameLog() { }
    }

    /** 17.0.6-Alpha1261231_2 #3：星图底色始终 = 当前主题色的深色（主题背景色压暗 + 少量背景第二色），
     *  不再按星系叠色调；顶栏 / 悬浮窗用 {@link #themePanelColor()}（与主题色相同）。 */
    private int mapBgColor() {
        int bg = C.mix(C.BG, 0xFF000000, .30f);
        bg = C.mix(bg, C.PANEL2, .14f);   // 17.0.6-Alpha1261231_3：第二色 = 当前主题的面板第二色（预设 / 自定义主题同口径）
        return bg;
    }
    /** 顶栏 / 悬浮窗底色：主题背景色 + 少量面板第二色（不压暗，与主页底色同一色系）。 */
    private int themePanelColor() {
        return C.mix(C.BG, C.PANEL2, .14f);
    }
    /** R8: below this scale relative to fit (≈图4 3.5×), small place names (Comm Array / tiny sites) are hidden. */
    private static final float SMALL_LABEL_MIN_ZOOM = 3.5f;
    /**
     * R8 fuel estimate assumption: telemetry only exposes a 0..1 quantum fuel fraction (no burn
     * model). We assume a full tank gives ≈60 Gm of quantum range; routes longer than
     * quantumFuel * 60 Gm are flagged as insufficient (red). Overridable in one place.
     */
    private static final double FULL_TANK_RANGE_M = 60_000_000_000.0;

    private static final int MODE_GALAXY = 0, MODE_SYSTEM = 1;
    private static final float M = 14f, G = 12f, TOP_H = 96f, STAR_H = 104f;
    private static final float PANEL_TOP = M + STAR_H + G;
    private static final String PREFS_APP = "scmfd", PREFS_GRANTS = "starbox_device_grant_v2";
    private static final String GAME_LOG_PATH = "/api/game-log";
    private static final float TAP_SLOP = 10f;
    /** Star-bar drag travel (virtual px) that counts as a page swipe — same value as
     *  CockpitView.STAR_SWIPE_COMMIT so the map page commits exactly like the home / squad pages. */
    private static final float STAR_SWIPE_COMMIT = 26f;
    /**
     * R7 (user): double-tap-to-focus. Two clean taps on the SAME place inside this window focus it
     * (same result as the details-card 定位 button). A single tap still only selects; it never
     * changes zoom, camera position, radii or icon sizes.
     */
    private static final long DOUBLE_TAP_MS = 450L;
    /** Coordinate closeness for the second tap (dp); a tap inside the same place's hit radius also counts. */
    private static final float DOUBLE_TAP_SLOP = 28f;
    /**
     * 2D-only chart (17.0.6): the deepest zoom tier is the station / moon tier. Pinch-in is
     * clamped here and gives a small boundary ripple instead of going any further.
     */
    private static final float MAX_ZOOM = 1900f;
    /**
     * R9 (user): the in-system chart may shrink far below fit (0.35×fit) while the whole system
     * stays visible; only when the pinch/zoom-out target goes below this minimum does the chart
     * return to the three-system galaxy overview (no rebound at the old 0.80 limit).
     */
    private static final float SYSTEM_MIN_ZOOM = .35f;
    private static final float SYSTEM_EXIT_ZOOM = .28f;
    /** R9 unified size curve (shared with web-starmap): moonR=clamp(base*.0034*rel^.479,2.2,cap). */
    private static final float R9_MOON_K = .0034f, R9_MOON_EXP = .479f, R9_MOON_MIN = 2.2f;
    private static final float R9_MOON_CAP = .125f, R9_PLANET_CAP = .25f, R9_STAR_CAP = .5f;
    /** R9 ground-site tiers. */
    private static final float R9_GROUND_MIN_ZOOM = 5f;
    private static final float R9_GROUND_RING_GAP = 5f;
    /** Zooming out past this level releases the focused place (matches Web FOCUS_RETURN_REL). */
    private static final float FOCUS_RETURN_ZOOM = 2.0f;
    /** Galaxy overview: pinch-in past this level enters the system under the fingers. */
    private static final float GALAXY_ENTER_ZOOM = 2.05f;
    private static final float GALAXY_MIN_ZOOM = .60f;
    private static final float GALAXY_MAX_ZOOM = GALAXY_ENTER_ZOOM * 1.04f;
    /** Station ring / detail tier: same 16x station level as the Web chart (max detail zoom 220x). */
    private static final float DETAIL_SHOW_ZOOM = 16f;
    /** A facility closer than this to its celestial ancestor is drawn in its anchor's station halo. */
    private static final long ZOOM_LIMIT_MS = 640L;
    private static final String[] TIER_NAMES = {"系内总览", "行星级", "卫星 / 空间站级"};
    private static final float FLOAT_TOP = PANEL_TOP + 6f, FLOAT_BOTTOM_MARGIN = 18f;
    private static final float FLOAT_RAD = 18f, FLOAT_CUT = 20f;
    /**
     * Bilingual CN/EN rotation shared by every place name and the star-bar address: 4 s per
     * language, with the first 300 ms of each 4 s block acting as a short cross-fade.
     */
    private static final long BI_HOLD_MS = 4000L, BI_OUT_MS = 260L, BI_IN_MS = 300L;
    private static final long TRANS_MS = 340L;

    private final Callback cb;
    private final Context context;
    private final SharedPreferences prefs;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path path = new Path();
    private final ArrayList<Hit> hits = new ArrayList<>();
    private final ArrayList<RectF> labelRects = new ArrayList<>();
    /** Bounding boxes of bodies / station badges, kept clear of label chips at overview density. */
    private final ArrayList<RectF> iconRects = new ArrayList<>();
    /** R8: deterministic screen-space de-overlap cache for moons/facility badges (no overlaps). */
    private final HashMap<String, float[]> declutterPos = new HashMap<>();
    private String declutterKey = "";
    private final HashMap<String, StarAtlas.Place> memberPlaces = new HashMap<>();
    private final HashMap<String, String> memberPaths = new HashMap<>();
    /** 17.0.6-Alpha1261231_2 #10：成员的跃迁线合成点缓存（id → 最近一次 wx|wy|wz / 对应 Place）。 */
    private final HashMap<String, String> memberRouteKeys = new HashMap<>();
    private final HashMap<String, StarAtlas.Place> memberRoutePlaces = new HashMap<>();
    private final ArrayList<GalaxyHit> galaxyHits = new ArrayList<>();

    private StarAtlas atlas;
    private String problem = "正在校验星图资料…";
    private Canvas canvas;
    private float w = 1600f, h = 900f;
    private float leftW, leftR, rightW, rightL, rightR, mapL, mapT, mapR, mapB, mapW, mapH;
    /** HUD text bounds between the two floating panels (map itself fills the whole area below the top bar). */
    private float hudL, hudR;
    private long time, now, lastDrawAt;
    /** R8-7 (android-topbar): left floating panel slides in from the left when the map page appears. */
    private long entryStart;
    private Snapshot frame;
    private SquadState.Ui squad;
    private boolean preview, frameLive, rightVisible;
    /** Device battery for the top-band link slot (same drawn block as the cockpit). */
    private LocalBattery battery = LocalBattery.UNKNOWN;
    /** Top-band press flash: which slot was tapped last and when (mirrors Web headerTouchWeb). */
    private String topFlashKey = "";
    private long topFlashAt = 0L;
    private boolean hitsEnabled = true;
    private int labelUsed;
    private String lastBridgeStatus = "";
    private long lastBridgeAt;

    // ---- state machine
    private int mode = MODE_GALAXY;
    private int transFrom = -1, transTo = -1;
    private long transStart, transDur;
    private String systemId = "";
    private StarAtlas.Place target, here;
    private String selectedId = "", memberId = "", memberEpoch = "", memberRescue = "";
    private String herePath = "";
    /** R9 shared inferred player position (exact / quantum-travel interpolation / interrupted / inferred). */
    private StarAtlas.PlayerState playerState = new StarAtlas.PlayerState();
    /** R9 world bounds of the current system in rotated real metres (xyz projection). */
    private float r9MinWx, r9MaxWx, r9MinWy, r9MaxWy;
    private float r9ChartMinX, r9ChartMaxX, r9ChartMinY, r9ChartMaxY;
    private boolean r9WorldFitDone;
    private String r9WorldFitKey = "";
    /** R9 layout cache: place id -> screen pos for the current view. */
    private final HashMap<String, float[]> r9Pos = new HashMap<>();
    private String r9PosKey = "";
    private boolean routeOpen;
    private RouteInfo routeInfo;
    private boolean allLabels;

    // ---- automatic quantum-travel routes (local player + traveling squad members)
    private static final class QRoute {
        String ownerId = "", ownerName = "我", destName = "";
        boolean self, crossSystem, samePlace;
        StarAtlas.Place start, target, startAnchor, targetAnchor, gateA, gateB;
        float eta;              // seconds remaining (local countdown), < 0 when unknown
        boolean hasEta;
        // 17.0.6: raw telemetry kept on the route so the ETA can keep ticking between throttled
        // route rebuilds, plus remaining-distance / spool data for the on-line progress dot.
        float etaRaw = -1f;
        String etaKey = "";
        float remM = -1f;       // remainingDistanceM (ship.quantum), < 0 when unknown
        float remM0 = -1f;      // first-seen remaining distance ≈ trip total (progress baseline)
        float spool = -1f;      // spoolRatio fallback (0..1), < 0 when unknown
    }
    /** R8: one in-system route corridor (all same-direction routes between two places merged). */
    private static final class Corridor {
        String key = "";
        boolean reverse;
        int count;
        float ax, ay, bx, by, bend;
        QRoute rep;
        final ArrayList<QRoute> routes = new ArrayList<>();
    }
    private final ArrayList<QRoute> quantumRoutes = new ArrayList<>();
    /**
     * 17.0.6-Alpha1261230_8 T13：「跃迁路径线」= 玩家前三次已结束的跃迁（最新在前，≤3 条），
     * 亮灰虚线 + 沿线方向箭头 + 荧光（外发光/亮芯）。本机走星桥 routeHistory 契约
     * （Snapshot 透出，缺失时回退 PlayerTracker 观测）；成员走 SquadState 的 ship.routeHistory。
     */
    private final ArrayList<StarAtlas.RouteHop> hopsSelf = new ArrayList<>();
    /** 17.0.6 用户口径：路径线改为亮灰 #C9CED6（原暗红），线宽 1.6 虚拟px，dash [6,5]，
     *  外发光 + 亮芯 + 从出发点指向目的地的沿线箭头。 */
    private static final int HIST_GRAY = 0xFFC9CED6;
    private boolean localQuantumActive;
    private boolean prevLocalQuantumActive;
    /** R8: live quantum-fuel telemetry (0..1) used to colour the plotted route (sufficient=blue, short=red). */
    private boolean fuelKnown;
    private float fuelFrac;
    private final HashMap<String, double[]> etaAnchors = new HashMap<>();
    // Optional debug mock (intent extra "starmap_mock_quantum") used to verify local/member quantum
    // routes on-device without a live game; never active unless the extra is explicitly supplied.
    private boolean mockChecked;
    private Snapshot mockFrame;
    private SquadState.Ui mockSquad;
    /** 17.0.6-Alpha1261231_1 #14：本帧成员 ID 小标签 {x, y, name, tone}，地点标签画完后再统一绘制。 */
    private final ArrayList<Object[]> memberChips = new ArrayList<>();
    private float mockEta0 = -1f;
    private long mockEtaStart;
    private long mockInterruptAfterMs = -1L;

    // ---- 2D view
    private float zoom = 1f, centerX = .5f, centerY = .5f;
    private float fitCx = .5f, fitCy = .5f, fitScale = 1f, sysMinX, sysMaxX, sysMinY, sysMaxY;
    private float viewCx, viewCy;
    private String fitKey = "";
    private boolean viewAnim;
    private long viewAnimStart, viewAnimDur;
    private float viewFromX, viewFromY, viewFromZ, viewToX, viewToY, viewToZ;

    // ---- galaxy overview view (pan + pinch zoom; same transform style as the Web gview)
    private float gZoom = 1f, gCx = Float.NaN, gCy = Float.NaN;
    private float gMidX, gMidY, gBaseX, gBaseY, gBaseScale;
    private float gMinX, gMaxX, gMinY, gMaxY;
    // ---- real-radius body scaling (17.0.6): px per metre for planets/moons in the current view
    private float bodyPxPerMeter;
    private String bodySubjectId = "", bodySubjectParent = "", bodySubjectType = "";
    /**
     * Camera-owned detail anchor (nearest planet/moon to the view centre when detail zoom starts,
     * or the explicitly located celestial). Selection must never change body radii: clicking a
     * place only changes `target`, which does not feed into this anchor or any radius formula.
     */
    private String detailAnchorId = "";
    /** 17.0.6: selection is a gold outline only — it never changes a body's or symbol's size. */
    private static final int GOLD = 0xFFFFD27A;
    /** 17.0.6: automatic quantum-travel routes (local + traveling squad members) — blue flow. */
    private static final int QBLUE = 0xFF4FB6FF, QBLUE_HI = 0xFF6EC8FF, QBLUE_PALE = 0xFFD8F4FF;
    private static final String Q_TRAVEL = "QUANTUM_TRAVEL_STATE_TRAVELING";
    /** Zoom-limit feedback: time, focal point and direction (+1 pinch-in, -1 pinch-out). */
    private long zoomLimitAt;
    private float zoomLimitX, zoomLimitY;
    private int zoomLimitDir;
    // ---- station halo / detail layer
    /** English breadcrumb cache (the catalog only ships a language-dependent path and a zh path). */
    private final HashMap<String, String> enPathCache = new HashMap<>();

    // =====================================================================================
    // 17.0.6-perf: cached draw objects. Steady-state zoom/pan frames must not allocate
    // Paint/Shader/PathEffect/Bitmap objects per frame — everything below is built once and
    // rebuilt only when its real input (colour / size / catalog version) changes.
    // =====================================================================================
    /** Ambient flow: two fixed-shader paints moved with canvas translation (no per-frame shader). */
    private final Paint ambientPaint1 = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint ambientPaint2 = new Paint(Paint.ANTI_ALIAS_FLAG);
    private String ambientKey = "";
    /** Body sprite cache: (place id, radius bucket) -> pre-rendered static body texture. */
    private static final class BodySprite { Bitmap bmp; float r; long bytes; }
    private static final long SPRITE_BUDGET = 20L * 1024 * 1024;
    private long spriteBytes;
    private final LinkedHashMap<String, BodySprite> bodySprites = new LinkedHashMap<String, BodySprite>(24, .75f, true) {
        @Override protected boolean removeEldestEntry(Map.Entry<String, BodySprite> e) {
            if (size() <= 6) return false;
            if (size() > 42 || spriteBytes > SPRITE_BUDGET) { spriteBytes -= e.getValue().bytes; return true; }
            return false;
        }
    };
    private String spriteAtlasVer = "";
    private final Paint spritePaint = new Paint(Paint.FILTER_BITMAP_FLAG);
    private final RectF spriteRect = new RectF();
    /** Galaxy root halo / sphere shades (one Paint per root; shader drawn at unit scale). */
    private final HashMap<String, Paint> galaxyShadeCache = new HashMap<>();
    /** Reusable DashPathEffect for fixed dash/gap patterns (moving phases quantised to 2 px). */
    private final HashMap<Long, DashPathEffect> dashCache = new HashMap<>();
    /** Moving comet halo of routeFlow: one paint, shader rebuilt only on colour change. */
    private final Paint cometPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private int cometBase = 0, cometPale = 0;
    /** Battery paint (fixed colours, reused every frame); self marker 用 glowDotPaint（11b）。 */
    private final Paint battPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    /** 17.0.6-Alpha1261230_8 11b：玩家/成员光点光晕（单位圆 shader，按色调缓存，canvas 平移/缩放复用）。 */
    private final Paint glowDotPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private int glowDotTone = 0;
    /** Rect pool for label/icon rect lists (lists are cleared every frame, pool keeps instances). */
    private final ArrayList<RectF> rectPool = new ArrayList<>();
    private RectF obtainRect(float l, float t, float r, float b) {
        while (rectPool.size() <= labelRects.size() + iconRects.size()) rectPool.add(new RectF());
        RectF q = rectPool.get(labelRects.size() + iconRects.size());
        q.set(l, t, r, b);
        return q;
    }

    // ---- quantum-route refresh throttle + destination-resolution cache ------------------------
    private long lastQRefreshAt;
    private String qSig = "\u0000";
    private int lastQMode = -1;
    private String lastQSystem = "\u0000";
    /** Resolved destination per raw telemetry token (value: Place, or "" for a negative result). */
    private final HashMap<String, Object> qDestCache = new HashMap<>();
    /** Remaining-distance baseline per owner (approximate trip total for the progress dot). */
    private final HashMap<String, float[]> qtRem0 = new HashMap<>();
    private final HashMap<String, String> qtRem0Dest = new HashMap<>();
    /** Corridor layout cache (positions only change with the R9 layout key / route rebuild). */
    private ArrayList<Corridor> corridorCache;
    private String corridorKey = "";

    // ---- label slot cache (avoids the 56-slot fan search on unchanged frames) -----------------
    private final HashMap<String, float[]> labelSlotCache = new HashMap<>();
    private String labelCacheKey = "";
    private String labelCacheExtra = "";
    private final ArrayList<String> labelCacheIds = new ArrayList<>();
    private boolean labelReuse = false;


    // ---- search
    private String query = "";
    private boolean searchFocused;
    private ArrayList<StarAtlas.Place> candidates = new ArrayList<>();
    private String candidatesKey = "";
    private float candScroll, candMaxScroll, candRowH = 74f;
    private StarMapInput searchInput;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private boolean watchdogOn;
    private final Runnable searchWatchdog = new Runnable() {
        @Override public void run() {
            if (searchInput == null || !searchInput.isActive()) { watchdogOn = false; return; }
            if (System.currentTimeMillis() - lastDrawAt > 380L) {
                try { searchInput.release(); } catch (Throwable ignored) {}
                searchFocused = false; watchdogOn = false; return;
            }
            mainHandler.postDelayed(this, 200L);
        }
    };

    // ---- panels / scrolling
    private float memberScroll, memberMaxScroll, routeScroll, routeMaxScroll;
    private final RectF searchR = new RectF(), listR = new RectF(), selR = new RectF();
    private final RectF routeR = new RectF(), memberListR = new RectF();
    /** Floating panel bounds (trimmed, content-sized or scrollable — never full-height side bars). */
    private float leftPanelT = FLOAT_TOP, leftPanelB = 600f, rightPanelT = FLOAT_TOP, rightPanelB = 600f;

    // ---- raw touch
    private float downX, downY, lastX, lastY;
    private boolean touching, multi, moved;
    /** Pinch latch: once two fingers were down, the gesture stays locked until every finger lifts. */
    private boolean pinch;
    private int activePointerId = -1;
    // ---- star-bar horizontal swipe (page switch) + follow-finger light effect
    private boolean starSwipeDrag;
    private float starSwipeX, starSwipeDownX;
    private boolean starSwipeAnimActive;
    private long starSwipeAnimAt;
    private float starSwipeAnimFrom, starSwipeAnimTo, starSwipeAnimStart;
    private boolean starSwipeAnimCommit;
    private String owner = "", rowKey = "";
    private float span, pinchOut, swipeDx, swipeDy;
    // ---- R7 double-tap-to-focus bookkeeping (time + screen coords + hit place id/type/mode/system)
    private long lastTapTime;
    private float lastTapX, lastTapY;
    private String lastTapId = "", lastTapType = "";
    private int lastTapMode = -1;
    private String lastTapSystem = "";
    private boolean returnPending;

    // ---- squad follow
    private String waitingEpoch = "", waitingMember = "", waitingRescue = "";
    private String currentRoom = "";

    // ---- live telemetry helpers
    private String qKey = "";
    private float qEtaTotal;

    private static final class Hit {
        final String key; final RectF rect;
        Hit(String key, float l, float t, float r, float b) { this.key = key; rect = new RectF(l, t, r, b); }
        boolean contains(float x, float y) { return x >= rect.left && x <= rect.right && y >= rect.top && y <= rect.bottom; }
    }

    private static final class GalaxyHit {
        final String id; final float x, y, r;
        GalaxyHit(String id, float x, float y, float r) { this.id = id; this.x = x; this.y = y; this.r = r; }
    }

    private static final class RouteInfo {
        boolean computable, crossSystem, samePlace, startNonQt, targetNonQt, jumpFound;
        String reason = "";
        StarAtlas.Place start, target, startAnchor, targetAnchor, gateA, gateB;
        double qtDistanceM = Double.NaN, manualStartM = Double.NaN, manualTargetM = Double.NaN;
        int jumps;
    }

    private static final class Line {
        final String s; final int color; final float size; final boolean bold;
        Line(String s, int color, float size, boolean bold) { this.s = s; this.color = color; this.size = size; this.bold = bold; }
    }

    StarMap(Context ctx, Callback listener) {
        context = ctx;
        cb = listener;
        prefs = ctx.getSharedPreferences("starbox.nav", Context.MODE_PRIVATE);
        searchInput = new StarMapInput(ctx, new StarMapInput.Listener() {
            @Override public void onSearchText(String text) {
                String next = text == null ? "" : text;
                if (!next.equals(query)) {
                    query = next;
                    candidatesKey = "";
                    candScroll = 0f;
                    routeOpen = false;
                }
            }
            @Override public void onSearchEnter() { commitSearch(); }
            @Override public void onSearchFocus(boolean focused) {
                searchFocused = focused;
                if (focused) armWatchdog();
                else { watchdogOn = false; mainHandler.removeCallbacks(searchWatchdog); }
            }
        });
        Thread loader = new Thread(() -> {
            StarAtlas data = null; String why = "";
            try { data = StarAtlas.load(ctx.getAssets().open("locations.json"), System.currentTimeMillis()); }
            catch (java.io.FileNotFoundException missing) { why = "未安装星图资料"; }
            catch (IllegalArgumentException bad) { why = bad.getMessage(); }
            catch (Exception unreadable) { why = "星图资料损坏，请重新安装完整更新"; }
            final StarAtlas result = data; final String issue = why;
            new Handler(Looper.getMainLooper()).post(() -> {
                atlas = result; problem = issue;
                // T15：标记点（含小队标记）功能已移除 —— 清掉历史遗留的本机标记存档，不再恢复任何标记。
                if (result != null) try { prefs.edit().remove("starmap.markers.v2").apply(); } catch (Throwable ignored) {}
            });
        }, "starbox-location-index");
        loader.setDaemon(true);
        loader.start();
    }

    // =====================================================================================
    // navigation / state changes
    // =====================================================================================
    private void startTransition(int from, int to, long dur) {
        if (from < 0 || from == to) { transFrom = -1; transTo = to; transDur = 0; return; }
        transFrom = from; transTo = to; transStart = System.currentTimeMillis(); transDur = dur;
    }

    private boolean mapTransitioning() {
        return transFrom >= 0 && transDur > 0 && System.currentTimeMillis() < transStart + transDur;
    }

    private void enterSystem(String id) {
        if (atlas == null) return;
        StarAtlas.Place root = atlas.places.get(id);
        if (root == null) return;
        clearDoubleTap();
        systemId = id;
        zoomLimitAt = 0L; zoomLimitDir = 0;
        target = null; selectedId = ""; memberId = ""; memberRescue = ""; routeOpen = false;
        routeInfo = null;
        int from = mode;
        mode = MODE_SYSTEM;
        ensureSystemFit();
        resetSystemView();
        startTransition(from, MODE_SYSTEM, TRANS_MS);
    }

    private void returnToGalaxy() {
        if (mode == MODE_GALAXY) return;
        clearDoubleTap();
        int from = mode;
        // Keep systemId alive for the outgoing transition layer; drawMapLayers clears it once the
        // cross-fade has finished. The galaxy overview always returns to its fitted view.
        target = null; selectedId = ""; memberId = ""; memberRescue = "";
        routeOpen = false; routeInfo = null; viewAnim = false;
        detailAnchorId = "";
        resetGalaxyView();
        mode = MODE_GALAXY;
        startTransition(from, MODE_GALAXY, TRANS_MS);
    }

    private void goBack() {
        if (mode == MODE_SYSTEM) returnToGalaxy();
        else cb.home();
    }

    private void resetSystemView() {
        ensureSystemFit();
        zoom = 1f; centerX = fitCx; centerY = fitCy; viewAnim = false;
        detailAnchorId = "";
    }

    private void resetGalaxyView() {
        gZoom = 1f; gCx = Float.NaN; gCy = Float.NaN;
        zoomLimitAt = 0L; zoomLimitDir = 0;
    }

    private void selectPlace(StarAtlas.Place p, boolean locate) {
        if (p == null) return;
        target = p; selectedId = p.id; memberId = ""; memberRescue = ""; routeOpen = false; routeInfo = null;
        if (locate) locatePlace(p);
    }

    /**
     * 2D-only navigation: a system root opens the system chart; every other place selects it and
     * flies the 2D chart to that place's own zoom tier (no 3D focus any more).
     */
    private void goTarget(StarAtlas.Place p) {
        if (p == null || atlas == null) return;
        clearDoubleTap();
        boolean rootStar = "Star".equals(p.type) && p.parent.isEmpty();
        if (rootStar && mode == MODE_GALAXY) { enterSystem(p.system); return; }
        if (mode != MODE_SYSTEM || !p.system.equals(systemId)) {
            int from = mode;
            systemId = p.system;
            mode = MODE_SYSTEM;
            ensureSystemFit();
            resetSystemView();
            startTransition(from, MODE_SYSTEM, TRANS_MS);
        }
        target = p; selectedId = p.id; memberId = ""; memberRescue = ""; routeOpen = false; routeInfo = null;
        if (hasWorld(p)) locatePlace(p);
        else cb.message("该地点暂无平面坐标 · 已选中，仅显示名称资料");
    }

    private void locatePlace(StarAtlas.Place p) {
        if (p == null || atlas == null) return;
        clearDoubleTap();
        if (!hasWorld(p)) { cb.message("该地点暂无平面坐标 · 已选中，仅显示名称资料"); return; }
        if (p.system.isEmpty()) return;
        if (mode != MODE_SYSTEM || !p.system.equals(systemId)) {
            systemId = p.system;
            int from = mode; mode = MODE_SYSTEM;
            ensureSystemFit();
            startTransition(from, MODE_SYSTEM, TRANS_MS);
        }
        ensureSystemFit();
        // Web center2D semantics: never zoom OUT when locating a place — keep the deeper view.
        float tz = Math.max(zoom, targetZoomFor(p));
        // Explicit locate/search only: arm the camera detail anchor before flying so the located
        // planet/moon is the detail subject. Plain map clicks never call this.
        if (tz >= DETAIL_SHOW_ZOOM) armDetailAnchorFor(p);
        else detailAnchorId = "";
        float[] w = worldXY(p);
        animateView(w[0], w[1], tz);
    }

    /**
     * Zoom tier for a place (aligned with the Web goNode): planets open at 5x, moons and
     * facilities (stations, landing zones, outposts, POIs, nav points) at 16x, other markers at 5x.
     */
    private float targetZoomFor(StarAtlas.Place p) {
        if (p == null) return 5f;
        switch (p.type) {
            case "Moon": case "LandingZone": case "Outpost": case "PointOfInterest": case "NavPoint":
            case "Manmade": case "Manmade_VisibleOnInteraction":
                return DETAIL_SHOW_ZOOM;
            default:
                return 5f;
        }
    }

    private static String tierName(float z) {
        if (z < 5f) return TIER_NAMES[0];
        if (z < DETAIL_SHOW_ZOOM) return TIER_NAMES[1];
        return TIER_NAMES[2];
    }

    private void animateView(float x, float y, float z) {
        viewFromX = centerX; viewFromY = centerY; viewFromZ = zoom;
        viewToX = x; viewToY = y; viewToZ = Math.max(SYSTEM_MIN_ZOOM, Math.min(MAX_ZOOM, z));
        viewAnimStart = System.currentTimeMillis(); viewAnimDur = 340L; viewAnim = true;
    }

    private void tickViewAnim() {
        if (!viewAnim) return;
        float p = clamp01((now - viewAnimStart) / (float) viewAnimDur);
        float e = smooth(p);
        zoom = viewFromZ + (viewToZ - viewFromZ) * e;
        centerX = clampCx(viewFromX + (viewToX - viewFromX) * e);
        centerY = clampCy(viewFromY + (viewToY - viewFromY) * e);
        if (p >= 1f) viewAnim = false;
    }

    // =====================================================================================
    // live telemetry / squad update
    // =====================================================================================
    private boolean squadActive() { return squad != null && squad.room != null; }

    private StarAtlas.Place at(SquadState.Member m, long t) {
        if (m == null || atlas == null || !m.livePlace(t)) return null;
        // 17.0.6-Alpha1261231_2 #10：星桥 route 定位（跃迁途中 / 中断点）→ 画在跃迁线上，而不是恒星 / 出发地上
        if (m.mapFixRoute) {
            StarAtlas.Place rp = routePlace(m);
            if (rp != null) return rp;
        }
        // 17.0.6：优先用星桥 mapFix（exact 的 nodeId —— 星桥已按目录解析好，比本地文本匹配准，
        // 修复成员被解析到恒星/错误节点）；mapFix 缺失时回退 locationPath 本地解析。
        if (m.mapFixExact && !m.mapFixNodeId.isEmpty()) {
            StarAtlas.Place fix = atlas.places.get(m.mapFixNodeId);
            if (fix != null && fix.hasXyz) return fix;
        }
        if (m.locationPath.length == 0 && m.location.isEmpty()) return null;
        String pathKey = Arrays.toString(m.locationPath) + m.location;
        if (!pathKey.equals(memberPaths.get(m.id))) {
            memberPaths.put(m.id, pathKey);
            memberPlaces.put(m.id, atlas.resolve(m.locationPath, m.location));
        }
        return memberPlaces.get(m.id);
    }

    /** 星桥 route 定位 → 跃迁线上的合成 Place（坐标变了才重建；目的地节点取不到星系时返回 null 走回退）。 */
    private StarAtlas.Place routePlace(SquadState.Member m) {
        StarAtlas.Place dest = m.mapFixNodeId.isEmpty() ? null : atlas.places.get(m.mapFixNodeId);
        if (dest == null || dest.system == null || dest.system.isEmpty()) return null;
        String key = m.mapFixWx + "|" + m.mapFixWy + "|" + m.mapFixWz;
        if (key.equals(memberRouteKeys.get(m.id))) return memberRoutePlaces.get(m.id);
        StarAtlas.QtPoint p = new StarAtlas.QtPoint();
        p.system = dest.system; p.x = m.mapFixWx; p.y = m.mapFixWy; p.z = m.mapFixWz;
        p.name = m.mapFixDestName.isEmpty() ? dest.zh : m.mapFixDestName; p.valid = true;
        StarAtlas.Place pl = atlas.qtPlace(p);
        if (pl == null) return null;
        memberRouteKeys.put(m.id, key); memberRoutePlaces.put(m.id, pl);
        return pl;
    }

    private static String memberStatus(SquadState.Member m, long t) {
        if (m == null) return "位置未知";
        if (!m.online) return "已离线";
        if (m.stale) return "连接中断";
        if (m.locationAt <= 0 || m.locationAt > t + 5000) return "位置未知";
        long age = Math.max(0, (t - m.locationAt) / 1000);
        if (!m.livePlace(t)) return "位置已过期 · " + age + " 秒前";
        return "在线 · " + age + " 秒前";
    }

    private String memberShipLine(SquadState.Member m) {
        if (m == null) return "";
        if (m.dead) return "状态 · 阵亡";
        if (m.downed) return "状态 · 倒地";
        if (m.ship != null) {
            String s = !m.ship.name.isEmpty() ? m.ship.name : m.ship.className;
            if (m.ship.hasQuantum() && !m.ship.qDest.isEmpty()) {
                // T11: travelling member annotation = ID + remaining ETA (no full route / ship name).
                float rem = tickEta("m:" + m.id, m.ship.qEta, now);
                return "跃迁中 · ETA " + (rem >= 0f ? fmtEta(rem) : "--:--");
            }
            if (!s.isEmpty()) return s;
        }
        return m.locomotion == null ? "" : m.locomotion;
    }

    /**
     * R9 reusable player-position entry for CockpitView (same static tracker as StarMap; callers
     * with chart==null should use {@code StarAtlas.playerStateNow(ctx,f,now,live)} instead).
     */
    StarAtlas.PlayerState playerStateNow(Snapshot f, long t, boolean live) {
        return StarAtlas.trackPlayer(atlas, f, t, live);
    }

    private void update(Snapshot f, long t, boolean isPreview) {
        boolean live = f != null && f.hasFrame && !isPreview && "live".equals(f.bridgeStatus);
        frameLive = live;
        fuelKnown = f != null && f.hasQuantumFuel;
        fuelFrac = fuelKnown ? clamp01(f.quantumFuel) : 0f;
        if (live) {
            // R9: shared player tracker (exact place / quantum-travel interpolation / interruption /
            // inference). "我" marker, 我的位置, star-bar address and auto routes all share this.
            playerState = StarAtlas.trackPlayer(atlas, f, now, true);
            here = playerState == null ? null : playerState.place;
            herePath = playerState == null ? "" : (playerState.state + "|" + (here == null ? "" : here.id));
            lastBridgeStatus = f.bridgeStatus; lastBridgeAt = t;
        } else {
            playerState = new StarAtlas.PlayerState();
            here = null; herePath = "";
        }
        String room = squad == null || squad.room == null ? "" : squad.room.epoch;
        if (!currentRoom.equals(room)) {
            currentRoom = room; memberPlaces.clear(); memberPaths.clear(); memberRouteKeys.clear(); memberRoutePlaces.clear();
            if (!room.isEmpty() && !room.equals(memberEpoch)) { memberId = ""; memberRescue = ""; }
        }
        if (!waitingMember.isEmpty() && squadActive()) {
            String id = waitingMember, res = waitingRescue, ep = waitingEpoch;
            waitingMember = waitingEpoch = waitingRescue = "";
            SquadState.Member m = squad.room.member(id);
            SquadState.Rescue rescue = res.isEmpty() ? null : squad.room.rescue(res);
            if (m != null && (res.isEmpty() || (rescue != null && rescue.live(now)))
                    && (ep.isEmpty() || ep.equals(squad.room.epoch))) {
                selectMemberInternal(m, res);
            }
        }
        if (!memberId.isEmpty()) {
            SquadState.Member m = squadActive() ? squad.room.member(memberId) : null;
            if (m == null || !memberEpoch.equals(squad.room.epoch)) {
                memberId = ""; memberRescue = "";
            } else {
                if (!memberRescue.isEmpty()) {
                    SquadState.Rescue r = squad.room.rescue(memberRescue);
                    if (r == null || !r.live(now)) { memberId = ""; memberRescue = ""; }
                }
                if (!memberId.isEmpty()) {
                    StarAtlas.Place p = at(m, now);
                    if (p != null) { target = p; selectedId = p.id; }
                }
            }
        }
        // T15：不再同步/对账小队标记（标记点与小隊标记功能整体移除）。
    }

    private void selectMemberInternal(SquadState.Member m, String rescueId) {
        if (m == null || !squadActive()) return;
        if (squad.selfId.equals(m.id)) {
            if (here != null) { memberId = ""; memberRescue = ""; goTarget(here); }
            else cb.message("当前位置未知 · 等待遥测定位");
            return;
        }
        StarAtlas.Place p = at(m, now);
        if (p == null) { cb.message("队友位置未知或已过期（仅地点级）"); return; }
        String res = rescueId == null ? "" : rescueId;
        String ep = squad.room.epoch;
        goTarget(p);
        if (target == null || !target.id.equals(p.id)) {
            // a system root opened the 2D system chart: still select the member's place
            target = p; selectedId = p.id; routeOpen = false; routeInfo = null;
            locatePlace(p);
        }
        memberId = m.id; memberEpoch = ep; memberRescue = res;
       
    }

    /** Map tap on a squad member marker: select the member without changing view / zoom. */
    private void selectMemberInPlace(SquadState.Member m) {
        if (m == null || !squadActive()) return;
        boolean self = squad.selfId != null && squad.selfId.equals(m.id);
        StarAtlas.Place p = self ? here : at(m, now);
        if (p == null) {
            if (self) cb.message("当前位置未知 · 等待遥测定位");
            else cb.message("队友位置未知或已过期（仅地点级）");
            return;
        }
        memberId = m.id; memberEpoch = squad.room.epoch; memberRescue = "";
        routeOpen = false; routeInfo = null;
        if (p.hasXyz && p.system.equals(systemId)) { target = p; selectedId = p.id; }
        else { target = null; selectedId = ""; }
    }

    /** Called by CockpitView when a squad member / rescue entry asks the chart to follow a place. */
    void follow(String room, String memberId, String rescueId) {
        waitingEpoch = room == null ? "" : room;
        waitingMember = memberId == null ? "" : memberId;
        waitingRescue = rescueId == null ? "" : rescueId;
    }

    // =====================================================================================
    // search / candidates
    // =====================================================================================
    private void armWatchdog() {
        if (watchdogOn) return;
        watchdogOn = true;
        mainHandler.removeCallbacks(searchWatchdog);
        mainHandler.postDelayed(searchWatchdog, 300L);
    }

    private void showSearch() {
        if (searchInput != null) searchInput.show(query);
        searchFocused = true;
        armWatchdog();
    }

    private void hideSearch() {
        if (searchInput != null) {
            try { searchInput.hide(); } catch (Throwable ignored) {}
        }
        searchFocused = false;
        watchdogOn = false;
        mainHandler.removeCallbacks(searchWatchdog);
    }

    private void commitSearch() {
        if (atlas == null) { cb.message(problem); return; }
        if (StarAtlas.normalize(query).isEmpty()) { cb.message("请输入地点名称、English 或别名"); return; }
        refreshCandidates();
        if (candidates.isEmpty()) { cb.message("未找到匹配地点 · 可尝试中文名、English 或别名"); return; }
        StarAtlas.Place p = candidates.get(0);
        goTarget(p);
        hideSearch();
    }

    private void refreshCandidates() {
        if (atlas == null) { candidates.clear(); candidatesKey = ""; return; }
        String key = query + "|" + systemId + "|" + mode + "|" + atlas.version;
        if (key.equals(candidatesKey)) return;
        candidatesKey = key;
        ArrayList<StarAtlas.Place> out = new ArrayList<>();
        String nq = StarAtlas.normalize(query);
        if (nq.isEmpty()) {
            if (mode == MODE_GALAXY) {
                for (StarAtlas.Place root : atlas.roots) if (root.hasXyz) out.add(root);
            } else {
                for (StarAtlas.Place p : atlas.list) {
                    if (!p.system.equals(systemId)) continue;
                    // Candidate list shows only displayable node types with valid x/y (stations,
                    // celestial bodies, gates); ground sites / unplotted entries are filtered out.
                    if (!showInSystem(p)) continue;
                    out.add(p);
                }
                Collections.sort(out, (a, b) -> {
                    int c = Integer.compare(atlas.typePriority(a), atlas.typePriority(b));
                    if (c != 0) return c;
                    return a.zh.compareToIgnoreCase(b.zh);
                });
            }
        } else {
            // R9: GLOBAL search across every system and every type (LandingZone / Outpost / POI /
            // NavPoint / stations / gates / celestial bodies, incl. aliases and no-space forms).
            HashMap<StarAtlas.Place, Integer> scoreMap = new HashMap<>();
            for (StarAtlas.Place p : atlas.list) {
                if (p.structural || isRemovedGround(p)) continue;
                int score = matchScore(p, nq);
                if (score < 900) { out.add(p); scoreMap.put(p, score); }
            }
            Collections.sort(out, (a, b) -> {
                int sa = scoreMap.get(a), sb = scoreMap.get(b);
                if (sa != sb) return Integer.compare(sa, sb);
                boolean ca = a.system.equals(systemId), cb2 = b.system.equals(systemId);
                if (ca != cb2) return ca ? -1 : 1;
                int c = Integer.compare(atlas.typePriority(a), atlas.typePriority(b));
                if (c != 0) return c;
                return a.zh.compareToIgnoreCase(b.zh);
            });
            if (out.size() > 200) out = new ArrayList<>(out.subList(0, 200));
        }
        candidates = out;
        candScroll = 0f;
    }

    private static int searchScore(StarAtlas.Place p, String nq) {
        int best = 999;
        for (String k : p.keys) {
            if (k.equals(nq)) { best = 0; break; }
            if (k.startsWith(nq) && best > 1) best = 1;
            else if (k.contains(nq) && best > 2) best = 2;
        }
        return best;
    }

    private static int matchScore(StarAtlas.Place p, String nq) {
        int s = searchScore(p, nq);
        if (s >= 900 && !nq.isEmpty()) {
            if (p.pathZh != null && StarAtlas.normalize(p.pathZh).contains(nq)) s = 3;
            else if (p.path != null && StarAtlas.normalize(p.path).contains(nq)) s = 3;
        }
        return s;
    }

    private void activateCandidate(int index) {
        if (index < 0 || index >= candidates.size()) return;
        StarAtlas.Place p = candidates.get(index);
        goTarget(p);
        if (searchFocused) hideSearch();
    }

    // =====================================================================================
    // markers
    // =====================================================================================
    private boolean isPreviewMode() {
        return preview || (frame != null && "demo".equals(frame.bridgeStatus));
    }

    private String selfId() {
        if (squad == null) return "";
        if (squad.selfId != null && !squad.selfId.isEmpty()) return squad.selfId;
        if (squad.room != null && squad.room.selfId != null) return squad.room.selfId;
        return "";
    }

    // =====================================================================================
    // layout
    // =====================================================================================
    private void layout() {
        // 17.0.6 (user): both floating windows are vertically centred; the map itself fills everything
        // below the top band (panels overlay the chart).
        // 17.0.6-Alpha1261231_2 #3：左侧悬浮窗放大 2 倍（宽 ×2、高恢复到与右侧同高），仍在左侧竖直居中。
        // 17.0.6-Alpha1261231_3：用户反馈 2 倍太宽 —— 宽度减半（回到与右侧同宽）；随后追加：高度减少 2/5
        // （原 86% 高 × 0.6），左右悬浮窗尺寸一致、同高同位、竖直居中对称。
        float panelW = clamp(w * .20f, 330f, 376f);
        leftW = panelW; rightW = panelW;
        leftR = M + leftW;
        rightR = w - M;
        rightL = rightR - rightW;
        // T15：右侧悬浮窗默认隐藏，仅在有小队（且有成员数据）时显示成员列表。
        rightVisible = squadActive();
        mapL = 0f; mapR = w; mapT = PANEL_TOP; mapB = h;
        mapW = Math.max(120f, w);
        mapH = Math.max(120f, h - PANEL_TOP);
        hudL = leftR + G;
        hudR = rightVisible ? rightL - G : w - M;

        float panelH = Math.min(mapH - 8f, Math.max(300f, clamp(mapH * .86f, 360f, mapH - 8f) * .6f));
        float panelT = mapT + (mapH - panelH) * .5f;
        // 左右同一份高 / 同一顶边（竖直居中），只差水平位置对称
        rightPanelT = panelT;
        rightPanelB = panelT + panelH;
        leftPanelT = panelT;
        leftPanelB = panelT + panelH;

        // ---- left floating panel (fixed symmetric size; list scrolls inside) ----
        float pad = 14f;
        float btnGap = 10f, btnH = 46f, myH = 42f;
        float listGap = 12f, selH = 118f;
        searchR.set(M + pad, panelT + pad, leftR - pad, panelT + pad + 54f);
        float listTop = searchR.bottom + 34f;
        float bBottom = leftPanelB - pad;
        float myT = bBottom - myH;
        float row2T = myT - btnGap - btnH;
        selR.set(M + pad, row2T - btnGap - selH, leftR - pad, row2T - btnGap);
        // T15：移除选中地点/TARGET 卡片后，候选列表直接延伸到「我的位置」按钮上方。
        listR.set(M + pad, listTop, leftR - pad, Math.max(listTop + 48f, myT - listGap));
        routeR.set(listR);

        // ---- right floating panel: identical width/height/top as the left one ----
        memberListR.set(rightL + 12f, rightPanelT + 90f, rightR - 12f, rightPanelB - 46f);
    }

    /** R10: ground POIs are removed everywhere except the four major cities. */
    private static boolean isMajorCity(StarAtlas.Place p) {
        if (p == null || !"LandingZone".equals(p.type)) return false;
        String k = StarAtlas.normalize((p.id == null ? "" : p.id) + " " + (p.en == null ? "" : p.en) + " "
                + (p.zh == null ? "" : p.zh));
        return k.contains("area18") || k.contains("orison") || k.contains("lorville") || k.contains("newbabbage")
                || k.contains("18区") || k.contains("奥里森") || k.contains("罗威尔") || k.contains("新巴贝奇");
    }
    private static boolean isRemovedGround(StarAtlas.Place p) {
        if (p == null || p.type == null) return false;
        switch (p.type) {
            case "Outpost": case "PointOfInterest": case "NavPoint": return true;
            case "LandingZone": return !isMajorCity(p);
            default: return false;
        }
    }
    /** R10: only celestial bodies, stations/gates and the four golden major cities remain on the map. */
    private static boolean isGroundType(StarAtlas.Place p) {
        return isMajorCity(p);
    }
    private static boolean isBaseMapType(StarAtlas.Place p) {
        if (p == null || p.type == null) return false;
        switch (p.type) {
            case "Star": case "Planet": case "Moon": case "JumpPoint":
            case "Manmade": case "Manmade_VisibleOnInteraction": case "LagrangePoint": return true;
            default: return false;
        }
    }
    /** True when a place has a real in-system world coordinate (xyz); chart x/y is only a fallback. */
    private boolean hasWorld(StarAtlas.Place p) { return p != null && p.hasXyz; }

    /**
     * R9 real-position projection: catalog xyz (heliocentric metres, 2D x/y) with the system's
     * display rotation (Pyro 90° clockwise) applied around the star. No chart x/y, no schematic
     * rings: satellites keep their real direction and relative distance.
     */
    private StarAtlas.Place sysRoot() { return atlas == null ? null : atlas.places.get(systemId); }
    private String sysKey(){ StarAtlas.Place r=sysRoot(); return r==null?"":StarAtlas.normalize(r.id+" "+r.en+" "+r.zh+" "+r.name()); }
    /**
     * T14: Pyro follows the Web/EXE final orientation — 90° CLOCKWISE in chart/screen coordinates:
     * (dx,dy) → (-dy,dx) with x right / y down. Web chart y is −y3 (catalog xyz Y is inverted versus
     * the chart), so in Android's world space (wx = x3, wy = y3, wy grows downward on screen like
     * chart y) the SAME final orientation is the transposed mapping (dx,dy) → (dy,dx) around the
     * star: 盛放星 (Bloom) lands upper-left of the star, Pyro IV / Pyro V below it (slightly left).
     * The mapping is its own inverse (worldOf uses the identical formula). Stanton / Nyx keep
     * mirrorY (= −y3 = raw chart orientation), which is the APK's confirmed-correct layout.
     */
    private boolean rotCW90(){ String k=sysKey(); return k.contains("pyro")||k.contains("派罗"); }
    private boolean mirrorX(){ return false; }
    private boolean mirrorY(){ String k=sysKey(); return k.contains("stanton")||k.contains("斯坦顿")||k.contains("nyx")||k.contains("尼克斯"); }
    private float[] worldXY(StarAtlas.Place p) {
        if (p == null || !p.hasXyz) return new float[]{Float.NaN, Float.NaN};
        float wx = (float) p.x3, wy = (float) p.y3;
        boolean cw=rotCW90(),my=mirrorY();
        if (cw||my) {
            StarAtlas.Place root=sysRoot();
            float ox=(root!=null&&root.hasXyz)?(float)root.x3:0f;
            float oy=(root!=null&&root.hasXyz)?(float)root.y3:0f;
            float dx=wx-ox,dy=wy-oy;
            if(cw){float nx=dy,ny=dx;dx=nx;dy=ny;}
            if(my)dy=-dy;
            wx=ox+dx;wy=oy+dy;
        }
        return new float[]{wx, wy};
    }
    private float worldX(StarAtlas.Place p) { return worldXY(p)[0]; }
    private float worldY(StarAtlas.Place p) { return worldXY(p)[1]; }
    private float[] worldOf(float wx, float wy) {
        if (atlas == null) return new float[]{wx, wy};
        boolean cw=rotCW90(),my=mirrorY();
        if (!cw&&!my) return new float[]{wx, wy};
        StarAtlas.Place root=sysRoot();
        float ox=(root!=null&&root.hasXyz)?(float)root.x3:0f;
        float oy=(root!=null&&root.hasXyz)?(float)root.y3:0f;
        float dx=wx-ox,dy=wy-oy;
        if(my)dy=-dy;
        if(cw){float nx=dy,ny=dx;dx=nx;dy=ny;}
        return new float[]{ox+dx,oy+dy};
    }
    /** World metres (already rotated) → screen dp. */
    private float wxToS(float wx) { return viewCx + (wx - centerX) * fitScale * zoom; }
    private float wyToS(float wy) { return viewCy + (wy - centerY) * fitScale * zoom; }
    private float[] worldToScreen(float wx, float wy) { return new float[]{wxToS(wx), wyToS(wy)}; }
    /** Chart x/y fallback (only for legacy shared markers without a place) → world metres. */
    private float[] worldFromChart(float cx, float cy) {
        if (r9ChartMaxX - r9ChartMinX < 1e-6f || r9MaxWx - r9MinWx <= 0f) return new float[]{0f, 0f};
        return new float[]{r9MinWx + (cx - r9ChartMinX) / (r9ChartMaxX - r9ChartMinX) * (r9MaxWx - r9MinWx),
                r9MinWy + (cy - r9ChartMinY) / (r9ChartMaxY - r9ChartMinY) * (r9MaxWy - r9MinWy)};
    }

    private void ensureSystemFit() {
        if (atlas == null || systemId.isEmpty()) return;
        String key = systemId + "|" + atlas.version + "|" + mapL + "|" + mapT + "|" + mapR + "|" + mapB;
        if (key.equals(fitKey)) return;
        fitKey = key;
        float x0 = Float.POSITIVE_INFINITY, x1 = Float.NEGATIVE_INFINITY;
        float y0 = Float.POSITIVE_INFINITY, y1 = Float.NEGATIVE_INFINITY;
        float cx0 = Float.POSITIVE_INFINITY, cx1 = Float.NEGATIVE_INFINITY;
        float cy0 = Float.POSITIVE_INFINITY, cy1 = Float.NEGATIVE_INFINITY;
        int n = 0;
        for (StarAtlas.Place p : atlas.list) {
            if (!p.system.equals(systemId)) continue;
            if (p.hasXyz) {
                cx0 = Math.min(cx0, p.x); cx1 = Math.max(cx1, p.x);
                cy0 = Math.min(cy0, p.y); cy1 = Math.max(cy1, p.y);
            }
            if (!p.hasXyz || !isBaseMapType(p)) continue;
            float[] d = worldXY(p);
            x0 = Math.min(x0, d[0]); x1 = Math.max(x1, d[0]);
            y0 = Math.min(y0, d[1]); y1 = Math.max(y1, d[1]);
            n++;
        }
        if (n == 0) { x0 = -5e10f; x1 = 5e10f; y0 = -5e10f; y1 = 5e10f; }
        if (!Float.isFinite(x0)) { x0 = -5e10f; x1 = 5e10f; y0 = -5e10f; y1 = 5e10f; }
        if (!Float.isFinite(cx0)) { cx0 = 0f; cx1 = 1f; cy0 = 0f; cy1 = 1f; }
        if (x1 - x0 < 1e8f) { float c = (x0 + x1) * .5f; x0 = c - 5e7f; x1 = c + 5e7f; }
        if (y1 - y0 < 1e8f) { float c = (y0 + y1) * .5f; y0 = c - 5e7f; y1 = c + 5e7f; }
        r9MinWx = x0; r9MaxWx = x1; r9MinWy = y0; r9MaxWy = y1;
        r9ChartMinX = cx0; r9ChartMaxX = cx1; r9ChartMinY = cy0; r9ChartMaxY = cy1;
        sysMinX = x0; sysMaxX = x1; sysMinY = y0; sysMaxY = y1;
        fitCx = (x0 + x1) * .5f; fitCy = (y0 + y1) * .5f;
        float padX = Math.max(58f, mapW * .075f);
        float padTop = 60f, padBottom = 54f;
        float availW = Math.max(40f, mapW - padX * 2f);
        float availH = Math.max(40f, mapH - padTop - padBottom);
        // fit covers every drawn node (incl. edge stations); 1.16 gives breathing room at 1×.
        fitScale = Math.min(availW / (x1 - x0), availH / (y1 - y0)) * 1.16f;
        viewCx = (mapL + mapR) * .5f;
        viewCy = mapT + padTop + availH * .5f;
        r9WorldFitDone = true;
    }

    private static float clamp(float v, float lo, float hi) { return Math.max(lo, Math.min(hi, v)); }
    private static float clamp01(float v) { return clamp(v, 0f, 1f); }
    private static float smooth(float t) { t = clamp01(t); return t * t * (3f - 2f * t); }
    private static float outCubic(float t) { t = clamp01(t); float u = 1f - t; return 1f - u * u * u; }

    private float clampCx(float cx) {
        if (fitScale <= 0f || zoom <= 0f) return cx;
        float mx = (r9MaxWx - r9MinWx) * .35f + 1e7f;
        return clamp(cx, r9MinWx - mx, r9MaxWx + mx);
    }

    private float clampCy(float cy) {
        if (fitScale <= 0f || zoom <= 0f) return cy;
        float my = (r9MaxWy - r9MinWy) * .35f + 1e7f;
        return clamp(cy, r9MinWy - my, r9MaxWy + my);
    }

    private void zoomLimit(float x, float y, int dir) {
        if (zoomLimitDir == dir && now - zoomLimitAt < 180L) return;
        zoomLimitAt = now; zoomLimitX = x; zoomLimitY = y; zoomLimitDir = dir;
    }

    /**
     * System 2D pinch. Zooms around the pinch focus, clamps at the station / moon tier (WITHOUT
     * changing scale, only a boundary ripple), and once the pinch shrinks below the in-system
     * lower limit it cross-fades back to the galaxy overview.
     */
    private void magnifySystem(float x, float y, float ratio) {
        if (mode != MODE_SYSTEM || fitScale <= 0f) return;
        float old = zoom;
        float target = old * ratio;
        if (ratio > 1f && target > MAX_ZOOM) {
            target = MAX_ZOOM;
            zoomLimit(x, y, +1);
            if (old >= MAX_ZOOM - .001f) { zoom = MAX_ZOOM; viewAnim = false; return; }
        } else if (ratio < 1f && target < SYSTEM_MIN_ZOOM - .0005f) {
            // R9 (user): first shrink all the way to 0.35×fit (the whole system incl. outermost
            // places stays visible); only a FURTHER zoom-out from that minimum continues into the
            // three-system galaxy overview (smooth TRANS_MS cross-fade). Never rebound at 0.80.
            boolean atMin = old <= SYSTEM_MIN_ZOOM + .002f;
            if (atMin) {
                float wx = centerX + (x - viewCx) / (fitScale * old);
                float wy = centerY + (y - viewCy) / (fitScale * old);
                zoom = SYSTEM_MIN_ZOOM;
                centerX = clampCx(wx - (x - viewCx) / (fitScale * zoom));
                centerY = clampCy(wy - (y - viewCy) / (fitScale * zoom));
                viewAnim = false;
                returnToGalaxy();
                return;
            }
            target = SYSTEM_MIN_ZOOM;
        }
        // Layer-by-layer release: shrinking below 2.0x drops the focused place (Web FOCUS_RETURN_REL)
        if (ratio < 1f && target < FOCUS_RETURN_ZOOM && this.target != null) {
            this.target = null; selectedId = ""; routeOpen = false; routeInfo = null;
        }
        target = clamp(target, SYSTEM_MIN_ZOOM, MAX_ZOOM);
        if (Math.abs(target - old) < .00001f) return;
        float wx = centerX + (x - viewCx) / (fitScale * old);
        float wy = centerY + (y - viewCy) / (fitScale * old);
        zoom = target;
        centerX = clampCx(wx - (x - viewCx) / (fitScale * zoom));
        centerY = clampCy(wy - (y - viewCy) / (fitScale * zoom));
        viewAnim = false;
    }

    // ---- galaxy overview transform --------------------------------------------------------------
    private void galaxyMetrics() {
        if (atlas == null) return;
        float minX = Float.POSITIVE_INFINITY, maxX = Float.NEGATIVE_INFINITY;
        float minY = Float.POSITIVE_INFINITY, maxY = Float.NEGATIVE_INFINITY;
        for (StarAtlas.Place p : atlas.roots) {
            if (!p.hasGalaxy) continue;
            minX = Math.min(minX, p.gx); maxX = Math.max(maxX, p.gx);
            minY = Math.min(minY, p.gy); maxY = Math.max(maxY, p.gy);
        }
        if (!Float.isFinite(minX)) { minX = 0f; maxX = 1f; minY = 0f; maxY = 1f; }
        if (maxX - minX < .001f) { minX -= .5f; maxX += .5f; }
        if (maxY - minY < .001f) { minY -= .5f; maxY += .5f; }
        // Extra bottom padding keeps the lowest system label above the map footer line.
        float padX = Math.max(100f, mapW * .12f), padTop = 86f, padBottom = 162f;
        float availW = Math.max(60f, mapW - padX * 2f), availH = Math.max(60f, mapH - padTop - padBottom);
        gMinX = minX; gMaxX = maxX; gMinY = minY; gMaxY = maxY;
        gMidX = (minX + maxX) * .5f; gMidY = (minY + maxY) * .5f;
        gBaseX = (mapL + mapR) * .5f; gBaseY = mapT + padTop + availH * .5f;
        gBaseScale = Math.min(availW / (maxX - minX), availH / (maxY - minY));
        if (!Float.isFinite(gCx)) gCx = gMidX;
        if (!Float.isFinite(gCy)) gCy = gMidY;
    }

    private float[] galaxyProject(float gx, float gy) {
        float s = gBaseScale * gZoom;
        return new float[]{gBaseX + (gx - gCx) * s, gBaseY - (gy - gCy) * s};
    }

    private float[] galaxyWorldAt(float x, float y) {
        float s = gBaseScale * gZoom;
        return new float[]{gCx + (x - gBaseX) / s, gCy - (y - gBaseY) / s};
    }

    private void clampGalaxy() {
        gZoom = clamp(gZoom, GALAXY_MIN_ZOOM, GALAXY_MAX_ZOOM);
        float mx = (gMaxX - gMinX) * .5f + .01f, my = (gMaxY - gMinY) * .5f + .01f;
        gCx = clamp(gCx, gMinX - mx, gMaxX + mx);
        gCy = clamp(gCy, gMinY - my, gMaxY + my);
    }

    private void galaxyPan(float dx, float dy) {
        float s = gBaseScale * gZoom;
        if (s <= 0f) return;
        gCx -= dx / s; gCy += dy / s;
        clampGalaxy();
    }

    private String galaxyNearestSystem(float x, float y) {
        if (atlas == null) return "";
        String best = ""; float bestD = Float.MAX_VALUE;
        for (StarAtlas.Place root : atlas.roots) {
            if (!root.hasGalaxy) continue;
            float[] q = galaxyProject(root.gx, root.gy);
            float d = (float) Math.hypot(q[0] - x, q[1] - y);
            if (d < bestD) { bestD = d; best = root.id; }
        }
        return best;
    }

    private void galaxyZoomAt(float x, float y, float ratio) {
        if (mode != MODE_GALAXY) return;
        galaxyMetrics();
        float target = gZoom * ratio;
        // Zooming in far enough enters the system under the fingers (or the nearest one).
        if (ratio > 1f && target >= GALAXY_ENTER_ZOOM) {
            String sys = galaxyNearestSystem(x, y);
            if (!sys.isEmpty()) { zoomLimitAt = 0L; zoomLimitDir = 0; enterSystem(sys); return; }
        }
        if (ratio > 1f && target > GALAXY_MAX_ZOOM) {
            target = GALAXY_MAX_ZOOM;
            zoomLimit(x, y, +1);
            if (gZoom >= GALAXY_MAX_ZOOM - .001f) return;
        } else if (ratio < 1f && target < GALAXY_MIN_ZOOM) {
            target = GALAXY_MIN_ZOOM;
            zoomLimit(x, y, -1);
            if (gZoom <= GALAXY_MIN_ZOOM + .001f) return;
        }
        if (Math.abs(target - gZoom) < .00001f) return;
        float[] before = galaxyWorldAt(x, y);
        gZoom = clamp(target, GALAXY_MIN_ZOOM, GALAXY_MAX_ZOOM);
        float[] after = galaxyWorldAt(x, y);
        gCx += before[0] - after[0];
        gCy += before[1] - after[1];
        clampGalaxy();
    }

    /** Types that are allowed to appear as normal map nodes (the smallest is a space station). */
    private static boolean displayType(StarAtlas.Place p) {
        if (p == null) return false;
        switch (p.type) {
            case "Star": case "Planet": case "Moon": case "JumpPoint":
            case "Manmade": case "Manmade_VisibleOnInteraction": case "LagrangePoint":
                return true;
            default:
                return false;
        }
    }

    private static boolean stationType(StarAtlas.Place p) {
        return p != null && ("Manmade".equals(p.type) || "Manmade_VisibleOnInteraction".equals(p.type));
    }

    /**
     * R8 label font ladder — shared by normal labels, the selected label and the current-place label
     * so selection NEVER changes a font size. Overview = below 16× (compact); detail = ≥16×.
     */
    private static float labelSizeFor(StarAtlas.Place p, boolean compact) {
        String t = p == null || p.type == null ? "" : p.type;
        switch (t) {
            case "Star": return compact ? 15.5f : 17f;
            case "Planet": return compact ? 13.5f : 14.5f;
            case "Moon": return compact ? 10f : 11.5f;
            case "JumpPoint": return compact ? 10f : 11f;
            case "Manmade": return compact ? 10f : 11f;
            case "Manmade_VisibleOnInteraction": return compact ? 9.6f : 10.8f;
            case "LagrangePoint": return compact ? 10f : 10.8f;
            case "LandingZone": return compact ? 10f : 12f;
            case "Outpost": return compact ? 9.4f : 10.5f;
            case "PointOfInterest": return compact ? 9.4f : 10.5f;
            case "NavPoint": return compact ? 9.4f : 10.5f;
            default: return compact ? 9.8f : 10.8f;
        }
    }

    /**
     * R9 (aligned with web-starmap): below ≈3.5×fit only small Comm Array names are hidden.
     * Every identifier/badge stays visible at all zooms; labels of L1–L5 / Lagrange / stations /
     * planets / moons keep participating in strict no-overlap placement (omitted only if no slot).
     */
    private static boolean smallPlaceLabel(StarAtlas.Place p, float zoom) {
        if (p == null || zoom >= SMALL_LABEL_MIN_ZOOM || !"Manmade".equals(p.type)) return false;
        String s = ((p.zh == null ? "" : p.zh) + " " + (p.en == null ? "" : p.en)).toLowerCase(Locale.ROOT);
        return s.contains("comm array") || s.contains("通讯") || s.contains("通信") || s.contains("comm relay");
    }

    /**
     * Body radius in screen dp for the current zoom (rel = zoom / fit, fit = 1). 17.0.6 max-detail
     * revision: at the 220x station/moon tier the focused planet or moon fills a large part of the
     * viewport (no longer a tiny dot). Formulas mirror the Web bodyRadius revisions:
     * Star base*.048*rel^.40 (cap .22), Planet base*.016*rel^.50 (cap .30),
     * Moon base*.008*rel^.62 (cap .26), facilities base*.0075*rel^.32 (cap .028).
     */
    private float bodyBase() { return Math.max(200f, Math.min(mapW, mapH)); }

    /** Zoom-ladder radius for a body type (used for the focused subject, stars and facilities). */
    private float ladderRadiusPx(StarAtlas.Place p, float rel) {
        float base = bodyBase();
        float r = Math.max(.2f, rel);
        String type = p == null ? "" : p.type;
        switch (type) {
            case "Star": return clamp(base * .048f * (float) Math.pow(r, .40), 10f, base * .22f);
            case "Planet": return clamp(base * .016f * (float) Math.pow(r, .50), 7f, base * .30f);
            case "Moon": return clamp(base * .008f * (float) Math.pow(r, .62), 3.5f, base * .26f);
            case "Manmade": case "Manmade_VisibleOnInteraction": case "LandingZone":
                return clamp(base * .0075f * (float) Math.pow(r, .32), 4f, base * .028f);
            case "JumpPoint": return clamp(base * .007f * (float) Math.pow(r, .32), 4f, base * .040f);
            case "LagrangePoint": return clamp(base * .0065f * (float) Math.pow(r, .32), 3.4f, base * .040f);
            default: return clamp(base * .004f * (float) Math.pow(r, .26), 2.2f, base * .014f);
        }
    }

    /**
     * 17.0.6 real-radius model. The focused celestial (target's planet/moon, else the planet or
     * moon nearest the view centre at the detail tier) maps its catalog radius to the zoom ladder;
     * every other planet/moon keeps the true catalogue radius ratio to it (with a small visibility
     * floor and the type's viewport cap). Overview uses the largest planet in the system as the
     * anchor so a gas giant reads clearly larger than a rocky world while moons stay small.
     */
    private void updateBodyScale() {
        bodyPxPerMeter = 0f; bodySubjectId = ""; bodySubjectParent = ""; bodySubjectType = "";
        if (atlas == null || systemId.isEmpty()) return;
        if (zoom < DETAIL_SHOW_ZOOM) { detailAnchorId = ""; return; }
        StarAtlas.Place subject = null;
        if (!detailAnchorId.isEmpty()) {
            StarAtlas.Place a = atlas.places.get(detailAnchorId);
            if (a != null && a.hasXyz && a.system.equals(systemId) && a.radius > 0
                    && ("Planet".equals(a.type) || "Moon".equals(a.type))) subject = a;
        }
        if (subject == null) {
            subject = celestialNearCenter();
            detailAnchorId = subject == null ? "" : subject.id;
        }
        if (subject != null) {
            bodySubjectId = subject.id;
            bodySubjectParent = subject.parent == null ? "" : subject.parent;
            bodySubjectType = subject.type;
        }
    }

    /** Nearest planet/moon (real world metres) to the current camera centre. */
    private StarAtlas.Place celestialNearCenter() {
        return celestialNear(centerX, centerY);
    }

    private StarAtlas.Place celestialNear(float cx, float cy) {
        if (atlas == null) return null;
        StarAtlas.Place best = null; float bestD = Float.MAX_VALUE;
        for (StarAtlas.Place p : atlas.list) {
            if (!p.system.equals(systemId) || !p.hasXyz) continue;
            if (!("Planet".equals(p.type) || "Moon".equals(p.type)) || p.radius <= 0) continue;
            float[] w = worldXY(p);
            float d = (float) Math.hypot(w[0] - cx, w[1] - cy);
            if ("Planet".equals(p.type)) d *= .88f;
            if (d < bestD) { bestD = d; best = p; }
        }
        return best;
    }

    /** Set the camera detail anchor for an explicit locate/search action (never for map clicks). */
    private void armDetailAnchorFor(StarAtlas.Place p) {
        detailAnchorId = "";
        if (atlas == null || p == null) return;
        StarAtlas.Place c = atlas.isCelestial(p) ? p : atlas.celestialAncestor(p);
        if (c != null && c.hasXyz && ("Planet".equals(c.type) || "Moon".equals(c.type)) && c.radius > 0) {
            detailAnchorId = c.id;
        } else if (p.hasXyz) {
            float[] w = worldXY(p);
            StarAtlas.Place near = celestialNear(w[0], w[1]);
            if (near != null) detailAnchorId = near.id;
        }
    }

    private StarAtlas.Place refPlanet = null;
    private StarAtlas.Place refPlanet() {
        if (refPlanet == null || !"Planet".equals(refPlanet.type)) {
            for (StarAtlas.Place p : atlas.list) if ("Planet".equals(p.type)) { refPlanet = p; break; }
        }
        return refPlanet;
    }

    /**
     * Overview (rel < 16×) radius: readable planets/moons with compressed differences — a gas
     * giant is only ~1.5–1.9× a terrestrial world and a moon ~0.35–0.55× (reference = the Planet
     * ladder radius at this zoom). The real-radius relationship returns at the detail tier.
     */
    // =====================================================================================
    // R9 unified body sizes (shared with web-starmap): every moon has the same radius, every
    // planet (gas giants included) is exactly 2× that, every star exactly 4× that (2× planet) —
    // all stars identical, all planets identical, all moons identical. Focus / selection /
    // double-tap / details NEVER change a radius (there is no subject/context size path any more).
    // rel = zoom / fit (1.0 at system fit, 220 at max detail, 0.35 at min).
    // =====================================================================================
    private float r9MoonR(float rel) {
        float base = bodyBase();
        float m = base * R9_MOON_K * (float) Math.pow(Math.max(.2f, rel), R9_MOON_EXP);
        return clamp(m, R9_MOON_MIN, base * R9_MOON_CAP);
    }

    private float r9BodyRadius(StarAtlas.Place p, float rel) {
        float m = r9MoonR(rel);
        if (p == null) return m;
        if ("Moon".equals(p.type)) return m;
        if ("Planet".equals(p.type)) return Math.min(2f * m, bodyBase() * R9_PLANET_CAP);
        if ("Star".equals(p.type)) return Math.min(4f * m, bodyBase() * R9_STAR_CAP);
        return symbolRadiusPx(p);
    }

    /** Uniform R9 radius for every place (celestial bodies use the ladder; facilities use badges). */
    private float bodyRadiusPx(StarAtlas.Place p, float rel) {
        if (p == null) return 4f;
        if ("Star".equals(p.type) || "Planet".equals(p.type) || "Moon".equals(p.type)) return r9BodyRadius(p, rel);
        return symbolRadiusPx(p);
    }

    private float bodyRadiusPx(StarAtlas.Place p) { return bodyRadiusPx(p, zoom); }

    /** Nearest planet/moon ancestor of a ground site (Outpost/POI/NavPoint/LandingZone). */
    private StarAtlas.Place groundAnchor(StarAtlas.Place p) {
        if (p == null || atlas == null) return null;
        StarAtlas.Place a = atlas.parentOf(p);
        int guard = 0;
        while (a != null && guard++ < 24) {
            if ("Planet".equals(a.type) || "Moon".equals(a.type)) return a;
            a = atlas.parentOf(a);
        }
        return null;
    }

    private boolean ancOrSelf(StarAtlas.Place a, StarAtlas.Place b) {
        if (a == null || b == null) return false;
        StarAtlas.Place cur = b;
        for (int i = 0; i < 24 && cur != null; i++) {
            if (cur.id.equals(a.id)) return true;
            cur = atlas.parentOf(cur);
        }
        return false;
    }
    private StarAtlas.Place detailSubject() {
        if (!detailAnchorId.isEmpty() && atlas != null) {
            StarAtlas.Place a = atlas.places.get(detailAnchorId);
            if (a != null && a.hasXyz && a.system.equals(systemId)) return a;
        }
        return celestialNearCenter();
    }

    /**
     * R9 ground-site visibility: never at the system overview. Shown only when its parent planet/
     * moon (or an ancestor of it) is focused/selected at planet tier or deeper, or when the
     * planet-detail subject is that ancestor, or when the ground site itself is selected/current.
     * (LandingZone / Outpost / PointOfInterest / NavPoint all included; searchable everywhere.)
     */
    private boolean groundVisible(StarAtlas.Place p) {
        // R10: only the four major cities remain as ground markers, shown at every zoom.
        if (!isMajorCity(p) || !p.hasXyz || !p.system.equals(systemId)) return false;
        return true;
    }

    /** R9: what is drawn in the current system view (identifiers always visible; names may drop). */
    private boolean showInSystem(StarAtlas.Place p) {
        if (p == null || !p.hasXyz || !p.system.equals(systemId) || atlas == null) return false;
        if (isBaseMapType(p)||isMajorCity(p)) return true;
        if (isGroundType(p)) return groundVisible(p);
        return false;
    }

    /** Final R9 screen position cache: real positions + necessary radial magnification/collision. */
    private float[] pos(StarAtlas.Place p) {
        if (p == null) return new float[]{0f, 0f};
        if (atlas == null || systemId.isEmpty() || mode != MODE_SYSTEM || !p.hasXyz) {
            float[] w = worldXY(p);
            if (Float.isNaN(w[0])) { float[] c = worldFromChart(p.x, p.y); w = c; }
            return new float[]{wxToS(w[0]), wyToS(w[1])};
        }
        ensureR9Layout();
        float[] q = r9Pos.get(p.id);
        if (q != null) return q;
        float[] w = worldXY(p);
        return new float[]{wxToS(w[0]), wyToS(w[1])};
    }

    private static float hashAngle(String id) {
        int h = id == null ? 0 : id.hashCode();
        h ^= (h >>> 16); h *= 0x7feb352d; h ^= (h >>> 15);
        return ((h & 0x7fffffff) % 360) * (float) Math.PI / 180f;
    }

    /**
     * Push a marker radially along the fixed true direction (ux,uy) until it is clear of every
     * occupied disc. Used for satellites/stations/ground sites: direction is NEVER changed — only
     * the radial distance grows (R9: no equal-angle ring, no tangential re-ordering).
     */
    private float[] radialPush(float x, float y, float r, float ux, float uy, ArrayList<float[]> occ) {
        for (int iter = 0; iter < 64; iter++) {
            boolean hit = false;
            for (float[] o : occ) {
                float R = o[2] + r + .8f;
                float vx = x - o[0], vy = y - o[1];
                if (vx * vx + vy * vy >= R * R) continue;
                float b = vx * ux + vy * uy;
                float c = vx * vx + vy * vy - R * R;
                float disc = b * b - c;
                float t = disc > 0f ? (-b + (float) Math.sqrt(disc)) : 1f;
                if (t < .5f) t = .5f;
                x += ux * t; y += uy * t;
                hit = true; break;
            }
            if (!hit) break;
        }
        return new float[]{x, y};
    }

    /** R9 layout: real xyz projection + same-parent radial magnification + radial-only collision. */
    private void ensureR9Layout() {
        if (atlas == null || systemId.isEmpty()) { r9Pos.clear(); r9PosKey = ""; return; }
        ensureSystemFit();
        updateBodyScale();
        // 17.0.6-perf: the full relayout (radialPush etc.) only runs when the layout KEY changes.
        // zoom is bucketed logarithmically (~1.5% steps) and the camera centre is quantised to
        // ~6 px in screen space, so pinch/pan frames reuse the last layout instead of re-running
        // the whole placement solver every frame. Positions themselves are computed from the LIVE
        // zoom/centre whenever a bucket is crossed (no drift accumulation).
        float pxStep = 6f / Math.max(1e-4f, fitScale * zoom);
        float cxq = Math.round(centerX / pxStep) * pxStep;
        float cyq = Math.round(centerY / pxStep) * pxStep;
        double zl = Math.log(Math.max(1e-4f, zoom));
        float zq = (float) Math.exp(Math.round(zl / 0.015) * 0.015);
        String key = systemId + "|" + atlas.version + "|" + zq + "|" + cxq + "|" + cyq + "|" + fitScale
                + "|" + mapW + "|" + mapH + "|" + mapL + "|" + mapT + "|" + mapR + "|" + mapB
                + "|" + detailAnchorId + "|t:" + (target == null ? "" : target.id) + "|h:" + (here == null ? "" : here.id);
        if (key.equals(r9PosKey)) return;
        r9PosKey = key; r9Pos.clear();
        float base = bodyBase();
        float gap = Math.max(8f, base * .012f);
        float moonR = r9MoonR(zoom);
        ArrayList<StarAtlas.Place> stars = new ArrayList<>(), topPlanets = new ArrayList<>();
        ArrayList<StarAtlas.Place> childBodies = new ArrayList<>(), facilities = new ArrayList<>(), grounds = new ArrayList<>();
        for (StarAtlas.Place p : atlas.list) {
            if (!p.system.equals(systemId) || !p.hasXyz) continue;
            if ("Star".equals(p.type)) stars.add(p);
            else if ("Planet".equals(p.type)) {
                StarAtlas.Place par = atlas.parentOf(p);
                if (par != null && "Planet".equals(par.type)) childBodies.add(p); else topPlanets.add(p);
            } else if ("Moon".equals(p.type)) childBodies.add(p);
            else if (isBaseMapType(p)) facilities.add(p);
            else if (isGroundType(p) && groundVisible(p)) grounds.add(p);
        }
        Comparator<StarAtlas.Place> byId = (x, y) -> x.id.compareTo(y.id);
        Collections.sort(stars, byId); Collections.sort(topPlanets, byId); Collections.sort(childBodies, byId);
        Collections.sort(facilities, (x, y) -> {
            int c = Integer.compare(atlas.typePriority(x), atlas.typePriority(y));
            return c != 0 ? c : x.id.compareTo(y.id);
        });
        Collections.sort(grounds, (x, y) -> {
            int c = Integer.compare(atlas.typePriority(x), atlas.typePriority(y));
            return c != 0 ? c : x.id.compareTo(y.id);
        });
        ArrayList<float[]> occ = new ArrayList<>();
        // 1) stars fixed at their real world positions (system centre)
        for (StarAtlas.Place p : stars) {
            float[] w = worldXY(p); float x = wxToS(w[0]), y = wyToS(w[1]);
            r9Pos.put(p.id, new float[]{x, y});
            occ.add(new float[]{x, y, drawRadiusPx(p) + 2.5f});
        }
        // 2) top-level planets at their real orbits; only radial push from the star if overlapping
        for (StarAtlas.Place p : topPlanets) {
            float[] w = worldXY(p); float x = wxToS(w[0]), y = wyToS(w[1]);
            float r = drawRadiusPx(p) + 2.5f;
            float len = (float) Math.hypot(w[0], w[1]);
            float ux = len > 1f ? w[0] / len : (float) Math.cos(hashAngle(p.id));
            float uy = len > 1f ? w[1] / len : (float) Math.sin(hashAngle(p.id));
            float[] q = radialPush(x, y, r, ux, uy, occ);
            r9Pos.put(p.id, q); occ.add(new float[]{q[0], q[1], r});
        }
        // 3) bodies whose parent is a planet/moon: real direction + one uniform radial magnification
        //    per parent (all moons/child planets of that parent keep relative distance order & bearing),
        //    then radial-only push along the same true bearing if still colliding.
        ArrayList<StarAtlas.Place> pending = new ArrayList<>(childBodies);
        for (int pass = 0; pass < 6 && !pending.isEmpty(); pass++) {
            HashMap<String, ArrayList<StarAtlas.Place>> groups = new HashMap<>();
            ArrayList<StarAtlas.Place> next = new ArrayList<>();
            for (StarAtlas.Place p : pending) {
                StarAtlas.Place par = atlas.parentOf(p);
                if (par != null && r9Pos.containsKey(par.id)) {
                    ArrayList<StarAtlas.Place> g = groups.get(par.id);
                    if (g == null) { g = new ArrayList<>(); groups.put(par.id, g); }
                    g.add(p);
                } else next.add(p);
            }
            for (Map.Entry<String, ArrayList<StarAtlas.Place>> en : groups.entrySet()) {
                StarAtlas.Place par = atlas.places.get(en.getKey());
                ArrayList<StarAtlas.Place> kids = en.getValue();
                float[] pw = worldXY(par); float[] pq = r9Pos.get(par.id);
                float parR = bodyRadiusPx(par);
                float maxRaw = 0f, maxKidR = 0f;
                HashMap<String, float[]> raw = new HashMap<>();
                for (StarAtlas.Place k : kids) {
                    float[] kw = worldXY(k);
                    float rx = (kw[0] - pw[0]) * fitScale * zoom, ry = (kw[1] - pw[1]) * fitScale * zoom;
                    raw.put(k.id, new float[]{rx, ry});
                    maxRaw = Math.max(maxRaw, (float) Math.hypot(rx, ry));
                    maxKidR = Math.max(maxKidR, bodyRadiusPx(k));
                }
                float needOut = parR + maxKidR + gap;
                float mag = maxRaw > .01f ? Math.max(1f, needOut / maxRaw) : 1f;
                for (StarAtlas.Place k : kids) {
                    float[] rv = raw.get(k.id);
                    float rx = rv[0], ry = rv[1];
                    float rd = (float) Math.hypot(rx, ry);
                    float ang, ux, uy;
                    if (rd > .01f) { ux = rx / rd; uy = ry / rd; ang = (float) Math.atan2(uy, ux); }
                    else { ang = hashAngle(k.id); ux = (float) Math.cos(ang); uy = (float) Math.sin(ang); rd = 0f; }
                    float rk = bodyRadiusPx(k);
                    float minD = parR + rk + gap;
                    float dist = Math.max(minD, rd * mag);
                    float x = pq[0] + (float) Math.cos(ang) * dist, y = pq[1] + (float) Math.sin(ang) * dist;
                    float[] q = radialPush(x, y, rk + 1.8f, ux, uy, occ);
                    r9Pos.put(k.id, q); occ.add(new float[]{q[0], q[1], rk + 1.8f});
                }
            }
            pending = next;
        }
        // 4) stations / gates / Lagrange points: real positions; if overlapping a body or another
        //    badge, slide radially along the anchor→self true direction (e.g. Delta past Nyx I).
        for (StarAtlas.Place p : facilities) {
            float[] w = worldXY(p); float x = wxToS(w[0]), y = wyToS(w[1]);
            float r = drawRadiusPx(p) + 1.2f;
            StarAtlas.Place anc = atlas.celestialAncestor(p);
            if (anc == null || anc == p) anc = atlas.places.get(systemId);
            float ax = 0f, ay = 0f;
            if (anc != null && anc.hasXyz) { float[] aw = worldXY(anc); ax = aw[0]; ay = aw[1]; }
            float dx = w[0] - ax, dy = w[1] - ay;
            float len = (float) Math.hypot(dx, dy);
            float ux, uy;
            if (len > 1f) { ux = dx / len; uy = dy / len; }
            else { float ha = hashAngle(p.id); ux = (float) Math.cos(ha); uy = (float) Math.sin(ha); }
            float[] q = radialPush(x, y, r, ux, uy, occ);
            r9Pos.put(p.id, q); occ.add(new float[]{q[0], q[1], r});
        }
        // 5) ground sites (only when their planet is focused / detail layer): real bearing around
        //    their parent planet/moon, radial layers as needed; never move the parent or moons.
        for (StarAtlas.Place g : grounds) {
            StarAtlas.Place anc = groundAnchor(g);
            if (anc == null || !r9Pos.containsKey(anc.id)) continue;
            float[] aw = worldXY(anc), gw = worldXY(g);
            float[] aq = r9Pos.get(anc.id);
            float ar = drawRadiusPx(anc);
            float rg = drawRadiusPx(g) + 1.2f;
            float dx = gw[0] - aw[0], dy = gw[1] - aw[1];
            float len = (float) Math.hypot(dx, dy);
            float ang, ux, uy;
            if (len > 1f) { ux = dx / len; uy = dy / len; ang = (float) Math.atan2(uy, ux); }
            else { ang = hashAngle(g.id); ux = (float) Math.cos(ang); uy = (float) Math.sin(ang); }
            float ringGap = Math.max(R9_GROUND_RING_GAP, base * .006f);
            float dist = ar + rg + ringGap;
            float x = aq[0] + (float) Math.cos(ang) * dist, y = aq[1] + (float) Math.sin(ang) * dist;
            for (int iter = 0; iter < 80; iter++) {
                boolean hit = false;
                for (float[] o : occ) {
                    float R = o[2] + rg + .8f;
                    if ((x - o[0]) * (x - o[0]) + (y - o[1]) * (y - o[1]) < R * R) { hit = true; break; }
                }
                if (!hit) break;
                dist += (2f * rg + ringGap);
                x = aq[0] + (float) Math.cos(ang) * dist; y = aq[1] + (float) Math.sin(ang) * dist;
            }
            r9Pos.put(g.id, new float[]{x, y}); occ.add(new float[]{x, y, rg});
        }
    }

    private boolean inMap(float x, float y) { return x >= mapL && x <= mapR && y >= mapT && y <= mapB; }

    // =====================================================================================
    // R8 theme-aware map background + faint slow ambient flow
    // =====================================================================================
    /** Faint slow global light flow (two low-alpha theme-coloured gradients drifting across the page). */
    private void drawMapAmbientFlow(Canvas c) {
        float ww = Math.max(1f, w), hh = Math.max(1f, h);
        int accent = C.MINT, sec = C.SKY;
        // 17.0.6-perf: the two gradient shaders are fixed in content space and the drift is done
        // with a canvas translation, so nothing is allocated per frame (rebuilt only on
        // size/theme change). Geometry is identical to the previous per-frame shaders.
        String key = ((int) ww) + "|" + ((int) hh) + "|" + accent + "|" + sec;
        if (!key.equals(ambientKey)) {
            ambientKey = key;
            ambientPaint1.setShader(new LinearGradient(0f, 0f, ww * .64f, 0f,
                    new int[]{C.al(accent, 0), C.al(accent, 18), C.al(sec, 12), C.al(accent, 0)},
                    new float[]{0f, .34f, .66f, 1f}, Shader.TileMode.CLAMP));
            ambientPaint2.setShader(new RadialGradient(0f, hh * .42f, Math.max(ww, hh) * .56f,
                    new int[]{C.al(sec, 13), C.al(accent, 7), C.al(accent, 0)},
                    new float[]{0f, .5f, 1f}, Shader.TileMode.CLAMP));
        }
        long p1 = 26000L, p2 = 34000L;
        float k1 = ((time % p1) + p1) % p1 / (float) p1;
        float l1 = -ww * .64f + k1 * (ww * 1.64f); // drifting window left edge
        c.save(); c.translate(l1, 0f); c.drawRect(-l1, 0f, ww - l1, hh, ambientPaint1); c.restore();
        float k2 = (((time + p2 / 2) % p2) + p2) % p2 / (float) p2;
        float cx2 = ww * 1.32f - k2 * (ww * 1.72f);
        c.save(); c.translate(cx2, 0f); c.drawRect(-cx2, 0f, ww - cx2, hh, ambientPaint2); c.restore();
    }

    // =====================================================================================
    // draw entry
    // =====================================================================================
    void draw(Canvas c, float width, float height, long t, Snapshot f, SquadState.Ui room, boolean isPreview,
              LocalBattery deviceBattery) {
        long prevDrawAt = lastDrawAt;
        canvas = c; w = width; h = height; time = t; now = System.currentTimeMillis(); lastDrawAt = now;
        // R8: the star map background is the CURRENT THEME's dark tone (derived from the live
        // primary/secondary palette, never a fixed colour), topped with a very faint slow global
        // flowing light. Top bar, floating windows and the chart are all drawn on top of it.
        c.drawColor(mapBgColor());
        drawMapAmbientFlow(c);
        ensureQuantumMock(now);
        if (mockFrame != null) {
            if (mockEta0 > 0f) mockFrame.eta = Math.max(0f, mockEta0 - (now - mockEtaStart) / 1000f);
            if (mockInterruptAfterMs > 0L && now - mockEtaStart >= mockInterruptAfterMs) {
                mockFrame.qState = "QUANTUM_TRAVEL_STATE_OFF";
                mockFrame.hasEta = false;
            }
            f = mockFrame;
        }
        if (mockSquad != null && mockSquad.room != null) {
            for (SquadState.Member mm : mockSquad.room.members) mm.locationAt = now;
            room = mockSquad;
        }
        frame = f; squad = room; preview = isPreview;
        battery = deviceBattery == null ? LocalBattery.UNKNOWN : deviceBattery;
        hits.clear(); labelUsed = 0;
        if (atlas != null && atlas.expires > 0 && atlas.expires <= now) {
            atlas = null; here = null; target = null; selectedId = ""; memberId = "";
            routeOpen = false; routeInfo = null; progressReset();
            problem = "星图资料已过期，请更新";
        }
        if (atlas != null) {
            update(f, now, isPreview);
            if (!systemId.isEmpty()) ensureSystemFit();
        }
        refreshQuantumRoutes(f, now, isPreview);
        layout();
        maybeAutoFitLocalQuantum(prevDrawAt);
        refreshCandidates();
        tickViewAnim();
        if (routeOpen) routeInfo = computeRoute(); else routeInfo = null;
        drawMapLayers(c);
        drawZoomButtons(c);
        // R8-7: when the map page (re)appears, the left floating panel slides in from the left edge
        // (the page itself fades in via CockpitView). Hit rectangles follow the slide so taps stay
        // accurate throughout the short entrance.
        if (prevDrawAt == 0L || now - prevDrawAt > 400L) entryStart = now;
        float slide = 1f - outCubic(clamp01((now - entryStart) / 260f));
        float slideX = slide * (leftW + 46f);
        if (slideX > .5f) {
            int h0 = hits.size();
            canvas.save();
            canvas.translate(-slideX, 0f);
            drawLeftPanel(canvas);
            canvas.restore();
            for (int hi = h0; hi < hits.size(); hi++) hits.get(hi).rect.offset(-slideX, 0f);
        } else {
            drawLeftPanel(c);
        }
        drawRightPanel(c);
        drawTopBar(c, f);
        canvas = null;
    }

    private void progressReset() {
        clearDoubleTap();
        mode = MODE_GALAXY; target = null; selectedId = ""; routeOpen = false; routeInfo = null;
        zoom = 1f; centerX = fitCx; centerY = fitCy; viewAnim = false; fitKey = "";
        transFrom = -1; transDur = 0; systemId = ""; allLabels = false;
        detailAnchorId = "";
        resetGalaxyView();
    }

    // =====================================================================================
    // draw helpers
    // =====================================================================================
    private void style(int color, float width) {
        paint.setShader(null); paint.setPathEffect(null); paint.setStrokeCap(Paint.Cap.BUTT);
        paint.setColor(color); paint.setStyle(width > 0 ? Paint.Style.STROKE : Paint.Style.FILL);
        paint.setStrokeWidth(width);
    }

    private void line(float x1, float y1, float x2, float y2, int col, float sw) {
        style(col, sw); paint.setStrokeCap(Paint.Cap.ROUND); canvas.drawLine(x1, y1, x2, y2, paint);
    }

    private void dashed(float x1, float y1, float x2, float y2, int col, float sw, float dash, float gap) {
        style(col, sw);
        paint.setPathEffect(dashEffect(dash, gap, 0f));
        canvas.drawLine(x1, y1, x2, y2, paint);
        paint.setPathEffect(null);
    }

    /** 17.0.6-perf: DashPathEffect cache; moving phases are quantised to 2 px steps (invisible). */
    private DashPathEffect dashEffect(float dash, float gap, float phase) {
        float q = Math.round(phase / 2f) * 2f;
        long key = ((long) Float.floatToIntBits(dash) << 32) | (Float.floatToIntBits(gap) & 0xFFFFFFFFL)
                ^ ((long) Float.floatToIntBits(q) << 3);
        DashPathEffect e = dashCache.get(key);
        if (e == null) {
            e = new DashPathEffect(new float[]{dash, gap}, q);
            dashCache.put(key, e);
        }
        return e;
    }

    private void dot(float x, float y, float r, int col) { style(col, 0); canvas.drawCircle(x, y, r, paint); }
    private void ring(float x, float y, float r, int col, float sw) { if (r > 0) { style(col, sw); canvas.drawCircle(x, y, r, paint); } }

    private void rr(float l, float t, float r, float b, float rad, int fill) {
        style(fill, 0); canvas.drawRoundRect(l, t, r, b, rad, rad, paint);
    }

    private void rrS(float l, float t, float r, float b, float rad, int col, float sw) {
        style(col, sw); canvas.drawRoundRect(l, t, r, b, rad, rad, paint);
    }

    private void bevel(float l, float t, float r, float b, float cut, int fill, int stroke, float sw) {
        path.reset();
        path.moveTo(l + cut, t); path.lineTo(r - cut, t); path.lineTo(r, t + cut); path.lineTo(r, b - cut);
        path.lineTo(r - cut, b); path.lineTo(l + cut, b); path.lineTo(l, b - cut); path.lineTo(l, t + cut); path.close();
        if ((fill >>> 24) != 0) { style(fill, 0); canvas.drawPath(path, paint); }
        if ((stroke >>> 24) != 0 && sw > 0) { style(stroke, sw); canvas.drawPath(path, paint); }
    }

    private void brackets(float l, float t, float r, float b, float len, int col, float sw) {
        line(l, t, l + len, t, col, sw); line(l, t, l, t + len, col, sw);
        line(r, t, r - len, t, col, sw); line(r, t, r, t + len, col, sw);
        line(l, b, l + len, b, col, sw); line(l, b, l, b - len, col, sw);
        line(r, b, r - len, b, col, sw); line(r, b, r, b - len, col, sw);
    }

    private static int colorAlpha(int color, int alpha) { return C.al(color, alpha); }

    private float measure(String s, float fs, boolean bold) {
        if (s == null || s.isEmpty()) return 0f;
        paint.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        paint.setTextSize(fs);
        return paint.measureText(s);
    }

    private String ellipsize(String s, float fs, boolean bold, float maxW) {
        if (s == null || s.isEmpty() || maxW <= 0f) return "";
        paint.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        paint.setTextSize(fs);
        if (paint.measureText(s) <= maxW) return s;
        String ell = "…";
        if (paint.measureText(ell) > maxW) return "";
        int lo = 0, hi = s.length();
        while (lo < hi) {
            int mid = (lo + hi + 1) / 2;
            if (paint.measureText(s.substring(0, mid) + ell) <= maxW) lo = mid; else hi = mid - 1;
        }
        if (lo > 0 && Character.isHighSurrogate(s.charAt(lo - 1))) lo--;
        return s.substring(0, lo) + ell;
    }

    private void text(String s, float x, float y, float fs, int col, boolean center, boolean bold, float maxW) {
        if (s == null || s.isEmpty() || maxW <= 0f) return;
        String out = ellipsize(s, fs, bold, maxW);
        if (out.isEmpty()) return;
        paint.setShader(null); paint.setPathEffect(null); paint.setStyle(Paint.Style.FILL); paint.setColor(col);
        paint.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT); paint.setTextSize(fs);
        paint.setTextAlign(center ? Paint.Align.CENTER : Paint.Align.LEFT);
        canvas.drawText(out, x, y, paint);
    }

    private void textPlain(String s, float x, float y, float fs, int col, boolean center, boolean bold) {
        if (s == null || s.isEmpty()) return;
        paint.setShader(null); paint.setPathEffect(null); paint.setStyle(Paint.Style.FILL); paint.setColor(col);
        paint.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT); paint.setTextSize(fs);
        paint.setTextAlign(center ? Paint.Align.CENTER : Paint.Align.LEFT);
        canvas.drawText(s, x, y, paint);
    }

    private void textRight(String s, float rightX, float y, float fs, int col, boolean bold, float maxW) {
        if (s == null || s.isEmpty() || maxW <= 0f) return;
        String out = ellipsize(s, fs, bold, maxW);
        if (out.isEmpty()) return;
        paint.setShader(null); paint.setPathEffect(null); paint.setStyle(Paint.Style.FILL); paint.setColor(col);
        paint.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT); paint.setTextSize(fs);
        paint.setTextAlign(Paint.Align.RIGHT);
        canvas.drawText(out, rightX, y, paint);
    }

    private float fitSize(String s, float fs, float minFs, boolean bold, float maxW) {
        float use = fs;
        while (use > minFs && measure(s, use, bold) > maxW) use -= .5f;
        return Math.max(minFs, use);
    }

    private static String limitName(String s, int max) {
        if (s == null) return "";
        s = s.replace('\n', ' ').replace('\r', ' ').trim();
        if (s.length() <= max) return s;
        int cut = max;
        if (cut > 0 && Character.isHighSurrogate(s.charAt(cut - 1))) cut--;
        return s.substring(0, cut) + "…";
    }

    private String typeLabel(StarAtlas.Place p) {
        if (p == null) return "";
        switch (p.type) {
            case "Star": return "恒星";
            case "Planet": return "行星";
            case "Moon": return "卫星";
            case "LandingZone": return "着陆区";
            case "JumpPoint": return "跳跃点";
            case "Manmade": return "设施";
            case "Manmade_VisibleOnInteraction": return "设施";
            case "LagrangePoint": return "拉格朗日点";
            case "Outpost": return "前哨站";
            case "NavPoint": return "导航点";
            case "PointOfInterest": return "兴趣点";
            case "Asteroid": case "Asteroid_ValidQT": return "小行星";
            default: return "地点";
        }
    }

    private int typeColor(StarAtlas.Place p) {
        if (p == null) return C.DIM;
        switch (p.type) {
            case "Star": return C.YELLOW;
            case "Planet": return C.MINT;
            case "Moon": return C.SKY;
            case "LandingZone": return isMajorCity(p) ? GOLD : C.DIM;
            case "Manmade": case "Manmade_VisibleOnInteraction": return C.SKY;
            case "JumpPoint": return C.VIOLET;
            case "LagrangePoint": return C.PINK;
            case "NavPoint": return C.SKY;
            case "Outpost": return C.al(C.CREAM, 220);
            case "PointOfInterest": return C.SKY;
            case "Asteroid": case "Asteroid_ValidQT": return C.DIM2;
            default: return C.DIM;
        }
    }

    // ---- bilingual CN/EN rotation: one shared timeline for every place name + the star-bar address --
    /** Position inside the 8 s CN→EN cycle (CN first, 4 s each; 300 ms cross-fade at each switch). */
    private static long biPos(long t) {
        long period = BI_HOLD_MS * 2L;
        long p = t % period;
        return p < 0L ? p + period : p;
    }

    private static boolean biEnNow(long t) { return biPos(t) >= BI_HOLD_MS; }

    private static boolean hasTwoNames(String cn, String en) {
        if (cn == null || en == null) return false;
        String a = cn.trim(), b = en.trim();
        return !a.isEmpty() && !b.isEmpty() && !a.equalsIgnoreCase(b);
    }

    /** Main name line: Chinese when present, otherwise English (single-language → one line). */
    private String placeName(StarAtlas.Place p) {
        if (p == null) return "";
        String cn = p.hasZh && p.zh != null ? p.zh : "";
        if (!cn.isEmpty()) return cn;
        return p.en == null ? "" : p.en;
    }

    /** Secondary small name line: English when Chinese AND English both exist, else empty. */
    private String placeEn(StarAtlas.Place p) {
        if (p == null) return "";
        String cn = p.hasZh && p.zh != null ? p.zh : "";
        String en = p.en == null ? "" : p.en;
        return !cn.isEmpty() && !en.isEmpty() && !cn.equalsIgnoreCase(en) ? en : "";
    }

    /** Chinese breadcrumb (catalog pathZh). */
    private String placePath(StarAtlas.Place p) {
        if (p == null) return "";
        return p.pathZh;
    }

    /** English breadcrumb rebuilt from the parent chain (the catalog only carries one path). */
    private String placePathEn(StarAtlas.Place p) {
        if (p == null) return "";
        if (placeEn(p).isEmpty() && !hasCjkChar(p.pathZh)) return "";
        String cached = enPathCache.get(p.id);
        if (cached != null) return cached;
        ArrayList<String> parts = new ArrayList<>();
        StarAtlas.Place a = p;
        for (int n = 0; a != null && n < 32; n++) {
            String s = a.en != null && !a.en.isEmpty() ? a.en : a.zh;
            if (s != null && !s.isEmpty()) parts.add(s);
            a = atlas == null ? null : atlas.parentOf(a);
        }
        Collections.reverse(parts);
        String out = String.join("  /  ", parts);
        enPathCache.put(p.id, out);
        return out;
    }

    /** True when the place has both a Chinese main name and a distinct English small line. */
    private boolean hasEnLine(StarAtlas.Place p) { return p != null && !placeEn(p).isEmpty(); }

    private static boolean hasCjkChar(String s) {
        if (s == null) return false;
        for (int i = 0; i < s.length(); i++) {
            char ch = s.charAt(i);
            if (ch >= 0x3400 && ch <= 0x9FFF) return true;
        }
        return false;
    }

    /** Split a telemetry display name such as "新巴贝奇 New Babbage" into {cn, en}. */
    private static String[] splitBilingualName(String raw) {
        String t = raw == null ? "" : raw.replaceAll("\\s+", " ").trim();
        if (t.isEmpty()) return new String[]{"", ""};
        String cn = t, en = "";
        if (t.endsWith("）") || t.endsWith(")")) {
            int close = t.length() - 1;
            int open = Math.max(t.lastIndexOf('（', close), t.lastIndexOf('(', close));
            if (open > 0 && open < close) {
                String inside = t.substring(open + 1, close).trim();
                if (inside.matches(".*[A-Za-z].*")) { cn = t.substring(0, open).trim(); en = inside; }
            }
        }
        if (en.isEmpty()) {
            int i = -1;
            for (int k = 0; k < t.length(); k++) {
                char ch = t.charAt(k);
                if (ch >= 0x3400 && ch <= 0x9FFF) { i = k; break; }
            }
            if (i >= 0) {
                String rest = t.substring(i);
                int j = -1;
                for (int k = 1; k < rest.length(); k++) {
                    char ch = rest.charAt(k);
                    if ((ch >= 'A' && ch <= 'Z') || (ch >= 'a' && ch <= 'z')) { j = k; break; }
                }
                if (j > 0) {
                    String c2 = rest.substring(0, j).replaceAll("[\\s·\\-—–_:：,，/]+$", "").trim();
                    String e2 = rest.substring(j).trim();
                    if (!c2.isEmpty() && !e2.isEmpty()) { cn = c2; en = e2; }
                }
            }
        }
        if (en.isEmpty() && !hasCjkChar(cn)) { en = cn; cn = ""; }
        if (cn.equalsIgnoreCase(en)) en = "";
        return new String[]{cn, en};
    }


    private String systemName(String id) {
        if (atlas == null || id == null) return "";
        StarAtlas.Place root = atlas.places.get(id);
        return root != null ? placeName(root) : id;
    }

    private void hit(String key, float l, float t, float r, float b) {
        if (hitsEnabledForUi()) hits.add(new Hit(key, l, t, r, b));
    }

    private boolean hitsEnabledForUi() { return hitsEnabled; }

    private void hitOnly(String key, float l, float t, float r, float b) { hits.add(new Hit(key, l, t, r, b)); }

    // 17.0.6: the star map no longer paints its own page background, dim wash, radial glow or
    // grid here. CockpitView draws the single unified StarBox MFD background first and the chart
    // is layered transparently on top of it, exactly like every other page.

    // =====================================================================================
    // map layers
    // =====================================================================================
    private void drawMapLayers(Canvas c) {
        long tnow = System.currentTimeMillis();
        float p = 1f;
        if (transFrom >= 0 && transDur > 0) {
            p = clamp01((tnow - transStart) / (float) transDur);
            if (p >= 1f) transFrom = -1;
        }
        galaxyHits.clear();
        if (transFrom >= 0 && transFrom != mode && p < 1f) {
            float e = smooth(p);
            drawModeLayer(c, transFrom, 1f - e, 1f + .10f * e, false);
            drawModeLayer(c, mode, e, .92f + .08f * e, true);
        } else {
            drawModeLayer(c, mode, 1f, 1f, true);
        }
        // Once the cross-fade has ended drop the system that only the outgoing layer needed.
        if (transFrom < 0 && mode == MODE_GALAXY && !systemId.isEmpty()) {
            systemId = ""; fitKey = "";
        }
    }

    private void drawModeLayer(Canvas c, int which, float alpha, float scale, boolean interactive) {
        if (alpha <= .004f) return;
        labelRects.clear(); labelUsed = 0;
        int outer = c.save();
        c.clipRect(mapL, mapT, mapR, mapB);
        // 17.0.6-perf: the offscreen alpha layer is only needed during the mode cross-fade or
        // when the layer is actually faded; a steady full-alpha frame draws directly.
        int layer;
        if (transFrom < 0 && alpha >= .999f) layer = c.save();
        else layer = c.saveLayerAlpha(mapL, mapT, mapR, mapB, (int) (alpha * 255f));
        float cx = (mapL + mapR) * .5f, cy = (mapT + mapB) * .5f;
        c.translate(cx, cy); c.scale(scale, scale); c.translate(-cx, -cy);
        hitsEnabled = interactive;
        if (which == MODE_GALAXY) drawGalaxy(c, interactive);
        else drawSystem(c, interactive);
        hitsEnabled = true;
        c.restoreToCount(layer);
        c.restoreToCount(outer);
    }

    private void mapHeader(String title, String sub, String right) {
        // HUD text stays between the floating panels so it is never covered; the chart, fit and
        // labels themselves use the full area below the top bar.
        float hw = Math.max(120f, hudR - hudL);
        text(title, hudL + 18f, mapT + 31f, 18f, C.CREAM, false, true, hw * .45f);
        float tw = Math.min(hw * .45f, measure(title, 18f, true));
        if (sub != null && !sub.isEmpty()) text(sub, hudL + 18f + tw + 12f, mapT + 30f, 11.5f, C.al(C.DIM, 230), false, true, hw * .24f);
        if (right != null && !right.isEmpty()) textRight(right, hudR - 18f, mapT + 30f, 12f, C.al(C.DIM, 230), false, hw * .38f);
        style(C.al(C.LINE2, 90), 1f); canvas.drawLine(hudL + 18f, mapT + 44f, hudR - 18f, mapT + 44f, paint);
    }

    private void mapFooter(String s) {
        if (s == null || s.isEmpty()) return;
        text(s, hudL + 18f, mapB - 14f, 12f, C.al(C.DIM, 230), false, false, Math.max(120f, hudR - hudL - 36f));
    }

    // =====================================================================================
    // GALAXY
    // =====================================================================================
    /** Drops sprite / shade caches whenever the catalog (and therefore body colours) changes. */
    private void syncSpriteCaches() {
        String ver = atlas == null ? "" : atlas.version;
        if (!ver.equals(spriteAtlasVer)) {
            spriteAtlasVer = ver;
            bodySprites.clear();
            galaxyShadeCache.clear();
            spriteBytes = 0;
        }
    }

    /** Cached halo (unit circle at origin) / sphere shader for a galaxy root, rebuilt per colour. */
    private Paint galaxyShade(String id, boolean halo, int ringCol, int c1, int c2) {
        syncSpriteCaches();
        Paint pt = galaxyShadeCache.get(id);
        if (pt == null) {
            pt = new Paint(Paint.ANTI_ALIAS_FLAG);
            if (halo) pt.setShader(new RadialGradient(0f, 0f, 1f,
                    new int[]{C.al(ringCol, 70), C.al(ringCol, 26), C.al(ringCol, 0)},
                    new float[]{0f, .45f, 1f}, Shader.TileMode.CLAMP));
            else pt.setShader(new RadialGradient(-.32f, -.36f, 1.7f,
                    new int[]{C.lighten(c1, .58f), c1, C.mix(c2, 0xFF000000, .28f)},
                    new float[]{0f, .52f, 1f}, Shader.TileMode.CLAMP));
            galaxyShadeCache.put(id, pt);
        }
        return pt;
    }

    private void drawGalaxy(Canvas c, boolean interactive) {
        if (atlas == null) {
            text(problem, (mapL + mapR) * .5f, (mapT + mapB) * .5f, 22f, C.HOT, true, true, mapW * .8f);
            return;
        }
        ArrayList<StarAtlas.Place> roots = atlas.roots;
        if (roots.isEmpty()) {
            text("星图资料没有星系节点", (mapL + mapR) * .5f, (mapT + mapB) * .5f, 20f, C.HOT, true, true, mapW * .8f);
            return;
        }
        galaxyMetrics();
        float sizeK = clamp(.86f + .14f * (gZoom - 1f) / 1.05f, .8f, 1.08f);

        // Verified inter-system jump links (deduplicated).
        HashSet<String> drawn = new HashSet<>();
        for (StarAtlas.Place a : atlas.list) {
            if (!atlas.isQtDirect(a) && !"Manmade".equals(a.type)) continue;
            for (StarAtlas.Place b : a.links) {
                if (a.system.equals(b.system)) continue;
                String k = a.system.compareTo(b.system) < 0 ? a.system + "|" + b.system : b.system + "|" + a.system;
                if (!drawn.add(k)) continue;
                StarAtlas.Place ra = atlas.places.get(a.system), rb = atlas.places.get(b.system);
                if (ra == null || rb == null || !ra.hasGalaxy || !rb.hasGalaxy) continue;
                float[] qa = galaxyProject(ra.gx, ra.gy), qb = galaxyProject(rb.gx, rb.gy);
                float ax = qa[0], ay = qa[1];
                float bx = qb[0], by = qb[1];
                dashed(ax, ay, bx, by, C.al(C.LINE2, 170), 1.5f, 7f, 8f);
                float mx = (ax + bx) * .5f, my = (ay + by) * .5f;
                rr(mx - 24f, my - 10f, mx + 24f, my + 10f, 8f, C.al(C.BG, 200));
                text("跃迁", mx, my + 5f, 11f, C.al(C.SKY, 220), true, false, 40f);
            }
        }
        drawQuantumGalaxyLines(c);
        drawHistoryRoutesGalaxy(c);   // T13：前三次跃迁路径线（跨系段，亮灰荧光虚线 + 方向箭头）
        drawMemberHistoryRoutesGalaxy(c);   // T11：成员历史跃迁线（跨系段，同款虚线，标签带成员 ID）
        drawUserRouteGalaxy(c);

        for (int i = 0; i < roots.size(); i++) {
            StarAtlas.Place root = roots.get(i);
            float[] q = galaxyProject(root.gx, root.gy);
            float x = q[0], y = q[1];
            int ringCol = i == 0 ? C.SKY : i == 1 ? C.HOT : i == 2 ? C.MINT : C.VIOLET;
            // R8: galaxy stars use the system's true star colour (Nyx cyan / Pyro orange / Stanton yellow).
            int starC1 = bodyColor1(root), starC2 = bodyColor2(root);
            ringCol = C.mix(ringCol, starC1, .55f);
            float pulse = .5f + .5f * (float) Math.sin(time / 1700.0 + i * 2.1);
            float r = 25f * sizeK + 1.5f * pulse;
            // halo — 17.0.6-perf: shader cached per root and drawn at unit scale (canvas scale),
            // so no Paint/RadialGradient is allocated per frame.
            Paint halo = galaxyShade("h" + root.id, true, ringCol, starC1, starC2);
            c.save(); c.translate(x, y); c.scale(r * 2.9f, r * 2.9f); c.drawCircle(0f, 0f, 1f, halo); c.restore();
            // two slow arcs
            style(C.al(ringCol, 150), 1.6f);
            canvas.drawArc(x - 44f, y - 44f, x + 44f, y + 44f,
                    (time / 26f + i * 70f) % 360f, 58f, false, paint);
            style(C.al(ringCol, 80), 1.2f);
            canvas.drawArc(x - 52f, y - 52f, x + 52f, y + 52f,
                    -(time / 38f + i * 50f) % 360f, 34f, false, paint);
            // star sphere
            Paint sp = galaxyShade("s" + root.id, false, ringCol, starC1, starC2);
            c.save(); c.translate(x, y); c.scale(r, r); c.drawCircle(-.32f, -.36f, 1.7f, sp); c.restore();
            ring(x, y, r + 1f, C.al(C.lighten(ringCol, .25f), 210), 1.6f);
            dot(x, y, 3.5f, C.al(C.CREAM, 210));
            // label: Chinese big main line + English small line underneath (single-language → one line)
            String nm = limitName(placeName(root), 14);
            String enNm = limitName(placeEn(root), 22);
            boolean two = !enNm.isEmpty();
            float fs = 28f * sizeK;
            while (fs > 18f && measure(nm, fs, true) > 220f) fs -= 1f;
            float nameY = y + r + (two ? 46f : 52f);
            text(nm, x, nameY, fs, C.CREAM, true, true, 230f);
            int planets = 0, moons = 0;
            for (StarAtlas.Place p : atlas.list) {
                if (!p.system.equals(root.id)) continue;
                if ("Planet".equals(p.type)) planets++;
                else if ("Moon".equals(p.type)) moons++;
            }
            float statsY;
            if (two) {
                float efs = Math.max(12f, 14.5f * sizeK);
                text(enNm, x, nameY + efs + 5f, efs, C.al(C.mix(ringCol, C.CREAM, .25f), 232), true, false, 220f);
                statsY = nameY + efs + 5f + 21f;
            } else {
                statsY = nameY + 23f;
            }
            text("行星 " + planets + " · 卫星 " + moons, x, statsY, 12.5f, C.al(ringCol, 235), true, false, 190f);
            if (interactive && x > mapL - 60f && x < mapR + 60f && y > mapT - 60f && y < mapB + 60f)
                galaxyHits.add(new GalaxyHit(root.id, x, y, 96f * sizeK));
        }
        drawQuantumGalaxyChips(c);
        drawSelfMarkerGalaxy(c);
        drawZoomLimit(c);
        boolean lim = zoomLimitAt > 0L && now - zoomLimitAt < 1400L;
        String right = lim ? (zoomLimitDir > 0 ? "已达最大缩放 · 轻触星系进入" : "已达最小缩放")
                : (gZoom >= 1.55f ? String.format(Locale.ROOT, "缩放 %.2f× · 继续放大进入星系", gZoom)
                : String.format(Locale.ROOT, "缩放 %.2f×", gZoom));
        mapHeader("星系总览", "GALAXY", right);
        mapFooter("按 systemPositions 相对位置示意 · 单指拖动平移 · 双指缩放至 "
                + String.format(Locale.ROOT, "%.2f×", GALAXY_ENTER_ZOOM) + " 自动进入最近星系 · 轻触星系进入");
    }

    // =====================================================================================
    // SYSTEM 2D
    // =====================================================================================
    /** Jump gates keep their names at every tier (JumpPoint nodes and gateway-named stations). */
    private boolean isGatePlace(StarAtlas.Place p) {
        if (p == null) return false;
        if ("JumpPoint".equals(p.type)) return true;
        String s = ((p.en == null ? "" : p.en) + " " + (p.zh == null ? "" : p.zh)).toLowerCase(Locale.ROOT);
        return s.contains("gateway") || s.contains("jump gate") || s.contains("跳跃门");
    }

    /** Places that must stay visible because the active route starts/ends/gates through them. */
    private boolean routeRelated(StarAtlas.Place p) {
        RouteInfo r = routeInfo;
        if (p == null || r == null) return false;
        return p == r.start || p == r.target || p == r.startAnchor || p == r.targetAnchor
                || p == r.gateA || p == r.gateB;
    }

    private int drawRank(StarAtlas.Place p) {
        if (p == null) return 0;
        switch (p.type) {
            // Celestial bodies first, then every facility/gate badge ON TOP so no marker can ever
            // be hidden behind a planet disc (matches the Web draw order).
            case "Star": return 0;
            case "Planet": return 1;
            case "Moon": return 2;
            case "JumpPoint": return 3;
            case "LagrangePoint": return 4;
            case "LandingZone": return 5;
            case "Manmade_VisibleOnInteraction": return 6;
            case "Manmade": return 7;
            case "Outpost": return 8;
            case "PointOfInterest": return 9;
            case "NavPoint": return 10;
            case "Asteroid_ValidQT": return 11;
            case "Asteroid": return 12;
            default: return 13;
        }
    }

    private void drawSystem(Canvas c, boolean interactive) {
        if (atlas == null) {
            text(problem, (mapL + mapR) * .5f, (mapT + mapB) * .5f, 22f, C.HOT, true, true, mapW * .8f);
            return;
        }
        if (systemId.isEmpty() || !atlas.places.containsKey(systemId)) {
            systemId = atlas.roots.isEmpty() ? "" : atlas.roots.get(0).id;
            if (systemId.isEmpty()) return;
            ensureSystemFit();
            resetSystemView();
        }
        ensureSystemFit();
        updateBodyScale();
        // Orbit rings for planets (around their star / planet) and moons (around their planet).
        // They live in chart space so pan + zoom keep every ring bound to its parent body, and
        // they fade in / out by tier: planet orbits at system level, moon orbits at planet level.
        drawOrbits(c);
        // Station / landmark indicator rings around their parent body (detail tier only).
        drawStationRings(c);

        // route line in this system
        // (while the local player is in quantum travel the automatic blue route takes precedence)
        if (!localQuantumActive && routeInfo != null && routeInfo.computable) drawRouteLine();

        ArrayList<StarAtlas.Place> vis = new ArrayList<>();
        for (StarAtlas.Place p : atlas.list) {
            if (!p.system.equals(systemId) || !showInSystem(p)) continue;
            float[] q = pos(p);
            if (q[0] < mapL - 30f || q[0] > mapR + 30f || q[1] < mapT - 30f || q[1] > mapB + 30f) continue;
            vis.add(p);
        }
        Collections.sort(vis, (a, b) -> Integer.compare(drawRank(a), drawRank(b)));

        for (StarAtlas.Place p : vis) {
            float[] q = pos(p);
            drawPlaceDot(p, q[0], q[1], target == null || selectedId.isEmpty());
        }
        // T15：标记点（含小队标记）已整体移除，不再绘制任何标记钉/标记标签。
        drawHistoryRoutesSystem(c);   // T13：前三次跃迁路径线（同系段，亮灰荧光虚线+箭头，画在星体/徽标之下）
        drawMemberHistoryRoutesSystem(c);   // T11：成员历史跃迁线（同系段，同款虚线，标签带成员 ID）
        drawMemberPins(c);
        drawQuantumRoutesSystem(c);
        // R9: the green "current position" halo follows the inferred player point (exact place,
        // interpolated quantum-travel point or frozen interruption point) — never the star.
        float[] psc = playerScreen();
        if (psc != null) {
            float hr = playerBodyR();
            boolean exactHere = playerState != null && playerState.state == StarAtlas.PLAYER_EXACT;
            int ringCol = exactHere ? C.LIME : playerStateColor();
            float pr = hr + 6f + 2f * (.5f + .5f * (float) Math.sin(time / 520.0));
            ring(psc[0], psc[1], pr + 4f, C.al(ringCol, 220), 2.2f);
            ring(psc[0], psc[1], pr + 9f, C.al(ringCol, 70), 1.2f);
        }
        if (target != null && target.hasXyz && target.system.equals(systemId)) {
            float[] q = pos(target);
            float x = q[0], y = q[1];
            // The selected body/symbol was already painted in rank order above (so facility
            // badges on top of a selected planet are never covered by a second redraw). Selection
            // only adds the gold outline/glow here — never a size change.
            // Exception: a user-selected ground point (not normally displayable) is still shown
            // as the highlighted route/selection endpoint.
            if (!showInSystem(target)) drawPlaceDot(target, x, y, false);
            float tr = drawRadiusPx(target);
            float pr = tr + 8f + 2.4f * (.5f + .5f * (float) Math.sin(time / 430.0));
            ring(x, y, pr + 4f, C.al(GOLD, 235), 2.4f);
            ring(x, y, pr + 10f, C.al(GOLD, 72), 1.4f);
        }
        // labels — 17.0.6-perf: the slot layout is cached per (R9 layout key × visible place set
        // × label-relevant flags). While zooming/panning within one layout bucket the previous
        // slots are reused directly instead of re-running the 56-slot fan search every frame.
        labelUsed = 0; labelRects.clear();
        iconRects.clear();
        boolean compact = zoom < DETAIL_SHOW_ZOOM;
        String labelKey = r9PosKey == null ? "" : r9PosKey;
        StringBuilder mex = new StringBuilder(48);
        if (squadActive() && squad.room.members != null) {
            for (SquadState.Member m : squad.room.members) {
                if (squad.selfId.equals(m.id)) continue;
                StarAtlas.Place mp = at(m, now);
                if (mp == null || !mp.hasXyz || !mp.system.equals(systemId)) continue;
                mex.append(m.id).append('@').append(mp.id)
                        .append(m.dead ? 'd' : '.').append(m.downed ? 'w' : '.').append('|');
            }
        }
        String labelExtra = compact + "|" + (zoom >= SMALL_LABEL_MIN_ZOOM)
                + "|" + (target == null ? "" : target.id)
                + "|" + (here != null && playerState != null && playerState.state == StarAtlas.PLAYER_EXACT ? here.id : "")
                + "|" + mex;
        boolean idsSame = vis.size() == labelCacheIds.size();
        if (idsSame) {
            for (int i = 0; i < vis.size(); i++) {
                if (!vis.get(i).id.equals(labelCacheIds.get(i))) { idsSame = false; break; }
            }
        }
        labelReuse = idsSame && !labelKey.isEmpty() && labelKey.equals(labelCacheKey)
                && labelExtra.equals(labelCacheExtra);
        if (!labelReuse) {
            labelSlotCache.clear();
            labelCacheKey = labelKey;
            labelCacheExtra = labelExtra;
            labelCacheIds.clear();
            for (StarAtlas.Place vp : vis) labelCacheIds.add(vp.id);
        }
        for (StarAtlas.Place ip : vis) {
            float[] iq = pos(ip);
            float ir = Math.max(6f, drawRadiusPx(ip) + 2.5f);
            iconRects.add(obtainRect(iq[0] - ir, iq[1] - ir, iq[0] + ir, iq[1] + ir));
        }
        if (target != null && target.hasXyz && target.system.equals(systemId) && !vis.contains(target)) {
            float[] iq = pos(target);
            float ir = Math.max(6f, drawRadiusPx(target) + 3.5f);
            iconRects.add(obtainRect(iq[0] - ir, iq[1] - ir, iq[0] + ir, iq[1] + ir));
        }
        // reserve the "我" pin + chip zone (at the inferred point) so no place label sits under it
        if (psc != null) {
            float hbr = playerBodyR();
            iconRects.add(obtainRect(psc[0] - 26f, psc[1] - hbr - 62f, psc[0] + 26f, psc[1] - hbr + 2f));
            // 11b：常显 ID 小标签移到光点右侧约 6px —— 预留右侧条带，避免地点标签压在其上。
            iconRects.add(obtainRect(psc[0] + 4f, psc[1] - 13f, psc[0] + 124f, psc[1] + 13f));
        }
        if (target != null && target.hasXyz && target.system.equals(systemId)) {
            // Keep the selected label at the SAME font size as its normal label at this zoom tier;
            // selection highlights with gold colour/rings only (never a size change).
            float tfs = labelSizeFor(target, compact);
            tagPlaceCached(target, GOLD, tfs, true, "#t");
        }
        boolean exactOrInferredHere = here != null && here.hasXyz && here.system.equals(systemId) && here != target
                && playerState != null && playerState.state == StarAtlas.PLAYER_EXACT;
        if (exactOrInferredHere) {
            tagPlaceCached(here, C.LIME, labelSizeFor(here, compact), true, "#h");
        }
        // 17.0.6-Alpha1261230_8 11b：成员 ID 改由 drawMemberPins 的光点小标签常显（不再走 56 槽标签）。
        // Labels are allocated by importance (Star → Planet → Moon → JumpPoint/Manmade …), not by
        // paint order, so stations can never crowd out the star and planets at fit zoom.
        ArrayList<StarAtlas.Place> labelOrder = new ArrayList<>(vis);
        Collections.sort(labelOrder, (a, b) -> {
            int cmp = Integer.compare(atlas.typePriority(a), atlas.typePriority(b));
            if (cmp != 0) return cmp;
            return a.zh.compareToIgnoreCase(b.zh);
        });
        for (StarAtlas.Place p : labelOrder) {
            if (p == target) continue;
            if (p == here && playerState != null && playerState.state == StarAtlas.PLAYER_EXACT) continue;
            // 17.0.6 (user correction): ALL displayable place names (stations, comm arrays,
            // Lagrange points, planets, moons, gates) are always shown at every zoom tier. The
            // overview uses a smaller compact font + multi-slot avoidance and a forced fallback so
            // no name is ever dropped.
            int col = typeColor(p);
            // R8: below ≈3.5× hide small names (Comm Array / minor sites); keep the main map names.
            if (smallPlaceLabel(p, zoom)) continue;
            float fs = labelSizeFor(p, compact);
            // R9 zero-overlap: NO normal label (including planets/moons) is forced into an overlapping
            // slot — if no free slot is found the NAME is omitted while its identifier stays visible.
            // Only the selected / current place label is forced (drawn above).
            tagPlaceCached(p, col, fs, false, p.id);
        }

        drawMemberIdChips(c);   // 17.0.6-Alpha1261231_1 #14：成员 ID 盖在地点标签之上
        drawQuantumRouteChipsSystem(c);
        drawSelfMarkerSystem(c);
        drawZoomLimit(c);
        String sys = systemName(systemId);
        boolean atMax = zoom >= MAX_ZOOM - .01f;
        boolean justHit = zoomLimitAt > 0L && now - zoomLimitAt < 1400L && zoomLimitDir > 0;
        String right = String.format(Locale.ROOT, "缩放 %s× · %s",
                zoom < 1f ? String.format(Locale.ROOT, "%.2f", zoom) : String.format(Locale.ROOT, "%.1f", zoom), tierName(zoom));
        if (justHit) right = "已达最大层级 · 卫星 / 空间站级";
        else if (atMax) right += " · 已达上限";
        mapHeader("系内 · " + limitName(sys, 12), "SYSTEM", right);
        String hint;
        if (zoom <= 1.0f) hint = "拖动平移 · 双指缩小可至 0.35×（仍显示全系）· 继续缩小返回星系总览 · 放大至 5×/16× 查看行星 / 卫星 / 地面站点 · 轻触选中 · 双击定位";
        else if (zoom < 5f) hint = "拖动平移 · 双指放大至 5× 行星级（可见所选行星的主城）· 轻触选中 · 双击定位";
        else if (zoom < DETAIL_SHOW_ZOOM) hint = "行星级 · 继续放大到 16× 查看卫星 / 空间站 / 地面站点 · 轻触选中 · 双击定位";
        else if (justHit) hint = "已达最大层级（" + (int) MAX_ZOOM + "× · 卫星 / 空间站级）· 双指放大无效 · 双指缩小返回上一级";
        else if (atMax) hint = "已达最大层级（" + (int) MAX_ZOOM + "× · 卫星 / 空间站级）· 双指缩小返回上一级 · 轻触地点选中";
        else hint = "卫星 / 空间站级 · 卫星与站点按真实方位/距离排列 · 地面站点围绕母体显示 · 轻触选中 · 双击定位";
        mapFooter(hint);
    }

    /** Orbit guide rings for planets and moons, faded by tier and anchored to their parent body. */
    /**
     * R9 orbit guide rings: ALWAYS drawn at every zoom/view — planet orbits are circles centred on
     * the star through each planet's real position, moon orbits are centred on their real parent
     * through each moon's real position. No radius upper bound / fade-out culling (rings larger
     * than the viewport are clipped by the canvas naturally); only coincident radii are skipped.
     */
    private void drawOrbits(Canvas c) {
        if (atlas == null) return;
        int themeLight = C.lighten(C.mix(C.SKY, C.MINT, .5f), .25f);
        for (StarAtlas.Place p : atlas.list) {
            if (!p.system.equals(systemId) || !p.hasXyz) continue;
            boolean planet = "Planet".equals(p.type), moon = "Moon".equals(p.type), lag = "LagrangePoint".equals(p.type);
            if (!planet && !moon && !lag) continue;
            StarAtlas.Place par = atlas.parentOf(p);
            if (par == null || !par.hasXyz || !par.system.equals(systemId)) continue;
            float[] pc = pos(par), cc = pos(p);
            float rad = (float) Math.hypot(cc[0] - pc[0], cc[1] - pc[1]);
            if (rad < 1.2f) continue;
            // 17.0.6-perf: bounding-box reject — the whole ring (centre ± radius) must intersect
            // the visible map area, otherwise skip the draw entirely. The box is padded so the
            // ±10% layer scale of a mode cross-fade can never pull a culled ring into view.
            float cullMX = (mapR - mapL) * .12f, cullMY = (mapB - mapT) * .12f;
            float pad = rad + 3f;
            if (pc[0] + pad < mapL - cullMX || pc[0] - pad > mapR + cullMX
                    || pc[1] + pad < mapT - cullMY || pc[1] - pad > mapB + cullMY) continue;
            boolean hot = p == target || (here != null && here == p);
            boolean emphasis = hot || (target != null && target == par);
            int col = emphasis ? GOLD : themeLight;
            float k = clamp01((zoom - 1f) / 6f);
            float baseA, arcA, baseW, arcW;
            if (planet) { baseA = 96f + 26f * k; arcA = 206f + 22f * k; baseW = 1.35f; arcW = 1.7f; }
            else if (moon) { baseA = 86f + 24f * k; arcA = 176f + 26f * k; baseW = 1.15f; arcW = 1.45f; }
            else { baseA = 92f; arcA = 92f; baseW = 1.2f; arcW = 1.2f; }
            if (emphasis) { baseA = Math.max(baseA, 176f); arcA = Math.max(arcA, 226f); baseW += .9f; arcW += .9f; }
            if (lag) {
                dashedRing(pc[0], pc[1], rad, C.al(col, (int) clamp(baseA, 0f, 235f)), baseW, 4f, 6f);
            } else {
                ring(pc[0], pc[1], rad, C.al(col, (int) clamp(baseA, 0f, 235f)), baseW);
                float ang = (float) Math.atan2(cc[1] - pc[1], cc[0] - pc[0]);
                float span = clamp(26f / Math.max(rad, 1f), .12f, .62f);
                style(C.al(col, (int) clamp(arcA, 0f, 248f)), arcW);
                canvas.drawArc(pc[0] - rad, pc[1] - rad, pc[0] + rad, pc[1] + rad,
                        (float) Math.toDegrees(ang - span), (float) Math.toDegrees(span * 2f), false, paint);
                if (rad >= 9f && rad < 5000f) {
                    for (int kk = 1; kk <= 3; kk++) {
                        float ta = ang + kk * (float) (Math.PI / 2);
                        float cs = (float) Math.cos(ta), sn = (float) Math.sin(ta);
                        line(pc[0] + (rad - 3f) * cs, pc[1] + (rad - 3f) * sn,
                                pc[0] + (rad + 3f) * cs, pc[1] + (rad + 3f) * sn, C.al(col, 118), 1.1f);
                    }
                }
            }
        }
    }

    /** R9: no schematic station rings anymore — station/ground positions carry their own real bearings. */
    private void drawStationRings(Canvas c) { }

    private void dashedRing(float cx, float cy, float rad, int col, float sw, float dash, float gap) {
        style(col, sw);
        paint.setPathEffect(dashEffect(dash, gap, 0f));
        canvas.drawCircle(cx, cy, rad, paint);
        paint.setPathEffect(null);
    }

    /** Expanding ripple at the pinch focus when a zoom limit is reached (no scale change). */
    private void drawZoomLimit(Canvas c) {
        long age = now - zoomLimitAt;
        if (zoomLimitAt <= 0L || age < 0L || age > ZOOM_LIMIT_MS) return;
        float p0 = clamp01(age / (float) ZOOM_LIMIT_MS);
        int col = zoomLimitDir >= 0 ? C.HOT : C.MINT;
        // Web/EXE parity: a light frame flash hugging the chart edge for the first ~520 ms.
        float edgeP = clamp01(age / 520f);
        float ea = 1f - outCubic(edgeP);
        int ec = 0xFFD6F5FF;
        rrS(mapL + 2f, mapT + 2f, mapR - 2f, mapB - 2f, 8f, C.al(ec, (int) (150f * ea)), 2.0f);
        rrS(mapL + 5f, mapT + 5f, mapR - 5f, mapB - 5f, 6f, C.al(ec, (int) (44f * ea)), 5.0f);
        for (int k = 0; k < 3; k++) {
            float p = p0 + k * .28f;
            if (p > 1f) continue;
            float rad = 16f + 54f * outCubic(p);
            int a = (int) ((1f - p) * (1f - p) * 160f);
            ring(zoomLimitX, zoomLimitY, rad, C.al(col, a), 2.4f - k * .5f);
        }
        dot(zoomLimitX, zoomLimitY, 3.4f, C.al(col, (int) ((1f - p0) * 220f)));
    }

    /**
     * Web/EXE parity: a small +/− zoom pad on the chart edge. Both buttons run the same zoom
     * paths as pinch (galaxyZoomAt / magnifySystem) so limits, auto-enter and boundary feedback
     * behave identically whether the user pinches, uses a mouse wheel or taps the pad.
     */
    private void drawZoomButtons(Canvas c) {
        float bw = 46f, bh = 46f, gap = 8f;
        // Keep clear of the screen-edge page-swipe strip (CockpitView/PageGesture eats ~66dp at
        // both screen edges) and of the right floating panel when it is shown.
        float bx = hudR - 82f - bw;
        float by = (mapT + mapB) * .5f - bh - gap * .5f;
        boolean canIn = mode == MODE_GALAXY ? gZoom < GALAXY_MAX_ZOOM - .01f : zoom < MAX_ZOOM - .01f;
        boolean canOut = mode == MODE_GALAXY ? gZoom > GALAXY_MIN_ZOOM + .01f : zoom > SYSTEM_MIN_ZOOM + .01f;
        drawZoomKey(c, "+", bx, by, bw, bh, canIn, "zoomin");
        drawZoomKey(c, "−", bx, by + bh + gap, bw, bh, canOut, "zoomout");
    }

    private void drawZoomKey(Canvas c, String glyph, float l, float t, float w2, float h2, boolean enabled, String key) {
        int border = enabled ? C.al(C.MINT, 215) : C.al(C.LINE2, 150);
        int fill = C.al(C.mix(themePanelColor(), C.PANEL2, .16f), 236);
        rr(l, t, l + w2, t + h2, 12f, fill);
        rrS(l, t, l + w2, t + h2, 12f, border, 1.5f);
        rr(l + 8f, t + 1.2f, l + 28f, t + 3.2f, 1f, C.al(C.MINT, enabled ? 190 : 80));
        textPlain(glyph, l + w2 * .5f, t + h2 * .5f + 8.5f, 25f, enabled ? C.CREAM : C.al(C.DIM, 170), true, true);
        hitOnly(key, l, t, l + w2, t + h2);
    }

    private void drawPlaceDot(StarAtlas.Place p, float x, float y, boolean normalCol) {
        boolean selected = p == target;
        if ("Star".equals(p.type) || "Planet".equals(p.type) || "Moon".equals(p.type)) {
            drawCelestial(p, x, y, bodyRadiusPx(p, zoom), selected);
            return;
        }
        drawBadge(p, x, y, symbolRadiusPx(p), selected);
    }

    /** Small circular position badge radius: 9.5–11dp at the detail tier, 6.5dp at overview. */
    private float symbolRadiusPx(StarAtlas.Place p) {
        if (p == null) return 6.5f;
        // R9 ground sites can be numerous around one planet: compact but clearly visible badges.
        if (isGroundType(p)) {
            if (zoom >= DETAIL_SHOW_ZOOM) return 5.2f + .8f * clamp01((zoom - DETAIL_SHOW_ZOOM) / (MAX_ZOOM - DETAIL_SHOW_ZOOM));
            return 5.0f;
        }
        if (zoom >= DETAIL_SHOW_ZOOM) {
            return 9.5f + 1.5f * clamp01((zoom - DETAIL_SHOW_ZOOM) / (MAX_ZOOM - DETAIL_SHOW_ZOOM));
        }
        return 6.5f;
    }

    /** Radius used for halos, labels and hit tests (celestial body radius or badge radius). */
    private float drawRadiusPx(StarAtlas.Place p) {
        if (p == null) return 4f;
        if ("Star".equals(p.type) || "Planet".equals(p.type) || "Moon".equals(p.type)) return bodyRadiusPx(p, zoom);
        return symbolRadiusPx(p);
    }

    /**
     * 17.0.6 (user): facility / landmark position symbol = small circular badge (dark body, thin
     * ring, inner glyph). Selection NEVER changes the size — it only adds a gold outline/glow.
     */
    private void drawBadge(StarAtlas.Place p, float x, float y, float r, boolean selected) {
        String type = p.type == null ? "" : p.type;
        if ("JumpPoint".equals(type)) {
            // jump gate keeps its diamond (dark fill + ring + bright centre)
            float d = r * 1.05f;
            path.reset();
            path.moveTo(x, y - d); path.lineTo(x + d * .86f, y);
            path.lineTo(x, y + d); path.lineTo(x - d * .86f, y); path.close();
            style(C.al(C.BG, 232), 0); canvas.drawPath(path, paint);
            style(selected ? GOLD : C.al(C.SKY, 235), selected ? 1.9f : 1.5f); canvas.drawPath(path, paint);
            dot(x, y, Math.max(1.4f, r * .20f), selected ? GOLD : C.SKY);
            if (selected) {
                ring(x, y, r + 3.5f, C.al(GOLD, 165), 1.5f);
                ring(x, y, r + 6.4f, C.al(GOLD, 62), 2.4f);
            }
            return;
        }
        boolean station = "Manmade".equals(type) || "Manmade_VisibleOnInteraction".equals(type);
        boolean landing = "LandingZone".equals(type);
        boolean outpost = "Outpost".equals(type);
        boolean lag = "LagrangePoint".equals(type);
        boolean poi = "PointOfInterest".equals(type) || "NavPoint".equals(type);
        int baseCol = typeColor(p);
        int ringCol = selected ? GOLD : baseCol;
        int symCol = selected ? C.lighten(GOLD, .18f) : C.lighten(baseCol, .12f);
        // gold halo OUTSIDE the badge (size stays identical whether selected or not)
        if (selected) {
            ring(x, y, r + 3.2f, C.al(GOLD, 150), 1.5f);
            ring(x, y, r + 6.0f, C.al(GOLD, 58), 2.4f);
        }
        rr(x - r, y - r, x + r, y + r, r, C.al(C.mix(C.BG, C.PANEL2, .30f), 238));
        rrS(x - r, y - r, x + r, y + r, r, C.al(ringCol, selected ? 250 : 205), selected ? 1.8f : 1.25f);
        float s = r * .50f;
        if (station) {
            // space station: ring + dot + four crosshair ticks
            ring(x, y, s * .84f, symCol, Math.max(1.0f, r * .10f));
            dot(x, y, Math.max(1.0f, s * .27f), symCol);
            for (int k = 0; k < 4; k++) {
                double a = k * Math.PI / 2 + Math.PI / 4;
                float cs = (float) Math.cos(a), sn = (float) Math.sin(a);
                line(x + cs * s * 1.02f, y + sn * s * 1.02f, x + cs * s * 1.40f, y + sn * s * 1.40f,
                        C.al(symCol, 215), Math.max(.9f, r * .085f));
            }
        } else if (landing) {
            // landing zone: triangle
            path.reset();
            path.moveTo(x, y - s * 1.18f); path.lineTo(x + s * 1.06f, y + s * .86f);
            path.lineTo(x - s * 1.06f, y + s * .86f); path.close();
            style(symCol, 0); canvas.drawPath(path, paint);
            style(C.al(C.BG, 205), Math.max(1.0f, r * .08f)); canvas.drawPath(path, paint);
        } else if (outpost) {
            // outpost: small square building + roof bar + doorway
            rr(x - s * .82f, y - s * .56f, x + s * .82f, y + s * .94f, 1.2f, symCol);
            rr(x - s * .98f, y - s * .88f, x + s * .98f, y - s * .62f, 1.0f, C.al(symCol, 235));
            rr(x - s * .22f, y + s * .02f, x + s * .22f, y + s * .94f, .8f, C.al(C.BG, 215));
        } else if (lag) {
            // Lagrange point: diamond
            path.reset();
            path.moveTo(x, y - s * 1.16f); path.lineTo(x + s * .95f, y);
            path.lineTo(x, y + s * 1.16f); path.lineTo(x - s * .95f, y); path.close();
            style(C.al(symCol, 238), Math.max(1.2f, r * .12f)); canvas.drawPath(path, paint);
        } else if (poi) {
            dot(x, y, Math.max(1.4f, s * .55f), symCol);
        } else {
            // asteroid / other small body: three pebbles
            dot(x - s * .45f, y - s * .20f, Math.max(.9f, s * .32f), symCol);
            dot(x + s * .36f, y - s * .36f, Math.max(.8f, s * .24f), C.al(symCol, 210));
            dot(x + s * .16f, y + s * .46f, Math.max(.8f, s * .26f), C.al(symCol, 210));
        }
    }

    // =====================================================================================
    // 17.0.6 celestial looks (real radius + colour/pattern fields from locations.json)
    // =====================================================================================
    private int bodyColor1(StarAtlas.Place p) {
        // R8: prefer the catalog's real star colour (locations.json now ships Nyx cyan, Pyro orange,
        // Stanton yellow); only fall back to the literal true-colour table when the field is absent.
        if (p != null && p.color != 0) return p.color;
        if (p != null && "Star".equals(p.type)) {
            int[] trueCol = starTrueColors(p);
            if (trueCol != null) return trueCol[0];
        }
        return typeColor(p);
    }

    private int bodyColor2(StarAtlas.Place p) {
        if (p != null && p.color2 != 0) return p.color2;
        if (p != null && "Star".equals(p.type)) {
            int[] trueCol = starTrueColors(p);
            if (trueCol != null) return trueCol[1];
        }
        return C.mix(bodyColor1(p), 0xFF000000, .45f);
    }

    /**
     * R8 star true colours (user): Nyx cyan, Pyro orange, Stanton yellow. Kept as a literal fallback
     * so the map is right even while locations.json still carries the older placeholder palette.
     */
    private static int[] starTrueColors(StarAtlas.Place p) {
        if (p == null || !"Star".equals(p.type)) return null;
        String k = StarAtlas.normalize((p.id == null ? "" : p.id) + "|" + (p.en == null ? "" : p.en)
                + "|" + (p.zh == null ? "" : p.zh) + "|" + (p.system == null ? "" : p.system));
        if (k.contains("nyx") || k.contains("尼克斯")) return new int[]{0xFF6FE6E0, 0xFF49C9D6};
        if (k.contains("pyro") || k.contains("派罗")) return new int[]{0xFFFF8E4F, 0xFFD94B22};
        if (k.contains("stanton") || k.contains("斯坦顿")) return new int[]{0xFFFFD27A, 0xFFFFF1C2};
        return null;
    }

    private int bodyHue(StarAtlas.Place p) {
        return bodyColor1(p);
    }

    /** Deterministic 0..1 pseudo-random per place id and salt (stable across frames). */
    private static float hs(String id, int k) {
        int h = (id == null ? 0 : id.hashCode()) * 0x9E3779B1 + k * 0x85EBCA77;
        h ^= h >>> 15; h *= 0x2C1B3C6D; h ^= h >>> 12; h *= 0x297A2D39; h ^= h >>> 15;
        return (h & 0x7fffffff) / (float) 0x7fffffff;
    }

    private void drawCelestial(StarAtlas.Place p, float x, float y, float r, boolean selected) {
        boolean star = "Star".equals(p.type), planet = "Planet".equals(p.type);
        int c1 = bodyColor1(p), c2 = bodyColor2(p);
        if (star) drawStarLook(x, y, r, c1, c2, p);
        else drawWorldLook(x, y, r, c1, c2, p);
        // indicator ring around every star / planet / moon (kept from the earlier design)
        int hue = bodyHue(p);
        float ringR = star ? r * 1.3f + 8f : planet ? r + 6f : r + 4.2f;
        int ringCol = C.mix(hue, C.CREAM, .28f);
        // 17.0.6: clearer thin pale-blue/white indicator rings (base ~.40, bright arc ~.82).
        ring(x, y, ringR, C.al(ringCol, selected ? 198 : 106), selected ? 2.0f : 1.35f);
        style(C.al(C.mix(hue, C.CREAM, .42f), selected ? 236 : 210), selected ? 2.2f : 1.6f);
        canvas.drawArc(x - ringR, y - ringR, x + ringR, y + ringR, -124f, 68f, false, paint);
        if (r >= 8f) {
            for (int k = 0; k < 4; k++) {
                double a = k * Math.PI / 2;
                float cs = (float) Math.cos(a), sn = (float) Math.sin(a);
                line(x + (ringR - 2.5f) * cs, y + (ringR - 2.5f) * sn,
                        x + (ringR + 2.5f) * cs, y + (ringR + 2.5f) * sn, C.al(ringCol, 124), 1.1f);
            }
        }
    }

    /**
     * 17.0.6-perf: static parts of a star/world look are pre-rendered once into a bitmap sprite
     * keyed by (place id, radius bucket ≈ ±6%); while zooming the same-bucket sprite is reused
     * with a plain matrix-scale draw. Animated parts (star flare rotation) stay live.
     */
    private BodySprite bodySprite(StarAtlas.Place p, float r, boolean star) {
        if (p == null || atlas == null || r < 3f) return null;
        syncSpriteCaches();
        int b = (int) Math.round(Math.log(r / 2f) / 0.115);
        String key = p.id + "|" + b + (star ? "|S" : "|W");
        BodySprite s = bodySprites.get(key);
        if (s != null && !s.bmp.isRecycled()) return s;
        s = renderBodySprite(p, r, star);
        if (s == null) return null;
        bodySprites.put(key, s);
        return s;
    }

    private BodySprite renderBodySprite(StarAtlas.Place p, float r, boolean star) {
        try {
            float m = star ? 3.05f : 1.32f;                 // sprite margin in body radii
            float rr = r;                                    // render at the exact radius: bucket
                                                             // reuse only rescales by ≤ ~6%
            int dim = (int) Math.ceil(2f * rr * m) + 2;
            if (dim < 8 || dim > 1024) return null;          // huge bodies keep the vector path
            Bitmap bmp = Bitmap.createBitmap(dim, dim, Bitmap.Config.ARGB_8888);
            Canvas bc = new Canvas(bmp);
            Canvas sv = canvas;
            canvas = bc;
            try {
                float cxy = dim * .5f;
                if (star) drawStarStatic(cxy, cxy, rr, bodyColor1(p), bodyColor2(p), p);
                else drawWorldStatic(cxy, cxy, rr, bodyColor1(p), bodyColor2(p), p);
            } finally {
                canvas = sv;
            }
            BodySprite s = new BodySprite();
            s.bmp = bmp; s.r = rr;
            s.bytes = bmp.getByteCount();
            spriteBytes += s.bytes;
            return s;
        } catch (Throwable t) {
            return null;
        }
    }

    private void drawSprite(BodySprite s, float x, float y, float r) {
        float half = s.bmp.getWidth() * .5f * (r / s.r);
        spriteRect.set(x - half, y - half, x + half, y + half);
        canvas.drawBitmap(s.bmp, null, spriteRect, spritePaint);
    }

    /** Star: soft corona, granular photosphere and dark sunspots (static part, sprite-cacheable). */
    private void drawStarLook(float x, float y, float r, int c1, int c2, StarAtlas.Place p) {
        BodySprite s = bodySprite(p, r, true);
        if (s != null) drawSprite(s, x, y, r);
        else drawStarStatic(x, y, r, c1, c2, p);
        // rotating flares stay live (per-frame animation, never baked into the sprite)
        float rot = (float) ((time / 12000.0) % (Math.PI * 2.0));
        for (int k = 0; k < 10; k++) {
            double a = rot + k * Math.PI * 2.0 / 10.0;
            float cs = (float) Math.cos(a), sn = (float) Math.sin(a);
            float len = r * (1.28f + .32f * hs(p.id, 40 + k));
            int alpha = 46 + (int) (58f * hs(p.id, 60 + k));
            line(x + cs * r * 1.04f, y + sn * r * 1.04f, x + cs * len, y + sn * len,
                    C.al(c1, alpha), Math.max(1.2f, r * .028f));
        }
    }

    private void drawStarStatic(float x, float y, float r, int c1, int c2, StarAtlas.Place p) {
        Paint halo = new Paint(Paint.ANTI_ALIAS_FLAG);
        halo.setShader(new RadialGradient(x, y, r * 3.0f,
                new int[]{C.al(c1, 138), C.al(c2, 58), C.al(c1, 0)},
                new float[]{0f, .42f, 1f}, Shader.TileMode.CLAMP));
        canvas.drawCircle(x, y, r * 3.0f, halo);
        int sv = canvas.save();
        Path clip = new Path(); clip.addCircle(x, y, r, Path.Direction.CW);
        canvas.clipPath(clip);
        Paint base = new Paint(Paint.ANTI_ALIAS_FLAG);
        base.setShader(new RadialGradient(x - r * .22f, y - r * .26f, r * 1.6f,
                new int[]{C.lighten(c2, .45f), C.lighten(c1, .12f), c1, C.mix(c2, 0xFF000000, .32f)},
                new float[]{0f, .34f, .74f, 1f}, Shader.TileMode.CLAMP));
        canvas.drawCircle(x, y, r, base);
        int n = (int) clamp(20f + r * .55f, 20f, 90f);
        for (int k = 0; k < n; k++) {
            float a = hs(p.id, 100 + k) * (float) (Math.PI * 2.0);
            float rr = (float) Math.sqrt(hs(p.id, 300 + k)) * r * .84f;
            float gx = x + (float) Math.cos(a) * rr, gy = y + (float) Math.sin(a) * rr;
            float gr = r * (.022f + .05f * hs(p.id, 500 + k));
            int gc = (k % 3 == 0) ? C.al(C.lighten(c2, .35f), 72)
                    : (k % 3 == 1 ? C.al(C.lighten(c1, .42f), 62) : C.al(c2, 72));
            dot(gx, gy, gr, gc);
        }
        for (int k = 0; k < 3; k++) {
            float a = hs(p.id, 700 + k) * (float) (Math.PI * 2.0);
            float rr = (float) Math.sqrt(hs(p.id, 720 + k)) * r * .52f;
            dot(x + (float) Math.cos(a) * rr, y + (float) Math.sin(a) * rr,
                    r * (.05f + .04f * hs(p.id, 740 + k)), C.al(C.mix(c2, 0xFF000000, .45f), 108));
        }
        style(C.al(C.lighten(c2, .55f), 92), Math.max(1.2f, r * .035f));
        canvas.drawArc(x - r * .66f, y - r * .66f, x + r * .66f, y + r * .66f, -155f, 95f, false, paint);
        style(C.al(C.lighten(c1, .5f), 72), Math.max(1.0f, r * .025f));
        canvas.drawArc(x - r * .82f, y - r * .82f, x + r * .82f, y + r * .82f, 20f, 70f, false, paint);
        Paint shade = new Paint(Paint.ANTI_ALIAS_FLAG);
        shade.setShader(new RadialGradient(x - r * .30f, y - r * .32f, r * 1.85f,
                new int[]{0x00FFFFFF, 0x00FFFFFF, 0x55000000, 0xAA000000},
                new float[]{0f, .45f, .82f, 1f}, Shader.TileMode.CLAMP));
        canvas.drawCircle(x, y, r, shade);
        canvas.restoreToCount(sv);
        ring(x, y, r, C.al(C.lighten(c1, .35f), 205), Math.max(1.1f, r * .016f));
    }

    private void buildAsteroidPath(Path out, float x, float y, float r, String id) {
        out.reset();
        int n = 16;
        for (int i = 0; i < n; i++) {
            double a = i * Math.PI * 2.0 / n;
            float rr = r * (.80f + .28f * hs(id, 900 + i));
            float px = x + (float) Math.cos(a) * rr, py = y + (float) Math.sin(a) * rr;
            if (i == 0) out.moveTo(px, py); else out.lineTo(px, py);
        }
        out.close();
    }

    /** Planet / moon: sphere gradient + pattern clipped to its disk (asteroid: irregular rock clip). */
    private void drawWorldLook(float x, float y, float r, int c1, int c2, StarAtlas.Place p) {
        // 17.0.6-perf: the whole world look is static (no per-frame animation) — sprite-cached.
        BodySprite s = bodySprite(p, r, false);
        if (s != null) { drawSprite(s, x, y, r); return; }
        drawWorldStatic(x, y, r, c1, c2, p);
    }

    private void drawWorldStatic(float x, float y, float r, int c1, int c2, StarAtlas.Place p) {
        String pat = p.pattern == null ? "" : p.pattern;
        if (pat.isEmpty()) pat = "rocky";
        boolean asteroid = "asteroid".equals(pat);
        if (!asteroid && ("gas".equals(pat) || "ice".equals(pat))) {
            Paint halo = new Paint(Paint.ANTI_ALIAS_FLAG);
            halo.setShader(new RadialGradient(x, y, r * 1.24f,
                    new int[]{C.al(c2, 48), C.al(c1, 22), C.al(c1, 0)},
                    new float[]{.72f, .86f, 1f}, Shader.TileMode.CLAMP));
            canvas.drawCircle(x, y, r * 1.24f, halo);
        }
        Path clip = new Path();
        if (asteroid) buildAsteroidPath(clip, x, y, r, p.id);
        else clip.addCircle(x, y, r, Path.Direction.CW);
        int sv = canvas.save();
        canvas.clipPath(clip);
        Paint base = new Paint(Paint.ANTI_ALIAS_FLAG);
        boolean terran = "terran".equals(pat);
        int light = C.lighten(c1, .38f);
        int mid = terran ? C.mix(c1, 0xFF000000, .30f) : c2;
        int dark = C.mix(mid, 0xFF000000, .52f);
        base.setShader(new RadialGradient(x - r * .34f, y - r * .38f, r * 1.72f,
                new int[]{light, c1, mid, dark}, new float[]{0f, .36f, .74f, 1f}, Shader.TileMode.CLAMP));
        canvas.drawCircle(x, y, r, base);
        if (r >= 7f) {
            switch (pat) {
                case "gas": gasPattern(x, y, r, c1, c2, p); break;
                case "ice": icePattern(x, y, r, c1, c2, p); break;
                case "lava": lavaPattern(x, y, r, c1, c2, p); break;
                case "urban": urbanPattern(x, y, r, c1, c2, p); break;
                case "terran": terranPattern(x, y, r, c1, c2, p); break;
                case "asteroid": rockyPattern(x, y, r, c1, c2, p, true); break;
                default: rockyPattern(x, y, r, c1, c2, p, false);
            }
        }
        Paint shade = new Paint(Paint.ANTI_ALIAS_FLAG);
        shade.setShader(new RadialGradient(x - r * .34f, y - r * .36f, r * 1.9f,
                new int[]{0x00FFFFFF, 0x00FFFFFF, 0x55000000, 0xBB000000},
                new float[]{0f, .42f, .82f, 1f}, Shader.TileMode.CLAMP));
        canvas.drawCircle(x, y, r, shade);
        canvas.restoreToCount(sv);
        if (asteroid) {
            style(C.al(C.lighten(c1, .25f), 190), Math.max(1.0f, r * .014f));
            canvas.drawPath(clip, paint);
        } else {
            ring(x, y, r, C.al(C.lighten(c1, .28f), 185), Math.max(1.0f, r * .012f));
            if (r >= 7f) ring(x, y, r + 1.2f, C.al(c2, 70), 1.0f);
        }
    }

    private void gasPattern(float x, float y, float r, int c1, int c2, StarAtlas.Place p) {
        int bands = (int) clamp(7f + r * .05f, 7f, 16f);
        float bh = (2f * r) / bands;
        for (int k = 0; k < bands; k++) {
            float cy = y - r + (k + .5f) * bh + (hs(p.id, 1100 + k) - .5f) * bh * .35f;
            float hh = bh * (.55f + .45f * hs(p.id, 1200 + k));
            int col = C.mix(c1, c2, .12f + .68f * hs(p.id, 1300 + k));
            if (k % 3 == 0) col = C.lighten(col, .14f);
            int a = 74 + (int) (76f * hs(p.id, 1400 + k));
            Paint bp = new Paint(Paint.ANTI_ALIAS_FLAG);
            bp.setStyle(Paint.Style.FILL); bp.setColor(C.al(col, a));
            canvas.drawOval(new RectF(x - r * 1.08f, cy - hh * .5f, x + r * 1.08f, cy + hh * .5f), bp);
        }
        for (int k = 0; k < 3; k++) {
            float yy = y + (hs(p.id, 1500 + k) * 1.4f - .7f) * r;
            style(C.al(C.lighten(c1, .35f), 62), Math.max(1f, r * .012f));
            canvas.drawOval(new RectF(x - r * .98f, yy - r * .02f, x + r * .98f, yy + r * .02f), paint);
        }
        float sx = x - r * (.18f + .12f * hs(p.id, 1600)), sy = y + r * (.06f + .16f * hs(p.id, 1601));
        float srx = r * (.22f + .08f * hs(p.id, 1602)), sry = srx * .58f;
        Paint sp = new Paint(Paint.ANTI_ALIAS_FLAG); sp.setStyle(Paint.Style.FILL);
        sp.setShader(new RadialGradient(sx, sy, srx,
                new int[]{C.al(C.lighten(c1, .45f), 215), C.al(C.mix(c1, c2, .5f), 190), C.al(c2, 130)},
                new float[]{0f, .55f, 1f}, Shader.TileMode.CLAMP));
        canvas.drawOval(new RectF(sx - srx, sy - sry, sx + srx, sy + sry), sp);
        style(C.al(C.lighten(c1, .5f), 160), Math.max(1.2f, r * .014f));
        canvas.drawArc(new RectF(sx - srx * .78f, sy - sry * .78f, sx + srx * .78f, sy + sry * .78f), -200f, 210f, false, paint);
    }

    private void icePattern(float x, float y, float r, int c1, int c2, StarAtlas.Place p) {
        for (int k = 0; k < 7; k++) {
            float a = hs(p.id, 1700 + k) * (float) Math.PI;
            float cx = x + (hs(p.id, 1710 + k) - .5f) * r * 1.1f, cy = y + (hs(p.id, 1720 + k) - .5f) * r * 1.2f;
            float rw = r * (.35f + .4f * hs(p.id, 1730 + k)), rh = rw * (.16f + .18f * hs(p.id, 1740 + k));
            canvas.save();
            canvas.rotate((float) Math.toDegrees(a), cx, cy);
            Paint cp = new Paint(Paint.ANTI_ALIAS_FLAG);
            cp.setStyle(Paint.Style.FILL);
            cp.setColor(C.al(k % 2 == 0 ? C.lighten(c1, .45f) : C.lighten(C.CREAM, .5f), 36 + (int) (44f * hs(p.id, 1750 + k))));
            canvas.drawOval(new RectF(cx - rw, cy - rh, cx + rw, cy + rh), cp);
            canvas.restore();
        }
        for (int k = 0; k < 7; k++) {
            float a0 = hs(p.id, 1800 + k) * (float) (Math.PI * 2);
            float rr = r * (.25f + .55f * hs(p.id, 1810 + k));
            float px = x + (float) Math.cos(a0) * rr, py = y + (float) Math.sin(a0) * rr;
            float ang = a0 + 1.2f + hs(p.id, 1820 + k) * 1.6f;
            float len = r * (.25f + .45f * hs(p.id, 1830 + k));
            float ex = px + (float) Math.cos(ang) * len, ey = py + (float) Math.sin(ang) * len;
            float mx = (px + ex) * .5f + (hs(p.id, 1840 + k) - .5f) * r * .14f;
            float my = (py + ey) * .5f + (hs(p.id, 1850 + k) - .5f) * r * .14f;
            boolean bright = k % 3 == 0;
            style(C.al(bright ? C.lighten(c1, .55f) : C.mix(c2, 0xFF000000, .25f), bright ? 95 : 130), Math.max(1.0f, r * .012f));
            path.reset(); path.moveTo(px, py); path.lineTo(mx, my); path.lineTo(ex, ey); canvas.drawPath(path, paint);
        }
        Paint cap = new Paint(Paint.ANTI_ALIAS_FLAG); cap.setStyle(Paint.Style.FILL);
        cap.setShader(new RadialGradient(x, y - r * .88f, r * .42f,
                new int[]{C.al(C.lighten(c1, .6f), 120), C.al(C.lighten(c1, .5f), 0)},
                new float[]{0f, 1f}, Shader.TileMode.CLAMP));
        canvas.drawCircle(x, y - r * .88f, r * .42f, cap);
    }

    private void lavaPattern(float x, float y, float r, int c1, int c2, StarAtlas.Place p) {
        for (int k = 0; k < 5; k++) {
            float cx = x + (hs(p.id, 1900 + k) - .5f) * r * 1.1f, cy = y + (hs(p.id, 1910 + k) - .5f) * r * 1.1f;
            float rw = r * (.22f + .28f * hs(p.id, 1920 + k)), rh = rw * (.55f + .4f * hs(p.id, 1930 + k));
            Paint pp = new Paint(Paint.ANTI_ALIAS_FLAG); pp.setStyle(Paint.Style.FILL);
            pp.setColor(C.al(C.mix(c2, 0xFF000000, .35f), 95));
            canvas.drawOval(new RectF(cx - rw, cy - rh, cx + rw, cy + rh), pp);
        }
        for (int k = 0; k < 9; k++) {
            float a0 = hs(p.id, 2000 + k) * (float) (Math.PI * 2);
            float rr = r * (.15f + .65f * hs(p.id, 2010 + k));
            float px = x + (float) Math.cos(a0) * rr, py = y + (float) Math.sin(a0) * rr;
            float ang = a0 + 1.6f + hs(p.id, 2020 + k) * 1.8f;
            float len = r * (.16f + .38f * hs(p.id, 2030 + k));
            path.reset(); path.moveTo(px, py);
            float cx = px, cy = py;
            for (int s = 1; s <= 3; s++) {
                ang += (hs(p.id, 2040 + k * 4 + s) - .5f) * .8f;
                float step = len / 3f;
                cx += (float) Math.cos(ang) * step; cy += (float) Math.sin(ang) * step;
                path.lineTo(cx, cy);
            }
            style(C.al(C.mix(c1, 0xFFFF6A1A, .35f), 62), Math.max(2.2f, r * .045f)); canvas.drawPath(path, paint);
            style(C.al(C.lighten(c1, .25f), 225), Math.max(1.2f, r * .018f)); canvas.drawPath(path, paint);
        }
        for (int k = 0; k < 4; k++) {
            float a = hs(p.id, 2100 + k) * (float) (Math.PI * 2);
            float rr = r * (.2f + .55f * hs(p.id, 2110 + k));
            float hx = x + (float) Math.cos(a) * rr, hy = y + (float) Math.sin(a) * rr;
            float hr = r * (.10f + .06f * hs(p.id, 2120 + k));
            Paint hp = new Paint(Paint.ANTI_ALIAS_FLAG); hp.setStyle(Paint.Style.FILL);
            hp.setShader(new RadialGradient(hx, hy, hr,
                    new int[]{C.al(C.lighten(c1, .35f), 165), C.al(c1, 70), C.al(c1, 0)},
                    new float[]{0f, .5f, 1f}, Shader.TileMode.CLAMP));
            canvas.drawCircle(hx, hy, hr, hp);
        }
    }

    private void urbanPattern(float x, float y, float r, int c1, int c2, StarAtlas.Place p) {
        for (int k = 0; k < 4; k++) {
            float a = hs(p.id, 2200 + k) * (float) Math.PI;
            float cx = x + (hs(p.id, 2210 + k) - .5f) * r * 1.05f, cy = y + (hs(p.id, 2220 + k) - .5f) * r * 1.05f;
            float rw = r * (.26f + .26f * hs(p.id, 2230 + k)), rh = rw * (.5f + .4f * hs(p.id, 2240 + k));
            canvas.save();
            canvas.rotate((float) Math.toDegrees(a), cx, cy);
            Paint pp = new Paint(Paint.ANTI_ALIAS_FLAG); pp.setStyle(Paint.Style.FILL);
            pp.setColor(C.al(C.mix(c2, 0xFF000000, .18f), 118));
            canvas.drawOval(new RectF(cx - rw, cy - rh, cx + rw, cy + rh), pp);
            canvas.restore();
        }
        int lights = (int) clamp(34f + r * .5f, 34f, 120f);
        for (int k = 0; k < lights; k++) {
            float a = hs(p.id, 2300 + k) * (float) (Math.PI * 2);
            float rr = (float) Math.sqrt(hs(p.id, 2310 + k)) * r * .84f;
            float lx = x + (float) Math.cos(a) * rr, ly = y + (float) Math.sin(a) * rr;
            int col = k % 5 == 0 ? 0xFFFFF3C4 : (k % 5 == 1 ? 0xFF9FE0FF : 0xFFFFD27A);
            dot(lx, ly, Math.max(.7f, r * (.008f + .012f * hs(p.id, 2320 + k))),
                    C.al(col, 150 + (int) (80f * hs(p.id, 2330 + k))));
        }
        for (int k = 0; k < 3; k++) {
            float yy = y + (hs(p.id, 2340 + k) - .5f) * r * 1.2f;
            style(C.al(C.lighten(c1, .4f), 46), Math.max(1f, r * .012f));
            canvas.drawArc(new RectF(x - r * .9f, yy - r * .35f, x + r * .9f, yy + r * .35f), 190f, 130f, false, paint);
        }
    }

    /** Terran world (Nyx I): blue ocean base + green continents + white cloud bands + ice caps. */
    private void terranPattern(float x, float y, float r, int c1, int c2, StarAtlas.Place p) {
        for (int k = 0; k < 6; k++) {
            float a = hs(p.id, 2700 + k) * (float) (Math.PI * 2);
            float rr = r * (.15f + .62f * hs(p.id, 2710 + k));
            float cx = x + (float) Math.cos(a) * rr, cy = y + (float) Math.sin(a) * rr;
            int lobes = 3 + (int) (hs(p.id, 2720 + k) * 3);
            float baseAng = hs(p.id, 2730 + k) * (float) Math.PI;
            for (int j = 0; j < lobes; j++) {
                float la = baseAng + j * 1.1f;
                float lx = cx + (float) Math.cos(la) * r * (.08f + .10f * hs(p.id, 2740 + k * 5 + j));
                float ly = cy + (float) Math.sin(la) * r * (.06f + .07f * hs(p.id, 2750 + k * 5 + j));
                float rw = r * (.14f + .12f * hs(p.id, 2760 + k * 5 + j));
                float rh = rw * (.55f + .35f * hs(p.id, 2770 + k * 5 + j));
                canvas.save();
                canvas.rotate((float) Math.toDegrees(baseAng + j * .7f), lx, ly);
                Paint lp = new Paint(Paint.ANTI_ALIAS_FLAG);
                lp.setStyle(Paint.Style.FILL);
                int lc = C.mix(c2, C.lighten(c2, .30f), hs(p.id, 2780 + k * 5 + j));
                lp.setColor(C.al(lc, 205));
                canvas.drawOval(new RectF(lx - rw, ly - rh, lx + rw, ly + rh), lp);
                canvas.restore();
            }
        }
        // white cloud bands / swirls
        for (int k = 0; k < 7; k++) {
            float a = hs(p.id, 2800 + k) * (float) Math.PI;
            float cx = x + (hs(p.id, 2810 + k) - .5f) * r * 1.15f, cy = y + (hs(p.id, 2820 + k) - .5f) * r * 1.15f;
            float rw = r * (.30f + .45f * hs(p.id, 2830 + k)), rh = rw * (.10f + .14f * hs(p.id, 2840 + k));
            canvas.save();
            canvas.rotate((float) Math.toDegrees(a), cx, cy);
            Paint cp = new Paint(Paint.ANTI_ALIAS_FLAG);
            cp.setStyle(Paint.Style.FILL);
            cp.setColor(C.al(C.lighten(C.CREAM, .30f), 84 + (int) (92f * hs(p.id, 2850 + k))));
            canvas.drawOval(new RectF(cx - rw, cy - rh, cx + rw, cy + rh), cp);
            canvas.restore();
        }
        Paint cap = new Paint(Paint.ANTI_ALIAS_FLAG);
        cap.setStyle(Paint.Style.FILL);
        cap.setColor(C.al(C.lighten(C.CREAM, .42f), 140));
        canvas.drawOval(new RectF(x - r * .86f, y - r * 1.03f, x + r * .86f, y - r * .70f), cap);
        canvas.drawOval(new RectF(x - r * .86f, y + r * .72f, x + r * .86f, y + r * 1.04f), cap);
    }

    private void rockyPattern(float x, float y, float r, int c1, int c2, StarAtlas.Place p, boolean asteroid) {
        for (int k = 0; k < 3; k++) {
            float a = hs(p.id, 2400 + k) * (float) Math.PI;
            float cx = x + (hs(p.id, 2410 + k) - .5f) * r, cy = y + (hs(p.id, 2420 + k) - .5f) * r;
            float rw = r * (.28f + .30f * hs(p.id, 2430 + k)), rh = rw * (.5f + .4f * hs(p.id, 2440 + k));
            canvas.save();
            canvas.rotate((float) Math.toDegrees(a), cx, cy);
            Paint pp = new Paint(Paint.ANTI_ALIAS_FLAG); pp.setStyle(Paint.Style.FILL);
            pp.setColor(C.al(C.mix(c2, 0xFF000000, .22f), asteroid ? 130 : 72));
            canvas.drawOval(new RectF(cx - rw, cy - rh, cx + rw, cy + rh), pp);
            canvas.restore();
        }
        int n = (int) clamp((asteroid ? 8f : 11f) + r * .28f, 8f, 46f);
        for (int k = 0; k < n; k++) {
            float a = hs(p.id, 2500 + k) * (float) (Math.PI * 2);
            float rr = (float) Math.sqrt(hs(p.id, 2510 + k)) * r * .84f;
            float cx = x + (float) Math.cos(a) * rr, cy = y + (float) Math.sin(a) * rr;
            float cr = r * (.035f + .075f * hs(p.id, 2520 + k));
            dot(cx, cy, cr, C.al(C.mix(c2, 0xFF000000, .30f), 76 + (int) (68f * hs(p.id, 2530 + k))));
            style(C.al(C.lighten(c1, .34f), 88), Math.max(.8f, r * .012f));
            canvas.drawArc(new RectF(cx - cr, cy - cr, cx + cr, cy + cr), -172f, 110f, false, paint);
        }
        for (int k = 0; k < 3; k++) {
            float a = hs(p.id, 2600 + k) * (float) (Math.PI * 2);
            float rr = r * (.2f + .5f * hs(p.id, 2610 + k));
            float cx = x + (float) Math.cos(a) * rr, cy = y + (float) Math.sin(a) * rr;
            Paint bp = new Paint(Paint.ANTI_ALIAS_FLAG); bp.setStyle(Paint.Style.FILL);
            bp.setColor(C.al(C.lighten(c1, .28f), 42));
            canvas.drawOval(new RectF(cx - r * .16f, cy - r * .10f, cx + r * .16f, cy + r * .10f), bp);
        }
    }

    private void drawRouteLine() {
        RouteInfo r = routeInfo;
        if (r == null || atlas == null) return;
        if (r.samePlace) return;
        if (localQuantumActive) return; // R8: live auto-QT flow takes visual precedence over the plotted route
        int fuel = routeFuelState(r);
        int base, hi, pale;
        if (fuel == 2) { base = ROUTE_RED; hi = ROUTE_RED_HI; pale = ROUTE_RED_PALE; }
        else { base = QBLUE; hi = QBLUE_HI; pale = QBLUE_PALE; }
        float strength = fuel == 2 ? .92f : 1f;
        float[] s0 = ppos(r.start), sa = ppos(r.startAnchor), ga = ppos(r.gateA), gb = ppos(r.gateB);
        float[] tb = ppos(r.targetAnchor), t0 = ppos(r.target);
        if (r.crossSystem) {
            if (r.start != null && r.start.system.equals(systemId) && r.startAnchor != null) {
                if (r.startNonQt && s0 != null && sa != null) dashed(s0[0], s0[1], sa[0], sa[1], C.al(C.HOT, 175), 1.8f, 6f, 5f);
                if (sa != null && ga != null) routeFlow(sa[0], sa[1], ga[0], ga[1], 0f, base, hi, pale, strength, 1.25f, 1f, 1f);
            }
            if (r.gateB != null && r.gateB.hasXyz && r.gateB.system.equals(systemId) && r.targetAnchor != null && r.targetAnchor.hasXyz)
                if (gb != null && tb != null) routeFlow(gb[0], gb[1], tb[0], tb[1], 0f, base, hi, pale, strength, 1.25f, 1f, 1f);
            if (r.targetNonQt && r.targetAnchor != null && r.targetAnchor.hasXyz && r.target != null && r.target.hasXyz && r.target.system.equals(systemId))
                if (tb != null && t0 != null) dashed(tb[0], tb[1], t0[0], t0[1], C.al(C.HOT, 185), 1.8f, 6f, 5f);
            return;
        }
        if (r.start != null && r.startAnchor != null && r.start.hasXyz && r.startAnchor.hasXyz && r.startNonQt)
            if (s0 != null && sa != null) dashed(s0[0], s0[1], sa[0], sa[1], C.al(C.HOT, 175), 1.8f, 6f, 5f);
        if (r.startAnchor != null && r.targetAnchor != null && !r.startAnchor.id.equals(r.targetAnchor.id)
                && r.startAnchor.hasXyz && r.targetAnchor.hasXyz)
            if (sa != null && tb != null) routeFlow(sa[0], sa[1], tb[0], tb[1], 0f, base, hi, pale, strength, 1.25f, 1f, 1f);
        if (r.targetNonQt && r.targetAnchor != null && r.target != null && r.targetAnchor.hasXyz && r.target.hasXyz)
            if (tb != null && t0 != null) dashed(tb[0], tb[1], t0[0], t0[1], C.al(C.HOT, 185), 1.8f, 6f, 5f);
    }

    private void drawMemberPins(Canvas c) {
        memberChips.clear();
        if (!squadActive() || atlas == null) return;
        HashMap<String, Integer> crowd = new HashMap<>();
        for (SquadState.Member m : squad.room.members) {
            if (squad.selfId.equals(m.id)) continue;
            StarAtlas.Place p = at(m, now);
            if (p == null || !p.hasXyz || !p.system.equals(systemId)) continue;
            float[] q = pos(p);
            float x = q[0], y = q[1];
            if (x < mapL - 20f || x > mapR + 20f || y < mapT - 20f || y > mapB + 20f) continue;
            int off = crowd.containsKey(p.id) ? crowd.get(p.id) : 0;
            crowd.put(p.id, off + 1);
            // 17.0.6-Alpha1261230_8 11b：成员 pin 与玩家标记同款「光点 + 常显 ID」，
            // 光点颜色 = 成员报警色（squadDotTone 口径近似）；同地点多人按既有 off 逻辑错开，
            // ID 小标签随 off 向上堆叠避免互相覆盖。选中成员保留金色脉冲外圈。
            float ox = x + off * 5f, oy = y - off * 5f;
            int tone = memberTone(m);
            drawGlowDot(ox, oy, 1f, tone);
            // 17.0.6-Alpha1261231_1 #14：ID 小标签改到地点标签之后再画（drawMemberIdChips），
            // 之前画在地点标签之下，队友停在同名地点时常被「奥里森 Orison」整块盖住只剩尾字符。
            memberChips.add(new Object[]{ox, oy - off * 24f, limitName(m.name, 10), tone});
            if (m.id.equals(memberId)) ring(ox, oy, 15f + 1.8f * (.5f + .5f * (float) Math.sin(time / 450.0)), C.al(C.HOT, 190), 1.6f);
        }
    }

    /** 成员 ID 小标签：在地点标签之后绘制，保证队友 ID 不被地点名盖住（位置由 drawMemberPins 算好）。 */
    private void drawMemberIdChips(Canvas c) {
        for (Object[] chip : memberChips) drawIdChip((Float) chip[0], (Float) chip[1], (String) chip[2], (Integer) chip[3]);
    }

    /** Screen position of a place when it has chart coordinates, otherwise null. */
    private float[] ppos(StarAtlas.Place p) {
        return p != null && p.hasXyz ? pos(p) : null;
    }

    private void tagPlace(StarAtlas.Place p, int col, float fs, boolean force) {
        tagPlaceCached(p, col, fs, force, null);
    }

    private void tagPlaceCached(StarAtlas.Place p, int col, float fs, boolean force, String cacheId) {
        float[] q = pos(p);
        // Selected / current place labels keep the full station name (long English station names
        // used to be cut at 20 chars, hiding part of the name the user just focused).
        boolean onlyName = placeEn(p).isEmpty();
        float bodyR = labelRadiusPx(p);
        // R8: anchors are the decluttered badge/body positions, so labels only need to clear their
        // own badge (the de-overlap solver already keeps badges off planet discs).
        bodyR = Math.max(bodyR, drawRadiusPx(p) + 4f);
        tagBiCached(limitName(placeName(p), force ? (onlyName ? 38 : 28) : 20),
                limitName(placeEn(p), force ? 42 : 34), q[0], q[1],
                bodyR, col, fs, force, cacheId);
    }

    /**
     * Label stand-off radius. At the detail tier a planet's label sits clear of its station
     * indicator rings, so names no longer cover the smaller facility badges on the rings.
     */
    private float labelRadiusPx(StarAtlas.Place p) {
        return drawRadiusPx(p);
    }

    /**
     * Stacked CN/EN place label: Chinese big main line + English small line underneath (single
     * language → one line), placed just outside the body (bodyR) and avoiding earlier labels.
     */
    private boolean tag(String title, float x, float y, int col, float fs, boolean force) {
        return tagBi(title, "", x, y, 0f, col, fs, force);
    }

    private boolean tagBi(String main, String en, float x, float y, float bodyR, int col, float fs, boolean force) {
        return tagBiCached(main, en, x, y, bodyR, col, fs, force, null);
    }

    /**
     * 17.0.6-perf: when {@code cacheId} is set and the label layout inputs are unchanged
     * (labelReuse), the previously solved slot is reused directly — the 56-slot fan search only
     * runs again when the layout key / visible set / label flags change.
     */
    private boolean tagBiCached(String main, String en, float x, float y, float bodyR, int col, float fs, boolean force, String cacheId) {
        if (main == null || main.isEmpty() || labelUsed >= 160) return false;
        String t = limitName(main, 38);
        String t2 = en == null ? "" : limitName(en, 42);
        if (cacheId != null && labelReuse) {
            float[] slot = labelSlotCache.get(cacheId);
            if (slot == null) return false;
            float l = slot[0], tp = slot[1], tw = slot[2], th = slot[3];
            labelRects.add(obtainRect(l, tp, l + tw, tp + th));
            labelUsed++;
            tagLeader(x, y, l, tp, tw, th, col);
            tagChip(t, t2, l, tp, tw, th, col, slot[4], slot[5]);
            return true;
        }
        boolean two = !t2.isEmpty();
        // Compact mode for dense overview labels: smaller second line, tighter chip padding.
        boolean mini = fs <= 11.6f;
        float fs2 = two ? (mini ? Math.max(7.6f, Math.min(8.0f, fs * .74f)) : Math.max(9.5f, fs * 0.66f)) : 0f;
        float padX = mini ? 11f : 16f;
        float tw = Math.max(mini ? 34f : 46f, measure(t, fs, true) + padX);
        if (two) tw = Math.max(tw, measure(t2, fs2, false) + padX);
        tw = Math.min(tw, Math.min(360f, mapW * .46f));
        float th = mini ? (fs + (two ? fs2 + 8f : 5f)) : (fs + 11f + (two ? fs2 + 6f : 0f));
        float gap = mini ? Math.max(10f, bodyR + 6f) : Math.max(14f, bodyR + 10f);
        // Dispersed candidate slots: five expanding rings in the four cardinal directions plus
        // four diagonals (leader lines connect displaced names back to their point). This fans the
        // dense always-on station names out over free map space instead of stacking them.
        ArrayList<float[]> slots = new ArrayList<>();
        // R9: labels may be omitted but NEVER overlap; wide slot fan (with leader lines) lets crowded
        // clusters find a free slot instead of forcing an overlap. Only selected/current are forced.
        float[] ringK = {1f, 1.45f, 2.0f, 2.7f, 3.6f, 4.7f, 6.0f, 7.4f};
        float maxRad = 380f;
        for (float k : ringK) {
            float rad = Math.min(maxRad, gap * k);
            slots.add(new float[]{x + rad, y - th * .5f});
            slots.add(new float[]{x - rad - tw, y - th * .5f});
            slots.add(new float[]{x - tw * .5f, y + rad});
            slots.add(new float[]{x - tw * .5f, y - rad - th});
            if (k >= 1.5f) {
                float dd = rad * .82f;
                slots.add(new float[]{x + dd - tw * .5f, y - dd - th * .5f});
                slots.add(new float[]{x - dd - tw * .5f, y - dd - th * .5f});
                slots.add(new float[]{x + dd - tw * .5f, y + dd - th * .5f});
                slots.add(new float[]{x - dd - tw * .5f, y + dd - th * .5f});
            }
        }
        float clashPad = mini ? 0.8f : 3f;
        RectF lp = new RectF(M, leftPanelT, leftR, leftPanelB);
        RectF rp = rightVisible ? new RectF(rightL, rightPanelT, rightR, rightPanelB) : null;
        for (float[] slot : slots) {
            float l = slot[0], tp = slot[1];
            if (l < mapL + 6f || l + tw > mapR - 6f || tp < mapT + 48f || tp + th > mapB - 26f) continue;
            RectF cr = new RectF(l, tp, l + tw, tp + th);
            if (RectF.intersects(cr, lp) || (rp != null && RectF.intersects(cr, rp))) continue;
            boolean iconHit = false;
            for (RectF r : iconRects) {
                if (l < r.right + 1.2f && l + tw > r.left - 1.2f && tp < r.bottom + 1.2f && tp + th > r.top - 1.2f) { iconHit = true; break; }
            }
            if (iconHit) continue;
            boolean clash = false;
            for (RectF r : labelRects) {
                if (l < r.right + clashPad && l + tw > r.left - clashPad && tp < r.bottom + clashPad && tp + th > r.top - clashPad) { clash = true; break; }
            }
            if (clash) continue;
            labelRects.add(obtainRect(l, tp, l + tw, tp + th));
            labelUsed++;
            if (cacheId != null) labelSlotCache.put(cacheId, new float[]{l, tp, tw, th, fs, fs2});
            tagLeader(x, y, l, tp, tw, th, col);
            tagChip(t, t2, l, tp, tw, th, col, fs, fs2);
            return true;
        }
        if (force) {
            // No free slot: pick the in-bounds candidate with the least overlap so the name is
            // never dropped (user requirement) while keeping it as readable as the dense view allows.
            float l = clamp(x + gap, mapL + 6f, Math.max(mapL + 6f, mapR - 6f - tw));
            float tp = clamp(y - th * .5f, mapT + 48f, Math.max(mapT + 48f, mapB - 26f - th));
            float bestArea = Float.MAX_VALUE;
            for (float[] slot : slots) {
                float cl = slot[0], ct = slot[1];
                if (cl < mapL + 6f || cl + tw > mapR - 6f || ct < mapT + 48f || ct + th > mapB - 26f) continue;
                float area = 0f;
                for (RectF r : labelRects) {
                    float ow = Math.min(cl + tw, r.right) - Math.max(cl, r.left);
                    float oh = Math.min(ct + th, r.bottom) - Math.max(ct, r.top);
                    if (ow > 0f && oh > 0f) area += ow * oh;
                }
                for (RectF r : iconRects) {
                    float ow = Math.min(cl + tw, r.right) - Math.max(cl, r.left);
                    float oh = Math.min(ct + th, r.bottom) - Math.max(ct, r.top);
                    if (ow > 0f && oh > 0f) area += ow * oh * 4f;
                }
                if (RectF.intersects(new RectF(cl, ct, cl + tw, ct + th), lp)) area += tw * th * 10f;
                if (rp != null && RectF.intersects(new RectF(cl, ct, cl + tw, ct + th), rp)) area += tw * th * 10f;
                if (area < bestArea) { bestArea = area; l = cl; tp = ct; }
            }
            labelRects.add(obtainRect(l, tp, l + tw, tp + th));
            labelUsed++;
            if (cacheId != null) labelSlotCache.put(cacheId, new float[]{l, tp, tw, th, fs, fs2});
            tagLeader(x, y, l, tp, tw, th, col);
            tagChip(t, t2, l, tp, tw, th, col, fs, fs2);
            return true;
        }
        return false;
    }

    /** Thin leader line from a label chip to its (possibly far) map point when displaced by avoidance. */
    private void tagLeader(float x, float y, float l, float tp, float tw, float th, int col) {
        float nx = clamp(x, l, l + tw), ny = clamp(y, tp, tp + th);
        float d = (float) Math.hypot(nx - x, ny - y);
        if (d > 22f) {
            line(x, y, nx, ny, C.al(col, 78), 1.0f);
            dot(nx, ny, 1.6f, C.al(col, 165));
        }
    }

    private void tagChip(String t, String t2, float l, float tp, float tw, float th, int col, float fs, float fs2) {
        boolean mini = fs <= 11.6f;
        float rad = mini ? 4.5f : 6f;
        float pad = mini ? 5f : 8f;
        rr(l, tp, l + tw, tp + th, rad, C.al(C.BG, 232));
        rrS(l, tp, l + tw, tp + th, rad, C.al(col, 115), mini ? 0.9f : 1.0f);
        rr(l, tp + (mini ? 2.5f : 4f), l + (mini ? 1.9f : 2.6f), tp + th - (mini ? 2.5f : 4f), 1.2f, col);
        text(t, l + pad, tp + fs + 1.5f, fs, col, false, true, tw - pad * 2f);
        if (t2 != null && !t2.isEmpty()) {
            text(t2, l + pad, tp + fs + (mini ? 2.6f : 5f) + fs2 + 1f, fs2, C.al(C.mix(col, C.DIM, .38f), 230), false, false, tw - pad * 2f);
        }
    }

    // =====================================================================================
    // route computation / text
    // =====================================================================================
    private static double dist(StarAtlas.Place a, StarAtlas.Place b) {
        if (a == null || b == null || !a.hasXyz || !b.hasXyz) return Double.NaN;
        double dx = a.x3 - b.x3, dy = a.y3 - b.y3, dz = a.z3 - b.z3;
        double d = Math.sqrt(dx * dx + dy * dy + dz * dz);
        return Double.isFinite(d) ? d : Double.NaN;
    }

    private RouteInfo computeRoute() {
        return planRoute(here, target);
    }

    /** Shared route planner (user route + automatic quantum routes): QT anchors + gate link. */
    private RouteInfo planRoute(StarAtlas.Place startPlace, StarAtlas.Place targetPlace) {
        RouteInfo r = new RouteInfo();
        r.start = startPlace; r.target = targetPlace;
        if (atlas == null) { r.reason = "星图资料未就绪"; return r; }
        if (r.target == null) { r.reason = "未选择目标地点"; return r; }
        if (r.start == null) { r.reason = "当前位置未知（等待遥测定位）"; return r; }
        if (r.start.id.equals(r.target.id)) {
            r.samePlace = true; r.computable = true;
            r.startAnchor = r.start; r.targetAnchor = r.target;
            return r;
        }
        boolean sameSys = r.start.system.equals(r.target.system);
        r.crossSystem = !sameSys;
        r.startAnchor = atlas.qtAncestor(r.start);
        r.targetAnchor = atlas.qtAncestor(r.target);
        if (r.startAnchor == null || r.targetAnchor == null) {
            r.reason = "缺少可用的量子跃迁端点 · 不可计算";
            return r;
        }
        r.startNonQt = !r.startAnchor.id.equals(r.start.id);
        r.targetNonQt = !r.targetAnchor.id.equals(r.target.id);
        boolean ok = true;
        if (r.startNonQt) {
            double d = dist(r.start, r.startAnchor);
            r.manualStartM = d;
            if (Double.isNaN(d)) ok = false;
        }
        if (r.targetNonQt) {
            double d = dist(r.targetAnchor, r.target);
            r.manualTargetM = d;
            if (Double.isNaN(d)) ok = false;
        }
        if (!sameSys) {
            StarAtlas.Place ga = null, gb = null;
            for (StarAtlas.Place a : atlas.list) {
                if (!a.system.equals(r.start.system)) continue;
                for (StarAtlas.Place b : a.links) {
                    if (b.system.equals(r.target.system)) { ga = a; gb = b; break; }
                }
                if (ga != null) break;
            }
            if (ga == null || gb == null) {
                r.reason = "两星系间缺少已核实跃迁边 · 不可计算";
                return r;
            }
            r.gateA = ga; r.gateB = gb; r.jumpFound = true; r.jumps = 1;
            double d1 = dist(r.startAnchor, ga), d2 = dist(gb, r.targetAnchor);
            if (Double.isNaN(d1) || Double.isNaN(d2)) ok = false;
            else r.qtDistanceM = d1 + d2;
        } else {
            if (r.startAnchor.id.equals(r.targetAnchor.id)) r.qtDistanceM = 0;
            else {
                double d = dist(r.startAnchor, r.targetAnchor);
                r.qtDistanceM = d;
                if (Double.isNaN(d)) ok = false;
            }
        }
        r.computable = ok;
        if (!ok) r.reason = "部分地点缺少三维坐标 · 不可计算";
        return r;
    }

    private static String fmtDist(double meters) {
        if (Double.isNaN(meters) || !Double.isFinite(meters) || meters < 0) return "不可计算";
        if (meters >= 1e9) return String.format(Locale.ROOT, "%.1f Gm", meters / 1e9);
        if (meters >= 1e6) return String.format(Locale.ROOT, "%.0f Mm", meters / 1e6);
        if (meters >= 1e3) return String.format(Locale.ROOT, "%.0f km", meters / 1e3);
        return String.format(Locale.ROOT, "%.0f m", meters);
    }

    private static String fmtEta(float sec) {
        int s = (int) Math.max(0f, Math.ceil(sec));
        if (s >= 3600) return String.format(Locale.US, "%d:%02d:%02d", s / 3600, (s / 60) % 60, s % 60);
        return String.format(Locale.US, "%02d:%02d", s / 60, s % 60);
    }

    private static boolean quantumTraveling(Snapshot s) {
        if (s == null || !s.hasQuantum || s.qState == null) return false;
        String u = s.qState.toUpperCase(Locale.ROOT);
        if (u.startsWith("QUANTUM_TRAVEL_STATE_")) u = u.substring("QUANTUM_TRAVEL_STATE_".length());
        return u.contains("TRAVEL") || u.contains("JUMP");
    }

    /**
     * 17.0.6 用户口径（修复「已在跃迁中却不显示跃迁线」）：是否在跃迁只看遥测的量子状态字段，
     * 不看位置变化、也不再要求 qDest 非空 —— 校准/预热/充能/对齐（CALIBRAT/SPOOL/ALIGN/ENGAG/CHARG）
     * 与 TRAVEL/JUMP 都算，且必须有 ETA/剩余距离/目的地任一佐证；OFF/IDLE/COOLDOWN/UNSPECIFIED 不算。
     */
    private static boolean quantumEngaged(Snapshot s) {
        if (s == null || !s.hasQuantum || s.qState == null) return false;
        if (quantumTraveling(s)) return true;
        String u = s.qState.toUpperCase(Locale.ROOT);
        if (u.startsWith("QUANTUM_TRAVEL_STATE_")) u = u.substring("QUANTUM_TRAVEL_STATE_".length());
        if (u.contains("CALIBRAT") || u.contains("SPOOL") || u.contains("ALIGN")
                || u.contains("ENGAG") || u.contains("CHARG"))
            return (s.hasEta && s.eta > 0f) || s.hasRemainingDistance
                    || (s.qDest != null && !s.qDest.trim().isEmpty());
        return false;
    }

    /** 成员 ship 的量子状态是否处于跃迁过程（与本机 quantumEngaged 同口径）。 */
    private static boolean memberQuantumEngaged(SquadState.Ship sh) {
        if (sh == null) return false;
        if (sh.hasQuantum()) return true;
        String u = sh.qState == null ? "" : sh.qState.toUpperCase(Locale.ROOT);
        if (u.startsWith("QUANTUM_TRAVEL_STATE_")) u = u.substring("QUANTUM_TRAVEL_STATE_".length());
        if (u.contains("CALIBRAT") || u.contains("SPOOL") || u.contains("ALIGN")
                || u.contains("ENGAG") || u.contains("CHARG"))
            return (sh.hasEta && sh.qEta > 0f) || sh.hasRemainingDistance
                    || (sh.qDest != null && !sh.qDest.trim().isEmpty());
        return false;
    }

    /** Reads the optional remaining-distance telemetry field if the cockpit snapshot provides it. */
    private static Double remainingDistance(Snapshot s) {
        if (s == null) return null;
        boolean declared = false;
        try {
            Field hf = s.getClass().getField("hasRemainingDistance");
            Object hv = hf.get(s);
            if (hv instanceof Boolean) declared = (Boolean) hv;
        } catch (Throwable ignored) {}
        String[] names = {"remainingDistanceM", "remainingDistance", "remainingDistanceMeters", "quantumRemainingDistance", "qRemainingDistance"};
        for (String n : names) {
            try {
                Field f = s.getClass().getField(n);
                Object v = f.get(s);
                if (v instanceof Number) {
                    double d = ((Number) v).doubleValue();
                    if (Double.isFinite(d) && d >= 0 && (declared || d > 0)) return d;
                }
            } catch (Throwable ignored) {}
            try {
                Method m = s.getClass().getMethod(n);
                Object v = m.invoke(s);
                if (v instanceof Number) {
                    double d = ((Number) v).doubleValue();
                    if (Double.isFinite(d) && d >= 0 && (declared || d > 0)) return d;
                }
            } catch (Throwable ignored) {}
        }
        return null;
    }

    // =====================================================================================
    // 17.0.6 automatic quantum-travel routes (local player + traveling squad members)
    // =====================================================================================

    /** ETA countdown anchored to the latest telemetry value so it keeps decreasing between packets. */
    private float tickEta(String key, float remote, long nowMs) {
        if (!(remote > 0f) || Float.isNaN(remote) || Float.isInfinite(remote) || key == null) return -1f;
        double[] st = etaAnchors.get(key);
        if (st == null || st[2] <= 0.0 || remote > st[2] + 0.6 || remote < st[2] - 1.6) {
            st = new double[]{remote, (double) nowMs, remote};
            etaAnchors.put(key, st);
        } else {
            st[2] = remote;
        }
        double elapsed = Math.max(0.0, (nowMs - st[1]) / 1000.0);
        return (float) Math.max(0.0, st[0] - elapsed);
    }

    private StarAtlas.Place resolveDestToken(String token) {
        if (atlas == null || token == null) return null;
        String nq = StarAtlas.normalize(token);
        if (nq.isEmpty()) return null;
        List<StarAtlas.Place> alias = atlas.aliases.get(nq);
        if (alias != null) {
            StarAtlas.Place pick = null;
            for (StarAtlas.Place p : alias) {
                if (p == null || p.structural || !p.hasXyz) continue;
                if (pick == null || atlas.typePriority(p) < atlas.typePriority(pick)) pick = p;
            }
            if (pick != null) return pick;
        }
        StarAtlas.Place best = null; int bestScore = 999;
        for (StarAtlas.Place p : atlas.list) {
            if (p == null || p.structural || !p.hasXyz) continue;
            int sc = matchScore(p, nq);
            if (sc < bestScore) { bestScore = sc; best = p; }
        }
        if (best != null && bestScore <= 2) return best;
        List<StarAtlas.Place> hits = atlas.search(token);
        StarAtlas.Place hbest = null;
        for (StarAtlas.Place p : hits) {
            if (p == null || p.structural || !p.hasXyz) continue;
            if (hbest == null || atlas.typePriority(p) < atlas.typePriority(hbest)) hbest = p;
        }
        if (hbest != null) return hbest;
        return bestScore <= 3 ? best : null;
    }

    /**
     * Resolve a quantum destination string (Chinese / English / alias / id / breadcrumb) to a chart
     * place. Unknown or unplotted destinations return null: the caller skips the route gracefully.
     */
    private StarAtlas.Place resolveQuantumDest(String raw) {
        if (atlas == null || raw == null) return null;
        String s = raw.trim();
        if (s.isEmpty()) return null;
        // strip quotes some telemetry sources wrap around names
        if (s.length() >= 2 && ((s.startsWith("\"") && s.endsWith("\"")) || (s.startsWith("'") && s.endsWith("'")))) {
            s = s.substring(1, s.length() - 1).trim();
        }
        if (s.isEmpty()) return null;
        StarAtlas.Place byId = atlas.places.get(s);
        if (byId != null && !byId.structural && byId.hasXyz) return byId;
        StarAtlas.Place p = resolveDestToken(s);
        if (p != null) return p;
        String[] parts = s.split("\\s*(?:/|>|›|→|·)\\s*");
        if (parts.length > 1) {
            StarAtlas.Place r = atlas.resolve(parts, parts[parts.length - 1]);
            if (r != null && r.hasXyz) return r;
            for (int i = parts.length - 1; i >= 0; i--) {
                p = resolveDestToken(parts[i]);
                if (p != null) return p;
            }
        }
        return null;
    }

    /** 17.0.6-perf: destination resolution cached per raw token (negative results cached too). */
    private StarAtlas.Place resolveQuantumDestCached(String raw) {
        Object hit = qDestCache.get(raw);
        if (hit != null) return hit instanceof StarAtlas.Place ? (StarAtlas.Place) hit : null;
        StarAtlas.Place p = resolveQuantumDest(raw);
        qDestCache.put(raw, p != null ? p : (Object) "");
        return p;
    }

    private QRoute buildQuantumRoute(String ownerId, String ownerName, boolean self,
                                     StarAtlas.Place start, StarAtlas.Place dest, float etaRaw, String etaKey,
                                     float remM, float spool) {
        if (atlas == null || start == null || dest == null || !start.hasXyz || !dest.hasXyz) return null;
        RouteInfo r = planRoute(start, dest);
        boolean computable = r != null && r.computable;
        boolean sameSys = start.system != null && start.system.equals(dest.system);
        // 最终口径：跃迁时必须能看到流光航线。planRoute 失败（例如落地点/异种锚点/未知站点）
        // 不再整条丢弃：同星系内两条 xyz 已知就退化为“起点→目标点”直线流光航线。
        if (!computable && !sameSys) return null;
        QRoute q = new QRoute();
        q.ownerId = ownerId == null ? "" : ownerId;
        q.ownerName = ownerName == null || ownerName.isEmpty() ? "我" : ownerName;
        q.self = self;
        q.start = start; q.target = dest;
        if (computable) {
            q.startAnchor = r.startAnchor; q.targetAnchor = r.targetAnchor;
            q.gateA = r.gateA; q.gateB = r.gateB;
            q.crossSystem = r.crossSystem; q.samePlace = r.samePlace;
        } else {
            q.startAnchor = start; q.targetAnchor = dest;
            q.gateA = null; q.gateB = null;
            q.crossSystem = false; q.samePlace = start == dest;
        }
        q.destName = placeName(dest);
        q.etaRaw = etaRaw; q.etaKey = etaKey;
        q.remM = remM; q.spool = spool;
        float eta = tickEta(etaKey, etaRaw, now);
        q.hasEta = eta >= 0f; q.eta = eta;
        return q;
    }

    /** Cheap version signature of every quantum datum feeding the auto routes (throttle key). */
    private String quantumSig(Snapshot f) {
        StringBuilder sb = new StringBuilder(96);
        // 17.0.6：签名与本机跃迁判定同口径（quantumEngaged，覆盖校准/预热阶段）。
        boolean live = f != null && f.hasFrame && quantumEngaged(f);
        if (live) {
            sb.append('L').append(f.qDest).append('|')
              .append(f.hasEta ? (int) (f.eta * 2f) : -9).append('|')
              .append(f.hasRemainingDistance ? Math.round(f.remainingDistanceM / 1000.0) : -9L).append('|');
        } else sb.append('-');
        if (squadActive() && squad.room.members != null) {
            for (SquadState.Member m : squad.room.members) {
                if (m == null || m.ship == null) continue;
                if (!m.ship.hasQuantum() || m.ship.qDest == null || m.ship.qDest.trim().isEmpty()) continue;
                sb.append(m.id).append('|').append(m.ship.qDest).append('|')
                  .append(m.ship.hasEta ? (int) (m.ship.qEta * 2f) : -9).append('|')
                  .append(m.ship.hasRemainingDistance ? Math.round(m.ship.remainingDistanceM / 1000.0) : -9L).append('|')
                  .append(m.ship.hasSpool ? Math.round(m.ship.spoolRatio * 100f) : -9).append('|')
                  .append(m.location).append('|');
            }
        }
        return sb.toString();
    }

    /** Keeps the ETA countdown running on cached (not rebuilt) routes between throttled refreshes. */
    private void tickQuantumRouteEtas(long t) {
        for (QRoute q : quantumRoutes) {
            if (q == null || q.etaKey == null || q.etaKey.isEmpty()) continue;
            float e = tickEta(q.etaKey, q.etaRaw, t);
            q.hasEta = e >= 0f;
            q.eta = e;
        }
    }

    /** First-seen remaining distance ≈ trip total: the baseline the progress dot divides by. */
    private void applyQtBaseline(QRoute q) {
        if (q == null) return;
        if (q.remM < 0f) { q.remM0 = -1f; qtRem0.remove(q.ownerId); qtRem0Dest.remove(q.ownerId); return; }
        String dkey = q.target == null ? "" : q.target.id;
        String prevDest = qtRem0Dest.get(q.ownerId);
        float[] b = qtRem0.get(q.ownerId);
        if (b == null || prevDest == null || !prevDest.equals(dkey) || q.remM > b[0] + 1f) {
            b = new float[]{q.remM};
            qtRem0.put(q.ownerId, b);
            qtRem0Dest.put(q.ownerId, dkey);
        }
        q.remM0 = b[0];
    }

    /** 0..1 progress along the quantum line (remaining-distance ratio, spoolRatio fallback). */
    private float qtProgress(QRoute q) {
        if (q == null) return -1f;
        if (q.remM >= 0f && q.remM0 > 0f) return clamp01(1f - q.remM / q.remM0);
        if (q.spool >= 0f) return clamp01(q.spool);
        return -1f;
    }

    /** Small member marker (shrunk) riding the quantum line at the member's current progress. */
    private void qtProgressDot(float x, float y) {
        ring(x, y, 9.5f, C.al(C.SKY, 80), 1.0f);
        ring(x, y, 6.5f, C.al(C.SKY, 235), 1.6f);
        dot(x, y, 2.6f, C.SKY);
    }

    /**
     * Rebuilds automatic routes from live telemetry: the local snapshot while its qState is
     * QUANTUM_TRAVEL_STATE_TRAVELING, plus every squad member whose ship.quantum is traveling.
     * Existing user route state (routeOpen/routeInfo) is untouched; local QT simply takes visual
     * precedence while active.
     *
     * <p>17.0.6-perf: full rebuild (destination parsing + planRoute) only runs (a) when the
     * quantum-data signature changes, (b) every 250 ms or (c) after a view switch. Zoom/pan
     * frames only tick the cached routes' ETA countdowns.</p>
     */
    private void refreshQuantumRoutes(Snapshot f, long t, boolean isPreview) {
        if (atlas == null) {
            quantumRoutes.clear();
            localQuantumActive = false;
            qSig = "\u0000"; lastQMode = -1; lastQSystem = "\u0000";
            return;
        }
        if (!atlas.version.equals(qDestVer)) { qDestVer = atlas.version; qDestCache.clear(); }
        // T13：本机前三次跃迁历史 —— 星桥契约 routeHistory（Snapshot 透出，最新在前 ≤3）非空时
        // 直接覆盖（星桥侧记录比本地推断准确）；否则用本地 PlayerTracker 的观测；遥测断开时保留
        // 最后一次已知列表。
        if (f != null && !f.routeHistory.isEmpty()) {
            hopsSelf.clear();
            for (StarAtlas.RouteHop h : f.routeHistory) if (h != null) hopsSelf.add(h);
        } else if (playerState != null && !playerState.hops.isEmpty()) {
            hopsSelf.clear();
            for (StarAtlas.RouteHop h : playerState.hops) if (h != null) hopsSelf.add(h);
        }
        String sig = quantumSig(f);
        boolean viewSwitch = mode != lastQMode || !systemId.equals(lastQSystem);
        lastQMode = mode; lastQSystem = systemId;
        if (!viewSwitch && sig.equals(qSig) && now - lastQRefreshAt < 250L) {
            tickQuantumRouteEtas(t);
            return;
        }
        qSig = sig;
        lastQRefreshAt = now;
        quantumRoutes.clear();
        localQuantumActive = false;
        boolean live = f != null && f.hasFrame && !isPreview && "live".equals(f.bridgeStatus);
        // 17.0.6 用户口径：跃迁判定基于遥测量子状态（quantumEngaged，覆盖校准/预热/跃迁全程），
        // 目的地缺失不再整条丢弃 —— 目的端点多级回退（契约 to → qDest 目录解析 → PlayerTracker.dest）。
        if (live && quantumEngaged(f)) {
            localQuantumActive = true;
            StarAtlas.Place dest = atlas.qtPlace(parseQtPoint(f.qTo));
            if (dest == null && f.qDest != null && !f.qDest.trim().isEmpty()) dest = resolveQuantumDestCached(f.qDest);
            if (dest == null) dest = playerState != null ? playerState.dest : null;
            // T13：跃迁中线路的起点 = 真实出发点。本机由 PlayerTracker 在跃迁开始瞬间记录
            // （tripStart = 出发点 / 冻结中断点，优于 here）；星桥契约的 quantum.from 原始坐标
            // 落地（Snapshot 透出）后，可在此直接替换为 worldPointToScreen 的原始坐标起终点。
            StarAtlas.Place rstart = playerState != null && playerState.tripStart != null && playerState.tripStart.hasXyz
                    ? playerState.tripStart : here;
            // 17.0.6-Alpha1261230_8 T11：契约 quantum.from / to 原始坐标落地 —— 起终点优先用真实
            // 端点（qtPlaceOf 合成 QT 锚点 Place：系内 = 直线流光航线，跨系门 gate 仍走目录扫描），
            // 缺失时回退 PlayerTracker 观测 / 目录解析的推断端点。
            StarAtlas.Place rawStart = atlas.qtPlace(parseQtPoint(f.qFrom));
            if (rawStart != null) rstart = rawStart;
            if (dest != null && rstart != null && rstart.hasXyz) {
                QRoute q = buildQuantumRoute("local", localSelfName(f), true, rstart, dest,
                        f.hasEta ? f.eta : -1f, "local",
                        f.hasRemainingDistance ? (float) f.remainingDistanceM : -1f,
                        f.hasQuantum && f.spoolRatio > 0f ? f.spoolRatio : -1f);
                if (q != null) { applyQtBaseline(q); quantumRoutes.add(q); }
            }
        }
        if (squadActive() && squad.room.members != null) {
            for (SquadState.Member m : squad.room.members) {
                if (m == null || m.ship == null) continue;
                // 17.0.6：成员跃迁线同样按遥测量子状态判定（与本机 quantumEngaged 同口径，
                // 覆盖校准/预热/跃迁全程），不再仅凭 qDest 非空 —— 避免成员已在跃迁却不显示蓝线。
                boolean mEnd = m.ship.qTo != null || (m.ship.qDest != null && !m.ship.qDest.trim().isEmpty());
                if (!memberQuantumEngaged(m.ship) || !mEnd) continue;
                if (squad.selfId != null && !squad.selfId.isEmpty() && squad.selfId.equals(m.id)) continue;
                // T13/T11：成员跃迁线起终点 = 契约 ship.quantum.from / to 的原始坐标（真实端点，
                // qtPlaceOf 合成 QT 锚点）；端点缺失回退成员最后已知位置 at(m) / 目录解析 dest。
                StarAtlas.Place start = atlas.qtPlace(parseQtPoint(m.ship.qFrom));
                if (start == null) start = at(m, t);
                if (start == null || !start.hasXyz) continue;
                StarAtlas.Place dest = atlas.qtPlace(parseQtPoint(m.ship.qTo));
                if (dest == null && m.ship.qDest != null && !m.ship.qDest.trim().isEmpty())
                    dest = resolveQuantumDestCached(m.ship.qDest);
                if (dest == null) continue;
                float etaRaw = m.ship.hasEta ? m.ship.qEta : -1f;
                QRoute q = buildQuantumRoute(m.id, m.name, false, start, dest, etaRaw, "m:" + m.id,
                        m.ship.hasRemainingDistance ? (float) m.ship.remainingDistanceM : -1f,
                        m.ship.hasSpool ? m.ship.spoolRatio : -1f);
                if (q != null) { applyQtBaseline(q); quantumRoutes.add(q); }
            }
        }
        // drop progress baselines of owners that are no longer travelling
        if (qtRem0.size() > 8) {
            ArrayList<String> gone = new ArrayList<>();
            for (String k : qtRem0.keySet()) {
                boolean present = false;
                for (QRoute q : quantumRoutes) if (q != null && q.ownerId.equals(k)) { present = true; break; }
                if (!present) gone.add(k);
            }
            for (String k : gone) { qtRem0.remove(k); qtRem0Dest.remove(k); }
        }
    }

    private String qDestVer = "";

    private static String quantumEta(QRoute q) {
        return q != null && q.hasEta ? fmtEta(q.eta) : "--:--";
    }

    /**
     * One-shot camera fit for the local player's automatic quantum route. Triggers only when the
     * local quantum travel starts or when the star map is (re)opened while already traveling; a
     * later manual pan/zoom is never overridden. Cross-system travel switches to the galaxy
     * overview; same-system travel opens the system chart centered on the route at a readable
     * zoom (≈1.2–4.5×) so start, endpoint and ETA are all on screen.
     */
    private void maybeAutoFitLocalQuantum(long prevDrawAt) {
        boolean justActivated = localQuantumActive && !prevLocalQuantumActive;
        boolean mapReopened = prevDrawAt == 0L || now - prevDrawAt > 800L;
        if (localQuantumActive && (justActivated || mapReopened)) {
            QRoute self = null;
            for (QRoute q : quantumRoutes) {
                if (q != null && q.self) { self = q; break; }
            }
            if (self != null) autoFitLocalRoute(self);
        }
        prevLocalQuantumActive = localQuantumActive;
    }

    private void autoFitLocalRoute(QRoute q) {
        if (q == null || atlas == null) return;
        if (q.crossSystem) {
            // Cross-system: galaxy overview shows the inter-system leg (start root → destination root).
            mode = MODE_GALAXY;
            transFrom = -1; transTo = -1; transDur = 0; viewAnim = false;
            systemId = ""; fitKey = ""; detailAnchorId = "";
            resetGalaxyView();
            return;
        }
        String sid = q.startAnchor != null ? q.startAnchor.system : q.start.system;
        if (sid == null || sid.isEmpty()) return;
        boolean changed = mode != MODE_SYSTEM || !sid.equals(systemId);
        mode = MODE_SYSTEM;
        transFrom = -1; transTo = -1; transDur = 0; viewAnim = false;
        if (changed) {
            systemId = sid; fitKey = "";
        }
        ensureSystemFit();
        {
            StarAtlas.Place a = q.startAnchor != null ? q.startAnchor : q.start;
            StarAtlas.Place b = q.targetAnchor != null ? q.targetAnchor : q.target;
            if (a != null && b != null && a.hasXyz && b.hasXyz
                    && a.system.equals(sid) && b.system.equals(sid)) {
                float[] da = worldXY(a), db = worldXY(b);
                centerX = clampCx((da[0] + db[0]) * .5f);
                centerY = clampCy((da[1] + db[1]) * .5f);
                float ddx = Math.abs(db[0] - da[0]) * fitScale;
                float ddy = Math.abs(db[1] - da[1]) * fitScale;
                float usableW = Math.max(220f, mapW * .58f);
                float usableH = Math.max(160f, mapH * .50f);
                float zx = ddx > 6f ? usableW / ddx : 5f;
                float zy = ddy > 6f ? usableH / ddy : 5f;
                zoom = clamp(Math.min(zx, zy), 1.15f, 4.5f);
            } else {
                resetSystemView();
            }
        }
        zoomLimitAt = 0L; zoomLimitDir = 0;
        updateBodyScale();
    }

    /** R8: insufficient-fuel user route colour (red); sufficient routes and auto QT are blue. */
    private static final int ROUTE_RED = 0xFFFF6B6B, ROUTE_RED_HI = 0xFFFF8C8C, ROUTE_RED_PALE = 0xFFFFD9D9;

    /** Quadratic control point for a route arc; bend==0 gives a straight chord. */
    private static float[] routeCtrl(float x1, float y1, float x2, float y2, float bend) {
        float mx = (x1 + x2) * .5f, my = (y1 + y2) * .5f;
        if (bend == 0f) return new float[]{mx, my};
        float dx = x2 - x1, dy = y2 - y1;
        float len = Math.max(1f, (float) Math.hypot(dx, dy));
        return new float[]{mx - dy / len * bend, my + dx / len * bend};
    }

    private static float[] quadAt(float x1, float y1, float cx, float cy, float x2, float y2, float u) {
        float v = 1f - u;
        return new float[]{v * v * x1 + 2f * v * u * cx + u * u * x2, v * v * y1 + 2f * v * u * cy + u * u * y2};
    }

    private static float[] quadTan(float x1, float y1, float cx, float cy, float x2, float y2, float u) {
        float tx = 2f * (1f - u) * (cx - x1) + 2f * u * (x2 - cx);
        float ty = 2f * (1f - u) * (cy - y1) + 2f * u * (y2 - cy);
        float l = Math.max(1e-4f, (float) Math.hypot(tx, ty));
        return new float[]{tx / l, ty / l};
    }

    /**
     * R8 route rendering: soft glow + core + moving centre dashes/comet + two ±3dp side light trains,
     * all flowing toward the destination. Shared by user routes (blue sufficient / red insufficient)
     * and auto QT routes (weak blue); merged same-direction routes scale width/glow/speed by n.
     */
    private void routeFlow(float x1, float y1, float x2, float y2, float bend, int base, int hi, int pale,
                           float strength, float widthK, float glowK, float speedK) {
        float len = (float) Math.hypot(x2 - x1, y2 - y1);
        if (len < 4f) return;
        float k = clamp(strength, .2f, 1f);
        float[] c = routeCtrl(x1, y1, x2, y2, bend);
        float cx = c[0], cy = c[1];
        path.reset();
        path.moveTo(x1, y1);
        path.quadTo(cx, cy, x2, y2);
        style(C.al(base, (int) (34f * k)), 11f * glowK); canvas.drawPath(path, paint);
        style(C.al(base, (int) (72f * k)), 6.0f * glowK); canvas.drawPath(path, paint);
        style(C.al(hi, (int) (206f * k)), 2.2f * Math.max(1f, widthK)); canvas.drawPath(path, paint);
        // centre moving dashes toward the destination
        float period = 34f;
        float t1 = time * speedK;
        float phase = -((t1 / 13f) % period);
        style(C.al(pale, (int) (236f * k)), 3.0f * Math.max(1f, widthK));
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setPathEffect(dashEffect(12f, period - 12f, phase));
        canvas.drawPath(path, paint);
        paint.setPathEffect(null);
        // side light trains (±3dp) flowing toward the destination
        for (int side = -1; side <= 1; side += 2) {
            for (int i = 0; i < 4; i++) {
                float u = ((t1 / 2400f) + i * .25f + (side > 0 ? .12f : 0f)) % 1f;
                float[] q = quadAt(x1, y1, cx, cy, x2, y2, u);
                float[] tg = quadTan(x1, y1, cx, cy, x2, y2, u);
                float ox = q[0] - tg[1] * 3.0f * side, oy = q[1] + tg[0] * 3.0f * side;
                dot(ox, oy, 1.5f, C.al(pale, (int) (188f * k)));
                if (i == 0) dot(ox, oy, 2.6f, C.al(hi, (int) (76f * k)));
            }
        }
        // travelling bright comet with a soft halo — 17.0.6-perf: one cached paint; the shader is
        // rebuilt only when the route colour changes, alpha is scaled with paint.setAlpha and the
        // gradient rides a canvas translation (no per-frame shader allocation).
        float u = ((t1 / 1700f) % 1f);
        float[] p = quadAt(x1, y1, cx, cy, x2, y2, u);
        if (cometBase != base || cometPale != pale) {
            cometBase = base; cometPale = pale;
            cometPaint.setShader(new RadialGradient(0f, 0f, 17f,
                    new int[]{C.al(pale, 190), C.al(base, 62), C.al(base, 0)},
                    new float[]{0f, .45f, 1f}, Shader.TileMode.CLAMP));
        }
        cometPaint.setAlpha((int) (255f * k));
        canvas.save(); canvas.translate(p[0], p[1]);
        canvas.drawCircle(0f, 0f, 17f, cometPaint);
        canvas.restore();
        cometPaint.setAlpha(255);
        dot(p[0], p[1], 3.0f, C.al(0xFFFFFFFF, (int) (242f * k)));
        // direction chevron ~68% along the leg
        float[] a = quadAt(x1, y1, cx, cy, x2, y2, .68f);
        float[] tg = quadTan(x1, y1, cx, cy, x2, y2, .68f);
        float ux = tg[0], uy = tg[1];
        path.reset();
        path.moveTo(a[0] + ux * 7f, a[1] + uy * 7f);
        path.lineTo(a[0] - ux * 5f - uy * 5f, a[1] - uy * 5f + ux * 5f);
        path.lineTo(a[0] - ux * 5f + uy * 5f, a[1] - uy * 5f - ux * 5f);
        path.close();
        style(C.al(pale, (int) (232f * k)), 0);
        canvas.drawPath(path, paint);
    }

    /** Weak blue auto-QT flow (kept as a helper name for existing call sites). */
    private void quantumFlow(float x1, float y1, float x2, float y2, float strength) {
        routeFlow(x1, y1, x2, y2, 0f, QBLUE, QBLUE_HI, QBLUE_PALE, strength, 1f, 1f, 1f);
    }

    /** Fuel verdict for the user route: 0 = unknown/assume enough, 1 = sufficient, 2 = insufficient. */
    private int routeFuelState(RouteInfo r) {
        if (r == null) return 0;
        if (!fuelKnown) return 0;
        if (Double.isNaN(r.qtDistanceM) || !Double.isFinite(r.qtDistanceM)) return 0;
        double range = fuelFrac * FULL_TANK_RANGE_M;
        return r.qtDistanceM > range + 1.0 ? 2 : 1;
    }

    /**
     * T11: local player ID for route labels / self pin. Prefers live telemetry playerName, then the
     * squad self member's name, then "本机" (same fallback as Web playerStatusText).
     */
    private String localSelfName(Snapshot f) {
        if (f != null && f.playerName != null && !f.playerName.trim().isEmpty()) return limitName(f.playerName.trim(), 16);
        if (squadActive() && squad.room.members != null && squad.selfId != null && !squad.selfId.isEmpty()) {
            for (SquadState.Member m : squad.room.members) {
                if (m != null && squad.selfId.equals(m.id) && m.name != null && !m.name.trim().isEmpty()) return limitName(m.name.trim(), 16);
            }
        }
        return "本机";
    }

    /** T11: ETA text for the local player's active quantum route ("ETA mm:ss"), or "" when unknown. */
    private String localTravelEta() {
        for (QRoute q : quantumRoutes) if (q != null && q.self) return "ETA " + quantumEta(q);
        return "";
    }

    /** Quantum-route chip beside the line — "ID · mm:ss" (member ID + remaining ETA, "--:--" if unknown). */
    private void quantumChip(float x, float y, QRoute q, ArrayList<RectF> used) {
        if (q == null) return;
        // 17.0.6: chip must carry BOTH the member ID (id / short alias) and the remaining ETA.
        String id = q.self ? "我"
                : (q.ownerId != null && !q.ownerId.isEmpty() ? q.ownerId
                : (q.ownerName == null ? "" : q.ownerName));
        String text = id + "  ·  " + quantumEta(q);
        float fs = 12.5f;
        float tw = measure(text, fs, true) + 30f;
        float th = 26f;
        float cl = Math.min(hudL + 6f, mapR - M - 8f - tw);
        float cr = Math.max(cl, hudR - 6f - tw);
        float l = clamp(x - tw * .5f, cl, cr);
        float tp = clamp(y - th * .5f, mapT + 50f, Math.max(mapT + 50f, mapB - 30f - th));
        // Stack overlapping ETA chips vertically (e.g. the local and a member route on the same
        // corridor) so every route's ETA stays readable.
        if (used != null) {
            float[] shifts = {0f, 30f, -30f, 60f, -60f, 90f, -90f, 120f, -120f};
            float chosen = tp; boolean found = false;
            for (float sh : shifts) {
                float tt = clamp(tp + sh, mapT + 50f, Math.max(mapT + 50f, mapB - 30f - th));
                RectF r = new RectF(l - 3f, tt - 3f, l + tw + 3f, tt + th + 3f);
                boolean clash = false;
                for (RectF u : used) { if (RectF.intersects(r, u)) { clash = true; break; } }
                chosen = tt;
                if (!clash) { found = true; break; }
            }
            tp = chosen;
            used.add(new RectF(l, tp, l + tw, tp + th));
        }
        rr(l, tp, l + tw, tp + th, 8f, C.al(C.BG, 234));
        rrS(l, tp, l + tw, tp + th, 8f, C.al(q.self ? QBLUE_HI : QBLUE, 232), 1.4f);
        dot(l + 11f, tp + th * .5f, 3.3f, q.self ? QBLUE_PALE : QBLUE_HI);
        // faint ETA progress bar under the text
        rr(l + 18f, tp + th - 5f, l + tw - 8f, tp + th - 3.4f, 1f, C.al(QBLUE, 90));
        text(text, l + 18f, tp + th * .5f + 4.4f, fs, C.al(q.self ? C.CREAM : 0xFFDDF3FF, 246), false, true, tw - 24f);
    }

    private void quantumEndpoint(float[] p) {
        if (p == null) return;
        ring(p[0], p[1], 15f, C.al(QBLUE_HI, 225), 2.0f);
        ring(p[0], p[1], 21f, C.al(QBLUE, 70), 1.3f);
        dot(p[0], p[1], 3.6f, QBLUE_PALE);
    }

    private float[] qpos(StarAtlas.Place p) {
        if (p == null || !p.hasXyz || !p.system.equals(systemId)) return null;
        return pos(p);
    }

    private void addQSeg(ArrayList<float[]> segs, StarAtlas.Place a, StarAtlas.Place b) {
        if (a == null || b == null || a == b) return;
        float[] pa = qpos(a), pb = qpos(b);
        if (pa == null || pb == null) return;
        if (Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) < 4f) return;
        segs.add(new float[]{pa[0], pa[1], pb[0], pb[1]});
    }

    /**
     * Draws the auto quantum routes' in-system segments (only legs belonging to the currently
     * viewed system). Blue flowing paths; endpoint markers for ground-site destinations are shown
     * as highlight exceptions even though such sites are not normally displayed.
     */
    /**
     * R8: collect in-system QT corridors of the current auto routes. Same-direction routes between
     * the same two places are merged (count ≥ 2); opposite directions get mirrored bends so the
     * two flows curve apart instead of stacking. Corridor identity uses the RAW start/target ids, so
     * selection and rotation never change grouping.
     *
     * <p>17.0.6-perf: corridor geometry is cached against (R9 layout key × route-rebuild stamp);
     * zoom/pan frames within a layout bucket reuse it.</p>
     */
    private ArrayList<Corridor> buildCorridors() {
        String key = r9PosKey + "|" + lastQRefreshAt;
        if (corridorCache != null && key.equals(corridorKey)) return corridorCache;
        corridorKey = key;
        corridorCache = buildCorridorsCompute();
        return corridorCache;
    }

    private ArrayList<Corridor> buildCorridorsCompute() {
        ArrayList<Corridor> out = new ArrayList<>();
        if (quantumRoutes.isEmpty() || atlas == null || systemId.isEmpty()) return out;
        HashMap<String, Corridor> forward = new HashMap<>(), backward = new HashMap<>();
        for (QRoute q : quantumRoutes) {
            if (q == null || q.samePlace || q.start == null || q.target == null) continue;
            boolean startHere = q.start.system.equals(systemId);
            boolean targetHere = q.target.system.equals(systemId);
            StarAtlas.Place A = null, B = null;
            if (q.crossSystem) {
                if (startHere) { A = q.startAnchor; B = q.gateA; }
                else if (targetHere) { A = q.gateB; B = q.targetAnchor; }
            } else if (startHere) { A = q.startAnchor; B = q.targetAnchor; }
            if (A == null || B == null || A == B || !A.hasXyz || !B.hasXyz) continue;
            if (!A.system.equals(systemId) || !B.system.equals(systemId)) continue;
            float[] pa = pos(A), pb = pos(B);
            if (Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) < 4f) continue;
            int cmp = q.start.id.compareTo(q.target.id);
            if (cmp == 0) continue;
            boolean rev = cmp > 0;
            String k = (rev ? q.target.id : q.start.id) + "|" + (rev ? q.start.id : q.target.id) + "|" + systemId;
            HashMap<String, Corridor> map = rev ? backward : forward;
            Corridor c = map.get(k);
            if (c == null) {
                c = new Corridor(); c.key = k; c.reverse = rev; c.rep = q;
                c.ax = pa[0]; c.ay = pa[1]; c.bx = pb[0]; c.by = pb[1];
                map.put(k, c); out.add(c);
            }
            c.count++;
            c.routes.add(q);
        }
        for (Corridor c : out) {
            Corridor other = c.reverse ? forward.get(c.key) : backward.get(c.key);
            if (other != null) {
                float len = (float) Math.hypot(c.bx - c.ax, c.by - c.ay);
                c.bend = Math.min(48f, len * .18f);
            }
        }
        return out;
    }

    /** R8: merged same-direction routes draw one line; n ≥ 2 gets a small head-count badge at its centre. */
    private void routeCountBadge(float x, float y, int n, int base, int pale) {
        if (n < 2) return;
        dot(x, y, 8.6f, C.al(C.BG, 242));
        ring(x, y, 8.6f, C.al(base, 235), 1.5f);
        text(String.valueOf(Math.min(n, 99)), x, y + 3.7f, 10.5f, pale, true, true, 40f);
    }

    private void drawQuantumRoutesSystem(Canvas c) {
        if (quantumRoutes.isEmpty() || atlas == null) return;
        // manual (non-QT) pre/post legs stay individual and faint
        for (QRoute q : quantumRoutes) {
            if (q == null || q.samePlace || q.start == null || q.target == null) continue;
            boolean startHere = q.start.system.equals(systemId);
            boolean targetHere = q.target.system.equals(systemId);
            ArrayList<float[]> segs = new ArrayList<>();
            if (q.crossSystem) {
                if (startHere) addQSeg(segs, q.start, q.startAnchor);
                if (targetHere) addQSeg(segs, q.targetAnchor, q.target);
            } else if (startHere) {
                addQSeg(segs, q.start, q.startAnchor);
                addQSeg(segs, q.targetAnchor, q.target);
            }
            for (float[] sg : segs) routeFlow(sg[0], sg[1], sg[2], sg[3], 0f, QBLUE, QBLUE_HI, QBLUE_PALE, .62f, 1f, .8f, 1f);
            if (startHere && q.start != here && !showInSystem(q.start)) quantumEndpoint(qpos(q.start));
            if (targetHere && q.target != target && !showInSystem(q.target)) quantumEndpoint(qpos(q.target));
        }
        for (Corridor cor : buildCorridors()) {
            int n = cor.count;
            // agreed merged-route geometry: core width = 2.0 + 0.6*(n-1) dp, glow 40+14*(n-1),
            // flow speed 1 + 0.4*(n-1) (routeFlow multiplies its 2.2dp base core by widthK).
            float widthK = (2.0f + .6f * (n - 1)) / 2.2f;
            float glowK = Math.min(2.4f, 1f + .35f * (n - 1));
            float speedK = Math.min(3.0f, 1f + .4f * (n - 1));
            routeFlow(cor.ax, cor.ay, cor.bx, cor.by, cor.bend, QBLUE, QBLUE_HI, QBLUE_PALE, .84f, widthK, glowK, speedK);
        }
        // 17.0.6: member progress dot (shrunk member marker) riding each quantum line.
        for (Corridor cor : buildCorridors()) {
            float[] ctrl = routeCtrl(cor.ax, cor.ay, cor.bx, cor.by, cor.bend);
            for (QRoute q : cor.routes) {
                if (q == null) continue;
                float pg = qtProgress(q);
                if (pg < 0f) continue;
                float[] p = quadAt(cor.ax, cor.ay, ctrl[0], ctrl[1], cor.bx, cor.by, pg);
                qtProgressDot(p[0], p[1]);
            }
        }
    }

    /** ETA chips for auto routes, drawn above the map labels so they stay readable. */
    private void drawQuantumRouteChipsSystem(Canvas c) {
        if (quantumRoutes.isEmpty() || atlas == null) return;
        ArrayList<RectF> used = new ArrayList<>();
        ArrayList<Corridor> corridors = buildCorridors();
        // one chip per route, anchored beside its corridor's curve midpoint
        for (Corridor cor : corridors) {
            float[] ctrl = routeCtrl(cor.ax, cor.ay, cor.bx, cor.by, cor.bend);
            // keep the midpoint free for the merged head-count badge: chips sit further along the arc
            float cu = cor.count >= 2 ? .70f : .5f;
            float[] mid = quadAt(cor.ax, cor.ay, ctrl[0], ctrl[1], cor.bx, cor.by, cu);
            float[] tg = quadTan(cor.ax, cor.ay, ctrl[0], ctrl[1], cor.bx, cor.by, cu);
            float nx = -tg[1], ny = tg[0];
            if (ny > 0f) { nx = -nx; ny = -ny; }
            int idx = 0;
            for (QRoute q : cor.routes) {
                float off = 26f + (cor.count > 1 ? 10f : 0f) + idx * 7f;
                quantumChip(mid[0] + nx * off, mid[1] + ny * off, q, used);
                idx++;
            }
        }
        // R8: head-count badges are painted last so ETA chips can never hide the small number.
        for (Corridor cor : corridors) {
            if (cor.count < 2) continue;
            float[] ctrl = routeCtrl(cor.ax, cor.ay, cor.bx, cor.by, cor.bend);
            float[] mid = quadAt(cor.ax, cor.ay, ctrl[0], ctrl[1], cor.bx, cor.by, .5f);
            routeCountBadge(mid[0], mid[1], cor.count, QBLUE_HI, QBLUE_PALE);
        }
    }

    // =====================================================================================
    // 17.0.6-Alpha1261230_8 T13/17.0.6：「跃迁路径线」= 前三次已结束的跃迁（最新在前，≤3 条）。
    // 17.0.6 用户口径：亮灰 #C9CED6 虚线 + 柔和外发光（荧光）+ 亮芯 + 沿线方向箭头
    // （从出发点指向目的地）+ 中点小标签（小队中每条线标注成员 ID）。
    // 契约防御：任一端点缺 system/坐标（valid=false）就不画。
    // =====================================================================================

    /** 目录原始 x3/y3（米）→ 屏幕虚拟 px（含当前星系旋转/镜像，与 playerScreen 同口径）。 */
    private float[] worldPointToScreen(double x3, double y3) {
        float[] w = worldOf((float) x3, (float) y3);
        return worldToScreen(w[0], w[1]);
    }

    /** 路径线沿线小箭头（从 a 指向 b 的方向单位向量 ux/uy，实心小三角，荧光亮芯色）。 */
    private void histArrow(float x, float y, float ux, float uy, int alpha) {
        path.reset();
        path.moveTo(x + ux * 6.5f, y + uy * 6.5f);
        path.lineTo(x - ux * 4.5f - uy * 4.5f, y - uy * 4.5f + ux * 4.5f);
        path.lineTo(x - ux * 4.5f + uy * 4.5f, y - uy * 4.5f - ux * 4.5f);
        path.close();
        style(C.al(C.lighten(HIST_GRAY, .55f), alpha), 0);
        canvas.drawPath(path, paint);
    }

    /**
     * 17.0.6 用户口径：单条跃迁路径线 —— 柔和外发光（宽 5px 低透明度）+ 亮芯虚线（1.6px）
     * + 沿线方向箭头（中点一枚，长线 >260px 再在 22% 处补一枚）。alpha 为亮芯透明度（成员线略低）。
     */
    private void histFlowLine(float ax, float ay, float bx, float by, int alpha) {
        float dx = bx - ax, dy = by - ay;
        float len = Math.max(1f, (float) Math.hypot(dx, dy));
        float ux = dx / len, uy = dy / len;
        // 柔和外发光（荧光）：同一条直线加宽重画一层低透明度
        line(ax, ay, bx, by, C.al(HIST_GRAY, (int) (alpha * .30f)), 5f);
        // 亮芯虚线
        dashed(ax, ay, bx, by, C.al(HIST_GRAY, alpha), 1.6f, 6f, 5f);
        // 方向箭头：出发点 → 目的地（中点一枚；长线在 22% 处再补一枚）
        float mx = (ax + bx) * .5f, my = (ay + by) * .5f;
        histArrow(mx, my, ux, uy, alpha);
        if (len > 260f) histArrow(ax + dx * .22f, ay + dy * .22f, ux, uy, alpha);
    }

    /** 本机路径线标签：小队中带本机 ID（与成员线同口径），单人时保持「跃迁路径线」。 */
    private String selfHopChip() {
        if (squadActive()) {
            String n = localSelfName(frame);
            return (n == null || n.isEmpty() ? "我" : n) + " · 跃迁路径线";
        }
        return "跃迁路径线";
    }

    /** T13：系内视图 —— 两端都在当前星系的历史跃迁画一条亮灰荧光虚线（两端小点 + 中点标签）。 */
    private void drawHistoryRoutesSystem(Canvas c) {
        if (atlas == null || systemId.isEmpty() || hopsSelf.isEmpty()) return;
        String chip = selfHopChip();
        for (StarAtlas.RouteHop h : hopsSelf) {
            if (h == null || !h.from.valid || !h.to.valid) continue;
            String fa = atlas.systemIdOf(h.from.system), ta = atlas.systemIdOf(h.to.system);   // 契约里是星系名
            if (!systemId.equals(fa) || !systemId.equals(ta)) continue;
            float[] a = worldPointToScreen(h.from.x, h.from.y);
            float[] b = worldPointToScreen(h.to.x, h.to.y);
            if (Math.hypot(b[0] - a[0], b[1] - a[1]) < 8f) continue;
            if (Math.max(a[0], b[0]) < mapL - 40f || Math.min(a[0], b[0]) > mapR + 40f
                    || Math.max(a[1], b[1]) < mapT - 40f || Math.min(a[1], b[1]) > mapB + 40f) continue;
            histFlowLine(a[0], a[1], b[0], b[1], 225);
            dot(a[0], a[1], 2.2f, C.al(HIST_GRAY, 210));
            dot(b[0], b[1], 2.2f, C.al(HIST_GRAY, 210));
            histChipLabel((a[0] + b[0]) * .5f, (a[1] + b[1]) * .5f, chip);
        }
    }

    /** T13：银河总览 —— 跨星系的历史跃迁画两星系根节点间的亮灰荧光虚线（同系历史线只在系内画）。 */
    private void drawHistoryRoutesGalaxy(Canvas c) {
        if (atlas == null || hopsSelf.isEmpty()) return;
        String chip = selfHopChip();
        for (StarAtlas.RouteHop h : hopsSelf) {
            if (h == null || !h.from.valid || !h.to.valid) continue;
            String fa = atlas.systemIdOf(h.from.system), ta = atlas.systemIdOf(h.to.system);   // 契约里是星系名
            if (fa.equals(ta)) continue;
            StarAtlas.Place ra = atlas.places.get(fa), rb = atlas.places.get(ta);
            if (ra == null || rb == null || !ra.hasGalaxy || !rb.hasGalaxy) continue;
            float[] pa = galaxyProject(ra.gx, ra.gy), pb = galaxyProject(rb.gx, rb.gy);
            if (Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) < 8f) continue;
            histFlowLine(pa[0], pa[1], pb[0], pb[1], 225);
            histChipLabel((pa[0] + pb[0]) * .5f, (pa[1] + pb[1]) * .5f, chip);
        }
    }

    // ---- 17.0.6-Alpha1261230_8 T11：成员历史跃迁线（星桥契约 routeHistory 随小队摘要下发）----
    /** 成员历史线缓存：按成员对象身份缓存（成员整包重建时自然失配重解析，routeHistory ≤3 很小）。 */
    private final java.util.IdentityHashMap<SquadState.Member, ArrayList<StarAtlas.RouteHop>> memberHops = new java.util.IdentityHashMap<>();
    private ArrayList<StarAtlas.RouteHop> memberHopsOf(SquadState.Member m) {
        if (m == null || m.ship == null || m.ship.routeHistory.isEmpty()) return null;
        ArrayList<StarAtlas.RouteHop> hit = memberHops.get(m);
        if (hit != null) return hit;
        ArrayList<StarAtlas.RouteHop> hs = new ArrayList<>();
        for (JSONObject o : m.ship.routeHistory) {
            StarAtlas.RouteHop h = parseRouteHop(o);
            if (h != null) hs.add(h);
        }
        if (!hs.isEmpty()) memberHops.put(m, hs);
        return hs;
    }
    /** 剔除缓存里已不在成员列表中的键（成员对象身份比较；离开房间时清空，防泄漏）。 */
    private void dropStaleMemberHops() {
        if (!squadActive() || squad.room.members == null) {
            if (!memberHops.isEmpty()) memberHops.clear();
            return;
        }
        if (memberHops.isEmpty()) return;
        java.util.Iterator<SquadState.Member> it = memberHops.keySet().iterator();
        while (it.hasNext()) if (!squad.room.members.contains(it.next())) it.remove();
    }
    /** 成员历史线中点标签（成员名优先，缺名用成员 ID）。 */
    private String memberHopChip(SquadState.Member m) {
        String n = m.name == null ? "" : m.name;
        return (n.isEmpty() ? m.id : n) + " · 跃迁路径线";
    }

    /** T11：成员历史跃迁线（系内段）—— 与本机同款亮灰荧光虚线（略低透明度区分），标签带成员名。 */
    private void drawMemberHistoryRoutesSystem(Canvas c) {
        if (atlas == null || systemId.isEmpty() || !squadActive() || squad.room.members == null) return;
        dropStaleMemberHops();
        for (SquadState.Member m : squad.room.members) {
            if (m == null || m.id == null || (squad.selfId != null && m.id.equals(squad.selfId))) continue;
            ArrayList<StarAtlas.RouteHop> hs = memberHopsOf(m);
            if (hs == null || hs.isEmpty()) continue;
            String chip = memberHopChip(m);
            for (StarAtlas.RouteHop h : hs) {
                if (h == null || !h.from.valid || !h.to.valid) continue;
                String mfa = atlas.systemIdOf(h.from.system), mta = atlas.systemIdOf(h.to.system);   // 契约里是星系名
                if (!systemId.equals(mfa) || !systemId.equals(mta)) continue;
                float[] a2 = worldPointToScreen(h.from.x, h.from.y);
                float[] b2 = worldPointToScreen(h.to.x, h.to.y);
                if (Math.hypot(b2[0] - a2[0], b2[1] - a2[1]) < 8f) continue;
                if (Math.max(a2[0], b2[0]) < mapL - 40f || Math.min(a2[0], b2[0]) > mapR + 40f
                        || Math.max(a2[1], b2[1]) < mapT - 40f || Math.min(a2[1], b2[1]) > mapB + 40f) continue;
                histFlowLine(a2[0], a2[1], b2[0], b2[1], 196);
                dot(a2[0], a2[1], 2f, C.al(HIST_GRAY, 186));
                dot(b2[0], b2[1], 2f, C.al(HIST_GRAY, 186));
                histChipLabel((a2[0] + b2[0]) * .5f, (a2[1] + b2[1]) * .5f, chip);
            }
        }
    }

    /** T11：成员历史跃迁线（跨系段）—— 两星系根节点间的亮灰荧光虚线，标签带成员名。 */
    private void drawMemberHistoryRoutesGalaxy(Canvas c) {
        if (atlas == null || !squadActive() || squad.room.members == null) return;
        dropStaleMemberHops();
        for (SquadState.Member m : squad.room.members) {
            if (m == null || m.id == null || (squad.selfId != null && m.id.equals(squad.selfId))) continue;
            ArrayList<StarAtlas.RouteHop> hs = memberHopsOf(m);
            if (hs == null || hs.isEmpty()) continue;
            String chip = memberHopChip(m);
            for (StarAtlas.RouteHop h : hs) {
                if (h == null || !h.from.valid || !h.to.valid) continue;
                String mfa = atlas.systemIdOf(h.from.system), mta = atlas.systemIdOf(h.to.system);   // 契约里是星系名
                if (mfa.equals(mta)) continue;
                StarAtlas.Place ra2 = atlas.places.get(mfa), rb2 = atlas.places.get(mta);
                if (ra2 == null || rb2 == null || !ra2.hasGalaxy || !rb2.hasGalaxy) continue;
                float[] pa = galaxyProject(ra2.gx, ra2.gy), pb = galaxyProject(rb2.gx, rb2.gy);
                if (Math.hypot(pb[0] - pa[0], pb[1] - pa[1]) < 8f) continue;
                histFlowLine(pa[0], pa[1], pb[0], pb[1], 196);
                histChipLabel((pa[0] + pb[0]) * .5f, (pa[1] + pb[1]) * .5f, chip);
            }
        }
    }

    /** T13：路径线中点小标签（小字号 + 暗底板，避免在任何背景上糊掉；成员线可带 ID 前缀）。 */
    private void histChipLabel(float x, float y, String label) {
        float fs = 10.5f;
        float tw = measure(label, fs, true) + 14f;
        float l = clamp(x - tw * .5f, mapL + 6f, Math.max(mapL + 6f, mapR - 6f - tw));
        float tp = clamp(y - 8f, mapT + 48f, Math.max(mapT + 48f, mapB - 26f));
        rr(l, tp, l + tw, tp + 16f, 5f, C.al(C.BG, 205));
        text(label, l + 7f, tp + 12f, fs, C.al(C.lighten(HIST_GRAY, .25f), 240), false, true, tw - 10f);
    }

    /**
     * 17.0.6-Alpha1261230_8 11b（用户口径）：玩家位置标记从「蓝黑同心圆」改为「光点」——
     * 半径约 4 虚拟px 的白色小圆点 + 约 10px 柔和彩色光晕（本机 = 主色 C.MINT），
     * 与主界面中心圈旁的小队悬浮光点同款；总览（三星系）下同口径，仅整体放大 1.15×。
     * 17.0.6-perf：光晕 shader 固定在单位圆上、按色缓存（glowDotPaint），每帧只有平移/缩放。
     */
    private void drawSelfMarkerAt(Canvas c, float x, float y, boolean galaxy) {
        drawGlowDot(x, y, galaxy ? 1.15f : 1f, C.MINT);
    }

    /** 11b：白色小圆点（≈4px）+ 柔和彩色光晕（≈10px）。k 为整体缩放（总览 1.15）。 */
    private void drawGlowDot(float x, float y, float k, int tone) {
        if (glowDotTone != tone) {
            glowDotTone = tone;
            glowDotPaint.setShader(new RadialGradient(0f, 0f, 1f,
                    new int[]{C.al(0xFFFFFFFF, 128), C.al(tone, 96), C.al(tone, 34), C.al(tone, 0)},
                    new float[]{0f, .34f, .62f, 1f}, Shader.TileMode.CLAMP));
        }
        float hr = 10f * k;
        canvas.save(); canvas.translate(x, y); canvas.scale(hr, hr);
        canvas.drawCircle(0f, 0f, 1f, glowDotPaint);
        canvas.restore();
        dot(x, y, 4f * k, 0xFFFFFFFF);
    }

    /**
     * 11b：光点右侧约 6px 的常显 ID 小标签（与量子 chip 同款底板：暗底 + 色调描边 + 小字号）。
     * 右缘放不下时翻到光点左侧；文字过长按 10 字截断。
     */
    private void drawIdChip(float x, float y, String text, int tone) {
        String t = text == null || text.isEmpty() ? "我" : limitName(text, 10);
        float fs = 11.5f;
        float tw = measure(t, fs, true) + 20f;
        float th = 21f;
        float l = x + 6f;
        if (l + tw > hudR - 4f) l = x - 6f - tw;
        float tp = clamp(y - th * .5f, mapT + 6f, Math.max(mapT + 6f, mapB - 8f - th));
        rr(l, tp, l + tw, tp + th, 7f, C.al(C.BG, 225));
        rrS(l, tp, l + tw, tp + th, 7f, C.al(tone, 212), 1.2f);
        text(t, l + 10f, tp + th * .5f + fs * .36f, fs, C.al(C.CREAM, 242), false, true, tw - 14f);
    }

    /**
     * 11b：成员光点颜色 —— 与 CockpitView.squadDotTone 同口径的星图侧近似
     * （阵亡红 / 倒地危险红 / 受损橙 / 异常黄 / 正常·离线·延迟白 / 其余状态色）。
     * CockpitView 内部的成员脉冲色 / 跃迁中断色在 StarMap 拿不到，保持现有降级。
     */
    private int memberTone(SquadState.Member m) {
        if (m == null) return C.DIM2;
        String disp = SquadState.dispState(m);
        if (m.dead || "dead".equals(disp)) return C.lighten(C.RED, 0.12f);
        if ("downed".equals(disp) || "critical".equals(disp)) return C.RED;
        if ("hurt".equals(disp)) return C.ORANGE;
        if (m.online && !SquadState.abnormalChips(m).isEmpty()) return C.YELLOW;
        if ("ok".equals(disp) || "offline".equals(disp) || "stale".equals(disp)) return 0xFFFFFFFF;
        return C.LIME;
    }

    /** R9: screen position of the inferred player point in the CURRENT system (travel/interrupt ok). */
    private float[] playerScreen() {
        StarAtlas.PlayerState ps = playerState;
        if (ps == null || !ps.hasPos || systemId == null || !systemId.equals(ps.system)) return null;
        float[] w = worldOf((float) ps.wx, (float) ps.wy);
        return worldToScreen(w[0], w[1]);
    }

    private float playerBodyR() {
        StarAtlas.PlayerState ps = playerState;
        if (ps != null && ps.state == StarAtlas.PLAYER_EXACT && ps.place != null
                && ps.place.system.equals(systemId) && ps.place.hasXyz) return drawRadiusPx(ps.place);
        return 7f;
    }

    private int playerStateColor() {
        StarAtlas.PlayerState ps = playerState;
        if (ps == null) return C.LIME;
        switch (ps.state) {
            case StarAtlas.PLAYER_TRAVEL: return QBLUE_HI;
            case StarAtlas.PLAYER_INTERRUPTED: return C.ORANGE;
            default: return C.LIME;
        }
    }

    private void drawSelfMarkerSystem(Canvas c) {
        // R9: during quantum travel / after an interruption the marker follows the interpolated /
        // frozen point — never the star or the trip start. Exact state uses the real place position.
        float[] q = playerScreen();
        if (q == null) return;
        // 17.0.6-Alpha1261230_8 11b：光点（本机 = 主色）+ 常显 ID 小标签；跃迁/中断态附 ETA / 剩余距离。
        drawSelfMarkerAt(c, q[0], q[1], false);
        StarAtlas.PlayerState ps = playerState;
        String id = localSelfName(null);
        String extra = "";
        if (ps != null && ps.state == StarAtlas.PLAYER_TRAVEL) {
            String eta = localTravelEta();
            extra = eta.isEmpty() ? " · 跃迁中" : " · " + eta;
        } else if (ps != null && ps.hasRemaining && ps.remainingM >= 0 && ps.state == StarAtlas.PLAYER_INTERRUPTED) {
            extra = " · 剩余 " + fmtDist(ps.remainingM);
        }
        drawIdChip(q[0], q[1], id + extra, C.MINT);
    }

    /** Galaxy-view portion of auto routes: cross-system legs + same-system pulse rings. */
    private void drawQuantumGalaxyLines(Canvas c) {
        if (quantumRoutes.isEmpty() || atlas == null) return;
        float sizeK = clamp(.86f + .14f * (gZoom - 1f) / 1.05f, .8f, 1.08f);
        for (QRoute q : quantumRoutes) {
            if (q == null || q.samePlace || q.startAnchor == null || q.targetAnchor == null) continue;
            StarAtlas.Place sr = atlas.places.get(q.startAnchor.system), tr = atlas.places.get(q.targetAnchor.system);
            if (sr == null || tr == null || !sr.hasGalaxy || !tr.hasGalaxy) continue;
            float[] pa = galaxyProject(sr.gx, sr.gy), pb = galaxyProject(tr.gx, tr.gy);
            if (q.crossSystem) {
                quantumFlow(pa[0], pa[1], pb[0], pb[1], 1f);
                // 17.0.6: member progress dot riding the inter-system quantum line.
                float pg = qtProgress(q);
                if (pg >= 0f) {
                    float px = pa[0] + (pb[0] - pa[0]) * clamp01(pg);
                    float py = pa[1] + (pb[1] - pa[1]) * clamp01(pg);
                    qtProgressDot(px, py);
                }
            } else {
                float rad = 46f * sizeK;
                float ph = (time / 900f) % 1f;
                ring(pa[0], pa[1], rad, C.al(QBLUE, 150), 2.2f);
                ring(pa[0], pa[1], rad + 7f, C.al(QBLUE, 60), 1.4f);
                style(C.al(QBLUE_PALE, 240), 3.0f);
                paint.setPathEffect(dashEffect(14f, 20f, -((time / 13f) % 34f)));
                canvas.drawCircle(pa[0], pa[1], rad, paint);
                paint.setPathEffect(null);
                float a = ph * (float) (Math.PI * 2);
                dot(pa[0] + (float) Math.cos(a) * rad, pa[1] + (float) Math.sin(a) * rad, 3.2f, QBLUE_PALE);
            }
        }
    }

    /** R8: plotted cross-system user route in the galaxy overview (blue enough / red insufficient). */
    private void drawUserRouteGalaxy(Canvas c) {
        RouteInfo r = routeInfo;
        if (!routeOpen || r == null || !r.computable || r.samePlace || !r.crossSystem) return;
        if (localQuantumActive || atlas == null) return;
        StarAtlas.Place sa = r.startAnchor != null ? r.startAnchor : r.start;
        StarAtlas.Place tb = r.targetAnchor != null ? r.targetAnchor : r.target;
        if (sa == null || tb == null) return;
        StarAtlas.Place ra = atlas.places.get(sa.system), rb = atlas.places.get(tb.system);
        if (ra == null || rb == null || !ra.hasGalaxy || !rb.hasGalaxy || ra == rb) return;
        float[] pa = galaxyProject(ra.gx, ra.gy), pb = galaxyProject(rb.gx, rb.gy);
        int fuel = routeFuelState(r);
        int base = fuel == 2 ? ROUTE_RED : QBLUE, hi = fuel == 2 ? ROUTE_RED_HI : QBLUE_HI, pale = fuel == 2 ? ROUTE_RED_PALE : QBLUE_PALE;
        routeFlow(pa[0], pa[1], pb[0], pb[1], 0f, base, hi, pale, fuel == 2 ? .92f : 1f, 1.25f, 1f, 1f);
    }

    private void drawQuantumGalaxyChips(Canvas c) {
        if (quantumRoutes.isEmpty() || atlas == null) return;
        float sizeK = clamp(.86f + .14f * (gZoom - 1f) / 1.05f, .8f, 1.08f);
        ArrayList<RectF> used = new ArrayList<>();
        for (QRoute q : quantumRoutes) {
            if (q == null || q.samePlace || q.startAnchor == null || q.targetAnchor == null) continue;
            StarAtlas.Place sr = atlas.places.get(q.startAnchor.system), tr = atlas.places.get(q.targetAnchor.system);
            if (sr == null || tr == null || !sr.hasGalaxy || !tr.hasGalaxy) continue;
            float[] pa = galaxyProject(sr.gx, sr.gy), pb = galaxyProject(tr.gx, tr.gy);
            if (q.crossSystem) {
                float dx = pb[0] - pa[0], dy = pb[1] - pa[1];
                float len = Math.max(1f, (float) Math.hypot(dx, dy));
                float nx = -dy / len, ny = dx / len;
                if (ny > 0f) { nx = -nx; ny = -ny; }
                float off = Math.min(64f, Math.max(34f, len * .16f));
                quantumChip((pa[0] + pb[0]) * .5f + nx * off, (pa[1] + pb[1]) * .5f + ny * off, q, used);
            } else {
                // Same-system route: keep the ETA chip below the root label/stats and away from the
                // "我" pin (which sits above the star) and the cross-system route labels.
                float rad = 46f * sizeK + 30f;
                quantumChip(pa[0], pa[1] + rad + 52f, q, used);
            }
        }
    }

    private void drawSelfMarkerGalaxy(Canvas c) {
        if (atlas == null) return;
        StarAtlas.PlayerState ps = playerState;
        // 17.0.6：总览级只要求知道所在星系（系内精确定位缺失时总览仍能显示所在星系的光点；
        // 系内视图 playerScreen 才要求 hasPos，不再把玩家吸附到中心恒星）。
        if (ps == null || ps.system.isEmpty()) return;
        // cross-system travel/interruption: interpolate between origin and destination systems
        if ((ps.state == StarAtlas.PLAYER_TRAVEL || ps.state == StarAtlas.PLAYER_INTERRUPTED)
                && ps.dest != null && ps.tripStart != null
                && !ps.tripStart.system.equals(ps.dest.system)) {
            StarAtlas.Place ra = atlas.places.get(ps.tripStart.system), rb = atlas.places.get(ps.dest.system);
            if (ra != null && rb != null && ra.hasGalaxy && rb.hasGalaxy) {
                float p = clamp01(ps.progress);
                float gx = ra.gx + (rb.gx - ra.gx) * p, gy = ra.gy + (rb.gy - ra.gy) * p;
                float[] q = galaxyProject(gx, gy);
                // 11b：总览同口径 —— 光点（1.15×）+ 常显 ID；跃迁/中断态附 ETA / 剩余距离。
                drawSelfMarkerAt(c, q[0], q[1], true);
                String chip = localSelfName(null);
                if (ps.state == StarAtlas.PLAYER_TRAVEL) {
                    String eta = localTravelEta();
                    chip += eta.isEmpty() ? " · 跃迁中" : " · " + eta;
                } else if (ps.hasRemaining && ps.remainingM >= 0) {
                    chip += " · 剩余 " + fmtDist(ps.remainingM);
                }
                drawIdChip(q[0], q[1], chip, C.MINT);
                return;
            }
        }
        StarAtlas.Place root = atlas.places.get(ps.system);
        if (root == null || !root.hasGalaxy) return;
        float[] q = galaxyProject(root.gx, root.gy);
        // 11b：光点 + 常显 ID（保持在星系图标处的既有落点逻辑，仅替换视觉与常显标签）。
        drawSelfMarkerAt(c, q[0], q[1], true);
        String chip = localSelfName(null);
        if (ps.state == StarAtlas.PLAYER_INTERRUPTED && ps.hasRemaining && ps.remainingM >= 0)
            chip += " · 剩余 " + fmtDist(ps.remainingM);
        drawIdChip(q[0], q[1], chip, C.MINT);
    }

    /**
     * 17.0.6-Alpha1261230_8 T13：星桥契约 {@code ship.quantum.from/to} 端点解析（防御式）——
     * 缺 system 或 x/y 非数 → null（调用侧不画）。mock 与未来 Snapshot/SquadState 透出的
     * 字段都走这一份解析，保证三端同构。
     */
    private static StarAtlas.QtPoint parseQtPoint(JSONObject o) {
        if (o == null) return null;
        String sys = o.optString("system", "");
        double x = o.optDouble("x", Double.NaN), y = o.optDouble("y", Double.NaN);
        if (sys.trim().isEmpty() || Double.isNaN(x) || Double.isNaN(y)
                || Double.isInfinite(x) || Double.isInfinite(y)) return null;
        StarAtlas.QtPoint p = new StarAtlas.QtPoint();
        p.system = sys.trim();
        p.x = x; p.y = y;
        double z = o.optDouble("z", Double.NaN);
        p.z = Double.isNaN(z) || Double.isInfinite(z) ? 0.0 : z;
        p.name = o.optString("name", "");
        p.valid = true;
        return p;
    }

    /** T13：契约 {@code ship.routeHistory[i]} 解析（from/to 任一缺失 → null，直接不画）。 */
    private static StarAtlas.RouteHop parseRouteHop(JSONObject o) {
        if (o == null) return null;
        StarAtlas.QtPoint from = parseQtPoint(o.optJSONObject("from"));
        StarAtlas.QtPoint to = parseQtPoint(o.optJSONObject("to"));
        if (from == null || to == null) return null;
        StarAtlas.RouteHop h = new StarAtlas.RouteHop();
        h.from = from; h.to = to;
        h.at = o.optLong("at", 0L);
        h.interrupted = "interrupted".equals(o.optString("state", ""));
        return h;
    }

    /**
     * Optional on-device mock injected via the activity intent extra {@code starmap_mock_quantum}
     * (JSON with local + members). Used only to verify the quantum UI without a running game; a
     * normal launch has no extra and therefore no mock.
     */
    private void ensureQuantumMock(long t) {
        if (mockChecked) return;
        mockChecked = true;
        if (!(context instanceof Activity)) return;
        Intent it;
        try { it = ((Activity) context).getIntent(); } catch (Throwable bad) { return; }
        if (it == null) return;
        String raw = it.getStringExtra("starmap_mock_quantum");
        if (raw == null || raw.trim().isEmpty()) return;
        String trimmed = raw.trim();
        if (!trimmed.startsWith("{")) {
            // adb shell strips double quotes on some hosts; accept a base64-encoded JSON payload.
            try {
                raw = new String(android.util.Base64.decode(trimmed, android.util.Base64.DEFAULT), StandardCharsets.UTF_8);
            } catch (Throwable ignored) {}
        }
        android.util.Log.d("StarMap", "mock quantum extra: " + raw);
        try {
            JSONObject o = new JSONObject(raw);
            JSONObject lo = o.optJSONObject("local");
            if (lo != null) {
                Snapshot s = new Snapshot();
                s.hasFrame = true; s.bridgeStatus = "live";
                s.hasQuantum = true;
                s.qState = lo.optString("qState", Q_TRAVEL);
                s.qDest = lo.optString("qDest", "");
                float eta = (float) lo.optDouble("eta", -1);
                s.hasEta = eta > 0f; s.eta = Math.max(0f, eta);
                mockInterruptAfterMs = lo.optLong("interruptAfterMs", -1L);
                if (lo.has("remainingDistanceM")) {
                    s.hasRemainingDistance = true;
                    s.remainingDistanceM = Math.max(0.0, lo.optDouble("remainingDistanceM", 0));
                }
                if (lo.has("quantumFuel")) {
                    s.hasQuantumFuel = true;
                    s.quantumFuel = clamp01((float) lo.optDouble("quantumFuel", 0));
                }
                s.locName = lo.optString("locName", "");
                s.playerName = lo.optString("playerName", "Pilot");
                s.shipName = lo.optString("shipName", "");
                s.shipMaker = lo.optString("shipMaker", "");
                s.hasVehicle = true;
                JSONArray pa = lo.optJSONArray("locationPath");
                if (pa != null) {
                    String[] arr = new String[pa.length()];
                    for (int i = 0; i < pa.length(); i++) arr[i] = pa.optString(i, "");
                    s.locationPath = arr;
                } else if (!s.locName.isEmpty()) {
                    s.locationPath = new String[]{s.locName};
                }
                mockFrame = s;
                if (s.hasEta) { mockEta0 = s.eta; mockEtaStart = t; }
            }
            JSONArray ma = o.optJSONArray("members");
            if (ma != null && ma.length() > 0) {
                SquadState.Ui ui = new SquadState.Ui();
                SquadState.Room room = new SquadState.Room();
                room.roomId = "mock-room"; room.roomName = "Mock Squad";
                room.selfId = "mock-self"; room.hostId = "mock-self"; room.epoch = "mock-epoch";
                ui.selfId = "mock-self"; ui.room = room; ui.role = "host";
                SquadState.Member self = new SquadState.Member();
                self.id = "mock-self"; self.name = "我"; self.online = true; self.locationAt = t;
                self.location = mockFrame != null ? mockFrame.locName : "Everus Harbor";
                self.locationPath = mockFrame != null ? mockFrame.locationPath : new String[]{"Everus Harbor"};
                room.members.add(self);
                for (int i = 0; i < ma.length(); i++) {
                    JSONObject mo = ma.optJSONObject(i);
                    if (mo == null) continue;
                    SquadState.Member m = new SquadState.Member();
                    m.id = mo.optString("id", "mock-" + i);
                    m.name = mo.optString("name", "Pilot");
                    m.online = true; m.stale = false; m.locationAt = t;
                    m.location = mo.optString("locName", "");
                    JSONArray pa = mo.optJSONArray("locationPath");
                    if (pa != null) {
                        String[] arr = new String[pa.length()];
                        for (int j = 0; j < pa.length(); j++) arr[j] = pa.optString(j, "");
                        m.locationPath = arr;
                    } else if (!m.location.isEmpty()) {
                        m.locationPath = new String[]{m.location};
                    }
                    SquadState.Ship sh = new SquadState.Ship();
                    sh.name = mo.optString("shipName", "Ship");
                    sh.className = mo.optString("shipName", "Ship");
                    sh.qState = mo.optString("qState", Q_TRAVEL);
                    sh.qDest = mo.optString("qDest", "");
                    float eta = (float) mo.optDouble("eta", -1);
                    sh.hasEta = eta > 0f; sh.qEta = eta;
                    m.ship = sh;
                    room.members.add(m);
                }
                mockSquad = ui;
            }
            // T13：mock 历史跃迁（routeHistory，契约同构）→ 注入 PlayerTracker，验证跃迁路径线绘制。
            JSONArray rh = o.optJSONArray("routeHistory");
            if (rh != null && rh.length() > 0) {
                ArrayList<StarAtlas.RouteHop> hs = new ArrayList<>();
                for (int i = 0; i < rh.length() && hs.size() < 3; i++) {
                    StarAtlas.RouteHop h = parseRouteHop(rh.optJSONObject(i));
                    if (h != null) hs.add(h);
                }
                if (!hs.isEmpty()) StarAtlas.injectMockHops(hs);
            }
            android.util.Log.d("StarMap", "mock quantum built: frame=" + (mockFrame != null) + " squad=" + (mockSquad != null));
        } catch (Throwable bad) {
            android.util.Log.w("StarMap", "mock quantum failed", bad);
        }
    }

    private void addWrapped(List<Line> out, String s, int color, float fs, boolean bold, float maxW) {
        if (s == null || s.isEmpty() || maxW <= 8f) return;
        paint.setTypeface(bold ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT);
        paint.setTextSize(fs);
        String rest = s;
        int guard = 0;
        while (!rest.isEmpty() && guard++ < 8) {
            int n = paint.breakText(rest, true, maxW, null);
            if (n <= 0) n = 1;
            if (n < rest.length() && Character.isHighSurrogate(rest.charAt(n - 1))) n--;
            out.add(new Line(rest.substring(0, n), color, fs, bold));
            rest = rest.substring(n);
        }
    }

    private void addLiveRouteLines(List<Line> out, float maxW) {
        if (preview) { addWrapped(out, "实时遥测：预览模式 · 无实时数据", C.DIM, 12.5f, false, maxW); return; }
        if (frame == null || !frame.hasFrame || !"live".equals(frame.bridgeStatus)) {
            addWrapped(out, "实时遥测：未连接（以上估算仍可参考）", C.DIM, 12.5f, false, maxW);
            return;
        }
        Snapshot f = frame;
        boolean qt = quantumTraveling(f) || f.hasEta || !f.qDest.isEmpty();
        if (qt) {
            addWrapped(out, "实时跃迁：" + (f.qDest == null || f.qDest.isEmpty() ? "目标未知" : f.qDest), C.SKY, 13.5f, false, maxW);
            String eta = f.hasEta ? fmtEta(f.eta) : "遥测未提供";
            Double rem = remainingDistance(f);
            addWrapped(out, "ETA " + eta + " · 剩余距离 " + (rem != null ? fmtDist(rem) : "遥测未提供"), C.SKY, 13.5f, false, maxW);
        } else {
            addWrapped(out, "实时：当前未进行量子跃迁", C.DIM, 12.5f, false, maxW);
        }
        addWrapped(out, "量子燃料：" + (f.hasQuantumFuel ? Math.round(f.quantumFuel * 100f) + "%" : "遥测未提供"),
                f.hasQuantumFuel ? C.CREAM : C.DIM, 13.5f, false, maxW);
    }

    private ArrayList<Line> buildRouteLines(float maxW) {
        ArrayList<Line> out = new ArrayList<>();
        RouteInfo r = routeInfo;
        if (r == null) r = computeRoute();
        StarAtlas.Place start = r.start, tgt = r.target;
        addRouteBi(out, "起点  " + (start != null ? limitName(placeName(start), 30) : "当前位置未知"),
                start != null ? limitName(placeEn(start), 40) : "", C.CREAM, 14.5f, true, maxW);
        addRouteBi(out, "终点  " + (tgt != null ? limitName(placeName(tgt), 30) : "未选择"),
                tgt != null ? limitName(placeEn(tgt), 40) : "", C.CREAM, 14.5f, true, maxW);
        if (r.samePlace) {
            addWrapped(out, "参考估算 · 已在目标地点，无需跃迁", C.MINT, 13.5f, false, maxW);
        } else if (tgt == null) {
            addWrapped(out, "不可计算 · " + r.reason, C.HOT, 13.5f, false, maxW);
        } else if (!r.computable) {
            addWrapped(out, "不可计算 · " + r.reason, C.HOT, 14f, true, maxW);
            if (r.jumpFound && r.gateA != null && r.gateB != null) {
                addRouteBi(out, "已找到跃迁边：" + limitName(placeName(r.gateA), 18) + " → " + limitName(placeName(r.gateB), 18) + "（1 次）",
                        routeEnPair(r.gateA, r.gateB), C.SKY, 13f, false, maxW);
            }
            if (r.startNonQt) addWrapped(out, "起点非直达 QT 点 · 末段需手动离地/升空", C.HOT, 13f, false, maxW);
            if (r.targetNonQt && r.targetAnchor != null) addRouteBi(out, "末段无 QT：" + limitName(placeName(r.targetAnchor), 20) + " → " + limitName(placeName(tgt), 20) + " · 手动飞行",
                    routeEnPair(r.targetAnchor, tgt), C.HOT, 13f, false, maxW);
        } else {
            addWrapped(out, "参考估算 · 按静态坐标直线距离，仅供选点参考", C.MINT, 13.5f, true, maxW);
            if (r.crossSystem) {
                if (r.startNonQt && r.startAnchor != null) {
                    addRouteBi(out, "手动起点：" + limitName(placeName(start), 18) + " → " + limitName(placeName(r.startAnchor), 18) + " ≈ " + fmtDist(r.manualStartM),
                            routeEnPair(start, r.startAnchor), C.HOT, 13.5f, false, maxW);
                }
                addRouteBi(out, "QT 1：" + limitName(placeName(r.startAnchor), 18) + " → " + limitName(placeName(r.gateA), 18) + " ≈ " + fmtDist(dist(r.startAnchor, r.gateA)),
                        routeEnPair(r.startAnchor, r.gateA), C.SKY, 13.5f, false, maxW);
                addRouteBi(out, "跃迁：" + limitName(placeName(r.gateA), 18) + " → " + limitName(placeName(r.gateB), 18) + " · 单跳（1 次）",
                        routeEnPair(r.gateA, r.gateB), C.lighten(C.HOT, .15f), 13.5f, true, maxW);
                addRouteBi(out, "QT 2：" + limitName(placeName(r.gateB), 18) + " → " + limitName(placeName(r.targetAnchor), 18) + " ≈ " + fmtDist(dist(r.gateB, r.targetAnchor)),
                        routeEnPair(r.gateB, r.targetAnchor), C.SKY, 13.5f, false, maxW);
                addWrapped(out, "QT 段合计 ≈ " + fmtDist(r.qtDistanceM) + " · 跨星系跃迁段里程未计入（资料不含）", C.CREAM, 13f, false, maxW);
            } else {
                if (r.startNonQt && r.startAnchor != null) {
                    addRouteBi(out, "手动起点：" + limitName(placeName(start), 18) + " → " + limitName(placeName(r.startAnchor), 18) + " ≈ " + fmtDist(r.manualStartM),
                            routeEnPair(start, r.startAnchor), C.HOT, 13.5f, false, maxW);
                }
                if (r.startAnchor == r.targetAnchor) {
                    addWrapped(out, "QT：无需系内跃迁（同一 QT 端点）", C.SKY, 13.5f, false, maxW);
                } else {
                    addRouteBi(out, "QT：" + limitName(placeName(r.startAnchor), 18) + " → " + limitName(placeName(r.targetAnchor), 18) + " ≈ " + fmtDist(r.qtDistanceM),
                            routeEnPair(r.startAnchor, r.targetAnchor), C.SKY, 13.5f, false, maxW);
                }
                addWrapped(out, "QT 段合计 ≈ " + fmtDist(r.qtDistanceM) + "（直线距离）", C.CREAM, 13f, false, maxW);
            }
            if (r.targetNonQt && r.targetAnchor != null) {
                addRouteBi(out, "末段无 QT：" + limitName(placeName(r.targetAnchor), 20) + " → " + limitName(placeName(tgt), 20) + " · 手动飞行 ≈ " + fmtDist(r.manualTargetM),
                        routeEnPair(r.targetAnchor, tgt), C.HOT, 13.5f, true, maxW);
            }
            addWrapped(out, "QT 时间：参考估算（取决于量子引擎，非精确）", C.DIM, 12.5f, false, maxW);
            // R8 fuel verdict: snapshot exposes only a 0..1 quantum-fuel fraction (no burn model).
            int fuel = routeFuelState(r);
            double rangeM = fuelFrac * FULL_TANK_RANGE_M;
            if (!fuelKnown) {
                addWrapped(out, "燃料：快照未提供量子燃料 · 暂按足够到达处理（估算，蓝色）", C.SKY, 12.5f, false, maxW);
            } else if (fuel == 2) {
                addWrapped(out, "燃料：不足！剩余 " + Math.round(fuelFrac * 100f) + "% ≈ " + fmtDist(rangeM)
                        + " · 航线 " + fmtDist(r.qtDistanceM) + " · 已标记红色", ROUTE_RED, 12.5f, true, maxW);
            } else {
                addWrapped(out, "燃料：足够 · 剩余 " + Math.round(fuelFrac * 100f) + "% ≈ " + fmtDist(rangeM)
                        + " · 航线 " + fmtDist(r.qtDistanceM) + " · 已标记蓝色", QBLUE_HI, 12.5f, true, maxW);
            }
            addWrapped(out, "燃料估算假设：满箱量子续航 ≈ " + fmtDist(FULL_TANK_RANGE_M)
                    + "（剩余燃料% × 60 Gm；非游戏精确耗油模型）", C.DIM, 11.5f, false, maxW);
        }
        addWrapped(out, "基于地点类型推断，仅供估算 · 非游戏实际航线", C.DIM, 12f, false, maxW);
        if (!r.computable) addWrapped(out, "请在游戏内星图手动确认目标", C.DIM, 12f, false, maxW);
        out.add(new Line("", C.DIM, 8f, false));
        addLiveRouteLines(out, maxW);
        return out;
    }

    /** One route line: Chinese main text + English small line (place names only) underneath. */
    private void addRouteBi(List<Line> out, String cn, String en, int color, float fs, boolean bold, float maxW) {
        addWrapped(out, cn, color, fs, bold, maxW);
        if (en != null && !en.isEmpty()) {
            addWrapped(out, en, C.al(color, 210), Math.max(9.5f, fs - 2.5f), false, maxW);
        }
    }

    /** "EN name A → EN name B" for the small English line under a route leg (empty if neither has EN). */
    private String routeEnPair(StarAtlas.Place a, StarAtlas.Place b) {
        String ea = a == null ? "" : limitName(placeEn(a), 22);
        String eb = b == null ? "" : limitName(placeEn(b), 22);
        if (ea.isEmpty() && eb.isEmpty()) return "";
        if (ea.isEmpty()) return eb;
        if (eb.isEmpty()) return ea;
        return ea + " → " + eb;
    }

    // =====================================================================================
    // side panels
    // =====================================================================================
    /**
     * Floating window chrome: soft drop shadow + accent glow, a chamfered top corner (towards the
     * chart), rounded remaining corners, translucent body and a light inner bracket. Deliberately
     * lighter than a full-height side bar so the unified page background shows around it.
     */
    private void floatPanel(Canvas c, float l, float t, float r, float b, boolean cutRight, int accent) {
        if (b - t < 60f) b = t + 60f;
        // faint accent glow hugging the outline
        for (int i = 3; i >= 1; i--) {
            float e = i * 3f;
            rrS(l - e, t - e, r + e, b + e, FLOAT_RAD + e, C.al(accent, Math.max(6, 18 - i * 5)), 4.5f);
        }
        // soft drop shadow below the window
        for (int i = 4; i >= 1; i--) {
            rr(l + 2f, t + 5f + i * 2f, r - 2f, b + 5f + i * 2f, FLOAT_RAD, C.al(0xFF000000, 10 + i * 6));
        }
        float rad = FLOAT_RAD, cut = FLOAT_CUT;
        path.reset();
        if (cutRight) {
            path.moveTo(l + rad, t);
            path.lineTo(r - cut, t);
            path.lineTo(r, t + cut);
            path.lineTo(r, b - rad);
            path.quadTo(r, b, r - rad, b);
            path.lineTo(l + rad, b);
            path.quadTo(l, b, l, b - rad);
            path.lineTo(l, t + rad);
            path.quadTo(l, t, l + rad, t);
            path.close();
        } else {
            path.moveTo(l + cut, t);
            path.lineTo(r - rad, t);
            path.quadTo(r, t, r, t + rad);
            path.lineTo(r, b - rad);
            path.quadTo(r, b, r - rad, b);
            path.lineTo(l + rad, b);
            path.quadTo(l, b, l, b - rad);
            path.lineTo(l, t + cut);
            path.close();
        }
        // T12：悬浮窗基底 = 页面背景色系（同顶栏/星动栏），不再用主题 PANEL（暖色主题下会变成棕橙色）。
        // 17.0.6-Alpha1261231_2 #3：悬浮窗底色 = 主题色（不再用压暗的星图底色）
        style(C.al(themePanelColor(), 248), 0);
        c.drawPath(path, paint);
        // faint top wash for depth (kept translucent so the page grid still reads through)
        c.save();
        c.clipPath(path);
        style(C.al(C.PANEL2, 30), 0);
        c.drawRect(l, t, r, t + 44f, paint);
        c.restore();
        // border + chamfer accent + short top accent bar + inner corner brackets
        style(C.al(C.LINE2, 225), 1.6f);
        c.drawPath(path, paint);
        if (cutRight) line(r - cut, t, r, t + cut, C.al(accent, 230), 2.0f);
        else line(l + cut, t, l, t + cut, C.al(accent, 230), 2.0f);
        line(l + 24f, t + 1.4f, l + 88f, t + 1.4f, C.al(accent, 230), 2.8f);
        brackets(l + 9f, t + 9f, r - 9f, b - 9f, 13f, C.al(accent, 58), 1.1f);
    }

    private void drawLeftPanel(Canvas c) {
        floatPanel(c, M, leftPanelT, leftR, leftPanelB, true, C.MINT);

        // search bar
        bevel(searchR.left, searchR.top, searchR.right, searchR.bottom, 11f,
                C.al(C.mix(themePanelColor(), C.PANEL2, .22f), 248),
                searchFocused ? C.MINT : C.al(C.LINE2, 220), searchFocused ? 2.0f : 1.4f);
        float isx = searchR.left + 24f, isy = (searchR.top + searchR.bottom) * .5f - 2f;
        ring(isx, isy, 6.2f, C.al(C.MINT, 230), 1.7f);
        line(isx + 4.5f, isy + 4.5f, isx + 9f, isy + 9f, C.al(C.MINT, 230), 1.8f);
        float tx = searchR.left + 44f;
        float textMax = searchR.right - tx - (query.isEmpty() ? 12f : 36f);
        if (query.isEmpty()) {
            text("搜索地点 · 中文 / English / 别名", tx, (searchR.top + searchR.bottom) * .5f + 5f, 14f, C.al(C.DIM, 235), false, false, textMax);
        } else {
            text(query, tx, (searchR.top + searchR.bottom) * .5f + 6f, 16.5f, C.CREAM, false, false, textMax);
            if (searchFocused) {
                float qw = Math.min(measure(query, 16.5f, false), textMax);
                int ba = (int) ((time / 520L) % 2 == 0 ? 240 : 70);
                line(tx + qw + 2f, searchR.top + 13f, tx + qw + 2f, searchR.bottom - 13f, C.al(C.MINT, ba), 1.6f);
            }
        }
        hitOnly("search", searchR.left, searchR.top, searchR.right, searchR.bottom);
        if (!query.isEmpty()) {
            float cbx = searchR.right - 24f, cby = (searchR.top + searchR.bottom) * .5f + 7f;
            textPlain("×", cbx, cby, 23f, C.al(C.DIM, 235), true, false);
            hitOnly("searchclear", searchR.right - 42f, searchR.top, searchR.right, searchR.bottom);
        }

        // T15：左侧悬浮窗常驻内容只剩「搜索栏 + 我的位置按钮」；候选/航线列表仅在搜索输入后（或航线视图打开时）出现。
        float hy = searchR.bottom + 21f;
        boolean listOn = routeOpen || !query.isEmpty();
        if (listOn && routeOpen) {
            text("航线参考", listR.left + 2f, hy, 13.5f, C.CREAM, false, true, 90f);
            float tw = measure("航线参考", 13.5f, true);
            text("ROUTE", listR.left + 8f + tw, hy, 10.5f, C.al(C.DIM, 220), false, true, 70f);
            textRight("‹ 返回候选", listR.right - 2f, hy, 12.5f, C.al(C.MINT, 235), false, 90f);
            float cw = Math.min(90f, measure("‹ 返回候选", 12.5f, false));
            hitOnly("routeclose", listR.right - cw - 12f, hy - 18f, listR.right + 2f, hy + 6f);
        } else if (listOn) {
            text("候选地点", listR.left + 2f, hy, 13.5f, C.CREAM, false, true, 90f);
            float tw = measure("候选地点", 13.5f, true);
            text(String.valueOf(candidates.size()), listR.left + 10f + tw, hy, 12.5f, C.al(C.MINT, 235), false, true, 50f);
            textRight("轻触定位 · 回车一键定位", listR.right - 2f, hy, 11.5f, C.al(C.DIM, 225), false, 170f);
        }

        if (routeOpen) drawRouteView(c);
        else if (!query.isEmpty()) drawCandidateList(c);   // #26：空查询时不再画「输入地点名称…」提示文字

        // T15：左侧悬浮窗仅保留「搜索栏 + 候选列表 + 我的位置按钮」；移除选中地点/TARGET 卡片、标记点菜单。
        drawBottomButtons(c);
    }

    private void drawCandidateList(Canvas c) {
        float listH = listR.height();
        int count = candidates.size();
        candMaxScroll = Math.max(0f, count * candRowH - listH);
        candScroll = clamp(candScroll, 0f, candMaxScroll);
        if (atlas == null) {
            text(problem, (listR.left + listR.right) * .5f, listR.top + listH * .4f, 16f, C.HOT, true, true, listR.width() - 20f);
            return;
        }
        if (count == 0) {
            String msg = StarAtlas.normalize(query).isEmpty()
                    ? "当前范围没有主要地点" : "没有匹配地点 · 可尝试中文名、English 或别名";
            text(msg, (listR.left + listR.right) * .5f, listR.top + listH * .35f, 14.5f, C.al(C.DIM, 235), true, false, listR.width() - 20f);
            return;
        }
        canvas.save();
        canvas.clipRect(listR.left, listR.top, listR.right, listR.bottom);
        int first = Math.max(0, (int) (candScroll / candRowH));
        int last = Math.min(count, (int) ((candScroll + listH) / candRowH) + 2);
        for (int i = first; i < last; i++) {
            StarAtlas.Place p = candidates.get(i);
            float y = listR.top + i * candRowH - candScroll;
            boolean sel = target != null && p.id.equals(target.id);
            if (sel) {
                rr(listR.left, y + 1f, listR.right, y + candRowH - 1f, 7f, C.al(C.MINT, 26));
                rr(listR.left + 1f, y + 8f, listR.left + 4f, y + candRowH - 8f, 1.5f, C.MINT);
            }
            int col = typeColor(p);
            float x0 = listR.left + 16f, cy = y + 24f;
            if ("Star".equals(p.type)) dot(x0, cy, 6f, col);
            else if ("Planet".equals(p.type)) { dot(x0, cy, 5f, col); ring(x0, cy, 7f, C.al(col, 120), 1f); }
            else if ("LandingZone".equals(p.type)) { path.reset(); path.moveTo(x0, cy - 6f); path.lineTo(x0 + 6f, cy); path.lineTo(x0, cy + 6f); path.lineTo(x0 - 6f, cy); path.close(); style(col, 0); canvas.drawPath(path, paint); }
            else if ("Manmade".equals(p.type) || "Manmade_VisibleOnInteraction".equals(p.type)) { path.reset(); path.moveTo(x0, cy - 5.5f); path.lineTo(x0 + 5.5f, cy); path.lineTo(x0, cy + 5.5f); path.lineTo(x0 - 5.5f, cy); path.close(); style(C.al(col, 200), 0); canvas.drawPath(path, paint); }
            else { dot(x0, cy, 4f, C.al(col, 220)); }
            float nameMax = listR.width() - 52f;
            String mainName = limitName(placeName(p), 26);
            String enName = limitName(placeEn(p), 42);
            boolean two = !enName.isEmpty();
            text(mainName, listR.left + 31f, y + (two ? 21f : 27f), 15.5f, sel ? C.CREAM : C.al(C.CREAM, 238), false, sel, nameMax);
            if (two) {
                text(enName, listR.left + 31f, y + 37f, 11.5f, C.al(C.mix(col, C.DIM, .35f), 232), false, false, nameMax);
            }
            String sub = typeLabel(p) + " · " + limitName(placePath(p), 42) + (p.hasXyz ? "" : " · 无平面坐标");
            text(sub, listR.left + 31f, y + (two ? 55f : 47f), 10.5f, p.hasXyz ? C.al(C.DIM, 228) : C.al(C.HOT, 215), false, false, nameMax);
            if (!p.hasXyz) textRight("无坐标", listR.right - 4f, y + 20f, 10.5f, C.al(C.HOT, 220), true, 48f);
            style(C.al(C.LINE, 80), 1f);
            canvas.drawLine(listR.left + 10f, y + candRowH - .5f, listR.right - 4f, y + candRowH - .5f, paint);
            if (hitsEnabledForUi()) hits.add(new Hit("cand:" + i, listR.left, y, listR.right, y + candRowH));
        }
        canvas.restore();
        // thin scroll indicator
        if (candMaxScroll > 0f) {
            float trackH = listH - 8f;
            float th = Math.max(28f, trackH * listH / (count * candRowH));
            float ty = listR.top + 4f + (trackH - th) * (candScroll / candMaxScroll);
            rr(listR.right - 3.5f, ty, listR.right - 1f, ty + th, 1.2f, C.al(C.MINT, 110));
        }
    }

    private void drawRouteView(Canvas c) {
        float maxW = listR.width() - 8f;
        ArrayList<Line> lines = buildRouteLines(maxW);
        float total = 0f;
        for (Line l : lines) total += Math.max(10f, l.size + 7f);
        float listH = listR.height();
        routeMaxScroll = Math.max(0f, total - listH);
        routeScroll = clamp(routeScroll, 0f, routeMaxScroll);
        canvas.save();
        canvas.clipRect(listR.left, listR.top, listR.right, listR.bottom);
        float y = listR.top - routeScroll;
        for (Line l : lines) {
            float lh = Math.max(10f, l.size + 7f);
            if (y + lh >= listR.top - 4f && y <= listR.bottom + 4f) {
                if (l.s.isEmpty()) { /* spacer */ }
                else if (l.bold) text(l.s, listR.left + 4f, y + l.size, l.size, l.color, false, true, maxW);
                else text(l.s, listR.left + 4f, y + l.size, l.size, l.color, false, false, maxW);
            }
            y += lh;
        }
        canvas.restore();
        if (routeMaxScroll > 0f) {
            float trackH = listH - 8f;
            float th = Math.max(28f, trackH * listH / total);
            float ty = listR.top + 4f + (trackH - th) * (routeScroll / routeMaxScroll);
            rr(listR.right - 3.5f, ty, listR.right - 1f, ty + th, 1.2f, C.al(C.MINT, 110));
        }
    }

    private void drawBottomButtons(Canvas c) {
        float pad = 14f, myH = 42f;
        float iw = leftW - pad * 2f;
        float bBottom = leftPanelB - pad;
        float myT = bBottom - myH;
        float l1 = M + pad;
        // T15：左侧仅保留「我的位置」按钮；标记点菜单 / 标记于小队 已整体移除。
        boolean hereReady = here != null && here.hasXyz;
        drawControl("mylocation", "我的位置", l1, myT, l1 + iw, myT + myH,
                hereReady && target == here, hereReady, hereReady ? C.LIME : 0);
    }

    private void drawControl(String key, String label, float l, float t, float r, float b, boolean active, boolean enabled, int accent) {
        int border, fill, col;
        if (!enabled) {
            border = C.al(C.LINE2, 130); fill = C.al(C.mix(themePanelColor(), C.PANEL, .16f), 232); col = C.al(C.DIM, 180);
        } else if (active) {
            border = accent != 0 ? C.lighten(accent, .15f) : C.MINT;
            fill = C.al(C.mix(themePanelColor(), accent != 0 ? accent : C.MINT, .26f), 244);
            col = C.CREAM;
        } else {
            border = accent != 0 ? C.al(accent, 225) : C.al(C.LINE2, 225);
            fill = C.al(C.mix(themePanelColor(), accent != 0 ? accent : C.PANEL, .14f), 242);
            col = accent != 0 ? C.lighten(accent, .20f) : C.CREAM;
        }
        bevel(l, t, r, b, 10f, fill, border, active ? 2.0f : 1.4f);
        if (accent != 0 && enabled) {
            float px = l + 13f, py = (t + b) * .5f;
            path.reset(); path.moveTo(px, py - 6f); path.lineTo(px + 6f, py); path.lineTo(px, py + 6f); path.lineTo(px - 6f, py); path.close();
            style(C.al(accent, 220), 0); canvas.drawPath(path, paint);
        }
        float tx = accent != 0 && enabled ? (l + r) * .5f + 9f : (l + r) * .5f;
        float fs = fitSize(label, 18f, 13.5f, true, (r - l) - 26f);
        text(label, tx, (t + b) * .5f + fs * .36f, fs, col, true, true, (r - l) - 30f);
        hitOnly(key, l, t, r, b);
    }

    private void drawRightPanel(Canvas c) {
        if (!rightVisible) return;
        // T15：右侧悬浮窗仅在有小队时显示，内容固定为小队成员列表（点击成员跳转其位置）。
        float top = rightPanelT;
        // 17.0.6 (user): the right floating window is the same size as the left one and vertically
        // centred (bounds set in layout()); every list scrolls inside that fixed window.
        floatPanel(c, rightL, top, rightR, rightPanelB, false, C.MINT);
        drawMemberPanel(c);
    }

    private void drawMemberPanel(Canvas c) {
        List<SquadState.Member> members = squadActive() ? squad.room.members : Collections.emptyList();
        text("小队成员", rightL + 16f, rightPanelT + 34f, 19f, C.CREAM, false, true, 120f);
        float tw = measure("小队成员", 19f, true);
        text("CREW", rightL + 24f + tw, rightPanelT + 33f, 11f, C.al(C.DIM, 225), false, true, 60f);
        text((squadActive() ? squad.room.members.size() : 0) + "/8", rightR - 52f, rightPanelT + 34f, 13f, C.al(C.MINT, 230), false, true, 40f);
        text("仅地点级位置 · 轻触定位", rightL + 16f, rightPanelT + 58f, 11.5f, C.al(C.DIM, 225), false, false, rightW - 80f);
        float rowH = 78f, listH = memberListR.height();
        memberMaxScroll = Math.max(0f, members.size() * rowH - listH);
        memberScroll = clamp(memberScroll, 0f, memberMaxScroll);
        canvas.save();
        canvas.clipRect(memberListR.left, memberListR.top, memberListR.right, memberListR.bottom);
        if (members.isEmpty()) {
            text("加入小队后显示成员位置", (memberListR.left + memberListR.right) * .5f, memberListR.top + listH * .3f, 14f, C.al(C.DIM, 230), true, false, memberListR.width() - 16f);
        }
        for (int i = 0; i < members.size(); i++) {
            SquadState.Member m = members.get(i);
            float y = memberListR.top + i * rowH - memberScroll;
            if (y + rowH < memberListR.top - 2f || y > memberListR.bottom + 2f) continue;
            boolean self = squadActive() && squad.selfId.equals(m.id);
            boolean sel = m.id.equals(memberId) || (self && target == here && target != null);
            if (sel) rr(memberListR.left, y + 2f, memberListR.right, y + rowH - 2f, 8f, C.al(C.MINT, 24));
            int col = m.dead || m.downed ? C.RED : (!m.online || m.stale ? C.DIM : C.SKY);
            dot(memberListR.left + 15f, y + 20f, 4.6f, col);
            ring(memberListR.left + 15f, y + 20f, 8f, C.al(col, 80), 1.1f);
            text(limitName(m.name, 14) + (self ? "（本机）" : ""), memberListR.left + 31f, y + 20f, 15.5f, C.CREAM, false, true, memberListR.width() - 48f);
            StarAtlas.Place p = self ? here : at(m, now);
            boolean selfInferred = self && playerState != null
                    && (playerState.state == StarAtlas.PLAYER_TRAVEL || playerState.state == StarAtlas.PLAYER_INTERRUPTED);
            String loc = selfInferred && playerState.labelZh != null && !playerState.labelZh.isEmpty()
                    ? limitName(playerState.labelZh, 26)
                    : (p != null ? limitName(placeName(p), 22) : (m.place() == null || m.place().isEmpty() ? "位置未知" : limitName(m.place(), 22)));
            String locEn = selfInferred && playerState.labelEn != null && !playerState.labelEn.isEmpty()
                    ? limitName(playerState.labelEn, 38)
                    : (p != null ? limitName(placeEn(p), 34) : "");
            boolean locTwo = !locEn.isEmpty();
            text(loc, memberListR.left + 31f, y + 38f, 13f, p != null ? C.al(C.CREAM, 235) : C.al(C.DIM, 225), false, false, memberListR.width() - 48f);
            if (locTwo) text(locEn, memberListR.left + 31f, y + 52f, 10.5f, C.al(C.mix(col, C.DIM, .35f), 220), false, false, memberListR.width() - 48f);
            String extra = self ? "当前位置" : memberStatus(m, now);
            String ship = self ? "" : memberShipLine(m);
            if (!ship.isEmpty()) extra += " · " + ship;
            text(extra, memberListR.left + 31f, y + (locTwo ? 67f : 56f), 11f, C.al(col, 225), false, false, memberListR.width() - 48f);
            text("›", memberListR.right - 12f, y + 36f, 18f, C.al(C.DIM, 180), true, false, 20f);
            style(C.al(C.LINE, 75), 1f);
            canvas.drawLine(memberListR.left + 10f, y + rowH - .5f, memberListR.right - 4f, y + rowH - .5f, paint);
            if (hitsEnabledForUi()) hits.add(new Hit("member:" + m.id, memberListR.left, y, memberListR.right, y + rowH));
        }
        canvas.restore();
        if (memberMaxScroll > 0f) {
            float trackH = listH - 8f, th = Math.max(28f, trackH * listH / (members.size() * rowH));
            float ty = memberListR.top + 4f + (trackH - th) * (memberScroll / memberMaxScroll);
            rr(memberListR.right - 3.5f, ty, memberListR.right - 1f, ty + th, 1.2f, C.al(C.MINT, 110));
        }
        text("队友位置来自遥测 · 轻触成员跳转其位置", rightL + 16f, rightPanelB - 15f, 11f, C.al(C.DIM, 215), false, false, rightW - 36f);
    }

    // =====================================================================================
    // read-only Game.log panel (GET /api/game-log)
    // =====================================================================================
    private static String normalizeHost(String authority) {
        if (authority == null) return "";
        String h = authority.trim().replaceFirst("(?i)^http://", "").replaceFirst("/+$", "");
        if (!h.matches("(?i)[a-z0-9][a-z0-9.-]{0,252}(:[0-9]{1,5})?")) return "";
        try {
            java.net.URI u = new java.net.URI("http://" + h);
            if (u.getHost() == null || u.getPort() == 0 || u.getPort() > 65535) return "";
            return u.getHost().toLowerCase(Locale.ROOT) + ":" + (u.getPort() < 0 ? 8787 : u.getPort());
        } catch (Exception e) { return ""; }
    }

    private static String readHttpText(InputStream in, int max) throws java.io.IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[8192];
        int total = 0, n;
        while ((n = in.read(buf)) != -1) {
            if (total + n > max) {
                int allow = max - total;
                if (allow > 0) out.write(buf, 0, allow);
                break;
            }
            out.write(buf, 0, n);
            total += n;
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }

    private static String logClean(String s, int max) {
        if (s == null) return "";
        StringBuilder b = new StringBuilder();
        boolean space = true;
        for (int i = 0; i < s.length() && b.length() < max + 1; i++) {
            char ch = s.charAt(i);
            if (ch < 0x20 || ch == 0x7f || Character.isWhitespace(ch)) {
                if (!space) { b.append(' '); space = true; }
            } else {
                b.append(ch); space = false;
            }
        }
        String out = b.toString().trim();
        if (out.length() > max) {
            int cut = max;
            if (cut > 0 && Character.isHighSurrogate(out.charAt(cut - 1))) cut--;
            out = out.substring(0, Math.max(0, cut)) + "…";
        }
        return out;
    }

    private static String fmtLogTime(String iso) {
        if (iso == null || iso.trim().isEmpty()) return "—";
        String s = iso.trim();
        Date d = null;
        String[] forms = {"yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", "yyyy-MM-dd'T'HH:mm:ss'Z'",
                "yyyy-MM-dd'T'HH:mm:ss.SSSXXX", "yyyy-MM-dd'T'HH:mm:ssXXX"};
        for (String form : forms) {
            try {
                SimpleDateFormat f = new SimpleDateFormat(form, Locale.US);
                f.setTimeZone(TimeZone.getTimeZone("UTC"));
                f.setLenient(false);
                ParsePosition pos = new ParsePosition(0);
                Date parsed = f.parse(s, pos);
                if (parsed != null && pos.getIndex() == s.length()) { d = parsed; break; }
            } catch (Throwable ignored) {}
        }
        if (d == null) return "—";
        try {
            Calendar now = Calendar.getInstance(), c = Calendar.getInstance();
            c.setTime(d);
            boolean today = now.get(Calendar.YEAR) == c.get(Calendar.YEAR)
                    && now.get(Calendar.DAY_OF_YEAR) == c.get(Calendar.DAY_OF_YEAR);
            return new SimpleDateFormat(today ? "HH:mm:ss" : "MM-dd HH:mm", Locale.getDefault()).format(d);
        } catch (Throwable ignored) { return "—"; }
    }

    // =====================================================================================
    // top bar
    // =====================================================================================
    /** Press / tap flash for a top-band slot (down while touched, then a short fade like Web headerTouchWeb). */
    private float topWash(String key) {
        if (touching && key.equals(owner)) return 1f;
        if (key.equals(topFlashKey)) {
            float p = Fx.burst(System.currentTimeMillis(), topFlashAt, 190);
            if (p < 1f) return 1f - Fx.outCubic(p);
        }
        return 0f;
    }

    private void drawTopBar(Canvas c, Snapshot f) {
        float top = M, th = TOP_H;
        float sw = 226f;
        float setL = M + sw + G, setW = 96f;
        // 17.0.6: symmetric band — [home 226][settings 96] | star bar | [wanted 96][link 226].
        float linkW = sw;
        float linkL = w - M - linkW, linkR = w - M;
        float wantedL = linkL - G - setW, wantedR = linkL - G;
        float starL = setL + setW + 6f, starR = wantedL - 6f;
        boolean live = frameLive;
        // 17.0.6-Alpha1261231_2 #3：顶栏底色 = 主题色（星图底色压暗，顶栏不跟着暗）
        rr(0f, 0f, w, top + th + 6f, 0f, themePanelColor());
        // 17.0.6: same continuous flat band as the cockpit — shared TopBar chrome (lower rail,
        // hairline dividers, press-only washes); no separate cards around the slots.
        TopBar.band(c, w, top, th, M + sw, setL + setW, starR, wantedR);

        // 17.0.6 r6 (user): the left page-name slot is DISPLAY-ONLY. No tap target, no back arrow:
        // swiping the star bar is the way to leave / switch big pages.
        text("STARBOX  ·  NAV  /  03", M + 18f, top + 25f, 10.5f, C.al(C.DIM, 225), false, true, sw - 36f);
        text("星图", M + 18f, top + 58f, 29f, C.CREAM, false, true, 80f);
        float stw = measure("星图", 29f, true);
        text("STAR MAP", M + 26f + stw, top + 55f, 12f, C.al(C.MINT, 235), false, true, 110f);
        String state, en;
        if (mode == MODE_GALAXY) { state = "星系总览"; en = "GALAXY"; }
        else { state = "系内 · " + limitName(systemName(systemId), 12); en = "SYSTEM"; }
        String stateLine = state + "  ·  " + en;
        text(stateLine, M + 18f, top + 82f, fitSize(stateLine, 11.5f, 8.5f, true, sw - 122f), C.al(C.MINT, 235), false, true, sw - 122f);
        textRight("滑动星动栏切页", M + sw - 14f, top + 82f, 9.5f, C.al(C.DIM, 200), false, 96f);

        // settings — EXE/Web sliders glyph, same geometry as the cockpit settings slot
        TopBar.wash(c, setL, top, setL + setW, top + th, topWash("settings"));
        float gcx = setL + setW * .5f;
        int gc = allLabels ? C.al(C.HOT, 240) : C.al(C.CREAM, 240);
        TopBar.sliders(c, gcx, top + 36f, 36f, gc);
        text("设置", gcx, top + 74f, 13.5f, C.al(C.DIM, 232), true, true, 76f);
        if (allLabels) dot(setL + setW - 16f, top + 16f, 3f, C.HOT);
        hitOnly("settings", setL, top, setL + setW, top + th);

        // wanted key — same 96x96 flat slot as the settings key, no longer inside the link key
        int crime = f == null ? 0 : Math.max(0, Math.min(5, f.crimeStat));
        TopBar.wantedKey(c, wantedL, top, wantedR, top + th, crime, time, 0f);
        // 17.0.6-Alpha1261231_1 #20：通缉键可点 → 打开游戏日志面板（不再误开游戏连接）
        hitOnly("crime", wantedL, top, wantedR, top + th);

        // game link — flat 226dp slot mirroring the home slot; top-right battery with percent inside
        TopBar.wash(c, linkL, top, linkR, top + th, topWash("link"));
        int lcol = live ? C.MINT : (preview ? C.SKY : C.DIM);
        float textL = linkL + 16f, textMax = Math.max(40f, linkW - 16f - 14f);
        float titleFs = fitSize("游戏连接", 23f, 12f, true, Math.max(40f, linkW - 16f - 78f));
        float titleY = top + th * .36f;
        textPlain("游戏连接", textL, titleY, titleFs, C.CREAM, false, true);
        // r6: battery sits on the same optical line as 游戏连接, immediately to its right; drawn
        // locally so the 80/60/40/20 colour thresholds, thin white outline and white inside text
        // are guaranteed on the star-map page.
        float titleW = Math.min(measure("游戏连接", titleFs, true), Math.max(20f, linkW - 16f - 78f));
        float bMid = titleY - titleFs * .33f;
        float bLeft = Math.min(linkR - 14f - 48f, textL + titleW + 10f);
        drawBattery(c, bLeft, bMid);
        text(live ? "已连接" : (preview ? "预览模式" : "等待连接"), textL, top + th * .62f, 13.5f,
                C.al(lcol, 240), false, true, textMax);
        text(live ? "轻触打开游戏星图" : "在游戏内手动打开星图", textL, top + th * .84f, 10.5f,
                C.al(C.DIM, 225), false, false, textMax);
        hitOnly("link", linkL, top, linkR, top + th);

        // star bar
        if (starR - starL > 160f) {
            // 17.0.6 用户口径 + 主代理接线：星图页星动栏完全复用 CockpitView 的完整状态绘制
            // （SB_* 全部状态 + 状态机自决的放大/亮边，与主页/小队页一致 —— active 恒传 false，
            // 点击星图页顶栏不再触发任何激活展开态；点击 / 滑动手势也与其它两页一样由
            // CockpitView.handleStarZoneTouch 处理）。
            // 随后叠加 CockpitView 的跟手光/切页脉冲（drawStarNavGlowState，三页同一份效果）。
            try {
                cb.drawStarBarState(c, starL, top, starR, top + STAR_H, false);
                cb.drawStarNavGlowState(c);
            } catch (Throwable ignored) { }
            // 自绘回退（默认/跃迁两态拷贝）已删除：CockpitView 的实现总是接管星动栏绘制。
        }
    }

    /** Star-bar rounded bounds [l, t, r, b] shared by drawing and the swipe/page gesture. */
    private float[] starBarBounds() {
        float sw = 226f, setL = M + sw + G, setW = 96f;
        float linkL = w - M - sw;
        float wantedL = linkL - G - setW;
        float l = setL + setW + 6f, r = wantedL - 6f, t = M, b = M + STAR_H;
        // 17.0.6-Alpha1261230_8 T11：激活展开态下热区随展开放大（主页 inStarBarRect 用 starRectL/R/B
        // 的实时边界，星图页用同一份 grow 值近似放大）。展开预算 = 左右各 6px（相邻键间隙）、
        // 向下 54px（主页展开到船名行顶部的量级）；CockpitView.drawStarBarState 的展开不应超出该预算。
        float grow = 0f;
        try { grow = clamp01(cb.starBarGrow()); } catch (Throwable ignored) { grow = 0f; }
        if (grow > 0f) {
            l -= 6f * grow;
            r += 6f * grow;
            b += 54f * grow;
        }
        return new float[]{l, t, r, b};
    }

    /** r6 star-map top-bar battery: thresholds green/blue/yellow/orange/red, thin white frame, white %. */
    private void drawBattery(Canvas c, float l, float mid) {
        int pct = battery == null ? -1 : battery.percent;
        float bw = 44f, bh = 23f, x = l, y = mid - bh * .5f;
        int fillCol;
        if (pct >= 80) fillCol = 0xFF4CD964;
        else if (pct >= 60) fillCol = 0xFF4FB6FF;
        else if (pct >= 40) fillCol = 0xFFFFD24A;
        else if (pct >= 20) fillCol = 0xFFFF9F43;
        else fillCol = 0xFFFF5A5F;
        // dark interior + coloured fill
        rr(x, y, x + bw, y + bh, 5f, C.al(0xFF02070D, 244));
        if (pct > 0) {
            float inner = bw - 4.4f;
            float fw = Math.max(1.8f, inner * Math.min(100, pct) / 100f);
            rr(x + 2.2f, y + 2.2f, x + 2.2f + fw, y + bh - 2.2f, 2.3f, fillCol);
        }
        // thin WHITE border + terminal nub (stays white regardless of the fill colour)
        rrS(x, y, x + bw, y + bh, 5f, C.al(0xFFFFFFFF, 238), 1.12f);
        rr(x + bw + 0.7f, y + 6.8f, x + bw + 3.7f, y + bh - 6.8f, 1.4f, C.al(0xFFFFFFFF, 238));
        // percentage INSIDE the battery, always white with a dark halo for contrast on any fill
        String s = pct < 0 ? "--" : pct + "%";
        Paint tp = battPaint;
        tp.setTypeface(Typeface.DEFAULT_BOLD);
        tp.setTextAlign(Paint.Align.CENTER);
        float fs = 12.2f;
        tp.setTextSize(fs);
        float tw = tp.measureText(s);
        if (tw > bw - 8f) { fs = Math.max(8.5f, fs * (bw - 8f) / tw); tp.setTextSize(fs); }
        float tx = x + bw * .5f, ty = mid + fs * .36f;
        tp.setStyle(Paint.Style.STROKE); tp.setStrokeWidth(2.6f); tp.setStrokeJoin(Paint.Join.ROUND);
        tp.setColor(C.al(0xFF02070D, 242));
        c.drawText(s, tx, ty, tp);
        tp.setStyle(Paint.Style.FILL); tp.setColor(0xFFFFFFFF);
        c.drawText(s, tx, ty, tp);
    }

    /**
     * r6 star-bar horizontal-swipe follow effect: directional sweep + bright leading edge +
     * inner soft glow, clipped to the star bar rounded outline and drawn above its content.
     * Rebound (under threshold) sweeps back to the start; a committed swipe sweeps to the edge.
     */
    private void drawStarSwipeEffect(Canvas c, float l, float tp, float r, float b) {
        boolean dragging = touching && "starbar".equals(owner) && starSwipeDrag;
        float start, cur, fade = 1f;
        if (dragging) {
            start = clamp(downX, l, r);
            cur = clamp(starSwipeX, l, r);
        } else if (starSwipeAnimActive) {
            long el = now - starSwipeAnimAt;
            if (el < 0L || el >= 210L) { starSwipeAnimActive = false; return; }
            float p = smooth(clamp01(el / 210f));
            start = clamp(starSwipeAnimStart, l, r);
            cur = clamp(starSwipeAnimFrom + (starSwipeAnimTo - starSwipeAnimFrom) * p, l, r);
            fade = starSwipeAnimCommit ? (1f - .45f * p) : (1f - .9f * p);
        } else {
            return;
        }
        float dx = cur - start;
        float strength = dragging ? clamp(Math.abs(dx) / 64f, .16f, 1f) : 1f;
        float a = strength * fade;
        if (a <= .01f) return;
        int accent = Theme.accentOf(Theme.has(Theme.current) ? Theme.current : "RSI");
        float cy = (tp + b) * .5f;
        c.save();
        TopBar.clipStar(c, l, tp, r, b, 1.0f);
        // 1) directional swept light from the gesture origin to the current finger x
        float x0 = Math.min(start, cur), x1 = Math.max(start, cur);
        if (x1 - x0 > 1.5f) {
            int c0 = C.al(accent, 0);
            int c1 = C.al(accent, (int) (72f * a));
            int c2 = C.al(0xFFE9FAFF, (int) (165f * a));
            int[] cols = dx >= 0 ? new int[]{c0, c1, c2} : new int[]{c2, c1, c0};
            Paint g = new Paint(Paint.ANTI_ALIAS_FLAG);
            g.setShader(new LinearGradient(x0, 0, x1, 0, cols, new float[]{0f, .58f, 1f}, Shader.TileMode.CLAMP));
            c.drawRect(x0, tp, x1, b, g);
        }
        // 2) inner soft glow following the finger x
        Paint soft = new Paint(Paint.ANTI_ALIAS_FLAG);
        soft.setShader(new RadialGradient(cur, cy, 84f,
                new int[]{C.al(0xFFFFFFFF, (int) (92f * a)), C.al(accent, (int) (48f * a)), C.al(accent, 0)},
                new float[]{0f, .45f, 1f}, Shader.TileMode.CLAMP));
        c.drawRect(l, tp, r, b, soft);
        // 3) bright leading edge band + crisp finger line
        Paint edge = new Paint(Paint.ANTI_ALIAS_FLAG);
        edge.setShader(new LinearGradient(cur - 16f, 0, cur + 16f, 0,
                new int[]{C.al(0xFFFFFFFF, 0), C.al(0xFFFFFFFF, (int) (190f * a)), C.al(0xFFFFFFFF, 0)},
                new float[]{0f, .5f, 1f}, Shader.TileMode.CLAMP));
        c.drawRect(Math.max(l, cur - 16f), tp, Math.min(r, cur + 16f), b, edge);
        line(cur, tp + 7f, cur, b - 7f, C.al(0xFFFFFFFF, (int) (238f * a)), 2.4f);
        // 4) bright top/bottom rim inside the swept span
        if (x1 - x0 > 4f) {
            float rx0 = Math.max(l + 14f, x0), rx1 = Math.min(r - 14f, x1);
            if (rx1 > rx0) {
                line(rx0, tp + 1.6f, rx1, tp + 1.6f, C.al(0xFFFFFFFF, (int) (176f * a)), 1.8f);
                line(rx0, b - 1.6f, rx1, b - 1.6f, C.al(0xFFFFFFFF, (int) (152f * a)), 1.8f);
            }
        }
        // 5) direction chevrons trailing the finger, pointing along the swipe
        if (Math.abs(dx) > 8f) {
            float s = dx > 0 ? 1f : -1f;
            for (int k = 0; k < 2; k++) {
                float qx = cur - s * (18f + k * 11f);
                if (qx < l + 20f || qx > r - 20f) continue;
                float aa = a * (1f - k * .35f);
                line(qx - s * 4.5f, cy - 6f, qx, cy, C.al(0xFFFFFFFF, (int) (214f * aa)), 2.2f);
                line(qx, cy, qx - s * 4.5f, cy + 6f, C.al(0xFFFFFFFF, (int) (214f * aa)), 2.2f);
            }
        }
        c.restore();
    }


    // =====================================================================================
    // touch input
    // =====================================================================================
    void cancelTouch() {
        touching = false; multi = false; moved = false; pinch = false; owner = ""; rowKey = ""; span = 0;
        activePointerId = -1; starSwipeDrag = false;
    }

    void touch(MotionEvent e, float scale) {
        float x = e.getX() / scale, y = e.getY() / scale;
        int action = e.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            downX = lastX = x; downY = lastY = y;
            touching = true; multi = false; moved = false; pinch = false; span = 0; swipeDx = 0; swipeDy = 0;
            activePointerId = e.getPointerId(0);
            rowKey = "";
            starSwipeDrag = false; starSwipeAnimActive = false;
            float[] sb = starBarBounds();
            if (x >= sb[0] && x <= sb[2] && y >= sb[1] && y <= sb[3]) {
                // Backup path: presses on the star bar normally go to CockpitView.handleStarZoneTouch
                // (all three pages); one that is declined there lands here. Tap = zone tap, horizontal
                // drag = page swipe delegated to CockpitView via swipePage.
                owner = "starbar";
                clearDoubleTap();
                starSwipeDownX = starSwipeX = clamp(x, sb[0], sb[2]);
                if (searchFocused) hideSearch();
            } else {
                String hit = hitAt(x, y);
                if (hit.startsWith("cand:")) { owner = "candlist"; rowKey = hit; }
                else if (hit.startsWith("member:")) { owner = "memberlist"; rowKey = hit; }
                else if (hit.isEmpty()) {
                    if (inRect(listR, x, y)) owner = routeOpen ? "routelist" : "candlist";
                    else if (inRect(memberListR, x, y) && rightVisible) owner = "memberlist";
                    else owner = "";
                } else owner = hit;
                if (searchFocused && !"search".equals(owner) && !"searchclear".equals(owner)) hideSearch();
            }
            if ("map".equals(owner)) {
                viewAnim = false;
                if (mode == MODE_GALAXY) viewAnim = false;
            }
            // scroll starts from the live offsets; nothing else to cache here
        } else if (action == MotionEvent.ACTION_POINTER_DOWN) {
            if (!touching) return;
            clearDoubleTap();   // multi-touch / pinch must never chain into a double-tap focus
            if ("starbar".equals(owner)) {
                multi = true; moved = true; starSwipeDrag = false; lastX = x; lastY = y;
                return;
            }
            // Second finger: immediately enter the pinch latch and cancel any single-finger drag / tap.
            multi = true; moved = true; span = 0;
            if ("map".equals(owner)) pinch = true;
            lastX = x; lastY = y;
        } else if (action == MotionEvent.ACTION_MOVE) {
            if (!touching) return;
            if ("starbar".equals(owner)) {
                float dx = x - downX, dy = y - downY;
                if (e.getPointerCount() == 1 && !multi && !pinch) {
                    if (!starSwipeDrag && Math.abs(dx) > TAP_SLOP && Math.abs(dx) > Math.abs(dy) * 1.05f) starSwipeDrag = true;
                    if (starSwipeDrag) {
                        moved = true;
                        float[] sb = starBarBounds();
                        starSwipeX = clamp(x, sb[0], sb[2]);
                    } else if (Math.hypot(dx, dy) > TAP_SLOP) {
                        moved = true;
                    }
                }
                lastX = x; lastY = y;
                return;
            }
            if (e.getPointerCount() >= 2 && "map".equals(owner)) {
                multi = true; moved = true; pinch = true;
                float x2 = e.getX(1) / scale, y2 = e.getY(1) / scale;
                float distance = (float) Math.hypot(x - x2, y - y2);
                float midX = (x + x2) * .5f, midY = (y + y2) * .5f;
                if (span > 10f && distance > 10f) {
                    float ratio = distance / span;
                    if (mode == MODE_SYSTEM) magnifySystem(midX, midY, ratio);
                    else if (mode == MODE_GALAXY) galaxyZoomAt(midX, midY, ratio);
                }
                span = distance;
                lastX = midX; lastY = midY;
                return;
            }
            // Pinch latch / multi-touch: never turn the remaining finger into a single-finger pan.
            // (Also freezes list scrolling when a second finger joins any gesture.)
            if (multi || pinch) { lastX = x; lastY = y; return; }
            if ("map".equals(owner)) {
                // Single-finger pan only for the pointer that started the gesture (no index jump).
                if (e.getPointerCount() != 1 || e.getPointerId(0) != activePointerId) {
                    lastX = x; lastY = y; return;
                }
                float dx = x - lastX, dy = y - lastY;
                if (Math.hypot(x - downX, y - downY) > TAP_SLOP) moved = true;
                if (mode == MODE_SYSTEM) {
                    if (moved) {
                        float wx = centerX - dx / (fitScale * zoom), wy = centerY - dy / (fitScale * zoom);
                        centerX = clampCx(wx); centerY = clampCy(wy); viewAnim = false;
                    }
                } else if (mode == MODE_GALAXY) {
                    if (moved) {
                        galaxyMetrics();
                        galaxyPan(dx, dy);
                    }
                }
            } else if ("candlist".equals(owner)) {
                if (Math.abs(y - downY) > TAP_SLOP || Math.abs(x - downX) > TAP_SLOP) moved = true;
                if (moved) candScroll = clamp(candScroll - (y - lastY), 0f, candMaxScroll);
            } else if ("memberlist".equals(owner)) {
                if (Math.abs(y - downY) > TAP_SLOP || Math.abs(x - downX) > TAP_SLOP) moved = true;
                if (moved) memberScroll = clamp(memberScroll - (y - lastY), 0f, memberMaxScroll);
            } else if ("routelist".equals(owner)) {
                if (Math.abs(y - downY) > TAP_SLOP || Math.abs(x - downX) > TAP_SLOP) moved = true;
                if (moved) routeScroll = clamp(routeScroll - (y - lastY), 0f, routeMaxScroll);
            } else if (!owner.isEmpty()) {
                if (Math.hypot(x - downX, y - downY) > TAP_SLOP) moved = true;
                if (moved) owner = "";
            }
            lastX = x; lastY = y;
        } else if (action == MotionEvent.ACTION_POINTER_UP) {
            if (!touching) return;
            // 2 → 1 finger: stay in the pinch latch, reset the anchor to the surviving finger's
            // CURRENT position and ignore it until every finger is up (no pan / tap / re-centre).
            span = 0; multi = true; moved = true; pinch = true;
            int lift = e.getActionIndex();
            int remain = lift == 0 ? 1 : 0;
            if (remain < e.getPointerCount()) {
                lastX = e.getX(remain) / scale; lastY = e.getY(remain) / scale;
                downX = lastX; downY = lastY;
            }
        } else if (action == MotionEvent.ACTION_UP) {
            if (!touching) return;
            boolean wasMulti = multi;
            String o = owner, rk = rowKey;
            float tdx = x - downX, tdy = y - downY;
            if ("starbar".equals(o)) {
                clearDoubleTap();
                boolean tapOk = !wasMulti && !moved && Math.hypot(tdx, tdy) <= TAP_SLOP;
                float[] sb = starBarBounds();
                boolean wasDrag = starSwipeDrag;
                starSwipeDrag = false;
                cancelTouch();
                if (tapOk && sb != null && sb[2] > sb[0]) {
                    // 17.0.6-Alpha1261230_8 T11：分区比例与主页 handleStarZoneTouch 完全一致 ——
                    // 左 40% = 小队页(1)，右 40% = 星图页(2，当前页保持不变)，中央 20% = 主页面(0)。
                    float xx = clamp((x - sb[0]) / (sb[2] - sb[0]), 0f, 1f);
                    int dest = xx < .40f ? 1 : (xx > .60f ? 2 : 0);
                    if (dest != 2) { try { cb.tapStarPage(dest); } catch (Throwable ignored) {} }
                } else if (wasDrag) {
                    // 17.0.6-Alpha1261231_1：跟手滑动的收尾 —— 水平位移 ≥ 提交阈值 → 切页（左滑 = 主页 / 右滑 = 小队页，
                    // 与其它两页一样循环不钳位）；不够或偏竖向 → 回弹到起点。
                    boolean swipe = !wasMulti && Math.abs(tdx) >= STAR_SWIPE_COMMIT && Math.abs(tdx) > Math.abs(tdy) * 1.15f;
                    if (swipe) { try { cb.swipePage(tdx < 0f ? 1 : -1); } catch (Throwable ignored) {} }
                    else reboundStarSwipe();
                }
                return;
            }
            boolean tap = !moved && !wasMulti && Math.hypot(tdx, tdy) <= TAP_SLOP;
            cancelTouch();
            if ("settings".equals(o) || "link".equals(o) || "crime".equals(o)) {
                topFlashKey = o; topFlashAt = System.currentTimeMillis();
            }
            if (!tap) {
                // Any drag / pinch / fling-like movement / cancelled tap invalidates a pending
                // double-tap so only two clean taps on the same place can focus it.
                clearDoubleTap();
                return;
            }
            if (!"map".equals(o)) clearDoubleTap();   // top bar, list rows, search, etc.
            if ("map".equals(o)) handleMapTap(x, y);
            else if ("candlist".equals(o) && rk.startsWith("cand:")) {
                try { activateCandidate(Integer.parseInt(rk.substring(5))); } catch (Exception ignored) {}
            } else if ("memberlist".equals(o) && rk.startsWith("member:")) selectMemberById(rk.substring(7));
            else if (!o.isEmpty() && !"routelist".equals(o)) handleAction(o);
        } else if (action == MotionEvent.ACTION_CANCEL) {
            clearDoubleTap();
            if ("starbar".equals(owner) && starSwipeDrag) reboundStarSwipe();
            cancelTouch();
        }
    }

    /** Star-bar drag that did not commit (under threshold / cancelled): the follow light sweeps back to
     *  the press point (drawStarSwipeEffect). */
    private void reboundStarSwipe() {
        float[] sb = starBarBounds();
        starSwipeAnimActive = true;
        starSwipeAnimAt = System.currentTimeMillis();
        starSwipeAnimFrom = clamp(starSwipeX, sb[0], sb[2]);
        starSwipeAnimStart = clamp(starSwipeDownX, sb[0], sb[2]);
        starSwipeAnimTo = starSwipeAnimStart;
        starSwipeAnimCommit = false;
    }

    /** CockpitView.handleStarZoneTouch took the press on the star bar (same path as the home / squad
     *  pages): fold the search box away exactly as this class did for its own starbar press. */
    void starBarTouched() { if (searchFocused) hideSearch(); }

    private static boolean inRect(RectF r, float x, float y) {
        return r != null && x >= r.left && x <= r.right && y >= r.top && y <= r.bottom;
    }

    private String hitAt(float x, float y) {
        for (int i = hits.size() - 1; i >= 0; i--) {
            Hit h = hits.get(i);
            if (h.contains(x, y)) return h.key;
        }
        // The floating panels overlay the full-width chart: touches on their background/padding
        // must not fall through and pan/select the map underneath.
        if (x >= M && x <= leftR && y >= leftPanelT && y <= leftPanelB) return "";
        if (rightVisible && x >= rightL && x <= rightR && y >= rightPanelT && y <= rightPanelB) return "";
        if (inMap(x, y)) return "map";
        return "";
    }

    private void handleAction(String key) {
        if (key == null || key.isEmpty()) return;
        // R7: any top-bar / list / zoom / 定位 / search tap invalidates a pending map double-tap.
        clearDoubleTap();
        switch (key) {
            // r6: the top-left page name is display-only — there is no home tap action any more.
            case "settings":
                // 17.0.6 rework: the top-bar gear behaves like the main cockpit gear.
                cb.openSettings();
                break;
            // 17.0.6: 游戏连接键打开游戏连接/配对面板（openLink），不再误开游戏星图。
            case "link": cb.openLink(); break;
            case "crime": cb.openGameLog(); break;   // #20：通缉键 → 游戏日志
            case "search": showSearch(); break;
            case "searchclear":
                query = ""; candidatesKey = ""; candScroll = 0f; routeOpen = false;
                if (searchInput != null && searchInput.isActive()) searchInput.setText("");
                break;
            // R8 (user): "我的位置" jumps to and focuses the current location (station node).
            case "mylocation":
                if (playerState != null && playerState.hasPos && !playerState.system.isEmpty()) {
                    if (playerState.state == StarAtlas.PLAYER_EXACT && here != null && here.hasXyz) goTarget(here);
                    else focusPlayerPosition();
                }
                else cb.message("当前位置未知 · 等待遥测定位");
                break;
            case "zoomin": case "zoomout": {
                float k = "zoomin".equals(key) ? 1.75f : 1f / 1.75f;
                if (mode == MODE_GALAXY) {
                    galaxyMetrics();
                    // Anchor the pad zoom on the galaxy transform origin (its fitted centre) so
                    // repeated +/- taps never drift the systems off-centre.
                    galaxyZoomAt(gBaseX, gBaseY, k);
                } else if (mode == MODE_SYSTEM) {
                    ensureSystemFit();
                    // Anchor on the current view centre (viewCy is y of the fitted system), not the
                    // geometric map centre: otherwise a centred planet drifts by 1.75x per tap.
                    magnifySystem(viewCx, viewCy, k);
                }
                break;
            }
            case "locate": if (target != null) locatePlace(target); break;
            default: break;
        }
    }

    /** R9: 我的位置 for travel/interrupted/inferred player — fly to the inferred point, not a star. */
    private void focusPlayerPosition() {
        StarAtlas.PlayerState ps = playerState;
        if (ps == null || !ps.hasPos || ps.system.isEmpty()) { cb.message("当前位置未知 · 等待遥测定位"); return; }
        clearDoubleTap();
        if (mode != MODE_SYSTEM || !ps.system.equals(systemId)) {
            int from = mode;
            systemId = ps.system;
            mode = MODE_SYSTEM;
            ensureSystemFit();
            resetSystemView();
            startTransition(from, MODE_SYSTEM, TRANS_MS);
        }
        ensureSystemFit();
        float[] w = worldOf((float) ps.wx, (float) ps.wy);
        float tz;
        if (ps.state == StarAtlas.PLAYER_TRAVEL || ps.state == StarAtlas.PLAYER_INTERRUPTED) tz = Math.max(zoom, 5f);
        else tz = Math.max(zoom, targetZoomFor(here != null ? here : (ps.place != null ? ps.place : null)));
        if (tz >= DETAIL_SHOW_ZOOM) armDetailAnchorFor(here != null ? here : ps.place);
        else detailAnchorId = "";
        target = null; selectedId = ""; memberId = ""; memberRescue = ""; routeOpen = false; routeInfo = null;
        animateView(w[0], w[1], tz);
        cb.message(ps.labelZh == null || ps.labelZh.isEmpty() ? "已定位当前位置" : ps.labelZh);
    }

    private void selectMemberById(String id) {
        if (!squadActive()) { cb.message("加入小队后可查看队友位置"); return; }
        SquadState.Member m = squad.room.member(id);
        if (m == null) return;
        selectMemberInternal(m, "");
    }

    // =====================================================================================
    // R7 double-tap-to-focus bookkeeping
    // =====================================================================================
    private void clearDoubleTap() {
        lastTapTime = 0L;
        lastTapX = lastTapY = 0f;
        lastTapId = ""; lastTapType = "";
        lastTapMode = -1; lastTapSystem = "";
    }

    private void rememberMapTap(float x, float y, StarAtlas.Place p) {
        if (p == null) { clearDoubleTap(); return; }
        lastTapTime = System.currentTimeMillis();
        lastTapX = x; lastTapY = y;
        lastTapId = p.id == null ? "" : p.id;
        lastTapType = p.type == null ? "" : p.type;
        lastTapMode = mode;
        lastTapSystem = systemId == null ? "" : systemId;
    }

    /**
     * True when this tap is the second clean tap on the SAME place within {@link #DOUBLE_TAP_MS}.
     * Conditions: same system + mode + place id + type; <=450 ms (slightly slower rhythm accepted);
     * and either the two taps are
     * within 28dp, or the second tap lies inside the same place's hit radius (both taps hit the
     * same id), or a camera flight moved the place between taps.
     */
    private boolean isDoubleTapOn(float x, float y, StarAtlas.Place p, float hitRr) {
        if (p == null || lastTapTime <= 0L || lastTapId.isEmpty()) return false;
        long dt = System.currentTimeMillis() - lastTapTime;
        if (dt < 0L || dt > DOUBLE_TAP_MS) return false;
        if (mode != MODE_SYSTEM || lastTapMode != mode || !lastTapSystem.equals(systemId)) return false;
        String id = p.id == null ? "" : p.id, type = p.type == null ? "" : p.type;
        if (!lastTapId.equals(id) || !lastTapType.equals(type)) return false;
        float tapDist = (float) Math.hypot(x - lastTapX, y - lastTapY);
        if (tapDist <= DOUBLE_TAP_SLOP) return true;
        float[] q = pos(p);
        float toPlace = (float) Math.hypot(x - q[0], y - q[1]);
        return toPlace <= Math.max(hitRr, DOUBLE_TAP_SLOP) + .5f || viewAnim;
    }

    private void handleMapTap(float x, float y) {
        if (atlas == null) { cb.message(problem); return; }
        if (!inMap(x, y) || mapTransitioning()) return;
        updateBodyScale();
        if (mode == MODE_GALAXY) {
            // Galaxy root single tap already enters the system (both taps of a fast double-tap do
            // the same); clear any pending in-system double-tap state.
            clearDoubleTap();
            GalaxyHit best = null; float bd = Float.MAX_VALUE;
            for (GalaxyHit h : galaxyHits) {
                float d = (float) Math.hypot(h.x - x, h.y - y);
                if (d <= h.r && d < bd) { bd = d; best = h; }
            }
            if (best != null) enterSystem(best.id);
            return;
        }
        if (mode == MODE_SYSTEM) {
            // T15：标记点/小队标记已移除 —— 地图点选只处理小队成员（可选）与地点/天体。
            if (squadActive()) {
                SquadState.Member bestM = null; float bestD = 22f;
                for (SquadState.Member m : squad.room.members) {
                    StarAtlas.Place p = squad.selfId.equals(m.id) ? here : at(m, now);
                    if (p == null || !p.hasXyz || !p.system.equals(systemId)) continue;
                    float[] q = pos(p);
                    float d = (float) Math.hypot(q[0] - x, q[1] - y);
                    if (d < bestD) { bestD = d; bestM = m; }
                }
                if (bestM != null) { selectMemberInPlace(bestM); clearDoubleTap(); return; }
            }
            StarAtlas.Place bestP = null; float bestD = Float.MAX_VALUE;
            float bestRr = 0f;
            for (StarAtlas.Place p : atlas.list) {
                if (!p.system.equals(systemId) || !p.hasXyz) continue;
                if (!showInSystem(p) && p != target) continue;
                float[] q = pos(p);
                float d = (float) Math.hypot(q[0] - x, q[1] - y);
                float baseRr = atlas.isCelestial(p) ? 28f : atlas.isMajor(p) ? 22f : 15f;
                // Big bodies at the max tier must stay tappable across their whole drawn disk.
                float rr = Math.max(baseRr, drawRadiusPx(p) + 6f);
                if (d > rr) continue;
                float score = d / rr;
                float bestScore = bestP == null ? Float.MAX_VALUE : bestD;
                // At overview many facility badges sit on their parent body; ties go to the
                // celestial body so tapping the planet itself still selects the planet, while
                // badges spread around it stay individually tappable.
                if (score < bestScore - 1e-5f
                        || (bestP != null && Math.abs(score - bestScore) <= 1e-5f
                        && atlas.isCelestial(p) && !atlas.isCelestial(bestP))) {
                    bestD = score; bestP = p;
                    bestRr = rr;
                }
            }
            if (bestP == null) {
                clearDoubleTap();
                target = null; selectedId = ""; memberId = ""; memberRescue = ""; routeOpen = false; routeInfo = null;
                return;
            }
            // R7 (user): DOUBLE-TAP the same place (within 450 ms) → focus it exactly like the
            // details-card 定位 button / locatePlace (center + zoom to its own tier; explicit
            // locate may legitimately re-arm the detail anchor). A SINGLE tap still only selects:
            // gold outline + highlighted name + details card, never zoom / camera / radius / icon
            // size (R6 fix preserved).
            if (isDoubleTapOn(x, y, bestP, bestRr)) {
                clearDoubleTap();
                selectPlace(bestP, true);
            } else {
                selectPlace(bestP, false);
                rememberMapTap(x, y, bestP);
            }
            return;
        }
    }
}
