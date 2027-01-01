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
        /** v12: quantum travel extras derived by the bridge (remaining distance / spool / calibration). */
        public boolean hasRemainingDistance = false;
        public double remainingDistanceM = 0.0;
        public boolean hasSpool = false, hasCalibration = false;
        public float spoolRatio = -1f, calibrationRatio = -1f;
        /**
         * 17.0.6-Alpha1261230_8 T11/T13：星桥契约 ship.quantum.from / to 原始端点
         * （{system,x,y,z,name}|null）。保留原始 JSON（同本机 Snapshot.qFrom/qTo 口径），
         * 由 StarMap.parseQtPoint 防御式解析后替换跃迁线的推断起终点。
         */
        public JSONObject qFrom = null, qTo = null;
        /** T11/T13：成员前两次跃迁历史（ship.routeHistory，最新在前，≤2，原始 JSON；StarMap 解析绘制成员历史线）。 */
        public final List<JSONObject> routeHistory = new ArrayList<>();
        /** v12: compact ship component states (power / flight / alerts / doors). */
        public Components components = null;

        public boolean hasQuantum() {
            if (qState == null || qState.isEmpty()) return false;
            String u = qState.toUpperCase(java.util.Locale.US);
            // The common QUANTUM_TRAVEL_STATE_ prefix alone never indicates transit.
            if (u.startsWith("QUANTUM_TRAVEL_STATE_")) u = u.substring("QUANTUM_TRAVEL_STATE_".length());
            return "TRAVELING".equals(u) || "TRAVELLING".equals(u) || "TRAVEL".equals(u)
                    || "JUMP".equals(u) || "JUMPING".equals(u);
        }
    }

    /** Compact per-vehicle component state from ship.components (nullable fields = unknown). */
    public static final class Components {
        public Power power = null;
        public Flight flight = null;
        public Alerts alerts = null;
        public Doors doors = null;
    }

    public static final class Power {
        public Boolean powerplants, engines, weapons, coolers, lifeSupport,
                gravityGenerators, sensors, shieldGenerators, shieldEmitters;
    }

    public static final class Flight {
        public Boolean landed;
        public String gear = "", vtol = "", transformation = "";
    }

    public static final class Alerts {
        public String pwr = "", wpn = "", thr = "", shld = "", cool = "",
                qdrv = "", radr = "", prox = "", hit = "", misl = "";
    }

    public static final class Doors {
        public String open = "", lock = "";
    }

    public static final class Vitals {
        public boolean has = false;
        public float health = -1f, oxygen = -1f;
        /** v2 player-condition readings: hunger/thirst = current/max (0..1), drug = official 0..3 level normalised to 0..1, rad = raw ambient radiation rate */
        public boolean hasHunger = false, hasThirst = false, hasDrug = false, hasRad = false;
        public float hunger = -1f, thirst = -1f, drug = -1f, rad = -1f;
        // v11：玩家模式页各项信息（成员二级菜单用）
        public boolean hasDrugLevel = false, hasHeart = false, hasBodyTemp = false, hasGravity = false,
                hasPressure = false, hasExternalTemp = false, hasBreathable = false;
        public float drugLevel = -1f, heartRate = -1f, bodyTemp = -1f, gravity = -1f, pressure = -1f, externalTemp = -1f;
        public boolean breathable = false;
        /** Official 0..3 intoxication level (0 sober … 3 overdose), -1 when unknown. */
        public int drugLevelInt() {
            if (hasDrugLevel && drugLevel >= 0f) return Math.max(0, Math.min(3, Math.round(drugLevel)));
            if (hasDrug && drug >= 0f) return Math.max(0, Math.min(3, Math.round(drug * 3f)));
            return -1;
        }
    }
    /** v11：成员星盒处于玩家模式（未驾驶任何载具，后端 ship 为 null）。 */
    public static boolean isPlayerMode(Member m) { return m == null || m.ship == null; }

    public static final class Member {
        public String id = "", name = "", role = "member", transport = "", state = "ok";
        public String locomotion = "", location = "";
        public String[] locationPath=new String[0];
        public long locationAt;
        /** 17.0.6：星桥 mapFix（每 2s 一次的星图定位）解析结果 —— exact 时 nodeId 是星桥已解析好的目录节点 id，
         *  星图 at() 优先用它（比本地按 locationPath 文本解析更准，避免成员被解析到恒星/错误节点）。 */
        public String mapFixNodeId = "";
        public boolean mapFixExact = false;
        public long mapFixTs = 0L;
        /** 17.0.6-Alpha1261231_2 #10：kind=route —— 星桥沿「出发地 → 目的地」按剩余距离推算的点（跃迁途中 / 中断点），
         *  wx/wy/wz 为米制坐标；有它时成员画在跃迁线上而不是恒星 / 出发地上。 */
        public boolean mapFixRoute = false;
        public double mapFixWx, mapFixWy, mapFixWz;
        public float mapFixProgress;
        public boolean mapFixInterrupted;
        public String mapFixDestName = "";
        public boolean livePlace(long time) {
            return online && !stale && locationAt>0 && time-locationAt>=-5000 && time-locationAt<15000;
        }
        public String place() { return location.isEmpty()?locationPath.length==0?"位置未知":locationPath[locationPath.length-1]:location; }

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
        public int maxMembers = MAX_MEMBERS, protocol=0;
        public String epoch="",connection="";
        public List<Rescue> rescues=new ArrayList<>();
        /** 共享标记（每成员最多 1 个）；旧快照缺 markers 字段时保持空列表。 */
        public List<Marker> markers=new ArrayList<>();
        /** True only when the snapshot actually carried a markers array (even if empty). */
        public boolean markersKnown=false;
        public Member member(String id) { for(Member m:members) if(m.id.equals(id)) return m; return null; }
        public Rescue rescue(String id) { for(Rescue r:rescues) if(r.id.equals(id)) return r; return null; }
        public Marker marker(String memberId) { for(Marker m:markers) if(m.memberId.equals(memberId)) return m; return null; }
        public long ts = 0L, seq = 0L;
        public List<Member> members = new ArrayList<>();
    }

    public static final class Rescue {
        public String id="", from="", location="", status="";
        public String[] locationPath=new String[0];
        public long locationAt, createdAt, expiresAt, seq;
        public final List<String> responders=new ArrayList<>();
        boolean live(long now) { return expiresAt>now && ("active".equals(status)||"accepted".equals(status)); }
    }

    /** 小队星图标记：每名成员最多一个，name=成员显示名，title=地点名。 */
    public static final class Marker {
        public String memberId="", name="", title="", nodeId="", system="";
        public boolean hasPos=false;
        public float x=Float.NaN, y=Float.NaN;
        public long ts=0L;
    }

    public static final class Ev {
        public String epoch="",eventId="",amount="";
        public Rescue rescue;
        public String type = "", memberId = "", name = "", state = "";
        public long ts = 0L;
    }

    /** v2 对讲机 (squad radio) state reported by the local bridge: GET /api/squad/state → radio. */
    public static final class Radio {
        /** off / vox (保持开启) / ptt (按下说话) */
        public String mode = "off";
        public String strategy="auto", endpoint="none", stream="", pttKey="CapsLock";
        public long lease;
        public boolean needsConfirm, owned, release;
        public final java.util.Map<String,Integer> gain = new java.util.HashMap<>();
        public final java.util.Set<String> muted = new java.util.HashSet<>();
        int volume(String id){ Integer n=gain.get(id);return n==null?100:n; }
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
        public String connection="idle", relay="", alias="", hint="";
        public boolean shareIncome=true, squadVoiceAlerts=true;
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
        String policy=str(o,"strategy");
        if ("remember".equals(policy)||"desktop".equals(policy)) r.strategy=policy;
        String dest=str(o,"endpoint");
        if ("desktop".equals(dest)||"phone".equals(dest)) r.endpoint=dest;
        r.lease=o.optLong("lease",0);
        r.needsConfirm=o.optBoolean("needsConfirm",false);
        r.owned=o.optBoolean("owned",false);
        r.release=o.optBoolean("release",false);
        r.stream=str(o,"stream");
        if(!str(o,"pttKey").isEmpty()) r.pttKey=str(o,"pttKey");
        JSONObject mix=o.optJSONObject("mix");
        if(mix!=null) {
            java.util.Iterator<String> keys=mix.keys();
            while (keys.hasNext() && r.gain.size()<64) {
                String id=keys.next();
                JSONObject setting=mix.optJSONObject(id);
                if(setting==null)continue;
                r.gain.put(id,Math.round(clampVol(setting.optDouble("volume",100))));
                if(setting.optBoolean("muted",false))r.muted.add(id);
            }
        }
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
        if (Double.isNaN(d) || Double.isInfinite(d) || d<0 || d>1) { outHas[0] = false; return -1f; }
        outHas[0] = true;
        return (float) Math.max(0.0, Math.min(1.0, d));
    }

    /** Official 5.0 intoxicationLevel is 0..3; the bridge also emits a pre-normalised 0..1 ratio. */
    private static float drugFrac(JSONObject o, String k, boolean[] outHas) {
        if (o == null || o.isNull(k)) { outHas[0] = false; return -1f; }
        double d = o.optDouble(k, Double.NaN);
        if (Double.isNaN(d) || Double.isInfinite(d) || d < 0.0 || d > 3.0) { outHas[0] = false; return -1f; }
        outHas[0] = true;
        return (float) Math.max(0.0, Math.min(1.0, d > 1.0 ? d / 3.0 : d));
    }

    /** Lower-case enum tail (VEHICLE_..._GEAR_DOWN → gear_down); unknown / empty → "". */
    private static String enumTail(JSONObject o, String k, String... allowed) {
        if (o == null || o.isNull(k)) return "";
        String s = str(o, k).toLowerCase(java.util.Locale.US);
        if (s.isEmpty()) return "";
        for (String pre : new String[]{"vehicle_component_deployment_state_", "annunciator_state_",
                "door_open_state_", "door_lock_state_", "vehicle_"}) {
            if (s.startsWith(pre)) s = s.substring(pre.length());
        }
        if (allowed == null || allowed.length == 0) {
            return s.length() <= 40 ? s : "";
        }
        for (String a : allowed) if (a.equals(s)) return s;
        return "";
    }

    private static Boolean boolOrNull(JSONObject o, String k) {
        if (o == null || o.isNull(k)) return null;
        Object v = o.opt(k);
        if (v instanceof Boolean) return (Boolean) v;
        return null;
    }

    private static final String[] DEPLOY_STATES = {"unspecified", "retracted", "deploying", "deployed", "retracting"};
    private static final String[] ALERT_STATES = {"unspecified", "nominal", "off", "minor_flashing", "minor_on", "major_flashing", "major_on"};
    private static final String[] DOOR_OPEN_STATES = {"unspecified", "opened", "closed"};
    private static final String[] DOOR_LOCK_STATES = {"unspecified", "unlocked", "locked"};

    private static Components parseComponents(JSONObject c) {
        if (c == null) return null;
        Components out = new Components();
        JSONObject p = c.optJSONObject("power");
        if (p != null) {
            Power pw = new Power();
            pw.powerplants = boolOrNull(p, "powerplants");
            pw.engines = boolOrNull(p, "engines");
            pw.weapons = boolOrNull(p, "weapons");
            pw.coolers = boolOrNull(p, "coolers");
            pw.lifeSupport = boolOrNull(p, "lifeSupport");
            pw.gravityGenerators = boolOrNull(p, "gravityGenerators");
            pw.sensors = boolOrNull(p, "sensors");
            pw.shieldGenerators = boolOrNull(p, "shieldGenerators");
            pw.shieldEmitters = boolOrNull(p, "shieldEmitters");
            out.power = pw;
        }
        JSONObject f = c.optJSONObject("flight");
        if (f != null) {
            Flight fl = new Flight();
            fl.landed = boolOrNull(f, "landed");
            fl.gear = enumTail(f, "gear", DEPLOY_STATES);
            fl.vtol = enumTail(f, "vtol", DEPLOY_STATES);
            fl.transformation = enumTail(f, "transformation", DEPLOY_STATES);
            out.flight = fl;
        }
        JSONObject a = c.optJSONObject("alerts");
        if (a != null) {
            Alerts al = new Alerts();
            al.pwr = enumTail(a, "pwr", ALERT_STATES);
            al.wpn = enumTail(a, "wpn", ALERT_STATES);
            al.thr = enumTail(a, "thr", ALERT_STATES);
            al.shld = enumTail(a, "shld", ALERT_STATES);
            al.cool = enumTail(a, "cool", ALERT_STATES);
            al.qdrv = enumTail(a, "qdrv", ALERT_STATES);
            al.radr = enumTail(a, "radr", ALERT_STATES);
            al.prox = enumTail(a, "prox", ALERT_STATES);
            al.hit = enumTail(a, "hit", ALERT_STATES);
            al.misl = enumTail(a, "misl", ALERT_STATES);
            out.alerts = al;
        }
        JSONObject d = c.optJSONObject("doors");
        if (d != null) {
            Doors dr = new Doors();
            dr.open = enumTail(d, "open", DOOR_OPEN_STATES);
            dr.lock = enumTail(d, "lock", DOOR_LOCK_STATES);
            out.doors = dr;
        }
        return (out.power != null || out.flight != null || out.alerts != null || out.doors != null) ? out : null;
    }

    private static String[] strings(JSONArray a) {
        List<String> out=new ArrayList<>();
        if(a!=null) for(int i=0;i<a.length()&&i<24;i++) {
            String s=a.isNull(i)?"":a.optString(i,"").trim();
            if(!s.isEmpty() && s.length()<=200)out.add(s);
        }
        return out.toArray(new String[0]);
    }
    private static String limitText(String s,int max) {
        if(s==null) return "";
        if(s.length()<=max) return s;
        int cut=max;
        if(cut>0 && Character.isHighSurrogate(s.charAt(cut-1))) cut--;
        return s.substring(0,Math.max(0,cut)).trim();
    }
    /** 容错解析单个 marker；memberId 缺失/非法时丢弃，坐标非法时保留标记但 hasPos=false。 */
    static Marker parseMarker(JSONObject j) {
        if(j==null) return null;
        Marker m=new Marker();
        m.memberId=limitText(str(j,"memberId"),128);
        if(m.memberId.isEmpty()) return null;
        m.name=limitText(str(j,"name"),80);
        m.title=limitText(str(j,"title"),120);
        m.nodeId=limitText(str(j,"nodeId"),160);
        m.system=limitText(str(j,"system"),80);
        m.ts=Math.max(0L,j.optLong("ts",0L));
        if(!j.isNull("x") && !j.isNull("y")) {
            Object rx=j.opt("x"), ry=j.opt("y");
            if(rx instanceof Number && ry instanceof Number) {
                double dx=((Number)rx).doubleValue(), dy=((Number)ry).doubleValue();
                if(!Double.isNaN(dx) && !Double.isInfinite(dx) && !Double.isNaN(dy) && !Double.isInfinite(dy)
                        && dx>=0.0 && dx<=1.0 && dy>=0.0 && dy<=1.0) {
                    m.hasPos=true; m.x=(float)dx; m.y=(float)dy;
                }
            }
        }
        return m;
    }
    static Rescue parseRescue(JSONObject j) {
        if(j==null)return null;
        Rescue r=new Rescue();
        r.id=str(j,"id");r.from=str(j,"from");r.status=str(j,"status");r.location=str(j,"location");
        r.locationPath=strings(j.optJSONArray("locationPath"));
        r.locationAt=j.optLong("locationAt");r.createdAt=j.optLong("createdAt");
        r.expiresAt=j.optLong("expiresAt");r.seq=j.optLong("seq");
        for(String id:strings(j.optJSONArray("responders"))) if(!r.responders.contains(id) && !r.from.equals(id) && r.responders.size()<7)r.responders.add(id);
        return r.id.isEmpty()||r.from.isEmpty()?null:r;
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
        r.epoch=str(j,"epoch"); r.connection=str(j,"connection");r.protocol=j.optInt("v",0);
        if(arr.length()>MAX_MEMBERS || arr.length()==0) return null;
        if(r.protocol==2 && (r.epoch.isEmpty() || j.optInt("maxMembers",8)!=8))return null;
        JSONArray calls=j.optJSONArray("rescues");
        if(calls!=null && r.protocol==2) for(int i=0;i<calls.length() && i<MAX_MEMBERS;i++) {
            Rescue call=parseRescue(calls.optJSONObject(i));
            if(call!=null && r.rescue(call.id)==null)r.rescues.add(call);
        }
        r.ts = j.optLong("ts", 0L);
        r.seq = j.optLong("seq", 0L);
        for (int i = 0; i < arr.length(); i++) {
            JSONObject m = arr.optJSONObject(i);
            if (m == null) continue;
            Member mm = new Member();
            mm.id = str(m, "id");
            if(mm.id.isEmpty() || r.member(mm.id)!=null)return null;
            mm.name = str(m, "name");
            if (mm.name.isEmpty()) mm.name = mm.id.length() > 4 ? ("队员-" + mm.id.substring(mm.id.length() - 4)) : "队员";
            mm.role = str(m, "role");
            if (mm.role.isEmpty()) mm.role = "member";
            mm.transport = str(m, "transport");
            mm.state = str(m, "state");
            if (mm.state.isEmpty()) mm.state = "ok";
            mm.locomotion = str(m, "locomotion");
            mm.location = str(m, "location");
            mm.locationPath=strings(m.optJSONArray("locationPath"));mm.locationAt=m.optLong("locationAt");
            mm.online = m.optBoolean("online", true);
            mm.stale = m.optBoolean("stale", false);
            mm.downed = m.optBoolean("downed", false);
            mm.dead = m.optBoolean("dead", false);
            mm.updatedAt = m.optLong("updatedAt", 0L);
            mm.latencyMs = m.optInt("latencyMs", 0);
            mm.micOn = m.optBoolean("micOn", true);
            mm.speakerOn = m.optBoolean("speakerOn", true);
            // 17.0.6：mapFix（星桥 5s 星图定位，{kind:'exact'|'system', nodeId, ts}）→ 成员精确互见。
            // 只认 exact 且带 nodeId 的 fix；system 级 fix 只到星系根，不作为成员精确位置。
            JSONObject mf = m.optJSONObject("mapFix");
            if (mf != null && "exact".equals(str(mf, "kind"))) {
                String nid = str(mf, "nodeId");
                if (!nid.isEmpty()) { mm.mapFixExact = true; mm.mapFixNodeId = nid; mm.mapFixTs = m.optLong("ts", 0L); }
            } else if (mf != null && "route".equals(str(mf, "kind"))) {
                // 17.0.6-Alpha1261231_2 #10：跃迁途中 / 中断点（星桥沿跃迁线按剩余距离推算的米制坐标）
                double wx = mf.optDouble("wx", Double.NaN), wy = mf.optDouble("wy", Double.NaN), wz = mf.optDouble("wz", Double.NaN);
                if (!Double.isNaN(wx) && !Double.isNaN(wy) && !Double.isNaN(wz)) {
                    mm.mapFixRoute = true; mm.mapFixWx = wx; mm.mapFixWy = wy; mm.mapFixWz = wz;
                    mm.mapFixProgress = (float) mf.optDouble("progress", 0);
                    mm.mapFixInterrupted = "interrupted".equals(str(mf, "routeState"));
                    mm.mapFixDestName = str(mf, "name"); mm.mapFixNodeId = str(mf, "nodeId");
                    mm.mapFixTs = m.optLong("ts", 0L);
                }
            }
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
                        if (!Double.isNaN(d) && !Double.isInfinite(d) && d > 0) { sh.hasEta = true; sh.qEta = (float) d; }
                    }
                    if (!q.isNull("remainingDistanceM")) {
                        double rd = q.optDouble("remainingDistanceM", Double.NaN);
                        if (!Double.isNaN(rd) && !Double.isInfinite(rd) && rd >= 0.0) {
                            sh.hasRemainingDistance = true;
                            sh.remainingDistanceM = Math.min(rd, 1e15);
                        }
                    }
                    if (!q.isNull("spoolRatio")) {
                        double sr = q.optDouble("spoolRatio", Double.NaN);
                        if (!Double.isNaN(sr) && !Double.isInfinite(sr)) {
                            sh.hasSpool = true;
                            sh.spoolRatio = (float) Math.max(0.0, Math.min(1.0, sr));
                        }
                    }
                    if (!q.isNull("calibrationRatio")) {
                        double cr = q.optDouble("calibrationRatio", Double.NaN);
                        if (!Double.isNaN(cr) && !Double.isInfinite(cr)) {
                            sh.hasCalibration = true;
                            sh.calibrationRatio = (float) Math.max(0.0, Math.min(1.0, cr));
                        }
                    }
                    // 17.0.6-Alpha1261230_8 T11/T13：契约端点（from/to 为 JSON null 时保持 null = 缺失）。
                    sh.qFrom = q.optJSONObject("from");
                    sh.qTo = q.optJSONObject("to");
                }
                // T11/T13：成员跃迁历史（ship.routeHistory，最新在前，≤3；残缺条目由 StarMap 跳过）。
                JSONArray rh = so.optJSONArray("routeHistory");
                if (rh != null) {
                    for (int k = 0; k < rh.length() && sh.routeHistory.size() < 3; k++) {
                        JSONObject h = rh.optJSONObject(k);
                        if (h != null) sh.routeHistory.add(h);
                    }
                }
                sh.components = parseComponents(so.optJSONObject("components"));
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
                v.drug = drugFrac(vo, "drug", hh); v.hasDrug = hh[0];
                if (!vo.isNull("radiation")) {
                    double rd = vo.optDouble("radiation", Double.NaN);
                    if (!Double.isNaN(rd) && !Double.isInfinite(rd) && rd >= 0) { v.hasRad = true; v.rad = (float) rd; }
                }
                if (!vo.isNull("drugLevel")) {
                    double dl = vo.optDouble("drugLevel", Double.NaN);
                    if (!Double.isNaN(dl) && !Double.isInfinite(dl) && dl >= 0) {
                        v.hasDrugLevel = true;
                        v.drugLevel = (float) Math.min(3.0, dl);
                        // v12: the official 0..3 level can be the only drug reading in older payloads.
                        if (!v.hasDrug) { v.hasDrug = true; v.drug = (float) Math.max(0.0, Math.min(1.0, dl / 3.0)); }
                    }
                }
                if (!vo.isNull("heartRate")) {
                    double hr = vo.optDouble("heartRate", Double.NaN);
                    if (!Double.isNaN(hr) && !Double.isInfinite(hr) && hr >= 0) { v.hasHeart = true; v.heartRate = (float) hr; }
                }
                if (!vo.isNull("bodyTemp")) {
                    double bt = vo.optDouble("bodyTemp", Double.NaN);
                    if (!Double.isNaN(bt) && !Double.isInfinite(bt)) { v.hasBodyTemp = true; v.bodyTemp = (float) bt; }
                }
                if (!vo.isNull("gravity")) {
                    double gv = vo.optDouble("gravity", Double.NaN);
                    if (!Double.isNaN(gv) && !Double.isInfinite(gv)) { v.hasGravity = true; v.gravity = (float) gv; }
                }
                if (!vo.isNull("pressure")) {
                    double pv = vo.optDouble("pressure", Double.NaN);
                    if (!Double.isNaN(pv) && !Double.isInfinite(pv) && pv >= 0) { v.hasPressure = true; v.pressure = (float) pv; }
                }
                if (!vo.isNull("externalTemp")) {
                    double et = vo.optDouble("externalTemp", Double.NaN);
                    if (!Double.isNaN(et) && !Double.isInfinite(et)) { v.hasExternalTemp = true; v.externalTemp = (float) et; }
                }
                if (!vo.isNull("breathable")) { v.hasBreathable = true; v.breathable = vo.optBoolean("breathable", false); }
                // v12: any vital reading makes the vitals block meaningful, not only health/oxygen.
                if (v.hasHunger || v.hasThirst || v.hasDrug || v.hasRad || v.hasHeart || v.hasBodyTemp
                        || v.hasGravity || v.hasPressure || v.hasExternalTemp || v.hasBreathable) v.has = true;
                mm.vitals = v;
            }
            r.members.add(mm);
        }
        // markers are additive: missing/legacy snapshots keep the old room behaviour.
        JSONArray marr=j.optJSONArray("markers");
        if(marr!=null) {
            r.markersKnown=true;
            for(int i=0;i<marr.length() && r.markers.size()<MAX_MEMBERS;i++) {
                Marker mk=parseMarker(marr.optJSONObject(i));
                if(mk==null) continue;
                Marker prior=r.marker(mk.memberId);
                if(prior!=null) {
                    if(mk.ts>=prior.ts) r.markers.set(r.markers.indexOf(prior),mk);
                    continue;
                }
                r.markers.add(mk);
            }
        }
        return r;
    }

    public static Ev parseEvent(JSONObject j) {
        if (j == null) return null;
        String type = str(j, "type");
        if (type.isEmpty() || "squad.room".equals(type)) return null;
        Ev e = new Ev();
        e.type = type;
        e.epoch=str(j,"epoch");e.eventId=str(j,"eventId");
        e.rescue=parseRescue(j.optJSONObject("rescue"));
        String amount=str(j,"amount");
        if(amount.matches("[1-9][0-9]{0,31}"))e.amount=amount;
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
        u.alias=str(j,"alias");u.relay=str(j,"relay");u.hint=str(j,"hint");
        u.shareIncome=j.optBoolean("shareIncome",true);u.squadVoiceAlerts=j.optBoolean("squadVoiceAlerts",true);
        u.connection=str(j,"connection");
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
        int drugLv = v.drugLevelInt();
        if (drugLv >= 1) {
            // Official 5.0: 0 sober / 1 light / 2 drunk / 3 overdose. The bridge ratio is level / 3.
            out.add(new String[]{Lang.t("血药浓度") + " " + drugLv + "/3", drugLv >= 3 ? "red" : "yellow"});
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
        // v11：生命值不为 0 时不再显示阵亡
        if ("dead".equals(s) && m.vitals != null && m.vitals.has && m.vitals.health > 0.0001f) {
            s = m.downed ? "downed" : "ok";
        }
        if (("ok".equals(s) || "hurt".equals(s)) && m.stale) return "stale";
        return s;
    }
}
