package com.scmfd.app;

import android.content.Context;
import android.graphics.Canvas;
import android.view.MotionEvent;

import java.awt.image.BufferedImage;
import java.io.File;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;

import javax.imageio.ImageIO;

/**
 * Desktop checks for two action bugs reported in the game (v16.4.3):
 *  1. self-destruct / eject long-press must fire a plain tap (the telemetry API marks the action
 *     holdable=false, so sending hold_ms returns HOLD_NOT_ALLOWED = "未执行");
 *  2. a freshly entered, powered-down ship must show "一键启动" in the speedometer slot in real time,
 *     be tappable even when the frame has no usable power block, and start with the power command.
 * Not part of the APK build.
 */
public class PreviewActions {
    private static int pass = 0, fail = 0;

    public static void run(int w, int h, String dir) throws Exception {
        // --- 1. self-destruct long press -> tap action
        CockpitView v = shipView(w, h);
        Cap cap = new Cap();
        v.setListener(cap);
        v.setPage(1);
        Thread.sleep(320);
        float[] r = btnRect(v, "v_self_destruct");
        float cx = (r[0] + r[2]) / 2f, cy = (r[1] + r[3]) / 2f;
        touch(v, MotionEvent.ACTION_DOWN, cx, cy);
        check("press arms the hold button", get(v, "holdBtn") != null);
        set(v, "holdStart", System.currentTimeMillis() - 5000L);   // pretend 5 s elapsed
        invoke(v, "tickHold");
        check("self-destruct fires as tap (no hold_ms)", "v_self_destruct".equals(cap.tap) && cap.holds == 0);
        touch(v, MotionEvent.ACTION_UP, cx, cy);
        check("releasing after fired sends nothing more", cap.taps == 1 && cap.holds == 0);

        // eject has the same tap-only problem (it sits on the weapons page)
        v.setPage(3);
        Thread.sleep(320);
        float[] er = btnRect(v, "v_eject");
        touch(v, MotionEvent.ACTION_DOWN, (er[0] + er[2]) / 2f, (er[1] + er[3]) / 2f);
        set(v, "holdStart", System.currentTimeMillis() - 5000L);
        invoke(v, "tickHold");
        check("eject fires as tap (no hold_ms)", "v_eject".equals(cap.tap) && cap.holds == 0);
        touch(v, MotionEvent.ACTION_UP, (er[0] + er[2]) / 2f, (er[1] + er[3]) / 2f);

        // --- 2. powered-down ship shows and accepts one-key start
        Snapshot cold = sample();
        makeCold(cold);
        cold.pwPwr = false; cold.pwWpn = false; cold.pwThr = false; cold.pwShld = false;
        cold.pwCool = false; cold.pwLife = false; cold.pwGrav = false; cold.pwRadr = false; cold.pwEmit = false;
        cold.annPwr = "ANNUNCIATOR_STATE_OFF";

        CockpitView s = shipView(w, h);
        Cap sc = new Cap();
        s.setListener(sc);
        s.setSnapshot(cold);
        Thread.sleep(300);
        write(s, w, h, new File(dir, "cold-start.png"));

        float[] sr = (float[]) get(s, "speedoR");
        float sx = (sr[0] + sr[2]) / 2f, sy = (sr[1] + sr[3]) / 2f;
        check("cold ship: power reported off", !cold.powerOn());
        touch(s, MotionEvent.ACTION_DOWN, sx, sy);
        touch(s, MotionEvent.ACTION_UP, sx, sy);
        check("cold ship: one-key start tappable and sends power set on", "v_power_set_on".equals(sc.tap) && sc.taps == 1);

        // stale reactor flag: power.powerplants still true but the main-power annunciator says OFF
        Snapshot stale = sample();
        makeCold(stale);
        stale.annPwr = "ANNUNCIATOR_STATE_OFF";
        check("stale reactor flag + pwr OFF counts as powered down", !stale.powerOn());
        s.setSnapshot(stale);
        Thread.sleep(260);
        touch(s, MotionEvent.ACTION_DOWN, sx, sy);
        touch(s, MotionEvent.ACTION_UP, sx, sy);
        check("stale reactor flag: start button still shown and tappable", sc.taps == 2 && "v_power_set_on".equals(sc.tap));

        // no power block in the frame at all: still draw / accept start
        Snapshot none = sample();
        makeCold(none);
        none.hasPower = false;
        none.annPwr = "";
        check("frame without power block counts as powered down", !none.powerOn());
        s.setSnapshot(none);
        Thread.sleep(260);
        touch(s, MotionEvent.ACTION_DOWN, sx, sy);
        touch(s, MotionEvent.ACTION_UP, sx, sy);
        check("no power block: start button tappable", sc.taps == 3 && "v_power_set_on".equals(sc.tap));

        // v16.5.0 — exactly what the game sends the first time you board a cold ship:
        //   (a) no power block yet, warning panel says NOMINAL (no fault) and HUD settings linger
        Snapshot firstBoard = sample();
        makeCold(firstBoard);
        firstBoard.hasPower = false;
        firstBoard.annPwr = "ANNUNCIATOR_STATE_NOMINAL";
        for (String k : firstBoard.setEnabled.keySet()) firstBoard.setActive.put(k, true);
        firstBoard.nightVision = true;
        check("first board (no power block, pwr NOMINAL, HUD prefs on): powered down", !firstBoard.powerOn());
        firstBoard.shipMaker = "firstBoard";        // force a mode-independent state change
        s.setSnapshot(firstBoard);
        Thread.sleep(260);
        float[] sr2 = (float[]) get(s, "speedoR");
        touch(s, MotionEvent.ACTION_DOWN, (sr2[0] + sr2[2]) / 2f, (sr2[1] + sr2[3]) / 2f);
        touch(s, MotionEvent.ACTION_UP, (sr2[0] + sr2[2]) / 2f, (sr2[1] + sr2[3]) / 2f);
        check("first board: one-key start shows and sends power set on", sc.taps == 4 && "v_power_set_on".equals(sc.tap));

        //   (b) power block present but only the reactor flag lingers true (the old false-positive)
        Snapshot firstBoard2 = sample();
        makeCold(firstBoard2);
        firstBoard2.pwPwr = true; firstBoard2.pwWpn = false; firstBoard2.pwThr = false;
        firstBoard2.pwShld = false; firstBoard2.pwCool = false; firstBoard2.pwRadr = false;
        firstBoard2.pwLife = false; firstBoard2.pwGrav = false; firstBoard2.pwEmit = false;
        firstBoard2.annPwr = "ANNUNCIATOR_STATE_NOMINAL";
        check("first board (stale reactor flag only, pwr NOMINAL): powered down", !firstBoard2.powerOn());
        check("annunciator pwr reports OFF while powered down",
                "ANNUNCIATOR_STATE_OFF".equals(firstBoard2.annEffective("pwr")));
        s.setSnapshot(firstBoard2);
        Thread.sleep(260);
        touch(s, MotionEvent.ACTION_DOWN, (sr2[0] + sr2[2]) / 2f, (sr2[1] + sr2[3]) / 2f);
        touch(s, MotionEvent.ACTION_UP, (sr2[0] + sr2[2]) / 2f, (sr2[1] + sr2[3]) / 2f);
        check("first board (stale reactor): one-key start tappable", sc.taps == 5 && "v_power_set_on".equals(sc.tap));

        // v16.6.0: stale weapon / shield values from the previous ship are not power evidence
        Snapshot staleWpn = sample();
        makeCold(staleWpn);
        staleWpn.hasPower = false;
        staleWpn.annPwr = "ANNUNCIATOR_STATE_NOMINAL";
        staleWpn.hasWeapons = true; staleWpn.wpnPowered = 4; staleWpn.wpnReady = 4;
        staleWpn.hasShield = true; staleWpn.shieldLevel = 1f;
        check("cold ship (no power block, stale weapons + full shield): powered down", !staleWpn.powerOn());

        // v16.6.0: reactor + four passive groups (5 of 9) still counts as a cold ship
        Snapshot passive = sample();
        makeCold(passive);
        passive.pwPwr = true; passive.pwCool = true; passive.pwLife = true; passive.pwGrav = true; passive.pwRadr = true;
        passive.pwWpn = false; passive.pwThr = false; passive.pwShld = false; passive.pwEmit = false;
        passive.annPwr = "ANNUNCIATOR_STATE_NOMINAL";
        check("cold ship (reactor + 4 passive groups only): powered down", !passive.powerOn());

        // six groups on (reactor + engines + weapons + shields + coolers + emitters) = a powered ship
        Snapshot groups = sample();
        makeCold(groups);
        groups.pwPwr = true; groups.pwThr = true; groups.pwWpn = true; groups.pwShld = true;
        groups.pwCool = true; groups.pwEmit = true;
        groups.pwLife = false; groups.pwGrav = false; groups.pwRadr = false;
        groups.annPwr = "ANNUNCIATOR_STATE_NOMINAL";
        check("six power groups on: powered", groups.powerOn());
        // moving is independent proof even if the power block lingers with fewer groups
        Snapshot moving = sample();
        makeCold(moving);
        moving.hasPower = false; moving.hasSpeed = true; moving.speed = 42f;
        check("moving ship: powered", moving.powerOn());

        // power restored: speedometer returns, tapping the slot no longer starts anything
        Snapshot on = sample();
        s.setSnapshot(on);
        Thread.sleep(300);
        touch(s, MotionEvent.ACTION_DOWN, sx, sy);
        touch(s, MotionEvent.ACTION_UP, sx, sy);
        check("power on: slot is the speedometer again (tap sends nothing)", sc.taps == 5);
        check("annunciator pwr follows main power", "ANNUNCIATOR_STATE_NOMINAL".equals(on.annEffective("pwr"))
                && "ANNUNCIATOR_STATE_OFF".equals(stale.annEffective("pwr")));

        // --- 3. update prompt + language panel "检测新版本" button
        Cap uc = new Cap();
        s.setListener(uc);
        s.setSnapshot(sample());
        s.setLangOpen(true);
        Thread.sleep(260);
        write(s, w, h, new File(dir, "lang-update.png"));
        float[] cr = (float[]) get(s, "langCheckR");
        touch(s, MotionEvent.ACTION_DOWN, (cr[0] + cr[2]) / 2f, (cr[1] + cr[3]) / 2f);
        touch(s, MotionEvent.ACTION_UP, (cr[0] + cr[2]) / 2f, (cr[1] + cr[3]) / 2f);
        check("language panel check button calls onCheckUpdate", uc.checks == 1);

        s.promptUpdate("16.6.0", "https://example.test/release", "https://example.test/StarBox.apk");
        check("promptUpdate opens the modal", s.isUpdateOpen());
        Thread.sleep(260);
        write(s, w, h, new File(dir, "update-prompt.png"));
        float[] yr = (float[]) get(s, "updateYesR"), nr = (float[]) get(s, "updateNoR");
        touch(s, MotionEvent.ACTION_DOWN, (nr[0] + nr[2]) / 2f, (nr[1] + nr[3]) / 2f);
        touch(s, MotionEvent.ACTION_UP, (nr[0] + nr[2]) / 2f, (nr[1] + nr[3]) / 2f);
        check("update 否 closes and reports skip", !s.isUpdateOpen() && uc.updateCalls == 1
                && !uc.updateYes && "16.6.0".equals(uc.updateVer));
        check("update 否 leaves the language panel open", s.isLangOpen());

        s.promptUpdate("16.6.0", "https://example.test/release", "");
        Thread.sleep(120);
        yr = (float[]) get(s, "updateYesR");
        touch(s, MotionEvent.ACTION_DOWN, (yr[0] + yr[2]) / 2f, (yr[1] + yr[3]) / 2f);
        touch(s, MotionEvent.ACTION_UP, (yr[0] + yr[2]) / 2f, (yr[1] + yr[3]) / 2f);
        check("update 是 opens the release page when there is no APK asset", uc.updateCalls == 2
                && uc.updateYes && "https://example.test/release".equals(uc.updateUrl));
        s.promptUpdate("16.6.0", "https://example.test/release", "https://example.test/StarBox.apk");
        yr = (float[]) get(s, "updateYesR");
        touch(s, MotionEvent.ACTION_DOWN, (yr[0] + yr[2]) / 2f, (yr[1] + yr[3]) / 2f);
        touch(s, MotionEvent.ACTION_UP, (yr[0] + yr[2]) / 2f, (yr[1] + yr[3]) / 2f);
        check("update 是 prefers the direct APK link", uc.updateCalls == 3
                && "https://example.test/StarBox.apk".equals(uc.updateUrl));

        turretChecks(w, h);

        System.out.println("action checks: " + pass + " passed, " + fail + " failed");
        if (fail > 0) throw new AssertionError(fail + " action check(s) failed");
    }

    // ---- remote-turret single-key cycle: per-ship/seat count, truthful exit guidance and rollback
    private static void turretChecks(int w, int h) throws Exception {
        // --- 1. single-turret ship (Paladin co-pilot): enter → press again gives the exit guidance
        // (measured live: the official API lists no exit action, so nothing may be fired)
        CockpitView v = shipView(w, h);
        Cap cap = new Cap();
        v.setListener(cap);
        Snapshot s = turretSeated("ANVL_Paladin");
        v.setSnapshot(s);
        // the game's generic seat list always exposes all three enter slots and no exit action
        v.setAvailableActions(new HashSet<>(Arrays.asList(
                "v_enter_remote_turret_1", "v_enter_remote_turret_2", "v_enter_remote_turret_3")));
        check("Paladin starts at enter turret 1", "进入炮塔 1".equals(btnVal(v, "__turret")));
        fire(v, "__turret");
        check("Paladin press 1 enters turret 1", "v_enter_remote_turret_1".equals(cap.tap) && cap.taps == 1);
        check("Paladin has one remote turret: next press shows exit", "退出炮塔".equals(btnVal(v, "__turret")));

        // telemetry confirms the remote turret; the list still has only the three enter actions
        s = turretSeated("ANVL_Paladin"); s.hasTurret = true; s.operatorMode = "ACTOR_OPERATOR_MODE_TURRET";
        v.setSnapshot(s);
        check("turret seat keeps the exit state after a list refresh", "退出炮塔".equals(btnVal(v, "__turret")));
        int before = notifCount(v);
        fire(v, "__turret");
        check("no exit action is listed: pressing 退出炮塔 sends nothing (never a doomed turret_remote_exit)",
                cap.taps == 1 && "v_enter_remote_turret_1".equals(cap.tap) && cap.holds == 0);
        check("pressing 退出炮塔 explains the in-game Y key",
                notifCount(v) == before + 1 && lastNotif(v).contains("Y"));
        check("guidance is a warning and never a seat exit", lastNotifLevel(v) == 2
                && !"v_emergency_exit".equals(cap.tap) && !"v_eject".equals(cap.tap));
        check("the button stays on 退出炮塔 while telemetry still reports the turret",
                "退出炮塔".equals(btnVal(v, "__turret")));
        fire(v, "__turret");
        check("pressing again repeats the guidance without firing anything", cap.taps == 1 && notifCount(v) == before + 2);

        // the pilot leaves the turret with the game's own key: telemetry leaves the turret → button resets
        v.setSnapshot(turretSeated("ANVL_Paladin"));
        check("leaving the turret (in-game Y) resets the button to enter turret 1",
                "进入炮塔 1".equals(btnVal(v, "__turret")));
        fire(v, "__turret");
        check("press after leaving enters turret 1 again", "v_enter_remote_turret_1".equals(cap.tap) && cap.taps == 2);

        // --- 1b. a game build that DOES list an exit action: it is fired as before
        CockpitView e = shipView(w, h);
        Cap ec = new Cap();
        e.setListener(ec);
        e.setSnapshot(turretSeated("ANVL_Paladin"));
        e.setAvailableActions(new HashSet<>(Arrays.asList(
                "v_enter_remote_turret_1", "turret_remote_exit")));
        fire(e, "__turret");
        Snapshot ein = turretSeated("ANVL_Paladin"); ein.hasTurret = true;
        e.setSnapshot(ein);
        fire(e, "__turret");
        check("a listed exit action is fired when the game exposes one",
                "turret_remote_exit".equals(ec.tap) && ec.taps == 2
                        && "进入炮塔 1".equals(btnVal(e, "__turret")));
        // the game rejects it: reported with the bridge's message and the button returns to exit
        e.onTurretActionResult("turret_remote_exit", false, "RATE_LIMITED");
        check("rejected exit reports the bridge reason and stays on 退出炮塔",
                lastNotif(e).contains("RATE_LIMITED") && "退出炮塔".equals(btnVal(e, "__turret")));

        // --- 2. two-turret ship (C2): enter 1 → enter 2 → exit guidance
        CockpitView c = shipView(w, h);
        Cap cc = new Cap();
        c.setListener(cc);
        c.setSnapshot(turretSeated("CRUS_Starlifter_C2"));
        c.setAvailableActions(new HashSet<>(Arrays.asList(
                "v_enter_remote_turret_1", "v_enter_remote_turret_2", "v_enter_remote_turret_3")));
        check("C2 starts at enter turret 1", "进入炮塔 1".equals(btnVal(c, "__turret")));
        fire(c, "__turret");
        check("C2 press 1 enters turret 1", "v_enter_remote_turret_1".equals(cc.tap) && cc.taps == 1);
        check("C2 after turret 1 offers turret 2", "进入炮塔 2".equals(btnVal(c, "__turret")));
        Snapshot cin = turretSeated("CRUS_Starlifter_C2");
        cin.hasTurret = true; cin.operatorMode = "ACTOR_OPERATOR_MODE_TURRET";
        c.setSnapshot(cin);
        fire(c, "__turret");
        check("C2 press 2 enters turret 2", "v_enter_remote_turret_2".equals(cc.tap) && cc.taps == 2);
        check("C2 after the last turret offers exit", "退出炮塔".equals(btnVal(c, "__turret")));
        fire(c, "__turret");
        check("C2 press 3 sends nothing and explains the in-game key",
                cc.taps == 2 && lastNotif(c).contains("Y") && "退出炮塔".equals(btnVal(c, "__turret")));
        c.setSnapshot(turretSeated("CRUS_Starlifter_C2"));
        check("C2 leaving the turret returns to turret 1", "进入炮塔 1".equals(btnVal(c, "__turret")));

        // --- 3. rejected next-turret action shrinks the count and leaves the exit state reachable
        CockpitView r = shipView(w, h);
        Cap rc = new Cap();
        r.setListener(rc);
        r.setSnapshot(turretSeated("RSI_Aurora_Mk2"));     // unknown ship: uses the list count
        r.setAvailableActions(new HashSet<>(Arrays.asList(
                "v_enter_remote_turret_1", "v_enter_remote_turret_2", "v_enter_remote_turret_3")));
        fire(r, "__turret");
        Snapshot rin = turretSeated("RSI_Aurora_Mk2"); rin.hasTurret = true;
        r.setSnapshot(rin);
        fire(r, "__turret");
        check("speculative turret 2 was sent", "v_enter_remote_turret_2".equals(rc.tap) && rc.taps == 2);
        r.onTurretActionResult("v_enter_remote_turret_2", false, "FAILED");
        check("rejected turret 2 shrinks the count and explains the exit key instead of firing",
                rc.taps == 2 && lastNotif(r).contains("Y") && "退出炮塔".equals(btnVal(r, "__turret")));
        r.setAvailableActions(new HashSet<>(Arrays.asList("v_enter_remote_turret_1")));
        check("rejected turret 2 shrinks the turret count",
                Integer.valueOf(1).equals(get(r, "turretSeen")));
        r.setSnapshot(turretSeated("RSI_Aurora_Mk2"));
        check("rejected turret 2: leaving the turret returns to enter turret 1",
                "进入炮塔 1".equals(btnVal(r, "__turret")));

        // --- 4. from a normal seat with no turret telemetry, never send a seat exit
        CockpitView n = shipView(w, h);
        Cap nc = new Cap();
        n.setListener(nc);
        n.setSnapshot(turretSeated("ANVL_Paladin"));
        n.setAvailableActions(new HashSet<>(Arrays.asList("v_enter_remote_turret_1")));
        fire(n, "__turret");
        int tapsAfterEnter = nc.taps;
        set(n, "turretCmdAt", System.currentTimeMillis() - 5000L);
        fire(n, "__turret");
        check("no seat exit is ever sent while telemetry says we are seated, not in a turret",
                nc.taps == tapsAfterEnter + 1 && "v_enter_remote_turret_1".equals(nc.tap)
                        && !"v_eject".equals(nc.tap) && !"v_emergency_exit".equals(nc.tap)
                        && !"v_exit_seat".equals(nc.tap));

        // --- 5. game-side exit / LEAVE_SEAT resets the button instead of leaving it on exit
        CockpitView m = shipView(w, h);
        Cap mc = new Cap();
        m.setListener(mc);
        m.setSnapshot(turretSeated("ANVL_Paladin"));
        m.setAvailableActions(new HashSet<>(Arrays.asList("v_enter_remote_turret_1")));
        fire(m, "__turret");
        Snapshot min = turretSeated("ANVL_Paladin"); min.hasTurret = true;
        m.setSnapshot(min);
        check("stuck guard: button is on exit while inside the turret", "退出炮塔".equals(btnVal(m, "__turret")));
        m.setSnapshot(turretSeated("ANVL_Paladin"));
        check("manual exit in game resets the button to enter turret 1",
                "进入炮塔 1".equals(btnVal(m, "__turret")));
    }

    private static List<?> notifs(CockpitView v) throws Exception {
        return (List<?>) get(v, "notifs");
    }

    private static int notifCount(CockpitView v) throws Exception {
        return notifs(v).size();
    }

    private static String lastNotif(CockpitView v) throws Exception {
        List<?> l = notifs(v);
        if (l.isEmpty()) return "";
        Object it = l.get(l.size() - 1);
        Field f = it.getClass().getField("text");
        return String.valueOf(f.get(it));
    }

    private static int lastNotifLevel(CockpitView v) throws Exception {
        List<?> l = notifs(v);
        if (l.isEmpty()) return -1;
        Object it = l.get(l.size() - 1);
        Field f = it.getClass().getField("level");
        return (Integer) f.get(it);
    }

    private static Snapshot turretSeated(String shipClass) throws Exception {
        Snapshot s = baseSeated();
        s.shipClass = shipClass;
        return s;
    }

    private static Snapshot baseSeated() throws Exception {
        Snapshot s = sample();
        s.hasActor = true; s.locomotion = "ACTOR_LOCOMOTION_STATE_SEATED";
        s.crewRole = "ACTOR_CREW_ROLE_CREW"; s.seatName = "Copilot";
        s.operatorMode = "ACTOR_OPERATOR_MODE_INACTIVE"; s.hasTurret = false;
        return s;
    }

    private static String btnVal(CockpitView v, String id) throws Exception {
        for (Object b : (List<?>) get(v, "all")) {
            if (id.equals(get(b, "id"))) return String.valueOf(get(b, "value"));
        }
        return null;
    }

    private static void fire(CockpitView v, String key) throws Exception {
        Method m = CockpitView.class.getDeclaredMethod("fire", String.class);
        m.setAccessible(true);
        m.invoke(v, key);
    }

    /** Strip the powered-flight evidence from the sample snapshot to model a cold, just-boarded ship. */
    private static void makeCold(Snapshot s) {
        s.hasShield = true; s.shieldLevel = 0f; s.shieldFaces = new float[]{0f};
        s.hasSpeed = true; s.speed = 0f;
        s.hasWeapons = true; s.wpnReady = 0; s.wpnTotal = 4; s.wpnPowered = 0;
        for (String k : s.setEnabled.keySet()) s.setActive.put(k, false);
        s.nightVision = false; s.advHudScm = false; s.advHudNav = false;
    }

    // ---------------------------------------------------------------- helpers
    private static class Cap implements CockpitView.Listener {
        String tap = null, hold = null;
        int holdMs = -1, taps = 0, holds = 0;
        public void onFireAction(String action) { tap = action; taps++; }
        public void onFireActionHold(String action, int ms) { hold = action; holdMs = ms; holds++; }
        public void onRefreshActions() {}
        public void onPageChanged(int page) {}
        public void onSettingsRequested() {}
        public void onNotifSettingsChanged(Set<String> enabled) {}
        public void onFavoritesChanged(List<String> favorites) {}
        public void onSlotsChanged(String shipCsv, String playerCsv) {}
        public void onCatalogOrderChanged(String csv) {}
        public void onEmoteOrderChanged(String csv) {}
        public void onVitalSlotsChanged(String csv) {}
        public void onLanguageChanged(String code) {}
        public void onThemeChanged(boolean followShip, String key) {}
        public void onInputRequested(String field, String current) {}
        public void onLinkApply(String host, String passphrase, String token) {}
        int checks = 0, updateCalls = 0;
        boolean updateYes = false;
        String updateVer = "", updateUrl = "";
        public void onCheckUpdate() { checks++; }
        public void onUpdateChoice(boolean update, String version, String url) {
            updateCalls++; updateYes = update;
            updateVer = version == null ? "" : version;
            updateUrl = url == null ? "" : url;
        }
    }

    private static Snapshot sample() throws Exception {
        Method m = Preview.class.getDeclaredMethod("sample");
        m.setAccessible(true);
        return (Snapshot) m.invoke(null);
    }

    private static CockpitView shipView(int w, int h) throws Exception {
        CockpitView v = new CockpitView(new Context());
        v.setInstantMode(true);
        v.setIntroElapsed(999999L);
        v.setSnapshot(sample());
        v.onSizeChanged(w, h, 0, 0);
        return v;
    }

    private static float[] btnRect(CockpitView v, String id) throws Exception {
        Field fa = CockpitView.class.getDeclaredField("all");
        fa.setAccessible(true);
        for (Object b : (List<?>) fa.get(v)) {
            Field fi = b.getClass().getDeclaredField("id");
            fi.setAccessible(true);
            if (id.equals(fi.get(b))) {
                Field fr = b.getClass().getDeclaredField("r");
                fr.setAccessible(true);
                return (float[]) fr.get(b);
            }
        }
        throw new AssertionError("button not found: " + id);
    }

    /** Touch coordinates are given in virtual canvas units; MotionEvent arrives in screen pixels. */
    private static void touch(CockpitView v, int action, float x, float y) throws Exception {
        float sc = (Float) get(v, "scale");
        v.onTouchEvent(new MotionEvent(action, x * sc, y * sc));
    }

    private static Object get(Object o, String name) throws Exception {
        Field f = o.getClass().getDeclaredField(name);
        f.setAccessible(true);
        return f.get(o);
    }

    private static void set(Object o, String name, Object value) throws Exception {
        Field f = o.getClass().getDeclaredField(name);
        f.setAccessible(true);
        f.set(o, value);
    }

    private static void invoke(Object o, String name) throws Exception {
        Method m = o.getClass().getDeclaredMethod(name);
        m.setAccessible(true);
        m.invoke(o);
    }

    private static void write(CockpitView v, int w, int h, File f) throws Exception {
        BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB);
        v.onDraw(new Canvas(img));
        ImageIO.write(img, "png", f);
    }

    private static void check(String what, boolean ok) {
        if (ok) pass++; else { fail++; System.out.println("  FAIL: " + what); }
    }
}
