package com.scmfd.app;

import android.content.Context;
import android.graphics.Canvas;
import android.view.MotionEvent;

import java.awt.image.BufferedImage;
import java.io.File;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import javax.imageio.ImageIO;

/**
 * Desktop preview harness: renders the real CockpitView drawing code through a small Java2D shim so the
 * layout can be checked without a phone. Not part of the APK build.
 */
public class Preview {
    public static void main(String[] args) throws Exception {
        int w = args.length > 0 ? Integer.parseInt(args[0]) : 2000;
        int h = 900;
        String dir = args.length > 1 ? args[1] : "D:\\StarCitizen\\StarBox\\android\\preview\\out";
        new File(dir).mkdirs();

        Snapshot s = sample();
        CockpitView v = new CockpitView(new Context());
        v.setInstantMode(true);
        v.setSnapshot(s);
        v.onSizeChanged(w, h, 0, 0);

        // entry animation frames
        v.setIntroElapsed(700);
        write(v, w, h, new File(dir, "splash-700.png"));
        v.setIntroElapsed(1900);
        write(v, w, h, new File(dir, "splash-1900.png"));
        v.setIntroElapsed(3100);
        write(v, w, h, new File(dir, "reveal-3100.png"));

        // splash with other manufacturers: the whole English name must fit inside the emblem
        String[][] brands = {
                {"Roberts Space Industries", "RSI_Aurora_Mk2"},
                {"Aegis Dynamics", "AEGS_Gladius"},
                {"Anvil Aerospace", "ANVL_Arrow"},
                {"Aopoa", "XNAA_Khartu_Al"},
                {"Argo Astronautics", "ARGO_MPUV_1C"},
                {"Banu Souli", "BANU_Defender"},
                {"Consolidated Outland", "CNOU_Mustang_Alpha"},
                {"Crusader Industries", "CRUS_Hercules"},
                {"Drake Interplanetary", "DRAK_Cutlass_Black"},
                {"Esperia", "ESPR_Prowler"},
                {"Gatac Manufacture", "GAMA_Syulen"},
                {"Greycat Industrial", "GRIN_PTV"},
                {"Kruger Intergalactic", "KRIG_P52_Merlin"},
                {"Musashi Industrial & Starflight Concern", "MISC_Freelancer"},
                {"Mirai", "MIRAI_Fury"},
                {"Origin Jumpworks", "ORIG_300i"},
                {"Tumbril", "TMBL_Cyclone"},
                {"Vanduul", "VNCL_Glaive"},
        };
        for (String[] b : brands) {
            Snapshot bs = sample();
            bs.shipMaker = b[0];
            bs.shipClass = b[1];
            bs.shipName = b[1];
            v.setSnapshot(bs);
            Thread.sleep(900);                     // let the brand palette cross-fade finish
            v.setIntroElapsed(1900);
            write(v, w, h, new File(dir, "splash-" + b[1].toLowerCase() + ".png"));
        }
        v.setSnapshot(s);

        // fully revealed pages
        v.setIntroElapsed(100000);
        for (int p = 0; p < CockpitView.PAGES; p++) {
            v.setPage(p);
            Thread.sleep(260);                     // let the page cross-fade finish
            write(v, w, h, new File(dir, "page" + p + ".png"));
        }

        // cross-fade: grab a frame in the middle of a page switch (old page out, new page in)
        v.setPage(0);
        Thread.sleep(300);
        v.setPage(1);
        Thread.sleep(95);
        write(v, w, h, new File(dir, "xfade-mid.png"));
        Thread.sleep(400);
        v.setPage(0);
        Thread.sleep(300);

        // popups
        v.setPage(3);
        v.setTurretOpen(true);
        Thread.sleep(300);
        write(v, w, h, new File(dir, "page3-turret.png"));
        v.setTurretOpen(false);

        // shield variants (the view re-tints itself and cross-fades the palette)
        v.setPage(0);
        Snapshot quad = sample();
        quad.shipName = "AEGS Reclaimer";
        quad.shipClass = "AEGS_Reclaimer";
        quad.shipMaker = "Aegis Dynamics";
        quad.shieldFaces = new float[]{0.92f, 0.41f, 0.78f, 0.12f};
        v.setSnapshot(quad);
        Thread.sleep(320);                       // mid theme cross-fade
        write(v, w, h, new File(dir, "theme-fade.png"));
        Thread.sleep(600);
        write(v, w, h, new File(dir, "page0-quad.png"));
        Snapshot dual = sample();
        dual.shipName = "DRAK Cutlass Black";
        dual.shipClass = "DRAK_Cutlass_Black";
        dual.shipMaker = "Drake Interplanetary";
        dual.shieldFaces = new float[]{0.25f, 0.66f};
        v.setSnapshot(dual);
        Thread.sleep(800);
        write(v, w, h, new File(dir, "page0-dual.png"));

        // hull danger + boost + power off
        Snapshot danger = sample();
        danger.health = 0.22f;
        danger.shieldFaces = new float[]{0f};
        danger.annMisl = "ANNUNCIATOR_STATE_MAJOR";
        v.setSnapshot(danger);
        Thread.sleep(800);
        write(v, w, h, new File(dir, "page0-danger.png"));

        Snapshot boost = sample();
        boost.boostEngaged = true;
        boost.speed = 486f;
        boost.boostOutput = 1f;
        v.setSnapshot(boost);
        Thread.sleep(800);
        write(v, w, h, new File(dir, "page0-boost.png"));

        Snapshot off = sample();
        off.pwPwr = false;
        off.pwWpn = false;
        off.pwThr = false;
        off.pwShld = false;
        v.setSnapshot(off);
        Thread.sleep(800);
        write(v, w, h, new File(dir, "page0-poweroff.png"));

        // notifications: two frames apart so the change detector produces items
        Snapshot a = sample();
        a.gear = "VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED";
        a.masterMode = "VEHICLE_MASTER_MODE_NAV";
        a.isLanded = false;
        a.contractId = "";
        a.contractTitle = "";
        a.armistice = false;
        a.annMisl = "";
        v.setSnapshot(a);
        Snapshot b = sample();
        b.gear = "VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED";
        b.masterMode = "VEHICLE_MASTER_MODE_SCM";
        b.isLanded = true;
        b.contractId = "c-1";
        b.contractTitle = "Delivery: Medical Supplies";
        b.armistice = true;
        b.annMisl = "ANNUNCIATOR_STATE_MAJOR";
        b.shieldFaces = new float[]{0f};
        v.setSnapshot(b);
        v.setPage(0);
        Thread.sleep(450);
        write(v, w, h, new File(dir, "page0-notifbar.png"));
        v.setNotifExpand(true);
        Thread.sleep(400);
        write(v, w, h, new File(dir, "notif-expand.png"));
        v.setNotifExpand(false);
        v.setNotifSettings(true);
        Thread.sleep(300);
        write(v, w, h, new File(dir, "notif-settings.png"));
        v.setNotifSettings(false);

        // game link panel (top-right button)
        v.setOverlay(true);
        Thread.sleep(300);
        write(v, w, h, new File(dir, "link.png"));
        v.setOverlay(false);

        // language panel + a switched language
        v.setLangOpen(true);
        Thread.sleep(300);
        write(v, w, h, new File(dir, "lang-panel.png"));
        v.setLanguage("en");
        Thread.sleep(300);
        write(v, w, h, new File(dir, "lang-en.png"));
        v.setLanguage("tw");
        Thread.sleep(200);
        write(v, w, h, new File(dir, "lang-tw.png"));
        v.setLanguage("zh");
        Thread.sleep(200);

        // button customiser (ship + on foot)
        v.setCustomiser(true, 1);
        Thread.sleep(300);
        write(v, w, h, new File(dir, "cust-ship.png"));
        v.setCustomiser(false, 1);
        Thread.sleep(200);

        // the customiser in another language (sub-labels go through Lang.tEn as well)
        v.setLanguage("ja");
        v.setCustomiser(true, 1);
        Thread.sleep(300);
        write(v, w, h, new File(dir, "cust-ship-ja.png"));
        v.setCustomiser(false, 1);
        v.setLanguage("de");
        Thread.sleep(250);
        write(v, w, h, new File(dir, "page0-de.png"));
        v.setNotifSettings(true);
        Thread.sleep(250);
        write(v, w, h, new File(dir, "notif-settings-de.png"));
        v.setNotifSettings(false);
        v.setLanguage("zh");
        Thread.sleep(200);

        // partial ship: some actions missing
        Set<String> some = new HashSet<>(Arrays.asList("v_atc_request", "v_atc_loading_area_request",
                "v_toggle_docking_request", "v_ifcs_vector_decoupling_toggle", "v_transform_cycle",
                "v_power_toggle", "v_toggle_landing_system", "v_lights", "v_light_amplification_toggle",
                "v_master_mode_set_scm", "v_master_mode_set_nav", "v_flightready", "v_power_set_on"));
        v.setAvailableActions(some);
        v.setPage(0);
        write(v, w, h, new File(dir, "page0-partial.png"));
        v.setAvailableActions(null);

        // wing transformation: the game reports nothing → optimistic state, never "无变形"
        Snapshot noTr = sample();
        noTr.hasTransform = false; noTr.transform = "";
        v.setSnapshot(noTr);
        v.setPage(0);
        Thread.sleep(300);
        write(v, w, h, new File(dir, "page0-wing.png"));
        Set<String> noWing = new HashSet<>(Arrays.asList("v_atc_request", "v_power_toggle",
                "v_toggle_landing_system", "v_vtol_toggle", "v_ifcs_vector_decoupling_toggle",
                "v_lights", "v_light_amplification_toggle", "v_flightready", "v_power_set_on"));
        v.setAvailableActions(noWing);
        Thread.sleep(200);
        write(v, w, h, new File(dir, "page0-wing-unsupported.png"));
        v.setAvailableActions(null);
        v.setSnapshot(sample());

        // on foot (player mode) — leaving the seat now shows 等待中 until the exit animation is over
        Snapshot foot = sample();
        foot.hasVehicle = false;
        foot.locomotion = "ACTOR_LOCOMOTION_STATE_STANDING";
        foot.crewRole = "";
        foot.seatName = "";
        foot.hasPHealth = true; foot.pHealth = 82f; foot.pHealthMax = 100f;
        foot.hasOxygen = true; foot.pOxygen = 0.97f; foot.pOxygenMax = 1f;
        foot.hasVitals = true;
        foot.hasThirst = true; foot.pThirst = 62f; foot.pThirstMax = 100f;
        foot.hasHunger = true; foot.pHunger = 38f; foot.pHungerMax = 100f;
        foot.hasHeart = true; foot.pHeart = 72f;
        foot.hasBodyTemp = true; foot.pTemp = 36.8f;
        foot.hasGravity = true; foot.pGravity = 1.00f;
        foot.hasPressure = true; foot.pPressure = 1.02f;
        foot.hasIntox = true; foot.pIntox = 0;
        foot.hasEnv = true; foot.hasEnvTemp = true; foot.envTemp = 21.4f;
        foot.hasEnvRad = true; foot.envRad = 0.02f;
        foot.hasEnvBreath = true; foot.envBreathable = true;
        v.setSnapshot(foot);
        Thread.sleep(500);
        write(v, w, h, new File(dir, "leaving-seat.png"));
        Thread.sleep(2200);
        write(v, w, h, new File(dir, "player.png"));

        // v16.8.0: expanded vitals board — all four layout variants, a drag with the drop target
        // outlined (no wiggle anywhere) and a swapped pair
        v.setVitalsOpen(true);
        for (int lay = 0; lay < 4; lay++) {
            v.setVitalsLayout(lay);
            Thread.sleep(220);
            write(v, w, h, new File(dir, "vitals-layout-" + (lay + 1) + ".png"));
        }
        v.setVitalsLayout(3);   // the chosen default: three grouped columns
        Thread.sleep(160);
        vitalDragShot(v, w, h, new File(dir, "vitals-drag-hover.png"));
        v.setVitalSlots("heart,oxygen");
        Thread.sleep(220);
        write(v, w, h, new File(dir, "vitals-replaced.png"));
        v.setVitalsOpen(false);
        v.setVitalSlots("thirst,hunger");
        Thread.sleep(160);
        write(v, w, h, new File(dir, "player-cards.png"));

        v.setFavorites(new ArrayList<>(Arrays.asList("emote_wave", "emote_salute", "emote_dance")));
        write(v, w, h, new File(dir, "player-fav.png"));
        v.setPlayerPage(1);
        Thread.sleep(400);
        write(v, w, h, new File(dir, "player-page2.png"));
        v.setCustomiser(true, 2);
        Thread.sleep(300);
        write(v, w, h, new File(dir, "cust-player.png"));
        v.setCustomiser(false, 2);
        v.setFavorites(new ArrayList<>());

        // v16.4.1: emote drag / favourite toggle on the health box (screenshots + touch checks)
        PreviewDrag.run(w, h, dir);

        // v16.4.3: self-destruct hold-to-confirm fires a tap; cold ship shows / accepts one-key start
        PreviewActions.run(w, h, dir);

        // v16.9.2: intro notification-bar reveal, offline preview mode, theme-colour picker
        PreviewV1692.run(w, h, dir);

        // v16.9.4: symmetric C button, neutral themes, page wrap-around, overall alert system
        PreviewV1694.run(w, h, dir);

        // v16.9.5: rebuilt on-foot cockpit + quick alert fades + on-foot health alerts
        PreviewV1695.run(w, h, dir);

        // real link loss (telemetry stream gone) — the only case that shows 已断开连接
        Snapshot lost = sample();
        lost.bridgeStatus = "offline";
        v.setSnapshot(lost);
        Thread.sleep(500);
        write(v, w, h, new File(dir, "disconnect.png"));
        Thread.sleep(1800);

        // waiting: bridge offline
        Snapshot offl = new Snapshot();
        offl.bridgeStatus = "offline";
        v.setSnapshot(offl);
        Thread.sleep(400);
        write(v, w, h, new File(dir, "waiting-offline.png"));

        // waiting: game live but not in a seat
        Snapshot seat = sample();
        seat.hasVehicle = false;
        seat.locomotion = "";
        seat.hasActor = false;
        v.setSnapshot(seat);
        Thread.sleep(400);
        write(v, w, h, new File(dir, "waiting-seat.png"));

        // link panel still reachable while waiting
        v.setOverlay(true);
        Thread.sleep(300);
        write(v, w, h, new File(dir, "waiting-link.png"));
        v.setOverlay(false);

        System.out.println("wrote previews to " + dir);
    }

    /** Hold a board reading over the hunger card: that card must be outlined as the drop target. */
    private static void vitalDragShot(CockpitView v, int w, int h, File f) throws Exception {
        float[][] tiles = (float[][]) get(v, "vitalTileR");
        float[] hunger = (float[]) get(v, "hungerR");
        float[] r = tiles[5];
        float sx = (r[0] + r[2]) / 2f, sy = (r[1] + r[3]) / 2f;
        float dx = (hunger[0] + hunger[2]) / 2f, dy = (hunger[1] + hunger[3]) / 2f;
        float sc = (Float) get(v, "scale");
        v.onTouchEvent(new MotionEvent(MotionEvent.ACTION_DOWN, sx * sc, sy * sc));
        v.onTouchEvent(new MotionEvent(MotionEvent.ACTION_MOVE, (sx + dx) / 2f * sc, (sy + dy) / 2f * sc));
        v.onTouchEvent(new MotionEvent(MotionEvent.ACTION_MOVE, dx * sc, dy * sc));
        Thread.sleep(60);
        write(v, w, h, f);
        v.onTouchEvent(new MotionEvent(MotionEvent.ACTION_CANCEL, dx * sc, dy * sc));
    }

    private static Object get(Object o, String name) throws Exception {
        Field f = o.getClass().getDeclaredField(name);
        f.setAccessible(true);
        return f.get(o);
    }

    private static void write(CockpitView v, int w, int h, File f) throws Exception {
        BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB);
        v.onDraw(new Canvas(img));
        ImageIO.write(img, "png", f);
    }

    private static Snapshot sample() {
        Snapshot s = new Snapshot();
        s.bridgeStatus = "live";
        s.hz = 19.4f;
        s.bridgeVersion = "1.2.0";
        s.elevated = false;
        s.keySender = true;
        s.passphraseSource = "profile";
        s.actionCount = 191;
        s.hasFrame = true;
        s.hasVehicle = true;
        s.shipName = "Aurora Mk2";
        s.shipClass = "RSI_Aurora_Mk2";
        s.shipMaker = "Roberts Space Industries";

        s.hasShield = true;
        s.shieldLevel = 1f;
        s.shieldFaces = new float[]{1f};
        s.hasHealth = true;
        s.health = 0.86f;

        s.hasSpeed = true; s.speed = 312f;
        s.hasAltitude = true; s.altitude = 1250f;
        s.hasRadarAlt = true; s.radarAlt = 420f;
        s.vsi = -12.5f; s.heading = 275f; s.atmDensity = 1.12f;
        s.hasHydrogen = true; s.hydrogenFuel = 0.99f;
        s.hasQuantumFuel = true; s.quantumFuel = 0.62f;
        s.hasG = true; s.gCurrent = 2.4f; s.gMax = 6.1f;
        s.hasBoost = true; s.boostReserves = 0.78f; s.boostOutput = 0.35f;
        s.boostEngaged = false; s.boostCritical = false;

        s.hasCoupled = true; s.coupled = true;
        s.gear = "VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED";
        s.vtol = "VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED";
        s.transform = "VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED";
        s.hasTransform = true;
        s.isLanded = false;

        s.hasDoors = true;
        s.doorOpen = "DOOR_OPEN_STATE_CLOSED";
        s.doorLock = "DOOR_LOCK_STATE_UNLOCKED";
        s.hasLights = true; s.lightsOn = true;

        s.hasSettings = true;
        String[] keys = {"ifcsCoupled", "ifcsEsp", "ifcsGravityCompensation", "ifcsGSafe", "ifcsCruiseMode",
                "ifcsSpeedLimiter", "ifcsProximityAssist", "ifcsStability", "ifcsCore",
                "ifcsWindCompensation", "ifcsCommandBehaviour"};
        for (String k : keys) { s.setEnabled.put(k, true); s.setActive.put(k, false); }
        s.setActive.put("ifcsCoupled", true);
        s.setActive.put("ifcsEsp", true);
        s.setActive.put("ifcsGSafe", true);
        s.setActive.put("ifcsStability", true);
        s.nightVision = false;
        s.advHudScm = true; s.advHudNav = true;

        s.hasPower = true;
        s.pwPwr = true; s.pwWpn = true; s.pwThr = true; s.pwShld = true;
        s.pwCool = true; s.pwLife = true; s.pwGrav = true; s.pwRadr = true; s.pwEmit = true;

        s.masterMode = "VEHICLE_MASTER_MODE_SCM";
        s.hasQuantum = true;
        s.qState = "QUANTUM_TRAVEL_STATE_IDLE";
        s.qDest = "Crusader";
        s.spoolRatio = 0f; s.calibRatio = 1f;
        s.hasEta = true; s.eta = 42f;

        s.hasWeapons = true; s.wpnReady = 4; s.wpnTotal = 4;
        s.hasDecoy = true; s.decoy = 48;
        s.hasNoise = true; s.noise = 5;
        s.wpnPreset = "";
        s.hasWpnSettings = true;
        s.wMagnified = true; s.wPrecision = false; s.wStaggered = false;
        s.wLagPips = false; s.wSinglePips = false; s.wFadingPips = true; s.wGimbalsLocked = true;

        s.hasActor = true;
        s.playerName = "Fuyoo";
        s.crewRole = "PILOT";
        s.locomotion = "ACTOR_LOCOMOTION_STATE_SEATED";
        s.seatName = "RSI_Aurora_Mk2_SeatDashboard_Pilot_200000444772";
        s.operatorMode = "ACTOR_OPERATOR_MODE_COMBAT";
        s.uec = "3147";
        s.crimeStat = 0;
        s.locName = "Area18 · Riker Memorial Spaceport";
        s.jurisdiction = "UEE";
        s.armistice = true;
        s.contractTitle = "Delivery: Medical Supplies";
        s.contractGiver = "Hurston Dynamics";
        s.contractObj = "Deliver to Hurston · Rayari Research";
        s.contractObjDone = 1; s.contractObjTotal = 3;

        s.hasTurret = true; s.turretNV = false;
        s.gameState = "GameStateRunning";
        s.gameMode = "PersistentUniverse";
        s.hasDebug = true; s.fps = 60f; s.ping = 42f; s.srvFps = 30f;
        s.shardName = "pub_ape1a_12232306_020";

        s.annProx = "ANNUNCIATOR_STATE_MINOR";
        s.annHit = "";
        s.annMisl = "";
        return s;
    }
}
