package com.fuyoo.starbox;

import android.app.Activity;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.hardware.Camera;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.SystemClock;
import android.view.MotionEvent;
import android.view.Surface;
import android.view.SurfaceHolder;
import android.view.SurfaceView;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.Toast;

import com.google.zxing.BarcodeFormat;
import com.google.zxing.BinaryBitmap;
import com.google.zxing.DecodeHintType;
import com.google.zxing.MultiFormatReader;
import com.google.zxing.NotFoundException;
import com.google.zxing.PlanarYUVLuminanceSource;
import com.google.zxing.Result;
import com.google.zxing.common.HybridBinarizer;

import java.util.Collections;
import java.util.EnumMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * 17.0.6 #17b 扫码连接星桥 —— 全屏取景页。
 *
 * 电脑星桥的「连接终端」页可以显示 http://ip:port/#sb 二维码（也兼容不带 #sb 的裸地址）。
 * 本页用旧 android.hardware.Camera API 取景（minSdk 24 上最稳妥），zxing MultiFormatReader
 * 在后台线程逐帧解码；用「单发预览回调链」串行取帧，解码完才请求下一帧，天然节流不占满 CPU。
 * 识别成功 setResult 回传 host="ip:port"，由 MainActivity 回填连接面板并直接走配对流程；
 * 非法内容在取景框下方提示「不是星桥地址」并继续扫。
 * 相机权限在页内运行时申请，拒绝则提示并关闭；onPause / onDestroy 均释放相机，
 * 相机线程与解码线程随页销毁一并退出，不泄漏。
 */
public class QrScanActivity extends Activity implements SurfaceHolder.Callback {
    private static final int REQ_CAMERA = 1801;
    /** 两帧解码之间的最小间隔（毫秒），避免连续高频解码发热。 */
    private static final long DECODE_MIN_INTERVAL_MS = 160L;
    /** 非法内容提示的停留时长（毫秒）。 */
    private static final long HINT_SHOW_MS = 2400L;
    /** 星桥二维码内容：http(s)://authority/...，authority = host[:port]（端口缺省按 8787 补全）。 */
    private static final Pattern BRIDGE_URL = Pattern.compile("(?i)^https?://([^/?#\\s]+).*$");

    private SurfaceView surface;
    private DrawView overlayView;
    private HandlerThread cameraThread;
    private Handler cameraHandler;
    private ExecutorService decodeExec;
    private MultiFormatReader reader;

    private Camera camera;
    private int cameraId = -1;
    /** 预览需要顺时针旋转的角度（数据 → 屏幕方向），横屏下通常为 0 或 180。 */
    private int displayOrientation = 0;
    private int frameW = 0, frameH = 0;
    private long lastDecodeAt = 0L;
    private volatile boolean released = true, destroyed = false, finished = false;
    private String hint = "";
    private long hintUntil = 0L;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        cameraThread = new HandlerThread("sb-qr-camera");
        cameraThread.start();
        cameraHandler = new Handler(cameraThread.getLooper());
        decodeExec = Executors.newSingleThreadExecutor();
        reader = new MultiFormatReader();
        Map<DecodeHintType, Object> hints = new EnumMap<DecodeHintType, Object>(DecodeHintType.class);
        hints.put(DecodeHintType.POSSIBLE_FORMATS, Collections.singletonList(BarcodeFormat.QR_CODE));
        reader.setHints(hints);

        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(C.BG);
        surface = new SurfaceView(this);
        surface.getHolder().addCallback(this);
        root.addView(surface, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        overlayView = new DrawView(this);
        root.addView(overlayView, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (hasCameraPermission()) ensureOpened();
        else try {
            requestPermissions(new String[]{android.Manifest.permission.CAMERA}, REQ_CAMERA);
        } catch (Exception e) {
            toast("无法申请相机权限"); finish();
        }
    }

    @Override
    protected void onPause() {
        closeCamera();   // 后台期间不占着相机
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        destroyed = true;
        closeCamera();
        if (cameraThread != null) cameraThread.quitSafely();
        if (decodeExec != null) decodeExec.shutdownNow();
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != REQ_CAMERA) return;
        boolean granted = grantResults != null && grantResults.length > 0
                && grantResults[0] == PackageManager.PERMISSION_GRANTED;
        if (granted) ensureOpened();
        else {
            toast("需要相机权限才能扫码，可在系统设置中开启后重试");
            finished = true;
            finish();
        }
    }

    private boolean hasCameraPermission() {
        return checkSelfPermission(android.Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
    }

    private void toast(String s) {
        final String msg = s;
        runOnUiThread(() -> {
            try { Toast.makeText(QrScanActivity.this, msg, Toast.LENGTH_SHORT).show(); } catch (Throwable ignored) {}
        });
    }

    // ---- camera lifecycle（全部在相机线程上执行，open/release 都不占主线程） ----

    private void ensureOpened() {
        if (destroyed || !hasCameraPermission() || cameraHandler == null) return;
        if (camera != null) {
            // 相机已打开（Surface 重建）：重新挂上预览并继续回调链
            final Camera cam = camera;
            cameraHandler.post(() -> restartPreview(cam));
            return;
        }
        final SurfaceHolder holder = surface.getHolder();
        cameraHandler.post(() -> openCamera(holder));
    }

    private void openCamera(SurfaceHolder holder) {
        if (destroyed || camera != null) return;
        try {
            cameraId = pickCamera();
            if (cameraId < 0) { fail("未找到可用的相机"); return; }
            Camera cam = Camera.open(cameraId);
            try {
                Camera.Parameters p = cam.getParameters();
                Camera.Size best = pickPreviewSize(p);
                if (best != null) p.setPreviewSize(best.width, best.height);
                try {
                    List<String> focus = p.getSupportedFocusModes();
                    if (focus != null && focus.contains(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE))
                        p.setFocusMode(Camera.Parameters.FOCUS_MODE_CONTINUOUS_PICTURE);
                } catch (Throwable ignored) {}
                cam.setParameters(p);
                Camera.Size sz = cam.getParameters().getPreviewSize();
                frameW = sz.width;
                frameH = sz.height;
                applyDisplayOrientation(cam);
                cam.setPreviewDisplay(holder);
            } catch (Exception e) {
                try { cam.release(); } catch (Throwable ignored) {}
                fail("相机初始化失败");
                return;
            }
            camera = cam;
            released = false;
            // Surface 可能尚未创建（onResume 先于首次布局）：此时只开相机不启预览，等 surfaceChanged 再启
            if (holder.getSurface() != null && holder.getSurface().isValid()) {
                try { cam.startPreview(); armNextFrame(); } catch (Throwable ignored) {}
            }
            runOnUiThread(() -> { try { overlayView.invalidate(); } catch (Throwable ignored) {} });
        } catch (Throwable t) {
            fail("相机已被占用或不可用");
        }
    }

    private void restartPreview(Camera cam) {
        if (destroyed || released || cam == null) return;
        try {
            cam.setPreviewDisplay(surface.getHolder());
            applyDisplayOrientation(cam);
            cam.startPreview();
            armNextFrame();
        } catch (Throwable ignored) {}
    }

    /** 按当前屏幕旋转算出预览需要顺时针旋转的角度（横屏锁定下一般是 0 或 180）。 */
    private void applyDisplayOrientation(Camera cam) {
        try {
            int rot = getWindowManager().getDefaultDisplay().getRotation();
            int degrees = rot == Surface.ROTATION_0 ? 0 : rot == Surface.ROTATION_90 ? 90
                    : rot == Surface.ROTATION_180 ? 180 : 270;
            Camera.CameraInfo info = new Camera.CameraInfo();
            Camera.getCameraInfo(cameraId, info);
            boolean front = info.facing == Camera.CameraInfo.CAMERA_FACING_FRONT;
            int result = front
                    ? (info.orientation + degrees) % 360
                    : (info.orientation - degrees + 360) % 360;
            displayOrientation = result;
            if (displayOrientation < 0) displayOrientation += 360;
            cam.setDisplayOrientation(result);
        } catch (Throwable ignored) {}
    }

    private int pickCamera() {
        try {
            int n = Camera.getNumberOfCameras();
            Camera.CameraInfo info = new Camera.CameraInfo();
            int first = -1;
            for (int i = 0; i < n; i++) {
                Camera.getCameraInfo(i, info);
                if (first < 0) first = i;
                if (info.facing == Camera.CameraInfo.CAMERA_FACING_BACK) return i;
            }
            return first;
        } catch (Throwable t) {
            return -1;
        }
    }

    /** 选一个不超过 1280x720、尽量接近屏幕长宽比的支持档位（够扫码用，解码也快）。 */
    private Camera.Size pickPreviewSize(Camera.Parameters p) {
        try {
            List<Camera.Size> sizes = p.getSupportedPreviewSizes();
            if (sizes == null || sizes.isEmpty()) return null;
            int vw = Math.max(1, overlayView.getWidth()), vh = Math.max(1, overlayView.getHeight());
            float target = vw * 1f / vh;
            Camera.Size best = null;
            int bestScore = Integer.MIN_VALUE;
            for (Camera.Size s : sizes) {
                if (s.width < 320 || s.height < 240 || s.width > 1280 || s.height > 1280) continue;
                if (s.width < s.height) continue;   // 横屏页只考虑横向前提的档位
                int area = s.width * s.height;
                if (area > 1280 * 720) continue;
                int score = -Math.abs((int) (Math.abs(s.width * 1f / s.height - target) * 1000))
                        - Math.abs(area - 960 * 720) / 1000;
                if (score > bestScore) { bestScore = score; best = s; }
            }
            return best != null ? best : sizes.get(0);
        } catch (Throwable t) {
            return null;
        }
    }

    private void closeCamera() {
        final Camera cam = camera;
        camera = null;
        released = true;
        if (cam == null) return;
        Runnable r = () -> {
            try { cam.setOneShotPreviewCallback(null); } catch (Throwable ignored) {}
            try { cam.stopPreview(); } catch (Throwable ignored) {}
            try { cam.release(); } catch (Throwable ignored) {}
        };
        if (cameraThread != null && cameraThread.isAlive() && cameraHandler != null) cameraHandler.post(r);
        else r.run();
    }

    private void fail(String why) {
        toast(why);
        runOnUiThread(() -> { finished = true; finish(); });
    }

    // ---- 预览帧 → zxing 解码（相机线程收帧，单线程池解码，串行不叠加） ----

    private void armNextFrame() {
        if (destroyed || released || finished) return;
        final Camera cam = camera;
        if (cam == null) return;
        try { cam.setOneShotPreviewCallback(frameCb); } catch (Throwable ignored) {}
    }

    private final Camera.PreviewCallback frameCb = new Camera.PreviewCallback() {
        @Override public void onPreviewFrame(final byte[] data, Camera cam) {
            if (destroyed || released || finished || data == null) return;
            long now = SystemClock.elapsedRealtime();
            if (now - lastDecodeAt < DECODE_MIN_INTERVAL_MS) { armNextFrame(); return; }
            lastDecodeAt = now;
            final int w = frameW, h = frameH;
            // 下一帧在本次解码结束后才请求，data 缓冲不会被复用
            try {
                decodeExec.execute(() -> {
                    String text = null;
                    try { text = decodeFrame(data, w, h); } catch (Throwable ignored) {}
                    final String raw = text;
                    runOnUiThread(() -> {
                        if (!destroyed && !released && !finished && raw != null) handleDecoded(raw);
                    });
                    armNextFrame();
                });
            } catch (Throwable rejected) {
                // 页面正在销毁：解码线程已关闭，直接放弃这一帧
            }
        }
    };

    /** 把一帧 NV21 的亮度平面按屏幕方向摆正后交给 zxing；识别不到返回 null。 */
    private String decodeFrame(byte[] data, int width, int height) {
        if (width <= 0 || height <= 0 || data.length < width * height) return null;
        byte[] y = data;
        int w = width, h = height;
        int quarters = (displayOrientation / 90) % 4;
        if (quarters != 0) {
            y = rotateQuarters(data, w, h, quarters);
            if (quarters % 2 == 1) { int t = w; w = h; h = t; }
        }
        try {
            PlanarYUVLuminanceSource src = new PlanarYUVLuminanceSource(y, w, h, 0, 0, w, h, false);
            Result r = reader.decodeWithState(new BinaryBitmap(new HybridBinarizer(src)));
            return r.getText();
        } catch (NotFoundException nfe) {
            return null;   // 正常情况：本帧没有二维码
        } catch (Throwable t) {
            return null;
        } finally {
            reader.reset();
        }
    }

    /** 把亮度平面顺时针旋转 quarters 个 90°（传感器方向 → 屏幕方向）。 */
    private static byte[] rotateQuarters(byte[] data, int w, int h, int quarters) {
        quarters = ((quarters % 4) + 4) % 4;
        byte[] src = data;
        int sw = w, sh = h;
        for (int q = 0; q < quarters; q++) {
            byte[] dst = new byte[sw * sh];
            int dw = sh;   // 顺时针 90°：旧 (x,y) → 新 (sh-1-y, x)
            for (int y = 0; y < sh; y++)
                for (int x = 0; x < sw; x++)
                    dst[(sh - 1 - y) + x * dw] = src[x + y * sw];
            src = dst;
            int t = sw; sw = dw; sh = t;
        }
        return src;
    }

    /** 校验扫码内容：合法返回 "ip:port"（复用主界面同一套地址规则），否则返回空串。 */
    static String bridgeHost(String raw) {
        if (raw == null) return "";
        Matcher m = BRIDGE_URL.matcher(raw.trim());
        if (!m.matches()) return "";
        return MainActivity.normalizeAddress(m.group(1));
    }

    private void handleDecoded(String raw) {
        String host = bridgeHost(raw);
        if (host.isEmpty()) {
            hint = "不是星桥地址";
            hintUntil = System.currentTimeMillis() + HINT_SHOW_MS;
            overlayView.invalidate();
            return;
        }
        finished = true;
        Intent out = new Intent();
        out.putExtra("host", host);
        setResult(RESULT_OK, out);
        finish();
    }

    // ---- Surface 生命周期 ----

    @Override public void surfaceCreated(SurfaceHolder holder) { /* 等 surfaceChanged 拿到尺寸 */ }

    @Override public void surfaceChanged(SurfaceHolder holder, int format, int width, int height) {
        ensureOpened();
    }

    @Override public void surfaceDestroyed(SurfaceHolder holder) {
        closeCamera();
    }

    /** 取景框 / 标题 / 关闭 / 底部提示的纯绘制层（也吞掉所有点按，热区自己算）。 */
    private final class DrawView extends View {
        private final Paint tp = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path path = new Path();
        private final float[] closeR = new float[4], manualR = new float[4];
        private Canvas c;

        DrawView(Context ctx) {
            super(ctx);
            setClickable(true);
        }

        @Override protected void onDraw(Canvas canvas) {
            c = canvas;
            float w = getWidth(), h = getHeight();
            int cream = C.CREAM, accent = C.MINT, dim = C.DIM;
            // 顶部标题 + 右上角关闭
            text("扫码连接星桥", 26f, 44f, 20f, cream, Paint.Align.LEFT, true);
            text("SCAN TO CONNECT", 26f, 62f, 9.5f, C.al(accent, 210), Paint.Align.LEFT, false);
            set(closeR, w - 26f - 78f, 20f, 78f, 40f);
            rr(closeR, 8f, C.al(C.PANEL, 210), C.LINE2, 1.2f);
            text("关闭", (closeR[0] + closeR[2]) / 2f, closeR[1] + 26f, 14f, cream, Paint.Align.CENTER, true);
            // 中央取景框：四边压暗 + 四角亮框
            float side = Math.min(w, h) * 0.62f;
            float cx = w / 2f, cy = h * 0.46f;
            float fl = cx - side / 2f, ft = cy - side / 2f, fr = cx + side / 2f, fb = cy + side / 2f;
            int mask = C.al(C.BG, 150);
            rect(0f, 0f, w, ft, mask);
            rect(0f, fb, w, h, mask);
            rect(0f, ft, fl, fb, mask);
            rect(fr, ft, w, fb, mask);
            float arm = Math.min(34f, side * 0.12f);
            tp.reset();
            tp.setAntiAlias(true);
            tp.setStyle(Paint.Style.STROKE);
            tp.setStrokeWidth(3f);
            tp.setColor(accent);
            path.reset();
            path.moveTo(fl, ft + arm); path.lineTo(fl, ft); path.lineTo(fl + arm, ft);
            path.moveTo(fr - arm, ft); path.lineTo(fr, ft); path.lineTo(fr, ft + arm);
            path.moveTo(fr, fb - arm); path.lineTo(fr, fb); path.lineTo(fr - arm, fb);
            path.moveTo(fl + arm, fb); path.lineTo(fl, fb); path.lineTo(fl, fb - arm);
            c.drawPath(path, tp);
            // 相机未就绪 / 非法内容提示
            if (released || destroyed || camera == null) {
                text("正在打开相机…", cx, cy, 14f, C.al(dim, 235), Paint.Align.CENTER, true);
            } else if (!hint.isEmpty() && System.currentTimeMillis() < hintUntil) {
                text(hint, cx, fb + 38f, 14f, C.AMBER, Paint.Align.CENTER, true);
            } else {
                text("对准电脑屏幕上的二维码", cx, cy, 14f, C.al(dim, 225), Paint.Align.CENTER, true);
            }
            // 底部提示 + 手动输入入口
            text("在电脑星桥的连接终端页点击显示二维码", cx, h - 96f, 14f, C.al(cream, 225), Paint.Align.CENTER, true);
            String manual = "手动输入地址";
            float mw = Math.max(150f, measure(manual, 13f, true) + 44f);
            set(manualR, cx - mw / 2f, h - 78f, mw, 36f);
            rr(manualR, 18f, C.al(C.PANEL2, 130), C.al(C.LINE2, 200), 1f);
            text(manual, cx, manualR[1] + 24f, 13f, accent, Paint.Align.CENTER, true);
        }

        @Override public boolean onTouchEvent(MotionEvent e) {
            if (e.getAction() == MotionEvent.ACTION_UP) {
                float x = e.getX(), y = e.getY();
                if (x >= closeR[0] && x <= closeR[2] && y >= closeR[1] && y <= closeR[3]) { finishScan(); return true; }
                if (x >= manualR[0] && x <= manualR[2] && y >= manualR[1] && y <= manualR[3]) { finishScan(); return true; }
            }
            return true;
        }

        /** 手动输入 / 关闭：直接返回，地址回到连接面板的地址栏里填即可。 */
        private void finishScan() {
            finished = true;
            finish();
        }

        private void set(float[] r, float l, float t, float w2, float h2) {
            r[0] = l; r[1] = t; r[2] = l + w2; r[3] = t + h2;
        }

        private void rect(float l, float t, float r, float b, int color) {
            tp.reset();
            tp.setStyle(Paint.Style.FILL);
            tp.setColor(color);
            c.drawRect(l, t, r, b, tp);
        }

        private void rr(float[] r, float rad, int fill, int stroke, float sw) {
            tp.reset();
            tp.setAntiAlias(true);
            tp.setStyle(Paint.Style.FILL);
            tp.setColor(fill);
            c.drawRoundRect(r[0], r[1], r[2], r[3], rad, rad, tp);
            tp.setStyle(Paint.Style.STROKE);
            tp.setStrokeWidth(sw);
            tp.setColor(stroke);
            c.drawRoundRect(r[0], r[1], r[2], r[3], rad, rad, tp);
        }

        private float measure(String s, float size, boolean bold) {
            tp.reset();
            tp.setTextSize(size);
            tp.setFakeBoldText(bold);
            return tp.measureText(s);
        }

        private void text(String s, float x, float y, float size, int color, Paint.Align align, boolean bold) {
            tp.reset();
            tp.setAntiAlias(true);
            tp.setTextSize(size);
            tp.setFakeBoldText(bold);
            tp.setColor(color);
            tp.setTextAlign(align);
            c.drawText(s, x, y, tp);
        }
    }
}
