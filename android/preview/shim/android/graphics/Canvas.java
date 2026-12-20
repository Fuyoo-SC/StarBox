package android.graphics;

import java.awt.AlphaComposite;
import java.awt.BasicStroke;
import java.awt.Color;
import java.awt.Font;
import java.awt.Graphics2D;
import java.awt.RenderingHints;
import java.awt.geom.AffineTransform;
import java.awt.geom.Arc2D;
import java.awt.geom.Ellipse2D;
import java.awt.geom.Line2D;
import java.awt.geom.Rectangle2D;
import java.awt.geom.RoundRectangle2D;
import java.awt.image.BufferedImage;
import java.util.ArrayDeque;
import java.util.Deque;

/**
 * Desktop preview shim (not part of the APK build): maps the Android Canvas calls used by CockpitView
 * onto Java2D, including saveLayerAlpha (offscreen layer composited with an alpha).
 */
public class Canvas {
    public final BufferedImage image;
    private final Graphics2D base;
    private Graphics2D g;
    private final Deque<Object[]> stack = new ArrayDeque<>();

    public Canvas(BufferedImage image) {
        this.image = image;
        this.base = image.createGraphics();
        hints(base);
        this.g = base;
    }

    private static void hints(Graphics2D gg) {
        gg.setRenderingHint(RenderingHints.KEY_ANTIALIASING, RenderingHints.VALUE_ANTIALIAS_ON);
        gg.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
        gg.setRenderingHint(RenderingHints.KEY_STROKE_CONTROL, RenderingHints.VALUE_STROKE_PURE);
    }

    public Graphics2D getGraphics() { return g; }

    public void save() { stack.push(new Object[]{g, g.getTransform(), null, null, g.getClip()}); }

    public void saveLayerAlpha(float l, float t, float r, float b, int alpha) {
        BufferedImage layer = new BufferedImage(image.getWidth(), image.getHeight(), BufferedImage.TYPE_INT_ARGB);
        Graphics2D lg = layer.createGraphics();
        hints(lg);
        lg.setTransform(g.getTransform());
        lg.setClip(g.getClip());
        stack.push(new Object[]{g, g.getTransform(), layer, alpha, g.getClip()});
        g = lg;
    }

    public void restore() {
        if (stack.isEmpty()) return;
        Object[] e = stack.pop();
        Graphics2D parent = (Graphics2D) e[0];
        AffineTransform xf = (AffineTransform) e[1];
        BufferedImage layer = (BufferedImage) e[2];
        Integer alpha = (Integer) e[3];
        java.awt.Shape clip = (java.awt.Shape) e[4];
        if (layer != null) {
            AffineTransform old = parent.getTransform();
            java.awt.Shape oldClip = parent.getClip();
            parent.setTransform(new AffineTransform());
            parent.setClip(null);
            parent.setComposite(AlphaComposite.getInstance(AlphaComposite.SRC_OVER, Math.max(0, Math.min(255, alpha)) / 255f));
            parent.drawImage(layer, 0, 0, null);
            parent.setComposite(AlphaComposite.SrcOver);
            parent.setTransform(old);
            parent.setClip(oldClip);
        }
        g = parent;
        g.setTransform(xf);
        g.setClip(clip);
    }

    public void clipRect(float l, float t, float r, float b) { g.clip(new java.awt.geom.Rectangle2D.Float(l, t, r - l, b - t)); }

    public void scale(float sx, float sy) { g.scale(sx, sy); }
    public void translate(float dx, float dy) { g.translate(dx, dy); }
    public void rotate(float deg, float px, float py) { g.rotate(Math.toRadians(deg), px, py); }

    private Color colorOf(Paint p) {
        int c = p.getColor();
        int a = (int) (((c >>> 24) & 0xFF) * p.getAlpha() / 255f);
        return new Color((c & 0x00FFFFFF) | (Math.max(0, Math.min(255, a)) << 24), true);
    }

    private void apply(Paint p) {
        Shader sh = p.getShader();
        if (sh instanceof RadialGradient) g.setPaint(((RadialGradient) sh).toAwt());
        else g.setPaint(colorOf(p));
        if (p.getStyle() == Paint.Style.STROKE) {
            int cap = p.getStrokeCap() == Paint.Cap.ROUND ? BasicStroke.CAP_ROUND
                    : (p.getStrokeCap() == Paint.Cap.SQUARE ? BasicStroke.CAP_SQUARE : BasicStroke.CAP_BUTT);
            int join = p.getStrokeJoin() == Paint.Join.ROUND ? BasicStroke.JOIN_ROUND
                    : (p.getStrokeJoin() == Paint.Join.BEVEL ? BasicStroke.JOIN_BEVEL : BasicStroke.JOIN_MITER);
            g.setStroke(new BasicStroke(Math.max(0.6f, p.getStrokeWidth()), cap, join));
        }
        g.setRenderingHint(RenderingHints.KEY_ANTIALIASING,
                p.isAntiAlias() ? RenderingHints.VALUE_ANTIALIAS_ON : RenderingHints.VALUE_ANTIALIAS_OFF);
    }

    public void drawRect(float l, float t, float r, float b, Paint p) {
        apply(p);
        java.awt.Shape s = new Rectangle2D.Float(l, t, r - l, b - t);
        if (p.getStyle() == Paint.Style.STROKE) g.draw(s); else g.fill(s);
    }

    public void drawRoundRect(RectF rc, float rx, float ry, Paint p) {
        apply(p);
        java.awt.Shape s = new RoundRectangle2D.Float(rc.left, rc.top, rc.right - rc.left, rc.bottom - rc.top, rx * 2f, ry * 2f);
        if (p.getStyle() == Paint.Style.STROKE) g.draw(s); else g.fill(s);
    }

    public void drawPath(Path path, Paint p) {
        apply(p);
        if (p.getStyle() == Paint.Style.STROKE) g.draw(path.shape); else g.fill(path.shape);
    }

    public void drawLine(float x1, float y1, float x2, float y2, Paint p) {
        apply(p);
        g.draw(new Line2D.Float(x1, y1, x2, y2));
    }

    public void drawCircle(float cx, float cy, float r, Paint p) {
        apply(p);
        java.awt.Shape s = new Ellipse2D.Float(cx - r, cy - r, r * 2f, r * 2f);
        if (p.getStyle() == Paint.Style.STROKE) g.draw(s); else g.fill(s);
    }

    public void drawArc(RectF rc, float start, float sweep, boolean useCenter, Paint p) {
        apply(p);
        // Android measures clockwise, Java2D counter-clockwise
        java.awt.Shape s = new Arc2D.Float(rc.left, rc.top, rc.right - rc.left, rc.bottom - rc.top,
                -start, -sweep, useCenter ? Arc2D.PIE : Arc2D.OPEN);
        if (p.getStyle() == Paint.Style.STROKE) g.draw(s); else g.fill(s);
    }

    public void drawText(String s, float x, float y, Paint p) {
        if (s == null) s = "";
        Font f = p.awtFont();
        g.setFont(f);
        g.setPaint(colorOf(p));
        g.setRenderingHint(RenderingHints.KEY_TEXT_ANTIALIASING, RenderingHints.VALUE_TEXT_ANTIALIAS_ON);
        float w = (float) f.getStringBounds(s, g.getFontRenderContext()).getWidth();
        float dx = x;
        if (p.getTextAlign() == Paint.Align.CENTER) dx = x - w / 2f;
        else if (p.getTextAlign() == Paint.Align.RIGHT) dx = x - w;
        java.awt.Shape outline = f.createGlyphVector(g.getFontRenderContext(), s).getOutline(dx, y);
        if (p.getStyle() == Paint.Style.STROKE) {
            g.setStroke(new BasicStroke(Math.max(0.6f, p.getStrokeWidth()), BasicStroke.CAP_ROUND, BasicStroke.JOIN_ROUND));
            g.draw(outline);
        } else {
            g.fill(outline);
        }
    }
}
