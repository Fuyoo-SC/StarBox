'use strict';
/*
 * StarBox 17.0.6Beta 小队 · UDP P2P / 中继（dgram + crypto，零第三方依赖）
 * ---------------------------------------------------------------------------
 * 线协议见 docs/squad-protocol.md 第 8 节：
 *   PUNCH / PUNCH_ACK（HMAC(code) 校验，明文握手不含敏感数据）
 *     → X25519 → HKDF(salt=roomId, info="starbox-squad-v1") → AES-256-GCM
 *     → counter 防重放（128 包滑动窗口，拒绝重复/回退/解密失败）
 *     → 大消息 gzip + base64url + 分片重组（每片独立加密，整包 ≤ 1200 字节）
 *   中继：{t:"reg"} 注册 room:id → rinfo（90s 过期）；{t:"fwd"} 只转发原始密文数据报。
 *
 * 环境变量：
 *   SQUAD_UDP_PORT        host / relay 监听端口（默认 8788；0 表示临时端口）
 *   SB_SQUAD_RELAY_ADDR   host / member 使用的自建中继地址 "host:port"
 *   SB_SQUAD_FORCE_RELAY  "1" 时 member 不走直连候选，只经中继（测试/受限网络）
 *   SB_SQUAD_TRACE        "1" 时把收发数据报（仅密文/握手明文）打到日志，供自测核对无明文泄漏
 */
const dgram = require('dgram');
const dns = require('dns');
const crypto = require('crypto');
const S = require('./squad-crypto');
const { cleanText, cleanRelay } = require('./squad-state');

const MEMBER_ID_RE = /^m_[0-9a-f]{8}$/;
const HOST_ID_RE = /^h_[0-9a-f]{8}$/;
const NONCE_RE = /^[0-9a-f]{8,64}$/;
const RELAY_FWD_MAX_CHARS = 1700;   // fwd 包装（base64url 原数据报）上限
const RELAY_EXPIRE_MS = 90000;

function parseJson(buf) {
  try {
    const j = JSON.parse(buf.toString('utf8'));
    return j && typeof j === 'object' ? j : null;
  } catch (_) { return null; }
}

function isPrivateIPv4(ip) {
  if (!/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return false;
  const p = ip.split('.').map(Number);
  if (p[0] === 10) return true;
  if (p[0] === 192 && p[1] === 168) return true;
  if (p[0] === 172 && p[1] >= 16 && p[1] <= 31) return true;
  return false;
}

/** 接收计数器滑动窗口：接受窗口内乱序，拒绝重复与回退（≤ max-128）。 */
class CounterWindow {
  constructor() {
    this.max = 0;
    this.seen = new Set();
  }
  check(n) {
    const num = Number(n);
    if (!Number.isSafeInteger(num) || num <= 0) return false;
    const floor = this.max - 128;
    if (num <= floor) return false;
    if (this.seen.has(num)) return false;
    this.seen.add(num);
    if (num > this.max) this.max = num;
    if (this.seen.size > 320) {
      const f = this.max - 128;
      for (const v of this.seen) if (v <= f) this.seen.delete(v);
    }
    return true;
  }
  reset() { this.max = 0; this.seen.clear(); }
}

function lookupIp(host) {
  return new Promise((resolve) => {
    dns.lookup(host, { family: 4 }, (err, address) => resolve(err ? '' : address));
  });
}

function closeSocket(sock) {
  if (!sock) return;
  try { sock.close(); } catch (_) {}
}

// ===========================================================================
// 自建中继（SB_SQUAD_RELAY=1 / --squad-relay）
// 只按 room + id 记录 UDP 地址，并原样转发密文数据报；不持有任何会话密钥。
// ===========================================================================
class RelayServer {
  constructor(opts = {}) {
    this.port = Number.isInteger(opts.port) ? opts.port : 8788;
    this.log = opts.log || (() => {});
    this.sock = null;
    this.boundPort = 0;
    this.peers = new Map();   // "room|id" -> { rinfo, at }
    this.timer = null;
    this.traceOn = process.env.SB_SQUAD_TRACE === '1';
    this.fwdCount = 0;
  }

  start() {
    return new Promise((resolve, reject) => {
      const sock = dgram.createSocket('udp4');
      this.sock = sock;
      sock.on('error', (err) => { try { sock.close(); } catch (_) {} reject(err); });
      sock.on('message', (msg, rinfo) => this._onMessage(msg, rinfo));
      sock.bind(this.port, '0.0.0.0', () => {
        try { this.boundPort = sock.address().port; } catch (_) { this.boundPort = this.port; }
        this.timer = setInterval(() => this._expire(), 15000);
        this.log(`[squad-relay] listening on udp ${this.boundPort}`);
        resolve({ port: this.boundPort });
      });
    });
  }

  stop() {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    closeSocket(this.sock);
    this.sock = null;
    this.peers.clear();
  }

  _expire() {
    const now = Date.now();
    for (const [k, v] of this.peers) if (now - v.at > RELAY_EXPIRE_MS) this.peers.delete(k);
  }

  _onMessage(msg, rinfo) {
    const j = parseJson(msg);
    if (!j || j.v !== 1) return;
    const room = cleanText(j.room, 16);
    const id = cleanText(j.id || j.from, 16);
    if (!room || !id) return;
    if (j.t === 'reg') {
      this.peers.set(room + '|' + id, { rinfo: { address: rinfo.address, port: rinfo.port }, at: Date.now() });
      this._send({ v: 1, t: 'reg_ok', room, id }, rinfo);
      return;
    }
    if (j.t === 'fwd') {
      const to = cleanText(j.to, 16);
      const payload = typeof j.payload === 'string' ? j.payload : '';
      if (!to || !payload || payload.length > RELAY_FWD_MAX_CHARS) return;
      const target = this.peers.get(room + '|' + to);
      if (!target) return;
      if (Date.now() - target.at > RELAY_EXPIRE_MS) { this.peers.delete(room + '|' + to); return; }
      const buf = S.b64uDecode(payload);
      if (!buf || !buf.length) return;
      this.fwdCount += 1;
      // 中继日志只记录房间 / 目标 / 来源 / 字节数，绝不包含业务明文
      if (this.traceOn) this.log(`[squad-relay] fwd room=${room} to=${to} from=${cleanText(j.from, 16)} bytes=${buf.length}`);
      try { this.sock.send(buf, target.rinfo.port, target.rinfo.address, () => {}); } catch (_) {}
    }
  }

  _send(obj, rinfo) {
    try { this.sock.send(Buffer.from(JSON.stringify(obj), 'utf8'), rinfo.port, rinfo.address, () => {}); } catch (_) {}
  }
}

// ===========================================================================
// Host 侧 UDP（房主：监听 SQUAD_UDP_PORT，与 1–7 个成员建立加密会话）
// ===========================================================================
class UdpHost {
  constructor(opts = {}) {
    this.roomId = opts.roomId;
    this.code = String(opts.code || '');
    this.hostId = opts.hostId;
    this.privRaw = opts.privRaw;
    this.pubRaw = opts.pubRaw;
    this.pubB64 = S.b64u(this.pubRaw);
    this.port = Number.isInteger(opts.port) ? opts.port : 8788;
    this.log = opts.log || (() => {});
    this.onHello = opts.onHello || null;
    this.onSummary = opts.onSummary || null;
    this.onLeave = opts.onLeave || null;
    this.onPing = opts.onPing || null;
    // v2 对讲机：收到成员加密音频帧（明文已是 320B PCM 的 base64；这里不做任何日志输出）
    this.onAudio = opts.onAudio || null;
    this.peers = new Map();        // memberId -> peer
    this.punchRate = new Map();    // ip -> {t, n}
    this.reassembler = new S.FragReassembler();
    this.relayAddr = '';
    this.relayIp = '';
    this.cloud = opts.cloud || null;   // v8 云端中继（对称型 NAT 也能直连成功）
    this.sock = null;
    this.boundPort = 0;
    this.pingTimer = null;
    this.regTimer = null;
    this.traceOn = process.env.SB_SQUAD_TRACE === '1';
    this.started = false;
    // 17.0.6 修复：在真实监听 socket 上探测 STUN + 15s 保活，保证公网映射持续有效
    this.stunEp = '';
    this.stunTimer = null;
    this._stunBusy = false;
    this.onStun = opts.onStun || null;
    this.stunSymmetric = false;
  }

  async probeStun(timeoutMs = 1500) {
    if (!this.sock || !this.started) return '';
    const list = S.stunServers();
    if (!list.length) return '';
    const rs = await Promise.all(list.map((srv) => S.stunQueryOnSocket(this.sock, srv, timeoutMs).catch(() => null)));
    const hits = rs.filter((r) => r && r.address && r.port > 0);
    // 不同 STUN 目的返回不同公网端口 = 端点相关映射（对称型 NAT）：此时仅靠单边公网端点无法被异网直连打洞
    if (hits.length >= 2 && new Set(hits.map((r) => r.address + ':' + r.port)).size > 1) this.stunSymmetric = true;
    else if (hits.length >= 2) this.stunSymmetric = false;
    const hit = hits[0];
    if (hit) this.stunEp = S.epFor(hit.address, hit.port);
    return this.stunEp || '';
  }

  _stunTick() {
    if (!this.started || !this.sock || this._stunBusy) return;
    this._stunBusy = true;
    this.probeStun(1200).then((ep) => {
      this._stunBusy = false;
      if (ep && this.onStun) { try { this.onStun(ep); } catch (_) {} }
    }).catch(() => { this._stunBusy = false; });
  }

  async start(relayAddr) {
    this.relayAddr = relayAddr || '';
    if (this.cloud) { try { this.cloud.start(); } catch (_) {} }
    if (this.relayAddr) {
      const hp = S.parseHostPort(this.relayAddr);
      if (hp) this.relayIp = await lookupIp(hp.host);
    }
    return new Promise((resolve, reject) => {
      const sock = dgram.createSocket('udp4');
      this.sock = sock;
      sock.on('error', (err) => {
        if (!this.started) { try { sock.close(); } catch (_) {} reject(err); }
      });
      sock.on('message', (msg, rinfo) => this._onMessage(msg, rinfo));
      sock.bind(this.port, '0.0.0.0', () => {
        try { this.boundPort = sock.address().port; } catch (_) { this.boundPort = this.port; }
        this.started = true;
        this.pingTimer = setInterval(() => this._pingAll(), 2000);
        if (this.pingTimer.unref) this.pingTimer.unref();
        this.stunTimer = setInterval(() => this._stunTick(), 15000);
        if (this.stunTimer.unref) this.stunTimer.unref();
        if (this.relayAddr) {
          this._register();
          this.regTimer = setInterval(() => this._register(), 20000);
          if (this.regTimer.unref) this.regTimer.unref();
        }
        resolve({ port: this.boundPort });
      });
    });
  }

  stop() {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
    if (this.stunTimer) { clearInterval(this.stunTimer); this.stunTimer = null; }
    if (this.regTimer) { clearInterval(this.regTimer); this.regTimer = null; }
    if (this.cloud) { try { this.cloud.stop(); } catch (_) {} this.cloud = null; }
    closeSocket(this.sock);
    this.sock = null;
    this.started = false;
    this.peers.clear();
  }

  async setRelay(addr) {
    this.relayAddr = cleanRelay(addr) || '';
    this.relayIp = '';
    if (this.relayAddr) {
      const hp = S.parseHostPort(this.relayAddr);
      if (hp) this.relayIp = await lookupIp(hp.host);
      this._register();
      if (!this.regTimer) {
        this.regTimer = setInterval(() => this._register(), 20000);
        if (this.regTimer.unref) this.regTimer.unref();
      }
      // 通知已连接成员一起切到中继地址（可选控制消息）
      for (const peer of this.peers.values()) this._sendPeer(peer, { m: 'relay', addr: this.relayAddr });
    }
  }

  _trace(dir, obj) {
    if (!this.traceOn) return;
    try { this.log(`[squad-udp] ${dir} ${JSON.stringify(obj)}`); } catch (_) {}
  }

  _isRelayRinfo(rinfo) {
    if (rinfo && rinfo.viaRelay) return true;
    if (!this.relayAddr || !rinfo) return false;
    const hp = S.parseHostPort(this.relayAddr);
    if (!hp || rinfo.port !== hp.port) return false;
    if (this.relayIp) return rinfo.address === this.relayIp;
    return true;
  }

  _rateLimited(ip) {
    const now = Date.now();
    const e = this.punchRate.get(ip);
    if (!e || now - e.t > 1000) { this.punchRate.set(ip, { t: now, n: 1 }); return false; }
    e.n += 1;
    if (this.punchRate.size > 256) {
      for (const [k, v] of this.punchRate) if (now - v.t > 2000) this.punchRate.delete(k);
    }
    return e.n > 5;
  }

  _sendRaw(obj, rinfo) {
    if (!this.sock || !rinfo) return;
    try { this.sock.send(Buffer.from(JSON.stringify(obj), 'utf8'), rinfo.port, rinfo.address, () => {}); } catch (_) {}
  }

  _send(obj, rinfo) {
    this._trace('TX', obj);
    this._sendRaw(obj, rinfo);
  }

  _relayFwd(toId, innerObj) {
    if (this.cloud && !this.relayAddr) {
      try { this.cloud.publish(toId, JSON.stringify(innerObj)); } catch (_) {}
      return;
    }
    const hp = S.parseHostPort(this.relayAddr);
    if (!hp) return;
    const envelope = {
      v: 1, t: 'fwd', room: this.roomId, to: toId, from: this.hostId,
      payload: S.b64u(Buffer.from(JSON.stringify(innerObj), 'utf8')),
    };
    this._trace('TX-FWD', envelope);
    this._sendRaw(envelope, { address: this.relayIp || hp.host, port: hp.port });
  }

  _register() {
    if (!this.relayAddr) return;
    const hp = S.parseHostPort(this.relayAddr);
    if (!hp) return;
    const reg = { v: 1, t: 'reg', room: this.roomId, id: this.hostId };
    this._sendRaw(reg, { address: this.relayIp || hp.host, port: hp.port });
  }

  _onMessage(msg, rinfo) {
    const j = parseJson(msg);
    if (!j) return;
    if (j.t === 'p') { this._onPunch(j, rinfo); return; }
    if (j.t === 'd') { this._onData(j, rinfo); return; }
    if (j.t === 'fwd') {
      // 兼容中继直接把 fwd 丢给目标（本实现中继会解开后原样发原数据报，这里兜底再解一层）
      if (j.room === this.roomId && typeof j.payload === 'string' && j.payload.length <= RELAY_FWD_MAX_CHARS) {
        const inner = parseJson(S.b64uDecode(j.payload));
        if (inner) this._onMessage(Buffer.from(JSON.stringify(inner), 'utf8'), rinfo);
      }
      return;
    }
    if (j.t === 'reg_ok') {
      if (this.traceOn) this.log(`[squad-udp] relay registered room=${this.roomId} id=${this.hostId}`);
    }
  }

  _onPunch(j, rinfo) {
    if (j.v !== 1 || j.room !== this.roomId) return;
    const from = String(j.from || '');
    if (!MEMBER_ID_RE.test(from)) return;
    const pk = String(j.pk || '');
    const nonce = String(j.nonce || '');
    if (!NONCE_RE.test(nonce)) return;
    let pkRaw;
    try { pkRaw = S.b64uDecode(pk); } catch (_) { pkRaw = null; }
    if (!pkRaw || pkRaw.length !== 32) return;
    const expect = S.punchTag(this.code, this.roomId, from, nonce, pk);
    if (!S.tagEquals(j.tag, expect)) { this._trace('DROP punch bad-tag', { from }); return; }
    const viaRelay = this._isRelayRinfo(rinfo);
    if (!viaRelay && this._rateLimited(rinfo.address)) { this._trace('DROP punch rate-limit', { from, ip: rinfo.address }); return; }
    let key;
    try { key = S.deriveSessionKey(this.privRaw, pkRaw, this.roomId); } catch (_) { return; }
    let peer = this.peers.get(from);
    if (!peer || !peer.key.equals(key)) {
      peer = {
        memberId: from,
        rinfo: { address: rinfo.address, port: rinfo.port },
        transport: viaRelay ? 'relay' : 'p2p',
        key,
        sendCounter: 0,
        window: new CounterWindow(),
        lastRecvAt: Date.now(),
        rttMs: 0,
      };
      this.peers.set(from, peer);
    } else {
      peer.rinfo = { address: rinfo.address, port: rinfo.port };
      peer.transport = viaRelay ? 'relay' : 'p2p';
    }

    const aNonce = crypto.randomBytes(8).toString('hex');
    const ack = {
      v: 1, t: 'a', room: this.roomId, from: this.hostId, to: from,
      pk: this.pubB64, nonce: aNonce,
      tag: S.punchAckTag(this.code, this.roomId, this.hostId, from, aNonce, this.pubB64),
    };
    if (viaRelay) this._relayFwd(from, ack);
    else this._send(ack, peer.rinfo);
  }

  _onData(j, rinfo) {
    if (j.v !== 1 || j.room !== this.roomId) return;
    const from = String(j.from || '');
    const peer = this.peers.get(from);
    if (!peer) return;
    const n = Number(j.n);
    if (!Number.isSafeInteger(n) || n <= 0) return;
    // 先用会话密钥认证解密（篡改 1 bit 会在这里失败，不消耗计数器），再做防重放窗口检查
    const plain = S.unpackPacket(peer.key, j);
    if (!plain) { this._trace('DROP decrypt', { from, n }); return; }
    if (!peer.window.check(n)) { this._trace('DROP replay', { from, n }); return; }
    peer.lastRecvAt = Date.now();
    const viaRelay = this._isRelayRinfo(rinfo);
    if (viaRelay) {
      peer.transport = 'relay';
      peer.rinfo = { address: rinfo.address, port: rinfo.port };
    } else {
      peer.transport = 'p2p';
      peer.rinfo = { address: rinfo.address, port: rinfo.port };
    }
    const msg = this.reassembler.push(plain);
    if (!msg) return;
    this._onPlain(peer, msg);
  }

  _onPlain(peer, msg) {
    const m = msg.m;
    if (m === 'hello') {
      if (this.onHello) this.onHello({ memberId: peer.memberId, payload: msg, transport: peer.transport, latencyMs: Math.round(peer.rttMs || 0) });
    } else if (m === 'summary') {
      if (this.onSummary) this.onSummary({ memberId: peer.memberId, payload: msg, transport: peer.transport, latencyMs: Math.round(peer.rttMs || 0) });
    } else if (m === 'leave') {
      this.peers.delete(peer.memberId);
      if (this.onLeave) this.onLeave({ memberId: peer.memberId });
    } else if (m === 'audio') {
      if (typeof msg.pcm === 'string' && msg.pcm.length > 0 && msg.pcm.length <= 700) {
        if (this.onAudio) this.onAudio({ memberId: peer.memberId, payload: msg, transport: peer.transport });
      }
    } else if (m === 'ping') {
      this._sendPeer(peer, { m: 'pong', ts: msg.ts });
    } else if (m === 'pong') {
      const ts = Number(msg.ts);
      if (Number.isFinite(ts)) peer.rttMs = Math.max(0, Math.min(9999, Date.now() - ts));
      if (this.onPing) this.onPing({ memberId: peer.memberId, latencyMs: Math.round(peer.rttMs) });
    }
  }

  _sendPeer(peer, plainObj) {
    if (!peer || !peer.key) return;
    let packed;
    try { packed = S.packMessages(peer.key, this.roomId, this.hostId, peer.sendCounter, plainObj); } catch (_) { return; }
    peer.sendCounter = packed.nextCounter;
    for (const pkt of packed.packets) {
      if (peer.transport === 'relay' && (this.relayAddr || this.cloud)) this._relayFwd(peer.memberId, pkt);
      else this._send(pkt, peer.rinfo);
    }
  }

  /** 广播 RoomSnapshot（不含 selfId）给所有已握手成员。 */
  broadcastRoom(snapshot) {
    for (const peer of this.peers.values()) this._sendPeer(peer, { m: 'room', room: snapshot });
  }

  broadcastEvent(ev) {
    for (const peer of this.peers.values()) this._sendPeer(peer, { m: 'event', event: ev });
  }

  /**
   * v2 对讲机：房主星型转发一帧音频给所有已握手成员（可排除发送者自己）。
   * 帧（320B PCM → 432 字符 base64）加密后仍是单个 ≤1200B 数据报，不分片。
   */
  broadcastAudio(fromId, pcm, seq, exceptId) {
    for (const peer of this.peers.values()) {
      if (exceptId && peer.memberId === exceptId) continue;
      this._sendPeer(peer, { m: 'audio', from: fromId || this.hostId, seq: Number(seq) || 0, pcm });
    }
  }

  sendTo(memberId, plainObj) {
    const peer = this.peers.get(memberId);
    if (peer) this._sendPeer(peer, plainObj);
  }

  /** 踢人用：发送 member.kicked / kicked 后立即遗忘该成员。 */
  kickPeer(memberId, ev) {
    const peer = this.peers.get(memberId);
    if (!peer) return;
    this._sendPeer(peer, { m: 'event', event: ev });
    this._sendPeer(peer, { m: 'kicked', event: ev });
    this.peers.delete(memberId);
  }

  dropPeer(memberId) { this.peers.delete(memberId); }

  /** 解散时通知所有成员。 */
  disband(ev) {
    for (const peer of this.peers.values()) {
      this._sendPeer(peer, { m: 'event', event: ev });
      this._sendPeer(peer, { m: 'disbanded', event: ev });
    }
  }

  hasPeer(memberId) { return this.peers.has(memberId); }
  peerTransport(memberId) {
    const p = this.peers.get(memberId);
    return p ? p.transport : '';
  }
  get peerCount() { return this.peers.size; }

  _pingAll() {
    const ts = Date.now();
    for (const peer of this.peers.values()) this._sendPeer(peer, { m: 'ping', ts });
  }
}

// ===========================================================================
// Member 侧 UDP（成员：随机源端口，直连候选 + 中继同时打洞）
// ===========================================================================
class UdpMember {
  constructor(opts = {}) {
    this.roomId = opts.roomId;
    this.code = String(opts.code || '');
    this.memberId = opts.memberId;
    this.name = cleanText(opts.name, 24);
    this.version = String(opts.version || '');
    this.privRaw = opts.privRaw;
    this.pubRaw = opts.pubRaw;
    this.pubB64 = S.b64u(this.pubRaw);
    this.hostId = opts.hostId;
    this.hostPubB64 = String(opts.hostPubB64 || '');
    this.sourcePort = Number.isInteger(opts.port) ? opts.port : 0;
    this.log = opts.log || (() => {});
    this.onRoom = opts.onRoom || null;
    this.onEvent = opts.onEvent || null;
    this.onKicked = opts.onKicked || null;
    this.onDisbanded = opts.onDisbanded || null;
    this.onLatency = opts.onLatency || null;
    this.onAudio = opts.onAudio || null;   // v2 对讲机：房主转发来的音频帧 {m:'audio', from, seq, pcm}
    this.relayAddr = cleanRelay(opts.relayAddr) || '';
    this.relayIp = '';
    this.cloud = opts.cloud || null;   // v8 云端中继（对称型 NAT 也能直连成功）
    this.forceRelay = process.env.SB_SQUAD_FORCE_RELAY === '1';
    this.targets = [];
    const cands = Array.isArray(opts.candidates) ? opts.candidates : [];
    const seen = new Set();
    const add = (ep) => {
      const hp = S.parseHostPort(ep);
      if (!hp) return;
      const key = hp.host + ':' + hp.port;
      if (seen.has(key)) return;
      seen.add(key);
      this.targets.push({ address: hp.host, port: hp.port });
    };
    if (!this.forceRelay) {
      for (const ep of cands) {
        add(ep);
        const hp = S.parseHostPort(ep);
        if (hp && (isPrivateIPv4(hp.host) || /^(localhost)$/i.test(hp.host))) add('127.0.0.1:' + hp.port);
      }
    }
    this.sock = null;
    this.boundPort = 0;
    this.key = null;
    this.transport = '';
    this.hostRinfo = null;
    this.sendCounter = 0;
    this.window = new CounterWindow();
    this.reassembler = new S.FragReassembler();
    this.connected = false;
    this.ready = false;
    this.lastRoom = null;
    this.closed = false;
    this.lastHostAt = 0;
    this.lastPunchAt = 0;
    this.latencyMs = 0;
    this._punchTimer = null;
    this._watchTimer = null;
    this._regTimer = null;
    this._startTimer = null;
    this._resolveStart = null;
    this._rejectStart = null;
    this._rehelloAt = 0;
    this.traceOn = process.env.SB_SQUAD_TRACE === '1';
    this._punchNonce = crypto.randomBytes(8).toString('hex');
  }

  async start(timeoutMs = 20000) {
    if (this.cloud) { try { this.cloud.start(); } catch (_) {} }
    if (this.relayAddr) {
      const hp = S.parseHostPort(this.relayAddr);
      if (hp) this.relayIp = await lookupIp(hp.host);
    }
    return new Promise((resolve, reject) => {
      this._resolveStart = resolve;
      this._rejectStart = reject;
      const sock = dgram.createSocket('udp4');
      this.sock = sock;
      sock.on('error', (err) => {
        if (!this.ready) this._fail('p2p_failed', `UDP 套接字错误：${err.message}`);
      });
      sock.on('message', (msg, rinfo) => this._onMessage(msg, rinfo));
      sock.bind(this.sourcePort, '0.0.0.0', () => {
        try { this.boundPort = sock.address().port; } catch (_) { this.boundPort = this.sourcePort; }
        this._register();
        this._regTimer = setInterval(() => this._register(), 20000);
        if (this._regTimer.unref) this._regTimer.unref();
        this._punchTimer = setInterval(() => this._punch(), 700);
        if (this._punchTimer.unref) this._punchTimer.unref();
        this._punch();
        this._startTimer = setTimeout(() => {
          if (!this.ready) {
            this._fail('p2p_failed', '20 秒内未能连接到房主：自动直连与云端中继均未成功。请确认双方星盒桥接均为 17.0.6Beta v9 或更新版本、网络可正常上网（允许出站 TCP 1883 或 WebSocket 8084/8884），并重新复制房主的新邀请码再试。');
          }
        }, timeoutMs);
      });
    });
  }

  _trace(dir, obj) {
    if (!this.traceOn) return;
    try { this.log(`[squad-udp] ${dir} ${JSON.stringify(obj)}`); } catch (_) {}
  }

  _sendRaw(obj, address, port) {
    if (!this.sock || this.closed) return;
    try { this.sock.send(Buffer.from(JSON.stringify(obj), 'utf8'), port, address, () => {}); } catch (_) {}
  }

  _isRelayRinfo(rinfo) {
    if (rinfo && rinfo.viaRelay) return true;
    if (!this.relayAddr || !rinfo) return false;
    const hp = S.parseHostPort(this.relayAddr);
    if (!hp || rinfo.port !== hp.port) return false;
    if (this.relayIp) return rinfo.address === this.relayIp;
    return true;
  }

  _register() {
    if (!this.relayAddr || this.closed) return;
    const hp = S.parseHostPort(this.relayAddr);
    if (!hp) return;
    this._sendRaw({ v: 1, t: 'reg', room: this.roomId, id: this.memberId }, this.relayIp || hp.host, hp.port);
  }

  _relayFwd(innerObj) {
    if (this.cloud && !this.relayAddr) {
      try { this.cloud.publish(this.hostId, JSON.stringify(innerObj)); } catch (_) {}
      return;
    }
    const hp = S.parseHostPort(this.relayAddr);
    if (!hp) return;
    const env = {
      v: 1, t: 'fwd', room: this.roomId, to: this.hostId, from: this.memberId,
      payload: S.b64u(Buffer.from(JSON.stringify(innerObj), 'utf8')),
    };
    this._trace('TX-FWD', env);
    this._sendRaw(env, this.relayIp || hp.host, hp.port);
  }

  _buildPunch() {
    const pk = this.pubB64;
    return {
      v: 1, t: 'p', room: this.roomId, from: this.memberId, pk, nonce: this._punchNonce,
      tag: S.punchTag(this.code, this.roomId, this.memberId, this._punchNonce, pk),
    };
  }

  _punch() {
    if (this.closed) return;
    const now = Date.now();
    // 已就绪且最近 5 秒仍收到房主数据报 → 链路健康，不需要继续打洞
    if (this.ready && this.connected && now - this.lastHostAt <= 5000) return;
    this.lastPunchAt = now;
    const p = this._buildPunch();
    this._trace('TX', p);
    for (const t of this.targets) this._sendRaw(p, t.address, t.port);
    if (this.relayAddr || this.cloud) this._relayFwd(p);
  }

  _onMessage(msg, rinfo) {
    if (this.closed) return;
    const j = parseJson(msg);
    if (!j) return;
    if (j.t === 'a') { this._onAck(j, rinfo); return; }
    if (j.t === 'd') { this._onData(j, rinfo); return; }
    if (j.t === 'fwd') {
      if (j.room === this.roomId && typeof j.payload === 'string' && j.payload.length <= RELAY_FWD_MAX_CHARS) {
        const inner = parseJson(S.b64uDecode(j.payload));
        if (inner) this._onMessage(Buffer.from(JSON.stringify(inner), 'utf8'), rinfo);
      }
    }
  }

  _onAck(j, rinfo) {
    if (j.v !== 1 || j.room !== this.roomId) return;
    if (String(j.to || '') !== this.memberId) return;
    if (String(j.from || '') !== this.hostId) return;
    if (String(j.pk || '') !== this.hostPubB64) return;
    const expect = S.punchAckTag(this.code, this.roomId, this.hostId, this.memberId, String(j.nonce || ''), String(j.pk || ''));
    if (!S.tagEquals(j.tag, expect)) { this._trace('DROP ack bad-tag', {}); return; }
    let pkRaw;
    try { pkRaw = S.b64uDecode(String(j.pk || '')); } catch (_) { pkRaw = null; }
    if (!pkRaw || pkRaw.length !== 32) return;

    if (!this.connected) {
      let key;
      try { key = S.deriveSessionKey(this.privRaw, pkRaw, this.roomId); } catch (_) { return; }
      this.key = key;
      this.connected = true;
      this._rehelloAt = Date.now();
      const viaRelay = this._isRelayRinfo(rinfo);
      this.transport = viaRelay ? 'relay' : 'p2p';
      this.hostRinfo = { address: rinfo.address, port: rinfo.port };
      if (this._punchTimer) { clearInterval(this._punchTimer); this._punchTimer = null; }
      this._sendPlain({ m: 'hello', memberId: this.memberId, name: this.name, version: this.version, nonce: crypto.randomBytes(8).toString('hex') });
      return;
    }
    // 已连接后的重握手（链路曾经中断）：重置接收窗口以兼容房主重启，然后重新 hello
    if (Date.now() - this._rehelloAt < 900) return;
    this._rehelloAt = Date.now();
    this.window.reset();
    this.reassembler = new S.FragReassembler();
    this._sendPlain({ m: 'hello', memberId: this.memberId, name: this.name, version: this.version, reconnected: true });
  }

  _onData(j, rinfo) {
    if (j.v !== 1 || j.room !== this.roomId) return;
    if (String(j.from || '') !== this.hostId) return;
    if (!this.key) return;
    const n = Number(j.n);
    if (!Number.isSafeInteger(n) || n <= 0) return;
    const plain = S.unpackPacket(this.key, j);
    if (!plain) { this._trace('DROP decrypt', { n }); return; }
    if (!this.window.check(n)) { this._trace('DROP replay', { n }); return; }
    this.lastHostAt = Date.now();
    if (!this._isRelayRinfo(rinfo) && this.transport === 'relay') {
      // 中继路径下如果突然收到房主直连数据报，说明直连已打通 → 切回 p2p
      this.transport = 'p2p';
      this.hostRinfo = { address: rinfo.address, port: rinfo.port };
    }
    const msg = this.reassembler.push(plain);
    if (!msg) return;
    this._onPlain(msg);
  }

  _onPlain(msg) {
    const m = msg.m;
    if (m === 'room') {
      this.lastRoom = msg.room;
      if (!this.ready) {
        this.ready = true;
        if (this._startTimer) { clearTimeout(this._startTimer); this._startTimer = null; }
        const res = this._resolveStart;
        this._resolveStart = null;
        this._rejectStart = null;
        if (res) res({ transport: this.transport, latencyMs: this.latencyMs, port: this.boundPort });
      }
      if (this.onRoom) this.onRoom(msg.room, this.transport);
    } else if (m === 'event') {
      const ev = msg.event;
      if (ev && typeof ev === 'object') {
        if (ev.type === 'member.kicked' && ev.memberId === this.memberId) {
          if (this.onKicked) this.onKicked(ev);
          return;
        }
        if (ev.type === 'room.disbanded') {
          if (this.onDisbanded) this.onDisbanded(ev);
          return;
        }
        if (this.onEvent) this.onEvent(ev);
      }
    } else if (m === 'kicked') {
      if (this.onKicked) this.onKicked(msg.event || { type: 'member.kicked', memberId: this.memberId });
    } else if (m === 'disbanded') {
      if (this.onDisbanded) this.onDisbanded(msg.event || { type: 'room.disbanded' });
    } else if (m === 'audio') {
      if (typeof msg.pcm === 'string' && msg.pcm.length > 0 && msg.pcm.length <= 700) {
        if (this.onAudio) this.onAudio(msg);
      }
    } else if (m === 'ping') {
      this._sendPlain({ m: 'pong', ts: msg.ts });
    } else if (m === 'pong') {
      const ts = Number(msg.ts);
      if (Number.isFinite(ts)) this.latencyMs = Math.max(0, Math.min(9999, Date.now() - ts));
      if (this.onLatency) this.onLatency(this.latencyMs);
    } else if (m === 'relay') {
      const addr = cleanRelay(msg.addr);
      if (addr && addr !== this.relayAddr) {
        this.relayAddr = addr;
        const hp = S.parseHostPort(addr);
        if (hp) lookupIp(hp.host).then((ip) => { this.relayIp = ip; this._register(); });
      }
    } else if (m === 'error') {
      const code = String(msg.code || 'p2p_failed');
      this._fail(code, String(msg.hint || msg.message || ''));
    }
  }

  _sendPlain(plainObj) {
    if (!this.key || this.closed) return false;
    let packed;
    try { packed = S.packMessages(this.key, this.roomId, this.memberId, this.sendCounter, plainObj); } catch (_) { return false; }
    this.sendCounter = packed.nextCounter;
    for (const pkt of packed.packets) {
      if (this.transport === 'relay' && (this.relayAddr || this.cloud)) this._relayFwd(pkt);
      else if (this.hostRinfo) { this._trace('TX', pkt); this._sendRaw(pkt, this.hostRinfo.address, this.hostRinfo.port); }
    }
    return true;
  }

  async setRelay(addr) {
    this.relayAddr = cleanRelay(addr) || '';
    this.relayIp = '';
    if (this.relayAddr) {
      const hp = S.parseHostPort(this.relayAddr);
      if (hp) this.relayIp = await lookupIp(hp.host);
      this._register();
    }
    this._punch();
  }

  sendSummary(payload) {
    return this._sendPlain(Object.assign({ m: 'summary' }, payload || {}));
  }

  /** v2 对讲机：成员 → 房主发送一帧加密音频（单包，≤1200B）。 */
  sendAudio(seq, pcm) {
    return this._sendPlain({ m: 'audio', seq: Number(seq) || 0, pcm });
  }

  sendPing() {
    return this._sendPlain({ m: 'ping', ts: Date.now() });
  }

  leave() {
    if (this.closed) return;
    const sock = this.sock;
    if (this.connected) { try { this._sendPlain({ m: 'leave' }); } catch (_) {} }
    // 先停掉所有定时器并忽略后续入站，但把 socket 多留 120ms 让 leave 数据报真正发出去
    this.closed = true;
    if (this._punchTimer) { clearInterval(this._punchTimer); this._punchTimer = null; }
    if (this._regTimer) { clearInterval(this._regTimer); this._regTimer = null; }
    if (this._startTimer) { clearTimeout(this._startTimer); this._startTimer = null; }
    this.sock = null;
    if (sock) setTimeout(() => { try { sock.close(); } catch (_) {} }, 120);
    if (this.cloud) {
      const cl = this.cloud; this.cloud = null;
      setTimeout(() => { try { cl.stop(); } catch (_) {} }, 260);
    }
  }

  close() {
    this.closed = true;
    if (this._punchTimer) { clearInterval(this._punchTimer); this._punchTimer = null; }
    if (this._watchTimer) { clearInterval(this._watchTimer); this._watchTimer = null; }
    if (this._regTimer) { clearInterval(this._regTimer); this._regTimer = null; }
    if (this._startTimer) { clearTimeout(this._startTimer); this._startTimer = null; }
    if (this.cloud) { try { this.cloud.stop(); } catch (_) {} this.cloud = null; }
    closeSocket(this.sock);
    this.sock = null;
  }

  _fail(code, hint) {
    if (this.ready) return;
    this.close();
    const err = new Error(code);
    err.code = code;
    err.hint = hint;
    const rej = this._rejectStart;
    this._resolveStart = null;
    this._rejectStart = null;
    if (rej) rej(err);
  }
}

module.exports = {
  RelayServer,
  UdpHost,
  UdpMember,
  CounterWindow,
  MEMBER_ID_RE,
  HOST_ID_RE,
  RELAY_EXPIRE_MS,
  RELAY_FWD_MAX_CHARS,
};