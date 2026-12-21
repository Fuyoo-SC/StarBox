/* 星盒 StarBox Web / PWA 驾驶舱
 * 与 Android v16.9.5 同一套界面语言与交互：Canvas 虚拟画布 1500×≥900、船厂主题色（18+黑白灰+跟随）、
 * 飞船/玩家双模式、页面轮转、长按自定义、表情收藏拖拽互换、整体告警、预览模式、16 种语言、通知中心。
 */
(function () {
'use strict';

const DATA = window.SB_DATA, LANG = window.SB_LANG;
const $ = (id) => document.getElementById(id);
const canvas = $('cockpit'), ctx = canvas.getContext('2d', { alpha: false });
const VERSION = '16.9.5';
const HARMONY = typeof window.StarBoxNative !== 'undefined' || /ArkWeb|HarmonyOS/i.test(navigator.userAgent || '') || /[?&]platform=harmony/.test(location.search);
const BASE_H = 900, MIN_W = 1500;
const M = 14, GAP = 12, CUT = 11;
const EMOTES = DATA.emotes, CATALOG = DATA.catalog, CATS = DATA.cats;
const CAT_MAP = Object.create(null);
CATALOG.forEach(c => { CAT_MAP[c.id] = c; });
const EMOTE_MAP = Object.create(null);
EMOTES.forEach(([id, cn]) => { EMOTE_MAP[id] = cn; });

// ------------------------------------------------------------------ i18n
const langCodes = LANG.codes, langRows = LANG.rows;
const LANG_LIST = LANG.langs;
let langCode = 'zh', langIdx = 0, langMap = new Map();
function setLang(code) {
  const i = langCodes.indexOf(code);
  langCode = i >= 0 ? code : 'zh'; langIdx = i >= 0 ? i : 0;
  langMap = new Map();
  for (const r of langRows) if (r && r.length) langMap.set(r[0], r[langIdx] || r[0]);
}
function T(s, ...args) {
  let out = langMap.get(s) || s;
  for (let i = 0; i < args.length; i++) out = out.replace('{' + i + '}', args[i]);
  return out;
}

// ------------------------------------------------------------------ storage
const STORE_KEY = 'scmfd.cockpit.v1';
function loadStore() { try { return JSON.parse(localStorage.getItem(STORE_KEY) || '{}') || {}; } catch (_) { return {}; } }
function saveStore() {
  try {
    const o = {
      lang: langCode, page: S.page, playerPage: S.playerPage,
      slotsShip: S.slotsShip, slotsPlayer: S.slotsPlayer, catalogOrder: S.catalogOrder,
      emoteOrder: S.emoteOrder, favorites: S.favorites, followTheme: S.followTheme,
      themeKey: S.themeKey, notifOn: [...S.notifOn], pageSize: 'v1'
    };
    localStorage.setItem(STORE_KEY, JSON.stringify(o));
  } catch (_) {}
}
const stored = loadStore();
setLang(stored.lang || (navigator.language || 'zh').slice(0, 2));

// ------------------------------------------------------------------ colors & themes
function clamp01(v) { v = Number(v); return isNaN(v) ? 0 : v < 0 ? 0 : v > 1 ? 1 : v; }
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function easeOut(v) { return 1 - (1 - v) * (1 - v); }
function hexToRgb(c) { c = c >>> 0; return [(c >>> 16) & 255, (c >>> 8) & 255, c & 255]; }
function rgbToCss(r, g, b, a) { return a === undefined ? `rgb(${r},${g},${b})` : `rgba(${r},${g},${b},${clamp01(a)})`; }
function argb(c, a) { const [r, g, b] = hexToRgb(c); return `rgba(${r},${g},${b},${clamp01(a)})`; }
function lift(c, floor) {
  let [r, g, b] = hexToRgb(c); const mx = Math.max(r, g, b);
  if (mx >= floor) return (0xff000000 | (r << 16) | (g << 8) | b) >>> 0;
  const k = floor / Math.max(1, mx);
  r = Math.min(255, Math.round(r * k)); g = Math.min(255, Math.round(g * k)); b = Math.min(255, Math.round(b * k));
  return (0xff000000 | (r << 16) | (g << 8) | b) >>> 0;
}
function mixColor(a, b, t) {
  const A = hexToRgb(a), B = hexToRgb(b);
  const r = Math.min(255, Math.round(A[0] * (1 - t) + B[0] * t));
  const g = Math.min(255, Math.round(A[1] * (1 - t) + B[1] * t));
  const bl = Math.min(255, Math.round(A[2] * (1 - t) + B[2] * t));
  return (0xff000000 | (r << 16) | (g << 8) | bl) >>> 0;
}
function lighten(c, f) { const [r, g, b] = hexToRgb(c); return (0xff000000 | (Math.min(255, Math.round(r + (255 - r) * f)) << 16) | (Math.min(255, Math.round(g + (255 - g) * f)) << 8) | Math.min(255, Math.round(b + (255 - b) * f))) >>> 0; }
const BRANDS = DATA.brands;
const BRAND_MAP = Object.create(null); BRANDS.forEach(b => { BRAND_MAP[b.key] = b; });

function paletteFromBrand(b) {
  const c = b.cols; // bg, panel, panel2, line, line2, accent, text, dim, dim2, hot
  const neutral = b.key === 'BLACK' || b.key === 'WHITE' || b.key === 'GRAY';
  const light = b.key === 'WHITE';
  let bg, panel, panel2, line, line2, mint, cream, dim, dim2, hot;
  if (neutral) { [bg, panel, panel2, line, line2, mint, cream, dim, dim2, hot] = c; }
  else {
    bg = lift(c[0], 52); panel = lift(c[1], 70); panel2 = lift(c[2], 98);
    line = lift(c[3], 128); line2 = lift(c[4], 168);
    mint = c[5]; cream = c[6]; dim = lift(c[7], 150); dim2 = lift(c[8], 138); hot = c[9];
  }
  return {
    key: b.key, light,
    bg, panel, panel2, line, line2, mint, cream, dim, dim2, hot,
    sky: mixColor(mint, 0xFF9FD8FF, 0.35), blue: mixColor(mint, 0xFF6C9BFF, 0.45),
    violet: mixColor(mint, 0xFFB79BFF, 0.4), pink: mixColor(mint, 0xFFFF8FC7, 0.4),
    amber: hot, orange: mixColor(hot, 0xFFFF7A35, 0.45),
    red: light ? 0xFFD93636 : 0xFFFF6B6B, lime: light ? 0xFF2F8F5B : 0xFF9FE6A8,
    yellow: mixColor(hot, 0xFFFFE066, 0.5),
  };
}
function playerPalette() {
  return {
    key: 'PLAYER', light: false,
    bg: 0xFF04121C, panel: 0xFF07202E, panel2: 0xFF0B2E40, line: 0xFF124359, line2: 0xFF1F6C8C,
    mint: 0xFF7FD8FF, cream: 0xFFE8F8FF, dim: 0xFF7FB2C8, dim2: 0xFF3E6C80, hot: 0xFFFFC24D,
    sky: 0xFFA0E0FF, blue: 0xFF6C9BFF, violet: 0xFF9CB8FF, pink: 0xFFFF8FC7, amber: 0xFFFFC24D,
    orange: 0xFFFF8E45, red: 0xFFFF6B6B, lime: 0xFF9FE6A8, yellow: 0xFFFFE27A
  };
}
function detectBrand(maker, cls) {
  const s = ((maker || '') + ' ' + (cls || '')).toLowerCase();
  const rules = [
    ['RSI', 'rsi|roberts|罗伯茨'], ['AEGS', 'aegs|aegis|圣盾'], ['ANVL', 'anvl|anvil|铁砧|安威尔'],
    ['DRAK', 'drak|drake|德雷克'], ['ORIG', 'orig|origin|起源'], ['CRUS', 'crus|十字军'],
    ['MISC', 'misc|musashi|武藏'], ['CNOU', 'cnou|consolidated|联合外域|外域'], ['ARGO', 'argo|阿尔戈|南船座'],
    ['BANU', 'banu|巴努'], ['VNCL', 'vncl|vanduul|范杜尔|剜度'], ['GAMA', 'gama|gatac|加塔克'],
    ['AOPOA', "aopoa|xi'an|xian|奥波亚|希安"], ['ESPR', 'espr|esperia|埃斯佩里亚'], ['KRIG', 'krig|kruger|克鲁格'],
    ['TMBL', 'tmbl|tumbril|坦布里尔'], ['GREY', 'grey|灰猫'], ['MIRAI', 'mirai|未来']
  ];
  for (const [k, re] of rules) if (new RegExp(re).test(s)) return k;
  return 'RSI';
}

// ------------------------------------------------------------------ state
const S = {
  host: '', token: '', pass: '', status: 'connecting', connected: false, everConnected: false,
  snap: null, actions: new Set(), actionsAt: 0,
  preview: false, previewMode: 'ship', mode: 'ship', page: clamp(stored.page | 0, 0, 3), playerPage: Math.max(0, stored.playerPage | 0),
  slotsShip: Array.isArray(stored.slotsShip) && stored.slotsShip.length === 4 ? stored.slotsShip.map(a => a.slice(0, 8)) : DATA.defaultShip.map(a => a.slice()),
  slotsPlayer: Array.isArray(stored.slotsPlayer) && stored.slotsPlayer.length === 3 ? stored.slotsPlayer.slice() : DATA.defaultPlayer.slice(),
  catalogOrder: Array.isArray(stored.catalogOrder) && stored.catalogOrder.length === CATALOG.length ? stored.catalogOrder.slice() : CATALOG.map(c => c.id),
  emoteOrder: Array.isArray(stored.emoteOrder) && stored.emoteOrder.length ? stored.emoteOrder.filter(id => EMOTE_MAP[id]) : EMOTES.map(e => e[0]),
  favorites: Array.isArray(stored.favorites) ? stored.favorites.filter(id => EMOTE_MAP[id]).slice(0, 8) : [],
  followTheme: stored.followTheme !== false, themeKey: BRAND_MAP[stored.themeKey] ? stored.themeKey : 'RSI',
  notifOn: new Set(Array.isArray(stored.notifOn) ? stored.notifOn : ['SHIP CHANGED','SHIELD LOW','SHIELD DOWN','MAJOR FAULT','MISSILE WARNING','INCOMING HIT','PROXIMITY','QUANTUM TRAVEL','SEAT','DOORS','CONTRACT ACCEPTED','CONTRACT COMPLETE']),
  pal: paletteFromBrand(BRAND_MAP.RSI),
  overlays: { theme: false, lang: false, notifSettings: false, cust: false, update: null },
  custMode: 'ship', custTab: 0, custSel: null, custDrag: null, custHover: null,
  emoteDrag: null, notifExpand: false, notifAnimAt: 0, notifSettingsAt: 0,
  pressed: null, pressedAt: 0, lpFired: false, lpTimer: 0, down: null,
  toast: null, toastTimer: 0,
  introStart: 0, introShown: false, settledMode: 'ship', modeCand: null, modeCandAt: 0, xfadeAt: 0, xfadePrevMode: null, xfadePrevPage: 0,
  alert: { lvl: 0, target: 0, prevLvl: 0, prevFrom: 0, prevAlpha: 0, alpha: 0, at: 0 },
  lastLevel: 0, recovery: { prev: 0, until: 0 }, lastSnapAt: 0, lastNotifKey: '',
  notifs: [], nid: 1, lastSeat: null, lastHealth: null, lastShield: null, lastAnn: {},
  actionsFetchedAt: 0, linkLost: false, updateInfo: null, es: null, reconnectTimer: null,
  W: 1500, DH: 900, scale: 1, tx: 0, ty: 0, dpr: 1,
  hits: [], langRects: [], themeRects: [],
  hold: null, drag: null, lastTouchAt: 0
};

function notify(text, ok) {
  const el = $('toast');
  el.textContent = text; el.className = ok === false ? 'bad' : ''; el.hidden = false;
  clearTimeout(S.toastTimer);
  S.toastTimer = setTimeout(() => { el.hidden = true; }, 2200);
}

// ------------------------------------------------------------------ snapshot parser (port of Snapshot.java)
function obj(o, k) { return o && typeof o === 'object' ? o[k] : null; }
function num(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k) && o[k] !== null && o[k] !== undefined; }
function fl(o, k, d) { const v = o ? Number(o[k]) : NaN; return isFinite(v) ? v : (d || 0); }
function str(o, k) { return o && o[k] !== undefined && o[k] !== null ? String(o[k]) : ''; }
function newSnap() {
  return {
    bridgeStatus: 'none', hz: 0, actionKeys: {}, bridgeVersion: '', actionCount: 0,
    hasFrame: false, hasVehicle: false, shipName: '', shipClass: '', shipMaker: '', shipType: '',
    hasShield: false, shieldLevel: 0, shieldFaces: null, hasHealth: false, health: 0,
    hasSpeed: false, speed: 0, hasAltitude: false, altitude: 0, hasRadarAlt: false, radarAlt: 0,
    vsi: 0, heading: 0, atmDensity: 0, hasHydrogen: false, hydrogenFuel: 0, hasQuantumFuel: false, quantumFuel: 0,
    hasG: false, gCurrent: 0, gMax: 0, hasBoost: false, boostReserves: 0, boostEngaged: false, boostCritical: false, boostOutput: 0,
    hasCoupled: false, coupled: false, hasCruise: false, cruise: false, gear: '', vtol: '', transform: '', hasTransform: false, isLanded: false,
    hasDoors: false, doorOpen: '', doorLock: '', hasLights: false, lightsOn: false,
    hasSettings: false, setActive: {}, setEnabled: {}, nightVision: false, advHudScm: false, advHudNav: false, advHudLabels: false,
    hasQuantum: false, qState: '', spoolRatio: 0, calibRatio: 0, qDest: '', hasEta: false, eta: 0,
    masterMode: '', masterSpooled: false,
    hasPower: false, pwPwr: false, pwWpn: false, pwThr: false, pwShld: false, pwCool: false, pwQdrv: false, pwRadr: false, pwLife: false, pwGrav: false, pwEmit: false,
    annPwr: '', annWpn: '', annThr: '', annShld: '', annCool: '', annQdrv: '', annRadr: '', annProx: '', annHit: '', annMisl: '',
    hasWeapons: false, wpnReady: 0, wpnTotal: 0, wpnPowered: 0, hasDecoy: false, hasNoise: false, decoy: 0, noise: 0, wpnPreset: '',
    hasActor: false, locName: '', jurisdiction: '', armistice: false, contractTitle: '', contractObj: '', contractGiver: '', contractId: '',
    contractObjDone: 0, contractObjTotal: 0, playerName: '', crewRole: '', locomotion: '', seatName: '', operatorMode: '', uec: '', crimeStat: 0,
    hasVitals: false, hasPHealth: false, hasOxygen: false, hasHunger: false, hasThirst: false, pHealth: 0, pHealthMax: 0,
    pOxygen: 0, pOxygenMax: 0, pHunger: 0, pHungerMax: 0, pThirst: 0, pThirstMax: 0, pHeart: 0, pTemp: 0,
    hasBodyTemp: false, hasHeart: false, hasGravity: false, hasPressure: false, hasIntox: false, pGravity: 0, pPressure: 0, pIntox: 0,
    hasEnv: false, hasEnvTemp: false, hasEnvRad: false, hasEnvBreath: false, envTemp: 0, envRad: 0, envBreathable: false,
    events: [], hasTurret: false, turretNV: false, gameState: '', menuOpen: false, gameMode: '',
    hasDebug: false, fps: -1, ping: -1, shardId: '', shardName: '', srvFps: -1
  };
}
function parseSnapshot(payload) {
  const s = newSnap();
  const st = obj(payload, 'status');
  if (st) {
    s.bridgeStatus = str(st, 'status') || 'none'; s.hz = fl(st, 'hz', 0);
    s.bridgeVersion = str(st, 'version'); s.actionCount = Number(st.actionCount) || 0;
    if (st.actionKeys) for (const k of Object.keys(st.actionKeys)) s.actionKeys[k] = String(st.actionKeys[k]);
  }
  const f = obj(payload, 'frame');
  if (f) {
    s.hasFrame = true;
    const veh = obj(f, 'vehicle'), v = veh ? obj(veh, 'state') : null;
    if (v) {
      s.hasVehicle = true; s.shipName = str(v, 'name'); s.shipClass = str(v, 'className'); s.shipMaker = str(v, 'manufacturer'); s.shipType = str(v, 'type');
      if (!s.shipName) s.shipName = s.shipClass;
      const sh = obj(v, 'shields');
      if (sh) {
        s.hasShield = true; s.shieldLevel = clamp01(fl(sh, 'level', 0));
        if (Array.isArray(sh.faces) && sh.faces.length) s.shieldFaces = sh.faces.map(clamp01);
      }
      if (num(v, 'health')) { s.hasHealth = true; s.health = clamp01(fl(v, 'health', 0)); }
      const dr = obj(v, 'doors'); if (dr) { s.hasDoors = true; s.doorOpen = str(dr, 'openState'); s.doorLock = str(dr, 'lockState'); }
      if (Object.prototype.hasOwnProperty.call(v, 'lightsEnabled')) { s.hasLights = true; s.lightsOn = !!v.lightsEnabled; }
      const mm = obj(v, 'masterMode'); if (mm) { s.masterMode = str(mm, 'mode'); s.masterSpooled = !!mm.spooled; }
      const qt = obj(v, 'quantumTravel');
      if (qt) {
        s.hasQuantum = true; s.qState = str(qt, 'state'); s.spoolRatio = clamp01(fl(qt, 'spoolRatio', 0)); s.calibRatio = clamp01(fl(qt, 'calibrationRatio', 0));
        let dest = str(qt, 'destination'); const qd = obj(qt, 'destination'); if (qd) dest = str(qd, 'displayName') || str(qd, 'id');
        s.qDest = dest; if (num(qt, 'etaSeconds')) { s.hasEta = true; s.eta = fl(qt, 'etaSeconds', 0); }
      }
      const pw = obj(v, 'power');
      if (pw) {
        s.hasPower = true; s.pwPwr = !!pw.powerplants; s.pwWpn = !!pw.weapons; s.pwThr = !!pw.engines; s.pwShld = !!pw.shieldGenerators;
        s.pwCool = !!pw.coolers; s.pwQdrv = s.hasQuantum && s.qState !== 'QUANTUM_TRAVEL_STATE_OFF'; s.pwRadr = !!pw.sensors;
        s.pwLife = !!pw.lifeSupport; s.pwGrav = !!pw.gravityGenerators; s.pwEmit = !!pw.shieldEmitters;
      }
      const an = obj(v, 'annunciators');
      if (an) for (const k of ['pwr','wpn','thr','shld','cool','qdrv','radr','prox','hit','misl']) s['ann' + k[0].toUpperCase() + k.slice(1)] = str(an, k);
      const fll = obj(v, 'flight');
      if (fll) {
        const ins = obj(fll, 'instruments');
        if (ins) {
          if (num(ins, 'speed')) { s.hasSpeed = true; s.speed = Math.max(0, fl(ins, 'speed', 0)); }
          if (num(ins, 'altitude')) { s.hasAltitude = true; s.altitude = fl(ins, 'altitude', 0); }
          if (num(ins, 'radarAltitude')) { const ra = fl(ins, 'radarAltitude', 0); if (Math.abs(ra) < 1e9) { s.hasRadarAlt = true; s.radarAlt = ra; } }
          s.vsi = fl(ins, 'verticalSpeedIndicator', 0); s.heading = fl(ins, 'heading', 0); s.atmDensity = fl(ins, 'atmosphericDensity', 0);
          if (num(ins, 'hydrogenFuel')) { s.hasHydrogen = true; s.hydrogenFuel = clamp01(fl(ins, 'hydrogenFuel', 0)); }
          if (num(ins, 'quantumFuel')) { s.hasQuantumFuel = true; s.quantumFuel = clamp01(fl(ins, 'quantumFuel', 0)); }
          const gm = obj(ins, 'gMeter'); if (gm) { s.hasG = true; s.gCurrent = fl(gm, 'current', 0); s.gMax = fl(gm, 'max', 0); }
          const bo = obj(ins, 'boost'); if (bo) { s.hasBoost = true; s.boostReserves = clamp01(fl(bo, 'reserves', 0)); s.boostEngaged = !!bo.engaged; s.boostCritical = !!bo.critical; s.boostOutput = clamp01(fl(bo, 'output', 0)); }
        }
        const fs = obj(fll, 'state'); if (fs) { s.gear = str(fs, 'gear'); s.vtol = str(fs, 'vtol'); s.isLanded = !!fs.isLanded; const tr = str(fs, 'transformation'); if (tr && tr !== 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_UNSPECIFIED') { s.transform = tr; s.hasTransform = true; } }
        const fset = obj(fll, 'settings');
        if (fset) {
          s.hasSettings = true;
          for (const k of Object.keys(fset)) { const av = fset[k]; if (av && typeof av === 'object' && Object.prototype.hasOwnProperty.call(av, 'active')) { s.setEnabled[k] = !!av.enabled; s.setActive[k] = !!av.active; } }
          const cpl = obj(fset, 'ifcsCoupled'); if (cpl) { s.hasCoupled = true; s.coupled = !!cpl.active; }
          const cr = obj(fset, 'ifcsCruiseMode'); if (cr) { s.hasCruise = true; s.cruise = !!cr.active; }
          s.nightVision = !!fset.flightLightAmplification; s.advHudScm = !!fset.advancedHudEnabledScm; s.advHudNav = !!fset.advancedHudEnabledNav;
          s.advHudLabels = !!fset.advancedHudLabels;
        }
      }
    }
    const ws = obj(f, 'weapons');
    if (ws) {
      s.wpnPreset = str(ws, 'presetName');
      if (Array.isArray(ws.weapons)) {
        s.hasWeapons = true; let presetCount = 0;
        ws.weapons.forEach(o => { if (o && o.containedInPreset) presetCount++; if (o && o.isPowered) s.wpnPowered++; });
        ws.weapons.forEach(o => { if (!o) return; if (presetCount > 0 && !o.containedInPreset) return; s.wpnTotal++; if (o.readyToFire) s.wpnReady++; });
      }
      if (Array.isArray(ws.countermeasures)) for (const o of ws.countermeasures) {
        if (!o) continue; const t = str(o, 'type'), a = Number(o.amount) || 0;
        if (t.indexOf('DECOY') >= 0) { s.hasDecoy = true; s.decoy += a; } else if (t.indexOf('NOISE') >= 0) { s.hasNoise = true; s.noise += a; }
      }
    }
    if (obj(f, 'turret')) { s.hasTurret = true; s.turretNV = !!obj(f, 'turret').lightAmplification; }
    const ev = obj(f, 'events'); if (ev && Array.isArray(ev.events)) for (const o of ev.events) { if (o && o.type) s.events.push(String(o.type)); }
    const actor = obj(f, 'actor'), ast = actor ? obj(actor, 'state') : null;
    if (ast) {
      s.hasActor = true; s.playerName = str(ast, 'playerName'); s.crewRole = str(ast, 'crewRole'); s.locomotion = str(ast, 'locomotion'); s.seatName = str(ast, 'seatName');
      s.operatorMode = str(ast, 'operatorMode'); s.uec = str(ast, 'uecBalance'); s.crimeStat = Number(ast.crimeStat) || 0;
      const loc = obj(ast, 'location');
      if (loc) {
        if (Array.isArray(loc.hierarchy) && loc.hierarchy.length) { const last = loc.hierarchy[loc.hierarchy.length - 1]; s.locName = str(last, 'displayName') || str(last, 'id'); }
        const jur = obj(loc, 'jurisdiction'); if (jur) s.jurisdiction = str(jur, 'displayName') || str(jur, 'id'); s.armistice = !!loc.armisticeZone;
      }
      const tc = obj(ast, 'trackedContract'), det = tc ? obj(tc, 'details') : null;
      if (det) {
        s.contractTitle = str(det, 'title'); s.contractGiver = str(det, 'giverName'); s.contractId = str(det, 'contractId');
        s.contractObjDone = Number(det.objectivesCompleted) || 0; s.contractObjTotal = Number(det.objectivesTotal) || 0;
        const co = det.currentObjective; s.contractObj = co && typeof co === 'object' ? str(co, 'text') : (co ? String(co) : '');
      }
    }
    const vit = actor ? obj(actor, 'vitals') : null;
    if (vit) {
      s.hasVitals = true; const h = obj(vit, 'health'); if (h && fl(h, 'max', 0) > 0) { s.hasPHealth = true; s.pHealth = fl(h, 'current', 0); s.pHealthMax = fl(h, 'max', 1); }
      const o = obj(vit, 'oxygen'); if (o && fl(o, 'max', 0) > 0) { s.hasOxygen = true; s.pOxygen = fl(o, 'current', 0); s.pOxygenMax = fl(o, 'max', 1); }
      const hu = obj(vit, 'hunger'); if (hu && fl(hu, 'max', 0) > 0) { s.hasHunger = true; s.pHunger = fl(hu, 'current', 0); s.pHungerMax = fl(hu, 'max', 1); }
      const th = obj(vit, 'thirst'); if (th && fl(th, 'max', 0) > 0) { s.hasThirst = true; s.pThirst = fl(th, 'current', 0); s.pThirstMax = fl(th, 'max', 1); }
      if (num(vit, 'heartRate')) { s.hasHeart = true; s.pHeart = fl(vit, 'heartRate', 0); }
      if (num(vit, 'gravity')) { s.hasGravity = true; s.pGravity = fl(vit, 'gravity', 0); }
      if (num(vit, 'pressure')) { s.hasPressure = true; s.pPressure = fl(vit, 'pressure', 0); }
      if (num(vit, 'intoxicationLevel')) { s.hasIntox = true; s.pIntox = Number(vit.intoxicationLevel) || 0; }
      const bt = obj(vit, 'bodyTemperature'); if (bt && fl(bt, 'max', 0) > 0) { s.hasBodyTemp = true; s.pTemp = fl(bt, 'current', 0); }
    }
    const env = actor ? obj(actor, 'environment') : null;
    if (env) {
      s.hasEnv = true; if (num(env, 'externalTemperature')) { s.hasEnvTemp = true; s.envTemp = fl(env, 'externalTemperature', 0); }
      if (num(env, 'ambientRadiationRate')) { s.hasEnvRad = true; s.envRad = fl(env, 'ambientRadiationRate', 0); }
      if (num(env, 'breathableAtmosphere')) { s.hasEnvBreath = true; s.envBreathable = !!env.breathableAtmosphere; }
    }
    const g = obj(f, 'game');
    if (g) {
      s.gameState = str(g, 'state'); s.menuOpen = !!g.menuOpen; s.gameMode = str(g, 'gameMode');
      const dbg = obj(g, 'debug');
      if (dbg) { s.hasDebug = true; s.fps = fl(dbg, 'fps', -1); s.shardId = str(dbg, 'shardId'); s.shardName = str(dbg, 'shardName'); const net = obj(dbg, 'network'); if (net) s.ping = fl(net, 'pingMs', -1); const srv = obj(dbg, 'server'); if (srv) s.srvFps = fl(srv, 'fps', -1); }
    }
  }
  return s;
}
function powerGroupCount(s) { let g = 0; for (const k of ['pwPwr','pwWpn','pwThr','pwShld','pwCool','pwRadr','pwLife','pwGrav','pwEmit']) if (s[k]) g++; return g; }
function powerOn(s) {
  if (s.annPwr === 'ANNUNCIATOR_STATE_OFF') return false;
  if (s.hasSpeed && s.speed > 0.5) return true;
  if (!s.hasPower) return false;
  return powerGroupCount(s) >= 6;
}
function shieldBroken(s) {
  if (!s.hasShield || !s.shieldFaces || !s.shieldFaces.length) return false;
  return s.shieldFaces.every(f => f <= 0.001);
}
function onFoot(s) { return !!(s && (s.locomotion.includes('ON_FOOT') || s.locomotion.includes('EVA'))); }
function seated(s) { return !!(s && s.locomotion.includes('SEATED')); }
function shipAlertLevel(s) {
  if (!s || !s.hasVehicle || !powerOn(s)) return 0;
  let lvl = 0;
  const px = s.annProx || '';
  if (px.includes('MAJOR')) lvl = Math.max(lvl, 3);
  else if (px.includes('MINOR')) lvl = Math.max(lvl, 1);
  const mm = s.masterMode || '';
  const cruise = mm.includes('NAV') || (!mm.includes('SCM') && !mm.includes('STEALTH') && !s.hasShield);
  if (!cruise) {
    if (s.hasHealth && s.health <= 0.50) lvl = Math.max(lvl, 3);
    if (s.hasShield) {
      if (shieldBroken(s) || s.shieldLevel <= 0.001) lvl = Math.max(lvl, 2);
      else if (s.shieldLevel <= 0.30) lvl = Math.max(lvl, 1);
    }
  } else if (s.hasHealth) {
    if (s.health <= 0.30) lvl = Math.max(lvl, 3);
    else if (s.health <= 0.50) lvl = Math.max(lvl, 2);
    else if (s.health <= 0.70) lvl = Math.max(lvl, 1);
  }
  return lvl;
}
function playerHealthFrac(s) {
  if (!s || !s.hasPHealth || s.pHealthMax <= 0) return null;
  return clamp01(s.pHealth / s.pHealthMax);
}
function trackPlayerAlert(s, now) {
  if (S.preview || !s) return 0;
  const f = playerHealthFrac(s);
  if (f == null) return 0;
  const prev = S.recovery.prev;
  if (f < 0.30) return 3;
  if (f < 0.60) return 1;
  if (prev != null && f > prev + 0.002) S.recovery.until = now + 900;
  S.recovery.prev = f;
  return now < S.recovery.until ? 4 : 0;
}
function alertColor(lvl) {
  switch (lvl) { case 3: return S.pal.red; case 2: return S.pal.orange; case 1: return S.pal.yellow; case 4: return S.pal.lime; default: return 0; }
}
function alertWeight(lvl) { return lvl === 3 ? 3 : lvl === 2 ? 2 : lvl === 1 ? 1 : lvl === 4 ? 1 : 0; }
function alertPeriod(lvl) { return lvl === 3 ? 1150 : lvl === 2 ? 1650 : lvl === 4 ? 1900 : 2400; }
function alertBeat(t, lvl) { return 0.5 - 0.5 * Math.cos(2 * Math.PI * t / alertPeriod(lvl)); }

// ------------------------------------------------------------------ demo / preview snapshot
function demoSnapshot() {
  const s = newSnap();
  s.bridgeStatus = 'preview'; s.hz = 20; s.hasFrame = true; s.hasVehicle = true;
  s.shipName = 'Aurora Mk2'; s.shipClass = 'RSI_Aurora_Mk2'; s.shipMaker = 'Roberts Space Industries'; s.shipType = 'ship';
  s.hasShield = true; s.shieldLevel = 1; s.shieldFaces = [1]; s.hasHealth = true; s.health = 0.86;
  s.hasSpeed = true; s.speed = 312; s.hasAltitude = true; s.altitude = 1250; s.hasRadarAlt = true; s.radarAlt = 420;
  s.vsi = -12.5; s.heading = 275; s.atmDensity = 1.12;
  s.hasHydrogen = true; s.hydrogenFuel = 0.99; s.hasQuantumFuel = true; s.quantumFuel = 0.62;
  s.hasG = true; s.gCurrent = 2.4; s.gMax = 6.1; s.hasBoost = true; s.boostReserves = 0.78; s.boostOutput = 0.35;
  s.hasCoupled = true; s.coupled = true; s.hasCruise = true; s.cruise = false;
  s.gear = 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED'; s.vtol = 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED';
  s.transform = 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED'; s.hasTransform = true;
  s.hasDoors = true; s.doorOpen = 'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED'; s.doorLock = 'VEHICLE_DOOR_LOCK_STATE_UNLOCKED';
  s.hasLights = true; s.lightsOn = true; s.hasSettings = true; s.masterMode = 'MASTER_MODE_SCM'; s.masterSpooled = false;
  s.hasPower = true; s.pwPwr = s.pwWpn = s.pwThr = s.pwShld = s.pwCool = s.pwRadr = s.pwLife = s.pwGrav = s.pwEmit = true;
  s.pwQdrv = true;
  s.annPwr = s.annWpn = s.annThr = s.annShld = s.annCool = s.annQdrv = s.annRadr = 'ANNUNCIATOR_STATE_NOMINAL';
  s.hasWeapons = true; s.wpnReady = 2; s.wpnTotal = 2; s.wpnPowered = 2; s.wpnPreset = 'Laser';
  s.hasDecoy = true; s.decoy = 48; s.hasNoise = true; s.noise = 5;
  s.hasQuantum = true; s.qState = 'QUANTUM_TRAVEL_STATE_OFF';
  s.hasActor = true; s.playerName = 'Citizen'; s.locomotion = 'LOCOMOTION_STATE_SEATED'; s.seatName = 'Pilot'; s.locName = 'Area18'; s.jurisdiction = 'UEE';
  s.contractTitle = 'Delivery Job'; s.contractObj = 'Deliver the package'; s.contractObjDone = 1; s.contractObjTotal = 3;
  s.hasDebug = true; s.fps = 60; s.srvFps = 30; s.ping = 42;
  // on-foot vitals shown when toggling preview to player mode
  s.hasVitals = true; s.hasPHealth = true; s.pHealth = 82; s.pHealthMax = 100;
  s.hasOxygen = true; s.pOxygen = 97; s.pOxygenMax = 100; s.hasThirst = true; s.pThirst = 62; s.pThirstMax = 100;
  s.hasHunger = true; s.pHunger = 38; s.pHungerMax = 100; s.hasHeart = true; s.pHeart = 72;
  s.hasBodyTemp = true; s.pTemp = 36.8; s.hasGravity = true; s.pGravity = 1.0; s.hasPressure = true; s.pPressure = 1.02;
  s.hasIntox = true; s.pIntox = 0; s.hasEnv = true; s.hasEnvTemp = true; s.envTemp = 21.4; s.hasEnvRad = true; s.envRad = 0.02;
  s.hasEnvBreath = true; s.envBreathable = true;
  return s;
}

// ------------------------------------------------------------------ connection
function getBase() {
  let b = localStorage.getItem('scmfd.host') || '';
  if (!b) {
    if (location.protocol === 'http:' || location.protocol === 'https:') b = location.host;
    else b = '127.0.0.1:8787';
  }
  b = b.replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(b)) b = 'http://' + b;
  return b;
}
function authHeaders(extra) {
  const h = Object.assign({}, extra || {});
  if (S.token) h['X-MFD-Token'] = S.token;
  return h;
}
function baseFetch(path, opts) {
  const o = Object.assign({}, opts || {});
  o.headers = authHeaders(o.headers);
  return fetch(getBase() + path, o).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); });
}
function handleDisconnect(reason) {
  S.connected = false; S.linkLost = S.everConnected; S.status = 'offline';
  if (S.es) { try { S.es.close(); } catch (_) {} S.es = null; }
  if (!S.preview) { S.mode = 'ship'; }
  clearTimeout(S.reconnectTimer);
  S.reconnectTimer = setTimeout(connectStream, 2000);
}
function handlePayloadData(data) {
  let payload; try { payload = JSON.parse(data); } catch (_) { return; }
  const snap = parseSnapshot(payload);
  const wasConnected = S.connected;
  S.snap = snap; S.lastSnapAt = Date.now(); S.connected = true; S.linkLost = false; S.status = snap.bridgeStatus || 'live';
  if (!S.everConnected || !wasConnected) {
    S.everConnected = true;
    if (!S.introShown) { S.introStart = Date.now(); S.introShown = true; }
  }
  if (!S.preview) {
    let want = S.mode;
    if (onFoot(snap) && !seated(snap)) want = 'player';
    else if (snap.hasVehicle || seated(snap)) want = 'ship';
    if (snap.hasActor && want !== S.mode) {
      if (S.modeCand !== want) { S.modeCand = want; S.modeCandAt = Date.now(); }
      else if (Date.now() - S.modeCandAt > 320) { switchMode(want); S.modeCand = null; }
    } else S.modeCand = null;
  }
  if (snap.actionKeys && Object.keys(snap.actionKeys).length && !S.actions.size) {
    S.actions = new Set(Object.values(snap.actionKeys));
  }
  if (!wasConnected) refreshActions(false);
  detectNotifications(snap);
  applyCurrentTheme(false);
}
function connectStream() {
  if (S.es) { try { S.es.close(); } catch (_) {} S.es = null; }
  if (!S.token) { S.connected = false; S.status = 'need_pair'; return; }
  let es;
  try { es = new EventSource(getBase() + '/events?token=' + encodeURIComponent(S.token)); }
  catch (e) { handleDisconnect('eventsource'); return; }
  S.es = es;
  es.onopen = () => { S.status = 'connecting'; };
  es.onerror = () => { if (S.es === es) handleDisconnect('error'); };
  es.onmessage = (ev) => handlePayloadData(ev.data);
  es.addEventListener('frame', (ev) => handlePayloadData(ev.data));
  es.addEventListener('status', (ev) => handlePayloadData(ev.data));
}
function refreshActions(force) {
  if (S.preview || !S.token) return;
  if (!force && Date.now() - S.actionsFetchedAt < 45000) return;
  S.actionsFetchedAt = Date.now();
  baseFetch('/api/actions' + (force ? '?fresh=1' : '')).then(j => {
    if (j && Array.isArray(j.actions)) S.actions = new Set(j.actions.map(a => typeof a === 'string' ? a : a.actionName).filter(Boolean));
    else if (j && j.keys) S.actions = new Set(Object.values(j.keys));
  }).catch(() => {});
}
function sendAction(act, holdMs) {
  if (!act) return;
  const label = actionCN(act);
  if (S.preview) { notify(T('{0} · 预览模式（未发送到游戏）', T(label)), true); return; }
  const name = (S.snap && S.snap.actionKeys && S.snap.actionKeys[act]) || act;
  baseFetch('/api/trigger', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ key: act, action: name, holdMs: holdMs || 0 }) })
    .then(j => { if (j && j.ok === false) notify(T(label) + ' · ' + (j.error || '失败'), false); })
    .catch(e => notify(T(label) + ' · ' + e.message, false));
}
function saveLink(host, token, pass) {
  host = (host || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  token = (token || '').trim(); pass = (pass || '').trim();
  if (host) localStorage.setItem('scmfd.host', host); else localStorage.removeItem('scmfd.host');
  if (token) localStorage.setItem('scmfd.token', token); else localStorage.removeItem('scmfd.token');
  if (pass) localStorage.setItem('scmfd.pass', pass); else localStorage.removeItem('scmfd.pass');
  S.host = host; S.token = token; S.pass = pass;
  S.everConnected = false; S.introShown = false; S.linkLost = false; S.status = 'connecting';
  connectStream(); refreshActions(true);
  if (pass) fetch(getBase() + '/api/session', { method: 'POST', headers: authHeaders({ 'Content-Type': 'application/json' }), body: JSON.stringify({ passphrase: pass }) }).catch(() => {});
}
function restoreLink() {
  try {
    const q = new URLSearchParams(location.search);
    if (q.get('host')) localStorage.setItem('scmfd.host', q.get('host'));
    if (q.get('token')) localStorage.setItem('scmfd.token', q.get('token'));
    if (q.get('host') || q.get('token')) history.replaceState(null, '', location.pathname + location.hash);
  } catch (_) {}
  S.host = localStorage.getItem('scmfd.host') || '';
  S.token = localStorage.getItem('scmfd.token') || '';
  S.pass = localStorage.getItem('scmfd.pass') || '';
}

// ------------------------------------------------------------------ update check
function isNewer(a, b) {
  const pa = String(a).split('.').map(Number), pb = String(b).split('.').map(Number);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const x = pa[i] || 0, y = pb[i] || 0; if (x > y) return true; if (x < y) return false;
  }
  return false;
}
function checkUpdate(manual) {
  if (manual) notify(T('正在检测新版本…'), true);
  const go = (url, fallback) => fetch(url, { headers: { 'Accept': 'application/vnd.github+json' } })
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .catch(() => fetch(fallback).then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }));
  go(getBase() + '/api/update', 'https://api.github.com/repos/Fuyoo-SC/StarBox/releases/latest').then(j => {
    const ver = String(j.tag_name || j.version || j.latest || '').replace(/^v/i, '');
    if (!ver) throw new Error('bad release');
    if (!isNewer(ver, VERSION)) { if (manual) notify(T('已是最新版本') + ' · ' + VERSION, true); return; }
    const skip = localStorage.getItem('update_skip_version') || '';
    if (!manual && skip === ver) return;
    let url = j.html_url || j.htmlUrl || 'https://github.com/Fuyoo-SC/StarBox/releases/latest';
    let reload = false;
    if (HARMONY) {
      // HarmonyOS self-distribution: open the HAP asset in the system browser, install manually.
      if (Array.isArray(j.assets)) {
        const a = j.assets.find(x => String(x.name || '').toLowerCase() === 'starbox.hap');
        if (a && a.browser_download_url) url = a.browser_download_url;
      } else if (j.hapUrl) url = j.hapUrl;
    } else reload = true; // web/PWA: reload loads the new app shell
    S.updateInfo = { version: ver, url, note: j.body || j.notes || '', reload };
    $('updateTitle').textContent = T('发现新版本') + ' v' + ver;
    $('updateBody').textContent = (S.preview ? '当前为预览模式，新版本 ' + ver + ' 已发布。\n' : '') + (String(j.name || '').trim() || 'StarBox v' + ver) + '\n\n' + String(j.body || j.notes || '').slice(0, 420);
    $('updateModal').hidden = false;
  }).catch(e => { if (manual) notify(T('检测新版本失败') + ' · ' + e.message, false); });
}

// ------------------------------------------------------------------ theme switching
function effectiveMode() { return S.preview ? S.previewMode : S.mode; }
function applyCurrentTheme(force) {
  const md = effectiveMode();
  let pal;
  if (S.preview && S.previewMode === 'player') pal = playerPalette();
  else if (md === 'player' && !S.preview) pal = playerPalette();
  else {
    let key = S.themeKey;
    if (S.followTheme) key = detectBrand(S.snap ? S.snap.shipMaker : '', S.snap ? S.snap.shipClass : '');
    pal = paletteFromBrand(BRAND_MAP[key] || BRAND_MAP.RSI);
  }
  const changed = !force && S.pal && S.pal.key !== pal.key;
  S.pal = pal;
  const tm = document.querySelector('meta[name="theme-color"]');
  if (tm) tm.setAttribute('content', rgbToCss(...hexToRgb(pal.bg)));
  if (changed) { S.xfadeAt = Date.now(); }
  return changed;
}
function chooseTheme(key) {
  if (!BRAND_MAP[key]) return;
  S.themeKey = key; S.followTheme = false; applyCurrentTheme(false); saveStore();
  notify(T('已切换主题色') + ' · ' + T(BRAND_MAP[key].cn), true);
}
function followTheme() {
  S.followTheme = true; applyCurrentTheme(false); saveStore();
  notify(T('已跟随游戏所驾驶船舶配色'), true);
}

// ------------------------------------------------------------------ notifications feed
const NOTIF_CATS = ['SHIP CHANGED','SHIELD LOW','SHIELD DOWN','MAJOR FAULT','MISSILE WARNING','INCOMING HIT','PROXIMITY','QUANTUM TRAVEL','SEAT','DOORS','CONTRACT ACCEPTED','CONTRACT COMPLETE','OBJECTIVE UPDATE','MAIN POWER','LANDING GEAR','WING TRANSFORM','TOUCHDOWN','MASTER MODE','OPERATOR MODE','ARMISTICE ENTERED','DESTINATION SET','ARRIVED','ACTOR EVENT'];
function pushNotif(cat, title, detail, level) {
  if (!S.notifOn.has(cat)) return;
  if (S.notifs.length && S.notifs[S.notifs.length - 1].title === title && Date.now() - S.notifs[S.notifs.length - 1].at < 2500) return;
  S.notifs.push({ id: S.nid++, cat, title, detail: detail || '', level: level || 0, at: Date.now() });
  if (S.notifs.length > 24) S.notifs.shift();
  S.notifAnimAt = Date.now();
}
function detectNotifications(s) {
  if (!s) return;
  const prev = S._prevSnap;
  if (prev) {
    if (s.shipName && prev.shipName !== s.shipName) pushNotif('SHIP CHANGED', T('飞船已切换：{0}', s.shipName), s.shipMaker, 0);
    const sh = s.hasShield ? s.shieldLevel : 1, psh = prev.hasShield ? prev.shieldLevel : 1;
    if (s.hasShield && sh <= 0.001 && psh > 0.001) pushNotif('SHIELD DOWN', T('护盾破碎'), s.shipName, 3);
    else if (s.hasShield && sh <= 0.30 && psh > 0.30) pushNotif('SHIELD LOW', T('护盾告急'), Math.round(sh * 100) + '%', 1);
    const bad = (x) => (x || '').includes('MAJOR');
    for (const [k, cat, label] of [['annMisl','MISSILE WARNING','导弹来袭'],['annHit','INCOMING HIT','被击中'],['annProx','PROXIMITY','接近告警'],['annPwr','MAIN POWER','系统严重警告']]) {
      if (bad(s[k]) && !bad(prev[k])) pushNotif(cat, T(label), s.shipName, k === 'annProx' ? 1 : 3);
    }
    if (s.locomotion !== prev.locomotion) {
      if (onFoot(s) && !onFoot(prev)) pushNotif('SEAT', T('玩家模式'), T('下驾驶位'), 0);
      else if (seated(s) && !seated(prev)) pushNotif('SEAT', T('飞船模式'), s.shipName || T('上驾驶位'), 0);
    }
    if (s.gear !== prev.gear && s.gear) pushNotif('LANDING GEAR', T('起落架'), gearText(s.gear), 0);
    if (s.masterMode !== prev.masterMode && s.masterMode) pushNotif('MASTER MODE', T('主模式切换'), masterModeText(s.masterMode), 0);
    if (s.qState !== prev.qState && s.qState) pushNotif('QUANTUM TRAVEL', T('进入量子'), quantumText(s.qState), 0);
    for (const ev of s.events) if (!prev.events.includes(ev) && ev.includes('CONTRACT')) pushNotif('CONTRACT ACCEPTED', T('合约接取'), s.contractTitle || '', 0);
  }
  S._prevSnap = s;
}

// ------------------------------------------------------------------ formatting & labels
function stripEnum(raw) { return String(raw || '').replace(/^[A-Z0-9]+_(VEHICLE_|DOOR_|SHIP_|MASTER_|QUANTUM_|ANNUNCIATOR_)/, '').replace(/^VEHICLE_/, ''); }
function gearText(g) { const s = String(g || ''); if (s.includes('RETRACTED')) return T('已收起'); if (s.includes('DEPLOYED')) return T('已放下'); if (s.includes('DEPLOYING')) return T('放下中'); if (s.includes('RETRACTING')) return T('收起中'); return '—'; }
function deployText(g) { return gearText(g); }
function onOff(b) { return b ? T('开') : T('关'); }
function masterModeText(m) {
  m = String(m || '');
  if (m.includes('SCM')) return T('战斗'); if (m.includes('NAV')) return T('导航'); if (m.includes('STEALTH')) return T('隐身');
  if (m.includes('MINING')) return T('采矿'); if (m.includes('SALVAGE')) return T('打捞'); return '—';
}
function quantumText(q) {
  q = String(q || '');
  if (q.includes('SPOOLING')) return T('校准中'); if (q.includes('CALIBRATING')) return T('校准中');
  if (q.includes('READY')) return T('就绪'); if (q.includes('TRAVEL')) return T('量子航行'); if (q.includes('OFF')) return T('关'); return '—';
}
function annText(a) {
  a = String(a || ''); if (a.includes('MAJOR')) return T('严重'); if (a.includes('MINOR')) return T('注意'); if (a.includes('NOMINAL')) return T('正常'); if (a.includes('OFF')) return T('关'); return '—';
}
function fmtHz(hz) { const n = Number(hz) || 0; return n >= 10 ? n.toFixed(0) : n.toFixed(1); }
function fmtNum(v, d) { const n = Number(v); return isFinite(n) ? n.toFixed(d === undefined ? 0 : d) : '—'; }
function pctStr(v) { return Number.isFinite(v) ? Math.round(v * 100) + '%' : '—'; }
const EMOTE_EN = Object.create(null);
(function () {
  const cnToEn = new Map();
  for (const r of langRows) if (r && r.length > 1) cnToEn.set(r[0], r[1]);
  for (const [id, cn] of EMOTES) EMOTE_EN[id] = (cnToEn.get(cn) || cn).toUpperCase();
})();
function actionCN(id) {
  if (id === '__settings') return '模式切换'; if (id === '__mining') return '采矿'; if (id === '__salvage') return '打捞'; if (id === '__turret') return '远程炮塔';
  if (EMOTE_MAP[id]) return EMOTE_MAP[id];
  return CAT_MAP[id] ? CAT_MAP[id].cn : id;
}
function actionEN(id) {
  if (id === '__settings') return 'MASTER MODE'; if (id === '__mining') return 'MINING'; if (id === '__salvage') return 'SALVAGE'; if (id === '__turret') return 'REMOTE TURRET';
  if (EMOTE_EN[id]) return EMOTE_EN[id];
  return CAT_MAP[id] ? CAT_MAP[id].en : '';
}
function actionLabel(id) { return T(actionCN(id)); }
function specialAvail(id) {
  if (id === '__mining') return true; if (id === '__salvage') return true;
  if (id === '__turret') return !!(S.snap && (S.snap.hasTurret || (S.snap.actions && false)) || S.preview);
  return true;
}
function isAvail(id) {
  if (S.preview || !S.actions.size) return true;
  if (id.startsWith('__')) return specialAvail(id);
  return S.actions.has(id);
}
function settingActive(key) { return !!(S.snap && S.snap.setActive && S.snap.setActive[key]); }
function btnInfo(id) {
  const s = S.preview ? (S._demo || (S._demo = demoSnapshot())) : S.snap;
  const cn = actionLabel(id), en = actionEN(id);
  let value = '', on = false, known = false;
  if (id === '__settings') { value = masterModeText(s && s.masterMode); known = !!(s && s.masterMode); }
  else if (id === 'v_toggle_landing_system' || id === 'v_deploy_landing_system' || id === 'v_retract_landing_system') { value = gearText(s && s.gear); known = !!(s && s.gear); on = !!(s && s.gear && s.gear.includes('DEPLOYED')); }
  else if (id.startsWith('v_vtol')) { value = gearText(s && s.vtol); known = !!(s && s.vtol); on = !!(s && s.vtol && s.vtol.includes('DEPLOYED')); }
  else if (id.startsWith('v_transform')) { value = gearText(s && s.transform); known = !!(s && s.hasTransform); on = !!(s && s.transform && s.transform.includes('DEPLOYED')); }
  else if (id.startsWith('v_ifcs_vector_decoupling') || id === 'v_ifcs_vector_decoupling_toggle') { value = s && s.hasCoupled ? (s.coupled ? T('耦合') : T('解耦')) : '—'; known = !!(s && s.hasCoupled); on = !!(s && s.coupled); }
  else if (id === 'v_flight_advanced_hud_toggle') { on = settingActive('advancedHudEnabledScm') || settingActive('advancedHudEnabledNav'); value = onOff(on); known = !!(s && s.hasSettings); }
  else if (id === 'v_lights' || id === 'v_lights_on' || id === 'v_lights_off') { on = !!(s && s.lightsOn); value = onOff(on); known = !!(s && s.hasLights); }
  else if (id === 'v_light_amplification_toggle') { on = !!(s && s.nightVision); value = onOff(on); known = !!(s && s.hasSettings); }
  else if (id === 'v_power_toggle' || id.startsWith('v_power_set')) { const p = s && s.hasPower; if (id === 'v_power_toggle') { on = p && powerOn(s); } else if (id.includes('weapons')) on = !!(p && s.pwWpn); else if (id.includes('thrusters')) on = !!(p && s.pwThr); else if (id.includes('shields')) on = !!(p && s.pwShld); else if (id.includes('lifesupport')) on = !!(p && s.pwLife); else if (id.includes('coolers')) on = !!(p && s.pwCool); else on = !!(p && s.pwPwr); value = p ? onOff(on) : '—'; known = p; }
  else if (id === 'v_toggle_qdrive_engagement') { value = quantumText(s && s.qState); known = !!(s && s.hasQuantum); on = !!(s && s.qState && s.qState.includes('TRAVEL')); }
  else if (id === 'v_atc_request') { value = ''; }
  else if (id === 'v_master_mode_cycle' || id === 'v_master_mode_set_nav' || id === 'v_master_mode_set_scm') { value = masterModeText(s && s.masterMode); known = !!(s && s.masterMode); }
  else if (id === 'v_ifcs_speed_limiter_toggle') { on = settingActive('ifcsSpeedLimiter'); value = onOff(on); known = !!(s && s.hasSettings); }
  else if (id === 'v_ifcs_toggle_gforce_safety') { on = settingActive('ifcsGForceSafety'); value = onOff(on); known = !!(s && s.hasSettings); }
  else if (id === 'v_toggle_all_doors') { value = s && s.hasDoors ? (String(s.doorOpen).includes('OPEN') ? T('开') : T('关')) : '—'; known = !!(s && s.hasDoors); }
  const available = isAvail(id);
  return { id, cn, en, value, on, known, available, state: on ? 1 : 0 };
}
function playerPages() {
  const rest = S.emoteOrder.filter(id => !S.favorites.includes(id));
  return 1 + Math.max(1, Math.ceil(rest.length / 8));
}
function playerPageIds(p) {
  if (p === 0) { const arr = S.favorites.slice(0, 8); while (arr.length < 8) arr.push(''); return arr; }
  const rest = S.emoteOrder.filter(id => !S.favorites.includes(id));
  const start = (p - 1) * 8; const arr = rest.slice(start, start + 8);
  while (arr.length < 8) arr.push('');
  return arr;
}
function sideIds(mode, page) {
  if (mode === 'ship') return (S.slotsShip[clamp(page, 0, 3)] || S.slotsShip[0]).slice(0, 8);
  return playerPageIds(page);
}
function switchMode(md, force) {
  if (!force && S.mode === md) return;
  S.xfadeAt = Date.now(); S.xfadePrevMode = S.mode; S.mode = md;
  applyCurrentTheme(false);
}
function cyclePage(dir) {
  if (effectiveMode() === 'ship') { S.page = (S.page + dir + 4) % 4; S.xfadeAt = Date.now(); }
  else { const n = playerPages(); S.playerPage = (S.playerPage + dir + n) % n; S.xfadeAt = Date.now(); }
  S.notifExpand = false; saveStore();
}

// ------------------------------------------------------------------ layout (virtual canvas 1500×>=900)
const L = {};
function computeLayout(cssW, cssH, ins) {
  const aw = Math.max(300, cssW - ins.l - ins.r), ah = Math.max(240, cssH - ins.t - ins.b);
  const aspect = aw / ah;
  let W, DH;
  if (aspect >= 1500 / 900) { W = Math.max(MIN_W, BASE_H * aspect); DH = BASE_H; }
  else { W = MIN_W; DH = W / aspect; }
  S.W = W; S.DH = DH;
  const scale = Math.min(aw / W, ah / DH);
  S.scale = scale; S.tx = ins.l + (aw - W * scale) / 2; S.ty = ins.t + (ah - DH * scale) / 2;
  const top = { x: M, y: M, w: W - 2 * M, h: 92 };
  L.top = top;
  L.mode = { x: top.x, y: top.y, w: 226, h: top.h };
  L.lang = { x: L.mode.x + L.mode.w + 8, y: top.y, w: 44, h: top.h };
  L.link = { x: top.x + top.w - 232, y: top.y, w: 232, h: top.h };
  L.theme = { x: L.link.x - 8 - 44, y: top.y, w: 44, h: top.h };
  L.notif = { x: L.lang.x + L.lang.w + 8, y: top.y, w: L.theme.x - 8 - (L.lang.x + L.lang.w + 8), h: top.h };
  const y0 = top.y + top.h + 22, bottomH = 106, bottomY = DH - M - bottomH;
  L.bottomY = bottomY; L.bottomH = bottomH;
  const sideW = 232, sideTop = y0, sideBottom = bottomY - 10;
  const rowGap = 10, rowH = (sideBottom - sideTop - 3 * rowGap) / 4;
  L.sideW = sideW; L.rowH = rowH;
  L.left = []; L.right = [];
  for (let i = 0; i < 4; i++) {
    L.left.push({ x: M, y: sideTop + i * (rowH + rowGap), w: sideW, h: rowH });
    L.right.push({ x: W - M - sideW, y: sideTop + i * (rowH + rowGap), w: sideW, h: rowH });
  }
  L.prev = { x: M, y: bottomY, w: sideW, h: bottomH };
  L.next = { x: W - M - sideW, y: bottomY, w: sideW, h: bottomH };
  const midX = M + sideW + 12, midR = W - M - sideW - 12, midW = midR - midX;
  L.mid = { x: midX, y: y0, w: midW, h: sideBottom - y0 };
  L.cx = W / 2; L.cy = y0 + (sideBottom - y0) * 0.47; L.ringR = 148;
  L.atc = { x: midX, y: bottomY, w: 202, h: bottomH };
  L.modeBtn = { x: midR - 202, y: bottomY, w: 202, h: bottomH };
  L.speed = { x: L.atc.x + L.atc.w + 10, y: bottomY, w: L.modeBtn.x - 10 - (L.atc.x + L.atc.w + 10), h: bottomH };
  L.infoL = { x: midX, y: y0 + 6, w: (L.cx - L.ringR - 22) - midX, h: sideBottom - y0 - 12 };
  L.infoR = { x: L.cx + L.ringR + 22, y: y0 + 6, w: midR - (L.cx + L.ringR + 22), h: sideBottom - y0 - 12 };
  const pw = (midW - 2 * 10) / 3;
  L.playBtn = [0, 1, 2].map(i => ({ x: midX + i * (pw + 10), y: bottomY, w: pw, h: bottomH }));
  L.splash = { preview: { x: (W - 240) / 2, y: DH * 0.47 + 172, w: 240, h: 66 } };
  L.cust = { x: Math.max(250, W * 0.17), y: y0 + 10, w: Math.min(W * 0.66, 980), h: sideBottom - y0 - 20 };
  L.themePanel = { x: Math.max(210, (W - 1080) / 2), y: y0 + 6, w: Math.min(1080, W - 420), h: sideBottom - y0 - 12 };
  L.langPanel = { x: (W - 560) / 2, y: y0 + 30, w: 560, h: Math.min(sideBottom - y0 - 40, 560) };
}

// ------------------------------------------------------------------ drawing primitives
function font(size, bold, cond) {
  const fam = cond ? '"Arial Narrow", "Barlow Condensed", "Roboto Condensed", "Microsoft YaHei", sans-serif' : '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "HarmonyOS Sans SC", sans-serif';
  return (bold === false ? '500 ' : '700 ') + Math.max(1, size) + 'px ' + fam;
}
function txt(str, x, y, size, color, align, bold, cond, baseline) {
  ctx.font = font(size, bold !== false, !!cond);
  ctx.textAlign = align || 'left'; ctx.textBaseline = baseline || 'middle';
  ctx.fillStyle = color; ctx.fillText(String(str), x, y);
}
function measureT(str, size, bold, cond) { ctx.font = font(size, bold !== false, !!cond); return ctx.measureText(String(str)).width; }
function fitTxt(str, x, y, size, minSize, color, align, bold, cond, maxW) {
  let sz = size; const s = String(str);
  while (sz > minSize && measureT(s, sz, bold, cond) > maxW) sz -= 0.7;
  txt(s, x, y, sz, color, align, bold, cond);
}
function rr(x, y, w, h, r, fill, stroke, sw) {
  r = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = sw || 1; ctx.stroke(); }
}
function rrS(x, y, w, h, r, stroke, sw) { rr(x, y, w, h, r, null, stroke, sw); }
function line(x1, y1, x2, y2, color, sw) { ctx.beginPath(); ctx.moveTo(x1, y1); ctx.lineTo(x2, y2); ctx.strokeStyle = color; ctx.lineWidth = sw || 1; ctx.stroke(); }
function circle(cx, cy, r, fill, stroke, sw) { ctx.beginPath(); ctx.arc(cx, cy, r, 0, Math.PI * 2); if (fill) { ctx.fillStyle = fill; ctx.fill(); } if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = sw || 1; ctx.stroke(); } }
function arc(cx, cy, r, a0, a1, color, sw) { ctx.beginPath(); ctx.arc(cx, cy, r, a0, a1); ctx.strokeStyle = color; ctx.lineWidth = sw || 1; ctx.lineCap = 'round'; ctx.stroke(); ctx.lineCap = 'butt'; }
function bevelPath(x, y, w, h, cut) {
  cut = cut === undefined ? CUT : cut;
  ctx.beginPath();
  ctx.moveTo(x + cut, y); ctx.lineTo(x + w, y); ctx.lineTo(x + w, y + h - cut); ctx.lineTo(x + w - cut, y + h);
  ctx.lineTo(x, y + h); ctx.lineTo(x, y + cut); ctx.closePath();
}
function bevelBox(x, y, w, h, cut, fill, stroke, sw) {
  bevelPath(x, y, w, h, cut);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = sw || 1; ctx.stroke(); }
}
function brackets(x, y, w, h, len, color, sw) {
  const x2 = x + w, y2 = y + h; ctx.strokeStyle = color; ctx.lineWidth = sw || 1; ctx.beginPath();
  ctx.moveTo(x, y + len); ctx.lineTo(x, y); ctx.lineTo(x + len, y);
  ctx.moveTo(x2 - len, y); ctx.lineTo(x2, y); ctx.lineTo(x2, y + len);
  ctx.moveTo(x2, y2 - len); ctx.lineTo(x2, y2); ctx.lineTo(x2 - len, y2);
  ctx.moveTo(x + len, y2); ctx.lineTo(x, y2); ctx.lineTo(x, y2 - len);
  ctx.stroke();
}
function addHit(key, r, extra) { S.hits.push(Object.assign({ key, l: r.x, t: r.y, r: r.x + r.w, b: r.y + r.h }, extra || {})); }
function hitAt(x, y) { for (let i = S.hits.length - 1; i >= 0; i--) { const h = S.hits[i]; if (x >= h.l && x <= h.r && y >= h.t && y <= h.b) return h; } return null; }
function P() { return S.pal; }
function ink() { return P().light ? 0xFF0E141B : P().bg; }
function inkCss(alpha) { return argb(ink(), alpha === undefined ? 1 : alpha); }

// ------------------------------------------------------------------ alert animation (170ms crossfade)
function updateAlert(now) {
  let target = 0;
  if (!S.preview && S.connected && S.snap) {
    target = effectiveMode() === 'player' ? trackPlayerAlert(S.snap, now) : shipAlertLevel(S.snap);
  }
  const A = S.alert;
  if (target !== A.target) {
    A.prevLvl = A.target === undefined ? 0 : A.target;
    A.prevFrom = A.alpha;
    A.target = target; A.at = now;
  }
  A.lvl = target;
  const k = easeOut(clamp01((now - A.at) / 170));
  A.alpha = target ? k : 0;
  A.prevAlpha = (A.prevLvl || 0) ? A.prevFrom * (1 - k) : 0;
}
function drawAlertLayer(col, alpha, lvl, t, under) {
  if (!col || alpha <= 0.005) return;
  const W = S.W, DH = S.DH;
  const beat = alertBeat(t, lvl), w = alertWeight(lvl);
  const lightK = P().light ? (under ? 0.65 : 0.55) : 1;
  if (under) {
    const a = Math.round((9 + 4 * w + (10 + 6 * w) * beat) * lightK) / 255;
    rr(0, 0, W, DH, 0, argb(col, a * alpha));
  } else {
    const a = Math.round((8 + 5 * w + (10 + 6 * w) * beat) * lightK) / 255;
    rr(0, 0, W, DH, 0, argb(col, a * alpha));
    const g = 0.28 + 0.72 * beat, depth = 26 + 8 * w;
    rrS(4, 4, W - 8, DH - 8, 12, argb(col, (26 + 44 * g) / 255 * alpha), (depth * 1.05 + 12));
    rrS(5, 5, W - 10, DH - 10, 11, argb(col, (54 + 66 * g) / 255 * alpha), (depth * 0.55 + 4));
    const steps = 10;
    for (let i = 0; i < steps; i++) {
      const k0 = i / steps, k1 = (i + 1) / steps, km = (k0 + k1) / 2, fall = 1 - km;
      const aa = ((64 + 96 * g) * fall * fall + 6) / 255 * alpha;
      const slice = argb(mixColor(col, 0xFFFFFFFF, 0.34 * fall), aa);
      const y0 = depth * k0, y1 = depth * k1;
      rr(0, y0, W, y1 - y0, 0, slice);
      rr(0, DH - y1, W, y1 - y0, 0, slice);
      rr(y0, depth, y1 - y0, DH - depth * 2, 0, slice);
      rr(W - y1, depth, y1 - y0, DH - depth * 2, 0, slice);
    }
    rrS(3.5, 3.5, W - 7, DH - 7, 10, argb(lighten(col, 0.42), (150 + 96 * g) / 255 * alpha), 4.2);
    brackets(10, 10, W - 20, DH - 20, 46, argb(lighten(col, 0.30), (90 + 110 * g) / 255 * alpha), 2.4);
  }
}

// ------------------------------------------------------------------ background
function drawBackdrop(t) {
  const W = S.W, DH = S.DH, pal = P();
  ctx.fillStyle = rgbToCss(...hexToRgb(pal.bg));
  ctx.fillRect(0, 0, W, DH);
  // soft centre glow
  try {
    const g = ctx.createRadialGradient(W / 2, DH * 0.48, 30, W / 2, DH * 0.48, Math.max(W, DH) * 0.62);
    g.addColorStop(0, argb(pal.line2, pal.light ? 0.25 : 0.20));
    g.addColorStop(0.55, argb(pal.panel2, 0.10));
    g.addColorStop(1, argb(pal.bg, 0));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, DH);
  } catch (_) {}
  // fine grid + diagonal accents
  ctx.strokeStyle = argb(pal.line2, pal.light ? 0.16 : 0.11); ctx.lineWidth = 1;
  ctx.beginPath();
  for (let x = 0; x <= W; x += 60) { ctx.moveTo(x, 0); ctx.lineTo(x, DH); }
  for (let y = 0; y <= DH; y += 60) { ctx.moveTo(0, y); ctx.lineTo(W, y); }
  ctx.stroke();
  ctx.strokeStyle = argb(pal.line2, 0.22); ctx.lineWidth = 1.2;
  ctx.beginPath();
  ctx.moveTo(W * 0.30, 0); ctx.lineTo(W * 0.47, DH); ctx.moveTo(W * 0.70, 0); ctx.lineTo(W * 0.53, DH);
  ctx.moveTo(0, DH * 0.30); ctx.lineTo(W, DH * 0.44); ctx.moveTo(0, DH * 0.70); ctx.lineTo(W, DH * 0.56);
  ctx.stroke();
  // top/bottom vignette
  const g2 = ctx.createLinearGradient(0, 0, 0, DH);
  g2.addColorStop(0, 'rgba(0,0,0,0.16)'); g2.addColorStop(0.18, 'rgba(0,0,0,0)'); g2.addColorStop(0.82, 'rgba(0,0,0,0)'); g2.addColorStop(1, 'rgba(0,0,0,0.22)');
  ctx.fillStyle = g2; ctx.fillRect(0, 0, W, DH);
}

// ------------------------------------------------------------------ intro splash
function drawIntro(now) {
  if (!S.connected || !S.introShown) return;
  const el = now - S.introStart;
  if (el > 3800) return;
  const pal = P(), W = S.W, DH = S.DH;
  let alpha = 1;
  if (el > 2600) alpha = clamp01(1 - (el - 2600) / 1200);
  ctx.save(); ctx.globalAlpha = alpha;
  // dark veil over the cockpit
  ctx.fillStyle = argb(pal.bg, 0.96); ctx.fillRect(0, 0, W, DH);
  const cx = W / 2, cy = DH / 2 - 20;
  // radar rings
  for (let i = 0; i < 5; i++) {
    const r = 74 + i * 28;
    circle(cx, cy, r, null, argb(pal.line2, 0.55 - i * 0.08), 1.6);
  }
  const rot = el * 0.0005;
  arc(cx, cy, 190, rot, rot + 1.9, argb(pal.mint, 0.85), 6);
  arc(cx, cy, 190, rot + Math.PI, rot + Math.PI + 1.3, argb(pal.mint, 0.6), 6);
  arc(cx, cy, 166, -rot * 1.3, -rot * 1.3 + 2.4, argb(pal.mint, 0.45), 2.5);
  const appear = easeOut(clamp01(el / 900));
  ctx.globalAlpha = alpha * appear;
  const brandKey = S.followTheme ? detectBrand(S.snap && S.snap.shipMaker, S.snap && S.snap.shipClass) : S.themeKey;
  const brand = BRAND_MAP[brandKey] || BRAND_MAP.RSI;
  txt('星盒 ST@RBOX', cx, cy - 22, 56, argb(pal.cream, 0.96), 'center', true, true);
  txt(T(brand.cn) + ' · ' + brand.en, cx, cy + 34, 20, argb(pal.mint, 0.92), 'center', true, false);
  const dots = '.'.repeat(1 + Math.floor((el % 1200) / 300));
  txt(T('正在连接桥接') + dots, cx, DH - 80, 16, argb(pal.dim, 0.9), 'center', false, false);
  // scanning line
  const sy = (el * 0.35) % DH;
  line(0, sy, W, sy, argb(pal.mint, 0.10), 2);
  ctx.restore();
}

// ------------------------------------------------------------------ disconnected screen
function drawDisconnected(t) {
  const W = S.W, DH = S.DH, pal = P();
  drawBackdrop(t);
  const cx = W / 2, cy = DH / 2;
  txt(T('已断开连接'), cx, cy - 70, 64, argb(pal.cream, 0.96), 'center', true, true);
  let sub = T('点击右上角「游戏连接」填写配对码');
  if (S.status === 'need_pair' && !S.token) sub = T('点击右上角「游戏连接」填写配对码');
  else if (S.status === 'offline' || S.linkLost) sub = T('请确认电脑桥接已启动，并与手机处于同一 Wi-Fi');
  txt(sub, cx, cy - 6, 18, argb(pal.dim, 0.95), 'center', false, false);
  txt('StarBox Web ' + VERSION, cx, cy + 24, 14, argb(pal.dim2, 0.9), 'center', true, true);
  // preview mode button (styled like a primary cockpit button, light accent on dark background)
  const r = { x: (W - 250) / 2, y: cy + 96, w: 250, h: 62 };
  const pr = S.pressed === '__preview';
  const fill = lighten(mixColor(pal.mint, pal.panel2, 0.30), 0.18);
  bevelBox(r.x, r.y, r.w, r.h, 11, argb(fill, pr ? 0.95 : 0.88), argb(lighten(pal.mint, 0.3), 0.95), 2);
  txt(T('预览模式'), r.x + r.w / 2, r.y + 26, 23, inkCss(0.95), 'center', true, false);
  txt('PREVIEW MODE', r.x + r.w / 2, r.y + 48, 11.5, inkCss(0.7), 'center', true, true);
  addHit('__preview', r);
  // small top hint
  txt(T('预览模式可熟悉界面与自定义键位'), cx, cy + 188, 14, argb(pal.dim, 0.85), 'center', false, false);
}

// ------------------------------------------------------------------ top band
function panelBg(fillAlpha, strokeAlpha) {
  const pal = P();
  return { fill: argb(pal.panel, fillAlpha === undefined ? 0.82 : fillAlpha), stroke: argb(pal.line2, strokeAlpha === undefined ? 0.58 : strokeAlpha) };
}
function drawTopBand(s, t) {
  const pal = P(), md = effectiveMode();
  // mode capsule
  {
    const r = L.mode, pr = S.pressed === '__settings';
    const pb = panelBg(pr ? 0.95 : 0.84, 0.62);
    bevelBox(r.x, r.y, r.w, r.h, 11, pb.fill, pb.stroke, 1.6);
    circle(r.x + 18, r.y + 27, 6, argb(pal.mint, 0.95));
    const modeName = T(md === 'ship' ? '飞船模式' : '玩家模式');
    txt(modeName, r.x + 34, r.y + 27, 23, argb(pal.cream, 0.97), 'left', true, false);
    let delay = '— ms';
    if (!S.preview && s) delay = (s.ping >= 0 ? Math.round(s.ping) + ' ms' : '— ms');
    txt(T('延迟') + ' ' + delay, r.x + 16, r.y + 66, 20, argb(pal.dim, 0.95), 'left', true, false);
    addHit('__settings', r, { mode: 1 });
  }
  // L button
  {
    const r = L.lang, pr = S.pressed === '__lang';
    bevelBox(r.x, r.y, r.w, r.h, 9, argb(pr ? pal.panel2 : pal.panel, 0.86), argb(pal.line2, 0.62), 1.5);
    txt('L', r.x + r.w / 2, r.y + 34, 27, argb(pal.cream, 0.95), 'center', true, true);
    txt(langCode.toUpperCase(), r.x + r.w / 2, r.y + 68, 11.5, argb(pal.dim, 0.9), 'center', true, true);
    addHit('__lang', r);
  }
  // C / theme button
  {
    const r = L.theme, pr = S.pressed === '__theme';
    bevelBox(r.x, r.y, r.w, r.h, 9, argb(pr ? pal.panel2 : pal.panel, 0.86), argb(pal.line2, 0.62), 1.5);
    txt('C', r.x + r.w / 2, r.y + 34, 27, argb(pal.cream, 0.95), 'center', true, true);
    const label = S.followTheme ? T('跟随') : (BRAND_MAP[S.themeKey] ? T(BRAND_MAP[S.themeKey].short) : 'RSI');
    fitTxt(label, r.x + r.w / 2, r.y + 68, 11.5, 8, argb(pal.mint, 0.95), 'center', true, false, r.w - 5);
    addHit('__theme', r);
  }
  // notification bar
  drawNotifBar(t);
  // link panel
  drawLinkBtn(s, t);
  if (S.preview) {
    const tip = T('当前为预览模式，可熟悉星盒操作并自定义键位，长按左上角模式区域退出');
    txt(tip, L.notif.x + L.notif.w / 2, L.top.y + L.top.h + 12, 13.5, argb(P().mint, 0.95), 'center', true, false);
  }
}
function drawNotifBar(t) {
  const pal = P(), r = L.notif, pr = S.pressed === '__notif';
  bevelBox(r.x, r.y, r.w, r.h, 11, argb(pr ? pal.panel2 : pal.panel, 0.84), argb(pal.line2, 0.60), 1.6);
  // accent stripe left
  rr(r.x + 8, r.y + 12, 3, r.h - 24, 2, argb(pal.mint, 0.8));
  const list = S.notifs;
  if (!list.length) {
    txt(T('通知') + ' NOTIFICATIONS', r.x + 22, r.y + 20, 12, argb(pal.dim, 0.88), 'left', true, true);
    txt(T('暂无通知'), r.x + 22, r.y + 48, 22, argb(pal.dim, 0.92), 'left', true, false);
    txt(T('长按可设置通知类型'), r.x + r.w - 16, r.y + r.h - 18, 12, argb(pal.dim2, 0.95), 'right', false, false);
  } else {
    const it = list[list.length - 1];
    txt(T('通知') + ' NOTIFICATIONS', r.x + 22, r.y + 18, 12, argb(pal.dim, 0.88), 'left', true, true);
    fitTxt(it.title, r.x + 22, r.y + 44, 21, 13, argb(it.level >= 3 ? pal.red : pal.cream, 0.97), 'left', true, false, r.w - 120);
    const tm = new Date(it.at); const hh = String(tm.getHours()).padStart(2, '0'), mm = String(tm.getMinutes()).padStart(2, '0'), ss = String(tm.getSeconds()).padStart(2, '0');
    txt(hh + ':' + mm + ':' + ss + ' · ' + T(it.cat) + ' · ' + T('点击展开全部 {0} 条', list.length), r.x + 22, r.y + 72, 12.5, argb(pal.dim, 0.92), 'left', false, false);
    const badge = { x: r.x + r.w - 46, y: r.y + 14, w: 32, h: 20 };
    rr(badge.x, badge.y, badge.w, badge.h, 5, argb(pal.mint, 0.18), argb(pal.mint, 0.6), 1);
    txt(String(list.length), badge.x + badge.w / 2, badge.y + badge.h / 2, 12, argb(pal.cream, 0.95), 'center', true, true);
    if (S.notifExpand) drawNotifStack(t);
  }
  addHit('__notif', r, { long: 'notif' });
}
function drawNotifStack(t) {
  const pal = P(), r = L.notif, list = S.notifs;
  const show = list.slice().reverse().slice(0, 8);
  const x = r.x + 10, w = Math.min(560, r.w - 20), y0 = r.y + r.h + 8;
  const open = easeOut(clamp01((Date.now() - S.notifAnimAt) / 220));
  show.forEach((it, idx) => {
    const y = y0 + idx * 56 * open;
    if (y > L.bottomY - 40) return;
    const h = 50;
    bevelBox(x, y, w, h, 8, argb(pal.panel, 0.97), argb(it.level >= 3 ? pal.red : pal.line2, 0.8), 1.4);
    txt(it.title, x + 14, y + 19, 15, argb(it.level >= 3 ? pal.red : pal.cream, 0.97), 'left', true, false);
    txt((it.detail || '') + '  ' + T(it.cat), x + 14, y + 37, 11.5, argb(pal.dim, 0.9), 'left', false, false);
    const dr = { x: x + w - 30, y: y + 12, w: 20, h: 26 };
    txt('×', dr.x + 10, dr.y + 12, 20, argb(pal.dim, 0.9), 'center', true, false);
    addHit('ndel:' + (S.notifs.length - 1 - idx), dr);
  });
}
function drawLinkBtn(s, t) {
  const pal = P(), r = L.link, pr = S.pressed === '__link';
  bevelBox(r.x, r.y, r.w, r.h, 11, argb(pr ? pal.panel2 : pal.panel, 0.84), argb(pal.line2, 0.60), 1.6);
  txt(T('游戏连接'), r.x + 14, r.y + 24, 21, argb(pal.cream, 0.97), 'left', true, false);
  let line2 = T('未连接');
  if (S.preview) line2 = T('预览模式');
  else if (S.connected && s) {
    const fps = s.fps >= 0 ? Math.round(s.fps) : '—', sfps = s.srvFps >= 0 ? Math.round(s.srvFps) : '—';
    line2 = T('原生') + ' ' + fps + ' FPS · ' + T('服务器') + ' ' + sfps + ' FPS';
  } else if (S.status === 'connecting') line2 = T('连接中…');
  fitTxt(line2, r.x + 14, r.y + 56, 15.5, 11, argb(S.connected || S.preview ? pal.cream : pal.dim, 0.95), 'left', true, false, r.w - 58);
  // signal bars
  const sx = r.x + r.w - 44, base = r.y + 34;
  for (let i = 0; i < 4; i++) {
    const hh = 6 + i * 5;
    const on = S.connected || S.preview || (S.status === 'connecting' && i < 2);
    rr(sx + i * 9, base - hh, 6, hh, 1.5, argb(on ? pal.mint : pal.line2, on ? 0.9 : 0.5));
  }
  circle(sx + 40, r.y + 20, 3.5, argb(S.connected ? pal.mint : (S.preview ? pal.hot : pal.red), 0.95));
  addHit('__link', r, { long: 'link' });
}

// ------------------------------------------------------------------ buttons
function drawActionButton(id, r, opts) {
  opts = opts || {};
  const pal = P();
  const info = btnInfo(id);
  const pr = (opts.hitKey && S.pressed === opts.hitKey) || S.pressed === id;
  const avail = info.available !== false;
  const hover = opts.hover;
  const dimmed = opts.dimmed;
  const alertLvl = S.alert.lvl || 0;
  let fill, stroke, textCol, subCol;
  if (!avail) { fill = argb(pal.panel, 0.55); stroke = argb(pal.line, 0.45); textCol = argb(pal.dim2, 0.95); subCol = argb(pal.dim2, 0.8); }
  else if (info.on && opts.primaryOn) { fill = argb(lighten(pal.mint, 0.38), 0.92); stroke = argb(lighten(pal.mint, 0.4), 0.95); textCol = inkCss(0.95); subCol = inkCss(0.72); }
  else if (info.on) { fill = argb(mixColor(pal.panel2, pal.mint, 0.28), 0.90); stroke = argb(pal.mint, 0.9); textCol = argb(lighten(pal.cream, 0.25), 0.98); subCol = argb(pal.mint, 0.92); }
  else { fill = argb(pr ? pal.panel2 : mixColor(pal.panel, pal.panel2, pr ? 0.6 : 0.15), 0.88); stroke = argb(pal.line2, 0.75); textCol = argb(pal.cream, 0.96); subCol = argb(pal.dim, 0.92); }
  if (opts.primary) { fill = argb(mixColor(pal.panel2, pal.hot, 0.34), 0.92); stroke = argb(pal.hot, 0.9); subCol = argb(pal.hot, 0.95); }
  if (pr) { fill = argb(mixColor(avail ? pal.panel2 : pal.panel, pal.mint, 0.20), 0.96); }
  if (alertLvl && avail) {
    const col = alertColor(alertLvl), beat = alertBeat(Date.now(), alertLvl);
    stroke = argb(mixColor(stroke.startsWith('rgba') ? pal.line2 : pal.line2, col, 0.35 + 0.35 * beat), 0.9);
  }
  ctx.save();
  if (dimmed) ctx.globalAlpha *= 0.24;
  const cut = opts.cut === undefined ? 11 : opts.cut;
  bevelBox(r.x, r.y, r.w, r.h, cut, fill, hover ? argb(lighten(pal.mint, 0.45), 0.98) : stroke, hover ? 3 : 1.6);
  if (hover) { ctx.shadowColor = argb(pal.mint, 0.85); ctx.shadowBlur = 16; bevelBox(r.x, r.y, r.w, r.h, cut, null, argb(pal.mint, 0.9), 2); ctx.shadowBlur = 0; brackets(r.x - 4, r.y - 4, r.w + 8, r.h + 8, 16, argb(pal.mint, 0.95), 2); }
  // corner accent ticks
  line(r.x + 6, r.y + 6, r.x + 18, r.y + 6, argb(stroke.startsWith('rgb') ? pal.mint : pal.mint, 0.45), 1.5);
  const cx = r.x + r.w / 2;
  const big = opts.bigSize || (r.h >= 120 ? 31 : 29);
  const label = T(info.cn);
  const hasVal = !!info.value;
  const titleY = hasVal ? r.y + r.h * 0.36 : r.y + r.h * 0.43;
  fitTxt(label, cx, titleY, big, Math.min(big, 15), textCol, 'center', true, false, r.w - 24);
  if (hasVal) fitTxt(info.value, cx, r.y + r.h * 0.62, 19, 12, subCol, 'center', true, false, r.w - 24);
  const enY = r.h < 80 ? r.y + r.h - 13 : r.y + r.h - 16;
  fitTxt(info.en, cx, enY, 12, 8, argb(avail ? pal.dim : pal.dim2, 0.82), 'center', true, true, r.w - 20);
  ctx.restore();
  if (opts.hitKey) addHit(opts.hitKey, r, opts.hitExtra || {});
}
function drawEmoteButton(id, r, idx, page, opts) {
  opts = opts || {};
  const pal = P();
  if (!id) {
    bevelBox(r.x, r.y, r.w, r.h, 11, argb(pal.panel, 0.30), argb(pal.line, 0.35), 1.2);
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    txt('—', cx, cy, 20, argb(pal.dim2, 0.35), 'center', true, false);
    return;
  }
  const cn = T(EMOTE_MAP[id] || id), en = EMOTE_EN[id] || actionEN(id);
  const pr = S.pressed === 'emote:' + id;
  const dragSrc = S.emoteDrag && S.emoteDrag.id === id;
  const hover = opts.hover;
  const avail = isAvail(id);
  const fav = S.favorites.includes(id);
  let fill = argb(mixColor(pal.panel2, pal.panel, 0.35), 0.90), stroke = argb(pal.line2, 0.78), textCol = argb(pal.cream, 0.97), subCol = argb(pal.dim, 0.9);
  if (!avail) { fill = argb(pal.panel, 0.55); textCol = argb(pal.dim2, 0.95); stroke = argb(pal.line, 0.45); subCol = argb(pal.dim2, 0.8); }
  if (pr) fill = argb(mixColor(pal.panel2, pal.mint, 0.22), 0.96);
  ctx.save();
  if (dragSrc) ctx.globalAlpha *= 0.22;
  bevelBox(r.x, r.y, r.w, r.h, 11, fill, hover ? argb(lighten(pal.mint, 0.45), 0.98) : stroke, hover ? 3 : 1.6);
  if (hover) { ctx.shadowColor = argb(pal.mint, 0.85); ctx.shadowBlur = 18; bevelBox(r.x, r.y, r.w, r.h, 11, null, argb(pal.mint, 0.95), 2); ctx.shadowBlur = 0; brackets(r.x - 4, r.y - 4, r.w + 8, r.h + 8, 16, argb(pal.mint, 0.95), 2); }
  const cx = r.x + r.w / 2;
  fitTxt(cn, cx, r.y + r.h * 0.43, 32, 16, textCol, 'center', true, false, r.w - 24);
  fitTxt(en, cx, r.y + r.h - 17, 12, 8, subCol, 'center', true, true, r.w - 22);
  if (fav && page !== 0) txt('★', r.x + r.w - 18, r.y + 18, 16, argb(pal.hot, 0.95), 'center', true, false);
  ctx.restore();
  addHit('emote:' + id, r, { long: 'emote', emoteIdx: idx, emotePage: page });
}
function pageDots(cx, cy, n, cur) {
  const pal = P(), gap = 16;
  const start = cx - (n - 1) * gap / 2;
  for (let i = 0; i < n; i++) circle(start + i * gap, cy, i === cur ? 5 : 3.2, argb(i === cur ? pal.mint : pal.line2, i === cur ? 0.95 : 0.65));
}

// ------------------------------------------------------------------ side columns
function drawSides(s, t, md, page) {
  const ids = sideIds(md, page);
  for (let i = 0; i < 4; i++) {
    const r = L.left[i];
    if (md === 'ship') {
      const id = ids[i];
      if (id) drawActionButton(id, r, { hitKey: 'slot:ship:' + i, hitExtra: { long: 'slot', slotIdx: i, slotMode: 'ship', slotPage: page } });
      else drawEmptySlot(r);
    } else {
      drawEmoteButton(ids[i], r, i, page, { hover: S.emoteDrag && S.emoteDrag.hoverMode === 'slot' && S.emoteDrag.hoverIdx === i });
    }
  }
  for (let i = 0; i < 4; i++) {
    const idx = i + 4, r = L.right[i];
    if (md === 'ship') {
      const id = ids[idx];
      if (id) drawActionButton(id, r, { hitKey: 'slot:ship:' + idx, hitExtra: { long: 'slot', slotIdx: idx, slotMode: 'ship', slotPage: page } });
      else drawEmptySlot(r);
    } else {
      drawEmoteButton(ids[idx], r, idx, page, { hover: S.emoteDrag && S.emoteDrag.hoverMode === 'slot' && S.emoteDrag.hoverIdx === idx });
    }
  }
}
function drawEmptySlot(r) {
  const pal = P();
  bevelBox(r.x, r.y, r.w, r.h, 11, argb(pal.panel, 0.35), argb(pal.line, 0.55), 1.2);
  txt('+', r.x + r.w / 2, r.y + r.h / 2, 24, argb(pal.dim2, 0.6), 'center', true, false);
}

// ------------------------------------------------------------------ ship body
function drawShipBody(s, t) {
  const pal = P(), md = 'ship', page = S.page;
  drawSides(s, t, md, page);
  drawShipCenter(s, t);
  drawShipInfo(s, t, page);
  drawShipBottom(s, t);
}
function drawShieldArc(cx, cy, r, shieldFrac, faces, t) {
  const pal = P();
  const n = faces && faces.length ? faces.length : 1;
  const startDeg = -90;
  if (n === 1) {
    arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp01(shieldFrac), argb(pal.mint, 0.9), 7);
  } else {
    const total = 360 / n, gapDeg = 8;
    for (let i = 0; i < n; i++) {
      const a0 = (startDeg + i * total + gapDeg / 2) * Math.PI / 180;
      const a1 = (startDeg + i * total + total - gapDeg / 2) * Math.PI / 180;
      const f = clamp01(faces[i]);
      arc(cx, cy, r, a0, a1, argb(pal.line2, 0.35), 7);
      if (f > 0.005) arc(cx, cy, r, a0, a0 + (a1 - a0) * f, argb(f < 0.3 ? pal.yellow : pal.mint, 0.95), 7);
    }
  }
}
function drawShipCenter(s, t) {
  const pal = P(), cx = L.cx, cy = L.cy, R = L.ringR;
  // title above emblem
  if (s) {
    const nm = s.shipName || s.shipClass || '—';
    fitTxt(T(nm), cx, cy - R - 60, 21, 12, argb(pal.cream, 0.96), 'center', true, false, L.mid.w * 0.44);
    txt((s.shipMaker || '—') + ' · ' + (s.shipClass || '—'), cx, cy - R - 32, 12.5, argb(pal.dim, 0.9), 'center', false, false);
  }
  // radar rings
  const rot = (t * 0.00016) % (Math.PI * 2);
  for (let i = 0; i < 6; i++) circle(cx, cy, R - 18 - i * 20, null, argb(pal.line2, 0.42 - i * 0.045), i === 0 ? 2 : 1.2);
  // tick marks
  for (let i = 0; i < 36; i++) {
    const a = i * Math.PI / 18 + rot * 0.4;
    const r0 = R - 6, r1 = R - (i % 3 === 0 ? 16 : 11);
    line(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0, cx + Math.cos(a) * r1, cy + Math.sin(a) * r1, argb(pal.line2, 0.55), 1.2);
  }
  arc(cx, cy, R, rot, rot + 1.1, argb(pal.mint, 0.45), 2);
  arc(cx, cy, R, rot + Math.PI, rot + Math.PI + 0.8, argb(pal.mint, 0.35), 2);
  const hasShield = s && s.hasShield;
  const shieldFrac = hasShield ? s.shieldLevel : 0;
  const faces = s && s.shieldFaces ? s.shieldFaces : null;
  if (hasShield) drawShieldArc(cx, cy, R + 12, shieldFrac, faces, t); else circle(cx, cy, R + 12, null, argb(pal.line2, 0.35), 5);
  // inner rings
  circle(cx, cy, R - 58, null, argb(pal.line2, 0.5), 1.5);
  circle(cx, cy, R - 78, null, argb(pal.line2, 0.35), 1);
  // hull number
  const hasH = s && s.hasHealth;
  const hull = hasH ? Math.round(s.health * 100) : null;
  const alertLvl = S.alert.lvl;
  let hullCol = argb(lighten(pal.mint, 0.42), 0.97);
  if (alertLvl === 3) hullCol = argb(pal.red, 0.98); else if (hull != null && hull < 30) hullCol = argb(pal.red, 0.98);
  txt('HULL · ' + T('装甲'), cx, cy - 48, 12, argb(pal.dim, 0.88), 'center', true, true);
  txt(hull == null ? '—' : String(hull), cx, cy + 2, 82, hullCol, 'center', true, true);
  txt(T('护盾') + ' ' + (hasShield ? Math.round(shieldFrac * 100) + '%' : '—'), cx, cy + 54, 14, argb(pal.dim, 0.95), 'center', true, false);
  // bottom master mode + dots
  const modeC = s && s.masterMode ? masterModeText(s.masterMode) : '—';
  txt(T(modeC) + '  ' + String(s && s.masterMode ? s.masterMode.replace('MASTER_MODE_', '') : 'FLIGHT'), cx, cy + R + 60, 17, argb(pal.cream, 0.95), 'center', true, false);
  pageDots(cx, cy + R + 84, 4, S.page);
}
function panelHeader(r, cn, en) {
  const pal = P();
  rr(r.x + 2, r.y + 2, 4, 20, 2, argb(pal.mint, 0.85));
  txt(T(cn), r.x + 14, r.y + 12, 19, argb(pal.cream, 0.96), 'left', true, false);
  txt(en, r.x + 16 + measureT(T(cn), 19, true, false), r.y + 13, 12, argb(pal.dim, 0.85), 'left', true, true);
  line(r.x, r.y + 30, r.x + r.w, r.y + 30, argb(pal.line2, 0.55), 1);
  return r.y + 40;
}
function drawInfoRows(rows, x0, y0, x1, y1, t) {
  const pal = P(), n = rows.length; if (!n) return;
  const rowH = (y1 - y0) / n;
  rows.forEach((row, i) => {
    const y = y0 + i * rowH + rowH / 2;
    const col = typeof row.col === 'string' ? row.col : argb(row.col || pal.cream, 0.95);
    txt(T(row.k), x0, y, clamp(rowH * 0.28, 15, 21), argb(pal.cream, 0.93), 'left', true, false);
    fitTxt(row.v, x1, y, clamp(rowH * 0.28, 15, 21), 12, col, 'right', true, false, (x1 - x0) * 0.55);
    line(x0, y0 + (i + 1) * rowH, x1, y0 + (i + 1) * rowH, argb(pal.line2, 0.22), 1);
  });
}
function shipPanelRows(s, page) {
  const pal = P(), hasV = !!(s && s.hasVehicle), hasP = hasV && s.hasPower, hasS = hasV && s.hasSettings, hasA = !!(s && s.hasActor);
  const C = pal;
  if (page === 0) {
    const cm = hasV && (s.hasDecoy || s.hasNoise) ? (s.hasDecoy ? s.decoy : '—') + ' / ' + (s.hasNoise ? s.noise : '—') : '— / —';
    return {
      lt: ['飞行数据', 'FLIGHT DATA', '诱饵 / 噪声弹', cm, ''],
      lrows: [
        { k: '高度 ASL', v: hasV && s.hasAltitude ? fmtNum(s.altitude, 0) + ' m' : '—', col: hasV ? C.cream : C.dim },
        { k: '雷达高度', v: hasV && s.hasRadarAlt ? fmtNum(s.radarAlt, 0) + ' m' : '—', col: hasV ? C.cream : C.dim },
        { k: '垂直速度', v: hasV ? (s.vsi >= 0 ? '+' : '') + s.vsi.toFixed(1) + ' m/s' : '—', col: hasV ? C.cream : C.dim },
        { k: '航向', v: hasV ? String(Math.round(s.heading)).padStart(3, '0') + '°' : '—', col: hasV ? C.cream : C.dim },
        { k: '大气密度', v: hasV ? fmtNum(s.atmDensity, 2) : '—', col: hasV ? C.cream : C.dim },
        { k: '状态', v: hasV ? T(s.isLanded ? '已着陆' : '飞行中') : '—', col: hasV ? C.mint : C.dim }
      ],
      rt: ['动力与燃料', 'POWER & FUEL'],
      rrows: [
        { k: 'G 当前', v: hasV && s.hasG ? fmtNum(s.gCurrent, 1) : '—', col: hasV ? C.cream : C.dim },
        { k: 'G 峰值', v: hasV && s.hasG ? fmtNum(s.gMax, 1) : '—', col: hasV && s.hasG && s.gMax > 8 ? C.hot : (hasV ? C.cream : C.dim) },
        { k: '加力储备', v: hasV && s.hasBoost ? pctStr(s.boostReserves) : '—', col: hasV && s.hasBoost && s.boostCritical ? C.red : (hasV ? C.cream : C.dim) },
        { k: '推力输出', v: hasV && s.hasBoost ? pctStr(s.boostOutput) : '—', col: hasV ? C.cream : C.dim },
        { k: '氢燃料', v: hasV && s.hasHydrogen ? pctStr(s.hydrogenFuel) : '—', col: hasV ? C.cream : C.dim },
        { k: '量子燃料', v: hasV && s.hasQuantumFuel ? pctStr(s.quantumFuel) : '—', col: hasV ? C.cream : C.dim },
        { k: '主模式', v: hasV ? masterModeText(s.masterMode) : '—', col: hasV ? C.mint : C.dim }
      ]
    };
  }
  if (page === 1) {
    const names = ['发电机','武器','推进','护盾','冷却器','生命维持','重力发生器','传感器','护盾发射器'];
    const vals = hasP ? [s.pwPwr, s.pwWpn, s.pwThr, s.pwShld, s.pwCool, s.pwLife, s.pwGrav, s.pwRadr, s.pwEmit] : [];
    const keys = ['pwr','wpn','thr','shld','cool','qdrv','radr','prox','hit','misl'];
    const labels = ['电力','武器','推进','护盾','冷却','量子引擎','雷达','接近','被击中','导弹'];
    return {
      lt: ['电源组件', 'POWER'],
      lrows: names.map((k, i) => ({ k, v: hasP ? T(vals[i] ? '在线' : '离线') : '—', col: hasP ? (vals[i] ? C.mint : C.dim) : C.dim2 })),
      rt: ['系统告警', 'WARNINGS'],
      rrows: labels.map((k, i) => {
        let raw = hasV ? (s['ann' + keys[i][0].toUpperCase() + keys[i].slice(1)] || '') : '';
        if (keys[i] === 'pwr' && s) raw = powerOn(s) ? 'ANNUNCIATOR_STATE_NOMINAL' : 'ANNUNCIATOR_STATE_OFF';
        const c = raw.includes('MAJOR') ? C.red : raw.includes('MINOR') ? C.hot : raw.includes('NOMINAL') ? C.mint : C.dim2;
        return { k, v: hasV ? annText(raw) : '—', col: hasV ? c : C.dim2 };
      })
    };
  }
  if (page === 2) {
    const open = hasV && s.hasDoors ? String(s.doorOpen) : '', lock = hasV && s.hasDoors ? String(s.doorLock) : '';
    const advHud = settingActive('advancedHudEnabledScm') || settingActive('advancedHudEnabledNav');
    return {
      lt: ['舱门与灯光', 'DOORS & LIGHTS'],
      lrows: [
        { k: '舱门开合', v: hasV && s.hasDoors ? T(open.includes('OPENED') ? '已打开' : '已关闭') : '—', col: hasV && s.hasDoors ? (open.includes('OPENED') ? C.hot : C.mint) : C.dim2 },
        { k: '舱门锁', v: hasV && s.hasDoors ? T(lock.includes('LOCKED') ? '已上锁' : '未上锁') : '—', col: hasV && s.hasDoors ? (lock.includes('LOCKED') ? C.mint : C.hot) : C.dim2 },
        { k: '船灯', v: hasV && s.hasLights ? T(s.lightsOn ? '开' : '关') : '—', col: hasV && s.hasLights && s.lightsOn ? C.mint : C.dim },
        { k: '夜视', v: hasS ? T(s.nightVision ? '开' : '关') : '—', col: hasS && s.nightVision ? C.mint : C.dim },
        { k: '高级 HUD', v: hasS ? T(advHud ? '开' : '关') : '—', col: hasS && advHud ? C.mint : C.dim },
        { k: '停火区', v: hasA ? T(s.armistice ? '是' : '否') : '—', col: hasA && s.armistice ? C.lime : C.dim },
        { k: '位置', v: hasA && s.locName ? s.locName : '—', col: hasA ? C.cream : C.dim2 }
      ],
      rt: ['量子引擎', 'QUANTUM'],
      rrows: [
        { k: '状态', v: hasV && s.hasQuantum ? quantumText(s.qState) : '—', col: hasV && s.hasQuantum ? C.mint : C.dim2 },
        { k: '目的地', v: hasV && s.hasQuantum && s.qDest ? s.qDest : '—', col: hasV && s.hasQuantum ? C.cream : C.dim2 },
        { k: '预计到达', v: hasV && s.hasQuantum && s.hasEta ? fmtNum(s.eta, 0) + ' s' : '—', col: hasV && s.hasQuantum ? C.cream : C.dim2 },
        { k: '蓄能', v: hasV && s.hasQuantum ? pctStr(s.spoolRatio) : '—', col: hasV && s.hasQuantum ? C.cream : C.dim2 },
        { k: '校准', v: hasV && s.hasQuantum ? pctStr(s.calibRatio) : '—', col: hasV && s.hasQuantum ? C.cream : C.dim2 },
        { k: '作业模式', v: hasA && s.operatorMode ? s.operatorMode : '—', col: hasA ? C.mint : C.dim2 },
        { k: '驾驶员', v: hasA && s.playerName ? s.playerName : '—', col: hasA ? C.cream : C.dim2 }
      ]
    };
  }
  const keys = ['prox','hit','misl'], labels = ['接近告警','被击中','导弹'];
  return {
    lt: ['武器', 'WEAPONS'],
    lrows: [
      { k: '就绪 / 总数', v: hasV && s.hasWeapons ? s.wpnReady + ' / ' + s.wpnTotal : '—', col: hasV && s.hasWeapons ? C.mint : C.dim2 },
      { k: '预设', v: hasV && s.wpnPreset ? s.wpnPreset : '—', col: hasV ? C.cream : C.dim2 },
      { k: '诱饵', v: hasV && s.hasDecoy ? String(s.decoy) : '—', col: hasV ? C.cream : C.dim2 },
      { k: '噪声弹', v: hasV && s.hasNoise ? String(s.noise) : '—', col: hasV ? C.cream : C.dim2 },
      { k: '粒子 / 伤害', v: hasV && s.hasWeapons ? T('就绪') + ' ' + s.wpnReady : '—', col: hasV ? C.cream : C.dim2 }
    ],
    rt: ['战斗读数', 'COMBAT'],
    rrows: [
      { k: '护盾', v: hasV && s.hasShield ? pctStr(s.shieldLevel) : '—', col: hasV && s.hasShield ? (shieldBroken(s) ? C.red : C.sky) : C.dim2 },
      { k: '船体', v: hasV && s.hasHealth ? pctStr(s.health) : '—', col: hasV && s.hasHealth ? (s.health < 0.3 ? C.red : C.cream) : C.dim2 },
      ...keys.map((kk, i) => { const raw = hasV ? (s['ann' + kk[0].toUpperCase() + kk.slice(1)] || '') : ''; return { k: labels[i], v: hasV ? annText(raw) : '—', col: hasV ? (raw.includes('MAJOR') ? C.red : raw.includes('MINOR') ? C.hot : C.dim) : C.dim2 }; })
    ]
  };
}
function drawShipInfo(s, t, page) {
  const pal = P(), data = shipPanelRows(s, page);
  // left panel
  let r = L.infoL, y = panelHeader(r, data.lt[0], data.lt[1]);
  if (data.lt[2]) {
    txt(T(data.lt[2]), r.x + 2, y + 12, 15, argb(pal.dim, 0.92), 'left', true, false);
    txt(data.lt[3], r.x + 2, y + 62, 54, argb(pal.cream, 0.97), 'left', true, true);
    y += 98;
  }
  drawInfoRows(data.lrows, r.x + 2, y, r.x + r.w - 2, r.y + r.h, t);
  // right panel
  r = L.infoR; y = panelHeader(r, data.rt[0], data.rt[1]);
  drawInfoRows(data.rrows, r.x + 2, y, r.x + r.w - 2, r.y + r.h, t);
}
function drawShipBottom(s, t) {
  const pal = P();
  // prev / next arrows
  drawArrow(L.prev, -1, S.pressed === '__prev', false);
  drawArrow(L.next, 1, S.pressed === '__next', false);
  // ATC
  drawActionButton('v_atc_request', L.atc, { primary: true, hitKey: 'slot:atc', hitExtra: {} });
  // mode switch
  drawActionButton('__settings', L.modeBtn, { primary: true, hitKey: 'modebtn', hitExtra: {} });
  // speed panel
  const r = L.speed, spd = s && s.hasSpeed ? Math.round(s.speed) : null;
  bevelBox(r.x, r.y, r.w, r.h, 11, argb(pal.panel, 0.84), argb(pal.line2, 0.62), 1.6);
  txt(T('速度') + ' SPEED', r.x + 14, r.y + 18, 12, argb(pal.dim, 0.9), 'left', true, true);
  txt(spd == null ? '—' : String(spd), r.x + 14, r.y + 56, 46, argb(pal.cream, 0.97), 'left', true, true);
  txt('m/s', r.x + 16 + measureT(spd == null ? '—' : String(spd), 46, true, true) + 6, r.y + 66, 15, argb(pal.dim, 0.9), 'left', true, true);
  // segmented speed bar
  const sp = s && s.hasSpeed ? clamp01(s.speed / 500) : 0;
  const bx = r.x + r.w * 0.38, bw = r.w * 0.56, by = r.y + 48, segs = 26, sw = (bw - (segs - 1) * 3) / segs;
  for (let i = 0; i < segs; i++) rr(bx + i * (sw + 3), by, sw, 14, 2, argb(i < Math.round(sp * segs) ? pal.mint : pal.line, i < Math.round(sp * segs) ? 0.9 : 0.55));
  txt(T('推力输出') + ' ' + (s && s.hasBoost ? pctStr(s.boostOutput) : '—'), bx, r.y + 80, 11.5, argb(pal.dim, 0.9), 'left', false, false);
  const resTxt = T('加力储备') + ' ' + (s && s.hasBoost ? pctStr(s.boostReserves) : '—');
  txt(resTxt, bx + bw, r.y + 80, 11.5, argb(s && s.hasBoost && s.boostCritical ? pal.red : pal.dim, 0.95), 'right', false, false);
  // speed dial arc on left
  const dcx = r.x + r.w * 0.29, dcy = r.y + 56, dr = 26;
  arc(dcx, dcy, dr, Math.PI * 0.8, Math.PI * 2.2, argb(pal.line2, 0.5), 5);
  arc(dcx, dcy, dr, Math.PI * 0.8, Math.PI * 0.8 + Math.PI * 1.4 * sp, argb(pal.mint, 0.95), 5);
}
function drawArrow(r, dir, pr, edge) {
  const pal = P();
  bevelBox(r.x, r.y, r.w, r.h, 14, argb(pr ? pal.panel2 : pal.panel, 0.86), argb(pal.line2, 0.62), 1.6);
  const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
  for (let i = 0; i < 3; i++) {
    const off = (i - 1) * 22 * dir;
    ctx.beginPath();
    ctx.moveTo(cx + off - 10 * dir, cy - 20); ctx.lineTo(cx + off + 10 * dir, cy); ctx.lineTo(cx + off - 10 * dir, cy + 20);
    ctx.strokeStyle = argb(lighten(pal.mint, 0.22), pr ? 1 : 0.88); ctx.lineWidth = 5; ctx.lineJoin = 'round'; ctx.lineCap = 'round'; ctx.stroke();
  }
  addHit(dir < 0 ? '__prev' : '__next', r);
}

// ------------------------------------------------------------------ player body
function ecgShape(f) {
  // f: 0..1 phase inside one beat
  const pulses = [[0.16, 0.055, 0.14], [0.30, 0.030, -0.22], [0.36, 0.018, 0.95], [0.43, 0.025, -0.34], [0.58, 0.085, 0.24]];
  let v = 0;
  for (const [c, w, h] of pulses) { const x = (f - c) / w; v += h * Math.exp(-x * x); }
  return v;
}
function drawEcg(x0, y0, x1, y1, s, has, t, col, alertLvl, blink) {
  const pal = P(), w = x1 - x0, mid = (y0 + y1) / 2, amp = (y1 - y0) * 0.42;
  ctx.save();
  ctx.strokeStyle = argb(pal.line2, 0.25); ctx.lineWidth = 1;
  ctx.beginPath(); for (let i = 0; i <= 6; i++) { const x = x0 + w * i / 6; ctx.moveTo(x, y0); ctx.lineTo(x, y1); } ctx.stroke();
  ctx.beginPath();
  const hr = has && s.pHeart > 0 ? s.pHeart : 70;
  const cycle = 60000 / Math.max(40, Math.min(200, hr)); // ms per beat
  for (let i = 0; i <= 100; i++) {
    const k = i / 100, x = x0 + w * k;
    const tt = (t + k * 1300) % cycle;
    const f = tt / cycle;
    const y = mid - amp * ecgShape(f);
    if (i === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = col; ctx.lineWidth = 2.2; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.restore();
}
function drawPlayerBody(s, t) {
  const pal = P(), page = S.playerPage;
  drawSides(s, t, 'player', page);
  drawPlayerCenter(s, t);
  drawPlayerInfo(s, t);
  drawPlayerBottom(s, t);
}
function drawPlayerCenter(s, t) {
  const pal = P(), cx = L.cx, cy = L.cy, R = L.ringR;
  txt(T('生命体征'), cx, cy - R - 60, 21, argb(pal.cream, 0.96), 'center', true, false);
  txt('VITALS · ON FOOT', cx, cy - R - 34, 12.5, argb(pal.dim, 0.88), 'center', true, true);
  const rot = (t * 0.00016) % (Math.PI * 2);
  for (let i = 0; i < 6; i++) circle(cx, cy, R - 18 - i * 20, null, argb(pal.line2, 0.42 - i * 0.045), i === 0 ? 2 : 1.2);
  for (let i = 0; i < 36; i++) {
    const a = i * Math.PI / 18 + rot * 0.4, r0 = R - 6, r1 = R - (i % 3 === 0 ? 16 : 11);
    line(cx + Math.cos(a) * r0, cy + Math.sin(a) * r0, cx + Math.cos(a) * r1, cy + Math.sin(a) * r1, argb(pal.line2, 0.55), 1.2);
  }
  const hf = playerHealthFrac(s);
  const frac = hf == null ? 0 : hf;
  arc(cx, cy, R + 12, -Math.PI / 2, Math.PI * 1.5, argb(pal.line2, 0.38), 7);
  const aCol = S.alert.lvl === 3 ? pal.red : S.alert.lvl === 1 ? pal.yellow : S.alert.lvl === 4 ? pal.lime : pal.mint;
  if (frac > 0.002) arc(cx, cy, R + 12, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac, argb(aCol, 0.95), 7);
  circle(cx, cy, R - 58, null, argb(pal.line2, 0.5), 1.5);
  circle(cx, cy, R - 78, null, argb(pal.line2, 0.35), 1);
  txt(T('生命') + ' HEALTH', cx, cy - 48, 12, argb(pal.dim, 0.88), 'center', true, true);
  txt(hf == null ? '—' : String(Math.round(hf * 100)), cx, cy + 2, 82, argb(lighten(pal.cream, 0.2), 0.98), 'center', true, true);
  const oxy = s && s.hasOxygen && s.pOxygenMax > 0 ? Math.round(clamp01(s.pOxygen / s.pOxygenMax) * 100) + '%' : '—';
  txt(T('血氧') + ' ' + oxy, cx, cy + 54, 14, argb(pal.dim, 0.95), 'center', true, false);
  // favourites caption below circle
  const pn = playerPages(), rest = S.emoteOrder.length - S.favorites.length;
  txt(T('收藏') + ' FAVOURITES ★ ' + S.favorites.length + ' / 8', cx, cy + R + 60, 17, argb(pal.cream, 0.95), 'center', true, false);
  pageDots(cx, cy + R + 84, pn, S.playerPage);
  if (S.playerPage === 0) txt(T('第 1 页') + ' · ' + T('收藏页'), cx, L.bottomY - 10, 12, argb(pal.dim, 0.85), 'center', false, false);
}
function drawPlayerInfo(s, t) {
  const pal = P();
  // ---------- left: physiology (page-independent, never fades)
  let r = L.infoL;
  const tp = panelHeader(r, '生理数据', 'PHYSIOLOGY');
  const l = r.x + 4, rt = r.x + r.w - 4, b = r.y + r.h - 4, avail = Math.max(120, b - tp);
  const heartH = avail * 0.40, waterH = avail * 0.20, hb = tp + heartH, wb = hb + waterH;
  const hasH = !!(s && s.hasHeart);
  const heart = s && s.hasHeart ? s.pHeart : 0;
  let hAlert = 0;
  if (!S.preview && hasH) { if (heart >= 170) hAlert = 3; else if (heart >= 95) hAlert = 1; }
  const blink = hAlert ? 0.5 + 0.5 * Math.sin(t * 0.008) : 0;
  const pc = hAlert ? lighten(alertColor(hAlert), 0.24) : lighten(pal.pink, 0.18);
  if (hAlert) { rr(l - 6, tp - 2, rt - l + 12, hb - tp + 2, 10, argb(alertColor(hAlert), 0.10 + 0.14 * blink)); rrS(l - 6, tp - 2, rt - l + 12, hb - tp + 2, 10, argb(lighten(alertColor(hAlert), 0.2), 0.55 + 0.37 * blink), 2); }
  const ls = clamp(heartH * 0.095, 17, 23), labelBase = tp + Math.max(24, heartH * 0.125);
  txt(T('心率'), l + 2, labelBase, ls, hAlert ? argb(lighten(alertColor(hAlert), 0.36), 0.88 + 0.12 * blink) : argb(lighten(pal.cream, 0.25), 0.95), 'left', true, false);
  txt('HEART RATE', rt, labelBase - 2, 12.5, hAlert ? argb(lighten(alertColor(hAlert), 0.22), 0.85) : argb(lighten(pal.dim, 0.28), 0.9), 'right', false, true);
  const bigV = clamp(heartH * 0.34, 44, 76), baseY = tp + heartH * 0.47;
  const num = hasH ? String(Math.round(heart)) : '—';
  const numCol = hAlert ? argb(lighten(alertColor(hAlert), 0.30), 0.86 + 0.14 * blink) : (hasH ? rgbToCss(...hexToRgb(pc)) : argb(lighten(pal.dim, 0.1), 0.95));
  txt(num, l + 2, baseY, bigV, numCol, 'left', true, true);
  if (hasH) txt('BPM', l + 2 + measureT(num, bigV, true, true) + 8, baseY - 6, clamp(bigV * 0.26, 14, 21), rgbToCss(...hexToRgb(hAlert ? lighten(alertColor(hAlert), 0.26) : pc)), 'left', true, true);
  const gy0 = tp + heartH * 0.55, gy1 = hb - 12;
  if (gy1 - gy0 > 18) drawEcg(l + 2, gy0, rt - 2, gy1, s, hasH, t, rgbToCss(...hexToRgb(pc)), hAlert, blink);
  line(l, hb, rt, hb, argb(pal.line2, 0.43), 1);
  // hydration
  const hasW = !!(s && s.hasThirst && s.pThirstMax > 0), wf = hasW ? clamp01(s.pThirst / s.pThirstMax) : 0, lowW = hasW && wf < 0.25;
  const wlab = hb + Math.max(22, waterH * 0.24), wls = clamp(waterH * 0.22, 18, 23);
  txt(T('水分'), l + 2, wlab, wls, argb(pal.cream, 0.96), 'left', true, false);
  txt('HYDRATION', l + 2 + measureT(T('水分'), wls, true, false) + 10, wlab - 2, 12.5, argb(pal.dim, 0.86), 'left', false, true);
  const wv = hasW ? Math.round(wf * 100) + '%' : '—', wvs = clamp(waterH * 0.44, 34, 46), wval = hb + waterH * 0.80;
  txt(wv, l + 2, wval, wvs, lowW ? argb(pal.red, 0.98) : (hasW ? argb(lighten(pal.sky, 0.25), 0.98) : argb(pal.dim, 0.9)), 'left', true, true);
  const barL = Math.min(rt - 54, Math.max(l + measureT(wv, wvs, true, true) + 16, l + (rt - l) * 0.44));
  const barMid = hb + waterH * 0.56, cells = 16, bw = (rt - barL), cw = (bw - (cells - 1) * 3) / cells;
  for (let i = 0; i < cells; i++) rr(barL + i * (cw + 3), barMid - 6, cw, 12, 2, argb(hasW && i < Math.round(wf * cells) ? (lowW ? pal.red : pal.sky) : pal.line, hasW && i < Math.round(wf * cells) ? 0.92 : 0.55));
  line(l, wb, rt, wb, argb(pal.line2, 0.43), 1);
  // rows: oxygen / hunger / body temp / drug level
  const oxy = s && s.hasOxygen && s.pOxygenMax > 0 ? Math.round(clamp01(s.pOxygen / s.pOxygenMax) * 100) + '%' : '—';
  const hun = s && s.hasHunger && s.pHungerMax > 0 ? Math.round(clamp01(s.pHunger / s.pHungerMax) * 100) + '%' : '—';
  const bt = s && s.hasBodyTemp ? s.pTemp.toFixed(1) + '°C' : '—';
  const intox = s && s.hasIntox ? String(s.pIntox) + ' ' + T('级') + ' · ' + (s.pIntox === 0 ? T('清醒') : T('受影响')) : '—';
  drawInfoRows([
    { k: '氧气', v: oxy, col: pal.cream }, { k: '饥饿', v: hun, col: pal.hot }, { k: '体温', v: bt, col: pal.lime }, { k: '血药浓度', v: intox, col: pal.lime }
  ], l, wb + 4, rt, b, t);
  // ---------- right: environment
  r = L.infoR; const tp2 = panelHeader(r, '环境数据', 'ENVIRONMENT');
  const grav = s && s.hasGravity ? s.pGravity.toFixed(2) + ' G' : '—';
  const pres = s && s.hasPressure ? s.pPressure.toFixed(2) + ' atm' : '—';
  const ext = s && s.hasEnvTemp ? s.envTemp.toFixed(1) + '°C' : '—';
  const br = s && s.hasEnvBreath ? T(s.envBreathable ? '是' : '否') : '—';
  const rad = s && s.hasEnvRad ? s.envRad.toFixed(3) : '—';
  drawInfoRows([
    { k: '重力', v: grav, col: pal.cream }, { k: '气压', v: pres, col: pal.cream }, { k: '外部温度', v: ext, col: pal.cream },
    { k: '可呼吸', v: br, col: pal.lime }, { k: '辐射', v: rad, col: pal.lime }
  ], r.x + 2, tp2, r.x + r.w - 2, r.y + r.h, t);
}
function drawPlayerBottom(s, t) {
  const pal = P();
  drawArrow(L.prev, -1, S.pressed === '__prev', false);
  drawArrow(L.next, 1, S.pressed === '__next', false);
  const drag = S.emoteDrag;
  for (let i = 0; i < 3; i++) {
    const r = L.playBtn[i], id = S.slotsPlayer[i];
    if (i === 1 && drag) {
      // middle button turns into 收藏/取消收藏 drop target while dragging an emote
      const isFav = S.favorites.includes(drag.id);
      const full = S.favorites.length >= 8 && !isFav;
      const hover = drag.overCenter;
      const col = isFav ? pal.orange : (full ? pal.dim : pal.mint);
      bevelBox(r.x, r.y, r.w, r.h, 11, argb(hover ? lighten(col, 0.25) : col, hover ? 0.96 : 0.85), argb(lighten(col, 0.35), 0.98), hover ? 3 : 2);
      if (hover) { ctx.shadowColor = argb(col, 0.9); ctx.shadowBlur = 24; bevelBox(r.x, r.y, r.w, r.h, 11, null, argb(lighten(col, 0.4), 1), 2.5); ctx.shadowBlur = 0; }
      const label = isFav ? T('取消收藏') : (full ? T('收藏已满') : T('收藏'));
      txt(label, r.x + r.w / 2, r.y + 38, 27, inkCss(0.95), 'center', true, false);
      txt(isFav ? 'REMOVE FAVOURITE' : (full ? 'FAVOURITES FULL' : (hover ? T('松手收藏') : T('拖到此处收藏'))), r.x + r.w / 2, r.y + 72, 12.5, inkCss(0.72), 'center', true, true);
      addHit('emote_drop_center', r);
    } else {
      const info = btnInfo(id || '');
      drawActionButton(id || '', r, { bigSize: 27, hitKey: 'slot:player:' + i, hitExtra: { long: 'slot', slotIdx: i, slotMode: 'player' } });
    }
  }
}
function drawEmoteDragGhost(t) {
  const d = S.emoteDrag; if (!d) return;
  const pal = P();
  const ghost = { x: d.x - 100, y: d.y - 34, w: 200, h: 68 };
  ctx.save(); ctx.globalAlpha = 0.92; ctx.shadowColor = argb(pal.mint, 0.8); ctx.shadowBlur = 24;
  bevelBox(ghost.x, ghost.y, ghost.w, ghost.h, 11, argb(lighten(pal.panel2, 0.08), 0.94), argb(pal.mint, 0.96), 2);
  ctx.shadowBlur = 0;
  const cn = T(EMOTE_MAP[d.id] || d.id), en = EMOTE_EN[d.id] || actionEN(d.id);
  txt(cn, d.x, d.y - 8, 24, argb(pal.cream, 0.98), 'center', true, false);
  txt(en, d.x, d.y + 18, 11.5, argb(pal.dim, 0.95), 'center', true, true);
  ctx.restore();
}

// ------------------------------------------------------------------ overlay panels
function dimScreen(alpha) { const pal = P(); ctx.fillStyle = argb(pal.bg, alpha === undefined ? 0.72 : alpha); ctx.fillRect(0, 0, S.W, S.DH); }
function overlayPanel(r, title, en, t) {
  const pal = P();
  dimScreen(0.70);
  bevelBox(r.x, r.y, r.w, r.h, 14, argb(pal.bg, 0.97), argb(lighten(pal.line2, 0.1), 0.95), 1.8);
  brackets(r.x + 8, r.y + 8, r.w - 16, r.h - 16, 22, argb(pal.mint, 0.65), 1.5);
  txt(T(title), r.x + 24, r.y + 34, 23, argb(pal.cream, 0.97), 'left', true, false);
  txt(en, r.x + 26 + measureT(T(title), 23, true, false), r.y + 36, 12.5, argb(pal.dim, 0.88), 'left', true, true);
}
function closeButton(x, y, w, h, key) {
  const pal = P(), pr = S.pressed === key;
  bevelBox(x, y, w, h, 9, argb(pr ? pal.panel2 : pal.panel, 0.9), argb(pal.line2, 0.78), 1.5);
  txt(T('关闭'), x + w / 2, y + h / 2, 19, argb(pal.cream, 0.96), 'center', true, false);
  addHit(key, { x, y, w, h });
}
function drawThemePanel(t) {
  const pal = P(), r = L.themePanel;
  overlayPanel(r, '主题色', 'THEME COLOUR', t);
  txt(T('点击船厂固定使用其配色 · 下方可恢复跟随飞船'), r.x + r.w - 190, r.y + 36, 12.5, argb(pal.dim, 0.9), 'right', false, false);
  closeButton(r.x + r.w - 138, r.y + 16, 112, 40, '__themeclose');
  const cols = 7, rows = 3, gx = 12, gy = 12;
  const top = r.y + 82, bottom = r.y + r.h - 92;
  const bw = (r.w - 48 - (cols - 1) * gx) / cols, bh = Math.min(82, (bottom - top - (rows - 1) * gy) / rows);
  S.themeRects = [];
  BRANDS.forEach((b, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const x = r.x + 24 + col * (bw + gx), y = top + row * (bh + gy);
    const rect = { x, y, w: bw, h: bh };
    S.themeRects.push({ key: b.key, rect });
    const selected = !S.followTheme && S.themeKey === b.key;
    const activeFollow = S.followTheme && S.pal.key === b.key;
    let fillC;
    if (b.key === 'BLACK') fillC = 0xFF0E1013; else if (b.key === 'WHITE') fillC = 0xFFF4F6F9; else if (b.key === 'GRAY') fillC = 0xFF5B626C;
    else fillC = lift(b.cols[2], 118);
    const pr = S.pressed === 'theme:' + b.key;
    bevelBox(x, y, bw, bh, 9, argb(pr ? lighten(fillC, 0.12) : fillC, 0.96), argb(selected ? lighten(b.cols[5], 0.45) : (activeFollow ? b.cols[5] : mixColor(fillC, 0xFFFFFFFF, 0.25)), selected ? 1 : 0.65), selected ? 3 : 1.5);
    if (selected) { ctx.save(); ctx.shadowColor = argb(b.cols[5], 0.85); ctx.shadowBlur = 18; bevelBox(x, y, bw, bh, 9, null, argb(lighten(b.cols[5], 0.35), 0.95), 2.4); ctx.restore(); brackets(x - 4, y - 4, bw + 8, bh + 8, 14, argb(lighten(b.cols[5], 0.3), 0.9), 1.8); }
    // text: white unless light theme fill
    const darkFill = b.key === 'WHITE' || (fillC >> 16 & 255) > 170 && (fillC >> 8 & 255) > 170;
    txt(T(b.short), x + bw / 2, y + bh / 2, Math.min(22, bh * 0.32), darkFill ? 'rgba(14,22,34,0.95)' : argb(lighten(b.cols[6], 0.1), 0.97), 'center', true, false);
    if (b.key === 'BLACK' || b.key === 'WHITE' || b.key === 'GRAY') txt(b.key, x + bw / 2, y + bh - 12, 9.5, darkFill ? 'rgba(14,22,34,0.6)' : 'rgba(255,255,255,0.55)', 'center', true, true);
    addHit('theme:' + b.key, rect, { theme: 1 });
  });
  // follow button
  const fw = Math.min(560, r.w * 0.56), fh = 60, fx = r.x + (r.w - fw) / 2, fy = r.y + r.h - 78;
  const on = S.followTheme, pr = S.pressed === 'theme:follow';
  bevelBox(fx, fy, fw, fh, 12, on ? argb(lighten(pal.mint, 0.24), pr ? 0.96 : 0.90) : argb(pal.panel, 0.9), argb(on ? lighten(pal.mint, 0.35) : pal.line2, 0.95), on ? 2.4 : 1.4);
  if (on) { ctx.save(); ctx.shadowColor = argb(pal.mint, 0.55); ctx.shadowBlur = 20; bevelBox(fx, fy, fw, fh, 12, null, argb(lighten(pal.mint, 0.3), 0.9), 2); ctx.restore(); }
  circle(fx + 24, fy + fh / 2, 7, on ? inkCss(0.95) : null, argb(on ? ink() : pal.dim, 0.95), 2);
  txt(T('跟随游戏所驾驶船舶配色'), fx + fw / 2 + 8, fy + 23, 21, on ? inkCss(0.95) : argb(pal.cream, 0.96), 'center', true, false);
  txt('FOLLOW SHIP COLOURS', fx + fw / 2 + 8, fy + 44, 11.5, on ? inkCss(0.68) : argb(pal.dim, 0.9), 'center', true, true);
  addHit('theme:follow', { x: fx, y: fy, w: fw, h: fh }, { theme: 1 });
}
function drawLangPanel(t) {
  const pal = P(), r = L.langPanel;
  overlayPanel(r, '语言', 'LANGUAGE', t);
  closeButton(r.x + r.w - 118, r.y + 16, 92, 38, '__langclose');
  const cols = 2, top = r.y + 76, rows = Math.ceil(LANG_LIST.length / cols);
  const gapX = 14, gapY = 8, bw = (r.w - 48 - gapX) / cols, bh = Math.min(44, (r.h - 160 - (rows - 1) * gapY) / rows);
  LANG_LIST.forEach((l, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const x = r.x + 24 + col * (bw + gapX), y = top + row * (bh + gapY);
    const sel = l[0] === langCode, pr = S.pressed === 'lang:' + l[0];
    bevelBox(x, y, bw, bh, 8, argb(sel ? mixColor(pal.panel2, pal.mint, 0.25) : pal.panel, 0.94), argb(sel ? pal.mint : pal.line2, sel ? 0.95 : 0.55), sel ? 2 : 1.2);
    txt(l[1], x + 14, y + bh / 2, 17, argb(sel ? lighten(pal.cream, 0.2) : pal.cream, 0.96), 'left', true, false);
    txt(l[0].toUpperCase(), x + bw - 12, y + bh / 2, 11, argb(sel ? pal.mint : pal.dim, 0.9), 'right', true, true);
    addHit('lang:' + l[0], { x, y, w: bw, h: bh });
  });
  // refresh button
  const bw2 = 220, bh2 = 42, bx = r.x + (r.w - bw2) / 2, by = r.y + r.h - 58;
  bevelBox(bx, by, bw2, bh2, 9, argb(pal.panel, 0.9), argb(pal.line2, 0.8), 1.4);
  txt(T('检测新版本'), bx + bw2 / 2, by + bh2 / 2, 17, argb(pal.cream, 0.95), 'center', true, false);
  addHit('__checkupdate', { x: bx, y: by, w: bw2, h: bh2 });
}
function drawNotifSettings(t) {
  const pal = P(), r = { x: (S.W - 640) / 2, y: L.mid.y + 30, w: 640, h: Math.min(L.mid.h - 30, 540) };
  overlayPanel(r, '通知设置', 'NOTIFICATIONS', t);
  closeButton(r.x + r.w - 118, r.y + 16, 92, 38, '__setclose');
  const cols = 2, rows = Math.ceil(NOTIF_CATS.length / cols), top = r.y + 78;
  const bw = (r.w - 48 - 14) / cols, bh = Math.min(44, (r.h - 110 - (rows - 1) * 6) / rows);
  NOTIF_CATS.forEach((cat, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const x = r.x + 24 + col * (bw + 14), y = top + row * (bh + 6);
    const on = S.notifOn.has(cat);
    bevelBox(x, y, bw, bh, 7, argb(on ? mixColor(pal.panel2, pal.mint, 0.16) : pal.panel, 0.9), argb(on ? pal.mint : pal.line2, on ? 0.85 : 0.45), on ? 1.6 : 1.1);
    rr(x + 12, y + bh / 2 - 9, 32, 18, 9, argb(on ? pal.mint : pal.line, 0.8));
    circle(x + (on ? 35 : 21), y + bh / 2, 6, argb(on ? pal.bg : pal.dim, 0.95));
    txt(T(cat), x + 54, y + bh / 2, 15.5, argb(on ? pal.cream : pal.dim, 0.95), 'left', true, false);
    addHit('nset:' + cat, { x, y, w: bw, h: bh });
  });
}

// ------------------------------------------------------------------ customiser
function custCatalogList() {
  const mode = S.custMode;
  let list = S.catalogOrder.map(id => CAT_MAP[id]).filter(Boolean);
  if (mode === 'player') list = list.filter(c => c.cat === 'player');
  else { const tab = CATS[S.custTab] ? CATS[S.custTab][0] : 'flight'; list = list.filter(c => c.cat === tab); }
  return list;
}
function drawCustPanel(t) {
  const pal = P(), r = L.cust, mode = S.custMode;
  dimScreen(0.78);
  overlayPanel(r, mode === 'ship' ? '自定义按键' : '自定义按键 · 玩家', mode === 'ship' ? 'CUSTOMISE SHIP' : 'CUSTOMISE PLAYER', t);
  txt(T('长按按钮拖到下方按钮上即可互换 · 上下滑动浏览'), r.x + r.w - 150, r.y + 35, 12.5, argb(pal.dim, 0.92), 'right', false, false);
  closeButton(r.x + r.w - 136, r.y + 16, 110, 40, '__custclose');
  let top = r.y + 76;
  if (mode === 'ship') {
    const tw = (r.w - 48 - (CATS.length - 1) * 6) / CATS.length;
    CATS.forEach((cat, i) => {
      const x = r.x + 24 + i * (tw + 6), y = top, h = 36;
      const sel = S.custTab === i;
      bevelBox(x, y, tw, h, 7, argb(sel ? mixColor(pal.panel2, pal.mint, 0.24) : pal.panel, 0.92), argb(sel ? pal.mint : pal.line2, sel ? 0.9 : 0.5), sel ? 1.8 : 1.1);
      fitTxt(T(cat[1]), x + tw / 2, y + h / 2, 15, 9, argb(sel ? lighten(pal.cream, 0.18) : pal.dim, 0.95), 'center', true, false, tw - 8);
      addHit('custtab:' + i, { x, y, w: tw, h });
    });
    top += 48;
  }
  const list = custCatalogList();
  const cols = 5, gap = 8, tw = (r.w - 48 - (cols - 1) * gap) / cols, th = 48;
  const area = { x: r.x + 24, y: top, w: r.w - 48, h: r.y + r.h - 16 - top };
  const rowsVisible = Math.max(1, Math.floor((area.h + gap) / (th + gap)));
  const maxScroll = Math.max(0, Math.ceil(list.length / cols) * (th + gap) - area.h);
  S.custScroll = clamp(S.custScroll || 0, 0, maxScroll);
  ctx.save();
  ctx.beginPath(); ctx.rect(area.x, area.y, area.w, area.h); ctx.clip();
  S.custScrollMax = maxScroll;
  const dragId = S.custDrag && S.custDrag.kind === 'tile' ? S.custDrag.id : null;
  list.forEach((c, i) => {
    const col = i % cols, row = Math.floor(i / cols);
    const x = area.x + col * (tw + gap), y = area.y + row * (th + gap) - S.custScroll;
    if (y + th < area.y - 4 || y > area.y + area.h + 4) return;
    const used = mode === 'ship' ? S.slotsShip[S.page].includes(c.id) : S.slotsPlayer.includes(c.id);
    const hover = S.custDrag && S.custDrag.hoverKey === 'cust:tile:' + c.id && dragId !== c.id;
    const dragged = dragId === c.id;
    ctx.save(); if (dragged) ctx.globalAlpha = 0.25;
    bevelBox(x, y, tw, th, 8, argb(used ? mixColor(pal.panel2, pal.mint, 0.10) : pal.panel, 0.92), hover ? argb(lighten(pal.mint, 0.45), 0.98) : argb(pal.line2, used ? 0.8 : 0.55), hover ? 2.6 : 1.2);
    if (hover) brackets(x - 3, y - 3, tw + 6, th + 6, 12, argb(pal.mint, 0.95), 1.8);
    fitTxt(T(c.cn), x + tw / 2, y + th * 0.42, 16, 10, argb(pal.cream, 0.95), 'center', true, false, tw - 12);
    txt(c.hold ? 'HOLD' : c.en, x + tw / 2, y + th - 11, 9.5, argb(used ? pal.mint : pal.dim, 0.85), 'center', true, true);
    ctx.restore();
    addHit('cust:tile:' + c.id, { x, y, w: tw, h: th }, { custTile: 1, pageY: y });
  });
  ctx.restore();
  // scroll hint/dots
  if (maxScroll > 0) {
    const barH = Math.max(24, area.h * area.h / (Math.ceil(list.length / cols) * (th + gap)));
    const barY = area.y + (area.h - barH) * (S.custScroll / maxScroll);
    rr(area.x + area.w + 2, area.y, 3, area.h, 2, argb(pal.line2, 0.3));
    rr(area.x + area.w + 2, barY, 3, barH, 2, argb(pal.mint, 0.7));
  }
  if (S.custDrag) {
    const d = S.custDrag, cn = actionLabel(d.id);
    ctx.save(); ctx.globalAlpha = 0.94; ctx.shadowColor = argb(pal.mint, 0.85); ctx.shadowBlur = 22;
    const gw = 190, gh = 52;
    bevelBox(d.x - gw / 2, d.y - gh / 2, gw, gh, 9, argb(lighten(pal.panel2, 0.1), 0.96), argb(pal.mint, 0.96), 2);
    ctx.shadowBlur = 0; fitTxt(cn, d.x, d.y, 18, 11, argb(pal.cream, 0.98), 'center', true, false, gw - 16);
    ctx.restore();
  }
}
function drawCustSlotLayer(s, t) {
  // re-draw editable slots brightly above the dim layer so they remain valid drop targets
  const mode = S.custMode, pal = P();
  if (mode === 'ship') {
    const ids = sideIds('ship', S.page);
    for (let i = 0; i < 8; i++) {
      const r = i < 4 ? L.left[i] : L.right[i - 4], id = ids[i];
      if (!id) { drawEmptySlot(r); continue; }
      const hover = S.custDrag && S.custDrag.hoverKey === 'cust:slot:' + i;
      drawActionButton(id, r, { hitKey: 'cust:slot:' + i, hitExtra: { custSlot: 1, slotIdx: i }, hover });
    }
  } else {
    for (let i = 0; i < 3; i++) {
      const id = S.slotsPlayer[i], hover = S.custDrag && S.custDrag.hoverKey === 'cust:slot:' + i;
      drawActionButton(id || '', L.playBtn[i], { bigSize: 27, hitKey: 'cust:slot:' + i, hitExtra: { custSlot: 1, slotIdx: i, playerSlot: true }, hover });
    }
  }
}

// ------------------------------------------------------------------ main frame
function resizeCanvas() {
  const cssW = window.innerWidth, cssH = window.innerHeight;
  const dpr = Math.min(2.5, window.devicePixelRatio || 1);
  S.dpr = dpr;
  const pw = Math.max(1, Math.round(cssW * dpr)), ph = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  const probe = $('safeProbe'), cs = getComputedStyle(probe);
  const ins = { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
  computeLayout(cssW, cssH, ins);
}
function draw(now) {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.fillStyle = rgbToCss(...hexToRgb(P().bg)); ctx.fillRect(0, 0, canvas.width, canvas.height);
  const k = S.dpr * S.scale;
  ctx.setTransform(k, 0, 0, k, S.tx * S.dpr, S.ty * S.dpr);
  S.hits = [];
  const pal = P(), s = S.preview ? (S._demo || (S._demo = demoSnapshot())) : S.snap;
  const live = S.connected && !S.preview;
  updateAlert(now);
  drawBackdrop(now);
  if (S.alert.prevAlpha > 0.005) drawAlertLayer(alertColor(S.alert.prevLvl), S.alert.prevAlpha, S.alert.prevLvl, now, true);
  if (S.alert.alpha > 0.005) drawAlertLayer(alertColor(S.alert.lvl), S.alert.alpha, S.alert.lvl, now, true);
  if (!S.connected && !S.preview) {
    drawDisconnected(now);
    drawTopBand(null, now);
    drawIntro(now);
    return;
  }
  const md = effectiveMode();
  if (S.preview && S.previewMode === 'player') { S.recovery.prev = playerHealthFrac(s); }
  if (md === 'ship') drawShipBody(s, now); else drawPlayerBody(s, now);
  drawTopBand(s, now);
  // alert wash + edge band above UI
  if (S.alert.prevAlpha > 0.005) drawAlertLayer(alertColor(S.alert.prevLvl), S.alert.prevAlpha, S.alert.prevLvl, now, false);
  if (S.alert.alpha > 0.005) drawAlertLayer(alertColor(S.alert.lvl), S.alert.alpha, S.alert.lvl, now, false);
  // overlays
  if (S.overlays.notifSettings) drawNotifSettings(now);
  else if (S.overlays.theme) drawThemePanel(now);
  else if (S.overlays.lang) drawLangPanel(now);
  else if (S.overlays.cust) { drawCustPanel(now); drawCustSlotLayer(s, now); }
  else if (S.emoteDrag) { drawEmoteDragGhost(now); }
  drawIntro(now);
}

// ------------------------------------------------------------------ interactions
function vxy(ev) { return { x: (ev.clientX - S.tx) / S.scale, y: (ev.clientY - S.ty) / S.scale }; }
function haptic(ms) { try { if (navigator.vibrate) navigator.vibrate(ms || 10); } catch (_) {} }
function openLinkModal() {
  $('inHost').value = S.host || '';
  $('inToken').value = S.token || '';
  $('inPass').value = S.pass || '';
  $('linkErr').hidden = true;
  $('linkModal').hidden = false;
  setTimeout(() => { try { $('inToken').focus(); } catch (_) {} }, 60);
}
function enterPreview() {
  S.preview = true; S.previewMode = 'ship'; S.overlays.theme = S.overlays.lang = S.overlays.notifSettings = S.overlays.cust = false;
  S.notifExpand = false; S.emoteDrag = null; S.custDrag = null; S.overlays.update = null;
  S.alert.target = 0; S.alert.prevLvl = 0; S.alert.prevFrom = 0; S.alert.alpha = 0; S.alert.prevAlpha = 0; S.recovery.prev = 0; S.recovery.until = 0;
  S._demo = demoSnapshot(); S.modeCand = null;
  applyCurrentTheme(true); S.xfadeAt = Date.now(); S.xfadePrevMode = 'ship'; saveStore();
  notify(T('已进入预览模式'), true);
}
function exitPreview() {
  if (!S.preview) return;
  S.preview = false; S.previewMode = 'ship'; S.overlays.theme = S.overlays.lang = S.overlays.notifSettings = S.overlays.cust = false;
  S.notifExpand = false; S.emoteDrag = null; S.custDrag = null;
  S.alert.target = 0; S.alert.prevLvl = 0; S.alert.prevFrom = 0; S.alert.alpha = 0; S.alert.prevAlpha = 0;
  S.recovery.prev = 0; S.recovery.until = 0;
  S.mode = 'ship'; S.modeCand = null; applyCurrentTheme(false); saveStore();
  notify(T('已退出预览模式'), true);
}
function togglePreviewMode() {
  S.previewMode = S.previewMode === 'ship' ? 'player' : 'ship'; S.playerPage = Math.min(S.playerPage, playerPages() - 1);
  S.xfadeAt = Date.now(); S.xfadePrevMode = S.previewMode === 'ship' ? 'player' : 'ship';
  applyCurrentTheme(false); haptic(12);
}
function openCustomizer(mode) {
  S.overlays.cust = true; S.custMode = mode || effectiveMode(); S.custTab = 0; S.custScroll = 0; S.custDrag = null; S.custHover = null;
  S.overlays.theme = S.overlays.lang = S.overlays.notifSettings = false; haptic(28);
}
function closeCustomizer() { S.overlays.cust = false; S.custDrag = null; S.custHover = null; saveStore(); }
function fireAction(id, holdMs) {
  if (!id) return;
  if (S.preview) { notify(T('{0} · 预览模式（未发送到游戏）', T(actionCN(id))), true); return; }
  if (id === '__mining' || id === '__salvage') { sendAction(id, 0); return; }
  if (id === '__turret') {
    const opts = Object.keys(S.snap && S.snap.actionKeys || {}).filter(k => k.startsWith('v_enter_remote_turret_'));
    if (opts.length) sendAction(opts[0], 0); else notify(T('当前飞船没有可用遥控炮塔'), false);
    return;
  }
  sendAction(id, holdMs || 0);
  haptic(18);
}
function fireHold(id) {
  if (!id) return;
  if (S.preview) { fireAction(id); return; }
  sendAction(id, 1600); haptic(30);
}
function swapEmoteOrder(a, b) { const i = S.emoteOrder.indexOf(a), j = S.emoteOrder.indexOf(b); if (i < 0 || j < 0 || i === j) return; const t = S.emoteOrder[i]; S.emoteOrder[i] = S.emoteOrder[j]; S.emoteOrder[j] = t; }
function finishEmoteDrag() {
  const d = S.emoteDrag; S.emoteDrag = null; if (!d) return;
  if (d.overCenter) {
    const id = d.id, isFav = S.favorites.includes(id);
    if (isFav) { S.favorites = S.favorites.filter(x => x !== id); S.emoteOrder = S.emoteOrder.filter(x => x !== id).concat(id); notify(T('已取消收藏表情：{0}', T(EMOTE_MAP[id] || id)), true); }
    else if (S.favorites.length >= 8) { notify(T('表情收藏已满 · 最多 8 个'), false); }
    else { S.favorites.push(id); S.playerPage = 0; notify(T('已收藏表情：{0}', T(EMOTE_MAP[id] || id)), true); }
    S.playerPage = Math.min(S.playerPage, playerPages() - 1);
    saveStore();
  } else if (d.hoverMode === 'slot' && d.hoverIdx >= 0) {
    const ids = playerPageIds(S.playerPage), target = ids[d.hoverIdx];
    if (target && target !== d.id) {
      if (S.playerPage === 0) {
        const i = S.favorites.indexOf(d.id), j = S.favorites.indexOf(target);
        if (i >= 0 && j >= 0) { const tmp = S.favorites[i]; S.favorites[i] = S.favorites[j]; S.favorites[j] = tmp; }
      } else swapEmoteOrder(d.id, target);
      saveStore();
    }
  }
}
function applyCustDrop() {
  const d = S.custDrag; if (!d || !d.hoverKey) return;
  const mode = S.custMode;
  let targetSlot = null, targetTile = null;
  if (d.hoverKey.startsWith('cust:slot:')) targetSlot = parseInt(d.hoverKey.slice(10), 10);
  else if (d.hoverKey.startsWith('cust:tile:')) targetTile = d.hoverKey.slice(10);
  if (mode === 'ship') {
    const arr = S.slotsShip[S.page];
    if (d.kind === 'tile' && targetSlot != null) {
      if (arr[targetSlot] !== d.id) {
        const oldIdx = arr.indexOf(d.id); const old = arr[targetSlot];
        if (oldIdx >= 0) arr[oldIdx] = old; // swap with previous holder instead of duplicating
        arr[targetSlot] = d.id; saveStore();
      }
    } else if (d.kind === 'slot') {
      if (targetSlot != null) { if (targetSlot !== d.from) { const t = arr[d.from]; arr[d.from] = arr[targetSlot]; arr[targetSlot] = t; saveStore(); } }
      else if (targetTile != null) { const old = arr[d.from]; arr[d.from] = targetTile; const i = S.catalogOrder.indexOf(targetTile), j = S.catalogOrder.indexOf(old); if (i >= 0 && j >= 0) { S.catalogOrder[i] = old; S.catalogOrder[j] = targetTile; } saveStore(); }
    }
  } else {
    const arr = S.slotsPlayer;
    if (d.kind === 'tile' && targetSlot != null) {
      if (arr[targetSlot] !== d.id) { const oldIdx = arr.indexOf(d.id); const old = arr[targetSlot]; if (oldIdx >= 0) arr[oldIdx] = old; arr[targetSlot] = d.id; saveStore(); }
    } else if (d.kind === 'slot') {
      if (targetSlot != null) { if (targetSlot !== d.from) { const t = arr[d.from]; arr[d.from] = arr[targetSlot]; arr[targetSlot] = t; saveStore(); } }
      else if (targetTile != null) { arr[d.from] = targetTile; saveStore(); }
    }
  }
  haptic(14);
}
function handleCustDown(hit, vx, vy) {
  if (!hit) return false;
  if (hit.key.startsWith('cust:tile:')) { S.custDrag = { kind: 'tile', id: hit.key.slice(10), from: -1, x: vx, y: vy, hoverKey: null }; S.pressed = null; return true; }
  if (hit.key.startsWith('cust:slot:')) { S.custDrag = { kind: 'slot', id: S.custMode === 'ship' ? S.slotsShip[S.page][hit.slotIdx] : S.slotsPlayer[hit.slotIdx], from: hit.slotIdx, x: vx, y: vy, hoverKey: null }; S.pressed = null; return true; }
  return false;
}
function fireClick(key, hit) {
  if (!key) return;
  haptic(10);
  if (S.overlays.cust) {
    if (key === '__custclose') { closeCustomizer(); return; }
    if (key.startsWith('custtab:')) { S.custTab = parseInt(key.slice(8), 10) || 0; S.custScroll = 0; return; }
    if (key.startsWith('cust:tile:')) { notify(T('长按按钮拖到下方按钮上即可互换 · 上下滑动浏览'), true); return; }
    return;
  }
  if (S.overlays.theme) {
    if (key === '__themeclose' || key === '__theme') { S.overlays.theme = false; return; }
    if (key === 'theme:follow') { followTheme(); return; }
    if (key.startsWith('theme:')) { chooseTheme(key.slice(6)); return; }
    return;
  }
  if (S.overlays.lang) {
    if (key === '__langclose' || key === '__lang') { S.overlays.lang = false; return; }
    if (key.startsWith('lang:')) { setLang(key.slice(5)); S.overlays.lang = false; saveStore(); notify(T('已切换语言'), true); return; }
    if (key === '__checkupdate') { S.overlays.lang = false; checkUpdate(true); return; }
    return;
  }
  if (S.overlays.notifSettings) {
    if (key === '__setclose') { S.overlays.notifSettings = false; saveStore(); return; }
    if (key.startsWith('nset:')) { const cat = key.slice(5); if (S.notifOn.has(cat)) S.notifOn.delete(cat); else S.notifOn.add(cat); saveStore(); return; }
    return;
  }
  if (key === '__preview') { enterPreview(); return; }
  if (key === '__settings') { if (S.preview) togglePreviewMode(); return; }
  if (key === '__lang') { S.overlays.lang = true; S.overlays.theme = S.overlays.cust = false; return; }
  if (key === '__theme') { S.overlays.theme = !S.overlays.theme; S.overlays.lang = S.overlays.cust = false; return; }
  if (key === '__link') { openLinkModal(); return; }
  if (key === '__notif') { if (S.notifs.length) { S.notifExpand = !S.notifExpand; S.notifAnimAt = Date.now(); } return; }
  if (key.startsWith('ndel:')) { const i = parseInt(key.slice(5), 10); if (i >= 0 && i < S.notifs.length) S.notifs.splice(i, 1); if (!S.notifs.length) S.notifExpand = false; return; }
  if (key === '__prev') { cyclePage(-1); return; }
  if (key === '__next') { cyclePage(1); return; }
  if (key === '__checkupdate') { checkUpdate(true); return; }
  if (key === 'slot:atc') { fireAction('v_atc_request'); return; }
  if (key === 'modebtn') { fireAction('v_master_mode_cycle'); return; }
  if (key === 'emote_drop_center') return;
  if (key.startsWith('slot:ship:')) {
    const i = parseInt(key.slice(10), 10), id = sideIds('ship', S.page)[i];
    if (id) fireAction(id); return;
  }
  if (key.startsWith('slot:player:')) {
    const i = parseInt(key.slice(12), 10), id = S.slotsPlayer[i];
    if (id) fireAction(id); return;
  }
  if (key.startsWith('emote:')) { fireAction(key.slice(6)); return; }
}
function longPressAction() {
  const key = S.pressed, hit = S.hold;
  if (!key) return;
  if (key === '__settings') {
    S.lpFired = true; S.pressed = null; haptic(28);
    if (S.preview) exitPreview(); else openLinkModal();
    return;
  }
  if (key === '__notif' || key === '__link') {
    S.lpFired = true; S.pressed = null; haptic(28);
    S.overlays.notifSettings = true; S.overlays.theme = S.overlays.lang = S.overlays.cust = false; S.notifExpand = false;
    return;
  }
  if (hit && hit.long === 'emote' && S.down) {
    const id = key.slice(6);
    if (!id) return;
    S.lpFired = true; S.pressed = null; haptic(28);
    S.emoteDrag = { id, x: S.down.x, y: S.down.y, hoverMode: null, hoverIdx: -1, overCenter: false };
    return;
  }
  if (hit && hit.long === 'slot') {
    // hold-type buttons: press-and-hold fires hold action; other slots open customiser on long press
    const sid = hit.slotMode === 'ship' ? sideIds('ship', S.page)[hit.slotIdx] : S.slotsPlayer[hit.slotIdx];
    const cat = sid ? CAT_MAP[sid] : null;
    if (cat && cat.hold && !S.preview) {
      S.lpFired = true; haptic(28); fireHold(sid); S.holdFired = true; return;
    }
    S.lpFired = true; S.pressed = null; haptic(28);
    setCustomizerFromSlot(hit);
  }
}
function setCustomizerFromSlot(hit) {
  if (S.preview && S.previewMode === 'player') { /* edits player slots */ }
  openCustomizer(hit.slotMode === 'ship' ? 'ship' : 'player');
}
function onPointerDown(ev) {
  if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === 'mouse') return;
  ev.preventDefault();
  keepAwake();
  try { canvas.setPointerCapture(ev.pointerId); } catch (_) {}
  const p = vxy(ev), hit = hitAt(p.x, p.y);
  S.down = { x: p.x, y: p.y, ox: p.x, oy: p.y, hit, moved: false, scroll: null };
  S.lpFired = false; S.holdFired = false;
  // scroll gesture inside customiser area
  if (S.overlays.cust && (!hit || !hit.key.startsWith('cust:'))) {
    S.down.scroll = { y: p.y, start: S.custScroll || 0, inPanel: p.x >= L.cust.x && p.x <= L.cust.x + L.cust.w && p.y >= L.cust.y && p.y <= L.cust.y + L.cust.h };
  }
  if (S.overlays.cust && hit && handleCustDown(hit, p.x, p.y)) return;
  S.pressed = hit ? hit.key : null; S.pressedAt = Date.now(); S.hold = hit;
  clearTimeout(S.lpTimer);
  if (hit && (hit.long === 'emote' || hit.long === 'slot' || hit.long === 'notif' || hit.long === 'link' || hit.key === '__settings')) {
    S.lpTimer = setTimeout(() => { if (S.pressed === hit.key) longPressAction(); }, hit.long === 'emote' ? 460 : 520);
  }
}
function onPointerMove(ev) {
  if (!S.down) return;
  ev.preventDefault();
  const p = vxy(ev);
  S.down.x = p.x; S.down.y = p.y;
  if (!S.down.moved && Math.hypot(p.x - S.down.ox, p.y - S.down.oy) > 10) { S.down.moved = true; if (S.emoteDrag || S.custDrag) { clearTimeout(S.lpTimer); } }
  if (S.down.scroll && S.down.moved && S.down.scroll.inPanel) {
    S.custScroll = clamp(S.down.scroll.start + (S.down.scroll.y - p.y), 0, Math.max(0, (S.custScrollMax || 0)));
    return;
  }
  if (S.custDrag) {
    S.custDrag.x = p.x; S.custDrag.y = p.y;
    const h = hitAt(p.x, p.y);
    let hk = null;
    if (h && (h.key.startsWith('cust:slot:') || h.key.startsWith('cust:tile:'))) {
      if (!(S.custDrag.kind === 'tile' && h.key === 'cust:tile:' + S.custDrag.id) && !(S.custDrag.kind === 'slot' && h.key === 'cust:slot:' + S.custDrag.from)) hk = h.key;
    }
    S.custDrag.hoverKey = hk;
    return;
  }
  if (S.emoteDrag) {
    const d = S.emoteDrag; d.x = p.x; d.y = p.y;
    const cr = L.playBtn[1];
    d.overCenter = p.x >= cr.x && p.x <= cr.x + cr.w && p.y >= cr.y && p.y <= cr.y + cr.h;
    d.hoverMode = null; d.hoverIdx = -1;
    if (!d.overCenter) {
      const ids = playerPageIds(S.playerPage);
      for (let i = 0; i < 4; i++) {
        const a = L.left[i], b = L.right[i];
        if (inRect(p, a)) { d.hoverMode = 'slot'; d.hoverIdx = i; }
        if (inRect(p, b)) { d.hoverMode = 'slot'; d.hoverIdx = i + 4; }
      }
    }
    return;
  }
  if (S.pressed && S.down.moved) { clearTimeout(S.lpTimer); }
}
function inRect(p, r) { return p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h; }
function onPointerUp(ev) {
  if (!S.down) return;
  ev.preventDefault();
  clearTimeout(S.lpTimer);
  const d = S.down; S.down = null;
  if (S.custDrag) { applyCustDrop(); S.custDrag = null; S.pressed = null; return; }
  if (S.emoteDrag) { finishEmoteDrag(); S.pressed = null; return; }
  const key = S.pressed; S.pressed = null;
  if (S.holdFired) { S.holdFired = false; return; }
  if (S.lpFired) return;
  if (key && !d.moved) {
    // ensure release is on same target
    const hit = d.hit;
    if (hit && hit.key === key && !(S.overlays.cust && !key.startsWith('cust') && key !== '__custclose')) fireClick(key, hit);
    else if (key === 'emote_drop_center') fireClick(key, hit);
  }
}
function onPointerCancel() { clearTimeout(S.lpTimer); S.down = null; S.pressed = null; S.custDrag = null; S.emoteDrag = null; }

// ------------------------------------------------------------------ init / DOM wiring
function openInstallHelp() {
  const ua = navigator.userAgent;
  const isIOS = /iPad|iPhone|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const isAndroid = /Android/i.test(ua);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  let title = '全屏与桌面图标', body = '';
  if (isIOS) {
    title = 'iPhone / iPad 全屏使用';
    body = '推荐用 Safari 打开本页：\n1. 点底部（或地址栏）的「分享」\n2. 选择「添加到主屏幕」\n3. iOS 26 请保持「作为网页 App 打开」开启（旧版显示为「打开为 Web App」）\n4. 点「添加」，从主屏幕图标启动即无地址栏、全屏沉浸。\n\niOS 16.4 及以上，Chrome / Edge / Firefox 的分享菜单也能「添加到主屏幕」并以独立窗口运行；体验最稳的仍是 Safari。网页无法锁定横屏，请横握设备。';
  } else if (isAndroid) {
    title = 'Android 全屏使用';
    body = '推荐使用 Chrome 或三星浏览器：\n菜单 →「安装应用 / 添加到主屏幕」，安装后从桌面图标启动即无地址栏。\n\n如果使用 Edge 等浏览器仍显示地址栏：\n点本弹窗里的「进入全屏」隐藏地址栏；也可以换用 Chrome 安装为应用。\n\n横屏后应用会自动铺满屏幕。';
  } else {
    body = '点击本弹窗里的「进入全屏」进入全屏；在手机浏览器中可「添加到主屏幕 / 安装应用」，从桌面图标启动即可隐藏地址栏。';
  }
  if (isStandalone) body = '已从主屏幕 / 独立窗口运行，当前已是全屏沉浸模式。';
  const canFs = !isStandalone && !isIOS && !!(document.documentElement.requestFullscreen || document.documentElement.webkitRequestFullscreen);
  $('installFullscreen').hidden = !canFs;
  $('installTitle').textContent = title; $('installBody').textContent = body; $('installModal').hidden = false;
}
function toggleFullscreen() {
  const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  const el = document.documentElement;
  const standalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  if (standalone) { notify(T('已全屏运行'), true); return; }
  if (isIOS && !el.requestFullscreen && !el.webkitRequestFullscreen) { openInstallHelp(); return; }
  const req = el.requestFullscreen || el.webkitRequestFullscreen;
  if (req) {
    req.call(el).then(() => { try { if (screen.orientation && screen.orientation.lock) screen.orientation.lock('landscape').catch(() => {}); } catch (_) {} }).catch(() => openInstallHelp());
  } else openInstallHelp();
}
let wakeLock = null;
function keepAwake() {
  try {
    if ('wakeLock' in navigator && !wakeLock && document.visibilityState === 'visible') {
      navigator.wakeLock.request('screen').then(l => {
        wakeLock = l;
        try { l.addEventListener('release', () => { wakeLock = null; }); } catch (_) {}
      }).catch(() => {});
    }
  } catch (_) {}
}
function init() {
  restoreLink();
  refreshActions(true);
  if (stored.slotsShip) S.slotsShip = stored.slotsShip.map(a => a.slice(0, 8));
  if (stored.page !== undefined) S.page = clamp(stored.page | 0, 0, 3);
  S._demo = demoSnapshot();
  resizeCanvas();
  applyCurrentTheme(true);
  keepAwake();
  window.addEventListener('resize', resizeCanvas);
  window.addEventListener('orientationchange', () => setTimeout(resizeCanvas, 200));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', resizeCanvas);
  canvas.addEventListener('pointerdown', onPointerDown, { passive: false });
  canvas.addEventListener('pointermove', onPointerMove, { passive: false });
  canvas.addEventListener('pointerup', onPointerUp, { passive: false });
  canvas.addEventListener('pointercancel', onPointerCancel, { passive: false });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    if (!S.overlays.cust) return;
    e.preventDefault(); S.custScroll = Math.max(0, (S.custScroll || 0) + (e.deltaY > 0 ? 60 : -60));
  }, { passive: false });
  // DOM modals
  $('linkCancel').onclick = () => { $('linkModal').hidden = true; };
  $('linkOk').onclick = () => {
    const token = $('inToken').value.trim();
    if (!token) { $('linkErr').textContent = T('请输入配对码'); $('linkErr').hidden = false; return; }
    $('linkModal').hidden = true;
    S.introShown = false;
    saveLink($('inHost').value, token, $('inPass').value);
    notify(T('正在连接桥接…'), true);
  };
  $('linkCheckUpdate').onclick = () => { $('linkModal').hidden = true; checkUpdate(true); };
  $('linkInstall').onclick = () => { $('linkModal').hidden = true; openInstallHelp(); };
  $('inToken').addEventListener('keydown', e => { if (e.key === 'Enter') $('linkOk').click(); });
  $('installClose').onclick = () => { $('installModal').hidden = true; };
  $('installFullscreen').onclick = () => { $('installModal').hidden = true; toggleFullscreen(); };
  $('installModal').onclick = e => { if (e.target === $('installModal')) $('installModal').hidden = true; };
  $('updateYes').onclick = () => {
    const info = S.updateInfo; $('updateModal').hidden = true;
    if (info && info.reload) { location.reload(); return; }
    const u = info && info.url;
    if (!u) { checkUpdate(true); return; }
    if (HARMONY && window.StarBoxNative && typeof window.StarBoxNative.openExternal === 'function') {
      try { window.StarBoxNative.openExternal(u); return; } catch (_) {}
    }
    window.open(u, '_blank', 'noopener');
  };
  $('updateNo').onclick = () => { if (S.updateInfo) localStorage.setItem('update_skip_version', S.updateInfo.version); $('updateModal').hidden = true; };
  window.addEventListener('appinstalled', () => { notify(T('已安装到桌面'), true); });
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { keepAwake(); resizeCanvas(); } });
  if (HARMONY) document.body.classList.add('harmony');
  if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone) document.body.classList.add('standalone');
  // service worker + manifest head already static
  if ('serviceWorker' in navigator && !/[?&]nosw=1/.test(location.search) && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  // auto check update once (if not preview)
  setTimeout(() => { if (S.token) checkUpdate(false); }, 5000);
  // first paint
  const loop = () => { draw(Date.now()); requestAnimationFrame(loop); };
  requestAnimationFrame(loop);
  connectStream();
  if (!S.token) { S.status = 'need_pair'; openLinkModal(); }
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
})();