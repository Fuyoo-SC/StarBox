'use strict';
// StarBox 社交客户端：REST/WS 客户端 + 本地聊天库(SQLite) + /api/social/* 本地接口
// 零外部依赖（Node 24 内置 https/http/tls/crypto/node:sqlite）；令牌只落 account.json，不进日志/接口。
const fs = require('fs');
const path = require('path');
const os = require('os');
const https = require('https');
const http = require('http');
const crypto = require('crypto');
const { DatabaseSync } = require('node:sqlite');

const CLIENT_VERSION = '17.0.6';
const CLIENT_PLATFORM = 'bridge';
const DEFAULT_ENDPOINT = 'https://154.202.119.190:443';
const WS_GUID = '258EAFA5-E914-47DA-95CA-C5AB0DC85B11';
const MAX_BODY = 32 * 1024;
const SEND_TIMEOUT_MS = 5000;
const PING_INTERVAL_MS = 20000;
const PING_TIMEOUT_MS = 15000;
const LOC_TICK_MS = 1000;
const LOC_KEEPALIVE_MS = 5000;
const LOC_MIN_GAP_MS = 2000;
const RECONNECT_DELAYS = [1000, 2000, 5000, 10000, 30000];
const VOICE_GAP_MS = 6000;
// 报错文案里不暴露 IP（桥接/手机 UI 直接展示错误文本）
function scrubIp(v) {
  let s = String(v == null ? '' : v);
  s = s.replace(/https?:\/\/(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?/gi, '服务器');
  s = s.replace(/(?<![0-9A-Za-z])(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?(?![0-9A-Za-z])/g, '服务器');
  return s;
}

const DEFAULT_CONFIG = {
  friendGateMin: 6, msgMaxWeight: 500, msgMaxCodePoints: 500, msgMaxNewlines: 5,
  ratePerSec: 1, rateBurst: 2, dupWindowSec: 8, messageTtlSec: 172800, locTtlSec: 600,
  onlineHeartbeatSec: 25, squadMaxMembers: 32, pendingOutgoingMax: 20, friendReqPerDay: 20,
  historyDefaultLimit: 50, historyMaxLimit: 100,
  factions: ['联邦', '帝国', '同盟', '独立'], debug: false, maintenance: false,
};
const DEFAULT_UPDATE = {
  android: { versionCode: 0, versionName: '', notes: '', url: '', enabled: false },
  bridge: { version: '', notes: '', url: '', enabled: false },
  notice: '',
};
const DEFAULT_SETTINGS = {
  voicePrompt: false, autoLoc: true, maxStoreMB: 50,
  read: { world: 0, squad: 0, dm: {} },
  manualLoc: {},
};
// 常见星系/行星：locations.json 缺失时的兜底（与文件里英文 name 一致）
const FALLBACK_SYSTEMS = [
  { name: 'Stanton', zh: '斯坦顿', planets: [['Hurston', '赫斯顿'], ['Crusader', '十字军'], ['ArcCorp', '弧光星'], ['microTech', '微科星']] },
  { name: 'Pyro', zh: '派罗', planets: [['Pyro I', '派罗 I'], ['Pyro V', '派罗 V']] },
  { name: 'Nyx', zh: '尼克斯', planets: [['Nyx I', '尼克斯 I'], ['Delamar', '德拉玛']] },
];

// ---------- 小工具 ----------
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
function nowMs() { return Date.now(); }
function intOr(v, d) { const n = Number(v); return Number.isFinite(n) ? Math.trunc(n) : d; }
function cleanText(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 80);
}
function normName(s) {
  return String(s == null ? '' : s).toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[\s_\-·:：,，.。/\\]+/g, '')
    .trim();
}
function isIpHost(h) { return /^\d{1,3}(\.\d{1,3}){3}$/.test(h) || h.includes(':'); }

// 名称 → 稳定整数 ID：FNV-1a 32-bit，对 name.trim() 的 UTF-8 字节逐字节计算（大小写敏感，不额外归一化）。
// 约定调用方传入 locations.json 的规范英文 name（如 "Stanton" / "Hurston" / "Nyx"）。
function stableId(name) {
  const s = String(name == null ? '' : name).trim();
  let h = 0x811c9dc5;
  const buf = Buffer.from(s, 'utf8');
  for (let i = 0; i < buf.length; i += 1) {
    h ^= buf[i];
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

function normalizeConfig(cfg) {
  const merged = { ...DEFAULT_CONFIG, ...(cfg && typeof cfg === 'object' ? cfg : {}) };
  if (!Array.isArray(merged.factions)) merged.factions = DEFAULT_CONFIG.factions.slice();
  return merged;
}
function normalizeUpdate(u) {
  if (!u || typeof u !== 'object') return JSON.parse(JSON.stringify(DEFAULT_UPDATE));
  return {
    android: { ...DEFAULT_UPDATE.android, ...(u.android || {}) },
    bridge: { ...DEFAULT_UPDATE.bridge, ...(u.bridge || {}) },
    notice: typeof u.notice === 'string' ? u.notice : '',
  };
}
function normalizeRequests(r) {
  const out = { incoming: [], outgoing: [] };
  if (r && typeof r === 'object') {
    if (Array.isArray(r.incoming)) out.incoming = r.incoming.filter((x) => x && typeof x === 'object');
    if (Array.isArray(r.outgoing)) out.outgoing = r.outgoing.filter((x) => x && typeof x === 'object');
  }
  return out;
}
function atomicWriteJson(file, value, mode) {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
  const tmp = file + '.' + crypto.randomBytes(6).toString('hex') + '.tmp';
  let fd;
  try {
    fd = fs.openSync(tmp, 'wx', mode || 0o600);
    fs.writeFileSync(fd, JSON.stringify(value) + '\n');
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd = undefined;
    fs.renameSync(tmp, file);
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch (_) {} }
    try { fs.unlinkSync(tmp); } catch (_) {}
  }
}

class RestError extends Error {
  constructor(code, message, status, extra, info) {
    super(message || code || 'ERROR');
    this.code = String(code || 'ERROR');
    this.httpStatus = status || 502;
    this.extra = extra && typeof extra === 'object' ? extra : null;
    this.network = !!(info && info.network);
    this.sysCode = info && info.sysCode ? info.sysCode : '';
  }
}

// ---------- 地点目录（locations.json → 名称/哈希互查） ----------
function createCatalog(publicDir, log) {
  const cat = {
    nodes: [], byId: new Map(), byNorm: new Map(), systems: new Map(),
    systemByHash: new Map(), planetByHash: new Map(), areaByHash: new Map(),
    matchCache: new Map(),
  };
  const addNorm = (key, node) => {
    if (!key) return;
    const ex = cat.byNorm.get(key);
    if (!ex || (node.type === 'LandingZone' && ex.type !== 'LandingZone')) cat.byNorm.set(key, node);
  };
  const regHash = (map, keyName, entry) => {
    if (!keyName) return;
    const h = stableId(keyName);
    if (!map.has(h)) map.set(h, entry);
  };
  const loadNodes = (nodes) => {
    for (const n of nodes) {
      if (!n || !n.id || !n.name) continue;
      cat.nodes.push(n);
      cat.byId.set(String(n.id).toLowerCase(), n);
      const keys = [n.name, n.zh, n.en, n.code].concat(Array.isArray(n.aliases) ? n.aliases : []);
      for (const k of keys) addNorm(normName(k), n);
    }
    for (const n of cat.nodes) {
      if (n.type === 'Star' && n.system) cat.systems.set(n.system, n);
    }
    for (const n of cat.nodes) {
      const keys = [n.name, n.en, n.zh].concat(Array.isArray(n.aliases) ? n.aliases : []);
      if (n.type === 'Star') {
        const entry = { en: n.name, zh: n.zh || n.name, id: n.id };
        for (const k of keys) regHash(cat.systemByHash, k, entry);
      } else {
        const sysNode = cat.systems.get(n.system);
        const sysEn = n.system || (sysNode && sysNode.name) || '';
        const sysZh = (sysNode && (sysNode.zh || sysNode.name)) || sysEn;
        if (n.type === 'Planet' || n.type === 'Moon') {
          const entry = { nameEn: n.name, zh: n.zh || n.name, systemEn: sysEn, systemZh: sysZh, type: n.type };
          for (const k of keys) regHash(cat.planetByHash, k, entry);
        }
        const areaEntry = { nameEn: n.name, zh: n.zh || n.name, systemEn: sysEn, systemZh: sysZh, type: n.type };
        for (const k of keys) regHash(cat.areaByHash, k, areaEntry);
      }
    }
  };
  try {
    const file = path.join(publicDir || path.join(__dirname, 'public'), 'locations.json');
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && Array.isArray(raw.nodes) && raw.nodes.length) loadNodes(raw.nodes);
  } catch (e) {
    if (log) log('读取 locations.json 失败，使用内置地点表：' + (e && e.message));
  }
  if (!cat.nodes.length) {
    for (const sys of FALLBACK_SYSTEMS) {
      const star = { id: 'star-' + sys.name, name: sys.name, en: sys.name, zh: sys.zh, type: 'Star', system: sys.name };
      cat.nodes.push(star);
      cat.byNorm.set(normName(sys.name), star);
      cat.byNorm.set(normName(sys.zh), star);
      cat.systems.set(sys.name, star);
      const entry = { en: sys.name, zh: sys.zh, id: star.id };
      regHash(cat.systemByHash, sys.name, entry);
      regHash(cat.systemByHash, sys.zh, entry);
      for (const [pn, pzh] of sys.planets) {
        const pl = { id: 'pl-' + pn, name: pn, en: pn, zh: pzh, type: 'Planet', system: sys.name };
        cat.byNorm.set(normName(pn), pl);
        const pe = { nameEn: pn, zh: pzh, systemEn: sys.name, systemZh: sys.zh, type: 'Planet' };
        regHash(cat.planetByHash, pn, pe);
        regHash(cat.areaByHash, pn, pe);
      }
    }
  }

  cat.systemFromText = (text) => {
    const t = normName(text);
    if (!t) return null;
    for (const [key, n] of cat.systems) {
      const names = [key, n.name, n.zh, n.en].map(normName).filter(Boolean);
      if (names.some((x) => t === x || t.includes(x))) return n;
    }
    return null;
  };
  cat.longestMatch = (t) => {
    if (!t) return null;
    if (cat.matchCache.has(t)) return cat.matchCache.get(t);
    let best = null;
    for (const [k, cand] of cat.byNorm) {
      if (k.length >= 3 && (t.includes(k) || k.includes(t)) && (!best || k.length > best.k.length)) best = { k, cand };
    }
    const out = best ? best.cand : null;
    if (cat.matchCache.size > 500) cat.matchCache.clear();
    cat.matchCache.set(t, out);
    return out;
  };
  cat.planetNames = (planet) => {
    if (!planet || typeof planet !== 'object') return null;
    const sys = planet.system != null ? cat.systemByHash.get(Number(planet.system)) : null;
    const pl = planet.planet != null ? (cat.planetByHash.get(Number(planet.planet)) || cat.areaByHash.get(Number(planet.planet))) : null;
    const systemName = sys ? (sys.zh || sys.en) : (pl ? (pl.systemZh || pl.systemEn) : null);
    const planetName = pl ? (pl.zh || pl.nameEn) : null;
    if (!systemName && !planetName) return null;
    return { system: systemName || null, planet: planetName || null };
  };
  cat.namesFor = (planet, loc) => {
    const pn = cat.planetNames(planet) || { system: null, planet: null };
    let system = pn.system || null;
    const planetName = pn.planet || null;
    let area = null;
    if (loc && typeof loc === 'object' && loc['37'] != null) {
      const a = cat.areaByHash.get(Number(loc['37']));
      if (a) {
        area = a.zh || a.nameEn;
        if (!system) system = a.systemZh || a.systemEn || null;
      }
    }
    if (!system && !planetName && !area) return null;
    return { system: system || null, planet: planetName || null, area: area || null };
  };
  cat.locationText = (planet, loc) => {
    const n = cat.namesFor(planet, loc);
    if (!n) return '';
    return [n.system, n.planet, n.area].filter(Boolean).join(' · ');
  };
  // 遥测帧 → 位置节点
  cat.resolveFrame = (frame) => {
    let systemNode = null, place = null;
    const hier = frame && frame.actor && frame.actor.state && frame.actor.state.location && frame.actor.state.location.hierarchy;
    if (Array.isArray(hier)) {
      for (const raw of hier.slice(0, 16)) {
        if (raw == null) continue;
        const rawId = typeof raw === 'object' ? (raw.id || raw.uuid || '') : '';
        const rawName = typeof raw === 'object' ? (raw.displayName || raw.name || raw.id || '') : raw;
        const id = cleanText(rawId, 96), name = cleanText(rawName, 96);
        let n = id ? cat.byId.get(id.toLowerCase()) : null;
        if (!n && name) n = cat.byNorm.get(normName(name)) || null;
        if (!n && name) n = cat.longestMatch(normName(name));
        if (!n) {
          const sys = cat.systemFromText(id + ' ' + name);
          if (sys && !systemNode) systemNode = sys;
          continue;
        }
        if (!systemNode && n.system && cat.systems.has(n.system)) systemNode = cat.systems.get(n.system);
        if (n.type === 'Star') systemNode = n; else place = n;
      }
    }
    const sysName = (place && place.system) || (systemNode && (systemNode.system || systemNode.name)) || '';
    let planetNode = null, moonNode = null;
    if (place) {
      let cur = place, depth = 0;
      while (cur && depth < 10) {
        depth += 1;
        if (cur.type === 'Planet') { planetNode = cur; break; }
        if (cur.type === 'Moon' && !moonNode) moonNode = cur;
        cur = cur.parent ? cat.byId.get(String(cur.parent).toLowerCase()) : null;
        if (cur && cur.type === 'Star') break;
      }
      if (!planetNode) planetNode = moonNode;
    }
    const areaNode = place && place !== planetNode && place !== systemNode ? place : null;
    const blocks = {};
    if (sysName) blocks['35'] = stableId(sysName);
    if (planetNode) blocks['36'] = stableId(planetNode.name);
    if (areaNode) blocks['37'] = stableId(areaNode.name);
    const ship = frame && frame.vehicle && frame.vehicle.state ? (frame.vehicle.state.className || frame.vehicle.state.name || '') : '';
    if (ship) blocks['38'] = stableId(cleanText(ship, 80));
    let inGame = true;
    const gs = frame && frame.game && frame.game.state;
    if (typeof gs === 'string' && gs) inGame = gs === 'GAME_STATE_IN_GAME';
    return { blocks, inGame, systemName: sysName, planetName: planetNode ? planetNode.name : null, areaName: areaNode ? areaNode.name : null };
  };
  return cat;
}

// ---------- 本地聊天库 ----------
class LocalStore {
  constructor(file) {
    this.file = file;
    this.db = null;
    this.lastCheckAt = 0;
    this.insertsSinceCheck = 0;
  }
  open() {
    fs.mkdirSync(path.dirname(this.file), { recursive: true });
    this.db = new DatabaseSync(this.file);
    try { this.db.exec('PRAGMA busy_timeout = 5000;'); } catch (_) {}
    try { this.db.exec('PRAGMA journal_mode = WAL;'); } catch (_) {}
    try { this.db.exec('PRAGMA synchronous = NORMAL;'); } catch (_) {}
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        server_id INTEGER,
        client_id TEXT,
        channel TEXT NOT NULL,
        peer_uid INTEGER,
        from_uid INTEGER NOT NULL,
        to_uid INTEGER,
        text TEXT NOT NULL,
        ts INTEGER NOT NULL,
        expires_at INTEGER,
        pending INTEGER NOT NULL DEFAULT 0,
        deleted INTEGER NOT NULL DEFAULT 0,
        unread INTEGER NOT NULL DEFAULT 0,
        nick TEXT,
        avatar TEXT,
        extra TEXT
      );
      CREATE UNIQUE INDEX IF NOT EXISTS idx_msg_server ON messages(server_id) WHERE server_id IS NOT NULL;
      CREATE INDEX IF NOT EXISTS idx_msg_channel ON messages(channel, peer_uid, server_id);
      CREATE INDEX IF NOT EXISTS idx_msg_ts ON messages(ts);
    `);
  }
  close() { try { if (this.db) { try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch (_) {} this.db.close(); } } catch (_) {} this.db = null; }
  get(sql, ...p) { return this.db.prepare(sql).get(...p); }
  all(sql, ...p) { return this.db.prepare(sql).all(...p); }
  run(sql, ...p) { return this.db.prepare(sql).run(...p); }

  cursorOf(read, channel, peerUid) {
    if (channel === 'world') return Number(read && read.world) || 0;
    if (channel === 'squad') return Number(read && read.squad) || 0;
    if (channel === 'dm') return Number(read && read.dm && read.dm[String(peerUid)]) || 0;
    return 0;
  }
  // 写入/合并消息（按 server_id 去重）；unread 仅对 live 收到且非自己且超过游标的消息置 1
  saveMessage(rec, opts = {}) {
    const read = opts.read || {};
    const selfUid = opts.selfUid;
    const live = !!opts.live;
    const serverId = rec.serverId == null ? null : Number(rec.serverId);
    const channel = rec.channel;
    const fromUid = Number(rec.fromUid);
    const toUid = rec.toUid == null ? null : Number(rec.toUid);
    const peer = channel === 'dm' ? (rec.peerUid != null ? Number(rec.peerUid) : (fromUid === selfUid ? toUid : fromUid)) : null;
    const cur = this.cursorOf(read, channel, peer);
    const unreadWanted = live && selfUid != null && fromUid !== selfUid && serverId != null && serverId > cur ? 1 : 0;
    const text = String(rec.text == null ? '' : rec.text);
    const ts = Number(rec.ts) || Date.now();
    const expiresAt = rec.expiresAt == null ? null : Number(rec.expiresAt);
    const nick = rec.nick == null ? null : String(rec.nick);
    const avatar = rec.avatar == null ? null : String(rec.avatar);
    const extra = rec.extra == null ? null : (typeof rec.extra === 'string' ? rec.extra : JSON.stringify(rec.extra));
    const clientId = rec.clientId == null ? null : String(rec.clientId);
    if (serverId != null) {
      const ex = this.get('SELECT id FROM messages WHERE server_id = ?', serverId);
      if (ex) {
        this.run(`UPDATE messages SET client_id = COALESCE(client_id, ?), peer_uid = ?, from_uid = ?, to_uid = ?, text = ?, ts = ?, expires_at = COALESCE(?, expires_at),
                  pending = CASE WHEN ? = 0 THEN 0 ELSE pending END, deleted = CASE WHEN ? = 1 THEN 0 ELSE deleted END,
                  unread = CASE WHEN ? = 1 THEN 1 ELSE unread END, nick = COALESCE(?, nick), avatar = COALESCE(?, avatar), extra = COALESCE(?, extra)
                  WHERE id = ?`,
        clientId, peer, fromUid, toUid, text, ts, expiresAt, rec.pending ? 1 : 0, rec.undelete ? 1 : 0, unreadWanted, nick, avatar, extra, ex.id);
        return this.get('SELECT * FROM messages WHERE id = ?', ex.id);
      }
    }
    const r = this.run(`INSERT INTO messages (server_id, client_id, channel, peer_uid, from_uid, to_uid, text, ts, expires_at, pending, deleted, unread, nick, avatar, extra)
                        VALUES (?,?,?,?,?,?,?,?,?,?,0,?,?,?,?)`,
    serverId, clientId, channel, peer, fromUid, toUid, text, ts, expiresAt, rec.pending ? 1 : 0, unreadWanted, nick, avatar, extra);
    this.insertsSinceCheck += 1;
    return this.get('SELECT * FROM messages WHERE id = ?', Number(r.lastInsertRowid));
  }
  // 发送时先落一条 pending 记录，ACK 后补 server_id
  insertPending(meta, selfUid) {
    const r = this.run(`INSERT INTO messages (server_id, client_id, channel, peer_uid, from_uid, to_uid, text, ts, expires_at, pending, deleted, unread, nick, avatar, extra)
                        VALUES (NULL, ?, ?, ?, ?, ?, ?, ?, NULL, 1, 0, 0, ?, ?, NULL)`,
    meta.clientId, meta.channel, meta.channel === 'dm' ? meta.to : null, selfUid, meta.channel === 'dm' ? meta.to : null,
    String(meta.text == null ? '' : meta.text), Date.now(), meta.nick || null, meta.avatar || null);
    return this.get('SELECT * FROM messages WHERE id = ?', Number(r.lastInsertRowid));
  }
  removePending(clientId) {
    if (!clientId) return;
    try { this.run('DELETE FROM messages WHERE client_id = ? AND pending = 1', String(clientId)); } catch (_) {}
  }
  markDeleted(serverId) {
    const id = Number(serverId);
    if (!Number.isFinite(id)) return;
    try { this.run("UPDATE messages SET deleted = 1, text = '', unread = 0 WHERE server_id = ?", id); } catch (_) {}
  }
  queryHistory(channel, peerUid, since, limit) {
    if (channel === 'dm') {
      if (since > 0) {
        return this.all(`SELECT * FROM messages WHERE channel = 'dm' AND peer_uid = ? AND server_id IS NOT NULL AND server_id > ? ORDER BY server_id ASC LIMIT ?`, peerUid, since, limit);
      }
      const rows = this.all(`SELECT * FROM messages WHERE channel = 'dm' AND peer_uid = ? ORDER BY ts DESC, id DESC LIMIT ?`, peerUid, limit);
      return rows.reverse();
    }
    if (since > 0) {
      return this.all('SELECT * FROM messages WHERE channel = ? AND server_id IS NOT NULL AND server_id > ? ORDER BY server_id ASC LIMIT ?', channel, since, limit);
    }
    const rows = this.all('SELECT * FROM messages WHERE channel = ? ORDER BY ts DESC, id DESC LIMIT ?', channel, limit);
    return rows.reverse();
  }
  maxServerId(channel, peerUid) {
    let row;
    if (channel === 'dm') row = this.get("SELECT MAX(server_id) AS m FROM messages WHERE channel = 'dm' AND peer_uid = ? AND server_id IS NOT NULL", peerUid);
    else row = this.get('SELECT MAX(server_id) AS m FROM messages WHERE channel = ? AND server_id IS NOT NULL', channel);
    return row && row.m ? Number(row.m) : 0;
  }
  countUnread(read) {
    read = read || {};
    const w = this.get("SELECT COUNT(*) AS c FROM messages WHERE channel = 'world' AND unread = 1 AND deleted = 0 AND server_id IS NOT NULL AND server_id > ?", Number(read.world) || 0);
    const s = this.get("SELECT COUNT(*) AS c FROM messages WHERE channel = 'squad' AND unread = 1 AND deleted = 0 AND server_id IS NOT NULL AND server_id > ?", Number(read.squad) || 0);
    const dm = {};
    const rows = this.all("SELECT DISTINCT peer_uid FROM messages WHERE channel = 'dm' AND unread = 1 AND deleted = 0 AND server_id IS NOT NULL AND peer_uid IS NOT NULL");
    for (const r of rows) {
      const peer = Number(r.peer_uid);
      const cur = Number(read.dm && read.dm[String(peer)]) || 0;
      const c = this.get("SELECT COUNT(*) AS c FROM messages WHERE channel = 'dm' AND peer_uid = ? AND unread = 1 AND deleted = 0 AND server_id IS NOT NULL AND server_id > ?", peer, cur);
      if (Number(c.c) > 0) dm[String(peer)] = Number(c.c);
    }
    return { world: Number(w.c) || 0, squad: Number(s.c) || 0, dm };
  }
  clearUnread(channel, peerUid, cursor) {
    const cur = Number(cursor) || 0;
    if (channel === 'dm') this.run('UPDATE messages SET unread = 0 WHERE channel = ? AND peer_uid = ? AND unread = 1 AND server_id IS NOT NULL AND server_id <= ?', 'dm', peerUid, cur);
    else this.run('UPDATE messages SET unread = 0 WHERE channel = ? AND unread = 1 AND server_id IS NOT NULL AND server_id <= ?', channel, cur);
  }
  bytes() {
    let total = 0;
    for (const f of [this.file, this.file + '-wal', this.file + '-shm']) {
      try { total += fs.statSync(f).size; } catch (_) {}
    }
    return total;
  }
  stats() {
    let messages = 0;
    try { messages = Number(this.get('SELECT COUNT(*) AS c FROM messages').c) || 0; } catch (_) {}
    return { bytes: this.bytes(), messages };
  }
  checkpoint() { try { this.db.exec('PRAGMA wal_checkpoint(PASSIVE);'); } catch (_) {} }
  // 超出 maxStoreMB 时删最旧消息并 VACUUM 回收（按 checkpoint 后的主库大小估算保留量）
  prune(limitBytes) {
    let deleted = 0;
    const limit = Math.max(64 * 1024, Number(limitBytes) || 0);
    try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch (_) {}
    for (let round = 0; round < 12; round += 1) {
      const st = this.stats();
      if (st.bytes <= limit) break;
      if (!st.messages) break;
      let dbSize = 0;
      try { dbSize = fs.statSync(this.file).size; } catch (_) {}
      const main = Math.max(dbSize, st.bytes - 64 * 1024);
      if (main <= limit) break;
      const excess = main - limit;
      const avg = Math.max(96, Math.floor(dbSize / Math.max(1, st.messages)));
      let batch = Math.ceil((excess * 1.12) / avg) + 5;
      batch = Math.max(10, Math.min(Math.ceil(st.messages * 0.9), batch));
      const r = this.run('DELETE FROM messages WHERE id IN (SELECT id FROM messages ORDER BY id ASC LIMIT ?)', batch);
      const changed = Number(r.changes) || 0;
      deleted += changed;
      try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch (_) {}
      try { this.db.exec('VACUUM;'); } catch (_) {}
      try { this.db.exec('PRAGMA wal_checkpoint(TRUNCATE);'); } catch (_) {}
      if (changed === 0) break;
    }
    return deleted;
  }
}

// ---------- 最小 RFC6455 WebSocket 客户端 ----------
class WsConn {
  constructor(socket) {
    this.socket = socket;
    this.buffer = Buffer.alloc(0);
    this.fragOpcode = 0;
    this.fragChunks = [];
    this.fragLen = 0;
    this.closeSent = false;
    this.closeInfo = null;
    this.closed = false;
    this.onFrame = null;
    this.onClose = null;
    this._queue = [];
    this._closeFired = false;
    this._closeQueued = false;
    this._killTimer = null;
    socket.on('data', (c) => this._feed(c));
    socket.on('error', () => { try { socket.destroy(); } catch (_) {} });
    socket.on('close', () => this._fireClose());
    socket.on('end', () => { try { socket.end(); } catch (_) {} });
  }
  isOpen() { return !this.closed && !this.socket.destroyed; }
  setHandlers(onFrame, onClose) {
    this.onFrame = onFrame || null;
    this.onClose = onClose || null;
    const q = this._queue.splice(0);
    for (const item of q) {
      if (item.close) { this._closeQueued = true; continue; }
      try { if (this.onFrame) this.onFrame(item); } catch (_) {}
    }
    if (this._closeQueued) this._fireClose();
  }
  _fireClose() {
    if (this._closeFired) return;
    this._closeFired = true;
    this.closed = true;
    if (this._killTimer) { clearTimeout(this._killTimer); this._killTimer = null; }
    const info = this.closeInfo || { code: 1006, reason: 'connection closed' };
    if (this.onClose) { try { this.onClose(info); } catch (_) {} } else this._closeQueued = true;
  }
  _deliver(payload) {
    let frame;
    try { frame = JSON.parse(payload.toString('utf8')); } catch (_) { return; }
    if (!frame || typeof frame !== 'object') return;
    if (this.onFrame) { try { this.onFrame(frame); } catch (_) {} } else this._queue.push(frame);
  }
  _feed(chunk) {
    if (!chunk || !chunk.length) return;
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : Buffer.from(chunk);
    while (!this.closed) {
      const buf = this.buffer;
      if (buf.length < 2) return;
      const b0 = buf[0], b1 = buf[1];
      const fin = (b0 & 0x80) !== 0;
      const rsv = b0 & 0x70;
      const opcode = b0 & 0x0f;
      const masked = (b1 & 0x80) !== 0;
      let len = b1 & 0x7f;
      let off = 2;
      if (rsv) { this.close(1002, 'rsv'); return; }
      if (len === 126) {
        if (buf.length < 4) return;
        len = buf.readUInt16BE(2); off = 4;
      } else if (len === 127) {
        if (buf.length < 10) return;
        const big = buf.readBigUInt64BE(2);
        if (big > 16n * 1024n * 1024n) { this.terminate(); return; }
        len = Number(big); off = 10;
      }
      let mask = null;
      if (masked) {
        if (buf.length < off + 4) return;
        mask = buf.subarray(off, off + 4); off += 4;
      }
      if (buf.length < off + len) return;
      let payload = buf.subarray(off, off + len);
      if (mask) {
        payload = Buffer.from(payload);
        for (let i = 0; i < payload.length; i += 1) payload[i] ^= mask[i & 3];
      } else payload = Buffer.from(payload);
      this.buffer = buf.subarray(off + len);
      this._handleFrame(fin, opcode, payload);
    }
  }
  _handleFrame(fin, opcode, payload) {
    if (opcode === 0x8) { this._onCloseFrame(payload); return; }
    if (opcode === 0x9) { this.sendFrame(0xA, payload); return; }
    if (opcode === 0xA) return;
    if (opcode === 0x2) { this.close(1003, 'binary not supported'); return; }
    if (opcode === 0x0) {
      if (!this.fragOpcode) { this.close(1002, 'unexpected continuation'); return; }
      this.fragLen += payload.length;
      if (this.fragLen > 16 * 1024 * 1024) { this.terminate(); return; }
      this.fragChunks.push(payload);
      if (fin) {
        const full = Buffer.concat(this.fragChunks, this.fragLen);
        const op = this.fragOpcode;
        this.fragOpcode = 0; this.fragChunks = []; this.fragLen = 0;
        if (op === 0x1) this._deliver(full);
      }
      return;
    }
    if (opcode === 0x1) {
      if (this.fragOpcode) { this.close(1002, 'fragment in progress'); return; }
      if (fin) { this._deliver(payload); return; }
      this.fragOpcode = 0x1; this.fragChunks = [payload]; this.fragLen = payload.length;
      return;
    }
    this.close(1002, 'bad opcode');
  }
  _onCloseFrame(payload) {
    let code = 1005, reason = '';
    if (payload.length >= 2) {
      code = payload.readUInt16BE(0);
      reason = payload.subarray(2).toString('utf8').slice(0, 120);
    }
    this.closeInfo = { code, reason };
    if (!this.closeSent) {
      this.closeSent = true;
      const p = Buffer.allocUnsafe(2);
      p.writeUInt16BE(code === 1005 || code === 1006 ? 1000 : code, 0);
      try { this.sendFrame(0x8, p); } catch (_) {}
    }
    try { this.socket.end(); } catch (_) {}
    this._killTimer = setTimeout(() => this.terminate(), 800);
    if (this._killTimer.unref) this._killTimer.unref();
  }
  sendFrame(opcode, data) {
    if (this.closed || this.socket.destroyed || !this.socket.writable) return false;
    const payload = Buffer.isBuffer(data) ? data : Buffer.from(data || '');
    const len = payload.length;
    let header;
    if (len < 126) {
      header = Buffer.allocUnsafe(2);
      header[0] = 0x80 | opcode; header[1] = 0x80 | len;
    } else if (len <= 0xffff) {
      header = Buffer.allocUnsafe(4);
      header[0] = 0x80 | opcode; header[1] = 0x80 | 126; header.writeUInt16BE(len, 2);
    } else {
      header = Buffer.allocUnsafe(10);
      header[0] = 0x80 | opcode; header[1] = 0x80 | 127; header.writeBigUInt64BE(BigInt(len), 2);
    }
    const mask = crypto.randomBytes(4);
    const masked = Buffer.allocUnsafe(len);
    for (let i = 0; i < len; i += 1) masked[i] = payload[i] ^ mask[i & 3];
    try {
      this.socket.write(Buffer.concat([header, mask, masked]));
      return true;
    } catch (_) { this.terminate(); return false; }
  }
  send(obj) {
    try { return this.sendFrame(0x1, Buffer.from(JSON.stringify(obj), 'utf8')); } catch (_) { return false; }
  }
  close(code = 1000, reason = '') {
    if (this.closeSent) return;
    this.closeSent = true;
    const r = Buffer.from(String(reason || ''), 'utf8').subarray(0, 120);
    const p = Buffer.allocUnsafe(2 + r.length);
    p.writeUInt16BE(code || 1000, 0);
    r.copy(p, 2);
    try { this.sendFrame(0x8, p); } catch (_) {}
    try { this.socket.end(); } catch (_) {}
    this._killTimer = setTimeout(() => this.terminate(), 800);
    if (this._killTimer.unref) this._killTimer.unref();
  }
  terminate() {
    try { this.socket.destroy(); } catch (_) {}
  }
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0, done = false;
    req.on('error', () => { if (!done) { done = true; reject(new RestError('BAD_REQUEST', '请求读取失败', 400)); } });
    req.on('data', (c) => {
      if (done) return;
      size += c.length;
      if (size > limit) { done = true; reject(new RestError('BODY_TOO_LARGE', '请求内容过大', 413)); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      if (done) return;
      done = true;
      const text = Buffer.concat(chunks).toString('utf8').trim();
      if (!text) return resolve({});
      let obj;
      try { obj = JSON.parse(text); } catch (_) { return reject(new RestError('BAD_JSON', '请求格式错误', 400)); }
      if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return reject(new RestError('BAD_JSON', '请求格式错误', 400));
      resolve(obj);
    });
  });
}

function normalizeManualLoc(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const out = {};
  if (typeof raw.inGame === 'boolean') out.inGame = raw.inGame;
  if (typeof raw.gameServer === 'string' && raw.gameServer.trim()) out.gameServer = raw.gameServer.trim().slice(0, 32);
  if (Number.isSafeInteger(raw.systemId)) out.systemId = raw.systemId;
  if (Number.isSafeInteger(raw.planetId)) out.planetId = raw.planetId;
  if (raw.location && typeof raw.location === 'object' && !Array.isArray(raw.location)) {
    const loc = {};
    const map = { system: 'system', systemId: 'system', '35': 'system', planet: 'planet', planetId: 'planet', '36': 'planet', area: 'area', areaId: 'area', '37': 'area', ship: 'ship', shipId: 'ship', '38': 'ship' };
    for (const [k, v] of Object.entries(raw.location)) {
      const key = map[k];
      if (!key) continue;
      const n = Number(v);
      if (Number.isSafeInteger(n)) loc[key] = n;
    }
    if (Object.keys(loc).length) out.location = loc;
  }
  return out;
}

// ---------- 客户端单例 ----------
const client = {
  started: false,
  closed: false,
  // 配置
  stateDir: '', port: 8787, voice: null, debugLog: null, publicDir: '', getTelemetry: null,
  endpoint: DEFAULT_ENDPOINT, insecure: false, caPath: '', ca: null, tlsReject: true, configError: '',
  catalog: null,
  // 持久化
  account: null, settings: JSON.parse(JSON.stringify(DEFAULT_SETTINGS)),
  accountFile: '', settingsFile: '', storeFile: '', store: null,
  // 资料/缓存
  users: new Map(),
  profile: null, profileVersion: 1, ban: { active: false }, maintenance: false,
  consent: null, consentKnown: false, needsConsent: false,
  terms: null, privacy: null, update: normalizeUpdate(null), config: normalizeConfig(null),
  friendRequests: { incoming: [], outgoing: [] }, squad: null,
  friendsCache: null, friendUids: new Set(), blockedCache: [], limits: null,
  friendGateMin: 6, canUseFriendsVisibility: false,
  onlineList: [], onlineCount: 0, inGameCount: 0, worldSummary: { count: 0, inGame: 0, ts: 0 },
  presencesInit: false, prevOnlineFriends: new Set(), prevSameServerFriends: new Set(),
  onlinePrompted: new Set(), sameServerPrompted: new Set(),
  // WS 状态
  ws: null, connecting: false, helloReceived: false, authError: false,
  lastError: '', reconnectCount: 0, backoffIndex: 0, reconnectTimer: null,
  connSeq: 0, lastFrameAt: 0, pingTimer: null, pendingPingId: null, pendingPingAt: 0, pingSeq: 0,
  helloWaiters: new Set(),
  // LOC / 定时
  locTimer: null, storeTimer: null, lastLocAt: 0, lastLocSentAt: 0, lastLocSig: '', locSeq: 0,
  lastLocLogAt: 0, lastLocLogSig: '',
  // 发送等待 / 语音 / 刷新
  pendingSends: new Map(), sentMeta: new Map(),
  voiceQueue: [], voicePumping: false, voiceTimer: null, lastVoiceAt: 0,
  refreshMePromise: null, refreshFriendsPromise: null, friendsRefreshTimer: null,
  lastStoreCheckAt: 0,

  log(msg, data) {
    try { if (this.debugLog && typeof this.debugLog.push === 'function') this.debugLog.push('social', msg, data); } catch (_) {}
  },
  uid() { return this.account && this.account.uid != null ? Number(this.account.uid) : null; },
  state() {
    if (!this.account || !this.account.token) return 'unregistered';
    if (this.ws && this.helloReceived) return 'online';
    if (this.authError) return 'auth_error';
    if (this.maintenance) return 'maintenance';
    if (this.connecting) return 'connecting';
    return 'offline';
  },
  wsConnected() { return !!(this.ws && this.ws.isOpen()); },
  isAuthed() { return !!(this.ws && this.ws.isOpen() && this.helloReceived); },

  configure(opts) {
    opts = opts || {};
    this.debugLog = opts.debugLog || null;
    this.voice = opts.voice || null;
    this.port = Number(opts.port) || this.port;
    this.publicDir = opts.publicDir || path.join(__dirname, 'public');
    this.getTelemetry = typeof opts.getTelemetry === 'function' ? opts.getTelemetry : null;
    this.stateDir = path.resolve(opts.stateDir || process.env.SB_STATE_DIR ||
      path.join(process.env.LOCALAPPDATA || os.homedir(), 'StarBox', 'state-v2'));
    const socialDir = path.join(this.stateDir, 'social');
    this.accountFile = path.join(socialDir, 'account.json');
    this.settingsFile = path.join(socialDir, 'settings.json');
    this.storeFile = path.join(this.stateDir, 'chat message', 'chat.db');
    this.endpoint = String(process.env.SB_SOCIAL_URL || DEFAULT_ENDPOINT).trim().replace(/\/+$/, '');
    this.insecure = process.env.SB_SOCIAL_INSECURE === '1';
    this.caPath = process.env.SB_SOCIAL_CA ? path.resolve(process.env.SB_SOCIAL_CA) : path.join(__dirname, 'social', 'server.crt');
    this.configError = '';
    let ep = null;
    try { ep = new URL(this.endpoint); } catch (_) { this.configError = '社交服务地址无效'; }
    if (!this.configError && ep && ep.protocol !== 'https:' && ep.protocol !== 'http:') this.configError = '社交服务地址必须为 https';
    if (!this.configError && ep && ep.protocol === 'http:' && !this.insecure) this.configError = '社交服务地址必须为 https（本地调试请设置 SB_SOCIAL_INSECURE=1）';
    // 证书固定：有 server.crt 时 ca:[cert]+rejectUnauthorized；仅 SB_SOCIAL_INSECURE=1 才跳过校验
    this.ca = null;
    this.tlsReject = !this.insecure;
    try {
      if (fs.existsSync(this.caPath)) this.ca = fs.readFileSync(this.caPath);
      else if (!this.insecure) this.log('未找到社交服务器证书：' + this.caPath);
    } catch (e) { this.log('读取社交服务器证书失败：' + (e && e.message)); }
    if (this.insecure) {
      console.warn('[social] 警告：SB_SOCIAL_INSECURE=1，已关闭 TLS 校验/允许 http（仅限本地测试）');
      this.log('警告：SB_SOCIAL_INSECURE=1，已关闭 TLS 校验（仅本地测试）');
    }
    this.catalog = createCatalog(this.publicDir, (m) => this.log(m));
  },

  loadSettings() {
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(this.settingsFile, 'utf8')); } catch (_) { raw = null; }
    const s = JSON.parse(JSON.stringify(DEFAULT_SETTINGS));
    if (raw && typeof raw === 'object') {
      if (typeof raw.voicePrompt === 'boolean') s.voicePrompt = raw.voicePrompt;
      if (typeof raw.autoLoc === 'boolean') s.autoLoc = raw.autoLoc;
      if (Number.isFinite(Number(raw.maxStoreMB))) s.maxStoreMB = Math.min(500, Math.max(10, Math.trunc(Number(raw.maxStoreMB))));
      const r = raw.read && typeof raw.read === 'object' ? raw.read : {};
      s.read.world = Number.isSafeInteger(r.world) && r.world >= 0 ? r.world : 0;
      s.read.squad = Number.isSafeInteger(r.squad) && r.squad >= 0 ? r.squad : 0;
      s.read.dm = {};
      if (r.dm && typeof r.dm === 'object') {
        for (const [k, v] of Object.entries(r.dm)) {
          if (/^\d+$/.test(k) && Number.isSafeInteger(v) && v >= 0) s.read.dm[k] = v;
        }
      }
      s.manualLoc = normalizeManualLoc(raw.manualLoc);
    }
    this.settings = s;
  },
  saveSettings() {
    try { atomicWriteJson(this.settingsFile, this.settings, 0o600); } catch (e) { this.log('保存 settings.json 失败：' + (e && e.message)); }
  },
  loadAccount() {
    let raw = null;
    try { raw = JSON.parse(fs.readFileSync(this.accountFile, 'utf8')); } catch (_) { raw = null; }
    if (raw && typeof raw === 'object' && Number.isSafeInteger(Number(raw.uid)) && typeof raw.token === 'string' && raw.token.length >= 16) {
      this.account = {
        uid: Number(raw.uid), token: raw.token, nickname: String(raw.nickname || ''), avatar: String(raw.avatar || '0'),
        faction: String(raw.faction || ''), createdAt: Number(raw.createdAt) || Date.now(), origin: String(raw.origin || this.endpoint),
      };
    } else {
      this.account = null;
    }
  },
  saveAccount() {
    if (!this.account) return;
    try {
      atomicWriteJson(this.accountFile, {
        uid: this.account.uid, token: this.account.token, nickname: this.account.nickname || '',
        avatar: this.account.avatar || '0', faction: this.account.faction || '',
        createdAt: this.account.createdAt || Date.now(), origin: this.account.origin || this.endpoint,
      }, 0o600);
    } catch (e) { this.log('保存 account.json 失败：' + (e && e.message)); }
  },

  init(opts) {
    if (this.started) return this;
    this.configure(opts);
    if (this.configError) this.log('社交配置错误：' + this.configError);
    try {
      this.loadSettings();
      this.store = new LocalStore(this.storeFile);
      this.store.open();
      this.loadAccount();
    } catch (e) {
      this.lastError = '本地社交存储不可用';
      this.log('初始化本地存储失败：' + (e && e.message));
      this.started = true;
      return this;
    }
    this.started = true;
    this.closed = false;
    this.lastStoreCheckAt = Date.now();
    this.locTimer = setInterval(() => { try { this.locTick(); } catch (_) {} }, LOC_TICK_MS);
    if (this.locTimer.unref) this.locTimer.unref();
    this.storeTimer = setInterval(() => {
      try { this.maybeEnforceStore(true); this.store.checkpoint(); } catch (_) {}
    }, 30000);
    if (this.storeTimer.unref) this.storeTimer.unref();
    this.log('社交客户端启动 endpoint=' + this.endpoint + ' 已注册=' + (this.account ? this.account.uid : '否') + ' maxStoreMB=' + this.settings.maxStoreMB);
    if (this.account && this.account.token && !this.configError) this.connect();
    return this;
  },
  shutdown() {
    if (this.closed) return;
    this.closed = true;
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    if (this.locTimer) { clearInterval(this.locTimer); this.locTimer = null; }
    if (this.storeTimer) { clearInterval(this.storeTimer); this.storeTimer = null; }
    if (this.voiceTimer) { clearTimeout(this.voiceTimer); this.voiceTimer = null; }
    if (this.friendsRefreshTimer) { clearTimeout(this.friendsRefreshTimer); this.friendsRefreshTimer = null; }
    this.stopPing();
    this.rejectPendingSends('OFFLINE', '社交客户端已关闭');
    for (const w of [...this.helloWaiters]) { try { w(false); } catch (_) {} }
    this.helloWaiters.clear();
    const ws = this.ws;
    this.ws = null; this.helloReceived = false;
    if (ws) { try { ws.close(1000, 'bye'); } catch (_) { try { ws.terminate(); } catch (__) {} } }
    try { if (this.store) this.store.close(); } catch (_) {}
    this.log('社交客户端已关闭');
  },

  status() {
    const uid = this.uid();
    const unread = this.store ? this.store.countUnread(this.settings.read) : { world: 0, squad: 0, dm: {} };
    const local = this.store ? this.store.stats() : { bytes: 0, messages: 0 };
    const registered = !!(this.account && this.account.token);
    return {
      ok: true,
      endpoint: this.endpoint,
      registered,
      hasToken: registered,
      uid: uid == null ? null : uid,
      state: this.state(),
      wsConnected: this.wsConnected(),
      lastError: scrubIp(this.lastError || ''),
      reconnectCount: this.reconnectCount,
      lastFrameAt: this.lastFrameAt || 0,
      profile: this.profile ? { ...this.profile } : null,
      ban: this.ban && typeof this.ban === 'object' ? { ...this.ban } : { active: false },
      maintenance: !!this.maintenance,
      needsConsent: !!this.needsConsent,
      consent: this.consent ? { ...this.consent } : null,
      terms: this.terms ? { ...this.terms } : null,
      privacy: this.privacy ? { ...this.privacy } : null,
      update: normalizeUpdate(this.update),
      config: normalizeConfig(this.config),
      friendRequests: normalizeRequests(this.friendRequests),
      squad: this.squad ? JSON.parse(JSON.stringify(this.squad)) : null,
      friendsCount: this.friendUids.size,
      onlineCount: this.onlineCount,
      inGameCount: this.inGameCount,
      unread,
      voicePrompt: !!this.settings.voicePrompt,
      autoLoc: this.settings.autoLoc !== false,
      manualLoc: JSON.parse(JSON.stringify(this.settings.manualLoc || {})),
      localStore: { bytes: local.bytes, limitMB: this.settings.maxStoreMB, messages: local.messages },
      lastLocAt: this.lastLocAt || 0,
      profileVersion: this.profileVersion,
    };
  },
  snapshot() {
    const st = this.status();
    let friends = [];
    try {
      if (this.friendsCache) {
        const ef = this.enrichFriendsPayload(this.friendsCache);
        if (ef && Array.isArray(ef.friends)) friends = ef.friends;
      }
    } catch (_) {}
    let online = [];
    try { online = Array.isArray(this.onlineList) ? JSON.parse(JSON.stringify(this.onlineList)) : []; } catch (_) {}
    const tail = { world: [], squad: [], dm: {} };
    try {
      if (this.store) {
        tail.world = this.store.queryHistory('world', null, 0, 30).map((r) => this.enrichRow(r));
        tail.squad = this.store.queryHistory('squad', null, 0, 30).map((r) => this.enrichRow(r));
        const peers = this.store.all("SELECT peer_uid, MAX(ts) AS mts FROM messages WHERE channel='dm' AND peer_uid IS NOT NULL GROUP BY peer_uid ORDER BY mts DESC LIMIT 20");
        for (const pr of peers) {
          const pu = Number(pr.peer_uid);
          if (!Number.isSafeInteger(pu)) continue;
          tail.dm[String(pu)] = this.store.queryHistory('dm', pu, 0, 20).map((r) => this.enrichRow(r));
        }
      }
    } catch (e) { this.log('生成快照尾部消息失败：' + (e && e.message || e)); }
    return {
      ...st,
      ok: true,
      rev: Date.now(),
      friends,
      online,
      banned: !!(this.ban && this.ban.active) || !!(this.profile && this.profile.op === 'ban'),
      tail,
    };
  },
  summary() {
    const st = this.status();
    return {
      state: st.state, uid: st.uid, registered: st.registered, wsConnected: st.wsConnected,
      reconnectCount: st.reconnectCount, lastError: st.lastError, lastFrameAt: st.lastFrameAt,
      unread: st.unread, friendsCount: st.friendsCount, onlineCount: st.onlineCount,
      lastLocAt: st.lastLocAt, localStore: st.localStore,
    };
  },
};

// ---------- REST / WS 传输 ----------
const SEND_ERR_STATUS = {
  OFFLINE: 503, TIMEOUT: 504, MAINTENANCE: 503, BANNED: 403, CONSENT_REQUIRED: 409,
  RATE_LIMIT: 429, DUPLICATE: 409, NOT_FRIENDS: 403, NO_SQUAD: 409,
  TEXT_TOO_LONG: 400, URL_FORBIDDEN: 400, EMPTY_TEXT: 400, BAD_TEXT: 400, TOO_MANY_NEWLINES: 400,
  BAD_CHANNEL: 400, BAD_REQUEST: 400, UNSUPPORTED_TYPE: 400, INTERNAL: 500,
};
const RATE_LIMIT_SEND_CODES = new Set(['RATE_LIMIT']);

Object.assign(client, {
  restErrorFrom(status, data) {
    const e = data && data.error && typeof data.error === 'object' ? data.error : null;
    const extra = {};
    if (e) {
      for (const k of Object.keys(e)) if (k !== 'code' && k !== 'msg' && k !== 'message') extra[k] = e[k];
    }
    const code = e ? String(e.code || 'ERROR') : ('HTTP_' + status);
    const message = scrubIp(e ? String(e.msg || e.message || code) : (data && typeof data.error === 'string' ? data.error : '社交服务器返回错误'));
    let httpStatus = status >= 400 && status < 600 ? status : 502;
    if (status >= 500 && status !== 503) httpStatus = 502;
    return new RestError(code, message, httpStatus, extra);
  },
  httpRequest(method, apiPath, opts) {
    opts = opts || {};
    return new Promise((resolve, reject) => {
      if (this.configError) return reject(new RestError('OFFLINE', this.configError, 503, null, { network: true }));
      let target;
      try { target = new URL(apiPath, this.endpoint + '/'); } catch (_) { return reject(new RestError('BAD_ENDPOINT', '社交服务地址无效', 503, null, { network: true })); }
      if (opts.query) {
        for (const [k, v] of Object.entries(opts.query)) {
          if (v !== undefined && v !== null && v !== '') target.searchParams.set(k, String(v));
        }
      }
      const isHttps = target.protocol === 'https:';
      if (!isHttps && !this.insecure) return reject(new RestError('OFFLINE', '社交服务地址必须使用 https', 503, null, { network: true }));
      const payload = opts.body === undefined ? null : Buffer.from(JSON.stringify(opts.body), 'utf8');
      const headers = { Accept: 'application/json' };
      if (payload) { headers['Content-Type'] = 'application/json'; headers['Content-Length'] = payload.length; }
      if (opts.token) headers.Authorization = 'Bearer ' + opts.token;
      const options = {
        method, host: target.hostname, port: target.port ? Number(target.port) : (isHttps ? 443 : 80),
        path: target.pathname + target.search, headers, agent: false,
      };
      if (isHttps) { options.rejectUnauthorized = this.tlsReject; if (this.ca) options.ca = [this.ca]; }
      const mod = isHttps ? https : http;
      let settled = false;
      const finish = (fn, arg) => { if (settled) return; settled = true; fn(arg); };
      let req;
      try { req = mod.request(options, (res) => {
        const chunks = [];
        let size = 0;
        res.on('data', (c) => {
          size += c.length;
          if (size > 2 * 1024 * 1024) { try { req.destroy(); } catch (_) {} return; }
          chunks.push(c);
        });
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8');
          let data = null;
          try { data = text ? JSON.parse(text) : null; } catch (_) { data = null; }
          finish(resolve, { status: res.statusCode || 0, data, text });
        });
        res.on('error', () => finish(reject, new RestError('OFFLINE', '社交服务器连接中断', 503, null, { network: true })));
      }); } catch (e) { return finish(reject, new RestError('OFFLINE', '社交服务器无法连接', 503, null, { network: true, sysCode: e && e.code })); }
      req.setTimeout(Number(opts.timeoutMs) || 8000, () => { try { req.destroy(Object.assign(new Error('timeout'), { code: 'ETIMEDOUT' })); } catch (_) {} });
      req.on('error', (e) => {
        const timeout = e && e.code === 'ETIMEDOUT';
        finish(reject, new RestError('OFFLINE', timeout ? '社交服务器响应超时' : '社交服务器无法连接', 503, null, { network: true, sysCode: e && e.code }));
      });
      if (payload) req.write(payload);
      req.end();
    });
  },
  async api(method, apiPath, opts) {
    opts = opts || {};
    const auth = opts.auth !== false;
    const token = auth ? (opts.token || (this.account && this.account.token) || '') : '';
    if (auth && !token) throw new RestError('UNREGISTERED', '请先注册社交账号', 400);
    const started = Date.now();
    let res;
    try {
      res = await this.httpRequest(method, apiPath, { query: opts.query, body: opts.body, token, timeoutMs: opts.timeoutMs });
    } catch (e) {
      if (e instanceof RestError) { this.log('api 失败 ' + method + ' ' + apiPath + '：' + e.message); throw e; }
      throw new RestError('OFFLINE', '社交服务器无法连接', 503, null, { network: true });
    }
    const { status, data } = res;
    this.log('api ' + method + ' ' + apiPath + ' → ' + status, { status, ms: Date.now() - started });
    if (status >= 400 || (data && data.ok === false)) {
      const err = this.restErrorFrom(status, data);
      if (status === 401 && token) this.markTokenInvalid('社交账号令牌已失效，请重新注册');
      else if (err.code === 'MAINTENANCE') this.maintenance = true;
      throw err;
    }
    if (!data || typeof data !== 'object') throw new RestError('BAD_RESPONSE', '社交服务器返回异常', 502);
    return data;
  },

  wsInfo() {
    const u = new URL(this.endpoint);
    const isTls = u.protocol === 'https:';
    const host = u.hostname;
    const port = u.port ? Number(u.port) : (isTls ? 443 : 80);
    const base = u.pathname && u.pathname !== '/' ? u.pathname.replace(/\/+$/, '') : '';
    const hostHeader = (host.includes(':') ? `[${host}]` : host) + (u.port ? ':' + u.port : '');
    return { isTls, host, port, hostHeader, path: base + '/ws?ver=' + encodeURIComponent(CLIENT_VERSION) + '&platform=' + encodeURIComponent(CLIENT_PLATFORM) };
  },
  openWs(info, token) {
    return new Promise((resolve, reject) => {
      if (this.configError) return reject(Object.assign(new Error(this.configError), { code: 'BAD_ENDPOINT' }));
      if (!info.isTls && !this.insecure) return reject(Object.assign(new Error('社交服务地址必须使用 https'), { code: 'INSECURE_ENDPOINT' }));
      const key = crypto.randomBytes(16).toString('base64');
      const headers = {
        Host: info.hostHeader, Connection: 'Upgrade', Upgrade: 'websocket',
        'Sec-WebSocket-Key': key, 'Sec-WebSocket-Version': '13',
        Authorization: 'Bearer ' + token,
      };
      const options = { method: 'GET', host: info.host, port: info.port, path: info.path, headers, agent: false };
      if (info.isTls) { options.rejectUnauthorized = this.tlsReject; if (this.ca) options.ca = [this.ca]; }
      const mod = info.isTls ? https : http;
      let settled = false;
      const fail = (err) => { if (settled) return; settled = true; reject(err); };
      let req;
      try { req = mod.request(options); } catch (e) { return fail(Object.assign(new Error('无法发起连接'), { code: 'NETWORK', sysCode: e && e.code })); }
      req.setTimeout(8000, () => { try { req.destroy(Object.assign(new Error('connect timeout'), { code: 'ETIMEDOUT' })); } catch (_) {} });
      req.on('upgrade', (res, socket, head) => {
        if (settled) { try { socket.destroy(); } catch (_) {} return; }
        const status = res.statusCode || 0;
        const accept = res.headers['sec-websocket-accept'];
        const expect = crypto.createHash('sha1').update(key + WS_GUID).digest('base64');
        if (status !== 101 || accept !== expect) {
          try { socket.destroy(); } catch (_) {}
          return fail(Object.assign(new Error('WebSocket 握手失败'), { code: 'BAD_HANDSHAKE', status }));
        }
        settled = true;
        try { socket.setNoDelay(true); socket.setTimeout(0); } catch (_) {}
        const ws = new WsConn(socket);
        resolve(ws);
        if (head && head.length) ws._feed(head);
      });
      req.on('response', (res) => {
        const status = res.statusCode || 0;
        try { res.resume(); } catch (_) {}
        if (status === 503) return fail(Object.assign(new Error('服务器维护中'), { code: 'MAINTENANCE', status: 503 }));
        return fail(Object.assign(new Error('WebSocket 被拒绝（HTTP ' + status + '）'), { code: 'UPGRADE_REJECTED', status }));
      });
      req.on('error', (err) => {
        const timedOut = err && err.code === 'ETIMEDOUT';
        fail(Object.assign(new Error(timedOut ? '连接超时' : '网络错误'), { code: timedOut ? 'TIMEOUT' : 'NETWORK', sysCode: err && err.code }));
      });
      req.end();
    });
  },
  connect() {
    if (!this.started || this.closed) return;
    if (!this.account || !this.account.token) return;
    if (this.authError) return;
    if (this.configError) { this.lastError = this.configError; return; }
    if (this.ws || this.connecting) return;
    this.connecting = true;
    const seq = ++this.connSeq;
    let info;
    try { info = this.wsInfo(); } catch (_) { this.connecting = false; this.lastError = '社交服务地址无效'; return; }
    this.log('连接社交服务器 ' + info.hostHeader + info.path.split('?')[0]);
    this.openWs(info, this.account.token).then((ws) => {
      if (seq !== this.connSeq || this.closed || !this.account) { try { ws.terminate(); } catch (_) {} return; }
      this.connecting = false;
      this.ws = ws;
      ws.setHandlers(
        (frame) => { if (this.ws === ws) this.handleFrame(frame); },
        (closeInfo) => this.handleWsClose(ws, closeInfo),
      );
      if (!ws.isOpen() && !this.ws) return;
      this.log('WS 已连接，等待 hello');
    }).catch((err) => {
      if (seq !== this.connSeq || this.closed) return;
      this.connecting = false;
      const code = err && err.code;
      if (code === 'MAINTENANCE') {
        this.maintenance = true; this.lastError = '服务器维护中';
        this.log('WS 被拒绝：服务器维护中');
      } else if (code === 'INSECURE_ENDPOINT' || code === 'BAD_ENDPOINT') {
        this.lastError = scrubIp(err.message); this.configError = this.configError || scrubIp(err.message);
        this.log('WS 连接失败：' + scrubIp(err.message));
      } else {
        this.lastError = code === 'TIMEOUT' ? '连接社交服务器超时' : ('无法连接社交服务器' + (err && err.sysCode ? '（' + err.sysCode + '）' : ''));
        this.log('WS 连接失败：' + (err && err.message || code || '未知'));
      }
      this.scheduleReconnect();
    });
  },
  scheduleReconnect() {
    if (this.closed || this.authError || !this.account || !this.account.token) return;
    if (this.reconnectTimer || this.ws || this.connecting) return;
    const delay = RECONNECT_DELAYS[Math.min(this.backoffIndex, RECONNECT_DELAYS.length - 1)];
    this.backoffIndex = Math.min(this.backoffIndex + 1, RECONNECT_DELAYS.length - 1);
    this.reconnectCount += 1;
    this.log('将在 ' + delay + 'ms 后重连（第 ' + this.reconnectCount + ' 次）', { delay, count: this.reconnectCount });
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
    if (this.reconnectTimer.unref) this.reconnectTimer.unref();
  },
  handleWsClose(ws, info) {
    if (this.ws !== ws) return;
    this.ws = null;
    this.helloReceived = false;
    this.connecting = false;
    this.stopPing();
    for (const w of [...this.helloWaiters]) { try { w(false); } catch (_) {} }
    this.helloWaiters.clear();
    this.rejectPendingSends('OFFLINE', '社交连接已断开');
    const code = info && info.code;
    const reason = (info && info.reason) || '';
    this.log('WS 已断开 code=' + code + (reason ? ' ' + reason : ''), { code, reason: String(reason).slice(0, 80) });
    if (this.closed) return;
    if (code === 4001) { this.markTokenInvalid('社交账号令牌已失效，请重新注册'); return; }
    if (code === 1013) { this.maintenance = true; this.lastError = '服务器维护中'; }
    else if (!this.maintenance) this.lastError = '连接已断开' + (code ? '（' + code + '）' : '');
    this.scheduleReconnect();
  },
  markTokenInvalid(message) {
    if (this.authError && !this.ws) return;
    this.authError = true;
    this.lastError = message || '社交账号令牌已失效，请重新注册';
    this.log('账号令牌失效，停止自动重连');
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    this.stopPing();
    const ws = this.ws;
    this.ws = null; this.helloReceived = false;
    if (ws) { try { ws.terminate(); } catch (_) {} }
    this.rejectPendingSends('OFFLINE', '社交账号令牌已失效');
    for (const w of [...this.helloWaiters]) { try { w(false); } catch (_) {} }
    this.helloWaiters.clear();
  },
  teardownWs() {
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    this.stopPing();
    const ws = this.ws;
    this.ws = null; this.helloReceived = false; this.connecting = false;
    this.rejectPendingSends('OFFLINE', '社交连接已重置');
    if (ws) { try { ws.terminate(); } catch (_) {} }
  },
  stopPing() {
    if (this.pingTimer) { clearInterval(this.pingTimer); this.pingTimer = null; }
    this.pendingPingId = null; this.pendingPingAt = 0;
  },
  startPing() {
    this.stopPing();
    this.pingTimer = setInterval(() => {
      if (!this.ws || !this.ws.isOpen()) return;
      const now = Date.now();
      if (this.pendingPingId) {
        if (now - this.pendingPingAt > PING_TIMEOUT_MS) {
          this.log('心跳超时，断开重连');
          this.lastError = '心跳超时';
          try { this.ws.terminate(); } catch (_) {}
        }
        return;
      }
      const id = 'ping-' + (++this.pingSeq);
      this.pendingPingId = id; this.pendingPingAt = now;
      this.wsSend({ v: 1, t: 'PING', id });
    }, PING_INTERVAL_MS);
    if (this.pingTimer.unref) this.pingTimer.unref();
  },
  wsSend(obj) {
    if (!this.ws || !this.ws.isOpen()) return false;
    return this.ws.send(obj);
  },
  waitHello(timeoutMs) {
    if (this.ws && this.helloReceived) return Promise.resolve(true);
    return new Promise((resolve) => {
      let done = false;
      const w = (ok) => {
        if (done) return; done = true;
        clearTimeout(timer);
        this.helloWaiters.delete(w);
        resolve(!!ok);
      };
      const timer = setTimeout(() => w(false), timeoutMs);
      if (timer.unref) timer.unref();
      this.helloWaiters.add(w);
    });
  },
  rejectPendingSends(code, message) {
    for (const [cid, p] of [...this.pendingSends]) {
      try { clearTimeout(p.timer); } catch (_) {}
      this.pendingSends.delete(cid);
      try { if (this.store) this.store.removePending(cid); } catch (_) {}
      try { p.resolve({ ok: false, error: code, message: message || '连接已断开' }); } catch (_) {}
    }
    this.sentMeta.clear();
  },
});

// ---------- 用户缓存 / 资料 / 好友缓存 ----------
Object.assign(client, {
  ensureUser(uid) {
    const id = Number(uid);
    let u = this.users.get(id);
    if (!u) {
      u = {
        uid: id, nick: '', avatar: '', faction: '', op: 'normal', relation: 'stranger',
        online: false, inGame: false, bit: 0, state: 'offline', lastSeen: null,
        sameServer: false, sameFaction: false, sameSquad: false,
        planet: null, server: '', loc: null, hidden: false, hasPresence: false,
        names: null, planetName: null, locationText: '',
      };
      this.users.set(id, u);
    }
    return u;
  },
  nickOf(uid) {
    const u = this.users.get(Number(uid));
    if (u && u.nick) return u.nick;
    if (this.profile && Number(this.profile.uid) === Number(uid) && this.profile.nick) return this.profile.nick;
    return '#' + uid;
  },
  setProfile(p) {
    if (!p || typeof p !== 'object') return;
    const prev = this.profile;
    const next = { ...p };
    next.uid = next.uid != null ? Number(next.uid) : (prev ? prev.uid : this.uid());
    next.nick = String(next.nick == null ? (prev && prev.nick) || '' : next.nick);
    next.avatar = String(next.avatar == null ? (prev && prev.avatar) || '0' : next.avatar);
    next.faction = String(next.faction == null ? (prev && prev.faction) || '' : next.faction);
    next.role = next.role || (prev && prev.role) || 'user';
    next.op = next.op || (prev && prev.op) || 'normal';
    next.visibility = next.visibility || (prev && prev.visibility) || 'all';
    if (typeof next.shareLocationFriends !== 'boolean') next.shareLocationFriends = prev ? !!prev.shareLocationFriends : true;
    if (typeof next.shareLocationSquad !== 'boolean') next.shareLocationSquad = prev ? !!prev.shareLocationSquad : true;
    next.ban = next.ban && typeof next.ban === 'object' ? next.ban : { active: false };
    this.profile = next;
    this.ban = next.ban;
    const changed = !prev || prev.nick !== next.nick || prev.avatar !== next.avatar || prev.faction !== next.faction ||
      prev.visibility !== next.visibility || prev.op !== next.op || prev.role !== next.role ||
      prev.shareLocationFriends !== next.shareLocationFriends || prev.shareLocationSquad !== next.shareLocationSquad ||
      JSON.stringify(prev.ban) !== JSON.stringify(next.ban);
    if (prev && changed) this.profileVersion += 1;
    if (next.uid != null) {
      const u = this.ensureUser(next.uid);
      if (next.nick) u.nick = next.nick;
      if (next.avatar !== undefined) u.avatar = next.avatar;
      if (next.faction !== undefined) u.faction = next.faction;
      if (next.op !== undefined) u.op = next.op;
      u.relation = 'self';
    }
    if (this.account && (this.account.nickname !== next.nick || this.account.avatar !== next.avatar || this.account.faction !== next.faction)) {
      this.account.nickname = next.nick; this.account.avatar = next.avatar; this.account.faction = next.faction;
      this.saveAccount();
    }
  },
  presenceFromUser(u) {
    return {
      uid: u.uid, nick: u.nick, avatar: u.avatar, faction: u.faction, op: u.op, rel: u.relation,
      hidden: u.hidden, bit: u.bit, state: u.state, lastSeen: u.lastSeen, planet: u.planet, server: u.server, loc: u.loc,
    };
  },
  derivePresence(pres) {
    if (!pres || typeof pres !== 'object') return pres;
    const out = { ...pres };
    const bit = Number.isFinite(Number(out.bit)) ? Number(out.bit) : 0;
    const hidden = out.hidden === true || ((bit & 0x80) !== 0);
    out.bit = bit;
    out.hidden = hidden;
    if (hidden) {
      out.online = false; out.inGame = false; out.sameServer = false; out.sameFaction = false; out.sameSquad = false;
      out.state = out.state || '';
      out.planet = null; out.server = ''; out.loc = null;
      out.planetName = null; out.locationText = ''; out.names = null;
      return out;
    }
    out.online = out.state === 'online' || (!out.state && (bit & 0x01) !== 0);
    if (!out.state) out.state = out.online ? 'online' : 'offline';
    out.inGame = (bit & 0x02) !== 0;
    out.sameServer = (bit & 0x04) !== 0;
    out.sameFaction = (bit & 0x08) !== 0;
    out.sameSquad = (bit & 0x10) !== 0;
    if (!out.planet) out.planet = null;
    if (!out.server) out.server = '';
    if (!out.loc) out.loc = null;
    out.planetName = this.catalog.planetNames(out.planet);
    out.locationText = this.catalog.locationText(out.planet, out.loc);
    out.names = this.catalog.namesFor(out.planet, out.loc);
    return out;
  },
  entryView(e) {
    if (!e || typeof e !== 'object') return e;
    const p = this.derivePresence(e);
    return {
      ...e, online: p.online, inGame: p.inGame, sameServer: p.sameServer, sameFaction: p.sameFaction, sameSquad: p.sameSquad,
      planetName: p.planetName, locationText: p.locationText, names: p.names,
    };
  },
  enrichEntry(e) {
    if (!e || typeof e !== 'object') return e;
    const p = this.derivePresence(e);
    return {
      ...e, online: p.online, inGame: p.inGame, sameServer: p.sameServer, sameFaction: p.sameFaction, sameSquad: p.sameSquad,
      planetName: p.planetName, locationText: p.locationText, names: p.names, presence: p,
    };
  },
  applyPresenceEntry(entry, source, opts) {
    opts = opts || {};
    if (!entry || typeof entry !== 'object' || entry.uid == null) return null;
    const uid = Number(entry.uid);
    const u = this.ensureUser(uid);
    if (entry.nick !== undefined) u.nick = String(entry.nick || '');
    if (entry.avatar !== undefined) u.avatar = String(entry.avatar || '');
    if (entry.faction !== undefined) u.faction = String(entry.faction || '');
    if (entry.op !== undefined) u.op = String(entry.op || 'normal');
    if (entry.rel === 'self') u.relation = 'self';
    else if (entry.rel === 'friend' || entry.rel === 'squad' || entry.rel === 'stranger') {
      u.relation = entry.rel;
      if (entry.rel === 'friend') this.friendUids.add(uid);
    }
    const prev = { online: u.online, sameServer: u.sameServer, hidden: u.hidden, state: u.state };
    const bit = Number.isFinite(Number(entry.bit)) ? Number(entry.bit) : 0;
    const hidden = entry.hidden === true || ((bit & 0x80) !== 0);
    u.hasPresence = true;
    u.bit = bit;
    u.hidden = hidden;
    if (hidden) {
      u.online = false; u.inGame = false; u.sameServer = false; u.sameFaction = false; u.sameSquad = false;
      u.state = 'offline'; u.lastSeen = null; u.planet = null; u.server = ''; u.loc = null;
    } else {
      u.state = entry.state === 'online' || entry.state === 'offline' ? entry.state : ((bit & 0x01) ? 'online' : 'offline');
      u.online = u.state === 'online';
      u.inGame = (bit & 0x02) !== 0;
      u.sameServer = (bit & 0x04) !== 0;
      u.sameFaction = (bit & 0x08) !== 0;
      u.sameSquad = (bit & 0x10) !== 0;
      u.lastSeen = entry.lastSeen !== undefined ? entry.lastSeen : null;
      u.planet = entry.planet && typeof entry.planet === 'object' ? { system: entry.planet.system ?? null, planet: entry.planet.planet ?? null } : null;
      u.server = entry.server ? String(entry.server) : '';
      u.loc = entry.loc && typeof entry.loc === 'object' ? { ...entry.loc } : null;
    }
    u.names = hidden ? null : this.catalog.namesFor(u.planet, u.loc);
    u.planetName = hidden ? null : this.catalog.planetNames(u.planet);
    u.locationText = hidden ? '' : this.catalog.locationText(u.planet, u.loc);
    if (!opts.silent && source === 'sx') this.promptPresenceChange(u, prev);
    return u;
  },
  applyFriendsData(data) {
    if (!data || typeof data !== 'object') return;
    const raw = {
      ok: true,
      friends: Array.isArray(data.friends) ? data.friends : [],
      friendCount: Number.isFinite(Number(data.friendCount)) ? Number(data.friendCount) : (Array.isArray(data.friends) ? data.friends.length : 0),
      friendGateMin: Number.isFinite(Number(data.friendGateMin)) ? Number(data.friendGateMin) : this.friendGateMin,
      canUseFriendsVisibility: !!data.canUseFriendsVisibility,
      requests: normalizeRequests(data.requests),
      blocked: Array.isArray(data.blocked) ? data.blocked : [],
      limits: data.limits && typeof data.limits === 'object' ? data.limits : (this.limits || { pendingOutgoingMax: 20, friendReqPerDay: 20 }),
      squad: data.squad === undefined ? this.squad : (data.squad || null),
    };
    this.friendsCache = raw;
    this.friendGateMin = raw.friendGateMin;
    this.canUseFriendsVisibility = raw.canUseFriendsVisibility;
    this.blockedCache = raw.blocked;
    this.limits = raw.limits;
    this.friendRequests = raw.requests;
    this.squad = raw.squad;
    const prevFriends = this.friendUids;
    const nextFriends = new Set();
    for (const f of raw.friends) {
      if (!f || f.uid == null) continue;
      const uid = Number(f.uid);
      nextFriends.add(uid);
      const u = this.ensureUser(uid);
      u.nick = String(f.nick || u.nick || '');
      u.avatar = String(f.avatar || u.avatar || '');
      u.faction = String(f.faction || u.faction || '');
      u.op = String(f.op || u.op || 'normal');
      u.relation = 'friend';
      if (f.presence && typeof f.presence === 'object') this.applyPresenceEntry({ ...f.presence, uid, rel: 'friend' }, 'friends', { silent: true });
    }
    this.friendUids = nextFriends;
    void prevFriends;
    for (const r of [...raw.requests.incoming, ...raw.requests.outgoing]) {
      if (r && r.profile && r.profile.uid != null) {
        const u = this.ensureUser(Number(r.profile.uid));
        if (r.profile.nick) u.nick = String(r.profile.nick);
        if (r.profile.avatar) u.avatar = String(r.profile.avatar);
        if (r.profile.faction !== undefined) u.faction = String(r.profile.faction || '');
        if (r.profile.op) u.op = String(r.profile.op);
      }
    }
    if (raw.squad && Array.isArray(raw.squad.members)) {
      for (const m of raw.squad.members) this.mergeMember(m);
    }
  },
  mergeMember(m) {
    if (!m || m.uid == null) return;
    const u = this.ensureUser(Number(m.uid));
    if (m.nick) u.nick = String(m.nick);
    if (m.avatar) u.avatar = String(m.avatar);
    if (m.faction !== undefined) u.faction = String(m.faction || '');
    if (m.op) u.op = String(m.op);
  },
  enrichFriendsPayload(raw) {
    raw = raw || {};
    const list = Array.isArray(raw.friends) ? raw.friends : [];
    const friends = list.map((f) => {
      if (!f || typeof f !== 'object') return f;
      const u = this.users.get(Number(f.uid));
      const pres = u && u.hasPresence ? this.presenceFromUser(u) : f.presence;
      return { ...f, presence: this.derivePresence(pres) };
    });
    return {
      ok: true,
      friends,
      friendCount: Number.isFinite(Number(raw.friendCount)) ? Number(raw.friendCount) : friends.length,
      friendGateMin: Number.isFinite(Number(raw.friendGateMin)) ? Number(raw.friendGateMin) : this.friendGateMin,
      canUseFriendsVisibility: !!raw.canUseFriendsVisibility,
      requests: normalizeRequests(raw.requests),
      blocked: Array.isArray(raw.blocked) ? raw.blocked : [],
      limits: raw.limits && typeof raw.limits === 'object' ? raw.limits : { pendingOutgoingMax: 20, friendReqPerDay: 20 },
      squad: raw.squad === undefined ? null : (raw.squad || null),
    };
  },

  // ---------- 语音播报（voicePrompt 开启时才播；最小间隔 6s，小队列） ----------
  prompt(text) {
    if (!this.settings.voicePrompt) return;
    const t = String(text == null ? '' : text).replace(/[\r\n]+/g, ' ').trim().slice(0, 120);
    if (!t) return;
    if (this.voiceQueue.length >= 5) this.voiceQueue.shift();
    this.voiceQueue.push(t);
    this.pumpVoice();
  },
  pumpVoice() {
    if (this.voicePumping) return;
    this.voicePumping = true;
    const step = () => {
      if (this.closed || !this.settings.voicePrompt) { this.voiceQueue.length = 0; this.voicePumping = false; return; }
      const wait = this.lastVoiceAt + VOICE_GAP_MS - Date.now();
      if (wait > 0) {
        this.voiceTimer = setTimeout(step, wait);
        if (this.voiceTimer.unref) this.voiceTimer.unref();
        return;
      }
      const text = this.voiceQueue.shift();
      if (!text) { this.voicePumping = false; return; }
      this.lastVoiceAt = Date.now();
      try {
        if (this.voice && typeof this.voice.speak === 'function') {
          Promise.resolve(this.voice.speak(text, { ttl: 15, priority: 2 })).catch(() => {});
        }
      } catch (_) {}
      this.voiceTimer = setTimeout(step, 50);
      if (this.voiceTimer.unref) this.voiceTimer.unref();
    };
    step();
  },
  promptPresenceChange(u, prev) {
    if (!u || u.hidden) return;
    const uid = u.uid;
    if (uid === this.uid()) return;
    const isFriend = u.relation === 'friend' || this.friendUids.has(uid);
    if (!isFriend) {
      this.onlinePrompted.delete(uid); this.sameServerPrompted.delete(uid);
      return;
    }
    const nick = u.nick || ('#' + uid);
    if (u.online && !prev.online) {
      if (!this.onlinePrompted.has(uid)) { this.onlinePrompted.add(uid); this.prompt('好友 ' + nick + ' 上线了'); }
    } else if (!u.online) this.onlinePrompted.delete(uid);
    if (u.sameServer && !prev.sameServer) {
      if (!this.sameServerPrompted.has(uid)) { this.sameServerPrompted.add(uid); this.prompt('好友 ' + nick + ' 与你进入了同一服务器'); }
    } else if (!u.sameServer) this.sameServerPrompted.delete(uid);
  },

  // ---------- 资料/好友刷新 ----------
  refreshMe() {
    if (!this.account || !this.account.token) return Promise.resolve(null);
    if (this.refreshMePromise) return this.refreshMePromise;
    this.refreshMePromise = (async () => {
      try {
        const data = await this.api('GET', '/v1/me', { timeoutMs: 8000 });
        if (data.profile) this.setProfile(data.profile);
        if (data.terms && typeof data.terms === 'object') this.terms = { ...data.terms };
        if (data.privacy && typeof data.privacy === 'object') this.privacy = { ...data.privacy };
        if (data.consent !== undefined) {
          this.consent = data.consent && typeof data.consent === 'object'
            ? { termsVersion: data.consent.termsVersion, privacyVersion: data.consent.privacyVersion, acceptedAt: data.consent.acceptedAt }
            : null;
        }
        if (typeof data.needsConsent === 'boolean') this.needsConsent = data.needsConsent;
        this.consentKnown = true;
        if (data.config) {
          this.config = normalizeConfig(data.config);
          if (typeof data.config.maintenance === 'boolean') this.maintenance = data.config.maintenance;
        }
        if (data.update) this.update = normalizeUpdate(data.update);
        if (data.squad !== undefined) this.squad = data.squad || null;
        if (data.friendRequests) this.friendRequests = normalizeRequests(data.friendRequests);
        return data;
      } catch (e) {
        this.log('刷新 /v1/me 失败：' + (e && e.message || e));
        return null;
      } finally {
        this.refreshMePromise = null;
      }
    })();
    return this.refreshMePromise;
  },
  refreshFriends() {
    if (!this.account || !this.account.token) return Promise.resolve(null);
    if (this.refreshFriendsPromise) return this.refreshFriendsPromise;
    this.refreshFriendsPromise = (async () => {
      try {
        const data = await this.api('GET', '/v1/friends', { timeoutMs: 8000 });
        this.applyFriendsData(data);
        return data;
      } catch (e) {
        this.log('刷新 /v1/friends 失败：' + (e && e.message || e));
        return null;
      } finally {
        this.refreshFriendsPromise = null;
      }
    })();
    return this.refreshFriendsPromise;
  },
  scheduleFriendsRefresh() {
    if (this.friendsRefreshTimer || this.closed) return;
    this.friendsRefreshTimer = setTimeout(() => {
      this.friendsRefreshTimer = null;
      this.refreshFriends().catch(() => {});
    }, 150);
    if (this.friendsRefreshTimer.unref) this.friendsRefreshTimer.unref();
  },
  async refreshDocs() {
    try {
      const [t, p] = await Promise.all([
        this.api('GET', '/v1/terms', { auth: false, timeoutMs: 8000 }),
        this.api('GET', '/v1/privacy', { auth: false, timeoutMs: 8000 }),
      ]);
      if (t && t.version) this.terms = { version: t.version, title: t.title || '', text: t.text || '', updatedAt: t.updatedAt || 0 };
      if (p && p.version) this.privacy = { version: p.version, title: p.title || '', text: p.text || '', updatedAt: p.updatedAt || 0 };
      this.log('条款/隐私已更新', { terms: this.terms && this.terms.version, privacy: this.privacy && this.privacy.version });
      this.refreshMe().catch(() => {});
    } catch (e) {
      this.log('刷新条款/隐私失败：' + (e && e.message || e));
    }
  },
});

// ---------- WS 帧处理 ----------
Object.assign(client, {
  handleFrame(frame) {
    if (!frame || typeof frame !== 'object') return;
    this.lastFrameAt = Date.now();
    const type = typeof frame.t === 'string' ? frame.t.toUpperCase() : '';
    switch (type) {
      case 'HELLO': this.onHello(frame); break;
      case 'ONLINE': this.onOnline(frame); break;
      case 'SX': this.onSx(frame); break;
      case 'MSG': this.onIncomingMsg(frame); break;
      case 'ACK': this.onAck(frame); break;
      case 'ERR': this.onErr(frame); break;
      case 'SYS': this.onSys(frame); break;
      case 'VIS': this.onVis(frame); break;
      case 'BAN': this.onBan(frame); break;
      case 'FRIEND_REQ': this.onFriendReq(frame); break;
      case 'FRIEND_ACCEPT': this.onFriendAccept(frame); break;
      case 'FRIEND_REJECT': this.onFriendReject(frame, 'reject'); break;
      case 'FRIEND_CANCEL': this.onFriendReject(frame, 'cancel'); break;
      case 'FRIEND_REMOVE': this.onFriendRemove(frame); break;
      case 'SQUAD': this.onSquad(frame); break;
      case 'ME': this.onMe(frame); break;
      case 'CONFIG': this.onConfig(frame); break;
      case 'MSG_DEL': this.onMsgDel(frame); break;
      case 'FRIEND_REQ_LIST': this.onFriendReqList(frame); break;
      case 'LOC_ACK': this.onLocAck(frame); break;
      case 'PONG': this.onPong(frame); break;
      default: break;
    }
  },
  onHello(frame) {
    if (!this.ws) return;
    this.helloReceived = true;
    this.connecting = false;
    this.backoffIndex = 0;
    this.lastError = '';
    this.maintenance = !!frame.maintenance;
    if (frame.profile) this.setProfile(frame.profile);
    if (frame.ban) this.ban = frame.ban;
    if (frame.config) this.config = normalizeConfig(frame.config);
    if (frame.terms) this.terms = { ...frame.terms };
    if (frame.privacy) this.privacy = { ...frame.privacy };
    if (frame.update) this.update = normalizeUpdate(frame.update);
    if (frame.friendRequests) this.friendRequests = normalizeRequests(frame.friendRequests);
    if (frame.squad !== undefined) {
      this.squad = frame.squad || null;
      if (this.squad && Array.isArray(this.squad.members)) for (const m of this.squad.members) this.mergeMember(m);
    }
    if (!this.consentKnown) {
      this.consentKnown = true;
      this.needsConsent = !!this.terms;
    }
    this.log('hello uid=' + frame.uid + ' 维护=' + this.maintenance + ' 请求=' + (this.friendRequests.incoming.length + this.friendRequests.outgoing.length) + ' 小队=' + (this.squad ? this.squad.id : '无') + ' 离线私聊=' + (frame.pendingDms || 0), {
      uid: frame.uid, maintenance: this.maintenance, pendingDms: frame.pendingDms || 0,
      termsVersion: frame.terms && frame.terms.version, privacyVersion: frame.privacy && frame.privacy.version,
    });
    this.startPing();
    this.lastLocSentAt = 0; this.lastLocSig = '';
    for (const w of [...this.helloWaiters]) { try { w(true); } catch (_) {} }
    this.helloWaiters.clear();
    this.locTick();
    this.refreshMe().catch(() => {});
    this.refreshFriends().catch(() => {});
  },
  onOnline(frame) {
    const list = Array.isArray(frame.list) ? frame.list : [];
    const nowOnlineFriends = new Set();
    const nowSameServer = new Set();
    const selfUid = this.uid();
    for (const e of list) {
      if (!e || e.uid == null) continue;
      const u = this.applyPresenceEntry(e, 'online', { silent: true });
      if (!u || u.hidden || u.uid === selfUid) continue;
      if (u.relation === 'friend' || this.friendUids.has(u.uid)) {
        if (u.online) nowOnlineFriends.add(u.uid);
        if (u.sameServer) nowSameServer.add(u.uid);
      }
    }
    if (this.presencesInit) {
      for (const uid of nowOnlineFriends) {
        if (!this.prevOnlineFriends.has(uid) && !this.onlinePrompted.has(uid)) {
          this.onlinePrompted.add(uid);
          this.prompt('好友 ' + this.nickOf(uid) + ' 上线了');
        }
      }
      for (const uid of nowSameServer) {
        if (!this.prevSameServerFriends.has(uid) && !this.sameServerPrompted.has(uid)) {
          this.sameServerPrompted.add(uid);
          this.prompt('好友 ' + this.nickOf(uid) + ' 与你进入了同一服务器');
        }
      }
    }
    for (const uid of [...this.onlinePrompted]) if (!nowOnlineFriends.has(uid)) this.onlinePrompted.delete(uid);
    for (const uid of [...this.sameServerPrompted]) if (!nowSameServer.has(uid)) this.sameServerPrompted.delete(uid);
    this.prevOnlineFriends = nowOnlineFriends;
    this.prevSameServerFriends = nowSameServer;
    this.presencesInit = true;
    this.onlineList = list.filter((e) => e && typeof e === 'object').map((e) => this.entryView(e));
    this.onlineCount = Number.isFinite(Number(frame.count)) ? Number(frame.count) : list.length;
    this.inGameCount = Number.isFinite(Number(frame.inGame)) ? Number(frame.inGame) : list.filter((e) => e && ((Number(e.bit) & 0x02) !== 0)).length;
    this.worldSummary = { count: this.onlineCount, inGame: this.inGameCount, ts: Number(frame.ts) || Date.now() };
    this.log('ONLINE count=' + this.onlineCount + ' inGame=' + this.inGameCount);
  },
  onSx(frame) {
    if (frame.uid == null) return;
    const uid = Number(frame.uid);
    if (!Number.isFinite(uid)) return;
    const u = this.applyPresenceEntry({ ...frame, uid }, 'sx', { silent: false });
    if (!u) return;
    if (this.onlineList && this.onlineList.length) {
      const idx = this.onlineList.findIndex((e) => e && Number(e.uid) === uid);
      if (u.hidden) { if (idx >= 0) this.onlineList.splice(idx, 1); }
      else if (idx >= 0) this.onlineList[idx] = { ...this.presenceFromUser(u), ...this.entryView(this.presenceFromUser(u)) };
      else if (u.online) {
        this.onlineList.push(this.entryView(this.presenceFromUser(u)));
        this.onlineCount += 1;
      }
    }
    if (uid !== this.uid()) this.log('SX uid=' + uid + ' bit=' + u.bit + (u.hidden ? ' 隐藏' : ' ' + u.state), { uid, bit: u.bit, hidden: u.hidden, state: u.state, inGame: u.inGame, sameServer: u.sameServer });
  },
  onIncomingMsg(frame) {
    const channel = frame.channel;
    if (channel !== 'world' && channel !== 'squad' && channel !== 'dm') return;
    const selfUid = this.uid();
    const fromUid = Number(frame.from);
    let toUid = null;
    if (channel === 'dm') toUid = frame.to != null ? Number(frame.to) : (fromUid === selfUid ? null : selfUid);
    const serverId = frame.id != null ? Number(frame.id) : null;
    const extra = channel === 'squad' && frame.squad != null ? { squad: frame.squad } : (frame.pending ? { offline: true } : null);
    const saved = this.store.saveMessage({
      serverId, channel, fromUid, toUid, text: frame.text, ts: frame.ts, expiresAt: frame.expiresAt, extra,
    }, { live: true, selfUid, read: this.settings.read });
    const preview = String(frame.text == null ? '' : frame.text).slice(0, 60);
    this.log('MSG ' + channel + ' id=' + serverId + ' from=' + fromUid + ' len=' + String(frame.text || '').length, { id: serverId, channel, from: fromUid, to: toUid, pending: !!frame.pending, preview });
    void saved;
    if (channel === 'dm' && fromUid !== selfUid) {
      this.prompt(this.nickOf(fromUid) + ' 发来私信：' + preview);
    }
    this.maybeEnforceStore();
  },
  onAck(frame) {
    const cid = frame.id != null ? String(frame.id) : null;
    const pending = cid ? this.pendingSends.get(cid) : null;
    const meta = pending ? pending.meta : (cid ? this.sentMeta.get(cid) : null);
    const selfUid = this.uid();
    const msgId = Number(frame.msgId);
    const hasMsgId = Number.isFinite(msgId);
    let row = null;
    if (cid) row = this.store.get('SELECT * FROM messages WHERE client_id = ? AND pending = 1 ORDER BY id DESC LIMIT 1', cid);
    if (row) {
      this.store.run('UPDATE messages SET server_id = ?, ts = ?, expires_at = COALESCE(?, expires_at), pending = 0, unread = 0 WHERE id = ?',
        hasMsgId ? msgId : null, Number(frame.ts) || row.ts, frame.expiresAt == null ? null : Number(frame.expiresAt), row.id);
    } else if (meta && cid) {
      const existing = hasMsgId ? this.store.get('SELECT id FROM messages WHERE server_id = ?', msgId) : null;
      if (existing) {
        this.store.run('UPDATE messages SET client_id = COALESCE(client_id, ?), pending = 0, unread = 0 WHERE id = ?', cid, existing.id);
      } else {
        const ch = frame.channel || meta.channel || 'world';
        this.store.saveMessage({
          serverId: hasMsgId ? msgId : null, clientId: cid, channel: ch, fromUid: selfUid,
          toUid: ch === 'dm' ? meta.to : null, peerUid: ch === 'dm' ? meta.to : null, text: meta.text,
          ts: Number(frame.ts) || Date.now(), expiresAt: frame.expiresAt == null ? null : Number(frame.expiresAt),
          nick: this.profile && this.profile.nick, avatar: this.profile && this.profile.avatar,
        }, { live: false, selfUid, read: this.settings.read });
      }
    }
    if (cid) this.sentMeta.delete(cid);
    let saved = null;
    if (hasMsgId) saved = this.store.get('SELECT * FROM messages WHERE server_id = ?', msgId) || null;
    if (!saved && row) saved = this.store.get('SELECT * FROM messages WHERE id = ?', row.id);
    this.log('ACK id=' + cid + ' msgId=' + msgId + ' channel=' + (frame.channel || (meta && meta.channel) || ''), { id: cid, msgId: hasMsgId ? msgId : null, channel: frame.channel });
    if (pending) {
      clearTimeout(pending.timer);
      this.pendingSends.delete(cid);
      pending.resolve({
        ok: true,
        message: saved ? this.enrichRow(saved) : null,
        ack: { msgId: hasMsgId ? msgId : null, channel: frame.channel || (meta && meta.channel), ts: frame.ts, expiresAt: frame.expiresAt },
      });
    }
    this.maybeEnforceStore();
  },
  onErr(frame) {
    const cid = frame.id != null ? String(frame.id) : null;
    const pending = cid ? this.pendingSends.get(cid) : null;
    const code = String(frame.code || 'ERROR');
    const msg = String(frame.msg || frame.message || '请求失败');
    if (cid) {
      try { this.store.removePending(cid); } catch (_) {}
      this.sentMeta.delete(cid);
    }
    if (pending) {
      clearTimeout(pending.timer);
      this.pendingSends.delete(cid);
      const err = { ok: false, error: code, message: msg };
      if (frame.retryAfterMs != null) err.retryAfterMs = Number(frame.retryAfterMs);
      if (frame.until !== undefined) err.until = frame.until;
      if (frame.reason !== undefined) err.reason = frame.reason;
      pending.resolve(err);
    }
    if (code === 'UNAUTHORIZED') this.markTokenInvalid('社交账号令牌已失效，请重新注册');
    else if (code === 'MAINTENANCE') this.maintenance = true;
    else if (code === 'BANNED') {
      this.ban = { active: true, until: frame.until ?? null, reason: frame.reason || '' };
      if (this.profile) { this.profile.op = 'ban'; this.profile.ban = this.ban; this.profileVersion += 1; }
    }
    if (!pending && !RATE_LIMIT_SEND_CODES.has(code)) this.lastError = code + ': ' + msg;
    this.log('ERR code=' + code + (cid ? ' id=' + cid : '') + ' ' + msg.slice(0, 80), { code, id: cid, msg: msg.slice(0, 120), retryAfterMs: frame.retryAfterMs });
  },
  onSys(frame) {
    if (frame.ban && typeof frame.ban === 'object') {
      this.ban = frame.ban.active ? frame.ban : { active: false };
      if (this.profile) { this.profile.ban = this.ban; this.profile.op = this.ban.active ? 'ban' : (this.profile.role === 'admin' ? 'admin' : 'normal'); }
    }
    this.log('SYS ok=' + frame.ok + ' code=' + (frame.code || '') + ' ' + String(frame.msg || '').slice(0, 80), { ok: !!frame.ok, code: frame.code, msg: String(frame.msg || '').slice(0, 120) });
    if (frame.code === 'VIS_REVERTED') this.refreshMe().catch(() => {});
  },
  onVis(frame) {
    if (this.profile && frame.visibility) {
      this.profile.visibility = frame.visibility;
      this.profileVersion += 1;
    }
    this.log('VIS visibility=' + frame.visibility + ' reason=' + (frame.reason || ''), { visibility: frame.visibility, reason: frame.reason, count: frame.count, min: frame.min });
  },
  onBan(frame) {
    const active = !!frame.active;
    this.ban = active ? { active: true, until: frame.until ?? null, reason: frame.reason || '' } : { active: false };
    if (this.profile) {
      this.profile.ban = this.ban;
      this.profile.op = active ? 'ban' : (this.profile.role === 'admin' ? 'admin' : 'normal');
      this.profileVersion += 1;
    }
    this.log(active ? 'BAN 账号被封禁' : 'BAN 已解除封禁', { active, until: frame.until || null, reason: String(frame.reason || '').slice(0, 80) });
    if (!active) this.refreshMe().catch(() => {});
  },
  onMe(frame) {
    if (frame.profile) this.setProfile(frame.profile);
    this.log('ME 资料更新', { nick: this.profile && this.profile.nick, visibility: this.profile && this.profile.visibility });
  },
  onConfig(frame) {
    if (frame.config) {
      this.config = normalizeConfig(frame.config);
      if (typeof frame.config.maintenance === 'boolean') this.maintenance = frame.config.maintenance;
    }
    if (frame.update) this.update = normalizeUpdate(frame.update);
    let docsChanged = false;
    if (frame.terms && typeof frame.terms === 'object') {
      if (!this.terms || this.terms.version !== frame.terms.version) {
        docsChanged = true;
        this.terms = { ...(this.terms || {}), ...frame.terms };
      }
    }
    if (frame.privacy && typeof frame.privacy === 'object') {
      if (!this.privacy || this.privacy.version !== frame.privacy.version) {
        docsChanged = true;
        this.privacy = { ...(this.privacy || {}), ...frame.privacy };
      }
    }
    if (docsChanged) {
      this.needsConsent = true;
      this.consentKnown = true;
      this.refreshDocs().catch(() => {});
    }
    this.log('CONFIG 更新 维护=' + this.maintenance + (docsChanged ? ' 条款/隐私版本变化' : ''), {
      maintenance: this.maintenance, terms: frame.terms && frame.terms.version, privacy: frame.privacy && frame.privacy.version,
      updateNotice: frame.update && frame.update.notice ? String(frame.update.notice).slice(0, 80) : '',
    });
  },
  onMsgDel(frame) {
    const id = Number(frame.id);
    if (!Number.isFinite(id)) return;
    try { this.store.markDeleted(id); } catch (_) {}
    this.log('MSG_DEL id=' + id + ' channel=' + (frame.channel || ''), { id, channel: frame.channel });
  },
  onLocAck(frame) {
    this.lastLocAt = Date.now();
    if (frame.ok === false) this.log('LOC_ACK 失败', { id: frame.id, err: frame.code || frame.msg || '' });
  },
  onPong(frame) {
    if (!this.pendingPingId || frame.id == null || String(frame.id) === this.pendingPingId) {
      this.pendingPingId = null; this.pendingPingAt = 0;
    }
  },
  onFriendReq(frame) {
    const r = frame.request;
    if (!r || typeof r !== 'object' || r.id == null) return;
    const req = { ...r };
    if (!this.friendRequests) this.friendRequests = { incoming: [], outgoing: [] };
    const selfUid = this.uid();
    if (Number(req.toUid) === selfUid) {
      const arr = this.friendRequests.incoming.filter((x) => Number(x.id) !== Number(req.id));
      arr.unshift(req);
      this.friendRequests.incoming = arr;
      if (req.fromUid != null && Number(req.fromUid) !== selfUid) {
        const nick = (req.profile && req.profile.nick) || this.nickOf(req.fromUid);
        this.prompt('收到 ' + nick + ' 的好友请求');
      }
    } else if (Number(req.fromUid) === selfUid) {
      const arr = this.friendRequests.outgoing.filter((x) => Number(x.id) !== Number(req.id));
      arr.unshift(req);
      this.friendRequests.outgoing = arr;
    }
    if (req.profile && req.profile.uid != null) {
      const u = this.ensureUser(Number(req.profile.uid));
      if (req.profile.nick) u.nick = String(req.profile.nick);
      if (req.profile.avatar) u.avatar = String(req.profile.avatar);
      if (req.profile.faction !== undefined) u.faction = String(req.profile.faction || '');
      if (req.profile.op) u.op = String(req.profile.op);
    }
    this.log('FRIEND_REQ id=' + req.id + ' from=' + req.fromUid, { id: req.id, fromUid: req.fromUid });
    this.scheduleFriendsRefresh();
  },
  onFriendAccept(frame) {
    const rid = Number(frame.requestId);
    if (Number.isFinite(rid)) {
      this.friendRequests.outgoing = (this.friendRequests.outgoing || []).filter((x) => Number(x.id) !== rid);
      this.friendRequests.incoming = (this.friendRequests.incoming || []).filter((x) => Number(x.id) !== rid);
    }
    const p = frame.profile;
    if (p && p.uid != null) {
      const uid = Number(p.uid);
      const u = this.ensureUser(uid);
      if (p.nick) u.nick = String(p.nick);
      if (p.avatar) u.avatar = String(p.avatar);
      if (p.faction !== undefined) u.faction = String(p.faction || '');
      if (p.op) u.op = String(p.op);
      u.relation = 'friend';
      this.friendUids.add(uid);
      if (this.friendsCache && Array.isArray(this.friendsCache.friends) && !this.friendsCache.friends.some((f) => Number(f.uid) === uid)) {
        this.friendsCache.friends.push({ uid, nick: u.nick, avatar: u.avatar || '0', faction: u.faction || '', op: u.op || 'normal', since: Number(frame.ts) || Date.now(), presence: { uid, hidden: false, bit: 0x40, state: 'offline', rel: 'friend' } });
        this.friendsCache.friendCount = this.friendsCache.friends.length;
      }
    }
    this.log('FRIEND_ACCEPT requestId=' + frame.requestId + ' uid=' + (p && p.uid), { requestId: frame.requestId, uid: p && p.uid });
    this.scheduleFriendsRefresh();
  },
  onFriendReject(frame, kind) {
    const rid = Number(frame.requestId);
    if (Number.isFinite(rid)) {
      this.friendRequests.outgoing = (this.friendRequests.outgoing || []).filter((x) => Number(x.id) !== rid);
      this.friendRequests.incoming = (this.friendRequests.incoming || []).filter((x) => Number(x.id) !== rid);
    }
    this.log((kind === 'cancel' ? 'FRIEND_CANCEL' : 'FRIEND_REJECT') + ' requestId=' + frame.requestId, { requestId: frame.requestId });
  },
  onFriendRemove(frame) {
    const other = Number(frame.uid);
    if (!Number.isFinite(other)) return;
    this.friendUids.delete(other);
    if (this.friendsCache && Array.isArray(this.friendsCache.friends)) {
      this.friendsCache.friends = this.friendsCache.friends.filter((f) => Number(f.uid) !== other);
      this.friendsCache.friendCount = this.friendsCache.friends.length;
    }
    const u = this.users.get(other);
    if (u && u.relation === 'friend') u.relation = 'none';
    this.log('FRIEND_REMOVE uid=' + other);
    this.scheduleFriendsRefresh();
  },
  onSquad(frame) {
    this.squad = frame.squad || null;
    if (this.squad && Array.isArray(this.squad.members)) for (const m of this.squad.members) this.mergeMember(m);
    this.log('SQUAD action=' + (frame.action || '') + ' squad=' + (this.squad ? this.squad.id : '无') + (frame.targetUid != null ? ' target=' + frame.targetUid : ''), { action: frame.action, squadId: this.squad ? this.squad.id : null, by: frame.by, targetUid: frame.targetUid });
    this.scheduleFriendsRefresh();
  },
  onFriendReqList(frame) {
    this.friendRequests = normalizeRequests(frame);
    if (frame.squad !== undefined) {
      this.squad = frame.squad || null;
      if (this.squad && Array.isArray(this.squad.members)) for (const m of this.squad.members) this.mergeMember(m);
    }
    for (const r of [...this.friendRequests.incoming, ...this.friendRequests.outgoing]) {
      if (r && r.profile && r.profile.uid != null) {
        const u = this.ensureUser(Number(r.profile.uid));
        if (r.profile.nick) u.nick = String(r.profile.nick);
      }
    }
    this.log('FRIEND_REQ_LIST in=' + this.friendRequests.incoming.length + ' out=' + this.friendRequests.outgoing.length);
  },
});

// ---------- 本地库清理 / 消息补全 / LOC 自动发送 ----------
Object.assign(client, {
  maybeEnforceStore(force) {
    if (!this.store) return;
    const now = Date.now();
    if (!force && now - this.lastStoreCheckAt < 3000) return;
    this.lastStoreCheckAt = now;
    this.store.insertsSinceCheck = 0;
    const limitMB = Math.min(500, Math.max(10, Number(this.settings.maxStoreMB) || 50));
    const limitBytes = limitMB * 1024 * 1024;
    let st;
    try { st = this.store.stats(); } catch (_) { return; }
    if (st.bytes <= limitBytes) return;
    let deleted = 0;
    try { deleted = this.store.prune(limitBytes); } catch (e) { this.log('清理本地聊天库失败：' + (e && e.message)); return; }
    if (deleted > 0) {
      const after = this.store.stats();
      this.log('本地聊天库超限清理：删除 ' + deleted + ' 条，剩余 ' + after.messages + ' 条 / ' + after.bytes + ' 字节', { deleted, messages: after.messages, bytes: after.bytes, limitMB });
    }
  },
  enrichRow(row) {
    if (!row) return null;
    const selfUid = this.uid();
    const fromUid = Number(row.from_uid);
    const u = this.users.get(fromUid);
    const isSelf = selfUid != null && fromUid === selfUid;
    const nick = (u && u.nick) || row.nick || (isSelf && this.profile && this.profile.nick) || ('#' + fromUid);
    const avatar = (u && u.avatar) || row.avatar || (isSelf && this.profile && this.profile.avatar) || '';
    let to = null;
    if (row.channel === 'dm') {
      if (row.to_uid != null) to = Number(row.to_uid);
      else if (row.peer_uid != null) to = isSelf ? Number(row.peer_uid) : selfUid;
    }
    return {
      id: row.id,
      serverId: row.server_id == null ? null : Number(row.server_id),
      clientId: row.client_id == null ? null : String(row.client_id),
      channel: row.channel,
      from: fromUid,
      to,
      text: row.deleted ? '' : row.text,
      ts: Number(row.ts) || 0,
      nick,
      avatar,
      self: isSelf,
      pending: !!row.pending,
      deleted: !!row.deleted,
    };
  },
  buildLocPayload() {
    const manual = this.settings.manualLoc || {};
    const autoOn = this.settings.autoLoc !== false;
    let auto = null;
    if (autoOn && typeof this.getTelemetry === 'function') {
      let tel = null;
      try { tel = this.getTelemetry(); } catch (_) { tel = null; }
      const live = !!(tel && tel.connected && tel.status === 'live' && tel.frame && Date.now() - (Number(tel.frameReceivedAt) || 0) < 5000);
      if (live) {
        try { auto = this.catalog.resolveFrame(tel.frame); } catch (_) { auto = null; }
      }
    }
    const blocks = {};
    let inGame;
    let gameServer;
    if (auto) { Object.assign(blocks, auto.blocks); inGame = auto.inGame; }
    if (manual.systemId != null) blocks['35'] = manual.systemId;
    if (manual.planetId != null) blocks['36'] = manual.planetId;
    if (manual.location && typeof manual.location === 'object') {
      if (manual.location.system != null) blocks['35'] = manual.location.system;
      if (manual.location.planet != null) blocks['36'] = manual.location.planet;
      if (manual.location.area != null) blocks['37'] = manual.location.area;
      if (manual.location.ship != null) blocks['38'] = manual.location.ship;
    }
    if (manual.inGame === true || manual.inGame === false) inGame = manual.inGame;
    if (typeof manual.gameServer === 'string' && manual.gameServer) gameServer = manual.gameServer;
    const hasManual = manual.inGame !== undefined || manual.gameServer != null || manual.systemId != null || manual.planetId != null || !!manual.location;
    if (!auto && !hasManual) return null;
    if (inGame === false) {
      for (const k of Object.keys(blocks)) delete blocks[k];
      gameServer = undefined; // 不在游戏时让服务端一并清空服务器
    }
    if (inGame === undefined && Object.keys(blocks).length === 0 && gameServer === undefined) return null;
    const payload = { blocks };
    if (inGame !== undefined) payload.inGame = !!inGame;
    if (gameServer !== undefined) payload.gameServer = gameServer;
    void hasManual;
    return payload;
  },
  locTick(force) {
    if (this.closed || !this.isAuthed()) return;
    if (this.maintenance || (this.ban && this.ban.active)) return;
    let payload;
    try { payload = this.buildLocPayload(); } catch (e) { this.log('构造 LOC 失败：' + (e && e.message)); return; }
    if (!payload) return;
    const sig = JSON.stringify(payload);
    const now = Date.now();
    const elapsed = now - this.lastLocSentAt;
    if (!force) {
      if (sig === this.lastLocSig) { if (elapsed < LOC_KEEPALIVE_MS) return; }
      else if (elapsed < LOC_MIN_GAP_MS) return;
    }
    this.lastLocSentAt = now; this.lastLocSig = sig; this.lastLocAt = now;
    const id = 'loc-' + (++this.locSeq);
    const ok = this.wsSend({ v: 1, t: 'LOC', id, ...payload });
    if (ok && (sig !== this.lastLocLogSig || now - this.lastLocLogAt > 60000)) {
      this.lastLocLogSig = sig; this.lastLocLogAt = now;
      this.log('发送 LOC blocks=' + Object.keys(payload.blocks).join(',') + ' inGame=' + payload.inGame + (payload.gameServer ? ' server=' + payload.gameServer : ''), payload);
    }
  },
});

// ---------- 业务接口实现 ----------
Object.assign(client, {
  async register(body) {
    if (this.configError) throw new RestError('OFFLINE', this.configError, 503, null, { network: true });
    if (this.account && this.account.token && !this.authError) throw new RestError('ALREADY_REGISTERED', '已注册社交账号，无需重复注册', 409);
    const payload = { clientVersion: CLIENT_VERSION, clientPlatform: CLIENT_PLATFORM };
    if (body.nickname !== undefined) payload.nickname = body.nickname;
    if (body.faction !== undefined) payload.faction = body.faction;
    if (body.avatar !== undefined) payload.avatar = body.avatar;
    if (body.deviceKey !== undefined) payload.deviceKey = body.deviceKey;
    const data = await this.api('POST', '/v1/register', { body: payload, auth: false, timeoutMs: 10000 });
    const uid = Number(data.uid);
    if (!Number.isSafeInteger(uid) || typeof data.token !== 'string' || !data.token) throw new RestError('BAD_RESPONSE', '注册响应缺少凭据', 502);
    const prevUid = this.uid();
    this.teardownWs();
    this.authError = false; this.lastError = ''; this.reconnectCount = 0; this.backoffIndex = 0;
    if (prevUid != null && prevUid !== uid) {
      // 换了新账号：清掉旧账号本地聊天与已读游标
      try {
        this.store.run('DELETE FROM messages');
        this.settings.read = { world: 0, squad: 0, dm: {} };
        this.settings.manualLoc = {};
        this.saveSettings();
      } catch (_) {}
    }
    this.account = {
      uid, token: data.token,
      nickname: (data.profile && data.profile.nick) || String(body.nickname || ''),
      avatar: (data.profile && data.profile.avatar) || '0',
      faction: (data.profile && data.profile.faction) || '',
      createdAt: Date.now(), origin: this.endpoint,
    };
    this.saveAccount();
    this.profile = null; this.profileVersion = 1; this.ban = { active: false };
    this.users.clear();
    this.friendUids = new Set(); this.friendsCache = null; this.blockedCache = [];
    this.onlineList = []; this.onlineCount = 0; this.inGameCount = 0;
    this.presencesInit = false; this.prevOnlineFriends = new Set(); this.prevSameServerFriends = new Set();
    this.onlinePrompted = new Set(); this.sameServerPrompted = new Set();
    this.squad = null; this.friendRequests = { incoming: [], outgoing: [] };
    this.consent = null; this.consentKnown = true; this.needsConsent = !!data.terms;
    if (data.profile) this.setProfile(data.profile);
    if (data.terms) this.terms = { ...data.terms };
    if (data.privacy) this.privacy = { ...data.privacy };
    if (data.update) this.update = normalizeUpdate(data.update);
    if (data.config) {
      this.config = normalizeConfig(data.config);
      if (typeof data.config.maintenance === 'boolean') this.maintenance = data.config.maintenance;
    }
    this.lastLocSentAt = 0; this.lastLocSig = '';
    this.log('注册成功 uid=' + uid, { uid });
    this.connect();
    await this.waitHello(3000);
    await this.refreshMe().catch(() => {});
    return this.status();
  },
  async postConsent(body) {
    const tv = body.termsVersion !== undefined ? body.termsVersion : body.terms;
    const pv = body.privacyVersion !== undefined ? body.privacyVersion : body.privacy;
    if (typeof tv !== 'string' || !tv || typeof pv !== 'string' || !pv) throw new RestError('BAD_REQUEST', '缺少 termsVersion 或 privacyVersion', 400);
    const data = await this.api('POST', '/v1/consent', { body: { termsVersion: tv, privacyVersion: pv } });
    this.consent = { termsVersion: data.termsVersion || tv, privacyVersion: data.privacyVersion || pv, acceptedAt: data.acceptedAt || Date.now() };
    this.consentKnown = true;
    this.needsConsent = false;
    this.log('已同意条款/隐私', { termsVersion: this.consent.termsVersion, privacyVersion: this.consent.privacyVersion });
    return { ok: true, termsVersion: this.consent.termsVersion, privacyVersion: this.consent.privacyVersion, acceptedAt: this.consent.acceptedAt, needsConsent: false, status: this.status() };
  },
  async updateProfile(body) {
    const allowed = ['nickname', 'avatar', 'faction', 'visibility', 'shareLocationFriends', 'shareLocationSquad'];
    const payload = {};
    for (const k of allowed) if (body[k] !== undefined) payload[k] = body[k];
    if (!Object.keys(payload).length) throw new RestError('BAD_REQUEST', '没有需要更新的字段', 400);
    const data = await this.api('PATCH', '/v1/me', { body: payload });
    if (data.profile) this.setProfile(data.profile);
    this.log('资料已更新', { fields: Object.keys(payload) });
    return { ok: true, profile: this.profile ? { ...this.profile } : data.profile };
  },
  updateSettings(body) {
    const next = {};
    if (body.voicePrompt !== undefined) {
      if (typeof body.voicePrompt !== 'boolean') throw new RestError('BAD_REQUEST', 'voicePrompt 必须是布尔值', 400);
      next.voicePrompt = body.voicePrompt;
    }
    if (body.autoLoc !== undefined) {
      if (typeof body.autoLoc !== 'boolean') throw new RestError('BAD_REQUEST', 'autoLoc 必须是布尔值', 400);
      next.autoLoc = body.autoLoc;
    }
    if (body.maxStoreMB !== undefined) {
      const n = Number(body.maxStoreMB);
      if (!Number.isFinite(n) || !Number.isInteger(n) || n < 10 || n > 500) throw new RestError('BAD_REQUEST', 'maxStoreMB 必须是 10-500 的整数', 400);
      next.maxStoreMB = n;
    }
    Object.assign(this.settings, next);
    this.saveSettings();
    if (!this.settings.voicePrompt) this.voiceQueue.length = 0;
    if (next.maxStoreMB !== undefined) this.maybeEnforceStore(true);
    this.log('本地设置已更新', next);
    return { ok: true, status: this.status() };
  },
  updateManualLoc(body) {
    const keys = ['inGame', 'gameServer', 'systemId', 'planetId', 'location'];
    const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
    if (!keys.some(has)) throw new RestError('BAD_REQUEST', '没有可保存的位置字段', 400);
    const next = { ...(this.settings.manualLoc || {}) };
    if (has('inGame')) {
      if (body.inGame === null) delete next.inGame;
      else if (typeof body.inGame === 'boolean') next.inGame = body.inGame;
      else throw new RestError('BAD_REQUEST', 'inGame 必须是布尔值或 null', 400);
    }
    if (has('gameServer')) {
      if (body.gameServer === null || body.gameServer === '') delete next.gameServer;
      else if (typeof body.gameServer === 'string') {
        const s = body.gameServer.trim();
        if (!s || Array.from(s).length > 32) throw new RestError('BAD_REQUEST', 'gameServer 长度需为 1-32', 400);
        next.gameServer = s;
      } else throw new RestError('BAD_REQUEST', 'gameServer 必须是字符串或 null', 400);
    }
    for (const k of ['systemId', 'planetId']) {
      if (!has(k)) continue;
      if (body[k] === null) { delete next[k]; continue; }
      const n = Number(body[k]);
      if (!Number.isSafeInteger(n)) throw new RestError('BAD_REQUEST', k + ' 必须是整数或 null', 400);
      next[k] = n;
    }
    if (has('location')) {
      if (body.location === null) delete next.location;
      else if (body.location && typeof body.location === 'object' && !Array.isArray(body.location)) {
        const loc = normalizeManualLoc({ location: body.location }).location;
        if (!loc) throw new RestError('BAD_REQUEST', 'location 没有有效字段', 400);
        next.location = loc;
      } else throw new RestError('BAD_REQUEST', 'location 必须是对象或 null', 400);
    }
    this.settings.manualLoc = normalizeManualLoc(next);
    this.saveSettings();
    this.log('手填位置已更新', { manualLoc: this.settings.manualLoc });
    this.lastLocSentAt = 0; this.lastLocSig = '';
    try { this.locTick(true); } catch (_) {}
    return { ok: true, manualLoc: JSON.parse(JSON.stringify(this.settings.manualLoc)) };
  },
  read(body) {
    const channel = body.channel;
    if (channel !== 'world' && channel !== 'squad' && channel !== 'dm') throw new RestError('BAD_CHANNEL', 'channel 必须是 world / squad / dm', 400);
    let peer = null;
    if (channel === 'dm') {
      if (body.peer === undefined || body.peer === null || body.peer === '') throw new RestError('BAD_REQUEST', '私聊已读需要 peer（好友 UID）', 400);
      peer = Number(body.peer);
      if (!Number.isSafeInteger(peer) || peer <= 0) throw new RestError('BAD_REQUEST', '私聊已读需要 peer（好友 UID）', 400);
    }
    const read = this.settings.read || (this.settings.read = { world: 0, squad: 0, dm: {} });
    if (!read.dm || typeof read.dm !== 'object') read.dm = {};
    let cursor;
    if (body.lastId !== undefined && body.lastId !== null && body.lastId !== '') {
      cursor = Number(body.lastId);
      if (!Number.isSafeInteger(cursor) || cursor < 0) throw new RestError('BAD_REQUEST', 'lastId 非法', 400);
    } else {
      cursor = this.store ? this.store.maxServerId(channel, peer) : 0;
    }
    let applied;
    if (channel === 'world') { read.world = Math.max(Number(read.world) || 0, cursor); applied = read.world; }
    else if (channel === 'squad') { read.squad = Math.max(Number(read.squad) || 0, cursor); applied = read.squad; }
    else { const k = String(peer); read.dm[k] = Math.max(Number(read.dm[k]) || 0, cursor); applied = read.dm[k]; }
    if (this.store) this.store.clearUnread(channel, peer, applied);
    this.saveSettings();
    this.log('已读 ' + channel + (peer != null ? ' peer=' + peer : '') + ' cursor=' + applied);
    return { ok: true, unread: this.store ? this.store.countUnread(read) : { world: 0, squad: 0, dm: {} } };
  },
  async history(params) {
    const channel = String(params.channel || '');
    if (channel !== 'world' && channel !== 'squad' && channel !== 'dm') throw new RestError('BAD_CHANNEL', 'channel 必须是 world / squad / dm', 400);
    let peer = null;
    if (channel === 'dm') {
      if (params.peer === undefined || params.peer === null || params.peer === '') throw new RestError('BAD_REQUEST', '私聊历史需要 peer（好友 UID）', 400);
      peer = Number(params.peer);
      if (!Number.isSafeInteger(peer) || peer <= 0) throw new RestError('BAD_REQUEST', '私聊历史需要 peer（好友 UID）', 400);
    }
    let limit = 50;
    if (params.limit !== undefined && params.limit !== null && params.limit !== '') {
      limit = Number(params.limit);
      if (!Number.isSafeInteger(limit) || limit <= 0) throw new RestError('BAD_REQUEST', 'limit 非法', 400);
    }
    limit = Math.min(100, limit);
    let since = 0;
    if (params.since !== undefined && params.since !== null && params.since !== '') {
      since = Number(params.since);
      if (!Number.isSafeInteger(since) || since < 0) throw new RestError('BAD_REQUEST', 'since 非法', 400);
    }
    let offline = true;
    if (this.isAuthed()) {
      try {
        const query = { channel, limit, since: since > 0 ? since : undefined, peer: channel === 'dm' ? peer : undefined };
        const data = await this.api('GET', '/v1/history', { query, timeoutMs: 8000 });
        offline = false;
        const selfUid = this.uid();
        const msgs = Array.isArray(data.messages) ? data.messages : [];
        for (const m of msgs) {
          if (!m || m.id == null) continue;
          const ch = m.channel || channel;
          const fromUid = Number(m.from);
          const toUid = ch === 'dm' ? Number(m.to) : null;
          this.store.saveMessage({
            serverId: Number(m.id), channel: ch, fromUid, toUid, text: m.text, ts: m.ts, expiresAt: m.expiresAt,
            extra: ch === 'squad' && m.squad != null ? { squad: m.squad } : null,
          }, { live: false, selfUid, read: this.settings.read });
        }
      } catch (e) {
        if (!(e instanceof RestError) || !e.network) throw e;
        offline = true;
      }
    }
    const rows = this.store ? this.store.queryHistory(channel, peer, since, limit) : [];
    const messages = rows.map((r) => this.enrichRow(r));
    this.maybeEnforceStore();
    return { ok: true, channel, peer: channel === 'dm' ? peer : null, messages, offline, hasMore: since > 0 ? rows.length >= limit : false };
  },
  async sendMessage(body) {
    const selfUid = this.uid();
    if (!this.account || !this.account.token) return { ok: false, error: 'OFFLINE', message: '请先注册社交账号', http: 503 };
    if (this.maintenance) return { ok: false, error: 'MAINTENANCE', message: '服务器维护中，暂只允许读取', http: 503 };
    if ((this.ban && this.ban.active) || (this.profile && this.profile.op === 'ban')) {
      const extra = this.ban && this.ban.active ? { until: this.ban.until ?? null, reason: this.ban.reason || '' } : {};
      return { ok: false, error: 'BANNED', message: '账号已被封禁，当前为只读模式', http: 403, ...extra };
    }
    if (this.needsConsent) return { ok: false, error: 'CONSENT_REQUIRED', message: '请先阅读并同意服务条款与隐私政策', http: 409 };
    if (!this.isAuthed()) return { ok: false, error: 'OFFLINE', message: '社交服务未连接', http: 503 };
    const channel = body.channel;
    if (channel !== 'world' && channel !== 'squad' && channel !== 'dm') return { ok: false, error: 'BAD_CHANNEL', message: '频道必须是 world / squad / dm', http: 400 };
    let to = null;
    if (channel === 'dm') {
      const rawTo = body.to !== undefined ? body.to : body.toUid;
      to = rawTo === undefined || rawTo === null || rawTo === '' ? NaN : Number(rawTo);
      if (!Number.isSafeInteger(to) || to <= 0) return { ok: false, error: 'BAD_REQUEST', message: '私聊需要提供好友 UID（to）', http: 400 };
      if (to === selfUid) return { ok: false, error: 'BAD_REQUEST', message: '不能私聊自己', http: 400 };
    }
    if (typeof body.text !== 'string') return { ok: false, error: 'BAD_REQUEST', message: '消息必须是纯文本', http: 400 };
    if (!body.text.trim()) return { ok: false, error: 'EMPTY_TEXT', message: '消息不能为空', http: 400 };
    const clientId = 'c-' + Date.now().toString(36) + '-' + crypto.randomBytes(5).toString('hex');
    const meta = { clientId, channel, to, text: body.text };
    try { this.store.insertPending(meta, selfUid); } catch (e) { this.log('写入待发消息失败：' + (e && e.message)); }
    this.sentMeta.set(clientId, meta);
    while (this.sentMeta.size > 100) { const k = this.sentMeta.keys().next().value; this.sentMeta.delete(k); }
    const frame = { v: 1, t: 'MSG', id: clientId, channel, text: body.text };
    if (channel === 'dm') frame.to = to;
    return new Promise((resolve) => {
      const finish = (r) => resolve({ ...r, http: r.ok ? 200 : (SEND_ERR_STATUS[r.error] || 400) });
      const timer = setTimeout(() => {
        if (!this.pendingSends.has(clientId)) return;
        this.pendingSends.delete(clientId);
        try { this.store.removePending(clientId); } catch (_) {}
        this.log('MSG 超时 id=' + clientId + ' channel=' + channel);
        finish({ ok: false, error: 'TIMEOUT', message: '服务器未响应' });
      }, SEND_TIMEOUT_MS);
      if (timer.unref) timer.unref();
      this.pendingSends.set(clientId, { meta, timer, resolve: finish });
      if (!this.wsSend(frame)) {
        clearTimeout(timer);
        this.pendingSends.delete(clientId);
        try { this.store.removePending(clientId); } catch (_) {}
        finish({ ok: false, error: 'OFFLINE', message: '社交服务未连接' });
      }
    });
  },
  async getFriends() {
    if (!this.account || !this.account.token) throw new RestError('UNREGISTERED', '请先注册社交账号', 400);
    let data = null;
    let offline = false;
    try {
      data = await this.api('GET', '/v1/friends', { timeoutMs: 8000 });
      this.applyFriendsData(data);
    } catch (e) {
      if (!(e instanceof RestError) || !e.network || !this.friendsCache) throw e;
      offline = true;
    }
    const out = this.enrichFriendsPayload(data || this.friendsCache || {});
    if (offline) out.offline = true;
    return out;
  },
  async friendsSearch(uidRaw) {
    const uid = String(uidRaw == null ? '' : uidRaw).trim();
    const data = await this.api('GET', '/v1/friends/search', { query: { uid }, timeoutMs: 8000 });
    if (data.profile && data.profile.uid != null) {
      const u = this.ensureUser(Number(data.profile.uid));
      if (data.profile.nick) u.nick = String(data.profile.nick);
      if (data.profile.avatar) u.avatar = String(data.profile.avatar);
      if (data.profile.faction !== undefined) u.faction = String(data.profile.faction || '');
      if (data.profile.op) u.op = String(data.profile.op);
      if (data.relation === 'friend') { u.relation = 'friend'; this.friendUids.add(Number(data.profile.uid)); }
      else if (u.relation !== 'friend' && u.relation !== 'self') u.relation = 'none';
    }
    return { ok: true, profile: data.profile || null, relation: data.relation || 'none', presence: this.derivePresence(data.presence), banned: !!data.banned };
  },
  async friendsAction(body) {
    const action = String(body.action || '');
    if (!['request', 'accept', 'reject', 'cancel', 'remove', 'block', 'unblock'].includes(action)) throw new RestError('BAD_REQUEST', 'action 不支持', 400);
    const payload = {};
    if (action === 'accept' || action === 'reject' || action === 'cancel') {
      const id = Number(body.id);
      if (!Number.isSafeInteger(id)) throw new RestError('BAD_REQUEST', '缺少好友请求 id', 400);
      payload.id = id;
    } else {
      const uid = Number(body.uid !== undefined ? body.uid : body.targetUid);
      if (!Number.isSafeInteger(uid)) throw new RestError('BAD_REQUEST', '缺少目标 uid', 400);
      payload.uid = uid;
    }
    const data = await this.api('POST', '/v1/friends/' + action, { body: payload, timeoutMs: 8000 });
    if (!this.friendRequests) this.friendRequests = { incoming: [], outgoing: [] };
    if (action === 'request' && data.request) {
      this.friendRequests.outgoing = [data.request, ...(this.friendRequests.outgoing || []).filter((x) => Number(x.id) !== Number(data.request.id))];
    } else if (action === 'accept') {
      this.friendRequests.incoming = (this.friendRequests.incoming || []).filter((x) => Number(x.id) !== payload.id);
      this.friendRequests.outgoing = (this.friendRequests.outgoing || []).filter((x) => Number(x.id) !== payload.id);
      if (data.friend && data.friend.uid != null) {
        const uid = Number(data.friend.uid);
        this.friendUids.add(uid);
        const u = this.ensureUser(uid);
        u.relation = 'friend';
        if (data.friend.nick) u.nick = String(data.friend.nick);
      }
    } else if (action === 'reject' || action === 'cancel') {
      this.friendRequests.incoming = (this.friendRequests.incoming || []).filter((x) => Number(x.id) !== payload.id);
      this.friendRequests.outgoing = (this.friendRequests.outgoing || []).filter((x) => Number(x.id) !== payload.id);
    } else if (action === 'remove' || action === 'block') {
      this.friendUids.delete(payload.uid);
      if (this.friendsCache && Array.isArray(this.friendsCache.friends)) {
        this.friendsCache.friends = this.friendsCache.friends.filter((f) => Number(f.uid) !== payload.uid);
        this.friendsCache.friendCount = this.friendsCache.friends.length;
      }
      if (action === 'block') {
        this.friendRequests.incoming = (this.friendRequests.incoming || []).filter((x) => Number(x.fromUid) !== payload.uid && Number(x.toUid) !== payload.uid);
        this.friendRequests.outgoing = (this.friendRequests.outgoing || []).filter((x) => Number(x.fromUid) !== payload.uid && Number(x.toUid) !== payload.uid);
      }
    }
    const fresh = await this.refreshFriends();
    const out = this.enrichFriendsPayload(fresh || this.friendsCache || {});
    this.log('好友操作 ' + action + ' 完成', { action, uid: payload.uid, id: payload.id });
    return { ok: true, friends: out };
  },
  async roster(params) {
    const page = params.page === undefined || params.page === null || params.page === '' ? 1 : Number(params.page);
    const q = String(params.q == null ? '' : params.q).slice(0, 32);
    const data = await this.api('GET', '/v1/roster', { query: { page: Number.isFinite(page) && page >= 1 ? Math.trunc(page) : 1, q }, timeoutMs: 8000 });
    const entries = Array.isArray(data.entries) ? data.entries : [];
    const items = entries.map((e) => this.enrichEntry(e));
    for (const e of entries) {
      if (!e || e.uid == null) continue;
      this.applyPresenceEntry(e, 'roster', { silent: true });
    }
    const pageSize = Number(data.pageSize) || 50;
    const total = Number.isFinite(Number(data.total)) ? Number(data.total) : items.length;
    const pageNum = Number(data.page) || (Number.isFinite(page) ? Math.trunc(page) : 1);
    return { ok: true, page: pageNum, pageSize, total, pages: Math.max(1, Math.ceil(total / pageSize)), items, entries: items, ts: data.ts };
  },
  async squadsList() {
    const data = await this.api('GET', '/v1/squads', { timeoutMs: 8000 });
    return { ok: true, squads: Array.isArray(data.squads) ? data.squads : [] };
  },
  async squadGet() {
    const data = await this.api('GET', '/v1/squad', { timeoutMs: 8000 });
    this.squad = data.squad || null;
    if (this.squad && Array.isArray(this.squad.members)) for (const m of this.squad.members) this.mergeMember(m);
    return { ok: true, squad: this.squad };
  },
  async squadAction(body) {
    const action = String(body.action || '');
    if (!['create', 'join', 'leave', 'kick', 'transfer', 'dissolve'].includes(action)) throw new RestError('BAD_REQUEST', 'action 不支持', 400);
    let payload = {};
    if (action === 'create') payload = { name: body.name };
    else if (action === 'join') {
      const id = Number(body.id !== undefined ? body.id : body.squadId);
      if (!Number.isSafeInteger(id)) throw new RestError('BAD_REQUEST', '缺少小队 id', 400);
      payload = { id };
    } else if (action === 'kick' || action === 'transfer') {
      const uid = Number(body.uid !== undefined ? body.uid : body.targetUid);
      if (!Number.isSafeInteger(uid)) throw new RestError('BAD_REQUEST', '缺少目标 uid', 400);
      payload = { uid };
    }
    const data = await this.api('POST', '/v1/squad/' + action, { body: payload, timeoutMs: 8000 });
    if (action === 'dissolve' || action === 'leave') this.squad = null; // 离队/解散后自己一定不在小队（服务端 leave.squad 是给剩余成员的）
    else if (data.squad !== undefined) this.squad = data.squad || null;
    if (this.squad && Array.isArray(this.squad.members)) for (const m of this.squad.members) this.mergeMember(m);
    const { ok: _ok, ...rest } = data;
    this.log('小队操作 ' + action + ' 完成 squad=' + (this.squad ? this.squad.id : '无'), { action, squadId: this.squad ? this.squad.id : null });
    this.scheduleFriendsRefresh();
    return { ...rest, ok: true, squad: this.squad ? JSON.parse(JSON.stringify(this.squad)) : null };
  },
  async report(body) {
    const payload = {};
    if (body.messageId !== undefined && body.messageId !== null && body.messageId !== '') {
      const id = Number(body.messageId);
      if (!Number.isSafeInteger(id)) throw new RestError('BAD_REQUEST', 'messageId 非法', 400);
      payload.messageId = id;
    }
    if (body.targetUid !== undefined && body.targetUid !== null && body.targetUid !== '') {
      const uid = Number(body.targetUid);
      if (!Number.isSafeInteger(uid)) throw new RestError('BAD_REQUEST', 'targetUid 非法', 400);
      payload.targetUid = uid;
    }
    payload.reason = body.reason;
    const data = await this.api('POST', '/v1/reports', { body: payload, timeoutMs: 8000 });
    this.log('已提交举报', { messageId: payload.messageId, targetUid: payload.targetUid });
    return { ok: true, report: data.report };
  },
});

// ---------- 本地 HTTP 路由（由 app/server.js 在设备鉴权后调用） ----------
Object.assign(client, {
  async handle(req, res, p, u, sendJson) {
    const method = String(req.method || 'GET').toUpperCase();
    const route = p.startsWith('/api/social/') ? p.slice('/api/social/'.length) : '';
    const reply = (obj, code) => { try { if (!res.headersSent) sendJson(res, obj, code || 200); } catch (_) {} };
    try {
      if (!this.started) return reply({ ok: false, error: 'UNAVAILABLE', message: '社交客户端未初始化' }, 503);
      if (route === 'status' && method === 'GET') return reply(this.status());
      if ((route === 'snapshot' || route === 'snapshot/') && method === 'GET') return reply(this.snapshot());
      if (route === 'friends' && method === 'GET') return reply(await this.getFriends());
      if (route === 'friends/search' && method === 'GET') return reply(await this.friendsSearch(u.searchParams.get('uid')));
      if (route === 'roster' && method === 'GET') return reply(await this.roster({ page: u.searchParams.get('page'), q: u.searchParams.get('q') || '' }));
      if (route === 'squads' && method === 'GET') return reply(await this.squadsList());
      if (route === 'squad' && method === 'GET') return reply(await this.squadGet());
      if (route === 'history' && method === 'GET') {
        return reply(await this.history({
          channel: u.searchParams.get('channel'), peer: u.searchParams.get('peer'),
          since: u.searchParams.get('since'), limit: u.searchParams.get('limit'),
        }));
      }
      if (route === 'register' && method === 'POST') return reply(await this.register(await readBody(req, MAX_BODY)));
      if (route === 'consent' && method === 'POST') return reply(await this.postConsent(await readBody(req, MAX_BODY)));
      if (route === 'profile' && (method === 'POST' || method === 'PATCH')) return reply(await this.updateProfile(await readBody(req, MAX_BODY)));
      if (route === 'settings' && method === 'POST') return reply(this.updateSettings(await readBody(req, MAX_BODY)));
      if (route === 'manual-loc' && method === 'POST') return reply(this.updateManualLoc(await readBody(req, MAX_BODY)));
      if (route === 'friends/action' && method === 'POST') return reply(await this.friendsAction(await readBody(req, MAX_BODY)));
      if (route === 'squad/action' && method === 'POST') return reply(await this.squadAction(await readBody(req, MAX_BODY)));
      if (route === 'report' && method === 'POST') return reply(await this.report(await readBody(req, MAX_BODY)));
      if (route === 'read' && method === 'POST') return reply(this.read(await readBody(req, MAX_BODY)));
      if (route === 'send' && method === 'POST') {
        const r = await this.sendMessage(await readBody(req, MAX_BODY));
        const out = { ...r };
        const code = out.http || 200;
        delete out.http;
        return reply(out, code);
      }
      return reply({ ok: false, error: 'NOT_FOUND', message: '未知接口' }, 404);
    } catch (e) {
      if (e instanceof RestError) {
        const out = { ok: false, error: e.code, message: scrubIp(e.message) };
        if (e.extra) {
          for (const [k, v] of Object.entries(e.extra)) if (!(k in out)) out[k] = v;
        }
        return reply(out, e.httpStatus || 400);
      }
      this.log('接口异常 ' + method + ' ' + p + '：' + (e && e.message || e));
      return reply({ ok: false, error: 'INTERNAL', message: '社交操作失败，请稍后重试' }, 500);
    }
  },
});

client.stableId = stableId;
client.createCatalog = createCatalog;
module.exports = client;
