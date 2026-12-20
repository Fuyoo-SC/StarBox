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
        v.onTouchEvent(new MotionEvent(MotionEvent.ACTION_DOWN, cx, cy));
        check("press arms the hold button", get(v, "holdBtn") != null);
        check("hold press starts the charge-up sound at 1.0x", cap.pStarts == 1 && Math.abs(cap.pRate - 1f) < 1e-4f);
        set(v, "holdStart", System.currentTimeMillis() - 5000L);   // pretend 5 s elapsed
        invoke(v, "tickHold");
        check("self-destruct fires as tap (no hold_ms)", "v_self_destruct".equals(cap.tap) && cap.holds == 0);
        v.onTouchEvent(new MotionEvent(MotionEvent.ACTION_UP, cx, cy));
        check("releasing after fired sends nothing more", cap.taps == 1 && cap.holds == 0);
        check("completed sweep is not cut short", cap.pStops == 0);

        // eject has the same tap-only problem (it sits on the weapons page)
        v.setPage(3);
        Thread.sleep(320);
        float[] er = btnRect(v, "v_eject");
        v.onTouchEvent(new MotionEvent(MotionEvent.ACTION_DOWN, (er[0] + er[2]) / 2f, (er[1] + er[3]) / 2f));
        set(v, "holdStart", System.currentTimeMillis() - 5000L);
        invoke(v, "tickHold");
        check("eject fires as tap (no hold_ms)", "v_eject".equals(cap.tap) && cap.holds == 0);
        v.onTouchEvent(new MotionEvent(MotionEvent.ACTION_UP, (er[0] + er[2]) / 2f, (er[1] + er[3]) / 2f));

        // releasing a hold button early cancels the progress and stops the sweep
        v.setPage(1);
        Thread.sleep(320);
        int tapsBefore = cap.taps, startsBefore = cap.pStarts;
        v.onTouchEvent(new MotionEvent(MotionEvent.ACTION_DOWN, cx, cy));
        v.onTouchEvent(new MotionEvent(MotionEvent.ACTION_UP, cx, cy));
        check("early release stops the charge-up sound and sends nothing",
                cap.pStarts == startsBefore + 1 && cap.pStops == 1 && cap.taps == tapsBefore);

        // --- 2. powered-down ship shows and accepts one-key start
        Snapshot cold = sample();
        cold.pwPwr = false; cold.pwWpn = false; cold.pwThr = false; cold.pwShld = false;
        cold.pwCool = false; cold.pwLife = false; cold.pwGrav = false; cold.pwRadr = false; cold.pwEmit = false;
        cold.annPwr = "ANNUNCIATOR_STATE_OFF";
        cold.speed = 0f;

        CockpitView s = shipView(w, h);
        Cap sc = new Cap();
        s.setListener(sc);
        s.setSnapshot(cold);
        Thread.sleep(300);
        write(s, w, h, new File(dir, "cold-start.png"));

        float[] sr = (float[]) get(s, "speedoR");
        float sx = (sr[0] + sr[2]) / 2f, sy = (sr[1] + sr[3]) / 2f;
        check("cold ship: power reported off", !cold.powerOn());
        s.onTouchEvent(new MotionEvent(MotionEvent.ACTION_DOWN, sx, sy));
        s.onTouchEvent(new MotionEvent(MotionEvent.ACTION_UP, sx, sy));
        check("cold ship: one-key start tappable and sends power set on", "v_power_set_on".equals(sc.tap) && sc.taps == 1);
        check("one-key start plays the sweep sped up to the 1.3 s boot ring",
                sc.pStarts == 1 && sc.pRate > 1.1f && sc.pRate < 1.2f);

        // stale reactor flag: power.powerplants still true but the main-power annunciator says OFF
        Snapshot stale = sample();
        stale.annPwr = "ANNUNCIATOR_STATE_OFF";
        check("stale reactor flag + pwr OFF counts as powered down", !stale.powerOn());
        s.setSnapshot(stale);
        Thread.sleep(260);
        s.onTouchEvent(new MotionEvent(MotionEvent.ACTION_DOWN, sx, sy));
        s.onTouchEvent(new MotionEvent(MotionEvent.ACTION_UP, sx, sy));
        check("stale reactor flag: start button still shown and tappable", sc.taps == 2 && "v_power_set_on".equals(sc.tap));

        // no power block in the frame at all: still draw / accept start
        Snapshot none = sample();
        none.hasPower = false;
        none.pwPwr = false;
        none.annPwr = "";
        check("frame without power block counts as powered down", !none.powerOn());
        s.setSnapshot(none);
        Thread.sleep(260);
        s.onTouchEvent(new MotionEvent(MotionEvent.ACTION_DOWN, sx, sy));
        s.onTouchEvent(new MotionEvent(MotionEvent.ACTION_UP, sx, sy));
        check("no power block: start button tappable", sc.taps == 3 && "v_power_set_on".equals(sc.tap));

        // power restored: speedometer returns, tapping the slot no longer starts anything
        Snapshot on = sample();
        s.setSnapshot(on);
        Thread.sleep(300);
        s.onTouchEvent(new MotionEvent(MotionEvent.ACTION_DOWN, sx, sy));
        s.onTouchEvent(new MotionEvent(MotionEvent.ACTION_UP, sx, sy));
        check("power on: slot is the speedometer again (tap sends nothing)", sc.taps == 3);
        check("annunciator pwr follows main power", "ANNUNCIATOR_STATE_NOMINAL".equals(on.annEffective("pwr"))
                && "ANNUNCIATOR_STATE_OFF".equals(stale.annEffective("pwr")));

        System.out.println("action checks: " + pass + " passed, " + fail + " failed");
        if (fail > 0) throw new AssertionError(fail + " action check(s) failed");
    }

    // ---------------------------------------------------------------- helpers
    private static class Cap implements CockpitView.Listener {
        String tap = null, hold = null;
        int holdMs = -1, taps = 0, holds = 0, pStarts = 0, pStops = 0;
        float pRate = 0f;
        public void onFireAction(String action) { tap = action; taps++; }
        public void onFireActionHold(String action, int ms) { hold = action; holdMs = ms; holds++; }
        public void onRefreshActions() {}
        public void onPageChanged(int page) {}
        public void onSettingsRequested() {}
        public void onNotifSettingsChanged(Set<String> enabled) {}
        public void onFavoritesChanged(List<String> favorites) {}
        public void onSlotsChanged(String shipCsv, String playerCsv) {}
        public void onLanguageChanged(String code) {}
        public void onProgressSound(boolean start, float rate) {
            if (start) { pStarts++; pRate = rate; } else pStops++;
        }
        public void onInputRequested(String field, String current) {}
        public void onLinkApply(String host, String passphrase, String token) {}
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
