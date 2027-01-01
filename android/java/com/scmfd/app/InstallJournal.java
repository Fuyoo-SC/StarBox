package com.fuyoo.starbox;

import android.app.PendingIntent;
import android.content.*;
import android.content.pm.*;
import android.net.Uri;
import android.os.Build;
import org.json.JSONObject;

import java.io.*;
import java.security.MessageDigest;
import java.util.*;

/** Private recovery record. Never snapshots a device grant, session, room, invitation or API key. */
final class InstallJournal {
    static final String STORE="starbox.install.v1";
    static final long TIMEOUT=180000L;
    private final Context app;
    private final SharedPreferences log;
    private static final Map<String,List<String>> ALLOW=new LinkedHashMap<>();
    static {
        ALLOW.put("scmfd",Arrays.asList("slots_ship","slots_player","slots_vitals","cust_macros","fav_emotes","catalog_order",
                "emote_order","page","lang","theme_follow","theme_key","player_theme_key","island_notify","squad_voice_alerts",
                "key_sound","key_haptic","key_haptic_str","key_volume","key_sound_source","key_custom_path","key_custom_name",
                "notifications_prompted","tut_v1_done","tip_1706","macro_warn_ack"));
        ALLOW.put("starbox.phone.audio",Arrays.asList("input","output"));
        ALLOW.put("starbox.nav",Collections.singletonList("marks"));
    }
    InstallJournal(Context ctx){app=ctx.getApplicationContext();log=app.getSharedPreferences(STORE,Context.MODE_PRIVATE);}
    // A user-action confirmation cannot survive a system reboot. Only check this
    // after reading the actual installed version, which may already have advanced.
    private int bootCount(){
        try{return android.provider.Settings.Global.getInt(app.getContentResolver(),"boot_count",-1);}
        catch(RuntimeException inaccessible){return -1;}
    }
    private PackageInstaller installer(){return app.getPackageManager().getPackageInstaller();}
    String phase(){return log.getString("stage","");}
    String summary(){return log.getString("summary","");}
    int session(){return log.getInt("session",-1);}
    boolean busy(){String s=phase();return "writing".equals(s)||"submitted".equals(s)||"prompt".equals(s)||"restarting".equals(s);}
    boolean waiting(){return "readback".equals(phase());}
    private String backup()throws Exception{
        JSONObject all=new JSONObject();
        for(Map.Entry<String,List<String>> group:ALLOW.entrySet()){
            JSONObject safe=new JSONObject();Map<String,?> data=app.getSharedPreferences(group.getKey(),0).getAll();
            for(String key:group.getValue()){
                Object item=data.get(key);
                if(item instanceof Boolean||item instanceof String||item instanceof Integer)safe.put(key,item);
            }
            all.put(group.getKey(),safe);
        }
        return all.toString();
    }
    private boolean restore()throws Exception{
        JSONObject all=new JSONObject(log.getString("compatible","{}"));
        for(Map.Entry<String,List<String>> group:ALLOW.entrySet()){
            JSONObject saved=all.optJSONObject(group.getKey());if(saved==null)continue;
            SharedPreferences prefs=app.getSharedPreferences(group.getKey(),0);
            SharedPreferences.Editor ed=prefs.edit();
            for(String key:group.getValue()){
                if(prefs.contains(key))continue;
                Object item=saved.opt(key);
                if(item instanceof String)ed.putString(key,(String)item);
                else if(item instanceof Boolean)ed.putBoolean(key,(Boolean)item);
                else if(item instanceof Integer)ed.putInt(key,(Integer)item);
            }
            if(!ed.commit())return false;
        }
        return true;
    }
    void stage(String state,String desc){
        log.edit().putString("stage",state).putString("summary",desc).commit();
    }
    void abandon(String reason){
        int id=session();
        if(id>=0)try{installer().abandonSession(id);}catch(Exception ignored){}
        stage("failed",reason);
    }
    boolean matches(Intent result) {
        return result!=null&&busy()&&result.getIntExtra(PackageInstaller.EXTRA_SESSION_ID,-2)==session()
                && result.getData()!=null&&result.getData().toString().equals(log.getString("ticket",""));
    }
    void note(String reason){if(!busy())stage("failed",reason);}
    boolean permission(){return Build.VERSION.SDK_INT<26||app.getPackageManager().canRequestPackageInstalls();}
    interface Guard {boolean valid();}
    void commit(UpdateChecker.Info info,File file,Guard guard)throws Exception{
        if(!guard.valid()||!permission())throw new UpdateChecker.Problem("安装权限或设备授权失效，已停止");
        UpdateChecker.verifyArchive(app,file,info);
        PackageInstaller.SessionParams params=new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(UpdateChecker.PACKAGE);params.setSize(info.size);
        if(Build.VERSION.SDK_INT>=31)params.setRequireUserAction(PackageInstaller.SessionParams.USER_ACTION_REQUIRED);
        final int id=installer().createSession(params);
        boolean submitted=false;
        try(PackageInstaller.Session s=installer().openSession(id)){
            String uri="starbox-install://result/"+UUID.randomUUID();
            String signer=UpdateChecker.hex(MessageDigest.getInstance("SHA-256").digest(UpdateChecker.signer(UpdateChecker.installed(app))));
            if(!log.edit().clear().putString("compatible",backup()).putString("ticket",uri).putString("stage","writing")
                    .putString("summary","正在将已核实的安装包交给系统").putString("digest",info.digest).putLong("size",info.size)
                    .putInt("boot",bootCount()).putLong("code",info.code).putString("version",info.version).putInt("session",id)
                    .putString("signer",signer).putLong("at",System.currentTimeMillis()).commit())
                throw new UpdateChecker.Problem("更新状态和设置备份未能保存");
            try(InputStream input=new FileInputStream(file);OutputStream dst=s.openWrite("base.apk",0,info.size)){
                UpdateChecker.digest(input,dst,info);s.fsync(dst);
            }
            // Reread the package installer's private buffer. No URI reopen or second network download.
            try(InputStream input=s.openRead("base.apk")){UpdateChecker.digest(input,null,info);}
            if(!guard.valid()||!permission())throw new UpdateChecker.Problem("授权已变化，未提交安装");
            Intent callback=new Intent(app,InstallReceiver.class).setData(Uri.parse(uri))
                    .setAction(UpdateChecker.PACKAGE+".PACKAGE_RESULT").setPackage(UpdateChecker.PACKAGE);
            int flags=PendingIntent.FLAG_UPDATE_CURRENT;
            if(Build.VERSION.SDK_INT>=31)flags|=PendingIntent.FLAG_MUTABLE;
            PendingIntent result=PendingIntent.getBroadcast(app,id,callback,flags);
            if(!log.edit().putString("stage","submitted").putString("summary","已请求系统安装，等待用户选择").commit())
                throw new UpdateChecker.Problem("未能记录安装会话");
            s.commit(result.getIntentSender());submitted=true;
        } finally {
            if(!submitted)try{installer().abandonSession(id);}catch(Exception ignored){}
        }
    }
    // Called before loading the preferences that drive the cockpit. Never resubmit an old session.
    void coldStart(){
        File[] files=new File(app.getNoBackupFilesDir(),"staged").listFiles();
        if(files!=null)for(File f:files)if(f.getName().matches("candidate-[0-9]+\\.apk"))f.delete();
        long requested=log.getLong("code",-1);
        if(requested<=0||"verified".equals(phase()))return;
        try{
            PackageInfo current=UpdateChecker.installed(app);
            long installed=UpdateChecker.code(current);
            if(installed<requested){
                if("writing".equals(phase()))abandon("安装准备被中断，保留原版本");
                else {
                    int previous=log.getInt("boot",-1),currentBoot=bootCount();
                    if(busy()&&previous>=0&&currentBoot>=0&&previous!=currentBoot)
                        abandon("系统重启中断安装，保留原版本");
                    else reconcile();
                }
                return;
            }
            String actual=UpdateChecker.hex(MessageDigest.getInstance("SHA-256").digest(UpdateChecker.signer(current)));
            if(!actual.equals(log.getString("signer","")))throw new UpdateChecker.Problem("实际安装身份变化，未恢复配置");
            if(!BuildInfo.VERSION.equals(current.versionName))throw new UpdateChecker.Problem("应用资源未与当前安装版本同步");
            if(installed==requested){
                if(!current.versionName.equals(log.getString("version","")))throw new UpdateChecker.Problem("实际版本不符");
                try(InputStream in=new FileInputStream(current.applicationInfo.sourceDir)){
                    String digest=UpdateChecker.digest(in,null,log.getLong("size",0));
                    if(!digest.equals(log.getString("digest","")))throw new UpdateChecker.Problem("已安装的基础包与签名清单不一致");
                }
            }
            if(!restore())throw new UpdateChecker.Problem("兼容设置未能恢复");
            stage("readback",(installed==requested?"已核实安装 ":"同签名修复版 ")+current.versionName+" · 等待星桥只读遥测");
        }catch(Exception failed){stage("repair","启动核查未通过 · "+UpdateChecker.error(failed)+" · 请使用同签更高码修复包");}
    }
    void readback(){
        if(waiting())log.edit().remove("compatible").remove("ticket").putString("stage","verified")
                .putString("summary","安装已核实 · "+BuildInfo.VERSION+" · 兼容设置、星桥授权与只读遥测已核对").commit();
    }
    void reconcile(){
        if(!busy())return;
        long elapsed=System.currentTimeMillis()-log.getLong("at",0);
        if(elapsed<0||elapsed>TIMEOUT){abandon("系统安装已超时，未自动重试");return;}
        if(elapsed<3000||"writing".equals(phase()))return;
        try{
            if(installer().getSessionInfo(session())==null){
                if(UpdateChecker.code(UpdateChecker.installed(app))>=log.getLong("code",Long.MAX_VALUE))
                    stage("restarting","系统已应用更新，请重新打开星盒核对版本");
                else stage("failed","安装被取消或中断，仍在使用原版本");
            }
        }catch(Exception missing){stage("failed","无法读取安装结果，请重新打开星盒核对版本");}
    }
}
