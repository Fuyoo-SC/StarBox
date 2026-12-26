package com.fuyoo.starbox;

import android.os.Handler;
import android.os.Looper;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashSet;
import java.util.Set;

/** Talks to the PC bridge: SSE stream for live frames and POST /api/trigger for game actions. */
public class TelemetryClient {
    public interface Listener {
        void onSnapshot(Snapshot s);
        void onDisconnected(String reason);
        /** 17.0.6Beta: squad room snapshot pushed over the same SSE stream. */
        default void onSquadRoom(SquadState.Room room) {}
        /** 17.0.6Beta: squad event (member.downed / member.dead / member.shield_break / …). */
        default void onSquadEvent(SquadState.Ev ev) {}
    }
    public interface ApiCb {
        void done(boolean ok, JSONObject json, String err);
    }
    public interface ActionCb {
        void done(boolean ok, String msg);
    }
    public interface ActionsCb {
        void done(Set<String> names, boolean ok);
    }

    private final Handler main = new Handler(Looper.getMainLooper());
    private final Listener listener;
    private volatile String host;
    private volatile String token = "";
    private volatile boolean running = false;
    private volatile HttpURLConnection current;
    private Thread thread;

    public TelemetryClient(String host, Listener listener) {
        this.host = host;
        this.listener = listener;
    }

    public String getHost() { return host; }

    /** The bridge's six-digit pairing code; without it every telemetry / action call answers 401. */
    public void setToken(String t) { token = t == null ? "" : t.trim(); }

    public String getToken() { return token; }

    public void setHost(String h) {
        host = h;
        final HttpURLConnection c = current;
        if (c != null) new Thread(() -> { try { c.disconnect(); } catch (Exception ignored) {} }).start();
    }

    public void start() {
        if (running) return;
        running = true;
        thread = new Thread(this::loop, "sc-mfd-sse");
        thread.setDaemon(true);
        thread.start();
    }

    public void stop() {
        running = false;
        final HttpURLConnection c = current;
        if (c != null) { try { c.disconnect(); } catch (Exception ignored) {} }
    }

    private void loop() {
        while (running) {
            try {
                String q = token.isEmpty() ? "" : "?token=" + java.net.URLEncoder.encode(token, "UTF-8");
                URL u = new URL("http://" + host + "/events" + q);
                HttpURLConnection c = (HttpURLConnection) u.openConnection();
                current = c;
                c.setConnectTimeout(4000);
                c.setReadTimeout(20000);
                c.setUseCaches(false);
                c.setRequestProperty("Accept", "text/event-stream");
                c.setRequestProperty("Cache-Control", "no-cache");
                if (!token.isEmpty()) c.setRequestProperty("X-MFD-Token", token);
                int code = c.getResponseCode();
                if (code == 401) throw new java.io.IOException(Lang.t("配对码无效或缺失"));
                if (code != 200) throw new java.io.IOException("HTTP " + code);
                BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
                String line;
                String event = null;
                StringBuilder data = null;
                while (running && (line = r.readLine()) != null) {
                    if (line.isEmpty()) {
                        if (data != null) handle(event, data.toString());
                        event = null;
                        data = null;
                    } else if (line.startsWith("event:")) {
                        event = line.substring(6).trim();
                    } else if (line.startsWith("data:")) {
                        if (data == null) data = new StringBuilder();
                        data.append(line.substring(5).trim());
                    }
                }
            } catch (Exception e) {
                if (running) {
                    final String reason = e.getMessage() == null ? e.getClass().getSimpleName() : e.getMessage();
                    main.post(() -> listener.onDisconnected(reason));
                }
            }
            if (!running) break;
            try { Thread.sleep(900); } catch (InterruptedException e) { break; }
        }
    }

    private void handle(String event, String data) {
        try {
            JSONObject payload = new JSONObject(data);
            if ("squad".equals(event)) {
                final SquadState.Room room = SquadState.parseRoom(payload);
                if (room != null && running) main.post(() -> listener.onSquadRoom(room));
                return;
            }
            if ("squad_event".equals(event)) {
                final SquadState.Ev ev = SquadState.parseEvent(payload);
                if (ev != null && running) main.post(() -> listener.onSquadEvent(ev));
                return;
            }
            final Snapshot snap = Snapshot.parse(payload);
            if (running) main.post(() -> listener.onSnapshot(snap));
        } catch (Exception ignored) {}
    }

    // ------------------------------------------------------------------ HTTP helpers
    private JSONObject getJson(String path, int readTimeoutMs) throws Exception {
        HttpURLConnection c = null;
        try {
            URL u = new URL("http://" + host + path);
            c = (HttpURLConnection) u.openConnection();
            c.setConnectTimeout(4000);
            c.setReadTimeout(readTimeoutMs);
            c.setUseCaches(false);
            if (!token.isEmpty()) c.setRequestProperty("X-MFD-Token", token);
            int code = c.getResponseCode();
            if (code == 401) throw new java.io.IOException(Lang.t("配对码无效或缺失"));
            BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String l;
            while ((l = r.readLine()) != null) sb.append(l);
            return new JSONObject(sb.toString());
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private JSONObject postJson(String path, String body, int readTimeoutMs) throws Exception {
        HttpURLConnection c = null;
        try {
            URL u = new URL("http://" + host + path);
            c = (HttpURLConnection) u.openConnection();
            c.setConnectTimeout(4000);
            c.setReadTimeout(readTimeoutMs);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            if (!token.isEmpty()) c.setRequestProperty("X-MFD-Token", token);
            OutputStream os = c.getOutputStream();
            os.write(body.getBytes("UTF-8"));
            os.flush();
            os.close();
            int code = c.getResponseCode();
            if (code == 401) throw new java.io.IOException(Lang.t("配对码无效或缺失"));
            BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String l;
            while ((l = r.readLine()) != null) sb.append(l);
            return new JSONObject(sb.toString());
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** Fire a game action through the bridge (async; callback on the main thread). `actionName` = e.g. "v_power_toggle_weapons". */
    public void trigger(final String actionName, final ActionCb cb) { trigger(actionName, 0, cb); }

    /** Same, but holding the action down for {@code holdMs} milliseconds (used by long-press buttons). */
    public void trigger(final String actionName, final int holdMs, final ActionCb cb) {
        Thread t = new Thread(() -> {
            boolean ok = false;
            String msg = "";
            try {
                String body = "{\"action\":\"" + actionName + "\""
                        + (holdMs > 0 ? ",\"holdMs\":" + holdMs : "") + "}";
                JSONObject j = postJson("/api/trigger", body, 7000 + holdMs);
                ok = j.optBoolean("ok", false);
                if (ok) msg = j.optString("action", "");
                else {
                    msg = j.optString("error", "");
                    String st = j.optString("status", "");
                    // the bridge reports the game's own TriggerGameActionResponse.message here (may be empty)
                    String detail = j.optString("message", "");
                    if (!detail.isEmpty() && !detail.equals(msg)) msg = msg.isEmpty() ? detail : msg + " · " + detail;
                    if (msg.isEmpty() && !st.isEmpty()) msg = st.replace("TRIGGER_GAME_ACTION_STATUS_", "");
                }
            } catch (Exception e) {
                msg = Lang.t("桥接未响应");
            }
            final boolean fok = ok;
            final String fmsg = msg;
            main.post(() -> cb.done(fok, fmsg));
        }, "sc-mfd-action");
        t.setDaemon(true);
        t.start();
    }

    /** Ask the bridge which game actions the current ship exposes (refreshed when the ship changes). */
    public void fetchActions(final ActionsCb cb) {
        Thread t = new Thread(() -> {
            Set<String> names = new HashSet<>();
            boolean ok = false;
            try {
                JSONObject j = getJson("/api/actions?fresh=1", 9000);
                JSONArray arr = j.optJSONArray("actions");
                if (arr != null) {
                    for (int i = 0; i < arr.length(); i++) {
                        JSONObject o = arr.optJSONObject(i);
                        if (o == null) continue;
                        String n = o.optString("actionName", "");
                        if (!n.isEmpty()) names.add(n);
                    }
                }
                ok = !names.isEmpty();
            } catch (Exception ignored) {}
            final boolean fok = ok;
            final Set<String> fn = names;
            main.post(() -> cb.done(fn, fok));
        }, "sc-mfd-actions");
        t.setDaemon(true);
        t.start();
    }

    /** Hand the bridge another player's telemetry passphrase (it reconnects the game stream with it). */
    public void setSession(final String passphrase, final ActionCb cb) {
        Thread t = new Thread(() -> {
            boolean ok = false;
            String msg = "";
            try {
                JSONObject body = new JSONObject();
                body.put("passphrase", passphrase);
                JSONObject j = postJson("/api/session", body.toString(), 9000);
                ok = j.optBoolean("ok", false);
                msg = ok ? j.optString("passphraseSource", "") : j.optString("error", "口令未生效");
            } catch (Exception e) {
                msg = Lang.t("桥接未响应");
            }
            final boolean fok = ok;
            final String fmsg = msg;
            main.post(() -> cb.done(fok, fmsg));
        }, "sc-mfd-session");
        t.setDaemon(true);
        t.start();
    }

    // ------------------------------------------------------------------ 17.0.6Beta squad / voice JSON

    /** Raw JSON GET against the local bridge (token header attached); callback runs on the main thread. */
    public void apiGet(final String path, final int readTimeoutMs, final ApiCb cb) {
        Thread t = new Thread(() -> {
            boolean ok = false;
            JSONObject j = null;
            String err = "";
            try {
                j = getJson(path, readTimeoutMs);
                ok = j != null;
                if (!ok) err = "empty";
            } catch (Exception e) {
                err = e.getMessage() == null ? "err" : e.getMessage();
            }
            final boolean fok = ok;
            final JSONObject fj = j;
            final String fe = err;
            if (cb != null) main.post(() -> cb.done(fok, fj, fe));
        }, "sc-mfd-api-get");
        t.setDaemon(true);
        t.start();
    }

    /**
     * Raw JSON POST against the local bridge. Unlike postJson() this also reads the error stream of a
     * 4xx/5xx answer, because the squad API reports conflicts (room_full / bad_code / p2p_failed) as
     * JSON bodies on error statuses. Callback runs on the main thread.
     */
    public void apiPost(final String path, final JSONObject body, final int readTimeoutMs, final ApiCb cb) {
        Thread t = new Thread(() -> {
            boolean ok = false;
            JSONObject j = null;
            String err = "";
            HttpURLConnection c = null;
            try {
                URL u = new URL("http://" + host + path);
                c = (HttpURLConnection) u.openConnection();
                c.setConnectTimeout(4500);
                c.setReadTimeout(readTimeoutMs);
                c.setUseCaches(false);
                c.setRequestMethod("POST");
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                if (!token.isEmpty()) c.setRequestProperty("X-MFD-Token", token);
                OutputStream os = c.getOutputStream();
                os.write((body == null ? new JSONObject() : body).toString().getBytes("UTF-8"));
                os.flush();
                os.close();
                int code = c.getResponseCode();
                java.io.InputStream is = code >= 400 ? c.getErrorStream() : c.getInputStream();
                StringBuilder sb = new StringBuilder();
                if (is != null) {
                    BufferedReader r = new BufferedReader(new InputStreamReader(is, "UTF-8"));
                    String l;
                    while ((l = r.readLine()) != null) sb.append(l);
                    r.close();
                }
                String raw = sb.toString().trim();
                if (!raw.isEmpty()) {
                    try { j = new JSONObject(raw); } catch (Exception ignored) {}
                }
                if (j != null) ok = true;
                else err = "HTTP " + code;
            } catch (Exception e) {
                err = e.getMessage() == null ? "err" : e.getMessage();
            } finally {
                if (c != null) c.disconnect();
            }
            final boolean fok = ok;
            final JSONObject fj = j;
            final String fe = err;
            if (cb != null) main.post(() -> cb.done(fok, fj, fe));
        }, "sc-mfd-api-post");
        t.setDaemon(true);
        t.start();
    }

    /** Probe the bridge and report version / status / action count. */
    public void testLink(final ActionCb cb) {
        Thread t = new Thread(() -> {
            boolean ok = false;
            String msg = "";
            try {
                JSONObject j = getJson("/api/status", 5000);
                ok = true;
                msg = Lang.f("状态 {0}", j.optString("status", "none"))
                        + " · v" + j.optString("version", "?")
                        + " · " + Lang.f("{0} 个动作", j.optInt("actionCount", 0));
            } catch (Exception e) {
                msg = Lang.t("无法连接桥接");
            }
            final boolean fok = ok;
            final String fmsg = msg;
            main.post(() -> cb.done(fok, fmsg));
        }, "sc-mfd-test");
        t.setDaemon(true);
        t.start();
    }
}
