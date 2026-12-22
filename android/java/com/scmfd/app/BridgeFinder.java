package com.fuyoo.starbox;

import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.URL;
import java.security.MessageDigest;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Comparator;
import java.util.Enumeration;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import javax.crypto.Mac;
import javax.crypto.spec.SecretKeySpec;

/**
 * Finds the PC bridge on the local network.
 *
 * The bridge address is not fixed: on the PC's mobile hotspot it is 192.168.137.1, on the shared
 * Wi-Fi it is whatever the router handed the PC (e.g. 192.168.31.13), and it changes again when the
 * PC moves to another network. Instead of relying on a hard-coded host, the app probes
 *   1. the host that is currently configured,
 *   2. the usual hotspot address,
 *   3. every address of the /24 subnets the phone itself is attached to,
 * and keeps whatever answers {@code GET /api/status} like the bridge (JSON with version / status / urls).
 * The callback runs on a background thread — post it to the main thread yourself.
 */
public class BridgeFinder {
    public interface Cb {
        void found(List<String> hosts);
    }

    private static final int PORT = 8787;
    private static final int THREADS = 48;
    private static final int MAX_CANDIDATES = 700;
    private static final SecureRandom RNG = new SecureRandom();

    /** Probe {@code host} ("ip:port") — true when it answers like the SC-MFD bridge. */
    public static boolean isBridge(String host) {
        HttpURLConnection c = null;
        try {
            URL u = new URL("http://" + host + "/api/status");
            c = (HttpURLConnection) u.openConnection();
            c.setConnectTimeout(700);
            c.setReadTimeout(1200);
            c.setUseCaches(false);
            if (c.getResponseCode() != 200) return false;
            BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String l;
            while ((l = r.readLine()) != null) sb.append(l);
            JSONObject j = new JSONObject(sb.toString());
            return j.has("version") && j.has("status") && j.has("urls");
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /**
     * Ask {@code host} to prove it holds {@code token}: the bridge answers GET /api/hello with
     * HMAC-SHA256(token, nonce). Only the real bridge can, and the token never leaves the phone —
     * a fake server on the LAN can mimic /api/status but cannot pass this check.
     */
    public static boolean proves(String host, String token) {
        if (token == null || token.isEmpty()) return false;
        HttpURLConnection c = null;
        try {
            byte[] rnd = new byte[16];
            RNG.nextBytes(rnd);
            StringBuilder nonce = new StringBuilder();
            for (byte b : rnd) nonce.append(String.format(java.util.Locale.ROOT, "%02x", b & 0xff));
            URL u = new URL("http://" + host + "/api/hello?nonce=" + nonce);
            c = (HttpURLConnection) u.openConnection();
            c.setConnectTimeout(900);
            c.setReadTimeout(1500);
            c.setUseCaches(false);
            if (c.getResponseCode() != 200) return false;
            BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String l;
            while ((l = r.readLine()) != null) sb.append(l);
            JSONObject j = new JSONObject(sb.toString());
            if (!"starbox".equals(j.optString("mfd", ""))) return false;
            String proof = j.optString("proof", "");
            String expect = hmacHex(token, nonce.toString());
            return MessageDigest.isEqual(proof.getBytes("UTF-8"), expect.getBytes("UTF-8"));
        } catch (Exception e) {
            return false;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    /** Exchange the six-digit pairing code for the bridge's long-lived device token; null on refusal. */
    public static String pair(String host, String code) {
        if (code == null || code.isEmpty()) return null;
        HttpURLConnection c = null;
        try {
            URL u = new URL("http://" + host + "/api/pair");
            c = (HttpURLConnection) u.openConnection();
            c.setConnectTimeout(1200);
            c.setReadTimeout(2000);
            c.setUseCaches(false);
            c.setRequestMethod("POST");
            c.setDoOutput(true);
            c.setRequestProperty("Content-Type", "application/json");
            byte[] body = ("{\"code\":\"" + code.replace("\"", "") + "\"}").getBytes("UTF-8");
            OutputStream os = c.getOutputStream();
            os.write(body);
            os.flush();
            os.close();
            if (c.getResponseCode() != 200) return null;
            BufferedReader r = new BufferedReader(new InputStreamReader(c.getInputStream(), "UTF-8"));
            StringBuilder sb = new StringBuilder();
            String l;
            while ((l = r.readLine()) != null) sb.append(l);
            JSONObject j = new JSONObject(sb.toString());
            if (!j.optBoolean("ok", false)) return null;
            String t = j.optString("token", "").trim();
            return t.isEmpty() ? null : t;
        } catch (Exception e) {
            return null;
        } finally {
            if (c != null) c.disconnect();
        }
    }

    private static String hmacHex(String key, String msg) throws Exception {
        Mac mac = Mac.getInstance("HmacSHA256");
        mac.init(new SecretKeySpec(key.getBytes("UTF-8"), "HmacSHA256"));
        byte[] out = mac.doFinal(msg.getBytes("UTF-8"));
        StringBuilder sb = new StringBuilder(out.length * 2);
        for (byte b : out) sb.append(String.format("%02x", b & 0xff));
        return sb.toString();
    }

    /** All hosts worth probing: the current one, the hotspot address and the phone's own subnets. */
    public static List<String> candidates(String currentHost) {
        Set<String> out = new LinkedHashSet<>();
        if (currentHost != null && !currentHost.trim().isEmpty()) out.add(currentHost.trim());
        out.add("192.168.137.1:" + PORT);          // PC mobile hotspot
        try {
            List<NetworkInterface> ifs = Collections.list(NetworkInterface.getNetworkInterfaces());
            // Wi-Fi / tethering first, cellular & VPN last: the bridge is never on mobile data and
            // those subnets would otherwise eat the scan window.
            Collections.sort(ifs, new Comparator<NetworkInterface>() {
                @Override public int compare(NetworkInterface a, NetworkInterface b) {
                    return rank(a) - rank(b);
                }
            });
            for (NetworkInterface ni : ifs) {
                if (!ni.isUp() || ni.isLoopback() || ni.isVirtual()) continue;
                if (rank(ni) >= 3) continue;
                for (Enumeration<InetAddress> addrs = ni.getInetAddresses(); addrs.hasMoreElements(); ) {
                    InetAddress a = addrs.nextElement();
                    if (!(a instanceof Inet4Address) || a.isLoopbackAddress()) continue;
                    String ip = a.getHostAddress();
                    int dot = ip.lastIndexOf('.');
                    if (dot <= 0) continue;
                    String prefix = ip.substring(0, dot + 1);
                    for (int i = 1; i <= 254 && out.size() < MAX_CANDIDATES; i++) {
                        String cand = prefix + i + ":" + PORT;
                        if (!cand.startsWith(ip + ":")) out.add(cand);
                    }
                }
            }
        } catch (Exception ignored) { /* fall back to the fixed candidates */ }
        return new ArrayList<>(out);
    }

    private static int rank(NetworkInterface ni) {
        String n = ni == null || ni.getName() == null ? "" : ni.getName().toLowerCase();
        if (n.startsWith("wlan") || n.startsWith("wifi") || n.startsWith("swlan") || n.startsWith("ap")) return 0;
        if (n.startsWith("rndis") || n.startsWith("usb") || n.startsWith("eth")) return 1;
        if (n.startsWith("rmnet") || n.startsWith("ccmni") || n.startsWith("pdp") || n.startsWith("tun")
                || n.startsWith("ppp") || n.startsWith("dummy") || n.startsWith("v4-") || n.startsWith("clat")) return 3;
        return 2;
    }

    /**
     * Probe every candidate in parallel and report the hosts that answered (the currently configured
     * host first when it is among them).
     */
    public static void find(final String currentHost, final Cb cb) {
        final ExecutorService pool = Executors.newFixedThreadPool(THREADS);
        final Set<String> found = Collections.synchronizedSet(new LinkedHashSet<String>());
        List<String> cands = candidates(currentHost);
        for (final String h : cands) {
            pool.execute(new Runnable() {
                @Override public void run() {
                    if (isBridge(h)) found.add(h);
                }
            });
        }
        pool.shutdown();
        Thread watcher = new Thread(new Runnable() {
            @Override public void run() {
                try { pool.awaitTermination(12, TimeUnit.SECONDS); } catch (InterruptedException ignored) {}
                pool.shutdownNow();
                List<String> out = new ArrayList<>();
                String cur = currentHost == null ? "" : currentHost.trim();
                if (!cur.isEmpty() && found.contains(cur)) out.add(cur);
                List<String> rest = new ArrayList<>(found);
                Collections.sort(rest);
                for (String h : rest) if (!out.contains(h)) out.add(h);
                cb.found(out);
            }
        }, "sc-mfd-finder");
        watcher.setDaemon(true);
        watcher.start();
    }
}
