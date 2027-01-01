package com.fuyoo.starbox;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInstaller;

/** Explicit non-exported receiver for the particular session recorded before commit. */
public final class InstallReceiver extends BroadcastReceiver {
    @Override public void onReceive(Context context,Intent result) {
        InstallJournal journal=new InstallJournal(context);
        if(!journal.matches(result))return;
        int status=result.getIntExtra(PackageInstaller.EXTRA_STATUS,PackageInstaller.STATUS_FAILURE);
        switch(status) {
            case PackageInstaller.STATUS_PENDING_USER_ACTION:
                Intent prompt=result.getParcelableExtra(Intent.EXTRA_INTENT);
                if(prompt==null){journal.abandon("系统没有返回安装确认页");return;}
                journal.stage("prompt","等待系统安装确认");
                try{context.startActivity(prompt.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));}
                catch(RuntimeException blocked){journal.abandon("系统阻止打开安装确认页，已停止安装");}
                return;
            case PackageInstaller.STATUS_SUCCESS:
                journal.stage("restarting","系统已应用更新，请重新打开星盒完成启动核查");return;
            case PackageInstaller.STATUS_FAILURE_ABORTED:
                journal.stage("failed","用户取消了安装，仍使用原版本");return;
            case PackageInstaller.STATUS_FAILURE_BLOCKED:
                journal.stage("failed","系统拒绝安装，请检查应用安装权限与设备政策");return;
            case PackageInstaller.STATUS_FAILURE_STORAGE:
                journal.stage("failed","系统安装空间不足");return;
            case PackageInstaller.STATUS_FAILURE_INVALID:
            case PackageInstaller.STATUS_FAILURE_INCOMPATIBLE:
            case PackageInstaller.STATUS_FAILURE_CONFLICT:
                journal.stage("failed","安装包、系统版本或签名不兼容，未替换原版本");return;
            default:journal.stage("failed","系统未完成安装 · 状态 "+status);
        }
    }
}
