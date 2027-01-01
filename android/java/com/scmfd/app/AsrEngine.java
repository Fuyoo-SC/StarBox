package com.fuyoo.starbox;

import android.content.Context;
import android.content.res.AssetManager;

import com.k2fsa.sherpa.onnx.FeatureConfig;
import com.k2fsa.sherpa.onnx.OnlineModelConfig;
import com.k2fsa.sherpa.onnx.OnlineRecognizer;
import com.k2fsa.sherpa.onnx.OnlineRecognizerConfig;
import com.k2fsa.sherpa.onnx.OnlineRecognizerResult;
import com.k2fsa.sherpa.onnx.OnlineStream;
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig;
import com.k2fsa.sherpa.onnx.OnlineZipformer2CtcModelConfig;

/**
 * 离线中文识别，内置两个模型，按 key 二选一：
 *   zh14m    —— 流式 zipformer 14M（三元 transducer，实测更快，默认）
 *   smallctc —— 流式 zipformer2 CTC small（2025-04，略慢一点、识别略准）
 * 模型直接放 assets/asr/ 下按 asset 路径读，不解压也不联网。
 * 调用都在语音指令那条后台线程里，加 synchronized 只是图个心安。
 */
final class AsrEngine {
    static final String MODEL_14M = "zh14m";
    static final String MODEL_CTC = "smallctc";

    // 换模型或改文件名时和 android/assets/asr 下的目录一起改
    private static final String DIR_14M = "asr/zipformer14m/";
    private static final String ENCODER = DIR_14M + "encoder-epoch-99-avg-1.int8.onnx";
    private static final String DECODER = DIR_14M + "decoder-epoch-99-avg-1.int8.onnx";
    private static final String JOINER = DIR_14M + "joiner-epoch-99-avg-1.int8.onnx";
    private static final String TOKENS_14M = DIR_14M + "tokens.txt";
    private static final String MODEL_CTC_FILE = "asr/smallctc/model.int8.onnx";
    private static final String TOKENS_CTC = "asr/smallctc/tokens.txt";

    private OnlineRecognizer recognizer;
    private OnlineStream stream;
    private volatile boolean ready = false;
    private volatile String loadedModel = "";
    private volatile String error = "";

    boolean isReady() { return ready && recognizer != null; }

    String getLoadedModel() { return loadedModel; }

    String getError() { return error == null ? "" : error; }

    static String normalizeKey(String key) {
        return MODEL_CTC.equals(key) ? MODEL_CTC : MODEL_14M;
    }

    private static String describe(Throwable t) {
        String m = t == null ? null : t.getMessage();
        return (t == null ? "Unknown" : t.getClass().getSimpleName()) + (m == null || m.isEmpty() ? "" : ": " + m);
    }

    synchronized boolean init(Context ctx, String modelKey) {
        final String key = normalizeKey(modelKey);
        if (isReady() && key.equals(loadedModel)) return true;
        if (recognizer != null || stream != null) release();
        error = "";
        try {
            AssetManager am = ctx.getAssets();
            FeatureConfig feat = new FeatureConfig(16000, 80, 0f);
            OnlineModelConfig mc = new OnlineModelConfig();
            if (MODEL_CTC.equals(key)) {
                mc.setZipformer2Ctc(new OnlineZipformer2CtcModelConfig(MODEL_CTC_FILE));
                mc.setTokens(TOKENS_CTC);
            } else {
                mc.setTransducer(new OnlineTransducerModelConfig(ENCODER, DECODER, JOINER));
                mc.setTokens(TOKENS_14M);
                mc.setModelType("zipformer");
            }
            // 两线程：比单线程跟手一点，也不至于跟游戏抢太多 CPU
            mc.setNumThreads(Runtime.getRuntime().availableProcessors() >= 2 ? 2 : 1);
            mc.setDebug(false);
            mc.setProvider("cpu");
            OnlineRecognizerConfig cfg = new OnlineRecognizerConfig();
            cfg.setFeatConfig(feat);
            cfg.setModelConfig(mc);
            cfg.setEnableEndpoint(true);
            cfg.setDecodingMethod("greedy_search");
            cfg.setMaxActivePaths(4);
            cfg.setHotwordsScore(0f);
            cfg.setBlankPenalty(0f);
            cfg.setRuleFsts("");
            cfg.setRuleFars("");
            recognizer = new OnlineRecognizer(am, cfg);
            ready = recognizer != null;
            if (ready) {
                loadedModel = key;
                error = "";
            } else {
                error = "识别引擎初始化失败";
            }
            return ready;
        } catch (Throwable t) {
            error = describe(t);
            ready = false;
            recognizer = null;
            loadedModel = "";
            return false;
        }
    }

    synchronized void startStream() {
        if (!isReady()) return;
        try {
            if (stream != null) {
                try { stream.release(); } catch (Throwable ignored) {}
                stream = null;
            }
            stream = recognizer.createStream("");
        } catch (Throwable t) {
            error = describe(t);
            stream = null;
        }
    }

    /** 喂一块 PCM16（16k 单声道），返回当前识别到一半的文字。 */
    synchronized String accept(short[] pcm, int count) {
        if (!isReady() || stream == null || count <= 0) return "";
        try {
            float[] f = new float[count];
            for (int i = 0; i < count; i++) f[i] = pcm[i] / 32768.0f;
            stream.acceptWaveform(f, 16000);
            while (recognizer.isReady(stream)) recognizer.decode(stream);
            OnlineRecognizerResult r = recognizer.getResult(stream);
            return r == null || r.getText() == null ? "" : r.getText();
        } catch (Throwable t) {
            error = describe(t);
            return "";
        }
    }

    /** 一句话说完，收尾并把最终文字给你。 */
    synchronized String finish() {
        if (!isReady() || stream == null) return "";
        String text = "";
        try {
            stream.inputFinished();
            while (recognizer.isReady(stream)) recognizer.decode(stream);
            OnlineRecognizerResult r = recognizer.getResult(stream);
            if (r != null && r.getText() != null) text = r.getText();
        } catch (Throwable t) {
            error = describe(t);
        }
        try { stream.release(); } catch (Throwable ignored) {}
        stream = null;
        return text;
    }

    synchronized void cancel() {
        if (stream != null) {
            try { stream.release(); } catch (Throwable ignored) {}
            stream = null;
        }
    }

    synchronized void release() {
        cancel();
        if (recognizer != null) {
            try { recognizer.release(); } catch (Throwable ignored) {}
            recognizer = null;
        }
        ready = false;
        loadedModel = "";
    }
}
