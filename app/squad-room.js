'use strict';
// StarBox 17.0.6。房主裁决所有通道，房间及本机权限严格分离。
// 本模块不依赖游戏控制、语音识别或外部公共服务，只接收由本机桥接传入的遥测。
const {performance} = require('node:perf_hooks');
const S = require('./squad-state');
const C = require('./squad-crypto');
const Summary = require('./squad-summary');
const P = require('./squad-protocol');
const {Radio} = require('./squad-radio');
const {FrameQueue,validateFrame,isValidPcmB64} = require('./radio-frames');
const {UdpHost,UdpMember,RelayServer} = require('./squad-udp');
const {LanLink,LanChannel,codedError} = require('./squad-link-lan');
const INVITE_TTL_MS = 6 * 3600 * 1000;
const MEMBER_TICK_MS = 500;
const ANNOUNCEMENTS = {
  'member.downed':'已倒地','member.dead':'已阵亡','member.respawn':'已重生',
  'member.low_hull':'船体严重受损','member.shield_break':'护盾已破','member.quantum_interrupt':'量子跃迁中断'
};
const STALE_MS = P.STALE_MS, OFFLINE_MS = P.OFFLINE_MS, MAX_MEMBERS = P.LIMIT;
const isLan = host=>/^(?:localhost|127\.|10\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.)/.test(host);
function udpPort(value) {
  const n = Number(value ?? process.env.SQUAD_UDP_PORT ?? 8788);
  return Number.isInteger(n) && n >= 0 && n < 65536 ? n : 8788;
}
function replyStatus(body) {
  if (body?.ok) return 200;
  return ({upgrade_required:426,bad_code:403,stale_room:409,duplicate_id:409,room_full:409,
    kicked:403,rate_limited:429,not_authorized:403,not_member:403,not_host:404})[body?.error] || 400;
}
function cleanEvent(ev) {
  if (!ev || !P.opaqueId(ev.eventId) || !S.isValidId(ev.memberId) || !Number.isSafeInteger(ev.ts)) return null;
  if (!/^(?:room\.disbanded|member\.(?:downed|dead|respawn|low_hull|shield_break|quantum_interrupt|online|offline|left|kicked|income)|rescue\.(?:request|update))$/.test(ev.type)) return null;
  const result = {v:P.V,epoch:ev.epoch,roomId:ev.roomId,ts:ev.ts,type:ev.type,eventId:ev.eventId,
    memberId:ev.memberId,name:S.cleanText(ev.name),state:S.cleanText(ev.state,24)};
  if (ev.type === 'member.income') {
    if (!P.positiveAmount(ev.amount)) return null;
    result.amount = ev.amount;
  }
  if (ev.type.startsWith('rescue.')) {
    result.rescue = cleanRescue(ev.rescue);
    if (!result.rescue || result.rescue.from !== ev.memberId) return null;
  }
  return result;
}
function cleanRescue(r) {
  if (!r || !P.opaqueId(r.id) || !S.isValidId(r.from) || !Number.isSafeInteger(r.seq) ||
      !Number.isSafeInteger(r.createdAt) || !Number.isSafeInteger(r.expiresAt) ||
      !['active','accepted','cancelled','expired','lost'].includes(r.status) || !Array.isArray(r.responders)) return null;
  const s = Summary.sanitizeSummary({id:r.from,location:r.location,locationPath:r.locationPath,locationAt:r.locationAt});
  return {id:r.id,from:r.from,seq:r.seq,createdAt:r.createdAt,expiresAt:r.expiresAt,status:r.status,
    location:s.location,locationPath:s.locationPath,locationAt:s.locationAt,
    responders:Array.from(new Set(r.responders.filter(id=>S.isValidId(id) && id !== r.from))).slice(0,7)};
}
// 每名成员最多分享一个地点标记。nodeId 只接受地点目录使用的安全字符；标题/星系名按字符数严格限长。
const MARKER_NODE_RE = /^[A-Za-z0-9_.:-]{1,64}$/;
function markerText(value, max) {
  const clean = S.cleanText(value, 1000);
  return Array.from(clean).length > max ? null : clean;
}
function cleanMarker(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (typeof raw.nodeId !== 'string' || !MARKER_NODE_RE.test(raw.nodeId)) return null;
  // 对外请求用 name 表示地点标题；内部命令/快照复用 title 字段，两者都接受。
  const rawTitle = typeof raw.name === 'string' ? raw.name : (typeof raw.title === 'string' ? raw.title : null);
  if (rawTitle === null) return null;
  const title = markerText(rawTitle, 48);
  if (!title) return null;
  if (raw.system != null && typeof raw.system !== 'string') return null;
  // system 兼容显示名（如 Stanton）和星图根节点 id（UUID），统一按安全文本限制 64 字符并原样回传。
  const system = markerText(raw.system ?? '', 64);
  if (system === null) return null;
  let x = null, y = null;
  if (raw.x != null || raw.y != null) {
    if (typeof raw.x !== 'number' || !Number.isFinite(raw.x) || raw.x < 0 || raw.x > 1 ||
        typeof raw.y !== 'number' || !Number.isFinite(raw.y) || raw.y < 0 || raw.y > 1) return null;
    x = raw.x; y = raw.y;
  }
  return {nodeId:raw.nodeId, title, system, x, y};
}
function cleanMarkerView(raw, memberId) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (typeof raw.memberId !== 'string' || !S.isValidId(raw.memberId)) return null;
  if (memberId && raw.memberId !== memberId) return null;
  const clean = cleanMarker({nodeId:raw.nodeId, name:raw.title, system:raw.system, x:raw.x, y:raw.y});
  if (!clean) return null;
  return {memberId:raw.memberId, name:S.cleanText(raw.name,24) || raw.memberId, title:clean.title,
    nodeId:clean.nodeId, system:clean.system, x:clean.x, y:clean.y,
    ts:Number.isSafeInteger(raw.ts) && raw.ts > 0 ? raw.ts : 0};
}
function cleanMarkers(raw, members) {
  if (!Array.isArray(raw)) return [];
  const byId = new Map(members.map(m=>[m.id,m]));
  const out = new Map();
  for (const item of raw.slice(0, P.LIMIT)) {
    const id = item?.memberId;
    const member = byId.get(id);
    if (!member || out.has(id)) continue;
    const view = cleanMarkerView(item, id);
    if (!view) continue;
    view.name = member.name;
    out.set(id, view);
  }
  return Array.from(out.values()).sort((a,b)=>a.ts-b.ts || a.memberId.localeCompare(b.memberId));
}
function cleanRoom(room,selfId,hostId) {
  if (!room || !Array.isArray(room.members) || room.members.length < 1 || room.members.length > P.LIMIT ||
      room.hostId !== hostId || !Number.isSafeInteger(room.seq) || room.seq < 1 || !Number.isSafeInteger(room.ts)) return null;
  const members = [];
  const ids = new Set();
  for (const raw of room.members) {
    const role = raw?.id === hostId ? 'host':'member';
    if (!S.isValidId(raw?.id,role) || ids.has(raw.id)) return null;
    const clean = Summary.sanitizeSummary(raw);
    if (!clean) return null;
    ids.add(raw.id);
    const m = {...clean,role,online:raw.online === true,stale:raw.stale === true,
      transport:['local','lan','p2p','relay'].includes(raw.transport) ? raw.transport:'',
      updatedAt:Number.isSafeInteger(raw.updatedAt) ? raw.updatedAt : 0,
      latencyMs:Math.max(0,Math.min(9999,Math.round(Number(raw.latencyMs)||0)))};
    m.state = Summary.deriveState(m);
    members.push(m);
  }
  if (!ids.has(selfId) || !ids.has(hostId)) return null;
  const rescues = Array.isArray(room.rescues) ? room.rescues.slice(0,8).map(cleanRescue)
    .filter(r=>r && ids.has(r.from) && ['active','accepted'].includes(r.status)) : [];
  const markers = cleanMarkers(room.markers, members);
  return {v:P.V,active:true,type:'squad.room',roomId:room.roomId,epoch:room.epoch,hostId,
    roomName:S.cleanText(room.roomName,48),ts:room.ts,seq:room.seq,maxMembers:P.LIMIT,members,rescues,markers};
}

class Squad {
  constructor(deps = {}) {
    this.deps = deps;
    this.wall = deps.wall || Date.now;
    this.clock = deps.clock || (()=>performance.now());
    this.store = deps.store || S.createStore(deps.stateDir);
    this.identity = this.store.loadIdentity();
    this.port = udpPort(deps.udpPort);
    this.httpPort = Number(deps.httpPort) || 8787;
    this.st = null;
    this.operation = null;
    this.error = '';
    this.hint = '';
    this.events = new P.Recent(768);
    this.recentRequests = new P.Recent(512);
    this.remoteFails = new Map();
    this.relayServer = null;
    this.income = new P.IncomeMeter();
    this.lastFrame = null;
    this.frameSeq = null;
    this.latestAt = 0;
    this.pending = new Map();
    this.radio = new Radio({...deps,store:this.store,emit:r=>deps.broadcastRadio?.(r),send:f=>this.localAudio(f)});
    this.timer = setInterval(()=>this.tick(),100);
    this.timer.unref();
  }
  alias(selfId) { return this.identity.alias || '队员-'+selfId.slice(-4); }
  localSnapshot() {
    const st = this.st;
    if (!st?.lastRoom) return null;
    const lost = st.connection === 'stale' || st.connection === 'offline';
    const members = lost ? st.lastRoom.members.map(m=>m.id === st.selfId ? m : {...m,stale:true,
      ...(st.connection === 'offline' ? {online:false,state:'offline'}:{}),transmitting:false}) : st.lastRoom.members;
    return {...st.lastRoom,members,selfId:st.selfId,connection:st.connection,transport:st.transport};
  }
  uiRoom() { return this.localSnapshot(); }
  getState(deviceId) {
    const st = this.st;
    const host = st?.role === 'host';
    return {
      ok:true,enabled:true,role:st?.role || null,room:this.localSnapshot(),selfId:st?.selfId || null,
      invite:host ? st.invite : null,code:host ? st.code : null,expiresAt:host ? st.expiresAt : 0,
      udpPort:host ? st.udp?.boundPort || 0 : 0,relay:st?.relay ?? (this.identity.relay || this.envRelay()),
      alias:this.identity.alias,shareLocation:true,shareIncome:this.identity.shareIncome,
      squadVoiceAlerts:this.identity.squadVoiceAlerts,maxMembers:P.LIMIT,
      transport:st?.transport || null,connection:st?.connection || (this.operation ? 'joining':this.error ? 'failed':'idle'),
      error:this.error,hint:this.hint || this.store.warnings().join('，'),radio:this.radio.state(deviceId)
    };
  }
  diagnostics() {
    const st = this.st;
    return {role:st?.role || null,transport:st?.transport || null,count:st?.lastRoom?.members?.length || 0,
      connection:st?.connection || 'idle',error:this.error,network:{...(st?.udp?.metrics || st?.link?.metrics || st?.link?.stats || {})},
      cloud:!!(st?.udp?.cloud || st?.link?.cloud),relay:st?.relay || '',
      radio:this.radio.diagnostics(),forwarded:st?.forwarded || 0};
  }
  envRelay() { return S.cleanRelay(this.deps.relayAddr ?? process.env.SB_SQUAD_RELAY_ADDR); }
  publish() { const room = this.localSnapshot(); if (room) this.deps.broadcastSquad?.(room); }
  eventToPanel(ev) {
    const st = this.st;
    if (!st || !P.sameEpoch(ev,st.epoch) || ev.roomId !== st.roomId) return;
    const clean = cleanEvent(ev);
    if (!clean || !this.events.first(clean.eventId)) return;
    if (ANNOUNCEMENTS[clean.type] && clean.memberId === st.selfId) return;
    if (clean.type === 'member.income' && (clean.memberId === st.selfId || !P.fresh(clean.ts,this.wall()))) return;
    if (clean.type === 'rescue.request' && (clean.rescue.from === st.selfId || clean.rescue.expiresAt <= this.wall())) return;
    this.deps.broadcastSquadEvent?.(clean);
    if (clean.memberId !== st.selfId && this.identity.squadVoiceAlerts && ANNOUNCEMENTS[clean.type] && P.fresh(clean.ts,this.wall(),6000)) {
      const name = S.cleanText(clean.name,16).replace(/[<>]/g,'') || '队员';
      Promise.resolve(this.deps.announce?.(name+'，'+ANNOUNCEMENTS[clean.type],{ttl:6,priority:1})).catch(()=>{});
    }
    if (st.role === 'member' && (clean.type === 'room.disbanded' ||
      (clean.type === 'member.kicked' && clean.memberId === st.selfId))) {
      this.reset(clean.type === 'room.disbanded' ? 'disbanded':'kicked');
    }
  }
  sendTo(m,type,payload) {
    const st = this.st;
    if (!st?.roster || !m || m.role === 'host') return false;
    if (m.transport === 'lan') return !!m.lan?.push(type === 'event' ? 'squad_event':type,payload);
    const data = type === 'audio' ? {...payload,m:'audio'} : {m:type,[type]:payload};
    return !!st.udp?.sendTo(m.id,data);
  }
  emit(type,m,extra = {}) {
    const st = this.st;
    if (!st?.roster || !m) return;
    const ev = {v:P.V,epoch:st.epoch,roomId:st.roomId,ts:this.wall(),type,eventId:S.genNonce(),
      memberId:m.id,name:m.name,state:type === 'member.offline' ? 'offline' : m.state,...extra};
    this.eventToPanel(ev);
    for (const peer of st.roster.members.values()) {
      if (!peer.online || peer.role === 'host') continue;
      if (peer.id === m.id && (type === 'member.income' || type === 'rescue.request' || ANNOUNCEMENTS[type])) continue;
      this.sendTo(peer,'event',ev);
    }
  }
  detach(member,reason) {
    const st = this.st;
    if (!st?.roster) return;
    if (reason === 'kicked') {
      const ev = {v:P.V,epoch:st.epoch,roomId:st.roomId,ts:this.wall(),type:'member.kicked',
        eventId:S.genNonce(),memberId:member.id,name:member.name,state:'offline'};
      this.sendTo(member,'event',ev);
    }
    member.lan?.close();
    st.udp?.dropPeer(member.id);
    st.rescues.leave(member.id);
    st.markers?.delete(member.id);
    st.forwardQueue.retain(new Set(st.roster.members.keys()));
    this.emit(reason === 'kicked' ? 'member.kicked':'member.left',member);
    this.broadcastRoom();
  }
  broadcastRoom() {
    const st = this.st;
    if (!st?.roster || st.closing) return;
    const room = {v:P.V,type:'squad.room',active:true,epoch:st.epoch,roomId:st.roomId,roomName:st.roomName,
      maxMembers:P.LIMIT,hostId:st.hostId,seq:++st.seq,ts:this.wall(),members:st.roster.list(),rescues:st.rescues.list(),
      markers:this.markerList()};
    st.lastRoom = room;
    this.radio.roster(room.members.map(m=>m.id));
    this.publish();
    for (const m of st.roster.members.values()) if (m.role !== 'host' && m.online) this.sendTo(m,'room',room);
  }
  receiveRoom(raw,transport) {
    const st = this.st;
    if (!st || st.role !== 'member' || !P.sameEpoch(raw,st.epoch) || raw.roomId !== st.roomId ||
        (st.lastRoom && st.lastRoom.seq >= raw.seq)) return false;
    const room = cleanRoom(raw,st.selfId,st.hostId);
    if (!room) return false;
    // 路径切换可能先于下一个 100ms 定时检查，仍须清掉发射许可和收入基准。
    const interrupted = !!st.lastRoom && (this.clock()-st.lastRoomAt > P.STALE_MS || transport !== st.transport);
    if (interrupted) this.radio.setOnline(false);
    if (interrupted || ['stale','offline'].includes(st.connection) || transport !== st.transport) this.income.reset();
    // 进程重新打开或切换通道时从房主已接收的最高序号继续。
    const previousRevision = room.members.find(m=>m.id === st.selfId)?.rev;
    if (Number.isSafeInteger(previousRevision)) st.summaryRev = Math.max(st.summaryRev,previousRevision);
    st.lastRoom = room;
    st.lastRoomAt = this.clock();
    st.transport = transport;
    st.connection = transport === 'relay' ? 'fallback':'connected';
    this.error = '';
    this.hint = transport === 'relay' ? '正在通过加密中继连接':'';
    this.radio.roster(room.members.map(m=>m.id));
    this.radio.setOnline(true);
    this.publish();
    return true;
  }
  stale() {
    if (this.st?.role !== 'member') return;
    const st = this.st;
    st.connection = this.clock()-st.lastRoomAt > P.OFFLINE_MS ? 'offline':'stale';
    this.error = 'offline';
    this.hint = P.HINT.offline;
    this.income.reset();
    this.radio.setOnline(false);
    this.publish();
  }

  initCommon(st) {
    st.summaryRev = 0;
    st.lastBeat = -Infinity;
    st.collector = new Summary.SummaryCollector({id:st.selfId,role:st.role,getAlias:()=>this.identity.alias,
      getRadio:()=>this.radio.state()});
    if (this.lastFrame && this.wall()-this.latestAt <= P.STALE_MS) st.collector.ingest(this.lastFrame,this.latestAt);
    this.income.reset();
    this.events.clear();
    this.error = '';
    this.hint = '';
    if (st.role === 'host') st.markers ??= new Map();
    this.st = st;
    this.radio.begin(st.epoch,st.selfId);
    this.deps.radioProbe?.();
  }
  updatePreferences(body,fields = ['alias','shareIncome','squadVoiceAlerts']) {
    const patch = {};
    for (const key of fields) {
      if (!Object.hasOwn(body,key)) continue;
      if (key === 'alias') {
        if (typeof body.alias !== 'string') return P.fail('bad_request');
        patch.alias = S.cleanText(body.alias);
      } else if (key === 'relay') {
        if (typeof body.relay !== 'string' || (body.relay && !S.cleanRelay(body.relay))) return P.fail('bad_request','中继地址应为主机名:端口');
        patch.relay = S.cleanRelay(body.relay);
      } else {
        if (typeof body[key] !== 'boolean') return P.fail('bad_request');
        patch[key] = body[key];
      }
    }
    if (!Object.keys(patch).length) return null;
    const old = this.identity;
    try { this.identity = this.store.updateIdentity(patch); } catch { return P.fail('save_failed'); }
    if (old.shareIncome !== this.identity.shareIncome) this.income.reset();
    return null;
  }
  config(body,deviceId) {
    const result = this.updatePreferences(body);
    if (result) return result;
    this.beat();
    return this.getState(deviceId);
  }
  refreshInvite(st = this.st) {
    if (!st?.roster) return;
    const endpoints = this.deps.lanIPs || C.lanIPv4();
    const ips = endpoints.length ? endpoints : ['127.0.0.1'];
    const ep = ips.slice(0,6).map(ip=>C.epFor(ip,st.udp?.boundPort || 0));
    if (st.udp?.stunEp) ep.push(st.udp.stunEp);
    const fixed = S.cleanRelay(this.deps.publicEndpoint || process.env.SB_SQUAD_PUBLIC_ADDR);
    if (fixed) ep.push(fixed);
    st.invite = C.encodeInvite({...P.header(st.epoch),r:st.roomId,c:st.code,n:st.roomName,
      id:st.hostId,pk:C.b64u(st.key.pubRaw),ep:Array.from(new Set(ep)),hp:this.httpPort,
      relay:st.relay,exp:st.expiresAt,lan:ips.slice(0,6)});
  }
  getInvite() {
    const st = this.st;
    if (!st?.roster) return P.fail('not_host');
    return {ok:true,invite:st.invite,roomId:st.roomId,code:st.code,expiresAt:st.expiresAt};
  }
  rotate(deviceId) {
    const st = this.st;
    if (!st?.roster) return P.fail('not_host');
    let code;
    do { code = S.genCode(); } while (code === st.code);
    st.code = code;
    st.roster.code = code;
    st.roster.blocked.clear();
    if (st.udp) st.udp.code = code;
    st.expiresAt = this.wall()+INVITE_TTL_MS;
    this.refreshInvite();
    return this.getState(deviceId);
  }
  kick(body,deviceId) {
    const st = this.st;
    if (!st?.roster) return P.fail('not_host');
    if (!st.roster.drop(body?.memberId,'kicked')) return P.fail('not_found');
    return this.getState(deviceId);
  }
  async setRelay(body,deviceId) {
    if (!Object.hasOwn(body,'relay')) return P.fail('bad_request');
    const result = this.updatePreferences(body,['relay']);
    if (result) return result;
    const st = this.st;
    if (st) {
      st.relay = this.identity.relay;
      await (st.udp || st.link)?.setRelay?.(st.relay);
      if (this.st === st) this.refreshInvite();
    }
    return this.getState(deviceId);
  }
  admit(body,transport) {
    const st = this.st;
    if (!st?.roster || st.closing) return P.fail('not_host');
    if (this.wall() >= st.expiresAt) {
      st.roster.tick();
      if (!st.roster.members.has(body?.memberId)) return P.fail('expired');
    }
    const result = st.roster.admit(body,transport);
    if (!result.ok) return result;
    const m = result.member;
    if (transport !== 'lan' && m.lan) { m.lan.close(); m.lan = null; }
    if (transport === 'lan') st.udp?.dropPeer(m.id);
    return result;
  }
  async create(body = {},deviceId = '',authorized = ()=>true) {
    if (this.operation) return P.fail('busy');
    if (this.st) return P.fail('already_in_room');
    const result = this.updatePreferences(body,['alias','shareIncome','relay']);
    if (result) return result;
    const operation = {deviceId};
    this.operation = operation;
    const id = S.genHostId();
    const st = {role:'host',roomId:S.genRoomId(),selfId:id,hostId:id,epoch:S.genNonce(),key:C.generateKeyPair(),
      code:S.genCode(),expiresAt:this.wall()+INVITE_TTL_MS,
      roomName:S.cleanText(body.roomName,48) || (this.identity.alias || '机长')+' 的小队',
      transport:'local',connection:'connected',relay:this.identity.relay || this.envRelay(),
      seq:0,forwarded:0,markers:new Map(),forwardQueue:new FrameQueue(this.wall)};
    const deps = {epoch:st.epoch,hostId:id,alias:this.identity.alias || '房主',code:st.code,
      clock:this.clock,wall:this.wall,emit:(...args)=>{ if (this.st === st) this.emit(...args); },
      remove:(m,reason)=>{ if (this.st === st) this.detach(m,reason); }};
    st.roster = new P.Roster(deps);
    st.rescues = new P.RescueBook({...deps,members:st.roster.members,ttl:this.deps.rescueTTL});
    const udp = new UdpHost({roomId:st.roomId,hostId:id,epoch:st.epoch,code:st.code,
      privRaw:st.key.privRaw,pubRaw:st.key.pubRaw,address:this.deps.bindAddress,port:this.port,relayKey:this.deps.relayKey,
      onStun:()=>{ if (this.st === st) this.refreshInvite(); },
      onHello:({memberId,transport,payload})=>{
        if (this.st !== st || memberId !== payload.memberId) return P.fail('not_host');
        const r = this.admit(payload,transport);
        return r.ok ? {ok:true,session:r.member.session} : r;
      },
      onAdmitted:()=>{ if (this.st === st) this.broadcastRoom(); },
      onSummary:d=>this.udpMessage(st,'summary',d),onAudio:d=>this.udpMessage(st,'audio',d),
      onCommand:d=>this.udpMessage(st,'command',d),onLeave:d=>this.udpMessage(st,'leave',d)});
    operation.link = udp;
    try {
      try {
        await udp.start(st.relay);
        st.udp = udp;
        // STUN 探测移出创建路径：后台执行，onStun 回调到达后 refreshInvite 覆盖并广播新邀请。
        udp.probeStun().catch(() => {});
      } catch { udp.stop(); st.udp = null; }
      if (this.operation !== operation || !authorized()) { udp.stop(); return P.fail('not_authorized'); }
      // probeStun 未完成时也保证 create 返回带 invite：先用本机候选生成，STUN 到达后覆盖。
      this.refreshInvite(st);
      this.initCommon(st);
      if (!st.udp) this.hint = 'UDP 端口不可用，仍可使用局域网地址和小队码加入';
      else if (st.udp.stunSymmetric && !st.relay) this.hint = '当前网络的端口映射不稳定，已自动启用云端中继';
      this.refreshInvite();
      this.beat();
      return this.getState(deviceId);
    } finally { if (this.operation === operation) this.operation = null; }
  }
  async join(body = {},deviceId = '',authorized = ()=>true) {
    if (this.operation) return P.fail('busy');
    if (this.st && (!body.auto || (this.st.roster && this.st.roster.members.size > 1))) return P.fail('already_in_room');
    const text = String(body.inviteCode ?? body.invite ?? '').trim();
    const mode = this.deps.forceRelay || process.env.SB_SQUAD_FORCE_RELAY === '1' ? 'relay' : body.transport || 'auto';
    if (!['auto','lan','p2p','relay'].includes(mode)) return P.fail('bad_request');
    let inv = null,lan = null;
    if (text) {
      const invite = text.match(/SBX\d+Z?-[A-Za-z0-9_-]+/)?.[0];
      if (invite && !C.isInvitePrefix(invite)) return P.fail('upgrade_required');
      inv = C.decodeInvite(invite);
      if (!inv) return P.fail('bad_code');
      if (!P.compatible(inv)) return P.fail('upgrade_required');
      if (inv.exp && this.wall() > inv.exp) return P.fail('expired');
      if (mode === 'auto' || mode === 'lan') {
        const local = inv.lan?.find(isLan) || inv.ep.map(C.parseHostPort).find(hp=>hp && isLan(hp.host))?.host;
        if (local && inv.hp) lan = {host:local,port:inv.hp};
      }
    } else {
      const host = String(body.host || '').trim();
      const code = String(body.code || '').trim();
      lan = C.parseHostPort(host.includes(':') ? host : host+':8787');
      if (!lan || !/^\d{6}$/.test(code) || !['auto','lan'].includes(mode)) return P.fail('bad_request','请提供局域网地址和六位小队码，跨网连接请使用新版邀请');
    }
    if (mode === 'lan' && !lan) return P.fail('unreachable','邀请中没有可用的局域网地址');
    const saved = this.updatePreferences(body,['alias','shareIncome','relay']);
    if (saved) return saved;
    if (this.st) await this.leave();
    const operation = {deviceId};
    this.operation = operation;
    const id = this.identity.memberId;
    const st = {role:'member',selfId:id,hostId:inv?.id || '',epoch:inv?.epoch || '',roomId:inv?.r || '',
      relay:inv?.relay || this.identity.relay || this.envRelay() || '',connection:'joining',transport:'',lastRoomAt:0};
    const options = {
      memberId:id,hostId:st.hostId,epoch:st.epoch,roomId:st.roomId,name:this.alias(id),
      proof:inv ? S.resumeProof(this.identity,inv.epoch) : '',resumeProof:epoch=>S.resumeProof(this.identity,epoch),code:inv?.c || String(body.code).trim(),hostPubB64:inv?.pk || '',
      address:this.deps.bindAddress,relayKey:this.deps.relayKey,
      onEvent:ev=>{ if (this.st === st) this.eventToPanel(ev); },
      onAudio:frame=>{ if (this.st === st) this.radio.receive(frame); },
      onResult:msg=>{ if (this.st === st) this.commandResult(msg); },
      onStale:()=>{ if (this.st === st) this.stale(); },
      onFatal:code=>{ if (this.st === st) this.reset(code); },
      onRoom:(room,transport)=>{
        if (this.operation === operation && !this.st) {
          if (!authorized() || !P.sameEpoch(room,st.epoch) || room.roomId !== st.roomId ||
              !cleanRoom(room,st.selfId,st.hostId)) return false;
          this.initCommon(st);
        }
        return this.st === st && this.receiveRoom(room,transport);
      }
    };
    try {
      if (lan) {
        const link = new LanLink({...options,hostPort:lan});
        operation.link = st.link = link;
        try {
          const data = await link.hello(inv && mode === 'auto' ? 1400 : 3000);
          st.epoch = link.epoch;
          st.hostId = link.hostId;
          st.roomId = link.roomId;
          if (!options.onRoom(data.room,'lan')) { link.active = true; await link.leave(); throw codedError('not_authorized'); }
          link.startEvents();
        } catch (err) {
          link.close();
          st.link = null;
          if (!inv || mode === 'lan' || !['unreachable','not_host','upgrade_required'].includes(err.code)) throw err;
        }
      }
      if (!st.link) {
        if (!authorized() || this.operation !== operation) throw codedError('not_authorized');
        const key = C.generateKeyPair();
        const link = new UdpMember({...options,privRaw:key.privRaw,pubRaw:key.pubRaw,candidates:inv.ep,
          relayAddr:mode === 'p2p' ? '' : st.relay,forceRelay:mode === 'relay'});
        operation.link = st.link = link;
        await link.start(this.deps.joinTimeout || 8500);
      }
      if (this.st !== st || !authorized()) { if (this.st === st) await this.leave(); throw codedError('not_authorized'); }
      this.beat();
      return this.getState(deviceId);
    } catch (err) {
      st.link?.close();
      const code = Object.hasOwn(P.HINT,err.code) ? err.code : 'unreachable';
      if (this.operation === operation) { this.error = code; this.hint = err.hint || P.HINT[code]; }
      return P.fail(code,err.hint);
    } finally { if (this.operation === operation) this.operation = null; }
  }

  // 远程 LAN API 只接收星桥间协议。禁用旧端通过小队码直接订阅快照或音频。
  remote(route,body,ip,req,res) {
    const fail = (code,hint)=>P.fail(code,hint);
    const now = this.clock();
    const f = this.remoteFails.get(ip);
    if (f?.count >= 10 && now - f.at < 60000) return fail('rate_limited');
    const invalid = code=>{
      const item = f && now-f.at < 60000 ? f : {at:now,count:0};
      item.count++;
      if (this.remoteFails.size >= 512) this.remoteFails.delete(this.remoteFails.keys().next().value);
      this.remoteFails.set(ip,item);
      return fail(code);
    };
    if (route !== 'events' && (body?.v !== P.V || (['hello','describe'].includes(route) && !P.compatible(body)))) {
      return fail('upgrade_required');
    }
    const st = this.st;
    if (!st?.roster || st.closing) return fail('not_host');
    if (route === 'describe') return {ok:true,...P.header(st.epoch),roomId:st.roomId,hostId:st.hostId,pk:C.b64u(st.key.pubRaw)};
    if (route === 'events') {
      const m = st.roster.members.get(req.headers['x-squad-member']);
      if (!m?.lan || m.transport !== 'lan' || req.headers['x-squad-epoch'] !== st.epoch ||
          !P.tokenValid(m.lan.ticket) || !C.tagEquals(m.lan.ticket,req.headers['x-squad-ticket']) ||
          this.clock() - m.received >= P.RELEASE_MS) return invalid('not_authorized');
      m.lan.open(req,res);
      if (st.lastRoom) this.sendTo(m,'room',st.lastRoom);
      return null;
    }
    if (!P.sameEpoch(body,st.epoch)) return fail('stale_room');
    const id = body.memberId;
    if (!S.isValidId(id,'member')) return invalid('bad_request');
    if (route === 'hello') {
      if (typeof body.pk !== 'string' || body.pk.length !== 43 || !this.recentRequests.first(st.epoch+body.pk)) return invalid('bad_code');
      let lane,inner;
      try {
        lane = new LanChannel(st.key.privRaw,C.b64uDecode(body.pk),st.roomId,st.epoch,st.hostId,id,true);
        inner = lane.read(body.packets);
      } catch { return invalid('bad_code'); }
      if (!inner || id !== inner.memberId || !P.fresh(inner.ts,this.wall(),60000)) return invalid('bad_code');
      const result = this.admit(inner,'lan');
      if (!result.ok) return result.error === 'bad_code' ? invalid('bad_code'):result;
      const m = result.member;
      m.lan?.close();
      m.lan = lane;
      lane.ticket = S.randomHex(24);
      this.broadcastRoom();
      return {ok:true,packets:lane.wrap({ok:true,...P.header(st.epoch),room:st.lastRoom,
        session:m.session,ticket:lane.ticket,heartbeatMs:MEMBER_TICK_MS,maxMembers:P.LIMIT})};
    }
    const lane = st.roster.members.get(id)?.lan;
    if (!lane) return invalid('not_authorized');
    const inner = lane.read(body.packets);
    if (!inner || inner.memberId !== id) return invalid('not_authorized');
    const member = st.roster.authenticate(inner,'lan');
    if (!member) return invalid('not_authorized');
    const result = this.memberMessage(route,member,inner);
    return {ok:true,packets:lane.wrap({...result,v:P.V,epoch:st.epoch})};
  }
  udpMessage(st,route,{memberId,transport,session,payload,latencyMs}) {
    if (this.st !== st || st.closing) return;
    const m = st.roster.authenticate({...payload,memberId,session},transport);
    if (!m) return;
    const result = this.memberMessage(route,m,payload,latencyMs);
    if (route === 'command' && ['rescue','marker'].includes(payload.command?.kind)) {
      st.udp.sendTo(memberId,{m:'result',requestId:payload.command.requestId,result});
    }
  }
  memberMessage(route,m,body,latencyMs = 0) {
    const st = this.st;
    if (route === 'summary') {
      if (!st.roster.apply(m,body.summary,latencyMs)) return P.fail('bad_request');
      return {ok:true};
    }
    if (route === 'audio') return {ok:this.forwardAudio(body,m.id)};
    if (route === 'leave') return {ok:st.roster.drop(m.id,'left')};
    if (route === 'command') {
      const command = body.command;
      if (!P.sameEpoch(command,st.epoch)) return P.fail('stale_room');
      if (command.kind === 'income') return {ok:st.roster.income(m,command)};
      if (command.kind === 'marker') {
        if (!P.opaqueId(command.requestId)) return P.fail('bad_request');
        return this.applyMarker(m.id,command.action,command.marker);
      }
      if (command.kind === 'rescue' && P.opaqueId(command.requestId) && P.fresh(command.ts,this.wall())) {
        const key = m.id+'.'+command.requestId;
        if (st.commandResults?.has(key)) return st.commandResults.get(key);
        const result = st.rescues.handle(m.id,command);
        st.commandResults ??= new Map();
        st.commandResults.set(key,result);
        if (st.commandResults.size > 256) st.commandResults.delete(st.commandResults.keys().next().value);
        if (result.ok) this.broadcastRoom();
        return result;
      }
    }
    return P.fail('bad_request');
  }
  commandResult(msg) {
    const item = this.pending.get(msg?.requestId);
    if (!item || item.epoch !== this.st?.epoch) return;
    const result = msg.result;
    let clean = null;
    if (result?.ok) {
      const rescue = cleanRescue(result.rescue);
      if (rescue) clean = {ok:true,rescue};
      else if (result.cleared === true) clean = {ok:true,cleared:true};
      else {
        const marker = cleanMarkerView(result.marker,item.memberId || this.st?.selfId);
        if (marker) clean = {ok:true,marker};
      }
    }
    item.finish(clean || P.fail(Object.hasOwn(P.HINT,result?.error) ? result.error : 'bad_request'));
  }
  markerView(memberId,record) {
    const m = this.st?.roster?.members.get(memberId);
    if (!m || !record) return null;
    return {memberId:m.id,name:m.name,title:record.title,nodeId:record.nodeId,system:record.system,
      x:record.x,y:record.y,ts:record.ts};
  }
  markerList() {
    const st = this.st;
    if (!st?.roster || !st.markers) return [];
    const list = [];
    for (const [id,record] of st.markers) {
      const view = this.markerView(id,record);
      if (view) list.push(view);
    }
    return list.sort((a,b)=>a.ts-b.ts || a.memberId.localeCompare(b.memberId));
  }
  applyMarker(memberId,action,marker) {
    const st = this.st;
    if (!st?.roster || st.closing) return P.fail('not_member');
    if (!st.roster.members.has(memberId)) return P.fail('not_member');
    st.markers ??= new Map();
    if (action === 'set') {
      const clean = cleanMarker(marker);
      if (!clean) return P.fail('bad_request','小队标记格式不正确');
      const record = {...clean,ts:this.wall()};
      st.markers.set(memberId,record);
      this.broadcastRoom();
      return {ok:true,marker:this.markerView(memberId,record),seq:st.seq};
    }
    if (action === 'clear') {
      const had = st.markers.delete(memberId);
      if (had) this.broadcastRoom();
      return {ok:true,cleared:true,seq:st.seq};
    }
    return P.fail('bad_request','小队标记动作无效');
  }
  markerResult(result,st = this.st) {
    if (result?.ok && result.cleared === true) return {ok:true,cleared:true,seq:st?.seq};
    const marker = cleanMarkerView(result?.marker,st?.selfId);
    if (result?.ok && marker) return {ok:true,marker,seq:Number.isSafeInteger(result.seq) ? result.seq : st?.seq};
    return P.fail(Object.hasOwn(P.HINT,result?.error) ? result.error : 'bad_request');
  }
  async marker(body,deviceId) {
    const st = this.st;
    if (!st || st.closing) return P.fail('not_member');
    if (typeof body?.epoch !== 'string' || !body.epoch || body.epoch !== st.epoch) return P.fail('stale_room');
    if (body.action !== 'set' && body.action !== 'clear') return P.fail('bad_request','小队标记动作无效');
    let marker = null;
    if (body.action === 'set') {
      marker = cleanMarker(body.marker);
      if (!marker) return P.fail('bad_request','小队标记格式不正确');
    }
    // 只允许以当前认证成员身份操作；忽略请求体里的 memberId 等额外字段。
    if (st.role === 'host') return this.applyMarker(st.selfId,body.action,marker);
    if (!st.link || !this.radio.online) return P.fail('offline');
    const command = {v:P.V,epoch:st.epoch,ts:this.wall(),kind:'marker',action:body.action,
      requestId:S.genNonce(),...(marker ? {marker} : {})};
    if (st.transport === 'lan') {
      const result = await st.link.sendCommand(command);
      if (this.st !== st) return P.fail('stale_room');
      return this.markerResult(result,st);
    }
    if (this.pending.size >= 16) return P.fail('busy');
    return new Promise(resolve=>{
      let attempts = 0;
      const item = {epoch:st.epoch,deviceId,memberId:st.selfId,kind:'marker',finish:result=>{
        clearTimeout(item.timer);
        this.pending.delete(command.requestId);
        resolve(result);
      }};
      const send = ()=>{
        if (this.st !== st || !st.link || !this.radio.online || ++attempts > 4) { item.finish(P.fail('offline')); return; }
        st.link.sendCommand(command);
        item.timer = setTimeout(send,550);
      };
      this.pending.set(command.requestId,item);
      send();
    });
  }
  async rescue(body,deviceId) {
    const st = this.st;
    if (!st || st.closing) return P.fail('not_member');
    if (body.epoch && body.epoch !== st.epoch) return P.fail('stale_room');
    if (!['request','accept','cancel','withdraw'].includes(body.action) ||
        (body.action !== 'request' && !P.opaqueId(body.id))) return P.fail('bad_request');
    const command = {v:P.V,epoch:st.epoch,ts:this.wall(),kind:'rescue',action:body.action,
      id:body.id || S.genNonce(),requestId:S.genNonce()};
    if (!P.opaqueId(command.id)) return P.fail('bad_request');
    if (st.role === 'host') {
      const result = st.rescues.handle(st.selfId,command);
      if (result.ok) this.broadcastRoom();
      return result;
    }
    if (!this.radio.online || !st.link) return P.fail('offline');
    if (st.transport === 'lan') return st.link.sendCommand(command);
    if (this.pending.size >= 16) return P.fail('busy');
    return new Promise(resolve=>{
      let attempts = 0;
      const item = {epoch:st.epoch,deviceId,memberId:st.selfId,kind:'rescue',finish:result=>{
        clearTimeout(item.timer);
        this.pending.delete(command.requestId);
        resolve(result);
      }};
      const send = ()=>{
        if (this.st !== st || !st.link || !this.radio.online || ++attempts > 4) { item.finish(P.fail('offline')); return; }
        st.link.sendCommand(command);
        item.timer = setTimeout(send,550);
      };
      this.pending.set(command.requestId,item);
      send();
    });
  }
  onFrame(frame) {
    const st = this.st;
    if (!frame) {
      this.frameSeq = null;
      this.lastFrame = null;
      this.latestAt = 0;
      this.income.reset();
      st?.collector.reset();
      return;
    }
    const seq = P.integer(frame?.header?.sequence ?? frame?.sequence ?? frame?.seq);
    if (seq !== null && this.frameSeq !== null && seq <= this.frameSeq) return;
    if (seq !== null) this.frameSeq = seq;
    this.lastFrame = frame;
    this.latestAt = this.wall();
    if (!st || st.closing) return;
    st.collector.ingest(frame,this.latestAt);
    const now = this.clock();
    const connected = this.radio.online && (st.role === 'host' || now-st.lastRoomAt <= P.STALE_MS);
    const amount = this.income.sample(frame,this.identity.shareIncome && connected,now);
    if (!amount) return;
    const data = {v:P.V,epoch:st.epoch,kind:'income',eventId:S.genNonce(),amount,ts:this.latestAt};
    if (st.roster) st.roster.income(st.roster.members.get(st.selfId),data);
    else st.link?.sendCommand(data);
  }
  beat() {
    const st = this.st;
    if (!st || st.closing) return;
    st.lastBeat = this.clock();
    const radio = this.radio.state();
    const frame = st.collector.build(this.wall());
    if (frame) st.lastLocation = {location:frame.location,locationPath:frame.locationPath,locationAt:frame.locationAt};
    const summary = frame || {v:P.V,id:st.selfId,role:st.role,name:this.alias(st.selfId),ts:this.wall(),
      telemetryFresh:false,...(st.lastLocation || {})};
    summary.rev = ++st.summaryRev;
    summary.transmitting = radio.transmitting;
    summary.micOn = radio.available && radio.active && radio.micOn;
    summary.speakerOn = radio.available && radio.active && radio.speakerOn;
    if (st.roster) {
      st.roster.apply(st.roster.members.get(st.selfId),summary);
      this.broadcastRoom();
    } else st.link?.sendSummary({summary});
  }
  tick() {
    const st = this.st;
    this.radio.tick();
    if (!st || st.closing) return;
    if (!st.audioProbeAt || this.clock()-st.audioProbeAt >= 4500) {
      st.audioProbeAt = this.clock();
      this.deps.radioProbe?.();
    }
    if (st.roster) {
      const changed = st.roster.tick();
      if (st.rescues.tick() || changed) this.broadcastRoom();
    } else {
      const age = this.clock()-st.lastRoomAt;
      if (age >= P.RELEASE_MS) { this.reset('host_lost'); return; }
      if ((age > P.OFFLINE_MS && st.connection !== 'offline') ||
          (age > P.STALE_MS && !['stale','offline'].includes(st.connection))) this.stale();
    }
    if (this.clock()-st.lastBeat >= MEMBER_TICK_MS) this.beat();
  }
  forwardAudio(data,source) {
    const st = this.st;
    const member = st?.roster?.members.get(source);
    if (!member?.online || member.stale || st.closing) return false;
    const frame = validateFrame(data,st.epoch,source,this.wall());
    if (!frame || !st.forwardQueue.accept(frame)) return false;
    // 房主转发不依赖房主的麦克风、静音或扬声器设置。不向发言者回送。
    for (const peer of st.roster.members.values()) {
      if (peer.id === source || !peer.online || peer.stale) continue;
      if (peer.role === 'host') this.radio.receive(frame);
      else if (this.sendTo(peer,'audio',frame)) st.forwarded++;
    }
    return true;
  }
  localAudio(frame) {
    const st = this.st;
    if (!st || !P.sameEpoch(frame,st.epoch) || frame.from !== st.selfId || st.closing) return false;
    if (st.roster) return this.forwardAudio(frame,st.selfId);
    if (!st.link) return false;
    return st.link.sendAudio(frame) !== false;
  }
  reset(reason = '',silent = false) {
    const st = this.st;
    if (!st) return;
    st.closing = true;
    this.st = null;
    this.events.clear();
    this.income.reset();
    for (const item of this.pending.values()) item.finish(P.fail('stale_room'));
    this.radio.end();
    for (const m of st.roster?.members.values() || []) m.lan?.close();
    st.udp?.stop();
    st.link?.close();
    this.error = ['left','disbanded'].includes(reason) ? '' : reason;
    this.hint = reason === 'left' ? '已离开小队' : P.HINT[reason] || '';
    if (!silent) this.deps.broadcastSquad?.({v:P.V,type:'squad.room',active:false,roomId:st.roomId,
      epoch:st.epoch,ts:this.wall(),reason,message:this.hint});
  }
  async leave(deviceId = '') {
    const st = this.st;
    if (this.operation) {
      const pending = this.operation;
      this.operation = null;
      if (!st || pending.link !== st.link) pending.link?.close();
    }
    if (st?.roster) {
      this.emit('room.disbanded',st.roster.members.get(st.hostId));
      this.reset('disbanded');
    } else if (st) {
      const link = st.link;
      st.link = null;
      this.reset('left');
      await link?.leave();
    }
    return this.getState(deviceId);
  }
  revoke(deviceId) {
    if (this.operation?.deviceId === deviceId) { this.operation.link?.close(); this.operation = null; }
    for (const item of this.pending.values()) if (item.deviceId === deviceId) item.finish(P.fail('not_authorized'));
    this.radio.revoke(deviceId);
  }
  async startRelayServer() {
    if (!this.relayServer) this.relayServer = new RelayServer({port:this.port,address:process.env.SB_SQUAD_RELAY_BIND});
    try { return {ok:true,...await this.relayServer.start()}; } catch { return P.fail('unreachable','受控中继未启动，请检查端口与服务认证设置'); }
  }
  shutdown() {
    clearInterval(this.timer);
    this.relayServer?.stop();
    return this.leave();
  }
}

function createSquad(deps) { return new Squad(deps); }
module.exports = {Squad,createSquad,replyStatus,cleanRoom,cleanEvent,STALE_MS,OFFLINE_MS,INVITE_TTL_MS,MAX_MEMBERS,isValidPcmB64};
