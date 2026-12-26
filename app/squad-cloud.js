'use strict';
/**
 * 17.0.6 v9：小队云端加密中继通道（CloudLink 多通道并行版）
 *
 * 设计目标：不再依赖任何单一 NAT 穿透手段或单一公共 Broker。
 * - 房主与成员各自同时连接多条云端通道（不同公共 MQTT Broker、TCP 1883 与 WSS 8084 并行/回退），
 *   任意一条双方都可达的通道即可完成小队握手与通信；不再出现“房主连上 A、成员只连上 B”的失配。
 * - WebSocket（WSS）用 Node 内置 tls 自行实现 RFC6455 握手与二进制帧，支持 Node 14+，
 *   不依赖较新 Node 才有的全局 WebSocket。
 * - 应用层仍是原有 X25519 + HKDF + AES-256-GCM 端到端加密与 HMAC(code) 握手，Broker 只看到随机主题
 *   (sbx2/<sha256(room+code)[0..24]>/<peerId>) 与密文；多通道重复报文由协议原有防重放窗口自动去重。
 * - 断线自动重连并重新订阅；环境变量：SB_SQUAD_CLOUD=0 关闭；SB_SQUAD_CLOUD_BROKER=host:port 指定单 Broker。
 */
const net = require('net');
const tls = require('tls');
const dns = require('dns');
const crypto = require('crypto');

const DEFAULT_BROKER = { host: 'broker.emqx.io', port: 1883 };
const CLOUD_PAYLOAD_MAX = 4096;
const PING_INTERVAL_MS = 20000;
const IDLE_TIMEOUT_MS = 45000;
const RECONNECT_MS = 1500;
const CONNECT_TIMEOUT_MS = 5000;
const WS_MAX_MESSAGE = 1024 * 1024;

function encLen(n) {
  const a = [];
  let v = n;
  do {
    let b = v % 128;
    v = Math.floor(v / 128);
    if (v > 0) b |= 128;
    a.push(b);
  } while (v > 0);
  return Buffer.from(a);
}
function encStr(s) {
  const b = Buffer.from(String(s), 'utf8');
  const l = Buffer.alloc(2);
  l.writeUInt16BE(b.length, 0);
  return Buffer.concat([l, b]);
}
function packet(type, body) {
  return Buffer.concat([Buffer.from([type]), encLen(body.length), body]);
}
function connectPacket(clientId) {
  // MQTT 3.1.1 CONNECT：clean session=1, keepalive=60s
  return packet(0x10, Buffer.concat([encStr('MQTT'), Buffer.from([4, 2, 0, 60]), encStr(clientId)]));
}
function subscribePacket(topic) {
  return packet(0x82, Buffer.concat([Buffer.from([0, 1]), encStr(topic), Buffer.from([0])]));
}
function publishPacket(topic, payload) {
  return packet(0x30, Buffer.concat([encStr(topic), Buffer.from(payload)]));
}

function lookupIPv4(hostname, options, cb) {
  if (typeof options === 'function') { cb = options; options = {}; }
  const wantAll = !!(options && options.all);
  const opts = Object.assign({}, options || {}, { family: 4, all: true });
  try {
    dns.lookup(hostname, opts, (err, addrs) => {
      if (err) return cb(err);
      const list = Array.isArray(addrs) ? addrs : [];
      if (!list.length) return cb(new Error('no IPv4 address'));
      if (wantAll) return cb(null, list);
      return cb(null, list[0].address, list[0].family);
    });
  } catch (e) { cb(e); }
}

function brokerConfig() {
  try {
    if (process.env.SB_SQUAD_CLOUD_BROKER) {
      const hp = String(process.env.SB_SQUAD_CLOUD_BROKER).trim();
      const idx = hp.lastIndexOf(':');
      if (idx > 0) {
        const host = hp.slice(0, idx);
        const port = Number(hp.slice(idx + 1));
        if (host && Number.isInteger(port) && port > 0 && port < 65536) return { host, port };
      }
    }
  } catch (_) {}
  return Object.assign({}, DEFAULT_BROKER);
}

/** 默认并行通道：同一 Broker 内 TCP→WSS 自动回退；不同 Broker 之间同时保持连接。 */
function cloudLanes() {
  try {
    if (process.env.SB_SQUAD_CLOUD_BROKER) {
      const b = brokerConfig();
      return [{ name: 'custom', endpoints: [{ kind: 'tcp', host: b.host, port: b.port }] }];
    }
  } catch (_) {}
  return [
    {
      name: 'emqx',
      endpoints: [
        { kind: 'tcp', host: 'broker.emqx.io', port: 1883 },
        { kind: 'wss', url: 'wss://broker.emqx.io:8084/mqtt' },
      ],
    },
    {
      name: 'connectmq',
      endpoints: [
        { kind: 'tcp', host: 'broker.connectmq.com', port: 1883 },
        { kind: 'wss', url: 'wss://broker.connectmq.com:8084/mqtt' },
      ],
    },
    {
      name: 'hivemq',
      endpoints: [
        { kind: 'tcp', host: 'broker.hivemq.com', port: 1883 },
        { kind: 'wss', url: 'wss://broker.hivemq.com:8884/mqtt' },
      ],
    },
  ];
}

/** 兼容旧导出：返回第一条通道的端点列表。 */
function cloudEndpoints() {
  const lanes = cloudLanes();
  return lanes.length ? lanes[0].endpoints : [];
}

function cloudEnabledByEnv() {
  return process.env.SB_SQUAD_CLOUD !== '0';
}

function endpointLabel(ep) {
  if (!ep) return '?';
  if (ep.kind === 'wss') return ep.label || ep.url;
  return ep.label || `${ep.kind} ${ep.host}:${ep.port}`;
}

// ---------------------------------------------------------------------------
// 极简 RFC6455 WebSocket 客户端（WSS），只用于承载 MQTT 二进制报文，零第三方依赖
// ---------------------------------------------------------------------------
function wsFrame(opcode, payloadBuf) {
  const b = Buffer.isBuffer(payloadBuf) ? payloadBuf : Buffer.from(payloadBuf || '');
  const len = b.length;
  let header;
  if (len < 126) {
    header = Buffer.alloc(2);
    header[1] = 0x80 | len;
  } else if (len < 65536) {
    header = Buffer.alloc(4);
    header[1] = 0x80 | 126;
    header.writeUInt16BE(len, 2);
  } else {
    header = Buffer.alloc(10);
    header[1] = 0x80 | 127;
    header.writeBigUInt64BE(BigInt(len), 2);
  }
  header[0] = 0x80 | opcode;
  const mask = crypto.randomBytes(4);
  const masked = Buffer.allocUnsafe(len);
  for (let i = 0; i < len; i++) masked[i] = b[i] ^ mask[i & 3];
  return Buffer.concat([header, mask, masked]);
}

class WssTransport {
  /**
   * @param {string} url  wss://host[:port]/path
   * @param {{onOpen:Function,onData:Function,onClose:Function}} cbs
   */
  constructor(url, cbs) {
    this.url = String(url || '');
    this.cbs = cbs || {};
    this.sock = null;
    this.open = false;
    this.closed = false;
    this.rawBuf = Buffer.alloc(0);
    this.wsBuf = Buffer.alloc(0);
    this.frags = [];
    this.fragOpcode = 0;
    this._start();
  }

  _start() {
    let u;
    try { u = new URL(this.url); } catch (_) { this._fail(); return; }
    const host = u.hostname;
    const port = Number(u.port) || 443;
    const path = (u.pathname || '/') + (u.search || '');
    const key = crypto.randomBytes(16).toString('base64');
    this._expectedAccept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
    let sock;
    try {
      sock = tls.connect({
        host, port, servername: host, lookup: lookupIPv4,
        ALPNProtocols: ['http/1.1'],
      });
    } catch (_) { this._fail(); return; }
    this.sock = sock;
    try { sock.setNoDelay(true); } catch (_) {}
    sock.on('secureConnect', () => {
      if (this.closed) return;
      const hostHeader = port === 443 ? host : `${host}:${port}`;
      const req = 'GET ' + path + ' HTTP/1.1\r\n' +
        'Host: ' + hostHeader + '\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        'Sec-WebSocket-Key: ' + key + '\r\n' +
        'Sec-WebSocket-Version: 13\r\n' +
        'Sec-WebSocket-Protocol: mqtt\r\n\r\n';
      try { sock.write(req); } catch (_) { this._fail(); }
    });
    sock.on('data', (d) => {
      if (this.closed) return;
      if (!this.open) {
        this.rawBuf = Buffer.concat([this.rawBuf, d]);
        const idx = this.rawBuf.indexOf('\r\n\r\n');
        if (idx < 0) {
          if (this.rawBuf.length > 16384) this._fail();
          return;
        }
        const head = this.rawBuf.subarray(0, idx).toString('latin1');
        const rest = this.rawBuf.subarray(idx + 4);
        this.rawBuf = Buffer.alloc(0);
        if (!/^HTTP\/1\.1 101\b/i.test(head)) { this._fail(); return; }
        if (this._expectedAccept && head.toLowerCase().indexOf('sec-websocket-accept: ' + this._expectedAccept.toLowerCase()) < 0) {
          this._fail(); return;
        }
        this.open = true;
        if (rest.length) this._feedFrames(rest);
        if (this.open && this.cbs.onOpen) { try { this.cbs.onOpen(); } catch (_) {} }
        return;
      }
      this._feedFrames(d);
    });
    sock.on('error', () => { this._fail(); });
    sock.on('close', () => { this._fail(); });
  }

  _feedFrames(d) {
    this.wsBuf = Buffer.concat([this.wsBuf, d]);
    while (this.wsBuf.length >= 2) {
      const b0 = this.wsBuf[0];
      const b1 = this.wsBuf[1];
      const fin = !!(b0 & 0x80);
      const opcode = b0 & 0x0f;
      const masked = !!(b1 & 0x80);
      let len = b1 & 0x7f;
      let off = 2;
      if (len === 126) {
        if (this.wsBuf.length < 4) return;
        len = this.wsBuf.readUInt16BE(2);
        off = 4;
      } else if (len === 127) {
        if (this.wsBuf.length < 10) return;
        const big = this.wsBuf.readBigUInt64BE(2);
        if (big > BigInt(WS_MAX_MESSAGE)) { this._fail(); return; }
        len = Number(big);
        off = 10;
      }
      if (len > WS_MAX_MESSAGE) { this._fail(); return; }
      let maskKey = null;
      if (masked) {
        if (this.wsBuf.length < off + 4) return;
        maskKey = this.wsBuf.subarray(off, off + 4);
        off += 4;
      }
      if (this.wsBuf.length < off + len) return;
      const payload = Buffer.from(this.wsBuf.subarray(off, off + len));
      if (maskKey) for (let i = 0; i < payload.length; i++) payload[i] ^= maskKey[i & 3];
      this.wsBuf = this.wsBuf.subarray(off + len);

      if (opcode === 0x8) { // CLOSE
        this._fail();
        return;
      }
      if (opcode === 0x9) { // PING
        try { this.sock.write(wsFrame(0x0a, payload)); } catch (_) {}
        continue;
      }
      if (opcode === 0x0a) continue; // PONG
      if (opcode === 0x1 || opcode === 0x2 || opcode === 0x0) {
        if (opcode !== 0x0) { this.fragOpcode = opcode; this.frags = [payload]; }
        else this.frags.push(payload);
        if (fin) {
          const whole = this.frags.length === 1 ? this.frags[0] : Buffer.concat(this.frags);
          this.frags = [];
          const op = this.fragOpcode;
          this.fragOpcode = 0;
          if (op === 0x2 && this.cbs.onData) { try { this.cbs.onData(whole); } catch (_) {} }
        }
      }
    }
  }

  write(buf) {
    if (this.closed || !this.open || !this.sock || this.sock.destroyed) return false;
    try { this.sock.write(wsFrame(0x2, buf)); return true; } catch (_) { return false; }
  }

  end() {
    try { if (this.open && this.sock && !this.sock.destroyed) this.sock.write(wsFrame(0x8, Buffer.alloc(0))); } catch (_) {}
    try { if (this.sock) this.sock.end(); } catch (_) {}
  }

  destroy() {
    if (this.sock) { try { this.sock.destroy(); } catch (_) {} }
  }

  _fail() {
    if (this.closed) return;
    this.closed = true;
    this.open = false;
    if (this.sock) { try { this.sock.destroy(); } catch (_) {} }
    if (this.cbs.onClose) { try { this.cbs.onClose(); } catch (_) {} }
  }
}

// ---------------------------------------------------------------------------
// 单条 Broker 通道（同一 Broker 的多个端点按序回退，例如 TCP 1883 → WSS 8084）
// ---------------------------------------------------------------------------
class CloudLane {
  constructor(owner, name, endpoints) {
    this.owner = owner;
    this.name = name;
    this.endpoints = (endpoints || []).filter(Boolean);
    this.epIndex = 0;
    this.ready = false;
    this.stopped = false;
    this.tx = null;          // 当前传输对象：{ kind, write, end, destroy }
    this.ep = null;
    this.buf = Buffer.alloc(0);
    this.lastRxAt = 0;
    this._retryTimer = null;
    this._pingTimer = null;
    this._connectTimer = null;
    this._lastFailLogAt = 0;
    this._connSeq = 0;
  }

  start() {
    if (this.stopped) return;
    this._connect();
  }

  _setEp(ep) {
    this.ep = ep;
    this.owner._onLaneEndpoint(this, ep);
  }

  _connect() {
    if (this.stopped || this.tx) return;
    if (!this.endpoints.length) return;
    const ep = this.endpoints[this.epIndex % this.endpoints.length];
    this._setEp(ep);
    const seq = ++this._connSeq;
    let tx;
    const onOpen = () => { if (seq !== this._connSeq || this.tx !== tx) return; this._onOpen(tx); };
    const onData = (d) => { if (seq !== this._connSeq || this.tx !== tx) return; this._onData(d); };
    const onClose = () => { if (seq !== this._connSeq || this.tx !== tx) return; this._onClose(tx); };
    if (ep.kind === 'wss') {
      const ws = new WssTransport(ep.url, { onOpen, onData, onClose });
      tx = {
        kind: 'wss', ep,
        write: (b) => ws.write(b),
        end: () => ws.end(),
        destroy: () => ws.destroy(),
      };
    } else {
      let raw = null;
      try {
        raw = net.createConnection({ host: ep.host, port: ep.port, lookup: lookupIPv4 });
        raw.setNoDelay(true);
        raw.setKeepAlive(true, 15000);
      } catch (_) {
        raw = null;
      }
      if (!raw) {
        this._advanceEndpoint();
        this._scheduleRetry();
        return;
      }
      tx = {
        kind: 'tcp', ep, raw,
        write: (b) => { try { if (raw.destroyed) return false; raw.write(b); return true; } catch (_) { return false; } },
        end: () => { try { raw.end(); } catch (_) {} },
        destroy: () => { try { raw.destroy(); } catch (_) {} },
      };
      raw.on('connect', onOpen);
      raw.on('data', onData);
      raw.on('error', onClose);
      raw.on('close', onClose);
    }
    this.tx = tx;
    this.buf = Buffer.alloc(0);
    // 连接 + MQTT 握手总超时：到点仍未 SUBACK → 关闭当前端点，切换到下一个（TCP 被墙/代理假连接时可自动走 WSS）
    this._connectTimer = setTimeout(() => {
      if (this.tx !== tx || this.ready) return;
      try { tx.destroy(); } catch (_) {}
      this._onClose(tx);
    }, CONNECT_TIMEOUT_MS);
    if (this._connectTimer.unref) this._connectTimer.unref();
  }

  _scheduleRetry() {
    if (this.stopped || this._retryTimer) return;
    this._retryTimer = setTimeout(() => { this._retryTimer = null; this._connect(); }, RECONNECT_MS);
    if (this._retryTimer.unref) this._retryTimer.unref();
  }

  _advanceEndpoint() {
    if (this.endpoints.length > 1) this.epIndex = (this.epIndex + 1) % this.endpoints.length;
  }

  _onOpen(tx) {
    if (this.tx !== tx || this.stopped) return;
    tx.write(connectPacket(this.owner.clientId));
  }

  _onData(d) {
    if (!d || !d.length) return;
    this.lastRxAt = Date.now();
    this.buf = Buffer.concat([this.buf, d]);
    this._parse();
  }

  _parse() {
    while (this.buf.length >= 2) {
      const type = this.buf[0] >> 4;
      let mult = 1;
      let len = 0;
      let i = 1;
      let byte = 0;
      let completeHeader = false;
      while (i < this.buf.length) {
        byte = this.buf[i++];
        len += (byte & 127) * mult;
        if (!(byte & 128)) { completeHeader = true; break; }
        mult *= 128;
        if (i > 5) return; // malformed
      }
      if (!completeHeader) return;
      if (this.buf.length < i + len) return;
      const body = this.buf.subarray(i, i + len);
      this.buf = this.buf.subarray(i + len);
      if (type === 2) { // CONNACK
        if (body.length >= 2 && body[1] === 0) {
          this._write(subscribePacket(this.owner.ownTopic));
        } else {
          const tx = this.tx;
          if (tx) { try { tx.destroy(); } catch (_) {} this._onClose(tx); }
        }
      } else if (type === 9) { // SUBACK → 通道就绪
        if (!this.ready) {
          this.ready = true;
          this.lastRxAt = Date.now();
          if (this._connectTimer) { clearTimeout(this._connectTimer); this._connectTimer = null; }
          if (this._pingTimer) clearInterval(this._pingTimer);
          this._pingTimer = setInterval(() => {
            try {
              if (this.lastRxAt && Date.now() - this.lastRxAt > IDLE_TIMEOUT_MS) {
                const tx = this.tx;
                if (tx) { try { tx.destroy(); } catch (_) {} this._onClose(tx); }
                return;
              }
              if (this.ready) this._write(Buffer.from([0xC0, 0x00]));
            } catch (_) {}
          }, PING_INTERVAL_MS);
          if (this._pingTimer.unref) this._pingTimer.unref();
          this.owner._onLaneReady(this);
        }
      } else if (type === 3) { // PUBLISH（QoS0）
        try {
          if (body.length < 2) continue;
          const tl = body.readUInt16BE(0);
          if (body.length < 2 + tl) continue;
          const topic = body.subarray(2, 2 + tl).toString('utf8');
          if (topic !== this.owner.ownTopic) continue;
          const payload = body.subarray(2 + tl);
          if (!payload.length || payload.length > CLOUD_PAYLOAD_MAX) continue;
          this.owner._onLaneMessage(Buffer.from(payload));
        } catch (_) {}
      }
    }
  }

  _onClose(tx) {
    if (this.tx !== tx) return;
    this.tx = null;
    const wasReady = this.ready;
    this.ready = false;
    if (this._connectTimer) { clearTimeout(this._connectTimer); this._connectTimer = null; }
    if (this._pingTimer) { clearInterval(this._pingTimer); this._pingTimer = null; }
    try { tx.destroy(); } catch (_) {}
    this.owner._onLaneDown(this, wasReady);
    if (this.stopped) return;
    // 已就绪过的通道断开时原地重连；启动/握手失败的端点自动轮换（TCP → WSS 等）
    if (!wasReady) {
      const failed = this.ep;
      this._advanceEndpoint();
      const now = Date.now();
      if (now - this._lastFailLogAt > 10000 && this.owner.log) {
        this._lastFailLogAt = now;
        const next = this.endpoints[this.epIndex % this.endpoints.length];
        this.owner.log(`[squad] cloud lane ${this.name} failed ${endpointLabel(failed)} → tried ${endpointLabel(next)}`);
      }
    }
    this._scheduleRetry();
  }

  _write(buf) {
    if (!this.tx || !this.tx.write) return false;
    return this.tx.write(buf);
  }

  publish(topic, payload) {
    if (!this.ready) return false;
    return this._write(publishPacket(topic, payload));
  }

  stop() {
    this.stopped = true;
    this.ready = false;
    if (this._connectTimer) { clearTimeout(this._connectTimer); this._connectTimer = null; }
    if (this._pingTimer) { clearInterval(this._pingTimer); this._pingTimer = null; }
    if (this._retryTimer) { clearTimeout(this._retryTimer); this._retryTimer = null; }
    const tx = this.tx;
    this.tx = null;
    if (tx) {
      try { tx.write(Buffer.from([0xE0, 0x00])); } catch (_) {} // DISCONNECT
      try { tx.end(); } catch (_) {}
      const dt = setTimeout(() => { try { tx.destroy(); } catch (_) {} }, 200);
      if (dt.unref) dt.unref();
    }
  }
}

// ---------------------------------------------------------------------------
// 对外 CloudLink：同时维护多条云端通道
// ---------------------------------------------------------------------------
class CloudLink {
  /**
   * @param {{roomId:string, code:string, peerId:string, isHost?:boolean, broker?:{host:string,port:number}, endpoints?:Array<object>, lanes?:Array<{name:string,endpoints:Array<object>}>, log?:Function}} opts
   */
  constructor(opts = {}) {
    this.roomId = String(opts.roomId || '');
    this.code = String(opts.code || '');
    this.peerId = String(opts.peerId || '');
    this.isHost = !!opts.isHost;
    this.broker = opts.broker || brokerConfig();
    this.log = opts.log || (() => {});
    this.onMessage = opts.onMessage || null;   // (Buffer payload) => void
    this.onState = opts.onState || null;       // (state: 'ready'|'down') => void
    const tag = crypto.createHash('sha256').update('StarBox-Squad-Cloud-v2|' + this.roomId + '|' + this.code).digest('hex').slice(0, 24);
    this.baseTopic = 'sbx2/' + tag + '/';
    this.ownTopic = this.baseTopic + this.peerId;
    this.clientId = 'sbx_' + crypto.randomBytes(8).toString('hex');

    let laneSpecs;
    if (Array.isArray(opts.lanes) && opts.lanes.length) {
      laneSpecs = opts.lanes;
    } else if (Array.isArray(opts.endpoints) && opts.endpoints.length) {
      laneSpecs = [{ name: 'custom', endpoints: opts.endpoints }];
    } else if (opts.broker) {
      laneSpecs = [{ name: 'custom', endpoints: [{ kind: 'tcp', host: this.broker.host, port: this.broker.port }] }];
    } else {
      laneSpecs = cloudLanes();
    }
    this.lanes = laneSpecs.map((g, idx) => new CloudLane(this, g.name || ('lane' + (idx + 1)), g.endpoints));
    this.ready = false;
    this.readyCount = 0;
    this.stopped = false;
    this.currentEndpoint = null;
  }

  start() {
    if (this.stopped) return;
    for (const l of this.lanes) l.start();
  }

  _emitState(s) {
    if (this.onState) { try { this.onState(s); } catch (_) {} }
  }

  _onLaneEndpoint(lane, ep) {
    if (lane === this.lanes[0]) this.currentEndpoint = ep;
  }

  _onLaneReady(lane) {
    this.readyCount++;
    if (this.log) { try { this.log(`[squad] cloud lane ${lane.name} ready (${endpointLabel(lane.ep)})`); } catch (_) {} }
    if (this.readyCount === 1) {
      this.ready = true;
      this._emitState('ready');
    }
  }

  _onLaneDown(lane, wasReady) {
    if (wasReady) {
      if (this.readyCount > 0) this.readyCount--;
      if (this.log) { try { this.log(`[squad] cloud lane ${lane.name} down`); } catch (_) {} }
      if (this.readyCount === 0 && this.ready) {
        this.ready = false;
        this._emitState('down');
      }
    }
  }

  _onLaneMessage(payload) {
    if (this.stopped) return;
    if (this.onMessage) { try { this.onMessage(payload); } catch (_) {} }
  }

  /** 向房间内目标 peerId 的专属主题发布一条协议报文（向所有已就绪通道并行发送；未连接时丢弃，由上层重试）。 */
  publish(targetId, payload) {
    const to = String(targetId || '');
    if (!/^[A-Za-z0-9_\-]{1,24}$/.test(to)) return false;
    const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload), 'utf8');
    if (!buf.length || buf.length > CLOUD_PAYLOAD_MAX) return false;
    const topic = this.baseTopic + to;
    let any = false;
    for (const l of this.lanes) {
      if (l.ready && l.publish(topic, buf)) any = true;
    }
    return any;
  }

  stop() {
    this.stopped = true;
    this.ready = false;
    this.readyCount = 0;
    for (const l of this.lanes) { try { l.stop(); } catch (_) {} }
  }
}

module.exports = {
  CloudLink,
  brokerConfig,
  cloudEndpoints,
  cloudLanes,
  cloudEnabledByEnv,
  DEFAULT_BROKER,
  CLOUD_PAYLOAD_MAX,
};