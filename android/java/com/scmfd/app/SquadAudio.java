package com.fuyoo.starbox;

import android.Manifest;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.*;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.util.Base64;

import org.json.JSONArray;
import org.json.JSONObject;
import java.util.*;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.TimeUnit;

/** Audio is local to a foreground, explicitly leased room. No AI or game input path. */
final class SquadAudio {
    interface Listener { void stopped(String reason); }
    /** 17.0.6-Alpha1261231_1 #14：拉到语音帧时把星桥回的 radio 快照交给界面（TX/RX/DROP 计数即时刷新）；可为空。 */
    volatile java.util.function.Consumer<JSONObject> radioSink;
    private static final int RATE=8000,FRAME=RadioMixer.BYTES, FORMAT=AudioFormat.ENCODING_PCM_16BIT;
    private static final int MIC=AudioFormat.CHANNEL_IN_MONO, OUT=AudioFormat.CHANNEL_OUT_MONO;
    private final Context app;
    private final AudioManager devices;
    private final SharedPreferences prefs;
    private final Handler main=new Handler(Looper.getMainLooper());
    private final TelemetryClient client;
    private final Listener listener;
    private volatile Run current;
    private boolean focus, closed;
    private AudioFocusRequest focusRequest;
    private final AudioManager.OnAudioFocusChangeListener changes=state->{
        if(state<=0)main.post(()->{if(current!=null)fail(current,"音频焦点已转移，请重新选择对讲模式");});
    };
    private final AudioDeviceCallback hardware=new AudioDeviceCallback(){
        @Override public void onAudioDevicesRemoved(AudioDeviceInfo[] old){
            for(AudioDeviceInfo d:old){
                if(!supported(d))continue;
                Run run=current;
                if(run!=null) {
                    AudioTrack out=run.track;AudioRecord in=run.recorder;
                    if(isSelected(d,true)||isSelected(d,false)||in!=null&&same(in.getRoutedDevice(),d)
                            ||out!=null&&same(out.getRoutedDevice(),d)||d.getType()!=AudioDeviceInfo.TYPE_BUILTIN_MIC) {
                        fail(run,"音频设备已移除，请在小队设置里重新选择");return;
                    }
                }
            }
        }
    };
    private static boolean same(AudioDeviceInfo a,AudioDeviceInfo b){return a!=null&&b!=null&&a.getId()==b.getId();}
    private static boolean supported(AudioDeviceInfo device) {
        switch(device.getType()){
            case AudioDeviceInfo.TYPE_BUILTIN_MIC:case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER:
            case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:case AudioDeviceInfo.TYPE_WIRED_HEADSET:
            case AudioDeviceInfo.TYPE_BLUETOOTH_A2DP:case AudioDeviceInfo.TYPE_BLUETOOTH_SCO:
            case AudioDeviceInfo.TYPE_USB_DEVICE:case AudioDeviceInfo.TYPE_USB_HEADSET:case AudioDeviceInfo.TYPE_USB_ACCESSORY:
            case AudioDeviceInfo.TYPE_BLE_HEADSET:case AudioDeviceInfo.TYPE_BLE_SPEAKER:
            case AudioDeviceInfo.TYPE_HEARING_AID:case AudioDeviceInfo.TYPE_LINE_ANALOG:
            case AudioDeviceInfo.TYPE_LINE_DIGITAL:return true;
            default:return false;
        }
    }
    private String key(AudioDeviceInfo d){
        if(d.getType()==AudioDeviceInfo.TYPE_BUILTIN_MIC||d.getType()==AudioDeviceInfo.TYPE_BUILTIN_SPEAKER)
            return "builtin"+d.getType();
        String address=Build.VERSION.SDK_INT>=28?d.getAddress():"";
        return d.getType()+"."+d.getProductName()+"."+(address.isEmpty()?d.getId():address);
    }
    private String label(AudioDeviceInfo d){
        switch(d.getType()){
            case AudioDeviceInfo.TYPE_BUILTIN_MIC:return "手机内置麦克风";
            case AudioDeviceInfo.TYPE_BUILTIN_SPEAKER:return "手机扬声器";
            case AudioDeviceInfo.TYPE_WIRED_HEADSET:case AudioDeviceInfo.TYPE_WIRED_HEADPHONES:return "有线耳机";
            default:return d.getProductName()+" · "+d.getId();
        }
    }
    private String pref(boolean input){return input?"input":"output";}
    private List<AudioDeviceInfo> list(boolean input){
        LinkedHashMap<String,AudioDeviceInfo> unique=new LinkedHashMap<>();
        if(devices!=null)for(AudioDeviceInfo d:devices.getDevices(input?AudioManager.GET_DEVICES_INPUTS:AudioManager.GET_DEVICES_OUTPUTS)){
            if(!supported(d)||input&&!d.isSource()||!input&&!d.isSink())continue;
            String id=key(d);if(!unique.containsKey(id))unique.put(id,d);
        }
        return new ArrayList<>(unique.values());
    }
    private boolean isSelected(AudioDeviceInfo d,boolean input){return prefs.getString(pref(input),"").equals(key(d));}
    private AudioDeviceInfo selected(boolean input){
        String chosen=prefs.getString(pref(input),"");if(chosen.isEmpty())return null;
        for(AudioDeviceInfo d:list(input))if(chosen.equals(key(d)))return d;
        throw new IllegalStateException("device removed");
    }
    void select(Context owner,boolean input,Runnable changed) {
        final List<AudioDeviceInfo> available=list(input);
        String[] labels=new String[available.size()+1];labels[0]="跟随系统默认";
        int selected=0;
        for(int i=0;i<available.size();i++){
            AudioDeviceInfo d=available.get(i);labels[i+1]=label(d);
            if(isSelected(d,input))selected=i+1;
        }
        new StarDialog.Builder(owner).title(input?"手机麦克风":"手机扬声器")
                .singleChoiceItems(labels,selected,(i)->{
                    String val=i==0?"":key(available.get(i-1));
                    if(prefs.edit().putString(pref(input),val).commit()){stop();changed.run();}
                    else listener.stopped("设备选择未保存");
                }).negative("取消",null).show();
    }
    SquadAudio(Context ctx,TelemetryClient client,Listener callback){
        app=ctx;this.client=client;listener=callback;
        devices=(AudioManager)app.getSystemService(Context.AUDIO_SERVICE);
        prefs=app.getSharedPreferences("starbox.phone.audio",Context.MODE_PRIVATE);
        if(devices!=null)devices.registerAudioDeviceCallback(hardware,main);
    }
    private AudioAttributes attributes(){
        return new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_VOICE_COMMUNICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build();
    }
    private boolean requestFocus(){
        if(focus)return true;if(devices==null)return false;
        try{
            int result;
            if(Build.VERSION.SDK_INT>=26){
                focusRequest=new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
                        .setAudioAttributes(attributes()).setOnAudioFocusChangeListener(changes,main)
                        .setWillPauseWhenDucked(true).build();
                result=devices.requestAudioFocus(focusRequest);
            }else result=devices.requestAudioFocus(changes,AudioManager.STREAM_VOICE_CALL,AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK);
            return focus=result==AudioManager.AUDIOFOCUS_REQUEST_GRANTED;
        }catch(RuntimeException denied){return false;}
    }
    private void fail(Run run,String reason) {
        if(run==null||current!=run)return;
        run.expiry=0;
        main.post(()->{if(current==run){stop();listener.stopped(reason);}});
    }
    void close(){
        closed=true;stop();
        if(devices!=null)try{devices.unregisterAudioDeviceCallback(hardware);}catch(RuntimeException ignored){}
        main.removeCallbacksAndMessages(null);
    }
    void stop(){
        Run old=current;current=null;
        if(old!=null)old.halt();
        if(focus&&devices!=null)try{
            if(Build.VERSION.SDK_INT>=26&&focusRequest!=null)devices.abandonAudioFocusRequest(focusRequest);
            else devices.abandonAudioFocus(changes);
        }catch(RuntimeException ignored){}
        focus=false;
    }
    void stopSending(){Run live=current;if(live!=null)live.silence();}
    void update(SquadState.Ui ui,long ownedLease,long expires,boolean held){
        if(closed||ui==null||ui.room==null||ui.radio==null){stop();return;}
        SquadState.Radio cfg=ui.radio;
        if(cfg.lease!=ownedLease||ownedLease<=0||!cfg.active||!"phone".equals(cfg.endpoint)||
                expires<=SystemClock.elapsedRealtime()||!client.isConnected()||ui.selfId.isEmpty()){stop();return;}
        Run live=current;
        if(live==null || live.lease!=ownedLease || !live.epoch.equals(ui.room.epoch) || !live.self.equals(ui.selfId)){
            stop();
            if(!requestFocus()){listener.stopped("音频设备忙，请检查麦克风和输出设备");return;}
            current=live=new Run(ui.room.epoch,ui.selfId,ownedLease);
        }
        live.expiry=expires;
        ArrayList<String> ids=new ArrayList<>();
        for(SquadState.Member m:ui.room.members)if(m.online&&!m.stale&&!m.id.equals(ui.selfId))ids.add(m.id);
        live.mixer.members(ids);
        for(String id:ids)live.mixer.volume(id,cfg.volume(id),cfg.muted.contains(id));
        live.mixer.master(Math.round(cfg.speakerVolume));
        // A zero gain still consumes frames. Nothing sent while muted can be replayed later.
        live.receive(cfg.speakerOn);
        boolean tx=cfg.transmitting && cfg.micOn && cfg.micVolume>0 && !cfg.stream.isEmpty()
                && ("vox".equals(cfg.mode)||"ptt".equals(cfg.mode)&&held);
        if(tx)live.transmit(cfg.stream);else live.silence();
    }
    private static Thread worker(String name,Runnable job){
        Thread t=new Thread(job,"squad-"+name);t.setDaemon(true);t.start();return t;
    }
    private static void halt(Thread t){if(t!=null)t.interrupt();}
    private final class Run {
        final String epoch,self;
        final long lease;
        final TelemetryClient.Session session;
        final RadioMixer mixer;
        volatile long expiry,rxID,txID,cursor;
        volatile String stream="";
        volatile AudioRecord recorder;
        volatile AudioTrack track;
        volatile Thread capture,upload,poll,play;
        Run(String epoch,String self,long lease) {
            this.epoch=epoch;this.self=self;this.lease=lease;session=client.activeSession();
            mixer=new RadioMixer(epoch,self);
        }
        boolean live(){
            if(current!=this||!client.active(session))return false;
            if(SystemClock.elapsedRealtime()>=expiry||app.checkSelfPermission(Manifest.permission.RECORD_AUDIO)!=PackageManager.PERMISSION_GRANTED){
                fail(this,"手机收发授权已失效");return false;
            }
            return true;
        }
        boolean speaking(long id){return txID==id&&live();}
        boolean listening(long id){return rxID==id&&live();}
        void silence(){
            if(stream.isEmpty()&&capture==null)return;
            txID++;stream="";
            AudioRecord rec=recorder;recorder=null;
            if(rec!=null)try{rec.stop();}catch(RuntimeException ignored){}
            SquadAudio.halt(capture);SquadAudio.halt(upload);capture=upload=null;
        }
        void halt(){
            expiry=0;silence();receive(false);mixer.clear();
        }
        void transmit(String asked) {
            if(stream.equals(asked)||!live())return;
            silence();stream=asked;long id=++txID;
            // Do not let a previous poll consume the first frame of the next PTT press.
            final ArrayBlockingQueue<byte[]> fifo=new ArrayBlockingQueue<>(48);
            capture=worker("record",()->record(id,fifo));
            upload=worker("upload",()->send(id,asked,fifo));
        }
        void receive(boolean active){
            if(!active) {
                if(poll==null&&play==null)return;
                rxID++;SquadAudio.halt(poll);SquadAudio.halt(play);poll=play=null;
                AudioTrack out=track;track=null;
                if(out!=null)try{out.pause();out.flush();}catch(RuntimeException ignored){}
                mixer.clear();return;
            }
            if(poll!=null||!live())return;
            long id=++rxID;
            poll=worker("poll",()->poll(id));
            play=worker("play",()->playout(id));
        }
        void record(long id,ArrayBlockingQueue<byte[]> fifo){
            AudioRecord in=null;
            try{
                if(!speaking(id))return;
                android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_AUDIO);
                int n=AudioRecord.getMinBufferSize(RATE,MIC,FORMAT);
                if(n<=0)throw new IllegalStateException();
                in=new AudioRecord(MediaRecorder.AudioSource.VOICE_COMMUNICATION,RATE,MIC,FORMAT,Math.max(n,FRAME*12));
                if(in.getState()!=AudioRecord.STATE_INITIALIZED)throw new IllegalStateException();
                AudioDeviceInfo preferred=selected(true);
                if(preferred!=null&&!in.setPreferredDevice(preferred))throw new IllegalStateException();
                recorder=in;
                if(!speaking(id))return;
                in.startRecording();
                if(in.getRecordingState()!=AudioRecord.RECORDSTATE_RECORDING)throw new IllegalStateException();
                while(speaking(id)){
                    byte[] raw=new byte[FRAME];int pos=0;
                    while(pos<FRAME&&speaking(id)){
                        int read=in.read(raw,pos,FRAME-pos,AudioRecord.READ_BLOCKING);
                        if(read<0)throw new IllegalStateException();
                        if(read==0)Thread.sleep(2);
                        pos+=read;
                    }
                    if(!speaking(id))return;
                    if(preferred!=null&&!same(preferred,in.getRoutedDevice()))throw new IllegalStateException();
                    // No gain here. The bridge applies micVolume exactly once before forwarding.
                    if(!fifo.offer(raw)){fail(this,"语音上传拥塞，已停止收音");return;}
                }
            }catch(Exception unavailable){if(speaking(id))fail(this,"麦克风不可用，请检查占用、权限和所选输入");}
            finally{
                if(recorder==in)recorder=null;
                if(in!=null){try{in.stop();}catch(RuntimeException ignored){}in.release();}
            }
        }
        void send(long id,String requested,ArrayBlockingQueue<byte[]> fifo) {
            try{
                while(speaking(id)){
                    byte[] first=fifo.poll(120,TimeUnit.MILLISECONDS);
                    if(first==null)continue;
                    JSONArray frames=new JSONArray().put(Base64.encodeToString(first,Base64.NO_WRAP));
                    byte[] next=fifo.poll(23,TimeUnit.MILLISECONDS);
                    while(next!=null&&frames.length()<32){
                        frames.put(Base64.encodeToString(next,Base64.NO_WRAP));
                        next=frames.length()<32?fifo.poll():null;
                    }
                    if(!speaking(id))return;
                    JSONObject body=new JSONObject().put("lease",lease).put("stream",requested).put("frames",frames);
                    JSONObject reply=client.exchange(session,"/api/squad/radio/tx",body,1200,()->speaking(id));
                    if(!reply.optBoolean("ok")||reply.optInt("accepted")!=frames.length()){
                        if(speaking(id))fail(this,"星桥已停止发射，请检查网络或重新按下");
                        return;
                    }
                }
            }catch(Exception unavailable){if(speaking(id))fail(this,"星桥发射连接中断，麦克风已关闭");}
        }
        void poll(long id){
            try{
                while(listening(id)){
                    long start=SystemClock.elapsedRealtime(),previous=cursor;
                    String url="/api/squad/radio/rx?after="+previous+"&lease="+lease;
                    JSONObject result=client.exchange(session,url,null,1400,()->listening(id));
                    if(!listening(id))return;
                    JSONObject radio=result.optJSONObject("radio");
                    if(!result.optBoolean("ok")||radio==null||radio.optLong("lease")!=lease||!radio.optBoolean("owned")||!epoch.equals(radio.optString("epoch"))) {
                        if("bad_request".equals(result.optString("error"))&&previous>0){cursor=0;continue;}
                        fail(this,"手机收发权已变化");return;
                    }
                    long global=result.optLong("seq",-1);
                    JSONArray frames=result.optJSONArray("frames");
                    if(global<previous||frames==null||result.optBoolean("more")&&global==previous)throw new IllegalStateException();
                    long arrival=SystemClock.elapsedRealtime();
                    for(int k=0;k<frames.length()&&listening(id);k++){
                        JSONObject frame=frames.optJSONObject(k);if(frame==null)continue;
                        long entry=frame.optLong("cursor",-1);
                        if(entry<=previous||entry>global)continue;
                        String encoded=frame.optString("pcm","");
                        if(encoded.length()!=428)continue;
                        byte[] pcm;try{pcm=Base64.decode(encoded,Base64.NO_WRAP);}catch(IllegalArgumentException bad){continue;}
                        mixer.accept(frame.optString("epoch"),frame.optString("from"),frame.optString("stream"),
                                frame.optLong("seq"),frame.optLong("at"),pcm,arrival);
                    }
                    if(!listening(id))return;
                    cursor=global;
                    if(frames.length()>0&&radioSink!=null)radioSink.accept(radio);
                    if(!result.optBoolean("more"))Thread.sleep(Math.max(1,70-(SystemClock.elapsedRealtime()-start)));
                }
            }catch(Exception unavailable){if(listening(id))fail(this,"星桥接收链路中断，已释放收发端");}
        }
        void playout(long id){
            AudioTrack output=null;
            try{
                android.os.Process.setThreadPriority(android.os.Process.THREAD_PRIORITY_AUDIO);
                if(!listening(id))return;
                int min=AudioTrack.getMinBufferSize(RATE,OUT,FORMAT);
                if(min<=0)throw new IllegalStateException();
                AudioFormat format=new AudioFormat.Builder().setSampleRate(RATE).setEncoding(FORMAT).setChannelMask(OUT).build();
                output=new AudioTrack.Builder().setAudioAttributes(attributes()).setAudioFormat(format)
                        .setBufferSizeInBytes(Math.max(min,FRAME*6)).setTransferMode(AudioTrack.MODE_STREAM).build();
                if(output.getState()!=AudioTrack.STATE_INITIALIZED)throw new IllegalStateException();
                AudioDeviceInfo preferred=selected(false);
                if(preferred!=null&&!output.setPreferredDevice(preferred))throw new IllegalStateException();
                track=output;
                if(!listening(id))return;
                output.play();
                byte[] pcm=new byte[FRAME];
                long next=SystemClock.elapsedRealtime();
                while(listening(id)){
                    long now=SystemClock.elapsedRealtime();
                    if(now<next){Thread.sleep(next-now);continue;}
                    mixer.mix(now,pcm);
                    int pos=0;
                    while(pos<pcm.length&&listening(id)){
                        int written=output.write(pcm,pos,pcm.length-pos,AudioTrack.WRITE_BLOCKING);
                        if(written<0)throw new IllegalStateException();
                        if(written==0)Thread.sleep(2);
                        pos+=written;
                    }
                    if(preferred!=null&&!same(preferred,output.getRoutedDevice()))throw new IllegalStateException();
                    next=Math.max(next+RadioMixer.INTERVAL,now-60);
                }
            }catch(Exception unavailable){if(listening(id))fail(this,"手机输出设备不可用，请重新选择扬声器");}
            finally{
                if(track==output)track=null;
                if(output!=null){try{output.pause();output.flush();}catch(RuntimeException ignored){}output.release();}
            }
        }
    }
}
