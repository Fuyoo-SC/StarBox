package com.fuyoo.starbox;

import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;

/**
 * Shared top-band chrome for the Android cockpit, star map and (future) squad page.
 *
 * <p>17.0.6 acceptance: mirrors the EXE/Web {@code drawTopBand()} / {@code drawStarBar()} look —
 * one continuous flat band carrying the mode / settings / link areas, a single lower rail and
 * hairline dividers, press-only slot washes, and the star bar as the only raised unit. The star
 * bar is a 16dp rounded rectangle that starts at the band top, rises {@link #STAR_RISE} above the
 * band and is drawn after the rail so the rail never crosses it; its lower rounded corners meet
 * the rail on both sides.</p>
 *
 * <p>Only geometry, chrome and the shared glyphs live here. Slot text stays with each page so the
 * cockpit (telemetry) and the star map (navigation) can keep their own content while never
 * drifting apart visually.</p>
 */
final class TopBar {
    private TopBar() {}

    // 17.0.6 星动栏页位微光：单个柔和光斑在 左(1/6)=小队页 / 中(1/2)=主页面 / 右(5/6)=星图页 之间丝滑滑动。
    // 与 Web cockpit.js drawStarPageGlowWeb 使用同一位置、缓动(τ=90ms)和光斑参数。
    private static float starGlowFrac = 0.5f;
    private static long starGlowAt = 0L;

    /** 星动栏页位微光（在星动栏圆角内裁剪绘制）。page: 0 主页面(中) / 1 小队页(左) / 2 星图页(右)。 */
    static void starPageGlow(Canvas c, long t, float l, float top, float r, float b, int page) {
        float target = page == 1 ? (1f / 6f) : (page == 2 ? (5f / 6f) : 0.5f);
        long dt = starGlowAt == 0L ? 16L : t - starGlowAt;
        if (dt < 1L) dt = 1L; if (dt > 50L) dt = 50L;
        starGlowAt = t;
        float k = (float) (1.0 - Math.exp(-dt / 90.0));
        starGlowFrac += (target - starGlowFrac) * k;
        if (Math.abs(target - starGlowFrac) < 0.0005f) starGlowFrac = target;
        float gx = l + (r - l) * starGlowFrac, cy = (top + b) * 0.5f, h = b - top, w = r - l;
        float rad = Math.max(24f, Math.min(w * 0.16f, h * 1.15f));
        int save = c.save();
        clipRound(c, l, top, r, b, RADIUS);
        // 径向柔光
        P.reset(); P.setAntiAlias(true); P.setStyle(Paint.Style.FILL);
        P.setShader(new RadialGradient(gx, cy, rad,
                new int[]{ C.al(C.lighten(C.MINT, 0.38f), 66), C.al(C.MINT, 27), C.al(C.MINT, 0) },
                new float[]{ 0f, 0.42f, 1f }, Shader.TileMode.CLAMP));
        c.drawRect(gx - rad, top, gx + rad, b, P);
        // 竖向柔光宽带
        P.setShader(new LinearGradient(0f, top + h * 0.16f, 0f, top + h * 0.84f,
                new int[]{ C.al(C.MINT, 0), C.al(C.MINT, 41), C.al(C.MINT, 0) },
                new float[]{ 0f, 0.5f, 1f }, Shader.TileMode.CLAMP));
        c.drawRect(gx - 4.5f, top + h * 0.16f, gx + 4.5f, top + h * 0.84f, P);
        // 亮芯细线
        P.setShader(new LinearGradient(0f, top + h * 0.20f, 0f, top + h * 0.80f,
                new int[]{ C.al(C.lighten(C.MINT, 0.45f), 0), C.al(C.lighten(C.MINT, 0.50f), 143), C.al(C.lighten(C.MINT, 0.45f), 0) },
                new float[]{ 0f, 0.5f, 1f }, Shader.TileMode.CLAMP));
        c.drawRect(gx - 1.1f, top + h * 0.20f, gx + 1.1f, top + h * 0.80f, P);
        P.reset(); P.setShader(null);
        c.restoreToCount(save);
    }

    /** Page margin (same as CockpitView.M / StarMap.M). */
    static final float M = 14f;
    /** Band height; the star bar is {@link #TOP_H} + {@link #STAR_RISE} tall. */
    static final float TOP_H = 96f;
    static final float STAR_RISE = 8f;
    /** The lower indicator rail sits 4dp below the band; the star bar 4dp below the rail. */
    static final float RAIL_DROP = 4f;
    /** Rounded corner radius of the star bar (EXE/Web parity). */
    static final float RADIUS = 16f;
    static final float GLOW_RADIUS = 18f;
    /** Mode / settings / link slots stop 20dp short of the band's top and bottom for the divider. */
    private static final float DIVIDER_INSET = 20f;

    private static final Paint P = new Paint(Paint.ANTI_ALIAS_FLAG);
    private static final Paint TP = new Paint(Paint.ANTI_ALIAS_FLAG);
    private static final RectF R = new RectF();
    private static final Path PATH = new Path();
    /** Same condensed-bold face the cockpit uses for labels (设置 / 通缉 / battery percent). */
    private static final Typeface COND = Typeface.create("sans-serif-condensed", Typeface.BOLD);

    static float railY(float top, float topH) { return top + topH + RAIL_DROP; }

    /**
     * Continuous flat band chrome: one lower rail across the page plus a hairline divider 3dp
     * right of each slot (EXE/Web {@code drawTopBand}). Draw this before the slot content and the
     * star bar; the star bar's opaque body then hides the rail where it passes "through" the bar.
     *
     * @param slotRights right edges of the mode, settings and star-bar slots
     */
    static void band(Canvas c, float w, float top, float topH, float... slotRights) {
        P.reset(); P.setAntiAlias(true); P.setStyle(Paint.Style.STROKE); P.setStrokeCap(Paint.Cap.BUTT);
        P.setColor(C.al(C.LINE2, 133)); P.setStrokeWidth(1.2f);
        c.drawLine(M + 8f, top + topH + RAIL_DROP, w - M - 8f, top + topH + RAIL_DROP, P);
        P.setColor(C.al(C.LINE2, 140)); P.setStrokeWidth(1f);
        for (float right : slotRights) {
            if (right <= 0f) continue;
            float x = right + 3f;
            c.drawLine(x, top + DIVIDER_INSET, x, top + topH - DIVIDER_INSET, P);
        }
    }

    /** Press / hover wash for one slot (panel2, rounded 12dp). Replaces the old permanent card fill. */
    static void wash(Canvas c, float l, float t, float r, float b, float alpha) {
        if (alpha <= 0.004f) return;
        P.reset(); P.setAntiAlias(true); P.setStyle(Paint.Style.FILL);
        P.setColor(C.al(C.PANEL2, (int) (Math.min(1f, alpha) * 255f)));
        R.set(l, t, r, b);
        c.drawRoundRect(R, 12f, 12f, P);
    }

    /** Rounded fill (star bar body and its flashes). */
    static void roundFill(Canvas c, float l, float t, float r, float b, float rad, int color) {
        P.reset(); P.setAntiAlias(true); P.setStyle(Paint.Style.FILL); P.setColor(color);
        R.set(l, t, r, b);
        c.drawRoundRect(R, rad, rad, P);
    }

    /** Rounded stroke (star bar border, glow and breathing overlays). */
    static void roundStroke(Canvas c, float l, float t, float r, float b, float rad, int color, float sw) {
        if (color == 0 || sw <= 0f) return;
        P.reset(); P.setAntiAlias(true); P.setStyle(Paint.Style.STROKE); P.setStrokeJoin(Paint.Join.ROUND);
        P.setColor(color); P.setStrokeWidth(sw);
        R.set(l, t, r, b);
        c.drawRoundRect(R, rad, rad, P);
    }

    /** Star bar body: rounded fill + border. Drawn after the band rail so the rail is hidden underneath. */
    static void starFrame(Canvas c, float l, float t, float r, float b, int fill, int border, float sw) {
        roundFill(c, l, t, r, b, RADIUS, fill);
        roundStroke(c, l, t, r, b, RADIUS, border, sw);
    }

    /** Star bar soft outer glow, hugging the rounded outline. */
    static void starGlow(Canvas c, float l, float t, float r, float b, int color, float sw) {
        roundStroke(c, l - 2.5f, t - 2.5f, r + 2.5f, b + 2.5f, GLOW_RADIUS, color, sw);
    }

    /** Clip to a rounded rectangle (star bar content must not leak over the rounded corners). */
    static void clipRound(Canvas c, float l, float t, float r, float b, float rad) {
        PATH.reset(); R.set(l, t, r, b);
        PATH.addRoundRect(R, rad, rad, Path.Direction.CW);
        c.clipPath(PATH);
    }

    /** Clip the star bar interior, inset from its rounded outline. */
    static void clipStar(Canvas c, float l, float t, float r, float b, float inset) {
        clipRound(c, l + inset, t + inset, r - inset, b - inset, Math.max(0f, RADIUS - inset));
    }

    /** EXE/Web mode glyph: three slanted mint bars (alpha fades left → right). */
    static void modeBars(Canvas c, float x, float cy) {
        P.reset(); P.setAntiAlias(true); P.setStyle(Paint.Style.STROKE);
        P.setStrokeCap(Paint.Cap.BUTT); P.setStrokeWidth(5f);
        for (int i = 0; i < 3; i++) {
            P.setColor(C.al(C.MINT, 255 - 64 * i));
            c.drawLine(x + i * 10f, cy + 12f, x + 10f + i * 10f, cy - 12f, P);
        }
    }

    /** EXE/Web settings glyph: three sliders (Web {@code deckSymbols.fallback}), 32-unit grid. */
    static void sliders(Canvas c, float cx, float cy, float size, int color) {
        float s = size / 32f, ox = cx - 16f * s, oy = cy - 16f * s;
        PATH.reset();
        PATH.moveTo(ox + 4f * s, oy + 9f * s); PATH.lineTo(ox + 28f * s, oy + 9f * s);
        PATH.moveTo(ox + 4f * s, oy + 16f * s); PATH.lineTo(ox + 28f * s, oy + 16f * s);
        PATH.moveTo(ox + 4f * s, oy + 23f * s); PATH.lineTo(ox + 28f * s, oy + 23f * s);
        PATH.moveTo(ox + 10f * s, oy + 6f * s); PATH.lineTo(ox + 10f * s, oy + 12f * s);
        PATH.moveTo(ox + 22f * s, oy + 13f * s); PATH.lineTo(ox + 22f * s, oy + 19f * s);
        PATH.moveTo(ox + 13f * s, oy + 20f * s); PATH.lineTo(ox + 13f * s, oy + 26f * s);
        P.reset(); P.setAntiAlias(true); P.setStyle(Paint.Style.STROKE); P.setColor(color);
        P.setStrokeWidth(1.75f * s); P.setStrokeCap(Paint.Cap.ROUND); P.setStrokeJoin(Paint.Join.ROUND);
        c.drawPath(PATH, P);
    }

    /** Five-point star centred on (ix, iy) (outer 11.2 / inner 5.2) — wanted badge and wanted key. */
    static void starGlyph(Canvas c, float ix, float iy, int color) {
        PATH.reset();
        for (int i = 0; i < 10; i++) {
            float rr0 = i % 2 == 0 ? 11.2f : 5.2f;
            double a = -Math.PI / 2.0 + i * Math.PI / 5.0;
            float px = ix + (float) Math.cos(a) * rr0, py = iy + (float) Math.sin(a) * rr0;
            if (i == 0) PATH.moveTo(px, py); else PATH.lineTo(px, py);
        }
        PATH.close();
        P.reset(); P.setAntiAlias(true); P.setStyle(Paint.Style.FILL); P.setColor(color);
        c.drawPath(PATH, P);
    }

    /**
     * Independent wanted key on the top band: same 96x96 flat slot as the settings key, with the
     * wanted level no longer wrapped inside the game-link key. 0 无通缉 (flat), 1–3 yellow→orange
     * tint, 4/5 dark-red fill + red heartbeat star (the old badge's alarm treatment).
     */
    static void wantedKey(Canvas c, float l, float top, float r, float b, int crime, long t, float wash) {
        boolean dark = crime >= 4;
        int col = crime >= 4 ? C.RED : crime == 3 ? C.ORANGE : crime == 2 ? C.mix(C.YELLOW, C.ORANGE, 0.55f)
                : crime == 1 ? C.YELLOW : C.DIM;
        float beat = 0.5f + 0.5f * (float) Math.sin(t / 150.0);
        float spike = Fx.bump(Fx.frac((double) t / 920.0), 0.24f, 0.075f);
        float pulse = 0.55f + 0.45f * beat + 0.35f * spike;
        // 任务13/16：仅图标、文本与图标背后淡色光团亮起，不再点亮整块按钮。
        float cx = (l + r) / 2f, iy = top + 36f;
        int iconCol = crime > 0 ? (dark ? C.lighten(C.RED, 0.28f + 0.25f * pulse) : C.lighten(col, 0.15f)) : C.DIM2;
        if (crime > 0) {
            P.reset(); P.setAntiAlias(true); P.setStyle(Paint.Style.FILL);
            P.setColor(C.al(col, (int) (((0.18f + 0.14f * pulse)) * 255f)));
            c.drawCircle(cx, iy, 17f + 4f * pulse, P);
            P.setColor(C.al(col, (int) (((0.10f + 0.08f * pulse)) * 255f)));
            c.drawCircle(cx, iy, 25f + 5f * pulse, P);
        }
        starGlyph(c, cx, iy, C.al(iconCol, 250));
        String label = crime > 0 ? (Lang.t("通缉") + " " + crime) : Lang.t("无通缉");
        int labelCol = crime > 0 ? (dark ? C.lighten(C.CREAM, 0.1f) : C.lighten(col, 0.25f)) : C.DIM;
        badgeLabel(c, label, cx, top + 74f, crime > 0 ? 14f : 13.5f, C.al(labelCol, 250), r - l - 10f);
    }

    /**
     * Device battery for the top-right corner of the link key: outline + charge level and the
     * percentage written INSIDE the battery body (no percent beside it, no radio bars / animation).
     */
    static void battery(Canvas c, float right, float mid, LocalBattery battery) {
        if (battery == null || battery.percent < 0) return;
        float x = right - 48f, y = mid - 11.5f;
        int pct = Math.max(0, Math.min(100, battery.percent));
        // 17.0.6 r6 (user): five charge-level colours —
        // 80-100 green · 60-80 blue · 40-60 yellow · 20-40 orange · 0-20 red.
        // The outline / terminal nub and the percentage text stay WHITE at every level; the fill
        // is the only thing that changes colour. Thinner, crisper outline for a more refined cell.
        int col;
        if (pct >= 80) col = 0xFF57E08A;        // green
        else if (pct >= 60) col = 0xFF4FA8FF;   // blue
        else if (pct >= 40) col = 0xFFFFD84A;   // yellow
        else if (pct >= 20) col = 0xFFFF9640;   // orange
        else col = 0xFFFF5C5C;                  // red
        // dark interior, charge fill, thin white outline + terminal nub
        roundFill(c, x, y, x + 44f, y + 23f, 4.4f, C.al(C.BG, 224));
        float fw = Math.max(2f, 38f * pct / 100f);
        roundFill(c, x + 3f, y + 3f, x + 3f + fw, y + 20f, 1.8f, C.al(col, 236));
        roundStroke(c, x + 0.6f, y + 0.6f, x + 43.4f, y + 22.4f, 3.9f, C.al(0xFFF4FAFF, 222), 1.25f);
        roundFill(c, x + 45f, y + 7.2f, x + 48.2f, y + 15.8f, 1.3f, C.al(0xFFF4FAFF, 222));
        // percentage INSIDE the body: dark halo + WHITE text stays readable at every fill level
        String s = pct + "%";
        TP.reset(); TP.setAntiAlias(true); TP.setTypeface(COND); TP.setTextAlign(Paint.Align.CENTER);
        float fs = pct >= 100 ? 11.8f : 13.4f;
        TP.setTextSize(fs);
        float tw = TP.measureText(s);
        if (tw > 36f) { fs = Math.max(8.5f, fs * 36f / tw); TP.setTextSize(fs); }
        float tx = x + 22f, ty = mid + fs * 0.36f;
        TP.setStyle(Paint.Style.STROKE); TP.setStrokeWidth(2.4f); TP.setStrokeJoin(Paint.Join.ROUND);
        TP.setColor(C.al(C.BG, 236));
        c.drawText(s, tx, ty, TP);
        TP.setStyle(Paint.Style.FILL); TP.setColor(0xFFF8FCFF);
        c.drawText(s, tx, ty, TP);
    }

    private static void badgeLabel(Canvas c, String s, float cx, float baseline, float size, int color, float maxW) {
        TP.reset(); TP.setAntiAlias(true); TP.setColor(color); TP.setTypeface(COND);
        TP.setTextSize(size); TP.setTextAlign(Paint.Align.CENTER);
        float w = TP.measureText(s);
        if (w > maxW && w > 0f) TP.setTextSize(Math.max(6.5f, size * maxW / w * 0.98f));
        c.drawText(s, cx, baseline, TP);
    }
}
