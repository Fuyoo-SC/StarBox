package com.fuyoo.starbox;

import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Changes made while the app is in offline preview (or before the bridge is live). They are kept on
 * the phone and replayed through the single bridge as soon as a live connection comes up.
 * The AI key is deliberately never persisted by the activity — it only lives in memory for the session.
 */
public class VoicePending {
    public boolean muteSet = false;
    public boolean mute = false;
    public boolean volumeSet = false;
    public int volume = 90;
    public boolean rateSet = false;
    public int rate = 190;
    public String voiceId = "";
    public String voiceFx = "";
    public String language = "";
    public boolean sfxSet = false;
    public boolean sfx = true;
    public String preset = "";
    public final Map<String, Boolean> alerts = new LinkedHashMap<>();
    public final Map<String, String> tune = new LinkedHashMap<>();
    public boolean ai = false;
    public String aiHint = "";
    /** Session-only draft (never written to SharedPreferences by MainActivity). */
    public String aiKey = "", aiBase = "", aiModel = "";

    public boolean isEmpty() {
        return !muteSet && !volumeSet && !rateSet && voiceId.isEmpty() && voiceFx.isEmpty() && language.isEmpty()
                && !sfxSet && preset.isEmpty() && alerts.isEmpty() && tune.isEmpty() && !ai;
    }

    public boolean hasSetting(String field) {
        if ("mute".equals(field)) return muteSet;
        if ("volume".equals(field)) return volumeSet;
        if ("voice_rate".equals(field)) return rateSet;
        if ("voice_id".equals(field)) return !voiceId.isEmpty();
        if ("voice_fx".equals(field)) return !voiceFx.isEmpty();
        if ("sfx_enabled".equals(field)) return sfxSet;
        return false;
    }

    public void clear() {
        muteSet = false; mute = false; volumeSet = false; volume = 90;
        rateSet = false; rate = 190; voiceId = ""; voiceFx = ""; language = ""; sfxSet = false; sfx = true;
        preset = ""; alerts.clear(); tune.clear(); ai = false; aiHint = ""; aiKey = ""; aiBase = ""; aiModel = "";
    }

    public void copyFrom(VoicePending o) {
        clear();
        if (o == null) return;
        muteSet = o.muteSet; mute = o.mute; volumeSet = o.volumeSet; volume = o.volume;
        rateSet = o.rateSet; rate = o.rate; voiceId = o.voiceId == null ? "" : o.voiceId;
        voiceFx = o.voiceFx == null ? "" : o.voiceFx; language = o.language == null ? "" : o.language; sfxSet = o.sfxSet; sfx = o.sfx;
        preset = o.preset == null ? "" : o.preset; alerts.putAll(o.alerts); tune.putAll(o.tune);
        ai = o.ai; aiHint = o.aiHint == null ? "" : o.aiHint; aiKey = o.aiKey == null ? "" : o.aiKey;
        aiBase = o.aiBase == null ? "" : o.aiBase; aiModel = o.aiModel == null ? "" : o.aiModel;
    }
}