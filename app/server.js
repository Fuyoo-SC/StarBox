/*
 * StarCitizen phone MFD — local bridge server.
 *
 * - Connects to the game's local gRPC Telemetry service (127.0.0.1:2942)
 *   using the passphrase stored in the game profile (attributes.xml).
 * - Re-broadcasts the newest telemetry frame to phones / tablets on the LAN
 *   through Server-Sent Events (SSE), and serves the dashboard web app.
 * - Proxies game actions (TriggerGameAction / ListTriggerableActions) so the
 *   touch tiles on the dashboard can send commands back to the game.
 *
 * Usage:  node server.js [--demo]
 *         SC_PASSPHRASE=... node server.js   (override passphrase)
 *
 * Unofficial fan tool. Not affiliated with, endorsed by or supported by Roberts Space Industries
 * or Cloud Imperium Games. The game telemetry passphrase is never stored in this repository: it is
 * read from the local game profile at run time, or supplied through SC_PASSPHRASE.
 *
 * Every telemetry / action endpoint is protected by a pairing secret that is generated on first
 * start, kept in app/.pairing and app/.device-token (never committed); the six-digit pairing code is
 * printed in the console. GET /api/hello answers an HMAC challenge so a phone can verify that an
 * address really is this bridge before switching to it automatically.
 */
'use strict';

const http = require('http');
const https = require('https');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const net = require('net');
// 星盒桥接程序（StarBoxBridge.exe）内置的按键音效播放管道：移动端选择「电脑」作为音效播放源时，把按键音发给桥接由电脑声卡即时播放
let _soundSock = null;
function sendKeySoundToBridge(msg) {
  try {
    const pipe = '\\\\.\\pipe\\StarBoxBridgeKeySound';
    const line = JSON.stringify(msg) + '\n';
    if (_soundSock && !_soundSock.destroyed && _soundSock.writable) { _soundSock.write(line); return; }
    const s = net.connect(pipe);
    s.on('connect', () => { try { s.write(line); } catch (_) {} });
    s.on('error', () => { try { s.destroy(); } catch (_) {} });
    s.on('close', () => { if (_soundSock === s) _soundSock = null; });
    _soundSock = s;
  } catch (_) {}
}
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const { VoiceManager } = require('./voice-manager');
const voiceAssistant = require('./voice-assistant/manager');
// 17.0.6Beta 小队远程信息共享：状态文件路径统一走 statePath()（支持 SB_STATE_DIR 多开）
const squadState = require('./squad-state');
const { createSquad } = require('./squad-room');
function statePath(name) { return squadState.statePath(name); }
squadState.ensureStateDir();

const VERSION = '2.0.0V';
// 17.0.6 修复：运行时指纹（版本号 + 内嵌包内容指纹）。桥接 exe 用它确认 8787 上监听的
// 是不是自己刚解压出来的那一套运行时，旧版本/其它目录残留的桥接会被强制切换。
const RUNTIME_STAMP = (() => {
  try {
    const env = String(process.env.STARBOX_RUNTIME_STAMP || '').trim();
    if (env) return env;
    return fs.readFileSync(path.join(__dirname, '..', 'runtime.version'), 'utf8').trim();
  } catch (_) { return ''; }
})();
const DEMO = process.argv.includes('--demo') || process.env.MFD_DEMO === '1';
const PORT = Number(process.env.PORT || (DEMO ? 8788 : 8787));
const GAME_ENDPOINT = process.env.SC_TELEMETRY_HOST || '127.0.0.1:2942';
const PROTO_DIR = path.join(__dirname, '..', 'proto');
const PUBLIC_DIR = path.join(__dirname, 'public');
// The game profile (attributes.xml) can live anywhere the RSI launcher was pointed at; profile.js
// locates it automatically (SC_ATTRIBUTES still overrides).
const profile = require('./profile');

// ---------------------------------------------------------------------------
// gRPC client
// ---------------------------------------------------------------------------
const packageDef = protoLoader.loadSync('sc/game/telemetry/v1/api.proto', {
  includeDirs: [PROTO_DIR],
  keepCase: false,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
});
const proto = grpc.loadPackageDefinition(packageDef).sc.game.telemetry.v1;
const TelemetryClient = proto.GameTelemetryService;

// Runtime overrides set from the phone app ("telemetry interface" page): another player can point
// this bridge at their own game passphrase without touching this machine's profile.
let passphraseOverride = null;
let endpointOverride = null;

function gameEndpoint() { return endpointOverride || GAME_ENDPOINT; }
function passphraseSource() {
  if (passphraseOverride) return 'override';
  if (process.env.SC_PASSPHRASE) return 'env';
  return 'profile';
}
function getPassphrase() {
  return passphraseOverride || process.env.SC_PASSPHRASE || profile.readPassphraseFromProfile();
}
function authMeta() {
  const meta = new grpc.Metadata();
  meta.set('authorization', 'Bearer ' + getPassphrase());
  return meta;
}

// ---------------------------------------------------------------------------
// Pairing code — the only thing that lets a phone on the LAN read telemetry or
// trigger game actions. Generated once, kept in app/.pairing, printed on start.
// ---------------------------------------------------------------------------
const PAIRING_FILE = statePath('.pairing');

function loadOrCreatePairing() {
  try {
    const v = fs.readFileSync(PAIRING_FILE, 'utf8').trim();
    if (/^\d{6}$/.test(v)) return v;
  } catch (_) { /* first run */ }
  const code = String(crypto.randomInt(100000, 1000000));
  try { fs.writeFileSync(PAIRING_FILE, code, { mode: 0o600 }); } catch (_) {}
  return code;
}
const PAIRING_CODE = /^\d{6}$/.test(process.env.MFD_PAIRING || '') ? process.env.MFD_PAIRING : loadOrCreatePairing();

function requestToken(req, u) {
  const h = req.headers['x-mfd-token'];
  if (typeof h === 'string' && h.trim()) return h.trim();
  const q = u.searchParams.get('token');
  return q ? q.trim() : '';
}
function tokenEquals(given, expected) {
  const a = Buffer.from(String(given || ''), 'utf8');
  const b = Buffer.from(String(expected || ''), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

// ---------------------------------------------------------------------------
// Device token — a 128-bit secret handed to a device that proves it knows the
// pairing code (POST /api/pair). Kept in app/.device-token. It is the HMAC key
// behind GET /api/hello, so a phone can verify a bridge address without ever
// sending its secret across the LAN; the pairing code itself is still accepted
// for older builds and the web dashboard.
// ---------------------------------------------------------------------------
const DEVICE_TOKEN_FILE = statePath('.device-token');
function loadOrCreateDeviceToken() {
  try {
    const v = fs.readFileSync(DEVICE_TOKEN_FILE, 'utf8').trim();
    if (/^[0-9a-f]{32}$/.test(v)) return v;
  } catch (_) { /* first run */ }
  const t = crypto.randomBytes(16).toString('hex');
  try { fs.writeFileSync(DEVICE_TOKEN_FILE, t, { mode: 0o600 }); } catch (_) {}
  return t;
}
const DEVICE_TOKEN = loadOrCreateDeviceToken();

function helloProof(nonce) {
  return crypto.createHmac('sha256', DEVICE_TOKEN).update(String(nonce)).digest('hex');
}

// Per-IP throttle for /api/pair: a six-digit code must not be brute-forceable online.
const pairFailures = new Map();
function pairBlocked(ip) {
  const e = pairFailures.get(ip);
  if (!e) return false;
  if (Date.now() > e.until) { pairFailures.delete(ip); return false; }
  return e.n >= 8;
}
function notePairFailure(ip) {
  const now = Date.now();
  const e = pairFailures.get(ip) || { n: 0, until: now + 60000 };
  e.n += 1;
  e.until = now + 60000;
  pairFailures.set(ip, e);
  if (pairFailures.size > 256) {
    for (const [k, v] of pairFailures) if (now > v.until) pairFailures.delete(k);
  }
}

function authorized(req, u) {
  const t = requestToken(req, u);
  if (!t) return false;
  return tokenEquals(t, DEVICE_TOKEN) || tokenEquals(t, PAIRING_CODE);
}

// ---------------------------------------------------------------------------
// Ship silhouette library (FleetYards fleet-chart top views, cached locally)
// ---------------------------------------------------------------------------
const SHIP_INDEX_FILE = path.join(__dirname, 'ship-index.json');
const SHIP_CACHE_DIR = path.join(__dirname, 'cache', 'ships');
let shipIndex = {};
let shipBySig = {};
const shipMatchCache = new Map();

function tokenSig(s) {
  return String(s || '').toLowerCase().split(/[^a-z0-9]+/).filter(Boolean).sort().join(':');
}
function loadShipIndex() {
  try {
    shipIndex = JSON.parse(fs.readFileSync(SHIP_INDEX_FILE, 'utf8'));
    shipBySig = {};
    for (const id of Object.keys(shipIndex)) {
      const s = tokenSig(id);
      if (s && !shipBySig[s]) shipBySig[s] = id;
    }
    console.log(`[sc-mfd] ship silhouette index: ${Object.keys(shipIndex).length} models`);
  } catch (e) { shipIndex = {}; shipBySig = {}; }
}
function findShip(cls, name) {
  const cacheKey = String(cls || '').toLowerCase() + '|' + String(name || '').toLowerCase();
  if (shipMatchCache.has(cacheKey)) return shipMatchCache.get(cacheKey);
  let result = null;
  const lower = String(cls || '').toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (lower && shipIndex[lower]) result = Object.assign({ id: lower }, shipIndex[lower]);
  if (!result && lower) {
    const sig = tokenSig(lower);
    if (sig && shipBySig[sig]) result = Object.assign({ id: shipBySig[sig] }, shipIndex[shipBySig[sig]]);
  }
  if (!result && lower) {
    // variant / edition suffixes: "anvl_arrow_...", "anvl_lightning_f8c_exec"
    const ids = Object.keys(shipIndex).sort((a, b) => b.length - a.length);
    const hit = ids.find(id => lower.startsWith(id + '_') || lower === id);
    if (hit) result = Object.assign({ id: hit }, shipIndex[hit]);
  }
  if (!result && (name || cls)) {
    const nm = String(name || '').toLowerCase();
    const ids = Object.keys(shipIndex);
    let hit = '';
    if (nm) {
      hit = ids.find(id => shipIndex[id].name && shipIndex[id].name.toLowerCase() === nm) || '';
      if (!hit) hit = ids.find(id => shipIndex[id].name && shipIndex[id].name.length > 2 && nm.includes(shipIndex[id].name.toLowerCase())) || '';
    }
    if (!hit) {
      const srcTokens = tokenSig(nm + ' ' + lower).split(':').filter(t => t.length > 1);
      let best = '', bestScore = 0;
      for (const id of ids) {
        if (!shipIndex[id].image) continue;
        const ft = tokenSig(id + ' ' + (shipIndex[id].name || '')).split(':').filter(t => t.length > 1);
        if (!ft.length) continue;
        const inter = ft.filter(t => srcTokens.includes(t)).length;
        const score = inter / ft.length;
        if (score > bestScore) { bestScore = score; best = id; }
      }
      if (best && bestScore >= 0.6) hit = best;
    }
    if (hit) result = Object.assign({ id: hit }, shipIndex[hit]);
  }
  if (result && !result.image) result = null;
  shipMatchCache.set(cacheKey, result);
  return result;
}
async function fetchShipImage(match) {
  if (!match || !match.image) return null;
  fs.mkdirSync(SHIP_CACHE_DIR, { recursive: true });
  const safe = match.id.replace(/[^a-z0-9_\-]/g, '_');
  const file = path.join(SHIP_CACHE_DIR, safe + '.png');
  try {
    if (fs.existsSync(file) && fs.statSync(file).size > 500) return { file, type: 'image/png', cached: true };
  } catch (_) {}
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), 15000);
  try {
    const r = await fetch(match.image, { redirect: 'follow', signal: ctl.signal, headers: { 'User-Agent': 'SC-MFD/1.1' } });
    if (!r.ok) throw new Error('http ' + r.status);
    const type = (r.headers.get('content-type') || 'image/png').split(';')[0];
    if (!/^image\//.test(type)) throw new Error('not an image: ' + type);
    const buf = Buffer.from(await r.arrayBuffer());
    if (buf.length < 500) throw new Error('image too small');
    fs.writeFileSync(file, buf);
    return { file, type, cached: false };
  } catch (e) {
    return null;
  } finally { clearTimeout(timer); }
}

// ---------------------------------------------------------------------------
// Shared state
// ---------------------------------------------------------------------------
const state = {
  connected: false,
  status: 'connecting',     // connecting | live | stale | offline | auth_error
  lastError: '',
  frame: null,
  frameReceivedAt: 0,
  seq: 0,
  hz: 0,
  frameTimes: [],
  actionKeys: {},           // logical key -> engine action name
  actions: [],
  actionsFetchedAt: 0,
};

const sseClients = new Set();
let lastBroadcastAt = 0;
let pendingBroadcast = false;

// 星声引擎：VerseCopilot 语音内核作为内部子进程，由本桥接统一代理，不额外开放 LAN 端口。
const voice = new VoiceManager({
  demo: DEMO,
  version: VERSION,
  getLink: () => ({ endpoint: gameEndpoint(), passphrase: getPassphrase() }),
});

// 17.0.6Beta 小队：房主聚合 / 成员上报 / LAN HTTP + UDP P2P + 自建中继。
// 本机 UI 只连本机桥接：状态经主 /events 的 `event: squad` / `event: squad_event` 下发（独立于 frame 节流）。
const squad = createSquad({
  version: VERSION,
  log: (...a) => console.log(...a),
  broadcastSquad: (snap) => broadcastSquad(snap),
  broadcastSquadEvent: (ev) => broadcastSquadEvent(ev),
  httpPort: PORT,
  // v2 对讲机：语音 worker 的音频引擎钩子（无 worker 时自动降级为 available:false）
  radioGet: () => (voice && typeof voice.radioSnapshot === 'function' ? voice.radioSnapshot() : { available: false, message: '语音引擎不可用' }),
  radioSet: (cfg) => (voice && typeof voice.radioSet === 'function' ? voice.radioSet(cfg) : Promise.resolve({ ok: false })),
  radioPlay: (pcm) => (voice && typeof voice.radioPlay === 'function' ? voice.radioPlay(pcm) : false),
  // v4：音频设备枚举（麦克风 / 扬声器选择菜单）
  radioDevices: (force) => (voice && typeof voice.radioDevices === 'function' ? voice.radioDevices(!!force) : Promise.resolve({ ok: false, devices: [], message: '语音引擎不可用' })),
});
if (voice && typeof voice.setRadioAudioHandler === 'function') {
  voice.setRadioAudioHandler((pcm) => { try { squad.onLocalRadioAudio(pcm); } catch (_) {} });
}

/** 严格 JSON 读取：格式错误返回 400，超过上限返回 413（小队本地/远程 API 用）。 */
function readStrictJson(req, res, limit, cb) {
  const chunks = [];
  let size = 0;
  let done = false;
  req.on('data', (c) => {
    if (done) return;
    size += c.length;
    if (size > limit) {
      done = true;
      try { sendJson(res, { ok: false, error: 'payload_too_large', hint: '请求体过大' }, 413); } catch (_) {}
      return;
    }
    chunks.push(c);
  });
  req.on('error', () => {});
  req.on('end', () => {
    if (done) return;
    done = true;
    const text = Buffer.concat(chunks).toString('utf8').trim();
    if (!text) { cb({}); return; }
    let j;
    try { j = JSON.parse(text); } catch (_) { sendJson(res, { ok: false, error: 'bad_json', hint: 'JSON 格式错误' }, 400); return; }
    if (!j || typeof j !== 'object' || Array.isArray(j)) { sendJson(res, { ok: false, error: 'bad_json', hint: 'JSON 必须是对象' }, 400); return; }
    cb(j);
  });
}

function readJsonBody(req, res, limit, cb) {
  let body = '';
  let done = false;
  req.on('data', (c) => {
    body += c;
    if (body.length > limit) {
      done = true;
      try { req.destroy(); } catch (_) {}
      res.writeHead(413, Object.assign({ 'Content-Type': 'application/json; charset=utf-8' }, CORS_HEADERS));
      res.end(JSON.stringify({ ok: false, error: 'payload too large' }));
    }
  });
  req.on('end', () => {
    if (done) return;
    let j = {};
    try { j = JSON.parse(body || '{}'); } catch (_) {}
    cb(j && typeof j === 'object' ? j : {});
  });
}

function voiceStateInfo() {
  return {
    voiceReady: !!(voice && voice.ready),
    voiceStarting: !!(voice && voice.starting),
    voiceError: (voice && voice.lastError) ? String(voice.lastError) : '',
  };
}

function publicStatus() {
  return {
    version: VERSION,
    runtimeStamp: RUNTIME_STAMP,
    demo: DEMO,
    connected: state.connected,
    status: state.status,
    lastError: state.lastError,
    hz: Number(state.hz.toFixed(1)),
    frameReceivedAt: state.frameReceivedAt,
    seq: state.seq,
    actionKeys: state.actionKeys,
    passphraseSource: passphraseSource(),
    actionCount: state.actions.length,
    endpoint: gameEndpoint(),
    ...voiceStateInfo(),
    urls: lanUrls(),
  };
}

/** What an unpaired device on the LAN may see: just enough for the phone to find the bridge. */
function discoveryStatus() {
  return {
    version: VERSION,
    runtimeStamp: RUNTIME_STAMP,
    demo: DEMO,
    status: state.status,
    ...voiceStateInfo(),
    urls: lanUrls(),
    authRequired: true,
  };
}

function lanUrls() {
  const urls = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) {
    for (const ni of ifs[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) {
        urls.push({ name, address: ni.address, url: `http://${ni.address}:${PORT}/` });
      }
    }
  }
  return urls;
}

// ---------------------------------------------------------------------------
// Frame rate measurement + broadcast (throttled ~12 Hz to the browser)
// ---------------------------------------------------------------------------
function onFrame(frame) {
  const now = Date.now();
  if (frame && frame.header && frame.header.sequence) {
    const seq = String(frame.header.sequence);
    if (seq === state.seq) return;         // repeated frame
    state.seq = seq;
  }
  state.frame = frame;
  state.frameReceivedAt = now;
  state.connected = true;
  state.status = 'live';
  state.lastError = '';
  state.frameTimes.push(now);
  while (state.frameTimes.length > 60) state.frameTimes.shift();
  if (state.frameTimes.length >= 2) {
    const dt = state.frameTimes[state.frameTimes.length - 1] - state.frameTimes[0];
    if (dt > 0) state.hz = (state.frameTimes.length - 1) * 1000 / dt;
  }
  scheduleBroadcast();
  // 17.0.6Beta 小队摘要采集（每帧 ingest，2Hz 节流在 squad 内部，不阻塞 20Hz 广播）
  try { squad.onFrame(frame); } catch (_) {}
}

function scheduleBroadcast() {
  const now = Date.now();
  const minGap = 45;                         // ≈20 Hz, same cadence as the game stream
  if (now - lastBroadcastAt >= minGap) {
    broadcastNow();
  } else if (!pendingBroadcast) {
    pendingBroadcast = true;
    setTimeout(() => { pendingBroadcast = false; broadcastNow(); }, minGap - (now - lastBroadcastAt));
  }
}

function broadcastNow() {
  if (!state.frame || sseClients.size === 0) return;
  lastBroadcastAt = Date.now();
  const payload = JSON.stringify({
    now: lastBroadcastAt,
    status: publicStatus(),
    frame: state.frame,
  });
  for (const res of sseClients) {
    try { res.write('event: frame\ndata: ' + payload + '\n\n'); } catch (_) { /* handled by close */ }
  }
}

// 小队事件通道：直接写主 /events SSE，不经过 frame 的 45ms 节流，不影响 20Hz 帧率。
function broadcastSquad(snapshot) {
  if (!snapshot || sseClients.size === 0) return;
  const payload = JSON.stringify(snapshot);
  for (const res of sseClients) {
    try { res.write('event: squad\ndata: ' + payload + '\n\n'); } catch (_) {}
  }
}
function broadcastSquadEvent(ev) {
  if (!ev || sseClients.size === 0) return;
  const payload = JSON.stringify(ev);
  for (const res of sseClients) {
    try { res.write('event: squad_event\ndata: ' + payload + '\n\n'); } catch (_) {}
  }
}

// ---------------------------------------------------------------------------
// Game stream connection with auto-reconnect
// ---------------------------------------------------------------------------
let streamCall = null;
let reconnectTimer = null;

function scheduleReconnect(delayMs) {
  if (DEMO) return;
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => { reconnectTimer = null; connectStream(); }, delayMs);
}

function connectStream() {
  if (DEMO) return;
  if (streamCall) { try { streamCall.cancel(); } catch (_) {} streamCall = null; }
  const client = new TelemetryClient(gameEndpoint(), grpc.credentials.createInsecure());
  const call = client.telemetryStream({}, authMeta());
  streamCall = call;
  let gotFrame = false;

  call.on('data', (frame) => { gotFrame = true; onFrame(frame); });
  call.on('error', (err) => {
    if (streamCall !== call) return;
    streamCall = null;
    state.connected = false;
    state.frameTimes = [];
    state.hz = 0;
    state.status = err.code === grpc.status.UNAUTHENTICATED ? 'auth_error' : 'offline';
    state.lastError = `${err.code} ${err.details || err.message}`;
    pushStatus();
    scheduleReconnect(state.status === 'auth_error' ? 5000 : 2000);
    try { client.close(); } catch (_) {}
  });
  call.on('end', () => {
    if (streamCall !== call) return;
    streamCall = null;
    state.connected = false;
    state.frameTimes = [];
    state.hz = 0;
    if (state.status === 'live' || state.status === 'connecting') state.status = 'offline';
    pushStatus();
    scheduleReconnect(1500);
    try { client.close(); } catch (_) {}
  });

  if (!gotFrame) {
    // watch for stale data (stream open but game froze)
    setTimeout(() => {
      if (streamCall === call && state.status === 'live' && Date.now() - state.frameReceivedAt > 3000) {
        state.status = 'stale';
        pushStatus();
      }
    }, 3500);
  }
}

function pushStatus() {
  const payload = JSON.stringify({ now: Date.now(), status: publicStatus() });
  for (const res of sseClients) {
    try { res.write('event: status\ndata: ' + payload + '\n\n'); } catch (_) {}
  }
}

// ---------------------------------------------------------------------------
// Triggerable actions
// ---------------------------------------------------------------------------
function matchActionKeys(actions) {
  const find = (re) => {
    const hit = actions.find(a => re.test(a.actionName || ''));
    return hit ? hit.actionName : '';
  };
  return {
    couple: find(/vector_decoupling_toggle|toggle_coupling/i),
    cruise: find(/ifcs_toggle_cruise|toggle_cruise/i),
    gear: find(/landing_system|landing_gear|deploy_landing/i),
    vtol: find(/vtol_toggle/i),
    master_scm: find(/master_mode_set_scm/i),
    master_nav: find(/master_mode_set_nav|master_mode_set_navigation/i),
    master_stealth: find(/master_mode_set_stealth/i),
    power_master: find(/^v_power_toggle$/),
    power_weapons: find(/^v_power_toggle_weapons$/),
    power_thrusters: find(/^v_power_toggle_thrusters$/),
    power_shields: find(/^v_power_toggle_shields$/),
    decoy: find(/countermeasure.*decoy|launch.*decoy|decoy/i),
    noise: find(/countermeasure.*noise|launch.*noise|chaff/i),
    ping: find(/invoke_ping/i),
  };
}

function refreshActions(cb) {
  if (DEMO) { if (cb) cb(); return; }
  const client = new TelemetryClient(gameEndpoint(), grpc.credentials.createInsecure());
  client.listTriggerableActions({}, authMeta(), { deadline: Date.now() + 4000 }, (err, res) => {
    try { client.close(); } catch (_) {}
    if (err) {
      state.lastError = `actions: ${err.details || err.message}`;
      if (cb) cb(err);
      return;
    }
    const list = (res.actions || []).map(a => ({
      actionName: a.actionName, category: a.category, holdable: !!a.holdable,
    }));
    state.actions = list;
    state.actionsFetchedAt = Date.now();
    state.actionKeys = matchActionKeys(list);
    try { fs.writeFileSync(path.join(__dirname, 'actions-cache.json'), JSON.stringify({ fetchedAt: state.actionsFetchedAt, keys: state.actionKeys, actions: list }, null, 2)); } catch (_) {}
    pushStatus();
    if (cb) cb(null, list);
  });
}

function loadActionsCache() {
  try {
    const c = JSON.parse(fs.readFileSync(path.join(__dirname, 'actions-cache.json'), 'utf8'));
    if (c && c.actions) { state.actions = c.actions; state.actionKeys = c.keys || {}; state.actionsFetchedAt = c.fetchedAt || 0; }
  } catch (_) {}
}

function triggerAction(actionName, holdMs, cb) {
  if (DEMO) { cb(null, { status: 'TRIGGER_GAME_ACTION_STATUS_OK', message: 'demo' }); return; }
  let hm = Number(holdMs) || 0;
  // hold_ms is only valid for actions the game marks holdable; a client long-press that is just a
  // local hold-to-confirm (e.g. self-destruct / eject) arrives here as a tap instead
  const meta = (state.actions || []).find((a) => a && a.actionName === actionName);
  if (hm > 0 && meta && meta.holdable === false) hm = 0;
  const client = new TelemetryClient(gameEndpoint(), grpc.credentials.createInsecure());
  const req = { actionName };
  if (hm) req.holdMs = hm;
  client.triggerGameAction(req, authMeta(), { deadline: Date.now() + 4000 }, (err, res) => {
    try { client.close(); } catch (_) {}
    if (err) { cb(err); return; }
    if (hm > 0 && res && String(res.status).indexOf('HOLD_NOT_ALLOWED') >= 0) {
      // the game rejected hold_ms (list cache was stale / action not holdable): retry as a plain tap
      triggerAction(actionName, 0, cb);
      return;
    }
    cb(null, res);
  });
}

// ---------------------------------------------------------------------------
// Demo mode (for UI preview without the game running)
// ---------------------------------------------------------------------------
function startDemo() {
  const demoFile = path.join(__dirname, 'demo-frame.json');
  const frame = JSON.parse(fs.readFileSync(demoFile, 'utf8'));
  state.connected = true;
  state.status = 'live';
  state.actionKeys = { couple: 'v_ifcs_vector_decoupling_toggle', cruise: '', gear: 'v_deploy_landing_system', vtol: 'v_vtol_toggle', master_scm: 'v_master_mode_set_scm', master_nav: 'v_master_mode_set_nav', power_master: 'v_power_toggle', power_weapons: 'v_power_toggle_weapons', power_thrusters: 'v_power_toggle_thrusters', power_shields: 'v_power_toggle_shields' };
  let seq = 0;
  setInterval(() => {
    seq++;
    frame.header.sequence = String(seq);
    onFrame(frame);
  }, 50);
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
};

const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'X-MFD-Token, Content-Type',
  'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
  // 17.0.4: allow the Windows exe (https://starbox.local) to reach this bridge over LAN HTTP
  'Access-Control-Allow-Private-Network': 'true',
  'Access-Control-Max-Age': '600',
};
function sendJson(res, obj, code = 200) {
  const body = JSON.stringify(obj);
  res.writeHead(code, Object.assign({ 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' }, CORS_HEADERS));
  res.end(body);
}

function serveStatic(req, res, urlPath) {
  let rel = decodeURIComponent(urlPath.split('?')[0]);
  if (rel === '/' || rel === '') rel = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, rel));
  if (!filePath.startsWith(PUBLIC_DIR)) { res.writeHead(403); res.end('forbidden'); return; }
  fs.readFile(filePath, (err, buf) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': (ext === '.html' || ext === '.webmanifest' || path.basename(filePath) === 'sw.js') ? 'no-cache' : 'public, max-age=300',
      'Access-Control-Allow-Origin': '*',
    });
    res.end(buf);
  });
}

// ---------------------------------------------------------------------------
// App update check (public, read-only): the Android app asks the bridge first so an update can
// be found even on a LAN without internet; the bridge proxies GitHub's latest release.
// ---------------------------------------------------------------------------
const UPDATE_REPO = 'Fuyoo-SC/StarBox';
let updateCache = { at: 0, data: null };
function fetchLatestRelease(cb) {
  const now = Date.now();
  if (updateCache.data && now - updateCache.at < 5 * 60 * 1000) { cb(updateCache.data); return; }
  let done = false;
  const finish = (d) => { if (done) return; done = true; cb(d); };
  // Fallback when api.github.com is unreachable: follow the public releases/latest redirect and
  // read the tag from the final URL (still works on networks where only the API is blocked).
  const fallbackByRedirect = () => {
    if (done) return;
    const u = new URL(`https://github.com/${UPDATE_REPO}/releases/latest`);
    const rq = https.get({
      hostname: u.hostname,
      path: u.pathname,
      headers: { 'User-Agent': 'StarBoxBridge/' + VERSION },
    }, (r) => {
      r.resume();
      const loc = String(r.headers && r.headers.location || '');
      const m = loc.match(/\/releases\/tag\/([^/?#]+)/);
      if (!m) { finish(null); return; }
      const tag = decodeURIComponent(m[1]);
      const latest = tag.replace(/^v/i, '');
      if (!latest) { finish(null); return; }
      const data = {
        ok: true, latest, tag,
        htmlUrl: loc.startsWith('http') ? loc : `https://github.com/${UPDATE_REPO}/releases/tag/${encodeURIComponent(tag)}`,
        apkUrl: `https://github.com/${UPDATE_REPO}/releases/download/${encodeURIComponent(tag)}/StarBox.apk`,
        hapUrl: '', notes: '',
      };
      updateCache = { at: Date.now(), data };
      finish(data);
    });
    rq.setTimeout(6000, () => { try { rq.destroy(); } catch (_) {} finish(null); });
    rq.on('error', () => finish(null));
  };
  // Static manifest mirrors (China-friendly) before trying the GitHub web redirect.
  const manifestUrls = [
    `https://cdn.jsdelivr.net/gh/${UPDATE_REPO}@main/version.json`,
    `https://fastly.jsdelivr.net/gh/${UPDATE_REPO}@main/version.json`,
    `https://gcore.jsdelivr.net/gh/${UPDATE_REPO}@main/version.json`,
    `https://testingcf.jsdelivr.net/gh/${UPDATE_REPO}@main/version.json`,
    `https://raw.githubusercontent.com/${UPDATE_REPO}/main/version.json`,
  ];
  let mi = 0;
  const fallbackByManifest = () => {
    if (done) return;
    if (mi >= manifestUrls.length) { fallbackByRedirect(); return; }
    const mu = manifestUrls[mi++];
    const mr = https.get(mu, { headers: { 'User-Agent': 'StarBoxBridge/' + VERSION } }, (r) => {
      let body = '';
      r.setEncoding('utf8');
      r.on('data', (c) => { body += c; if (body.length > 256 * 1024) { try { mr.destroy(); } catch (_) {} } });
      r.on('end', () => {
        try {
          const j = JSON.parse(body);
          let latest = String(j.version || '').trim().replace(/^v/i, '');
          if (!latest) { fallbackByManifest(); return; }
          const data = {
            ok: true, latest, tag: j.tag || ('v' + latest),
            htmlUrl: j.htmlUrl || `https://github.com/${UPDATE_REPO}/releases/latest`,
            apkUrl: j.apkUrl || '', hapUrl: j.hapUrl || '', notes: String(j.notes || ''),
          };
          updateCache = { at: Date.now(), data };
          finish(data);
        } catch (_) { fallbackByManifest(); }
      });
    });
    mr.setTimeout(4000, () => { try { mr.destroy(); } catch (_) {} fallbackByManifest(); });
    mr.on('error', () => fallbackByManifest());
  };
  const req = https.get({
    hostname: 'api.github.com',
    path: `/repos/${UPDATE_REPO}/releases/latest`,
    headers: { 'User-Agent': 'StarBoxBridge/' + VERSION, 'Accept': 'application/vnd.github+json' },
  }, (r) => {
    let body = '';
    r.setEncoding('utf8');
    r.on('data', (c) => { body += c; if (body.length > 512 * 1024) { try { req.destroy(); } catch (_) {} } });
    r.on('end', () => {
      if (r.statusCode < 200 || r.statusCode >= 300) { fallbackByManifest(); return; }
      try {
        const j = JSON.parse(body);
        const tag = String(j.tag_name || '').trim();
        const latest = tag.replace(/^v/i, '');
        if (!latest) { fallbackByManifest(); return; }
        let apkUrl = '', hapUrl = '';
        for (const a of (j.assets || [])) {
          const nm = String(a.name || '').toLowerCase();
          if (nm === 'starboxv.apk' || nm === 'starbox.apk') apkUrl = a.browser_download_url || '';
          if (nm === 'starboxv.hap' || nm === 'starbox.hap') hapUrl = a.browser_download_url || '';
        }
        const data = {
          ok: true,
          latest,
          tag: tag || ('v' + latest),
          htmlUrl: j.html_url || `https://github.com/${UPDATE_REPO}/releases/latest`,
          apkUrl,
          hapUrl,
          notes: String(j.body || '').slice(0, 2000),
        };
        updateCache = { at: Date.now(), data };
        finish(data);
      } catch (_) { fallbackByManifest(); }
    });
  });
  req.setTimeout(6000, () => { try { req.destroy(); } catch (_) {} fallbackByManifest(); });
  req.on('error', () => fallbackByManifest());
}

const server = http.createServer((req, res) => {
  if (req.method === 'OPTIONS') {
    res.writeHead(204, CORS_HEADERS);
    res.end();
    return;
  }
  const u = new URL(req.url, 'http://localhost');
  const p = u.pathname;

  // Everything that exposes telemetry or can trigger a game action needs the pairing secret.
  // /api/status stays reachable without it, but only returns the discovery stub.
  // /api/hello only answers an HMAC challenge, /api/pair trades the pairing code for the device token.
  // /api/update only proxies the public GitHub release feed (no telemetry, no secrets).
  const authed = authorized(req, u);
  // 17.0.6Beta：远程小队端点只认小队码（在各 handler 内校验 + 每 IP 限流），不开放本机 /api/squad/state 等
  const publicApi = p === '/api/status' || p === '/api/hello' || p === '/api/pair' || p === '/api/update'
    || p.startsWith('/api/squad/remote/');
  if ((p === '/events' || p.startsWith('/api/')) && !publicApi && !authed) {
    sendJson(res, { ok: false, error: 'unauthorized', authRequired: true }, 401);
    return;
  }

  // 语音助手扩展包（可选模块：电脑识别 / 大模型纠错 / 电脑模型管理 / 远端声纹）
  if (p.startsWith('/api/assistant/')) { voiceAssistant.handle(req, res, p, u, sendJson); return; }

  if (p === '/events') {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*',
    });
    res.write('retry: 1000\n\n');
    sseClients.add(res);
    // initial snapshot
    res.write('event: status\ndata: ' + JSON.stringify({ now: Date.now(), status: publicStatus() }) + '\n\n');
    if (state.frame) {
      res.write('event: frame\ndata: ' + JSON.stringify({ now: Date.now(), status: publicStatus(), frame: state.frame }) + '\n\n');
    }
    // 17.0.6Beta：若本机桥接已在小队房间，连接建立时立即补发一次 squad 快照
    {
      const sq = squad.uiRoom();
      if (sq) { try { res.write('event: squad\ndata: ' + JSON.stringify(sq) + '\n\n'); } catch (_) {} }
    }
    // 2 秒状态心跳：让网页/桌面端及时发现桥接已关闭，也避免被 WebView2 的静默 SSE 断线拖住
    const hb = setInterval(() => {
      try { res.write('event: status\ndata: ' + JSON.stringify({ now: Date.now(), status: publicStatus() }) + '\n\n'); } catch (_) {}
    }, 2000);
    req.on('close', () => { clearInterval(hb); sseClients.delete(res); });
    return;
  }

  if (p === '/api/status') { sendJson(res, authed ? publicStatus() : discoveryStatus()); return; }

  // lightweight authenticated probe used by the desktop exe connection page
  if (p === '/api/ping') {
    sendJson(res, { ok: true, mfd: 'starbox', version: VERSION, auth: true, passphraseSource: passphraseSource() });
    return;
  }

  // 按键音效（桥接电脑播放）：{kind:1..4预置 / 5自定义, volume:0..100, data?:base64, name?:文件扩展名}
  if (p === '/api/key-sound' && req.method === 'POST') {
    readJsonBody(req, res, 16 * 1024 * 1024, (j) => {
      const kind = Math.max(0, Math.min(5, parseInt(j.kind, 10) || 0));
      const volume = Math.max(0, Math.min(100, parseInt(j.volume, 10) || 0));
      if (kind <= 0 || volume <= 0) { sendJson(res, { ok: true, skipped: true }); return; }
      const msg = { kind, volume };
      if (kind === 5 && typeof j.data === 'string' && j.data.length > 0) {
        msg.data = j.data;
        const nm = String(j.name || 'custom');
        const ext = (nm.match(/\.([A-Za-z0-9]{1,8})$/g) || [])[0] || '';
        msg.ext = ext;
      }
      sendKeySoundToBridge(msg);
      sendJson(res, { ok: true });
    });
    return;
  }

  if (p === '/api/update') {
    fetchLatestRelease((data) => {
      if (data && data.ok) sendJson(res, data);
      else sendJson(res, { ok: false, error: 'update source unreachable' });
    });
    return;
  }

  // Challenge-response: a phone proves a candidate address is this bridge by checking the HMAC
  // of a fresh nonce — no secret is sent. Only the real bridge knows the 128-bit device token.
  if (p === '/api/hello') {
    const nonce = u.searchParams.get('nonce') || '';
    if (!/^[A-Za-z0-9_-]{8,64}$/.test(nonce)) { sendJson(res, { ok: false, error: 'bad nonce' }, 400); return; }
    sendJson(res, { mfd: 'starbox', version: VERSION, proof: helloProof(nonce) });
    return;
  }

  // Trade the six-digit pairing code for the long-lived device token (throttled per IP).
  if (p === '/api/pair' && req.method === 'POST') {
    const ip = (req.socket && req.socket.remoteAddress) || '?';
    if (pairBlocked(ip)) { sendJson(res, { ok: false, error: 'too many attempts' }, 429); return; }
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 512) req.destroy(); });
    req.on('end', () => {
      let code = '';
      try { code = String(JSON.parse(body || '{}').code || '').trim(); } catch (_) {}
      if (tokenEquals(code, PAIRING_CODE)) {
        pairFailures.delete(ip);
        sendJson(res, { ok: true, token: DEVICE_TOKEN });
      } else {
        notePairFailure(ip);
        sendJson(res, { ok: false, error: 'bad pairing code' }, 401);
      }
    });
    return;
  }

  // native Android app download (phone browser: http://<PC-IP>:8787/app.apk or /StarBoxV.apk)
  // Served straight from the project root, where build.ps1 leaves the signed StarBoxV.apk. In the
  // release zip layout app/ lives one level deeper (StarBoxV/core/app) with StarBoxV.apk at the
  // top of the extracted folder (StarBoxV/StarBoxV.apk), so check both parents.
  if (p === '/app.apk' || p === '/StarBoxV.apk' || p === '/StarBox.apk') {
    const apk = [path.join(__dirname, '..', 'StarBoxV.apk'), path.join(__dirname, '..', '..', 'StarBoxV.apk'),
      path.join(__dirname, '..', 'StarBox.apk'), path.join(__dirname, '..', '..', 'StarBox.apk')]
      .find((f) => fs.existsSync(f)) || path.join(__dirname, '..', 'StarBoxV.apk');
    fs.readFile(apk, (err, buf) => {
      if (err) { res.writeHead(404); res.end('apk not built yet'); return; }
      res.writeHead(200, {
        'Content-Type': 'application/vnd.android.package-archive',
        'Content-Length': buf.length,
        'Content-Disposition': 'attachment; filename="StarBoxV.apk"',
        'Cache-Control': 'no-cache',
      });
      res.end(buf);
    });
    return;
  }

  // -------------------------------------------------------------------------
  // 星声语音播报（VerseCopilot 内核）—— 与星盒共用这一个桥接和同一套配对令牌
  // -------------------------------------------------------------------------
  if (p === '/api/voice/state' && req.method === 'GET') {
    voice.getState().then((r) => sendJson(res, r, 200));
    return;
  }
  if (p === '/api/voice/settings' && req.method === 'POST') {
    readJsonBody(req, res, 16384, (j) => {
      const payload = {};
      for (const k of ['mute', 'volume', 'voice_id', 'voice_fx', 'voice_rate', 'sfx_enabled', 'preset', 'language', 'alert_frequency', 'cooldown_seconds', 'shield_critical_pct', 'hydrogen_fuel_low_pct', 'quantum_fuel_low_pct', 'thirst_low_pct', 'hunger_low_pct', 'countermeasure_low_count', 'squad_alerts']) {
        if (Object.prototype.hasOwnProperty.call(j, k)) payload[k] = j[k];
      }
      if (payload.preset && Object.keys(payload).length === 1) {
        voice.call('preset', { preset: payload.preset }).then((r) => sendJson(res, r, 200));
        return;
      }
      delete payload.preset;
      voice.call('settings', payload).then((r) => sendJson(res, r, 200));
    });
    return;
  }
  if (p === '/api/voice/toggle' && req.method === 'POST') {
    readJsonBody(req, res, 8192, (j) => {
      const key = String(j.key || '').trim();
      if (!key) { sendJson(res, { ok: false, error: 'missing key' }, 400); return; }
      voice.call('toggle', { key, value: !!j.value }).then((r) => sendJson(res, r, 200));
    });
    return;
  }
  if (p === '/api/voice/preset' && req.method === 'POST') {
    readJsonBody(req, res, 4096, (j) => {
      voice.call('preset', { preset: String(j.preset || '').trim() }).then((r) => sendJson(res, r, 200));
    });
    return;
  }
  if (p === '/api/voice/ai' && req.method === 'POST') {
    readJsonBody(req, res, 16384, (j) => {
      const args = {
        clear: !!j.clear,
        test: j.test !== false,
      };
      if (typeof j.api_key === 'string') args.api_key = j.api_key;
      if (typeof j.base_url === 'string') args.base_url = j.base_url;
      if (typeof j.model === 'string') args.model = j.model;
      voice.call('ai', args, 26000).then((r) => sendJson(res, r, 200));
    });
    return;
  }
  if (p === '/api/voice/test' && req.method === 'POST') {
    readJsonBody(req, res, 4096, (j) => {
      const text = String(j.text || '').slice(0, 240);
      voice.call('test', text ? { text } : {}, 18000).then((r) => sendJson(res, r, 200));
    });
    return;
  }
  if (p === '/api/voice/restart' && req.method === 'POST') {
    voice.call('restart', {}, 22000).then((r) => sendJson(res, r, 200));
    return;
  }
  if (p === '/api/voice/autoland' && req.method === 'POST') {
    readJsonBody(req, res, 4096, (j) => {
      voice.call('autoland', { action: String(j.action || 'start') }, 12000).then((r) => sendJson(res, r, 200));
    });
    return;
  }
  // 17.0.6Beta 小队语音：按住说话（PTT，走本机电脑麦克风；不监听任何全局热键）与通用播报（走 SpeechQueue）
  if (p === '/api/voice/ptt' && req.method === 'POST') {
    readJsonBody(req, res, 4096, (j) => {
      const action = String(j.action || '').trim().toLowerCase();
      let run;
      if (action === 'press') {
        // v2：语音识别长按期间挂起对讲机采集（release 后恢复）
        try { squad.setVoicePttBusy(true); } catch (_) {}
        run = voice.pttPress();
      } else if (action === 'release') {
        try { squad.setVoicePttBusy(false); } catch (_) {}
        run = voice.pttRelease();
      } else run = Promise.resolve({ ok: false, status: 'unavailable', message: 'action 只能是 press 或 release' });
      run.then((r) => {
        // 按住失败（无麦克风等）时立即恢复对讲机，避免一直挂起
        if (action === 'press' && !(r && r.status === 'listening')) { try { squad.setVoicePttBusy(false); } catch (_) {} }
        sendJson(res, r, 200);
      }).catch((e) => {
        if (action === 'press') { try { squad.setVoicePttBusy(false); } catch (_) {} }
        sendJson(res, { ok: false, status: 'unavailable', message: String((e && e.message) || e) }, 200);
      });
    });
    return;
  }
  if (p === '/api/voice/speak' && req.method === 'POST') {
    readJsonBody(req, res, 8192, (j) => {
      const text = String(j.text || '').trim().slice(0, 300);
      if (!text) { sendJson(res, { ok: false, message: '缺少播报文本' }, 200); return; }
      voice.speak(text, { ttl: j.ttl, priority: j.priority })
        .then((r) => sendJson(res, r, 200))
        .catch((e) => sendJson(res, { ok: false, message: String((e && e.message) || e) }, 200));
    });
    return;
  }

  // -------------------------------------------------------------------------
  // 17.0.6Beta 小队远程信息共享 · 本机控制 API（已走上方 authorized() 鉴权）
  // -------------------------------------------------------------------------
  if (p === '/api/squad/state' && req.method === 'GET') {
    // v2：语音内核就绪时同步拉一次对讲机最新状态（计数/available/message 保持实时，合并并发、超时 900ms）；
    // 未就绪时仅异步触发一次探测，不阻塞本响应（就绪后 available 变 true）。
    if (voice && typeof voice.refreshRadio === 'function' && voice.ready) {
      voice.refreshRadio(900).then(() => sendJson(res, squad.getState())).catch(() => sendJson(res, squad.getState()));
    } else {
      if (voice && typeof voice.probeRadio === 'function') { try { voice.probeRadio(); } catch (_) {} }
      sendJson(res, squad.getState());
    }
    return;
  }
  // v2 对讲机本机配置（需设备 token；不在公网白名单，绝不经 /api/squad/remote/* 暴露）
  if (p === '/api/squad/radio' && req.method === 'POST') {
    readStrictJson(req, res, 4096, (j) => {
      squad.setRadio(j)
        .then((r) => sendJson(res, r, 200))
        .catch((e) => sendJson(res, { ok: false, error: 'internal', message: String((e && e.message) || e), radio: squad.radioState() }, 500));
    });
    return;
  }
  // v4：自动识别并枚举桥接电脑的麦克风 / 扬声器设备（?force=1 绕过 8 秒缓存）
  if (p === '/api/squad/audio/devices' && req.method === 'GET') {
    const force = /[?&]force=1/.test(String(req.url || ''));
    squad.audioDevices(force)
      .then((r) => sendJson(res, r, 200))
      .catch((e) => sendJson(res, { ok: false, devices: [], message: String((e && e.message) || e) }, 500));
    return;
  }
  if (p === '/api/squad/invite' && req.method === 'GET') {
    sendJson(res, squad.getInvite());
    return;
  }
  if (p === '/api/squad/create' && req.method === 'POST') {
    readStrictJson(req, res, 16384, (j) => {
      squad.create(j)
        .then((r) => sendJson(res, r, 200))
        .catch((e) => sendJson(res, { ok: false, error: 'internal', hint: String((e && e.message) || e) }, 500));
    });
    return;
  }
  if (p === '/api/squad/join' && req.method === 'POST') {
    readStrictJson(req, res, 16384, (j) => {
      squad.join(j)
        .then((r) => sendJson(res, r, 200))
        .catch((e) => sendJson(res, { ok: false, error: 'internal', hint: String((e && e.message) || e) }, 500));
    });
    return;
  }
  if (p === '/api/squad/leave' && req.method === 'POST') {
    readStrictJson(req, res, 4096, () => { sendJson(res, squad.leave(), 200); });
    return;
  }
  if (p === '/api/squad/rotate' && req.method === 'POST') {
    readStrictJson(req, res, 4096, () => { sendJson(res, squad.rotate(), 200); });
    return;
  }
  if (p === '/api/squad/kick' && req.method === 'POST') {
    readStrictJson(req, res, 4096, (j) => { sendJson(res, squad.kick(j), 200); });
    return;
  }
  if (p === '/api/squad/config' && req.method === 'POST') {
    readStrictJson(req, res, 4096, (j) => { sendJson(res, squad.config(j), 200); });
    return;
  }
  if (p === '/api/squad/relay' && req.method === 'POST') {
    readStrictJson(req, res, 4096, (j) => {
      squad.setRelay(j)
        .then((r) => sendJson(res, r, 200))
        .catch((e) => sendJson(res, { ok: false, error: 'internal', hint: String((e && e.message) || e) }, 500));
    });
    return;
  }

  // 小队远程 LAN 端点（供其他桥接调用；不走设备 token，内部校验小队码 + 每 IP 限流）
  if (p.startsWith('/api/squad/remote/')) {
    const rip = (req.socket && req.socket.remoteAddress) || '';
    if (p === '/api/squad/remote/hello' && req.method === 'POST') {
      readStrictJson(req, res, 16384, (j) => { const r = squad.remoteHello(j, rip); sendJson(res, r.body, r.status); });
      return;
    }
    if (p === '/api/squad/remote/summary' && req.method === 'POST') {
      readStrictJson(req, res, 16384, (j) => { const r = squad.remoteSummary(j, rip); sendJson(res, r.body, r.status); });
      return;
    }
    if (p === '/api/squad/remote/events' && req.method === 'GET') {
      squad.remoteEvents(req, res, {
        roomId: u.searchParams.get('roomId') || '',
        memberId: u.searchParams.get('memberId') || '',
        code: u.searchParams.get('code') || '',
      }, rip);
      return;
    }
    if (p === '/api/squad/remote/leave' && req.method === 'POST') {
      readStrictJson(req, res, 8192, (j) => { const r = squad.remoteLeave(j, rip); sendJson(res, r.body, r.status); });
      return;
    }
    // v2 对讲机：成员 → 房主音频帧（小队码鉴权、8KB 以内、沿用错码限流；房主只做星型转发）
    if (p === '/api/squad/remote/audio' && req.method === 'POST') {
      readStrictJson(req, res, 4096, (j) => { const r = squad.remoteAudio(j, rip); sendJson(res, r.body, r.status); });
      return;
    }
    sendJson(res, { ok: false, error: 'not_found' }, 404);
    return;
  }

  if (p === '/api/ship-info') {
    const m = findShip(u.searchParams.get('cls') || '', u.searchParams.get('name') || '');
    sendJson(res, m ? Object.assign({ ok: true }, m) : { ok: false });
    return;
  }

  if (p === '/api/ship-image') {
    const cls = u.searchParams.get('cls') || '';
    const name = u.searchParams.get('name') || '';
    if (!cls && !name) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end('{"ok":false,"error":"missing cls"}'); return; }
    const m = findShip(cls, name);
    if (!m) { res.writeHead(404, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: 'ship not found' })); return; }
    fetchShipImage(m).then((got) => {
      if (!got) { res.writeHead(502, { 'Content-Type': 'application/json' }); res.end(JSON.stringify({ ok: false, error: 'image fetch failed', id: m.id })); return; }
      fs.readFile(got.file, (err, buf) => {
        if (err) { res.writeHead(500); res.end('read error'); return; }
        res.writeHead(200, { 'Content-Type': got.type, 'Content-Length': buf.length, 'Cache-Control': 'public, max-age=86400', 'X-Ship-Id': m.id });
        res.end(buf);
      });
    });
    return;
  }

  if (p === '/api/actions' && req.method === 'GET') {
    // ?fresh=1: the caller knows the seat / turret context just changed — do not serve the cache
    const force = u.searchParams.get('fresh') === '1';
    const fresh = !force && state.actions.length > 0 && Date.now() - state.actionsFetchedAt < 45000;
    if (fresh) { sendJson(res, { ok: true, keys: state.actionKeys, actions: state.actions, fetchedAt: state.actionsFetchedAt }); return; }
    refreshActions((err) => {
      if (err) { sendJson(res, { ok: false, error: String(err.details || err.message), keys: state.actionKeys, actions: state.actions }, 200); return; }
      sendJson(res, { ok: true, keys: state.actionKeys, actions: state.actions, fetchedAt: state.actionsFetchedAt });
    });
    return;
  }

  // Telemetry interface: switch the passphrase (and optionally the telemetry endpoint) this bridge
  // uses to talk to the game, then reconnect. Lets one phone drive another player's own game.
  if (p === '/api/session' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 4096) req.destroy(); });
    req.on('end', () => {
      let j = {};
      try { j = JSON.parse(body || '{}'); } catch (_) {}
      if (typeof j.passphrase === 'string') passphraseOverride = j.passphrase.trim() || null;
      if (typeof j.endpoint === 'string') endpointOverride = j.endpoint.trim() || null;
      if (streamCall) { const c = streamCall; streamCall = null; try { c.cancel(); } catch (_) {} }
      if (reconnectTimer) { clearTimeout(reconnectTimer); reconnectTimer = null; }
      state.connected = false;
      state.frameTimes = [];
      state.hz = 0;
      state.status = 'connecting';
      state.lastError = '';
      state.actions = [];
      state.actionsFetchedAt = 0;
      pushStatus();
      if (!DEMO) {
        connectStream();
        refreshActions(() => pushStatus());
        // 让星声引擎跟随新的遥测口令 / 地址
        setTimeout(() => { voice.relink().catch(() => {}); }, 60);
      }
      sendJson(res, { ok: true, passphraseSource: passphraseSource(), endpoint: gameEndpoint() }, 200);
    });
    return;
  }

  if (p === '/api/trigger' && req.method === 'POST') {
    let body = '';
    req.on('data', (c) => { body += c; if (body.length > 4096) req.destroy(); });
    req.on('end', () => {
      let j = {};
      try { j = JSON.parse(body || '{}'); } catch (_) {}
      const key = j.key || '';
      const actionName = j.action || state.actionKeys[key] || '';
      if (!actionName) { sendJson(res, { ok: false, error: 'no matching action available' }, 200); return; }
      // Keyboard-simulation actions were removed from StarBox. Reject them at
      // the bridge boundary too, not just in the UI.
      const retired = new Set([
        'autoland', 'autoland_hotkey', 'power_pips_hotkeys',
        'shields_inc', 'shields_max', 'thrusters_inc', 'thrusters_max',
        'weapons_inc', 'weapons_max', 'reset_balance',
      ]);
      if (retired.has(String(actionName).trim().toLowerCase())) {
        sendJson(res, { ok: false, error: 'action_unavailable_no_key_simulation', action: actionName }, 403);
        return;
      }
      triggerAction(actionName, j.holdMs || 0, (err, r) => {
        if (err) { sendJson(res, { ok: false, error: String(err.details || err.message), action: actionName }, 200); return; }
        sendJson(res, { ok: r.status === 'TRIGGER_GAME_ACTION_STATUS_OK', action: actionName, status: r.status, message: r.message });
      });
    });
    return;
  }

  // 浏览器会绕过页面里的 <link rel="icon"> 直接请求根路径 /favicon.ico：明确返回星盒星标并禁用缓存
  if (p === '/favicon.ico') {
    fs.readFile(path.join(PUBLIC_DIR, 'icons', 'favicon.ico'), (err, buf) => {
      if (err) { res.writeHead(404); res.end('not found'); return; }
      res.writeHead(200, { 'Content-Type': 'image/x-icon', 'Cache-Control': 'no-cache, no-store, must-revalidate', 'Access-Control-Allow-Origin': '*' });
      res.end(buf);
    });
    return;
  }

  serveStatic(req, res, p);
});

// ---------------------------------------------------------------------------
// Boot
// ---------------------------------------------------------------------------
function printPairingBanner() {
  console.log('');
  console.log('  ==================================================');
  console.log('');
  console.log(`        配对码 PAIRING CODE :   ${PAIRING_CODE}`);
  console.log('');
  console.log('     手机右上角「游戏连接」填入这 6 位数字（重启不变）');
  console.log('');
  console.log('  ==================================================');
  console.log('');
}
loadActionsCache();
loadShipIndex();
if (DEMO) startDemo();
// 17.0.6Beta 自建小队中继：SB_SQUAD_RELAY=1 或 --squad-relay（只按 room+id 转发密文，不持有会话密钥）
if (process.argv.includes('--squad-relay') || process.env.SB_SQUAD_RELAY === '1') {
  squad.startRelayServer().then((r) => {
    if (r && r.ok) console.log(`[squad-relay] 中继模式已启动（UDP ${r.port}）`);
    else console.log(`[squad-relay] 中继模式未启动：${(r && r.error) || 'unknown'}`);
  }).catch((e) => console.log(`[squad-relay] 中继模式启动失败：${e.message}`));
}
server.on('error', (err) => {
  if (err && err.code === 'EADDRINUSE') {
    console.log('');
    console.log(`[sc-mfd] 端口 ${PORT} 已被占用 —— 另一个桥接服务已经在运行，无需重复启动。`);
    console.log('[sc-mfd] 请直接使用已运行的那个窗口 / 关闭本窗口即可；配对码如下：');
    printPairingBanner();
    process.exit(0);
  }
  console.error('[sc-mfd] server error:', err);
  process.exit(1);
});
// v4：进小队页自动建房 / 自动邀请 / P2P 打洞都需要放行 Windows 防火墙 —— 由星盒自动完成（有管理员权限时生效，失败静默忽略）
let _squadFwTried = false;
function ensureSquadFirewall() {
  if (_squadFwTried || process.platform !== 'win32' || DEMO) return;
  _squadFwTried = true;
  try {
    const udpPort = Number(process.env.SQUAD_UDP_PORT || 8788) || 8788;
    const rules = [
      ['StarBox Squad LAN', `protocol=TCP localport=${PORT}`],
      ['StarBox Squad P2P', `protocol=UDP localport=${udpPort}`],
    ];
    for (const [name, spec] of rules) {
      try {
        const p = require('child_process').spawn('netsh',
          ['advfirewall', 'firewall', 'add', 'rule', `name=${name}`, 'dir=in', 'action=allow', spec, 'profile=any', 'enable=yes'],
          { windowsHide: true, stdio: 'ignore' });
        p.on('error', () => {});
      } catch (_) {}
    }
  } catch (_) {}
}

server.listen(PORT, '0.0.0.0', () => {
  console.log(`[sc-mfd] v${VERSION} listening on http://0.0.0.0:${PORT}  (${DEMO ? 'DEMO' : 'LIVE bridge → ' + GAME_ENDPOINT})`);
  ensureSquadFirewall();
  for (const u of lanUrls()) console.log(`[sc-mfd] LAN: ${u.url}  (${u.name})`);
  printPairingBanner();
  if (!DEMO) {
    const profiles = profile.refreshProfiles();
    if (profiles.length) console.log(`[sc-mfd] 游戏配置: ${profiles[0]}`);
    if (!getPassphrase()) {
      if (profiles.length) {
        console.log('[sc-mfd] 提示：已找到游戏配置，但里面还没有遥测口令。');
        console.log('[sc-mfd]       请在游戏设置里打开 Game Telemetry；保存后本窗口会自动读取，无需重启或改配置。');
      } else {
        console.log('[sc-mfd] 提示：没找到游戏配置文件 (attributes.xml)，暂时也没有遥测口令。');
        console.log('[sc-mfd]       请在游戏设置里打开 Game Telemetry（保存后会自动识别，无需重启）；');
        console.log('[sc-mfd]       若游戏装在非常规目录，可设 SC_ATTRIBUTES=<attributes.xml 完整路径> 手动指定。');
      }
    }
  }
  console.log('[sc-mfd] 非官方工具 · 与 RSI / CIG 无关 · Unofficial fan tool, not affiliated with RSI or CIG');
  console.log('');
  if (!DEMO) {
    connectStream();
    // 星声引擎随后台桥接一起预热，不阻塞手机连接；状态通过 /api/voice/state 查询
    voice.ensureReadyAndConnected()
      .then(() => voice.getState())
      .then((vs) => {
        const eng = vs && vs.engine ? vs.engine : {};
        if (eng.ready) console.log(`[starvoice] 语音引擎已就绪 (${eng.python === 'bundled' ? '内置 Python' : '系统 Python'}, pid ${eng.pid || '?'})`);
        else console.log(`[starvoice] 语音引擎暂不可用: ${eng.error || 'unknown'}`);
      })
      .catch((e) => console.log(`[starvoice] 语音引擎启动失败: ${e.message}`));
    // keep the triggerable action list fresh while connected
    setInterval(() => {
      if (state.connected && Date.now() - state.actionsFetchedAt > 30000) refreshActions();
    }, 5000);
    // report stale/offline status periodically
    setInterval(() => {
      if (state.status === 'live' && Date.now() - state.frameReceivedAt > 3000) { state.status = 'stale'; pushStatus(); }
    }, 1500);
  }
});

function shutdownVoice() {
  try { squad.shutdown(); } catch (_) {}
  try { voiceAssistant.shutdown(); } catch (_) {}
  try { voice.shutdown(); } catch (_) {}
}
process.on('SIGINT', () => { shutdownVoice(); setTimeout(() => process.exit(0), 200); });
process.on('SIGTERM', () => { shutdownVoice(); setTimeout(() => process.exit(0), 200); });
process.on('exit', shutdownVoice);