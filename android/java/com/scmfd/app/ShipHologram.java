package com.fuyoo.starbox;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Rect;
import android.os.Handler;
import android.os.Looper;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URI;
import java.net.URL;
import java.net.URLEncoder;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Future;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

final class ShipHologram implements AutoCloseable {
    private static final int MAX_BYTES = 4 * 1024 * 1024;
    private static final int MAX_SOURCE_SIDE = 8192;
    private static final int MAX_DECODE_SIDE = 1024;
    private static final int MASK_SIZE = 360;
    private static final int PADDING = 6;

    private static final long FRAME_TIMEOUT_MS = 3000L;
    private final Handler main = new Handler(Looper.getMainLooper());
    private final ThreadPoolExecutor disconnects = new ThreadPoolExecutor(
            0, 1, 10L, TimeUnit.SECONDS, new ArrayBlockingQueue<Runnable>(1),
            new ThreadPoolExecutor.DiscardOldestPolicy());
    private long lastFrameAt;
    private final Runnable expireFrame = this::expireFrame;

    private void expireFrame() {
        if (active == null || closed) return;
        long remaining = FRAME_TIMEOUT_MS - (android.os.SystemClock.elapsedRealtime() - lastFrameAt);
        if (remaining <= 0) reset();
        else main.postDelayed(expireFrame, remaining);
    }

    private final ThreadPoolExecutor worker = new ThreadPoolExecutor(
            1, 1, 0L, TimeUnit.MILLISECONDS,
            new ArrayBlockingQueue<Runnable>(1),
            r -> new Thread(r, "ShipHologram"));

    // 以下状态仅在主线程访问。
    private TelemetryClient client;
    private CockpitView view;
    private Request active;
    private Future<?> pending;
    private boolean closed;

    private static final class Request {
        final String host;
        final String token;
        final String cls;
        volatile boolean cancelled;
        volatile HttpURLConnection connection;
        int attempts;
        int rotation;
        long retryAt;

        Request(String host, String token, String cls) {
            this.host = host;
            this.token = token;
            this.cls = cls;
        }

        boolean matches(String host, String token) {
            return this.host.equals(host) && this.token.equals(token);
        }

        void check() throws IOException {
            if (cancelled || Thread.currentThread().isInterrupted()) {
                throw new IOException("Cancelled");
            }
        }
    }

    void update(TelemetryClient client, Snapshot s, CockpitView view) {
        if (closed) return;

        if (this.view != view) {
            reset();
            this.view = view;
            if (view != null) view.setHullMask(null);
        }
        this.client = client;

        if (view == null || client == null || s == null
                || !"live".equals(s.bridgeStatus)) {
            reset();
            return;
        }

        String host = client.getHost();
        String token = client.getToken();

        if (host == null || host.trim().isEmpty()
                || token == null || token.trim().isEmpty()) {
            reset();
            return;
        }

        if (active != null && !active.matches(host, token)) {
            reset();
        }

        // live 心跳可能没有遥测帧，保留当前蒙版和下载任务。
        if (!s.hasFrame) return;
        long now = android.os.SystemClock.elapsedRealtime();
        if (active != null && now - lastFrameAt >= FRAME_TIMEOUT_MS) reset();
        lastFrameAt = now;

        String cls = s.shipClass;
        if (!s.hasVehicle || s.seatOnly || s.groundSynthetic
                || cls == null || cls.trim().isEmpty() || !s.powerOn()) {
            reset();
            return;
        }

        if (active == null || !active.cls.equals(cls)) {
            reset();
            active = new Request(host, token, cls);
            main.postDelayed(expireFrame, FRAME_TIMEOUT_MS);
        } else if (active.retryAt == 0 || android.os.SystemClock.elapsedRealtime() < active.retryAt) {
            return;
        }
        Request request = active;
        request.retryAt = 0;
        request.attempts++;
        pending = worker.submit(() -> load(request));
    }

    private void reset() {
        main.removeCallbacks(expireFrame);
        if (active != null) {
            active.cancelled = true;
            HttpURLConnection connection = active.connection;
            if (connection != null) disconnects.execute(connection::disconnect);
            active = null;
        }
        if (pending != null) {
            pending.cancel(true);
            pending = null;
        }
        worker.getQueue().clear();
        if (view != null) view.setHullMask(null);
    }

    private void load(Request request) {
        Bitmap mask = null;
        try {
            request.check();
            byte[] data = download(request);
            if (data == null) return;
            request.check();
            mask = decode(data, request);
            request.check();
        } catch (IOException error) {
            if (mask != null) mask.recycle();
            main.post(() -> {
                if (active != request || request.cancelled || closed) return;
                pending = null;
                if (request.attempts < 3) {
                    request.retryAt = android.os.SystemClock.elapsedRealtime()
                            + (request.attempts == 1 ? 5000L : 15000L);
                }
            });
            return;
        } catch (RuntimeException | OutOfMemoryError ignored) {
            if (mask != null) mask.recycle();
            return;
        }

        if (mask == null) return;

        final Bitmap result = mask;
        if (!main.post(() -> {
            if (closed || active != request || request.cancelled
                    || view == null || client == null) {
                result.recycle();
                return;
            }

            if (android.os.SystemClock.elapsedRealtime() - lastFrameAt >= FRAME_TIMEOUT_MS
                    || !request.matches(client.getHost(), client.getToken())) {
                result.recycle();
                reset();
                return;
            }

            pending = null;
            view.setHullMask(result);
        })) {
            result.recycle();
        }
    }

    private static byte[] download(Request request) throws IOException {
        URI base = URI.create("http://" + request.host);
        if (base.getHost() == null || base.getRawUserInfo() != null
                || base.getRawQuery() != null || base.getRawFragment() != null
                || !base.getRawPath().isEmpty()
                || base.getPort() == 0 || base.getPort() > 65535) {
            throw new IOException("Invalid host");
        }

        URL url = new URL(base.toASCIIString()
                + "/api/ship-image?exact=1&cls="
                + URLEncoder.encode(request.cls, "UTF-8"));

        HttpURLConnection connection =
                (HttpURLConnection) url.openConnection();
        try {
            request.connection = connection;
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setConnectTimeout(3000);
            connection.setReadTimeout(17000);
            connection.setRequestProperty("X-Device-Token", request.token);
            connection.setRequestProperty("Accept", "image/*");
            connection.setRequestProperty("Accept-Encoding", "identity");

            request.check();
            int status = connection.getResponseCode();
            if (status >= 500) throw new IOException("Image service unavailable");
            if (status != HttpURLConnection.HTTP_OK) return null;

            String id = request.cls.trim().toLowerCase(java.util.Locale.ROOT)
                    .replaceAll("[^a-z0-9]+", "_").replaceAll("^_+|_+$", "");
            if (!id.equals(connection.getHeaderField("X-Ship-Id"))) {
                throw new IOException("Unexpected vehicle");
            }
            String rotation = connection.getHeaderField("X-Ship-Rotation");
            if (rotation == null || "0".equals(rotation)) request.rotation = 0;
            else if ("90".equals(rotation)) request.rotation = 90;
            else throw new IOException("Unexpected orientation");
            long length = connection.getContentLengthLong();
            if (length == 0 || length > MAX_BYTES) {
                throw new IOException("Invalid image size");
            }

            request.check();
            try (InputStream in = connection.getInputStream();
                 ByteArrayOutputStream out = new ByteArrayOutputStream(
                         length > 0 ? (int) length : 16384)) {
                byte[] buffer = new byte[16384];
                while (true) {
                    request.check();
                    int n = in.read(buffer);
                    if (n < 0) break;
                    if (n > MAX_BYTES - out.size()) {
                        throw new IOException("Image too large");
                    }
                    out.write(buffer, 0, n);
                }

                if (out.size() == 0 || (length > 0 && out.size() != length)) {
                    throw new IOException("Incomplete image");
                }
                return out.toByteArray();
            }
        } finally {
            // disconnect 可能阻塞，始终留在后台线程执行。
            request.connection = null;
            connection.disconnect();
        }
    }

    private static Bitmap decode(byte[] data, Request request)
            throws IOException {
        BitmapFactory.Options options = new BitmapFactory.Options();
        options.inJustDecodeBounds = true;
        BitmapFactory.decodeByteArray(data, 0, data.length, options);

        int w = options.outWidth;
        int h = options.outHeight;
        if (w <= 0 || h <= 0
                || w > MAX_SOURCE_SIDE || h > MAX_SOURCE_SIDE) {
            return null;
        }

        int sample = 1;
        while (Math.max(w, h) > MAX_DECODE_SIDE * sample) {
            sample <<= 1;
        }

        request.check();
        options.inJustDecodeBounds = false;
        options.inSampleSize = sample;
        options.inScaled = false;
        options.inMutable = true;
        options.inPreferredConfig = Bitmap.Config.ARGB_8888;

        Bitmap source = BitmapFactory.decodeByteArray(
                data, 0, data.length, options);
        if (source == null) return null;

        try {
            request.check();
            if (source.getWidth() > MAX_DECODE_SIDE
                    || source.getHeight() > MAX_DECODE_SIDE) {
                return null;
            }
            return makeMask(source, request);
        } finally {
            source.recycle();
        }
    }

    private static int luminance(int color) {
        return ((color >>> 16) & 255) * 54
                + ((color >>> 8) & 255) * 183
                + (color & 255) * 19;
    }

    private static Bitmap makeMask(Bitmap source, Request request)
            throws IOException {
        int w = source.getWidth();
        int h = source.getHeight();
        int size = w * h;
        int[] pixels = new int[size];
        source.getPixels(pixels, 0, w, 0, 0, w, h);

        int transparent = 0;
        int border = 0;
        long light = 0;

        for (int y = 0; y < h; y++) {
            request.check();
            for (int x = 0; x < w; x++) {
                int color = pixels[y * w + x];
                int a = color >>> 24;
                if (a < 240) transparent++;
                if (x != 0 && y != 0 && x != w - 1 && y != h - 1) {
                    continue;
                }
                if (a < 128) continue;
                light += luminance(color);
                border++;
            }
        }

        boolean useAlpha = transparent > size * 0.01;
        boolean whiteBg = border > 0 && light > 127L * 256 * border;
        HullBackdrop backdrop = request.rotation == 90 && w > h && !useAlpha && !whiteBg
                ? new HullBackdrop(pixels,w,h) : null;
        int left = w, top = h, right = -1, bottom = -1;
        int count = 0;

        for (int y = 0; y < h; y++) {
            request.check();
            for (int x = 0; x < w; x++) {
                int i = y * w + x;
                int color = pixels[i];
                int a = color >>> 24;

                if (!useAlpha) {
                    int lum = luminance(color);
                    int level = (whiteBg ? 255 * 256 - lum : lum) - 12 * 256;
                    level = Math.max(0, Math.min(231 * 256, level));
                    a = (a * level + 231 * 128) / (231 * 256);
                }

                if (backdrop != null && !backdrop.keep(x,y,color)) a=0;
                pixels[i] = (a << 24) | 0x00FFFFFF;
                if (a < 32) continue;

                count++;
                left = Math.min(left, x);
                right = Math.max(right, x);
                top = Math.min(top, y);
                bottom = Math.max(bottom, y);
            }
        }

        if (count < 8 || count > size * 0.985) return null;

        request.check();
        source.setHasAlpha(true);
        source.setPixels(pixels, 0, w, 0, 0, w, h);

        int bw = right - left + 1;
        int bh = bottom - top + 1;
        float scale = (float) MASK_SIZE / Math.max(bw, bh);
        int mw = Math.max(1, Math.round(bw * scale));
        int mh = Math.max(1, Math.round(bh * scale));

        // Rotate the cropped mask during downsampling to avoid a second source-size bitmap.
        boolean rotated = request.rotation == 90;
        Bitmap mask = Bitmap.createBitmap((rotated ? mh : mw) + PADDING * 2,
                (rotated ? mw : mh) + PADDING * 2, Bitmap.Config.ARGB_8888);
        Canvas canvas = new Canvas(mask);
        if (rotated) {
            canvas.translate(mask.getWidth(), 0f);
            canvas.rotate(90f);
        }
        Paint paint = new Paint(Paint.FILTER_BITMAP_FLAG);
        canvas.drawBitmap(source,
                new Rect(left, top, right + 1, bottom + 1),
                new Rect(PADDING, PADDING, PADDING + mw, PADDING + mh),
                paint);
        return mask;
    }

    @Override
    public void close() {
        if (closed) return;
        closed = true;
        reset();
        worker.shutdownNow();
        disconnects.shutdown();
        client = null;
        view = null;
    }
}