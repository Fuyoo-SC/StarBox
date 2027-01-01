package com.fuyoo.starbox;

import org.json.JSONObject;
import android.Manifest;
import android.app.Activity;
import android.media.AudioAttributes;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.media.MediaPlayer;
import android.media.SoundPool;
import android.util.Base64;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.content.BroadcastReceiver;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.provider.Settings;
import android.Manifest;
import android.content.pm.PackageManager;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import android.content.pm.PackageManager;
import android.content.res.Configuration;
import android.graphics.Rect;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.text.Editable;
import android.text.InputType;
import android.text.TextWatcher;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.view.inputmethod.EditorInfo;
import android.view.inputmethod.InputMethodManager;
import android.widget.EditText;
import android.widget.FrameLayout;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

/**
 * 星盒 v9 — the phone cockpit for Star Citizen. Four ship pages of large buttons, a sliding notification
 * stack, a hull / shield emblem in the centre, a speedometer at the bottom, an on-foot emote screen and a
 * game-link panel for PC-approved per-device pairing.
 */
public class MainActivity extends Activity implements CockpitView.Listener, TelemetryClient.Listener {
    private CockpitView view;
    private TelemetryClient client;
    private final ShipHologram hologram = new ShipHologram();
    private SharedPreferences prefs;
    private EditText input;                 // transparent carrier that owns the soft keyboard
    private boolean inputInternal = false;
    private long inputShownAt = 0;
    private boolean inputKbSeen = false;
    private String lastShipClass = "";
    private int lastMode = -1;
    private long lastActionFetch = 0;
    private final Runnable refreshActionsTask = new Runnable() {
        @Override public void run() { refreshActions(); }
    };

    // bridge auto-discovery: the PC address changes with the network (hotspot vs. shared Wi-Fi)
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean scanning, remembered;
    private volatile int pairingGeneration;
    private boolean pairing;
    // 17.0.6 #29 自动连接：开关开启且未连接时每 5 秒做一次局域网星桥发现，命中即自动申请配对
    //（星桥端「始终允许」开着会直接通过；被拒/超时的地址进入冷却，避免每 5 秒反复骚扰电脑）
    private boolean autoScan;                                // 周期任务是否在跑
    private boolean autoPairing;                             // 当前配对申请由自动连接发起
    private String autoPairHost = "", autoSkipHost = "";     // 申请目标地址 / 冷却中的地址
    private long autoSkipUntil = 0L;
    private static final long AUTO_CONNECT_PERIOD_MS = 5000L, AUTO_SKIP_COOLDOWN_MS = 60000L;
    private final Runnable autoConnectTask = new Runnable() {
        @Override public void run() {
            if (!autoScan || isDestroyed()) { autoScan = false; return; }
            if (!prefs.getBoolean("auto_connect", true)) { stopAutoConnect(); return; }
            if (client == null || client.isConnected()) return;   // 已连接：不再搜索（断开后由 onDisconnected 恢复周期）
            if (!pairing && !scanning) runAutoDiscover();         // 网络探测全在 BridgeFinder 后台线程
            main.postDelayed(this, AUTO_CONNECT_PERIOD_MS);
        }
    };
    private SharedPreferences grants;
    private String lastJumpId = "";
    /** 量子跃迁中断系统通知闩锁：一次中断只提醒一次（qState 回到非中断态后复位）。 */
    private boolean sysQIntLatch = false;
    private String lastSystemContext = "";
    /** True while an explicit (manually requested) update check is in flight. */
    private boolean updateChecking = false, upgradePermission,upgradeOffered;
    private volatile boolean installing;
    private volatile long installGeneration;
    private InstallJournal installation;
    private UpdateChecker updater;
    private UpdateChecker.Info candidate;
    private java.io.File stagedApk;

    // v12: ids match Web / PC bridge — 0 silent, 1..4 classic presets, 5 custom clip, 6..9 new
    // presets (玻璃/木鱼/脉冲/钟声). 2 static voices per preset let rapid presses overlap without
    // exhausting Android's AudioTrack limit.
    private static final int KEY_SOUND_MAX = 9, KEY_SOUND_CUSTOM = 5, PRESET_VOICES = 2;
    private final AudioTrack[][] presetTracks = new AudioTrack[KEY_SOUND_MAX + 1][PRESET_VOICES];
    private final int[] presetVoice = new int[KEY_SOUND_MAX + 1];
    private final List<AudioTrack> activeTracks = new ArrayList<>();
    private final Object audioLock = new Object();
    private MediaPlayer customPlayer;
    private SoundPool customPool;
    private int customSoundId = 0, customStreamId = 0;
    private boolean customPoolLoaded = false;
    private String customSoundPath = "";
    private String customSoundLabel = "";
    private boolean customUploaded = false;
    private int fbSource = 1;               // 0 = bridge PC, 1 = this device, -1 = off
    private static final int REQ_CUSTOM_SOUND = 1705;
    private final ExecutorService audioExec = Executors.newSingleThreadExecutor();
    private int fbSound = 1, fbHapticLevel = 60, fbVolume = 80;
    private boolean fbHaptic = false;

    // ---- Android system notifications (background only): 已进入游戏 / 跃迁中断 / 导弹来袭 / 遭受攻击
    private static final int REQ_NOTIFICATIONS = 1706;
    // 17.0.6 #17b：扫码连接星桥的取景页（QrScanActivity）
    private static final int REQ_QR_SCAN = 1707;
    // 社交页（SocialActivity）
    private static final int REQ_SOCIAL = 1708;
    private boolean socialOpen = false;
    private boolean socialBadgeInFlight = false;
    private volatile boolean appForeground = false;
    private Snapshot sysPrev = null;
    private boolean sysInGame = false;
    // 17.0.6-Alpha1261231_2 #14：本次连接内「已进入游戏」是否已弹过（只弹一次；遥测断开后清零重置）
    private boolean sysEnterNotified = false;
    private boolean notifHintShown = false, notifAskedThisResume = false;
    private long sysLastFrameAt = 0L;
    private long sysLastAnyAt = 0L, sysLastQuantumAt = 0L, sysLastMissileAt = 0L, sysLastHullAt = 0L, sysLastEnterAt = 0L;
    // 17.0.7：到达地点 / 资金变化两类通知各自的节流时间戳
    private long sysLastLocationAt = 0L, sysLastUecAt = 0L;
    /** 17.0.7：上次已通知的地点名（同一地点反复上报不重复弹）。 */
    private String sysLastLocName = "";
    /** 17.0.7：onPause 后延时挂后台保活前台服务（onResume 取消并停服务）。 */
    private final Runnable fgsStartR = new Runnable() { @Override public void run() {
        // 打开社交页不算切后台：别在社交页里闪出保活常驻通知
        if (!appForeground && !socialOpen && client != null && client.isConnected()) BridgeService.start(MainActivity.this, client.getHost());
    } };
    // 岛通知：默认开启；设备支持小米超级岛且系统已授予焦点通知权限时优先上岛，否则普通通知
    private boolean islandNotify = true;
    private boolean islandDeviceOk = false;
    private boolean squadVoiceAlerts = true;   // 17.0.6Beta: 小队队友告警语音（只在电脑端桥接播报）
    // ---- 离线语音指令（17.0.6-beta）
    private static final int REQ_MIC = 1740;
    private int micPendingKind = 0;       // 0 无 · 1 按住说话 · 2 语音唤醒 · 3 声纹录入
    private boolean vcEnabled = true, vcDebug = false, vcConfirm = true, vcPinyin = false;
    private String vcModel = "zh14m";
    private VoiceCommandController vc;

    // ---- 识别设置：语音助手扩展包 / 热词 / 声纹
    private final BridgeAssistantClient asstClient = new BridgeAssistantClient();
    private String vcAsrSource = "local";
    private boolean vcHotOn = true;
    private String vcHotCustom = "";
    private int vcVpMode = 0, vcVpLoc = 0, vcVpThr = 1;
    private int asstPollTicks = 0;
    // ---- PC Star-80 模型状态（识别设置页「PC Star 模型（80 指令）」）
    private boolean starCoreInstalled = false, starAsrInstalled = false, starDownActive = false;
    private String starDownloadText = "";
    private boolean starStatusInFlight = false;
    private int starGateTicks = 0;
    private final Runnable starRefreshR = new Runnable() {
        @Override public void run() {
            if (appForeground && client != null && !client.getToken().isEmpty()) requestStarStatus();
        }
    };
    // ---- 调试模式（连接/识别诊断）
    private boolean dbgMode = false;
    private boolean dbgStatusInFlight = false;
    private int dbgGateTicks = 0;
    private String dbgBridgeText = "";
    private String dbgLastLine = "最近识别：暂无";

    // ---- 语音唤醒（默认关；只在主驾驶舱页前台监听）
    private boolean vcWake = false;
    private String vcWakePresets = "星盒";
    private String vcWakeCustom = "";
    private int vcWakeSens = 1;
    private final Runnable wakeGateTask = new Runnable() {
        @Override public void run() {
            if (!appForeground || vc == null) return;
            if (client != null) {
                String h = client.getHost(), tk = client.getToken();
                asstClient.setEndpoint(h, tk);
                vc.setAsstEndpoint(h, tk);
            }
            // 只在主驾驶舱页前台且没有官方对讲收音 / 弹窗时听唤醒词
            boolean free = view != null && view.isWakeAllowed() && hasWindowFocus()
                    && !view.pttHeld() && audioClaimRoom.isEmpty();
            vc.setWakeAllowed(vcWake && free);
            // 配对 / 重连后令牌会变：同步给语音助手接口并刷新一次状态
            if (client != null) {
                String key = client.getHost() + "|" + client.getToken();
                if (!client.getToken().isEmpty() && !key.equals(lastAsstEndpoint)) {
                    lastAsstEndpoint = key;
                    main.postDelayed(new Runnable() { @Override public void run() { onAsstRefresh(); refreshVpStatus(); onStarRefresh(); } }, 900L);
                }
            }
            // PC Star 状态：下载中 1s / 识别设置页 5s / 其余 15s 轮询一次
            starGateTicks++;
            int starInterval = starDownActive ? 4 : ((view != null && view.isRecogTabOpen()) ? 20 : 60);
            if (starGateTicks >= starInterval) {
                starGateTicks = 0;
                if (client != null && !client.getToken().isEmpty()) requestStarStatus();
            }
            if (dbgMode && client != null && !client.getToken().isEmpty()) {
                dbgGateTicks++;
                int dbgInterval = (view != null && view.isRecogTabOpen()) ? 8 : 40;   // 调试面板 2s / 后台 10s
                if (dbgGateTicks >= dbgInterval) { dbgGateTicks = 0; requestDebugStatus(); }
            }
            main.postDelayed(this, 250);
        }
    };
    private String lastAsstEndpoint = "";

    // v10：Android 本地对讲机音频（手机接管麦克风 / 扬声器）+ 权限
    private static final int REQ_RECORD_AUDIO = 71;
    private SquadAudio squadAudio;
    private boolean micPermRequested = false;
    private String micPermRoom = "";
    private String audioClaimRoom = "";
    private boolean audioResumed = true;
    private long audioGeneration,audioClientSeq,phoneLease,phoneUntil;
    private boolean audioBlocked,heartPending;
    private String audioProblem="";
    private final Runnable squadAudioBeat=()->claimPhone();
    private final Runnable squadExpiry=()->{
        if(phoneLease>0 && android.os.SystemClock.elapsedRealtime()>=phoneUntil){
            phoneFault("手机续租已超时，请重新选择收发端");
        }
    };

    // ---- VerseCopilot voice ring: single bridge /api/voice/* + offline preview queue
    private volatile boolean bridgeLive = false;
    private boolean voicePollArmed = false;
    private boolean voiceFlushing = false;
    private volatile long voiceEpoch,controlRevision;
    private long voiceReadSequence;
    private String voiceOwner = "";
    private final java.util.concurrent.ExecutorService voiceExec = java.util.concurrent.Executors.newSingleThreadExecutor();
    private int voicePostPending = 0;
    private final Runnable voicePollTask = new Runnable() {
        @Override public void run() {
            if (!bridgeLive) { voicePollArmed = false; return; }
            refreshVoice();
            if (bridgeLive) main.postDelayed(this, 2400);
            else voicePollArmed = false;
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        installation=new InstallJournal(this);installation.coldStart();
        installing=installation.busy();
        prefs = getSharedPreferences("scmfd", MODE_PRIVATE);
        NotificationHelper.createChannels(this);
        if (Build.VERSION.SDK_INT >= 33 && !prefs.getBoolean("notifications_prompted", false)
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            prefs.edit().putBoolean("notifications_prompted", true).apply();
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFICATIONS);
        }
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        // Let the IME resize the window; HarmonyOS / EMUI only reliably raises the keyboard when
        // the window explicitly allows resizing and the focused EditText is a real, visible view.
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
                | WindowManager.LayoutParams.SOFT_INPUT_STATE_UNSPECIFIED);
        if (Build.VERSION.SDK_INT >= 28) {
            WindowManager.LayoutParams lp = getWindow().getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            getWindow().setAttributes(lp);
        }

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(C.BG);
        // cutouts / notches are deliberately ignored: the cockpit uses the full screen without extra padding
        view = new CockpitView(this);
        view.setListener(this);
        root.addView(view, new FrameLayout.LayoutParams(FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));

        // The keyboard carrier: a transparent EditText pinned to the bottom edge. It must be a real
        // visible, focusable view of non-zero height — a 1 px / hidden field is ignored by some IMEs
        // (notably HarmonyOS), which is why the keyboard could not be summoned on those phones.
        // It stays GONE until a link field is tapped, so it never intercepts normal touches.
        input = new EditText(this);
        input.setInputType(InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
        // 17.0.6 r6: no landscape "extract" editor (the white system text box that used to cover
        // the cockpit) — the app draws the field itself and only needs the IME keys.
        input.setImeOptions(EditorInfo.IME_ACTION_DONE | EditorInfo.IME_FLAG_NO_EXTRACT_UI);
        input.setSingleLine(true);
        input.setFocusable(true);
        input.setFocusableInTouchMode(true);
        input.setShowSoftInputOnFocus(true);
        input.setBackgroundColor(0x00000000);
        // 17.0.6Sigma：小艺 / OPPO / 百度输入法会忽略全透明文字 + 隐藏光标的 EditText。
        // 改成几乎不可见但仍被 IME 视为正常可编辑控件（1% alpha + 深色文字 + 显示光标）。
        input.setTextColor(0xFF111111);
        input.setHintTextColor(0xFF111111);
        input.setCursorVisible(true);
        input.setAlpha(0.01f);
        input.setClickable(false);   // r11：隐藏输入框不可被点击唤出输入法
        input.setOnTouchListener((v, e) -> true);   // carrier swallows taps on the field it covers (canvas keeps the caret)
        input.setPadding(0, 0, 0, 0);
        input.setVisibility(View.GONE);
        input.setOnFocusChangeListener((v, hasFocus) -> {
            if (!hasFocus) input.setVisibility(View.GONE);
        });
        input.addTextChangedListener(new TextWatcher() {
            @Override public void beforeTextChanged(CharSequence s, int a, int b, int c) {}
            @Override public void onTextChanged(CharSequence s, int a, int b, int c) {
                if (!inputInternal) view.setInputText(s.toString());
            }
            @Override public void afterTextChanged(Editable e) {
                if (!inputInternal) view.setInputCursor(input.getSelectionStart());
            }
        });
        input.setOnEditorActionListener((v, actionId, event) -> {
            boolean done = actionId == EditorInfo.IME_ACTION_DONE
                    || (event != null && event.getKeyCode() == KeyEvent.KEYCODE_ENTER);
            if (!done) return false;
            view.commitInput();
            hideKeyboard();
            return true;
        });
        FrameLayout.LayoutParams ilp = new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, Math.max(1, dp(44)));
        ilp.gravity = Gravity.BOTTOM | Gravity.START;
        root.addView(input, ilp);
        // If the IME is dismissed with the system Back gesture, its carrier must stop covering the
        // bottom strip of the cockpit: hide it as soon as the keyboard inset is gone.
        final View rootView = root;
        root.getViewTreeObserver().addOnGlobalLayoutListener(() -> {
            if (input.getVisibility() != View.VISIBLE) return;
            if (System.currentTimeMillis() - inputShownAt < 500L) return;
            Rect r = new Rect();
            rootView.getWindowVisibleDisplayFrame(r);
            int screenH = rootView.getRootView().getHeight();
            boolean kb = screenH > 0 && (screenH - r.bottom) > screenH * 0.12;
            // 17.0.6Sigma：慢速输入法（小艺/OPPO/百度）可能 650ms 后才弹起；必须先观察到键盘出现，
            // 确认键盘又消失时才收起透明承载层，不能在等待弹起期间提前 clearFocus。
            if (kb) { inputKbSeen = true; return; }
            if (inputKbSeen && input.hasFocus()) {
                inputKbSeen = false;
                input.clearFocus();
                input.setVisibility(View.GONE);
            }
        });
        setContentView(root);

        grants = getSharedPreferences("starbox_device_grant_v2", MODE_PRIVATE);
        prefs.edit().remove("passphrase").remove("pair_code").remove("token").remove("passphrase_set").apply();
        String host = normalizeAddress(prefs.getString("host",""));
        if (host.isEmpty()) host = "192.168.137.1:8787";
        String savedToken = host.equals(grants.getString("host", "")) ? grants.getString("device", "") : "";
        remembered = !savedToken.isEmpty();
        view.setHost(host);
        view.setPairStatus(remembered ? "正在核对设备授权" : "尚未授权 · 请在电脑上确认配对",false,false);
        view.setPage(prefs.getInt("page", 0));
        if (prefs.contains("notif_on")) {
            Set<String> stored = prefs.getStringSet("notif_on", null);
            view.setNotifEnabled(stored == null ? null : new HashSet<>(stored));
        }
        view.setFavorites(readFavorites());
        view.setEmoteOrder(prefs.getString("emote_order", null));
        Lang.set(prefs.getString("lang", "zh"));
        view.setSlots(prefs.getString("slots_ship", null), prefs.getString("slots_player", null));
        view.setCatalogOrder(prefs.getString("catalog_order", null));
        view.setVitalSlots(prefs.getString("slots_vitals", null));
        view.setThemeChoice(prefs.getBoolean("theme_follow", true), prefs.getString("theme_key", "RSI"));
        view.setPlayerThemeKey(prefs.getString("player_theme_key", ""));
        view.setCustomThemeColors(prefs.getString("theme_primary", ""), prefs.getString("theme_secondary", ""),
                prefs.getString("theme_tertiary", ""));
        view.setCustomThemeOn(prefs.getBoolean("theme_custom_on", false));   // 17.0.6-Alpha1261231_3：自定义主题开关
        // 17.0.6-Alpha1261230_8 T02：恢复界面底色渐变预设（"" / off = 纯色，默认）
        view.setBgGradient(prefs.getString("bg_gradient", ""));
        fbSound = prefs.getInt("key_sound", 1);
        fbSound = Math.max(0, Math.min(KEY_SOUND_MAX, fbSound));
        fbHaptic = prefs.getBoolean("key_haptic", false);
        int oldLv = prefs.getInt("key_haptic_level", 1);
        fbHapticLevel = prefs.getInt("key_haptic_str", oldLv <= 2 ? (oldLv == 0 ? 35 : oldLv == 1 ? 60 : 90) : Math.max(0, Math.min(100, oldLv)));
        fbVolume = Math.max(0, Math.min(100, prefs.getInt("key_volume", 80)));
        view.setKeyFeedback(fbSound, fbHaptic, fbHapticLevel, fbVolume);
        islandNotify = prefs.getBoolean("island_notify", true);
        islandDeviceOk = NotificationHelper.isIslandSupported(this);
        view.setIslandState(islandDeviceOk, islandNotify);
        fbSource = prefs.getInt("key_sound_source", 1);
        if (fbSource < -1 || fbSource > 1) fbSource = 1;
        customSoundPath = prefs.getString("key_custom_path", "");
        customSoundLabel = prefs.getString("key_custom_name", "");
        if (customSoundPath.isEmpty() || !new File(customSoundPath).isFile()) { customSoundPath = ""; customSoundLabel = ""; }
        else prepareCustomPlayer();
        view.setKeySoundSource(fbSource);
        view.setCustomSoundName(customSoundLabel);
        squadVoiceAlerts = prefs.getBoolean("squad_voice_alerts", true);
        view.setSquadVoiceAlerts(squadVoiceAlerts);
        // 离线语音指令：恢复开关和模型选择、挂上识别控制器（模型等进「语音指令」页再后台预热）
        vcEnabled = prefs.getBoolean("vc_enabled", true);
        vcDebug = prefs.getBoolean("vc_debug", false);
        vcConfirm = prefs.getBoolean("vc_confirm", true);
        vcPinyin = prefs.getBoolean("vc_pinyin", false);
        vcModel = prefs.getString("vc_model", "zh14m");
        if (!"smallctc".equals(vcModel)) vcModel = "zh14m";
        view.setVoiceCmdPrefs(vcEnabled, vcDebug, vcConfirm, vcPinyin);
        view.setVoiceCmdModel(vcModel);
        vc = new VoiceCommandController(this, new VoiceCommandController.Listener() {
            @Override public void onVcState(int state, String note) { view.setVoiceCmdState(state, note); }
            @Override public void onVcPartial(String text) { view.setVoiceCmdPartial(text); }
            @Override public void onVcFinal(String text, long ms) { view.onVoiceCmdFinal(text, ms); dbgRecord("识别", (text == null ? "" : text) + " · " + ms + "ms"); }
            @Override public void onVcError(String message) { view.setVoiceCmdError(message); }
            @Override public void onWakeState(int state, String note) { view.setWakeState(state, note); }
            @Override public void onWakePartial(String text) { view.setWakePartial(text); }
            @Override public void onWakeCommand(String wake, String raw, String command, long ms) { view.onWakeCommand(wake, raw, command, ms); dbgRecord("唤醒", wake + " → " + command + " · " + ms + "ms"); }
            @Override public void onWakeIdle(String raw, boolean timeout) { view.onWakeIdle(raw, timeout); }
            @Override public void onWakeError(String message) { view.setWakeError(message); }
            @Override public void onVpEnrollState(int state, String note) { view.setVpEnrollState(state, note); }
            @Override public void onVpEnrollResult(int pass, boolean ok, float score, boolean saved, String message) {
                view.onVpEnrollResult(pass, ok, score, saved, message);
                if (saved) refreshVpStatus();
            }
            @Override public void onVpRejected(boolean wake, float score, float threshold) { view.onVpRejected(wake, score, threshold); }
            @Override public void onAsrNote(String message) { view.onAsrNote(message); dbgRecord("提示", message); }
            @Override public void onVcStarActions(String text, java.util.List<String> actions, long ms) { view.onVoiceCmdStarActions(text, actions, ms); dbgRecord("Star动作", (text == null ? "" : text) + " → " + String.valueOf(actions) + " · " + ms + "ms"); }
            @Override public void onWakeStarActions(String wake, String text, java.util.List<String> actions, long ms) { view.onWakeStarActions(wake, text, actions, ms); dbgRecord("Star唤醒", wake + " · " + (text == null ? "" : text) + " → " + String.valueOf(actions) + " · " + ms + "ms"); }
            @Override public void onStarInfo(String detail) { view.onStarInfo(detail); dbgRecord("Star", detail); }
        });
        vc.setModelKey(vcModel);
        // 语音唤醒配置（默认关）
        vcWake = prefs.getBoolean("vc_wake", false);
        vcWakePresets = WakeWords.normalizePresets(prefs.getString("vc_wake_presets", "星盒"));
        vcWakeCustom = prefs.getString("vc_wake_custom", "");
        if (!WakeWords.validateCustom(vcWakeCustom).isEmpty()) vcWakeCustom = "";
        vcWakeSens = Math.max(0, Math.min(2, prefs.getInt("vc_wake_sens", 1)));
        view.setVoiceWakePrefs(vcWake, vcWakePresets, vcWakeCustom, vcWakeSens);
        vc.setWakeConfig(vcWake, vcWakePresets, vcWakeCustom, vcWakeSens);
        // 识别设置：识别方式 / 热词 / 声纹（默认全部保守：本地离线 + 热词开 + 声纹关闭 + 手机本地）
        String src0 = prefs.getString("vc_asr_source", "local");
        vcAsrSource = "bridge".equals(src0) ? "bridge" : ("star".equals(src0) ? "star" : "local");
        vcHotOn = prefs.getBoolean("vc_hot_on", true);
        vcHotCustom = prefs.getString("vc_hot_custom", "");
        vcVpMode = Math.max(0, Math.min(2, prefs.getInt("vc_vp_mode", 0)));
        vcVpLoc = prefs.getInt("vc_vp_loc", 0) == 1 ? 1 : 0;
        vcVpThr = Math.max(0, Math.min(2, prefs.getInt("vc_vp_thr", 1)));
        view.setRecogPrefs(vcAsrSource, vcHotOn, vcHotCustom);
        view.setVpPrefs(vcVpMode, vcVpLoc, vcVpThr);
        // 测试模式默认隐藏：只有连点关于页版本号 5 下解锁过才恢复
        boolean testUnlocked = prefs.getBoolean("dbg_unlocked", false);
        dbgMode = testUnlocked && prefs.getBoolean("dbg_mode", false);
        if (!dbgMode && vcDebug) {
            vcDebug = false;
            prefs.edit().putBoolean("vc_debug", false).commit();
            view.setVoiceCmdPrefs(vcEnabled, false, vcConfirm, vcPinyin);
        }
        view.setDebugMode(dbgMode);
        updateDebugLocal();
        vc.setAsrSource(vcAsrSource);
        vc.setVoiceprintConfig(vcVpMode, vcVpLoc, vcVpThr);
        updateBridgePrompt();
        voiceOwner = prefs.getString("voice_owner", "");
        view.setVoicePending(VoiceClient.pendingFromJson(prefs.getString(voiceQueueKey(voiceOwner), "")));
        // 后台预热 8 套预置音轨 × 2 声道，避免首次点击时临时分配 AudioTrack 产生延迟
        new Thread(() -> {
            for (int k = 1; k <= KEY_SOUND_MAX; k++) {
                if (k == KEY_SOUND_CUSTOM) continue;
                for (int v = 0; v < PRESET_VOICES; v++) {
                    synchronized (presetTracks) {
                        if (presetTracks[k][v] == null) presetTracks[k][v] = buildPresetTrack(k);
                    }
                }
            }
        }, "sb-audio-warm").start();

        client = new TelemetryClient(host, this);
        client.bind(host, savedToken);
        squadAudio = new SquadAudio(getApplicationContext(),client,this::phoneFault);
        // 17.0.6-Alpha1261231_1 #14：收听时 RX 计数随语音帧即时刷新（之前要等下一次 radio 事件才更新）
        squadAudio.radioSink = radio -> main.post(() -> { if (view != null) view.onSquadRadioCounters(radio); });
        client.start();
        asstClient.setEndpoint(client.getHost(), client.getToken());
        vc.setAsstEndpoint(client.getHost(), client.getToken());
        main.postDelayed(new Runnable() {
            @Override public void run() { onAsstRefresh(); refreshVpStatus(); onStarRefresh(); if (dbgMode) requestDebugStatus(); }
        }, 900L);
        lastAsstEndpoint = client.getHost() + "|" + client.getToken();
        if (!prefs.getBoolean("tip_1706", false)) {
            prefs.edit().putBoolean("tip_1706", true).apply();
            view.notify(Lang.t(savedToken.isEmpty()
                    ? "打开右上角「游戏连接」发起配对，再到电脑上确认"
                    : "长按普通按键可自定义 · 主界面右滑进入小队"), true);
        }

        // silent update check on every launch; a version the user declined ("否") is not offered again
        updater=new UpdateChecker(this,client);
        if(installing){client.foreground(false);view.setUpdateBusy(installation.summary());main.postDelayed(checkInstallResult,800);}
        if(!installation.summary().isEmpty())main.postDelayed(()->view.notifyEssential(installation.summary(),false),2400);
        // 17.0.6 #29：自动连接默认开启，未连接时进入 5 秒发现周期（已连接则任务自行停止）
        startAutoConnect();
    }

    // ----------------------------------------------------------- updates
    private void silentUpdateCheck(){
        // 语音增强构建：禁用官方自动更新检查，连接成功后静默跳过，不提示任何错误
    }
    private void manualUpdateCheck(){
        if(updateChecking||installing)return;
        // 语音增强构建：不访问官方 GitHub / 星桥更新源，仅显示说明
        showUpdateResult(UpdateChecker.DISABLED,false);
    }
    private void showUpdateResult(String message,boolean alsoGithub){
        if(isFinishing()||isDestroyed()||!appForeground)return;
        StarDialog.Builder b=new StarDialog.Builder(this).title("安卓更新").message(message)
                .negative("关闭",null);
        if(alsoGithub)b.positive("继续检查 GitHub",()->checkUpdateSource(false));
        b.show();
    }
    private void checkUpdateSource(boolean local){
        if(updateChecking||installing)return;
        updateChecking=true;candidate=null;
        view.notifyEssential(local?"正在核对星桥安装包…":"正在检查 GitHub 签名发布…",false);
        updater.check(local,(info,newer,reason)->main.post(()->{
            updateChecking=false;
            if(isDestroyed()||isFinishing()||!appForeground)return;
            if(info==null){showUpdateResult(reason,local);return;}
            if(!newer){
                showUpdateResult(info.source()+" 此次提供 "+info.version+"，本机为 "+BuildInfo.VERSION+"。未发现可安装的更高版本。",local);
                return;
            }
            candidate=info;
            view.promptUpdate(info.version,info.detail());
        }));
    }
    private void endInstall(String reason){
        installGeneration++;installing=false;upgradePermission=false;
        main.removeCallbacks(checkInstallResult);
        if(stagedApk!=null)stagedApk.delete();stagedApk=null;candidate=null;
        view.setUpdateBusy("");
        client.foreground(appForeground&&hasWindowFocus());
        if(!reason.isEmpty())view.notifyEssential(reason,false);
        syncSquadAudio();
    }
    private final Runnable checkInstallResult=new Runnable(){
        @Override public void run(){
            if(!installing||isDestroyed())return;
            installation.reconcile();
            if(!installation.busy()){
                String message=installation.summary();endInstall(message);
                if(appForeground)showUpdateResult(message,false);
                return;
            }
            view.setUpdateBusy(installation.summary());
            main.postDelayed(this,800);
        }
    };
    private void submitInstall(){
        final java.io.File file=stagedApk;final UpdateChecker.Info info=candidate;
        if(file==null||info==null){endInstall("暂存文件已失效，请重新检查");return;}
        if(!installation.permission()){
            String reason="未授权安装，保留当前版本";installation.note(reason);endInstall(reason);showUpdateResult(reason,false);return;
        }
        final long pass=installGeneration;
        view.setUpdateBusy("正在核对系统安装会话…");
        new Thread(()->{
            String failure="";
            try{
                installation.commit(info,file,()->installing&&installGeneration==pass&&appForeground
                        &&(info.session==null||client.active(info.session)));
            }catch(Exception failed){failure=UpdateChecker.error(failed);installation.stage("failed",failure);}
            finally{file.delete();}
            final String error=failure;
            main.post(()->{
                if(isDestroyed()||pass!=installGeneration)return;
                stagedApk=null;
                if(error.isEmpty())main.post(checkInstallResult);
                else {endInstall(error);showUpdateResult(error,false);}
            });
        },"submit-installed-session").start();
    }
    private void beginDownload(UpdateChecker.Info info){
        if(installing)return;
        final long pass=++installGeneration;
        installing=true;view.onAppPause();client.foreground(false);releaseSquadAudio(true);
        view.setUpdateBusy("正在下载并核验安装包…");
        updater.download(info,(file,error)->main.post(()->{
            if(isDestroyed()||pass!=installGeneration){if(file!=null)file.delete();return;}
            if(file==null){installation.note(error);endInstall(error);showUpdateResult(error,false);return;}
            stagedApk=file;
            if(!appForeground){endInstall("已离开应用，请重新发起更新");return;}
            if(installation.permission()){submitInstall();return;}
            view.setUpdateBusy("等待系统安装权限");
            try {
                upgradePermission=true;
                startActivity(new Intent(android.provider.Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,Uri.parse("package:"+getPackageName())));
            }catch(Exception blocked){
                String reason="无法打开系统安装权限页，旧版已保留";installation.note(reason);endInstall(reason);showUpdateResult(reason,false);
            }
        }));
    }

    static String normalizeAddress(String authority) {
        if (authority == null) return "";
        String h = authority.trim().replaceFirst("(?i)^http://","").replaceFirst("/+$","");
        if (!h.matches("(?i)[a-z0-9][a-z0-9.-]{0,252}(:[0-9]{1,5})?")) return "";
        try {
            java.net.URI u = new java.net.URI("http://"+h);
            if (u.getHost() == null || u.getPort() == 0 || u.getPort() > 65535) return "";
            return u.getHost().toLowerCase(java.util.Locale.ROOT) + ":" + (u.getPort() < 0 ? 8787 : u.getPort());
        } catch (Exception e) { return ""; }
    }

    @Override public void onDiscoverBridge() {
        if (scanning || pairing || client == null) return;
        scanning = true;
        final int generation = pairingGeneration;
        final String old = client.getToken();
        view.setPairStatus("正在查找局域网星桥…",client.isConnected(),false);
        BridgeFinder.find(client.getHost(), hosts -> {
            String verified = null;
            if (!old.isEmpty()) for (String h : hosts) {
                if (generation != pairingGeneration) break;
                if (BridgeFinder.proves(h,old)) { verified=h; break; }
            }
            final String target = verified;
            main.post(() -> {
                scanning = false;
                if (generation != pairingGeneration || isDestroyed()) return;
                if (target != null) {
                    if (!target.equals(client.getHost())) {
                        releaseSquadAudio(true);
                        prefs.edit().putString("host",target).apply();
                        if (remembered) grants.edit().putString("host",target).commit();
                        view.setHost(target); client.bind(target,old);
                    }
                    view.setPairStatus("已验证原星桥",client.isConnected(),false);
                } else if (!hosts.isEmpty()) {
                    view.offerHost(hosts.get(0));
                    view.setPairStatus("找到星桥 · 请确认地址后申请配对",client.isConnected(),false);
                } else {
                    view.setPairStatus("找不到星桥 · 检查电脑进程、同一网络及端口",client.isConnected(),false);
                }
            });
        });
    }
    @Override public void onForgetBridge() {
        pairingGeneration++; pairing=false;
        autoPairing=false; autoPairHost="";   // 17.0.6 #29：撤销授权同时结束自动申请状态与发现周期
        stopAutoConnect();
        releaseSquadAudio(true);
        client.logout();
        grants.edit().clear().commit();
        remembered = false;
        onDisconnected("logout");
    }
    /** 17.0.6 #17b：连接面板「扫码」→ 打开全屏取景页识别星桥二维码，结果经 onActivityResult 回填。 */
    @Override public void onScanQr() {
        hideKeyboard();
        try { startActivityForResult(new Intent(this, QrScanActivity.class), REQ_QR_SCAN); }
        catch (Exception e) { if (view != null) view.notify(Lang.t("无法打开扫码页"), false); }
    }
    /** 顶栏「社交」键 → 带上桥接地址与设备令牌打开 SocialActivity；没配对就提示先连星桥。 */
    @Override public void onSocialRequested() {
        String tk = client == null ? "" : client.getToken();
        if (tk == null || tk.isEmpty()) {
            if (view != null) view.notify("请先连接电脑星桥后再进入社交", false);
            return;
        }
        hideKeyboard();
        socialOpen = true;
        try {
            Intent it = new Intent(this, SocialActivity.class);
            it.putExtra("host", client.getHost());
            it.putExtra("token", tk);
            it.putExtra("testMode", dbgMode);
            startActivityForResult(it, REQ_SOCIAL);
        } catch (Exception e) {
            socialOpen = false;
            if (view != null) view.notify("无法打开社交页", false);
        }
    }
    /** 拉一次 /api/social/status 更新主界面「社交」键的未读角标（失败静默）。 */
    private void refreshSocialBadge() {
        if (socialBadgeInFlight || client == null) return;
        final String h = client.getHost(), tk = client.getToken();
        if (tk == null || tk.isEmpty()) return;
        socialBadgeInFlight = true;
        asstClient.setEndpoint(h, tk);
        BridgeAssistantClient.async(main, new BridgeAssistantClient.ResultCallback() {
            @Override public void onResult(org.json.JSONObject r) {
                socialBadgeInFlight = false;
                if (view == null || r == null || !r.optBoolean("ok", false)) return;
                int total = 0;
                org.json.JSONObject u = r.optJSONObject("unread");
                if (u != null) {
                    total += Math.max(0, u.optInt("world", 0)) + Math.max(0, u.optInt("squad", 0));
                    org.json.JSONObject dm = u.optJSONObject("dm");
                    if (dm != null) {
                        java.util.Iterator<String> it = dm.keys();
                        while (it.hasNext()) total += Math.max(0, dm.optInt(it.next(), 0));
                    }
                }
                view.setSocialUnread(total);
            }
        }, new java.util.concurrent.Callable<org.json.JSONObject>() {
            @Override public org.json.JSONObject call() { return asstClient.socialStatus(); }
        });
    }
    /** 17.0.6 #29：连接面板「自动连接」开关被切换（持久化由视图完成），据此启停定时发现。 */
    @Override public void onAutoConnectChanged(boolean on) {
        if (on) { autoSkipHost = ""; autoSkipUntil = 0L; startAutoConnect(); }
        else { stopAutoConnect(); if (view != null) view.setAutoConnectStatus(""); }
    }
    /** #29：启动 5 秒周期的自动发现（已连接时任务会自行停止；首轮稍等，给已记住令牌的直连留握手时间）。 */
    private void startAutoConnect() {
        if (autoScan || isDestroyed()) return;
        if (!prefs.getBoolean("auto_connect", true)) return;
        autoScan = true;
        main.postDelayed(autoConnectTask, 4000L);
    }
    private void stopAutoConnect() {
        autoScan = false;
        main.removeCallbacks(autoConnectTask);
    }
    /** #29：自动连接的一轮发现——BridgeFinder 后台全址探测，命中后重绑原星桥或自动申请配对（主线程不做网络）。 */
    private void runAutoDiscover() {
        if (scanning || pairing || client == null || client.isConnected()) return;
        scanning = true;
        final int generation = pairingGeneration;
        final String token = client.getToken();
        view.setAutoConnectStatus("正在搜索局域网星桥…");
        BridgeFinder.find(client.getHost(), hosts -> {
            String verified = null;
            if (!token.isEmpty()) for (String h : hosts) {
                if (generation != pairingGeneration) break;
                if (BridgeFinder.proves(h, token)) { verified = h; break; }
            }
            final String bound = verified;
            main.post(() -> {
                scanning = false;
                if (generation != pairingGeneration || isDestroyed()) return;
                if (client.isConnected()) { view.setAutoConnectStatus(""); return; }
                if (bound != null) {
                    // 已有可用令牌且原星桥在线：直接重绑，不重新申请配对
                    if (!bound.equals(client.getHost())) {
                        releaseSquadAudio(true);
                        prefs.edit().putString("host", bound).apply();
                        if (remembered) grants.edit().putString("host", bound).commit();
                        view.setHost(bound); client.bind(bound, token);
                    }
                    view.setAutoConnectStatus("已发现 " + bound + "，正在连接…");
                    return;
                }
                String target = null;
                long tn = android.os.SystemClock.elapsedRealtime();
                for (String h : hosts) if (!(h.equals(autoSkipHost) && tn < autoSkipUntil)) { target = h; break; }
                if (target == null) return;   // 本轮没有可选星桥（或被拒地址仍在冷却中），下轮发现再试
                autoPairing = true; autoPairHost = target;
                view.setAutoConnectStatus("已发现 " + target + "，正在连接…");
                onLinkApply(target, "", view.linkDeviceName());   // 配对码留空：星桥「始终允许」直接通过，否则等电脑批准
                if (pairing) view.setAutoConnectStatus("等待电脑批准");
            });
        });
    }
    @Override public void onAuthenticated() {
        if (view == null || isDestroyed()) return;
        // 17.0.7：连接成功时若星盒已在后台（罕见）直接挂保活服务；前台连接的不挂，切后台时由 onPause 延时挂
        if (!appForeground) BridgeService.start(this, client == null ? "" : client.getHost());
        stopAutoConnect();   // 17.0.6 #29：已连接即停自动发现周期（断开后由 onDisconnected 恢复）
        view.setAutoConnectStatus("");
        silentUpdateCheck();
        view.setPairStatus(remembered ? "已授权 · 已记住此设备" : "已授权 · 仅本次连接",true,false);
        refreshActions();
        onSquadApi("state",new JSONObject());
        refreshVoice();
        refreshSocialBadge();
    }
    @Override public void onControlReset() {
        controlRevision++;
        if (view != null) view.resetControl();
        lastMode = -1; lastShipClass = "";
        main.removeCallbacks(refreshActionsTask);
    }

    private int dp(float v) { return Math.round(v * getResources().getDisplayMetrics().density); }

    private void hideKeyboard() {
        InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (imm != null && input != null) imm.hideSoftInputFromWindow(input.getWindowToken(), 0);
        if (input != null) {
            input.clearFocus();
            input.setVisibility(View.GONE);
        }
    }

    /**
     * Raise the soft keyboard for the transparent carrier. The visible, non-zero-height view plus
     * adjustResize fixes HarmonyOS / EMUI ignoring the request; the delayed SHOW_FORCED retry covers
     * ROMs that drop the first showSoftInput call while the field is still gaining focus.
     */
    private void showKeyboard() {
        input.setVisibility(View.VISIBLE);
        input.setAlpha(0.01f);
        inputKbSeen = false;
        inputShownAt = System.currentTimeMillis();
        input.setFocusable(true);
        input.setFocusableInTouchMode(true);
        // 17.0.6 r6: park the invisible EditText exactly over the active Canvas field, then let
        // adjustPan lift the whole window just enough to keep that field above the keyboard. This
        // avoids the old adjustResize squeeze (which re-laid out the 2000x900 cockpit) and keeps the
        // typed text + caret the app draws in sync with the IME.
        positionInputCarrier();
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_PAN
                | WindowManager.LayoutParams.SOFT_INPUT_STATE_ALWAYS_VISIBLE);
        final InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (imm == null) return;
        // 先让 GONE→VISIBLE 的承载控件完成一次布局/窗口附着，再请求焦点与输入法，
        // 否则华为小艺 / OPPO / 百度会因同步 requestFocus 失败而直接忽略后续 showSoftInput。
        input.postDelayed(() -> {
            if (input.getVisibility() != View.VISIBLE) return;
            positionInputCarrier();
            input.requestFocusFromTouch();
            input.requestFocus();
            input.setSelection(Math.max(0, Math.min(input.getSelectionStart(), input.getText().length())));
            imm.showSoftInput(input, InputMethodManager.SHOW_IMPLICIT);
        }, 60);
        input.postDelayed(() -> {
            if (input.getVisibility() != View.VISIBLE) return;
            if (!input.hasFocus()) input.requestFocusFromTouch();
            if (!imm.isAcceptingText()) imm.showSoftInput(input, InputMethodManager.SHOW_FORCED);
        }, 180);
        input.postDelayed(() -> {
            if (input.getVisibility() != View.VISIBLE) return;
            if (!input.hasFocus()) { input.requestFocusFromTouch(); input.requestFocus(); }
            if (!imm.isAcceptingText()) imm.toggleSoftInput(InputMethodManager.SHOW_FORCED, 0);
        }, 420);
    }

    /** 17.0.6 r6: move the transparent IME carrier over the field currently edited (screen px). */
    private void positionInputCarrier() {
        try {
            if (input == null || view == null) return;
            int[] r = view.inputCarrierRectPx();
            if (r == null || r[2] - r[0] < 8 || r[3] - r[1] < 8) return;
            FrameLayout.LayoutParams lp = (FrameLayout.LayoutParams) input.getLayoutParams();
            if (lp == null) return;
            lp.gravity = Gravity.TOP | Gravity.START;
            lp.leftMargin = r[0];
            lp.topMargin = Math.max(0, r[1]);
            lp.width = Math.max(8, r[2] - r[0]);
            lp.height = Math.max(dp(40), r[3] - r[1]);
            input.setLayoutParams(lp);
        } catch (Throwable ignored) {}
    }

    private List<String> readFavorites() {
        List<String> out = new ArrayList<>();
        String raw = prefs.getString("fav_emotes", "");
        if (raw == null || raw.isEmpty()) return out;
        for (String s : raw.split(",")) {
            String t = s.trim();
            if (!t.isEmpty()) out.add(t);
        }
        return out;
    }

    private void saveFavorites(List<String> list) {
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < list.size(); i++) {
            if (i > 0) sb.append(',');
            sb.append(list.get(i));
        }
        prefs.edit().putString("fav_emotes", sb.toString()).commit();
    }

    /** Pull the triggerable-action list of whatever the player is currently flying / walking in. */
    private void refreshActions() {
        lastActionFetch = System.currentTimeMillis();
        client.fetchActions((Set<String> names, boolean ok) -> {
            if (ok) view.setAvailableActions(names);
        });
    }

    // ----------------------------------------------------------- listener
    /** P0-01 unified control enum → user-facing failure reason (rendered from server result only). */
    private static String statusReason(String status, String msg) {
        switch (status == null ? "" : status) {
            case "STALE": return Lang.t("状态已变化，请重试");
            case "RATE_LIMITED": return Lang.t("操作过快或正在执行，请稍候");
            case "UNAVAILABLE": return (msg != null && !msg.trim().isEmpty()) ? msg.trim() : Lang.t("当前座位/舰船不可用");
            // 17.0.6Sigma-r10：服务端/游戏给出的真实原因优先展示，不再一律只显示「服务端已拒绝」
            case "REJECTED": return (msg != null && !msg.trim().isEmpty()) ? msg.trim() : Lang.t("服务端已拒绝");
            case "TIMEOUT": return Lang.t("等待遥测确认超时，未自动重试");
            default: return msg == null ? "" : msg;
        }
    }

    @Override
    public void onFireAction(String action) {
        final String label = "__start".equals(action) ? "一键启动" : view.labelOf(action);
        client.trigger(action, 0, new TelemetryClient.ActionCb() {
            @Override public void done(boolean ok, String msg) { onControlResult(action, label, "", ok, msg, false); }
            @Override public void doneStatus(String status, boolean ok, String msg) { onControlResult(action, label, status, ok, msg, false); }
        });
    }
    private void onControlResult(String action, String label, String status, boolean ok, String msg, boolean held) {
        if ("PENDING".equals(status)) {
            view.notify(Lang.t(label) + " · 等待遥测确认", true);
            return;
        }
        view.onTurretActionResult(action, ok, status == null || status.isEmpty() ? msg : status);
        if ("STALE".equals(status) || "UNAVAILABLE".equals(status)) refreshActions();
        // 17.0.6-Alpha1261231_2 #12：等待确认超时（游戏已受理、遥测尚未回显）不再当报错弹 —— 降为中性提示；
        // STALE / UNAVAILABLE 的自动重发在 TelemetryClient.trigger 里做，走到这里的都是重发后仍失败的。
        boolean timeout = "TIMEOUT".equals(status);
        String result = "CONFIRMED".equals(status) ? "遥测已确认"
                : "DUPLICATE".equals(status) ? "重复操作已合并"
                : timeout ? "已发出 · 结果待确认"
                : ok ? "已提交" : "REJECTED".equals(status) ? "游戏拒绝" : "未发出";
        view.notify(Lang.t(label) + " · " + Lang.t(result)
                + (ok || timeout ? "" : errSuffix(statusReason(status,msg))), ok || timeout);
    }

    @Override
    public void onRefreshActions() {
        // let the game apply the seat / turret change before asking for the new action list
        main.removeCallbacks(refreshActionsTask);
        main.postDelayed(refreshActionsTask, 450);
    }

    @Override
    public void onFireActionHold(String action, int holdMs) {
        final String label = view.labelOf(action);
        client.trigger(action, holdMs, new TelemetryClient.ActionCb() {
            @Override public void done(boolean ok, String msg) { onControlResult(action, label, "", ok, msg, true); }
            @Override public void doneStatus(String status, boolean ok, String msg) { onControlResult(action, label, status, ok, msg, true); }
        });
    }

    /** "（原因）" suffix for a failed action, empty when the bridge gave no reason. */
    private static String errSuffix(String msg) {
        return msg == null || msg.isEmpty() ? "" : Lang.f("（{0}）", msg);
    }

    @Override
    public void onVitalSlotsChanged(String csv) {
        prefs.edit().putString("slots_vitals", csv).commit();
    }

    @Override
    public void onPageChanged(int page) {
        prefs.edit().putInt("page", page).commit();
    }

    @Override
    public void onSettingsRequested() {
        view.setOverlay(true);      // long-pressing the status capsule opens the game-link panel
    }

    @Override
    public void onNotifSettingsChanged(Set<String> enabled) {
        prefs.edit().putStringSet("notif_on", new HashSet<>(enabled)).commit();
    }

    @Override
    public void onFavoritesChanged(List<String> favorites) {
        saveFavorites(favorites);
    }

    @Override
    public void onSlotsChanged(String shipCsv, String playerCsv) {
        prefs.edit().putString("slots_ship", shipCsv).putString("slots_player", playerCsv).commit();
    }

    @Override
    public void onCatalogOrderChanged(String csv) {
        prefs.edit().putString("catalog_order", csv).commit();
    }

    @Override
    public void onEmoteOrderChanged(String csv) {
        prefs.edit().putString("emote_order", csv).commit();
    }

    @Override
    public void onLanguageChanged(String code) {
        prefs.edit().putString("lang", code).commit();
    }

    @Override
    public void onThemeChanged(boolean followShip, String key) {
        prefs.edit().putBoolean("theme_follow", followShip)
                .putString("theme_key", key == null ? "RSI" : key).commit();
    }

    @Override
    public void onPlayerThemeChanged(String key) {
        prefs.edit().putString("player_theme_key", key == null ? "" : key).commit();
    }

    /** 17.0.6-Alpha1261231_3：配色页「使用自定义主题」开关。 */
    @Override
    public void onCustomThemeEnabled(boolean on) {
        prefs.edit().putBoolean("theme_custom_on", on).commit();
    }

    @Override
    public void onCustomThemeChanged(String primary, String secondary, String tertiary) {
        prefs.edit().putString("theme_primary", primary == null ? "" : primary)
                .putString("theme_secondary", secondary == null ? "" : secondary)
                .putString("theme_tertiary", tertiary == null ? "" : tertiary).commit();
    }


    // ----------------------------------------------------------- 17.0.6Beta 小队远程信息共享
    private int stateTicket;
    @Override public void onSquadApi(final String action, JSONObject body) {
        final TelemetryClient c = client;
        if (c == null || !c.isConnected()) { view.onSquadApiResult(action, false, null, "请先连接星桥并在电脑批准配对"); return; }
        if ("state".equals(action)) {
            final String room=view.squadRoomKey();
            final int ticket=++stateTicket;
            c.apiGet("/api/squad/state",6000,(ok,json,err)->{
                if(ticket==stateTicket&&room.equals(view.squadRoomKey()))handleSquadResult("state",ok,json,err);
            });
            return;
        }
        if ("invite".equals(action)) { onSquadInvite(); return; }
        if ("devices".equals(action)) {
            // 17.0.6Beta v4: 音频设备枚举（麦克风 / 扬声器）
            JSONObject db = body == null ? new JSONObject() : body;
            boolean force = db.optBoolean("force", false);
            c.apiGet("/api/squad/audio/devices" + (force ? "?force=1" : ""), 9000, (ok, json, err) -> handleSquadResult("devices", ok, json, err));
            return;
        }
        String path = "/api/squad/" + action;
        JSONObject b = body == null ? new JSONObject() : body;
        // v11：用户按对讲机说话时若此前拒绝过权限，允许在此重新触发授权提示
        if ("radio".equals(action)) {
            if (b.has("mode")||b.has("endpoint")||b.has("strategy")) {
                audioBlocked=false; audioProblem="";micPermRequested=false;
            }
            if (b.has("ptt")&&!b.optBoolean("ptt")||b.has("mode")||b.has("endpoint")||b.has("strategy")
                    ||b.has("micOn")&&!b.optBoolean("micOn")||b.has("micVolume")&&b.optInt("micVolume")==0) {
                if(squadAudio!=null)squadAudio.stopSending();
            }
            if ("phone".equals(b.optString("endpoint"))) {
                // The device picker is a dialog. Wait for focus and the availability heartbeat before requesting the hand-off.
                selectPhoneWhenReady(view.squadRoomKey(),android.os.SystemClock.elapsedRealtime()+2200);return;
            }
            if ("vox".equals(b.optString("mode")) && "auto".equals(view.teamState().radio.strategy)
                    && !canRecord()&&!micPermRequested){
                promptSquadMicPermission();view.notifyEssential("授权后请再次点击保持开启确认收音",false);return;
            }
        }
        // invite-based join punches UDP for up to 20 s (plus LAN fallback), so the client waits 34 s
        int timeout = "join".equals(action) ? 34000 : ("create".equals(action) ? 16000 : 8000);
        // only fixed squad endpoints are reachable here; the action string never carries a path
        if (!"create".equals(action) && !"join".equals(action) && !"leave".equals(action)
                && !"rotate".equals(action) && !"kick".equals(action) && !"radio".equals(action)
                && !"mix".equals(action) && !"rescue".equals(action) && !"config".equals(action) && !"relay".equals(action)) {
            view.onSquadApiResult(action, false, null, "bad_action");
            return;
        }
        final String before=view.squadRoomKey();
        if(!before.isEmpty() && ("radio".equals(action)||"mix".equals(action))&&!b.has("epoch")) {
            try{b.put("epoch",before);}catch(Exception invalid){return;}
        }
        final long press="radio".equals(action)&&b.optBoolean("ptt")?view.pressSequence():-1;
        if ("leave".equals(action) || "join".equals(action) || "create".equals(action))stateTicket++;
        if ("radio".equals(action))timeout=2400;
        c.apiPost(path,b,timeout,(ok,json,err)->{
            if(!("join".equals(action)||"create".equals(action))&&!view.squadRoomKey().equals(before))return;
            if (press>=0) {
                if (press!=view.pressSequence() || !view.pttHeld()) return;
                view.pressResult(press,ok && json!=null && json.optBoolean("ok"));
            }
            handleSquadResult(action,ok,json,err);
        });
    }

    /** 17.0.7：通缉键 → 游戏日志面板的数据请求（GET /api/gamelog；结果经 view.onGameLogResult 回灌面板）。 */
    @Override public void onGameLogApi(final String query) {
        final TelemetryClient c = client;
        if (c == null || !c.isConnected()) {
            if (view != null) view.onGameLogResult(false, null, "请先连接星桥并在电脑批准配对");
            return;
        }
        final String q = (query == null || query.isEmpty()) ? "" : (query.startsWith("?") ? query : "?" + query);
        c.apiGet("/api/gamelog" + q, 15000, (ok, json, err) -> { if (view != null) view.onGameLogResult(ok, json, err); });
    }

    @Override public void onSquadClipboard() {
        // 17.0.6Beta v4: 读取剪贴板文本，交给 CockpitView 识别 SBX1- 邀请码并自动加入
        String text = "";
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null && cm.hasPrimaryClip()) {
                ClipData cd = cm.getPrimaryClip();
                if (cd != null && cd.getItemCount() > 0 && cd.getItemAt(0) != null) {
                    CharSequence cs = cd.getItemAt(0).coerceToText(this);
                    if (cs != null) text = cs.toString();
                }
            }
        } catch (Exception ignored) {}
        final String out = text == null ? "" : text;
        runOnUiThread(() -> { if (view != null) view.onSquadClipboard(out); });
    }

    @Override public void onSquadInvite() {
        final TelemetryClient c = client;
        if (c == null) return;
        final String epoch=view.squadRoomKey();
        c.apiGet("/api/squad/invite", 6000, (ok, json, err) -> {
            if (ok && json != null && !epoch.isEmpty() && epoch.equals(view.squadRoomKey())) view.onSquadInvite(json.optString("invite", ""));
        });
    }

    @Override public void onSquadLeft(String reason,String epoch) {
        if (view==null || !view.squadRoomKey().equals(epoch)&&!epoch.isEmpty())return;
        stateTicket++;
        releaseSquadAudio(false);
        view.teamLeft(reason,epoch);
    }
    /** 17.0.6-Alpha1261230_8 T09g：语音等待队列 → 环菜单右栏。 */
    @Override public void onVoiceQueue(int seq, java.util.List<String> queue, String current) {
        if (view != null) view.onVoiceQueue(seq, queue, current);
    }
    @Override public void onSquadRadio(JSONObject radio) {
        if(view==null)return;
        view.teamRadio(radio);
        if (phoneLease>0 && (view.teamState().radio.lease!=phoneLease || !"phone".equals(view.teamState().radio.endpoint)))
            stopPhoneLocally();
        syncSquadAudio();
    }

    @Override public void onSquadCopy(String text) {
        if (text == null || text.isEmpty()) return;
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("StarBox Squad Invite", text));
        } catch (Exception ignored) {}
    }

    @Override public void onSquadVoiceAlerts(boolean enabled) {
        JSONObject b=new JSONObject();
        try{b.put("squadVoiceAlerts",enabled);}catch(Exception impossible){return;}
        onSquadApi("config",b);
    }

    @Override public void onSquadRoom(SquadState.Room room) {
        if (view != null) view.onSquadRoom(room);
        syncSquadAudio();
    }

    @Override public void onSquadEvent(SquadState.Ev ev) {
        if (view != null) view.onSquadEvent(ev);
        syncSquadAudio();
    }

    // ----------------------------------------------------------- v10：Android 本地对讲机音频
    private void handleSquadResult(String action, boolean ok, JSONObject json, String err) {
        if (view != null) view.onSquadApiResult(action, ok, json, err);
        if(ok&&json!=null&&json.optBoolean("ok",false)&&json.has("squadVoiceAlerts")){
            squadVoiceAlerts=json.optBoolean("squadVoiceAlerts",true);
            prefs.edit().putBoolean("squad_voice_alerts",squadVoiceAlerts).apply();
        }
        syncSquadAudio();
    }

    @Override public void onPhoneDevice(boolean input) {
        if(squadAudio==null)return;
        squadAudio.select(this,input,()->{
            audioBlocked=false;audioProblem="";releaseSquadAudio(true);syncSquadAudio();
        });
    }
    private boolean canRecord(){
        return checkSelfPermission(Manifest.permission.RECORD_AUDIO)==PackageManager.PERMISSION_GRANTED;
    }
    private boolean canClaim(){
        return !installing&&audioResumed&&appForeground&&hasWindowFocus()&&!audioBlocked&&canRecord()&&view!=null
                && view.squadJoinedForAudio()&&client!=null&&client.isConnected();
    }
    private void selectPhoneWhenReady(String room,long until){
        if(room.isEmpty()||!room.equals(view.squadRoomKey())||!appForeground)return;
        if(android.os.SystemClock.elapsedRealtime()>=until){view.notifyEssential("手机收发端暂不可用，请重试",false);return;}
        if(hasWindowFocus()&&!canRecord()){promptSquadMicPermission();view.notifyEssential("授权后请再次选择手机",false);return;}
        if(!hasWindowFocus()||!room.equals(audioClaimRoom)||heartPending){
            main.postDelayed(()->selectPhoneWhenReady(room,until),80);return;
        }
        JSONObject pick=new JSONObject();
        try{pick.put("endpoint","phone");}catch(Exception impossible){return;}
        client.apiPost("/api/squad/radio",pick,2200,(ok,j,err)->{
            if(!room.equals(view.squadRoomKey()))return;
            handleSquadResult("radio",ok,j,err);
            if(canClaim()&&!heartPending)claimPhone();
        });
    }
    private void stopPhoneLocally(){
        main.removeCallbacks(squadExpiry);
        if(squadAudio!=null)squadAudio.stop();
        phoneLease=phoneUntil=0;
        if(view!=null)view.setPhoneState("",0,audioProblem);
    }
    private void phoneFault(String text) {
        if(isFinishing()||isDestroyed()||view==null)return;
        audioBlocked=true;audioProblem=text;
        releaseSquadAudio(true);
        view.notifyEssential(text,false);
    }
    private JSONObject heartbeat(boolean claim,long lease) {
        JSONObject b=new JSONObject();
        try{
            audioClientSeq=Math.max(System.currentTimeMillis(),audioClientSeq+1);
            b.put("clientAudio",claim).put("clientSeq",audioClientSeq).put("lease",lease);
            if(!audioClaimRoom.isEmpty())b.put("epoch",audioClaimRoom);
            if(claim)b.put("foreground",true).put("permission",true);
        }catch(Exception ignored){}
        return b;
    }
    private void releaseSquadAudio(boolean post){
        audioGeneration++;heartPending=false;
        main.removeCallbacks(squadAudioBeat);
        boolean had=!audioClaimRoom.isEmpty();
        long relinquished=phoneLease>0?phoneLease:view==null?0:view.teamState().radio.lease;
        JSONObject release=had&&post ? heartbeat(false,relinquished) : null;
        audioClaimRoom="";
        stopPhoneLocally();
        if(post && had && client!=null && client.isConnected())
            client.apiPost("/api/squad/radio",release,1600,null);
    }
    private void claimPhone(){
        main.removeCallbacks(squadAudioBeat);
        if(!canClaim() || !view.squadRoomKey().equals(audioClaimRoom)){releaseSquadAudio(true);return;}
        if(heartPending)return;
        final long generation=audioGeneration,started=android.os.SystemClock.elapsedRealtime(),requestedLease=phoneLease;
        heartPending=true;
        client.apiPost("/api/squad/radio",heartbeat(true,requestedLease),1600,(ok,json,err)->{
            if(generation!=audioGeneration)return;
            heartPending=false;
            if(!canClaim()){releaseSquadAudio(true);return;}
            long clock=android.os.SystemClock.elapsedRealtime();
            JSONObject radio=json==null?null:json.optJSONObject("radio");
            if(!ok || json==null || !json.optBoolean("ok") || radio==null || clock-started>=3500){
                if(phoneLease>0&&clock>=phoneUntil){phoneFault("手机续租失败，已暂停收发");return;}
                main.postDelayed(squadAudioBeat,850);return;
            }
            long lease=radio.optLong("lease",0);
            boolean stale=lease<view.teamState().radio.lease || !audioClaimRoom.equals(radio.optString("epoch"));
            if(stale){stopPhoneLocally();main.postDelayed(squadAudioBeat,120);return;}
            boolean rotated=requestedLease>0 && (requestedLease!=lease || phoneLease!=requestedLease || !radio.optBoolean("owned"));
            if(rotated || !radio.optBoolean("owned") || radio.optBoolean("release"))stopPhoneLocally();
            view.teamRadio(radio);
            if(radio.optBoolean("release")){
                JSONObject ack=new JSONObject();
                try {ack.put("released",true).put("lease",lease).put("epoch",audioClaimRoom);}catch(Exception ignored){}
                client.apiPost("/api/squad/radio",ack,1200,null);
            } else if (rotated) {
                main.postDelayed(squadAudioBeat,120);
                return;
            } else if (radio.optBoolean("owned") && lease>0 && "phone".equals(radio.optString("endpoint"))){
                phoneLease=lease;phoneUntil=started+4000;
                main.removeCallbacks(squadExpiry);main.postDelayed(squadExpiry,Math.max(1,phoneUntil-clock));
                audioProblem="";view.setPhoneState(audioClaimRoom,lease,"");
            }
            if(generation!=audioGeneration)return;
            main.postDelayed(squadAudioBeat,Math.max(100,2000-(clock-started)));
            syncSquadAudio();
        });
    }

    /** v11：先给出明确说明弹窗，再请求系统麦克风权限（扬声器无需运行时权限）；拒绝后下次进入仍可再次触发。 */
    private void promptSquadMicPermission() {
        micPermRequested = true;
        try {
            new StarDialog.Builder(this)
                    .title(Lang.t("小队对讲"))
                    .message(Lang.t("星盒需要使用麦克风和扬声器进行小队对讲，请允许麦克风权限。"))
                    .positive(Lang.t("允许"), () -> {
                        try { requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_RECORD_AUDIO); } catch (Exception ignored) {}
                    })
                    // 拒绝或稍后：本轮不再自动骚扰；离开/重进小队或按对讲机说话时可再次触发
                    .negative(Lang.t("稍后"), () -> {})
                    .onCancel(() -> {})
                    .show();
        } catch (Exception ignored) {
            try { requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_RECORD_AUDIO); } catch (Exception ignored2) {}
        }
    }

    private void syncSquadAudio(){
        if(view==null||client==null||squadAudio==null)return;
        String key=view.squadRoomKey();
        if(!view.squadJoinedForAudio()||key.isEmpty()){
            if(!audioClaimRoom.isEmpty())releaseSquadAudio(true);
            micPermRoom="";micPermRequested=false;audioBlocked=false;audioProblem="";return;
        }
        if(!key.equals(micPermRoom)){
            releaseSquadAudio(true);micPermRoom=key;
            micPermRequested=false;audioBlocked=false;audioProblem="";
        }
        if(!canClaim()){
            if(!audioClaimRoom.isEmpty())releaseSquadAudio(true);
            if(appForeground&&audioResumed&&hasWindowFocus()&&!canRecord()&&!micPermRequested&&view.squadRadioActive()
                    && !"desktop".equals(view.teamState().radio.strategy))promptSquadMicPermission();
            return;
        }
        if(!key.equals(audioClaimRoom)){
            audioClaimRoom=key;claimPhone();return;
        }
        if(phoneLease>0&&phoneLease!=view.teamState().radio.lease){
            stopPhoneLocally();if(!heartPending)claimPhone();return;
        }
        if(phoneLease>0&&phoneUntil>android.os.SystemClock.elapsedRealtime())
            squadAudio.update(view.teamState(),phoneLease,phoneUntil,view.pttHeld());
        else squadAudio.stop();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_MIC) {
            // 离线语音指令 / 语音唤醒 / 声纹（与官方小队对讲共用同一 RECORD_AUDIO 权限，互不影响）
            boolean ok = grantResults != null && grantResults.length > 0
                    && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            int kind = micPendingKind;
            micPendingKind = 0;
            if (kind == 3) {
                if (ok) view.notify(Lang.t("已获得麦克风权限，请再次按住「按住朗读」"), true);
                else view.notify(Lang.t("未授予麦克风权限，无法录入声纹"), false);
                return;
            }
            if (kind == 2) {
                if (ok) {
                    if (vc != null) vc.setWakeConfig(vcWake, vcWakePresets, vcWakeCustom, vcWakeSens);
                    view.notify(Lang.t("已获得麦克风权限，回到主驾驶舱说唤醒词即可"), true);
                } else {
                    vcWake = false;
                    prefs.edit().putBoolean("vc_wake", false).commit();
                    view.setVoiceWakePrefs(false, vcWakePresets, vcWakeCustom, vcWakeSens);
                    if (vc != null) vc.setWakeConfig(false, vcWakePresets, vcWakeCustom, vcWakeSens);
                    view.notify(Lang.t("未授予麦克风权限，语音唤醒已关闭"), false);
                }
                return;
            }
            if (ok) {
                // 授权弹窗期间手指已经松开了，这里不自动开录，提示用户重新按住说话
                view.notify(Lang.t("已获得麦克风权限，请再次按住说话"), true);
            } else {
                view.notify(Lang.t("未授予麦克风权限，无法使用语音指令"), false);
                view.setVoiceCmdError("未授予麦克风权限（可在 系统设置 → 应用 → 星盒 → 权限 里开启麦克风）");
            }
            return;
        }
        if (requestCode == REQ_RECORD_AUDIO) {
            boolean granted = grantResults != null && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED;
            if (!granted) {
                // 保持 micPermRequested=true，避免 syncSquadAudio 立即再次弹窗；重进小队或按对讲机说话可重试
                micPermRequested = true;
                final String denied = Lang.t("需要麦克风权限才能使用小队对讲机");
                try {
                    if (view != null) view.notifyEssential(denied, false);
                    else new StarDialog.Builder(this).title(Lang.t("小队对讲")).message(denied)
                            .positive(Lang.t("知道了"), null).show();
                } catch (Exception ignored) {}
            }
            syncSquadAudio();
        }
    }

    @Override
    public void onInputDismiss() {
        try { if (input != null) { input.clearFocus(); input.setVisibility(android.view.View.GONE); } } catch (Throwable t) {}
        try {
            android.view.inputmethod.InputMethodManager im = (android.view.inputmethod.InputMethodManager) getSystemService(android.content.Context.INPUT_METHOD_SERVICE);
            if (im != null && getWindow() != null && getWindow().getDecorView() != null) im.hideSoftInputFromWindow(getWindow().getDecorView().getWindowToken(), 0);
        } catch (Throwable t) {}
    }

    public void onInputRequested(String field, String current) {
        onInputRequested(field, current, current == null ? 0 : current.length());
    }

    @Override
    public void onInputRequested(String field, String current, int cursor) {
        inputInternal = true;
        input.setText(current == null ? "" : current);
        int n = input.getText().length();
        int pos = Math.max(0, Math.min(cursor, n));
        input.setSelection(pos);
        inputInternal = false;
        view.setInputCursor(pos);
        showKeyboard();
    }

    @Override
    public void onLinkApply(String host, String code) { onLinkApply(host, code, null); }

    /**
     * 17.0.6 r6: EXE parity — the link panel now has a device-name field; carry it into the pairing
     * request (previously hard-coded to Build.MODEL).
     */
    @Override
    public void onLinkApply(String host, String code, String deviceName) {
        hideKeyboard();
        final String devName = (deviceName == null || deviceName.trim().isEmpty()) ? "StarBox · Android"
                : deviceName.trim().substring(0, Math.min(48, deviceName.trim().length()));
        if (pairing) {
            pairingGeneration++; pairing = false;
            // 17.0.6 #29：手动取消自动发起的申请 → 该地址同样进入冷却，避免下个周期又自动重发
            if (autoPairing && !autoPairHost.isEmpty()) {
                autoSkipHost = autoPairHost;
                autoSkipUntil = android.os.SystemClock.elapsedRealtime() + AUTO_SKIP_COOLDOWN_MS;
                view.setAutoConnectStatus("");
            }
            autoPairing = false; autoPairHost = "";
            view.setPairStatus("已取消本机申请 · 如电脑仍有提示请拒绝",false,false);
            return;
        }
        final String target = normalizeAddress(host);
        final String digits = code == null ? "" : code.trim();
        if (target.isEmpty()) { view.setPairStatus("请输入有效的星桥地址和端口",client.isConnected(),false); return; }
        if (!digits.isEmpty() && !digits.matches("[0-9]{6}")) {
            view.setPairStatus("配对码应为六位数字，未要求时可留空",client.isConnected(),false); return;
        }
        if (target.equals(client.getHost()) && client.isConnected() && digits.isEmpty()) {
            refreshActions(); refreshVoice(); onSquadApi("state",new JSONObject());
            view.setPairStatus("已授权 · 正在刷新状态",true,false);
            return;
        }
        final int generation = ++pairingGeneration;
        pairing = true;
        releaseSquadAudio(true);
        if (!client.getToken().isEmpty()) client.logout();
        grants.edit().clear().commit();
        client.bind(target,"");
        onDisconnected("pairing");
        remembered = false; customUploaded = false;
        prefs.edit().putString("host",target).apply();
        view.setHost(target); view.clearPairCode();
        view.setPairStatus("正在请求电脑确认…",false,true);
        new Thread(() -> {
            try {
                JSONObject request = new JSONObject().put("name",devName).put("platform","android");
                if (!digits.isEmpty()) request.put("code",digits);
                JSONObject pair = TelemetryClient.pairing(target,"request",request);
                if (!pair.optBoolean("ok")) {
                    pairFailed(generation, "申请被拒 · 核对配对码或稍后重试"); return;
                }
                String id = pair.getString("requestId"), secret = pair.getString("secret");
                JSONObject poll = new JSONObject().put("requestId",id).put("secret",secret);
                main.post(() -> {
                    if (generation == pairingGeneration)
                        view.setPairStatus("等待电脑批准 · 可在电脑选择记住设备",false,true);
                });
                long until = android.os.SystemClock.elapsedRealtime()+120000L;
                while (generation == pairingGeneration && android.os.SystemClock.elapsedRealtime() < until) {
                    Thread.sleep(2000L);
                    if (generation != pairingGeneration) return;
                    JSONObject result = TelemetryClient.pairing(target,"status",poll);
                    String state = result.optString("status","");
                    if ("pending".equals(state)) continue;
                    if ("approved".equals(state) && result.optBoolean("ok")) {
                        final String token = result.getString("token");
                        final boolean remember = result.optBoolean("remember",false);
                        if (!BridgeFinder.proves(target,token)) {
                            pairFailed(generation,"星桥身份验证失败，请核对地址并重新申请"); return;
                        }
                        main.post(() -> {
                            if (generation != pairingGeneration || isDestroyed()) return;
                            pairing = false;
                            autoPairing = false; autoPairHost = "";   // 17.0.6 #29：自动申请已通过，清掉发起标记
                            remembered = remember && grants.edit().putString("host",target).putString("device",token).commit();
                            if (!remembered) grants.edit().clear().apply();
                            view.setPairStatus("电脑已批准 · 正在连接",false,false);
                            client.bind(target,token);
                            view.notifyEssential(remember && !remembered ? "设备授权未能写入，仅本次有效" : "电脑已批准配对",true);
                        });
                        return;
                    }
                    pairFailed(generation, "denied".equals(state) ? "电脑已拒绝配对" : "配对已失效，请重试");
                    return;
                }
                pairFailed(generation,"等待批准超时，请重新申请");
            } catch (Exception e) { pairFailed(generation,"星桥未响应 · 检查网络、地址、端口与版本"); }
        },"starbox-pair").start();
    }

    /** 17.0.6 r6: "重新连接" in the link panel — reconnect to the bound bridge with the stored token. */
    @Override
    public void onLinkReconnect() {
        hideKeyboard();
        if (client == null || isDestroyed()) return;
        String tok = client.getToken();
        if (tok == null || tok.isEmpty()) { onLinkApply(client.getHost(), "", "StarBox · Android"); return; }
        view.setPairStatus("正在重新连接…", false, true);
        client.bind(client.getHost(), tok);
    }
    private void pairFailed(int generation, String reason) {
        main.post(() -> {
            if (generation != pairingGeneration || isDestroyed()) return;
            pairing = false;
            // 17.0.6 #29：自动发起的申请被拒/超时 → 该地址进入冷却，避免每 5 秒反复骚扰电脑，冷却结束后下一次发现再试
            if (autoPairing) {
                autoPairing = false;
                if (!autoPairHost.isEmpty()) {
                    autoSkipHost = autoPairHost;
                    autoSkipUntil = android.os.SystemClock.elapsedRealtime() + AUTO_SKIP_COOLDOWN_MS;
                }
                autoPairHost = "";
                view.setAutoConnectStatus("");
            }
            view.setPairStatus(reason,false,false); view.notifyEssential(reason,false);
        });
    }

    @Override
    public void onCheckUpdate() {
        manualUpdateCheck();
    }

    @Override public void onKeyFeedback(int sound, boolean haptic, int level) {
        onKeyFeedback(sound, haptic, level, fbVolume);
    }
    @Override public void onKeyFeedback(int sound, boolean haptic, int level, int volume) {
        int ns = sound >= 0 ? Math.max(0, Math.min(KEY_SOUND_MAX, sound)) : fbSound;
        int nv = sound >= 0 ? Math.max(0, Math.min(100, volume)) : fbVolume;
        boolean nh = haptic;
        int nl = Math.max(0, Math.min(100, level));
        if (ns != fbSound || nv != fbVolume || nh != fbHaptic || nl != fbHapticLevel) {
            fbSound = ns; fbVolume = nv; fbHaptic = nh; fbHapticLevel = nl;
            // commit() writes synchronously so a swipe-away right after changing a setting cannot
            // lose the preference (HyperOS / EMUI aggressively kills background processes).
            prefs.edit().putInt("key_sound", fbSound).putInt("key_volume", fbVolume)
                    .putBoolean("key_haptic", fbHaptic).putInt("key_haptic_str", fbHapticLevel).commit();
        }
        if (sound >= 0) playKeySound(fbSound, fbVolume);
        if (fbHaptic && fbHapticLevel > 0) vibrateKey(fbHapticLevel);
    }
    @Override public void onKeySound(int sound, int volume) {
        int s = Math.max(0, Math.min(KEY_SOUND_MAX, sound));
        int v = Math.max(0, Math.min(100, volume));
        if (s > 0 && v > 0) playKeySound(s, v);
    }

    @Override public void onKeySoundSourceChanged(int source) {
        fbSource = (source == 0 || source == 1 || source == -1) ? source : 1;
        prefs.edit().putInt("key_sound_source", fbSource).commit();
        if (fbSource != 1) stopActiveAudio();
    }

    /** 17.0.4-r3: long-press "自定义音效" → system document picker restricted to audio files. */
    @Override public void onPickCustomSound() {
        try {
            Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
            i.addCategory(Intent.CATEGORY_OPENABLE);
            i.setType("audio/*");
            startActivityForResult(i, REQ_CUSTOM_SOUND);
        } catch (Exception e) {
            try {
                Intent j = new Intent(Intent.ACTION_GET_CONTENT);
                j.addCategory(Intent.CATEGORY_OPENABLE);
                j.setType("audio/*");
                startActivityForResult(Intent.createChooser(j, "选择音频文件"), REQ_CUSTOM_SOUND);
            } catch (Exception e2) {
                view.notify(Lang.t("无法打开文件管理器"), false);
            }
        }
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_SOCIAL) {
            socialOpen = false;
            if (resultCode == RESULT_OK && data != null && view != null && data.hasExtra("unread")) {
                view.setSocialUnread(data.getIntExtra("unread", 0));
            }
            refreshSocialBadge();
            return;
        }
        if (requestCode == REQ_QR_SCAN) {
            // 17.0.6 #17b：扫码成功 → 回填地址并直接申请配对（配对码留空：星桥「始终允许」直接通过，否则等电脑批准）
            if (resultCode == RESULT_OK && data != null) {
                String host = data.getStringExtra("host");
                if (host != null && !host.isEmpty() && view != null) {
                    view.offerHost(host);
                    onLinkApply(host, "", view.linkDeviceName());
                }
            }
            return;
        }
        if (requestCode != REQ_CUSTOM_SOUND || resultCode != RESULT_OK || data == null || data.getData() == null) return;
        final Uri uri = data.getData();
        String mime = null;
        try { mime = getContentResolver().getType(uri); } catch (Exception ignored) {}
        final String disp = queryDisplayName(uri);
        String lower = disp.toLowerCase();
        boolean audioMime = mime != null && mime.startsWith("audio/");
        boolean audioExt = lower.matches(".*\\.(mp3|wav|ogg|oga|m4a|aac|flac|opus|amr|mid|midi|wma)$");
        if (!audioMime && !audioExt) {
            view.notify(Lang.t("仅支持音频文件"), false);
            return;
        }
        final String m = mime;
        new Thread(() -> {
            try (InputStream in = getContentResolver().openInputStream(uri)) {
                if (in == null) throw new Exception("stream");
                String ext = ".audio";
                int dot = disp.lastIndexOf('.');
                if (dot > 0 && disp.substring(dot).toLowerCase().matches("\\.[a-z0-9]{1,5}")) ext = disp.substring(dot).toLowerCase();
                else if (m != null) { if (m.contains("mpeg")) ext = ".mp3"; else if (m.contains("wav")) ext = ".wav"; else if (m.contains("ogg")) ext = ".ogg"; else if (m.contains("mp4") || m.contains("m4a")) ext = ".m4a"; else if (m.contains("flac")) ext = ".flac"; }
                File f = new File(getFilesDir(), "key_custom" + ext);
                try (FileOutputStream fo = new FileOutputStream(f)) {
                    byte[] buf = new byte[8192]; int n;
                    while ((n = in.read(buf)) > 0) fo.write(buf, 0, n);
                }
                final String path = f.getAbsolutePath();
                final String label = disp.isEmpty() ? ("custom" + ext) : disp;
                runOnUiThread(() -> {
                    String oldPath = customSoundPath;
                    customSoundPath = path; customSoundLabel = label; customUploaded = false;
                    prefs.edit().putString("key_custom_path", path).putString("key_custom_name", label).commit();
                    if (!oldPath.isEmpty() && !oldPath.equals(path)) { try { new File(oldPath).delete(); } catch (Exception ignored) {} }
                    prepareCustomPlayer();
                    view.setCustomSoundName(label);
                    view.notify(Lang.t("自定义音效已设置 · 长按更换，点按播放"), true);
                });
            } catch (Exception ex) {
                runOnUiThread(() -> view.notify(Lang.t("读取音频文件失败"), false));
            }
        }, "sb-custom-sound").start();
    }

    private String queryDisplayName(Uri uri) {
        String name = "";
        try (android.database.Cursor c = getContentResolver().query(uri, null, null, null, null)) {
            if (c != null) {
                int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (idx >= 0 && c.moveToFirst()) name = c.getString(idx);
            }
        } catch (Exception ignored) {}
        if (name == null || name.isEmpty()) {
            String last = uri.getLastPathSegment();
            name = last == null ? "" : last.substring(last.lastIndexOf('/') + 1);
        }
        return name;
    }

    /** Build one cached static AudioTrack per preset — no per-click allocation, zero audible lag. */
    private AudioTrack buildPresetTrack(int kind) {
        final int sr = 44100;
        float dur; float decay; int wave;
        switch (kind) {
            case 1: dur = 0.055f; decay = 55f; wave = 1; break;
            case 2: dur = 0.085f; decay = 22f; wave = 2; break;
            case 3: dur = 0.060f; decay = 62f; wave = 3; break;
            case 4: dur = 0.280f; decay = 11f; wave = 4; break;
            case 6: dur = 0.085f; decay = 42f; wave = 6; break;   // 玻璃
            case 7: dur = 0.060f; decay = 55f; wave = 7; break;   // 木鱼
            case 8: dur = 0.090f; decay = 40f; wave = 8; break;   // 脉冲
            case 9: dur = 0.380f; decay = 8f; wave = 9; break;    // 钟声
            default: dur = 0.060f; decay = 55f; wave = 1; break;
        }
        int n = (int) (sr * dur);
        short[] buf = new short[n];
        float amp = 0.55f;
        double phase = 0;
        for (int i = 0; i < n; i++) {
            // 去掉开头 120 采样(约 2.7ms)的静音斜坡并从第 0.25 采样起振：按键按下第一帧就有声
            float t = (i + 0.25f) / (float) sr;
            float env = (float) Math.exp(-decay * t);
            if (i > n - 240) env *= (n - i) / 240f;
            float v;
            if (wave == 1) {
                v = (float) (Math.sin(2 * Math.PI * 1900f * t) * 0.7 + Math.sin(2 * Math.PI * 2800f * t) * 0.3);
            } else if (wave == 2) {
                double f = 360 + (1080 - 360) * (t / dur);
                phase += 2 * Math.PI * f / sr;
                v = (float) Math.sin(phase);
            } else if (wave == 3) {
                double sq = Math.sin(2 * Math.PI * 420f * t);
                v = (float) ((sq >= 0 ? 1.0 : -1.0) * 0.35 + Math.sin(2 * Math.PI * 840f * t) * 0.45 + Math.sin(2 * Math.PI * 2100f * t) * 0.2);
            } else if (wave == 4) {
                v = (float) ((Math.sin(2 * Math.PI * 880f * t) + Math.sin(2 * Math.PI * 1109f * t) + Math.sin(2 * Math.PI * 1319f * t)) / 3f);
            } else if (wave == 6) {
                // 玻璃: two bright falling sines (2600→2200, 3900→3300)
                v = (float) (Math.sin(2 * Math.PI * (2600f + (2200f - 2600f) * (t / dur)) * t) * 0.72
                        + Math.sin(2 * Math.PI * (3900f + (3300f - 3900f) * (t / dur)) * t) * 0.28);
            } else if (wave == 7) {
                // 木鱼: short woody triangle-ish 560→380 + low 280 body
                double ph = 2 * Math.PI * (560f * t + (380f - 560f) * t * t / (2f * dur));
                double p = ph / (2 * Math.PI);
                float tri = (float) (2 * Math.abs(2 * (p - Math.floor(p + 0.5))) - 1);
                v = tri * 0.85f + (float) Math.sin(2 * Math.PI * 280f * t) * 0.35f;
            } else if (wave == 8) {
                // 脉冲: square 660→940 + sine 1320→1560
                double ph = 2 * Math.PI * (660f * t + (940f - 660f) * t * t / (2f * dur));
                float sq = Math.sin(ph) >= 0 ? 0.32f : -0.32f;
                v = sq + (float) Math.sin(2 * Math.PI * (1320f + (1560f - 1320f) * (t / dur)) * t) * 0.62f;
            } else {
                // 钟声: bell partials 1320 / 1760 / 2640
                v = (float) (Math.sin(2 * Math.PI * 1320f * t) * 0.36 + Math.sin(2 * Math.PI * 1760f * t) * 0.26
                        + Math.sin(2 * Math.PI * 2640f * t) * 0.18);
            }
            buf[i] = (short) (Math.max(-1f, Math.min(1f, v * amp * env)) * 32767f);
        }
        try {
            AudioAttributes.Builder attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_GAME)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION);
            // FLAG_LOW_LATENCY 是 API 29 才加入的常量；低版本直接跳过，避免传递未知 flag
            if (Build.VERSION.SDK_INT >= 29) attrs.setFlags(AudioAttributes.FLAG_LOW_LATENCY);
            AudioTrack.Builder builder = new AudioTrack.Builder()
                    .setAudioAttributes(attrs.build())
                    .setAudioFormat(new AudioFormat.Builder()
                            .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                            .setSampleRate(sr).setChannelMask(AudioFormat.CHANNEL_OUT_MONO).build())
                    .setBufferSizeInBytes(buf.length * 2)
                    .setTransferMode(AudioTrack.MODE_STATIC);
            // setPerformanceMode 是 API 26 才加入的方法；minSdk 24/25 直接调用会抛 NoSuchMethodError
            if (Build.VERSION.SDK_INT >= 26) {
                try { builder.setPerformanceMode(AudioTrack.PERFORMANCE_MODE_LOW_LATENCY); } catch (Throwable ignored) {}
            }
            AudioTrack tr = builder.build();
            tr.write(buf, 0, buf.length);
            return tr;
        } catch (Throwable e) {
            return null;
        }
    }

    private void prepareCustomPlayer() {
        if (customPlayer != null) { try { customPlayer.release(); } catch (Exception ignored) {} customPlayer = null; }
        if (customPool != null) { try { customPool.release(); } catch (Exception ignored) {} customPool = null; }
        customSoundId = 0; customStreamId = 0; customPoolLoaded = false;
        if (customSoundPath.isEmpty() || !new File(customSoundPath).isFile()) return;
        // 首选预加载 SoundPool：首次点击即出声，从头播放且最多 4 路叠加
        try {
            // v12: up to 4 overlapping custom clips — pressing quickly never cuts the previous one
            SoundPool sp = new SoundPool.Builder().setMaxStreams(4)
                    .setAudioAttributes(new AudioAttributes.Builder()
                            .setUsage(AudioAttributes.USAGE_GAME)
                            .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build())
                    .build();
            sp.setOnLoadCompleteListener((pool, sampleId, status) -> {
                if (status == 0 && pool == customPool) { customSoundId = sampleId; customPoolLoaded = true; }
            });
            customPool = sp;
            customSoundId = sp.load(customSoundPath, 1);
        } catch (Exception ignored) { customPool = null; customSoundId = 0; customPoolLoaded = false; }
        try {
            MediaPlayer mp = new MediaPlayer();
            mp.setAudioAttributes(new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_GAME)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION).build());
            mp.setDataSource(customSoundPath);
            mp.prepare();
            customPlayer = mp;
        } catch (Exception e) {
            customPlayer = null;
        }
    }

    /** Stop every key tone (only used when sound is switched off / routed away — normal taps overlap). */
    private void stopActiveAudio() {
        synchronized (audioLock) {
            for (AudioTrack tr : activeTracks) {
                try { if (tr != null) tr.stop(); } catch (Exception ignored) {}
            }
            activeTracks.clear();
        }
        if (customPool != null) {
            try { customPool.autoPause(); } catch (Exception ignored) {}
        }
        customStreamId = 0;
        if (customPlayer != null) {
            try { if (customPlayer.isPlaying()) customPlayer.pause(); } catch (Exception ignored) {}
            try { customPlayer.seekTo(0); } catch (Exception ignored) {}
        }
    }

    private void playLocalPreset(int kind, int volPct) {
        int k = Math.max(1, Math.min(KEY_SOUND_MAX, kind));
        AudioTrack tr;
        int voice;
        synchronized (presetTracks) {
            voice = presetVoice[k] % PRESET_VOICES;
            presetVoice[k] = voice + 1;
            tr = presetTracks[k][voice];
            if (tr == null) { tr = buildPresetTrack(k); presetTracks[k][voice] = tr; }
        }
        if (tr == null) return;
        try { if (tr.getPlayState() != AudioTrack.PLAYSTATE_STOPPED) tr.stop(); } catch (Exception ignored) {}
        try { tr.setPlaybackHeadPosition(0); } catch (Exception ignored) { try { tr.reloadStaticData(); } catch (Exception ignored2) {} }
        try {
            tr.setVolume(Math.max(0f, Math.min(1f, volPct / 100f)));
            tr.play();
            synchronized (audioLock) {
                if (!activeTracks.contains(tr)) activeTracks.add(tr);
                while (activeTracks.size() > KEY_SOUND_MAX * PRESET_VOICES) activeTracks.remove(0);
            }
        } catch (Exception ignored) {}
    }

    private void playLocalCustom(int volPct) {
        float g = Math.max(0f, Math.min(1f, volPct / 100f));
        if (customPool != null && customPoolLoaded && customSoundId != 0) {
            try {
                customStreamId = customPool.play(customSoundId, g, g, 1, 0, 1f);
                if (customStreamId != 0) return;
            } catch (Exception ignored) {}
        }
        if (customPlayer == null) prepareCustomPlayer();
        if (customPlayer == null) return;
        try {
            customPlayer.setVolume(g, g);
            customPlayer.seekTo(0);
            customPlayer.start();
        } catch (Exception ignored) {}
    }

    /** 17.0.4-r3: key tone routed to the connected bridge PC via POST /api/key-sound. */
    private void playKeySound(int kind, int volPct) {
        if (kind <= 0 || volPct <= 0) { stopActiveAudio(); return; }
        if (fbSource == -1) { stopActiveAudio(); return; }
        // A14：按键音优先本机低延迟 AudioTrack 直出，不再等待网络/电脑回传（旧 PC 转发路径约 0.5s 延迟）。
        if (kind == KEY_SOUND_CUSTOM) {
            if (customSoundPath.isEmpty()) return;
            playLocalCustom(volPct);
        } else if (kind >= 1 && kind <= KEY_SOUND_MAX) {
            playLocalPreset(kind, volPct);
        }
        if (fbSource == 0 && client != null && client.activeSession() != null) sendComputerKeySound(kind, volPct);
    }

    private void sendComputerKeySound(final int kind, final int volPct) {
        final TelemetryClient.Session session = client.activeSession();
        if (session == null) return;
        final String token = session.token;
        final String filePath = customSoundPath;
        audioExec.execute(() -> {
            HttpURLConnection c = null;
            try {
                if (!client.active(session)) return;
                String host = session.host;
                JSONObject o = new JSONObject();
                // PC bridge wire ids match the local ids: 1–4 classic, 5 custom, 6–9 new presets.
                int wireKind = kind;
                o.put("kind", wireKind);
                o.put("volume", volPct);
                boolean withData = false;
                if (wireKind == 5) {
                    File f = new File(filePath);
                    if (!f.isFile()) return;
                    if (!customUploaded) {
                        byte[] raw = new byte[(int) f.length()];
                        try (InputStream in = new java.io.FileInputStream(f)) {
                            int off = 0, n;
                            while (off < raw.length && (n = in.read(raw, off, raw.length - off)) > 0) off += n;
                        }
                        o.put("data", Base64.encodeToString(raw, Base64.NO_WRAP));
                        o.put("name", f.getName());
                        withData = true;
                    }
                }
                byte[] body = o.toString().getBytes("UTF-8");
                c = (HttpURLConnection) new URL("http://" + host + "/api/key-sound").openConnection();
                c.setInstanceFollowRedirects(false);
                c.setConnectTimeout(1500);
                c.setReadTimeout(6000);
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                if (token != null && !token.isEmpty()) c.setRequestProperty("X-Device-Token", token);
                c.setFixedLengthStreamingMode(body.length);
                try (OutputStream os = c.getOutputStream()) { os.write(body); }
                int code = c.getResponseCode();
                if (withData && code >= 200 && code < 300) customUploaded = true;
            } catch (Exception ignored) {
                // keep quiet: a brief bridge outage must not spam the cockpit
            } finally {
                if (c != null) c.disconnect();
            }
        });
    }

    private void vibrateKey(int level) {
        try {
            if (!fbHaptic || level <= 0) return;
            Vibrator v = (Vibrator) getSystemService(Context.VIBRATOR_SERVICE);
            if (v == null || !v.hasVibrator()) return;
            int lv = Math.max(0, Math.min(100, level));
            long dur = 16L + Math.round(lv * 0.30f);
            if (Build.VERSION.SDK_INT >= 26 && v.hasAmplitudeControl()) {
                int amp = 35 + Math.round(lv * 2.15f);
                v.vibrate(VibrationEffect.createOneShot(dur, Math.max(1, Math.min(255, amp))));
            } else {
                v.vibrate(dur);
            }
        } catch (Exception ignored) {}
    }

    @Override public void onOpenFeedback() {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("https://docs.qq.com/form/page/DWExXTFZoYUdOWVNQ"));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            view.notify(Lang.t("无法打开浏览器"), false);
        }
    }

    @Override public void onOpenKofi() {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("https://ko-fi.com/fuyoosc"));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            view.notify(Lang.t("无法打开浏览器"), false);
        }
    }

    @Override public void onOpenSupport() {
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse("https://ifdian.net/a/StarBoxSC/plan"));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
        } catch (Exception e) {
            view.notify(Lang.t("无法打开浏览器"), false);
        }
    }

    @Override public void onOpenSystemHaptics() {
        // Haptic feedback follows the system settings. StarBox never writes system settings and never
        // needs no special permission; tapping the button simply guides the user to the system page.
        try {
            startActivity(new Intent(Settings.ACTION_SETTINGS));
        } catch (Exception ignored) {}
        view.notifyEssential(Lang.t("请到手机系统设置中开启触感反馈或震动；星盒按钮震动会跟随系统开关。"), false);
    }

    @Override public void onIslandNotify(boolean on) {
        islandNotify = on;
        prefs.edit().putBoolean("island_notify", on).commit();
        NotificationHelper.invalidateCaches();
        if (on && islandDeviceOk && !NotificationHelper.hasFocusPermission(this)) {
            view.notify("岛通知已开启，但系统尚未授予焦点通知权限，将先以普通通知提醒", false);
        }
    }

    @Override
    public void onUpdateChoice(boolean update, String version, String url) {
        if (!update) {
            // "否": remember this version so later launches stay quiet until an even newer one appears
            if (version != null && !version.isEmpty()) {
                prefs.edit().putString("update_skip_version", version).commit();
            }
            return;
        }
        UpdateChecker.Info selected=candidate;
        if(selected==null||!selected.version.equals(version)||!selected.detail().equals(url)) {
            view.notifyEssential("更新确认已失效，请重新检查",false);return;
        }
        beginDownload(selected);
    }

    // ----------------------------------------------------------- voice (VerseCopilot via single bridge)
    private void refreshVoice() {
        if (!client.isConnected()) return;
        final TelemetryClient.Session session = client.activeSession();
        if (session == null) return;
        if (voiceFlushing || voicePostPending > 0) return;
        final long read=++voiceReadSequence, epoch=voiceEpoch;
        final String host = session.host, token = session.token;
        new Thread(() -> {
            VoiceState st = VoiceClient.getStateSync(host, token);
            if (st == null) return;
            main.post(() -> { if (bridgeLive && client.active(session) && epoch==voiceEpoch && read==voiceReadSequence && !voiceFlushing && voicePostPending==0) view.setVoiceState(st); });
        }, "voice-state").start();
    }

    private static String voiceQueueKey(String host) {
        return host.isEmpty() ? "voice_pending" : "voice_pending_" + host;
    }

    private void saveVoicePending() {
        if (!prefs.edit().putString(voiceQueueKey(voiceOwner),VoiceClient.pendingToJson(view.getVoicePending())).commit())
            view.notifyEssential("语音设置暂存失败，当前修改只在内存中保留",false);
    }

    private void bindVoiceTarget(String target) {
        if (target.equals(voiceOwner)) return;
        // A first-time preview can be adopted once. Existing drafts belong to their approved PC.
        if (voiceOwner.isEmpty()) {
            if (!prefs.edit().putString("voice_owner",target)
                    .putString(voiceQueueKey(target),VoiceClient.pendingToJson(view.getVoicePending()))
                    .remove("voice_pending").commit()) {
                view.notifyEssential("无法保存语音设置的目标电脑",false);
            }
        } else {
            view.changeVoiceTarget(VoiceClient.pendingFromJson(prefs.getString(voiceQueueKey(target),"")));
            prefs.edit().putString("voice_owner",target).apply();
        }
        voiceOwner = target;
    }

    private void onBridgeBecameLive() {
        TelemetryClient.Session session=client.activeSession();
        if(session==null) {bridgeLive=false;return;}
        bindVoiceTarget(session.host);
        if (!voicePollArmed) {
            voicePollArmed = true;
            main.removeCallbacks(voicePollTask);
            main.postDelayed(voicePollTask, 1500);
        }
        VoicePending snap = new VoicePending();
        snap.copyFrom(view.getVoicePending());
        if (snap.isEmpty()) {
            refreshVoice();
        } else {
            flushVoicePending(snap);
        }
    }

    private boolean activeVoice(TelemetryClient.Session session,long epoch) {
        return epoch==voiceEpoch && bridgeLive && client.active(session);
    }

    private void sendVoicePart(TelemetryClient.Session session,long epoch,String path,JSONObject body,
                               int timeout,VoicePending sent) throws java.io.IOException {
        if (!activeVoice(session,epoch)) throw new java.io.IOException();
        VoiceClient.Result result=VoiceClient.postSync(session.host,session.token,path,body,timeout);
        if (!result.ok || !activeVoice(session,epoch)) throw new java.io.IOException();
        main.post(()->{
            if (!activeVoice(session,epoch)||!voiceOwner.equals(session.host)) return;
            view.getVoicePending().acknowledge(sent);
            saveVoicePending();
        });
    }

    /** Serializing the flush with live changes keeps the latest user edit last on the PC. */
    private void flushVoicePending(final VoicePending p) {
        final TelemetryClient.Session session=client.activeSession();
        if (voiceFlushing || session==null || !voiceOwner.equals(session.host)) return;
        voiceFlushing=true;
        final long epoch=voiceEpoch;
        voiceReadSequence++;
        voiceExec.submit(()->{
            boolean complete=false;
            try {
                if (!p.preset.isEmpty()) {
                    VoicePending sent=new VoicePending();sent.preset=p.preset;
                    sendVoicePart(session,epoch,"/api/voice/preset",new JSONObject().put("preset",p.preset),9000,sent);
                }
                VoicePending settings=p.settingsOnly();
                if (!settings.isEmpty()) {
                    JSONObject b = new JSONObject();
                    if (p.muteSet) b.put("mute",p.mute);
                    if (p.volumeSet) b.put("volume",p.volume);
                    if (p.rateSet) b.put("voice_rate",p.rate);
                    if (!p.language.isEmpty()) b.put("language",p.language);
                    if (!p.voiceId.isEmpty()) b.put("voice_id",p.voiceId);
                    if (!p.voiceFx.isEmpty()) b.put("voice_fx",p.voiceFx);
                    if (p.sfxSet) b.put("sfx_enabled",p.sfx);
                    for (java.util.Map.Entry<String,String> e:p.tune.entrySet()) b.put(e.getKey(),Integer.parseInt(e.getValue()));
                    if (!p.hfFreq.isEmpty()) b.put("hf_alert_freqs",new JSONObject(p.hfFreq));
                    sendVoicePart(session,epoch,"/api/voice/settings",b,9000,settings);
                }
                for (java.util.Map.Entry<String,Boolean> e:p.alerts.entrySet()) {
                    VoicePending sent=new VoicePending();sent.alerts.put(e.getKey(),e.getValue());
                    JSONObject b=new JSONObject().put("key",e.getKey()).put("value",e.getValue());
                    sendVoicePart(session,epoch,"/api/voice/toggle",b,9000,sent);
                }
                if (p.ai) {
                    VoicePending sent=new VoicePending();sent.ai=true;
                    sent.aiKey=p.aiKey;sent.aiBase=p.aiBase;sent.aiModel=p.aiModel;
                    JSONObject b=new JSONObject().put("test",false);
                    if (!p.aiKey.isEmpty()) b.put("api_key",p.aiKey);
                    if (!p.aiBase.isEmpty()) b.put("base_url",p.aiBase);
                    if (!p.aiModel.isEmpty()) b.put("model",p.aiModel);
                    sendVoicePart(session,epoch,"/api/voice/ai",b,15000,sent);
                }
                complete=true;
            } catch (Exception ignored) {
                // Leave every unconfirmed item queued. Never surface the request or key.
            } finally {
                final boolean ok=complete;
                main.post(()->{
                    if(epoch!=voiceEpoch)return;
                    voiceFlushing=false;
                    if(!activeVoice(session,epoch)) return;
                    if(ok&&view.getVoicePending().isEmpty())view.notify("离线语音设置已同步",true);
                    else view.notify("还有未同步的语音设置，已保留",false);
                    refreshVoice();
                });
            }
        });
    }

    private void runVoicePost(final String path, final JSONObject body, final int readTimeout, final String okMsg, final boolean isAi, final boolean aiTest) {
        final TelemetryClient.Session session = client.activeSession();
        if (session == null) return;
        final String host = session.host, token = session.token;
        // 17.0.6Sigma：语音设置按点击顺序串行提交；回包期间不回灌旧状态，避免快速连点被旧音量覆盖。
        voicePostPending++;
        voiceReadSequence++;
        final long epoch=voiceEpoch, revision=controlRevision;
        final boolean hint="/api/voice/autoland".equals(path);
        voiceExec.submit(() -> {
            if (!activeVoice(session,epoch) || hint && revision!=controlRevision) { main.post(() -> voicePostPending = Math.max(0, voicePostPending - 1)); return; }
            VoiceClient.Result r = VoiceClient.postSync(host, token, path, body, readTimeout);
            main.post(() -> {
                voicePostPending = Math.max(0, voicePostPending - 1);
                if (!activeVoice(session,epoch) || hint && revision!=controlRevision) return;
                if (r.state != null && voicePostPending == 0) view.setVoiceState(r.state);
                if (isAi) {
                    if (!r.ok) {
                        view.notify("AI 大脑操作失败：" + (r.error.isEmpty() ? "星桥未响应" : r.error), false);
                    } else if (aiTest) {
                        boolean good = r.aiOk;
                        view.notify(good ? (r.message.isEmpty() ? "AI 大脑连接正常 · 已生效" : r.message) : "AI 已保存，但测试未通过 · 可先不接 AI 使用", good);
                    } else {
                        view.notify(okMsg, true);
                    }
                } else if (!r.ok) {
                    view.notify("语音操作失败：" + (r.error.isEmpty() ? "星桥未响应" : r.error), false);
                    refreshVoice();
                } else if ("/api/voice/settings".equals(path) && (body.has("volume") || body.has("hf_alert_freqs"))) {
                    // 音量/高频播报频率每次点击已即时反馈当前值；串行回包不再重复弹滞后气泡（此前回包里的英文项名如 OXYGEN LOW 会被误显示为卡响应）。
                } else {
                    view.notify(r.message.isEmpty() ? okMsg : r.message, true);
                }
            });
        });
    }

    @Override public void onVoicePendingChanged() { saveVoicePending(); }

    @Override public void onVoiceSet(String field, String value) {
        try {
            JSONObject b = new JSONObject();
            if (field != null && field.startsWith("hf_alert:")) {
                JSONObject hf = new JSONObject();
                hf.put(field.substring("hf_alert:".length()), Integer.parseInt(value));
                b.put("hf_alert_freqs", hf);
            }
            else if ("mute".equals(field) || "sfx_enabled".equals(field)) b.put(field, "1".equals(value) || "true".equalsIgnoreCase(value));
            else if ("volume".equals(field) || "voice_rate".equals(field) || "alert_frequency".equals(field) || "cooldown_seconds".equals(field)
                    || "shield_critical_pct".equals(field) || "hydrogen_fuel_low_pct".equals(field) || "quantum_fuel_low_pct".equals(field)
                    || "thirst_low_pct".equals(field) || "hunger_low_pct".equals(field) || "countermeasure_low_count".equals(field)) b.put(field, Integer.parseInt(value));
            else b.put(field, value);
            runVoicePost("/api/voice/settings", b, 9000, "语音设置已生效", false, false);
        } catch (Exception e) { refreshVoice(); }
    }

    @Override public void onVoiceToggle(String key, boolean value) {
        try {
            JSONObject b = new JSONObject();
            b.put("key", key); b.put("value", value);
            runVoicePost("/api/voice/toggle", b, 9000, "播报项目已更新", false, false);
        } catch (Exception e) { refreshVoice(); }
    }

    @Override public void onVoicePreset(String preset) {
        try {
            JSONObject b = new JSONObject();
            b.put("preset", preset);
            runVoicePost("/api/voice/preset", b, 9000, "说话预设已切换", false, false);
        } catch (Exception e) { refreshVoice(); }
    }

    @Override public void onVoiceAi(String apiKey, String baseUrl, String model, boolean clear, boolean test) {
        try {
            JSONObject b = new JSONObject();
            if (clear) {
                b.put("clear", true);
                runVoicePost("/api/voice/ai", b, 12000, "已断开 AI 大脑", true, false);
            } else {
                if (apiKey != null && !apiKey.isEmpty()) b.put("api_key", apiKey);
                if (baseUrl != null && !baseUrl.isEmpty()) b.put("base_url", baseUrl);
                if (model != null && !model.isEmpty()) b.put("model", model);
                b.put("test",test);
                runVoicePost("/api/voice/ai", b, test ? 30000 : 12000, test ? "AI 大脑已保存" : "AI 大脑设置已生效", true, test);
            }
        } catch (Exception e) { refreshVoice(); }
    }

    @Override public void onVoiceTest(String text) {
        try {
            JSONObject b = new JSONObject();
            b.put("text", text == null ? "" : text);
            runVoicePost("/api/voice/test", b, 30000, "电脑端试听已发送", false, false);
        } catch (Exception e) { refreshVoice(); }
    }

    @Override public void onVoiceRestart() {
        try {
            runVoicePost("/api/voice/restart", new JSONObject(), 20000, "语音引擎已重连", false, false);
        } catch (Exception e) { refreshVoice(); }
    }

    @Override public void onVoiceStatusReport() {
        try {
            runVoicePost("/api/voice/status", new JSONObject(), 22000, "飞船状态播报已发送", false, false);
        } catch (Exception e) { refreshVoice(); }
    }

    @Override public void onVoiceAutoland(boolean start) {
        try {
            JSONObject b = new JSONObject();
            b.put("action", start ? "start" : "stop");
            runVoicePost("/api/voice/autoland", b, 14000, start ? "进近提醒已开启" : "进近提醒已关闭", false, false);
        } catch (Exception e) { refreshVoice(); }
    }

    // ----------------------------------------------------------- system notifications
    /** 亮屏解锁且星盒在前台可见才算“用户正看着星盒”；锁屏/息屏/窗口不可见（小米等机型不会回调 onPause）必须改发系统通知。 */
    private boolean appVisibleNow() {
        // T13：系统通知只在星盒处于后台时弹出。前台判定 = 已 resume + 窗口真实可见 + 亮屏解锁，
        // 任一条件不满足都视为后台（通知照常弹出）；全部满足时前台静默（由界面内气泡提示）。
        if (!appForeground) return false;
        try {
            android.view.Window w = getWindow();
            if (w != null && !w.getDecorView().isShown()) return false;
        } catch (Throwable ignored) {}
        try {
            android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
            // 17.0.7 修复：此处原为 isInteractive() 为真（亮屏）即判后台，逻辑颠倒 —— 亮屏使用星盒
            // 时也弹系统通知、息屏未锁屏反而静默。正确判定：息屏（非 interactive）→ 后台。
            if (pm != null && !pm.isInteractive()) return false;
            android.app.KeyguardManager km = (android.app.KeyguardManager) getSystemService(KEYGUARD_SERVICE);
            if (km != null && km.isKeyguardLocked()) return false;
        } catch (Throwable ignored) {}
        return true;
    }

    private void sendSystemNotif(String ch, int id, String text) {
        if (appVisibleNow()) return;   // 星盒确实在前台可见时由界面气泡提示，不重复弹系统通知
        long now = System.currentTimeMillis();
        // Throttle by category only. A contact event must not suppress a missile alert.
        long last = ch.equals(NotificationHelper.CH_QUANTUM) ? sysLastQuantumAt
                : ch.equals(NotificationHelper.CH_MISSILE) ? sysLastMissileAt
                : ch.equals(NotificationHelper.CH_HULL) ? sysLastHullAt
                : ch.equals(NotificationHelper.CH_LOCATION) ? sysLastLocationAt
                : ch.equals(NotificationHelper.CH_UEC) ? sysLastUecAt : sysLastEnterAt;
        // 17.0.7：到达地点 15s / 资金变化 8s 独立节流（跃迁链路地点会连续刷新，统一 3.2s 会刷屏）
        long gap = ch.equals(NotificationHelper.CH_LOCATION) ? 15000L
                : ch.equals(NotificationHelper.CH_UEC) ? 8000L : 3200L;
        if (now - last < gap) return;
        sysLastAnyAt = now;
        if (ch.equals(NotificationHelper.CH_QUANTUM)) sysLastQuantumAt = now;
        else if (ch.equals(NotificationHelper.CH_MISSILE)) sysLastMissileAt = now;
        else if (ch.equals(NotificationHelper.CH_HULL)) sysLastHullAt = now;
        else if (ch.equals(NotificationHelper.CH_LOCATION)) sysLastLocationAt = now;
        else if (ch.equals(NotificationHelper.CH_UEC)) sysLastUecAt = now;
        else sysLastEnterAt = now;
        NotificationHelper.notify(this, ch, id, text, islandNotify);
    }

    /**
     * Diff consecutive telemetry frames for background notifications (system permission/channels required).
     * Returns true when this frame is a fresh "waiting page → game" entry —— 17.0.6-Alpha1261231_2 #5/#14：
     * 本次连接内首次拿到「完整数据」（完整角色生命体征或完整载具遥测）的那一帧，一次连接只返回一次 true。
     */
    private boolean handleSystemNotifications(Snapshot s) {
        long now = System.currentTimeMillis();
        if (s == null || !s.hasFrame) {
            if (s == null || !"live".equals(s.bridgeStatus)) {
                sysPrev = null; sysInGame = false; sysLastFrameAt = 0L; sysQIntLatch = false; sysEnterNotified = false;
            }
            return false;
        }
        if (!"live".equals(s.bridgeStatus)) {
            sysPrev = null; sysInGame = false; sysLastFrameAt = 0L; sysQIntLatch = false; sysEnterNotified = false;
            return false;
        }
        // 17.0.6-Alpha1261231_2 #5：进入游戏判定收紧为「拿到完整数据」——完整角色生命体征或完整载具遥测
        // （定义见 vitalsComplete / vehicleComplete）。此前 hasVehicle / hasActor 的首个残缺帧就置位
        // sysInGame，唯一一次「进入游戏」边沿常在星盒还处于前台时就被消费掉（前台只弹界面气泡不发系统通知），
        // 等星盒退到后台后真正进入游戏反而永远不再弹悬浮通知；按完整数据判定后，边沿恰好落在进入游戏的时刻。
        boolean inGame = vitalsComplete(s) || vehicleComplete(s);
        if (!inGame) {
            // 尚未进入（数据不完整 / 主菜单 / 加载中）：只维持基线，不通知也不推进 diff 基线
            sysPrev = s;
            return false;
        }
        if (!s.jumpId.isEmpty() && !s.jumpId.equals(lastJumpId)) {
            lastJumpId = s.jumpId;
            String jk = s.jumpKind == null ? "" : s.jumpKind.toLowerCase();
            if (jk.contains("interrupt"))
                sendSystemNotif(NotificationHelper.CH_QUANTUM, NotificationHelper.ID_QUANTUM, "飞船跃迁意外中止");
        }
        // 修复 APK 不弹「跃迁中断」：不止依赖一次性 jump 事件（遥测帧可能缺 starboxJump / 超过 4s 窗口），
        // 同时监测本方 qState：出现 INTERRUPT 或从 SPOOL/CALIB/TRAVEL 跌回 IDLE 即判定为跃迁中断。
        String qNow = s.qState == null ? "" : s.qState.toUpperCase();
        String qPrev = sysPrev != null && sysPrev.qState != null ? sysPrev.qState.toUpperCase() : "";
        boolean qInterrupted = qNow.contains("INTERRUPT")
                || ((qPrev.contains("SPOOL") || qPrev.contains("CALIB") || qPrev.contains("TRAVEL"))
                    && (qNow.contains("IDLE") || qNow.contains("OFF") || qNow.isEmpty()));
        if (qInterrupted) {
            if (!sysQIntLatch) {
                sysQIntLatch = true;
                // 与 jump 事件同帧时不重复弹（sendSystemNotif 自身有 3.2s 节流，这里直接依赖节流）
                sendSystemNotif(NotificationHelper.CH_QUANTUM, NotificationHelper.ID_QUANTUM, "飞船跃迁意外中止");
            }
        } else if (!qNow.contains("INTERRUPT")) {
            sysQIntLatch = false;
        }
        // 17.0.6-Alpha1261231_2 #14：已进入游戏一次连接只弹一次 —— 本次连接内首次拿到完整数据即置位
        // sysEnterNotified，之后无论离开重进游戏 / 帧间隔 / 回前台 / 预览都不再弹；
        // 只有遥测断开（连接重建或星桥转非 live，见上方复位分支与 onDisconnected）才清零重置。
        // 原「>4 秒无帧即视为重新进入」的规则会在游戏暂停 / 加载后重复弹，已移除。
        boolean entering = !sysEnterNotified;
        sysLastFrameAt = now;
        Snapshot p = sysPrev;
        sysPrev = s;
        if (entering) {
            sysInGame = true;
            sysEnterNotified = true;
            // 由等待页面进入游戏：后台发系统通知「已进入游戏」，前台由界面气泡提示（系统通知前台不显示）
            // 17.0.6Sigma-r13：不再用可能过期的 appForeground 判定（此前星盒切到后台后该标记未及时更新，
            // 导致进入游戏时收不到通知）；统一交给 sendSystemNotif 内部的 appVisibleNow() 判定
            sendSystemNotif(NotificationHelper.CH_ENTER, NotificationHelper.ID_ENTER, "已进入游戏");
        }
        // 17.0.7：到达地点 —— 地点名变化且非空（跃迁抵达 / 进站 / 登陆）；进入游戏首帧不弹（地点链刚开始填充）
        if (p != null && p.hasFrame && !entering && s.hasActor
                && !s.locName.isEmpty() && !s.locName.equals(p.locName)
                && !s.locName.equals(sysLastLocName)) {
            sysLastLocName = s.locName;
            sendSystemNotif(NotificationHelper.CH_LOCATION, NotificationHelper.ID_LOCATION, "到达地点：" + s.locName);
        }
        // 17.0.7：资金变化 —— aUEC 余额数值变化（收入/支出可区分），首帧或未上报过余额时不弹
        if (p != null && p.hasFrame && !entering && !s.uec.isEmpty() && !p.uec.isEmpty() && !s.uec.equals(p.uec)) {
            long delta = parseUec(s.uec) - parseUec(p.uec);
            if (delta != 0) sendSystemNotif(NotificationHelper.CH_UEC, NotificationHelper.ID_UEC,
                    (delta > 0 ? "资金收入 +" : "资金支出 -") + Math.abs(delta) + " aUEC（余额 " + parseUec(s.uec) + "）");
        }
        if (s.missileWarning() && (entering || p == null || !p.missileWarning()))
            sendSystemNotif(NotificationHelper.CH_MISSILE, NotificationHelper.ID_MISSILE, "导弹即将来袭");
        if (entering || p == null || !p.hasFrame || !p.shipClass.equals(s.shipClass)
                || !p.seatName.equals(s.seatName)) return entering;

        if (p.hasHealth && s.hasHealth && s.health < p.health - 0.0005f) {
            // T13：受击（船体下降）与撞毁/损毁（船体归零）都只在后台弹系统通知
            boolean destroyed = s.health <= 0.0001f && p.health > 0.0001f;
            sendSystemNotif(NotificationHelper.CH_HULL, NotificationHelper.ID_HULL, destroyed ? "飞船已损毁（撞毁）" : "遭受攻击");
        }

        return false;
    }

    /**
     * 17.0.6-Alpha1261231_2 #5：「完整的角色生命体征」定义 —— 演员在场、生命体征块存在，
     * 且血量 / 氧气 / 心率三项核心体征齐备（Snapshot.parse 里 hasPHealth / hasOxygen 要求对应块
     * 带有效 max，hasHeart 要求 heartRate 字段存在且非 null）。饥饿 / 口渴 / 体温等字段遥测经常缺失
     * （r23 教训：全要求会导致判定永不成立），故不作为必要条件。
     */
    private static boolean vitalsComplete(Snapshot s) {
        if (s == null) return false;
        return s.hasActor && s.hasVitals && s.hasPHealth && s.hasOxygen && s.hasHeart;
    }

    /**
     * 17.0.6-Alpha1261231_2 #5：「完整的载具遥测」定义 —— 载具块在场，且带船型（className）
     * 与船名（name；缺省回落为船型，见 Snapshot.parse），并已上报 0..1 的船体健康值。
     * 满足即认为是一帧成套的载具数据而非刚建块的残缺帧。
     */
    private static boolean vehicleComplete(Snapshot s) {
        if (s == null) return false;
        return s.hasVehicle && !s.shipClass.isEmpty() && !s.shipName.isEmpty() && s.hasHealth;
    }

    /** 17.0.7：解析星桥下发的 aUEC 余额字符串（int64 直转字符串，容错去非数字字符）。 */
    private static long parseUec(String raw) {
        String digits = raw == null ? "" : raw.replaceAll("[^0-9]", "");
        try { return digits.isEmpty() ? 0L : Long.parseLong(digits); } catch (Exception e) { return 0L; }
    }

    // ----------------------------------------------------------- 离线语音指令
    @Override
    public void onVoiceCmdSettingChanged(boolean enabled, boolean debug, boolean confirm, boolean pinyin) {
        vcEnabled = enabled; vcDebug = debug && dbgMode; vcConfirm = confirm; vcPinyin = pinyin;
        prefs.edit().putBoolean("vc_enabled", enabled).putBoolean("vc_debug", debug)
                .putBoolean("vc_confirm", confirm).putBoolean("vc_pinyin", pinyin).commit();
    }

    @Override
    public void onVoiceCmdStart() {
        if (!vcEnabled) { view.notify(Lang.t("语音指令已关闭"), false); return; }
        // 官方小队对讲占着麦克风时让路，避免两路录音抢麦
        if (view != null && (view.pttHeld() || !audioClaimRoom.isEmpty())) {
            view.notify(Lang.t("小队对讲正在使用麦克风，请先结束对讲再用语音指令"), false);
            return;
        }
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            micPendingKind = 1;
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
            return;
        }
        if (vc != null) vc.start();
    }

    @Override public void onVoiceCmdStop() { if (vc != null) vc.stop(); }

    @Override public void onVoiceCmdCancel() { if (vc != null) vc.cancel(); }

    @Override public void onVoiceCmdWarm() { if (vcEnabled && vc != null) vc.warmUp(); }

    @Override
    public void onVoiceCmdModelChanged(String key) {
        vcModel = "smallctc".equals(key) ? "smallctc" : "zh14m";
        prefs.edit().putString("vc_model", vcModel).commit();
        if (vc != null) vc.setModel(vcModel);
    }

    @Override
    public void onVoiceCmdReload() {
        if (vc != null) vc.reload();
        view.notify(Lang.t("已重置离线识别引擎"), true);
    }

    @Override
    public void onWakeSettingChanged(boolean enabled, String presetsCsv, String custom, int sensitivity) {
        vcWake = enabled;
        vcWakePresets = WakeWords.normalizePresets(presetsCsv);
        String cw = custom == null ? "" : custom.trim();
        vcWakeCustom = WakeWords.validateCustom(cw).isEmpty() ? cw : "";
        vcWakeSens = Math.max(0, Math.min(2, sensitivity));
        prefs.edit().putBoolean("vc_wake", vcWake).putString("vc_wake_presets", vcWakePresets)
                .putString("vc_wake_custom", vcWakeCustom).putInt("vc_wake_sens", vcWakeSens).commit();
        if (vcWake && checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            micPendingKind = 2;
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
            return;
        }
        if (vc != null) vc.setWakeConfig(vcWake, vcWakePresets, vcWakeCustom, vcWakeSens);
        vc.setWakeAllowed(vcWake && view != null && view.isWakeAllowed());
        updateBridgePrompt();
    }

    // ----------------------------------------------------------- 识别设置：语音助手扩展包 / 热词 / 声纹
    private void bg(Runnable r) {
        Thread t = new Thread(r, "sb-asst");
        t.setDaemon(true);
        t.start();
    }

    private void updateBridgePrompt() {
        if (vc == null) return;
        String wakeWords = (vcWakePresets == null ? "" : vcWakePresets) + "|" + (vcWakeCustom == null ? "" : vcWakeCustom);
        vc.setBridgePrompt(BridgeAssistantClient.buildPrompt(vcHotOn, vcHotCustom, wakeWords, 300));
    }

    private void applyAsstStatus(final org.json.JSONObject r) {
        view.setAssistantStatus(r);
        if (r != null && r.optBoolean("ok", false)) {
            org.json.JSONObject vp = r.optJSONObject("voiceprint");
            boolean remoteEnrolled = vp != null && vp.optBoolean("enrolled", false);
            int dim = vp != null ? vp.optInt("dim", 0) : 0;
            long at = vp != null ? vp.optLong("updatedAt", 0L) : 0L;
            boolean rr = r.optBoolean("voiceprintRuntime", false);
            boolean local = VoiceprintStore.exists(this);
            view.setVpStatus(local, VoiceprintStore.updatedAt(this), remoteEnrolled, dim, at, rr);
        }
        org.json.JSONObject dl = r == null ? null : r.optJSONObject("download");
        if (dl != null && dl.optBoolean("active", false) && asstPollTicks < 900) {
            asstPollTicks++;
            main.postDelayed(new Runnable() { @Override public void run() { onAsstRefresh(); } }, 1500L);
        } else if (dl == null || !dl.optBoolean("active", false)) {
            asstPollTicks = 0;
        }
    }

    @Override
    public void onRecogSourceChanged(final boolean bridge) {
        onRecogSourceChanged(bridge ? "bridge" : "local");
    }

    @Override
    public void onRecogSourceChanged(final String source) {
        String src = "bridge".equals(source) ? "bridge" : ("star".equals(source) ? "star" : "local");
        vcAsrSource = src;
        prefs.edit().putString("vc_asr_source", src).commit();
        if (vc != null) vc.setAsrSource(src);
        updateBridgePrompt();
        if ("star".equals(src)) onStarRefresh();
    }

    @Override
    public void onAsstRefresh() {
        bg(new Runnable() {
            @Override public void run() {
                final org.json.JSONObject r = asstClient.status();
                main.post(new Runnable() { @Override public void run() { applyAsstStatus(r); } });
            }
        });
    }

    @Override
    public void onAsstInstall() {
        bg(new Runnable() {
            @Override public void run() {
                final org.json.JSONObject r = asstClient.install();
                main.post(new Runnable() {
                    @Override public void run() {
                        applyAsstStatus(r);
                        view.setAssistantNote(r.optString("message", r.optString("error", "安装结束")));
                        view.notify(r.optString("message", r.optBoolean("ok", false) ? "扩展包已安装" : "安装失败"), r.optBoolean("ok", false));
                    }
                });
            }
        });
    }

    @Override
    public void onAsstUninstall() {
        bg(new Runnable() {
            @Override public void run() {
                final org.json.JSONObject r = asstClient.uninstall();
                main.post(new Runnable() {
                    @Override public void run() {
                        applyAsstStatus(r);
                        if (r.optBoolean("ok", false) && "bridge".equals(vcAsrSource)) {
                            vcAsrSource = "local";
                            prefs.edit().putString("vc_asr_source", "local").commit();
                            if (vc != null) vc.setAsrSource("local");
                            view.setRecogPrefs("local", vcHotOn, vcHotCustom);
                        }
                        view.setAssistantNote(r.optString("message", r.optString("error", "卸载结束")));
                        view.notify(r.optString("message", "扩展包已卸载"), r.optBoolean("ok", false));
                        refreshVpStatus();
                    }
                });
            }
        });
    }

    @Override
    public void onAsstModelSelect(final String name) {
        sendAsstConfig(name, null, null, null, "", false, false);
    }

    @Override
    public void onAsstDownloadModel(final String name) {
        bg(new Runnable() {
            @Override public void run() {
                final org.json.JSONObject r = asstClient.downloadModel(name);
                main.post(new Runnable() {
                    @Override public void run() {
                        applyAsstStatus(r);
                        if (r.optBoolean("ok", false)) {
                            asstPollTicks = 0;
                            main.postDelayed(new Runnable() { @Override public void run() { onAsstRefresh(); } }, 1500L);
                        }
                        view.setAssistantNote(r.optString("message", r.optString("error", "下载请求结束")));
                        view.notify(r.optString("message", r.optBoolean("ok", false) ? "已开始下载模型" : "下载失败"), r.optBoolean("ok", false));
                    }
                });
            }
        });
    }

    @Override
    public void onAsstConfig(final String model, final String llmMode, final String baseUrl, final String llmModel, final String apiKey, final boolean clearKey) {
        sendAsstConfig(model, llmMode, baseUrl, llmModel, apiKey, clearKey, true);
    }

    private void sendAsstConfig(final String model, final String llmMode, final String baseUrl, final String llmModel, final String apiKey, final boolean clearKey, final boolean withLlm) {
        bg(new Runnable() {
            @Override public void run() {
                org.json.JSONObject body = new org.json.JSONObject();
                try {
                    if (model != null && !model.isEmpty()) body.put("model", model);
                    if (withLlm && llmMode != null) {
                        org.json.JSONObject l = new org.json.JSONObject();
                        l.put("mode", llmMode);
                        if (baseUrl != null) l.put("baseUrl", baseUrl);
                        if (llmModel != null) l.put("model", llmModel);
                        if (clearKey) l.put("clearKey", true);
                        else if (apiKey != null && !apiKey.isEmpty()) l.put("apiKey", apiKey);
                        body.put("llm", l);
                    }
                } catch (Throwable ignored) {}
                final org.json.JSONObject r = asstClient.config(body);
                main.post(new Runnable() {
                    @Override public void run() {
                        applyAsstStatus(r);
                        String msg = r.optString("message", r.optString("error", "配置已发送"));
                        view.setAssistantNote(msg);
                        if (withLlm) view.notify(msg, r.optBoolean("ok", false));
                    }
                });
            }
        });
    }

    @Override
    public void onAsstTest(final String kind) {
        bg(new Runnable() {
            @Override public void run() {
                final org.json.JSONObject r = asstClient.test(kind);
                main.post(new Runnable() {
                    @Override public void run() {
                        String msg = r.optString("message", r.optString("error", "测试结束"));
                        view.setAssistantNote(msg);
                        view.notify(msg, r.optBoolean("ok", false));
                    }
                });
            }
        });
    }

    @Override
    public void onHotSettingChanged(boolean on, String custom) {
        vcHotOn = on;
        vcHotCustom = custom == null ? "" : custom;
        prefs.edit().putBoolean("vc_hot_on", vcHotOn).putString("vc_hot_custom", vcHotCustom).commit();
        updateBridgePrompt();
        view.setHotPrefs(vcHotOn, vcHotCustom);
    }

    @Override
    public void onVpSettingChanged(int mode, int location, int thrLevel) {
        vcVpMode = Math.max(0, Math.min(2, mode));
        vcVpLoc = location == 1 ? 1 : 0;
        vcVpThr = Math.max(0, Math.min(2, thrLevel));
        prefs.edit().putInt("vc_vp_mode", vcVpMode).putInt("vc_vp_loc", vcVpLoc).putInt("vc_vp_thr", vcVpThr).commit();
        if (vc != null) vc.setVoiceprintConfig(vcVpMode, vcVpLoc, vcVpThr);
        view.setVpPrefs(vcVpMode, vcVpLoc, vcVpThr);
        // 阈值也同步到电脑（远端声纹用同一阈值）
        bg(new Runnable() {
            @Override public void run() {
                try {
                    org.json.JSONObject body = new org.json.JSONObject();
                    org.json.JSONObject vp = new org.json.JSONObject();
                    vp.put("threshold", vcVpThr <= 0 ? 0.42 : (vcVpThr >= 2 ? 0.65 : 0.55));
                    body.put("voiceprint", vp);
                    if (asstClient.hasEndpoint()) asstClient.config(body);
                } catch (Throwable ignored) {}
            }
        });
    }

    @Override public void onVpEnrollReset() { if (vc != null) vc.vpResetEnroll(); }

    @Override
    public void onVpEnrollStart() {
        if (checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) {
            micPendingKind = 3;
            requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, REQ_MIC);
            return;
        }
        if (vc != null) vc.vpEnrollStart();
    }

    @Override public void onVpEnrollStop() { if (vc != null) vc.vpEnrollStop(); }

    @Override
    public void onVpDelete() {
        bg(new Runnable() {
            @Override public void run() {
                VoiceprintStore.delete(MainActivity.this);
                org.json.JSONObject r = null;
                if (asstClient.hasEndpoint()) r = asstClient.vpDelete();
                final org.json.JSONObject fr = r;
                main.post(new Runnable() {
                    @Override public void run() {
                        if (vc != null) vc.vpResetEnroll();
                        refreshVpStatus();
                    }
                });
            }
        });
    }

    private void refreshVpStatus() {
        final boolean local = VoiceprintStore.exists(this);
        final long localAt = VoiceprintStore.updatedAt(this);
        bg(new Runnable() {
            @Override public void run() {
                org.json.JSONObject r = asstClient.hasEndpoint() ? asstClient.vpStatus() : new org.json.JSONObject();
                boolean ok = r.optBoolean("ok", false);
                org.json.JSONObject vp = r.optJSONObject("voiceprint");
                final boolean remoteEnrolled = ok && vp != null && vp.optBoolean("enrolled", false);
                final int dim = ok && vp != null ? vp.optInt("dim", 0) : 0;
                final long at = ok && vp != null ? vp.optLong("updatedAt", 0L) : 0L;
                final boolean ready = ok && r.optBoolean("runtime", false);
                main.post(new Runnable() {
                    @Override public void run() { view.setVpStatus(local, localAt, remoteEnrolled, dim, at, ready); }
                });
            }
        });
    }

    // ----------------------------------------------------------- PC Star-80 模型
    private static String mbText(long bytes) {
        return String.format(java.util.Locale.US, "%.1f", Math.max(0L, bytes) / 1048576.0);
    }

    /** 把桥接返回的 error 码/网络异常翻成短中文提示。 */
    private static String starErrText(org.json.JSONObject r, String def) {
        String msg = r == null ? "" : r.optString("message", "");
        if (msg == null || msg.isEmpty()) msg = r == null ? "" : r.optString("error", "");
        if ("busy".equals(msg)) msg = "PC Star 正在下载/安装中，请稍候";
        else if ("bad_part".equals(msg)) msg = "无效的模型部件";
        else if ("missing_prereq".equals(msg)) msg = "缺少内置 Python 运行时";
        else if ("pack_unavailable".equals(msg)) msg = "模型包尚未配置或未配置下载源";
        else if ("no_bridge".equals(msg) || "network".equals(msg) || msg.contains("ConnectException")
                || msg.contains("timeout") || msg.contains("refused") || msg.contains("UnknownHost")) msg = "未连接桥接";
        return SafeText.noIp((msg == null || msg.isEmpty()) ? def : msg);
    }

    /** 后台请求 /api/assistant/star/status，回调里已回到主线程。 */
    private void requestStarStatus() {
        if (starStatusInFlight) return;
        starStatusInFlight = true;
        BridgeAssistantClient.async(main, new BridgeAssistantClient.ResultCallback() {
            @Override public void onResult(org.json.JSONObject r) { applyStarStatus(r); }
        }, new java.util.concurrent.Callable<org.json.JSONObject>() {
            @Override public org.json.JSONObject call() { return asstClient.starStatus(); }
        });
    }

    private void applyStarStatus(final org.json.JSONObject r) {
        starStatusInFlight = false;
        if (r == null || view == null) return;
        if (!r.optBoolean("ok", false)) {
            String em = starErrText(r, "未连接桥接");
            starCoreInstalled = false; starAsrInstalled = false; starDownActive = false; starDownloadText = "";
            view.setStarStatus(false, false, "", false, "PC Star：" + em);
            view.setStarNote("PC Star：" + em);
            return;
        }
        org.json.JSONObject core = r.optJSONObject("core");
        org.json.JSONObject asr = r.optJSONObject("asr");
        boolean ci = core != null && core.optBoolean("installed", false);
        boolean ai = asr != null && asr.optBoolean("installed", false);
        int actionCount = core != null ? core.optInt("actionCount", 0) : 0;
        String version = core != null ? core.optString("version", "") : "";
        long coreBytes = core != null ? core.optLong("bytes", 0L) : 0L;
        String sizeTxt = coreBytes > 0 ? mbText(coreBytes) + "MB" : "";
        org.json.JSONObject dl = r.optJSONObject("download");
        boolean active = dl != null && dl.optBoolean("active", false);
        String dlText = "";
        if (dl != null) {
            if (active) {
                String part = dl.optString("currentPart", dl.optString("part", ""));
                int percent = dl.optInt("percent", 0);
                long rec = dl.optLong("received", 0L), tot = dl.optLong("total", 0L);
                if (tot > 0 && percent <= 0) percent = (int) Math.min(100L, rec * 100L / tot);
                dlText = "正在下载 " + part + " " + percent + "% (" + mbText(rec) + "/" + mbText(tot) + "MB)";
            } else if (!dl.optString("error", "").isEmpty()) {
                dlText = "下载失败：" + dl.optString("error", "");
            } else if (dl.optBoolean("done", false)) {
                dlText = "下载完成";
            }
        }
        if (dlText.isEmpty()) {
            String lastErr = r.optString("lastError", "");
            if (!lastErr.isEmpty()) dlText = "上次错误：" + lastErr;
        }
        starCoreInstalled = ci; starAsrInstalled = ai; starDownActive = active; starDownloadText = dlText;
        view.setStarDetail(actionCount, version, sizeTxt);
        view.setStarStatus(ci, ai, dlText, active, null);
    }

    @Override
    public void onStarRefresh() {
        starGateTicks = 0;
        if (client != null && !client.getToken().isEmpty()) { requestStarStatus(); return; }
        org.json.JSONObject e = new org.json.JSONObject();
        try { e.put("ok", false); e.put("error", "no_bridge"); e.put("message", "未连接桥接"); } catch (Throwable ignored) {}
        applyStarStatus(e);
    }

    @Override
    public void onStarInstall(final String part) {
        bg(new Runnable() {
            @Override public void run() {
                final org.json.JSONObject r = asstClient.starInstall(part);
                main.post(new Runnable() {
                    @Override public void run() {
                        boolean ok = r.optBoolean("ok", false);
                        org.json.JSONObject st = r.optJSONObject("status");
                        if (st != null) applyStarStatus(st);
                        String msg = r.optString("message", "");
                        if (msg.isEmpty()) msg = starErrText(r, ok ? "安装请求已发送" : "安装失败");
                        view.setStarNote(msg);
                        view.notify(msg, ok);
                        starGateTicks = 0;
                        main.postDelayed(new Runnable() {
                            @Override public void run() { if (appForeground) requestStarStatus(); }
                        }, 900L);
                    }
                });
            }
        });
    }

    @Override
    public void onStarUninstall(final String part) {
        bg(new Runnable() {
            @Override public void run() {
                final org.json.JSONObject r = asstClient.starUninstall(part);
                main.post(new Runnable() {
                    @Override public void run() {
                        boolean ok = r.optBoolean("ok", false);
                        org.json.JSONObject st = r.optJSONObject("status");
                        if (st != null) applyStarStatus(st);
                        String msg = r.optString("message", "");
                        if (msg.isEmpty()) msg = starErrText(r, ok ? "已卸载" : "卸载失败");
                        // 核心模型被卸载后，识别方式回退手机离线
                        if (ok && "star".equals(vcAsrSource) && !starCoreInstalled) {
                            onRecogSourceChanged("local");
                            view.setRecogPrefs("local", vcHotOn, vcHotCustom);
                        }
                        view.setStarNote(msg);
                        view.notify(msg, ok);
                        starGateTicks = 0;
                        main.postDelayed(new Runnable() {
                            @Override public void run() { if (appForeground) requestStarStatus(); }
                        }, 500L);
                    }
                });
            }
        });
    }

    // ----------------------------------------------------------- 调试模式（连接/识别诊断）
    private void dbgRecord(String tag, String msg) {
        if (msg == null || msg.trim().isEmpty()) return;
        String clean = SafeText.noIp(msg.trim());
        String line = new java.text.SimpleDateFormat("HH:mm:ss", java.util.Locale.US).format(new java.util.Date()) + " [" + tag + "] " + clean;
        dbgLastLine = "最近识别（" + tag + "）：" + clean;
        if (view != null) view.addDebugLog(line);
    }

    private void updateDebugLocal() {
        if (view == null) return;
        StringBuilder sb = new StringBuilder();
        boolean tok = client != null && client.getToken() != null && !client.getToken().isEmpty();
        boolean conn = client != null && client.isConnected();
        boolean mic = false;
        try { mic = checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) == android.content.pm.PackageManager.PERMISSION_GRANTED; } catch (Throwable ignored) {}
        sb.append("设备：Android ").append(android.os.Build.VERSION.RELEASE).append(" · 星盒 ").append(BuildInfo.VERSION).append(" (").append(BuildInfo.BUILD_DETAIL).append(")\n");
        sb.append("地址：").append(client != null ? client.getHost() : "-").append(" · 令牌：").append(tok ? "有" : "无").append(" · 桥接连接：").append(conn ? "是" : "否").append("\n");
        sb.append("识别源：").append(vcAsrSource).append(" · 唤醒：").append(vcWake ? "开" : "关").append(" · 麦克风：").append(mic ? "有权限" : "无权限").append("\n");
        sb.append("Star：核心").append(starCoreInstalled ? "已装" : "未装").append(" · 文本包").append(starAsrInstalled ? "已装" : "未装");
        view.setDebugInfo(dbgBridgeText, sb.toString(), dbgLastLine);
    }

    private void requestDebugStatus() {
        if (dbgStatusInFlight) return;
        if (client == null || client.getToken().isEmpty()) {
            dbgBridgeText = "桥接：未连接（尚未配对或没有令牌）";
            updateDebugLocal();
            if (view != null) view.setDebugRemoteLogs(null);
            return;
        }
        dbgStatusInFlight = true;
        final long t0 = android.os.SystemClock.elapsedRealtime();
        bg(new Runnable() {
            @Override public void run() {
                final org.json.JSONObject r = asstClient.debugStatus();
                final long ms = android.os.SystemClock.elapsedRealtime() - t0;
                main.post(new Runnable() {
                    @Override public void run() { dbgStatusInFlight = false; applyDebugStatus(r, ms); }
                });
            }
        });
    }

    private void applyDebugStatus(org.json.JSONObject r, long ms) {
        if (view == null) return;
        if (r == null || !r.optBoolean("ok", false)) {
            String em = r == null ? "空响应" : SafeText.noIp(r.optString("message", r.optString("error", "失败")));
            if (em.contains("ConnectException") || em.contains("timeout") || em.contains("refused") || em.contains("UnknownHost") || "no_bridge".equals(em)) em = "未连接桥接";
            dbgBridgeText = "桥接：未连接 · " + em + " · 耗时 " + ms + "ms";
            updateDebugLocal();
            return;
        }
        StringBuilder sb = new StringBuilder();
        sb.append("桥接：v").append(r.optString("version", "?")).append(" · build ").append(r.optInt("build", 0)).append(" · protocol ").append(r.optInt("protocol", 0)).append(" · Node ").append(r.optString("node", "?")).append(" · 延迟 ").append(ms).append("ms\n");
        long up = r.optLong("uptimeSec", 0);
        sb.append("运行：").append(up / 3600).append("h").append((up % 3600) / 60).append("m").append(up % 60).append("s");
        org.json.JSONObject mem = r.optJSONObject("memory");
        if (mem != null) sb.append(" · RSS ").append(mem.optDouble("rssMB", 0.0)).append("MB");
        org.json.JSONObject tel = r.optJSONObject("telemetry");
        if (tel != null) sb.append(" · 遥测 ").append(tel.optString("status", "?")).append(" · ").append(tel.optDouble("hz", 0.0)).append("Hz").append(tel.optBoolean("connected", false) ? "" : "（未连接）");
        sb.append(" · SSE ").append(r.optInt("sseClients", 0)).append("\n");
        org.json.JSONObject dev = r.optJSONObject("device");
        if (dev != null) sb.append("设备：").append(dev.optString("id", "")).append(" · ").append(dev.optString("name", "")).append(" · ").append(dev.optString("platform", "")).append(" · 记住=").append(dev.optBoolean("remember", false)).append("\n");
        org.json.JSONObject star = r.optJSONObject("star");
        if (star != null) {
            org.json.JSONObject core = star.optJSONObject("core"), asr = star.optJSONObject("asr"), rt = star.optJSONObject("runtime");
            sb.append("Star：核心=").append(core != null && core.optBoolean("installed", false) ? ("已装 " + core.optInt("actionCount", 0) + "动作") : "未装").append(" · 文本=").append(asr != null && asr.optBoolean("installed", false) ? "已装" : "未装");
            if (rt != null) sb.append(" · python=").append(rt.optBoolean("python", false) ? "有" : "无").append(" onnx=").append(rt.optBoolean("onnxruntime", false) ? "有" : "无").append(" sherpa=").append(rt.optBoolean("sherpaOnnx", false) ? "有" : "无");
            sb.append("\n");
        }
        org.json.JSONArray logs = r.optJSONArray("logs");
        java.util.ArrayList<String> rl = new java.util.ArrayList<>();
        if (logs != null) {
            for (int i = 0; i < logs.length(); i++) {
                org.json.JSONObject e = logs.optJSONObject(i);
                if (e == null) continue;
                String iso = e.optString("iso", "");
                String hh = iso.length() >= 19 ? iso.substring(11, 19) : "";
                rl.add(hh + " [" + e.optString("cat", "") + "] " + e.optString("msg", ""));
            }
        }
        dbgBridgeText = sb.toString().trim();
        updateDebugLocal();
        view.setDebugRemoteLogs(rl);
    }

    @Override
    public void onDebugModeChanged(final boolean enabled) {
        applyTestMode(enabled, false);
    }

    @Override
    public void onTestModeUnlockRequested() {
        applyTestMode(!dbgMode, true);
    }

    /** 测试模式统一入口：默认隐藏，关于页连点版本号 5 下解锁/关闭。 */
    private void applyTestMode(boolean enabled, boolean announce) {
        dbgMode = enabled;
        prefs.edit().putBoolean("dbg_unlocked", true).putBoolean("dbg_mode", enabled).commit();
        if (!enabled && vcDebug) {
            vcDebug = false;
            prefs.edit().putBoolean("vc_debug", false).commit();
            if (view != null) view.setVoiceCmdPrefs(vcEnabled, false, vcConfirm, vcPinyin);
        }
        if (view != null) view.setDebugMode(enabled);
        dbgGateTicks = 0;
        if (enabled) {
            dbgRecord("测试", "测试模式已开启");
            updateDebugLocal();
            requestDebugStatus();
        } else {
            dbgLastLine = "最近识别：暂无";
            updateDebugLocal();
        }
        if (announce && view != null) {
            view.notifyEssential(enabled ? "测试模式已开启：调试项在「语音指令 / 识别设置」" : "测试模式已关闭", false);
        }
    }

    @Override
    public void onDebugRefresh() {
        if (!dbgMode) return;
        updateDebugLocal();
        requestDebugStatus();
    }

    @Override
    public void onDebugTestBridge() {
        if (client == null || client.getToken().isEmpty()) { view.setDebugNote("未连接桥接"); return; }
        final long t0 = android.os.SystemClock.elapsedRealtime();
        bg(new Runnable() {
            @Override public void run() {
                final org.json.JSONObject r = asstClient.debugStatus();
                final long ms = android.os.SystemClock.elapsedRealtime() - t0;
                main.post(new Runnable() {
                    @Override public void run() {
                        boolean ok = r.optBoolean("ok", false);
                        applyDebugStatus(r, ms);
                        String note = ok ? ("测桥接 OK：" + ms + "ms · v" + r.optString("version", "?") + " build " + r.optInt("build", 0)) : ("测桥接失败：" + r.optString("message", r.optString("error", "未知错误")));
                        dbgRecord("测桥接", note);
                        view.setDebugNote(note);
                        updateDebugLocal();
                        view.notify(note, ok);
                    }
                });
            }
        });
    }

    @Override
    public void onDebugTestStar() {
        if (client == null || client.getToken().isEmpty()) { view.setDebugNote("未连接桥接"); return; }
        final long t0 = android.os.SystemClock.elapsedRealtime();
        bg(new Runnable() {
            @Override public void run() {
                final org.json.JSONObject r = asstClient.starStatus();
                final long ms = android.os.SystemClock.elapsedRealtime() - t0;
                main.post(new Runnable() {
                    @Override public void run() {
                        boolean ok = r.optBoolean("ok", false);
                        applyStarStatus(r);
                        String note;
                        if (ok) {
                            org.json.JSONObject core = r.optJSONObject("core"), asr = r.optJSONObject("asr");
                            boolean ci = core != null && core.optBoolean("installed", false);
                            boolean ai = asr != null && asr.optBoolean("installed", false);
                            note = "测 Star OK：" + ms + "ms · 核心" + (ci ? "已装" + (core != null ? core.optInt("actionCount", 0) + "动作" : "") : "未装")
                                    + " · 文本" + (ai ? "已装" : "未装")
                                    + (core != null && core.optBoolean("workerReady", false) ? " · worker就绪" : "");
                        } else {
                            note = "测 Star 失败：" + starErrText(r, "未知错误");
                        }
                        dbgRecord("测Star", note);
                        view.setDebugNote(note);
                        updateDebugLocal();
                        view.notify(note, ok);
                    }
                });
            }
        });
    }

    @Override
    public void onDebugTestTts() {
        try {
            JSONObject b = new JSONObject();
            b.put("text", "调试模式播报测试");
            runVoicePost("/api/voice/test", b, 30000, "电脑端试听已发送", false, false);
            dbgRecord("测播报", "已发送测试播报");
            view.setDebugNote("测播报：请求已发送（电脑端星声试听）");
            updateDebugLocal();
        } catch (Throwable t) {
            view.setDebugNote("测播报失败：" + t.getClass().getSimpleName());
        }
    }

    @Override
    public void onDebugCopy() {
        try {
            String report = view == null ? "" : view.buildDebugReport();
            android.content.ClipboardManager cm = (android.content.ClipboardManager) getSystemService(CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(android.content.ClipData.newPlainText("StarBox 诊断", report));
            dbgRecord("调试", "已复制诊断信息（" + report.length() + " 字）");
            view.setDebugNote("已复制诊断信息到剪贴板（" + report.length() + " 字）");
            view.notify("诊断信息已复制", true);
        } catch (Throwable t) {
            if (view != null) view.setDebugNote("复制失败：" + t.getClass().getSimpleName());
        }
    }

    @Override
    public void onDebugClear() {
        if (view != null) view.clearDebugLogsLocal();
        dbgLastLine = "最近识别：暂无";
        updateDebugLocal();
        if (client != null && !client.getToken().isEmpty()) {
            bg(new Runnable() {
                @Override public void run() {
                    asstClient.debugClear();
                    main.post(new Runnable() {
                        @Override public void run() {
                            if (dbgMode) requestDebugStatus();
                            if (view != null) view.setDebugNote("日志已清空（本地 + 桥接）");
                        }
                    });
                }
            });
        } else if (view != null) {
            view.setDebugNote("本地日志已清空");
        }
    }

    // ----------------------------------------------------------- telemetry
    @Override
    public void onDialogue(JSONObject event) { view.onDialogue(event); }

    @Override
    public void onSnapshot(Snapshot s) {
        if(installation!=null&&installation.waiting()&&client.isConnected()&&s!=null&&s.hasFrame&&"live".equals(s.bridgeStatus)){
            installation.readback();
            main.postDelayed(()->view.notifyEssential(installation.summary(),false),850);
        }
        boolean wasPreview = view.isPreview();
        boolean enteredGame = handleSystemNotifications(s);
        hologram.update(client, s, view);
        if (s != null && !s.hasFrame) {
            // status-only push from the bridge (heartbeat / reconnect notice): the view takes the
            // link fields over silently, and there is nothing to re-fetch for the game side
            view.setSnapshot(s);
            boolean live0 = !s.updating && "live".equals(s.bridgeStatus);
            if (live0 && !bridgeLive) { bridgeLive = true; onBridgeBecameLive(); }
            else if (!live0 && bridgeLive) { bridgeLive=false; voiceEpoch++; voiceFlushing=false; }
            return;
        }
        int mode = 0;
        if (s != null && "live".equals(s.bridgeStatus)) {
            if (s.hasVehicle) mode = 1;
            else if (s.hasActor && !s.seated()) mode = 2;
        }
        view.setSnapshot(s);        // the view re-tints itself (and cross-fades) to the ship's brand
        if (enteredGame && appVisibleNow() && !wasPreview) view.notifyEssential("已进入游戏", false);
        boolean live = s != null && !s.updating && "live".equals(s.bridgeStatus);
        if (live && !bridgeLive) { bridgeLive = true; onBridgeBecameLive(); }
        else if (!live && bridgeLive) { bridgeLive=false; voiceEpoch++; voiceFlushing=false; }
        String cls = s == null ? "" : s.shipClass;
        boolean changed = !cls.equals(lastShipClass) || mode != lastMode;
        if (changed || System.currentTimeMillis() - lastActionFetch > 120000) {
            lastShipClass = cls;
            lastMode = mode;
            refreshActions();
        }
    }

    @Override
    public void onDisconnected(String reason) {
        voiceEpoch++;voiceFlushing=false;
        BridgeService.stop(this);   // 17.0.7：断开即停保活前台服务（不再常驻）
        view.onDialogue(null);
        hologram.update(client, null, view);
        Snapshot s = new Snapshot();
        s.bridgeStatus = ("unauthorized".equals(reason) || "logout".equals(reason)) ? "auth_error" : "none";
        sysPrev = null;
        sysInGame = false;
        sysLastFrameAt = 0L;
        sysEnterNotified = false;   // 17.0.6-Alpha1261231_2 #14：遥测断开（含超时无帧重连）→ 重置「已进入游戏」次数
        bridgeLive = false;
        voicePollArmed = false;
        main.removeCallbacks(voicePollTask);
        view.setSnapshot(s);
        releaseSquadAudio(false);
        view.disconnectedFromBridge();
        if ("unauthorized".equals(reason) || "logout".equals(reason)) {
            grants.edit().clear().commit(); remembered = false;
            view.setPairStatus("授权已结束，请重新申请配对",false,false);
        } else if (!pairing) {
            view.setPairStatus("unverified".equals(reason)
                    ? "无法核验授权 · 请确认星桥或重新配对"
                    : "星桥不可达 · 检查网络和进程，正在重连",false,false);
        }
        // 17.0.6 #29：连接断开后恢复 5 秒自动连接周期（主动撤销授权的 logout 除外）
        if (!"logout".equals(reason)) startAutoConnect();
    }

    // ----------------------------------------------------------- window
    private void hideSystemBars() {
        if (Build.VERSION.SDK_INT >= 30) {
            WindowInsetsController c = getWindow().getInsetsController();
            if (c != null) {
                c.hide(WindowInsets.Type.systemBars());
                c.setSystemBarsBehavior(WindowInsetsController.BEHAVIOR_SHOW_TRANSIENT_BARS_BY_SWIPE);
            }
        }
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        if (client != null) client.foreground(hasFocus && appForeground && !installing);
        if (!hasFocus && squadAudio != null) releaseSquadAudio(true);
        if (hasFocus) { hideSystemBars(); if (appForeground) syncSquadAudio(); }
        if (!hasFocus && vc != null) { vc.setWakeAllowed(false); vc.cancel(); }
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        hideSystemBars();
    }

    @Override
    public void onBackPressed() {
        if(installing)return;
        // 17.0.6：色盘 / 设置页 / 各类页内浮层优先关闭或返回驾驶舱，绝不误退 App；无浮层时才交给系统默认。
        if (view != null && view.handleBackKey()) {
            hideKeyboard();
            return;
        }
        if (!remembered && client!=null && !client.getToken().isEmpty()) onForgetBridge();
        moveTaskToBack(true);
    }

    private boolean watchingBattery;
    private final android.content.BroadcastReceiver batteryReceiver = new android.content.BroadcastReceiver() {
        @Override public void onReceive(android.content.Context context, android.content.Intent data) {
            refreshBattery(data);
        }
    };
    private void refreshBattery(android.content.Intent data) {
        if(view == null) return;
        if(data == null || !android.content.Intent.ACTION_BATTERY_CHANGED.equals(data.getAction())) {
            view.setBattery(LocalBattery.UNKNOWN); return;
        }
        int status=data.getIntExtra(android.os.BatteryManager.EXTRA_STATUS,-1);
        view.setBattery(LocalBattery.of(data.getIntExtra(android.os.BatteryManager.EXTRA_LEVEL,-1),
                data.getIntExtra(android.os.BatteryManager.EXTRA_SCALE,-1),
                data.getBooleanExtra(android.os.BatteryManager.EXTRA_PRESENT,true),
                status==android.os.BatteryManager.BATTERY_STATUS_CHARGING,
                status==android.os.BatteryManager.BATTERY_STATUS_FULL));
    }
    private void watchBattery(boolean start) {
        if (start==watchingBattery) return;
        try {
            if (start) {
                android.content.IntentFilter filter=new android.content.IntentFilter(android.content.Intent.ACTION_BATTERY_CHANGED);
                android.content.Intent data=Build.VERSION.SDK_INT>=33
                        ? registerReceiver(batteryReceiver,filter,android.content.Context.RECEIVER_NOT_EXPORTED)
                        : registerReceiver(batteryReceiver,filter);
                watchingBattery=true; refreshBattery(data);
            } else { watchingBattery=false; unregisterReceiver(batteryReceiver); }
        } catch (RuntimeException unavailable) { refreshBattery(null); }
    }

    @Override
    protected void onResume() {
        super.onResume();
        watchBattery(true);
        appForeground=true;
        // 17.0.6-Alpha1261231_1 #3：回到前台 → 撤掉后台保活前台服务（常驻通知只在后台期间出现）
        main.removeCallbacks(fgsStartR);
        BridgeService.stop(this);
        // T13：回到前台立即清掉后台期间的跃迁中断/导弹/受击/进入游戏系统通知
        NotificationHelper.cancelAll(this);
        audioResumed = true;
        syncSquadAudio();
        client.foreground(hasWindowFocus()&&!installing);
        if(upgradePermission){
            upgradePermission=false;
            main.post(()->{if(!isDestroyed()&&appForeground&&installing)submitInstall();});
        }
        NotificationHelper.invalidateCaches();
        islandDeviceOk = NotificationHelper.isIslandSupported(this);
        if (view != null) view.setIslandState(islandDeviceOk, islandNotify);
        ensureSystemNotificationPermission();
        main.removeCallbacks(wakeGateTask);
        main.post(wakeGateTask);
        // 回到前台刷新一次 PC Star 状态
        starGateTicks = 0;
        main.removeCallbacks(starRefreshR);
        main.postDelayed(starRefreshR, 700L);
        // 社交未读角标（从社交页回来 / 回到前台）
        socialOpen = false;
        main.postDelayed(() -> refreshSocialBadge(), 900L);
    }

    /**
     * 17.0.6Sigma-r17：核验系统通知权限/开关 —— 未授权时每次回到前台重新发起授权；仍被关闭时在星盒界面明显提示用户去开启悬浮通知，
     * 避免 Android 13+ 首次启动随手拒绝后所有后台悬浮通知（进游戏/导弹/受击/跃迁中断）永远收不到。
     */
    private void ensureSystemNotificationPermission() {
        boolean granted = true;
        if (Build.VERSION.SDK_INT >= 33) {
            try { granted = checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED; } catch (Throwable ignored) {}
        }
        boolean enabled = true;
        try {
            android.app.NotificationManager nm = (android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE);
            enabled = nm == null || nm.areNotificationsEnabled();
        } catch (Throwable ignored) {}
        if (granted && enabled) { notifHintShown = false; return; }
        // 17.0.7：Android 13+ 首启拒绝过 POST_NOTIFICATIONS 的用户，回到前台再给一次系统弹窗（每轮 resume
        // 只请求一次；系统在用户选「不再询问」后会静默拒绝、不再弹），避免后台通知因权限永久关闭而全灭
        if (Build.VERSION.SDK_INT >= 33 && !granted && !notifAskedThisResume) {
            notifAskedThisResume = true;
            try { requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIFICATIONS); } catch (Throwable ignored) {}
        }

        if (!notifHintShown && view != null) {
            notifHintShown = true;
            try {
                view.notifyEssential("星盒系统通知未开启：请到手机「设置 → 应用通知 → 星盒」允许通知并开启「悬浮通知 / 横幅」，否则进入游戏、导弹来袭、受击与跃迁中断将无法提醒", false);
            } catch (Throwable ignored) {}
        }
    }

    @Override
    protected void onPause() {
        appForeground = false;
        main.removeCallbacks(wakeGateTask);
        main.removeCallbacks(starRefreshR);
        if (vc != null) { vc.setWakeAllowed(false); vc.cancel(); }
        client.foreground(false);
        notifAskedThisResume = false;
        // 17.0.7：切后台 1.5s 后再挂保活前台服务（权限弹窗/分享面板等瞬时 pause 不会闪出常驻通知；
        // 系统允许离开前台后约 10s 内启动前台服务，1.5s 在安全范围内；断开时停止）
        main.removeCallbacks(fgsStartR);
        main.postDelayed(fgsStartR, 1500L);
        audioResumed = false;
        if (view != null) view.onAppPause();   // 17.0.6Beta: 切到后台时立即松开「按住说话」，收音不留挂
        releaseSquadAudio(true); // v11：切后台立即停采集/放音并释放 clientAudio 租约，电脑端/其他成员不受影响
        watchBattery(false);
        super.onPause();
    }

    @Override
    protected void onStop() {
        // T13：后台（含分屏/悬浮窗被完全遮挡）一律视为非前台，系统通知正常弹出
        appForeground = false;
        main.removeCallbacks(wakeGateTask);
        main.removeCallbacks(starRefreshR);
        if (vc != null) { vc.setWakeAllowed(false); vc.cancel(); }
        client.foreground(false);
        super.onStop();
    }

    @Override
    protected void onDestroy() {
        installGeneration++;
        if(stagedApk!=null)stagedApk.delete();
        hologram.close();
        bridgeLive = false;
        stopAutoConnect();   // 17.0.6 #29：销毁即取消自动连接定时器（removeCallbacksAndMessages 亦会清）
        main.removeCallbacks(squadAudioBeat);
        main.removeCallbacks(wakeGateTask);
        if (vc != null) vc.release();
        main.removeCallbacksAndMessages(null);
        releaseSquadAudio(true);
        if(squadAudio!=null)squadAudio.close();
        pairingGeneration++;
        if (client != null) {
            if (!remembered && !client.getToken().isEmpty()) client.logout();
            client.stop();
        }
        BridgeService.stop(this);   // 17.0.7：退出星盒即停保活前台服务
        voiceExec.shutdownNow(); audioExec.shutdownNow();
        super.onDestroy();
    }
}
