package com.k2fsa.sherpa.onnx;

/** 补齐 sherpa-onnx jar 里没带的说话人向量配置类（JNI 直接按字段名读取）。 */
public class SpeakerEmbeddingExtractorConfig {
    private String model = "";
    private int numThreads = 1;
    private boolean debug = false;
    private String provider = "cpu";

    public SpeakerEmbeddingExtractorConfig() {}

    public SpeakerEmbeddingExtractorConfig(String model, int numThreads, boolean debug, String provider) {
        this.model = model == null ? "" : model;
        this.numThreads = numThreads;
        this.debug = debug;
        this.provider = provider == null ? "cpu" : provider;
    }

    public String getModel() { return model; }
    public void setModel(String v) { model = v == null ? "" : v; }
    public int getNumThreads() { return numThreads; }
    public void setNumThreads(int v) { numThreads = v; }
    public boolean getDebug() { return debug; }
    public void setDebug(boolean v) { debug = v; }
    public String getProvider() { return provider; }
    public void setProvider(String v) { provider = v == null ? "cpu" : v; }
}
