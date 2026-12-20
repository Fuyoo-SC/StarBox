package com.scmfd.app;

import android.content.Context;
import android.graphics.Canvas;
import android.view.MotionEvent;

import java.awt.image.BufferedImage;
import java.io.File;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.ArrayList;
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

        // reactor + one more group really on = powered even before weapons/shields come up
        Snapshot groups = sample();
        makeCold(groups);
        groups.pwWpn = false; groups.pwThr = true; groups.pwShld = false; groups.pwCool = false;
        groups.pwLife = false; groups.pwGrav = false; groups.pwRadr = false; groups.pwEmit = false;
        groups.annPwr = "ANNUNCIATOR_STATE_NOMINAL";
        check("reactor + engines on: powered", groups.powerOn());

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

        System.out.println("action checks: " + pass + " passed, " + fail + " failed");
        if (fail > 0) throw new AssertionError(fail + " action check(s) failed");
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
        public void onLanguageChanged(String code) {}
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
