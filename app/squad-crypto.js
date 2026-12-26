'use strict';
/*
 * StarBox 17.0.6Beta 小队 · 密码学 / 邀请码 / STUN / 分片
 * ---------------------------------------------------------------------------
 * 零第三方依赖（Node 内置 crypto / dgram / zlib / os）：
 *   - X25519 密钥交换 → HKDF-SHA256(salt=roomId, info="starbox-squad-v1", 32)
 *   - AES-256-GCM，12B nonce = 4B 0 || 8B counter，AAD = "d|v1|"+room+"|"+from+"|"+n
 *   - 邀请码 SBX1- + base64url(JSON)
 *   - STUN RFC5389 Binding Request（只取公网映射地址，不传任何遥测）
 *   - 大消息 gzip + base64url + 分片（每片独立加密，数据报 ≤ 1200 字节）
 */
const crypto = require('crypto');
const dgram = require('dgram');
const zlib = require('zlib');
const os = require('os');
const { genNonce } = require('./squad-state');

const MAX_DATAGRAM = 1200;
const FRAG_THRESHOLD = 800;     // 明文 JSON 超过此字节数才分片（保证加密后的数据报 ≤ 1200B）
const FRAG_DATA_CHARS = 740;    // 每片 base64url 文本长度（保证整包 ≤ 1200B）
const MAX_FRAGMENTS = 32;
const FRAG_TTL_MS = 5000;

// ---------------------------------------------------------------------------
// base64url helpers
// ---------------------------------------------------------------------------
function b64u(buf) {
  return Buffer.from(buf).toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}
function b64uDecode(str) {
  const s = String(str || '').replace(/-/g, '+').replace(/_/g, '/');
  const pad = s.length % 4 === 0 ? '' : '='.repeat(4 - (s.length % 4));
  return Buffer.from(s + pad, 'base64');
}

// ---------------------------------------------------------------------------
// X25519 key exchange
// ---------------------------------------------------------------------------
const X25519_SPKI_PREFIX = Buffer.from('302a300506032b656e032100', 'hex');
const X25519_PKCS8_PREFIX = Buffer.from('302e020100300506032b656e04220420', 'hex');

function generateKeyPair() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('x25519');
  const pub = publicKey.export({ format: 'der', type: 'spki' });
  const priv = privateKey.export({ format: 'der', type: 'pkcs8' });
  return {
    publicKey,
    privateKey,
    pubRaw: Buffer.from(pub.subarray(pub.length - 32)),   // 32B
    privRaw: Buffer.from(priv.subarray(priv.length - 32)), // 32B
  };
}

function importPublicKey(raw32) {
  const raw = Buffer.isBuffer(raw32) ? raw32 : Buffer.from(raw32 || []);
  if (raw.length !== 32) throw new Error('bad x25519 public key');
  const der = Buffer.concat([X25519_SPKI_PREFIX, raw]);
  return crypto.createPublicKey({ key: der, format: 'der', type: 'spki' });
}

function importPrivateKey(raw32) {
  const raw = Buffer.isBuffer(raw32) ? raw32 : Buffer.from(raw32 || []);
  if (raw.length !== 32) throw new Error('bad x25519 private key');
  const der = Buffer.concat([X25519_PKCS8_PREFIX, raw]);
  return crypto.createPrivateKey({ key: der, format: 'der', type: 'pkcs8' });
}

/** X25519(priv, peerPub) → HKDF-SHA256(shared, salt=roomId, info="starbox-squad-v1", 32) */
function deriveSessionKey(privRaw, peerPubRaw, roomId) {
  const shared = crypto.diffieHellman({
    privateKey: importPrivateKey(privRaw),
    publicKey: importPublicKey(peerPubRaw),
  });
  const out = crypto.hkdfSync('sha256', shared, Buffer.from(String(roomId || ''), 'utf8'), Buffer.from('starbox-squad-v1', 'utf8'), 32);
  return Buffer.from(out);
}

// ---------------------------------------------------------------------------
// HMAC 握手标签
// ---------------------------------------------------------------------------
function hmacTag(code, data) {
  return crypto.createHmac('sha256', String(code == null ? '' : code)).update(String(data)).digest('base64url');
}
function tagEquals(a, b) {
  const x = Buffer.from(String(a || ''), 'utf8');
  const y = Buffer.from(String(b || ''), 'utf8');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}
function punchTag(code, room, from, nonce, pk) {
  return hmacTag(code, 'p|' + room + '|' + from + '|' + nonce + '|' + pk);
}
function punchAckTag(code, room, from, to, nonce, pk) {
  return hmacTag(code, 'a|' + room + '|' + from + '|' + to + '|' + nonce + '|' + pk);
}

// ---------------------------------------------------------------------------
// AES-256-GCM（counter 单调递增）
// ---------------------------------------------------------------------------
function counterNonce(counter) {
  const nonce = Buffer.alloc(12);
  const n = BigInt(counter);
  if (n < 0n || n > 0xffffffffffffffffn) throw new Error('counter out of range');
  nonce.writeBigUInt64BE(n, 4);
  return nonce;
}
function packetAad(room, from, n) {
  return Buffer.from('d|v1|' + room + '|' + from + '|' + n, 'utf8');
}

function encryptCt(key, counter, plaintextBuf, aad) {
  const cipher = crypto.createCipheriv('aes-256-gcm', key, counterNonce(counter), { authTagLength: 16 });
  cipher.setAAD(aad);
  const body = Buffer.concat([cipher.update(plaintextBuf), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([body, tag]);
}

function decryptCt(key, counter, ctBuf, aad) {
  if (ctBuf.length < 17) throw new Error('ciphertext too short');
  const body = ctBuf.subarray(0, ctBuf.length - 16);
  const tag = ctBuf.subarray(ctBuf.length - 16);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, counterNonce(counter), { authTagLength: 16 });
  decipher.setAAD(aad);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]);
}

// ---------------------------------------------------------------------------
// 分片 / 组包 / 解包
// ---------------------------------------------------------------------------
function wireSize(obj) {
  try { return Buffer.byteLength(typeof obj === 'string' ? obj : JSON.stringify(obj), 'utf8'); } catch (_) { return Infinity; }
}

function makeFragments(jsonText) {
  const gz = zlib.gzipSync(Buffer.from(jsonText, 'utf8'));
  const b64 = b64u(gz);
  const cnt = Math.ceil(b64.length / FRAG_DATA_CHARS);
  if (cnt > MAX_FRAGMENTS) throw new Error('message too large for fragmentation');
  const sid = crypto.randomBytes(4).toString('hex');
  const out = [];
  for (let i = 0; i < cnt; i++) {
    out.push({ m: '__frag', sid, idx: i, cnt, data: b64.slice(i * FRAG_DATA_CHARS, (i + 1) * FRAG_DATA_CHARS) });
  }
  return out;
}

/**
 * 把一条业务消息打包成 1..N 个加密数据报（每个 JSON ≤ 1200B，各自使用下一个 counter）。
 * 返回 { nextCounter, packets, plainCount }。
 */
function packMessages(key, room, from, startCounter, plainObj) {
  const jsonText = JSON.stringify(plainObj);
  let parts;
  if (Buffer.byteLength(jsonText, 'utf8') > FRAG_THRESHOLD) {
    parts = makeFragments(jsonText);
  } else {
    parts = [plainObj];
  }
  let counter = startCounter;
  const packets = [];
  for (const part of parts) {
    counter += 1;
    const n = String(counter);
    const aad = packetAad(room, from, n);
    const ct = encryptCt(key, counter, Buffer.from(JSON.stringify(part), 'utf8'), aad);
    const packet = { v: 1, t: 'd', room, from, n, ct: b64u(ct) };
    if (wireSize(packet) > MAX_DATAGRAM) throw new Error('datagram exceeds 1200 bytes');
    packets.push(packet);
  }
  return { nextCounter: counter, packets, parts: parts.length };
}

/** 解一个加密数据报，返回明文对象；失败返回 null（调用方决定丢弃）。 */
function unpackPacket(key, packet) {
  try {
    if (!packet || packet.v !== 1 || packet.t !== 'd') return null;
    if (!/^\d{1,16}$/.test(String(packet.n || ''))) return null;
    const n = String(packet.n);
    const aad = packetAad(packet.room, packet.from, n);
    const plain = decryptCt(key, BigInt(n), b64uDecode(packet.ct), aad);
    const obj = JSON.parse(plain.toString('utf8'));
    return obj && typeof obj === 'object' ? obj : null;
  } catch (_) {
    return null;
  }
}

class FragReassembler {
  constructor(opts = {}) {
    this.ttlMs = opts.ttlMs || FRAG_TTL_MS;
    this.buckets = new Map();
  }
  cleanup(now) {
    const t = now || Date.now();
    for (const [sid, b] of this.buckets) if (t - b.at > this.ttlMs) this.buckets.delete(sid);
  }
  /** 喂入一个已解密明文对象；若是完整消息返回对象，若仍在等待分片返回 null。 */
  push(plain, now) {
    if (!plain || typeof plain !== 'object') return null;
    if (plain.m !== '__frag') return plain;
    const t = now || Date.now();
    this.cleanup(t);
    const sid = String(plain.sid || '');
    const cnt = Number(plain.cnt);
    const idx = Number(plain.idx);
    if (!/^[0-9a-f]{8}$/.test(sid) || !Number.isInteger(cnt) || cnt < 1 || cnt > MAX_FRAGMENTS) return null;
    if (!Number.isInteger(idx) || idx < 0 || idx >= cnt) return null;
    let b = this.buckets.get(sid);
    if (!b) { b = { cnt, parts: new Array(cnt).fill(null), have: 0, at: t }; this.buckets.set(sid, b); }
    if (b.cnt !== cnt) { this.buckets.delete(sid); return null; }
    if (b.parts[idx] === null) { b.parts[idx] = String(plain.data || ''); b.have += 1; }
    b.at = t;
    if (b.have < b.cnt) return null;
    this.buckets.delete(sid);
    try {
      const b64 = b.parts.join('');
      const json = zlib.gunzipSync(b64uDecode(b64)).toString('utf8');
      const obj = JSON.parse(json);
      return obj && typeof obj === 'object' ? obj : null;
    } catch (_) {
      return null;
    }
  }
}

// ---------------------------------------------------------------------------
// 邀请码
// ---------------------------------------------------------------------------
const INVITE_PREFIX = 'SBX1-';
const ROOM_ID_RE = /^SQ-[A-Z0-9]{4}$/;
const CODE_RE = /^\d{6}$/;

function encodeInvite(payload) {
  return INVITE_PREFIX + b64u(Buffer.from(JSON.stringify(payload), 'utf8'));
}

function decodeInvite(text) {
  const raw = String(text == null ? '' : text).trim();
  if (!raw || raw.length > 4096 || !raw.startsWith(INVITE_PREFIX)) return null;
  try {
    const body = raw.slice(INVITE_PREFIX.length);
    const buf = b64uDecode(body);
    const obj = JSON.parse(buf.toString('utf8'));
    // 拒绝粘贴了多余字符 / 被改写过的邀请码：必须是规范 base64url 编码
    if (b64u(buf) !== body) return null;
    if (!obj || typeof obj !== 'object' || obj.v !== 1) return null;
    if (!ROOM_ID_RE.test(String(obj.r || ''))) return null;
    if (!CODE_RE.test(String(obj.c || ''))) return null;
    if (!/^h_[0-9a-f]{8}$/.test(String(obj.id || ''))) return null;
    const pk = b64uDecode(obj.pk);
    if (!pk || pk.length !== 32) return null;
    const ep = Array.isArray(obj.ep) ? obj.ep.filter((x) => typeof x === 'string' && /^[^\s:]{1,64}:\d{1,5}$/.test(x)).slice(0, 8) : [];
    const relay = typeof obj.relay === 'string' && /^[^\s:]{1,64}:\d{1,5}$/.test(obj.relay) ? obj.relay : '';
    const exp = Number(obj.exp);
    const hpRaw = Number(obj.hp);
    return {
      v: 1,
      r: String(obj.r),
      c: String(obj.c),
      n: typeof obj.n === 'string' ? obj.n.slice(0, 48) : '',
      id: String(obj.id),
      pk: String(obj.pk),
      ep,
      relay,
      cl: Number(obj.cl) === 1 ? 1 : 0,
      hp: Number.isFinite(hpRaw) && hpRaw > 0 && hpRaw < 65536 ? Math.floor(hpRaw) : 0,
      exp: Number.isFinite(exp) ? exp : 0,
    };
  } catch (_) {
    return null;
  }
}

// ---------------------------------------------------------------------------
// STUN client（RFC 5389 Binding Request，仅 IPv4 / UDP）
// ---------------------------------------------------------------------------
const STUN_MAGIC = 0x2112a442;
const DEFAULT_STUN = ['stun.cloudflare.com:3478', 'stun.l.google.com:19302', 'stun.miwifi.com:3478'];

function stunServers() {
  const env = process.env.SB_SQUAD_STUN;
  if (env !== undefined && env !== null) {
    const s = String(env).trim();
    if (!s || /^(off|none|0|false|no)$/i.test(s)) return [];
    return s.split(',').map((x) => x.trim()).filter((x) => /^[^\s:]{1,64}:\d{1,5}$/.test(x));
  }
  return DEFAULT_STUN.slice();
}

function parseStunAddress(attrType, value) {
  if (value.length < 8) return null;
  const family = value[1];
  if (family !== 0x01) return null; // 只支持 IPv4
  let port = value.readUInt16BE(2);
  const addr = Buffer.from(value.subarray(4, 8));
  if (attrType === 0x0020) { // XOR-MAPPED-ADDRESS
    port ^= (STUN_MAGIC >>> 16);
    addr[0] ^= 0x21; addr[1] ^= 0x12; addr[2] ^= 0xa4; addr[3] ^= 0x42;
  }
  return { address: Array.from(addr).join('.'), port };
}

function stunQuery(server, timeoutMs = 1800) {
  return new Promise((resolve) => {
    const idx = String(server).lastIndexOf(':');
    if (idx <= 0) { resolve(null); return; }
    const host = server.slice(0, idx);
    const port = Number(server.slice(idx + 1));
    if (!(port > 0 && port < 65536)) { resolve(null); return; }
    const tx = crypto.randomBytes(12);
    const req = Buffer.alloc(20);
    req.writeUInt16BE(0x0001, 0);      // Binding Request
    req.writeUInt16BE(0, 2);           // length
    req.writeUInt32BE(STUN_MAGIC, 4);
    tx.copy(req, 8);
    let sock;
    let done = false;
    const finish = (res) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      try { sock.close(); } catch (_) {}
      resolve(res);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    try {
      sock = dgram.createSocket('udp4');
      sock.on('error', () => finish(null));
      sock.on('message', (msg) => {
        try {
          if (!msg || msg.length < 20) return;
          if (msg.readUInt16BE(0) !== 0x0101) return;
          if (msg.readUInt32BE(4) !== STUN_MAGIC) return;
          if (!msg.subarray(8, 20).equals(tx)) return;
          const len = msg.readUInt16BE(2);
          let off = 20;
          const end = Math.min(msg.length, 20 + len);
          let mapped = null;
          let xorMapped = null;
          while (off + 4 <= end) {
            const at = msg.readUInt16BE(off);
            const al = msg.readUInt16BE(off + 2);
            const av = msg.subarray(off + 4, off + 4 + al);
            if (at === 0x0020 && !xorMapped) xorMapped = parseStunAddress(at, av);
            else if (at === 0x0001 && !mapped) mapped = parseStunAddress(at, av);
            off += 4 + al + ((4 - (al % 4)) % 4);
          }
          const hit = xorMapped || mapped;
          if (hit && hit.address && hit.port > 0) finish({ address: hit.address, port: hit.port, server });
        } catch (_) {}
      });
      sock.send(req, port, host, () => {});
    } catch (_) { finish(null); }
  });
}

function parseStunReply(msg, tx) {
  try {
    if (!msg || msg.length < 20) return null;
    if (msg.readUInt16BE(0) !== 0x0101) return null;
    if (msg.readUInt32BE(4) !== STUN_MAGIC) return null;
    if (!msg.subarray(8, 20).equals(tx)) return null;
    const len = msg.readUInt16BE(2);
    let off = 20;
    const end = Math.min(msg.length, 20 + len);
    let mapped = null;
    let xorMapped = null;
    while (off + 4 <= end) {
      const at = msg.readUInt16BE(off);
      const al = msg.readUInt16BE(off + 2);
      const av = msg.subarray(off + 4, off + 4 + al);
      if (at === 0x0020 && !xorMapped) xorMapped = parseStunAddress(at, av);
      else if (at === 0x0001 && !mapped) mapped = parseStunAddress(at, av);
      off += 4 + al + ((4 - (al % 4)) % 4);
    }
    const hit = xorMapped || mapped;
    return (hit && hit.address && hit.port > 0) ? hit : null;
  } catch (_) { return null; }
}

/**
 * 17.0.6 修复：在「已经绑定的 UDP 套接字」上发 STUN Binding Request。
 * 旧实现用临时 socket 探测后立刻关闭，公网映射指向已关闭的端口，异网打洞永远打不到房主；
 * 改用真正监听小队端口的 socket 做 STUN，NAT 映射才会把公网端口的入站包转发到房主 UDP 8788。
 */
function stunQueryOnSocket(sock, server, timeoutMs = 1500) {
  return new Promise((resolve) => {
    const idx = String(server).lastIndexOf(':');
    if (!sock || idx <= 0) { resolve(null); return; }
    const host = server.slice(0, idx);
    const port = Number(server.slice(idx + 1));
    if (!(port > 0 && port < 65536)) { resolve(null); return; }
    const tx = crypto.randomBytes(12);
    const req = Buffer.alloc(20);
    req.writeUInt16BE(0x0001, 0);
    req.writeUInt16BE(0, 2);
    req.writeUInt32BE(STUN_MAGIC, 4);
    tx.copy(req, 8);
    let done = false;
    let timer = null;
    const finish = (res) => {
      if (done) return;
      done = true;
      if (timer) clearTimeout(timer);
      try { sock.removeListener('message', onMsg); } catch (_) {}
      resolve(res);
    };
    const onMsg = (msg) => {
      const hit = parseStunReply(msg, tx);
      if (hit) finish({ address: hit.address, port: hit.port, server });
    };
    try {
      sock.on('message', onMsg);
      timer = setTimeout(() => finish(null), timeoutMs);
      sock.send(req, port, host, () => {});
    } catch (_) { finish(null); }
  });
}

/** 并行探测列表，返回第一个成功的 {address, port, server}，全部失败返回 null。 */
function discoverSrflx(servers, timeoutMs = 1800) {
  const list = Array.isArray(servers) ? servers : stunServers();
  if (!list.length) return Promise.resolve(null);
  return new Promise((resolve) => {
    let pending = list.length;
    let settled = false;
    for (const s of list) {
      stunQuery(s, timeoutMs).then((r) => {
        pending -= 1;
        if (settled) return;
        if (r) { settled = true; resolve(r); }
        else if (pending === 0) { settled = true; resolve(null); }
      }).catch(() => { pending -= 1; if (pending === 0 && !settled) { settled = true; resolve(null); } });
    }
  });
}

// ---------------------------------------------------------------------------
// 本机地址 / 端点工具
// ---------------------------------------------------------------------------
function lanIPv4() {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) {
    for (const ni of ifs[name] || []) {
      if (ni && ni.family === 'IPv4' && !ni.internal) out.push(ni.address);
    }
  }
  return out;
}

/** "host:port" 解析；IPv6 不支持（v1 只做 IPv4 LAN / P2P）。 */
function parseHostPort(s) {
  const m = String(s == null ? '' : s).trim().match(/^([^\s:]{1,64}):(\d{1,5})$/);
  if (!m) return null;
  const port = Number(m[2]);
  if (!(port > 0 && port < 65536)) return null;
  return { host: m[1], port };
}

function epFor(ip, port) { return ip + ':' + port; }

module.exports = {
  MAX_DATAGRAM,
  FRAG_THRESHOLD,
  FRAG_DATA_CHARS,
  MAX_FRAGMENTS,
  FRAG_TTL_MS,
  b64u,
  b64uDecode,
  generateKeyPair,
  importPublicKey,
  importPrivateKey,
  deriveSessionKey,
  hmacTag,
  tagEquals,
  punchTag,
  punchAckTag,
  encryptCt,
  decryptCt,
  packetAad,
  wireSize,
  makeFragments,
  packMessages,
  unpackPacket,
  FragReassembler,
  INVITE_PREFIX,
  encodeInvite,
  decodeInvite,
  stunServers,
  stunQuery,
  stunQueryOnSocket,
  discoverSrflx,
  lanIPv4,
  parseHostPort,
  epFor,
  randomNonce: genNonce,
};