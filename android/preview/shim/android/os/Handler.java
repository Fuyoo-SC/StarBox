package android.os;

/** Desktop preview shim (not part of the APK build). Delayed tasks run immediately. */
public class Handler {
    public Handler(Looper looper) {}
    public boolean postDelayed(Runnable r, long delayMs) {
        if (r != null) r.run();
        return true;
    }
    public void removeCallbacks(Runnable r) {}
}
