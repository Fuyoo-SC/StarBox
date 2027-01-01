package com.fuyoo.starbox;

import android.annotation.SuppressLint;
import android.content.Context;
import android.media.AudioFormat;
import android.media.AudioRecord;
import android.media.MediaRecorder;
import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayDeque;
import java.util.Arrays;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * 语音这块的总控：
 *   - 按住说话（设置页里）：AudioRecord 录 16k 单声道 PCM → 简单能量 VAD → AsrEngine 实时出字 → 松开收尾；
 *   - 语音唤醒（主驾驶舱页）：同一个线程池里跑唤醒循环，先用 KeywordSpotter 一直听唤醒词，命中后切 ASR 收指令；
 *     只有主驾驶舱页允许听的时候才开麦，按住说话/进设置/切后台都会让唤醒先停。
 * 两个模式共用后台线程，靠 pttWanted / wakeAllowed 等 volatile 标记互相让路。
 */
final class VoiceCommandController {
    interface Listener {
        void onVcState(int state, String note);
        void onVcPartial(String text);
        void onVcFinal(String text, long durationMs);
        void onVcError(String message);
        // ---- 语音唤醒
        void onWakeState(int state, String note);
        void onWakePartial(String text);
        void onWakeCommand(String wakeWord, String raw, String command, long durationMs);
        void onWakeIdle(String raw, boolean timeout);
        void onWakeError(String message);
        // ---- 语音助手扩展包 / 声纹
        void onVpEnrollState(int state, String note);
        void onVpEnrollResult(int pass, boolean ok, float score, boolean saved, String message);
        void onVpRejected(boolean wake, float score, float threshold);
        void onAsrNote(String message);
        // ---- PC Star-80 模型：直接返回动作 id 列表（识别文字 text 可能为空）
        default void onVcStarActions(String text, java.util.List<String> actions, long durationMs) {}
        default void onWakeStarActions(String wake, String text, java.util.List<String> actions, long durationMs) {}
        /** 调试信息（动作/概率/耗时），只进日志。 */
        default void onStarInfo(String detail) {}
    }

    static final int ST_IDLE = 0, ST_LOADING = 1, ST_LISTENING = 2, ST_FINISHING = 3;

    static final int WK_OFF = 0, WK_LOADING = 1, WK_IDLE = 2, WK_CAPTURE = 3, WK_ARMED = 4;

    private static final int SAMPLE_RATE = 16000;
    private static final int CHUNK = 1600;              // 100ms 一块
    private static final int MAX_MS = 12000;            // 按住说话只说松手才停；这个只是防按住忘了松的兜底
    private static final int MIN_SPEECH_MS = 280;       // 太短多半是误触或者只说了个语气词

    // 唤醒后的时间参数（按住说话不受这些影响）
    private static final int SILENCE_STOP_MS = 1300;    // 静音 1.3s 收尾
    private static final int WAKE_ARMED_QUIET_MS = 5000; // 「我在听」没人说话 5s 自动退出
    private static final int WAKE_TOTAL_MAX_MS = 8000;   // 唤醒后总共最多听 8s
    private static final int PRE_ROLL_CHUNKS = 12;       // 命中前的 1.2s 一起喂给识别（含完整唤醒词，ASR 整句对齐更准）

    private final Context app;
    private final Listener listener;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ExecutorService exec = Executors.newSingleThreadExecutor();
    private final AsrEngine engine = new AsrEngine();
    private final WakeEngine wakeEngine = new WakeEngine();

    // ---- 按住说话
    private volatile String modelKey = AsrEngine.MODEL_14M;
    private boolean modelDirty = false;      // 切换模型时正有任务在跑，等它收尾后再加载新模型
    private boolean active = false;          // PTT 任务在跑（加载模型或正在录）；由 synchronized(this) 保护
    private boolean pendingRestart = false;
    private volatile boolean wantListen = false;
    private volatile boolean stopRequested = false;
    private volatile boolean cancelRequested = false;
    private volatile boolean recording = false;
    private volatile AudioRecord rec = null;
    private long lastPartialAt = 0L;

    // ---- 语音唤醒
    private volatile boolean wakeEnabled = false;
    private volatile boolean wakeAllowed = false;
    private volatile boolean released = false;
    private volatile boolean pttWanted = false;   // 按住说话优先
    private volatile int abortGen = 0;
    private volatile int wakeConfigGen = 0;
    private volatile long wakeFailUntil = 0L;     // 出错了歇 5 秒再重试，别刷屏
    private volatile String wakeInline = "";
    private volatile String wakeStripCsv = "";
    private volatile float wakeScore = 1.0f;
    private volatile float wakeThreshold = 0.25f;
    private boolean wakeLoopScheduled = false;    // 由 synchronized(this) 保护
    private volatile AudioRecord wakeRec = null;

    // ---- 语音助手扩展包（电脑识别 / 声纹）
    private final BridgeAssistantClient bridge = new BridgeAssistantClient();
    private volatile String asrSource = "local";        // local / bridge / star
    private volatile String bridgePrompt = "";
    private volatile int vpMode = 0;                    // 0 关 / 1 仅唤醒 / 2 全部
    private volatile int vpLocation = 0;                // 0 手机本地 / 1 电脑远端
    private volatile float vpThresh = 0.55f;
    private final VoiceprintEngine vpEngine = new VoiceprintEngine();
    private volatile int vpEnrollPass = 0;              // 0 空闲 / 1 等第一遍 / 2 等第二遍
    private volatile boolean vpRecActive = false, vpStopReq = false, vpAbortReq = false;
    private volatile AudioRecord vpRec = null;
    private float[] vpPass1Emb = null;
    private String vpSession = null;

    VoiceCommandController(Context ctx, Listener l) {
        app = ctx.getApplicationContext();
        listener = l;
    }

    // ------------------------------------------------------------ 按住说话接口
    /** 进「语音指令」页就提前把模型加载好，省得第一次按住还要等（主线程调）。 */
    synchronized void warmUp() {
        final String key = modelKey;
        if (active || (engine.isReady() && key.equals(engine.getLoadedModel()))) return;
        active = true;
        pendingRestart = false;
        wantListen = false;
        stopRequested = false;
        cancelRequested = false;
        postState(ST_LOADING, "正在准备离线识别引擎…");
        exec.execute(new Runnable() {
            @Override public void run() {
                if (!(engine.isReady() && key.equals(engine.getLoadedModel())) && !engine.init(app, key)) {
                    String err = engine.getError();
                    finishWithError("离线识别引擎初始化失败：" + (err.isEmpty() ? "未知原因" : err));
                    return;
                }
                if (wantListen && !cancelRequested) {
                    recordLoop();
                    return;
                }
                endTask(ST_IDLE, "空闲");
            }
        });
    }

    /** 启动时恢复上次选的模型，只记下来不加载。主线程调。 */
    void setModelKey(String key) {
        modelKey = AsrEngine.normalizeKey(key);
    }

    // ------------------------------------------------------------ 语音助手扩展包 / 声纹接口
    void setAsstEndpoint(String host, String token) { bridge.setEndpoint(host, token); }
    void setAsrSource(String src) {
        asrSource = "bridge".equals(src) ? "bridge" : ("star".equals(src) ? "star" : "local");
    }
    void setBridgePrompt(String p) { bridgePrompt = p == null ? "" : p; }
    void setVoiceprintConfig(int mode, int location, int thrLevel) {
        vpMode = Math.max(0, Math.min(2, mode));
        vpLocation = location == 1 ? 1 : 0;
        vpThresh = thrLevel <= 0 ? 0.42f : (thrLevel >= 2 ? 0.65f : 0.55f);
    }
    void vpResetEnroll() { vpEnrollPass = 0; vpPass1Emb = null; vpSession = null; }

    /** 开始录一遍声纹（按住按钮调用；松开调 vpEnrollStop）。主线程调。 */
    void vpEnrollStart() {
        if (vpRecActive) return;
        if (vpEnrollPass == 0) vpEnrollPass = 1;
        final int pass = vpEnrollPass;
        synchronized (this) {
            if (active) { postNote("语音功能正忙，请稍后再试"); return; }
            active = true;
        }
        vpStopReq = false; vpAbortReq = false;
        postVpEnrollState(1, "正在录音…读完松开");
        exec.execute(new Runnable() {
            @Override public void run() {
                try { vpEnrollLoop(pass); }
                catch (Throwable t) { postVpEnrollResult(pass, false, 0f, false, "录入失败：" + t.getClass().getSimpleName()); }
                finally {
                    synchronized (VoiceCommandController.this) { active = false; }
                    postVpEnrollState(0, "");
                    maybeScheduleWake();
                }
            }
        });
    }

    void vpEnrollStop() { vpStopReq = true; }

    /** 切换模型：丢掉旧模型，按新模型重新加载并预热。主线程调。 */
    synchronized void setModel(String key) {
        final String want = AsrEngine.normalizeKey(key);
        if (want.equals(modelKey) && want.equals(engine.getLoadedModel())) return;
        modelKey = want;
        wakeFailUntil = 0L;
        if (active) {
            cancel();
            modelDirty = true;       // 当前任务收尾后 endTask 会自己加载新模型
            return;
        }
        if (wakeLoopScheduled) {
            modelDirty = true;       // 唤醒循环看到 modelDirty 会退出，清理完再按新模型重建
            return;
        }
        active = true;
        pendingRestart = false;
        wantListen = false;
        stopRequested = false;
        cancelRequested = false;
        postState(ST_LOADING, "正在切换识别模型…");
        exec.execute(new Runnable() {
            @Override public void run() {
                engine.release();
                if (!engine.init(app, want)) {
                    String err = engine.getError();
                    finishWithError("离线识别引擎初始化失败：" + (err.isEmpty() ? "未知原因" : err));
                    return;
                }
                if (wantListen && !cancelRequested) {
                    recordLoop();
                    return;
                }
                endTask(ST_IDLE, "空闲");
            }
        });
    }

    /** 按住说话开始。主线程调。 */
    synchronized void start() {
        pttWanted = true;
        if (active) {
            if (!cancelRequested) wantListen = true;
            else pendingRestart = true;
            return;
        }
        active = true;
        pendingRestart = false;
        wantListen = true;
        stopRequested = false;
        cancelRequested = false;
        final String key = modelKey;
        final boolean warm = engine.isReady() && key.equals(engine.getLoadedModel());
        if (!warm) postState(ST_LOADING, "正在准备离线识别引擎…");
        exec.execute(new Runnable() {
            @Override public void run() {
                if (!(engine.isReady() && key.equals(engine.getLoadedModel())) && !engine.init(app, key)) {
                    String err = engine.getError();
                    finishWithError("离线识别引擎初始化失败：" + (err.isEmpty() ? "未知原因" : err));
                    return;
                }
                if (!wantListen || cancelRequested) {
                    endTask(ST_IDLE, "空闲");
                    return;
                }
                recordLoop();
            }
        });
    }

    /** 松开手指。主线程调。 */
    void stop() {
        stopRequested = true;
        if (!recording) wantListen = false;   // 模型还没加载完就松手了，直接算了
    }

    /** 取消（切换 tab、退出设置、切后台都走这里）。主线程调。 */
    void cancel() {
        abortGen++;
        cancelRequested = true;
        stopRequested = true;
        wantListen = false;
        AudioRecord r = rec;
        if (r != null) {
            try { r.stop(); } catch (Throwable ignored) {}
        }
        if (vpRecActive || vpRec != null) {
            vpAbortReq = true;
            vpStopReq = true;
            AudioRecord vr = vpRec;
            if (vr != null) { try { vr.stop(); } catch (Throwable ignored) {} }
        }
        // 唤醒循环每 100ms 会自己看 wakeAllowed / pttWanted 退出，这里别去 stop 它的 AudioRecord，
        // 免得 read 返回负数被当成麦克风错误
    }

    /** 丢掉已经加载的模型，下次按住说话或唤醒时重新加载。主线程调。 */
    void reload() {
        wakeFailUntil = 0L;
        cancel();
        postWakeState(WK_OFF, "");
        try {
            exec.execute(new Runnable() {
                @Override public void run() {
                    engine.release();
                    wakeEngine.release();
                }
            });
        } catch (Throwable ignored) {}
    }

    /** Activity 销毁时收尾。 */
    void release() {
        released = true;
        wakeEnabled = false;
        wakeAllowed = false;
        cancel();
        try {
            exec.execute(new Runnable() {
                @Override public void run() {
                    engine.release();
                    wakeEngine.release();
                    vpEngine.release();
                }
            });
            exec.shutdown();
        } catch (Throwable ignored) {}
    }

    // ------------------------------------------------------------ 唤醒接口
    /** 设置页改了唤醒开关 / 唤醒词 / 灵敏度。主线程调。 */
    void setWakeConfig(boolean enabled, String presetsCsv, String custom, int sensitivity) {
        WakeWords.Config cfg = WakeWords.build(presetsCsv, custom);
        float thr = sensitivity <= 0 ? 0.35f : (sensitivity >= 2 ? 0.18f : 0.25f);
        boolean changed = enabled != wakeEnabled
                || !cfg.inline.equals(wakeInline)
                || !cfg.stripCsv.equals(wakeStripCsv)
                || thr != wakeThreshold;
        wakeInline = cfg.inline;
        wakeStripCsv = cfg.stripCsv;
        wakeScore = 1.0f;
        wakeThreshold = thr;
        wakeEnabled = enabled;
        wakeFailUntil = 0L;
        if (changed) wakeConfigGen++;
        if (!enabled) {
            abortGen++;
            postWakeState(WK_OFF, "");
        } else {
            maybeScheduleWake();
        }
    }

    /** 当前页面/前后台是否允许监听唤醒。主线程轮询调。 */
    synchronized void setWakeAllowed(boolean allowed) {
        wakeAllowed = allowed;
        if (allowed) maybeScheduleWake();
    }

    private synchronized void maybeScheduleWake() {
        if (released || !wakeEnabled || !wakeAllowed) return;
        if (System.currentTimeMillis() < wakeFailUntil) return;
        if (active || wakeLoopScheduled) return;
        wakeLoopScheduled = true;
        try {
            exec.execute(wakeLoopRunnable);
        } catch (Throwable t) {
            wakeLoopScheduled = false;
        }
    }

    private void failWake(String message) {
        wakeFailUntil = System.currentTimeMillis() + 5000L;
        postWakeError(message);
    }

    private final Runnable wakeLoopRunnable = new Runnable() {
        @Override public void run() {
            try {
                wakeLoopBody();
            } catch (Throwable t) {
                failWake("语音唤醒运行出错：" + describe(t));
            } finally {
                synchronized (VoiceCommandController.this) {
                    wakeLoopScheduled = false;
                }
            }
            maybeScheduleWake();
        }
    };

    /** 唤醒待机循环：听唤醒词 → 命中进 wakeCapture 收指令 → 收完接着听。 */
    private void wakeLoopBody() {
        if (released || !wakeEnabled || !wakeAllowed || pttWanted) {
            postWakeState(WK_OFF, "");
            return;
        }
        final int myCfg = wakeConfigGen;
        postWakeState(WK_LOADING, "正在准备语音唤醒…");

        // 先把 ASR 预备好：唤醒命中后直接就能识别，不用再等模型加载
        final String key = modelKey;
        if (!(engine.isReady() && key.equals(engine.getLoadedModel())) || modelDirty) {
            modelDirty = false;
            engine.release();
            if (!engine.init(app, key)) {
                String err = engine.getError();
                failWake("离线识别引擎初始化失败：" + (err.isEmpty() ? "未知原因" : err));
                postWakeState(WK_OFF, "");
                return;
            }
        }
        // 唤醒模型（关键词/阈值变了就重新初始化）
        String sig = WakeEngine.sigOf(wakeInline, wakeScore, wakeThreshold);
        if (!wakeEngine.isReady() || !sig.equals(wakeEngine.getLoadedSig())) {
            if (!wakeEngine.init(app, wakeInline, wakeScore, wakeThreshold)) {
                String err = wakeEngine.getError();
                failWake("语音唤醒引擎初始化失败：" + (err.isEmpty() ? "未知原因" : err));
                postWakeState(WK_OFF, "");
                return;
            }
        }
        if (released || !wakeEnabled || !wakeAllowed || pttWanted) {
            postWakeState(WK_OFF, "");
            return;
        }

        AudioRecord r = openWakeMic();
        if (r == null) {
            failWake("无法打开麦克风（可能被其他应用占用，或缺少录音权限）");
            postWakeState(WK_OFF, "");
            return;
        }
        wakeRec = r;
        final short[] buf = new short[CHUNK];
        final ArrayDeque<short[]> preRoll = new ArrayDeque<>();
        double bgNoise = 0;
        try {
            r.startRecording();
            wakeEngine.startStream();
            postWakeState(WK_IDLE, "待唤醒");
            while (!released && wakeEnabled && wakeAllowed && !pttWanted && !modelDirty && wakeConfigGen == myCfg) {
                int n;
                try {
                    n = r.read(buf, 0, CHUNK);
                } catch (Throwable t) {
                    n = -1;
                }
                if (n <= 0) {
                    if (n < 0) {
                        if (!released && wakeEnabled && wakeAllowed && !pttWanted) failWake("读取麦克风失败（" + n + "）");
                        break;
                    }
                    continue;
                }
                short[] cp = Arrays.copyOf(buf, n);
                preRoll.addLast(cp);
                while (preRoll.size() > PRE_ROLL_CHUNKS) preRoll.removeFirst();
                double rms = rms(buf, n);
                if (bgNoise <= 0) bgNoise = rms;
                else if (rms < Math.max(420.0, bgNoise * 2.6)) bgNoise = bgNoise * 0.97 + rms * 0.03;

                String hit = wakeEngine.accept(buf, n);
                if (hit == null || hit.isEmpty()) continue;

                // 命中：把预录的 500ms + 后面的实时音频交给 ASR
                int rc = wakeCapture(r, buf, preRoll, hit, bgNoise, myCfg);
                preRoll.clear();
                if (rc == RC_EXIT) break;
                if (!released && wakeEnabled && wakeAllowed && !pttWanted && !modelDirty && wakeConfigGen == myCfg) {
                    wakeEngine.startStream();
                    postWakeState(WK_IDLE, "待唤醒");
                }
            }
        } catch (Throwable t) {
            if (!released) failWake("语音唤醒出错：" + describe(t));
        } finally {
            wakeRec = null;
            try { if (r.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) r.stop(); } catch (Throwable ignored) {}
            try { r.release(); } catch (Throwable ignored) {}
            wakeEngine.cancelStream();
            boolean still = !released && wakeEnabled && wakeAllowed && !pttWanted && System.currentTimeMillis() >= wakeFailUntil;
            postWakeState(still ? WK_IDLE : WK_OFF, still ? "待唤醒" : "");
            if (modelDirty && !released) {
                modelDirty = false;
                engine.release();
            }
        }
    }

    private static final int RC_CONTINUE = 0, RC_EXIT = 1;

    /**
     * 唤醒命中后的收音：先听这一句（可能直接带指令），只喊了唤醒词就进「我在听」窗口等下一句。
     * 返回 RC_CONTINUE 继续待唤醒循环，RC_EXIT 表示该退出（切后台/按住说话/换模型等）。
     */
    private int wakeCapture(AudioRecord r, short[] buf, ArrayDeque<short[]> preRoll, String hitWord, double bgNoise, int myCfg) {
        final int myAbort = abortGen;
        postWakeState(WK_CAPTURE, "识别中…");
        engine.startStream();
        final java.util.ArrayList<short[]> captured = new java.util.ArrayList<>();
        for (short[] c : preRoll) { engine.accept(c, c.length); captured.add(c); }
        preRoll.clear();

        long tHit = System.currentTimeMillis();
        long lastVoicedAt = tHit;
        long armedAt = 0L;
        boolean armed = false;
        String lastPartial = "";
        long lastPartialAt = 0L;
        String lastRaw = "";
        double bg = bgNoise;
        while (true) {
            if (released || abortGen != myAbort || modelDirty || wakeConfigGen != myCfg) {
                engine.cancel();
                postWakeState(WK_OFF, "");
                return RC_EXIT;
            }
            if (pttWanted) {
                engine.cancel();
                postWakeState(WK_OFF, "");
                return RC_EXIT;
            }
            if (!wakeEnabled || !wakeAllowed) {
                engine.cancel();
                postWakeState(WK_OFF, "");
                return RC_EXIT;
            }
            int n;
            try {
                n = r.read(buf, 0, CHUNK);
            } catch (Throwable t) {
                n = -1;
            }
            if (n <= 0) {
                if (n < 0) {
                    engine.cancel();
                    // 被 cancel()/切后台停掉录音时 read 可能返回负数，这时不算错
                    if (wakeEnabled && wakeAllowed && !released && !pttWanted) failWake("读取麦克风失败（" + n + "）");
                    postWakeState(WK_OFF, "");
                    return RC_EXIT;
                }
                continue;
            }
            captured.add(Arrays.copyOf(buf, n));
            long nowMs = System.currentTimeMillis();
            long elapsed = nowMs - tHit;
            double rms = rms(buf, n);
            double thresh = Math.max(380.0, bg * 2.4);
            if (rms > thresh) lastVoicedAt = nowMs;
            else bg = bg <= 0 ? rms : bg * 0.97 + rms * 0.03;

            String partial = engine.accept(buf, n);
            if (partial == null) partial = "";
            lastRaw = partial;
            WakeWords.Strip sr = WakeWords.stripWake(partial, wakeStripCsv);
            boolean hasCmd = sr.hasCommand;
            if (!partial.isEmpty() && !partial.equals(lastPartial) && nowMs - lastPartialAt >= 80L) {
                lastPartial = partial;
                lastPartialAt = nowMs;
                postWakePartial(sr.matched && hasCmd ? sr.rest : partial);
            }
            long silence = nowMs - lastVoicedAt;
            if (!armed) {
                if (elapsed >= WAKE_TOTAL_MAX_MS) return finishWakeCapture(hitWord, tHit, lastRaw, captured);
                if (silence >= SILENCE_STOP_MS) {
                    if (hasCmd) return finishWakeCapture(hitWord, tHit, lastRaw, captured);
                    // 这一句只喊了唤醒词：换一条干净的识别流，进入「我在听」窗口
                    armed = true;
                    armedAt = nowMs;
                    lastVoicedAt = nowMs;
                    engine.cancel();
                    engine.startStream();
                    captured.clear();
                    lastPartial = "";
                    postWakePartial("");
                    postWakeState(WK_ARMED, "我在听…");
                }
            } else {
                boolean speechAfterArm = lastVoicedAt > armedAt + 30L;
                if (speechAfterArm && silence >= SILENCE_STOP_MS) return finishWakeCapture(hitWord, tHit, lastRaw, captured);
                if (elapsed >= WAKE_TOTAL_MAX_MS) {
                    if (!speechAfterArm) {
                        engine.cancel();
                        postWakeState(WK_IDLE, "待唤醒");
                        postWakeIdle(lastRaw, true);
                        return RC_CONTINUE;
                    }
                    return finishWakeCapture(hitWord, tHit, lastRaw, captured);
                }
                if (!speechAfterArm && nowMs - armedAt >= WAKE_ARMED_QUIET_MS) {
                    engine.cancel();
                    postWakeState(WK_IDLE, "待唤醒");
                    postWakeIdle(lastRaw, true);
                    return RC_CONTINUE;
                }
            }
        }
    }

    private int finishWakeCapture(String hitWord, long tHit, String lastRaw, java.util.ArrayList<short[]> captured) {
        long dur = System.currentTimeMillis() - tHit;
        boolean still = !released && wakeEnabled && wakeAllowed && !pttWanted && !modelDirty;
        String localText = engine.finish();
        if (localText == null) localText = "";
        localText = localText.trim();
        String engErr = engine.getError();
        String text = localText;
        short[] all = concatChunks(captured);
        if (still && "star".equals(asrSource) && all.length >= 3200) {
            // PC Star：有动作直接派发；只有文本则走原有文本匹配
            StarResult sr = starTranscribe(all, all.length);
            if (sr.ok && !sr.actions.isEmpty()) {
                if (vpMode >= 1) {
                    VpRes vp = verifyVoiceprint(all, all.length, true);
                    if (!vp.ok) {
                        postWakeState(WK_IDLE, "待唤醒");
                        postVpRejected(true, vp.score, vpThresh);
                        return RC_CONTINUE;
                    }
                }
                postStarInfo(sr.detail);
                postWakeState(WK_IDLE, "待唤醒");
                postWakeStarActions(hitWord == null ? "唤醒" : hitWord, sr.text, sr.actions, dur);
                return RC_CONTINUE;
            }
            if (sr.ok && !sr.text.isEmpty()) {
                text = sr.text;
                postStarInfo(sr.detail);
            }
        } else if (still && "bridge".equals(asrSource) && all.length >= 3200) {
            String bt = bridgeTranscribe(all, all.length);
            if (bt != null && !bt.isEmpty()) text = bt;
        }
        if (text.isEmpty() && !engErr.isEmpty()) {
            failWake("识别出错：" + engErr);
            postWakeState(still ? WK_IDLE : WK_OFF, still ? "待唤醒" : "");
            return still ? RC_CONTINUE : RC_EXIT;
        }
        if (!still) {
            postWakeState(WK_OFF, "");
            return RC_EXIT;
        }
        WakeWords.Strip sr = WakeWords.stripWake(text, wakeStripCsv);
        String cmd = sr.matched ? sr.rest : text;
        cmd = cmd == null ? "" : cmd.trim();
        boolean has = sr.hasCommand || hasText(cmd);
        if (has && vpMode >= 1) {
            VpRes vp = verifyVoiceprint(all, all.length, true);
            if (!vp.ok) {
                postWakeState(WK_IDLE, "待唤醒");
                postVpRejected(true, vp.score, vpThresh);
                return RC_CONTINUE;
            }
        }
        postWakeState(WK_IDLE, "待唤醒");
        if (has) {
            postWakeCommand(hitWord == null ? "唤醒" : hitWord, text, cmd, dur);
        } else {
            postWakeIdle(text.isEmpty() ? (lastRaw == null ? "" : lastRaw) : text, false);
        }
        return RC_CONTINUE;
    }

    private static boolean hasText(String s) {
        if (s == null) return false;
        for (int i = 0; i < s.length(); i++) if (Character.isLetterOrDigit(s.charAt(i))) return true;
        return false;
    }

    private static double rms(short[] pcm, int n) {
        double sum = 0;
        for (int i = 0; i < n; i++) {
            double v = pcm[i];
            sum += v * v;
        }
        return Math.sqrt(sum / Math.max(1, n));
    }

    @SuppressLint("MissingPermission")
    private AudioRecord openWakeMic() {
        final int minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        if (minBuf <= 0) return null;
        int bufBytes = Math.max(minBuf * 2, SAMPLE_RATE);
        AudioRecord r = null;
        try {
            r = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufBytes);
        } catch (Throwable t) {
            r = null;
        }
        if (r == null || r.getState() != AudioRecord.STATE_INITIALIZED) {
            if (r != null) { try { r.release(); } catch (Throwable ignored) {} }
            try {
                r = new AudioRecord(MediaRecorder.AudioSource.MIC, SAMPLE_RATE,
                        AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufBytes);
            } catch (Throwable t) {
                r = null;
            }
        }
        if (r == null || r.getState() != AudioRecord.STATE_INITIALIZED) {
            if (r != null) { try { r.release(); } catch (Throwable ignored) {} }
            return null;
        }
        return r;
    }

    // ------------------------------------------------------------ 回调 & 收尾
    private static String describe(Throwable t) {
        String m = t == null ? null : t.getMessage();
        return (t == null ? "Unknown" : t.getClass().getSimpleName()) + (m == null || m.isEmpty() ? "" : ": " + m);
    }

    private void postState(final int state, final String note) {
        main.post(new Runnable() {
            @Override public void run() { listener.onVcState(state, note == null ? "" : note); }
        });
    }

    private void postPartial(final String text) {
        main.post(new Runnable() {
            @Override public void run() { listener.onVcPartial(text); }
        });
    }

    private void postWakeState(final int state, final String note) {
        main.post(new Runnable() {
            @Override public void run() { listener.onWakeState(state, note == null ? "" : note); }
        });
    }

    private void postWakePartial(final String text) {
        main.post(new Runnable() {
            @Override public void run() { listener.onWakePartial(text == null ? "" : text); }
        });
    }

    private void postWakeCommand(final String wake, final String raw, final String cmd, final long ms) {
        main.post(new Runnable() {
            @Override public void run() { listener.onWakeCommand(wake, raw, cmd, ms); }
        });
    }

    private void postWakeIdle(final String raw, final boolean timeout) {
        main.post(new Runnable() {
            @Override public void run() { listener.onWakeIdle(raw == null ? "" : raw, timeout); }
        });
    }

    private void postWakeError(final String msg) {
        main.post(new Runnable() {
            @Override public void run() { listener.onWakeError(msg == null ? "" : msg); }
        });
    }

    private void postVpEnrollState(final int state, final String note) {
        main.post(new Runnable() {
            @Override public void run() { listener.onVpEnrollState(state, note == null ? "" : note); }
        });
    }

    private void postVpEnrollResult(final int pass, final boolean ok, final float score, final boolean saved, final String message) {
        main.post(new Runnable() {
            @Override public void run() { listener.onVpEnrollResult(pass, ok, score, saved, message == null ? "" : message); }
        });
    }

    private void postVpRejected(final boolean wake, final float score, final float threshold) {
        main.post(new Runnable() {
            @Override public void run() { listener.onVpRejected(wake, score, threshold); }
        });
    }

    private void postNote(final String message) {
        main.post(new Runnable() {
            @Override public void run() { listener.onAsrNote(message == null ? "" : message); }
        });
    }

    private void postStarInfo(final String detail) {
        if (detail == null || detail.isEmpty()) return;
        main.post(new Runnable() {
            @Override public void run() { listener.onStarInfo(detail); }
        });
    }

    private void postVcStarActions(final String text, final java.util.List<String> actions, final long dur) {
        main.post(new Runnable() {
            @Override public void run() { listener.onVcStarActions(text == null ? "" : text, actions, dur); }
        });
    }

    private void postWakeStarActions(final String wake, final String text, final java.util.List<String> actions, final long dur) {
        main.post(new Runnable() {
            @Override public void run() { listener.onWakeStarActions(wake == null ? "" : wake, text == null ? "" : text, actions, dur); }
        });
    }

    private void finishWithError(final String msg) {
        main.post(new Runnable() {
            @Override public void run() { listener.onVcError(msg); }
        });
        endTask(ST_IDLE, "空闲");
    }

    private void endTask(int state, String note) {
        boolean restart, reload;
        synchronized (this) {
            active = false;
            restart = pendingRestart;
            pendingRestart = false;
            reload = modelDirty;
            modelDirty = false;
        }
        if (!restart) pttWanted = false;
        postState(state, note);
        if (restart) start();
        else if (reload) warmUp();
        else maybeScheduleWake();
    }

    // ------------------------------------------------------------ 按住说话录音（原有逻辑）
    @SuppressLint("MissingPermission")
    private void recordLoop() {
        final int minBuf = AudioRecord.getMinBufferSize(SAMPLE_RATE, AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT);
        if (minBuf <= 0) {
            finishWithError("此设备的录音参数不受支持");
            return;
        }
        int bufBytes = Math.max(minBuf * 2, SAMPLE_RATE);   // 至少半秒
        AudioRecord r = null;
        try {
            // VOICE_RECOGNITION 一般会关掉 AGC/降噪，识别更稳；个别机器不认就退回 MIC
            r = new AudioRecord(MediaRecorder.AudioSource.VOICE_RECOGNITION, SAMPLE_RATE,
                    AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufBytes);
        } catch (Throwable t) {
            r = null;
        }
        if (r == null || r.getState() != AudioRecord.STATE_INITIALIZED) {
            if (r != null) { try { r.release(); } catch (Throwable ignored) {} }
            try {
                r = new AudioRecord(MediaRecorder.AudioSource.MIC, SAMPLE_RATE,
                        AudioFormat.CHANNEL_IN_MONO, AudioFormat.ENCODING_PCM_16BIT, bufBytes);
            } catch (Throwable t) {
                r = null;
            }
        }
        if (r == null || r.getState() != AudioRecord.STATE_INITIALIZED) {
            if (r != null) { try { r.release(); } catch (Throwable ignored) {} }
            finishWithError("无法打开麦克风（可能被其他应用占用，或缺少录音权限）");
            return;
        }
        if (!wantListen || cancelRequested) {
            try { r.release(); } catch (Throwable ignored) {}
            endTask(ST_IDLE, "空闲");
            return;
        }
        rec = r;
        recording = true;
        postState(ST_LISTENING, "正在聆听…松开结束");
        engine.startStream();

        final long t0 = System.currentTimeMillis();
        final short[] pcm = new short[CHUNK];
        final java.util.ArrayList<short[]> captured = new java.util.ArrayList<>();
        int speechMs = 0, tailChunks = 0;
        boolean speechSeen = false;
        double noiseRms = 0;
        int frames = 0;
        String lastPartial = "";
        String fatal = null;
        try {
            r.startRecording();
            while (true) {
                if (cancelRequested) break;
                int n = r.read(pcm, 0, CHUNK);
                if (n <= 0) {
                    if (n < 0) { fatal = "读取麦克风失败（" + n + "）"; break; }
                    continue;
                }
                captured.add(Arrays.copyOf(pcm, n));
                long elapsed = System.currentTimeMillis() - t0;
                double sum = 0;
                for (int i = 0; i < n; i++) { double v = pcm[i]; sum += v * v; }
                double rms = Math.sqrt(sum / Math.max(1, n));
                frames++;
                // 开头三块估个底噪，后面只要明显比底噪响就算在说话
                if (frames <= 3) noiseRms = noiseRms <= 0 ? rms : (noiseRms * 0.6 + rms * 0.4);
                double thresh = Math.max(420.0, noiseRms * 2.6);
                boolean voiced = rms > thresh;
                if (!speechSeen) {
                    if (voiced) {
                        speechMs += 100;
                        if (speechMs >= 150) speechSeen = true;
                        else if (frames > 3) noiseRms = noiseRms * 0.97 + rms * 0.03;
                    } else {
                        speechMs = Math.max(0, speechMs - 60);
                        if (frames > 3) noiseRms = noiseRms * 0.95 + rms * 0.05;
                    }
                } else if (voiced) {
                    speechMs += 100;
                }
                String partial = engine.accept(pcm, n);
                if (speechSeen && partial != null && !partial.isEmpty() && !partial.equals(lastPartial)) {
                    lastPartial = partial;
                    long now2 = System.currentTimeMillis();
                    if (now2 - lastPartialAt >= 80L) {
                        lastPartialAt = now2;
                        postPartial(partial);
                    }
                }
                // 静音不再自动停，等用户松手（stopRequested）或到兜底时长再收尾
                if (elapsed >= MAX_MS) break;
                if (stopRequested) {
                    if (!speechSeen) break;
                    if (tailChunks >= 1) break;       // 松手后最多再补一块（约100ms）尾音就收尾，别干等
                    tailChunks++;
                }
            }
        } catch (SecurityException se) {
            fatal = "没有麦克风权限";
        } catch (Throwable t) {
            fatal = "录音失败：" + t.getClass().getSimpleName();
        }
        recording = false;
        rec = null;
        try { if (r.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) r.stop(); } catch (Throwable ignored) {}
        try { r.release(); } catch (Throwable ignored) {}
        final long dur = System.currentTimeMillis() - t0;

        if (cancelRequested) {
            engine.cancel();
            endTask(ST_IDLE, "空闲");
            return;
        }
        if (fatal != null) {
            engine.cancel();
            finishWithError(fatal);
            return;
        }
        if (!speechSeen || speechMs < MIN_SPEECH_MS) {
            engine.cancel();
            finishWithError("没有说话或声音太小，请按住后靠近麦克风再说一次");
            return;
        }
        postState(ST_FINISHING, "识别中…");
        final short[] all = concatChunks(captured);
        String localText = engine.finish();
        if (localText == null) localText = "";
        localText = localText.trim();
        final String engErr = engine.getError();
        if (vpMode >= 2) {
            VpRes vp = verifyVoiceprint(all, all.length, false);
            if (!vp.ok) {
                postVpRejected(false, vp.score, vpThresh);
                endTask(ST_IDLE, "空闲");
                return;
            }
        }
        String text = localText;
        if ("star".equals(asrSource) && all.length >= 3200) {
            // PC Star 模型：优先直接用返回的动作 id，失败/空结果回退本地离线文本
            final StarResult sr = starTranscribe(all, all.length);
            if (sr.ok && !sr.actions.isEmpty()) {
                postStarInfo(sr.detail);
                postVcStarActions(sr.text, sr.actions, dur);
                endTask(ST_IDLE, "空闲");
                return;
            }
            if (sr.ok && !sr.text.isEmpty()) {
                text = sr.text;
                postStarInfo(sr.detail);
            } else if (text.isEmpty() && !engErr.isEmpty()) {
                finishWithError("识别出错：" + engErr);
                return;
            }
        } else if ("bridge".equals(asrSource) && all.length >= 3200) {
            String bt = bridgeTranscribe(all, all.length);
            if (bt != null && !bt.isEmpty()) text = bt;
            else if (text.isEmpty() && !engErr.isEmpty()) {
                finishWithError("识别出错：" + engErr);
                return;
            }
        } else if (text.isEmpty() && !engErr.isEmpty()) {
            finishWithError("识别出错：" + engErr);
            return;
        }
        final String ft = text.trim();
        main.post(new Runnable() {
            @Override public void run() { listener.onVcFinal(ft, dur); }
        });
        endTask(ST_IDLE, "空闲");
    }

    // ------------------------------------------------------------ 语音助手扩展包 / 声纹 辅助
    private static short[] concatChunks(java.util.ArrayList<short[]> list) {
        if (list == null || list.isEmpty()) return new short[0];
        int total = 0;
        for (short[] c : list) if (c != null) total += c.length;
        short[] out = new short[total];
        int p = 0;
        for (short[] c : list) {
            if (c == null || c.length == 0) continue;
            System.arraycopy(c, 0, out, p, c.length);
            p += c.length;
        }
        return out;
    }

    private String labelForAction(String action) {
        if (action == null || VoiceCommandsData.COMMANDS == null) return null;
        for (String[] c : VoiceCommandsData.COMMANDS) {
            if (c != null && c.length >= 2 && action.equals(c[0])) return c[1];
        }
        return null;
    }

    /** 把录好的 PCM 丢给电脑桥接识别；失败/未安装返回 null（调用方回退手机离线结果）。 */
    private String bridgeTranscribe(short[] pcm, int len) {
        if (len < 3200) return null;
        byte[] bytes = BridgeAssistantClient.pcmBytes(pcm, len);
        JSONObject r = bridge.transcribe(bytes, bridgePrompt, true, false, BridgeAssistantClient.buildActions());
        if (r.optBoolean("ok", false)) {
            String act = r.optString("llmAction", "");
            if (act != null && !act.isEmpty()) {
                String lbl = labelForAction(act);
                if (lbl != null && !lbl.isEmpty()) return lbl;
            }
            String txt = r.optString("text", "").trim();
            if (txt.isEmpty()) txt = r.optString("rawText", "").trim();
            return txt.isEmpty() ? null : txt;
        }
        String msg = r.optString("message", r.optString("error", "失败"));
        postNote("电脑识别失败，已用手机离线识别：" + msg);
        return null;
    }

    // ------------------------------------------------------------ PC Star-80 模型
    private static final class StarResult {
        boolean ok = false;
        String text = "";
        final java.util.ArrayList<String> actions = new java.util.ArrayList<>();
        String detail = "";
    }

    /** 调 /api/assistant/star/transcribe（wantText=true）；失败时 postNote 并返回 ok=false 供回退。 */
    private StarResult starTranscribe(short[] pcm, int len) {
        StarResult res = new StarResult();
        if (len < 3200) return res;
        byte[] bytes = BridgeAssistantClient.pcmBytes(pcm, len);
        JSONObject r = bridge.starTranscribe(bytes, true);
        if (!r.optBoolean("ok", false)) {
            String msg = r.optString("message", r.optString("error", "失败"));
            postNote("PC Star 识别失败，已用手机离线识别：" + msg);
            return res;
        }
        res.ok = true;
        res.text = r.optString("text", "").trim();
        JSONArray arr = r.optJSONArray("actions");
        if (arr != null) {
            for (int i = 0; i < arr.length(); i++) {
                String a = arr.optString(i, "");
                if (a != null && !a.trim().isEmpty()) res.actions.add(a.trim());
            }
        }
        JSONObject probs = r.optJSONObject("action_probs");
        if (probs == null) probs = r.optJSONObject("actionProbs");
        long elapsed = r.optLong("elapsedMs", r.optLong("ms", 0L));
        StringBuilder d = new StringBuilder("Star ").append(elapsed).append("ms");
        if (!res.actions.isEmpty()) {
            d.append(": ");
            for (int i = 0; i < res.actions.size(); i++) {
                if (i > 0) d.append("、");
                String a = res.actions.get(i);
                String lbl = labelForAction(a);
                d.append(lbl == null || lbl.isEmpty() ? a : lbl);
                if (probs != null && probs.has(a)) d.append("（").append(fmtScore((float) probs.optDouble(a, 0.0))).append("）");
            }
        }
        if (!res.text.isEmpty()) d.append(res.actions.isEmpty() ? "：" : " · ").append(res.text);
        res.detail = d.toString();
        if (res.actions.isEmpty() && res.text.isEmpty()) {
            postNote("PC Star 未识别到内容，已用手机离线识别");
        }
        return res;
    }

    private static final class VpRes {
        boolean ok = true;
        float score = 0f;
    }

    private VpRes verifyVoiceprint(short[] pcm, int len, boolean wake) {
        VpRes res = new VpRes();
        boolean need = wake ? vpMode >= 1 : vpMode >= 2;
        if (!need) return res;
        if (len < 4000) { postNote("录音太短，跳过声纹校验"); return res; }
        if (vpLocation == 0) {
            if (!VoiceprintStore.exists(app)) { postNote("未录入声纹，跳过校验"); return res; }
            float[] saved = VoiceprintStore.load(app);
            if (saved == null) return res;
            float[] emb = vpEngine.extract(app, pcm, len);
            if (emb == null) { postNote("声纹提取失败，跳过校验：" + vpEngine.getError()); return res; }
            float sc = VoiceprintEngine.cosine(emb, saved);
            res.score = sc;
            res.ok = sc >= vpThresh;
            return res;
        }
        JSONObject r = bridge.vpVerify(BridgeAssistantClient.pcmBytes(pcm, len));
        if (r.optBoolean("checked", false)) {
            res.score = (float) r.optDouble("score", 0);
            res.ok = r.optBoolean("ok", false);
            return res;
        }
        String err = r.optString("error", "");
        if ("not_enrolled".equals(err)) { postNote("电脑端未录入声纹，跳过校验"); return res; }
        postNote("电脑声纹校验不可用，已放行：" + r.optString("message", err));
        return res;
    }

    private void vpEnrollLoop(int pass) {
        AudioRecord r = openWakeMic();
        if (r == null) {
            postVpEnrollResult(pass, false, 0f, false, "无法打开麦克风（可能被其他应用占用，或缺少录音权限）");
            return;
        }
        vpRec = r;
        vpRecActive = true;
        final short[] buf = new short[CHUNK];
        final java.util.ArrayList<short[]> chunks = new java.util.ArrayList<>();
        int voicedMs = 0;
        try {
            r.startRecording();
            long t0 = System.currentTimeMillis();
            while (!vpStopReq && !vpAbortReq && System.currentTimeMillis() - t0 < 10000L) {
                int n = r.read(buf, 0, CHUNK);
                if (n <= 0) { if (n < 0) break; continue; }
                chunks.add(Arrays.copyOf(buf, n));
                double rms = rms(buf, n);
                if (rms > 380.0) voicedMs += 100;
            }
        } catch (Throwable ignored) {
        } finally {
            vpRec = null;
            vpRecActive = false;
            try { if (r.getRecordingState() == AudioRecord.RECORDSTATE_RECORDING) r.stop(); } catch (Throwable ignored) {}
            try { r.release(); } catch (Throwable ignored) {}
        }
        if (vpAbortReq) {
            vpStopReq = false; vpAbortReq = false;
            postVpEnrollResult(pass, false, 0f, false, "已取消录入");
            return;
        }
        vpStopReq = false;
        if (voicedMs < 600) {
            postVpEnrollResult(pass, false, 0f, false, "说话太短，请按住按钮把整句读完");
            return;
        }
        short[] all = concatChunks(chunks);
        byte[] bytes = BridgeAssistantClient.pcmBytes(all, all.length);
        if (vpLocation == 0) {
            postVpEnrollState(2, "正在提取声纹…");
            float[] emb = vpEngine.extract(app, all, all.length);
            if (emb == null || emb.length == 0) {
                postVpEnrollResult(pass, false, 0f, false, "声纹提取失败：" + vpEngine.getError());
                return;
            }
            if (pass <= 1) {
                vpPass1Emb = emb;
                vpEnrollPass = 2;
                postVpEnrollResult(1, true, 0f, false, "第 1 遍完成，请再读一遍");
                return;
            }
            if (vpPass1Emb == null || vpPass1Emb.length != emb.length) {
                vpEnrollPass = 1; vpPass1Emb = null;
                postVpEnrollResult(2, false, 0f, false, "第 1 遍数据丢失，请重新录入");
                return;
            }
            float score = VoiceprintEngine.cosine(vpPass1Emb, emb);
            if (score < 0.60f) {
                vpEnrollPass = 1; vpPass1Emb = null;
                postVpEnrollResult(2, false, score, false, "两次声音差异较大（" + fmtScore(score) + "），请重新录入");
                return;
            }
            try {
                VoiceprintStore.save(app, VoiceprintEngine.averageNormalized(vpPass1Emb, emb), emb.length, "campplus");
            } catch (Throwable t) {
                postVpEnrollResult(2, false, score, false, "保存声纹失败：" + t.getClass().getSimpleName());
                return;
            }
            vpEnrollPass = 0; vpPass1Emb = null;
            postVpEnrollResult(2, true, score, true, "本地声纹已保存");
            return;
        }
        postVpEnrollState(2, "正在上传电脑提取声纹…");
        JSONObject res = bridge.vpEnroll(pass, vpSession, bytes);
        boolean ok = res.optBoolean("ok", false);
        float score = (float) res.optDouble("score", 0);
        String msg = res.optString("message", res.optString("error", "电脑声纹失败"));
        if (ok && pass <= 1) {
            vpSession = res.optString("session", "");
            vpEnrollPass = 2;
            postVpEnrollResult(1, true, 0f, false, "第 1 遍完成，请再读一遍");
            return;
        }
        if (ok) {
            vpEnrollPass = 0; vpSession = null;
            postVpEnrollResult(2, true, score, true, "电脑远端声纹已保存");
            return;
        }
        vpEnrollPass = 1; vpSession = null;
        postVpEnrollResult(pass, false, score, false, msg.isEmpty() ? "电脑声纹录入失败" : msg);
    }

    private static String fmtScore(float s) { return String.format(java.util.Locale.US, "%.2f", s); }


}
