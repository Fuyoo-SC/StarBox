package com.fuyoo.starbox;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/**
 * Looks for a newer StarBox build. Asks the local bridge first (it proxies GitHub and works even
 * when the phone has no internet access, e.g. on the PC hotspot), then falls back to the GitHub
 * releases API directly. Silent on failure — an update check must never disturb the cockpit.
 *
 * <p>17.0.0 final: this checker only ever reports the human-readable release page. It carries no
 * APK asset / direct download URL and never touches package installation — the user opens the
 * release page in the browser and installs from there.
 */
public final class UpdateChecker {
    public static final String RELEASES_PAGE = "https://github.com/Fuyoo-SC/StarBox/releases/latest";
    private static final String GH_API = "https://api.github.com/repos/Fuyoo-SC/StarBox/releases/latest";

    public static final class Info {
        public final String version;   // without the leading "v", e.g. "16.5.1"
        public final String tag;       // e.g. "v16.5.1"
        public final String pageUrl;   // release page opened in the browser
        public final String notes;     // release body, may be empty

        Info(String version, String tag, String pageUrl, String notes) {
            this.version = version;
            this.tag = tag;
            this.pageUrl = pageUrl == null || pageUrl.isEmpty() ? RELEASES_PAGE : pageUrl;
            this.notes = notes == null ? "" : notes;
        }
    }

    public interface Callback { void done(Info info); }

    private UpdateChecker() {}

    /** Runs on a background thread; {@code cb} receives null when no update source answered. */
    public static void check(final String bridgeHost, final Callback cb) {
        Info out = fetchBridge(bridgeHost);
        if (out == null) out = fetchVersionJson();
        if (out == null) out = fetchGitHub();
        if (out == null) out = fetchByRedirect();
        // Offline / all mirrors blocked: treat this build as the latest known version instead of
        // telling the user their network is broken when it is fine.
        if (out == null) out = new Info(BuildInfo.VERSION, "v" + BuildInfo.VERSION, RELEASES_PAGE, "");
        cb.done(out);
    }

    /** China-friendly static version manifest (jsDelivr / raw) so update checks do not depend on GitHub reachability. */
    private static Info fetchVersionJson() {
        String[] urls = {
            "https://cdn.jsdelivr.net/gh/Fuyoo-SC/StarBox@main/version.json",
            "https://fastly.jsdelivr.net/gh/Fuyoo-SC/StarBox@main/version.json",
            "https://gcore.jsdelivr.net/gh/Fuyoo-SC/StarBox@main/version.json",
            "https://testingcf.jsdelivr.net/gh/Fuyoo-SC/StarBox@main/version.json",
            "https://raw.githubusercontent.com/Fuyoo-SC/StarBox/main/version.json"
        };
        for (String u : urls) {
            try {
                JSONObject j = new JSONObject(get(u, 3500, true));
                String ver = j.optString("version", "").trim();
                if (ver.startsWith("v") || ver.startsWith("V")) ver = ver.substring(1);
                if (ver.isEmpty()) continue;
                return new Info(ver, j.optString("tag", "v" + ver), j.optString("htmlUrl", RELEASES_PAGE),
                        j.optString("notes", ""));
            } catch (Exception ignored) {}
        }
        return null;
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
                    j.optString("notes", ""));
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
            return new Info(ver, tag, j.optString("html_url", RELEASES_PAGE), j.optString("body", ""));
        } catch (Exception e) {
            return null;
        }
    }

    /** Fallback for networks where api.github.com is blocked but the public release redirect works. */
    private static Info fetchByRedirect() {
        HttpURLConnection c = null;
        try {
            c = (HttpURLConnection) new URL(RELEASES_PAGE).openConnection();
            c.setConnectTimeout(5000);
            c.setReadTimeout(5000);
            c.setUseCaches(false);
            c.setInstanceFollowRedirects(false);
            c.setRequestProperty("User-Agent", "StarBox/" + BuildInfo.VERSION);
            int code = c.getResponseCode();
            String loc = c.getHeaderField("Location");
            if (loc == null) return null;
            int idx = loc.indexOf("/releases/tag/");
            if (idx < 0) return null;
            String tag = loc.substring(idx + "/releases/tag/".length());
            int q = tag.indexOf('?'); if (q >= 0) tag = tag.substring(0, q);
            if (tag.isEmpty()) return null;
            String ver = (tag.startsWith("v") || tag.startsWith("V")) ? tag.substring(1) : tag;
            return new Info(ver, tag, loc.startsWith("http") ? loc : RELEASES_PAGE, "");
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) try { c.disconnect(); } catch (Exception ignored) {}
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