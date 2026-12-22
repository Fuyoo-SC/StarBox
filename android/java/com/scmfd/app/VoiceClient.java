package com.fuyoo.starbox;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;

/**
 * Tiny HTTP client for the StarBoxV single bridge's VerseCopilot voice endpoints (/api/voice/*).
 * The bridge runs the voice engine as a private child process, so this is the only network hop.
 */
public class VoiceClient {
    public static class Result {
        public boolean ok = false;
        public String error = "";
        public String message = "";
        public VoiceState state = null;
        public boolean speakOk = false;
        public boolean aiOk = false;
    }

    public static class PendingStore {
        public VoicePending pending = new VoicePending();
        public String error = "";
    }

    private static String normHost(String host) {
        String h = host == null ? "" : host.trim();
        h = h.replace("http://", "").replace("https://", "");
        while (h.endsWith("/")) h = h.substring(0, h.length() - 1);
        return h;
    }

    public static VoiceState getStateSync(String host, String token) {
        String h = normHost(host);
        if (h.isEmpty()) return null;
        HttpURLConnection c = null;
        try {
            URL u = new URL("http://" + h + "/api/voice/state");
            c = (HttpURLConnection) u.openConnection();
            c.setConnectTimeout(3500);
            c.setReadTimeout(9000);
            c.setRequestMethod("GET");
            c.setRequestProperty("Accept", "application/json");
            if (token != null && !token.isEmpty()) c.setRequestProperty("X-MFD-Token", token.trim());
            int code = c.getResponseCode();
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            String body = readAll(in);
            if (code >= 400) return null;
            JSONObject root = new JSONObject(body);
            if (!root.optBoolean("ok", true)) return null;
            return parseState(root);
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    public static Result postSync(String host, String token, String path, JSONObject body, int readTimeoutMs) {
        Result r = new Result();
        String h = normHost(host);
        if (h.isEmpty()) { r.error = "未设置桥接地址"; return r; }
        HttpURLConnection c = null;
        try {
            URL u = new URL("http://" + h + path);
            c = (HttpURLConnection) u.openConnection();
            c.setConnectTimeout(4000);
            c.setReadTimeout(readTimeoutMs);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json; charset=utf-8");
            c.setRequestProperty("Accept", "application/json");
            if (token != null && !token.isEmpty()) c.setRequestProperty("X-MFD-Token", token.trim());
            byte[] out = (body == null ? "{}" : body.toString()).getBytes(StandardCharsets.UTF_8);
            try (OutputStream os = c.getOutputStream()) { os.write(out); os.flush(); }
            int code = c.getResponseCode();
            InputStream in = code >= 400 ? c.getErrorStream() : c.getInputStream();
            String raw = readAll(in);
            JSONObject root = null;
            try { root = new JSONObject(raw); } catch (Exception ignore) {}
            if (root != null) {
                r.ok = root.optBoolean("ok", false);
                r.message = root.optString("message", "");
                r.error = root.optString("error", "");
                if (r.error.isEmpty() && !r.ok) r.error = r.message;
                r.speakOk = root.optBoolean("speak_ok", false);
                r.aiOk = root.optBoolean("ai_ok", root.optBoolean("test_ok", false));
                if (root.has("settings")) r.state = parseState(root);
            } else {
                r.ok = code >= 200 && code < 300;
                r.error = code >= 400 ? ("HTTP " + code) : "";
            }
            if (code >= 400) {
                r.ok = false;
                if (r.error.isEmpty()) r.error = "HTTP " + code;
            }
            return r;
        } catch (Exception e) {
            r.ok = false;
            r.error = e.getClass().getSimpleName() + (e.getMessage() == null ? "" : ": " + e.getMessage());
            return r;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static String readAll(InputStream in) throws Exception {
        if (in == null) return "";
        try (InputStream i = in; ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[4096];
            int n;
            while ((n = i.read(buf)) > 0) bos.write(buf, 0, n);
            return new String(bos.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    /** Parse /api/voice/state (or any action response carrying bridge/engine/settings). */
    public static VoiceState parseState(JSONObject root) {
        VoiceState vs = new VoiceState();
        vs.hasServerState = true;
        JSONObject bridge = root.optJSONObject("bridge");
        if (bridge != null) {
            vs.bridgeOnline = bridge.optBoolean("online", true);
            vs.single = bridge.optBoolean("single", true);
            vs.bridgeVersion = bridge.optString("version", "2.0.0V");
        }
        JSONObject eng = root.optJSONObject("engine");
        if (eng != null) {
            vs.engineReady = eng.optBoolean("ready", false);
            vs.engineVersion = eng.optString("version", "0.2.1");
            vs.enginePython = eng.optString("python", "");
            vs.engineError = eng.optString("error", "");
            vs.engineStatus = eng.optString("status_text", "");
            JSONObject tel = eng.optJSONObject("telemetry");
            if (tel != null) {
                vs.telemetryConnected = tel.optBoolean("telemetry_connected", false);
                vs.shipName = tel.optString("ship_name", "");
                JSONObject al = tel.optJSONObject("auto_landing");
                if (al != null) {
                    vs.autoLandingActive = al.optBoolean("active", false);
                    vs.autoLandingStage = al.optString("stage", "idle");
                    vs.autoLandingText = al.optString("stage_text", vs.autoLandingActive ? "进行中" : "待命");
                }
                JSONObject mb = tel.optJSONObject("mobile_bridge");
                if (mb != null && mb.optBoolean("running", false)) vs.single = false;
            }
        }
        JSONObject st = root.optJSONObject("settings");
        if (st == null) return vs;
        vs.language = st.optString("language", "zh");
        vs.langLabel = st.optString("lang_label", "en".equals(vs.language) ? "English" : "中文");
        vs.mute = st.optBoolean("mute", false);
        vs.volume = st.optInt("volume", 90);
        vs.voiceRate = st.optInt("voice_rate", 190);
        vs.voiceFx = st.optString("voice_fx", "titan_v2");
        vs.voiceId = st.optString("voice_id", vs.voiceId);
        vs.voiceLabel = st.optString("voice_label", vs.voiceLabel);
        vs.voiceSub = st.optString("voice_sub", vs.voiceSub);
        vs.voiceAvailable = st.optBoolean("voice_available", true);
        vs.sfxEnabled = st.optBoolean("sfx_enabled", true);
        vs.preset = st.optString("preset", "normal");
        vs.presetLabel = st.optString("preset_label", "普通");
        JSONObject alerts = st.optJSONObject("alerts");
        if (alerts != null) {
            for (java.util.Iterator<String> it = alerts.keys(); it.hasNext(); ) {
                String k = it.next();
                vs.alerts.put(k, alerts.optBoolean(k, true));
            }
        }
        JSONObject ai = st.optJSONObject("ai_brain");
        if (ai != null) {
            vs.aiConfigured = ai.optBoolean("configured", false);
            vs.aiHint = ai.optString("key_hint", "");
            vs.aiBase = ai.optString("base_url", vs.aiBase);
            vs.aiModel = ai.optString("model", vs.aiModel);
        }
        JSONArray va = st.optJSONArray("voices");
        if (va != null && va.length() > 0) {
            vs.voices.clear();
            for (int i = 0; i < va.length(); i++) {
                JSONObject o = va.optJSONObject(i);
                if (o == null) continue;
                VoiceState.Option op = new VoiceState.Option();
                op.id = o.optString("id", "");
                op.label = o.optString("label", op.id);
                op.sub = o.optString("sub", "");
                op.kind = o.optString("kind", "");
                op.lang = o.optString("lang", "zh");
                op.available = o.optBoolean("available", true);
                if (!op.id.isEmpty()) vs.voices.add(op);
            }
        }
        JSONArray fa = st.optJSONArray("fx_options");
        if (fa != null && fa.length() > 0) {
            vs.fx.clear();
            for (int i = 0; i < fa.length(); i++) {
                JSONObject o = fa.optJSONObject(i);
                if (o == null) continue;
                VoiceState.Option op = new VoiceState.Option();
                op.id = o.optString("id", "");
                op.label = o.optString("label", op.id);
                op.sub = o.optString("sub", "");
                op.kind = "fx";
                op.available = true;
                if (!op.id.isEmpty()) vs.fx.add(op);
            }
        }
        JSONArray am = st.optJSONArray("alerts_meta");
        if (am != null && am.length() > 0) {
            vs.alertsMeta.clear();
            for (int i = 0; i < am.length(); i++) {
                JSONObject o = am.optJSONObject(i);
                if (o == null) continue;
                VoiceState.AlertDef a = new VoiceState.AlertDef();
                a.key = o.optString("key", "");
                a.label = o.optString("label", a.key);
                a.sub = o.optString("sub", "");
                Boolean cur = vs.alerts.get(a.key);
                if (cur == null) cur = o.optBoolean("enabled", true);
                a.enabled = cur;
                vs.alerts.put(a.key, a.enabled);
                if (!a.key.isEmpty()) vs.alertsMeta.add(a);
            }
        }
        JSONArray pa = st.optJSONArray("presets");
        if (pa != null && pa.length() > 0) {
            vs.presets.clear();
            for (int i = 0; i < pa.length(); i++) {
                JSONObject o = pa.optJSONObject(i);
                if (o == null) continue;
                VoiceState.Preset p = new VoiceState.Preset();
                p.id = o.optString("id", "");
                p.label = o.optString("label", p.id);
                p.sub = o.optString("sub", "");
                p.rate = o.optInt("rate", 190);
                p.cooldown = o.optDouble("cooldown", 5.0);
                if (!p.id.isEmpty()) vs.presets.add(p);
            }
        }
        JSONArray ta = st.optJSONArray("tuning");
        if (ta != null) {
            for (int i = 0; i < ta.length(); i++) {
                JSONObject o = ta.optJSONObject(i);
                if (o == null) continue;
                String k = o.optString("key", "");
                if (!k.isEmpty()) vs.applyTune(k, o.optInt("value", 0));
            }
        }
        vs.alertFrequency = st.optInt("alert_frequency", vs.alertFrequency);
        vs.syncTuning();
        vs.ensureDefaults();
        return vs;
    }

    // ------------------------------------------------------------ pending queue persistence (no API key)
    public static String pendingToJson(VoicePending p) {
        JSONObject o = new JSONObject();
        try {
            if (p == null || p.isEmpty()) return "";
            if (p.muteSet) { o.put("muteSet", true); o.put("mute", p.mute); }
            if (p.volumeSet) { o.put("volumeSet", true); o.put("volume", p.volume); }
            if (p.rateSet) { o.put("rateSet", true); o.put("rate", p.rate); }
            if (!p.voiceId.isEmpty()) o.put("voiceId", p.voiceId);
            if (!p.voiceFx.isEmpty()) o.put("voiceFx", p.voiceFx);
            if (!p.language.isEmpty()) o.put("language", p.language);
            if (p.sfxSet) { o.put("sfxSet", true); o.put("sfx", p.sfx); }
            if (!p.preset.isEmpty()) o.put("preset", p.preset);
            if (!p.alerts.isEmpty()) {
                JSONObject a = new JSONObject();
                for (java.util.Map.Entry<String, Boolean> e : p.alerts.entrySet()) a.put(e.getKey(), e.getValue());
                o.put("alerts", a);
            }
            if (!p.tune.isEmpty()) {
                JSONObject tu = new JSONObject();
                for (java.util.Map.Entry<String, String> e : p.tune.entrySet()) tu.put(e.getKey(), e.getValue());
                o.put("tune", tu);
            }
            if (p.ai) {
                o.put("ai", true);
                o.put("aiHint", p.aiHint == null ? "" : p.aiHint);
                o.put("aiBase", p.aiBase == null ? "" : p.aiBase);
                o.put("aiModel", p.aiModel == null ? "" : p.aiModel);
            }
            return o.length() == 0 ? "" : o.toString();
        } catch (Exception e) {
            return "";
        }
    }

    public static VoicePending pendingFromJson(String raw) {
        VoicePending p = new VoicePending();
        if (raw == null || raw.trim().isEmpty()) return p;
        try {
            JSONObject o = new JSONObject(raw);
            p.muteSet = o.optBoolean("muteSet", false);
            p.mute = o.optBoolean("mute", false);
            p.volumeSet = o.optBoolean("volumeSet", false);
            p.volume = o.optInt("volume", 90);
            p.rateSet = o.optBoolean("rateSet", false);
            p.rate = o.optInt("rate", 190);
            p.voiceId = o.optString("voiceId", "");
            p.voiceFx = o.optString("voiceFx", "");
            p.language = o.optString("language", "");
            p.sfxSet = o.optBoolean("sfxSet", false);
            p.sfx = o.optBoolean("sfx", true);
            p.preset = o.optString("preset", "");
            JSONObject a = o.optJSONObject("alerts");
            if (a != null) {
                for (java.util.Iterator<String> it = a.keys(); it.hasNext(); ) {
                    String k = it.next();
                    p.alerts.put(k, a.optBoolean(k, true));
                }
            }
            JSONObject tu = o.optJSONObject("tune");
            if (tu != null) {
                for (java.util.Iterator<String> it = tu.keys(); it.hasNext(); ) {
                    String k = it.next();
                    p.tune.put(k, tu.optString(k, ""));
                }
            }
            p.ai = o.optBoolean("ai", false);
            p.aiHint = o.optString("aiHint", "");
            p.aiBase = o.optString("aiBase", "");
            p.aiModel = o.optString("aiModel", "");
            // p.aiKey is intentionally never restored from disk
        } catch (Exception ignore) {}
        return p;
    }
}