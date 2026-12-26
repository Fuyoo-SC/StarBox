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
            if (!token.isEmpty()) c.setRequestProperty("X-MFD-Token", token);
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
                err.put("message", t.getClass().getSimpleName() + (t.getMessage() == null ? "" : ": " + t.getMessage()));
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
}
