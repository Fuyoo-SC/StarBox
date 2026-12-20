package android.graphics;

import java.awt.Color;
import java.awt.MultipleGradientPaint;
import java.awt.RadialGradientPaint;
import java.awt.geom.Point2D;

/** Desktop preview shim (not part of the APK build). */
public class RadialGradient extends Shader {
    private final float x, y, r;
    private final int[] colors;
    private final float[] positions;

    public RadialGradient(float x, float y, float r, int[] colors, float[] positions, Shader.TileMode mode) {
        this.x = x; this.y = y; this.r = r; this.colors = colors; this.positions = positions;
    }

    public java.awt.Paint toAwt() {
        Color[] cs = new Color[colors.length];
        for (int i = 0; i < colors.length; i++) cs[i] = new Color(colors[i], true);
        float[] pos = positions != null && positions.length == colors.length
                ? positions
                : new float[]{0f, 1f};
        return new RadialGradientPaint(new Point2D.Float(x, y), Math.max(1f, r), pos, cs,
                MultipleGradientPaint.CycleMethod.NO_CYCLE);
    }
}
