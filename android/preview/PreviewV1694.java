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
 * v16.9.4 desktop checks:
 *  1. top band: C button carved out of 游戏连接, notification bar keeps its old width, L / C mirrored;
 *  2. theme picker: 18 manufacturers + 黑 / 白 / 灰 stacked vertically on the right, same tile format;
 *  3. page arrows wrap around (last → first, first → last) in ship and player modes;
 *  4. overall alert thresholds (collision prox yellow/red, combat shield 30 % / broken, hull 50 % red,
 *     cruise hull 70 / 50 / 30 %, hull outranks shield, power off / preview / intro suppressed);
 *  5. alert blink periods get faster with level but never strobe.
 * Renders reference screenshots next to the checks. Not part of the APK build.
 */
public class PreviewV1694 {
    private static int pass = 0, fail = 0;

    @SuppressWarnings("unchecked")
    public static void run(int w, int h, String dir) throws Exception {
        // ------------------------------------------------------------ 1. top band geometry
        Snapshot base = sample();
        CockpitView v = new CockpitView(new Context());
        v.setInstantMode(true);
        v.setIntroElapsed(999999);
        v.setSnapshot(base);
        v.onSizeChanged(w, h, 0, 0);

        float W = (Float) get(v, "W");
        float M = (Float) get(v, "M"), G = (Float) get(v, "G");
        float[] statusR = (float[]) get(v, "statusR"), langR = (float[]) get(v, "langR");
        float[] notifR = (float[]) get(v, "notifR"), themeR = (float[]) get(v, "themeR"), teleR = (float[]) get(v, "teleR");
        check("top band: C sits between the notification bar and 游戏连接 with the same gap as L",
                Math.abs((langR[2] + G) - notifR[0]) < 0.01f
                        && Math.abs((notifR[2] + G) - themeR[0]) < 0.01f
                        && Math.abs((themeR[2] + G) - teleR[0]) < 0.01f);
        check("top band: notification bar keeps its original width (not squeezed by C)",
                Math.abs((notifR[2] - notifR[0]) - ((W - M - 436f - G) - (M + 268f + G + 54f + G))) < 0.01f);
        check("top band: C has the same size as L",
                Math.abs((themeR[2] - themeR[0]) - (langR[2] - langR[0])) < 0.01f
                        && Math.abs((themeR[3] - themeR[1]) - (langR[3] - langR[1])) < 0.01f);
        check("top band: 游戏连接 keeps the right edge of the screen and drops only the C width",
                Math.abs(teleR[2] - (W - M)) < 0.01f
                        && Math.abs((teleR[2] - teleR[0]) - (436f - 54f - G)) < 0.01f);
        check("top band: L and C mirror each other around the notification bar",
                Math.abs((langR[0] - (M + 268f + G)) - 0f) < 0.01f
                        && Math.abs((themeR[0] - notifR[2]) - (notifR[0] - langR[2])) < 0.01f);
        write(v, w, h, new File(dir, "v1694-topbar.png"));

        // ------------------------------------------------------------ 2. theme picker + neutral themes
        fire(v, "__theme");
        check("tapping C opens the theme picker", v.isThemeOpen());
        Thread.sleep(260);
        write(v, w, h, new File(dir, "v1694-theme-panel.png"));

        List<String> keys = (List<String>) get(v, "themeBtnKey");
        List<float[]> rects = (List<float[]>) get(v, "themeBtnR");
        check("theme picker lists 18 manufacturers + 黑/白/灰", keys.size() == 21
                && keys.contains("BLACK") && keys.contains("WHITE") && keys.contains("GRAY"));
        int n0 = keys.indexOf("BLACK"), n1 = keys.indexOf("WHITE"), n2 = keys.indexOf("GRAY");
        float[] r0 = rects.get(n0), r1 = rects.get(n1), r2 = rects.get(n2);
        float[] ship0 = rects.get(0), ship6 = rects.get(6), ship12 = rects.get(12);
        check("黑/白/灰 are stacked vertically in one right-hand column",
                Math.abs(r0[0] - r1[0]) < 0.01f && Math.abs(r1[0] - r2[0]) < 0.01f
                        && r0[1] < r1[1] && r1[1] < r2[1]
                        && r0[0] > rects.get(5)[2]);
        check("黑/白/灰 align with the 3 grid rows and share the tile format",
                Math.abs(r0[1] - ship0[1]) < 0.01f && Math.abs(r1[1] - ship6[1]) < 0.01f
                        && Math.abs(r2[1] - ship12[1]) < 0.01f
                        && Math.abs((r0[3] - r0[1]) - (ship0[3] - ship0[1])) < 0.01f
                        && Math.abs((r0[2] - r0[0]) - (ship0[2] - ship0[0])) < 2f);
        Cap cap = new Cap();
        v.setListener(cap);

        pickTheme(v, "BLACK");
        check("picking 黑 switches to the pure black palette and turns follow off",
                "BLACK".equals(Theme.current) && !v.isFollowGameTheme() && "BLACK".equals(v.getThemeChoice()));
        tickPalette(v);
        check("黑 palette: background is exact black, dim text stays readable",
                C.BG == Theme.bgAt(keys.indexOf("BLACK")) && C.BG == 0xFF000000 && !Theme.light());
        fire(v, "__themeclose");
        Thread.sleep(40);
        write(v, w, h, new File(dir, "v1694-theme-black.png"));
        fire(v, "__theme");
        Thread.sleep(40);

        pickTheme(v, "WHITE");
        check("picking 白 switches to the porcelain white palette and turns follow off",
                "WHITE".equals(Theme.current) && !v.isFollowGameTheme() && Theme.light());
        tickPalette(v);
        check("白 palette: light background + dark ink text",
                C.BG == Theme.bgAt(keys.indexOf("WHITE")) && C.BG == 0xFFE7EBF0 && C.CREAM == 0xFF111821);
        fire(v, "__themeclose");
        Thread.sleep(40);
        write(v, w, h, new File(dir, "v1694-theme-white.png"));
        fire(v, "__theme");
        Thread.sleep(40);

        pickTheme(v, "GRAY");
        check("picking 灰 switches to the neutral gray palette and turns follow off",
                "GRAY".equals(Theme.current) && !v.isFollowGameTheme() && !Theme.light());
        tickPalette(v);
        check("灰 palette: graphite background, distinct from pure black",
                C.BG == Theme.bgAt(keys.indexOf("GRAY")) && C.BG != 0xFF000000);
        fire(v, "__themeclose");
        Thread.sleep(40);
        write(v, w, h, new File(dir, "v1694-theme-gray.png"));
        fire(v, "__theme");
        Thread.sleep(40);

        check("neutral theme choices are reported to the activity for saving",
                !cap.themeFollow && "GRAY".equals(cap.themeKey));

        // follow button turns following back on and adopts the current ship (resets the picker selection)
        float[] fr = (float[]) get(v, "themeFollowR");
        tap(v, (fr[0] + fr[2]) / 2f, (fr[1] + fr[3]) / 2f);
        check("跟随 button re-enables following and adopts the ship (RSI)",
                v.isFollowGameTheme() && "RSI".equals(Theme.current) && cap.themeFollow);
        tickPalette(v);

        // the neutral themes are also valid saved preferences before the first frame
        CockpitView pv = new CockpitView(new Context());
        pv.setInstantMode(true);
        pv.setThemeChoice(false, "WHITE");
        pv.setIntroElapsed(999999);
        pv.setSnapshot(base);
        pv.onSizeChanged(w, h, 0, 0);
        check("restored 白 preference applies from the very first frame", "WHITE".equals(Theme.current)
                && Theme.light() && C.BG == 0xFFE7EBF0);
        Theme.apply("RSI", null);
        fire(v, "__themeclose");

        // ------------------------------------------------------------ 3. page wrap-around
        v.setPage(CockpitView.PAGES - 1);
        fire(v, "__next");
        check("ship mode: 下一页 on the last page wraps to the first", v.getPage() == 0);
        fire(v, "__prev");
        check("ship mode: 上一页 on the first page wraps to the last", v.getPage() == CockpitView.PAGES - 1);
        v.setPage(0);
        fire(v, "__prev");
        check("ship mode: 上一页 wraps again from page 0", v.getPage() == CockpitView.PAGES - 1);
        fire(v, "__next");
        check("ship mode: 下一页 wraps again from the last page", v.getPage() == 0);

        CockpitView pp = new CockpitView(new Context());
        pp.setInstantMode(true);
        pp.setIntroElapsed(999999);
        Snapshot off = new Snapshot();
        off.bridgeStatus = "offline";
        pp.setSnapshot(off);
        pp.onSizeChanged(w, h, 0, 0);
        pp.enterPreview();
        fire(pp, "__settings");                       // preview capsule switches to 玩家模式
        check("player mode reached for the page-wrap check", pp.getPreviewMode() == 2 && ((Integer) get(pp, "shownMode")) == 2);
        int lastPlayerPage = ((Integer) invokeInt(pp, "playerPages")) - 1;
        check("player mode has more than one page", lastPlayerPage >= 1);
        pp.setPlayerPage(lastPlayerPage);
        fire(pp, "__next");
        check("player mode: 下一页 on the last page wraps to the first", ((Integer) get(pp, "ppage")) == 0);
        fire(pp, "__prev");
        check("player mode: 上一页 on the first page wraps to the last", ((Integer) get(pp, "ppage")) == lastPlayerPage);

        // ------------------------------------------------------------ 4. alert thresholds
        CockpitView av = new CockpitView(new Context());
        av.setInstantMode(true);
        av.setIntroElapsed(999999);
        Snapshot quiet = sample();
        quiet.annProx = "ANNUNCIATOR_STATE_NOMINAL";
        av.setSnapshot(quiet);
        av.onSizeChanged(w, h, 0, 0);

        Snapshot s = sample();
        s.annProx = "ANNUNCIATOR_STATE_NOMINAL";
        s.masterMode = "VEHICLE_MASTER_MODE_SCM";
        s.hasShield = true; s.shieldLevel = 1f; s.shieldFaces = new float[]{1f};
        s.health = 0.86f;
        check("alert: healthy combat ship = no alert", alert(av, s) == 0);

        s.shieldLevel = 0.30f; s.shieldFaces = new float[]{0.30f};
        check("alert: combat shield at 30 % = yellow", alert(av, s) == 1);
        s.shieldLevel = 0.31f; s.shieldFaces = new float[]{0.31f};
        check("alert: combat shield above 30 % = no alert", alert(av, s) == 0);
        s.shieldLevel = 0f; s.shieldFaces = new float[]{0f};
        check("alert: combat shield broken = orange", alert(av, s) == 2);
        s.shieldLevel = 1f; s.shieldFaces = new float[]{1f}; s.health = 0.50f;
        check("alert: combat hull at 50 % = red even with a full shield", alert(av, s) == 3);
        s.shieldLevel = 0f; s.shieldFaces = new float[]{0f}; s.health = 0.45f;
        check("alert: hull red outranks broken-shield orange", alert(av, s) == 3);
        s.shieldLevel = 1f; s.shieldFaces = new float[]{1f}; s.health = 0.51f;
        check("alert: combat hull at 51 % = no alert", alert(av, s) == 0);

        s.masterMode = "VEHICLE_MASTER_MODE_NAVIGATION";
        s.hasShield = false; s.shieldFaces = new float[0];
        s.health = 0.72f;
        check("alert: cruise hull at 72 % = no alert", alert(av, s) == 0);
        s.health = 0.70f;
        check("alert: cruise hull at 70 % = yellow", alert(av, s) == 1);
        s.health = 0.68f;
        check("alert: cruise hull below 70 % = yellow", alert(av, s) == 1);
        s.health = 0.50f;
        check("alert: cruise hull at 50 % = orange", alert(av, s) == 2);
        s.health = 0.35f;
        check("alert: cruise hull between 30-50 % = orange", alert(av, s) == 2);
        s.health = 0.30f;
        check("alert: cruise hull at 30 % = red", alert(av, s) == 3);
        s.hasShield = true; s.shieldLevel = 0f; s.shieldFaces = new float[]{0f}; s.health = 0.90f;
        check("alert: cruise ignores a stale/empty shield reading", alert(av, s) == 0);

        s.masterMode = "VEHICLE_MASTER_MODE_SCM";
        s.hasShield = true; s.shieldLevel = 1f; s.shieldFaces = new float[]{1f}; s.health = 0.86f;
        s.annProx = "ANNUNCIATOR_STATE_MINOR_ON";
        check("alert: collision warning (minor) = yellow", alert(av, s) == 1);
        s.annProx = "ANNUNCIATOR_STATE_MAJOR_FLASHING";
        check("alert: collision warning (major) = red", alert(av, s) == 3);
        s.annProx = "ANNUNCIATOR_STATE_MINOR_FLASHING";
        s.shieldLevel = 0f; s.shieldFaces = new float[]{0f};
        check("alert: collision yellow does not downgrade broken shield orange", alert(av, s) == 2);
        s.annProx = "ANNUNCIATOR_STATE_MAJOR_ON";
        s.shieldLevel = 1f; s.shieldFaces = new float[]{1f}; s.health = 0.90f;
        check("alert: collision red survives an intact shield", alert(av, s) == 3);

        Snapshot offShip = sample();
        offShip.annProx = "ANNUNCIATOR_STATE_MAJOR_ON";
        offShip.annPwr = "ANNUNCIATOR_STATE_OFF";
        check("alert: powered-down ship never alerts", alert(av, offShip) == 0);

        // ------------------------------------------------------------ 5. blink rhythm
        long pY = ((Long) invokeStatic("alertPeriod", 1)).longValue();
        long pO = ((Long) invokeStatic("alertPeriod", 2)).longValue();
        long pR = ((Long) invokeStatic("alertPeriod", 3)).longValue();
        check("alert rhythm: yellow breathes slowest, orange faster, red fastest", pY == 2400L && pO == 1650L && pR == 1150L);
        check("alert rhythm: even red stays at ~1 Hz (never a strobe)", pR >= 1000L);
        check("alert rhythm: breathing curve reaches 1 at half a period",
                Math.abs(((Float) invokeStaticFloat("alertBeat", 1200L, 1)) - 1f) < 0.001f
                        && Math.abs(((Float) invokeStaticFloat("alertBeat", 575L, 3)) - 1f) < 0.001f);

        // ------------------------------------------------------------ 6. alert rendering + screenshots
        CockpitView yv = new CockpitView(new Context());
        yv.setInstantMode(true);
        yv.setIntroElapsed(999999);
        yv.setSnapshot(quiet);
        yv.onSizeChanged(w, h, 0, 0);

        Snapshot y = sample();
        y.annProx = "ANNUNCIATOR_STATE_MINOR_ON";
        yv.setSnapshot(y);
        settle(yv, w, h);
        check("alert draw: collision yellow drives curAlert=1", ((Integer) get(yv, "curAlert")) == 1);
        write(yv, w, h, new File(dir, "v1694-alert-yellow.png"));

        Snapshot o = sample();
        o.annProx = "ANNUNCIATOR_STATE_NOMINAL";
        o.masterMode = "VEHICLE_MASTER_MODE_SCM";
        o.hasShield = true; o.shieldLevel = 0f; o.shieldFaces = new float[]{0f}; o.health = 0.86f;
        yv.setSnapshot(o);
        settle(yv, w, h);
        check("alert draw: combat broken shield drives curAlert=2", ((Integer) get(yv, "curAlert")) == 2);
        write(yv, w, h, new File(dir, "v1694-alert-orange.png"));

        Snapshot r = sample();
        r.annProx = "ANNUNCIATOR_STATE_NOMINAL";
        r.masterMode = "VEHICLE_MASTER_MODE_SCM";
        r.hasShield = true; r.shieldLevel = 1f; r.shieldFaces = new float[]{1f}; r.health = 0.45f;
        yv.setSnapshot(r);
        settle(yv, w, h);
        check("alert draw: combat hull ≤50 % drives curAlert=3", ((Integer) get(yv, "curAlert")) == 3);
        write(yv, w, h, new File(dir, "v1694-alert-red.png"));

        Snapshot cr = sample();
        cr.annProx = "ANNUNCIATOR_STATE_NOMINAL";
        cr.masterMode = "VEHICLE_MASTER_MODE_NAVIGATION";
        cr.hasShield = false; cr.shieldFaces = new float[0]; cr.health = 0.65f;
        yv.setSnapshot(cr);
        settle(yv, w, h);
        check("alert draw: cruise hull 65 % drives curAlert=1", ((Integer) get(yv, "curAlert")) == 1);
        write(yv, w, h, new File(dir, "v1694-alert-cruise.png"));

        // intro suppression: alert waits until the reveal is over
        CockpitView iv = new CockpitView(new Context());
        iv.setInstantMode(true);
        iv.setSnapshot(y);
        iv.onSizeChanged(w, h, 0, 0);
        iv.setIntroElapsed(3000);
        render(iv, w, h);
        check("alert hidden during the entry reveal", ((Integer) get(iv, "curAlert")) == 0);

        // preview mode never drives telemetry alerts
        Snapshot pvOff = new Snapshot();
        pvOff.bridgeStatus = "offline";
        CockpitView prv = new CockpitView(new Context());
        prv.setInstantMode(true);
        prv.setIntroElapsed(999999);
        prv.setSnapshot(y);
        prv.onSizeChanged(w, h, 0, 0);
        prv.enterPreview();
        render(prv, w, h);
        check("preview mode suppresses telemetry alerts", ((Integer) get(prv, "curAlert")) == 0);

        // white theme keeps the alert band readable too
        Snapshot wl = sample();
        wl.annProx = "ANNUNCIATOR_STATE_NOMINAL";
        wl.masterMode = "VEHICLE_MASTER_MODE_SCM";
        wl.hasShield = true; wl.shieldLevel = 1f; wl.shieldFaces = new float[]{1f}; wl.health = 0.45f;
        CockpitView wv = new CockpitView(new Context());
        wv.setInstantMode(true);
        wv.setThemeChoice(false, "WHITE");
        wv.setIntroElapsed(999999);
        wv.setSnapshot(wl);
        wv.onSizeChanged(w, h, 0, 0);
        settle(wv, w, h);
        write(wv, w, h, new File(dir, "v1694-alert-white.png"));

        Theme.apply("RSI", null);
        System.out.println("v16.9.4 checks: " + pass + " passed, " + fail + " failed");
    }

    // ---------------------------------------------------------------- helpers
    private static int alert(CockpitView v, Snapshot s) throws Exception {
        v.setSnapshot(s);
        Method m = CockpitView.class.getDeclaredMethod("shipAlertLevel", Snapshot.class);
        m.setAccessible(true);
        return (Integer) m.invoke(v, s);
    }

    private static Object invokeStatic(String name, int a) throws Exception {
        Method m = CockpitView.class.getDeclaredMethod(name, int.class);
        m.setAccessible(true);
        return m.invoke(null, a);
    }

    private static Object invokeStaticFloat(String name, long t, int a) throws Exception {
        Method m = CockpitView.class.getDeclaredMethod(name, long.class, int.class);
        m.setAccessible(true);
        return m.invoke(null, t, a);
    }

    private static Object invokeInt(Object o, String name) throws Exception {
        Method m = o.getClass().getDeclaredMethod(name);
        m.setAccessible(true);
        return m.invoke(o);
    }

    private static void tickPalette(CockpitView v) throws Exception {
        Method tick = CockpitView.class.getDeclaredMethod("tickPalette", long.class);
        tick.setAccessible(true);
        tick.invoke(v, System.currentTimeMillis() + 5000);
    }

    private static Snapshot sample() throws Exception {
        Method m = Preview.class.getDeclaredMethod("sample");
        m.setAccessible(true);
        Snapshot s = (Snapshot) m.invoke(null);
        s.annProx = "ANNUNCIATOR_STATE_NOMINAL";      // quiet collision lamp unless a check sets it
        return s;
    }

    @SuppressWarnings("unchecked")
    private static void pickTheme(CockpitView v, String key) throws Exception {
        List<String> keys = (List<String>) get(v, "themeBtnKey");
        List<float[]> rects = (List<float[]>) get(v, "themeBtnR");
        int i = keys.indexOf(key);
        if (i < 0) throw new AssertionError("theme tile not found: " + key);
        float[] r = rects.get(i);
        tap(v, (r[0] + r[2]) / 2f, (r[1] + r[3]) / 2f);
        Thread.sleep(20);
    }

    private static void tap(CockpitView v, float x, float y) throws Exception {
        touch(v, MotionEvent.ACTION_DOWN, x, y);
        touch(v, MotionEvent.ACTION_UP, x, y);
    }

    private static void touch(CockpitView v, int action, float x, float y) throws Exception {
        float sc = (Float) get(v, "scale");
        v.onTouchEvent(new MotionEvent(action, x * sc, y * sc));
    }

    private static void fire(CockpitView v, String key) throws Exception {
        Method m = CockpitView.class.getDeclaredMethod("fire", String.class);
        m.setAccessible(true);
        m.invoke(v, key);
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

    private static void settle(CockpitView v, int w, int h) throws Exception { render(v, w, h); Thread.sleep(230); render(v, w, h); }

    private static BufferedImage render(CockpitView v, int w, int h) {
        BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB);
        v.onDraw(new Canvas(img));
        return img;
    }

    private static void write(CockpitView v, int w, int h, File f) throws Exception {
        ImageIO.write(render(v, w, h), "png", f);
    }

    private static void check(String what, boolean ok) {
        if (ok) pass++; else { fail++; System.out.println("  FAIL: " + what); }
    }

    private static class Cap implements CockpitView.Listener {
        boolean themeFollow = true;
        String themeKey = "";
        public void onFireAction(String action) {}
        public void onFireActionHold(String action, int ms) {}
        public void onRefreshActions() {}
        public void onPageChanged(int page) {}
        public void onSettingsRequested() {}
        public void onNotifSettingsChanged(java.util.Set<String> enabled) {}
        public void onFavoritesChanged(List<String> favorites) {}
        public void onSlotsChanged(String shipCsv, String playerCsv) {}
        public void onCatalogOrderChanged(String csv) {}
        public void onEmoteOrderChanged(String csv) {}
        public void onVitalSlotsChanged(String csv) {}
        public void onLanguageChanged(String code) {}
        public void onThemeChanged(boolean followShip, String key) { themeFollow = followShip; themeKey = key == null ? "" : key; }
        public void onInputRequested(String field, String current) {}
        public void onLinkApply(String host, String passphrase, String token) {}
        public void onCheckUpdate() {}
        public void onUpdateChoice(boolean update, String version, String url) {}
    }
}