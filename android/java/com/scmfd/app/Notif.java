package com.fuyoo.starbox;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/**
 * Notification model for the cockpit notification bar: the type registry (with the default on/off
 * state of each type), the items themselves, and the change detector that turns telemetry deltas
 * into notifications. Only types the pilot has enabled are produced.
 */
public final class Notif {
    private Notif() {}

    // ------------------------------------------------------------------ items
    public static final int LV_INFO = 0, LV_GOOD = 1, LV_WARN = 2, LV_DANGER = 3;

    public static final class Item {
        public final String type, text;
        public final long at;
        public final int level;
        public Item(String type, String text, long at, int level) {
            this.type = type; this.text = text; this.at = at; this.level = level;
        }
    }

    // ------------------------------------------------------------------ types
    public static final class Type {
        public final String id, cn, en;
        public final boolean defOn;
        Type(String id, String cn, String en, boolean defOn) {
            this.id = id; this.cn = cn; this.en = en; this.defOn = defOn;
        }
    }

    /** Every notification type the app can raise. The default-on set is deliberately small and quiet. */
    public static final Type[] TYPES = {
            new Type("contract_accept", "合约接取", "CONTRACT ACCEPTED", true),
            new Type("contract_done", "合约完成", "CONTRACT COMPLETE", true),
            new Type("contract_obj", "合约目标更新", "OBJECTIVE UPDATE", false),
            new Type("power_main", "主电源开关", "MAIN POWER", true),
            new Type("power_part", "组件电源开关", "COMPONENT POWER", false),
            new Type("gear", "起落架收放", "LANDING GEAR", true),
            new Type("wing", "机翼变形", "WING TRANSFORM", true),
            new Type("landed", "着陆 / 离地", "TOUCHDOWN", true),
            new Type("mode", "主模式切换", "MASTER MODE", true),
            new Type("opmode", "作业模式切换", "OPERATOR MODE", false),
            new Type("shield_break", "护盾破碎", "SHIELD DOWN", true),
            new Type("shield_low", "护盾告急", "SHIELD LOW", false),
            new Type("warn_major", "系统严重警告", "MAJOR FAULT", true),
            new Type("missile", "导弹来袭", "MISSILE WARNING", true),
            new Type("hit", "被击中", "INCOMING HIT", false),
            new Type("prox", "接近告警", "PROXIMITY", false),
            new Type("armistice_in", "进入停火区", "ARMISTICE ENTERED", true),
            new Type("armistice_out", "离开停火区", "ARMISTICE LEFT", true),
            new Type("quantum_enter", "进入量子", "QUANTUM TRAVEL", true),
            new Type("quantum_dest", "目的地设立", "DESTINATION SET", true),
            new Type("quantum_arrive", "到达目的地", "ARRIVED", true),
            new Type("doors", "舱门开关", "DOORS", false),
            new Type("lights", "船灯开关", "LIGHTS", false),
            new Type("nv", "夜视开关", "NIGHT VISION", false),
            new Type("seat", "上下驾驶位", "SEAT", true),
            new Type("ship", "飞船切换", "SHIP CHANGED", true),
            new Type("actor", "角色事件", "ACTOR EVENT", true),
    };

    public static Type type(String id) {
        for (Type t : TYPES) if (t.id.equals(id)) return t;
        return null;
    }

    public static boolean defaultOn(String id) {
        Type t = type(id);
        return t != null && t.defOn;
    }

    /** Enabled ids as stored in preferences; null / empty means "use the defaults". */
    public static Set<String> defaults() {
        Set<String> s = new java.util.HashSet<>();
        for (Type t : TYPES) if (t.defOn) s.add(t.id);
        return s;
    }

    // ------------------------------------------------------------------ engine
    private static void add(List<Item> out, Set<String> on, String id, String text, long now, int level) {
        boolean enabled = on == null ? defaultOn(id) : on.contains(id);
        if (!enabled) return;
        out.add(new Item(id, text, now, level));
    }

    private static boolean eq(String a, String b) {
        return a == null ? b == null : a.equals(b);
    }

    private static String strip(String raw) {
        if (raw == null) return "";
        int i = raw.lastIndexOf("_STATE_");
        return i >= 0 ? raw.substring(i + 7) : raw;
    }

    private static boolean isMajor(String v) { return v != null && v.contains("MAJOR"); }
    private static boolean isLit(String v) { return v != null && (v.contains("MAJOR") || v.contains("MINOR")); }

    /**
     * Compare two consecutive telemetry snapshots and append every notification that the change
     * justifies. `p` may be null (first frame) — nothing is raised then, so the bar never floods
     * on connect.
     */
    public static void diff(Snapshot p, Snapshot c, Set<String> on, List<Item> out, long now) {
        if (c == null || !c.hasFrame) return;
        if (p == null || !p.hasFrame) return;

        // ---- ship / seat
        if (!eq(p.shipClass, c.shipClass) && c.shipClass != null && !c.shipClass.isEmpty()) {
            String n = c.shipName == null || c.shipName.isEmpty() ? c.shipClass : c.shipName.replace("\n", " ");
            add(out, on, "ship", Lang.f("飞船已切换：{0}", n), now, LV_INFO);
        }
        if (p.seated() != c.seated()) {
            add(out, on, "seat", c.seated() ? "已进入驾驶位" : "已离开驾驶位", now, LV_INFO);
        }

        // ---- contract
        if (c.contractTitle != null && !c.contractTitle.isEmpty()) {
            boolean newContract = (!c.contractId.isEmpty() || !p.contractId.isEmpty())
                    ? !eq(p.contractId, c.contractId)
                    : !eq(p.contractTitle, c.contractTitle);
            if (newContract) add(out, on, "contract_accept", Lang.f("已接取合约：{0}", c.contractTitle), now, LV_GOOD);
            if (c.contractObjTotal > 0 && c.contractObjDone >= c.contractObjTotal
                    && (p.contractObjTotal == 0 || p.contractObjDone < p.contractObjTotal)) {
                add(out, on, "contract_done", Lang.f("合约完成：{0}", c.contractTitle), now, LV_GOOD);
            }
            if (!c.contractObj.isEmpty() && !p.contractObj.isEmpty() && !eq(p.contractObj, c.contractObj)) {
                add(out, on, "contract_obj", Lang.f("合约目标更新：{0}", c.contractObj), now, LV_INFO);
            }
        }

        // ---- power
        if (p.hasPower && c.hasPower) {
            if (p.pwPwr != c.pwPwr) {
                add(out, on, "power_main", c.pwPwr ? "主电源已开启" : "主电源已关闭", now, c.pwPwr ? LV_GOOD : LV_WARN);
            }
            String[] names = {"武器", "推进", "护盾", "冷却器", "生命维持", "重力发生器", "传感器", "护盾发射器"};
            boolean[] a = {p.pwWpn, p.pwThr, p.pwShld, p.pwCool, p.pwLife, p.pwGrav, p.pwRadr, p.pwEmit};
            boolean[] b = {c.pwWpn, c.pwThr, c.pwShld, c.pwCool, c.pwLife, c.pwGrav, c.pwRadr, c.pwEmit};
            for (int i = 0; i < names.length; i++) {
                if (a[i] != b[i]) add(out, on, "power_part", Lang.f(b[i] ? "{0}已开启" : "{0}已关闭", Lang.t(names[i])), now, b[i] ? LV_INFO : LV_WARN);
            }
        }

        // ---- flight state
        String pg = strip(p.gear), cg = strip(c.gear);
        if (!eq(pg, cg) && ("DEPLOYED".equals(cg) || "RETRACTED".equals(cg))) {
            add(out, on, "gear", "DEPLOYED".equals(cg) ? "起落架已放下" : "起落架已收起", now, LV_INFO);
        }
        if (p.hasTransform && c.hasTransform) {
            String pt = strip(p.transform), ct = strip(c.transform);
            if (!eq(pt, ct) && ("DEPLOYED".equals(ct) || "RETRACTED".equals(ct))) {
                add(out, on, "wing", "DEPLOYED".equals(ct) ? "机翼已展开" : "机翼已收起", now, LV_INFO);
            }
        }
        if (p.isLanded != c.isLanded) {
            add(out, on, "landed", c.isLanded ? "已着陆" : "已离地", now, LV_INFO);
        }
        if (!eq(p.masterMode, c.masterMode) && c.masterMode != null && !c.masterMode.isEmpty()) {
            add(out, on, "mode", Lang.f("模式已切换：{0}", Lang.t(masterCn(c.masterMode))), now, LV_INFO);
        }
        if (!eq(p.operatorMode, c.operatorMode) && c.operatorMode != null && !c.operatorMode.isEmpty()) {
            add(out, on, "opmode", Lang.f("作业模式：{0}", Lang.t(opCn(c.operatorMode))), now, LV_INFO);
        }

        // ---- shields
        if (c.hasShield && p.hasShield) {
            if (!p.shieldBroken() && c.shieldBroken()) add(out, on, "shield_break", "护盾已破碎", now, LV_DANGER);
            else if (c.shieldLevel < 0.3f && p.shieldLevel >= 0.3f) add(out, on, "shield_low", "护盾告急", now, LV_WARN);
        }

        // ---- warnings
        String[] keys = {"pwr", "wpn", "thr", "shld", "cool", "qdrv", "radr"};
        String[] labels = {"电力", "武器", "推进", "护盾", "冷却", "量子引擎", "雷达"};
        for (int i = 0; i < keys.length; i++) {
            if (!isMajor(p.annRaw(keys[i])) && isMajor(c.annRaw(keys[i]))) {
                add(out, on, "warn_major", Lang.f("警告：{0}系统故障", Lang.t(labels[i])), now, LV_DANGER);
            }
        }
        if (!isLit(p.annRaw("misl")) && isLit(c.annRaw("misl"))) add(out, on, "missile", "导弹来袭", now, LV_DANGER);
        if (!isLit(p.annRaw("hit")) && isLit(c.annRaw("hit"))) add(out, on, "hit", "被击中", now, LV_WARN);
        if (!isLit(p.annRaw("prox")) && isLit(c.annRaw("prox"))) add(out, on, "prox", "接近告警", now, LV_WARN);

        // ---- armistice
        if (p.hasActor && c.hasActor && p.armistice != c.armistice) {
            add(out, on, c.armistice ? "armistice_in" : "armistice_out",
                    c.armistice ? "已进入停火区" : "已离开停火区", now, LV_INFO);
        }

        // ---- quantum
        if (p.hasQuantum && c.hasQuantum) {
            String pq = strip(p.qState), cq = strip(c.qState);
            if (!"TRAVELING".equals(pq) && "TRAVELING".equals(cq)) add(out, on, "quantum_enter", "已进入量子", now, LV_INFO);
            if (!eq(p.qDest, c.qDest) && c.qDest != null && !c.qDest.isEmpty()) {
                add(out, on, "quantum_dest", Lang.f("目的地已设立：{0}", c.qDest), now, LV_INFO);
            }
            if ("TRAVELING".equals(pq) && !"TRAVELING".equals(cq) && c.qDest != null && !c.qDest.isEmpty()) {
                add(out, on, "quantum_arrive", Lang.f("到达 {0}", c.qDest), now, LV_GOOD);
            }
        }

        // ---- doors / lights / night vision
        if (p.hasDoors && c.hasDoors) {
            String po = strip(p.doorOpen), co = strip(c.doorOpen);
            if (!eq(po, co) && ("OPENED".equals(co) || "CLOSED".equals(co))) {
                add(out, on, "doors", "OPENED".equals(co) ? "舱门已打开" : "舱门已关闭", now, LV_INFO);
            }
        }
        if (p.hasLights && c.hasLights && p.lightsOn != c.lightsOn) {
            add(out, on, "lights", c.lightsOn ? "船灯已开启" : "船灯已关闭", now, LV_INFO);
        }
        if (p.hasSettings && c.hasSettings && p.nightVision != c.nightVision) {
            add(out, on, "nv", c.nightVision ? "夜视已开启" : "夜视已关闭", now, LV_INFO);
        }

        // ---- discrete actor events
        for (String e : c.events) {
            if (p.events.contains(e)) continue;
            String txt = actorCn(e);
            if (txt != null) add(out, on, "actor", txt, now, LV_WARN);
        }
    }

    // ------------------------------------------------------------------ labels
    private static String actorCn(String e) {
        if (e == null) return null;
        if (e.contains("DEAD")) return "角色已死亡";
        if (e.contains("RESPAWN")) return "角色已重生";
        if (e.contains("DOWNED")) return "角色已倒地";
        if (e.contains("SPAWN")) return "角色已进入世界";
        return null;
    }

    public static String masterCn(String m) {
        if (m == null || m.isEmpty()) return "—";
        if (m.contains("SCM")) return "战斗";
        if (m.contains("NAV")) return "巡航";
        if (m.contains("STEALTH")) return "隐身";
        return strip(m);
    }

    public static String opCn(String m) {
        if (m == null || m.isEmpty()) return "—";
        String s = m.replace("ACTOR_OPERATOR_MODE_", "");
        switch (s) {
            case "INACTIVE": return "待机";
            case "FLIGHT": return "飞行";
            case "COMBAT": return "炮术";
            case "TURRET": return "炮塔";
            case "MISSILE": return "导弹";
            case "SCANNING": return "扫描";
            case "MINING": return "采矿";
            case "QUANTUM_NAVIGATION": return "量子导航";
            case "REFUEL": return "加油";
            case "SALVAGE": return "回收";
            default: return s;
        }
    }

    public static String clock(long at) {
        java.util.Calendar c = java.util.Calendar.getInstance();
        c.setTimeInMillis(at);
        return String.format(Locale.US, "%02d:%02d:%02d",
                c.get(java.util.Calendar.HOUR_OF_DAY), c.get(java.util.Calendar.MINUTE), c.get(java.util.Calendar.SECOND));
    }

    /** Convenience for callers that only want the newest item. */
    public static Item newest(List<Item> items) {
        return items == null || items.isEmpty() ? null : items.get(items.size() - 1);
    }

    public static List<Item> empty() { return new ArrayList<>(); }
}
