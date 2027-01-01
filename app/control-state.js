'use strict';
// A single human input maps to at most one official game action. No staged starts or retries.
const {randomBytes}=require('node:crypto');
const RESULTS = Object.freeze({
  OK: 'OK',
  CONFIRMED: 'CONFIRMED',
  STALE: 'STALE',
  RATE_LIMITED: 'RATE_LIMITED',
  UNAVAILABLE: 'UNAVAILABLE',
  REJECTED: 'REJECTED',
  TIMEOUT: 'TIMEOUT',
});

const RETIRED_ACTIONS = new Set([
  'autoland', 'autoland_hotkey', 'power_pips_hotkeys',
  'shields_inc', 'shields_max', 'thrusters_inc', 'thrusters_max',
  'weapons_inc', 'weapons_max', 'reset_balance',
]);

/** Actions that must never be treated as idempotent even when metadata is missing. */
const NON_IDEMPOTENT_DEFAULT = false;

function normContext(ctx) {
  const c = ctx || {};
  return {
    shipId: String(c.shipId || ''),
    seat: String(c.seat || ''),
    mode: String(c.mode || ''),
    role: String(c.role || ''),
  };
}
function contextKey(ctx) {
  const c = normContext(ctx);
  return [c.shipId, c.seat, c.mode, c.role].map((x) => encodeURIComponent(x)).join('|');
}
/** Resolve the centralized metadata entry (cockpit-data.js SB_CONTROL_META) for an action name. */
function metaFor(metaMap, actionName, fallback) {
  const m = (metaMap && metaMap[actionName]) || {};
  return Object.assign({
    id: actionName,
    cn: actionName,
    en: '',
    icon: '',
    derived: false,
    gold: false,
    voice: false,
    idempotent: NON_IDEMPOTENT_DEFAULT,
  }, fallback || {}, m);
}

/**
 * Telemetry snapshot projection used for receipts. Field names match the shared Web/Android
 * snapshot vocabulary so every endpoint agrees on what "confirmed" means.
 */
function snapshotFromFrame(frame) {
  const f = frame || {};
  const v = f.vehicle && f.vehicle.state ? f.vehicle.state : null;
  const a = f.actor && f.actor.state ? f.actor.state : null;
  const p = v && v.power ? v.power : {};
  const flight = v && v.flight && v.flight.state ? v.flight.state : {};
  const gearRaw = String(flight.gear || '').toUpperCase();
  const masterRaw = v && v.masterMode ? String(v.masterMode.mode || '') : '';
  const master = masterRaw.replace(/^VEHICLE_MASTER_MODE_/, '');
  const hasVehicle = !!(v && (v.className || v.name));
  const seated = a?.locomotion === 'ACTOR_LOCOMOTION_STATE_SEATED';
  const playing = !f.game || (f.game.state === 'GAME_STATE_IN_GAME' && !f.game.menuOpen);
  const validActor = seated || ['ACTOR_LOCOMOTION_STATE_ON_FOOT','ACTOR_LOCOMOTION_STATE_EVA'].includes(a?.locomotion);
  const power = field => typeof p[field] === 'boolean' ? p[field] : null;
  const ctx = {
    shipId: hasVehicle ? String(v.className || v.name || '') : '',
    seat: hasVehicle && seated ? String(a.seatName || a.crewRole || '') + ':' + String(a.locomotion || '') : '',
    mode: hasVehicle ? master : '',
    role: hasVehicle && seated ? String(a.crewRole || '') + ':' + String(a.operatorMode || '') : '',
  };
  return {
    hasVehicle,
    ready: playing && validActor && (!hasVehicle || seated),
    // Account and session changes invalidate input even on two ships of the same model.
    session: JSON.stringify([a?.playerName, a?.locomotion, f.game?.gameMode, f.game?.debug?.shardId]),
    powerOn: power('powerplants'),
    engineOn: power('engines'),
    weaponsOn: power('weapons'),
    shieldsOn: power('shieldGenerators'),
    lightsOn: typeof v?.lightsEnabled === 'boolean' ? v.lightsEnabled : null,
    gearDown: /RETRACTED$|_UP$/.test(gearRaw) ? false : /DEPLOYED$|_DOWN$|EXTENDED$/.test(gearRaw) ? true : null,
    masterMode: master,
    context: ctx,
  };
}

class ControlStateMachine {
  constructor(opts={}) {
    this.now=opts.now||Date.now;
    this.trigger=opts.trigger;
    this.metaMap=opts.meta||{};
    this.dedupeMs=Number.isFinite(opts.dedupeMs)?Math.max(0,opts.dedupeMs):60;
    this.tokenTtlMs=Number.isFinite(opts.tokenTtlMs)?Math.max(1000,opts.tokenTtlMs):8000;
    this.receiptTimeoutMs=Number.isFinite(opts.receiptTimeoutMs)?Math.max(50,opts.receiptTimeoutMs):8000;
    this.dispatchTimeoutMs=opts.dispatchTimeoutMs||4500;
    this.onResult=opts.onResult||(()=>{});
    this.version=0; this.seq=0; this.frameNumber=0;
    this.snapshot=snapshotFromFrame(null);this.context=this.snapshot.context;this.ctxKey=contextKey(this.context);
    this.active=false;this.history=[];this.lastByDeviceAction=new Map();this.results=new Map();
    this.tokens=new Map(); this.pending=new Set(); this.locks=new Map();
    this.clearCapabilities();
  }
  clearCapabilities(){
    this.capabilities=[];this.capSet=new Set();this.capabilitiesAt=0;this.capabilitiesBound='';
  }
  invalidate(reason='连接已改变'){
    this.version++;this.active=false;this.clearCapabilities();this.tokens.clear();
    this.lastByDeviceAction.clear();this.locks.clear();
    for(const rec of this.pending)this.cancel(rec,reason);
    this.results.clear();
  }
  revoke(deviceId){
    this.tokens.delete(deviceId);
    for(const rec of this.pending)if(rec.device===deviceId)this.cancel(rec,'设备已撤销');
    for(const k of this.lastByDeviceAction.keys())if(k.startsWith(deviceId+'\0'))this.lastByDeviceAction.delete(k);
    this.results.delete(deviceId);
  }
  updateTelemetry(frameOrSnapshot){
    const snap=frameOrSnapshot?.context?frameOrSnapshot:snapshotFromFrame(frameOrSnapshot);
    if(snap.ready===false){
      if(this.active)this.invalidate('当前未处于可操控的游戏状态');
      this.snapshot=snap;
      return false;
    }
    const ctx=normContext(snap.context), key=contextKey(ctx);
    const sameSession=this.snapshot.session===snap.session;
    const changed=!this.active||!sameSession||this.ctxKey!==key;
    if(changed){
      // A mode change may itself be the receipt. Never use a new ship or new seat as proof.
      if(this.active&&sameSession&&this.context.shipId===ctx.shipId&&this.context.seat===ctx.seat&&this.context.role===ctx.role){
        for(const rec of this.pending)if(rec.accepted&&rec.receipt?.field==='masterMode')this.check(rec,snap);
      }
      this.invalidate('当前飞船、席位或模式已改变');
      this.context=ctx;this.ctxKey=key;this.active=true;
    }
    this.frameNumber++;this.lastFrame=this.now();this.snapshot=snap;
    for(const rec of this.pending)if(rec.accepted)this.check(rec,snap);
    return changed;
  }
  setCapabilities(list,boundKey=this.ctxKey,fetchedAt=this.now(),version=this.version){
    if(!this.active||boundKey!==this.ctxKey||version!==this.version)return false;
    const arr=Array.isArray(list)?list.filter(a=>a&&typeof a.actionName==='string'&&a.actionName):[];
    this.capabilities=arr;this.capSet=new Set(arr.map(a=>a.actionName));this.capabilitiesAt=fetchedAt;
    this.capabilitiesBound=boundKey;return true;
  }
  contextKey(){return this.ctxKey;}
  capabilitiesBoundKey(){return this.capabilitiesBound;}
  issueToken(device='lan'){
    if(!this.active)return '';
    const now=this.now();
    const valid=(this.tokens.get(device)||[]).filter(t=>t.v===this.version&&now-t.at<this.tokenTtlMs&&now>=t.at);
    if(!valid.length||now-valid[0].at>=this.tokenTtlMs/2){
      valid.unshift({v:this.version,at:now,key:randomBytes(24).toString('base64url')});
    }
    this.tokens.set(device,valid);
    return valid[0].key;
  }
  validateToken(token,device='lan'){
    const now=this.now();
    const ok=this.active&&(this.tokens.get(device)||[]).some(t=>t.key===token&&t.v===this.version&&now>=t.at&&now-t.at<this.tokenTtlMs);
    return {ok,state:ok?'ok':'stale'};
  }
  actionMeta(actionName){return metaFor(this.metaMap,actionName);}
  /** Which telemetry field (and target value) proves the action took effect. */
  receiptFor(actionName, snap) {
    const id = String(actionName || '');
    const s = snap || this.snapshot;
    const toggleTarget = (cur) => !cur;
    const pick = (field, to) => s[field] == null ? null : { field, from: s[field], to };
    let m;
    if ((m = id.match(/^v_power_set_(thrusters|engines)_(on|off)$/))) return pick('engineOn', m[2] === 'on');
    if (id === 'v_power_toggle_thrusters') return pick('engineOn', toggleTarget(!!s.engineOn));
    if (id === 'v_power_set_thrusters_on') return pick('engineOn', true);
    if (id === 'v_power_set_thrusters_off') return pick('engineOn', false);
    if (id === 'v_power_set_on') return pick('powerOn', true);
    if (id === 'v_power_set_off') return pick('powerOn', false);
    if (id === 'v_power_toggle') return pick('powerOn', toggleTarget(!!s.powerOn));
    if (id === 'v_lights') return pick('lightsOn', !s.lightsOn);
    if (id === 'v_lights_on') return pick('lightsOn', true);
    if (id === 'v_lights_off') return pick('lightsOn', false);
    if (id === 'v_flightready' && s.powerOn != null && s.engineOn != null)
      return { field: 'flightready', from: s.powerOn && s.engineOn, to: true };
    if (id === 'v_power_set_shields_on') return pick('shieldsOn', true);
    if (id === 'v_power_set_shields_off') return pick('shieldsOn', false);
    if (id === 'v_power_toggle_shields') return pick('shieldsOn', toggleTarget(!!s.shieldsOn));
    if (id === 'v_power_set_weapons_on') return pick('weaponsOn', true);
    if (id === 'v_power_set_weapons_off') return pick('weaponsOn', false);
    if (id === 'v_power_toggle_weapons') return pick('weaponsOn', toggleTarget(!!s.weaponsOn));
    if (/landing_system|landing_gear/.test(id)) {
      if (/deploy|down/.test(id)) return pick('gearDown', true);
      if (/retract|up/.test(id)) return pick('gearDown', false);
      return pick('gearDown', toggleTarget(!!s.gearDown));
    }
    if (id === 'v_master_mode_set_scm') return { field: 'masterMode', from: s.masterMode, to: 'SCM' };
    if (id === 'v_master_mode_set_nav') return { field: 'masterMode', from: s.masterMode, to: 'NAV' };
    if (id === 'v_master_mode_set_stealth') return { field: 'masterMode', from: s.masterMode, to: 'STEALTH' };
    if (id === 'v_master_mode_cycle') return { field: 'masterMode', from: s.masterMode, to: '__CHANGED__' };
    return null;
  }

  report(rec,status,message,extra={}){
    const r={ok:status===RESULTS.OK||status===RESULTS.CONFIRMED,status,action:rec.action,
      message,requestId:rec.id,ts:this.now(),...extra};
    if(rec.clientRequestId)r.clientRequestId=rec.clientRequestId;
    rec.result=r;
    const last=this.results.get(rec.device);
    if(!last||last.requestId<=r.requestId)this.results.set(rec.device,r);
    this.history.push({action:rec.action,status,requestId:rec.id,ts:r.ts,version:rec.version});
    if(this.history.length>80)this.history.shift();
    if(rec.accepted)try{this.onResult(r,rec.device);}catch{}
    return r;
  }
  finish(rec,status,message,extra){
    if(!this.pending.delete(rec))return;
    clearTimeout(rec.timer);
    if(!rec.accepted&&(status===RESULTS.STALE||status===RESULTS.TIMEOUT)){
      try{rec.call?.cancel?.();}catch{ /* The transport may already have closed. */ }
    }
    rec.call=null;
    rec.timer=null;
    if(this.locks.get(rec.lock)?.id===rec.id&&this.now()-rec.at>=this.dedupeMs)this.locks.delete(rec.lock);
    const result=this.report(rec,status,message,extra);
    if(!rec.accepted)rec.resolve(result);
    rec.resolve=null;
  }
  cancel(rec,reason){this.finish(rec,RESULTS.STALE,reason,{unknown:true});}
  check(rec,snap){
    const r=rec.receipt;
    if(!r||this.frameNumber<rec.frame)return;
    const actual=r.field==='flightready'?!!(snap.powerOn&&snap.engineOn):snap[r.field];
    if(actual==null||actual===r.from)return;
    if(r.to==='__CHANGED__'||actual===r.to)this.finish(rec,RESULTS.CONFIRMED,'遥测已确认',{receipt:r});
  }
  request(actionName,options={}){
    const action=String(actionName||'').trim(), device=String(options.deviceId||'lan');
    const now=this.now(),rec={id:++this.seq,action,device,at:now,version:this.version,frame:this.frameNumber};
    if(typeof options.clientRequestId==='string'&&/^[A-Za-z0-9_-]{1,64}$/.test(options.clientRequestId))
      rec.clientRequestId=options.clientRequestId;
    const reject=(status,m,extra)=>Promise.resolve(this.report(rec,status,m,extra));
    if(!this.validateToken(options.token,device).ok||now<this.lastFrame||now-this.lastFrame>3000||options.stillAuthorized?.()===false)
      return reject(RESULTS.STALE,'连接或席位已改变，请核对当前状态');
    if(!action||action.startsWith('__')||RETIRED_ACTIONS.has(action.toLowerCase())||
        (!this.snapshot.hasVehicle&&action.startsWith('v_')&&action!=='v_starmap')||
        !this.capSet.has(action)||this.capabilitiesBound!==this.ctxKey||now-this.capabilitiesAt>45000)
      return reject(RESULTS.UNAVAILABLE,'当前席位没有此动作或动作清单已过期');
    const danger=/self_destruct|(?:^|_)eject(?:$|_)/i.test(action);
    const ms=options.confirmMs;
    // 17.0.6：长按确认阈值统一为 1 秒（双端一致；此前 Android 1500 / Web 1600）。
    if(danger&&(!Number.isSafeInteger(ms)||ms<1000))
      return reject(RESULTS.REJECTED,'请在原按键上完成长按确认');
    const dk=device+'\0'+action,last=this.lastByDeviceAction.get(dk);
    if(last && now-last.at<this.dedupeMs){
      // A duplicate has no new receipt. In particular, never turn a rejection into a success.
      const result=last.result||{ok:true,status:'PENDING',action,requestId:last.id,ts:last.at,
        clientRequestId:last.clientRequestId,message:'已合并重复输入，等待原请求结果'};
      return Promise.resolve({...result,duplicate:true});
    }
    rec.receipt=this.receiptFor(action,this.snapshot);
    if(rec.receipt&&rec.receipt.to===rec.receipt.from)
      return reject(RESULTS.CONFIRMED,'当前状态已经符合要求',{skipped:true});
    rec.lock=rec.receipt?.field||(/toggle|cycle|eject|self_destruct/.test(action)?action:'');
    if(rec.lock){
      const other=this.locks.get(rec.lock);
      if(other&&other.device!==device&&(now-other.at<this.dedupeMs||this.pending.has(other)))
        return reject(RESULTS.RATE_LIMITED,'另一台设备刚操作了同一开关，请核对状态');
      // A new local press supersedes the old receipt, but a delayed response never changes UI state.
      if(other&&other.device===device&&this.pending.has(other))this.cancel(other,'已收到新的操作');
      this.locks.set(rec.lock,rec);
    }
    const meta=this.capabilities.find(a=>a.actionName===action);
    const hold=!danger&&meta.holdable&&Number.isSafeInteger(options.holdMs)&&options.holdMs>0?
      Math.min(10000,options.holdMs):0;
    this.lastByDeviceAction.set(dk,rec);
    if(this.lastByDeviceAction.size>1024)for(const [k,v] of this.lastByDeviceAction)if(now-v.at>=this.dedupeMs)this.lastByDeviceAction.delete(k);
    return new Promise(resolve=>{
      rec.resolve=resolve;this.pending.add(rec);
      rec.timer=setTimeout(()=>this.finish(rec,RESULTS.TIMEOUT,'结果未知，请核对游戏状态',{unknown:true}),this.dispatchTimeoutMs);
      const done=(err,res)=>{
        if(rec.accepted||!this.pending.has(rec))return;
        if(rec.version!==this.version||options.stillAuthorized?.()===false){this.cancel(rec,'设备或席位已改变');return;}
        if(err){this.finish(rec,RESULTS.TIMEOUT,'通信中断，结果未知',{unknown:true});return;}
        if(!['OK','TRIGGER_GAME_ACTION_STATUS_OK'].includes(res?.status)){
          this.finish(rec,RESULTS.REJECTED,String(res?.message||res?.status||'游戏拒绝了操作'));return;
        }
        if(!rec.receipt){this.finish(rec,RESULTS.OK,'动作已送达');return;}
        clearTimeout(rec.timer);
        resolve(this.report(rec,RESULTS.OK,'动作已送达，等待遥测确认',{awaitingReceipt:true}));
        rec.accepted=true;
        rec.timer=setTimeout(()=>this.finish(rec,RESULTS.TIMEOUT,'未收到状态变化，结果未知',{unknown:true}),this.receiptTimeoutMs);
        rec.timer.unref?.();
        if(this.frameNumber>rec.frame)this.check(rec,this.snapshot);
      };
      try{
        const call=this.trigger(action,hold,done);
        if(this.pending.has(rec)&&!rec.accepted)rec.call=call;
      }catch(e){done(e);}
    });
  }
  controlPayload(device='lan'){
    const token=this.issueToken(device),pending=[...this.pending].filter(r=>r.device===device).length;
    return {token,issuedAt:this.tokens.get(device)?.[0]?.at||0,ttlMs:this.tokenTtlMs,version:this.version,dedupeMs:this.dedupeMs,
      receiptTimeoutMs:this.receiptTimeoutMs,minIntervalMs:0,context:this.active?{...this.context}:normContext(),contextKey:this.active?this.ctxKey:'',
      busy:pending>0,pending,lastResult:this.results.get(device)||null,capabilityCount:this.capSet.size,capabilitiesAt:this.capabilitiesAt};
  }
}
module.exports = {
  RESULTS,
  RETIRED_ACTIONS,
  ControlStateMachine,
  snapshotFromFrame,
  contextKey,
  normContext,
  metaFor,
};
