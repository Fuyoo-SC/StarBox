'use strict';
/*
 * StarBox 17.0.7 · read-only Game.log context.
 *
 * The game telemetry stream is the source of live ship/actor state. Game.log only supplies
 * historical context that the telemetry stream does not carry: the last PU shard, locations
 * reached through loading screens, quantum route calculations and vehicles controlled.
 *
 * Privacy: raw lines, handles, account ids, IPs and chat are never returned. Only bounded,
 * sanitised derived values leave this module. Nothing is written back to the game directory.
 */
const fs = require('node:fs');
const path = require('node:path');
const profile = require('./profile');

const MAX_CURRENT_BYTES = 4 * 1024 * 1024;
const MAX_BACKUP_BYTES = 5 * 1024 * 1024;
const MAX_BACKUPS = 6;
const CACHE_MS = 12000;
const MAX_ITEMS = 24;

let cached = null;
let cachedAt = 0;

function cleanText(value, max = 80) {
  return String(value == null ? '' : value)
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

function isoTime(raw) {
  const n = Date.parse(String(raw || ''));
  return Number.isFinite(n) ? new Date(n).toISOString() : '';
}

/** Find Game.log from the same LIVE roots as the telemetry profile; SC_GAME_LOG overrides. */
function locateLog() {
  if (process.env.SC_GAME_LOG) {
    try {
      if (fs.statSync(process.env.SC_GAME_LOG).isFile()) return process.env.SC_GAME_LOG;
    } catch (_) {}
  }
  let profiles = [];
  try { profiles = profile.knownProfiles() || []; } catch (_) {}
  for (const item of profiles) {
    const attr = item && item.file;
    if (!attr) continue;
    // ...\LIVE\user\client\0\Profiles\default\attributes.xml -> ...\LIVE\Game.log
    const live = path.resolve(path.dirname(attr), '..', '..', '..', '..', '..');
    const candidate = path.join(live, 'Game.log');
    try { if (fs.statSync(candidate).isFile()) return candidate; } catch (_) {}
  }
  return '';
}

function pushUnique(list, key, item) {
  const at = list.findIndex(v => v[key] === item[key]);
  if (at >= 0) list.splice(at, 1);
  list.push(item);
  while (list.length > MAX_ITEMS) list.shift();
}

function parseChunk(text, state) {
  let lastRouteStart = '';
  let lastRouteAt = '';
  for (const rawLine of text.split(/\r?\n/)) {
    if (!rawLine) continue;
    const tm = rawLine.match(/^<([^>]+)>/);
    const at = tm ? isoTime(tm[1]) : '';
    let m;
    if ((m = rawLine.match(/<Join PU>.*?shard\[([^\]]+)\]/i))) {
      state.session.shard = cleanText(m[1], 80);
      state.session.joinedAt = at;
      continue;
    }
    if ((m = rawLine.match(/Loading screen for\s+([^:]+?)\s*:\s*([A-Za-z0-9_]+)/i))) {
      const name = cleanText(m[1], 80);
      // Frontend and Arena Commander internal names are not map locations.
      if (name && !/^frontend/i.test(name) && !/^ea_/i.test(name)) {
        pushUnique(state.locations, 'name', { name, at, source: 'load' });
      }
      continue;
    }
    if ((m = rawLine.match(/RequestLocationInventory.*?Location\[([^\]]+)\]/i))) {
      const name = cleanText(m[1].replace(/_/g, ' '), 80);
      if (name) pushUnique(state.locations, 'name', { name, at, source: 'inventory' });
      continue;
    }
    if ((m = rawLine.match(/Projected Start Location is\s+(.+?)(?:\s+for route to destination\s+(\d+))?(?:\s*\[[^\]]+\])*\s*$/i))) {
      lastRouteStart = cleanText(m[1], 80);
      lastRouteAt = at;
      if (m[2]) {
        pushUnique(state.routes, 'key', { key: lastRouteStart + '>' + m[2], start: lastRouteStart, targetId: m[2], at });
        lastRouteStart = '';
      }
      continue;
    }
    if ((m = rawLine.match(/Successfully calculated route to\s+(\d+)/i))) {
      if (lastRouteStart && at && lastRouteAt && Math.abs(Date.parse(at) - Date.parse(lastRouteAt)) <= 2000) {
        pushUnique(state.routes, 'key', { key: lastRouteStart + '>' + m[1], start: lastRouteStart, targetId: m[1], at: lastRouteAt || at });
        lastRouteStart = '';
      }
      continue;
    }
    if ((m = rawLine.match(/Player has selected point\s+(\d+)\s+as their destination/i))) {
      pushUnique(state.routes, 'key', { key: 'selected>' + m[1], start: '', targetId: m[1], at, selected: true });
      continue;
    }
    if ((m = rawLine.match(/<Vehicle Control Flow>.*?(?:control token for|')([A-Za-z0-9_]+__?[A-Za-z0-9_]+)'/i))) {
      const name = cleanText(m[1].replace(/_\d{6,}$/,'').replace(/_/g, ' '), 80);
      if (name && !/client node/i.test(name)) pushUnique(state.vehicles, 'name', { name, at });
    }
  }
}

function readBounded(file, maxBytes) {
  let st;
  try { st = fs.statSync(file); } catch (_) { return { text: '', bytes: 0 }; }
  if (!st.isFile() || st.size <= 0) return { text: '', bytes: 0 };
  const start = Math.max(0, st.size - maxBytes);
  const length = st.size - start;
  const buf = Buffer.alloc(length);
  let fd;
  try {
    fd = fs.openSync(file, 'r');
    fs.readSync(fd, buf, 0, length, start);
  } catch (_) {
    return { text: '', bytes: 0 };
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch (_) {}
  }
  return { text: buf.toString('utf8'), bytes: length };
}

function newestBackups(folder) {
  try {
    return fs.readdirSync(folder, { withFileTypes: true })
      .filter(e => e.isFile() && /\.log$/i.test(e.name))
      .map(e => ({ file: path.join(folder, e.name), mtime: fs.statSync(path.join(folder, e.name)).mtimeMs }))
      .sort((a, b) => b.mtime - a.mtime)
      .slice(0, MAX_BACKUPS);
  } catch (_) { return []; }
}

function snapshot(opts = {}) {
  const enabled = opts.enabled !== false;
  const now = Date.now();
  if (!enabled) return { ok: true, available: false, disabled: true, note: '演示模式不读取本机日志', updatedAt: new Date(now).toISOString() };
  if (cached && now - cachedAt < CACHE_MS) return cached;
  const file = locateLog();
  const state = {
    ok: true, available: false, log: 'Game.log', updatedAt: new Date(now).toISOString(),
    session: { shard: '', joinedAt: '' }, locations: [], routes: [], vehicles: [],
    note: '只读派生记录；不包含坐标、伤情、原始日志、账号或聊天。',
  };
  if (!file) { cached = state; cachedAt = now; return state; }
  state.available = true;
  let total = 0;
  const backups = newestBackups(path.join(path.dirname(file), 'logbackups'));
  // Oldest first so the newest event wins in each bounded list; current Game.log is last.
  for (const item of backups.reverse()) {
    if (total >= MAX_BACKUP_BYTES) break;
    const chunk = readBounded(item.file, Math.min(MAX_CURRENT_BYTES, MAX_BACKUP_BYTES - total));
    parseChunk(chunk.text, state); total += chunk.bytes;
  }
  const current = readBounded(file, MAX_CURRENT_BYTES);
  // When the tail starts mid-line, the partial first line is ignored by the parsers.
  parseChunk(current.text, state); total += current.bytes;
  state.scannedBytes = total;
  cached = state; cachedAt = now;
  return state;
}

function clearCache() { cached = null; cachedAt = 0; }

module.exports = { snapshot, clearCache, locateLog, _cleanText: cleanText };
