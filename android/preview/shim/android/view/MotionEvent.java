package android.view;

/** Desktop preview shim (not part of the APK build). */
public class MotionEvent {
    public static final int ACTION_DOWN = 0;
    public static final int ACTION_UP = 1;
    public static final int ACTION_MOVE = 2;
    public static final int ACTION_CANCEL = 3;

    private final int action;
    private final float x, y;

    public MotionEvent() { this(ACTION_CANCEL, 0f, 0f); }

    public MotionEvent(int action, float x, float y) {
        this.action = action;
        this.x = x;
        this.y = y;
    }

    public float getX() { return x; }
    public float getY() { return y; }
    public int getActionMasked() { return action; }
}
