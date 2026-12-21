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
import java.util.List;

import javax.imageio.ImageIO;

/**
 * v16.9.2 desktop checks:
 *  1. the notification bar stays hidden through the splash and fades in with the last reveal beat;
 *  2. the link-lost screen offers 预览模式: pages, mode switch (tap capsule) and the button customiser
 *     all work, nothing is ever sent to the game, and long-pressing the capsule exits;
 *  3. the "C" button opens the theme picker: picking a brand recolours the whole app (intro included)
 *     and switches 跟随游戏所驾驶船舶配色 off; tapping the follow button turns it back on;
 *  4. the two theme preferences are reported to the activity for persistence.
 * Not part of the APK build.
 */
public class PreviewV1692 {
    private static int pass = 0, fail = 0;

    public static void run(int w, int h, String dir) throws Exception {
        // ------------------------------------------------------------ 1. intro reveal
        CockpitView v = new CockpitView(new Context());
        v.setInstantMode(true);
        v.setSnapshot(sample());
        v.onSizeChanged(w, h, 0, 0);
        float sc = (Float) get(v, "scale");
        float[] nR = (float[]) get(v, "notifR");
        int px = (int) (((nR[0] + nR[2]) / 2f) * sc);
        int py = (int) ((nR[1] + (nR[3] - nR[1]) * 0.5f) * sc);

        v.setIntroElapsed(700);
        BufferedImage splash = render(v, w, h);
        ImageIO.write(splash, "png", new File(dir, "v1692-intro-splash.png"));
        v.setIntroElapsed(2600 + 100);          // first beat: emblem + top band corners only
        BufferedImage aA = render(v, w, h);
        v.setIntroElapsed(2600 + 600);          // second beat: body — bar still hidden
        BufferedImage aB = render(v, w, h);
        ImageIO.write(aB, "png", new File(dir, "v1692-intro-aB.png"));
        v.setIntroElapsed(2600 + 950);          // last beat: side panels + notification bar fade in
        BufferedImage aC = render(v, w, h);
        ImageIO.write(aC, "png", new File(dir, "v1692-intro-aC.png"));
        v.setIntroElapsed(999999);
        BufferedImage steady = render(v, w, h);

        int cSplash = splash.getRGB(px, py), cA = aA.getRGB(px, py), cB = aB.getRGB(px, py);
        int cC = aC.getRGB(px, py), cS = steady.getRGB(px, py);
        check("intro: notification bar hidden during splash", cSplash == cA);
        check("intro: notification bar still hidden after the first reveal beat", cSplash == cB);
        check("intro: notification bar fades in with the last reveal beat", cC != cSplash && cC != cS);
        check("intro: notification bar fully visible once the reveal is over", cS != cSplash);

        // offline waiting screen follows the same reveal
        CockpitView ov = new CockpitView(new Context());
        ov.setInstantMode(true);
        Snapshot off = new Snapshot();
        off.bridgeStatus = "offline";
        ov.setSnapshot(off);
        ov.onSizeChanged(w, h, 0, 0);
        float osc = (Float) get(ov, "scale");
        float[] onR = (float[]) get(ov, "notifR");
        int opx = (int) (((onR[0] + onR[2]) / 2f) * osc), opy = (int) ((onR[1] + (onR[3] - onR[1]) * 0.5f) * osc);
        ov.setIntroElapsed(2600 + 800);         // rv = 2/3: body fully in, last beat (bar) starts at 0
        int oMid = render(ov, w, h).getRGB(opx, opy);
        ov.setIntroElapsed(2600 + 1000);        // rv = 0.83: last beat — bar fading in
        int oLate = render(ov, w, h).getRGB(opx, opy);
        ov.setIntroElapsed(999999);
        int oEnd = render(ov, w, h).getRGB(opx, opy);
        check("intro (link-lost screen): bar appears only in the last reveal beat",
                oLate != oMid && oEnd != oMid);

        // ------------------------------------------------------------ 2. preview mode
        CockpitView d = new CockpitView(new Context());
        d.setInstantMode(true);
        d.setIntroElapsed(999999);
        Cap cap = new Cap();
        d.setListener(cap);
        d.setSnapshot(off);
        d.onSizeChanged(w, h, 0, 0);
        write(d, w, h, new File(dir, "v1692-disconnect.png"));
        float[] pb = (float[]) get(d, "previewBtnR");
        check("link-lost screen shows the 预览模式 button under the headline", pb[3] > pb[1] && pb[2] > pb[0]
                && pb[1] > (Float) get(d, "waitCy"));
        tap(d, (pb[0] + pb[2]) / 2f, (pb[1] + pb[3]) / 2f);
        check("tapping 预览模式 enters preview in ship mode", d.isPreview() && d.getPreviewMode() == 1);
        check("entering preview shows the ship cockpit instead of 连接断开", ((Integer) get(d, "shownMode")) == 1);
        write(d, w, h, new File(dir, "v1692-preview-ship.png"));

        // a normal button tap must not reach the game
        float[] lr = (float[]) get(d, "langR");
        check("C button sits between the notification bar and 游戏连接, same width as L",
                ((float[]) get(d, "themeR"))[0] >= nR[2] - 0.5f && ((float[]) get(d, "themeR"))[2]
                        <= ((float[]) get(d, "teleR"))[0] + 0.5f
                        && Math.abs((((float[]) get(d, "themeR"))[2] - ((float[]) get(d, "themeR"))[0])
                        - (lr[2] - lr[0])) < 0.01f);

        // (fire() is invoked directly: the desktop shim's Handler runs delayed tasks immediately,
        //  so a real ACTION_UP can never follow an ACTION_DOWN on a slot / capsule button here)
        fire(d, "v_lights");
        check("preview: tapping a ship button sends nothing to the game", cap.taps == 0 && cap.holds == 0);
        check("preview: the tap is acknowledged with a preview notice", lastNotif(d).contains("预览模式（未发送到游戏）"));

        float[] modeR = (float[]) get(d, "modeR");
        tap(d, (modeR[0] + modeR[2]) / 2f, (modeR[1] + modeR[3]) / 2f);
        check("preview: master-mode toggle sends nothing to the game", cap.taps == 0);

        // hold-to-confirm action in preview must not fire either
        d.setPage(1);
        float[] sd = btnRect(d, "v_self_destruct");
        touch(d, MotionEvent.ACTION_DOWN, (sd[0] + sd[2]) / 2f, (sd[1] + sd[3]) / 2f);
        set(d, "holdStart", System.currentTimeMillis() - 5000L);
        invoke(d, "tickHold");
        touch(d, MotionEvent.ACTION_UP, (sd[0] + sd[2]) / 2f, (sd[1] + sd[3]) / 2f);
        check("preview: long-press action sends nothing to the game", cap.taps == 0 && cap.holds == 0);
        d.setPage(0);

        // customiser works and reports the change for persistence exactly like the connected app
        float[] first = btnRect(d, "v_toggle_landing_system");
        touch(d, MotionEvent.ACTION_DOWN, (first[0] + first[2]) / 2f, (first[1] + first[3]) / 2f);
        check("preview: long-pressing a side button opens the customiser", d.isCustomiserOpen());
        invoke(d, "assignSlot", 1, 0, "v_lights_off");
        check("preview: customiser changes are reported for saving", cap.slots > 0);
        d.setCustomiser(false, 0);
        d.setSlots(null, null);

        // tap the top-left capsule: 飞船模式 ⇄ 玩家模式 (long-press is the exit gesture)
        float[] st = (float[]) get(d, "statusR");
        float scx = (st[0] + st[2]) / 2f, scy = (st[1] + st[3]) / 2f;
        fire(d, "__settings");
        check("preview: tapping the mode capsule switches to 玩家模式", d.getPreviewMode() == 2 && ((Integer) get(d, "shownMode")) == 2);
        Thread.sleep(260);                          // let the page / mode cross-fade finish for the shot
        write(d, w, h, new File(dir, "v1692-preview-player.png"));
        fire(d, "__settings");
        check("preview: tapping again switches back to 飞船模式", d.getPreviewMode() == 1 && ((Integer) get(d, "shownMode")) == 1);

        // theme picker inside preview
        fire(d, "__theme");
        check("preview: C opens the theme picker", d.isThemeOpen());
        pickTheme(d, "DRAK");
        check("theme picker: picking 德雷克 applies its palette and turns follow off",
                "DRAK".equals(Theme.current) && !d.isFollowGameTheme() && "DRAK".equals(d.getThemeChoice()));
        check("theme picker: the whole palette switched (background = DRAK)", C.BG == Theme.bgAt(themeIndex("DRAK")));
        Thread.sleep(800);
        write(d, w, h, new File(dir, "v1692-theme-drak.png"));
        check("theme preference reported to the activity", !cap.themeFollow && "DRAK".equals(cap.themeKey));

        // with follow off, switching to the on-foot screen keeps the chosen brand
        fire(d, "__settings");
        check("with follow off the chosen brand survives the mode switch", d.getPreviewMode() == 2 && "DRAK".equals(Theme.current));
        fire(d, "theme:follow");
        check("follow button re-enables following (player screen → on-foot palette)",
                d.isFollowGameTheme() && "PLAYER".equals(Theme.current) && cap.themeFollow);
        fire(d, "__settings");
        Thread.sleep(800);
        check("follow on + ship mode → palette of the ship (offline = RSI default)", "RSI".equals(Theme.current));
        fire(d, "__themeclose");
        check("theme picker closes", !d.isThemeOpen());

        // long-press the capsule exits preview back to the link-lost screen
        // (shim Handler fires the delayed long-press on ACTION_DOWN — the production gesture)
        float[] st2 = (float[]) get(d, "statusR");
        touch(d, MotionEvent.ACTION_DOWN, (st2[0] + st2[2]) / 2f, (st2[1] + st2[3]) / 2f);
        touch(d, MotionEvent.ACTION_UP, (st2[0] + st2[2]) / 2f, (st2[1] + st2[3]) / 2f);
        check("preview: long-pressing the mode capsule exits preview", !d.isPreview() && ((Integer) get(d, "shownMode")) == 0);
        check("preview: still nothing was sent to the game after the whole session", cap.taps == 0 && cap.holds == 0);

        // ------------------------------------------------------------ 3. theme picker while connected
        CockpitView c = new CockpitView(new Context());
        c.setInstantMode(true);
        c.setIntroElapsed(999999);
        Cap cap2 = new Cap();
        c.setListener(cap2);
        Snapshot rsi = sample();
        c.setSnapshot(rsi);
        c.onSizeChanged(w, h, 0, 0);
        check("default preference: 跟随游戏所驾驶船舶配色 on, ship palette applied", c.isFollowGameTheme() && "RSI".equals(Theme.current));
        float[] th = (float[]) get(c, "themeR");
        tap(c, (th[0] + th[2]) / 2f, (th[1] + th[3]) / 2f);
        check("tapping C opens the theme panel on the connected app", c.isThemeOpen());
        Thread.sleep(260);
        write(c, w, h, new File(dir, "v1692-theme-panel.png"));

        pickTheme(c, "ORIG");
        check("picking 起源 switches the palette immediately", "ORIG".equals(Theme.current) && !c.isFollowGameTheme());
        check("palette cross-fade eventually lands on ORIG", settlePalette(c).equals("ORIG"));
        // a different ship must not override a manual choice
        Snapshot aeg = sample();
        aeg.shipMaker = "Aegis Dynamics"; aeg.shipClass = "AEGS_Gladius"; aeg.shipName = "Gladius";
        c.setSnapshot(aeg);
        Thread.sleep(900);
        check("manual choice wins over the ship being flown", "ORIG".equals(Theme.current));
        // follow button → back to the ship's palette
        float[] fr = (float[]) get(c, "themeFollowR");
        tap(c, (fr[0] + fr[2]) / 2f, (fr[1] + fr[3]) / 2f);
        check("follow button turns following back on and adopts the current ship (AEGS)",
                c.isFollowGameTheme() && "AEGS".equals(Theme.current));
        check("follow preference reported to the activity", cap2.themeFollow);
        Thread.sleep(800);
        write(c, w, h, new File(dir, "v1692-theme-follow.png"));
        // close button
        float[] tc = (float[]) get(c, "themeCloseR");
        tap(c, (tc[0] + tc[2]) / 2f, (tc[1] + tc[3]) / 2f);
        check("theme panel close button works", !c.isThemeOpen());

        // saved preference is restored before the first frame (e.g. ORIG, follow off)
        CockpitView p = new CockpitView(new Context());
        p.setInstantMode(true);
        p.setThemeChoice(false, "ORIG");
        p.setIntroElapsed(700);
        BufferedImage intro = render(p, w, h);
        ImageIO.write(intro, "png", new File(dir, "v1692-intro-orig.png"));
        check("restored preference: palette is ORIG from the very first frame (intro included)", "ORIG".equals(Theme.current) && C.BG == Theme.bgAt(themeIndex("ORIG")));
        p.setThemeChoice(true, "ORIG");
        check("setThemeChoice(true, …) follows the ship again", p.isFollowGameTheme());

        // reset static theme for whatever runs next
        Theme.apply("RSI", null);

        System.out.println("v16.9.2 checks: " + pass + " passed, " + fail + " failed");
    }

    // ---------------------------------------------------------------- helpers
    private static String settlePalette(CockpitView v) throws Exception {
        Method tick = CockpitView.class.getDeclaredMethod("tickPalette", long.class);
        tick.setAccessible(true);
        tick.invoke(v, System.currentTimeMillis() + 5000);     // jump past the 700 ms cross-fade
        return Theme.current;
    }

    private static int themeIndex(String key) {
        for (int i = 0; i < Theme.count(); i++) if (Theme.keyAt(i).equals(key)) return i;
        return -1;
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

    private static class Cap implements CockpitView.Listener {
        String tap = null, hold = null;
        int holdMs = -1, taps = 0, holds = 0, slots = 0;
        boolean themeFollow = true;
        String themeKey = "";
        public void onFireAction(String action) { tap = action; taps++; }
        public void onFireActionHold(String action, int ms) { hold = action; holdMs = ms; holds++; }
        public void onRefreshActions() {}
        public void onPageChanged(int page) {}
        public void onSettingsRequested() {}
        public void onNotifSettingsChanged(java.util.Set<String> enabled) {}
        public void onFavoritesChanged(List<String> favorites) {}
        public void onSlotsChanged(String shipCsv, String playerCsv) { slots++; }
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

    private static List<?> notifs(CockpitView v) throws Exception {
        return (List<?>) get(v, "notifs");
    }

    private static String lastNotif(CockpitView v) throws Exception {
        List<?> l = notifs(v);
        if (l.isEmpty()) return "";
        Object it = l.get(l.size() - 1);
        Field f = it.getClass().getField("text");
        return String.valueOf(f.get(it));
    }

    private static Snapshot sample() throws Exception {
        Method m = Preview.class.getDeclaredMethod("sample");
        m.setAccessible(true);
        return (Snapshot) m.invoke(null);
    }

    private static float[] btnRect(CockpitView v, String id) throws Exception {
        for (Object b : (List<?>) get(v, "all")) {
            if (id.equals(get(b, "id"))) return (float[]) get(b, "r");
        }
        throw new AssertionError("button not found: " + id);
    }

    private static void tap(CockpitView v, float x, float y) throws Exception {
        touch(v, MotionEvent.ACTION_DOWN, x, y);
        touch(v, MotionEvent.ACTION_UP, x, y);
    }

    /** Touch coordinates are given in virtual canvas units; MotionEvent arrives in screen pixels. */
    private static void touch(CockpitView v, int action, float x, float y) throws Exception {
        float sc = (Float) get(v, "scale");
        v.onTouchEvent(new MotionEvent(action, x * sc, y * sc));
    }

    private static void fire(CockpitView v, String key) throws Exception {
        Method m = CockpitView.class.getDeclaredMethod("fire", String.class);
        m.setAccessible(true);
        m.invoke(v, key);
    }

    private static void invoke(Object o, String name) throws Exception {
        Method m = null;
        for (Method mm : o.getClass().getDeclaredMethods()) if (mm.getName().equals(name)) { m = mm; break; }
        if (m == null) throw new NoSuchMethodException(name);
        m.setAccessible(true);
        m.invoke(o);
    }

    private static void invoke(Object o, String name, int a, int b, String c) throws Exception {
        Method m = CockpitView.class.getDeclaredMethod(name, int.class, int.class, String.class);
        m.setAccessible(true);
        m.invoke(o, a, b, c);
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

    private static void set(Object o, String name, Object value) throws Exception {
        Field f = o.getClass().getDeclaredField(name);
        f.setAccessible(true);
        f.set(o, value);
    }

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
}