package com.fuyoo.starbox;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Plain-Java snapshot of VerseCopilot's voice state, as exposed by StarBoxV's single bridge
 * (/api/voice/state). Kept free of Android / org.json so the desktop preview harness can compile it.
 */
public class VoiceState {
    public static class Option {
        public String id = "", label = "", sub = "", kind = "", lang = "zh";
        public boolean available = true;
    }

    public static class Preset {
        public String id = "", label = "", sub = "";
        public int rate = 190;
        public double cooldown = 5.0;
    }

    public static class AlertDef {
        public String key = "", label = "", sub = "";
        public boolean enabled = true;
    }

    public boolean hasServerState = false;
    public boolean bridgeOnline = false, single = true;
    public String bridgeVersion = "2.0.0V";
    public boolean engineReady = false;
    public String engineVersion = "0.2.1";
    public String enginePython = "", engineError = "", engineStatus = "", shipName = "";
    public boolean telemetryConnected = false;
    public boolean autoLandingActive = false;
    public String autoLandingStage = "idle", autoLandingText = "待命";

    public boolean mute = false;
    public String language = "zh", langLabel = "中文";
    public int volume = 90;
    public int voiceRate = 190;
    public String voiceFx = "titan_v2";
    public String voiceId = "edge_tts|zh-CN-XiaoyiNeural";
    public String voiceLabel = "晓伊";
    public String voiceSub = "自然女声 · 在线";
    public boolean voiceAvailable = true;
    public boolean sfxEnabled = true;
    public String preset = "normal", presetLabel = "普通";
    public final Map<String, Boolean> alerts = new LinkedHashMap<>();

    public boolean aiConfigured = false;
    public String aiHint = "";
    public String aiBase = "https://api.deepseek.com";
    public String aiModel = "deepseek-flash";

    public final List<Option> voices = new ArrayList<>();
    public final List<Option> fx = new ArrayList<>();
    public final List<AlertDef> alertsMeta = new ArrayList<>();
    public final List<Preset> presets = new ArrayList<>();

    public VoiceState() {
        seedDefaults();
    }

    /** Defaults mirror the web cockpit's VOICE_*_DEFAULT tables and the bundled engine config. */
    public void seedDefaults() {
        if (voices.isEmpty()) {
            addOption(voices, "beichen_1978_v2|beichen_1978_v2", "北辰 1978", "复古中文广播女声 · 离线", "offline", false);
            addOption(voices, "soft_v2|soft_v2", "低电音 V2", "舰载男声 · 离线", "offline", false);
            addOption(voices, "edge_tts|zh-CN-XiaoyiNeural", "晓伊", "自然女声 · 在线", "edge", true);
            addOption(voices, "edge_tts|zh-CN-XiaoxiaoNeural", "晓晓", "明亮女声 · 在线", "edge", true);
            addOption(voices, "edge_tts|zh-CN-YunyangNeural", "云扬", "儒雅播音男声 · 在线", "edge", true);
            addOption(voices, "edge_tts|zh-CN-YunxiNeural", "云希", "沉稳男声 · 在线", "edge", true);
            addOption(voices, "edge_tts|zh-CN-YunjianNeural", "云健", "指挥官男声 · 在线", "edge", true);
            addEnglish(voices, "edge_tts|en-US-AriaNeural", "Aria", "English Female · 经典女副驾");
            addEnglish(voices, "edge_tts|en-GB-SoniaNeural", "Sonia", "English Female · 空间站 AI");
            addEnglish(voices, "edge_tts|en-GB-RyanNeural", "Ryan", "English Male · 贾维斯管家");
            addEnglish(voices, "edge_tts|en-US-GuyNeural", "Guy", "English Male · 沉稳指挥官");
            addEnglish(voices, "edge_tts|en-AU-NatashaNeural", "Natasha", "English Female · 清脆副驾");
            addOption(voices, "sapi5|sapi5", "系统离线", "Windows SAPI5 · 保底", "system", true);
        }
        if (fx.isEmpty()) {
            addOption(fx, "titan_v2", "钛核 V2", "冷静舰载 AI", "fx", true);
            addOption(fx, "moss", "MOSS", "冷峻空间站 AI", "fx", true);
            addOption(fx, "jarvis", "贾维斯", "战甲全息管家", "fx", true);
            addOption(fx, "friday", "星期五", "战术头盔女声", "fx", true);
            addOption(fx, "radio", "战术无线电", "空管对讲质感", "fx", true);
            addOption(fx, "none", "纯净原声", "关闭滤镜", "fx", true);
        }
        if (alertsMeta.isEmpty()) {
            alert("enable_landing_callouts", "高度防撞", "高度倒数 / 拉起");
            alert("enable_braking_alerts", "刹车减速", "制动距离提醒");
            alert("enable_shield_alerts", "护盾告警", "护盾低电 / 破盾");
            alert("enable_fuel_alerts", "燃料续航", "氢燃料 / 量子燃料");
            alert("enable_quantum_alerts", "量子驱动", "跃迁 / 故障提醒");
            alert("enable_vitals_alerts", "生命体征", "血量 / 血氧 / 过载");
            alert("enable_warning_lights", "告警灯光", "仪表告警 / 导弹");
            alert("enable_countermeasure_alerts", "反制弹药", "诱饵 / 干扰弹余量");
            alert("enable_cabin_env_alerts", "舱内环境", "登离舰 / 加压 / 起火");
            alert("enable_weapon_self_check", "武器自检", "上电武器组自检");
            alert("enable_contract_alerts", "任务合约", "任务 / 赏金 / 进账");
            alert("enable_ship_state_alerts", "飞船状态", "起落架 / 大气 / 模式");
            alert("enable_traffic_easter_egg", "安全彩蛋", "交通委彩蛋播报");
            alert("enable_gear_check", "装备检查", "补给 / 弹药 / 装备");
        }
        if (presets.isEmpty()) {
            presets.add(preset("chatty", "话痨", "高频 · 多聊两句", 208, 2.2));
            presets.add(preset("normal", "普通", "均衡 · 标准副驾", 190, 5.0));
            presets.add(preset("aloof", "高冷", "低频 · 惜字如金", 168, 9.0));
        }
        for (AlertDef a : alertsMeta) if (!alerts.containsKey(a.key)) alerts.put(a.key, true);
    }

    private static void addOption(List<Option> dst, String id, String label, String sub, String kind, boolean available) {
        Option o = new Option();
        o.id = id; o.label = label; o.sub = sub; o.kind = kind; o.available = available;
        dst.add(o);
    }

    private static void addEnglish(List<Option> dst, String id, String label, String sub) {
        Option o = new Option();
        o.id = id; o.label = label; o.sub = sub; o.kind = "edge"; o.lang = "en"; o.available = true;
        dst.add(o);
    }

    private void alert(String key, String label, String sub) {
        AlertDef a = new AlertDef();
        a.key = key; a.label = label; a.sub = sub; a.enabled = true;
        alertsMeta.add(a);
        alerts.put(key, true);
    }

    private static Preset preset(String id, String label, String sub, int rate, double cooldown) {
        Preset p = new Preset();
        p.id = id; p.label = label; p.sub = sub; p.rate = rate; p.cooldown = cooldown;
        return p;
    }

    public void ensureDefaults() {
        seedDefaults();
    }

    public int enabledAlerts() {
        int n = 0;
        for (AlertDef a : alertsMeta) if (Boolean.TRUE.equals(alerts.get(a.key))) n++;
        return n;
    }

    public int offlineReadyCount() {
        int n = 0;
        for (Option o : voices) if ("offline".equals(o.kind) && o.available) n++;
        return n;
    }

    public String labelOfVoice(String id) {
        for (Option o : voices) if (o.id.equals(id)) return o.label;
        return voiceLabel == null ? "" : voiceLabel;
    }

    public Option findVoice(String id) {
        for (Option o : voices) if (o.id.equals(id)) return o;
        return null;
    }

    public Preset findPreset(String id) {
        for (Preset p : presets) if (p.id.equals(id)) return p;
        return null;
    }

    public AlertDef findAlert(String key) {
        for (AlertDef a : alertsMeta) if (a.key.equals(key)) return a;
        return null;
    }
}