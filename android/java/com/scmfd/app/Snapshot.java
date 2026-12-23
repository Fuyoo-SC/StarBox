package com.fuyoo.starbox;

import org.json.JSONArray;
import org.json.JSONObject;

import java.util.HashMap;
import java.util.Iterator;
import java.util.Locale;
import java.util.regex.Pattern;

/**
 * Immutable snapshot of one telemetry frame (plus bridge status), parsed from the bridge's SSE JSON.
 * Field names mirror the official Star Citizen Telemetry proto (camelCase from proto-loader).
 */
public class Snapshot {
    // ---- bridge status
    public String bridgeStatus = "none";   // live | stale | offline | connecting | auth_error | demo
    public float hz = 0f;
    public long lastStatusAt = 0;
    public HashMap<String, String> actionKeys = new HashMap<>();
    public String bridgeVersion = "";
    public boolean elevated = false;
    public boolean keySender = false;
    public String passphraseSource = "";
    public int actionCount = 0;

    // ---- frame
    public boolean hasFrame = false;
    public boolean hasVehicle = false;
    /** Seated in a pilot/driver seat but the vehicle frame has not arrived (e.g. some ground vehicles
     *  only expose actor.seated until powered on). Set by CockpitView so the UI can degrade gracefully. */
    public boolean seatOnly = false;
    /** Ground seat-only snapshot promoted to a synthesized full vehicle snapshot (not real telemetry). */
    boolean groundSynthetic = false;

    public String shipName = "", shipClass = "", shipMaker = "", shipType = "";

    // shields
    public boolean hasShield = false;
    public float shieldLevel = 0f;
    public float[] shieldFaces = null;     // Front, Back, Left, Right (length 1 / 2 / 4)

    // hull
    public boolean hasHealth = false;
    public float health = 0f;

    // flight instruments
    public boolean hasSpeed = false; public float speed = 0f;
    public boolean hasAltitude = false; public float altitude = 0f;
    public boolean hasRadarAlt = false; public float radarAlt = 0f;
    public float vsi = 0f, heading = 0f, atmDensity = 0f;
    public boolean hasHydrogen = false; public float hydrogenFuel = 0f;
    public boolean hasQuantumFuel = false; public float quantumFuel = 0f;
    public boolean hasG = false; public float gCurrent = 0f, gMax = 0f;
    public boolean hasBoost = false; public float boostReserves = 0f;
    public boolean boostEngaged = false, boostCritical = false;

    // flight state / settings
    public boolean hasCoupled = false, coupled = false;
    public boolean hasCruise = false, cruise = false;
    public String gear = "", vtol = "";
    public String transform = ""; public boolean hasTransform = false;
    public boolean isLanded = false;

    // doors / lights
    public boolean hasDoors = false;
    public String doorOpen = "", doorLock = "";
    /** Ground-vehicle local port lock mirror (the game telemetry has no port-lock field). */
    public boolean hasPortLock = false;
    public String portLock = "";
    public boolean hasLights = false, lightsOn = false;

    // pilot-configurable flight settings (IFCS assists, HUD, night vision)
    public boolean hasSettings = false;
    public final HashMap<String, Boolean> setEnabled = new HashMap<>();
    public final HashMap<String, Boolean> setActive = new HashMap<>();
    public boolean nightVision = false;
    public boolean advHudScm = false, advHudNav = false, advHudLabels = false, coursePrediction = false;
    public boolean spacebreakBoost = false, gSafeOffByBoost = false;
    public float boostOutput = 0f;

    // quantum drive
    public boolean hasQuantum = false;
    public String qState = ""; public float spoolRatio = 0f, calibRatio = 0f;
    public String qDest = ""; public boolean hasEta = false; public float eta = 0f;

    // master mode
    public String masterMode = ""; public boolean masterSpooled = false;

    // power & annunciators
    public boolean hasPower = false;
    public boolean pwPwr, pwWpn, pwThr, pwShld, pwCool, pwQdrv, pwRadr;
    public boolean pwLife, pwGrav, pwEmit;
    public String annPwr = "", annWpn = "", annThr = "", annShld = "", annCool = "",
            annQdrv = "", annRadr = "", annProx = "", annHit = "", annMisl = "";

    // weapons
    public boolean hasWeapons = false;
    public int wpnReady = 0, wpnTotal = 0, wpnPowered = 0;
    public boolean hasDecoy = false, hasNoise = false;
    public int decoy = 0, noise = 0;
    public String wpnPreset = "";

    // weapon display / control settings
    public boolean hasWpnSettings = false;
    public boolean wMagnified = false, wPrecision = false, wStaggered = false;
    public boolean wLagPips = false, wSinglePips = false, wFadingPips = false;
    public boolean wGimbalsLocked = false, wFallbackConv = false;

    // actor
    public boolean hasActor = false;
    public String locName = "", jurisdiction = "";
    public boolean armistice = false;
    public String contractTitle = "", contractObj = "", contractGiver = "", contractId = "";
    public int contractObjDone = 0, contractObjTotal = 0;
    public String playerName = "", crewRole = "", locomotion = "";
    public String seatName = "", operatorMode = "", uec = "";
    public int crimeStat = 0;

    // player vitals (on foot)
    public boolean hasVitals = false;
    public boolean hasPHealth = false, hasOxygen = false, hasHunger = false, hasThirst = false;
    public float pHealth = 0f, pHealthMax = 0f, pOxygen = 0f, pOxygenMax = 0f;
    public float pHunger = 0f, pHungerMax = 0f, pThirst = 0f, pThirstMax = 0f;
    public float pHeart = 0f, pTemp = 0f;
    public boolean hasBodyTemp = false, hasHeart = false;
    public boolean hasGravity = false, hasPressure = false, hasIntox = false;
    public float pGravity = 0f, pPressure = 0f;
    public int pIntox = 0;
    // surrounding environment (on foot)
    public boolean hasEnv = false, hasEnvTemp = false, hasEnvRad = false, hasEnvBreath = false;
    public float envTemp = 0f, envRad = 0f;
    public boolean envBreathable = false;

    // discrete game events of this frame ("ACTOR_ENTER_SEAT" …)
    public final java.util.List<String> events = new java.util.ArrayList<>();

    // turret
    public boolean hasTurret = false, turretNV = false;

    // game
    public String gameState = ""; public boolean menuOpen = false;
    public String gameMode = "";
    public boolean hasDebug = false; public float fps = -1f, ping = -1f;
    public String shardId = "", shardName = "";
    public float srvFps = -1f;

    // ------------------------------------------------------------------ vehicle identity cleanup
    /** Role/seat/dashboard tokens that are not part of a ship model name. Official telemetry 5.x
     *  may append "Pilot_SeatDashboard" or "_SeatDashboard" to className / name in some ships. */
    public static boolean isSeatRoleToken(String tok) {
        String t = tok == null ? "" : tok.toLowerCase(Locale.US).replaceAll("[^a-z0-9]", "");
        if (t.isEmpty() || t.matches("\\d+")) return true;
        switch (t) {
            case "seat": case "pilot": case "copilot": case "co": case "driver": case "driverseat":
            case "gunner": case "operator": case "turret": case "remote": case "passenger":
            case "crew": case "control": case "left": case "right": case "front": case "rear":
            case "main": case "top": case "bottom": case "entry": case "exit": case "suit":
            case "seatdashboard": case "seatdash": case "dashboard":
                return true;
            default: return false;
        }
    }

    /** RSI_Aurora_Mk2_SeatDashboard → RSI_Aurora_Mk2; RSI_Galaxy_Pilot_SeatDashboard → RSI_Galaxy. */
    public static String cleanVehicleClass(String raw) {
        String c = raw == null ? "" : raw.trim();
        if (c.isEmpty()) return "";
        String[] parts = c.split("_");
        int end = parts.length;
        while (end > 1 && isSeatRoleToken(parts[end - 1])) end--;
        if (end == parts.length) return c;
        StringBuilder out = new StringBuilder();
        for (int i = 0; i < end; i++) { if (out.length() > 0) out.append('_'); out.append(parts[i]); }
        return out.toString();
    }

    /** Strip trailing localized/internal "Pilot SeatDashboard" / "SeatDashboard" fragments. */
    public static String cleanVehicleName(String raw) {
        String s = raw == null ? "" : raw.replace("\n", " ").trim();
        if (s.isEmpty()) return "";
        String prev;
        do {
            prev = s;
            s = s.replaceAll("(?i)[\\s_-]*(?:pilot[\\s_-]*)?(?:seat[\\s_-]*dashboard|seatdashboard|seat[\\s_-]*dash|dashboard)\\s*$", "").trim();
        } while (!s.isEmpty() && !s.equals(prev));
        return s;
    }

    // ------------------------------------------------------------------ parse
    public static Snapshot parse(JSONObject payload) {
        Snapshot s = new Snapshot();
        JSONObject st = payload.optJSONObject("status");
        if (st != null) {
            s.bridgeStatus = st.optString("status", "none");
            s.hz = (float) st.optDouble("hz", 0);
            s.lastStatusAt = System.currentTimeMillis();
            s.bridgeVersion = st.optString("version", "");
            s.elevated = st.optBoolean("elevated", false);
            s.keySender = st.optBoolean("keySender", false);
            s.passphraseSource = st.optString("passphraseSource", "");
            s.actionCount = st.optInt("actionCount", 0);
            JSONObject keys = st.optJSONObject("actionKeys");
            if (keys != null) {
                for (Iterator<String> it = keys.keys(); it.hasNext(); ) {
                    String k = it.next();
                    s.actionKeys.put(k, keys.optString(k));
                }
            }
        }
        JSONObject f = payload.optJSONObject("frame");
        if (f != null) {
            s.hasFrame = true;
            try { parseFrame(s, f); } catch (Exception ignored) {}
        }
        return s;
    }

    private static JSONObject obj(JSONObject o, String k) {
        return o == null ? null : o.optJSONObject(k);
    }
    private static boolean num(JSONObject o, String k) {
        return o != null && o.has(k) && !o.isNull(k);
    }
    private static float fl(JSONObject o, String k, float def) {
        return o == null ? def : (float) o.optDouble(k, def);
    }
    private static String str(JSONObject o, String k) {
        return o == null ? "" : o.optString(k, "");
    }

    private static void parseFrame(Snapshot s, JSONObject f) {
        // ------------------------------------------------ vehicle
        JSONObject veh = obj(f, "vehicle");
        JSONObject v = veh != null ? obj(veh, "state") : null;
        if (v != null) {
            s.hasVehicle = true;
            s.shipName = cleanVehicleName(str(v, "name"));
            s.shipClass = cleanVehicleClass(str(v, "className"));
            s.shipMaker = str(v, "manufacturer");
            s.shipType = str(v, "type");
            if (s.shipName.isEmpty()) s.shipName = s.shipClass;

            JSONObject sh = obj(v, "shields");
            if (sh != null) {
                s.hasShield = true;
                s.shieldLevel = clamp01(fl(sh, "level", 0));
                JSONArray fa = sh.optJSONArray("faces");
                if (fa != null && fa.length() > 0) {
                    s.shieldFaces = new float[fa.length()];
                    for (int i = 0; i < fa.length(); i++) s.shieldFaces[i] = clamp01((float) fa.optDouble(i, 0));
                }
            }
            if (num(v, "health")) { s.hasHealth = true; s.health = clamp01(fl(v, "health", 0)); }

            // doors / lights
            JSONObject dr = obj(v, "doors");
            if (dr != null) {
                s.hasDoors = true;
                s.doorOpen = str(dr, "openState");
                s.doorLock = str(dr, "lockState");
            }
            if (v.has("lightsEnabled")) { s.hasLights = true; s.lightsOn = v.optBoolean("lightsEnabled", false); }

            // master mode
            JSONObject mm = obj(v, "masterMode");
            if (mm != null) { s.masterMode = str(mm, "mode"); s.masterSpooled = mm.optBoolean("spooled", false); }

            // quantum travel
            JSONObject qt = obj(v, "quantumTravel");
            if (qt != null) {
                s.hasQuantum = true;
                s.qState = str(qt, "state");
                s.spoolRatio = clamp01(fl(qt, "spoolRatio", 0));
                s.calibRatio = clamp01(fl(qt, "calibrationRatio", 0));
                String dest = str(qt, "destination");
                JSONObject qd = obj(qt, "destination");
                if (qd != null) dest = qd.optString("displayName", qd.optString("id", ""));
                s.qDest = dest;
                if (num(qt, "etaSeconds")) { s.hasEta = true; s.eta = fl(qt, "etaSeconds", 0); }
            }

            // power
            JSONObject pw = obj(v, "power");
            if (pw != null) {
                s.hasPower = true;
                s.pwPwr = pw.optBoolean("powerplants", false);
                s.pwWpn = pw.optBoolean("weapons", false);
                s.pwThr = pw.optBoolean("engines", false);
                s.pwShld = pw.optBoolean("shieldGenerators", false);
                s.pwCool = pw.optBoolean("coolers", false);
                s.pwQdrv = s.hasQuantum && !"QUANTUM_TRAVEL_STATE_OFF".equals(s.qState);
                s.pwRadr = pw.optBoolean("sensors", false);
                s.pwLife = pw.optBoolean("lifeSupport", false);
                s.pwGrav = pw.optBoolean("gravityGenerators", false);
                s.pwEmit = pw.optBoolean("shieldEmitters", false);
            }

            // annunciators
            JSONObject an = obj(v, "annunciators");
            if (an != null) {
                s.annPwr = str(an, "pwr"); s.annWpn = str(an, "wpn"); s.annThr = str(an, "thr");
                s.annShld = str(an, "shld"); s.annCool = str(an, "cool"); s.annQdrv = str(an, "qdrv");
                s.annRadr = str(an, "radr"); s.annProx = str(an, "prox"); s.annHit = str(an, "hit");
                s.annMisl = str(an, "misl");
            }

            // flight
            JSONObject fl = obj(v, "flight");
            if (fl != null) {
                JSONObject ins = obj(fl, "instruments");
                if (ins != null) {
                    if (num(ins, "speed")) { s.hasSpeed = true; s.speed = Math.abs(fl(ins, "speed", 0)); }
                    else if (num(ins, "speedMps")) { s.hasSpeed = true; s.speed = Math.abs(fl(ins, "speedMps", 0)); }
                    else if (num(ins, "speed_mps")) { s.hasSpeed = true; s.speed = Math.abs(fl(ins, "speed_mps", 0)); }
                    if (num(ins, "altitude")) { s.hasAltitude = true; s.altitude = fl(ins, "altitude", 0); }
                    if (num(ins, "radarAltitude")) {
                        float ra = fl(ins, "radarAltitude", 0);
                        if (Math.abs(ra) < 1.0e9f) { s.hasRadarAlt = true; s.radarAlt = ra; }
                    }
                    s.vsi = fl(ins, "verticalSpeedIndicator", 0);
                    s.heading = fl(ins, "heading", 0);
                    s.atmDensity = fl(ins, "atmosphericDensity", 0);
                    if (num(ins, "hydrogenFuel")) { s.hasHydrogen = true; s.hydrogenFuel = clamp01(fl(ins, "hydrogenFuel", 0)); }
                    if (num(ins, "quantumFuel")) { s.hasQuantumFuel = true; s.quantumFuel = clamp01(fl(ins, "quantumFuel", 0)); }
                    JSONObject gm = obj(ins, "gMeter");
                    if (gm != null) { s.hasG = true; s.gCurrent = fl(gm, "current", 0); s.gMax = fl(gm, "max", 0); }
                    JSONObject bo = obj(ins, "boost");
                    if (bo != null) {
                        s.hasBoost = true; s.boostReserves = clamp01(fl(bo, "reserves", 0));
                        s.boostEngaged = bo.optBoolean("engaged", false);
                        s.boostCritical = bo.optBoolean("critical", false);
                        s.boostOutput = clamp01(fl(bo, "output", 0));
                    }
                }
                JSONObject fs = obj(fl, "state");
                if (fs != null) {
                    s.gear = str(fs, "gear");
                    s.vtol = str(fs, "vtol");
                    s.isLanded = fs.optBoolean("isLanded", false);
                    String tr = str(fs, "transformation");
                    if (!tr.isEmpty() && !"VEHICLE_COMPONENT_DEPLOYMENT_STATE_UNSPECIFIED".equals(tr)) {
                        s.transform = tr; s.hasTransform = true;
                    }
                }
                JSONObject fset = obj(fl, "settings");
                if (fset != null) {
                    s.hasSettings = true;
                    for (Iterator<String> it = fset.keys(); it.hasNext(); ) {
                        String k = it.next();
                        JSONObject av = fset.optJSONObject(k);
                        if (av != null && av.has("active")) {
                            s.setEnabled.put(k, av.optBoolean("enabled", false));
                            s.setActive.put(k, av.optBoolean("active", false));
                        }
                    }
                    JSONObject cpl = obj(fset, "ifcsCoupled");
                    if (cpl != null) { s.hasCoupled = true; s.coupled = cpl.optBoolean("active", false); }
                    JSONObject cr = obj(fset, "ifcsCruiseMode");
                    if (cr != null) { s.hasCruise = true; s.cruise = cr.optBoolean("active", false); }
                    s.nightVision = fset.optBoolean("flightLightAmplification", false);
                    s.advHudScm = fset.optBoolean("advancedHudEnabledScm", false);
                    s.advHudNav = fset.optBoolean("advancedHudEnabledNav", false);
                    s.advHudLabels = fset.optBoolean("advancedHudLabels", false);
                    s.coursePrediction = fset.optBoolean("coursePrediction", false);
                    s.spacebreakBoost = fset.optBoolean("ifcsSpacebreakEnablesBoost", false);
                    s.gSafeOffByBoost = fset.optBoolean("ifcsGSafeDisabledByBoost", false);
                }
            }
        }

        if (!s.hasSpeed) {
            if (num(v, "speed")) { s.hasSpeed = true; s.speed = Math.abs(fl(v, "speed", 0)); }
            else if (num(v, "groundSpeed")) { s.hasSpeed = true; s.speed = Math.abs(fl(v, "groundSpeed", 0)); }
        }

        // ------------------------------------------------ weapons / countermeasures
        JSONObject ws = obj(f, "weapons");
        if (ws != null) {
            s.wpnPreset = str(ws, "presetName");
            JSONArray wa = ws.optJSONArray("weapons");
            if (wa != null) {
                s.hasWeapons = true;
                // pass 1: count those contained in the current preset (fallback: all)
                int presetCount = 0;
                for (int i = 0; i < wa.length(); i++) {
                    JSONObject o = wa.optJSONObject(i);
                    if (o == null) continue;
                    if (o.optBoolean("containedInPreset", false)) presetCount++;
                    if (o.optBoolean("isPowered", false)) s.wpnPowered++;
                }
                for (int i = 0; i < wa.length(); i++) {
                    JSONObject o = wa.optJSONObject(i);
                    if (o == null) continue;
                    if (presetCount > 0 && !o.optBoolean("containedInPreset", false)) continue;
                    s.wpnTotal++;
                    if (o.optBoolean("readyToFire", false)) s.wpnReady++;
                }
            }
            JSONArray cms = ws.optJSONArray("countermeasures");
            if (cms != null) {
                for (int i = 0; i < cms.length(); i++) {
                    JSONObject o = cms.optJSONObject(i);
                    if (o == null) continue;
                    String type = o.optString("type", "");
                    int amount = o.optInt("amount", 0);
                    if (type.indexOf("DECOY") >= 0) { s.hasDecoy = true; s.decoy += amount; }
                    else if (type.indexOf("NOISE") >= 0) { s.hasNoise = true; s.noise += amount; }
                }
            }
            JSONObject wset = obj(ws, "settings");
            if (wset != null) {
                s.hasWpnSettings = true;
                s.wMagnified = wset.optBoolean("magnifiedUi", false);
                s.wPrecision = wset.optBoolean("precisionLines", false);
                s.wStaggered = wset.optBoolean("staggeredFire", false);
                s.wLagPips = wset.optBoolean("useLagPips", false);
                s.wSinglePips = wset.optBoolean("useSinglePips", false);
                s.wFadingPips = wset.optBoolean("useFadingPips", false);
                s.wGimbalsLocked = wset.optBoolean("gimbalsLocked", false);
                s.wFallbackConv = wset.optBoolean("fallbackConvergenceDistance", false);
            }
        }

        // ------------------------------------------------ turret
        JSONObject tur = obj(f, "turret");
        if (tur != null) { s.hasTurret = true; s.turretNV = tur.optBoolean("lightAmplification", false); }

        // ------------------------------------------------ discrete events
        JSONObject ev = obj(f, "events");
        if (ev != null) {
            JSONArray ea = ev.optJSONArray("events");
            if (ea != null) {
                for (int i = 0; i < ea.length(); i++) {
                    JSONObject o = ea.optJSONObject(i);
                    if (o == null) continue;
                    String t = o.optString("type", "");
                    if (!t.isEmpty()) s.events.add(t);
                }
            }
        }

        // ------------------------------------------------ actor
        JSONObject actor = obj(f, "actor");
        JSONObject ast = actor != null ? obj(actor, "state") : null;
        if (ast != null) {
            s.hasActor = true;
            s.playerName = str(ast, "playerName");
            s.crewRole = str(ast, "crewRole");
            s.locomotion = str(ast, "locomotion");
            s.seatName = str(ast, "seatName");
            s.operatorMode = str(ast, "operatorMode");
            s.uec = str(ast, "uecBalance");
            s.crimeStat = ast.optInt("crimeStat", 0);
            JSONObject loc = obj(ast, "location");
            if (loc != null) {
                JSONArray hier = loc.optJSONArray("hierarchy");
                if (hier != null && hier.length() > 0) {
                    JSONObject last = hier.optJSONObject(hier.length() - 1);
                    if (last != null) {
                        s.locName = last.optString("displayName", last.optString("id", ""));
                        if (s.locName.isEmpty()) s.locName = last.optString("id", "");
                    }
                }
                JSONObject jur = obj(loc, "jurisdiction");
                if (jur != null) s.jurisdiction = jur.optString("displayName", jur.optString("id", ""));
                s.armistice = loc.optBoolean("armisticeZone", false);
            }
            JSONObject tc = obj(ast, "trackedContract");
            JSONObject det = tc != null ? obj(tc, "details") : null;
            if (det != null) {
                s.contractTitle = str(det, "title");
                s.contractGiver = str(det, "giverName");
                s.contractId = str(det, "contractId");
                s.contractObjDone = det.optInt("objectivesCompleted", 0);
                s.contractObjTotal = det.optInt("objectivesTotal", 0);
                Object co = det.opt("currentObjective");
                if (co instanceof JSONObject) s.contractObj = ((JSONObject) co).optString("text", "");
                else if (co instanceof String) s.contractObj = (String) co;
            }
        }

        // ------------------------------------------------ actor vitals
        JSONObject vit = actor != null ? obj(actor, "vitals") : null;
        if (vit != null) {
            s.hasVitals = true;
            JSONObject h = obj(vit, "health");
            if (h != null && h.optDouble("max", 0) > 0) {
                s.hasPHealth = true; s.pHealth = (float) h.optDouble("current", 0); s.pHealthMax = (float) h.optDouble("max", 1);
            }
            JSONObject o = obj(vit, "oxygen");
            if (o != null && o.optDouble("max", 0) > 0) {
                s.hasOxygen = true; s.pOxygen = (float) o.optDouble("current", 0); s.pOxygenMax = (float) o.optDouble("max", 1);
            }
            JSONObject hu = obj(vit, "hunger");
            if (hu != null && hu.optDouble("max", 0) > 0) {
                s.hasHunger = true; s.pHunger = (float) hu.optDouble("current", 0); s.pHungerMax = (float) hu.optDouble("max", 1);
            }
            JSONObject th = obj(vit, "thirst");
            if (th != null && th.optDouble("max", 0) > 0) {
                s.hasThirst = true; s.pThirst = (float) th.optDouble("current", 0); s.pThirstMax = (float) th.optDouble("max", 1);
            }
            if (vit.has("heartRate") && !vit.isNull("heartRate")) {
                s.hasHeart = true;
                s.pHeart = (float) vit.optDouble("heartRate", 0);
            }
            if (vit.has("gravity") && !vit.isNull("gravity")) {
                s.hasGravity = true;
                s.pGravity = (float) vit.optDouble("gravity", 0);
            }
            if (vit.has("pressure") && !vit.isNull("pressure")) {
                s.hasPressure = true;
                s.pPressure = (float) vit.optDouble("pressure", 0);
            }
            if (vit.has("intoxicationLevel") && !vit.isNull("intoxicationLevel")) {
                s.hasIntox = true;
                s.pIntox = vit.optInt("intoxicationLevel", 0);
            }
            JSONObject bt = obj(vit, "bodyTemperature");
            if (bt != null && bt.optDouble("max", 0) > 0) {
                s.hasBodyTemp = true;
                s.pTemp = (float) bt.optDouble("current", 0);
            }
        }

        // ------------------------------------------------ surrounding environment
        JSONObject env = actor != null ? obj(actor, "environment") : null;
        if (env != null) {
            s.hasEnv = true;
            if (env.has("externalTemperature") && !env.isNull("externalTemperature")) {
                s.hasEnvTemp = true;
                s.envTemp = (float) env.optDouble("externalTemperature", 0);
            }
            if (env.has("ambientRadiationRate") && !env.isNull("ambientRadiationRate")) {
                s.hasEnvRad = true;
                s.envRad = (float) env.optDouble("ambientRadiationRate", 0);
            }
            if (env.has("breathableAtmosphere") && !env.isNull("breathableAtmosphere")) {
                s.hasEnvBreath = true;
                s.envBreathable = env.optBoolean("breathableAtmosphere", false);
            }
        }

        // ------------------------------------------------ game
        JSONObject g = obj(f, "game");
        if (g != null) {
            s.gameState = str(g, "state");
            s.menuOpen = g.optBoolean("menuOpen", false);
            s.gameMode = str(g, "gameMode");
            JSONObject dbg = obj(g, "debug");
            if (dbg != null) {
                s.hasDebug = true;
                s.fps = fl(dbg, "fps", -1);
                s.shardId = str(dbg, "shardId");
                s.shardName = str(dbg, "shardName");
                JSONObject net = obj(dbg, "network");
                if (net != null) s.ping = fl(net, "pingMs", -1);
                JSONObject srv = obj(dbg, "server");
                if (srv != null) s.srvFps = fl(srv, "fps", -1);
            }
        }
    }

    // ---------------------------------------------------------- settings helpers
    /** True when the game reports this IFCS setting as currently in effect. */
    public boolean settingOn(String key) {
        Boolean b = setActive.get(key);
        return b != null && b;
    }

    /** True when the pilot can toggle this setting on this ship. */
    public boolean settingAvailable(String key) {
        Boolean b = setEnabled.get(key);
        return b != null && b;
    }

    public boolean hasSetting(String key) { return setActive.containsKey(key); }

    // ---------------------------------------------------------------- helpers
    public static float clamp01(float v) {        if (Float.isNaN(v)) return 0f;
        return v < 0f ? 0f : (v > 1f ? 1f : v);
    }

    /** Effective annunciator state for a row: raw value if present, else derived from power state. */
    public String annEffective(String key) {
        String raw = annRaw(key);
        if ("pwr".equals(key)) {
            // keep the main-power row consistent with powerOn(): the annunciator can tell us the
            // ship is powered down even while the reactor group flag still reads true, but a
            // NOMINAL lamp on a frame without any power block is not proof of main power
            if ("ANNUNCIATOR_STATE_OFF".equals(raw)) return "ANNUNCIATOR_STATE_OFF";
            if (!raw.isEmpty() && !"ANNUNCIATOR_STATE_UNSPECIFIED".equals(raw) && powerOn()) return raw;
            return powerOn() ? "ANNUNCIATOR_STATE_NOMINAL" : "ANNUNCIATOR_STATE_OFF";
        }
        Boolean pw = powerFlag(key);
        if (!raw.isEmpty() && !"ANNUNCIATOR_STATE_UNSPECIFIED".equals(raw)) {
            // The game keeps reporting ANNUNCIATOR_STATE_OFF for subsystems that are powered and fine
            // (coolers are the usual one). Cross-check with the power state so a running cooler is
            // never shown as "关".
            if ("ANNUNCIATOR_STATE_OFF".equals(raw) && pw != null && pw) return "ANNUNCIATOR_STATE_NOMINAL";
            return raw;
        }
        if (!hasPower || pw == null) return "ANNUNCIATOR_STATE_UNSPECIFIED";
        return pw ? "ANNUNCIATOR_STATE_NOMINAL" : "ANNUNCIATOR_STATE_OFF";
    }

    /** Power flag behind an annunciator key (null = no matching power channel). */
    private Boolean powerFlag(String key) {
        if (!hasPower) return null;
        if ("pwr".equals(key)) return pwPwr;
        if ("wpn".equals(key)) return pwWpn;
        if ("thr".equals(key)) return pwThr;
        if ("shld".equals(key)) return pwShld;
        if ("cool".equals(key)) return pwCool;
        if ("qdrv".equals(key)) return pwQdrv;
        if ("radr".equals(key)) return pwRadr;
        return null;
    }

    public String annRaw(String key) {
        if ("pwr".equals(key)) return annPwr;
        if ("wpn".equals(key)) return annWpn;
        if ("thr".equals(key)) return annThr;
        if ("shld".equals(key)) return annShld;
        if ("cool".equals(key)) return annCool;
        if ("qdrv".equals(key)) return annQdrv;
        if ("radr".equals(key)) return annRadr;
        if ("prox".equals(key)) return annProx;
        if ("hit".equals(key)) return annHit;
        if ("misl".equals(key)) return annMisl;
        return "";
    }

    // ------------------------------------------------------------ derived
    /** True when the player character currently sits in a seat. */
    public boolean seated() { return locomotion != null && locomotion.contains("SEATED"); }

    /** True when the game reports the character walking on a surface or floating in EVA. */
    public boolean onFoot() {
        return locomotion != null && (locomotion.contains("ON_FOOT") || locomotion.contains("EVA"));
    }

    /** Canonical ground-vehicle roster from the Star Citizen vehicle API (keyed by class / display
     *  name). ATLS / ATLAS / HM6 are included here for power rules; the dedicated ground layout
     *  excludes them in CockpitView.isGroundVehicle per product requirement. */
    static final Pattern GROUND_PATTERN = Pattern.compile(
            "(?i)(?<![a-z0-9])(argo_csv(?:_cargo)?|csv-sm|grin_(?:mdc|mtc|ptv|roc(?:_ds)?|stv|utv)|"
            + "greycat|hoverquad|cnou_hoverquad|drak_(?:dragonfly|mule)|drake\\s+(?:dragonfly|mule)|"
            + "mrai_pulse(?:_lx)?|orig_x1(?:_force|_velocity)?|"
            + "rsi_(?:lynx|ursa(?:_rover(?:_emerald)?|_medivac(?:_stealth)?)?)|"
            + "tmbl_(?:cyclone(?:_.*)?|nova|storm(?:_aa)?)|tumbril|cyclone|"
            + "xian_nox(?:_kue|_collector_mod)?|aopoa\\s+nox|"
            + "ursa|lynx|mule|dragonfly|nox(?:\\s+kue)?|pulse(?:\\s+lx)?|x1(?:\\s+(?:force|velocity))?|"
            + "hoverquad|ptv|stv|utv|roc(?:-ds)?|mfc|nova|storm(?:\\s+aa)?|"
            + "atls|atlas|hm6|ballista|centurion|spartan|"
            + "熊车|大熊座|山猫|骡子|蜻蜓|悬浮摩托|悬浮车|旋风|新星坦克|风暴坦克|灰猫|越野车|漫游车|地面载具|引力车)"
            + "(?![a-z0-9])");

    /** True when this snapshot looks like a ground vehicle (Ursa, Lynx, Cyclone, PTV …). */
    public boolean looksGroundVehicle() {
        if (seatOnly) return true;
        String cn = ((shipClass == null ? "" : shipClass) + " " + (shipName == null ? "" : shipName)).trim();
        if (!cn.isEmpty() && GROUND_PATTERN.matcher(cn).find()) return true;
        String t = shipType == null ? "" : shipType.toLowerCase(Locale.US);
        if (t.contains("spaceship")) return false;
        return t.contains("ground") || t.contains("gravlev") || t.contains("wheel")
                || t.contains("rover") || t.contains("hover") || t.contains("boat");
    }

    /**
     * Main power state. An explicit OFF annunciator is authoritative; NOMINAL alone is NOT, because
     * the game can leave the pwr lamp stale while every power group is already off. Hence once a
     * power block exists, its groups decide (spaceships need the majority of nine; ground vehicles
     * expose a much sparser block where a single live group is already main power on). A missing
     * power block means OFF, so cold ships and seat-only ground vehicles show the one-key start
     * plate. Speed is deliberately NOT proof of power: a ship coasting in space/atmosphere after
     * the main switch is thrown must still show the one-key start.
     */
    public boolean powerOn() {
        String ap = annPwr == null ? "" : annPwr.trim().toUpperCase(Locale.US);
        int g = powerGroupCount();
        // Ground vehicles: a live power group proves powered even when the annunciator is the proto
        // default OFF. If the game only fills the annunciator (spawned already powered, no power block
        // or all groups read false), a clear NOMINAL lamp is authoritative. An explicit OFF or an
        // absent/unknown lamp with no live groups still means off (one-key start).
        if (looksGroundVehicle()) {
            if (hasPower) {
                if (pwPwr) return true;
                if (ap.endsWith("_OFF")) return false;
                return g >= 1;
            }
            if (ap.contains("NOMINAL")) return true;
            if (ap.endsWith("_OFF")) return false;
            // No usable lamp: live motion / lit lamps / charged shields still prove powered.
            if (hasSpeed && Math.abs(speed) > 0.5f) return true;
            if (hasLights && lightsOn) return true;
            if (hasShield && shieldLevel > 0.05f) return true;
            return false;
        }
        if (!hasPower) return false;
        // Spaceships: freshly retrieved ships spawn cold but can report a stale pwr=NOMINAL plus
        // stale powerplants/coolers/lifeSupport=true while every powered subsystem annunciator
        // (thr / wpn / shld / cool / qdrv / radr) is still OFF. Real main power lights at least
        // one of those subsystems, so the subsystem annunciators are the decisive evidence.
        if ("OFF".equals(ap) || ap.endsWith("_OFF")) return false;
        // After U cuts power (and again on re-seating) the game can leave pwr/subsystem lamps stale
        // NOMINAL while every actual power group is already false; all-groups-off is definitive OFF.
        if (g == 0) return false;
        String[] sub = {annThr, annWpn, annShld, annCool, annQdrv, annRadr};
        int subSeen = 0, subOn = 0;
        for (String raw : sub) {
            String v = raw == null ? "" : raw.trim().toUpperCase(Locale.US);
            if (v.isEmpty() || v.contains("UNSPECIFIED")) continue;
            subSeen++; if (!v.contains("OFF")) subOn++;
        }
        if (subSeen > 0) return subOn > 0;
        // No subsystem annunciator telemetry: fall back to the pwr lamp plus power groups. A
        // missing / UNSPECIFIED lamp is common right after boarding while the game has not synced
        // yet: only clear activity (speed / quantum) proves power there.
        if (ap.contains("NOMINAL")) return pwPwr || pwThr || g >= 2;
        if (hasSpeed && Math.abs(speed) > 0.5f) return true;
        if (hasQuantum && qState != null && !qState.isEmpty()
                && !qState.contains("OFF") && !qState.contains("IDLE")) return true;
        return false;
    }

    /** Number of the nine vehicle power groups currently reported on. */
    public int powerGroupCount() {
        int g = 0;
        if (pwPwr) g++; if (pwWpn) g++; if (pwThr) g++; if (pwShld) g++; if (pwCool) g++;
        if (pwRadr) g++; if (pwLife) g++; if (pwGrav) g++; if (pwEmit) g++;
        return g;
    }

    /** Shield faces reported by the game: 1 = bubble, 2 = front/back, 4 = quadrant. */
    public int shieldFaceCount() { return shieldFaces == null ? 0 : shieldFaces.length; }

    public float shieldFace(int i) {
        if (shieldFaces == null || shieldFaces.length == 0) return shieldLevel;
        return shieldFaces[Math.max(0, Math.min(shieldFaces.length - 1, i))];
    }

    /** True when a shield face is completely down. */
    public boolean shieldFaceDown(int i) { return hasShield && shieldFaceCount() > 0 && shieldFace(i) <= 0.001f; }

    /** True when every shield face is down. */
    public boolean shieldBroken() {
        if (!hasShield || shieldFaceCount() == 0) return false;
        for (int i = 0; i < shieldFaceCount(); i++) if (shieldFace(i) > 0.001f) return false;
        return true;
    }

    /** True when the missile warning lamp is lit. */
    public boolean missileWarning() {
        String m = annRaw("misl");
        return m != null && (m.contains("MAJOR") || m.contains("MINOR"));
    }

    /** True when any annunciator reports a major fault. */
    public boolean anyMajor() {
        String[] keys = {"pwr", "wpn", "thr", "shld", "cool", "qdrv", "radr", "prox", "hit", "misl"};
        for (String k : keys) {
            String v = annRaw(k);
            if (v != null && v.contains("MAJOR")) return true;
        }
        return false;
    }
}