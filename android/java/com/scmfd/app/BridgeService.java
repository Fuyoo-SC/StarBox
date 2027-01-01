package com.fuyoo.starbox;

import android.app.Notification;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.IBinder;

/**
 * 17.0.7：后台遥测保活前台服务。
 *
 * 根因：星盒切到后台后进程被系统（Android 11+ App Freezer / HyperOS / ColorOS 等后台管控）在
 * 数分钟内冻结，SSE 遥测流线程全部暂停，onSnapshot 不再回调，后台系统通知（进入游戏 / 跃迁
 * 中断 / 导弹 / 受击 / 到达地点 / 资金变化）完全失效。
 *
 * 方案：已配对且连接期间把本服务 startForeground（低重要性常驻通知，不出声不弹横幅），
 * 让进程保持在「前台服务」级别不被冻结，遥测流与通知逻辑留在 MainActivity 原处不动；
 * 断开星桥时立即 stopSelf，恢复到无服务的普通状态。只在星盒处于前台时调用 start()
 * （Android 12+ 禁止从后台启动前台服务）；onPause 时刻进程仍在前台过渡窗口内，可安全启动。
 */
public class BridgeService extends Service {
    private static final String EXTRA_HOST = "host";

    @Override
    public IBinder onBind(Intent intent) { return null; }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String host = intent == null ? "" : intent.getStringExtra(EXTRA_HOST);
        try {
            Notification.Builder b = (Build.VERSION.SDK_INT >= 26)
                    ? new Notification.Builder(this, NotificationHelper.CH_BG_LINK)
                    : new Notification.Builder(this);
            b.setContentTitle("星盒 StarBox")
                    .setContentText("已连接电脑星桥 · 后台提醒保持开启" + (host == null || host.isEmpty() ? "" : "（" + host + "）"))
                    .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
                    .setOngoing(true)
                    .setShowWhen(false)
                    .setPriority(Notification.PRIORITY_LOW)
                    .setCategory(Notification.CATEGORY_SERVICE);
            Notification n = b.build();
            // targetSdk 34：前台服务必须声明类型；dataSync 对应「维持到电脑星桥的数据转发」
            if (Build.VERSION.SDK_INT >= 29) {
                startForeground(NotificationHelper.ID_BG_LINK, n,
                        android.content.pm.ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
            } else {
                startForeground(NotificationHelper.ID_BG_LINK, n);
            }
        } catch (Throwable ignored) {
            // startForeground 失败（如通知被整机禁用）时直接停掉自己，避免 ANR / 崩溃
            stopSelf();
        }
        return START_NOT_STICKY;   // 断开即停；重启后由用户重新打开星盒，不自动恢复
    }

    /** 已配对且连接期间启动保活（只应在前台调用；重复调用无副作用）。 */
    public static void start(Context ctx, String host) {
        if (ctx == null) return;
        try {
            Intent i = new Intent(ctx, BridgeService.class);
            if (host != null && !host.isEmpty()) i.putExtra(EXTRA_HOST, host);
            // startForegroundService + onStartCommand 内立即 startForeground 满足 Android 8+ 的
            // 5 秒调用要求；Android 12+ 在后台调用会抛异常，已由调用方保证仅前台调用，这里再兜底
            if (Build.VERSION.SDK_INT >= 26) ctx.startForegroundService(i);
            else ctx.startService(i);
        } catch (Throwable ignored) {
            // 从后台启动前台服务被系统拒绝：保持无服务状态，回到前台后会再补启动
        }
    }

    /** 断开星桥 / 退出星盒时停止保活并移除常驻通知。 */
    public static void stop(Context ctx) {
        if (ctx == null) return;
        try { ctx.stopService(new Intent(ctx, BridgeService.class)); } catch (Throwable ignored) {}
        try {
            android.app.NotificationManager nm =
                    (android.app.NotificationManager) ctx.getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm != null) nm.cancel(NotificationHelper.ID_BG_LINK);
        } catch (Throwable ignored) {}
    }
}