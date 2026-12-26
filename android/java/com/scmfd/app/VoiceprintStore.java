package com.fuyoo.starbox;

import android.content.Context;

import java.io.DataInputStream;
import java.io.DataOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;

/** 本地声纹向量存 App 私有目录 voiceprint.bin（不联网、不上传）。 */
final class VoiceprintStore {
    private static final int MAGIC = 0x53564250; // "SVBP"
    private static final int VERSION = 1;
    private static final String FILE = "voiceprint.bin";

    private VoiceprintStore() {}

    private static File file(Context c) { return new File(c.getFilesDir(), FILE); }

    static boolean exists(Context c) {
        try { return file(c).isFile() && file(c).length() > 24; } catch (Throwable t) { return false; }
    }

    static long updatedAt(Context c) {
        try { return file(c).lastModified(); } catch (Throwable t) { return 0L; }
    }

    static void save(Context c, float[] emb, int dim, String model) throws Exception {
        if (emb == null || emb.length == 0) throw new IllegalArgumentException("empty embedding");
        File f = file(c);
        File tmp = new File(c.getFilesDir(), FILE + ".tmp");
        DataOutputStream out = new DataOutputStream(new FileOutputStream(tmp));
        try {
            out.writeInt(MAGIC);
            out.writeInt(VERSION);
            out.writeInt(dim > 0 ? dim : emb.length);
            out.writeUTF(model == null ? "campplus" : model);
            out.writeLong(System.currentTimeMillis());
            out.writeInt(emb.length);
            for (float x : emb) out.writeFloat(x);
            out.flush();
        } finally {
            out.close();
        }
        if (f.exists() && !f.delete()) { /* rename 会覆盖 */ }
        if (!tmp.renameTo(f)) throw new java.io.IOException("save voiceprint failed");
    }

    static float[] load(Context c) {
        File f = file(c);
        if (!f.isFile()) return null;
        DataInputStream in = null;
        try {
            in = new DataInputStream(new FileInputStream(f));
            if (in.readInt() != MAGIC) return null;
            if (in.readInt() != VERSION) return null;
            int dim = in.readInt();
            in.readUTF();
            in.readLong();
            int n = in.readInt();
            if (n <= 0 || n > 4096 || (dim > 0 && n != dim)) return null;
            float[] e = new float[n];
            for (int i = 0; i < n; i++) e[i] = in.readFloat();
            return e;
        } catch (Throwable t) {
            return null;
        } finally {
            if (in != null) { try { in.close(); } catch (Throwable ignored) {} }
        }
    }

    static void delete(Context c) {
        try { file(c).delete(); } catch (Throwable ignored) {}
        try { new File(c.getFilesDir(), FILE + ".tmp").delete(); } catch (Throwable ignored) {}
    }
}
