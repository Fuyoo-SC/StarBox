/* 星盒 StarBox Web / PWA 驾驶舱
 * 与 Android 17.0.0V 同一套界面语言与交互：Canvas 虚拟画布 1500×≥900、船厂主题色（18+黑白灰+跟随）、
 * 飞船/玩家双模式、页面轮转、长按自定义、表情收藏拖拽互换、整体告警、预览模式、16 种语言、通知中心。
 */
(function () {
'use strict';

const DATA = window.SB_DATA, LANG = window.SB_LANG;
const $ = (id) => document.getElementById(id);
const canvas = $('cockpit'), ctx = canvas.getContext('2d', { alpha: false });
const VERSION = '17.0.6Beta';
const HARMONY = typeof window.StarBoxNative !== 'undefined' || /ArkWeb|HarmonyOS/i.test(navigator.userAgent || '') || /[?&]platform=harmony/.test(location.search);
const DESKTOP = typeof window.StarBoxDesktop !== 'undefined' || /[?&]desktop=1/.test(location.search);
// 17.0.6Beta adjust: 移动端判定（鸿蒙原生 / 触屏设备 / 手机 UA）—— 小队屏移动端专属版式与放大字号依据
const MOBILE_UI = (() => {
  if (DESKTOP) return false;
  if (HARMONY) return true;
  try { if (window.matchMedia && window.matchMedia('(pointer: coarse)').matches) return true; } catch (_) {}
  return /Android|iPhone|iPad|iPod|Mobile|OpenHarmony/i.test(navigator.userAgent || '');
})();
const BASE_H = 900, MIN_W = 1500;
const M = 14, GAP = 12, CUT = 11;
// StarBoxV 18: VerseCopilot 语音播报环。全环放大到 360°，内径避开中心护盾/血量圈，外径可覆盖上下边缘组件（用户确认允许）。
const RING_RIN = 206, RING_ROUT = 390, RING_HALO = 416;
const RING_OPEN_MS = 240, RING_CLOSE_MS = 160;
// 星声语音默认目录（与 voice/engine/core/bridge.py 保持一致；连接桥接后以 /api/voice/state 为准）
const VOICE_CATALOG_DEFAULT = [
  { id: 'beichen_1978_v2|beichen_1978_v2', label: '北辰 1978', sub: '复古广播女声 · 离线', kind: 'offline', lang: 'zh', available: false },
  { id: 'soft_v2|soft_v2', label: '低电音 V2', sub: '舰载男声 · 离线', kind: 'offline', lang: 'zh', available: false },
  { id: 'edge_tts|zh-CN-XiaoyiNeural', label: '晓伊', sub: '自然女声 · 在线', kind: 'edge', lang: 'zh', available: true },
  { id: 'edge_tts|zh-CN-XiaoxiaoNeural', label: '晓晓', sub: '明亮女声 · 在线', kind: 'edge', lang: 'zh', available: true },
  { id: 'edge_tts|zh-CN-YunyangNeural', label: '云扬', sub: '儒雅播音男声 · 在线', kind: 'edge', lang: 'zh', available: true },
  { id: 'edge_tts|zh-CN-YunxiNeural', label: '云希', sub: '沉稳男声 · 在线', kind: 'edge', lang: 'zh', available: true },
  { id: 'edge_tts|zh-CN-YunjianNeural', label: '云健', sub: '指挥官男声 · 在线', kind: 'edge', lang: 'zh', available: true },
  { id: 'edge_tts|en-US-AriaNeural', label: 'Aria', sub: 'English Female · 经典女副驾', kind: 'edge', lang: 'en', available: true },
  { id: 'edge_tts|en-GB-SoniaNeural', label: 'Sonia', sub: 'English Female · 空间站 AI', kind: 'edge', lang: 'en', available: true },
  { id: 'edge_tts|en-GB-RyanNeural', label: 'Ryan', sub: 'English Male · 贾维斯管家', kind: 'edge', lang: 'en', available: true },
  { id: 'edge_tts|en-US-GuyNeural', label: 'Guy', sub: 'English Male · 沉稳指挥官', kind: 'edge', lang: 'en', available: true },
  { id: 'edge_tts|en-AU-NatashaNeural', label: 'Natasha', sub: 'English Female · 清脆副驾', kind: 'edge', lang: 'en', available: true },
  { id: 'sapi5|sapi5', label: '系统离线', sub: 'Windows SAPI5 · 保底', kind: 'system', lang: 'zh', available: true }
];
const VOICE_FX_DEFAULT = [
  { id: 'titan_v2', label: '钛核 V2', sub: '冷静舰载 AI' },
  { id: 'moss', label: 'MOSS', sub: '冷峻空间站 AI' },
  { id: 'jarvis', label: '贾维斯', sub: '战甲全息管家' },
  { id: 'friday', label: '星期五', sub: '战术头盔女声' },
  { id: 'radio', label: '战术无线电', sub: '空管对讲质感' },
  { id: 'none', label: '纯净原声', sub: '关闭滤镜' }
];
const VOICE_ALERTS_DEFAULT = [
  ['enable_landing_callouts', '高度防撞', '高度倒数 / 拉起'],
  ['enable_braking_alerts', '刹车减速', '制动距离提醒'],
  ['enable_shield_alerts', '护盾告警', '护盾低电 / 破盾'],
  ['enable_fuel_alerts', '燃料续航', '氢燃料 / 量子燃料'],
  ['enable_quantum_alerts', '量子驱动', '跃迁 / 故障提醒'],
  ['enable_vitals_alerts', '生命体征', '血量 / 血氧 / 过载'],
  ['enable_warning_lights', '告警灯光', '仪表告警 / 导弹'],
  ['enable_countermeasure_alerts', '反制弹药', '诱饵 / 干扰弹余量'],
  ['enable_cabin_env_alerts', '舱内环境', '登离舰 / 加压 / 起火'],
  ['enable_weapon_self_check', '武器自检', '上电武器组自检'],
  ['enable_contract_alerts', '任务合约', '任务 / 赏金 / 进账'],
  ['enable_ship_state_alerts', '飞船状态', '起落架 / 大气 / 模式'],
  ['enable_traffic_easter_egg', '安全彩蛋', '交通委彩蛋播报'],
  ['enable_gear_check', '装备检查', '补给 / 弹药 / 装备']
];
const VOICE_TUNING_DEFAULT = [
  { key: 'voice_rate', label: '语速', sub: 'VOICE RATE', min: 110, max: 280, step: 10, unit: '' },
  { key: 'volume', label: '音量', sub: 'VOLUME', min: 0, max: 100, step: 10, unit: '%' },
  { key: 'alert_frequency', label: '告警频率', sub: 'ALERT RATE', min: -1, max: 60, step: 1, choices: [0, 10, 20, 30, 60, -1] },
  { key: 'cooldown_seconds', label: '防刷屏冷却', sub: 'ANTI-SPAM COOLDOWN', min: 1, max: 30, step: 1, unit: 's' },
  { key: 'shield_critical_pct', label: '护盾危险阈值', sub: 'SHIELD CRITICAL', min: 5, max: 50, step: 5, unit: '%' },
  { key: 'hydrogen_fuel_low_pct', label: '氢燃料低量', sub: 'HYDROGEN LOW', min: 5, max: 60, step: 5, unit: '%' },
  { key: 'quantum_fuel_low_pct', label: '量子燃料低量', sub: 'QUANTUM LOW', min: 5, max: 50, step: 5, unit: '%' },
  { key: 'thirst_low_pct', label: '水分提醒阈值', sub: 'THIRST LOW', min: 5, max: 60, step: 5, unit: '%' },
  { key: 'hunger_low_pct', label: '饥饿提醒阈值', sub: 'HUNGER LOW', min: 5, max: 60, step: 5, unit: '%' },
  { key: 'countermeasure_low_count', label: '诱饵余量提醒', sub: 'COUNTERMEASURE LOW', min: 1, max: 10, step: 1, unit: '发' }
];
const VOICE_TUNING_VALUES_DEFAULT = {
  voice_rate: 190, volume: 90, alert_frequency: 0, cooldown_seconds: 5,
  shield_critical_pct: 15, hydrogen_fuel_low_pct: 25, quantum_fuel_low_pct: 20,
  thirst_low_pct: 25, hunger_low_pct: 25, countermeasure_low_count: 2
};
function voiceFreqLabel(v) {
  const n = parseInt(v, 10);
  return ({ 0: T('跟随冷却'), 10: T('每 10 秒'), 20: T('每 20 秒'), 30: T('每 30 秒'), 60: T('每 60 秒'), '-1': T('仅提醒一次') })[String(n)] || T('跟随冷却');
}
function voiceTuneDisplay(key, val, unit) {
  if (key === 'alert_frequency') return voiceFreqLabel(val);
  return String(val) + (unit || '');
}
function voiceBuildTuning(st) {
  const specs = st.tuning && st.tuning.length ? st.tuning : VOICE_TUNING_DEFAULT;
  return specs.map(sp => {
    const key = sp.key;
    let val = st[key];
    if (val === undefined || val === null) val = VOICE_TUNING_VALUES_DEFAULT[key];
    val = Number(val);
    if (!isFinite(val)) val = VOICE_TUNING_VALUES_DEFAULT[key] || 0;
    const unit = sp.unit !== undefined ? sp.unit : '';
    return Object.assign({}, sp, { value: val, display: voiceTuneDisplay(key, val, unit) });
  });
}
const VOICE_PRESETS_DEFAULT = [
  { id: 'chatty', label: '话痨', sub: '高频 · 多聊两句', rate: 208, cooldown: 2.2 },
  { id: 'normal', label: '普通', sub: '均衡 · 标准副驾', rate: 190, cooldown: 5.0 },
  { id: 'aloof', label: '高冷', sub: '低频 · 惜字如金', rate: 168, cooldown: 9.0 }
];
const PAGE_CN = ['飞行', '能量', '系统', '战斗'], PAGE_EN = ['FLIGHT', 'POWER', 'SYSTEM', 'COMBAT'];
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
      themeKey: S.themeKey, playerThemeKey: S.playerThemeKey || '', notifOn: [...S.notifOn], pageSize: 'v1', fb: S.fb
    };
    localStorage.setItem(STORE_KEY, JSON.stringify(o));
  } catch (_) {}
}
const stored = loadStore();
setLang(stored.lang || (navigator.language || 'zh').slice(0, 2));

// ------------------------------------------------------------------ voice (VerseCopilot 星声) local store
const VOICE_STORE_KEY = 'scmfd.voice.v1';
function voiceClone(o) { try { return JSON.parse(JSON.stringify(o)); } catch (_) { return null; } }
function voiceDefaultSettings(presetId) {
  const presets = VOICE_PRESETS_DEFAULT.map(p => Object.assign({}, p));
  const pid = presets.some(p => p.id === presetId) ? presetId : 'normal';
  const pr = presets.find(p => p.id === pid);
  return Object.assign({
    language: 'zh', lang_label: '中文',
    mute: false, volume: 90, voice_rate: pr.rate, voice_fx: 'titan_v2',
    engine: 'edge_tts', voice_name: 'zh-CN-XiaoyiNeural',
    voice_id: 'edge_tts|zh-CN-XiaoyiNeural', voice_label: '晓伊', voice_sub: '自然女声 · 在线', voice_available: true,
    sfx_enabled: true, preset: pid, preset_label: pr.label,
    alerts: Object.fromEntries(VOICE_ALERTS_DEFAULT.map(([k]) => [k, true])),
    ai_brain: { configured: false, key_hint: '', base_url: 'https://api.deepseek.com', model: 'deepseek-flash' },
    speech_ready: false,
    voices: VOICE_CATALOG_DEFAULT.map(v => Object.assign({}, v)),
    fx_options: VOICE_FX_DEFAULT.map(v => Object.assign({}, v)),
    alerts_meta: VOICE_ALERTS_DEFAULT.map(([key, label, sub]) => ({ key, label, sub, enabled: true })),
    presets
  }, VOICE_TUNING_VALUES_DEFAULT, { voice_rate: pr.rate });
}
function loadVoiceStore() {
  try { return JSON.parse(localStorage.getItem(VOICE_STORE_KEY) || '{}') || {}; } catch (_) { return {}; }
}
function saveVoiceStore() {
  try {
    const v = S.voice;
    if (!v) return;
    localStorage.setItem(VOICE_STORE_KEY, JSON.stringify({
      local: v.localPending ? { settings: v.settings, pending: v.pending } : null
    }));
  } catch (_) {}
}
function voiceMaskKey(k) {
  k = String(k || '').trim();
  if (!k) return '';
  if (k.length <= 8) return '已保存';
  return k.slice(0, 3) + '••••' + k.slice(-4);
}
function initVoiceLocal() {
  const saved = loadVoiceStore();
  const loc = saved && saved.local && saved.local.settings ? saved.local : null;
  const base = voiceDefaultSettings(loc && loc.settings && loc.settings.preset);
  if (loc && loc.settings) {
    for (const k of ['language', 'mute', 'volume', 'voice_rate', 'voice_fx', 'engine', 'voice_name', 'voice_id', 'sfx_enabled', 'preset', 'alert_frequency', 'cooldown_seconds', 'shield_critical_pct', 'hydrogen_fuel_low_pct', 'quantum_fuel_low_pct', 'thirst_low_pct', 'hunger_low_pct', 'countermeasure_low_count']) {
      if (loc.settings[k] !== undefined) base[k] = loc.settings[k];
    }
    if (loc.settings.alerts) for (const k of Object.keys(base.alerts)) if (loc.settings.alerts[k] !== undefined) base.alerts[k] = !!loc.settings.alerts[k];
    if (loc.settings.ai_brain) base.ai_brain = Object.assign({}, base.ai_brain, loc.settings.ai_brain);
    voiceNormalizeSettings(base);
  }
  voiceNormalizeSettings(base);
  return {
    source: 'local', settings: base, bridgeSettings: null, engine: { ready: false, python: '', error: '', telemetry: {} },
    bridge: null, pending: loc && loc.pending ? loc.pending : null, localPending: !!(loc && loc.pending),
    aiDraft: null, modalOpen: false, fetching: false, lastFetch: 0, syncing: false, applying: 0, modalMsg: ''
  };
}
function voiceNormalizeSettings(st) {
  if (!st) return st;
  const cat = (st.voices && st.voices.length ? st.voices : VOICE_CATALOG_DEFAULT);
  const v = cat.find(x => x.id === st.voice_id) || null;
  if (v) { st.voice_label = v.label; st.voice_sub = v.sub; st.voice_available = v.available !== false && v.available !== null; }
  const presets = st.presets && st.presets.length ? st.presets : VOICE_PRESETS_DEFAULT;
  const pr = presets.find(x => x.id === st.preset) || presets[1] || presets[0];
  if (pr) st.preset_label = pr.label;
  if (!st.alerts_meta || !st.alerts_meta.length) st.alerts_meta = VOICE_ALERTS_DEFAULT.map(([key, label, sub]) => ({ key, label, sub, enabled: true }));
  st.alerts_meta.forEach(m => { if (st.alerts && st.alerts[m.key] !== undefined) m.enabled = !!st.alerts[m.key]; });
  if (!st.voices || !st.voices.length) st.voices = VOICE_CATALOG_DEFAULT.map(x => Object.assign({}, x));
  if (!st.fx_options || !st.fx_options.length) st.fx_options = VOICE_FX_DEFAULT.map(x => Object.assign({}, x));
  if (!st.presets || !st.presets.length) st.presets = VOICE_PRESETS_DEFAULT.map(x => Object.assign({}, x));
  const hasTune = Array.isArray(st.tuning) && st.tuning.length;
  if (hasTune) {
    for (const sp of st.tuning) {
      if (sp && sp.key && (st[sp.key] === undefined || st[sp.key] === null) && sp.value !== undefined) st[sp.key] = sp.value;
    }
  }
  for (const k of Object.keys(VOICE_TUNING_VALUES_DEFAULT)) {
    if (st[k] === undefined || st[k] === null || !isFinite(Number(st[k]))) st[k] = (k === 'voice_rate' && st.voice_rate) ? Number(st.voice_rate) : VOICE_TUNING_VALUES_DEFAULT[k];
  }
  st.voice_rate = clamp(Math.round(Number(st.voice_rate) || 190), 110, 280);
  st.volume = clamp(Math.round(Number(st.volume) || 0), 0, 100);
  st.alert_frequency = Number(st.alert_frequency) === -1 ? -1 : (parseInt(st.alert_frequency, 10) || 0);
  st.cooldown_seconds = clamp(Math.round(Number(st.cooldown_seconds) || 5), 1, 30);
  st.shield_critical_pct = clamp(Math.round(Number(st.shield_critical_pct) || 15), 5, 50);
  st.hydrogen_fuel_low_pct = clamp(Math.round(Number(st.hydrogen_fuel_low_pct) || 25), 5, 60);
  st.quantum_fuel_low_pct = clamp(Math.round(Number(st.quantum_fuel_low_pct) || 20), 5, 50);
  st.thirst_low_pct = clamp(Math.round(Number(st.thirst_low_pct) || 25), 5, 60);
  st.hunger_low_pct = clamp(Math.round(Number(st.hunger_low_pct) || 25), 5, 60);
  st.countermeasure_low_count = clamp(Math.round(Number(st.countermeasure_low_count) || 2), 1, 10);
  st.tuning = voiceBuildTuning(st);
  st.alert_frequency_label = voiceFreqLabel(st.alert_frequency);
  if (!st.ai_brain) st.ai_brain = { configured: false, key_hint: '', base_url: 'https://api.deepseek.com', model: 'deepseek-flash' };
  return st;
}

// ------------------------------------------------------------------ colors & themes
function clamp01(v) { v = Number(v); return isNaN(v) ? 0 : v < 0 ? 0 : v > 1 ? 1 : v; }
function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
function easeOut(v) { return 1 - (1 - v) * (1 - v); }
// ---- StarBoxVM motion helpers (MERIDIAN-style, all decorative: no state or hit-box depends on them)
function fxOutCubic(v) { v = clamp01(v); const u = 1 - v; return 1 - u * u * u; }
function fxSmooth(v) { v = clamp01(v); return v * v * (3 - 2 * v); }
function fxWave(t, period, phase) { return 0.5 - 0.5 * Math.cos(2 * Math.PI * (t / period - (phase || 0))); }
function fxFrac(v) { return v - Math.floor(v); }
function fxBurst(t, at, dur) { if (!at) return 1; return clamp01((t - at) / dur); }
function fxHash(n) { n = (n ^ 61) ^ (n >>> 16); n = (n + (n << 3)) | 0; n = n ^ (n >>> 4); n = Math.imul(n, 0x27d4eb2d); n = n ^ (n >>> 15); return (n >>> 0) / 4294967296; }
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
  slotsShip: (Array.isArray(stored.slotsShip) && stored.slotsShip.length === 4 ? stored.slotsShip.map(a => a.slice(0, 8)) : DATA.defaultShip.map(a => a.slice())).map((a, pg) => pg === 2 ? a.map((x, i) => (i === 5 && x === 'v_toggle_all_doors') ? 'v_light_amplification_toggle' : x) : a),
  slotsPlayer: Array.isArray(stored.slotsPlayer) && stored.slotsPlayer.length === 3 ? stored.slotsPlayer.slice() : DATA.defaultPlayer.slice(),
  catalogOrder: Array.isArray(stored.catalogOrder) && stored.catalogOrder.length === CATALOG.length ? stored.catalogOrder.slice() : CATALOG.map(c => c.id),
  emoteOrder: Array.isArray(stored.emoteOrder) && stored.emoteOrder.length ? stored.emoteOrder.filter(id => EMOTE_MAP[id]) : EMOTES.map(e => e[0]),
  favorites: Array.isArray(stored.favorites) ? stored.favorites.filter(id => EMOTE_MAP[id]).slice(0, 8) : [],
  followTheme: stored.followTheme !== false, themeKey: BRAND_MAP[stored.themeKey] ? stored.themeKey : 'RSI',
  playerThemeKey: BRAND_MAP[stored.playerThemeKey] ? stored.playerThemeKey : '',
  themeDrag: null, themeDropAt: 0,
  notifOn: new Set(Array.isArray(stored.notifOn) ? stored.notifOn : ['SHIP CHANGED','SHIELD LOW','SHIELD DOWN','MAJOR FAULT','MISSILE WARNING','INCOMING HIT','PROXIMITY','QUANTUM TRAVEL','SEAT','DOORS','CONTRACT ACCEPTED','CONTRACT COMPLETE']),
  pal: paletteFromBrand(BRAND_MAP.RSI),
  overlays: { theme: false, lang: false, settings: false, notifSettings: false, cust: false, update: null, squad: false },
  setTab: 0, setScroll: 0, setAt: 0, setTabAt: 0,
  fb: { sound: 1, haptic: true, level: 60, volume: 80 }, sliderDrag: null, sliderRects: {},
  custMode: 'ship', custTab: 0, custSel: null, custDrag: null, custHover: null,
  mouse: null, closeAsk: true, closeRemember: '',
  emoteDrag: null, notifExpand: false, notifAnimAt: 0, notifSettingsAt: 0,
  ringOpen: false, ringView: 'root', ringPage: 0, ringMode: 'ship', ringAt: 0, ringCloseAt: 0,
  voice: initVoiceLocal(),
  pressed: null, pressedAt: 0, lpFired: false, lpTimer: 0, down: null,
  toast: null, toastTimer: 0, failMsg: '', failAt: 0, failInfo: false, groundSpeedNoticeKey: '', disconnectGraceTimer: 0,
  seatPowerMem: {}, seatHold: null, leftPilotKey: '',
  introStart: 0, introShown: false, settledMode: 'ship', modeCand: null, modeCandAt: 0, xfadeAt: 0, xfadePrevMode: null, xfadePrevPage: 0,
  alert: { lvl: 0, target: 0, prevLvl: 0, prevFrom: 0, prevAlpha: 0, alpha: 0, at: 0 },
  lastLevel: 0, recovery: { prev: 0, until: 0 }, lastSnapAt: 0, lastNotifKey: '',
  notifs: [], nid: 1, lastSeat: null, lastHealth: null, lastShield: null, lastAnn: {},
  actionsFetchedAt: 0, linkLost: false, updateInfo: null, es: null, reconnectTimer: null,
  code: '', _authRecoveryAt: 0, _authRecovering: false,
  W: 1500, DH: 900, scale: 1, tx: 0, ty: 0, dpr: 1,
  hits: [], langRects: [], themeRects: [],
  hold: null, drag: null, lastTouchAt: 0,
  doorAnim: { target: '', at: 0 }, holdPress: null, deskFull: false,
  lastNow: 0, bootStart: 0, bootSignaled: false, bootDone: false, bootStarted: false, lastRaf: 0,
  fx: { press: {}, rowPrev: {}, rowFlash: {}, pageAt: 0, pageDir: 1, pageSlide: 0, modeSlide: 0, shield: [], shieldAt: [], hull: null, hullHitAt: 0, rippleAt: 0, paletteAt: 0,
    board: { at: 0, hold: false, doneAt: 0, progAtDone: 1, name: '', maker: '', cls: '', key: 'RSI', pendingAt: 0, pending: false, enterAt: 0, leaveAt: 0, leaveByVeh: false, fromPlayer: false, prevSeated: false, prevOnFoot: false, preVeh: false }, lastShip: { name: '', maker: '', cls: '' }, skipTitle: false, bootAt: 0,
    star: { state: 'idle', prev: 'idle', at: 0, qAt: 0, qTotal: 0, qDest: '', shieldHitAt: 0, hullHitAt: 0, boost: 0, gear: 0, prog: 0, landedAt: 0 }
  }
};

// StarBoxVM: notifications are gone — a failed action or an essential notice (new version, latest…)
// shows as a small bubble under the 星动栏, always on the topmost layer. Routine successes stay silent.
function notify(text, ok) {
  if (ok !== false) return;
  S.failMsg = String(text || '').replace(/\n/g, ' ').trim();
  S.failInfo = false;
  S.failAt = Date.now();
}
function notifyEssential(text, error) {
  if (!text || !String(text).trim()) return;
  S.failMsg = String(text).replace(/\n/g, ' ').trim();
  S.failInfo = !error;
  S.failAt = Date.now();
}

// ------------------------------------------------------------------ snapshot parser (port of Snapshot.java)
function obj(o, k) { return o && typeof o === 'object' ? o[k] : null; }
function num(o, k) { return !!o && Object.prototype.hasOwnProperty.call(o, k) && o[k] !== null && o[k] !== undefined; }
function fl(o, k, d) { const v = o ? Number(o[k]) : NaN; return isFinite(v) ? v : (d || 0); }
function str(o, k) { return o && o[k] !== undefined && o[k] !== null ? String(o[k]) : ''; }
function newSnap() {
  return {
    bridgeStatus: 'none', hz: 0, actionKeys: {}, bridgeVersion: '', actionCount: 0,
    hasFrame: false, hasVehicle: false, seatOnly: false, groundSynthetic: false, shipName: '', shipClass: '', shipMaker: '', shipType: '',
    hasShield: false, shieldLevel: 0, shieldFaces: null, hasHealth: false, health: 0,
    hasSpeed: false, speed: 0, hasAltitude: false, altitude: 0, hasRadarAlt: false, radarAlt: 0,
    vsi: 0, heading: 0, atmDensity: 0, hasHydrogen: false, hydrogenFuel: 0, hasQuantumFuel: false, quantumFuel: 0,
    hasG: false, gCurrent: 0, gMax: 0, hasBoost: false, boostReserves: 0, boostEngaged: false, boostCritical: false, boostOutput: 0,
    hasCoupled: false, coupled: false, hasCruise: false, cruise: false, gear: '', vtol: '', transform: '', hasTransform: false, isLanded: false,
    hasDoors: false, doorOpen: '', doorLock: '', hasPortLock: false, portLock: '', hasLights: false, lightsOn: false,
    hasSettings: false, setActive: {}, setEnabled: {}, nightVision: false, advHudScm: false, advHudNav: false, advHudLabels: false,
    hasQuantum: false, qState: '', spoolRatio: 0, calibRatio: 0, qDest: '', hasEta: false, eta: 0,
    masterMode: '', masterSpooled: false,
    hasPower: false, pwPwr: false, pwWpn: false, pwThr: false, pwShld: false, pwCool: false, pwQdrv: false, pwRadr: false, pwLife: false, pwGrav: false, pwEmit: false,
    annPwr: '', annWpn: '', annThr: '', annShld: '', annCool: '', annQdrv: '', annRadr: '', annProx: '', annHit: '', annMisl: '',
    hasWeapons: false, wpnReady: 0, wpnTotal: 0, wpnPowered: 0, hasDecoy: false, hasNoise: false, decoy: 0, noise: 0, wpnPreset: '',
    hasWpnSettings: false, wMagnified: false, wPrecision: false, wStaggered: false, wLagPips: false, wSinglePips: false, wFadingPips: false, wGimbalsLocked: false,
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
      s.hasVehicle = true; s.shipClass = normalizeVehicleClassWeb(str(v, 'className')); s.shipMaker = str(v, 'manufacturer'); s.shipType = str(v, 'type');
      s.shipName = normalizeVehicleNameWeb(str(v, 'name'));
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
      if (!s.hasSpeed) {
        if (num(v, 'speed')) { s.hasSpeed = true; s.speed = Math.abs(fl(v, 'speed', 0)); }
        else if (num(v, 'groundSpeed')) { s.hasSpeed = true; s.speed = Math.abs(fl(v, 'groundSpeed', 0)); }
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
          if (num(ins, 'speed')) { s.hasSpeed = true; s.speed = Math.abs(fl(ins, 'speed', 0)); }
          else if (num(ins, 'speedMps')) { s.hasSpeed = true; s.speed = Math.abs(fl(ins, 'speedMps', 0)); }
          else if (num(ins, 'speed_mps')) { s.hasSpeed = true; s.speed = Math.abs(fl(ins, 'speed_mps', 0)); }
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
      const wset = obj(ws, 'settings');
      if (wset) {
        s.hasWpnSettings = true;
        s.wMagnified = !!wset.magnifiedUi; s.wPrecision = !!wset.precisionLines; s.wStaggered = !!wset.staggeredFire;
        s.wLagPips = !!wset.useLagPips; s.wSinglePips = !!wset.useSinglePips; s.wFadingPips = !!wset.useFadingPips;
        s.wGimbalsLocked = !!wset.gimbalsLocked;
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
  if (!s) return false;
  const ap = String(s.annPwr || '').trim().toUpperCase();
  // Explicit OFF wins; NOMINAL alone is unreliable (the lamp can stay stale after the main switch
  // is thrown while every power group reads false), so once a power block exists its groups decide.
  // Speed is deliberately NOT proof of power: a ship coasting in space/atmosphere after the main
  // switch is thrown must still show the one-key start plate.
  const g = powerGroupCount(s);
  // Ground vehicles: a live group means powered even when the annunciator is the proto default
  // OFF; if only the annunciator is populated (spawned already powered), NOMINAL is authoritative.
  if (isGroundVehicleWeb(s)) {
    if (s.hasPower) {
      if (s.pwPwr) return true;
      if (ap.endsWith('_OFF')) return false;
      return g >= 1;
    }
    if (ap.indexOf('NOMINAL') >= 0) return true;
    if (ap.endsWith('_OFF')) return false;
    if (s.hasSpeed && Math.abs(Number(s.speed) || 0) > 0.5) return true;
    if (s.hasLights && s.lightsOn) return true;
    if (s.hasShield && s.shieldLevel > 0.05) return true;
    return false;
  }
  if (!s.hasPower) return false;
  // Spaceships: freshly retrieved ships spawn cold but can report a stale pwr=NOMINAL plus
  // stale powerplants/coolers/lifeSupport=true while every powered subsystem annunciator
  // (thr / wpn / shld / cool / qdrv / radr) is still OFF. Real main power lights at least one
  // of those subsystems, so the subsystem annunciators are the decisive evidence.
  if (ap === 'OFF' || ap.endsWith('_OFF')) return false;
  // After U cuts power (and again on re-seating) the game can leave pwr/subsystem lamps stale
  // NOMINAL while every actual power group is already false; all-groups-off is definitive OFF.
  if (g === 0) return false;
  let subSeen = 0, subOn = 0;
  for (const k of ['annThr','annWpn','annShld','annCool','annQdrv','annRadr']) {
    const v = String(s[k] || '').trim().toUpperCase();
    if (!v || v.includes('UNSPECIFIED')) continue;
    subSeen++; if (!v.includes('OFF')) subOn++;
  }
  if (subSeen > 0) return subOn > 0;
  // No subsystem annunciator telemetry: fall back to the pwr lamp plus power groups. A missing /
  // UNSPECIFIED lamp is common right after boarding while the game has not synced yet: only
  // clear activity (speed / quantum) proves power there, otherwise show one-key start.
  if (ap.includes('NOMINAL')) return !!s.pwPwr || !!s.pwThr || g >= 2;
  if (s.hasSpeed && Math.abs(Number(s.speed) || 0) > 0.5) return true;
  if (s.hasQuantum && s.qState && !s.qState.includes('OFF') && !s.qState.includes('IDLE')) return true;
  return false;
}
/** Pilot-seat spaceship helpers for the re-seat power recall latch. */
function pilotShipKeyWeb(s) {
  if (!s) return '';
  return (String(s.shipClass || '') + '|' + String(s.shipName || '')).trim().toLowerCase();
}
function isPilotSeatSpaceshipWeb(s) {
  if (!s || !s.hasVehicle || s.groundSynthetic || !s.hasActor || !seated(s) || isGroundVehicleWeb(s)) return false;
  const role = String(s.crewRole || '').toUpperCase(), seat = String(s.seatName || '').toLowerCase();
  if (role.includes('GUNNER') || seat.includes('turret')) return false;
  if (role.includes('PILOT') || seat.includes('pilot') || seat.includes('driver')) return true;
  return !role && !seat;
}
function shipSubOnCountWeb(s) {
  let n = 0;
  for (const k of ['annThr','annWpn','annShld','annCool','annQdrv','annRadr']) {
    const v = String(s[k] || '').trim().toUpperCase();
    if (v && !v.includes('UNSPECIFIED') && !v.includes('OFF')) n++;
  }
  return n;
}
function shipPowerSigWeb(s) {
  const an = ['annPwr','annThr','annWpn','annShld','annCool','annQdrv','annRadr'].map(k => String(s[k] || '').toUpperCase()).join(',');
  const pw = ['pwPwr','pwWpn','pwThr','pwShld','pwCool','pwQdrv','pwRadr','pwLife','pwGrav','pwEmit'].map(k => s[k] ? '1' : '0').join('');
  return an + '|' + pw;
}
/** Remember whether the pilot seat was showing one-key start when the player stepped out, and
 *  keep that plate on re-entry until telemetry proves a real power-on transition. */
function trackPilotPowerMemoryWeb(s, prev) {
  if (!s || S.preview || (s.bridgeStatus && s.bridgeStatus !== 'live')) return;
  const now = Date.now();
  const pilot = isPilotSeatSpaceshipWeb(s);
  const key = pilot ? pilotShipKeyWeb(s) : '';
  const prevPilot = !!(prev && isPilotSeatSpaceshipWeb(prev));
  const prevKey = prevPilot ? pilotShipKeyWeb(prev) : '';
  if (pilot) {
    const curOn = powerOn(s), sig = shipPowerSigWeb(s);
    if ((!prevPilot || key !== prevKey) && key) {
      const mem = S.seatPowerMem[key];
      const returning = key === S.leftPilotKey || (prev && (!prevPilot || key !== prevKey));
      if (returning && mem && mem.off) {
        S.seatHold = { key, entrySig: sig, entrySub: shipSubOnCountWeb(s), since: now, userAt: 0, candAt: 0 };
      }
    }
    const h = S.seatHold && S.seatHold.key === key ? S.seatHold : null;
    if (h) {
      if (curOn) {
        const userClear = h.userAt > 0 && now - h.userAt > 350;
        const transClear = now - h.since > 800 && sig !== h.entrySig && shipSubOnCountWeb(s) >= h.entrySub;
        if (userClear || transClear) {
          if (!h.candAt) h.candAt = now;
          if (now - h.candAt > 350) { S.seatHold = null; S.leftPilotKey = ''; }
        } else h.candAt = 0;
      } else h.candAt = 0;
    } else {
      S.seatPowerMem[key] = { off: !curOn, sig, at: now };
    }
    if (key === S.leftPilotKey) S.leftPilotKey = '';
  } else {
    if (prevPilot && prevKey) S.leftPilotKey = prevKey;
    if (S.seatHold && (!pilot || key !== S.seatHold.key)) S.seatHold = null;
  }
}
function seatPowerHeldWeb(s) {
  return !!(s && S.seatHold && S.seatHold.key === pilotShipKeyWeb(s) && isPilotSeatSpaceshipWeb(s));
}
/** The speed panel becomes the one-key start plate whenever main power is off — spaceships and
 *  ground vehicles alike, including seat-only ground vehicles with no power block yet. */
function bottomShowsStartWeb(s) {
  if (!s) return false;
  if (seatPowerHeldWeb(s)) return true;
  if (groundSimActiveWeb) {
    if (!powerOn(s)) return true;
    const bt = (S.fx && S.fx.bootAt) || 0;
    return bt > 0 && Date.now() - bt < 1300;
  }
  return !powerOn(s);
}
function speedMoving(s) { return !!(s && s.hasSpeed && Math.abs(Number(s.speed) || 0) > 1.5); }
function shieldBroken(s) {
  if (!s.hasShield || !s.shieldFaces || !s.shieldFaces.length) return false;
  return s.shieldFaces.every(f => f <= 0.001);
}
function onFoot(s) { return !!(s && (s.locomotion.includes('ON_FOOT') || s.locomotion.includes('EVA'))); }
function seated(s) { return !!(s && s.locomotion.includes('SEATED')); }
function shieldAvgWeb(s) {
  if (s.shieldFaces && s.shieldFaces.length) {
    let sum = 0; for (const v of s.shieldFaces) sum += clamp01(Number(v) || 0);
    return sum / s.shieldFaces.length;
  }
  return clamp01(Number(s.shieldLevel) || 0);
}
function trackShieldRecoveryWeb(s, now) {
  if (!s || !s.hasShield) { S._shieldPrev = undefined; S.shieldRecoverUntil = 0; return; }
  const cur = shieldAvgWeb(s);
  if (S._shieldPrev !== undefined && cur > S._shieldPrev + 0.0005) S.shieldRecoverUntil = now + 700;
  else if (S._shieldPrev !== undefined && cur < S._shieldPrev - 0.002) S.shieldRecoverUntil = 0;
  S._shieldPrev = cur;
}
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
    // 护盾正在恢复（数值持续上升）时不再持续低盾/破盾告警；恢复停止后再按当前值判定
    if (s.hasShield && Date.now() >= (S.shieldRecoverUntil || 0)) {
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
    // Desktop EXE is loaded from its embedded virtual host; the bridge always runs on localhost.
    if (DESKTOP) b = '127.0.0.1:8787';
    else if (location.protocol === 'http:' || location.protocol === 'https:') b = location.host;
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
// ------------------------------------------------------------------ voice bridge API (single StarBoxV bridge)
function voicePost(path, body, timeoutMs) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => { try { ctl.abort(); } catch (_) {} }, timeoutMs || 16000) : 0;
  const opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) };
  if (ctl) opts.signal = ctl.signal;
  return baseFetch(path, opts).finally(() => { if (timer) clearTimeout(timer); });
}
function voiceMergeState(res) {
  if (!res || !res.settings) return;
  const v = S.voice;
  if (res.bridge) v.bridge = res.bridge;
  if (res.engine) v.engine = res.engine;
  const st = voiceNormalizeSettings(voiceClone(res.settings) || res.settings);
  v.bridgeSettings = st;
  if (!v.localPending) {
    v.settings = voiceClone(st) || st;
    v.source = 'bridge';
  } else {
    // 本机还有未同步的预览设置：只刷新语音目录 / 离线可用性，保留用户编辑值
    const cur = v.settings;
    cur.voices = st.voices;
    cur.fx_options = st.fx_options;
    cur.presets = st.presets;
    if (!v.aiDraft) cur.ai_brain = Object.assign({}, st.ai_brain);
    voiceNormalizeSettings(cur);
  }
}
function voiceLocalApply(patch) {
  const v = S.voice, st = v.settings;
  if (!v.pending) v.pending = { settings: {}, alerts: {}, preset: null, ai: false };
  for (const k of ['mute', 'volume', 'voice_rate', 'voice_fx', 'voice_id', 'sfx_enabled', 'alert_frequency', 'cooldown_seconds', 'shield_critical_pct', 'hydrogen_fuel_low_pct', 'quantum_fuel_low_pct', 'thirst_low_pct', 'hunger_low_pct', 'countermeasure_low_count']) {
    if (patch && patch[k] !== undefined) {
      st[k] = patch[k];
      if (k !== 'sfx_enabled') v.pending.settings[k] = patch[k];
    }
  }
  if (patch && patch.language) {
    const lang = String(patch.language).toLowerCase().startsWith('en') ? 'en' : 'zh';
    st.language = lang; st.lang_label = lang === 'en' ? 'English' : '中文';
    v.pending.settings.language = lang;
    if (!patch.voice_id) {
      const cur = (st.voices || VOICE_CATALOG_DEFAULT).find(x => x.id === st.voice_id);
      if (!cur || (cur.lang || 'zh') !== lang) {
        const def = lang === 'en' ? 'edge_tts|en-US-AriaNeural' : 'edge_tts|zh-CN-XiaoyiNeural';
        st.voice_id = def; v.pending.settings.voice_id = def;
        const dv = (st.voices || VOICE_CATALOG_DEFAULT).find(x => x.id === def);
        if (dv) { st.engine = dv.engine || 'edge_tts'; st.voice_name = dv.voice_name || 'zh-CN-XiaoyiNeural'; v.pending.settings.engine = st.engine; v.pending.settings.voice_name = st.voice_name; }
      }
    }
  }
  if (patch && patch.preset) {
    st.preset = patch.preset;
    v.pending.preset = patch.preset;
    const pr = (st.presets || VOICE_PRESETS_DEFAULT).find(x => x.id === patch.preset);
    if (pr) { st.preset_label = pr.label; st.voice_rate = pr.rate; }
  }
  voiceNormalizeSettings(st);
  v.localPending = true; v.source = 'local';
  saveVoiceStore();
}
function voiceLocalAlert(key, val) {
  const v = S.voice, st = v.settings;
  if (!v.pending) v.pending = { settings: {}, alerts: {}, preset: null, ai: false };
  if (!v.pending.alerts) v.pending.alerts = {};
  st.alerts[key] = !!val;
  st.alerts_meta.forEach(m => { if (m.key === key) m.enabled = !!val; });
  v.pending.alerts[key] = !!val;
  v.localPending = true;
  saveVoiceStore();
}
function voiceIsLocalMode() { return S.preview || !S.connected || !S.token; }
function voiceEnabledCount(st) {
  st = st || S.voice.settings;
  let n = 0, total = 0;
  (st.alerts_meta || []).forEach(m => { total++; if (st.alerts && st.alerts[m.key]) n++; });
  return { on: n, total: total || 14 };
}
function voiceApplySettings(patch, opt) {
  opt = opt || {};
  const v = S.voice;
  if (voiceIsLocalMode()) {
    voiceLocalApply(patch);
    if (!opt.silent) notify(S.preview ? T('已保存本机设置 · 连接桥接后同步') : T('已保存本机设置'), true);
    return Promise.resolve({ ok: true, local: true });
  }
  // 云端（电脑）模式：先落本地再走单桥接，失败则留在本机 pending 等下次同步
  voiceLocalApply(patch);
  v.applying++;
  return voicePost('/api/voice/settings', patch, 16000).then(res => {
    if (!res || res.ok === false) throw new Error((res && res.error) || T('桥接拒绝'));
    v.localPending = false; v.pending = null; v.source = 'bridge';
    voiceMergeState(res);
    saveVoiceStore();
    if (!opt.silent) notify(res.message || T('语音设置已应用'), true);
    return res;
  }).catch(err => {
    if (!opt.silent) notify(T('语音引擎暂不可用，已暂存本机') + ' · ' + (err.message || ''), false);
    return { ok: false, local: true, error: err.message || String(err) };
  }).finally(() => { v.applying = Math.max(0, v.applying - 1); });
}
function voiceApplyAlert(key, val, opt) {
  opt = opt || {};
  const v = S.voice;
  if (voiceIsLocalMode()) {
    voiceLocalAlert(key, val);
    if (!opt.silent) notify(T('已保存本机设置 · 连接桥接后同步'), true);
    return Promise.resolve({ ok: true, local: true });
  }
  voiceLocalAlert(key, val);
  v.applying++;
  return voicePost('/api/voice/toggle', { key, value: !!val }, 12000).then(res => {
    if (!res || res.ok === false) throw new Error((res && res.error) || T('桥接拒绝'));
    v.localPending = false; v.pending = null; v.source = 'bridge';
    voiceMergeState(res);
    saveVoiceStore();
    if (!opt.silent && res.message) notify(res.message, true);
    return res;
  }).catch(err => {
    if (!opt.silent) notify(T('语音引擎暂不可用，已暂存本机') + ' · ' + (err.message || ''), false);
    return { ok: false, local: true, error: err.message || String(err) };
  }).finally(() => { v.applying = Math.max(0, v.applying - 1); });
}
function voiceApplyPreset(id, opt) {
  opt = opt || {};
  const v = S.voice;
  if (voiceIsLocalMode()) {
    voiceLocalApply({ preset: id });
    if (!opt.silent) notify(T('已保存本机设置 · 连接桥接后同步'), true);
    return Promise.resolve({ ok: true, local: true });
  }
  voiceLocalApply({ preset: id });
  v.applying++;
  return voicePost('/api/voice/preset', { preset: id }, 14000).then(res => {
    if (!res || res.ok === false) throw new Error((res && res.error) || T('桥接拒绝'));
    v.localPending = false; v.pending = null; v.source = 'bridge';
    voiceMergeState(res);
    saveVoiceStore();
    if (!opt.silent) notify(res.message || T('说话预设已应用'), true);
    return res;
  }).catch(err => {
    if (!opt.silent) notify(T('语音引擎暂不可用，已暂存本机') + ' · ' + (err.message || ''), false);
    return { ok: false, local: true, error: err.message || String(err) };
  }).finally(() => { v.applying = Math.max(0, v.applying - 1); });
}
function voiceTestSpeak(text) {
  const v = S.voice;
  if (voiceIsLocalMode()) {
    notify(S.preview ? T('预览模式 · 设置已保存在本机，连接桥接后在电脑端试听') : T('尚未连接桥接'), true);
    return Promise.resolve({ ok: false, local: true });
  }
  if (v.settings.mute) { notify(T('播报总开关已关闭，先开启再试听'), false); return Promise.resolve({ ok: false }); }
  notify(T('正在电脑端试听当前音色…'), true);
  return voicePost('/api/voice/test', { text: text || '机长您好，星盒语音播报链路正常，祝您飞行顺利。' }, 20000).then(res => {
    if (!res || res.ok === false) throw new Error((res && res.error) || T('试听失败'));
    voiceMergeState(res);
    notify(res.message || T('试听已发送'), res.speak_ok !== false);
    return res;
  }).catch(err => { notify(T('试听失败') + ' · ' + (err.message || ''), false); return { ok: false, error: err.message }; });
}
function voiceAutoland() {
  const eng = S.voice.engine || {}, tel = eng.telemetry || {}, al = tel.auto_landing || {};
  if (voiceIsLocalMode()) { notify(S.preview ? T('预览模式无法启动辅助降落') : T('尚未连接桥接'), false); return; }
  const action = al.active ? 'cancel' : 'start';
  notify(action === 'cancel' ? T('正在取消辅助降落…') : T('正在启动辅助降落…'), true);
  voicePost('/api/voice/autoland', { action }, 14000).then(res => {
    if (!res || res.ok === false) throw new Error((res && res.error) || T('操作失败'));
    voiceMergeState(res);
    notify(res.message || (action === 'cancel' ? T('已取消辅助降落') : T('辅助降落已启动')), true);
  }).catch(err => notify(T('辅助降落失败') + ' · ' + (err.message || ''), false));
}
function voiceRestartEngine() {
  if (voiceIsLocalMode()) { notify(S.preview ? T('预览模式无需重连') : T('尚未连接桥接'), true); return; }
  notify(T('正在重连语音引擎…'), true);
  voicePost('/api/voice/restart', {}, 24000).then(res => {
    if (!res || res.ok === false) throw new Error((res && res.error) || T('重连失败'));
    voiceMergeState(res); notify(T('语音引擎已重连'), true);
  }).catch(err => notify(T('重连失败') + ' · ' + (err.message || ''), false));
}
function voiceSyncPending() {
  const v = S.voice;
  if (!v || !v.localPending || v.syncing || S.preview || !S.connected || !S.token) return Promise.resolve(false);
  v.syncing = true;
  const pend = v.pending || {};
  const steps = [];
  const s = pend.settings || {};
  if (Object.keys(s).length) steps.push(voicePost('/api/voice/settings', s, 16000));
  if (pend.preset) steps.push(voicePost('/api/voice/preset', { preset: pend.preset }, 16000));
  const alerts = pend.alerts || {};
  Object.keys(alerts).forEach(k => steps.push(voicePost('/api/voice/toggle', { key: k, value: !!alerts[k] }, 12000)));
  if (v.aiDraft && (v.aiDraft.api_key !== undefined || v.aiDraft.clear || v.aiDraft.base_url !== undefined || v.aiDraft.model !== undefined)) {
    const body = Object.assign({}, v.aiDraft, { test: false });
    steps.push(voicePost('/api/voice/ai', body, 22000));
  }
  const run = steps.reduce((p, fn) => p.then(() => fn), Promise.resolve());
  return run.then(() => {
    v.localPending = false; v.pending = null; v.aiDraft = null; v.syncing = false;
    saveVoiceStore();
    notify(T('已将预览模式设置同步到电脑桥接'), true);
    return refreshVoiceState(true, true);
  }).catch(err => {
    v.syncing = false;
    notify(T('同步语音设置失败') + ' · ' + (err.message || ''), false);
    return false;
  });
}
function refreshVoiceState(force, skipSync) {
  const v = S.voice;
  if (S.preview || !S.token) return Promise.resolve(null);
  if ((v.fetching && !force) || v.applying > 0 || v.syncing) return Promise.resolve(null);
  v.fetching = true;
  return baseFetch('/api/voice/state', { method: 'GET' }).then(res => {
    v.fetching = false; v.lastFetch = Date.now();
    if (!res) return null;
    const st = res.settings;
    if (v.localPending && !skipSync && !v.syncing) {
      voiceMergeState(res);
      voiceSyncPending();
      return res;
    }
    voiceMergeState(res);
    return res;
  }).catch(err => {
    v.fetching = false;
    v.engine = Object.assign({}, v.engine, { ready: false, error: err.message || String(err) });
    return null;
  });
}
function handleDisconnect(reason) {
  if (S.es) { try { S.es.close(); } catch (_) {} S.es = null; }
  clearTimeout(S.reconnectTimer);
  // A brief SSE hiccup while telemetry is live must not flash the waiting/disconnected page;
  // retry almost immediately and only show the disconnected screen after 1.2 s of no frames.
  if (S.connected && !S.preview) {
    clearTimeout(S.disconnectGraceTimer);
    S.disconnectGraceTimer = setTimeout(() => {
      if (Date.now() - (S.lastSnapAt || 0) < 1200) return;
      doDisconnect(reason);
    }, 1200);
    S.reconnectTimer = setTimeout(connectStream, 250);
    return;
  }
  doDisconnect(reason);
}
function doDisconnect(reason) {
  S.connected = false; S.linkLost = S.everConnected; S.status = 'offline';
  if (S.es) { try { S.es.close(); } catch (_) {} S.es = null; }
  if (!S.preview) {
    S.mode = 'ship';
    const b = S.fx.board;
    b.at = 0; b.hold = false; b.doneAt = 0; b.pending = false; b.enterAt = 0; b.leaveAt = 0; b.leaveByVeh = false; b.fromPlayer = false;
    b.prevSeated = true; b.prevOnFoot = false; b.preVeh = true; b.pendingAt = 0;
  }
  clearTimeout(S.reconnectTimer);
  S.reconnectTimer = setTimeout(connectStream, 2000);
}
function handlePayloadData(data) {
  S.lastStreamAt = Date.now();
  let payload; try { payload = JSON.parse(data); } catch (_) { return; }
  // SSE `event: status` (and the very first message on connect) carries only {now, status} with NO
  // frame. It is a link-health heartbeat: it must NEVER replace S.snap or feed the seat / boarding
  // state machine. Treating it as a snapshot made "actor & vehicle missing" → leaving WAITING page →
  // next real frame "seated appeared" → ENTERING → boarding card → ship page → heartbeat → … loop.
  if (!obj(payload, 'frame')) {
    const st = obj(payload, 'status');
    if (st) {
      const stt = str(st, 'status') || S.status;
      S.liveStatus = stt;
      if (S.snap) S.snap.bridgeStatus = stt;
      if (stt !== 'live' || S.connected) S.status = stt;
      S.statusAt = Date.now();
    }
    return;
  }
  const snap = parseSnapshot(payload);
  const wasConnected = S.connected;
  const prevSnap = S.snap;
  const seatedNowSnap = snap.hasActor && seated(snap);
  // Seat-only fallback for ground vehicles (e.g. RSI Ursa) whose vehicle.state frame is missing
  // until powered on: actor.seated still routes into 载具模式 with a generic ground-vehicle panel.
  snap.seatOnly = !S.preview && snap.bridgeStatus === 'live' && !snap.hasVehicle && seatedNowSnap;
  // Backfill identity from the seat label so the star bar / theme / panel know the real ground
  // vehicle name and manufacturer even while vehicle.state is still absent.
  applySeatIdentityWeb(snap);
  prepareGroundSnapWeb(snap);
  if (lightsOptWeb.active) {
    if (Date.now() - lightsOptWeb.at > 2500) lightsOptWeb.active = false;
    else if (snap.hasLights && snap.lightsOn === lightsOptWeb.val) lightsOptWeb.active = false;
    else { snap.hasLights = true; snap.lightsOn = lightsOptWeb.val; }
  }
  if (doorOptWeb.active) {
    const realLk = snap.hasDoors ? String(snap.doorLock || '').toUpperCase() : '';
    if (Date.now() - doorOptWeb.at > 2500) doorOptWeb.active = false;
    else if (snap.hasDoors && (!doorOptWeb.lock || realLk.includes(doorOptWeb.lock))) doorOptWeb.active = false;
    else {
      snap.hasDoors = true;
      if (doorOptWeb.lock) snap.doorLock = doorOptWeb.lock;
      if (doorOptWeb.open) snap.doorOpen = doorOptWeb.open;
    }
  }
  // 17.0.0 final: 端口全锁/全解/切换 are ship hull docking-port actions — they keep their own
  // optimistic state and never touch the interior door lock (全部上锁 / 全部解锁) indicators.
  {
    const shipKey = String(snap.shipClass || '') + '|' + String(snap.shipName || '') + '|' + String(snap.shipType || '');
    if (portOptWeb.lock && portOptWeb.shipKey !== shipKey) { portOptWeb.lock = ''; portOptWeb.shipKey = ''; }
    if (portOptWeb.lock && !isGroundVehicleWeb(snap)) { snap.hasPortLock = true; snap.portLock = portOptWeb.lock; }
  }
  clearTimeout(S.disconnectGraceTimer);
  S.snap = snap; S.lastSnapAt = Date.now(); S.lastStreamAt = S.lastSnapAt; S.connected = true; S.linkLost = false; S.status = snap.bridgeStatus || 'live'; S.liveStatus = S.status; S.statusAt = Date.now();
  trackStarBarWeb(prevSnap, snap);
  trackPilotPowerMemoryWeb(snap, prevSnap);
  if (!S.everConnected || !wasConnected) {
    S.everConnected = true;
    if (!S.introShown) { S.introStart = Date.now(); S.introShown = true; }
    refreshVoiceState(true);
  }
  // 17.0.0 boarding flow — 1:1 port of Android CockpitView.trackSeat():
  //   * ONLY a real on-foot / player-scene entry (enterFromPlayer) replays WAITING → 2.5 s boarding
  //     card. Switching seats inside a vehicle, respawns, telemetry blips or heartbeats never do.
  //   * only `live` frames drive it (a non-live status resets the clocks like Android).
  if (!S.preview) {
    const b = S.fx.board, tn = Date.now(), live = snap.bridgeStatus === 'live';
    if (!live) {
      b.leaveAt = 0; b.leaveByVeh = false; b.enterAt = 0; b.pending = false; b.fromPlayer = false;
      cancelBoardWeb();
    } else {
      if (snap.hasVehicle && snap.shipName) S.fx.lastShip = { name: snap.shipName, maker: snap.shipMaker || '', cls: snap.shipClass || '', at: Date.now() };
      const booted = S.introShown && tn - S.introStart > 3800 && !!prevSnap;
      const seatedNow = snap.hasActor && seated(snap);
      const wasSeated = !!(prevSnap && prevSnap.hasActor && seated(prevSnap));
      let enterEv = false, leaveEv = false;
      for (const e of (snap.events || [])) { const es = String(e); if (es.includes('ENTER_SEAT')) enterEv = true; if (es.includes('LEAVE_SEAT')) leaveEv = true; }
      const realVeh = !!snap.hasVehicle && !snap.groundSynthetic;
      const hadVeh = !!(prevSnap && prevSnap.hasVehicle && !prevSnap.groundSynthetic);
      const anyVeh = !!snap.hasVehicle;
      const hadAnyVeh = !!(prevSnap && prevSnap.hasVehicle);
      const prevOnFoot = !!(prevSnap && prevSnap.hasActor && onFoot(prevSnap));
      const wasPlayerScene = S.mode === 'player' || S.modeCand === 'player';
      const enteringNow = enterEv || (seatedNow && !wasSeated);
      // From on-foot (or straight out of the player cockpit scene) counts as boarding; switching
      // seats inside a vehicle does NOT replay the animation.
      const fromPlayer = live && booted && (enteringNow || (realVeh && !hadVeh)) && (wasPlayerScene || prevOnFoot);
      if (enteringNow) {
        if (!b.enterAt) b.enterAt = tn;
        b.leaveAt = 0; b.leaveByVeh = false;
        if (fromPlayer) b.fromPlayer = true;
      } else if (fromPlayer && !b.hold && !boardActiveWeb(tn)) {
        b.enterAt = tn; b.fromPlayer = true;
      }
      const leavingNow = leaveEv
        || (b.leaveAt === 0 && wasSeated && !seatedNow && !b.fromPlayer)
        // The game can drop vehicle.state the instant the player clicks "leave seat" while
        // actor.locomotion still reads SEATED for another beat — treat that lost vehicle info as the
        // exit signal right away (ground synthetic snapshots count too).
        || (b.leaveAt === 0 && ((hadAnyVeh && !anyVeh) || (hadVeh && snap.groundSynthetic)) && !b.fromPlayer);
      if (leavingNow) {
        const byLossOnly = !leaveEv && !(wasSeated && !seatedNow);
        if (b.leaveAt === 0) { b.leaveAt = tn; b.leaveByVeh = byLossOnly; }
        else if (leaveEv) b.leaveByVeh = false;
        b.enterAt = 0; b.pending = false; b.fromPlayer = false;
        cancelBoardWeb(); // leaving cancels any boarding card
      }
      if (realVeh) {
        if (b.leaveAt === 0) {
          // vehicle identified while boarding from on-foot: hold the WAITING beat, then the clock
          // starts the 2.5 s boarding animation with this vehicle's real name / theme.
          if (b.fromPlayer && !b.hold && !boardActiveWeb(tn)) {
            if (!b.enterAt) b.enterAt = tn;
            b.pending = true;
          } else b.pending = false;
        }
        if (b.leaveAt > 0 && tn - b.leaveAt > EXIT_STALE_MS_WEB) { b.leaveAt = 0; b.leaveByVeh = false; }
      } else {
        // still seated / no vehicle frame yet: wait on the WAITING page while the vehicle is identified
        if (b.fromPlayer && b.enterAt > 0 && tn - b.enterAt < ENTER_BOARD_MAX_MS) b.pending = true;
        else if (b.pending && !b.fromPlayer) b.pending = false;
        if (b.leaveAt > 0 && tn - b.leaveAt > EXIT_STALE_MS_WEB) { b.leaveAt = 0; b.leaveByVeh = false; }
        if (b.enterAt > 0 && tn - b.enterAt > ENTER_BOARD_MAX_MS) { b.enterAt = 0; b.pending = false; b.fromPlayer = false; }
      }
      b.prevSeated = seatedNow; b.prevOnFoot = prevOnFoot; b.preVeh = realVeh; b.preAnyVeh = anyVeh;
    }
  }
  if (!S.preview) {
    const b = S.fx.board;
    let want = S.mode;
    if (!b.pending && !b.hold && !b.leaveAt) {
      if (onFoot(snap) && !seated(snap)) want = 'player';
      else if (snap.hasVehicle || seated(snap)) want = 'ship';
    }
    if (snap.hasActor && want !== S.mode) {
      if (S.modeCand !== want) { S.modeCand = want; S.modeCandAt = Date.now(); }
      else if (Date.now() - S.modeCandAt > 320) { switchMode(want); S.modeCand = null; }
    } else S.modeCand = null;
  }
  tickBoardClock(Date.now());
  // Ground speed telemetry is unreliable: show one bubble per driver-seat entry.
  {
    const gndNow = !S.preview && S.connected && snap && snap.hasVehicle && S.mode === 'ship' && isGroundVehicleWeb(snap) && !(S.fx.board && S.fx.board.leaveAt);
    if (gndNow) {
      const gk = (String(snap.shipClass || '') + '|' + String(snap.shipName || '') + '|' + String(snap.seatName || '')).trim().toLowerCase();
      if (gk && S.groundSpeedNoticeKey !== gk) { S.groundSpeedNoticeKey = gk; notify(T('地面载具暂无速度数据'), false); }
    } else if (S.mode !== 'ship' || (S.fx.board && S.fx.board.leaveAt)) S.groundSpeedNoticeKey = '';
  }
  if (snap.actionKeys && Object.keys(snap.actionKeys).length && !S.actions.size) {
    S.actions = new Set(Object.values(snap.actionKeys));
  }
  if (!wasConnected) refreshActions(false);
  applyCurrentTheme(false);
}

// ------------------------------------------------------------------ 星动栏 Star Bar state (replaces notifications)
/** ATLS / ATLAS / HM6 stay on the standard layout (excluded from the dedicated ground-vehicle layout). */
function isExcludedAtlasWeb(s) {
  if (!s) return false;
  const k = ((s.shipClass || '') + ' ' + (s.shipName || '') + ' ' + (s.shipMaker || '')).toLowerCase();
  return k.includes('atls') || k.includes('atlas') || k.includes('hm6')
    || k.includes('ballista') || k.includes('centurion') || k.includes('spartan')
    || k.includes('弩炮') || k.includes('百夫长') || k.includes('斯巴达');
}
/** 17.0.0 载具模式: every registered ground vehicle (wheeled / tracked / gravlev / boat) shares
 *  the 载具 layout. Canonical list from the Star Citizen vehicle API; checked before shipType so
 *  a stale VEHICLE_TYPE_SPACESHIP can never turn RSI Ursa / Cyclone / Lynx into a spaceship. */
const GROUND_VEHICLE_RE = /(?:^|[^a-z0-9])(argo_csv(?:_cargo)?|csv-sm|grin_(?:mdc|mtc|ptv|roc(?:_ds)?|stv|utv)|greycat|hoverquad|cnou_hoverquad|drak_(?:dragonfly|mule)|drake\s+(?:dragonfly|mule)|mrai_pulse(?:_lx)?|orig_x1(?:_force|_velocity)?|rsi_(?:lynx|ursa(?:_rover(?:_emerald)?|_medivac(?:_stealth)?)?)|tmbl_(?:cyclone(?:_.*)?|nova|storm(?:_aa)?)|tumbril|cyclone|xian_nox(?:_kue|_collector_mod)?|aopoa\s+nox|ursa|lynx|mule|dragonfly|nox(?:\s+kue)?|pulse(?:\s+lx)?|x1(?:\s+(?:force|velocity))?|hoverquad|ptv|stv|utv|roc(?:-ds)?|mfc|nova|storm(?:\s+aa)?|熊车|大熊座|山猫|骡子|蜻蜓|悬浮摩托|悬浮车|旋风|新星坦克|风暴坦克|灰猫|越野车|漫游车|地面载具|引力车)(?![a-z0-9])/i;
const GROUND_EXCLUDED_RE = /(?:^|[^a-z0-9])(?:atls|atlas|hm6|ballista|centurion|spartan|弩炮|百夫长|斯巴达|机甲)(?![a-z0-9])/i; // 注意：不用正则后行断言（lookbehind）：iPadOS/Safari < 16.4 解析阶段直接 SyntaxError，整份脚本失效只剩蓝底（iPad 蓝屏根因）
function isGroundVehicleWeb(s) {
  if (!s || isExcludedAtlasWeb(s)) return false;
  // Seat-only fallback (no vehicle.state yet) is a ground vehicle ONLY when the seat label names
  // a registered ground vehicle. A spaceship seat such as RSI_Galaxy_Pilot must stay a ship and
  // wait for its real vehicle.state frame instead of showing the wrong ground-vehicle panel.
  if (s.seatOnly) {
    const sc = String(s.shipClass || '') + ' ' + String(s.shipName || '');
    if (sc.trim() && GROUND_VEHICLE_RE.test(sc) && !GROUND_EXCLUDED_RE.test(sc)) return true;
    const id = seatLabelIdentityWeb(s.seatName);
    if (!id) return false;
    const ic = id.maker + ' ' + id.cls + ' ' + id.name;
    return GROUND_VEHICLE_RE.test(ic) && !GROUND_EXCLUDED_RE.test(ic);
  }
  if (!s.hasVehicle) return false;
  const cn = String(s.shipClass || '') + ' ' + String(s.shipName || '');
  if (GROUND_VEHICLE_RE.test(cn) && !GROUND_EXCLUDED_RE.test(cn)) return true;
  const t = String(s.shipType || '').toLowerCase();
  // Telemetry shipType uses protobuf enum names such as VEHICLE_TYPE_SPACESHIP — never match the
  // generic "vehicle" word here or every spaceship turns into a ground vehicle.
  if (t.includes('spaceship')) return false;
  return t.includes('ground') || t.includes('gravlev') || t.includes('boat') || t.includes('wheel') || t.includes('rover') || t.includes('hover');
}
function starTouchingDownWeb(s) {
  if (!s || !s.hasVehicle || isGroundVehicleWeb(s)) return false;
  if (s.isLanded) return true;
  const g = String(s.gear || '').toUpperCase();
  const gearOut = g.includes('DEPLOYED') || g.includes('DEPLOYING');
  return gearOut && s.hasRadarAlt && s.radarAlt >= -0.5 && s.radarAlt <= 0.5;
}
/** Landing card rests 3 s after touchdown (0 m), then returns to the default card. */
function tickStarLandingWeb(t) {
  const F = S.fx.star, s = S.preview ? S._demo : S.snap;
  const live = S.preview || S.connected;
  if (!live || !starTouchingDownWeb(s)) { F.landedAt = 0; return; }
  if (!F.landedAt) F.landedAt = t;
  if (F.state === 'landing' && t - F.landedAt >= 3000) { F.prev = 'landing'; F.state = 'maker'; F.at = t; }
}
function starLandingActiveWeb(s) {
  if (!s || !s.hasVehicle || isGroundVehicleWeb(s)) return false;
  // Stay in landing state once landed; also handle radarAltitude sentinel (hasRadarAlt=false) by
  // entering landing state whenever the gear is down, instead of falling back to the default card.
  if (s.isLanded) return true;
  const g = String(s.gear || '').toUpperCase();
  const gearOut = g.includes('DEPLOYED') || g.includes('DEPLOYING');
  if (!gearOut) return false;
  if (!s.hasRadarAlt) return true;
  return s.radarAlt >= 0 && s.radarAlt < 450;
}
function trackStarBarWeb(prev, s) {
  const F = S.fx.star, tn = Date.now();
  if (prev && s && s.hasFrame && s.bridgeStatus === 'live') {
    if (prev.hasHealth && s.hasHealth && s.health < prev.health - 0.0005) F.hullHitAt = tn;
    if (prev.hasShield && s.hasShield) {
      let drop = s.shieldLevel < prev.shieldLevel - 0.002;
      if (!drop && prev.shieldFaces && s.shieldFaces && prev.shieldFaces.length === s.shieldFaces.length) {
        for (let i = 0; i < s.shieldFaces.length; i++) if (s.shieldFaces[i] < prev.shieldFaces[i] - 0.004) { drop = true; break; }
      }
      if (drop) F.shieldHitAt = tn;
    }
  }
  let qJump = false;
  if (s && s.hasQuantum) {
    const qs = String(s.qState || '').toUpperCase(), destOk = !!(s.qDest && s.qDest.trim());
    // Every enum starts with QUANTUM_TRAVEL_STATE_; match only the real traveling suffix.
    const qTravel = qs.endsWith('TRAVELING') || qs === 'TRAVEL';
    const qLegacyJump = qs.endsWith('JUMP') || qs.endsWith('JUMPING') || qs === 'JUMP';
    const qIdleLike = qs.includes('SPOOL') || qs.includes('CALIB') || qs.includes('IDLE') || qs.includes('ALIGN') || qs.includes('OFF') || qs.includes('COOLDOWN');
    const etaOk = s.hasEta && s.eta > 0.5 && destOk && !qIdleLike && (!qs || qTravel);
    qJump = qTravel || qLegacyJump || etaOk;
    if (qJump) {
      const d = String(s.qDest || '').trim();
      if (!F.qAt || d !== F.qDest) { F.qAt = tn; F.qDest = d; F.qTotal = (s.hasEta && s.eta > 0) ? s.eta : 0; }
      if (s.hasEta && s.eta > F.qTotal) F.qTotal = s.eta;
    } else { F.qAt = 0; F.qDest = ''; F.qTotal = 0; }
  } else { F.qAt = 0; F.qDest = ''; F.qTotal = 0; }
  if (starTouchingDownWeb(s)) { if (!F.landedAt) F.landedAt = tn; }
  else F.landedAt = 0;
  const landedDone = !!(F.landedAt && tn - F.landedAt >= 3000);
  let target = 'idle';
  if (s && (S.connected || S.preview)) {
    if (effectiveMode() === 'player') target = 'player';
    else if (effectiveMode() === 'ship') {
      const misl = String(s.annMisl || '');
      if (s.hasVehicle && (misl.includes('MAJOR') || misl.includes('MINOR'))) target = 'missile';
      else if (qJump) target = 'quantum';
      else if (starLandingActiveWeb(s) && !landedDone) target = 'landing';
      else if (s.hasVehicle && s.hasBoost && s.boostEngaged && s.boostReserves > 0.001) target = 'boost';
      else if (s.hasVehicle || s.seatOnly) target = 'maker';
    }
  }
  if (target !== F.state) { F.prev = F.state; F.state = target; F.at = tn; }
}
// 17.0.6 修复：桥接重建运行时后设备令牌可能已更换（旧令牌 401）。
// 如果本机/手机还保存着 6 位配对码，自动重新换取新令牌并重连，而不是卡在「无法连接桥接」。
async function recoverLinkAuth() {
  if (S._authRecovering) return false;
  const code = String(S.code || '').trim();
  if (!/^\d{6}$/.test(code)) return false;
  const now = Date.now();
  if (now - S._authRecoveryAt < 3500) return false;
  S._authRecoveryAt = now;
  S._authRecovering = true;
  try {
    const base = linkBase(S.host || getBase());
    const pr = await fetchLink(base + '/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) }, 7000);
    if (!pr.ok) return false;
    let pj = {};
    try { pj = await pr.json(); } catch (_) {}
    const nt = String((pj && pj.token) || '').trim();
    if (!nt) return false;
    S.token = nt;
    try { localStorage.setItem('scmfd.token', nt); } catch (_) {}
    return true;
  } catch (_) { return false; }
  finally { S._authRecovering = false; }
}
function connectStream() {
  if (S.es) { try { S.es.close(); } catch (_) {} S.es = null; }
  if (!S.token) { S.connected = false; S.status = 'need_pair'; return; }
  let es;
  try { es = new EventSource(getBase() + '/events?token=' + encodeURIComponent(S.token)); }
  catch (e) { handleDisconnect('eventsource'); return; }
  S.es = es;
  let opened = false;
  es.onopen = () => { opened = true; S.status = 'connecting'; };
  es.onerror = () => {
    if (S.es !== es) return;
    if (!opened) {
      if (S._authRecovering) return;
      recoverLinkAuth().then(ok => {
        if (ok && S.es === es) { connectStream(); return; }
        if (S.es === es) handleDisconnect('error');
      });
      return;
    }
    handleDisconnect('error');
  };
  es.onmessage = (ev) => handlePayloadData(ev.data);
  es.addEventListener('frame', (ev) => handlePayloadData(ev.data));
  es.addEventListener('status', (ev) => handlePayloadData(ev.data));
  // 17.0.6Beta: squad room snapshot + squad events ride the same SSE connection
  es.addEventListener('squad', (ev) => { try { squadOnRoomEvent(ev.data); } catch (_) {} });
  es.addEventListener('squad_event', (ev) => { try { squadOnEvent(ev.data); } catch (_) {} });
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
function normalizeLinkHost(host) {
  let h = String(host || '').trim().replace(/^https?:\/\//i, '').replace(/\/+$/, '');
  const slash = h.indexOf('/');
  if (slash >= 0) h = h.slice(0, slash);
  return h.trim();
}
function linkBase(host) {
  const b = String(host || '').replace(/\/+$/, '');
  return /^https?:\/\//i.test(b) ? b : 'http://' + b;
}
function fetchLink(url, opts, ms) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => { try { ctl.abort(); } catch (_) {} }, ms || 6000) : 0;
  const o = Object.assign({}, opts || {});
  if (ctl) o.signal = ctl.signal;
  return fetch(url, o).finally(() => { if (timer) clearTimeout(timer); });
}
async function verifyBridgeLink(base, token) {
  let r;
  try { r = await fetchLink(base + '/api/ping', { headers: { 'X-MFD-Token': token } }, 6000); }
  catch (_) { throw new Error('unreachable'); }
  if (r.status === 401 || r.status === 403) throw new Error('pair');
  if (r.ok) return;
  if (r.status === 404) {
    // 兼容 17.0.3 及更早桥接：没有 /api/ping 时用需要鉴权的 /api/actions 探活
    try { r = await fetchLink(base + '/api/actions', { headers: { 'X-MFD-Token': token } }, 8000); }
    catch (_) { throw new Error('unreachable'); }
    if (r.status === 401 || r.status === 403) throw new Error('pair');
    if (r.ok) return;
  }
  throw new Error('unreachable');
}
const FEEDBACK_URL = 'https://docs.qq.com/form/page/DWExXTFZoYUdOWVNQ';
function openExternalUrl(u) {
  if (!u) return;
  try {
    if (DESKTOP && window.StarBoxDesktop && typeof window.StarBoxDesktop.openExternal === 'function') { window.StarBoxDesktop.openExternal(u); return; }
    if (window.StarBoxNative && typeof window.StarBoxNative.openExternal === 'function') { window.StarBoxNative.openExternal(u); return; }
    if (window.StarBoxAndroid && typeof window.StarBoxAndroid.openExternal === 'function') { window.StarBoxAndroid.openExternal(u); return; }
  } catch (_) {}
  try { window.open(u, '_blank', 'noopener'); } catch (_) {}
}
async function saveLink(host, token, pass) {
  host = normalizeLinkHost(host);
  token = String(token || '').trim(); pass = String(pass || '').trim();
  if (!host) {
    // 桌面端默认连接本机桥接；连接页说明也要求本机只需填配对码即可连接
    if (DESKTOP) host = '127.0.0.1:8787';
    else host = location.host;
  }
  if (!token) throw new Error('pair');
  const base = linkBase(host);
  let resolved = token;
  let pairCode = '';
  // 6 位配对码先换取长期设备令牌，与 Android / 桥接配对接口保持一致
  if (/^\d{6}$/.test(token)) {
    pairCode = token;
    let pr;
    try {
      pr = await fetchLink(base + '/api/pair', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code: token }) }, 7000);
    } catch (_) { throw new Error('unreachable'); }
    if (pr.status === 401 || pr.status === 403 || pr.status === 400 || pr.status === 429) throw new Error('pair');
    if (!pr.ok) throw new Error('unreachable');
    let pj = {};
    try { pj = await pr.json(); } catch (_) {}
    if (!pj || !pj.token) throw new Error('unreachable');
    resolved = String(pj.token).trim();
  }
  await verifyBridgeLink(base, resolved);
  localStorage.setItem('scmfd.host', host);
  localStorage.setItem('scmfd.token', resolved);
  if (pairCode) localStorage.setItem('scmfd.code', pairCode);
  else localStorage.removeItem('scmfd.code');
  if (pass) localStorage.setItem('scmfd.pass', pass); else localStorage.removeItem('scmfd.pass');
  S.host = host; S.token = resolved; S.pass = pass; S.code = pairCode;
  S.everConnected = false; S.introShown = false; S.linkLost = false; S.status = 'connecting'; S.liveStatus = '';
  S._linkFeedback = null;
  connectStream(); refreshActions(true);
  try {
    await fetchLink(base + '/api/session', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-MFD-Token': resolved },
      body: JSON.stringify({ passphrase: pass }),
    }, 7000);
  } catch (_) {}
}
function restoreLink() {
  try {
    const q = new URLSearchParams(location.search);
    const hostQ = (q.get('host') || '').trim();
    const tokQ = (q.get('token') || '').trim();
    const passQ = (q.get('pass') || '').trim();
    const codeQ = (q.get('code') || '').trim();
    if (hostQ) localStorage.setItem('scmfd.host', hostQ);
    // Desktop EXE passes the six-digit bridge pairing code as ?code= (separate from telemetry pass).
    if (codeQ) localStorage.setItem('scmfd.code', codeQ);
    if (tokQ) localStorage.setItem('scmfd.token', tokQ);
    else if (codeQ) localStorage.setItem('scmfd.token', codeQ);
    else if (passQ) localStorage.setItem('scmfd.token', passQ);
    if (passQ) localStorage.setItem('scmfd.pass', passQ);
    if (hostQ || tokQ || passQ || codeQ) history.replaceState(null, '', location.pathname + location.hash);
  } catch (_) {}
  S.host = localStorage.getItem('scmfd.host') || '';
  S.token = localStorage.getItem('scmfd.token') || '';
  S.pass = localStorage.getItem('scmfd.pass') || '';
  S.code = localStorage.getItem('scmfd.code') || '';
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
  if (manual) notifyEssential(T('正在检测新版本…'), false);
  const urls = [
    getBase() + '/api/update',
    'https://api.github.com/repos/Fuyoo-SC/StarBox/releases/latest',
    'https://cdn.jsdelivr.net/gh/Fuyoo-SC/StarBox@main/version.json',
    'https://fastly.jsdelivr.net/gh/Fuyoo-SC/StarBox@main/version.json',
    'https://gcore.jsdelivr.net/gh/Fuyoo-SC/StarBox@main/version.json',
    'https://testingcf.jsdelivr.net/gh/Fuyoo-SC/StarBox@main/version.json',
    'https://raw.githubusercontent.com/Fuyoo-SC/StarBox/main/version.json',
  ];
  const go = (i) => fetch(urls[i], { headers: { 'Accept': 'application/json, application/vnd.github+json' } })
    .then(r => { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); })
    .then(j => { if (!j || j.ok === false || !(j.latest || j.tag_name || j.version)) throw new Error('no release'); return j; })
    .catch((e) => { if (i + 1 < urls.length) return go(i + 1); throw e; });
  go(0).then(j => {
    const ver = String(j.tag_name || j.version || j.latest || '').replace(/^v/i, '');
    if (!ver) throw new Error('bad release');
    if (!isNewer(ver, VERSION)) { if (manual) notifyEssential(T('已是最新版本') + ' · ' + VERSION, false); return; }
    const skip = localStorage.getItem('update_skip_version') || '';
    if (!manual && skip === ver) return;
    let url = j.html_url || j.htmlUrl || 'https://github.com/Fuyoo-SC/StarBox/releases/latest';
    let reload = false;
    if (HARMONY) {
      if (Array.isArray(j.assets)) {
        const a = j.assets.find(x => String(x.name || '').toLowerCase() === 'starbox.hap');
        if (a && a.browser_download_url) url = a.browser_download_url;
      } else if (j.hapUrl) url = j.hapUrl;
    } else reload = true;
    S.updateInfo = { version: ver, url, note: j.body || j.notes || '', reload };
    $('updateTitle').textContent = T('发现新版本') + ' v' + ver;
    $('updateBody').textContent = (S.preview ? '当前为预览模式，新版本 ' + ver + ' 已发布。\n' : '') + (String(j.name || '').trim() || 'StarBox v' + ver) + '\n\n' + String(j.body || j.notes || '').slice(0, 420);
    $('updateModal').hidden = false;
    notifyEssential(T('发现新版本') + ' v' + ver, false);
  }).catch((e) => { if (manual) notifyEssential(T('已是最新版本') + ' · ' + VERSION, false); });
}

// ------------------------------------------------------------------ theme switching
function effectiveMode() { return S._sceneMode || (S.preview ? S.previewMode : S.mode); }
function playerThemePalette() {
  if (S.playerThemeKey && BRAND_MAP[S.playerThemeKey]) return Object.assign(paletteFromBrand(BRAND_MAP[S.playerThemeKey]), { key: 'PLAYER:' + S.playerThemeKey });
  return playerPalette();
}
/** 17.0.4 游戏连接页跟随「非载具模式（玩家 / 等待 / 设置）」主题色，而不是当前飞船配色。 */
function applyLinkTheme(force) {
  const el = $('linkModal');
  if (!el) return;
  const p = playerThemePalette();
  const key = [p.key, p.bg, p.panel2, p.line, p.line2, p.mint, p.cream, p.dim, p.hot].join('|');
  if (!force && S.linkThemeKey === key) return;
  S.linkThemeKey = key;
  const tri = c => { const [r, g, b] = hexToRgb(c); return r + ',' + g + ',' + b; };
  const set = (name, c) => el.style.setProperty(name, tri(c));
  set('--lk-bg', p.bg); set('--lk-panel', p.panel); set('--lk-p2', p.panel2);
  set('--lk-line', p.line); set('--lk-line2', p.line2);
  set('--lk-accent', p.mint); set('--lk-cream', p.cream); set('--lk-dim', p.dim); set('--lk-hot', p.hot);
  set('--lk-top', mixColor(p.panel2, p.bg, 0.58));
  set('--lk-mid', mixColor(p.panel2, p.bg, 0.80));
  set('--lk-bot', mixColor(p.bg, 0x000000, 0.32));
  set('--lk-veil', mixColor(p.bg, 0x000000, 0.25));
  set('--lk-field1', mixColor(p.panel2, p.mint, 0.14));
  set('--lk-field2', mixColor(p.panel2, p.bg, 0.35));
  set('--lk-field1f', mixColor(p.panel2, p.mint, 0.26));
  set('--lk-field2f', mixColor(p.panel2, p.mint, 0.10));
  set('--lk-input', mixColor(p.mint, p.cream, 0.55));
  set('--lk-btn1', mixColor(p.panel2, p.mint, 0.48));
  set('--lk-btn2', mixColor(p.panel2, p.mint, 0.34));
  set('--lk-btn1h', mixColor(p.panel2, p.mint, 0.58));
  set('--lk-btn2h', mixColor(p.panel2, p.mint, 0.44));
}
/** 17.0.0 final: the non-driving (non-pilot) palette covers the player screen, waiting / disconnected
 *  pages, boarding-wait stages and the settings overlays — the colour dropped on the right tile in
 *  配色 sets it, while a plain tap on a swatch only changes the driving/vehicle-mode colour. */
function nonDriveContextWeb() {
  if (S.overlays && (S.overlays.settings || S.overlays.theme || S.overlays.lang || S.overlays.cust)) return true;
  const md = effectiveMode();
  if (md === 'player') return true;
  if (S.preview) return false;
  if (!S.connected) return true;
  const ls = String(S.liveStatus || '').toLowerCase();
  if (ls === 'offline' || ls === 'stale' || ls === 'auth_error') return true;
  const now = Date.now();
  if (leavingWaitWeb(now) || idleWaitingWeb() || boardWaitingWeb(now)) return true;
  return false;
}
function applyDeskTitlebarTheme(pal) {
  if (!DESKTOP || !pal) return;
  try {
    const bg1 = pal.bg, bg2 = pal.bg;
    const fg = pal.cream;
    const mute = pal.light ? mixColor(pal.dim, pal.cream, 0.35) : mixColor(pal.dim, pal.cream, 0.25);
    const sig = [pal.key, bg1, fg, mute, pal.mint, pal.light ? 1 : 0].join('|');
    if (applyDeskTitlebarTheme._sig === sig) return;
    applyDeskTitlebarTheme._sig = sig;
    const el = document.documentElement;
    const hx = c => hexToRgb(c);
    const rgba = (c, a) => { const [r, g, b] = hx(c); return 'rgba(' + r + ',' + g + ',' + b + ',' + a + ')'; };
    // 上框颜色与当前界面背景使用同一调色板值：纯色、无渐变、无色差
    el.style.setProperty('--dtb-bg1', rgbToCss(...hx(bg1)));
    el.style.setProperty('--dtb-fg', rgbToCss(...hx(fg)));
    el.style.setProperty('--dtb-mute', rgbToCss(...hx(mute)));
    el.style.setProperty('--dtb-border', rgbToCss(...hx(pal.bg)));
    el.style.setProperty('--dtb-hover', rgba(pal.mint, pal.light ? 0.16 : 0.18));
    el.style.setProperty('--dtb-active', rgba(pal.mint, pal.light ? 0.26 : 0.28));
    const hex = c => '#' + [16, 8, 0].map(sh => ((c >>> sh) & 255).toString(16).padStart(2, '0')).join('');
    if (window.StarBoxDesktop && typeof window.StarBoxDesktop.setTitlebarTheme === 'function') {
      window.StarBoxDesktop.setTitlebarTheme({ bg1: hex(bg1 & 0xFFFFFF), fg: hex(fg & 0xFFFFFF), mute: hex(mute & 0xFFFFFF), border: hex(pal.bg & 0xFFFFFF), hover: hex(pal.mint & 0xFFFFFF), light: !!pal.light });
    }
  } catch (_) {}
}
function applyCurrentTheme(force) {
  let pal;
  if (nonDriveContextWeb()) pal = playerThemePalette();
  else {
    let key = S.themeKey;
    if (S.followTheme) key = detectBrand(S.snap ? S.snap.shipMaker : '', S.snap ? S.snap.shipClass : '');
    pal = paletteFromBrand(BRAND_MAP[key] || BRAND_MAP.RSI);
  }
  const changed = !force && S.pal && S.pal.key !== pal.key;
  S.pal = pal;
  applyLinkTheme();
  applyDeskTitlebarTheme(pal);
  const tm = document.querySelector('meta[name="theme-color"]');
  if (tm) tm.setAttribute('content', rgbToCss(...hexToRgb(pal.bg)));
  if (changed) { S.xfadeAt = Date.now(); S.fx.paletteAt = Date.now() + 480; }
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
function setPlayerThemeWeb(key) {
  if (!BRAND_MAP[key]) return;
  S.playerThemeKey = key; S.themeDropAt = Date.now();
  applyCurrentTheme(false); saveStore();
  notifyEssential(T('主题色已设置'), false);
}

// ------------------------------------------------------------------ notifications feed
const NOTIF_CATS = ['SHIP CHANGED','SHIELD LOW','SHIELD DOWN','MAJOR FAULT','MISSILE WARNING','INCOMING HIT','PROXIMITY','QUANTUM TRAVEL','SEAT','DOORS','CONTRACT ACCEPTED','CONTRACT COMPLETE','OBJECTIVE UPDATE','MAIN POWER','LANDING GEAR','WING TRANSFORM','TOUCHDOWN','MASTER MODE','OPERATOR MODE','ARMISTICE ENTERED','DESTINATION SET','ARRIVED','ACTOR EVENT'];
function pushNotif(cat, title, detail, level) { /* StarBoxVM: notification centre removed — the 星动栏 is live-only */ S.notifs.length = 0; }
function detectNotifications(s) { S.notifs.length = 0; }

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
  if (q.includes('READY')) return T('就绪'); if (q.endsWith('TRAVELING')) return T('量子航行'); if (q.includes('ALIGN')) return T('校准中'); if (q.includes('OFF')) return T('关'); return '—';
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
  // Ground vehicles expose a tiny seat-specific action list from the game; the panel mirrors the
  // spaceship layout/controls instead of dimming every side button. Combat/eject stay disabled.
  if (S.snap && isGroundVehicleWeb(S.snap) && id !== 'v_self_destruct' && id !== 'v_eject') return true;
  return S.actions.has(id);
}
function settingActive(key) { return !!(S.snap && S.snap.setActive && S.snap.setActive[key]); }
const OP_MODE_CN = { FLIGHT: '飞行', GUNS: '武器', MINING: '采矿', SALVAGE: '打捞', SCANNING: '扫描', SCAN: '扫描', REFUEL: '加油', QUANTUM: '跃迁', DEFAULT: '飞行', UNKNOWN: '—' };
function operatorModeCnWeb(raw) {
  const k = String(raw || '').replace(/^OPERATOR_MODE_/, '').replace(/^OPERATOR_MODE_STATE_/, '').toUpperCase();
  if (!k) return '';
  const key = Object.keys(OP_MODE_CN).find(x => k.includes(x));
  return T(key ? OP_MODE_CN[key] : k);
}
/** Button state — 1:1 port of Android CockpitView.updateStates(): state 0 none · 1 on · 2 warn(hot) · 3 busy. */
function btnInfo(id) {
  const s = S.preview ? (S._demo || (S._demo = demoSnapshot())) : S.snap;
  const cn = actionLabel(id), en = actionEN(id);
  const hasV = !!(s && s.hasVehicle), hasP = hasV && !!s.hasPower, hasA = !!(s && s.hasActor), hasS = !!(s && s.hasSettings);
  const gnd = isGroundVehicleWeb(s);
  let value = '', on = false, known = false, st = 0;
  const set = (state, v) => { st = state; on = state === 1 || state === 2; value = v; };
  const setPower = (k, v) => { known = k; if (!k) { value = '—'; st = 0; on = false; return; } set(v ? 1 : 0, T(v ? '在线' : '离线')); };
  const E = (x) => String(x || '').toUpperCase();
  switch (id) {
    case '__settings':
      known = hasV && !!s.masterMode; set(known && E(s.masterMode).includes('SCM') ? 2 : 0, known ? masterModeText(s.masterMode) : '—'); break;
    case 'v_toggle_landing_system': case 'v_deploy_landing_system': case 'v_retract_landing_system': {
      let g = hasV ? E(s.gear) : ''; if (g.includes('RETRACT')) g = g.includes('RETRACTING') ? 'RETRACTING' : 'RETRACTED'; else if (g.includes('DEPLOY')) g = g.includes('DEPLOYING') ? 'DEPLOYING' : 'DEPLOYED';
      if (g === 'DEPLOYED') set(2, T('已放下')); else if (g === 'DEPLOYING') set(3, T('展开中')); else if (g === 'RETRACTING') set(3, T('收起中')); else if (g === 'RETRACTED') set(0, T('已收起')); else set(0, '—'); break; }
    case 'v_vtol_toggle': case 'v_vtol_on': case 'v_vtol_off': {
      let g = hasV ? E(s.vtol) : ''; if (g.includes('RETRACT')) g = g.includes('RETRACTING') ? 'RETRACTING' : 'RETRACTED'; else if (g.includes('DEPLOY')) g = g.includes('DEPLOYING') ? 'DEPLOYING' : 'DEPLOYED';
      if (g === 'DEPLOYED') set(1, T('已开启')); else if (g === 'DEPLOYING') set(3, T('展开中')); else if (g === 'RETRACTING') set(3, T('收起中')); else if (g === 'RETRACTED') set(0, T('已关闭')); else set(0, '—'); break; }
    case 'v_transform_cycle': case 'v_transform_deploy': case 'v_transform_retract': {
      let g = hasV && s.hasTransform ? E(s.transform) : ''; if (g.includes('RETRACT')) g = g.includes('RETRACTING') ? 'RETRACTING' : 'RETRACTED'; else if (g.includes('DEPLOY')) g = g.includes('DEPLOYING') ? 'DEPLOYING' : 'DEPLOYED';
      if (g === 'DEPLOYED') set(1, T('已展开')); else if (g === 'DEPLOYING') set(3, T('展开中')); else if (g === 'RETRACTING') set(3, T('收起中')); else if (g === 'RETRACTED') set(0, T('已收起')); else { st = 0; value = ''; } break; }
    case 'v_operator_mode_cycle_forward': case 'v_operator_mode_cycle_back': case 'v_set_flight_mode': case 'v_set_guns_mode': case 'v_set_mining_mode': case 'v_set_salvage_mode': case 'v_set_scan_mode': case 'v_set_refuel_mode': case 'v_set_quantum_mode': {
      const om = hasA && s.operatorMode ? operatorModeCnWeb(s.operatorMode) : '';
      if (!om || om === '—') { value = '—'; st = 0; } else { set(om !== T('飞行') ? 1 : 0, om); } break; }
    case '__mining': case '__salvage': {
      const inM = hasA && E(s.operatorMode).includes(id === '__mining' ? 'MINING' : 'SALVAGE');
      set(inM ? 1 : 0, inM ? operatorModeCnWeb(s.operatorMode) : ''); break; }
    case 'v_ifcs_vector_decoupling_toggle': case 'v_ifcs_vector_decoupling_on': case 'v_ifcs_vector_decoupling_off':
      if (hasV && s.hasCoupled) set(s.coupled ? 1 : 0, s.coupled ? T('耦合') : T('解耦')); else { value = '—'; st = 0; } break;
    case 'v_ifcs_speed_limiter_toggle':
      if (hasV && s.hasSettings) { const v = settingActive('ifcsSpeedLimiter'); set(v ? 1 : 0, T(v ? '限速中' : '关闭')); } else { value = '—'; st = 0; } break;
    case 'v_ifcs_toggle_gforce_safety': case 'v_ifcs_toggle_esp': case 'v_ifcs_stability_toggle': case 'v_ifcs_command_toggle': case 'v_ifcs_core_toggle': case 'v_ifcs_gravity_compensation_toggle': case 'v_ifcs_proximity_assist_toggle': case 'v_ifcs_wind_compensation_toggle': {
      const KMAP = { v_ifcs_toggle_gforce_safety: 'ifcsGSafe', v_ifcs_toggle_esp: 'ifcsEsp', v_ifcs_stability_toggle: 'ifcsStability', v_ifcs_command_toggle: 'ifcsCommandBehaviour', v_ifcs_core_toggle: 'ifcsCore', v_ifcs_gravity_compensation_toggle: 'ifcsGravityCompensation', v_ifcs_proximity_assist_toggle: 'ifcsProximityAssist', v_ifcs_wind_compensation_toggle: 'ifcsWindCompensation' };
      if (hasV && s.hasSettings && Object.prototype.hasOwnProperty.call(s.setActive, KMAP[id])) { const v = !!s.setActive[KMAP[id]]; set(v ? 1 : 0, T(v ? '开' : '关')); } else { value = hasS ? '—' : ''; st = 0; } break; }
    case 'v_toggle_qdrive_engagement': {
      if (hasV && s.hasQuantum) { const q = quantumText(s.qState); if (q === T('跃迁中')) set(1, q); else if (q !== T('关闭') && q !== T('就绪') && q !== '—') set(3, q); else set(0, q); }
      else { value = '—'; st = 0; } break; }
    case 'v_power_toggle': setPower(hasV && (!!s.hasPower || !!String(s.annPwr || '').length), hasV && powerOn(s)); break;
    case 'v_power_set_on': case 'v_flightready':
      if (gnd && hasP) { const v = powerOn(s); set(v ? 1 : 0, T(v ? '在线' : '离线')); } else { value = ''; st = 0; } break;
    case 'v_power_set_off':
      if (gnd && hasP) { const v = !powerOn(s); set(v ? 1 : 0, T(v ? '已关闭' : '在线')); } else { value = ''; st = 0; } break;
    case 'v_power_toggle_weapons': setPower(hasP, hasP && s.pwWpn); break;
    case 'v_power_toggle_thrusters': setPower(hasP, hasP && s.pwThr); break;
    case 'v_power_toggle_shields': setPower(hasP, hasP && s.pwShld); break;
    case 'v_power_toggle_lifesupport': case 'v_power_set_lifesupport_on': case 'v_power_set_lifesupport_off': setPower(hasP, hasP && s.pwLife); break;
    case 'v_power_toggle_coolers': case 'v_power_set_coolers_on': case 'v_power_set_coolers_off': setPower(hasP, hasP && s.pwCool); break;
    case 'v_open_all_doors': {
      if (!hasV) { set(0, '—'); break; }
      const dd = doorNowWeb(s, S.lastNow || Date.now());
      if (dd.anim && dd.target === 'OPENED') set(3, T('开启中'));
      else if (dd.anim) set(0, T('打开'));
      else if (dd.state === 'OPENED') set(1, T('已打开'));
      else set(0, T('打开'));
      break;
    }
    case 'v_close_all_doors': {
      if (!hasV) { set(0, '—'); break; }
      const dd = doorNowWeb(s, S.lastNow || Date.now());
      if (dd.anim && dd.target === 'CLOSED') set(3, T('关闭中'));
      else if (dd.anim) set(0, T('关闭'));
      else if (dd.state === 'CLOSED') set(1, T('已关闭'));
      else set(0, T('关闭'));
      break;
    }
    case 'v_lock_all_doors': { const k = hasV && s.hasDoors ? E(s.doorLock) : ''; if (k.includes('UNLOCKED')) { set(0, hasV ? T('上锁') : '—'); } else if (k.includes('LOCKED')) set(1, T('已上锁')); else set(0, hasV ? T('上锁') : '—'); break; }
    case 'v_unlock_all_doors': { const k = hasV && s.hasDoors ? E(s.doorLock) : ''; if (k.includes('UNLOCKED')) set(1, T('已解锁')); else set(0, hasV ? T('解锁') : '—'); break; }
    case 'v_toggle_all_doors': { if (hasV) { const d = doorNowWeb(s, S.lastNow || Date.now()).state; if (d === 'OPENING') set(3, T('开启中')); else if (d === 'CLOSING') set(3, T('关闭中')); else if (d === 'OPENED') set(1, T('开')); else set(0, T('关')); } else { value = '—'; st = 0; } break; }
    case 'v_toggle_all_doorlocks': { const k = hasV && s.hasDoors ? E(s.doorLock) : ''; if (k.includes('UNLOCKED')) { set(0, T('未上锁')); } else if (k.includes('LOCKED')) set(1, T('已上锁')); else { value = '—'; st = 0; } break; }
    case 'v_lock_all_ports': case 'v_unlock_all_ports': case 'v_toggle_all_portlocks': {
      // ports are independent from the ship's interior door locks: ground uses telemetry portLock,
      // ships use their own optimistic port state (never s.doorLock).
      const k = !hasV ? '' : E(gnd ? (s.hasPortLock ? s.portLock : '') : (portOptWeb.lock || (s && s.hasPortLock ? s.portLock : '')));
      const knownP = hasV && (gnd ? !!s.hasPortLock : true);
      const lockedP = k.includes('LOCKED') && !k.includes('UNLOCKED'), unlockedP = k.includes('UNLOCKED');
      if (!knownP) { value = hasV ? T(id === 'v_lock_all_ports' ? '端口全锁' : (id === 'v_unlock_all_ports' ? '端口全解' : '未上锁')) : '—'; st = 0; }
      else if (id === 'v_lock_all_ports') { if (lockedP) set(1, T('已上锁')); else set(0, T('端口全锁')); }
      else if (id === 'v_unlock_all_ports') { if (unlockedP) set(1, T('已解锁')); else set(0, T('端口全解')); }
      else { if (lockedP) set(1, T('已上锁')); else set(0, T('未上锁')); }
      break; }
    case 'v_lights': case 'v_lights_on': case 'v_lights_off':
      if (hasV && s.hasLights) set(s.lightsOn ? 1 : 0, T(s.lightsOn ? '开' : '关')); else { value = '—'; st = 0; } break;
    case 'v_light_amplification_toggle':
      if (hasV && s.hasSettings) set(s.nightVision ? 1 : 0, T(s.nightVision ? '开' : '关')); else { value = '—'; st = 0; } break;
    case 'v_flight_advanced_hud_toggle': {
      // Android advHudOn(): SCM master mode uses advancedHudEnabledScm, otherwise advancedHudEnabledNav
      if (hasV && s.hasSettings) { const scm = !s.masterMode || E(s.masterMode).includes('SCM'); const v = scm ? !!s.advHudScm : !!s.advHudNav; set(v ? 1 : 0, T(v ? '开' : '关')); }
      else { value = '—'; st = 0; } break; }
    case 'v_weapon_pip_toggle_lead_lag': case 'v_weapon_pip_set_lead': case 'v_weapon_pip_set_lag':
      if (hasV && s.hasWpnSettings) set(s.wLagPips ? 1 : 0, T(s.wLagPips ? '滞后' : '提前')); else { value = '—'; st = 0; } break;
    case 'v_weapon_pip_prec_line_toggle': if (hasV && s.hasWpnSettings) set(s.wPrecision ? 1 : 0, T(s.wPrecision ? '开' : '关')); else { value = '—'; st = 0; } break;
    case 'v_weapon_ui_scale_toggle': if (hasV && s.hasWpnSettings) set(s.wMagnified ? 1 : 0, T(s.wMagnified ? '开' : '关')); else { value = '—'; st = 0; } break;
    case 'v_weapon_staggered_fire_toggle': if (hasV && s.hasWpnSettings) set(s.wStaggered ? 1 : 0, T(s.wStaggered ? '开' : '关')); else { value = '—'; st = 0; } break;
    case 'v_weapon_pip_combination_type_toggle': if (hasV && s.hasWpnSettings) set(s.wSinglePips ? 1 : 0, T(s.wSinglePips ? '单准星' : '分组')); else { value = '—'; st = 0; } break;
    case 'v_weapon_pip_fade_toggle': if (hasV && s.hasWpnSettings) set(s.wFadingPips ? 1 : 0, T(s.wFadingPips ? '开' : '关')); else { value = '—'; st = 0; } break;
    case 'v_weapon_gimbals_state_toggle': if (hasV && s.hasWpnSettings) set(s.wGimbalsLocked ? 1 : 0, T(s.wGimbalsLocked ? '锁定' : '自由')); else { value = '—'; st = 0; } break;
    case 'v_master_mode_cycle':
      known = !!(s && s.masterMode); value = known ? masterModeText(s.masterMode) : '—'; st = 0; on = false; break;
    case 'v_master_mode_set_nav':
    case 'v_master_mode_set_scm': {
      known = !!(s && s.masterMode);
      const mm = known ? E(s.masterMode) : '';
      const hit = id === 'v_master_mode_set_nav' ? mm.includes('NAV') : (mm.includes('SCM') && !mm.includes('NAV'));
      if (known && hit) set(1, masterModeText(s.masterMode)); else { value = known ? masterModeText(s.masterMode) : '—'; st = 0; on = false; }
      break; }
    case 'v_atc_request': value = ''; st = 0; on = false; break;
    default: break;
  }
  const available = isAvail(id);
  const state = available ? st : 0;
  return { id, cn, en, value, on: state === 1 || state === 2, known, available, state };
}
/** Stateful buttons (they light up by themselves when active / busy) must not get the one-shot
 *  click flash — the flash is reserved for stateless single-response keys such as 申请装卸区 / 申请起飞降落. */
function actionHasStateWeb(id) {
  if (!id || id === '__settings' || id === '__mining' || id === '__salvage') return true;
  return /^(v_toggle_landing_system|v_deploy_landing_system|v_retract_landing_system|v_vtol_|v_transform_|v_operator_mode_|v_set_(?:flight|guns|mining|salvage|scan|refuel|quantum)_mode|v_ifcs_|v_toggle_qdrive_engagement|v_power_|v_flightready|v_open_all_doors|v_close_all_doors|v_lock_all_doors|v_unlock_all_doors|v_toggle_all_doors|v_toggle_all_doorlocks|v_lock_all_ports|v_unlock_all_ports|v_toggle_all_portlocks|v_lights|v_light_amplification_toggle|v_flight_advanced_hud_toggle|v_weapon_|v_master_mode_set_)/.test(id);
}
function playerPages() {
  const rest = S.emoteOrder.filter(id => !S.favorites.includes(id)).length;
  const used = Math.max(0, 8 - S.favorites.length);
  return 1 + Math.ceil(Math.max(0, rest - used) / 8);
}
function playerPageIds(p) {
  if (p === 0) {
    // Same as Android: favourites first, then other emotes fill page 1 so there is no blank page.
    const arr = S.favorites.slice(0, 8);
    for (const id of S.emoteOrder) { if (arr.length >= 8) break; if (!arr.includes(id)) arr.push(id); }
    while (arr.length < 8) arr.push('');
    return arr;
  }
  const rest = S.emoteOrder.filter(id => !S.favorites.includes(id));
  const skip = Math.max(0, 8 - S.favorites.length) + (p - 1) * 8;
  const arr = rest.slice(skip, skip + 8); while (arr.length < 8) arr.push('');
  return arr;
}
function sideIds(mode, page) {
  if (mode === 'ship') return (S.slotsShip[clamp(page, 0, 3)] || S.slotsShip[0]).slice(0, 8);
  return playerPageIds(page);
}
function switchMode(md, force) {
  if (!force && S.mode === md) return;
  if (S.ringOpen) closeRing(false);
  const fx = S.fx, pm = effectiveMode();
  fx.prevMode = pm; fx.prevPage = S.page; fx.prevPpage = S.playerPage; fx.prevPal = S.pal;
  S.xfadeAt = Date.now(); S.xfadePrevMode = pm; S.mode = md;
  applyCurrentTheme(false);
  fx.pageAt = Date.now(); fx.pageSlide = 0; fx.modeSlide = 1; fx.ghost = false;
}
function cyclePage(dir) {
  // StarBoxVM / Android parity: only the page-bound part (side grid + info panels) slides; chrome stays fixed
  const fx = S.fx;
  fx.prevMode = effectiveMode(); fx.prevPage = S.page; fx.prevPpage = S.playerPage;
  fx.pageAt = Date.now(); fx.pageDir = dir < 0 ? -1 : 1; fx.pageSlide = 1; fx.modeSlide = 0; fx.ghost = false;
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
  // ---- top band (Android layout(): topH 96, status box 226, square 设置 button, star bar topH + 8)
  const topH = 96, G = 12;                     // G === Android layout() gap
  const top = { x: M, y: M, w: W - 2 * M, h: topH };
  L.top = top;
  L.mode = { x: top.x, y: top.y, w: 226, h: topH };
  // 17.0.0: square 设置 button matching the top-bar height; extra width comes from 飞船模式,
  // and the star bar is mirrored about the screen centre axis (same left edge as before).
  L.lang = { x: L.mode.x + L.mode.w + 8, y: top.y, w: topH, h: topH };
  // 17.0.0 final: 游戏连接 expands left up to the mirrored gap beside the star bar, matching
  // the left controls cluster and filling the right corner completely.
  L.theme = { x: 0, y: 0, w: 0, h: 0 };   // 17.0.0: colour button moved into 设置 → 配色
  // 17.0.6Beta adjust (图2): [载具模式][设置][星动栏(绿框)][小队键(红框 96 方形)][游戏连接(黄框，与正式版同一盒子：标题+状态+信号条)]
  // 游戏连接 = 正式版宽度 330 - 小队键 96 - 间隔 6 = 228，星动栏保持正式版宽度不变。
  const sqx = L.lang.x + L.lang.w + 6;
  const linkW = 228;
  L.link = { x: top.x + top.w - linkW, y: top.y, w: linkW, h: topH };
  L.squad = { x: L.link.x - 6 - topH, y: top.y, w: topH, h: topH };
  L.notif = { x: sqx, y: top.y, w: Math.max(120, L.squad.x - 6 - sqx), h: topH + 8 };

  // ---- bottom row + page arrows (Android: arrowH = rowH = 135, arrowW = clamp((W-2M)*0.2, 220, 338))
  const arrowH = 135, rowH = arrowH, rowY = DH - M - rowH;
  const arrowW = clamp((W - 2 * M) * 0.2, 220, 338);
  L.prev = { x: M, y: rowY, w: arrowW, h: arrowH };
  L.next = { x: W - M - arrowW, y: rowY, w: arrowW, h: arrowH };
  const innerL = M + arrowW + G, innerR = W - M - arrowW - G, innerW = innerR - innerL;
  const side = clamp(innerW * 0.21, 200, 320);
  const speedoW = innerW - 2 * side - 2 * G;
  L.atc = { x: innerL, y: rowY, w: side, h: rowH };
  L.speed = { x: L.atc.x + side + G, y: rowY, w: speedoW, h: rowH };
  L.modeBtn = { x: L.speed.x + speedoW + G, y: rowY, w: side, h: rowH };
  L.bottomY = rowY; L.bottomH = rowH;

  // ---- middle band (Android: midT = M + topH + G, midB = rowY - G)
  const midT = M + topH + G, midB = rowY - G, midH = midB - midT;
  // emblem size follows the Android formula, so the ring keeps the same proportion on every window
  const logoSize = clamp(Math.min(midH - 2 * 110, Math.max(W * 0.19, Math.min(midH * 0.26, 320))), 240, 320);
  const outer = logoSize + 52;                 // emblem + shield ring
  const infoMin = 260;                         // keep both info panels wide enough for their rows
  const maxBw = (W - 2 * M - 4 * G - outer - 2 * infoMin) / 2;
  const bh = (midB - midT - 3 * G) / 4;
  const bw = Math.min(bh * 2.5, maxBw);
  // ★ the emblem axis is the exact centre of the middle band (Android logoCx / logoCy)
  const logoCx = W / 2, logoCy = (midT + midB) / 2;
  const half = outer / 2, logoL = logoCx - half, logoR = logoCx + half;
  const centerL = M + bw + G, centerR = W - M - bw - G;
  L.midT = midT; L.midB = midB; L.bw = bw; L.bh = bh;
  L.sideW = bw; L.rowH = bh;
  L.left = []; L.right = [];
  for (let i = 0; i < 4; i++) {
    const y = midT + i * (bh + G);
    L.left.push({ x: M, y, w: bw, h: bh });
    L.right.push({ x: W - M - bw, y, w: bw, h: bh });
  }
  L.mid = { x: centerL, y: midT, w: centerR - centerL, h: midH };
  L.cx = logoCx; L.cy = logoCy; L.ringR = logoSize / 2;
  L.logoSize = logoSize; L.outer = outer;
  L.infoL = { x: centerL, y: midT, w: logoL - G - centerL, h: midH };
  L.infoR = { x: logoR + G, y: midT, w: centerR - (logoR + G), h: midH };
  L.above = { x: logoL, y: midT, w: logoR - logoL, h: logoCy - half - 8 - midT };
  L.below = { x: logoL, y: logoCy + half + 8, w: logoR - logoL, h: midB - (logoCy + half + 8) };
  // player mode reuses the ship's three centre cells exactly (Android layout())
  L.playBtn = [L.atc, L.speed, L.modeBtn].map(r => ({ x: r.x, y: r.y, w: r.w, h: r.h }));

  // ---- waiting screen: Android drawEmblemFor() draws the WAIT emblem at the SAME centre & size as
  // the ship emblem (logoCx / logoCy / logoSize). The giant WAITING / DISCONNECTED marquee is
  // centred on the same logoCy, so the word's mid-height line always meets the ring's centre dot.
  const waitSize = logoSize;
  L.wait = { cx: logoCx, cy: logoCy, size: waitSize, r: waitSize / 2 };
  L.M = clamp(W * 0.012, 6, 22);               // Android layout(): M = clamp(W * 0.012, 6, 22)
  // preview button sits under the link-lost text (same centre line as the headline)
  const pbw = 340, pbh = 88;
  const py2 = Math.min(DH - M - pbh - 8, logoCy + logoSize * 0.5 + 44);
  L.splash = { preview: { x: (W - pbw) / 2, y: py2, w: pbw, h: pbh } };
  L.cust = { x: Math.max(250, W * 0.17), y: midT + 10, w: Math.min(W * 0.66, 980), h: midH - 20 };
  L.themePanel = { x: Math.max(210, (W - 1080) / 2), y: midT + 6, w: Math.min(1080, W - 420), h: midH - 12 };
  L.langPanel = { x: (W - 560) / 2, y: midT + 30, w: 560, h: Math.min(midH - 40, 560) };
}

// ------------------------------------------------------------------ drawing primitives
function font(size, bold, cond) {
  const fam = cond ? '"Arial Narrow", "Barlow Condensed", "Roboto Condensed", "Microsoft YaHei", sans-serif' : '"Microsoft YaHei", "PingFang SC", "Noto Sans SC", "HarmonyOS Sans SC", sans-serif';
  return (bold === false ? '500 ' : '700 ') + Math.max(1, size) + 'px ' + fam;
}
function txt(str, x, y, size, color, align, bold, cond, baseline) {
  // Auto-translate every static label (T() is idempotent, so explicit T('...') callers are unaffected).
  str = T(str);
  ctx.font = font(size, bold !== false, !!cond);
  ctx.textAlign = align || 'left'; ctx.textBaseline = baseline || 'middle';
  ctx.fillStyle = color; ctx.fillText(String(str), x, y);
}
function measureT(str, size, bold, cond) { ctx.font = font(size, bold !== false, !!cond); return ctx.measureText(String(str)).width; }
function fitTxt(str, x, y, size, minSize, color, align, bold, cond, maxW) {
  let sz = size; const s = String(T(str));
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
function addHit(key, r, extra) { if (S.fx && S.fx.ghost) return; const dy = S.hitDy || 0; S.hits.push(Object.assign({ key, l: r.x, t: r.y + dy, r: r.x + r.w, b: r.y + r.h + dy }, extra || {})); }
function hitInCircle(h, x, y) { const dx = x - h.cx, dy = y - h.cy; return dx * dx + dy * dy <= h.r * h.r; }
function hitInSector(s, x, y) {
  const dx = x - s.cx, dy = y - s.cy, rr = Math.hypot(dx, dy);
  if (rr < s.r0 || rr > s.r1) return false;
  const da = Math.atan2(dy, dx) - s.ac;
  return Math.abs(Math.atan2(Math.sin(da), Math.cos(da))) <= s.ah;
}
function hitAt(x, y) {
  for (let i = S.hits.length - 1; i >= 0; i--) {
    const h = S.hits[i];
    if (h.circle) { if (hitInCircle(h.circle, x, y)) return h; continue; }
    if (h.sector) { if (hitInSector(h.sector, x, y)) return h; continue; }
    if (x >= h.l && x <= h.r && y >= h.t && y <= h.b) return h;
  }
  return null;
}
function P() { return S.pal; }
function ink() { return P().light ? 0xFF0E141B : P().bg; }
function inkCss(alpha) { return argb(ink(), alpha === undefined ? 1 : alpha); }

// ------------------------------------------------------------------ alert animation (170ms crossfade)
function updateAlert(now) {
  let target = 0;
  if (!S.preview && S.connected && S.snap) {
    if (effectiveMode() === 'player') target = trackPlayerAlert(S.snap, now);
    else { trackShieldRecoveryWeb(S.snap, now); target = shipAlertLevel(S.snap); }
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

// ------------------------------------------------------------------ background (Android 17.0.0 1:1 port)
// Static layer = base colour + Android updateBgShader() radial gradient + 90 px grid (C.al(C.LINE,26))
// + the ornament brackets / diagonals / centre ticks from Android drawBackdrop(). Rendered once into
// an offscreen canvas; the per-frame ambient (scan wake, side pulses, tick glints) is drawn on top.
// The old web-only 60 px grid + four full-height diagonals + travelling dots + corner brackets were
// never part of the Android cockpit and read as clutter → removed.
const BG = { cv: null, key: '' };
function backdropStatic() {
  const W = S.W, DH = S.DH, pal = P(), k = Math.max(0.05, S.dpr * S.scale);
  const key = [Math.round(W), Math.round(DH), pal.key, Math.round(k * 1000)].join('|');
  if (BG.cv && BG.key === key) return BG.cv;
  const cv = BG.cv || (BG.cv = document.createElement('canvas'));
  cv.width = Math.max(1, Math.round(W * k)); cv.height = Math.max(1, Math.round(DH * k));
  const c = cv.getContext('2d');
  c.setTransform(k, 0, 0, k, 0, 0);
  // 1) base + radial glow: RadialGradient(0.5W, 0.42DH, 0.66W, PANEL2@62 → PANEL@105 → BG)
  c.fillStyle = rgbToCss(...hexToRgb(pal.bg)); c.fillRect(0, 0, W, DH);
  try {
    const g = c.createRadialGradient(W * 0.5, DH * 0.42, 0, W * 0.5, DH * 0.42, W * 0.66);
    g.addColorStop(0, argb(pal.panel2, 62 / 255)); g.addColorStop(0.45, argb(pal.panel, 105 / 255)); g.addColorStop(1, argb(pal.bg, 1));
    c.fillStyle = g; c.fillRect(0, 0, W, DH);
  } catch (_) {}
  // 2) fine grid every 90 px
  c.strokeStyle = argb(pal.line, 26 / 255); c.lineWidth = 1; c.beginPath();
  for (let gx = 90; gx < W; gx += 90) { c.moveTo(gx, 0); c.lineTo(gx, DH); }
  for (let gy = 90; gy < DH; gy += 90) { c.moveTo(0, gy); c.lineTo(W, gy); }
  c.stroke();
  // 3) ornaments: Android drawBackdrop() static parts
  const col = argb(pal.line2, 52 / 255), col2 = argb(pal.mint, 30 / 255);
  const cx = W / 2, cy = DH * 0.5, x0 = W * 0.045, x1 = W * 0.118, yt = DH * 0.085, yb = DH * 0.915, ch = 30;
  c.lineJoin = 'round'; c.lineCap = 'butt';
  for (const s of [-1, 1]) {
    const a = s < 0 ? x0 : W - x0, b = s < 0 ? x1 : W - x1, d = s < 0 ? 1 : -1;
    c.strokeStyle = col; c.lineWidth = 1.6; c.beginPath();
    c.moveTo(b, yt); c.lineTo(a + d * ch, yt); c.lineTo(a, yt + ch); c.lineTo(a, yb - ch); c.lineTo(a + d * ch, yb); c.lineTo(b, yb); c.stroke();
    c.strokeStyle = col; c.lineWidth = 1.6; c.beginPath();
    c.moveTo(a + d * ch, cy); c.lineTo(cx - d * W * 0.20, cy); c.stroke();
    c.strokeStyle = col2;
    c.lineWidth = 1.6; c.beginPath();
    c.moveTo(b, yt); c.lineTo(b + d * 34, yt); c.moveTo(b, yb); c.lineTo(b + d * 34, yb); c.stroke();
    c.lineWidth = 1.4; c.beginPath();
    c.moveTo(b + d * 12, yt - 8); c.lineTo(b + d * 12, yt + 8); c.moveTo(b + d * 12, yb - 8); c.lineTo(b + d * 12, yb + 8);
    c.moveTo(cx - d * W * 0.20, cy - 9); c.lineTo(cx - d * W * 0.20, cy + 9); c.stroke();
  }
  for (const sx of [-1, 1]) for (const sy of [-1, 1]) {
    const ax = cx + sx * W * 0.075, ay = cy + sy * DH * 0.115, bx = cx + sx * W * 0.215, by = cy + sy * DH * 0.30;
    c.strokeStyle = col; c.lineWidth = 1.5; c.beginPath(); c.moveTo(ax, ay); c.lineTo(bx, by); c.stroke();
    c.strokeStyle = col2; c.lineWidth = 1.4; c.beginPath(); c.moveTo(bx, by); c.lineTo(bx - sx * 16, by + sy * 10); c.stroke();
  }
  c.strokeStyle = col2; c.lineWidth = 1.4; c.beginPath();
  c.moveTo(cx - 26, cy); c.lineTo(cx + 26, cy); c.moveTo(cx, cy - 26); c.lineTo(cx, cy + 26); c.stroke();
  // 顶部与原生上框衔接的窄条保持纯背景色（不叠加径向渐变/网格），保证上框与页面颜色完全一致
  c.fillStyle = rgbToCss(...hexToRgb(pal.bg));
  c.fillRect(0, 0, W, Math.min(DH, 56));
  BG.key = key;
  return cv;
}
function drawBackdrop(t) {
  const W = S.W, DH = S.DH, pal = P();
  const cv = backdropStatic();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(cv, 0, 0, canvas.width, canvas.height);
  ctx.restore();
  // ---- Android ambient (slow, low-contrast, strictly under the UI)
  if ((S.quality || 1) >= 0.9) try {
    const x0 = W * 0.045, x1 = W * 0.118, yt = DH * 0.085, yb = DH * 0.915;
    // 1) radar horizon line drifting top → bottom with a 5-line fading wake (13 % – 87 % of the width)
    const scanY = ((t % 8400) / 8400) * DH;
    for (let k = 0; k < 5; k++) {
      const yy = scanY - k * 4;
      if (yy < 0 || yy > DH) continue;
      const a = k === 0 ? 30 : 22 - k * 5;
      line(W * 0.13, yy, W * 0.87, yy, argb(pal.mint, a / 255), 1.4);
    }
    circle(W * 0.5, scanY, 2.2, argb(pal.mint, 60 / 255));
    // 2) data pulses climbing the two side ornaments
    for (const sd of [-1, 1]) {
      const ax = sd < 0 ? x0 : W - x0, ph = (t % 4200) / 4200;
      const yy = yb + (yt - yb) * ph;
      rr(ax - 2.5, yy - 20, 5, 40, 2.5, argb(pal.mint, 70 / 255));
      const yy2 = yb + (yt - yb) * ((ph + 0.5) % 1);
      rr(ax - 2, yy2 - 9, 4, 18, 2, argb(pal.mint, 38 / 255));
    }
    // 3) corner tick glints breathing out of phase
    const g1 = fxWave(t, 3400, 0), g2 = fxWave(t, 3400, 0.5);
    line(x1 + 6, yt, x1 + 40, yt, argb(pal.mint, (30 + 80 * g1) / 255), 1.8);
    line(W - x1 - 6, yb, W - x1 - 40, yb, argb(pal.mint, (30 + 80 * g2) / 255), 1.8);
  } catch (_) {}
}
function drawPaletteSweep(t) {
  const at = S.fx.paletteAt; if (!at) return;
  const p = clamp01((t - at) / 620); if (t < at || p >= 1) return;
  const pal = P(), W = S.W, DH = S.DH, e = fxOutCubic(p);
  const bw = W * 0.22, x = -bw + e * (W + bw * 2);
  ctx.save();
  const g = ctx.createLinearGradient(x, 0, x + bw, DH);
  g.addColorStop(0, argb(pal.mint, 0)); g.addColorStop(0.45, argb(lighten(pal.mint, 0.45), 0.14 * (1 - p * 0.5)));
  g.addColorStop(0.55, argb(lighten(pal.mint, 0.6), 0.10)); g.addColorStop(1, argb(pal.mint, 0));
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x + bw, 0); ctx.lineTo(x + bw + DH * 0.5, DH); ctx.lineTo(x + DH * 0.5, DH); ctx.closePath(); ctx.fill();
  ctx.restore();
}

// ------------------------------------------------------------------ boarding title card (StarBoxVM)
// Mirrors the Android drawBoarding(): full-screen English ship name in the detected manufacturer's
// palette, MERIDIAN motion language (letterbox bars, brand monogram ghost, counter-rotating arcs,
// clip-mask name reveal, sheen sweep, glowing segmented progress bar). 2.5 s, taps are swallowed.
const BOARD_MS = 2500, BOARD_FADE_MS = 320, BOARD_MAX_MS = 24000, WAIT_BEFORE_BOARD_MS = 900, ENTER_BOARD_MAX_MS = 12000;
// Ground vehicles such as the RSI Ursa can report actor.seated without vehicle.state until powered on:
// wait briefly for the real identity, then board with a generic VEHICLE card and live-upgrade on arrival.
const SEAT_BOARD_WAIT_MS = 1700;
function cancelBoardWeb() {
  const b = S.fx.board; if (!b) return;
  b.at = 0; b.hold = false; b.doneAt = 0; b.pending = false; b.enterAt = 0; b.pendingAt = 0; b.progAtDone = 1;
}
function boardWaitingWeb(t) {
  if (S.preview || !S.connected) return false;
  const b = S.fx.board;
  // Android mode(): MODE_WAIT while boarding only for boardPending / boardHold — never for a bare
  // enterAt clock (that one is set by any seated transition, e.g. the very first frame after boot).
  return !!(b && b.pending);
}
/** Live telemetry, no vehicle, nobody seated or on foot (main menu / loading): Android mode() → MODE_WAIT. */
function idleWaitingWeb() {
  if (S.preview || !S.connected || !S.snap) return false;
  const ls = String(S.liveStatus || '').toLowerCase();
  if (ls && ls !== 'live' && ls !== 'connecting') return false;
  const s = S.snap;
  if (s.hasVehicle || seated(s) || onFoot(s)) return false;
  if (S.fx.board && (S.fx.board.pending || S.fx.board.leaveAt)) return false;
  return S.mode === 'ship';
}
const EXIT_MIN_MS_WEB = 800, EXIT_MAX_MS_WEB = 1800, EXIT_STALE_MS_WEB = 8000;
/** Returns the leaving-seat WAITING stage ('seat' first 200 ms then 'leaving'), or null when done. */
function leavingWaitWeb(t) {
  if (S.preview || !S.connected) return null;
  const b = S.fx.board; if (!b || !b.leaveAt) return null;
  const el = t - b.leaveAt;
  if (el > EXIT_STALE_MS_WEB) { b.leaveAt = 0; b.leaveByVeh = false; return null; }
  if (el < EXIT_MIN_MS_WEB) return el < 200 ? 'seat' : 'leaving';
  const s = S.snap;
  if (s && s.hasActor) {
    const stillSeated = seated(s);
    if (!stillSeated) return null;                 // tickLeavingWeb hands over to player mode
    // SEATED without vehicle.state: the exit is in progress — stay on WAITING (never snap back to
    // the seat-only vehicle panel). If the vehicle frame returns after a vehicle-loss trigger the
    // drop was a short telemetry blip → resume 载具模式 after 600 ms. LEAVE_SEAT / standing exits
    // are never cancelled by a stale vehicle frame.
    if (stillSeated && s.hasVehicle && !s.groundSynthetic) {
      if (b.leaveByVeh && el > 600) { b.leaveAt = 0; b.leaveByVeh = false; return null; }
      return 'leaving';
    }
    return 'leaving';
  }
  return el < EXIT_STALE_MS_WEB ? 'leaving' : null;
}
/** After the exit beat, hand over to player mode as soon as the character is on foot. */
function tickLeavingWeb(t) {
  if (S.preview || !S.connected) return;
  const b = S.fx.board; if (!b || !b.leaveAt) return;
  const el = t - b.leaveAt; if (el < EXIT_MIN_MS_WEB) return;
  const s = S.snap;
  if (!s || !s.hasActor) return;
  if (seated(s)) {
    // Vehicle frame returned after a vehicle-loss trigger: short blip → resume 载具模式.
    if (s.hasVehicle && !s.groundSynthetic && b.leaveByVeh && el > 600) { b.leaveAt = 0; b.leaveByVeh = false; }
    return;
  }
  b.leaveAt = 0; b.leaveByVeh = false;
  if (S.mode !== 'player') switchMode('player');
}
function seatRoleToken(tok) {
  const t = String(tok || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  if (!t || /^\d+$/.test(t)) return true;
  return ['seat','pilot','copilot','co','driver','driverseat','gunner','operator','turret','remote','passenger','crew','control','left','right','front','rear','main','top','bottom','entry','exit','suit','seatdashboard','seatdash','dashboard'].includes(t);
}
/** Official 5.x telemetry sometimes reports a pilot-seat class suffix such as
 *  RSI_Aurora_Mk2_SeatDashboard / RSI_Galaxy_Pilot_SeatDashboard. Strip those internal role tokens
 *  so class/model names and the boarding card stay clean (AURORA MK2 / RSI_Aurora_Mk2). */
function normalizeVehicleClassWeb(raw) {
  const c = String(raw || '').trim();
  if (!c) return '';
  const parts = c.split('_');
  let end = parts.length;
  while (end > 1 && seatRoleToken(parts[end - 1])) end--;
  return end === parts.length ? c : parts.slice(0, end).join('_');
}
function normalizeVehicleNameWeb(raw) {
  let s = String(raw || '').replace(/\n/g, ' ').trim();
  if (!s) return '';
  // strip trailing "Pilot SeatDashboard" / "SeatDashboard" / "Dashboard" fragments (space or underscore)
  let prev;
  do {
    prev = s;
    s = s.replace(/[\s_-]*(?:pilot[\s_-]*)?(?:seat[\s_-]*dashboard|seatdashboard|seat[\s_-]*dash|dashboard)\s*$/i, '').trim();
  } while (s && s !== prev);
  return s;
}
/** Recover {name, maker, cls} from a seat label like RSI_Ursa_Driver → Ursa / RSI / RSI_Ursa. */
function seatLabelIdentityWeb(seatRaw) {
  const seat = String(seatRaw || '').trim();
  if (!seat) return null;
  const parts = seat.split('_'); let end = parts.length;
  while (end > 0 && seatRoleToken(parts[end - 1])) end--;
  if (end < 2) return null;
  const code = parts[0].toUpperCase();
  const cls = [code, ...parts.slice(1, end)].join('_');
  const name = parts.slice(1, end).map(w => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase()).join(' ');
  return { name, maker: code, cls };
}
/** Seat-only vehicles have no vehicle.state yet — backfill their real identity onto the snapshot. */
function applySeatIdentityWeb(snap) {
  if (!snap || snap.hasVehicle) return;
  const nm = String(snap.shipName || '').trim(), mk = String(snap.shipMaker || '').trim(), cl = String(snap.shipClass || '').trim();
  if (nm || mk || cl) return;
  const id = seatLabelIdentityWeb(snap.seatName);
  if (!id) return;
  snap.shipName = id.name; snap.shipMaker = id.maker; snap.shipClass = id.cls;
}
// Ground telemetry frequently omits power / flight / shields / health / lights / door locks. This
// local model mirrors the pilot's presses so the one-key start, speedometer, side buttons, centre
// readouts and star bar all behave like a ship; a real power block always wins.
let groundSimActiveWeb = false, groundSimKeyWeb = '';
const GROUND_POWER_KEYS = ['pwr', 'wpn', 'thr', 'shld', 'cool', 'life', 'grav', 'radr', 'emit'];
const groundSimWeb = { pwr: false, wpn: false, thr: false, shld: false, cool: false, life: false, grav: false, radr: false, emit: false, lights: false, doorLock: '', doorOpen: '', portLock: '' };
let lightsOptWeb = { active: false, val: false, at: 0 };
let doorOptWeb = { active: false, lock: '', open: '', at: 0 };
let portOptWeb = { lock: '', shipKey: '', at: 0 };
// 17.0.0 final: door state is driven by the game's doors.openState; when telemetry gives no usable
// value the doors count as CLOSED. 开启/关闭 are one-way process keys (like the landing gear): the
// pressed key shows a BUSY animation until telemetry confirms or the ~2.4 s travel finishes.
function doorNowWeb(s, t) {
  const now = t || Date.now();
  const sk = s ? (String(s.shipName || '') + '|' + String(s.shipClass || '') + '|' + String(s.shipType || '')) : '';
  if (doorLocalWeb.shipKey !== sk) { doorLocalWeb = { state: 'CLOSED', at: 0, shipKey: sk }; doorAnimWeb.target = ''; doorAnimWeb.at = 0; }
  const raw = s && s.hasDoors ? String(s.doorOpen || '').toUpperCase() : '';
  const telKnown = raw !== '';
  const telActual = (raw.includes('OPEN') && !raw.includes('CLOSED')) ? 'OPENED' : 'CLOSED';
  if (doorAnimWeb.target) {
    const el = now - doorAnimWeb.at;
    if (el < 3000) {
      return { state: doorAnimWeb.target === 'OPENED' ? 'OPENING' : 'CLOSING', target: doorAnimWeb.target, anim: i_true(), actual: telActual };
    }
    // travel finished: the pressed key becomes lit (active) and stays until the other key is pressed
    doorLocalWeb.state = doorAnimWeb.target; doorLocalWeb.at = now;
    doorAnimWeb.target = ''; doorAnimWeb.at = 0;
  }
  if (telKnown && telActual !== doorLocalWeb.state && (now - doorLocalWeb.at) > 6000) doorLocalWeb.state = telActual;
  else if (telKnown && telActual === doorLocalWeb.state) doorLocalWeb.at = now;
  return { state: doorLocalWeb.state, target: '', anim: false, actual: telActual };
}
function i_true() { return true; }
let doorLocalWeb = { state: 'CLOSED', at: 0, shipKey: '' };
const doorAnimWeb = { target: '', at: 0 };

function groundSimWebAll(on) {
  for (const k of GROUND_POWER_KEYS) groundSimWeb[k] = !!on;
  if (!on) groundSimWeb.lights = false;
}
function applyGroundLocalWeb(snap) {
  const g = groundSimWeb, N = 'ANNUNCIATOR_STATE_NOMINAL', O = 'ANNUNCIATOR_STATE_OFF';
  snap.hasPower = true;
  snap.pwPwr = g.pwr; snap.pwWpn = g.wpn; snap.pwThr = g.thr; snap.pwShld = g.shld;
  snap.pwCool = g.cool; snap.pwQdrv = false; snap.pwRadr = g.radr; snap.pwLife = g.life;
  snap.pwGrav = g.grav; snap.pwEmit = g.emit;
  snap.annPwr = g.pwr ? N : O; snap.annWpn = g.wpn ? N : O; snap.annThr = g.thr ? N : O;
  snap.annShld = g.shld ? N : O; snap.annCool = g.cool ? N : O; snap.annRadr = g.radr ? N : O;
  snap.annQdrv = O; snap.annProx = N; snap.annHit = N; snap.annMisl = g.wpn ? N : O;
  snap.hasLights = true; snap.lightsOn = !!g.lights;
  if (g.doorLock) {
    snap.hasDoors = true; snap.doorLock = g.doorLock; snap.doorOpen = g.doorOpen || 'CLOSED';
  }
}
function prepareGroundSnapWeb(snap) {
  if (!snap) return;
  if (!isGroundVehicleWeb(snap)) { groundSimActiveWeb = false; groundSimKeyWeb = ''; return; }
  if (!snap.hasVehicle) {
    if (!String(snap.shipName || '').trim() && !String(snap.shipClass || '').trim()) return;
    snap.seatOnly = false; snap.hasVehicle = true; snap.groundSynthetic = true; snap.shipType = 'VEHICLE_TYPE_GROUND';
  }
  const key = (String(snap.shipClass || '') + '|' + String(snap.shipName || '')).trim().toLowerCase();
  if (key !== groundSimKeyWeb) {
    groundSimKeyWeb = key;
    groundSimWebAll(false);
    groundSimWeb.doorLock = ''; groundSimWeb.doorOpen = ''; groundSimWeb.portLock = '';
    groundSimActiveWeb = false;
  }
  if (!snap.hasPower && !snap.groundSynthetic) {
    // Some ground vehicles omit the power block even while already switched on: positive speed,
    // live lights, or positive shields / NOMINAL lamp prove power; an explicit OFF lamp (keyboard U)
    // switches the local ground model back off.
    const ap = String(snap.annPwr || '').toUpperCase();
    const annNominal = ap.indexOf('NOMINAL') >= 0;
    const annOff = ap.endsWith('_OFF');
    const poweredHint = annNominal || (snap.hasSpeed && snap.speed > 0.5) || (snap.hasLights && snap.lightsOn) || (snap.hasShield && snap.shieldLevel > 0.05);
    if (poweredHint) {
      for (const k of GROUND_POWER_KEYS) groundSimWeb[k] = true;
      if (snap.hasLights && snap.lightsOn) groundSimWeb.lights = true;
      groundSimActiveWeb = true;
    } else if (annOff && groundSimActiveWeb) {
      for (const k of GROUND_POWER_KEYS) groundSimWeb[k] = false;
      groundSimWeb.lights = false;
    }
  }
  if (!snap.hasPower || snap.groundSynthetic) { groundSimActiveWeb = true; applyGroundLocalWeb(snap); }
  else {
    // A real power block is authoritative and also mirrors into the local ground model so a later
    // seat-only/synthetic frame never reverts to a stale on/off state (keyboard U stays in sync).
    groundSimActiveWeb = false;
    const on = powerOn(snap);
    for (const k of GROUND_POWER_KEYS) groundSimWeb[k] = on;
    if (snap.hasLights) groundSimWeb.lights = !!snap.lightsOn;
  }
  if (groundSimActiveWeb) {
    snap.hasLights = true; snap.lightsOn = !!groundSimWeb.lights;
    if (groundSimWeb.doorLock) { snap.hasDoors = true; snap.doorLock = groundSimWeb.doorLock; snap.doorOpen = groundSimWeb.doorOpen || 'CLOSED'; }
  }
  if (groundSimWeb.portLock) { snap.hasPortLock = true; snap.portLock = groundSimWeb.portLock; }
  if (!snap.hasHealth) { snap.hasHealth = true; snap.health = 1; }
  const power = powerOn(snap) && snap.pwShld;
  if (!snap.hasShield || ((!snap.shieldFaces || !snap.shieldFaces.length) && !(snap.shieldLevel > 0))) {
    const lv = power ? 1 : 0;
    snap.hasShield = true; snap.shieldLevel = lv; snap.shieldAvg = lv; snap.shieldFaces = [lv];
  }
  if (!snap.hasSpeed) { snap.hasSpeed = true; snap.speed = 0; }
  if (!snap.hasRadarAlt) { snap.hasRadarAlt = true; snap.radarAlt = 0; }
  if (!snap.hasAltitude) { snap.hasAltitude = true; snap.altitude = 0; }
}
function normalizeGroundSnapWeb(snap) { prepareGroundSnapWeb(snap); }
function groundSimWebAction(id) {
  if (!id || !S.snap || !isGroundVehicleWeb(S.snap)) return false;
  const g = groundSimWeb;
  // Ground port locks are a separate local indicator from door locks; the click path sends the
  // official port action on the wire and mirrors the port state independently.
  if (id === 'v_unlock_all_ports') { g.portLock = 'UNLOCKED'; S.snap.hasPortLock = true; S.snap.portLock = g.portLock; return true; }
  if (id === 'v_lock_all_ports') { g.portLock = 'LOCKED'; S.snap.hasPortLock = true; S.snap.portLock = g.portLock; return true; }
  if (id === 'v_toggle_all_portlocks') {
    g.portLock = g.portLock === 'UNLOCKED' ? 'LOCKED' : 'UNLOCKED';
    S.snap.hasPortLock = true; S.snap.portLock = g.portLock; return true;
  }
  if (!groundSimActiveWeb) return false;
  switch (id) {
    case '__start': case 'v_flightready': case 'v_power_set_on': groundSimWebAll(true); break;
    case 'v_power_toggle': groundSimWebAll(!g.pwr); break;
    case 'v_power_set_off': groundSimWebAll(false); break;
    case 'v_power_toggle_weapons': g.wpn = !g.wpn; break;
    case 'v_power_set_weapons_on': g.wpn = true; break;
    case 'v_power_set_weapons_off': g.wpn = false; break;
    case 'v_power_toggle_thrusters': g.thr = !g.thr; break;
    case 'v_power_set_thrusters_on': g.thr = true; break;
    case 'v_power_set_thrusters_off': g.thr = false; break;
    case 'v_power_toggle_shields': g.shld = !g.shld; break;
    case 'v_power_set_shields_on': g.shld = true; break;
    case 'v_power_set_shields_off': g.shld = false; break;
    case 'v_power_toggle_lifesupport': g.life = !g.life; break;
    case 'v_power_set_lifesupport_on': g.life = true; break;
    case 'v_power_set_lifesupport_off': g.life = false; break;
    case 'v_power_toggle_coolers': g.cool = !g.cool; break;
    case 'v_power_set_coolers_on': g.cool = true; break;
    case 'v_power_set_coolers_off': g.cool = false; break;
    case 'v_lights': g.lights = g.pwr && !g.lights; break;
    case 'v_lights_on': g.lights = g.pwr; break;
    case 'v_lights_off': g.lights = false; break;
    case 'v_unlock_all_doors': g.doorLock = 'UNLOCKED'; break;
    case 'v_lock_all_doors': g.doorLock = 'LOCKED'; break;
    case 'v_toggle_all_doorlocks': g.doorLock = g.doorLock === 'UNLOCKED' ? 'LOCKED' : 'UNLOCKED'; break;
    case 'v_open_all_doors': g.doorOpen = 'OPENED'; break;
    case 'v_close_all_doors': g.doorOpen = 'CLOSED'; break;
    case 'v_toggle_all_doors': g.doorOpen = g.doorOpen === 'OPENED' ? 'CLOSED' : 'OPENED'; break;
    default: return false;
  }
  applyGroundLocalWeb(S.snap);
  const power = powerOn(S.snap) && S.snap.pwShld;
  if (S.snap.hasShield) { S.snap.shieldLevel = power ? 1 : 0; S.snap.shieldAvg = S.snap.shieldLevel; S.snap.shieldFaces = [S.snap.shieldLevel]; }
  return true;
}
/** Ground vehicles respond to door actions, not ship-only port actions. Port-lock buttons
 *  always resolve to the equivalent door action on the wire; local port indicators stay separate. */
function resolveGroundActionWeb(id) {
  // Ground vehicles use the same official port actions as ships: never remap ports to doors,
  // otherwise assembly-port buttons would toggle all doors instead of the vehicle's ports.
  return id;
}
/** Pure English model name for the boarding title card, e.g. ANVL_Paladin → PALADIN,
 *  ANVL_Paladin_Mk2 → PALADIN MK2, RSI_Ursa → URSA (uppercase card title). Localized
 *  vehicle.state.name (like "铁砧 圣骑士") is deliberately NOT used so the card never swaps. */
function classToModelNameWeb(raw) {
  const c = String(raw || '').trim(); if (!c) return '';
  const parts = c.split('_');
  let end = parts.length; while (end > 0 && seatRoleToken(parts[end - 1])) end--;
  if (end <= 0) return '';
  let start = 0;
  if (end >= 2 && /^[A-Z]{2,6}$/.test(parts[0])) start = 1;
  const out = [];
  for (let i = start; i < end; i++) {
    const tok = String(parts[i] || '').trim(); if (!tok) continue;
    out.push(tok.toUpperCase());
  }
  return out.join(' ').trim();
}
function hasCjkWeb(v) { return /[\u2E80-\u9FFF]/.test(String(v || '')); }
function genericBoardNameWeb(nm) {
  const v = String(nm || '').trim();
  return !v || /^vehicle$/i.test(v) || v === '载具' || v === '飞行器';
}
/** Resolve the piloted vehicle's boarding identity (real vehicle.state first, seatName fallback). */
function boardingIdentityWeb(snap) {
  if (!snap) return null;
  let nm = normalizeVehicleNameWeb(snap.shipName || ''), mk = String(snap.shipMaker || '').trim(), cl = normalizeVehicleClassWeb(snap.shipClass || '');
  const model = classToModelNameWeb(cl);
  if (model) return { name: model, maker: mk, cls: cl };
  if (hasCjkWeb(nm)) nm = '';
  if ((nm || mk || cl) && (nm || cl)) return { name: nm, maker: mk, cls: cl };
  const fromSeat = seatLabelIdentityWeb(snap.seatName);
  if (fromSeat) return fromSeat;
  const ls = S.fx.lastShip;
  if (ls && ls.name && ls.at && Date.now() - ls.at < 12000) {
    const lm = classToModelNameWeb(ls.cls);
    if (lm) return { name: lm, maker: ls.maker || '', cls: ls.cls || '' };
    if (!hasCjkWeb(ls.name)) return { name: ls.name, maker: ls.maker || '', cls: ls.cls || '' };
  }
  return null;
}
/** Only fill a missing/generic fallback title once. An established English model name is frozen,
 *  so the card can never flash a second localized name right before the panel appears. */
function refreshBoardWeb(snap) {
  const b = S.fx.board; if (!b || !b.hold || !b.at || !snap) return;
  if (!genericBoardNameWeb(b.name)) return;
  const id = boardingIdentityWeb(snap); if (!id) return;
  const nm = String(id.name || '').replace(/\n/g, ' ').trim();
  if (!nm || genericBoardNameWeb(nm)) return;
  b.name = nm;
}
/** Drives the waiting→boarding→vehicle clock; called from payload handling and every animation frame. */
function tickBoardClock(t) {
  if (S.preview) return;
  const b = S.fx.board; if (!b) return;
  const snap = S.snap;
  if (b.pending && b.enterAt && S.connected && snap && snap.bridgeStatus === 'live') {
    const id = boardingIdentityWeb(snap);
    const identified = !!(id && (String(id.name || '').trim() || String(id.cls || '').trim()));
    const seatedFallback = !!(snap.hasActor && seated(snap));
    const waitMs = identified ? WAIT_BEFORE_BOARD_MS : SEAT_BOARD_WAIT_MS;
    if ((identified || seatedFallback) && t - b.enterAt >= waitMs) {
      startBoardWeb(identified ? id.name : 'VEHICLE', identified ? id.maker : snap.shipMaker, identified ? id.cls : snap.shipClass, t);
    }
  }
  if (b.hold && b.at) {
    if (snap) refreshBoardWeb(snap);
    if (t - b.at >= BOARD_MS) {
      // 2.5 s: stay at 99% until a populated vehicle panel is available (or the final safety cap),
      // so an empty no-power panel can never flash before the real one. Seat-only ground vehicles
      // whose identity came from the seat label already have the dedicated degraded panel.
      if (boardInfoReadyWeb(snap) || t - b.at >= BOARD_MAX_MS) {
        b.progAtDone = 1; b.hold = false; b.doneAt = t; b.fromPlayer = false; // boarding finished → exits can be tracked again
        if (S.mode !== 'ship') switchMode('ship');
      }
    }
  }
  // finished card (100% reached, fade-out elapsed) → clear the clock here too, so the state machine
  // does not depend on drawBoardingWeb() having run.
  if (b.at && !b.hold && b.doneAt && t - b.doneAt >= BOARD_FADE_MS) { b.at = 0; b.hold = false; b.doneAt = 0; b.fromPlayer = false; }
}
function boardInfoReadyWeb(snap) {
  if (!snap) return false;
  const id = boardingIdentityWeb(snap);
  if (!id || !(String(id.name || '').trim() || String(id.cls || '').trim())) return false;
  // A real vehicle.state frame is required. Seat-only and synthesized ground snapshots stay at
  // 99% silently until the real telemetry panel arrives.
  return !!snap.hasVehicle;
}
function boardActiveWeb(t) {
  const b = S.fx.board;
  if (!b.at) return false;
  if (b.hold) {
    if (t - b.at > BOARD_MAX_MS) { b.hold = false; b.doneAt = t; b.progAtDone = 1; }
    else return true;
  }
  if (b.doneAt) {
    if (t - b.doneAt < BOARD_FADE_MS) return true;
    b.at = 0; b.hold = false; b.doneAt = 0; return false;
  }
  b.at = 0; return false;
}
function startBoardWeb(name, maker, cls, at) {
  const b = S.fx.board;
  const realName = name ? String(name).trim() : '';
  const t0 = at || Date.now();
  // continue an in-flight card (never restart the 2.5 s clock); otherwise start fresh
  const cont = !!(b.hold && b.at);
  if (!cont) {
    b.at = t0; b.hold = true; b.doneAt = 0; b.progAtDone = 0; b.name = ''; b.maker = ''; b.cls = '';
  }
  b.pending = false; b.enterAt = 0; b.pendingAt = 0; b.leaveAt = 0; b.leaveByVeh = false;
  const cleanName = normalizeVehicleNameWeb(realName), cleanCls = normalizeVehicleClassWeb(cls || '');
  if (cleanName && !(cont && !genericBoardNameWeb(b.name))) b.name = cleanName;
  if (!cont) {
    if (maker && String(maker).trim()) b.maker = String(maker).trim();
    if (cleanCls) b.cls = cleanCls;
  }
  if (!b.maker && maker && String(maker).trim()) b.maker = String(maker).trim();
  if (!b.cls && cleanCls) b.cls = cleanCls;
  b.key = S.followTheme ? detectBrand(b.maker, b.cls) : S.themeKey;
}
function drawBoardingWeb(t) {
  const b = S.fx.board;
  if (!b.at) return;
  const el = t - b.at; if (el < 0) return;
  let out = 0;
  if (!b.hold) {
    const fe = t - b.doneAt; if (fe < 0 || fe >= BOARD_FADE_MS) { b.at = 0; b.doneAt = 0; return; }
    out = fxSmooth(clamp01(fe / BOARD_FADE_MS));
  }
  const base = BRAND_MAP[b.key] || BRAND_MAP.RSI;
  const bp = paletteFromBrand(base);
  const W = S.W, DH = S.DH, cx = W / 2, cy = DH * 0.46;
  const inA = fxSmooth(clamp01(el / 180));
  const ga = inA * (1 - out); if (ga <= 0.003) return;
  const br = fxWave(t, 2600, 0);
  ctx.save(); ctx.globalAlpha *= ga;
  rr(0, 0, W, DH, 0, argb(bp.bg, 1));
  try {
    const rg = ctx.createRadialGradient(cx, cy, Math.max(W, DH) * 0.06, cx, cy, Math.max(W, DH) * 0.62);
    rg.addColorStop(0, argb(bp.mint, 0.18 + 0.09 * br)); rg.addColorStop(0.46, argb(bp.panel2, 0.14)); rg.addColorStop(1, argb(bp.bg, 0));
    ctx.fillStyle = rg; ctx.fillRect(0, 0, W, DH);
  } catch (_) {}
  // giant brand monogram ghost drifting behind the title — always the piloted ship's manufacturer,
  // never the selected theme; shares WAITING page's full-band marquee + slow 8.4 s dark breathing
  const mono = String(detectBrand(b.maker, b.cls)).toUpperCase();
  drawGiantMarqueeWeb(mono, t, bp.mint);
  // counter-rotating arcs
  const rr0 = Math.min(W * 0.42, DH * 0.60);
  const rotA = (t % 24000) / 24000 * Math.PI * 2;
  arc(cx, cy, rr0, rotA, rotA + 96 * Math.PI / 180, argb(bp.mint, 0.28), 2.2);
  arc(cx, cy, rr0, rotA + Math.PI, rotA + Math.PI + 46 * Math.PI / 180, argb(bp.mint, 0.18), 1.8);
  const rotB = -rotA * 0.6;
  arc(cx, cy, rr0 * 0.78, rotB, rotB + 120 * Math.PI / 180, argb(bp.line2, 0.45), 1.6);
  arc(cx, cy, rr0 * 0.78, rotB + 200 * Math.PI / 180, rotB + 260 * Math.PI / 180, argb(bp.mint, 0.16), 1.6);
  // letterbox bars + scrolling micro ticks
  const barH = DH * 0.052, slide = fxOutCubic(clamp01(el / 340)), topH = barH * slide;
  rr(0, 0, W, topH, 0, argb(bp.panel, 1)); line(0, topH, W, topH, argb(bp.mint, 0.55), 1.6);
  const botY = DH - topH;
  rr(0, botY, W, topH, 0, argb(bp.panel, 1)); line(0, botY, W, botY, argb(bp.mint, 0.55), 1.6);
  const tickShift = (t * 0.045) % 34;
  if (topH > 4) for (let x = -tickShift; x < W; x += 34) {
    const a = 0.27 + 0.23 * fxHash((Math.round(x + tickShift) * 13 + 7) | 0);
    line(x, topH - 5, x + 12, topH - 5, argb(bp.mint, a), 1.6);
    line(x + 8, botY + 5, x + 20, botY + 5, argb(bp.mint, a), 1.6);
  }
  if (topH > barH * 0.7) {
    const ts = Math.max(11, barH * 0.40);
    txt(String(base.en || base.key).toUpperCase(), 30, topH * 0.52, ts, argb(bp.mint, 0.92), 'left', true, true);
    txt('BOARDING SEQUENCE', W - 30, topH * 0.52, ts, argb(bp.cream, 0.82), 'right', false, true);
    const bs = Math.max(10, barH * 0.34);
    txt('STARBOX  //  BOARDING LINK', 30, botY + topH * 0.52, bs, argb(bp.dim, 0.86), 'left', false, true);
    txt(String(b.cls || '').toUpperCase(), W - 30, botY + topH * 0.52, bs, argb(bp.dim, 0.86), 'right', false, true);
  }
  const cb = fxWave(t, 2200, 0);
  brackets(18, 18, W - 36, DH - 36, 54, argb(bp.mint, 0.2 + 0.2 * cb), 2);
  // hero: the English ship name, as large as the screen allows
  let nm = String(b.name || '').replace(/\n/g, ' ').trim(); if (!nm) nm = 'BOARDING';
  nm = nm.toUpperCase();
  const maxW = W * 0.86;
  let size = Math.min(300, DH * 0.30);
  while (size > 60 && measureT(nm, size, true, true) > maxW) size *= 0.94;
  const nw = measureT(nm, size, true, true);
  const titleY = cy;
  const bpv = fxOutCubic(clamp01((el - 120) / 380));
  if (bpv > 0.001) {
    const by0 = titleY - size * 0.66 + (1 - bpv) * 14;
    const brandLine = (String(base.en || base.key) + '   //   ' + String(base.cn || '')).toUpperCase();
    txt(brandLine, cx, by0, Math.min(19, (maxW / Math.max(1, measureT(brandLine, 19, true, false))) * 19), argb(bp.mint, 0.94 * bpv), 'center', true, true);
    line(cx - 26 * bpv, by0 + 16, cx + 26 * bpv, by0 + 16, argb(bp.hot, 0.78 * bpv), 2);
  }
  const tp = fxOutCubic(clamp01((el - 170) / 480));
  if (tp > 0.001) {
    ctx.save(); ctx.beginPath(); ctx.rect(cx - maxW / 2 - 24, titleY - size * 0.62, maxW + 48, size * 1.24); ctx.clip();
    const dy = (1 - tp) * size * 0.64;
    txt(nm, cx, titleY + dy, size, argb(bp.cream, 1), 'center', true, true, 'middle');
    ctx.restore();
  }
  // light band sweeps across the settled letters once
  const sp = clamp01((el - 620) / 560);
  if (sp > 0 && sp < 1 && tp > 0.99) {
    const bandW = Math.max(58, nw * 0.12);
    const bx = (cx - nw / 2) - bandW + (nw + bandW * 2) * fxOutCubic(sp);
    const cl = Math.max(cx - nw / 2 - 4, bx - bandW * 0.5), cr = Math.min(cx + nw / 2 + 4, bx + bandW * 0.5);
    if (cr > cl) {
      ctx.save(); ctx.beginPath(); ctx.rect(cl, titleY - size * 0.62, cr - cl, size * 1.24); ctx.clip();
      txt(nm, cx, titleY, size, argb(lighten(bp.cream, 0.75), 1), 'center', true, true, 'middle');
      ctx.restore();
    }
  }
  // accent rules grow from the centre
  const up = fxOutCubic(clamp01((el - 460) / 360));
  if (up > 0.001) {
    const hw = (nw * 0.5 + 30) * up, uy = titleY + size * 0.46;
    line(cx - hw, uy, cx - 10, uy, argb(bp.mint, 0.92), 2.6);
    line(cx + 10, uy, cx + hw, uy, argb(bp.mint, 0.92), 2.6);
    circle(cx - hw, uy, 3.4 + 1.2 * br, argb(bp.hot, 0.96));
    circle(cx + hw, uy, 3.4 + 1.2 * br, argb(bp.hot, 0.96));
  }
  const zp = fxOutCubic(clamp01((el - 520) / 360));
  if (zp > 0.001) {
    const sub = String(base.cn || '') + (b.cls ? '  ·  ' + b.cls : '');
    txt(sub, cx, titleY + size * 0.62, 16, argb(bp.dim, 0.92 * zp), 'center', false, false);
  }
  // segmented progress bar
  const pw = Math.min(W * 0.64, 980), px0 = cx - pw / 2, px1 = cx + pw / 2;
  const pby = Math.min(titleY + size * 0.62 + 76, DH - DH * 0.16);
  const pbarH = 12, bpp = fxOutCubic(clamp01(el / 260));
  if (bpp > 0.001) {
    brackets(px0 - 16, pby - 16, pw + 32, pbarH + 32, Math.max(4, 16 * bpp), argb(bp.line2, 0.82 * bpp), 1.6);
    const cells = 64, cw = pw / cells;
    // 2.5 s boarding animation: linear 0→99%, then hold at 99% until the populated vehicle panel
    // is ready; only then does the bar jump to 100% on the exact 载具模式 frame.
    const prog = b.hold ? clamp01(el / BOARD_MS) * 0.99 : 1;
    const lit = Math.floor(prog * cells), headX = px0 + prog * pw;
    for (let i = 0; i < cells; i++) {
      const x = px0 + i * cw, on = i < lit, head = i === lit;
      rr(x + 1.5, pby, cw - 3, pbarH, 1.5, head ? argb(mixColor(bp.hot, bp.cream, 0.6), 1) : (on ? argb(bp.mint, 0.92) : argb(bp.panel2, 0.82)));
    }
    for (let k = 1; k <= 5; k++) {
      const x1 = Math.max(px0, headX - k * 7), x0 = Math.max(px0, headX - (k + 1) * 7);
      if (x1 - x0 > 0.5) rr(x0 + 0.8, pby + 1.5, x1 - x0 - 1.6, pbarH - 3, 1.4, argb(lighten(bp.hot, 0.45), (150 - k * 26) / 255));
    }
    const swp = fxFrac(t / 1500), sx0 = px0 + swp * pw;
    for (let k = 0; k < 6; k++) {
      const xx = sx0 + k * 3.5;
      if (xx > px0 && xx < Math.min(px1, headX)) line(xx, pby - 2, xx, pby + pbarH + 2, argb(bp.cream, (100 - k * 15) / 255), 2);
    }
    const pbp = fxWave(t, 820, 0);
    circle(px0 - 26, pby + pbarH / 2, 7 + 5 * pbp, null, argb(bp.mint, 0.43 + 0.39 * pbp), 2);
    circle(px0 - 26, pby + pbarH / 2, 4, argb(bp.mint, 1));
    const st = !b.hold ? 'VEHICLE LINKED' : (el < BOARD_MS * 0.35 ? 'LINKING TELEMETRY' : (el < BOARD_MS * 0.72 ? 'SYNCING VEHICLE' : 'FINALIZING SEAT LINK'));
    txt(st + '...', px0, pby + pbarH + 38, 14, argb(bp.dim, 0.92), 'left', false, true);
    txt(Math.floor(prog * 100) + '%', px1, pby + pbarH + 38, 15, argb(bp.cream, 0.96), 'right', true, true);
  }
  ctx.restore();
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
  txt('星盒StarBox 17.0.6Beta', cx, cy - 22, 56, argb(pal.cream, 0.96), 'center', true, true);
  txt(T(brand.cn) + ' · ' + brand.en, cx, cy + 34, 20, argb(pal.mint, 0.92), 'center', true, false);
  const dots = '.'.repeat(1 + Math.floor((el % 1200) / 300));
  txt(T('正在连接桥接') + dots, cx, DH - 80, 16, argb(pal.dim, 0.9), 'center', false, false);
  // scanning line
  const sy = (el * 0.35) % DH;
  line(0, sy, W, sy, argb(pal.mint, 0.10), 2);
  ctx.restore();
}

// ------------------------------------------------------------------ waiting / disconnected screen (17.0.0)
/**
 * Shared giant background marquee for WAITING / DISCONNECTED / boarding: measured uppercase glyph
 * bounds fill the band from just below the star bar to the bottom edge; repeats with a wide gap,
 * drifts slowly left→right, stays dark (alpha 10..26) and breathes slowly in unison (8.4 s), no glow.
 */
function drawGiantMarqueeWeb(word, t, rgb) {
  if (!word) return;
  const W = S.W, DH = S.DH;
  const bandTop = L.notif.y + L.notif.h + 8, bandBottom = DH - 8;
  const bandH = Math.max(48, bandBottom - bandTop);
  ctx.save();
  // Measure with the alphabetic baseline: actualBoundingBoxAscent/Descent are relative to the
  // CURRENT textBaseline (a previous txt() call leaves it at 'middle', which splits the glyph box
  // wrongly and lifts the whole marquee ~130 px). Reset it before measuring.
  ctx.textBaseline = 'alphabetic'; ctx.textAlign = 'left';
  ctx.font = font(100, true, true);
  const m0 = ctx.measureText(String(word));
  const asc0 = (m0.actualBoundingBoxAscent > 0 ? m0.actualBoundingBoxAscent : 72);
  const desc0 = (m0.actualBoundingBoxDescent > 0 ? m0.actualBoundingBoxDescent : 0);
  const gh = Math.max(1, asc0 + desc0);
  // 20% smaller than the full band height. Lift the giant word so its visible glyph box is centred
  // on the screen horizontal axis (same centre as the foreground radar text), instead of the lower
  // [star bar bottom, bottom] band.
  const glyphH = bandH * 0.80, factor = glyphH / gh;
  // Axis of the marquee = the centre circle of the scene that is currently on screen (waiting
  // emblem or ship emblem), independent of viewport size / aspect ratio.
  const rc = S.ringC || { cx: L.cx, cy: L.cy };
  const centerY = rc.cy, centerX = rc.cx;
  const size = 100 * factor, baselineY = centerY + (asc0 - desc0) * 0.5 * factor;
  ctx.font = font(size, true, true);
  const tw = ctx.measureText(String(word)).width;
  if (!(tw > 1)) { ctx.restore(); return; }
  const gap = size * 0.62, unit = tw + gap;
  const speed = W * 0.020;                       // slightly quicker ticker: 20% of screen width / s
  const off = ((t * speed / 1000) % unit + unit) % unit;
  const breath = 0.5 + 0.5 * Math.sin(t / 8400 * Math.PI * 2);
  ctx.fillStyle = argb(rgb, (10 + 16 * breath) / 255);
  ctx.textAlign = 'left';
  ctx.textBaseline = 'alphabetic';
  // Draw the raw English marquee directly: these giant background words are explicitly excluded
  // from UI translation, and measuring/drawing the same string avoids metric/baseline drift.
  for (let x = centerX - tw / 2 - unit + off; x < W + tw; x += unit) {
    ctx.fillText(String(word), x, baselineY);
  }
  ctx.restore();
}
/** Centre circular radar identical in language to the player / vehicle screens. */
/** Centre emblem of the waiting / disconnected screen — Android drawEmblem() MODE_WAIT branch. */
function drawCenterRadarWeb(t, live) {
  const pal = P(), w = L.wait || { cx: L.cx, cy: L.cy, size: L.ringR * 2 };
  ORBIT_SCENE = 'wait';
  drawEmblemRings(w.cx, w.cy, w.size, t, 1, pal);
  drawEmblemWait(w.cx, w.cy, w.size, t, live, pal);
}
function drawSpectrumWeb(cx, y, w, t) {
  // Colours / bar count / scan marker match the Android waiting page exactly: single mint palette
  // with a sky contour, never amber/multi-colour.
  const pal = P(), bars = 76, bw = w / bars, x0 = cx - w / 2;
  line(cx - w / 2, y, cx + w / 2, y, argb(pal.line2, 0.75), 1.6);
  line(x0 - 16, y, x0, y, argb(pal.mint, 0.86), 3);
  line(x0 + w, y, x0 + w + 16, y, argb(pal.mint, 0.86), 3);
  const pts = [];
  for (let i = 0; i < bars; i++) {
    const ph = i * 0.37;
    const a = 0.5 + 0.5 * Math.sin(t / 260 + ph * 2.1);
    const b = 0.5 + 0.5 * Math.sin(t / 140 - ph * 3.3);
    const e = Math.sin(Math.PI * i / (bars - 1));
    const v = (0.30 * a + 0.70 * b) * (0.25 + 0.75 * e);
    const h = 5 + 52 * v, x = x0 + i * bw;
    rr(x + 1.2, y - h, Math.max(1, bw - 2.4), h * 1.34, 1.4, argb(pal.mint, (60 + 150 * v) / 255));
    pts.push([x, y - h - 8]);
  }
  if (pts.length > 1) {
    ctx.save(); ctx.strokeStyle = argb(pal.sky, 120 / 255); ctx.lineWidth = 1.5; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.stroke(); ctx.restore();
  }
  const sx = x0 + ((t / 2600) % 1) * w;
  line(sx, y - 62, sx, y + 22, argb(pal.cream, 150 / 255), 2);
}
function drawWaitingWeb(t, live, leaveStage) {
  // Android 17.0.0 drawWaiting() + drawEmblemFor(MODE_WAIT): the WAIT emblem sits at logoCx / logoCy
  // / logoSize (same centre & scale as the ship emblem), the giant word is centred on logoCy, and
  // the tag / pips / headline / hint block is laid out from infoY = max(midT + 30, radarTop - 88).
  const pal = P(), W = S.W, DH = S.DH, M = L.M || 18;
  const cx = L.cx, cy = L.cy, size = L.logoSize || (L.ringR * 2), R = size * 0.5;
  S.ringC = { cx, cy, r: R, k: clamp(R / 203, 1, 1.35) };
  // (the backdrop is already painted by draw() before this scene runs)
  const word = live ? 'WAITING' : 'DISCONNECTED';
  drawGiantMarqueeWeb(word, t, live ? pal.mint : pal.red);
  drawCenterRadarWeb(t, live);
  const radarTop = cy - size * 0.5;
  const infoY = Math.max((L.midT || 0) + 30, radarTop - 88);
  const b = S.fx.board || {};
  const entering = live && !leaveStage && b.enterAt > 0 && !b.at && !b.hold;
  const wcol = live ? pal.mint : pal.red;
  const tag = live
    ? (leaveStage ? (leaveStage === 'seat' ? 'NOT IN SEAT' : 'LEAVING SEAT') : (entering ? 'ENTERING VEHICLE' : 'WAITING'))
    : 'LINK LOST';
  const blink = live && !entering && !leaveStage ? (0.72 + 0.28 * fxWave(t, 1200, 0)) : 1;
  txt(tag, cx, infoY, 16.5, argb(wcol, (235 / 255) * blink), 'center', true, true);
  // five tiny progress dots sweeping left → right while waiting
  const dotStep = 16, dotY = infoY + 12, dot0 = cx - dotStep * 2;
  for (let i = 0; i < 5; i++) {
    const ph = fxFrac(t / 1400 - i * 0.12);
    const a = live ? 46 / 255 + (160 / 255) * Math.pow(Math.max(0, 1 - Math.abs(ph - 0.5) * 2), 3) : 36 / 255;
    circle(dot0 + i * dotStep, dotY, 2.2, argb(wcol, a));
  }
  const ls = String(S.liveStatus || '').toLowerCase();
  const why = live
    ? (leaveStage ? (leaveStage === 'seat' ? '当前不在驾驶位' : '正在离开驾驶位…')
      : (b.pending ? '已检测到进入载具，正在识别载具…' : (entering ? '正在进入驾驶位…' : '已在游戏内，但当前不在驾驶位')))
    : (ls === 'auth_error' ? '遥测口令被拒绝' : (ls === 'stale' ? '遥测数据停更' : (ls === 'offline' ? '游戏未运行或遥测未开启' : '未连接电脑桥接')));
  fitTxt(T(why), cx, infoY + 40, 26, 16, argb(pal.cream, 238 / 255), 'center', true, false, W * 0.8);
  fitTxt(T('点击中心雷达呼出语音播报 · 右上角「游戏连接」可填写桥接地址与遥测口令'), cx, infoY + 66, 13.5, 9.5, argb(pal.dim, 232 / 255), 'center', false, false, W * 0.86);
  // preview mode button: 断线页与等待页均显示，点击进入预览模式
  {
    const r = L.splash.preview, pr = S.pressed === '__preview', cut = 16;
    const fill = lighten(pal.bg, pr ? 0.72 : 0.62), stroke = lighten(pal.bg, 0.82);
    bevelBox(r.x - 3, r.y - 3, r.w + 6, r.h + 6, cut + 2, null, argb(stroke, (pr ? 80 : 52) / 255), 5);
    bevelBox(r.x, r.y, r.w, r.h, cut, argb(fill, (pr ? 255 : 235) / 255), stroke, pr ? 3.2 : 2);
    line(r.x + cut + 6, r.y + 7, r.x + cut + 24, r.y + 7, argb(stroke, 190 / 255), 1.5);
    line(r.x + r.w - cut - 6, r.y + r.h - 7, r.x + r.w - cut - 24, r.y + r.h - 7, argb(stroke, 190 / 255), 1.5);
    txt(T('预览模式'), r.x + r.w / 2, r.y + r.h * 0.48, 31, inkCss(1), 'center', true, false);
    txt('PREVIEW MODE', r.x + r.w / 2, r.y + r.h - 13, 12.5, inkCss(185 / 255), 'center', true, true);
    addHit('__preview', r);
  }
  if (live) {
    // waiting keeps its audio-spectrum waveform below the preview button when there is room
    const r = L.splash.preview;
    let sy = Math.min(DH - M - 44, cy + size * 0.5 + 122);
    if (sy - 66 < r.y + r.h + 8) sy = r.y + r.h + 76;
    if (sy - 66 >= r.y + r.h + 8 && sy + 24 <= DH - 2) drawSpectrumWeb(cx, sy, Math.min(W * 0.62, 920), t);
  }
}
function drawDisconnected(t) { drawWaitingWeb(t, false); }

// ------------------------------------------------------------------ top band
// 17.0.6Beta adjust (图2): 小队入口键（位于星动栏与游戏连接之间，96×96 方形）
function drawSquadTopBtn(t) {
  const pal = P(), r = L.squad, st = squadState();
  const joined = !!(st.room && Array.isArray(st.room.members));
  const alertN = joined ? st.room.members.filter(m => m && m.id !== st.selfId && (m.state === 'downed' || m.state === 'dead' || m.state === 'critical')).length : 0;
  const pr = S.pressed === '__squadopen' || S.overlays.squad;
  const pul = fxWave(t || Date.now(), 900, 0);
  const accCol = alertN ? mixColor(pal.red, pal.hot, 0.20) : pal.mint;
  bevelBox(r.x, r.y, r.w, r.h, 9, argb(pr ? pal.panel2 : (alertN ? mixColor(pal.panel, pal.red, 0.28) : pal.panel), 0.86), argb(pr || alertN ? accCol : pal.line2, alertN ? 0.55 + 0.40 * pul : 0.72), alertN ? 2.2 : 1.6);
  const cx = r.x + r.w / 2, cy = r.y + 31;
  ctx.strokeStyle = argb(accCol, 0.94); ctx.lineWidth = 2.2;
  ctx.beginPath(); ctx.moveTo(cx, cy - 2); ctx.lineTo(cx - 13, cy + 12); ctx.moveTo(cx, cy - 2); ctx.lineTo(cx + 13, cy + 12); ctx.stroke();
  circle(cx, cy - 5, 5.6, argb(accCol, 0.97)); circle(cx - 14, cy + 13, 4.6, argb(accCol, 0.86)); circle(cx + 14, cy + 13, 4.6, argb(accCol, 0.86));
  txt(T('小队'), cx, r.y + 72, 12, argb(alertN ? lighten(accCol, 0.3) : pal.dim, 0.95), 'center', true, false);
  if (joined) {
    const n = st.room.members.length, bw2 = 26, bx2 = r.x + r.w - bw2 - 4, by2 = r.y + 4;
    bevelBox(bx2, by2, bw2, 20, 6, argb(alertN ? pal.red : pal.mint, 0.94), null);
    txt(String(n), bx2 + bw2 / 2, by2 + 10.5, 12.5, argb(pal.bg, 0.98), 'center', true, false);
  }
  addHit('__squadopen', r);
}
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
    const waitingNow = boardWaitingWeb(S.lastNow || Date.now()) || !!leavingWaitWeb(S.lastNow || Date.now()) || idleWaitingWeb();
    const modeName = (!S.connected && !S.preview) ? T('连接断开') : (waitingNow ? T('等待中') : T(md === 'ship' ? '载具模式' : '玩家模式'));
    txt(modeName, r.x + 34, r.y + 27, 23, argb(pal.cream, 0.97), 'left', true, false);
    let delay = '— ms';
    if (!S.preview && s) delay = (s.ping >= 0 ? Math.round(s.ping) + ' ms' : '— ms');
    txt(T('延迟') + ' ' + delay, r.x + 16, r.y + 66, 20, argb(pal.dim, 0.95), 'left', true, false);
    addHit('__settings', r, { mode: 1 });
  }
  // 设置 button (replaces L); colour picker moved inside settings
  {
    const r = L.lang, pr = S.pressed === '__setopen' || S.overlays.settings;
    bevelBox(r.x, r.y, r.w, r.h, 9, argb(pr ? pal.panel2 : pal.panel, 0.86), argb(pr ? pal.mint : pal.line2, 0.72), 1.6);
    const cx = r.x + r.w / 2, cy = r.y + 36;
    ctx.strokeStyle = argb(pal.mint, 0.94); ctx.lineWidth = 2.4;
    ctx.beginPath(); ctx.arc(cx, cy, 9.5, 0, Math.PI * 1.7); ctx.stroke();
    for (let i = 0; i < 8; i++) { const a = i * Math.PI / 4; ctx.beginPath(); ctx.moveTo(cx + Math.cos(a) * 9.5, cy + Math.sin(a) * 9.5); ctx.lineTo(cx + Math.cos(a) * 14.5, cy + Math.sin(a) * 14.5); ctx.stroke(); }
    circle(cx, cy, 3, argb(pal.mint, 0.96));
    txt(T('设置'), cx, r.y + 72, 12, argb(pal.dim, 0.95), 'center', true, false);
    addHit('__setopen', r);
  }
  // notification bar is now the 星动栏 (Star Bar)
  drawStarBar(t);
  // 17.0.6Beta adjust (图2): 星动栏 → 小队键 → 游戏连接（正式版盒子，含标题/状态/信号条）
  drawSquadTopBtn(t);
  drawLinkBtn(s, t);
  if (S.preview) {
    const tip = T('当前为预览模式 · 点击中心圈设置语音播报（连接后自动同步）· 长按左上角模式区域退出');
    fitTxt(tip, L.notif.x + L.notif.w / 2, L.notif.y + L.notif.h + 16, 12.5, 9, argb(P().mint, 0.93), 'center', true, false, L.notif.w - 40);
  }
}
// ------------------------------------------------------------------ 星动栏 Star Bar (StarBoxVM)
// Replaces the notification centre completely. Purely a live display: shipbuilder highlight (looping
// MERIDIAN sheen), quantum jump (destination / ETA / real-time position bar), landing (AGL + animated
// gear), boost (real-time bar, orange under 25%), missile warning; hit flashes + small failure bubble.
function starEtaWeb(sec) {
  const v = Math.max(0, Math.ceil(Number(sec) || 0));
  return String(Math.floor(v / 60)).padStart(2, '0') + ':' + String(v % 60).padStart(2, '0');
}
function drawStarContentWeb(state, alpha, dy, key, bp, accent, hot, pal, t) {
  if (alpha <= 0.004) return;
  const r = L.notif, h = r.h, w = r.w, F = S.fx.star;
  const s = S.preview ? (S._demo || (S._demo = demoSnapshot())) : S.snap;
  const br = fxWave(t, 2400, 0);
  ctx.save(); ctx.globalAlpha *= alpha; ctx.translate(0, dy);
  if (state === 'maker' && key) {
    rr(r.x + 12, r.y + 17, 6, h - 34, 3, argb(accent, 0.62 + 0.32 * br));
    const ox = r.x + 30;
    const gv = isGroundVehicleWeb(s);
    const gn = s && s.shipName ? String(s.shipName).replace(/\n/g, ' ').trim() : '';
    const head = gv ? (gn ? gn.toUpperCase() + '  ·  VEHICLE' : '载具制造商  ·  VEHICLE MAKER')
      : '飞船制造商  ·  SHIP MANUFACTURER';
    if (gv) fitTxt(T(head), ox, r.y + h * 0.27, 11.5, 8.5, argb(pal.dim, 0.9), 'left', true, false, Math.max(70, w - 196));
    else txt(T(head), ox, r.y + h * 0.27, 11.5, argb(pal.dim, 0.9), 'left', true, false);
    txt(T(String(BRAND_MAP[key].cn || '')), r.x + w - 22, r.y + h * 0.27, 12, argb(mixColor(accent, pal.cream, 0.35), 0.94), 'right', true, false);
    const en = String(BRAND_MAP[key].en || key).toUpperCase();
    const maxW = Math.max(80, w - 152);
    let fs = Math.min(38, h * 0.42);
    while (fs > 12 && measureT(en, fs, true, false) > maxW) fs -= 0.7;
    const tw = measureT(en, fs, true, false), by = r.y + h * 0.62;
    txt(en, ox, by, fs, argb(mixColor(pal.cream, accent, 0.22), 0.97), 'left', true, false);
    const cyc = fxFrac(t / 3300);
    if (cyc > 0.18 && cyc < 0.50) {
      const sw = fxSmooth(clamp01((cyc - 0.18) / 0.32)), bandW = Math.max(56, tw * 0.16);
      const bx = ox - bandW + (tw + bandW * 2) * sw;
      const cl = Math.max(ox, bx - bandW / 2), cr = Math.min(ox + tw, bx + bandW / 2);
      if (cr > cl) {
        ctx.save(); ctx.beginPath(); ctx.rect(cl, by - fs * 0.64, cr - cl, fs * 1.28); ctx.clip();
        txt(en, ox, by, fs, argb(lighten(pal.cream, 0.7), 0.92), 'left', true, false);
        ctx.restore();
      }
    }
    const uw = Math.min(maxW, tw + 6), uy = r.y + h - 15;
    line(ox, uy, ox + uw * (0.72 + 0.28 * br), uy, argb(accent, 0.60), 1.6);
    circle(ox + uw * fxFrac(t / 2600), uy, 2.6, argb(hot, 0.95));
    const cw = 88, ch = 38, chx = r.x + w - 20 - cw, chy = r.y + 37;
    bevelBox(chx, chy, cw, ch, 10, argb(pal.bg, 0.72), argb(accent, 0.70), 1.4);
    txt(key, chx + cw / 2, chy + ch / 2, 19, argb(lighten(accent, 0.15), 0.98), 'center', true, false);
  } else if (state === 'quantum') {
    const dest = s && s.qDest && String(s.qDest).trim() ? String(s.qDest).trim() : '跃迁中';
    let progRaw;
    if (F.qTotal > 0.05 && s && s.hasEta) progRaw = clamp01(1 - s.eta / F.qTotal);
    else progRaw = clamp01((t - F.qAt) / 30000) * 0.9;
    F.prog += (progRaw - F.prog) * 0.14;
    const prog = clamp01(F.prog);
    txt('量子跃迁  ·  QUANTUM JUMP', r.x + 26, r.y + h * 0.27, 11.5, argb(pal.dim, 0.9), 'left', true, false);
    txt('→ ' + dest, r.x + 26, r.y + h * 0.61, 30, argb(pal.cream, 0.97), 'left', true, false);
    if (measureT('→ ' + dest, 30, true, false) > w - 246) fitTxt('→ ' + dest, r.x + 26, r.y + h * 0.61, 30, 15, argb(pal.cream, 0.97), 'left', true, false, Math.max(80, w - 246));
    txt('预计到达  ETA', r.x + w - 26, r.y + h * 0.27, 11.5, argb(pal.dim, 0.9), 'right', true, false);
    txt(s && s.hasEta ? starEtaWeb(s.eta) : '--:--', r.x + w - 26, r.y + h * 0.59, 26, argb(mixColor(accent, pal.cream, 0.25), 0.97), 'right', true, false);
    const bx0 = r.x + 26, bx1 = r.x + w - 26, bw = bx1 - bx0, pby = r.y + h - 31, ph = 8;
    rr(bx0, pby, bw, ph, 4, argb(pal.bg, 0.90), argb(pal.line2, 0.75), 1.2);
    const hx = bx0 + bw * prog;
    if (hx > bx0 + 1) {
      rr(bx0, pby, hx - bx0, ph, 4, argb(mixColor(accent, pal.cream, 0.20), 0.94));
      rr(Math.max(bx0, hx - 26), pby, hx - Math.max(bx0, hx - 26), ph, 4, argb(lighten(accent, 0.55), 0.90));
    }
    const sw = fxFrac(t / 1600), sx0 = bx0 + sw * bw;
    for (let k = 0; k < 5; k++) {
      const xx = sx0 + k * 3;
      if (xx > bx0 && xx < hx) line(xx, pby - 2, xx, pby + ph + 2, argb(pal.cream, (92 - k * 16) / 255), 1.6);
    }
    circle(bx0, pby + ph / 2, 4.2, argb(pal.dim, 0.95));
    const ep = 0.5 + 0.5 * fxWave(t, 1200, 0);
    circle(bx1, pby + ph / 2, 4 + 3.2 * ep, null, argb(accent, (165 - 120 * ep) / 255), 1.6);
    circle(bx1, pby + ph / 2, 3.6, argb(accent, 0.97));
    circle(hx, pby + ph / 2, 6.8, argb(pal.bg, 1));
    circle(hx, pby + ph / 2, 5.4, null, argb(pal.cream, 0.97), 2);
    txt('起点', bx0, r.y + h - 8, 9.5, argb(pal.dim, 0.85), 'left', false, false);
    txt('终点', bx1, r.y + h - 8, 9.5, argb(pal.dim, 0.85), 'right', false, false);
  } else if (state === 'landing') {
    const landed = !!(s && s.isLanded), hasAlt = !!(s && s.hasRadarAlt);
    const alt = landed ? 0 : (hasAlt ? Math.max(0, s.radarAlt) : 0);
    // 17.0.0 final: left readout mirrors the right gear block — one prominent line, same font
    // size / baseline / pulse: 距接触面距离：xxM (or --M while the radar-altitude sentinel is active)
    const apre = '距接触面距离：', alts = landed ? '0M' : (hasAlt ? Math.round(alt) + 'M' : '--M');
    const apulse = landed ? 1 : 0.82 + 0.18 * fxWave(t, 900, 0);
    const amax = Math.max(150, w * 0.36);
    let afs = Math.min(34, h * 0.42);
    while (afs > 16 && measureT(apre + alts, afs, true, false) > amax) afs -= 0.7;
    const ay = r.y + h * 0.62;
    txt(apre, r.x + 24, ay, afs, argb(pal.cream, 0.95), 'left', true, false);
    txt(alts, r.x + 24 + measureT(apre, afs, true, false), ay, afs, argb(accent, 0.98 * apulse), 'left', true, false);
    txt(landed ? '已着陆  ·  LANDED' : '雷达高度  ·  RADAR ALT', r.x + 24, r.y + h * 0.87, Math.min(12.5, h * 0.15), argb(mixColor(accent, pal.cream, 0.30), 0.90), 'left', true, false);
    const g = String(s && s.gear || '').toUpperCase();
    let gtxt, gsub, gcol;
    if (g.includes('DEPLOYING')) { gtxt = '展开'; gsub = '展开中  ·  DEPLOYING'; gcol = pal.lime; }
    else if (g.includes('DEPLOYED')) { gtxt = '展开'; gsub = '已放下  ·  DEPLOYED'; gcol = pal.lime; }
    else if (g.includes('RETRACTING')) { gtxt = '收回'; gsub = '收回中  ·  RETRACTING'; gcol = pal.orange; }
    else if (g.includes('RETRACTED')) { gtxt = '收回'; gsub = '已收起  ·  RETRACTED'; gcol = pal.orange; }
    else { gtxt = '—'; gsub = '状态未知  ·  UNKNOWN'; gcol = pal.dim; }
    const pulse = gcol === pal.dim ? 1 : 0.82 + 0.18 * fxWave(t, 900, 0);
    const pre = '起落架状态：', gmax = Math.max(140, w * 0.36);
    let gfs = Math.min(34, h * 0.42);
    while (gfs > 18 && measureT(pre + gtxt, gfs, true, false) > gmax) gfs -= 0.7;
    const pw = measureT(pre, gfs, true, false), vw = measureT(gtxt, gfs, true, false);
    const gx = r.x + w - 24 - (pw + vw), gy = r.y + h * 0.62;
    txt(pre, gx, gy, gfs, argb(pal.cream, 0.95), 'left', true, false);
    txt(gtxt, gx + pw, gy, gfs, argb(gcol, 0.98 * pulse), 'left', true, false);
    txt(gsub, r.x + w - 24, r.y + h * 0.87, Math.min(12.5, h * 0.15), argb(mixColor(gcol, pal.cream, 0.30), 0.90), 'right', true, false);
    const leftEnd = r.x + 24 + measureT(apre + alts, afs, true, false);
    if (gx - leftEnd > 140) {
      const cxk = r.x + w / 2, br2 = 0.5 + 0.5 * fxWave(t, 2600, 0), cyk = r.y + h / 2;
      const cfs = Math.min(20, Math.max(13, w * 0.022)), ccol = argb(mixColor(accent, pal.dim, 0.45), (72 + 78 * br2) / 255);
      txt('STARBOX', cxk, cyk + 4, cfs, ccol, 'center', true, false);
      const hw2 = Math.max(24, measureT('STARBOX', cfs, true, false) * 0.5 + 8 + 4 * br2);
      line(cxk - hw2, r.y + 22, cxk + hw2, r.y + 22, argb(accent, (34 + 40 * br2) / 255), 1.2);
      line(cxk - hw2, r.y + h - 18, cxk + hw2, r.y + h - 18, argb(accent, (34 + 40 * br2) / 255), 1.2);
      circle(cxk, r.y + 22, 1.8 + 1.0 * br2, argb(accent, (90 + 90 * br2) / 255));
    }
  } else if (state === 'boost') {
    const res = s && s.hasBoost ? clamp01(s.boostReserves) : 0;
    F.boost += (res - F.boost) * 0.18;
    const val = clamp01(F.boost), low = res < 0.25;
    const bcol = low ? pal.orange : accent;
    const pulse = low ? (0.55 + 0.45 * fxWave(t, 520, 0)) : 1;
    txt('加力  ·  BOOST', r.x + 26, r.y + h * 0.28, 13.5, argb(low ? pal.orange : pal.dim, 0.94), 'left', true, false);
    txt(Math.round(res * 100) + '%', r.x + w - 26, r.y + h * 0.32, 24, argb(low ? lighten(pal.orange, 0.25) : pal.cream, 0.98), 'right', true, false);
    const bx0 = r.x + 26, bx1 = r.x + w - 26, pby = r.y + h * 0.48, ph = 22;
    rr(bx0, pby, bx1 - bx0, ph, 6, argb(pal.bg, 0.90), argb(mixColor(bcol, pal.line2, 0.4), 0.80), 1.4);
    const hx = bx0 + (bx1 - bx0) * val;
    if (hx > bx0 + 1) {
      rr(bx0, pby, hx - bx0, ph, 6, argb(mixColor(bcol, pal.bg, 0.12), (195 + 50 * pulse) / 255));
      rr(Math.max(bx0, hx - 30), pby, hx - Math.max(bx0, hx - 30), ph, 6, argb(lighten(bcol, 0.55), 0.93));
      ctx.save(); ctx.beginPath(); ctx.rect(bx0, pby, hx - bx0, ph); ctx.clip();
      const off = fxFrac(t / 700) * 24;
      for (let sx = bx0 - 40 + off; sx < hx; sx += 24) line(sx, pby + ph, sx + 14, pby, argb(pal.bg, 0.28), 4);
      ctx.restore();
    }
    for (let i = 1; i < 10; i++) {
      const tx = bx0 + (bx1 - bx0) * i / 10;
      line(tx, pby - 3, tx, pby + ph + 3, argb(pal.line2, 0.49), 1.2);
    }
    circle(hx, pby + ph / 2, 5.8, argb(pal.bg, 1));
    circle(hx, pby + ph / 2, 5, null, argb(lighten(bcol, 0.5), 0.97), 2);
    if (low) txt('加力不足', r.x + w - 26, r.y + h - 9, 10.5, argb(pal.orange, (175 + 75 * pulse) / 255), 'right', true, false);
  } else if (state === 'missile') {
    const strobe = 0.5 + 0.5 * fxWave(t, 520, 0), pulse = 0.6 + 0.4 * fxWave(t, 900, 0);
    bevelBox(r.x + 3, r.y + 3, w - 6, h - 6, 12, argb(pal.red, (22 + 24 * strobe) / 255), null);
    ctx.save(); ctx.beginPath(); ctx.rect(r.x + 18, r.y + 12, w - 36, h - 24); ctx.clip();
    const off = fxFrac(t / 900) * 34;
    for (let sx = r.x - 60 + off; sx < r.x + w + 60; sx += 34) line(sx, r.y + h, sx + 26, r.y, argb(pal.red, 0.10), 8);
    ctx.restore();
    brackets(r.x + 14, r.y + 12, w - 28, h - 24, 24, argb(pal.red, (130 + 110 * pulse) / 255), 2.2);
    const tx = r.x + 56, ty = r.y + h / 2, tw = 25 + 2.4 * strobe, wc = argb(lighten(pal.red, 0.35), 0.98);
    line(tx - tw * 0.55, ty + tw * 0.48, tx, ty - tw * 0.52, wc, 3.2);
    line(tx, ty - tw * 0.52, tx + tw * 0.55, ty + tw * 0.48, wc, 3.2);
    line(tx - tw * 0.55, ty + tw * 0.48, tx + tw * 0.55, ty + tw * 0.48, wc, 3.2);
    line(tx, ty - tw * 0.16, tx, ty + tw * 0.16, wc, 3);
    circle(tx, ty + tw * 0.33, 2, wc);
    let fs = Math.min(44, h * 0.48);
    const avail = Math.max(100, w - 220);
    while (fs > 18 && measureT('导弹预警', fs, true, false) > avail) fs -= 0.7;
    txt('导弹预警', r.x + 92, r.y + h * 0.61, fs, argb(lighten(pal.red, 0.30 + 0.20 * strobe), 0.98), 'left', true, false);
    txt('MISSILE WARNING', r.x + w - 28, r.y + h * 0.44, Math.min(17, Math.max(10, w * 0.027)), argb(lighten(pal.red, 0.45), 0.93), 'right', true, false);
    const ba = 0.4 + 0.6 * (fxFrac(t / 700) < 0.5 ? 1 : 0.35);
    txt('导弹来袭  ·  立即规避', r.x + w - 28, r.y + h * 0.69, 11.5, argb(mixColor(pal.red, pal.cream, 0.25), (235 * ba) / 255), 'right', true, false);
  } else if (state === 'player') {
    const loc = s && s.locName && String(s.locName).trim() ? String(s.locName).trim() : '位置未知';
    const pname = s && s.playerName && String(s.playerName).trim() ? String(s.playerName).trim() : '玩家';
    const cx = r.x + w / 2;
    const cfs = Math.min(19, Math.max(12, w * 0.022));
    const markHalf = measureT('STARBOX', cfs, true, false) / 2 + 8;
    const centerKeep = Math.max(markHalf + 14, Math.min(66, w * 0.085));
    const ox = r.x + 30, rxo = r.x + w - 30;
    const sideMax = Math.max(118, cx - centerKeep - ox);
    const rightMax = Math.max(110, rxo - (cx + centerKeep));
    // 17.0.0 final: bilingual location → two large stacked lines (中文主行 + English 副行),
    // main line about 3× the old shrunk size; short single-part addresses stay one big line.
    let cnPart = loc, enPart = '';
    const hasCjk = /[\u3400-\u9fff]/.test(loc);
    if (hasCjk) {
      for (let i = 1; i < loc.length; i++) {
        const ch = loc[i];
        if (/[A-Za-z]/.test(ch) && /[\u3400-\u9fff]/.test(loc.slice(0, i))) {
          cnPart = loc.slice(0, i).trim(); enPart = loc.slice(i).trim(); break;
        }
      }
    }
    const stacked = !!enPart && !!cnPart && cnPart !== loc;
    // left: current location, prominent
    rr(r.x + 12, r.y + 17, 6, h - 34, 3, argb(accent, 0.62 + 0.32 * br));
    txt('当前位置  ·  CURRENT LOCATION', ox, r.y + 23, 10.5, argb(pal.dim, 0.88), 'left', true, false);
    let lfs, ltw, lby, mainMaxW, mainStr = cnPart;
    if (stacked) {
      lfs = Math.max(18, Math.min(38, h * 0.37));
      while (lfs > 18 && measureT(cnPart, lfs, true, false) > sideMax) lfs -= 0.7;
      let efs = Math.max(11, Math.min(21, h * 0.205));
      while (efs > 11 && measureT(enPart, efs, true, false) > sideMax) efs -= 0.7;
      lby = r.y + 55;
      txt(cnPart, ox, lby, lfs, argb(pal.cream, 0.97), 'left', true, false);
      txt(enPart, ox, r.y + 80, efs, argb(mixColor(pal.cream, accent, 0.25), 0.92), 'left', true, false);
      mainMaxW = measureT(cnPart, lfs, true, false);
      ltw = Math.max(mainMaxW, measureT(enPart, efs, true, false));
    } else {
      lfs = Math.max(16, Math.min(38, h * 0.37));
      while (lfs > 16 && measureT(loc, lfs, true, false) > sideMax) lfs -= 0.7;
      lby = r.y + 64;
      txt(loc, ox, lby, lfs, argb(pal.cream, 0.97), 'left', true, false);
      ltw = mainMaxW = measureT(loc, lfs, true, false);
    }
    ltw = Math.min(sideMax, ltw);
    const uy = r.y + h - 13;
    line(ox, uy, ox + ltw * (0.72 + 0.28 * br), uy, argb(accent, 0.60), 1.6);
    circle(ox + ltw * fxFrac(t / 2600), uy, 2.6, argb(hot, 0.95));
    const cyc = fxFrac(t / 3300);
    if (cyc > 0.18 && cyc < 0.50 && mainMaxW > 1) {
      const sw = fxSmooth(clamp01((cyc - 0.18) / 0.32)), bandW = Math.max(50, mainMaxW * 0.16);
      const bx = ox - bandW + (mainMaxW + bandW * 2) * sw;
      const cl = Math.max(ox, bx - bandW / 2), cr = Math.min(ox + mainMaxW, bx + bandW / 2);
      if (cr > cl) {
        ctx.save(); ctx.beginPath(); ctx.rect(cl, lby - lfs * 0.62, cr - cl, lfs * 1.24); ctx.clip();
        txt(mainStr, ox, lby, lfs, argb(lighten(pal.cream, 0.7), 0.92), 'left', true, false);
        ctx.restore();
      }
    }
    // right: player name, same prominence / typographic format
    txt('玩家  ·  PILOT', rxo, r.y + 23, 10.5, argb(pal.dim, 0.88), 'right', true, false);
    let rfs = Math.max(16, Math.min(38, h * 0.37));
    while (rfs > 16 && measureT(pname, rfs, true, false) > rightMax) rfs -= 0.7;
    const rby = r.y + 64;
    const rtw = Math.min(rightMax, measureT(pname, rfs, true, false));
    txt(pname, rxo, rby, rfs, argb(pal.cream, 0.97), 'right', true, false);
    line(rxo - rtw * (0.72 + 0.28 * br), uy, rxo, uy, argb(accent, 0.60), 1.6);
    circle(rxo - rtw * fxFrac(t / 2600), uy, 2.6, argb(hot, 0.95));
    if (cyc > 0.18 && cyc < 0.50 && rtw > 1) {
      const sw = fxSmooth(clamp01((cyc - 0.18) / 0.32)), bandW = Math.max(50, rtw * 0.16);
      const bx = rxo + bandW - (rtw + bandW * 2) * sw;
      const cl = Math.max(rxo - rtw, bx - bandW / 2), cr = Math.min(rxo, bx + bandW / 2);
      if (cr > cl) {
        ctx.save(); ctx.beginPath(); ctx.rect(cl, rby - rfs * 0.62, cr - cl, rfs * 1.24); ctx.clip();
        txt(pname, rxo, rby, rfs, argb(lighten(pal.cream, 0.7), 0.92), 'right', true, false);
        ctx.restore();
      }
    }
    // centre: small dim breathing STARBOX mark
    const br2 = 0.5 + 0.5 * fxWave(t, 2600, 0);
    txt('STARBOX', cx, r.y + h / 2 + 4, cfs, argb(mixColor(accent, pal.dim, 0.45), (72 + 78 * br2) / 255), 'center', true, false);
    const hw2 = Math.max(22, markHalf + 4 * br2);
    line(cx - hw2, r.y + 22, cx + hw2, r.y + 22, argb(accent, (34 + 40 * br2) / 255), 1.2);
    line(cx - hw2, r.y + h - 18, cx + hw2, r.y + h - 18, argb(accent, (34 + 40 * br2) / 255), 1.2);
    circle(cx, r.y + 22, 1.8 + 1.0 * br2, argb(accent, (90 + 90 * br2) / 255));
  } else {
    rr(r.x + 12, r.y + 17, 6, h - 34, 3, argb(accent, 0.55 + 0.30 * br));
    txt('星动栏  ·  STAR BAR', r.x + 30, r.y + h * 0.27, 11.5, argb(pal.dim, 0.9), 'left', true, false);
    const fsz = Math.min(36, h * 0.40);
    txt('STARBOX', r.x + 30, r.y + h * 0.64, fsz, argb(pal.cream, 0.95), 'left', true, false);
    const tw = measureT('STARBOX', fsz, true, false), cyc = fxFrac(t / 3300);
    if (cyc > 0.18 && cyc < 0.50) {
      const sw = fxSmooth(clamp01((cyc - 0.18) / 0.32)), bandW = Math.max(50, tw * 0.16);
      const bx = r.x + 30 - bandW + (tw + bandW * 2) * sw;
      const cl = Math.max(r.x + 30, bx - bandW / 2), cr = Math.min(r.x + 30 + tw, bx + bandW / 2);
      if (cr > cl) {
        ctx.save(); ctx.beginPath(); ctx.rect(cl, r.y + h * 0.64 - fsz * 0.64, cr - cl, fsz * 1.28); ctx.clip();
        txt('STARBOX', r.x + 30, r.y + h * 0.64, fsz, argb(lighten(pal.cream, 0.7), 0.92), 'left', true, false);
        ctx.restore();
      }
    }
    for (let i = 0; i < 3; i++) {
      const hh = 7 + 17 * fxWave(t + i * 210, 1500, 0), dx = r.x + w - 74 + i * 17;
      rr(dx, r.y + h / 2 + 14 - hh, 9, hh, 3, argb(accent, 0.72));
    }
  }
  ctx.restore();
}
function drawStarBar(t) {
  const F = S.fx.star, r = L.notif, pal = P(), h = r.h;
  const s = S.preview ? (S._demo || (S._demo = demoSnapshot())) : S.snap;
  if (S.preview) { trackStarBarWeb(F._demoPrev || null, s); F._demoPrev = s; }
  const key = s && (s.hasVehicle || s.seatOnly) ? detectBrand(s.shipMaker, s.shipClass) : null;
  const bp = key ? paletteFromBrand(BRAND_MAP[key] || BRAND_MAP.RSI) : pal;
  const accent = bp.mint, hot = bp.hot, st = F.state;
  let borderCol = accent;
  if (st === 'missile') borderCol = pal.red;
  else if (st === 'boost' && s && s.boostReserves < 0.25) borderCol = pal.orange;
  bevelBox(r.x, r.y, r.w, r.h, 16, argb(mixColor(pal.panel, pal.bg, 0.62), 0.97), argb(borderCol, 0.84), 1.7);
  const glow = fxWave(t, 2800, 0);
  let glowA = 0.10 + 0.10 * glow;
  if (st === 'missile') glowA += 0.26 * (0.5 + 0.5 * fxWave(t, 620, 0));
  bevelBox(r.x - 2.5, r.y - 2.5, r.w + 5, r.h + 5, 18, null, argb(borderCol, glowA), 3.6);
  ctx.save(); ctx.beginPath(); ctx.rect(r.x + 2, r.y + 2, r.w - 4, r.h - 4); ctx.clip();
  const p = fxSmooth(clamp01((t - F.at) / 260));
  if (F.prev !== st && p < 0.999) drawStarContentWeb(F.prev, 1 - p, -5 * p, key, bp, accent, hot, pal, t);
  drawStarContentWeb(st, p, (1 - p) * 9, key, bp, accent, hot, pal, t);
  ctx.restore();
  drawStarHitWeb(t, r, borderCol);
  drawStarHitBandWeb(t, borderCol);
}
function drawStarHitWeb(t, r, borderCol) {
  const F = S.fx.star;
  const hs = F.shieldHitAt ? 1 - clamp01((t - F.shieldHitAt) / 460) : 0;
  if (hs > 0.001 && hs < 1) {
    const e = fxOutCubic(hs), col = lighten(borderCol, 0.4);
    bevelBox(r.x - 2.5, r.y - 2.5, r.w + 5, r.h + 5, 16, null, argb(col, 0.28 * e), 9);
    bevelBox(r.x, r.y, r.w, r.h, 14, null, argb(lighten(col, 0.25), 0.93 * e), 2 + 2.6 * e);
  }
  const hh = F.hullHitAt ? 1 - clamp01((t - F.hullHitAt) / 460) : 0;
  if (hh > 0.001 && hh < 1) {
    const e = fxOutCubic(hh), pale = 0xFFFFC9C9;
    bevelBox(r.x, r.y, r.w, r.h, 14, argb(pale, 0.19 * e), null);
    bevelBox(r.x - 2.5, r.y - 2.5, r.w + 5, r.h + 5, 16, null, argb(pale, 0.34 * e), 9);
    bevelBox(r.x, r.y, r.w, r.h, 14, null, argb(pale, 0.94 * e), 2 + 2.6 * e);
  }
}
function drawStarHitBandWeb(t, borderCol) {
  const F = S.fx.star, hull = F.hullHitAt >= F.shieldHitAt, at = hull ? F.hullHitAt : F.shieldHitAt;
  if (!at) return;
  const p = (t - at) / 560; if (p < 0 || p >= 1) return;
  const e = 1 - fxOutCubic(p), col = hull ? 0xFFFFC9C9 : lighten(borderCol, 0.35);
  const bw = S.W * 0.30, bx = -bw * 0.5 + (S.W + bw) * fxOutCubic(p);
  try {
    const gr = ctx.createLinearGradient(bx - bw / 2, 0, bx + bw / 2, 0);
    gr.addColorStop(0, argb(col, 0)); gr.addColorStop(0.5, argb(col, 0.16 * e)); gr.addColorStop(1, argb(col, 0));
    ctx.fillStyle = gr; ctx.fillRect(bx - bw / 2, 0, bw, S.DH * 0.30);
  } catch (_) {}
  ctx.strokeStyle = argb(col, 0.20 * e); ctx.lineWidth = 3; ctx.strokeRect(1.5, 1.5, S.W - 3, S.DH - 3);
}
function drawStarFailWeb(t) {
  if (!S.failAt || !S.failMsg) return;
  const age = t - S.failAt, dur = 3400;
  if (age < 0 || age >= dur) { S.failAt = 0; return; }
  const a = fxSmooth(clamp01(age / 160)) * (1 - fxSmooth(clamp01((age - (dur - 320)) / 320)));
  if (a <= 0.004) return;
  const r = L.notif, pal = P(), fs = 13.5, col = S.failInfo ? pal.mint : pal.red;
  const tw = Math.min(Math.max(80, r.w - 64), measureT(S.failMsg, fs, false, false));
  const bw = Math.min(r.w, tw + 58), bh = 36;
  const x0 = r.x + (r.w - bw) / 2, y0 = r.y + r.h + 8 + (1 - fxOutCubic(clamp01(age / 200))) * 5;
  ctx.save(); ctx.globalAlpha *= a;
  bevelBox(x0, y0, bw, bh, 10, argb(mixColor(pal.panel, pal.bg, 0.35), 0.96), argb(col, 0.75), 1.4);
  circle(x0 + 16, y0 + bh / 2, 4, argb(col, 0.96));
  fitTxt(S.failMsg, x0 + 28, y0 + bh / 2, fs, 10, argb(mixColor(col, pal.cream, 0.38), 0.95), 'left', false, false, bw - 42);
  ctx.restore();
}
function drawLinkBtn(s, t) {
  // 17.0.6Beta adjust (图2): 与正式版完全一致的单个盒子（标题 + 状态/FPS + 右侧 4 根信号条 + 状态点），
  // 仅宽度由 330 缩到 228，给中间的小队键腾出位置。
  const pal = P(), r = L.link, pr = S.pressed === '__link';
  const u = Math.max(0.88, Math.min(1.28, r.w / 226)), tfs = Math.min(25, 21 * u);
  bevelBox(r.x, r.y, r.w, r.h, 11, argb(pr ? pal.panel2 : pal.panel, 0.84), argb(pal.line2, 0.60), 1.6);
  txt(T('游戏连接'), r.x + 14, r.y + r.h * 0.44, tfs, argb(pal.cream, 0.97), 'left', true, false);
  let line2 = T('未连接');
  if (S.preview) line2 = T('预览模式');
  else if (S.connected && s) {
    const fps = s.fps >= 0 ? Math.round(s.fps) : '—', sfps = s.srvFps >= 0 ? Math.round(s.srvFps) : '—';
    line2 = T('原生') + ' ' + fps + ' FPS · ' + T('服务器') + ' ' + sfps + ' FPS';
  } else if (S.status === 'connecting') line2 = T('连接中…');
  const sfs = Math.min(17.5, 15.5 * u);
  fitTxt(line2, r.x + 14, r.y + r.h * 0.80, sfs, 9.5, argb(S.connected || S.preview ? pal.cream : pal.dim, 0.95), 'left', true, false, r.w - 68);
  // signal bars + state dot (same drawing as the official top-bar box, scaled to the narrower width)
  const bu = Math.min(1.18, u), bw = 6 * bu, gp = 9 * bu;
  const sx = r.x + r.w - 12 - (3 * gp + bw), base = r.y + r.h * 0.40;
  for (let i = 0; i < 4; i++) {
    const hh = (6 + i * 5) * bu;
    const on = S.connected || S.preview || (S.status === 'connecting' && i < 2);
    rr(sx + i * gp, base - hh, bw, hh, 1.5, argb(on ? pal.mint : pal.line2, on ? 0.9 : 0.5));
  }
  circle(sx + 3 * gp + bw + 7, r.y + 20, 3.5 * Math.min(1.2, u), argb(S.connected ? pal.mint : (S.preview ? pal.hot : pal.red), 0.95));
  addHit('__link', r, { long: 'link' });
}

// ------------------------------------------------------------------ buttons
// Mirrors Android Fx.chevronsFlow(): 3 pulse-chevrons that light up in sequence (period 1500 ms).
function chevronsFlowWeb(cx, cy, dir, count, size, color, sw, t, period) {
  period = period || 1500;
  const step = size * 1.28;
  for (let i = 0; i < count; i++) {
    const ph = fxFrac(t / period - i * 0.16);
    const a = Math.pow(Math.max(0, Math.sin(Math.PI * ph)), 1.3);
    const x = cx + (i - (count - 1) / 2) * step;
    ctx.save(); ctx.globalAlpha *= 0.28 + 0.72 * a;
    ctx.strokeStyle = color; ctx.lineWidth = sw; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(x - dir * size * 0.55, cy - size * 0.62); ctx.lineTo(x + dir * size * 0.45, cy); ctx.lineTo(x - dir * size * 0.55, cy + size * 0.62);
    ctx.stroke(); ctx.restore();
  }
}
const HOLD_ACTION_WEBS = { v_self_destruct: 1, v_eject: 1 };
function drawActionButton(id, r, opts) {
  // Android 17.0.0 CockpitView.drawBtn() — 1:1 port (states ON / WARN / BUSY / NONE, breathing halo on
  // lit buttons, HOT primary tint, alert wash, chevrons for one-shot actions, rotating busy arc).
  opts = opts || {};
  const pal = P();
  const info = btnInfo(id);
  const t = S.lastNow || Date.now();
  const l = r.x, tp = r.y, rw = r.w, bt = r.y + r.h, w = rw, h = r.h;
  if (rw < 2) return;
  const pKey = opts.hitKey || id;
  const pressed = S.pressed === pKey || S.pressed === id;
  // one-shot feedback: ONLY stateless single-response keys (ATC request, loading area, …) flash mint
  // for ~360 ms on tap; stateful toggles already light up by themselves and must not blink.
  const cfAt = !actionHasStateWeb(id) && S.fx.clickFlash ? (S.fx.clickFlash[id] || 0) : 0;
  const cfLeft = cfAt ? 1 - fxBurst(t, cfAt, 380) : 0;   // 1 → 0 over the flash
  const flashing = cfLeft > 0.002;
  const avail = info.available !== false;
  const dimmed = opts.dimmed;
  const state = avail ? (info.state | 0) : 0;
  const lit = state === 1 || state === 2;
  const hot = state === 2 ? pal.hot : pal.mint;
  const cut = opts.cut === undefined ? Math.min(18, Math.min(w, h) * 0.12) : opts.cut;
  const square = !!opts.square;
  const primary = !!opts.primary;
  const oneShot = opts.oneShot !== undefined ? !!opts.oneShot : (id !== '__settings' && !HOLD_ACTION_WEBS[id]);
  const hold = !!opts.hold;
  const hp = HOLD_ACTION_WEBS[id] && S.holdPress && S.holdPress.id === id && S.holdPress.active ? S.holdPress : null;
  let fill, stroke, textCol, valCol, sw;
  if (!avail) { fill = argb(pal.panel, 150 / 255); stroke = argb(pal.line, 190 / 255); textCol = pal.dim2; valCol = pal.dim2; sw = 1.4; }
  else if (lit) { fill = argb(lighten(hot, 0.52), 232 / 255); stroke = lighten(hot, 0.25); textCol = ink(); valCol = argb(ink(), 215 / 255); sw = 2.6; }
  else if (state === 3) { const blink = Math.floor(t / 380) % 2 === 0; fill = argb(pal.hot, (blink ? 62 : 28) / 255); stroke = pal.hot; textCol = pal.cream; valCol = pal.hot; sw = 2.4; }
  else if (flashing) {
    fill = argb(lighten(pal.mint, 0.48), (104 + 128 * cfLeft) / 255);
    stroke = lighten(pal.mint, 0.22); textCol = ink(); valCol = argb(ink(), 200 / 255); sw = 2.4;
  }
  else {
    fill = pressed ? argb(lighten(pal.panel2, 0.12), 1) : argb(lighten(pal.panel2, 0.06), (opts.solid ? 255 : 215) / 255);
    stroke = pressed ? lighten(pal.mint, 0.2) : argb(pal.line2, 230 / 255);
    textCol = pal.cream; valCol = pal.dim; sw = pressed ? 2.6 : 1.8;
  }
  if (hp) {
    // 长按键（自毁 / 弹射）：按住期间红色闪烁 + 进度条（与起落架 BUSY 同款脉冲节奏，颜色为告警红）
    const hb = Math.floor(t / 140) % 2 === 0, hpr = clamp01((t - hp.at) / 1600);
    fill = argb(pal.red, (hb ? 92 : 34) / 255); stroke = lighten(pal.red, hb ? 0.30 : 0.05);
    textCol = hb ? ink() : argb(pal.cream, 0.98); valCol = hb ? argb(ink(), 220) : lighten(pal.red, 0.35); sw = 2.8;
    opts._holdProg = hpr;
  }
  if (primary && avail && !lit) {
    fill = pressed ? argb(pal.hot, 70 / 255) : argb(pal.hot, 28 / 255);
    stroke = pal.hot; valCol = pal.hot; sw = 2.6;
  }
  // overall alert tint — stronger for buttons close to the emblem, breathing with the band
  {
    const curLvl = S.alert.lvl | 0, prevLvl = S.alert.prevLvl | 0;
    const tintLvl = curLvl || prevLvl;
    const tintA = curLvl ? (S.alert.alpha || 0) : (prevLvl ? (S.alert.prevAlpha || 0) : 0);
    if (tintLvl && tintA > 0.004) {
      const ac = alertColor(tintLvl);
      const prox = 1 - clamp01(Math.abs((l + rw / 2) - S.W / 2) / (S.W / 2));
      const blink = alertBeat(t, tintLvl);
      const k = (0.20 + 0.50 * prox) * (0.50 + 0.50 * blink) * tintA;
      // mix RGB while keeping each colour's alpha
      const mixA = (css, kk) => { const m = css.match(/rgba?\(([^)]+)\)/); if (!m) return css; const p = m[1].split(',').map(Number); return argb(mixColor(((p[0] & 255) << 16) | ((p[1] & 255) << 8) | (p[2] & 255), ac, kk), p.length > 3 ? p[3] : 1); };
      if (!lit) { fill = mixA(fill, k * 0.32); stroke = typeof stroke === 'string' ? mixA(stroke, k) : argb(mixColor(stroke, ac, k), 1); }
      else { fill = mixA(fill, k * 0.16); stroke = argb(mixColor(stroke, ac, k * 0.55), 1); }
      valCol = mixA(typeof valCol === 'string' ? valCol : argb(valCol, 1), k * 0.45);
    }
  }
  ctx.save();
  if (dimmed) ctx.globalAlpha *= 0.24;
  // lit buttons get a slow breathing halo instead of a static glow
  if (lit && avail) {
    const breath = fxWave(t, 2800, 0.12);
    bevelBox(l - 3, tp - 3, w + 6, h + 6, cut + 2, null, argb(hot, (28 + 34 * breath) / 255), 5 + 1.6 * breath);
  }
  if (flashing && !lit && avail) bevelBox(l - 3, tp - 3, w + 6, h + 6, cut + 2, null, argb(pal.mint, (130 * cfLeft) / 255), 5);
  if (hp) { const hb2 = Math.floor(t / 140) % 2 === 0; bevelBox(l - 4, tp - 4, w + 8, h + 8, cut + 3, null, argb(pal.red, hb2 ? 0.92 : 0.30), hb2 ? 6 : 4); }
  bevelBox(l, tp, w, h, cut, fill, stroke, sw);
  line(l + cut + 6, tp + 7, l + cut + 24, tp + 7, argb(stroke, 150 / 255), 1.5);
  line(l + w - cut - 6, bt - 7, l + w - cut - 24, bt - 7, argb(stroke, 150 / 255), 1.5);
  // soft sheen wiping across usable buttons once per 4.2 s cycle (staggered per button)
  if (avail && w > 56 && h > 34 && (S.quality || 1) >= 0.9) {
    const seed = fxHash((id.length * 131 + id.charCodeAt(0) * 17 + (id.charCodeAt(id.length - 1) || 0)) | 0);
    const ph = fxFrac(t / 4200 + seed);
    const pSh = (ph - 0.78) / 0.10;
    if (pSh > 0 && pSh < 1) {
      const tw = 22 + 0.14 * h;
      const x = l - 30 + (w + 60) * fxSmooth(pSh), midY = (tp + bt) / 2;
      ctx.save(); bevelPath(l, tp, w, h, cut); ctx.clip();
      ctx.translate(x, midY); ctx.rotate(-24 * Math.PI / 180);
      ctx.fillStyle = argb(mixColor(typeof stroke === 'string' ? (pal.light ? 0x000000 : 0xFFFFFF) : stroke, pal.cream, 0.7), (lit ? 58 : 26) / 255);
      ctx.fillRect(-tw / 2, -h * 0.85, tw, h * 1.7);
      ctx.restore();
    }
  }
  // pressed: soft inner flash only (no white frame)
  if (pressed) {
    const prp = fxBurst(t, S.fx.press[pKey] || 0, 340);
    if (prp < 1) bevelBox(l + 1.5, tp + 1.5, w - 3, h - 3, cut, argb(pal.cream, (24 / 255) * (1 - prp)), null, 0);
  }
  // ---- text block
  const cx = l + w / 2;
  const val = avail ? (info.value || '') : T('不可用');
  const hasVal = val !== '';
  let ls = Math.min(w * 0.115, Math.min(h * 0.30, 40));
  let vs = Math.min(w * 0.085, Math.min(h * 0.22, 26));
  let enS = Math.min(w * 0.045, 14);
  if (square) { ls = Math.min(w * 0.26, Math.min(h * 0.30, 38)); vs = Math.min(w * 0.19, Math.min(h * 0.22, 24)); enS = Math.min(w * 0.10, 13); }
  if (opts.bigSize) ls = Math.max(ls, opts.bigSize);
  const yLabel = hasVal ? tp + h * 0.44 : tp + h * 0.52;
  const cssText = typeof textCol === 'string' ? textCol : argb(textCol, 1);
  const cssVal = typeof valCol === 'string' ? valCol : argb(valCol, 1);
  fitTxt(T(info.cn), cx, yLabel, ls, ls * 0.64, cssText, 'center', true, false, w - 20);
  if (hasVal) fitTxt(val, cx, tp + h * 0.70, vs, vs * 0.68, cssVal, 'center', true, false, w - 20);
  else if (oneShot && !hold) chevronsFlowWeb(cx, tp + h * 0.68, 1, 3, vs * 0.32, cssVal, Math.max(2, vs * 0.13), t, 1500);
  if (avail && state === 3) {
    const spin = ((t / 3.2) % 360) * Math.PI / 180;
    const ox = l + w - 20 - cut * 0.4, oy = tp + 20 + cut * 0.2, rr0 = 8.5;
    arc(ox, oy, rr0, 0, Math.PI * 2, argb(pal.hot, 70 / 255), 2.2);
    arc(ox, oy, rr0, spin, spin + 100 * Math.PI / 180, argb(pal.hot, 1), 2.8);
    arc(ox, oy, rr0, spin + 100 * Math.PI / 180, spin + 150 * Math.PI / 180, argb(pal.hot, 130 / 255), 2.8);
  }
  const enCol = lit ? argb(ink(), 170 / 255) : flashing ? argb(ink(), 180 / 255) : ((primary && avail) ? argb(pal.hot, 235 / 255) : argb(pal.dim, 195 / 255));
  fitTxt(info.en, cx, bt - 12, enS, enS * 0.74, enCol, 'center', false, true, w - 18);
  if ((hold && opts.progress > 0) || (opts._holdProg > 0)) {
    const prg = opts._holdProg > 0 ? opts._holdProg : opts.progress;
    rr(l + 10, bt - 26, (w - 20) * prg, 8, 3, argb(pal.red, 240 / 255));
    rr(l + 10 + (w - 20) * prg, bt - 26, (w - 20) * (1 - prg), 8, 3, argb(pal.panel2, 120 / 255));
  }
  // hover ring keeps the desktop mouse affordance (desktop only; Android has no pointer)
  if (opts.hover) { bevelBox(l, tp, w, h, cut, null, argb(pal.mint, 0.9), 2.2); brackets(l - 4, tp - 4, w + 8, h + 8, 16, argb(pal.mint, 0.95), 2); }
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
  const dragSrc = S.emoteDrag && S.emoteDrag.moved && S.emoteDrag.id === id;
  const hover = opts.hover;
  const avail = isAvail(id);
  const fav = S.favorites.includes(id);
  let fill = argb(mixColor(pal.panel2, pal.panel, 0.35), 0.90), stroke = argb(pal.line2, 0.78), textCol = argb(pal.cream, 0.97), subCol = argb(pal.dim, 0.9);
  // 收藏表情：任意页都显示星标角标，并且底色/文字整体提亮一档，和普通表情有明显区分
  if (fav && avail) {
    fill = argb(mixColor(pal.panel2, pal.hot, 0.20), 0.96);
    stroke = argb(mixColor(pal.hot, pal.cream, 0.12), 0.92);
    textCol = argb(lighten(mixColor(pal.cream, pal.hot, 0.22), 0.35), 1);
    subCol = argb(mixColor(pal.dim, pal.hot, 0.35), 0.95);
  }
  if (!avail) { fill = argb(pal.panel, 0.55); textCol = argb(pal.dim2, 0.95); stroke = argb(pal.line, 0.45); subCol = argb(pal.dim2, 0.8); }
  if (pr) fill = argb(mixColor(pal.panel2, pal.mint, 0.22), 0.96);
  ctx.save();
  if (dragSrc) ctx.globalAlpha *= 0.22;
  if (fav && avail) bevelBox(r.x - 2.5, r.y - 2.5, r.w + 5, r.h + 5, 13, null, argb(pal.hot, 0.34), 4.5);
  bevelBox(r.x, r.y, r.w, r.h, 11, fill, hover ? argb(lighten(pal.mint, 0.45), 0.98) : stroke, hover ? 3 : (fav && avail ? 2.2 : 1.6));
  if (fav && avail) rr(r.x + 2, r.y + r.h - 6, r.w - 4, 3, 1.5, argb(pal.hot, 0.78));
  if (hover) { ctx.shadowColor = argb(pal.mint, 0.85); ctx.shadowBlur = 0; bevelBox(r.x, r.y, r.w, r.h, 11, null, argb(pal.mint, 0.95), 2); ctx.shadowBlur = 0; brackets(r.x - 4, r.y - 4, r.w + 8, r.h + 8, 16, argb(pal.mint, 0.95), 2); }
  const cx = r.x + r.w / 2;
  fitTxt(cn, cx, r.y + r.h * 0.43, 32, 16, textCol, 'center', true, false, r.w - 24);
  fitTxt(en, cx, r.y + r.h - 17, 12, 8, subCol, 'center', true, true, r.w - 22);
  if (fav && avail) {
    // 星标角标（金色实心星 + 微光）
    const sx = r.x + r.w - 19, sy = r.y + 19, pr0 = fxWave(S.lastNow || Date.now(), 2200, 0);
    circle(sx, sy, 12.5 + 1.4 * pr0, argb(pal.hot, 0.22 + 0.16 * pr0));
    txt('★', sx, sy + 0.5, 18, argb(lighten(pal.hot, 0.30), 1), 'center', true, false);
  }
  ctx.restore();
  addHit('emote:' + id, r, { long: 'emote', emoteIdx: idx, emotePage: page });
}
function pageDots(cx, cy, n, cur) {
  const pal = P(), gap = 16, t = S.lastNow || Date.now();
  const start = cx - (n - 1) * gap / 2;
  const pulse = fxWave(t, 1300, 0);
  for (let i = 0; i < n; i++) {
    const on = i === cur;
    // StarBoxVM: the current page dot breathes and carries a halo ring
    if (on) circle(start + i * gap, cy, 8 + 3 * pulse, null, argb(pal.mint, 0.28 + 0.28 * pulse), 1.4);
    circle(start + i * gap, cy, on ? 4.6 + 1.0 * pulse : 3.2, argb(on ? lighten(pal.mint, 0.35 * pulse) : pal.line2, on ? 0.96 : 0.65));
  }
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
  const pal = P(), fx = S.fx, nowT = S.lastNow || Date.now();
  const n = faces && faces.length ? faces.length : 1;
  const startDeg = -90;
  if (fx.shield.length !== n) { fx.shield = new Array(n).fill(0); fx.shieldAt = new Array(n).fill(0); }
  // StarBoxVM: shield arcs tween toward their true value (eased, ~280 ms of frames) and pop a short
  // outward ripple arc when they drop. The game value itself is never delayed.
  const tween = (fi, target) => {
    const cur = fx.shield[fi] || 0;
    if (target < cur - 0.002 && nowT - (fx.rippleAt || 0) > 260) { fx.rippleAt = nowT; fx.shieldAt[fi] = nowT; }
    const next = cur + (target - cur) * 0.18;
    fx.shield[fi] = Math.abs(next - target) < 0.002 ? target : next;
    return fx.shield[fi];
  };
  const ripple = (fi, a0, a1) => {
    const rp = fxBurst(nowT, fx.shieldAt[fi] || 0, 620);
    if (rp >= 1) return;
    const e = fxOutCubic(rp);
    arc(cx, cy, r + 8 * e, a0, a1, argb(lighten(pal.mint, 0.2), 0.55 * (1 - rp)), 2.6);
    arc(cx, cy, r - 4 - 4 * e, a0, a1, argb(0xFFFFFF, 0.22 * (1 - rp)), 4);
  };
  if (n === 1) {
    const f = tween(0, clamp01(shieldFrac));
    const a0 = -Math.PI / 2, a1 = a0 + Math.PI * 2 * f;
    if (f > 0.004) {
      arc(cx, cy, r, a0, a1, argb(pal.mint, 0.9), 7);
      circle(cx + Math.cos(a1) * r, cy + Math.sin(a1) * r, 3.6, argb(lighten(pal.mint, 0.65), 0.95));
    }
    ripple(0, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * clamp01(shieldFrac));
  } else {
    const total = 360 / n, gapDeg = 8;
    for (let i = 0; i < n; i++) {
      const a0 = (startDeg + i * total + gapDeg / 2) * Math.PI / 180;
      const a1 = (startDeg + i * total + total - gapDeg / 2) * Math.PI / 180;
      const f = tween(i, clamp01(faces[i]));
      arc(cx, cy, r, a0, a1, argb(pal.line2, 0.35), 7);
      if (f > 0.004) {
        arc(cx, cy, r, a0, a0 + (a1 - a0) * f, argb(f < 0.3 ? pal.yellow : pal.mint, 0.95), 7);
        const ea = a0 + (a1 - a0) * f;
        circle(cx + Math.cos(ea) * r, cy + Math.sin(ea) * r, 3.2, argb(lighten(f < 0.3 ? pal.yellow : pal.mint, 0.6), 0.95));
      }
      ripple(i, a0, a1);
    }
  }
}
/** Ship name block above the emblem — page-independent, never slides on page turns. */
function drawShipTitle(s) {
  if (!s) return;
  const pal = P(), cx = L.cx, cy = L.cy, R = L.ringR;
  // the title lives in the band above the emblem (Android aboveR) so it never collides with the ring
  const ab = L.above || { y: cy - R - 90, h: 90, w: R * 2 };
  const nm = s.seatOnly ? '载具' : (s.shipName || s.shipClass || '—');
  fitTxt(T(nm), cx, ab.y + Math.max(18, ab.h - 44), 21, 12, argb(pal.cream, 0.96), 'center', true, false, Math.max(120, ab.w));
  const sub = s.seatOnly ? '遥测接入中 · TELEMETRY PENDING'
    : (isGroundVehicleWeb(s) ? '地面载具 · GROUND VEHICLE' : ((s.shipMaker || '—') + ' · ' + (s.shipClass || '—')));
  txt(sub, cx, ab.y + Math.max(34, ab.h - 18), 12.5, argb(isGroundVehicleWeb(s) ? pal.mint : pal.dim, 0.9), 'center', false, false);
}
// ------------------------------------------------------------------ Android 17.0.0 emblem (1:1 port)
// Everything below is driven by `size` exactly like CockpitView.drawEmblem(), so the radar rings,
// the ticks, the hull number and the shield arcs always share ONE centre and ONE scale. The old
// web code mixed a fixed ring radius with fixed pixel offsets, which is why the animation drifted
// off-centre whenever the window was not the reference size.
function arcDeg(cx, cy, r, startDeg, sweepDeg, color, sw) {
  if (!(sweepDeg > 0) || !(r > 0)) return;
  ctx.beginPath();
  ctx.arc(cx, cy, r, startDeg * Math.PI / 180, (startDeg + sweepDeg) * Math.PI / 180);
  ctx.strokeStyle = color; ctx.lineWidth = sw; ctx.lineCap = 'butt'; ctx.stroke();
}
function dotWeb(x, y, r, color) { ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill(); }
function textGlowWeb(str, x, y, size, color, glow) {
  const s = String(str);
  ctx.save();
  ctx.font = font(size, true, true); ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.09; ctx.strokeStyle = glow; ctx.strokeText(s, x, y);
  ctx.fillStyle = color; ctx.fillText(s, x, y);
  ctx.restore();
}
const EMB = { halo: null, key: '' };
function emblemHalo(cx, cy, size, pal) {
  const key = pal.key + '|' + Math.round(cx) + '|' + Math.round(cy) + '|' + Math.round(size);
  if (EMB.halo && EMB.key === key) return EMB.halo;
  const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, size * 0.62);
  g.addColorStop(0, argb(pal.mint, 62 / 255));
  g.addColorStop(0.6, argb(pal.mint, 20 / 255));
  g.addColorStop(1, argb(pal.mint, 0));
  EMB.halo = g; EMB.key = key;
  return g;
}
/** Radar rings / ticks / sweep / comet / orbit — Android drawEmblem() up to the inner rings. */
function drawEmblemRings(cx, cy, size, t, gain, pal) {
  const beat = 0.5 + 0.5 * Math.sin(t / 720);
  ctx.save();
  ctx.globalAlpha *= clamp01((120 + 95 * beat) * gain / 255);
  ctx.fillStyle = emblemHalo(cx, cy, size, pal);
  ctx.beginPath(); ctx.arc(cx, cy, size * 0.62, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  const outer = size * 0.50;
  circle(cx, cy, size * 0.41, null, argb(pal.mint, 44 * gain / 255), 1.1);
  circle(cx, cy, outer, null, argb(pal.mint, 72 * gain / 255), 1.2);
  // 72 ticks batched into two paths (major / minor): identical pixels, 2 strokes instead of 72
  for (let pass = 0; pass < 2; pass++) {
    const major = pass === 0;
    ctx.beginPath();
    for (let i = 0; i < 72; i++) {
      if ((i % 6 === 0) !== major) continue;
      const a = i * Math.PI / 36, r0 = outer - (major ? size * 0.030 : size * 0.012);
      const ca = Math.cos(a), sa = Math.sin(a);
      ctx.moveTo(cx + ca * r0, cy + sa * r0); ctx.lineTo(cx + ca * outer, cy + sa * outer);
    }
    ctx.strokeStyle = argb(pal.mint, (major ? 120 : 60) * gain / 255);
    ctx.lineWidth = major ? 1.6 : 1;
    ctx.stroke();
  }
  for (let i = 0; i < 4; i++) {
    const ph = ((t / 7200) + i / 4) % 1;
    const R = size * (0.335 + 0.165 * ph);
    const alpha = 190 * Math.pow(1 - ph, 1.6) * gain;
    if (alpha <= 2) continue;
    circle(cx, cy, R, null, argb(pal.mint, alpha / 255), 1.7);
    circle(cx, cy, R + 2.5, null, argb(pal.mint, alpha / 4 / 255), 4.5);
  }
  const sweep = ((t / 9500) % 1) * 360, slices = 18;
  for (let k = 0; k < slices; k++) {
    const f = (k + 1) / slices;
    arcDeg(cx, cy, size * 0.33, sweep - 78 + (k * 78 / slices), 78 / slices + 0.6, argb(pal.mint, 58 * f * f * gain / 255), 2);
  }
  const la = sweep * Math.PI / 180;
  line(cx + Math.cos(la) * size * 0.14, cy + Math.sin(la) * size * 0.14, cx + Math.cos(la) * outer, cy + Math.sin(la) * outer, argb(pal.sky, 115 * gain / 255), 1.2);
  dotWeb(cx + Math.cos(la) * outer, cy + Math.sin(la) * outer, 2.6, argb(lighten(pal.sky, 0.45), 190 * gain / 255));
  arcDeg(cx, cy, size * 0.33, sweep - 16, 16, argb(lighten(pal.mint, 0.4), 170 * gain / 255), 2.6);
  arcDeg(cx, cy, size * 0.33, sweep - 36, 20, argb(pal.mint, 80 * gain / 255), 2);
  const orbit = -(((t / 16000) % 1) * 360);
  for (let i = 0; i < 12; i++) {
    const al = (i % 3 === 0) ? 92 : 40;
    arcDeg(cx, cy, size * 0.452, orbit + i * 30, (i % 3 === 0 ? 10 : 5), argb(pal.mint, al * gain / 255), 1.8);
  }
  // impact shockwave (hull drop) — Android drawEmblem()
  const hitAt = S.fx.hullHitAt || 0;
  const hp = fxBurst(t, hitAt, 560);
  if (hp < 1) {
    const R = size * (0.34 + 0.32 * fxOutCubic(hp));
    const aa = 210 * (1 - hp) * (1 - hp) * gain;
    if (aa > 2) {
      circle(cx, cy, R, null, argb(pal.red, aa / 255), 3);
      circle(cx, cy, R * 0.93, null, argb(pal.red, aa / 4 / 255), 8);
    }
  }
  circle(cx, cy, size * 0.325, null, argb(pal.mint, 235 * gain / 255), 2);
  circle(cx, cy, size * 0.298, null, argb(pal.mint, 105 * gain / 255), 1);
  // 17.0.6Beta adjust (项6): 游戏连接且在小队中 → 中心圈“大数字小圈边界”与“护盾/生命蓝色圈”之间环形中间的小光点（每名成员一个，显示上限 16）
  drawSquadOrbitDots(cx, cy, size, t, pal, gain);
}
/**
 * 17.0.6Beta v5 — 中心圈小队光点（无缝存在于等待页 / 玩家模式 / 载具模式）：
 * 只要小队里有自己（room.members 非空）就显示，每名成员一个（上限 16 仅用于显示）；
 * v5：光点固定在各自槽位（均匀分布）不再绕圈公转，只在原位轻轻漂浮（角度微摆 + 径向呼吸），与移动端一致；
 * 正常状态纯白扁平光点（无高光/球体阴影）；进入或切换有光点的界面 → 新光点渐显、旧光点飞出淡出；
 * 离开界面 / 成员离开 → 光点朝随机方向飞出屏幕并淡出；点击光点 → 旁边显示该成员 ID 3 秒。
 */
const ORBIT_LABEL_MS = 3000;
let ORBIT_SCENE = '';
function drawSquadOrbitDots(cx, cy, size, t, pal, gain) {
  const st = squadState();
  let orb = st.orbit;
  if (!orb || orb.v !== 4) { orb = { v: 4, dots: {}, out: [], last: 0, scene: '', hits: [], label: null }; st.orbit = orb; }
  if (!orb.hits) orb.hits = [];
  orb.hits.length = 0;
  const dt = orb.last ? Math.min(0.05, Math.max(0.001, (t - orb.last) / 1000)) : 0.016; orb.last = t;
  const now = Date.now();
  const gg = clamp01(gain === undefined ? 1 : gain);
  const inRoom = !!(st.room && Array.isArray(st.room.members) && st.room.members.length > 0);
  const scene = inRoom ? String(ORBIT_SCENE || 'wait') : '';
  // 进入 / 离开 / 切换有光点的界面：旧光点全部飞出淡出，新界面光点从 0 渐显
  if (orb.scene !== scene) {
    for (const id of Object.keys(orb.dots)) spawnOrbitOut(orb, orb.dots[id], cx, cy);
    orb.dots = {};
    orb.scene = scene; orb.label = null;
  }
  const members = inRoom ? st.room.members.filter(Boolean).slice(0, 16) : [];
  const n = members.length;
  const rMid = size * 0.4125 + 9;
  const dotR = Math.max(6.5, Math.min(10.5, size * 0.0175));
  const want = new Set();
  for (let i = 0; i < n; i++) {
    const m = members[i], id = String(m.id || ('i' + i));
    want.add(id);
    const slot = i * Math.PI * 2 / n;   // v5：固定槽位，不随公转
    let d = orb.dots[id];
    if (!d) {
      let s0 = 7; for (let k = 0; k < id.length; k++) s0 = (s0 * 31 + id.charCodeAt(k)) & 0xffff;
      d = orb.dots[id] = { ang: slot, rad: size * 0.352, alpha: 0, sc: 0.35, seed: (s0 % 628) / 100, col: 0xFFFFFF };
    }
    let da = slot - d.ang; da = Math.atan2(Math.sin(da), Math.cos(da));
    d.ang += da * (1 - Math.exp(-dt * 3.2));
    d.rad += (rMid - d.rad) * (1 - Math.exp(-dt * 2.4));
    d.alpha = Math.min(1, d.alpha + dt / 0.75);
    d.sc = Math.min(1, d.sc + dt / 0.75);
  }
  for (const id of Object.keys(orb.dots)) {
    if (want.has(id)) continue;
    spawnOrbitOut(orb, orb.dots[id], cx, cy);
    delete orb.dots[id];
  }
  // 飞出中的光点（成员离开 / 离开界面 / 切换界面）
  for (let i = orb.out.length - 1; i >= 0; i--) {
    const d = orb.out[i];
    d.fx += d.vx * dt; d.fy += d.vy * dt;
    d.alpha -= dt / 0.46;
    const off = d.fx < -40 || d.fx > S.W + 40 || d.fy < -40 || d.fy > S.DH + 40;
    if (d.alpha <= 0 || off) orb.out.splice(i, 1);
  }
  const ids = Object.keys(orb.dots);
  if (!ids.length && !orb.out.length) { orb.label = null; return; }
  ctx.save();
  for (let i = 0; i < orb.out.length; i++) {
    const d = orb.out[i];
    drawOrbitDot(d.fx, d.fy, dotR * d.sc, Math.max(0, d.alpha) * gg, d.col || pal.mint);
  }
  for (let i = 0; i < members.length; i++) {
    const m = members[i], id = String(m.id || ('i' + i));
    const d = orb.dots[id]; if (!d) continue;
    const col = squadMemberTone(st, m, now, pal); d.col = col;
    // 原位漂浮：角度轻微摇摆 + 径向呼吸（不再绕中心转动）
    const wob = Math.sin(t * 0.0016 + d.seed * 3.1) * 0.026 + Math.cos(t * 0.0009 + d.seed * 1.7) * 0.016;
    const rad = d.rad + Math.sin(t * 0.0013 + d.seed * 2.3) * size * 0.006;
    const x = cx + Math.cos(d.ang + wob) * rad, y = cy + Math.sin(d.ang + wob) * rad;
    drawOrbitDot(x, y, dotR * d.sc, d.alpha * gg, col);
    if (d.alpha > 0.25) orb.hits.push({ id: id, x: x, y: y, r: dotR * d.sc, ang: d.ang });
  }
  ctx.restore();
}
function orbitDotAt(x, y) {
  const orb = S.squad && S.squad.orbit;
  if (!orb || !orb.hits || !orb.hits.length) return '';
  let best = '', bd = 1e9;
  for (let i = 0; i < orb.hits.length; i++) {
    const h = orb.hits[i], d = Math.hypot(x - h.x, y - h.y);
    if (d <= h.r + 14 && d < bd) { bd = d; best = h.id; }
  }
  return best;
}
function drawOrbitDotLabelWeb() {
  const orb = S.squad && S.squad.orbit;
  if (!orb || !orb.label || !orb.label.id) return;
  const now = Date.now(), left = orb.label.until - now;
  if (left <= 0) { orb.label = null; return; }
  const hid = (orb.hits || []).find(h => h.id === orb.label.id);
  if (!hid) return;
  const pal = P(), la = clamp01(left / 300);
  const fs = Math.max(13, Math.min(19, hid.r * 1.75));
  const s = 'ID: ' + orb.label.id;
  const tw = measureT(s, fs, true, false) + 26, th = fs + 14;
  const dx = Math.cos(hid.ang), dy = Math.sin(hid.ang);
  // 光点在圆的左半边 → 标签放在光点左侧；右半边 → 放在右侧
  let lx = dx < 0 ? (hid.x + dx * (hid.r + 15) - tw) : (hid.x + dx * (hid.r + 15));
  let ly = hid.y + dy * (hid.r + 12) - th / 2;
  lx = clamp(lx, 6, Math.max(6, S.W - tw - 6));
  ly = clamp(ly, 6, Math.max(6, S.DH - th - 6));
  ctx.save(); ctx.globalAlpha *= la;
  line(hid.x + dx * (hid.r + 2), hid.y + dy * (hid.r + 2), clamp(hid.x + dx * (hid.r + 13), lx + 4, lx + tw - 4), clamp(hid.y + dy * (hid.r + 10), ly + 4, ly + th - 4), argb(pal.mint, 0.8), 1.4);
  rr(lx, ly, tw, th, 8, argb(pal.panel, 0.97), argb(pal.mint, 0.92), 1.6);
  txt(s, lx + tw / 2, ly + th / 2 + 0.5, fs, argb(pal.cream, 0.99), 'center', true, false);
  ctx.restore();
}
function spawnOrbitOut(orb, d, cx, cy) {
  const a = Math.random() * Math.PI * 2, sp = 1250 + Math.random() * 900;
  orb.out.push({
    fx: cx + Math.cos(d.ang) * d.rad, fy: cy + Math.sin(d.ang) * d.rad,
    vx: Math.cos(a) * sp, vy: Math.sin(a) * sp, alpha: d.alpha, sc: d.sc, col: d.col || 0xFFFFFF,
  });
}
function drawOrbitDot(x, y, r, a, col) {
  if (a <= 0.01 || r <= 0.3) return;
  // 扁平纯色光点 + 柔光晕：去掉高光点 / 球体明暗（不再是 3D 球状）
  const halo = r * 2.5;
  const g = ctx.createRadialGradient(x, y, r * 0.55, x, y, halo);
  g.addColorStop(0, argb(col, 0.40 * a));
  g.addColorStop(0.55, argb(col, 0.15 * a));
  g.addColorStop(1, argb(col, 0));
  ctx.fillStyle = g; ctx.beginPath(); ctx.arc(x, y, halo, 0, Math.PI * 2); ctx.fill();
  circle(x, y, r, argb(col, 0.98 * a));
}
/** Shield faces around the emblem — Android drawShields() (1 face bubble / 2 front-back / 4 quadrant). */
const SH = { tw: [0, 0, 0, 0], ready: [false, false, false, false], rippleAt: [0, 0, 0, 0] };
function shieldFacesOf(s) {
  if (!s || !s.hasShield) return null;
  if (Array.isArray(s.shieldFaces) && s.shieldFaces.length) return s.shieldFaces.map(v => clamp01(Number(v) || 0));
  return [clamp01(Number(s.shieldLevel) || 0)];
}
function faceForArcWeb(n, arcIdx) {
  if (n <= 1) return 0;
  if (n === 2) return arcIdx === 0 ? 0 : (arcIdx === 2 ? 1 : -1);
  return Math.min(arcIdx, n - 1);
}
function drawShieldsAndroid(cx, cy, size, t, s, pal) {
  const faces = shieldFacesOf(s);
  if (!faces) return;
  const n = faces.length, r = size * 0.5 + 18, sw = 16;
  for (let arcIdx = 0; arcIdx < 4; arcIdx++) {
    const face = faceForArcWeb(n, arcIdx);
    if (face < 0) continue;
    const fi = Math.min(face, 3);
    const v = clamp01(faces[face]);
    let start, sweep;
    if (n === 2) { start = arcIdx === 0 ? -174 : 6; sweep = 168; }
    else { start = -90 + arcIdx * 90 - 41; sweep = 82; }
    if (SH.ready[fi] && v < SH.tw[fi] - 0.012) SH.rippleAt[fi] = t;
    SH.ready[fi] = true;
    SH.tw[fi] += (v - SH.tw[fi]) * 0.18;                 // the arc glides to its new value
    const sv = clamp01(SH.tw[fi]);
    const down = v <= 0.001, low = !down && v < 0.3;
    let col = pal.sky, a = 1;
    if (down) { col = pal.red; a = 0.35 + 0.65 * Math.abs(Math.sin(t / 90)); }
    else if (low) { col = pal.red; a = 0.45 + 0.55 * Math.abs(Math.sin(t / 160)); }
    arcDeg(cx, cy, r, start, sweep, argb(pal.line2, 95 / 255), sw);
    if (!down) {
      arcDeg(cx, cy, r, start, sweep * sv, argb(col, 235 * a / 255), sw);
      if (sv > 0.01) {
        const end = start + sweep * sv;
        arcDeg(cx, cy, r, end - 3.5, 3.5, argb(lighten(col, 0.6), 245 * a / 255), sw + 1.5);
        arcDeg(cx, cy, r, end - 14, 10, argb(lighten(col, 0.45), 110 * a / 255), sw * 0.45);
        if (sv > 0.2) {
          const ph = ((t / 2100) + arcIdx * 0.27) % 1;
          const sh = start + sweep * sv * ph;
          arcDeg(cx, cy, r, sh - 9, 18, argb(lighten(col, 0.7), 95 * a / 255), sw * 0.44);
        }
      }
    } else arcDeg(cx, cy, r, start, sweep, argb(pal.red, 120 * a / 255), sw);
    const rp = fxBurst(t, SH.rippleAt[fi], 640);
    if (rp < 1) {
      const e = fxOutCubic(rp), ra = 220 * (1 - rp) * (1 - rp);
      if (ra > 2) {
        arcDeg(cx, cy, r + 26 * e, start + 2, sweep - 4, argb(lighten(col, 0.35), ra / 255), 3.2);
        arcDeg(cx, cy, r - 4 + 10 * e, start + 4, sweep - 8, argb(pal.red, ra / 3 / 255), 7);
      }
    }
  }
  if (n === 1) circle(cx, cy, r + 17, null, argb(pal.sky, 60 / 255), 1.2);
}
/** Ship centre: hull value + labels + shields — Android drawHull(). */
function drawEmblemShip(cx, cy, size, t, s, pal) {
  const bootAt = S.fx.bootAt || 0, BOOT_MS = 1300;
  if (bootAt > 0 && t - bootAt >= 0 && t - bootAt < BOOT_MS) {
    // 与移动端 drawHull 一致：一键启动时中心圈显示进度环 + 启动中 + 百分比
    const p = clamp01((t - bootAt) / BOOT_MS);
    arcDeg(cx, cy, size * 0.36, -90, 360 * p, argb(pal.hot, 240 / 255), 7);
    arcDeg(cx, cy, size * 0.36, -90, 360, argb(pal.line2, 90 / 255), 7);
    txt('启动中', cx, cy + size * 0.03, size * 0.115, argb(pal.cream, 1), 'center', true, false, 'alphabetic');
    txt(Math.round(p * 100) + '%', cx, cy + size * 0.13, size * 0.055, argb(pal.hot, 240 / 255), 'center', true, true, 'alphabetic');
    return;
  }
  if (!s || !powerOn(s)) {
    txt('主电源关闭', cx, cy - size * 0.01, size * 0.105, argb(pal.cream, 235 / 255), 'center', true, false, 'alphabetic');
    txt('POWER OFF', cx, cy + size * 0.085, size * 0.048, argb(pal.dim, 235 / 255), 'center', true, true, 'alphabetic');
    txt('按下下方「一键启动」', cx, cy + size * 0.165, size * 0.042, argb(pal.dim2, 245 / 255), 'center', false, false, 'alphabetic');
    return;
  }
  const hull = (s && s.hasHealth) ? clamp01(s.health) : -1;
  const hv = hull < 0 ? '—' : String(Math.round(hull * 100));
  const nowH = S.lastNow || Date.now(), fxH = S.fx;
  if (fxH.hullShown === undefined) fxH.hullShown = hull < 0 ? 0 : hull * 100;
  if (hull >= 0) {
    if (hull * 100 < fxH.hullShown - 0.4) fxH.hullHitAt = nowH;
    fxH.hullShown = hull * 100;
  }
  if (fxH.hull === null || fxH.hull === undefined) fxH.hull = fxH.hullShown;
  fxH.hull += (fxH.hullShown - fxH.hull) * 0.2;
  const hp = fxBurst(nowH, fxH.hullHitAt, 460);
  const pop = hp < 1 ? (1 - fxOutCubic(hp)) : 0;
  let ts = size * 0.44;
  const w = measureT(hv, ts, true, true), maxW = size * 0.54;
  if (w > maxW) ts *= maxW / w;
  ts *= 1 + 0.07 * pop;
  const col = hull < 0 ? pal.dim : (hull < 0.3 ? pal.red : mixColor(pal.cream, pal.red, 0.60 * pop));
  const glow = argb((hull < 0.3 || pop > 0.2) ? pal.red : pal.mint, (120 + 95 * pop) / 255);
  const baseY = cy + ts * 0.34;
  textGlowWeb(hv, cx, baseY, ts, argb(col, 1), glow);
  txt('HULL · ' + T('装甲'), cx, cy - ts * 0.62, size * 0.042, argb(pal.dim, 225 / 255), 'center', true, true, 'alphabetic');
  if (s && s.hasShield) {
    txt(T('护盾') + ' ' + Math.round(clamp01(s.shieldLevel) * 100) + '%', cx, baseY + size * 0.085, size * 0.045,
      argb(shieldBroken(s) ? pal.red : pal.sky, 235 / 255), 'center', true, true, 'alphabetic');
  }
  drawShieldsAndroid(cx, cy, size, t, s, pal);
}
/** Waiting / disconnected centre — Android drawEmblem() MODE_WAIT branch. */
function drawEmblemWait(cx, cy, size, t, live, pal) {
  const head = live ? '等待中' : '连接断开';
  const hfs = Math.max(size * 0.075, Math.min(size * 0.128, size * 0.128));
  fitTxt(head, cx, cy, hfs, size * 0.075, argb(live ? pal.cream : pal.red, 242 / 255), 'center', true, true, size * 0.64);
  txt(live ? 'WAITING' : 'DISCONNECTED', cx, cy + size * 0.12, Math.min(17, size * 0.052),
    argb(live ? pal.mint : pal.red, 225 / 255), 'center', true, true);
}
function drawShipCenter(s, t) {
  const pal = P(), cx = L.cx, cy = L.cy, size = L.logoSize || (L.ringR * 2);
  // title above emblem (page-independent: drawn by drawShipTitle, skipped while a page slide is in flight)
  if (s && !S.fx.skipTitle) drawShipTitle(s);
  // Android 17.0.0 emblem: radar rings + hull + shields, all proportional to `size`
  ORBIT_SCENE = 'ship';
  drawEmblemRings(cx, cy, size, t, 1, pal);
  drawEmblemShip(cx, cy, size, t, s, pal);
  // page name + page dots live in the band below the emblem (Android belowR, 1:1 port):
  // 飞行/能量/舱门/战斗 + FLIGHT/POWER/DOORS/COMBAT, dots at cy+24 with 26 px gap.
  const below = L.below || { y: cy + size * 0.5 + 26, h: 60 };
  const bT = below.y, bB = below.y + below.h, bCx = cx;
  const by = bT + (bB - bT) * 0.42;
  const pg = clamp(S.page | 0, 0, 3);
  const pgCn = T(SHIP_PAGE_CN[pg]), pgEn = SHIP_PAGE_EN[pg];
  const twCn = measureT(pgCn, 28, true, true), twEn = measureT(pgEn, 13, false, false);
  const x0 = bCx - (twCn + 14 + twEn) / 2;
  txt(pgCn, x0, by, 28, argb(pal.cream, 0.96), 'left', true, true);
  txt(pgEn, x0 + twCn + 14, by, 13, argb(pal.dim, 225 / 255), 'left', true, false);
  const n = 4, dotGap = 26, dx0 = bCx - dotGap * (n - 1) / 2, dp = fxWave(t, 1300, 0);
  for (let i = 0; i < n; i++) {
    const on = i === pg;
    if (on) circle(dx0 + i * dotGap, by + 24, 9 + 3 * dp, null, argb(pal.mint, (90 + 70 * dp) / 255), 1.6);
    circle(dx0 + i * dotGap, by + 24, on ? 5.4 + 1.2 * dp : 3.6, on ? argb(mixColor(pal.mint, lighten(pal.mint, 0.6), 0.5 * dp), 0.97) : argb(pal.dim2, 230 / 255));
  }
}
const SHIP_PAGE_CN = ['飞行', '能量', '系统', '战斗'];
const SHIP_PAGE_EN = ['FLIGHT', 'POWER', 'SYSTEM', 'COMBAT'];
function panelHeader(r, cn, en) {
  const pal = P(), t = S.lastNow || Date.now();
  rr(r.x + 2, r.y + 2, 4, 20, 2, argb(pal.mint, 0.85));
  txt(T(cn), r.x + 14, r.y + 12, 19, argb(pal.cream, 0.96), 'left', true, false);
  txt(en, r.x + 16 + measureT(T(cn), 19, true, false), r.y + 13, 12, argb(pal.dim, 0.85), 'left', true, true);
  line(r.x, r.y + 30, r.x + r.w, r.y + 30, argb(pal.line2, 0.55), 1);
  // StarBoxVM: mint lead-in line grows from the left when the page switches (260 ms) with a bright tip
  const e = S.fx.ghost ? 0 : fxOutCubic(clamp01((t - (S.fx.pageAt || 0)) / 260));
  const lead = 46 * e;
  if (lead > 0.5) {
    line(r.x, r.y + 30, r.x + lead, r.y + 30, argb(pal.mint, 0.88), 2.2);
    if (e < 0.999) circle(r.x + lead, r.y + 30, 2.3, argb(lighten(pal.mint, 0.6), 0.95));
  }
  return r.y + 40;
}
function drawInfoRows(rows, x0, y0, x1, y1, t) {
  const pal = P(), n = rows.length; if (!n) return;
  const rowH = (y1 - y0) / n;
  const nowT = S.lastNow || Date.now(), fx = S.fx;
  rows.forEach((row, i) => {
    const y = y0 + i * rowH + rowH / 2;
    const col = typeof row.col === 'string' ? row.col : argb(row.col || pal.cream, 0.95);
    const fs = clamp(rowH * 0.28, 15, 21);
    txt(T(row.k), x0, y, fs, argb(pal.cream, 0.93), 'left', true, false);
    fitTxt(row.v, x1, y, fs, 12, col, 'right', true, false, (x1 - x0) * 0.55);
    // StarBoxVM: a value that just changed flashes bright for ~0.5 s with a fading underline
    const rk = row.k + '|' + Math.round(x0);
    const vs = String(row.v);
    const pv = fx.rowPrev[rk];
    let fa = fx.rowFlash[rk] || 0;
    if (pv !== undefined && pv !== vs) { fa = nowT; fx.rowFlash[rk] = fa; }
    fx.rowPrev[rk] = vs;
    const fp = fxBurst(nowT, fa, 520);
    if (fp < 1) {
      const fe = 1 - fxOutCubic(fp);
      ctx.save(); ctx.globalAlpha *= 0.78 * fe;
      fitTxt(row.v, x1, y, fs, 12, argb(0xFFFFFF, 0.95), 'right', true, false, (x1 - x0) * 0.55);
      ctx.restore();
      const lw = Math.min(110, (x1 - x0) * 0.3);
      line(x1 - lw, y + fs * 0.62, x1, y + fs * 0.62, argb(lighten(pal.mint, 0.4), 0.75 * fe), 1.8);
    }
    line(x0, y0 + (i + 1) * rowH, x1, y0 + (i + 1) * rowH, argb(pal.line2, 0.22), 1);
  });
}
function shipPanelRows(s, page) {
  const pal = P(), hasV = !!(s && s.hasVehicle), hasP = hasV && s.hasPower, hasS = hasV && s.hasSettings, hasA = !!(s && s.hasActor);
  const C = pal, ground = isGroundVehicleWeb(s);
  if (page === 0 && ground) {
    return {
      lt: ['行驶数据', 'DRIVING DATA', '当前速度', hasV && s.hasSpeed ? Math.round(s.speed) + ' m/s' : '—', ''],
      lrows: [
        { k: '离地高度', v: hasV && s.hasRadarAlt ? fmtNum(s.radarAlt, 0) + ' m' : '—', col: hasV ? C.cream : C.dim },
        { k: '垂直速度', v: hasV ? (s.vsi >= 0 ? '+' : '') + s.vsi.toFixed(1) + ' m/s' : '—', col: hasV ? C.cream : C.dim },
        { k: '航向', v: hasV ? String(Math.round(s.heading)).padStart(3, '0') + '°' : '—', col: hasV ? C.cream : C.dim },
        { k: '大气密度', v: hasV ? fmtNum(s.atmDensity, 2) : '—', col: hasV ? C.cream : C.dim },
        { k: '状态', v: hasV ? T(speedMoving(s) ? '行驶中' : '已停放') : '—', col: hasV ? C.mint : C.dim }
      ],
      rt: ['动力与燃料', 'POWER & FUEL'],
      rrows: [
        { k: 'G 当前', v: hasV && s.hasG ? fmtNum(s.gCurrent, 1) : '—', col: hasV ? C.cream : C.dim },
        { k: 'G 峰值', v: hasV && s.hasG ? fmtNum(s.gMax, 1) : '—', col: hasV ? C.cream : C.dim },
        { k: '加力储备', v: hasV && s.hasBoost ? pctStr(s.boostReserves) : '—', col: hasV && s.hasBoost && s.boostCritical ? C.red : (hasV ? C.cream : C.dim) },
        { k: '推力输出', v: hasV && s.hasBoost ? pctStr(s.boostOutput) : '—', col: hasV ? C.cream : C.dim },
        { k: '氢燃料', v: hasV && s.hasHydrogen ? pctStr(s.hydrogenFuel) : '—', col: hasV ? C.cream : C.dim },
        { k: '主模式', v: hasV ? masterModeText(s.masterMode) : '—', col: hasV ? C.mint : C.dim },
        { k: '载具类型', v: T('地面载具'), col: C.mint }
      ]
    };
  }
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
  if (page === 2 && ground) {
    return {
      lt: ['系统与灯光', 'SYSTEM & LIGHTS'],
      lrows: [
        { k: '舱门开合', v: hasV ? T(doorNowWeb(s, S.lastNow || Date.now()).state === 'OPENED' ? '已打开' : '已关闭') : '—', col: hasV ? (doorNowWeb(s, S.lastNow || Date.now()).state === 'OPENED' ? C.hot : C.mint) : C.dim2 },
        { k: '舱门锁', v: hasV && s.hasDoors ? T(String(s.doorLock).includes('LOCKED') ? '已上锁' : '未上锁') : '—', col: hasV && s.hasDoors ? (String(s.doorLock).includes('LOCKED') ? C.mint : C.hot) : C.dim2 },
        { k: '车灯', v: hasV && s.hasLights ? T(s.lightsOn ? '开' : '关') : '—', col: hasV && s.hasLights && s.lightsOn ? C.mint : C.dim },
        { k: '夜视', v: hasS ? T(s.nightVision ? '开' : '关') : '—', col: hasS && s.nightVision ? C.mint : C.dim },
        { k: '停火区', v: hasA ? T(s.armistice ? '是' : '否') : '—', col: hasA && s.armistice ? C.lime : C.dim },
        { k: '位置', v: hasA && s.locName ? s.locName : '—', col: hasA ? C.cream : C.dim2 }
      ],
      rt: ['载具信息', 'VEHICLE INFO'],
      rrows: [
        { k: '类型', v: T('地面载具'), col: C.mint },
        { k: '制造商', v: hasV && s.shipMaker ? s.shipMaker : '—', col: hasV ? C.cream : C.dim2 },
        { k: '型号', v: hasV && (s.shipName || s.shipClass) ? (s.shipName || s.shipClass) : '—', col: hasV ? C.cream : C.dim2 },
        { k: '驾驶员', v: hasA && s.playerName ? s.playerName : '—', col: hasA ? C.cream : C.dim2 },
        { k: '位置', v: hasA && s.locName ? s.locName : '—', col: hasA ? C.cream : C.dim2 },
        { k: '状态', v: hasV ? T(speedMoving(s) ? '行驶中' : '已停放') : '—', col: hasV ? C.mint : C.dim2 }
      ]
    };
  }
  if (page === 2) {
    const open = hasV && s.hasDoors ? String(s.doorOpen) : '', lock = hasV && s.hasDoors ? String(s.doorLock) : '';
    const advHud = (s && s.masterMode && String(s.masterMode).includes('NAV')) ? !!s.advHudNav : !!s.advHudScm;
    return {
      lt: ['系统与灯光', 'SYSTEM & LIGHTS'],
      lrows: [
        { k: '舱门开合', v: hasV ? T(doorNowWeb(s, S.lastNow || Date.now()).state === 'OPENED' ? '已打开' : '已关闭') : '—', col: hasV ? (doorNowWeb(s, S.lastNow || Date.now()).state === 'OPENED' ? C.hot : C.mint) : C.dim2 },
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
  drawArrow(L.prev, -1, S.pressed === '__prev', false, t);
  drawArrow(L.next, 1, S.pressed === '__next', false, t);
  // ATC
  drawActionButton('v_atc_request', L.atc, { primary: true, hitKey: 'slot:atc', hitExtra: {} });
  // mode switch
  drawActionButton('__settings', L.modeBtn, { hitKey: 'modebtn', hitExtra: {} });
  // main power off: the speed panel becomes the one-key start plate (matches Android drawStart)
  if (bottomShowsStartWeb(s)) { drawStartWeb(s, t); return; }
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
/** One-key start plate shown in the speed panel while main power is off. */
function drawStartWeb(s, t) {
  const pal = P(), r = L.speed, pressed = S.pressed === '__start';
  const bootAt = S.fx.bootAt || 0, BOOT_MS = 1300;
  const busy = bootAt > 0 && (t - bootAt) >= 0 && (t - bootAt) < BOOT_MS;
  const pulse = 0.5 + 0.5 * Math.sin(t / 500);
  const fill = pressed ? argb(pal.hot, 0.36) : argb(pal.hot, 0.13 + 0.10 * pulse);
  bevelBox(r.x, r.y, r.w, r.h, 11, fill, argb(pal.hot, 0.86 + 0.12 * pulse), pressed ? 3.2 : 2.4);
  const cy = r.y + r.h * 0.46;
  const label = T('一键启动'), sub = busy ? T('启动中') : 'ONE-KEY START';
  const rad = Math.min(26, r.h * 0.24);
  const lw = measureT(label, 28, true, true);
  const total = rad * 2 + 12 + lw;
  const ix = r.x + (r.w - total) / 2 + rad, tx = ix + rad + 12 + lw / 2;
  // power glyph + rotating segmented halo (slow idle, fast while booting)
  circle(ix, cy, rad, null, argb(pal.hot, 0.95), 3);
  line(ix, cy - rad, ix, cy - rad * 0.2, argb(pal.hot, 0.95), 3);
  const spin = (((t / (busy ? 2.4 : 26.0)) % 360) * Math.PI) / 180;
  for (const [off, len, al] of [[0, 76, 0.9], [120, 34, 0.5], [200, 16, 0.28]]) {
    const a0 = spin + off * Math.PI / 180, a1 = a0 + len * Math.PI / 180;
    arc(ix, cy, rad + 8, a0, a1, argb(pal.hot, al), 2.4);
  }
  const hp = (t % 1000) / 1000;
  circle(ix, cy, rad + 8 + 14 * hp, null, argb(pal.hot, 0.46 * (1 - hp)), 2);
  const textCol = argb(mixColor(pal.cream, pal.hot, 0.35 * pulse), 0.98);
  txt(label, tx, cy + 2, 28, textCol, 'center', true, false);
  txt(sub, tx, r.y + r.h - 16, 11.5, argb(pal.hot, 0.92), 'center', true, true);
  if (busy) {
    const bp = clamp01((t - bootAt) / BOOT_MS);
    const px = r.x + 20, pw = r.w - 40, py = r.y + r.h - 9;
    rr(px, py, pw, 4, 2, argb(pal.panel2, 0.8));
    rr(px, py, pw * bp, 4, 2, argb(pal.hot, 0.96));
  }
  addHit('__start', r);
}
function oneKeyStartWeb() {
  S.fx.bootAt = Date.now();
  if (S.seatHold) S.seatHold.userAt = Date.now();
  if (S.preview) { groundSimWebAction('__start'); fireAction('v_power_set_on'); return; }
  // Ground vehicles keep their existing local synthetic model + legacy fallback untouched.
  if (S.snap && isGroundVehicleWeb(S.snap)) {
    groundSimWebAction('__start');
    const acts = S.actions;
    if (!acts || !acts.size || acts.has('v_flightready')) { fireAction('v_flightready'); return; }
    if (acts.has('v_power_set_on')) {
      fireAction('v_power_set_on');
      if (acts.has('v_power_set_thrusters_on')) setTimeout(() => fireAction('v_power_set_thrusters_on'), 180);
      else if (acts.has('v_power_toggle_thrusters')) setTimeout(() => fireAction('v_power_toggle_thrusters'), 180);
      return;
    }
    if (acts.has('v_power_toggle')) {
      fireAction('v_power_toggle');
      if (acts.has('v_power_toggle_thrusters')) setTimeout(() => fireAction('v_power_toggle_thrusters'), 180);
      return;
    }
    fireAction('v_flightready');
    return;
  }
  beginShipStartWeb();
}
function startHasActionWeb(act) {
  const a = S.actions;
  return !a || !a.size || a.has(act);   // action list not loaded yet: optimistic official action
}
function pickPowerStartActionWeb() {
  if (startHasActionWeb('v_power_set_on')) return 'v_power_set_on';
  // A toggle is only safe while power is actually off (otherwise it would switch power OFF).
  if (S.snap && !powerOn(S.snap) && S.actions && S.actions.size && S.actions.has('v_power_toggle')) return 'v_power_toggle';
  if (startHasActionWeb('v_flightready')) return 'v_flightready';
  return 'v_power_set_on';
}
function cancelShipStartWeb() {
  if (!S.fx) return;
  S.fx.startGen = (S.fx.startGen || 0) + 1;
  S.fx.startCls = ''; S.fx.startThrSent = false; S.fx.startPowerTries = 0; S.fx.startPowerAct = ''; S.fx.startPoll = 0;
}
function beginShipStartWeb() {
  const gen = (S.fx.startGen = (S.fx.startGen || 0) + 1);
  const s = S.snap;
  S.fx.startCls = s ? String(s.shipClass || '') : '';
  S.fx.startThrSent = false; S.fx.startPowerTries = 0; S.fx.startPoll = 0;
  const act = pickPowerStartActionWeb();
  S.fx.startPowerAct = act;
  fireAction(act);
  setTimeout(() => shipStartTickWeb(gen), 850);
}
function shipStartTickWeb(gen) {
  if (!S.fx || gen !== (S.fx.startGen || 0) || S.preview) return;
  const s = S.snap;
  if (!s || !s.hasVehicle || isGroundVehicleWeb(s)) return;
  if (String(s.shipClass || '') !== String(S.fx.startCls || '')) return;
  if (s.hasActor && !seated(s)) return;
  if (!powerOn(s)) {
    // Explicit pwr OFF means the player pressed U (or the ship is cold): never re-fire power
    // against that. Only when telemetry has no OFF confirmation (e.g. action list/frame race)
    // retry the idempotent SET action once; a toggle is never resent blindly.
    const pwrOff = String(s.annPwr || '').toUpperCase().endsWith('_OFF');
    if (!pwrOff && S.fx.startPowerAct === 'v_power_set_on' && S.fx.startPowerTries < 1 && startHasActionWeb('v_power_set_on')) {
      S.fx.startPowerTries++;
      fireAction('v_power_set_on');
      setTimeout(() => shipStartTickWeb(gen), 900);
    } else if ((S.fx.startPoll || 0) < 4) {
      // Wait for the reactor to spin up (or for telemetry to confirm OFF) without sending
      // anything else; a later U keeps this poll harmless because it only observes.
      S.fx.startPoll = (S.fx.startPoll || 0) + 1;
      setTimeout(() => shipStartTickWeb(gen), 650);
    }
    return;
  }
  if (!s.hasPower || s.pwThr) return;   // ship already has main power + engines on
  if (!S.fx.startThrSent) {
    let act = '';
    if (startHasActionWeb('v_power_set_thrusters_on')) act = 'v_power_set_thrusters_on';
    else if (S.actions && S.actions.size && S.actions.has('v_power_toggle_thrusters')) act = 'v_power_toggle_thrusters';
    if (!act) return;
    S.fx.startThrSent = true;
    fireAction(act);
    if (act === 'v_power_set_thrusters_on') setTimeout(() => shipStartAfterThrustersWeb(gen, true), 900);
  }
}
function shipStartAfterThrustersWeb(gen, allowRetry) {
  if (!S.fx || gen !== (S.fx.startGen || 0) || S.preview) return;
  const s = S.snap;
  if (!s || !s.hasVehicle || isGroundVehicleWeb(s)) return;
  if (String(s.shipClass || '') !== String(S.fx.startCls || '')) return;
  if (s.hasActor && !seated(s)) return;
  if (!powerOn(s) || !s.hasPower || s.pwThr) return;
  if (allowRetry && startHasActionWeb('v_power_set_thrusters_on')) {
    fireAction('v_power_set_thrusters_on');
    setTimeout(() => shipStartAfterThrustersWeb(gen, false), 900);
  }
}
function chevronsFlowWeb(cx, cy, dir, count, size, color, sw, t, periodMs) {
  // 照搬 Android chevronsFlow：沿行进方向依次点亮的粗线雪佛龙，只脉冲透明度，不移动字形
  const gap = size * 1.28, span = (count - 1) * gap + size;
  const tip0 = dir < 0 ? cx - span / 2 : cx + span / 2;
  ctx.save();
  ctx.lineCap = 'round'; ctx.lineJoin = 'round'; ctx.lineWidth = sw;
  for (let k = 0; k < count; k++) {
    const order = (span - Math.abs(k * gap)) / span;
    const ph = fxFrac(t / periodMs - order * 0.55 + 1.0);
    const d = (ph - 0.52) / 0.20;
    const pulse = Math.exp(-0.5 * d * d);
    const a = 0.34 + 0.66 * pulse;
    const col = mixColor(color, lighten(color, 0.75), 0.55 * pulse);
    ctx.strokeStyle = argb(col, a);
    const tip = tip0 - dir * (k * gap);
    ctx.beginPath();
    if (dir < 0) { ctx.moveTo(tip + size, cy - size); ctx.lineTo(tip, cy); ctx.lineTo(tip + size, cy + size); }
    else { ctx.moveTo(tip - size, cy - size); ctx.lineTo(tip, cy); ctx.lineTo(tip - size, cy + size); }
    ctx.stroke();
  }
  ctx.restore();
}
function drawArrow(r, dir, pr, edge, t) {
  // 与 Android drawArrow 1:1：切角斜边页切换键（图3/图4），按压缩放只改变填充和箭头亮度
  const pal = P();
  const l = r.x, tp = r.y, rt = r.x + r.w, b = r.y + r.h, h = b - tp, w = rt - l;
  const cut = Math.min(22, h * 0.2), slant = Math.min(30, w * 0.2);
  const fill = pr ? argb(mixColor(pal.bg, pal.panel2, 0.45), 1) : argb(pal.bg, 235 / 255);
  const stroke = edge ? argb(pal.line2, 110 / 255) : argb(pal.sky, (pr ? 170 : 215) / 255);
  const chev = edge ? pal.dim2 : (pr ? pal.cream : lighten(pal.sky, 0.35));
  ctx.save();
  ctx.beginPath();
  if (dir < 0) {
    ctx.moveTo(l, tp + cut); ctx.lineTo(l + cut, tp); ctx.lineTo(rt - slant, tp);
    ctx.lineTo(rt, b); ctx.lineTo(l + cut * 0.5, b); ctx.lineTo(l, b - cut * 0.5);
  } else {
    ctx.moveTo(rt, tp + cut); ctx.lineTo(rt - cut, tp); ctx.lineTo(l + slant, tp);
    ctx.lineTo(l, b); ctx.lineTo(rt - cut * 0.5, b); ctx.lineTo(rt, b - cut * 0.5);
  }
  ctx.closePath();
  ctx.fillStyle = fill; ctx.fill();
  ctx.strokeStyle = stroke; ctx.lineWidth = 2.2; ctx.lineJoin = 'round'; ctx.stroke();
  const tick = edge ? argb(pal.dim2, 150 / 255) : argb(pal.sky, 190 / 255);
  line(l + cut + 8, tp + 9, l + cut + 34, tp + 9, tick, 2);
  line(rt - cut - 8, b - 9, rt - cut - 34, b - 9, tick, 2);
  const size = Math.min(h * 0.17, w * 0.10);
  chevronsFlowWeb((l + rt) / 2 + (dir < 0 ? -slant * 0.25 : slant * 0.25), (tp + b) / 2, dir, 3, size, chev,
    Math.max(4, size * 0.34), t || 0, pr ? 520 : 1500);
  ctx.restore();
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
function heartStoppedWeb(s) { return !!(s && s.hasPHealth && s.pHealth <= 0.0001); }
function drawEcg(x0, y0, x1, y1, s, has, t, col, alertLvl, blink) {
  const pal = P(), w = x1 - x0, mid = (y0 + y1) / 2, amp = (y1 - y0) * 0.42;
  if (heartStoppedWeb(s)) {
    // Asystole at zero health: static flat red trace, no scrolling / heartbeat animation.
    ctx.save();
    ctx.strokeStyle = argb(pal.red, 0.25); ctx.lineWidth = 1;
    ctx.beginPath(); for (let i = 0; i <= 6; i++) { const x = x0 + w * i / 6; ctx.moveTo(x, y0); ctx.lineTo(x, y1); } ctx.stroke();
    line(x0, mid, x1, mid, argb(pal.red, 0.42), 4.5);
    line(x0, mid, x1, mid, argb(pal.red, 1), 2.4);
    ctx.restore();
    return;
  }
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
  ctx.strokeStyle = argb(pal.mint, 0.22); ctx.lineWidth = 6.5; ctx.lineJoin = 'round'; ctx.stroke();
  // bright probe dot at the leading edge of the trace (mobile 心跳扫描头的同款高亮)
  const ptt = (t + 1300) % cycle / cycle, py = mid - amp * ecgShape(ptt);
  circle(x1 - 4, py, 3.2, argb(lighten(hexToRgb(pal.mint)[0] ? pal.mint : pal.mint, 0.45), 0.95));
  ctx.restore();
}
function drawPlayerBody(s, t) {
  const pal = P(), page = S.playerPage;
  drawSides(s, t, 'player', page);
  drawPlayerCenter(s, t);
  drawPlayerInfo(s, t);
  drawPlayerBottom(s, t);
}
// Android drawPagePart(): everything that belongs to the current page and slides on a page turn.
function drawPagePart(s, t, md, page, ppage) {
  if (md === 'ship') { drawSides(s, t, 'ship', page); drawShipInfo(s, t, page); }
  else { drawSides(s, t, 'player', ppage); }
}
// Android drawChrome(): emblem, title, page-independent info, bottom bar — never slides on page turns.
function drawChrome(s, t, md) {
  if (md === 'ship') { drawShipCenter(s, t); drawShipBottom(s, t); }
  else { drawPlayerCenter(s, t); drawPlayerInfo(s, t); drawPlayerBottom(s, t); }
}
function drawPlayerCenter(s, t) {
  const pal = P(), cx = L.cx, cy = L.cy, size = L.logoSize || (L.ringR * 2);
  // 与 Android drawPlayerInfo()/drawPlayerHull() 1:1 对齐：上方标题区、中心环、生命值/血氧/页面标签。
  const ab = L.above || { y: cy - size * 0.5 - 100, w: size + 60, h: 90 };
  const ty = ab.y + ab.h * 0.46;
  fitTxt(T('生命体征'), cx, ty, 27, 17, argb(pal.cream, 0.96), 'center', true, false, Math.max(120, ab.w));
  txt('VITALS · ON FOOT', cx, ty + 22, 12.5, argb(pal.dim, 225 / 255), 'center', true, false);
  ORBIT_SCENE = 'player';
  drawEmblemRings(cx, cy, size, t, 1, pal);
  drawEmblemPlayer(cx, cy, size, t, s, pal);
  const below = L.below || { y: cy + size * 0.5 + 26, h: 60 };
  const by = below.y + below.h * 0.42;
  const pn = playerPages();
  const pgLabel = S.playerPage === 0
    ? (T('收藏') + '  FAVOURITES ★ ' + S.favorites.length + ' / 8')
    : T('第 {0} / {1} 页').replace('{0}', String(S.playerPage + 1)).replace('{1}', String(pn)) + '  ·  PAGE';
  txt(pgLabel, cx, by, 17, argb(pal.cream, 0.95), 'center', true, false);
  pageDots(cx, by + 24, pn, S.playerPage);
}
/** Player emblem centre — Android drawPlayerHull(): glowing number, alert colour, life arc with comet head. */
function drawEmblemPlayer(cx, cy, size, t, s, pal) {
  const has = !!(s && s.hasPHealth && s.pHealthMax > 0);
  const frac = has ? clamp01(s.pHealth / s.pHealthMax) : 0;
  const lvl = S.alert.lvl || 0;
  const aCol = lvl === 3 ? pal.red : (lvl === 1 ? pal.yellow : (lvl === 4 ? pal.lime : 0));
  const col = !has ? pal.dim : (aCol ? lighten(aCol, 0.12) : pal.cream);
  const hv = has ? String(Math.round(frac * 100)) : '—';
  // 缓动血量弧 + 受伤爆点
  if (has) {
    if (S._pHull === undefined) S._pHull = frac;
    S._pHull += (frac - S._pHull) * 0.16;
    if (S._pHullPrev !== undefined && frac < S._pHullPrev - 0.004) S.fx.hullHitAt = t;
    S._pHullPrev = frac;
  } else { S._pHull = 0; S._pHullPrev = undefined; }
  const shown = has ? clamp01(S._pHull) : 0;
  const hp = fxBurst(t, S.fx.hullHitAt || 0, 500);
  const pop = hp < 1 ? (1 - fxOutCubic(hp)) : 0;
  // 心跳：与 Android Fx.bump(ph, 0.335, 0.055) 相同
  let hb = 0;
  if (has && s.hasHeart && s.pHeart > 0) {
    const x = ((t % 600000) / 60000.0) * s.pHeart;
    const ph = x - Math.floor(x);
    const d = (ph - 0.335) / 0.055;
    hb = Math.exp(-0.5 * d * d);
  }
  let ts = size * 0.44;
  const w = measureT(hv, ts, true, true), maxW = size * 0.54;
  if (w > maxW && w > 0) ts *= maxW / w;
  ts *= 1 + 0.032 * hb + 0.07 * pop;
  const dcol = pop > 0.05 ? mixColor(col, pal.red, 0.65 * pop) : col;
  const dglow = argb(aCol ? aCol : (pop > 0.2 ? pal.red : pal.mint), (120 + 100 * pop + 45 * hb) / 255);
  const baseY = cy + ts * 0.34;
  const shownV = has ? String(Math.round(shown * 100)) : '—';
  textGlowWeb(shownV, cx, baseY, ts, argb(dcol, 1), dglow);
  if (s && s.hasOxygen && s.pOxygenMax > 0) {
    const ox = clamp01(s.pOxygen / s.pOxygenMax);
    txt(T('血氧') + ' ' + Math.round(ox * 100) + '%', cx, baseY + size * 0.085, size * 0.045,
      argb(ox < 0.30 ? pal.red : pal.sky, 235 / 255), 'center', true, true, 'alphabetic');
  }
  // 外圈生命弧：与移动端相同，低血/告警时整圈同步变色
  const rr0 = size * 0.5 + 18, sw = 16;
  const ringCol = aCol || pal.sky;
  arcDeg(cx, cy, rr0, 0, 360, argb(pal.line2, 95 / 255), sw);
  if (has && shown > 0.001) {
    arcDeg(cx, cy, rr0, -90, 360 * shown, argb(ringCol, 235 / 255), sw);
    if (shown > 0.02) {
      const end = -90 + 360 * shown;
      arcDeg(cx, cy, rr0, end - 4, 4, argb(lighten(ringCol, 0.55 + 0.25 * hb), 245 / 255), sw + 1.5);
      arcDeg(cx, cy, rr0, end - 16, 12, argb(lighten(ringCol, 0.4), (120 + 90 * hb) / 255), sw * 0.45);
    }
  }
  circle(cx, cy, rr0 + 17, null, argb(ringCol, (60 + 90 * hb + 70 * pop) / 255), 1.2 + 0.9 * hb);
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
  const stopped = heartStoppedWeb(s);
  let hAlert = 0;
  if (stopped) hAlert = 3;
  else if (!S.preview && hasH) { if (heart >= 170) hAlert = 3; else if (heart >= 95) hAlert = 1; }
  const blink = hAlert && !stopped ? 0.5 + 0.5 * Math.sin(t * 0.008) : 0;
  const pc = stopped ? pal.red : (hAlert ? lighten(alertColor(hAlert), 0.24) : lighten(pal.pink, 0.18));
  if (hAlert) { rr(l - 6, tp - 2, rt - l + 12, hb - tp + 2, 10, argb(alertColor(hAlert), 0.10 + 0.14 * blink)); rrS(l - 6, tp - 2, rt - l + 12, hb - tp + 2, 10, argb(lighten(alertColor(hAlert), 0.2), 0.55 + 0.37 * blink), 2); }
  const ls = clamp(heartH * 0.095, 17, 23), labelBase = tp + Math.max(24, heartH * 0.125);
  txt(T('心率'), l + 2, labelBase, ls, hAlert ? argb(lighten(alertColor(hAlert), 0.36), 0.88 + 0.12 * blink) : argb(lighten(pal.cream, 0.25), 0.95), 'left', true, false);
  txt('HEART RATE', rt, labelBase - 2, 12.5, hAlert ? argb(lighten(alertColor(hAlert), 0.22), 0.85) : argb(lighten(pal.dim, 0.28), 0.9), 'right', false, true);
  const bigV = clamp(heartH * 0.34, 44, 76), baseY = tp + heartH * 0.47;
  const num = stopped ? '0' : (hasH ? String(Math.round(heart)) : '—');
  const numCol = stopped ? argb(pal.red, 1) : (hAlert ? argb(lighten(alertColor(hAlert), 0.30), 0.86 + 0.14 * blink) : (hasH ? rgbToCss(...hexToRgb(pc)) : argb(lighten(pal.dim, 0.1), 0.95)));
  txt(num, l + 2, baseY, bigV, numCol, 'left', true, true);
  if (hasH || stopped) txt('BPM', l + 2 + measureT(num, bigV, true, true) + 8, baseY - 6, clamp(bigV * 0.26, 14, 21), rgbToCss(...hexToRgb(stopped ? pal.red : (hAlert ? lighten(alertColor(hAlert), 0.26) : pc))), 'left', true, true);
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
  drawArrow(L.prev, -1, S.pressed === '__prev', false, t);
  drawArrow(L.next, 1, S.pressed === '__next', false, t);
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
      if (hover) { ctx.shadowColor = argb(col, 0.9); ctx.shadowBlur = 0; bevelBox(r.x, r.y, r.w, r.h, 11, null, argb(lighten(col, 0.4), 1), 2.5); ctx.shadowBlur = 0; }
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
  ctx.save(); ctx.globalAlpha = 0.92; ctx.shadowColor = argb(pal.mint, 0.8); ctx.shadowBlur = 0;
  bevelBox(ghost.x, ghost.y, ghost.w, ghost.h, 11, argb(lighten(pal.panel2, 0.08), 0.94), argb(pal.mint, 0.96), 2);
  ctx.shadowBlur = 0;
  const cn = T(EMOTE_MAP[d.id] || d.id), en = EMOTE_EN[d.id] || actionEN(d.id);
  txt(cn, d.x, d.y - 8, 24, argb(pal.cream, 0.98), 'center', true, false);
  txt(en, d.x, d.y + 18, 11.5, argb(pal.dim, 0.95), 'center', true, true);
  ctx.restore();
}

// ------------------------------------------------------------------ StarBoxV 18 voice ring (VerseCopilot 星声)
function ringAllowed() {
  if (S.voice && S.voice.modalOpen) return false;
  if (S.overlays.theme || S.overlays.lang || S.overlays.notifSettings || S.overlays.cust || S.overlays.update) return false;
  if (S.emoteDrag || S.custDrag) return false;
  return true;
}
function closeRing(animate) {
  if (!S.ringOpen) return;
  S.ringOpen = false;
  S.ringCloseAt = animate === false ? 0 : Date.now();
  if (S.pressed && S.pressed.indexOf('__ring') === 0) S.pressed = null;
}
function openRing() {
  S.ringOpen = true; S.ringView = 'root'; S.ringPage = 0; S.ringMode = effectiveMode();
  S.ringAt = Date.now(); S.ringCloseAt = 0; S.notifExpand = false; S.voice.modalOpen = false;
}
function toggleRing() { if (S.ringOpen) closeRing(true); else openRing(); }
function ringGo(view) { S.ringView = view; S.ringPage = 0; S.ringAt = Date.now(); S.notifExpand = false; }
function ringIsLocal() { return S.preview || !S.connected || !S.token; }
function ringVoiceStatus() {
  if (S.preview) return { label: '预览就绪', sub: '本机设置 · 连接后同步', on: true, warn: false };
  if (!S.connected) return { label: '未连接', sub: '请先连接桥接', on: false, warn: true };
  const eng = S.voice.engine || {};
  if (eng.ready) return { label: '引擎在线', sub: eng.python === 'bundled' ? '内置语音内核' : '系统语音内核', on: true, warn: false };
  return { label: '引擎离线', sub: (eng.error || '点按重连').slice(0, 16), on: false, warn: true };
}
function ringModel() {
  const v = S.voice, st = v.settings, preview = ringIsLocal();
  const back = { key: '__ring:back', icon: 'back', label: '返回', value: '主环', sub: 'BACK', isBack: true };
  if (S.ringView === 'root') {
    const cnt = voiceEnabledCount(st), stat = ringVoiceStatus(), ai = st.ai_brain || {};
    const engV = (v.engine && v.engine.version) || '0.2.1';
    const al = ((v.engine && v.engine.telemetry) || {}).auto_landing || {};
    const lang = st.language === 'en' ? 'en' : 'zh';
    return {
      title: '语音播报', sub: 'VERSE COPILOT ' + engV,
      items: [
        { key: '__ring:master', icon: 'power', label: '播报总开关', value: st.mute ? '已静音' : '播报中', sub: st.mute ? '点按开启播报' : 'MASTER VOICE ON', on: !st.mute, warn: st.mute },
        { key: '__ring:lang', icon: 'status', label: '识别语言', value: st.lang_label || (lang === 'en' ? 'English' : '中文'), sub: '点按切换 中文 / EN', on: true },
        { key: '__ring:go:voice', icon: 'voice', label: 'AI 音色', value: st.voice_label, sub: st.voice_sub, on: true },
        { key: '__ring:go:alerts', icon: 'list', label: '播报项目', value: cnt.on + ' / ' + cnt.total + T(' 项'), sub: 'ALERT ITEMS', on: cnt.on > 0 },
        { key: '__ring:test', icon: 'test', label: '试听播报', value: '电脑端试听', sub: 'TEST VOICE', accent: true },
        { key: '__ring:ai', icon: 'ai', label: 'AI 大脑', value: ai.configured ? '已接入' : '未接入', sub: ai.configured ? ai.key_hint : '可选 · 不接也能播', on: !!ai.configured },
        { key: '__ring:go:tune', icon: 'preset', label: '语音播报设置', value: T('语速 ') + st.voice_rate + ' · ' + T('音量 ') + st.volume + '%', sub: '语速 / 音量 / 告警频率', on: true },
        { key: '__ring:autoland', icon: 'radar', label: '辅助降落', value: al.active ? (al.stage_text || '进行中') : '待命', sub: al.active ? '点按取消 · ABORT' : '点按启动 · AUTO LAND', on: !!al.active, accent: !al.active, warn: !!al.active },
        { key: '__ring:go:status', icon: 'status', label: '语音状态', value: stat.label, sub: stat.sub, on: stat.on, warn: stat.warn }
      ]
    };
  }
  if (S.ringView === 'voice') {
    const lang = st.language === 'en' ? 'en' : 'zh';
    const all = st.voices && st.voices.length ? st.voices : VOICE_CATALOG_DEFAULT;
    const voices = all.filter(vo => (vo.lang || 'zh') === lang);
    const other = lang === 'en' ? T('中文') : 'English';
    const items = [{ key: '__ring:lang', icon: 'status', label: T('切换语言 / Language'), value: T('当前 ') + (lang === 'en' ? 'English' : T('中文')), sub: T('切到') + ' ' + other + ' · ' + T('即时生效'), on: false, accent: true }];
    (voices.length ? voices : all).forEach(vo => {
      const offBad = vo.available === false;
      return items.push({
        key: '__ring:voice:' + vo.id, icon: vo.kind === 'offline' ? 'wave' : 'voice',
        label: vo.label, value: vo.kind === 'offline' ? '离线引擎' : (vo.kind === 'system' ? '系统保底' : '在线音色'),
        sub: vo.sub, on: st.voice_id === vo.id, active: st.voice_id === vo.id, disabled: offBad,
        badge: st.voice_id === vo.id ? '当前' : (offBad ? '未安装' : '')
      });
    });
    items.push({ key: '__ring:test', icon: 'test', label: '试听', value: '当前音色', sub: 'TEST', accent: true });
    items.push(back);
    return { title: 'AI 音色', sub: (lang === 'en' ? 'English' : T('中文')) + ' ' + T(' · 共 ').trim() + ' ' + (voices.length || all.length) + T(' 种 · 点按切换'), items };
  }
  if (S.ringView === 'alerts') {
    const meta = st.alerts_meta && st.alerts_meta.length ? st.alerts_meta : VOICE_ALERTS_DEFAULT.map(([key, label, sub]) => ({ key, label, sub, enabled: true }));
    const pages = Math.max(1, Math.ceil(meta.length / 7));
    const pg = clamp(S.ringPage | 0, 0, pages - 1);
    const slice = meta.slice(pg * 7, pg * 7 + 7);
    const items = slice.map(m => {
      const on = !!(st.alerts && st.alerts[m.key]);
      return { key: '__ring:alert:' + m.key, icon: 'alert', label: m.label, value: on ? '已开启' : '已关闭', sub: m.sub, on, warn: !on };
    });
    while (items.length < 7) items.push({ key: '__ring:noop', icon: 'alert', label: '—', value: '', sub: '', disabled: true });
    items.push({ key: '__ring:alertpage:' + (pg - 1), icon: 'prev', label: T('上一页'), value: pg > 0 ? (T('第 ') + pg + T(' 页')) : T('已是首页'), sub: 'PREV', disabled: pg <= 0 });
    items.push({ key: '__ring:alertpage:' + (pg + 1), icon: 'next', label: T('下一页'), value: pg < pages - 1 ? (T('第 ') + (pg + 2) + T(' 页')) : T('已是末页'), sub: 'NEXT', disabled: pg >= pages - 1 });
    items.push(back);
    const cnt = voiceEnabledCount(st);
    return { title: T('播报项目'), sub: T('第 ') + (pg + 1) + ' / ' + pages + T(' 页') + ' · ' + T('开启') + ' ' + cnt.on + ' / ' + cnt.total + T(' 项开启'), items };
  }
  if (S.ringView === 'tune') {
    const tuning = (st.tuning && st.tuning.length) ? st.tuning : voiceBuildTuning(st);
    const perPage = 5;
    const pages = Math.max(1, Math.ceil(tuning.length / perPage));
    const pg = clamp(S.ringPage | 0, 0, pages - 1);
    const slice = tuning.slice(pg * perPage, pg * perPage + perPage);
    const iconFor = (k) => k === 'voice_rate' ? 'wave' : (k === 'volume' ? 'volume' : (k === 'alert_frequency' ? 'alert' : (k === 'cooldown_seconds' ? 'cool' : (k.indexOf('fuel') >= 0 ? 'status' : 'preset'))));
    const items = slice.map(sp => ({
      key: '__ring:tune:info:' + sp.key, icon: iconFor(sp.key), label: T(sp.label), value: T(sp.display), sub: sp.sub,
      on: true, adjust: true, tuneKey: sp.key
    }));
    while (items.length < perPage) items.push({ key: '__ring:noop', icon: 'preset', label: '—', value: '', sub: '', disabled: true });
    items.push({ key: '__ring:tunepage:' + (pg - 1), icon: 'prev', label: T('上一页'), value: pg > 0 ? (T('第 ') + pg + T(' 页')) : T('已是首页'), sub: 'PREV', disabled: pg <= 0 });
    items.push({ key: '__ring:tunepage:' + (pg + 1), icon: 'next', label: T('下一页'), value: pg < pages - 1 ? (T('第 ') + (pg + 2) + T(' 页')) : T('已是末页'), sub: 'NEXT', disabled: pg >= pages - 1 });
    items.push(back);
    return { title: T('语音播报设置'), sub: T('内侧 − 调低 · 外侧 + 调高') + ' · ' + T('第 ') + (pg + 1) + ' / ' + pages + T(' 页'), items };
  }
  if (S.ringView === 'status') {
    const eng = v.engine || {}, tel = eng.telemetry || {};
    const cnt = voiceEnabledCount(st);
    const voices = st.voices && st.voices.length ? st.voices : VOICE_CATALOG_DEFAULT;
    const offOn = voices.filter(x => x.kind === 'offline' && x.available !== false && x.available !== null).length;
    const engReady = preview ? true : !!eng.ready;
    const items = [
      back,
      { key: '__ring:info:engine', icon: 'status', label: '语音引擎', value: preview ? '预览模式' : (engReady ? '在线' : '离线'), sub: preview ? ('VerseCopilot 0.2.1 · ' + T('连接桥接后启用')) : (engReady ? ('VerseCopilot ' + ((eng.version) || '0.2.1') + ' · ' + (eng.python === 'bundled' ? T('内置 Python') : T('系统 Python'))) : String(eng.error || T('未就绪')).slice(0, 18)), on: engReady, warn: !engReady },
      { key: '__ring:info:bridge', icon: 'link', label: '单桥接', value: S.preview ? '预览' : (S.connected ? '已连接' : '未连接'), sub: S.preview ? '本机设置' : ('StarBoxV ' + (v.bridge && v.bridge.version ? v.bridge.version : VERSION)), on: !!(S.connected || S.preview) },
      { key: '__ring:info:telemetry', icon: 'radar', label: '游戏遥测', value: S.preview ? '模拟数据' : (tel.telemetry_connected ? '已连接' : '待机'), sub: S.preview ? T('预览驾驶舱') : (tel.ship_name || tel.status_text || T('等待游戏遥测')), on: S.preview || !!tel.telemetry_connected },
      { key: '__ring:info:ai', icon: 'ai', label: 'AI 大脑', value: st.ai_brain && st.ai_brain.configured ? (preview && S.voice.localPending.ai ? '待同步' : '已接入') : '未接入', sub: st.ai_brain && st.ai_brain.configured ? (preview && S.voice.localPending.ai ? T('本机草稿 · 连桥接生效') : st.ai_brain.key_hint) : T('不影响基础播报'), on: !!(st.ai_brain && st.ai_brain.configured) },
      { key: '__ring:info:offline', icon: 'wave', label: '离线语音包', value: offOn + ' / 2' + T(' 套'), sub: '北辰1978 · 低电音V2', on: offOn > 0 },
      { key: '__ring:restart', icon: 'restart', label: '重连引擎', value: '点按重载', sub: 'RELOAD ENGINE', accent: true, disabled: preview },
      { key: '__ring:test', icon: 'test', label: '试听播报', value: '电脑端试听', sub: 'TEST VOICE', accent: true }
    ];
    return { title: '语音状态', sub: T('单桥接 · 星声内核 · ') + cnt.on + '/' + cnt.total + T(' 项开启'), items };
  }
  return { title: '语音播报', sub: 'VERSE COPILOT', items: [] };
}
function ringSectorPath(cx, cy, r0, r1, a0, a1) {
  ctx.beginPath();
  ctx.arc(cx, cy, r1, a0, a1);
  ctx.arc(cx, cy, r0, a1, a0, true);
  ctx.closePath();
}
function ringGeoms(n) {
  const step = Math.PI * 2 / n;
  const gap = Math.min(0.055, step * 0.11);
  const ah = step / 2 - gap;
  const out = [];
  for (let i = 0; i < n; i++) out.push({ ac: -Math.PI / 2 + step * i, ah, slot: step });
  return out;
}
function ringLabelPlan(label, maxW, big) {
  const s = String(label || '—').trim() || '—';
  const hi = big ? 25 : 21, lo = big ? 15.5 : 13.5;
  if (measureT(s, hi, true, false) <= maxW) return { lines: [s], size: hi };
  if (measureT(s, lo, true, false) <= maxW) return { lines: [s], size: lo };
  let parts = null;
  for (const sep of ['/', '·']) {
    if (s.indexOf(sep) >= 0) { const p = s.split(sep).map(x => x.trim()).filter(Boolean); if (p.length >= 2) { parts = p; break; } }
  }
  if (!parts) { const mid = Math.ceil(s.length / 2); parts = [s.slice(0, mid), s.slice(mid)]; }
  if (parts.length > 2) parts = [parts.slice(0, Math.ceil(parts.length / 2)).join(' '), parts.slice(Math.ceil(parts.length / 2)).join(' ')];
  return { lines: parts.slice(0, 2), size: big ? 20 : 17 };
}
function ringIcon(name, x, y, s, color, lw) {
  ctx.save();
  ctx.translate(x, y);
  ctx.strokeStyle = color; ctx.fillStyle = color;
  ctx.lineWidth = lw || 2.3; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath();
  if (name === 'power') {
    ctx.arc(0, 1, s * 0.72, -Math.PI * 0.32, Math.PI * 1.32);
    ctx.stroke(); ctx.beginPath(); ctx.moveTo(0, -s * 0.92); ctx.lineTo(0, -s * 0.05); ctx.stroke();
  } else if (name === 'voice' || name === 'wave') {
    const bars = [-0.62, -0.28, 0.08, 0.42, 0.72];
    const hs = name === 'wave' ? [0.36, 0.72, 1.0, 0.58, 0.30] : [0.46, 0.86, 0.62, 0.94, 0.40];
    for (let i = 0; i < bars.length; i++) {
      const h = s * hs[i];
      ctx.beginPath(); ctx.moveTo(bars[i] * s, -h); ctx.lineTo(bars[i] * s, h); ctx.stroke();
    }
  } else if (name === 'list') {
    for (let i = -1; i <= 1; i++) {
      const yy = i * s * 0.52;
      ctx.beginPath(); ctx.arc(-s * 0.62, yy, s * 0.11, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.moveTo(-s * 0.30, yy); ctx.lineTo(s * 0.78, yy); ctx.stroke();
    }
  } else if (name === 'volume') {
    ctx.beginPath(); ctx.moveTo(-s * 0.85, -s * 0.24); ctx.lineTo(-s * 0.42, -s * 0.24); ctx.lineTo(s * 0.02, -s * 0.62);
    ctx.lineTo(s * 0.02, s * 0.62); ctx.lineTo(-s * 0.42, s * 0.24); ctx.lineTo(-s * 0.85, s * 0.24); ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.arc(s * 0.06, 0, s * 0.42, -0.85, 0.85); ctx.stroke();
    ctx.beginPath(); ctx.arc(s * 0.06, 0, s * 0.76, -0.78, 0.78); ctx.stroke();
  } else if (name === 'test') {
    ctx.arc(0, 0, s * 0.84, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-s * 0.24, -s * 0.42); ctx.lineTo(s * 0.46, 0); ctx.lineTo(-s * 0.24, s * 0.42); ctx.closePath(); ctx.fill();
  } else if (name === 'ai') {
    const r = s * 0.52;
    ctx.strokeRect(-r, -r, r * 2, r * 2);
    ctx.strokeRect(-r * 0.45, -r * 0.45, r * 0.9, r * 0.9);
    for (const d of [-0.5, 0, 0.5]) {
      ctx.beginPath(); ctx.moveTo(d * r, -r); ctx.lineTo(d * r, -s * 0.86); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(d * r, r); ctx.lineTo(d * r, s * 0.86); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(-r, d * r); ctx.lineTo(-s * 0.86, d * r); ctx.stroke();
      ctx.beginPath(); ctx.moveTo(r, d * r); ctx.lineTo(s * 0.86, d * r); ctx.stroke();
    }
  } else if (name === 'preset') {
    const rows = [-0.55, 0, 0.55];
    const knobs = [0.35, -0.35, 0.1];
    rows.forEach((yy, i) => {
      ctx.beginPath(); ctx.moveTo(-s * 0.82, yy * s); ctx.lineTo(s * 0.82, yy * s); ctx.stroke();
      ctx.beginPath(); ctx.arc(knobs[i] * s, yy * s, s * 0.16, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
    });
  } else if (name === 'chat') {
    ctx.beginPath(); ctx.moveTo(-s * 0.82, -s * 0.55); ctx.lineTo(s * 0.82, -s * 0.55); ctx.lineTo(s * 0.82, s * 0.30);
    ctx.lineTo(-s * 0.18, s * 0.30); ctx.lineTo(-s * 0.55, s * 0.72); ctx.lineTo(-s * 0.55, s * 0.30); ctx.lineTo(-s * 0.82, s * 0.30); ctx.closePath(); ctx.stroke();
    for (const d of [-0.42, 0, 0.42]) { ctx.beginPath(); ctx.arc(d * s, -s * 0.12, s * 0.10, 0, Math.PI * 2); ctx.fill(); }
  } else if (name === 'cool') {
    for (let i = 0; i < 3; i++) {
      const a = i * Math.PI / 3;
      ctx.beginPath(); ctx.moveTo(Math.cos(a) * s * 0.82, Math.sin(a) * s * 0.82); ctx.lineTo(-Math.cos(a) * s * 0.82, -Math.sin(a) * s * 0.82); ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(0, 0, s * 0.34, 0, Math.PI * 2); ctx.fillStyle = 'rgba(0,0,0,0)'; ctx.fill();
  } else if (name === 'status' || name === 'radar') {
    if (name === 'radar') {
      for (let r = 0.32; r <= 0.86; r += 0.27) { ctx.beginPath(); ctx.arc(0, 0, s * r, -Math.PI * 0.78, Math.PI * 0.78); ctx.stroke(); }
      ctx.beginPath(); ctx.arc(-s * 0.62, 0, s * 0.11, 0, Math.PI * 2); ctx.fill();
    } else {
      ctx.beginPath(); ctx.moveTo(-s * 0.92, 0); ctx.lineTo(-s * 0.48, 0); ctx.lineTo(-s * 0.26, -s * 0.62);
      ctx.lineTo(s * 0.02, s * 0.68); ctx.lineTo(s * 0.26, -s * 0.30); ctx.lineTo(s * 0.44, 0); ctx.lineTo(s * 0.92, 0); ctx.stroke();
    }
  } else if (name === 'link') {
    ctx.beginPath(); ctx.arc(0, 0, s * 0.34, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(0, 0, s * 0.86, s * 0.34, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(0, -s * 0.86); ctx.lineTo(0, s * 0.86); ctx.stroke();
  } else if (name === 'back') {
    ctx.beginPath(); ctx.moveTo(s * 0.32, -s * 0.72); ctx.lineTo(-s * 0.42, 0); ctx.lineTo(s * 0.32, s * 0.72); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(-s * 0.44, 0); ctx.lineTo(s * 0.74, 0); ctx.stroke();
  } else if (name === 'prev' || name === 'next') {
    const dir = name === 'prev' ? -1 : 1;
    ctx.beginPath(); ctx.moveTo(dir * s * 0.52, -s * 0.66); ctx.lineTo(-dir * s * 0.18, 0); ctx.lineTo(dir * s * 0.52, s * 0.66); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(dir * s * 0.78, -s * 0.66); ctx.lineTo(dir * s * 0.78, s * 0.66); ctx.stroke();
  } else if (name === 'restart') {
    ctx.arc(0, 0, s * 0.72, -Math.PI * 0.35, Math.PI * 1.38); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(s * 0.12, -s * 0.94); ctx.lineTo(s * 0.72, -s * 0.60); ctx.lineTo(s * 0.16, -s * 0.16); ctx.stroke();
  } else if (name === 'alert') {
    ctx.beginPath(); ctx.moveTo(-s * 0.68, s * 0.42); ctx.quadraticCurveTo(-s * 0.46, s * 0.08, -s * 0.46, -s * 0.22);
    ctx.quadraticCurveTo(-s * 0.46, -s * 0.72, 0, -s * 0.76); ctx.quadraticCurveTo(s * 0.46, -s * 0.72, s * 0.46, -s * 0.22);
    ctx.quadraticCurveTo(s * 0.46, s * 0.08, s * 0.68, s * 0.42); ctx.closePath(); ctx.stroke();
    ctx.beginPath(); ctx.arc(0, s * 0.64, s * 0.13, 0, Math.PI * 2); ctx.fill();
  } else if (name === 'plus') {
    ctx.beginPath(); ctx.moveTo(-s * 0.68, 0); ctx.lineTo(s * 0.68, 0); ctx.moveTo(0, -s * 0.68); ctx.lineTo(0, s * 0.68); ctx.stroke();
  } else if (name === 'minus') {
    ctx.beginPath(); ctx.moveTo(-s * 0.68, 0); ctx.lineTo(s * 0.68, 0); ctx.stroke();
  } else {
    ctx.arc(0, 0, s * 0.72, 0, Math.PI * 2); ctx.stroke();
  }
  ctx.restore();
}
function drawRingCheck(x, y, r, color) {
  ctx.save();
  ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fillStyle = color; ctx.fill();
  ctx.strokeStyle = argb(P().bg, 0.95); ctx.lineWidth = Math.max(2, r * 0.24); ctx.lineCap = 'round'; ctx.lineJoin = 'round';
  ctx.beginPath(); ctx.moveTo(x - r * 0.42, y + r * 0.04); ctx.lineTo(x - r * 0.10, y + r * 0.36); ctx.lineTo(x + r * 0.46, y - r * 0.32); ctx.stroke();
  ctx.restore();
}
function ringTuneBtn(g, cx, cy, r0, r1, side) {
  const br = Math.max(13, Math.min(18, (r1 - r0) * 0.095));
  const rr2 = side < 0 ? r0 + br + 8 : r1 - br - 8;
  return { x: cx + Math.cos(g.ac) * rr2, y: cy + Math.sin(g.ac) * rr2, r: br };
}
function drawRingSector(it, g, idx, cx, cy, r0, r1, t, now, closing) {
  const pal = P(), pr = S.pressed === it.key && !it.disabled;
  const rm = (r0 + r1) / 2;
  const dimmed = !!it.disabled;
  const isRoot = S.ringView === 'root';
  let fill, stroke, textCol, subCol, enCol, sw, iconCol;
  if (dimmed) {
    fill = argb(mixColor(pal.panel, pal.bg, 0.30), 0.95); stroke = argb(pal.line, 0.55); sw = 1.3;
    textCol = argb(pal.dim2, 0.60); subCol = argb(pal.dim2, 0.52); enCol = argb(pal.dim2, 0.40); iconCol = argb(pal.dim2, 0.52);
  } else if (it.accent && !it.on) {
    fill = argb(mixColor(pal.panel2, pal.hot, 0.22), 0.985); stroke = argb(pr ? lighten(pal.hot, 0.3) : pal.hot, pr ? 0.98 : 0.84); sw = pr ? 2.6 : 1.8;
    textCol = argb(pal.cream, 0.98); subCol = argb(pal.hot, 0.96); enCol = argb(pal.hot, 0.84); iconCol = argb(pal.hot, 0.96);
  } else if (it.on) {
    fill = argb(mixColor(pal.panel2, pal.mint, 0.28), 0.99); stroke = argb(pal.mint, 0.94); sw = 2.1;
    textCol = argb(lighten(pal.cream, 0.22), 0.99); subCol = argb(pal.mint, 0.98); enCol = argb(pal.mint, 0.82); iconCol = argb(pal.mint, 0.98);
  } else if (pr) {
    fill = argb(mixColor(pal.panel2, pal.mint, 0.25), 0.99); stroke = argb(lighten(pal.mint, 0.36), 0.98); sw = 2.6;
    textCol = argb(pal.cream, 0.99); subCol = argb(pal.mint, 0.96); enCol = argb(pal.mint, 0.84); iconCol = argb(pal.mint, 0.98);
  } else {
    fill = argb(mixColor(pal.panel, pal.panel2, 0.44), 0.985); stroke = argb(it.warn ? mixColor(pal.line2, pal.red, 0.45) : pal.line2, 0.86); sw = 1.7;
    textCol = argb(pal.cream, 0.96); subCol = argb(pal.dim, 0.96); enCol = argb(pal.dim, 0.82); iconCol = argb(it.warn ? pal.red : pal.mint, 0.92);
  }
  const secP = closing ? 1 : clamp01(((now - S.ringAt) - idx * 16) / 160);
  const sp = closing ? 1 : easeOut(secP);
  if (sp <= 0.002) return;
  ctx.save();
  ctx.globalAlpha *= closing ? 1 : sp;
  const shift = closing ? 0 : (1 - sp) * 14;
  ctx.translate(Math.cos(g.ac) * shift, Math.sin(g.ac) * shift);
  ringSectorPath(cx, cy, r0 + 1.5, r1 - 1.5, g.ac - g.ah, g.ac + g.ah);
  ctx.fillStyle = fill; ctx.fill();
  if (!dimmed && (it.on || pr || it.accent)) { ctx.shadowColor = argb(it.accent && !it.on ? pal.hot : pal.mint, pr ? 0.9 : 0.5); ctx.shadowBlur = pr ? 20 : 11; }
  ctx.strokeStyle = stroke; ctx.lineWidth = sw; ctx.stroke();
  ctx.shadowBlur = 0;
  arc(cx, cy, r0 + 6, g.ac - g.ah + 0.05, g.ac + g.ah - 0.05, argb(dimmed ? pal.line : pal.line2, 0.52), 1.2);
  arc(cx, cy, r1 - 6, g.ac - g.ah * 0.72, g.ac - g.ah * 0.24, argb(dimmed ? pal.line : (it.accent && !it.on ? pal.hot : pal.mint), dimmed ? 0.35 : (it.on ? 0.95 : 0.68)), 2.4);
  if (it.on && !dimmed) arc(cx, cy, r1 - 3.2, g.ac - g.ah * 0.36, g.ac + g.ah * 0.36, argb(lighten(pal.mint, 0.25), 0.95), 2.5);
  if (pr) arc(cx, cy, r0 + 10, g.ac - g.ah + 0.045, g.ac + g.ah - 0.045, argb(pal.cream, 0.4), 2);
  const px = cx + Math.cos(g.ac) * rm, py = cy + Math.sin(g.ac) * rm;
  const maxW = Math.min(isRoot ? 230 : 210, Math.max(70, 2 * rm * Math.sin(g.ah) * 0.88));
  const iconSize = isRoot ? 16 : (S.ringView === 'preset' ? 16 : 11.5);
  const hasIcon = !!it.icon;
  let ty = py;
  if (hasIcon) {
    const iy = isRoot ? py - 48 : (S.ringView === 'preset' ? py - 54 : py - 45);
    ringIcon(it.icon, px, iy, iconSize, iconCol, isRoot ? 2.5 : 2.1);
    ty = py + (isRoot ? 4 : 2);
  }
  if (it.isBack) {
    fitTxt(T(it.label) || '返回', px, ty - (hasIcon ? 0 : 0), isRoot ? 23 : 20, 14, textCol, 'center', true, false, maxW);
    fitTxt(it.sub || 'BACK', px, ty + 26, 10.5, 8, enCol, 'center', true, true, maxW);
  } else {
    const plan = ringLabelPlan(T(it.label), maxW, isRoot);
    const two = plan.lines.length > 1;
    const hasVal = !!it.value && !two;
    const bigLabel = isRoot ? plan.size : Math.min(plan.size, S.ringView === 'preset' ? 26 : 21);
    if (two) {
      fitTxt(plan.lines[0], px, ty - 16, bigLabel, bigLabel - 5, textCol, 'center', true, false, maxW + 6);
      fitTxt(plan.lines[1], px, ty + 6, bigLabel, bigLabel - 5, textCol, 'center', true, false, maxW + 6);
      if (it.value) fitTxt(T(it.value), px, ty + 29, isRoot ? 15 : 13, 9.5, subCol, 'center', true, false, maxW + 4);
      if (it.sub && !it.value) fitTxt(T(it.sub), px, ty + 27, 11, 8.5, enCol, 'center', true, false, maxW + 4);
    } else if (hasVal) {
      fitTxt(plan.lines[0], px, ty - (isRoot ? 20 : 17), bigLabel, isRoot ? 15 : 12.5, textCol, 'center', true, false, maxW + 6);
      fitTxt(T(it.value), px, ty + (isRoot ? 6 : 4), isRoot ? 16.5 : 14.5, isRoot ? 10.5 : 9.5, subCol, 'center', true, false, maxW + 4);
      if (it.sub && (isRoot || String(it.sub).length <= 14)) fitTxt(T(it.sub), px, ty + (isRoot ? 30 : 25), isRoot ? 10.5 : 9.8, 7.5, enCol, 'center', true, false, maxW + 4);
    } else {
      fitTxt(plan.lines[0], px, ty, bigLabel, 12, textCol, 'center', true, false, maxW + 6);
      if (it.sub) fitTxt(T(it.sub), px, ty + 27, 10.5, 8, enCol, 'center', true, false, maxW + 4);
    }
  }
  if (it.adjust && !dimmed) {
    for (const side of [-1, 1]) {
      const b = ringTuneBtn(g, cx, cy, r0, r1, side), k = '__ring:tune:' + it.tuneKey + ':' + side, bp = S.pressed === k;
      ctx.save();
      ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, Math.PI * 2);
      ctx.fillStyle = argb(bp ? mixColor(pal.panel2, pal.mint, 0.32) : mixColor(pal.panel, pal.bg, 0.22), 0.985); ctx.fill();
      ctx.strokeStyle = argb(bp ? lighten(pal.mint, 0.25) : pal.mint, bp ? 1 : 0.76); ctx.lineWidth = bp ? 2.4 : 1.7; ctx.stroke();
      ringIcon(side < 0 ? 'minus' : 'plus', b.x, b.y, b.r * 0.46, argb(pal.cream, 0.98), 2.4);
      ctx.restore();
    }
  }
  if (it.badge && !dimmed) {
    const bx = cx + Math.cos(g.ac) * (r1 - 30), by = cy + Math.sin(g.ac) * (r1 - 30);
    const bw = Math.max(38, measureT(it.badge, 10.5, true, false) + 14);
    rr(bx - bw / 2, by - 10, bw, 20, 7, argb(it.on ? pal.mint : pal.panel2, 0.94), argb(it.on ? lighten(pal.mint, 0.3) : pal.line2, 0.9), 1.2);
    txt(it.badge, bx, by + 0.5, 10.5, argb(it.on ? pal.bg : pal.cream, 0.96), 'center', true, false);
  } else if (it.on && !dimmed && !it.isBack && !it.accent && !it.adjust && S.ringView !== 'root') {
    const cx2 = cx + Math.cos(g.ac) * (r1 - 28), cy2 = cy + Math.sin(g.ac) * (r1 - 28);
    drawRingCheck(cx2, cy2, 10.5, argb(pal.mint, 0.97));
  }
  ctx.restore();
}
function drawRingBoard(cx, cy, t) {
  const pal = P();
  const r0 = RING_RIN - 6, r1 = RING_ROUT + 7;
  const pulse = 0.5 + 0.5 * Math.sin(t * 0.0022);
  // 整环暗色玻璃底板（中间留空，不遮中心圈）
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, r1, 0, Math.PI * 2);
  ctx.arc(cx, cy, r0, 0, Math.PI * 2, true);
  ctx.fillStyle = argb(mixColor(pal.panel, pal.bg, 0.16), 0.965);
  ctx.fill('evenodd');
  ctx.strokeStyle = argb(pal.line2, 0.82); ctx.lineWidth = 1.8; ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy, r1 - 3.4, 0, Math.PI * 2); ctx.strokeStyle = argb(pal.line2, 0.42); ctx.lineWidth = 1.1; ctx.stroke();
  ctx.beginPath(); ctx.arc(cx, cy, r0 + 3.2, 0, Math.PI * 2); ctx.strokeStyle = argb(pal.mint, 0.30 + 0.10 * pulse); ctx.lineWidth = 1.5; ctx.stroke();
  // 外圈刻度（与旧环/面板刻度语言一致）
  const steps = 72;
  for (let i = 0; i < steps; i++) {
    const a = -Math.PI / 2 + (i / steps) * Math.PI * 2;
    const major = i % 6 === 0, mid = i % 3 === 0;
    const t0 = r1 + 3.5, t1 = r1 + (major ? 11 : (mid ? 8 : 5.5));
    line(cx + Math.cos(a) * t0, cy + Math.sin(a) * t0, cx + Math.cos(a) * t1, cy + Math.sin(a) * t1,
      argb(pal.mint, major ? 0.48 : (mid ? 0.34 : 0.20)), major ? 1.5 : 1);
    if (major) {
      const a0 = a - 0.055, a1 = a + 0.055;
      arc(cx, cy, r1 - 1.2, a0, a1, argb(pal.mint, 0.52), 2.1);
    }
  }
  // 四向 energy notches
  for (const a of [0, Math.PI / 2, Math.PI, -Math.PI / 2]) {
    const ca = Math.cos(a), sa = Math.sin(a);
    line(cx + ca * (r0 - 4), cy + sa * (r0 - 4), cx + ca * (r0 - 13), cy + sa * (r0 - 13), argb(pal.mint, 0.64), 2.0);
  }
  ctx.restore();
}
function drawRingGapChip(cx, y, text, sub) {
  const pal = P();
  const w = 196, h = 28, x = cx - w / 2;
  rr(x, y - h / 2, w, h, 8, argb(pal.panel, 0.94), argb(pal.line2, 0.72), 1.2);
  const label = sub ? text + '  ·  ' + sub : text;
  fitTxt(label, cx, y + 0.5, 12.5, 9, argb(pal.cream, 0.95), 'center', true, false, w - 16);
}
function drawRingMenu(s, t) {
  const now = Date.now();
  const closing = !S.ringOpen;
  const at = closing ? S.ringCloseAt : S.ringAt;
  if (closing && (!S.ringCloseAt || now - S.ringCloseAt >= RING_CLOSE_MS)) return;
  const p = clamp01((now - at) / (closing ? RING_CLOSE_MS : RING_OPEN_MS));
  const k = closing ? 1 - easeOut(p) : easeOut(p);
  if (k <= 0.002) return;
  const rc = S.ringC || { cx: L.cx, cy: L.cy, k: 1 }; const ks = rc.k || 1;
  const RIN = RING_RIN * ks, ROUT = RING_ROUT * ks, HALO = RING_HALO * ks;
  const pal = P(), cx = rc.cx, cy = rc.cy;
  const model = ringModel();
  ctx.save();
  ctx.globalAlpha = k;
  const sc = 0.90 + 0.10 * k;
  ctx.translate(cx, cy); ctx.scale(sc, sc); ctx.translate(-cx, -cy);
  // 全环暗角光晕：中心区域完全透明（不压暗血量/护盾圈），仅衬托环形菜单
  try {
    const g = ctx.createRadialGradient(cx, cy, 0, cx, cy, HALO);
    const a0 = RIN - 12, a1 = ROUT + 16;
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(Math.max(0.01, (a0 - 10) / HALO), 'rgba(0,0,0,0)');
    g.addColorStop(Math.max(0.02, (a0 - 4) / HALO), 'rgba(0,0,0,0.26)');
    g.addColorStop(Math.max(0.03, (a0 + 6) / HALO), 'rgba(0,0,0,0.30)');
    g.addColorStop(Math.min(0.98, (a1 - 4) / HALO), 'rgba(0,0,0,0.30)');
    g.addColorStop(Math.min(0.99, (a1 + 8) / HALO), 'rgba(0,0,0,0.24)');
    g.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = g; ctx.fillRect(cx - HALO, cy - HALO, HALO * 2, HALO * 2);
  } catch (_) {}
  drawRingBoard(cx, cy, t);
  const r0 = RIN + 2, r1 = ROUT - 2;
  const items = model.items || [];
  const geoms = ringGeoms(items.length);
  for (let i = 0; i < items.length; i++) {
    const it = items[i], g = geoms[i];
    drawRingSector(it, g, i, cx, cy, r0, r1, t, now, closing);
    if (S.ringOpen && it.key !== '__ring:noop') {
      addHit(it.key, { x: 0, y: 0, w: 0, h: 0 }, { sector: { cx, cy, r0: RIN - 2, r1: ROUT + 2, ac: g.ac, ah: g.ah + g.slot * 0.018 } });
      if (it.adjust) {
        for (const side of [-1, 1]) {
          const b = ringTuneBtn(g, cx, cy, r0, r1, side);
          addHit('__ring:tune:' + it.tuneKey + ':' + side, { x: 0, y: 0, w: 0, h: 0 }, { circle: { cx: b.x, cy: b.y, r: b.r + 3 } });
        }
      }
    }
  }
  // 中心空隙上下的小标签（位于血量/护盾圈之外、环形内径之内）
  drawRingGapChip(cx, cy - 177 * ks, 'VERSE COPILOT', '语音播报');
  const subTitle = S.ringView === 'root' ? T('点中心收回') : (model.title + ' · ' + (S.ringView === 'alerts' ? (T('第 ') + ((S.ringPage | 0) + 1) + T(' 页')) : model.sub));
  drawRingGapChip(cx, cy + 177 * ks, subTitle, '');
  if (S.ringOpen && S.ringView !== 'root') {
    const bw = 196, bh = 28, bx = cx - bw / 2, by = cy + 177 * ks - bh / 2;
    addHit('__ring:back', { x: bx, y: by, w: bw, h: bh });
  }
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
function closeButton(x, y, w, h, key, label) {
  const pal = P(), pr = S.pressed === key;
  bevelBox(x, y, w, h, 9, argb(pr ? pal.panel2 : pal.panel, 0.9), argb(pal.line2, 0.78), 1.5);
  txt(T(label || '关闭'), x + w / 2, y + h / 2, 19, argb(pal.cream, 0.96), 'center', true, false);
  addHit(key, { x, y, w, h });
}
function drawSetTabIconWeb(idx, x, y, s, col) {
  const r = s * 0.42, pal = P();
  ctx.save(); ctx.strokeStyle = col; ctx.lineWidth = Math.max(2.2, s * 0.11); ctx.lineCap = 'round';
  if (idx === 0) {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.ellipse(x, y, r * 0.46, r, 0, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x - r, y); ctx.lineTo(x + r, y);
    ctx.moveTo(x - r * 0.86, y - r * 0.46); ctx.lineTo(x + r * 0.86, y - r * 0.46);
    ctx.moveTo(x - r * 0.86, y + r * 0.46); ctx.lineTo(x + r * 0.86, y + r * 0.46); ctx.stroke();
  } else if (idx === 1) {
    ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x - r, y - r, r * 2, r * 2, r * 0.6) : ctx.rect(x - r, y - r, r * 2, r * 2); ctx.stroke();
    const q = r * 0.34;
    circle(x - q, y - q, q, argb(pal.mint, 1)); circle(x + q, y - q, q, argb(pal.orange, 1));
    circle(x - q, y + q, q, argb(pal.red, 1)); circle(x + q, y + q, q, argb(pal.cream, 1));
  } else if (idx === 2) {
    const hs = [0.5, 1.15, 1.8, 1.1, 0.65], gap = s * 0.20, bw = s * 0.11, x0 = x - gap * 2;
    ctx.fillStyle = col;
    for (let i = 0; i < 5; i++) { const hh = r * hs[i]; ctx.beginPath(); ctx.roundRect ? ctx.roundRect(x0 + i * gap - bw / 2, y - hh, bw, hh * 2, bw) : ctx.rect(x0 + i * gap - bw / 2, y - hh, bw, hh * 2); ctx.fill(); }
  } else {
    ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.stroke();
    circle(x, y - r * 0.46, Math.max(1.8, s * 0.075), col);
    ctx.beginPath(); ctx.moveTo(x, y - r * 0.08); ctx.lineTo(x, y + r * 0.55); ctx.stroke();
  }
  ctx.restore();
}
function wrapTxtWeb(text, x, y, size, col, lineH, maxW, bold, align) {
  text = T(text);
  // simple character wrapping for enlarged about paragraphs
  let ln = '', yy = y;
  for (const ch of String(text)) {
    if (ln && measureT(ln + ch, size, bold, false) > maxW) { txt(ln, x, yy, size, col, align || 'left', bold || false, false); ln = ''; yy += lineH; }
    ln += ch;
  }
  if (ln) { txt(ln, x, yy, size, col, align || 'left', bold || false, false); yy += lineH; }
  return yy;
}
function drawSettingsWeb(t) {
  const pal = P(), W = S.W, DH = S.DH, M = 16;
  const a = clamp01((t - (S.setAt || 0)) / 240);
  ctx.save(); ctx.globalAlpha *= a;
  ctx.fillStyle = argb(pal.bg, 1); ctx.fillRect(0, 0, W, DH); // 不透明纯色：与原生上框颜色完全一致，避免色差
  // Meridian-style intro sweep lines
  for (let i = 0; i < 5; i++) { const x = -W * 0.1 + W * 1.25 * fxSmooth(clamp01((t - (S.setAt || 0)) / 520)) + i * 90; line(x, 0, x - 120, DH, argb(pal.line2, 0.10), 1); }
  brackets(M - 2, M - 2, W - 2 * M + 4, DH - 2 * M + 4, 22, argb(pal.mint, 0.58), 1.6);
  txt(T('设置'), M + 10, 58, 32, argb(pal.cream, 0.97), 'left', true, false);
  txt('SETTINGS  ·  ' + VERSION, M + 108, 56, 12.5, argb(pal.dim, 0.9), 'left', false, true);
  // 顶栏正中：StarBox（与退出键一起垂直居中于顶栏上下沿之间：顶栏 14…80，中线 ≈47）
  txt('StarBox', W / 2, 47, 34, argb(lighten(pal.cream, 0.12), 0.98), 'center', true, false);
  line(W / 2 - 46, 66, W / 2 + 46, 66, argb(pal.mint, 0.72), 2);
  line(M + 10, 80, W - M - 10, 80, argb(pal.line2, 0.45), 1.2);
  // 退出按钮移入顶栏并上移：垂直居中于顶栏上下沿（中心 y=47），下边缘不再压住指示线，水平位置向左移自身宽度的一半
  const EX_W = 176, EX_H = 48, EX_Y = 47 - EX_H / 2, EX_X = W - M - 186 - EX_W / 2;
  const ex = { x: EX_X, y: EX_Y, w: EX_W, h: EX_H };
  const exp = S.pressed === '__setexit';
  bevelBox(ex.x, ex.y, ex.w, ex.h, 14, argb(mixColor(pal.red, pal.bg, exp ? 0.05 : 0.35), 0.96), argb(lighten(pal.red, 0.12), 0.95), exp ? 2.4 : 1.7);
  line(ex.x + 28, ex.y + 15, ex.x + 42, ex.y + 33, argb(pal.cream, 0.95), 2.4);
  line(ex.x + 42, ex.y + 15, ex.x + 28, ex.y + 33, argb(pal.cream, 0.95), 2.4);
  txt(T('退出'), ex.x + 56, ex.y + 24, 21, argb(pal.cream, 0.97), 'left', true, false);
  addHit('__setexit', ex);

  const sq = L.rowH, lx = M, ly = L.top.y + L.top.h + 14;
  const tabs = ['语言', '配色', '声音与反馈', '关于星盒'];
  const tabEn = ['LANGUAGE', 'COLOUR', 'SOUND & HAPTICS', 'ABOUT'];
  for (let i = 0; i < 4; i++) {
    const r = { x: lx, y: ly + i * (sq + 10), w: sq, h: sq };
    const on = S.setTab === i, pr = S.pressed === '__settab:' + i;
    if (on) bevelBox(r.x - 3, r.y - 3, r.w + 6, r.h + 6, 18, null, argb(pal.mint, 0.35), 5);
    bevelBox(r.x, r.y, r.w, r.h, 15, argb(on ? mixColor(pal.panel2, pal.mint, 0.25) : (pr ? pal.panel2 : pal.panel), 0.95), argb(on ? pal.mint : pal.line2, on ? 0.95 : 0.62), on ? 2.3 : 1.4);
    drawSetTabIconWeb(i, r.x + r.w / 2, r.y + r.h * 0.34, Math.min(38, sq * 0.40), argb(on ? pal.mint : mixColor(pal.mint, pal.cream, 0.25), 0.95));
    txt(T(tabs[i]), r.x + r.w / 2, r.y + r.h * 0.68, 18, argb(pal.cream, on ? 0.98 : 0.85), 'center', true, false);
    txt(tabEn[i], r.x + r.w / 2, r.y + r.h - 14, 9, argb(pal.dim, 0.85), 'center', true, true);
    addHit('__settab:' + i, r);
  }
  const C = { x: lx + sq + 36, y: ly, w: W - M - 10 - (lx + sq + 36), h: DH - M - 10 - ly - (DESKTOP ? 72 : 0) };
  const fade = clamp01((t - (S.setTabAt || 0)) / 200);
  ctx.save(); ctx.globalAlpha *= fade; ctx.translate((1 - fade) * 18, 0);
  const cx = C.x, cy = C.y;
  if (S.setTab === 0) {
    txt(T('语言'), cx + 12, cy + 30, 27, argb(pal.cream, 0.97), 'left', true, false);
    const cols = Math.max(3, Math.floor(C.w / 260)), gap = 14, bw = (C.w - 24 - (cols - 1) * gap) / cols, bh = 72;
    LANG_LIST.forEach((l, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const r = { x: cx + 12 + col * (bw + gap), y: cy + 78 + row * (bh + gap), w: bw, h: bh };
      const sel = l[0] === langCode, pr = S.pressed === 'lang:' + l[0];
      bevelBox(r.x, r.y, r.w, r.h, 11, argb(sel ? mixColor(pal.panel2, pal.mint, 0.22) : (pr ? pal.panel2 : pal.panel), 0.94), argb(sel ? pal.mint : pal.line2, sel ? 0.95 : 0.6), sel ? 2.2 : 1.3);
      txt(l[1], r.x + 16, r.y + bh * 0.40, 19, argb(pal.cream, 0.96), 'left', true, false);
      txt(l[0].toUpperCase(), r.x + 16, r.y + bh - 16, 10.5, argb(sel ? pal.mint : pal.dim, 0.9), 'left', true, true);
      if (sel) circle(r.x + r.w - 16, r.y + 16, 4.5, argb(pal.mint, 0.95));
      addHit('lang:' + l[0], r);
    });
  } else if (S.setTab === 1) {
    txt(T('配色'), cx + 12, cy + 30, 27, argb(pal.cream, 0.97), 'left', true, false);
    txt(T('点按为载具模式配色'), cx + 12, cy + 55, 12.5, argb(pal.dim, 0.92), 'left', false, false);
    const cols = 7, gap = 14, bw = (C.w - 24 - (cols - 1) * gap) / cols, bh = 84;
    const brandFill = (b) => b.key === 'BLACK' ? 0xFF0E1013 : (b.key === 'WHITE' ? 0xFFF4F6F9 : (b.key === 'GRAY' ? 0xFF5B626C : lift(b.cols[2], 118)));
    const dragNow = S.themeDrag && S.themeDrag.moved ? S.themeDrag : null;
    BRANDS.forEach((b, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const r = { x: cx + 12 + col * (bw + gap), y: cy + 76 + row * (bh + gap), w: bw, h: bh };
      const selected = !S.followTheme && S.themeKey === b.key, activeFollow = S.followTheme && S.pal.key === b.key;
      const nonDriveSel = !!S.playerThemeKey && S.playerThemeKey === b.key;
      const held = !!(dragNow && dragNow.key === b.key);
      let fillC = brandFill(b);
      if (held) fillC = mixColor(fillC, pal.bg, 0.58);
      bevelBox(r.x, r.y, r.w, r.h, 11, argb(fillC, 0.96), argb(selected ? lighten(b.cols[5], 0.45) : (activeFollow ? b.cols[5] : mixColor(fillC, 0xFFFFFFFF, 0.25)), held ? 0.55 : (selected ? 1 : 0.68)), selected ? 3 : 1.4);
      const darkFill = b.key === 'WHITE' || ((fillC >> 16 & 255) > 170 && (fillC >> 8 & 255) > 170);
      txt(T(b.short), r.x + r.w / 2, r.y + r.h / 2, Math.min(22, bh * 0.30), argb(darkFill ? 0xFF0E1622 : lighten(b.cols[6], 0.1), held ? 0.5 : 0.97), 'center', true, false);
      if (selected) circle(r.x + r.w - 14, r.y + 14, 4.5, argb(lighten(b.cols[5], 0.45), 0.95));
      if (nonDriveSel) circle(r.x + 14, r.y + 14, 4.5, null, argb(darkFill ? 0xFF0E1622 : lighten(b.cols[6], 0.2), 0.95), 2);
      addHit('theme:' + b.key, r);
    });
    // two equal tiles mirrored about the content centre: 跟随飞船 on the left, player-mode drop target on the right
    const fw = Math.min((C.w - 24 - 14) / 2, 560), fh = 72;
    const fx0 = cx + 12 + ((C.w - 24) - (fw * 2 + 14)) / 2, fy0 = C.y + 76 + 3 * (bh + gap) + 8;
    L.setThemeFollowR = { x: fx0, y: fy0, w: fw, h: fh };
    L.setThemePlayerR = { x: fx0 + fw + 14, y: fy0, w: fw, h: fh };
    L.setThemeTileW = bw;
    const f = L.setThemeFollowR;
    const on = S.followTheme;
    bevelBox(f.x, f.y, f.w, f.h, 14, argb(on ? lighten(pal.mint, 0.24) : pal.panel, 0.94), argb(on ? lighten(pal.mint, 0.35) : pal.line2, 0.95), on ? 2.4 : 1.4);
    fitTxt(T('跟随游戏所驾驶船舶配色'), f.x + f.w / 2 + 8, f.y + 27, 21, 14, on ? inkCss(0.95) : argb(pal.cream, 0.96), 'center', true, false, f.w - 72);
    txt('FOLLOW SHIP COLOURS', f.x + f.w / 2 + 8, f.y + 52, 11, on ? inkCss(0.68) : argb(pal.dim, 0.9), 'center', true, true);
    circle(f.x + 26, f.y + f.h / 2, 7, on ? inkCss(0.95) : null, argb(on ? ink() : pal.dim, 0.95), 2);
    addHit('theme:follow', f);
    // player-mode theme drop target (mirror of 跟随飞船)
    const pt = L.setThemePlayerR;
    const hot = !!(dragNow && dragNow.x >= pt.x && dragNow.x <= pt.x + pt.w && dragNow.y >= pt.y && dragNow.y <= pt.y + pt.h);
    const pb = S.playerThemeKey && BRAND_MAP[S.playerThemeKey] ? BRAND_MAP[S.playerThemeKey] : null;
    const pAcc = pb ? pb.cols[5] : pal.mint, pFill = pb ? brandFill(pb) : pal.panel2;
    const pPulse = fxWave(S.lastNow || Date.now(), 1600, 0);
    const dropFl = fxBurst(S.lastNow || Date.now(), S.themeDropAt, 640);
    bevelBox(pt.x - 4, pt.y - 4, pt.w + 8, pt.h + 8, 17, null, argb(hot ? pAcc : pal.mint, (hot ? 0.52 : 0.14) + (hot ? 0.26 : 0.12) * pPulse), hot ? 6 : 3.2);
    if (dropFl < 1) { const grow = 8 + 20 * fxOutCubic(dropFl); bevelBox(pt.x - grow, pt.y - grow, pt.w + grow * 2, pt.h + grow * 2, 20 + grow * 0.3, null, argb(pAcc, 0.82 * (1 - dropFl)), 3.4); }
    bevelBox(pt.x, pt.y, pt.w, pt.h, 14, argb(hot ? mixColor(pal.panel2, pAcc, 0.34) : lift(pal.panel2, 12), 0.95), argb(hot ? lighten(pAcc, 0.3) : (pb ? pAcc : pal.line2), hot ? 0.98 : 0.76), hot ? 3.2 : 1.4);
    line(pt.x + 20, pt.y + 7, pt.x + 38, pt.y + 7, argb(hot ? pAcc : pal.line2, 0.55), 1.5);
    line(pt.x + pt.w - 20, pt.y + pt.h - 7, pt.x + pt.w - 38, pt.y + pt.h - 7, argb(hot ? pAcc : pal.line2, 0.55), 1.5);
    const swx = pt.x + 27, swy = pt.y + pt.h / 2;
    circle(swx, swy, 12, pb ? argb(pFill, 0.95) : null, argb(pb ? pAcc : pal.dim, 0.92), 2);
    if (!pb) circle(swx, swy, 3 + 1.2 * pPulse, argb(pal.dim, 0.74));
    if (pt.w < 360) {
      fitTxt(T('按住色块拖动至此'), pt.x + pt.w / 2, pt.y + 26, 19, 13, argb(pal.cream, 0.94), 'center', true, false, pt.w - 64);
      fitTxt(T('设置非驾驶状态主题色'), pt.x + pt.w / 2, pt.y + 47, 19, 13, argb(pal.cream, 0.94), 'center', true, false, pt.w - 22);
    } else {
      fitTxt(T('按住色块拖动至此') + ' ' + T('设置非驾驶状态主题色'), pt.x + pt.w / 2 + 4, pt.y + 29, 21, 14, argb(pal.cream, 0.96), 'center', true, false, pt.w - 68);
    }
    fitTxt('DROP COLOUR · NON-PILOT THEME', pt.x + pt.w / 2, pt.y + pt.h - 13, 11, 8, argb(pb ? pAcc : pal.dim, 0.9), 'center', true, true, pt.w - 26);
  } else if (S.setTab === 2) {
    txt(T('声音与反馈'), cx + 12, cy + 30, 27, argb(pal.cream, 0.97), 'left', true, false);
    // 移动全端：音效播放源（由桥接电脑播放 / 由此设备播放）
    if (!DESKTOP) {
      const src = S.fb.source || 'device';
      const sy = cy + 52, sh = 30;
      txt(T('音效播放源：'), cx + 12, sy + sh / 2, 15, argb(pal.cream, 0.94), 'left', true, false);
      const lx = cx + 12 + measureT(T('音效播放源：'), 15, true, false) + 10;
      const mkSrc = (key, val, label, bx, bw) => {
        const on = src === val, pr = S.pressed === key;
        bevelBox(bx, sy, bw, sh, 9, argb(on ? mixColor(pal.panel2, pal.mint, 0.24) : (pr ? pal.panel2 : pal.panel), 0.94), argb(on ? pal.mint : pal.line2, on ? 0.95 : 0.62), on ? 2.0 : 1.3);
        txt(T(label), bx + bw / 2, sy + sh / 2, 15.5, argb(pal.cream, 0.96), 'center', true, false);
        addHit(key, { x: bx, y: sy, w: bw, h: sh });
      };
      mkSrc('__sound_src:pc', 'pc', '电脑', lx, 84);
      mkSrc('__sound_src:device', 'device', '此设备', lx + 84 + 10, 96);
    }
    const names = ['关闭音效', '清脆', '气泡', '机械', '和弦', '自定义音效'];
    const gapS = 12, cwRatio = 1.36;
    const bw = Math.min(170, (C.w - 24 - 5 * gapS) / (5 + cwRatio));
    const cw = bw * cwRatio;
    let sx = cx + 12;
    const customHold = !!(S.down && S.down.hit && S.down.hit.key === '__setcustom' && !S.down.moved);
    const customProg = customHold ? clamp01((Date.now() - (S.down.at || Date.now())) / 480) : 0;
    for (let i = 0; i < 6; i++) {
      const w = i === 5 ? cw : bw;
      const r = { x: sx, y: cy + 96, w, h: 78 };
      sx += w + gapS;
      const on = S.fb.sound === i, pr = S.pressed === (i === 5 ? '__setcustom' : '__setsnd:' + i);
      bevelBox(r.x, r.y, r.w, r.h, 12, argb(on ? mixColor(pal.panel2, pal.mint, 0.22) : (i === 0 ? mixColor(pal.panel, pal.red, 0.16) : (pr ? pal.panel2 : pal.panel)), 0.94), argb(on ? pal.mint : (i === 0 ? pal.red : pal.line2), on ? 0.95 : 0.6), on ? 2.2 : 1.3);
      const fs = i === 5 ? Math.min(19, Math.max(14, r.w / 7.2)) : 21;
      txt(T(names[i]), r.x + r.w / 2, r.y + 34, fs, argb(pal.cream, 0.96), 'center', true, false);
      const sub = i === 0 ? 'SILENT' : ['', 'CLICK', 'POP', 'TICK', 'CHIME', 'CUSTOM'][i];
      txt(sub, r.x + r.w / 2, r.y + 60, 10, argb(pal.dim, 0.86), 'center', true, true);
      addHit(i === 5 ? '__setcustom' : '__setsnd:' + i, r);
      if (i === 5) {
        // 长按进度条：按住时在按钮底部逐步填充，满格提示松手打开文件选择器
        if (customHold) {
          const bx = r.x + 14, by = r.y + r.h - 11, bwid = r.w - 28;
          rr(bx, by, bwid, 4, 2, argb(pal.panel2, 0.92));
          if (customProg > 0) rr(bx, by, Math.max(2, bwid * customProg), 4, 2, argb(lighten(pal.mint, 0.35), 0.98));
        }
        const hint = customHold && customProg >= 1 ? T('松开选择音频文件') : T('长按设置，点按播放');
        txt(hint, r.x + r.w / 2, r.y + r.h + 14, 11.5, argb(customHold ? lighten(pal.mint, 0.3) : pal.dim, 0.92), 'center', false, false);
      }
    }
    txt(T('震动反馈'), cx + 12, cy + 214, 17, argb(pal.mint, 0.92), 'left', true, false);
    const h = { x: cx + 12, y: cy + 230, w: 240, h: 70 };
    bevelBox(h.x, h.y, h.w, h.h, 12, argb(S.fb.haptic ? mixColor(pal.panel2, pal.mint, 0.22) : pal.panel, 0.94), argb(S.fb.haptic ? pal.mint : pal.line2, S.fb.haptic ? 0.95 : 0.6), S.fb.haptic ? 2.2 : 1.3);
    txt(T('震动反馈') + '  ' + T(S.fb.haptic ? '开' : '关'), h.x + h.w / 2, h.y + h.h / 2, 21, argb(pal.cream, 0.96), 'center', true, false);
    addHit('__sethap', h);
    const sv = { x: cx + 272, y: cy + 230, w: 360, h: 70 };
    bevelBox(sv.x, sv.y, sv.w, sv.h, 12, argb(pal.panel, 0.92), argb(pal.line2, 0.7), 1.3);
    txt(T('系统震动被关闭？前往系统震动设置'), sv.x + sv.w / 2, sv.y + sv.h / 2, 17, argb(pal.cream, 0.94), 'center', true, false);
    addHit('__setsysvib', sv);
    S.sliderRects = {};
    const drawSliderWeb = (key, label, en, val, ry) => {
      const r = { x: cx + 12, y: ry, w: Math.min(760, C.w - 24), h: 84 };
      S.sliderRects[key] = r;
      const act = S.sliderDrag === key;
      bevelBox(r.x, r.y, r.w, r.h, 14, argb(act ? pal.panel2 : pal.panel, 0.92), argb(act ? lighten(pal.mint, 0.2) : pal.line2, act ? 0.95 : 0.7), act ? 2.2 : 1.4);
      txt(T(label), r.x + 16, r.y + 28, 19, argb(pal.cream, 0.94), 'left', true, false);
      txt(en, r.x + 16 + measureT(T(label), 19, true, false) + 12, r.y + 28, 10.5, argb(pal.dim, 0.88), 'left', false, true);
      txt(val + '%', r.x + r.w - 16, r.y + 28, 20, argb(val > 0 ? pal.mint : pal.dim, 0.95), 'right', true, false);
      const cells = 20, gap = 4, bx0 = r.x + 16, bw = (r.w - 32 - gap * (cells - 1)) / cells, by = r.y + 46, bh = 22;
      const lit = Math.round(val / 100 * cells);
      for (let i = 0; i < cells; i++) rr(bx0 + i * (bw + gap), by, bw, bh, 4, argb(i < lit ? pal.mint : pal.panel2, i < lit ? 0.94 : 0.92));
      addHit(key, r);
    };
    drawSliderWeb('__setvol', '按键音量', 'KEY VOLUME', S.fb.volume, cy + 322);
    drawSliderWeb('__sethaplvl', '震动强度', 'HAPTIC STRENGTH', S.fb.level, cy + 420);
    txt(T('滑动调节 · 按键音效与震动仅作用于星盒界面按钮，不影响游戏内声音。'), cx + 12, cy + 540, 12.5, argb(pal.dim, 0.88), 'left', false, false);
  } else {
    ctx.save(); ctx.beginPath(); ctx.rect(C.x, C.y, C.w, C.h); ctx.clip(); ctx.translate(0, -(S.setScroll || 0));
    S.hitDy = -(S.setScroll || 0);
    const ax = cx + 12, ay = cy;
    txt(T('关于星盒'), ax, ay + 30, 27, argb(pal.cream, 0.97), 'left', true, false);
    txt('STARBOX 17.0.6Beta  ·  FOR STAR CITIZEN', ax + 120, ay + 28, 12.5, argb(pal.dim, 0.9), 'left', false, true);
    txt(T('当前版本'), ax, ay + 82, 17, argb(pal.mint, 0.92), 'left', true, false);
    txt('v' + VERSION + '  ·  Android / iOS PWA / HarmonyOS NEXT', ax + 96, ay + 82, 18, argb(pal.cream, 0.96), 'left', true, false);
    const ub = { x: ax, y: ay + 112, w: 250, h: 70 };
    bevelBox(ub.x, ub.y, ub.w, ub.h, 12, argb(pal.mint, 0.86), argb(lighten(pal.mint, 0.25), 0.95), 1.8);
    txt(T('检测新版本'), ub.x + ub.w / 2, ub.y + ub.h / 2, 21, 'rgba(8,18,16,0.95)', 'center', true, false);
    addHit('__checkupdate', ub);
    txt(T('致谢与灵感来源'), ax, ay + 246, 26, argb(pal.mint, 0.94), 'left', true, false);
    line(ax, ay + 262, C.x + C.w - 12, ay + 262, argb(pal.line2, 0.45), 1.2);
    txt('VerseCopilot  ·  ' + T('作者') + ' 小黑', ax, ay + 310, 32, argb(pal.cream, 0.97), 'left', true, false);
    txt('https://github.com/fuchunqing/VerseCopilot', ax, ay + 342, 17, argb(pal.mint, 0.92), 'left', false, true);
    const y1 = wrapTxtWeb(T('VerseCopilot 是小黑开发的开源《星际公民》语音播报与辅助工具，提供飞船、告警、星图等语音能力。星盒内置的语音播报内核来自该项目，当前内置版本为 v0.2.1：进入座舱后点击环形语音工具栏，即可使用语音播报、语言切换、辅助降落与告警音。推荐前往项目主页体验与支持。'), ax, ay + 386, 21, argb(pal.cream, 0.9), 32, C.w - 36, false, 'left');
    const y2 = y1 + 26;
    txt('MERIDIAN  ·  ' + T('作者') + ' 喵5', ax, y2 + 36, 32, argb(pal.cream, 0.97), 'left', true, false);
    txt('https://github.com/NoctiluxM5/MERIDIAN', ax, y2 + 68, 17, argb(pal.mint, 0.92), 'left', false, true);
    const y3 = wrapTxtWeb(T('MERIDIAN 是喵5开发的开源界面与动效项目，以克制的排版、状态驱动的转场、呼吸与扫光细节见长。星盒 17.0.0 的动效语言与星动栏信息显示均从该项目获得灵感，特此致谢并推荐前往体验。'), ax, y2 + 112, 21, argb(pal.cream, 0.9), 32, C.w - 36, false, 'left');
    // 作者的话：蓝色标题 + 橙色正文（字号沿用原橙色字 20 / 行高 28 / 粗体），替代原橙色段落位置
    const authorParas = [
      '星盒制作非常非常不易，拿豆包做的 {悲} ，不是手搓的但胜似手搓的了，17.0.0经作者一个人连续和豆包鏖战数天熬大夜做出，希望能带给您不错的星际公民移动遥测体验',
      '若对星盒使用较满意，有意愿资助的支持者可以点击下方两个按钮：左：（国内）爱发电，右：（国外）ko-fi。作者在这里祝所有玩家：使用愉快！',
      '星盒官方QQ群号：1138724942，在群内提供您的宝贵建议并其他支持者交流，本项目为开源，但严禁未经作者允许将本项目用于任何商业行为',
      '作者游戏内ID为Fuyoo，可以添加作者好友一同进行游戏内星盒体验'
    ];
    const authorTitleY = y3 + 22;
    txt(T('作者的话'), ax, authorTitleY, 26, argb(pal.blue, 0.97), 'left', true, false);
    let ya = authorTitleY + 44;
    for (let i = 0; i < authorParas.length; i++) {
      ya = wrapTxtWeb(authorParas[i], ax, ya, 20, argb(pal.orange, 0.97), 28, C.w - 36, true, 'left');
      if (i < authorParas.length - 1) ya += 12;
    }
    const yn = ya;
    const btnAvail = Math.max(240, C.x + C.w - 12 - ax), btnGap = 16;
    const btnW = Math.min(392, (btnAvail - btnGap) / 2);
    const sp = { x: ax, y: yn + 24, w: btnW, h: 78 };
    const kp = { x: ax + btnW + btnGap, y: sp.y, w: btnW, h: 78 };
    bevelBox(sp.x, sp.y, sp.w, sp.h, 14, argb(mixColor(pal.orange, pal.panel, 0.38), 0.96), argb(lighten(pal.orange, 0.2), 0.95), 1.8);
    txt(T('支持作者 · 爱发电'), sp.x + sp.w / 2, sp.y + 30, 24, argb(pal.cream, 0.98), 'center', true, false);
    txt('ifdian.net/a/StarBoxSC/plan', sp.x + sp.w / 2, sp.y + sp.h - 16, 11.5, argb(pal.cream, 0.82), 'center', false, true);
    bevelBox(kp.x, kp.y, kp.w, kp.h, 14, argb(mixColor(pal.blue, pal.panel, 0.34), 0.96), argb(lighten(pal.blue, 0.2), 0.95), 1.8);
    txt(T('支持作者 · Ko-fi'), kp.x + kp.w / 2, kp.y + 30, 24, argb(pal.cream, 0.98), 'center', true, false);
    txt('ko-fi.com/fuyoosc', kp.x + kp.w / 2, kp.y + kp.h - 16, 11.5, argb(pal.cream, 0.82), 'center', false, true);
    txt(T('点击投喂作者，加速星盒开发（和让作者熬更多的夜）！'), sp.x + sp.w / 2, sp.y + sp.h + 24, 13, argb(pal.dim, 0.9), 'center', false, false);
    addHit('__setsupport', sp);
    addHit('__setkofi', kp);
    S.setScrollMax = Math.max(0, sp.y + sp.h + 150 - C.h);
    if (DESKTOP && window.StarBoxDesktop) {
      // 17.0.4-r2 关闭策略：位于「关于星盒」右上角红色退出键下方空白处
      const pw = 312, ph = 148, px = Math.max(cx + 12, C.x + C.w - pw - 24), py = ay + 14;
      bevelBox(px, py, pw, ph, 12, argb(pal.panel, 0.78), argb(pal.line2, 0.55), 1.4);
      txt(T('点击关闭时：'), px + 16, py + 22, 14.5, argb(pal.cream, 0.94), 'left', true, false);
      const mkBtn = (key, label, bx, by, bw, bh, active) => {
        const pr = S.pressed === key;
        bevelBox(bx, by, bw, bh, 8, argb(active ? mixColor(pal.panel2, pal.mint, 0.30) : (pr ? pal.panel2 : pal.panel), 0.96), argb(active ? pal.mint : pal.line2, active ? 0.95 : 0.70), active ? 2.1 : 1.3);
        txt(T(label), bx + bw / 2, by + bh / 2, 14.5, argb(pal.cream, 0.97), 'center', true, false);
        addHit(key, { x: bx, y: by, w: bw, h: bh });
      };
      const b1 = { x: px + 16, y: py + 42, w: 116, h: 38 };
      const b2 = { x: px + 16, y: py + 88, w: 116, h: 38 };
      mkBtn('__setclose_exit', '退出星盒', b1.x, b1.y, b1.w, b1.h, !S.closeAsk && S.closeRemember === 'exit');
      mkBtn('__setclose_tray', '最小化至托盘', b2.x, b2.y, b2.w, b2.h, !S.closeAsk && S.closeRemember === 'tray');
      // 右下：每次点击时询问我 [复选框]（方框紧跟在“我”字后面）
      const lab = T('每次点击时询问我'), fs = 13.5;
      const lw = measureT(lab, fs, true, false);
      const askX = px + pw - 18 - (lw + 6 + 16), askY = py + ph - 28;
      txt(lab, askX, askY, fs, argb(pal.cream, 0.92), 'left', true, false);
      const cb = { x: askX + lw + 6, y: askY - 8, w: 16, h: 16 };
      const cbp = S.pressed === '__setclose_ask';
      rr(cb.x, cb.y, cb.w, cb.h, 3, argb(S.closeAsk ? pal.mint : pal.panel, 0.96), argb(S.closeAsk ? lighten(pal.mint, 0.25) : pal.line2, 0.95), 1.6);
      if (S.closeAsk) { line(cb.x + 3.5, cb.y + 8.2, cb.x + 6.6, cb.y + 11.4, argb(pal.bg, 0.96), 2); line(cb.x + 6.6, cb.y + 11.4, cb.x + 12.6, cb.y + 4.6, argb(pal.bg, 0.96), 2); }
      if (cbp) { /* pressed feedback via bevel */ }
      addHit('__setclose_ask', { x: askX - 8, y: askY - 16, w: lw + 34, h: 32 });
    }
    S.hitDy = 0;
    ctx.restore();
  }
  ctx.restore();
  // 桌面端：原顶部深蓝栏的两个按键移入设置页下方居中（再加一端 / 全屏 ↔ 取消全屏）
  if (DESKTOP) {
    const bw0 = 220, bh0 = 48, gap0 = 16, by0 = DH - M - 10 - bh0, bx0 = W / 2 - (bw0 * 2 + gap0) / 2;
    const hasSpawn = !!(window.StarBoxDesktop && typeof window.StarBoxDesktop.spawn === 'function');
    const list = hasSpawn ? [['__deskspawn', '再加一端', 0], ['__deskfull', S.deskFull ? '取消全屏' : '全屏', 1]] : [['__deskfull', S.deskFull ? '取消全屏' : '全屏', 0]];
    const n = list.length, x0 = W / 2 - (bw0 * n + gap0 * (n - 1)) / 2;
    list.forEach((it, i) => {
      const r = { x: x0 + i * (bw0 + gap0), y: by0, w: bw0, h: bh0 }, pr = S.pressed === it[0];
      const acc = it[2] ? pal.blue : pal.mint;
      bevelBox(r.x, r.y, r.w, r.h, 12, argb(mixColor(pr ? pal.panel2 : pal.panel, acc, pr ? 0.34 : 0.16), 0.96), argb(acc, 0.86), pr ? 2.4 : 1.6);
      txt(T(it[1]), r.x + r.w / 2, r.y + r.h / 2, 21, argb(pal.cream, 0.97), 'center', true, false);
      addHit(it[0], r);
    });
  }
  ctx.restore();
  // 17.0.4-r2：作者署名整体上移；原位置放金色「反馈」按钮，点击打开反馈表单（全端一致）
  {
    // 与正上方红色退出键左右对齐（退出键 EX_X=W-M-274，宽 176），整体向左移动
    const AL_X = W - M - 274;
    const fb = { x: AL_X, y: DH - M - 22 - 46, w: 176, h: 46 };
    const fpr = S.pressed === '__setfeedback';
    const aw = measureT('作者: FUYOO', 19, true, true);
    txt('作者: FUYOO', AL_X + fb.w - aw, fb.y - 24, 20, argb(lighten(mixColor(pal.mint, pal.cream, 0.5), 0.28), 1), 'left', true, true);
    const g1 = mixColor(0xFFF6C95A, pal.panel, fpr ? 0.32 : 0.16), g2 = mixColor(0xFFC46A1E, pal.panel, fpr ? 0.38 : 0.22);
    bevelBox(fb.x, fb.y, fb.w, fb.h, 11, argb(g1, 0.96), argb(0xFFFFE08A, 0.96), fpr ? 2.2 : 1.6);
    bevelBox(fb.x + 2, fb.y + 2, fb.w - 4, fb.h - 4, 9, null, argb(g2, 0.48), 1.1);
    // 反馈图标（简洁对话气泡）+ 文字，金色底上用深色字保证可读
    const inkC = 0xFF3A2404;
    const ix = fb.x + 26, iy = fb.y + fb.h / 2;
    ctx.save(); ctx.strokeStyle = argb(inkC, 0.92); ctx.lineWidth = 2; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(ix - 8, iy - 7); ctx.lineTo(ix + 8, iy - 7); ctx.lineTo(ix + 8, iy + 4); ctx.lineTo(ix - 1, iy + 4); ctx.lineTo(ix - 6, iy + 8); ctx.lineTo(ix - 6, iy + 4); ctx.lineTo(ix - 8, iy + 4); ctx.closePath(); ctx.stroke();
    for (const dx of [-3, 0, 3]) { ctx.beginPath(); ctx.arc(ix + dx, iy - 1.5, 1.1, 0, Math.PI * 2); ctx.fillStyle = argb(inkC, 0.9); ctx.fill(); }
    ctx.restore();
    txt(T('反馈'), fb.x + fb.w / 2 + 16, fb.y + fb.h / 2, 21, argb(inkC, 0.96), 'center', true, false);
    addHit('__setfeedback', fb);
  }
  if (S.themeDrag && S.themeDrag.moved) drawThemeGhostWeb(t);
}
/** Ghost colour disc following the finger after a 420 ms long-press on a colour tile (drawn on top of settings). */
function drawThemeGhostWeb(t) {
  const d = S.themeDrag; if (!d || !d.moved) return;
  const b = BRAND_MAP[d.key]; if (!b) return;
  const pal = P();
  let fillC = b.key === 'BLACK' ? 0xFF0E1013 : (b.key === 'WHITE' ? 0xFFF4F6F9 : (b.key === 'GRAY' ? 0xFF5B626C : lift(b.cols[2], 118)));
  const acc = b.cols[5];
  const dia = L.setThemeTileW || 120, rad = Math.max(44, Math.min(dia * 0.5, 92));
  const x = d.x, y = d.y, pulse = fxWave(t, 900, 0), pt = L.setThemePlayerR || { x: 0, y: 0, w: 0, h: 0 };
  const hot = x >= pt.x && x <= pt.x + pt.w && y >= pt.y && y <= pt.y + pt.h;
  circle(x, y, rad + 12 + 4 * pulse, argb(acc, 0.10 + 0.07 * pulse));
  circle(x, y, rad, argb(fillC, 0.59));
  circle(x, y, rad, null, argb(lighten(acc, 0.28), 0.94), 3.2);
  circle(x, y, Math.max(2, rad - 6), null, argb(acc, 0.43), 1.4);
  circle(x, y, Math.max(1, rad - 12), null, argb(pal.cream, 0.17), 1);
  arc(x, y, rad - 3, -1.22 + 0.52 * pulse, -0.17 + 0.52 * pulse, argb(pal.cream, 0.75), 2.2);
  if (hot) { circle(x, y, rad + 22 + 6 * pulse, argb(acc, 0.13)); circle(x, y, rad + 12, null, argb(lighten(acc, 0.35), 0.63), 1.8); }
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
    if (selected) { ctx.save(); ctx.shadowColor = argb(b.cols[5], 0.85); ctx.shadowBlur = 0; bevelBox(x, y, bw, bh, 9, null, argb(lighten(b.cols[5], 0.35), 0.95), 2.4); ctx.restore(); brackets(x - 4, y - 4, bw + 8, bh + 8, 14, argb(lighten(b.cols[5], 0.3), 0.9), 1.8); }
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
  if (on) { ctx.save(); ctx.shadowColor = argb(pal.mint, 0.55); ctx.shadowBlur = 0; bevelBox(fx, fy, fw, fh, 12, null, argb(lighten(pal.mint, 0.3), 0.9), 2); ctx.restore(); }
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
  // 完成键：上边距 = 右边距 = 26；下边界到自定义键区域上边界 = 26，间距与上/右间距一致
  const cm = 26;
  closeButton(r.x + r.w - cm - 110, r.y + cm, 110, 40, '__custclose', '完成');
  let top = r.y + cm + 40 + cm;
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
    ctx.save(); ctx.globalAlpha = 0.94; ctx.shadowColor = argb(pal.mint, 0.85); ctx.shadowBlur = 0;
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
  // 17.0.4：桌面端顶部有 32px 自绘无边框标题栏，画布不再从 y=0 开始，尺寸取画布自身矩形
  const cr = canvas.getBoundingClientRect();
  const cssW = Math.max(1, Math.round(cr.width || window.innerWidth));
  const cssH = Math.max(1, Math.round(cr.height || window.innerHeight));
  S.cvL = cr.left || 0; S.cvT = cr.top || 0;
  fitLinkPanelScale();
  let dpr = Math.min(2.5, window.devicePixelRatio || 1);
  if (DESKTOP) {
    // The static backdrop is cached and every shadow blur is gone, so the desktop can afford a
    // sharper backing store again: ~2.4 MP, at most 2x DPR. S.quality is lowered automatically by
    // the frame-cost watchdog in the main loop when a machine cannot keep up.
    // 17.0.2: WebView2 的 Canvas2D 在 Skia Graphite 开启时，后备像素超过约 165 万会掉回慢速路径
    // (实测 2MP → 80ms/帧)。主壳已关闭 SkiaGraphite，这里把桌面上限提高到 5.6MP：
    // 2560×1600@150% 可以按物理 2560×1600 原生渲染(清晰不糊)，4K 100% 也能保持 60fps 的 3150×1770。
    dpr = Math.min(dpr, 2.0, Math.sqrt(5600000 / Math.max(1, cssW * cssH)));
    dpr = Math.max(0.55, dpr);
  }
  dpr *= (S.quality || 1);
  S.dpr = dpr;
  const pw = Math.max(1, Math.round(cssW * dpr)), ph = Math.max(1, Math.round(cssH * dpr));
  if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; }
  const probe = $('safeProbe'), cs = getComputedStyle(probe);
  const ins = { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
  computeLayout(cssW, cssH, ins);
}
function drawBootSplash(now, el, reveal) {
  const pal = P(), W = S.W, DH = S.DH;
  const t = now;
  const p = clamp01(el / 1800);
  const fade = reveal > 0 ? (1 - fxSmooth(reveal)) : 1;
  ctx.save();
  ctx.globalAlpha = fade;
  if (reveal <= 0) { ctx.fillStyle = argb(pal.bg, 1); ctx.fillRect(0, 0, W, DH); }
  else { ctx.fillStyle = argb(pal.bg, 1 - fxSmooth(reveal)); ctx.fillRect(0, 0, W, DH); }
  // subtle grid
  ctx.strokeStyle = argb(pal.line2, 0.08); ctx.lineWidth = 1;
  for (let x = 0; x < W; x += 64) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, DH); ctx.stroke(); }
  for (let y = 0; y < DH; y += 64) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(W, y); ctx.stroke(); }
  const grow = easeOut(clamp01(el / 900));
  // 第二段进入动画的中心圈与进入界面后的中心圈共用同一圆心（L.cx / L.cy），位置完全一致
  const cx = L.cx, cy = L.cy, size = Math.min(W * 0.30, DH * 0.52) * (0.72 + 0.28 * grow);
  ORBIT_SCENE = '';
  drawEmblemRings(cx, cy, size, t, 1, pal);
  circle(cx, cy, size * 0.17, argb(pal.bg, 0.92), argb(pal.mint, 0.72), Math.max(1.5, size * 0.012));
  txt('STARBOX', cx, cy - size * 0.012, Math.max(16, size * 0.112), argb(pal.cream, 0.98), 'center', true, true);
  txt('星盒', cx, cy + size * 0.095, Math.max(11, size * 0.066), argb(pal.mint, 0.96), 'center', true, false);
  const barW = Math.min(820, W * 0.48), bx = (W - barW) / 2, by = cy + size * 0.50 + 92, barH = 12;
  txt('星盒 · 星际公民手机仪表盘', cx, by - 36, 21, argb(pal.cream, 0.94), 'center', true, false);
  // corner brackets
  const bxx0 = bx - 16, bxx1 = bx + barW + 16, byy0 = by - 16, byy1 = by + barH + 16, bl = 16;
  ctx.strokeStyle = argb(pal.line2, 0.84); ctx.lineWidth = 1.6;
  ctx.beginPath();
  ctx.moveTo(bxx0, byy0 + bl); ctx.lineTo(bxx0, byy0); ctx.lineTo(bxx0 + bl, byy0);
  ctx.moveTo(bxx1 - bl, byy0); ctx.lineTo(bxx1, byy0); ctx.lineTo(bxx1, byy0 + bl);
  ctx.moveTo(bxx0, byy1 - bl); ctx.lineTo(bxx0, byy1); ctx.lineTo(bxx0 + bl, byy1);
  ctx.moveTo(bxx1 - bl, byy1); ctx.lineTo(bxx1, byy1); ctx.lineTo(bxx1, byy1 - bl);
  ctx.stroke();
  const cells = 64, cw = barW / cells, lit = Math.floor(p * cells);
  for (let i = 0; i < cells; i++) {
    const x = bx + i * cw;
    const on = i < lit, head = i === lit;
    rr(x + 1.5, by, cw - 3, barH, 1.5, head ? argb(pal.cream, 1) : (on ? argb(pal.mint, 0.88) : argb(pal.panel2, 0.80)));
  }
  const hx = bx + ((t % 1500) / 1500) * barW;
  line(hx, by - 8, hx, by + barH + 8, argb(pal.cream, 0.51), 1.6);
  const headX = bx + p * barW;
  for (let k = 1; k <= 5; k++) {
    const x1 = Math.max(bx, headX - k * 7), x0 = Math.max(bx, headX - (k + 1) * 7);
    if (x1 - x0 > 0.5) rr(x0 + 0.8, by + 1.5, x1 - x0 - 0.8, barH - 3, 1.4, argb(pal.cream, (150 - k * 26) / 255));
  }
  const swp = fxFrac(t / 1800), sx0 = bx + swp * barW;
  for (let k = 0; k < 6; k++) {
    const xx = sx0 + k * 3.5;
    if (xx > bx && xx < Math.min(bx + barW, headX)) line(xx, by - 2, xx, by + barH + 2, argb(pal.cream, (90 - k * 14) / 255), 2);
  }
  const pb = fxWave(t, 900, 0);
  circle(bx - 26, by + barH / 2, 7 + 5 * pb, null, argb(pal.mint, (110 + 100 * pb) / 255), 2);
  circle(bx - 26, by + barH / 2, 4, argb(pal.mint, 1));
  const st = p < 0.35 ? '正在启动星盒' : (p < 0.85 ? '正在同步驾驶舱数据' : '就绪');
  const dots = '...'.slice(0, 1 + Math.floor((t / 380) % 3));
  txt(st + dots, bx, by + barH + 40, 14, argb(pal.dim, 0.92), 'left', false, true);
  txt(Math.floor(p * 100) + '%', bx + barW, by + barH + 40, 15, argb(pal.cream, 0.96), 'right', true, true);
  ctx.restore();
}
// ------------------------------------------------------------------ 小队远程信息共享 (17.0.6Beta)
// Squad screen: host aggregates MemberSummary from each member's bridge (LAN HTTP / UDP P2P /
// self-hosted relay, encrypted end to end) and fans out one RoomSnapshot; the local bridge pushes
// `squad` / `squad_event` over the existing SSE stream. This file only talks to the LOCAL bridge.
const SQUAD_FORM_KEY = 'scmfd.squad_form';
const SQUAD_ALERTS_KEY = 'scmfd.squad_alerts';
function loadSquadForm() {
  try { const o = JSON.parse(localStorage.getItem(SQUAD_FORM_KEY) || '{}') || {}; return { room: String(o.room || ''), host: String(o.host || ''), code: String(o.code || ''), invite: String(o.invite || '') }; }
  catch (_) { return { room: '', host: '', code: '', invite: '' }; }
}
function saveSquadForm() { try { localStorage.setItem(SQUAD_FORM_KEY, JSON.stringify(squadState().form)); } catch (_) {} }
function squadState() {
  if (!S.squad) {
    let va = true; try { va = localStorage.getItem(SQUAD_ALERTS_KEY) !== '0'; } catch (_) {}
    S.squad = {
      inited: false, enabled: true, role: '', invite: '', transport: '', code: '', error: '', busy: '', errorMsg: '',
      room: null, selfId: '', form: loadSquadForm(), voiceAlerts: va,
      toast: { text: '', type: '', at: 0 }, kickAsk: '', kickAt: 0, copiedAt: 0, at: 0, fetchedAt: 0, rects: {},
      // 17.0.6Beta adjust: radio (对讲机) + collapsible member list state + per-member fx tracking
      radio: squadRadioDefaults(), expanded: {}, expAnim: {}, track: {}, scroll: 0, scrollTarget: 0, scrollMax: 0, lastDraw: 0,
      sliderRects: {}, sliderDrag: null, sliderDirty: '', pttVoxDown: false, isHost: false,
      // 17.0.6Beta adjust: 量子中断 4s 黄警（成员 id → 到期时间戳）/ 移动端未连接页滚动 / 中心圈小光点运算态
      interruptAt: {}, formScroll: 0, formScrollTarget: 0, formScrollMax: 0, orbit: null,
      // 17.0.6Beta v5：不再自动建房 / 自动复制邀请码 —— 由玩家点击「创建小队」与「复制邀请码」
      devMenu: '', dev: null, devAt: 0, volRects: {}
    };
  }
  return S.squad;
}
function squadPost(path, body, ms) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => { try { ctl.abort(); } catch (_) {} }, ms || 12000) : 0;
  const opts = { method: 'POST', headers: Object.assign({ 'Content-Type': 'application/json' }, S.token ? { 'X-MFD-Token': S.token } : {}), body: JSON.stringify(body || {}) };
  if (ctl) opts.signal = ctl.signal;
  return fetch(getBase() + path, opts).then(r => r.json().catch(() => ({})).then(j => j)).finally(() => { if (timer) clearTimeout(timer); });
}
function squadErrText(code) {
  if (code === 'room_full') return T('房间已满');
  if (code === 'bad_code') return T('小队码错误或房间已关闭');
  if (code === 'unreachable' || code === 'p2p_failed') return T('无法连接房主，请检查同一 Wi‑Fi 与防火墙');
  if (code === 'bad_request') return T('请填写房主地址与 6 位小队码');
  if (code === 'squad_disabled') return T('当前版本桥接不支持小队');
  return T('小队服务未就绪');
}
function squadApplyRoom(room) {
  const st = squadState();
  if (!room || room.type !== 'squad.room' || !Array.isArray(room.members)) { st.room = null; return false; }
  st.room = room;
  if (room.selfId) st.selfId = String(room.selfId);
  st.role = room.hostId && st.selfId && room.hostId === st.selfId ? 'host' : 'member';
  return true;
}
function squadApplyState(res) {
  const st = squadState();
  if (!res) return;
  st.inited = true; st.enabled = res.enabled !== false;
  st.role = res.role || ''; st.invite = res.invite || ''; st.transport = res.transport || ''; st.code = res.code || ''; st.error = res.error || '';
  if (res.radio) squadRadioMerge(st, res.radio);
  if (res.selfId) st.selfId = String(res.selfId);
  if (res.room) squadApplyRoom(res.room); else st.room = null;
  st.fetchedAt = Date.now();
}
function squadRefresh() {
  const st = squadState();
  if (S.preview || !S.token) return Promise.resolve(null);
  return baseFetch('/api/squad/state', {}).then(res => { if (res) squadApplyState(res); return res; }).catch(() => null);
}
function squadFetchInvite() {
  const st = squadState();
  if (S.preview || !S.token) return Promise.resolve(null);
  return baseFetch('/api/squad/invite', {}).then(res => {
    if (res && res.invite) {
      if (st.role === 'host') st.invite = res.invite;
    }
    return res;
  }).catch(() => null);
}
// ---- 17.0.6Beta v5：恢复手动建房 / 手动粘贴邀请码加入（不再自动建房、不再自动复制邀请码、不再自动读剪贴板）
/** 从任意粘贴文本（邀请码 / 整段聊天文字）里提取 SBX1- 邀请码；供界面回显与校验。 */
function extractInviteWeb(text) {
  const s = String(text == null ? '' : text).trim();
  if (!s) return '';
  const m = s.match(/SBX1-[A-Za-z0-9_\-]+/);
  return m ? m[0] : '';
}
function squadOnRoomEvent(data) {
  let j; try { j = JSON.parse(data); } catch (_) { return; }
  const st = squadState();
  if (!j || j.type !== 'squad.room') { if (j && j.active === false) st.room = null; return; }
  squadApplyRoom(j);
  if (st.role === 'host' && !st.invite && Date.now() - st.fetchedAt > 3500) { st.fetchedAt = Date.now(); squadRefresh(); }
}
function squadToastColor(type, pal) {
  if (type === 'red') return pal.red;
  if (type === 'orange') return pal.orange;
  if (type === 'ok') return pal.lime;
  if (type === 'err') return pal.red;
  return pal.dim;
}
function squadEventInfo(ev) {
  const st = squadState();
  const n = ev.name || T('队友');
  switch (ev.type) {
    case 'member.downed': return { text: T('队友 {0} 倒地，注意救援！', n), voice: true, type: 'red' };
    case 'member.dead': return { text: T('队友 {0} 阵亡', n), voice: true, type: 'red' };
    case 'member.respawn': return { text: T('队友 {0} 已重生', n), voice: true, type: 'ok' };
    case 'member.low_hull': return { text: T('队友 {0} 船体过低', n), voice: true, type: 'orange' };
    case 'member.shield_break': {
      // 17.0.6Beta adjust: cruise / NAV mode keeps shields offline — never alert about shields then
      const mm = st.room && Array.isArray(st.room.members) ? st.room.members.find(x => x && String(x.id) === String(ev.memberId)) : null;
      if (squadIsNav(mm)) return null;
      return { text: T('队友 {0} 护盾被击破', n), voice: true, type: 'orange' };
    }
    case 'member.offline': return { text: T('队友 {0} 已离线', n), voice: false, type: 'dim' };
    case 'member.online': return { text: T('队友 {0} 已上线', n), voice: false, type: 'ok' };
    case 'member.kicked':
      if (ev.memberId && ev.memberId === st.selfId) return { text: T('你已被房主移出小队'), voice: false, type: 'red', self: true };
      return { text: T('队友 {0} 已离开小队', n), voice: false, type: 'dim' };
    case 'room.disbanded': return { text: T('小队已解散'), voice: false, type: 'red', self: true };
  }
  return null;
}
function squadOnEvent(data) {
  let ev; try { ev = JSON.parse(data); } catch (_) { return; }
  const st = squadState();
  if (!ev || !ev.type) return;
  // 17.0.6Beta adjust: 量子中断 → 对应成员栏（以及中心圈小光点）黄色告警持续 4 秒
  if (ev.type === 'member.quantum_interrupt') {
    const qid = String(ev.memberId || ev.id || '');
    if (qid) { if (!st.interruptAt) st.interruptAt = {}; st.interruptAt[qid] = Date.now() + 4000; }
    return;
  }
  const isSelf = !!(ev.memberId && st.selfId && ev.memberId === st.selfId);
  const info = squadEventInfo(ev);
  if (!info) return;
  if (info.self) {
    st.room = null; st.role = ''; st.invite = ''; st.toast = { text: info.text, type: 'red', at: Date.now() };
    if (!S.preview && S.token) setTimeout(squadRefresh, 400);
    return;
  }
  if (isSelf) return;
  st.toast = { text: info.text, type: info.type, at: Date.now() };
  if (info.voice && st.voiceAlerts && !(S.voice && S.voice.settings && S.voice.settings.mute) && S.token && !S.preview) {
    voicePost('/api/voice/speak', { text: info.text, ttl: 20 }, 8000).catch(() => {});
  }
}
function squadCopy(text) {
  if (!text) return false;
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) { navigator.clipboard.writeText(text).catch(() => { squadCopyFallback(text); }); return true; }
  } catch (_) {}
  squadCopyFallback(text);
  return true;
}
function squadCopyFallback(text) {
  try {
    const ta = document.createElement('textarea'); ta.value = text;
    ta.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0';
    document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); } catch (_) {}
    ta.remove();
  } catch (_) {}
}
function squadCreate() {
  const st = squadState(); if (st.busy) return;
  st.errorMsg = ''; st.errorFor = ''; st.busy = 'create'; haptic(14);
  squadPost('/api/squad/create', { roomName: (st.form.room || '').trim() }, 14000).then(res => {
    st.busy = '';
    if (res && res.ok !== false) {
      squadApplyState(res);
      if (res.invite) st.invite = res.invite;
      else squadFetchInvite();
      st.toast = { text: T('已创建小队，点「复制邀请码」发给队友'), type: 'ok', at: Date.now() };
      squadSyncInputs(true, st.rects, P());
    } else { st.errorMsg = squadErrText(res && (res.error || res.code)); st.errorFor = 'create'; }
  }).catch(() => { st.busy = ''; st.errorMsg = T('桥接未响应'); st.errorFor = 'create'; });
}
function squadJoin() {
  const st = squadState(); if (st.busy) return;
  const rawInvite = String(st.form.invite || '').trim();
  const invited = extractInviteWeb(rawInvite) || rawInvite;
  const host = (st.form.host || '').trim(), code = (st.form.code || '').trim();
  // v5：主要走「邀请码」；只有邀请码栏为空时才使用可选的「同一 Wi‑Fi 直连」房主地址 + 6 位小队码
  if (!invited && (!host || !/^\d{6}$/.test(code))) { st.errorMsg = T('请把房主发来的邀请码粘贴到「邀请码」栏，再点「加入小队」'); st.errorFor = 'join'; return; }
  if (rawInvite && !invited) { st.errorMsg = T('邀请码格式不正确：应以 SBX1- 开头'); st.errorFor = 'join'; return; }
  st.errorMsg = ''; st.errorFor = ''; st.busy = 'join'; haptic(14);
  // auto:true → 若之前自己在某个空房里，桥接会先自动退出再加入（不是自动建房，只是避免“已在小队中”挡住加入）
  squadPost('/api/squad/join', invited ? { inviteCode: invited, auto: true } : { host, code }, 60000).then(res => {
    st.busy = '';
    if (res && res.ok !== false) {
      squadApplyState(res);
      st.toast = { text: T('已加入小队'), type: 'ok', at: Date.now() };
      squadSyncInputs(true, st.rects, P());
    } else {
      const msg = (res && res.hint) ? String(res.hint) : squadErrText(res && (res.error || res.code));
      st.errorMsg = msg; st.errorFor = 'join';
    }
    squadSyncInputs(true, st.rects, P());
  }).catch(() => { st.busy = ''; st.errorMsg = T('无法连接房主，请检查邀请码是否为最新、双方网络与防火墙'); st.errorFor = 'join'; });
}
function squadLeave() {
  const st = squadState(); if (st.busy) return;
  const wasHost = st.role === 'host';
  st.busy = 'leave'; st.errorMsg = ''; haptic(14);
  squadPost('/api/squad/leave', {}, 9000).then(res => {
    st.busy = ''; st.room = null; st.role = ''; st.invite = ''; st.kickAsk = '';
    if (res && res.ok === false) st.errorMsg = squadErrText(res.error);
    st.toast = { text: T(wasHost ? '已解散小队' : '已离开小队'), type: 'ok', at: Date.now() };
    squadRefresh();
  }).catch(() => { st.busy = ''; st.errorMsg = T('桥接未响应'); });
}
function squadRadioDefaults() {
  return { mode: 'off', micOn: true, speakerOn: true, micVolume: 100, speakerVolume: 100, micDevice: '', speakerDevice: '', micDeviceName: '', speakerDeviceName: '', available: true, active: false, transmitting: false, message: '' };
}
function squadRadioMerge(st, r) {
  if (!r || typeof r !== 'object') return;
  const cur = st.radio || (st.radio = squadRadioDefaults());
  ['mode', 'micOn', 'speakerOn', 'micVolume', 'speakerVolume', 'micDevice', 'speakerDevice', 'micDeviceName', 'speakerDeviceName', 'available', 'active', 'transmitting', 'message'].forEach(k => { if (r[k] !== undefined && r[k] !== null) cur[k] = r[k]; });
  if (cur.mode !== 'vox' && cur.mode !== 'ptt') cur.mode = 'off';
  cur.micOn = cur.micOn !== false; cur.speakerOn = cur.speakerOn !== false;
  cur.micVolume = clamp(Math.round(Number(cur.micVolume) || 0), 0, 200);
  cur.speakerVolume = clamp(Math.round(Number(cur.speakerVolume) || 0), 0, 200);
  cur.message = String(cur.message || '');
}
function squadRadioPost(st, patch) {
  if (!st.radio) st.radio = squadRadioDefaults();
  if (S.preview || !S.token) {
    // preview: reflect locally so the layout can be reviewed; nothing is transmitted
    if (patch) {
      if (patch.mode !== undefined) st.radio.mode = patch.mode;
      if (patch.micOn !== undefined) st.radio.micOn = !!patch.micOn;
      if (patch.speakerOn !== undefined) st.radio.speakerOn = !!patch.speakerOn;
      if (patch.micVolume !== undefined) st.radio.micVolume = patch.micVolume;
      if (patch.speakerVolume !== undefined) st.radio.speakerVolume = patch.speakerVolume;
      if (patch.micDevice !== undefined) { st.radio.micDevice = patch.micDevice || ''; const dv = (st.dev && st.dev.devices || []).find(d => d.kind === 'in' && String(d.id) === String(st.radio.micDevice)); st.radio.micDeviceName = dv ? dv.name : ''; }
      if (patch.speakerDevice !== undefined) { st.radio.speakerDevice = patch.speakerDevice || ''; const dv = (st.dev && st.dev.devices || []).find(d => d.kind === 'out' && String(d.id) === String(st.radio.speakerDevice)); st.radio.speakerDeviceName = dv ? dv.name : ''; }
      if (patch.ptt !== undefined) st.radio.transmitting = !!patch.ptt;
    }
    return Promise.resolve(null);
  }
  return squadPost('/api/squad/radio', patch, 9000).then(res => {
    if (res && res.radio) squadRadioMerge(st, res.radio);
    if (res && res.ok === false) st.toast = { text: (res && (res.message || squadErrText(res.error))) || T('对讲机不可用'), type: 'red', at: Date.now() };
    else if (res && res.message && st.radio.available === false) st.toast = { text: res.message, type: 'orange', at: Date.now() };
    else if (res && res.message && patch && patch.mode && patch.mode !== 'off' && st.radio.available === false) st.toast = { text: res.message, type: 'orange', at: Date.now() };
    return res;
  }).catch(() => { st.toast = { text: T('桥接未响应'), type: 'red', at: Date.now() }; return null; });
}
function squadRadioMode(st, mode) {
  if (!st.radio) st.radio = squadRadioDefaults();
  const patch = { mode: mode };
  if (mode !== 'ptt' && (st.pttVoxDown || st.radio.transmitting)) { patch.ptt = false; st.pttVoxDown = false; }
  haptic(12);
  squadRadioPost(st, patch);
}
function squadSliderSet(st, key, x) {
  const r = st.sliderRects && st.sliderRects[key]; if (!r) return;
  const v = clamp(Math.round(clamp01((x - r.x) / Math.max(1, r.w)) * 200), 0, 200);
  if (!st.radio) st.radio = squadRadioDefaults();
  if (key === 'sq:slider:mic') st.radio.micVolume = v; else st.radio.speakerVolume = v;
  st.sliderDirty = key;
}
// ---- 17.0.6Beta v4：音频设备枚举（自动识别桥接电脑的麦克风 / 扬声器）与选择
function squadDevicesLoad(force) {
  const st = squadState();
  if (S.preview || !S.token) {
    st.dev = {
      at: Date.now(), ok: true, preview: true,
      devices: [
        { id: '1', name: '默认麦克风（示例）', kind: 'in', hostapi: 'WASAPI', default: true },
        { id: '2', name: '耳机麦克风（示例）', kind: 'in', hostapi: 'WASAPI', default: false },
        { id: '3', name: '默认扬声器（示例）', kind: 'out', hostapi: 'WASAPI', default: true },
        { id: '4', name: '耳机（示例）', kind: 'out', hostapi: 'WASAPI', default: false }
      ]
    };
    return Promise.resolve(st.dev);
  }
  return baseFetch('/api/squad/audio/devices' + (force ? '?force=1' : ''), {}).then(r => {
    if (r && typeof r === 'object') st.dev = Object.assign({ at: Date.now() }, r);
    return st.dev;
  }).catch(() => st.dev);
}
function squadDevToggle(kind) {
  const st = squadState();
  if (st.devMenu === kind) { st.devMenu = ''; return; }
  st.devMenu = kind; st.devAt = Date.now(); haptic(10);
  const fresh = st.dev && st.dev.at && Date.now() - st.dev.at < 8000;
  if (!fresh) squadDevicesLoad(false);
}
function squadDevPick(kind, id) {
  const st = squadState();
  st.devMenu = '';
  if (!st.radio) st.radio = squadRadioDefaults();
  haptic(12);
  const patch = kind === 'mic' ? { micDevice: id || '' } : { speakerDevice: id || '' };
  squadRadioPost(st, patch).then(res => { if (res && res.ok !== false) squadDevicesLoad(true); });
}
// ------------------------------------------------------------------ center-ring long-press voice bubble (语音识别大气泡)
function vbState() {
  if (!S.vb) S.vb = { active: false, state: '', text: '', reply: '', msg: '', at: 0, until: 0, down: false };
  return S.vb;
}
function vbBegin() {
  if (S.vbTimer) { clearTimeout(S.vbTimer); S.vbTimer = 0; }
  if (S.ringOpen) closeRing(false);
  const v = vbState();
  S.lpFired = true; haptic(22);
  v.active = true; v.at = Date.now(); v.until = 0; v.text = ''; v.reply = ''; v.msg = '';
  if (S.preview || !S.token) { v.state = 'error'; v.msg = T('请先连接桥接以使用语音识别'); v.until = Date.now() + 2600; return; }
  v.state = 'listening';
  voicePost('/api/voice/ptt', { action: 'press' }, 7000).then(j => {
    if (v.state !== 'listening') return;
    if (j && (j.ok === false || (j.status && j.status !== 'listening'))) { v.state = 'error'; v.msg = j.message || j.hint || T('语音识别不可用'); v.until = Date.now() + 4000; }
  }).catch(() => { if (v.state === 'listening') { v.state = 'error'; v.msg = T('未能连接语音服务'); v.until = Date.now() + 4000; } });
}
function vbEnd() {
  const v = vbState();
  if (v.state !== 'listening') return;
  v.state = 'busy'; v.at = Date.now(); v.until = 0; haptic(8);
  voicePost('/api/voice/ptt', { action: 'release' }, 46000).then(j => {
    const txt = j && j.text ? String(j.text).trim() : '';
    if (j && (j.ok !== false || txt)) {
      v.state = 'result'; v.text = txt; v.reply = String(j.reply || '').trim(); v.msg = ''; v.at = Date.now(); v.until = Date.now() + (v.reply ? 12000 : 7000);
    } else { v.state = 'error'; v.msg = (j && (j.message || j.hint)) || T('语音识别不可用'); v.at = Date.now(); v.until = Date.now() + 4500; }
  }).catch(() => { v.state = 'error'; v.msg = T('未能连接语音服务'); v.at = Date.now(); v.until = Date.now() + 4500; });
}
function drawVoiceBubble(t) {
  const v = S.vb;
  if (!v || !v.active) return;
  if (!ringAllowed()) return;
  const now = Date.now();
  if (v.state !== 'listening' && v.state !== 'busy' && v.until && now > v.until) { v.active = false; return; }
  const pal = P(), W = S.W, DH = S.DH;
  const k = clamp01((now - v.at) / 180);
  const cx = (S.ringC && S.ringC.cx) || L.cx;
  const ringCy = (S.ringC && S.ringC.cy) || L.cy;
  const ringR = (S.ringC && S.ringC.r) || L.ringR || 250;
  const bw = clamp(W * 0.44, 420, 700);
  let bh = 128;
  if (v.state === 'result') bh = v.reply ? 150 : 128;
  const by = Math.min(ringCy + ringR + 14, DH - 20 - bh);
  const bx = cx - bw / 2;
  ctx.save();
  ctx.globalAlpha *= k;
  const accent = v.state === 'error' ? pal.red : pal.mint;
  const pul = v.state === 'listening' ? 0.55 + 0.45 * fxWave(t, 760, 0) : 0;
  bevelBox(bx, by, bw, bh, 26, argb(pal.panel, 0.97), argb(accent, 0.85), 2.2);
  if (pul > 0) bevelBox(bx - 3, by - 3, bw + 6, bh + 6, 28, null, argb(accent, 0.16 + 0.24 * pul), 3.2);
  // upward tail pointing to the centre ring
  ctx.fillStyle = argb(pal.panel, 0.97); ctx.beginPath();
  ctx.moveTo(cx - 18, by + 1); ctx.lineTo(cx, by - 15); ctx.lineTo(cx + 18, by + 1); ctx.closePath(); ctx.fill();
  line(cx - 17, by + 0.5, cx, by - 15, argb(accent, 0.85), 2.2); line(cx + 17, by + 0.5, cx, by - 15, argb(accent, 0.85), 2.2);
  ctx.fillRect(cx - 15, by + 2, 30, 4);
  if (v.state === 'listening') {
    txt(T('正在聆听…'), bx + 30, by + 38, 24, argb(lighten(pal.mint, 0.28), 0.98), 'left', true, false);
    fitTxt(T('松开结束 · 说出你的问题或指令'), bx + 30, by + 66, 14.5, 10, argb(pal.dim, 0.95), 'left', false, false, bw - 60);
    const n = 23, bwid = 7, gap = (bw - 70 - n * bwid) / (n - 1);
    for (let i = 0; i < n; i++) {
      const env = Math.sin(Math.PI * (i + 0.5) / n);
      const hh = 6 + 34 * env * (0.35 + 0.65 * Math.abs(Math.sin(t / 190 + i * 0.55)));
      rr(bx + 35 + i * (bwid + gap), by + bh - 16 - hh, bwid, hh, bwid / 2, argb(lighten(pal.mint, 0.15), 0.55 + 0.4 * env));
    }
  } else if (v.state === 'busy') {
    txt(T('识别中…'), bx + 30, by + 40, 24, argb(pal.cream, 0.95), 'left', true, false);
    fitTxt(T('正在识别你的语音'), bx + 30, by + 70, 14.5, 10, argb(pal.dim, 0.95), 'left', false, false, bw - 120);
    const sp = fxWave(t, 900, 0);
    arc(bx + bw - 46, by + 46, 16, sp * Math.PI * 2, sp * Math.PI * 2 + 0.72 * Math.PI, argb(pal.mint, 0.95), 3.4);
  } else if (v.state === 'result') {
    const qt = v.text ? ('“' + v.text + '”') : T('未识别到语音');
    fitTxt(qt, bx + 30, by + 40, 23, 13, argb(pal.cream, 0.98), 'left', true, false, bw - 60);
    if (v.reply) fitTxt(T('星声：') + v.reply, bx + 30, by + 86, 17, 11, argb(pal.mint, 0.96), 'left', true, false, bw - 60);
    else fitTxt(T('松开后自动收起重试 · 靠近麦克风说话'), bx + 30, by + 74, 13.5, 10, argb(pal.dim, 0.88), 'left', false, false, bw - 60);
  } else {
    txt(T('语音识别不可用'), bx + 30, by + 40, 22, argb(lighten(pal.red, 0.25), 0.98), 'left', true, false);
    fitTxt(v.msg || T('语音识别不可用'), bx + 30, by + 74, 15, 10.5, argb(pal.cream, 0.92), 'left', false, false, bw - 60);
  }
  ctx.restore();
}
function squadClick(key) {
  const st = squadState();
  if (key === '__squadback' || key === 'sq:back') { haptic(10); S.overlays.squad = false; squadHideInputs(); return; }
  if (key === 'sq:create') { squadCreate(); return; }
  if (key === 'sq:join') { squadJoin(); return; }
  if (key === 'sq:leave') { squadLeave(); return; }
  if (key === 'sq:rotate') {
    if (st.busy) return;
    squadPost('/api/squad/rotate', {}, 9000).then(res => {
      if (res && res.ok !== false) {
        if (res.invite) st.invite = res.invite; else squadFetchInvite();
        st.toast = { text: T('已重新生成邀请码'), type: 'ok', at: Date.now() };
        squadRefresh();
      }
    }).catch(() => {});
    return;
  }
  if (key === 'sq:invite') {
    if (!st.invite) { squadFetchInvite(); st.toast = { text: T('正在生成邀请码…'), type: 'dim', at: Date.now() }; return; }
    squadCopy(st.invite); st.copiedAt = Date.now(); st.toast = { text: T('已复制邀请码，本局小队存续期间一直有效'), type: 'ok', at: Date.now() };
    return;
  }
  if (key === 'sq:alerts') {
    st.voiceAlerts = !st.voiceAlerts;
    try { localStorage.setItem(SQUAD_ALERTS_KEY, st.voiceAlerts ? '1' : '0'); } catch (_) {}
    return;
  }
  // ---- 17.0.6Beta adjust: collapsible member bars + radio (对讲机)
  if (key.indexOf('sq:mem:') === 0) {
    const id = key.slice(7); if (!id) return;
    st.expanded[id] = !st.expanded[id];
    haptic(10);
    return;
  }
  if (key === 'sq:radio:off' || key === 'sq:radio:vox' || key === 'sq:radio:ptt') { squadRadioMode(st, key.slice(9)); return; }
  if (key === 'sq:radio:mic') { if (!st.radio) st.radio = squadRadioDefaults(); haptic(10); squadRadioPost(st, { micOn: !st.radio.micOn }); return; }
  if (key === 'sq:radio:spk') { if (!st.radio) st.radio = squadRadioDefaults(); haptic(10); squadRadioPost(st, { speakerOn: !st.radio.speakerOn }); return; }
  if (key === 'sq:radio:pttv' || key.indexOf('sq:slider:') === 0) return; // handled by pointer down/move/up
  // 17.0.6Beta v4：麦克风 / 扬声器设备菜单（点音量图标上方的倒三角拉出）
  if (key === 'sq:dev:mic') { squadDevToggle('mic'); return; }
  if (key === 'sq:dev:spk') { squadDevToggle('spk'); return; }
  if (key === 'sq:devclose') { st.devMenu = ''; return; }
  if (key === 'sq:devrefresh') { haptic(8); squadDevicesLoad(true); return; }
  if (key.indexOf('sq:devpick:') === 0) { const parts = key.split(':'); squadDevPick(parts[2], parts.slice(3).join(':')); return; }
  if (key.indexOf('sq:kick:') === 0) {
    const id = key.slice(8); if (!id) return;
    if (st.kickAsk === id && Date.now() - st.kickAt < 4000) {
      st.kickAsk = ''; haptic(16);
      squadPost('/api/squad/kick', { memberId: id }, 9000).then(res => {
        if (res && res.ok !== false) { st.toast = { text: T('已移出该队员'), type: 'dim', at: Date.now() }; squadRefresh(); }
      }).catch(() => {});
    } else { st.kickAsk = id; st.kickAt = Date.now(); st.toast = { text: T('再次点击确认踢出'), type: 'orange', at: Date.now() }; }
    return;
  }
  if (key.indexOf('sq_field:') === 0) {
    const f = key.slice(9), el = $('sq_' + f);
    try { if (el) el.focus({ preventScroll: true }); } catch (_) {}
    return;
  }
}
// ---- input overlay: real DOM <input> elements sit exactly over the canvas field rects
function squadHideInputs() { const c = $('sqInputs'); if (c) c.hidden = true; try { S.squadFocus = ''; } catch (_) {} }
function squadSyncInputs(show, rects, pal) {
  const c = $('sqInputs'); if (!c) return;
  if (!show || !rects) { if (!c.hidden) { c.hidden = true; try { if (document.activeElement && document.activeElement.id && document.activeElement.id.indexOf('sq_') === 0) document.activeElement.blur(); } catch (_) {} } S._sqInSig = ''; return; }
  if (c.hidden) c.hidden = false;
  const st = squadState();
  ['room', 'host', 'code', 'invite'].forEach(f => {
    const el = $('sq_' + f), r = rects[f]; if (!el) return;
    if (!r) { el.style.display = 'none'; return; }
    el.style.display = 'block';
    const k = Math.max(0.3, S.scale || 1);
    const left = ((S.cvL || 0) + S.tx + r.x * k), top = ((S.cvT || 0) + S.ty + r.y * k);
    const w = r.w * k, h = r.h * k, fs = Math.round((r.fs || 17) * k * 10) / 10, pad = Math.round((r.pad || 16) * k * 10) / 10;
    const sig = [Math.round(left), Math.round(top), Math.round(w), Math.round(h), fs, pal.cream, pal.bg].join('|');
    if (el._sqSig !== sig) {
      el._sqSig = sig;
      el.style.left = left + 'px'; el.style.top = top + 'px'; el.style.width = w + 'px'; el.style.height = h + 'px';
      el.style.fontSize = fs + 'px'; el.style.paddingLeft = pad + 'px'; el.style.color = argb(pal.cream, 0.98);
    }
    if (document.activeElement !== el && el.value !== (st.form[f] || '')) el.value = st.form[f] || '';
  });
}
function squadField(c, r, placeholder, value, key, pal, fs, phFs, pad, hi) {
  // c: canvas ctx (Web uses shared ctx); kept signature simple for both ends
  // 17.0.6Beta adjust: 字号/内边距可调（移动端放大），真实 DOM input 精确叠在同一矩形上（原生支持点按中间定位光标）
  // 17.0.6Beta v5: hi=true → 高亮描边（「邀请码」主输入栏，提示这是加入小队的唯一必填项）
  pad = pad === undefined ? 16 : pad;
  bevelBox(r.x, r.y, r.w, r.h, 10, hi ? argb(mixColor(pal.bg, pal.mint, 0.10), 0.86) : argb(pal.bg, 0.74), hi ? argb(pal.mint, 0.92) : argb(pal.line2, 0.72), hi ? 2.2 : 1.4);
  // 已输入内容由叠在上面的真实 DOM input 绘制（原生光标、选区、点按中间定位由浏览器保证）
  if (!value) fitTxt(T(placeholder), r.x + pad, r.y + r.h / 2, phFs || 16.5, 9.5, argb(hi ? lighten(pal.mint, 0.25) : pal.dim, hi ? 0.85 : 0.70), 'left', false, false, r.w - pad * 2);
  addHit('sq_field:' + key, r);
}
function squadBtn(r, label, en, key, pal, kind, pressed) {
  // kind: 'primary' | 'ghost' | 'danger' | 'toggle-on' | 'toggle-off'
  const pr = !!pressed;
  let fill, stroke, col, sw = 1.6;
  if (kind === 'primary') { fill = argb(lighten(pal.mint, pr ? 0.30 : 0.18), 0.96); stroke = lighten(pal.mint, 0.36); col = inkCss(0.96); sw = 2.0; }
  else if (kind === 'danger') { fill = argb(mixColor(pal.red, pal.bg, 0.34), 0.96); stroke = lighten(pal.red, pr ? 0.28 : 0.10); col = argb(pal.cream, 0.97); sw = 1.8; }
  else if (kind === 'toggle-on') { fill = argb(mixColor(pal.panel2, pal.mint, 0.26), 0.95); stroke = pal.mint; col = argb(pal.cream, 0.98); sw = 2.0; }
  else { fill = argb(pr ? pal.panel2 : pal.panel, 0.95); stroke = argb(pr ? pal.mint : pal.line2, 0.86); col = argb(pal.cream, 0.96); sw = 1.5; }
  bevelBox(r.x, r.y, r.w, r.h, 11, fill, stroke, sw);
  const mb = MOBILE_UI;
  if (en) {
    fitTxt(T(label), r.x + r.w / 2, r.y + r.h * (mb ? 0.43 : 0.40), Math.min(mb ? 34 : 21, Math.max(14, r.h * (mb ? 0.40 : 0.40))), 11, col, 'center', true, false, r.w - 18);
    txt(en, r.x + r.w / 2, r.y + r.h - (mb ? 10 : 12), mb ? 13.5 : 9.5, kind === 'primary' ? inkCss(0.66) : argb(pal.dim, 0.9), 'center', true, true);
  } else {
    fitTxt(T(label), r.x + r.w / 2, r.y + r.h / 2, Math.min(mb ? 28 : 21, Math.max(13, r.h * (mb ? 0.42 : 0.42))), 10, col, 'center', true, false, r.w - 16);
  }
  if (key) addHit(key, r);
}
function squadStateColor(disp, pal) {
  if (disp === 'offline') return pal.dim2;
  if (disp === 'stale') return pal.dim;
  if (disp === 'dead') return lighten(pal.red, 0.12);
  if (disp === 'downed' || disp === 'critical') return pal.red;
  if (disp === 'hurt') return pal.orange;
  return pal.lime;
}
function squadDispState(m) {
  if (!m) return 'offline';
  if (!m.online) return 'offline';
  const s = m.state || (m.dead ? 'dead' : (m.downed ? 'downed' : 'ok'));
  if ((s === 'ok' || s === 'hurt') && m.stale) return 'stale';
  return s;
}
function squadStateLabel(disp) {
  if (disp === 'offline') return T('离线');
  if (disp === 'stale') return T('数据延迟');
  if (disp === 'dead') return T('阵亡');
  if (disp === 'downed') return T('倒地');
  if (disp === 'critical') return T('危险');
  if (disp === 'hurt') return T('受损');
  return T('正常');
}
function squadPill(r, text, col, pal, alignRight, fs) {
  fs = fs || 14;
  const h = fs + 14, w = Math.min(r.w, measureT(T(text), fs, true, false) + 26);
  const x = alignRight ? r.x + r.w - w : r.x, y = r.y + r.h / 2 - h / 2;
  bevelBox(x, y, w, h, 8, argb(mixColor(col, pal.bg, 0.68), 0.95), argb(col, 0.92), 1.5);
  txt(T(text), x + w / 2, y + h / 2 + 0.5, fs, argb(lighten(col, 0.38), 0.98), 'center', true, false);
  return w;
}
function squadPillSized(r, text, col, pal, fs) {
  bevelBox(r.x, r.y, r.w, r.h, 8, argb(mixColor(col, pal.bg, 0.68), 0.95), argb(col, 0.92), 1.5);
  txt(T(text), r.x + r.w / 2, r.y + r.h / 2 + 0.5, fs, argb(lighten(col, 0.38), 0.98), 'center', true, false);
}
function squadBadge(x, y, text, col, pal) { return squadBadgeSized(x, y, text, col, pal, 12); }
function squadBadgeSized(x, y, text, col, pal, fs) {
  const w = measureT(T(text), fs, true, false) + (fs + 8), h = fs + 11;
  bevelBox(x, y, w, h, 7, argb(mixColor(col, pal.bg, 0.70), 0.94), argb(col, 0.86), 1.3);
  txt(T(text), x + w / 2, y + h / 2 + 0.5, fs, argb(lighten(col, 0.35), 0.98), 'center', true, false);
  return w;
}
function squadBar(x, y, w, frac, col, pal, h, fs) {
  // label row is drawn by caller; this draws the bar itself + percent
  const bh = h || 12;
  rr(x, y, w, bh, bh / 2, argb(pal.bg, 0.86), argb(pal.line2, 0.42), 1);
  if (frac !== null && frac !== undefined && isFinite(frac)) {
    const f = clamp01(Number(frac));
    if (f > 0.004) rr(x + 1.5, y + 1.5, Math.max(bh - 3, (w - 3) * f), bh - 3, (bh - 3) / 2, argb(col, 0.95));
  }
}
function squadPct(v) { return (v === null || v === undefined || !isFinite(Number(v))) ? '—' : Math.round(clamp01(Number(v)) * 100) + '%'; }
function squadFracColor(v, pal) {
  if (v === null || v === undefined || !isFinite(Number(v))) return pal.dim2;
  const f = clamp01(Number(v));
  if (f <= 0.25) return pal.red;
  if (f <= 0.6) return pal.orange;
  return pal.mint;
}
function squadShipLine(m) {
  if (!m.ship || !(m.ship.name || m.ship.className)) return '';
  const nm = String(m.ship.name || m.ship.className || '').replace(/\n/g, ' ').trim();
  const mk = String(m.ship.maker || '').trim();
  return mk ? nm + ' · ' + mk : nm;
}
function squadQuantumInfo(m) {
  const q = m && m.ship && m.ship.quantum;
  if (!q || !q.state) return { active: false, dest: '', eta: null };
  const st = String(q.state);
  const eta = (q.etaSeconds !== null && q.etaSeconds !== undefined && isFinite(Number(q.etaSeconds))) ? Number(q.etaSeconds) : null;
  const traveling = /TRAVEL|SPOOL|CALIB|ALIGN/i.test(st) || eta !== null;
  if (!traveling) return { active: false, dest: '', eta: null };
  return { active: true, dest: String(q.dest || '').trim(), eta };
}
function squadIsNav(m) { return !!m && !!m.ship && String(m.ship.mode || '').toUpperCase() === 'NAV'; }
function squadAbnormalList(m) {
  const out = [];
  const v = (m && m.vitals) || {};
  const val = (x) => (x === null || x === undefined || !isFinite(Number(x))) ? null : Number(x);
  const hunger = val(v.hunger), thirst = val(v.thirst), drug = val(v.drug), rad = val(v.radiation);
  if (hunger !== null && hunger < 0.5) out.push({ key: 'hunger', text: T('饥饿') + ' ' + Math.round(hunger * 100) + '%', col: 'orange' });
  if (thirst !== null && thirst < 0.5) out.push({ key: 'thirst', text: T('水分') + ' ' + Math.round(thirst * 100) + '%', col: 'orange' });
  if (drug !== null && drug > 0.2) out.push({ key: 'drug', text: T('血药浓度') + ' ' + Math.round(drug * 100) + '%', col: 'yellow' });
  if (rad !== null && rad > 0.1) out.push({ key: 'rad', text: T('辐射') + ' ' + T('过高'), col: 'red' });
  return out;
}
// short hit flashes + heal glow per member (delta detection on each incoming snapshot)
function squadFx(st, m, now) {
  const id = String(m.id || ''); const map = st.track; let tr = map[id];
  const vit = m.vitals || {}, sh = m.ship || {};
  const nv = (x) => (x === undefined || x === null || !isFinite(Number(x))) ? null : Number(x);
  const cur = { hp: nv(vit.health), shd: nv(sh.shield), hull: nv(sh.health) };
  if (!tr) { tr = map[id] = { hp: cur.hp, shd: cur.shd, hull: cur.hull, flash: null, healUntil: 0 }; return tr; }
  const pal = P(), EPS = 0.002;
  const nav = squadIsNav(m);
  let flash = null;
  // 成员血量减少 → 红色
  if (tr.hp !== null && cur.hp !== null && cur.hp < tr.hp - EPS) flash = { col: pal.red, at: now };
  // 船体完整度减少：>50% 橙，≤50% 红
  if (tr.hull !== null && cur.hull !== null && cur.hull < tr.hull - EPS) {
    const col = cur.hull > 0.5 ? pal.orange : pal.red;
    if (!flash) flash = { col: col, at: now };
  }
  // 护盾减少（巡航/非战斗模式不告警）：剩余 >50% 白，25%~50% 黄，0~25% 红
  if (!nav && tr.shd !== null && cur.shd !== null && cur.shd < tr.shd - EPS) {
    const col = cur.shd > 0.5 ? 0xFFFFFFFF : (cur.shd >= 0.25 ? pal.yellow : pal.red);
    if (!flash) flash = { col: col, at: now };
  }
  if (flash) tr.flash = flash;
  // 回血：绿色告警光，回血时亮起，回血结束（数值稳定）后散去
  if (tr.hp !== null && cur.hp !== null && cur.hp > tr.hp + EPS) tr.healUntil = now + 900;
  tr.hp = cur.hp; tr.shd = cur.shd; tr.hull = cur.hull;
  return tr;
}
// 17.0.6Beta adjust: 量子中断（黄色成员栏警告 4 秒）/ 成员状态四项 / 静态尺寸
function squadInterruptActive(st, m, now) {
  if (!st || !st.interruptAt || !m || !m.id) return false;
  const u = st.interruptAt[m.id];
  return !!(u && u > now);
}
function squadVitalCells(m) {
  const v = (m && m.vitals) || {};
  const num = (x) => (x === null || x === undefined || !isFinite(Number(x))) ? null : Number(x);
  const hunger = num(v.hunger), thirst = num(v.thirst), drug = num(v.drug), rad = num(v.radiation);
  const pct = (x) => x === null ? '—' : (Math.round(x * 100) + '%');
  return [
    { key: 'hunger', label: '饥饿值', txt: pct(hunger), warn: hunger !== null && hunger < 0.5, lvl: 'orange' },
    { key: 'thirst', label: '水分值', txt: pct(thirst), warn: thirst !== null && thirst < 0.5, lvl: 'orange' },
    { key: 'drug', label: '血药浓度', txt: pct(drug), warn: drug !== null && drug > 0.2, lvl: 'yellow' },
    { key: 'rad', label: '辐射值', txt: pct(rad), warn: rad !== null && rad > 0.1, lvl: 'red' }
  ];
}
/** 成员栏告警配色（成员栏主题 → 中心圈小光点颜色共用）：正常/离线=纯白、阵亡/倒地红、异常/量子中断黄、受损橙、受击闪色、回血绿。 */
function squadMemberTone(st, m, now, pal) {
  if (!m) return 0xFFFFFF;
  const disp = squadDispState(m);
  const hpv = m.vitals && m.vitals.health !== undefined && m.vitals.health !== null ? Number(m.vitals.health) : null;
  const dead = !!m.online && (disp === 'dead' || (hpv !== null && isFinite(hpv) && hpv <= 0.0001));
  if (dead) return lighten(pal.red, 0.12);
  if (squadInterruptActive(st, m, now) || (m.online && squadAbnormalList(m).length > 0)) return pal.yellow;
  const tr = st && st.track && st.track[m.id];
  if (tr) {
    if (tr.flash && now - tr.flash.at >= 0 && now - tr.flash.at < 680) return tr.flash.col;
    if (tr.healUntil > now) return pal.lime;
  }
  if (disp === 'ok' || disp === 'offline' || disp === 'stale') return 0xFFFFFF;
  return squadStateColor(disp, pal);
}
function sqMemberH() { return MOBILE_UI ? 166 : SQ_MEMBER_H; }
// v4：底栏改为单行高整齐排布（关闭/保持开启/按下说话 + 麦克风/扬声器开关 + 两组「图标+倒三角+音量滑条」 + 按住说话/状态）
function sqBarH() { return MOBILE_UI ? 124 : 98; }
const SQ_MEMBER_H = 138, SQ_MEMBER_GAP = 10, SQ_BAR_H = 98;
function squadPanelMetrics(m, isHost, selfId) {
  const q = squadQuantumInfo(m);
  const abn = squadAbnormalList(m);
  const kick = !!(isHost && m.id !== selfId);
  const rowH = MOBILE_UI ? 48 : 38;
  const blockH = 74 + rowH * 2 + 8;
  return { h: 12 + blockH + (kick ? 12 + 46 : 10) + 8, abn, q, kick, rowH, blockH };
}
function drawSquadChevron(cx, cy, sz, rot, col, alpha) {
  ctx.save(); ctx.globalAlpha *= alpha; ctx.translate(cx, cy); ctx.rotate(rot);
  ctx.fillStyle = col; ctx.beginPath();
  ctx.moveTo(-sz, -sz * 0.55); ctx.lineTo(sz, -sz * 0.55); ctx.lineTo(0, sz * 0.6); ctx.closePath(); ctx.fill();
  ctx.restore();
}
function drawSquadOffBadge(x, y, kind, pal, sz) {
  // small badge: mic / speaker turned off by that member (placed right after the ID badges: 我 / 房主)
  const s = sz || 28, k = s / 28;
  bevelBox(x, y, s, s, 7 * k, argb(mixColor(pal.panel2, pal.red, 0.30), 0.96), argb(pal.orange, 0.95), 1.5);
  ctx.save(); ctx.translate(x + 14 * k, y + 14 * k); ctx.scale(k, k);
  const col = argb(pal.cream, 0.95);
  if (kind === 'mic') {
    rr(-3.5, -9, 7, 12, 3.5, col);
    arc(0, -1.5, 8, 0.15 * Math.PI, 0.85 * Math.PI, col, 1.8);
    line(0, 7, 0, 9.5, col, 1.8);
  } else {
    ctx.fillStyle = col; ctx.beginPath();
    ctx.moveTo(-9, -3.5); ctx.lineTo(-4.5, -3.5); ctx.lineTo(0.5, -8.5); ctx.lineTo(0.5, 8.5); ctx.lineTo(-4.5, 3.5); ctx.lineTo(-9, 3.5); ctx.closePath(); ctx.fill();
    arc(1, 0, 6.5, -0.28 * Math.PI, 0.28 * Math.PI, col, 1.8);
  }
  line(-9, 9, 9, -9, argb(pal.red, 0.98), 2.4);
  ctx.restore();
}
function drawSquadKickBtn(r, label, pal, kind, pressed) {
  // same look as squadBtn but never registers a hit (the room list registers scroll-aware hits itself)
  const pr = !!pressed;
  let fill, stroke, col, sw = 1.6;
  if (kind === 'danger') { fill = argb(mixColor(pal.red, pal.bg, 0.34), 0.96); stroke = lighten(pal.red, pr ? 0.28 : 0.10); col = argb(pal.cream, 0.97); sw = 1.8; }
  else { fill = argb(pr ? pal.panel2 : pal.panel, 0.95); stroke = argb(pr ? pal.mint : pal.line2, 0.86); col = argb(pal.cream, 0.96); sw = 1.5; }
  bevelBox(r.x, r.y, r.w, r.h, 11, fill, stroke, sw);
  fitTxt(T(label), r.x + r.w / 2, r.y + r.h / 2, Math.min(18, Math.max(13, r.h * 0.44)), 10, col, 'center', true, false, r.w - 14);
}
function drawSquadMemberBar(st, m, r, opt) {
  const pal = opt.pal, selfId = st.selfId, isHost = !!st.isHost, now = opt.now, t = S.lastNow || now;
  const mb = MOBILE_UI;
  const disp = squadDispState(m);
  const isSelf = m.id === selfId;
  const alive = disp === 'downed' || disp === 'critical';
  const pulse = alive ? 0.5 + 0.5 * fxWave(t, 700, 0) : 0;
  const nav = squadIsNav(m);
  const tr = squadFx(st, m, now);
  const abn = opt.met.abn;
  const interrupt = squadInterruptActive(st, m, now);
  const hpv = m.vitals && m.vitals.health !== undefined && m.vitals.health !== null ? Number(m.vitals.health) : null;
  const online = !!m.online;
  const deadTheme = online && (disp === 'dead' || (hpv !== null && isFinite(hpv) && hpv <= 0.0001));
  const abnormal = !deadTheme && online && (abn.length > 0 || interrupt);
  const stateCol = squadStateColor(disp, pal);
  const fa = disp === 'offline' ? 0.55 : (disp === 'stale' ? 0.78 : 1);
  // 17.0.6Beta adjust: 移动端整体放大字号（易读易操作）
  const fsName = mb ? 30 : 24, fsLoc = mb ? 21 : 15.5, fsShip = mb ? 23 : 17;
  const fsPill = mb ? 17.5 : 14, fsBadge = mb ? 14.5 : 12, fsBarLab = mb ? 17.5 : 13, fsBarVal = mb ? 19.5 : 15;
  const offSz = mb ? 32 : 26, bH = mb ? 14 : 12;
  ctx.save(); ctx.globalAlpha *= fa;
  let fill, stroke, accent, sw;
  if (deadTheme) { fill = argb(mixColor(pal.panel, pal.red, 0.44), 0.94); stroke = argb(lighten(pal.red, 0.12), 0.95); accent = lighten(pal.red, 0.3); sw = 2.3; }
  else if (abnormal) { fill = argb(mixColor(pal.panel, pal.yellow, 0.20 + (interrupt ? 0.08 * (0.5 + 0.5 * fxWave(t, 520, 0)) : 0)), 0.92); stroke = argb(pal.yellow, interrupt ? 0.80 + 0.18 * fxWave(t, 520, 0) : 0.88); accent = pal.yellow; sw = interrupt ? 2.2 : 1.9; }
  else { fill = argb(isSelf ? mixColor(pal.panel2, pal.mint, 0.08) : pal.panel, 0.90); stroke = argb(stateCol, disp === 'offline' ? 0.45 : 0.60 + 0.28 * pulse); accent = stateCol; sw = alive ? 2.2 + 0.8 * pulse : 1.5; }
  bevelBox(r.x, r.y, r.w, r.h, 14, fill, stroke, sw);
  rr(r.x + 10, r.y + 14, 6, r.h - 28, 3, argb(accent, 0.95));
  // ---- row 1: name + ID badges (我 / 房主) + mic/speaker-off badges (ordered right of the ID badges), location centered, state pill + chevron right
  const y1 = r.y + (mb ? 38 : 31);
  let nx = r.x + 28;
  const nm = String(m.name || '—');
  const nmW0 = measureT(nm, fsName, true, false);
  const locMax = mb ? Math.min(360, r.w * 0.30) : Math.min(300, r.w * 0.30);
  const nameArea = Math.max(90, Math.min(mb ? 420 : 320, r.x + r.w / 2 - locMax / 2 - 16 - nx));
  const nameW = Math.min(nameArea, nmW0);
  fitTxt(nm, nx, y1 + (mb ? 3 : 0), fsName, 14, argb(deadTheme ? lighten(pal.red, 0.55) : pal.cream, 0.98), 'left', true, false, nameArea);
  nx += nameW + (mb ? 12 : 10);
  if (isSelf) nx += squadBadgeSized(nx, y1 - (mb ? 14 : 11), '我', pal.mint, pal, fsBadge) + 6;
  if (m.role === 'host' || (isHost && isSelf)) nx += squadBadgeSized(nx, y1 - (mb ? 14 : 11), '房主', pal.hot, pal, fsBadge) + 6;
  // ordered audio-off badges: 麦克风 right after ID badges, then 扬声器
  if (m.micOn === false) { drawSquadOffBadge(nx, y1 - offSz / 2, 'mic', pal, offSz); nx += offSz + 6; }
  if (m.speakerOn === false) { drawSquadOffBadge(nx, y1 - offSz / 2, 'spk', pal, offSz); nx += offSz + 6; }
  // location — centered exactly on the bar, on the same row as the ID/name
  const loc = String(m.location || '').trim();
  fitTxt(loc || T('未知位置'), r.x + r.w / 2, y1 + (mb ? 3 : 0), fsLoc, 10, argb(loc ? pal.cream : pal.dim, loc ? 0.78 : 0.62), 'center', true, false, locMax);
  // right cluster: chevron button, state pill
  const chevX = r.x + r.w - 28, chevY = y1 - 1;
  drawSquadChevron(chevX, chevY, mb ? 13 : 11, (opt.an || 0) * Math.PI, argb(lighten(pal.cream, 0.25), 0.82), 0.95);
  const lbl = squadStateLabel(disp);
  const pillCol = deadTheme ? lighten(pal.red, 0.18) : (abnormal ? pal.yellow : stateCol);
  const pillW = measureT(lbl, fsPill, true, false) + (mb ? 30 : 26);
  squadPillSized({ x: r.x + r.w - 52 - pillW, y: y1 - (mb ? 17 : 15), w: pillW, h: mb ? 34 : 30 }, lbl, pillCol, pal, fsPill);
  // ---- row 2: ship line
  const y2 = r.y + (mb ? 82 : 63);
  const shipTxt = squadShipLine(m);
  if (shipTxt) fitTxt(shipTxt, r.x + 28, y2, fsShip, 11, argb(deadTheme ? lighten(pal.red, 0.45) : pal.cream, 0.92), 'left', true, false, r.w - (mb ? 180 : 140));
  else txt(T('未驾驶飞船'), r.x + 28, y2, mb ? 20 : 15, argb(pal.dim, 0.82), 'left', false, false);
  if (m.transport) txt(String(m.transport).toUpperCase(), r.x + r.w - 20, y2, mb ? 13.5 : 10.5, argb(pal.dim, 0.8), 'right', true, true);
  // ---- row 3: hull / shield / hp bars
  const hull = m.ship && m.ship.health !== undefined && m.ship.health !== null ? m.ship.health : null;
  const shd = m.ship && m.ship.shield !== undefined && m.ship.shield !== null ? m.ship.shield : null;
  const vit = hpv;
  const bx0 = r.x + 28, bwAll = r.w - 56, bGap = 20, colW = (bwAll - bGap * 2) / 3, by = r.y + (mb ? 113 : 86);
  const shdCol = nav ? pal.dim : (shd !== null && shd <= 0.05 ? pal.red : (shd !== null && shd <= 0.3 ? pal.orange : pal.sky));
  const cols3 = [[T('船体'), hull, squadFracColor(hull, pal)], [T('护盾'), shd, shdCol], [T('血量'), vit, squadFracColor(vit, pal)]];
  for (let i = 0; i < 3; i++) {
    const x = bx0 + i * (colW + bGap), v = cols3[i][1];
    txt(cols3[i][0], x, by, fsBarLab, argb(pal.dim, 0.95), 'left', true, false);
    txt(squadPct(v), x + colW, by, fsBarVal, argb(cols3[i][2], 0.98), 'right', true, false);
    squadBar(x, by + (mb ? 14 : 11), colW, v, cols3[i][2], pal, bH);
  }
  // ---- short hit flash (whole bar)
  if (tr.flash) {
    const age = now - tr.flash.at, dur = 680;
    if (age >= 0 && age < dur) {
      const k = 1 - age / dur, kk = k * k, fc = tr.flash.col;
      ctx.save();
      bevelPath(r.x, r.y, r.w, r.h, 14);
      ctx.fillStyle = argb(fc, 0.10 + 0.30 * kk); ctx.fill();
      ctx.strokeStyle = argb(fc, 0.35 + 0.65 * k); ctx.lineWidth = 2.2 + 3.4 * k; ctx.stroke();
      ctx.restore();
    } else if (age >= dur) tr.flash = null;
  }
  // ---- heal glow: lit while hp is climbing, fades away once it stops (same green recovery language as the player view)
  if (tr.healUntil > now) {
    const rem = clamp01((tr.healUntil - now) / 600);
    const pul = 0.70 + 0.30 * fxWave(t, 620, 0);
    const gcol = pal.lime;
    ctx.save();
    bevelPath(r.x, r.y, r.w, r.h, 14);
    ctx.fillStyle = argb(gcol, 0.16 * rem * pul); ctx.fill();
    ctx.strokeStyle = argb(gcol, 0.95 * rem * pul); ctx.lineWidth = 3.2; ctx.stroke();
    ctx.restore();
  }
  ctx.restore();
  return { deadTheme, abnormal };
}
function drawSquadMemberPanel(st, m, r, opt) {
  // 17.0.6Beta adjust：二级面板改为左右两块 —— 左「量子跃迁」（约 1/3 宽，竖向两行：跃迁目的地 / 剩余到达时间，
  // 未跃迁显示 NONE）；右「成员状态」（2×2：饥饿值 / 水分值 / 血药浓度 / 辐射值，始终显示，与左块两行对齐）。
  const pal = opt.pal, met = opt.met, mb = MOBILE_UI;
  bevelBox(r.x, r.y + 2, r.w, r.h - 2, 12, argb(mixColor(pal.panel2, pal.bg, 0.42), 0.94), argb(pal.line2, 0.55), 1.3);
  const x0 = r.x + 20, x1 = r.x + r.w - 20, innerW = x1 - x0, gap = 16;
  const leftW = Math.round((innerW - gap) / 3), rightW = innerW - gap - leftW;
  const bx0 = x0, bx1 = bx0 + leftW, rx0 = bx1 + gap, rx1 = x1;
  const by = r.y + 12, bh = met.blockH, rowH = met.rowH;
  const fsTitle = mb ? 19 : 14.5, fsEn = mb ? 11.5 : 9.5, fsLab = mb ? 18.5 : 14, fsVal = mb ? 20.5 : 15.5;
  // sub-block backgrounds (same bevel / line language as the rest of the box)
  bevelBox(bx0, by, leftW, bh, 10, argb(pal.bg, 0.34), argb(pal.line2, 0.42), 1.2);
  bevelBox(rx0, by, rightW, bh, 10, argb(pal.bg, 0.34), argb(pal.line2, 0.42), 1.2);
  const titleY = by + (mb ? 32 : 27);
  // ---- left: 量子跃迁
  const q = met.q || squadQuantumInfo(m);
  rr(bx0 + 12, titleY - (mb ? 17 : 14), 4, mb ? 20 : 16, 2, argb(pal.mint, 0.92));
  const lTitle = T('量子跃迁');
  txt(lTitle, bx0 + 24, titleY, fsTitle, argb(pal.mint, 0.95), 'left', true, false);
  txt('QUANTUM JUMP', bx0 + 24 + measureT(lTitle, fsTitle, true, false) + 8, titleY, fsEn, argb(pal.dim, 0.85), 'left', true, true);
  const qRows = [
    { lab: '跃迁目的地', val: q.active ? (q.dest || '—') : 'NONE', hot: q.active },
    { lab: '剩余到达时间', val: q.active && q.eta !== null ? starEtaWeb(q.eta) : 'NONE', hot: q.active && q.eta !== null }
  ];
  for (let i = 0; i < 2; i++) {
    const top = by + (mb ? 54 : 46) + i * rowH, base = top + rowH * 0.64;
    if (i > 0) line(bx0 + 14, top - 2, bx1 - 14, top - 2, argb(pal.line2, 0.35), 1);
    txt(T(qRows[i].lab), bx0 + 16, base, fsLab, argb(pal.cream, 0.72), 'left', true, false);
    const maxV = Math.max(40, (bx1 - bx0) - 32 - measureT(T(qRows[i].lab), fsLab, true, false) - 12);
    fitTxt(qRows[i].val, bx1 - 16, base, fsVal, 11, argb(qRows[i].hot ? (i === 1 ? lighten(pal.mint, 0.22) : pal.cream) : pal.dim, 0.98), 'right', true, false, maxV);
  }
  // ---- right: 成员状态 2×2
  rr(rx0 + 12, titleY - (mb ? 17 : 14), 4, mb ? 20 : 16, 2, argb(pal.mint, 0.92));
  const rTitle = T('成员状态');
  const anyWarn = met.abn && met.abn.length > 0;
  txt(rTitle, rx0 + 24, titleY, fsTitle, argb(anyWarn ? pal.yellow : pal.mint, 0.95), 'left', true, false);
  txt('MEMBER STATUS', rx0 + 24 + measureT(rTitle, fsTitle, true, false) + 8, titleY, fsEn, argb(pal.dim, 0.85), 'left', true, true);
  const cells = squadVitalCells(m);
  const cellW = (rightW - 24 - 12) / 2;
  for (let i = 0; i < 4; i++) {
    const row = i >> 1, colI = i & 1;
    const cx0 = rx0 + 12 + colI * (cellW + 12);
    const top = by + (mb ? 54 : 46) + row * rowH, base = top + rowH * 0.64;
    if (row > 0 && colI === 0) line(rx0 + 14, top - 2, rx1 - 14, top - 2, argb(pal.line2, 0.35), 1);
    if (colI === 1 && row === 0) line(cx0 - 6, top + 4, cx0 - 6, top + rowH - 4, argb(pal.line2, 0.30), 1);
    const it = cells[i];
    const col = it.txt === '—' ? pal.dim2 : (it.warn ? (it.lvl === 'red' ? pal.red : (it.lvl === 'yellow' ? pal.yellow : pal.orange)) : pal.cream);
    circle(cx0 + 6, base - 5, mb ? 3.8 : 3, argb(col, 0.95));
    txt(T(it.label), cx0 + 16, base, fsLab, argb(it.warn ? lighten(col, 0.15) : pal.cream, it.warn ? 0.96 : 0.80), 'left', true, false);
    txt(it.txt, cx0 + cellW - 12, base, fsVal, argb(it.warn ? lighten(col, 0.22) : col, 0.98), 'right', true, false);
  }
  // ---- host kick (inside the expandable panel)
  if (met.kick) {
    const kw = mb ? 124 : 110, kh = mb ? 42 : 36;
    const kr = { x: x1 - kw, y: r.y + r.h - 10 - kh, w: kw, h: kh };
    const ask = st.kickAsk === m.id;
    drawSquadKickBtn(kr, ask ? '确认踢出？' : '踢出', pal, ask ? 'danger' : 'ghost', S.pressed === 'sq:kick:' + m.id);
  }
}
// ===== 17.0.6Beta v5：小队未连接页（手动创建 / 手动加入）+ 两版远程连接教程 =====
const SQUAD_HOST_STEPS = [
  '填写房间名（可留空），点「创建小队」。',
  '创建后点「复制邀请码」，把邀请码发给队友（微信、QQ 等都可以）。',
  '这条邀请码在本次小队存续期间一直有效：不用重复复制，队友掉线后仍可用同一条重新加入。',
  '保持星盒与桥接运行并留在小队页，队友加入后会自动出现在成员列表。',
  '同 Wi‑Fi 的队友自动走局域网；异网自动打洞，打洞失败自动改走中继。结束后点「解散小队」，邀请码随即失效。'
];
const SQUAD_MEMBER_STEPS = [
  '向房主要这条邀请码（一整串 SBX1- 开头的字符）。',
  '把邀请码粘贴到「邀请码」栏（整段聊天文字直接粘贴也可以）。',
  '点「加入小队」并等待 2–20 秒：同 Wi‑Fi 秒连；异网自动打洞，失败自动改走中继。',
  '成功后即可看到队友；掉线或重进时粘贴同一条邀请码，再点「加入小队」即可。',
  '如果连不上：确认双方都运行新版星盒与桥接、房主留在小队页；仍失败请让房主配置中继后再试。'
];
const SQUAD_INVITE_LABEL = '邀请码（房主发来的 SBX1- 开头的一整串字符）';
const SQUAD_INVITE_PH = '把房主发来的邀请码粘贴到这里';
const SQUAD_INVITE_HINT = '只需粘贴邀请码再点「加入小队」，其他都不用填';
const SQUAD_LAN_LABEL = '同一 Wi‑Fi 直连（可选，异网不用填）';
const SQUAD_HOST_SUB = '填写房间名并创建小队，然后把邀请码发给队友';
const SQUAD_MEMBER_SUB = '拿到房主的邀请码，粘贴到「邀请码」栏再点「加入小队」';
function squadWrapLines(text, size, bold, maxW) {
  const s = String(T(text) == null ? '' : T(text));
  const out = []; let ln = '';
  for (const ch of s) {
    if (ch === '\n') { out.push(ln); ln = ''; continue; }
    if (ln && measureT(ln + ch, size, bold, false) > maxW) { out.push(ln); ln = ''; }
    ln += ch;
  }
  if (ln) out.push(ln);
  return out.length ? out : [''];
}
function squadNumW(fs) { return measureT('00. ', fs, true, false) + 4; }
function squadStepsH(steps, fs, lineH, gap, w) {
  const numW = squadNumW(fs);
  let h = 0;
  for (let i = 0; i < steps.length; i++) h += squadWrapLines(steps[i], fs, false, w - 18 - numW).length * lineH + gap;
  return h;
}
function squadTutWeb(x, y, w, title, steps, pal, fsH, fs, lineH, gap) {
  const numW = squadNumW(fs), oneLine = fsH + 10;
  const total = oneLine + 10 + squadStepsH(steps, fs, lineH, gap, w) + 8;
  rr(x, y, w, total, 12, argb(pal.bg, 0.42), argb(pal.line2, 0.45), 1.2);
  rr(x + 14, y + 13, 6, fsH - 4, 3, argb(pal.mint, 0.92));
  txt(T(title), x + 30, y + 12 + fsH / 2 - 1, fsH, argb(lighten(pal.mint, 0.22), 0.99), 'left', true, false);
  line(x + 16, y + oneLine - 4, x + w - 16, y + oneLine - 4, argb(pal.line2, 0.35), 1);
  let yy = y + oneLine + 18;
  for (let i = 0; i < steps.length; i++) {
    txt((i + 1) + '.', x + 18, yy, fs, argb(pal.mint, 0.96), 'left', true, false);
    const lines = squadWrapLines(steps[i], fs, false, w - 18 - numW);
    for (let k = 0; k < lines.length; k++) { txt(lines[k], x + 18 + numW, yy, fs, argb(pal.cream, 0.92), 'left', false, false); yy += lineH; }
    yy += gap;
  }
  return y + total;
}
function squadTutTotalH(steps, fsH, fs, lineH, gap, w) { return (fsH + 10) + 10 + squadStepsH(steps, fs, lineH, gap, w) + 8; }
// 17.0.6Beta v5: 移动端小队未连接页 —— 上下两板块（创建在上 / 加入在下）、可上下滑动、整体放大字号；
// 每个板块空白处写完整远程连接教程（如果您是房主 / 如果您是成员）；加入板块以「邀请码」栏为唯一醒目的必填项。
function drawSquadFormMobileWeb(t, st, pal, W, DH) {
  const M = 16, x0 = M + 10, x1 = W - M - 10, y0 = 96, y1 = DH - M - 10, vh = y1 - y0, cw = x1 - x0, gap = 22, padX = 28;
  const fsTitle = 36, fsEn = 14, fsSub = 20, fsLabel = 27, fsField = 27, fsPh = 24, fsSmall = 22, fsErr = 23;
  const fieldH = 78, btnH = 92, inW = cw - padX * 2;
  const tutFsH = 30, tutFs = 23, tutLineH = 33, tutGap = 12, tutW = inW - 20;
  // ---- layout pass (scroll height)
  const hostTutTop = 404;
  const cH = hostTutTop + squadTutTotalH(SQUAD_HOST_STEPS, tutFsH, tutFs, tutLineH, tutGap, tutW) + 24;
  const jTitleLines = squadWrapLines(SQUAD_MEMBER_SUB, fsSub, false, inW);
  const jLabelLines = squadWrapLines(SQUAD_INVITE_LABEL, 25, true, inW);
  const jHintLines = squadWrapLines(SQUAD_INVITE_HINT, 21, false, inW);
  const jErrLines = (st.errorMsg && st.errorFor === 'join') ? squadWrapLines(st.errorMsg, fsErr, true, inW) : [];
  let yy = 150;
  const jLabelTop = yy; yy += jLabelLines.length * 32 + 10;
  const jFieldTop = yy; yy += 86 + 12;
  const jHintTop = yy; yy += jHintLines.length * 29 + 6;
  const jBtnTop = yy; yy += 96 + 14;
  const jErrTop = yy; if (jErrLines.length) yy += jErrLines.length * 31 + 8;
  const jLanLabelTop = yy + 4; yy += 30;
  const jLanTop = yy; yy += 66 + 18;
  const jTutTop = yy + 4;
  const jH = jTutTop + squadTutTotalH(SQUAD_MEMBER_STEPS, tutFsH, tutFs, tutLineH, tutGap, tutW) + 24;
  const total = cH + gap + jH + 8;
  // smooth scroll (drag / wheel)
  if (st.formScroll === undefined) st.formScroll = 0;
  if (st.formScrollTarget === undefined) st.formScrollTarget = 0;
  st.formScrollMax = Math.max(0, total - vh);
  st.formScrollTarget = clamp(st.formScrollTarget, 0, st.formScrollMax);
  const now = Date.now(), dt = Math.min(0.05, Math.max(0.001, (now - (st.formLast || now)) / 1000)); st.formLast = now;
  st.formScroll = clamp(st.formScroll + (st.formScrollTarget - st.formScroll) * (1 - Math.exp(-dt * 22)), 0, st.formScrollMax);
  if (Math.abs(st.formScroll - st.formScrollTarget) < 0.3) st.formScroll = st.formScrollTarget;
  const sc = st.formScroll;
  st.rects = {};
  const prevHitDy = S.hitDy || 0;
  S.hitDy = -sc;
  const hitStart = S.hits.length;
  ctx.save(); ctx.beginPath(); ctx.rect(x0 - 4, y0 - 6, cw + 8, vh + 12); ctx.clip();
  ctx.save(); ctx.translate(0, -sc);
  const setRect = (key, r) => { const sy = r.y - sc; st.rects[key] = (sy + r.h > y0 + 2 && sy < y1 - 2) ? { x: r.x, y: sy, w: r.w, h: r.h, fs: fsField, pad: 18 } : null; };
  const card = (px, py, pw, ph, cn, en, sub, subColor) => {
    bevelBox(px, py, pw, ph, 18, argb(pal.panel, 0.88), argb(pal.line2, 0.58), 1.6);
    rr(px + 26, py + 30, 7, 42, 3.5, argb(pal.mint, 0.9));
    const tw = measureT(T(cn), fsTitle, true, false);
    txt(T(cn), px + 46, py + 64, fsTitle, argb(pal.cream, 0.98), 'left', true, false);
    txt(en, px + 46 + tw + 14, py + 62, fsEn, argb(pal.dim, 0.9), 'left', true, true);
    fitTxt(T(sub), px + padX, py + 106, fsSub, 15, argb(subColor || pal.dim, 0.96), 'left', false, false, pw - padX * 2);
  };
  // ---- top card: create (manual)
  {
    const px = x0, py = y0, pw = cw;
    card(px, py, pw, cH, '创建小队', 'CREATE SQUAD', st.busy === 'create' ? '正在创建小队…' : SQUAD_HOST_SUB);
    txt(T('房间名'), px + padX, py + 168, fsLabel, argb(pal.mint, 0.96), 'left', true, false);
    const fr = { x: px + padX, y: py + 186, w: pw - padX * 2, h: fieldH };
    squadField(null, fr, '可留空，默认自动起名', st.form.room, 'room', pal, fsField, fsPh, 18); setRect('room', fr);
    const cr = { x: px + padX, y: py + 290, w: pw - padX * 2, h: btnH };
    squadBtn(cr, st.busy === 'create' ? '创建中…' : '创建小队', 'CREATE SQUAD', 'sq:create', pal, 'primary', S.pressed === 'sq:create');
    squadTutWeb(px + padX - 4, py + hostTutTop, tutW + 8, '如果您是房主', SQUAD_HOST_STEPS, pal, tutFsH, tutFs, tutLineH, tutGap);
  }
  // ---- bottom card: join (manual, invite-code first)
  {
    const px = x0, py = y0 + cH + gap, pw = cw;
    card(px, py, pw, jH, '加入小队', 'JOIN SQUAD', st.busy === 'join' ? '正在连接房主的小队…' : SQUAD_MEMBER_SUB);
    for (let i = 0; i < jLabelLines.length; i++) txt(jLabelLines[i], px + padX, py + jLabelTop + 12 + i * 32, 25, argb(lighten(pal.mint, 0.2), 0.99), 'left', true, false);
    const ir = { x: px + padX, y: py + jFieldTop, w: pw - padX * 2, h: 86 };
    squadField(null, ir, SQUAD_INVITE_PH, st.form.invite, 'invite', pal, fsField, fsPh, 18, true); setRect('invite', ir);
    for (let i = 0; i < jHintLines.length; i++) txt(jHintLines[i], px + padX, py + jHintTop + 14 + i * 29, 21, argb(pal.dim, 0.96), 'left', false, false);
    const jr = { x: px + padX, y: py + jBtnTop, w: pw - padX * 2, h: 96 };
    squadBtn(jr, st.busy === 'join' ? '加入中…' : '加入小队', 'JOIN SQUAD', 'sq:join', pal, 'primary', S.pressed === 'sq:join');
    for (let i = 0; i < jErrLines.length; i++) txt(jErrLines[i], px + padX, py + jErrTop + 14 + i * 31, fsErr, argb(pal.red, 0.98), 'left', true, false);
    // optional LAN direct fields (secondary, small)
    txt(T(SQUAD_LAN_LABEL), px + padX, py + jLanLabelTop + 12, 21, argb(pal.dim, 0.94), 'left', true, false);
    const halfW = (pw - padX * 2 - 14) / 2;
    const hr = { x: px + padX, y: py + jLanTop, w: halfW, h: 66 };
    squadField(null, hr, '如 192.168.1.20:8787', st.form.host, 'host', pal, 23, 20, 16); setRect('host', hr);
    const kr = { x: px + padX + halfW + 14, y: py + jLanTop, w: halfW, h: 66 };
    squadField(null, kr, '6 位小队码', st.form.code, 'code', pal, 23, 20, 16); setRect('code', kr);
    squadTutWeb(px + padX - 4, py + jTutTop, tutW + 8, '如果您是成员', SQUAD_MEMBER_STEPS, pal, tutFsH, tutFs, tutLineH, tutGap);
  }
  ctx.restore();
  ctx.restore();
  S.hitDy = prevHitDy;
  for (let i = hitStart; i < S.hits.length; i++) {
    const h = S.hits[i];
    if (h.t < y0 - 4) h.t = y0 - 4;
    if (h.b > y1 + 4) h.b = y1 + 4;
    if (h.b <= h.t) S.hits.splice(i--, 1);
  }
  // slim scroll indicator on the right edge
  if (st.formScrollMax > 1.5) {
    const railX = W - M + 2, railY = y0 + 4, railH = vh - 8;
    rr(railX, railY, 4, railH, 2, argb(pal.line2, 0.35));
    const th = Math.max(46, railH * vh / total);
    const ty = railY + (railH - th) * clamp(sc / st.formScrollMax, 0, 1);
    rr(railX, ty, 4, th, 2, argb(pal.mint, 0.80));
  }
  // a focused input scrolled out of view should not keep an invisible native caret
  try {
    const ae = document.activeElement;
    if (ae && ae.id && ae.id.indexOf('sq_') === 0) { const f = ae.id.slice(3); if (!st.rects[f]) ae.blur(); }
  } catch (_) {}
}
function drawSquadFormWeb(t, st, pal, W, DH) {
  if (MOBILE_UI) { drawSquadFormMobileWeb(t, st, pal, W, DH); return; }
  const M = 16, x0 = M + 10, x1 = W - M - 10, y0 = 96, y1 = DH - M - 10, gap = 18;
  const pw = (x1 - x0 - gap) / 2, ph = y1 - y0, padX = 26, inW = pw - padX * 2;
  st.rects = {};
  // tutorial metrics shared by both cards
  const tutFsH = 21, tutFs = 14.5, tutLineH = 21, tutGap = 7, tutW = inW;
  // ---- left: create (host)
  {
    const px = x0, py = y0;
    bevelBox(px, py, pw, ph, 16, argb(pal.panel, 0.86), argb(pal.line2, 0.58), 1.5);
    rr(px + 24, py + 30, 6, 34, 3, argb(pal.mint, 0.9));
    txt(T('创建小队'), px + 40, py + 46, 27, argb(pal.cream, 0.98), 'left', true, false);
    txt('CREATE SQUAD', px + 40 + measureT(T('创建小队'), 27, true, false) + 14, py + 48, 11.5, argb(pal.dim, 0.9), 'left', true, true);
    fitTxt(T(st.busy === 'create' ? '正在创建小队…' : SQUAD_HOST_SUB), px + padX, py + 86, 14.5, 11, argb(st.busy === 'create' ? pal.mint : pal.dim, 0.95), 'left', false, false, inW);
    txt(T('房间名'), px + padX, py + 126, 16, argb(pal.mint, 0.95), 'left', true, false);
    const fr = { x: px + padX, y: py + 140, w: inW, h: 56 };
    st.rects.room = fr; squadField(null, fr, '可留空，默认自动起名', st.form.room, 'room', pal);
    const cr = { x: px + padX, y: py + 208, w: inW, h: 66 };
    squadBtn(cr, st.busy === 'create' ? '创建中…' : '创建小队', 'CREATE SQUAD', 'sq:create', pal, 'primary', S.pressed === 'sq:create');
    if (st.errorMsg && st.errorFor === 'create') {
      const el = squadWrapLines(st.errorMsg, 14.5, true, inW); // max 1-2 lines reserved under button
      for (let i = 0; i < Math.min(2, el.length); i++) txt(el[i], px + padX, py + 286 + i * 20, 14.5, argb(pal.red, 0.98), 'left', true, false);
    }
    squadTutWeb(px + padX - 6, py + 310, tutW + 12, '如果您是房主', SQUAD_HOST_STEPS, pal, tutFsH, tutFs, tutLineH, tutGap);
    fitTxt(T('任何远程消息都不会触发游戏按键或自动化操作'), px + padX, py + ph - 22, 13.5, 10, argb(pal.dim, 0.9), 'left', false, false, inW);
  }
  // ---- right: join (member, invite-code first)
  {
    const px = x0 + pw + gap, py = y0;
    bevelBox(px, py, pw, ph, 16, argb(pal.panel, 0.86), argb(pal.line2, 0.58), 1.5);
    rr(px + 24, py + 30, 6, 34, 3, argb(pal.mint, 0.9));
    txt(T('加入小队'), px + 40, py + 46, 27, argb(pal.cream, 0.98), 'left', true, false);
    txt('JOIN SQUAD', px + 40 + measureT(T('加入小队'), 27, true, false) + 14, py + 48, 11.5, argb(pal.dim, 0.9), 'left', true, true);
    fitTxt(T(st.busy === 'join' ? '正在连接房主的小队…' : SQUAD_MEMBER_SUB), px + padX, py + 86, 14.5, 11, argb(st.busy === 'join' ? pal.mint : pal.dim, 0.95), 'left', false, false, inW);
    // prominent invite-code label
    const lab = squadWrapLines(SQUAD_INVITE_LABEL, 17, true, inW);
    const labTop = py + 106;
    for (let i = 0; i < lab.length; i++) txt(lab[i], px + padX, labTop + 12 + i * 24, 17, argb(lighten(pal.mint, 0.2), 0.99), 'left', true, false);
    const fTop = labTop + lab.length * 24 + 4;
    const ir = { x: px + padX, y: fTop, w: inW, h: 64 };
    st.rects.invite = ir; squadField(null, ir, SQUAD_INVITE_PH, st.form.invite, 'invite', pal, 20, 17.5, 18, true);
    const hintY = fTop + 64 + 20;
    fitTxt(T(SQUAD_INVITE_HINT), px + padX, hintY, 14, 10.5, argb(pal.dim, 0.96), 'left', false, false, inW);
    const jr = { x: px + padX, y: hintY + 16, w: inW, h: 66 };
    squadBtn(jr, st.busy === 'join' ? '加入中…' : '加入小队', 'JOIN SQUAD', 'sq:join', pal, 'primary', S.pressed === 'sq:join');
    let cy = jr.y + 66 + 8;
    if (st.errorMsg && st.errorFor === 'join') {
      const el = squadWrapLines(st.errorMsg, 14.5, true, inW);
      for (let i = 0; i < Math.min(2, el.length); i++) txt(el[i], px + padX, cy + 12 + i * 20, 14.5, argb(pal.red, 0.98), 'left', true, false);
      cy += Math.min(2, el.length) * 20 + 4;
    }
    // optional LAN direct fields
    fitTxt(T(SQUAD_LAN_LABEL), px + padX, cy + 12, 14, 10, argb(pal.dim, 0.94), 'left', true, false, inW);
    const ly = cy + 26, halfW = (inW - 12) / 2;
    const hr = { x: px + padX, y: ly, w: halfW, h: 46 };
    st.rects.host = hr; squadField(null, hr, '如 192.168.1.20:8787', st.form.host, 'host', pal, 16, 14, 14);
    const kr = { x: px + padX + halfW + 12, y: ly, w: halfW, h: 46 };
    st.rects.code = kr; squadField(null, kr, '6 位小队码', st.form.code, 'code', pal, 16, 14, 14);
    squadTutWeb(px + padX - 6, ly + 46 + 20, tutW + 12, '如果您是成员', SQUAD_MEMBER_STEPS, pal, tutFsH, tutFs, tutLineH, tutGap);
  }
}
function drawSquadSlider(st, r, key, label, value, pal) {
  const mb = MOBILE_UI;
  const labelFs = mb ? 19 : 13.5, valFs = mb ? 20 : 14, ty = r.y + (mb ? 34 : 25), th = mb ? 17 : 13, f = clamp01(value / 200);
  st.sliderRects[key] = r;
  fitTxt(label, r.x, r.y + (mb ? 14 : 9), labelFs, 9.5, argb(pal.dim, 0.95), 'left', true, false, r.w - (mb ? 80 : 54));
  txt(Math.round(value) + '%', r.x + r.w, r.y + (mb ? 14 : 9), valFs, argb(pal.mint, 0.96), 'right', true, false);
  rr(r.x, ty, r.w, th, th / 2, argb(pal.bg, 0.88), argb(pal.line2, 0.5), 1.1);
  if (f > 0.01) rr(r.x + 1.5, ty + 1.5, Math.max(th - 3, (r.w - 3) * f), th - 3, (th - 3) / 2, argb(pal.mint, 0.92));
  circle(r.x + 3 + (r.w - 6) * f, ty + th / 2, mb ? 10.5 : 8, argb(lighten(pal.mint, 0.3), 0.98), argb(pal.cream, 0.92), 1.5);
  addHit(key, { x: r.x - 10, y: r.y - 24, w: r.w + 20, h: r.h + 48 });
}
function drawSquadRoomWeb(t, st, pal, W, DH) {
  const M = 16, x0 = M + 10, x1 = W - M - 10, now = Date.now();
  const room = st.room, members = Array.isArray(room.members) ? room.members : [];
  const isHost = st.role === 'host';
  st.isHost = isHost;
  st.rects = {};
  const dt = Math.min(0.05, Math.max(0.001, (now - (st.lastDraw || now)) / 1000)); st.lastDraw = now;
  // ---- strip: room name + host buttons + local voice-alert toggle (17.0.6Beta: 移动端整体放大)
  const mb = MOBILE_UI;
  const strip = { x: x0, y: 92, w: x1 - x0, h: mb ? 76 : 62 };
  bevelBox(strip.x, strip.y, strip.w, strip.h, 14, argb(pal.panel, 0.88), argb(pal.line2, 0.60), 1.5);
  rr(strip.x + 14, strip.y + 12, 5, strip.h - 24, 2.5, argb(pal.mint, 0.9));
  const bh = mb ? 52 : 40, by = strip.y + (strip.h - bh) / 2;
  const btns = [];
  btns.push({ key: 'sq:leave', label: T(isHost ? '解散小队' : '离开小队'), w: mb ? 168 : 124, kind: 'danger' });
  if (isHost) {
    btns.push({ key: 'sq:invite', label: T('复制邀请码'), w: mb ? 178 : 132, kind: 'ghost' });
    btns.push({ key: 'sq:rotate', label: T('重新生成'), w: mb ? 158 : 118, kind: 'ghost' });
  }
  btns.push({ key: 'sq:alerts', label: T('语音告警') + ' ' + T(st.voiceAlerts ? '开' : '关'), w: mb ? 180 : 128, kind: st.voiceAlerts ? 'toggle-on' : 'ghost' });
  let bxx = strip.x + strip.w - 12;
  for (let i = btns.length - 1; i >= 0; i--) {
    bxx -= btns[i].w;
    squadBtn({ x: bxx, y: by, w: btns[i].w, h: bh }, btns[i].label, '', btns[i].key, pal, btns[i].kind, S.pressed === btns[i].key);
    bxx -= mb ? 10 : 8;
  }
  const textMax = Math.max(120, bxx - (strip.x + 24));
  fitTxt(String(room.roomName || T('小队')), strip.x + 24, strip.y + (mb ? 30 : 22), mb ? 29 : 23, 14, argb(pal.cream, 0.98), 'left', true, false, textMax);
  const roleLbl = isHost ? T('房主') : T('队员');
  const trLbl = { lan: T('局域网'), p2p: T('直连'), relay: T('中继'), local: T('本机') }[st.transport] || T('本机');
  const capTxt = room.maxMembers > 0 ? ('/' + room.maxMembers) : '';
  let sub = String(room.roomId || st.code || '') + '  ·  ' + T('小队码') + ' ' + (st.code || '------') + '  ·  ' + roleLbl + '  ·  ' + trLbl + '  ·  ' + members.length + capTxt;
  fitTxt(sub, strip.x + 24, strip.y + (mb ? 56 : 45), mb ? 17 : 12.5, 10, argb(pal.dim, 0.95), 'left', true, false, textMax);
  // ---- single-column scrollable member list (collapsible bars + sliding second-level panel)
  const barH = sqBarH(), hm = sqMemberH();
  const listX = x0, listW = x1 - x0, cy0 = strip.y + strip.h + 8, cy1 = DH - M - 10 - barH - 12, listH = Math.max(80, cy1 - cy0);
  if (!st.expanded) st.expanded = {};
  if (!st.expAnim) st.expAnim = {};
  if (!st.track) st.track = {};
  if (st.scroll === undefined) st.scroll = 0;
  if (st.scrollTarget === undefined) st.scrollTarget = 0;
  if (typeof st.bgAnim !== 'number') st.bgAnim = 1;
  const items = []; let total = 0;
  for (let i = 0; i < members.length; i++) {
    const m = members[i]; if (!m) continue;
    const id = String(m.id || ('i' + i));
    const met = squadPanelMetrics(m, isHost, st.selfId);
    const want = st.expanded[id] ? 1 : 0;
    let an = st.expAnim[id] === undefined ? want : st.expAnim[id];
    an += (want - an) * (1 - Math.exp(-dt * 15));
    if (Math.abs(want - an) < 0.002) an = want;
    st.expAnim[id] = an;
    items.push({ m: m, id: id, met: met, an: an, y: total, hBase: hm, hPanel: met.h });
    total += hm + met.h * an + (mb ? 12 : SQ_MEMBER_GAP);
  }
  if (members.length <= 1) total += 52;
  const maxScroll = Math.max(0, total - listH + 8);
  st.scrollMax = maxScroll;
  st.scrollTarget = clamp(st.scrollTarget, 0, maxScroll);
  st.scroll = clamp(st.scroll + (st.scrollTarget - st.scroll) * (1 - Math.exp(-dt * 22)), 0, maxScroll);
  if (Math.abs(st.scroll - st.scrollTarget) < 0.3) st.scroll = st.scrollTarget;
  ctx.save(); ctx.beginPath(); ctx.rect(listX, cy0, listW, listH); ctx.clip();
  const prevHitDy = S.hitDy || 0;
  S.hitDy = -(st.scroll || 0);
  const hitStart = S.hits.length;
  ctx.save(); ctx.translate(0, -(st.scroll || 0));
  for (let i = 0; i < items.length; i++) {
    const it = items[i];
    const r = { x: listX, y: cy0 + it.y, w: listW, h: it.hBase };
    drawSquadMemberBar(st, it.m, r, { pal: pal, now: now, met: it.met, an: it.an });
    addHit('sq:mem:' + it.id, r);
    if (it.an > 0.01) {
      const pr = { x: listX, y: r.y + it.hBase - 2, w: listW, h: it.hPanel + 2 };
      ctx.save(); ctx.beginPath(); ctx.rect(pr.x, pr.y, pr.w, pr.h * it.an); ctx.clip();
      drawSquadMemberPanel(st, it.m, pr, { pal: pal, now: now, met: it.met, an: it.an });
      ctx.restore();
      if (it.an > 0.5 && it.met.kick) {
        const kw = mb ? 124 : 110, kh = mb ? 44 : 36;
        addHit('sq:kick:' + it.id, { x: listX + listW - 20 - kw, y: r.y + it.hBase + it.hPanel - 10 - kh, w: kw, h: kh });
      }
    }
  }
  if (members.length <= 1) {
    const yHint = cy0 + total - 30;
    fitTxt(T(isHost ? '还没有队友，把邀请码发给朋友加入' : '等待队友加入…'), listX + listW / 2, yHint, mb ? 23 : 17, 12, argb(pal.dim, 0.95), 'center', true, false, listW - 80);
  }
  ctx.restore();
  S.hitDy = prevHitDy;
  for (let i = hitStart; i < S.hits.length; i++) {
    const h = S.hits[i];
    if (h.t < cy0) h.t = cy0;
    if (h.b > cy1) h.b = cy1;
  }
  ctx.restore();
  // slim scroll indicator
  if (maxScroll > 1) {
    const railX = x1 - 5;
    rr(railX, cy0 + 4, 3, listH - 8, 1.5, argb(pal.line2, 0.35));
    const th = Math.max(34, (listH - 8) * listH / Math.max(1, total));
    const ty = cy0 + 4 + ((listH - 8) - th) * clamp(st.scroll / maxScroll, 0, 1);
    rr(railX, ty, 3, th, 1.5, argb(pal.mint, 0.78));
  }
  // ---- bottom bar（v4）：去除左侧水印「SQUAD RADIO」与文字堆叠 —— 通讯组件以一行高整齐排布；提示改为底栏上方浮动气泡
  const bar = { x: x0, y: DH - M - 10 - barH, w: x1 - x0, h: barH };
  bevelBox(bar.x, bar.y, bar.w, bar.h, 16, argb(pal.panel, 0.88), argb(pal.line2, 0.60), 1.5);
  const radio = st.radio || squadRadioDefaults();
  const mode = radio.mode;
  ctx.save(); bevelPath(bar.x, bar.y, bar.w, bar.h, 16); ctx.clip();
  const barPad = 14;
  const rowH = mb ? 56 : 46;
  const rowY = bar.y + (bar.h - rowH) / 2;
  const segW = mb ? 136 : 124, segGap = 6;
  const togW = mb ? 156 : 142, togGap = 6;
  const pttW = mb ? 240 : 208;
  const gapA = 12;
  const innerW = bar.w - barPad * 2;
  const volW = Math.max(200, Math.floor((innerW - segW * 3 - segGap * 2 - gapA - togW * 2 - togGap - gapA * 3 - pttW) / 2));
  let bx = bar.x + barPad;
  const offR = { x: bx, y: rowY, w: segW, h: rowH }; bx += segW + segGap;
  const voxR = { x: bx, y: rowY, w: segW, h: rowH }; bx += segW + segGap;
  const pttModeR = { x: bx, y: rowY, w: segW, h: rowH }; bx += segW + gapA;
  const micR = { x: bx, y: rowY, w: togW, h: rowH }; bx += togW + togGap;
  const spkR = { x: bx, y: rowY, w: togW, h: rowH }; bx += togW + gapA;
  const micVolR = { x: bx, y: rowY, w: volW, h: rowH }; bx += volW + gapA;
  const spkVolR = { x: bx, y: rowY, w: volW, h: rowH };
  const pttR = { x: bar.x + bar.w - barPad - pttW, y: rowY, w: pttW, h: rowH };
  squadBtn(offR, T('关闭'), '', 'sq:radio:off', pal, 'ghost', S.pressed === 'sq:radio:off');
  squadBtn(voxR, T('保持开启'), '', 'sq:radio:vox', pal, mode === 'vox' ? 'toggle-on' : 'ghost', S.pressed === 'sq:radio:vox');
  squadBtn(pttModeR, T('按下说话'), '', 'sq:radio:ptt', pal, mode === 'ptt' ? 'toggle-on' : 'ghost', S.pressed === 'sq:radio:ptt');
  squadBtn(micR, T('麦克风') + ' ' + T(radio.micOn ? '开' : '关'), '', 'sq:radio:mic', pal, radio.micOn ? 'toggle-on' : 'ghost', S.pressed === 'sq:radio:mic');
  squadBtn(spkR, T('扬声器') + ' ' + T(radio.speakerOn ? '开' : '关'), '', 'sq:radio:spk', pal, radio.speakerOn ? 'toggle-on' : 'ghost', S.pressed === 'sq:radio:spk');
  st.sliderRects = st.sliderRects || {};
  st.volRects = { mic: micVolR, spk: spkVolR };
  drawSquadVolBlock(st, micVolR, 'mic', T('麦克风音量'), radio.micVolume, pal, radio.micDeviceName || '', radio.micDevice || '');
  drawSquadVolBlock(st, spkVolR, 'spk', T('接收音量'), radio.speakerVolume, pal, radio.speakerDeviceName || '', radio.speakerDevice || '');
  if (mode === 'ptt') {
    const down = !!st.pttVoxDown || !!radio.transmitting;
    const pul = fxWave(t, 800, 0);
    if (down) {
      bevelBox(pttR.x - 3, pttR.y - 3, pttR.w + 6, pttR.h + 6, 18, null, argb(pal.mint, 0.30 + 0.40 * pul), 3.4);
      bevelBox(pttR.x, pttR.y, pttR.w, pttR.h, 15, argb(lighten(pal.mint, 0.22), 0.97), argb(lighten(pal.mint, 0.4), 1), 2.2);
      circle(pttR.x + 30, pttR.y + pttR.h / 2, 7 + 2.5 * pul, argb(mixColor(pal.red, pal.bg, 0.25), 0.95));
      fitTxt(T('正在发射…'), pttR.x + pttR.w / 2 + 12, pttR.y + pttR.h / 2, mb ? 24 : 20, 13, inkCss(0.96), 'center', true, false, pttR.w - 62);
    } else {
      bevelBox(pttR.x, pttR.y, pttR.w, pttR.h, 15, argb(mixColor(pal.panel2, pal.mint, 0.18), 0.96), argb(pal.mint, 0.9), 1.8);
      const mx = pttR.x + 30, my = pttR.y + pttR.h / 2;
      rr(mx - 5, my - 12, 10, 16, 5, argb(pal.mint, 0.95));
      arc(mx, my - 2, 10, 0.15 * Math.PI, 0.85 * Math.PI, argb(pal.mint, 0.9), 2.0);
      line(mx, my + 8, mx, my + 13, argb(pal.mint, 0.9), 2.0); line(mx - 6, my + 13, mx + 6, my + 13, argb(pal.mint, 0.9), 2.0);
      fitTxt(T('按住说话'), pttR.x + pttR.w / 2 + 12, pttR.y + pttR.h / 2, mb ? 24 : 20, 13, argb(pal.cream, 0.98), 'center', true, false, pttR.w - 62);
    }
    addHit('sq:radio:pttv', pttR);
  } else {
    const okVox = mode === 'vox';
    let lbl, col;
    if (radio.available === false) { lbl = T('音频不可用'); col = pal.red; }
    else if (okVox) { lbl = T('保持开启中'); col = pal.mint; }
    else { lbl = T('对讲机未开启'); col = pal.dim; }
    bevelBox(pttR.x, pttR.y, pttR.w, pttR.h, 15, argb(pal.bg, 0.55), argb(col, mode === 'off' ? 0.45 : 0.8), 1.5);
    const pul = okVox ? 0.55 + 0.45 * fxWave(t, 900, 0) : 0.6;
    circle(pttR.x + 26, pttR.y + pttR.h / 2, 5.5, argb(col, pul));
    if (okVox && radio.transmitting) {
      for (let i = 0; i < 5; i++) {
        const bh = 6 + 16 * Math.abs(Math.sin((t / 240) + i * 0.8));
        rr(pttR.x + pttR.w - 66 + i * 10, pttR.y + pttR.h / 2 + 12 - bh, 6, bh, 2, argb(pal.mint, 0.9));
      }
    }
    fitTxt(lbl, pttR.x + 38, pttR.y + pttR.h / 2, mb ? 23 : 19, 12, argb(lighten(col, 0.25), 0.96), 'left', true, false, pttR.w - 84);
  }
  ctx.restore();
  // 提示气泡：浮动在底栏正上方居中（不再占用左侧文字区）
  const pt = st.toast;
  if (pt && pt.text && now - (pt.at || 0) < 4200) {
    const tc = squadToastColor(pt.type, pal);
    const fsT = mb ? 22 : 18;
    const tw2 = Math.min(bar.w - 80, Math.max(160, measureT(String(pt.text), fsT, true, false) + 76));
    const th2 = mb ? 52 : 44;
    const tx2 = bar.x + (bar.w - tw2) / 2, ty2 = bar.y - 10 - th2;
    const k2 = clamp01((now - pt.at) / 160);
    ctx.save(); ctx.globalAlpha *= k2;
    bevelBox(tx2, ty2, tw2, th2, th2 / 2, argb(mixColor(pal.panel, pal.bg, 0.25), 0.97), argb(tc, 0.9), 1.8);
    circle(tx2 + 26, ty2 + th2 / 2, mb ? 6.5 : 5.5, argb(tc, 0.95));
    fitTxt(String(pt.text), tx2 + 42, ty2 + th2 / 2, fsT, 11, argb(lighten(tc, 0.30), 0.98), 'left', true, false, tw2 - 58);
    ctx.restore();
  }
  drawSquadDevMenu(st, pal, bar, W, DH, now, t);
}
// v4：音量区 = 图案标志（上方带可点击倒三角 ▼）+ 设备名小字 + 数值 + 滑条，自成一个整齐的单行块
function drawSquadVolBlock(st, r, kind, label, value, pal, devName, devId) {
  const mb = MOBILE_UI, mic = kind === 'mic';
  const col = mic ? pal.mint : pal.lime;
  const open = st.devMenu === kind;
  const iw = mb ? 50 : 44;
  const iconR = { x: r.x, y: r.y, w: iw, h: r.h };
  bevelBox(iconR.x, iconR.y, iconR.w, iconR.h, 11, argb(open ? mixColor(pal.panel2, col, 0.24) : pal.bg, 0.55), argb(col, open ? 0.95 : 0.55), open ? 1.8 : 1.2);
  const icx = iconR.x + iconR.w / 2;
  // 倒三角（位于图案标志正上方）
  const triY = iconR.y + (mb ? 12 : 9), triS = mb ? 8 : 6.5;
  ctx.fillStyle = argb(open ? lighten(col, 0.3) : col, 0.96);
  ctx.beginPath(); ctx.moveTo(icx - triS, triY); ctx.lineTo(icx + triS, triY); ctx.lineTo(icx, triY + triS * 1.15); ctx.closePath(); ctx.fill();
  const icy = iconR.y + r.h * 0.60;
  if (mic) {
    rr(icx - 4.5, icy - 13, 9, 16, 4.5, argb(col, 0.95));
    line(icx, icy + 3, icx, icy + 9, argb(col, 0.92), 2.2);
    line(icx - 7, icy + 9, icx + 7, icy + 9, argb(col, 0.92), 2.2);
  } else {
    ctx.fillStyle = argb(col, 0.95); ctx.beginPath();
    ctx.moveTo(icx - 12, icy - 4.5); ctx.lineTo(icx - 4.5, icy - 4.5); ctx.lineTo(icx + 4.5, icy - 12);
    ctx.lineTo(icx + 4.5, icy + 11); ctx.lineTo(icx - 4.5, icy + 3.5); ctx.lineTo(icx - 12, icy + 3.5); ctx.closePath(); ctx.fill();
  }
  addHit('sq:dev:' + kind, { x: iconR.x - 3, y: iconR.y - 3, w: iconR.w + 6, h: iconR.h + 6 });
  // 右侧文字 + 滑条
  const tx = iconR.x + iconR.w + (mb ? 10 : 8), tw = Math.max(60, r.x + r.w - tx);
  const topY = r.y + (mb ? 18 : 14);
  fitTxt(label, tx, topY, mb ? 17 : 13.5, 9.5, argb(pal.cream, 0.9), 'left', true, false, tw * 0.52);
  txt(Math.round(value) + '%', r.x + r.w, topY, mb ? 18 : 14, argb(lighten(col, 0.22), 0.97), 'right', true, false);
  fitTxt(devName || T('自动（系统默认）'), tx, topY + (mb ? 19 : 15), mb ? 12.5 : 10, 7.5, argb(pal.dim, 0.9), 'left', false, false, tw);
  const th = mb ? 15 : 11, ty = r.y + r.h - (mb ? 21 : 16);
  st.sliderRects['sq:slider:' + kind] = { x: tx, y: ty, w: tw - 4, h: th };
  const f = clamp01(value / 200);
  rr(tx, ty, tw - 4, th, th / 2, argb(pal.bg, 0.88), argb(pal.line2, 0.5), 1.1);
  if (f > 0.01) rr(tx + 1.5, ty + 1.5, Math.max(th - 3, (tw - 7) * f), th - 3, (th - 3) / 2, argb(col, 0.92));
  circle(tx + 4 + (tw - 12) * f, ty + th / 2, mb ? 9 : 7.5, argb(lighten(col, 0.3), 0.98), argb(pal.cream, 0.92), 1.5);
  addHit('sq:slider:' + kind, { x: tx - 8, y: r.y - 4, w: tw + 12, h: r.h + 8 });
}
// v4：设备选择菜单（由音量图标上方倒三角拉出；列出桥接电脑自动识别到的麦克风 / 扬声器）
function drawSquadDevMenu(st, pal, bar, W, DH, now, t) {
  if (!st.devMenu) return;
  const mb = MOBILE_UI, kind = st.devMenu, mic = kind === 'mic', col = mic ? pal.mint : pal.lime;
  addHit('sq:devclose', { x: 0, y: 0, w: W, h: DH });
  const dv = st.dev || {};
  const all = Array.isArray(dv.devices) ? dv.devices : [];
  const list = all.filter(d => d && d.kind === (mic ? 'in' : 'out'));
  const curId = mic ? (st.radio.micDevice || '') : (st.radio.speakerDevice || '');
  const items = [{ id: '', name: T('自动（系统默认）'), sub: mic ? (st.radio.micDeviceName || '') : (st.radio.speakerDeviceName || '') }]
    .concat(list.map(d => ({ id: String(d.id), name: String(d.name || ('设备 ' + d.id)), sub: d.default ? T('系统默认') : String(d.hostapi || '') })));
  const anchor = (st.volRects && st.volRects[kind]) || { x: bar.x + bar.w * 0.5, w: 0 };
  const mw = mb ? 480 : 410, ih = mb ? 54 : 44, hh = mb ? 52 : 44;
  const maxItems = Math.min(items.length, 8);
  const ph = hh + Math.max(1, maxItems) * ih + 10;
  const px = clamp(anchor.x + anchor.w / 2 - mw / 2, 14, Math.max(14, W - mw - 14));
  const py = Math.max(88, bar.y - 10 - ph);
  const a0 = clamp01((now - (st.devAt || 0)) / 140);
  ctx.save(); ctx.globalAlpha *= a0;
  bevelBox(px, py, mw, ph, 16, argb(pal.panel, 0.985), argb(col, 0.85), 1.8);
  fitTxt(mic ? T('选择麦克风设备') : T('选择扬声器设备'), px + 18, py + (mb ? 33 : 28), mb ? 20 : 16, 11, argb(lighten(col, 0.22), 0.98), 'left', true, false, mw - 126);
  const rf = { x: px + mw - 104, y: py + 7, w: 90, h: hh - 16 };
  bevelBox(rf.x, rf.y, rf.w, rf.h, 9, argb(pal.bg, 0.5), argb(pal.line2, 0.7), 1.2);
  fitTxt(T('刷新列表'), rf.x + rf.w / 2, rf.y + rf.h / 2, mb ? 14.5 : 11.5, 8, argb(pal.cream, 0.92), 'center', true, false, rf.w - 10);
  addHit('sq:devrefresh', rf);
  if (!list.length) {
    const wait = !dv.at || now - dv.at < 900;
    fitTxt(wait ? T('正在识别音频设备…') : (dv.message ? String(dv.message) : T('未检测到音频设备')), px + 18, py + hh + ih / 2, mb ? 17 : 13.5, 10, argb(pal.dim, 0.95), 'left', false, false, mw - 36);
  }
  for (let i = 0; i < maxItems; i++) {
    const it = items[i], iy = py + hh + i * ih;
    const on = String(it.id) === String(curId);
    const key = 'sq:devpick:' + kind + ':' + it.id;
    const ir = { x: px + 8, y: iy + 2, w: mw - 16, h: ih - 4 };
    if (on) bevelBox(ir.x, ir.y, ir.w, ir.h, 10, argb(mixColor(pal.panel2, col, 0.26), 0.95), argb(col, 0.9), 1.6);
    else if (S.pressed === key) bevelBox(ir.x, ir.y, ir.w, ir.h, 10, argb(pal.panel2, 0.8), argb(pal.line2, 0.65), 1.2);
    circle(ir.x + 16, iy + ih / 2, mb ? 5 : 4.2, argb(on ? col : pal.line2, on ? 0.98 : 0.9));
    fitTxt(it.name, ir.x + 30, iy + ih / 2, mb ? 18 : 14, 9.5, argb(on ? lighten(pal.cream, 0.08) : pal.cream, 0.96), 'left', true, false, ir.w - (on ? 56 : 42));
    if (on) {
      const ck = ir.x + ir.w - 20, cky = iy + ih / 2;
      line(ck - 8, cky, ck - 2, cky + 6, argb(col, 0.98), 2.6); line(ck - 2, cky + 6, ck + 9, cky - 7, argb(col, 0.98), 2.6);
    }
    addHit(key, ir);
  }
  if (items.length > maxItems) fitTxt(T('仅显示前 8 个设备'), px + mw - 16, py + ph - 9, mb ? 12 : 9.5, 7, argb(pal.dim, 0.85), 'right', false, false, mw - 36);
  ctx.restore();
}
function drawSquadWeb(t) {
  const pal = P(), W = S.W, DH = S.DH, M = 16;
  const st = squadState();
  st.at = st.at || Date.now();
  const a = clamp01((t - st.at) / 240);
  ctx.save(); ctx.globalAlpha *= a;
  ctx.fillStyle = argb(pal.bg, 1); ctx.fillRect(0, 0, W, DH);
  for (let i = 0; i < 5; i++) { const x = -W * 0.1 + W * 1.25 * fxSmooth(clamp01((t - st.at) / 520)) + i * 90; line(x, 0, x - 120, DH, argb(pal.line2, 0.10), 1); }
  brackets(M - 2, M - 2, W - 2 * M + 4, DH - 2 * M + 4, 22, argb(pal.mint, 0.58), 1.6);
  // header (same geometry as the settings page)
  txt(T('小队'), M + 10, 58, 32, argb(pal.cream, 0.97), 'left', true, false);
  const titleW = measureT(T('小队'), 32, true, false);
  txt('SQUAD  ·  STARBOX ' + VERSION, M + 10 + titleW + 16, 56, 12.5, argb(pal.dim, 0.9), 'left', false, true);
  txt('StarBox', W / 2, 47, 34, argb(lighten(pal.cream, 0.12), 0.98), 'center', true, false);
  line(W / 2 - 46, 66, W / 2 + 46, 66, argb(pal.mint, 0.72), 2);
  line(M + 10, 80, W - M - 10, 80, argb(pal.line2, 0.45), 1.2);
  // v4：右上角「返回」按键稍微放大（176×48 → 204×60，字号 21 → 25）
  const EX_W = 204, EX_H = 60, EX_Y = 47 - EX_H / 2, EX_X = W - M - 86 - EX_W;
  const back = { x: EX_X, y: EX_Y, w: EX_W, h: EX_H };
  const bp = S.pressed === '__squadback';
  bevelBox(back.x, back.y, back.w, back.h, 16, argb(mixColor(pal.panel2, pal.mint, bp ? 0.34 : 0.14), 0.96), argb(pal.mint, 0.92), bp ? 2.6 : 1.9);
  ctx.strokeStyle = argb(pal.cream, 0.95); ctx.lineWidth = 2.8; ctx.beginPath(); ctx.moveTo(back.x + 52, back.y + 19); ctx.lineTo(back.x + 36, back.y + 30); ctx.lineTo(back.x + 52, back.y + 41); ctx.stroke();
  txt(T('返回'), back.x + 68, back.y + 39, 25, argb(pal.cream, 0.97), 'left', true, false);
  addHit('__squadback', back);
  if (st.room && Array.isArray(st.room.members)) drawSquadRoomWeb(t, st, pal, W, DH);
  else drawSquadFormWeb(t, st, pal, W, DH);
  ctx.restore();
  squadSyncInputs(true, st.rects, pal);
}
function squadOpen() {
  const st = squadState();
  S.overlays.squad = true; st.at = Date.now(); st.inited = true;
  st.formScroll = 0; st.formScrollTarget = 0; st.formLast = Date.now();
  st.devMenu = '';
  if (S.vb) S.vb.active = false;
  S.overlays.settings = S.overlays.theme = S.overlays.lang = S.overlays.cust = false;
  squadRefresh();
  if (S.token && !S.preview) { setTimeout(() => squadDevicesLoad(false), 400); }
  setTimeout(() => { try { squadSyncInputs(true, squadState().rects, P()); } catch (_) {} }, 30);
}
// 17.0.6Beta v5：不再监听窗口焦点去自动读剪贴板（由玩家自己粘贴邀请码并点「加入小队」）

function draw(now) {
  S.lastNow = now;
  if (ctx.reset) { try { ctx.reset(); } catch (_) {} }
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  const k0 = S.dpr * S.scale;
  ctx.setTransform(k0, 0, 0, k0, S.tx * S.dpr, S.ty * S.dpr);
  S.hits = [];
  // 恢复正式版开场流程：Web 首帧先画中心圈第 0 帧并通知原生壳，等窗口真正显示后由 __sbStartBoot 从 0ms 完整播放
  if (!S.bootStarted) {
    if (ctx.reset) { try { ctx.reset(); } catch (_) {} ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.setTransform(k0, 0, 0, k0, S.tx * S.dpr, S.ty * S.dpr); }
    drawBootSplash(now, 0, 0);
    if (!S.bootSignaled) {
      S.bootSignaled = true;
      try { if (window.chrome && window.chrome.webview) window.chrome.webview.postMessage('page-ready'); } catch (_) {}
    }
    return;
  }
  const el = now - (S.bootStart || now);
  if (el < 2740) {
    if (ctx.reset) { try { ctx.reset(); } catch (_) {} ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.setTransform(k0, 0, 0, k0, S.tx * S.dpr, S.ty * S.dpr); }
    drawBootSplash(now, el, 0);
    return;
  }
  drawScene(now);
  // 17.0.4-r6: exe 端不再叠加通用白色鼠标悬停矩形框（会与切角按钮形成多余白框）；按压反馈由各控件自身绘制
  if (el < 3940) {
    S.hits = [];
    drawBootSplash(now, el, clamp01((el - 2740) / 1200));
  } else if (!S.bootDone) {
    S.bootDone = true;
    if (!S.token) { S.status = 'need_pair'; try { openLinkModal(); } catch (_) {} }
  }
}
// drawDesktopHover removed in 17.0.4-r6: the generic white hover rectangle around every hit box
// was visually wrong on chamfered/rotated buttons (e.g. page arrows). Buttons keep press feedback.
function drawScene(now) {
  S.lastNow = now;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // (no full-canvas clear here: drawBackdrop() blits the cached static layer over every pixel)
  const k = S.dpr * S.scale;
  ctx.setTransform(k, 0, 0, k, S.tx * S.dpr, S.ty * S.dpr);
  S.hits = [];
  const pal = P(), s = S.preview ? (S._demo || (S._demo = demoSnapshot())) : S.snap;
  const live = S.connected && !S.preview;
  updateAlert(now);
  tickBoardClock(now);
  tickStarLandingWeb(now);
  tickLeavingWeb(now);
  // keep the palette in step with the scene that is actually on screen (player / waiting /
  // disconnected / settings use the non-driving theme, ship & ground use the driving theme)
  applyCurrentTheme(false);
  drawBackdrop(now);
  drawPaletteSweep(now);
  if (S.alert.prevAlpha > 0.005) drawAlertLayer(alertColor(S.alert.prevLvl), S.alert.prevAlpha, S.alert.prevLvl, now, true);
  if (S.alert.alpha > 0.005) drawAlertLayer(alertColor(S.alert.lvl), S.alert.alpha, S.alert.lvl, now, true);
  const waitTailWeb = (ss, liveWord) => {
    drawTopBand(ss, now);
    if (ringAllowed()) addHit('__ringcenter', { x: 0, y: 0, w: 0, h: 0 }, { circle: { cx: (S.ringC || {}).cx || L.cx, cy: (S.ringC || {}).cy || L.cy, r: ((S.ringC || {}).r || L.ringR) - 2 } });
    if (S.overlays.squad) {
      if (S.ringOpen) closeRing(false);
      S.hits = [];
      drawSquadWeb(now);
    } else if (S.overlays.settings || S.overlays.theme || S.overlays.lang || S.overlays.cust) {
      if (S.ringOpen) closeRing(false);
      // 叠层打开时只保留叠层自己的命中区，避免底层等待页的不可见命中区造成错误的悬停高亮
      S.hits = [];
      if (S.overlays.settings) drawSettingsWeb(now);
      else if (S.overlays.theme) drawThemePanel(now);
      else if (S.overlays.lang) drawLangPanel(now);
      else { const so = ss || S._demo || (S._demo = demoSnapshot()); drawCustPanel(now); drawCustSlotLayer(so, now); }
    } else {
      squadSyncInputs(false);
      if (ringAllowed() && (S.ringOpen || (S.ringCloseAt && now - S.ringCloseAt < RING_CLOSE_MS))) drawRingMenu(ss, now);
      // 17.0.6Beta v5：点击小光点后的成员 ID 标签画在最上层
      drawOrbitDotLabelWeb();
    }
    drawIntro(now);
    drawStarFailWeb(now);
  };
  if (!S.connected && !S.preview) {
    drawDisconnected(now);
    waitTailWeb(null, false);
    return;
  }
  // Bridge link is up but the game telemetry itself is not live (offline / stale / auth_error):
  // Android shows the same WAITING layout with the red DISCONNECTED marquee + reason text.
  if (!S.preview) {
    const ls = String(S.liveStatus || '').toLowerCase();
    if (ls === 'offline' || ls === 'stale' || ls === 'auth_error') {
      drawWaitingWeb(now, false);
      waitTailWeb(s, false);
      return;
    }
  }
  const leaveStage = leavingWaitWeb(now);
  if (leaveStage) {
    drawWaitingWeb(now, true, leaveStage);
    waitTailWeb(s, true);
    return;
  }
  if (idleWaitingWeb()) {
    drawWaitingWeb(now, true);
    waitTailWeb(s, true);
    return;
  }
  if (boardWaitingWeb(now)) {
    drawWaitingWeb(now, true);
    waitTailWeb(s, true);
    return;
  }
  S.ringC = { cx: L.cx, cy: L.cy, r: L.ringR, k: 1 };
  const md = effectiveMode();
  if (S.preview && S.previewMode === 'player') { S.recovery.prev = playerHealthFrac(s); }
  // Android parity (StarBoxVM): a page turn only slides the page-bound part (side grid + info panels):
  // the outgoing page slides against the turn direction and fades out while the incoming page slides in
  // from ahead; emblem, bottom bar, page-independent info and the top band (drawn later) stay untouched.
  // Mode switches keep their soft scale/fade pop on the body only.
  const fx = S.fx;
  let drewTop = false;
  if (fx.pageAt && fx.pageSlide) {
    // 与移动端完全一致：190ms / 30 位移，翻页只滑动页面绑定部分（侧键网格 + 信息面板）
    const turnMs = 190, turnSlide = 30;
    const fadeT = clamp01((now - fx.pageAt) / turnMs);
    const ke = fxSmooth(fadeT);
    if (fadeT < 0.999) {
      const slide = turnSlide, dir = fx.pageDir || 1;
      const pm = fx.prevMode || md;
      const ppg = fx.prevPage === undefined ? S.page : fx.prevPage;
      const ppp = fx.prevPpage === undefined ? S.playerPage : fx.prevPpage;
      const prevPal = fx.prevPal || S.pal, curPal = S.pal;
      ctx.save();
      ctx.translate(-dir * slide * ke, 0);
      ctx.globalAlpha *= (1 - ke);
      fx.ghost = true; S._sceneMode = pm; S.pal = prevPal;
      drawPagePart(s, now, pm, ppg, ppp);
      S.pal = curPal; S._sceneMode = null; fx.ghost = false;
      ctx.restore();
      ctx.save();
      ctx.translate(dir * slide * (1 - ke), 0);
      ctx.globalAlpha *= ke;
      drawPagePart(s, now, md, S.page, S.playerPage);
      ctx.restore();
      drawChrome(s, now, md);
    } else {
      drawPagePart(s, now, md, S.page, S.playerPage);
      drawChrome(s, now, md);
    }
  } else if (fx.pageAt && fx.modeSlide) {
    // 与移动端一致：模式切换整场景交叉淡入淡出（旧场景 1→1.035 放大淡出，新场景 0.965→1 淡入）
    const fadeT = clamp01((now - fx.pageAt) / 190), ke = fxSmooth(fadeT);
    const pm = fx.prevMode || md;
    const ppg = fx.prevPage === undefined ? S.page : fx.prevPage;
    const ppp = fx.prevPpage === undefined ? S.playerPage : fx.prevPpage;
    if (fadeT < 0.999) {
      const prevPal = fx.prevPal || S.pal, curPal = S.pal;
      const so = 1 + 0.035 * ke, si = 0.965 + 0.035 * ke;
      ctx.save();
      ctx.translate(L.cx, L.cy); ctx.scale(so, so); ctx.translate(-L.cx, -L.cy);
      ctx.globalAlpha *= (1 - ke);
      fx.ghost = true; S._sceneMode = pm; S.pal = prevPal;
      drawPagePart(s, now, pm, ppg, ppp);
      drawChrome(s, now, pm);
      drawTopBand(s, now);
      S.pal = curPal; S._sceneMode = null; fx.ghost = false;
      ctx.restore();
      ctx.save();
      ctx.translate(L.cx, L.cy); ctx.scale(si, si); ctx.translate(-L.cx, -L.cy);
      ctx.globalAlpha *= ke;
      drawPagePart(s, now, md, S.page, S.playerPage);
      drawChrome(s, now, md);
      drawTopBand(s, now);
      ctx.restore();
      drewTop = true;
    } else {
      drawPagePart(s, now, md, S.page, S.playerPage);
      drawChrome(s, now, md);
    }
  } else {
    drawPagePart(s, now, md, S.page, S.playerPage);
    drawChrome(s, now, md);
  }
  // StarBoxV 18: 中心圈呼出 VerseCopilot 语音播报环；环体放大到 360° 并允许盖住上下边缘组件，
  // 因此必须画在顶栏/告警洗层之后、浮层之前，命中区才会优先于被覆盖的底栏按钮。
  if (ringAllowed()) {
    addHit('__ringcenter', { x: 0, y: 0, w: 0, h: 0 }, { circle: { cx: (S.ringC || {}).cx || L.cx, cy: (S.ringC || {}).cy || L.cy, r: ((S.ringC || {}).r || L.ringR) - 2 } });
  } else if (S.ringOpen) closeRing(false);
  if (!drewTop) drawTopBand(s, now);
  // alert wash + edge band above UI
  if (S.alert.prevAlpha > 0.005) drawAlertLayer(alertColor(S.alert.prevLvl), S.alert.prevAlpha, S.alert.prevLvl, now, false);
  if (S.alert.alpha > 0.005) drawAlertLayer(alertColor(S.alert.lvl), S.alert.alpha, S.alert.lvl, now, false);
  if (ringAllowed() && (S.ringOpen || (S.ringCloseAt && now - S.ringCloseAt < RING_CLOSE_MS))) drawRingMenu(s, now);
  else if (!ringAllowed() && S.ringOpen) closeRing(false);
  // 17.0.6Beta adjust: long-press the centre ring → big voice-recognition bubble under the ring (main scene only)
  if (!S.overlays.squad && !S.overlays.settings && !S.overlays.theme && !S.overlays.lang && !S.overlays.cust) { drawOrbitDotLabelWeb(); drawVoiceBubble(now); }
  // overlays
  if (S.overlays.notifSettings) S.overlays.notifSettings = false;
  if (S.overlays.squad) { S.hits = []; drawSquadWeb(now); }
  else if (S.overlays.settings) { S.hits = []; squadSyncInputs(false); drawSettingsWeb(now); }
  else if (S.overlays.theme) { S.hits = []; squadSyncInputs(false); drawThemePanel(now); }
  else if (S.overlays.lang) { S.hits = []; squadSyncInputs(false); drawLangPanel(now); }
  else if (S.overlays.cust) { S.hits = []; squadSyncInputs(false); drawCustPanel(now); drawCustSlotLayer(s, now); }
  else if (S.emoteDrag && S.emoteDrag.moved) { squadSyncInputs(false); drawEmoteDragGhost(now); }
  else squadSyncInputs(false);
  drawIntro(now);
  if (S.connected && !S.preview) drawBoardingWeb(now);
  // essential notices / failures stay above every other layer
  drawStarFailWeb(now);
}

// ------------------------------------------------------------------ interactions
function vxy(ev) { return { x: (ev.clientX - (S.cvL || 0) - S.tx) / S.scale, y: (ev.clientY - (S.cvT || 0) - S.ty) / S.scale }; }
let _keyAudioCtx = null, _keySources = [], _keyCustomSource = null;
let _keyCustomBuffer = null, _keyCustomName = '', _keyCustomDataUrl = '', _keyCustomSynced = false, _keyCustomStart = 0;
let _keyPresetBuffers = {}, _keyPresetRate = 0;
function saveFeedback() { saveStore(); }
// 低延迟音频上下文：pre-render 预置音色为 AudioBuffer，按下即直接 start(0)，不做实时节点调度
function warmKeyAudio() {
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return null;
    if (!_keyAudioCtx) {
      try { _keyAudioCtx = new AC({ latencyHint: 'interactive' }); }
      catch (_) { _keyAudioCtx = new AC(); }
      ensureKeyPresetBuffers(_keyAudioCtx);
    }
    if (_keyAudioCtx.state === 'suspended') { try { _keyAudioCtx.resume(); } catch (_) {} }
    return _keyAudioCtx;
  } catch (_) { return null; }
}
function stopActiveKeySounds() {
  for (const n of _keySources) { try { n.stop(); } catch (_) {} }
  _keySources = [];
  if (_keyCustomSource) { try { _keyCustomSource.stop(); } catch (_) {} _keyCustomSource = null; }
}
// 与旧 WebAudio oscillator 相同的音色参数，提前合成为 PCM 缓冲
function buildKeyPresetBuffer(ac, kind) {
  const sr = ac.sampleRate;
  const dur = kind === 1 ? 0.060 : (kind === 2 ? 0.100 : (kind === 3 ? 0.070 : 0.290));
  const n = Math.max(1, Math.ceil(sr * dur));
  const buf = ac.createBuffer(1, n, sr), d = buf.getChannelData(0);
  const add = (wave, f0, f1, D, gain) => {
    const cnt = Math.min(n, Math.ceil(D * sr));
    const logr = f1 && f1 !== f0 ? Math.log(f1 / f0) : 0;
    for (let i = 0; i < cnt; i++) {
      // 从第 0.25 个采样点起振并立即满幅：去掉起始静音/慢起音，按下第一帧即可出声
      const tt = (i + 0.25) / sr, u = tt / D;
      const ph = logr ? 2 * Math.PI * f0 * D / logr * (Math.pow(f1 / f0, u) - 1) : 2 * Math.PI * f0 * tt;
      let s;
      if (wave === 'sine') s = Math.sin(ph);
      else if (wave === 'square') s = Math.sin(ph) >= 0 ? 1 : -1;
      else { const p = ph / (2 * Math.PI); s = 2 * Math.abs(2 * (p - Math.floor(p + 0.5))) - 1; }
      const env = Math.exp(Math.log(1e-4) * tt / Math.max(0.001, D));
      d[i] += s * env * gain;
    }
  };
  if (kind === 1) add('triangle', 1900, 1450, 0.055, 1.0);
  else if (kind === 2) add('sine', 360, 1080, 0.095, 1.0);
  else if (kind === 3) { add('square', 420, 420, 0.060, 0.45); add('triangle', 840, 840, 0.045, 0.55); }
  else { add('sine', 880, 880, 0.28, 0.42); add('sine', 1109, 1109, 0.28, 0.34); add('sine', 1319, 1319, 0.28, 0.34); }
  return buf;
}
function ensureKeyPresetBuffers(ac) {
  if (!ac) return;
  if (_keyPresetRate === ac.sampleRate && _keyPresetBuffers[1]) return;
  _keyPresetRate = ac.sampleRate;
  _keyPresetBuffers = {};
  for (let k = 1; k <= 4; k++) { try { _keyPresetBuffers[k] = buildKeyPresetBuffer(ac, k); } catch (_) {} }
}
function sendComputerKeySound(kind, vol, includeCustom) {
  try {
    if (!S.token) return;
    const body = { kind: kind | 0, volume: Math.round(vol || 0) };
    if (kind === 5 && includeCustom && _keyCustomDataUrl) {
      body.data = String(_keyCustomDataUrl).split(',')[1] || '';
      body.name = _keyCustomName || 'custom';
      _keyCustomSynced = true;
    }
    fetch(getBase() + '/api/key-sound', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-MFD-Token': S.token }, body: JSON.stringify(body), cache: 'no-store' }).catch(() => {});
  } catch (_) {}
}
function playCustomKeySound(vol) {
  const ac = warmKeyAudio(); if (!ac || !_keyCustomBuffer) return false;
  stopActiveKeySounds();
  try {
    if (ac.state === 'suspended') { try { ac.resume(); } catch (_) {} }
    const src = ac.createBufferSource(), g = ac.createGain();
    src.buffer = _keyCustomBuffer;
    g.gain.value = clamp(vol, 0, 1) * 0.9;
    src.connect(g); g.connect(ac.destination);
    src.onended = () => { if (_keyCustomSource === src) _keyCustomSource = null; };
    src.start(0, _keyCustomStart || 0); // 跳过音频开头自带的静音段；旧音效已被 stopActiveKeySounds 打断
    _keyCustomSource = src; _keySources.push(src);
    return true;
  } catch (_) { return false; }
}
function playKeyTone(kind) {
  try {
    const vol = clamp((S.fb.volume === undefined ? 80 : S.fb.volume) / 100, 0, 1);
    if (kind <= 0 || vol <= 0) return;
    // 移动端可选由桥接电脑播放；电脑端始终本机播放
    if (!DESKTOP && S.fb.source === 'pc') { sendComputerKeySound(kind, vol * 100, kind === 5 && !_keyCustomSynced); return; }
    if (!DESKTOP && S.fb.source !== 'device') return; // 两个播放源都未激活：不发声
    if (kind === 5) { playCustomKeySound(vol); return; }
    const ac = warmKeyAudio();
    if (!ac) return;
    ensureKeyPresetBuffers(ac);
    const buf = _keyPresetBuffers[kind | 0];
    if (!buf) return;
    if (ac.state === 'suspended') { try { ac.resume(); } catch (_) {} }
    stopActiveKeySounds();
    const src = ac.createBufferSource(), g = ac.createGain();
    src.buffer = buf;
    g.gain.value = 0.016 + 0.44 * vol;
    src.connect(g); g.connect(ac.destination);
    src.start(0); // 点击后立刻播放，同一时刻只允许一个按键音效
    _keySources.push(src);
  } catch (_) {}
}
// 自定义音效持久化（IndexedDB 保存原始文件，刷新/重开后仍可使用）
function _customSoundDb() {
  return new Promise((res, rej) => {
    try {
      const rq = indexedDB.open('starbox-audio', 1);
      rq.onupgradeneeded = () => { try { rq.result.createObjectStore('files'); } catch (_) {} };
      rq.onsuccess = () => res(rq.result); rq.onerror = () => rej(rq.error);
    } catch (e) { rej(e); }
  });
}
async function saveCustomSoundBlob(file) {
  try {
    const db = await _customSoundDb();
    await new Promise((res, rej) => {
      const tx = db.transaction('files', 'readwrite');
      tx.objectStore('files').put({ name: file.name, type: file.type || 'audio/mpeg', data: file }, 'custom');
      tx.oncomplete = res; tx.onerror = () => rej(tx.error);
    });
  } catch (_) {}
}
async function loadCustomSoundBlob() {
  try {
    const db = await _customSoundDb();
    const rec = await new Promise((res) => {
      const tx = db.transaction('files', 'readonly'); const rq = tx.objectStore('files').get('custom');
      rq.onsuccess = () => res(rq.result || null); rq.onerror = () => res(null);
    });
    if (!rec || !rec.data) return;
    const file = rec.data instanceof Blob ? rec.data : new Blob([rec.data], { type: rec.type || 'audio/mpeg' });
    await setCustomSoundFromBlob(file, rec.name || 'custom');
  } catch (_) {}
}
// 检测音频开头的静音/编码器预热段，返回应跳过的秒数（最多 2 秒；永远不会跳过整段音频）
function leadingSilenceSec(buf) {
  try {
    if (!buf || !buf.length) return 0;
    const sr = buf.sampleRate || 44100, ch = buf.numberOfChannels || 1;
    const maxScan = Math.min(buf.length, Math.floor(sr * 2));
    const data = [];
    for (let c = 0; c < ch; c++) data.push(buf.getChannelData(c));
    const th = 0.002; // -54 dBFS：低于此值视为静音
    for (let i = 0; i < maxScan; i++) {
      for (let c = 0; c < ch; c++) {
        if (Math.abs(data[c][i]) > th) return Math.min(Math.max(0, i - 1) / sr, Math.max(0, buf.duration - 0.025));
      }
    }
  } catch (_) {}
  return 0;
}
async function setCustomSoundFromBlob(file, name) {
  try {
    const type = String(file.type || '').toLowerCase();
    const isAudio = type.startsWith('audio/') || /\.(mp3|wav|ogg|m4a|aac|flac|opus|webm)$/i.test(String(name || file.name || ''));
    if (!isAudio) { try { notify(T('仅支持音频文件'), false); } catch (_) {} return false; }
    const buf = await file.arrayBuffer();
    const ac = warmKeyAudio(); if (!ac) return false;
    const audioBuf = await new Promise((res, rej) => { try { ac.decodeAudioData(buf.slice(0), res, rej); } catch (e) { rej(e); } });
    _keyCustomBuffer = audioBuf;
    _keyCustomStart = leadingSilenceSec(audioBuf);
    _keyCustomName = name || file.name || '自定义音效';
    S.fb.customName = _keyCustomName;
    _keyCustomSynced = false;
    try {
      const dataUrl = await new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(r.result); r.onerror = rej; r.readAsDataURL(file); });
      _keyCustomDataUrl = String(dataUrl || '');
    } catch (_) { _keyCustomDataUrl = ''; }
    await saveCustomSoundBlob(new File([file], _keyCustomName, { type: file.type || 'audio/mpeg' }));
    saveFeedback();
    try { notify(T('自定义音效已更新'), true); } catch (_) {}
    return true;
  } catch (_) { try { notify(T('音频解码失败，请更换文件'), false); } catch (_) {} return false; }
}
function openCustomSoundPicker() {
  try {
    let inp = document.getElementById('sbCustomSoundInput');
    if (!inp) {
      inp = document.createElement('input');
      inp.id = 'sbCustomSoundInput'; inp.type = 'file'; inp.accept = 'audio/*';
      inp.style.position = 'fixed'; inp.style.left = '-9999px'; inp.style.width = '1px'; inp.style.height = '1px';
      inp.addEventListener('change', async () => {
        const f = inp.files && inp.files[0];
        inp.value = '';
        if (f) await setCustomSoundFromBlob(f, f.name);
      });
      document.body.appendChild(inp);
    }
    inp.click();
  } catch (_) {}
}
function haptic(ms) {
  if (DESKTOP) return; // Windows EXE: button audio via PC speakers, no vibration
  if (!S.fb.haptic || S.fb.level <= 0) return;
  try {
    if (navigator.vibrate) {
      const lv = S.fb.level / 100;
      navigator.vibrate(Math.max(10, Math.round((ms || 10) * (0.45 + 1.15 * lv))));
    }
  } catch (_) {}
}
function updateWebSlider(key, x) {
  const r = (S.sliderRects || {})[key];
  if (!r) return;
  const v = Math.round(clamp((x - r.x - 16) / Math.max(1, r.w - 32), 0, 1) * 100);
  if (key === '__setvol') S.fb.volume = v;
  else S.fb.level = v;   // adjusting strength must never re-enable vibration by itself
}
function fitLinkPanelScale() {
  const panel = document.querySelector('#linkModal .link-panel');
  if (!panel) return;
  const full = document.documentElement.classList.contains('desk-full');
  const nativeTb = !!(window.StarBoxDesktop && window.StarBoxDesktop.nativeTitlebar);
  const top = (DESKTOP && !full && !nativeTb) ? 32 : 0;
  const availW = Math.max(180, window.innerWidth - 16);
  const availH = Math.max(140, window.innerHeight - top - 16);
  let ls = Math.min(1, availW / 1120, availH / 760);
  // 17.0.4-r2：电脑屏幕大，exe 端连接页不再铺满整屏；移动端保持原有满尺寸自适应
  if (DESKTOP) ls = Math.min(ls, 0.78) * 0.84;
  ls = Math.max(0.18, ls);
  panel.style.setProperty('--ls', String(Math.round(ls * 10000) / 10000));
  panel.style.marginLeft = '0';
}
function refreshLinkModalStatus() {
  const modal = $('linkModal');
  if (!modal || modal.hidden) return;
  const stEl = $('linkStatus'), dot = $('linkDot');
  if (!stEl || !dot) return;
  let text = T('等待连接'), cls = 'idle';
  if (S._linkFeedback) {
    text = S._linkFeedback.text; cls = S._linkFeedback.kind || 'err';
  } else if (S.token) {
    const ls = String(S.liveStatus || S.status || '').toLowerCase();
    if (S.connected && ls === 'live') { text = T('已连接'); cls = 'live'; }
    else if (S.connected && ls === 'stale') { text = T('遥测数据停更'); cls = 'warn'; }
    else if (ls === 'auth_error') { text = T('遥测口令被拒绝'); cls = 'err'; }
    else if (S.connected && ls === 'offline') { text = T('桥接已连接 · 游戏离线'); cls = 'warn'; }
    else if (S.status === 'connecting' || S.es) { text = T('正在连接…'); cls = 'warn'; }
    else if (S.linkLost || S.status === 'offline') { text = T('无法连接桥接'); cls = 'err'; }
  }
  stEl.textContent = T('状态') + ' ' + text;
  dot.className = 'link-dot' + (cls === 'live' ? ' live' : cls === 'warn' ? ' warn' : cls === 'err' ? ' err' : '');
  stEl.parentElement.className = 'link-status' + (cls === 'idle' ? '' : ' ' + cls);
}
function setLinkFeedback(text, kind) {
  S._linkFeedback = text ? { text: String(text), kind: kind || 'err' } : null;
  refreshLinkModalStatus();
}
function closeLinkModal() {
  const m = $('linkModal'); if (m) m.hidden = true;
  if (S._linkTimer) { clearInterval(S._linkTimer); S._linkTimer = 0; }
  const b = $('linkOk'); if (b) b.disabled = false;
}
function openLinkModal() {
  if (S.ringOpen) closeRing(false);
  $('inHost').value = S.host || '';
  $('inToken').value = S.token || '';
  $('inPass').value = S.pass || '';
  $('linkErr').hidden = true;
  S._linkFeedback = null;
  applyLinkTheme(true);
  $('linkModal').hidden = false;
  fitLinkPanelScale();
  refreshLinkModalStatus();
  if (S._linkTimer) clearInterval(S._linkTimer);
  S._linkTimer = setInterval(refreshLinkModalStatus, 500);
  setTimeout(() => {
    try {
      if (!$('inHost').value.trim()) $('inHost').focus();
      else if (!$('inToken').value.trim()) $('inToken').focus();
      else $('inHost').focus();
    } catch (_) {}
  }, 60);
}
function enterPreview() {
  if (S.ringOpen) closeRing(false);
  closeAiModal();
  // 预览模式保留本机尚未同步的设置；否则从电脑桥接当前状态复制一份作为起点
  if (S.voice && !S.voice.localPending && S.voice.bridgeSettings) {
    S.voice.settings = voiceNormalizeSettings(voiceClone(S.voice.bridgeSettings));
  }
  S.preview = true; S.previewMode = 'ship'; S.overlays.theme = S.overlays.lang = S.overlays.notifSettings = S.overlays.cust = false;
  S.notifExpand = false; S.emoteDrag = null; S.custDrag = null; S.overlays.update = null;
  S.alert.target = 0; S.alert.prevLvl = 0; S.alert.prevFrom = 0; S.alert.alpha = 0; S.alert.prevAlpha = 0; S.recovery.prev = 0; S.recovery.until = 0;
  S._demo = demoSnapshot(); S.modeCand = null; S.fx.star._demoPrev = null; S.fx.star.at = Date.now();
  applyCurrentTheme(true); S.xfadeAt = Date.now(); S.xfadePrevMode = 'ship'; saveStore();
  notify(T('已进入预览模式'), true);
}
function exitPreview() {
  if (!S.preview) return;
  if (S.ringOpen) closeRing(false);
  closeAiModal();
  S.preview = false; S.previewMode = 'ship'; S.overlays.theme = S.overlays.lang = S.overlays.notifSettings = S.overlays.cust = false;
  S.notifExpand = false; S.emoteDrag = null; S.custDrag = null;
  S.alert.target = 0; S.alert.prevLvl = 0; S.alert.prevFrom = 0; S.alert.alpha = 0; S.alert.prevAlpha = 0;
  S.recovery.prev = 0; S.recovery.until = 0;
  S.mode = 'ship'; S.modeCand = null; applyCurrentTheme(false); saveStore();
  if (S.voice && S.voice.localPending) refreshVoiceState(true);
  else notify(T('已退出预览模式'), true);
}
function togglePreviewMode() {
  if (S.ringOpen) closeRing(false);
  const fx = S.fx, pm = effectiveMode();
  fx.prevMode = pm; fx.prevPage = S.page; fx.prevPpage = S.playerPage; fx.prevPal = S.pal;
  S.xfadeAt = Date.now(); S.xfadePrevMode = pm;
  S.previewMode = S.previewMode === 'ship' ? 'player' : 'ship'; S.playerPage = Math.min(S.playerPage, playerPages() - 1);
  applyCurrentTheme(false);
  fx.pageAt = Date.now(); fx.pageSlide = 0; fx.modeSlide = 1; fx.ghost = false;
  haptic(12);
}
function openCustomizer(mode) {
  S.overlays.cust = true; S.custMode = mode || effectiveMode(); S.custTab = 0; S.custScroll = 0; S.custDrag = null; S.custHover = null;
  S.overlays.theme = S.overlays.lang = S.overlays.notifSettings = false; haptic(28);
}
function closeCustomizer() { S.overlays.cust = false; S.custDrag = null; S.custHover = null; saveStore(); }
function fireAction(id, holdMs) {
  if (!id) return;
  // An explicit power-off (or the main power button while lit) cancels any in-flight one-key
  // start follow-up, so a queued thruster command can never fight the player's U / power off.
  if (id === 'v_power_set_off' || (id === 'v_power_toggle' && S.snap && powerOn(S.snap))) cancelShipStartWeb();
  if (S.seatHold && (id === 'v_power_set_off' || id === 'v_power_set_on' || id === 'v_power_toggle'
      || id === 'v_power_set_thrusters_on' || id === 'v_power_toggle_thrusters' || id === 'v_flightready'))
    S.seatHold.userAt = Date.now();
  if (!S.fx.clickFlash) S.fx.clickFlash = {};
  S.fx.clickFlash[id] = Date.now();
  // 开启舱门 / 关闭舱门：单向过程键，像起落架一样播 BUSY 动画，不做乐观瞬时跳变
  if (id === 'v_open_all_doors' || id === 'v_close_all_doors') {
    // 3-second landing-gear style flash then lit; pressing the other key forces the previous key
    // back to default inactive and starts the new key's animation from zero.
    doorAnimWeb.target = id === 'v_open_all_doors' ? 'OPENED' : 'CLOSED';
    doorAnimWeb.at = Date.now();
    doorOptWeb.open = ''; doorOptWeb.active = false;
    haptic(18);
    if (S.preview) { try { notify(T('{0} · 预览模式', T(actionCN(id))), true); } catch (_) {} return; }
    groundSimWebAction(id);
    sendAction(id, holdMs || 0);
    return;
  }
  if (S.preview) { notify(T('{0} · 预览模式（未发送到游戏）', T(actionCN(id))), true); return; }
  if (id === '__mining' || id === '__salvage') { sendAction(id, 0); return; }
  if (id === '__turret') {
    const opts = Object.keys(S.snap && S.snap.actionKeys || {}).filter(k => k.startsWith('v_enter_remote_turret_'));
    if (opts.length) sendAction(opts[0], 0); else notify(T('当前飞船没有可用遥控炮塔'), false);
    return;
  }
  const resolved = resolveGroundActionWeb(id);
  const isGroundNow = !!(S.snap && isGroundVehicleWeb(S.snap));
  const isPortAct = id.indexOf('_ports') >= 0 || id.indexOf('portlocks') >= 0;
  if (resolved === 'v_lights' || resolved === 'v_lights_on' || resolved === 'v_lights_off') {
    const cur = !!(S.snap && S.snap.hasLights && S.snap.lightsOn);
    lightsOptWeb.val = resolved === 'v_lights_on' ? true : (resolved === 'v_lights_off' ? false : !cur);
    lightsOptWeb.active = true; lightsOptWeb.at = Date.now();
    if (S.snap) { S.snap.hasLights = true; S.snap.lightsOn = lightsOptWeb.val; }
  }
  if (isPortAct) {
    // ship hull port locks: independent from the interior doors; the game exposes no telemetry for
    // them, so the optimistic state is remembered per ship (cleared when the ship changes).
    if (!isGroundNow && S.snap) {
      const curP = String(portOptWeb.lock || S.snap.portLock || '').toUpperCase();
      const curLocked = curP.includes('LOCKED') && !curP.includes('UNLOCKED');
      if (resolved === 'v_unlock_all_ports') portOptWeb.lock = 'UNLOCKED';
      else if (resolved === 'v_lock_all_ports') portOptWeb.lock = 'LOCKED';
      else if (resolved === 'v_toggle_all_portlocks') portOptWeb.lock = curLocked ? 'UNLOCKED' : 'LOCKED';
      portOptWeb.shipKey = String(S.snap.shipClass || '') + '|' + String(S.snap.shipName || '') + '|' + String(S.snap.shipType || '');
      portOptWeb.at = Date.now();
      if (portOptWeb.lock) { S.snap.hasPortLock = true; S.snap.portLock = portOptWeb.lock; }
    }
  } else if (/^v_(unlock_all_|lock_all_|toggle_all_door)/.test(resolved) || resolved === 'v_open_all_doors' || resolved === 'v_close_all_doors' || resolved === 'v_toggle_all_doors') {
    const curLk = S.snap && S.snap.hasDoors ? String(S.snap.doorLock || '').toUpperCase() : '';
    const curOp = S.snap && S.snap.hasDoors ? String(S.snap.doorOpen || '').toUpperCase() : '';
    if (resolved.includes('unlock')) doorOptWeb.lock = 'UNLOCKED';
    else if (resolved === 'v_lock_all_doors') doorOptWeb.lock = 'LOCKED';
    else if (resolved === 'v_toggle_all_doorlocks') doorOptWeb.lock = curLk.includes('LOCKED') ? 'UNLOCKED' : 'LOCKED';
    doorOptWeb.active = true; doorOptWeb.at = Date.now();
    if (S.snap) {
      S.snap.hasDoors = true;
      if (doorOptWeb.lock) S.snap.doorLock = doorOptWeb.lock;
    }
  }
  // Local mirror and wire action both use the original id; ports never map onto door actions.
  groundSimWebAction(isGroundNow && isPortAct ? id : resolved);
  sendAction(resolved, holdMs || 0);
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
function fireRing(key) {
  const v = S.voice, st = v.settings;
  if (key === '__ring:back') { S.ringView = 'root'; S.ringPage = 0; S.ringAt = Date.now(); return; }
  if (key === '__ring:noop') return;
  if (key === '__ring:go:voice' || key === '__ring:go:alerts' || key === '__ring:go:volume' || key === '__ring:go:preset' || key === '__ring:go:tune' || key === '__ring:go:status') {
    ringGo(key === '__ring:go:tune' ? 'tune' : key.slice(10)); return;
  }
  if (key === '__ring:master') {
    const nextMute = !st.mute;
    voiceApplySettings({ mute: nextMute }, { silent: false });
    return;
  }
  if (key === '__ring:test') { voiceTestSpeak(); return; }
  if (key === '__ring:lang') {
    const next = st.language === 'en' ? 'zh' : 'en';
    voiceApplySettings({ language: next }, { silent: false });
    S.ringAt = Date.now();
    return;
  }
  if (key === '__ring:autoland') { voiceAutoland(); return; }
  if (key === '__ring:ai') { closeRing(false); openAiModal(); return; }
  if (key === '__ring:restart') { voiceRestartEngine(); return; }
  if (key === '__ring:alertpage:') return;
  if (key.indexOf('__ring:alertpage:') === 0) {
    const n = parseInt(key.slice(17), 10) || 0;
    const meta = st.alerts_meta || [];
    const pages = Math.max(1, Math.ceil(meta.length / 7));
    S.ringPage = clamp(n, 0, pages - 1); S.ringAt = Date.now(); return;
  }
  if (key.indexOf('__ring:tunepage:') === 0) {
    const n = parseInt(key.slice(16), 10) || 0;
    const list = (st.tuning && st.tuning.length) ? st.tuning : voiceBuildTuning(st);
    const pages = Math.max(1, Math.ceil(list.length / 5));
    S.ringPage = clamp(n, 0, pages - 1); return;
  }
  if (key.indexOf('__ring:tune:info:') === 0) {
    const fk = key.slice(17);
    const sp = ((st.tuning && st.tuning.length) ? st.tuning : voiceBuildTuning(st)).find(x => x.key === fk);
    if (sp) notifyEssential(T(sp.label) + ' · ' + T(sp.display) + (sp.sub ? ' · ' + sp.sub : ''), false);
    return;
  }
  if (key.indexOf('__ring:tune:') === 0) {
    const rest = key.slice(12), ci = rest.lastIndexOf(':');
    if (ci <= 0) return;
    const fk = rest.slice(0, ci), dir = parseInt(rest.slice(ci + 1), 10) || 0;
    if (!dir) return;
    const list = (st.tuning && st.tuning.length) ? st.tuning : voiceBuildTuning(st);
    const sp = list.find(x => x.key === fk);
    if (!sp) return;
    let cur = Number(st[fk]); if (!isFinite(cur)) cur = Number(sp.value) || 0;
    let nv;
    if (Array.isArray(sp.choices) && sp.choices.length) {
      let i = sp.choices.indexOf(cur); if (i < 0) i = 0;
      nv = sp.choices[clamp(i + dir, 0, sp.choices.length - 1)];
    } else {
      const step = Number(sp.step) || 1;
      nv = clamp(Math.round(cur) + dir * step, Number(sp.min), Number(sp.max));
    }
    const changed = nv !== cur;
    if (changed) voiceApplySettings((() => { const p = {}; p[fk] = nv; return p; })(), { silent: true });
    const unit = sp.unit !== undefined ? sp.unit : '';
    notifyEssential(T(sp.label) + ' · ' + T(voiceTuneDisplay(fk, nv, unit)) + (changed ? '' : T(' · 已到边界')), false);
    return;
  }
  if (key.indexOf('__ring:voice:') === 0) {
    const id = key.slice(13);
    const vo = (st.voices || VOICE_CATALOG_DEFAULT).find(x => x.id === id);
    if (!vo) return;
    if (vo.available === false) { notify(T('离线语音包未安装') + ' · ' + vo.label + T(' · 可先用在线音色或系统离线'), false); return; }
    if (id === st.voice_id) { notify(T('当前已是') + ' · ' + vo.label, true); return; }
    voiceApplySettings({ voice_id: id }, { silent: false });
    return;
  }
  if (key.indexOf('__ring:alert:') === 0) {
    const k = key.slice(13);
    const cur = !!(st.alerts && st.alerts[k]);
    voiceApplyAlert(k, !cur, { silent: false });
    return;
  }
  if (key.indexOf('__ring:vol:set:') === 0) {
    const n = clamp(parseInt(key.slice(15), 10) || 0, 0, 100);
    voiceApplySettings({ volume: n }, { silent: false });
    return;
  }
  if (key.indexOf('__ring:volstep:') === 0) {
    const d = parseInt(key.slice(15), 10) || 0;
    const n = clamp((Math.round(Number(st.volume) || 0) + d), 0, 100);
    voiceApplySettings({ volume: n }, { silent: false });
    return;
  }
  if (key.indexOf('__ring:preset:') === 0) {
    const id = key.slice(14);
    if (id === st.preset) { notify(T('当前已是') + ' · ' + st.preset_label + T('预设'), true); return; }
    voiceApplyPreset(id, { silent: false });
    return;
  }
  if (key.indexOf('__ring:info:') === 0) {
    const m = ringModel().items.find(x => x.key === key);
    if (m) notify(m.label + ' · ' + m.value + (m.sub ? ' · ' + m.sub : ''), true);
    return;
  }
}
function spawnDesktopInstance() {
  // 再加一端：与当前实例完全相同的配置（host / token / 配对码 / 语言 / 主题 / 窗口尺寸 / 模式 / 页码 / 当前设置页）
  const cfg = {
    page: S.page | 0, playerPage: S.playerPage | 0,
    mode: effectiveMode(), preview: !!S.preview, previewMode: S.previewMode || 'ship',
    themeKey: S.themeKey, followTheme: !!S.followTheme, playerThemeKey: S.playerThemeKey || '',
    settings: !!S.overlays.settings, setTab: S.setTab | 0,
  };
  try { localStorage.setItem('sb_spawn_cfg', JSON.stringify(Object.assign({ t: Date.now() }, cfg))); } catch (_) {}
  try {
    if (window.chrome && window.chrome.webview && window.chrome.webview.postMessage) window.chrome.webview.postMessage('spawn|' + JSON.stringify(cfg));
    else if (window.StarBoxDesktop && typeof window.StarBoxDesktop.spawn === 'function') window.StarBoxDesktop.spawn();
  } catch (_) {}
  try { notifyEssential(T('已打开新窗口'), false); } catch (_) {}
}
function fireClick(key, hit) {
  if (!key) return;
  if (key === '__deskspawn') { haptic(10); spawnDesktopInstance(); return; }
  if (key === '__deskfull') {
    haptic(10);
    try { if (window.StarBoxDesktop && window.StarBoxDesktop.toggleFullscreen) window.StarBoxDesktop.toggleFullscreen(); else toggleFullscreen(); } catch (_) {}
    return;
  }
  haptic(10);
  if (S.fb.sound > 0 && !key.startsWith('__setsnd:') && !key.startsWith('__sound_src:') && key !== '__setcustom' && key !== '__setexit') playKeyTone(S.fb.sound);
  if (key === '__ringcenter') { toggleRing(); return; }
  if (key.indexOf('__ring:') === 0) { fireRing(key); return; }
  // 17.0.6Beta: squad overlay owns every tap while open
  if (S.overlays.squad) {
    if (key !== '__squadopen') squadClick(key);
    return;
  }
  if (key === '__squadopen') { haptic(14); squadOpen(); return; }
  if (S.ringOpen) closeRing(true);
  if (S.overlays.cust) {
    if (key === '__custclose') { closeCustomizer(); return; }
    if (key.startsWith('custtab:')) { S.custTab = parseInt(key.slice(8), 10) || 0; S.custScroll = 0; return; }
    if (key.startsWith('cust:tile:')) { notify(T('按住按钮直接拖到下方按钮上即可互换 · 上下滑动浏览'), true); return; }
    return;
  }
  if (S.overlays.settings) {
    if (key === '__setexit') { S.overlays.settings = false; return; }
    if (key.startsWith('__settab:')) { S.setTab = clamp(parseInt(key.slice(9), 10) || 0, 0, 3); S.setTabAt = Date.now(); S.setScroll = 0; return; }
    if (key.startsWith('lang:')) { setLang(key.slice(5)); saveStore(); notify(T('已切换语言'), true); return; }
    if (key === 'theme:follow') { followTheme(); return; }
    if (key.startsWith('theme:')) { chooseTheme(key.slice(6)); return; }
    if (key.startsWith('__setsnd:')) { S.fb.sound = clamp(parseInt(key.slice(9), 10) || 0, 0, 4); saveFeedback(); if (S.fb.sound > 0) playKeyTone(S.fb.sound); return; }
    if (key === '__setcustom') {
      if (!_keyCustomBuffer) { notify(T('长按选择自定义音频文件'), true); return; }
      S.fb.sound = 5; saveFeedback(); playKeyTone(5); return;
    }
    if (key.startsWith('__sound_src:')) {
      const want = key.slice(12), cur = S.fb.source || 'device';
      S.fb.source = cur === want ? '' : want; saveFeedback();
      return;
    }
    if (key === '__sethap') { S.fb.haptic = !S.fb.haptic; saveFeedback(); haptic(16); return; }
    if (key.startsWith('__sethaplvl:')) { S.fb.level = clamp(parseInt(key.slice(12), 10) || 0, 0, 100); saveFeedback(); haptic(16); return; }
    if (key === '__setsysvib') { notify(T('请到手机系统设置中开启触感反馈或震动；星盒按钮震动会跟随系统开关。'), true); return; }
    if (key === '__checkupdate') { checkUpdate(true); return; }
    if (key === '__setsupport') { openExternalUrl('https://ifdian.net/a/StarBoxSC/plan'); return; }
    if (key === '__setkofi') { openExternalUrl('https://ko-fi.com/fuyoosc'); return; }
    if (key === '__setfeedback') { openExternalUrl(FEEDBACK_URL); return; }
    if (key === '__setclose_exit') { setDeskClosePolicy('exit', false); return; }
    if (key === '__setclose_tray') { setDeskClosePolicy('tray', false); return; }
    if (key === '__setclose_ask') { setDeskClosePolicy(S.closeRemember, !S.closeAsk); return; }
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
  if (S.overlays.notifSettings) S.overlays.notifSettings = false;
  if (key === '__preview') { enterPreview(); return; }
  if (key === '__settings') { if (S.preview) togglePreviewMode(); return; }
  if (key === '__setopen') { S.overlays.settings = true; S.setAt = Date.now(); S.setTabAt = Date.now(); S.setScroll = 0; S.overlays.lang = S.overlays.theme = S.overlays.cust = false; return; }
  if (key === '__lang') { S.overlays.lang = true; S.overlays.theme = S.overlays.cust = false; return; }
  if (key === '__theme') { S.overlays.theme = !S.overlays.theme; S.overlays.lang = S.overlays.cust = false; return; }
  if (key === '__link') { openLinkModal(); return; }
  if (key === '__notif' || key.startsWith('ndel:')) { return; }
  if (key === '__prev') { cyclePage(-1); return; }
  if (key === '__next') { cyclePage(1); return; }
  if (key === '__start') { oneKeyStartWeb(); return; }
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
    // Android 17.0.0: preview mode long-press exits preview; normal mode long-press opens SETTINGS
    // (never the game-connection sheet — that lives on the 游戏连接 button).
    S.lpFired = true; S.pressed = null; haptic(28);
    if (S.preview) exitPreview();
    else { S.overlays.settings = true; S.setAt = Date.now(); S.setTabAt = Date.now(); S.setScroll = 0; S.overlays.lang = S.overlays.theme = S.overlays.cust = false; }
    return;
  }
  if (key === '__notif') { S.lpFired = true; S.pressed = null; return; }
  if (key === '__setcustom') { S.lpFired = true; S.pressed = null; haptic(28); openCustomSoundPicker(); return; }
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
      S.lpFired = true; haptic(28); fireHold(sid); S.holdFired = true;
      if (S.holdPress && S.holdPress.id === sid) S.holdPress.fired = true;
      return;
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
  warmKeyAudio(); // 用户手势内立即唤醒音频，保证点击音效零延迟
  keepAwake();
  // boarding title card: swallow taps while it runs (no click-to-skip in 17.0.0 final)
  if (boardActiveWeb(Date.now())) { S.pressed = null; keepAwake(); return; }
  try { canvas.setPointerCapture(ev.pointerId); } catch (_) {}
  const p = vxy(ev), hit = hitAt(p.x, p.y);
  S.down = { x: p.x, y: p.y, ox: p.x, oy: p.y, hit, moved: false, scroll: null, at: Date.now() };
  S.lpFired = false; S.holdFired = false;
  // 17.0.6Beta v5：点击中心圈小光点 → 在其旁边显示对应成员 ID 3 秒
  if (!S.overlays.squad && !S.overlays.settings && !S.overlays.cust && !S.ringOpen && !(S.vb && S.vb.active)) {
    const did = orbitDotAt(p.x, p.y);
    if (did) { S.down.dotId = did; S.pressed = null; S.hold = null; return; }
  }
  // 17.0.6Beta adjust: squad overlay gestures — hold-to-talk radio, volume sliders, list drag-to-scroll
  if (S.overlays.squad) {
    const st = squadState();
    if (hit && hit.key === 'sq:radio:pttv') {
      st.pttVoxDown = true; S.pressed = null; S.hold = null; S.down.pttVox = true; haptic(14);
      squadRadioPost(st, { ptt: true });
      return;
    }
    if (hit && String(hit.key).indexOf('sq:slider:') === 0) {
      S.sqSliderDrag = hit.key; S.pressed = null; S.hold = null;
      squadSliderSet(st, hit.key, p.x);
      return;
    }
    if (st.room) S.down.sqScroll = { y: p.y, start: st.scrollTarget || 0 };
    else if (MOBILE_UI && st.formScrollMax > 0) S.down.sqScroll = { y: p.y, start: st.formScrollTarget || 0, form: true };
  }
  // scroll gesture inside customiser area
  if (S.overlays.cust && (!hit || !hit.key.startsWith('cust:'))) {
    S.down.scroll = { y: p.y, start: S.custScroll || 0, inPanel: p.x >= L.cust.x && p.x <= L.cust.x + L.cust.w && p.y >= L.cust.y && p.y <= L.cust.y + L.cust.h };
  }
  if (S.overlays.cust && hit && handleCustDown(hit, p.x, p.y)) return;
  if (S.overlays.settings && S.setTab === 2 && hit && (hit.key === '__setvol' || hit.key === '__sethaplvl')) {
    S.sliderDrag = hit.key; updateWebSlider(hit.key, p.x); S.pressed = null; S.down.sliding = true; return;
  }
  if (S.overlays.settings && S.setTab === 3) S.down.scrollSettings = { y: p.y, start: S.setScroll || 0 };
  // 配色页：按住色块可直接拖到「跟随飞船配色」区域上放下即设为玩家配色；不拖动则为点击选择船厂配色（无需长按）
  if (S.overlays.settings && S.setTab === 1 && hit && String(hit.key).startsWith('theme:') && hit.key !== 'theme:follow') {
    S.themeDrag = { key: hit.key.slice(6), x: p.x, y: p.y, ox: p.x, oy: p.y, at: Date.now(), active: true, moved: false, hot: false };
    S.pressed = hit.key; S.pressedAt = Date.now(); S.hold = hit;
    S.fx.press[hit.key] = S.pressedAt;
    clearTimeout(S.lpTimer);
    return;
  }
  S.pressed = hit ? hit.key : null; S.pressedAt = Date.now(); S.hold = hit;
  if (hit) S.fx.press[hit.key] = S.pressedAt;
  clearTimeout(S.lpTimer);
  // 17.0.6Beta adjust: long-press the centre ring → voice bubble (short tap still opens the voice ring)
  if (hit && hit.key === '__ringcenter') {
    S.down.vb = true;
    S.vbTimer = setTimeout(() => {
      if (S.down && S.down.vb && !S.down.moved) { S.vbTimer = 0; vbBegin(); }
    }, 460);
  }
  // 表情按钮：按下即可直接拖拽（无需长按）；不拖动时松开仍是普通点击
  if (hit && hit.long === 'emote') {
    const rid = String(hit.key).replace(/^emote:/, '');
    S.emoteDrag = { id: rid, x: p.x, y: p.y, ox: p.x, oy: p.y, startedAt: Date.now(), moved: false, hoverMode: null, hoverIdx: -1, overCenter: false };
  }
  if (hit && hit.long === 'slot') {
    const hid = hit.slotMode === 'ship' ? sideIds('ship', S.page)[hit.slotIdx] : S.slotsPlayer[hit.slotIdx];
    if (hid && HOLD_ACTION_WEBS[hid]) { S.holdPress = { id: hid, at: Date.now(), active: true, fired: false }; haptic(18); }
  }
  if (hit && (hit.long === 'slot' || hit.long === 'notif' || hit.long === 'link' || hit.key === '__settings')) {
    S.lpTimer = setTimeout(() => { if (S.pressed === hit.key) longPressAction(); }, 520);
  }
}
function onPointerMove(ev) {
  if (!S.down) return;
  ev.preventDefault();
  const p = vxy(ev);
  S.down.x = p.x; S.down.y = p.y;
  if (S.sqSliderDrag) { squadSliderSet(squadState(), S.sqSliderDrag, p.x); return; }
  if (S.down.vb) {
    if (!(S.vb && S.vb.active) && Math.hypot(p.x - S.down.ox, p.y - S.down.oy) > 14) {
      if (S.vbTimer) { clearTimeout(S.vbTimer); S.vbTimer = 0; }
      S.down.moved = true; clearTimeout(S.lpTimer);
    }
    return;
  }
  if (S.down.sqScroll) {
    const dy = S.down.sqScroll.y - p.y;
    if (!S.down.moved && Math.abs(dy) > 9) { S.down.moved = true; clearTimeout(S.lpTimer); S.pressed = null; haptic(6); }
    if (S.down.moved) {
      const st = squadState();
      if (S.down.sqScroll.form) st.formScrollTarget = clamp(S.down.sqScroll.start + dy, 0, st.formScrollMax || 0);
      else st.scrollTarget = clamp(S.down.sqScroll.start + dy, 0, st.scrollMax || 0);
    }
    return;
  }
  if (S.sliderDrag) { updateWebSlider(S.sliderDrag, p.x); return; }
  if (S.themeDrag) {
    const td = S.themeDrag;
    if (!td.moved && Math.hypot(p.x - td.ox, p.y - td.oy) > 8) { td.moved = true; haptic(14); }
    if (!td.moved) return;
    td.x = p.x; td.y = p.y;
    const pt = L.setThemePlayerR;
    const hot = !!(pt && p.x >= pt.x && p.x <= pt.x + pt.w && p.y >= pt.y && p.y <= pt.y + pt.h);
    if (hot && !td.hot) haptic(8);
    td.hot = hot;
    return;
  }
  if (!S.down.moved && Math.hypot(p.x - S.down.ox, p.y - S.down.oy) > 10) { S.down.moved = true; if (S.emoteDrag || S.custDrag) { clearTimeout(S.lpTimer); } }
  if (S.down.scrollSettings && S.down.moved) {
    const dy = S.down.scrollSettings.y - p.y;
    if (Math.abs(dy) > 7) S.setScroll = clamp(S.down.scrollSettings.start + dy, 0, S.setScrollMax || 900);
    if (Math.abs(dy) > 7) { clearTimeout(S.lpTimer); S.pressed = null; }
    return;
  }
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
    const d = S.emoteDrag;
    if (!d.moved) {
      if (Math.hypot(p.x - d.ox, p.y - d.oy) <= 8) return;
      d.moved = true; clearTimeout(S.lpTimer); S.pressed = null; haptic(14);
    }
    d.x = p.x; d.y = p.y;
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
  if (d && d.dotId) {
    // v5：光点点按 → 显示成员 ID 3 秒
    if (!d.moved) {
      const orb = S.squad && S.squad.orbit;
      if (orb) { orb.label = { id: d.dotId, until: Date.now() + ORBIT_LABEL_MS }; haptic(10); }
    }
    return;
  }
  // 17.0.6Beta adjust: voice bubble release / radio hold / squad slider / squad list scroll
  if (d && d.vb) {
    if (S.vbTimer) { clearTimeout(S.vbTimer); S.vbTimer = 0; }
    const v = S.vb;
    if (v && v.active && v.state === 'listening') { vbEnd(); return; }
    if (v && v.active) return;          // long press already fired: never also toggle the ring
    if (S.lpFired) return;
    // short tap → fall through, normal click toggles the ring
  }
  if (d && d.pttVox) { const st = squadState(); st.pttVoxDown = false; squadRadioPost(st, { ptt: false }); return; }
  if (S.sqSliderDrag) {
    const sk = S.sqSliderDrag; S.sqSliderDrag = null; const st = squadState();
    if (sk === 'sq:slider:mic') squadRadioPost(st, { micVolume: st.radio.micVolume }); else squadRadioPost(st, { speakerVolume: st.radio.speakerVolume });
    return;
  }
  if (d && d.sqScroll && d.moved) { S.pressed = null; return; }
  if (S.holdPress) { const hp0 = S.holdPress; S.holdPress = null; if (hp0.id) clearTimeout(S.lpTimer); return; }
  if (S.themeDrag) {
    const td = S.themeDrag; S.themeDrag = null; S.pressed = null;
    const pt = L.setThemePlayerR;
    const over = !!(pt && d.x >= pt.x && d.x <= pt.x + pt.w && d.y >= pt.y && d.y <= pt.y + pt.h);
    if (td.moved) { if (over) { haptic(16); setPlayerThemeWeb(td.key); } }
    else { try { playKeyTone(S.fb.sound); } catch (_) {} chooseTheme(td.key); }
    return;
  }
  if (S.sliderDrag) { const sk = S.sliderDrag; S.sliderDrag = null; saveFeedback(); if (sk === '__setvol') playKeyTone(S.fb.sound); else haptic(16); return; }
  if (S.custDrag) { applyCustDrop(); S.custDrag = null; S.pressed = null; return; }
  if (S.emoteDrag) {
    const ed = S.emoteDrag;
    if (ed.moved) { finishEmoteDrag(); S.pressed = null; return; }
    S.emoteDrag = null;   // 没拖动 → 走普通点击（播放表情），由下面的 fireClick 处理
  }
  const key = S.pressed; S.pressed = null;
  // 自定义音效：必须在 pointerup 用户手势内触发文件选择器（长按 ≥480ms 设置；普通点按播放）
  if (key === '__setcustom' && !d.moved && S.overlays.settings && S.setTab === 2 && Date.now() - (d.at || Date.now()) >= 480) {
    S.lpFired = true; haptic(28); openCustomSoundPicker(); return;
  }
  if (S.holdFired) { S.holdFired = false; return; }
  if (S.lpFired) return;
  if (key && !d.moved) {
    // ensure release is on same target
    const hit = d.hit;
    if (hit && hit.key === key && !(S.overlays.cust && !key.startsWith('cust') && key !== '__custclose')) fireClick(key, hit);
    else if (key === 'emote_drop_center') fireClick(key, hit);
  }
}
function onPointerCancel() {
  clearTimeout(S.lpTimer);
  if (S.vbTimer) { clearTimeout(S.vbTimer); S.vbTimer = 0; }
  if (S.vb && S.vb.active && S.vb.state === 'listening') vbEnd();
  if (S.sqSliderDrag) S.sqSliderDrag = null;
  if (S.squad && S.squad.pttVoxDown) { S.squad.pttVoxDown = false; squadRadioPost(S.squad, { ptt: false }); }
  S.themeDrag = null; S.down = null; S.pressed = null; S.custDrag = null; S.emoteDrag = null; S.sliderDrag = null; S.holdPress = null;
}

// ------------------------------------------------------------------ AI 大脑 modal (VerseCopilot optional)
function openAiModal() {
  const v = S.voice, b = (v.settings && v.settings.ai_brain) || {};
  v.modalOpen = true;
  const draft = v.aiDraft || {};
  $('aiKey').value = draft.api_key || '';
  $('aiBase').value = draft.base_url || b.base_url || 'https://api.deepseek.com';
  $('aiModel').value = draft.model || b.model || 'deepseek-flash';
  const configured = !!b.configured;
  const pill = $('aiStatusPill');
  pill.textContent = configured ? '已接入' : '未接入';
  pill.className = 'voice-pill' + (configured ? ' on' : '');
  $('aiKeyHint').textContent = configured ? (T('已保存 ') + ' ' + (b.key_hint || '') + ' ' + T('（留空则保持不变）')) : T('未保存 · 留空将继续无 AI 使用');
  $('aiErr').hidden = true;
  $('aiNote').textContent = voiceIsLocalMode()
    ? '当前为预览/未连接桥接：Key 只保留在本次会话，连接桥接后写入电脑端配置；不接入也能正常播报。'
    : 'Key 将通过 StarBoxV 单桥接保存到电脑端 VerseCopilot 配置，手机端不回显明文；不接入也能正常播报。';
  $('aiClear').disabled = !configured;
  $('aiModal').hidden = false;
  setTimeout(() => { try { $('aiKey').focus(); } catch (_) {} }, 80);
}
function closeAiModal() {
  if (S.voice) S.voice.modalOpen = false;
  const m = $('aiModal'); if (m) m.hidden = true;
}
function aiShowErr(msg) { const e = $('aiErr'); if (!e) return; if (msg) { e.textContent = msg; e.hidden = false; } else e.hidden = true; }
function aiSetBusy(busy) { ['aiSaveTest', 'aiSaveOnly', 'aiClear', 'aiCancel'].forEach(id => { const el = $(id); if (el) el.disabled = busy || (id === 'aiClear' && !(S.voice.settings.ai_brain || {}).configured); }); }
function aiPendingEnsure() {
  const v = S.voice;
  if (!v.pending) v.pending = { settings: {}, alerts: {}, preset: null, ai: false };
  v.pending.ai = true; v.localPending = true;
}
function aiSaveBrain(doTest) {
  const v = S.voice, b = v.settings.ai_brain || {};
  const key = $('aiKey').value.trim();
  const base = $('aiBase').value.trim() || 'https://api.deepseek.com';
  const model = $('aiModel').value.trim() || 'deepseek-flash';
  if (!/^https?:\/\//i.test(base)) { aiShowErr('接口地址必须以 http:// 或 https:// 开头'); return; }
  if (!key && !b.configured && !(v.aiDraft && v.aiDraft.api_key)) { aiShowErr('请输入 API Key；也可以点「取消」继续无 AI 使用。'); return; }
  aiShowErr('');
  if (voiceIsLocalMode()) {
    const draft = { base_url: base, model };
    if (key) draft.api_key = key;
    v.aiDraft = draft;
    v.settings.ai_brain = {
      configured: !!(key || b.configured), key_hint: key ? voiceMaskKey(key) : (b.key_hint || ''),
      base_url: base, model
    };
    aiPendingEnsure();
    saveVoiceStore();
    closeAiModal();
    notify(S.preview ? T('AI 大脑设置已暂存本机 · 连接桥接后写入电脑') : T('AI 大脑设置已暂存本机'), true);
    return;
  }
  const body = { base_url: base, model, test: !!doTest };
  if (key) body.api_key = key;
  aiSetBusy(true);
  $('aiNote').textContent = doTest ? '正在保存并测试 AI 大脑连接，请稍候…' : '正在保存 AI 大脑配置…';
  voicePost('/api/voice/ai', body, 30000).then(res => {
    if (!res || res.ok === false) throw new Error((res && res.error) || T('保存失败'));
    v.aiDraft = null;
    const needSync = v.localPending;
    if (!needSync) { v.pending = null; }
    voiceMergeState(res);
    saveVoiceStore();
    closeAiModal();
    notify(res.message || T('AI 大脑已更新'), res.test_ok !== false);
    if (needSync) voiceSyncPending();
  }).catch(err => {
    aiSetBusy(false);
    aiShowErr(T('保存失败') + '：' + (err.message || String(err)));
  });
}
function aiClearBrain() {
  const v = S.voice, b = v.settings.ai_brain || {};
  aiShowErr('');
  if (voiceIsLocalMode()) {
    v.aiDraft = { clear: true };
    v.settings.ai_brain = { configured: false, key_hint: '', base_url: b.base_url || 'https://api.deepseek.com', model: b.model || 'deepseek-flash' };
    aiPendingEnsure(); saveVoiceStore(); closeAiModal();
    notify(T('已断开 AI 大脑（本机暂存）· 基础播报不受影响'), true);
    return;
  }
  aiSetBusy(true);
  voicePost('/api/voice/ai', { clear: true, test: false }, 18000).then(res => {
    if (!res || res.ok === false) throw new Error((res && res.error) || T('操作失败'));
    v.aiDraft = null;
    const needSync = v.localPending;
    if (!needSync) { v.pending = null; }
    voiceMergeState(res); saveVoiceStore(); closeAiModal();
    notify(res.message || T('已断开 AI 大脑，本地播报仍可正常使用'), true);
    if (needSync) voiceSyncPending();
  }).catch(err => { aiSetBusy(false); aiShowErr(T('操作失败') + '：' + (err.message || String(err))); });
}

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
function applyDesktopWindowChrome(full, max) {
  const html = document.documentElement;
  html.classList.toggle('desk-full', !!full);
  html.classList.toggle('desk-max', !!max && !full);
  try { fitLinkPanelScale(); } catch (_) {}
  setTimeout(() => { try { resizeCanvas(); } catch (_) {} }, 0);
  setTimeout(() => { try { resizeCanvas(); } catch (_) {} }, 220);
}
function deskEdgeDir(x, y) {
  const w = window.innerWidth, h = window.innerHeight, t = 6;
  const nativeTb = !!(window.StarBoxDesktop && window.StarBoxDesktop.nativeTitlebar);
  // 原生标题栏负责上边/上角缩放；WebView 区域只负责左右与下边
  if (nativeTb) {
    const l = x <= t, r = x >= w - t, b = y >= h - t;
    if (!(l || r || b)) return '';
    let d = '';
    if (b) d += 'bottom';
    if (l) d += 'left'; else if (r) d += 'right';
    return d;
  }
  const l = x <= t, r = x >= w - t, tp = y <= t, b = y >= h - t;
  if (!(l || r || tp || b)) return '';
  let d = '';
  if (tp) d += 'top'; else if (b) d += 'bottom';
  if (l) d += 'left'; else if (r) d += 'right';
  return d;
}
function deskEdgeCursor(d) {
  if (d === 'left' || d === 'right') return 'ew-resize';
  if (d === 'top' || d === 'bottom') return 'ns-resize';
  if (d === 'topleft' || d === 'bottomright') return 'nwse-resize';
  if (d === 'topright' || d === 'bottomleft') return 'nesw-resize';
  return '';
}
function syncDeskClosePolicy(cp) {
  if (!cp) return;
  if (typeof cp.ask === 'boolean') S.closeAsk = cp.ask;
  if (cp.action === 'exit' || cp.action === 'tray') S.closeRemember = cp.action;
  else if (cp.action === '') S.closeRemember = '';
}
function setDeskClosePolicy(action, ask) {
  S.closeRemember = (action === 'exit' || action === 'tray') ? action : S.closeRemember;
  S.closeAsk = !!ask;
  applyCurrentTheme(false);
  try { if (window.StarBoxDesktop && typeof window.StarBoxDesktop.setClosePolicy === 'function') window.StarBoxDesktop.setClosePolicy({ action: S.closeRemember || '', ask: S.closeAsk }); } catch (_) {}
}
function initDesktopChrome() {
  if (!DESKTOP) return;
  const api = window.StarBoxDesktop || null;
  const html = document.documentElement;
  if (api && api.nativeTitlebar) html.classList.add('desk-native');
  try { syncDeskClosePolicy(api && api.closePolicy); } catch (_) {}
  window.addEventListener('starbox-desktop-close-policy', e => { try { syncDeskClosePolicy(e.detail); applyCurrentTheme(true); } catch (_) {} });
  applyDesktopWindowChrome(!!(api && api.fullscreen), !!(api && api.maximized));
  const drag = $('dtbDrag');
  if (drag) {
    let lastDown = 0;
    drag.addEventListener('pointerdown', e => {
      if (e.button !== 0) return;
      e.preventDefault();
      const now = Date.now();
      if (now - lastDown < 340) {
        lastDown = 0;
        try { api && api.toggleMaximize && api.toggleMaximize(); } catch (_) {}
        return;
      }
      lastDown = now;
      try { api && api.drag && api.drag(); } catch (_) {}
    });
  }
  const bind = (id, fn) => { const el = $(id); if (el) el.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); try { if (api && api[fn]) api[fn](); } catch (_) {} }); };
  bind('dtbMin', 'minimize');
  bind('dtbMax', 'toggleMaximize');
  bind('dtbClose', 'close');
  // 无边框窗口：在画布 / 页面四边四角按下时，交给原生窗口缩放循环
  window.addEventListener('pointerdown', e => {
    if (!api || !api.resize || e.button !== 0 && e.pointerType === 'mouse') return;
    if (S.deskFull || api.fullscreen || api.maximized) return;
    if (e.target && e.target.closest && e.target.closest('.dtb-btns')) return;
    const d = deskEdgeDir(e.clientX, e.clientY);
    if (!d) return;
    e.preventDefault(); e.stopPropagation();
    try { api.resize(d); } catch (_) {}
  }, true);
  window.addEventListener('pointermove', e => {
    if (!api || S.deskFull || api.fullscreen || api.maximized) { if (html.style.cursor) html.style.cursor = ''; return; }
    if (e.target && e.target.closest && e.target.closest('.dtb-btns')) { if (html.style.cursor) html.style.cursor = ''; return; }
    const cur = deskEdgeCursor(deskEdgeDir(e.clientX, e.clientY));
    if (html.style.cursor !== cur) html.style.cursor = cur;
  }, true);
  window.addEventListener('starbox-desktop-window', e => {
    const full = !!(e.detail && e.detail.full), max = !!(e.detail && e.detail.maximized);
    S.deskFull = full;
    applyDesktopWindowChrome(full, max);
  });
  // WebView2 内键盘事件不一定冒泡到 WinForms；F11 全屏 / Esc 退出全屏由页面直接转发
  document.addEventListener('keydown', e => {
    if (e.key === 'F11') {
      e.preventDefault();
      try { api && api.toggleFullscreen && api.toggleFullscreen(); } catch (_) {}
    } else if (e.key === 'Escape' && S.deskFull && $('linkModal').hidden) {
      e.preventDefault();
      try { api && api.toggleFullscreen && api.toggleFullscreen(); } catch (_) {}
    }
  });
}
function init() {
  restoreLink();
  // 桥接心跳看门狗：SSE 在部分 WebView2 版本里不会及时触发 error，只要 6 秒收不到任何事件就判定桥接已关闭
  try {
    setInterval(() => {
      if (S.connected && !S.preview && S.lastStreamAt && Date.now() - S.lastStreamAt > 6000) {
        try { doDisconnect('heartbeat-timeout'); } catch (_) {}
      }
    }, 1000);
  } catch (_) {}
  S.bootStart = 0;
  S.bootSignaled = false; S.bootDone = false; S.bootStarted = false;
  // 原生桌面壳显示窗口后调用；普通网页/移动端没有原生壳，直接在首帧开始官方开场动画
  if (!(window.chrome && window.chrome.webview && window.StarBoxDesktop)) {
    S.bootStarted = true; S.bootStart = Date.now();
  }
  window.__sbStartBoot = function () {
    S.bootStart = Date.now(); S.bootStarted = true; S.bootDone = false;
    try { draw(Date.now()); } catch (_) {}
  };
  // 再加一端：新实例优先读取命令行带过来的 spawncfg（跨 WebView2 进程可靠），旧 localStorage 标记作为兜底
  try {
    let cfg = null;
    try { const ucfg = new URLSearchParams(location.search).get('spawncfg'); if (ucfg) cfg = JSON.parse(ucfg); } catch (_) {}
    if (!cfg) {
      const rawCfg = localStorage.getItem('sb_spawn_cfg');
      if (rawCfg) { const c = JSON.parse(rawCfg); if (c && Date.now() - c.t < 15000) cfg = c; localStorage.removeItem('sb_spawn_cfg'); }
    }
    if (cfg) {
      if (cfg.page !== undefined) S.page = clamp(cfg.page | 0, 0, 3);
      if (cfg.playerPage !== undefined) S.playerPage = Math.max(0, cfg.playerPage | 0);
      if (cfg.themeKey && BRAND_MAP[cfg.themeKey]) S.themeKey = cfg.themeKey;
      if (typeof cfg.followTheme === 'boolean') S.followTheme = cfg.followTheme;
      if (cfg.playerThemeKey && BRAND_MAP[cfg.playerThemeKey]) S.playerThemeKey = cfg.playerThemeKey;
      if (cfg.preview) { S.preview = true; S.previewMode = cfg.previewMode === 'player' ? 'player' : 'ship'; }
      if (cfg.settings) { S.overlays.settings = true; S.setAt = Date.now(); S.setTabAt = Date.now(); S.setScroll = 0; S.setTab = Math.max(0, cfg.setTab | 0); }
    }
  } catch (_) {}
  S.fb = Object.assign({ sound: 1, haptic: true, level: 60, volume: 80, source: 'device', customName: '' }, stored.fb || {});
  if (S.fb.sound !== 5) S.fb.sound = clamp(S.fb.sound | 0, 0, 4);
  if (S.fb.source !== 'pc' && S.fb.source !== 'device' && S.fb.source !== '') S.fb.source = 'device';
  if (typeof loadCustomSoundBlob === 'function') setTimeout(() => { try { loadCustomSoundBlob(); } catch (_) {} }, 60);
S.fb.level = S.fb.level <= 2 ? (S.fb.level === 0 ? 35 : S.fb.level === 1 ? 60 : 90) : clamp(Math.round(S.fb.level), 0, 100);
S.fb.volume = clamp(Math.round(S.fb.volume === undefined ? 80 : S.fb.volume), 0, 100);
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
  // 17.0.6Beta adjust: never leave the radio transmitting / voice recognition listening when the pointer leaves the canvas
  canvas.addEventListener('pointerleave', () => {
    try {
      if (S.down && S.down.vb) {
        if (S.vbTimer) { clearTimeout(S.vbTimer); S.vbTimer = 0; }
        if (S.vb && S.vb.active && S.vb.state === 'listening') vbEnd();
      }
      if (S.squad && S.squad.pttVoxDown) { S.squad.pttVoxDown = false; squadRadioPost(S.squad, { ptt: false }); }
    } catch (_) {}
  });
  canvas.addEventListener('pointercancel', onPointerCancel, { passive: false });
  // 17.0.4-r2 exe 桌面鼠标悬停：记录指针位置，统一绘制“待点击”边框高亮
  canvas.addEventListener('pointermove', ev => {
    if (ev.pointerType !== 'mouse') { if (S.mouse && S.mouse.inside) S.mouse.inside = false; return; }
    const p = vxy(ev); S.mouse = { x: p.x, y: p.y, inside: true };
  }, { passive: true });
  canvas.addEventListener('pointerleave', () => { if (S.mouse) S.mouse.inside = false; });
  canvas.addEventListener('contextmenu', e => e.preventDefault());
  canvas.addEventListener('wheel', (e) => {
    // 17.0.6Beta adjust: squad member list scrolls with the mouse wheel on desktop
    if (S.overlays.squad) {
      const st = squadState();
      const dy = (e.deltaMode === 1 ? e.deltaY * 32 : (e.deltaMode === 2 ? e.deltaY * 600 : e.deltaY));
      if (st.room) {
        e.preventDefault();
        st.scrollTarget = clamp((st.scrollTarget || 0) + dy / Math.max(0.35, S.scale || 1), 0, st.scrollMax || 0);
        st.scroll = st.scrollTarget;
      } else if (MOBILE_UI && st.formScrollMax > 0) {
        e.preventDefault();
        st.formScrollTarget = clamp((st.formScrollTarget || 0) + dy / Math.max(0.35, S.scale || 1), 0, st.formScrollMax || 0);
      }
      return;
    }
    if (S.overlays.settings) {
      // 设置页：鼠标滚轮上下滚动（关于星盒长页面），所有栏目都响应
      if (S.setTab !== 3) return;
      e.preventDefault();
      const dy = (e.deltaMode === 1 ? e.deltaY * 32 : (e.deltaMode === 2 ? e.deltaY * 600 : e.deltaY));
      S.setScroll = clamp((S.setScroll || 0) + dy / Math.max(0.35, S.scale || 1), 0, S.setScrollMax || 900);
      return;
    }
    if (!S.overlays.cust) return;
    e.preventDefault();
    const dy = (e.deltaMode === 1 ? e.deltaY * 32 : (e.deltaMode === 2 ? e.deltaY * 600 : e.deltaY));
    S.custScroll = clamp((S.custScroll || 0) + dy / Math.max(0.35, S.scale || 1), 0, Math.max(0, S.custScrollMax || 0));
  }, { passive: false });
  // DOM modals
  $('linkCancel').onclick = closeLinkModal;
  // 17.0.6Beta adjust: 点击外侧模糊区域不再关闭游戏连接菜单 —— 仅「关闭」按钮或连接成功后自动关闭
  $('linkOk').onclick = async () => {
    const host = normalizeLinkHost($('inHost').value);
    const token = $('inToken').value.trim();
    const pass = $('inPass').value.trim();
    if (!token) { setLinkFeedback(T('请输入配对码'), 'err'); try { $('inToken').focus(); } catch (_) {} return; }
    const btn = $('linkOk'); btn.disabled = true; setLinkFeedback(T('正在连接…'), 'warn');
    S.introShown = false;
    try {
      await saveLink(host, token, pass);
      closeLinkModal();
      notify(T('正在连接桥接…'), true);
    } catch (err) {
      const code = String((err && err.message) || '');
      const msg = code === 'pair' ? T('配对码无效，请核对游戏电脑桥接窗口里的 6 位配对码')
        : code === 'host' ? T('请填写游戏电脑的桥接地址，例如 192.168.1.20:8787')
        : code === 'unreachable' ? T('无法连接桥接，请检查桥接地址、同一 Wi‑Fi 与防火墙')
        : T('连接失败') + '：' + code;
      setLinkFeedback(msg, 'err');
    } finally {
      btn.disabled = false;
    }
  };
  ['inHost', 'inPass', 'inToken'].forEach(id => {
    $(id).addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); $('linkOk').click(); } });
  });
  // 17.0.4-r2 小眼睛：显示 / 隐藏遥测口令与配对码
  document.querySelectorAll('.link-eye').forEach(btn => {
    const stop = e => { try { e.preventDefault(); e.stopPropagation(); } catch (_) {} };
    btn.addEventListener('pointerdown', stop);
    btn.addEventListener('mousedown', stop);
    btn.addEventListener('click', e => {
      stop(e);
      const id = btn.getAttribute('data-target'), inp = id && $(id);
      if (!inp) return;
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      btn.classList.toggle('on', show);
      try { inp.focus({ preventScroll: true }); const p = inp.value.length; inp.setSelectionRange(p, p); } catch (_) {}
    });
  });
  // 17.0.4-r2 点击已输入内容的中间即可定位光标（触屏 WebView 默认常把光标放到末尾）
  const caretFromPoint = (inp, clientX) => {
    try {
      const cs = getComputedStyle(inp), rect = inp.getBoundingClientRect();
      const span = document.createElement('span');
      span.style.cssText = 'position:fixed;left:-9999px;top:0;visibility:hidden;white-space:pre;font-family:' + cs.fontFamily + ';font-size:' + cs.fontSize + ';font-weight:' + cs.fontWeight + ';letter-spacing:' + cs.letterSpacing + ';';
      document.body.appendChild(span);
      const text = inp.type === 'password' ? '\u2022'.repeat(inp.value.length) : inp.value;
      const x = clientX - rect.left - (parseFloat(cs.paddingLeft) || 0);
      let idx = 0;
      if (x > 0) {
        let prev = 0; idx = text.length;
        for (let i = 1; i <= text.length; i++) {
          span.textContent = text.slice(0, i);
          const w = span.getBoundingClientRect().width;
          if (w >= x) { idx = (w - x <= x - prev) ? i : i - 1; break; }
          prev = w;
        }
      }
      span.remove();
      return Math.max(0, Math.min(text.length, idx));
    } catch (_) { return null; }
  };
  ['inHost', 'inPass', 'inToken'].forEach(id => {
    const inp = $(id); if (!inp) return;
    inp.addEventListener('pointerdown', e => {
      if (e.pointerType === 'mouse') return; // 桌面鼠标由浏览器原生定位/拖选，保持完整选择能力
      if (e.button !== 0) return;
      const idx = caretFromPoint(inp, e.clientX);
      if (idx === null) return;
      e.preventDefault();
      try { inp.focus({ preventScroll: true }); inp.setSelectionRange(idx, idx); } catch (_) {}
    }, true);
    // 点击文字区域而不是输入框内部时，也按点击位置放置光标
    inp.addEventListener('click', e => {
      if (e.pointerType === 'mouse') return;
      const idx = caretFromPoint(inp, e.clientX);
      if (idx !== null) { try { inp.focus({ preventScroll: true }); inp.setSelectionRange(idx, idx); } catch (_) {} }
    });
  });
  document.addEventListener('keydown', e => {
    if (e.key === 'Escape' && !$('linkModal').hidden) { e.preventDefault(); closeLinkModal(); }
    else if (e.key === 'Escape' && S.overlays.squad && !(document.activeElement && String(document.activeElement.id || '').indexOf('sq_') === 0)) {
      e.preventDefault(); S.overlays.squad = false; squadHideInputs();
    }
  });
  // 17.0.6Beta: squad input overlay — real <input> elements positioned over the canvas fields
  ['room', 'host', 'code', 'invite'].forEach(f => {
    const el = $('sq_' + f); if (!el) return;
    el.addEventListener('input', () => {
      let v = el.value;
      if (f === 'code') { v = v.replace(/\D/g, '').slice(0, 6); if (el.value !== v) el.value = v; }
      else if (f === 'invite') { v = v.replace(/\s+/g, ''); if (el.value !== v) el.value = v; }
      else if (f === 'host') { v = v.replace(/\s+/g, ''); if (el.value !== v) el.value = v; }
      if (f === 'invite' && v) { v = v.slice(0, 2048); }
      const st = squadState(); st.form[f] = v; if (st.errorMsg) st.errorMsg = ''; saveSquadForm();
    });
    el.addEventListener('focus', () => { S.squadFocus = f; try { if (el.setSelectionRange) { const n = el.value.length; el.setSelectionRange(n, n); } } catch (_) {} });
    el.addEventListener('blur', () => { if (S.squadFocus === f) S.squadFocus = ''; });
    el.addEventListener('keydown', ev => {
      if (ev.key === 'Enter') { ev.preventDefault(); try { el.blur(); } catch (_) {} if (f === 'room') squadCreate(); else squadJoin(); }
      else if (ev.key === 'Escape') { ev.preventDefault(); try { el.blur(); } catch (_) {} S.overlays.squad = false; squadHideInputs(); }
      else if (ev.key === 'Tab') { ev.preventDefault(); const order = ['room', 'host', 'code', 'invite']; const cur = order.indexOf(f); const nx = $('sq_' + order[(cur + 1) % order.length]); try { if (nx && nx.style.display !== 'none') nx.focus({ preventScroll: true }); } catch (_) {} }
    });
  });
  window.addEventListener('blur', () => { try { if (S.squad && S.squad.pttVoxDown) { S.squad.pttVoxDown = false; squadRadioPost(S.squad, { ptt: false }); } if (S.vb && S.vb.active && S.vb.state === 'listening') vbEnd(); } catch (_) {} });
  document.addEventListener('visibilitychange', () => { try { if (document.hidden && S.squad && S.squad.pttVoxDown) { S.squad.pttVoxDown = false; squadRadioPost(S.squad, { ptt: false }); } } catch (_) {} });
  // AI 大脑（VerseCopilot）弹层
  $('aiCancel').onclick = closeAiModal;
  $('aiModal').onclick = e => { if (e.target === $('aiModal')) closeAiModal(); };
  $('aiSaveTest').onclick = () => aiSaveBrain(true);
  $('aiSaveOnly').onclick = () => aiSaveBrain(false);
  $('aiClear').onclick = aiClearBrain;
  $('aiKey').addEventListener('keydown', e => { if (e.key === 'Enter') aiSaveBrain(true); });
  $('installClose').onclick = () => { $('installModal').hidden = true; };
  $('installFullscreen').onclick = () => { $('installModal').hidden = true; toggleFullscreen(); };
  $('installModal').onclick = e => { if (e.target === $('installModal')) $('installModal').hidden = true; };
  $('updateYes').onclick = () => {
    const info = S.updateInfo; $('updateModal').hidden = true;
    if (info && info.reload) { location.reload(); return; }
    const u = info && info.url;
    if (!u) { checkUpdate(true); return; }
    openExternalUrl(u);
  };
  $('updateNo').onclick = () => { if (S.updateInfo) localStorage.setItem('update_skip_version', S.updateInfo.version); $('updateModal').hidden = true; };
  window.addEventListener('appinstalled', () => { notify(T('已安装到桌面'), true); });
  if (DESKTOP) {
    try { if (window.StarBoxDesktop) S.deskFull = !!window.StarBoxDesktop.fullscreen; } catch (_) {}
    initDesktopChrome();
    window.addEventListener('starbox-desktop-fullscreen', (e) => {
      try { S.deskFull = !!(e.detail && e.detail.full); } catch (_) {}
      const mx = !!(e.detail && e.detail.maximized);
      applyDesktopWindowChrome(S.deskFull, mx);
      try { notifyEssential(S.deskFull ? T('已进入全屏') : T('已退出全屏'), false); } catch (_) {}
      // fullscreen changes the canvas size/DPR: re-layout and repaint immediately so the UI never blanks
      setTimeout(() => { try { resizeCanvas(); } catch (_) {} }, 30);
      setTimeout(() => { try { resizeCanvas(); } catch (_) {} }, 260);
    });
  }
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { keepAwake(); resizeCanvas(); } });
  if (HARMONY) document.body.classList.add('harmony');
  if (window.matchMedia('(display-mode: standalone)').matches || navigator.standalone) document.body.classList.add('standalone');
  // service worker + manifest head already static
  document.addEventListener('visibilitychange', () => { if (!document.hidden && !S.connected && S.token) connectStream(); });
window.addEventListener('focus', () => { if (!S.connected && S.token) connectStream(); });
if ('serviceWorker' in navigator && !/[?&]nosw=1/.test(location.search) && (location.protocol === 'https:' || location.hostname === '127.0.0.1' || location.hostname === 'localhost')) {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
  // 自动检查更新 once (if not preview)
  setTimeout(() => { if (S.token) checkUpdate(false); }, 5000);
  // 星声语音状态轮询（单桥接；预览模式只读本机设置，不轮询）
  setInterval(() => { if (!S.preview && S.token && S.connected) refreshVoiceState(false); }, 1800);
  // first paint. 17.0.0 final: the render loop is paced to a steady 60 fps instead of chasing the
  // panel refresh rate. On 144/240/300 Hz laptop panels the old loop painted 3–5x more frames than
  // needed, which saturates the WebView2 compositor in fullscreen (4K / 2560×1600) and shows up as
  // stutter even though one frame only costs a few ms. The accumulator below keeps an exact 60 Hz
  // cadence on every refresh rate; the cost watchdog still lowers the backing-store resolution a
  // notch only when a real frame exceeds the 16.7 ms budget, and raises it back when there is room.
  let costAvg = 0, qualityAt = 0, lastTick = 0, frameAcc = 0;
  const FRAME_MS = 1000 / 60;
  const loop = (now) => {
    requestAnimationFrame(loop);
    if (!lastTick) { lastTick = now; frameAcc = FRAME_MS; }
    const dt = now - lastTick; lastTick = now;
    frameAcc += Math.min(Math.max(dt, 0), 120);
    if (frameAcc < FRAME_MS * 0.9) return;            // not due yet → skip this vsync tick
    frameAcc = Math.min(frameAcc - FRAME_MS, FRAME_MS); // consume one frame, cap the backlog
    if (typeof document !== 'undefined' && document.hidden) return;
    S.lastRaf = Date.now();
    const t0 = performance.now();
    try { draw(Date.now()); }
    catch (e) {
      // one bad frame must never kill the render loop or leave the canvas blank
      try { if (window.__sbDrawErr !== String(e)) { window.__sbDrawErr = String(e); console.error('[StarBox draw]', e); } } catch (_) {}
      try { if (ctx.reset) ctx.reset(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; } catch (_) {}
    }
    const cost = performance.now() - t0;
    costAvg = costAvg ? costAvg * 0.9 + cost * 0.1 : cost;
    try { window.__sbPerf = { costAvg: Math.round(costAvg * 100) / 100, quality: S.quality || 1, cssW: innerWidth, cssH: innerHeight, canvasW: canvas.width, canvasH: canvas.height, dpr: S.dpr }; } catch (_) {}
    if (now - qualityAt > 1500) {
      const q = S.quality || 1;
      if (costAvg > 11 && q > 0.55) { S.quality = Math.max(0.55, q - 0.1); qualityAt = now; resizeCanvas(); }
      else if (costAvg < 6 && q < 1) { S.quality = Math.min(1, q + 0.1); qualityAt = now; resizeCanvas(); }
    }
  };
  // WebView2 在窗口隐藏期间可能暂停 requestAnimationFrame；开场动画用 16ms 定时器兜底驱动，确保窗口显示后中心圈动画必定正常推进
  const bootFallback = setInterval(() => {
    if (!S.bootStarted) return;
    if (Date.now() - (S.lastRaf || 0) > 50) { try { draw(Date.now()); } catch (_) {} }
  }, 16);
  // 提前创建 AudioContext 并合成按键音缓冲，首次按下时无需临时分配/合成
  try { warmKeyAudio(); } catch (_) {}
  // 首帧同步绘制中心圈第 0 帧并通知原生壳（等待窗口显示后再由 __sbStartBoot 开始计时播放）
  try { draw(Date.now()); } catch (_) {}
  requestAnimationFrame(loop);
  connectStream();
  if (!S.token) S.status = 'need_pair'; // modal opens after the boot splash finishes (see draw wrapper)
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
// 调试/自动化预览钩子（仅在 ?debug=1 时暴露，不影响正常使用）
if (/[?&]debug=1/.test(location.search)) window.__SBVM = { parseSnapshot, S, L, computeLayout, enterPreview, togglePreviewMode, trackStarBarWeb, demoSnapshot, powerOn, bottomShowsStartWeb, applySeatIdentityWeb, leavingWaitWeb, tickLeavingWeb, seatLabelIdentityWeb, classToModelNameWeb, boardingIdentityWeb, refreshBoardWeb, isGroundVehicleWeb, isAvail, boardInfoReadyWeb, normalizeGroundSnapWeb, prepareGroundSnapWeb, groundSimWebAction, resolveGroundActionWeb, btnInfo, heartStoppedWeb, tickBoardClock, cancelBoardWeb, playerPages, playerPageIds, drawGiantMarqueeWeb, drawSpectrumWeb, handlePayloadData, boardWaitingWeb, draw, drawWaitingWeb, drawActionButton, backdropStatic, chevronsFlowWeb, normalizeVehicleClassWeb, normalizeVehicleNameWeb, oneKeyStartWeb, cancelShipStartWeb, beginShipStartWeb, pickPowerStartActionWeb, startBoardWeb, drawBoardingWeb, trackPilotPowerMemoryWeb, seatPowerHeldWeb, pilotShipKeyWeb, shipPowerSigWeb, openLinkModal, closeLinkModal, fitLinkPanelScale, saveLink, restoreLink, applyLinkTheme, setPlayerThemeWeb, applyCurrentTheme, initDesktopChrome, squadState, squadOpen, squadApplyRoom, squadApplyState, squadOnEvent, squadClick };
})();

