'use strict';
// Retain the last valid travelling sample. A later cooldown alone has no arrival semantics.
const crypto=require('node:crypto');
// 17.0.6-Alpha1261230_8 T14：跃迁线 —— 出发/目的端点解析与前两次跃迁历史（locations.json 米制 xyz）。
const {placePoint,destPoint}=require('./map-locator');
function nonnegative(v){return typeof v==='number'&&Number.isFinite(v)&&v>=0?v:null;}
// 17.0.6-Alpha1261231_2 #12：到达 / 中断判定口径（用户：只有跃迁中途被打断才算「跃迁中止」）。
const INTERRUPT_MIN_MS=5000;      // 跃迁开始后 5 秒内退出 TRAVELING（起步抖动、对准回落）不报中断
const ARRIVE_ETA_S=15;            // 最后一个有效采样的 ETA ≤ 15s → 正常到达
const ARRIVE_DIST_MIN_M=50000;    // 剩余距离 ≤ max(全程 2%, 50km) → 正常到达
const ARRIVE_DIST_RATIO=0.02;
const STOP_KEEP_MS=15*60*1000;    // 中断点位置最多保留 15 分钟供星图定位
function clamp01(v){return v<0?0:v>1?1:v;}
class JumpState {
  constructor(){this.travel=null;this.event=null;this.routeFrom=null;this.routeTo=null;this.history=[];this.stop=null;}
  // 遥测断线/换船只清瞬态；跃迁端点与历史保留到下一次跃迁开始，星桥重启（进程重建）才整体清空。
  reset(){this.travel=null;this.event=null;}
  /** TRAVELING 结束时的结算：arrived / interrupted / unknown（起步阶段退出，不报中断）。 */
  endKind(prev,frame){
    if(prev.confident)return 'arrived';
    // 层级已经解析到目的地（跨星系跃迁的目的地 = 星系根）→ 到达
    try{if(this.routeTo){const p=placePoint(frame);if(p&&p.id===this.routeTo.id)return 'arrived';}}catch(_){}
    if(prev.eta!=null&&prev.eta<=ARRIVE_ETA_S)return 'arrived';
    if(prev.dist!=null&&(prev.dist<=ARRIVE_DIST_MIN_M||(prev.dist0>0&&prev.dist<=prev.dist0*ARRIVE_DIST_RATIO)))return 'arrived';
    if(prev.startedAt!=null&&prev.at-prev.startedAt<INTERRUPT_MIN_MS)return 'unknown';
    return 'interrupted';
  }
  step(frame,now=Date.now()){
    const v=frame?.vehicle?.state,a=frame?.actor?.state,q=v?.quantumTravel;
    const ship=v?.className||v?.name;
    if(!ship||a?.locomotion!=='ACTOR_LOCOMOTION_STATE_SEATED'||!q?.state||/UNSPECIFIED$/.test(q.state)||
       (frame.game&&frame.game.state!=='GAME_STATE_IN_GAME')){
      this.reset();return null;
    }
    const ctx=JSON.stringify([ship,a.seatName,a.crewRole,a.playerName,frame.game?.debug?.shardId]);
    if((this.travel&&(this.travel.ctx!==ctx||now<this.travel.at||now-this.travel.at>1500))||
       (this.event&&(this.event.ctx!==ctx||now<this.event.payload.at)))this.reset();
    if(/TRAVELING$/.test(q.state)){
      this.event=null;
      const eta=nonnegative(q.etaSeconds),dist=nonnegative(q.remainingDistanceM);
      const prev=this.travel;
      const dest=q.destination?.id||q.destination?.name||q.destination?.displayName||'';
      const continuity=prev&&(!dest||!prev.dest||dest===prev.dest);
      if(continuity&&eta===null&&dist===null&&now-prev.at<=500){
        // An interrupted trip can lose its final ETA before the drive enters cooldown.
        return null;
      }
      if(!prev){
        // 17.0.6-Alpha1261230_8 T14：跃迁「开始」那一刻记录出发点（真实坐标，游戏坐标系），
        // 目的地由 dest 解析到 locations.json 节点；解析不到保持 null，之后每帧再尝试补齐。
        this.routeFrom=placePoint(frame);
        this.routeTo=null;
        this.stop=null;                                              // 新跃迁开始 → 上一个中断点不再使用
      }
      if(dest){
        const to=destPoint(dest);
        if(to)this.routeTo=to;
      }
      const decreasing=continuity&&((eta!==null&&prev.eta!==null&&prev.eta>eta)||
        (dist!==null&&prev.dist!==null&&prev.dist>dist));
      const contradictory=eta!==null&&eta>2.5&&dist!==null&&dist<=1000;
      const near=(eta!==null&&eta<=2.5)||(dist!==null&&dist<=1000);
      const sameEvidence=continuity&&prev.eta===eta&&prev.dist===dist&&prev.confident;
      // 17.0.6-Alpha1261231_2 #10：全程距离 / ETA 取第一个带数值的采样，进度 = 1 − 剩余/全程（距离优先），
      // 途中与中断点的星图定位都由它沿跃迁线推算。
      const dist0=prev&&prev.dist0!=null?prev.dist0:dist;
      const eta0=prev&&prev.eta0!=null?prev.eta0:eta;
      let progress=null;
      if(dist!=null&&dist0>0)progress=clamp01(1-dist/dist0);
      else if(eta!=null&&eta0>0)progress=clamp01(1-eta/eta0);
      this.travel={at:now,ctx,dest:dest||prev?.dest||'',eta,dist,confident:!contradictory&&near&&(decreasing||sameEvidence),
        startedAt:prev?prev.startedAt:now,dist0,eta0,progress};
      return null;
    }
    if(this.travel){
      const prev=this.travel;
      const kind=this.endKind(prev,frame);
      // 17.0.6-Alpha1261230_8 T14：跃迁历史环形缓冲（最多 3 条，最新在前）；只有到达/中断落史。
      if(kind==='arrived'||kind==='interrupted'){
        this.history.unshift({from:this.routeFrom,to:this.routeTo,at:now,state:kind});
        if(this.history.length>3)this.history.length=3;
      }
      // 17.0.6-Alpha1261231_2 #10：中断点 = 最后一个采样在跃迁线上的位置，供深空定位使用
      this.stop=kind==='interrupted'?{from:this.routeFrom,to:this.routeTo,dest:prev.dest||'',progress:prev.progress,
        remainingM:prev.dist,eta:prev.eta,at:now,until:now+STOP_KEEP_MS}:null;
      this.event={ctx,payload:{id:crypto.randomUUID(),kind,at:now}};
      this.travel=null;
    }
    if(this.event&&now-this.event.payload.at>=4000)this.event=null;
    return this.event?.payload||null;
  }
  /** 跃迁线快照：from/to 在跃迁结束后保持到下一次跃迁开始再更新（客户端画历史线用）。 */
  routeSnapshot(){
    return {quantum:{from:this.routeFrom||null,to:this.routeTo||null},routeHistory:this.history.slice(0,3)};
  }
  /** 17.0.6-Alpha1261231_2 #10：途中 / 中断点的位置上下文（map-locator 据此沿跃迁线推算星图定位）。
   *  需要出发 / 目的地两端都解析到目录节点且有进度；中断点保留到下一次跃迁开始或超时。 */
  routeContext(now=Date.now()){
    const from=this.routeFrom,to=this.routeTo;
    if(!from||!to||!to.id)return null;
    if(this.travel){const t=this.travel;if(t.progress==null)return null;
      return {from,to,state:'travel',progress:t.progress,remainingM:t.dist,eta:t.eta,at:t.at};}
    if(this.stop&&this.stop.until>now&&this.stop.progress!=null)
      return {from:this.stop.from||from,to:this.stop.to||to,state:'interrupted',progress:this.stop.progress,
        remainingM:this.stop.remainingM,eta:this.stop.eta,at:this.stop.at};
    return null;
  }
}
module.exports={JumpState};
