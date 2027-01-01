package com.fuyoo.starbox;

/** A dwell belongs to one physical contact, control and subcell. No scheduled actions. */
final class ManualControl {
    static final int THRESHOLD = 1000;
    static boolean dangerous(String key) {
        return "v_self_destruct".equals(key) || "v_eject".equals(key)
                || "self_destruct".equals(key) || "eject".equals(key);
    }
    private String key;
    private int cell;
    private long entered;
    void clear() { key = null; cell = -1; entered = 0; }
    void enter(String id, int index, long time) {
        if (id == null || !dangerous(id)) { clear(); return; }
        if (!id.equals(key) || index != cell) {
            key = id; cell = index; entered = time;
        }
    }
    float progress(long time) {
        return key == null ? 0 : Math.max(0f, Math.min(1f, (time-entered)/(float)THRESHOLD));
    }
    int confirm(String id, int index, long time) {
        if (key == null || !key.equals(id) || cell != index) { clear(); return 0; }
        long held = time - entered;
        if (held < THRESHOLD) return 0;
        clear();
        return (int)Math.min(held,Integer.MAX_VALUE);
    }
}
