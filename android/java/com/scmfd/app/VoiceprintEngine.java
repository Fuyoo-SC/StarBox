package com.fuyoo.starbox;

import android.content.Context;

import com.k2fsa.sherpa.onnx.OnlineStream;
import com.k2fsa.sherpa.onnx.SpeakerEmbeddingExtractor;
import com.k2fsa.sherpa.onnx.SpeakerEmbeddingExtractorConfig;

/** 手机本地声纹：CAM++ 模型在 assets/asr/speaker/ 下，产出 192 维归一化向量。 */
final class VoiceprintEngine {
    static final String MODEL_ASSET = "asr/speaker/3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx";
    private static final int MIN_SAMPLES = 4000;   // 不到 0.25 秒的别硬算

    private SpeakerEmbeddingExtractor extractor;
    private volatile int dim = 0;
    private volatile String error = "";

    int getDim() { return dim; }
    String getError() { return error == null ? "" : error; }

    synchronized boolean init(Context ctx) {
        if (extractor != null) return true;
        error = "";
        try {
            SpeakerEmbeddingExtractorConfig cfg = new SpeakerEmbeddingExtractorConfig(MODEL_ASSET, 2, false, "cpu");
            extractor = new SpeakerEmbeddingExtractor(ctx.getAssets(), cfg);
            dim = extractor.dim();
            return true;
        } catch (Throwable t) {
            error = t.getClass().getSimpleName() + (t.getMessage() == null ? "" : ": " + t.getMessage());
            extractor = null;
            dim = 0;
            return false;
        }
    }

    /** 16k 单声道 PCM16 → L2 归一化向量；失败或太短返回 null。 */
    synchronized float[] extract(Context ctx, short[] pcm, int len) {
        if (pcm == null || len < MIN_SAMPLES) return null;
        if (!init(ctx)) return null;
        OnlineStream s = null;
        try {
            s = extractor.createStream();
            float[] f = new float[len];
            for (int i = 0; i < len; i++) f[i] = pcm[i] / 32768.0f;
            s.acceptWaveform(f, 16000);
            s.inputFinished();
            float[] e = extractor.compute(s);
            if (e == null || e.length == 0) return null;
            return normalize(e);
        } catch (Throwable t) {
            error = t.getClass().getSimpleName() + (t.getMessage() == null ? "" : ": " + t.getMessage());
            return null;
        } finally {
            if (s != null) { try { s.release(); } catch (Throwable ignored) {} }
        }
    }

    static float[] normalize(float[] v) {
        double s = 0;
        for (float x : v) s += (double) x * x;
        float n = (float) Math.sqrt(s);
        if (n <= 1e-9f) return v;
        float[] out = new float[v.length];
        for (int i = 0; i < v.length; i++) out[i] = v[i] / n;
        return out;
    }

    static float cosine(float[] a, float[] b) {
        if (a == null || b == null || a.length != b.length || a.length == 0) return -1f;
        double s = 0;
        for (int i = 0; i < a.length; i++) s += (double) a[i] * b[i];
        return (float) s;
    }

    static float[] averageNormalized(float[] a, float[] b) {
        float[] c = new float[a.length];
        for (int i = 0; i < a.length; i++) c[i] = a[i] + b[i];
        return normalize(c);
    }

    synchronized void release() {
        if (extractor != null) {
            try { extractor.release(); } catch (Throwable ignored) {}
            extractor = null;
        }
        dim = 0;
    }
}
