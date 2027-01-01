package com.fuyoo.starbox;

import android.graphics.Bitmap;
import android.graphics.Canvas;
import android.graphics.LinearGradient;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RadialGradient;
import android.graphics.RectF;
import android.graphics.Shader;
import android.graphics.Typeface;
import android.view.KeyEvent;
import android.view.MotionEvent;

import java.util.Locale;

/**
 * StarBox 自绘 ARGB 色盘：设置 → 配色 里的「第一主题色 / 第二主题色」共用这一个实例。
 *
 * <p>纯 Canvas 绘制（不使用系统 Dialog / 系统颜色选择器），也不改动任何全局状态。面板内除
 * SV 方块 / 色相条 / 预设 / HEX / 按钮外，还带一块<b>实时界面预览</b>：用当前选中的主色（第一主题色）
 * 与辅色（第二主题色）重绘一个迷你星盒座舱（顶栏、星动栏、电源/告警列表、中心雷达+大数字+护盾、
 * 左右按键面板、底部速度条与琥珀色按钮），SV/色相拖动、预设、恢复默认时即时更新。</p>
 *
 * <pre>
 * // 1. 建立一个实例（只回传结果，不自己保存）
 * private final ColorPicker picker = new ColorPicker(new ColorPicker.Listener() {
 *     public void onPreview(int argb) { applyAccentPreview(slot, argb); invalidate(); }
 *     public void onCommit(int argb)  { saveAccent(slot, argb); invalidate(); }
 *     public void onCancel()          { restoreAccentPreview(slot); invalidate(); }
 * });
 *
 * // 2. 打开（点色盘）：当前色 + 应用默认色（「恢复默认」回到该值）+ 另一主题色（预览用）
 * //    5 参推荐写法（第一主题色：other = 第二主题色当前实际值；第二主题色：other = 第一主题色当前实际值）
 * picker.open(slot, title, currentArgb, defaultArgbForSlot, otherSlotArgb);
 * //    3 / 4 参旧写法仍可用：other 缺省为另一槽的应用默认色（第一 0xFF7FD8FF / 第二 0xFFFFC24D）
 * invalidate();
 *
 * // 3. 绘制：在 CockpitView 的虚拟坐标里、canvas.scale(scale, scale) 之后调用，
 * //    必须盖在整个设置页之上（越靠后越好，且不要再往上面画其它控件）。
 * picker.draw(canvas, W, DH, t);
 *
 * // 4. 触摸：CockpitView 的触摸坐标已除以 scale，用三参重载传虚拟坐标。
 * //    （普通全屏 View 直接 picker.onTouch(ev) 即可，用的是 MotionEvent 原始坐标）
 * if (picker.isOpen()) { boolean used = picker.onTouch(ev, px, py); invalidate(); return true; }
 *
 * // 5. 返回键 / 键盘键：返回 true 表示已消费。BACK、ESC 取消；ENTER 确定。
 * </pre>
 *
 * <p>坐标：{@link #draw(Canvas, float, float, long)} 的 W/H 是「虚拟画布」尺寸。面板按 1500×820
 * 的设计稿等比缩放并居中，四周留约 4% 边距，因此 2670×1200（CockpitView 虚拟画布约
 * 2002.5×900，带刘海时约 1902×900）、2000×900、1600×900（720p 虚拟画布）等横屏尺寸都能完整显示。
 * 触摸坐标必须和 draw 使用同一坐标系。</p>
 *
 * <p>预览配色的来源：{@code primaryColor}（主色）与 {@code secondaryColor}（辅色）。
 * 正在调整第一主题色（slot 为 primary/theme1/…）时主色 = 当前色、辅色 = 传入的 otherArgb；
 * 正在调整第二 / 第三主题色时主色 = 传入的 otherArgb（宿主传第一主题色）。17.0.6-Alpha1261231_2 #2
 * 口径：预览底色只跟第一主题色（背景第二色），主要 UI 跟第二主题色，特殊按键跟第三主题色 ——
 * 与 Theme.applyCustomOverrides / Web 端一致。</p>
 *
 * <p>颜色：只处理不透明的 RGB 主题色（alpha 一律强制为 0xFF）；HSV 内部以 float 保存，
 * 输出时再转 ARGB，避免反复转换漂移。所有回调都在调用线程（UI 线程）上同步执行。</p>
 */
final class ColorPicker {

    /** 取色回调。onPreview 在拖动/点预设/恢复默认时实时触发；onCommit 只在「确定」时触发；onCancel 在取消/Esc/返回/点遮罩时触发。 */
    public interface Listener {
        void onPreview(int argb);
        void onCommit(int argb);
        void onCancel();
    }

    // ---- 槽位标识（对 picker 本身是不透明字符串，只用于回显、默认标题和预览角色） -------------
    public static final String SLOT_PRIMARY = "theme1";
    public static final String SLOT_SECONDARY = "theme2";

    /** 应用默认主色 / 辅色（与 Theme.DEFAULT_PRIMARY / Theme.DEFAULT_SECONDARY 一致；旧 API 缺省 other 时使用）。 */
    static final int DEFAULT_PRIMARY = 0xFF7FD8FF;
    static final int DEFAULT_SECONDARY = 0xFFFFC24D;

    // ---- 命中标识 ------------------------------------------------------------------------
    static final int HIT_NONE = -1;
    static final int HIT_PANEL = 0;
    static final int HIT_OUTSIDE = 1;
    static final int HIT_SV = 2;
    static final int HIT_HUE = 3;
    static final int HIT_RESET = 4;
    static final int HIT_CANCEL = 5;
    static final int HIT_CONFIRM = 6;
    static final int HIT_CLOSE = 7;
    static final int HIT_SWATCH = 8;   // + 预设下标 0..11

    // ---- 固定配色（新星盒深蓝风格，与 StarDialog 的固定暗色弹层一致） ----------------------
    private static final int BG = 0xFF06101F;
    private static final int PANEL = 0xFF0A1A33;
    private static final int PANEL2 = 0xFF14305A;
    private static final int LINE2 = 0xFF3D70B0;
    private static final int MINT = 0xFF8FC4F5;
    private static final int CREAM = 0xFFDCEBFF;
    private static final int DIM = 0xFF7C9CC4;
    private static final int INK = 0xFF06101F;
    private static final int RED = 0xFFFF6B6B;

    // ---- 设计稿几何（1500×820，绘制时整体等比缩放） ----------------------------------------
    private static final float PW = 1500f, PH = 820f;

    // 说明：下面这些设计坐标常量与命中热区是包内可见的，方便 tests 直接验证布局数学；
    // 集成方请使用实例方法 bounds()/rectOf(name)，不要依赖这些数组。

    /** SV 方块（设计坐标，下同）：352×352。 */
    static final float[] SV_RECT = {56f, 138f, 408f, 490f};
    /** 色相条（竖向：上 0° 红，下 360° 红）：58×352。 */
    static final float[] HUE_RECT = {424f, 138f, 482f, 490f};
    /** 色相条的触摸热区：比可视条两侧各宽 12，竖向整条可拖。 */
    static final float[] HUE_HIT = {412f, 138f, 494f, 490f};
    /** 实时界面预览：938×396，占据面板右侧最大的一块区域。 */
    static final float[] PREVIEW_RECT = {506f, 136f, 1444f, 532f};
    static final float PREVIEW_W = 938f, PREVIEW_H = 396f;

    // 底部按钮：可视 130 高（720p/2.0 下 = 50.5dp），热区 144 高
    static final float[] RESET_RECT = {56f, 662f, 396f, 792f};
    static final float[] CANCEL_RECT = {908f, 662f, 1148f, 792f};
    static final float[] CONFIRM_RECT = {1164f, 662f, 1444f, 792f};
    static final float[] RESET_HIT = {51f, 655f, 401f, 799f};
    static final float[] CANCEL_HIT = {903f, 655f, 1153f, 799f};
    static final float[] CONFIRM_HIT = {1159f, 655f, 1449f, 799f};

    // 右上角关闭：可视 76×76，热区 136×130
    static final float[] CLOSE_VISUAL = {1372f, 30f, 1448f, 106f};
    static final float[] CLOSE_HIT = {1336f, 4f, 1472f, 134f};

    // 标题左侧的当前色小色块
    static final float[] TITLE_CHIP = {56f, 36f, 100f, 80f};

    // 预设色块：单排 12 个（在色盘与按钮之间，横贯面板）
    static final float SW_X = 56f, SW_Y = 552f, SW_GAP_X = 10f, SW_GAP_Y = 0f, SW_H = 98f;
    static final int SW_COLS = 12, SW_ROWS = 1, PRESET_COUNT = SW_COLS * SW_ROWS;
    static final float SW_W = (1444f - SW_X - SW_GAP_X * (SW_COLS - 1)) / SW_COLS;   // 106.5

    /** 12 个预设：星盒薄荷/天蓝/琥珀/明黄/绯红/青柠/紫罗兰/樱粉/暖橙/钴蓝/纯白/银灰。 */
    private static final int[] PRESETS = {
            0xFF8FC4F5, 0xFFA6DCFF, 0xFFFFB24A, 0xFFFFE27A,
            0xFFFF6B6B, 0xFF9FE6A8, 0xFFAE9CFF, 0xFFFF9BC8,
            0xFFFF8E45, 0xFF7FA8FF, 0xFFFFFFFF, 0xFF8B96A8
    };
    private static final String[] PRESET_NAMES = {
            "薄荷", "天蓝", "琥珀", "明黄",
            "绯红", "青柠", "紫罗兰", "樱粉",
            "暖橙", "钴蓝", "纯白", "银灰"
    };

    // 预览迷你座舱里的固定文字（不随主题变化的界面标签）
    private static final String[] MK_POWER_KEYS = {"主电源", "武器电源", "推进电源", "护盾电源"};
    private static final String[] MK_POWER_EN = {"POWER", "WEAPONS", "THRUSTERS", "SHIELDS"};
    private static final String[] MK_CHIPS = {"武器电源", "推进电源", "护盾电源"};
    private static final String[][] MK_SYSTEMS = {
            {"发电机", "在线"}, {"武器", "在线"}, {"推进", "在线"}, {"护盾", "在线"}, {"冷却器", "在线"},
            {"生命维持", "在线"}, {"重力发生器", "离线"}, {"传感器", "在线"}, {"护盾发射器", "在线"}
    };
    private static final String[][] MK_WARNINGS = {
            {"电力", "正常"}, {"武器", "轻微"}, {"推进", "正常"}, {"护盾", "轻微"}, {"冷却", "正常"},
            {"量子引擎", "正常"}, {"雷达", "正常"}, {"接近", "正常"}, {"被击中", "正常"}, {"导弹", "正常"}
    };

    // =====================================================================================
    //  纯 Java 颜色 / 几何数学（不碰 Android 对象；可被普通 JVM 单测直接调用）
    // =====================================================================================

    static float clamp01(float v) {
        return v < 0f ? 0f : (v > 1f ? 1f : (Float.isNaN(v) ? 0f : v));
    }

    private static int clampByte(int v) {
        return v < 0 ? 0 : (v > 255 ? 255 : v);
    }

    /** 强制不透明（主题色没有透明度概念）。 */
    static int opaque(int argb) {
        return 0xFF000000 | (argb & 0x00FFFFFF);
    }

    /**
     * ARGB → HSV。返回新数组 {h, s, v}：h ∈ [0,360)，s/v ∈ [0,1]。无彩色（灰/白/黑）h 为 0。
     * 纯数学实现（不调用 android.graphics.Color），避免不同 API 版本的取整差异。
     */
    static float[] argbToHsv(int argb) {
        float r = ((argb >> 16) & 0xFF) / 255f;
        float g = ((argb >> 8) & 0xFF) / 255f;
        float b = (argb & 0xFF) / 255f;
        float mx = Math.max(r, Math.max(g, b));
        float mn = Math.min(r, Math.min(g, b));
        float d = mx - mn;
        float h = 0f;
        if (d > 0f) {
            if (mx == r) h = ((g - b) / d) % 6f;
            else if (mx == g) h = (b - r) / d + 2f;
            else h = (r - g) / d + 4f;
            h *= 60f;
            if (h < 0f) h += 360f;
            if (h >= 360f) h -= 360f;
        }
        float s = mx <= 0f ? 0f : d / mx;
        return new float[]{h, s, mx};
    }

    /**
     * HSV → 不透明 ARGB。h 可为任意有限值（自动绕回 [0,360)），s/v 自动夹到 [0,1]；
     * NaN/Infinity 一律当 0 处理，绝不抛异常。
     */
    static int hsvToArgb(float h, float s, float v) {
        if (Float.isNaN(h) || Float.isInfinite(h)) h = 0f;
        if (Float.isNaN(s) || Float.isInfinite(s)) s = 0f;
        if (Float.isNaN(v) || Float.isInfinite(v)) v = 0f;
        h = h % 360f;
        if (h < 0f) h += 360f;
        s = clamp01(s);
        v = clamp01(v);
        float c = v * s;
        float hh = h / 60f;
        float x = c * (1f - Math.abs((hh % 2f) - 1f));
        float r, g, b;
        if (hh < 1f) { r = c; g = x; b = 0f; }
        else if (hh < 2f) { r = x; g = c; b = 0f; }
        else if (hh < 3f) { r = 0f; g = c; b = x; }
        else if (hh < 4f) { r = 0f; g = x; b = c; }
        else if (hh < 5f) { r = x; g = 0f; b = c; }
        else { r = c; g = 0f; b = x; }
        float m = v - c;
        int ri = clampByte(Math.round((r + m) * 255f));
        int gi = clampByte(Math.round((g + m) * 255f));
        int bi = clampByte(Math.round((b + m) * 255f));
        return 0xFF000000 | (ri << 16) | (gi << 8) | bi;
    }

    /** "#RRGGBB"（大写，不含 alpha）。 */
    static String hex(int argb) {
        return String.format(Locale.US, "#%06X", argb & 0xFFFFFF);
    }

    /** 两色线性混合（t=0 → a，t=1 → b），保留 a 的 alpha。 */
    static int mix(int a, int b, float t) {
        if (t < 0f) t = 0f;
        if (t > 1f) t = 1f;
        int r = Math.round(((a >> 16) & 0xFF) * (1f - t) + ((b >> 16) & 0xFF) * t);
        int g = Math.round(((a >> 8) & 0xFF) * (1f - t) + ((b >> 8) & 0xFF) * t);
        int bl = Math.round((a & 0xFF) * (1f - t) + (b & 0xFF) * t);
        return (a & 0xFF000000) | (clampByte(r) << 16) | (clampByte(g) << 8) | clampByte(bl);
    }

    /** 向白色提亮。 */
    static int lighten(int color, float f) {
        return mix(color, 0xFFFFFFFF, f);
    }

    /** 替换 alpha（a 自动夹到 [0,255]）。 */
    static int withAlpha(int color, int a) {
        if (a < 0) a = 0;
        if (a > 255) a = 255;
        return (color & 0x00FFFFFF) | (a << 24);
    }

    /** 放在给定底色上的文字颜色：亮底用深墨，暗底用白。 */
    static int contrastInk(int color) {
        int r = (color >> 16) & 0xFF, g = (color >> 8) & 0xFF, b = color & 0xFF;
        float lum = (0.2126f * r + 0.7152f * g + 0.0722f * b) / 255f;
        return lum > 0.58f ? INK : 0xFFFFFFFF;
    }

    /** SV 方块内一点 → {s, v}（越界自动夹到方块边缘）。sv 为 {l,t,r,b}。 */
    static float[] svFromPoint(float[] sv, float x, float y) {
        float w = Math.max(1e-6f, sv[2] - sv[0]);
        float h = Math.max(1e-6f, sv[3] - sv[1]);
        return new float[]{clamp01((x - sv[0]) / w), 1f - clamp01((y - sv[1]) / h)};
    }

    /** 色相条内一点 → h ∈ [0,360)。hue 为 {l,t,r,b}，只用到 t/b。 */
    static float hueFromPoint(float[] hue, float y) {
        float hh = Math.max(1e-6f, hue[3] - hue[1]);
        return Math.min(359.999f, clamp01((y - hue[1]) / hh) * 360f);
    }

    /** 色相 → 色相条上的 y 坐标（与 hueFromPoint 互逆）。 */
    static float huePosY(float[] hue, float h) {
        float t = clamp01(h / 360f);
        return hue[1] + t * (hue[3] - hue[1]);
    }

    /** 预设 i 的可视矩形（设计坐标）。 */
    static void swatchRect(int i, float[] out) {
        int col = i % SW_COLS, row = i / SW_COLS;
        out[0] = SW_X + col * (SW_W + SW_GAP_X);
        out[1] = SW_Y + row * (SW_H + SW_GAP_Y);
        out[2] = out[0] + SW_W;
        out[3] = out[1] + SW_H;
    }

    /** 预设 i 的触摸热区：在可视块基础上向外扩（相邻热区边界相接、不重叠）。 */
    static void swatchHitRect(int i, float[] out) {
        swatchRect(i, out);
        out[0] -= 5f;
        out[1] -= 5f;
        out[2] += 5f;
        out[3] += 5f;
    }

    static boolean inRect(float[] r, float x, float y) {
        return r != null && x >= r[0] && x <= r[2] && y >= r[1] && y <= r[3];
    }

    /** slot 是否表示「第二主题色 / 辅色」。 */
    static boolean slotIsSecondary(String slot) {
        String s = slot == null ? "" : slot.toLowerCase(Locale.US);
        return s.contains("2") || s.contains("second") || s.contains("secondary") || s.contains("sub") || s.contains("第二");
    }

    /** slot 是否表示「第一主题色 / 主色」。 */
    static boolean slotIsPrimary(String slot) {
        String s = slot == null ? "" : slot.toLowerCase(Locale.US);
        return s.contains("1") || s.contains("first") || s.contains("primary") || s.contains("main") || s.contains("第一");
    }

    /** slot 是否表示「第三主题色 / 点缀色」。 */
    static boolean slotIsTertiary(String slot) {
        String s = slot == null ? "" : slot.toLowerCase(Locale.US);
        return s.contains("3") || s.contains("third") || s.contains("tertiary") || s.contains("第三");
    }

    /** 未给标题时按 slot 推断（第一 / 第二主题色）。 */
    static String defaultTitle(String slot) {
        if (slotIsSecondary(slot)) return "第二主题色";
        if (slotIsPrimary(slot)) return "第一主题色";
        return "自定义配色";
    }

    /** 旧 3/4 参 open 未传另一主题色时的兜底：正在改主色 → 辅色用应用默认辅色；改辅色 → 主色用默认主色。 */
    static int fallbackCompanion(String slot) {
        return slotIsSecondary(slot) ? DEFAULT_PRIMARY : DEFAULT_SECONDARY;
    }

    /**
     * 预览用 {主色, 辅色}：slot=primary/theme1/… → {当前色, other}；slot=secondary/theme2/… → {other, 当前色}。
     * 17.0.6-Alpha1261231_2 #2：第三主题色（tertiary/第三/3）按辅位处理 —— P 恒为传入的另一槽颜色
     * （宿主传第一主题色），保证调整第三槽时预览底色（只认 P）不跟着变。
     * 纯函数，供状态同步与单测使用。
     */
    static int[] previewColors(String slot, int current, int other) {
        int c = opaque(current), o = opaque(other);
        return slotIsSecondary(slot) || slotIsTertiary(slot) ? new int[]{o, c} : new int[]{c, o};
    }

    /** 标题旁的小标签：SLOT · <slot>。 */
    static String slotTag(String slot) {
        String s = slot == null ? "" : slot.trim();
        if (s.isEmpty()) return "CUSTOM COLOUR";
        StringBuilder b = new StringBuilder();
        boolean lastSpace = false;
        for (int i = 0; i < s.length() && b.length() < 20; i++) {
            char ch = s.charAt(i);
            if (Character.isWhitespace(ch) || ch == '_' || ch == '-') {
                if (!lastSpace && b.length() > 0) { b.append(' '); lastSpace = true; }
            } else {
                b.append(Character.toUpperCase(ch));
                lastSpace = false;
            }
        }
        String t = b.toString().trim();
        return t.isEmpty() ? "CUSTOM COLOUR" : "SLOT · " + t;
    }

    /**
     * 纯几何：把设计稿放进 W×H 的坐标系。所有命中判断都在设计坐标里做，
     * 因此缩放/居中逻辑与绘制完全一致，也方便单测。
     */
    static final class Geo {
        float W, H;      // 调用方传入的坐标空间
        float s;         // 设计稿 → 坐标空间的等比缩放
        float px, py;    // 面板左上角
        boolean valid;

        void layout(float w, float h) {
            W = w;
            H = h;
            if (!(w > 0f) || !(h > 0f) || Float.isNaN(w) || Float.isNaN(h) || Float.isInfinite(w) || Float.isInfinite(h)) {
                s = 0f; px = 0f; py = 0f; valid = false;
                return;
            }
            float mx = Math.max(24f, w * 0.045f);
            float my = Math.max(20f, h * 0.04f);
            float sc = Math.min(1f, Math.min((w - 2f * mx) / PW, (h - 2f * my) / PH));
            if (!(sc > 0f) || Float.isNaN(sc)) sc = 0.01f;
            if (sc < 0.01f) sc = 0.01f;
            s = sc;
            px = (w - PW * s) * 0.5f;
            py = (h - PH * s) * 0.5f;
            valid = true;
        }

        float designX(float x) { return (x - px) / s; }
        float designY(float y) { return (y - py) / s; }
        float screenX(float dx) { return px + dx * s; }
        float screenY(float dy) { return py + dy * s; }

        /** 面板可视矩形（调用方坐标）。 */
        float[] panelRect() {
            return new float[]{screenX(0f), screenY(0f), screenX(PW), screenY(PH)};
        }

        /**
         * 命中：返回 HIT_*。热区优先级：关闭 > 确定/取消/恢复默认 > SV > 色相条 > 预设 > 面板空白/预览 > 遮罩。
         * 预览区域只用于展示，不参与交互（返回 HIT_PANEL）。
         */
        int hit(float x, float y) {
            if (!valid) return HIT_NONE;
            float dx = designX(x), dy = designY(y);
            if (dx < 0f || dx > PW || dy < 0f || dy > PH) return HIT_OUTSIDE;
            if (inRect(CLOSE_HIT, dx, dy)) return HIT_CLOSE;
            if (inRect(CONFIRM_HIT, dx, dy)) return HIT_CONFIRM;
            if (inRect(CANCEL_HIT, dx, dy)) return HIT_CANCEL;
            if (inRect(RESET_HIT, dx, dy)) return HIT_RESET;
            if (inRect(SV_RECT, dx, dy)) return HIT_SV;
            if (inRect(HUE_HIT, dx, dy)) return HIT_HUE;
            float[] t = new float[4];
            for (int i = 0; i < PRESET_COUNT; i++) {
                swatchHitRect(i, t);
                if (inRect(t, dx, dy)) return HIT_SWATCH + i;
            }
            return HIT_PANEL;
        }

        /**
         * 返回命名区域在调用方坐标里的矩形（供集成方/自动化测试定位）：
         * panel、close、sv、hue、preview、reset、cancel、confirm、swatch0..swatch11。
         * 可点击项返回的是热区；sv/preview 为可视矩形；未知名字返回 null。
         */
        float[] rectOf(String name) {
            if (!valid || name == null) return null;
            String n = name.trim().toLowerCase(Locale.US);
            float[] d = null;
            if ("panel".equals(n)) d = new float[]{0f, 0f, PW, PH};
            else if ("close".equals(n)) d = CLOSE_HIT;
            else if ("sv".equals(n)) d = SV_RECT;
            else if ("hue".equals(n)) d = HUE_HIT;
            else if ("preview".equals(n)) d = PREVIEW_RECT;
            else if ("reset".equals(n)) d = RESET_HIT;
            else if ("cancel".equals(n)) d = CANCEL_HIT;
            else if ("confirm".equals(n)) d = CONFIRM_HIT;
            else if (n.startsWith("swatch")) {
                try {
                    int i = Integer.parseInt(n.substring(6));
                    if (i >= 0 && i < PRESET_COUNT) {
                        float[] t = new float[4];
                        swatchHitRect(i, t);
                        d = t;
                    }
                } catch (NumberFormatException ignored) {
                }
            }
            if (d == null) return null;
            return new float[]{screenX(d[0]), screenY(d[1]), screenX(d[2]), screenY(d[3])};
        }
    }

    // =====================================================================================
    //  实例状态
    // =====================================================================================

    private static final int DRAG_NONE = 0, DRAG_SV = 1, DRAG_HUE = 2;
    private static final int INVALID_POINTER = -1;

    private final Listener listener;
    private final Geo geo = new Geo();

    private boolean open = false;
    private String slot = "";
    private String title = "";
    private int defaultArgb = DEFAULT_PRIMARY;
    private int otherArgb = DEFAULT_SECONDARY;
    private float h = 0f, s = 0f, v = 1f;
    private int current = DEFAULT_PRIMARY;
    /** 预览用的实际主色 / 辅色（随当前色、otherArgb、slot 角色实时同步）。 */
    private int primaryColor = DEFAULT_PRIMARY;
    private int secondaryColor = DEFAULT_SECONDARY;
    private boolean editingSecondary = false;
    private long openAt = Long.MIN_VALUE;
    private int pressedHit = HIT_NONE;
    private int dragMode = DRAG_NONE;
    /** 发起当前手势的手指 id（-1 = 没有进行中的手势）。只允许这根手指驱动拖动/按下状态。 */
    private int activePointerId = INVALID_POINTER;
    private float lastW = 0f, lastH = 0f;

    // ---- 画笔（全部在实例里，避免静态初始化碰 Android；构造一次复用） ---------------------
    private final Paint fillP = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint strokeP = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint textP = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint satP = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint valP = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint hueP = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint panelP = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint previewBgP = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Paint previewGlowP = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Path path = new Path();
    private final RectF rect = new RectF();

    private final Typeface tfBold;
    private final Typeface tfMono;
    private final Typeface tfMonoBold;
    private boolean shadersReady = false;
    private RadialGradient previewGlow;
    private int previewGlowColor = 0;
    /** 外部真实界面预览位图（宿主 CockpitView 渲染的载具 HUD）；null 时回退内置迷你座舱示意。生命周期由宿主管理。 */
    private Bitmap previewBitmap = null;
    private final Paint previewBmpP = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);
    /** 17.0.6-Alpha1261230_8 T02：界面底色渐变预设（"" / "off" = 原深蓝渐变现状）；预览底色按它绘制。 */
    private String bgGradient = "";

    ColorPicker(Listener listener) {
        this.listener = listener;
        tfBold = Typeface.create("sans-serif-condensed", Typeface.BOLD);
        tfMono = Typeface.create("monospace", Typeface.NORMAL);
        tfMonoBold = Typeface.create("monospace", Typeface.BOLD);
        fillP.setStyle(Paint.Style.FILL);
        strokeP.setStyle(Paint.Style.STROKE);
        strokeP.setStrokeJoin(Paint.Join.ROUND);
        strokeP.setStrokeCap(Paint.Cap.ROUND);
        textP.setAntiAlias(true);
        satP.setStyle(Paint.Style.FILL);
        valP.setStyle(Paint.Style.FILL);
        hueP.setStyle(Paint.Style.FILL);
        panelP.setStyle(Paint.Style.FILL);
        previewBgP.setStyle(Paint.Style.FILL);
        previewGlowP.setStyle(Paint.Style.FILL);
    }

    // =====================================================================================
    //  对外 API
    // =====================================================================================

    boolean isOpen() { return open; }

    String slot() { return slot; }

    String title() { return title; }

    /** 当前选择（不透明 ARGB）。 */
    int color() { return current; }

    int defaultArgb() { return defaultArgb; }

    /** 另一主题色（预览用；见 5 参 open / setOtherArgb）。 */
    int otherArgb() { return otherArgb; }

    /** 预览用主色：正在改第一主题色时 = 当前色，否则 = otherArgb。 */
    int primaryColor() { return primaryColor; }

    /** 预览用辅色：正在改第二主题色时 = 当前色，否则 = otherArgb。 */
    int secondaryColor() { return secondaryColor; }

    /** 当前是否在调整第二主题色（辅色）；否则为第一主题色（主色）。 */
    boolean editingSecondary() { return editingSecondary; }

    /**
     * 提供外部位图作为「界面预览」：宿主把真实界面（载具 HUD）渲染进一张 Bitmap 交给取色器，
     * draw 时按预览区等比 cover 铺满并做圆角裁剪；拖动选色时宿主重建位图即可实时更新。
     * 传 null 恢复内置迷你座舱示意。位图的创建 / 回收完全由宿主负责，取色器只持有引用。
     */
    void setPreviewBitmap(Bitmap bmp) { previewBitmap = bmp; }

    /** 17.0.6-Alpha1261230_8 T02：设置界面底色渐变预设，迷你座舱预览底色随之按该预设绘制。 */
    void setBgGradient(String preset) {
        bgGradient = preset == null ? "" : preset;
        syncPreviewColors();
    }

    /** 当前外部预览位图（可能为 null = 使用内置迷你座舱示意）。 */
    Bitmap previewBitmap() { return previewBitmap; }

    /** 3 参打开：「恢复默认」回到 initialArgb；预览的另一主题色用应用默认值兜底。 */
    void open(String slot, String title, int initialArgb) {
        open(slot, title, initialArgb, initialArgb, fallbackCompanion(slot));
    }

    /**
     * 4 参打开：初始当前色 = initialArgb，「恢复默认」回到 defaultArgb；预览的另一主题色用应用默认值兜底。
     * 已打开时再次调用会直接切换到新目标（不会触发上一次的 onCancel/onCommit）。
     */
    void open(String slot, String title, int initialArgb, int defaultArgb) {
        open(slot, title, initialArgb, defaultArgb, fallbackCompanion(slot));
    }

    /**
     * 5 参打开（推荐）：initialArgb = 当前保存/生效色，defaultArgb = 该槽的应用默认色（「恢复默认」回到它），
     * otherArgb = 另一主题色当前实际生效的颜色（用于实时界面预览的辅色/主色）。
     * 例：改第一主题色时 otherArgb = Theme.secondaryColor()；改第二主题色时 otherArgb = Theme.primaryColor()。
     */
    void open(String slot, String title, int initialArgb, int defaultArgb, int otherArgb) {
        this.slot = slot == null ? "" : slot;
        this.title = title == null ? "" : title.trim();
        this.defaultArgb = opaque(defaultArgb);
        this.otherArgb = opaque(otherArgb);
        this.editingSecondary = slotIsSecondary(this.slot);
        int c = opaque(initialArgb);
        float[] hsv = argbToHsv(c);
        h = hsv[0];
        s = hsv[1];
        v = hsv[2];
        current = c;
        syncPreviewColors();
        pressedHit = HIT_NONE;
        dragMode = DRAG_NONE;
        activePointerId = INVALID_POINTER;
        openAt = Long.MIN_VALUE;
        open = true;
        if (lastW > 0f && lastH > 0f) geo.layout(lastW, lastH);
    }

    /** 运行中更新「另一主题色」（例如另一槽刚被预览/保存）；不触发任何回调。 */
    void setOtherArgb(int argb) {
        otherArgb = opaque(argb);
        syncPreviewColors();
    }

    /** 只关闭，不触发任何回调（集成方自己已经处理完结果时用）。 */
    void close() {
        open = false;
        pressedHit = HIT_NONE;
        dragMode = DRAG_NONE;
        activePointerId = INVALID_POINTER;
    }

    /**
     * 只丢弃当前按下/拖动状态，不关闭面板、不触发回调。宿主在 onPause / 窗口失焦 / 系统抢走触摸流时
     * 可调用它兜底，保证色盘不会残留“按着/拖着”的状态。
     */
    void abortGesture() {
        pressedHit = HIT_NONE;
        dragMode = DRAG_NONE;
        activePointerId = INVALID_POINTER;
    }

    /** 以当前色提交；未打开时无操作。 */
    void commit() {
        if (!open) return;
        int c = current;
        close();
        if (listener != null) listener.onCommit(c);
    }

    /** 取消；未打开时无操作。 */
    void cancel() {
        if (!open) return;
        close();
        if (listener != null) listener.onCancel();
    }

    /**
     * 返回键 / 键盘键。未打开返回 false；打开时一律返回 true（消费）：
     * BACK、ESC → 取消；ENTER、DPAD_CENTER、NUMPAD_ENTER → 确定；其它键只吞掉。
     */
    boolean onKey(int keyCode) {
        if (!open) return false;
        if (keyCode == KeyEvent.KEYCODE_BACK || keyCode == KeyEvent.KEYCODE_ESCAPE) {
            cancel();
            return true;
        }
        if (keyCode == KeyEvent.KEYCODE_ENTER || keyCode == KeyEvent.KEYCODE_DPAD_CENTER
                || keyCode == KeyEvent.KEYCODE_NUMPAD_ENTER) {
            commit();
            return true;
        }
        return true;
    }

    /**
     * 触摸入口（普通全屏 View：MotionEvent 坐标就是 draw 的坐标系）。
     * 返回 true 表示已消费；未打开时返回 false，调用方可以直接把事件继续传下去。
     */
    boolean onTouch(MotionEvent e) {
        if (e == null) return false;
        return onTouch(e, e.getX(), e.getY());
    }

    /**
     * 触摸入口（CockpitView 这类带 canvas.scale 的虚拟画布）：x/y 传虚拟画布坐标（与 draw 的 W/H 一致）。
     * 内部只读取 MotionEvent 的 action，不读取其坐标。
     */
    boolean onTouch(MotionEvent e, float x, float y) {
        if (e == null || !open) return false;
        int action = e.getActionMasked();
        if (action == MotionEvent.ACTION_DOWN) {
            activePointerId = e.getPointerId(0);
            return onTouchAt(action, x, y);
        }
        if (action == MotionEvent.ACTION_POINTER_UP) {
            // 只有“发起手势的那根手指”抬起才结束手势；第二指抬起不影响拖动。
            if (activePointerId != INVALID_POINTER && e.getPointerId(e.getActionIndex()) == activePointerId) {
                finishActivePointer(x, y);
            }
            return true;
        }
        if (action == MotionEvent.ACTION_MOVE || action == MotionEvent.ACTION_UP) {
            // 指针被系统替换/丢失（多见于多指、系统手势、窗口失焦）：按当前坐标收尾并清状态，
            // 绝不让 pressedHit / dragMode 残留到下一次手势。
            if (activePointerId != INVALID_POINTER && e.findPointerIndex(activePointerId) < 0) {
                finishActivePointer(x, y);
                return true;
            }
        }
        return onTouchAt(action, x, y);
    }

    /**
     * 结束当前手势（换指/指针丢失/发起手指抬起）：SV/色相拖动按最后坐标收敛，按钮/预设只清按下状态，
     * 不触发确定/取消等按钮动作——避免多指时松手误触。
     */
    private void finishActivePointer(float x, float y) {
        if (geo.valid) {
            float dx = geo.designX(x), dy = geo.designY(y);
            if (dragMode == DRAG_SV) pickSV(dx, dy);
            else if (dragMode == DRAG_HUE) pickHue(dy);
        }
        pressedHit = HIT_NONE;
        dragMode = DRAG_NONE;
        activePointerId = INVALID_POINTER;
    }

    /** 纯 action + 坐标的触摸入口（自动化/单测可直接调用，不依赖 MotionEvent 构造）。 */
    boolean onTouchAt(int action, float x, float y) {
        if (!open) return false;
        if (!geo.valid) return true;   // 还没画过：先吞掉事件，避免点穿到下层
        float dx = geo.designX(x), dy = geo.designY(y);
        switch (action) {
            case MotionEvent.ACTION_DOWN: {
                pressedHit = geo.hit(x, y);
                dragMode = DRAG_NONE;
                if (pressedHit == HIT_SV) {
                    dragMode = DRAG_SV;
                    pickSV(dx, dy);
                } else if (pressedHit == HIT_HUE) {
                    dragMode = DRAG_HUE;
                    pickHue(dy);
                } else if (pressedHit >= HIT_SWATCH) {
                    int i = pressedHit - HIT_SWATCH;
                    if (i >= 0 && i < PRESET_COUNT) selectColor(PRESETS[i]);
                }
                return true;
            }
            case MotionEvent.ACTION_MOVE: {
                if (dragMode == DRAG_SV) { pickSV(dx, dy); return true; }
                if (dragMode == DRAG_HUE) { pickHue(dy); return true; }
                if (pressedHit != HIT_NONE) {
                    if (geo.hit(x, y) != pressedHit) pressedHit = HIT_NONE;
                }
                return true;
            }
            case MotionEvent.ACTION_UP: {
                int up = geo.hit(x, y);
                int pressed = pressedHit;
                int drag = dragMode;
                pressedHit = HIT_NONE;
                dragMode = DRAG_NONE;
                activePointerId = INVALID_POINTER;
                if (drag == DRAG_SV) { pickSV(dx, dy); return true; }
                if (drag == DRAG_HUE) { pickHue(dy); return true; }
                if (pressed == HIT_OUTSIDE) { if (up == HIT_OUTSIDE) cancel(); return true; }
                if (pressed == HIT_CLOSE) { if (up == HIT_CLOSE) cancel(); return true; }
                if (pressed == HIT_CONFIRM) { if (up == HIT_CONFIRM) commit(); return true; }
                if (pressed == HIT_CANCEL) { if (up == HIT_CANCEL) cancel(); return true; }
                if (pressed == HIT_RESET) { if (up == HIT_RESET) selectColor(defaultArgb); return true; }
                return true;
            }
            case MotionEvent.ACTION_CANCEL: {
                pressedHit = HIT_NONE;
                dragMode = DRAG_NONE;
                activePointerId = INVALID_POINTER;
                return true;
            }
            default:
                return true;
        }
    }

    /** 面板矩形（调用方坐标，最近一次 draw 的布局）；还没布局过时返回全 0。 */
    float[] bounds() {
        if (!geo.valid) return new float[4];
        return geo.panelRect();
    }

    /**
     * 命名区域（调用方坐标）：panel、close、sv、hue、preview、reset、cancel、confirm、swatch0..swatch11。
     * 可点击项返回热区。未知名字或尚未布局返回 null。
     */
    float[] rectOf(String name) {
        return geo.valid ? geo.rectOf(name) : null;
    }

    // =====================================================================================
    //  颜色状态
    // =====================================================================================

    private void syncPreviewColors() {
        int[] pv = previewColors(slot, current, otherArgb);
        primaryColor = pv[0];
        secondaryColor = pv[1];
        previewBgP.setStyle(Paint.Style.FILL);
        // 17.0.6-Alpha1261231_3：预览区实际显示宿主渲染的真实 HUD 位图（随 Theme 的自定义主题实时重绘）；
        // 这里的 shader 只是没有位图时的衬底 —— 第二色 = 当前面板第二色，调第二 / 第三槽时底色不变。
        if (!bgGradient.isEmpty() && !"off".equals(bgGradient)) {
            previewBgP.setShader(CockpitView.buildBgGradient(bgGradient, 0f, 0f, PREVIEW_W, PREVIEW_H,
                    0xFF000000 | primaryColor, 0xFF000000 | secondaryColor));
            return;
        }
        // 最终口径：界面预览图底色跟随第一主题色（背景第二色），第二主题色不再掺入底色。
        int bgTop = mix(0xFF0B182E, primaryColor, 0.22f);
        int bgBot = mix(0xFF040A14, primaryColor, 0.10f);
        previewBgP.setShader(new LinearGradient(0f, 0f, 0f, PREVIEW_H, bgTop, bgBot, Shader.TileMode.CLAMP));
    }

    private void pickSV(float dx, float dy) {
        float ns = clamp01((dx - SV_RECT[0]) / (SV_RECT[2] - SV_RECT[0]));
        float nv = 1f - clamp01((dy - SV_RECT[1]) / (SV_RECT[3] - SV_RECT[1]));
        h = normalizeHue(h);
        s = ns;
        v = nv;
        int c = hsvToArgb(h, s, v);
        if (c != current) {
            current = c;
            syncPreviewColors();
            if (listener != null) listener.onPreview(current);
        }
    }

    private void pickHue(float dy) {
        h = hueFromPoint(HUE_RECT, dy);
        int c = hsvToArgb(h, s, v);
        if (c != current) {
            current = c;
            syncPreviewColors();
            if (listener != null) listener.onPreview(current);
        }
    }

    /** 直接选中一个颜色（预设 / 恢复默认）：保留精确 RGB，并从它反推 HSV 作为后续拖动的起点。 */
    private void selectColor(int argb) {
        int c = opaque(argb);
        float[] hsv = argbToHsv(c);
        h = hsv[0];
        s = hsv[1];
        v = hsv[2];
        if (c != current) {
            current = c;
            syncPreviewColors();
            if (listener != null) listener.onPreview(current);
        }
    }

    private static float normalizeHue(float h) {
        if (Float.isNaN(h) || Float.isInfinite(h)) return 0f;
        h = h % 360f;
        return h < 0f ? h + 360f : h;
    }

    // =====================================================================================
    //  绘制
    // =====================================================================================

    private void ensureShaders() {
        if (shadersReady) return;
        satP.setShader(new LinearGradient(SV_RECT[0], 0f, SV_RECT[2], 0f,
                0xFFFFFFFF, 0x00FFFFFF, Shader.TileMode.CLAMP));
        valP.setShader(new LinearGradient(0f, SV_RECT[1], 0f, SV_RECT[3],
                0x00000000, 0xFF000000, Shader.TileMode.CLAMP));
        hueP.setShader(new LinearGradient(0f, HUE_RECT[1], 0f, HUE_RECT[3],
                new int[]{0xFFFF0000, 0xFFFFFF00, 0xFF00FF00, 0xFF00FFFF, 0xFF0000FF, 0xFFFF00FF, 0xFFFF0000},
                new float[]{0f, 1f / 6f, 2f / 6f, 3f / 6f, 4f / 6f, 5f / 6f, 1f},
                Shader.TileMode.CLAMP));
        panelP.setShader(new LinearGradient(0f, 0f, 0f, PH, 0xFD0D2142, 0xFB08162A, Shader.TileMode.CLAMP));
        previewBgP.setShader(new LinearGradient(0f, 0f, 0f, PREVIEW_H, 0xFF0D2344, 0xFF061020, Shader.TileMode.CLAMP));
        shadersReady = true;
    }

    /**
     * 画一帧。调用方负责在合适的 canvas 变换下调用（CockpitView：canvas.scale(scale, scale) 之后），
     * 并且这一帧要盖在整个设置页之上。t 为单调毫秒（例如 CockpitView 的 now()）；首次 draw 会记录
     * 入场动画起点（约 200 ms 的轻微上滑+缩放），即便 t 不变面板也立即可见、可点。
     */
    void draw(Canvas c, float W, float H, long t) {
        if (!open || c == null) return;
        if (!(W > 0f) || !(H > 0f) || Float.isNaN(W) || Float.isNaN(H)) return;
        ensureShaders();
        lastW = W;
        lastH = H;
        geo.layout(W, H);
        if (!geo.valid) return;
        if (openAt == Long.MIN_VALUE) openAt = t;
        float k = clamp01((t - openAt) / 200f);
        float e = 1f - (1f - k) * (1f - k) * (1f - k);

        // 1) 全屏遮罩：固定不透明度（不随动画淡入，保证第一帧就压住下层且面板可见）
        fillP.setShader(null);
        fillP.setColor(withAlpha(BG, 204));
        c.drawRect(0f, 0f, W, H, fillP);

        // 2) 面板：轻微上滑 + 缩放入场
        boolean anim = e < 0.999f;
        if (anim) {
            float sc = 0.985f + 0.015f * e;
            float cx = W * 0.5f, cy = H * 0.5f;
            c.save();
            c.translate(cx, cy);
            c.scale(sc, sc);
            c.translate(-cx, -cy);
            c.translate(0f, (1f - e) * 18f);
        }
        c.save();
        c.translate(geo.px, geo.py);
        c.scale(geo.s, geo.s);
        drawPanel(c, t);
        c.restore();
        if (anim) c.restore();
    }

    private void drawPanel(Canvas c, long t) {
        // 外发光：两层宽描边
        bevelPath(0f, 0f, PW, PH, 32f);
        strokeP.setStyle(Paint.Style.STROKE);
        strokeP.setStrokeWidth(20f);
        strokeP.setColor(withAlpha(MINT, 18));
        c.drawPath(path, strokeP);
        strokeP.setStrokeWidth(10f);
        strokeP.setColor(withAlpha(MINT, 34));
        c.drawPath(path, strokeP);

        // 深蓝面板 + 细描边
        fillP.setShader(null);
        c.drawPath(path, panelP);
        strokeP.setStrokeWidth(1.8f);
        strokeP.setColor(withAlpha(LINE2, 240));
        c.drawPath(path, strokeP);

        // 内层发丝线
        bevelPath(5f, 5f, PW - 5f, PH - 5f, 28f);
        strokeP.setStrokeWidth(1f);
        strokeP.setColor(withAlpha(MINT, 24));
        c.drawPath(path, strokeP);

        // 顶部 / 底部强调线与四角括号
        line(c, 64f, 1.6f, 140f, 1.6f, withAlpha(MINT, 245), 3f);
        line(c, PW - 140f, PH - 1.6f, PW - 64f, PH - 1.6f, withAlpha(LINE2, 210), 2.4f);
        brackets(c, 18f, 18f, PW - 18f, PH - 18f, 26f, withAlpha(MINT, 122), 1.6f);

        drawHeader(c, t);
        drawColorArea(c, t);
        drawPreview(c, t);
        drawPresets(c, t);
        drawButtons(c, t);
    }

    private void drawHeader(Canvas c, long t) {
        // 当前色小色块
        float[] ch = TITLE_CHIP;
        bevelPath(ch[0], ch[1], ch[2], ch[3], 10f);
        strokeP.setStyle(Paint.Style.STROKE);
        strokeP.setStrokeWidth(8f);
        strokeP.setColor(withAlpha(current, 95));
        c.drawPath(path, strokeP);
        fillP.setShader(null);
        fillP.setColor(current);
        c.drawPath(path, fillP);
        strokeP.setStrokeWidth(1.8f);
        strokeP.setColor(withAlpha(CREAM, 228));
        c.drawPath(path, strokeP);

        // 标题 + slot 标签（自动收缩，保证不压到右侧 HEX 读数）
        String tt = title.isEmpty() ? defaultTitle(slot) : title;
        String tag = slotTag(slot);
        float tagSize = 12.5f;
        float tagW = measureText(tag, tagSize, tfMonoBold);
        if (tagW > 250f) {
            tagSize = Math.max(8.5f, tagSize * 250f / tagW * 0.985f);
            tagW = measureText(tag, tagSize, tfMonoBold);
        }
        float titleMaxW = Math.max(120f, 1080f - 114f - tagW - 18f);
        float titleSize = fitSize(tt, 34f, 17f, tfBold, titleMaxW);
        float tw = measureText(tt, titleSize, tfBold);
        text(c, tt, 114f, 68f, titleSize, CREAM, Paint.Align.LEFT, tfBold);
        text(c, tag, 114f + tw + 16f, 66f, tagSize, withAlpha(MINT, 232), Paint.Align.LEFT, tfMonoBold);

        // 副标题提示
        text(c, "拖动选色实时预览 · 右侧查看界面效果 · 确定保存 · 取消或 Esc 恢复原色", 114f, 99f, 13f,
                withAlpha(DIM, 230), Paint.Align.LEFT, tfMono);

        // 右侧 HEX 读数（当前色块 → 颜色值随拖动/预设/恢复默认即时更新）
        text(c, "当前颜色 · CURRENT", 1340f, 46f, 11f, withAlpha(MINT, 238), Paint.Align.RIGHT, tfMonoBold);
        text(c, hex(current), 1340f, 92f, 36f, CREAM, Paint.Align.RIGHT, tfMonoBold);

        // 标题分隔线 + 左端发光线段
        line(c, 40f, 112f, 1460f, 112f, withAlpha(LINE2, 115), 1.2f);
        line(c, 56f, 112f, 128f, 112f, withAlpha(MINT, 238), 2.6f);

        // 关闭按钮（X）
        float[] cr = CLOSE_VISUAL;
        boolean press = pressedHit == HIT_CLOSE;
        float cx = (cr[0] + cr[2]) * 0.5f, cy = (cr[1] + cr[3]) * 0.5f;
        if (press) {
            bevelPath(cr[0] - 3f, cr[1] - 3f, cr[2] + 3f, cr[3] + 3f, 19f);
            strokeP.setStyle(Paint.Style.STROKE);
            strokeP.setStrokeWidth(6f);
            strokeP.setColor(withAlpha(RED, 80));
            c.drawPath(path, strokeP);
        }
        bevelPath(cr[0], cr[1], cr[2], cr[3], 17f);
        fillP.setShader(null);
        fillP.setColor(press ? PANEL2 : withAlpha(mix(PANEL2, BG, 0.28f), 240));
        c.drawPath(path, fillP);
        strokeP.setStrokeWidth(press ? 2.2f : 1.5f);
        strokeP.setColor(press ? withAlpha(CREAM, 248) : withAlpha(LINE2, 220));
        c.drawPath(path, strokeP);
        float xr = 11f;
        strokeP.setStyle(Paint.Style.STROKE);
        strokeP.setStrokeWidth(3f);
        strokeP.setColor(press ? CREAM : withAlpha(CREAM, 238));
        strokeP.setStrokeCap(Paint.Cap.ROUND);
        c.drawLine(cx - xr, cy - xr, cx + xr, cy + xr, strokeP);
        c.drawLine(cx + xr, cy - xr, cx - xr, cy + xr, strokeP);
        strokeP.setStrokeCap(Paint.Cap.BUTT);
    }

    private void drawColorArea(Canvas c, long t) {
        // ---- SV 方块 ----
        float sl = SV_RECT[0], st = SV_RECT[1], sr = SV_RECT[2], sb = SV_RECT[3];
        bevelPath(sl, st, sr, sb, 20f);
        strokeP.setStyle(Paint.Style.STROKE);
        strokeP.setStrokeWidth(9f);
        strokeP.setColor(withAlpha(MINT, 24));
        c.drawPath(path, strokeP);
        int save = c.save();
        c.clipPath(path);
        fillP.setShader(null);
        fillP.setColor(hsvToArgb(h, 1f, 1f));
        c.drawRect(sl, st, sr, sb, fillP);
        c.drawRect(sl, st, sr, sb, satP);
        c.drawRect(sl, st, sr, sb, valP);
        c.restoreToCount(save);
        bevelPath(sl, st, sr, sb, 20f);
        strokeP.setStrokeWidth(1.8f);
        strokeP.setColor(withAlpha(LINE2, 238));
        c.drawPath(path, strokeP);
        bevelPath(sl + 4f, st + 4f, sr - 4f, sb - 4f, 17f);
        strokeP.setStrokeWidth(1f);
        strokeP.setColor(withAlpha(0xFFFFFFFF, 28));
        c.drawPath(path, strokeP);

        // ---- 色相条 ----
        float hl = HUE_RECT[0], ht = HUE_RECT[1], hr = HUE_RECT[2], hb = HUE_RECT[3];
        bevelPath(hl, ht, hr, hb, 14f);
        save = c.save();
        c.clipPath(path);
        c.drawRect(hl, ht, hr, hb, hueP);
        c.restoreToCount(save);
        bevelPath(hl, ht, hr, hb, 14f);
        strokeP.setStrokeWidth(1.8f);
        strokeP.setColor(withAlpha(LINE2, 238));
        c.drawPath(path, strokeP);

        // 色相滑块（横跨色相条的胶囊）
        float hy = huePosY(HUE_RECT, h);
        float kx0 = hl - 10f, kx1 = hr + 10f;
        rect.set(kx0, hy - 9f, kx1, hy + 9f);
        fillP.setShader(null);
        fillP.setColor(withAlpha(INK, 185));
        c.drawRoundRect(rect, 12f, 12f, fillP);
        rect.set(kx0, hy - 7f, kx1, hy + 7f);
        fillP.setColor(hsvToArgb(h, 1f, 1f));
        c.drawRoundRect(rect, 10f, 10f, fillP);
        strokeP.setStyle(Paint.Style.STROKE);
        strokeP.setStrokeWidth(2.4f);
        strokeP.setColor(0xFFFFFFFF);
        c.drawRoundRect(rect, 10f, 10f, strokeP);

        // SV 取色圆点
        float mx = sl + s * (sr - sl);
        float my = st + (1f - v) * (sb - st);
        fillP.setColor(withAlpha(INK, 105));
        c.drawCircle(mx, my, 16f, fillP);
        strokeP.setStyle(Paint.Style.STROKE);
        strokeP.setStrokeWidth(3.2f);
        strokeP.setColor(0xFFFFFFFF);
        c.drawCircle(mx, my, 12.5f, strokeP);
        strokeP.setStrokeWidth(2f);
        strokeP.setColor(withAlpha(INK, 195));
        c.drawCircle(mx, my, 9.6f, strokeP);

        // 数值行：HSV + RGB（在 SV 方块下方）
        String hsv = "H " + (Math.round(h) % 360) + "°   S " + Math.round(s * 100f) + "%   V "
                + Math.round(v * 100f) + "%";
        String rgb = "R " + ((current >> 16) & 0xFF) + "   G " + ((current >> 8) & 0xFF) + "   B " + (current & 0xFF);
        text(c, hsv, 58f, 520f, 13.5f, withAlpha(CREAM, 222), Paint.Align.LEFT, tfMono);
        text(c, rgb, 58f, 542f, 13.5f, withAlpha(DIM, 238), Paint.Align.LEFT, tfMono);
    }

    /**
     * 实时界面预览：面板右侧 938×396 的大区域，用当前主色/辅色重绘迷你星盒座舱。
     * 上方有标题「界面预览 · LIVE PREVIEW」与「正在调整 第一/第二主题色」。
     */
    private void drawPreview(Canvas c, long t) {
        float pl = PREVIEW_RECT[0], pt = PREVIEW_RECT[1], pr = PREVIEW_RECT[2], pb = PREVIEW_RECT[3];
        int active = current;   // 17.0.6-Alpha1261231_3：标题圆点 = 正在调的颜色（背景色 / 强调色 / 点缀色任一）

        // 标题行
        fillP.setShader(null);
        fillP.setColor(active);
        c.drawCircle(pl + 8f, pt - 13f, 4.2f, fillP);
        strokeP.setStyle(Paint.Style.STROKE);
        strokeP.setStrokeWidth(1.4f);
        strokeP.setColor(withAlpha(mix(active, 0xFFFFFFFF, 0.35f), 235));
        c.drawCircle(pl + 8f, pt - 13f, 6.8f, strokeP);
        text(c, "界面预览", pl + 21f, pt - 8f, 13.5f, withAlpha(CREAM, 244), Paint.Align.LEFT, tfBold);
        float bw = measureText("界面预览", 13.5f, tfBold);
        text(c, "LIVE PREVIEW", pl + 21f + bw + 9f, pt - 8.5f, 10.5f, withAlpha(DIM, 230), Paint.Align.LEFT, tfMonoBold);
        // 17.0.6-Alpha1261231_3：自定义主题三色按 17.0.5 老配色方案分工 —— 背景色 / 强调色 / 点缀色
        String slotLabel = slotIsTertiary(slot) ? "正在调整 · 点缀色（特殊按键）"
                : (editingSecondary ? "正在调整 · 强调色（中心圈与主要 UI）" : "正在调整 · 背景色（底色 / 面板 / 线条）");
        text(c, slotLabel, pr, pt - 8f, 12f, withAlpha(MINT, 240), Paint.Align.RIGHT, tfMono);

        // 预览外框：当前色外发光 + 深蓝底 + 细描边
        bevelPath(pl, pt, pr, pb, 18f);
        strokeP.setStyle(Paint.Style.STROKE);
        strokeP.setStrokeWidth(9f);
        strokeP.setColor(withAlpha(active, 58));
        c.drawPath(path, strokeP);
        int save = c.save();
        c.clipPath(path);
        c.translate(pl, pt);
        c.drawRect(0f, 0f, PREVIEW_W, PREVIEW_H, previewBgP);
        Bitmap pb2 = previewBitmap;
        if (pb2 != null && !pb2.isRecycled()) {
            // 真实界面预览（宿主渲染的载具 HUD）：等比 cover 铺满预览区，超出部分被圆角裁剪掉
            float bs = Math.max(PREVIEW_W / pb2.getWidth(), PREVIEW_H / pb2.getHeight());
            float dw = pb2.getWidth() * bs, dh = pb2.getHeight() * bs;
            rect.set((PREVIEW_W - dw) * 0.5f, (PREVIEW_H - dh) * 0.5f,
                     (PREVIEW_W + dw) * 0.5f, (PREVIEW_H + dh) * 0.5f);
            c.drawBitmap(pb2, null, rect, previewBmpP);
        } else {
            drawMiniCockpit(c);   // 未提供外部位图时回退内置迷你座舱示意（兼容旧集成）
        }
        c.restoreToCount(save);
        bevelPath(pl, pt, pr, pb, 18f);
        strokeP.setStrokeWidth(1.8f);
        strokeP.setColor(withAlpha(LINE2, 242));
        c.drawPath(path, strokeP);
        bevelPath(pl + 4f, pt + 4f, pr - 4f, pb - 4f, 15f);
        strokeP.setStrokeWidth(1f);
        strokeP.setColor(withAlpha(0xFFFFFFFF, 26));
        c.drawPath(path, strokeP);
    }

    /**
     * 迷你星盒座舱（预览坐标 938×396，已 translate 到预览左上角）。所有强调色来自
     * primaryColor / secondaryColor，因此选色时会实时重绘：顶栏、星动栏、左右按键、中心雷达、
     * 速度条、告警高亮、琥珀色按钮等一起变化。
     */
    private void drawMiniCockpit(Canvas c) {
        final int P = primaryColor;
        final int S = secondaryColor;
        final int accentSoft = mix(P, 0xFFFFFFFF, 0.55f);
        final int accentLine = mix(P, 0xFFFFFFFF, 0.30f);
        final int inkOnAccent = contrastInk(accentSoft);
        final int inkOnSecondary = contrastInk(S);
        final int cream = CREAM;
        final int dim = 0xFF8AA6C8;
        final int lineBase = LINE2;

        // 背景网格 + 中心主色光晕
        for (float gx = 47f; gx < PREVIEW_W; gx += 47f) line(c, gx, 0f, gx, PREVIEW_H, withAlpha(P, 13), 1f);
        for (float gy = 47f; gy < PREVIEW_H; gy += 47f) line(c, 0f, gy, PREVIEW_W, gy, withAlpha(P, 12), 1f);
        if (previewGlow == null || previewGlowColor != P) {
            previewGlow = new RadialGradient(469f, 205f, 240f,
                    new int[]{withAlpha(P, 46), withAlpha(P, 14), 0x00000000},
                    new float[]{0f, 0.55f, 1f}, Shader.TileMode.CLAMP);
            previewGlowColor = P;
            previewGlowP.setShader(previewGlow);
        }
        c.drawRect(180f, 62f, 758f, 336f, previewGlowP);

        // ---------------- 顶栏 ----------------
        fillP.setShader(null);
        fillP.setColor(withAlpha(mix(0xFF0B1D38, P, 0.08f), 246));
        c.drawRect(0f, 0f, PREVIEW_W, 62f, fillP);
        line(c, 0f, 0f, PREVIEW_W, 0f, withAlpha(P, 225), 2.4f);
        line(c, 0f, 62f, PREVIEW_W, 62f, withAlpha(mix(lineBase, P, 0.5f), 185), 1.2f);

        // 左：菜单斜杠 + 舰载模式
        for (int i = 0; i < 3; i++) {
            line(c, 10f + i * 5f, 30f, 16f + i * 5f, 16f, withAlpha(P, 235 - i * 28), 2.4f);
        }
        text(c, "舰载模式", 34f, 27f, 13f, cream, Paint.Align.LEFT, tfBold);
        text(c, "延迟 -- ms", 34f, 45f, 8.5f, withAlpha(dim, 235), Paint.Align.LEFT, tfMono);

        // 设置小图标
        for (int i = 0; i < 3; i++) {
            line(c, 96f, 21f + i * 5f, 112f, 21f + i * 5f, withAlpha(cream, 150), 1.5f);
            circleFill(c, 101f + (i == 1 ? 5f : 0f), 21f + i * 5f, 1.7f, withAlpha(P, 235));
        }
        text(c, "设置", 118f, 32f, 9f, withAlpha(dim, 235), Paint.Align.LEFT, tfMono);

        // 空间站信息
        text(c, "当前位置 · CURRENT LOCATION", 158f, 20f, 7.8f, withAlpha(P, 240), Paint.Align.LEFT, tfMonoBold);
        String station = "加利亚安保空间站";
        text(c, station, 158f, 45f, 19f, cream, Paint.Align.LEFT, tfBold);
        text(c, "Cellin", 158f + measureText(station, 19f, tfBold) + 7f, 44f, 10f, withAlpha(P, 240),
                Paint.Align.LEFT, tfMono);
        line(c, 158f, 53f, 420f, 53f, withAlpha(mix(lineBase, P, 0.55f), 170), 1f);
        line(c, 158f, 53f, 205f, 53f, withAlpha(P, 240), 2.2f);

        // 中央 STARBOX + 星动栏
        text(c, "STARBOX", 562f, 17f, 9.5f, withAlpha(dim, 235), Paint.Align.CENTER, tfMonoBold);
        line(c, 488f, 31f, 636f, 31f, withAlpha(mix(lineBase, P, 0.4f), 155), 1f);
        line(c, 470f, 31f, 478f, 31f, withAlpha(P, 220), 1.8f);
        line(c, 646f, 31f, 654f, 31f, withAlpha(P, 220), 1.8f);
        for (int i = 0; i < 7; i++) {
            float dx = 500f + i * 20.6f;
            boolean on = i == 3;
            circleFill(c, dx, 31f, on ? 3.2f : 1.6f, on ? withAlpha(P, 250) : withAlpha(dim, 170));
        }

        // 右侧：载具 + 游戏连接
        line(c, 676f, 12f, 676f, 52f, withAlpha(lineBase, 110), 1f);
        text(c, "载具 · VEHICLE", 688f, 20f, 7.8f, withAlpha(dim, 235), Paint.Align.LEFT, tfMono);
        text(c, "001", 688f, 46f, 24f, withAlpha(P, 250), Paint.Align.LEFT, tfBold);
        line(c, 762f, 12f, 762f, 52f, withAlpha(lineBase, 110), 1f);
        text(c, "游戏连接", 774f, 25f, 12.5f, cream, Paint.Align.LEFT, tfBold);
        mkBevel(c, 882f, 12f, 929f, 30f, 6f, withAlpha(P, 242), 0, 0f);
        text(c, "58", 905.5f, 25f, 9.5f, inkOnAccent, Paint.Align.CENTER, tfMonoBold);
        text(c, "原生 58 FPS · 服务器 -- FPS", 774f, 45f, 7.6f, withAlpha(dim, 230), Paint.Align.LEFT, tfMono);

        // ---------------- 左侧 4 个主色按键（类似主电源/武器/推进/护盾） ----------------
        for (int i = 0; i < 4; i++) {
            float y0 = 68f + i * 62f;
            mkBevel(c, 12f, y0, 170f, y0 + 58f, 10f, accentSoft, accentLine, 1.4f);
            text(c, MK_POWER_KEYS[i], 91f, y0 + 27f, 17.5f, inkOnAccent, Paint.Align.CENTER, tfBold);
            text(c, MK_POWER_EN[i], 91f, y0 + 45f, 7.6f, withAlpha(inkOnAccent, 175), Paint.Align.CENTER, tfMonoBold);
            line(c, 20f, y0 + 8f, 32f, y0 + 8f, withAlpha(inkOnAccent, 110), 1.6f);
            circleFill(c, 158f, y0 + 29f, 3f, withAlpha(inkOnAccent, 190));
        }

        // ---------------- 右侧按键：全部开启（主色）+ 三枚辅色小色块 + 深色按键 ----------------
        mkBevel(c, 768f, 68f, 926f, 126f, 10f, accentSoft, accentLine, 1.4f);
        text(c, "全部开启", 847f, 96f, 17f, inkOnAccent, Paint.Align.CENTER, tfBold);
        text(c, "ALL ON", 847f, 113f, 7.6f, withAlpha(inkOnAccent, 175), Paint.Align.CENTER, tfMonoBold);

        for (int i = 0; i < 3; i++) {
            float x0 = 768f + i * 54f;
            mkBevel(c, x0, 130f, x0 + 49f, 164f, 7f, S, withAlpha(lighten(S, 0.28f), 235), 1.2f);
            text(c, MK_CHIPS[i], x0 + 24.5f, 151f, 8.8f, withAlpha(inkOnSecondary, 230), Paint.Align.CENTER, tfBold);
        }

        mkBevel(c, 768f, 168f, 926f, 236f, 10f, withAlpha(0xFF102A4C, 250), withAlpha(lineBase, 235), 1.4f);
        text(c, "紧急离机", 847f, 200f, 18f, cream, Paint.Align.CENTER, tfBold);
        text(c, "EMERGENCY EXIT", 847f, 220f, 7.6f, withAlpha(dim, 235), Paint.Align.CENTER, tfMonoBold);
        line(c, 884f, 205f, 902f, 205f, withAlpha(S, 225), 1.8f);
        line(c, 902f, 205f, 894f, 199f, withAlpha(S, 225), 1.8f);
        line(c, 902f, 205f, 894f, 211f, withAlpha(S, 225), 1.8f);

        mkBevel(c, 768f, 240f, 926f, 308f, 10f, withAlpha(mix(0xFF102A4C, S, 0.16f), 250), withAlpha(S, 205), 1.6f);
        text(c, "自毁 · 长按", 847f, 272f, 18f, cream, Paint.Align.CENTER, tfBold);
        text(c, "SELF DESTRUCT · HOLD", 847f, 292f, 7.6f, withAlpha(S, 235), Paint.Align.CENTER, tfMonoBold);

        // ---------------- 中央区域：舰名、电源列表、雷达+大数字、告警列表 ----------------
        text(c, "001 · RSI 极光 Mk II", 469f, 88f, 17.5f, cream, Paint.Align.CENTER, tfBold);
        text(c, "罗伯茨太空工业 · RSI_Aurora_MkII", 469f, 104f, 7.8f, withAlpha(dim, 230), Paint.Align.CENTER, tfMono);

        line(c, 362f, 84f, 362f, 310f, withAlpha(lineBase, 46), 1f);
        line(c, 574f, 84f, 574f, 310f, withAlpha(lineBase, 46), 1f);

        // 左列：电源组件
        float lx = 184f, lr = 350f;
        text(c, "电源组件", lx, 100f, 10.5f, withAlpha(P, 245), Paint.Align.LEFT, tfBold);
        text(c, "POWER", lx + measureText("电源组件", 10.5f, tfBold) + 5f, 99.5f, 7.2f, withAlpha(dim, 230),
                Paint.Align.LEFT, tfMonoBold);
        for (int i = 0; i < MK_SYSTEMS.length; i++) {
            float yy = 120f + i * 19.6f;
            text(c, MK_SYSTEMS[i][0], lx + 2f, yy, 10f, withAlpha(cream, 215), Paint.Align.LEFT, tfMono);
            boolean on = "在线".equals(MK_SYSTEMS[i][1]);
            text(c, MK_SYSTEMS[i][1], lr, yy, 10f, on ? withAlpha(P, 245) : withAlpha(dim, 200), Paint.Align.RIGHT,
                    on ? tfMonoBold : tfMono);
            line(c, lx, yy + 5f, lr, yy + 5f, withAlpha(lineBase, 26), 1f);
        }

        // 右列：系统告警（轻微 = 辅色高亮）
        float rx = 584f, rr = 752f;
        text(c, "系统告警", rx, 100f, 10.5f, withAlpha(P, 245), Paint.Align.LEFT, tfBold);
        text(c, "WARNINGS", rx + measureText("系统告警", 10.5f, tfBold) + 5f, 99.5f, 7.2f, withAlpha(dim, 230),
                Paint.Align.LEFT, tfMonoBold);
        for (int i = 0; i < MK_WARNINGS.length; i++) {
            float yy = 120f + i * 18.2f;
            boolean warn = "轻微".equals(MK_WARNINGS[i][1]);
            text(c, MK_WARNINGS[i][0], rx + 2f, yy, 10f, withAlpha(cream, 215), Paint.Align.LEFT, tfMono);
            text(c, MK_WARNINGS[i][1], rr, yy, 10f, warn ? withAlpha(S, 250) : withAlpha(P, 225), Paint.Align.RIGHT,
                    warn ? tfMonoBold : tfMono);
            line(c, rx, yy + 5f, rr, yy + 5f, withAlpha(lineBase, 26), 1f);
        }

        // 中心雷达
        float cxr = 469f, cyr = 200f;
        circleFill(c, cxr, cyr, 88f, withAlpha(P, 14));
        circleFill(c, cxr, cyr, 72f, withAlpha(P, 14));
        circleStroke(c, cxr, cyr, 74f, withAlpha(P, 190), 1.6f);
        circleStroke(c, cxr, cyr, 60f, withAlpha(mix(P, lineBase, 0.45f), 125), 1.2f);
        circleStroke(c, cxr, cyr, 44f, withAlpha(P, 95), 1.1f);
        for (int i = 0; i < 24; i++) {
            double a = Math.toRadians(i * 15 - 90);
            boolean major = i % 3 == 0;
            float r1 = 74f, r2 = major ? 66f : 70f;
            line(c, cxr + (float) Math.cos(a) * r1, cyr + (float) Math.sin(a) * r1,
                    cxr + (float) Math.cos(a) * r2, cyr + (float) Math.sin(a) * r2,
                    withAlpha(P, major ? 205 : 120), major ? 1.8f : 1.2f);
        }
        arcStroke(c, cxr, cyr, 74f, -140f, 84f, withAlpha(P, 45), 7f);
        arcStroke(c, cxr, cyr, 74f, -140f, 84f, withAlpha(P, 245), 3f);
        arcStroke(c, cxr, cyr, 74f, 28f, 38f, withAlpha(S, 235), 3f);
        arcStroke(c, cxr, cyr, 60f, 10f, 70f, withAlpha(P, 150), 1.6f);
        circleFill(c, cxr, cyr, 37f, withAlpha(mix(0xFF0A1A33, P, 0.12f), 244));
        circleStroke(c, cxr, cyr, 37f, withAlpha(P, 175), 1.3f);
        text(c, "HULL · 装甲", cxr, 178f, 7.6f, withAlpha(dim, 240), Paint.Align.CENTER, tfMono);
        text(c, "100", cxr, 219f, 45f, cream, Paint.Align.CENTER, tfBold);
        text(c, "护盾 100%", cxr, 234f, 8.2f, withAlpha(P, 245), Paint.Align.CENTER, tfMonoBold);
        circleFill(c, cxr - 74f, cyr, 2.6f, withAlpha(P, 240));
        circleFill(c, cxr + 74f, cyr, 2.6f, withAlpha(S, 240));

        // 能量指示
        text(c, "能量", cxr - 14f, 302f, 9f, withAlpha(cream, 220), Paint.Align.RIGHT, tfBold);
        text(c, "POWER", cxr - 6f, 301.5f, 7f, withAlpha(dim, 230), Paint.Align.LEFT, tfMonoBold);
        for (int i = 0; i < 5; i++) {
            float dx = cxr - 24f + i * 12f;
            circleFill(c, dx, 315f, i == 3 ? 3.2f : 2.2f,
                    i == 3 ? withAlpha(S, 245) : (i < 3 ? withAlpha(P, 230) : withAlpha(lineBase, 180)));
        }

        // ---------------- 底部：左右箭头、辅色 ATC / 模式按钮、速度条（主色） ----------------
        mkBevel(c, 12f, 338f, 170f, 390f, 10f, withAlpha(0xFF0E2342, 248), withAlpha(lineBase, 220), 1.3f);
        chevrons(c, 91f, 364f, -1, 3, 7f, withAlpha(P, 235), 2.4f);

        mkBevel(c, 176f, 338f, 300f, 390f, 10f, S, withAlpha(lighten(S, 0.28f), 235), 1.4f);
        text(c, "申请降落/起飞", 238f, 360f, 12.5f, inkOnSecondary, Paint.Align.CENTER, tfBold);
        text(c, "ATC REQUEST", 238f, 377f, 7.2f, withAlpha(inkOnSecondary, 185), Paint.Align.CENTER, tfMonoBold);

        mkBevel(c, 306f, 338f, 650f, 390f, 10f, withAlpha(0xFF0C2140, 248), withAlpha(lineBase, 210), 1.3f);
        text(c, "速度 SPEED", 318f, 352f, 7.6f, withAlpha(dim, 235), Paint.Align.LEFT, tfMono);
        text(c, "0", 318f, 381f, 22f, cream, Paint.Align.LEFT, tfBold);
        text(c, "m/s", 336f, 381f, 8f, withAlpha(dim, 235), Paint.Align.LEFT, tfMono);
        float bx0 = 372f, bx1 = 636f;
        int segs = 20;
        float gap = 2.4f;
        float cw = (bx1 - bx0 - (segs - 1) * gap) / segs;
        fillP.setShader(null);
        for (int i = 0; i < segs; i++) {
            float x0 = bx0 + i * (cw + gap);
            rect.set(x0, 360f, x0 + cw, 369f);
            fillP.setColor(withAlpha(P, 225));
            c.drawRoundRect(rect, 1.5f, 1.5f, fillP);
        }
        text(c, "推力 0%", bx0, 383f, 7.2f, withAlpha(dim, 235), Paint.Align.LEFT, tfMono);
        text(c, "加力储备 100%", bx1, 383f, 7.2f, withAlpha(dim, 235), Paint.Align.RIGHT, tfMono);

        mkBevel(c, 656f, 338f, 760f, 390f, 10f, S, withAlpha(lighten(S, 0.28f), 235), 1.4f);
        text(c, "模式切换", 708f, 359f, 12.5f, inkOnSecondary, Paint.Align.CENTER, tfBold);
        text(c, "战斗 · MASTER", 708f, 377f, 7.2f, withAlpha(inkOnSecondary, 185), Paint.Align.CENTER, tfMonoBold);

        mkBevel(c, 768f, 338f, 926f, 390f, 10f, withAlpha(0xFF0E2342, 248), withAlpha(lineBase, 220), 1.3f);
        chevrons(c, 847f, 364f, 1, 3, 7f, withAlpha(P, 235), 2.4f);
    }

    private void drawPresets(Canvas c, long t) {
        float[] sr = new float[4];
        for (int i = 0; i < PRESET_COUNT; i++) {
            swatchRect(i, sr);
            int col = PRESETS[i];
            boolean sel = (col & 0xFFFFFF) == (current & 0xFFFFFF);
            boolean press = pressedHit == HIT_SWATCH + i;
            float l = sr[0], tp = sr[1], r = sr[2], b = sr[3];
            if (sel) {
                bevelPath(l - 4f, tp - 4f, r + 4f, b + 4f, 17f);
                strokeP.setStyle(Paint.Style.STROKE);
                strokeP.setStrokeWidth(7f);
                strokeP.setColor(withAlpha(MINT, 130));
                c.drawPath(path, strokeP);
            }
            bevelPath(l, tp, r, b, 12f);
            fillP.setShader(null);
            fillP.setColor(press ? lighten(col, 0.2f) : col);
            c.drawPath(path, fillP);
            strokeP.setStyle(Paint.Style.STROKE);
            strokeP.setStrokeWidth(sel ? 2.8f : 1.4f);
            strokeP.setColor(sel ? 0xFFFFFFFF : withAlpha(LINE2, 200));
            c.drawPath(path, strokeP);
            if (sel) {
                bevelPath(l - 1.2f, tp - 1.2f, r + 1.2f, b + 1.2f, 13f);
                strokeP.setStrokeWidth(1.2f);
                strokeP.setColor(withAlpha(INK, 140));
                c.drawPath(path, strokeP);
            }
            int ink = contrastInk(col);
            text(c, PRESET_NAMES[i], l + 11f, b - 12f, 11.5f, withAlpha(ink, 208), Paint.Align.LEFT, tfBold);
            if (sel) {
                float bx = r - 17f, by = tp + 17f;
                fillP.setShader(null);
                fillP.setColor(withAlpha(INK, 228));
                c.drawCircle(bx, by, 10f, fillP);
                strokeP.setStyle(Paint.Style.STROKE);
                strokeP.setStrokeWidth(1.5f);
                strokeP.setColor(withAlpha(CREAM, 205));
                c.drawCircle(bx, by, 10f, strokeP);
                strokeP.setStrokeWidth(2.4f);
                strokeP.setStrokeCap(Paint.Cap.ROUND);
                strokeP.setColor(CREAM);
                c.drawLine(bx - 4.8f, by + 0.5f, bx - 1.4f, by + 3.8f, strokeP);
                c.drawLine(bx - 1.4f, by + 3.8f, bx + 5.2f, by - 3.8f, strokeP);
                strokeP.setStrokeCap(Paint.Cap.BUTT);
            }
        }
    }

    private void drawButtons(Canvas c, long t) {
        // 恢复默认（次按钮）
        drawButton(c, RESET_RECT, HIT_RESET, "恢复默认", "DEFAULT " + hex(defaultArgb), 0);
        // 中缝提示
        text(c, "拖动实时预览 · 确定保存 · 取消还原",
                (RESET_RECT[2] + CANCEL_RECT[0]) * 0.5f, 732f, 13f, withAlpha(DIM, 232),
                Paint.Align.CENTER, tfMono);
        // 取消
        drawButton(c, CANCEL_RECT, HIT_CANCEL, "取消", "CANCEL", 1);
        // 确定（主按钮，mint 实心 + 对勾）
        drawButton(c, CONFIRM_RECT, HIT_CONFIRM, "确定", "APPLY", 2);
    }

    /**
     * kind: 0 次按钮（恢复默认），1 取消，2 主按钮（确定，mint 实心）。
     */
    private void drawButton(Canvas c, float[] r, int hit, String label, String sub, int kind) {
        boolean press = pressedHit == hit;
        float l = r[0], tp = r[1], rr = r[2], b = r[3];
        float cut = 16f;
        float cx = (l + rr) * 0.5f, cy = (tp + b) * 0.5f;
        int fill, stroke, ink, subInk;

        if (kind == 2) {
            fill = press ? lighten(MINT, 0.22f) : MINT;
            stroke = lighten(MINT, 0.45f);
            ink = INK;
            subInk = withAlpha(INK, 175);
            bevelPath(l - 3f, tp - 3f, rr + 3f, b + 3f, cut + 2f);
            strokeP.setStyle(Paint.Style.STROKE);
            strokeP.setStrokeWidth(7f);
            strokeP.setColor(withAlpha(MINT, press ? 95 : 58));
            c.drawPath(path, strokeP);
        } else if (kind == 1) {
            fill = press ? PANEL2 : withAlpha(mix(PANEL, PANEL2, 0.55f), 246);
            stroke = press ? lighten(MINT, 0.2f) : withAlpha(LINE2, 232);
            ink = press ? CREAM : withAlpha(CREAM, 240);
            subInk = withAlpha(DIM, 232);
        } else {
            fill = press ? PANEL2 : withAlpha(mix(PANEL, BG, 0.28f), 228);
            stroke = press ? withAlpha(MINT, 228) : withAlpha(LINE2, 212);
            ink = press ? CREAM : withAlpha(CREAM, 230);
            subInk = withAlpha(DIM, 225);
        }

        bevelPath(l, tp, rr, b, cut);
        fillP.setShader(null);
        fillP.setColor(fill);
        c.drawPath(path, fillP);
        strokeP.setStyle(Paint.Style.STROKE);
        strokeP.setStrokeWidth((kind == 2 || press) ? 2.2f : 1.6f);
        strokeP.setColor(stroke);
        c.drawPath(path, strokeP);

        if (kind == 2) {
            // 对勾 + 「确定」作为一组水平居中
            float lw = measureText(label, 26f, tfBold);
            float groupW = 26f + 9f + lw;
            float gx = cx - groupW * 0.5f;
            float gy = cy - 12f;
            strokeP.setStyle(Paint.Style.STROKE);
            strokeP.setStrokeWidth(3.6f);
            strokeP.setStrokeCap(Paint.Cap.ROUND);
            strokeP.setStrokeJoin(Paint.Join.ROUND);
            strokeP.setColor(ink);
            c.drawLine(gx + 1f, gy + 1f, gx + 9f, gy + 9f, strokeP);
            c.drawLine(gx + 9f, gy + 9f, gx + 25f, gy - 9f, strokeP);
            strokeP.setStrokeCap(Paint.Cap.BUTT);
            text(c, label, gx + 35f, cy - 3f, 26f, ink, Paint.Align.LEFT, tfBold);
        } else {
            textCentered(c, label, cx, cy - 14f, 26f, ink, tfBold);
        }
        textCentered(c, sub, cx, cy + 20f, 10.5f, subInk, tfMonoBold);
    }

    // ---- 绘制小工具 -----------------------------------------------------------------------

    /** 新星盒切角：左上/右下切得大，右上/左下切得小（与 CockpitView 的 bevel 一致）。 */
    private void bevelPath(float l, float t, float r, float b, float cut) {
        Path p = path;
        p.reset();
        p.moveTo(l + cut, t);
        p.lineTo(r - cut * 0.45f, t);
        p.lineTo(r, t + cut * 0.45f);
        p.lineTo(r, b - cut);
        p.lineTo(r - cut, b);
        p.lineTo(l + cut * 0.45f, b);
        p.lineTo(l, b - cut * 0.45f);
        p.lineTo(l, t + cut);
        p.close();
    }

    private void line(Canvas c, float x1, float y1, float x2, float y2, int color, float sw) {
        strokeP.setStyle(Paint.Style.STROKE);
        strokeP.setStrokeCap(Paint.Cap.BUTT);
        strokeP.setColor(color);
        strokeP.setStrokeWidth(sw);
        c.drawLine(x1, y1, x2, y2, strokeP);
    }

    private void circleFill(Canvas c, float cx, float cy, float r, int color) {
        fillP.setShader(null);
        fillP.setColor(color);
        c.drawCircle(cx, cy, r, fillP);
    }

    private void circleStroke(Canvas c, float cx, float cy, float r, int color, float sw) {
        strokeP.setStyle(Paint.Style.STROKE);
        strokeP.setStrokeCap(Paint.Cap.BUTT);
        strokeP.setStrokeJoin(Paint.Join.ROUND);
        strokeP.setColor(color);
        strokeP.setStrokeWidth(sw);
        c.drawCircle(cx, cy, r, strokeP);
    }

    private void arcStroke(Canvas c, float cx, float cy, float r, float startDeg, float sweepDeg, int color, float sw) {
        strokeP.setStyle(Paint.Style.STROKE);
        strokeP.setStrokeCap(Paint.Cap.ROUND);
        strokeP.setColor(color);
        strokeP.setStrokeWidth(sw);
        rect.set(cx - r, cy - r, cx + r, cy + r);
        c.drawArc(rect, startDeg, sweepDeg, false, strokeP);
        strokeP.setStrokeCap(Paint.Cap.BUTT);
    }

    private void chevrons(Canvas c, float cx, float cy, int dir, int count, float size, int color, float sw) {
        strokeP.setStyle(Paint.Style.STROKE);
        strokeP.setStrokeCap(Paint.Cap.ROUND);
        strokeP.setStrokeJoin(Paint.Join.ROUND);
        strokeP.setColor(color);
        strokeP.setStrokeWidth(sw);
        float gap = size * 1.45f;
        for (int i = 0; i < count; i++) {
            float x = cx + (i - (count - 1) * 0.5f) * gap;
            if (dir < 0) {
                c.drawLine(x + size, cy - size, x, cy, strokeP);
                c.drawLine(x, cy, x + size, cy + size, strokeP);
            } else {
                c.drawLine(x - size, cy - size, x, cy, strokeP);
                c.drawLine(x, cy, x - size, cy + size, strokeP);
            }
        }
        strokeP.setStrokeCap(Paint.Cap.BUTT);
    }

    /** 迷你座舱内的小切角按钮：填充 + 可选描边。 */
    private void mkBevel(Canvas c, float l, float t, float r, float b, float cut, int fill, int stroke, float sw) {
        bevelPath(l, t, r, b, cut);
        fillP.setShader(null);
        fillP.setColor(fill);
        c.drawPath(path, fillP);
        if (sw > 0f) {
            strokeP.setStyle(Paint.Style.STROKE);
            strokeP.setStrokeCap(Paint.Cap.BUTT);
            strokeP.setStrokeJoin(Paint.Join.ROUND);
            strokeP.setStrokeWidth(sw);
            strokeP.setColor(stroke);
            c.drawPath(path, strokeP);
        }
    }

    private void brackets(Canvas c, float l, float t, float r, float b, float len, int color, float sw) {
        line(c, l, t, l + len, t, color, sw);
        line(c, l, t, l, t + len, color, sw);
        line(c, r, t, r - len, t, color, sw);
        line(c, r, t, r, t + len, color, sw);
        line(c, l, b, l + len, b, color, sw);
        line(c, l, b, l, b - len, color, sw);
        line(c, r, b, r - len, b, color, sw);
        line(c, r, b, r, b - len, color, sw);
    }

    private void text(Canvas c, String s, float x, float y, float size, int color, Paint.Align align, Typeface tf) {
        if (s == null) return;
        textP.setColor(color);
        textP.setTextSize(size);
        textP.setTypeface(tf);
        textP.setTextAlign(align);
        c.drawText(s, x, y, textP);
    }

    /** 以 (cx, cy) 为视觉中心绘制单行文字。 */
    private void textCentered(Canvas c, String s, float cx, float cy, float size, int color, Typeface tf) {
        if (s == null) return;
        textP.setColor(color);
        textP.setTextSize(size);
        textP.setTypeface(tf);
        textP.setTextAlign(Paint.Align.LEFT);
        Paint.FontMetrics fm = textP.getFontMetrics();
        float baseline = cy - (fm.ascent + fm.descent) * 0.5f;
        c.drawText(s, cx - textP.measureText(s) * 0.5f, baseline, textP);
    }

    private float measureText(String s, float size, Typeface tf) {
        if (s == null) return 0f;
        textP.setTextSize(size);
        textP.setTypeface(tf);
        textP.setTextAlign(Paint.Align.LEFT);
        return textP.measureText(s);
    }

    /** 把字号从 base 缩小到不超过 maxW（低于 floor 后允许继续压缩，保证完整显示不截断）。 */
    private float fitSize(String s, float base, float floor, Typeface tf, float maxW) {
        float sz = base;
        float w = measureText(s, sz, tf);
        if (w > maxW && w > 0f) sz = Math.max(floor, base * maxW / w * 0.985f);
        w = measureText(s, sz, tf);
        if (w > maxW && w > 0f) sz = Math.max(5f, sz * maxW / w * 0.985f);
        return sz;
    }
}
