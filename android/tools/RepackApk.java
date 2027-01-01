import java.io.BufferedOutputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Enumeration;
import java.util.List;
import java.util.zip.CRC32;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;
import java.util.zip.ZipOutputStream;

/**
 * 把 base.apk 重新打一遍：塞进 android/assets 下的模型和 third_party/asr/jniLibs 下的 .so。
 * 不走 aapt2 -A，是因为 Windows 上 aapt2 会把 asset 的 zip 本地文件名写成反斜杠，
 * 真机上 AAssetManager_open 直接打不开；这里统一写成正斜杠，模型按 STORED 不压缩
 * （sherpa 的 JNI 用 AAsset_getBuffer 读，必须是未压缩的）。
 * Phase 1 (Alpha 83 rebase): .so 也按 STORED 写入，zipalign -p 4 才能按 4KB 页对齐未压缩的 native 库。
 * build-voice.ps1 在 zipalign 之前调用：java RepackApk <base.apk> <out.apk> <assetsDir> <jniLibsDir>
 */
public class RepackApk {
    public static void main(String[] args) throws Exception {
        if (args.length < 2) {
            System.err.println("usage: RepackApk <base.apk> <out.apk> [assetsDir] [jniLibsDir]");
            System.exit(2);
        }
        File base = new File(args[0]), out = new File(args[1]);
        File assetsDir = args.length > 2 && !args[2].isEmpty() ? new File(args[2]) : null;
        File jniDir = args.length > 3 && !args[3].isEmpty() ? new File(args[3]) : null;

        try (ZipFile zin = new ZipFile(base);
             ZipOutputStream zout = new ZipOutputStream(new BufferedOutputStream(new FileOutputStream(out)))) {
            Enumeration<? extends ZipEntry> en = zin.entries();
            while (en.hasMoreElements()) {
                ZipEntry e = en.nextElement();
                if (e.isDirectory()) continue;
                String name = e.getName();
                if (name.startsWith("assets/") || name.startsWith("lib/")) continue;   // 下面统一重写
                byte[] data = readAll(zin.getInputStream(e));
                writeEntry(zout, name, data, e.getMethod() == ZipEntry.STORED);
            }

            if (assetsDir != null && assetsDir.isDirectory()) {
                List<File> files = new ArrayList<>();
                collect(assetsDir, files);
                for (File f : files) {
                    String rel = assetsDir.toPath().relativize(f.toPath()).toString().replace(File.separatorChar, '/');
                    writeEntry(zout, "assets/" + rel, readAll(new FileInputStream(f)), true);
                }
            }

            if (jniDir != null && jniDir.isDirectory()) {
                File[] abis = jniDir.listFiles();
                if (abis != null) {
                    Arrays.sort(abis);
                    for (File abi : abis) {
                        if (!abi.isDirectory()) continue;
                        File[] sos = abi.listFiles();
                        if (sos == null) continue;
                        Arrays.sort(sos);
                        for (File so : sos) {
                            if (!so.getName().endsWith(".so")) continue;
                            writeEntry(zout, "lib/" + abi.getName() + "/" + so.getName(),
                                    readAll(new FileInputStream(so)), true);
                        }
                    }
                }
            }
        }
        System.out.println("RepackApk: wrote " + out.getName() + " (" + out.length() + " bytes)");
    }

    private static void collect(File dir, List<File> out) {
        File[] fs = dir.listFiles();
        if (fs == null) return;
        Arrays.sort(fs);
        for (File f : fs) {
            if (f.isDirectory()) collect(f, out);
            else out.add(f);
        }
    }

    private static byte[] readAll(InputStream in) throws IOException {
        try (InputStream i = in; ByteArrayOutputStream bo = new ByteArrayOutputStream()) {
            byte[] buf = new byte[1 << 16];
            int n;
            while ((n = i.read(buf)) > 0) bo.write(buf, 0, n);
            return bo.toByteArray();
        }
    }

    private static void writeEntry(ZipOutputStream zout, String name, byte[] data, boolean stored) throws IOException {
        ZipEntry e = new ZipEntry(name);
        if (stored) {
            e.setMethod(ZipEntry.STORED);
            e.setSize(data.length);
            e.setCompressedSize(data.length);
            CRC32 crc = new CRC32();
            crc.update(data);
            e.setCrc(crc.getValue());
        } else {
            e.setMethod(ZipEntry.DEFLATED);
        }
        zout.putNextEntry(e);
        zout.write(data);
        zout.closeEntry();
    }
}
