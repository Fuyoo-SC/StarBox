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
import android.content.pm.PackageManager;
import android.provider.Settings;
import android.provider.OpenableColumns;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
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
 * game-link panel whose passphrase / bridge address are typed straight into the panel itself.
 */
public class MainActivity extends Activity implements CockpitView.Listener, TelemetryClient.Listener {
    private CockpitView view;
    private TelemetryClient client;
    private SharedPreferences prefs;
    private EditText input;                 // transparent carrier that owns the soft keyboard
    private boolean inputInternal = false;
    private long inputShownAt = 0;
    private String lastShipClass = "";
    private int lastMode = -1;
    private long lastActionFetch = 0;
    private final Runnable refreshActionsTask = new Runnable() {
        @Override public void run() { refreshActions(); }
    };

    // bridge auto-discovery: the PC address changes with the network (hotspot vs. shared Wi-Fi)
    private final Handler main = new Handler(Looper.getMainLooper());
    private boolean scanning = false;
    private boolean repairingAuth = false;
    private long lastScanAt = 0;
    /** Last discovered-but-unconfirmed bridge address and when it was offered, for notification throttling. */
    private String offeredHost = "";
    private long offeredAt = 0;
    /** True while an explicit (manually requested) update check is in flight. */
    private boolean updateChecking = false;
    private final AudioTrack[] presetTracks = new AudioTrack[5];
    private AudioTrack activeTrack;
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
    private boolean fbHaptic = true;
    private boolean squadVoiceAlerts = true;   // 17.0.6Beta: 小队队友告警语音（只在电脑端桥接播报）

    // ---- VerseCopilot voice ring: single bridge /api/voice/* + offline preview queue
    private volatile boolean bridgeLive = false;
    private boolean voicePollArmed = false;
    private boolean voiceFlushing = false;
    private final Runnable voicePollTask = new Runnable() {
        @Override public void run() {
            if (!bridgeLive) { voicePollArmed = false; return; }
            refreshVoice();
            if (bridgeLive) main.postDelayed(this, 2400);
            else voicePollArmed = false;
        }
    };

    // ---- 离线语音指令（17.0.6-beta）
    private static final int REQ_MIC = 1740;
    private int micPendingKind = 0;       // 0 无 · 1 按住说话 · 2 语音唤醒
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

    // ---- 语音唤醒（默认关；只在主驾驶舱页前台监听）
    private boolean vcWake = false;
    private String vcWakePresets = "星盒";
    private String vcWakeCustom = "";
    private int vcWakeSens = 1;
    private boolean appForeground = false;
    private final Runnable wakeGateTask = new Runnable() {
        @Override public void run() {
            if (!appForeground || vc == null) return;
            if (client != null) {
                String h = client.getHost(), tk = client.getToken();
                asstClient.setEndpoint(h, tk);
                vc.setAsstEndpoint(h, tk);
            }
            vc.setWakeAllowed(vcWake && view != null && view.isWakeAllowed());
            main.postDelayed(this, 250);
        }
    };

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences("scmfd", MODE_PRIVATE);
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
        input.setImeOptions(EditorInfo.IME_ACTION_DONE);
        input.setSingleLine(true);
        input.setFocusable(true);
        input.setFocusableInTouchMode(true);
        input.setShowSoftInputOnFocus(true);
        input.setBackgroundColor(0x00000000);
        input.setTextColor(0x00000000);
        input.setHintTextColor(0x00000000);
        input.setCursorVisible(false);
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
            if (System.currentTimeMillis() - inputShownAt < 650L) return;
            Rect r = new Rect();
            rootView.getWindowVisibleDisplayFrame(r);
            int screenH = rootView.getRootView().getHeight();
            boolean kb = screenH > 0 && (screenH - r.bottom) > screenH * 0.15;
            if (!kb && input.hasFocus()) {
                input.clearFocus();
                input.setVisibility(View.GONE);
            }
        });
        setContentView(root);

        String host = prefs.getString("host", "192.168.137.1:8787");
        String savedPass = prefs.getString("passphrase", "");
        String savedToken = prefs.getString("token", "");
        view.setHost(host);
        view.setLinkValues(host, savedPass, savedToken);
        view.setPassphraseSet(prefs.getBoolean("passphrase_set", false));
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
        fbSound = prefs.getInt("key_sound", 1);
        fbHaptic = prefs.getBoolean("key_haptic", true);
        int oldLv = prefs.getInt("key_haptic_level", 1);
        fbHapticLevel = prefs.getInt("key_haptic_str", oldLv <= 2 ? (oldLv == 0 ? 35 : oldLv == 1 ? 60 : 90) : Math.max(0, Math.min(100, oldLv)));
        fbVolume = Math.max(0, Math.min(100, prefs.getInt("key_volume", 80)));
        view.setKeyFeedback(fbSound, fbHaptic, fbHapticLevel, fbVolume);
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
            @Override public void onVcFinal(String text, long ms) { view.onVoiceCmdFinal(text, ms); }
            @Override public void onVcError(String message) { view.setVoiceCmdError(message); }
            @Override public void onWakeState(int state, String note) { view.setWakeState(state, note); }
            @Override public void onWakePartial(String text) { view.setWakePartial(text); }
            @Override public void onWakeCommand(String wake, String raw, String command, long ms) { view.onWakeCommand(wake, raw, command, ms); }
            @Override public void onWakeIdle(String raw, boolean timeout) { view.onWakeIdle(raw, timeout); }
            @Override public void onWakeError(String message) { view.setWakeError(message); }
            @Override public void onVpEnrollState(int state, String note) { view.setVpEnrollState(state, note); }
            @Override public void onVpEnrollResult(int pass, boolean ok, float score, boolean saved, String message) {
                view.onVpEnrollResult(pass, ok, score, saved, message);
                if (saved) refreshVpStatus();
            }
            @Override public void onVpRejected(boolean wake, float score, float threshold) { view.onVpRejected(wake, score, threshold); }
            @Override public void onAsrNote(String message) { view.onAsrNote(message); }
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
        vcAsrSource = prefs.getString("vc_asr_source", "local");
        vcHotOn = prefs.getBoolean("vc_hot_on", true);
        vcHotCustom = prefs.getString("vc_hot_custom", "");
        vcVpMode = Math.max(0, Math.min(2, prefs.getInt("vc_vp_mode", 0)));
        vcVpLoc = prefs.getInt("vc_vp_loc", 0) == 1 ? 1 : 0;
        vcVpThr = Math.max(0, Math.min(2, prefs.getInt("vc_vp_thr", 1)));
        view.setRecogPrefs(vcAsrSource, vcHotOn, vcHotCustom);
        view.setVpPrefs(vcVpMode, vcVpLoc, vcVpThr);
        vc.setAsrSource(vcAsrSource);
        vc.setVoiceprintConfig(vcVpMode, vcVpLoc, vcVpThr);
        updateBridgePrompt();
        view.setVoicePending(VoiceClient.pendingFromJson(prefs.getString("voice_pending", "")));
        // 后台预热 4 个预置音轨，避免首次点击时临时分配 AudioTrack 产生延迟
        new Thread(() -> {
            for (int k = 1; k <= 4; k++) {
                synchronized (presetTracks) { if (presetTracks[k] == null) presetTracks[k] = buildPresetTrack(k); }
            }
        }, "sb-audio-warm").start();

        client = new TelemetryClient(host, this);
        client.setToken(savedToken);
        client.start();
        asstClient.setEndpoint(client.getHost(), client.getToken());
        vc.setAsstEndpoint(client.getHost(), client.getToken());
        main.postDelayed(new Runnable() {
            @Override public void run() { onAsstRefresh(); refreshVpStatus(); }
        }, 900L);
        refreshActions();
        if (!savedPass.isEmpty()) {
            // the bridge may have been restarted since this phone last saved its passphrase
            client.setSession(savedPass, (ok, msg) -> {
                prefs.edit().putBoolean("passphrase_set", ok).commit();
                view.setPassphraseSet(ok);
            });
        }

        if (!prefs.getBoolean("tip_shown_v16", false)) {
            prefs.edit().putBoolean("tip_shown_v16", true).commit();
            view.notify(Lang.t(savedToken.isEmpty()
                    ? "首次使用：打开右上角「游戏连接」填入桥接控制台打印的 6 位配对码"
                    : "长按任意按钮可自定义 · 左上角 L 可切换语言"), true);
        }

        // the saved bridge address may belong to another network (hotspot vs. Wi-Fi): look for the bridge
        autoDiscover(true);

        // silent update check on every launch; a version the user declined ("否") is not offered again
        silentUpdateCheck();
    }

    // ----------------------------------------------------------- updates
    /**
     * Quiet launch check: asks the bridge (or GitHub directly) for the newest release, and only
     * shows the prompt when it is newer than this build and the user has not declined that very
     * version before. Any failure stays silent.
     */
    private void silentUpdateCheck() {
        // 丢到后台线程：UpdateChecker 里串着好几个网络超时，放主线程会把启动卡住，开屏进度条直接播不上
        final String host0 = view.getHost();
        new Thread(() -> UpdateChecker.check(host0, info -> main.post(() -> {
            if (info == null || !UpdateChecker.isNewer(info.version, BuildInfo.VERSION)) return;
            String skip = prefs.getString("update_skip_version", "");
            if (!skip.isEmpty() && UpdateChecker.sameVersion(skip, info.version)) return;
            if (view.isUpdateOpen() || updateChecking) return;
            view.notifyEssential(Lang.f("发现新版本 v{0} · 点击「检测新版本」查看更新", info.version), false);
        })), "sb-update-check").start();
    }

    /** Explicit check from the language panel button: always reports the outcome. */
    private void manualUpdateCheck() {
        if (updateChecking) return;
        updateChecking = true;
        view.notifyEssential(Lang.t("正在检测新版本…"), false);
        final String host0 = view.getHost();
        new Thread(() -> UpdateChecker.check(host0, info -> main.post(() -> {
            updateChecking = false;
            if (info == null) {
                view.notify(Lang.t("检测新版本失败 · 请检查网络"), false);
                return;
            }
            if (UpdateChecker.isNewer(info.version, BuildInfo.VERSION)) {
                view.notifyEssential(Lang.f("发现新版本 v{0} · 正在打开更新说明", info.version), false);
                view.promptUpdate(info.version, info.pageUrl);
            } else {
                view.notifyEssential(Lang.f("已是最新版本 v{0}", BuildInfo.VERSION), false);
            }
        })), "sb-update-check").start();
    }

    /**
     * Probe the configured bridge address; when it does not answer, scan the local network and
     * switch to the bridge that is found — automatically, but only after it proves it holds our
     * pairing secret (HMAC challenge on /api/hello). A rogue device on the LAN can mimic
     * /api/status, yet cannot answer that challenge, so it never receives the token or passphrase.
     * Legacy six-digit codes are first traded for the bridge's long-lived device token (/api/pair).
     */
    private void autoDiscover(final boolean startup) {
        if (scanning) return;
        long now = System.currentTimeMillis();
        if (!startup && now - lastScanAt < 6000) return;
        lastScanAt = now;
        scanning = true;
        final String current = view.getHost();
        final String token0 = view.getLinkToken() == null ? "" : view.getLinkToken().trim();
        final String pass0 = view.getLinkPass() == null ? "" : view.getLinkPass().trim();
        new Thread(() -> {
            if (!current.isEmpty() && BridgeFinder.isBridge(current)) {
                // 17.0.6 修复：地址能连上但设备令牌已失效（桥接重建运行时/换了目录）时，
                // 旧逻辑直接 return 卡在「无法连接桥接」；现在用保存的 6 位配对码自动重新配对自愈。
                String nt = null;
                boolean needNotify = false;
                if (!token0.isEmpty()) {
                    if (token0.matches("\\d{6}")) {
                        String t2 = BridgeFinder.pair(current, token0);
                        if (t2 != null && BridgeFinder.proves(current, t2)) nt = t2;
                    } else if (!BridgeFinder.proves(current, token0)) {
                        String savedCode = prefs.getString("pair_code", "");
                        if (savedCode != null && savedCode.matches("\\d{6}")) {
                            String t2 = BridgeFinder.pair(current, savedCode);
                            if (t2 != null && BridgeFinder.proves(current, t2)) nt = t2;
                        }
                        if (nt == null) needNotify = true;
                    }
                }
                final String fnt = nt;
                final boolean notifyStale = needNotify;
                final boolean codeInField = token0.matches("\\d{6}");
                main.post(() -> {
                    scanning = false;
                    if (fnt != null) {
                        prefs.edit().putString("token", fnt).commit();
                        if (codeInField) prefs.edit().putString("pair_code", token0).commit();
                        client.setToken(fnt);
                        view.setLinkValues(current, pass0, fnt);
                        lastShipClass = "";
                        lastMode = -1;
                        refreshActions();
                    } else if (notifyStale) {
                        view.notify(Lang.t("配对码无效或缺失"), false);
                    }
                });
                return;
            }
            BridgeFinder.find(current, hosts -> new Thread(() -> {
                final String first = hosts.isEmpty() ? "" : hosts.get(0);
                boolean verified = false;
                String upgraded = null;
                if (!first.isEmpty() && !first.equals(current)) {
                    if (token0.isEmpty()) {
                        // fresh install: there is no secret to leak yet, the address is all we need
                        verified = pass0.isEmpty();
                    } else if (token0.matches("\\d{6}")) {
                        String t2 = BridgeFinder.pair(first, token0);
                        if (t2 != null && BridgeFinder.proves(first, t2)) {
                            verified = true;
                            upgraded = t2;
                        }
                    } else {
                        verified = BridgeFinder.proves(first, token0);
                    }
                }
                final boolean ok = verified;
                final String nt = upgraded;
                main.post(() -> {
                    scanning = false;
                    if (first.isEmpty()) {
                        if (startup) {
                            view.notify(Lang.t("未找到桥接 · 请确认电脑已运行 start-mfd.bat 且与手机在同一 Wi-Fi"), false);
                        }
                        return;
                    }
                    if (first.equals(current)) return;
                    if (!ok) {
                        long nowMs = System.currentTimeMillis();
                        if (first.equals(offeredHost) && nowMs - offeredAt < 60000) return;
                        offeredHost = first;
                        offeredAt = nowMs;
                        view.notify(Lang.f("发现未认证的桥接 {0} · 未自动切换", first), false);
                        return;
                    }
                    prefs.edit().putString("host", first).commit();
                    if (nt != null) {
                        prefs.edit().putString("token", nt).commit();
                        client.setToken(nt);
                    }
                    customUploaded = false; // 桥接地址 / 令牌已切换，下次自定义音效需重新上传
                    view.setLinkValues(first, pass0, nt != null ? nt : token0);
                    view.setHost(first);
                    client.setHost(first);
                    lastShipClass = "";
                    lastMode = -1;
                    refreshActions();
                    silentUpdateCheck();     // the bridge address changed: ask the real bridge now
                    view.notify(Lang.f("已自动找到桥接 {0}", first), true);
                    if (!pass0.isEmpty()) {
                        client.setSession(pass0, (ok2, msg) -> {
                            prefs.edit().putBoolean("passphrase_set", ok2).commit();
                            view.setPassphraseSet(ok2);
                        });
                    }
                });
            }, "sc-mfd-verify").start());
        }, "sc-mfd-probe").start();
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
        inputShownAt = System.currentTimeMillis();
        input.setFocusable(true);
        input.setFocusableInTouchMode(true);
        input.requestFocus();
        getWindow().setSoftInputMode(WindowManager.LayoutParams.SOFT_INPUT_ADJUST_RESIZE
                | WindowManager.LayoutParams.SOFT_INPUT_STATE_UNSPECIFIED);
        final InputMethodManager imm = (InputMethodManager) getSystemService(INPUT_METHOD_SERVICE);
        if (imm == null) return;
        input.post(() -> {
            if (input.getVisibility() != View.VISIBLE) return;
            imm.showSoftInput(input, InputMethodManager.SHOW_IMPLICIT);
            main.postDelayed(() -> {
                if (input.getVisibility() != View.VISIBLE || !input.hasFocus()) return;
                if (!imm.isAcceptingText()) imm.showSoftInput(input, InputMethodManager.SHOW_FORCED);
                main.postDelayed(() -> {
                    if (input.getVisibility() == View.VISIBLE && input.hasFocus() && !imm.isAcceptingText()) {
                        imm.toggleSoftInput(InputMethodManager.SHOW_FORCED, 0);
                    }
                }, 180);
            }, 120);
        });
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
    @Override
    public void onFireAction(String action) {
        final String label = view.labelOf(action);
        client.trigger(action, (ok, msg) -> {
            view.onTurretActionResult(action, ok, msg);
            view.notify(ok ? Lang.f("{0} · 已执行", Lang.t(label))
                    : Lang.f("{0} · 未执行", Lang.t(label)) + errSuffix(msg), ok);
        });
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
        client.trigger(action, holdMs, (ok, msg) ->
                view.notify(ok ? Lang.f("{0} · 已长按执行", Lang.t(label))
                        : Lang.f("{0} · 未执行", Lang.t(label)) + errSuffix(msg), ok));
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


    // ----------------------------------------------------------- 17.0.6Beta 小队远程信息共享
    @Override public void onSquadApi(final String action, JSONObject body) {
        final TelemetryClient c = client;
        if (c == null) { view.onSquadApiResult(action, false, null, "no-client"); return; }
        if ("state".equals(action)) {
            c.apiGet("/api/squad/state", 6000, (ok, json, err) -> view.onSquadApiResult("state", ok, json, err));
            return;
        }
        if ("invite".equals(action)) { onSquadInvite(); return; }
        if ("devices".equals(action)) {
            // 17.0.6Beta v4: 音频设备枚举（麦克风 / 扬声器）
            JSONObject db = body == null ? new JSONObject() : body;
            boolean force = db.optBoolean("force", false);
            c.apiGet("/api/squad/audio/devices" + (force ? "?force=1" : ""), 9000, (ok, json, err) -> view.onSquadApiResult("devices", ok, json, err));
            return;
        }
        String path = "/api/squad/" + action;
        JSONObject b = body == null ? new JSONObject() : body;
        // invite-based join punches UDP for up to 20 s (plus LAN fallback), so the client waits 34 s
        int timeout = "join".equals(action) ? 34000 : ("create".equals(action) ? 16000 : 8000);
        // only fixed squad endpoints are reachable here; the action string never carries a path
        if (!"create".equals(action) && !"join".equals(action) && !"leave".equals(action)
                && !"rotate".equals(action) && !"kick".equals(action) && !"radio".equals(action)) {
            view.onSquadApiResult(action, false, null, "bad_action");
            return;
        }
        c.apiPost(path, b, timeout, (ok, json, err) -> view.onSquadApiResult(action, ok, json, err));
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
        c.apiGet("/api/squad/invite", 6000, (ok, json, err) -> {
            if (ok && json != null) view.onSquadInvite(json.optString("invite", ""));
        });
    }

    @Override public void onSquadPtt(final boolean press) {
        final TelemetryClient c = client;
        if (c == null) { view.onSquadPttResult(press, false, null, "no-client"); return; }
        JSONObject b = new JSONObject();
        try { b.put("action", press ? "press" : "release"); } catch (Exception ignored) {}
        c.apiPost("/api/voice/ptt", b, press ? 7000 : 46000, (ok, json, err) -> view.onSquadPttResult(press, ok, json, err));
    }

    @Override public void onSquadSpeak(String text) {
        final TelemetryClient c = client;
        if (c == null || text == null || text.trim().isEmpty() || !squadVoiceAlerts) return;
        try {
            JSONObject b = new JSONObject();
            b.put("text", text);
            b.put("ttl", 9000);
            c.apiPost("/api/voice/speak", b, 8000, null);
        } catch (Exception ignored) {}
    }

    @Override public void onSquadCopy(String text) {
        if (text == null || text.isEmpty()) return;
        try {
            ClipboardManager cm = (ClipboardManager) getSystemService(Context.CLIPBOARD_SERVICE);
            if (cm != null) cm.setPrimaryClip(ClipData.newPlainText("StarBox Squad Invite", text));
        } catch (Exception ignored) {}
    }

    @Override public void onSquadVoiceAlerts(boolean enabled) {
        squadVoiceAlerts = enabled;
        prefs.edit().putBoolean("squad_voice_alerts", enabled).commit();
    }

    @Override public void onSquadRoom(SquadState.Room room) {
        if (view != null) view.onSquadRoom(room);
    }

    @Override public void onSquadEvent(SquadState.Ev ev) {
        if (view != null) view.onSquadEvent(ev);
    }

    @Override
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
    public void onLinkApply(String host, String passphrase, String token) {
        hideKeyboard();
        String h = host == null ? "" : host.trim();
        h = h.replace("http://", "").replace("https://", "");
        while (h.endsWith("/")) h = h.substring(0, h.length() - 1);
        if (!h.isEmpty() && !h.equals(view.getHost())) {
            prefs.edit().putString("host", h).commit();
            customUploaded = false; // 换桥接后旧上传状态失效
            view.setHost(h);
            client.setHost(h);
            lastShipClass = "";
            lastMode = -1;
            refreshActions();
        }
        final String pw = passphrase == null ? "" : passphrase.trim();
        final String tk = token == null ? "" : token.trim();
        final String target = h.isEmpty() ? view.getHost() : h;
        if (tk.matches("\\d{6}")) {
            // Trade the six-digit pairing code for the bridge's long-lived device token first.
            new Thread(() -> {
                String t2 = BridgeFinder.pair(target, tk);
                main.post(() -> {
                    if (t2 == null) {
                        view.notify(Lang.t("配对码无效或桥接未响应"), false);
                        return;
                    }
                    // 保存 6 位配对码：之后桥接重建令牌时自动重新配对自愈
                    prefs.edit().putString("pair_code", tk).commit();
                    applyLink(target, pw, t2);
                });
            }, "sc-mfd-pair").start();
            return;
        }
        // 手动填入的是设备令牌（32 位）：清掉旧配对码，避免错误自愈到旧桥接
        prefs.edit().putString("pair_code", "").commit();
        applyLink(target, pw, tk);
    }

    @Override
    public void onCheckUpdate() {
        manualUpdateCheck();
    }

    @Override public void onKeyFeedback(int sound, boolean haptic, int level) {
        onKeyFeedback(sound, haptic, level, fbVolume);
    }
    @Override public void onKeyFeedback(int sound, boolean haptic, int level, int volume) {
        int ns = sound >= 0 ? Math.max(0, Math.min(5, sound)) : fbSound;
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
        int s = Math.max(0, Math.min(5, sound));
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
            default: dur = 0.280f; decay = 11f; wave = 4; break;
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
            } else {
                v = (float) ((Math.sin(2 * Math.PI * 880f * t) + Math.sin(2 * Math.PI * 1109f * t) + Math.sin(2 * Math.PI * 1319f * t)) / 3f);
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
        // 首选预加载 SoundPool：首次点击即出声，从头播放且单流互斥
        try {
            SoundPool sp = new SoundPool.Builder().setMaxStreams(1)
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

    /** Hard-stop whatever key sound is playing so two sounds can never overlap. */
    private void stopActiveAudio() {
        if (activeTrack != null) {
            try { activeTrack.stop(); } catch (Exception ignored) {}
            activeTrack = null;
        }
        if (customPool != null && customStreamId != 0) {
            try { customPool.stop(customStreamId); } catch (Exception ignored) {}
            customStreamId = 0;
        }
        if (customPlayer != null) {
            try { if (customPlayer.isPlaying()) customPlayer.pause(); } catch (Exception ignored) {}
            try { customPlayer.seekTo(0); } catch (Exception ignored) {}
        }
    }

    private void playLocalPreset(int kind, int volPct) {
        stopActiveAudio();
        AudioTrack tr;
        synchronized (presetTracks) {
            tr = presetTracks[kind];
            if (tr == null) { tr = buildPresetTrack(kind); presetTracks[kind] = tr; }
        }
        if (tr == null) return;
        try { if (tr.getPlayState() != AudioTrack.PLAYSTATE_STOPPED) tr.stop(); } catch (Exception ignored) {}
        try { tr.setPlaybackHeadPosition(0); } catch (Exception ignored) { try { tr.reloadStaticData(); } catch (Exception ignored2) {} }
        try {
            tr.setVolume(Math.max(0f, Math.min(1f, volPct / 100f)));
            tr.play();
            activeTrack = tr;
        } catch (Exception ignored) {}
    }

    private void playLocalCustom(int volPct) {
        stopActiveAudio();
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
        if (fbSource == 0) {
            stopActiveAudio();
            sendComputerKeySound(kind, volPct);
            return;
        }
        if (kind <= 4) playLocalPreset(kind, volPct);
        else if (kind == 5) {
            if (customSoundPath.isEmpty()) return;
            playLocalCustom(volPct);
        }
    }

    private void sendComputerKeySound(final int kind, final int volPct) {
        final String token = prefs.getString("token", "");
        final String filePath = customSoundPath;
        audioExec.execute(() -> {
            HttpURLConnection c = null;
            try {
                String host = prefs.getString("host", "").trim();
                if (host.startsWith("http://")) host = host.substring(7);
                else if (host.startsWith("https://")) host = host.substring(8);
                int slash = host.indexOf('/');
                if (slash >= 0) host = host.substring(0, slash);
                if (host.isEmpty()) return;
                JSONObject o = new JSONObject();
                o.put("kind", kind);
                o.put("volume", volPct);
                boolean withData = false;
                if (kind == 5) {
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
                c.setConnectTimeout(1500);
                c.setReadTimeout(6000);
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                if (token != null && !token.isEmpty()) c.setRequestProperty("X-MFD-Token", token);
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

    @Override
    public void onUpdateChoice(boolean update, String version, String url) {
        if (!update) {
            // "否": remember this version so later launches stay quiet until an even newer one appears
            if (version != null && !version.isEmpty()) {
                prefs.edit().putString("update_skip_version", version).commit();
            }
            return;
        }
        if (url == null || url.trim().isEmpty()) {
            view.notify(Lang.t("未找到可用的下载链接"), false);
            return;
        }
        // Updates are downloaded from the browser / GitHub release page. StarBox never downloads or
        // installs APK files itself (no REQUEST_INSTALL_PACKAGES, no in-app installer).
        try {
            Intent i = new Intent(Intent.ACTION_VIEW, Uri.parse(url.trim()));
            i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(i);
            view.notifyEssential(Lang.t("已打开浏览器 · 请下载并安装新版本即可完成更新"), false);
        } catch (Exception e) {
            view.notify(Lang.t("未找到可用的下载链接"), false);
        }
    }

    /** Store the link credentials, hand them to the client and re-connect the game session. */
    private void applyLink(final String h, final String pw, final String tk) {
        prefs.edit().putString("passphrase", pw).putString("token", tk).commit();
        customUploaded = false; // 令牌已更新，下次自定义音效重新上传到当前桥接
        view.setLinkValues(h, pw, tk);
        client.setToken(tk);
        client.setSession(pw, (ok, msg) -> {
            boolean on = ok && !pw.isEmpty();
            prefs.edit().putBoolean("passphrase_set", on).commit();
            view.setPassphraseSet(on);
            lastShipClass = "";
            lastMode = -1;
            refreshActions();
            view.notify(ok ? Lang.t(pw.isEmpty() ? "已改回本机配置的口令" : "口令已保存 · 桥接已重新连接")
                    : Lang.t("口令未生效") + errSuffix(msg), ok);
        });
    }

    // ----------------------------------------------------------- voice (VerseCopilot via single bridge)
    private void refreshVoice() {
        if (!bridgeLive) return;
        final String host = view.getHost(), token = view.getLinkToken() == null ? "" : view.getLinkToken();
        new Thread(() -> {
            VoiceState st = VoiceClient.getStateSync(host, token);
            if (st == null) return;
            main.post(() -> { if (bridgeLive) view.setVoiceState(st); });
        }, "voice-state").start();
    }

    private void saveVoicePending() {
        prefs.edit().putString("voice_pending", VoiceClient.pendingToJson(view.getVoicePending())).commit();
    }

    private void onBridgeBecameLive() {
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

    /** Replay preview-mode changes through the single bridge as soon as the PC link is live. */
    private void flushVoicePending(final VoicePending p) {
        if (voiceFlushing) return;
        voiceFlushing = true;
        final String host = view.getHost(), token = view.getLinkToken() == null ? "" : view.getLinkToken();
        new Thread(() -> {
            String err = "";
            try {
                if (p.muteSet || p.volumeSet || p.rateSet || !p.voiceId.isEmpty() || !p.voiceFx.isEmpty() || !p.language.isEmpty() || p.sfxSet || !p.tune.isEmpty()) {
                    JSONObject b = new JSONObject();
                    if (p.muteSet) b.put("mute", p.mute);
                    if (p.volumeSet) b.put("volume", p.volume);
                    if (p.rateSet) b.put("voice_rate", p.rate);
                    if (!p.language.isEmpty()) b.put("language", p.language);
                    if (!p.voiceId.isEmpty()) b.put("voice_id", p.voiceId);
                    if (!p.voiceFx.isEmpty()) b.put("voice_fx", p.voiceFx);
                    if (p.sfxSet) b.put("sfx_enabled", p.sfx);
                    for (java.util.Map.Entry<String, String> e : p.tune.entrySet()) {
                        try { b.put(e.getKey(), Integer.parseInt(e.getValue())); } catch (Exception ignore) {}
                    }
                    VoiceClient.Result r = VoiceClient.postSync(host, token, "/api/voice/settings", b, 9000);
                    if (!r.ok) err = r.error.isEmpty() ? "音色或声音设置未被接受" : r.error;
                }
                if (err.isEmpty()) {
                    for (java.util.Map.Entry<String, Boolean> e : p.alerts.entrySet()) {
                        JSONObject b = new JSONObject();
                        b.put("key", e.getKey());
                        b.put("value", e.getValue());
                        VoiceClient.Result r = VoiceClient.postSync(host, token, "/api/voice/toggle", b, 9000);
                        if (!r.ok) { err = r.error.isEmpty() ? "告警开关未被接受" : r.error; break; }
                    }
                }
                if (err.isEmpty() && !p.preset.isEmpty()) {
                    JSONObject b = new JSONObject();
                    b.put("preset", p.preset);
                    VoiceClient.Result r = VoiceClient.postSync(host, token, "/api/voice/preset", b, 9000);
                    if (!r.ok) err = r.error.isEmpty() ? "说话预设未被接受" : r.error;
                }
                if (err.isEmpty() && p.ai) {
                    JSONObject b = new JSONObject();
                    if (p.aiKey != null && !p.aiKey.isEmpty()) b.put("api_key", p.aiKey);
                    if (p.aiBase != null && !p.aiBase.isEmpty()) b.put("base_url", p.aiBase);
                    if (p.aiModel != null && !p.aiModel.isEmpty()) b.put("model", p.aiModel);
                    VoiceClient.Result r = VoiceClient.postSync(host, token, "/api/voice/ai", b, 15000);
                    if (!r.ok) err = r.error.isEmpty() ? "AI 大脑设置未被接受" : r.error;
                }
            } catch (Exception ex) {
                err = ex.getClass().getSimpleName() + (ex.getMessage() == null ? "" : ": " + ex.getMessage());
            }
            final String ferr = err;
            main.post(() -> {
                voiceFlushing = false;
                if (ferr.isEmpty()) {
                    view.setVoicePending(new VoicePending());
                    saveVoicePending();
                    view.notify("离线预览设置已同步 · 电脑端语音播报已就绪", true);
                    refreshVoice();
                } else {
                    // keep only what could not be applied; drop succeeded items is overkill for idempotent replay
                    saveVoicePending();
                    view.notify("语音设置同步失败：" + ferr, false);
                    refreshVoice();
                }
            });
        }, "voice-flush").start();
    }

    private void runVoicePost(final String path, final JSONObject body, final int readTimeout, final String okMsg, final boolean isAi, final boolean aiTest) {
        final String host = view.getHost(), token = view.getLinkToken() == null ? "" : view.getLinkToken();
        new Thread(() -> {
            VoiceClient.Result r = VoiceClient.postSync(host, token, path, body, readTimeout);
            main.post(() -> {
                if (r.state != null) view.setVoiceState(r.state);
                if (isAi) {
                    if (!r.ok) {
                        view.notify("AI 大脑操作失败：" + (r.error.isEmpty() ? "桥接未响应" : r.error), false);
                    } else if (aiTest) {
                        boolean good = r.aiOk || r.speakOk || r.message.contains("成功") || r.message.contains("正常") || r.message.contains("通过");
                        view.notify(good ? (r.message.isEmpty() ? "AI 大脑连接正常 · 已生效" : r.message) : "AI 已保存，但测试未通过 · 可先不接 AI 使用", good);
                    } else {
                        view.notify(okMsg, true);
                    }
                } else if (!r.ok) {
                    view.notify("语音操作失败：" + (r.error.isEmpty() ? "桥接未响应" : r.error), false);
                    refreshVoice();
                } else {
                    view.notify(r.message.isEmpty() ? okMsg : r.message, true);
                }
            });
        }, "voice-post").start();
    }

    @Override public void onVoicePendingChanged() { saveVoicePending(); }

    @Override public void onVoiceSet(String field, String value) {
        try {
            JSONObject b = new JSONObject();
            if ("mute".equals(field) || "sfx_enabled".equals(field)) b.put(field, "1".equals(value) || "true".equalsIgnoreCase(value));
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
                if (test) b.put("test", true);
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

    @Override public void onVoiceAutoland(boolean start) {
        try {
            JSONObject b = new JSONObject();
            b.put("action", start ? "start" : "cancel");
            runVoicePost("/api/voice/autoland", b, 14000, start ? "辅助降落已启动" : "已取消辅助降落", false, true);
        } catch (Exception e) { refreshVoice(); }
    }

    // ----------------------------------------------------------- 离线语音指令
    @Override
    public void onVoiceCmdSettingChanged(boolean enabled, boolean debug, boolean confirm, boolean pinyin) {
        vcEnabled = enabled; vcDebug = debug; vcConfirm = confirm; vcPinyin = pinyin;
        prefs.edit().putBoolean("vc_enabled", enabled).putBoolean("vc_debug", debug)
                .putBoolean("vc_confirm", confirm).putBoolean("vc_pinyin", pinyin).commit();
    }

    @Override
    public void onVoiceCmdStart() {
        if (!vcEnabled) { view.notify(Lang.t("语音指令已关闭"), false); return; }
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

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_MIC) return;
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
        vcAsrSource = bridge ? "bridge" : "local";
        prefs.edit().putString("vc_asr_source", vcAsrSource).commit();
        if (vc != null) vc.setAsrSource(vcAsrSource);
        updateBridgePrompt();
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

    // ----------------------------------------------------------- telemetry
    @Override
    public void onSnapshot(Snapshot s) {
        if (s != null && !s.hasFrame) {
            // status-only push from the bridge (heartbeat / reconnect notice): the view takes the
            // link fields over silently, and there is nothing to re-fetch for the game side
            view.setSnapshot(s);
            boolean live0 = "live".equals(s.bridgeStatus);
            if (live0 && !bridgeLive) { bridgeLive = true; onBridgeBecameLive(); }
            else if (!live0) bridgeLive = false;
            return;
        }
        int mode = 0;
        if (s != null && "live".equals(s.bridgeStatus)) {
            if (s.hasVehicle) mode = 1;
            else if (s.hasActor && !s.seated()) mode = 2;
        }
        view.setSnapshot(s);        // the view re-tints itself (and cross-fades) to the ship's brand
        boolean live = s != null && "live".equals(s.bridgeStatus);
        if (live && !bridgeLive) { bridgeLive = true; onBridgeBecameLive(); }
        else if (!live) bridgeLive = false;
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
        Snapshot s = new Snapshot();
        s.bridgeStatus = "none";
        bridgeLive = false;
        voicePollArmed = false;
        main.removeCallbacks(voicePollTask);
        view.setSnapshot(s);
        // 17.0.6 修复：401（配对码无效或缺失）时用保存的 6 位配对码自动重新换取令牌；
        // 桥接重启/重建运行时换了令牌后，手机不再卡在断开页。
        final String savedCode = prefs.getString("pair_code", "");
        if (reason != null && reason.equals(Lang.t("配对码无效或缺失"))
                && savedCode != null && savedCode.matches("\\d{6}") && !repairingAuth) {
            repairingAuth = true;
            final String h = view.getHost();
            new Thread(() -> {
                String t2 = BridgeFinder.pair(h, savedCode);
                boolean ok = t2 != null && BridgeFinder.proves(h, t2);
                main.post(() -> {
                    repairingAuth = false;
                    if (ok) {
                        prefs.edit().putString("token", t2).commit();
                        client.setToken(t2);
                        view.setLinkValues(h, view.getLinkPass(), t2);
                        lastShipClass = "";
                        lastMode = -1;
                        refreshActions();
                    }
                });
            }, "sc-mfd-repair").start();
        }
        autoDiscover(false);      // the PC may have moved to another address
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
        if (hasFocus) hideSystemBars();
    }

    @Override
    public void onConfigurationChanged(Configuration newConfig) {
        super.onConfigurationChanged(newConfig);
        hideSystemBars();
    }

    @Override
    public void onBackPressed() {
        if (view != null && view.isSettingsOpen()) {
            view.setSettingsOpen(false);
            return;
        }
        if (view != null && view.isSquadOpen()) {
            view.closeSquad();
            hideKeyboard();
            return;
        }
        if (view != null && view.isUpdateOpen()) {
            view.setUpdateOpen(false);
            return;
        }
        if (view != null && view.isAiOpen()) {
            view.closeAi();
            hideKeyboard();
            return;
        }
        if (view != null && view.isLangOpen()) {
            view.setLangOpen(false);
            return;
        }
        if (view != null && view.isThemeOpen()) {
            view.setThemeOpen(false);
            return;
        }
        if (view != null && view.isCustomiserOpen()) {
            view.setCustomiser(false, 0);
            return;
        }
        if (view != null && view.isOverlayOpen()) {
            view.setOverlay(false);
            hideKeyboard();
            return;
        }
        moveTaskToBack(true);
    }

    @Override
    protected void onResume() {
        super.onResume();
        appForeground = true;
        main.removeCallbacks(wakeGateTask);
        main.post(wakeGateTask);
    }

    @Override
    protected void onPause() {
        appForeground = false;
        main.removeCallbacks(wakeGateTask);
        if (view != null) view.onAppPause();   // 17.0.6Beta: 切到后台时立即松开「按住说话」，收音不留挂
        if (vc != null) {
            vc.setWakeAllowed(false);
            vc.cancel();
        }
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        bridgeLive = false;
        appForeground = false;
        main.removeCallbacks(wakeGateTask);
        main.removeCallbacksAndMessages(null);
        if (vc != null) vc.release();
        if (client != null) client.stop();
        super.onDestroy();
    }
}
