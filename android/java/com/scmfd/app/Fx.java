package com.fuyoo.starbox;

/**
 * StarBoxVM motion toolkit (inspired by MERIDIAN's motion.js / kit.js).
 *
 * Pure math + a few tiny stateful helpers (retargetable tween, rolling odometer digits). It never
 * touches the Canvas by itself, so every animation built on top of it stays a pure function of
 * time — the same frame is always drawn for the same telemetry + timestamp, and no animation can
 * ever hold up a touch: controls react on the very frame the finger lands, motion only decorates.
 */
final class Fx {
    private Fx() {}

    // ------------------------------------------------------------------ easing
    static float clamp01(float v) { return v < 0f ? 0f : (v > 1f ? 1f : v); }
    static float clamp(float v, float lo, float hi) { return v < lo ? lo : (v > hi ? hi : v); }
    static float mix(float a, float b, float p) { return a + (b - a) * p; }

    /** MERIDIAN's EASE: smootherstep (C2-continuous — no velocity or acceleration kick at either end). */
    static float smooth(float t) { t = clamp01(t); return t * t * t * (t * (t * 6f - 15f) + 10f); }
    static float outCubic(float t) { t = clamp01(t); float u = 1f - t; return 1f - u * u * u; }
    static float outQuart(float t) { t = clamp01(t); float u = 1f - t; return 1f - u * u * u * u; }
    static float inCubic(float t) { t = clamp01(t); return t * t * t; }
    /** Overshoot ease for small pops (keep s <= 1.6; larger values look rubbery). */
    static float outBack(float t, float s) { t = clamp01(t); float u = t - 1f; return 1f + (s + 1f) * u * u * u + s * u * u; }
    static float frac(double v) { return (float) (v - Math.floor(v)); }

    // ------------------------------------------------------------------ timed windows
    /** Linear progress 0..1 of [start, start+lenMs]. */
    static float prog(long t, long start, int lenMs) {
        if (lenMs <= 0) return 1f;
        return clamp01((t - start) / (float) lenMs);
    }
    /** Eased progress 0..1 with the smootherstep curve. */
    static float eased(long t, long start, int lenMs) { return smooth(prog(t, start, lenMs)); }
    static boolean active(long t, long start, int lenMs) { return start > 0L && t >= start && t < start + lenMs; }
    /** One-shot burst progress: 1 when idle (so callers can draw unconditionally and multiply by 0). */
    static float burst(long t, long start, int lenMs) {
        if (start <= 0L || t <= start) return 1f;
        return clamp01((t - start) / (float) lenMs);
    }
    /** Gaussian bump centred at c with width w (heartbeat spikes, flashes). */
    static float bump(float x, float c, float w) { float d = (x - c) / w; return (float) Math.exp(-0.5f * d * d); }
    /** MERIDIAN's LIFE window: fade in [a,b], hold, fade out [c,d]; t in 0..1. */
    static float life(float t, float a, float b, float c, float d) {
        return smooth(clamp01((t - a) / (b - a))) * (1f - smooth(clamp01((t - c) / (d - c))));
    }
    /** MERIDIAN's finite pulse train: {@code count} pulses, each {@code interval} ms apart, starting at t0. */
    static float pulseTrain(long t, long t0, int interval, int count, float span) {
        long dt = t - t0;
        if (dt < 0L || interval <= 0) return 0f;
        long i = dt / interval;
        if (i >= count) return 0f;
        float p = (dt - i * interval) / span;
        if (p > 1f) return 0f;
        return smooth(clamp01(p / 0.30f)) * (1f - smooth(clamp01((p - 0.48f) / 0.52f)));
    }
    /** Deterministic pseudo-random 0..1 for ambient particles (no allocations, stable across frames). */
    static float hash(int n) { double x = Math.sin(n * 74.4317 + 119.09) * 71317.3711; return (float) (x - Math.floor(x)); }
    /** Smooth 0..1 wave with the given period in ms. */
    static float wave(long t, float periodMs, float phase) {
        // Keep the absolute epoch timestamp in double precision: casting t (~1.7e12) to float
        // before dividing by the period quantises the phase into multi-second jumps, which
        // stops slow marquees / breathing animations from advancing smoothly.
        double cycles = (double) t / (double) periodMs + (double) phase;
        return 0.5f + 0.5f * (float) Math.sin(cycles * 6.283185307179586);
    }

    // ------------------------------------------------------------------ retargetable tween
    /**
     * A scalar that glides to its newest target from wherever it currently is (MERIDIAN's Afterburner
     * idea): re-targeting mid-flight never jumps. Call {@link #set} every frame with the measured
     * value and {@link #sample} to read the animated one.
     */
    static final class Tween {
        private float from, to, value;
        private long at;
        private int dur;
        private boolean init;

        void snap(float v) { from = to = value = v; at = 0L; init = true; }
        void reset() { init = false; at = 0L; value = from = to = 0f; }
        boolean ready() { return init; }
        float target() { return to; }
        float value() { return value; }

        void set(float target, long now, int ms) {
            if (!init) { snap(target); return; }
            if (target == to) return;
            from = value;
            to = target;
            at = now;
            dur = Math.max(1, ms);
        }

        float sample(long now) {
            if (!init) return 0f;
            if (at <= 0L) { value = to; return value; }
            float p = clamp01((now - at) / (float) dur);
            value = from + (to - from) * smooth(p);
            if (p >= 1f) at = 0L;
            return value;
        }
    }

    // ------------------------------------------------------------------ rolling digits
    /**
     * Odometer state for one readout (MERIDIAN's roll()): keeps the outgoing string and the moment
     * it changed so the renderer can slide old digits out and new digits in, least-significant first.
     */
    static final class Roll {
        private final int dur;
        String cur = "", prev = "";
        private long at = 0L;

        Roll(int durMs) { dur = durMs; }

        void reset(String s) { cur = s == null ? "" : s; prev = cur; at = 0L; }

        void update(String s, long now) {
            if (s == null) s = "";
            if (!s.equals(cur)) { prev = cur; cur = s; at = now; }
        }

        float p(long now) { return at <= 0L ? 1f : clamp01((now - at) / (float) dur); }
        boolean rolling(long now) { return at > 0L && now - at < dur; }
        long at() { return at; }
    }
}