'use strict';
/*
 * StarBox 17.0.6 小队 · 密码学 / 邀请码 / STUN / 分片
 * ---------------------------------------------------------------------------
 * 零第三方依赖（Node 内置 crypto / dgram / zlib / os）：
 *   - X25519 密钥交换 → HKDF-SHA256(salt=epoch, info=方向及协议版本, 32)
 *   - AES-256-GCM，12B nonce = 4B 0 || 8B counter，AAD = "d|v2|"+room+"|"+from+"|"+n
 *   - 邀请码 SBX3- + 定长/变长二进制打包 + brotli/deflate + base64url（兼容旧 SBX3 JSON / SBX2Z- / SBX2-）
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
const MAX_FRAGMENTS = 64; // 覆盖八名队员同时携带多层本地化位置和八条求援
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

/** X25519(priv, peerPub) → HKDF-SHA256(shared, salt=epoch, info=方向及协议版本, 32) */
function deriveSessionKey(privRaw, peerPubRaw, roomId, direction) {
  const shared = crypto.diffieHellman({
    privateKey: importPrivateKey(privRaw),
    publicKey: importPublicKey(peerPubRaw),
  });
  if (!['uplink','downlink'].includes(direction)) throw new TypeError('missing link direction');
  const out = crypto.hkdfSync('sha256', shared, Buffer.from(String(roomId || ''), 'utf8'),
    Buffer.from('starbox-squad-v2/' + direction, 'utf8'), 32);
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
  return Buffer.from('d|v2|' + room + '|' + from + '|' + n, 'utf8');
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
    const packet = { v: 2, t: 'd', room, from, n, ct: b64u(ct) };
    if (wireSize(packet) > MAX_DATAGRAM) throw new Error('datagram exceeds 1200 bytes');
    packets.push(packet);
  }
  return { nextCounter: counter, packets, parts: parts.length };
}

/** 解一个加密数据报，返回明文对象；失败返回 null（调用方决定丢弃）。 */
function unpackPacket(key, packet) {
  try {
    if (!packet || packet.v !== 2 || packet.t !== 'd') return null;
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
    if (typeof plain.data !== 'string' || plain.data.length > FRAG_DATA_CHARS || (!b && this.buckets.size >= 32)) return null;
    if (!b) { b = { cnt, parts: new Array(cnt).fill(null), have: 0, at: t }; this.buckets.set(sid, b); }
    if (b.cnt !== cnt) { this.buckets.delete(sid); return null; }
    if (b.parts[idx] === null) { b.parts[idx] = String(plain.data || ''); b.have += 1; }
    b.at = t;
    if (b.have < b.cnt) return null;
    this.buckets.delete(sid);
    try {
      const b64 = b.parts.join('');
      const json = zlib.gunzipSync(b64uDecode(b64),{maxOutputLength:131072}).toString('utf8');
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
const INVITE_PREFIX = 'SBX2-';
// Shorter invite: SBX3- compact tuple + raw deflate + base64url (much shorter than JSON v2);
// legacy SBX2Z- and SBX2- remain accepted for existing invites / older clients.
const INVITE_DEFLATE_PREFIX = 'SBX2Z-';
const INVITE_COMPACT_PREFIX = 'SBX3-';
const ROOM_ID_RE = /^SQ-[A-Z0-9]{4}$/;
const CODE_RE = /^\d{6}$/;
const CAPABILITY_ORDER = ['roster8', 'locationPath', 'incomeDelta', 'rescue', 'audioSource'];

function isInvitePrefix(text) {
  const s = String(text == null ? '' : text);
  return s.startsWith(INVITE_COMPACT_PREFIX) || s.startsWith(INVITE_DEFLATE_PREFIX) || s.startsWith(INVITE_PREFIX);
}

// 定长字段后跟变长段（roomName / ep / lan / relay），整体经 brotli 或 deflate 压缩：
//   [0]      v=2
//   [1..12]  epoch（24 hex → 12B）
//   [13..15] roomId（SQ- 后 4 字符，base36 打包 → 3B）
//   [16..18] code（6 位数字 BCD → 3B）
//   [19..50] pk 原始 32B
//   [51..54] exp：相对当前时间的秒偏移（上限 30 天），0 表示无过期
//   [55]     capabilities 位掩码
//   [56..59] hostId（h_ 后 8 hex → 4B）
//   [... ]   roomName：varint 长度 + UTF-8（限 16 字符）
//   [... ]   flags：bit0-2 ep 数量（≤4）、bit3 hp 显式存在、bit4-5 lan 数量（≤2）
//   [... ]   ep × n：IPv4 → 4B 地址 + 2B 端口；否则 0xFF + varint 长度 + UTF-8
//   [... ]   hp 显式时 2B 端口（8787 缺省省略）
//   [... ]   lan × n：IPv4 → 4B 地址；否则 varint 长度 + UTF-8
//   [... ]   relay：varint 长度 + UTF-8（0 = 空）
const B36_ALPHABET = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ';
const EP_RE = /^[A-Za-z0-9.-]{1,64}:\d{1,5}$/;
const LAN_RE = /^(?:localhost|[0-9.]{7,15})$/;
const IPV4_RE = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/;
const EXP_MAX_OFFSET_S = 30 * 24 * 3600;
const DEFAULT_HTTP_PORT = 8787;

function ipv4Bytes(host) {
  const m = String(host || '').match(IPV4_RE);
  if (!m) return null;
  const octets = m.slice(1).map(Number);
  if (octets.some((o) => o > 255)) return null;
  return Buffer.from(octets);
}

function encodeInvite(payload) {
  const p = payload || {};
  // 定长字段无法容纳非法值（打包会被静默改写成别的合法值），与旧行为「解码返回 null」保持等价：编码期直接拒绝。
  if (!/^[0-9a-f]{24}$/.test(String(p.epoch))) throw new TypeError('bad invite epoch');
  if (!ROOM_ID_RE.test(String(p.r || ''))) throw new TypeError('bad invite roomId');
  if (!CODE_RE.test(String(p.c || ''))) throw new TypeError('bad invite code');
  if (!/^h_[0-9a-f]{8}$/.test(String(p.id || ''))) throw new TypeError('bad invite hostId');
  let pk;
  try { pk = b64uDecode(p.pk); } catch (_) { pk = null; }
  if (!pk || pk.length !== 32) throw new TypeError('bad invite public key');
  const out = [];
  const vint = (n) => {
    n = Math.max(0, Math.floor(Number(n) || 0));
    do { let b = n % 128; n = Math.floor(n / 128); if (n) b |= 0x80; out.push(b); } while (n);
  };
  out.push(2);
  out.push(...Buffer.from(p.epoch, 'hex'));
  let rv = 0;
  for (const ch of Array.from(String(p.r).slice(3, 7))) {
    const i = B36_ALPHABET.indexOf(ch);
    rv = rv * 36 + (i < 0 ? 0 : i);
  }
  out.push((rv >>> 16) & 0xff, (rv >>> 8) & 0xff, rv & 0xff);
  const digits = Array.from(String(p.c)).map(Number);
  for (let i = 0; i < 3; i++) out.push(((digits[i * 2] << 4) | digits[i * 2 + 1]) & 0xff);
  out.push(...pk);
  const expAt = Number(p.exp);
  const expOff = Number.isFinite(expAt) && expAt > Date.now()
    ? Math.min(EXP_MAX_OFFSET_S, Math.max(1, Math.round((expAt - Date.now()) / 1000))) : 0;
  out.push((expOff >>> 24) & 0xff, (expOff >>> 16) & 0xff, (expOff >>> 8) & 0xff, expOff & 0xff);
  const caps = Array.isArray(p.capabilities) ? p.capabilities : CAPABILITY_ORDER;
  let capBits = 0;
  CAPABILITY_ORDER.forEach((name, i) => { if (caps.includes(name)) capBits |= 1 << i; });
  out.push(capBits & 0xff);
  const hid = String(p.id || '').match(/^h_([0-9a-f]{8})$/);
  out.push(...(hid ? Buffer.from(hid[1], 'hex') : Buffer.alloc(4)));
  const name = Array.from(typeof p.n === 'string' ? p.n : '').slice(0, 16).join('');
  const nameBuf = Buffer.from(name, 'utf8');
  vint(nameBuf.length);
  out.push(...nameBuf);
  const eps = [];
  for (const s of Array.isArray(p.ep) ? p.ep : []) {
    if (eps.length >= 4) break;
    const hp = typeof s === 'string' && EP_RE.test(s) ? parseHostPort(s) : null;
    if (hp) eps.push(hp);
  }
  const lans = (Array.isArray(p.lan) ? p.lan : []).filter((x) => typeof x === 'string' && LAN_RE.test(x)).slice(0, 2);
  const hpRaw = Number(p.hp) || 0;
  const hpExplicit = hpRaw > 0 && hpRaw < 65536 && hpRaw !== DEFAULT_HTTP_PORT;
  const relay = typeof p.relay === 'string' && EP_RE.test(p.relay) ? p.relay : '';
  out.push((epCountFlags(eps.length, hpExplicit, lans.length)));
  for (const hp of eps) {
    const ip = ipv4Bytes(hp.host);
    if (ip) { out.push(...ip, (hp.port >>> 8) & 0xff, hp.port & 0xff); }
    else { out.push(0xff); vint(Buffer.byteLength(hp.host, 'utf8')); out.push(...Buffer.from(hp.host, 'utf8'), (hp.port >>> 8) & 0xff, hp.port & 0xff); }
  }
  if (hpExplicit) out.push((hpRaw >>> 8) & 0xff, hpRaw & 0xff);
  for (const s of lans) {
    const ip = ipv4Bytes(s);
    if (ip) out.push(...ip);
    else { out.push(0xff); vint(Buffer.byteLength(s, 'utf8')); out.push(...Buffer.from(s, 'utf8')); }
  }
  vint(Buffer.byteLength(relay, 'utf8'));
  out.push(...Buffer.from(relay, 'utf8'));
  const raw = Buffer.from(out);
  let best = null;
  try { best = zlib.deflateRawSync(raw, { level: 9 }); } catch (_) {}
  try {
    const br = zlib.brotliCompressSync(raw, { params: {
      [zlib.constants.BROTLI_PARAM_QUALITY]: 11,
      [zlib.constants.BROTLI_PARAM_LGWIN]: 16,
      [zlib.constants.BROTLI_PARAM_SIZE_HINT]: raw.length,
    } });
    if (!best || br.length < best.length) best = br;
  } catch (_) {}
  if (!best || best.length >= raw.length) best = raw;
  return INVITE_COMPACT_PREFIX + b64u(best);
}

function epCountFlags(epCount, hpExplicit, lanCount) {
  return (epCount & 7) | (hpExplicit ? 8 : 0) | ((lanCount & 3) << 4);
}

function decodeInviteBinary(buf, now) {
  if (!Buffer.isBuffer(buf) || buf.length < 61 || buf[0] !== 2) return null;
  let off = 1;
  const take = (n) => {
    if (off + n > buf.length) return null;
    const s = buf.subarray(off, off + n);
    off += n;
    return s;
  };
  const readVint = () => {
    let shift = 0, result = 0, b;
    do {
      if (off >= buf.length || shift > 28) return null;
      b = buf[off++];
      result |= (b & 0x7f) << shift;
      shift += 7;
    } while (b & 0x80);
    return result;
  };
  const epoch = take(12); if (!epoch) return null;
  const rid = take(3); if (!rid) return null;
  const code = take(3); if (!code) return null;
  const pk = take(32); if (!pk) return null;
  const expBuf = take(4); if (!expBuf) return null;
  const caps = take(1); if (!caps) return null;
  const hid = take(4); if (!hid) return null;
  const nameLen = readVint(); if (nameLen === null || nameLen > 64) return null;
  const nameBuf = take(nameLen); if (!nameBuf) return null;
  const flags = take(1); if (!flags) return null;
  const epCount = flags[0] & 7;
  const hpExplicit = (flags[0] & 8) !== 0;
  const lanCount = (flags[0] >>> 4) & 3;
  const eps = [];
  for (let i = 0; i < epCount; i++) {
    if (off >= buf.length) return null;
    if (buf[off] === 0xff) {
      off += 1;
      const len = readVint(); if (len === null || len > 80) return null;
      const host = take(len); if (!host) return null;
      const port = take(2); if (!port) return null;
      eps.push(host.toString('utf8') + ':' + port.readUInt16BE(0));
    } else {
      const ip = take(4); if (!ip) return null;
      const port = take(2); if (!port) return null;
      eps.push(Array.from(ip).join('.') + ':' + port.readUInt16BE(0));
    }
  }
  let hp = DEFAULT_HTTP_PORT;
  if (hpExplicit) {
    const p = take(2); if (!p) return null;
    const v = p.readUInt16BE(0);
    if (v > 0 && v < 65536) hp = v;
  }
  const lans = [];
  for (let i = 0; i < lanCount; i++) {
    if (off >= buf.length) return null;
    if (buf[off] === 0xff) {
      off += 1;
      const len = readVint(); if (len === null || len > 16) return null;
      const s = take(len); if (!s) return null;
      lans.push(s.toString('utf8'));
    } else {
      const ip = take(4); if (!ip) return null;
      lans.push(Array.from(ip).join('.'));
    }
  }
  const relayLen = readVint(); if (relayLen === null || relayLen > 80) return null;
  const relayBuf = take(relayLen); if (!relayBuf) return null;
  const expOff = expBuf.readUInt32BE(0);
  return {
    v: 2,
    epoch: epoch.toString('hex'),
    capabilities: CAPABILITY_ORDER.filter((_, i) => caps[0] & (1 << i)),
    r: 'SQ-' + Array.from({ length: 4 }, (_, i) => B36_ALPHABET[Math.floor(rid.readUIntBE(0, 3) / 36 ** (3 - i)) % 36]).join(''),
    c: Array.from(code).map((b) => String((b >>> 4) & 0xf) + String(b & 0xf)).join(''),
    n: nameBuf.toString('utf8'),
    id: 'h_' + hid.toString('hex'),
    pk: b64u(pk),
    ep: eps,
    lan: lans,
    relay: relayBuf.toString('utf8'),
    hp,
    exp: expOff > 0 ? now + expOff * 1000 : 0,
  };
}

// 兼容校验/归一化：新二进制与旧 JSON（SBX3 元组 / SBX2Z / SBX2）共用同一套等价校验。
function finishInvite(obj) {
  if (!obj || typeof obj !== 'object' || Number(obj.v) !== 2 || !/^[0-9a-f]{24}$/.test(String(obj.epoch || '')) || !Array.isArray(obj.capabilities)) return null;
  if (!ROOM_ID_RE.test(String(obj.r || ''))) return null;
  if (!CODE_RE.test(String(obj.c || ''))) return null;
  if (!/^h_[0-9a-f]{8}$/.test(String(obj.id || ''))) return null;
  const pk = b64uDecode(obj.pk);
  if (!pk || pk.length !== 32) return null;
  const ep = Array.isArray(obj.ep) ? obj.ep.filter((x) => typeof x === 'string' && EP_RE.test(x)).slice(0, 8) : [];
  const relay = typeof obj.relay === 'string' && EP_RE.test(obj.relay) ? obj.relay : '';
  const exp = Number(obj.exp);
  const hpRaw = Number(obj.hp);
  return {
    v: 2, epoch: String(obj.epoch), capabilities: obj.capabilities.slice(0, 16),
    r: String(obj.r),
    c: String(obj.c),
    n: typeof obj.n === 'string' ? obj.n.slice(0, 48) : '',
    id: String(obj.id),
    pk: String(obj.pk),
    ep, lan: Array.isArray(obj.lan) ? obj.lan.filter(x => typeof x === 'string' && LAN_RE.test(x)).slice(0, 6) : [],
    relay,
    hp: Number.isFinite(hpRaw) && hpRaw > 0 && hpRaw < 65536 ? Math.floor(hpRaw) : 0,
    exp: Number.isFinite(exp) ? exp : 0,
  };
}

function inviteTupleToObj(arr) {
  if (!Array.isArray(arr) || arr.length < 11) return null;
  const capStr = String(arr[1] == null ? '' : arr[1]);
  return {
    v: Number(arr[0]), capabilities: capStr ? capStr.split(/\s+/).filter(Boolean) : [],
    epoch: arr[2], r: arr[3], c: arr[4], n: arr[5], id: arr[6], pk: arr[7],
    ep: typeof arr[8] === 'string' && arr[8] ? arr[8].split(',').filter(Boolean) : [],
    hp: arr[9], relay: arr[10], exp: arr[11], lan: typeof arr[12] === 'string' && arr[12] ? arr[12].split(',').filter(Boolean) : []
  };
}

function decodeInvite(text) {
  const raw = String(text == null ? '' : text).trim();
  if (!raw || raw.length > 4096) return null;
  const compact = raw.startsWith(INVITE_COMPACT_PREFIX);
  const compressed = compact || raw.startsWith(INVITE_DEFLATE_PREFIX);
  const prefix = compact ? INVITE_COMPACT_PREFIX : (compressed ? INVITE_DEFLATE_PREFIX : INVITE_PREFIX);
  if (!raw.startsWith(prefix)) return null;
  try {
    const body = raw.slice(prefix.length);
    let buf = b64uDecode(body);
    if (!buf || !buf.length) return null;
    if (b64u(buf) !== body) return null;
    if (compact) {
      // 新 SBX3：定长 + 变长二进制（brotli / deflate / 原样）；首字节 0x02 = v2 二进制。
      for (const cand of [tryBrotli(buf), tryInflateRaw(buf), buf]) {
        if (cand && cand.length && cand[0] === 2) {
          const inv = decodeInviteBinary(cand, Date.now());
          if (inv) return finishInvite(inv);
        }
      }
      // 旧 SBX3 JSON 元组（deflate）；SBX2Z-/SBX2- 为 JSON 对象，元组与对象都接受。
      const obj = inviteTupleToObj(JSON.parse(tryInflateRaw(buf).toString('utf8')));
      return obj ? finishInvite(obj) : null;
    }
    const obj = JSON.parse(zlib.inflateRawSync(buf, { maxOutputLength: 4096 }).toString('utf8'));
    return finishInvite(obj);
  } catch (_) {
    return null;
  }
}

function tryBrotli(buf) {
  try { return zlib.brotliDecompressSync(buf, { maxOutputLength: 4096 }); } catch (_) { return null; }
}
function tryInflateRaw(buf) {
  try { return zlib.inflateRawSync(buf, { maxOutputLength: 4096 }); } catch (_) { return null; }
}

// ---------------------------------------------------------------------------
// STUN client（RFC 5389 Binding Request，仅 IPv4 / UDP）
// ---------------------------------------------------------------------------
const STUN_MAGIC = 0x2112a442;
// 与 17.0.6Beta 相同的默认映射探测服务；跨网直连打洞需要房主公网映射端点。
// 管理员仍可用 SB_SQUAD_STUN=off 关闭，或指定其他已批准的映射服务。
const DEFAULT_STUN = ['stun.cloudflare.com:3478', 'stun.l.google.com:19302', 'stun.miwifi.com:3478'];

function stunServers() {
  const env = process.env.SB_SQUAD_STUN;
  if (env !== undefined && env !== null) {
    const s = String(env).trim();
    if (!s || /^(off|none|0|false|no)$/i.test(s)) return [];
    return s.split(',').map((x) => x.trim()).filter((x) => /^[A-Za-z0-9.-]{1,64}:\d{1,5}$/.test(x));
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
  const m = String(s == null ? '' : s).trim().match(/^([A-Za-z0-9.-]{1,64}):(\d{1,5})$/);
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
  INVITE_DEFLATE_PREFIX,
  INVITE_COMPACT_PREFIX,
  isInvitePrefix,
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