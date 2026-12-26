package com.k2fsa.sherpa.onnx;

import android.content.res.AssetManager;

/** 补齐 sherpa-onnx jar 里没带的说话人向量提取器；原生函数已在 libsherpa-onnx-jni.so 里。 */
public class SpeakerEmbeddingExtractor {
    private long ptr;

    static {
        try { System.loadLibrary("sherpa-onnx-jni"); } catch (Throwable ignored) {}
    }

    public SpeakerEmbeddingExtractor(AssetManager assetManager, SpeakerEmbeddingExtractorConfig config) {
        if (config == null) throw new IllegalArgumentException("config == null");
        ptr = assetManager != null ? newFromAsset(assetManager, config) : newFromFile(config);
        if (ptr == 0L) throw new RuntimeException("Failed to create native SpeakerEmbeddingExtractor");
    }

    public void release() {
        if (ptr != 0L) {
            try { delete(ptr); } catch (Throwable ignored) {}
            ptr = 0L;
        }
    }

    @Override protected void finalize() throws Throwable {
        try { release(); } finally { super.finalize(); }
    }

    public OnlineStream createStream() {
        long p = createStream(ptr);
        return new OnlineStream(p);
    }

    public boolean isReady(OnlineStream stream) {
        return stream != null && isReady(ptr, stream.getPtr());
    }

    public float[] compute(OnlineStream stream) {
        if (stream == null) return new float[0];
        return compute(ptr, stream.getPtr());
    }

    public int dim() { return dim(ptr); }

    private native long newFromAsset(AssetManager assetManager, SpeakerEmbeddingExtractorConfig config);
    private native long newFromFile(SpeakerEmbeddingExtractorConfig config);
    private native void delete(long ptr);
    private native long createStream(long ptr);
    private native boolean isReady(long ptr, long streamPtr);
    private native float[] compute(long ptr, long streamPtr);
    private native int dim(long ptr);
}
