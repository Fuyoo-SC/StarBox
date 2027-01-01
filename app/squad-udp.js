'use strict';
// Beta UDP 星形路由升级为房间协议 v2。握手候选与获准的成员分开，只有房主授予席位后才能收包。
// LAN、UDP、受控中继与云端加密中继共用 Roster。每个成员只走一条当前路径，路径切换不重置包计数器。
// 未配置自建中继（SB_SQUAD_RELAY_ADDR / relay）时，自动启用 Beta v9 的云端多通道中继（CloudLink）。
const dgram = require('node:dgram');
const dns = require('node:dns').promises;
const crypto = require('node:crypto');
const {performance} = require('node:perf_hooks');
const C = require('./squad-crypto');
const S = require('./squad-state');
const P = require('./squad-protocol');
const {RelayServer,relayRegistration,RELAY_EXPIRE_MS,RELAY_FWD_MAX_CHARS,CloudLink,cloudEnabledByEnv} = require('./squad-cloud');
const MEMBER_ID_RE = /^m_[0-9a-f]{8}$/;
const HOST_ID_RE = /^h_[0-9a-f]{8}$/;
const NONCE_RE = /^[0-9a-f]{16,64}$/;

class CounterWindow {
  constructor() { this.max = 0; this.seen = new Set(); }
  check(n) {
    const seq = Number(n);
    if (!Number.isSafeInteger(seq) || seq <= 0 || seq <= this.max - 128 || this.seen.has(seq)) return false;
    this.max = Math.max(this.max,seq);
    this.seen.add(seq);
    if (this.seen.size > 256) for (const v of this.seen) if (v <= this.max - 128) this.seen.delete(v);
    return true;
  }
}
function createPeer(priv,pub,epoch,host) {
  const uplink = C.deriveSessionKey(priv,pub,epoch,'uplink');
  const downlink = C.deriveSessionKey(priv,pub,epoch,'downlink');
  return {tx:host ? downlink : uplink, rx:host ? uplink : downlink,sendCounter:0,window:new CounterWindow(),
    fragments:new C.FragReassembler(),rttMs:0,lastRecvAt:performance.now(),admitted:false};
}
function timer(fn,ms) {
  const handle = setInterval(fn,ms);
  handle.unref();
  return handle;
}
function coded(code,hint) {
  const r = P.fail(code,hint);
  return Object.assign(new Error(r.hint),{code,hint:r.hint});
}
class DatagramLink {
  constructor(options) {
    this.opts = options;
    this.roomId = options.roomId;
    this.epoch = options.epoch;
    this.hostId = options.hostId;
    this.id = options.memberId || options.hostId;
    this.code = options.code;
    this.privRaw = options.privRaw;
    this.pubB64 = C.b64u(options.pubRaw);
    this.address = options.address || '0.0.0.0';
    this.boundPort = 0;
    this.closed = false;
    this.sock = null;
    this.relayAddr = '';
    this.relay = null;
    this.cloud = null;
    this.timers = [];
    this.metrics = {sent:0,received:0,bytesOut:0,bytesIn:0,rejected:0,errors:0,changes:0};
  }
  async bind(port,relayAddr) {
    const sock = dgram.createSocket('udp4');
    this.sock = sock;
    await new Promise((resolve,reject)=>{
      sock.on('error',err=>{
        this.metrics.errors++;
        if (!this.boundPort) reject(err);
      });
      sock.on('message',(msg,src)=>{
        if (this.closed || msg.length > C.MAX_DATAGRAM) return;
        this.metrics.received++;
        this.metrics.bytesIn += msg.length;
        try {
          const j = JSON.parse(msg.toString('utf8'));
          if (!j || j.room !== this.roomId) return;
          if (j.t === 'reg_ok') return;
          this.onMessage(j,src);
        } catch { this.metrics.rejected++; }
      });
      sock.bind(port,this.address,()=>{
        this.boundPort = sock.address().port;
        try { sock.setRecvBufferSize(4*1024*1024); } catch {}
        resolve();
      });
    });
    await this.setRelay(relayAddr);
    if (this.closed) throw coded('closed');
    this.timers.push(timer(()=>this.register(),10000));
  }
  async setRelay(addr) {
    this.relayAddr = S.cleanRelay(addr);
    this.relay = null;
    // W14：云中继最高优先级——只要云端可用就始终启动，自建/自定义中继仅作为云端未就绪/失败时的回退。
    this.startCloud();
    const hp = C.parseHostPort(this.relayAddr);
    if (!hp) return;
    const oldAddr = this.relayAddr;
    try {
      // DNS 解析加 1.5s 超时：超时按解析失败处理走回退（云中继已在 startCloud 启动），不抛未捕获异常。
      const lookup = dns.lookup(hp.host,{family:4}).catch(()=>null);
      const timeout = new Promise((resolve)=>{ const t=setTimeout(()=>resolve(null),1500); if (typeof t.unref === 'function') t.unref(); });
      const hit = await Promise.race([lookup,timeout]);
      if (!hit || !hit.address || this.closed || oldAddr !== this.relayAddr) return;
      this.relay = {address:hit.address,port:hp.port};
      this.register();
    } catch { this.metrics.errors++; }
  }
  cloudAllowed() {
    return cloudEnabledByEnv() && this.opts.cloud !== false &&
      typeof this.code === 'string' && this.code.length > 0 && !!this.roomId && !!this.id;
  }
  startCloud() {
    if (this.closed || this.cloud || !this.cloudAllowed()) return;
    const link = new CloudLink({
      roomId:this.roomId, code:this.code, peerId:this.id, isHost:this.id === this.hostId,
      log:this.opts.log || (()=>{}),
      onState:s=>{
        this.opts.onCloudState?.(s);
        if (s === 'ready' && !this.closed) this.onCloudReady?.();
      },
      onMessage:buf=>this.onCloudMessage(buf),
    });
    this.cloud = link;
    try { link.start(); }
    catch { this.cloud = null; this.metrics.errors++; }
  }
  stopCloud() {
    const cloud = this.cloud;
    this.cloud = null;
    if (cloud) { try { cloud.stop(); } catch {} }
  }
  onCloudMessage(buf) {
    if (this.closed) return;
    let j;
    try { j = JSON.parse(Buffer.isBuffer(buf) ? buf.toString('utf8') : String(buf)); }
    catch { this.metrics.rejected++; return; }
    if (!j || typeof j !== 'object' || j.room !== this.roomId || j.t === 'reg_ok') return;
    this.metrics.received++;
    this.metrics.bytesIn += Buffer.byteLength(JSON.stringify(j));
    try { this.onMessage(j,{viaRelay:true}); }
    catch { this.metrics.rejected++; }
  }
  register() {
    if (this.relay) this.sendRaw(relayRegistration(this.roomId,this.id,this.opts.relayKey),this.relay);
  }
  viaRelay(src) {
    if (src && src.viaRelay) return true;
    return !!this.relay && !!src && src.port === this.relay.port && src.address === this.relay.address;
  }
  sendRaw(obj,target) {
    if (!this.sock || this.closed || !target) return false;
    const data = Buffer.from(JSON.stringify(obj));
    try {
      this.sock.send(data,target.port,target.address,err=>{ if (err) this.metrics.errors++; });
      this.metrics.sent++;
      this.metrics.bytesOut += data.length;
      return true;
    } catch { this.metrics.errors++; return false; }
  }
  sendPacket(obj,to,peer) {
    if (peer.transport === 'relay') {
      if (this.cloud) {
        // W14：云中继最高优先级；云端暂不可用/发送失败时回退到自建中继（若有）。
        const data = JSON.stringify(obj);
        const ok = this.cloud.publish(to,data);
        if (ok) { this.metrics.sent++; this.metrics.bytesOut += Buffer.byteLength(data); return true; }
        if (!this.relay) return false;
      }
      if (!this.relay) return false;
      return this.sendRaw({v:P.V,t:'fwd',room:this.roomId,from:this.id,to,
        payload:C.b64u(Buffer.from(JSON.stringify(obj)))},this.relay);
    }
    return this.sendRaw(obj,peer.rinfo);
  }
  sendPlain(peer,to,obj) {
    if (!peer || this.closed) return false;
    try {
      const packed = C.packMessages(peer.tx,this.roomId,this.id,peer.sendCounter,obj);
      peer.sendCounter = packed.nextCounter;
      return packed.packets.every(packet=>{
        // 握手和已获准的数据通道可以并存。公钥只用于挑选链路，最终身份由房主校验。
        if (obj.m === 'hello') packet.joinKey = this.pubB64;
        return this.sendPacket(packet,to,peer);
      });
    } catch { this.metrics.errors++; return false; }
  }
  decode(peer,packet) {
    if (!peer || packet.v !== P.V) return null;
    const data = C.unpackPacket(peer.rx,packet);
    if (!data || !peer.window.check(packet.n)) { this.metrics.rejected++; return null; }
    peer.lastRecvAt = performance.now();
    return peer.fragments.push(data);
  }
  close(grace = 0) {
    this.closed = true;
    this.stopCloud();
    for (const t of this.timers) clearInterval(t);
    this.timers.length = 0;
    const sock = this.sock;
    this.sock = null;
    const finish = ()=>{ try { sock?.close(); } catch {} };
    if (grace) setTimeout(finish,grace);
    else finish();
  }
}

class UdpHost extends DatagramLink {
  constructor(options) {
    super(options);
    this.peers = new Map();
    this.candidates = new Map();
    this.retired = new P.Recent(2048);
    this.punchRate = new Map();
    this.stunEp = '';
    this.stunSymmetric = false;
    this.probing = false;
  }
  async start(addr) {
    await this.bind(this.opts.port ?? 8788,addr);
    this.timers.push(timer(()=>this.watch(),1500));
    if (C.stunServers().length) this.timers.push(timer(()=>this.probeStun(),15000));
    return {port:this.boundPort};
  }
  async probeStun(timeout = 1400) {
    if (this.closed || !this.sock || this.probing) return '';
    this.probing = true;
    try {
      const hits = (await Promise.all(C.stunServers().slice(0,4).map(s=>
        C.stunQueryOnSocket(this.sock,s,timeout).catch(()=>null)))).filter(x=>x?.address && x.port > 0);
      if (this.closed || !hits.length) return '';
      this.stunSymmetric = new Set(hits.map(x=>x.port)).size > 1;
      const ep = C.epFor(hits[0].address,hits[0].port);
      if (ep !== this.stunEp) { this.stunEp = ep; this.opts.onStun?.(ep); }
      return ep;
    } finally { this.probing = false; }
  }
  watch() {
    const now = performance.now();
    for (const [id,p] of this.candidates) if (now-p.lastRecvAt >= 4500) {
      this.candidates.delete(id);
      this.retired.first(p.pub);
    }
    for (const [id,p] of this.peers) {
      if (!p.admitted && now-p.lastRecvAt >= 4500) this.dropPeer(id);
      else if (p.admitted) this.sendTo(id,{m:'ping',ts:Date.now()});
    }
    for (const [ip,e] of this.punchRate) if (now-e.start > 60000) this.punchRate.delete(ip);
  }
  onMessage(j,src) {
    if (typeof j.from !== 'string' || !MEMBER_ID_RE.test(j.from)) return;
    if (j.t === 'p') return this.onPunch(j,src);
    if (j.t !== 'd') return;
    const candidate = this.candidates.get(j.from);
    const active = this.peers.get(j.from);
    const p = candidate && candidate.pub === j.joinKey ? candidate : active;
    const msg = this.decode(p,j);
    if (!msg) return;
    const transport = this.viaRelay(src) ? 'relay' : 'p2p';
    if (msg.m === 'hello') {
      // 只有成功的新版 hello 才能更换活动路径。
      const result = this.opts.onHello?.({memberId:j.from,transport,payload:msg,latencyMs:p.rttMs});
      if (!result?.ok) {
        const dest = {transport,rinfo:src};
        const saved = {transport:p.transport,rinfo:p.rinfo};
        Object.assign(p,dest);
        this.sendPlain(p,j.from,{m:'error',code:result?.error || 'bad_code',hint:result?.hint});
        Object.assign(p,saved);
        if (p === candidate) { this.candidates.delete(j.from); this.retired.first(p.pub); }
        return;
      }
      if (active && active.transport !== transport) this.metrics.changes++;
      if (active && p !== active) this.retired.first(active.pub);
      if (p === candidate) this.candidates.delete(j.from);
      this.peers.set(j.from,p);
      p.admitted = true;
      p.transport = transport;
      p.rinfo = src;
      p.session = result.session;
      this.opts.onAdmitted?.(j.from);
      return;
    }
    if (!p.admitted || p.transport !== transport || !P.sameEpoch(msg,this.epoch)) return;
    const common = {memberId:j.from,transport,payload:msg,session:p.session,latencyMs:p.rttMs};
    if (msg.m === 'summary') this.opts.onSummary?.(common);
    else if (msg.m === 'audio') this.opts.onAudio?.(common);
    else if (msg.m === 'command') this.opts.onCommand?.(common);
    else if (msg.m === 'leave') this.opts.onLeave?.(common);
    else if (msg.m === 'pong' && Number.isSafeInteger(msg.ts)) p.rttMs = Math.max(0,Math.min(9999,Date.now()-msg.ts));
  }
  onPunch(j,src) {
    if (!NONCE_RE.test(j.nonce) || typeof j.pk !== 'string' || j.pk.length !== 43) return;
    const viaRelay = this.viaRelay(src);
    const now = performance.now();
    if (!viaRelay) {
      let rate = this.punchRate.get(src.address);
      if (!rate || now-rate.start >= 10000) {
        if (!rate && this.punchRate.size >= 512) return;
        rate = {start:now,count:0};
        this.punchRate.set(src.address,rate);
      }
      if (++rate.count > 240) return;
    }
    const path = {transport:viaRelay ? 'relay':'p2p',rinfo:src};
    const reject = code=>this.sendPacket({v:P.V,t:'rejected',room:this.roomId,
      from:this.hostId,to:j.from,nonce:j.nonce,code},j.from,path);
    if (!P.compatible(j)) return reject('upgrade_required');
    if (!P.sameEpoch(j,this.epoch)) return reject('stale_room');
    const id = j.from;
    let p = this.peers.get(id);
    const expected = C.punchTag(this.code,this.roomId,id,j.nonce,j.pk);
    const valid = C.tagEquals(j.tag,expected);
    const known = p?.admitted && p.pub === j.pk && C.tagEquals(j.tag,C.punchTag(p.code,this.roomId,id,j.nonce,j.pk));
    if (!valid && !known) return reject('bad_code');
    if (this.retired.ids.has(j.pk)) return reject('stale_room');
    if (!p || p.pub !== j.pk) {
      const pending = this.candidates.get(id);
      if (pending && pending.pub !== j.pk) return reject('busy');
      if (pending) p = pending;
      else {
        if (this.candidates.size >= 40) return reject('busy');
        p = createPeer(this.privRaw,C.b64uDecode(j.pk),this.epoch,true);
        Object.assign(p,path,{pub:j.pk,code:this.code});
        this.candidates.set(id,p);
      }
    }
    const nonce = S.genNonce();
    this.sendPacket({...P.header(this.epoch),t:'a',room:this.roomId,from:this.hostId,to:id,pk:this.pubB64,
      nonce,request:j.nonce,tag:C.punchAckTag(valid ? this.code : p.code,this.roomId,this.hostId,id,nonce,this.pubB64)},id,path);
  }
  sendTo(id,obj) {
    const p = this.peers.get(id);
    return !!p?.admitted && this.sendPlain(p,id,{...obj,v:P.V,epoch:this.epoch});
  }
  dropPeer(id) {
    const peer = this.peers.get(id);
    if (peer) this.retired.first(peer.pub);
    this.peers.delete(id);
    const pending = this.candidates.get(id);
    if (pending) this.retired.first(pending.pub);
    this.candidates.delete(id);
  }
  hasPeer(id) { return !!this.peers.get(id)?.admitted; }
  get peerCount() { return Array.from(this.peers.values()).filter(p=>p.admitted).length; }
  stop() { this.close(80); this.peers.clear(); }
}

class UdpMember extends DatagramLink {
  constructor(options) {
    super(options);
    this.forceRelay = options.forceRelay ?? process.env.SB_SQUAD_FORCE_RELAY === '1';
    this.targets = this.forceRelay ? [] : Array.from(new Set(options.candidates || [])).slice(0,8)
      .map(C.parseHostPort).filter(Boolean).map(hp=>({address:hp.host,port:hp.port}));
    this.ready = false;
    this.transport = '';
    this.peer = null;
    this.lastRoomAt = -Infinity;
    this.lastPunch = 0;
    this.lastHello = -Infinity;
    this.firstAttempt = 0;
    this.requests = new Map();
    this.onCloudReady = () => { if (!this.closed) this.punch(); };
  }
  async start(timeoutMs = 9000) {
    await this.bind(this.opts.port ?? 0,this.opts.relayAddr);
    if (!this.targets.length && !this.relay && !this.cloud) { this.close(); throw coded('unreachable','缺少可用的直连地址、受控中继或云端中继'); }
    if (this.closed) throw coded('closed');
    this.firstAttempt = performance.now();
    // 云端中继（公网 MQTT 多通道）首次握手可能比局域网慢，与 Beta 一样给足 20 秒窗口。
    const limit = this.cloud ? Math.max(timeoutMs,20000) : timeoutMs;
    return new Promise((resolve,reject)=>{
      this.resolve = resolve;
      this.reject = reject;
      this.startTimer = setTimeout(()=>this.fail('unreachable',
        this.forceRelay ? '受控中继无响应，请检查服务地址和准入设置' : 'UDP 直连和云端中继均未连通，请检查网络后重新加入'),limit);
      this.timers.push(timer(()=>this.punch(),650));
      this.punch();
    });
  }
  punch() {
    const now = performance.now();
    if (this.closed || (this.ready && now-this.lastRoomAt <= P.STALE_MS)) return;
    for (const [nonce,t] of this.requests) if (now-t > 3500) this.requests.delete(nonce);
    const nonce = S.genNonce();
    this.requests.set(nonce,now);
    this.lastPunch = now;
    const msg = {...P.header(this.epoch),t:'p',room:this.roomId,from:this.id,pk:this.pubB64,nonce,
      tag:C.punchTag(this.code,this.roomId,this.id,nonce,this.pubB64)};
    for (const dest of this.targets) this.sendRaw(msg,dest);
    // W14：云端中继为异网连接最高优先级——只要云中继可用就先发云端（即使配置了自建中继）；
    // LAN/UDP 与自建中继仅作为云端未就绪/失败时的并行回退。
    if (this.cloud) this.sendPacket(msg,this.hostId,{transport:'relay'});
    if (this.relay && (!this.targets.length || this.ready || now-this.firstAttempt >= 900)) {
      this.register();
      this.sendPacket(msg,this.hostId,{transport:'relay'});
    }
  }
  onMessage(j,src) {
    if (j.from !== this.hostId || this.closed || (this.forceRelay && !this.viaRelay(src))) return;
    if (j.t === 'rejected' && j.to === this.id && this.requests.has(j.nonce)) {
      if (!this.ready) this.fail(Object.hasOwn(P.HINT,j.code) ? j.code : 'bad_code');
      return;
    }
    if (j.t === 'a') return this.ack(j,src);
    if (j.t !== 'd') return;
    const msg = this.decode(this.peer,j);
    if (!msg) return;
    if (msg.m === 'error') { this.fail(msg.code,msg.hint); return; }
    if (!P.sameEpoch(msg,this.epoch)) return;
    if (msg.m === 'room') {
      if (!P.sameEpoch(msg.room,this.epoch) || !Array.isArray(msg.room.members) ||
          !msg.room.members.some(m=>m.id === this.id)) return;
      if (this.opts.onRoom?.(msg.room,this.transport) === false) return;
      this.lastRoomAt = performance.now();
      this.requests.clear();
      if (!this.ready) {
        this.ready = true;
        clearTimeout(this.startTimer);
        this.resolve?.({transport:this.transport,port:this.boundPort});
        this.resolve = this.reject = null;
      }
    } else if (msg.m === 'event') this.opts.onEvent?.(msg.event);
    else if (msg.m === 'audio') this.opts.onAudio?.(msg);
    else if (msg.m === 'result') this.opts.onResult?.(msg);
    else if (msg.m === 'ping') this.send({m:'pong',ts:msg.ts});
  }
  ack(j,src) {
    if (j.to !== this.id || !this.requests.has(j.request) || j.pk !== this.opts.hostPubB64 ||
        !P.sameEpoch(j,this.epoch) || !P.compatible(j) || !NONCE_RE.test(j.nonce)) return;
    if (!C.tagEquals(j.tag,C.punchAckTag(this.code,this.roomId,this.hostId,this.id,j.nonce,j.pk))) return;
    const now = performance.now();
    if (now-this.lastHello < 500 || (this.ready && now-this.lastRoomAt <= P.STALE_MS)) return;
    this.lastHello = now;
    if (!this.peer) this.peer = createPeer(this.privRaw,C.b64uDecode(j.pk),this.epoch,false);
    const transport = this.viaRelay(src) ? 'relay':'p2p';
    if (this.transport && this.transport !== transport) this.metrics.changes++;
    this.transport = transport;
    Object.assign(this.peer,{transport,rinfo:src});
    this.send({m:'hello',...P.header(this.epoch),memberId:this.id,name:S.cleanText(this.opts.name),
      code:this.code,proof:this.opts.proof});
  }
  send(msg) { return this.sendPlain(this.peer,this.hostId,{...msg,v:P.V,epoch:this.epoch}); }
  sendSummary(payload) { return this.send({m:'summary',...payload}); }
  sendAudio(payload) { return this.send({m:'audio',...payload}); }
  sendCommand(command) { return this.send({m:'command',command}); }
  leave() { if (this.peer && !this.closed) this.send({m:'leave'}); this.close(80); }
  close(grace = 0) {
    clearTimeout(this.startTimer);
    super.close(grace);
    this.reject?.(coded('closed','已结束本次连接'));
    this.resolve = this.reject = null;
  }
  fail(code,hint) {
    if (this.ready) return;
    this.reject?.(coded(code,hint));
    this.resolve = this.reject = null;
    this.close();
  }
}

module.exports = {UdpHost,UdpMember,CounterWindow,RelayServer,MEMBER_ID_RE,HOST_ID_RE,RELAY_EXPIRE_MS,RELAY_FWD_MAX_CHARS};

