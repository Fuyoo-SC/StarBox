package com.fuyoo.starbox;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.app.KeyguardManager;
import android.os.PowerManager;
import android.provider.Settings;

import org.json.JSONObject;

/**
 * Android 系统通知（Android 13+ 需 POST_NOTIFICATIONS）。
 * 四个独立通知类别会出现在系统「应用通知设置」中，可分别开关，类似 QQ / 哔哩哔哩。
 *
 * 岛通知（小米超级岛 / 焦点通知）：
 *   优先按《小米澎湃OS 超级岛开发指南》在原生通知的 extras 里携带 miui.focus.param；
 *   仅当设备支持岛（persist.sys.feature.island + notification_focus_protocol>=3）、
 *   系统已授予本应用焦点通知权限、且用户在星盒设置里开启「岛通知」时才启用。
 *   任一条件不满足即自动退回普通通知。
 */
final class NotificationHelper {
    private NotificationHelper() {}

    // v2：旧版渠道的重要性等属性在系统里创建后无法升降，旧渠道曾以默认/低重要性创建导致只在通知栏静默显示；
    // 换用全新渠道 ID 以 IMPORTANCE_HIGH + 提示音 + 振动 + 锁屏公开 + 悬浮横幅重新创建。
    static final String CH_QUANTUM = "sb_quantum_interrupt_v2";
    static final String CH_MISSILE = "sb_missile_v2";
    static final String CH_HULL = "sb_hull_v2";
    static final String CH_ENTER = "sb_enter_game_v2";
    // 17.0.7：到达地点 / 资金变化两类提醒（与既有四类同规格，默认 IMPORTANCE_HIGH 弹悬浮横幅）
    static final String CH_LOCATION = "sb_location_v2";
    static final String CH_UEC = "sb_uec_v2";
    // 17.0.7：后台遥测前台服务的常驻通知（低重要性：不弹横幅不出声）
    static final String CH_BG_LINK = "sb_bg_link";

    static final int ID_QUANTUM = 8101;
    static final int ID_MISSILE = 8102;
    static final int ID_HULL = 8103;
    static final int ID_ENTER = 8104;
    static final int ID_LOCATION = 8105;
    static final int ID_UEC = 8106;
    static final int ID_BG_LINK = 8110;

    private static final String ISLAND_PIC_KEY = "miui.focus.pic_starbox";

    private static long sPermAt = 0L;
    private static boolean sPermVal = false;
    private static long sSupportAt = 0L;
    private static boolean sSupportVal = false;

    static void createChannels(Context ctx) {
        if (Build.VERSION.SDK_INT < 26) return;
        NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;
        NotificationChannel q = mkChannel(ctx, CH_QUANTUM, "跃迁中断", "飞船跃迁意外中止时提醒");
        NotificationChannel m = mkChannel(ctx, CH_MISSILE, "导弹来袭", "检测到导弹来袭时提醒");
        NotificationChannel h = mkChannel(ctx, CH_HULL, "遭受攻击", "飞船船体健康值减少时提醒");
        NotificationChannel e = mkChannel(ctx, CH_ENTER, "已进入游戏", "星盒接收到飞船遥测并进入游戏时提醒");
        NotificationChannel l = mkChannel(ctx, CH_LOCATION, "到达地点", "抵达新的地点/空间站时提醒");
        NotificationChannel u = mkChannel(ctx, CH_UEC, "资金变化", "aUEC 余额收入或支出时提醒");
        nm.createNotificationChannel(q);
        nm.createNotificationChannel(m);
        nm.createNotificationChannel(h);
        nm.createNotificationChannel(e);
        nm.createNotificationChannel(l);
        nm.createNotificationChannel(u);
        // 前台服务常驻通知：低重要性（不出声、不弹横幅），仅保住后台遥测与提醒
        NotificationChannel bg = new NotificationChannel(CH_BG_LINK, "后台遥测", NotificationManager.IMPORTANCE_LOW);
        bg.setDescription("星盒在后台保持与电脑星桥的连接时显示");
        bg.setShowBadge(false);
        nm.createNotificationChannel(bg);
    }

    private static NotificationChannel mkChannel(Context ctx, String id, String name, String desc) {
        NotificationChannel ch = new NotificationChannel(id, name, NotificationManager.IMPORTANCE_HIGH);
        ch.setDescription(desc);
        ch.enableVibration(true);
        try {
            ch.setVibrationPattern(new long[]{0L, 260L, 140L, 260L});
            ch.setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION),
                    new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION).build());
        } catch (Throwable ignored) {}
        ch.enableLights(true);
        ch.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        ch.setShowBadge(true);
        return ch;
    }

    static void invalidateCaches() { sPermAt = 0L; sSupportAt = 0L; }

    /** T13：星盒回到前台时清掉后台期间留下的系统通知（前台绝不显示系统通知）。 */
    static void cancelAll(Context ctx) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            nm.cancel(ID_QUANTUM); nm.cancel(ID_MISSILE); nm.cancel(ID_HULL); nm.cancel(ID_ENTER);
            nm.cancel(ID_LOCATION); nm.cancel(ID_UEC);
        } catch (Throwable ignored) {}
    }

    /** 设备是否具备小米超级岛能力：系统属性 persist.sys.feature.island + 焦点通知协议 >= 3。 */
    static boolean isIslandSupported(Context ctx) {
        long now = SystemClock.elapsedRealtime();
        if (sSupportAt != 0L && now - sSupportAt < 20000L) return sSupportVal;
        boolean ok = false;
        try {
            int proto = Settings.System.getInt(ctx.getContentResolver(), "notification_focus_protocol", 0);
            if (proto >= 3) {
                Class<?> c = Class.forName("android.os.SystemProperties");
                java.lang.reflect.Method m = c.getDeclaredMethod("getBoolean", String.class, boolean.class);
                Object o = m.invoke(null, "persist.sys.feature.island", false);
                ok = (o instanceof Boolean) && (Boolean) o;
            }
        } catch (Throwable ignored) {}
        sSupportAt = now; sSupportVal = ok;
        return ok;
    }

    /** 系统是否已为本应用开启焦点通知权限（content://miui.statusbar.notification.public#canShowFocus）。 */
    static boolean hasFocusPermission(Context ctx) {
        long now = SystemClock.elapsedRealtime();
        if (sPermAt != 0L && now - sPermAt < 15000L) return sPermVal;
        boolean can = false;
        try {
            Bundle extras = new Bundle();
            extras.putString("package", ctx.getPackageName());
            Bundle b = ctx.getContentResolver().call(
                    Uri.parse("content://miui.statusbar.notification.public"), "canShowFocus", null, extras);
            if (b != null) can = b.getBoolean("canShowFocus", false);
        } catch (Throwable ignored) {}
        sPermAt = now; sPermVal = can;
        return can;
    }

    private static String islandTitleFor(String channel) {
        if (CH_QUANTUM.equals(channel)) return "跃迁中断";
        if (CH_MISSILE.equals(channel)) return "导弹来袭";
        if (CH_HULL.equals(channel)) return "遭受攻击";
        if (CH_LOCATION.equals(channel)) return "到达地点";
        if (CH_UEC.equals(channel)) return "资金变化";
        return "已进入游戏";
    }

    private static String colorFor(String channel) {
        if (CH_QUANTUM.equals(channel)) return "#FF8A1F";
        if (CH_MISSILE.equals(channel)) return "#FF3B30";
        if (CH_HULL.equals(channel)) return "#FF453A";
        if (CH_LOCATION.equals(channel)) return "#4F9CFF";
        if (CH_UEC.equals(channel)) return "#FFD60A";
        return "#2ED3A0";
    }

    private static String buildIslandParam(String islandTitle, String text, String colorHex, int timeoutSec) {
        try {
            JSONObject root = new JSONObject();
            JSONObject p = new JSONObject();
            p.put("protocol", 1);
            p.put("business", "starbox");
            p.put("enableFloat", false);
            p.put("islandFirstFloat", false);
            p.put("updatable", false);
            p.put("filterWhenNoPermission", false);   // 权限被关闭时退回普通通知，不丢通知
            p.put("ticker", text);
            p.put("aodTitle", text);

            JSONObject isl = new JSONObject();
            isl.put("islandProperty", 1);
            isl.put("islandTimeout", timeoutSec);
            isl.put("highlightColor", colorHex);

            JSONObject picInfo = new JSONObject();
            picInfo.put("type", 1);
            picInfo.put("pic", ISLAND_PIC_KEY);

            JSONObject big = new JSONObject();
            JSONObject left = new JSONObject();
            left.put("type", 1);
            left.put("picInfo", picInfo);
            JSONObject ti = new JSONObject();
            ti.put("frontTitle", "星盒 StarBox");
            ti.put("title", islandTitle);
            ti.put("content", text);
            ti.put("useHighLight", false);
            left.put("textInfo", ti);
            big.put("imageTextInfoLeft", left);
            big.put("picInfo", picInfo);
            isl.put("bigIslandArea", big);

            JSONObject small = new JSONObject();
            small.put("picInfo", picInfo);
            isl.put("smallIslandArea", small);
            p.put("param_island", isl);

            JSONObject base = new JSONObject();
            base.put("title", islandTitle);
            base.put("content", text);
            base.put("colorTitle", colorHex);
            base.put("type", 2);
            p.put("baseInfo", base);

            JSONObject hint = new JSONObject();
            hint.put("type", 1);
            hint.put("title", islandTitle);
            p.put("hintInfo", hint);

            root.put("param_v2", p);
            return root.toString();
        } catch (Throwable t) {
            return null;
        }
    }

    static void notify(Context ctx, String channel, int id, String text, boolean islandEnabled) {
        try {
            NotificationManager nm = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;
            String islandTitle = islandTitleFor(channel);
            String colorHex = colorFor(channel);
            int islandTimeout = CH_ENTER.equals(channel) ? 6 : 8;
            // 17.0.6Sigma-r17：统一走标准高重要性渠道（IMPORTANCE_HIGH）确保一定弹出系统悬浮横幅；
            // 不再附带 miui.focus.param（部分 HyperOS 版本参数失配时会把整条通知吞掉/静默）
            boolean useIsland = false;

            Intent open = new Intent(ctx, MainActivity.class);
            open.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int piFlags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= 23) piFlags |= PendingIntent.FLAG_IMMUTABLE;
            PendingIntent pi = PendingIntent.getActivity(ctx, id, open, piFlags);
            Notification.Builder b;
            if (Build.VERSION.SDK_INT >= 26) {
                b = new Notification.Builder(ctx, channel);
            } else {
                b = new Notification.Builder(ctx);
                b.setPriority(Notification.PRIORITY_HIGH);
            }
            // 亮屏解锁时用 fullScreenIntent 强制触发悬浮横幅（heads-up 气泡）；锁屏时不设置，避免直接拉起界面。
            boolean unlockedScreen = false;
            try {
                PowerManager pm = (PowerManager) ctx.getSystemService(Context.POWER_SERVICE);
                KeyguardManager km = (KeyguardManager) ctx.getSystemService(Context.KEYGUARD_SERVICE);
                unlockedScreen = pm != null && km != null && pm.isInteractive() && !km.isKeyguardLocked();
            } catch (Throwable ignored) {}
            b.setSmallIcon(android.R.drawable.stat_sys_warning)
                    .setContentTitle("星盒 StarBox")
                    .setContentText(text)
                    .setStyle(new Notification.BigTextStyle().bigText(text))
                    .setCategory(Notification.CATEGORY_ALARM)
                    .setPriority(Notification.PRIORITY_MAX)
                    .setDefaults(Notification.DEFAULT_ALL)
                    .setTicker(text)
                    .setSound(RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION))
                    .setVibrate(new long[]{0L, 260L, 140L, 260L})
                    .setVisibility(Notification.VISIBILITY_PUBLIC)
                    .setAutoCancel(true)
                    .setOnlyAlertOnce(false)
                    .setWhen(System.currentTimeMillis())
                    .setShowWhen(true)
                    .setContentIntent(pi);
            // 17.0.6Sigma-r17：Android 14+ 非闹钟/通话类应用默认没有 USE_FULL_SCREEN_INTENT，
            // 未授权时附带 fullScreenIntent 在部分机型会被整条丢弃；仅在有权限时才附带，否则依靠高重要性渠道弹出悬浮横幅
            boolean canFsi = true;
            if (Build.VERSION.SDK_INT >= 34) { try { canFsi = nm.canUseFullScreenIntent(); } catch (Throwable ignored) { canFsi = false; } }
            if (unlockedScreen && canFsi) b.setFullScreenIntent(pi, true);

            String islandJson = null;
            if (useIsland) {
                islandJson = buildIslandParam(islandTitle, text, colorHex, islandTimeout);
                if (islandJson != null) {
                    Bundle pics = new Bundle();
                    pics.putParcelable(ISLAND_PIC_KEY, Icon.createWithResource(ctx, ctx.getApplicationInfo().icon));
                    Bundle extra = new Bundle();
                    extra.putBundle("miui.focus.pics", pics);
                    b.addExtras(extra);
                }
            }
            Notification n = b.build();
            if (islandJson != null) {
                if (n.extras == null) n.extras = new Bundle();
                n.extras.putString("miui.focus.param", islandJson);
            }
            nm.notify(id, n);
        } catch (Throwable richErr) {
            // r23：富通知参数（fullScreenIntent / 自定义样式等）在部分 ROM 上会抛异常导致整条通知静默丢失；
            // 失败时退回最简高优先级通知，确保至少能进入通知栏/悬浮横幅。
            try {
                NotificationManager nm2 = (NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
                if (nm2 == null) return;
                Notification.Builder fb = (Build.VERSION.SDK_INT >= 26)
                        ? new Notification.Builder(ctx, channel) : new Notification.Builder(ctx);
                fb.setSmallIcon(android.R.drawable.stat_sys_warning)
                        .setContentTitle("星盒 StarBox")
                        .setContentText(text)
                        .setAutoCancel(true)
                        .setPriority(Notification.PRIORITY_HIGH);
                nm2.notify(id, fb.build());
            } catch (Throwable ignored) {}
        }
    }
}