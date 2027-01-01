package com.fuyoo.starbox;

import android.content.Context;
import android.graphics.*;
import android.text.InputFilter;
import android.view.View;
import android.widget.*;
import org.json.JSONObject;
import java.util.*;

/** Room actions are bound to the room generation that was displayed at the time of the tap. */
final class SquadConsole {
    interface Host {
        SquadState.Ui ui();
        void post(String endpoint,JSONObject data);
        void map(String room,String member,String rescue);
        void message(String text);
        void audioDevice(boolean input);
    }
    private final Context context;
    private final Host host;
    private String posting="",pendingEpoch="";
    private long busyUntil;
    private StarDialog visible;

    SquadConsole(Context context,Host host){this.context=context;this.host=host;}
    private String epoch(){return host.ui().room==null?"":host.ui().room.epoch;}
    private boolean same(String key){
        if(!key.equals(epoch())){host.message("小队已变化，请重试");return false;}
        return true;
    }
    void reset(){posting=pendingEpoch="";busyUntil=0;if(visible!=null)visible.dismiss();visible=null;}
    private void show(StarDialog.Builder b){
        StarDialog d=b.create();visible=d;d.setOnDismissListener(item->{if(visible==item)visible=null;});d.show();
    }
    private static JSONObject data(Object... pairs){
        JSONObject j=new JSONObject();
        try{for(int i=0;i<pairs.length;i+=2)j.put((String)pairs[i],pairs[i+1]);}catch(Exception invalid){throw new IllegalArgumentException(invalid);}
        return j;
    }
    static String identity(SquadState.Member m){
        if(m==null)return "成员已离队";
        return m.name+"  #"+m.id.substring(Math.max(0,m.id.length()-6));
    }
    static String policy(SquadState.Radio radio) {
        if("desktop".equals(radio.strategy))return "电脑优先";
        if("remember".equals(radio.strategy))return "记住选择";
        return "自动接管";
    }
    static String endpoint(SquadState.Radio radio) {
        if("desktop".equals(radio.endpoint))return "电脑";
        if("phone".equals(radio.endpoint))return "手机";
        return "未接管";
    }
    static String connection(String value) {
        switch(value) {
            case "connected":return "已连接";
            // R9: transport label (局域网 / UDP 直连 / 云端中继) is shown next to this state; a
            // member joined over the cloud relay is connected, not still switching links.
            case "fallback":return "已连接";
            case "joining":return "正在加入";
            case "stale":return "正在重连";
            case "offline":return "已离线";
            case "failed":return "连接失败";
            default:return "未入队";
        }
    }
    void settings() {
        final SquadState.Ui ui=host.ui();final String key=epoch();
        String[] choices={
                "对讲收发端   ·   "+policy(ui.radio)+"   /   "+endpoint(ui.radio),
                "成员音量与静音   ·   仅影响自己的接收",
                "共享我的正收入   ·   "+(ui.shareIncome?"开":"关"),
                "队友语音告警   ·   "+(ui.squadVoiceAlerts?"开":"关"),
                "修改队内名称   ·   "+(ui.alias.isEmpty()?"跟随角色":ui.alias),
                "受控中继   ·   "+(ui.relay.isEmpty()?"未指定":ui.relay),
                "手机麦克风   ·   选择本机设备",
                "手机扬声器   ·   选择本机设备"};
        show(new StarDialog.Builder(context).title("小队设置  ·  "+connection(ui.connection)).items(choices,(i)->{
            if(!same(key))return;
            switch(i){
                case 0:radio();break;
                case 1:mixList();break;
                case 2:host.post("config",data("shareIncome",!ui.shareIncome));break;
                case 3:host.post("config",data("squadVoiceAlerts",!ui.squadVoiceAlerts));break;
                case 4:input("队内名称 · 留空跟随角色",ui.alias,"config","alias",32);break;
                case 5:input("受控中继 · 主机和端口，留空恢复默认",ui.relay,"relay","relay",180);break;
                case 6:case 7:host.audioDevice(i==6);break;
            }
        }).negative("关闭",null));
    }
    private void input(String title,String text,String action,String field,int max){
        String key=epoch();EditText e=new EditText(context);
        e.setSingleLine(true);e.setFilters(new InputFilter[]{new InputFilter.LengthFilter(max)});e.setText(text);e.selectAll();
        show(new StarDialog.Builder(context).title(title).view(e)
                .positive("保存",()->{if(same(key))host.post(action,data(field,e.getText().toString().trim()));})
                .negative("取消",null));
    }
    void radio(){
        final String key=epoch();
        SquadState.Radio r=host.ui().radio;
        String[] opts={
                "自动接管   ·   已授权的手机前台优先",
                "电脑优先   ·   本次可手选手机",
                "记住选择   ·   记住最后手选的设备",
                "手选本机手机",
                "手选电脑",
                "手机麦克风",
                "手机扬声器"};
        show(new StarDialog.Builder(context).title(policy(r)+"  ·  实际收发端 "+endpoint(r))
                .items(opts,(i)->{
                    if(!same(key))return;
                    if(i<3)host.post("radio",data("strategy",new String[]{"auto","desktop","remember"}[i]));
                    else if(i<5) {
                        if("auto".equals(host.ui().radio.strategy))host.message("请先切换为电脑优先或记住选择");
                        else host.post("radio",data("endpoint",i==3?"phone":"desktop"));
                    } else host.audioDevice(i==5);
                }).negative("关闭",null));
    }
    void mixList(){
        SquadState.Ui u=host.ui();
        if(u.room==null){host.message("加入小队后可调节队友音量");return;}
        ArrayList<String> names=new ArrayList<>(),ids=new ArrayList<>();
        for(SquadState.Member m:u.room.members)if(!m.id.equals(u.selfId)) {
            names.add(identity(m)+"   ·   "+(u.radio.muted.contains(m.id)?"静音":u.radio.volume(m.id)+"%"));
            ids.add(m.id);
        }
        if(names.isEmpty()){host.message("队友加入后可分别设置音量");return;}
        show(new StarDialog.Builder(context).title("队友接收音量 · 仅本机")
                .items(names.toArray(new String[0]),(i)->mix(ids.get(i))).negative("关闭",null));
    }
    void mix(String id){
        final String key=epoch();
        SquadState.Ui u=host.ui();
        if(u.room==null||u.room.member(id)==null||u.selfId.equals(id))return;
        LinearLayout box=new LinearLayout(context);box.setOrientation(LinearLayout.VERTICAL);
        box.setPadding(42,18,42,8);
        TextView name=new TextView(context);name.setTextSize(18);box.addView(name);
        SeekBar volume=new SeekBar(context);box.addView(volume);volume.setMax(200);
        volume.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){
            public void onProgressChanged(SeekBar bar,int n,boolean user){name.setText("本机接收   "+n+"%");}
            public void onStartTrackingTouch(SeekBar bar){}
            public void onStopTrackingTouch(SeekBar bar){}
        });
        volume.setProgress(u.radio.volume(id));name.setText("本机接收   "+volume.getProgress()+"%");
        CheckBox mute=new CheckBox(context);mute.setText("只静音这位队友");mute.setChecked(u.radio.muted.contains(id));box.addView(mute);
        show(new StarDialog.Builder(context).title(identity(u.room.member(id))).view(box)
                .positive("应用",()->{
                    if(same(key)&&host.ui().room.member(id)!=null)host.post("mix",data("memberId",id,"volume",volume.getProgress(),"muted",mute.isChecked()));
                }).neutral("恢复默认",()->{
                    if(same(key)&&host.ui().room.member(id)!=null)host.post("mix",data("memberId",id,"volume",100,"muted",false));
                }).negative("取消",null));
    }

    static String place(SquadState.Member m,long now){
        if(m==null||!m.online)return "已失联";
        if(m.locationAt<=0)return "位置未知";
        return (m.livePlace(now)?"":"已过期 · ")+m.place()+"  ·  "+Math.max(0,(now-m.locationAt)/1000)+" 秒前";
    }
    private static List<SquadState.Rescue> active(SquadState.Ui u) {
        ArrayList<SquadState.Rescue> result=new ArrayList<>();
        if(u.room!=null)for(SquadState.Rescue r:u.room.rescues)if(r.live(System.currentTimeMillis())&&u.room.member(r.from)!=null)result.add(r);
        return result;
    }
    static SquadState.Rescue incoming(SquadState.Ui u){
        if(u==null||u.room==null)return null;
        SquadState.Rescue accepted=null;
        for(SquadState.Rescue r:u.room.rescues) {
            if(!r.live(System.currentTimeMillis())||u.room.member(r.from)==null||r.from.equals(u.selfId))continue;
            if(!r.responders.contains(u.selfId))return r;
            accepted=r;
        }
        return accepted;
    }
    private void post(String key,String action,String id){
        if(!same(key)||key.isEmpty())return;
        if(!posting.isEmpty()&&android.os.SystemClock.elapsedRealtime()<busyUntil){host.message("正在同步求援");return;}
        posting=action;pendingEpoch=key;busyUntil=android.os.SystemClock.elapsedRealtime()+8000;
        host.post("rescue",data("epoch",key,"action",action,"id",id));
    }
    void posted(boolean ok,JSONObject json,String error){
        String key=pendingEpoch,op=posting;posting=pendingEpoch="";busyUntil=0;
        if(key.isEmpty()||!same(key))return;
        if(!ok){host.message(error);return;}
        SquadState.Rescue r=SquadState.parseRescue(json.optJSONObject("rescue"));
        switch(op) {
            case "request":host.message("已发送队内求援");break;
            case "accept":
                host.message("已登记应援 · 请在游戏内手动确认目标");
                if(r!=null&&r.live(System.currentTimeMillis()))host.map(key,r.from,r.id);
                break;
            case "cancel":host.message("已撤销求援");break;
            case "withdraw":host.message("已退出应援");break;
        }
    }
    void rescues(){
        final SquadState.Ui u=host.ui();String key=epoch();
        if(u.room==null||u.room.protocol!=2){host.message("请先连接新版小队");return;}
        List<SquadState.Rescue> list=active(u);
        ArrayList<String> entries=new ArrayList<>();boolean mine=false;
        for(SquadState.Rescue r:list) {
            SquadState.Member p=u.room.member(r.from);
            if(u.selfId.equals(r.from))mine=true;
            entries.add(identity(p)+"   ·   "+r.responders.size()+" 人应援\n"+place(p,System.currentTimeMillis()));
        }
        if(!mine)entries.add("向当前小队发起求援");
        if(entries.isEmpty()){host.message("当前没有求援事件");return;}
        show(new StarDialog.Builder(context).title("队内求援").items(entries.toArray(new String[0]),(i)->{
            if(!same(key))return;
            if(i<list.size())detail(list.get(i).id);
            else show(new StarDialog.Builder(context).title("通知当前小队求援")
                    .message("向其他队员显示求援及已知地点。只登记应援，实际抵达由队员自行确认。")
                    .positive("发出求援",()->post(key,"request",UUID.randomUUID().toString()))
                    .negative("取消",null));
        }).negative("关闭",null));
    }
    private static String support(SquadState.Member m) {
        if(m==null||!m.online||m.stale)return "失联";
        if(m.ship!=null)return "飞船  "+(!m.ship.name.isEmpty()?m.ship.name:m.ship.className);
        return m.locomotion.isEmpty()?"状态未知":"角色  "+m.locomotion;
    }
    void detail(String id) {
        String key=epoch();
        SquadState.Ui ui=host.ui();if(ui.room==null)return;
        SquadState.Rescue r=ui.room.rescue(id);long now=System.currentTimeMillis();
        if(r==null||!r.live(now)){host.message("求援已结束");return;}
        SquadState.Member sender=ui.room.member(r.from);
        boolean mine=r.from.equals(ui.selfId),responded=r.responders.contains(ui.selfId);
        StringBuilder text=new StringBuilder(place(sender,now)).append("\n").append(r.responders.size()).append(" 人登记应援 · 未确认到达");
        for(String responder:r.responders){
            SquadState.Member m=ui.room.member(responder);
            text.append("\n\n").append(identity(m)).append("  ·  ").append(support(m)).append("\n").append(place(m,now));
        }
        StarDialog.Builder dialog=new StarDialog.Builder(context).title("求援  ·  "+identity(sender))
                .message(text.toString()).positive(mine?"撤销求援":responded?"退出应援":"接受并查看地点",
                        ()->post(key,mine?"cancel":responded?"withdraw":"accept",id))
                .negative("关闭",null);
        if(!mine)dialog.neutral("查看地点",()->{if(same(key))host.map(key,r.from,r.id);});
        else if(!r.responders.isEmpty())dialog.neutral("支援者位置",()->{
            if(!same(key))return;String[] names=new String[r.responders.size()];
            for(int k=0;k<names.length;k++)names[k]=identity(ui.room.member(r.responders.get(k)));
            show(new StarDialog.Builder(context).title("应援成员").items(names,(k)->{
                if(same(key))host.map(key,r.responders.get(k),r.id);
            }).negative("关闭",null));
        });
        show(dialog);
    }
}
