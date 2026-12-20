package com.scmfd.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.SoundPool;

/**
 * One short click sound (user-supplied MP3, res/raw/sfx_click.mp3) for every tap inside the cockpit.
 * Loaded once into a small SoundPool (4 streams) so rapid taps overlap cleanly and never block the UI.
 * Playback gain is kept below full scale (0.40) so the click stays subtle.
 */
final class SoundFx {
    private final SoundPool pool;
    private final int clickId;
    private volatile boolean ready = false;

    SoundFx(Context ctx) {
        pool = new SoundPool.Builder()
                .setMaxStreams(4)
                .setAudioAttributes(new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_GAME)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build())
                .build();
        pool.setOnLoadCompleteListener((sp, id, status) -> {
            if (status == 0) ready = true;
        });
        clickId = pool.load(ctx, R.raw.sfx_click, 1);
    }

    void play() {
        if (!ready || pool == null) return;
        pool.play(clickId, 0.40f, 0.40f, 1, 0, 1f);
    }

    void release() {
        ready = false;
        if (pool != null) pool.release();
    }
}
