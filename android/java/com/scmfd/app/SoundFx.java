package com.scmfd.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.SoundPool;

/**
 * Cockpit interface sounds, synthesised offline by android/tools/gen_sfx.py (res/raw):
 *  - sfx_click.wav    : Star Citizen style MFD panel press (short glassy thock), one per tap;
 *  - sfx_progress.wav : sci-fi charge-up sweep (1.5 s, ends on a lock-on blip) played while a
 *                       progress bar fills: hold-to-confirm buttons (1.0x) and one-key start
 *                       (1.5 / 1.3 = 1.15x so the blip lands with the boot ring).
 * Loaded once into a small SoundPool so rapid taps overlap cleanly and never block the UI.
 */
final class SoundFx {
    /** Nominal playback length of res/raw/sfx_progress.wav in ms. */
    static final float PROGRESS_MS = 1500f;

    private final SoundPool pool;
    private int clickId;
    private int progressId;
    private volatile boolean clickReady = false;
    private volatile boolean progressReady = false;
    private int progressStream = 0;

    SoundFx(Context ctx) {
        pool = new SoundPool.Builder()
                .setMaxStreams(6)
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_GAME)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build())
                .build();
        pool.setOnLoadCompleteListener((sp, id, status) -> {
            if (status != 0) return;
            if (id == clickId) clickReady = true;
            if (id == progressId) progressReady = true;
        });
        clickId = pool.load(ctx, R.raw.sfx_click, 2);
        progressId = pool.load(ctx, R.raw.sfx_progress, 1);
    }

    /** Button / panel tap. */
    void play() {
        if (!clickReady || pool == null) return;
        pool.play(clickId, 0.42f, 0.42f, 2, 0, 1f);
    }

    /** Starts the charge-up sweep; any previous one is cut first. rate 1.0 = 1.5 s. */
    void startProgress(float rate) {
        stopProgress();
        if (!progressReady || pool == null) return;
        float r = rate < 0.5f ? 0.5f : (rate > 2f ? 2f : rate);
        progressStream = pool.play(progressId, 0.50f, 0.50f, 1, 0, r);
    }

    /** Stops the charge-up sweep (released / cancelled before the bar filled). */
    void stopProgress() {
        if (progressStream != 0 && pool != null) {
            try { pool.stop(progressStream); } catch (Exception ignored) {}
        }
        progressStream = 0;
    }

    void release() {
        clickReady = false;
        progressReady = false;
        progressStream = 0;
        if (pool != null) pool.release();
    }
}
