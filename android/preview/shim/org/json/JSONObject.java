package org.json;

import java.util.Collections;
import java.util.Iterator;

/** Desktop preview shim (not part of the APK build) — only the signatures Snapshot.java compiles against. */
public class JSONObject {
    public JSONObject optJSONObject(String k) { return null; }
    public JSONArray optJSONArray(String k) { return null; }
    public String optString(String k) { return ""; }
    public String optString(String k, String d) { return d; }
    public double optDouble(String k, double d) { return d; }
    public boolean optBoolean(String k, boolean d) { return d; }
    public int optInt(String k, int d) { return d; }
    public boolean has(String k) { return false; }
    public boolean isNull(String k) { return true; }
    public Object opt(String k) { return null; }
    public Iterator<String> keys() { return Collections.<String>emptyList().iterator(); }
}
