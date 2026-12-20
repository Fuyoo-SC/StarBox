package android.view;

import android.content.Context;
import android.graphics.Canvas;

/** Desktop preview shim (not part of the APK build). */
public class View {
    public View(Context ctx) {}

    protected void onSizeChanged(int w, int h, int oldw, int oldh) {}
    protected void onDraw(Canvas canvas) {}
    public boolean onTouchEvent(MotionEvent ev) { return false; }
    public void invalidate() {}
    public void postInvalidateOnAnimation() {}
    public boolean performHapticFeedback(int constant) { return true; }
    public int getWidth() { return 0; }
    public int getHeight() { return 0; }
}
