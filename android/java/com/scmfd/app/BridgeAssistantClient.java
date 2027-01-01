package com.fuyoo.starbox;

import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;

/** 电脑桥接「语音助手扩展包」接口客户端（同步调用；主线程别直接调）。 */
final class BridgeAssistantClient {
    private volatile String host = "";
    private volatile String token = "";

    void setEndpoint(String h, String t) {
        host = h == null ? "" : h.trim();
        token = t == null ? "" : t.trim();
    }

    boolean hasEndpoint() { return !host.isEmpty(); }

    private JSONObject request(String method, String path, JSONObject body, int readTimeoutMs) {
        JSONObject err = new JSONObject();
        try {
            if (host.isEmpty()) {
                err.put("ok", false); err.put("error", "no_bridge"); err.put("message", "未连接桥接");
                return err;
            }
            URL u = new URL("http://" + host + path);
            HttpURLConnection c = (HttpURLConnection) u.openConnection();
            c.setConnectTimeout(4000);
            c.setReadTimeout(readTimeoutMs);
            c.setUseCaches(false);
            c.setRequestMethod(method);
            if (!token.isEmpty()) {
                // Alpha83 星桥用设备 Bearer 令牌鉴权；旧 X-MFD-Token 保留兼容
                c.setRequestProperty("Authorization", "Bearer " + token);
                c.setRequestProperty("X-Device-Token", token);
                c.setRequestProperty("X-MFD-Token", token);
            }
            if (body != null) {
                c.setDoOutput(true);
                c.setRequestProperty("Content-Type", "application/json");
                byte[] data = body.toString().getBytes("UTF-8");
                OutputStream os = c.getOutputStream();
                os.write(data);
                os.flush();
                os.close();
            }
            int code = c.getResponseCode();
            InputStream is = code >= 400 ? c.getErrorStream() : c.getInputStream();
            StringBuilder sb = new StringBuilder();
            if (is != null) {
                BufferedReader r = new BufferedReader(new InputStreamReader(is, "UTF-8"));
                String line;
                while ((line = r.readLine()) != null) sb.append(line);
                r.close();
            }
            c.disconnect();
            String raw = sb.toString().trim();
            JSONObject j = null;
            if (!raw.isEmpty()) {
                try { j = new JSONObject(raw); } catch (Throwable ignored) {}
            }
            if (j == null) {
                j = new JSONObject();
                j.put("ok", false);
                j.put("error", "http_" + code);
                j.put("message", "桥接返回 HTTP " + code);
            }
            if (!j.has("ok")) j.put("ok", code >= 200 && code < 300);
            if (code >= 400 && j.optBoolean("ok", false)) j.put("ok", false);
            if (code == 404 && !j.has("error")) j.put("error", "not_found");
            return j;
        } catch (Throwable t) {
            try {
                err.put("ok", false);
                err.put("error", "network");
                err.put("message", SafeText.noIp(t.getClass().getSimpleName() + (t.getMessage() == null ? "" : ": " + t.getMessage())));
            } catch (Throwable ignored) {}
            return err;
        }
    }

    JSONObject status() { return request("GET", "/api/assistant/status", null, 5000); }
    JSONObject install() { return request("POST", "/api/assistant/install", new JSONObject(), 15000); }
    JSONObject uninstall() { return request("POST", "/api/assistant/uninstall", new JSONObject(), 10000); }
    JSONObject config(JSONObject cfg) { return request("POST", "/api/assistant/config", cfg, 20000); }
    JSONObject test(String kind) {
        try {
            JSONObject b = new JSONObject();
            b.put("kind", kind);
            return request("POST", "/api/assistant/test", b, typeEq(kind, "llm") ? 15000 : 20000);
        } catch (Throwable t) { return new JSONObject(); }
    }
    private static boolean typeEq(String a, String b) { return a != null && a.equals(b); }

    JSONObject downloadModel(String name) {
        try {
            JSONObject b = new JSONObject();
            b.put("model", name);
            return request("POST", "/api/assistant/models/download", b, 8000);
        } catch (Throwable t) { return new JSONObject(); }
    }

    static String buildPrompt(boolean hotOn, String customHot, String wakeWords, int maxLen) {
        if (!hotOn) return "";
        StringBuilder sb = new StringBuilder();
        sb.append("星际公民飞船指令：");
        if (VoiceCommandsData.COMMANDS != null) {
            for (String[] c : VoiceCommandsData.COMMANDS) {
                if (c == null || c.length < 2 || c[1] == null) continue;
                String lbl = c[1].trim();
                if (lbl.isEmpty() || sb.indexOf(lbl) >= 0) continue;
                if (sb.length() + lbl.length() + 1 > maxLen) break;
                sb.append(lbl).append('、');
            }
        }
        if (wakeWords != null && !wakeWords.isEmpty()) {
            for (String w : wakeWords.split("\\|")) {
                String x = w == null ? "" : w.trim();
                if (x.isEmpty() || sb.indexOf(x) >= 0) continue;
                if (sb.length() + x.length() + 1 > maxLen) break;
                sb.append(x).append('、');
            }
        }
        if (customHot != null && !customHot.isEmpty()) {
            for (String w : customHot.split("[,，、;；\\s]+")) {
                String x = w == null ? "" : w.trim();
                if (x.isEmpty() || sb.indexOf(x) >= 0) continue;
                if (sb.length() + x.length() + 1 > maxLen) break;
                sb.append(x).append('、');
            }
        }
        String s = sb.toString();
        if (s.endsWith("、")) s = s.substring(0, s.length() - 1);
        if (s.length() > maxLen) s = s.substring(0, maxLen);
        return s;
    }

    static JSONArray buildActions() {
        JSONArray arr = new JSONArray();
        if (VoiceCommandsData.COMMANDS == null) return arr;
        for (String[] c : VoiceCommandsData.COMMANDS) {
            if (c == null || c.length < 2) continue;
            try {
                JSONObject o = new JSONObject();
                o.put("id", c[0] == null ? "" : c[0]);
                o.put("label", c[1] == null ? "" : c[1]);
                arr.put(o);
            } catch (Throwable ignored) {}
        }
        return arr;
    }

    static byte[] pcmBytes(short[] pcm, int len) {
        byte[] b = new byte[len * 2];
        for (int i = 0; i < len; i++) {
            short v = pcm[i];
            b[i * 2] = (byte) (v & 0xff);
            b[i * 2 + 1] = (byte) ((v >> 8) & 0xff);
        }
        return b;
    }

    static String b64(byte[] data) {
        return Base64.encodeToString(data, Base64.NO_WRAP);
    }

    JSONObject transcribe(byte[] pcm16, String prompt, boolean assist, boolean voiceprint, JSONArray actions) {
        try {
            JSONObject b = new JSONObject();
            b.put("sr", 16000);
            b.put("pcm", b64(pcm16));
            if (prompt != null && !prompt.isEmpty()) b.put("prompt", prompt);
            b.put("hotwordsOn", true);
            b.put("assist", assist);
            if (voiceprint) b.put("voiceprint", true);
            if (actions != null && actions.length() > 0) b.put("actions", actions);
            return request("POST", "/api/assistant/transcribe", b, 25000);
        } catch (Throwable t) {
            JSONObject e = new JSONObject();
            try { e.put("ok", false); e.put("error", "request_failed"); e.put("message", String.valueOf(t)); } catch (Throwable ignored) {}
            return e;
        }
    }

    JSONObject vpStatus() { return request("GET", "/api/assistant/voiceprint/status", null, 5000); }
    JSONObject vpDelete() { return request("POST", "/api/assistant/voiceprint/delete", new JSONObject(), 8000); }

    // ---- PC Star-80 模型（动作分类 + 可选文本 ASR 包）
    JSONObject starStatus() { return request("GET", "/api/assistant/star/status", null, 5000); }

    JSONObject starInstall(String part) {
        try {
            JSONObject b = new JSONObject();
            b.put("part", part == null || part.isEmpty() ? "all" : part);
            return request("POST", "/api/assistant/star/install", b, 10000);
        } catch (Throwable t) { return errJson("request_failed", String.valueOf(t)); }
    }

    JSONObject starUninstall(String part) {
        try {
            JSONObject b = new JSONObject();
            b.put("part", part == null || part.isEmpty() ? "all" : part);
            return request("POST", "/api/assistant/star/uninstall", b, 10000);
        } catch (Throwable t) { return errJson("request_failed", String.valueOf(t)); }
    }

    /** PCM16 16k 单声道上传 PC Star 识别（动作 + 可选文字；读超时放宽到 25s）。 */
    JSONObject starTranscribe(byte[] pcm16, boolean wantText) {
        try {
            JSONObject b = new JSONObject();
            b.put("pcm", b64(pcm16 == null ? new byte[0] : pcm16));
            b.put("wantText", wantText);
            return request("POST", "/api/assistant/star/transcribe", b, 25000);
        } catch (Throwable t) { return errJson("request_failed", String.valueOf(t)); }
    }

    /** 调试模式：桥接运行状态 + 最近请求日志环（已配对设备可访问）。 */
    JSONObject debugStatus() { return request("GET", "/api/debug/status", null, 6000); }

    JSONObject debugClear() { return request("POST", "/api/debug/clear", new JSONObject(), 5000); }

    private static JSONObject errJson(String error, String message) {
        JSONObject e = new JSONObject();
        try { e.put("ok", false); e.put("error", error); e.put("message", message); } catch (Throwable ignored) {}
        return e;
    }

    /** 后台结果回调（已在主线程调用）。 */
    interface ResultCallback {
        void onResult(JSONObject r);
    }

    /**
     * 在后台线程执行一次桥接调用，再把 JSON 结果 post 回主线程（MainActivity 用）。
     * 不占用主线程，也不占用调用方的线程池。
     */
    static void async(final android.os.Handler ui, final ResultCallback cb, final java.util.concurrent.Callable<JSONObject> call) {
        Thread t = new Thread(new Runnable() {
            @Override public void run() {
                JSONObject r;
                try {
                    r = call == null ? null : call.call();
                } catch (Throwable e) {
                    r = errJson("failed", e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + e.getMessage()));
                }
                if (r == null) r = errJson("failed", "empty");
                final JSONObject fr = r;
                if (ui != null) {
                    ui.post(new Runnable() {
                        @Override public void run() { if (cb != null) cb.onResult(fr); }
                    });
                } else if (cb != null) {
                    cb.onResult(fr);
                }
            }
        }, "sb-asst");
        t.setDaemon(true);
        t.start();
    }

    JSONObject vpEnroll(int pass, String session, byte[] pcm16) {
        try {
            JSONObject b = new JSONObject();
            b.put("pass", pass);
            if (session != null && !session.isEmpty()) b.put("session", session);
            b.put("pcm", b64(pcm16));
            return request("POST", "/api/assistant/voiceprint/enroll", b, 15000);
        } catch (Throwable t) { return new JSONObject(); }
    }

    JSONObject vpVerify(byte[] pcm16) {
        try {
            JSONObject b = new JSONObject();
            b.put("pcm", b64(pcm16));
            return request("POST", "/api/assistant/voiceprint/verify", b, 12000);
        } catch (Throwable t) { return new JSONObject(); }
    }

    // ---- 社交（本地桥接 /api/social/*，契约见 SOCIAL_CLIENT_CONTRACT.md）
    private static String enc(String s) {
        try { return java.net.URLEncoder.encode(s == null ? "" : s, "UTF-8"); }
        catch (Throwable t) { return ""; }
    }

    JSONObject socialRegister(JSONObject body) { return request("POST", "/api/social/register", body, 15000); }
    JSONObject socialStatus() { return request("GET", "/api/social/status", null, 8000); }
    /** 轮询快照（status + tail 消息）；老桥接没有这个口时返回 http_404，由调用方退化到 status。 */
    JSONObject socialSnapshot() { return request("GET", "/api/social/snapshot", null, 8000); }
    JSONObject socialConsent(String termsVersion, String privacyVersion) {
        try {
            JSONObject b = new JSONObject();
            b.put("termsVersion", termsVersion == null ? "" : termsVersion);
            b.put("privacyVersion", privacyVersion == null ? "" : privacyVersion);
            return request("POST", "/api/social/consent", b, 12000);
        } catch (Throwable t) { return errJson("request_failed", String.valueOf(t)); }
    }
    JSONObject socialHistory(String channel, long peer, long since, int limit) {
        StringBuilder p = new StringBuilder("/api/social/history?channel=").append(enc(channel));
        if (peer > 0) p.append("&peer=").append(peer);
        if (since > 0) p.append("&since=").append(since);
        p.append("&limit=").append(limit <= 0 ? 50 : limit);
        return request("GET", p.toString(), null, 12000);
    }
    JSONObject socialSend(String channel, long to, String text) {
        try {
            JSONObject b = new JSONObject();
            b.put("channel", channel);
            if ("dm".equals(channel) && to > 0) b.put("to", to);
            b.put("text", text == null ? "" : text);
            return request("POST", "/api/social/send", b, 15000);   // 桥接等 ACK 最多 5s，读超时放宽
        } catch (Throwable t) { return errJson("request_failed", String.valueOf(t)); }
    }
    JSONObject socialRead(String channel, long peer, long lastId) {
        try {
            JSONObject b = new JSONObject();
            b.put("channel", channel);
            if (peer > 0) b.put("peer", peer);
            if (lastId > 0) b.put("lastId", lastId);
            return request("POST", "/api/social/read", b, 8000);
        } catch (Throwable t) { return errJson("request_failed", String.valueOf(t)); }
    }
    /** 契约允许 POST 兜底：Android HttpURLConnection 直接 setRequestMethod("PATCH") 会抛异常。 */
    JSONObject socialPatchProfile(JSONObject body) { return request("POST", "/api/social/profile", body, 10000); }
    JSONObject socialSettings(JSONObject body) { return request("POST", "/api/social/settings", body, 8000); }
    JSONObject socialManualLoc(JSONObject body) { return request("POST", "/api/social/manual-loc", body, 8000); }
    JSONObject socialFriends() { return request("GET", "/api/social/friends", null, 10000); }
    JSONObject socialFriendSearch(long uid) { return request("GET", "/api/social/friends/search?uid=" + uid, null, 10000); }
    JSONObject socialFriendAction(JSONObject body) { return request("POST", "/api/social/friends/action", body, 12000); }
    JSONObject socialRoster(int page, String query) {
        return request("GET", "/api/social/roster?page=" + Math.max(1, page) + "&q=" + enc(query), null, 10000);
    }
    JSONObject socialSquads() { return request("GET", "/api/social/squads", null, 8000); }
    JSONObject socialSquad() { return request("GET", "/api/social/squad", null, 8000); }
    JSONObject socialSquadAction(JSONObject body) { return request("POST", "/api/social/squad/action", body, 12000); }
    JSONObject socialReport(Long messageId, Long targetUid, String reason) {
        try {
            JSONObject b = new JSONObject();
            if (messageId != null && messageId > 0) b.put("messageId", messageId);
            if (targetUid != null && targetUid > 0) b.put("targetUid", targetUid);
            b.put("reason", reason == null ? "" : reason);
            return request("POST", "/api/social/report", b, 10000);
        } catch (Throwable t) { return errJson("request_failed", String.valueOf(t)); }
    }
}
