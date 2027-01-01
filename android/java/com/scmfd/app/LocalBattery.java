package com.fuyoo.starbox;

/** Local-only display value. Never included in bridge, diagnostics or room messages. */
final class LocalBattery {
    final int percent;
    final boolean charging, full;
    static final LocalBattery UNKNOWN = new LocalBattery(-1,false,false);
    private LocalBattery(int percent, boolean charging, boolean full) {
        this.percent=percent; this.charging=charging; this.full=full;
    }
    static LocalBattery of(int level,int scale,boolean present,boolean charging,boolean full) {
        if (!present || level < 0 || scale <= 0 || level > scale) return UNKNOWN;
        int value = (int)Math.round(level * 100.0 / scale);
        return new LocalBattery(value,charging && !full,full);
    }
}
