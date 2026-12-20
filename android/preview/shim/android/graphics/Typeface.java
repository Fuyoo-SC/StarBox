package android.graphics;

/** Desktop preview shim (not part of the APK build). */
public class Typeface {
    public static final int NORMAL = 0;
    public static final int BOLD = 1;

    public final String family;
    public final boolean bold;

    private Typeface(String family, boolean bold) {
        this.family = family;
        this.bold = bold;
    }

    public static Typeface create(String name, int style) {
        // Preview only: one CJK-capable family for every logical typeface so Chinese labels render.
        return new Typeface("Microsoft YaHei", style == BOLD);
    }
}
