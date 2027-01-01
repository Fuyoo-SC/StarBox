package com.fuyoo.starbox;

import android.content.Context;
import android.content.pm.*;
import android.os.Build;
import android.util.Base64;
import org.json.JSONArray;
import org.json.JSONObject;

import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.*;
import java.security.spec.X509EncodedKeySpec;
import java.util.*;

/**
 * Signed metadata only. A LAN bridge may supply the same signed bytes as GitHub but cannot
 * redirect the installer, change its signing identity, or ask the user to install another app.
 */
final class UpdateChecker {
    static final String CHANNEL="test", PACKAGE="com.fuyoo.starbox", APK="StarBox.apk";
    // 语音增强自定义构建（非官方签名）：禁用官方 GitHub / 星桥在线更新与安装包下载
    static final String DISABLED="当前为语音增强构建，不支持官方在线更新，请到发布页手动更新";
    private static final String MANIFEST="starbox-update.json";
    private static final String GH="https://github.com/Fuyoo-SC/StarBox/releases/";
    private static final String API="https://api.github.com/repos/Fuyoo-SC/StarBox/releases?per_page=30";
    private static final long MAX_APK=256L*1024*1024;
    private static final Set<String> GITHUB=new HashSet<>(Arrays.asList("github.com","api.github.com",
            "objects.githubusercontent.com","release-assets.githubusercontent.com"));
    static final class Info {
        final String version,notes,digest,url;
        final long code,size;
        final TelemetryClient.Session session;
        Info(String version,long code,long size,String digest,String url,String notes,TelemetryClient.Session session){
            this.version=version;this.code=code;this.size=size;this.digest=digest;this.url=url;
            this.notes=notes;this.session=session;
        }
        String source(){return session==null?"GitHub":"已配对星桥";}
        String detail(){return source()+" · "+String.format(Locale.US,"%.1f MiB",size/1048576.0);}
    }
    static class Problem extends IOException {
        Problem(String msg){super(msg);}
    }
    interface Checked { void done(Info info,boolean newer,String reason); }
    interface Staged { void done(File file,String reason); }
    private final Context app;
    private final TelemetryClient bridge;
    UpdateChecker(Context c,TelemetryClient client){app=c.getApplicationContext();bridge=client;}
    static String error(Exception e){
        if(e instanceof Problem)return e.getMessage();
        if(e instanceof java.net.SocketTimeoutException)return "更新请求超时，请检查连接";
        if(e instanceof java.net.UnknownHostException||e instanceof java.net.ConnectException)return "更新源不可达，请检查网络";
        if(e instanceof javax.net.ssl.SSLException)return "无法核实更新源的安全连接";
        if(e instanceof org.json.JSONException || e instanceof IllegalArgumentException)return "版本或签名清单格式错误";
        if(e instanceof GeneralSecurityException || e instanceof SecurityException)return "无法验证更新签发身份或系统授权";
        if(e instanceof IOException)return "更新传输中断或文件无法读写";
        return "无法核实更新，请重试";
    }
    static boolean sameVersion(String a,String b){
        try{return ReleaseVersion.compare(a,b)==0;}catch(IllegalArgumentException invalid){return false;}
    }
    static long code(PackageInfo info){return Build.VERSION.SDK_INT>=28?info.getLongVersionCode():info.versionCode;}
    static PackageInfo installed(Context ctx)throws Exception{
        return ctx.getPackageManager().getPackageInfo(PACKAGE,flags());
    }
    static int flags(){return Build.VERSION.SDK_INT>=28?PackageManager.GET_SIGNING_CERTIFICATES:PackageManager.GET_SIGNATURES;}
    static byte[] signer(PackageInfo info)throws Problem{
        android.content.pm.Signature[] certs=Build.VERSION.SDK_INT>=28
                ?(info.signingInfo==null?null:info.signingInfo.getApkContentsSigners()):info.signatures;
        if(certs==null||certs.length!=1)throw new Problem("应用签名缺失或签发身份不唯一");
        return certs[0].toByteArray();
    }
    void check(boolean local,Checked callback){
        // 语音增强构建：不访问 GitHub / 星桥 /updates/，不读取或推荐任何官方清单
        callback.done(null,false,DISABLED);
    }
    static boolean consistentOrder(int compared,long incoming,long installed) {
        return Integer.signum(compared)==Long.compare(incoming,installed);
    }
    private Info github()throws Exception{
        JSONArray releases=new JSONArray(new String(get(API,3000000,null),StandardCharsets.UTF_8));
        String tag=selectGithubTag(releases);
        return readSigned(GH+"download/"+tag+"/",null,tag);
    }
    static String selectGithubTag(JSONArray releases)throws Exception{
        ArrayList<String> tags=new ArrayList<>();
        for(int i=0;i<releases.length();i++){
            JSONObject r=releases.optJSONObject(i);
            if(r==null||r.optBoolean("draft")||"stable".equals(CHANNEL)&&r.optBoolean("prerelease"))continue;
            String tag=r.optString("tag_name","");
            if(!tag.startsWith("v"))continue;
            try{new ReleaseVersion(tag);}catch(IllegalArgumentException skip){continue;}
            HashSet<String> names=new HashSet<>();JSONArray assets=r.optJSONArray("assets");
            if(assets!=null)for(int a=0;a<assets.length();a++)if(assets.optJSONObject(a)!=null)names.add(assets.getJSONObject(a).optString("name"));
            if(names.contains(MANIFEST)&&names.contains(MANIFEST+".sig")&&names.contains(APK))tags.add(tag);
        }
        Collections.sort(tags,(a,b)->ReleaseVersion.compare(b,a));
        if(tags.isEmpty())throw new Problem("GitHub 未提供当前渠道的签名清单及安卓附件");
        return tags.get(0);
    }
    private Info readSigned(String prefix,TelemetryClient.Session s,String tag)throws Exception{
        byte[] raw=get(prefix+MANIFEST,512000,s),sig=get(prefix+MANIFEST+".sig",4096,s);
        byte[] pem;try(InputStream in=app.getAssets().open("manifest-test-public.pem")){pem=read(in,8192);}
        Info info=verify(raw,sig,pem,s);
        if(!tag.isEmpty()&&!tag.equals("v"+info.version))throw new Problem("发布标签与签名版本不一致");
        return info;
    }
    private static long integer(JSONObject o,String key,long max)throws Problem{
        Object n=o.opt(key);
        if(!(n instanceof Integer||n instanceof Long))throw new Problem("清单数字字段缺失或无效");
        long value=((Number)n).longValue();
        if(value<=0||value>max)throw new Problem("清单数字超出支持范围");
        return value;
    }
    static Info verify(byte[] raw,byte[] signature,byte[] pem,TelemetryClient.Session session)throws Exception{
        if(raw==null||raw.length==0||raw.length>512000)throw new Problem("清单为空或过大");
        String key=new String(pem,StandardCharsets.US_ASCII).replace("-----BEGIN PUBLIC KEY-----","")
                .replace("-----END PUBLIC KEY-----","").replaceAll("\\s+","");
        PublicKey pinned=KeyFactory.getInstance("RSA").generatePublic(new X509EncodedKeySpec(Base64.decode(key,Base64.DEFAULT)));
        String detached=new String(signature,StandardCharsets.US_ASCII).trim();
        if(!detached.matches("[A-Za-z0-9+/]+={0,2}"))throw new Problem("清单签名格式错误");
        java.security.Signature verifier=java.security.Signature.getInstance("SHA256withRSA");
        verifier.initVerify(pinned);verifier.update(raw);
        if(!verifier.verify(Base64.decode(detached,Base64.DEFAULT)))throw new Problem("清单签名不可信");
        JSONObject meta=new JSONObject(new String(raw,StandardCharsets.UTF_8));
        long schema=integer(meta,"schema",1),code=integer(meta,"build",Integer.MAX_VALUE);
        if(schema!=1||!CHANNEL.equals(meta.optString("channel"))||integer(meta,"minProtocol",2)>2)throw new Problem("发布渠道或协议不适用");
        String version=meta.optString("version","");
        ReleaseVersion order=new ReleaseVersion(version);
        if(version.startsWith("v")||("stable".equals(CHANNEL)&&!order.stable()))throw new Problem("版本与渠道不符");
        JSONArray files=meta.optJSONArray("artifacts");
        if(files==null)throw new Problem("签名清单缺少附件");
        Set<String> names=new HashSet<>();Info info=null;
        for(int i=0;i<files.length();i++){
            JSONObject part=files.getJSONObject(i);
            String name=part.optString("name",""),url=part.optString("url",""),hash=part.optString("sha256","");
            long length=integer(part,"size",Integer.MAX_VALUE);
            if(!name.matches("[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,96}")||!names.add(name.toLowerCase(Locale.ROOT))
                    ||!url.equals(GH+"download/v"+version+"/"+name)||!hash.matches("[0-9a-f]{64}"))
                throw new Problem("附件来源、名称或摘要无效");
            if(APK.equals(name)){
                // Older, still-signed test manifests identified Android by package and version code only.
                if ((part.has("product") || part.has("target")) &&
                        (!"StarBox".equals(part.opt("product")) || !"Android".equals(part.opt("target"))))
                    throw new Problem("附件目标产品或平台不符");
                if(!PACKAGE.equals(part.optString("packageName"))||code!=integer(part,"versionCode",Integer.MAX_VALUE)||length>MAX_APK)
                    throw new Problem("安卓附件包名、版本码或大小不适用");
                info=new Info(version,code,length,hash,url,meta.optString("notes",""),session);
            }
        }
        if(info==null)throw new Problem("清单没有安卓安装包");return info;
    }
    private HttpURLConnection open(String address,TelemetryClient.Session local)throws Exception{
        URL next=new URL(address);
        for(int hops=0;hops<5;hops++){
            if(local!=null){
                if(!bridge.active(local)||!"http".equals(next.getProtocol())||!local.host.equals(next.getAuthority())
                        ||!next.getPath().matches("/updates/(starbox-update\\.json(\\.sig)?|StarBox\\.apk)")||next.getQuery()!=null)
                    throw new Problem("星桥地址或授权已变化，请重新检查");
            } else if(!"https".equals(next.getProtocol()) || next.getUserInfo()!=null || next.getPort()!=-1&&next.getPort()!=443 ||
                    !GITHUB.contains(next.getHost().toLowerCase(Locale.ROOT)))throw new Problem("不受信任的更新地址");
            HttpURLConnection c=(HttpURLConnection)next.openConnection();
            c.setInstanceFollowRedirects(false);c.setUseCaches(false);
            c.setConnectTimeout(5000);c.setReadTimeout(12000);
            c.setRequestProperty("User-Agent","StarBox-Android/"+BuildInfo.VERSION);c.setRequestProperty("Accept-Encoding","identity");
            if(local!=null)c.setRequestProperty("Authorization","Bearer "+local.token);
            try{
                int result=c.getResponseCode();
                if(result==200)return c;
                if(result>=300&&result<400&&local==null&&c.getHeaderField("Location")!=null){
                    next=new URL(next,c.getHeaderField("Location"));c.disconnect();continue;
                }
                if(result==429||result==403)throw new Problem("更新源限流或拒绝请求，请稍后再试");
                if(result==401)throw new Problem("请先在电脑重新批准配对");
                if(result==404||result==503)throw new Problem(local==null?"发布附件缺失":"星桥更新文件缺失或校验失败");
                throw new Problem("更新源响应异常 · HTTP "+result);
            }catch(Exception bad){c.disconnect();throw bad;}
        }
        throw new Problem("更新重定向过多");
    }
    private byte[] get(String address,int limit,TelemetryClient.Session s)throws Exception{
        HttpURLConnection c=open(address,s);
        try(InputStream in=c.getInputStream()){return read(in,limit);}finally{c.disconnect();}
    }
    private static byte[] read(InputStream in,int limit)throws Exception{
        ByteArrayOutputStream buffer=new ByteArrayOutputStream();byte[] bytes=new byte[16384];int n;
        while((n=in.read(bytes))!=-1){if(n+buffer.size()>limit)throw new Problem("更新响应过大");buffer.write(bytes,0,n);}
        return buffer.toByteArray();
    }
    static String hex(byte[] digest){
        char[] out=new char[digest.length*2];String alphabet="0123456789abcdef";
        for(int i=0;i<digest.length;i++){out[2*i]=alphabet.charAt((digest[i]&255)>>>4);out[2*i+1]=alphabet.charAt(digest[i]&15);}
        return new String(out);
    }
    static String digest(InputStream input,OutputStream output,long length)throws Exception{
        MessageDigest md=MessageDigest.getInstance("SHA-256");
        byte[] b=new byte[65536];long total=0;int size;
        while((size=input.read(b))!=-1){
            total+=size;if(total>length)throw new Problem("安装包长度超出签名清单");
            md.update(b,0,size);if(output!=null)output.write(b,0,size);
        }
        if(total!=length)throw new Problem("安装包下载不完整");return hex(md.digest());
    }
    static void digest(InputStream input,OutputStream dest,Info info)throws Exception{
        if(!info.digest.equals(digest(input,dest,info.size)))throw new Problem("安装包摘要与签名清单不符");
    }
    static void verifyArchive(Context ctx,File apk,Info info)throws Exception{
        if(apk.length()!=info.size)throw new Problem("暂存安装包长度不一致");
        try(InputStream in=new FileInputStream(apk)){digest(in,null,info);}
        PackageInfo own=installed(ctx),next=ctx.getPackageManager().getPackageArchiveInfo(apk.getAbsolutePath(),flags());
        if(next==null||!PACKAGE.equals(next.packageName))throw new Problem("安装包损坏或目标包名错误");
        if(code(next)!=info.code||!info.version.equals(next.versionName)||code(own)>=code(next)||ReleaseVersion.compare(next.versionName,own.versionName)<=0)
            throw new Problem("安装包版本不符或版本码没有递增");
        if(!MessageDigest.isEqual(signer(next),signer(own)))throw new Problem("安装包签发身份不连续，已拒绝");
    }
    void download(Info info,Staged done){
        // 语音增强构建：禁止下载 / 暂存 / 安装官方安装包
        done.done(null,DISABLED);
    }
}
