package android.os;

/** Desktop preview shim (not part of the APK build). */
public class Looper {
    private static final Looper MAIN = new Looper();
    public static Looper getMainLooper() { return MAIN; }
}
