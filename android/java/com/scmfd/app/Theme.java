package com.fuyoo.starbox;

import java.util.Locale;

/**
 * Cockpit colour themes by ship manufacturer. The dashboard re-tints itself to match the brand of the
 * ship currently being flown; the on-foot (player) screen uses its own sky-blue palette.
 *
 * Palette hues follow each manufacturer's official logo / livery identity and the pilot-supplied
 * colour table (Crusader blue, Vanduul red, ARGO orange, Aegis cyan, MISC yellow). Dark backgrounds
 * are tinted with the same hue so every brand keeps its own distinct cockpit mood.
 *
 * Besides the 18 manufacturers there are three neutral themes (纯黑 / 纯白 / 中性灰). They use an
 * exact palette instead of the lifted dark one — 纯黑 is a true black cockpit and 纯白 is a light
 * porcelain one (the UI helpers pick a dark ink for text on light fills).
 */
public final class Theme {
    private Theme() {}

    public static String current = "RSI";

    // ---- 17.0.6-Alpha1261231_3：自定义主题 —— 一套独立于船厂预设的完整配色（与 17.0.5 老星盒同一套
    // 10 色结构：bg, panel, panel2, line, line2, accent, text, dim, dim2, hot），由用户挑的三个颜色派生：
    //   背景色（primary 槽）   → bg 及其面板 / 线条族（panel / panel2 / line / line2）
    //   强调色（secondary 槽） → accent（中心圈 / 主要 UI / 侧键描边）及 sky / blue / violet / pink 派生
    //   点缀色（tertiary 槽）  → hot（特殊按键：一键启动 / 组合键）及 orange / yellow 派生
    // 开关（theme_custom_on）打开时整套界面用自定义主题；关闭时用上方的「主题预设」（船厂色块 / 跟随飞船），
    // 三个颜色不再叠加到预设上。
    public static final int DEFAULT_BG = 0xFF0B1A2B;
    public static final int DEFAULT_ACCENT = 0xFF7FD8FF;
    public static final int DEFAULT_HOT = 0xFFFFC24D;
    public static final String SLOT_PRIMARY = "primary", SLOT_SECONDARY = "secondary", SLOT_TERTIARY = "tertiary";
    private static Integer customPrimary = null, customSecondary = null, customTertiary = null;
    private static Integer previewPrimary = null, previewSecondary = null, previewTertiary = null;
    private static boolean customEnabled = false;
    private static boolean customLight = false;

    /** Number of real ship manufacturers at the head of {@link #BRANDS}. */
    public static final int SHIP_COUNT = 18;

    /** One brand: key, display name, and its palette. */
    private static final class Brand {
        final String key, cn, en;
        final int bg, panel, panel2, line, line2, accent, text, dim, dim2, hot;
        Brand(String key, String cn, String en,
              int bg, int panel, int panel2, int line, int line2,
              int accent, int text, int dim, int dim2, int hot) {
            this.key = key; this.cn = cn; this.en = en;
            this.bg = bg; this.panel = panel; this.panel2 = panel2; this.line = line; this.line2 = line2;
            this.accent = accent; this.text = text; this.dim = dim; this.dim2 = dim2; this.hot = hot;
        }
    }

    private static final Brand[] BRANDS = {
        // RSI — navy + periwinkle steel blue + amber (sampled from the live Galaxy cockpit MFD)
        new Brand("RSI", "罗伯茨太空工业", "ROBERTS SPACE INDUSTRIES",
                0xFF06101F, 0xFF0A1B33, 0xFF123059, 0xFF1B3B68, 0xFF3C72B5,
                0xFF9FC8FF, 0xFFE6F0FF, 0xFF86A8D4, 0xFF3F6296, 0xFFFFB03A),
        // Aegis Dynamics — deep teal + cyan (pilot colour table: Aegis = cyan)
        new Brand("AEGS", "圣盾动力", "AEGIS DYNAMICS",
                0xFF04151A, 0xFF08242C, 0xFF0C323D, 0xFF124957, 0xFF1D6C7C,
                0xFF5FE8E0, 0xFFE4FAF8, 0xFF82BDBB, 0xFF3E7478, 0xFFFFC24D),
        // Anvil Aerospace — military olive green + warm white
        new Brand("ANVL", "铁砧航天", "ANVIL AEROSPACE",
                0xFF08130D, 0xFF0F2418, 0xFF163222, 0xFF234A35, 0xFF366B4E,
                0xFF9EDB87, 0xFFEAF5E4, 0xFF85AD7D, 0xFF456E4C, 0xFFFFC24D),
        // Drake Interplanetary — soot black + rust orange (Drake liveries / yellow lettering)
        new Brand("DRAK", "德雷克星际", "DRAKE INTERPLANETARY",
                0xFF130B07, 0xFF23150D, 0xFF301D12, 0xFF4A2E1C, 0xFF7A4A2A,
                0xFFFF9B5C, 0xFFF5E6D8, 0xFF9E8675, 0xFF5C4232, 0xFFFFC24D),
        // Origin Jumpworks — black + white + gold (Origin signature colours)
        new Brand("ORIG", "起源悦动", "ORIGIN JUMPWORKS",
                0xFF0E0E10, 0xFF1A1A1D, 0xFF232327, 0xFF3A3A3E, 0xFF6B6B72,
                0xFFEDEDED, 0xFFFAF7EF, 0xFFA2A2A8, 0xFF5C5C64, 0xFFE8C36A),
        // Crusader Industries — sky blue + white (logo #1772D5; pilot colour table: Crusader = blue)
        new Brand("CRUS", "十字军工业", "CRUSADER INDUSTRIES",
                0xFF051120, 0xFF0A223D, 0xFF102F54, 0xFF1B4772, 0xFF3470AD,
                0xFF6FB6FF, 0xFFEEF6FF, 0xFF84A6C8, 0xFF45668F, 0xFFFFC15A),
        // MISC — industrial charcoal + golden yellow (pilot colour table: MISC = yellow)
        new Brand("MISC", "武藏工业", "MISC INDUSTRIAL",
                0xFF141207, 0xFF221E0C, 0xFF2E2810, 0xFF473D1B, 0xFF776726,
                0xFFFFE066, 0xFFFCF6DB, 0xFFB9AE7C, 0xFF6A6040, 0xFFFF9A3A),
        // Consolidated Outland — frontier amber / gold
        new Brand("CNOU", "联合外域", "CONSOLIDATED OUTLAND",
                0xFF141007, 0xFF241D0C, 0xFF302712, 0xFF4A3D1C, 0xFF7A632E,
                0xFFFFC857, 0xFFF7F0DC, 0xFFB5A67E, 0xFF6B5E42, 0xFFFF9A3A),
        // Argo Astronautics — work orange + black (logo #C85520; pilot colour table: ARGO = orange)
        new Brand("ARGO", "南船座宇航", "ARGO ASTRONAUTICS",
                0xFF140C07, 0xFF24160C, 0xFF301D0F, 0xFF4C2F1A, 0xFF804C25,
                0xFFFF9442, 0xFFF7E9DA, 0xFFB38F70, 0xFF6A4E34, 0xFFFFD24D),
        // Banu Souli — violet + gold
        new Brand("BANU", "巴努苏利", "BANU SOULI",
                0xFF110B1A, 0xFF1E1430, 0xFF291B40, 0xFF3D2A5E, 0xFF64469A,
                0xFFC9A8FF, 0xFFF2ECFF, 0xFF9C8CC0, 0xFF5A4A82, 0xFFE8B85A),
        // Vanduul — blood red on black (pilot colour table: Vanduul = red)
        new Brand("VNCL", "剜度", "VANDUUL",
                0xFF130607, 0xFF230B0D, 0xFF311012, 0xFF4E1A1E, 0xFF7F2A30,
                0xFFFF5A5A, 0xFFF9E6E6, 0xFFB88A8D, 0xFF6A4347, 0xFFFFA23A),
        // Gatac Manufacture — Xi'an plum purple (logo #5E2368)
        new Brand("GAMA", "加塔克制造", "GATAC MANUFACTURE",
                0xFF120A18, 0xFF1E1026, 0xFF291635, 0xFF432454, 0xFF693B82,
                0xFFD08CFF, 0xFFF4E8FF, 0xFFA68CB8, 0xFF624A72, 0xFFFFC24D),
        // Aopoa (Xi'an) — lime green (logo #8EB82C)
        new Brand("AOPOA", "奥波亚", "AOPOA",
                0xFF0C1206, 0xFF161F0A, 0xFF1F2B0E, 0xFF334617, 0xFF4E6B23,
                0xFFB6E855, 0xFFEEF7DC, 0xFF9CAF7A, 0xFF56663E, 0xFFFFC24D),
        // Esperia — terracotta brick red (logo #B24535)
        new Brand("ESPR", "埃斯佩里亚", "ESPERIA",
                0xFF150B09, 0xFF231310, 0xFF301A15, 0xFF4E2A22, 0xFF7A4236,
                0xFFFF8E73, 0xFFF8E9E3, 0xFFB9968D, 0xFF6D4A42, 0xFFFFC24D),
        // Kruger Intergalactic — silver + white (updated logo: silver/white replaced red/yellow)
        new Brand("KRIG", "克鲁格星际", "KRUGER INTERGALACTIC",
                0xFF0D0F12, 0xFF171A1F, 0xFF21252C, 0xFF343A44, 0xFF596270,
                0xFFE6EDF5, 0xFFF7FAFD, 0xFFA3ADBA, 0xFF5C6673, 0xFFFFC24D),
        // Tumbril Land Systems — olive drab + amber
        new Brand("TMBL", "坦布里尔", "TUMBRIL",
                0xFF0D1009, 0xFF181D11, 0xFF212819, 0xFF343F25, 0xFF586B3D,
                0xFFC3DC8E, 0xFFEFF5E2, 0xFF94A57C, 0xFF556248, 0xFFFFBE4A),
        // Greycat Industrial — safety orange + steel grey (logo #FFA72B / #6E6F71)
        new Brand("GREY", "灰猫工业", "GREYCAT INDUSTRIAL",
                0xFF121110, 0xFF1F1D1A, 0xFF2B2824, 0xFF443F38, 0xFF6A6257,
                0xFFFFA72B, 0xFFF8F2E8, 0xFFB8AC98, 0xFF6C6355, 0xFFFFD24D),
        // Mirai — racing red + white on carbon grey (logo #EA1D25)
        new Brand("MIRAI", "未来重工", "MIRAI",
                0xFF0F0F12, 0xFF1A1A20, 0xFF24242C, 0xFF383843, 0xFF5E5E6E,
                0xFFFF4D5A, 0xFFFBF3F4, 0xFFB0A6AA, 0xFF665B60, 0xFFFFD166),
        // ---- neutral themes (exact palettes, see setExact)
        // 纯黑 — true black + crisp white
        new Brand("BLACK", "纯黑", "PURE BLACK",
                0xFF000000, 0xFF08090B, 0xFF101216, 0xFF1E2127, 0xFF3A3F48,
                0xFFF0F3F8, 0xFFF7F9FC, 0xFF9EA6B2, 0xFF5A626E, 0xFFFFC857),
        // 纯白 — porcelain white + steel ink
        new Brand("WHITE", "纯白", "PURE WHITE",
                0xFFE7EBF0, 0xFFF3F6F9, 0xFFFFFFFF, 0xFFC4CEDB, 0xFF95A3B6,
                0xFF2A5F92, 0xFF111821, 0xFF3E4A5A, 0xFF6F7C8C, 0xFFB25B00),
        // 中性灰 — graphite + silver
        new Brand("GRAY", "中性灰", "NEUTRAL GRAY",
                0xFF0A0C0E, 0xFF14171A, 0xFF1E2227, 0xFF2D3239, 0xFF4E5661,
                0xFFD4D9E0, 0xFFF1F3F6, 0xFFA2A9B3, 0xFF626A75, 0xFFFFB454),
    };

    /** Short community-style Chinese names shown on the theme picker buttons (same order as BRANDS). */
    private static final String[] SHORT = {
            "RSI", "圣盾", "铁砧", "德雷克", "起源", "十字军", "武藏", "联合外域", "南船座",
            "巴努", "剜度", "加塔克", "奥波亚", "埃斯佩里亚", "克鲁格", "坦布里尔", "灰猫", "未来重工",
            "黑", "白", "灰",
    };

    public static int count() { return BRANDS.length; }
    public static String keyAt(int i) { return BRANDS[i].key; }
    public static String shortAt(int i) { return SHORT[Math.max(0, Math.min(SHORT.length - 1, i))]; }
    public static String shortOf(String key) {
        for (int i = 0; i < BRANDS.length; i++) if (BRANDS[i].key.equals(key)) return SHORT[i];
        return "";
    }
    private static boolean neutral(Brand b) {
        return "BLACK".equals(b.key) || "WHITE".equals(b.key) || "GRAY".equals(b.key);
    }
    private static boolean neutralKey(String key) {
        return "BLACK".equals(key) || "WHITE".equals(key) || "GRAY".equals(key);
    }
    /** The brand colour used as the fill of its picker button (brighter than the cockpit panel). */
    public static int fillAt(int i) {
        Brand b = BRANDS[i];
        if ("BLACK".equals(b.key)) return 0xFF0E1013;
        if ("WHITE".equals(b.key)) return 0xFFF4F6F9;
        if ("GRAY".equals(b.key)) return 0xFF5B626C;
        return lift(b.panel2, 118);
    }
    public static int accentAt(int i) { return BRANDS[i].accent; }
    public static int textAt(int i) { return BRANDS[i].text; }
    public static int bgAt(int i) { return neutral(BRANDS[i]) ? BRANDS[i].bg : lift(BRANDS[i].bg, 52); }
    public static boolean has(String key) {
        if (key == null) return false;
        for (Brand b : BRANDS) if (b.key.equals(key)) return true;
        return false;
    }
    /** True while the active theme is light (纯白 preset, or a custom theme with a light background):
     *  text on bright fills needs dark ink. */
    public static boolean light() { return "WHITE".equals(current) || (CUSTOM_KEY.equals(current) && customLight); }

    public static String detect(String manufacturer, String className) {
        String known = knownMaker(manufacturer, className);
        return known != null ? known : "RSI";
    }

    static String knownMaker(String manufacturer, String className) {
        String s = ((manufacturer == null ? "" : manufacturer) + " " + (className == null ? "" : className)).toLowerCase(Locale.US);
        if (s.contains("rsi") || s.contains("roberts") || s.contains("罗伯茨")) return "RSI";
        if (s.contains("aegs") || s.contains("aegis") || s.contains("圣盾")) return "AEGS";
        if (s.contains("anvl") || s.contains("anvil") || s.contains("铁砧") || s.contains("安威尔")) return "ANVL";
        if (s.contains("drak") || s.contains("drake") || s.contains("德雷克")) return "DRAK";
        if (s.contains("orig") || s.contains("origin") || s.contains("起源")) return "ORIG";
        if (s.contains("crus") || s.contains("十字军")) return "CRUS";
        if (s.contains("misc") || s.contains("musashi") || s.contains("武藏")) return "MISC";
        if (s.contains("cnou") || s.contains("consolidated") || s.contains("联合外域") || s.contains("外域")) return "CNOU";
        if (s.contains("argo") || s.contains("阿尔戈") || s.contains("南船座")) return "ARGO";
        if (s.contains("banu") || s.contains("巴努")) return "BANU";
        if (s.contains("vncl") || s.contains("vanduul") || s.contains("范杜尔") || s.contains("剜度")) return "VNCL";
        if (s.contains("gama") || s.contains("gatac") || s.contains("加塔克")) return "GAMA";
        if (s.contains("aopoa") || s.contains("xi'an") || s.contains("xian") || s.contains("奥波亚") || s.contains("希安")) return "AOPOA";
        if (s.contains("espr") || s.contains("esperia") || s.contains("埃斯佩里亚")) return "ESPR";
        if (s.contains("krig") || s.contains("kruger") || s.contains("克鲁格")) return "KRIG";
        if (s.contains("tmbl") || s.contains("tumbril") || s.contains("坦布里尔")) return "TMBL";
        if (s.contains("grey") || s.contains("灰猫")) return "GREY";
        if (s.contains("mirai") || s.contains("未来")) return "MIRAI";
        return null;
    }

    private static Brand brand(String key) {
        for (Brand b : BRANDS) if (b.key.equals(key)) return b;
        return BRANDS[0];
    }

    /** Apply the cockpit palette for a manufacturer. Returns true when the theme changed. */
    public static boolean apply(String manufacturer, String className) {
        String k = detect(manufacturer, className);
        boolean changed = !k.equals(current);
        current = k;
        applyBrand(brand(k));
        return changed;
    }

    /** Apply the palette of a brand key picked in the theme panel (never the on-foot palette). */
    public static boolean applyKey(String key) {
        if (!has(key)) return false;
        boolean changed = !key.equals(current);
        current = key;
        applyBrand(brand(key));
        return changed;
    }

    /** On-foot palette: sky blue on a dark background (used by the player / emote screen). */
    public static boolean applyPlayer() {
        boolean changed = !"PLAYER".equals(current);
        current = "PLAYER";
        set(0xFF04121C, 0xFF07202E, 0xFF0B2E40, 0xFF124359, 0xFF1F6C8C,
                0xFF7FD8FF, 0xFFE8F8FF, 0xFF7FB2C8, 0xFF3E6C80, 0xFFFFC24D);
        return changed;
    }

    // ---- 17.0.6-Alpha1261231_3：自定义主题 ---------------------------------------------------------------
    public static final String CUSTOM_KEY = "__custom__";

    /** 使用自定义主题的开关（prefs theme_custom_on）。 */
    public static boolean isCustomEnabled() { return customEnabled; }
    public static void setCustomEnabled(boolean on) { customEnabled = on; reapply(); }

    /** 由 背景色 / 强调色 / 点缀色 派生整套 10 色（含实时预览），结构同 17.0.5 老星盒的品牌配色。 */
    public static boolean applyCustomTheme() {
        boolean changed = !CUSTOM_KEY.equals(current);
        current = CUSTOM_KEY;
        int picked = bgColor(), accent = accentColor(), hot = hotColor();
        customLight = luminance(picked) > 0.62f;
        // 老配色里「品牌色」是亮色、真正的背景是它的深色阴影（如加塔克紫 #804AA6 → 底色 #120A18）：
        // 自定义背景色同样当作品牌代表色，深色主题取其 80% 压暗，浅色主题向白提亮（同纯白预设）。
        int bg = customLight ? mixRound(picked, 0xFFFFFFFF, 0.55f) : mixRound(picked, 0xFF000000, 0.80f);
        int panel, panel2, line, line2, text, dim, dim2;
        if (!customLight) {
            // 深色底：面板 / 线条 = 底色掺强调色逐级提亮（老配色里 bg → panel → panel2 的关系）
            panel = mixRound(bg, accent, 0.07f); panel2 = mixRound(bg, accent, 0.16f);
            line = mixRound(bg, accent, 0.28f); line2 = mixRound(bg, accent, 0.42f);
            text = mixRound(0xFFFFFFFF, bg, 0.10f);
        } else {
            // 浅色底：面板比底色更亮，线条靠强调色压深，文字用深墨
            panel = mixRound(bg, 0xFFFFFFFF, 0.45f); panel2 = mixRound(bg, 0xFFFFFFFF, 0.80f);
            line = mixRound(bg, accent, 0.30f); line2 = mixRound(bg, accent, 0.50f);
            text = mixRound(0xFF0E141B, bg, 0.10f);
        }
        dim = mixRound(text, bg, customLight ? 0.28f : 0.30f);
        dim2 = mixRound(text, bg, customLight ? 0.48f : 0.50f);
        C.BG = bg; C.PANEL = panel; C.PANEL2 = panel2; C.LINE = line; C.LINE2 = line2;
        C.MINT = accent; C.CREAM = text; C.DIM = dim; C.DIM2 = dim2;
        C.SKY = mixRound(accent, 0xFF9FD8FF, 0.35f);
        C.BLUE = mixRound(accent, 0xFF6C9BFF, 0.45f);
        C.VIOLET = mixRound(accent, 0xFFB79BFF, 0.4f);
        C.PINK = mixRound(accent, 0xFFFF8FC7, 0.4f);
        C.AMBER = hot; C.HOT = hot;
        C.ORANGE = mixRound(hot, 0xFFFF7A35, 0.45f);
        C.YELLOW = mixRound(hot, 0xFFFFE066, 0.5f);
        C.RED = customLight ? 0xFFD93636 : 0xFFFF6B6B;
        C.LIME = customLight ? 0xFF2F8F5B : 0xFF9FE6A8;
        C.PALETTE = new int[]{C.MINT, C.CREAM, C.SKY, hot, C.ORANGE, C.RED, C.YELLOW, C.LIME, C.VIOLET, C.PINK, 0xFFFFFFFF};
        return changed;
    }

    /** 感知亮度（0..1）：判断自定义背景是否为浅色。 */
    private static float luminance(int c) {
        return (((c >> 16) & 0xFF) * 0.2126f + ((c >> 8) & 0xFF) * 0.7152f + (c & 0xFF) * 0.0722f) / 255f;
    }

    private static void applyBrand(Brand b) {
        if (neutral(b)) {
            setExact(b);
        } else {
            set(b.bg, b.panel, b.panel2, b.line, b.line2, b.accent, b.text, b.dim, b.dim2, b.hot);
        }
    }

    /**
     * Raw (non-lifted) palette for the neutral themes: 纯黑 keeps the background truly black and
     * 纯白 uses a light porcelain palette with dark ink text. Everything else mirrors {@link #set}.
     */
    private static void setExact(Brand b) {
        boolean light = "WHITE".equals(b.key);
        C.PANEL = b.panel;
        C.PANEL2 = b.panel2;
        C.LINE = b.line;
        C.LINE2 = b.line2;
        C.MINT = b.accent;
        C.CREAM = b.text;
        C.DIM = b.dim;
        C.DIM2 = b.dim2;
        C.SKY = mix(b.accent, 0xFF9FD8FF, 0.35f);
        C.BLUE = mix(b.accent, 0xFF6C9BFF, 0.45f);
        C.VIOLET = mix(b.accent, 0xFFB79BFF, 0.4f);
        C.PINK = mix(b.accent, 0xFFFF8FC7, 0.4f);
        C.AMBER = b.hot;
        C.HOT = b.hot;
        C.ORANGE = mix(b.hot, 0xFFFF7A35, 0.45f);
        C.RED = light ? 0xFFD93636 : 0xFFFF6B6B;
        C.LIME = light ? 0xFF2F8F5B : 0xFF9FE6A8;
        C.YELLOW = mix(b.hot, 0xFFFFE066, 0.5f);
        C.BG = b.bg;
        C.PALETTE = new int[]{C.MINT, C.CREAM, C.SKY, b.hot, C.ORANGE, C.RED, C.YELLOW, C.LIME, C.VIOLET, C.PINK, 0xFFFFFFFF};
    }

    private static void set(int bg, int panel, int panel2, int line, int line2,
                            int accent, int text, int dim, int dim2, int hot) {
        // Backgrounds stay deep, but never black: every brand gets a visible tinted backdrop and a
        // lighter, more uniform UI layer (panels / buttons / lines / secondary text).
        C.BG = lift(bg, 52);
        C.PANEL = lift(panel, 70);
        C.PANEL2 = lift(panel2, 98);
        C.LINE = lift(line, 128);
        C.LINE2 = lift(line2, 168);
        C.MINT = accent; C.CREAM = text; C.DIM = lift(dim, 150); C.DIM2 = lift(dim2, 138);
        C.SKY = mix(accent, 0xFF9FD8FF, 0.35f);
        C.BLUE = mix(accent, 0xFF6C9BFF, 0.45f);
        C.VIOLET = mix(accent, 0xFFB79BFF, 0.4f);
        C.PINK = mix(accent, 0xFFFF8FC7, 0.4f);
        C.AMBER = hot;
        C.HOT = hot;
        C.ORANGE = mix(hot, 0xFFFF7A35, 0.45f);
        C.RED = 0xFFFF6B6B;
        C.LIME = 0xFF9FE6A8;
        C.YELLOW = mix(hot, 0xFFFFE066, 0.5f);
        C.PALETTE = new int[]{C.MINT, C.CREAM, C.SKY, hot, C.ORANGE, C.RED, C.YELLOW, C.LIME, C.VIOLET, C.PINK, 0xFFFFFFFF};
    }

    // ---- 17.0.6-Alpha1261231_3 custom theme colours (settings → 配色 → 自定义主题：背景色 / 强调色 / 点缀色) ----
    /** "#RRGGBB" (opaque, upper-case); null → "". */
    public static String hexOf(Integer color) {
        return color == null ? "" : String.format(Locale.US, "#%06X", color & 0xFFFFFF);
    }

    /** Parse "#RGB" / "#RRGGBB" (# optional, any case) to opaque ARGB; empty / invalid → null (= using the default). */
    public static Integer parseHex(String value) {
        if (value == null) return null;
        String s = value.trim();
        if (s.isEmpty()) return null;
        if (s.charAt(0) != '#') s = "#" + s;
        if (s.length() == 4) {
            s = "#" + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2) + s.charAt(3) + s.charAt(3);
        }
        if (s.length() != 7) return null;
        for (int i = 1; i < 7; i++) {
            char ch = s.charAt(i);
            boolean hex = (ch >= '0' && ch <= '9') || (ch >= 'a' && ch <= 'f') || (ch >= 'A' && ch <= 'F');
            if (!hex) return null;
        }
        try {
            return 0xFF000000 | Integer.parseInt(s.substring(1), 16);
        } catch (NumberFormatException e) {
            return null;
        }
    }

    private static Integer opaqueOrNull(Integer c) { return c == null ? null : (0xFF000000 | (c & 0xFFFFFF)); }

    /** Save the user's 背景色 / 强调色 / 点缀色 (null = default) and refresh the current theme. */
    public static void setCustomColors(Integer primary, Integer secondary, Integer tertiary) {
        customPrimary = opaqueOrNull(primary);
        customSecondary = opaqueOrNull(secondary);
        customTertiary = opaqueOrNull(tertiary);
        reapply();
    }

    /** Legacy two-slot entry: keeps whatever tertiary colour is already saved (never clears it). */
    public static void setCustomColors(Integer primary, Integer secondary) {
        setCustomColors(primary, secondary, customTertiary);
    }

    public static Integer getCustomPrimary() { return customPrimary; }
    public static Integer getCustomSecondary() { return customSecondary; }
    public static Integer getCustomTertiary() { return customTertiary; }
    public static boolean hasCustomPrimary() { return customPrimary != null; }
    public static boolean hasCustomSecondary() { return customSecondary != null; }
    public static boolean hasCustomTertiary() { return customTertiary != null; }

    /** Live preview (never saved): slot = {@link #SLOT_PRIMARY} / {@link #SLOT_SECONDARY} / {@link #SLOT_TERTIARY}; argb = null clears that slot. */
    public static void previewCustom(String slot, Integer argb) {
        if (SLOT_SECONDARY.equals(slot)) previewSecondary = opaqueOrNull(argb);
        else if (SLOT_TERTIARY.equals(slot)) previewTertiary = opaqueOrNull(argb);
        else previewPrimary = opaqueOrNull(argb);
        reapply();
    }

    /** Drop every live preview, restoring the saved custom colours / defaults, and refresh the current theme. */
    public static void clearPreview() {
        previewPrimary = null;
        previewSecondary = null;
        previewTertiary = null;
        reapply();
    }

    public static boolean isPreviewing(String slot) {
        if (SLOT_SECONDARY.equals(slot)) return previewSecondary != null;
        if (SLOT_TERTIARY.equals(slot)) return previewTertiary != null;
        return previewPrimary != null;
    }

    /** 背景色：实时预览 > 已保存 > 默认值。 */
    public static int bgColor() {
        return previewPrimary != null ? previewPrimary : (customPrimary != null ? customPrimary : DEFAULT_BG);
    }

    /** 强调色（中心圈 / 主要 UI）：实时预览 > 已保存 > 默认值。 */
    public static int accentColor() {
        return previewSecondary != null ? previewSecondary : (customSecondary != null ? customSecondary : DEFAULT_ACCENT);
    }

    /** 点缀色（特殊按键）：实时预览 > 已保存 > 默认值。 */
    public static int hotColor() {
        return previewTertiary != null ? previewTertiary : (customTertiary != null ? customTertiary : DEFAULT_HOT);
    }

    /** Re-apply the palette of {@link #current} plus the saved / preview custom colours (no theme switch). */
    public static void reapply() {
        if (CUSTOM_KEY.equals(current)) { applyCustomTheme(); return; }
        if ("PLAYER".equals(current)) { applyPlayer(); return; }
        if (has(current)) applyKey(current);
        else apply("RSI", null);
    }

    /** A brand accent as defined (kept for callers; custom colours now live in their own theme, not on top of a brand). */
    public static int effectiveAccent(int brandAccent) { return brandAccent; }

    /** A brand hot colour as defined (see {@link #effectiveAccent}). */
    public static int effectiveHot(int brandHot) { return brandHot; }

    /** Rounding mix (matches the Web mixColor). */
    private static int mixRound(int a, int b, float t) {
        int r = Math.min(255, Math.round(((a >> 16) & 0xFF) * (1 - t) + ((b >> 16) & 0xFF) * t));
        int g = Math.min(255, Math.round(((a >> 8) & 0xFF) * (1 - t) + ((b >> 8) & 0xFF) * t));
        int bl = Math.min(255, Math.round((a & 0xFF) * (1 - t) + (b & 0xFF) * t));
        return 0xFF000000 | (r << 16) | (g << 8) | bl;
    }

    /** Raise a colour so its brightest channel is at least {@code floor} — keeps the hue, kills black. */
    private static int lift(int c, int floor) {
        int r = (c >> 16) & 0xFF, g = (c >> 8) & 0xFF, b = c & 0xFF;
        int mx = Math.max(r, Math.max(g, b));
        if (mx >= floor) return 0xFF000000 | (r << 16) | (g << 8) | b;
        float k = floor / (float) Math.max(1, mx);
        r = Math.min(255, Math.round(r * k));
        g = Math.min(255, Math.round(g * k));
        b = Math.min(255, Math.round(b * k));
        return 0xFF000000 | (r << 16) | (g << 8) | b;
    }

    private static int mix(int a, int b, float t) {
        int r = (int) (((a >> 16) & 0xFF) * (1 - t) + ((b >> 16) & 0xFF) * t);
        int g = (int) (((a >> 8) & 0xFF) * (1 - t) + ((b >> 8) & 0xFF) * t);
        int bl = (int) ((a & 0xFF) * (1 - t) + (b & 0xFF) * t);
        return 0xFF000000 | (Math.min(255, r) << 16) | (Math.min(255, g) << 8) | Math.min(255, bl);
    }

    public static String label() {
        if ("PLAYER".equals(current)) return "步行模式配色";
        if (CUSTOM_KEY.equals(current)) return "自定义主题";
        Brand b = brand(current);
        return b.cn + " · " + b.en;
    }

    public static String brandCn() { return brand(current).cn; }

    public static String brandEn() { return brand(current).en; }

    // ---- StarBoxVM: read a brand's colours without switching the app theme (used by the boarding title card,
    // so its animation can play in the detected manufacturer's colours even while the palette cross-fades)
    public static int accentOf(String key) { return brand(key).accent; }
    public static int hotOf(String key) { return brand(key).hot; }
    public static int bgOf(String key) { Brand b = brand(key); return neutral(b) ? b.bg : lift(b.bg, 52); }
    public static int panelOf(String key) { return brand(key).panel; }
    public static int panel2Of(String key) { return brand(key).panel2; }
    public static int line2Of(String key) { return brand(key).line2; }
    public static int textOf(String key) { return brand(key).text; }
    public static int dimOf(String key) { return brand(key).dim; }
    public static int dim2Of(String key) { return brand(key).dim2; }
    public static String enOf(String key) { return brand(key).en; }
    public static String cnOf(String key) { return brand(key).cn; }
}
