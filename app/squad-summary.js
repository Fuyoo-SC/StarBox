'use strict';
/*
 * StarBox 17.0.6 小队 · MemberSummary 摘要派生 / 白名单过滤 / 状态派生
 * ---------------------------------------------------------------------------
 * 依据 docs/squad-protocol.md 第 3 / 4 节：
 *   - 只从 20Hz 遥测帧里抽取白名单字段，绝不上报 uecBalance / crimeStat /
 *     trackedContract / jurisdiction / 坐标 / seatName / 原始帧 / 任何 token。
 *   - 船名 / className 的座位后缀清洗与 Android Snapshot.cleanVehicleName /
 *     cleanVehicleClass 保持一致。
 *   - downed / dead 由 game events 状态机维护，hello / 重连时归零。
 */
const { cleanText } = require('./squad-state');
const mapLocator = require('./map-locator');

function cleanMapFix(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  if (raw.kind !== 'exact' && raw.kind !== 'system' && raw.kind !== 'route') return null;
  const system = cleanText(raw.system, 24);
  const kind = raw.kind;
  const nodeId = cleanText(raw.nodeId, 64);
  const name = cleanText(raw.name, 48);
  const state = ['idle', 'travel', 'calibrating', 'spooling'].includes(raw.state) ? raw.state : 'idle';
  const x = Number(raw.x), y = Number(raw.y);
  if (!system && !nodeId) return null;
  if (!Number.isFinite(x) || !Number.isFinite(y) || x < 0 || x > 1 || y < 0 || y > 1) return null;
  const ts = Number.isSafeInteger(raw.ts) && raw.ts > 0 ? raw.ts : 0;
  const out = { kind, system, nodeId, name, x: Math.round(x * 1e6) / 1e6, y: Math.round(y * 1e6) / 1e6, state, ts };
  if (kind === 'route') {
    // 17.0.6-Alpha1261231_2 #10：跃迁途中 / 中断点 —— 星桥沿「出发地 → 目的地」直线按剩余距离推算出的位置
    // （不是遥测原始坐标，遥测本身没有坐标），各端星图据此把成员画在跃迁线上而不是恒星上。
    const wx = Number(raw.wx), wy = Number(raw.wy), wz = Number(raw.wz), progress = Number(raw.progress);
    if (![wx, wy, wz].every(Number.isFinite) || !Number.isFinite(progress) || progress < 0 || progress > 1) return null;
    const remaining = Number(raw.remainingM);
    out.wx = Math.round(wx); out.wy = Math.round(wy); out.wz = Math.round(wz);
    out.progress = Math.round(progress * 1000) / 1000;
    out.remainingM = Number.isFinite(remaining) && remaining >= 0 ? Math.round(remaining) : null;
    out.from = cleanText(raw.from, 64); out.to = cleanText(raw.to, 64);
    out.routeState = raw.routeState === 'interrupted' ? 'interrupted' : 'travel';
  }
  return out;
}

// ---------------------------------------------------------------------------
// 17.0.6-Alpha1261230_8 T14：跃迁线端点与前三次跃迁历史（米制 xyz，与 locations.json 同坐标系）
// ---------------------------------------------------------------------------
function cleanRoutePoint(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const x = finiteNum(raw.x, null), y = finiteNum(raw.y, null), z = finiteNum(raw.z, null);
  if (x === null || y === null || z === null) return null;
  const clampM = (v) => Math.max(-1e15, Math.min(1e15, v));
  return { system: cleanText(raw.system, 24), x: clampM(x), y: clampM(y), z: clampM(z), name: cleanText(raw.name, 48) };
}

function cleanRouteHistory(raw) {
  if (!Array.isArray(raw)) return [];
  const out = [];
  for (const item of raw) {
    if (out.length >= 3) break;
    if (!item || typeof item !== 'object') continue;
    const state = item.state === 'arrived' || item.state === 'interrupted' ? item.state : null;
    const at = sampleTime(item.at);
    if (!state || !at) continue;
    out.push({ from: cleanRoutePoint(item.from), to: cleanRoutePoint(item.to), at, state });
  }
  return out;
}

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

function cleanPath(hierarchy) {
  if (!Array.isArray(hierarchy)) return [];
  return hierarchy.slice(0,12).map(n => cleanText(typeof n === 'object' ? n?.displayName : n,64)).filter(Boolean);
}
function deriveLocationPath(frame) { return cleanPath(actorState(frame)?.location?.hierarchy); }
function deriveLocation(frame) { return deriveLocationPath(frame).at(-1) || ''; }
function sampleTime(v) { return Number.isSafeInteger(v) && v > 0 ? v : 0; }
function jumpResult(jump) {
  if (!jump || !['interrupted','arrived','unknown'].includes(jump.kind)) return null;
  const id = cleanText(jump.id,64);
  const at = sampleTime(jump.at);
  return id && at ? {id,kind:jump.kind,at} : null;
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

// Compact, whitelisted component state helpers. The UI labels these in its own language;
// the wire format only carries stable enum tails.
const DEPLOY_STATES = new Set(['unspecified', 'retracted', 'deploying', 'deployed', 'retracting']);
const ALERT_STATES = new Set(['unspecified', 'nominal', 'off', 'minor_flashing', 'minor_on', 'major_flashing', 'major_on']);
const DOOR_OPEN_STATES = new Set(['unspecified', 'opened', 'closed']);
const DOOR_LOCK_STATES = new Set(['unspecified', 'unlocked', 'locked']);
function enumTail(raw) {
  const s = String(raw == null ? '' : raw).trim();
  if (!s) return '';
  return s.replace(/^VEHICLE_COMPONENT_DEPLOYMENT_STATE_/, '')
    .replace(/^ANNUNCIATOR_STATE_/, '')
    .replace(/^DOOR_OPEN_STATE_/, '')
    .replace(/^DOOR_LOCK_STATE_/, '')
    .replace(/^VEHICLE_/, '')
    .toLowerCase();
}
function safeEnum(raw, allowed) {
  const v = enumTail(raw);
  return allowed.has(v) ? v : '';
}
function boolOrNull(v) { return typeof v === 'boolean' ? v : null; }
function deriveComponents(v) {
  if (!v || typeof v !== 'object') return null;
  const out = {};
  const p = v.power;
  if (p && typeof p === 'object') {
    out.power = {
      powerplants: boolOrNull(p.powerplants), engines: boolOrNull(p.engines), weapons: boolOrNull(p.weapons),
      coolers: boolOrNull(p.coolers), lifeSupport: boolOrNull(p.lifeSupport), gravityGenerators: boolOrNull(p.gravityGenerators),
      sensors: boolOrNull(p.sensors), shieldGenerators: boolOrNull(p.shieldGenerators), shieldEmitters: boolOrNull(p.shieldEmitters),
    };
  }
  const fs = v.flight && v.flight.state;
  if (fs && typeof fs === 'object') {
    out.flight = {
      landed: boolOrNull(fs.isLanded),
      gear: safeEnum(fs.gear, DEPLOY_STATES), vtol: safeEnum(fs.vtol, DEPLOY_STATES),
      transformation: safeEnum(fs.transformation, DEPLOY_STATES),
    };
  }
  const a = v.annunciators;
  if (a && typeof a === 'object') {
    const row = {};
    for (const k of ['pwr', 'wpn', 'thr', 'shld', 'cool', 'qdrv', 'radr', 'prox', 'hit', 'misl']) {
      row[k] = safeEnum(a[k], ALERT_STATES);
    }
    out.alerts = row;
  }
  const d = v.doors;
  if (d && typeof d === 'object') {
    out.doors = { open: safeEnum(d.openState, DOOR_OPEN_STATES), lock: safeEnum(d.lockState, DOOR_LOCK_STATES) };
  }
  return Object.keys(out).length ? out : null;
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
        // v11：空闲/已到达时游戏会给出 etaSeconds:0，不能当作“正在跃迁”
        return n === null || !(n > 0) ? null : n;
      })(),
      remainingDistanceM: (() => {
        const n = finiteNum(qt.remainingDistanceM, null);
        return n === null || !(n >= 0) ? null : Math.min(n, 1e15);
      })(),
      spoolRatio: clamp01(qt.spoolRatio),
      calibrationRatio: clamp01(qt.calibrationRatio),
    };
  }
  // 17.0.6-Alpha1261230_8 T14：本机星桥在帧上附带的跃迁线（quantum.from/to 与 routeHistory，
  // 字段名/结构与成员摘要完全相同）；无跃迁数据时 from/to 为 null、routeHistory 为空数组。
  const route = frame.starboxRoute;
  let routeHistory = [];
  if (route && typeof route === 'object') {
    if (quantum && route.quantum && typeof route.quantum === 'object') {
      quantum.from = cleanRoutePoint(route.quantum.from);
      quantum.to = cleanRoutePoint(route.quantum.to);
    }
    routeHistory = cleanRouteHistory(route.routeHistory);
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
    routeHistory,
    components: deriveComponents(v),
  };
}

function gaugeRatio(g) {
  if (!g || typeof g !== 'object') return null;
  const cur = finiteNum(g.current, null);
  const max = finiteNum(g.max, null);
  if (cur === null || max === null || !(max > 0)) return null;
  return clamp01(cur / max);
}

/** 药物影响：官方 5.0 使用 0..3 等级（0 清醒 / 1 轻微 / 2 醉酒 / 3 过量）；兼容 {current,max} 形式。 */
function drugRatio(v) {
  if (v === null || v === undefined || v === '') return null;
  if (typeof v === 'object') return gaugeRatio(v);
  const n = Number(v);
  if (!Number.isFinite(n)) return null;
  return clamp01(n / 3);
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
  const bt = v.bodyTemperature && typeof v.bodyTemperature === 'object' ? finiteNum(v.bodyTemperature.current, null) : finiteNum(v.bodyTemperature, null);
  return {
    health: gaugeRatio(v.health),
    oxygen: gaugeRatio(v.oxygen),
    hunger: gaugeRatio(v.hunger),
    thirst: gaugeRatio(v.thirst),
    drug: drugRatio(v.intoxicationLevel),
    drugLevel: finiteNum(v.intoxicationLevel, null),
    radiation: hasEnv ? radiationRate(env.ambientRadiationRate) : null,
    // v11：玩家模式页各项信息（供成员二级菜单展示；旧端忽略这些附加字段）
    heartRate: finiteNum(v.heartRate, null),
    bodyTemp: bt === null ? null : Math.max(-200, Math.min(300, bt)),
    gravity: finiteNum(v.gravity, null),
    pressure: finiteNum(v.pressure, null),
    externalTemp: hasEnv ? finiteNum(env.externalTemperature, null) : null,
    breathable: hasEnv && typeof env.breathableAtmosphere === 'boolean' ? env.breathableAtmosphere : null,
  };
}

// ---------------------------------------------------------------------------
// downed / dead 状态机
// ---------------------------------------------------------------------------
function applyEventState(state, frame, now) {
  const list = frame && frame.events && Array.isArray(frame.events.events) ? frame.events.events : [];
  for (const ev of list) {
    const t = String((ev && ev.type) || '');
    if (!t) continue;
    if (t.endsWith('ACTOR_DOWNED')) { state.downed = true; state.dead = false; state.deadAt = 0; }
    else if (t.endsWith('ACTOR_DEAD')) { state.dead = true; state.downed = false; state.deadAt = now || Date.now(); }
    else if (t.endsWith('ACTOR_RESPAWN')) { state.downed = false; state.dead = false; state.deadAt = 0; }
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
    this.deadAt = 0;
    this.lastFrame = null;
    this.lastFrameAt = 0;
    this.locator = new mapLocator.Locator();
  }

  /** hello / 重连时归零。 */
  reset() {
    this.player = '';
    this.downed = false;
    this.dead = false;
    this.deadAt = 0;
    this.lastFrame = null;
    this.lastFrameAt = 0;
    this.locator.reset();
  }

  ingest(frame, now) {
    if (!frame || typeof frame !== 'object') return;
    const t = now || Date.now();
    const player = cleanText(frame.actor?.state?.playerName,64);
    if (this.player && player && player !== this.player) this.reset();
    if (player) this.player = player;
    this.lastFrame = frame;
    this.lastFrameAt = t;
    applyEventState(this, frame, t);
    // v11：生命值恢复（不为 0）即视为脱离阵亡，不再依赖 ACTOR_RESPAWN 事件（部分死亡场景不会补发）；
    // 阵亡事件落下的 1.2 秒内不判定（事件帧本身可能仍带 hp=1），避免“刚死就被同一帧判活”。
    if (this.dead && t - (this.deadAt || 0) >= 1200) {
      const v = deriveVitals(frame);
      if (v && v.health !== null && v.health > 0.0001) {
        this.dead = false;
        this.downed = false;
        this.deadAt = 0;
      }
    }
  }

  /** 帧超过 4 秒未更新（游戏断线/无帧）时返回 null：不报假数据，让对端自然 stale/offline。 */
  build(now) {
    const t = now || Date.now();
    if (!this.lastFrame || t - this.lastFrameAt > 4000) return null;
    const frame = this.lastFrame;
    const id = this.id;
    let r = null;
    try { r = this.getRadio() || null; } catch (_) { r = null; }
    let _map = null;
    try { _map = cleanMapFix(this.locator.update(frame, t).map); } catch (_) { _map = null; }
    return {
      v: 2,
      id,
      name: deriveName(frame, this.getAlias(), id),
      role: this.role === 'host' ? 'host' : 'member',
      ts: this.lastFrameAt,
      telemetryFresh:true,
      rev: 0,
      mapFix:_map,
      locomotion: deriveLocomotion(frame),
      location: deriveLocation(frame),
      locationPath:deriveLocationPath(frame),
      locationAt:deriveLocation(frame) ? this.lastFrameAt : 0,
      jump:jumpResult(frame.starboxJump),
      transmitting:!!r?.transmitting,
      ship: deriveShip(frame),
      vitals: deriveVitals(frame),
      downed: !!this.downed,
      dead: !!this.dead,
      // v11：本地对讲机关闭（底栏“关闭”）时，向队友显示麦克风、扬声器均关闭的标识
      micOn: !(r && r.mode === 'off') && !(r && r.micOn === false),
      speakerOn: !(r && r.mode === 'off') && !(r && r.speakerOn === false),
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
    const rem = finiteNum(raw.quantum.remainingDistanceM, null);
    quantum = {
      state: cleanText(raw.quantum.state, 48),
      dest: cleanText(raw.quantum.dest, 48),
      etaSeconds: eta === null || !(eta > 0) ? null : eta,
      remainingDistanceM: rem === null || !(rem >= 0) ? null : Math.min(rem, 1e15),
      spoolRatio: clamp01(raw.quantum.spoolRatio),
      calibrationRatio: clamp01(raw.quantum.calibrationRatio),
      // 17.0.6-Alpha1261230_8 T14：跃迁线端点透传（远程成员摘要到达房主后不丢字段）。
      from: cleanRoutePoint(raw.quantum.from),
      to: cleanRoutePoint(raw.quantum.to),
    };
  }
  const faces = Array.isArray(raw.faces) ? raw.faces.slice(0, 4).map(clamp01) : [];
  let components = null;
  const rc = raw.components && typeof raw.components === 'object' ? raw.components : null;
  if (rc) {
    components = {};
    if (rc.power && typeof rc.power === 'object') {
      const p = {};
      for (const k of ['powerplants', 'engines', 'weapons', 'coolers', 'lifeSupport', 'gravityGenerators', 'sensors', 'shieldGenerators', 'shieldEmitters']) {
        p[k] = boolOrNull(rc.power[k]);
      }
      components.power = p;
    }
    if (rc.flight && typeof rc.flight === 'object') {
      components.flight = {
        landed: boolOrNull(rc.flight.landed),
        gear: safeEnum(rc.flight.gear, DEPLOY_STATES), vtol: safeEnum(rc.flight.vtol, DEPLOY_STATES),
        transformation: safeEnum(rc.flight.transformation, DEPLOY_STATES),
      };
    }
    if (rc.alerts && typeof rc.alerts === 'object') {
      const row = {};
      for (const k of ['pwr', 'wpn', 'thr', 'shld', 'cool', 'qdrv', 'radr', 'prox', 'hit', 'misl']) {
        row[k] = safeEnum(rc.alerts[k], ALERT_STATES);
      }
      components.alerts = row;
    }
    if (rc.doors && typeof rc.doors === 'object') {
      components.doors = { open: safeEnum(rc.doors.open, DOOR_OPEN_STATES), lock: safeEnum(rc.doors.lock, DOOR_LOCK_STATES) };
    }
    if (!Object.keys(components).length) components = null;
  }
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
    routeHistory: cleanRouteHistory(raw.routeHistory),
    components,
  };
}

function sanitizeVitals(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const optNum = (v, lo, hi) => {
    const n = finiteNum(v, null);
    if (n === null) return null;
    return hi === undefined ? n : Math.max(lo, Math.min(hi, n));
  };
  return {
    health: clamp01(raw.health),
    oxygen: clamp01(raw.oxygen),
    hunger: clamp01(raw.hunger),
    thirst: clamp01(raw.thirst),
    drug: clamp01(raw.drug),
    drugLevel: optNum(raw.drugLevel, 0, 3),
    radiation: radiationRate(raw.radiation),
    heartRate: optNum(raw.heartRate, 0, 400),
    bodyTemp: optNum(raw.bodyTemp, -200, 300),
    gravity: optNum(raw.gravity, -100, 100),
    pressure: optNum(raw.pressure, 0, 10000),
    externalTemp: optNum(raw.externalTemp, -200, 300),
    breathable: typeof raw.breathable === 'boolean' ? raw.breathable : null,
  };
}

function sanitizeSummary(input) {
  if (!input || typeof input !== 'object') return null;
  const id = String(input.id || '').trim();
  if (!ID_RE.test(id)) return null;
  return {
    v: 2,
    id,
    name: cleanText(input.name, 24) || ('队员-' + id.slice(-4)),
    role: input.role === 'host' ? 'host' : 'member',
    ts:sampleTime(input.ts),
    rev: nonNegInt(input.rev, 0),
    mapFix: cleanMapFix(input.mapFix),
    locomotion: cleanText(input.locomotion, 24),
    location: cleanText(input.location,64),
    locationPath:cleanPath(input.locationPath),
    locationAt:input.location ? sampleTime(input.locationAt) : 0,
    jump:jumpResult(input.jump),
    transmitting:input.transmitting === true,
    telemetryFresh:input.telemetryFresh !== false,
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
  if (p.telemetryFresh !== false && (p.downed || p.dead) && !next.downed && !next.dead) out.push('member.respawn');
  const pH = p.ship ? p.ship.health : null;
  const nH = next.ship ? next.ship.health : null;
  if (nH !== null && nH !== undefined && nH <= 0.25 && !(pH !== null && pH !== undefined && pH <= 0.25)) out.push('member.low_hull');
  // v2：巡航（NAV）不报护盾告警；从 NAV 切回 SCM/STEALTH/"" 时若护盾已低于阈值则重新告警一次
  const pMode = p.ship ? p.ship.mode : '';
  const nMode = next.ship ? next.ship.mode : '';
  const pS = p.ship ? p.ship.shield : null;
  const nS = next.ship ? next.ship.shield : null;
  if (nMode !== 'NAV' && pMode !== 'NAV' && nS !== null && nS !== undefined && nS <= 0.05) {
    const prevLow = pMode !== 'NAV' && pS !== null && pS !== undefined && pS <= 0.05;
    if (!prevLow) out.push('member.shield_break');
  }
  // 星桥统一判定到达和中断。校准退出、未知状态或遥测缺失不冒充打断。
  if (next.jump?.kind === 'interrupted' && p.jump?.id !== next.jump.id) out.push('member.quantum_interrupt');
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
  deriveLocation,deriveLocationPath,
  deriveShip,
  deriveVitals,
  applyEventState,
  SummaryCollector,
  sanitizeShip,
  sanitizeVitals,
  cleanMapFix,
  cleanRoutePoint,
  cleanRouteHistory,
  sanitizeSummary,
  summaryBytes,
  STATE_RANK,
  deriveState,
  memberSort,
  quantumTraveling,
  quantumNearArrival,
  detectMemberEvents,
};
