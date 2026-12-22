package com.fuyoo.starbox;

/** Colour palette (ARGB). Mutable so Theme can re-tint the whole dashboard to the ship's cockpit UI. */
public final class C {
    private C() {}

    public static int BG       = 0xFF061020;
    public static int PANEL    = 0xFF0A1A33;
    public static int PANEL2   = 0xFF14305A;
    public static int LINE     = 0xFF1B3A66;
    public static int LINE2    = 0xFF35659F;

    public static int MINT     = 0xFF8FC4F5;   // primary accent (cockpit steel blue)
    public static int CREAM    = 0xFFDCEBFF;   // main text
    public static int DIM      = 0xFF7C9CC4;
    public static int DIM2     = 0xFF3F6090;
    public static int SKY      = 0xFFA6DCFF;
    public static int BLUE     = 0xFF7FA8FF;
    public static int VIOLET   = 0xFFAE9CFF;
    public static int PINK     = 0xFFFF9BC8;
    public static int AMBER    = 0xFFFFB24A;
    public static int ORANGE   = 0xFFFF8E45;
    public static int RED      = 0xFFFF6B6B;
    public static int LIME     = 0xFF9FE6A8;
    public static int YELLOW   = 0xFFFFE27A;
    public static int HOT      = 0xFFFFB24A;   // cockpit highlight (amber)

    /** Colours the user can pick in layout mode (refreshed by Theme). */
    public static int[] PALETTE = {
            MINT, CREAM, SKY, AMBER, ORANGE, RED, YELLOW, LIME, VIOLET, PINK, HOT, 0xFFFFFFFF
    };

    public static int a(int color, int alpha) {
        return (color & 0x00FFFFFF) | ((alpha & 0xFF) << 24);
    }

    /** Blend colour toward white. */
    public static int lighten(int color, float f) {
        int r = (int) (((color >> 16) & 0xFF) + (255 - ((color >> 16) & 0xFF)) * f);
        int g = (int) (((color >> 8) & 0xFF) + (255 - ((color >> 8) & 0xFF)) * f);
        int b = (int) ((color & 0xFF) + (255 - (color & 0xFF)) * f);
        return 0xFF000000 | (Math.min(255, r) << 16) | (Math.min(255, g) << 8) | Math.min(255, b);
    }

    /** Blend two colours (t = 0 → a, t = 1 → b); keeps the alpha of {@code a}. */
    public static int mix(int a, int b, float t) {
        if (t < 0f) t = 0f;
        if (t > 1f) t = 1f;
        int r = (int) (((a >> 16) & 0xFF) * (1 - t) + ((b >> 16) & 0xFF) * t);
        int g = (int) (((a >> 8) & 0xFF) * (1 - t) + ((b >> 8) & 0xFF) * t);
        int bl = (int) ((a & 0xFF) * (1 - t) + (b & 0xFF) * t);
        return (a & 0xFF000000) | (Math.min(255, r) << 16) | (Math.min(255, g) << 8) | Math.min(255, bl);
    }

    /** Alpha-clamped variant of {@link #a(int, int)} — safe for computed alphas. */
    public static int al(int color, double alpha) {
        int a = (int) alpha;
        if (a < 0) a = 0;
        if (a > 255) a = 255;
        return (color & 0x00FFFFFF) | (a << 24);
    }
}