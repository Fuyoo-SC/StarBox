package com.fuyoo.starbox;

import android.content.Context;
import android.content.res.AssetManager;

import com.k2fsa.sherpa.onnx.FeatureConfig;
import com.k2fsa.sherpa.onnx.KeywordSpotter;
import com.k2fsa.sherpa.onnx.KeywordSpotterConfig;
import com.k2fsa.sherpa.onnx.KeywordSpotterResult;
import com.k2fsa.sherpa.onnx.OnlineModelConfig;
import com.k2fsa.sherpa.onnx.OnlineStream;
import com.k2fsa.sherpa.onnx.OnlineTransducerModelConfig;

/**
 * 语音唤醒引擎：sherpa-onnx 的 KeywordSpotter + kws-zipformer-wenetspeech-3.3M（int8，约 5MB）。
 * 关键词行可以在建流时直接传进来，所以预设词和自定义词都不用往 APK 里塞额外文件。
 * 跟 AsrEngine 一样，全在语音那条后台线程里调。
 */
final class WakeEngine {
    private static final String DIR = "asr/kws/";
    private static final String ENCODER = DIR + "encoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx";
    private static final String DECODER = DIR + "decoder-epoch-12-avg-2-chunk-16-left-64.int8.onnx";
    private static final String JOINER = DIR + "joiner-epoch-12-avg-2-chunk-16-left-64.int8.onnx";
    private static final String TOKENS = DIR + "tokens.txt";
    private static final String KEYWORDS_FILE = DIR + "keywords.txt";

    private KeywordSpotter spotter;
    private OnlineStream stream;
    private String inlineKeywords = "";
    private volatile String loadedSig = "";
    private volatile String error = "";

    boolean isReady() { return spotter != null; }

    String getLoadedSig() { return loadedSig == null ? "" : loadedSig; }

    String getError() { return error == null ? "" : error; }

    static String sigOf(String inline, float score, float threshold) {
        return (inline == null ? "" : inline) + "|" + score + "|" + threshold;
    }

    private static String describe(Throwable t) {
        String m = t == null ? null : t.getMessage();
        return (t == null ? "Unknown" : t.getClass().getSimpleName()) + (m == null || m.isEmpty() ? "" : ": " + m);
    }

    synchronized boolean init(Context ctx, String inline, float score, float threshold) {
        String in = inline == null ? "" : inline;
        String sig = sigOf(in, score, threshold);
        if (isReady() && sig.equals(loadedSig)) return true;
        release();
        error = "";
        try {
            AssetManager am = ctx.getAssets();
            OnlineModelConfig mc = new OnlineModelConfig();
            mc.setTransducer(new OnlineTransducerModelConfig(ENCODER, DECODER, JOINER));
            mc.setTokens(TOKENS);
            mc.setNumThreads(1);                 // 3.3M 的小模型，单线程就够，别跟游戏抢 CPU
            mc.setDebug(false);
            mc.setProvider("cpu");
            mc.setModelType("zipformer2");   // 这版唤醒模型元数据是 zipformer2，写成 zipformer 会找不到 attention_dims 然后崩
            KeywordSpotterConfig cfg = new KeywordSpotterConfig();
            cfg.setFeatConfig(new FeatureConfig(16000, 80, 0f));
            cfg.setModelConfig(mc);
            cfg.setMaxActivePaths(4);
            cfg.setKeywordsFile(KEYWORDS_FILE);  // 兜底文件；实际用 createStream 传进来的关键词行
            cfg.setKeywordsScore(score);
            cfg.setKeywordsThreshold(threshold);
            cfg.setNumTrailingBlanks(1);
            spotter = new KeywordSpotter(am, cfg);
            inlineKeywords = in;
            loadedSig = sig;
            return true;
        } catch (Throwable t) {
            error = describe(t);
            spotter = null;
            stream = null;
            loadedSig = "";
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
            stream = spotter.createStream(inlineKeywords);
        } catch (Throwable t) {
            error = describe(t);
            stream = null;
        }
    }

    /** 喂一块 PCM16（16k 单声道）；命中就返回关键词文字，否则 null。 */
    synchronized String accept(short[] pcm, int count) {
        if (!isReady() || stream == null || count <= 0) return null;
        try {
            float[] f = new float[count];
            for (int i = 0; i < count; i++) f[i] = pcm[i] / 32768.0f;
            stream.acceptWaveform(f, 16000);
            while (spotter.isReady(stream)) spotter.decode(stream);
            KeywordSpotterResult r = spotter.getResult(stream);
            String kw = r == null ? null : r.getKeyword();
            if (kw != null && !kw.isEmpty()) {
                try { spotter.reset(stream); } catch (Throwable ignored) {}
                return kw;
            }
            return null;
        } catch (Throwable t) {
            error = describe(t);
            return null;
        }
    }

    synchronized void cancelStream() {
        if (stream != null) {
            try { stream.release(); } catch (Throwable ignored) {}
            stream = null;
        }
    }

    synchronized void release() {
        cancelStream();
        if (spotter != null) {
            try { spotter.release(); } catch (Throwable ignored) {}
            spotter = null;
        }
        loadedSig = "";
    }
}
