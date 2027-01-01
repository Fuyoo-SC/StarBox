'use strict';
// 17.0.6 · 房主同步处理 LAN、直连及受控中继的同一准入规则。
const {performance} = require('node:perf_hooks');
const S = require('./squad-state');
const C = require('./squad-crypto');
const Summary = require('./squad-summary');

const V = 2;
const CAPABILITIES = Object.freeze(['roster8', 'locationPath', 'incomeDelta', 'rescue', 'audioSource']);
const LIMIT = 8, STALE_MS = 4000, OFFLINE_MS = 12000, RELEASE_MS = 30000;
const RESCUE_TTL_MS = 180000;
const FRESH_EVENT_MS = 5000;
const HINT = Object.freeze({
  upgrade_required:'小队协议不兼容，请双方升级到 17.0.6 并由房主重建房间',
  bad_code:'邀请码或小队码无效，可能已过期或更换', stale_room:'小队已更新，请使用当前房主的新邀请码',
  expired:'邀请已过期，请房主更新邀请码', bad_request:'小队请求格式不正确',
  room_full:'小队已满（含房主最多 8 人）', duplicate_id:'成员身份冲突，请使用独立的星桥配置',
  not_host:'仅房主可执行此操作', not_member:'当前不在小队内', not_found:'成员或求援已不存在',
  not_authorized:'设备授权或成员会话无效', kicked:'已被移出小队，请联系房主取得新邀请',
  host_lost:'房主已失联，重连窗口结束，请重新加入', disbanded:'房主已解散小队',
  offline:'与房主的连接中断，正在重连', busy:'正在处理房间变更，请稍候',
  already_in_room:'已在小队中，请先离开当前小队', rate_limited:'请求过于频繁，请稍后重试',
  unreachable:'无法连接房主，已尝试局域网、UDP 与云端中继；请检查网络后重新加入',
  rescue_ended:'求援已结束或过期', save_failed:'本机设置保存失败，已保留原设置',
  stale_lease:'音频设备已交接，请在当前设备重新操作', bad_device:'当前音频设备不可用',
});
function fail(error, hint = HINT[error]) {
  const message = hint || '请求失败，请检查小队连接';
  return {ok:false,error,message,hint:message};
}
function compatible(body) {
  return !!body && body.v === V && Array.isArray(body.capabilities)
    && CAPABILITIES.every(c => body.capabilities.includes(c));
}
function header(epoch) { return {v:V,capabilities:CAPABILITIES,epoch}; }
function sameEpoch(body, epoch) { return !!epoch && !!body && body.v === V && body.epoch === epoch; }
function tokenValid(value) { return typeof value === 'string' && /^[a-f0-9]{48}$/.test(value); }
function opaqueId(id) { return typeof id === 'string' && /^[a-zA-Z0-9_.:-]{1,96}$/.test(id); }
function fresh(at, now = Date.now(), maxAge = FRESH_EVENT_MS) {
  return Number.isSafeInteger(at) && at >= now - maxAge && at <= now + maxAge;
}
function integer(value, signed = false) {
  if (typeof value === 'number' && !Number.isSafeInteger(value)) return null;
  if (!['number','string','bigint'].includes(typeof value)) return null;
  const s = String(value);
  if (!(signed ? /^-?\d{1,19}$/ : /^\d{1,20}$/).test(s)) return null;
  const n = BigInt(s);
  return (signed ? BigInt.asIntN(64,n) : BigInt.asUintN(64,n)) === n ? n : null;
}
function positiveAmount(value) {
  return typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value) && integer(value) !== null;
}

// 所有比较都在本机；采样序号和余额保持 64 位整数精度。
// 同一游戏内忽略重复或乱序帧。断流/换号/关闭共享后不能沿用旧基准。
class IncomeMeter {
  constructor() { this.reset(); }
  reset() {
    this.sequence = null;
    this.name = '';
    this.balance = null;
    this.sampleAt = null;
  }
  sample(frame, enabled = true, now = performance.now()) {
    if (!frame || !enabled) { this.reset(); return null; }
    const seq = integer(frame.header?.sequence ?? frame.sequence ?? frame.seq);
    if (seq === null) { this.balance = null; return null; }
    if (this.sequence !== null && seq <= this.sequence) return null;
    const state = frame.actor?.state;
    const name = S.cleanText(state?.playerName,64);
    const balance = integer(state?.uecBalance, true);
    const previous = this.balance;
    const same = this.name === name && !!name && this.sampleAt !== null && now - this.sampleAt < STALE_MS;
    this.sequence = seq;
    this.name = name;
    this.balance = balance;
    this.sampleAt = now;
    if (!same || previous === null || balance === null || balance <= previous) return null;
    return (balance - previous).toString();
  }
}

// 有界幂等集合。拒绝过期消息由调用方负责。
class Recent {
  constructor(max = 512) { this.ids = new Set(); this.max = max; }
  first(id) {
    if (this.ids.has(id)) return false;
    this.ids.add(id);
    if (this.ids.size > this.max) this.ids.delete(this.ids.values().next().value);
    return true;
  }
  clear() { this.ids.clear(); }
}

function makeRecord(id, name, role, transport, now, at) {
  return {id,name:S.cleanText(name) || '队员-'+id.slice(-4),role,transport,received:now,updatedAt:at,
    online:true,stale:false,state:'ok',latencyMs:0,rev:0,lastSummary:0,
    ship:null,vitals:null,downed:false,dead:false,locomotion:'',location:'',locationPath:[],locationAt:0,
    // 17.0.6：成员星桥 mapFix（5s 星图定位，exact 时带 nodeId）随房间快照透传 —— 各端星图成员定位优先用它。
    mapFix:null,
    micOn:false,speakerOn:false,transmitting:false,telemetryFresh:false,jump:null,
    events:new Map(),incomes:new Recent(128),session:S.randomHex(24)};
}
function publicMember(m) {
  const {id,name,role,transport,updatedAt,online,stale,state,latencyMs,ship,vitals,downed,dead,
    locomotion,location,locationPath,locationAt,mapFix,micOn,speakerOn,transmitting,telemetryFresh,jump} = m;
  return {id,name,role,rev:m.rev,transport,updatedAt,online,stale,state,latencyMs,ship,vitals,downed,dead,
    locomotion,location,locationPath,locationAt,mapFix,micOn,speakerOn,transmitting,telemetryFresh,jump};
}
const GAPS = {'member.low_hull':30000,'member.shield_break':30000,'member.quantum_interrupt':5000};
class Roster {
  constructor({epoch,hostId,alias,code,clock = ()=>performance.now(),wall = Date.now,emit = ()=>{},remove = ()=>{}}) {
    this.epoch = epoch;
    this.hostId = hostId;
    this.code = code;
    this.clock = clock;
    this.wall = wall;
    this.emit = emit;
    this.remove = remove;
    this.members = new Map([[hostId,makeRecord(hostId,alias || '房主','host','local',clock(),wall())]]);
    this.blocked = new Set();
  }
  list() { return Array.from(this.members.values(),publicMember).sort(Summary.memberSort); }
  admit(body, transport) {
    if (!compatible(body)) return fail('upgrade_required');
    if (!sameEpoch(body,this.epoch)) return fail('stale_room');
    const id = body.memberId;
    if (!S.isValidId(id,'member') || !tokenValid(body.proof)) return fail('bad_request');
    this.tick();
    const old = this.members.get(id);
    const known = old && C.tagEquals(old.proof,body.proof);
    if (!known && !C.tagEquals(this.code,body.code)) return fail('bad_code');
    if (this.blocked.has(id)) return fail('kicked');
    if (old && !known) return fail('duplicate_id');
    if (!old && this.members.size >= LIMIT) return fail('room_full');
    // 校验到占位之间没有 await，所有通道共用此临界区。
    const m = old || makeRecord(id,body.name,'member',transport,this.clock(),this.wall());
    const previous = m.transport;
    if (!old) {
      m.proof = body.proof;
      this.members.set(id,m);
    }
    m.transport = transport;
    this.touch(m);
    if (!old) this.emit('member.online',m);
    return {ok:true,member:m,created:!old,previous};
  }
  authenticate(body, transport) {
    if (!sameEpoch(body,this.epoch)) return null;
    const m = this.members.get(body.memberId);
    if (!m || m.role !== 'member' || m.transport !== transport ||
        !tokenValid(body.session) || !C.tagEquals(body.session,m.session)) return null;
    if (this.clock() - m.received >= RELEASE_MS) { this.drop(m.id,'expired'); return null; }
    return m;
  }
  touch(m) {
    const wasOffline = !m.online;
    m.received = this.clock();
    m.updatedAt = this.wall();
    m.online = true;
    m.stale = false;
    m.state = Summary.deriveState(m);
    if (wasOffline) this.emit('member.online',m);
  }
  apply(m, raw, latencyMs = 0) {
    if (!m || this.members.get(m.id) !== m || !raw || raw.id !== m.id ||
        !Number.isSafeInteger(raw.rev) || raw.rev <= m.rev || Summary.summaryBytes(raw) > Summary.MAX_SUMMARY_BYTES) return false;
    const s = Summary.sanitizeSummary(raw);
    if (!s) return false;
    const prev = publicMember(m);
    this.touch(m);
    const {name,ship,vitals,downed,dead,locomotion,location,locationPath,locationAt,mapFix,micOn,speakerOn,transmitting,telemetryFresh,jump} = s;
    Object.assign(m,{name,ship,vitals,downed,dead,locomotion,location,locationPath,locationAt,mapFix,
      micOn,speakerOn,transmitting,telemetryFresh,jump,rev:raw.rev,lastSummary:this.clock()});
    m.latencyMs = Math.min(9999,Math.max(0,Math.round(Number(latencyMs)||0)));
    m.state = Summary.deriveState(m);
    if (s.telemetryFresh) for (const type of Summary.detectMemberEvents(prev,m)) {
      const last = m.events.get(type);
      if (last !== undefined && this.clock() - last < (GAPS[type] ?? 1000)) continue;
      m.events.set(type,this.clock());
      this.emit(type,m);
    }
    return true;
  }
  income(m, data) {
    if (!m || this.members.get(m.id) !== m || !m.online || m.stale ||
      (m.role !== 'host' && this.clock()-m.received > STALE_MS) || !sameEpoch(data,this.epoch) ||
      !opaqueId(data.eventId) || !fresh(data.ts,this.wall()) || !positiveAmount(data.amount) || !m.incomes.first(data.eventId)) return false;
    this.emit('member.income',m,{amount:data.amount,eventId:m.id+'.'+data.eventId});
    return true;
  }
  drop(id,reason) {
    if (id === this.hostId || !this.members.has(id)) return false;
    const member = this.members.get(id);
    if (reason === 'kicked') this.blocked.add(id);
    this.members.delete(id);
    this.remove(member,reason);
    return true;
  }
  tick() {
    let changed = false;
    for (const m of this.members.values()) {
      if (m.role === 'host') continue;
      const age = this.clock() - m.received;
      if (age >= RELEASE_MS) { this.drop(m.id,'expired'); changed = true; continue; }
      if (age > STALE_MS && !m.stale) { m.stale = true; m.transmitting = false; changed = true; }
      if (age > OFFLINE_MS && m.online) {
        m.online = false;
        m.state = 'offline';
        this.emit('member.offline',m);
        changed = true;
      }
    }
    return changed;
  }
}

// 只在房主维护活跃请求和短期终态。动作无任何游戏依赖。
class RescueBook {
  constructor({members,emit = ()=>{},clock = ()=>performance.now(),wall = Date.now,ttl = RESCUE_TTL_MS}) {
    this.members = members;
    this.emit = emit;
    this.clock = clock;
    this.wall = wall;
    this.ttl = ttl;
    this.entries = new Map();
    this.ended = new Map();
    this.seq = 0;
  }
  view(e) {
    const m = this.members.get(e.from);
    return {id:e.id,from:e.from,createdAt:e.createdAt,expiresAt:e.expiresAt,seq:e.seq,status:e.status,
      location:m?.location || '',locationPath:m?.locationPath || [],locationAt:m?.locationAt || 0,
      responders:Array.from(e.responders)};
  }
  list() { return Array.from(this.entries.values(),e=>this.view(e)); }
  update(e,status,first = false) {
    e.seq = ++this.seq;
    e.status = status;
    const rescue = this.view(e);
    this.emit(first ? 'rescue.request' : 'rescue.update',this.members.get(e.from) || {id:e.from,name:e.name,state:'offline'},{rescue});
    return {ok:true,rescue};
  }
  end(e,status) {
    this.entries.delete(e.id);
    this.ended.set(e.id,this.clock()+this.ttl+RELEASE_MS);
    if (this.ended.size > 1024) this.ended.delete(this.ended.keys().next().value);
    return this.update(e,status);
  }
  handle(memberId, body) {
    this.tick();
    const m = this.members.get(memberId);
    if (!m || !m.online || m.stale) return fail('not_member');
    const action = body?.action;
    const id = body?.id || (action === 'request' ? S.genNonce() : '');
    if (!opaqueId(id)) return fail('bad_request');
    if (this.ended.has(id)) return fail('rescue_ended');
    if (action === 'request') {
      for (const req of this.entries.values()) {
        if (req.from === memberId) return {ok:true,rescue:this.view(req)};
      }
      if (this.entries.has(id)) return fail('bad_request');
      const at = this.wall();
      const e = {id,from:memberId,name:m.name,createdAt:at,expiresAt:at+this.ttl,
        deadline:this.clock()+this.ttl,responders:new Set()};
      this.entries.set(id,e);
      return this.update(e,'active',true);
    }
    const e = this.entries.get(id);
    if (!e) return fail('rescue_ended');
    if (action === 'cancel') return e.from === memberId ? this.end(e,'cancelled') : fail('not_authorized');
    if (e.from === memberId) return fail('bad_request','无法接受自己的求援');
    if (action === 'accept') {
      if (e.responders.has(memberId)) return {ok:true,rescue:this.view(e)};
      e.responders.add(memberId);
    } else if (action === 'withdraw') {
      if (!e.responders.delete(memberId)) return {ok:true,rescue:this.view(e)};
    } else return fail('bad_request');
    return this.update(e,e.responders.size ? 'accepted' : 'active');
  }
  leave(id) {
    for (const e of this.entries.values()) {
      if (e.from === id) this.end(e,'lost');
      else if (e.responders.delete(id)) this.update(e,e.responders.size ? 'accepted' : 'active');
    }
  }
  tick() {
    let changed = false;
    const now = this.clock();
    for (const [id,deadline] of this.ended) if (now >= deadline) this.ended.delete(id);
    for (const e of this.entries.values()) {
      if (now >= e.deadline) { this.end(e,'expired'); changed = true; }
    }
    return changed;
  }
}

module.exports = {V,CAPABILITIES,LIMIT,STALE_MS,OFFLINE_MS,RELEASE_MS,FRESH_EVENT_MS,RESCUE_TTL_MS,HINT,
  header,compatible,sameEpoch,tokenValid,opaqueId,fresh,integer,positiveAmount,fail,Recent,IncomeMeter,Roster,RescueBook};

