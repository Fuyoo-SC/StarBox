package com.scmfd.app;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Looks for a newer StarBox build. Asks the local bridge first (it proxies GitHub and works even
 * when the phone has no internet access, e.g. on the PC hotspot), then falls back to the GitHub
 * releases API directly. Silent on failure — an update check must never disturb the cockpit.
 */
public final class UpdateChecker {
    public static final String RELEASES_PAGE = "https://github.com/Fuyoo-SC/StarBox/releases/latest";
    private static final String GH_API = "https://api.github.com/repos/Fuyoo-SC/StarBox/releases/latest";

    public static final class Info {
        public final String version;   // without the leading "v", e.g. "16.5.1"
        public final String tag;       // e.g. "v16.5.1"
        public final String pageUrl;   // release page (browser fallback on iOS / web)
        public final String apkUrl;    // direct StarBox.apk asset download, may be empty
        public final String notes;     // release body, may be empty

        Info(String version, String tag, String pageUrl, String apkUrl, String notes) {
            this.version = version;
            this.tag = tag;
            this.pageUrl = pageUrl == null || pageUrl.isEmpty() ? RELEASES_PAGE : pageUrl;
            this.apkUrl = apkUrl == null ? "" : apkUrl;
            this.notes = notes == null ? "" : notes;
        }
    }

    public interface Callback { void done(Info info); }

    private UpdateChecker() {}

    /** Runs on a background thread; {@code cb} receives null when no update source answered. */
    public static void check(final String bridgeHost, final Callback cb) {
        new Thread(() -> {
            Info info = null;
            if (bridgeHost != null && !bridgeHost.trim().isEmpty()) {
                info = fetchBridge(bridgeHost.trim());
            }
            if (info == null) info = fetchGitHub();
            cb.done(info);
        }, "sc-mfd-update").start();
    }

    /** True when {@code latest} is strictly newer than {@code current} (numeric dotted compare). */
    public static boolean isNewer(String latest, String current) {
        int[] a = parse(latest), b = parse(current);
        int n = Math.max(a.length, b.length);
        for (int i = 0; i < n; i++) {
            int x = i < a.length ? a[i] : 0, y = i < b.length ? b[i] : 0;
            if (x != y) return x > y;
        }
        return false;
    }

    public static boolean sameVersion(String a, String b) {
        int[] x = parse(a), y = parse(b);
        int n = Math.max(x.length, y.length);
        for (int i = 0; i < n; i++) {
            if ((i < x.length ? x[i] : 0) != (i < y.length ? y[i] : 0)) return false;
        }
        return true;
    }

    private static int[] parse(String v) {
        String s = v == null ? "" : v.trim();
        if (s.startsWith("v") || s.startsWith("V")) s = s.substring(1);
        // keep the leading dotted numeric part only ("16.5.0-beta" -> "16.5.0")
        StringBuilder sb = new StringBuilder();
        for (int i = 0; i < s.length(); i++) {
            char c = s.charAt(i);
            if ((c >= '0' && c <= '9') || c == '.') sb.append(c); else break;
        }
        if (sb.length() == 0) return new int[]{0};
        String[] parts = sb.toString().split("\\.");
        int[] out = new int[parts.length];
        for (int i = 0; i < parts.length; i++) {
            try { out[i] = Integer.parseInt(parts[i]); } catch (Exception e) { out[i] = 0; }
        }
        return out;
    }

    private static Info fetchBridge(String host) {
        try {
            String base = host.startsWith("http://") || host.startsWith("https://") ? host : "http://" + host;
            while (base.endsWith("/")) base = base.substring(0, base.length() - 1);
            JSONObject j = new JSONObject(get(base + "/api/update", 3200, false));
            if (!j.optBoolean("ok", false)) return null;
            String latest = j.optString("latest", "").trim();
            if (latest.isEmpty()) return null;
            return new Info(latest, j.optString("tag", "v" + latest), j.optString("htmlUrl", RELEASES_PAGE),
                    j.optString("apkUrl", ""), j.optString("notes", ""));
        } catch (Exception e) {
            return null;
        }
    }

    private static Info fetchGitHub() {
        try {
            JSONObject j = new JSONObject(get(GH_API, 5000, true));
            String tag = j.optString("tag_name", "").trim();
            String ver = tag.startsWith("v") || tag.startsWith("V") ? tag.substring(1) : tag;
            if (ver.isEmpty()) return null;
            String apk = "";
            JSONArray assets = j.optJSONArray("assets");
            if (assets != null) {
                for (int i = 0; i < assets.length(); i++) {
                    JSONObject a = assets.optJSONObject(i);
                    if (a != null && "StarBox.apk".equalsIgnoreCase(a.optString("name", ""))) {
                        apk = a.optString("browser_download_url", "");
                        break;
                    }
                }
            }
            return new Info(ver, tag, j.optString("html_url", RELEASES_PAGE), apk, j.optString("body", ""));
        } catch (Exception e) {
            return null;
        }
    }

    private static String get(String url, int timeoutMs, boolean github) throws Exception {
        HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
        try {
            c.setConnectTimeout(timeoutMs);
            c.setReadTimeout(timeoutMs);
            c.setUseCaches(false);
            c.setRequestMethod("GET");
            c.setRequestProperty("Accept", "application/json");
            if (github) {
                c.setRequestProperty("User-Agent", "StarBox/" + BuildInfo.VERSION);
                c.setRequestProperty("Accept", "application/vnd.github+json");
            }
            int code = c.getResponseCode();
            if (code < 200 || code >= 300) return "";
            InputStream in = c.getInputStream();
            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            byte[] buf = new byte[4096];
            int n;
            while ((n = in.read(buf)) > 0) {
                bos.write(buf, 0, n);
                if (bos.size() > 512 * 1024) break;
            }
            in.close();
            return bos.toString("UTF-8");
        } finally {
            try { c.disconnect(); } catch (Exception ignored) {}
        }
    }
}
