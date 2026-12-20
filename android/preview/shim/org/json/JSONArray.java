package org.json;

/** Desktop preview shim (not part of the APK build) — only the signatures Snapshot.java compiles against. */
public class JSONArray {
    public int length() { return 0; }
    public JSONObject optJSONObject(int i) { return null; }
    public double optDouble(int i, double d) { return d; }
    public int optInt(int i, int d) { return d; }
}
