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

    public static class Tune {
        public String key = "", label = "", sub = "", unit = "", display = "";
        public int value = 0, min = 0, max = 0, step = 1;
        public int[] choices = null;
        public boolean locked = true;
    }

    public static class HfAlert {
        public String code = "", label = "", sub = "", display = "";
        public int freq = 15;
    }

    // 17.0.6-Alpha1261230_8 T09d：4 档 10/60/180/300 改为 5 档 5/15/30/60/180（与 Python 引擎单一事实来源一致），
    // HF_DEFAULT_FREQ=15；26 项默认表照抄 Python（多数告警每 3 分钟，护盾偏低每 60 秒，
    // 护盾临界/心率异常/导弹锁定/导弹来袭/接近告警每 15 秒）。
    public static final int HF_DEFAULT_FREQ = 15;
    static int hfDefault(String code) {
        if (code == null) return HF_DEFAULT_FREQ;
        switch (code) {
            case "THIRST_LOW": case "HUNGER_LOW": case "HEALTH_LOW": case "OXYGEN_LOW":
            case "HYDROGEN_LOW": case "QUANTUM_LOW": case "BODY_TEMP_HIGH": case "BODY_TEMP_LOW":
            case "HYDROGEN_ETA_LOW": case "THIRST_ETA_LOW": case "HUNGER_ETA_LOW":
            case "RADR": case "RADR_CRITICAL": case "HIT": case "HIT_CRITICAL":
            case "PROX_CRITICAL": case "CABIN_COLD": case "SHIELD_ALERT":
            case "WEAPON_ALERT": case "ENGINE_ALERT":
                return 180;
            case "SHIELD_LOW":
                return 60;
            default:
                return HF_DEFAULT_FREQ; // SHIELD_CRITICAL / HEART_RATE_ABNORMAL / MISL / MISL_CRITICAL / PROX
        }
    }
    // 17.0.6-Alpha1261230_8 T09d：重复间隔 5 档 5/15/30/60/180 秒；+/- 循环顺序对应新表。
    public static final int[] HF_CHOICES = new int[]{ 5, 15, 30, 60, 180};
    public static final int[] HF_UP_ORDER = new int[]{180, 60, 30, 15,  5};

    public boolean hasServerState = false;
    // 17.0.6-Alpha1261230_8 T09a：/api/voice/state 根字段：queue（等待播报文本 ≤3 条，已播报的不在其中）、
    // current（正在播报文本或 ""）、testText（星桥下发的统一试听全文，POST /api/voice/test 空文本时引擎同样用它）。
    public final List<String> queue = new ArrayList<>();
    public String current = "";
    public String testText = "";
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
    public int alertFrequency = 15, cooldownSeconds = 5, shieldCriticalPct = 15, hydrogenFuelLowPct = 25,
            quantumFuelLowPct = 20, thirstLowPct = 50, hungerLowPct = 25, countermeasureLowCount = 2;
    public final Map<String, Boolean> alerts = new LinkedHashMap<>();

    public boolean aiConfigured = false;
    public String aiHint = "";
    public String aiBase = "https://api.deepseek.com";
    public String aiModel = "deepseek-flash";

    public final List<Option> voices = new ArrayList<>();
    public final List<Option> fx = new ArrayList<>();
    public final List<AlertDef> alertsMeta = new ArrayList<>();
    public final List<Preset> presets = new ArrayList<>();
    public final List<Tune> tuning = new ArrayList<>();
    public final List<HfAlert> hfAlerts = new ArrayList<>();

    public VoiceState() {
        seedDefaults();
    }

    /** Defaults mirror the web cockpit's VOICE_*_DEFAULT tables and the bundled engine config. */
    public void seedDefaults() {
        if (voices.isEmpty() && !hasServerState) {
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
            alert("enable_ship_self_check", "飞船自检", "上电飞船系统自检");
            alert("enable_shield_alerts", "护盾告警", "护盾低电 / 破盾");
            alert("enable_fuel_alerts", "燃料续航", "氢燃料 / 量子燃料");
            alert("enable_quantum_alerts", "量子驱动", "跃迁 / 故障提醒");
            alert("enable_vitals_alerts", "生命体征", "血量 / 血氧 / 过载");
            alert("enable_warning_lights", "告警灯光", "仪表告警 / 导弹");
            alert("enable_countermeasure_alerts", "反制弹药", "诱饵 / 干扰弹余量");
            alert("enable_cabin_env_alerts", "舱内环境", "离舰 / 出舱 / 起火");
            alert("enable_boarding_alerts", "登船播报", "进入飞船内部 / 维生状态");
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
        if (hfAlerts.isEmpty()) {
            hf("THIRST_LOW", "水分低", "THIRST LOW");
            hf("HUNGER_LOW", "饥饿度低", "HUNGER LOW");
            hf("HEALTH_LOW", "生命值低", "HEALTH LOW");
            hf("OXYGEN_LOW", "血氧低", "OXYGEN LOW");
            hf("SHIELD_LOW", "护盾偏低", "SHIELD LOW");
            hf("SHIELD_CRITICAL", "护盾临界", "SHIELD CRITICAL");
            hf("HYDROGEN_LOW", "氢燃料低", "HYDROGEN LOW");
            hf("QUANTUM_LOW", "量子燃料低", "QUANTUM LOW");
            hf("BODY_TEMP_HIGH", "体温过高", "BODY TEMP HIGH");
            hf("BODY_TEMP_LOW", "体温过低", "BODY TEMP LOW");
            hf("HEART_RATE_ABNORMAL", "心率异常", "HEART RATE");
            hf("HYDROGEN_ETA_LOW", "氢燃料续航低", "HYDROGEN ETA LOW");
            // 17.0.6Sigma-r10：可持续重复的告警灯与续航告警同样开放逐项频率
            hf("THIRST_ETA_LOW", "水分续航低", "THIRST ETA LOW");
            hf("HUNGER_ETA_LOW", "饱食续航低", "HUNGER ETA LOW");
            hf("RADR", "雷达被探测", "RADAR DETECTED");
            hf("RADR_CRITICAL", "火控雷达锁定", "RADAR LOCK");
            hf("MISL", "导弹锁定", "MISSILE LOCK");
            hf("MISL_CRITICAL", "导弹来袭", "MISSILE");
            hf("HIT", "被击中", "HIT");
            hf("HIT_CRITICAL", "严重中弹", "HIT CRITICAL");
            hf("PROX", "接近告警", "PROXIMITY");
            hf("PROX_CRITICAL", "碰撞告警", "PROXIMITY CRITICAL");
            // 17.0.6：默认顺序与 EXE / 星桥一致（舱内环境异常位于第 3 页，护盾/武器/引擎告警收尾）。
            hf("CABIN_COLD", "舱内环境异常", "CABIN ENV COLD");
            // R8: three new frequency-controlled HF alerts (codes shared with the Web / bridge).
            hf("SHIELD_ALERT", "护盾告警", "SHIELD ALERT");
            hf("WEAPON_ALERT", "武器告警", "WEAPON ALERT");
            hf("ENGINE_ALERT", "引擎告警", "ENGINE ALERT");
        }
        ensureHfDefaults();
        syncTuning();
    }

    /** 17.0.6-Alpha1261230_8 T09d：全局告警频率与新 5 档共用同一梯次。 */
    static final int[] ALERT_CHOICES = {5,15,30,60,180};
    public static String freqLabel(int v) {
        // 17.0.6-Alpha1261230_8 T09d：新 5 档标签：每 5 秒 / 每 15 秒 / 每 30 秒 / 每 60 秒 / 每 3 分钟。
        switch (v) {
            case 5: case 15: case 30: case 60: return "每 "+v+" 秒";
            case 180: return "每 3 分钟";
            case -1: return "仅提醒一次";
            default: return "跟随冷却";
        }
    }

    public static String hfLabel(int v) {
        // 17.0.6-Alpha1261230_8 T09d：新 5 档标签；非法值回落默认（每 15 秒）。
        switch (v) { case 5: return "每 5 秒"; case 15: return "每 15 秒"; case 30: return "每 30 秒"; case 60: return "每 60 秒"; case 180: return "每 3 分钟"; default: return "每 15 秒"; }
    }

    /** 17.0.6-Alpha1261230_8 T09d：旧 4 档值就近迁移（10→15、60→60、180→180、300→180）；
     *  新 5 档原样保留，其余非法值回落默认（15 秒）。 */
    public static int hfValid(int v) {
        for (int c : HF_CHOICES) if (c == v) return v;
        if (v == 10) return 15;
        if (v == 300) return 180;
        return HF_DEFAULT_FREQ;
    }

    /** 17.0.6-Alpha1261230_8 T09d：全局告警频率旧值就近迁移（与 hfValid 同表；-1 仅提醒一次的语义保留）。 */
    public static int alertFreqMigrate(int v) {
        if (v == -1) return -1;
        return hfValid(v);
    }

    /** r20：全端强制按默认 16 项规范顺序合并播报项目（飞船自检始终位于第 3 项），旧桥接/旧存档缺失项自动补齐。 */
    public void ensureAlertDefaults() {
        String[][] defs = new String[][]{
            {"enable_landing_callouts", "高度防撞", "高度倒数 / 拉起"},
            {"enable_braking_alerts", "刹车减速", "制动距离提醒"},
            {"enable_ship_self_check", "飞船自检", "上电飞船系统自检"},
            {"enable_shield_alerts", "护盾告警", "护盾低电 / 破盾"},
            {"enable_fuel_alerts", "燃料续航", "氢燃料 / 量子燃料"},
            {"enable_quantum_alerts", "量子驱动", "跃迁 / 故障提醒"},
            {"enable_vitals_alerts", "生命体征", "血量 / 血氧 / 过载"},
            {"enable_warning_lights", "告警灯光", "仪表告警 / 导弹"},
            {"enable_countermeasure_alerts", "反制弹药", "诱饵 / 干扰弹余量"},
            {"enable_cabin_env_alerts", "舱内环境", "离舰 / 出舱 / 起火"},
            {"enable_boarding_alerts", "登船播报", "进入飞船内部 / 维生状态"},
            {"enable_weapon_self_check", "武器自检", "上电武器组自检"},
            {"enable_contract_alerts", "任务合约", "任务 / 赏金 / 进账"},
            {"enable_ship_state_alerts", "飞船状态", "起落架 / 大气 / 模式"},
            {"enable_traffic_easter_egg", "安全彩蛋", "交通委彩蛋播报"},
            {"enable_gear_check", "装备检查", "补给 / 弹药 / 装备"}
        };
        java.util.LinkedHashMap<String, AlertDef> old = new java.util.LinkedHashMap<>();
        for (AlertDef a : alertsMeta) if (a != null && a.key != null && !a.key.isEmpty()) old.put(a.key, a);
        alertsMeta.clear();
        for (String[] d : defs) {
            AlertDef a = old.get(d[0]);
            if (a == null) { a = new AlertDef(); a.key = d[0]; a.label = d[1]; a.sub = d[2]; a.enabled = true; }
            if (!alerts.containsKey(a.key)) alerts.put(a.key, a.enabled);
            alertsMeta.add(a);
        }
    }

    private void hf(String code, String label, String sub) {
        HfAlert h = new HfAlert();
        h.code = code; h.label = label; h.sub = sub;
        h.freq = hfDefault(code);
        h.display = hfLabel(h.freq);
        hfAlerts.add(h);
    }

    /** R8: old bridges / saved metadata may lack the three new alerts — add them locally. */
    public void ensureHfDefaults() {
        String[][] extra = {
                {"SHIELD_ALERT", "护盾告警", "SHIELD ALERT"},
                {"WEAPON_ALERT", "武器告警", "WEAPON ALERT"},
                {"ENGINE_ALERT", "引擎告警", "ENGINE ALERT"}};
        for (String[] e : extra) if (findHf(e[0]) == null) hf(e[0], e[1], e[2]);
    }

    public HfAlert findHf(String code) {
        for (HfAlert h : hfAlerts) if (h.code.equals(code)) return h;
        return null;
    }

    public void setHfFreq(String code, int freq) {
        HfAlert h = findHf(code);
        if (h == null) return;
        h.freq = hfValid(freq);
        h.display = hfLabel(h.freq);
    }

    public void normalizeSettings() {
        language = "en".equals(language) ? "en" : "zh";
        langLabel = "en".equals(language) ? "English" : "中文";
        for (HfAlert h : hfAlerts) { h.freq = hfValid(h.freq); h.display = hfLabel(h.freq); }
        voiceRate=Math.max(110,Math.min(280,voiceRate));
        volume=Math.max(0,Math.min(100,volume));
    }

    public static String tuneDisplay(Tune t) {
        if (t == null) return "";
        if ("alert_frequency".equals(t.key)) return freqLabel(t.value);
        return t.value + (t.unit == null ? "" : t.unit);
    }

    private static Tune tune(String key, String label, String sub, String unit, int value, int min, int max, int step, int[] choices) {
        Tune t = new Tune();
        t.key = key; t.label = label; t.sub = sub; t.unit = unit == null ? "" : unit;
        t.value = value; t.min = min; t.max = max; t.step = step; t.choices = choices;
        t.locked = false; t.display = tuneDisplay(t);
        return t;
    }

    public void syncTuning() {
        tuning.clear();
        Tune vol = tune("volume", "音量", "VOLUME", "%", volume, 0, 100, 5, null);
        vol.locked = false;
        tuning.add(tune("voice_rate", "语速", "VOICE RATE", "", voiceRate, 110, 280, 10, null));
        tuning.add(vol);
        // 17.0.6-Alpha1261230_8 T09d：告警频率值域与新 5 档对齐（-1 仅提醒一次，上限 180 秒）。
        tuning.add(tune("alert_frequency", "告警频率", "ALERT RATE", "", alertFrequency, -1, 180, 1, ALERT_CHOICES));
        tuning.add(tune("cooldown_seconds", "防刷屏冷却", "ANTI-SPAM COOLDOWN", "s", cooldownSeconds, 1, 30, 1, null));
        tuning.add(tune("shield_critical_pct", "护盾危险阈值", "SHIELD CRITICAL", "%", shieldCriticalPct, 5, 50, 5, null));
        tuning.add(tune("hydrogen_fuel_low_pct", "氢燃料低量", "HYDROGEN LOW", "%", hydrogenFuelLowPct, 5, 60, 5, null));
        tuning.add(tune("quantum_fuel_low_pct", "量子燃料低量", "QUANTUM LOW", "%", quantumFuelLowPct, 5, 50, 5, null));
        tuning.add(tune("thirst_low_pct", "水分提醒阈值", "THIRST LOW", "%", thirstLowPct, 5, 60, 5, null));
        tuning.add(tune("hunger_low_pct", "饥饿提醒阈值", "HUNGER LOW", "%", hungerLowPct, 5, 60, 5, null));
        tuning.add(tune("countermeasure_low_count", "诱饵余量提醒", "COUNTERMEASURE LOW", "发", countermeasureLowCount, 1, 10, 1, null));
    }

    public Tune findTune(String key) {
        for (Tune t : tuning) if (t.key.equals(key)) return t;
        syncTuning();
        for (Tune t : tuning) if (t.key.equals(key)) return t;
        return null;
    }

    public void applyTune(String key, int value) {
        Tune spec=findTune(key);
        if(spec==null)return;
        value=Math.max(spec.min,Math.min(spec.max,value));
        if ("volume".equals(key)) volume = value;
        else if ("voice_rate".equals(key)) voiceRate = value;
        else if ("alert_frequency".equals(key)) alertFrequency = value;
        else if ("cooldown_seconds".equals(key)) cooldownSeconds = value;
        else if ("shield_critical_pct".equals(key)) shieldCriticalPct = value;
        else if ("hydrogen_fuel_low_pct".equals(key)) hydrogenFuelLowPct = value;
        else if ("quantum_fuel_low_pct".equals(key)) quantumFuelLowPct = value;
        else if ("thirst_low_pct".equals(key)) thirstLowPct = value;
        else if ("hunger_low_pct".equals(key)) hungerLowPct = value;
        else if ("countermeasure_low_count".equals(key)) countermeasureLowCount = value;
        normalizeSettings();
        syncTuning();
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
        ensureHfDefaults();
        if (tuning.isEmpty()) syncTuning();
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
