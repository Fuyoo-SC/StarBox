package com.fuyoo.starbox;

import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/** Device credentials are bound to one verified host. A stream never migrates queued input. */
public final class TelemetryClient {
    public interface Listener {
        void onSnapshot(Snapshot s);
        void onDialogue(JSONObject event);
        void onDisconnected(String reason);
        default void onSquadRoom(SquadState.Room room) {}
        default void onSquadEvent(SquadState.Ev ev) {}
        default void onSquadRadio(JSONObject radio) {}
        default void onSquadLeft(String message, String epoch) {}
        default void onAuthenticated() {}
        default void onControlReset() {}
        /** 17.0.6-Alpha1261230_8 T09g：星桥语音等待队列全量快照 {seq,queue[≤3],current}。 */
        default void onVoiceQueue(int seq, java.util.List<String> queue, String current) {}
    }
    public interface ApiCb { void done(boolean ok, JSONObject json, String err); }
    public interface ActionCb {
        void done(boolean ok, String msg);
        default void doneStatus(String status, boolean ok, String msg) { done(ok, msg); }
    }
    public interface ActionsCb { void done(Set<String> names, boolean ok); }

    static final class Session {
        final String host, token;
        Session(String h, String t) { host = h; token = t; }
        boolean valid() { return !token.isEmpty(); }
    }
    private final Handler main = new Handler(Looper.getMainLooper());
    private final Listener listener;
    private final ExecutorService radioTasks = Executors.newSingleThreadExecutor();
    private final ExecutorService requests = Executors.newFixedThreadPool(4);
    private final ExecutorService controls = Executors.newCachedThreadPool();
    private volatile Session session;
    private volatile HttpURLConnection current;
    private volatile boolean running, connected, canAct;
    private volatile long streamEpoch, gestureEpoch, visibilityEpoch;
    private volatile long pttGeneration;
    private volatile String context = "", controlToken = "";
    private volatile long frameAt;
    private final java.util.HashMap<String, Long> recent = new java.util.HashMap<>();
    // A receipt can precede its HTTP response. Keep only the latest gesture per action.
    private final java.util.HashMap<String, PendingAction> pending = new java.util.HashMap<>();

    private final class PendingAction implements Runnable {
        final String action, id = java.util.UUID.randomUUID().toString();
        final ActionCb callback;

        PendingAction(String action, ActionCb callback) {
            this.action = action;
            this.callback = callback;
        }

        void finish(String status, boolean ok, String message) {
            if (pending.get(action) != this) return;
            pending.remove(action);
            main.removeCallbacks(this);
            callback.doneStatus(status, ok, message);
        }

        /** Drop without reporting (the request is retried under a new entry; see trigger). */
        void cancelled() {
            if (pending.get(action) != this) return;
            pending.remove(action);
            main.removeCallbacks(this);
        }

        @Override public void run() {
            finish("TIMEOUT", false, "结果未知，未重试");
        }
    }

    private void discardPending() {
        for (PendingAction entry : pending.values()) main.removeCallbacks(entry);
        pending.clear();
    }

    private void receipt(JSONObject result) {
        PendingAction entry = pending.get(result.optString("action", ""));
        if (entry == null || !entry.id.equals(result.optString("clientRequestId", ""))) return;
        String status = result.optString("status", "");
        if ("CONFIRMED".equals(status) || "TIMEOUT".equals(status) || "STALE".equals(status)) {
            entry.finish(status, "CONFIRMED".equals(status), result.optString("message", ""));
        }
    }

    public TelemetryClient(String host, Listener listener) {
        this.session = new Session(host, "");
        this.listener = listener;
    }
    public String getHost() { return session.host; }
    public String getToken() { return session.token; }
    public boolean isConnected() { return connected && session.valid(); }
    Session activeSession() { return isConnected() ? session : null; }
    boolean active(Session s) { return s != null && s == session && isConnected(); }
    public void foreground(boolean allowed) {
        canAct = allowed;
        if (!allowed) {gestureEpoch++;visibilityEpoch++;discardPending();}
    }
    private void reset() {
        context = ""; controlToken = ""; frameAt = 0L;
        gestureEpoch++; recent.clear(); discardPending();
        listener.onControlReset();
    }
    public void bind(String host, String token) {
        session = new Session(host, token == null ? "" : token);
        streamEpoch++;
        connected = false;
        reset();
        final HttpURLConnection c = current;
        if (c != null) new Thread(() -> c.disconnect(), "starbox-close").start();
        if (running && session.valid()) startStream(session);
    }
    public void start() {
        if (running) return;
        running = true;
        if (session.valid()) startStream(session);
    }
    private void startStream(Session s) {
        Thread t = new Thread(() -> loop(s), "starbox-events");
        t.setDaemon(true); t.start();
    }
    public void logout() {
        final Session old = session;
        bind(old.host, "");
        if (old.valid()) new Thread(() -> {
            try {
                if (BridgeFinder.proves(old.host, old.token))
                    http(old, "/api/pair/logout", "{}", 1800, null);
            } catch (Exception ignored) {}
        }, "starbox-logout").start();
    }
    public void stop() {
        running = false;
        bind(session.host, "");
        radioTasks.shutdownNow(); controls.shutdownNow(); requests.shutdownNow();
    }
    private boolean same(Session s, long epoch) {
        return running && session == s && streamEpoch == epoch;
    }
    private void post(Session s, long epoch, Runnable callback) {
        main.post(() -> { if (same(s, epoch)) callback.run(); });
    }
    private void revoke(Session s) {
        if (s != session) return;
        bind(s.host, "");
        listener.onDisconnected("unauthorized");
    }
    private void loop(Session s) {
        while (running && s == session) {
            final long epoch = streamEpoch;
            HttpURLConnection c = null;
            String failure = "network";
            try {
                // Verify even the remembered IP before disclosing a credential after an address change.
                if (!BridgeFinder.proves(s.host, s.token)) {
                    failure = BridgeFinder.isBridge(s.host) ? "unverified" : "offline";
                    throw new IOException(failure);
                }
                if (!same(s,epoch)) break;
                c = open(s, "/events?dialogue=1", 12000);
                current = c;
                c.setRequestProperty("Accept", "text/event-stream");
                int code = c.getResponseCode();
                if (code == 401 || code == 403) { post(s,epoch,() -> revoke(s)); return; }
                if (code != 200) throw new IOException("HTTP " + code);
                post(s, epoch, () -> { connected = true; listener.onAuthenticated(); });
                try (BufferedReader in = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"))) {
                    String line, event = "";
                    StringBuilder data = new StringBuilder();
                    while (same(s, epoch) && (line = in.readLine()) != null) {
                        if (line.isEmpty()) {
                            if (data.length() != 0) handle(s, epoch, event, data.toString());
                            data.setLength(0); event = "";
                        } else if (line.startsWith("event:")) event = line.substring(6).trim();
                        else if (line.startsWith("data:")) {
                            if (data.length() + line.length() > 4*1024*1024) throw new IOException("SSE limit");
                            data.append(line.substring(5).trim());
                        }
                    }
                }
            } catch (Exception ignored) {
                // Keep only a diagnostic category. A response body can contain private game state.
            } finally {
                if (current == c) current = null;
                if (c != null) c.disconnect();
            }
            if (!same(s,epoch)) return;
            connected = false;
            final String reason = failure;
            post(s,epoch,() -> {
                connected = false;
                streamEpoch++;
                reset();
                listener.onDisconnected(reason);
            });
            try { Thread.sleep(950); } catch (InterruptedException e) { return; }
            while (same(s,epoch)) try { Thread.sleep(50); } catch (InterruptedException e) { return; }
        }
    }
    /** T09g：voice_queue 事件体 {seq,queue:[文本…],current} 的解析 —— 只收字符串、最多 3 条。 */
    private static int speechQueueSeq(JSONObject p) { return p.optInt("seq", -1); }
    private static java.util.ArrayList<String> speechQueueList(JSONObject p) {
        java.util.ArrayList<String> out = new java.util.ArrayList<>();
        org.json.JSONArray arr = p.optJSONArray("queue");
        if (arr != null) for (int i = 0; i < arr.length() && out.size() < 3; i++) {
            String s = arr.optString(i, "");
            if (s != null && !s.trim().isEmpty()) out.add(s.trim());
        }
        return out;
    }
    private void handle(Session s, long epoch, String event, String data) {
        try {
            JSONObject p = new JSONObject(data);
            switch (event) {
                case "revoked": case "unauthorized": case "auth_revoked":
                    post(s,epoch,() -> revoke(s)); return;
                case "squad":
                    if (!p.optBoolean("active", true)) {
                        post(s,epoch,() -> listener.onSquadLeft(p.optString("message", "小队已断开"),p.optString("epoch")));
                    } else {
                        final SquadState.Room room = SquadState.parseRoom(p);
                        if (room != null) post(s,epoch,() -> listener.onSquadRoom(room));
                    }
                    return;
                case "squad_event":
                    final SquadState.Ev ev = SquadState.parseEvent(p);
                    if (ev != null) post(s,epoch,() -> listener.onSquadEvent(ev));
                    return;
                case "squad_radio":
                    post(s,epoch,() -> listener.onSquadRadio(p)); return;
                case "dialogue":
                    post(s,epoch,() -> listener.onDialogue(p)); return;
                case "voice_queue":
                    // 17.0.6-Alpha1261230_8 T09g：语音等待队列（环菜单右栏显示；客户端按 seq 去重）
                    post(s,epoch,() -> listener.onVoiceQueue(speechQueueSeq(p),speechQueueList(p),p.optString("current",""))); return;
                case "control_result":
                    post(s,epoch,() -> receipt(p)); return;
                case "frame": case "status": case "":
                    final Snapshot snap = Snapshot.parse(p);
                    final long receivedAt = SystemClock.elapsedRealtime();
                    post(s,epoch,() -> {
                        if (!"live".equals(snap.bridgeStatus) || snap.updating) {
                            if (!context.isEmpty() || frameAt != 0L) reset();
                        } else {
                            String next = snap.controlContext;
                            if (!context.equals(next)) { reset(); context = next; }
                            if (!snap.controlToken.isEmpty()) controlToken = snap.controlToken;
                            if (snap.hasFrame) frameAt = receivedAt;
                        }
                        listener.onSnapshot(snap);
                    });
                    return;
                default: return;
            }
        } catch (Exception ignored) { /* A malformed event cannot count as a frame. */ }
    }

    private static HttpURLConnection open(Session s, String path, int timeout) throws Exception {
        if (!path.startsWith("/") || path.startsWith("//")) throw new IOException("invalid path");
        HttpURLConnection c = (HttpURLConnection)new URL("http://" + s.host + path).openConnection();
        c.setConnectTimeout(Math.min(3500, timeout));
        c.setReadTimeout(timeout); c.setUseCaches(false);
        c.setInstanceFollowRedirects(false);
        c.setRequestProperty("Cache-Control", "no-store");
        if (s.valid()) c.setRequestProperty("Authorization", "Bearer " + s.token);
        return c;
    }
    interface Guard { boolean live(); }
    private static JSONObject http(Session s, String path, String body, int timeout, Guard guard) throws Exception {
        HttpURLConnection c = open(s, path, timeout);
        try {
            if (guard != null && !guard.live()) throw new IOException("expired");
            if (body != null) {
                byte[] bytes = body.getBytes("UTF-8");
                c.setRequestMethod("POST"); c.setDoOutput(true);
                c.setFixedLengthStreamingMode(bytes.length);
                c.setRequestProperty("Content-Type","application/json; charset=UTF-8");
                try (OutputStream out = c.getOutputStream()) {
                    if (guard != null && !guard.live()) throw new IOException("expired");
                    out.write(bytes);
                }
            }
            int code = c.getResponseCode();
            if (code == 401 && s.valid()) throw new SecurityException("unauthorized");
            if (code >= 300 && code < 400) throw new IOException("redirect");
            InputStream stream = code >= 400 ? c.getErrorStream() : c.getInputStream();
            if (stream == null) throw new IOException("HTTP " + code);
            try (BufferedReader r = new BufferedReader(new InputStreamReader(stream, "UTF-8"))) {
                StringBuilder sb = new StringBuilder();
                String line;
                while ((line = r.readLine()) != null) {
                    if (sb.length() + line.length() > 2*1024*1024) throw new IOException("size");
                    sb.append(line);
                }
                JSONObject result = new JSONObject(sb.toString());
                if (code >= 400) result.put("ok", false);
                return result;
            }
        } finally { c.disconnect(); }
    }
    static JSONObject pairing(String host, String operation, JSONObject body) throws Exception {
        if (!"request".equals(operation) && !"status".equals(operation)) throw new IllegalArgumentException();
        return http(new Session(host,""), "/api/pair/"+operation, body.toString(), 4500, null);
    }
    JSONObject exchange(Session s, String path, JSONObject body, int timeout, Guard guard) throws Exception {
        if (!active(s)) throw new IOException("offline");
        long epoch = streamEpoch;
        try {
            return http(s, path, body == null ? null : body.toString(), timeout,
                    () -> same(s,epoch) && active(s) && (guard == null || guard.live()));
        } catch (SecurityException e) {
            post(s,epoch,() -> revoke(s));
            throw e;
        }
    }
    public void trigger(String action, int confirmMs, ActionCb cb) { trigger(action, confirmMs, cb, false); }
    /**
     * 17.0.6-Alpha1261231_2 #12：操控更灵敏、少报错 —— 令牌 / 上下文过期（切模式后星桥整体作废令牌、刚进座位）
     * 导致的 STALE / UNAVAILABLE 不再直接弹错：刷新动作清单后自动重发一次，只有重发仍失败才回报。
     * 已经发出但结果不明（unknown）的请求绝不重发，避免重复触发。
     */
    private void trigger(String action, int confirmMs, ActionCb cb, boolean retried) {
        final Session s = activeSession();
        final String token = controlToken, ctx = context;
        final long at = SystemClock.elapsedRealtime(), epoch = streamEpoch, gesture = gestureEpoch;
        // 帧新鲜度与星桥同口径（星桥 3000ms），留出网络余量
        Guard live = () -> same(s,epoch) && active(s) && canAct && gestureEpoch == gesture
                && !ctx.isEmpty() && ctx.equals(context) && !token.isEmpty() && frameAt > 0
                && SystemClock.elapsedRealtime() - frameAt <= 2700 && SystemClock.elapsedRealtime() - at < 850;
        boolean sendable = action != null && !action.startsWith("__")
                && (!ManualControl.dangerous(action) || confirmMs >= ManualControl.THRESHOLD);
        if (!live.live() || !sendable) {
            // 还没发出去：令牌 / 上下文缺失或刚变（可修复）→ 刷新后重发；遥测断了 / 手势已结束 → 照旧取消
            boolean fixable = sendable && !retried && same(s,epoch) && active(s) && canAct
                    && SystemClock.elapsedRealtime() - at < 850
                    && (token.isEmpty() || ctx.isEmpty() || !ctx.equals(context));
            if (fixable) { retryAfterRefresh(action, confirmMs, cb); return; }
            cb.doneStatus("STALE",false,"操作已取消"); return;
        }
        Long last = recent.get(action);
        if (last != null && at - last < 60) { cb.doneStatus("DUPLICATE",true,"已合并"); return; }
        recent.put(action, at);
        PendingAction entry = new PendingAction(action, cb);
        PendingAction previous = pending.put(action, entry);
        if (previous != null) main.removeCallbacks(previous);
        main.postDelayed(entry, 13000);
        controls.execute(() -> {
            try {
                JSONObject b = new JSONObject().put("action", action).put("key",action).put("token",token)
                        .put("clientRequestId", entry.id);
                if (ManualControl.dangerous(action)) b.put("confirmMs",confirmMs);
                JSONObject j = exchange(s,"/api/trigger",b,10000,live);
                post(s,epoch,() -> {
                    if (pending.get(action) != entry || gesture != gestureEpoch || !ctx.equals(context)) return;
                    String status = j.optString("status","");
                    if (j.optBoolean("duplicate")) {
                        entry.finish("DUPLICATE", true, "已合并");
                    } else if (!entry.id.equals(j.optString("clientRequestId", entry.id))) {
                        entry.finish("STALE", false, "回执标识不一致");
                    } else if (j.optBoolean("awaitingReceipt") || "PENDING".equals(status)) {
                        cb.doneStatus("PENDING", true, "等待遥测确认");
                    } else if (!retried && !j.optBoolean("unknown") && ("STALE".equals(status) || "UNAVAILABLE".equals(status))) {
                        // 星桥在发出前拒绝（令牌 / 版本 / 动作清单过期）：刷新后重发一次
                        entry.cancelled();
                        retryAfterRefresh(action, confirmMs, cb);
                    } else {
                        entry.finish(status,j.optBoolean("ok",false),j.optString("message",j.optString("error","")));
                    }
                });
            } catch (Exception ex) {
                post(s,epoch,entry);
            }
        });
    }
    /** 刷新令牌与动作清单后重发一次（见 trigger）。 */
    private void retryAfterRefresh(String action, int confirmMs, ActionCb cb) {
        recent.remove(action);
        fetchActions((names, ok) -> {
            if (ok && !controlToken.isEmpty()) trigger(action, confirmMs, cb, true);
            else cb.doneStatus("STALE", false, "操作已取消");
        });
    }
    public void fetchActions(ActionsCb cb) {
        final String ctx = context;
        apiGet("/api/actions?fresh=1", 7000, (ok,j,err) -> {
            if (!ctx.equals(context)) return;
            Set<String> names = new HashSet<>();
            if (ok && j != null) {
                JSONObject control = j.optJSONObject("control");
                if (control != null && !ctx.equals(Snapshot.contextOf(control))) return;
                String t = j.optString("token", "");
                if (!t.isEmpty() && !ctx.isEmpty()) controlToken = t;
                JSONArray arr = j.optJSONArray("actions");
                if (arr != null) for (int i=0;i<arr.length();i++) {
                    JSONObject item = arr.optJSONObject(i);
                    String name = item == null ? arr.optString(i,"") : item.optString("actionName","");
                    if (!name.isEmpty()) names.add(name);
                }
            }
            cb.done(names, !names.isEmpty());
        });
    }
    public void apiGet(String path, int timeout, ApiCb cb) { apiPost(path, null, timeout, cb); }
    public void apiPost(String path, JSONObject body, int timeout, ApiCb cb) {
        final Session s = activeSession();
        final long epoch = streamEpoch, at = SystemClock.elapsedRealtime();
        if (s == null) { if (cb != null) cb.done(false,null,"请先连接星桥并在电脑批准配对"); return; }
        final boolean radio = "/api/squad/radio".equals(path);
        final boolean press = radio && body != null && body.optBoolean("ptt");
        if (radio && body != null && body.has("ptt") && !press) pttGeneration++;
        final long pressGeneration = pttGeneration;
        final boolean opening = radio && body != null && (body.optBoolean("clientAudio")
                || body.optBoolean("ptt") || body.optBoolean("confirm") || "vox".equals(body.optString("mode")));
        final long generation = visibilityEpoch;
        (radio || "/api/squad/mix".equals(path) ? radioTasks : requests).execute(() -> {
            try {
                JSONObject result = exchange(s,path,body,timeout,() -> !opening
                        || (canAct && generation == visibilityEpoch && (!press || pttGeneration == pressGeneration)
                        && SystemClock.elapsedRealtime()-at < 1500));
                if (cb != null) post(s,epoch,() -> cb.done(true,result,""));
            } catch (Exception ex) {
                if (cb != null) post(s,epoch,() -> cb.done(false,null,"星桥未响应，请检查网络与授权"));
            }
        });
    }
}
