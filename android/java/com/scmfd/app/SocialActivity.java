package com.fuyoo.starbox;

import android.app.Activity;
import android.app.AlertDialog;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.text.InputFilter;
import android.text.InputType;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.AdapterView;
import android.widget.ArrayAdapter;
import android.widget.CheckBox;
import android.widget.EditText;
import android.widget.FrameLayout;
import android.widget.HorizontalScrollView;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.Spinner;
import android.widget.Switch;
import android.widget.TextView;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Date;
import java.util.HashMap;
import java.util.Iterator;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.TreeMap;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 星盒社交页（世界 / 小队 / 好友 / 众生相 / 我的）。
 * 纯原生 View 搭的深色界面，数据全部经本地桥接 /api/social/*（见 SOCIAL_CLIENT_CONTRACT.md）。
 */
public class SocialActivity extends Activity {
    // 配色与主驾驶舱默认深色主题一致（独立常量，不被驾驶舱换肤影响）
    private static final int BG = 0xFF061020, PANEL = 0xFF0A1A33, PANEL2 = 0xFF14305A,
            LINE = 0xFF1B3A66, LINE2 = 0xFF35659F, MINT = 0xFF8FC4F5, CREAM = 0xFFDCEBFF,
            DIM = 0xFF7C9CC4, DIM2 = 0xFF3F6090, SKY = 0xFFA6DCFF, AMBER = 0xFFFFB24A,
            ORANGE = 0xFFFF8E45, RED = 0xFFFF6B6B, LIME = 0xFF9FE6A8, YELLOW = 0xFFFFE27A,
            GREEN = 0xFF57E08A, VIOLET = 0xFFAE9CFF;

    private static final int TAB_WORLD = 0, TAB_SQUAD = 1, TAB_FRIENDS = 2, TAB_ROSTER = 3, TAB_ME = 4;
    private static final String[] TAB_NAMES = {"世界", "小队", "好友", "众生相", "我的"};
    private static final int POLL_MS = 1500;
    private static final int AVATAR_COUNT = 16;

    // ---- 线程/网络
    private final Handler ui = new Handler(Looper.getMainLooper());
    private final ExecutorService exec = Executors.newFixedThreadPool(4);
    private final BridgeAssistantClient client = new BridgeAssistantClient();
    private boolean resumed = false;
    private volatile boolean destroyed = false;

    // ---- 快照/状态
    private JSONObject snap, fullStatus;
    private JSONObject profile, config, terms, privacy, ban, update, unread, friendRequests, localStore, squad;
    private JSONArray squadsList;
    private JSONObject rosterData;
    private boolean registered = false, needsConsent = false, firstSnapDone = false;
    private long snapRev = Long.MIN_VALUE;
    private boolean pollInFlight = false, snapshotMissing = false, statusFetching = false;
    private String lastSnapError = "", lastError = "", stateStr = "";
    private boolean testMode = false;
    private long lastSnapAt = 0, lastFrameAt = 0, lastLocAt = 0;
    private boolean wsConnected = false;
    private int reconnectCount = 0, onlineCount = 0, inGameCount = 0, friendsCount = 0, friendGateMin = 6;
    private boolean canUseFriendsVisibility = false;
    private String uid = "", nick = "";
    private int unreadWorld = 0, unreadSquad = 0, dmTotalUnread = 0, unreadTotal = 0;
    private boolean banActive = false, maintenance = false, voicePrompt = false, autoLoc = true;
    private boolean lastReadOnly = false;
    private String reqSig = "";
    private int tab = TAB_WORLD;
    private boolean mainReady = false;

    // ---- 聊天状态
    private final ChatState chatWorld = new ChatState();
    private final ChatState chatSquad = new ChatState();
    private final HashMap<Long, ChatState> dmStates = new HashMap<Long, ChatState>();
    private long dmPeer = 0;
    private String dmNick = "";
    private boolean dmOpen = false;

    private static final class ChatState {
        final TreeMap<Long, JSONObject> msgs = new TreeMap<Long, JSONObject>();
        long lastReadSent = 0, lastFetchAt = 0, lastFullAt = 0, lastSeenRev = Long.MIN_VALUE;
        boolean fetching = false, sending = false, readInFlight = false, forceScroll = false, dirty = false;
        String renderedSig = null;
        int lastRenderedCount = 0;
    }

    // ---- 视图
    private FrameLayout root, contentBox;
    private LinearLayout mainLayout, bannerBox, tabsRow;
    private final TextView[] tabBtns = new TextView[5];
    private final View[] panels = new View[5];
    private TextView headerInfo, connView;
    private TextView netBanner, updateBanner, banBanner, maintBanner;

    // 世界
    private boolean worldBuilt = false;
    private ScrollView worldScroll;
    private LinearLayout worldMsgBox;
    private EditText worldInput;
    private TextView worldSendBtn, worldHint;

    // 小队
    private boolean squadBuilt = false;
    private ScrollView squadInfoScroll, squadScroll;
    private LinearLayout squadInfoBox, squadMsgBox;
    private EditText squadInput;
    private TextView squadSendBtn, squadHint;
    private String squadSig = "";
    private boolean squadsFetching = false;
    private long lastSquadsAt = 0;

    // 好友
    private boolean friendsBuilt = false;
    private ScrollView friendsScroll;
    private LinearLayout friendsBox, friendsSearchBox;
    private TextView friendsHead;
    private EditText friendsSearchInput;
    private JSONObject friendsData;
    private boolean friendsFetching = false;
    private long lastFriendsAt = 0;
    private String friendsError = "", friendsRenderSig = "";

    // 私聊覆盖层
    private LinearLayout dmOverlay;
    private ScrollView dmScroll;
    private LinearLayout dmMsgBox;
    private EditText dmInput;
    private TextView dmSendBtn, dmHint;

    // 众生相
    private boolean rosterBuilt = false, rosterLoaded = false;
    private ScrollView rosterScroll;
    private LinearLayout rosterBox;
    private EditText rosterSearchInput;
    private TextView rosterPagerInfo, rosterPrev, rosterNext;
    private int rosterPage = 1, rosterPages = 1, rosterTotal = 0;
    private String rosterQ = "";

    // 我的
    private boolean meBuilt = false, syncingMe = false;
    private ScrollView meScroll;
    private EditText meNick, meServer, meSysId, mePlanetId;
    private TextView meUidView, meVisHint, meProfileHint, meSetHint, meLocHint, meDebugText;
    private final TextView[] meAvatarBtns = new TextView[AVATAR_COUNT];
    private String meAvatar = "0", meVisibility = "all";
    private Spinner meFactionSpin;
    private final List<String> meFactions = new ArrayList<String>();
    private int meFactionSel = 0;
    private TextView meVisAll, meVisFriends;
    private Switch meShareFriends, meShareSquad, meVoicePrompt, meAutoLoc;
    private CheckBox meInGame;
    private String meProfileSig = "";
    private String meDebugRemote = "";

    // 全屏门（加载/错误/注册/条款）
    private View gateView;
    private String gateKind = "", consentKey = "";
    // 注册表单
    private EditText regNick;
    private Spinner regFactionSpin;
    private final List<String> regFactions = new ArrayList<String>();
    private final TextView[] regAvatarBtns = new TextView[AVATAR_COUNT];
    private String regAvatar = "0";
    private String regFaction = "";
    private String regFactionSig = "";
    private boolean regSubmitting = false;
    private TextView regHint, regSubmitBtn;
    private LinearLayout registerGate;

    // ---- 生命周期
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        try {
            getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
                    | WindowManager.LayoutParams.SOFT_INPUT_STATE_UNSPECIFIED);
            getWindow().getDecorView().setSystemUiVisibility(
                    View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                            | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                            | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
            if (android.os.Build.VERSION.SDK_INT >= 28) {
                WindowManager.LayoutParams lp = getWindow().getAttributes();
                lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
                getWindow().setAttributes(lp);
            }
        } catch (Throwable ignored) {}
        String host = getIntent() == null ? "" : getIntent().getStringExtra("host");
        String token = getIntent() == null ? "" : getIntent().getStringExtra("token");
        testMode = getIntent() != null && getIntent().getBooleanExtra("testMode", false);
        client.setEndpoint(host, token);
        root = new FrameLayout(this);
        root.setBackgroundColor(BG);
        mainLayout = new LinearLayout(this);
        mainLayout.setOrientation(LinearLayout.VERTICAL);
        buildTopBar();
        bannerBox = new LinearLayout(this);
        bannerBox.setOrientation(LinearLayout.VERTICAL);
        bannerBox.setPadding(dp(8), dp(4), dp(8), 0);
        mainLayout.addView(bannerBox, new LinearLayout.LayoutParams(MATCH, WRAP));
        netBanner = mkBanner(RED);
        updateBanner = mkBanner(MINT);
        banBanner = mkBanner(RED);
        maintBanner = mkBanner(AMBER);
        bannerBox.addView(netBanner, new LinearLayout.LayoutParams(MATCH, WRAP));
        bannerBox.addView(updateBanner, new LinearLayout.LayoutParams(MATCH, WRAP));
        bannerBox.addView(banBanner, new LinearLayout.LayoutParams(MATCH, WRAP));
        bannerBox.addView(maintBanner, new LinearLayout.LayoutParams(MATCH, WRAP));
        buildTabs();
        contentBox = new FrameLayout(this);
        contentBox.setLayoutParams(new LinearLayout.LayoutParams(MATCH, 0, 1f));
        mainLayout.addView(contentBox, new LinearLayout.LayoutParams(MATCH, 0, 1f));
        root.addView(mainLayout, new FrameLayout.LayoutParams(MATCH, MATCH));
        setContentView(root);
        updateBanners();
        updateHeader();
        updateTabs();
        if (host == null || host.trim().isEmpty() || token == null || token.trim().isEmpty()) {
            showErrorGate("缺少桥接地址或令牌，请返回主界面重新连接星桥");
        } else {
            showLoadingGate("正在连接社交服务…");
            pollOnce();
        }
    }

    @Override protected void onResume() {
        super.onResume();
        resumed = true;
        ui.removeCallbacks(pollTick);
        ui.post(pollTick);
    }

    @Override protected void onPause() {
        resumed = false;
        ui.removeCallbacks(pollTick);
        super.onPause();
    }

    @Override protected void onDestroy() {
        destroyed = true;
        resumed = false;
        ui.removeCallbacksAndMessages(null);
        try { exec.shutdownNow(); } catch (Throwable ignored) {}
        super.onDestroy();
    }

    @Override public void onBackPressed() {
        if (dmOpen) { closeDm(); return; }
        finish();
    }

    @Override public void finish() {
        // 回传未读总数给主界面更新「社交」角标
        try {
            Intent it = new Intent();
            it.putExtra("unread", unreadTotal);
            setResult(RESULT_OK, it);
        } catch (Throwable ignored) {}
        super.finish();
    }

    // ---- 基础 UI 工具
    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private GradientDrawable round(int fill, int stroke, float radiusDp, float strokeDp) {
        GradientDrawable g = new GradientDrawable();
        g.setColor(fill);
        g.setCornerRadius(dp(radiusDp));
        if (strokeDp > 0f) g.setStroke(Math.max(1, dp(strokeDp)), stroke);
        return g;
    }

    private TextView tv(String s, float sp, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(s == null ? "" : s);
        t.setTextSize(sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(Typeface.DEFAULT_BOLD);
        return t;
    }

    private TextView mkBtn(String text) {
        TextView t = tv(text, 13f, CREAM, true);
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(12), dp(7), dp(12), dp(7));
        t.setBackground(round(PANEL2, LINE2, 8f, 1f));
        t.setClickable(true);
        t.setFocusable(true);
        return t;
    }

    private TextView mkPrimaryBtn(String text) {
        TextView t = tv(text, 13f, BG, true);
        t.setGravity(Gravity.CENTER);
        t.setPadding(dp(14), dp(7), dp(14), dp(7));
        t.setBackground(round(MINT, MINT, 8f, 1f));
        t.setClickable(true);
        t.setFocusable(true);
        return t;
    }

    private EditText mkInput(String hint) {
        EditText e = new EditText(this);
        e.setHint(hint);
        e.setTextColor(CREAM);
        e.setHintTextColor(DIM);
        e.setTextSize(14f);
        e.setSingleLine(true);
        e.setPadding(dp(9), dp(7), dp(9), dp(7));
        e.setBackground(round(PANEL2, LINE2, 6f, 1f));
        return e;
    }

    private TextView mkBanner(int color) {
        TextView t = tv("", 13f, CREAM, false);
        t.setPadding(dp(10), dp(5), dp(10), dp(5));
        t.setBackground(round(0xCC000000 | (color & 0x00FFFFFF), color, 6f, 1f));
        t.setVisibility(View.GONE);
        return t;
    }

    private LinearLayout.LayoutParams lp(int w, int h, float weight) {
        return new LinearLayout.LayoutParams(w, h, weight);
    }

    private LinearLayout.LayoutParams mlp(int w, int h, float weight, int l, int t, int r, int b) {
        LinearLayout.LayoutParams p = new LinearLayout.LayoutParams(w, h, weight);
        p.setMargins(dp(l), dp(t), dp(r), dp(b));
        return p;
    }

    private void toast(String s) {
        if (s == null || s.isEmpty() || destroyed) return;
        try { Toast.makeText(this, s, Toast.LENGTH_SHORT).show(); } catch (Throwable ignored) {}
    }

    private static String errText(JSONObject r) {
        if (r == null) return "请求失败";
        String m = r.optString("message", "");
        if (!m.isEmpty()) return SafeText.noIp(m);
        String e = r.optString("error", "");
        return SafeText.noIp(e.isEmpty() ? "请求失败" : e);
    }

    private static long parseLong(String s, long def) {
        try { return Long.parseLong(s == null ? "" : s.trim()); } catch (Throwable t) { return def; }
    }

    private static String hhmm(long ts) {
        if (ts <= 0) return "--:--";
        try { return new SimpleDateFormat("HH:mm", Locale.US).format(new Date(ts)); } catch (Throwable t) { return "--:--"; }
    }

    private static String fmtTime(long ts) {
        if (ts <= 0) return "-";
        try { return new SimpleDateFormat("MM-dd HH:mm:ss", Locale.US).format(new Date(ts)); } catch (Throwable t) { return "-"; }
    }

    private static String fmtDay(long ts) {
        if (ts <= 0) return "永久";
        try { return new SimpleDateFormat("yyyy-MM-dd HH:mm", Locale.US).format(new Date(ts)); } catch (Throwable t) { return "-"; }
    }

    private void copyText(String label, String text) {
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText(label, text == null ? "" : text));
            toast("已复制" + label);
        } catch (Throwable t) { toast("复制失败"); }
    }

    private interface Cb { void on(JSONObject r); }

    private void bg(final Callable<JSONObject> call, final Cb cb) {
        if (destroyed) return;
        try {
            exec.execute(new Runnable() {
                @Override public void run() {
                    JSONObject r;
                    try { r = call.call(); } catch (Throwable t) { r = null; }
                    if (r == null) {
                        r = new JSONObject();
                        try { r.put("ok", false); r.put("error", "failed"); r.put("message", "请求失败"); } catch (Throwable ignored) {}
                    }
                    final JSONObject fr = r;
                    ui.post(new Runnable() {
                        @Override public void run() { if (!destroyed && cb != null) cb.on(fr); }
                    });
                }
            });
        } catch (Throwable ignored) {}
    }

    // ---- 顶栏 / 标签 / 横幅
    private void buildTopBar() {
        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setBackgroundColor(PANEL);
        top.setPadding(dp(10), dp(6), dp(10), dp(6));
        TextView title = tv("社交", 18f, MINT, true);
        top.addView(title);
        headerInfo = tv("", 13f, CREAM, false);
        headerInfo.setSingleLine(true);
        headerInfo.setPadding(dp(12), 0, dp(8), 0);
        top.addView(headerInfo, new LinearLayout.LayoutParams(0, WRAP, 1f));
        connView = tv("", 13f, MINT, true);
        connView.setPadding(0, 0, dp(10), 0);
        top.addView(connView);
        TextView refresh = mkBtn("刷新");
        refresh.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { onRefreshClicked(); }
        });
        top.addView(refresh);
        TextView close = mkBtn("关闭");
        close.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { finish(); }
        });
        top.addView(close, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
        mainLayout.addView(top, new LinearLayout.LayoutParams(MATCH, WRAP));
    }

    private void buildTabs() {
        tabsRow = new LinearLayout(this);
        tabsRow.setOrientation(LinearLayout.HORIZONTAL);
        tabsRow.setBackgroundColor(PANEL);
        tabsRow.setPadding(dp(6), 0, dp(6), dp(5));
        tabsRow.setLayoutParams(new LinearLayout.LayoutParams(MATCH, WRAP));
        for (int i = 0; i < 5; i++) {
            final int idx = i;
            TextView b = tv(TAB_NAMES[i], 14f, CREAM, true);
            b.setGravity(Gravity.CENTER);
            b.setPadding(dp(6), dp(6), dp(6), dp(6));
            b.setClickable(true);
            b.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { switchTab(idx); }
            });
            tabBtns[i] = b;
            tabsRow.addView(b, mlp(0, WRAP, 1f, 3, 0, 3, 0));
        }
        mainLayout.addView(tabsRow, new LinearLayout.LayoutParams(MATCH, WRAP));
    }

    private void updateHeader() {
        if (headerInfo == null) return;
        StringBuilder sb = new StringBuilder();
        if (!nick.isEmpty()) sb.append(nick);
        if (!uid.isEmpty()) sb.append(sb.length() > 0 ? " · " : "").append("UID ").append(uid);
        if (sb.length() == 0) sb.append("未登录社交");
        sb.append(" · 在线 ").append(onlineCount).append(" · 联机 ").append(inGameCount);
        headerInfo.setText(sb.toString());
        String cs = connStateText();
        connView.setText(cs);
        int col = MINT;
        if (cs.contains("离线") || cs.contains("失败")) col = RED;
        else if (cs.contains("连接中") || cs.contains("维护") || cs.contains("未注册")) col = AMBER;
        connView.setTextColor(col);
    }

    private String connStateText() {
        if (lastSnapError != null && !lastSnapError.isEmpty()) return "离线 重连中";
        String s = stateStr == null ? "" : stateStr;
        if ("online".equals(s)) return wsConnected ? "在线" : "连接中…";
        if ("connecting".equals(s)) return "连接中…";
        if ("offline".equals(s)) return "离线 重连中";
        if ("auth_error".equals(s)) return "认证失败";
        if ("maintenance".equals(s)) return "维护中";
        if ("unregistered".equals(s)) return "未注册";
        if (wsConnected) return "在线";
        return firstSnapDone ? "连接中…" : "连接中…";
    }

    private void updateBanners() {
        if (netBanner == null) return;
        if (lastSnapError != null && !lastSnapError.isEmpty()) {
            netBanner.setText("与桥接的连接中断，正在重连…（" + lastSnapError + "）");
            netBanner.setVisibility(View.VISIBLE);
        } else netBanner.setVisibility(View.GONE);
        String up = updateNoticeText(update);
        if (!up.isEmpty()) { updateBanner.setText(up); updateBanner.setVisibility(View.VISIBLE); }
        else updateBanner.setVisibility(View.GONE);
        if (banActive && ban != null) {
            long until = ban.optLong("until", 0);
            String reason = ban.optString("reason", "");
            banBanner.setText("只读模式：封禁至 " + fmtDay(until) + (reason.isEmpty() ? "" : " · 原因：" + reason));
            banBanner.setVisibility(View.VISIBLE);
        } else if (banActive) {
            banBanner.setText("只读模式：当前账号被封禁");
            banBanner.setVisibility(View.VISIBLE);
        } else banBanner.setVisibility(View.GONE);
        if (maintenance) {
            maintBanner.setText("服务器维护中：当前仅可浏览，发送与操作暂不可用");
            maintBanner.setVisibility(View.VISIBLE);
        } else maintBanner.setVisibility(View.GONE);
    }

    private static String updateNoticeText(JSONObject u) {
        if (u == null) return "";
        StringBuilder sb = new StringBuilder();
        String notice = u.optString("notice", "");
        if (!notice.isEmpty()) sb.append("更新提示：").append(notice);
        appendUpdatePart(sb, "安卓更新", u.opt("android"));
        appendUpdatePart(sb, "桥接更新", u.opt("bridge"));
        return sb.toString();
    }

    private static void appendUpdatePart(StringBuilder sb, String label, Object part) {
        if (part == null || part == JSONObject.NULL) return;
        String text = "";
        if (part instanceof JSONObject) {
            JSONObject o = (JSONObject) part;
            boolean enabled = o.optBoolean("enabled", true);
            String ver = o.optString("version", "");
            String detail = o.optString("detail", o.optString("message", ""));
            if (!enabled) return;
            if (!ver.isEmpty()) text = ver + (detail.isEmpty() ? "" : " · " + detail);
            else text = detail;
            if (text.isEmpty() && o.optBoolean("available", false)) text = "有可用版本";
        } else if (part instanceof Boolean) {
            if (!((Boolean) part).booleanValue()) return;
            text = "有可用版本";
        } else {
            text = String.valueOf(part).trim();
        }
        if (text.isEmpty()) return;
        if (sb.length() > 0) sb.append("    ");
        sb.append(label).append("：").append(text);
    }

    private void updateTabs() {
        if (tabBtns[0] == null) return;
        int[] badges = new int[5];
        badges[TAB_WORLD] = unreadWorld;
        badges[TAB_SQUAD] = unreadSquad;
        badges[TAB_FRIENDS] = dmTotalUnread + incomingCount();
        for (int i = 0; i < 5; i++) {
            TextView b = tabBtns[i];
            if (b == null) continue;
            String label = TAB_NAMES[i] + (badges[i] > 0 ? " (" + (badges[i] > 99 ? "99+" : String.valueOf(badges[i])) + ")" : "");
            b.setText(label);
            boolean on = i == tab;
            b.setTextColor(on ? BG : CREAM);
            b.setBackground(round(on ? MINT : PANEL2, on ? MINT : LINE, 8f, 1f));
        }
    }

    private int reqCount(JSONObject req) {
        if (req == null) return 0;
        JSONArray a = req.optJSONArray("incoming"), b = req.optJSONArray("outgoing");
        return (a == null ? 0 : a.length()) + (b == null ? 0 : b.length());
    }

    // 好友接口与快照都带申请列表：用条数多的那份（快照通常更新）
    private JSONObject chooseRequests() {
        JSONObject a = friendsData != null ? friendsData.optJSONObject("requests") : null;
        JSONObject b = friendRequests;
        if (a == null) return b;
        if (b == null) return a;
        return reqCount(b) > reqCount(a) ? b : a;
    }

    private int incomingCount() {
        JSONObject req = chooseRequests();
        JSONArray a = req == null ? null : req.optJSONArray("incoming");
        return a == null ? 0 : a.length();
    }

    // ---- 只读判断（封禁/维护/未同意协议）
    private boolean readOnly() { return !registered || needsConsentNow() || banActive || maintenance; }

    private String readOnlyReason() {
        if (banActive) return "只读模式：当前账号封禁中";
        if (maintenance) return "服务器维护中，暂时不能操作";
        if (needsConsentNow()) return "请先同意用户协议与隐私政策";
        if (!registered) return "请先创建或进入社交";
        return "当前只读";
    }

    private boolean canWrite() {
        if (readOnly()) { toast(readOnlyReason()); return false; }
        return true;
    }

    private void setWrite(View v) {
        if (v == null) return;
        boolean ro = readOnly();
        v.setEnabled(!ro);
        v.setAlpha(ro ? 0.45f : 1f);
    }

    private void updateChatEnabled() {
        boolean ro = readOnly();
        boolean hasSquad = squad != null;
        if (worldInput != null) {
            worldInput.setEnabled(!ro);
            worldSendBtn.setEnabled(!ro);
            worldSendBtn.setAlpha(ro ? 0.45f : 1f);
        }
        if (squadInput != null) {
            squadInput.setEnabled(hasSquad && !ro);
            squadSendBtn.setEnabled(hasSquad && !ro);
            squadSendBtn.setAlpha((hasSquad && !ro) ? 1f : 0.45f);
        }
        if (dmInput != null) {
            dmInput.setEnabled(!ro);
            dmSendBtn.setEnabled(!ro);
            dmSendBtn.setAlpha(ro ? 0.45f : 1f);
        }
    }

    private void applyReadOnly() {
        updateChatEnabled();
        if (meBuilt) applyMeReadOnly();
    }

    private void applyMeReadOnly() {
        boolean ro = readOnly();
        View[] ws = {meNick, meFactionSpin, meShareFriends, meShareSquad, meVoicePrompt, meAutoLoc, meInGame,
                meServer, meSysId, mePlanetId};
        for (View v : ws) {
            if (v == null) continue;
            v.setEnabled(!ro);
            v.setAlpha(ro ? 0.5f : 1f);
        }
        if (meSaveBtn != null) setWrite(meSaveBtn);
        if (meLocSubmit != null) setWrite(meLocSubmit);
        if (meLocClear != null) setWrite(meLocClear);
    }

    private TextView meSaveBtn, meLocSubmit, meLocClear;

    // ---- 标签切换
    private void switchTab(int t) {
        if (t < 0 || t > 4) return;
        tab = t;
        updateTabs();
        attachTab();
    }

    private void attachTab() {
        if (contentBox == null) return;
        contentBox.removeAllViews();
        if (tab == TAB_WORLD) ensureWorldPanel();
        else if (tab == TAB_SQUAD) ensureSquadPanel();
        else if (tab == TAB_FRIENDS) ensureFriendsPanel();
        else if (tab == TAB_ROSTER) ensureRosterPanel();
        else ensureMePanel();
        if (panels[tab] != null) {
            if (panels[tab].getParent() != null) ((ViewGroup) panels[tab].getParent()).removeView(panels[tab]);
            contentBox.addView(panels[tab], new FrameLayout.LayoutParams(MATCH, MATCH));
        }
        mainReady = true;
        onTabShown();
    }

    private void onTabShown() {
        if (gateView != null) return;
        if (tab == TAB_WORLD) {
            chatWorld.dirty = true;
            renderChatList(chatWorld, worldMsgBox, worldScroll, "还没有世界消息，来说两句吧", "world", 0, false);
            tickChat("world", 0, chatWorld);
            checkRead("world", 0, chatWorld);
        } else if (tab == TAB_SQUAD) {
            renderSquadInfo(true);
            loadSquads(false);
            if (squad != null) {
                chatSquad.dirty = true;
                renderChatList(chatSquad, squadMsgBox, squadScroll, "小队里还没有消息", "squad", 0, false);
                tickChat("squad", 0, chatSquad);
                checkRead("squad", 0, chatSquad);
            }
        } else if (tab == TAB_FRIENDS) {
            renderFriends();
            fetchFriends(true);
        } else if (tab == TAB_ROSTER) {
            if (!rosterLoaded) loadRoster(rosterPage);
            else renderRoster();
        } else if (tab == TAB_ME) {
            syncMeFromSnap(false);
            syncMeSettings();
            updateDebugText();
            loadDebug();
        }
    }

    private void onRefreshClicked() {
        pollOnce();
        if (gateView != null) { toast("正在刷新…"); return; }
        if (tab == TAB_WORLD) { chatWorld.dirty = true; refreshChat("world", 0, chatWorld, true); }
        else if (tab == TAB_SQUAD) { loadSquads(true); renderSquadInfo(true); if (squad != null) refreshChat("squad", 0, chatSquad, true); }
        else if (tab == TAB_FRIENDS) fetchFriends(true);
        else if (tab == TAB_ROSTER) loadRoster(rosterPage);
        else if (tab == TAB_ME) { syncMeFromSnap(true); syncMeSettings(); loadDebug(); }
        toast("已刷新");
    }

    // ---- 轮询与快照
    private final Runnable pollTick = new Runnable() {
        @Override public void run() {
            if (!resumed || destroyed) return;
            pollOnce();
            ui.postDelayed(this, POLL_MS);
        }
    };

    private void pollOnce() {
        if (pollInFlight || destroyed) return;
        pollInFlight = true;
        try {
            exec.execute(new Runnable() {
                @Override public void run() {
                    JSONObject r = snapshotMissing ? null : client.socialSnapshot();
                    if (r == null || (!r.optBoolean("ok", false) && "http_404".equals(r.optString("error", "")))) {
                        snapshotMissing = true;
                        r = client.socialStatus();
                    }
                    if (r != null && r.optBoolean("ok", false) && !snapshotMissing) {
                        boolean thin = !r.has("terms") || !r.has("profile") || !r.has("config") || !r.has("privacy");
                        if (thin) {
                            JSONObject st = client.socialStatus();
                            if (st != null && st.optBoolean("ok", false)) {
                                fullStatus = st;
                                r = overlay(r, st);
                            } else if (fullStatus != null) {
                                r = overlay(r, fullStatus);
                            }
                        }
                    }
                    final JSONObject fr = r;
                    ui.post(new Runnable() {
                        @Override public void run() {
                            pollInFlight = false;
                            if (!destroyed) onSnapshot(fr);
                        }
                    });
                }
            });
        } catch (Throwable t) {
            pollInFlight = false;
        }
    }

    private static JSONObject overlay(JSONObject top, JSONObject base) {
        if (base == null) return top;
        if (top == null) return base;
        try {
            JSONObject out = new JSONObject(base.toString());
            Iterator<String> it = top.keys();
            while (it.hasNext()) {
                String k = it.next();
                Object v = top.opt(k);
                // 精简快照里的 null 字段不能覆盖完整 status 的条款/资料/配置
                if (v == null || v == JSONObject.NULL) {
                    if ("profile".equals(k) || "config".equals(k) || "terms".equals(k) || "privacy".equals(k)
                            || "update".equals(k) || "localStore".equals(k) || "consent".equals(k)
                            || "friendRequests".equals(k) || "unread".equals(k)) continue;
                }
                out.put(k, v);
            }
            out.put("ok", true);
            return out;
        } catch (Throwable t) { return top; }
    }

    private void onSnapshot(JSONObject r) {
        if (r == null) r = new JSONObject();
        if (!r.optBoolean("ok", false)) {
            lastSnapError = errText(r);
            updateHeader();
            updateBanners();
            if (!firstSnapDone) showErrorGate("连接社交服务失败：" + lastSnapError);
            else if (gateView != null && !"consent".equals(gateKind)) {
                // 首次加载失败页上重试仍失败 → 更新文字
                if ("error".equals(gateKind)) showErrorGate("连接社交服务失败：" + lastSnapError);
            }
            return;
        }
        lastSnapError = "";
        lastSnapAt = System.currentTimeMillis();
        applySnapshot(r);
        firstSnapDone = true;
        refreshGatesAndMain();
    }

    private void refreshGatesAndMain() {
        if (!registered) {
            showRegisterGate();
            return;
        }
        if (needsConsentNow()) {
            showConsentGate();
            return;
        }
        hideGate();
        updateHeader();
        updateBanners();
        updateTabs();
        applyReadOnly();
        boolean roNow = readOnly();
        if (roNow != lastReadOnly) {
            // 封禁/维护/协议状态切换：动态列表里的写按钮要跟着置灰
            lastReadOnly = roNow;
            if (tab == TAB_FRIENDS && friendsBuilt) { friendsRenderSig = ""; renderFriends(); }
            if (tab == TAB_SQUAD && squadBuilt) renderSquadInfo(true);
            if (tab == TAB_ROSTER && rosterBuilt && rosterData != null) renderRoster();
            if (meBuilt) applyMeReadOnly();
        }
        if (!mainReady || contentBox.getChildCount() == 0) attachTab();
        mergeTail();
        syncMeFromSnap(false);
        syncMeSettings();
        renderSquadInfo(false);
        if (tab == TAB_FRIENDS) {
            String sig = friendsSig();
            if (!sig.equals(friendsRenderSig)) renderFriends();
        }
        onTickForTab();
    }

    private void applySnapshot(JSONObject r) {
        if (r == null) return;
        snap = r;
        if (r.has("rev")) snapRev = r.optLong("rev", snapRev);
        JSONObject pr = r.optJSONObject("profile");
        if (r.has("registered")) registered = r.optBoolean("registered", false);
        else if ("unregistered".equals(r.optString("state", ""))) registered = false;
        else if (pr != null || r.optLong("uid", 0) > 0) registered = true;
        if (pr != null) {
            profile = pr;
            String pn = pr.optString("nick", "");
            if (!pn.isEmpty()) nick = pn;
            long pu = pr.optLong("uid", 0);
            if (pu > 0) uid = String.valueOf(pu);
        }
        long ru = r.optLong("uid", 0);
        if (ru > 0) uid = String.valueOf(ru);
        JSONObject cfg = r.optJSONObject("config");
        if (cfg != null) {
            config = cfg;
            friendGateMin = cfg.optInt("friendGateMin", friendGateMin);
        }
        JSONObject t = r.optJSONObject("terms");
        if (t != null) terms = t;
        JSONObject pv = r.optJSONObject("privacy");
        if (pv != null) privacy = pv;
        if (r.has("needsConsent")) needsConsent = r.optBoolean("needsConsent", needsConsent);
        JSONObject b = r.optJSONObject("ban");
        if (b == null && pr != null) b = pr.optJSONObject("ban");
        if (b != null) ban = b;
        banActive = ban != null && ban.optBoolean("active", false);
        if (r.has("maintenance")) maintenance = r.optBoolean("maintenance", maintenance);
        JSONObject u = r.optJSONObject("update");
        if (u != null) update = u;
        JSONObject uu = r.optJSONObject("unread");
        if (uu != null) unread = uu;
        unreadWorld = unread == null ? 0 : Math.max(0, unread.optInt("world", 0));
        unreadSquad = unread == null ? 0 : Math.max(0, unread.optInt("squad", 0));
        dmTotalUnread = 0;
        JSONObject dmU = unread == null ? null : unread.optJSONObject("dm");
        if (dmU != null) {
            Iterator<String> it = dmU.keys();
            while (it.hasNext()) dmTotalUnread += Math.max(0, dmU.optInt(it.next(), 0));
        }
        unreadTotal = unreadWorld + unreadSquad + dmTotalUnread;
        JSONObject fr = r.optJSONObject("friendRequests");
        if (fr != null) {
            friendRequests = fr;
            String s = fr.toString();
            if (!s.equals(reqSig)) { reqSig = s; friendsRenderSig = ""; }
        }
        if (r.has("friendsCount")) friendsCount = r.optInt("friendsCount", friendsCount);
        if (r.has("onlineCount")) onlineCount = r.optInt("onlineCount", onlineCount);
        if (r.has("inGameCount")) inGameCount = r.optInt("inGameCount", inGameCount);
        if (r.has("squad")) {
            JSONObject ns = r.optJSONObject("squad");
            long oldId = squad == null ? 0 : squad.optLong("id", 0);
            long newId = ns == null ? 0 : ns.optLong("id", 0);
            if (oldId != newId) {
                // 换了小队：旧队聊天记录作废
                chatSquad.msgs.clear();
                chatSquad.lastReadSent = 0;
                chatSquad.lastFetchAt = 0;
                chatSquad.lastFullAt = 0;
                chatSquad.lastSeenRev = Long.MIN_VALUE;
                chatSquad.renderedSig = null;
                squadSig = "";
            }
            squad = ns;
        }
        stateStr = r.optString("state", stateStr);
        if (r.has("wsConnected")) wsConnected = r.optBoolean("wsConnected", wsConnected);
        if (r.has("reconnectCount")) reconnectCount = r.optInt("reconnectCount", reconnectCount);
        if (r.has("lastError")) lastError = r.optString("lastError", lastError);
        if (r.has("lastFrameAt")) lastFrameAt = r.optLong("lastFrameAt", lastFrameAt);
        if (r.has("lastLocAt")) lastLocAt = r.optLong("lastLocAt", lastLocAt);
        if (r.has("voicePrompt")) voicePrompt = r.optBoolean("voicePrompt", voicePrompt);
        if (r.has("autoLoc")) autoLoc = r.optBoolean("autoLoc", autoLoc);
        JSONObject ls = r.optJSONObject("localStore");
        if (ls != null) localStore = ls;
    }

    private boolean needsConsentNow() {
        if (needsConsent) return true;
        if (terms == null || privacy == null) return false;
        JSONObject c = snap == null ? null : snap.optJSONObject("consent");
        if (c == null) return false;
        String tv = terms.optString("version", ""), pv = privacy.optString("version", "");
        String ct = c.optString("termsVersion", ""), cp = c.optString("privacyVersion", "");
        return (!tv.isEmpty() && !tv.equals(ct)) || (!pv.isEmpty() && !pv.equals(cp));
    }

    private void onTickForTab() {
        if (gateView != null) return;
        updateHeader();
        updateBanners();
        updateTabs();
        if (tab == TAB_SQUAD) {
            if (squad == null) loadSquads(false);
            else fetchFriends(false);
            renderSquadInfo(false);
        }
        if (tab == TAB_FRIENDS) fetchFriends(false);
        if (tab == TAB_ME) {
            syncMeSettings();
            updateDebugText();
        }
        if (tab == TAB_WORLD) {
            renderChatList(chatWorld, worldMsgBox, worldScroll, "还没有世界消息，来说两句吧", "world", 0, false);
            tickChat("world", 0, chatWorld);
            checkRead("world", 0, chatWorld);
        }
        if (tab == TAB_SQUAD) {
            renderChatList(chatSquad, squadMsgBox, squadScroll, squad == null ? "加入小队后可在这里聊天" : "小队里还没有消息", "squad", 0, false);
            if (squad != null) {
                tickChat("squad", 0, chatSquad);
                checkRead("squad", 0, chatSquad);
            }
        }
        if (dmOpen) {
            ChatState cs = dmState(dmPeer);
            renderChatList(cs, dmMsgBox, dmScroll, "还没有聊天记录，打个招呼吧", "dm", dmPeer, false);
            tickChat("dm", dmPeer, cs);
            checkRead("dm", dmPeer, cs);
        }
    }

    // ---- 全屏门：加载 / 错误 / 注册 / 条款
    private LinearLayout mkGateRoot() {
        LinearLayout v = new LinearLayout(this);
        v.setOrientation(LinearLayout.VERTICAL);
        v.setBackgroundColor(BG);
        v.setPadding(dp(24), dp(14), dp(24), dp(14));
        v.setClickable(true);   // 吃掉点击，别透传到下面的驾驶舱/列表
        return v;
    }

    private void setGate(View v, String kind) {
        if (gateView != null) { try { root.removeView(gateView); } catch (Throwable ignored) {} }
        gateView = v;
        gateKind = kind == null ? "" : kind;
        if (v != null) root.addView(v, new FrameLayout.LayoutParams(MATCH, MATCH));
    }

    private void hideGate() {
        if (gateView != null) {
            try { root.removeView(gateView); } catch (Throwable ignored) {}
        }
        gateView = null;
        gateKind = "";
    }

    private void showLoadingGate(String msg) {
        LinearLayout v = mkGateRoot();
        v.setGravity(Gravity.CENTER);
        TextView t = tv("星盒社交", 22f, MINT, true);
        v.addView(t);
        TextView m = tv(msg == null ? "加载中…" : msg, 15f, CREAM, false);
        m.setPadding(0, dp(10), 0, 0);
        v.addView(m);
        setGate(v, "loading");
    }

    private void showErrorGate(final String msg) {
        LinearLayout v = mkGateRoot();
        v.setGravity(Gravity.CENTER);
        v.addView(tv("星盒社交", 22f, MINT, true));
        TextView m = tv(msg == null ? "连接失败" : msg, 15f, RED, false);
        m.setGravity(Gravity.CENTER);
        m.setPadding(0, dp(12), 0, dp(12));
        v.addView(m);
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setGravity(Gravity.CENTER);
        TextView retry = mkPrimaryBtn("重试");
        retry.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View x) {
                showLoadingGate("正在重试…");
                pollOnce();
            }
        });
        row.addView(retry);
        TextView close = mkBtn("关闭");
        close.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View x) { finish(); } });
        row.addView(close, mlp(WRAP, WRAP, 0f, 10, 0, 0, 0));
        v.addView(row);
        setGate(v, "error");
    }

    // 注册 / 首次进入
    private void ensureRegisterGate() {
        if (regNick != null) return;
        LinearLayout v = mkGateRoot();
        v.addView(tv("加入星盒社交", 22f, MINT, true));
        TextView sub = tv("第一次使用：起个昵称，选个阵营和头像", 13f, DIM, false);
        sub.setPadding(0, dp(4), 0, dp(8));
        v.addView(sub);
        ScrollView sv = new ScrollView(this);
        LinearLayout form = new LinearLayout(this);
        form.setOrientation(LinearLayout.VERTICAL);
        // 昵称
        form.addView(tv("昵称（1-20 字）", 13f, CREAM, true));
        regNick = mkInput("输入昵称");
        regNick.setFilters(new InputFilter[]{new InputFilter.LengthFilter(20)});
        form.addView(regNick, mlp(MATCH, WRAP, 0f, 0, 4, 0, 8));
        // 阵营
        form.addView(tv("阵营（可选）", 13f, CREAM, true));
        regFactionSpin = new Spinner(this);
        regFactionSpin.setBackground(round(PANEL2, LINE2, 6f, 1f));
        regFactions.clear();
        regFactions.add("未选择");
        regFactionSig = "未选择";
        ArrayAdapter<String> fa = new ArrayAdapter<String>(this, android.R.layout.simple_spinner_item, regFactions);
        fa.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        regFactionSpin.setAdapter(fa);
        regFactionSpin.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                regFaction = position <= 0 || position - 1 >= regFactions.size() - 1 ? "" : regFactions.get(position);
            }
            @Override public void onNothingSelected(AdapterView<?> parent) {}
        });
        form.addView(regFactionSpin, mlp(MATCH, WRAP, 0f, 0, 4, 0, 8));
        // 头像
        form.addView(tv("头像（预设 0-15）", 13f, CREAM, true));
        HorizontalScrollView hs = new HorizontalScrollView(this);
        LinearLayout avRow = new LinearLayout(this);
        avRow.setOrientation(LinearLayout.HORIZONTAL);
        avRow.setPadding(0, dp(4), 0, dp(8));
        for (int i = 0; i < AVATAR_COUNT; i++) {
            final String aid = String.valueOf(i);
            TextView b = tv(aid, 14f, CREAM, true);
            b.setGravity(Gravity.CENTER);
            b.setPadding(dp(10), dp(8), dp(10), dp(8));
            b.setBackground(round(PANEL2, LINE2, 8f, 1f));
            b.setClickable(true);
            b.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View x) { regAvatar = aid; updateRegAvatars(); }
            });
            regAvatarBtns[i] = b;
            avRow.addView(b, mlp(WRAP, WRAP, 0f, 0, 0, 6, 0));
        }
        hs.addView(avRow);
        form.addView(hs);
        updateRegAvatars();
        regHint = tv("", 13f, RED, false);
        regHint.setPadding(0, dp(4), 0, dp(6));
        form.addView(regHint);
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        regSubmitBtn = mkPrimaryBtn("创建 / 进入社交");
        regSubmitBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View x) { submitRegister(); }
        });
        row.addView(regSubmitBtn);
        TextView close = mkBtn("关闭");
        close.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View x) { finish(); } });
        row.addView(close, mlp(WRAP, WRAP, 0f, 10, 0, 0, 0));
        form.addView(row);
        sv.addView(form, new ScrollView.LayoutParams(MATCH, WRAP));
        v.addView(sv, new LinearLayout.LayoutParams(MATCH, 0, 1f));
        registerGate = v;
    }

    private void updateRegAvatars() {
        for (int i = 0; i < AVATAR_COUNT; i++) {
            TextView b = regAvatarBtns[i];
            if (b == null) continue;
            boolean on = String.valueOf(i).equals(regAvatar);
            b.setTextColor(on ? BG : CREAM);
            b.setBackground(round(on ? MINT : PANEL2, on ? MINT : LINE2, 8f, 1f));
        }
    }

    private void syncRegFactions() {
        JSONArray fa = config == null ? null : config.optJSONArray("factions");
        StringBuilder sb = new StringBuilder();
        if (fa != null) for (int i = 0; i < fa.length(); i++) sb.append(fa.optString(i, "")).append('|');
        String sig = sb.toString();
        if (sig.equals(regFactionSig)) return;
        regFactionSig = sig;
        regFactions.clear();
        regFactions.add("未选择");
        if (fa != null) {
            for (int i = 0; i < fa.length(); i++) {
                String f = fa.optString(i, "").trim();
                if (!f.isEmpty() && !regFactions.contains(f)) regFactions.add(f);
            }
        }
        if (regFactionSpin != null) {
            ArrayAdapter<String> ad = new ArrayAdapter<String>(this, android.R.layout.simple_spinner_item, regFactions);
            ad.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
            regFactionSpin.setAdapter(ad);
        }
    }

    private void showRegisterGate() {
        ensureRegisterGate();
        syncRegFactions();
        if (gateView != registerGate) setGate(registerGate, "register");
    }

    private void submitRegister() {
        if (regSubmitting || regNick == null) return;
        if (maintenance) { regHint.setText("服务器维护中，暂时不能注册"); return; }
        final String nn = regNick.getText().toString().trim();
        int cps = nn.codePointCount(0, nn.length());
        if (cps < 1 || cps > 20) { regHint.setText("昵称需 1-20 个字"); return; }
        if (nn.indexOf('\n') >= 0 || nn.indexOf('\r') >= 0) { regHint.setText("昵称不能换行"); return; }
        final JSONObject body = new JSONObject();
        try {
            body.put("nickname", nn);
            if (regFaction != null && !regFaction.isEmpty()) body.put("faction", regFaction);
            body.put("avatar", regAvatar == null || regAvatar.isEmpty() ? "0" : regAvatar);
        } catch (Throwable ignored) {}
        regSubmitting = true;
        regSubmitBtn.setEnabled(false);
        regHint.setTextColor(DIM);
        regHint.setText("正在创建账号…");
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.socialRegister(body); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                regSubmitting = false;
                regSubmitBtn.setEnabled(true);
                if (!r.optBoolean("ok", false)) {
                    regHint.setTextColor(RED);
                    regHint.setText(errText(r));
                    return;
                }
                regHint.setText("");
                registered = true;
                applySnapshot(r);
                ui.removeCallbacks(pollTick);
                ui.post(pollTick);
                refreshGatesAndMain();
            }
        });
    }

    // 条款 / 隐私同意
    private void showConsentGate() {
        if (terms == null || privacy == null) {
            // 快照没带条款全文：补拉一次完整 status
            if (!statusFetching) {
                statusFetching = true;
                bg(new Callable<JSONObject>() {
                    @Override public JSONObject call() { return client.socialStatus(); }
                }, new Cb() {
                    @Override public void on(JSONObject r) {
                        statusFetching = false;
                        if (r.optBoolean("ok", false)) {
                            fullStatus = r;
                            applySnapshot(overlay(snap == null ? r : snap, r));
                            if (registered && needsConsentNow()) showConsentGate();
                            else refreshGatesAndMain();
                        } else {
                            showConsentGateError("条款加载失败：" + errText(r));
                        }
                    }
                });
            }
            if (gateKind.equals("consent") || gateKind.equals("consent-loading")) return;
            LinearLayout v = mkGateRoot();
            v.setGravity(Gravity.CENTER);
            v.addView(tv("用户协议与隐私政策", 20f, MINT, true));
            v.addView(tv("正在加载条款内容…", 14f, CREAM, false));
            setGate(v, "consent-loading");
            return;
        }
        String tv = terms.optString("version", ""), pv = privacy.optString("version", "");
        String key = tv + "|" + pv + "|" + terms.optString("text", "").length() + "|" + privacy.optString("text", "").length();
        if ("consent".equals(gateKind) && key.equals(consentKey)) return;
        consentKey = key;
        LinearLayout v = mkGateRoot();
        v.addView(tv("用户协议与隐私政策", 20f, MINT, true));
        TextView sub = tv("请阅读以下条款与隐私政策，同意后才能使用社交功能", 12f, DIM, false);
        sub.setPadding(0, dp(2), 0, dp(6));
        v.addView(sub);
        ScrollView sv = new ScrollView(this);
        LinearLayout doc = new LinearLayout(this);
        doc.setOrientation(LinearLayout.VERTICAL);
        doc.setPadding(dp(4), dp(4), dp(4), dp(4));
        doc.addView(tv("《" + terms.optString("title", "用户协议") + "》 v" + tv, 15f, MINT, true));
        TextView t1 = tv(terms.optString("text", ""), 13f, CREAM, false);
        t1.setTextIsSelectable(true);
        t1.setPadding(0, dp(4), 0, dp(12));
        t1.setLineSpacing(dp(2), 1f);
        doc.addView(t1);
        doc.addView(tv("《" + privacy.optString("title", "隐私政策") + "》 v" + pv, 15f, MINT, true));
        TextView t2 = tv(privacy.optString("text", ""), 13f, CREAM, false);
        t2.setTextIsSelectable(true);
        t2.setPadding(0, dp(4), 0, dp(12));
        t2.setLineSpacing(dp(2), 1f);
        doc.addView(t2);
        sv.addView(doc, new ScrollView.LayoutParams(MATCH, WRAP));
        v.addView(sv, new LinearLayout.LayoutParams(MATCH, 0, 1f));
        final TextView hint = tv("", 13f, RED, false);
        hint.setPadding(0, dp(4), 0, dp(4));
        v.addView(hint);
        final TextView agreeBtn = mkPrimaryBtn("同意并继续");
        final TextView disagree = mkBtn("暂不同意");
        final TextView reflash = mkBtn("刷新条款");
        agreeBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View x) {
                if (consentSubmitting) return;
                consentSubmitting = true;
                agreeBtn.setEnabled(false);
                hint.setTextColor(DIM);
                hint.setText("正在提交…");
                final String tvv = terms.optString("version", ""), pvv = privacy.optString("version", "");
                bg(new Callable<JSONObject>() {
                    @Override public JSONObject call() { return client.socialConsent(tvv, pvv); }
                }, new Cb() {
                    @Override public void on(JSONObject r) {
                        consentSubmitting = false;
                        agreeBtn.setEnabled(true);
                        if (!r.optBoolean("ok", false)) {
                            hint.setTextColor(RED);
                            String err = r.optString("error", "");
                            if ("CONSENT_VERSION_MISMATCH".equals(err)) {
                                hint.setText("条款版本已更新，请点「刷新条款」后重新阅读并同意");
                                pollOnce();
                            } else {
                                hint.setText(errText(r));
                            }
                            return;
                        }
                        needsConsent = false;
                        try {
                            if (snap != null) {
                                snap.put("needsConsent", false);
                                JSONObject c = new JSONObject();
                                c.put("termsVersion", tvv);
                                c.put("privacyVersion", pvv);
                                snap.put("consent", c);
                            }
                        } catch (Throwable ignored) {}
                        JSONObject st = r.optJSONObject("status");
                        if (st != null) applySnapshot(st);
                        hideGate();
                        refreshGatesAndMain();
                        pollOnce();
                        toast("已同意，欢迎使用星盒社交");
                    }
                });
            }
        });
        disagree.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View x) { finish(); } });
        reflash.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View x) {
                hint.setTextColor(DIM);
                hint.setText("正在刷新条款…");
                consentKey = "";   // 下次快照回来强制重建条款页
                pollOnce();
            }
        });
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.addView(agreeBtn);
        row.addView(disagree, mlp(WRAP, WRAP, 0f, 10, 0, 0, 0));
        row.addView(reflash, mlp(WRAP, WRAP, 0f, 10, 0, 0, 0));
        v.addView(row);
        setGate(v, "consent");
    }

    private boolean consentSubmitting = false;

    private void showConsentGateError(String msg) {
        LinearLayout v = mkGateRoot();
        v.setGravity(Gravity.CENTER);
        v.addView(tv("用户协议与隐私政策", 20f, MINT, true));
        TextView m = tv(msg, 14f, RED, false);
        m.setPadding(0, dp(8), 0, dp(8));
        v.addView(m);
        TextView retry = mkPrimaryBtn("重试");
        retry.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View x) { showConsentGate(); } });
        v.addView(retry);
        setGate(v, "consent-error");
    }

    // ---- 聊天核心
    private ChatState dmState(long peerUid) {
        ChatState cs = dmStates.get(peerUid);
        if (cs == null) { cs = new ChatState(); dmStates.put(peerUid, cs); }
        return cs;
    }

    private static long msgKey(JSONObject o) {
        long id = o.optLong("id", 0);
        long sid = o.optLong("serverId", 0);
        if (id != 0) return id;
        if (sid != 0) return sid;
        return o.optString("clientId", "").hashCode();
    }

    private static boolean mergeOne(ChatState cs, JSONObject o) {
        if (o == null) return false;
        long k = msgKey(o);
        JSONObject old = cs.msgs.get(k);
        if (old == null || !sameMsg(old, o)) {
            cs.msgs.put(k, o);
            return true;
        }
        return false;
    }

    private static boolean sameMsg(JSONObject a, JSONObject b) {
        if (a == b) return true;
        if (a == null || b == null) return false;
        return a.optLong("id", 0) == b.optLong("id", 0)
                && a.optLong("serverId", 0) == b.optLong("serverId", 0)
                && a.optBoolean("deleted", false) == b.optBoolean("deleted", false)
                && a.optBoolean("pending", false) == b.optBoolean("pending", false)
                && a.optBoolean("self", false) == b.optBoolean("self", false)
                && a.optLong("ts", 0) == b.optLong("ts", 0)
                && a.optString("text", "").equals(b.optString("text", ""))
                && a.optString("nick", "").equals(b.optString("nick", ""));
    }

    private static boolean mergeArray(ChatState cs, JSONArray arr) {
        boolean changed = false;
        if (arr == null) return false;
        for (int i = 0; i < arr.length(); i++) {
            JSONObject o = arr.optJSONObject(i);
            if (o != null && mergeOne(cs, o)) changed = true;
        }
        return changed;
    }

    private static long maxServerId(ChatState cs) {
        long mx = 0, fb = 0;
        for (JSONObject o : cs.msgs.values()) {
            long sid = o.optLong("serverId", 0);
            if (sid > mx) mx = sid;
            long id = o.optLong("id", 0);
            if (id > fb) fb = id;
        }
        return mx > 0 ? mx : fb;
    }

    private static String sigOf(ChatState cs) {
        StringBuilder sb = new StringBuilder(cs.msgs.size() * 12);
        for (Map.Entry<Long, JSONObject> e : cs.msgs.entrySet()) {
            JSONObject o = e.getValue();
            sb.append(e.getKey()).append(o.optBoolean("deleted", false) ? 'd' : 'n')
                    .append(o.optLong("serverId", 0)).append(':').append(o.optString("text", "").length())
                    .append(o.optBoolean("self", false) ? 's' : 'o').append(';');
        }
        return sb.toString();
    }

    private void mergeTail() {
        if (snap == null) return;
        JSONObject tail = snap.optJSONObject("tail");
        if (tail == null) return;
        if (mergeArray(chatWorld, tail.optJSONArray("world"))) chatWorld.dirty = true;
        if (mergeArray(chatSquad, tail.optJSONArray("squad"))) chatSquad.dirty = true;
        Object dmo = tail.opt("dm");
        if (dmo instanceof JSONObject) {
            JSONObject dm = (JSONObject) dmo;
            Iterator<String> it = dm.keys();
            while (it.hasNext()) {
                String k = it.next();
                long pu = parseLong(k, 0);
                if (pu <= 0) continue;
                JSONArray arr = dm.optJSONArray(k);
                ChatState cs = dmState(pu);
                if (mergeArray(cs, arr)) cs.dirty = true;
            }
        } else if (dmo instanceof JSONArray) {
            JSONArray arr = (JSONArray) dmo;
            for (int i = 0; i < arr.length(); i++) {
                JSONObject o = arr.optJSONObject(i);
                if (o == null) continue;
                long from = o.optLong("from", 0), to = o.optLong("to", 0);
                long pu = !String.valueOf(from).equals(uid) ? from : to;
                if (pu <= 0) continue;
                ChatState cs = dmState(pu);
                if (mergeOne(cs, o)) cs.dirty = true;
            }
        }
    }

    private void renderChatList(final ChatState cs, final LinearLayout box, final ScrollView scroll,
                                String emptyText, final String channel, final long peer, boolean force) {
        if (box == null || cs == null) return;
        String sig = sigOf(cs);
        if (!force && sig.equals(cs.renderedSig) && !cs.forceScroll) return;
        boolean atBottom = scroll == null || scroll.getScrollY() + scroll.getHeight() >= box.getHeight() - dp(56);
        box.removeAllViews();
        if (cs.msgs.isEmpty()) {
            TextView e = tv(emptyText, 13f, DIM, false);
            e.setPadding(dp(8), dp(10), dp(8), dp(10));
            box.addView(e);
        } else {
            for (JSONObject m : cs.msgs.values()) box.addView(buildMessageRow(m, channel, peer));
        }
        cs.renderedSig = sig;
        // 首次渲染 / 自己在底部 / 刚发出消息才吸底；翻看历史时不打断
        boolean goBottom = atBottom || cs.forceScroll || cs.lastRenderedCount == 0;
        cs.forceScroll = false;
        cs.dirty = false;
        cs.lastRenderedCount = cs.msgs.size();
        if (goBottom && scroll != null) {
            scroll.post(new Runnable() { @Override public void run() { try { scroll.fullScroll(View.FOCUS_DOWN); } catch (Throwable ignored) {} } });
        }
    }

    private View buildMessageRow(final JSONObject m, final String channel, final long peer) {
        final boolean self = m.optBoolean("self", false);
        final boolean deleted = m.optBoolean("deleted", false);
        long id = m.optLong("id", 0), sid = m.optLong("serverId", 0);
        final long msgId = sid > 0 ? sid : id;
        final long fromUid = m.optLong("from", 0);
        String mNick = m.optString("nick", "");
        if (mNick.isEmpty()) mNick = fromUid > 0 ? ("UID " + fromUid) : "系统";
        final String fmNick = mNick;
        long ts = m.optLong("ts", 0);
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.HORIZONTAL);
        row.setPadding(dp(4), dp(4), dp(4), dp(4));
        if (self) row.setBackground(round(PANEL, LINE, 6f, 1f));
        TextView time = tv(hhmm(ts), 11f, DIM, false);
        time.setLayoutParams(new LinearLayout.LayoutParams(dp(44), WRAP));
        row.addView(time);
        final TextView who = tv(self ? (fmNick + "(我)") : fmNick, 12f, self ? MINT : SKY, true);
        who.setPadding(0, 0, dp(8), 0);
        who.setSingleLine(true);
        row.addView(who);
        TextView body = tv(deleted ? "已删除" : m.optString("text", ""), 14f, deleted ? DIM : CREAM, false);
        body.setLayoutParams(new LinearLayout.LayoutParams(0, WRAP, 1f));
        if (deleted) body.setTypeface(null, Typeface.ITALIC);
        row.addView(body);
        if (fromUid > 0) {
            who.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { showUserDialog(fromUid, fmNick); }
            });
        }
        if (!self) {
            View.OnLongClickListener lc = new View.OnLongClickListener() {
                @Override public boolean onLongClick(View v) {
                    if (deleted) return true;
                    reportDialog(msgId, msgId > 0 ? 0 : fromUid);
                    return true;
                }
            };
            row.setOnLongClickListener(lc);
            body.setOnLongClickListener(lc);
        }
        return row;
    }

    private void setChatHint(TextView hint, String msg) {
        if (hint == null) return;
        hint.setText(msg == null ? "" : msg);
        hint.setTextColor(msg == null || msg.isEmpty() ? DIM : RED);
    }

    private boolean chatVisible(String channel, long peer) {
        if (gateView != null) return false;
        if ("world".equals(channel)) return tab == TAB_WORLD;
        if ("squad".equals(channel)) return tab == TAB_SQUAD && squad != null;
        if ("dm".equals(channel)) return dmOpen && dmPeer == peer;
        return false;
    }

    private void renderIfActive(String channel, long peer) {
        boolean force = false;
        if ("world".equals(channel)) {
            if (tab == TAB_WORLD) renderChatList(chatWorld, worldMsgBox, worldScroll, "还没有世界消息，来说两句吧", "world", 0, force);
        } else if ("squad".equals(channel)) {
            if (tab == TAB_SQUAD) renderChatList(chatSquad, squadMsgBox, squadScroll, squad == null ? "加入小队后可在这里聊天" : "小队里还没有消息", "squad", 0, force);
        } else if ("dm".equals(channel)) {
            if (dmOpen && dmPeer == peer) renderChatList(dmState(peer), dmMsgBox, dmScroll, "还没有聊天记录，打个招呼吧", "dm", peer, force);
        }
    }

    private void tickChat(final String channel, final long peer, final ChatState cs) {
        if (cs == null) return;
        long now = System.currentTimeMillis();
        boolean revChanged = snapRev != cs.lastSeenRev;
        boolean needFull = cs.lastFullAt == 0 || revChanged || (now - cs.lastFullAt > 20000);
        if (cs.lastFetchAt == 0) {
            cs.lastSeenRev = snapRev;
            refreshChat(channel, peer, cs, true);
        } else if (needFull) {
            cs.lastSeenRev = snapRev;
            refreshChat(channel, peer, cs, true);
        } else if (now - cs.lastFetchAt >= 2600) {
            refreshChat(channel, peer, cs, false);
        }
    }

    private void refreshChat(final String channel, final long peer, final ChatState cs, final boolean full) {
        if (cs == null || cs.fetching) return;
        long now = System.currentTimeMillis();
        if (!full && now - cs.lastFetchAt < 1200) return;
        if (full && now - cs.lastFetchAt < 600) return;
        cs.fetching = true;
        cs.lastFetchAt = now;
        final long since = full ? 0 : maxServerId(cs);
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.socialHistory(channel, peer, since, 50); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                cs.fetching = false;
                if (!r.optBoolean("ok", false)) {
                    String e = errText(r);
                    if ("world".equals(channel)) setChatHint(worldHint, e);
                    else if ("squad".equals(channel)) setChatHint(squadHint, e);
                    else if (dmOpen && peer == dmPeer) setChatHint(dmHint, e);
                    return;
                }
                boolean changed = mergeArray(cs, r.optJSONArray("messages"));
                if (full) cs.lastFullAt = System.currentTimeMillis();
                if (changed) cs.dirty = true;
                if ("world".equals(channel)) setChatHint(worldHint, "");
                else if ("squad".equals(channel)) setChatHint(squadHint, "");
                else if (dmOpen && peer == dmPeer) setChatHint(dmHint, "");
                renderIfActive(channel, peer);
                if (chatVisible(channel, peer)) checkRead(channel, peer, cs);
            }
        });
    }

    private void checkRead(final String channel, final long peer, final ChatState cs) {
        if (cs == null || cs.readInFlight) return;
        if (readOnly()) return;
        final long last = maxServerId(cs);
        if (last <= 0 || last <= cs.lastReadSent) return;
        cs.readInFlight = true;
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.socialRead(channel, peer, last); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                cs.readInFlight = false;
                if (r.optBoolean("ok", false)) {
                    if (last > cs.lastReadSent) cs.lastReadSent = last;
                    JSONObject u = r.optJSONObject("unread");
                    if (u != null) {
                        if (snap != null) try { snap.put("unread", u); } catch (Throwable ignored) {}
                        unread = u;
                        unreadWorld = Math.max(0, u.optInt("world", 0));
                        unreadSquad = Math.max(0, u.optInt("squad", 0));
                        dmTotalUnread = 0;
                        JSONObject du = u.optJSONObject("dm");
                        if (du != null) {
                            Iterator<String> it = du.keys();
                            while (it.hasNext()) dmTotalUnread += Math.max(0, du.optInt(it.next(), 0));
                        }
                        unreadTotal = unreadWorld + unreadSquad + dmTotalUnread;
                        updateTabs();
                    }
                }
            }
        });
    }

    private void sendChatMessage(final String channel, final long peer, final ChatState cs,
                                 final EditText input, final TextView hint, final TextView sendBtn) {
        if (!canWrite() || cs == null || input == null) return;
        final String text = input.getText().toString().trim();
        if (text.isEmpty()) { setChatHint(hint, "请输入内容"); return; }
        if (cs.sending) return;
        cs.sending = true;
        if (sendBtn != null) sendBtn.setEnabled(false);
        setChatHint(hint, "发送中…");
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.socialSend(channel, peer, text); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                cs.sending = false;
                if (sendBtn != null) setWrite(sendBtn);
                if (!r.optBoolean("ok", false)) {
                    String e = errText(r);
                    setChatHint(hint, e);
                    toast(e);
                    return;
                }
                setChatHint(hint, "");
                JSONObject m = r.optJSONObject("message");
                if (m != null) { mergeOne(cs, m); cs.forceScroll = true; cs.dirty = true; }
                try { if (input.getText().toString().trim().equals(text)) input.setText(""); } catch (Throwable ignored) {}
                renderIfActive(channel, peer);
                pollOnce();
                if (m == null) refreshChat(channel, peer, cs, false);
            }
        });
    }

    // ---- 世界
    private void ensureWorldPanel() {
        if (worldBuilt) return;
        worldBuilt = true;
        LinearLayout p = new LinearLayout(this);
        p.setOrientation(LinearLayout.VERTICAL);
        LinearLayout head = new LinearLayout(this);
        head.setOrientation(LinearLayout.HORIZONTAL);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.setPadding(dp(10), dp(6), dp(10), dp(2));
        head.addView(tv("世界频道", 15f, MINT, true));
        TextView tip = tv("点击昵称看资料/加好友 · 长按消息举报", 12f, DIM, false);
        tip.setPadding(dp(10), 0, 0, 0);
        head.addView(tip);
        p.addView(head, new LinearLayout.LayoutParams(MATCH, WRAP));
        worldScroll = new ScrollView(this);
        worldScroll.setLayoutParams(new LinearLayout.LayoutParams(MATCH, 0, 1f));
        worldScroll.setFillViewport(true);
        worldMsgBox = new LinearLayout(this);
        worldMsgBox.setOrientation(LinearLayout.VERTICAL);
        worldMsgBox.setPadding(dp(8), dp(4), dp(8), dp(4));
        worldScroll.addView(worldMsgBox, new ScrollView.LayoutParams(MATCH, WRAP));
        p.addView(worldScroll);
        worldHint = tv("", 12f, DIM, false);
        worldHint.setPadding(dp(10), dp(2), dp(10), 0);
        p.addView(worldHint);
        LinearLayout ir = new LinearLayout(this);
        ir.setOrientation(LinearLayout.HORIZONTAL);
        ir.setGravity(Gravity.CENTER_VERTICAL);
        ir.setPadding(dp(8), dp(4), dp(8), dp(8));
        worldInput = mkInput("说点什么…");
        worldInput.setLayoutParams(new LinearLayout.LayoutParams(0, WRAP, 1f));
        worldSendBtn = mkPrimaryBtn("发送");
        worldSendBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { sendChatMessage("world", 0, chatWorld, worldInput, worldHint, worldSendBtn); }
        });
        ir.addView(worldInput);
        ir.addView(worldSendBtn, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
        p.addView(ir, new LinearLayout.LayoutParams(MATCH, WRAP));
        panels[TAB_WORLD] = p;
    }

    // ---- 小队
    private void ensureSquadPanel() {
        if (squadBuilt) return;
        squadBuilt = true;
        LinearLayout p = new LinearLayout(this);
        p.setOrientation(LinearLayout.HORIZONTAL);
        // 左：小队信息
        squadInfoScroll = new ScrollView(this);
        squadInfoScroll.setLayoutParams(new LinearLayout.LayoutParams(0, MATCH, 1f));
        squadInfoBox = new LinearLayout(this);
        squadInfoBox.setOrientation(LinearLayout.VERTICAL);
        squadInfoBox.setPadding(dp(10), dp(8), dp(10), dp(8));
        squadInfoScroll.addView(squadInfoBox, new ScrollView.LayoutParams(MATCH, WRAP));
        p.addView(squadInfoScroll);
        View div = new View(this);
        div.setBackgroundColor(LINE);
        div.setLayoutParams(new LinearLayout.LayoutParams(dp(1), MATCH));
        p.addView(div);
        // 右：小队聊天
        LinearLayout right = new LinearLayout(this);
        right.setOrientation(LinearLayout.VERTICAL);
        right.setLayoutParams(new LinearLayout.LayoutParams(0, MATCH, 1f));
        LinearLayout rhead = new LinearLayout(this);
        rhead.setOrientation(LinearLayout.HORIZONTAL);
        rhead.setGravity(Gravity.CENTER_VERTICAL);
        rhead.setPadding(dp(10), dp(6), dp(10), dp(2));
        rhead.addView(tv("小队聊天", 15f, MINT, true));
        right.addView(rhead, new LinearLayout.LayoutParams(MATCH, WRAP));
        squadScroll = new ScrollView(this);
        squadScroll.setLayoutParams(new LinearLayout.LayoutParams(MATCH, 0, 1f));
        squadScroll.setFillViewport(true);
        squadMsgBox = new LinearLayout(this);
        squadMsgBox.setOrientation(LinearLayout.VERTICAL);
        squadMsgBox.setPadding(dp(8), dp(4), dp(8), dp(4));
        squadScroll.addView(squadMsgBox, new ScrollView.LayoutParams(MATCH, WRAP));
        right.addView(squadScroll);
        squadHint = tv("", 12f, DIM, false);
        squadHint.setPadding(dp(10), dp(2), dp(10), 0);
        right.addView(squadHint);
        LinearLayout ir = new LinearLayout(this);
        ir.setOrientation(LinearLayout.HORIZONTAL);
        ir.setGravity(Gravity.CENTER_VERTICAL);
        ir.setPadding(dp(8), dp(4), dp(8), dp(8));
        squadInput = mkInput("小队消息…");
        squadInput.setLayoutParams(new LinearLayout.LayoutParams(0, WRAP, 1f));
        squadSendBtn = mkPrimaryBtn("发送");
        squadSendBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { sendChatMessage("squad", 0, chatSquad, squadInput, squadHint, squadSendBtn); }
        });
        ir.addView(squadInput);
        ir.addView(squadSendBtn, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
        right.addView(ir, new LinearLayout.LayoutParams(MATCH, WRAP));
        p.addView(right);
        panels[TAB_SQUAD] = p;
    }

    private static int squadMemberCount(JSONObject o) {
        if (o == null) return 0;
        int c = o.optInt("memberCount", -1);
        if (c < 0) c = o.optInt("count", -1);
        if (c < 0) { JSONArray a = o.optJSONArray("members"); c = a == null ? 0 : a.length(); }
        return c;
    }

    private void renderSquadInfo(boolean force) {
        if (!squadBuilt || squadInfoBox == null) return;
        String sig = (squad == null ? "null" : squad.toString()) + "|"
                + (squadsList == null ? "0" : squadsList.toString()) + "|"
                + (friendsData == null ? "" : presenceMapSig()) + "|" + readOnly() + "|" + friendsCount;
        if (!force && sig.equals(squadSig)) { updateChatEnabled(); return; }
        int sy = squadInfoScroll == null ? 0 : squadInfoScroll.getScrollY();
        squadSig = sig;
        squadInfoBox.removeAllViews();
        squadInfoBox.addView(tv("小队", 16f, MINT, true));
        if (squad == null) {
            squadInfoBox.addView(tv("当前没有加入小队", 13f, DIM, false), mlp(MATCH, WRAP, 0f, 0, 4, 0, 6));
            TextView create = mkPrimaryBtn("创建小队");
            setWrite(create);
            create.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) {
                    if (!canWrite()) return;
                    promptText("创建小队", "小队名称（1-20 字）", "", 20, new TextCb() {
                        @Override public void on(String s) {
                            if (s == null || s.isEmpty()) { toast("请输入小队名称"); return; }
                            if (s.codePointCount(0, s.length()) > 20) { toast("小队名称最多 20 字"); return; }
                            JSONObject b = new JSONObject();
                            try { b.put("name", s); } catch (Throwable ignored) {}
                            squadAction("create", b, null);
                        }
                    });
                }
            });
            squadInfoBox.addView(create, mlp(dp(150), WRAP, 0f, 0, 4, 0, 8));
            LinearLayout rr = new LinearLayout(this);
            rr.setOrientation(LinearLayout.HORIZONTAL);
            rr.setGravity(Gravity.CENTER_VERTICAL);
            TextView rt = tv("可加入的小队", 14f, CREAM, true);
            rr.addView(rt, new LinearLayout.LayoutParams(0, WRAP, 1f));
            TextView rf = mkBtn("刷新");
            rf.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { loadSquads(true); } });
            rr.addView(rf);
            squadInfoBox.addView(rr, mlp(MATCH, WRAP, 0f, 0, 2, 0, 4));
            if (squadsList == null) {
                squadInfoBox.addView(tv("正在加载小队列表…", 13f, DIM, false));
                loadSquads(false);
            } else if (squadsList.length() == 0) {
                squadInfoBox.addView(tv("暂无小队，先创建一个吧", 13f, DIM, false));
            } else {
                for (int i = 0; i < squadsList.length(); i++) {
                    final JSONObject sq = squadsList.optJSONObject(i);
                    if (sq == null) continue;
                    final long sid = sq.optLong("id", 0);
                    final String sname = sq.optString("name", "小队");
                    LinearLayout row = new LinearLayout(this);
                    row.setOrientation(LinearLayout.HORIZONTAL);
                    row.setGravity(Gravity.CENTER_VERTICAL);
                    row.setPadding(dp(6), dp(5), dp(6), dp(5));
                    row.setBackground(round(PANEL, LINE, 6f, 1f));
                    TextView info = tv(sname + "  #" + sid + " · 成员 " + squadMemberCount(sq) + "/" + sq.optInt("maxMembers", 32), 13f, CREAM, false);
                    info.setLayoutParams(new LinearLayout.LayoutParams(0, WRAP, 1f));
                    row.addView(info);
                    TextView join = mkBtn("加入");
                    setWrite(join);
                    join.setOnClickListener(new View.OnClickListener() {
                        @Override public void onClick(View v) {
                            if (!canWrite()) return;
                            JSONObject b = new JSONObject();
                            try { b.put("id", sid); } catch (Throwable ignored) {}
                            squadAction("join", b, "确定加入小队「" + sname + "」？");
                        }
                    });
                    row.addView(join);
                    squadInfoBox.addView(row, mlp(MATCH, WRAP, 0f, 0, 0, 0, 5));
                }
            }
            squadInfoBox.addView(tv("小队功能：创建/加入/退出，队长可踢人/转让/解散", 11.5f, DIM, false), mlp(MATCH, WRAP, 0f, 0, 6, 0, 0));
        } else {
            final String sname = squad.optString("name", "小队");
            final long sid = squad.optLong("id", 0);
            final long ownerUid = squad.optLong("ownerUid", 0);
            squadInfoBox.addView(tv("队伍：" + sname + "  #" + sid, 15f, CREAM, true), mlp(MATCH, WRAP, 0f, 0, 4, 0, 2));
            JSONArray members = squad.optJSONArray("members");
            int cnt = members == null ? 0 : members.length();
            int maxM = squad.optInt("maxMembers", 32);
            squadInfoBox.addView(tv("成员 " + cnt + "/" + maxM + " · 队长 UID " + ownerUid, 12f, DIM, false), mlp(MATCH, WRAP, 0f, 0, 0, 0, 6));
            final boolean isOwner = ownerUid > 0 && String.valueOf(ownerUid).equals(uid);
            if (members != null) {
                for (int i = 0; i < members.length(); i++) {
                    final JSONObject m = members.optJSONObject(i);
                    if (m == null) continue;
                    final long muid = m.optLong("uid", 0);
                    final String mn = m.optString("nick", "UID " + muid);
                    boolean self = String.valueOf(muid).equals(uid);
                    boolean owner = muid == ownerUid || m.optBoolean("owner", false);
                    LinearLayout card = new LinearLayout(this);
                    card.setOrientation(LinearLayout.VERTICAL);
                    card.setPadding(dp(8), dp(5), dp(8), dp(5));
                    card.setBackground(round(PANEL, LINE, 6f, 1f));
                    StringBuilder l1 = new StringBuilder();
                    l1.append(mn).append(self ? "（我）" : "").append(owner ? " [队长]" : "").append("  UID ").append(muid);
                    String fac = m.optString("faction", "");
                    if (!fac.isEmpty()) l1.append(" · ").append(fac);
                    String op = m.optString("op", "");
                    if (!op.isEmpty() && !"normal".equals(op)) l1.append(" [").append(op).append("]");
                    card.addView(tv(l1.toString(), 13f, self ? MINT : CREAM, true));
                    String pres = memberPresenceText(muid);
                    if (!pres.isEmpty()) card.addView(tv(pres, 12f, DIM, false));
                    if (isOwner && !self) {
                        LinearLayout br = new LinearLayout(this);
                        br.setOrientation(LinearLayout.HORIZONTAL);
                        br.setPadding(0, dp(4), 0, 0);
                        TextView kick = mkBtn("踢出");
                        setWrite(kick);
                        kick.setOnClickListener(new View.OnClickListener() {
                            @Override public void onClick(View v) {
                                if (!canWrite()) return;
                                JSONObject b = new JSONObject();
                                try { b.put("uid", muid); } catch (Throwable ignored) {}
                                squadAction("kick", b, "确定将 " + mn + " 踢出小队？");
                            }
                        });
                        TextView tr = mkBtn("转让队长");
                        setWrite(tr);
                        tr.setOnClickListener(new View.OnClickListener() {
                            @Override public void onClick(View v) {
                                if (!canWrite()) return;
                                JSONObject b = new JSONObject();
                                try { b.put("uid", muid); } catch (Throwable ignored) {}
                                squadAction("transfer", b, "确定把队长转让给 " + mn + "？");
                            }
                        });
                        br.addView(kick);
                        br.addView(tr, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
                        card.addView(br);
                    }
                    squadInfoBox.addView(card, mlp(MATCH, WRAP, 0f, 0, 0, 0, 5));
                }
            }
            LinearLayout ops = new LinearLayout(this);
            ops.setOrientation(LinearLayout.HORIZONTAL);
            ops.setPadding(0, dp(6), 0, 0);
            if (isOwner) {
                TextView dissolve = mkBtn("解散小队");
                setWrite(dissolve);
                dissolve.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) {
                        if (!canWrite()) return;
                        squadAction("dissolve", new JSONObject(), "确定解散小队？队内消息会一并删除");
                    }
                });
                ops.addView(dissolve);
            } else {
                TextView leave = mkBtn("退出小队");
                setWrite(leave);
                leave.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) {
                        if (!canWrite()) return;
                        squadAction("leave", new JSONObject(), "确定退出小队？");
                    }
                });
                ops.addView(leave);
            }
            squadInfoBox.addView(ops);
        }
        applyReadOnly();
        if (squadInfoScroll != null) {
            final int fy = sy;
            squadInfoScroll.post(new Runnable() { @Override public void run() { try { squadInfoScroll.scrollTo(0, fy); } catch (Throwable ignored) {} } });
        }
    }

    private String presenceMapSig() {
        if (friendsData == null) return "";
        JSONArray fs = friendsData.optJSONArray("friends");
        if (fs == null) return "";
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < fs.length(); i++) {
            JSONObject f = fs.optJSONObject(i);
            if (f == null) continue;
            JSONObject p = f.optJSONObject("presence");
            sb.append(f.optLong("uid", 0)).append('=').append(p == null ? "" : p.toString().hashCode()).append(';');
        }
        return sb.toString();
    }

    private void loadSquads(boolean force) {
        if (squadsFetching) return;
        long now = System.currentTimeMillis();
        if (!force && now - lastSquadsAt < 3500) return;
        squadsFetching = true;
        lastSquadsAt = now;
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.socialSquads(); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                squadsFetching = false;
                if (!r.optBoolean("ok", false)) {
                    if (squadsList == null) squadsList = new JSONArray();
                    renderSquadInfo(false);
                    return;
                }
                JSONArray a = r.optJSONArray("squads");
                if (a == null) a = r.optJSONArray("list");
                if (a == null) a = r.optJSONArray("items");
                squadsList = a != null ? a : new JSONArray();
                renderSquadInfo(false);
            }
        });
    }

    private void squadAction(String action, JSONObject extra, String confirmMsg) {
        if (!canWrite()) return;
        final String act = action;
        final JSONObject body = extra == null ? new JSONObject() : extra;
        if (confirmMsg != null) {
            confirm("小队操作", confirmMsg, new Runnable() {
                @Override public void run() { doSquadAction(act, body); }
            });
        } else doSquadAction(act, body);
    }

    private void doSquadAction(final String action, final JSONObject extra) {
        if (!canWrite()) return;
        final JSONObject body = extra == null ? new JSONObject() : extra;
        try { body.put("action", action); } catch (Throwable ignored) {}
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.socialSquadAction(body); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                if (!r.optBoolean("ok", false)) { toast(errText(r)); return; }
                if (r.has("squad")) {
                    JSONObject ns = r.optJSONObject("squad");
                    long oldId = squad == null ? 0 : squad.optLong("id", 0);
                    long newId = ns == null ? 0 : ns.optLong("id", 0);
                    squad = ns;
                    if (snap != null) try { snap.put("squad", ns == null ? JSONObject.NULL : ns); } catch (Throwable ignored) {}
                    if (oldId != newId) {
                        chatSquad.msgs.clear();
                        chatSquad.lastReadSent = 0;
                        chatSquad.lastFetchAt = 0;
                        chatSquad.lastFullAt = 0;
                        chatSquad.lastSeenRev = Long.MIN_VALUE;
                        chatSquad.renderedSig = null;
                    }
                }
                JSONArray list = r.optJSONArray("squads");
                if (list != null) squadsList = list;
                String msg = r.optString("message", "");
                if (!msg.isEmpty()) toast(msg);
                renderSquadInfo(true);
                updateChatEnabled();
                updateTabs();
                pollOnce();
                if (squad != null) refreshChat("squad", 0, chatSquad, true);
            }
        });
    }

    // ---- 好友
    private void ensureFriendsPanel() {
        if (friendsBuilt) return;
        friendsBuilt = true;
        LinearLayout p = new LinearLayout(this);
        p.setOrientation(LinearLayout.VERTICAL);
        LinearLayout head = new LinearLayout(this);
        head.setOrientation(LinearLayout.HORIZONTAL);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.setPadding(dp(10), dp(6), dp(10), dp(2));
        friendsHead = tv("", 12.5f, CREAM, false);
        friendsHead.setLayoutParams(new LinearLayout.LayoutParams(0, WRAP, 1f));
        head.addView(friendsHead);
        TextView rf = mkBtn("刷新");
        rf.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { fetchFriends(true); } });
        head.addView(rf);
        p.addView(head, new LinearLayout.LayoutParams(MATCH, WRAP));
        LinearLayout srow = new LinearLayout(this);
        srow.setOrientation(LinearLayout.HORIZONTAL);
        srow.setGravity(Gravity.CENTER_VERTICAL);
        srow.setPadding(dp(10), dp(4), dp(10), dp(4));
        friendsSearchInput = mkInput("输入 8 位 UID 搜索");
        friendsSearchInput.setInputType(InputType.TYPE_CLASS_NUMBER);
        friendsSearchInput.setFilters(new InputFilter[]{new InputFilter.LengthFilter(12)});
        friendsSearchInput.setLayoutParams(new LinearLayout.LayoutParams(0, WRAP, 1f));
        srow.addView(friendsSearchInput);
        TextView sbtn = mkBtn("搜索");
        sbtn.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { doFriendSearch(); } });
        srow.addView(sbtn, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
        p.addView(srow, new LinearLayout.LayoutParams(MATCH, WRAP));
        friendsSearchBox = new LinearLayout(this);
        friendsSearchBox.setOrientation(LinearLayout.VERTICAL);
        friendsSearchBox.setPadding(dp(10), dp(0), dp(10), dp(2));
        p.addView(friendsSearchBox, new LinearLayout.LayoutParams(MATCH, WRAP));
        friendsScroll = new ScrollView(this);
        friendsScroll.setLayoutParams(new LinearLayout.LayoutParams(MATCH, 0, 1f));
        friendsBox = new LinearLayout(this);
        friendsBox.setOrientation(LinearLayout.VERTICAL);
        friendsBox.setPadding(dp(10), dp(4), dp(10), dp(8));
        friendsScroll.addView(friendsBox, new ScrollView.LayoutParams(MATCH, WRAP));
        p.addView(friendsScroll);
        panels[TAB_FRIENDS] = p;
    }

    private void doFriendSearch() {
        if (friendsSearchInput == null) return;
        final long target = parseLong(friendsSearchInput.getText().toString(), 0);
        if (target <= 0) { toast("请输入正确的 UID"); return; }
        friendsSearchBox.removeAllViews();
        friendsSearchBox.addView(tv("正在搜索 UID " + target + "…", 13f, DIM, false));
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.socialFriendSearch(target); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                renderFriendSearch(target, r);
            }
        });
    }

    private void renderFriendSearch(final long target, final JSONObject r) {
        if (friendsSearchBox == null) return;
        friendsSearchBox.removeAllViews();
        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        card.setPadding(dp(8), dp(6), dp(8), dp(6));
        card.setBackground(round(PANEL, LINE2, 6f, 1f));
        if (!r.optBoolean("ok", false)) {
            TextView e = tv("搜索失败：" + errText(r), 13f, RED, false);
            card.addView(e);
        } else {
            JSONObject pr = r.optJSONObject("profile");
            if (pr == null) pr = new JSONObject();
            if (pr.optLong("uid", 0) <= 0) try { pr.put("uid", target); } catch (Throwable ignored) {}
            JSONObject pres = r.optJSONObject("presence");
            String rel = r.optString("relation", "none");
            final String pnick = pr.optString("nick", "UID " + target);
            String line1 = pnick + "  UID " + target + (pr.optString("faction", "").isEmpty() ? "" : " · " + pr.optString("faction", ""))
                    + (pr.optString("op", "").isEmpty() || "normal".equals(pr.optString("op", "")) ? "" : " [" + pr.optString("op", "") + "]")
                    + " · " + relText(rel);
            card.addView(tv(line1, 14f, CREAM, true));
            card.addView(tv(presenceLine(pres, pr), 12.5f, DIM, false));
            card.addView(tv("头像：" + pr.optString("avatar", "0") + badgesSuffix(pres), 12f, DIM, false));
            if (r.optBoolean("banned", false)) card.addView(tv("该用户已被封禁", 12f, RED, false));
            LinearLayout br = new LinearLayout(this);
            br.setOrientation(LinearLayout.HORIZONTAL);
            br.setPadding(0, dp(4), 0, 0);
            if ("none".equals(rel)) {
                TextView add = mkBtn("加好友");
                setWrite(add);
                add.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) { friendAction("request", target, 0, null, null); }
                });
                br.addView(add);
            }
            TextView rep = mkBtn("举报");
            setWrite(rep);
            rep.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { reportDialog(0, target); }
            });
            br.addView(rep, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
            TextView cp = mkBtn("复制UID");
            cp.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { copyText("UID", String.valueOf(target)); }
            });
            br.addView(cp, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
            card.addView(br);
        }
        TextView close = mkBtn("收起");
        close.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { friendsSearchBox.removeAllViews(); }
        });
        card.addView(close, mlp(dp(90), WRAP, 0f, 0, 6, 0, 0));
        friendsSearchBox.addView(card, mlp(MATCH, WRAP, 0f, 0, 0, 0, 4));
    }

    private static String relText(String rel) {
        if ("friend".equals(rel)) return "已是好友";
        if ("pending_in".equals(rel)) return "对方已申请（在下方请求列表处理）";
        if ("pending_out".equals(rel)) return "已发送申请";
        return "无关系";
    }

    private void fetchFriends(final boolean force) {
        if (friendsFetching) return;
        long now = System.currentTimeMillis();
        if (!force && now - lastFriendsAt < 3000) return;
        friendsFetching = true;
        lastFriendsAt = now;
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.socialFriends(); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                friendsFetching = false;
                if (!r.optBoolean("ok", false)) {
                    friendsError = errText(r);
                    if (tab == TAB_FRIENDS) renderFriends();
                    return;
                }
                friendsError = "";
                friendsData = r;
                syncFriendsCounts(r);
                if (tab == TAB_FRIENDS) renderFriends();
                renderSquadInfo(false);
                updateTabs();
            }
        });
    }

    private void syncFriendsCounts(JSONObject r) {
        if (r == null) return;
        friendsCount = r.optInt("friendCount", friendsCount);
        friendGateMin = r.optInt("friendGateMin", friendGateMin);
        canUseFriendsVisibility = r.optBoolean("canUseFriendsVisibility", canUseFriendsVisibility);
    }

    private String friendsSig() {
        return (friendsData == null ? "" : friendsData.toString()) + "|" + reqSig + "|" + readOnly() + "|" + friendsError;
    }

    private void renderFriends() {
        if (!friendsBuilt || friendsBox == null) return;
        String sig = friendsSig();
        if (sig.equals(friendsRenderSig)) return;
        friendsRenderSig = sig;
        int sy = friendsScroll == null ? 0 : friendsScroll.getScrollY();
        friendsHead.setText("好友 " + friendsCount + " / 可见性门槛 " + friendGateMin
                + (canUseFriendsVisibility ? " · 已解锁仅好友可见" : " · 好友数达标后可用仅好友可见"));
        friendsBox.removeAllViews();
        JSONObject req = chooseRequests();
        JSONArray inc = req == null ? null : req.optJSONArray("incoming");
        JSONArray out = req == null ? null : req.optJSONArray("outgoing");
        int incN = inc == null ? 0 : inc.length(), outN = out == null ? 0 : out.length();
        if (incN + outN > 0) {
            friendsBox.addView(sectionTitle("待处理的好友申请"));
            if (inc != null) for (int i = 0; i < inc.length(); i++) {
                final JSONObject rq = inc.optJSONObject(i);
                if (rq == null) continue;
                final long rid = rq.optLong("id", 0);
                JSONObject pr = rq.optJSONObject("profile");
                final long fuid = rq.optLong("fromUid", pr != null ? pr.optLong("uid", 0) : 0);
                String fn = pr != null ? pr.optString("nick", "") : "";
                if (fn.isEmpty()) fn = "UID " + fuid;
                LinearLayout row = friendRowShell();
                row.addView(tv(fn + "（UID " + fuid + "）想加你为好友", 13f, CREAM, true));
                LinearLayout br = buttonRow();
                TextView ok = mkBtn("同意"); setWrite(ok);
                ok.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) { friendAction("accept", 0, rid, null, null); }
                });
                TextView no = mkBtn("拒绝"); setWrite(no);
                no.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) { friendAction("reject", 0, rid, null, null); }
                });
                br.addView(ok);
                br.addView(no, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
                row.addView(br);
                friendsBox.addView(row, mlp(MATCH, WRAP, 0f, 0, 0, 0, 5));
            }
            if (out != null) for (int i = 0; i < out.length(); i++) {
                final JSONObject rq = out.optJSONObject(i);
                if (rq == null) continue;
                final long rid = rq.optLong("id", 0);
                JSONObject pr = rq.optJSONObject("profile");
                final long tuid = rq.optLong("toUid", pr != null ? pr.optLong("uid", 0) : 0);
                String fn = pr != null ? pr.optString("nick", "") : "";
                if (fn.isEmpty()) fn = "UID " + tuid;
                LinearLayout row = friendRowShell();
                row.addView(tv(fn + "（UID " + tuid + "）· 已发送申请", 13f, DIM, false));
                LinearLayout br = buttonRow();
                TextView cancel = mkBtn("取消申请"); setWrite(cancel);
                cancel.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) { friendAction("cancel", 0, rid, null, null); }
                });
                br.addView(cancel);
                row.addView(br);
                friendsBox.addView(row, mlp(MATCH, WRAP, 0f, 0, 0, 0, 5));
            }
        }
        friendsBox.addView(sectionTitle("好友列表"));
        if (friendsData == null) {
            if (!friendsError.isEmpty()) {
                friendsBox.addView(tv("加载好友失败：" + friendsError, 13f, RED, false));
                TextView rt = mkBtn("重试");
                rt.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { fetchFriends(true); } });
                friendsBox.addView(rt, mlp(dp(90), WRAP, 0f, 0, 4, 0, 6));
            } else {
                friendsBox.addView(tv("正在加载好友…", 13f, DIM, false));
                fetchFriends(false);
            }
        } else {
            JSONArray fs = friendsData.optJSONArray("friends");
            if (fs == null || fs.length() == 0) {
                friendsBox.addView(tv("还没有好友，搜索 UID 或在「众生相」里加好友吧", 13f, DIM, false));
            } else for (int i = 0; i < fs.length(); i++) {
                JSONObject f = fs.optJSONObject(i);
                if (f == null) continue;
                final long fuid = f.optLong("uid", 0);
                final String fn = f.optString("nick", "UID " + fuid);
                final JSONObject pres = f.optJSONObject("presence");
                LinearLayout row = friendRowShell();
                LinearLayout l1 = new LinearLayout(this);
                l1.setOrientation(LinearLayout.HORIZONTAL);
                l1.setGravity(Gravity.CENTER_VERTICAL);
                l1.addView(avatarView(f.optString("avatar", "0")));
                int dmu = dmUnreadOf(fuid);
                TextView nm = tv(fn + (dmu > 0 ? " (" + dmu + ")" : ""), 14f, dmu > 0 ? YELLOW : SKY, true);
                nm.setPadding(dp(8), 0, dp(8), 0);
                nm.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) { openDm(fuid, fn); }
                });
                l1.addView(nm);
                StringBuilder meta = new StringBuilder("UID ").append(fuid);
                String fac = f.optString("faction", "");
                if (!fac.isEmpty()) meta.append(" · ").append(fac);
                String op = f.optString("op", "");
                if (!op.isEmpty() && !"normal".equals(op)) meta.append(" [").append(op).append("]");
                l1.addView(tv(meta.toString(), 12f, DIM, false));
                row.addView(l1);
                row.addView(tv(presenceLine(pres, f) + badgesSuffix(pres), 12.5f, CREAM, false));
                LinearLayout br = buttonRow();
                TextView dm = mkBtn("私聊"); setWrite(dm);
                dm.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) { openDm(fuid, fn); }
                });
                TextView rm = mkBtn("删除好友"); setWrite(rm);
                rm.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) { friendAction("remove", fuid, 0, "确定删除好友 " + fn + " ？", null); }
                });
                TextView blk = mkBtn("屏蔽"); setWrite(blk);
                blk.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) { friendAction("block", fuid, 0, "确定屏蔽 " + fn + " ？屏蔽后互相不可见并解除好友关系", null); }
                });
                br.addView(dm);
                br.addView(rm, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
                br.addView(blk, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
                row.addView(br);
                friendsBox.addView(row, mlp(MATCH, WRAP, 0f, 0, 0, 0, 5));
            }
            JSONArray blocked = friendsData.optJSONArray("blocked");
            if (blocked != null && blocked.length() > 0) {
                friendsBox.addView(sectionTitle("已屏蔽"));
                for (int i = 0; i < blocked.length(); i++) {
                    JSONObject b = blocked.optJSONObject(i);
                    if (b == null) continue;
                    final long buid = b.optLong("uid", 0);
                    String bn = b.optString("nick", "UID " + buid);
                    LinearLayout row = friendRowShell();
                    row.addView(tv(bn + "  UID " + buid, 13f, DIM, false));
                    LinearLayout br = buttonRow();
                    TextView un = mkBtn("解除屏蔽"); setWrite(un);
                    un.setOnClickListener(new View.OnClickListener() {
                        @Override public void onClick(View v) { friendAction("unblock", buid, 0, null, null); }
                    });
                    br.addView(un);
                    row.addView(br);
                    friendsBox.addView(row, mlp(MATCH, WRAP, 0f, 0, 0, 0, 5));
                }
            }
        }
        applyReadOnly();
        if (friendsScroll != null) {
            final int fy = sy;
            friendsScroll.post(new Runnable() { @Override public void run() { try { friendsScroll.scrollTo(0, fy); } catch (Throwable ignored) {} } });
        }
    }

    private TextView sectionTitle(String title) {
        TextView t = tv(title, 14f, MINT, true);
        t.setPadding(0, dp(6), 0, dp(3));
        return t;
    }

    private LinearLayout friendRowShell() {
        LinearLayout row = new LinearLayout(this);
        row.setOrientation(LinearLayout.VERTICAL);
        row.setPadding(dp(8), dp(5), dp(8), dp(5));
        row.setBackground(round(PANEL, LINE, 6f, 1f));
        return row;
    }

    private LinearLayout buttonRow() {
        LinearLayout br = new LinearLayout(this);
        br.setOrientation(LinearLayout.HORIZONTAL);
        br.setPadding(0, dp(4), 0, 0);
        return br;
    }

    private View avatarView(String avatar) {
        String av = avatar == null || avatar.isEmpty() ? "0" : avatar;
        TextView t = tv(av.length() > 3 ? av.substring(0, 3) : av, 12f, BG, true);
        t.setGravity(Gravity.CENTER);
        int[] pal = {MINT, SKY, AMBER, LIME, VIOLET, 0xFFFF9BC8, YELLOW, ORANGE};
        int col = pal[Math.abs(av.hashCode()) % pal.length];
        t.setBackground(round(col, col, 8f, 0f));
        t.setLayoutParams(new LinearLayout.LayoutParams(dp(32), dp(32)));
        return t;
    }

    private int dmUnreadOf(long fuid) {
        if (unread == null) return 0;
        JSONObject dm = unread.optJSONObject("dm");
        if (dm == null) return 0;
        return Math.max(0, dm.optInt(String.valueOf(fuid), 0));
    }

    private void friendAction(final String action, final long targetUid, final long reqId, String confirmMsg, final Runnable after) {
        if (!canWrite()) return;
        if (confirmMsg != null) {
            confirm("好友操作", confirmMsg, new Runnable() {
                @Override public void run() { doFriendAction(action, targetUid, reqId, after); }
            });
        } else doFriendAction(action, targetUid, reqId, after);
    }

    private void doFriendAction(final String action, final long targetUid, final long reqId, final Runnable after) {
        if (!canWrite()) return;
        final JSONObject body = new JSONObject();
        try {
            body.put("action", action);
            if (targetUid > 0) body.put("uid", targetUid);
            if (reqId > 0) body.put("id", reqId);
        } catch (Throwable ignored) {}
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.socialFriendAction(body); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                if (!r.optBoolean("ok", false)) { toast(errText(r)); return; }
                JSONObject f = r.optJSONObject("friends");
                if (f != null) { friendsData = f; syncFriendsCounts(f); }
                friendsRenderSig = "";
                if (("remove".equals(action) || "block".equals(action)) && dmOpen && targetUid == dmPeer) closeDm();
                if (friendsSearchBox != null) friendsSearchBox.removeAllViews();
                if (tab == TAB_FRIENDS) renderFriends();
                renderSquadInfo(false);
                updateTabs();
                pollOnce();
                fetchFriends(true);
                if (after != null) after.run();
            }
        });
    }

    // ---- 私聊覆盖层
    private void openDm(final long peerUid, String peerNick) {
        if (peerUid <= 0 || String.valueOf(peerUid).equals(uid)) return;
        closeDm();
        dmPeer = peerUid;
        dmNick = peerNick == null || peerNick.isEmpty() ? ("UID " + peerUid) : peerNick;
        final ChatState cs = dmState(peerUid);
        cs.renderedSig = null;
        LinearLayout ov = new LinearLayout(this);
        ov.setOrientation(LinearLayout.VERTICAL);
        ov.setBackgroundColor(BG);
        ov.setClickable(true);
        // 顶栏
        LinearLayout head = new LinearLayout(this);
        head.setOrientation(LinearLayout.HORIZONTAL);
        head.setGravity(Gravity.CENTER_VERTICAL);
        head.setBackgroundColor(PANEL);
        head.setPadding(dp(8), dp(6), dp(8), dp(6));
        TextView back = mkBtn("← 返回");
        back.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { closeDm(); } });
        head.addView(back);
        TextView title = tv("私聊 · " + dmNick + "（UID " + peerUid + "）", 15f, CREAM, true);
        title.setPadding(dp(10), 0, dp(8), 0);
        head.addView(title, new LinearLayout.LayoutParams(0, WRAP, 1f));
        TextView rm = mkBtn("删除好友"); setWrite(rm);
        rm.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { friendAction("remove", peerUid, 0, "确定删除好友 " + dmNick + " ？", null); }
        });
        head.addView(rm);
        TextView blk = mkBtn("屏蔽"); setWrite(blk);
        blk.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { friendAction("block", peerUid, 0, "确定屏蔽 " + dmNick + " ？屏蔽后互相不可见并解除好友关系", null); }
        });
        head.addView(blk, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
        ov.addView(head, new LinearLayout.LayoutParams(MATCH, WRAP));
        // 消息区
        dmScroll = new ScrollView(this);
        dmScroll.setLayoutParams(new LinearLayout.LayoutParams(MATCH, 0, 1f));
        dmScroll.setFillViewport(true);
        dmMsgBox = new LinearLayout(this);
        dmMsgBox.setOrientation(LinearLayout.VERTICAL);
        dmMsgBox.setPadding(dp(8), dp(4), dp(8), dp(4));
        dmScroll.addView(dmMsgBox, new ScrollView.LayoutParams(MATCH, WRAP));
        ov.addView(dmScroll);
        dmHint = tv("", 12f, DIM, false);
        dmHint.setPadding(dp(10), dp(2), dp(10), 0);
        ov.addView(dmHint);
        LinearLayout ir = new LinearLayout(this);
        ir.setOrientation(LinearLayout.HORIZONTAL);
        ir.setGravity(Gravity.CENTER_VERTICAL);
        ir.setPadding(dp(8), dp(4), dp(8), dp(8));
        dmInput = mkInput("私聊 " + dmNick + "…");
        dmInput.setLayoutParams(new LinearLayout.LayoutParams(0, WRAP, 1f));
        dmSendBtn = mkPrimaryBtn("发送");
        dmSendBtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { sendChatMessage("dm", peerUid, dmState(peerUid), dmInput, dmHint, dmSendBtn); }
        });
        ir.addView(dmInput);
        ir.addView(dmSendBtn, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
        ov.addView(ir, new LinearLayout.LayoutParams(MATCH, WRAP));
        dmOverlay = ov;
        dmOpen = true;
        root.addView(ov, new FrameLayout.LayoutParams(MATCH, MATCH));
        renderChatList(cs, dmMsgBox, dmScroll, "还没有聊天记录，打个招呼吧", "dm", peerUid, true);
        updateChatEnabled();
        tickChat("dm", peerUid, cs);
    }

    private void closeDm() {
        if (dmOverlay != null) {
            try { root.removeView(dmOverlay); } catch (Throwable ignored) {}
        }
        dmOverlay = null;
        dmOpen = false;
        dmPeer = 0;
        dmNick = "";
        dmInput = null;
        dmSendBtn = null;
        dmHint = null;
        dmScroll = null;
        dmMsgBox = null;
        if (tab == TAB_FRIENDS) fetchFriends(true);
    }

    // ---- 众生相
    private void ensureRosterPanel() {
        if (rosterBuilt) return;
        rosterBuilt = true;
        LinearLayout p = new LinearLayout(this);
        p.setOrientation(LinearLayout.VERTICAL);
        LinearLayout srow = new LinearLayout(this);
        srow.setOrientation(LinearLayout.HORIZONTAL);
        srow.setGravity(Gravity.CENTER_VERTICAL);
        srow.setPadding(dp(10), dp(6), dp(10), dp(4));
        rosterSearchInput = mkInput("搜索 UID / 昵称");
        rosterSearchInput.setLayoutParams(new LinearLayout.LayoutParams(0, WRAP, 1f));
        srow.addView(rosterSearchInput);
        TextView sbtn = mkBtn("搜索");
        sbtn.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) {
                rosterQ = rosterSearchInput.getText().toString().trim();
                loadRoster(1);
            }
        });
        srow.addView(sbtn, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
        TextView rf = mkBtn("刷新");
        rf.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { loadRoster(rosterPage); } });
        srow.addView(rf, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
        p.addView(srow, new LinearLayout.LayoutParams(MATCH, WRAP));
        LinearLayout prow = new LinearLayout(this);
        prow.setOrientation(LinearLayout.HORIZONTAL);
        prow.setGravity(Gravity.CENTER_VERTICAL);
        prow.setPadding(dp(10), dp(2), dp(10), dp(4));
        rosterPrev = mkBtn("上一页");
        rosterPrev.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { if (rosterPage > 1) loadRoster(rosterPage - 1); }
        });
        prow.addView(rosterPrev);
        rosterPagerInfo = tv("", 13f, CREAM, false);
        rosterPagerInfo.setGravity(Gravity.CENTER);
        rosterPagerInfo.setLayoutParams(new LinearLayout.LayoutParams(0, WRAP, 1f));
        prow.addView(rosterPagerInfo);
        rosterNext = mkBtn("下一页");
        rosterNext.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { if (rosterPage < rosterPages) loadRoster(rosterPage + 1); }
        });
        prow.addView(rosterNext);
        p.addView(prow, new LinearLayout.LayoutParams(MATCH, WRAP));
        rosterScroll = new ScrollView(this);
        rosterScroll.setLayoutParams(new LinearLayout.LayoutParams(MATCH, 0, 1f));
        rosterBox = new LinearLayout(this);
        rosterBox.setOrientation(LinearLayout.VERTICAL);
        rosterBox.setPadding(dp(10), dp(2), dp(10), dp(8));
        rosterScroll.addView(rosterBox, new ScrollView.LayoutParams(MATCH, WRAP));
        p.addView(rosterScroll);
        panels[TAB_ROSTER] = p;
    }

    private void loadRoster(final int page) {
        if (!rosterBuilt) return;
        final int pg = Math.max(1, page);
        rosterBox.removeAllViews();
        rosterBox.addView(tv("正在加载众生相…", 13f, DIM, false));
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.socialRoster(pg, rosterQ); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                if (!r.optBoolean("ok", false)) {
                    rosterBox.removeAllViews();
                    TextView e = tv("加载失败：" + errText(r), 13f, RED, false);
                    rosterBox.addView(e);
                    TextView rt = mkBtn("重试");
                    rt.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { loadRoster(pg); } });
                    rosterBox.addView(rt, mlp(dp(90), WRAP, 0f, 0, 6, 0, 0));
                    rosterLoaded = true;
                    return;
                }
                rosterLoaded = true;
                rosterData = r;
                rosterPage = Math.max(1, r.optInt("page", pg));
                rosterPages = Math.max(rosterPage, r.optInt("pages", 1));
                rosterTotal = r.optInt("total", -1);
                renderRoster();
            }
        });
    }

    private void renderRoster() {
        if (!rosterBuilt || rosterBox == null) return;
        rosterBox.removeAllViews();
        JSONArray items = rosterData == null ? null : rosterData.optJSONArray("items");
        if (items == null && rosterData != null) items = rosterData.optJSONArray("list");
        if (rosterData == null) items = null;
        int n = items == null ? 0 : items.length();
        rosterPagerInfo.setText("第 " + rosterPage + " / " + rosterPages + " 页 · 共 " + (rosterTotal >= 0 ? rosterTotal : n) + " 人"
                + (rosterQ.isEmpty() ? "" : " · 搜索：" + rosterQ));
        rosterPrev.setEnabled(rosterPage > 1);
        rosterPrev.setAlpha(rosterPage > 1 ? 1f : 0.4f);
        rosterNext.setEnabled(rosterPage < rosterPages);
        rosterNext.setAlpha(rosterPage < rosterPages ? 1f : 0.4f);
        if (n == 0) {
            TextView e = tv(rosterQ.isEmpty() ? "暂无数据" : "没有找到匹配的用户", 13f, DIM, false);
            e.setPadding(0, dp(8), 0, 0);
            rosterBox.addView(e);
            return;
        }
        for (int i = 0; i < n; i++) {
            JSONObject it = items.optJSONObject(i);
            if (it == null) continue;
            final long ruid = it.optLong("uid", 0);
            final String rnick = it.optString("nick", "UID " + ruid);
            JSONObject pres = it.optJSONObject("presence");
            if (pres == null) pres = it;
            LinearLayout row = new LinearLayout(this);
            row.setOrientation(LinearLayout.HORIZONTAL);
            row.setGravity(Gravity.CENTER_VERTICAL);
            row.setPadding(dp(8), dp(5), dp(8), dp(5));
            row.setBackground(round(PANEL, LINE, 6f, 1f));
            row.addView(avatarView(it.optString("avatar", "0")));
            LinearLayout col = new LinearLayout(this);
            col.setOrientation(LinearLayout.VERTICAL);
            col.setPadding(dp(8), 0, dp(6), 0);
            col.setLayoutParams(new LinearLayout.LayoutParams(0, WRAP, 1f));
            StringBuilder l1 = new StringBuilder();
            l1.append(rnick).append("  UID ").append(ruid);
            String fac = it.optString("faction", "");
            if (!fac.isEmpty()) l1.append(" · ").append(fac);
            String op = it.optString("op", "");
            if (!op.isEmpty() && !"normal".equals(op)) l1.append(" [").append(op).append("]");
            if (String.valueOf(ruid).equals(uid)) l1.append("（我）");
            col.addView(tv(l1.toString(), 14f, String.valueOf(ruid).equals(uid) ? MINT : CREAM, true));
            col.addView(tv(presenceLine(pres, it) + badgesSuffix(pres), 12.5f, DIM, false));
            row.addView(col);
            if (ruid > 0 && !String.valueOf(ruid).equals(uid)) {
                TextView add = mkBtn("加好友"); setWrite(add);
                add.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) { friendAction("request", ruid, 0, null, null); }
                });
                TextView rep = mkBtn("举报"); setWrite(rep);
                rep.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) { reportDialog(0, ruid); }
                });
                TextView cp = mkBtn("复制UID");
                cp.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) { copyText("UID", String.valueOf(ruid)); }
                });
                row.addView(add);
                row.addView(rep, mlp(WRAP, WRAP, 0f, 4, 0, 0, 0));
                row.addView(cp, mlp(WRAP, WRAP, 0f, 4, 0, 0, 0));
            }
            rosterBox.addView(row, mlp(MATCH, WRAP, 0f, 0, 0, 0, 5));
        }
    }

    // ---- 我的
    private void ensureMePanel() {
        if (meBuilt) return;
        meBuilt = true;
        meScroll = new ScrollView(this);
        meScroll.setLayoutParams(new LinearLayout.LayoutParams(MATCH, MATCH));
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(12), dp(8), dp(12), dp(12));
        // 资料卡
        box.addView(sectionTitle("我的资料"));
        meUidView = tv("UID：-", 13f, CREAM, false);
        LinearLayout uidRow = new LinearLayout(this);
        uidRow.setOrientation(LinearLayout.HORIZONTAL);
        uidRow.setGravity(Gravity.CENTER_VERTICAL);
        meUidView.setLayoutParams(new LinearLayout.LayoutParams(0, WRAP, 1f));
        uidRow.addView(meUidView);
        TextView copyUid = mkBtn("复制 UID");
        copyUid.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { if (!uid.isEmpty()) copyText("UID", uid); }
        });
        uidRow.addView(copyUid);
        box.addView(uidRow, mlp(MATCH, WRAP, 0f, 0, 2, 0, 5));
        box.addView(tv("昵称（1-20 字）", 12.5f, DIM, false));
        meNick = mkInput("昵称");
        meNick.setFilters(new InputFilter[]{new InputFilter.LengthFilter(20)});
        box.addView(meNick, mlp(MATCH, WRAP, 0f, 0, 2, 0, 5));
        box.addView(tv("头像（预设 0-15）", 12.5f, DIM, false));
        HorizontalScrollView ahs = new HorizontalScrollView(this);
        LinearLayout avRow = new LinearLayout(this);
        avRow.setOrientation(LinearLayout.HORIZONTAL);
        avRow.setPadding(0, dp(3), 0, dp(5));
        for (int i = 0; i < AVATAR_COUNT; i++) {
            final String aid = String.valueOf(i);
            TextView b = tv(aid, 13f, CREAM, true);
            b.setGravity(Gravity.CENTER);
            b.setPadding(dp(9), dp(6), dp(9), dp(6));
            b.setBackground(round(PANEL2, LINE2, 7f, 1f));
            b.setClickable(true);
            b.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { meAvatar = aid; updateMeAvatars(); }
            });
            meAvatarBtns[i] = b;
            avRow.addView(b, mlp(WRAP, WRAP, 0f, 0, 0, 5, 0));
        }
        ahs.addView(avRow);
        box.addView(ahs);
        box.addView(tv("阵营", 12.5f, DIM, false));
        meFactionSpin = new Spinner(this);
        meFactionSpin.setBackground(round(PANEL2, LINE2, 6f, 1f));
        meFactions.clear();
        meFactions.add("未选择");
        ArrayAdapter<String> fa = new ArrayAdapter<String>(this, android.R.layout.simple_spinner_item, meFactions);
        fa.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
        meFactionSpin.setAdapter(fa);
        meFactionSpin.setOnItemSelectedListener(new AdapterView.OnItemSelectedListener() {
            @Override public void onItemSelected(AdapterView<?> parent, View view, int position, long id) {
                if (!syncingMe) meFactionSel = position;
            }
            @Override public void onNothingSelected(AdapterView<?> parent) {}
        });
        box.addView(meFactionSpin, mlp(dp(220), WRAP, 0f, 0, 2, 0, 6));
        box.addView(tv("可见性", 12.5f, DIM, false));
        LinearLayout visRow = new LinearLayout(this);
        visRow.setOrientation(LinearLayout.HORIZONTAL);
        visRow.setPadding(0, dp(3), 0, dp(2));
        meVisAll = mkBtn("全部可见");
        meVisAll.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { meVisibility = "all"; updateMeVisibility(); }
        });
        meVisFriends = mkBtn("仅好友可见");
        meVisFriends.setOnClickListener(new View.OnClickListener() {
            @Override public void onClick(View v) { meVisibility = "friends"; updateMeVisibility(); }
        });
        visRow.addView(meVisAll);
        visRow.addView(meVisFriends, mlp(WRAP, WRAP, 0f, 8, 0, 0, 0));
        box.addView(visRow);
        meVisHint = tv("", 12f, DIM, false);
        box.addView(meVisHint, mlp(MATCH, WRAP, 0f, 0, 0, 0, 5));
        meShareFriends = new Switch(this);
        meShareFriends.setText("对好友共享位置");
        meShareFriends.setTextColor(CREAM);
        meShareFriends.setTextSize(13f);
        box.addView(meShareFriends);
        meShareSquad = new Switch(this);
        meShareSquad.setText("对小队共享位置");
        meShareSquad.setTextColor(CREAM);
        meShareSquad.setTextSize(13f);
        box.addView(meShareSquad, mlp(WRAP, WRAP, 0f, 0, 2, 0, 4));
        meSaveBtn = mkPrimaryBtn("保存资料");
        meSaveBtn.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { saveProfile(); } });
        box.addView(meSaveBtn, mlp(dp(140), WRAP, 0f, 0, 2, 0, 3));
        meProfileHint = tv("", 12.5f, RED, false);
        box.addView(meProfileHint, mlp(MATCH, WRAP, 0f, 0, 0, 0, 6));
        // 设置
        box.addView(sectionTitle("设置"));
        meVoicePrompt = new Switch(this);
        meVoicePrompt.setText("语音提示（由桥接播报）");
        meVoicePrompt.setTextColor(CREAM);
        meVoicePrompt.setTextSize(13f);
        meVoicePrompt.setOnCheckedChangeListener(new android.widget.CompoundButton.OnCheckedChangeListener() {
            @Override public void onCheckedChanged(android.widget.CompoundButton buttonView, boolean isChecked) {
                if (syncingMe) return;
                saveSetting("voicePrompt", isChecked);
            }
        });
        box.addView(meVoicePrompt);
        meAutoLoc = new Switch(this);
        meAutoLoc.setText("自动位置上报");
        meAutoLoc.setTextColor(CREAM);
        meAutoLoc.setTextSize(13f);
        meAutoLoc.setOnCheckedChangeListener(new android.widget.CompoundButton.OnCheckedChangeListener() {
            @Override public void onCheckedChanged(android.widget.CompoundButton buttonView, boolean isChecked) {
                if (syncingMe) return;
                saveSetting("autoLoc", isChecked);
            }
        });
        box.addView(meAutoLoc, mlp(WRAP, WRAP, 0f, 0, 2, 0, 3));
        meSetHint = tv("", 12.5f, DIM, false);
        box.addView(meSetHint, mlp(MATCH, WRAP, 0f, 0, 0, 0, 6));
        // 手动位置
        box.addView(sectionTitle("手动位置（可选，手填优先于自动）"));
        meInGame = new CheckBox(this);
        meInGame.setText("联机中（inGame）");
        meInGame.setTextColor(CREAM);
        meInGame.setTextSize(13f);
        box.addView(meInGame);
        LinearLayout locRow = new LinearLayout(this);
        locRow.setOrientation(LinearLayout.HORIZONTAL);
        locRow.setGravity(Gravity.CENTER_VERTICAL);
        meServer = mkInput("服务器 gameServer");
        meServer.setLayoutParams(new LinearLayout.LayoutParams(0, WRAP, 1.2f));
        meSysId = mkInput("星系ID"); meSysId.setInputType(InputType.TYPE_CLASS_NUMBER);
        meSysId.setLayoutParams(new LinearLayout.LayoutParams(0, WRAP, 0.8f));
        mePlanetId = mkInput("星球ID"); mePlanetId.setInputType(InputType.TYPE_CLASS_NUMBER);
        mePlanetId.setLayoutParams(new LinearLayout.LayoutParams(0, WRAP, 0.8f));
        locRow.addView(meServer);
        locRow.addView(meSysId, mlp(0, WRAP, 0.8f, 5, 0, 0, 0));
        locRow.addView(mePlanetId, mlp(0, WRAP, 0.8f, 5, 0, 0, 0));
        box.addView(locRow, mlp(MATCH, WRAP, 0f, 0, 4, 0, 4));
        LinearLayout locBtns = new LinearLayout(this);
        locBtns.setOrientation(LinearLayout.HORIZONTAL);
        meLocSubmit = mkBtn("上报位置");
        meLocSubmit.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { submitManualLoc(false); } });
        meLocClear = mkBtn("清除手填（恢复自动）");
        meLocClear.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { submitManualLoc(true); } });
        locBtns.addView(meLocSubmit);
        locBtns.addView(meLocClear, mlp(WRAP, WRAP, 0f, 8, 0, 0, 0));
        box.addView(locBtns);
        meLocHint = tv("", 12.5f, DIM, false);
        box.addView(meLocHint, mlp(MATCH, WRAP, 0f, 0, 2, 0, 6));
        // 条款/隐私
        box.addView(sectionTitle("条款与隐私"));
        LinearLayout docRow = new LinearLayout(this);
        docRow.setOrientation(LinearLayout.HORIZONTAL);
        TextView tbtn = mkBtn("查看用户协议");
        tbtn.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { showDoc("用户协议", terms); } });
        TextView pbtn = mkBtn("查看隐私政策");
        pbtn.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { showDoc("隐私政策", privacy); } });
        docRow.addView(tbtn);
        docRow.addView(pbtn, mlp(WRAP, WRAP, 0f, 8, 0, 0, 0));
        box.addView(docRow, mlp(MATCH, WRAP, 0f, 0, 2, 0, 6));
        // 调试（仅测试模式：关于页连点版本号 5 下解锁后才显示）
        if (testMode) {
            box.addView(sectionTitle("调试（社交连接状态 / 最近错误）"));
            meDebugText = tv("", 12f, CREAM, false);
            meDebugText.setTypeface(Typeface.MONOSPACE);
            meDebugText.setBackground(round(PANEL, LINE, 6f, 1f));
            meDebugText.setPadding(dp(8), dp(6), dp(8), dp(6));
            meDebugText.setTextIsSelectable(true);
            box.addView(meDebugText, mlp(MATCH, WRAP, 0f, 0, 2, 0, 4));
            LinearLayout dbgRow = new LinearLayout(this);
            dbgRow.setOrientation(LinearLayout.HORIZONTAL);
            TextView dref = mkBtn("刷新调试");
            dref.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { updateDebugText(); loadDebug(); toast("已刷新调试信息"); }
            });
            TextView dtest = mkBtn("测社交连接");
            dtest.setOnClickListener(new View.OnClickListener() { @Override public void onClick(View v) { testSocialConn(); } });
            dbgRow.addView(dref);
            dbgRow.addView(dtest, mlp(WRAP, WRAP, 0f, 8, 0, 0, 0));
            box.addView(dbgRow, mlp(MATCH, WRAP, 0f, 0, 2, 0, 8));
        }
        meScroll.addView(box, new ScrollView.LayoutParams(MATCH, WRAP));
        panels[TAB_ME] = meScroll;
        applyMeReadOnly();
    }

    private void updateMeAvatars() {
        for (int i = 0; i < AVATAR_COUNT; i++) {
            TextView b = meAvatarBtns[i];
            if (b == null) continue;
            boolean on = String.valueOf(i).equals(meAvatar);
            b.setTextColor(on ? BG : CREAM);
            b.setBackground(round(on ? MINT : PANEL2, on ? MINT : LINE2, 7f, 1f));
        }
    }

    private void updateMeVisibility() {
        boolean all = !"friends".equals(meVisibility);
        meVisAll.setTextColor(all ? BG : CREAM);
        meVisAll.setBackground(round(all ? MINT : PANEL2, all ? MINT : LINE2, 8f, 1f));
        meVisFriends.setTextColor(!all ? BG : CREAM);
        meVisFriends.setBackground(round(!all ? MINT : PANEL2, !all ? MINT : LINE2, 8f, 1f));
    }

    private void syncMeSettings() {
        if (!meBuilt || meVoicePrompt == null) return;
        syncingMe = true;
        try {
            if (meVoicePrompt.isChecked() != voicePrompt) meVoicePrompt.setChecked(voicePrompt);
            if (meAutoLoc.isChecked() != autoLoc) meAutoLoc.setChecked(autoLoc);
        } finally { syncingMe = false; }
        if (meUidView != null) meUidView.setText("UID：" + (uid.isEmpty() ? "-" : uid) + "   昵称：" + (nick.isEmpty() ? "-" : nick)
                + "   好友：" + friendsCount + " / 门槛 " + friendGateMin);
        if (meVisHint != null) {
            meVisHint.setText("仅好友可见需要好友数 ≥ " + friendGateMin + "（当前 " + friendsCount + " 位好友）"
                    + (canUseFriendsVisibility ? " · 已达到" : " · 未达到"));
        }
    }

    private void syncMeFromSnap(boolean force) {
        if (!meBuilt || profile == null || meNick == null) return;
        String sig = profile.toString();
        boolean changed = force || !sig.equals(meProfileSig);
        if (!changed) return;
        meProfileSig = sig;
        syncingMe = true;
        try {
            if (!meNick.hasFocus() || force) meNick.setText(profile.optString("nick", ""));
            String av = profile.optString("avatar", "0");
            meAvatar = av == null || av.isEmpty() ? "0" : av;
            updateMeAvatars();
            // 阵营列表
            String fac = profile.optString("faction", "");
            List<String> want = new ArrayList<String>();
            want.add("未选择");
            if (config != null) {
                JSONArray fa = config.optJSONArray("factions");
                if (fa != null) for (int i = 0; i < fa.length(); i++) {
                    String f = fa.optString(i, "").trim();
                    if (!f.isEmpty() && !want.contains(f)) want.add(f);
                }
            }
            if (!fac.isEmpty() && !want.contains(fac)) want.add(fac);
            boolean diff = want.size() != meFactions.size();
            if (!diff) for (int i = 0; i < want.size(); i++) if (!want.get(i).equals(meFactions.get(i))) { diff = true; break; }
            if (diff) {
                meFactions.clear();
                meFactions.addAll(want);
                if (meFactionSpin != null) {
                    ArrayAdapter<String> ad = new ArrayAdapter<String>(this, android.R.layout.simple_spinner_item, meFactions);
                    ad.setDropDownViewResource(android.R.layout.simple_spinner_dropdown_item);
                    meFactionSpin.setAdapter(ad);
                }
            }
            int idx = fac.isEmpty() ? 0 : Math.max(0, meFactions.indexOf(fac));
            meFactionSel = idx;
            if (meFactionSpin != null && meFactionSpin.getSelectedItemPosition() != idx) meFactionSpin.setSelection(idx);
            meVisibility = "friends".equals(profile.optString("visibility", "all")) ? "friends" : "all";
            updateMeVisibility();
            meShareFriends.setChecked(profile.optBoolean("shareLocationFriends", true));
            meShareSquad.setChecked(profile.optBoolean("shareLocationSquad", true));
        } finally { syncingMe = false; }
    }

    private void saveProfile() {
        if (!canWrite() || profile == null || meNick == null) return;
        final JSONObject body = new JSONObject();
        try {
            String nn = meNick.getText().toString().trim();
            String oldNick = profile.optString("nick", "");
            if (!nn.equals(oldNick)) {
                int cps = nn.codePointCount(0, nn.length());
                if (cps < 1 || cps > 20) { meProfileHint.setTextColor(RED); meProfileHint.setText("昵称需 1-20 个字"); return; }
                body.put("nickname", nn);
            }
            if (!meAvatar.equals(profile.optString("avatar", "0"))) body.put("avatar", meAvatar);
            String fac = meFactionSel <= 0 || meFactionSel - 1 >= meFactions.size() ? "" : meFactions.get(meFactionSel - 1);
            if (!fac.equals(profile.optString("faction", ""))) body.put("faction", fac);
            if (!meVisibility.equals(profile.optString("visibility", "all"))) body.put("visibility", meVisibility);
            if (meShareFriends.isChecked() != profile.optBoolean("shareLocationFriends", true)) body.put("shareLocationFriends", meShareFriends.isChecked());
            if (meShareSquad.isChecked() != profile.optBoolean("shareLocationSquad", true)) body.put("shareLocationSquad", meShareSquad.isChecked());
        } catch (Throwable ignored) {}
        if (body.length() == 0) { meProfileHint.setTextColor(DIM); meProfileHint.setText("资料没有改动"); return; }
        meProfileHint.setTextColor(DIM);
        meProfileHint.setText("正在保存…");
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.socialPatchProfile(body); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                if (!r.optBoolean("ok", false)) {
                    String err = r.optString("error", "");
                    String msg = errText(r);
                    if ("FRIEND_GATE".equals(err)) {
                        msg = "好友数不足：当前 " + r.optInt("friendCount", friendsCount) + " / 需要 " + r.optInt("min", friendGateMin);
                        if (profile != null) meVisibility = "friends".equals(profile.optString("visibility", "all")) ? "friends" : "all";
                        updateMeVisibility();
                    }
                    meProfileHint.setTextColor(RED);
                    meProfileHint.setText(msg);
                    toast(msg);
                    return;
                }
                meProfileHint.setTextColor(LIME);
                meProfileHint.setText("资料已保存");
                toast("资料已保存");
                JSONObject np = r.optJSONObject("profile");
                if (np == null) {
                    JSONObject st = r.optJSONObject("status");
                    if (st != null && st.optJSONObject("profile") != null) np = st.optJSONObject("profile");
                }
                meProfileSig = "";
                if (np != null) {
                    profile = np;
                    nick = np.optString("nick", nick);
                    syncMeFromSnap(true);
                }
                pollOnce();
            }
        });
    }

    private void saveSetting(final String key, final boolean val) {
        if (readOnly()) {
            syncingMe = true;
            try {
                if ("voicePrompt".equals(key) && meVoicePrompt != null) meVoicePrompt.setChecked(!val);
                if ("autoLoc".equals(key) && meAutoLoc != null) meAutoLoc.setChecked(!val);
            } finally { syncingMe = false; }
            toast(readOnlyReason());
            return;
        }
        final JSONObject body = new JSONObject();
        try { body.put(key, val); } catch (Throwable ignored) {}
        if (meSetHint != null) { meSetHint.setTextColor(DIM); meSetHint.setText("正在保存设置…"); }
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.socialSettings(body); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                if (!r.optBoolean("ok", false)) {
                    String e = errText(r);
                    if (meSetHint != null) { meSetHint.setTextColor(RED); meSetHint.setText(e); }
                    toast(e);
                    syncMeSettings();   // 还原开关到旧值
                    pollOnce();
                    return;
                }
                if ("voicePrompt".equals(key)) voicePrompt = val; else autoLoc = val;
                JSONObject st = r.optJSONObject("status");
                if (st != null) applySnapshot(st);
                if (meSetHint != null) { meSetHint.setTextColor(LIME); meSetHint.setText(("voicePrompt".equals(key) ? "语音提示" : "自动位置上报") + (val ? "已开启" : "已关闭")); }
                syncMeSettings();
            }
        });
    }

    private void submitManualLoc(final boolean clear) {
        if (!canWrite() || meInGame == null) return;
        final JSONObject body = new JSONObject();
        try {
            if (clear) {
                body.put("inGame", JSONObject.NULL);
                body.put("gameServer", JSONObject.NULL);
                body.put("systemId", JSONObject.NULL);
                body.put("planetId", JSONObject.NULL);
            } else {
                body.put("inGame", meInGame.isChecked());
                String srv = meServer.getText().toString().trim();
                body.put("gameServer", srv.isEmpty() ? JSONObject.NULL : srv);
                long sys = parseLong(meSysId.getText().toString(), -1);
                body.put("systemId", sys > 0 ? sys : JSONObject.NULL);
                long pl = parseLong(mePlanetId.getText().toString(), -1);
                body.put("planetId", pl > 0 ? pl : JSONObject.NULL);
            }
        } catch (Throwable ignored) {}
        meLocHint.setTextColor(DIM);
        meLocHint.setText("正在提交…");
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.socialManualLoc(body); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                if (!r.optBoolean("ok", false)) {
                    String e = errText(r);
                    meLocHint.setTextColor(RED);
                    meLocHint.setText(e);
                    toast(e);
                    return;
                }
                meLocHint.setTextColor(LIME);
                meLocHint.setText(clear ? "已清除手填位置，恢复自动上报" : "手动位置已上报");
                pollOnce();
            }
        });
    }

    private void showDoc(String title, JSONObject doc) {
        if (doc == null) { toast("条款尚未加载，请刷新"); pollOnce(); return; }
        ScrollView sv = new ScrollView(this);
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(16), dp(10), dp(16), dp(10));
        box.addView(tv(doc.optString("title", title) + "  v" + doc.optString("version", ""), 15f, MINT, true));
        TextView body = tv(doc.optString("text", ""), 13f, CREAM, false);
        body.setPadding(0, dp(6), 0, 0);
        body.setLineSpacing(dp(2), 1f);
        body.setTextIsSelectable(true);
        box.addView(body);
        sv.addView(box);
        new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle(title).setView(sv).setPositiveButton("关闭", null).show();
    }

    private String debugLocalText() {
        StringBuilder sb = new StringBuilder();
        sb.append("版本：星盒 ").append(BuildInfo.VERSION).append(" (").append(BuildInfo.BUILD_DETAIL).append(")");
        sb.append("\n社交状态：").append(connStateText()).append(" · state=").append(stateStr).append(" · wsConnected=").append(wsConnected);
        sb.append("\nUID：").append(uid.isEmpty() ? "-" : uid).append(" · 昵称：").append(nick.isEmpty() ? "-" : nick);
        sb.append("\n重连次数：").append(reconnectCount).append(" · lastFrameAt：").append(fmtTime(lastFrameAt));
        sb.append("\nlastError：").append(lastError == null || lastError.isEmpty() ? "无" : SafeText.noIp(lastError));
        sb.append("\n未读：世界 ").append(unreadWorld).append(" · 小队 ").append(unreadSquad).append(" · 私聊 ").append(dmTotalUnread);
        sb.append("\n在线 ").append(onlineCount).append(" · 联机 ").append(inGameCount).append(" · 好友 ").append(friendsCount)
                .append(" · 封禁=").append(banActive).append(" · 维护=").append(maintenance);
        if (localStore != null) sb.append("\n本地库：").append(localStore.optLong("bytes", 0)).append(" 字节 / 上限 ")
                .append(localStore.optInt("limitMB", 0)).append("MB · 消息 ").append(localStore.optInt("messages", 0));
        sb.append("\n最近快照：").append(fmtTime(lastSnapAt)).append(lastSnapError.isEmpty() ? "" : " · 错误：" + SafeText.noIp(lastSnapError));
        sb.append("\nlastLocAt：").append(fmtTime(lastLocAt));
        return sb.toString();
    }

    private void updateDebugText() {
        if (meDebugText == null) return;
        meDebugText.setText(debugLocalText() + (meDebugRemote.isEmpty() ? "" : "\n" + meDebugRemote));
    }

    private void loadDebug() {
        if (meDebugText == null) return;
        updateDebugText();
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.debugStatus(); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                StringBuilder sb = new StringBuilder();
                if (r.optBoolean("ok", false)) {
                    JSONObject soc = r.optJSONObject("social");
                    if (soc != null) sb.append("桥接 social：").append(soc.toString());
                    JSONArray logs = r.optJSONArray("logs");
                    if (logs == null) logs = r.optJSONArray("recentLogs");
                    if (logs == null) logs = r.optJSONArray("recent");
                    List<String> lines = new ArrayList<String>();
                    if (logs != null) {
                        for (int i = logs.length() - 1; i >= 0 && lines.size() < 14; i--) {
                            JSONObject e = logs.optJSONObject(i);
                            if (e == null) continue;
                            String cat = e.optString("cat", "");
                            String msg = e.optString("msg", e.optString("text", ""));
                            String key = (cat + " " + msg).toLowerCase(Locale.US);
                            if (cat.contains("social") || key.contains("social") || key.contains("sx ") || key.contains("ws ")) {
                                String iso = e.optString("iso", "");
                                String hh = iso.length() >= 19 ? iso.substring(11, 19) : iso;
                                String ln = hh + " [" + cat + "] " + msg;
                                lines.add(ln.length() > 220 ? ln.substring(0, 220) + "…" : ln);
                            }
                        }
                    }
                    if (sb.length() > 0) sb.append('\n');
                    sb.append("最近社交日志（").append(lines.size()).append("）：");
                    if (lines.isEmpty()) sb.append("暂无");
                    for (String ln : lines) sb.append('\n').append(ln);
                } else {
                    sb.append("调试状态获取失败：").append(errText(r));
                }
                meDebugRemote = sb.toString();
                updateDebugText();
            }
        });
    }

    private void testSocialConn() {
        if (meDebugText == null) return;
        final long t0 = SystemClock.elapsedRealtime();
        updateDebugText();
        meDebugText.setText(debugLocalText() + "\n正在测试社交连接…");
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.socialStatus(); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                long ms = SystemClock.elapsedRealtime() - t0;
                StringBuilder sb = new StringBuilder(debugLocalText());
                if (r.optBoolean("ok", false)) {
                    sb.append("\n测试结果：成功 ").append(ms).append("ms · state=").append(r.optString("state", ""))
                            .append(" · ws=").append(r.optBoolean("wsConnected", false));
                    applySnapshot(r);
                    updateHeader();
                    updateBanners();
                    updateTabs();
                } else {
                    sb.append("\n测试结果：失败 ").append(ms).append("ms · ").append(errText(r));
                }
                if (meDebugText != null) meDebugText.setText(sb.toString());
            }
        });
    }

    // ---- 弹窗：确认 / 输入 / 举报 / 用户资料
    private void confirm(String title, String msg, final Runnable onYes) {
        if (destroyed) return;
        new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle(title)
                .setMessage(msg)
                .setPositiveButton("确定", new android.content.DialogInterface.OnClickListener() {
                    @Override public void onClick(android.content.DialogInterface d, int w) { if (onYes != null) onYes.run(); }
                })
                .setNegativeButton("取消", null)
                .show();
    }

    private interface TextCb { void on(String s); }

    private void promptText(String title, String hint, String initial, int maxLen, final TextCb cb) {
        final EditText e = mkInput(hint);
        if (initial != null) e.setText(initial);
        if (maxLen > 0) e.setFilters(new InputFilter[]{new InputFilter.LengthFilter(maxLen)});
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(8), dp(20), dp(4));
        box.addView(e, new LinearLayout.LayoutParams(MATCH, WRAP));
        new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle(title)
                .setView(box)
                .setPositiveButton("确定", new android.content.DialogInterface.OnClickListener() {
                    @Override public void onClick(android.content.DialogInterface d, int w) { if (cb != null) cb.on(e.getText().toString().trim()); }
                })
                .setNegativeButton("取消", null)
                .show();
    }

    private void reportDialog(final long messageId, final long targetUid) {
        if (!canWrite()) return;
        LinearLayout box = new LinearLayout(this);
        box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(dp(20), dp(8), dp(20), dp(4));
        box.addView(tv(messageId > 0 ? "举报这条消息" : ("举报用户 UID " + targetUid), 13f, CREAM, false));
        final EditText e = mkInput("举报原因（1-200 字）");
        e.setSingleLine(false);
        e.setMinLines(2);
        e.setMaxLines(4);
        e.setFilters(new InputFilter[]{new InputFilter.LengthFilter(200)});
        box.addView(e, mlp(MATCH, WRAP, 0f, 0, 6, 0, 0));
        new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                .setTitle("举报")
                .setView(box)
                .setPositiveButton("提交", new android.content.DialogInterface.OnClickListener() {
                    @Override public void onClick(android.content.DialogInterface d, int w) {
                        String reason = e.getText().toString().trim();
                        int cps = reason.codePointCount(0, reason.length());
                        if (cps < 1 || cps > 200) { toast("举报原因需 1-200 字"); return; }
                        if (!canWrite()) return;
                        final Long mid = messageId > 0 ? Long.valueOf(messageId) : null;
                        final Long tuid = targetUid > 0 ? Long.valueOf(targetUid) : null;
                        bg(new Callable<JSONObject>() {
                            @Override public JSONObject call() { return client.socialReport(mid, tuid, reason); }
                        }, new Cb() {
                            @Override public void on(JSONObject r) {
                                if (!r.optBoolean("ok", false)) toast(errText(r)); else toast("举报已提交");
                            }
                        });
                    }
                })
                .setNegativeButton("取消", null)
                .show();
    }

    private void showUserDialog(final long targetUid, final String nickHint) {
        if (targetUid <= 0) return;
        if (String.valueOf(targetUid).equals(uid)) {
            LinearLayout box = new LinearLayout(this);
            box.setOrientation(LinearLayout.VERTICAL);
            box.setPadding(dp(20), dp(10), dp(20), dp(6));
            box.addView(tv("这是你自己（UID " + targetUid + "）", 14f, CREAM, false));
            TextView cp = mkBtn("复制UID");
            cp.setOnClickListener(new View.OnClickListener() {
                @Override public void onClick(View v) { copyText("UID", String.valueOf(targetUid)); }
            });
            box.addView(cp, mlp(dp(100), WRAP, 0f, 0, 8, 0, 0));
            new AlertDialog.Builder(this, android.R.style.Theme_Material_Dialog_Alert)
                    .setTitle("用户资料").setView(box).setPositiveButton("关闭", null).show();
            return;
        }
        bg(new Callable<JSONObject>() {
            @Override public JSONObject call() { return client.socialFriendSearch(targetUid); }
        }, new Cb() {
            @Override public void on(JSONObject r) {
                if (destroyed) return;
                final LinearLayout box = new LinearLayout(SocialActivity.this);
                box.setOrientation(LinearLayout.VERTICAL);
                box.setPadding(dp(20), dp(10), dp(20), dp(6));
                boolean ok = r.optBoolean("ok", false);
                final String rel = ok ? r.optString("relation", "none") : "";
                String nm = nickHint == null ? "" : nickHint;
                if (ok) {
                    JSONObject p = r.optJSONObject("profile");
                    if (p == null) p = new JSONObject();
                    String pn = p.optString("nick", "");
                    if (!pn.isEmpty()) nm = pn;
                    JSONObject pres = r.optJSONObject("presence");
                    StringBuilder sb = new StringBuilder();
                    sb.append("昵称：").append(nm.isEmpty() ? "未知" : nm).append("  UID ").append(targetUid);
                    String fac = p.optString("faction", "");
                    if (!fac.isEmpty()) sb.append("\n阵营：").append(fac);
                    String op = p.optString("op", "");
                    if (!op.isEmpty() && !"normal".equals(op)) sb.append("  [").append(op).append("]");
                    sb.append("\n关系：").append(relText(rel));
                    sb.append("\n状态：").append(presenceLine(pres, p)).append(badgesSuffix(pres));
                    if (r.optBoolean("banned", false)) sb.append("\n该用户已被封禁");
                    box.addView(tv(sb.toString(), 14f, CREAM, false));
                } else {
                    box.addView(tv((nm.isEmpty() ? "" : nm + "  ") + "UID " + targetUid + "\n" + errText(r), 14f, CREAM, false));
                }
                LinearLayout br = buttonRow();
                if (ok && "none".equals(rel)) {
                    TextView add = mkBtn("加好友"); setWrite(add);
                    add.setOnClickListener(new View.OnClickListener() {
                        @Override public void onClick(View v) { friendAction("request", targetUid, 0, null, null); }
                    });
                    br.addView(add);
                }
                TextView rep = mkBtn("举报"); setWrite(rep);
                rep.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) { reportDialog(0, targetUid); }
                });
                TextView cp = mkBtn("复制UID");
                cp.setOnClickListener(new View.OnClickListener() {
                    @Override public void onClick(View v) { copyText("UID", String.valueOf(targetUid)); }
                });
                br.addView(rep, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
                br.addView(cp, mlp(WRAP, WRAP, 0f, 6, 0, 0, 0));
                box.addView(br, mlp(MATCH, WRAP, 0f, 0, 8, 0, 0));
                new AlertDialog.Builder(SocialActivity.this, android.R.style.Theme_Material_Dialog_Alert)
                        .setTitle("用户资料").setView(box).setPositiveButton("关闭", null).show();
            }
        });
    }

    // ---- 位置/在线展示
    private String memberPresenceText(long muid) {
        JSONObject pres = findPresence(muid);
        if (pres == null) return "";
        return presenceLine(pres, null);
    }

    private JSONObject findPresence(long target) {
        if (friendsData != null) {
            JSONArray fs = friendsData.optJSONArray("friends");
            if (fs != null) for (int i = 0; i < fs.length(); i++) {
                JSONObject f = fs.optJSONObject(i);
                if (f != null && f.optLong("uid", 0) == target) {
                    JSONObject p = f.optJSONObject("presence");
                    return p != null ? p : f;
                }
            }
        }
        if (snap != null) {
            JSONArray on = snap.optJSONArray("online");
            if (on == null) on = snap.optJSONArray("onlineList");
            if (on != null) for (int i = 0; i < on.length(); i++) {
                JSONObject o = on.optJSONObject(i);
                if (o == null || o.optLong("uid", 0) != target) continue;
                JSONObject p = o.optJSONObject("presence");
                return p != null ? p : o;
            }
        }
        return null;
    }

    private static boolean pBool(JSONObject p, String key, int bitMask) {
        if (p == null) return false;
        if (p.has(key)) return p.optBoolean(key, false);
        return (p.optInt("bit", 0) & bitMask) != 0;
    }

    private static String firstNonEmpty(String a, String b) {
        if (a != null && !a.isEmpty()) return a;
        return b == null ? "" : b;
    }

    private String planetText(JSONObject p, JSONObject top) {
        JSONObject pn = p == null ? null : p.optJSONObject("planetName");
        if (pn == null && top != null) pn = top.optJSONObject("planetName");
        if (pn != null) {
            String sys = pn.optString("system", ""), pl = pn.optString("planet", "");
            if (!sys.isEmpty() || !pl.isEmpty()) {
                return (sys.isEmpty() ? "未知星系" : sys) + " / " + (pl.isEmpty() ? "未知星球" : pl);
            }
        }
        JSONObject pl = p == null ? null : p.optJSONObject("planet");
        if (pl == null && top != null) pl = top.optJSONObject("planet");
        if (pl != null) {
            long sys = pl.optLong("system", 0), planet = pl.optLong("planet", 0);
            if (sys > 0 || planet > 0) return "星系#" + sys + " / 星球#" + planet;
        }
        if (p != null) {
            String pns = p.optString("planetName", "");
            if (!pns.isEmpty()) return pns;
        }
        if (top != null) {
            String t = top.optString("planetName", "");
            if (!t.isEmpty()) return t;
        }
        return "";
    }

    private String presenceLine(JSONObject p, JSONObject top) {
        if (p == null) p = new JSONObject();
        int bit = p.optInt("bit", 0);
        boolean hidden = (bit & 0x80) != 0 && p.optInt("bit", 0) != 0;
        boolean online = pBool(p, "online", 0x01);
        StringBuilder sb = new StringBuilder(online ? "● 在线" : "○ 离线");
        if (pBool(p, "inGame", 0x02)) sb.append(" · 联机中");
        if (!hidden) {
            String srv = firstNonEmpty(p.optString("serverName", ""), p.optString("server", ""));
            if (!srv.isEmpty()) sb.append(" · 服务器 ").append(srv);
            String loc = planetText(p, top);
            if (!loc.isEmpty()) sb.append(" · ").append(loc);
            String lt = p.optString("locationText", "");
            if (!lt.isEmpty()) sb.append(" · ").append(lt);
        }
        return sb.toString();
    }

    private String badgesSuffix(JSONObject p) {
        if (p == null) return "";
        StringBuilder sb = new StringBuilder();
        if (pBool(p, "sameServer", 0x04)) sb.append(" 同服");
        if (pBool(p, "sameFaction", 0x08)) sb.append(" 同阵营");
        if (pBool(p, "sameSquad", 0x10)) sb.append(" 同小队");
        return sb.length() == 0 ? "" : "  [" + sb.toString().trim() + "]";
    }

    // 供 XML/布局常量使用（避免未用常量告警）
    private static final int MATCH = ViewGroup.LayoutParams.MATCH_PARENT;
    private static final int WRAP = ViewGroup.LayoutParams.WRAP_CONTENT;
}
