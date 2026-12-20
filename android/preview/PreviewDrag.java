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

        // --- v16.8.0 vitals board: any two locations swap, the drop target is outlined while hovering
        // board positions follow VITAL_INFO: 0 heart, 1 oxygen, 2 bodytemp, 3 gravity, 4 pressure, 5 intox
        // locations: 0..8 = board position, 9 = left card, 10 = right card
        v.setVitalsOpen(true);
        String[] board = (String[]) get(v, "boardSlot");
        String[] cards = (String[]) get(v, "vitalSlot");
        float[] wR = (float[]) get(v, "waterR"), huR = (float[]) get(v, "hungerR");
        float wx = (wR[0] + wR[2]) / 2f, wy = (wR[1] + wR[3]) / 2f;
        float hux = (huR[0] + huR[2]) / 2f, huy = (huR[1] + huR[3]) / 2f;
        check("defaults: water + hunger on the cards, drug level at tile 5",
                "thirst".equals(cards[0]) && "hunger".equals(cards[1]) && "intox".equals(board[5]));

        // 1. board tile -> side card
        dragLoc(v, 5, wx, wy);
        check("tile 5 -> water card: card shows drug level, tile 5 shows water",
                "intox".equals(cards[0]) && "thirst".equals(board[5]) && "hunger".equals(cards[1]));

        // 2. board tile -> board tile
        float[] t2 = locCenter(v, 2);
        dragLoc(v, 5, t2[0], t2[1]);
        check("tile 5 -> tile 2: the two readings trade places",
                "bodytemp".equals(board[5]) && "thirst".equals(board[2]));

        // 3. side card -> board tile (long-press a card and drag it into the board)
        float[] t5 = locCenter(v, 5);
        dragLoc(v, 10, t5[0], t5[1]);
        check("hunger card -> tile 5: card shows body temp, tile 5 shows hunger",
                "bodytemp".equals(cards[1]) && "hunger".equals(board[5]));

        // 4. card <-> card
        dragLoc(v, 9, hux, huy);
        check("card <-> card: the two cards trade places",
                "bodytemp".equals(cards[0]) && "intox".equals(cards[1]));

        // 5. the hovered target is highlighted while dragging and the highlight is gone after release
        float[] src = locCenter(v, 5);
        touch(v, MotionEvent.ACTION_DOWN, src[0], src[1]);
        touch(v, MotionEvent.ACTION_MOVE, hux, huy);
        check("hovering the right card marks it as the drop target",
                Integer.valueOf(10).equals(get(v, "vitalHover")) && Boolean.TRUE.equals(get(v, "vitalsDrag")));
        touch(v, MotionEvent.ACTION_UP, hux, huy);
        check("release clears the highlight and the drag",
                Integer.valueOf(-1).equals(get(v, "vitalHover")) && !Boolean.TRUE.equals(get(v, "vitalsDrag")));
        check("that drop swapped tile 5 with the right card",
                "hunger".equals(cards[1]) && "intox".equals(board[5]));

        // 6. drop on empty space: nothing changes
        String before = v.getVitalSlotsCsv();
        dragLoc(v, 5, 30f, 300f);          // over the left button column: no location there
        check("drop outside every location is ignored", before.equals(v.getVitalSlotsCsv()));

        // 7. csv round-trip restores cards + board exactly
        String csv = v.getVitalSlotsCsv();
        v.setVitalSlots("thirst,hunger");
        check("reset csv restores defaults",
                "thirst".equals(cards[0]) && "hunger".equals(cards[1]) && "intox".equals(board[5]));
        v.setVitalSlots(csv);
        check("csv round-trip restores the swapped board",
                "bodytemp".equals(cards[0]) && "hunger".equals(cards[1])
                        && "thirst".equals(board[2]) && "intox".equals(board[5]));
        v.setVitalsOpen(false);
        v.setVitalSlots("thirst,hunger");

        customiserChecks(w, h, dir);
        heartChecks(w, h, dir);

        System.out.println("drag checks: " + pass + " passed, " + fail + " failed");
        if (fail > 0) throw new AssertionError(fail + " drag check(s) failed");
    }

    // ---- v16.9.0 button customiser (ship + player): hidden in-service buttons, menu-tile and
    //      side-slot swaps, drop-target hover, CSV round-trip
    @SuppressWarnings("unchecked")
    private static void customiserChecks(int w, int h, String dir) throws Exception {
        File out = new File(dir);
        CockpitView v = newShipView(w, h);
        v.setCustomiser(true, 1);
        Thread.sleep(260);                         // let the customiser fade-in finish for the shots
        check("ship customiser opens", v.isCustomiserOpen());
        List<String> order = new ArrayList<>((List<String>) get(v, "catalogOrder"));
        String[][] shipSlots = (String[][]) get(v, "shipSlots");
        Set<String> inService = new HashSet<>();
        for (String[] pg : shipSlots) for (String id : pg) if (id != null && !id.isEmpty()) inService.add(id);
        List<Object> tiles = new ArrayList<>((List<Object>) get(v, "custTiles"));
        boolean showsUsed = false;
        for (Object t : tiles) if (inService.contains((String) get(t, "id"))) showsUsed = true;
        check("customiser hides in-service buttons", !tiles.isEmpty() && !showsUsed);

        // 1. drag the first flight tile onto the top-left side slot
        Object t0 = tiles.get(0);
        String tileId = (String) get(t0, "id");
        int tilePos = (Integer) get(t0, "catPos");
        float[] tr = (float[]) get(t0, "r");
        float tx = (tr[0] + tr[2]) / 2f, ty = (tr[1] + tr[3]) / 2f;
        List<Object> left0 = (List<Object>) ((List<Object>) get(v, "sideL")).get(0);
        Object sBtn = left0.get(0);
        String slotId = (String) get(sBtn, "id");
        float[] sr = (float[]) get(sBtn, "r");
        float sx = (sr[0] + sr[2]) / 2f, sy = (sr[1] + sr[3]) / 2f;
        int slotIdPos = order.indexOf(slotId);

        touch(v, MotionEvent.ACTION_DOWN, tx, ty);
        check("long-pressing a menu tile lifts it", Boolean.TRUE.equals(get(v, "custDrag"))
                && tileId.equals(get(v, "custDragId")) && Integer.valueOf(tilePos).equals(get(v, "custDragPos")));
        touch(v, MotionEvent.ACTION_MOVE, sx, sy);
        check("hovering a side slot outlines it as the drop target",
                Integer.valueOf(0).equals(get(v, "custHoverSlot")) && Integer.valueOf(-1).equals(get(v, "custHoverPos")));
        shot(v, w, h, new File(out, "cust-ship-drag-slot.png"));
        touch(v, MotionEvent.ACTION_UP, sx, sy);
        String[][] afterSlots = (String[][]) get(v, "shipSlots");
        List<String> afterOrder = (List<String>) get(v, "catalogOrder");
        check("drop on a side slot swaps the two buttons",
                tileId.equals(afterSlots[0][0]) && slotId.equals(afterOrder.get(tilePos))
                        && tileId.equals(afterOrder.get(slotIdPos)));
        check("release clears hover and drag state",
                Integer.valueOf(-1).equals(get(v, "custHoverSlot"))
                        && Integer.valueOf(-1).equals(get(v, "custHoverPos"))
                        && !Boolean.TRUE.equals(get(v, "custDrag")));
        check("swap is reported in the notification bar", lastNotif(v).contains("已互换"));
        List<Object> tiles2 = new ArrayList<>((List<Object>) get(v, "custTiles"));
        boolean hasOldTile = false, hasOldSlot = false;
        for (Object t : tiles2) {
            if (tileId.equals(get(t, "id"))) hasOldTile = true;
            if (slotId.equals(get(t, "id")) && Integer.valueOf(tilePos).equals(get(t, "catPos"))) hasOldSlot = true;
        }
        check("replaced side button takes the dragged tile's old menu spot; dragged tile is hidden",
                !hasOldTile && hasOldSlot);

        // 2. drag one menu tile onto another tile on the same tab (swap)
        Object a = tiles2.get(0), b = tiles2.get(1);
        String aId = (String) get(a, "id"), bId = (String) get(b, "id");
        int aPos = (Integer) get(a, "catPos"), bPos = (Integer) get(b, "catPos");
        float[] ar = (float[]) get(a, "r"), br = (float[]) get(b, "r");
        float ax = (ar[0] + ar[2]) / 2f, ay = (ar[1] + ar[3]) / 2f;
        float bx = (br[0] + br[2]) / 2f, by = (br[1] + br[3]) / 2f;
        touch(v, MotionEvent.ACTION_DOWN, ax, ay);
        touch(v, MotionEvent.ACTION_MOVE, bx, by);
        check("hovering another menu tile marks it as the drop target",
                Integer.valueOf(bPos).equals(get(v, "custHoverPos")) && Integer.valueOf(-1).equals(get(v, "custHoverSlot")));
        shot(v, w, h, new File(out, "cust-ship-drag-tile.png"));
        touch(v, MotionEvent.ACTION_UP, bx, by);
        List<String> swapped = (List<String>) get(v, "catalogOrder");
        check("same-category tile swap trades the two menu positions",
                bId.equals(swapped.get(aPos)) && aId.equals(swapped.get(bPos)));

        // 3. drop outside any target -> nothing changes
        String before = v.getCatalogOrderCsv();
        Object c = ((List<Object>) get(v, "custTiles")).get(0);
        float[] cr = (float[]) get(c, "r");
        float[] custR = (float[]) get(v, "custR");
        touch(v, MotionEvent.ACTION_DOWN, (cr[0] + cr[2]) / 2f, (cr[1] + cr[3]) / 2f);
        touch(v, MotionEvent.ACTION_MOVE, (custR[0] + custR[2]) / 2f, custR[1] + 30f);
        touch(v, MotionEvent.ACTION_UP, (custR[0] + custR[2]) / 2f, custR[1] + 30f);
        check("dropping on no target leaves the menu unchanged", before.equals(v.getCatalogOrderCsv()));

        // 4. csv round-trip + malformed fallback
        String saved = v.getCatalogOrderCsv();
        CockpitView v2 = newShipView(w, h);
        v2.setCatalogOrder(saved);
        check("catalogue order CSV round-trip", saved.equals(v2.getCatalogOrderCsv()));
        v2.setCatalogOrder("broken,data");
        check("malformed catalogue CSV falls back to defaults",
                !saved.equals(v2.getCatalogOrderCsv())
                        && v2.getCatalogOrderCsv().split(",", -1).length == 126);
        v.setCustomiser(false, 1);

        // 5. player mode: drag an on-foot menu tile onto an on-foot slot
        CockpitView pv = newView(w, h);
        pv.setCustomiser(true, 2);
        Thread.sleep(260);
        List<Object> pt = new ArrayList<>((List<Object>) get(pv, "custTiles"));
        String[] pSlots = (String[]) get(pv, "playerSlots");
        Set<String> pUsed = new HashSet<>(Arrays.asList(pSlots));
        boolean pShowsUsed = false;
        for (Object t : pt) if (pUsed.contains((String) get(t, "id"))) pShowsUsed = true;
        check("player customiser hides in-service buttons", !pt.isEmpty() && !pShowsUsed);
        Object p0 = pt.get(0);
        String pTile = (String) get(p0, "id");
        int pPos = (Integer) get(p0, "catPos");
        float[] pr = (float[]) get(p0, "r");
        float[][] pRects = (float[][]) get(pv, "playerBtnR");
        float psx = (pRects[0][0] + pRects[0][2]) / 2f, psy = (pRects[0][1] + pRects[0][3]) / 2f;
        String pSlotId = pSlots[0];
        List<String> pOrder = new ArrayList<>((List<String>) get(pv, "catalogOrder"));
        int pSlotPos = pOrder.indexOf(pSlotId);
        touch(pv, MotionEvent.ACTION_DOWN, (pr[0] + pr[2]) / 2f, (pr[1] + pr[3]) / 2f);
        touch(pv, MotionEvent.ACTION_MOVE, psx, psy);
        check("player mode: hovering an on-foot button marks the slot",
                Integer.valueOf(0).equals(get(pv, "custHoverSlot")));
        shot(pv, w, h, new File(out, "cust-player-drag-slot.png"));
        touch(pv, MotionEvent.ACTION_UP, psx, psy);
        List<String> pAfter = (List<String>) get(pv, "catalogOrder");
        check("player mode: drop swaps the on-foot button and the menu tile",
                pTile.equals(pSlots[0]) && pSlotId.equals(pAfter.get(pPos)) && pTile.equals(pAfter.get(pSlotPos)));
        pv.setCustomiser(false, 2);
    }

    // ---- heart-rate alert: yellow at 95+, red at 170+, on the board tile and on either side card
    private static void heartChecks(int w, int h, String dir) throws Exception {
        File out = new File(dir);
        java.lang.reflect.Method m = CockpitView.class.getDeclaredMethod("heartAlertCol", Snapshot.class);
        m.setAccessible(true);
        Snapshot s = new Snapshot();
        s.hasHeart = true;
        s.pHeart = 94f;
        check("heart 94 -> normal", Integer.valueOf(0).equals(m.invoke(null, s)));
        s.pHeart = 95f;
        check("heart 95 -> yellow alert", Integer.valueOf(C.YELLOW).equals(m.invoke(null, s)));
        s.pHeart = 169f;
        check("heart 169 -> yellow alert", Integer.valueOf(C.YELLOW).equals(m.invoke(null, s)));
        s.pHeart = 170f;
        check("heart 170 -> red alert", Integer.valueOf(C.RED).equals(m.invoke(null, s)));
        s.pHeart = 200f;
        check("heart 200 -> red alert", Integer.valueOf(C.RED).equals(m.invoke(null, s)));
        Snapshot none = new Snapshot();
        none.pHeart = 180f;
        check("missing heart reading -> no alert", Integer.valueOf(0).equals(m.invoke(null, none)));

        CockpitView v = newFootView(w, h, 112f, true);
        v.setVitalsOpen(true);
        v.setVitalsLayout(3);
        Thread.sleep(260);                         // let the vitals panel fade-in finish
        shot(v, w, h, new File(out, "vitals-heart-yellow.png"));
        v.setSnapshot(footSnapshot(182f, true));
        shot(v, w, h, new File(out, "vitals-heart-red.png"));

        // heart moved to the left card: the ECG trace and the alert must follow it
        v.setVitalSlots("heart,hunger,thirst,oxygen,bodytemp,gravity,pressure,intox,rad,exttemp,breath");
        check("heart moved to the left card", "heart".equals(v.getVitalSlot(0)));
        v.setSnapshot(footSnapshot(112f, true));
        shot(v, w, h, new File(out, "heart-card-yellow.png"));
        v.setSnapshot(footSnapshot(182f, true));
        shot(v, w, h, new File(out, "heart-card-red.png"));
        v.setVitalsOpen(false);
        shot(v, w, h, new File(out, "heart-card-red-closed.png"));

        // and the right card
        v.setVitalSlots("thirst,heart,hunger,oxygen,bodytemp,gravity,pressure,intox,rad,exttemp,breath");
        check("heart moved to the right card", "heart".equals(v.getVitalSlot(1)));
        shot(v, w, h, new File(out, "heart-card-right-red.png"));

        // heart swapped into a small board tile: the trace and the alert follow it there too
        v.setSnapshot(footSnapshot(182f, true));
        v.setVitalsOpen(true);
        v.setVitalSlots("thirst,hunger,gravity,oxygen,bodytemp,heart,pressure,intox,rad,exttemp,breath");
        v.setVitalsLayout(3);
        Thread.sleep(250);
        shot(v, w, h, new File(out, "vitals-heart-small-red.png"));
    }

    private static void shot(CockpitView v, int w, int h, File f) throws Exception {
        BufferedImage img = new BufferedImage(w, h, BufferedImage.TYPE_INT_ARGB);
        v.onDraw(new Canvas(img));
        ImageIO.write(img, "png", f);
    }

    private static Snapshot footSnapshot(float bpm, boolean hasHeart) {
        Snapshot s = new Snapshot();
        s.bridgeStatus = "live";
        s.hasVehicle = false;
        s.hasActor = true;
        s.locomotion = "ACTOR_LOCOMOTION_STATE_ON_FOOT";
        s.hasPHealth = true; s.pHealth = 82f; s.pHealthMax = 100f;
        s.hasOxygen = true; s.pOxygen = 0.97f; s.pOxygenMax = 1f;
        s.hasHeart = hasHeart; s.pHeart = bpm;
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

    private static CockpitView newFootView(int w, int h, float bpm, boolean hasHeart) {
        CockpitView v = new CockpitView(new Context());
        v.setInstantMode(true);
        v.setIntroElapsed(999999L);
        v.setSnapshot(footSnapshot(bpm, hasHeart));
        v.onSizeChanged(w, h, 0, 0);
        return v;
    }

    private static CockpitView newShipView(int w, int h) {
        Snapshot s = new Snapshot();
        s.bridgeStatus = "live";
        s.hasFrame = true;
        s.hasVehicle = true;
        s.hasActor = true;
        s.locomotion = "ACTOR_LOCOMOTION_STATE_SEATED";
        s.shipName = "Aurora Mk2";
        s.shipClass = "RSI_Aurora_Mk2";
        s.shipMaker = "Roberts Space Industries";
        s.hasHealth = true; s.health = 0.9f;
        s.hasPower = true; s.pwPwr = true; s.pwWpn = true; s.pwThr = true; s.pwShld = true;
        s.hasSpeed = true; s.speed = 300f;
        CockpitView v = new CockpitView(new Context());
        v.setInstantMode(true);
        v.setIntroElapsed(999999L);
        v.setSnapshot(s);
        v.onSizeChanged(w, h, 0, 0);
        return v;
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
        v.setInstantMode(true);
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

    /** Centre of a location: 0..8 = board position, 9 = left card, 10 = right card. */
    private static float[] locCenter(CockpitView v, int loc) throws Exception {
        float[] r;
        if (loc == 9) r = (float[]) get(v, "waterR");
        else if (loc == 10) r = (float[]) get(v, "hungerR");
        else r = ((float[][]) get(v, "vitalTileR"))[loc];
        return new float[]{(r[0] + r[2]) / 2f, (r[1] + r[3]) / 2f};
    }

    /** Long-press a location, drag it and drop it at (x, y). */
    private static void dragLoc(CockpitView v, int loc, float x, float y) throws Exception {
        float[] c = locCenter(v, loc);
        touch(v, MotionEvent.ACTION_DOWN, c[0], c[1]);
        touch(v, MotionEvent.ACTION_MOVE, (c[0] + x) / 2f, (c[1] + y) / 2f);
        touch(v, MotionEvent.ACTION_MOVE, x, y);
        touch(v, MotionEvent.ACTION_UP, x, y);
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
