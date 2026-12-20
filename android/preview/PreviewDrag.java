package com.scmfd.app;

import android.content.Context;
import android.graphics.Canvas;
import android.view.MotionEvent;

import java.awt.image.BufferedImage;
import java.io.File;
import java.lang.reflect.Field;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import javax.imageio.ImageIO;

/**
 * Drives the on-foot emote drag gesture through the real touch handler on the desktop (v16.4.1):
 * max 10 favourites, dropping on the health box toggles favourite / un-favourite, a full list is
 * reported through the notification bar, and while an emote is held the health value is replaced by
 * the drop hint. Not part of the APK build.
 */
public class PreviewDrag {
    private static int pass = 0, fail = 0;

    public static void run(int w, int h, String dir) throws Exception {
        CockpitView v = newView(w, h);
        float[] hr = (float[]) get(v, "healthR");
        float hx = (hr[0] + hr[2]) / 2f, hy = (hr[1] + hr[3]) / 2f;

        // --- screenshots: guidance while held, hovered add, hovered remove, list full
        v.setFavorites(new ArrayList<>(Arrays.asList("emote_wave", "emote_salute", "emote_dance")));
        dragShot(v, w, h, new File(dir, "drag-add.png"), firstEmote(v, false), hx, hy - 280f);
        dragShot(v, w, h, new File(dir, "drag-add-hover.png"), firstEmote(v, false), hx, hy);
        dragShot(v, w, h, new File(dir, "drag-remove-hover.png"), "emote_wave", hx, hy);
        v.setFavorites(new ArrayList<>(Arrays.asList("emote_agree", "emote_angry", "emote_atease", "emote_attention",
                "emote_blah", "emote_bored", "emote_bow", "emote_burp", "emote_cheer", "emote_chicken")));
        v.setPlayerPage(1);
        Thread.sleep(260);
        dragShot(v, w, h, new File(dir, "drag-full-hover.png"), firstEmote(v, false), hx, hy);
        v.setFavorites(new ArrayList<>());

        // 1. drag a non-favourite onto the health box -> added
        String id = firstEmote(v, false);
        drag(v, id, hx, hy);
        check("drag non-favourite onto health -> added", v.getFavorites().equals(Arrays.asList(id)));
        check("added -> notification", lastNotif(v).contains("已收藏表情"));

        // 2. same emote (now a favourite) dragged onto the box again -> removed
        drag(v, id, hx, hy);
        check("drag favourite onto health -> removed", v.getFavorites().isEmpty());
        check("removed -> notification", lastNotif(v).contains("已取消收藏表情"));

        // 3. drop away from the box -> nothing changes
        drag(v, firstEmote(v, false), hx, hy - 280f);
        check("drop outside the health box is ignored", v.getFavorites().isEmpty());

        // 4. cap: 10 favourites is the maximum; >10 loaded from prefs is clamped; an 11th is refused
        v.setFavorites(new ArrayList<>(Arrays.asList("emote_agree", "emote_angry", "emote_atease", "emote_attention",
                "emote_blah", "emote_bored", "emote_bow", "emote_burp", "emote_cheer", "emote_chicken",
                "emote_clap", "emote_come")));
        check("setFavorites clamps to 10", v.getFavorites().size() == 10);
        v.setPlayerPage(1);
        String extra = firstEmote(v, false);
        drag(v, extra, hx, hy);
        check("11th favourite refused", v.getFavorites().size() == 10 && !v.getFavorites().contains(extra));
        check("full -> warning notification", lastNotif(v).contains("表情收藏已满"));

        // 5. from the full list a favourite can still be removed, freeing a slot for the 11th
        v.setPlayerPage(0);
        drag(v, "emote_agree", hx, hy);
        check("remove works while full", v.getFavorites().size() == 9 && !v.getFavorites().contains("emote_agree"));
        drag(v, firstEmote(v, false), hx, hy);
        check("freed slot accepts a new favourite", v.getFavorites().size() == 10);

        // 6. holding an emote enters drag mode (health value replaced by the drop hint) until cancel
        float[] r = emoteRect(v, "emote_agree");
        touch(v, MotionEvent.ACTION_DOWN, (r[0] + r[2]) / 2f, (r[1] + r[3]) / 2f);
        check("press starts drag", Boolean.TRUE.equals(get(v, "dragging")) && get(v, "dragId") != null);
        touch(v, MotionEvent.ACTION_CANCEL, (r[0] + r[2]) / 2f, (r[1] + r[3]) / 2f);
        check("cancel ends drag", !Boolean.TRUE.equals(get(v, "dragging")) && get(v, "dragId") == null);

        System.out.println("drag checks: " + pass + " passed, " + fail + " failed");
        if (fail > 0) throw new AssertionError(fail + " drag check(s) failed");
    }

    private static CockpitView newView(int w, int h) {
        Snapshot foot = new Snapshot();
        foot.bridgeStatus = "live";
        foot.hasVehicle = false;
        foot.hasActor = true;
        foot.locomotion = "ACTOR_LOCOMOTION_STATE_ON_FOOT";
        foot.hasPHealth = true; foot.pHealth = 82f; foot.pHealthMax = 100f;
        foot.hasOxygen = true; foot.pOxygen = 0.97f; foot.pOxygenMax = 1f;
        CockpitView v = new CockpitView(new Context());
        v.setIntroElapsed(999999L);
        v.setSnapshot(foot);
        v.onSizeChanged(w, h, 0, 0);
        return v;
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

    @SuppressWarnings("unchecked")
    private static List<Object> emoteBtns(CockpitView v) throws Exception {
        return new ArrayList<>((List<Object>) get(v, "emoteBtns"));
    }

    private static float[] emoteRect(CockpitView v, String id) throws Exception {
        for (Object b : emoteBtns(v)) {
            Field fi = b.getClass().getDeclaredField("id");
            fi.setAccessible(true);
            if (id.equals(fi.get(b))) {
                Field fr = b.getClass().getDeclaredField("r");
                fr.setAccessible(true);
                return (float[]) fr.get(b);
            }
        }
        throw new AssertionError("emote tile not on the current page: " + id);
    }

    private static String firstEmote(CockpitView v, boolean favourite) throws Exception {
        for (Object b : emoteBtns(v)) {
            Field fi = b.getClass().getDeclaredField("id");
            fi.setAccessible(true);
            String id = (String) fi.get(b);
            if (v.getFavorites().contains(id) == favourite) return id;
        }
        throw new AssertionError("no emote on the current page (favourite=" + favourite + ")");
    }

    private static void drag(CockpitView v, String emoteId, float x, float y) throws Exception {
        float[] r = emoteRect(v, emoteId);
        float cx = (r[0] + r[2]) / 2f, cy = (r[1] + r[3]) / 2f;
        touch(v, MotionEvent.ACTION_DOWN, cx, cy);
        touch(v, MotionEvent.ACTION_MOVE, (cx + x) / 2f, (cy + y) / 2f);
        touch(v, MotionEvent.ACTION_MOVE, x, y);
        touch(v, MotionEvent.ACTION_UP, x, y);
    }

    private static void dragShot(CockpitView v, int w, int h, File f, String emoteId, float x, float y) throws Exception {
        float[] r = emoteRect(v, emoteId);
        float cx = (r[0] + r[2]) / 2f, cy = (r[1] + r[3]) / 2f;
        touch(v, MotionEvent.ACTION_DOWN, cx, cy);
        touch(v, MotionEvent.ACTION_MOVE, (cx + x) / 2f, (cy + y) / 2f);
        touch(v, MotionEvent.ACTION_MOVE, x, y);
        Thread.sleep(40);
        BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB);
        v.onDraw(new Canvas(img));
        ImageIO.write(img, "png", f);
        touch(v, MotionEvent.ACTION_CANCEL, x, y);
    }

    private static String lastNotif(CockpitView v) {
        List<Notif.Item> ns = v.getNotifications();
        return ns.isEmpty() ? "" : ns.get(ns.size() - 1).text;
    }

    private static void check(String what, boolean ok) {
        if (ok) pass++; else { fail++; System.out.println("  FAIL: " + what); }
    }
}
