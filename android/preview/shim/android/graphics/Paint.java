package android.graphics;

import java.awt.Font;
import java.awt.font.FontRenderContext;
import java.awt.geom.AffineTransform;

/** Desktop preview shim (not part of the APK build). */
public class Paint {
    public static final int ANTI_ALIAS_FLAG = 1;

    public enum Style { FILL, STROKE }
    public enum Align { LEFT, CENTER, RIGHT }
    public enum Cap { BUTT, ROUND, SQUARE }
    public enum Join { MITER, ROUND, BEVEL }

    private int color = 0xFF000000;
    private int alpha = 255;
    private Style style = Style.FILL;
    private Align align = Align.LEFT;
    private Cap cap = Cap.BUTT;
    private Join join = Join.MITER;
    private float textSize = 12f;
    private float strokeWidth = 0f;
    private Typeface typeface;
    private Shader shader;
    private boolean antiAlias = true;

    public Paint() {}
    public Paint(int flags) {}

    public void reset() {
        color = 0xFF000000; alpha = 255; style = Style.FILL; align = Align.LEFT; cap = Cap.BUTT; join = Join.MITER;
        textSize = 12f; strokeWidth = 0f; typeface = null; shader = null; antiAlias = true;
    }

    public void setAlpha(int a) { alpha = a; }
    public int getAlpha() { return alpha; }

    public void setAntiAlias(boolean b) { antiAlias = b; }
    public boolean isAntiAlias() { return antiAlias; }
    public void setColor(int c) { color = c; }
    public int getColor() { return color; }
    public void setStyle(Style s) { style = s; }
    public Style getStyle() { return style; }
    public void setTextAlign(Align a) { align = a; }
    public Align getTextAlign() { return align; }
    public void setStrokeCap(Cap c) { cap = c; }
    public Cap getStrokeCap() { return cap; }
    public void setStrokeJoin(Join j) { join = j; }
    public Join getStrokeJoin() { return join; }
    public void setStrokeWidth(float w) { strokeWidth = w; }
    public float getStrokeWidth() { return strokeWidth; }
    public void setTextSize(float s) { textSize = s; }
    public float getTextSize() { return textSize; }
    public void setTypeface(Typeface t) { typeface = t; }
    public Typeface getTypeface() { return typeface; }
    public Shader setShader(Shader s) { shader = s; return s; }
    public Shader getShader() { return shader; }

    public Font awtFont() {
        String fam = typeface == null ? "Microsoft YaHei" : typeface.family;
        boolean bold = typeface != null && typeface.bold;
        return new Font(fam, bold ? Font.BOLD : Font.PLAIN, Math.max(1, Math.round(textSize)));
    }

    private static final FontRenderContext FRC = new FontRenderContext(new AffineTransform(), true, true);

    public float measureText(String s) {
        if (s == null) s = "";
        return (float) awtFont().getStringBounds(s, FRC).getWidth();
    }
}
