package com.scmfd.app;

import android.content.Context;
import android.graphics.Canvas;
import android.view.MotionEvent;

import java.awt.image.BufferedImage;
import java.io.File;
import java.lang.reflect.Field;
import java.lang.reflect.Method;
import java.util.List;

import javax.imageio.ImageIO;

/**
 * v16.9.5 desktop checks:
 *  1. the rebuilt on-foot cockpit matches the ship cockpit grid (side columns, bottom three keys,
 *     info panels, centre ring, caption zones) and the on-foot customiser has no category tabs;
 *  2. on-foot overall alert thresholds: health <60 % yellow, <30 % red, rising health green,
 *     green ending once health stops rising;
 *  3. overall alerts fade in and out quickly (~170 ms) instead of popping, cross-fade between
 *     levels, and leave no leftover layer/alpha once the condition is false.
 * Renders reference screenshots next to the checks. Not part of the APK build.
 */
public class PreviewV1695 {
    private static int pass = 0, fail = 0;

    @SuppressWarnings("unchecked")
    public static void run(int w, int h, String dir) throws Exception {
        Theme.apply("RSI", null);

        // ------------------------------------------------------------ 1. on-foot layout vs ship
        Snapshot shipQuiet = sample();
        shipQuiet.annProx = "ANNUNCIATOR_STATE_NOMINAL";
        CockpitView sv = new CockpitView(new Context());
        sv.setInstantMode(true);
        sv.setIntroElapsed(999999);
        sv.setSnapshot(shipQuiet);
        sv.onSizeChanged(w, h, 0, 0);

        CockpitView pv = footView(w, h, 82f);
        check("on-foot snapshot enters player mode", ((Integer) get(pv, "shownMode")) == 2);

        List<Object> sideL0 = (List<Object>) ((List<Object>) get(sv, "sideL")).get(0);
        List<Object> sideR0 = (List<Object>) ((List<Object>) get(sv, "sideR")).get(0);
        List<Object> em = (List<Object>) get(pv, "emoteBtns");
        boolean sameSides = em.size() == 8;
        for (int i = 0; i < 4 && sameSides; i++) {
            float[] a = (float[]) get(em.get(i), "r");
            float[] b = (float[]) get(sideL0.get(i), "r");
            float[] c = (float[]) get(em.get(i + 4), "r");
            float[] d = (float[]) get(sideR0.get(i), "r");
            sameSides = sameRect(a, b) && sameRect(c, d);
        }
        check("8 emote buttons reuse the ship side-column geometry exactly", sameSides);

        float[] atcR = (float[]) get(sv, "atcR"), speedoR = (float[]) get(sv, "speedoR"), modeR = (float[]) get(sv, "modeR");
        float[][] pr = (float[][]) get(pv, "playerBtnR");
        check("three bottom custom keys sit on the ship ATC / speed / master-mode grid",
                sameRect(pr[0], atcR) && sameRect(pr[1], speedoR) && sameRect(pr[2], modeR));
        check("left / right info panels match the ship panels",
                sameRect((float[]) get(pv, "panelLR"), (float[]) get(sv, "panelLR"))
                        && sameRect((float[]) get(pv, "panelRR"), (float[]) get(sv, "panelRR")));
        check("centre ring size and above / below caption zones match the ship cockpit",
                Math.abs(((Float) get(pv, "logoSize")) - ((Float) get(sv, "logoSize"))) < 0.01f
                        && sameRect((float[]) get(pv, "aboveR"), (float[]) get(sv, "aboveR"))
                        && sameRect((float[]) get(pv, "belowR"), (float[]) get(sv, "belowR")));
        render(pv, w, h);
        write(pv, w, h, new File(dir, "v1695-player-home.png"));

        pv.setPlayerPage(1);
        Thread.sleep(260);
        write(pv, w, h, new File(dir, "v1695-player-page2.png"));
        pv.setPlayerPage(0);
        pv.setCustomiser(true, 2);
        Thread.sleep(260);
        List<Object> tabs = (List<Object>) get(pv, "custTabR");
        List<Object> tiles = (List<Object>) get(pv, "custTiles");
        check("on-foot customiser has no category tabs and lists the on-foot actions",
                tabs.isEmpty() && tiles.size() >= 6);
        write(pv, w, h, new File(dir, "v1695-player-cust.png"));
        pv.setCustomiser(false, 2);
        Thread.sleep(40);

        // ------------------------------------------------------------ 2. on-foot alert thresholds
        Method level = CockpitView.class.getDeclaredMethod("playerAlertLevel", Snapshot.class, long.class);
        level.setAccessible(true);
        CockpitView lv = footView(w, h, 100f);
        check("on-foot health 60 % = no alert", ((Integer) level.invoke(lv, foot(60f), 1000L)) == 0);
        check("on-foot health 59 % = yellow", ((Integer) level.invoke(lv, foot(59f), 1000L)) == 1);
        check("on-foot health 30 % = yellow", ((Integer) level.invoke(lv, foot(30.01f), 1000L)) == 1);
        check("on-foot health 29 % = red", ((Integer) level.invoke(lv, foot(29f), 1000L)) == 3);
        check("on-foot health 30 % = yellow (not red)", ((Integer) level.invoke(lv, foot(30f), 1000L)) == 1);
        check("on-foot health 80 % = no alert", ((Integer) level.invoke(lv, foot(80f), 1000L)) == 0);

        // recovery tracking through the real helper
        Method track = CockpitView.class.getDeclaredMethod("trackPlayerRecovery", Snapshot.class, long.class);
        track.setAccessible(true);
        CockpitView rv = footView(w, h, 100f);
        track.invoke(rv, foot(50f), 1000L);
        check("falling / steady health starts no recovery", ((Integer) level.invoke(rv, foot(50f), 1500L)) == 1);
        track.invoke(rv, foot(55f), 2000L);
        check("rising health switches to the green recovery alert",
                ((Integer) level.invoke(rv, foot(55f), 2100L)) == 4);
        check("green recovery ends on its own once health stops rising",
                ((Integer) level.invoke(rv, foot(55f), 3000L)) == 1);

        // ------------------------------------------------------------ 3. on-foot alert fade + render
        CockpitView av = footView(w, h, 82f);
        settle(av, w, h);
        check("on-foot normal state has no alert", ((Integer) get(av, "curAlert")) == 0);

        av.setSnapshot(foot(55f));
        render(av, w, h);
        check("on-foot low health first frame: yellow alert starts from zero alpha",
                ((Integer) get(av, "curAlert")) == 1 && ((Float) get(av, "alertAlpha")) < 0.05f);
        Thread.sleep(230);
        render(av, w, h);
        check("on-foot yellow alert fades fully in", ((Float) get(av, "alertAlpha")) > 0.999f);
        write(av, w, h, new File(dir, "v1695-player-yellow.png"));

        av.setSnapshot(foot(25f));
        settle(av, w, h);
        check("on-foot critical health shows red", ((Integer) get(av, "curAlert")) == 3);
        write(av, w, h, new File(dir, "v1695-player-red.png"));

        av.setSnapshot(foot(45f));
        render(av, w, h);
        check("healing: first frame after health rises starts green from zero",
                ((Integer) get(av, "curAlert")) == 4 && ((Float) get(av, "alertAlpha")) < 0.05f
                        && ((Integer) get(av, "alertPrev")) == 3);
        Thread.sleep(230);
        render(av, w, h);
        check("healing: green alert fully in, red layer cleared",
                ((Integer) get(av, "curAlert")) == 4 && ((Float) get(av, "alertAlpha")) > 0.999f
                        && ((Integer) get(av, "alertPrev")) == 0);
        write(av, w, h, new File(dir, "v1695-player-green.png"));

        // recovery stops (health stays at 55 %): green crosses back to yellow with a quick fade
        Thread.sleep(1100);
        render(av, w, h);
        check("recovery stopped: green fades out into the yellow health alert",
                ((Integer) get(av, "curAlert")) == 1 && ((Integer) get(av, "alertPrev")) == 4
                        && ((Float) get(av, "alertAlpha")) < 0.05f && ((Float) get(av, "alertPrevAlpha")) > 0.8f);
        Thread.sleep(230);
        render(av, w, h);
        check("green layer is fully gone after the fade", ((Integer) get(av, "alertPrev")) == 0
                && ((Float) get(av, "alertPrevAlpha")) == 0f && ((Float) get(av, "alertAlpha")) > 0.999f);

        // healing to a healthy value: the green recovery notice plays, then ends once health stops rising
        av.setSnapshot(foot(82f));
        render(av, w, h);
        check("healed to full: recovery notice starts as green from zero alpha",
                ((Integer) get(av, "curAlert")) == 4 && ((Float) get(av, "alertAlpha")) < 0.05f
                        && ((Integer) get(av, "alertPrev")) == 1);
        Thread.sleep(230);
        render(av, w, h);
        check("healed to full: green notice fully in", ((Float) get(av, "alertAlpha")) > 0.999f
                && ((Integer) get(av, "curAlert")) == 4);
        Thread.sleep(1100);
        render(av, w, h);
        check("recovery finished: green starts fading out and no condition remains",
                ((Integer) get(av, "curAlert")) == 0 && ((Float) get(av, "alertAlpha")) == 0f
                        && ((Integer) get(av, "alertPrev")) == 4 && ((Float) get(av, "alertPrevAlpha")) > 0.9f);
        Thread.sleep(30);
        render(av, w, h);
        float outMid = (Float) get(av, "alertPrevAlpha");
        check("on-foot alert off: partial fade-out mid-way", outMid > 0.005f && outMid < 0.95f);
        Thread.sleep(230);
        render(av, w, h);
        check("on-foot alert off: all alert layers and alphas end at zero",
                ((Integer) get(av, "curAlert")) == 0 && ((Integer) get(av, "alertPrev")) == 0
                        && ((Float) get(av, "alertAlpha")) == 0f && ((Float) get(av, "alertPrevAlpha")) == 0f);

        // ------------------------------------------------------------ 4. ship alert quick fade in/out
        CockpitView sv2 = new CockpitView(new Context());
        sv2.setInstantMode(true);
        sv2.setIntroElapsed(999999);
        sv2.setSnapshot(shipQuiet);
        sv2.onSizeChanged(w, h, 0, 0);
        settle(sv2, w, h);

        Snapshot red = sample();
        red.annProx = "ANNUNCIATOR_STATE_NOMINAL";
        red.masterMode = "VEHICLE_MASTER_MODE_SCM";
        red.hasShield = true; red.shieldLevel = 1f; red.shieldFaces = new float[]{1f}; red.health = 0.45f;
        sv2.setSnapshot(red);
        render(sv2, w, h);
        check("ship alert on: red alert starts from zero alpha (no pop)",
                ((Integer) get(sv2, "curAlert")) == 3 && ((Float) get(sv2, "alertAlpha")) < 0.02f);
        Thread.sleep(30);
        render(sv2, w, h);
        float inMid = (Float) get(sv2, "alertAlpha");
        check("ship alert on: fading in quickly mid-way", inMid > 0.05f && inMid < 0.98f);
        Thread.sleep(120);
        render(sv2, w, h);
        check("ship alert on: fully visible after ~170 ms", ((Float) get(sv2, "alertAlpha")) > 0.999f
                && ((Integer) get(sv2, "alertPrev")) == 0);
        write(sv2, w, h, new File(dir, "v1695-alert-red.png"));

        // yellow → red level change cross-fades instead of popping
        sv2.setSnapshot(shipQuiet);
        settle(sv2, w, h);
        Snapshot yellow = sample();
        yellow.annProx = "ANNUNCIATOR_STATE_NOMINAL";
        yellow.masterMode = "VEHICLE_MASTER_MODE_SCM";
        yellow.hasShield = true; yellow.shieldLevel = 0.30f; yellow.shieldFaces = new float[]{0.30f}; yellow.health = 0.86f;
        sv2.setSnapshot(yellow);
        settle(sv2, w, h);
        check("ship yellow alert active before the level change", ((Integer) get(sv2, "curAlert")) == 1);
        sv2.setSnapshot(red);
        render(sv2, w, h);
        check("level change: red starts from zero while yellow holds the previous layer",
                ((Integer) get(sv2, "curAlert")) == 3 && ((Integer) get(sv2, "alertPrev")) == 1
                        && ((Float) get(sv2, "alertAlpha")) < 0.02f && ((Float) get(sv2, "alertPrevAlpha")) > 0.9f);
        Thread.sleep(230);
        render(sv2, w, h);
        check("level change: cross-fade finished, old level cleared",
                ((Integer) get(sv2, "alertPrev")) == 0 && ((Float) get(sv2, "alertAlpha")) > 0.999f);

        // condition false: red fades out quickly and fully
        sv2.setSnapshot(shipQuiet);
        render(sv2, w, h);
        check("ship alert off: red starts fading from full strength",
                ((Integer) get(sv2, "curAlert")) == 0 && ((Integer) get(sv2, "alertPrev")) == 3
                        && ((Float) get(sv2, "alertPrevAlpha")) > 0.9f);
        Thread.sleep(30);
        render(sv2, w, h);
        float fadeMid = (Float) get(sv2, "alertPrevAlpha");
        check("ship alert off: fading out mid-way", fadeMid > 0.005f && fadeMid < 0.95f);
        Thread.sleep(120);
        render(sv2, w, h);
        check("ship alert off: all alert layers end at zero",
                ((Integer) get(sv2, "curAlert")) == 0 && ((Integer) get(sv2, "alertPrev")) == 0
                        && ((Float) get(sv2, "alertAlpha")) == 0f && ((Float) get(sv2, "alertPrevAlpha")) == 0f);
        write(sv2, w, h, new File(dir, "v1695-alert-quiet.png"));

        Theme.apply("RSI", null);
        System.out.println("v16.9.5 checks: " + pass + " passed, " + fail + " failed");
        if (fail > 0) throw new AssertionError(fail + " v16.9.5 check(s) failed");
    }

    // ---------------------------------------------------------------- helpers
    private static boolean sameRect(float[] a, float[] b) {
        return Math.abs(a[0] - b[0]) < 0.01f && Math.abs(a[1] - b[1]) < 0.01f
                && Math.abs(a[2] - b[2]) < 0.01f && Math.abs(a[3] - b[3]) < 0.01f;
    }

    private static CockpitView footView(int w, int h, float hp) {
        CockpitView v = new CockpitView(new Context());
        v.setInstantMode(true);
        v.setIntroElapsed(999999);
        v.setSnapshot(foot(hp));
        v.onSizeChanged(w, h, 0, 0);
        return v;
    }

    private static Snapshot foot(float hp) {
        Snapshot s = new Snapshot();
        s.bridgeStatus = "live";
        s.hasFrame = true;
        s.hasVehicle = false;
        s.hasActor = true;
        s.locomotion = "ACTOR_LOCOMOTION_STATE_ON_FOOT";
        s.hasPHealth = true; s.pHealth = hp; s.pHealthMax = 100f;
        s.hasThirst = true; s.pThirst = 0.62f; s.pThirstMax = 1f;
        s.hasHunger = true; s.pHunger = 0.38f; s.pHungerMax = 1f;
        s.hasOxygen = true; s.pOxygen = 0.97f; s.pOxygenMax = 1f;
        s.hasHeart = true; s.pHeart = 72f;
        s.hasBodyTemp = true; s.pTemp = 36.8f;
        s.hasGravity = true; s.pGravity = 1f;
        s.hasPressure = true; s.pPressure = 1.02f;
        s.hasIntox = true; s.pIntox = 0;
        s.hasVitals = true;
        s.hasEnvTemp = true; s.envTemp = 21.4f;
        s.hasEnvRad = true; s.envRad = 0.02f;
        s.hasEnvBreath = true; s.envBreathable = true;
        return s;
    }

    private static Snapshot sample() throws Exception {
        Method m = Preview.class.getDeclaredMethod("sample");
        m.setAccessible(true);
        Snapshot s = (Snapshot) m.invoke(null);
        s.annProx = "ANNUNCIATOR_STATE_NOMINAL";
        return s;
    }

    private static void settle(CockpitView v, int w, int h) throws Exception {
        render(v, w, h);
        Thread.sleep(230);
        render(v, w, h);
    }

    private static BufferedImage render(CockpitView v, int w, int h) {
        BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB);
        v.onDraw(new Canvas(img));
        return img;
    }

    private static void write(CockpitView v, int w, int h, File f) throws Exception {
        ImageIO.write(render(v, w, h), "png", f);
    }

    private static Object get(Object o, String name) throws Exception {
        Field f = null;
        Class<?> k = o.getClass();
        while (k != null && f == null) {
            try { f = k.getDeclaredField(name); } catch (NoSuchFieldException e) { k = k.getSuperclass(); }
        }
        if (f == null) throw new NoSuchFieldException(name);
        f.setAccessible(true);
        return f.get(o);
    }

    private static void check(String what, boolean ok) {
        if (ok) pass++; else { fail++; System.out.println("  FAIL: " + what); }
    }
}