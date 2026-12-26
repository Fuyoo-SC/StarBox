'use strict';
/*
 * StarBox 17.0.6Beta 小队 · 房间状态机（房主聚合 / 成员上报 / 事件限频 / LAN+UDP 统一分发）
 * ---------------------------------------------------------------------------
 * 一个桥接进程里只有一个 RoomManager：
 *   - host：聚合所有成员的 MemberSummary，派生状态与事件，广播同一份 RoomSnapshot（LAN SSE + UDP）。
 *   - member：只连房主（LAN HTTP 或 UDP P2P/中继），上报本机 2Hz 摘要，接收 room / event。
 *   - 本地 UI 永远只连本机桥接：状态经主 /events 的 `event: squad` / `event: squad_event` 下发。
 * 协议见 docs/squad-protocol.md（字段/路径/事件名冻结）。
 */
const S = require('./squad-state');
const C = require('./squad-crypto');
const Summary = require('./squad-summary');
const { UdpHost, UdpMember, RelayServer } = require('./squad-udp');
const { LanLink } = require('./squad-link-lan');
const { CloudLink, cloudEnabledByEnv } = require('./squad-cloud');

const REMOTE_FAIL_WINDOW_MS = 60000;
const REMOTE_FAIL_MAX = 10;
const REMOTE_LOCK_MS = 60000;
const HEARTBEAT_MS = 500;
const STALE_MS = 4000;
const OFFLINE_MS = 12000;
const INVITE_TTL_MS = 6 * 3600 * 1000;
// 17.0.6Beta（v3）：取消小队人数上限。0 = 无上限，RoomSnapshot.maxMembers 输出 0；
// POST /api/squad/create|config 的 maxMembers 入参忽略，不再因人数拒绝加入（无 room_full / 无淘汰离线成员）。
const MAX_MEMBERS = 0;
const SUMMARY_MAX_BYTES = 8192;

const EVENT_MIN_GAP = {
  'member.downed': 5000,
  'member.dead': 5000,
  'member.respawn': 5000,
  'member.low_hull': 30000,
  'member.shield_break': 30000,
  'member.quantum_interrupt': 5000,
  'member.online': 5000,
  'member.offline': 5000,
};

function normIp(ip) {
  return String(ip || '').replace(/^::ffff:/, '');
}

function sigOfSummary(s) {
  return JSON.stringify({
    n: s.name, l: s.locomotion, loc: s.location, sh: s.ship, vi: s.vitals, d: s.downed, x: s.dead,
    mo: s.micOn !== false, sp: s.speakerOn !== false,
  });
}

/** 事件判定用成员快照：含 ship.mode 与完整 ship.quantum（state/dest/etaSeconds），供 NAV 门控与量子跃迁中断判定。 */
function shipSnapOf(sh) {
  if (!sh || typeof sh !== 'object') return null;
  let quantum = null;
  if (sh.quantum && typeof sh.quantum === 'object') {
    const eta = sh.quantum.etaSeconds;
    quantum = {
      state: sh.quantum.state || '',
      dest: sh.quantum.dest || '',
      etaSeconds: typeof eta === 'number' && Number.isFinite(eta) ? eta : null,
    };
  }
  return { health: sh.health, shield: sh.shield, mode: sh.mode || '', quantum };
}

function stateSnap(m) {
  return {
    downed: !!m.downed,
    dead: !!m.dead,
    ship: shipSnapOf(m.ship),
    vitals: m.vitals ? { health: m.vitals.health } : null,
  };
}

function publicMember(m) {
  return {
    id: m.id,
    name: m.name,
    role: m.role,
    online: !!m.online,
    stale: !!m.stale,
    transport: m.transport,
    latencyMs: Math.max(0, Math.round(Number(m.latencyMs) || 0)),
    updatedAt: m.updatedAt || 0,
    state: m.state || 'offline',
    ship: m.ship || null,
    vitals: m.vitals || null,
    downed: !!m.downed,
    dead: !!m.dead,
    locomotion: m.locomotion || '',
    location: m.location || '',
    micOn: m.micOn !== false,
    speakerOn: m.speakerOn !== false,
  };
}

// ---------------------------------------------------------------------------
// v2 对讲机：音频帧校验（PCM s16le 单声道 8000Hz，20ms = 320 字节 → base64 432 字符）
// ---------------------------------------------------------------------------
const PCM_B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
function isValidPcmB64(pcm) {
  if (typeof pcm !== 'string' || pcm.length < 8 || pcm.length > 700) return false;
  if (!PCM_B64_RE.test(pcm)) return false;
  let buf;
  try { buf = Buffer.from(pcm, 'base64'); } catch (_) { return false; }
  if (buf.length < 64 || buf.length > 480 || (buf.length % 2) !== 0) return false;
  // 必须是规范 base64（不接受夹带/空白/非规范填充）
  if (buf.toString('base64') !== pcm) return false;
  return true;
}

function createSquad(deps = {}) {
  const log = deps.log || ((...a) => console.log(...a));
  const version = String(deps.version || '');
  const broadcastToUi = deps.broadcastSquad || (() => {});
  const broadcastUiEvent = deps.broadcastSquadEvent || (() => {});
  // v2 对讲机：语音引擎（worker）钩子。默认无引擎：available=false + 可读 message，其余功能不受影响。
  const radioGet = typeof deps.radioGet === 'function' ? deps.radioGet : (() => ({
    available: false, captureOk: false, playbackOk: false, message: '语音引擎尚未接入，对讲机不可用',
    txFrames: 0, txBytes: 0, rxFrames: 0, rxBytes: 0, dropFrames: 0,
  }));
  const radioSet = typeof deps.radioSet === 'function' ? deps.radioSet : (async () => ({ ok: false, message: '语音引擎尚未接入' }));
  const radioPlay = typeof deps.radioPlay === 'function' ? deps.radioPlay : (() => false);
  // v4：枚举系统音频设备（麦克风/扬声器），供设备选择菜单使用
  const radioDevices = typeof deps.radioDevices === 'function' ? deps.radioDevices : (async () => ({ ok: false, devices: [], message: '语音引擎尚未接入' }));
  const httpPort = Number(deps.httpPort) || 8787;

  // -------------------------------------------------------------------------
  // 状态
  // -------------------------------------------------------------------------
  const st = {
    role: null,                 // 'host' | 'member' | null
    roomId: '',
    roomName: '',
    maxMembers: MAX_MEMBERS,
    code: '',
    hostId: '',
    memberId: '',
    hostKey: null,              // host 房间 X25519 密钥对
    hostPubB64: '',
    invite: null,
    inviteExp: 0,
    stunEp: '',
    relayAddr: '',
    relayFromEnv: S.cleanRelay(process.env.SB_SQUAD_RELAY_ADDR || ''),
    transport: '',
    members: new Map(),         // host: memberId -> record
    seq: 0,
    lastRoom: null,             // 最近一次广播的 RoomSnapshot（不含 selfId）
    lastBroadcastAt: 0,
    dirty: false,
    error: '',
    errorHint: '',
    joining: false,
    lastRoomAt: 0,
    udpPort: 0,
  };

  let collector = null;
  let udpHost = null;
  let udpMember = null;
  let relayServer = null;
  let link = null;             // member 的 LAN 链路
  let remoteClients = new Set();
  let remoteFails = new Map();
  let timers = { hb: null, tick: null, pump: null, flush: null };
  let pumpState = { lastSendAt: 0, lastSelfAt: 0, lastSig: '', rev: 0, seq: 0 };
  let memberSendFails = 0;

  // ---- v2 对讲机状态（本地配置持久化在 .squad-radio.json）----
  let radio = S.loadRadio();          // { mode:'off'|'vox'|'ptt', micOn, speakerOn, micVolume, speakerVolume }
  let radioPttHeld = false;           // ptt 模式按住中
  let voicePttBusy = false;           // /api/voice/ptt 语音识别长按中（挂起对讲机采集）
  let radioAudioSeq = 0;
  let radioSyncTimer = null;
  let radioSyncing = false;
  let radioSyncAgain = false;

  const udpPortEnv = (() => {
    const raw = process.env.SQUAD_UDP_PORT;
    if (raw === undefined || raw === '') return 8788;
    const n = Number(raw);
    return Number.isInteger(n) && n >= 0 && n < 65536 ? n : 8788;
  })();

  function identity() { return S.loadIdentity(); }
  function myId() { return st.role === 'host' ? identity().hostId : identity().memberId; }
  function selfName(fallback) {
    return S.cleanText(identity().alias, 24) || fallback || ('队员-' + (identity().memberId || '').slice(-4));
  }

  // -------------------------------------------------------------------------
  // v2 对讲机：状态派生 / 配置 API / 音频转发（房主星型：发送者 → 房主 → 其余在线成员）
  // -------------------------------------------------------------------------
  function radioActive() { return !!st.role && radio.mode !== 'off'; }

  function radioTransmitting() {
    if (!st.role || voicePttBusy || radio.mode === 'off') return false;
    if (!(radio.micVolume > 0)) return false;
    const rs = radioGet() || {};
    if (!rs.available) return false;
    if (radio.mode === 'vox') return !!radio.micOn;
    return !!radioPttHeld;
  }

  function radioPlaying() { return !!st.role && radio.mode !== 'off' && !!radio.speakerOn; }

  /** GET /api/squad/state 的 radio 对象（契约字段 + 少量后端附加统计字段，Web/Android 可忽略） */
  function radioState() {
    const rs = radioGet() || {};
    const avail = !!rs.available;
    return {
      mode: radio.mode,
      micOn: !!radio.micOn,
      speakerOn: !!radio.speakerOn,
      micVolume: radio.micVolume,
      speakerVolume: radio.speakerVolume,
      micDevice: radio.micDevice || '',
      speakerDevice: radio.speakerDevice || '',
      micDeviceName: String(rs.micDeviceName || ''),
      speakerDeviceName: String(rs.speakerDeviceName || ''),
      available: avail,
      active: radioActive(),
      transmitting: radioTransmitting(),
      message: avail ? String(rs.message || '') : String(rs.message || '对讲机音频引擎不可用'),
      // ---- 可选附加字段（v2 后端扩展，只增不改）----
      captureOk: !!rs.captureOk,
      playbackOk: !!rs.playbackOk,
      suspended: !!voicePttBusy,
      txFrames: Number(rs.txFrames) || 0,
      rxFrames: Number(rs.rxFrames) || 0,
      txBytes: Number(rs.txBytes) || 0,
      rxBytes: Number(rs.rxBytes) || 0,
      dropFrames: Number(rs.dropFrames) || 0,
      txFirstHex: String(rs.txFirstHex || ''),
      rxFirstHex: String(rs.rxFirstHex || ''),
    };
  }

  function scheduleRadioSync() {
    if (radioSyncTimer) return;
    radioSyncTimer = setTimeout(() => {
      radioSyncTimer = null;
      doRadioSync();
    }, 30);
    if (radioSyncTimer.unref) radioSyncTimer.unref();
  }

  /** 把「是否采集 / 音量」同步给语音 worker 的音频模块（coalesce 并发调用）。 */
  async function doRadioSync() {
    if (radioSyncing) { radioSyncAgain = true; return; }
    radioSyncing = true;
    try {
      await radioSet({
        capture: radioTransmitting(), micVolume: radio.micVolume, speakerVolume: radio.speakerVolume,
        micDevice: radio.micDevice || '', speakerDevice: radio.speakerDevice || '',
      });
    } catch (_) {}
    radioSyncing = false;
    if (radioSyncAgain) { radioSyncAgain = false; scheduleRadioSync(); }
  }

  function radioBad(message) {
    return { ok: false, error: 'bad_request', message: String(message || '请求参数不正确'), radio: radioState() };
  }

  /** POST /api/squad/radio：局部更新 mode / micOn / speakerOn / micVolume / speakerVolume / ptt */
  async function setRadio(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return radioBad('请求体必须是 JSON 对象');
    const next = Object.assign({}, radio);
    const has = (k) => Object.prototype.hasOwnProperty.call(body, k);
    if (has('mode')) {
      if (typeof body.mode !== 'string' || !S.RADIO_MODES.includes(body.mode)) return radioBad('mode 只能是 off / vox / ptt');
      next.mode = body.mode;
    }
    if (has('micOn')) {
      if (typeof body.micOn !== 'boolean') return radioBad('micOn 必须是布尔值');
      next.micOn = body.micOn;
    }
    if (has('speakerOn')) {
      if (typeof body.speakerOn !== 'boolean') return radioBad('speakerOn 必须是布尔值');
      next.speakerOn = body.speakerOn;
    }
    for (const [k, label] of [['micVolume', '麦克风音量'], ['speakerVolume', '扬声器音量']]) {
      if (!has(k)) continue;
      const v = body[k];
      if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || v > 200) return radioBad(`${k}（${label}）必须是 0~200 的数字`);
      next[k] = Math.round(v);
    }
    // v4：麦克风 / 扬声器设备选择（'' 或 'auto' = 跟随系统默认）
    for (const [k, label] of [['micDevice', '麦克风设备'], ['speakerDevice', '扬声器设备']]) {
      if (!has(k)) continue;
      const v = body[k];
      if (v !== null && v !== undefined && typeof v !== 'string' && typeof v !== 'number') return radioBad(`${k}（${label}）必须是设备编号字符串`);
      next[k] = S.cleanRadioDevice(v);
    }
    if (has('ptt') && typeof body.ptt !== 'boolean') return radioBad('ptt 必须是布尔值');

    radio = S.saveRadio(next);
    // ptt 按住状态仅在 mode==="ptt" 时有意义；切离 ptt 立即复位
    if (radio.mode !== 'ptt') radioPttHeld = false;
    if (has('ptt')) radioPttHeld = radio.mode === 'ptt' ? !!body.ptt : false;
    // 配置变更后收紧/恢复对讲机采集或广播新的 micOn/speakerOn（对端 ≤1s 可见）
    try { await doRadioSync(); } catch (_) {}
    try { if (st.role) pump(); } catch (_) {}
    return { ok: true, radio: radioState() };
  }

  /** v4：GET /api/squad/audio/devices — 枚举桥接电脑的麦克风 / 扬声器设备（自动识别），并带上当前选择 */
  async function audioDevices(force) {
    let d = { ok: false, devices: [], message: '' };
    try { d = (await radioDevices(!!force)) || d; } catch (e) { d = { ok: false, devices: [], message: String((e && e.message) || e) }; }
    const list = Array.isArray(d.devices) ? d.devices : [];
    const rs = radioGet() || {};
    return {
      ok: d.ok !== false,
      devices: list,
      micDevice: radio.micDevice || '',
      speakerDevice: radio.speakerDevice || '',
      defaultMic: String(d.defaultMic || ''),
      defaultSpeaker: String(d.defaultSpeaker || ''),
      micDeviceName: String(d.micDeviceName || rs.micDeviceName || ''),
      speakerDeviceName: String(d.speakerDeviceName || rs.speakerDeviceName || ''),
      message: String(d.message || ''),
    };
  }

  /** /api/voice/ptt 长按期间挂起对讲机采集，松开后恢复。 */
  function setVoicePttBusy(busy) {
    const b = !!busy;
    if (voicePttBusy === b) return;
    voicePttBusy = b;
    scheduleRadioSync();
  }

  function touchMemberAlive(m) {
    if (!m) return;
    const now = Date.now();
    m.updatedAt = now;
    if (!m.online) {
      m.online = true;
      m.stale = false;
      emitEvent('member.online', m);
      markDirty();
    } else if (m.stale) {
      m.stale = false;
      markDirty();
    }
  }

  /** 房主：把一帧音频（发送者 fromId 的 base64 PCM）转发给除 exceptId 外的其余在线成员（LAN SSE + UDP P2P/中继）。 */
  function forwardAudio(fromId, pcm, seq, exceptId) {
    if (st.role !== 'host') return;
    const ev = { v: 1, roomId: st.roomId, from: fromId, seq, ts: Date.now(), pcm };
    const block = 'event: audio\ndata: ' + JSON.stringify(ev) + '\n\n';
    for (const cl of Array.from(remoteClients)) {
      if (exceptId && cl.memberId === exceptId) continue;
      try { cl.res.write(block); } catch (_) {}
    }
    if (udpHost) udpHost.broadcastAudio(fromId, pcm, seq, exceptId);
  }

  /** 本机语音引擎采集到一帧音频（仅 transmitting 时才会转发）。 */
  function onLocalRadioAudio(pcm) {
    if (!st.role || !radioTransmitting()) return;
    if (!isValidPcmB64(pcm)) return;
    const seq = ++radioAudioSeq;
    if (st.role === 'host') {
      forwardAudio(st.hostId, pcm, seq, st.hostId);
    } else if (link) {
      link.sendAudio({ seq, pcm }).catch(() => {});
    } else if (udpMember) {
      udpMember.sendAudio(seq, pcm);
    }
  }

  /** 成员（LAN / UDP）收到房主转发来的音频帧。 */
  function onInboundAudio(msg) {
    if (st.role !== 'member') return;
    if (!msg || typeof msg !== 'object') return;
    if (msg.from && msg.from === st.memberId) return;
    if (!isValidPcmB64(msg.pcm)) return;
    if (!radioPlaying()) return;
    try { radioPlay(msg.pcm); } catch (_) {}
  }

  /** 房主：LAN remote/audio（成员 → 房主） */
  function remoteAudio(body, ip) {
    if (remoteLocked(ip)) return { status: 429, body: { ok: false, error: 'rate_limited', hint: '尝试次数过多，请 60 秒后再试' } };
    if (st.role !== 'host') return { status: 403, body: { ok: false, error: 'no_room', hint: '房主尚未创建小队' } };
    if (!body || typeof body !== 'object' || Array.isArray(body)) { noteRemoteFail(ip); return { status: 400, body: { ok: false, error: 'bad_request' } }; }
    const memberId = String(body.memberId || '');
    const m = st.members.get(memberId);
    if (!m || m.role === 'host') { noteRemoteFail(ip); return { status: 403, body: { ok: false, error: 'bad_code', hint: '非小队成员' } }; }
    if (!codeValidForMember(m, String(body.code || ''))) return badCode(ip);
    if (body.roomId && String(body.roomId) !== st.roomId) return badCode(ip);
    if (!isValidPcmB64(body.pcm)) return { status: 400, body: { ok: false, error: 'bad_audio', hint: '音频帧须为 20ms（320 字节）PCM 的 base64' } };
    clearRemoteFail(ip);
    const seq = Number.isFinite(Number(body.seq)) ? Math.max(0, Math.floor(Number(body.seq))) : 0;
    touchMemberAlive(m);
    if (radioPlaying()) { try { radioPlay(body.pcm); } catch (_) {} }
    forwardAudio(memberId, body.pcm, seq, memberId);
    return { status: 200, body: { ok: true } };
  }

  /** 房主：UDP P2P/中继收到的成员音频 */
  function onUdpAudio({ memberId, payload }) {
    if (st.role !== 'host') return;
    const m = st.members.get(memberId);
    if (!m || m.role === 'host') return;
    const pcm = payload && payload.pcm;
    if (!isValidPcmB64(pcm)) return;
    const seq = Number.isFinite(Number(payload.seq)) ? Math.max(0, Math.floor(Number(payload.seq))) : 0;
    touchMemberAlive(m);
    if (radioPlaying()) { try { radioPlay(pcm); } catch (_) {} }
    forwardAudio(memberId, pcm, seq, memberId);
  }

  // -------------------------------------------------------------------------
  // 主 /events SSE 推送（独立于 frame 45ms 节流）
  // -------------------------------------------------------------------------
  function uiRoom() {
    if (!st.lastRoom) return null;
    const sid = st.role === 'host' ? st.hostId : (st.role === 'member' ? st.memberId : '');
    return Object.assign({}, st.lastRoom, { selfId: sid, members: st.lastRoom.members.slice() });
  }

  function pushUiRoom() {
    if (st.role === 'host') {
      const snap = st.lastRoom || buildSnapshot(null);
      const withSelf = Object.assign({}, snap, { selfId: st.hostId, members: snap.members.slice() });
      st.lastRoom = snap;
      broadcastToUi(withSelf);
    } else if (st.role === 'member' && st.lastRoom) {
      const withSelf = Object.assign({}, st.lastRoom, { selfId: st.memberId, members: st.lastRoom.members.slice() });
      broadcastToUi(withSelf);
    }
  }

  function pushUiEvent(ev) {
    broadcastUiEvent(ev);
  }

  function pushUiClosed(code, hint) {
    // 退出房间的最终提示：{v:1, type:"squad.room", active:false, ...}（前端应关闭小队视图并保留 toast）
    broadcastToUi({ v: 1, type: 'squad.room', active: false, roomId: st.roomId || '', ts: Date.now(), reason: code || '', message: hint || '' });
  }

  // -------------------------------------------------------------------------
  // 房主：房间快照构建 / 广播
  // -------------------------------------------------------------------------
  function buildSnapshot(forSelfId) {
    const now = Date.now();
    const list = [];
    for (const m of st.members.values()) list.push(publicMember(m));
    list.sort(Summary.memberSort);
    st.seq += 1;
    const snap = {
      v: 1, type: 'squad.room', roomId: st.roomId, roomName: st.roomName,
      ts: now, seq: st.seq, maxMembers: st.maxMembers,
      hostId: st.hostId, members: list,
    };
    if (forSelfId) snap.selfId = forSelfId;
    return snap;
  }

  function broadcastRoom() {
    if (st.role !== 'host') return null;
    const snap = buildSnapshot(null);
    st.lastRoom = snap;
    st.lastBroadcastAt = Date.now();
    pushUiRoom();
    for (const cl of remoteClients) {
      try { cl.res.write('event: room\ndata: ' + JSON.stringify(snap) + '\n\n'); } catch (_) {}
    }
    if (udpHost) udpHost.broadcastRoom(snap);
    return snap;
  }

  function markDirty() {
    if (st.role !== 'host') return;
    st.dirty = true;
    scheduleFlush();
  }

  /** 成员增删等关键变化：跳过 60ms 防抖，立即广播并让 state() 读到最新快照。 */
  function flushNow() {
    if (st.role !== 'host') return;
    if (timers.flush) { clearTimeout(timers.flush); timers.flush = null; }
    st.dirty = false;
    broadcastRoom();
  }

  function scheduleFlush() {
    if (timers.flush) return;
    const gap = Math.max(0, 60 - (Date.now() - st.lastBroadcastAt));
    timers.flush = setTimeout(() => {
      timers.flush = null;
      if (st.role !== 'host') return;
      st.dirty = false;
      broadcastRoom();
    }, gap);
  }

  function emitEvent(type, member, stateOverride) {
    if (st.role !== 'host') return;
    const now = Date.now();
    const gap = EVENT_MIN_GAP[type];
    if (gap) {
      const last = member.eventSeen.get(type) || 0;
      if (now - last < gap) return;
      member.eventSeen.set(type, now);
    }
    let stateVal = stateOverride || member.state || 'ok';
    if (type === 'member.downed') stateVal = 'downed';
    else if (type === 'member.dead') stateVal = 'dead';
    else if (type === 'member.online' || type === 'member.offline') stateVal = type === 'member.online' ? (member.state || 'ok') : 'offline';
    const ev = { v: 1, roomId: st.roomId, ts: now, type, memberId: member.id, name: member.name, state: stateVal };
    // 房主自己的端也要收到事件
    pushUiEvent(ev);
    for (const cl of remoteClients) {
      try { cl.res.write('event: squad_event\ndata: ' + JSON.stringify(ev) + '\n\n'); } catch (_) {}
    }
    if (udpHost) udpHost.broadcastEvent(ev);
  }

  // -------------------------------------------------------------------------
  // 成员记录更新（房主侧）
  // -------------------------------------------------------------------------
  function newHostSelf() {
    const id = identity();
    const now = Date.now();
    return {
      id: id.hostId, name: selfName('房主'), role: 'host',
      online: true, stale: false, transport: 'local', latencyMs: 0,
      updatedAt: now, state: 'ok',
      ship: null, vitals: null, downed: false, dead: false,
      locomotion: '', location: '', micOn: true, speakerOn: true,
      joinCode: '',
      prevState: null,
      eventSeen: new Map(),
      isSelf: true,
    };
  }

  function resetMemberData(m) {
    m.ship = null;
    m.vitals = null;
    m.downed = false;
    m.dead = false;
    m.locomotion = '';
    m.location = '';
    m.micOn = true;
    m.speakerOn = true;
    m.prevState = null;
    m.eventSeen = new Map();
    m.state = 'ok';
  }

  function applySummaryToMember(m, summary, transport, latencyMs) {
    const now = Date.now();
    const wasOnline = !!m.online;
    const prevSnap = m.prevState || stateSnap(m);
    if (transport) m.transport = transport;
    if (Number.isFinite(latencyMs)) m.latencyMs = latencyMs;
    const nextSnap = {
      downed: !!summary.downed,
      dead: !!summary.dead,
      ship: shipSnapOf(summary.ship),
      vitals: summary.vitals ? { health: summary.vitals.health } : null,
    };
    const prevStateStr = m.state;
    m.name = summary.name || m.name;
    m.ship = summary.ship || null;
    m.vitals = summary.vitals || null;
    m.downed = !!summary.downed;
    m.dead = !!summary.dead;
    m.locomotion = summary.locomotion || '';
    m.location = summary.location || '';
    m.micOn = summary.micOn !== false;
    m.speakerOn = summary.speakerOn !== false;
    m.updatedAt = now;
    m.online = true;
    m.stale = false;
    m.prevState = nextSnap;
    m.state = Summary.deriveState(m);

    if (!wasOnline) emitEvent('member.online', m);
    const evTypes = Summary.detectMemberEvents(prevSnap, nextSnap);
    for (const t of evTypes) emitEvent(t, m, t === 'member.respawn' ? m.state : undefined);
    if (prevStateStr !== m.state) markDirty();
    else markDirty();
  }

  // -------------------------------------------------------------------------
  // 房主：UDP 回调
  // -------------------------------------------------------------------------
  function onUdpHello({ memberId, payload, transport, latencyMs }) {
    if (st.role !== 'host') return;
    const now = Date.now();
    let m = st.members.get(memberId);
    let isNew = false;
    if (!m) {
      // v3：无人数上限（不再 room_full / 不再淘汰离线成员）
      m = createMemberRecord(memberId, payload && payload.name, transport, latencyMs);
      st.members.set(memberId, m);
      isNew = true;
    } else {
      const wasOnline = !!m.online;
      resetMemberData(m);
      m.name = S.cleanText(payload && payload.name, 24) || m.name;
      m.transport = transport || m.transport;
      if (Number.isFinite(latencyMs)) m.latencyMs = latencyMs;
      m.updatedAt = now;
      m.online = true;
      m.stale = false;
      m.joinCode = st.code;
      if (!wasOnline) emitEvent('member.online', m);
      else if (isNew) emitEvent('member.online', m);
    }
    if (isNew) emitEvent('member.online', m);
    log(`[squad] udp hello ${m.id} (${m.name}) via ${m.transport}`);
    markDirty();
    // 立即回一份当前房间快照
    const snap = buildSnapshot(null);
    st.lastRoom = snap;
    if (udpHost) udpHost.sendTo(memberId, { m: 'room', room: snap });
  }

  function onUdpSummary({ memberId, payload, transport, latencyMs }) {
    if (st.role !== 'host') return;
    const m = st.members.get(memberId);
    if (!m) return;
    const summary = payload && payload.summary;
    if (!summary || typeof summary !== 'object') return;
    if (Summary.summaryBytes(summary) > SUMMARY_MAX_BYTES) return;
    const clean = Summary.sanitizeSummary(Object.assign({}, summary, { id: memberId }));
    if (!clean) return;
    applySummaryToMember(m, clean, transport, latencyMs);
  }

  function onUdpLeave({ memberId }) {
    if (st.role !== 'host') return;
    const m = st.members.get(memberId);
    if (!m || m.role === 'host') return;
    emitEvent('member.offline', m, 'offline');
    st.members.delete(memberId);
    markDirty();
    flushNow();
  }

  function createMemberRecord(id, name, transport, latencyMs) {
    return {
      id,
      name: S.cleanText(name, 24) || ('队员-' + id.slice(-4)),
      role: 'member',
      online: true, stale: false,
      transport: transport || 'lan',
      latencyMs: Number.isFinite(latencyMs) ? latencyMs : 0,
      updatedAt: Date.now(),
      state: 'ok',
      ship: null, vitals: null, downed: false, dead: false,
      locomotion: '', location: '', micOn: true, speakerOn: true,
      joinCode: st.code,
      prevState: null,
      eventSeen: new Map(),
      isSelf: false,
    };
  }

  // （v3：人数无上限，evictOneOffline 已移除）

  // -------------------------------------------------------------------------
  // 房主：LAN Remote API 逻辑
  // -------------------------------------------------------------------------
  function remoteLocked(ip) {
    const key = normIp(ip);
    const e = remoteFails.get(key);
    if (!e) return false;
    const now = Date.now();
    if (e.until && now < e.until) return true;
    if (now - e.start > REMOTE_FAIL_WINDOW_MS) { remoteFails.delete(key); return false; }
    if (e.until && now >= e.until) { remoteFails.delete(key); return false; }
    return false;
  }
  function noteRemoteFail(ip) {
    const key = normIp(ip);
    const now = Date.now();
    let e = remoteFails.get(key);
    if (!e || now - e.start > REMOTE_FAIL_WINDOW_MS) e = { n: 0, start: now, until: 0 };
    e.n += 1;
    if (e.n >= REMOTE_FAIL_MAX) e.until = now + REMOTE_LOCK_MS;
    remoteFails.set(key, e);
    if (remoteFails.size > 256) {
      for (const [k, v] of remoteFails) if (now - v.start > REMOTE_FAIL_WINDOW_MS && (!v.until || now > v.until)) remoteFails.delete(k);
    }
  }
  function clearRemoteFail(ip) { remoteFails.delete(normIp(ip)); }

  function badCode(ip, extra) {
    noteRemoteFail(ip);
    return Object.assign({ status: 403, body: { ok: false, error: 'bad_code', hint: '小队码或房间不匹配' } }, extra || {});
  }

  function codeValidForMember(member, code) {
    if (!member) return false;
    return code === st.code || (member.joinCode && code === member.joinCode);
  }

  function remoteHello(body, ip) {
    if (remoteLocked(ip)) return { status: 429, body: { ok: false, error: 'rate_limited', hint: '尝试次数过多，请 60 秒后再试' } };
    if (st.role !== 'host') return { status: 403, body: { ok: false, error: 'no_room', hint: '房主尚未创建小队' } };
    if (!body || typeof body !== 'object') { noteRemoteFail(ip); return { status: 400, body: { ok: false, error: 'bad_request' } }; }
    const code = String(body.code || '');
    const memberId = String(body.memberId || '');
    if (!/^m_[0-9a-f]{8}$/.test(memberId)) { noteRemoteFail(ip); return { status: 400, body: { ok: false, error: 'bad_request', hint: 'memberId 无效' } }; }
    if (body.roomId && String(body.roomId) !== st.roomId) return badCode(ip);
    if (code !== st.code) return badCode(ip);
    clearRemoteFail(ip);

    const now = Date.now();
    let m = st.members.get(memberId);
    let isNew = false;
    if (!m) {
      // v3：无人数上限（不再 409 room_full / 不再淘汰离线成员）
      m = createMemberRecord(memberId, body.name, 'lan', 0);
      st.members.set(memberId, m);
      isNew = true;
    } else {
      const wasOnline = !!m.online;
      resetMemberData(m);
      m.name = S.cleanText(body.name, 24) || m.name;
      m.transport = 'lan';
      m.updatedAt = now;
      m.online = true;
      m.stale = false;
      m.joinCode = st.code;
      if (!wasOnline) emitEvent('member.online', m);
    }
    if (isNew) emitEvent('member.online', m);
    log(`[squad] lan hello ${m.id} (${m.name}) from ${normIp(ip)}`);
    markDirty();
    const snap = broadcastRoom();
    return { status: 200, body: { ok: true, hostId: st.hostId, room: snap, heartbeatMs: 500, maxMembers: st.maxMembers } };
  }

  function remoteSummary(body, ip) {
    if (remoteLocked(ip)) return { status: 429, body: { ok: false, error: 'rate_limited', hint: '尝试次数过多，请 60 秒后再试' } };
    if (st.role !== 'host') return { status: 403, body: { ok: false, error: 'no_room' } };
    if (!body || typeof body !== 'object') { noteRemoteFail(ip); return { status: 400, body: { ok: false, error: 'bad_request' } }; }
    const memberId = String(body.memberId || '');
    const m = st.members.get(memberId);
    if (!m || m.role === 'host') { noteRemoteFail(ip); return { status: 403, body: { ok: false, error: 'bad_code', hint: '非小队成员' } }; }
    if (!codeValidForMember(m, String(body.code || ''))) return badCode(ip);
    if (body.roomId && String(body.roomId) !== st.roomId) return badCode(ip);
    clearRemoteFail(ip);
    const summary = body.summary;
    if (!summary || typeof summary !== 'object') return { status: 400, body: { ok: false, error: 'bad_summary' } };
    if (Summary.summaryBytes(summary) > SUMMARY_MAX_BYTES) {
      return { status: 413, body: { ok: false, error: 'payload_too_large', hint: '摘要超过 8KB 上限' } };
    }
    const clean = Summary.sanitizeSummary(Object.assign({}, summary, { id: memberId }));
    if (!clean) return { status: 400, body: { ok: false, error: 'bad_summary' } };
    applySummaryToMember(m, clean, 'lan', 0);
    return { status: 200, body: { ok: true } };
  }

  function remoteEvents(req, res, query, ip) {
    const deny = (status, obj) => {
      try {
        res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
        res.end(JSON.stringify(obj));
      } catch (_) {}
    };
    if (remoteLocked(ip)) { deny(429, { ok: false, error: 'rate_limited' }); return; }
    if (st.role !== 'host') { deny(403, { ok: false, error: 'no_room' }); return; }
    const roomId = String(query.roomId || '');
    const memberId = String(query.memberId || '');
    const code = String(query.code || '');
    const m = st.members.get(memberId);
    if (roomId !== st.roomId || !m || m.role === 'host' || !codeValidForMember(m, code)) {
      noteRemoteFail(ip);
      deny(403, { ok: false, error: 'bad_code', hint: '小队码或房间不匹配' });
      return;
    }
    clearRemoteFail(ip);
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      'Connection': 'keep-alive',
      'X-Accel-Buffering': 'no',
      'Access-Control-Allow-Origin': '*',
    });
    res.write('retry: 1000\n\n');
    const client = { res, memberId, roomId, hb: null };
    remoteClients.add(client);
    // 连上就补发当前快照
    const snap = st.lastRoom || buildSnapshot(null);
    try { res.write('event: room\ndata: ' + JSON.stringify(snap) + '\n\n'); } catch (_) {}
    // SSE 连接本身也是「成员还活着」的信号
    if (m) {
      const wasOnline = !!m.online;
      m.updatedAt = Date.now();
      m.online = true;
      m.stale = false;
      m.transport = 'lan';
      if (!wasOnline) { emitEvent('member.online', m); markDirty(); }
    }
    client.hb = setInterval(() => {
      try { res.write(': ping ' + Date.now() + '\n\n'); } catch (_) {}
    }, 15000);
    req.on('close', () => {
      if (client.hb) clearInterval(client.hb);
      remoteClients.delete(client);
    });
  }

  function remoteLeave(body, ip) {
    if (remoteLocked(ip)) return { status: 429, body: { ok: false, error: 'rate_limited' } };
    if (st.role !== 'host') return { status: 403, body: { ok: false, error: 'no_room' } };
    if (!body || typeof body !== 'object') { noteRemoteFail(ip); return { status: 400, body: { ok: false, error: 'bad_request' } }; }
    const memberId = String(body.memberId || '');
    const m = st.members.get(memberId);
    if (!m || m.role === 'host') { noteRemoteFail(ip); return { status: 403, body: { ok: false, error: 'bad_code' } }; }
    if (!codeValidForMember(m, String(body.code || ''))) return badCode(ip);
    if (body.roomId && String(body.roomId) !== st.roomId) return badCode(ip);
    clearRemoteFail(ip);
    emitEvent('member.offline', m, 'offline');
    // 关闭该成员的 remote SSE
    for (const cl of remoteClients) {
      if (cl.memberId === memberId) {
        try { cl.res.end(); } catch (_) {}
        if (cl.hb) clearInterval(cl.hb);
        remoteClients.delete(cl);
      }
    }
    st.members.delete(memberId);
    if (udpHost) udpHost.dropPeer(memberId);
    log(`[squad] member left ${memberId}`);
    flushNow();
    return { status: 200, body: { ok: true } };
  }

  // -------------------------------------------------------------------------
  // 房主：邀请码
  // -------------------------------------------------------------------------
  /**
   * v5：邀请码在本房间存续期内保持不变 —— 首次生成后不再重编码（不因 STUN 探测完成 / 时间流逝 / 反复读取而变化），
   * 只有房主主动「重新生成」(rotate) 或更换中继时才强制刷新。邀请码本身不设过期时间（exp=0）：
   * 只要房间还在（房主没解散 / 没离开 / 没 rotate），房主最初复制的那一条邀请码一直可用；
   * 房间解散、房主离开或 rotate 之后旧邀请码立即失效。
   */
  function refreshInvite(force) {
    if (st.role !== 'host' || !st.hostKey) return;
    if (st.invite && !force) return;
    const eps = [];
    const port = (udpHost && udpHost.boundPort) || st.udpPort || udpPortEnv;
    if (port) {
      for (const ip of C.lanIPv4()) eps.push(C.epFor(ip, port));
      if (st.stunEp) eps.push(st.stunEp);
    }
    const uniq = Array.from(new Set(eps)).slice(0, 8);
    st.inviteExp = 0;
    st.invite = C.encodeInvite({
      v: 1, r: st.roomId, c: st.code, n: st.roomName,
      id: st.hostId, pk: st.hostPubB64, ep: uniq,
      relay: st.relayAddr || '', cl: (cloudEnabledByEnv() && !st.relayAddr) ? 1 : 0, exp: 0, hp: httpPort,
    });
  }

  async function probeStun(timeoutMs) {
    try {
      const r = await C.discoverSrflx(C.stunServers(), timeoutMs || 1800);
      if (r && r.address && r.port && st.role === 'host') {
        st.stunEp = C.epFor(r.address, r.port);
        log(`[squad] stun srflx ${st.stunEp} via ${r.server}`);
        refreshInvite();
      }
    } catch (_) {}
  }

  // -------------------------------------------------------------------------
  // 房主：创建 / 轮换 / 踢人 / 解散
  // -------------------------------------------------------------------------
  function resetRoomState() {
    for (const k of ['hb', 'tick', 'pump', 'flush']) {
      if (timers[k]) { clearInterval(timers[k]); clearTimeout(timers[k]); timers[k] = null; }
    }
    if (udpHost) { try { udpHost.stop(); } catch (_) {} udpHost = null; }
    if (udpMember) { try { udpMember.close(); } catch (_) {} udpMember = null; }
    if (link) { try { link.close(); } catch (_) {} link = null; }
    for (const cl of remoteClients) {
      if (cl.hb) clearInterval(cl.hb);
      try { cl.res.end(); } catch (_) {}
    }
    remoteClients = new Set();
    st.role = null;
    st.roomId = '';
    st.roomName = '';
    st.maxMembers = MAX_MEMBERS;
    st.code = '';
    st.hostKey = null;
    st.hostPubB64 = '';
    st.invite = null;
    st.inviteExp = 0;
    st.stunEp = '';
    st.transport = '';
    st.members = new Map();
    st.lastRoom = null;
    st.seq = 0;
    st.dirty = false;
    st.lastRoomAt = 0;
    st.udpPort = 0;
    collector = null;
    radioPttHeld = false;
    pumpState = { lastSendAt: 0, lastSelfAt: 0, lastSig: '', rev: 0, seq: 0 };
    memberSendFails = 0;
    scheduleRadioSync();
  }

  function clearError() { st.error = ''; st.errorHint = ''; }

  async function create(body) {
    body = body && typeof body === 'object' ? body : {};
    if (st.role) return { ok: false, error: 'already_in_room', hint: '当前已在小队中，请先离开' };
    clearError();
    const id = identity();
    if (typeof body.alias === 'string') S.updateIdentity({ alias: body.alias });
    if (typeof body.shareLocation === 'boolean') S.updateIdentity({ shareLocation: body.shareLocation });
    if (typeof body.relay === 'string') S.updateIdentity({ relay: body.relay });
    const id2 = identity();

    st.role = 'host';
    st.hostId = id2.hostId;
    st.memberId = id2.memberId;
    st.roomId = S.genRoomId();
    st.code = S.genCode();
    st.maxMembers = MAX_MEMBERS; // v3：0 = 无上限（入参 maxMembers 忽略）
    const alias = S.cleanText(id2.alias, 24);
    st.roomName = S.cleanText(body.roomName, 48) || ((alias || '机长') + ' 的小队');
    st.hostKey = C.generateKeyPair();
    st.hostPubB64 = C.b64u(st.hostKey.pubRaw);
    st.relayAddr = S.cleanRelay(body.relay) || id2.relay || st.relayFromEnv || '';
    st.seq = 0;
    st.lastRoom = null;
    st.dirty = false;
    st.lastBroadcastAt = 0;
    st.members = new Map();
    st.members.set(st.hostId, newHostSelf());
    collector = new Summary.SummaryCollector({
      id: st.hostId, role: 'host',
      getAlias: () => identity().alias,
      getRadio: () => radio,
    });
    pumpState = { lastSendAt: 0, lastSelfAt: 0, lastSig: '', rev: 0, seq: 0 };

    // UDP listener（失败不阻塞 LAN：仍可手动 IP+小队码加入）
    // v8：同时启动云端中继通道（公共 MQTT 出站连接，对称型 NAT 也能互通；密文端到端，不依赖公网 IP）
    let cloudHost = null;
    if (cloudEnabledByEnv() && !st.relayAddr) {
      cloudHost = new CloudLink({
        roomId: st.roomId, code: st.code, peerId: st.hostId, isHost: true, log,
        onState: (s) => log(`[squad] cloud ${s} room=${st.roomId}`),
        onMessage: (buf) => { if (udpHost) { try { udpHost._onMessage(buf, { viaRelay: true }); } catch (_) {} } },
      });
    }
    try {
      udpHost = new UdpHost({
        roomId: st.roomId, code: st.code, hostId: st.hostId,
        privRaw: st.hostKey.privRaw, pubRaw: st.hostKey.pubRaw,
        port: udpPortEnv, relayAddr: st.relayAddr, log, cloud: cloudHost,
        onHello: onUdpHello, onSummary: onUdpSummary, onLeave: onUdpLeave,
        onAudio: onUdpAudio,
        onStun: (ep) => { if (st.role === 'host' && ep) st.stunEp = ep; },
      });
      const r = await udpHost.start(st.relayAddr);
      st.udpPort = r.port;
    } catch (e) {
      log(`[squad] UDP listener 启动失败（${e.code || e.message}），仅 LAN 模式可用`);
      if (udpHost) { try { udpHost.stop(); } catch (_) {} udpHost = null; }
      st.udpPort = 0;
    }
    // 17.0.6 修复：必须用「正在监听的房主 UDP socket」去做 STUN，公网映射才会指向真实监听端口；
    // 旧实现用临时 UDP socket 探测后关闭，邀请码里的公网端点指向已关闭的映射，异网打洞必然超时。
    // 该 socket 之后每 15s 发一次 STUN Binding Request 保活，保证 NAT 映射在房间存续期间不失效。
    if (udpHost) {
      const ep = await udpHost.probeStun(1600);
      if (ep) {
        st.stunEp = ep;
        log(`[squad] stun srflx ${ep} via host socket`);
        if (udpHost.stunSymmetric) log('[squad] NAT type: symmetric / endpoint-dependent — remote UDP hole punching to this host is not reliable; use relay or let the other side host');
      }
    } else {
      try {
        await Promise.race([
          probeStun(1200),
          new Promise((resolve) => { const tm = setTimeout(resolve, 1400); if (tm.unref) tm.unref(); }),
        ]);
      } catch (_) {}
    }
    refreshInvite();
    if (!st.invite) {
      // 极端情况下（例如 STUN 回调晚到清掉了状态）兜底
      refreshInvite(true);
    }

    timers.hb = setInterval(() => {
      if (st.role !== 'host') return;
      if (st.dirty) { st.dirty = false; broadcastRoom(); }
      else broadcastRoom();
    }, HEARTBEAT_MS);
    if (timers.hb.unref) timers.hb.unref();
    timers.tick = setInterval(hostTick, 200);
    if (timers.tick.unref) timers.tick.unref();
    timers.pump = setInterval(pump, 250);
    if (timers.pump.unref) timers.pump.unref();

    broadcastRoom();
    scheduleRadioSync();
    log(`[squad] room created ${st.roomId} "${st.roomName}" udp=${st.udpPort} relay=${st.relayAddr || '-'}`);
    return getState();
  }

  function hostTick() {
    if (st.role !== 'host') return;
    const now = Date.now();
    let changed = false;
    for (const m of st.members.values()) {
      const dt = now - (m.updatedAt || 0);
      const wasOnline = !!m.online;
      const wasStale = !!m.stale;
      m.online = dt <= OFFLINE_MS;
      m.stale = m.online && dt > STALE_MS;
      if (wasOnline && !m.online) {
        emitEvent('member.offline', m, 'offline');
        changed = true;
      } else if (!wasOnline && m.online) {
        emitEvent('member.online', m);
        changed = true;
      }
      const ns = Summary.deriveState(m);
      if (m.state !== ns) { m.state = ns; changed = true; }
      if (wasStale !== m.stale) changed = true;
    }
    if (changed) markDirty();
  }

  function pump() {
    const now = Date.now();
    if (st.role === 'host') {
      if (!collector) return;
      const s = collector.build(now);
      if (!s) return;
      if (now - pumpState.lastSelfAt < 450) return;
      pumpState.lastSelfAt = now;
      const m = st.members.get(st.hostId);
      if (!m) return;
      const sig = sigOfSummary(s);
      const changed = sig !== pumpState.lastSig;
      pumpState.lastSig = sig;
      const prevSnap = m.prevState || stateSnap(m);
      m.name = s.name;
      m.ship = s.ship;
      m.vitals = s.vitals;
      m.downed = s.downed;
      m.dead = s.dead;
      m.locomotion = s.locomotion;
      m.location = s.location;
      m.micOn = s.micOn !== false;
      m.speakerOn = s.speakerOn !== false;
      m.updatedAt = now;
      m.online = true;
      m.stale = false;
      const nextSnap = stateSnap(m);
      m.prevState = nextSnap;
      m.state = Summary.deriveState(m);
      const evTypes = Summary.detectMemberEvents(prevSnap, nextSnap);
      for (const t of evTypes) emitEvent(t, m, t === 'member.respawn' ? m.state : undefined);
      if (changed) markDirty();
      return;
    }
    if (st.role === 'member') {
      if (!collector) return;
      if (now - pumpState.lastSendAt < 450) return;
      const s = collector.build(now);
      if (!s) return; // 无新帧：不报假数据，让房主侧自然 stale / offline
      const sig = sigOfSummary(s);
      const changed = sig !== pumpState.lastSig;
      if (!changed && now - pumpState.lastSendAt < 1900) return;
      s.rev = ++pumpState.rev;
      s.seq = ++pumpState.seq;
      pumpState.lastSendAt = now;
      pumpState.lastSig = sig;
      sendSummaryUp(s);
    }
  }

  function sendSummaryUp(summary) {
    const payload = { seq: pumpState.seq, rev: pumpState.rev, summary };
    if (link) {
      link.sendSummary(payload, 2500).then((r) => {
        if (r && r.ok) { memberSendFails = 0; return; }
        memberSendFails += 1;
        if (r && (r.error === 'bad_code' || r.error === 'not_member')) {
          if (memberSendFails >= 2) memberLost('host_lost', '房主已不再接受本成员（房间可能已解散或重启）');
        }
      }).catch(() => {});
    } else if (udpMember) {
      udpMember.sendSummary(payload);
    }
  }

  // -------------------------------------------------------------------------
  // 成员：加入（LAN HTTP 3s → 失败且邀请码含 P2P 端点则 UDP 20s）
  // -------------------------------------------------------------------------
  function memberSetupCommon() {
    const id = identity();
    st.memberId = id.memberId;
    collector = new Summary.SummaryCollector({
      id: st.memberId, role: 'member',
      getAlias: () => identity().alias,
      getRadio: () => radio,
    });
    pumpState = { lastSendAt: 0, lastSelfAt: 0, lastSig: '', rev: 0, seq: 0 };
    memberSendFails = 0;
  }

  function memberStartTimers() {
    timers.pump = setInterval(pump, 250);
    if (timers.pump.unref) timers.pump.unref();
  }

  function memberRoomReceived(room, transport) {
    if (st.role !== 'member' || !room || !room.roomId) return;
    st.lastRoom = room;
    st.lastRoomAt = Date.now();
    if (transport) st.transport = transport;
    if (room.hostId) st.hostId = room.hostId;
    pushUiRoom();
  }

  function memberLocalEvent(ev) {
    if (st.role !== 'member') return;
    pushUiEvent(ev);
  }

  function memberLost(code, hint) {
    if (st.role !== 'member') return;
    const oldRoomId = st.roomId;
    pushUiClosed(code, hint);
    resetRoomState();
    st.roomId = oldRoomId;
    st.error = code || 'host_lost';
    st.errorHint = hint || '与房主断开连接';
    log(`[squad] member lost link: ${code} ${hint || ''}`);
  }

  function memberKicked(ev) {
    if (st.role !== 'member') return;
    const roomId = st.roomId;
    pushUiEvent(Object.assign({ v: 1, roomId, ts: Date.now(), type: 'member.kicked', memberId: st.memberId, name: selfName(), state: 'offline' }, ev || {}));
    pushUiClosed('kicked', '你已被房主移出小队');
    if (link) { try { link.close(); } catch (_) {} }
    if (udpMember) { try { udpMember.close(); } catch (_) {} }
    resetRoomState();
    st.roomId = roomId;
    st.error = 'kicked';
    st.errorHint = '你已被房主移出小队';
    log('[squad] member kicked from room');
  }

  function memberDisbanded(ev) {
    if (st.role !== 'member') return;
    const roomId = st.roomId;
    pushUiEvent(Object.assign({ v: 1, roomId, ts: Date.now(), type: 'room.disbanded', memberId: st.hostId || '', name: '', state: 'offline' }, ev || {}));
    pushUiClosed('disbanded', '房主已解散小队');
    if (link) { try { link.close(); } catch (_) {} }
    if (udpMember) { try { udpMember.close(); } catch (_) {} }
    resetRoomState();
    st.roomId = roomId;
    st.error = 'disbanded';
    st.errorHint = '房主已解散小队';
    log('[squad] room disbanded by host');
  }

  /** v4：从任意粘贴文本（邀请码 / 聊天记录 / 整段消息）里提取邀请码。 */
  function extractInviteText(raw) {
    const s = String(raw == null ? '' : raw).trim();
    if (!s) return '';
    if (s.startsWith('SBX1-')) return s;
    const m = s.match(/SBX1-[A-Za-z0-9_\-]+/);
    return m ? m[0] : s;
  }

  function isPrivateHost(host) {
    const h = String(host || '');
    return /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^127\./.test(h);
  }

  async function join(body) {
    body = body && typeof body === 'object' ? body : {};
    if (st.joining) return { ok: false, error: 'busy', hint: '正在加入中，请稍候' };
    clearError();
    if (typeof body.alias === 'string') S.updateIdentity({ alias: body.alias });
    const id = identity();
    st.joining = true;
    try {
      const inviteStr = extractInviteText(body.inviteCode);
      let inv = null;
      let manual = null;
      if (inviteStr) {
        inv = C.decodeInvite(inviteStr);
        if (!inv) return { ok: false, error: 'bad_code', hint: '邀请码格式不正确或已损坏' };
        if (inv.exp && inv.exp < Date.now()) return { ok: false, error: 'bad_code', hint: '邀请码已过期，请让房主重新生成' };
      } else {
        let hostStr = String(body.host || '').trim();
        const code = String(body.code || '').trim();
        if (!/^\d{6}$/.test(code)) return { ok: false, error: 'bad_request', hint: '请输入 6 位数字小队码' };
        if (!hostStr) return { ok: false, error: 'bad_request', hint: '请输入房主地址（IP:端口）' };
        if (!/:\d+$/.test(hostStr)) hostStr += ':8787';
        const hp = C.parseHostPort(hostStr);
        if (!hp) return { ok: false, error: 'bad_request', hint: '房主地址格式应为 IP:端口，例如 192.168.1.10:8787' };
        manual = { host: hp.host, port: hp.port, code };
      }

      // v4 自动组队模式：已在小队里时，先自动退出（自己自动建的空房 / 刚加入的房）再加入队友的小队；
      // 若自己是房主且房内已有其他队员，则不自动解散，返回 already_in_room 以免误伤队友。
      if (st.role) {
        if (!body.auto) return { ok: false, error: 'already_in_room', hint: '当前已在小队中，请先离开' };
        if (st.role === 'host' && st.members && st.members.size > 1) {
          return { ok: false, error: 'already_in_room', hint: '你正在主持一个有队友的小队，请先解散再加入其他小队' };
        }
        try { leave(); } catch (_) {}
      }

      // 1) LAN HTTP（手填 IP:端口 + 小队码；3s 超时）
      if (manual) {
        const name = S.cleanText(id.alias, 24) || ('队员-' + id.memberId.slice(-4));
        const lnk = new LanLink({
          hostPort: { host: manual.host, port: manual.port },
          code: manual.code, roomId: '', memberId: id.memberId, name, version, log,
          onRoom: (room) => memberRoomReceived(room, 'lan'),
          onEvent: (ev) => memberLocalEvent(ev),
          onKicked: (ev) => memberKicked(ev),
          onDisbanded: (ev) => memberDisbanded(ev),
          onAudio: (msg) => onInboundAudio(msg),
          onFatal: (code, hint) => memberLost('host_lost', hint || '与房主的连接已断开'),
        });
        let resp;
        try {
          resp = await lnk.hello(3000);
        } catch (e) {
          if (e.code === 'bad_code') return { ok: false, error: 'bad_code', hint: '小队码或房间不匹配，请核对房主的小队码' };
          if (e.code === 'room_full') return { ok: false, error: 'room_full', hint: '房主的小队已满（仅旧版本房主可能限制人数）' };
          if (e.code === 'rate_limited') return { ok: false, error: 'unreachable', hint: '尝试次数过多，请 60 秒后再试' };
          if (e.code === 'bad_request') return { ok: false, error: 'bad_request', hint: '房主拒绝了请求格式' };
          return { ok: false, error: 'unreachable', hint: `无法连接房主 ${manual.host}:${manual.port}：请确认地址与端口、双方在同一局域网、房主防火墙允许 TCP ${manual.port}` };
        }
        // 成功
        st.role = 'member';
        st.roomId = resp.room.roomId;
        st.roomName = resp.room.roomName || '';
        st.maxMembers = MAX_MEMBERS; // v3：0 = 无上限
        st.code = manual.code;
        st.hostId = String(resp.hostId || resp.room.hostId || '');
        st.hostPubB64 = '';
        st.transport = 'lan';
        st.invite = null;
        st.udpPort = 0;
        link = lnk;
        memberSetupCommon();
        st.lastRoom = resp.room;
        st.lastRoomAt = Date.now();
        link.startEvents();
        memberStartTimers();
        pushUiRoom();
        scheduleRadioSync();
        log(`[squad] joined ${st.roomId} via lan ${manual.host}:${manual.port}`);
        return getState();
      }

      // 2) 邀请码 → LAN HTTP（同网段自动并行尝试）与 UDP P2P / 中继（20s）竞速，谁先连上走谁
      const keyPair = C.generateKeyPair();
      const name = S.cleanText(id.alias, 24) || ('队员-' + id.memberId.slice(-4));
      const relayAddr = inv.relay || id.relay || st.relayFromEnv || '';
      // v8：邀请码带 cl=1 → 并行启用云端中继通道（只做出站连接，不依赖 NAT 类型 / 打洞）
      let cloudMember = null;
      if (cloudEnabledByEnv() && inv.cl && !relayAddr) {
        cloudMember = new CloudLink({
          roomId: inv.r, code: inv.c, peerId: id.memberId, isHost: false, log,
          onState: (s) => log(`[squad] cloud ${s} room=${inv.r}`),
          onMessage: (buf) => { if (udpMember) { try { udpMember._onMessage(buf, { viaRelay: true }); } catch (_) {} } },
        });
      }
      const newUdp = () => new UdpMember({
        roomId: inv.r, code: inv.c, memberId: id.memberId, name, version,
        privRaw: keyPair.privRaw, pubRaw: keyPair.pubRaw,
        hostId: inv.id, hostPubB64: inv.pk,
        candidates: inv.ep, relayAddr, port: 0, log, cloud: cloudMember,
        onRoom: (room, transport) => memberRoomReceived(room, transport),
        onEvent: (ev) => memberLocalEvent(ev),
        onKicked: (ev) => memberKicked(ev),
        onDisbanded: (ev) => memberDisbanded(ev),
        onLatency: (ms) => { /* 房主侧 latency 已由房主测量下发 */ },
        onAudio: (msg) => onInboundAudio(msg),
      });
      const um = newUdp();
      udpMember = um;
      log(`[squad] join transport init: cloud=${cloudMember ? 'on' : 'off'} inv_cl=${inv.cl ? 1 : 0} relay=${relayAddr || '-'}`);
      let udpWon = false;
      let lanReady = null;
      // LAN 候选：邀请码里的私网 IPv4 端点（房主的局域网 IP），用房主 LAN HTTP 端口直连（同 Wi-Fi 秒连）
      const lanCands = [];
      try {
        const hp2 = Number(inv.hp) > 0 && Number(inv.hp) < 65536 ? Number(inv.hp) : httpPort;
        for (const ep of (inv.ep || [])) {
          const p = C.parseHostPort(ep);
          if (p && isPrivateHost(p.host) && !lanCands.some((x) => x.host === p.host)) lanCands.push({ host: p.host, port: hp2 });
        }
      } catch (_) {}
      const lanP = (async () => {
        for (const cand of lanCands) {
          if (udpWon) return null;
          let lnk = null;
          try {
            lnk = new LanLink({
              hostPort: cand, code: inv.c, roomId: inv.r, memberId: id.memberId, name, version, log,
              onRoom: (room) => memberRoomReceived(room, 'lan'),
              onEvent: (ev) => memberLocalEvent(ev),
              onKicked: (ev) => memberKicked(ev),
              onDisbanded: (ev) => memberDisbanded(ev),
              onAudio: (msg) => onInboundAudio(msg),
              onFatal: (code, hint) => memberLost('host_lost', hint || '与房主的连接已断开'),
            });
            const resp = await lnk.hello(2500);
            if (resp && resp.room) {
              if (udpWon) { try { lnk.close(); } catch (_) {} return null; }
              lanReady = lnk;
              return { lnk, resp, cand };
            }
          } catch (_) {}
          try { if (lnk) lnk.close(); } catch (_) {}
        }
        return null;
      })();
      // v4：先按协议走 UDP P2P / 中继；失败后自动回退尝试邀请码里的同网段 LAN 端点（同 Wi-Fi 时兜底，无需玩家手填 IP）
      let udpRes = null;
      let udpErr = null;
      try { udpRes = await um.start(20000); } catch (e) { udpErr = e || {}; }
      if (!udpRes) {
        const hard = udpErr.code === 'room_full' || udpErr.code === 'bad_code';
        let w = null;
        try { if (!hard) w = await lanP.catch(() => null); } catch (_) {}
        if (!w) {
          try { um.close(); } catch (_) {}
          udpMember = null;
          if (udpErr.code === 'room_full') return { ok: false, error: 'room_full', hint: udpErr.hint || '房主的小队已满（仅旧版本房主可能限制人数）' };
          if (udpErr.code === 'bad_code') return { ok: false, error: 'bad_code', hint: udpErr.hint || '小队码或邀请码不匹配' };
          return { ok: false, error: 'p2p_failed', hint: udpErr.hint || '未能与房主建立连接：请确认双方网络，或让房主配置自建中继（SB_SQUAD_RELAY_ADDR）后再试。' };
        }
        const { lnk, resp, cand } = w;
        try { um.close(); } catch (_) {}
        udpMember = null;
        st.role = 'member';
        st.roomId = resp.room.roomId;
        st.roomName = resp.room.roomName || inv.n || '';
        st.maxMembers = MAX_MEMBERS;
        st.code = inv.c;
        st.hostId = String(resp.hostId || resp.room.hostId || inv.id);
        st.hostPubB64 = inv.pk;
        st.transport = 'lan';
        st.invite = null;
        st.udpPort = 0;
        link = lnk;
        memberSetupCommon();
        st.lastRoom = resp.room;
        st.lastRoomAt = Date.now();
        link.startEvents();
        memberStartTimers();
        pushUiRoom();
        scheduleRadioSync();
        log(`[squad] joined ${st.roomId} via lan ${cand.host}:${cand.port} (auto fallback from invite, ${lanCands.length} candidate(s))`);
        return getState();
      }
      {
        udpWon = true;
        if (lanReady) { try { lanReady.close(); } catch (_) {} lanReady = null; }
        const res = udpRes;
        const um2 = um;
        st.role = 'member';
        st.roomId = inv.r;
        st.roomName = (st.lastRoom && st.lastRoom.roomName) || inv.n || '';
        st.code = inv.c;
        st.hostId = inv.id;
        st.hostPubB64 = inv.pk;
        st.transport = res.transport || 'p2p';
        st.invite = null;
        st.udpPort = 0;
        memberSetupCommon();
        memberStartTimers();
        if (!st.lastRoom && um2.lastRoom) {
          // 首份 room 快照在 start() 解析前已到达（当时 role 尚未切到 member，回调被忽略），这里补回填
          st.lastRoom = um2.lastRoom;
          st.roomName = st.lastRoom.roomName || st.roomName;
          st.lastRoomAt = Date.now();
        }
        pushUiRoom();
        scheduleRadioSync();
        log(`[squad] joined ${st.roomId} via ${st.transport} (${res.transport === 'relay' ? 'relay' : 'p2p'})`);
        return getState();
      }
    } finally {
      st.joining = false;
    }
  }

  function leave() {
    if (!st.role) return Object.assign({ ok: true }, getState());
    if (st.role === 'host') {
      const now = Date.now();
      const ev = { v: 1, roomId: st.roomId, ts: now, type: 'room.disbanded', memberId: st.hostId, name: selfName('房主'), state: 'offline' };
      pushUiEvent(ev);
      if (udpHost) { try { udpHost.disband(ev); } catch (_) {} }
      for (const cl of remoteClients) {
        try { cl.res.write('event: squad_event\ndata: ' + JSON.stringify(ev) + '\n\n'); } catch (_) {}
        try { cl.res.end(); } catch (_) {}
        if (cl.hb) clearInterval(cl.hb);
      }
      const oldRoomId = st.roomId;
      pushUiClosed('disbanded', '小队已解散');
      resetRoomState();
      st.roomId = oldRoomId;
      log(`[squad] room disbanded ${oldRoomId}`);
      return getState();
    }
    // member
    if (link) {
      const l = link; link = null;
      l.leave().catch(() => {});
    }
    if (udpMember) { const u = udpMember; udpMember = null; try { u.leave(); } catch (_) {} }
    pushUiClosed('left', '已离开小队');
    resetRoomState();
    log('[squad] member left room');
    return getState();
  }

  function rotate() {
    if (st.role !== 'host') return { ok: false, error: 'not_host', hint: '只有房主可以重新生成小队码' };
    const old = st.code;
    for (let i = 0; i < 8; i++) {
      const c = S.genCode();
      if (c !== old) { st.code = c; break; }
    }
    refreshInvite(true);
    log(`[squad] rotated code ${old} -> ${st.code}`);
    return getState();
  }

  function kick(body) {
    if (st.role !== 'host') return { ok: false, error: 'not_host', hint: '只有房主可以踢出成员' };
    const memberId = String((body && body.memberId) || '');
    if (!memberId) return { ok: false, error: 'bad_request', hint: '缺少 memberId' };
    if (memberId === st.hostId) return { ok: false, error: 'bad_request', hint: '不能踢出房主自己' };
    const m = st.members.get(memberId);
    if (!m) return { ok: false, error: 'not_found', hint: '成员不存在' };
    const ev = { v: 1, roomId: st.roomId, ts: Date.now(), type: 'member.kicked', memberId: m.id, name: m.name, state: 'offline' };
    pushUiEvent(ev);
    for (const cl of remoteClients) {
      if (cl.memberId === memberId) {
        try { cl.res.write('event: squad_event\ndata: ' + JSON.stringify(ev) + '\n\n'); } catch (_) {}
        try { cl.res.end(); } catch (_) {}
        if (cl.hb) clearInterval(cl.hb);
      } else {
        try { cl.res.write('event: squad_event\ndata: ' + JSON.stringify(ev) + '\n\n'); } catch (_) {}
      }
    }
    for (const cl of Array.from(remoteClients)) if (cl.memberId === memberId) remoteClients.delete(cl);
    if (udpHost) udpHost.kickPeer(memberId, ev);
    st.members.delete(memberId);
    log(`[squad] kicked ${memberId}`);
    flushNow();
    return getState();
  }

  function config(body) {
    body = body && typeof body === 'object' ? body : {};
    const patch = {};
    if (typeof body.alias === 'string') patch.alias = body.alias;
    // v2：位置始终共享，shareLocation 参数仅保留兼容（不再生效）
    // v3：人数无上限，body.maxMembers 入参忽略（RoomSnapshot.maxMembers 恒为 0）
    if (typeof body.squadVoiceAlerts === 'boolean') patch.squadVoiceAlerts = body.squadVoiceAlerts;
    const id = S.updateIdentity(patch);
    if (st.role === 'host') {
      // 房主自身名字（无 playerName 时）立即生效
      const m = st.members.get(st.hostId);
      const pn = collector && collector.lastFrame && collector.lastFrame.actor && collector.lastFrame.actor.state
        ? S.cleanText(collector.lastFrame.actor.state.playerName, 24) : '';
      if (m && !pn && id.alias) m.name = id.alias;
    }
    return Object.assign({ ok: true, alias: id.alias, shareLocation: id.shareLocation, squadVoiceAlerts: id.squadVoiceAlerts }, getState());
  }

  async function setRelay(body) {
    body = body && typeof body === 'object' ? body : {};
    const addr = S.cleanRelay(body.relay);
    if (body.relay && !addr) return { ok: false, error: 'bad_request', hint: '中继地址格式应为 host:port（例如 203.0.113.5:8788）' };
    S.updateIdentity({ relay: addr });
    st.relayAddr = addr;
    if (st.role === 'host') {
      if (udpHost) { try { await udpHost.setRelay(addr); } catch (_) {} }
      refreshInvite(true);
    } else if (st.role === 'member' && udpMember) {
      try { await udpMember.setRelay(addr); } catch (_) {}
    }
    return Object.assign({ ok: true, relay: addr }, getState());
  }

  function getInvite() {
    if (st.role !== 'host') return { ok: false, error: 'not_host', hint: '只有房主可以查看邀请码' };
    return { ok: true, invite: st.invite, roomId: st.roomId, code: st.code, expiresAt: st.inviteExp };
  }

  function getState() {
    return {
      ok: true,
      enabled: true,
      role: st.role,
      room: uiRoom(),
      selfId: st.role === 'host' ? st.hostId : (st.role === 'member' ? st.memberId : null),
      invite: st.role === 'host' ? st.invite : null,
      transport: st.role === 'host' ? 'local' : (st.role === 'member' ? st.transport : null),
      udpPort: st.role === 'host' ? st.udpPort : 0,
      code: st.role === 'host' ? st.code : null,
      relay: st.relayAddr || '',
      error: st.error || '',
      hint: st.errorHint || '',
      radio: radioState(),
    };
  }

  // -------------------------------------------------------------------------
  // 遥测帧入口（server.js 每帧调用；2Hz 节流在 pump 内）
  // -------------------------------------------------------------------------
  function onFrame(frame) {
    if (!st.role || !collector || !frame) return;
    collector.ingest(frame, Date.now());
  }

  // -------------------------------------------------------------------------
  // 中继服务器
  // -------------------------------------------------------------------------
  async function startRelayServer() {
    if (relayServer) return { ok: true, port: relayServer.boundPort };
    const rs = new RelayServer({ port: udpPortEnv, log });
    try {
      const r = await rs.start();
      relayServer = rs;
      return { ok: true, port: r.port };
    } catch (e) {
      log(`[squad-relay] 启动失败：${e.code || e.message}`);
      return { ok: false, error: e.code || e.message };
    }
  }

  function shutdown() {
    try {
      if (st.role === 'host') {
        const ev = { v: 1, roomId: st.roomId, ts: Date.now(), type: 'room.disbanded', memberId: st.hostId, name: selfName('房主'), state: 'offline' };
        if (udpHost) udpHost.disband(ev);
        for (const cl of remoteClients) {
          try { cl.res.write('event: squad_event\ndata: ' + JSON.stringify(ev) + '\n\n'); } catch (_) {}
          try { cl.res.end(); } catch (_) {}
        }
      } else if (st.role === 'member') {
        if (link) { try { link.close(); } catch (_) {} }
        if (udpMember) { try { udpMember.leave(); } catch (_) {} }
      }
    } catch (_) {}
    if (relayServer) { try { relayServer.stop(); } catch (_) {} relayServer = null; }
    resetRoomState();
  }

  return {
    // 生命周期
    onFrame, shutdown, startRelayServer,
    // 本地 API
    getState, create, join, leave, rotate, kick, config, setRelay, getInvite,
    // v2 对讲机（本机）
    setRadio, radioState, audioDevices, setVoicePttBusy, onLocalRadioAudio,
    // 远程 LAN API（server.js 负责解析 HTTP body / 限流返回）
    remoteHello, remoteSummary, remoteEvents, remoteLeave, remoteAudio,
    // 主 /events 补发用
    uiRoom,
    // 测试辅助
    _internals: { st, remoteFails },
  };
}

module.exports = { createSquad, EVENT_MIN_GAP, STALE_MS, OFFLINE_MS, INVITE_TTL_MS, MAX_MEMBERS, isValidPcmB64 };