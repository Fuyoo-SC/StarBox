package com.fuyoo.starbox;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.ArrayList;
import java.util.List;

/**
 * StarBox 17.0.6Beta — 小队远程信息共享：本机桥接推送的 squad / squad_event 载荷解析。
 * 只解析协议 docs/squad-protocol.md 冻结的字段，全部容错（缺字段 = null/空，不抛异常）。
 */
public final class SquadState {
    private SquadState() {}

    public static final int MAX_MEMBERS = 8;

    public static final class Ship {
        public String name = "", className = "", maker = "", type = "";
        public boolean hasHealth = false, hasShield = false, landed = false;
        public float health = -1f, shield = -1f;
        /** flight mode: "SCM" / "NAV" / "STEALTH" / "" — NAV (quantum travel) suppresses shield alerts */
        public String mode = "";
        public String qState = "", qDest = "";
        public boolean hasEta = false;
        public float qEta = -1f;

        public boolean hasQuantum() {
            if (qState == null || qState.isEmpty()) return false;
            String u = qState.toUpperCase();
            return u.contains("TRAVEL") || u.contains("SPOOL") || u.contains("CALIB") || u.contains("ALIGN") || hasEta;
        }
    }

    public static final class Vitals {
        public boolean has = false;
        public float health = -1f, oxygen = -1f;
        /** v2 player-condition readings: hunger/thirst = current/max (0..1), drug = intoxication (0..1), rad = raw ambient radiation rate */
        public boolean hasHunger = false, hasThirst = false, hasDrug = false, hasRad = false;
        public float hunger = -1f, thirst = -1f, drug = -1f, rad = -1f;
    }

    public static final class Member {
        public String id = "", name = "", role = "member", transport = "", state = "ok";
        public String locomotion = "", location = "";
        public boolean online = true, stale = false, downed = false, dead = false;
        /** v2 radio flags: false → the member muted their mic / speaker (corner badge on their bar) */
        public boolean micOn = true, speakerOn = true;
        public long updatedAt = 0L;
        public int latencyMs = 0;
        public Ship ship = null;
        public Vitals vitals = null;
    }

    public static final class Room {
        public String roomId = "", roomName = "", hostId = "", selfId = "", transport = "local";
        public int maxMembers = MAX_MEMBERS;
        public long ts = 0L, seq = 0L;
        public List<Member> members = new ArrayList<>();
    }

    public static final class Ev {
        public String type = "", memberId = "", name = "", state = "";
        public long ts = 0L;
    }

    /** v2 对讲机 (squad radio) state reported by the local bridge: GET /api/squad/state → radio. */
    public static final class Radio {
        /** off / vox (保持开启) / ptt (按下说话) */
        public String mode = "off";
        public boolean micOn = true, speakerOn = true;
        /** 0..200 (100 = 100%) */
        public float micVolume = 100f, speakerVolume = 100f;
        public boolean available = true, active = false, transmitting = false;
        public String message = "";
        /** v4 音频设备选择：空串 = 自动（系统默认） */
        public String micDevice = "", speakerDevice = "";
        public String micDeviceName = "", speakerDeviceName = "";
    }

    public static final class Ui {
        public boolean enabled = true;
        public String role = "", invite = "", transport = "local", code = "", error = "";
        public Room room = null;
        public String selfId = "";
        /** transient banner from the bridge (optional) */
        public String notice = "";
        public Radio radio = new Radio();
    }

    public static Radio parseRadio(JSONObject o) {
        Radio r = new Radio();
        if (o == null) return r;
        String m = str(o, "mode");
        if ("vox".equals(m) || "ptt".equals(m) || "off".equals(m)) r.mode = m;
        r.micOn = o.optBoolean("micOn", true);
        r.speakerOn = o.optBoolean("speakerOn", true);
        r.micVolume = clampVol(o.optDouble("micVolume", 100.0));
        r.speakerVolume = clampVol(o.optDouble("speakerVolume", 100.0));
        r.available = o.optBoolean("available", true);
        r.active = o.optBoolean("active", false);
        r.transmitting = o.optBoolean("transmitting", false);
        r.message = str(o, "message");
        r.micDevice = str(o, "micDevice");
        r.speakerDevice = str(o, "speakerDevice");
        r.micDeviceName = str(o, "micDeviceName");
        r.speakerDeviceName = str(o, "speakerDeviceName");
        return r;
    }

    private static float clampVol(double d) {
        if (Double.isNaN(d) || Double.isInfinite(d)) return 100f;
        return (float) Math.max(0.0, Math.min(200.0, d));
    }

    private static String str(JSONObject o, String k) {
        if (o == null || o.isNull(k)) return "";
        String v = o.optString(k, "");
        return v == null ? "" : v.replace("\u0000", "").trim();
    }

    private static float frac(JSONObject o, String k, boolean[] outHas) {
        if (o == null || o.isNull(k)) { outHas[0] = false; return -1f; }
        double d = o.optDouble(k, Double.NaN);
        if (Double.isNaN(d) || Double.isInfinite(d)) { outHas[0] = false; return -1f; }
        outHas[0] = true;
        return (float) Math.max(0.0, Math.min(1.0, d));
    }

    public static Room parseRoom(JSONObject j) {
        if (j == null) return null;
        String type = str(j, "type");
        if (!type.isEmpty() && !"squad.room".equals(type)) return null;
        JSONArray arr = j.optJSONArray("members");
        if (arr == null) return null;
        Room r = new Room();
        r.roomId = str(j, "roomId");
        r.roomName = str(j, "roomName");
        r.hostId = str(j, "hostId");
        r.selfId = str(j, "selfId");
        r.transport = str(j, "transport");
        if (r.transport.isEmpty()) r.transport = "local";
        // 17.0.6Beta adjust：小队人数不设上限 —— maxMembers<=0 表示无上限（保留原值供 UI 判断，不显示 "/8"）
        int mm0 = j.optInt("maxMembers", MAX_MEMBERS);
        r.maxMembers = mm0 <= 0 ? 0 : mm0;
        r.ts = j.optLong("ts", 0L);
        r.seq = j.optLong("seq", 0L);
        for (int i = 0; i < arr.length(); i++) {
            JSONObject m = arr.optJSONObject(i);
            if (m == null) continue;
            Member mm = new Member();
            mm.id = str(m, "id");
            mm.name = str(m, "name");
            if (mm.name.isEmpty()) mm.name = mm.id.length() > 4 ? ("队员-" + mm.id.substring(mm.id.length() - 4)) : "队员";
            mm.role = str(m, "role");
            if (mm.role.isEmpty()) mm.role = "member";
            mm.transport = str(m, "transport");
            mm.state = str(m, "state");
            if (mm.state.isEmpty()) mm.state = "ok";
            mm.locomotion = str(m, "locomotion");
            mm.location = str(m, "location");
            mm.online = m.optBoolean("online", true);
            mm.stale = m.optBoolean("stale", false);
            mm.downed = m.optBoolean("downed", false);
            mm.dead = m.optBoolean("dead", false);
            mm.updatedAt = m.optLong("updatedAt", 0L);
            mm.latencyMs = m.optInt("latencyMs", 0);
            mm.micOn = m.optBoolean("micOn", true);
            mm.speakerOn = m.optBoolean("speakerOn", true);
            JSONObject so = m.optJSONObject("ship");
            if (so != null) {
                Ship sh = new Ship();
                sh.name = str(so, "name");
                sh.className = str(so, "className");
                sh.maker = str(so, "maker");
                sh.type = str(so, "type");
                boolean[] hh = new boolean[1];
                sh.health = frac(so, "health", hh); sh.hasHealth = hh[0];
                sh.shield = frac(so, "shield", hh); sh.hasShield = hh[0];
                sh.landed = so.optBoolean("landed", false);
                sh.mode = str(so, "mode").toUpperCase(java.util.Locale.US);
                JSONObject q = so.optJSONObject("quantum");
                if (q != null) {
                    sh.qState = str(q, "state");
                    sh.qDest = str(q, "dest");
                    if (!q.isNull("etaSeconds")) {
                        double d = q.optDouble("etaSeconds", Double.NaN);
                        if (!Double.isNaN(d) && !Double.isInfinite(d) && d >= 0) { sh.hasEta = true; sh.qEta = (float) d; }
                    }
                }
                mm.ship = sh;
            }
            JSONObject vo = m.optJSONObject("vitals");
            if (vo != null) {
                Vitals v = new Vitals();
                boolean[] hh = new boolean[1];
                v.health = frac(vo, "health", hh); if (hh[0]) v.has = true;
                v.oxygen = frac(vo, "oxygen", hh); if (hh[0]) v.has = true;
                v.hunger = frac(vo, "hunger", hh); v.hasHunger = hh[0];
                v.thirst = frac(vo, "thirst", hh); v.hasThirst = hh[0];
                v.drug = frac(vo, "drug", hh); v.hasDrug = hh[0];
                if (!vo.isNull("radiation")) {
                    double rd = vo.optDouble("radiation", Double.NaN);
                    if (!Double.isNaN(rd) && !Double.isInfinite(rd) && rd >= 0) { v.hasRad = true; v.rad = (float) rd; }
                }
                mm.vitals = v;
            }
            r.members.add(mm);
        }
        return r;
    }

    public static Ev parseEvent(JSONObject j) {
        if (j == null) return null;
        String type = str(j, "type");
        if (type.isEmpty() || "squad.room".equals(type)) return null;
        Ev e = new Ev();
        e.type = type;
        e.memberId = str(j, "memberId");
        e.name = str(j, "name");
        e.state = str(j, "state");
        e.ts = j.optLong("ts", 0L);
        return e;
    }

    public static Ui parseState(JSONObject j) {
        Ui u = new Ui();
        if (j == null) { u.enabled = false; u.error = "bridge"; return u; }
        u.enabled = j.optBoolean("enabled", true);
        u.role = str(j, "role");
        u.invite = str(j, "invite");
        u.transport = str(j, "transport");
        if (u.transport.isEmpty()) u.transport = "local";
        u.code = str(j, "code");
        u.error = str(j, "error");
        u.selfId = str(j, "selfId");
        JSONObject rd = j.optJSONObject("radio");
        if (rd != null) u.radio = parseRadio(rd);
        JSONObject ro = j.optJSONObject("room");
        if (ro != null) {
            Room r = parseRoom(ro);
            if (r != null) {
                u.room = r;
                if (u.selfId.isEmpty()) u.selfId = r.selfId;
            }
        }
        if (u.room != null && u.role.isEmpty()) {
            u.role = (!u.selfId.isEmpty() && u.selfId.equals(u.room.hostId)) ? "host" : "member";
        }
        return u;
    }

    /** True when the member's ship is in NAV (cruise / quantum) mode — shields are down and must not alert. */
    public static boolean isNav(Member m) {
        return m != null && m.ship != null && "NAV".equalsIgnoreCase(m.ship.mode);
    }

    /**
     * v2 二级面板「玩家异常状态」chips: each entry = {text, level} where level ∈ orange / yellow / red.
     * Thresholds follow the backend contract (docs/squad-v2-contract.md): hunger & thirst &lt; 50 %,
     * drug concentration &gt; 20 %, ambient radiation &gt; 0.1 (same threshold as fast_alerts.py).
     */
    public static List<String[]> abnormalChips(Member m) {
        List<String[]> out = new ArrayList<>();
        if (m == null || m.vitals == null) return out;
        Vitals v = m.vitals;
        int pct;
        if (v.hasHunger && v.hunger >= 0f && v.hunger < 0.5f) {
            pct = Math.round(v.hunger * 100f);
            out.add(new String[]{Lang.t("饥饿") + " " + pct + "%", "orange"});
        }
        if (v.hasThirst && v.thirst >= 0f && v.thirst < 0.5f) {
            pct = Math.round(v.thirst * 100f);
            out.add(new String[]{Lang.t("水分") + " " + pct + "%", "orange"});
        }
        if (v.hasDrug && v.drug > 0.20f) {
            pct = Math.round(v.drug * 100f);
            out.add(new String[]{Lang.t("血药浓度") + " " + pct + "%", "yellow"});
        }
        if (v.hasRad && v.rad > 0.1f) {
            out.add(new String[]{Lang.t("辐射") + " " + Lang.t("过高") + " " + String.format(java.util.Locale.US, "%.2f", v.rad), "red"});
        }
        return out;
    }

    /** Display state shared with the Web cockpit: offline / stale / dead / downed / critical / hurt / ok. */
    public static String dispState(Member m) {
        if (m == null) return "offline";
        if (!m.online) return "offline";
        String s = m.state;
        if (s == null || s.isEmpty()) s = m.dead ? "dead" : (m.downed ? "downed" : "ok");
        if (("ok".equals(s) || "hurt".equals(s)) && m.stale) return "stale";
        return s;
    }
}