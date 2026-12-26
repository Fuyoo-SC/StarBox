'use strict';
/*
 * StarBox 17.0.6Beta 小队 · MemberSummary 摘要派生 / 白名单过滤 / 状态派生
 * ---------------------------------------------------------------------------
 * 依据 docs/squad-protocol.md 第 3 / 4 节：
 *   - 只从 20Hz 遥测帧里抽取白名单字段，绝不上报 uecBalance / crimeStat /
 *     trackedContract / jurisdiction / 坐标 / seatName / 原始帧 / 任何 token。
 *   - 船名 / className 的座位后缀清洗与 Android Snapshot.cleanVehicleName /
 *     cleanVehicleClass 保持一致。
 *   - downed / dead 由 game events 状态机维护，hello / 重连时归零。
 */
const { cleanText } = require('./squad-state');

const MAX_SUMMARY_BYTES = 8192;

// ---------------------------------------------------------------------------
// 数值 / 字符串清洗
// ---------------------------------------------------------------------------
function clamp01(v) {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return Math.min(1, Math.max(0, n));
}

function finiteNum(v, def) {
  if (v === null || v === undefined || v === '') return def;
  const n = Number(v);
  return Number.isFinite(n) ? n : def;
}

function nonNegInt(v, def) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return def;
  return Math.min(Math.floor(n), 0x7fffffff);
}

// ---------------------------------------------------------------------------
// 载具名清洗（与 Android Snapshot.java 一致）
// ---------------------------------------------------------------------------
const SEAT_ROLE_TOKENS = new Set([
  'seat', 'pilot', 'copilot', 'co', 'driver', 'driverseat',
  'gunner', 'operator', 'turret', 'remote', 'passenger',
  'crew', 'control', 'left', 'right', 'front', 'rear',
  'main', 'top', 'bottom', 'entry', 'exit', 'suit',
  'seatdashboard', 'seatdash', 'dashboard',
]);

function isSeatRoleToken(tok) {
  const t = String(tok == null ? '' : tok).toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!t || /^\d+$/.test(t)) return true;
  return SEAT_ROLE_TOKENS.has(t);
}

/** RSI_Aurora_Mk2_SeatDashboard → RSI_Aurora_Mk2；RSI_Galaxy_Pilot_SeatDashboard → RSI_Galaxy */
function cleanVehicleClass(raw) {
  const c = String(raw == null ? '' : raw).trim();
  if (!c) return '';
  const parts = c.split('_');
  let end = parts.length;
  while (end > 1 && isSeatRoleToken(parts[end - 1])) end--;
  if (end === parts.length) return c;
  return parts.slice(0, end).join('_');
}

const DASHBOARD_TAIL_RE = /[\s_-]*(?:pilot[\s_-]*)?(?:seat[\s_-]*dashboard|seatdashboard|seat[\s_-]*dash|dashboard)\s*$/i;

/** 去掉尾部 "SeatDashboard / Pilot SeatDashboard / Pilot_SeatDashboard / Dashboard"，只取首行。 */
function cleanVehicleName(raw) {
  let s = String(raw == null ? '' : raw).split(/\r?\n/)[0].trim();
  if (!s) return '';
  let prev;
  do {
    prev = s;
    s = s.replace(DASHBOARD_TAIL_RE, '').trim();
  } while (s && s !== prev);
  return s;
}

/** VEHICLE_TYPE_SPACESHIP → SPACESHIP */
function shipType(type) {
  const s = String(type == null ? '' : type).trim();
  if (!s) return '';
  const parts = s.split('_').filter(Boolean);
  return parts.length ? parts[parts.length - 1] : '';
}

// ---------------------------------------------------------------------------
// 帧 → 摘要片段
// ---------------------------------------------------------------------------
function actorState(frame) {
  return (frame && frame.actor && frame.actor.state) || null;
}

function deriveName(frame, alias, id) {
  const st = actorState(frame);
  const pn = st ? cleanText(st.playerName, 24) : '';
  if (pn) return pn;
  const al = cleanText(alias, 24);
  if (al) return al;
  return '队员-' + String(id || '').slice(-4);
}

function deriveLocomotion(frame) {
  const st = actorState(frame);
  const loco = st && st.locomotion ? shipType(st.locomotion) : '';
  return cleanText(loco, 24);
}

function deriveLocation(frame) {
  // v2：位置始终共享（不再受 identity.shareLocation 门控）。
  // 取 actor.location.hierarchy 末项 displayName，≤48 字符；"" 表示未知。
  const st = actorState(frame);
  const loc = st && st.location;
  const hier = loc && Array.isArray(loc.hierarchy) ? loc.hierarchy : [];
  if (!hier.length) return '';
  const last = hier[hier.length - 1];
  const name = last && typeof last === 'object' ? last.displayName : '';
  return cleanText(name, 48);
}

const SHIP_MODES = ['SCM', 'NAV', 'STEALTH'];

/** vehicle.state.masterMode.mode → "SCM" | "NAV" | "STEALTH" | ""（未知/缺失） */
function normalizeMasterMode(raw) {
  const s = String(raw == null ? '' : raw).trim().toUpperCase();
  if (!s) return '';
  if (s === 'VEHICLE_MASTER_MODE_SCM' || s === 'SCM') return 'SCM';
  if (s === 'VEHICLE_MASTER_MODE_NAVIGATION' || s === 'VEHICLE_MASTER_MODE_NAV' || s === 'NAVIGATION' || s === 'NAV') return 'NAV';
  if (s === 'VEHICLE_MASTER_MODE_STEALTH' || s === 'STEALTH') return 'STEALTH';
  return '';
}

function deriveShip(frame) {
  const v = frame && frame.vehicle && frame.vehicle.state;
  if (!v || typeof v !== 'object') return null;
  const cls = cleanVehicleClass(v.className);
  const name = cleanVehicleName(v.name) || cls;
  const sh = v.shields && typeof v.shields === 'object' ? v.shields : null;
  const faces = sh && Array.isArray(sh.faces) ? sh.faces.slice(0, 4).map(clamp01) : [];
  let landed = null;
  if (v.flight && v.flight.state && typeof v.flight.state.isLanded === 'boolean') landed = v.flight.state.isLanded;
  let quantum = null;
  const qt = v.quantumTravel;
  if (qt && typeof qt === 'object') {
    let dest = '';
    if (typeof qt.destination === 'string') dest = qt.destination;
    else if (qt.destination && typeof qt.destination === 'object') dest = qt.destination.displayName || qt.destination.id || '';
    quantum = {
      state: cleanText(qt.state, 48),
      dest: cleanText(dest, 48),
      etaSeconds: (() => {
        const n = finiteNum(qt.etaSeconds, null);
        return n === null ? null : Math.max(0, n);
      })(),
    };
  }
  const mm = v.masterMode;
  const modeRaw = mm && typeof mm === 'object' ? mm.mode : mm;
  return {
    name: cleanText(name, 48),
    className: cleanText(cls, 48),
    maker: cleanText(v.manufacturer, 48),
    type: cleanText(shipType(v.type), 24),
    mode: normalizeMasterMode(modeRaw),
    health: clamp01(v.health),
    shield: clamp01(sh ? sh.level : null),
    faces,
    landed,
    quantum,
  };
}

function gaugeRatio(g) {
  if (!g || typeof g !== 'object') return null;
  const cur = finiteNum(g.current, null);
  const max = finiteNum(g.max, null);
  if (cur === null || max === null || !(max > 0)) return null;
  return clamp01(cur / max);
}

/** 血药浓度（BDL）：actor.vitals.intoxicationLevel / 100 → 0..1；兼容 {current,max} 形式；无数据 null。 */
function drugRatio(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'object') return gaugeRatio(v);
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return clamp01(n / 100);
}

/** 环境辐射：原始 ambientRadiationRate（>0.1 视为异常）；负值/非数值 → null。 */
function radiationRate(v) {
  const n = finiteNum(v, null);
  if (n === null || n < 0) return null;
  return Math.min(1e6, n);
}

function deriveVitals(frame) {
  const a = frame && frame.actor;
  const vit = a && a.vitals;
  const env = a && a.environment;
  const hasVit = vit && typeof vit === 'object';
  const hasEnv = env && typeof env === 'object';
  if (!hasVit && !hasEnv) return null;
  const v = hasVit ? vit : {};
  return {
    health: gaugeRatio(v.health),
    oxygen: gaugeRatio(v.oxygen),
    hunger: gaugeRatio(v.hunger),
    thirst: gaugeRatio(v.thirst),
    drug: drugRatio(v.intoxicationLevel),
    radiation: hasEnv ? radiationRate(env.ambientRadiationRate) : null,
  };
}

// ---------------------------------------------------------------------------
// downed / dead 状态机
// ---------------------------------------------------------------------------
function applyEventState(state, frame) {
  const list = frame && frame.events && Array.isArray(frame.events.events) ? frame.events.events : [];
  for (const ev of list) {
    const t = String((ev && ev.type) || '');
    if (!t) continue;
    if (t.endsWith('ACTOR_DOWNED')) { state.downed = true; state.dead = false; }
    else if (t.endsWith('ACTOR_DEAD')) { state.dead = true; state.downed = false; }
    else if (t.endsWith('ACTOR_RESPAWN')) { state.downed = false; state.dead = false; }
  }
  return state;
}

// ---------------------------------------------------------------------------
// 采集器：本地桥接维护一份，2Hz 取 build() 得到待上报摘要
// ---------------------------------------------------------------------------
class SummaryCollector {
  constructor(opts = {}) {
    this.id = opts.id || '';
    this.role = opts.role || 'member';
    this.getAlias = opts.getAlias || (() => '');
    // v2：getShareLocation 保留签名但不再门控位置；改由 getRadio 提供对讲机 micOn/speakerOn
    this.getRadio = opts.getRadio || (() => ({ micOn: true, speakerOn: true }));
    this.downed = false;
    this.dead = false;
    this.lastFrame = null;
    this.lastFrameAt = 0;
  }

  /** hello / 重连时归零。 */
  reset() {
    this.downed = false;
    this.dead = false;
    this.lastFrame = null;
    this.lastFrameAt = 0;
  }

  ingest(frame, now) {
    if (!frame || typeof frame !== 'object') return;
    const t = now || Date.now();
    this.lastFrame = frame;
    this.lastFrameAt = t;
    applyEventState(this, frame);
  }

  /** 帧超过 4 秒未更新（游戏断线/无帧）时返回 null：不报假数据，让对端自然 stale/offline。 */
  build(now) {
    const t = now || Date.now();
    if (!this.lastFrame || t - this.lastFrameAt > 4000) return null;
    const frame = this.lastFrame;
    const id = this.id;
    let r = null;
    try { r = this.getRadio() || null; } catch (_) { r = null; }
    return {
      v: 1,
      id,
      name: deriveName(frame, this.getAlias(), id),
      role: this.role === 'host' ? 'host' : 'member',
      ts: t,
      rev: 0,
      locomotion: deriveLocomotion(frame),
      location: deriveLocation(frame),
      ship: deriveShip(frame),
      vitals: deriveVitals(frame),
      downed: !!this.downed,
      dead: !!this.dead,
      micOn: !(r && r.micOn === false),
      speakerOn: !(r && r.speakerOn === false),
    };
  }
}

// ---------------------------------------------------------------------------
// 房主服务端白名单过滤（按协议逐字段重建，丢弃任何额外字段）
// ---------------------------------------------------------------------------
const ID_RE = /^[hm]_[0-9a-f]{8}$/;

function sanitizeShip(raw) {
  if (!raw || typeof raw !== 'object') return null;
  let quantum = null;
  if (raw.quantum && typeof raw.quantum === 'object') {
    const eta = finiteNum(raw.quantum.etaSeconds, null);
    quantum = {
      state: cleanText(raw.quantum.state, 48),
      dest: cleanText(raw.quantum.dest, 48),
      etaSeconds: eta === null ? null : Math.max(0, eta),
    };
  }
  const faces = Array.isArray(raw.faces) ? raw.faces.slice(0, 4).map(clamp01) : [];
  return {
    name: cleanText(raw.name, 48),
    className: cleanText(raw.className, 48),
    maker: cleanText(raw.maker, 48),
    type: cleanText(raw.type, 24),
    mode: normalizeMasterMode(raw.mode),
    health: clamp01(raw.health),
    shield: clamp01(raw.shield),
    faces,
    landed: typeof raw.landed === 'boolean' ? raw.landed : null,
    quantum,
  };
}

function sanitizeVitals(raw) {
  if (!raw || typeof raw !== 'object') return null;
  return {
    health: clamp01(raw.health),
    oxygen: clamp01(raw.oxygen),
    hunger: clamp01(raw.hunger),
    thirst: clamp01(raw.thirst),
    drug: clamp01(raw.drug),
    radiation: radiationRate(raw.radiation),
  };
}

function sanitizeSummary(input) {
  if (!input || typeof input !== 'object') return null;
  const id = String(input.id || '').trim();
  if (!ID_RE.test(id)) return null;
  return {
    v: 1,
    id,
    name: cleanText(input.name, 24) || ('队员-' + id.slice(-4)),
    role: input.role === 'host' ? 'host' : 'member',
    ts: nonNegInt(input.ts, Date.now()),
    rev: nonNegInt(input.rev, 0),
    locomotion: cleanText(input.locomotion, 24),
    location: cleanText(input.location, 48),
    ship: sanitizeShip(input.ship),
    vitals: sanitizeVitals(input.vitals),
    downed: !!input.downed,
    dead: !!input.dead,
    micOn: typeof input.micOn === 'boolean' ? input.micOn : true,
    speakerOn: typeof input.speakerOn === 'boolean' ? input.speakerOn : true,
  };
}

function summaryBytes(summary) {
  try { return Buffer.byteLength(JSON.stringify(summary), 'utf8'); } catch (_) { return Infinity; }
}

// ---------------------------------------------------------------------------
// 状态派生 / 排序（房主计算，端只显示）
// ---------------------------------------------------------------------------
const STATE_RANK = { downed: 0, dead: 1, critical: 2, hurt: 3, ok: 4, offline: 5 };

/** v2：巡航（NAV）模式不参与战斗判定，护盾不触发 critical/hurt（只看船体与生命）。 */
function isNavMode(m) {
  return !!(m && m.ship && m.ship.mode === 'NAV');
}

function deriveState(m) {
  if (!m || !m.online) return 'offline';
  if (m.dead) return 'dead';
  if (m.downed) return 'downed';
  const sh = m.ship ? m.ship.health : null;
  const vh = m.vitals ? m.vitals.health : null;
  const ss = isNavMode(m) ? null : (m.ship ? m.ship.shield : null);
  if ((sh !== null && sh !== undefined && sh <= 0.25)
    || (vh !== null && vh !== undefined && vh <= 0.25)
    || (ss !== null && ss !== undefined && ss <= 0.05)) return 'critical';
  if ((sh !== null && sh !== undefined && sh <= 0.6)
    || (vh !== null && vh !== undefined && vh <= 0.6)
    || (ss !== null && ss !== undefined && ss <= 0.3)) return 'hurt';
  return 'ok';
}

function memberSort(a, b) {
  const ah = a.role === 'host' ? 0 : 1;
  const bh = b.role === 'host' ? 0 : 1;
  if (ah !== bh) return ah - bh;
  const ar = STATE_RANK[a.state] === undefined ? 9 : STATE_RANK[a.state];
  const br = STATE_RANK[b.state] === undefined ? 9 : STATE_RANK[b.state];
  if (ar !== br) return ar - br;
  const au = Number(a.updatedAt) || 0;
  const bu = Number(b.updatedAt) || 0;
  if (au !== bu) return bu - au;
  return String(a.name || '').localeCompare(String(b.name || ''));
}

/** 量子跃迁中判定（v3，对齐 StarBox 17.0.6Sigma 星动栏）：只有真正跃迁才算 —— state 以 TRAVELING 结尾或等于 TRAVEL；ALIGN/SPOOL/CALIB/IDLE/OFF/COOLDOWN 均不算。 */
function quantumTraveling(q) {
  const s = String((q && q.state) || '').trim().toUpperCase();
  return s.endsWith('TRAVELING') || s === 'TRAVEL';
}

/** 临近到达（etaSeconds <= 2.5；无 ETA / null 视为未知，不算临近到达）。 */
function quantumNearArrival(q) {
  const eta = q ? finiteNum(q.etaSeconds, null) : null;
  return eta !== null && eta <= 2.5;
}

/** 事件触发判定：prev/next 是成员数据（含 ship（含 quantum）/vitals/downed/dead）。返回应产生的 SquadEvent type 列表。 */
function detectMemberEvents(prev, next) {
  const out = [];
  const p = prev || {};
  if (!p.downed && next.downed) out.push('member.downed');
  if (!p.dead && next.dead) out.push('member.dead');
  if ((p.downed || p.dead) && !next.downed && !next.dead) out.push('member.respawn');
  const pH = p.ship ? p.ship.health : null;
  const nH = next.ship ? next.ship.health : null;
  if (nH !== null && nH !== undefined && nH <= 0.25 && !(pH !== null && pH !== undefined && pH <= 0.25)) out.push('member.low_hull');
  // v2：巡航（NAV）不报护盾告警；从 NAV 切回 SCM/STEALTH/"" 时若护盾已低于阈值则重新告警一次
  const pMode = p.ship ? p.ship.mode : '';
  const nMode = next.ship ? next.ship.mode : '';
  const pS = p.ship ? p.ship.shield : null;
  const nS = next.ship ? next.ship.shield : null;
  if (nMode !== 'NAV' && nS !== null && nS !== undefined && nS <= 0.05) {
    const prevLow = pMode !== 'NAV' && pS !== null && pS !== undefined && pS <= 0.05;
    if (!prevLow) out.push('member.shield_break');
  }
  // v3：量子跃迁中断（对齐 17.0.6Sigma 星动栏「跃迁被打断」启发式）
  // 上一帧真正跃迁中且非临近到达（etaSeconds > 2.5 或无 ETA）→ 当前帧不再跃迁且不是正常抵达（state 含 COOLDOWN）→ 触发一次。
  // 校准/对齐阶段（ALIGN/SPOOL/CALIB/IDLE/OFF）不算跃迁中，也不触发；当前帧无 quantum 视为不再跃迁（非 COOLDOWN）→ 触发。
  const pQ = p.ship && p.ship.quantum && typeof p.ship.quantum === 'object' ? p.ship.quantum : null;
  const nQ = next.ship && next.ship.quantum && typeof next.ship.quantum === 'object' ? next.ship.quantum : null;
  if (pQ) {
    const wasJump = quantumTraveling(pQ) && !quantumNearArrival(pQ);
    const nowJump = nQ ? quantumTraveling(nQ) : false;
    const arrived = String((nQ && nQ.state) || '').toUpperCase().includes('COOLDOWN');
    if (wasJump && !nowJump && !arrived) out.push('member.quantum_interrupt');
  }
  return out;
}

module.exports = {
  MAX_SUMMARY_BYTES,
  clamp01,
  cleanVehicleName,
  cleanVehicleClass,
  shipType,
  SHIP_MODES,
  normalizeMasterMode,
  drugRatio,
  radiationRate,
  deriveName,
  deriveLocomotion,
  deriveLocation,
  deriveShip,
  deriveVitals,
  applyEventState,
  SummaryCollector,
  sanitizeShip,
  sanitizeVitals,
  sanitizeSummary,
  summaryBytes,
  STATE_RANK,
  deriveState,
  memberSort,
  quantumTraveling,
  quantumNearArrival,
  detectMemberEvents,
};