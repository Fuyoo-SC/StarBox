/* 星盒 StarBox Web / PWA 驾驶舱
 * 与 Android 17.0.0V 同一套界面语言与交互：Canvas 虚拟画布 1500×≥900、船厂主题色（18+黑白灰+跟随）、
 * 飞船/玩家双模式、页面轮转、长按自定义、表情收藏拖拽互换、整体告警、预览模式、16 种语言、通知中心。
 */
(function () {
'use strict';

const DATA = window.SB_DATA, LANG = window.SB_LANG;
const $ = (id) => document.getElementById(id);
// 17.0.6-Alpha1261230_8 T11：ctx 改为 let —— window.SBStarBarLayer.draw 需要把全局绑定临时换成
// 外壳的透明画布上下文（复用 drawStarBar 全套绘制路径），同步换回，主循环不受影响。
const canvas = $('cockpit'), mainCtx = canvas.getContext('2d', { alpha: false, willReadFrequently: location.protocol === 'file:' && !window.StarBoxNative });
let ctx = mainCtx;
const VERSION = '17.0.6-Alpha1261231_3';
const BUILD_DETAIL = '1231_3';
const BUILD_NUMBER = 83;
const UPDATE_CHANNEL = 'test';
const HARMONY = typeof window.StarBoxNative !== 'undefined' || /ArkWeb|HarmonyOS/i.test(navigator.userAgent || '') || /[?&]platform=harmony/.test(location.search);
const DESKTOP = typeof window.StarBoxDesktop !== 'undefined' || /[?&]desktop=1/.test(location.search);
const BASE_H = 900, MIN_W = 1500;
const M = 14, GAP = 12, CUT = 11;
// 17.0.6-r7（用户最高优先级）：EXE/Web 的星盒自身动效不再受系统「减少动态效果」影响。
// Windows 关闭“显示动画/视觉特效”或部分 WebView2 环境会让 prefers-reduced-motion 命中，从而把星动栏、
// 中心圈、切页、浮层、语音环动画全部停掉；这里在 cockpit.js 内把 reduced-motion 查询统一降级为不匹配，
// fleet.js / atlas.js 的同类查询也会因此得到 false（它们不在本次可改范围，但运行期会走这里）。
(function maskReducedMotionWeb() {
  try {
    if (typeof window.matchMedia !== 'function' || window.__sbMotionMasked) return;
    const native = window.matchMedia.bind(window);
    window.matchMedia = function (q) {
      const mql = native(q);
      if (typeof q === 'string' && /prefers-reduced-motion\s*:\s*reduce/i.test(q)) {
        try {
          return new Proxy(mql, {
            get(t, p) { if (p === 'matches') return false; const v = t[p]; return typeof v === 'function' ? v.bind(t) : v; }
          });
        } catch (_) { return mql; }
      }
      return mql;
    };
    window.__sbMotionMasked = true;
  } catch (_) {}
})();
// StarBoxV 18: VerseCopilot 语音播报环。全环放大到 360°，内径避开中心护盾/血量圈，外径可覆盖上下边缘组件（用户确认允许）。
const RING_OPEN_MS = 330, RING_CLOSE_MS = 220; // 17.0.6：语音环开合/切页动画加快
// 17.0.6：座舱连接后启动画面与 Android CockpitView.drawSplash 同步——1.5s splash + 0.7s 淡出。
const SPLASH_MS = 1500, REVEAL_MS = 700;
// 星声语音默认目录（与 voice/engine/core/bridge.py 保持一致；连接桥接后以 /api/voice/state 为准）
const VOICE_CATALOG_DEFAULT = [
  { id: 'edge_tts|zh-CN-XiaoyiNeural', label: '晓伊', sub: '自然女声 · 在线', kind: 'edge', lang: 'zh', available: true },
  { id: 'edge_tts|zh-CN-XiaoxiaoNeural', label: '晓晓', sub: '明亮女声 · 在线', kind: 'edge', lang: 'zh', available: true },
  { id: 'edge_tts|zh-CN-YunyangNeural', label: '云扬', sub: '儒雅播音男声 · 在线', kind: 'edge', lang: 'zh', available: true },
  { id: 'edge_tts|zh-CN-YunxiNeural', label: '云希', sub: '沉稳男声 · 在线', kind: 'edge', lang: 'zh', available: true },
  { id: 'edge_tts|zh-CN-YunjianNeural', label: '云健', sub: '指挥官男声 · 在线', kind: 'edge', lang: 'zh', available: true },
  { id: 'edge_tts|en-US-AriaNeural', label: 'Aria', sub: 'English Female · 经典女副驾', kind: 'edge', lang: 'en', available: true },
  { id: 'edge_tts|en-GB-SoniaNeural', label: 'Sonia', sub: 'English Female · 空间站 AI', kind: 'edge', lang: 'en', available: true },
  { id: 'edge_tts|en-GB-RyanNeural', label: 'Ryan', sub: 'English Male · 贾维斯管家', kind: 'edge', lang: 'en', available: true },
  { id: 'edge_tts|en-US-GuyNeural', label: 'Guy', sub: 'English Male · 沉稳指挥官', kind: 'edge', lang: 'en', available: true },
  { id: 'edge_tts|en-AU-NatashaNeural', label: 'Natasha', sub: 'English Female · 清脆副驾', kind: 'edge', lang: 'en', available: true }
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
  ['enable_ship_self_check', '飞船自检', '上电飞船系统自检'],
  ['enable_shield_alerts', '护盾告警', '护盾低电 / 破盾'],
  ['enable_fuel_alerts', '燃料续航', '氢燃料 / 量子燃料'],
  ['enable_quantum_alerts', '量子驱动', '跃迁 / 故障提醒'],
  ['enable_vitals_alerts', '生命体征', '血量 / 血氧 / 过载'],
  ['enable_warning_lights', '告警灯光', '仪表告警 / 导弹'],
  ['enable_countermeasure_alerts', '反制弹药', '诱饵 / 干扰弹余量'],
  ['enable_cabin_env_alerts', '舱内环境', '离舰 / 出舱 / 起火'],
  ['enable_boarding_alerts', '登船播报', '进入飞船内部 / 维生状态'],
  ['enable_weapon_self_check', '武器自检', '上电武器组自检'],
  ['enable_contract_alerts', '任务合约', '任务 / 赏金 / 进账'],
  ['enable_ship_state_alerts', '飞船状态', '起落架 / 大气 / 模式'],
  ['enable_traffic_easter_egg', '安全彩蛋', '交通委彩蛋播报'],
  ['enable_gear_check', '装备检查', '补给 / 弹药 / 装备']
];
const VOICE_TUNING_DEFAULT = [
  { key: 'voice_rate', label: '语速', sub: 'VOICE RATE', min: 110, max: 280, step: 10, unit: '' },
  { key: 'volume', label: '音量', sub: 'VOLUME', min: 0, max: 100, step: 10, unit: '%' },
  { key: 'alert_frequency', label: '告警频率', sub: 'ALERT RATE', min: 5, max: 180, step: 1, choices: [5, 15, 30, 60, 180] },
  { key: 'cooldown_seconds', label: '防刷屏冷却', sub: 'ANTI-SPAM COOLDOWN', min: 1, max: 30, step: 1, unit: 's' },
  { key: 'shield_critical_pct', label: '护盾危险阈值', sub: 'SHIELD CRITICAL', min: 5, max: 50, step: 5, unit: '%' },
  { key: 'hydrogen_fuel_low_pct', label: '氢燃料低量', sub: 'HYDROGEN LOW', min: 5, max: 60, step: 5, unit: '%' },
  { key: 'quantum_fuel_low_pct', label: '量子燃料低量', sub: 'QUANTUM LOW', min: 5, max: 50, step: 5, unit: '%' },
  { key: 'thirst_low_pct', label: '水分提醒阈值', sub: 'THIRST LOW', min: 5, max: 60, step: 5, unit: '%' },
  { key: 'hunger_low_pct', label: '饥饿提醒阈值', sub: 'HUNGER LOW', min: 5, max: 60, step: 5, unit: '%' },
  { key: 'countermeasure_low_count', label: '诱饵余量提醒', sub: 'COUNTERMEASURE LOW', min: 1, max: 10, step: 1, unit: '发' }
];
const VOICE_TUNING_VALUES_DEFAULT = {
  voice_rate: 190, volume: 90, alert_frequency: 15, cooldown_seconds: 5,
  shield_critical_pct: 15, hydrogen_fuel_low_pct: 25, quantum_fuel_low_pct: 20,
  thirst_low_pct: 50, hunger_low_pct: 25, countermeasure_low_count: 2
};
// 高频警告：逐项独立设置重复间隔；17.0.6-Alpha1261230_8 T09d 对齐星桥/Android 新挡位：
// HF_CHOICES={5,15,30,60,180}（每5秒/每15秒/每30秒/每60秒/每3分钟），点按整项向下轮换，到末尾循环。
const HF_ALERT_FREQ_CHOICES = [5, 15, 30, 60, 180];
const HF_UP_ORDER = [180, 60, 30, 15, 5];
// 17.0.6 R8：高频警告 26 项，保持 3 页（每页 9 项）。
const HF_PER_PAGE = 9;
// 17.0.6 改版：按键预设音效扩容（1..9，5 仍为自定义音效）。
const KEY_TONE_PRESETS = [
  { id: 1, cn: '清脆', en: 'CLICK' }, { id: 2, cn: '气泡', en: 'POP' }, { id: 3, cn: '机械', en: 'TICK' },
  { id: 4, cn: '和弦', en: 'CHIME' }, { id: 6, cn: '玻璃', en: 'GLASS' }, { id: 7, cn: '木鱼', en: 'WOOD' },
  { id: 8, cn: '脉冲', en: 'PULSE' }, { id: 9, cn: '钟声', en: 'BELL' }
];
const KEY_TONE_MAX = 9;
const HF_ALERT_DEFAULT = [
  // 17.0.6-Alpha1261230_8 T09d：26 项默认表与星桥/Android 统一成一张（新挡位 5/15/30/60/180）。
  { code: 'THIRST_LOW', label: '水分低', sub: 'THIRST LOW', freq: 180 },
  { code: 'HUNGER_LOW', label: '饥饿度低', sub: 'HUNGER LOW', freq: 180 },
  { code: 'HEALTH_LOW', label: '生命值低', sub: 'HEALTH LOW', freq: 180 },
  { code: 'OXYGEN_LOW', label: '血氧低', sub: 'OXYGEN LOW', freq: 180 },
  { code: 'SHIELD_LOW', label: '护盾偏低', sub: 'SHIELD LOW', freq: 60 },
  { code: 'SHIELD_CRITICAL', label: '护盾临界', sub: 'SHIELD CRITICAL', freq: 15 },
  { code: 'HYDROGEN_LOW', label: '氢燃料低', sub: 'HYDROGEN LOW', freq: 180 },
  { code: 'QUANTUM_LOW', label: '量子燃料低', sub: 'QUANTUM LOW', freq: 180 },
  { code: 'BODY_TEMP_HIGH', label: '体温过高', sub: 'BODY TEMP HIGH', freq: 180 },
  { code: 'BODY_TEMP_LOW', label: '体温过低', sub: 'BODY TEMP LOW', freq: 180 },
  { code: 'HEART_RATE_ABNORMAL', label: '心率异常', sub: 'HEART RATE', freq: 15 },
  { code: 'HYDROGEN_ETA_LOW', label: '氢燃料续航低', sub: 'HYDROGEN ETA LOW', freq: 180 },
  // 17.0.6-Alpha1261227_7-r10：可持续重复的告警灯与续航告警同样开放逐项频率
  { code: 'THIRST_ETA_LOW', label: '水分续航低', sub: 'THIRST ETA LOW', freq: 180 },
  { code: 'HUNGER_ETA_LOW', label: '饱食续航低', sub: 'HUNGER ETA LOW', freq: 180 },
  { code: 'RADR', label: '雷达被探测', sub: 'RADAR DETECTED', freq: 180 },
  { code: 'RADR_CRITICAL', label: '火控雷达锁定', sub: 'RADAR LOCK', freq: 180 },
  { code: 'MISL', label: '导弹锁定', sub: 'MISSILE LOCK', freq: 15 },
  { code: 'MISL_CRITICAL', label: '导弹来袭', sub: 'MISSILE', freq: 15 },
  { code: 'HIT', label: '被击中', sub: 'HIT', freq: 180 },
  { code: 'HIT_CRITICAL', label: '严重中弹', sub: 'HIT CRITICAL', freq: 180 },
  { code: 'PROX', label: '接近告警', sub: 'PROXIMITY', freq: 15 },
  { code: 'PROX_CRITICAL', label: '碰撞告警', sub: 'PROXIMITY CRITICAL', freq: 180 },
  { code: 'CABIN_COLD', label: '舱内环境异常', sub: 'CABIN ENV COLD', freq: 180 },
  { code: 'SHIELD_ALERT', label: '护盾告警', sub: 'SHIELD ALERT', freq: 180 },
  { code: 'WEAPON_ALERT', label: '武器告警', sub: 'WEAPON ALERT', freq: 180 },
  { code: 'ENGINE_ALERT', label: '引擎告警', sub: 'ENGINE ALERT', freq: 180 }
];
// R8：全局告警频率改由播报参数页 ± 调节（10/60/180/300），需随 settings 同步到星桥。
const VOICE_PATCH_KEYS = ['mute','volume','voice_rate','language','voice_fx','voice_id','sfx_enabled','alert_frequency'];
function hfFreqLabel(v) {
  const n = parseInt(v, 10);
  return ({ 5: T('每 5 秒'), 15: T('每 15 秒'), 30: T('每 30 秒'), 60: T('每 60 秒'), 180: T('每 3 分钟') })[String(n)] || T('每 15 秒');
}
/** 17.0.6-Alpha1261230_8 T09d：旧挡位 → 新挡位（5/15/30/60/180）就近迁移：
 *  10→15、60→60、180→180、300→180；新表值保留；-1（关闭）保留；其余非法值回落默认。 */
function hfMigrateFreqWeb(v, def) {
  const n = parseInt(v, 10);
  if (!isFinite(n)) return def;
  if (n === -1 || HF_ALERT_FREQ_CHOICES.indexOf(n) >= 0) return n;
  if (n === 10) return 15;
  if (n === 300) return 180;
  return def;
}
function hfNormalizeList(list) {
  const src = Array.isArray(list) ? list : [];
  return HF_ALERT_DEFAULT.map(def => {
    const hit = src.find(x => x && x.code === def.code);
    const fv = hit ? hfMigrateFreqWeb(hit.freq, def.freq) : def.freq;
    return { code: def.code, label: def.label, sub: def.sub, freq: fv, display: hfFreqLabel(fv) };
  });
}
function hfSetLocalFreq(code, freq) {
  const st = S.voice.settings;
  st.hf_alerts = hfNormalizeList(st.hf_alerts).map(x => x.code === code ? Object.assign({}, x, { freq: freq, display: hfFreqLabel(freq) }) : x);
}
function voiceFreqLabel(v) {
  const n = parseInt(v, 10);
  return ({ 5: T('每 5 秒'), 15: T('每 15 秒'), 30: T('每 30 秒'), 60: T('每 60 秒'), 180: T('每 3 分钟') })[String(n)] || T('每 15 秒');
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
function saveStore(patch) {
  try {
    const o = {
      lang: langCode, page: S.page, playerPage: S.playerPage,
      slotsShip: S.slotsShip, slotsPlayer: S.slotsPlayer, catalogOrder: S.catalogOrder, macros: S.macros,
      deletedCombos: S.deletedCombos,
      emoteOrder: S.emoteOrder, favorites: S.favorites, followTheme: S.followTheme,
      themeKey: S.themeKey, playerThemeKey: S.playerThemeKey || '',
      customPrimary: S.customPrimary || '', customSecondary: S.customSecondary || '',
      customTertiary: S.customTertiary || '',
      // 17.0.6-Alpha1261231_3：自定义主题开关（APK 端设置项 theme_custom_on；开=独立自定义主题，关=主题预设）。
      themeCustomOn: !!S.themeCustomOn,
      bgGradient: S.bgGradient || '',
      notifOn: [...S.notifOn], pageSize: 'v1', fb: S.fb
    };
    const next=JSON.stringify(Object.assign(o,patch||{}));
    localStorage.setItem(STORE_KEY,next);
    return localStorage.getItem(STORE_KEY) === next;
  } catch (_) { return false; }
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
    hf_alerts: hfNormalizeList(null),
    alerts: Object.fromEntries(VOICE_ALERTS_DEFAULT.map(([k]) => [k, true])),
    alerts_ver: 3, hf_defaults_ver: 2,
    ai_brain: { configured: false, key_hint: '', base_url: 'https://api.deepseek.com', model: 'deepseek-flash' },
    speech_ready: false,
    voices: VOICE_CATALOG_DEFAULT.map(v => Object.assign({}, v)),
    fx_options: VOICE_FX_DEFAULT.map(v => Object.assign({}, v)),
    alerts_meta: VOICE_ALERTS_DEFAULT.map(([key, label, sub]) => ({ key, label, sub, enabled: true })),
    presets
  }, VOICE_TUNING_VALUES_DEFAULT, { voice_rate: pr.rate });
}
const voiceDrafts = new Map();
let voiceStoreRead = false, voiceStoreInvalid = false;
function voiceDraft(origin, record) {
  const pending=voicePendingSafe(record?.pending);
  if(!pending || !record?.settings || typeof record.settings!=='object')return;
  if(origin)try {
    const url=new URL(origin);
    if(!['http:','https:'].includes(url.protocol)||url.origin!==origin)return;
  } catch (_) { return; }
  const value=record.settings;
  const safe=voicePendingSafe({settings:value,alerts:value.alerts,preset:value.preset});
  const settings={...safe?.settings,alerts:safe?.alerts||{},preset:safe?.preset,hf_alerts:hfNormalizeList(value.hf_alerts)};
  voiceDrafts.set(origin,{settings,pending});
}
function readVoiceDrafts() {
  if(voiceStoreRead)return;
  voiceStoreRead=true;
  try {
    const raw=JSON.parse(localStorage.getItem(VOICE_STORE_KEY)??'{}');
    if(!raw || typeof raw!=='object' || Array.isArray(raw))throw Error('invalid');
    voiceDraft('',raw.local);
    for(const [origin,record] of Object.entries(raw.byOrigin||{}))voiceDraft(origin,record);
  } catch (_) { voiceStoreInvalid=true; }
}
function voicePendingSafe(src) {
  if (!src || typeof src!=='object') return null;
  const patch={settings:{},alerts:{},hf_alert_freqs:{},preset:null};
  for(const key of VOICE_PATCH_KEYS) {
    const v=src.settings?.[key];
    if (key==='mute'||key==='sfx_enabled') {if(typeof v==='boolean') patch.settings[key]=v;}
    else if(key==='language'){if(v==='en'||v==='zh')patch.settings[key]=v;}
    else if(key==='volume'||key==='voice_rate') {
      if(Number.isFinite(v))patch.settings[key]=key==='volume'?clamp(Math.round(v),0,100):clamp(Math.round(v),110,280);
    } else if(key==='alert_frequency') {
      // T09d：待同步草稿里的旧挡位值按就近迁移后再提交（10→15、300→180）。
      const mv=hfMigrateFreqWeb(Number(v),15);
      if(Number.isFinite(mv)&&mv>=0)patch.settings[key]=mv;
    } else if(key==='voice_id') {
      if(typeof v==='string'&&/^[\w.-]{1,64}\|[\w.\-\u4e00-\u9fff]{1,96}$/.test(v))patch.settings[key]=v;
    } else if(VOICE_FX_DEFAULT.some(x=>x.id===v))patch.settings[key]=v;
  }
  for(const [key] of VOICE_ALERTS_DEFAULT) {
    if(typeof src.alerts?.[key]==='boolean')patch.alerts[key]=src.alerts[key];
  }
  for(const {code} of HF_ALERT_DEFAULT) {
    const value=src.hf_alert_freqs?.[code];
    const mv=hfMigrateFreqWeb(value,-1);
    if(mv>=0)patch.hf_alert_freqs[code]=mv;
  }
  if(VOICE_PRESETS_DEFAULT.some(x=>x.id===src.preset))patch.preset=src.preset;
  return patch.preset||[patch.settings,patch.alerts,patch.hf_alert_freqs].some(x=>Object.keys(x).length)?patch:null;
}
function saveVoiceStore() {
  const v=S.voice;
  if(!v)return;
  if(!v.origin&&S.token)v.origin=getBase();
  if(v.localPending)voiceDraft(v.origin,v);
  else voiceDrafts.delete(v.origin);
  try {
    if(voiceStoreInvalid)throw Error('Preserve unreadable settings');
    const local=voiceDrafts.get('')||null;
    const byOrigin=Object.fromEntries([...voiceDrafts].filter(([key])=>key));
    localStorage.setItem(VOICE_STORE_KEY,JSON.stringify({local,byOrigin}));
    v.unsaved=false;
  } catch (_) {
    v.unsaved=true;
    notifyEssential(webText('存储不可用，暂存到本次会话','Storage unavailable. Session only.'),true);
  }
}
function initVoiceLocal(origin='') {
  readVoiceDrafts();
  const loc=voiceDrafts.get(origin);
  const pending=voicePendingSafe(loc?.pending);
  const base=voiceDefaultSettings(loc?.settings.preset);
  if(loc) {
    Object.assign(base,loc.settings,{alerts:{...base.alerts,...loc.settings.alerts},preset:loc.settings.preset||base.preset});
    base.hf_alerts=hfNormalizeList(loc.settings.hf_alerts);
  }
  voiceNormalizeSettings(base);
  const v={
    source: 'local', settings: base, bridgeSettings: null, engine: { ready: false, python: '', error: '', telemetry: {} },
    bridge: null, origin, pending,localPending:!!pending,
    modalOpen: false, fetching: false, lastFetch: 0, syncing: false, applying: 0, modalMsg: '',
    // 17.0.6-Alpha1261230_8 T09：星桥语音等待队列（SSE voice_queue / /api/voice/state 全量快照，seq 去重）
    queue: [], current: '', queueSeq: 0, testText: '', lastPollAt: 0
  };
  hfQueueDefaultsPush(v);
  return v;
}
function selectVoiceDraft(origin,paired) {
  // A draft created before the first pairing follows that pairing once.
  if(!voiceDrafts.has(origin)&&voiceDrafts.has('')) {
    if(!paired)return;
    voiceDrafts.set(origin,voiceDrafts.get(''));
    voiceDrafts.delete('');
    S.voice=initVoiceLocal(origin);
    saveVoiceStore();
  } else S.voice=initVoiceLocal(origin);
}
// 17.0.6 任务5：高频警告默认值迁移后，需要把整表频率推送到星桥（桥接/引擎/APK 随之对齐）。
let hfDefaultsPushNeeded=false;
function hfQueueDefaultsPush(v) {
  if(!hfDefaultsPushNeeded||!v||!v.settings)return;
  hfDefaultsPushNeeded=false;
  v.pending=v.pending||{};
  v.pending.hf_alert_freqs=Object.assign({},v.pending.hf_alert_freqs||{},
    Object.fromEntries((v.settings.hf_alerts||[]).map(h=>[h.code,h.freq])));
  v.localPending=true;
}
function voiceNormalizeSettings(st) {
  if (!st) return st;
  const seen=new Set();
  let cat=(Array.isArray(st.voices)?st.voices:[]).filter(x=>{
    if(!x||typeof x.id!=='string'||!x.id||typeof x.label!=='string'||seen.has(x.id))return false;
    seen.add(x.id);return true;
  });
  if(!cat.length)cat=VOICE_CATALOG_DEFAULT.map(x=>({...x}));
  if(typeof st.voice_id!=='string'||!st.voice_id)st.voice_id=cat[0].id;
  if (!cat.some(x=>x.id===st.voice_id)) {
    const saved=VOICE_CATALOG_DEFAULT.find(x=>x.id===st.voice_id);
    cat.push({id:st.voice_id,label:saved?.label||'原音色',lang:saved?.lang||st.language,kind:'offline',
      sub:'原音色当前不可用，请重新选择',available:false});
  }
  st.voices=cat;
  const v=cat.find(x=>x.id===st.voice_id);
  st.language=(v.lang||st.language)==='en'?'en':'zh';
  st.lang_label=st.language==='en'?'English':'中文';
  st.voice_available=v.available!==false&&v.available!==null;
  st.voice_label=v.label+(st.voice_available?'':' · 不可用');st.voice_sub=v.sub||'';
  st.engine=v.engine||v.id.split('|')[0];st.voice_name=v.voice_name||v.id.split('|')[1];
  const presets = st.presets && st.presets.length ? st.presets : VOICE_PRESETS_DEFAULT;
  const pr = presets.find(x => x.id === st.preset) || presets[1] || presets[0];
  if (pr) st.preset_label = pr.label;
  if (!st.alerts) st.alerts = {};
  // r20：全端强制按默认 16 项规范顺序合并播报项目（飞船自检始终位于第 3 项），旧存档/旧桥接缺失项自动补齐
  const _oldMeta = Array.isArray(st.alerts_meta) ? st.alerts_meta : [];
  st.alerts_meta = VOICE_ALERTS_DEFAULT.map(([key, label, sub]) => {
    const om = _oldMeta.find(x => x && x.key === key);
    if (st.alerts[key] === undefined) st.alerts[key] = true;
    return { key, label, sub, enabled: !!st.alerts[key] };
  });
  // r18：飞船自检恢复默认开启；旧本地设置一次性迁移回开启，此后用户手动关闭会以 alerts_ver=3 持久保留
  if (st.alerts) {
    if (st.alerts.enable_weapon_self_check === undefined) st.alerts.enable_weapon_self_check = true;
    if (!((st.alerts_ver | 0) >= 3)) { st.alerts.enable_weapon_self_check = true; st.alerts_ver = 3; }
  }
  // 高频警告：生命值低默认 1 分钟（旧默认 10 秒一次性迁移）
  if (!((st.hf_defaults_ver | 0) >= 2)) {
    if (Array.isArray(st.hf_alerts)) for (const h of st.hf_alerts) if (h && h.code === 'HEALTH_LOW' && (parseInt(h.freq, 10) === 10 || !h.freq)) h.freq = 60;
    st.hf_defaults_ver = 2;
  }
  // 17.0.6 任务5：高频警告默认频率改为与 APK 截图一致（3 页 / 9+9+8 项）。
  // 仅当存档仍是「旧默认表」（用户从未逐项改过）时一次性迁移为新默认值，并在下次同步时整表推送到星桥；
  // 用户已自定义过的频率保持不变。
  if (!((st.hf_defaults_ver | 0) >= 3)) {
    const oldFreq = { HEALTH_LOW: 60, CABIN_COLD: 60, WEAPON_ALERT: 60, ENGINE_ALERT: 60 };
    const list = Array.isArray(st.hf_alerts) ? st.hf_alerts : [];
    const untouched = list.every(h => h && Number(h.freq) === (oldFreq[h.code] || 10));
    if (untouched) {
      st.hf_alerts = HF_ALERT_DEFAULT.map(d => ({ code: d.code, label: d.label, sub: d.sub, freq: d.freq }));
      hfDefaultsPushNeeded = true;
    }
    st.hf_defaults_ver = 3;
  }
  // 17.0.6-Alpha1261230_8 T09d：频率挡位 10/60/180/300 → 5/15/30/60/180，本地已存值按「就近迁移」
  // （10→15、60→60、180→180、300→180；-1 保留；非法回落默认），迁移后整表推送到星桥一次。
  if (!((st.hf_defaults_ver | 0) >= 4)) {
    const list = Array.isArray(st.hf_alerts) ? st.hf_alerts : [];
    let changed = false;
    st.hf_alerts = HF_ALERT_DEFAULT.map(def => {
      const hit = list.find(x => x && x.code === def.code);
      const old = hit ? parseInt(hit.freq, 10) : NaN;
      const nv = hfMigrateFreqWeb(hit ? hit.freq : NaN, def.freq);
      if (nv !== old) changed = true;
      return { code: def.code, label: def.label, sub: def.sub, freq: nv, display: hfFreqLabel(nv) };
    });
    if (changed) hfDefaultsPushNeeded = true;
    st.hf_defaults_ver = 4;
  }
  st.alerts_meta.forEach(m => { if (st.alerts && st.alerts[m.key] !== undefined) m.enabled = !!st.alerts[m.key]; });
  if (!st.fx_options || !st.fx_options.length) st.fx_options = VOICE_FX_DEFAULT.map(x => Object.assign({}, x));
  if (!st.presets || !st.presets.length) st.presets = VOICE_PRESETS_DEFAULT.map(x => Object.assign({}, x));
  st.hf_alerts = hfNormalizeList(st.hf_alerts);
  st.volume = clamp(Math.round(Number(st.volume) || 0), 0, 100);
  st.voice_rate=clamp(Math.round(Number(st.voice_rate)||190),110,280);
  const specs=Array.isArray(st.tuning)&&st.tuning.length?st.tuning:VOICE_TUNING_DEFAULT;
  // 17.0.6-Alpha1261230_8 T09d：全局告警频率与高频警告统一新挡位 {5,15,30,60,180}（旧 10→15、300→180，
  // 其余非法值回落默认 15）；语速/音量改由环菜单左侧两条进度条直控，播报参数页仅保留「告警频率」可调。
  st.alert_frequency = hfMigrateFreqWeb(st.alert_frequency, 15);
  st.tuning=specs.filter(sp=>sp&&sp.key).map(sp=>{
    const key=sp.key, val=st[key]??sp.value??VOICE_TUNING_VALUES_DEFAULT[key];
    const locked=key!=='alert_frequency';
    const fix = key==='alert_frequency' ? {min:5,max:180,choices:[5,15,30,60,180]} : {};
    return {...sp,...fix,value:val,display:voiceTuneDisplay(key,val,sp.unit||''),locked};
  });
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
// 17.0.6-Alpha1261231_3：自定义主题改为独立主题（不再叠加在品牌预设上），三槽换新分工（同 APK Theme）：
//   primary=背景色（品牌代表色：整套底色 / 面板 / 线条由它派生）、secondary=强调色（accent / 中心圈与主要 UI）、
//   tertiary=点缀色（hot / 特殊按键：一键启动与组合键）。默认 #0B1A2B / #7FD8FF / #FFC24D。
//   空串（或提交了默认色）视为「未自定义」：开关打开时未自定义的槽也按默认值整套派生（不再是「未自定义就保持船厂默认」）。
const CUSTOM_THEME_DEFAULT = Object.freeze({ primary: '#0B1A2B', secondary: '#7FD8FF', tertiary: '#FFC24D' });
/** 把 #RGB / #RRGGBB（# 可省略、大小写均可）规整为大写 #RRGGBB；非法返回 ''。 */
function normalizeCustomThemeHex(value) {
  if (typeof value !== 'string') return '';
  let s = value.trim();
  if (!s) return '';
  if (s.charAt(0) !== '#') s = '#' + s;
  if (/^#[0-9a-fA-F]{3}$/.test(s)) s = '#' + s.charAt(1) + s.charAt(1) + s.charAt(2) + s.charAt(2) + s.charAt(3) + s.charAt(3);
  if (!/^#[0-9a-fA-F]{6}$/.test(s)) return '';
  return s.toUpperCase();
}
/** 色盘 / 色卡显示的当前色：实时预览 > 已保存的自定义色 > 默认色。 */
function customThemeSlotHex(slot) {
  const key = slot === 'secondary' || slot === 'tertiary' ? slot : 'primary';
  if (S.themePreview && S.themePreview.slot === key) {
    const pv = normalizeCustomThemeHex(S.themePreview.hex);
    if (pv) return pv;
  }
  return normalizeCustomThemeHex(key === 'primary' ? S.customPrimary : key === 'secondary' ? S.customSecondary : S.customTertiary) || CUSTOM_THEME_DEFAULT[key];
}
/** 真正生效的自定义色：非法值或等于默认色都视为「未自定义」（返回 ''），保持原主题默认。 */
function customThemeOverrideHex(slot) {
  const key = slot === 'secondary' || slot === 'tertiary' ? slot : 'primary';
  const hex = normalizeCustomThemeHex(key === 'primary' ? S.customPrimary : key === 'secondary' ? S.customSecondary : S.customTertiary);
  return hex && hex !== CUSTOM_THEME_DEFAULT[key] ? hex : '';
}
function customThemeIsSaved(slot) {
  return !!customThemeOverrideHex(slot);
}
/**
 * 17.0.6-Alpha1261231_3：自定义主题调色板（独立主题，不再叠加在品牌预设上）。
 * 由 背景色（primary）/ 强调色（secondary）/ 点缀色（tertiary）三槽（customThemeSlotHex 口径：
 * 实时预览 > 已保存 > 默认）按 APK Theme.applyCustomTheme 同公式派生整套 10 色，
 * 结构同 17.0.5 老星盒的品牌配色：
 *   背景色当作品牌代表色 —— 真正底色由它派生：深色取 picked 80% 压暗（mix(picked,#000,.80)）、
 *   浅色向白提亮 55%（mix(picked,#FFF,.55)），lum(picked)>0.62 判为浅底（感知亮度 0.2126/0.7152/0.0722）；
 *   深色底：panel=mix(bg,accent,.07) panel2=.16 line=.28 line2=.42 text=mix(#FFF,bg,.10)；
 *   浅色底：panel=mix(bg,#FFF,.45) panel2=.80 line=mix(bg,accent,.30) line2=.50 text=mix(#0E141B,bg,.10)；
 *   dim/dim2=text 掺底色（浅 .28/.48、深 .30/.50）；sky/blue/violet/pink 由强调色派生；
 *   amber=hot=点缀色，orange/yellow 由点缀色派生；red/lime 按深浅底取值。
 *   light 标志沿用纯白预设的浅色口径（影响 ink()/浅色渐变基底），key='__custom__'。
 * mix 均为既有 mixColor（逐通道舍入混合，与 APK mixRound 同值）。
 */
function customThemePaletteWeb() {
  const hexN = h => (0xFF000000 | parseInt(h.slice(1), 16)) >>> 0;
  const picked = hexN(customThemeSlotHex('primary'));
  const accent = hexN(customThemeSlotHex('secondary'));
  const hot = hexN(customThemeSlotHex('tertiary'));
  const lum = c => (((c >>> 16) & 255) * 0.2126 + ((c >>> 8) & 255) * 0.7152 + (c & 255) * 0.0722) / 255;
  const light = lum(picked) > 0.62;
  const bg = light ? mixColor(picked, 0xFFFFFFFF, 0.55) : mixColor(picked, 0xFF000000, 0.80);
  let panel, panel2, line, line2, text;
  if (!light) {
    // 深色底：面板 / 线条 = 底色掺强调色逐级提亮（老配色里 bg → panel → panel2 的关系）
    panel = mixColor(bg, accent, 0.07); panel2 = mixColor(bg, accent, 0.16);
    line = mixColor(bg, accent, 0.28); line2 = mixColor(bg, accent, 0.42);
    text = mixColor(0xFFFFFFFF, bg, 0.10);
  } else {
    // 浅色底：面板比底色更亮；线条靠强调色压深；文字用深墨
    panel = mixColor(bg, 0xFFFFFFFF, 0.45); panel2 = mixColor(bg, 0xFFFFFFFF, 0.80);
    line = mixColor(bg, accent, 0.30); line2 = mixColor(bg, accent, 0.50);
    text = mixColor(0xFF0E141B, bg, 0.10);
  }
  const dim = mixColor(text, bg, light ? 0.28 : 0.30), dim2 = mixColor(text, bg, light ? 0.48 : 0.50);
  return {
    key: '__custom__', light,
    bg, panel, panel2, line, line2,
    mint: accent, cream: text, dim, dim2, hot,
    sky: mixColor(accent, 0xFF9FD8FF, 0.35), blue: mixColor(accent, 0xFF6C9BFF, 0.45),
    violet: mixColor(accent, 0xFFB79BFF, 0.4), pink: mixColor(accent, 0xFFFF8FC7, 0.4),
    amber: hot, orange: mixColor(hot, 0xFFFF7A35, 0.45),
    yellow: mixColor(hot, 0xFFFFE066, 0.5),
    red: light ? 0xFFD93636 : 0xFFFF6B6B, lime: light ? 0xFF2F8F5B : 0xFF9FE6A8
  };
}
/**
 * 17.0.6-Alpha1261231_3：自定义主题独立成套（原「叠加在品牌调色板上」的口径作废，函数名保留供旧调用）：
 *   开关（S.themeCustomOn，即设置项 theme_custom_on）打开 → 返回由三槽自定义色整套派生的独立调色板（不依赖传入的品牌）；
 *   开关关闭 → 品牌预设原样返回，不再叠加任何自定义色（预设渲染与定义完全一致）。
 * 无论哪种分支，实时预览（S.themePreview）都只影响开关打开时的派生结果。
 */
function applyCustomThemePalette(pal) {
  if (!pal) return pal;
  return S.themeCustomOn ? customThemePaletteWeb() : pal;
}
/**
 * 17.0.6-Alpha1261231_3：第三槽 = 点缀色（特殊按键：一键启动 / 组合键 → 调色板 hot）。
 * 取值与色卡口径一致：实时预览 > 已保存的自定义第三色 > 默认 #FFC24D（未自定义时也用默认值）。
 * 返回 0xAARRGGBB 整型，供 Canvas 直接使用。载具侧键描边已改跟强调色（见 drawActionButton），
 * 此函数保留兼容口径、当前无调用方。
 */
function tertiaryThemeColorWeb() {
  const hex = customThemeSlotHex('tertiary');
  return (0xFF000000 | parseInt(hex.slice(1), 16)) >>> 0;
}
/**
 * 17.0.6-Alpha1261230_8 T02：界面底色渐变预设（全端共享口径）。
 * P = 渐变第二色 hex（bgGradSecondHexWeb 口径：当前调色板 panel2 —— 17.0.6-Alpha1261231_3 #6 起
 * 自定义主题 / 品牌预设统一取调色板 panel2，与 APK bgGradSecondColor() 同源），
 * mix = 逐通道线性混合，基底为当前主题调色板的深色（pal.bg 逐阶压暗派生 hi/mid/lo）：
 *   off    纯色（现状，'' 与 'off' 等价，默认）
 *   up     上亮：纵向 顶 mix(hi,P,.42) → 52% mix(mid,P,.30) → 底 mix(lo,P,.20)
 *   down   下亮：up 反向
 *   diag   对角：(0,0)→(W,H) 同三段
 *   radial 径向：中心 mix(mid,P,.40) → 四角 mix(lo,P,.14)
 *   dual   双色：顶 mix(hi,P,.40) → 底 mix(lo,P,.28)
 * 17.0.6-Alpha1261231_2 #2/#7（与 APK 同公式）：基底不再写死 #07131F/#040D16/#02070D —— 品牌底色
 * （如加塔克紫）真正参与渐变，全白/全紫自定义也不再发灰；dual 第二停点同样只认第一主题色，
 * 第二主题色（主要 UI）不再掺入背景。除星图页外的所有页面生效；网格线 / 暗角 / 径向光叠加保留。
 */
const BG_GRADIENT_PRESETS_WEB = Object.freeze([
  { key: 'off', cn: '纯色', en: 'SOLID' },
  { key: 'up', cn: '上亮', en: 'TOP GLOW' },
  { key: 'down', cn: '下亮', en: 'BOTTOM GLOW' },
  { key: 'diag', cn: '对角', en: 'DIAGONAL' },
  { key: 'radial', cn: '径向', en: 'RADIAL' },
  { key: 'dual', cn: '双色', en: 'DUAL' }
]);
/** 当前有效的渐变预设（'' / 非法值 → 'off'）。 */
function bgGradientKeyWeb() {
  const k = String(S.bgGradient || '');
  return k && BG_GRADIENT_PRESETS_WEB.some(p => p.key === k) ? k : 'off';
}
/** 绘制用：星图页（fleet page 2）保持纯色，其余页面返回当前预设。 */
function bgGradientEffectiveWeb() {
  try { if (fleet && fleet.page === 2) return 'off'; } catch (_) {}
  return bgGradientKeyWeb();
}
/** mix('#07131F', P, t) → '#RRGGBB'（逐通道线性混合，供渐变停点与 CSS 共用；入参均为 #RRGGBB 字符串）。 */
function bgGradientMixHexWeb(base, themeHex, t) {
  const ch2 = (s, i) => clamp(Math.round(parseInt(String(s).slice(i, i + 2), 16) || 0), 0, 255);
  const mix1 = (i) => Math.round(ch2(base, i) + (ch2(themeHex, i) - ch2(base, i)) * t).toString(16).padStart(2, '0');
  return '#' + mix1(1) + mix1(3) + mix1(5);
}
/** 17.0.6-Alpha1261231_2 #7：渐变基底 = 当前主题调色板的深色（pal.bg 逐阶压暗派生 hi/mid/lo），
 *  不再写死 #07131F/#040D16/#02070D —— 品牌底色真正参与渐变；纯白主题（light=true）保持浅色基底
 *  （#F3F7FB / #ECF1F7 / #E6ECF3），与 Android Theme.light() / buildBgGradient 同口径。 */
const BG_GRAD_BASES_WEB = Object.freeze({
  light: Object.freeze({ hi: '#F3F7FB', mid: '#ECF1F7', lo: '#E6ECF3' })
});
function bgGradientBasesWeb() {
  const pal = S.pal;
  if (pal && pal.light) return BG_GRAD_BASES_WEB.light;
  const bg = (pal ? pal.bg : 0xFF04121C) >>> 0;
  const hx = n => '#' + (n & 0xFFFFFF).toString(16).padStart(6, '0').toUpperCase();
  return { hi: hx(bg), mid: hx(mixColor(bg, 0xFF000000, 0.42)), lo: hx(mixColor(bg, 0xFF000000, 0.62)) };
}
/** 17.0.6-Alpha1261231_3 #6：底色渐变的第二色 = 当前调色板 panel2（自定义主题开时=由背景色+强调色
 *  派生的 panel2；预设时=品牌面板第二色），与 APK bgGradSecondColor() 同口径，不再取第一自定义色。 */
function bgGradSecondHexWeb() {
  const p2 = (S.pal ? S.pal.panel2 : 0xFF0B2E40) >>> 0;
  return '#' + (p2 & 0xFFFFFF).toString(16).padStart(6, '0').toUpperCase();
}
/** 在 2D 上下文上按预设绘制渐变底色；'off' / 不支持的预设返回 false（调用方回退纯色）。
 *  sHex 参数仅为旧调用兼容保留，不再参与任何停点（背景只认第一主题色）。 */
function bgGradientPaintWeb(c, x, y, w, h, preset, pHex, sHex) {
  const P = pHex || bgGradSecondHexWeb(), Sv = sHex || customThemeSlotHex('secondary');
  const B = bgGradientBasesWeb();
  let g = null;
  try {
    if (preset === 'up' || preset === 'down') {
      g = c.createLinearGradient(x, y, x, y + h);
      if (preset === 'up') {
        g.addColorStop(0, bgGradientMixHexWeb(B.hi, P, 0.42));
        g.addColorStop(0.52, bgGradientMixHexWeb(B.mid, P, 0.30));
        g.addColorStop(1, bgGradientMixHexWeb(B.lo, P, 0.20));
      } else {
        g.addColorStop(0, bgGradientMixHexWeb(B.lo, P, 0.20));
        g.addColorStop(0.48, bgGradientMixHexWeb(B.mid, P, 0.30));
        g.addColorStop(1, bgGradientMixHexWeb(B.hi, P, 0.42));
      }
    } else if (preset === 'diag') {
      g = c.createLinearGradient(x, y, x + w, y + h);
      g.addColorStop(0, bgGradientMixHexWeb(B.hi, P, 0.42));
      g.addColorStop(0.52, bgGradientMixHexWeb(B.mid, P, 0.30));
      g.addColorStop(1, bgGradientMixHexWeb(B.lo, P, 0.20));
    } else if (preset === 'radial') {
      g = c.createRadialGradient(x + w / 2, y + h / 2, 0, x + w / 2, y + h / 2, Math.max(1, Math.hypot(w, h) / 2));
      g.addColorStop(0, bgGradientMixHexWeb(B.mid, P, 0.40));
      g.addColorStop(1, bgGradientMixHexWeb(B.lo, P, 0.14));
    } else if (preset === 'dual') {
      // 17.0.6-Alpha1261231_2 #2：双色第二停点也只认第一主题色（背景只跟第一槽），S 不再参与。
      g = c.createLinearGradient(x, y, x, y + h);
      g.addColorStop(0, bgGradientMixHexWeb(B.hi, P, 0.40));
      g.addColorStop(1, bgGradientMixHexWeb(B.lo, P, 0.28));
    }
  } catch (_) { g = null; }
  if (!g) return false;
  c.fillStyle = g; c.fillRect(x, y, w, h);
  return true;
}
/** 选择渐变预设（配色页缩略块点击）；'off' 归一化为 ''（纯色）并立即保存。 */
function setBgGradientWeb(v) {
  const nv = BG_GRADIENT_PRESETS_WEB.some(p => p.key === v) && v !== 'off' ? v : '';
  if ((S.bgGradient || '') === nv) return;
  S.bgGradient = nv;
  saveStore();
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
  host: '', token: '', deviceId: '', remember: false, status: 'connecting', connected: false, everConnected: false,
  snap: null, actions: new Set(), actionsAt: 0, control: null, controlToken: '', actionPending: {}, actionFail: {},
  preview: false, previewMode: 'ship', mode: 'ship', page: clamp(stored.page | 0, 0, 3), playerPage: Math.max(0, stored.playerPage | 0),
  slotsShip: (Array.isArray(stored.slotsShip) && stored.slotsShip.length === 4 &&
    stored.slotsShip.every(a=>Array.isArray(a) && a.length===8 && a.every(v=>typeof v==='string'))
    ? stored.slotsShip : DATA.defaultShip).map(row=>row.slice()),
  slotsPlayer: Array.isArray(stored.slotsPlayer) && stored.slotsPlayer.length === 3 && stored.slotsPlayer.every(v=>typeof v==='string') ? stored.slotsPlayer.slice() : DATA.defaultPlayer.slice(),
  // r20：彻底丢弃旧版数字 slot 编码与任何旧宏记录，只保留字符串动作 id 的自定义组合键
    macros: Array.isArray(stored.macros) ? stored.macros.filter(m => m && typeof m.id === 'string' && m.id.indexOf('__macro:') === 0 && Array.isArray(m.keys)).map(m => ({ id: m.id, name: String(m.name || '组合键').slice(0, 12), keys: m.keys.filter(k => (typeof k === 'string' && k.length && k.indexOf('__macro:') !== 0 && k !== '__macro_entry' && k !== 'v_power_set_on' && k.indexOf('__start') !== 0)).slice(0, 3) })).filter(m => m.keys.length > 0) : [],
  // 17.0.6 改版：默认组合键（便捷离船 / 起飞准备）也允许删除；删除后从菜单/槽位中消失。
  deletedCombos: Array.isArray(stored.deletedCombos) ? stored.deletedCombos.filter(id => id === '__disembark' || id === '__takeoff_prep') : [],
  catalogOrder: normalizeCatalogOrderWeb(stored.catalogOrder),
  emoteOrder: Array.isArray(stored.emoteOrder) && stored.emoteOrder.length ? stored.emoteOrder.filter(id => EMOTE_MAP[id]) : EMOTES.map(e => e[0]),
  favorites: Array.isArray(stored.favorites) ? stored.favorites.filter(id => EMOTE_MAP[id]).slice(0, 8) : [],
  followTheme: stored.followTheme !== false, themeKey: BRAND_MAP[stored.themeKey] ? stored.themeKey : 'RSI',
  playerThemeKey: BRAND_MAP[stored.playerThemeKey] ? stored.playerThemeKey : '',
  customPrimary: normalizeCustomThemeHex(stored.customPrimary),
  customSecondary: normalizeCustomThemeHex(stored.customSecondary),
  customTertiary: normalizeCustomThemeHex(stored.customTertiary),
  // 17.0.6-Alpha1261231_3：自定义主题开关（APK 端设置项 theme_custom_on，随 savedTheme/themeKey 同一 localStorage 存档）：
  // 开 = 整套界面用三槽自定义色派生的独立主题；关 = 主题预设（船厂色块 / 跟随飞船 / 玩家配色）原样呈现。
  themeCustomOn: stored.themeCustomOn === true,
  // 17.0.6-Alpha1261230_8 T02：界面底色渐变预设（'' = 纯色，默认；取值见 BG_GRADIENT_PRESETS_WEB）。
  bgGradient: (typeof stored.bgGradient === 'string' && BG_GRADIENT_PRESETS_WEB.some(p => p.key === stored.bgGradient) && stored.bgGradient !== 'off') ? stored.bgGradient : '',
  themeDrag: null, themeDropAt: 0, themePreview: null,
  notifOn: new Set(Array.isArray(stored.notifOn) ? stored.notifOn : ['SHIP CHANGED','SHIELD LOW','SHIELD DOWN','MAJOR FAULT','MISSILE WARNING','INCOMING HIT','PROXIMITY','QUANTUM TRAVEL','SEAT','DOORS','CONTRACT ACCEPTED','CONTRACT COMPLETE']),
  pal: paletteFromBrand(BRAND_MAP.RSI),
  overlays: { theme: false, lang: false, settings: false, notifSettings: false, cust: false, update: null },
  setTab: 0, setScroll: 0, setAt: 0, setTabAt: 0,
  fb: { sound: 1, haptic: false, level: 60, volume: 80 }, sliderDrag: null, sliderRects: {},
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
  W: 1500, DH: 900, scale: 1, tx: 0, ty: 0, dpr: 1,
  hits: [], langRects: [], themeRects: [],
  hold: null, drag: null, lastTouchAt: 0,
  doorAnim: { target: '', at: 0 }, holdPress: null, deskFull: false,
  comboDelPend: null, ringDrag: null, ringDragDirty: false, _topWheelAt: 0,
  // R8：主界面左右信息列各自的页码（0..3）与触摸状态；页面切换不改变它们。
  // 17.0.6-Alpha1261230_8 T07：infoSwipe（上下滑动切页）已移除，infoTap 为点击切页跟踪。
  infoP: 0, infoLP: 0, infoRP: 0, infoSwipe: null, infoTap: null, _infoWheelAt: 0, ringBars: null,
  lastNow: 0, bootStart: 0, bootSignaled: false, bootDone: false, bootStarted: false, lastRaf: 0,
  fx: { press: {}, rowPrev: {}, rowFlash: {}, pageAt: 0, pageDir: 1, pageSlide: 0, modeSlide: 0, shield: [], shieldAt: [], hull: null, hullHitAt: 0, rippleAt: 0, paletteAt: 0,
    board: { at: 0, hold: false, doneAt: 0, progAtDone: 1, name: '', maker: '', cls: '', key: 'RSI', pendingAt: 0, pending: false, enterAt: 0, leaveAt: 0, leaveByVeh: false, fromPlayer: false, prevSeated: false, prevOnFoot: false, preVeh: false }, lastShip: { name: '', maker: '', cls: '' }, skipTitle: false, bootAt: 0,
    fleetSlide: null, fleetPage: 0,
    star: { state: 'idle', prev: 'idle', at: 0, qAt: 0, qTotal: 0, qDest: '', shieldHitAt: 0, hullHitAt: 0, boost: 0, gear: 0, prog: 0, landedAt: 0,
      qSpool: 0, qCalib: 0, qCalibDest: '', qCalibValid: false, calibProg: 0,
      warnUntil: 0, fallback: 'idle', qWasJump: false, qWasNearArrival: false }
  }
};
// 任务21：载具第一页默认起落架与船灯交换；旧版本默认顺序自动迁移，用户自定义过的不动。
(function migrateSwapGearLightsWeb(){
  try {
    const oldDef = ['v_toggle_landing_system','v_vtol_toggle','v_transform_cycle','v_ifcs_vector_decoupling_toggle','__mining','__salvage','v_flight_advanced_hud_toggle','v_lights'];
    const row = S.slotsShip && S.slotsShip[0];
    if (row && row[0] !== 'v_lights' && JSON.stringify(row) === JSON.stringify(oldDef)) {
      const t = row[0]; row[0] = row[7]; row[7] = t;
    }
  } catch (_) {}
})();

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
    hasQuantum: false, qState: '', spoolRatio: 0, hasCalib: false, calibRatio: 0, qDest: '', hasEta: false, eta: 0,
    masterMode: '', masterSpooled: false,
    hasPower: false, pwPwr: false, pwWpn: false, pwThr: false, pwShld: false, pwCool: false, pwQdrv: false, pwRadr: false, pwLife: false, pwGrav: false, pwEmit: false,
    annPwr: '', annWpn: '', annThr: '', annShld: '', annCool: '', annQdrv: '', annRadr: '', annProx: '', annHit: '', annMisl: '',
    hasWeapons: false, wpnReady: 0, wpnTotal: 0, wpnPowered: 0, hasDecoy: false, hasNoise: false, decoy: 0, noise: 0, wpnPreset: '',
    hasWpnSettings: false, wMagnified: false, wPrecision: false, wStaggered: false, wLagPips: false, wSinglePips: false, wFadingPips: false, wGimbalsLocked: false,
    hasActor: false, locName: '', locPath: null, locHierarchy: null, locId: '', jurisdiction: '', armistice: false, contractTitle: '', contractObj: '', contractGiver: '', contractId: '',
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
    s.sourceAt = Number.isFinite(payload.now)?payload.now:Date.now();
    s.sourceSeq = String(f.header?.sequence ?? '');
    s.jump = st?.jump || f.starboxJump || null;
    s.starboxAddr = f.starboxAddr || null;
    s.starboxMap = f.starboxMap || null;
    // 17.0.6-Alpha1261230_8 T14 透传：跃迁线主快照（外壳/星图从这里读取；quantum from/to + routeHistory≤2）
    s.starboxRoute = f.starboxRoute || null;
    s.jumpAuthority = !!(st && Object.prototype.hasOwnProperty.call(st,'jump')) || Object.prototype.hasOwnProperty.call(f,'starboxJump');
    const veh = obj(f, 'vehicle'), v = veh ? obj(veh, 'state') : null;
    if (v) {
      s.hasVehicle = true; s.shipClass = normalizeVehicleClassWeb(str(v, 'className')); s.shipMaker = str(v, 'manufacturer'); s.shipType = str(v, 'type');
      s.shipName = normalizeVehicleNameWeb(str(v, 'name'));
      if (!s.shipName) s.shipName = s.shipClass;
      const sh = obj(v, 'shields');
      if (sh) {
        const faces = Array.isArray(sh.faces) && [1, 2, 4].includes(sh.faces.length) && sh.faces.every(Number.isFinite)
          ? sh.faces.map(clamp01) : null;
        s.hasShield = Number.isFinite(sh.level) || !!faces;
        s.shieldFaces = faces;
        if (s.hasShield) s.shieldLevel = Number.isFinite(sh.level) ? clamp01(sh.level)
          : faces.reduce((sum, v) => sum + v, 0) / faces.length;
      }
      if (Number.isFinite(v.health) && v.health >= 0 && v.health <= 1) {
        s.hasHealth = true; s.health = v.health;
      }
      const dr = obj(v, 'doors'); if (dr) { s.hasDoors = true; s.doorOpen = str(dr, 'openState'); s.doorLock = str(dr, 'lockState'); }
      if (Object.prototype.hasOwnProperty.call(v, 'lightsEnabled')) { s.hasLights = true; s.lightsOn = !!v.lightsEnabled; }
      const mm = obj(v, 'masterMode'); if (mm) { s.masterMode = str(mm, 'mode'); s.masterSpooled = !!mm.spooled; }
      const qt = obj(v, 'quantumTravel');
      if (qt) {
        s.hasQuantum = true; s.qState = str(qt, 'state'); s.spoolRatio = clamp01(fl(qt, 'spoolRatio', 0));
        // R8：与 Android Snapshot.hasCalib 对齐——只有遥测确实带 calibrationRatio 才允许进入量子校准态。
        s.hasCalib = num(qt, 'calibrationRatio');
        s.calibRatio = clamp01(fl(qt, 'calibrationRatio', 0));
        let dest = str(qt, 'destination'); const qd = obj(qt, 'destination'); if (qd) dest = str(qd, 'displayName') || str(qd, 'id');
        s.qDest = dest || (qd && str(qd,'name')) || '';
        if (Number.isFinite(qt.etaSeconds)&&qt.etaSeconds>=0) {s.hasEta=true;s.eta=qt.etaSeconds;}
        if (Number.isFinite(qt.remainingDistanceM)&&qt.remainingDistanceM>=0) s.qRemaining=qt.remainingDistanceM;
      }
      if (!s.hasSpeed) {
        if (num(v, 'speed')) { s.hasSpeed = true; s.speed = Math.abs(fl(v, 'speed', 0)); }
        else if (num(v, 'groundSpeed')) { s.hasSpeed = true; s.speed = Math.abs(fl(v, 'groundSpeed', 0)); }
      }
      const pw = obj(v, 'power');
      if (pw) {
        s.hasPower = true; s.powerKnown = typeof pw.powerplants === 'boolean'; s.enginesKnown = typeof pw.engines === 'boolean'; s.pwPwr = !!pw.powerplants; s.pwWpn = !!pw.weapons; s.pwThr = !!pw.engines; s.pwShld = !!pw.shieldGenerators;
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
        // 17.0.6：保留完整 hierarchy 与地点 ID，供「中文主行 + 英文小字」准确拆分（locPath 仍为字符串数组，fleet/星图兼容）。
        if (Array.isArray(loc.hierarchy) && loc.hierarchy.length) {
          s.locHierarchy = loc.hierarchy.map(o => ({ id: str(o, 'id'), name: str(o, 'displayName') || str(o, 'name') || str(o, 'id') })).filter(o => o.name);
          s.locPath = s.locHierarchy.map(o => o.name).filter(Boolean);
          const last = s.locHierarchy[s.locHierarchy.length - 1];
          s.locName = last ? last.name : '';
          s.locId = last ? last.id : '';
        }
        if (!s.locName) {
          s.locName = str(loc, 'displayName') || str(loc, 'name') || s.locName;
          s.locId = str(loc, 'id') || s.locId || '';
        }
        const jur = obj(loc, 'jurisdiction'); if (jur) s.jurisdiction = str(jur, 'displayName') || str(jur, 'id'); s.armistice = !!loc.armisticeZone;
      }
      const tc = obj(ast, 'trackedContract'), det = tc ? obj(tc, 'details') : null;
      if (det) {
        s.contractTitle = str(det, 'title'); s.contractGiver = str(det, 'giverName'); s.contractId = str(det, 'contractId');
        s.contractObjDone = Number(det.objectivesCompleted) || 0; s.contractObjTotal = Number(det.objectivesTotal) || 0;
        const co = det.currentObjective; s.contractObj = co && typeof co === 'object' ? str(co, 'text') : (co ? String(co) : '');
        // 合约目的地：不同游戏版本字段名可能不同，按常见字段名兜底提取；没有目的地时保持为空，
        // 后续星动栏显示「一路顺风」，不再拿合约标题冒充目的地。
        let cdRaw = det.destination || det.destinationName || det.location || det.locationName || det.targetLocation
          || det.target || det.missionLocation || det.dropOffLocation || det.dropoffLocation || det.deliveryLocation || '';
        if (!cdRaw && co && typeof co === 'object') cdRaw = co.destination || co.location || co.targetLocation || co.locationName || '';
        let cd = '';
        if (cdRaw && typeof cdRaw === 'object') cd = str(cdRaw, 'displayName') || str(cdRaw, 'name') || str(cdRaw, 'label') || str(cdRaw, 'title') || str(cdRaw, 'id');
        else if (cdRaw) cd = String(cdRaw);
        // 真实遥测里没有 destination 字段：从 currentObjective.text 解析。
        if (!cd) cd = extractContractDestTextWeb(s.contractObj);
        s.contractDest = (cd || '').trim();
      }
      if (!s.contractDest) s.contractDest = (extractContractDestTextWeb(s.contractObj) || '').trim();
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
    // r20：每次登船在首次拿到完整载具信息的那一刻判定一次是否通电；之后仅在遥测发生真实变化时更新
    if (!prevPilot || key !== prevKey || !S.seatEntry || S.seatEntry.key !== key) {
      S.seatEntry = { key, at: now, decided: false, start: !curOn, sig, candAt: 0 };
    }
    const ent = S.seatEntry;
    if (!ent.decided) {
      const fullInfo = !!(s.hasVehicle && (s.hasPower || s.hasSpeed || s.hasShield || s.hasFuel || s.hasQuantum));
      if (fullInfo || now - ent.at > 1200) { ent.decided = true; ent.start = !curOn; ent.sig = sig; ent.candAt = 0; }
    } else if (sig !== ent.sig) {
      if (!ent.candAt) ent.candAt = now;
      if (now - ent.candAt > 280) { ent.start = !curOn; ent.sig = sig; ent.candAt = 0; }
    } else ent.candAt = 0;
    S.seatPowerMem[key] = { off: !curOn, sig, at: now };
    if (key === S.leftPilotKey) S.leftPilotKey = '';
  } else {
    if (prevPilot && prevKey) S.leftPilotKey = prevKey;
    S.seatEntry = null;
    if (S.seatHold && (!pilot || key !== S.seatHold.key)) S.seatHold = null;
  }
}
function seatPowerHeldWeb(s) {
  return !!(s && S.seatEntry && S.seatEntry.decided && S.seatEntry.start && S.seatEntry.key === pilotShipKeyWeb(s) && isPilotSeatSpaceshipWeb(s));
}
/** The speed panel becomes the one-key start plate whenever main power is off — spaceships and
 *  ground vehicles alike, including seat-only ground vehicles with no power block yet. */
function bottomShowsStartWeb(s) {
  if (!s) return false;
  if (seatPowerHeldWeb(s)) return true;
  if (isPilotSeatSpaceshipWeb(s) && S.seatEntry && S.seatEntry.decided && S.seatEntry.key === pilotShipKeyWeb(s)) return !!S.seatEntry.start;
  return !powerOn(s);
}
function speedMoving(s) { return !!(s && s.hasSpeed && Math.abs(Number(s.speed) || 0) > 1.5); }
function shieldBroken(s) {
  if (!s.hasShield || !s.shieldFaces || !s.shieldFaces.length) return false;
  return s.shieldFaces.every(f => f <= 0.001);
}
function shieldZeroWeb(s) {
  if (!s || !s.hasShield) return false;
  if (Array.isArray(s.shieldFaces) && s.shieldFaces.length) return s.shieldFaces.every(f => clamp01(Number(f) || 0) <= 0.001);
  return !(Number(s.shieldLevel) > 0.001);
}
/** NAV（巡航）主模式下护盾由游戏关闭，属于正常状态：不显示 0% 告警，护盾环置灰。 */
function isNavCruise(s) {
  const mm = s && s.masterMode ? String(s.masterMode).toUpperCase() : '';
  return mm.includes('NAV') || mm.includes('CRUISE');
}
function shieldMutedColor(pal) { return mixColor(pal.dim, 0xFF8A9198, 0.65); }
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
function scoreShipAlertLevel(s, fresh = true) {
  if (!s || !s.hasVehicle || !powerOn(s)) return 0;
  let lvl = 0;
  const px = s.annProx || '';
  if (px.includes('MAJOR')) lvl = Math.max(lvl, 3);
  else if (px.includes('MINOR')) lvl = Math.max(lvl, 1);
  // A stale hull sample must not clear an independent proximity warning.
  if (!fresh) return lvl;
  const mm = String(s.masterMode || '').toUpperCase();
  const cruise = isNavCruise(s) || (!mm.includes('SCM') && !mm.includes('STEALTH') && !s.hasShield);
  const hpPct = s.hasHealth ? Math.round(clamp01(s.health) * 100) : null;
  if (!cruise) {
    // 战斗模式：船体/生命低于 50% → 淡红；护盾为 0 → 淡橙；0 < 护盾 < 50% → 淡黄
    if (hpPct !== null && hpPct < 50) lvl = Math.max(lvl, 3);
    if (s.hasShield) {
      const shPct = Math.round(clamp01(Number.isFinite(s.shieldLevel) ? s.shieldLevel : shieldAvgWeb(s)) * 100);
      if (shieldBroken(s) || shPct <= 0) lvl = Math.max(lvl, 2);
      else if (shPct < 50) lvl = Math.max(lvl, 1);
    }
  } else if (hpPct !== null) {
    // 巡航模式：船体生命 50–99% → 淡黄；低于 50% → 淡红
    if (hpPct < 50) lvl = Math.max(lvl, 3);
    else if (hpPct >= 50 && hpPct <= 99) lvl = Math.max(lvl, 1);
  }
  return lvl;
}
const shipAlertLevel = scoreShipAlertLevel;
function playerHealthFrac(s) {
  if (!s || !s.hasPHealth || s.pHealthMax <= 0) return null;
  return clamp01(s.pHealth / s.pHealthMax);
}
function trackPlayerAlert(s, now) {
  if (S.preview || !s) return 0;
  const f = playerHealthFrac(s);
  if (f == null) return 0;
  const prev = S.recovery.prev;
  S.recovery.prev = f;
  // 角色生命值低于 50% → 全屏淡红告警；其余情况保留原有恢复绿色提示。
  if (f < 0.5) return 3;
  if (prev != null && f > prev + 0.002) S.recovery.until = now + 900;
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
  s.hasDoors = true; s.doorOpen = 'DOOR_OPEN_STATE_CLOSED'; s.doorLock = 'DOOR_LOCK_STATE_UNLOCKED';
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
const bridge=window.SBBridge;
let fleet=null,sessionNumber=0;
const pendingRequests=new Set();
function getBase(){return bridge.origin(S.host);}
function authHeaders(extra){return bridge.headers(S.token,extra);}
async function baseFetch(path,opts={}) {
  const base=getBase(),token=S.token,session=sessionNumber,ctl=new AbortController();
  if (!token) throw new Error('unauthorized');
  const abort=()=>ctl.abort();
  if (opts.signal?.aborted) ctl.abort();
  else opts.signal?.addEventListener('abort',abort,{once:true});
  pendingRequests.add(ctl);
  const current=()=>session===sessionNumber && S.token===token && base===getBase();
  try {
    const r=await bridge.json(base,path,token,{...opts,signal:ctl.signal},
      opts.signal ? 60000 : path.startsWith('/api/squad/')?16000:7500);
    if (!current()) throw new Error('cancelled');
    return r;
  } catch(e) {
    if (!current()) throw new Error('cancelled');
    if (e.status===401 && e.body?.authRequired) forgetAuthorization();
    else if (e.body?.ok===false) return e.body;
    throw e;
  } finally {
    opts.signal?.removeEventListener('abort',abort); pendingRequests.delete(ctl);
  }
}
// ------------------------------------------------------------------ voice bridge API (single StarBoxV bridge)
function voicePost(path, body, timeoutMs) {
  const ctl = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = ctl ? setTimeout(() => { try { ctl.abort(); } catch (_) {} }, timeoutMs || 16000) : 0;
  const opts = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) };
  if (ctl) opts.signal = ctl.signal;
  return baseFetch(path, opts).finally(() => { if (timer) clearTimeout(timer); });
}
/** 17.0.6-Alpha1261230_8 T09：星桥语音等待队列落地（≤3 条；来自 SSE voice_queue 或 /api/voice/state）。
 *  voice_queue 带 seq 单调递增，seq 不大于已见值直接丢弃；state 快照无 seq 传 0（仅当内容变化时应用）。 */
function voiceQueueApplyWeb(v, e, seq) {
  if (!v || !e || typeof e !== 'object') return;
  if (Number.isFinite(seq) && seq > 0) {
    if (seq <= (v.queueSeq || 0)) return;
    v.queueSeq = seq;
  }
  const q = Array.isArray(e.queue) ? e.queue.filter(x => typeof x === 'string').slice(0, 3) : [];
  const cur = typeof e.current === 'string' ? e.current : '';
  if (q.join('\n') !== (v.queue || []).join('\n') || cur !== (v.current || '')) {
    v.queue = q; v.current = cur;
  }
  if (typeof e.test_text === 'string' && e.test_text) v.testText = e.test_text;
}
/** SSE voice_queue 事件入口：data = {"seq":<int>,"queue":[…≤3],"current":"…"}（全量快照）。 */
function voiceQueueEventWeb(e) {
  if (!e || typeof e !== 'object') return;
  voiceQueueApplyWeb(S.voice, e, Number(e.seq));
}
function voiceMergeState(res) {
  if (!res) return;
  const v = S.voice;
  if (res.bridge) v.bridge = res.bridge;
  if (res.engine) v.engine = res.engine;
  // 17.0.6-Alpha1261230_8 T09：/api/voice/state 顶层新增 queue / current / test_text（无 seq，直接应用）
  voiceQueueApplyWeb(v, res, 0);
  if (!res.settings) return;
  const st=voiceNormalizeSettings({alerts_ver:3,hf_defaults_ver:2,...(voiceClone(res.settings)||res.settings)});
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
    cur.ai_brain = Object.assign({}, st.ai_brain);
    voiceNormalizeSettings(cur);
  }
  hfQueueDefaultsPush(v);
}
function voiceLocalApply(patch) {
  const v = S.voice, st = v.settings;
  if (!v.pending) v.pending = { settings: {}, alerts: {}, preset: null, ai: false };
  for (const k of VOICE_PATCH_KEYS) {
    if (patch && patch[k] !== undefined) {
      st[k] = patch[k];
      v.pending.settings[k] = patch[k];
    }
  }
  if (patch && patch.hf_alert_freqs && typeof patch.hf_alert_freqs === 'object') {
    v.pending.hf_alert_freqs = Object.assign({}, v.pending.hf_alert_freqs || {});
    Object.keys(patch.hf_alert_freqs).forEach(code => {
      const fv = parseInt(patch.hf_alert_freqs[code], 10);
      if (HF_ALERT_FREQ_CHOICES.indexOf(fv) < 0) return;
      hfSetLocalFreq(code, fv);
      v.pending.hf_alert_freqs[code] = fv;
    });
  }
  if (patch && patch.preset) {
    st.preset = patch.preset;
    v.pending.preset = patch.preset;
    const pr = (st.presets || VOICE_PRESETS_DEFAULT).find(x => x.id === patch.preset);
    if (pr) { st.preset_label = pr.label; st.voice_rate = pr.rate;delete v.pending.settings.voice_rate; }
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
  return { on: n, total: total || VOICE_ALERTS_DEFAULT.length };
}
function voiceChanged(opt) {
  const v=S.voice;
  v.revision=(v.revision||0)+1;v.pendingBlocked=false;
  if(voiceIsLocalMode()){
    if(!opt?.silent&&!v.unsaved)notifyEssential(webText('已存本机，连接后同步','Saved locally. Syncs after pairing.'),false);
    return Promise.resolve({ok:true,local:true});
  }
  return voiceSyncPending();
}
function voiceApplySettings(patch,opt) {voiceLocalApply(patch);return voiceChanged(opt);}
function voiceApplyAlert(key,val,opt) {voiceLocalAlert(key,val);return voiceChanged(opt);}
function voiceApplyPreset(id,opt) {voiceLocalApply({preset:id});return voiceChanged(opt);}
async function voicePlayWeb(report,text) {
  const v=S.voice, session=sessionNumber;
  if(voiceIsLocalMode()){
    notifyEssential(webText('请先连接星桥，在电脑端播报','Pair with StarBridge to play on the PC.'),false);
    return false;
  }
  if(v.settings.mute){
    notifyEssential(webText('请先开启播报总开关','Unmute voice first.'),true);return false;
  }
  if(v.playing)return false;
  v.playing=true;
  try {
    if(v.task)await v.task;
    if(voiceIsLocalMode()||session!==sessionNumber)return false;
    if(v.localPending){notifyEssential(webText('请先同步语音设置','Sync voice settings first.'),true);return false;}
    // 17.0.6-Alpha1261230_8 T09a：试听统一文本改用星桥下发的 test_text
    // （「星盒语音播报测试，机长您好，当前播报链路正常」）；尚未拿到时提交空文本，由引擎兜底播同一句。
    const msg=text||v.testText||'';
    const res=await voicePost(report?'/api/voice/status':'/api/voice/test',report?{}:{text:msg},20000);
    if(!res?.ok||res.speak_ok===false)throw new Error('voice');
    voiceMergeState(res);
    notifyEssential(report?webText('飞船状态已加入播报队列','Ship report queued.'):webText('已发送电脑端试听','Voice test queued on the PC.'),false);
    return true;
  }catch{
    if(session===sessionNumber)notifyEssential(report?webText('状态播报失败，请检查遥测与星声','Report failed. Check telemetry and voice.'):webText('试听失败，请检查音色与星声','Playback failed. Check voice settings.'),true);
    return false;
  }finally{if(session===sessionNumber)v.playing=false;}
}
function voiceTestSpeak(text) {return voicePlayWeb(false,text);}
function voiceStatusReport() {return voicePlayWeb(true);}
async function voiceAutoland() {
  const v=S.voice,session=sessionNumber;
  if(v.hinting)return;
  const stop=!!v.engine?.telemetry?.auto_landing?.active;
  if(voiceIsLocalMode()||(!stop&&(!isPilotSeatSpaceshipWeb(S.snap)||!hullFreshWeb(S.snap)))) {
    notifyEssential(webText('需连接星桥并进入飞船驾驶位','Enter a live ship pilot seat first.'),true);return;
  }
  v.hinting=true;
  try{
    const res=await voicePost('/api/voice/autoland',{action:stop?'stop':'start'},14000);
    if(!res?.ok)throw new Error('landing');
    voiceMergeState(res);
    notifyEssential(stop?webText('降落提示已停止','Landing hints stopped.'):webText('仅语音提示，请手动降落','Voice guidance only. Land manually.'),false);
    if(!res.engine)refreshVoiceState(true);
  }catch{
    if(session===sessionNumber)notifyEssential(webText('降落提示未切换，请检查遥测与星声','Check telemetry and voice before retrying.'),true);
  } finally {if(session===sessionNumber)v.hinting=false;}
}
function voiceRestartEngine() {
  if (voiceIsLocalMode()) { notify(S.preview ? T('预览模式无需重连') : T('尚未连接星桥'), true); return; }
  notify(T('正在重连语音引擎…'), true);
  voicePost('/api/voice/restart', {}, 24000).then(res => {
    if (!res || res.ok === false) throw new Error((res && res.error) || T('重连失败'));
    voiceMergeState(res); S.voice.pendingBlocked=false;voiceSyncPending();notifyEssential(T('语音引擎已重连'),false);
  }).catch(err => notify(T('重连失败') + ' · ' + (err.message || ''), false));
}
// Serialize edits and only acknowledge fields that still match the sent snapshot.
// Air-gapped preview preferences never include credentials, speech or flight actions.
function voiceSyncPending() {
  const v=S.voice,session=sessionNumber;
  if (!v?.localPending||voiceIsLocalMode()||v.pendingBlocked||(v.origin&&v.origin!==getBase())) return Promise.resolve(false);
  if(v.syncing)return v.task;
  v.syncing=true;
  const live=()=>session===sessionNumber&&S.voice===v&&!voiceIsLocalMode();
  v.task=(async()=>{
    let last;
    while(live()){
      const p=voicePendingSafe(v.pending);
      if(!p)break;
      const settings={...p.settings};
      if(Object.keys(p.hf_alert_freqs).length)settings.hf_alert_freqs=p.hf_alert_freqs;
      const [alert]=Object.keys(p.alerts);
      const op=p.preset?'preset':Object.keys(settings).length?'settings':'toggle';
      const body=op==='preset'?{preset:p.preset}:op==='settings'?settings:{key:alert,value:p.alerts[alert]};
      last=await voicePost('/api/voice/'+op,body,16000);
      if(!live())return false;
      if(!last?.ok)throw new Error('sync');
      const q=v.pending;
      if(!q)break;
      if(op==='settings'){
        for(const kind of ['settings','hf_alert_freqs']){
          for(const k of Object.keys(p[kind]))if(q[kind]?.[k]===p[kind][k])delete q[kind][k];
        }
      }else if(op==='preset'){
        if(q.preset===p.preset)q.preset=null;
      }else if(q.alerts?.[alert]===p.alerts[alert])delete q.alerts[alert];
      saveVoiceStore();
    }
    if(!live())return false;
    v.pending=null;v.localPending=false;v.source='bridge';v.pendingBlocked=false;
    voiceMergeState(last);saveVoiceStore();
    return true;
  })().catch(()=>{
    if(live()){
      v.pendingBlocked=true;
      notifyEssential(webText('语音设置未同步，重连后重试','Voice settings pending. Reconnect to retry.'),true);
    }
    return false;
  }).finally(()=>{if(session===sessionNumber){v.syncing=false;v.task=null;}});
  return v.task;
}
function refreshVoiceState(force, skipSync) {
  const v = S.voice;
  if (S.preview || !S.token) return Promise.resolve(null);
  if (v.fetching || v.applying > 0 || v.syncing) return Promise.resolve(null);
  const session=sessionNumber,revision=v.revision;
  v.fetching = true;
  return baseFetch('/api/voice/state', { method: 'GET' }).then(res => {
    if(session!==sessionNumber)return null;
    v.fetching = false; v.lastFetch = Date.now();
    if(revision!==v.revision||v.syncing||S.preview||v.applying)return null;
    if (!res) return null;
    const st = res.settings;
    // 只有没有正在进行的设置提交时，才允许把本机待同步设置重放出去；
    // 否则极速连点期间轮询回包会误触发 voiceSyncPending，把本地最新音量覆盖回旧值，表现为“点了没反应”。
    if (v.localPending && !skipSync && !v.syncing && v.applying === 0) {
      voiceMergeState(res);
      voiceSyncPending();
      return res;
    }
    voiceMergeState(res);
    return res;
  }).catch(err => {
    if(session!==sessionNumber)return null;
    v.fetching = false;
    v.engine = Object.assign({}, v.engine, { ready: false, error: err.message || String(err) });
    return null;
  });
}
function handleDisconnect(reason) {
  const fast=S.connected&&S.liveStatus==='live'&&S.lastSnapAt>0&&Date.now()-S.lastSnapAt<1200;
  clearTimeout(S.reconnectTimer);
  if (S.es) {S.es.close();S.es=null;}
  sessionNumber++;
  if(S.voice) {
    Object.assign(S.voice,{fetching:false,syncing:false,pendingBlocked:false,task:null,applying:0,hinting:false,playing:false,
      engine:{ready:false,telemetry:{}},bridge:null,queue:[],current:'',queueSeq:0});
    if(S.voice.modalOpen)closeAiModal();
  }
  for (const request of pendingRequests) request.abort();
  pendingRequests.clear();
  invalidateControlsWeb(); cancelAllPressesWeb(); dialogueEventWeb({phase:'idle'});dialogueWeb.turn=-1;dialogueWeb.seq=-1;dialogueWeb.ended=false;
  fleet?.disconnect(reason);
  resetHullHoloWeb();
  S.fx.board.exitRim=null;
  S.lastSnapAt=0; S.lastStreamAt=0; S.snap=null; resetStarWeb();
  S.connected=false; S.liveStatus=''; S.linkLost=S.everConnected;
  S.status=S.token?'offline':'need_pair';
  S.alert.target=0; S.alert.alpha=0; S.alert.prevLvl=0; S.alert.prevAlpha=0;
  if (!S.preview) {
    S.mode='ship'; S.modeCand=null;
    const b=S.fx.board;
    Object.assign(b,{at:0,hold:false,doneAt:0,pending:false,enterAt:0,leaveAt:0,leaveByVeh:false,
      fromPlayer:false,prevSeated:true,prevOnFoot:false,preVeh:true,pendingAt:0});
  }
  if(S.token)S.reconnectTimer=setTimeout(connectStream,fast?250:2000);
}
function handlePayloadData(data) {
  S.lastStreamAt = Date.now();
  let payload; try { payload = JSON.parse(data); } catch (_) { return; }
  const seq=String(payload?.frame?.header?.sequence??'');
  if (payload?.frame && S.snap && S.liveStatus==='live' && payload?.status?.status==='live') {
    if(Number.isFinite(payload.now)&&payload.now<S.snap.sourceAt)return;
    if(/^\d{1,20}$/.test(seq)&&/^\d{1,20}$/.test(S.snap.sourceSeq)&&
      BigInt(seq)<BigInt(S.snap.sourceSeq)&&Date.now()-S.lastSnapAt<1500)return;
  }
  fleet?.clock(payload?.now);
  if (payload?.status) {
    const paused=payload.status.updating===true;
    if(paused&&!S.updating) {
      invalidateControlsWeb();
      fleet?.release();
      notifyEssential(webText('星桥正在更新，完成后请重新操作','StarBridge is updating. Resume when it is ready.'),true);
    }
    S.updating=paused;
    if(!paused&&payload.status.control)applyControlMeta(payload.status);
  }
  // SSE `event: status` (and the very first message on connect) carries only {now, status} with NO
  // frame. It is a link-health heartbeat: it must NEVER replace S.snap or feed the seat / boarding
  // state machine. Treating it as a snapshot made "actor & vehicle missing" → leaving WAITING page →
  // next real frame "seated appeared" → ENTERING → boarding card → ship page → heartbeat → … loop.
  if (!obj(payload, 'frame')) {
    const st = obj(payload, 'status');
    if (st) {
      const stt = str(st, 'status') || S.status;
      S.liveStatus = stt;
      if (stt !== 'live') {
        S.lastSnapAt = 0;
        invalidateControlsWeb();
        resetHullHoloWeb(); resetStarWeb();
      }
      if (S.snap) S.snap.bridgeStatus = stt;
      if (stt !== 'live' || S.connected) S.status = stt;
      S.statusAt = Date.now();
    }
    return;
  }
  const before = activeContextWeb();
  const snap = parseSnapshot(payload);
  // Save only an unlabelled rim for a confirmed departure, never the snapshot.
  const outgoingRim = hullHoloWeb.revealAt === null ? null : hullHoloWeb.border;
  const continuous = snap.bridgeStatus === 'live' && snap.hasVehicle && hullFreshWeb(S.snap) &&
    pilotShipKeyWeb(snap) === pilotShipKeyWeb(S.snap);
  if (!continuous) resetHullHoloWeb();
  const wasConnected = S.connected;
  let prevSnap = S.snap;
  // 全端修复：处于预览模式期间若游戏遥测成功连接（收到 live 帧），立即退出预览并进入真实游戏页，
  // 在下方连接成功处气泡提示「已进入游戏」，不再停留在预览模式。
  const wasPreviewWeb = S.preview;
  // 仅当真正进入游戏（有载具帧，或角色已在座/已下地行走）才自动退出预览；
  // 已连接但仍停留在主菜单/等待页时允许正常停留在预览模式。
  const inGameNowWeb = snap.bridgeStatus === 'live' && snap.hasFrame
    && (snap.hasVehicle || (snap.hasActor && (seated(snap) || onFoot(snap))));
  const autoExitPreview = S.preview && inGameNowWeb;
  // 由等待页面进入游戏（首个 live 帧 / 断线重连后的 live 帧）：收到遥测的同时气泡提示「已进入游戏」。
  const entersGameWeb = !wasPreviewWeb && inGameNowWeb
    && !(prevSnap && prevSnap.bridgeStatus === 'live' && (prevSnap.hasVehicle || (prevSnap.hasActor && (seated(prevSnap) || onFoot(prevSnap)))));
  if (autoExitPreview) {
    prevSnap = null;
    S.snap = snap;
    exitPreview(true);
  }
  const seatedNowSnap = snap.hasActor && seated(snap);
  // Seat-only fallback for ground vehicles (e.g. RSI Ursa) whose vehicle.state frame is missing
  // until powered on: actor.seated still routes into 载具模式 with a generic ground-vehicle panel.
  snap.seatOnly = !S.preview && snap.bridgeStatus === 'live' && !snap.hasVehicle && seatedNowSnap;
  // Backfill identity from the seat label so the star bar / theme / panel know the real ground
  // vehicle name and manufacturer even while vehicle.state is still absent.
  applySeatIdentityWeb(snap);
  prepareGroundSnapWeb(snap);
  clearTimeout(S.disconnectGraceTimer);
  S.snap = snap;
  S.lastStreamAt = Date.now();
  S.lastSnapAt = snap.bridgeStatus === 'live' ? S.lastStreamAt : 0;
  S.connected = true; S.linkLost = false; S.status = snap.bridgeStatus || 'live';
  S.liveStatus = S.status; S.statusAt = S.lastStreamAt;
  if (snap.bridgeStatus === 'live' && !S.preview) { try { updateLedgerWeb(snap); } catch (_) {} }
  if ((autoExitPreview || entersGameWeb) && document.hidden) notifyEssential(T('已进入游戏'), false);
  trackStarBarWeb(prevSnap, snap);
  trackPilotPowerMemoryWeb(snap, prevSnap);
  if (!S.everConnected || !wasConnected) {
    S.everConnected = true;
    if (!S.introShown) {
      const nowT = Date.now();
      // 17.0.6-r6：本次桌面/启动流程只播一次启动动画。启动画面（APK 同款 1500+700）已在页面显示时
      // 完整播放过；之后才连上（延迟连接/重连）时直接进入主界面，不再重播启动动画。
      S.introByBoot = !!S.bootStarted;
      S.introStart = nowT; S.introShown = true;
    }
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
      // 与 Android introDone 同步：splash + reveal 结束后才允许触发登船动效。
      const booted = S.introShown && introElapsedWeb(tn) > SPLASH_MS + REVEAL_MS && !!prevSnap;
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
        if (!byLossOnly && outgoingRim && !b.leaveAt && !b.hold && centerMotionWeb(tn)) {
          b.exitRim = outgoingRim;
        }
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
  if (before !== activeContextWeb()) {
    cancelActionGesturesWeb();
    S.actionsFetchedAt = 0;
    S.actions = new Set();
  }
  // 17.0.6：动作表超过 30s 未更新时强制刷新一次，避免 sendAction 的 45s 过期闸门把按键吞掉。
  if (snap.bridgeStatus === 'live') refreshActions(Date.now() - (S.actionsAt || 0) > 30000);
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
const GROUND_EXCLUDED_RE = /(?:^|[^a-z0-9])(?:atls|atlas|hm6|ballista|centurion|spartan|弩炮|百夫长|斯巴达|机甲)(?![a-z0-9])/i;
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
  if (!s.hasRadarAlt) return false;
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
  if (F.state === 'landing' && t - F.landedAt >= 3000) { F.baseTarget='player'; chooseStarWeb(F,t); }
}
function starLandingActiveWeb(s) {
  if (!s || !s.hasVehicle || isGroundVehicleWeb(s)) return false;
  // 起落架展开但距接触面距离为空值 → 视为高空/太空环境，回默认模式（不显示降落卡）。
  if (s.isLanded) return !!s.hasRadarAlt;
  const g = String(s.gear || '').toUpperCase();
  const gearOut = g.includes('DEPLOYED') || g.includes('DEPLOYING');
  if (!gearOut) return false;
  if (!s.hasRadarAlt || s.radarAlt === null || s.radarAlt === undefined || !isFinite(Number(s.radarAlt))) return false;
  return s.radarAlt >= 0 && s.radarAlt < 450;
}
// 官方遥测 trackedContract 只有标题与当前目标文本（无独立目的地字段），因此优先从目标文本里解析目的地。
function cleanContractTextWeb(raw) {
  return String(raw || '').replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/\s+/g, ' ').trim();
}
function extractContractDestTextWeb(raw) {
  const s = cleanContractTextWeb(raw);
  if (!s) return '';
  const pats = [
    /(?:目的地|Destination)[:：\s]+([^,，。;；\n]+)/i,
    /(?:deliver(?:ed|ing)?(?:\s+\w+){0,6}?\s+to|transport(?:ed|ing)?(?:\s+\w+){0,5}?\s+to|take\s+.+?\s+to|bring\s+.+?\s+to|送至|送到|运送到|运送至|运输到|运输至|交付到|交付至|递送到|递送至|送往)\s*[:：]?\s*([^,，。;；\n]+)/i,
    /(?:go|travel|head|fly|proceed|move|return|get|report|come|jump|quantum)\s+to\s+([^,，。;；\n]+)/i,
    /(?:arrive|arrived)\s+(?:at|in|on)\s+([^,，。;；\n]+)/i,
    /(?:reach|visit|find|meet|contact|locate|enter|board|land\s+at|land\s+on)\s+([^,，。;；\n]+)/i,
    /(?:前往|抵达|到达|来到|返回|赶往|飞往|航行至|航行到|跃迁至|跃迁到|去往)\s*[:：]?\s*([^,，。;；\n]+)/,
    /在\s*([^,，。;；\n]+?)\s*(?:附近|找到|寻找|搜寻|收集|取回|等待|交付|运送|完成|与|和)/,
  ];
  for (const re of pats) {
    const m = s.match(re);
    if (m && m[1]) {
      const d = m[1].trim().replace(/^["'“”‘’「」【】]+|["'“”‘’「」【】]+$/g, '').replace(/[的地得\s]+$/g, '').trim();
      if (d.length >= 2 && d.length <= 48) return d;
    }
  }
  return '';
}
function formatContractDestWeb(raw) {
  const s = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!s) return '';
  let cn = '', hasEn = false;
  for (const ch of s) {
    if (/[\u3400-\u9fff]/.test(ch)) cn += ch;
    else if (/[A-Za-z0-9]/.test(ch)) hasEn = true;
  }
  if (cn && hasEn) {
    const en = s.replace(/[^\x00-\x7F]+/g, ' ').replace(/\s+/g, ' ').trim();
    return en ? (cn + ' · ' + en) : cn;
  }
  return s;
}
function resetStarWeb() {
  S.fx.star={state:'idle',prev:'idle',baseTarget:'idle',at:Date.now(),qAt:0,qTotal:0,qDest:'',
    shieldHitAt:0,hullHitAt:0,boost:0,gear:0,prog:0,landedAt:0,qSpool:0,qCalib:0,qCalibValid:false,
    qCalibDest:'',calibProg:0,warnUntil:0,interruptUntil:0,missile:false,seenJump:new Set()};
}
function jumpTrackWeb(f,s,jumping,t){
  if(!s.hasFrame||s.bridgeStatus!=='live'||!s.hasVehicle||!s.hasQuantum||!s.qState||
      /UNSPECIFIED$/.test(s.qState)||s.hasActor&&!seated(s)){
    f.travel=null;f.jumpKind='';f.interruptUntil=0;f.jumpUntil=0;return;
  }
  const prev=f.travel,context=[pilotShipKeyWeb(s),s.seatName,s.crewRole].join('|');
  if(f.jumpContext!==context){
    f.travel=null;f.jumpKind='';f.interruptUntil=0;f.jumpUntil=0;f.jumpContext=context;
  }
  if(jumping){
    const eta=s.hasEta&&Number.isFinite(s.eta)&&s.eta>=0?s.eta:null;
    const dist=Number.isFinite(s.qRemaining)&&s.qRemaining>=0?s.qRemaining:null;
    const linked=prev&&prev.context===context&&t-prev.t<=1500&&(!s.qDest||!prev.dest||prev.dest===s.qDest);
    const falling=linked&&((eta!==null&&prev.eta!==null&&prev.eta>=eta)||(dist!==null&&prev.dist!==null&&prev.dist>=dist));
    const conflict=eta!==null&&eta>2.5&&dist!==null&&dist<=50;
    const near=eta!==null&&eta<=2.5||dist!==null&&dist<=1000;
    f.travel={context,t,dest:s.qDest,eta,dist,arrived:!!(!conflict&&near&&falling),
      far:!conflict&&!near&&(eta!==null?eta>2.5:dist!==null&&dist>10000)};
    f.jumpKind='';f.interruptUntil=0;f.jumpUntil=0;return;
  }
  let outcome=s.jump;
  if(!s.jumpAuthority&&!outcome&&prev?.context===context&&t-prev.t<=1500){
    outcome={kind:prev.arrived?'arrived':prev.far?'interrupted':'unknown',at:s.sourceAt||t,id:'travel-'+(f.travelCount=(f.travelCount||0)+1)};
  }
  f.travel=null;
  if(!outcome?.id||!Number.isFinite(outcome.at)||!['arrived','interrupted','unknown'].includes(outcome.kind))return;
  if(!f.seenJump)f.seenJump=new Set();
  if(f.seenJump.has(outcome.id))return;
  f.seenJump.add(outcome.id);
  if(f.seenJump.size>96)f.seenJump.delete(f.seenJump.values().next().value);
  const age=(s.sourceAt??t)-outcome.at;
  if(age<0||age>=4000)return;
  f.jumpKind=outcome.kind;f.jumpUntil=t+4000-age;
  f.interruptUntil=outcome.kind==='interrupted'?f.jumpUntil:0;
}
function chooseStarWeb(f,t) {
  const base=f.baseTarget||'idle';
  let target=base;
  const ordinary=['idle','maker','player','boost'].includes(base);
  if(ordinary&&f.contractAt&&t-f.contractAt<7400)target='contract';
  if(ordinary&&f.uecAt&&t-f.uecAt<5000)target='uec';
  if(f.jumpUntil>t && f.jumpKind==='unknown'&&ordinary)target='uncertain';
  if(f.interruptUntil>t)target='interrupt';
  if(f.missile)target='missile';
  f.warnUntil=target==='interrupt'?f.interruptUntil:0;
  if(target!==f.state){f.prev=f.state;f.state=target;f.at=t;}
}
function trackStarBarWeb(prev, s) {
  const tn=Date.now();
  if(!s?.hasFrame||s.bridgeStatus!=='live'){resetStarWeb();return;}
  if(prev && (prev.bridgeStatus!=='live'||prev.playerName!==s.playerName))resetStarWeb();
  const F=S.fx.star;
  if(prev && (pilotShipKeyWeb(prev)!==pilotShipKeyWeb(s)||prev.seatName!==s.seatName||prev.crewRole!==s.crewRole)){
    F.missile=false; F.shieldHitAt=0; F.hullHitAt=0; F.landedAt=0; F.calibDoneAt=0;
    F.qAt=0;F.qCalibValid=false;F.calibProg=0;
  }
  if (prev && s && s.hasFrame && s.bridgeStatus === 'live' && prev.shipClass === s.shipClass) {
    if (prev.hasHealth && s.hasHealth && s.health < prev.health - 0.0005) F.hullHitAt = tn;
    const navNow = isNavCruise(s), navPrev = isNavCruise(prev);
    // 战斗↔巡航模式切换时护盾由游戏开/关导致的快速变化不算受击，并清除残留受击/拖尾，防止切回战斗时闪白光。
    if (navNow !== navPrev) {
      F.shieldHitAt = 0; F.shieldDropAt = 0; SH.flashAt = 0;
      for (let i = 0; i < 4; i++) { SH.rippleAt[i] = 0; SH.tw[i] = 0; SH.ready[i] = false; }
    }
    if (prev.hasShield && s.hasShield && !navNow && !navPrev) {
      let drop = s.shieldLevel < prev.shieldLevel - 0.0005;
      if (!drop && prev.shieldFaces && s.shieldFaces && prev.shieldFaces.length === s.shieldFaces.length) {
        for (let i = 0; i < s.shieldFaces.length; i++) if (s.shieldFaces[i] < prev.shieldFaces[i] - 0.0005) { drop = true; break; }
      }
      if (drop) { F.shieldHitAt = tn; SH.flashAt = tn; }
    }
  }
  let qJump = false, qCalib = false, wasCalibActive = false, calNow = 0;
  if (s && s.hasQuantum) {
    const qs = String(s.qState || '').toUpperCase();
    // R8：对齐 Android CockpitView（R7 现状）——量子状态判定与旧 Alpha 一致：
    // 只有真正处于跃迁态（TRAVELING/JUMPING 或带 ETA 的未知态）才算跃迁；校准相位（CALIBRATING/CALIBRATION/ALIGNING
    // 或空状态且 0<ratio<1）且遥测带 calibrationRatio 时进入校准态；蓄能（SPOOL）/空闲中的陈旧比例不算。
    const qTravel = qs.endsWith('TRAVELING') || qs === 'TRAVEL';
    const qLegacyJump = qs.endsWith('JUMP') || qs.endsWith('JUMPING') || qs === 'JUMP';
    const qIdleLike = qs.includes('SPOOL') || qs.includes('CALIB') || qs.includes('IDLE') || qs.includes('ALIGN') || qs.includes('OFF') || qs.includes('COOLDOWN');
    const destOk = !!(s.qDest && String(s.qDest).trim());
    const etaOk = s.hasEta && s.eta > 0.5 && destOk && !qIdleLike && (qs === '' || qTravel);
    qJump = qTravel || qLegacyJump || etaOk;
    calNow = clamp01(Number(s.calibRatio) || 0);
    qCalib = !qJump && !!s.hasCalib && (qs.endsWith('CALIBRATING') || qs.endsWith('CALIBRATION') || qs.endsWith('ALIGNING')
      || (calNow > 0 && calNow < 1 && !qs.includes('SPOOL') && !qs.includes('OFF'))
      || (qs === '' && calNow > 0 && calNow < 1));
    wasCalibActive = !!F.qCalibValid;
    if (qJump) {
      const d = String(s.qDest || '').trim();
      if (!F.qAt || d !== F.qDest) { F.qAt = tn; F.prog = 0; F.qDest = d; F.qTotal = (s.hasEta && s.eta > 0) ? s.eta : 0; F.qResetAt = tn; }
      if (s.hasEta && s.eta > F.qTotal) F.qTotal = s.eta;
      F.qCalibValid = false; F.qCalibDest = ''; F.calibProg = 0;
    } else if (qCalib) {
      const d = String(s.qDest || '').trim();
      if (!F.qCalibValid || d !== F.qCalibDest) F.calibProg = 0;
      F.qCalibValid = true; F.qCalibDest = d;
      F.qCalib = calNow; F.qSpool = clamp01(Number(s.spoolRatio) || 0);
      F.qAt = 0; F.qDest = ''; F.qTotal = 0;
    } else {
      F.qAt = 0; F.qDest = ''; F.qTotal = 0;
      F.qCalibValid = false; F.qCalibDest = ''; F.qCalib = 0; F.qSpool = 0; F.calibProg = 0;
    }
  } else { F.qAt = 0; F.qDest = ''; F.qTotal = 0; F.qCalibValid = false; F.qCalibDest = ''; F.qCalib = 0; F.qSpool = 0; F.calibProg = 0; }
  // R8：完成绿闪触发条件对齐 Android：校准进行中 → 进入跃迁，或校准比例首次到达 100%。
  if (wasCalibActive && (qJump || (qCalib && calNow === 1 && (Number(prev?.calibRatio) || 0) < 1))) F.calibDoneAt = tn;
  const liveFrame=true;
  jumpTrackWeb(F,s,qJump,tn);
  // 截取合约状态：仅在合约标识由空/旧合约切换为新合约时触发一次中央「已接取合约」淡入淡出。
  const contractKey = (s.contractId || s.contractTitle) ? [s.contractId||'',s.contractTitle||''].join('|') : '';
  // 中英混排目的地按“先中文、后英文”显示，例如「新巴贝奇 · New Babbage」。
  if (contractKey) {
    if (F.prevContractKey === undefined) F.prevContractKey = contractKey;
    if (contractKey !== F.prevContractKey) {
      F.contractAt = tn;
      F.contractDest = formatContractDestWeb(s.contractDest || '');
      F.contractTitle = String(s.contractTitle || s.contractGiver || '').trim();
    }
    if (F.contractAt && !F.contractDest) F.contractDest = formatContractDestWeb(s.contractDest || '');
    F.prevContractKey = contractKey;
  } else if (liveFrame) F.prevContractKey = '';
  // 17.0.6-Alpha1261227_7-r17：玩家资金（UEC）变化检测 —— 玩家/载具模式下星动栏金色大字动效
  {
    const _uecRaw = (liveFrame && s) ? String(s.uec === undefined || s.uec === null ? '' : s.uec).replace(/[^0-9.\-]/g, '') : '';
    const _uecVal = _uecRaw === '' ? NaN : Number(_uecRaw);
    if (Number.isFinite(_uecVal)) {
      if (F.prevUec === undefined) F.prevUec = _uecVal;
      else if (Math.abs(_uecVal - F.prevUec) >= 0.5) {
        F.uecAt = tn; F.uecDelta = Math.round(_uecVal - F.prevUec); F.uecCur = Math.round(_uecVal);
        F.prevUec = _uecVal;
      }
    }
  }
  if (starTouchingDownWeb(s)) { if (!F.landedAt) F.landedAt = tn; }
  else F.landedAt = 0;
  const landedDone = !!(F.landedAt && tn - F.landedAt >= 3000);
  let baseTarget = 'idle';
  if (s && (S.connected || S.preview)) {
    if (effectiveMode() === 'player') baseTarget = 'player';
    else if (effectiveMode() === 'ship') {
      if (qJump) baseTarget = 'quantum';
      else if (qCalib) baseTarget = 'calib';
      else if (starLandingActiveWeb(s) && !landedDone) baseTarget = 'landing';
      else if (s.hasVehicle && s.hasBoost && s.boostEngaged && s.boostReserves > 0.001) baseTarget = 'boost';
      else if (s.hasVehicle || s.seatOnly) {
        const canShowMaker=!s.locName && !s.jurisdiction && !s.groundSynthetic &&
          !!(s.shipClass||s.shipMaker) && !!detectBrand(s.shipMaker,s.shipClass);
        baseTarget=canShowMaker?'maker':'player';
      }
    }
  }
  const misl=String(s.annMisl||'').toUpperCase();
  F.baseTarget=baseTarget;
  F.missile=!!(s.hasVehicle&&!s.groundSynthetic&&/MAJOR|MINOR/.test(misl));
  chooseStarWeb(F,tn);
}
function fmtUecWeb(n) {
  const v = Math.round(Number(n) || 0);
  try { return v.toLocaleString('en-US'); } catch (_) { return String(v); }
}
function connectStream(force=false) {
  if (!S.token) {S.connected=false; S.status='need_pair'; return;}
  if (S.es) {
    if (!force) return;
    handleDisconnect('reconnect');
  }
  clearTimeout(S.reconnectTimer);
  S.status='connecting'; S.lastStreamAt=Date.now();
  const es=bridge.events(getBase(),S.token,{
    open() {
      if (S.es!==es) return;
      S.lastStreamAt=Date.now(); S.connected=true; S.linkLost=false;
      fleet?.online();
    },
    revoked(){ if (S.es===es) forgetAuthorization(); },
    failure(reason){ if (S.es===es) handleDisconnect(reason); },
    receive(type,data){
      if (S.es!==es) return;
      if (type==='revoked') {forgetAuthorization();return;}
      try {
        if (type==='frame'||type==='message'||type==='status') handlePayloadData(data);
        else if (type==='control_result') receiveControlResult(JSON.parse(data));
        else if (type==='dialogue' && !S.preview && S.connected) { const e=JSON.parse(data);if(e?.source==='speech')dialogueEventWeb(e); }
        else if (type==='voice_queue' && !S.preview && S.connected) { voiceQueueEventWeb(JSON.parse(data)); }
        else if (type==='squad'||type==='squad_event'||type==='squad_radio') fleet?.receive(type,JSON.parse(data));
      } catch { /* A malformed event cannot invalidate following telemetry. */ }
    }
  });
  S.es=es;
}
// The stream binds gestures to one bridge, seat, ship and action catalogue. A rotating
// authentication token by itself is not a change of seat.
let commandGeneration = 0, actionRequest = 0;
const submittedWeb = new Map();
const DANGER_HOLD_MS = 1000;
function dangerActionWeb(id) {
  const m = window.SB_CONTROL_META?.[id];
  return !!(HOLD_ACTION_WEBS[id] || m?.dangerous || m?.danger === true || m?.danger === 'high');
}
function activeContextWeb() {
  const s = S.snap;
  return [commandGeneration, S.host, S.control?.version, S.control?.contextKey, S.liveStatus, !!S.preview,
    s?.shipClass, s?.shipName, s?.seatName, s?.crewRole, s?.locomotion, s?.masterMode, s?.operatorMode,
    s?.hasVehicle, s?.seatOnly, S.mode].join('\x1f');
}
function cancelActionGesturesWeb() {
  if($('turretPicker').open)$('turretPicker').close();
  const h = S.down?.hit;
  if (S.holdPress || S.comboSwipe || h && /^(slot:|emote:|modebtn|__start|__ring:autoland)/.test(h.key)) onPointerCancel();
  for(const pending of Object.values(S.actionPending))clearTimeout(pending.timer);
  S.actionPending = {}; S.actionFail = {}; submittedWeb.clear();
}
function invalidateControlsWeb() {
  commandGeneration++; actionRequest++;
  S.control = null; S.controlToken = ''; S.actionsFetchedAt = 0; S.actions = new Set();
  cancelActionGesturesWeb();
}
function applyControlMeta(j) {
  const c = j?.control;
  if (!c) return;
  if (S.control && (S.control.version !== c.version || S.control.contextKey !== c.contextKey)) {
    invalidateControlsWeb();
  }
  S.control = c; S.controlToken = String(c.token || j.token || '');
}
function refreshActions(force) {
  if (S.preview || !S.token || !S.connected || S.updating) return;
  const at = Date.now();
  if (!force && at - (S.actionsFetchedAt || 0) < (S.actions.size ? 15000 : 1200)) return;
  S.actionsFetchedAt = at;
  const req = ++actionRequest, active = activeContextWeb();
  baseFetch('/api/actions' + (force ? '?fresh=1' : '')).then(j => {
    if (req !== actionRequest || active !== activeContextWeb() || S.updating) return;
    if (!j || j.ok === false) {
      // 17.0.6: transient fetch failure must not blank the known action list (caused random dead keys).
      S.actionsFetchedAt = 0;
      return;
    }
    if (S.control && j.control && (S.control.version!==j.control.version || S.control.contextKey!==j.control.contextKey)) return;
    if (j.control && !S.controlToken) applyControlMeta(j);
    if (!S.controlToken && j.token) S.controlToken = j.token;
    const vals = Array.isArray(j.actions) ? j.actions.map(a => typeof a === 'string' ? a : a?.actionName) : Object.values(j.keys || {});
    S.actions = new Set(vals.filter(v => typeof v === 'string' && v.length));
    S.actionsAt = Date.now();
    if (S.holdPress && !S.actions.has(S.holdPress.id)) onPointerCancel();
  }).catch(() => { if (req === actionRequest) S.actionsFetchedAt = 0; });
}
const CTRL_STATUS_CN = {
  STALE: '状态已变化，请重试',
  RATE_LIMITED: '操作过快或正在执行，请稍候',
  UNAVAILABLE: '当前座位/舰船不可用',
  REJECTED: '服务端已拒绝',
  TIMEOUT: '等待遥测确认超时，未自动重试',
  OK: '',
  CONFIRMED: '',
};
function controlResultMessage(j, label) {
  const st = String((j && j.status) || '');
  const srv = String((j && (j.message || j.error)) || '').trim();
  // 17.0.6-Alpha1261227_7-r10：服务端/游戏给出的真实原因优先展示，不再一律只显示「服务端已拒绝」
  if (srv && (st === 'REJECTED' || st === 'UNAVAILABLE' || st === 'TIMEOUT')) return T(label) + ' · ' + srv;
  const base = CTRL_STATUS_CN[st] || srv || '失败';
  return T(label) + ' · ' + T(base);
}
function receiveControlResult(result) {
  if (!result || !['CONFIRMED','TIMEOUT','STALE','REJECTED'].includes(result.status))return;
  const pending=S.actionPending[result.action];
  if (!pending || pending.context!==activeContextWeb() || !Number.isSafeInteger(result.requestId)) return;
  // The stream can deliver a final receipt before the HTTP acknowledgement.
  if (pending.requestId!==undefined && result.requestId!==pending.requestId) return;
  if (result.clientRequestId!==pending.clientRequestId &&
      (result.clientRequestId!==undefined || result.requestId!==pending.requestId))return;
  finishActionWeb(result.action,result);
}
function finishActionWeb(act,result) {
  const pending=S.actionPending[act];
  if(!pending)return;
  clearTimeout(pending.timer);
  delete S.actionPending[act];
  const label=T(actionCN(act)||act)+' · ';
  const status=String(result?.status||'UNKNOWN');
  if (result?.duplicate || result?.deduped) {
    notify(label+webText('重复操作已合并','Duplicate ignored'),true);
  } else if (result?.ok===true && ['OK','CONFIRMED'].includes(status)) {
    delete S.actionFail[act];
    notify(label+(status==='CONFIRMED'?webText('遥测已确认','Confirmed by telemetry'):webText('已提交','Submitted')),true);
  } else {
    S.actionFail[act]={at:Date.now(),status};
    const reason=result?.unknown||status==='TIMEOUT'||status==='UNKNOWN'?webText('结果未知，未重试','Outcome unknown · Not retried'):
      status==='REJECTED'?webText('游戏拒绝','Game rejected the command'):T(CTRL_STATUS_CN[status]||'未发出');
    notifyEssential(label+reason,true);
    if(status==='STALE'||status==='UNAVAILABLE')refreshActions(true);
  }
}
function sendAction(act, holdMs = 0, confirmMs = 0, retried = false) {
  if (!act) return;
  const label = actionCN(act) || act;
  if (S.preview) { notify(T('{0} · 预览模式（未发送到游戏）', T(label)), true); return; }
  if (document.hidden || S.updating || !S.token || !S.controlToken || S.linkLost || !hullFreshWeb(S.snap)) {
    notifyEssential(webText('未发出 · 请检查配对和实时遥测','Not sent · Check pairing and live telemetry'), true);
    return;
  }
  // Never replace an unavailable action with a similar command.
  const name = act;
  const danger = dangerActionWeb(name);
  if (danger && (!Number.isFinite(confirmMs) || confirmMs < DANGER_HOLD_MS)) return;
  if (!S.actions.has(name) || Date.now() - (S.actionsAt || 0) > 45000) {
    // 17.0.6：动作表缺失 / 过期时先强制刷新一次再重试一次，避免瞬时列表陈旧把按键吞掉
    // （用户侧表现为「载具模式某些按键偶尔失灵」，例如全部开启、循环模式下的战斗相关键）。
    if (!retried) {
      refreshActions(true);
      setTimeout(() => {
        if (S.actions.has(name) && Date.now() - (S.actionsAt || 0) <= 45000) sendAction(act, holdMs, confirmMs, true);
        else notifyEssential(T(label) + ' · ' + webText('当前席位无可用动作，未发出','Unavailable at this seat · Not sent'), true);
      }, 420);
      return;
    }
    notifyEssential(T(label) + ' · ' + webText('当前席位无可用动作，未发出','Unavailable at this seat · Not sent'), true);
    refreshActions(false); return;
  }
  const now = performance.now();
  const prev = submittedWeb.get(name);
  if (prev !== undefined && now - prev < 60) return;
  submittedWeb.set(name,now);
  const clientRequestId=crypto.getRandomValues(new Uint32Array(4)).join('-');
  const pending={clientRequestId,context:activeContextWeb()};
  const req = { key:act, action:name, token:S.controlToken, holdMs:danger ? 0 : holdMs, clientRequestId };
  if (danger) req.confirmMs = Math.floor(confirmMs);
  clearTimeout(S.actionPending[act]?.timer);
  S.actionPending[act] = pending;
  S.fx.press[act] = Date.now();
  const relevant = () => pending.context === activeContextWeb() && S.actionPending[act] === pending;
  baseFetch('/api/trigger', {
    method:'POST', headers:{ 'Content-Type':'application/json' }, body:JSON.stringify(req)
  }).then(j => {
    if (!relevant()) return;
    if(j?.ok && j.awaitingReceipt && !j.duplicate && Number.isSafeInteger(j.requestId)) {
      pending.requestId=j.requestId;
      notify(T(label)+' · '+webText('已提交，等待遥测确认','Submitted. Waiting for telemetry.'),true);
      const timeout=clamp(Number(S.control?.receiptTimeoutMs)||8000,1000,60000);
      pending.timer=setTimeout(()=>{if(relevant())finishActionWeb(act,{status:'TIMEOUT'});},timeout+1000);
    } else finishActionWeb(act,j);
  }).catch(() => {
    if (!relevant()) return;
    finishActionWeb(act,{status:'UNKNOWN'});
  });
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
let pairing=null, diagnosisRun=0, diagnosticReport=null;
function stopPairing() {
  pairing?.abort(); pairing=null;
  for (const id of ['inHost','inName','inToken','linkOk','linkDiagnose']) $(id).disabled=false;
  $('linkCancel').textContent=webText('关闭','Close');
}
function forgetAuthorization(show=true) {
  const previous=getBase();
  stopPairing(); diagnosisRun++;
  if (S.token) bridge.save(previous,null);
  S.token=''; S.deviceId=''; S.remember=false;
  handleDisconnect('revoked');
  S.everConnected=false; S.linkLost=false; S.status='need_pair';
  S.voice.bridgeSettings=null;
  $('aiKey').value=''; closeAiModal();
  if (show) {
    if (S.bootDone && tutStateWeb().done) openLinkModal();
    setLinkFeedback(webText('授权已撤销，请重新申请配对','Access revoked. Request pairing again.'),'err');
  }
}
function pairError(e) {
  const key=e?.message;
  if (key==='host') return webText('请填写完整星桥地址，例如 192.168.1.20:8787','Enter the bridge address, such as 192.168.1.20:8787');
  if (key==='mixed') return webText('安全页面不能连接 HTTP 星桥。请使用 HTTPS 同源代理，或从局域网星桥打开星盒。','Use an HTTPS proxy on this origin or open StarBox from the LAN bridge.');
  if (key==='denied') return webText('电脑已拒绝此设备，未授予操控权限','Pairing denied by the computer. Controls are locked.');
  if (key==='expired') return webText('配对已过期，请重新申请','Pairing expired. Try again.');
  if (key==='throttled') return webText('申请过于频繁，请稍后再试','Too many attempts. Try later.');
  if (key==='pair'||key==='unauthorized') return webText('配对码不匹配，请核对 6 位数字或留空','Check the six-digit code or leave it blank.');
  if (key==='protocol'||e?.status===404) return webText('星桥版本不兼容，请在电脑更新星桥','Incompatible bridge. Update StarBridge on your computer.');
  if (key==='unreachable' && navigator.onLine===false) return webText('浏览器处于离线状态，请恢复网络后重试','Your browser is offline. Reconnect and try again.');
  if (key==='timeout') return webText('星桥未及时响应，请重试连接诊断','Bridge timed out. Run diagnostics again.');
  return webText('无法连接星桥，请核对地址、同一网络、代理和星桥防火墙权限','Check the bridge address, network, proxy and firewall rule.');
}
async function saveLink(host,code,name) {
  const base=bridge.origin(host);
  if (S.token && base===getBase()) {
    if (!S.es || !S.connected) connectStream(true);
    closeLinkModal(); return;
  }
  stopPairing(); diagnosisRun++;
  const c=new AbortController();
  pairing=c;
  for (const id of ['inHost','inName','inToken','linkOk','linkDiagnose']) $(id).disabled=true;
  $('linkCancel').textContent=webText('取消申请','Cancel');
  setLinkFeedback(webText('正在联系电脑星桥…','Contacting StarBridge…'),'warn');
  try {
    const platform=HARMONY?'HarmonyOS':DESKTOP?'Windows':'Web';
    const auth=await bridge.pair(base,name,platform,code,c.signal,(_,health)=>{
      if (pairing!==c) return;
      $('inToken').value='';
      $('linkVersion').textContent='StarBox '+VERSION+' · StarBridge '+health.version;
      setLinkFeedback(webText('等待电脑同意。请在星桥的设备管理页确认，可勾选记住此设备。','Approve this request in Devices on the PC. Choose Remember if desired.'),'warn');
    });
    if (pairing!==c || c.signal.aborted) return;
    const priorBase=getBase(), priorToken=S.token;
    if (priorToken) {
      forgetAuthorization(false);
      bridge.json(priorBase,'/api/pair/logout',priorToken,{method:'POST'}).catch(()=>{});
    }
    const stored=bridge.save(base,auth);
    Object.assign(S,{host:base,token:auth.token,deviceId:auth.deviceId,remember:!!(auth.remember&&stored),
      everConnected:false,introShown:false,linkLost:false,status:'connecting',liveStatus:'',_linkFeedback:null});
    selectVoiceDraft(base,true);
    closeLinkModal(); connectStream(true);
    notifyEssential(auth.remember&&!stored?
        webText('已授权，本次无法写入设备记录','Approved, but storage is unavailable for this visit'):
        S.remember?webText('已授权并记住此设备','Approved and remembered'):webText('本次会话已授权','Approved for this session'),false);
  } finally {
    if (pairing===c) stopPairing();
  }
}
function restoreLink() {
  const a=bridge.restore();
  Object.assign(S,{host:a.origin,token:a.token,deviceId:a.deviceId,remember:a.remember});
  if(a.token||voiceDrafts.has(a.origin))selectVoiceDraft(a.origin,!!a.token);
}
async function diagnoseLink() {
  if (pairing) return;
  const run=++diagnosisRun;
  const valid=()=>run===diagnosisRun && !pairing && !$('linkModal').hidden;
  const values=Array(5).fill(null);
  const result=(i,ok,text)=>{
    const cell=$('linkReport').children[i];
    cell.dataset.ok=String(ok); values[i]=ok;
    cell.lastElementChild.textContent=text||'—';
  };
  const w=webText;
  ['Network','StarBridge','Pairing','Telemetry','Voice'].forEach((en,i)=>{
    $('linkReport').children[i].firstElementChild.textContent=w(['网络','星桥','配对','游戏遥测','星声'][i],en);
    result(i,null,w('待检查','Pending'));
  });
  $('linkReport').hidden=false;$('linkExport').hidden=true;
  $('linkHint').textContent=w('检查星桥和连接状态…','Checking connection…');
  diagnosticReport=null;
  let version='',ok=false,step=0,hint='';
  try {
    const base=bridge.origin($('inHost').value);
    const h=await bridge.json(base,'/api/health','',{},4500);
    if(!valid())return;
    result(0,true,w('可访问','Reachable'));
    step=1;
    if(!h?.ok||h.mfd!=='starbox'||h.protocol!==2||bridge.newer(h.version,VERSION)===null)throw new Error('protocol');
    version=h.version;
    $('linkVersion').textContent='StarBox '+VERSION+' · StarBridge '+version;
    result(1,true,w('运行中','Running'));
    step=2;
    if (!S.token||base!==getBase()) {
      result(2,false,w('未授权','Locked'));hint=w('申请配对并在电脑确认后，可继续检查游戏与星声。','Pair on the PC to check telemetry and voice.');
    } else {
      const d=await baseFetch('/api/diagnostics');
      if(!valid())return;
      if (!d?.trust || d.protocol!==2) throw new Error('protocol');
      result(2,!!d.trust.ok,!d.trust.ok?w('存储异常','Storage error'):S.remember?w('已记住','Remembered'):w('本次会话','This session'));
      result(3,!!d.game?.ok,d.game?.ok?(d.game?.text==='隔离演示'?w('隔离演示','Demo'):w('已连接','Connected')):
        d.game?.text==='口令不匹配'?w('口令不匹配','Wrong passphrase'):w('等待遥测','Waiting'));
      result(4,!!d.voice?.ok,d.voice?.ok?w('已就绪','Ready'):w('未就绪','Not ready'));
      ok=values.every(x=>x===true);
      hint=!d.trust.ok?w('在电脑上检查设备存储权限，然后重启星桥。','Check device storage permissions on the PC and restart StarBridge.'):
        !d.game?.ok?w('在游戏开启遥测，在电脑星桥核对口令和本机 2942 端口。','Enable telemetry and check the passphrase and local port 2942 on the PC.'):
        !d.voice?.ok?w('检查电脑端语音环境，其他功能仍可使用。','Check the PC voice runtime. Other controls are available.'):
        w('五项检查通过。导出的报告只包含版本、时间和通过状态。','Five checks passed. Reports contain only versions, time and check results.');
    }
  } catch(e) {
    if(!valid())return;
    result(step,false,w('未通过','Failed'));hint=pairError(e);
  }
  if(!valid())return;
  for(let i=0;i<5;i++)if(values[i]===null)result(i,null,w('未检测','Unchecked'));
  const [network,bridgeOK,approved,telemetry,voice]=values;
  diagnosticReport={time:new Date().toISOString(),version:VERSION,bridgeVersion:version,
    checks:{network,bridge:bridgeOK,approved,telemetry,voice},ok};
  $('linkHint').textContent=hint;$('linkExport').hidden=false;
}
function exportDiagnostics() {
  if(!diagnosticReport)return;
  const url=URL.createObjectURL(new Blob([JSON.stringify(diagnosticReport,null,2)],{type:'application/json'}));
  const a=document.createElement('a');a.href=url;a.download='StarBox-diagnostics.json';document.body.appendChild(a);
  a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),10000);
}
function releaseTarget() {
  if (window.StarBoxDesktop && window.chrome?.webview) {
    return {name:'StarBox.exe',product:'StarBox',target:'win-x64',arch:'win-x64'};
  }
  if (window.StarBoxNative) return {name:'StarBox.hap',product:'StarBox',target:'HarmonyOS'};
  return {name:'StarBox-Web.zip',product:'StarBox-Web',target:'Web'};
}
function checkedRelease(j, expected) {
  const more=bridge.newer(j?.latest,VERSION), ver=more===null?'':j.latest.replace(/^v/i,'');
  if (!j?.ok || more===null || j.channel!==UPDATE_CHANNEL || !Number.isSafeInteger(j.build) || j.build<1) throw new Error('release');
  const source='https://github.com/Fuyoo-SC/StarBox/releases/';
  const url=source+'tag/v'+ver;
  if (j.htmlUrl!==url) throw new Error('source');
  const matches=Array.isArray(j.assets)?j.assets.filter(a=>a?.name===expected.name):[];
  const item=matches[0];
  if(matches.length!==1 || !/^[a-f0-9]{64}$/.test(item.sha256) || !Number.isSafeInteger(item.size) ||
    item.size<1 || item.size>2147483647 || item.arch!==expected.arch ||
    item.url!==source+'download/v'+ver+'/'+expected.name)throw new Error('artifact');
  const legacy=!Object.hasOwn(item,'product')&&!Object.hasOwn(item,'target');
  if(!legacy&&(item.product!==expected.product||item.target!==expected.target))throw new Error('artifact');
  const order=more?1:bridge.newer(VERSION,j.latest)?-1:0;
  if(order!==Math.sign(j.build-BUILD_NUMBER))throw new Error('versionConflict');
  return more?{ver,url,item}:null;
}
function updateReasonWeb(error) {
  const reason=error?.body?.error;
  if (error?.message==='versionConflict'||reason==='版本与构建号顺序不一致'||reason==='标签与签名版本不一致')
    return webText('版本与构建号冲突，已保留当前版本','Version and build conflict. Keeping this version.');
  if (error?.message==='artifact'||['未找到当前渠道的签名清单与对应平台附件','签名清单缺少对应平台附件','更新源未返回有效附件','附件产品或平台不匹配'].includes(reason))
    return webText('当前平台缺少已核验的发布包','Verified package unavailable for this platform');
  if (error?.message==='throttled'||reason==='更新源限流，请稍后再试')
    return webText('更新请求过多，请稍后再试','Update rate limit reached. Try again later.');
  if (error?.message==='forbidden'||reason==='更新源拒绝访问')
    return webText('更新源拒绝访问，请检查网络权限','Update source refused access. Check network permissions.');
  if (error?.message==='timeout'||error?.message==='unreachable'||!navigator.onLine)
    return webText('更新检查未连接到星桥','Cannot reach StarBridge');
  if (reason==='无法连接更新源或清单内容异常')
    return webText('星桥无法读取更新清单，请检查电脑网络','StarBridge cannot read the update manifest. Check the PC network.');
  return webText('未取得已核验的更新清单，保留当前版本','Could not verify the update. Keeping this version.');
}
async function checkUpdate(manual) {
  const expected=releaseTarget();
  if (expected.target==='win-x64' && typeof window.StarBoxDesktop?.checkUpdate==='function') {
    try { await window.StarBoxDesktop.checkUpdate(); }
    catch { notifyEssential(webText('无法启动桌面更新器','Could not start desktop updater'),true); }
    return;
  }
  if (S.checkingUpdate) return;
  S.checkingUpdate=true;
  if (manual) notifyEssential(T('正在检测新版本…'), false);
  try {
    const origin=getBase(),session=sessionNumber;
    const path=expected.target==='Web'?'/api/update':'/api/update?asset='+expected.name;
    const j=await bridge.json(origin,path,'',{},30000);
    if(origin!==getBase()||session!==sessionNumber)return;
    if(j?.ok===false)throw Object.assign(new Error('release'),{body:j});
    const release=checkedRelease(j,expected);
    if (!release) { if (manual) notifyEssential(T('已是最新版本')+' · '+VERSION,false); return; }
    const {ver,url,item:a}=release,name=expected.name;
    try { if (!manual && localStorage.getItem('update_skip_version')===ver) return; } catch {}
    S.updateInfo={version:ver,url};
    $('updateTitle').textContent=webText('发现新版本','Update available')+' '+ver;
    $('updateBody').textContent='StarBox '+VERSION+' → '+ver+'\n'+name+' · '+(a.size/1048576).toFixed(1)+' MiB\n'+
      (expected.target==='win-x64'?webText('在电脑更新器中核验并安装。','Install via the verified desktop updater.'):
       expected.target==='HarmonyOS'?webText('请在设备上核验并安装鸿蒙应用包。','Verify and install the HAP on your device.'):
       webText('请用已核验的完整发布包更新。部署完成后刷新本页。','Deploy the verified release as a complete directory, then refresh.'))+
      '\n\n'+String(j.notes||'').slice(0,320);
    $('updateYes').textContent=webText('查看发布页','Release notes');
    $('updateNo').textContent=webText('稍后','Later');
    $('updateModal').hidden=false;
  } catch(e) {
    if (manual) notifyEssential(updateReasonWeb(e),true);
  } finally {S.checkingUpdate=false;}
}


// ------------------------------------------------------------------ theme switching
function effectiveMode() { return S._sceneMode || (S.preview ? S.previewMode : S.mode); }
function playerThemePalette() {
  // 17.0.6-Alpha1261231_3：非驾驶上下文同样优先整套自定义主题（开关开时不再套玩家蓝 / 玩家品牌预设）。
  if (S.themeCustomOn) return customThemePaletteWeb();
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
  if (S.overlays && (S.overlays.theme || S.overlays.lang)) return true;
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
  // 17.0.6-Alpha1261231_3：自定义主题开关最优先（同 APK Theme.reapply 的 CUSTOM_KEY 分支）——
  // 无论驾驶 / 非驾驶 / 设置 / 桌面标题栏，整套界面都取三槽自定义色派生的独立调色板。
  if (S.themeCustomOn) pal = customThemePaletteWeb();
  else if (nonDriveContextWeb()) pal = playerThemePalette();
  else {
    let key = S.themeKey;
    if (S.followTheme) key = detectBrand(S.snap ? S.snap.shipMaker : '', S.snap ? S.snap.shipClass : '');
    pal = paletteFromBrand(BRAND_MAP[key] || BRAND_MAP.RSI);
  }
  const changed = !force && S.pal && S.pal.key !== pal.key;
  if (changed) {
    const f = S.fx;
    f.bgFrom = f.bgShown ?? S.pal.bg;
    f.bgAt = S.lastNow || Date.now();
  }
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
  // 17.0.6-Alpha1261231_3：点按任一主题预设即切回预设（与自定义主题互斥；原开着 → 关并提示，同 APK chooseTheme）。
  const wasCustom = S.themeCustomOn;
  S.themeCustomOn = false;
  S.themeKey = key; S.followTheme = false; applyCurrentTheme(false); saveStore();
  notify(T('已切换主题色') + ' · ' + T(BRAND_MAP[key].cn), true);
  if (wasCustom) notifyEssential(T('已关闭自定义主题 · 使用主题预设'), false);
}
function followTheme() {
  // 17.0.6-Alpha1261231_3：跟随船舶 = 主题预设的一种，与自定义主题互斥（开 → 关，同 APK setFollowTheme(true)）。
  S.themeCustomOn = false;
  S.followTheme = true; applyCurrentTheme(false); saveStore();
  notify(T('已跟随游戏所驾驶船舶配色'), true);
}
function setPlayerThemeWeb(key) {
  if (!BRAND_MAP[key]) return;
  // 17.0.6-Alpha1261231_3：拖色块到落点设全局 = 主题预设的一种，与自定义主题互斥（开 → 关，同 APK setPlayerTheme）。
  S.themeCustomOn = false;
  S.playerThemeKey = key; S.themeDropAt = Date.now();
  applyCurrentTheme(false); saveStore();
  notifyEssential(T('主题色已设置'), false);
}
/** 17.0.6-Alpha1261231_3：配色页「使用自定义主题」开关（标题行右端胶囊拨杆）：开 = 整套界面用
 *  背景色 / 强调色 / 点缀色 派生的独立主题；关 = 回到主题预设。持久化随 saveStore 的 themeCustomOn。 */
function toggleCustomThemeWeb() {
  S.themeCustomOn = !S.themeCustomOn;
  applyCurrentTheme(false); saveStore();
  notifyEssential(T(S.themeCustomOn ? '已使用自定义主题' : '已切回主题预设'), false);
}
/** 关闭自定义色盘（若已打开）：组件按「取消」回调，实时预览色随即恢复为已保存的自定义色 / 默认色。 */
function closeCustomThemePicker() {
  let wasOpen = false;
  try {
    const api = window.SBThemePicker;
    wasOpen = !!(api && typeof api.isOpen === 'function' && api.isOpen());
    if (wasOpen && typeof api.close === 'function') api.close();
  } catch (_) {}
  if (S.themePreview) { S.themePreview = null; applyCurrentTheme(false); }
  return wasOpen;
}
/** 17.0.6-Alpha1261231_3：打开 背景色 / 强调色 / 点缀色 色盘（原第一 / 第二 / 第三主题色，槽位 id 不变）：
 *  拖动、输入、预设、恢复默认均实时预览；确定后保存；取消 / Esc / 遮罩还原。预设使用中点灰置色卡 = 先打开自定义主题再调色。 */
function openCustomThemePicker(slot) {
  const key = slot === 'secondary' || slot === 'tertiary' ? slot : 'primary';
  const api = window.SBThemePicker;
  if (!api || typeof api.open !== 'function') {
    notifyEssential(T('色盘组件未加载，请刷新页面后重试'), true);
    return false;
  }
  // 17.0.6-Alpha1261231_3：色卡只在自定义主题下有意义 —— 预设使用中点灰置色卡 = 先打开自定义主题开关再调色。
  if (!S.themeCustomOn) { S.themeCustomOn = true; saveStore(); }
  const defHex = CUSTOM_THEME_DEFAULT[key];
  const currentHex = customThemeSlotHex(key);
  S.themePreview = null;
  applyCurrentTheme(false);
  try {
    // 17.0.6-Alpha1261231_3：title / subtitle 与色卡新口径一致（背景色 / BACKGROUND · 强调色 / ACCENT · 点缀色 / HIGHLIGHT）；
    // colors 传三槽「原始挑选色」（未自定义时为默认 #0B1A2B / #7FD8FF / #FFC24D），取色器内部按同一公式派生预览底色 / 面板 / 文字色。
    const _slotTitle = key === 'primary' ? T('背景色') : key === 'secondary' ? T('强调色') : T('点缀色');
    const _slotSub = key === 'primary' ? 'BACKGROUND' : key === 'secondary' ? 'ACCENT' : 'HIGHLIGHT';
    api.open({
      slot: key,
      title: _slotTitle,
      subtitle: _slotSub,
      value: currentHex,
      defaultValue: defHex,
      colors: { primary: customThemeSlotHex('primary'), secondary: customThemeSlotHex('secondary'), tertiary: customThemeSlotHex('tertiary') },
      // 17.0.6-Alpha1261230_8 T02：取色器「界面预览」背景跟随已选渐变预设（每次重绘时求值）。
      gradient: function () { return bgGradientKeyWeb(); },
      onPreview(hex) {
        const next = normalizeCustomThemeHex(hex);
        if (!next) return;
        S.themePreview = { slot: key, hex: next };
        applyCurrentTheme(false);
      },
      onCommit(hex) {
        const next = normalizeCustomThemeHex(hex);
        S.themePreview = null;
        if (next) {
          if (key === 'primary') S.customPrimary = next;
          else if (key === 'secondary') S.customSecondary = next;
          else S.customTertiary = next;
        }
        applyCurrentTheme(false);
        if (next) {
          saveStore();
          notify(T('已保存主题色') + ' · ' + next, true);
        }
      },
      onCancel() {
        S.themePreview = null;
        applyCurrentTheme(false);
      }
    });
  } catch (err) {
    S.themePreview = null;
    applyCurrentTheme(false);
    notifyEssential(T('色盘打开失败，请重试'), true);
    return false;
  }
  return true;
}
/** 关闭设置页（先取消仍打开的自定义色盘预览）。 */
function closeSettingsWeb() {
  closeCustomThemePicker();
  S.hits = [];
  S.fx.returnAt = Date.now(); S.fx.returnCust = false;
  S.overlays.settings = false;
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
  // 与 Android quantumCn 对齐：OFF 关闭 / IDLE 就绪 / ALIGNING·CALIBRATING 校准中 / SPOOLING 蓄能中 / TRAVELING 跃迁中 / COOLDOWN 冷却中
  q = String(q || '').toUpperCase();
  const st = q.replace(/^.*QUANTUM_TRAVEL_STATE_/, '');
  if (st === 'OFF') return T('关闭');
  if (st === 'IDLE' || st === 'READY') return T('就绪');
  if (st === 'ALIGNING' || st === 'CALIBRATING' || st.includes('ALIGN') || st.includes('CALIB')) return T('校准中');
  if (st === 'SPOOLING' || st.includes('SPOOL')) return T('蓄能中');
  if (st === 'TRAVELING' || st.endsWith('TRAVELING')) return T('跃迁中');
  if (st === 'COOLDOWN' || st.includes('COOLDOWN')) return T('冷却中');
  return st || '—';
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
  if (/^v_enter_remote_turret_\d+$/.test(id))return webText('炮塔 ','Turret ')+id.split('_').pop();
  if (TURRET_EXITS.includes(id))return webText('退出炮塔','Exit turret');
  if (id && id.indexOf('__macro:') === 0) { const m = macroByIdWeb(id); return m ? m.name : id; }
  if (id === '__disc_doors') return '开舱门'; if (id === '__disc_power') return '关动力'; if (id === '__disc_exit') return '离座'; if (id === '__to_doors') return '关舱门'; if (id === '__to_atc') return '申请起飞';
  if (id === '__settings') return '模式切换'; if (id === '__mining') return '采矿'; if (id === '__salvage') return '打捞'; if (id === '__turret') return '远程炮塔';
  if (id === '__disembark') return '便捷离船'; if (id === '__cruise_toggle') return '节流阀巡航'; if (id === '__takeoff_prep') return '起飞准备'; if (id === '__mineral_calc') return '矿物计算'; if (id === '__ledger') return '记账本';
  if (id === 'mobiglas') return webText('手环','Wrist'); // 17.0.6：手机界面 → 手环
  if (EMOTE_MAP[id]) return EMOTE_MAP[id];
  return CAT_MAP[id] ? CAT_MAP[id].cn : id;
}
function actionEN(id) {
  if (id && id.indexOf('__macro:') === 0) { const m = macroByIdWeb(id); return m ? ('MACRO · ' + m.keys.length) : ''; }
  if (id === '__disc_doors' || id === '__to_doors') return 'DOORS'; if (id === '__disc_power') return 'POWER OFF'; if (id === '__disc_exit') return 'EXIT'; if (id === '__to_atc') return 'ATC';
  if (id === '__settings') return 'MASTER MODE'; if (id === '__mining') return 'MINING'; if (id === '__salvage') return 'SALVAGE'; if (id === '__turret') return 'REMOTE TURRET';
  if (id === '__disembark') return 'QUICK DISEMBARK'; if (id === '__cruise_toggle') return 'CRUISE CONTROL'; if (id === '__takeoff_prep') return 'TAKEOFF PREP'; if (id === '__mineral_calc') return 'MINERAL CALC'; if (id === '__ledger') return 'LEDGER';
  if (id === 'mobiglas') return 'WRIST';
  if (EMOTE_EN[id]) return EMOTE_EN[id];
  return CAT_MAP[id] ? CAT_MAP[id].en : '';
}
function actionLabel(id) { return T(actionCN(id)); }
/** 17.0.6：地点中英拆分。中文优先；括号/混排英文抽出作小字副行，保留 hierarchy/id 以准确判断。 */
function splitBilingualLocWeb(raw) {
  const t = String(raw || '').replace(/\s+/g, ' ').trim();
  if (!t) return { cn: '', en: '' };
  let cn = t, en = '';
  const m = t.match(/^(.*?)[\s]*[（(]([^()（）]*[A-Za-z][^()（）]*)[)）]\s*$/);
  if (m && m[1].trim()) { cn = m[1].trim(); en = m[2].trim(); }
  if (!en) {
    const i = t.search(/[\u3400-\u9fff]/);
    if (i >= 0) {
      const rest = t.slice(i);
      const j = rest.search(/[A-Za-z]/);
      if (j > 0) {
        const c = rest.slice(0, j).replace(/[\s·\-—–_:：,，/]+$/, '').trim();
        const e = rest.slice(j).trim();
        if (c && e) { cn = c; en = e; }
      }
    }
  }
  if (!en && !/[\u3400-\u9fff]/.test(cn)) { en = cn; cn = ''; }
  return { cn, en };
}
/** R8：地点显示规范化索引（locations.json）。把遥测里的别名/缺空格写法（如「人民联盟空间站Delta」）归一为
 *  数据标准中文名 + 英文小字（「人民联盟空间站 Delta」/「People's Service Station Delta」），
 *  优先精确地点名而不是上层的星系名（避免显示成 Nyx / 尼克斯星系）。 */
const LOC_INDEX_WEB = { map: new Map(), loading: false };
const normLocKeyWeb = (s) => String(s == null ? '' : s).normalize('NFKC').toLocaleLowerCase().replace(/[\s_'’"()（）\-·.,:：/\\]/g, '');
function ensureLocIndexWeb() {
  if (LOC_INDEX_WEB.loading || LOC_INDEX_WEB.map.size) return;
  LOC_INDEX_WEB.loading = true;
  try {
    fetch('./locations.json', { cache: 'force-cache', credentials: 'omit' }).then(r => r.ok ? r.json() : null).then(data => {
      for (const n of (data && data.nodes) || []) {
        const zh = String(n.zh || '').trim(), en = String(n.en || n.name || '').trim();
        if (!zh && !en) continue;
        const pair = { zh: zh || en, en: en || zh };
        for (const key of [n.zh, n.en, n.name, ...(Array.isArray(n.aliases) ? n.aliases : [])]) {
          const k = normLocKeyWeb(key);
          if (k && !LOC_INDEX_WEB.map.has(k)) LOC_INDEX_WEB.map.set(k, pair);
        }
      }
    }).catch(() => {});
  } catch (_) {}
}
function locLookupWeb(name) {
  const s = String(name == null ? '' : name).trim();
  if (!s || !LOC_INDEX_WEB.map.size) return null;
  const direct = LOC_INDEX_WEB.map.get(normLocKeyWeb(s));
  if (direct) return direct;
  // 中英混写（如「人民联盟空间站Delta」或「Nyx 尼克斯」）：拆出中文/英文分别查表，取命中的规范对。
  const parts = s.match(/[\u3400-\u9fff]+|[A-Za-z][A-Za-z0-9'’.\- ]*/g) || [];
  const zh = parts.filter(p => /[\u3400-\u9fff]/.test(p)).join(' ').trim();
  const en = parts.filter(p => /[A-Za-z]/.test(p)).join(' ').trim();
  if (!zh && !en) return null;
  const a = zh ? LOC_INDEX_WEB.map.get(normLocKeyWeb(zh)) : null;
  const b = en ? LOC_INDEX_WEB.map.get(normLocKeyWeb(en)) : null;
  const base = a || b;
  return base ? { zh: a ? a.zh : base.zh, en: b ? b.en : base.en } : null;
}
function locDisplayWeb(s) {
  // StarBridge 每 1 秒解析一次地址遥测；只要有地址遥测就绝不显示 UNKNOWN。
  const bridgeAddr = s && s.starboxAddr && s.starboxAddr.text ? String(s.starboxAddr.text).trim() : '';
  if (bridgeAddr) {
    const lkb = locLookupWeb(bridgeAddr);
    if (lkb) {
      let cn = String(lkb.zh || '').trim(), en = String(lkb.en || '').trim();
      if (en === cn) en = '';
      return { cn: cn || en, en };
    }
    const sp = splitBilingualLocWeb(bridgeAddr);
    if (sp.cn || sp.en) return sp.en && sp.en !== sp.cn ? sp : { cn: sp.cn || sp.en, en: sp.en && sp.en !== (sp.cn || sp.en) ? sp.en : '' };
    return { cn: bridgeAddr, en: '' };
  }
  const hier = s && Array.isArray(s.locHierarchy) ? s.locHierarchy : null;
  const hierLast = hier && hier.length ? String(hier[hier.length - 1].name || '').trim() : '';
  const locName = s && s.locName ? String(s.locName).trim() : '';
  // 优先精确地点名：遥测 locName 通常是最具体的站点名；层级末级只是星系/父级时不能盖过它。
  // 层级末级更长（例如本身已是完整站点名）时用层级末级；等长时优先 locName（若层级末级是别名可再经查表归一）。
  let raw = (locName && locName.length >= hierLast.length) ? locName : (hierLast || locName);
  if (!raw) return { cn: '位置未知', en: '' };
  // 遥测层级常把「星系 - 站点」拼在一个名字里（如「尼克斯 - 人民服务空间站 阿尔法」）；
  // 显示时应取路径最深、最精确的站点段，而不是星系段。
  const PATH_SEP = /\s*(?:›|>|→|\||\/|\s[-—–]\s)\s*/;
  let deepest = '';
  if (raw.indexOf('›') >= 0 || raw.indexOf('>') >= 0 || raw.indexOf('→') >= 0 || raw.indexOf('|') >= 0 || raw.indexOf('/') >= 0 || /\s[-—–]\s/.test(raw)) {
    const parts = raw.split(PATH_SEP).map(x => x.trim()).filter(Boolean);
    if (parts.length > 1) deepest = parts[parts.length - 1];
  }
  // R10: 遥测定位仅为星系名（斯坦顿/派罗/尼克斯或英文）时，星动栏显示「位置未知 / LOCATION UNKNOWN」。
  const sysKey = v => String(v == null ? '' : v).normalize('NFKC').toLowerCase().replace(/星系|star\s*system|system|[\s_'’"()（）\-·.,:：/\\]/g, '');
  const SYSTEM_LOC_KEYS = new Set(['stanton', 'pyro', 'nyx', '斯坦顿', '派罗', '尼克斯']);
  const isSystemOnlyLoc = (cand) => !!cand && SYSTEM_LOC_KEYS.has(sysKey(cand));
  const systemStarIds = new Set(['77ed5653-bd14-4952-b904-afd79faeef60', 'a14bec87-5801-4440-8ca8-35597487ac9a', '34ff378f-faee-47bb-b5fe-f505e665c5ca']);
  if (isSystemOnlyLoc(deepest || raw) || (s && systemStarIds.has(String(s.locId || '')))) {
    // 有地点遥测（哪怕只是星系名）时不再显示 UNKNOWN；解析具体名称。
    const sysRaw = deepest || raw;
    const sysLk = locLookupWeb(sysRaw);
    if (sysLk) return { cn: String(sysLk.zh || sysLk.en || sysRaw).trim(), en: String(sysLk.en || '').trim() === String(sysLk.zh || '').trim() ? '' : String(sysLk.en || '').trim() };
    const sysSp = splitBilingualLocWeb(sysRaw);
    return { cn: sysSp.cn || sysSp.en || sysRaw, en: sysSp.en && sysSp.en !== (sysSp.cn || sysSp.en) ? sysSp.en : '' };
  }
  // 1) locations.json 标准名（先完整名，再最深路径段；同时得到规范中文主行与英文小字）
  let lk = locLookupWeb(raw);
  if (!lk && deepest && deepest !== raw) lk = locLookupWeb(deepest);
  if (lk) {
    let cn = String(lk.zh || '').trim(), en = String(lk.en || '').trim();
    if (en === cn) en = '';
    if (!cn && !en) return { cn: '位置未知', en: '' };
    return { cn: cn || en, en };
  }
  // 2) 回退：原有双语拆分逻辑（支持「中文 · English」等格式）
  const last = splitBilingualLocWeb(deepest || raw);
  let cn = last.cn, en = last.en;
  // 最后一级只有英文：向上级寻找中文名作为主行。
  if (!cn && hier) {
    for (let i = hier.length - 2; i >= 0; i--) {
      const p = splitBilingualLocWeb(hier[i].name);
      if (p.cn) { cn = p.cn; if (!en && p.en) en = p.en; break; }
      if (!en && p.en) en = p.en;
    }
  }
  // 最后一级有中文但无英文：从上级或地点 ID 生成英文小字（如 尼克斯 → Nyx）。
  if (cn && !en) {
    const parts = [];
    if (hier) {
      for (let i = hier.length - 2; i >= 0; i--) {
        const p = splitBilingualLocWeb(hier[i].name);
        if (p.en) { parts.push(p.en); break; }
      }
    }
    if (!parts.length && s && s.locId) parts.push(String(s.locId).replace(/_/g, ' '));
    en = parts.join(' · ');
  }
  if (en && en === cn) en = '';
  if (!cn) cn = en || '位置未知';
  return { cn, en };
}
const TURRET_EXITS=['v_exit_remote_turret','v_leave_remote_turret','v_exit_turret','v_leave_turret',
  'v_exit_remote_turret_mode','v_leave_remote_turret_mode','v_remote_turret_leave','v_exit_turret_control','v_leave_turret_control'];
function turretActions() {
  const entries=[...S.actions].filter(id=>/^v_enter_remote_turret_[1-9]\d?$/.test(id));
  entries.sort((a,b)=>Number(a.split('_').pop())-Number(b.split('_').pop()));
  const exit=TURRET_EXITS.find(id=>S.actions.has(id));
  if(exit&&S.snap?.hasTurret)entries.push(exit);
  return entries;
}
function pickTurret() {
  const actions=turretActions();
  if(!actions.length) {
    notifyEssential(S.snap?.hasTurret?webText('请使用游戏内按键退出炮塔','Use the in-game control to leave the turret'):
      webText('当前席位无可用炮塔','No turret available at this seat'),true);
    return;
  }
  if(actions.length===1)return sendAction(actions[0]);
  const dialog=$('turretPicker'),buttons=$('turretChoices'),context=activeContextWeb();
  $('turretTitle').textContent=webText('远程炮塔','Remote turret');
  $('turretHint').textContent=S.snap?.hasTurret&&!actions.some(a=>TURRET_EXITS.includes(a))?
    webText('请使用游戏内按键退出炮塔','Use the in-game control to leave the turret'):
    webText('请选择当前席位可用的操作','Choose an action for this seat');
  buttons.replaceChildren();
  for(const action of [...actions,null]) {
    const b=document.createElement('button');
    b.className=action?'modal-btn primary':'modal-btn ghost';
    b.textContent=action?actionCN(action):webText('取消','Cancel');
    b.onclick=()=>{
      if(!dialog.open)return;
      dialog.close();
      if(action&&context===activeContextWeb()&&turretActions().includes(action))sendAction(action);
    };
    buttons.appendChild(b);
  }
  fleet?.release();
  dialog.showModal();
}
function industryAction(id) {
  const mining=id==='__mining';
  const active=String(S.snap?.operatorMode||'').toUpperCase().includes(mining?'MINING':'SALVAGE');
  if(!active)return mining?'v_set_mining_mode':'v_set_salvage_mode';
  const mode=String(S.snap?.masterMode||'').toUpperCase();
  if(mode.includes('NAV')&&S.actions.has('v_set_quantum_mode'))return 'v_set_quantum_mode';
  if(mode.includes('SCM')&&S.actions.has('v_set_guns_mode'))return 'v_set_guns_mode';
  return 'v_set_flight_mode';
}
function specialAvail(id) {
  if (id === '__mineral_calc' || id === '__ledger' || id === '__macro_entry' || (id && id.indexOf('__macro:') === 0)) return true;
  if (id === '__mining'||id==='__salvage')return S.actions.has(industryAction(id));
  if (id === '__turret')return turretActions().length>0;
  if (id === '__settings')return S.actions.has('v_master_mode_cycle');
  if (id === '__disembark') {
    if (!S.actions || !S.actions.size) return true;
    return ['v_open_all_doors', 'v_power_set_off', 'v_power_set_thrusters_off', 'v_exit_seat', 'v_leave_seat'].some(a => S.actions.has(a));
  }
  if (id === '__mineral_calc') return true;
  if (id === '__ledger') return true;
  if (id === '__takeoff_prep') {
    if (!S.actions || !S.actions.size) return true;
    return S.actions.has('v_atc_request') || S.actions.has('v_close_all_doors');
  }
  return true;
}
function derivedConvenienceWeb(id) { return id === '__disembark' || id === '__takeoff_prep' || id === '__macro_entry' || (!!id && id.indexOf('__macro:') === 0); }
const MINERAL_PURPLE_WEB = 0xA874FF;
function isAvail(id) {
  if (S.preview || id === '__mineral_calc' || id === '__ledger') return true;
  if (!id || !S.token || S.updating || !S.controlToken || !hullFreshWeb(S.snap) ||
      !S.actions.size || Date.now()-(S.actionsAt||0)>180000) return false;
  if (id.startsWith('__')) return specialAvail(id);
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
  if (id && id.indexOf('__macro:') === 0) {
    const m = macroByIdWeb(id), n = comboKeysWeb(m).length;
    value = m ? (T('自定义组合键') + ' · ' + n + T('键')) : '—'; st = 0;
    return { cn, en, value, state: st, on, known: true };
  }
  switch (id) {
    case '__cruise_toggle':
      if (hasV && s.hasCruise) { const v = !!s.cruise; set(v ? 1 : 0, T(v ? '巡航中' : '普通')); } else { value = '—'; st = 0; } break;
    case '__disembark': value = T('便捷离船'); st = 0; break;
    case '__turret': {
      const options=turretActions();
      if (options.length===1)value=actionCN(options[0]);
      else if(options.length>1)value=webText('选择炮塔','Choose turret');
      else if(s?.hasTurret)value=webText('请在游戏内退出','Exit in game');
      else value='—';
      break;
    }
    case '__takeoff_prep': value = T('关舱·申请起飞'); st = 0; break;
    case '__mineral_calc': value = T('雷达信号判断'); st = 0; break;
    case '__ledger': value = T('收支记录'); st = 0; break;
    case 'v_ifcs_speed_limiter_up': case 'v_ifcs_speed_limiter_down':
      if (hasV && s.hasSettings && settingActive('ifcsSpeedLimiter')) { set(1, T('限速中')); } else { value = '—'; st = 0; } break;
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
    case 'v_open_all_doors': case 'v_close_all_doors': case 'v_toggle_all_doors': {
      const { open } = doorReadingsWeb(s);
      if (open === null) set(0, '—');
      else set(open === (id !== 'v_close_all_doors') ? 1 : 0, T(open ? '已打开' : '已关闭'));
      break;
    }
    case 'v_lock_all_doors': case 'v_unlock_all_doors': case 'v_toggle_all_doorlocks':
    case 'v_lock_all_ports': case 'v_unlock_all_ports': case 'v_toggle_all_portlocks': {
      const port = hasV && s.hasPortLock ? E(s.portLock).replace(/^(VEHICLE_)?PORT_LOCK_STATE_/, '') : '';
      const locked = id.includes('port') ? (port === 'LOCKED' ? true : port === 'UNLOCKED' ? false : null) : doorReadingsWeb(s).locked;
      if (locked === null) set(0, '—');
      else set(locked === !id.startsWith('v_unlock_') ? 1 : 0, T(locked ? '已上锁' : '已解锁'));
      break;
    }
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
  if (!id || id === '__settings' || id === '__mining' || id === '__salvage' || id === '__turret' || id === '__cruise_toggle' || id === '__disembark' || id === '__takeoff_prep' || id === '__mineral_calc' || id === '__ledger' || id === '__macro_entry' || id.indexOf('__macro:') === 0) return true;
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
  cancelLeavingPressWeb();
  if (S.ringOpen) closeRing(false);
  const fx = S.fx, pm = effectiveMode();
  fx.prevMode = pm; fx.prevPage = S.page; fx.prevPpage = S.playerPage; fx.prevPal = S.pal;
  S.xfadeAt = Date.now(); S.xfadePrevMode = pm; S.mode = md;
  applyCurrentTheme(false);
  fx.pageAt = Date.now(); fx.pageSlide = 0; fx.modeSlide = 1; fx.ghost = false;
}
// The two key banks, two data columns and title share one travelling beat.
// Retarget each bank from its actual state, even during a rapid reversal.
// Sample every lane from the last presented frame on interruption. Only page
// indices and geometric state survive. S.snap and all action bindings stay live.
// 17.0.6：页内切换 240ms（对齐 Android PAGE_ROLL_MS）；侧栏/信息栏整列垂直轮转，中心标签纯 crossfade。
const PAGE_TURN_MS = 240;
function pageTurnWeb(t) {
  const f=S.fx, age=t-f.pageAt;
  if(!f.pageSlide || !f.pageAt || age<0 || age>=PAGE_TURN_MS ||
    f.prevMode!==effectiveMode() || !hullMotionWeb()) return null;
  if(f.turnFrame?.time===t && f.turnFrame.at===f.pageAt)return f.turnFrame;
  const u=age/PAGE_TURN_MS, dir=f.pageDir;
  const power=Math.sin(Math.PI*fxSmooth(u));
  const wave=phaseMix(f.turnStart?.wave||0,power,fxOutCubic(u*4));
  const lean=phaseMix(f.turnStart?.lean||0,dir*power,fxOutCubic(u*3));
  const angle=phaseMix(f.turnStart?.angle??(-Math.PI/2-dir*1.65),-Math.PI/2+dir*1.65,fxSmooth(u));
  return f.turnFrame={at:f.pageAt,time:t,dir,age,u,wave,lean,angle,parts:{}};
}
/** Distance (in pages) travelled from `from` to `to` in the pressed direction; wraps count the long way
 *  so 4→1 / 1→4 mid-page swings still pass through every intermediate page. */
function pageRollStepsWeb(from, to, count, dir) {
  if (count <= 1 || from === to) return 0;
  const steps = dir >= 0 ? (to - from + count) % count : (from - to + count) % count;
  return steps <= 0 ? count : steps;
}
/** True while the side keys / data columns are mid-roll (Android pageRollActive). */
function pageRollActiveWeb(t) {
  const f = S.fx;
  if (!f.pageSlide || !f.pageAt || f.prevMode !== effectiveMode() || !hullMotionWeb()) return false;
  const age = t - f.pageAt;
  if (age < 0 || age >= PAGE_TURN_MS) return false;
  return effectiveMode() === 'ship' ? f.prevPage !== S.page : f.prevPpage !== S.playerPage;
}
/** Side keys and emote buttons are the only hits that move during an in-page roll; Android skips them
 *  while rolling so a tap can never land on the outgoing page. Arrows / centre / top band stay live. */
function rollingHitKeyWeb(key) {
  return typeof key === 'string' &&
    (key.startsWith('slot:ship:') || key.startsWith('slot:player:') || key.startsWith('emote:'));
}
/** CSS cubic-bezier(x1,y1,x2,y2) sampled by bisection — keeps the cockpit canvas slide in lockstep
 *  with fleet's DOM slide (SLIDE_EASE = cubic-bezier(.22,.8,.24,1), 260ms). */
function bezierEaseWeb(t, x1, y1, x2, y2) {
  t = clamp01(t);
  const cx = 3 * x1, bx = 3 * (x2 - x1) - cx, ax = 1 - cx - bx;
  const cy = 3 * y1, by = 3 * (y2 - y1) - cy, ay = 1 - cy - by;
  const sx = u => ((ax * u + bx) * u + cx) * u;
  const sy = u => ((ay * u + by) * u + cy) * u;
  let lo = 0, hi = 1, u = t;
  for (let i = 0; i < 8; i++) {
    const x = sx(u);
    if (Math.abs(x - t) < 0.0005) break;
    if (x < t) lo = u; else hi = u;
    u = (lo + hi) / 2;
  }
  return sy(u);
}
/** Top-level page slide (fleet's squad/map ↔ cockpit): only the cockpit page content moves; the
 *  backdrop and top band stay fixed. 0→1/0→2 leaves; 1→0/2→0 arrives from the opposite edge. */
function fleetSlideOffsetWeb(now) {
  const f = S.fx.fleetSlide;
  if (!f || !f.at) return null;
  const dur = f.dur || 260;
  const age = now - f.at;
  if (age < 0 || age >= dur || !hullMotionWeb()) { S.fx.fleetSlide = null; return null; }
  const e = bezierEaseWeb(clamp01(age / dur), 0.22, 0.8, 0.24, 1);
  const span = (S.cvW || (typeof innerWidth === 'number' ? innerWidth : S.W)) / Math.max(0.0001, S.scale || 1);
  const dx = f.from === 0 ? -f.dir * span * e : f.dir * span * (1 - e);
  return { e, dx, from: f.from, to: f.to, dir: f.dir, age, dur };
}
/** R8：大页面切换改为整页渐隐渐显（替代整页水平平移）。
 *  离开主页（0→1/2）：抓取当前主页画面作为渐隐底层（顶栏/星动栏随后按其固定位置重绘），fleet 页渐显；
 *  返回主页（1/2→0）：主页内容从透明渐显，顶栏/星动栏保持不动（仅左上角页名/系统信息渐隐渐显）。 */
function fleetFadeWeb(now) {
  const f = S.fx.fleetFade;
  if (!f || !f.at) return null;
  const dur = f.dur || 260, age = now - f.at;
  if (age < 0 || age >= dur || !hullMotionWeb()) { S.fx.fleetFade = null; S.fx.homeSnap = null; return null; }
  // 17.0.6：与新 DOM 侧 paintWipe 同口径（260ms，u=1-(1-raw)^3 快出缓动），homeSnap 淡出 / 返回主页渐显观感一致。
  const e = 1 - Math.pow(1 - clamp01(age / dur), 3);
  return { from: f.from, to: f.to, dir: f.dir, age, dur, e, a: f.from === 0 ? 1 - e : e };
}
function captureHomeSnapWeb() {
  try {
    const cv = S.fx.homeSnap || (S.fx.homeSnap = document.createElement('canvas'));
    cv.width = canvas.width; cv.height = canvas.height;
    const c2 = cv.getContext('2d'); c2.setTransform(1, 0, 0, 1, 0, 0);
    c2.drawImage(canvas, 0, 0);
  } catch (_) { S.fx.homeSnap = null; }
}
function cancelLeavingPressWeb() {
  if (S.down || S.holdPress || S.hold) {
    onPointerCancel();
    S.hold = null;
  }
}
function beginPageTurnWeb(dir,now) {
  cancelLeavingPressWeb();
  const f=S.fx, prev=f.turnFrame;
  f.turnStart=prev&&prev.at===f.pageAt&&f.pageSlide&&f.prevMode===effectiveMode()&&
    now-f.pageAt<PAGE_TURN_MS && hullMotionWeb()?prev:null;
  f.turnFrame=null;
  f.prevMode=effectiveMode();f.prevPage=S.page;f.prevPpage=S.playerPage;
  f.pageAt=now;f.pageDir=dir<0?-1:1;
  f.pageSlide=1;f.modeSlide=0;f.ghost=false;
}
function relayParts(turn,key,delay,duration) {
  if(turn.parts[key])return turn.parts[key];
  const f=S.fx, ship=f.prevMode==='ship', target=ship?S.page:S.playerPage;
  const source=f.turnStart?.parts[key] || [{page:ship?f.prevPage:f.prevPpage,w:1,y:0}];
  const returning=source.find(x=>x.page===target);
  const age=turn.age-(f.turnStart?delay*.3:delay)*.8;
  const u=clamp01(age/(duration*((returning?.w||0)>.25 ? .75 : 1)*.82));
  const k=fxSmooth(u), out=[];
  for(const x of source){
    const active=x.page===target;
    const w=phaseMix(x.w,active?1:0,k);
    if(w<.001)continue;
    const end=active?0:Math.abs(x.y)>.43?Math.sign(x.y):-turn.dir;
    out.push({page:x.page,w,y:phaseMix(x.y,end,k)});
  }
  if(!returning && k>=.001)out.push({page:target,w:k,y:turn.dir*(1-k)});
  out.sort((a,b)=>b.w-a.w);
  // On a third command two labels can leave by the same edge. Keep
  // geometry continuous but attenuate the further label as they converge.
  for(let j=0;j<out.length;j++){
    const p=out[j];
    p.opacity=fxSmooth(p.w);
    for(let i=0;i<j;i++){
      p.opacity*=fxSmooth((Math.abs(p.y-out[i].y)-.24)/.62);
    }
  }
  return turn.parts[key]=out;
}
function rollLabelWeb(turn,cx,by,draw) {
  const f=S.fx, ship=effectiveMode()==='ship';
  const cur=ship?S.page:S.playerPage;
  if(!turn){draw(cur);return}
  // 17.0.6：中心信息只做固定位置的交叉淡入淡出（旧页 alpha(1-u) → 新页 alpha(u)），不滑动、不经中间页。
  const oldP=ship?clamp(f.prevPage|0,0,3):clamp(f.prevPpage|0,0,Math.max(0,playerPages()-1));
  const u=fxSmooth(clamp01(turn.age/PAGE_TURN_MS));
  ctx.save();
  clipPanelWeb(cx-260,by-19,520,38);
  if(u<0.999){
    ctx.save();ctx.globalAlpha*=(1-u);draw(oldP);ctx.restore();
  }
  if(u>0.001){
    ctx.save();ctx.globalAlpha*=u;draw(cur);ctx.restore();
  }
  ctx.restore();
}

function cyclePage(dir) {
  // StarBoxVM / Android parity: only the page-bound part (side grid + info panels) slides; chrome stays fixed
  beginPageTurnWeb(dir, Date.now());
  if (effectiveMode() === 'ship') { S.page = (S.page + dir + 4) % 4; S.xfadeAt = Date.now(); }
  else { const n = playerPages(); S.playerPage = (S.playerPage + dir + n) % n; S.xfadeAt = Date.now(); }
  S.notifExpand = false; saveStore();
}

// ------------------------------------------------------------------ layout (virtual canvas 1500×>=900)
const L = {};
function computeLayout(cssW, cssH, ins) {
  flightBase = null;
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
  L.theme = { x: 0, y: 0, w: 0, h: 0 };   // 17.0.0: colour button moved into 设置 → 配色
  // 17.0.6: symmetric band — [mode 226][settings 96] | star bar | [wanted 96][link 226].
  // 通缉 moved out of the game-link key into its own 96×96 slot (mirrors 设置); the link key
  // shrinks back to the 226 slot of the mode key so both corners match around the centre axis.
  const linkW = 226, wantedW = topH;
  L.link = { x: W - M - linkW, y: top.y, w: linkW, h: topH };
  L.wanted = { x: L.link.x - 8 - wantedW, y: top.y, w: wantedW, h: topH };
  const nbx = L.lang.x + L.lang.w + 6;
  L.notif = { x: nbx, y: top.y, w: Math.max(120, L.wanted.x - 6 - nbx), h: topH + 8 };
  // 星动栏的收回基础矩形（展开时只临时替换 L.notif，外部/fleet 读取的始终是收回态）
  L.notifBase = { x: L.notif.x, y: L.notif.y, w: L.notif.w, h: L.notif.h };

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
  // 17.0.6 改版：中心圈略微放大（约 +8%），载具/玩家共用同一中心轴。
  const logoSize = clamp(Math.round(clamp(Math.min(midH - 2 * 110, Math.max(W * 0.19, Math.min(midH * 0.26, 320))), 240, 320) * 1.08), 258, 344);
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
  const catalogW = Math.min(980, centerR - centerL);
  L.cust = { x: (centerR + centerL - catalogW) / 2, y: midT, w: catalogW, h: midH };
  L.themePanel = { x: Math.max(210, (W - 1080) / 2), y: midT + 6, w: Math.min(1080, W - 420), h: midH - 12 };
  L.langPanel = { x: (W - 560) / 2, y: midT + 30, w: 560, h: Math.min(midH - 40, 560) };
}

// ------------------------------------------------------------------ drawing primitives
function font(size, bold, cond) {
  const fam = cond ? '"Bahnschrift", "Roboto", "Helvetica Neue", "Microsoft YaHei", sans-serif'
    : '"Segoe UI Variable", "Segoe UI", "Microsoft YaHei", "PingFang SC", "HarmonyOS Sans SC", sans-serif';
  return (bold === false ? '400 ' : cond ? '500 ' : '600 ') + Math.max(1, size) + 'px ' + fam;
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
  const s = String(T(str));
  const width = measureT(s, size, bold, cond);
  const sz = width > maxW ? Math.max(minSize, size * maxW / width) : size;
  ctx.font = font(sz, bold !== false, !!cond);
  ctx.textAlign = align || 'left'; ctx.textBaseline = 'middle';
  ctx.fillStyle = color; ctx.fillText(s, x, y, Math.max(1, maxW));
}
function fitTxtEllipsis(str, x, y, size, minSize, color, align, bold, cond, maxW) {
  let s = String(T(str)); let sz = size;
  while (sz > minSize && measureT(s, sz, bold, cond) > maxW) sz -= 0.7;
  if (measureT(s, sz, bold, cond) > maxW) {
    let lo = 0, hi = s.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (measureT(s.slice(0, mid) + '…', sz, bold, cond) <= maxW) lo = mid; else hi = mid - 1;
    }
    s = s.slice(0, Math.max(1, lo)).replace(/\s+$/, '') + '…';
  }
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
// 17.0.6 改版：与 APK CockpitView.bevelPath 一致的「APK 式倒角」——左上/右下大切角，
// 右上/左下 0.45 倍小切角；Web/EXE 的所有按钮、面板统一使用同一条路径，悬停描边也复用。
function bevelPtsWeb(x, y, w, h, cut) {
  const c = Math.min(cut === undefined ? CUT : cut, Math.min(w, h) * 0.16, 19);
  const s = c * 0.45;
  return [[x + c, y], [x + w - s, y], [x + w, y + s], [x + w, y + h - c],
    [x + w - c, y + h], [x + s, y + h], [x, y + h - s], [x, y + c]];
}
function bevelPath(x, y, w, h, cut) {
  const pts = bevelPtsWeb(x, y, w, h, cut);
  ctx.beginPath();
  ctx.moveTo(pts[0][0], pts[0][1]);
  for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
  ctx.closePath();
}
function bevelBox(x, y, w, h, cut, fill, stroke, sw) {
  bevelPath(x, y, w, h, cut);
  if (fill) { ctx.fillStyle = fill; ctx.fill(); }
  if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = sw || 1; ctx.lineJoin = 'round'; ctx.stroke(); }
}
function brackets(x, y, w, h, len, color, sw) {
  const x2 = x + w, y2 = y + h; ctx.strokeStyle = color; ctx.lineWidth = sw || 1; ctx.beginPath();
  ctx.moveTo(x, y + len); ctx.lineTo(x, y); ctx.lineTo(x + len, y);
  ctx.moveTo(x2 - len, y); ctx.lineTo(x2, y); ctx.lineTo(x2, y + len);
  ctx.moveTo(x2, y2 - len); ctx.lineTo(x2, y2); ctx.lineTo(x2 - len, y2);
  ctx.moveTo(x + len, y2); ctx.lineTo(x, y2); ctx.lineTo(x, y2 - len);
  ctx.stroke();
}
function addHit(key, r, extra) {
  if (S.fx && S.fx.ghost) return;
  const dy = S.hitDy || 0;
  const h = Object.assign({ key, l: r.x, t: r.y + dy, r: r.x + r.w, b: r.y + r.h + dy }, extra || {});
  if (h.bevel !== undefined) h.bevel = Number(h.bevel) || 0;
  // 17.0.6-Alpha1261227_7-r17：悬停描边按按钮真实形状（切角/斜切多边形）贴合
  if (h.shape && h.shape.kind === 'bevel') h.shape = { kind: 'bevel', cut: Number(h.shape.cut) || 0 };
  else if (h.shape && h.shape.kind === 'poly' && h.shape.pts) h.shape = { kind: 'poly', pts: h.shape.pts.map(p => [p[0], p[1] + dy]) };
  S.hits.push(h);
}
function addSlantedHitWeb(key,x,y,w,h,slant,extra) {
  // 与绘制的四个角共用同一倾斜量，分隔线中间不属于左右任一子键。
  const shape = (extra && extra.shape) || { kind:'poly', pts:[[x+slant,y],[x+w+slant,y],[x+w-slant,y+h],[x-slant,y+h]] };
  addHit(key,{x,y,w,h},{...extra,slant,shape});
}
function hitInCircle(h, x, y) { const dx = x - h.cx, dy = y - h.cy; return dx * dx + dy * dy <= h.r * h.r; }
/** Exact point-in-bevel test (same big-corner / small-corner silhouette as bevelPtsWeb). */
function hitInBevelWeb(h, x, y) {
  const w = h.r - h.l, hh = h.b - h.t;
  const cut = Math.min(Number(h.bevel) || 0, Math.min(w, hh) * 0.5);
  if (cut <= 0) return true;
  const dx = x - h.l, dy = y - h.t, s = cut * 0.45;
  if (dx + dy < cut) return false;
  if ((w - dx) + dy < s) return false;
  if ((w - dx) + (hh - dy) < cut) return false;
  if (dx + (hh - dy) < s) return false;
  return true;
}
function hitInSector(s, x, y) {
  const dx = x - s.cx, dy = y - s.cy, rr = Math.hypot(dx, dy);
  if (rr < s.r0 || rr > s.r1) return false;
  const da = Math.atan2(dy, dx) - s.ac;
  return Math.abs(Math.atan2(Math.sin(da), Math.cos(da))) <= s.ah;
}
function hitAt(x, y) {
  // During the 240ms in-page wheel roll the side keys are moving: ignore their hits (never land on
  // the outgoing page). Arrows, the centre ring and the top band keep working.
  // Use the wall clock (not the last presented frame): the roll must already be "active" for a tap
  // that arrives in the same frame that cyclePage() flipped S.page.
  const rolling = pageRollActiveWeb(Date.now());
  for (let i = S.hits.length - 1; i >= 0; i--) {
    const h = S.hits[i];
    if (rolling && rollingHitKeyWeb(h.key)) continue;
    if (h.circle) { if (hitInCircle(h.circle, x, y)) return h; continue; }
    if (h.sector) { if (hitInSector(h.sector, x, y)) return h; continue; }
    if (y < h.t || y > h.b) continue;
    const dx = h.slant ? h.slant * (1 - 2 * (y - h.t) / (h.b - h.t)) : 0;
    if (x >= h.l + dx && x <= h.r + dx) {
      if (h.bevel !== undefined && !hitInBevelWeb(h, x, y)) continue;
      return h;
    }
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
    else if (S.liveStatus === 'live' && S.lastSnapAt > 0) {
      const fresh = hullFreshWeb(S.snap);
      if (fresh) trackShieldRecoveryWeb(S.snap, now);
      target = shipAlertLevel(S.snap, fresh);
    }
  }
  const A = S.alert;
  if (target !== A.target) {
    A.prevLvl = A.target === undefined ? 0 : A.target;
    A.prevFrom = A.alpha;
    A.target = target; A.at = now;
  }
  A.lvl = target;
  const k = hullMotionWeb() ? easeOut(clamp01((now - A.at) / 170)) : 1;
  A.alpha = target ? k : 0;
  A.prevAlpha = (A.prevLvl || 0) ? A.prevFrom * (1 - k) : 0;
}
function drawAlertLayer(col, alpha, lvl, t, under) {
  if (!col || alpha <= 0.005) return;
  const W = S.W, DH = S.DH;
  const beat = hullMotionWeb() ? alertBeat(t, lvl) : 0.36, w = alertWeight(lvl);
  // Keep the warning at the rim so the entire instrument face remains readable.
  if (under) return;
  const pale = lighten(col, 0.30); // 淡黄 / 淡红 / 淡橙边缘告警
  const g = 0.45 + beat * 0.55;
  const depth = 8 + 7 * w;
  const intensity = alpha * (P().light ? 0.88 : 1);
  // 17.0.6-Alpha1261230_8 T13：报警只影响边缘 —— 删除全屏淡色呼吸洗层，中心区域不再着色；
  // 只保留贴边细描边 + 四边告警光带（强度约为旧版的 1.3 倍，呼吸节律不变）。
  rrS(3, 3, W - 6, DH - 6, 10, argb(pale, intensity * g * 0.19), depth);
  rrS(3, 3, W - 6, DH - 6, 10, argb(pale, intensity * g * 0.46), 5);
  rrS(3, 3, W - 6, DH - 6, 10, argb(lighten(pale, 0.28), intensity * g), 1.8);
  brackets(8, 8, W - 16, DH - 16, 44, argb(lighten(pale, 0.22), intensity * g), 2.2);
  // 17.0.6: global four-edge warning light bars (aligned with Android drawAlertBand).
  try {
    const bar = Math.max(26, Math.min(64, Math.min(W, DH) * 0.07));
    // T13：0.68 → 0.68*1.3 ≈ 0.88，适度加强（保留呼吸 g）。
    const hi = argb(lighten(pale, 0.20), Math.min(1, intensity * g * 0.884));
    const lo = argb(pale, 0);
    const edge = (x0, y0, x1, y1, rx, ry, rw, rh) => {
      const lg = ctx.createLinearGradient(x0, y0, x1, y1); lg.addColorStop(0, hi); lg.addColorStop(1, lo);
      ctx.fillStyle = lg; ctx.fillRect(rx, ry, rw, rh);
    };
    edge(0, 0, 0, bar, 0, 0, W, bar);
    edge(0, DH, 0, DH - bar, 0, DH - bar, W, bar);
    edge(0, 0, bar, 0, 0, 0, bar, DH);
    edge(W, 0, W - bar, 0, W - bar, 0, bar, DH);
  } catch (_) {}
}

// ------------------------------------------------------------------ background (Android 17.0.0 1:1 port)
// Shared static background, invalidated on theme or size change.
const BG = { cv: null, key: '' };
function backdropStatic() {
  const W = S.W, DH = S.DH, pal = P(), k = Math.max(0.05, S.dpr * S.scale);
  // 17.0.6-Alpha1261230_8 T02：缓存键必须包含渐变预设 + 渐变第二色（panel2）与强调槽色（含取色器实时预览），
  // 否则换预设 / 换主题色时背景不刷新；星图页固定纯色也走同一键。
  // 17.0.6-Alpha1261231_2 #2/#7：第二色改走 bgGradSecondHexWeb（17.0.6-Alpha1261231_3 #6 起恒为
  // 当前调色板 panel2：自定义主题 / 品牌预设同源），基底由 bgGradientBasesWeb 按当前 pal.bg 派生 ——
  // 缓存键随 pal.key / gP 一并变化。
  const gKey = bgGradientEffectiveWeb();
  const gP = bgGradSecondHexWeb(), gS = customThemeSlotHex('secondary');
  const key = [Math.round(W), Math.round(DH), pal.key, Math.round(k * 1000), gKey, gP, gS].join('|');
  if (BG.cv && BG.key === key) return BG.cv;
  const cv = BG.cv || (BG.cv = document.createElement('canvas'));
  cv.width = Math.max(1, Math.round(W * k)); cv.height = Math.max(1, Math.round(DH * k));
  const c = cv.getContext('2d', { willReadFrequently: true });
  c.setTransform(k, 0, 0, k, 0, 0);
  // 1) base + radial glow: RadialGradient(0.5W, 0.42DH, 0.66W, PANEL2@62 → PANEL@105 → BG)
  // T02：选中渐变预设时底色改为按当前调色板 panel2（bgGradSecondHexWeb）绘制渐变（网格线/径向光/暗角等叠加层保留）。
  if (!bgGradientPaintWeb(c, 0, 0, W, DH, gKey, gP, gS)) {
    c.fillStyle = rgbToCss(...hexToRgb(pal.bg)); c.fillRect(0, 0, W, DH);
  }
  try {
    const g = c.createRadialGradient(W * 0.5, DH * 0.42, 0, W * 0.5, DH * 0.42, W * 0.66);
    // T02：渐变模式下径向光保留，但其最外圈由「不透明底色」改为透明 —— 否则会把渐变整体盖回纯色。
    g.addColorStop(0, argb(pal.panel2, 62 / 255)); g.addColorStop(0.45, argb(pal.panel, 105 / 255));
    g.addColorStop(1, argb(pal.bg, gKey === 'off' ? 1 : 0));
    c.fillStyle = g; c.fillRect(0, 0, W, DH);
  } catch (_) {}
  // 17.0.6：以现有 EXE 背景为底，叠加 MFD 细线（网格 / 同心量程环 / 角标刻度），所有页面共用。
  try {
    c.save();
    const gx = 96, gy = 96;
    for (let x = 0; x <= W; x += gx) {
      const major = Math.round(x / gx) % 4 === 0;
      c.strokeStyle = argb(pal.line2, major ? 0.13 : 0.065); c.lineWidth = major ? 1.1 : 0.8;
      c.beginPath(); c.moveTo(x + 0.5, 0); c.lineTo(x + 0.5, DH); c.stroke();
    }
    for (let y = 0; y <= DH; y += gy) {
      const major = Math.round(y / gy) % 4 === 0;
      c.strokeStyle = argb(pal.line2, major ? 0.13 : 0.065); c.lineWidth = major ? 1.1 : 0.8;
      c.beginPath(); c.moveTo(0, y + 0.5); c.lineTo(W, y + 0.5); c.stroke();
    }
    // 中心量程环
    for (const f of [0.20, 0.32, 0.44]) {
      c.strokeStyle = argb(pal.line2, 0.11); c.lineWidth = 1;
      c.beginPath(); c.arc(W * 0.5, DH * 0.42, W * f, -Math.PI * 0.5, Math.PI * 1.5); c.stroke();
    }
    // 边缘刻度
    c.strokeStyle = argb(pal.line2, 0.24); c.lineWidth = 1.2;
    for (let i = 0; i < 7; i++) {
      const yy = DH * 0.18 + i * (DH * 0.10);
      c.beginPath(); c.moveTo(10, yy); c.lineTo(26, yy); c.stroke();
      c.beginPath(); c.moveTo(W - 10, yy); c.lineTo(W - 26, yy); c.stroke();
    }
    // 四角 MFD 角标
    const bx = 26, by = 26, bl = 46;
    c.strokeStyle = argb(pal.mint, 0.16); c.lineWidth = 1.4;
    for (const [px, py, sx, sy] of [[bx, by, 1, 1], [W - bx, by, -1, 1], [bx, DH - by, 1, -1], [W - bx, DH - by, -1, -1]]) {
      c.beginPath(); c.moveTo(px + sx * bl, py); c.lineTo(px, py); c.lineTo(px, py + sy * bl); c.stroke();
    }
    c.restore();
  } catch (_) {}
  BG.key = key;
  return cv;
}
function drawBackdrop(t) {
  const W = S.W, DH = S.DH, pal = P();
  const cv = backdropStatic();
  ctx.save();
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.drawImage(cv, 0, 0, canvas.width, canvas.height);
  const f = S.fx;
  const u = hullMotionWeb() ? fxSmooth(fxBurst(t, f.bgAt, 280)) : 1;
  f.bgShown = u === 1 ? pal.bg : mixColor(f.bgFrom, pal.bg, u);
  if (u < 1) {
    ctx.fillStyle = argb(f.bgFrom, 1 - u);
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }
  ctx.restore();
}
// The accent travels once along the top edge when the palette changes.
function drawPaletteSweep(t) {
  const p = fxBurst(t, S.fx.paletteAt, 360);
  if (p >= 1 || !hullMotionWeb()) return;
  const d = S.W * 0.5 * fxOutCubic(p);
  line(S.W / 2 - d, 2, S.W / 2 + d, 2, argb(P().mint, 0.75 * (1 - p)), 2);
}
// The boarding card follows the existing telemetry readiness and seat clocks.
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
// Seat identity can select the ground layout. Missing telemetry remains unknown.
function prepareGroundSnapWeb(snap) {
  if (!snap || snap.hasVehicle || !isGroundVehicleWeb(snap) || !(String(snap.shipName || '').trim() || String(snap.shipClass || '').trim())) return;
  snap.seatOnly = false; snap.hasVehicle = true; snap.groundSynthetic = true; snap.shipType = 'VEHICLE_TYPE_GROUND';
}
function normalizeGroundSnapWeb(snap) { prepareGroundSnapWeb(snap); }
function doorReadingsWeb(s) {
  const open = s?.hasVehicle && s.hasDoors ? String(s.doorOpen || '').toUpperCase().replace(/^(VEHICLE_)?DOOR_OPEN_STATE_/, '') : '';
  const lock = s?.hasVehicle && s.hasDoors ? String(s.doorLock || '').toUpperCase().replace(/^(VEHICLE_)?DOOR_LOCK_STATE_/, '') : '';
  return { open: open === 'OPENED' ? true : open === 'CLOSED' ? false : null,
    locked: lock === 'LOCKED' ? true : lock === 'UNLOCKED' ? false : null };
}
function doorRowsWeb(s, C) {
  const { open, locked } = doorReadingsWeb(s);
  return [
    { k: '舱门开合', v: open === null ? '—' : T(open ? '已打开' : '已关闭'), col: open === null ? C.dim2 : open ? C.hot : C.mint },
    { k: '舱门锁', v: locked === null ? '—' : T(locked ? '已上锁' : '已解锁'), col: locked === null ? C.dim2 : locked ? C.mint : C.hot }
  ];
}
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
  // 17.0.6-Alpha1261230_8 T08：登机卡品牌（整卡配色 + 品牌行 EN//CN + 巨型水印）始终取真实飞船制造商
  // （S.shipMaker + 船级 → detectBrand），不再取主题对应船厂 —— 固定主题（如 BLACK）时旧逻辑会让
  // 品牌行文字≈背景色；与 Android Theme.detect(boardMaker, boardClass) 同口径。
  b.key = detectBrand(b.maker, b.cls);
}
/** 旧式登机卡（Android drawBoarding）：品牌主题整屏 + 巨大厂商水印 + 反向弧组 + 上下 letterbox +
 *  四角文字/brackets + 船名 hero 升起/高光扫过 + 品牌行/规则线/CN 小字 + 64 格进度条。 */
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
  const bBg = bp.bg, bPanel = bp.panel, bPanel2 = bp.panel2, bLine2 = bp.line2;
  const bAcc = bp.mint, bText = bp.cream, bDim = bp.dim, bHot = bp.hot;
  const W = S.W, H = S.DH, cx = W / 2, cy = H * 0.46;
  const ga = fxSmooth(clamp01(el / 180)) * (1 - out);
  if (ga <= 0.003) return;
  ctx.save();
  ctx.globalAlpha *= ga;
  // 1) 不透明品牌底色 + 品牌主色径向呼吸辉光
  ctx.fillStyle = argb(bBg, 1); ctx.fillRect(0, 0, W, H);
  try {
    const br = fxWave(t, 2600, 0);
    const rg = ctx.createRadialGradient(cx, cy, 0, cx, cy, Math.max(W, H) * 0.62);
    rg.addColorStop(0, argb(bAcc, (46 + 24 * br) / 255));
    rg.addColorStop(0.46, argb(bPanel2, 30 / 255));
    rg.addColorStop(1, argb(bBg, 0));
    ctx.fillStyle = rg; ctx.fillRect(0, 0, W, H);
  } catch (_) {}
  // 2) 巨大厂商英文水印（跟随所驾飞船的制造商，不随主题切换变化；与等待页同一套低频滚动/呼吸）
  drawGiantMarqueeWeb(String(detectBrand(b.maker, b.cls)).toUpperCase(), t, bAcc, cy);
  // 3) 以中心为轴的反向旋转弧组（4 段）
  const rr0 = Math.min(W * 0.42, H * 0.60);
  const rotA = (t % 24000) / 24000 * 360;
  arcDeg(cx, cy, rr0, rotA, 96, argb(bAcc, 70 / 255), 2.2);
  arcDeg(cx, cy, rr0, rotA + 180, 46, argb(bAcc, 46 / 255), 1.8);
  const rotB = (720 - rotA * 0.6) % 360;
  arcDeg(cx, cy, rr0 * 0.78, rotB, 120, argb(bLine2, 110 / 255), 1.6);
  arcDeg(cx, cy, rr0 * 0.78, rotB + 200, 60, argb(bAcc, 40 / 255), 1.6);
  // 4) 上下 letterbox 条滑入 + 流动微刻度 + 四角文字
  const barH = H * 0.052;
  const slide = fxOutCubic(clamp01(el / 340));
  const topH = barH * slide;
  rr(0, 0, W, topH, 0, argb(bPanel, 1));
  line(0, topH, W, topH, argb(bAcc, 140 / 255), 1.6);
  const botY = H - topH;
  rr(0, botY, W, topH, 0, argb(bPanel, 1));
  line(0, botY, W, botY, argb(bAcc, 140 / 255), 1.6);
  const tickShift = (t * 0.045) % 34;
  for (let x = -tickShift; x < W; x += 34) {
    const a = (70 + 60 * fxHash(Math.floor(x + tickShift) * 13 + 7)) / 255;
    if (topH > 4) {
      line(x, topH - 5, x + 12, topH - 5, argb(bAcc, a), 1.6);
      line(x + 8, botY + 5, x + 20, botY + 5, argb(bAcc, a), 1.6);
    }
  }
  if (topH > barH * 0.7) {
    const ts = Math.max(11, barH * 0.40);
    rawTxt(String(base.en || base.key).toUpperCase(), 30, topH * 0.66, ts, argb(bAcc, 235 / 255), 'left', true, false, 'alphabetic');
    rawTxt('BOARDING SEQUENCE', W - 30, topH * 0.66, ts, argb(bText, 210 / 255), 'right', false, false, 'alphabetic');
    const bs = Math.max(10, barH * 0.34);
    rawTxt('STARBOX  //  BOARDING LINK', 30, botY + topH * 0.64, bs, argb(bDim, 220 / 255), 'left', false, false, 'alphabetic');
    const clsU = b.cls == null ? '' : String(b.cls).toUpperCase();
    rawTxt(clsU, W - 30, botY + topH * 0.64, bs, argb(bDim, 220 / 255), 'right', false, false, 'alphabetic');
  }
  const cb = fxWave(t, 2200, 0);
  brackets(18, 18, W - 36, H - 36, 54, argb(bAcc, (50 + 50 * cb) / 255), 2);
  // 5) 船名 hero：裁剪区下方升起 + 一次高光扫过
  let nm = String(b.name || '').replace(/\n/g, ' ').trim().toUpperCase();
  if (!nm) nm = 'BOARDING';
  const maxW = W * 0.86;
  let size = fitSizeWeb(nm, 300, 72, true, true, maxW);
  size = Math.min(size, H * 0.30);
  const nw = measureT(nm, size, true, true);
  const titleY = cy + size * 0.34;
  // 船名上方 EN // CN 品牌行 + 下划线
  const bp0 = fxOutCubic(clamp01((el - 120) / 380));
  if (bp0 > 0.001) {
    const by0 = titleY - size * 0.92 + (1 - bp0) * 14;
    const brandLine = (String(base.en || base.key) + '   //   ' + String(base.cn || '')).toUpperCase();
    rawFitTxt(brandLine, cx, by0, 19, 11, argb(bAcc, 238 * bp0 / 255), 'center', true, true, maxW, 'alphabetic');
    line(cx - 26 * bp0, by0 + 12, cx + 26 * bp0, by0 + 12, argb(bHot, 200 * bp0 / 255), 2);
  }
  // 船名从裁剪区下方升起（out-cubic ~480ms）
  const tp0 = fxOutCubic(clamp01((el - 170) / 1000));
  if (tp0 > 0.001) {
    ctx.save();
    ctx.beginPath(); ctx.rect(cx - maxW / 2 - 24, cy - size * 0.66, maxW + 48, size * 1.26); ctx.clip();
    const dy = (1 - tp0) * size * 0.64;
    rawTxt(nm, cx, titleY + dy, size, argb(bText, 1), 'center', true, true, 'alphabetic');
    ctx.restore();
  }
  // 高光带扫过已落定的船名一次
  const sp = clamp01((el - 620) / 560);
  if (sp > 0 && sp < 1 && tp0 > 0.99) {
    const bandW = Math.max(58, nw * 0.12);
    const bx = (cx - nw / 2) - bandW + (nw + bandW * 2) * fxOutCubic(sp);
    const cl = Math.max(cx - nw / 2 - 4, bx - bandW * 0.5);
    const cr = Math.min(cx + nw / 2 + 4, bx + bandW * 0.5);
    if (cr > cl) {
      ctx.save();
      ctx.beginPath(); ctx.rect(cl, cy - size * 0.66, cr - cl, size * 1.26); ctx.clip();
      rawTxt(nm, cx, titleY, size, argb(lighten(bText, 0.75), 1), 'center', true, true, 'alphabetic');
      ctx.restore();
    }
  }
  // 船名下方主色规则线展开 + 呼吸端点
  const up = fxOutCubic(clamp01((el - 460) / 360));
  if (up > 0.001) {
    const hw = (nw * 0.5 + 30) * up;
    const uy = titleY + size * 0.17;
    line(cx - hw, uy, cx - 10, uy, argb(bAcc, 235 / 255), 2.6);
    line(cx + 10, uy, cx + hw, uy, argb(bAcc, 235 / 255), 2.6);
    const br = fxWave(t, 2600, 0);
    dotWeb(cx - hw, uy, 3.4 + 1.2 * br, argb(bHot, 245 / 255));
    dotWeb(cx + hw, uy, 3.4 + 1.2 * br, argb(bHot, 245 / 255));
  }
  // CN + class 小字
  const zp = fxOutCubic(clamp01((el - 520) / 360));
  if (zp > 0.001) {
    const sub = String(base.cn || '') + (b.cls ? '  ·  ' + b.cls : '');
    rawFitTxt(sub, cx, titleY + size * 0.34, 16, 11, argb(bDim, 235 * zp / 255), 'center', false, false, maxW, 'alphabetic');
  }
  // 6) 船名下方 64 格进度条：亮头（hot→text 混色）+ 热尾 + 扫光 + 左侧脉冲环 + 三阶段状态/百分比
  const pw = Math.min(W * 0.64, 980);
  const px0 = cx - pw / 2, px1 = cx + pw / 2;
  const pby = Math.min(titleY + size * 0.34 + 86, H * 0.84);
  const pbarH = 12;
  const bpp = fxOutCubic(clamp01((el - 600) / 340));
  if (bpp > 0.001) {
    brackets(px0 - 16, pby - 16, pw + 32, pbarH + 32, Math.max(4, 16 * bpp), argb(bLine2, 210 * bpp / 255), 1.6);
    const cells = 64, cw = pw / cells;
    const prog = b.hold ? clamp01(el / BOARD_MS) * 0.99
      : Math.min(1, (b.progAtDone || 0) + (1 - (b.progAtDone || 0)) * clamp01((t - b.doneAt) / 220));
    const lit = Math.floor(prog * cells);
    const headX = px0 + prog * pw;
    for (let i = 0; i < cells; i++) {
      const x = px0 + i * cw, on = i < lit, head = i === lit;
      rr(x + 1.5, pby, Math.max(1, cw - 3), pbarH, 1.5,
        head ? argb(mixColor(bHot, bText, 0.6), 1) : (on ? argb(bAcc, 235 / 255) : argb(bPanel2, 210 / 255)));
    }
    for (let k = 1; k <= 5; k++) {
      const x1 = Math.max(px0, headX - k * 7), x0 = Math.max(px0, headX - (k + 1) * 7);
      if (x1 - x0 > 0.5) rr(x0 + 0.8, pby + 1.5, x1 - x0 - 1.6, pbarH - 3, 1.4, argb(lighten(bHot, 0.45), (150 - k * 26) / 255));
    }
    const swp = fxFrac(t / 1500), sx0 = px0 + swp * pw;
    for (let k = 0; k < 6; k++) {
      const xx = sx0 + k * 3.5;
      if (xx > px0 && xx < Math.min(px1, headX)) line(xx, pby - 2, xx, pby + pbarH + 2, argb(bText, (100 - k * 15) / 255), 2);
    }
    const pbp = fxWave(t, 820, 0);
    circle(px0 - 26, pby + pbarH / 2, 7 + 5 * pbp, null, argb(bAcc, (110 + 100 * pbp) / 255), 2);
    dotWeb(px0 - 26, pby + pbarH / 2, 4, argb(bAcc, 1));
    let st;
    if (!b.hold) st = 'VEHICLE LINKED';
    else if (el < BOARD_MS * 0.35) st = 'LINKING TELEMETRY';
    else if (el < BOARD_MS * 0.72) st = 'SYNCING VEHICLE';
    else st = 'FINALIZING SEAT LINK';
    const dots = '.'.repeat(Math.floor((t / 380) % 4));
    rawTxt(st + dots, px0, pby + pbarH + 38, 14, argb(bDim, 235 / 255), 'left', false, false, 'alphabetic');
    rawTxt(Math.floor(prog * 100) + '%', px1, pby + pbarH + 38, 15, argb(bText, 245 / 255), 'right', true, false, 'alphabetic');
  }
  ctx.restore();
}
// ------------------------------------------------------------------ intro splash
/** 17.0.6：座舱连接后启动画面 —— 与 Android CockpitView.drawSplash 同款节奏与元素：
 *  64 格分段进度条、亮头/热尾、扫光、左侧脉冲点、状态文案、百分比；1500ms splash + 700ms 淡出。
 *  桌面壳的 drawBootSplash / page-ready 握手保持原样，互不影响。 */
function introElapsedWeb(now) {
  // 17.0.6-r6：启动动画时序与 APK CockpitView 完全对齐（SPLASH_MS=1500 + REVEAL_MS=700）。
  // 页面显示时的启动动画（drawBootSplash）现在就是 APK 的启动序列，且本次启动流程只播一次：
  // 首次连接时只要启动动画已经启动过（introByBoot），无论连接早于还是晚于 reveal 结束，都不再重播。
  const bootEnd = S.bootStarted ? (S.bootStart || 0) + SPLASH_MS + REVEAL_MS : 0;
  // 启动动画已经充当启动序列时：返回「自启动开始的真实经过时间」，供登机/入场逻辑判断
  // introElapsed > SPLASH_MS+REVEAL_MS（启动动画期间不会误触发登机）；drawIntro 本身会跳过（见 introByBoot）。
  if (S.introByBoot) return Math.max(0, now - (S.bootStart || 0));
  return Math.max(0, now - Math.max(S.introStart || 0, bootEnd));
}
/** Manufacturer brand shown on the splash emblem: the active driving/player palette's brand, else
 *  the selected theme, else RSI (Android Theme.brandEn()). */
function splashBrandWeb(pal) {
  if (pal && BRAND_MAP[pal.key]) return BRAND_MAP[pal.key];
  if (pal && typeof pal.key === 'string' && pal.key.startsWith('PLAYER:')) {
    const k = pal.key.slice(7);
    if (BRAND_MAP[k]) return BRAND_MAP[k];
  }
  if (S.playerThemeKey && BRAND_MAP[S.playerThemeKey]) return BRAND_MAP[S.playerThemeKey];
  if (S.themeKey && BRAND_MAP[S.themeKey]) return BRAND_MAP[S.themeKey];
  return BRAND_MAP.RSI;
}
/** 旧式启动画面（Android drawSplash）：标准 MFD 底纹 + 旧雷达 + 厂家英文名 + 64 格进度条。
 *  `el` 为已播放毫秒数，`duration` 为进度条填充时长，`alpha` 为整屏淡入/淡出系数。 */
function drawLegacySplashWeb(now, el, duration, alpha, pal) {
  if (alpha <= 0.002) return;
  const W = S.W, DH = S.DH, cx = L.cx, cy = L.cy;
  const p = clamp01(el / duration);
  const base = L.logoSize || Math.min(W * 0.32, DH * 0.50);
  // 与 Android drawSplash 相同的中心放大节奏：logoSize * 1.22 * (0.72 + 0.28 * easeOut(el/900))
  const size = base * 1.22 * (0.72 + 0.28 * fxOutCubic(clamp01(el / 900)));
  ctx.save();
  ctx.globalAlpha *= alpha;
  drawBackdrop(now);
  drawEmblemRings(cx, cy, size, now, 0.55, pal, { splash: true });
  drawBrandNameWeb(splashBrandWeb(pal).en, cx, cy, size, pal);
  // 64 格进度条（Android drawSplash 布局：barW = min(820, W*.48)、barH = 12）。
  const barW = Math.min(820, W * 0.48), barH = 12;
  const bx = (W - barW) / 2, by = cy + size / 2 + 96;
  fitTxt(T('星盒 · 星际公民手机仪表盘'), W / 2, by - 34, 21, 14, argb(pal.cream, 235 / 255), 'center', true, false, barW);
  brackets(bx - 16, by - 16, barW + 32, barH + 32, 16, argb(pal.line2, 210 / 255), 1.6);
  const cells = 64, cw = barW / cells, lit = Math.floor(p * cells);
  for (let i = 0; i < cells; i++) {
    const x = bx + i * cw, on = i < lit, head = i === lit;
    rr(x + 1.5, by, Math.max(1, cw - 3), barH, 1.5,
      head ? argb(pal.cream, 1) : (on ? argb(pal.mint, 225 / 255) : argb(pal.panel2, 200 / 255)));
  }
  // 扫光指针
  const hx = bx + fxFrac(now / 1500) * barW;
  line(hx, by - 8, hx, by + barH + 8, argb(pal.cream, 130 / 255), 1.6);
  // 亮头后的热尾
  const headX = bx + p * barW;
  for (let k = 1; k <= 5; k++) {
    const x1 = Math.max(bx, headX - k * 7), x0 = Math.max(bx, headX - (k + 1) * 7);
    if (x1 - x0 > 0.5) rr(x0 + 0.8, by + 1.5, x1 - x0 - 1.6, barH - 3, 1.4, argb(pal.cream, (150 - k * 26) / 255));
  }
  // 点亮的格子上快速扫过的高光
  const swp = fxFrac(now / 1800), sx0 = bx + swp * barW;
  for (let k = 0; k < 6; k++) {
    const xx = sx0 + k * 3.5;
    if (xx > bx && xx < Math.min(bx + barW, headX)) line(xx, by - 2, xx, by + barH + 2, argb(pal.cream, (90 - k * 14) / 255), 2);
  }
  // 左侧脉冲点
  const pb = fxWave(now, 900, 0), pcy = by + barH / 2;
  circle(bx - 26, pcy, 7 + 5 * pb, null, argb(pal.mint, (110 + 100 * pb) / 255), 2);
  circle(bx - 26, pcy, 4, argb(pal.mint, 1));
  // 三阶段状态文案 + 省略号 + 百分比（Android drawSplash 同款节奏）
  const dots = '.'.repeat(Math.floor((now / 380) % 4));
  const status = p < 0.35 ? T('正在连接遥测接口') : (p < 0.85 ? T('正在同步驾驶舱数据') : T('就绪'));
  txt(status + dots, bx, by + barH + 40, 14, argb(pal.dim, 235 / 255), 'left', false, false);
  txt(Math.floor(p * 100) + '%', bx + barW, by + barH + 40, 15, argb(pal.cream, 1), 'right', true, false);
  ctx.restore();
}
function drawIntro(now) {
  // 17.0.6-r6：启动画面已经播放过（introByBoot）时，连接后直接进入主界面，绝不再叠一遍连接启动画面。
  if (S.introByBoot || !S.connected || !S.introShown) return;
  const el = introElapsedWeb(now);
  if (el >= SPLASH_MS + REVEAL_MS) return;
  const reveal = clamp01((el - SPLASH_MS) / REVEAL_MS);
  const alpha = 1 - fxSmooth(reveal);
  if (alpha <= 0.002) return;
  // 1500ms splash + 700ms reveal；旧式启动画面与 drawBootSplash 共用同一套实现。
  drawLegacySplashWeb(now, el, SPLASH_MS, alpha, P());
}


// ------------------------------------------------------------------ waiting / disconnected screen (17.0.0)
/**
 * Shared giant background marquee for WAITING / DISCONNECTED / boarding: measured uppercase glyph
 * bounds fill the band from just below the star bar to the bottom edge; repeats with a wide gap,
 * drifts slowly left→right, stays dark (alpha 10..26) and breathes slowly in unison (8.4 s), no glow.
 */
function drawGiantMarqueeWeb(word, t, rgb, centerYOverride) {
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
  // 20% smaller than the full band height.
  // R8：除登船页（传入 centerYOverride，保留自己的 logoCy 轴与品牌强调色）外，所有背景滚动大英文
  // 一律竖直居中于「顶栏下沿（星动栏底）→ 界面下沿」之间，水平居中于屏幕；颜色由调用方传入页面主题色。
  const glyphH = bandH * 0.80, factor = glyphH / gh;
  const rc = S.ringC || { cx: L.cx, cy: L.cy };
  const boarding = centerYOverride !== undefined;
  const centerY = boarding ? centerYOverride : (bandTop + bandBottom) * 0.5;
  const centerX = boarding ? rc.cx : W * 0.5;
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
  drawEmblemRings(w.cx, w.cy, w.size, t, 1, pal);
  drawEmblemWait(w.cx, w.cy, w.size, t, live, pal);
  if (live) drawHullExitWeb(w.cx, w.cy, w.size, t, pal);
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
// Only carry phase and identity across scenes. Telemetry and controls switch immediately.
function sceneProgressWeb(id, t) {
  const f = S.fx;
  if (id !== f.sceneId) {
    if (f.sceneId !== undefined){
      cancelLeavingPressWeb();
      if(!f.modeSlide){ f.pageSlide=0;f.turnStart=f.turnFrame=null; }
    }
    f.sceneAt = f.sceneId !== undefined && hullMotionWeb() ? t : 0;
    f.sceneId = id;
  }
  return fxOutCubic(fxBurst(t, f.sceneAt, 310));
}
function drawWaitingWeb(t, live, leaveStage) {
  // Android 17.0.0 drawWaiting() + drawEmblemFor(MODE_WAIT): the WAIT emblem sits at logoCx / logoCy
  // / logoSize (same centre & scale as the ship emblem), the giant word is centred on logoCy, and
  // the tag / pips / headline / hint block is laid out from infoY = max(midT + 30, radarTop - 88).
  const pal = P(), W = S.W, DH = S.DH, M = L.M || 18;
  const cx = L.cx, cy = L.cy, size = L.logoSize || (L.ringR * 2), R = size * 0.5;
  S.ringC = { cx, cy, r: R, k: clamp(R / 203, 1, 1.35) };
  // R8：EXE 连接断开 / 等待页背景暗色滚动英文大字（与 Android R8 drawWaiting 对齐：WAITING / DISCONNECTED），
  // 位置竖直居中于顶栏下沿到界面下沿之间；颜色跟随页面主题（主题主色/次色混合，不再固定红/蓝）。
  drawGiantMarqueeWeb(live ? 'WAITING' : 'DISCONNECTED', t, mixColor(pal.mint, pal.sky, 0.35));
  const arrival = sceneProgressWeb(live ? 'waiting' : 'lost', t);
  ctx.save();
  const k = 0.945 + 0.055 * arrival;
  ctx.translate(cx, cy); ctx.scale(k, k); ctx.translate(-cx, -cy);
  ctx.globalAlpha *= 0.48 + 0.52 * arrival;
  drawCenterRadarWeb(t, live);
  ctx.restore();
  ctx.save();
  // Link loss and leaving-seat notices keep their own clocks.
  if (live && !leaveStage) {
    ctx.globalAlpha *= 0.36 + 0.64 * arrival;
    ctx.translate(0, 8 * (1 - arrival));
  }
  if (leaveStage && S.fx.board.leaveAt && hullMotionWeb()) {
    const p = fxOutCubic((t - S.fx.board.leaveAt) / 225);
    ctx.globalAlpha *= p;
    ctx.translate(0, (1 - p) * 6);
  }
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
    : (ls === 'auth_error' ? '遥测口令被拒绝' : (ls === 'stale' ? '遥测数据停更' : (ls === 'offline' ? '游戏未运行或遥测未开启' : '未连接电脑星桥')));
  fitTxt(T(why), cx, infoY + 40, 26, 16, argb(pal.cream, 238 / 255), 'center', true, false, W * 0.8);
  fitTxt(webText('点击中心雷达打开语音设置 · 在「游戏连接」申请配对，并在电脑星桥确认','Tap the center radar for voice settings. Request pairing in Game Link and approve it on the PC.'), cx, infoY + 66, 13.5, 9.5, argb(pal.dim, 232 / 255), 'center', false, false, W * 0.86);
  // preview mode button: 断线页与等待页均显示，点击进入预览模式
  {
    const r = L.splash.preview, pr = S.pressed === '__preview', cut = 16;
    bevelBox(r.x, r.y, r.w, r.h, 9, argb(mixColor(pal.panel, pal.mint, pr ? 0.24 : 0.10), 1), argb(pal.mint, 0.8), 1.4);
    txt(T('预览模式'), r.x + r.w / 2, r.y + r.h * 0.4, 24, argb(pal.cream, 1), 'center', true, false);
    txt('PREVIEW MODE', r.x + r.w / 2, r.y + r.h * 0.74, 12.5, argb(pal.mint, 1), 'center', false, true);
    addHit('__preview', r);
  }
  ctx.restore();
}
function drawDisconnected(t) { drawWaitingWeb(t, false); }

// ------------------------------------------------------------------ top band
function panelBg(fillAlpha, strokeAlpha) {
  const pal = P();
  return { fill: argb(pal.panel, fillAlpha === undefined ? 0.82 : fillAlpha), stroke: argb(pal.line2, strokeAlpha === undefined ? 0.58 : strokeAlpha) };
}
function headerTouchWeb(r, id, pressed, t) {
  // 17.0.6 flat slots: no permanent card. Only hover / press paints a 12px-rounded wash;
  // press rises in 78 ms, release decays over 182 ms, tap leaves a 185 ms flash (Android parity).
  const hovered = !S.hoverTouch && S.hoverKey === id;
  const a = motionTrackWeb('header:' + id, pressed ? 1 : (hovered ? 0.42 : 0), t, pressed ? 78 : 182);
  const flash = hullMotionWeb() ? 1 - fxOutCubic(fxBurst(t, S.fx.press[id], 185)) : 0;
  if (a > 0.004 || flash > 0.004) rr(r.x, r.y, r.w, r.h, 12, argb(P().panel2, Math.max(a, flash)));
}
function drawTopBand(s, t) {
  const pal = P(), md = effectiveMode();
  // One continuous flat band (Android TopBar.band): a single lower rail + hairline dividers.
  // 17.0.6：星动栏不再在此绘制 —— 每帧在 drawFrameWeb 最末统一绘制一次（见 drawStarBarTopWeb），
  // 使其盖住环菜单 / 告警气泡 / 侧栏等内容；全屏浮层与开场 / 登机动画期间不绘制。
  line(M + 8, L.top.y + L.top.h + 4, S.W - M - 8, L.top.y + L.top.h + 4, argb(pal.line2, 0.52), 1.2);
  for (const slot of [L.mode, L.lang, L.notif, L.wanted]) {
    if (!slot) continue;
    const x = slot.x + slot.w + 3;
    line(x, slot.y + 20, x, slot.y + L.top.h - 20, argb(pal.line2, 0.55), 1);
  }
  {
    const r = L.mode, pr = S.pressed === '__settings';
    const pg = fleet && (fleet.page | 0);
    const x = r.x + 12, y = r.y + r.h / 2;
    for (let i = 0; i < 3; i++) {
      line(x + i * 10, y + 12, x + 10 + i * 10, y - 12, argb(pal.mint, 1 - 0.25 * i), 5);
    }
    if (pg === 1 || pg === 2) {
      // 17.0.6-r6：小队 / 星图页左上角显示页面名（不可点击）：不画按压/悬停洗层、不注册任何命中区，
      // 点击/长按都不会切回主页面；返回主页面走星动栏滑动 / 滚轮（fleet 既有导航）。设置/连接/通缉键不受影响。
      const pTitle = pg === 1 ? T('小队') : T('星图');
      const pSub = pg === 1 ? (langCode === 'en' ? 'STARBOX  //  SQUAD LINK' : 'SQUAD')
        : (langCode === 'en' ? 'STARBOX  //  GALAXY' : 'STAR MAP');
      // R8：左上角页名/系统信息渐隐渐显（旧值淡出、新值淡入）；顶栏其余部分保持不变。
      // 17.0.6：大页面切换用独立 key（headerPageMode），与主页/等待页的 headerMode、设置页 headerSetMode 互不重置，消除顶栏闪烁。
      drawHeaderSwapWeb(r.x + 60, r.y + 32, r.y + 64, pTitle, pSub, t, r.w - 65, 'headerPageMode');
    } else {
      headerTouchWeb(r, '__settings', pr, t);
      const waitingNow = boardWaitingWeb(S.lastNow || Date.now()) || !!leavingWaitWeb(S.lastNow || Date.now()) || idleWaitingWeb();
      // 17.0.6 任务1：左上角恢复显示「载具模式 / 玩家模式」页面名称；
      // aUEC 余额改到主界面下方页面点阵上方显示（见 drawPageAuecWeb）。
      const modeName = (!S.connected && !S.preview) ? T('连接断开') : (waitingNow ? T('等待中') : T(md === 'ship' ? '载具模式' : '玩家模式'));
      let delay = '— ms';
      if (!S.preview && s) delay = (s.ping >= 0 ? Math.round(s.ping) + ' ms' : '— ms');
      const modeSub = S.preview ? T('点击切换模式') : (T('延迟') + ' ' + delay);
      const active = S.preview || S.connected;
      drawHeaderSwapWeb(r.x + 60, r.y + 32, r.y + 64, modeName, modeSub, t, r.w - 65);
      addHit('__settings', r, { mode: 1, shape: { kind: 'bevel', cut: 12 } });
    }
  }
  // 设置键与游戏连接键先绘制，星动栏最后绘制以保证放大后的星动栏位于面板按键/文本之上；
  // 两键的命中区仍保留在原矩形，点击不受影响。
  {
    const r = L.lang, pr = S.pressed === '__setopen' || S.overlays.settings;
    headerTouchWeb(r, '__setopen', pr, t);
    const cx = r.x + r.w / 2;
    actionGlyphWeb('fallback', cx, r.y + 36, 36, argb(pr ? pal.cream : lighten(pal.cream, 0.04), 1));
    txt(T('设置'), cx, r.y + 69, 14, argb(pr ? pal.cream : pal.dim, 1), 'center', false, false);
    addHit('__setopen', r, { shape: { kind: 'bevel', cut: 12 } });
  }
  drawWantedKey(s, t);
  drawLinkBtn(s, t);
  // 星动栏（Star Bar）移至每帧最后绘制，见 drawFrameWeb 的 drawStarBarTopWeb 调用。
  if (S.preview) {
    const tip = T('当前为预览模式 · 点击中心圈设置语音播报（连接后自动同步）· 点击星动栏「退出预览」返回');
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
/** 星动栏激活态矩形：左扩至「设置」文本右端、右侧对称，下边到飞船名上端。 */
function starActiveRectWeb() {
  const base = L.notifBase || L.notif;
  let bottom = base.y + base.h;
  const ab = L.above;
  if (ab) {
    const titleY = ab.y + Math.max(19, ab.h - 62);
    // 36px 飞船名以 middle 基线绘制，字顶约 titleY-18；下边留 4px 安全距 → titleY-22。
    bottom = clamp(titleY - 22, base.y + base.h + 8, (L.midB || base.y + base.h + 120) - 26);
  }
  const setCx = L.lang.x + L.lang.w / 2;
  const setRight = setCx + measureT(T('设置'), 14, false, false) / 2;
  // 左扩至设置文本右端（不压住设置键/连接键；正文右端与设置键右沿取较大值）。
  const left = Math.min(base.x, Math.max(L.lang.x + L.lang.w, setRight + 2));
  return { x: left, y: base.y, w: S.W - left * 2, h: bottom - base.y };
}
/** 当前帧星动栏矩形（虚拟画布坐标）：供 fleet.js 的滚轮/触控覆盖层读取。 */
function starBarRectNowWeb() {
  const base = L.notifBase || L.notif;
  if (!base) return { x: 0, y: 0, w: 0, h: 0 };
  if (S.preview || !S.fx || !S.fx.star) return { x: base.x, y: base.y, w: base.w, h: base.h };
  const st = S.fx.star.state;
  const active = !['idle', 'maker', 'player', 'preview'].includes(st);
  const e = fxOutCubic(clamp01(S.fx.star.grow || 0));
  if (!active && e <= 0.001) return { x: base.x, y: base.y, w: base.w, h: base.h };
  const ex = starActiveRectWeb();
  return { x: base.x + (ex.x - base.x) * e, y: base.y, w: base.w + (ex.w - base.w) * e, h: base.h + (ex.h - base.h) * e };
}
const calibTweenWeb = { from: 0, to: 0, value: 0, at: 0, dur: 260, init: false };
function drawCalibrationWeb(r, ratio, destination, t, pal) {
  // 17.0.6：量子校准态与 Android SB_CALIB（r21 极光版）1:1 对齐：
  // 进度补间 260ms、极光光幕 + 光带（带真实辉光）+ 微光尘埃、底部双向进度线、中心暗角、
  // 「校准中」双层标题（白底阴影 + 淡绿主体）、底部居中目的地、顶部左右「量子校准 · QUANTUM CALIBRATION」与百分比。
  const l = r.x, tp = r.y, w = r.w, h = r.h, right = r.x + w, b = r.y + h;
  const cxm = r.x + w / 2, cym = r.y + h / 2;
  const tw = calibTweenWeb;
  const calm = clamp01(Number(ratio) || 0);
  if (!tw.init) { tw.from = tw.to = tw.value = calm; tw.at = 0; tw.init = true; }
  if (calm !== tw.to) { tw.from = tw.value; tw.to = calm; tw.at = t; tw.dur = 260; }
  let sample = tw.value;
  if (tw.at > 0) {
    const p = clamp01((t - tw.at) / tw.dur);
    sample = tw.from + (tw.to - tw.from) * fxSmooth(p);
    if (p >= 1) tw.at = 0;
  }
  tw.value = sample;
  const prog = Math.max(clamp01(sample), calm), pe = prog;
  const paleGreen = lighten(pal.lime, 0.16);
  const breath = 0.5 + 0.5 * fxWave(t, 1400, 0);
  const label = T('校准中');
  let lfs = Math.min(40, h * 0.46);
  lfs = Math.min(lfs, fitSizeWeb(label, lfs, 18, true, true, w - 90));
  let dest = '';
  if (destination) {
    const lk = locLookupWeb(String(destination));
    dest = String((lk && (lk.zh || lk.en)) || destination).trim();
  }

  ctx.save();
  ctx.beginPath(); ctx.rect(l, tp, w, h); ctx.clip();
  ctx.fillStyle = argb(pal.bg, 246 / 255);
  ctx.fillRect(l, tp, w, h);
  try {
    const _abg = ctx.createLinearGradient(0, tp, 0, b);
    _abg.addColorStop(0, '#04131C'); _abg.addColorStop(0.5, '#071A2A'); _abg.addColorStop(1, '#040F18');
    ctx.fillStyle = _abg; ctx.fillRect(l, tp, w, h);
  } catch (_) { ctx.fillStyle = argb(pal.bg, 248 / 255); ctx.fillRect(l, tp, w, h); }
  ctx.save(); ctx.globalCompositeOperation = 'lighter';
  const acols = [0x62FFD4, 0x58E8FF, 0x7C8CFF, 0xC18BFF, 0x5CFFD8, 0x8AF2FF];
  // 1) 大幅极光光幕（垂直渐变 + 水平波动，随进度变亮）
  for (let k = 0; k < 6; k++) {
    const col = acols[k], baseY = tp + h * (0.34 + 0.085 * k) + Math.sin(t / 2600 + k * 1.27) * h * 0.07;
    const amp = h * (0.13 + 0.035 * (k % 3)), freq = (2.4 + k * 0.55) / Math.max(1, w), sp = t / (1700 + k * 230);
    ctx.beginPath();
    let first = true;
    for (let x = l; x <= right + 10; x += 12) { const y = baseY + Math.sin(x * freq + sp + k) * amp * 0.42 - h * 0.24; if (first) { ctx.moveTo(x, y); first = false; } else ctx.lineTo(x, y); }
    for (let x = right + 10; x >= l; x -= 12) { const y = baseY + Math.sin(x * freq * 1.13 + sp + k + 1.3) * amp * 0.62 + h * 0.25; ctx.lineTo(x, y); }
    ctx.closePath();
    try {
      const g = ctx.createLinearGradient(0, tp, 0, b);
      g.addColorStop(0, argb(col, 0));
      g.addColorStop(0.28, argb(col, (7 + 5 * breath) / 255));
      g.addColorStop(0.50, argb(lighten(col, 0.35), (15 + 11 * pe + 6 * breath) / 255));
      g.addColorStop(0.76, argb(col, (7 + 5 * pe) / 255));
      g.addColorStop(1, argb(col, 0));
      ctx.fillStyle = g; ctx.fill();
    } catch (_) {}
  }
  // 2) 柔和流动的极光光带（宽幅辉光 + 细亮芯）
  for (let k = 0; k < 5; k++) {
    const col = acols[(k + 1) % acols.length], by = tp + h * (0.30 + 0.12 * k), amp = h * (0.10 + 0.03 * k), fr = (1.7 + k * 0.35) / Math.max(1, w), sd = t / (2400 + k * 300) + k * 1.4;
    for (let pass = 0; pass < 2; pass++) {
      ctx.beginPath();
      let first = true;
      for (let x = l - 20; x <= right + 20; x += 14) {
        const y = by + Math.sin(x * fr + sd) * amp + Math.sin(x * fr * 2.1 - sd * 0.7) * amp * 0.28;
        if (first) { ctx.moveTo(x, y); first = false; } else ctx.lineTo(x, y);
      }
      ctx.lineCap = 'round';
      if (pass === 0) {
        ctx.strokeStyle = argb(col, (10 + 8 * pe) / 255); ctx.lineWidth = h * (0.16 + 0.05 * k);
        try { ctx.shadowColor = argb(col, 140 / 255); ctx.shadowBlur = 26; } catch (_) {}
      } else {
        ctx.strokeStyle = argb(lighten(col, 0.5), (34 + 28 * pe) / 255); ctx.lineWidth = Math.max(1.5, h * 0.022);
        try { ctx.shadowColor = 'rgba(0,0,0,0)'; ctx.shadowBlur = 0; } catch (_) {}
      }
      ctx.stroke();
      try { ctx.shadowColor = 'rgba(0,0,0,0)'; ctx.shadowBlur = 0; } catch (_) {}
    }
  }
  // 3) 横向缓缓扫过的微光星尘
  for (let k = 0; k < 12; k++) {
    const yy = tp + 10 + (k * 41) % Math.max(20, h - 20), ph = fxFrac(t / (3600 + k * 310) + k * 0.173), xx = l - 100 + (w + 200) * ph;
    try {
      const g = ctx.createLinearGradient(xx - 60, 0, xx + 60, 0), cc = acols[k % acols.length];
      g.addColorStop(0, argb(cc, 0));
      g.addColorStop(0.5, argb(lighten(cc, 0.5), (30 + 20 * breath) / 255));
      g.addColorStop(1, argb(cc, 0));
      ctx.fillStyle = g; ctx.fillRect(xx - 60, yy, 120, 1.5 + h * 0.008);
    } catch (_) {}
  }
  ctx.restore();
  // 底部极光进度线（自两端向中间填充）
  const pbx = l + 34, pby = b - 18, pbw = w - 68, pbh = 7, pbr = 3.5;
  rr(pbx, pby, pbw, pbh, pbr, argb(pal.bg, 185 / 255), argb(0x7FE8FF, 76 / 255), 1);
  const half = Math.max(0, pbw * clamp01(pe) * 0.5);
  if (half > 0.5) {
    const pcol = argb(mixColor(0x66FFD0, 0x9AD8FF, 0.45), 240 / 255);
    rr(pbx, pby, half, pbh, pbr, pcol);
    rr(pbx + pbw - half, pby, half, pbh, pbr, pcol);
  }
  // 中心暗角：保证「校准中」文字对比度
  try {
    const cgp = ctx.createRadialGradient(cxm, cym, 0, cxm, cym, Math.min(w * 0.40, 230));
    cgp.addColorStop(0, '#A8030E16'); cgp.addColorStop(0.6, '#52030E16'); cgp.addColorStop(1, '#00030E16');
    ctx.fillStyle = cgp; ctx.fillRect(l, tp, w, h);
  } catch (_) {}
  // 中心大标题（第一层：白底 + 青色辉光）
  ctx.save();
  try { ctx.shadowColor = argb(0x78F0FF, 115 / 255); ctx.shadowBlur = 18 + 6 * breath; } catch (_) {}
  txt(label, cxm, cym + lfs * 0.30, lfs, argb(0xF2FFFB, 250 / 255), 'center', true, false, 'alphabetic');
  ctx.restore();
  if (dest) txt('→ ' + dest, cxm, b - 26, Math.min(12, h * 0.15), argb(pal.dim, 230 / 255), 'center', true, true, 'alphabetic');
  ctx.restore();
  // 顶部左右标签 + 第二层淡绿标题
  const headCol = argb(mixColor(paleGreen, pal.cream, 0.25), 230 / 255);
  txt('量子校准  ·  QUANTUM CALIBRATION', l + 24, tp + h * 0.27, 11, headCol, 'left', true, true, 'alphabetic');
  txt(Math.round(clamp01(prog) * 100) + '%', right - 24, tp + h * 0.27, 11, headCol, 'right', true, true, 'alphabetic');
  const la = 250 * (0.82 + 0.18 * breath) / 255;
  txt(label, cxm, cym + lfs * 0.32, lfs, argb(paleGreen, la), 'center', true, true, 'alphabetic');
}
/** Android fitSize: minSize is only the preferred floor — keep shrinking (down to MIN_FONT) so the
 *  full string always fits maxW and can never run into the centre mark or the opposite side. */
function fitSizeWeb(str, size, minSize, bold, cond, maxW) {
  // 17.0.6：与 Android fitSize() 对齐（12 次迭代、floor=min(minSize,6.5)、超宽再兜底缩放）。
  // 注意：此处不调用 T()，星动栏 / 开场里的英文品牌与地址必须保持原文。
  const s = String(str);
  let sz = size, w = measureT(s, sz, bold, cond);
  const floor = Math.min(minSize, 6.5);
  for (let i = 0; i < 12 && w > maxW && sz > floor && w > 0; i++) {
    sz = Math.max(floor, sz * maxW / w * 0.985);
    w = measureT(s, sz, bold, cond);
  }
  if (w > maxW && w > 0) sz = Math.max(5, sz * maxW / w * 0.985);
  return sz;
}
/** Baseline that centres the actual ink box of `text` on `cy` (Android inkCenteredBaseline).
 *  Used for the star bar's big place / ship id so the line is symmetric above and below. */
function starDistanceWeb(m) {
  // 与 Android CockpitView.squadDistance() 一致：m / km / Mm / Gm。
  const v = Number(m);
  if (!Number.isFinite(v) || v < 0) return '—';
  if (v >= 1e9) return (v / 1e9).toFixed(2) + ' Gm';
  if (v >= 1e6) return (v / 1e6).toFixed(1) + ' Mm';
  if (v >= 1e3) return Math.round(v / 1000) + ' km';
  return Math.round(v) + ' m';
}
function inkBaselineWeb(text, size, cy, bold = true, cond = false) {
  try {
    ctx.save();
    ctx.font = font(size, bold !== false, !!cond);
    ctx.textBaseline = 'alphabetic';
    const tm = ctx.measureText(String(text));
    const asc = tm && tm.actualBoundingBoxAscent, desc = tm && tm.actualBoundingBoxDescent;
    ctx.restore();
    if (isFinite(asc) && isFinite(desc) && (asc + desc) > 0) return cy + (asc - desc) / 2;
  } catch (_) {}
  return cy + size * 0.36;
}
/** Right-hand value of the vehicle star bar: vehicle / pilot ID, never the full ship name.
 *  "001 - RSI 极光 Mk II" → "001"; else playerName; else the last segment of shipClass. */
function vehicleStarIdWeb(s) {
  if (!s) return '载具未知';
  const name = s.shipName ? String(s.shipName).replace(/\n/g, ' ').trim() : '';
  const sep = name.indexOf(' - ');
  if (sep > 0) {
    const id = name.slice(0, sep).trim();
    if (id) return id;
  }
  const pilot = s.playerName ? String(s.playerName).trim() : '';
  if (pilot) return pilot;
  const cls = s.shipClass ? String(s.shipClass).trim() : '';
  if (cls) {
    const cut = cls.lastIndexOf('_');
    if (cut >= 0 && cut + 1 < cls.length) {
      const tail = cls.slice(cut + 1).trim();
      if (tail) return tail;
    }
    return cls;
  }
  return '载具未知';
}
function drawStarContentWeb(state, alpha, dy, key, bp, accent, hot, pal, t) {
  if (alpha <= 0.004) return;
  const r = L.notif, h = r.h, w = r.w, F = S.fx.star;
  const s = S.preview ? (S._demo || (S._demo = demoSnapshot())) : S.snap;
  const br = fxWave(t, 2400, 0);
  ctx.save(); ctx.globalAlpha *= alpha; ctx.translate(0, dy);
  // 17.0.6：默认常规态（idle / maker / player）统一为「左：飞船制造商英文名；右：当前位置（中英轮换）；中心 STARBOX」。
  // 有载具 / 玩家两种模式都用 maker + address；无载具时用当前主题品牌英文名作 maker，地址未知用 位置未知 / LOCATION UNKNOWN。
  // 不再显示大号 playerName / 船名 ID；量子 / 校准 / 资金 / 合约 / 降落 / 加力 / 告警等激活态保持原有内容与动效。
  if (state === 'idle' || state === 'maker' || state === 'player') {
    // 17.0.6：默认态与 Android drawStarDefaultContent() 1:1 对齐（布局、字号、颜色、时序、基线全部取自 APK）。
    const hasVeh = !!(s && (s.hasVehicle || s.seatOnly));
    let makerEn = '';
    if (hasVeh) {
      const bk = detectBrand(s.shipMaker, s.shipClass);
      makerEn = String((BRAND_MAP[bk] || BRAND_MAP.RSI).en || bk);
    } else {
      const brand = splashBrandWeb(pal);
      makerEn = String((brand && brand.en) || 'ROBERTS SPACE INDUSTRIES');
    }
    makerEn = makerEn.trim().toUpperCase();
    const locInfo = locDisplayWeb(s);
    let locCn = String(locInfo.cn || '').trim(), locEn = String(locInfo.en || '').trim();
    if (!locCn && !locEn) { locCn = '位置未知'; locEn = 'LOCATION UNKNOWN'; }
    if (locCn === '位置未知' && !locEn) locEn = 'LOCATION UNKNOWN';
    if (!locCn) locCn = locEn;
    if (!locEn) locEn = /[\u3400-\u9fff\uf900-\ufaff]/.test(locCn) ? '' : locCn;
    const both = !!(locCn && locEn && locCn.toLowerCase() !== locEn.toLowerCase());
    const cx = r.x + w / 2, cy = r.y + h / 2;
    const cfs = Math.min(19, Math.max(12, w * 0.022));
    const markHalf = measureT('STARBOX', cfs, true, true) / 2 + 8;
    const centerKeep = Math.max(markHalf + 14, Math.min(66, w * 0.085));
    const ox = r.x + 30, rxo = r.x + w - 30;
    const sideMax = Math.max(118, cx - centerKeep - ox);
    const rightMax = Math.max(110, rxo - (cx + centerKeep));
    const ellipsize = (text, size, maxW) => {
      if (!text || measureT(text, size, true, true) <= maxW) return text || '';
      let lo = 0, hi = text.length;
      while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (measureT(text.slice(0, mid) + '…', size, true, true) <= maxW) lo = mid; else hi = mid - 1; }
      return text.slice(0, Math.max(1, lo)).trim() + '…';
    };
    const uy = r.y + h - 13, cyc = fxFrac(t / 3300);
    rr(r.x + 12, r.y + 18, 6, h - 36, 3, argb(accent, (150 + 70 * br) / 255));
    // 左侧：飞船制造商英文名
    txt('飞船制造商  ·  MANUFACTURER', ox, r.y + 23, 10.5, argb(pal.dim, 225 / 255), 'left', true, true, 'alphabetic');
    const lfs = fitSizeWeb(makerEn, 38, 15, true, true, sideMax);
    const lText = ellipsize(makerEn, lfs, sideMax), lby = inkBaselineWeb(lText, lfs, cy, true, true);
    const ltw = Math.min(sideMax, measureT(lText, lfs, true, true));
    txt(lText, ox, lby, lfs, argb(mixColor(pal.cream, accent, 0.22), 246 / 255), 'left', true, true, 'alphabetic');
    rr(ox, uy - 1, ltw * (0.72 + 0.28 * br), 2, 1, argb(accent, 150 / 255));
    circle(ox + ltw * fxFrac(t / 2600), uy, 2.6, argb(hot, 240 / 255));
    if (cyc > 0.18 && cyc < 0.50 && ltw > 1) {
      const sw = fxSmooth(clamp01((cyc - 0.18) / 0.32)), bandW = Math.max(50, ltw * 0.16);
      const bx = ox - bandW + (ltw + bandW * 2) * sw;
      const cl = Math.max(ox, bx - bandW / 2), cr = Math.min(ox + ltw, bx + bandW / 2);
      if (cr > cl) {
        ctx.save(); ctx.beginPath(); ctx.rect(cl, lby - lfs * 0.95, cr - cl, lfs * 1.25); ctx.clip();
        txt(lText, ox, lby, lfs, argb(lighten(pal.cream, 0.7), 234 / 255), 'left', true, true, 'alphabetic');
        ctx.restore();
      }
    }
    // 右侧：当前位置（中/英每 4s 轮换，420ms 先淡出再淡入；Android 绝对时钟时序）
    txt('当前位置  ·  CURRENT LOCATION', rxo, r.y + 23, 10.5, argb(pal.dim, 225 / 255), 'right', true, true, 'alphabetic');
    const SLOT = 4000, FADE = 420;
    let cur = locCn, prev = '', psz = 0, curA = 1, prevA = 0;
    if (both) {
      const cnNow = fxFrac(t / (2 * SLOT)) < 0.5;
      const within = ((t % SLOT) + SLOT) % SLOT;
      const u = within < FADE ? within / FADE : 1;
      if (u < .5) { prevA = fxSmooth(1 - u * 2); curA = 0; }
      else if (u < 1) { prevA = 0; curA = fxSmooth((u - .5) * 2); }
      else { prevA = 0; curA = 1; }
      cur = cnNow ? locCn : locEn; prev = cnNow ? locEn : locCn;
      psz = fitSizeWeb(prev, 38, 15, true, true, rightMax);
      prev = ellipsize(prev, psz, rightMax);
    } else {
      cur = locCn || locEn || '';
    }
    const rfs = fitSizeWeb(cur, 38, 15, true, true, rightMax);
    cur = ellipsize(cur, rfs, rightMax);
    const cw = Math.min(rightMax, measureT(cur, rfs, true, true));
    const pw = both ? Math.min(rightMax, measureT(prev, psz, true, true)) : cw;
    const rby = inkBaselineWeb(cur, rfs, cy, true, true);
    if (both && prevA > 0.001) {
      const pby = inkBaselineWeb(prev, psz, cy, true, true);
      txt(prev, rxo, pby, psz, argb(pal.cream, 246 / 255 * prevA), 'right', true, true, 'alphabetic');
    }
    if (curA > 0.001) txt(cur, rxo, rby, rfs, argb(pal.cream, 246 / 255 * curA), 'right', true, true, 'alphabetic');
    const rtw = pw + (cw - pw) * curA;
    rr(rxo - rtw * (0.72 + 0.28 * br), uy - 1, rtw * (0.72 + 0.28 * br), 2, 1, argb(accent, 150 / 255));
    circle(rxo - rtw * fxFrac(t / 2600), uy, 2.6, argb(hot, 240 / 255));
    if (curA > 0.001 && cyc > 0.18 && cyc < 0.50 && cw > 1) {
      const sw = fxSmooth(clamp01((cyc - 0.18) / 0.32)), bandW = Math.max(50, cw * 0.16);
      const bx = rxo + bandW - (cw + bandW * 2) * sw;
      const cl = Math.max(rxo - cw, bx - bandW / 2), cr = Math.min(rxo, bx + bandW / 2);
      if (cr > cl) {
        ctx.save(); ctx.beginPath(); ctx.rect(cl, rby - rfs * 0.95, cr - cl, rfs * 1.25); ctx.clip();
        txt(cur, rxo, rby, rfs, argb(lighten(pal.cream, 0.7), 234 / 255), 'right', true, true, 'alphabetic');
        ctx.restore();
      }
    }
    // 中心：小号呼吸 STARBOX 标记（上下细线 + 圆点）
    const br2 = 0.5 + 0.5 * fxWave(t, 2600, 0);
    txt('STARBOX', cx, cy + 4, cfs, argb(mixColor(accent, pal.dim, 0.45), (72 + 78 * br2) / 255), 'center', true, true, 'alphabetic');
    const hw2 = Math.max(22, markHalf + 4 * br2);
    line(cx - hw2, r.y + 22, cx + hw2, r.y + 22, argb(accent, (34 + 40 * br2) / 255), 1.2);
    line(cx - hw2, r.y + h - 18, cx + hw2, r.y + h - 18, argb(accent, (34 + 40 * br2) / 255), 1.2);
    circle(cx, r.y + 22, 1.8 + 1.0 * br2, argb(accent, (90 + 90 * br2) / 255));
    // 供自动化 / 诊断读取的当前默认态文本（不参与渲染决策）
    F.locMake = makerEn; F.locCn = locCn; F.locEn = locEn;
    F.locLang = both ? ((fxFrac(t / (2 * SLOT)) < 0.5) ? 'cn' : 'en') : (locCn ? 'cn' : 'en');
  } else if (state === 'quantum') {
    const dest = s && s.qDest && String(s.qDest).trim() ? String(s.qDest).trim() : '跃迁中';
    let progRaw;
    if (F.qTotal > 0.05 && s && s.hasEta) progRaw = clamp01(1 - s.eta / F.qTotal);
    else progRaw = clamp01((t - F.qAt) / 30000) * 0.9;
    // 17.0.6-Alpha1261227_7：始终从最左端起点 0 向终点前进；按剩余时间/总时间实时计算位置，不再从满格回落。
    const prog = progRaw;
    F.prog = prog;
    // 紧凑排版：标题贴近上沿，目的地与右侧 ETA 各自留出固定栏宽；目的地过长先缩字号再省略，
    // 绝不压到标题或 ETA；下沿进度条整体下移并与目的地保留明显间距，小屏也不会互相重叠。
    // r20：跃迁期间整条星动栏叠加蓝色流光波动视效
    ctx.save(); ctx.beginPath(); bevelPath(r.x + 2, r.y + 2, w - 4, h - 4, 14); ctx.clip(); ctx.globalCompositeOperation = 'lighter';
    for (let wi = 0; wi < 4; wi++) {
      const yy = r.y + h * (0.24 + wi * 0.17), amp = h * (0.045 + 0.015 * wi), ph0 = t / (760 + wi * 130) + wi * 1.7;
      for (let pass = 0; pass < 2; pass++) {
        ctx.beginPath();
        for (let sx = r.x; sx <= r.x + w; sx += 9) {
          const sy = yy + Math.sin(sx / (w * 0.16) + ph0) * amp + Math.sin(sx / (w * 0.07) - ph0 * 1.4) * amp * 0.4;
          if (sx === r.x) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy);
        }
        // 17.0.6：与 Android 一致 —— 0x469CFF / 0x96D6FF 两层流光，alpha 0.16+0.08w / 0.10+0.07w，不加阴影模糊。
        ctx.strokeStyle = pass === 0 ? 'rgba(70,156,255,' + (0.16 + 0.08 * fxWave(t, 1900 + wi * 240, wi)).toFixed(3) + ')' : 'rgba(150,214,255,' + (0.10 + 0.07 * fxWave(t, 1300 + wi * 200, wi * 0.7)).toFixed(3) + ')';
        ctx.lineWidth = pass === 0 ? 8 + wi * 2 : 2.1; ctx.lineCap = 'round';
        ctx.stroke();
      }
    }
    for (let k = 0; k < 10; k++) {
      const yy = r.y + 12 + (k * 37) % (h - 24), sp = 0.55 + (k % 4) * 0.24, ph = fxFrac(t / (1700 + k * 170) + k * 0.137), xx = r.x - 120 + (w + 240) * ph;
      try { const bg = ctx.createLinearGradient(xx - 80, 0, xx + 100, 0); bg.addColorStop(0, 'rgba(90,170,255,0)'); bg.addColorStop(0.55, 'rgba(130,200,255,0.24)'); bg.addColorStop(1, 'rgba(90,170,255,0)'); ctx.fillStyle = bg; ctx.fillRect(xx - 80, yy - 1.5, 180, 3); } catch (_) {}
    }
    ctx.restore();
    const topY = r.y + Math.max(17, h * 0.20);
    const titleSize = Math.max(9.5, Math.min(11.5, h * 0.115));
    const destY = r.y + h * 0.60;
    const destSize = Math.max(18, Math.min(27, h * 0.29));
    const etaReserve = Math.max(92, Math.min(132, w * 0.15));
    const destMaxW = Math.max(96, w - 26 - 24 - etaReserve - 14);
    txt('量子跃迁  ·  QUANTUM JUMP', r.x + 26, topY, titleSize, argb(pal.dim, 230 / 255), 'left', true, true, 'alphabetic');
    {
      const ds = '→ ' + dest;
      const dfs = Math.min(destSize, fitSizeWeb(ds, destSize, 12.5, true, true, destMaxW));
      let dsFit = ds;
      if (measureT(ds, dfs, true, true) > destMaxW) {
        let lo = 0, hi = ds.length;
        while (lo < hi) { const mid = Math.ceil((lo + hi) / 2); if (measureT(ds.slice(0, mid) + '…', dfs, true, true) <= destMaxW) lo = mid; else hi = mid - 1; }
        dsFit = ds.slice(0, Math.max(1, lo)).trim() + '…';
      }
      txt(dsFit, r.x + 26, destY, dfs, argb(pal.cream, 246 / 255), 'left', true, true, 'alphabetic');
    }
    txt('预计到达  ETA', r.x + w - 24, topY, titleSize, argb(pal.dim, 230 / 255), 'right', true, true, 'alphabetic');
    txt(s && s.hasEta ? starEtaWeb(s.eta) : '--:--', r.x + w - 24, r.y + h * 0.58, Math.max(20, Math.min(26, h * 0.26)), argb(mixColor(accent, pal.cream, 0.25), 248 / 255), 'right', true, true, 'alphabetic');
    const bx0 = r.x + 26, bx1 = r.x + w - 26, bw = bx1 - bx0, ph = Math.max(5, Math.min(7, h * 0.07)), pby = r.y + h - 23;
    rr(bx0, pby, bw, ph, 3.5, argb(pal.bg, 232 / 255), argb(pal.line2, 190 / 255), 1.2);
    const hx = bx0 + bw * prog;
    if (hx > bx0 + 1) {
      rr(bx0, pby, hx - bx0, ph, 3.5, argb(mixColor(accent, pal.cream, 0.20), 240 / 255));
      rr(Math.max(bx0, hx - 26), pby, hx - Math.max(bx0, hx - 26), ph, 3.5, argb(lighten(accent, 0.55), 232 / 255));
    }
    const sw = fxFrac(t / 1600), sx0 = bx0 + sw * bw;
    for (let k = 0; k < 5; k++) {
      const xx = sx0 + k * 3;
      if (xx > bx0 && xx < hx) line(xx, pby - 2, xx, pby + ph + 2, argb(pal.cream, (92 - k * 16) / 255), 1.6);
    }
    circle(bx0, pby + ph / 2, 4.2, argb(pal.dim, 240 / 255));
    const ep = 0.5 + 0.5 * fxWave(t, 1200, 0);
    circle(bx1, pby + ph / 2, 4 + 3.2 * ep, null, argb(accent, (165 - 120 * ep) / 255), 1.6);
    circle(bx1, pby + ph / 2, 3.6, argb(accent, 250 / 255));
    circle(hx, pby + ph / 2, 6.2, argb(pal.bg, 1));
    circle(hx, pby + ph / 2, 4.9, null, argb(pal.cream, 250 / 255), 2);
    {
      // 17.0.6：与 Android 一致 —— 有剩余距离时左侧显示「剩余 xx」，否则显示「起点」。
      let leftFoot = '起点';
      const rem = s && s.qRemaining != null && Number.isFinite(Number(s.qRemaining)) ? Number(s.qRemaining) : NaN;
      if (Number.isFinite(rem) && rem >= 0) leftFoot = T('剩余') + ' ' + starDistanceWeb(rem);
      txt(leftFoot, bx0, r.y + h - 7, 9.5, argb(pal.dim, 215 / 255), 'left', true, true, 'alphabetic');
    }
    txt('终点', bx1, r.y + h - 7, 9.5, argb(pal.dim, 215 / 255), 'right', true, true, 'alphabetic');
  } else if (state==='calib') {
    F.calibProg=clamp01(Number(s?.calibRatio)||0);
    drawCalibrationWeb(r,F.calibProg,s?.qDest,t,pal);
  } else if (state === 'uec') {
    // 17.0.6-Alpha1261227_7-r17：玩家资金变化 —— 金色大字变化数额（老虎机滚动入场）3s → 变为当前金额 2s → 恢复默认
    const age = Math.max(0, t - (F.uecAt || 0));
    const PH_A = 3000, PH_B = 2000, TOTAL = PH_A + PH_B;
    const cxm = r.x + r.w / 2, cym = r.y + h / 2;
    const d = Math.round(Number(F.uecDelta) || 0);
    const deltaStr = (d >= 0 ? '+' : '-') + fmtUecWeb(Math.abs(d));
    const curStr = fmtUecWeb(F.uecCur);
    const showCur = age >= PH_A;
    const str = showCur ? curStr : deltaStr;
    const fs = Math.min(46, h * 0.50);
    const cw = Math.max(measureT('0', fs, true, true), fs * 0.60);
    const widths = [];
    let tw = 0;
    for (const ch of str) { const wch = (ch >= '0' && ch <= '9') ? cw : measureT(ch, fs, true, true) * 1.02; widths.push(wch); tw += wch; }
    const fadeA = 1 - fxSmooth(clamp01((age - (TOTAL - 320)) / 320));
    const enterA = fxSmooth(clamp01(age / 200));
    // 17.0.6：与 Android SB_UEC 一致 —— 无背景扫光；全部字符用 alphabetic 基线 + 窄体粗字。
    const goldHot = mixColor(pal.hot, 0xFFFFFFFF, 0.62);
    ctx.save();
    ctx.globalAlpha *= fadeA * enterA;
    let px = cxm - tw / 2;
    let kDigit = 0;
    const curFlash = showCur ? 1 - clamp01((age - PH_A) / 260) : 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i], wch = widths[i], chx = px + wch / 2;
      if (ch >= '0' && ch <= '9') {
        const k = kDigit++;
        const settleAt = 210 + k * 105;
        if (!showCur && age < settleAt) {
          // 老虎机快速滚动：随机数字上下滑动
          const sp = t / 38 + k * 2.7;
          const dd = String(Math.floor(sp) % 10);
          const fr = sp - Math.floor(sp);
          const yo = (fr - 0.5) * fs * 0.60;
          txt(dd, chx, cym + 2 + yo, fs, argb(mixColor(pal.hot, pal.cream, 0.32), 204 / 255), 'center', true, true, 'alphabetic');
        } else {
          const since = showCur ? (age - PH_A) : (age - settleAt);
          const settleFlash = clamp01(1 - since / 220);
          const col = mixColor(mixColor(goldHot, 0xFFFFFFFF, settleFlash * 0.65), 0xFFFFFFFF, curFlash * 0.5);
          const rise = showCur ? 0 : (1 - fxOutCubic(clamp01(since / 190))) * fs * 0.16;
          txt(ch, chx, cym + 2 + rise, fs, argb(col, 250 / 255), 'center', true, true, 'alphabetic');
        }
      } else {
        if (showCur || age >= 140) txt(ch, chx, cym + 2, fs, argb(goldHot, 250 / 255), 'center', true, true, 'alphabetic');
      }
      px += wch;
    }
    txt(showCur ? 'UEC  ·  ' + T('当前余额') : 'UEC  ·  ' + T('资金变动'), cxm, r.y + h - 11, 10.5,
      argb(mixColor(pal.hot, pal.cream, 0.30), 235 / 255), 'center', true, true, 'alphabetic');
    ctx.restore();
  } else if (state === 'contract') {
    // 17.0.6-Alpha1261227_7-r17：三阶段 —— ① 已追踪合约 ② 有目的地：合约目的地；无目的地：整条显示合约名称（按长短单行/多行）
    // ③ 「一路顺风」作为最后动效；全部文字超长时自动缩字号/换行
    const age = Math.max(0, t - (F.contractAt || 0));
    const outA = 1 - fxSmooth(clamp01((age - 6900) / 360));
    const cxm = r.x + r.w / 2, cym = r.y + h / 2;
    const lime = lighten(pal.lime, 0.16);
    const br = 0.5 + 0.5 * fxWave(t, 1300, 0);
    // 阶段一：中心大字
    const a1 = fxSmooth(clamp01(age / 360)) * (1 - fxSmooth(clamp01((age - 1020) / 360)));
    if (a1 > 0.004) {
      const fs1 = Math.min(40, h * 0.45);
      const rise = (1 - fxSmooth(clamp01(age / 420))) * 10;
      ctx.save(); ctx.globalAlpha *= a1;
      txt(T('已追踪合约'), cxm, cym + fs1 * 0.33 - rise, fs1, argb(lime, 1), 'center', true, true, 'alphabetic');
      txt('CONTRACT TRACKED', cxm, r.y + h - 12, 10.5, argb(mixColor(pal.lime, pal.dim, 0.30), 230 / 255), 'center', true, true, 'alphabetic');
      line(cxm - Math.min(120, w * 0.18), r.y + 18, cxm + Math.min(120, w * 0.18), r.y + 18, argb(pal.lime, 0.30 + 0.35 * br), 1.5);
      ctx.restore();
    }
    // 阶段二：合约目的地 / 任务名（1180ms ~ 4500ms）
    const a2 = fxSmooth(clamp01((age - 1180) / 480)) * (1 - fxSmooth(clamp01((age - 4450) / 420))) * outA;
    if (a2 > 0.004) {
      const destRaw = formatContractDestWeb(F.contractDest || '');
      const hasDest = !!destRaw;
      const titleRaw = String(F.contractTitle || '').trim();
      const slide = (1 - fxOutCubic(clamp01((age - 1180) / 520))) * 12;
      ctx.save(); ctx.globalAlpha *= a2;
      line(cxm - Math.min(90, w * 0.14), r.y + 16, cxm + Math.min(90, w * 0.14), r.y + 16, argb(pal.lime, 0.28 + 0.30 * br), 1.4);
      if (hasDest) {
        const prefix = T('合约目的地：');
        const maxW = Math.max(120, w - 72);
        let fs2 = Math.min(34, h * 0.38);
        fs2 = fitSizeWeb(prefix + destRaw, fs2, 14, true, true, maxW);
        const tw = measureT(prefix + destRaw, fs2, true, true);
        const x0 = cxm - tw / 2;
        txt('已追踪合约  ·  TRACKED', cxm, r.y + h * 0.25, Math.min(11.5, h * 0.145), argb(pal.mint, 224 / 255), 'center', true, true, 'alphabetic');
        txt(prefix, x0, cym + fs2 * 0.34 + slide, fs2, argb(pal.cream, 242 / 255), 'left', true, true, 'alphabetic');
        txt(destRaw, x0 + measureT(prefix, fs2, true, true), cym + fs2 * 0.34 + slide, fs2, argb(lime, 1), 'left', true, true, 'alphabetic');
        txt('CONTRACT DESTINATION', cxm, r.y + h - 11, 10.5, argb(mixColor(pal.lime, pal.dim, 0.32), 224 / 255), 'center', true, true, 'alphabetic');
      } else {
        // 无目的地信息：整条星动栏显示任务名，根据任务名长短决定单行或两行
        const name = titleRaw || T('已追踪合约');
        const maxW = Math.max(120, w - 56);
        let fs2 = Math.min(34, h * 0.42);
        const oneLine = measureT(name, fs2, true, true) <= maxW;
        if (oneLine) {
          while (fs2 > 14 && measureT(name, fs2, true, true) > maxW) fs2 -= 0.8;
          txt(name, cxm, cym + fs2 * 0.34 + slide, fs2, argb(lime, 1), 'center', true, true, 'alphabetic');
        } else {
          // 拆成尽量均衡的两行
          let cut = Math.ceil(name.length / 2);
          for (let k = 0; k < name.length; k++) {
            const a = name.slice(0, k + 1), b2 = name.slice(k + 1);
            if (!b2) break;
            if (Math.max(measureT(a, fs2, true, true), measureT(b2, fs2, true, true)) <= maxW) { cut = k + 1; break; }
          }
          const l1 = name.slice(0, cut), l2 = name.slice(cut);
          fs2 = Math.min(24, h * 0.30);
          while (fs2 > 11 && (measureT(l1, fs2, true, true) > maxW || measureT(l2, fs2, true, true) > maxW)) fs2 -= 0.6;
          txt(l1, cxm, cym - fs2 * 0.28 + slide, fs2, argb(lime, 1), 'center', true, true, 'alphabetic');
          txt(l2, cxm, cym + fs2 * 0.86 + slide, fs2, argb(lime, 1), 'center', true, true, 'alphabetic');
        }
        txt('CONTRACT NAME  ·  TRACKED', cxm, r.y + h - 11, 10.5, argb(mixColor(pal.lime, pal.dim, 0.32), 224 / 255), 'center', true, true, 'alphabetic');
      }
      ctx.restore();
    }
    // 阶段三：一路顺风（接在目的地/任务名动效之后，作为接取合约状态的最后动效）
    const a3 = fxSmooth(clamp01((age - 4650) / 360)) * (1 - fxSmooth(clamp01((age - 6900) / 320)));
    if (a3 > 0.004) {
      const fs3 = Math.min(40, h * 0.46);
      const fly = (1 - fxOutCubic(clamp01((age - 4650) / 520))) * 26;
      const flyA = fxOutCubic(clamp01((age - 4650) / 520));
      ctx.save(); ctx.globalAlpha *= a3;
      line(cxm - Math.min(110, w * 0.17), r.y + 17, cxm + Math.min(110, w * 0.17), r.y + 17, argb(pal.lime, 0.28 + 0.32 * br), 1.5);
      txt('已追踪合约  ·  TRACKED', cxm, r.y + h * 0.25, Math.min(11.5, h * 0.145), argb(pal.mint, 224 / 255), 'center', true, true, 'alphabetic');
      txt(T('一路顺风'), cxm + fly, cym + fs3 * 0.33, fs3, argb(lime, 0.98 * flyA + 0.02), 'center', true, true, 'alphabetic');
      txt('FAIR WINDS  ·  FLY SAFE', cxm, r.y + h - 11, 10.5, argb(mixColor(pal.lime, pal.dim, 0.32), 224 / 255), 'center', true, true, 'alphabetic');
      ctx.restore();
    }
  } else if (state === 'landing') {
    // 17.0.6：降落态与 Android SB_LANDING 1:1 对齐 —— 左侧「距接触面距离：xxM」同一行（标签 + 大号读数），
    // 下方「雷达高度 · RADAR ALT」；右侧「起落架状态：展开/收回」+ 状态副行；中间 STARBOX 标记。
    const landed = !!(s && s.isLanded), hasAlt = !!(s && s.hasRadarAlt);
    const alt = landed ? 0 : (hasAlt ? Math.max(0, s.radarAlt) : 0);
    const apre = '距接触面距离：';
    const alts = landed ? '0M' : (hasAlt ? Math.round(alt) + 'M' : '--M');
    const apulse = landed ? 1 : 0.82 + 0.18 * fxWave(t, 900, 0);
    const amax = Math.max(150, w * 0.44);
    let apreFs = fitSizeWeb(apre, 24, 15, true, true, Math.max(80, amax * 0.56));
    apreFs = Math.min(apreFs, h * 0.32);
    let avFs = fitSizeWeb(alts, 54, 26, true, true, Math.max(80, amax * 0.42));
    avFs = Math.min(avFs, h * 0.66);
    const apw = measureT(apre, apreFs, true, true), avw = measureT(alts, avFs, true, true);
    const ax = r.x + 24, ay = r.y + h * 0.63;
    txt(apre, ax, ay - 5, apreFs, argb(pal.cream, 242 / 255), 'left', true, true, 'alphabetic');
    txt(alts, ax + apw + 6, ay + 2, avFs, argb(accent, 252 / 255 * apulse), 'left', true, true, 'alphabetic');
    txt(landed ? '已着陆  ·  LANDED' : '雷达高度  ·  RADAR ALT', ax, r.y + h * 0.90, Math.min(12, h * 0.14),
      argb(mixColor(accent, pal.cream, 0.30), 230 / 255), 'left', true, true, 'alphabetic');
    const g = String(s && s.gear || '').toUpperCase();
    let gtxt, gsub, gcol, pulse = 0.82 + 0.18 * fxWave(t, 900, 0);
    if (g.includes('DEPLOYING')) { gtxt = '展开'; gsub = '展开中  ·  DEPLOYING'; gcol = pal.lime; }
    else if (g.includes('DEPLOYED')) { gtxt = '展开'; gsub = '已放下  ·  DEPLOYED'; gcol = pal.lime; }
    else if (g.includes('RETRACTING')) { gtxt = '收回'; gsub = '收回中  ·  RETRACTING'; gcol = pal.orange; }
    else if (g.includes('RETRACTED')) { gtxt = '收回'; gsub = '已收起  ·  RETRACTED'; gcol = pal.orange; }
    else { gtxt = '—'; gsub = '状态未知  ·  UNKNOWN'; gcol = pal.dim; pulse = 1; }
    const pre = '起落架状态：';
    const gmax = Math.max(140, w * 0.36);
    const gfs = fitSizeWeb(pre + gtxt, 34, 19, true, true, gmax);
    const gpw = measureT(pre, gfs, true, true), vw = measureT(gtxt, gfs, true, true);
    const gx = r.x + w - 24 - (gpw + vw), gy = r.y + h * 0.62;
    txt(pre, gx, gy, gfs, argb(pal.cream, 242 / 255), 'left', true, true, 'alphabetic');
    txt(gtxt, gx + gpw, gy, gfs, argb(gcol, 250 / 255 * pulse), 'left', true, true, 'alphabetic');
    txt(gsub, r.x + w - 24, r.y + h * 0.87, Math.min(12.5, h * 0.15),
      argb(mixColor(gcol, pal.cream, 0.30), 230 / 255), 'right', true, true, 'alphabetic');
    const leftEnd = ax + apw + 6 + avw;
    if (gx - leftEnd > 140) {
      const cxk = r.x + w / 2, br2 = 0.5 + 0.5 * fxWave(t, 2600, 0);
      const cfs2 = Math.min(20, Math.max(13, w * 0.022));
      txt('STARBOX', cxk, r.y + h / 2 + 4, cfs2, argb(mixColor(accent, pal.dim, 0.45), (72 + 78 * br2) / 255), 'center', true, true, 'alphabetic');
      const hw2 = Math.max(24, measureT('STARBOX', cfs2, true, true) * 0.5 + 8 + 4 * br2);
      line(cxk - hw2, r.y + 22, cxk + hw2, r.y + 22, argb(accent, (34 + 40 * br2) / 255), 1.2);
      line(cxk - hw2, r.y + h - 18, cxk + hw2, r.y + h - 18, argb(accent, (34 + 40 * br2) / 255), 1.2);
      circle(cxk, r.y + 22, 1.8 + 1.0 * br2, argb(accent, (90 + 90 * br2) / 255));
    }
  } else if (state === 'boost') {
    // 17.0.6：加力态与 Android SB_BOOST 1:1 对齐（固定偏移 + alphabetic 基线）。
    const res = s && s.hasBoost ? clamp01(s.boostReserves) : 0;
    F.boost += (res - F.boost) * 0.18;
    const val = clamp01(F.boost), low = res < 0.25;
    const bcol = low ? pal.orange : accent;
    const pulse = low ? (0.55 + 0.45 * fxWave(t, 520, 0)) : 1;
    txt('加力  ·  BOOST', r.x + 26, r.y + 27, 13.5, argb(low ? pal.orange : pal.dim, 238 / 255), 'left', true, true, 'alphabetic');
    txt(Math.round(res * 100) + '%', r.x + w - 26, r.y + 34, 25, argb(low ? lighten(pal.orange, 0.25) : pal.cream, 250 / 255), 'right', true, true, 'alphabetic');
    const bx0 = r.x + 26, bx1 = r.x + w - 26, pby = r.y + 48, ph = 22;
    rr(bx0, pby, bx1 - bx0, ph, 6, argb(pal.bg, 230 / 255), argb(mixColor(bcol, pal.line2, 0.4), 205 / 255), 1.4);
    const hx = bx0 + (bx1 - bx0) * val;
    if (hx > bx0 + 1) {
      rr(bx0, pby, hx - bx0, ph, 6, argb(mixColor(bcol, pal.bg, 0.12), (195 + 50 * pulse) / 255));
      rr(Math.max(bx0, hx - 30), pby, hx - Math.max(bx0, hx - 30), ph, 6, argb(lighten(bcol, 0.55), 236 / 255));
      ctx.save(); ctx.beginPath(); ctx.rect(bx0, pby, hx - bx0, ph); ctx.clip();
      const off = fxFrac(t / 700) * 24;
      for (let sx = bx0 - 40 + off; sx < hx; sx += 24) line(sx, pby + ph, sx + 14, pby, argb(pal.bg, 72 / 255), 4);
      ctx.restore();
    }
    for (let i = 1; i < 10; i++) {
      const tx = bx0 + (bx1 - bx0) * i / 10;
      line(tx, pby - 3, tx, pby + ph + 3, argb(pal.line2, 125 / 255), 1.2);
    }
    circle(hx, pby + ph / 2, 5.8, argb(pal.bg, 1));
    circle(hx, pby + ph / 2, 5, null, argb(lighten(bcol, 0.5), 250 / 255), 2);
    if (low) txt('加力不足', r.x + w - 26, r.y + h - 7, 10.5, argb(pal.orange, (175 + 75 * pulse) / 255), 'right', true, true, 'alphabetic');
  } else if (state==='uncertain') {
    fitTxt(webText('跃迁结束 · 抵达情况未知','Jump ended · Arrival unconfirmed'),r.x+w/2,r.y+h*.5,28,14,argb(pal.cream,.98),'center',true,false,w-40);
  } else if (state === 'interrupt' || state === 'missile') {
    const intr = state === 'interrupt';
    const wc = intr ? pal.orange : pal.red;
    // 17.0.6：与 Android drawStarAlert() 一致 —— strobe 460ms、blink 为硬切 1 / 0.28、窄体粗字。
    const strobe = 0.5 + 0.5 * fxWave(t, 460, 0), blink = fxFrac(t / 520) < 0.5 ? 1 : 0.28;
    const cx = r.x + w / 2, cy = r.y + h / 2;
    const lightCol = lighten(wc, 0.30);
    const cn = intr ? T('跃迁被打断') : T('导弹来袭');
    let fs = Math.min(62, Math.max(28, h * 0.58));
    fs = Math.min(fs, fitSizeWeb(cn, fs, 18, true, true, w - 90));
    const textHalf = measureT(cn, fs, true, true) / 2;
    const textGap = Math.max(22, h * 0.30);
    ctx.save();
    bevelPath(r.x + 2, r.y + 2, w - 4, h - 4, 14);
    ctx.clip();
    ctx.fillStyle = argb(mixColor(pal.bg, wc, 0.18 + 0.10 * strobe), 1);
    ctx.fillRect(r.x, r.y, w, h);
    // 17.0.6-Alpha1261227_7 调整：去除背景暖光与圆形扩散光圈，警示只保留深色底 + 边框 + 两侧箭头 + 中心大字。
    // 两侧 <<< / >>> 使用完全相同的尺寸、斜切与加粗笔画（不再做扇形放大变形）；
    // 箭头从文字侧向内生成时渐显，向外滚动靠近星动栏外缘时渐隐淡出；左右箭头与上下边缘保留安全边距。
    const arrowMargin = Math.max(8, h * 0.11);
    const availHalf = Math.max(8, h * 0.5 - arrowMargin);
    const arrowBand = Math.max(6, Math.min(h * 0.13, availHalf * 0.55));
    const arrowHalfH = Math.min(h * 0.28, Math.max(arrowBand, availHalf - arrowBand * 0.55));
    const arrowSlant = h * 0.40;
    const leftOuter = r.x + 6, rightOuter = r.x + w - 6;
    const leftEdge = cx - textHalf - textGap, rightEdge = cx + textHalf + textGap;
    const period = Math.max(44, h * 0.60);
    const speed = Math.max(320, h * 4.2);
    const phase = ((t / 1000) * speed) % period;
    ctx.lineCap = 'butt'; ctx.lineJoin = 'miter';
    for (let side = -1; side <= 1; side += 2) {
      const z0 = side < 0 ? leftOuter : rightEdge;
      const z1 = side < 0 ? leftEdge : rightOuter;
      const span = z1 - z0;
      if (span < period * 0.55) continue;
      ctx.save();
      ctx.beginPath(); ctx.rect(z0, r.y + 2, span, h - 4); ctx.clip();
      const boundary = side < 0 ? z1 : z0;
      for (let d = phase; d <= span + period; d += period) {
        const u = clamp01(d / span);
        const fadeIn = clamp01(d / Math.max(1, period * 0.50));
        const fadeOut = 1 - clamp01((u - 0.70) / 0.30);
        const alpha = (0.56 + 0.34 * strobe) * fadeIn * fadeOut;
        if (alpha <= 0.012) continue;
        const backX = boundary + side * d;
        const apexX = backX + side * arrowSlant;
        ctx.lineWidth = arrowBand;
        ctx.strokeStyle = argb(lightCol, alpha);
        ctx.beginPath(); ctx.moveTo(backX, cy - arrowHalfH); ctx.lineTo(apexX, cy); ctx.lineTo(backX, cy + arrowHalfH); ctx.stroke();
      }
      ctx.restore();
    }
    ctx.restore();
    // 警示内框 / 角标
    bevelBox(r.x + 3, r.y + 3, w - 6, h - 6, 14, null, argb(wc, (150 + 90 * strobe) / 255), 2.2);
    brackets(r.x + 12, r.y + 10, w - 24, h - 20, 24, argb(wc, (130 + 110 * strobe) / 255), 2.2);
    // 仅保留中心大字：按实际字形墨迹包围盒垂直居中（向上收回原先偏下的偏移）
    let baselineY = cy + fs * 0.34;
    try {
      ctx.font = font(fs, true, true);
      ctx.textBaseline = 'alphabetic';
      const tm = ctx.measureText(cn);
      const asc = tm && tm.actualBoundingBoxAscent, desc = tm && tm.actualBoundingBoxDescent;
      if (isFinite(asc) && isFinite(desc) && (asc + desc) > 0) baselineY = cy + (asc - desc) / 2;
    } catch (_) {}
    txt(cn, cx, baselineY + 3, fs, argb(pal.bg, 215 / 255), 'center', true, true, 'alphabetic');
    txt(cn, cx, baselineY, fs,
      argb(mixColor(pal.cream, wc, 0.10), (180 + 75 * blink) / 255), 'center', true, true, 'alphabetic');
  }
  ctx.restore();
}
// Flight dialogue is independent of the settings wheel and of ship telemetry.
// Input events carry text and normalized energy only. Clock the envelope on paint.
const dialogueWeb = {phase:'idle', alpha:0, gain:0, at:0, last:0, level:0, text:'', line:'', prev:'', stamp:0};
function dialogueEventWeb(event, t=Date.now()) {
  const d=dialogueWeb, p=event?.phase;
  if(!['idle','wake','listen','think','reply','end'].includes(p))return;
  if(event?.source!==undefined||event?.turn!==undefined||event?.seq!==undefined){
    const {turn,seq,source,at}=event;
    if(source!=='speech'||!Number.isSafeInteger(turn)||!Number.isSafeInteger(seq)||turn<0||seq<0)return;
    if(Number.isFinite(at)&&S.snap?.sourceAt&&S.lastSnapAt){
      const age=S.snap.sourceAt+t-S.lastSnapAt-at;
      if(age>6000||age< -2500)return;
    }
    if(turn<d.turn||turn===d.turn&&(d.ended||seq<=d.seq))return;
    if(turn!==d.turn){
      d.readUntil=0;d.command='';d.text='';d.prev='';d.line='';d.words=null;
      if(p===d.phase&&p!=='idle')d.phase='idle';
    }
    d.turn=turn;d.seq=seq;d.ended=p==='end'||p==='idle';
  }else if(p==='end')d.ended=true;
  if(p==='idle'){Object.assign(d,{phase:p,alpha:0,gain:0,level:0,text:'',prev:'',line:'',command:'',words:null,stamp:0});return}
  if(p==='reply'&&event.text===undefined&&d.phase!=='reply')return;
  if(p==='end' && (d.phase==='idle'||d.phase==='end'))return;
  if(p!==d.phase){
    if(d.phase==='idle'){
      resetFlowWeb(d,t);
      d.readUntil=0;d.command='';d.text='';d.prev='';d.line='';
    }else if(p==='wake'){
      d.readUntil=0;d.command='';d.text='';
    }
    d.from=d.alpha;d.at=t;d.phase=p;
    if(p==='reply')d.command=d.text;
    if(p==='end')d.hold=Math.max(0,(d.readUntil||0)-t);
    else d.hold=0;
    d.readUntil=p==='reply'?t+1500:0;
    if(p!=='end'){d.label=p;d.captionAt=t}
    d.level=0;d.meter=0;d.words=null;d.duration=0;
  }
  d.seen=t;
  if(typeof event.text==='string')d.text=Array.from(event.text).slice(0,320).join('').replace(/\s+/g,' ').trim();
  if(Number.isFinite(event.level)){d.level=clamp01(event.level);d.meter=t}
  if(Number.isFinite(event.duration))d.duration=Math.max(300,event.duration);
}
// All phases share one angular clock. Two-pole filters keep velocity continuous
// when a packet is replaced or speech resumes during the release.
function resetFlowWeb(d,t){
  d.travel=0;d.ripples=0;d.last=t;d.origin=t;d.gain=0;
  d.busy=d.warm=d.voice=d.after=d.energy=d.pace=d.gather=d.gate=0;
  d.busyV=d.warmV=d.voiceV=d.afterV=d.energyV=d.paceV=d.gatherV=d.gateV=0;
  d.tag=d.oldTag='';d.tagAt=0;d.span=0;d.spanV=0;
}
function flowTrackWeb(d,key,target,ms,dt){
  const vel=key+'V', v=d[vel], delta=d[key]-target;
  const k=1/ms, e=Math.exp(-dt*k), dv=(v+k*delta)*dt;
  d[key]=target+(delta+dv)*e;
  d[vel]=(v-k*dv)*e;
}
function dialogueStepWeb(t) {
  const d=dialogueWeb;
  if(d.phase==='idle')return;
  const reduced=!hullMotionWeb(), dt=Math.max(0,Math.min(110,t-d.last));
  d.last=t;d.frameDt=dt;
  if(t-d.seen>({wake:2200,listen:3200,think:25000,reply:35000}[d.phase]||Infinity))
    dialogueEventWeb({phase:'end'},t);
  const age=t-d.at, ending=d.phase==='end';
  const rise=fxSmooth(clamp01(age/(reduced?80:295)));
  const back=+ending*fxSmooth(clamp01((age-(d.hold||0))/(reduced?110:770)));
  d.alpha=ending?(d.from+(1-d.from)*(d.hold?rise:0))*(1-back):d.from+(1-d.from)*rise;
  if(ending&&age>=d.hold&&d.alpha<=.001){dialogueEventWeb({phase:'idle'},t);return}
  const sound=d.phase==='listen'||d.phase==='reply';
  let target=sound&&t-d.meter<210?d.level:0;
  if(d.phase==='reply'&&t-d.meter>=210){
    const u=age*.001;
    target=.19+.56*Math.abs(Math.sin(u*10.8)*Math.cos(u*4.81))+.15*Math.sin(u*23);
  }
  // A fast front, a softer tail and a delayed second contour retain syllables.
  flowTrackWeb(d,'energy',target,target>d.energy?32:103,dt);
  flowTrackWeb(d,'after',d.energy,77,dt);
  flowTrackWeb(d,'voice',sound?1:0,123,dt);
  flowTrackWeb(d,'gate',d.phase==='think'?1:0,57,dt);
  flowTrackWeb(d,'busy',d.gate,d.gate>d.busy?108:127,dt);
  flowTrackWeb(d,'warm',d.label==='reply'?1:0,129,dt);
  d.gain=clamp01(d.energy);
  flowTrackWeb(d,'gather',d.gate,66,dt);
  flowTrackWeb(d,'pace',.14*d.after+.63*d.busy-.06*d.warm,108,dt);
  const drift=.84+d.pace;
  d.travel+=dt*.001*drift*(1-.47*back);
  d.ripples+=dt*.001*(1.81+.57*d.after-.28*d.busy);
}
const waveWeb=(()=>{
  const count=256, x=new Float32Array(count), y=new Float32Array(count);
  for(let i=0;i<count;i++){x[i]=Math.cos(i*Math.PI/128);y[i]=Math.sin(i*Math.PI/128)}
  return {x,y,count,front:new Float32Array(count),echo:new Float32Array(count),r:new Float32Array(count)};
})();
function drawDialogueWaveWeb(cx,cy,size,t,pal){
  const d=dialogueWeb;
  if(!d.alpha||S.fx.ghost||S.ringOpen)return;
  const motion=hullMotionWeb(), scale=size/304, base=size*.544;
  const ink=mixColor(pal.mint,pal.hot,motion?d.warm:+(d.label==='reply'));
  const u=Math.max(0,t-d.origin)*.001;
  const wake=motion?fxSmooth(clamp01(u/.58)):1;
  const {x,y,count,front,echo,r}=waveWeb;
  const turn=d.travel, busy=d.busy, amp=Math.pow(.74*d.gain+.26*d.after,.70), tail=Math.pow(clamp01(d.after),.68);
  ctx.save();ctx.translate(cx,cy);ctx.globalAlpha*=d.alpha;
  arcDeg(0,0,base,-90-wake*180,wake*360,argb(ink,motion?.32:.95),(motion?1.1:2.6)*scale);
  if(!motion){ctx.restore();return}
  // Close the two wake sweeps with a widening, tapered tail.
  if(wake<1){
    const f=1-fxSmooth(clamp01((wake-.78)/.22));
    for(const dir of [-1,1]){
      const head=-90+dir*180*wake;
      for(let j=0;j<15;j++){
        const len=Math.min(4,wake*12);
        const a=head-dir*j*len-(dir>0?len:0);
        arcDeg(0,0,base+scale*2*f,a,len+.2,argb(ink,f*(1-j/15)),scale*(3.7-.21*j));
      }
      const v=head*Math.PI/180;
      dotWeb(Math.cos(v)*(base+2*scale),Math.sin(v)*(base+2*scale),3*scale,argb(pal.cream,f));
    }
  }
  const opened=fxSmooth(clamp01((u-.25)/.41));
  if(opened<=0){ctx.restore();return}
  // Cap the horizontal tips at the inner margin of the telemetry columns.
  const room=Math.max(10,L.outer*.5+23-base);
  // Keep a moving pair of carriers through listening, processing and playback.
  // The fold travels around the ring: the leading edges open first on reply.
  const pulse=Math.exp(-(((u-.595)/.225)**2));
  const lift=opened*(1.025+.165*d.warm);
  const spread=lift*(.10*d.voice+.90*amp+.26*pulse);
  const trail=lift*(.10*d.voice+.90*tail+.25*pulse);
  const gathered=d.gather*(1-busy);
  const strength=clamp01((1-busy)*(.3*d.voice+.84*(spread*.56+trail*.44))+.91*busy+.28*gathered+.32*pulse);
  const v1=d.ripples;
  const focus=busy*(1-busy);
  for(let i=0;i<count;i++){
    const z=i*Math.PI/128-turn;
    const head=.5+.5*Math.cos(2*z);
    const beam=head*head*head;
    const shoulder=.5+.5*Math.cos(2*z+.84);
    // Low-order harmonics move together; the fine ripples slip along their backs.
    const warp=.55*Math.sin(3*z+v1*.64)+.35*Math.sin(2*z-v1*.39);
    const crest=.5+.5*Math.cos(6*z+warp);
    const lobe=.5+.5*Math.cos(9*z+v1*1.32+.92*Math.sin(3*z+v1*.56));
    const grain=.5+.5*Math.sin(12*z+v1*2.05+warp);
    const swell=.08+.12*head+.78*crest*(.58+.42*lobe);
    const profile=swell*(.8+.2*grain)+.085*grain*lobe;
    const side=clamp01((Math.abs(x[i])-.80)/.20);
    const top=clamp01((-y[i]-.84)/.16);
    const width=46*scale-Math.max(0,46*scale-room)*side*side-8*scale*top*top;
    const delay=.48*(1-head)+.16*(1-shoulder);
    const voice=spread+(trail-spread)*delay;
    const fold=busy+focus*(.86-1.60*beam);
    const curl=shoulder*shoulder*(.5+.5*Math.sin(5*z+v1));
    const orbit=scale*(2.8+beam*(12.8+2.3*grain)+3.5*curl+2.5*profile);
    // Keep the outgoing syllable moving until the rotating pair has taken over.
    const carry=scale*gathered*(.34+.66*beam);
    const peak=width*voice*profile*(1-fold)+orbit*fold+15*carry;
    const inner=width*trail*(.08+.89*swell)*(.8+.2*grain)*(1-fold)+fold*scale*(2+10*beam+6*curl)+12*carry;
    // The soft shoulder protects the title and side columns at full scale.
    front[i]=peak<width*.86?peak:width*(1-.14*Math.exp((.86-peak/width)/.14));
    echo[i]=Math.min(width,inner);
  }


  ctx.globalAlpha*=opened;
  // Accents stick to the travelling crests, then decay into the base ring.
  const glint=strength*(.29+.70*busy);
  // The warm edge arrives at the two orbiting highlights before the inner strands.
  const wash=3.1*d.warm*(1-d.warm);
  const leading=mixColor(pal.mint,pal.hot,clamp01(d.warm+.31*wash));
  const lit=mixColor(leading,pal.cream,.67);
  const drift=turn+.12*Math.sin(d.ripples*.55);
  const vx=Math.cos(drift), vy=Math.sin(drift);
  const grad=ctx.createLinearGradient(-vx*base,-vy*base,vx*base,vy*base);
  const mid=argb(mixColor(pal.mint,pal.hot,clamp01(d.warm-.32*wash)),.17+.46*strength), edge=argb(lit,.27+.72*strength);
  grad.addColorStop(0,edge);grad.addColorStop(.42,mid);
  grad.addColorStop(.66,mid);grad.addColorStop(1,edge);
  // Reuse one radius field, with a downstream delay on the secondary filaments.
  for(let k=7;k>=0;k--){
    // Let the secondary strands slip along the travelling crest as it folds.
    const f=k/7, lag=f*(13+3.8*busy+2.2*Math.sin(v1*.83-1.9*f));
    const offset=Math.floor(lag), part=lag-offset, a=1-.41*f;
    ctx.beginPath();
    for(let i=0;i<count;i++){
      const j=(i+offset)&255, h=(j+1)&255;
      const one=front[j]+(echo[j]-front[j])*f;
      const two=front[h]+(echo[h]-front[h])*f;
      const rad=base+a*(one+(two-one)*part);
      if(k===0)r[i]=rad;
      ctx.lineTo(x[i]*rad,y[i]*rad);
    }
    ctx.closePath();
    if(k===0){
      ctx.lineWidth=6*scale;ctx.strokeStyle=argb(ink,.15*strength);ctx.stroke();
      ctx.lineWidth=2.15*scale;ctx.strokeStyle=grad;
    }else{
      ctx.lineWidth=scale*(1.32-.47*f);
      ctx.strokeStyle=argb(ink,strength*(.63-.42*f));
    }
    ctx.stroke();
  }
  // The thinking highlights travel on the same curve as the last syllable.
  if(glint>.002){
    for(let n=0;n<2;n++){
      const lead=(turn+.06)*128/Math.PI+n*128;
      const b=Math.floor(lead), part=lead-b;
      const end=b&255, tail=(b-44)&255;
      const next=(end+1)&255, first=(tail+1)&255;
      const streak=ctx.createLinearGradient(
        x[tail]*r[tail]*(1-part)+x[first]*r[first]*part,y[tail]*r[tail]*(1-part)+y[first]*r[first]*part,
        x[end]*r[end]*(1-part)+x[next]*r[next]*part,y[end]*r[end]*(1-part)+y[next]*r[next]*part);
      streak.addColorStop(0,argb(ink,0));streak.addColorStop(.66,argb(ink,glint*.66));
      streak.addColorStop(1,argb(pal.cream,glint));
      ctx.beginPath();
      for(let j=44;j>=0;j--){
        const i=(b-j)&255,h=(i+1)&255;
        ctx.lineTo(x[i]*r[i]*(1-part)+x[h]*r[h]*part,y[i]*r[i]*(1-part)+y[h]*r[h]*part);
      }
      ctx.lineCap='round';ctx.strokeStyle=streak;
      ctx.save();ctx.globalAlpha*=.15;ctx.lineWidth=scale*(6.4+busy*2.5);ctx.stroke();ctx.restore();
      ctx.lineWidth=scale*(1.9+busy*1.3);ctx.stroke();
    }
  }
  ctx.restore();
}


function dialogueHeaderWeb(t,r,pal) {
  // T07：恢复星动栏语音播报文字；单句过长自动分两行（超长时按两行分页），不再单行省略截断。
  const d=dialogueWeb, p=d.label, motion=hullMotionWeb(), a=d.alpha;
  const en=langCode==='en';
  const labels=en?{wake:'AWAKE',listen:'LISTENING',think:'PROCESSING',reply:'COPILOT'}:
    {wake:'语音唤醒',listen:'正在聆听',think:'正在处理',reply:'副驾回复'};
  const empty=en?{wake:'Ready to listen',listen:'Listening…',think:'Processing…',reply:'Speaking…'}:
    {wake:'我在，请讲',listen:'正在聆听…',think:'正在处理…',reply:'正在回复…'};
  const speech=d.text||(p==='listen'&&t-d.captionAt<250?empty.wake:empty[p]);
  const w=Math.max(120,r.w-72), x=r.x+r.w/2, y=r.y+r.h*.30;
  const cacheKey=speech+'|'+Math.round(w);
  if(!d.words||d.words.key!==cacheKey){
    const wrap=(s,fx)=>{const rows=[];let line='';for(const ch of s){if(line&&measureT(line+ch,fx,true,false)>w){rows.push(line);line=''}line+=ch}if(line)rows.push(line);return rows.length?rows:['']};
    let size=27, rows=wrap(speech,size);
    if(rows.length>1){size=21;rows=wrap(speech,size);}
    d.words={key:cacheKey,w,rows,size};
  }
  const rows=d.words.rows, size=d.words.size;
  // 每次最多同屏两行；超过两行时按时间分页（每页两行）。
  const per=2, pages=Math.max(1,Math.ceil(rows.length/per));
  const page=p==='listen'?pages-1:Math.min(pages-1,Math.floor((t-d.captionAt)/Math.max(1500,(d.duration||0)/pages)));
  const shown=rows.slice(page*per,page*per+per);
  const f=motion&&d.prev?fxSmooth(clamp01((t-d.stamp)/302)):1;
  const ink=mixColor(pal.mint,pal.hot,motion?d.warm:+(p==='reply'));
  ctx.save();ctx.globalAlpha*=fxSmooth(clamp01((a-.24)/.76));ctx.translate(0,motion?(1-a)*11:0);
  const tag=p==='reply'&&d.command&&measureT(d.command,17,true,false)<r.w*.52?d.command+'   /   '+labels[p]:labels[p];
  const span=measureT(tag,17,true,false)*.5+21;
  if(!d.tag){d.tag=tag;d.span=span}
  if(d.tag!==tag){d.oldTag=d.tag;d.tag=tag;d.tagAt=t;}
  const tagMix=motion&&d.oldTag?fxSmooth(clamp01((t-d.tagAt)/320)):1;
  flowTrackWeb(d,'span',span,53,d.frameDt);
  const left=motion?d.span+(span-d.span)*tagMix:span;
  const rails=1-.42*Math.sin(Math.PI*tagMix);
  for(const dir of [-1,1]){
    const len=Math.max(0,Math.min(130,r.w*.5-left-14))*a;
    line(x+dir*left,y,x+dir*(left+len),y,argb(ink,rails*.36),1);
    for(let i=0;i<3;i++){
      const xx=x+dir*(left+i*5), h=3+(motion?d.gain:0)*(5+3*Math.sin((t-d.origin)*.012+i*2));
      line(xx,y-h,xx,y+h,argb(ink,rails*(.94-.2*i)),2);
    }
  }
  if(tagMix<1)txt(d.oldTag,x,y-tagMix*11,17,argb(ink,1-tagMix),'center',true,false);
  txt(tag,x,y+9*(1-tagMix),17,argb(ink,tagMix),'center',true,false);
  const baseY=r.y+r.h*.679, lineH=size+5;
  const opacity=fxSmooth(clamp01((f-.22)/.78));
  const y0=baseY+13*(1-f)-(shown.length>1?lineH*.5:0);
  for(let i=0;i<shown.length;i++)
    fitTxt(shown[i],x,y0+i*lineH,size,14,argb(pal.cream,opacity),'center',true,false,w);
  d.line=shown.join('\n');
  ctx.restore();
}
// 17.0.6-Alpha1261230_8 T11：SBStarBarLayer.draw 复用 drawStarBar 在外壳透明画布上重画时为 true
// （此时不推进 F.grow 缓动 —— 主画布每帧已在推进，重复推进会加倍速度）。
let starLayerPaintWeb = false;
function drawStarBar(t) {
  const F = S.fx.star, r = L.notif, pal = P(), h = r.h;
  if (S.preview) {
    // 预览模式：星动栏整条只显示大字「退出预览」，点击即退出预览；不显示船厂名、地点或任何其他内容。
    F.state = 'preview'; F.prev = 'preview'; F.grow = 0;
    const pr = S.pressed === '__exitpreview', pulse = 0.5 + 0.5 * fxWave(t, 2200, 0);
    const fillC = pal.bg; // R8：预览态底色也与顶栏一致（保留边框/反馈）
    // 17.0.6: preview uses the same 16px rounded star bar as every other state (Android TopBar.starFrame).
    rr(r.x, r.y, r.w, r.h, 16, argb(fillC, 0.98), argb(pal.mint, pr ? 0.96 : 0.74 + 0.16 * pulse), pr ? 2.4 : 1.9);
    rr(r.x - 2.5, r.y - 2.5, r.w + 5, r.h + 5, 18, null, argb(pal.mint, 0.22 + 0.18 * pulse), 3.6);
    fitTxt(T('退出预览'), r.x + r.w / 2, r.y + r.h / 2 + 2, Math.min(46, r.h * 0.5), 24,
      argb(lighten(pal.cream, 0.16), 0.97), 'center', true, false, r.w - 48);
    addHit('__exitpreview', r, { shape: { kind: 'bevel', cut: 16 } });
    return;
  }
  const s=S.snap;
  if(hullFreshWeb(s))chooseStarWeb(F,t);
  else if (F.state!=='idle') {F.state='idle';F.baseTarget='idle';F.interruptUntil=0;F.missile=false;F.at=t;}
  const key = s && (s.hasVehicle || s.seatOnly) ? detectBrand(s.shipMaker, s.shipClass) : null;
  // 17.0.6-Alpha1261231_3：自定义主题开时整套（含星动栏强调色 / hot）用三槽自定义色派生（实时预览也生效）；关时品牌配色原样。
  const bp = applyCustomThemePalette(key ? paletteFromBrand(BRAND_MAP[key] || BRAND_MAP.RSI) : pal);
  const accent = bp.mint, hot = bp.hot, st = F.state;
  const alertStrobe=hullMotionWeb()?.5+.5*fxWave(t,900,0):.6;
  let borderCol = accent;
  if (st === 'interrupt') borderCol = pal.orange;
  else if (st === 'missile') borderCol = pal.red;
  else if (st === 'boost' && s && s.boostReserves < 0.25) borderCol = pal.orange;
  // R8：星动栏底色始终与顶栏一致（顶栏无独立底色，透出共享背景 = pal.bg）；不再使用独立深色面板。
  let fillCol = pal.bg;
  const glow = fxWave(t, 2800, 0);
  let glowA = 0.10 + 0.10 * glow;
  if (st === 'interrupt' || st === 'missile') {
    fillCol = mixColor(pal.bg, borderCol, 0.30 + 0.36 * alertStrobe);
    glowA = 0.22 + 0.36 * alertStrobe;
  } else if (st === 'uec') {
    // 17.0.6-Alpha1261227_7-r17：资金变化 → 金色背景 + 金色边缘
    borderCol = lighten(pal.hot, 0.28);
    fillCol = mixColor(pal.bg, pal.hot, 0.46 + 0.10 * glow);
    glowA = 0.34 + 0.26 * glow;
  }
  const alertState = st === 'interrupt' || st === 'missile';
  // 17.0.6 改版：默认收回为顶栏同高；有状态时左扩至「设置」文本右端、右侧对称，
  // 下边到飞船名上端，顶栏的电源/设置/连接键不被遮挡（命中区始终保留）。
  const growTarget=Number(!['idle','maker','player'].includes(st));
  // T11：外壳图层重画（starLayerPaintWeb）时不推进 grow，仅按当前值绘制。
  if (!starLayerPaintWeb) F.grow=hullMotionWeb()?(F.grow||0)+(growTarget-(F.grow||0))*.20:growTarget;
  const growE=fxOutCubic(clamp01(F.grow));
  const baseR = { x: r.x, y: r.y, w: r.w, h: r.h };
  const exR = starActiveRectWeb();
  const bar = { x: baseR.x + (exR.x - baseR.x) * growE, y: baseR.y, w: baseR.w + (exR.w - baseR.w) * growE, h: baseR.h + (exR.h - baseR.h) * growE };
  L.notif = bar;
  try {
    // 17.0.6：星动栏保留圆角外形，左右/下沿与顶栏下限圆角融合；仅比顶栏略高，激活时向下展开。
    // R8：默认态（idle/maker/player，growE≈0）完全不画底色/边框/外发光/呼吸白边，与顶栏融合；
    // 状态底色、描边、外发光全部乘以 growE —— 状态结束回到默认态时随展开量一起淡出，不再残留边框。
    if (growE > 0.004) {
      rr(bar.x, bar.y, bar.w, bar.h, 16, argb(fillCol, 0.97 * growE), argb(borderCol, (alertState ? 0.72 + 0.30 * alertStrobe : 0.84) * growE), (alertState ? 2.2 + 1.4 * alertStrobe : 1.7) * Math.max(0.35, growE));
      rr(bar.x - 2.5, bar.y - 2.5, bar.w + 5, bar.h + 5, 18, null, argb(borderCol, glowA * growE), alertState ? 4.4 : 3.6);
    }
    ctx.save(); ctx.beginPath(); ctx.rect(bar.x + 2, bar.y + 2, bar.w - 4, bar.h - 4); ctx.clip();
    const warn = st === 'missile' || st === 'interrupt';
    const p = warn || !hullMotionWeb() ? 1 : fxSmooth(clamp01((t - F.at) / 260));
    // 用户最终口径：星动栏语音文字仅在默认状态（idle/maker/player，且未激活展开）下显示；其他状态不显示。
    const talk = clamp01(dialogueWeb.alpha);
    const defaultStar = st === 'idle' || st === 'maker' || st === 'player';
    const showHeader = defaultStar && growE < 0.02;
    const cover = showHeader ? talk : 0;
    if (cover < .999) {
      // 17.0.6-r6：状态切换恢复老 Alpha 的双向过渡 —— 旧状态上滑淡出、新状态从下方滑入（260ms），
      // 不再只有新状态单侧淡入；受击/导弹告警等 urgently 状态仍直接切入。
      const prevAlpha = Math.max(0, 1 - 1.55 * cover);
      if (p < 0.999 && F.prev && F.prev !== st && F.prev !== 'preview' && !warn)
        drawStarContentWeb(F.prev, (1 - p) * prevAlpha, -5 * p - 15 * cover, key, bp, accent, hot, pal, t);
      drawStarContentWeb(st, (.80 + .20 * p) * prevAlpha, (1 - p) * 9 - 15 * cover, key, bp, accent, hot, pal, t);
    }
    if (showHeader && talk > .24) dialogueHeaderWeb(t, bar, pal);
    ctx.restore();
    // 非默认状态：边框叠加呼吸白色光效（最上层，确保不被面板按钮/文本盖住）。
    if (growE > 0.015) {
      const wb = 0.5 + 0.5 * fxWave(t, 1700, 0);
      rr(bar.x-1,bar.y-1,bar.w+2,bar.h+2,17,null,argb(0xFFFFFF,.4*growE*(.62+.38*wb)),3.9);
      rr(bar.x - 0.7, bar.y - 0.7, bar.w + 1.4, bar.h + 1.4, 16.4, null, argb(0xFFFFFF, 0.88 * growE), 2.6);
    }
    drawStarHitWeb(t, bar, borderCol);
    // 量子校准完成：整体星动栏闪一下淡绿色告警光效（约 650ms）。
    if (F.calibDoneAt && !warn) {
      const fp = (t - F.calibDoneAt) / 650;
      if (fp >= 0 && fp < 1) {
        const fe = 1 - fxOutCubic(fp);
        rr(bar.x, bar.y, bar.w, bar.h, 16, argb(lighten(pal.lime, 0.25), 0.34 * fe), null);
        rr(bar.x - 2.5, bar.y - 2.5, bar.w + 5, bar.h + 5, 18, null, argb(pal.lime, 0.82 * fe), 4 + 3 * fe);
      } else if (fp >= 1) F.calibDoneAt = 0;
    }
    // R8：EXE 鼠标悬停星动栏不得出现整体低亮反馈（drawHoverFrameWeb 跳过 noHover）。
    addHit('__notif', bar, { shape: { kind: 'bevel', cut: 16 }, noHover: true });
  } finally {
    L.notif = baseR;
  }
  drawStarHitBandWeb(t, borderCol);
  // 17.0.6：星动栏页位微光 —— 中部=主页面(0)，左侧=小队页(1)，右侧=星图页(2)；切页时丝滑滑动。
  // EXE 滚轮/点击与 APK 点击左中右共用同一位置、缓动、形状参数。
  drawStarPageGlowWeb(bar, t, pal, accent);
}
/** 星动栏页位微光：单个柔和光斑在 1/6、1/2、5/6 三处间缓动（与 Android TopBar.drawStarPageGlow 同参数）。 */
function drawStarPageGlowWeb(r, t, pal, accent) {
  const page = (fleet && fleet.page !== undefined) ? fleet.page : ((S.fx && S.fx.fleetPage) || 0);
  const target = page === 1 ? 1 / 6 : (page === 2 ? 5 / 6 : 0.5);
  const G = S.fx.starPageGlow || (S.fx.starPageGlow = { frac: 0.5, at: t });
  const dt = Math.max(1, Math.min(50, t - (G.at || t)));
  G.at = t;
  const k = 1 - Math.exp(-dt / 90);
  G.frac += (target - G.frac) * k;
  if (Math.abs(target - G.frac) < 0.0005) G.frac = target;
  const gx = r.x + r.w * G.frac, cy = r.y + r.h * 0.5, h = r.h;
  const rad = Math.max(24, Math.min(r.w * 0.16, h * 1.15));
  ctx.save();
  ctx.beginPath();
  const cr = 16, x0 = r.x, y0 = r.y, x1 = r.x + r.w, y1 = r.y + r.h;
  ctx.moveTo(x0 + cr, y0); ctx.lineTo(x1 - cr, y0); ctx.arcTo(x1, y0, x1, y0 + cr, cr);
  ctx.lineTo(x1, y1 - cr); ctx.arcTo(x1, y1, x1 - cr, y1, cr);
  ctx.lineTo(x0 + cr, y1); ctx.arcTo(x0, y1, x0, y1 - cr, cr);
  ctx.lineTo(x0, y0 + cr); ctx.arcTo(x0, y0, x0 + cr, y0, cr);
  ctx.closePath(); ctx.clip();
  try {
    const rg = ctx.createRadialGradient(gx, cy, 0, gx, cy, rad);
    rg.addColorStop(0, argb(lighten(accent, 0.38), 0.26));
    rg.addColorStop(0.42, argb(accent, 0.105));
    rg.addColorStop(1, argb(accent, 0));
    ctx.fillStyle = rg;
    ctx.fillRect(gx - rad, r.y, rad * 2, r.h);
  } catch (_) {}
  try {
    const hw = 9, vg = ctx.createLinearGradient(0, r.y + h * 0.16, 0, r.y + h * 0.84);
    vg.addColorStop(0, argb(accent, 0));
    vg.addColorStop(0.5, argb(accent, 0.16));
    vg.addColorStop(1, argb(accent, 0));
    ctx.fillStyle = vg; ctx.fillRect(gx - hw / 2, r.y + h * 0.16, hw, h * 0.68);
    const vc = ctx.createLinearGradient(0, r.y + h * 0.20, 0, r.y + h * 0.80);
    vc.addColorStop(0, argb(lighten(accent, 0.45), 0));
    vc.addColorStop(0.5, argb(lighten(accent, 0.50), 0.56));
    vc.addColorStop(1, argb(lighten(accent, 0.45), 0));
    ctx.fillStyle = vc; ctx.fillRect(gx - 1.1, r.y + h * 0.20, 2.2, h * 0.60);
  } catch (_) {}
  ctx.restore();
}
/** 星动栏顶层绘制的抑制条件：全屏设置 / 主题 / 语言 / 自定义 / 更新界面，以及登机动画（含淡出）。 */
function starBarTopBlockedWeb() {
  const o = S.overlays || {};
  if (o.settings || o.theme || o.lang || o.cust || o.update) return true;
  const um = $('updateModal');
  if (um && !um.hidden) return true;
  return !!(S.fx.board && S.fx.board.at);
}
/** 开场 / 启动画面（1500ms splash + 700ms reveal）是否正覆盖全屏。 */
function introCoveringWeb(t) {
  return !S.introByBoot && !!(S.connected && S.introShown && introElapsedWeb(t) < SPLASH_MS + REVEAL_MS);
}
/**
 * 17.0.6：星动栏（Star Bar）每帧绘制一次 —— 位于普通页面、侧栏、告警提示、失败气泡等所有常规 UI 之上；
 * 唯一的例外是语音播报环（ring > star bar，见 ringMenuShownWeb / 各分支最后调用的 drawRingMenu）。
 * F.grow 只在此更新一次（不会重复调用）。
 * 全屏设置 / 主题 / 语言 / 自定义 / 更新界面、开场画面、登机动画期间不绘制。
 * coverIntro=false 用于不绘制 intro 的 fleet / 滑页分支，避免开场期间误伤星动栏。
 */
function drawStarBarTopWeb(t, coverIntro) {
  if (starBarTopBlockedWeb()) return;
  if (coverIntro !== false && introCoveringWeb(t)) return;
  drawStarBar(t);
}
function drawStarHitWeb(t, r, borderCol) {
  const F = S.fx.star;
  const hs = F.shieldHitAt ? 1 - clamp01((t - F.shieldHitAt) / 460) : 0;
  if (hs > 0.001 && hs < 1) {
    const e = fxOutCubic(hs), col = lighten(borderCol, 0.4);
    rr(r.x - 2.5, r.y - 2.5, r.w + 5, r.h + 5, 16, null, argb(col, 0.28 * e), 9);
    rr(r.x, r.y, r.w, r.h, 14, null, argb(lighten(col, 0.25), 0.93 * e), 2 + 2.6 * e);
  }
  const hh = F.hullHitAt ? 1 - clamp01((t - F.hullHitAt) / 460) : 0;
  if (hh > 0.001 && hh < 1) {
    const e = fxOutCubic(hh), pale = 0xFFFFC9C9;
    rr(r.x, r.y, r.w, r.h, 14, argb(pale, 0.19 * e), null);
    rr(r.x - 2.5, r.y - 2.5, r.w + 5, r.h + 5, 16, null, argb(pale, 0.34 * e), 9);
    rr(r.x, r.y, r.w, r.h, 14, null, argb(pale, 0.94 * e), 2 + 2.6 * e);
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
/** R8：EXE 星动栏滚轮跟手光效（沿用 Android drawStarFingerGlow 的视觉语言：跟手内柔光 + 圆角亮边 + 方向性扫光
 *  + 中心亮柱 + 短促衰减/回弹）。限定在星动栏圆角范围内；位置跟随鼠标 x，方向由滚轮方向决定；不改 fleet.js 的切页逻辑。 */
function drawStarWheelGlowWeb(bar, t, pal, accent) {
  const G = S.fx.starWheelGlow;
  if (!G || !G.at || !bar || !(bar.w > 0)) return;
  const dur = 460, age = t - G.at;
  if (age < 0 || age >= dur) { S.fx.starWheelGlow = null; return; }
  const u = clamp01(age / dur);
  const env = u < 0.16 ? fxSmooth(u / 0.16) : 1 - fxSmooth((u - 0.16) / 0.84);
  if (env <= 0.004) return;
  const dir = G.dir > 0 ? 1 : -1;
  const gx = clamp(G.x, bar.x + 26, bar.x + bar.w - 26);
  const rad = 16, cy = bar.y + bar.h * 0.5;
  const path = () => { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(bar.x, bar.y, bar.w, bar.h, rad); else ctx.rect(bar.x, bar.y, bar.w, bar.h); };
  ctx.save();
  path(); ctx.clip();
  // 1) 跟手内柔光（radial，以鼠标 x 为中心衰减）
  try {
    const rg = ctx.createRadialGradient(gx, cy, 0, gx, cy, Math.max(110, bar.w * 0.34));
    rg.addColorStop(0, argb(lighten(accent, 0.22), 0.24 * env));
    rg.addColorStop(0.55, argb(accent, 0.11 * env));
    rg.addColorStop(1, argb(accent, 0));
    ctx.fillStyle = rg; ctx.fillRect(bar.x, bar.y, bar.w, bar.h);
  } catch (_) {}
  // 2) 方向性扫光：按滚轮方向从鼠标位置一侧扫出，随进度滑过并衰减
  const sweep = gx + dir * (-0.06 + 0.24 * fxOutCubic(u)) * bar.w;
  try {
    const sg = ctx.createLinearGradient(sweep - 120, 0, sweep + 120, 0);
    sg.addColorStop(0, argb(accent, 0));
    sg.addColorStop(0.5, argb(lighten(accent, 0.4), 0.26 * env));
    sg.addColorStop(1, argb(accent, 0));
    ctx.fillStyle = sg; ctx.fillRect(bar.x, bar.y, bar.w, bar.h);
  } catch (_) {}
  // 3) 中心亮柱（跟手）
  const cw = 3 + 3.2 * env;
  ctx.fillStyle = argb(lighten(accent, 0.55), 0.88 * env);
  ctx.fillRect(gx - cw / 2, bar.y + 5, cw, bar.h - 10);
  // 4) 指向滚动方向的一小段高亮拖尾
  const ax1 = gx + dir * (16 + 34 * fxOutCubic(u));
  try {
    const ag = ctx.createLinearGradient(gx, 0, ax1, 0);
    ag.addColorStop(0, argb(lighten(accent, 0.5), 0.55 * env));
    ag.addColorStop(1, argb(accent, 0));
    ctx.fillStyle = ag; ctx.fillRect(Math.min(gx, ax1), cy - 1.2, Math.abs(ax1 - gx), 2.4);
  } catch (_) {}
  ctx.restore();
  // 5) 圆角亮边（rim）：只在星动栏圆角轮廓上描亮
  ctx.save();
  path(); ctx.strokeStyle = argb(lighten(accent, 0.3), 0.66 * env); ctx.lineWidth = 2 + 0.8 * env; ctx.stroke();
  ctx.restore();
}
/** 任务1：星动栏跟手光团（EXE 鼠标悬停 / APK 手指触摸滑动同一视觉），裁切到星动栏当前圆角形状，
 *  快速滑动时在运动反方向拖出淡淡流星尾迹；激活/非激活状态均按当前 bar 形状生效。 */
function drawStarPointerGlowWeb(bar, t, pal, accent) {
  const p = S.pointerPos;
  if (!p || !bar || !(bar.w > 8) || !(bar.h > 4)) return;
  const age = t - (p.at || 0);
  if (age < 0 || age > (p.inside ? 240 : 280)) return;
  const inBar = p.x >= bar.x - 6 && p.x <= bar.x + bar.w + 6 && p.y >= bar.y - 6 && p.y <= bar.y + bar.h + 6;
  if (p.inside && !inBar) return;
  const env = p.inside ? 1 : (1 - clamp01(age / 280));
  if (env <= 0.004) return;
  const col = lighten(accent || 0x6EE7D8, 0.28);
  const rad = 16;
  const build = () => { ctx.beginPath(); if (ctx.roundRect) ctx.roundRect(bar.x, bar.y, bar.w, bar.h, rad); else ctx.rect(bar.x, bar.y, bar.w, bar.h); };
  const gx = clamp(p.x, bar.x + 4, bar.x + bar.w - 4), gy = clamp(p.y, bar.y + 4, bar.y + bar.h - 4);
  ctx.save();
  build(); ctx.clip();
  // soft halo at the pointer
  try {
    const gr = ctx.createRadialGradient(gx, gy, 0, gx, gy, Math.max(54, bar.w * 0.20));
    gr.addColorStop(0, argb(lighten(col, 0.35), 0.44 * env));
    gr.addColorStop(0.42, argb(col, 0.20 * env));
    gr.addColorStop(1, argb(col, 0));
    ctx.fillStyle = gr; ctx.fillRect(bar.x, bar.y, bar.w, bar.h);
  } catch (_) {}
  // W6：快速滑动时在运动反方向拖出淡淡流星尾迹（双端一致；速度越大越长，上限 56px）
  try {
    const vx = Number(p.vx) || 0, len = Math.min(56, Math.abs(vx) * 0.045);
    if (len > 2) {
      const tx0 = gx - Math.sign(vx) * len;
      const tg = ctx.createLinearGradient(gx, 0, tx0, 0);
      tg.addColorStop(0, argb(lighten(col, 0.35), 0.30 * env));
      tg.addColorStop(1, argb(col, 0));
      ctx.fillStyle = tg; ctx.fillRect(Math.min(gx, tx0), gy - 2.2, len, 4.4);
    }
  } catch (_) {}
  // crisp vertical light filament at pointer x + bright core dot
  const cw = 2.4;
  try {
    const lg = ctx.createLinearGradient(gx - 22, 0, gx + 22, 0);
    lg.addColorStop(0, argb(col, 0)); lg.addColorStop(0.5, argb(lighten(col, 0.55), 0.70 * env)); lg.addColorStop(1, argb(col, 0));
    ctx.fillStyle = lg; ctx.fillRect(gx - 22, bar.y + 3, 44, bar.h - 6);
  } catch (_) {}
  ctx.fillStyle = argb(0xffffff, 0.88 * env);
  ctx.beginPath(); ctx.arc(gx, gy, 2.4, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = argb(lighten(col, 0.6), 0.72 * env);
  ctx.fillRect(gx - cw * 0.5, bar.y + 4, cw, bar.h - 8);
  ctx.restore();
  // rim highlight follows current rounded shape
  ctx.save(); build(); ctx.strokeStyle = argb(col, 0.56 * env); ctx.lineWidth = 1.8; ctx.stroke(); ctx.restore();
}
function drawStarFailWeb(t) {
  if (!S.failAt || !S.failMsg || S.ringOpen) return;
  const age = t - S.failAt, dur = 3400;
  if (age < 0 || age >= dur) { S.failAt = 0; return; }
  const a = fxSmooth(clamp01(age / 160)) * (1 - fxSmooth(clamp01((age - (dur - 320)) / 320)));
  if (a <= 0.004) return;
  // 17.0.6：失败气泡跟随星动栏当前（收回/展开）高度，避免展开时压住气泡。
  const starNow = starBarRectNowWeb();
  const r = { x: L.notif.x, y: L.notif.y, w: starNow.w || L.notif.w, h: starNow.h || L.notif.h };
  const pal = P(), fs = 13.5, col = S.failInfo ? pal.mint : pal.red;
  const tw = Math.min(Math.max(80, r.w - 64), measureT(S.failMsg, fs, false, false));
  const bw = Math.min(r.w, tw + 58), bh = 36;
  const x0 = r.x + (r.w - bw) / 2, y0 = r.y + r.h + 8 + (1 - fxOutCubic(clamp01(age / 200))) * 5;
  ctx.save(); ctx.globalAlpha *= a;
  bevelBox(x0, y0, bw, bh, 10, argb(mixColor(pal.panel, pal.bg, 0.35), 0.96), argb(col, 0.75), 1.4);
  circle(x0 + 16, y0 + bh / 2, 4, argb(col, 0.96));
  fitTxt(S.failMsg, x0 + 28, y0 + bh / 2, fs, 10, argb(mixColor(col, pal.cream, 0.38), 0.95), 'left', false, false, bw - 42);
  ctx.restore();
}
/** 17.0.6：独立通缉键（与设置同款 96×96 平铺键）。0 无通缉；1–3 黄→橙；4/5 暗红底 + 红色心跳星标。 */
function drawWantedKey(s, t) {
  const pal = P(), r = L.wanted;
  if (!r) return;
  const pr = S.pressed === '__wanted';
  const crime = s && Number.isFinite(Number(s.crimeStat)) ? clamp(Math.round(Number(s.crimeStat)), 0, 5) : 0;
  const dark = crime >= 4;
  const col = dark ? pal.red : crime === 3 ? pal.orange : crime === 2 ? mixColor(pal.yellow, pal.orange, 0.55) : crime === 1 ? pal.yellow : pal.dim;
  const beat = 0.5 + 0.5 * Math.sin(t / 150);
  const spike = Math.exp(-0.5 * Math.pow((fxFrac(t / 920) - 0.24) / 0.075, 2));
  const pulse = 0.55 + 0.45 * beat + 0.35 * spike;
  // 任务13/16：通缉等级仅作状态指示，不可点击；亮起只点亮图标+文字+图标背后的淡色光团，不点亮整个按钮。
  const cx = r.x + r.w / 2, iy = r.y + 36;
  const iconCol = crime > 0 ? (dark ? lighten(pal.red, 0.28 + 0.25 * pulse) : lighten(col, 0.15)) : pal.dim2;
  if (crime > 0) {
    try {
      const g = ctx.createRadialGradient(cx, iy, 0, cx, iy, 22 + 5 * pulse);
      g.addColorStop(0, argb(col, (0.34 + 0.22 * pulse) * 0.9));
      g.addColorStop(0.55, argb(col, 0.14 + 0.10 * pulse));
      g.addColorStop(1, argb(col, 0));
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(cx, iy, 25 + 5 * pulse, 0, Math.PI * 2); ctx.fill();
    } catch (_) { circle(cx, iy, 16 + 4 * pulse, argb(col, 0.14 + 0.12 * pulse)); }
  }
  ctx.save(); ctx.translate(cx, iy); ctx.fillStyle = argb(iconCol, 0.98);
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rr0 = i % 2 ? 5.2 : 11.2, a = -Math.PI / 2 + i * Math.PI / 5;
    const px = Math.cos(a) * rr0, py = Math.sin(a) * rr0;
    if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py);
  }
  ctx.closePath(); ctx.fill(); ctx.restore();
  const label = crime > 0 ? T('通缉') + ' ' + crime : T('无通缉');
  const labelCol = crime > 0 ? (dark ? lighten(pal.cream, 0.1) : lighten(col, 0.25)) : pal.dim;
  fitTxt(label, cx, r.y + 69, crime > 0 ? 14 : 13.5, 9, argb(labelCol, 0.98), 'center', true, false, r.w - 10);
}
/** 17.0.6：右上角电池（Android TopBar.battery）——百分比写在电池内部（深色描边 + 浅色字），
 *  没有电量数据时画空电池 + “—”，不再使用信号柱/点动画。 */
function drawBatteryTopWeb(right, mid, battery, pal) {
  const has = !!battery && Number.isFinite(Number(battery.percent)) && Number(battery.percent) >= 0;
  const pct = has ? clamp(Math.round(Number(battery.percent)), 0, 100) : 0;
  const x = right - 48, y = mid - 11.5;
  const levelCol = !has ? pal.dim : (battery.charging ? pal.mint : pct <= 15 ? pal.hot : pal.cream);
  // dark interior, charge bar, outline + terminal nub
  rr(x, y, 44, 23, 5, argb(pal.bg, 0.84));
  if (has && pct > 0) rr(x + 3, y + 3, Math.max(2, 38 * pct / 100), 17, 2.4, argb(levelCol, 0.90));
  rr(x, y, 44, 23, 5, null, argb(pal.cream, 0.89), 1.9);
  rr(x + 45, y + 7, 3.5, 9, 1.5, argb(pal.cream, 0.89));
  // percentage INSIDE the body: dark halo + cream fill stays readable at every fill level
  const s = has ? pct + '%' : '—';
  let fs = has ? (pct >= 100 ? 12.5 : 14) : 12;
  const tw = measureT(s, fs, true, true);
  if (has && tw > 37) fs = Math.max(9, fs * 37 / tw);
  const tx = x + 22, ty = mid + 0.5;
  ctx.save();
  ctx.font = font(fs, true, true);
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round'; ctx.lineWidth = 2.6; ctx.strokeStyle = argb(pal.bg, 0.93);
  ctx.strokeText(s, tx, ty);
  ctx.fillStyle = has ? argb(pal.cream, 0.98) : argb(pal.dim, 0.95);
  ctx.fillText(s, tx, ty);
  ctx.restore();
}
function drawLinkBtn(s, t) {
  const pal = P(), r = L.link, pr = S.pressed === '__link';
  const u = Math.max(0.88, Math.min(1.28, r.w / 226));
  headerTouchWeb(r, '__link', pr, t);
  // Flat 226px link key (mirrors 载具模式): title + FPS line. 17.0.6-r6：EXE 端不再显示电池 /
  // 百分比 / 信号柱（桌面端不需要电量），右侧整块留给「游戏连接」与 FPS 副行；Web 端维持原样。
  const tx = r.x + 20;
  const titleMax = Math.max(40, r.w - 20 - (DESKTOP ? 24 : 82));
  fitTxt(T('游戏连接'), tx, r.y + 27, Math.min(25, 24 * u), 13, argb(pal.cream, 0.97), 'left', true, false, titleMax);
  let line2 = T('未连接');
  if (S.preview) line2 = T('预览模式');
  else if (S.connected && s) {
    const fps = s.fps >= 0 ? Math.round(s.fps) : '—', sfps = s.srvFps >= 0 ? Math.round(s.srvFps) : '—';
    line2 = T('原生') + ' ' + fps + ' FPS · ' + T('服务器') + ' ' + sfps + ' FPS';
  } else if (S.status === 'connecting') line2 = T('连接中…');
  const live = S.connected && S.liveStatus === 'live';
  fitTxt(line2, tx, r.y + r.h * 0.64, Math.min(17.5, 16 * u), 9.5,
    argb(live || S.preview ? pal.cream : pal.dim, live || S.preview ? 0.95 : 1), 'left', false, true, Math.max(40, r.w - 20 - 12));
  if (!DESKTOP) drawBatteryTopWeb(r.x + r.w - 14, r.y + r.h * 0.32, S.deviceBattery, pal);
  addHit('__link', r, { long: 'link', shape: { kind: 'bevel', cut: 12 } });
}

// ------------------------------------------------------------------ buttons
// Static chevrons distinguish one-shot actions from state indicators.

// Monoline symbols in a 32-unit square, cached once per action.
const deckSymbols = {
  v_toggle_landing_system: 'M4 7h24M16 7v10M10 17h12M10 17v4m12-4v4M7 24a3 3 0 1 0 6 0a3 3 0 1 0-6 0M19 24a3 3 0 1 0 6 0a3 3 0 1 0-6 0',
  v_vtol_toggle: 'M16 26V5m-6 6 6-6 6 6M5 14v11m-4-4 4 4 4-4m18-7v11m-4-4 4 4 4-4',
  v_transform_cycle: 'M16 5 3 23l10-3 3 6 3-6 10 3ZM16 11v5M4 6v6l4-6zm24 0v6l-4-6z',
  v_ifcs_vector_decoupling_toggle: 'M13 10H9a6 6 0 0 0 0 12h4m6-12h4a6 6 0 0 1 0 12h-4M10 16h12',
  __mining: 'M4 7q14-6 22 12l-11-7-5-7M16 12 5 27M26 4v6m-3-3h6',
  __salvage: 'M4 11 16 4l12 7-12 7zM4 17l12 7 12-7M4 23l12 7 12-7',
  v_flight_advanced_hud_toggle: 'M3 12V5h8m10 0h8v7m0 8v7h-8m-10 0H3v-7M7 16h5l4 4 4-4h5M16 10v3',
  v_lights: 'M16 6q-12 0-12 10t12 10zM21 10l7-3m-7 9h8m-8 6 7 3',
  v_power_toggle: 'M16 3v12m-6-8a11 11 0 1 0 12 0',
  v_power_toggle_shields:'M16 3 5 7v8q1 9 11 14 10-5 11-14V7zM16 9v13',
  v_power_toggle_thrusters:'M10 4h12l3 14H7zM11 22v4m5-4v8m5-8v4',
  v_power_toggle_weapons:'M6 26 20 5l2 8 6 2-18 9zM5 12l6-8m7 23 6-7',
  v_power_set_on:'M17 3 6 19h9l-1 10 12-17h-9z',
  v_power_set_off:'M5 5l22 22M10 10a10 10 0 0 0 14 14M16 4v7m5-3q7 3 5 12',
  v_open_all_doors:'M4 27V5h24v22M16 5v22M12 16H2l3-3m-3 3 3 3m15-3h10l-3-3m3 3-3 3',
  v_close_all_doors:'M4 27V5h24v22M16 5v22M2 16h10l-3-3m3 3-3 3m21-3H20l3-3m-3 3 3 3',
  v_atc_loading_area_request:'M5 10 16 4l11 6v12l-11 6-11-6zM5 10l11 6 11-6M16 16v12',
  v_light_amplification_toggle:'M2 16q14-20 28 0-14 20-28 0M12 16a4 4 0 1 0 8 0a4 4 0 1 0-8 0',
  __turret:'M6 26h20l-3-8H9zM16 18l6-13m-2 13 6-12',
  v_eject:'M6 20v7h20v-7M16 20V4m-7 7 7-7 7 7',
  v_emergency_exit:'M16 5H5v22h11M12 16h17l-6-6m6 6-6 6',
  v_self_destruct:'M16 3 2 28h28zM16 12v7m0 4v1',
  lock:'M6 14h20v13H6zM10 14V9a6 6 0 0 1 12 0v5M16 19v3',
  unlock:'M6 14h20v13H6zM10 14V9a6 6 0 0 1 12 0M16 19v3',
  target:'M16 5a11 11 0 1 1 0 22 11 11 0 1 1 0-22M16 1v8m0 14v8M1 16h8m14 0h8M15 16h2',
  fallback:'M4 9h24M4 16h24M4 23h24M10 6v6m12 1v6m-9 1v6'
};
const deckPaths = new Map();
function actionGlyphWeb(id, x, y, size, color) {
  const d = deckSymbols[id] || (id.includes('unlock') ? deckSymbols.unlock :
    id.includes('lock') ? deckSymbols.lock : id.startsWith('v_weapon') ? deckSymbols.target : deckSymbols.fallback);
  if (!deckPaths.has(d)) deckPaths.set(d, new Path2D(d));
  ctx.save(); ctx.translate(x - size / 2, y - size / 2); ctx.scale(size / 32, size / 32);
  ctx.strokeStyle = color; ctx.lineWidth = 1.65; ctx.lineJoin = 'round'; ctx.lineCap = 'round';
  ctx.stroke(deckPaths.get(d)); ctx.restore();
}
// One clock for visual state. Only presentation is smoothed, never telemetry
// or command dispatch. Retarget in flight from the last visible position.
const uiMotion = new Map();
function motionTrackWeb(id, target, t, duration = 190, direct = false) {
  let a = uiMotion.get(id);
  if (S.fx.ghost) return a?.value ?? target;
  if (!a) {
    if (uiMotion.size >= 160) uiMotion.delete(uiMotion.keys().next().value);
    uiMotion.set(id, a = { value: target, target, last: t, velocity: 0 });
  }
  const elapsed = t - a.last;
  a.last = t;
  if (direct || elapsed > 450 || elapsed < 0 || !hullMotionWeb()) {
    a.velocity = 0;
    return a.target = a.value = target;
  }
  if (a.target !== target) {
    a.target = target;
    if (duration >= 150) S.fx.uiUntil = Math.max(S.fx.uiUntil || 0, t + duration);
  }
  if (a.value === target && !a.velocity) return target;
  const w = 6.5 / duration;
  const error = a.value - target, c = a.velocity + w * error;
  const decay = Math.exp(-w * elapsed);
  a.velocity = (a.velocity - w * c * elapsed) * decay;
  a.value = target + (error + c * elapsed) * decay;
  if ((a.value - target) * error <= 0 || Math.abs(a.value - target) < 0.0006) {
    a.velocity = 0; a.value = target;
  }
  return a.value;
}
function motionChangeWeb(id, value, t, duration = 220) {
  if (S.fx.ghost || !hullMotionWeb()) return 1;
  let a = uiMotion.get(id);
  if (!a) {
    if (uiMotion.size >= 160) uiMotion.delete(uiMotion.keys().next().value);
    uiMotion.set(id, { label: value, last: t, at: t - duration });
    return 1;
  }
  if (t - a.last > 450 || t < a.last) a.at = t - duration;
  else if (a.label !== value && t - a.at >= duration) {
    a.at = t; S.fx.uiUntil = t + duration;
  }
  a.label = value; a.last = t;
  return fxOutCubic((t - a.at) / duration);
}
/** R8：顶栏左上角信息（页名/系统信息）渐隐渐显切换 —— 旧值向上淡出、新值自下方淡入；顶栏其余元素完全不动。 */
function headerSwapWeb(label, sub, t, key = 'headerMode') {
  const f = S.fx;
  let h = f[key];
  if (!h) h = f[key] = { from: label, fromSub: sub || '', to: label, sub: sub || '', at: t - 400 };
  if (h.to !== label) h = f[key] = { from: h.to, fromSub: h.sub || '', to: label, sub: sub || '', at: t };
  else h.sub = sub || '';
  const age = t - h.at, p = hullMotionWeb() ? clamp01(age / 240) : 1;
  return { from: h.from, fromSub: h.fromSub || '', to: h.to, sub: h.sub || '', e: fxOutCubic(p) };
}
function drawHeaderSwapWeb(x, yTitle, ySub, label, sub, t, maxW, key) {
  const pal = P(), sw = headerSwapWeb(label, sub, t, key), e = sw.e;
  if (e < 0.999 && sw.from && sw.from !== sw.to) {
    const fo = 1 - e;
    fitTxt(T(sw.from), x, yTitle - 5 * e, 25, 12, argb(pal.cream, fo), 'left', true, false, maxW);
    if (sw.fromSub) txt(T(sw.fromSub), x, ySub - 4 * e, 19, argb(pal.mint, 0.96 * fo), 'left', false, true, maxW);
  }
  fitTxt(T(label), x, yTitle + 5 * (1 - e), 25, 12, argb(pal.cream, 0.68 + 0.32 * e), 'left', true, false, maxW);
  txt(T(sub), x, ySub + 4 * (1 - e), 19, argb(pal.mint, 0.96 * e), 'left', false, true, maxW);
}
function motionChoiceWeb(key, on, pressed, r, accent, t, base = P().panel, border = P().line2) {
  const pal = P();
  const mix = motionTrackWeb('choice:' + key, +on, t);
  const touch = motionTrackWeb('touch:' + key, +pressed, t, pressed ? 78 : 170);
  const bg = mixColor(mixColor(base, pal.panel2, touch), mixColor(pal.panel2, accent, 0.24), mix);
  bevelBox(r.x, r.y, r.w, r.h, 12, argb(bg, 0.95),
    argb(mixColor(border, accent, mix), 0.60 + 0.35 * mix), 1.3 + 0.9 * mix);
  return mix;
}
function motionWheelWeb(field, delta) {
  const from = S[field] || 0, wheel = S.fx.wheel;
  const target = (wheel?.field === field ? wheel.target : from) + delta;
  const max = S[field + 'Max'] || 0;
  if (!hullMotionWeb()) { S[field] = clamp(target, 0, max); return; }
  S.fx.wheel = { field, from, at: Date.now(), target: clamp(target, 0, max) };
  S.fx.uiUntil = S.fx.wheel.at + 210;
}
function advanceWheelWeb(t) {
  const a = S.fx.wheel;
  if (!a) return;
  const open = a.field === 'setScroll' ? S.overlays.settings && S.setTab === 3 : S.overlays.cust;
  if (!open || S.down || S.custDrag) { S.fx.wheel = null; return; }
  const p = hullMotionWeb() ? fxOutCubic((t - a.at) / 210) : 1;
  S[a.field] = a.from + (a.target - a.from) * p;
  if (p >= 1) S.fx.wheel = null;
}
const softBandsWeb = new Map();
function softBandWeb(color, vertical) {
  const key = color + ':' + vertical;
  if (softBandsWeb.has(key)) return softBandsWeb.get(key);
  const layer = hullCanvasWeb(vertical ? 2 : 160, vertical ? 112 : 10);
  const g = layer.getContext('2d');
  const band = g.createLinearGradient(0, 0, vertical ? 0 : 160, vertical ? 112 : 0);
  band.addColorStop(0, argb(color, 0));
  band.addColorStop(0.48, argb(color, 1));
  band.addColorStop(0.52, argb(color, 1));
  band.addColorStop(1, argb(color, 0));
  g.fillStyle = band;
  if (vertical) g.fillRect(0, 0, 2, 112);
  else {
    g.globalAlpha = 0.12; g.fillRect(0, 0, 160, 10);
    g.globalAlpha = 0.22; g.fillRect(0, 2, 160, 6);
    g.globalAlpha = 1; g.fillRect(0, 4, 160, 2);
  }
  if (softBandsWeb.size >= 16) softBandsWeb.delete(softBandsWeb.keys().next().value);
  softBandsWeb.set(key, layer);
  return layer;
}
function edgeLightWeb(x, y, w, u, color, strength, reverse) {
  if (u <= 0 || u >= 1 || strength <= 0 || w < 20) return;
  const at = fxSmooth(u), half = w * 0.30;
  const cx = x + (reverse ? 1 - at : at) * w;
  const l = Math.max(x, cx - half), r = Math.min(x + w, cx + half);
  ctx.save();
  ctx.globalAlpha *= strength * Math.sin(u * Math.PI);
  ctx.drawImage(softBandWeb(color, false), 80 + (l - cx) * 80 / half, 0, (r - l) * 80 / half, 10,
    l, y - 5, r - l, 10);
  ctx.restore();
}
function rimLightWeb(cx, cy, r, angle, dir, length, strength, color) {
  if (strength < 0.01 || r <= 0) return;
  const a = angle * 180 / Math.PI, span = length * 180 / Math.PI;
  const hot = mixColor(color, P().cream, 0.64);
  arcDeg(cx, cy, r, a - (dir > 0 ? span * 0.56 : 0), span * 0.56, argb(color, strength * 0.12), 8);
  for (let i = 0; i < 10; i++) {
    const k = 1 - i / 10;
    const start = a - dir * (i + (dir > 0 ? 1 : 0)) * span / 10;
    arcDeg(cx, cy, r, start, span / 10 + 0.08, argb(mixColor(color, hot, k), strength * k * k), 2.4);
  }
  dotWeb(cx + Math.cos(angle) * r, cy + Math.sin(angle) * r, 2.15, argb(P().cream, strength));
}
const HOLD_ACTION_WEBS = { v_self_destruct: 1, v_eject: 1 };
// ===== 17.0.6-Alpha1261227_7-r19：自定义组合键（严格禁止宏：不保存/不执行任何自动延时序列） =====
function comboKeysWeb(m) {
  // r20：便捷离船 / 起飞准备重构为横排滑动组合键（每个子键只发一个官方动作，无任何自动定时序列）
  const rid = typeof m === 'string' ? m : (m && m.id);
  if (rid === '__disembark') return ['__disc_doors', '__disc_power', '__disc_exit'];
  if (rid === '__takeoff_prep') return ['__to_doors', '__to_atc'];
  if (!m || !Array.isArray(m.keys)) return [];
  const out = [];
  for (const k of m.keys) {
    if (typeof k !== 'string' || !k) continue;
    if (k === '__macro_entry' || k.indexOf('__macro:') === 0 || k === 'v_power_set_on' || k.indexOf('__start') === 0) continue;
    out.push(k); if (out.length >= 3) break;
  }
  return out;
}
function comboDisplayNameWeb(keys) {
  const a = (keys || []).map(k => actionLabel(k) || k).filter(Boolean);
  return (a.join('+') || '自定义组合键').slice(0, 12);
}
function fireComboKeyWeb(keyId) {
  if (!keyId || dangerActionWeb(keyId) || keyId === '__macro_entry' || String(keyId).startsWith('__macro:')) return;
  const map = {
    __start_power:pickPowerStartActionWeb,
    __start_thr:() => {
      if (!S.snap?.hasPower || S.snap.enginesKnown === false || S.snap.pwThr !== false) return '';
      if (S.actions.has('v_power_set_thrusters_on')) return 'v_power_set_thrusters_on';
      if (S.snap?.hasPower && S.snap.pwThr === false && S.actions.has('v_power_toggle_thrusters')) return 'v_power_toggle_thrusters';
      return '';
    },
    __disc_doors:()=>'v_open_all_doors', __disc_power:pickEngineOffWeb, __disc_exit:pickSeatExitWeb,
    __to_doors:()=>'v_close_all_doors', __to_atc:()=>'v_atc_request'
  };
  const act = Object.hasOwn(map, keyId) ? map[keyId]() : keyId;
  if (!act) { notifyEssential(webText('请核实当前状态，未发出','Check current state · Not sent'), true); return; }
  fireAction(act);
}
function drawComboButtonWeb(id, r, opts) {
  opts = opts || {};
  const pal = P(), m = macroByIdWeb(id), keys = comboKeysWeb((id === '__disembark' || id === '__takeoff_prep') ? id : m), customTile = !!opts.customTile;
  const t = S.lastNow || Date.now();
  const cut = Math.min(18, Math.min(r.w, r.h) * 0.12);
  const outerPts = bevelPtsWeb(r.x, r.y, r.w, r.h, cut);
  const dropHover = !!opts.hover;   // 只在自定义器拖拽悬停目标时出现（不是鼠标 hover）
  ctx.save();
  if (opts.lifted) ctx.globalAlpha *= 0.46;
  // 17.0.6-r6：组合键外形 = 通用大按键（同一倒角 / 尺寸 / 描边；暖色底标识组合键）。
  // 不再为每个子键绘制独立边框 / 分割线 / 重复线，整键只有一条外轮廓。
  bevelPath(r.x, r.y, r.w, r.h, cut);
  ctx.fillStyle = argb(mixColor(pal.panel2, pal.hot, 0.30), 0.94);
  ctx.fill();
  ctx.strokeStyle = argb(dropHover ? lighten(pal.mint, 0.30) : lighten(pal.hot, 0.16), opts.lifted ? 0.45 : 0.94);
  ctx.lineWidth = dropHover ? 2.5 : 1.8; ctx.lineJoin = 'round'; ctx.stroke();
  ctx.save(); bevelPath(r.x, r.y, r.w, r.h, cut); ctx.clip();
  if (!opts.lifted) {
    // 缓慢扫光（保留新星盒的流光动效）
    const gph = fxFrac(t / 1750 + (String(id).length % 5) * 0.13), gx = r.x - 30 + (r.w + 58) * gph;
    try {
      const wg = ctx.createLinearGradient(gx - 34, 0, gx + 34, 0);
      wg.addColorStop(0, 'rgba(255,226,150,0)'); wg.addColorStop(0.5, 'rgba(255,238,190,0.24)'); wg.addColorStop(1, 'rgba(255,226,150,0)');
      ctx.fillStyle = wg; ctx.fillRect(gx - 34, r.y, 68, r.h);
    } catch (_) {}
  }
  const n = keys.length;
  const cells = [];
  if (!n) {
    fitTxt(T('自定义组合键'), r.x + r.w / 2, r.y + r.h / 2 + 1, Math.min(24, r.h * 0.30), 11, argb(pal.cream, 0.90), 'center', true, false, r.w - 24);
  } else {
    const segW = r.w / n;
    const fs = Math.min(25, Math.max(11, r.h * 0.34));   // 与 Android drawComboBtn 同字号公式
    // 1) 按住的子键只做柔和底色高亮 + 危险动作底部红色进度条（不产生单元格边框/描边）。
    for (let i = 0; i < n; i++) {
      const k = keys[i], x = r.x + i * segW;
      const pressed = !customTile && S.comboPress && S.comboPress.slotKey === opts.hitKey && S.comboPress.idx === i;
      if (!pressed) continue;
      rr(x + 3, r.y + 4, segW - 6, r.h - 8, 10, argb(mixColor(pal.hot, pal.bg, 0.34), 0.46));
      if (dangerActionWeb(k)) {
        const hp = S.holdPress?.idx === i && S.holdPress?.id === k ? S.holdPress : null;
        const progress = hp ? clamp01((performance.now() - hp.at) / DANGER_HOLD_MS) : 0;
        if (progress > 0) rr(x + 7, r.y + r.h - 14, Math.max(2, (segW - 14) * progress), 5, 2, argb(pal.red, 1));
      }
    }
    // 2) 分段斜线：画在按键内部等分处（三键两道 / 两键一道中线 / 单键无），微向右倾斜（底左 → 顶右）。
    //    倾斜量与 Android drawComboBtn 一致：clamp(min(w*0.055, h*0.13), 5, 12)。
    if (n > 1) {
      const lean = Math.max(5, Math.min(12, Math.min(r.w * 0.055, r.h * 0.13)));
      for (let i = 1; i < n; i++) {
        const bx = r.x + r.w * i / n;
        line(bx - lean / 2, r.y + r.h - 8, bx + lean / 2, r.y + 8, argb(lighten(pal.hot, 0.36), 0.60), 2.0);
      }
    }
    // 3) 标签位于各段中央
    for (let i = 0; i < n; i++) {
      const k = keys[i], x = r.x + i * segW, cxi = x + segW / 2;
      const lab = actionLabel(k) || k;
      fitTxt(T(lab), cxi, r.y + r.h / 2 + 1, fs, Math.max(8, Math.min(12, r.h * 0.18)),
        argb(pal.cream, 0.98), 'center', true, false, Math.max(12, segW - 16));
      cells.push({ x: x, y: r.y, w: segW, h: r.h, keyId: k, idx: i });
    }
  }
  ctx.restore();
  // 命中区沿用整键倒角外形（hover 的低亮填充由 drawHoverFrameWeb 按 outerPts 绘制，不画方框/描边）。
  if (customTile && opts.hitKey) {
    addHit(opts.hitKey, { x: r.x, y: r.y, w: r.w, h: r.h }, { custTile: 1, pageY: opts.pageY, tilePos: -1, shape: { kind: 'poly', pts: outerPts } });
  } else if (opts.hitKey && n) {
    for (const c of cells) addHit(opts.hitKey, { x: c.x, y: c.y, w: c.w, h: c.h }, { ...(opts.hitExtra || {}), combo: { macroId: id, keyId: c.keyId, idx: c.idx }, shape: { kind: 'poly', pts: outerPts } });
    if (S.comboCells) S.comboCells[opts.hitKey] = cells;
  } else if (opts.hitKey) {
    addHit(opts.hitKey, { x: r.x, y: r.y, w: r.w, h: r.h }, { ...(opts.hitExtra || {}), shape: { kind: 'poly', pts: outerPts } });
  }
  if (dropHover) {
    ctx.save();
    bevelPath(r.x, r.y, r.w, r.h, cut);
    ctx.strokeStyle = argb(lighten(pal.mint, 0.40), 0.95); ctx.lineWidth = 2.6; ctx.lineJoin = 'round'; ctx.stroke();
    brackets(r.x - 5, r.y - 5, r.w + 10, r.h + 10, 18, argb(pal.mint, 0.85), 2);
    ctx.restore();
  }
  ctx.restore();
}
function drawActionButton(id, r, opts) {
  // Fixed control geometry. Only feedback changes on press, hold and state changes.
  opts = opts || {};
  const pal = P();
  const info = btnInfo(id);
  const t = S.lastNow || Date.now();
  const l = r.x, tp = r.y, rw = r.w, bt = r.y + r.h, w = rw, h = r.h;
  if (rw < 2) return;
  const pKey = opts.hitKey || id;
  if (String(id || '').startsWith('__macro:') || id === '__disembark' || id === '__takeoff_prep') {
    drawComboButtonWeb(id, r, { ...opts, hitKey:pKey }); return;
  }
  const pressed = S.pressed === pKey || S.pressed === id;
  // one-shot feedback: ONLY stateless single-response keys (ATC request, loading area, …) flash mint
  // for ~360 ms on tap; stateful toggles already light up by themselves and must not blink.
  const cfAt = !actionHasStateWeb(id) && S.fx.clickFlash ? (S.fx.clickFlash[id] || 0) : 0;
  const cfLeft = cfAt ? 1 - fxBurst(t, cfAt, 380) : 0;   // 1 → 0 over the flash
  const flashing = cfLeft > 0.002;
  const avail = info.available !== false;
  const dimmed = opts.dimmed;
  const pending = !!S.actionPending?.[id], failRec = S.actionFail?.[id];
  const failed = failRec && t - failRec.at < 1100;
  const state = avail ? (pending ? 3 : (info.state | 0)) : 0;
  const lit = state === 1 || state === 2;
  // 17.0.6-Alpha1261231_3：侧键描边 / 点亮改跟强调色（中心圈色 pal.mint：自定义主题开 = 自定义强调色、
  // 关 = 品牌强调色）；点缀色（第三槽）只接管特殊按键（组合键 / 一键启动 → pal.hot，见 drawComboButtonWeb /
  // drawStartWeb）—— 与 APK drawBtn(sideCol) #2 同口径。老 T01「侧键跟第三主题色」口径作废；
  // opts.tertiary 与 tertiaryThemeColorWeb 仅保留兼容（不再改变侧键颜色）。
  const tCol = 0;
  const hot = state === 2 ? pal.hot : (tCol || pal.mint);
  const cut = opts.cut === undefined ? Math.min(18, Math.min(w, h) * 0.12) : opts.cut;
  const primary = !!opts.primary;
  const oneShot = opts.oneShot !== undefined ? !!opts.oneShot : (id !== '__settings' && !HOLD_ACTION_WEBS[id]);
  const hold = !!opts.hold;
  const hp = dangerActionWeb(id) && S.holdPress?.slotKey === pKey && S.holdPress.id === id && S.holdPress.active ? S.holdPress : null;
  const isLedgerKey = id === '__ledger';
  const ledgerGold = 0xFFFFD24A;
  const accent = hp || failed ? pal.red : isLedgerKey ? ledgerGold : id === '__mineral_calc' ? MINERAL_PURPLE_WEB : state === 3 || primary ? pal.hot : hot;
  const feedback = hullMotionWeb();
  const tone = hp || HOLD_ACTION_WEBS[id] ? pal.red : accent;
  const side = false; // 17.0.6：所有按键统一 APK 居中排版（保留变量名仅为兼容旧引用）
  const value = avail ? info.value || '' : T('不可用');
  const inset = Math.min(w, h) * 0.115;
  const radius = Math.min(19, inset + 3);
  const key = pKey + '/' + id;
  const change = motionChangeWeb('btn:' + key, state + '/' + value, t);
  const light = motionTrackWeb('lit:' + key, +lit, t, 226);
  const release = motionTrackWeb('press:' + pKey, +pressed, t, pressed ? 65 : 165);
  const tap = fxBurst(t, S.fx.press[pKey], 214);
  if (tap < 1 && feedback) S.fx.uiUntil = Math.max(S.fx.uiUntil || 0, S.fx.press[pKey] + 335);
  const push = feedback ? Math.max(release, tap < 1 ? Math.sin(Math.PI * Math.sqrt(tap)) * 0.78 : 0) : +pressed;
  const flash = flashing ? (feedback ? cfLeft : 1) : 0;
  // Original bright fills use dark ink. Keep layout and feedback independent of state.
  const busy = state === 3;
  const warm = motionTrackWeb('warm:' + key, +(state === 2), t, 180);
  const signal = mixColor(tCol || pal.mint, pal.hot, warm);
  const strength = Math.max(light, flash);
  const idle = lighten(pal.panel2, 0.06 + push * 0.06);
  let base = hp ? pal.red : busy ? pal.hot : !avail ? pal.panel :
    mixColor(idle, lighten(signal, flashing ? 0.48 : 0.52), strength);
  const alpha = hp ? 0.32 : busy ? 0.18 + (feedback ? 0.067 * Math.sin(t / 121) : 0) :
    !avail ? 150 / 255 : (opts.solid ? 1 : (215 + 40 * push + 17 * strength * (1 - push)) / 255);
  let edge = hp || busy ? tone : !avail ? pal.line :
    mixColor(mixColor(pal.line2, lighten(pal.mint, 0.2), push), lighten(signal, 0.25), strength);
  // 17.0.6-Alpha1261231_3：T01 的「描边掺第三主题色」随侧键改跟强调色作废（tCol 恒 0，无掺混）。
  if (tCol && !hp && !busy) edge = mixColor(edge, tCol, 0.45);
  // 17.0.6：申请降落/起飞（primary）键配色对齐 APK——未点亮时使用 HOT 边框 + HOT 填充色。
  const primaryIdle = primary && avail && !lit && !busy && !hp;
  if (primaryIdle) {
    base = mixColor(pal.panel2, pal.hot, 0.28 + 0.06 * push);
    edge = mixColor(pal.hot, pal.cream, 0.12);
  }
  if (isLedgerKey) {
    const gl = 0.5 + 0.5 * Math.sin(t / 300);
    base = mixColor(pal.panel2, ledgerGold, 0.26 + 0.10 * gl + 0.06 * push);
    edge = mixColor(ledgerGold, pal.cream, 0.18 * gl);
  }
  if (hp) opts._holdProg = clamp01((performance.now() - hp.at) / DANGER_HOLD_MS);
  ctx.save();
  if (dimmed) ctx.globalAlpha *= 0.24;
  if (push) {
    ctx.translate(l + w / 2, tp + h / 2);
    ctx.scale(1 - 0.015 * push, 1 - 0.022 * push);
    ctx.translate(-l - w / 2, -tp - h / 2);
  }
  const roll=opts.roll;
  if(!roll || roll.shell){
    const blend=roll?fxSmooth((roll.w-.50)*2):1;
    const shellFill=argb(blend===1?base:mixColor(idle,base,blend),phaseMix(.84,alpha,blend));
    // 统一 APK 式倒角（不再区分侧栏/底栏圆角）
    bevelPath(l,tp,w,h,cut);ctx.fillStyle=shellFill;ctx.fill();
    ctx.strokeStyle=argb(blend===1?edge:mixColor(pal.line2,edge,blend),avail?.90+.10*Math.max(push,strength):.745);
    ctx.lineWidth=1.8+.8*Math.max(push,strength);ctx.lineJoin='round';ctx.stroke();
  }
  rollContentWeb(r,roll);
  if (feedback && !dimmed && avail && !hp && !S.fx.ghost && !HOLD_ACTION_WEBS[id]) {
    const phase = fxBurst(t, S.fx.press[pKey], 335);
    const lightInk = strength > 0.41 ? ink() : mixColor(pal.mint, pal.cream, 0.5);
    edgeLightWeb(l + radius, tp + 1, w - 2 * radius, phase, lightInk, 0.91, false);
    if (phase < 1) edgeLightWeb(l + radius, bt - 1, w - 2 * radius, phase, lightInk, 0.50, true);
    else if (opts.turn && !opts.turn.old) {
      edgeLightWeb(l + radius, tp + 1, w - 2 * radius, opts.turn.alpha, lightInk, 0.46, opts.turn.dir < 0);
    }
  }

  const inverted = !busy && !hp && avail && strength >= 0.41 && (!roll || roll.w>.73);
  const text = argb(!avail ? pal.dim2 : inverted ? ink() : pal.cream, 1);
  const quiet = argb(!avail ? pal.dim2 : inverted ? ink() : pal.dim, inverted ? 0.84 : 0.95);
  const lamp = argb(inverted ? ink() : busy || hp ? tone : pal.dim2, inverted ? 0.85 : 0.78);
  const lift = 5 * (1 - change);
  const statusInk = argb(!avail ? pal.dim2 : inverted ? ink() : busy || hp ? tone : primaryIdle ? pal.hot : pal.dim, 0.62 + 0.28 * change);
  // 17.0.6：全部按键统一 APK 居中排版；字号按 APK 公式放大（并自动缩小以不撞边框）。
  const cx = l + w / 2;
  const hasValue = !!value;
  const labelSize = Math.min(w * 0.115, Math.min(h * 0.30, 40));
  const valSize = Math.min(w * 0.085, Math.min(h * 0.22, 26));
  const enSize = Math.min(w * 0.045, 14);
  const yLabel = hasValue ? tp + h * 0.44 : tp + h * 0.52;
  fitTxt(info.cn, cx, yLabel, labelSize, Math.max(11, labelSize * 0.64), text, 'center', true, false, Math.max(40, w - 22));
  if (hasValue) fitTxt(value, cx, tp + h * 0.70 + lift, valSize, Math.max(10, valSize * 0.68), primaryIdle ? argb(pal.hot, 0.98) : statusInk, 'center', true, false, Math.max(40, w - 20));
  else if (avail && oneShot && !hold && !S.fx.ghost) {
    // 无状态的一次性动作：保留 APK 的流动雪佛龙（不占文字空间）
    chevronsFlowWeb(cx, tp + h * 0.68, 1, 3, Math.max(5, valSize * 0.34), argb(inverted ? ink() : primaryIdle ? pal.hot : pal.cream, 0.86), Math.max(1.8, valSize * 0.13), feedback ? t : 525, 1500);
  }
  fitTxt(info.en, cx, bt - 12, enSize, Math.max(8, enSize * 0.74), quiet, 'center', false, true, Math.max(40, w - 18));
  if (HOLD_ACTION_WEBS[id] || hold) fitTxt('HOLD', l + Math.max(10, cut) + 4, tp + 17, Math.min(12, h * 0.11), 8, argb(pal.red, 1), 'left', true, true, 46);
  if (avail && state === 3) {
    const spin = feedback ? (t % 1000) * Math.PI / 500 : -Math.PI / 2;
    const ox = l + w - 20 - cut * 0.4, oy = tp + 20 + cut * 0.2, rr0 = 8.5;
    arc(ox, oy, rr0, 0, Math.PI * 2, argb(pal.hot, 70 / 255), 2.2);
    arc(ox, oy, rr0, spin, spin + 100 * Math.PI / 180, argb(pal.hot, 1), 2.8);
    arc(ox, oy, rr0, spin + 100 * Math.PI / 180, spin + 150 * Math.PI / 180, argb(pal.hot, 130 / 255), 2.8);
  }
  if ((hold && opts.progress > 0) || (opts._holdProg > 0)) {
    const prg = opts._holdProg > 0 ? opts._holdProg : opts.progress;
    rr(l + 10, bt - 26, (w - 20) * prg, 8, 3, argb(pal.red, 240 / 255));
    rr(l + 10 + (w - 20) * prg, bt - 26, (w - 20) * (1 - prg), 8, 3, argb(pal.panel2, 120 / 255));
  }
  // hover ring keeps the desktop mouse affordance (与 APK 倒角边框同一路径)
  if (opts.hover) { bevelPath(l, tp, w, h, cut); ctx.strokeStyle = argb(pal.mint, 1); ctx.lineWidth = 2.5; ctx.lineJoin = 'round'; ctx.stroke(); }
  ctx.restore();
  if (opts.hitKey) addHit(opts.hitKey, r, Object.assign({ shape: { kind: 'bevel', cut } }, opts.hitExtra || {}));
}
function drawEmoteButton(id, r, idx, page, opts) {
  opts = opts || {};
  const pal = P();
  if (!id) {
    if(opts.roll&&!opts.roll.shell)return;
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
  const pressed = motionTrackWeb('emote:' + id, +pr, S.lastNow, pr ? 72 : 186);
  if (pressed) fill = argb(mixColor(fav ? mixColor(pal.panel2, pal.hot, 0.20) : mixColor(pal.panel2, pal.panel, 0.35),
    mixColor(pal.panel2, pal.mint, 0.22), pressed), 0.90 + 0.06 * pressed);
  ctx.save();
  if (dragSrc) ctx.globalAlpha *= 0.22;
  if(!opts.roll || opts.roll.shell){
  if (fav && avail) bevelBox(r.x - 2.5, r.y - 2.5, r.w + 5, r.h + 5, 13, null, argb(pal.hot, 0.34), 4.5);
  bevelBox(r.x, r.y, r.w, r.h, 11, fill, hover ? argb(lighten(pal.mint, 0.45), 0.98) : stroke, hover ? 3 : (fav && avail ? 2.2 : 1.6));
  if (fav && avail) rr(r.x + 2, r.y + r.h - 6, r.w - 4, 3, 1.5, argb(pal.hot, 0.78));
  if (hover) { ctx.shadowColor = argb(pal.mint, 0.85); ctx.shadowBlur = 0; bevelBox(r.x, r.y, r.w, r.h, 11, null, argb(pal.mint, 0.95), 2); ctx.shadowBlur = 0; brackets(r.x - 4, r.y - 4, r.w + 8, r.h + 8, 16, argb(pal.mint, 0.95), 2); }
  }
  rollContentWeb(r,opts.roll);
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
  addHit('emote:' + id, r, { long: 'emote', emoteIdx: idx, emotePage: page, shape: { kind: 'bevel', cut: 11 } });
}
function pageDots(cx, cy, n, cur) {
  // 17.0.6: player-mode indicator dots must stay visible after page turns (no transient fade-out).
  const pal = P(), gap = 16, w = gap * 0.70, curI = clamp(cur | 0, 0, n - 1);
  for (let i = 0; i < n; i++) { const x = cx + (i - (n - 1) / 2) * gap; rr(x - w / 2, cy - 1.5, w, 3, 1.5, argb(pal.line2, 0.66)); }
  const hx = cx + (curI - (n - 1) / 2) * gap;
  rr(hx - w / 2, cy - 1.5, w, 3, 1.5, argb(pal.mint, 1));
}

// ------------------------------------------------------------------ side columns
function drawSides(s, t, md, page, turn, lane = 0) {
  const ids = sideIds(md, page);
  for (let i = lane > 0 ? 4 : 0; i < (lane < 0 ? 4 : 8); i++) {
    const r = i < 4 ? L.left[i] : L.right[i - 4], id = ids[i];
    if (md !== 'ship') {
      drawEmoteButton(id, r, i, page, { turn, hover: S.emoteDrag && S.emoteDrag.hoverMode === 'slot' && S.emoteDrag.hoverIdx === i });
    } else if (id) {
      // 17.0.6-Alpha1261231_3：侧键列改跟强调色（自定义主题开 = 自定义强调色，关 = 品牌强调色）；底部按键、玩家模式不变。
      drawActionButton(id, r, { turn, tertiary: true, hitKey: 'slot:ship:' + i, hitExtra: { long: 'slot', slotIdx: i, slotMode: 'ship', slotPage: page } });
    } else drawEmptySlot(r);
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
    // R8：单面护盾同样以顶部为中心向两端对称展开/收缩。
    const mid = -Math.PI / 2, half = Math.PI * f, a0 = mid - half, a1 = mid + half;
    if (f > 0.004) {
      arc(cx, cy, r, a0, a1, argb(pal.mint, 0.9), 7);
      circle(cx + Math.cos(a0) * r, cy + Math.sin(a0) * r, 3.6, argb(lighten(pal.mint, 0.65), 0.95));
      circle(cx + Math.cos(a1) * r, cy + Math.sin(a1) * r, 3.6, argb(lighten(pal.mint, 0.65), 0.95));
    }
    ripple(0, -Math.PI / 2 - Math.PI * clamp01(shieldFrac), -Math.PI / 2 + Math.PI * clamp01(shieldFrac));
  } else {
    const total = 360 / n, gapDeg = 8;
    for (let i = 0; i < n; i++) {
      const a0 = (startDeg + i * total + gapDeg / 2) * Math.PI / 180;
      const a1 = (startDeg + i * total + total - gapDeg / 2) * Math.PI / 180;
      const f = tween(i, clamp01(faces[i]));
      arc(cx, cy, r, a0, a1, argb(pal.line2, 0.35), 7);
      if (f > 0.004) {
        // R8：每个护盾面以扇区中心为轴，两端向中间减少 / 中间向两端增加（对称双向变化）。
        const mc = (a0 + a1) / 2, mh = (a1 - a0) * f / 2, fa0 = mc - mh, fa1 = mc + mh;
        const fc = argb(f < 0.3 ? pal.yellow : pal.mint, 0.95);
        arc(cx, cy, r, fa0, fa1, fc, 7);
        circle(cx + Math.cos(fa0) * r, cy + Math.sin(fa0) * r, 3.2, argb(lighten(f < 0.3 ? pal.yellow : pal.mint, 0.6), 0.95));
        circle(cx + Math.cos(fa1) * r, cy + Math.sin(fa1) * r, 3.2, argb(lighten(f < 0.3 ? pal.yellow : pal.mint, 0.6), 0.95));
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
  // 17.0.6 v3 (user / Android drawShipTitle): only the ship name stays above the emblem.
  // The Android title dropped every sub-line (shield-type tag, ground-vehicle tag, maker/class);
  // keep the Web port in lockstep — size 27, min 17, baseline at 46% of the above band.
  const title = s.seatOnly ? '载具' : (s.shipName == null ? '' : String(s.shipName).replace(/\n/g, '  ·  '));
  // 17.0.6: when the star bar expands downward, push the ship title slightly down so it stays readable.
  const _starGrow = fxOutCubic(clamp01(Number((S.fx.star || {}).grow) || 0));
  const ty = ab.y + ab.h * 0.46 - 9.2 + _starGrow * 16;
  fitTxt(T(title), cx, ty, 27, 17, argb(pal.cream, 0.96), 'center', true, true, (L.logoSize || 300) + 60);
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
function textGlowWeb(str, x, y, size, color, glow, cond) {
  const s = String(str);
  ctx.save();
  ctx.font = font(size, true, cond !== false); ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
  ctx.lineJoin = 'round'; ctx.lineWidth = size * 0.09; ctx.strokeStyle = glow; ctx.strokeText(s, x, y);
  ctx.fillStyle = color; ctx.fillText(s, x, y);
  ctx.restore();
}
// Soft gradients need no full-resolution raster. Cache one sprite per use,
// independent of the presentation canvas, including when the radius animates.
const EMB = { radar: null, menu: null };
function radialSpriteWeb(slot, key, paint) {
  let item = EMB[slot];
  if (!item || item.key !== key) {
    const image = hullCanvasWeb(384, 384), g = image.getContext('2d');
    const ramp = g.createRadialGradient(192, 192, 0, 192, 192, 192);
    paint(ramp);
    g.fillStyle = ramp;
    g.fillRect(0, 0, 384, 384);
    EMB[slot] = item = { key, image };
  }
  return item.image;
}
function emblemHalo(pal) {
  return radialSpriteWeb('radar', pal.mint, g => {
    g.addColorStop(0, argb(pal.mint, 62 / 255));
    g.addColorStop(0.6, argb(pal.mint, 20 / 255));
    g.addColorStop(1, argb(pal.mint, 0));
  });
}
function drawEmblemRings(cx, cy, size, t, gain, pal, opt) {
  opt = opt || {};
  const motion = hullMotionWeb();
  const beat = motion ? 0.5 + 0.5 * Math.sin(t / 720) : 0.5;
  // Player mode: the halo also beats with the R-wave of the on-screen ECG.
  let hbPulse = 0;
  const ps = opt.player ? (S.preview ? (S._demo || (S._demo = demoSnapshot())) : S.snap) : null;
  const hbOn = !!(opt.player && !opt.splash && ps && ps.hasHeart && ps.pHeart > 0 && !heartStoppedWeb(ps));
  if (hbOn && motion) {
    const ph = fxFrac((t % 600000) / 60000 * ps.pHeart);
    const d = (ph - 0.335) / 0.055;
    hbPulse = Math.exp(-0.5 * d * d);
  }
  // 17.0.6：中心圈 = APK 旧雷达动态（halo 呼吸 + 0.41/0.50 环 + 72 刻度 + 4 圈扩散脉冲 + 18 片扫描
  // 余辉 + 扫描线/彗星头/短拖尾 + 反向 12 段断环 + 内环）。MFD 表盘 / conic 雷达 / 距离环全部不再使用。
  ctx.save();
  ctx.globalAlpha *= clamp01((120 + 95 * beat + 70 * hbPulse) * gain / 255);
  const radius = size * 0.62;
  ctx.drawImage(emblemHalo(pal), cx - radius, cy - radius, radius * 2, radius * 2);
  ctx.restore();
  const outer = size * 0.50;
  circle(cx, cy, size * 0.41, null, argb(pal.mint, 44 * gain / 255), 1.1);
  circle(cx, cy, outer, null, argb(pal.mint, 72 * gain / 255), 1.2);
  // 72 ticks batched into two paths (major / minor): identical pixels, 2 strokes instead of 72.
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
  // Four expanding pulse rings, each with a soft wide halo.
  for (let i = 0; i < 4; i++) {
    const ph = ((t / 7200) + i / 4) % 1;
    const R = size * (0.335 + 0.165 * ph);
    const alpha = Math.floor(190 * Math.pow(1 - ph, 1.6) * gain);
    if (alpha <= 2) continue;
    circle(cx, cy, R, null, argb(pal.mint, alpha / 255), 1.7);
    circle(cx, cy, R + 2.5, null, argb(pal.mint, (alpha / 4) / 255), 4.5);
  }
  // Radar sweep: 18 fading slices + scan line + comet head + short trails. Static at 0 without motion.
  const sweep = motion ? ((t / 9500) % 1) * 360 : 0;
  const rSweep = size * 0.33, slices = 18;
  for (let k = 0; k < slices; k++) {
    const f = (k + 1) / slices;
    arcDeg(cx, cy, rSweep, sweep - 78 + (k * 78 / slices), 78 / slices + 0.6,
      argb(pal.mint, 58 * f * f * gain / 255), 2);
  }
  const la = sweep * Math.PI / 180;
  line(cx + Math.cos(la) * size * 0.14, cy + Math.sin(la) * size * 0.14,
    cx + Math.cos(la) * outer, cy + Math.sin(la) * outer, argb(pal.sky, 115 * gain / 255), 1.2);
  dotWeb(cx + Math.cos(la) * outer, cy + Math.sin(la) * outer, 2.6,
    argb(lighten(pal.sky, 0.45), 190 * gain / 255));
  arcDeg(cx, cy, rSweep, sweep - 16, 16, argb(lighten(pal.mint, 0.4), 170 * gain / 255), 2.6);
  arcDeg(cx, cy, rSweep, sweep - 36, 20, argb(pal.mint, 80 * gain / 255), 2);
  // Counter-rotating broken ring just inside the ticks.
  const orbit = -((t / 16000) % 1) * 360;
  for (let i = 0; i < 12; i++) {
    const al = (i % 3 === 0) ? 92 : 40;
    arcDeg(cx, cy, size * 0.452, orbit + i * 30, i % 3 === 0 ? 10 : 5, argb(pal.mint, al * gain / 255), 1.8);
  }
  // Heartbeat ring (on-foot only): swells with every R-wave.
  if (hbOn && motion) {
    const ph = fxFrac((t % 600000) / 60000 * ps.pHeart);
    const d = (ph - 0.335) / 0.055, hb = Math.exp(-0.5 * d * d);
    if (hb > 0.02) circle(cx, cy, outer + 6 + 7 * hb, null, argb(pal.pink, 120 * hb * gain / 255), 2.2);
  }
  // Impact shockwave for a hull / life drop or a shield hit.
  let hitAt = Math.max(hullHoloWeb.hitAt || 0, S.fx.hullHitAt || 0);
  for (let i = 0; i < SH.rippleAt.length; i++) hitAt = Math.max(hitAt, SH.rippleAt[i] || 0);
  const hp = motion ? fxBurst(t, hitAt, 560) : 1;
  if (hp < 1) {
    const R = size * (0.34 + 0.32 * fxOutCubic(hp));
    const aa = 210 * (1 - hp) * (1 - hp) * gain;
    if (aa > 2) {
      circle(cx, cy, R, null, argb(pal.red, aa / 255), 3);
      circle(cx, cy, R * 0.93, null, argb(pal.red, (aa / 4) / 255), 8);
    }
  }
  // Inner rings.
  circle(cx, cy, size * 0.325, null, argb(pal.mint, 235 * gain / 255), 2);
  circle(cx, cy, size * 0.298, null, argb(pal.mint, 105 * gain / 255), 1);
}
// ---- raw text helpers (English brand / model / status strings must never go through T()) ----
function rawTxt(str, x, y, size, color, align, bold, cond, baseline) {
  ctx.font = font(size, bold !== false, !!cond);
  ctx.textAlign = align || 'left'; ctx.textBaseline = baseline || 'middle';
  ctx.fillStyle = color; ctx.fillText(String(str), x, y);
}
function rawFitTxt(str, x, y, size, minSize, color, align, bold, cond, maxW, baseline) {
  const s = String(str), w = measureT(s, size, bold, cond);
  const sz = w > maxW ? Math.max(minSize, size * maxW / w) : size;
  rawTxt(s, x, y, sz, color, align, bold, cond, baseline);
}
function splitBrandWordsWeb(words, lines) {
  const n = words.length;
  if (lines <= 1) return [words.join(' ')];
  if (lines > n) return null;
  let best = null, bestW = Infinity;
  const cuts = [];
  for (let i = 0; i < lines - 1; i++) cuts[i] = i + 1;
  for (;;) {
    const parts = [];
    let from = 0;
    for (let i = 0; i < lines; i++) {
      const to = i === lines - 1 ? n : cuts[i];
      parts.push(words.slice(from, to).join(' '));
      from = to;
    }
    let w = 0;
    for (const p of parts) w = Math.max(w, measureT(p, 100, true, true));
    if (w < bestW) { bestW = w; best = parts; }
    let k = lines - 2;
    while (k >= 0) {
      const maxCut = k === lines - 2 ? n - 1 : cuts[k + 1] - 1;
      if (cuts[k] < maxCut) { cuts[k]++; break; }
      cuts[k] = k + 1;
      k--;
    }
    if (k < 0) break;
  }
  return best;
}
/** Manufacturer name inside the splash emblem — Android drawBrandName: at most 3 lines, widest
 *  fit, accent colour with a soft glow and thin rules above/below (splash only, never in the cockpit). */
function drawBrandNameWeb(name, cx, cy, size, pal) {
  if (!name) return;
  const words = String(name).trim().split(/\s+/).filter(Boolean);
  if (!words.length) return;
  const maxH = size * 0.66;
  const maxLines = Math.min(3, words.length);
  let best = null, bestFs = 0;
  for (let lines = 1; lines <= maxLines; lines++) {
    const parts = splitBrandWordsWeb(words, lines);
    if (!parts) continue;
    const maxW = size * (lines === 1 ? 0.92 : (lines === 2 ? 0.80 : 0.70));
    let widest = 0;
    for (const p of parts) widest = Math.max(widest, measureT(p, 100, true, true));
    if (!(widest > 0)) continue;
    const fs = Math.min(maxW * 100 / widest, maxH / (parts.length * 1.16));
    if (fs > bestFs) { bestFs = fs; best = parts; }
  }
  if (!best) return;
  bestFs = Math.min(bestFs, size * 0.30);
  const lh = bestFs * 1.16;
  const y = cy - (best.length - 1) * lh / 2 + bestFs * 0.35;
  const accent = pal.mint;
  for (let i = 0; i < best.length; i++) {
    textGlowWeb(best[i], cx, y + i * lh, bestFs, argb(accent, 1), argb(accent, 70 / 255));
  }
  const rw = Math.min(size * 0.62, bestFs * 4.2);
  const top = cy - (best.length - 1) * lh / 2 - bestFs * 0.72;
  const bot = cy + (best.length - 1) * lh / 2 + bestFs * 0.86;
  line(cx - rw / 2, top, cx + rw / 2, top, argb(accent, 150 / 255), 2);
  line(cx - rw / 2, bot, cx + rw / 2, bot, argb(accent, 150 / 255), 2);
}
/** Shield faces around the emblem — Android drawShields() (1 face bubble / 2 front-back / 4 quadrant). */
const SH = { tw: [0, 0, 0, 0], target: [0, 0, 0, 0], ready: [false, false, false, false], rippleAt: [0, 0, 0, 0], flashAt: 0 };
/** 护盾条颜色：100 → 0 由主题薄荷色平滑渐变到红色。 */
function shieldGradColorWeb(v, pal) {
  const t = 1 - clamp01(Number(v) || 0);
  return mixColor(pal.mint, pal.red, t);
}
/** 载具船体 / 角色生命大数字颜色：100 → 0 由米白平滑渐变到红色。 */
function hullGradColorWeb(v, pal) {
  const t = 1 - clamp01(Number(v) || 0);
  return mixColor(pal.cream, pal.red, t);
}
function shieldFlashWeb(t) {
  if (!SH.flashAt) return 0;
  const age = t - SH.flashAt;
  if (age < 0 || age > 420) return 0;
  return 1 - clamp01(age / 420);
}
function shieldFacesOf(s) {
  if (!s || !s.hasShield) return null;
  const f = s.shieldFaces;
  if (Array.isArray(f) && [1, 2, 4].includes(f.length) && f.every(Number.isFinite)) return f;
  return Number.isFinite(s.shieldLevel) ? [s.shieldLevel] : null;
}

// Screen clockwise from the nose. VehicleShields.faces is front, back, left, right.
const hullQuadrantsWeb = [0, 3, 1, 2];
function faceForArcWeb(n, arcIdx) {
  if (n === 1) return 0;
  if (n === 2) return arcIdx === 0 ? 0 : (arcIdx === 2 ? 1 : -1);
  return n === 4 ? hullQuadrantsWeb[arcIdx] : -1;
}

// Share the instrument policy with the rest of the cockpit. A single game FPS dip must not cut
// an animation in half. Accessibility, power and page visibility take precedence.
function centerMotionWeb(t) {
  // 17.0.6-r7（用户最高优先级）：星盒自身动效只受「页面是否在后台」控制。
  // 不再因游戏 FPS（r6 已移除）、系统 prefers-reduced-motion（Windows 关闭显示动画/WebView2 环境会命中）
  // 或 navigator.getBattery 低电量而停掉星动栏/中心圈/切页/浮层/语音环动效。
  // 旧变量 hullHoloWeb.lowBattery / .reduced 与监听保留（其它代码可能读取），但不再参与判断。
  // 真实开销仍由主循环 costAvg 看门狗 + 质量降档 + motionBurstWeb 的 60Hz 限帧约束。
  return !document.hidden;
}

function centerPulseWeb(age) {
  if (age < 0 || age >= 300) return 0;
  return age < 60 ? fxSmooth(age / 60) : 1 - fxSmooth((age - 60) / 240);
}

function drawShieldsAndroid(cx, cy, size, t, s, pal) {
  const faces = shieldFacesOf(s);
  const offline = isNavCruise(s) || (s.hasPower && (!s.pwShld || !s.pwEmit));
  const motion = centerMotionWeb(t) && !offline;
  if (!faces || SH.count !== faces.length || !motion || t < SH.last || t - SH.last > 500) {
    SH.ready.fill(false);
    SH.rippleAt.fill(0);
  }
  if (!faces) return;
  SH.count = faces.length;
  const dt = Math.max(0, t - (SH.last || t));
  SH.last = t;
  for (let i = 0; i < faces.length; i++) {
    const v = clamp01(faces[i]);
    const prevV = SH.target[i];
    // 每次护盾减少都触发整条护盾条闪烁（不设 300ms 节流）；同时保留分盾面 300ms 波纹。
    if (SH.ready[i] && v < prevV - 0.0002) {
      SH.flashAt = t;
      if (v < prevV - 0.012 && (!SH.rippleAt[i] || t - SH.rippleAt[i] >= 300)) SH.rippleAt[i] = t;
    }
    if (v > prevV) SH.rippleAt[i] = 0;
    SH.target[i] = v;
    const decay = Math.exp(-dt / (v > SH.tw[i] ? 48 : 36));
    SH.tw[i] = SH.ready[i] ? v + (SH.tw[i] - v) * decay : v;
    if (Math.abs(SH.tw[i] - v) < 0.001) SH.tw[i] = v;
    SH.ready[i] = true;
  }
  // 17.0.6：回到 EXE 基线几何（Android drawShields）：r = size*0.52, sw = size*0.023。
  const n = faces.length, r = size * 0.52, sw = Math.max(1, size * 0.023);
  const flash = offline ? 0 : shieldFlashWeb(t);
  const flashE = flash > 0 ? Math.pow(flash, 0.72) : 0;
  for (let i = 0; i < 4; i++) {
    const fi = faceForArcWeb(n, i);
    if (fi < 0) continue;
    const v = SH.target[fi], sv = SH.tw[fi];
    const sweep = n === 2 ? 168 : 82;
    const start = -90 + i * 90 - sweep / 2;
    const baseCol = offline ? shieldMutedColor(pal) : shieldGradColorWeb(v, pal);
    const col = flashE > 0.004 ? mixColor(baseCol, 0xFFFFFFFF, 0.45 * flashE) : baseCol;
    arcDeg(cx, cy, r, start, sweep, argb(col, v === 0 && !offline ? 0.33 : 0.14), sw);
    if (flashE > 0.004) {
      // 每次护盾值下降 → 整条护盾弧闪亮（外层柔光 + 亮芯），随后 420ms 渐隐。
      arcDeg(cx, cy, r, start, sweep, argb(baseCol, 0.30 * flashE), sw * 2.8);
      arcDeg(cx, cy, r, start, sweep, argb(lighten(baseCol, 0.72), 0.62 * flashE), sw * 1.45);
    }
    if (sv > 0) {
      // R8：护盾弧改为对称双向变化——以扇区中心为轴，向两侧等量展开/收缩（而不是从一端单向填充）。
      const mid = start + sweep / 2, len = sweep * sv, a0 = mid - len / 2, a1 = mid + len / 2;
      arcDeg(cx, cy, r, a0, len, argb(col, 0.90), sw);
      const tip = Math.min(1.45, len / 2);
      arcDeg(cx, cy, r, a0, tip, argb(lighten(col, 0.75), 1), sw * 1.16);
      arcDeg(cx, cy, r, a1 - tip, tip, argb(lighten(col, 0.75), 1), sw * 1.16);
      if (sv < v) {
        const span = Math.min(len / 2, 12);
        const riseCol = argb(lighten(col, 0.86), Math.min(0.9, (v - sv) * 16));
        arcDeg(cx, cy, r, a0, span, riseCol, sw * 0.62);
        arcDeg(cx, cy, r, a1 - span, span, riseCol, sw * 0.62);
      }
    }
    // Travel within the damaged sector only. The pulse never implies an impact coordinate.
    const age = t - SH.rippleAt[fi];
    if (motion && SH.rippleAt[fi] && age < 300) {
      const strength = centerPulseWeb(age) * (hullHoloWeb.hitAt && t - hullHoloWeb.hitAt < 300 ? 0.45 : 1);
      const len = sweep * (0.12 + 0.88 * fxOutCubic(age / 300));
      const a = start + (sweep - len) / 2;
      arcDeg(cx, cy, r, a, len, argb(col, strength * 0.24), sw * 2.7);
      arcDeg(cx, cy, r, a, len, argb(lighten(col, 0.9), strength), sw * 0.64);
    }
  }
}
const hullHoloWeb = {
  key: '',
  identity: null,
  request: null,
  attempts: 0,
  retryAt: 0,
  mask: null,
  outline: null,
  layer: null,
  border: null,
  previous: null,
  hitAt: 0,
  lowBattery: false,
  reduced: typeof matchMedia === 'function'
    ? matchMedia('(prefers-reduced-motion: reduce)')
    : null
};

// Optional browser battery information, with a static presentation on low power.
if (typeof navigator.getBattery === 'function') {
  navigator.getBattery().then(battery => {
    const update = () => { hullHoloWeb.lowBattery = !battery.charging && battery.level <= 0.15; };
    battery.addEventListener('chargingchange', update);
    battery.addEventListener('levelchange', update);
    update();
  }).catch(() => {});
}

function hullMotionWeb() {
  return centerMotionWeb(S.lastNow ?? Date.now());
}
function updateMotionPolicyWeb(t) {
  const f = S.fx, enabled = centerMotionWeb(t);
  if (!enabled || f.motionDisabled) {
    // A completed transition cannot restart just because the device recovered.
    f.pageSlide = f.modeSlide = f.returnAt = f.paletteAt = f.uiUntil = f.bgAt = f.sceneAt = 0;
    f.turnFrame=f.turnStart=null;
    f.tabBlend = null;
    f.tabFrame = null;
    f.panel = null;
    f.custAt = S.setAt = S.setTabAt = S.ringAt = S.ringCloseAt = 0;
    f.ringFrom = Number(S.ringOpen);
    f.star.prev = f.star.state;
    if (f.wheel) {
      S[f.wheel.field] = f.wheel.target;
      f.wheel = null;
    }
    if (!f.motionDisabled || enabled) uiMotion.clear();
  }
  f.motionDisabled = !enabled;
}

function clearHullImageWeb() {
  const h = hullHoloWeb;
  if (h.request) h.request.abort();
  h.request = null;
  h.attempts = 0;
  h.retryAt = 0;
  h.key = '';
  h.mask = null;
  h.outline = null;
  h.layer = null;
  h.detail = null;
  h.border = null;
  h.revealAt = 0;
  h.effects = null;
  h.layerColor = null;
}

function resetHullHoloWeb() {
  clearHullImageWeb();
  const h = hullHoloWeb;
  h.previous = null;
  h.seat = null;
  h.sampleAt = 0;
  // Motion policy belongs to the display and survives a ship change.
  h.identity = null;
  SH.last = 0;
  S.fx.star.hullHitAt = S.fx.star.shieldHitAt = 0;
  h.hitAt = 0;
  SH.ready.fill(false);
  SH.rippleAt.fill(0);
  S._shieldPrev = undefined;
  S.shieldRecoverUntil = 0;
}

function hullFreshWeb(s) {
  const age = Date.now() - S.lastSnapAt;
  return !!(s && (S.preview || (S.lastSnapAt > 0 && S.connected && S.liveStatus === 'live' &&
    s === S.snap && s.bridgeStatus === 'live' && age >= 0 && age < 3000)));
}

function hullLiveWeb(s) {
  return hullFreshWeb(s) && !S.preview && s.hasVehicle && !s.seatOnly && !s.groundSynthetic;
}

function hullCanvasWeb(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  // All mask/material planes share this first context. Pixel reads stay off
  // the presentation queue, including the first frame of a new ship.
  canvas.getContext('2d', { willReadFrequently: true });
  return canvas;
}

function makeHullMaskWeb(img, quarterTurn = false) {
  const iw = img.naturalWidth || img.width;
  const ih = img.naturalHeight || img.height;
  if (!(iw > 0 && ih > 0)) return null;

  const scale = Math.min(1, 512 / Math.max(iw, ih));
  const w = Math.max(1, Math.round((quarterTurn ? ih : iw) * scale));
  const h = Math.max(1, Math.round((quarterTurn ? iw : ih) * scale));
  const source = hullCanvasWeb(w, h);
  const g = source.getContext('2d', { willReadFrequently: true });
  if (quarterTurn) {
    g.save();
    g.translate(w, 0);
    g.rotate(Math.PI / 2);
    g.drawImage(img, 0, 0, h, w);
    g.restore();
  } else g.drawImage(img, 0, 0, w, h);

  const pixels = g.getImageData(0, 0, w, h);
  const d = pixels.data;
  let transparent = 0, border = 0, light = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (d[i + 3] < 240) transparent++;
      if (x && y && x !== w - 1 && y !== h - 1) continue;
      if (d[i + 3] < 128) continue;
      light += (d[i] * 54 + d[i + 1] * 183 + d[i + 2] * 19) / 256;
      border++;
    }
  }

  const useAlpha = transparent > w * h * 0.01;
  const whiteBg = border > 0 && light / border > 127;
  // A wide top view can include a star field. Count neighbours on the original
  // luminance plane so that removal does not erode an adjacent wing.
  if (quarterTurn && iw > ih && !useAlpha && !whiteBg) {
    const bright = new Uint8Array(w * h);
    for (let m = 0; m < bright.length; m++) {
      const i = m * 4;
      bright[m] = (d[i] * 54 + d[i + 1] * 183 + d[i + 2] * 19) > 24 * 256;
    }
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const m = y * w + x;
      let n = 0;
      if (bright[m]) {
        for (let j = Math.max(0, y - 2); j <= Math.min(h - 1, y + 2) && n < 9; j++) {
          for (let k = Math.max(0, x - 2); k <= Math.min(w - 1, x + 2); k++) n += bright[j * w + k];
        }
      }
      if (n < 9) d[m * 4 + 3] = 0;
    }
    g.putImageData(pixels, 0, 0);
  }
  // Preserve source luminance for panel seams and bevels before normalizing the alpha mask.
  const detail = hullCanvasWeb(w, h);
  const dc = detail.getContext('2d');
  dc.drawImage(source, 0, 0);
  let left = w, top = h, right = -1, bottom = -1, count = 0;

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      let a = d[i + 3];
      if (!useAlpha) {
        const lum = (d[i] * 54 + d[i + 1] * 183 + d[i + 2] * 19) / 256;
        a = Math.round(a * clamp01(((whiteBg ? 255 - lum : lum) - 12) / 231));
      }
      d[i] = d[i + 1] = d[i + 2] = 255;
      d[i + 3] = a;
      if (a < 32) continue;
      count++;
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
  }

  if (count < 8 || count > w * h * 0.985) return null;
  g.putImageData(pixels, 0, 0);

  const bw = right - left + 1, bh = bottom - top + 1;
  const k = 360 / Math.max(bw, bh);
  const mw = Math.max(1, Math.round(bw * k));
  const mh = Math.max(1, Math.round(bh * k));
  const mask = hullCanvasWeb(mw + 12, mh + 12);
  const mg = mask.getContext('2d');
  mg.imageSmoothingEnabled = true;
  mg.imageSmoothingQuality = 'high';
  mg.drawImage(source, left, top, bw, bh, 6, 6, mw, mh);

  const relief = hullCanvasWeb(mask.width, mask.height);
  const rc = relief.getContext('2d');
  rc.drawImage(detail, left, top, bw, bh, 6, 6, mw, mh);
  const rgba = rc.getImageData(0, 0, relief.width, relief.height);
  for (let i = 0; i < rgba.data.length; i += 4) {
    const lum = (rgba.data[i] * 54 + rgba.data[i + 1] * 183 + rgba.data[i + 2] * 19) / 256;
    rgba.data[i + 3] *= (useAlpha || !whiteBg ? lum : 255 - lum) / 255;
    rgba.data[i] = rgba.data[i + 1] = rgba.data[i + 2] = 255;
  }
  rc.putImageData(rgba, 0, 0);

  const outline = hullCanvasWeb(mask.width, mask.height);
  const og = outline.getContext('2d');
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI / 6;
    og.drawImage(mask, Math.cos(angle) * 2.2, Math.sin(angle) * 2.2);
  }
  og.globalCompositeOperation = 'destination-out';
  og.drawImage(mask, 0, 0);

  return { mask, outline, detail: relief, layer: hullCanvasWeb(mask.width, mask.height) };
}

async function loadHullImageWeb(base, cls, request) {
  const h = hullHoloWeb;
  let url = '', image = null;
  const timeout = setTimeout(() => request.abort(), 17000);
  const current = () => h.request === request && !request.signal.aborted &&
    hullLiveWeb(S.snap) && powerOn(S.snap) &&
    S.snap.shipClass === cls && getBase() === base;

  try {
    const response = await fetch(
      base + '/api/ship-image?exact=1&cls=' + encodeURIComponent(cls),
      { headers: authHeaders(), signal: request.signal, redirect: 'error', cache:'no-store', credentials:'omit', referrerPolicy:'no-referrer' }
    );
    if (!current()) return;
    if (!response.ok) {
      if (response.status >= 500) throw new Error('Image service unavailable');
      return;
    }
    const id = cls.trim().toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
    if (response.headers.get('X-Ship-Id') !== id) return;

    const blob = await response.blob();
    if (!blob.size || blob.size > 4 * 1024 * 1024 || !current()) return;
    if (typeof createImageBitmap === 'function') {
      image = await createImageBitmap(blob);
    } else {
      url = URL.createObjectURL(blob);
      image = new Image();
      await new Promise((resolve, reject) => {
        image.onload = resolve;
        image.onerror = reject;
        image.src = url;
      });
    }

    if (!current()) return;
    const result = makeHullMaskWeb(image, response.headers.get('X-Ship-Rotation') === '90');
    if (result && current()) {
      h.mask = result.mask;
      h.outline = result.outline;
      h.detail = result.detail;
      h.revealAt = null;
      h.layer = result.layer;
      h.border = hullCanvasWeb(result.mask.width, result.mask.height);
      h.effects = hullCanvasWeb(result.mask.width, result.mask.height);
      h.layerColor = null;
    }
  } catch (_) {
    // Temporary fetch failures retry at most twice. A missing model stays in numeric mode.
    if (h.request === request && h.attempts < 3) {
      h.retryAt = Date.now() + (h.attempts === 1 ? 5000 : 15000);
    }
  } finally {
    clearTimeout(timeout);
    if (url) URL.revokeObjectURL(url);
    if (image && typeof image.close === 'function') image.close();
    if (h.request === request) h.request = null;
  }
}

function syncHullHoloWeb(s) {
  const h = hullHoloWeb;
  const identity = hullFreshWeb(s) ? pilotShipKeyWeb(s) : null;
  const cls = hullLiveWeb(s) ? s.shipClass : '';
  const base = cls ? getBase() : '';
  const key = cls ? base + '\n' + cls : '';
  if (S.fx.ghost) return !!h.mask && h.key === key && h.identity === identity;
  if (h.identity !== identity || h.key !== key) {
    resetHullHoloWeb();
    h.identity = identity;
    h.key = key;
  }
  if (!cls) return false;
  if (!h.request && !h.mask && (!h.attempts || (h.retryAt && Date.now() >= h.retryAt))) {
    if (typeof AbortController === 'undefined') return false;
    h.attempts++;
    h.retryAt = 0;
    h.request = new AbortController();
    loadHullImageWeb(base, cls, h.request);
  }
  return !!h.mask;
}

function hullColorWeb(v, pal) {
  if (!Number.isFinite(v)) return 0xFF8299A9;
  if (v < 0.30) return pal.red;
  return v < 0.55 ? pal.hot : pal.mint;
}

// 投影状态跟随蒙版生命周期，切船、断流后不继承上一艘船的动画。
const hullProjectionCacheWeb = new WeakMap();
let hullDialCacheWeb = null;

function hullGradientWeb(gradient, stops) {
  for (const [at, color] of stops) gradient.addColorStop(at, color);
  return gradient;
}

function hullMaskPaintWeb(g, mask, paint, alpha = 1) {
  const w = mask.width, ht = mask.height;
  g.save();
  g.clearRect(0, 0, w, ht);
  g.drawImage(mask, 0, 0);
  g.globalCompositeOperation = 'source-in';
  g.globalAlpha = alpha;
  g.fillStyle = paint;
  g.fillRect(0, 0, w, ht);
  g.restore();
}

// Bounds are measured once. No fabricated hit coordinates.
function hullGeometryWeb(mask) {
  const w = mask.width, ht = mask.height;
  const a = mask.getContext('2d').getImageData(0, 0, w, ht).data;
  let first = 3, last = a.length - 1;
  while (first < last && a[first] < 48) first += 4;
  while (last > first && a[last] < 48) last -= 4;
  return { top: Math.floor(first / (4 * w)), bottom: Math.floor(last / (4 * w)) + 1 };
}

function hullProjectionStateWeb(h) {
  let p = hullProjectionCacheWeb.get(h.mask);
  if (p) return p;

  const w = h.mask.width, ht = h.mask.height;
  p = {
    geometry: hullGeometryWeb(h.mask),
    fill: hullCanvasWeb(w, ht),
    depth: hullCanvasWeb(w, ht),
    theme: null,
    value: null,
    target: null,
    lastAt: null,
    impactAt: 0,
    recoverAt: 0,
    recovering: false
  };
  hullProjectionCacheWeb.set(h.mask, p);
  return p;
}

// 只缓存与模型、主题相关的光学层，健康度变化不重建材质。
function projectionFaceWeb(h, pal, hull) {
  const p = hullProjectionStateWeb(h);
  const w = h.mask.width, ht = h.mask.height;
  const d = Math.max(w, ht);
  const aqua = mixColor(0xffd4dae2, pal.mint, 0.08);
  const ice = lighten(aqua, 0.72);
  const g = h.layer.getContext('2d');
  const edge = h.border.getContext('2d');
  const depth = p.depth.getContext('2d');
  const fill = p.fill.getContext('2d');

  // 蓝黑玻璃基底，保留未填充区域的结构可读性。
  const glass = hullGradientWeb(g.createLinearGradient(0, 0, w * 0.7, ht), [
    [0, '#777e89'],
    [0.25, '#535965'],
    [0.52, '#2b3037'],
    [0.78, '#484d55'],
    [1, '#242831']
  ]);
  hullMaskPaintWeb(g, h.mask, glass);

  g.save();
  g.globalCompositeOperation = 'source-atop';

  // 侧向入射光与近端反射形成机身曲面。
  const reflection = hullGradientWeb(g.createLinearGradient(0, 0, w, 0), [
    [0, argb(aqua, 0.28)],
    [0.16, argb(aqua, 0.07)],
    [0.38, argb(ice, 0.015)],
    [0.53, argb(aqua, 0.14)],
    [0.67, argb(aqua, 0.02)],
    [0.88, argb(aqua, 0.10)],
    [1, argb(ice, 0.34)]
  ]);
  g.fillStyle = reflection;
  g.fillRect(0, 0, w, ht);

  const lens = hullGradientWeb(
    g.createRadialGradient(w * 0.43, ht * 0.77, 0,
      w * 0.43, ht * 0.77, d * 0.49), [
      [0, argb(ice, 0.18)],
      [0.38, argb(aqua, 0.09)],
      [1, argb(aqua, 0)]
    ]
  );
  g.fillStyle = lens;
  g.fillRect(0, 0, w, ht);

  if (h.detail) {
    g.globalAlpha = 0.33;
    g.drawImage(h.detail, 0, 0);
  }
  g.restore();

  // 单层方向性轮廓，前缘更亮，远端保持轻薄。
  const rim = hullGradientWeb(edge.createLinearGradient(0, 0, w * 0.36, ht), [
    [0, argb(ice, 0.77)],
    [0.24, argb(aqua, 0.55)],
    [0.52, argb(aqua, 0.38)],
    [0.76, argb(aqua, 0.78)],
    [0.92, argb(ice, 0.98)],
    [1, argb(ice, 0.78)]
  ]);
  hullMaskPaintWeb(edge, h.outline, rim);

  // 从偏移蒙版中扣除正面，只留下可见侧壁。
  const dx = Math.max(1, d * 0.009);
  const dy = Math.max(2, d * 0.014);
  depth.save();
  depth.clearRect(0, 0, w, ht);
  depth.drawImage(h.mask, dx, dy);
  depth.globalCompositeOperation = 'destination-out';
  depth.drawImage(h.mask, 0, 0);
  depth.globalCompositeOperation = 'source-in';
  depth.fillStyle = hullGradientWeb(depth.createLinearGradient(0, 0, w, ht), [
    [0, '#848a91'],
    [0.42, '#5c636d'],
    [0.74, argb(aqua, 0.55)],
    [1, argb(ice, 0.78)]
  ]);
  depth.fillRect(0, 0, w, ht);
  depth.restore();

  // 冷青能量层独立缓存，逐帧仅裁取当前高度。
  const energy = hullGradientWeb(fill.createLinearGradient(0, 0, 0, ht), [
    [0, argb(aqua, 0.34)],
    [0.32, argb(aqua, 0.25)],
    [0.66, argb(aqua, 0.18)],
    [0.88, argb(aqua, 0.30)],
    [1, argb(ice, 0.39)]
  ]);
  hullMaskPaintWeb(fill, h.mask, energy);

  p.theme = `${pal.key}|${pal.mint}|${pal.sky}`;
  p.aqua = aqua;
  p.ice = ice;
  h.layerColor = aqua;
}

// Track successive targets with one continuous envelope. Elapsed time, not
// sample count, sets the settling time. A new hit cancels any residual rise.
function hullLevelWeb(p, t, hull, animate, hitAt) {
  const v = Number.isFinite(hull) ? clamp01(hull) : null;
  const dt = t - p.lastAt;
  if (!animate || v === null || p.target === null || dt < 0 || dt > 500) {
    p.value = v;
    p.recovering = false;
    p.impactAt = p.recoverAt = 0;
  } else {
    if (v < p.target) {
      p.recovering = false;
      if (hitAt && t === hitAt) p.impactAt = hitAt;
    } else if (v > p.target) {
      if (!p.recovering) p.recoverAt = t;
      p.recovering = true;
      p.impactAt = 0;
    }
    p.value = v + (p.value - v) * Math.exp(-dt / (p.recovering ? 48 : 38));
    if (Math.abs(p.value - v) < 0.001) p.value = v;
  }
  if (v !== p.target) p.lastChange = t;
  if (p.value === v && t - p.lastChange >= 350) p.recovering = false;
  p.target = v;
  p.lastAt = t;
  return p.value;
}

// 表盘按实际显示分辨率缓存，静态玻璃、网格、刻度只绘制一次。
function drawHoloDialWeb(cx, cy, size, pal) {
  const r = size * 0.5;
  // A transient transform must not rebuild the dial on every animation frame.
  const scale = Math.max(1, S.dpr * S.scale);
  const px = Math.max(128, Math.min(1536, Math.ceil(size * scale)));
  const key = `${px}|${pal.key}|${pal.mint}|${pal.sky}`;
  const aqua = mixColor(0xffcdd2db, pal.mint, 0.12);
  const ice = lighten(aqua, 0.63);

  if (!hullDialCacheWeb || hullDialCacheWeb.key !== key) {
    const canvas = hullCanvasWeb(px, px);
    const g = canvas.getContext('2d');
    const R = px * 0.5;
    g.translate(R, R);

    g.beginPath();
    g.arc(0, 0, R - 1, 0, Math.PI * 2);
    g.fillStyle = hullGradientWeb(
      g.createRadialGradient(-R * 0.12, -R * 0.32, 0, 0, 0, R * 1.12), [
        [0, argb(pal.panel2, 1)],
        [0.34, argb(pal.panel, 1)],
        [0.69, argb(mixColor(pal.panel, pal.bg, 0.6), 1)],
        [0.90, argb(pal.bg, 1)],
        [1, argb(mixColor(pal.bg, 0, 0.16), 1)]
      ]
    );
    g.fill();
    g.strokeStyle = argb(aqua, 0.35);
    g.lineWidth = Math.max(1, R * 0.009);
    g.stroke();

    g.save();
    g.beginPath();
    g.arc(0, 0, R * 0.975, 0, Math.PI * 2);
    g.clip();

    // 投影底部的窄椭圆反射。
    g.save();
    g.translate(0, R * 0.295);
    g.scale(1, 0.16);
    g.fillStyle = hullGradientWeb(
      g.createRadialGradient(0, 0, 0, 0, 0, R * 0.62), [
        [0, argb(aqua, 0.15)],
        [0.48, argb(aqua, 0.075)],
        [1, argb(aqua, 0)]
      ]
    );
    g.fillRect(-R, -R, R * 2, R * 2);
    g.restore();

    // 玻璃上缘的倾斜掠光。
    g.fillStyle = hullGradientWeb(g.createLinearGradient(-R, -R, R * 0.55, R), [
      [0, argb(ice, 0.095)],
      [0.24, argb(ice, 0.025)],
      [0.43, argb(ice, 0)],
      [0.80, argb(aqua, 0)],
      [1, argb(aqua, 0.045)]
    ]);
    g.fillRect(-R, -R, R * 2, R * 2);

    for (let i = 0; i < 60; i++) {
      const a = i * Math.PI / 30;
      const u = Math.cos(a), v = Math.sin(a);
      if (v > 0.59 && Math.abs(u) < 0.68) continue;
      const major = i % 5 === 0;
      const outer = R * 0.953;
      const inner = outer - R * (major ? 0.039 : 0.016);
      g.beginPath();
      g.moveTo(u * inner, v * inner);
      g.lineTo(u * outer, v * outer);
      g.strokeStyle = argb(ice, major ? 0.40 : 0.105);
      g.lineWidth = Math.max(0.7, R * (major ? 0.008 : 0.004));
      g.stroke();
    }

    // 读数背板融入玻璃，避免另加边框。
    g.fillStyle = hullGradientWeb(g.createLinearGradient(0, R * 0.29, 0, R * 0.83), [
      [0, argb(pal.bg, 0)],
      [0.25, argb(pal.bg, 0.91)],
      [0.72, argb(pal.bg, 0.97)],
      [1, argb(pal.bg, 0)]
    ]);
    g.fillRect(-R, R * 0.29, R * 2, R * 0.54);
    g.restore();

    hullDialCacheWeb = { key, canvas };
  }

  ctx.drawImage(hullDialCacheWeb.canvas, cx - r, cy - r, size, size);

}

// Composite at mask resolution, including the single directional highlight.
// A settled frame reuses the entire ship texture until data or material changes.
function drawHullHoloWeb(cx, cy, size, t, hull, pal, animate) {
  const h = hullHoloWeb, p = hullProjectionStateWeb(h);
  const theme = [pal.key, pal.mint, pal.sky].join('|');
  if (p.theme !== theme || h.layerColor === null) {
    projectionFaceWeb(h, pal, hull);
    p.staticKey = null;
  }
  const b = S.fx.board;
  const hidden = b.hold || (b.doneAt && t - b.doneAt < BOARD_FADE_MS * 0.34);
  if (hidden) h.revealAt = null;
  else if (h.revealAt === null) h.revealAt = t;
  if (!animate && !hidden) h.revealAt = 0;
  const reveal = animate && h.revealAt ? clamp01((t - h.revealAt) / 315) : 1;
  const level = hullLevelWeb(p, t, hull, animate && !hidden, h.hitAt);
  if (hidden) return;
  const pulse = p.impactAt ? centerPulseWeb(t - p.impactAt) : 0;
  const recovery = p.recovering ? fxSmooth((t - p.recoverAt) / 100) *
    (1 - fxSmooth((t - p.lastChange - 180) / 170)) : 0;
  const w = h.mask.width, ht = h.mask.height, d = Math.max(w, ht);
  const unit = size * 0.605 / d;
  const key = [hull, level, pal.red].join('|');
  const moving = pulse > 0 || recovery > 0 || reveal < 1 || level !== hull;
  if (moving || p.staticKey !== key) {
    const g = h.effects.getContext('2d');
    const { top, bottom } = p.geometry;
    const cut = bottom - (bottom - top) * (level ?? 0);
    g.clearRect(0, 0, w, ht);
    if (level !== null && level > 0) {
      g.drawImage(p.fill, 0, cut, w, ht - cut, 0, cut, w, ht - cut);
      if (level < 1) {
        const reach = d * (0.029 + recovery * 0.095);
        g.fillStyle = hullGradientWeb(g.createLinearGradient(0, cut, 0, cut + reach), [
          [0, argb(p.ice, 0.23 + 0.38 * recovery)], [1, argb(p.aqua, 0)]
        ]);
        g.fillRect(0, cut, w, reach);
        g.fillStyle = argb(lighten(hullColorWeb(hull, pal), 0.48), 0.86);
        g.fillRect(0, cut - 0.6, w, d * 0.004);
      }
    }
    if (pulse) {
      g.fillStyle = argb(0xFFFF9957, 0.17 * pulse);
      g.fillRect(0, 0, w, ht);
    }
    g.globalCompositeOperation = 'destination-in';
    g.drawImage(h.mask, 0, 0);
    g.globalCompositeOperation = 'source-over';

    p.surface ??= hullCanvasWeb(w, ht);
    const f = p.surface.getContext('2d');
    f.clearRect(0, 0, w, ht);
    f.save();
    f.globalAlpha = fxSmooth((reveal - 0.12) / 0.88);
    f.drawImage(p.depth, 0, 0);
    f.drawImage(h.layer, 0, 0);
    f.drawImage(h.effects, 0, 0);
    f.globalAlpha = fxSmooth(reveal / 0.48) * (hull === null ? 0.52 : 1);
    f.drawImage(h.border, 0, 0);
    if (pulse) {
      p.warm ??= hullCanvasWeb(w, ht);
      if (!p.warmReady) {
        hullMaskPaintWeb(p.warm.getContext('2d'), h.outline, '#ffad70');
        p.warmReady = true;
      }
      f.globalAlpha *= pulse;
      f.drawImage(p.warm, 0, 0);
    }
    f.restore();
    p.staticKey = moving ? null : key;
  }
  ctx.drawImage(p.surface, cx - w * unit / 2, cy - size * 0.135 - ht * unit / 2, w * unit, ht * unit);
}

// Departure uses the instrument rim only. Never carry old ship pixels,
// numbers or input regions into the waiting or player scene.
function drawHullExitWeb(cx, cy, size, t, pal) {
  const b = S.fx.board;
  if (!b.leaveAt || b.leaveByVeh || !centerMotionWeb(t)) {
    b.exitRim = null;
    return;
  }
  const k = (t - b.leaveAt) / 280;
  if (k < 0 || k >= 1) { b.exitRim = null; return; }
  const e = fxSmooth(k);
  if (b.exitRim) {
    const img = b.exitRim;
    const u = size * 0.605 / Math.max(img.width, img.height);
    ctx.save();
    ctx.globalAlpha *= (1 - fxSmooth(k * 1.55)) * 0.8;
    ctx.drawImage(img, cx - img.width * u / 2, cy - size * 0.135 - img.height * u / 2,
      img.width * u, img.height * u);
    ctx.restore();
  }
  for (let i = 0; i < 4; i++) {
    const span = 82 * (1 - e);
    arcDeg(cx, cy, size * (0.52 - 0.055 * e), i * 90 - span / 2, span,
      argb(pal.sky, 0.82 * (1 - e)), size * (0.014 - 0.01 * e));
  }
}

function drawHoloReadoutsWeb(cx, cy, size, s, hull, pop, pal) {
  const armor = Number.isFinite(hull) ? clamp01(hull) : null;
  const shield = s && s.hasShield && Number.isFinite(s.shieldLevel) && hullFreshWeb(s)
    ? clamp01(s.shieldLevel)
    : null;

  const muted = pal.dim;
  const armorColor = armor !== null ? hullGradColorWeb(armor, pal) : pal.dim;
  let shieldColor = shield === null || (isNavCruise(s) && shield <= .001) ? muted : shieldGradColorWeb(shield, pal);
  const sflash = shieldFlashWeb(S.lastNow || Date.now());
  if (shield !== null && !(isNavCruise(s) && shield <= .001) && sflash > 0.004)
    shieldColor = mixColor(shieldColor, 0xFFFFFFFF, 0.50 * Math.pow(sflash, 0.72));
  const y = cy + size * 0.198;
  const pos = size * 0.119;
  const bar = size * 0.174;
  const barY = y + size * 0.157;
  const barHeight = Math.max(2.4, size * 0.014);
  const hit = armor !== null ? clamp01(pop) : 0;

  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.48, 0, Math.PI * 2);
  ctx.clip();

  line(cx - size * 0.22, y, cx + size * 0.22, y,
    argb(pal.sky, 0.31), Math.max(0.7, size * 0.0035));
  line(cx, y + size * 0.017, cx, y + size * 0.157,
    argb(pal.sky, 0.24), Math.max(0.7, size * 0.0035));

  const columns = [
    [-1, T('装甲'), armor, armorColor],
    [1, T('护盾'), shield, shieldColor]
  ];

  for (const [side, title, value, accent] of columns) {
    const xx = cx + side * pos;
    const left = xx - bar * 0.5;
    const label = value === null ? '—' : Math.round(value * 100) + '%';
    const ts = size * 0.084;
    const width = measureT(label, ts, true, true);
    const fontSize = ts * Math.min(1, size * 0.203 / Math.max(1, width));
    const titleSize = size * 0.047;
    const titleWidth = measureT(title, titleSize, true, false);
    const titleFit = Math.min(1, size * 0.196 / Math.max(1, titleWidth));
    const fg = value === null ? pal.dim : mixColor(accent, pal.cream, 0.56);

    txt(title, xx, y + size * 0.032, titleSize * titleFit,
      argb(pal.cream, 0.96), 'center', true, false);
    txt(label, xx, y + size * 0.131, fontSize,
      argb(fg, 1), 'center', true, true, 'alphabetic');

    ctx.fillStyle = argb(pal.line2, value === null ? 0.22 : 0.42);
    ctx.fillRect(left, barY, bar, barHeight);

    if (value !== null && value > 0) {
      const length = bar * value;
      ctx.fillStyle = argb(accent, 0.98);
      ctx.fillRect(left, barY, length, barHeight);

      const cap = Math.min(length, Math.max(1, size * 0.008));
      ctx.fillStyle = argb(lighten(accent, 0.68), 1);
      ctx.fillRect(left + length - cap, barY, cap, barHeight);
    }

    // 零值保留明确的红色端点，缺值只显示灰色空轨。
    if (value === 0) {
      ctx.fillStyle = argb(pal.red, 0.98);
      ctx.fillRect(left, barY - barHeight * 0.4,
        barHeight, barHeight * 1.8);
    }

    // 装甲警示限制在左栏，避免受击时文字和护盾同步闪烁。
    if (side < 0 && armor !== null && (armor < 0.30 || hit > 0)) {
      const a = Math.max(armor < 0.30 ? 0.78 : 0, hit);
      const len = size * (0.025 + hit * 0.055);
      const sw = Math.max(1, size * 0.006);
      ctx.fillStyle = argb(pal.red, a);
      ctx.fillRect(left, y - sw * 0.5, len, sw);
      ctx.fillRect(left + bar - len, y - sw * 0.5, len, sw);
    }
  }

  ctx.restore();
}

/** 17.0.6 改版：中心圈雷达动效 —— 刻度环 + 旋转扫描扇面 + 距离环 + 呼吸目标点，叠在 MFD 表盘上。 */
function drawRadarSweepWeb(cx, cy, radius, t, pal, opt) {
  opt = opt || {};
  if (!(radius > 0)) return;
  const live = opt.live !== false;
  const motion = hullMotionWeb();
  const col = opt.alert ? pal.red : (opt.low ? pal.orange : pal.mint);
  const ang = motion ? (t / 3200) % 1 * Math.PI * 2 - Math.PI / 2 : -Math.PI / 2;
  ctx.save();
  ctx.beginPath(); ctx.arc(cx, cy, radius * 1.04, 0, Math.PI * 2); ctx.clip();
  // 距离环 / 十字标线
  for (const f of [0.34, 0.58, 0.82]) circle(cx, cy, radius * f, null, argb(pal.sky, 0.10 + 0.05 * f), 1.05);
  line(cx - radius * 0.9, cy, cx + radius * 0.9, cy, argb(pal.sky, 0.10), 1);
  line(cx, cy - radius * 0.9, cx, cy + radius * 0.9, argb(pal.sky, 0.10), 1);
  // 旋转扫描扇面（优先 conic 渐变，失败时用扇形分段模拟）
  let conic = null;
  try { if (ctx.createConicGradient) conic = ctx.createConicGradient(ang - 1.35, cx, cy); } catch (_) { conic = null; }
  if (conic) {
    conic.addColorStop(0, argb(col, 0));
    conic.addColorStop(0.52, argb(col, 0));
    conic.addColorStop(0.86, argb(col, 0.10));
    conic.addColorStop(1, argb(lighten(col, 0.55), 0.34));
    ctx.fillStyle = conic;
    ctx.beginPath(); ctx.arc(cx, cy, radius * 0.9, 0, Math.PI * 2); ctx.fill();
  } else {
    for (let i = 0; i < 26; i++) {
      const a1 = ang - i * 0.05, a0 = a1 - 0.05;
      ctx.beginPath(); ctx.moveTo(cx, cy); ctx.arc(cx, cy, radius * 0.9, a0, a1); ctx.closePath();
      ctx.fillStyle = argb(col, 0.30 * (1 - i / 26)); ctx.fill();
    }
  }
  // 扫描线 + 亮点
  const sx = cx + Math.cos(ang) * radius * 0.9, sy = cy + Math.sin(ang) * radius * 0.9;
  line(cx, cy, sx, sy, argb(lighten(col, 0.55), 0.78), 1.8);
  circle(sx, sy, 3.2, argb(lighten(col, 0.8), 0.95));
  // 呼吸目标点（装饰性，围绕中心缓慢旋转）
  if (live) {
    const pts = [[0.42, -0.34, 0.9], [-0.36, 0.40, 0.6], [0.30, 0.52, 0.5], [-0.52, -0.22, 0.7]];
    for (let i = 0; i < pts.length; i++) {
      const a = ang * 0.30 + i * 1.7, rr0 = radius * pts[i][2] * 0.66;
      const px = cx + Math.cos(a) * rr0 + pts[i][0] * radius * 0.14;
      const py = cy + Math.sin(a) * rr0 + pts[i][1] * radius * 0.14;
      const pulse = 0.35 + 0.65 * fxWave(t, 2100 + i * 380, i * 0.23);
      circle(px, py, 4.6, argb(lighten(col, 0.35), 0.14 + 0.16 * pulse));
      circle(px, py, 2.1, argb(lighten(col, 0.7), 0.30 + 0.6 * pulse));
    }
  }
  ctx.restore();
}
/** 护盾读数：仅 “护盾 XX%” 小字（EXE 基线 / Android drawHullShieldValue），不再画分段横条。 */
function drawShieldReadoutWeb(cx, baseY, size, s, pal) {
  if (!(s && s.hasShield && hullFreshWeb(s))) return;
  const known = Number.isFinite(s.shieldLevel) && s.shieldLevel >= 0 && s.shieldLevel <= 1;
  const off = known && isNavCruise(s) && shieldZeroWeb(s);
  const flash = shieldFlashWeb(S.lastNow || Date.now());
  let col = !known ? pal.dim : off ? shieldMutedColor(pal) : shieldGradColorWeb(clamp01(s.shieldLevel), pal);
  if (known && !off && flash > 0.004) col = mixColor(col, 0xFFFFFFFF, 0.50 * Math.pow(flash, 0.72));
  const label = !known ? T('护盾') + ' —'
    : off ? T('护盾') + ' ' + T('已关闭')
      : T('护盾') + ' ' + Math.round(clamp01(s.shieldLevel) * 100) + '%';
  txt(label, cx, baseY + size * 0.085, size * 0.045, argb(col, 0.92), 'center', true, true);
}
/** 中心圈载具：大号装甲数字 + 升级雷达 + 护盾数值/分段/弧，不再绘制飞船剪影。 */
function drawEmblemShip(cx, cy, size, t, s, pal) {
  if (S.fx.ghost) return;
  S.fx.board.exitRim = null;
  const bootAt = S.fx.bootAt || 0, BOOT_MS = 1300;
  if (bootAt > 0 && t - bootAt >= 0 && t - bootAt < BOOT_MS) {
    resetHullHoloWeb();
    // 一键启动时中心圈显示进度环 + 启动中 + 百分比（保持原节奏）
    const p = clamp01((t - bootAt) / BOOT_MS);
    arcDeg(cx, cy, size * 0.36, -90, 360 * p, argb(pal.hot, 240 / 255), 7);
    arcDeg(cx, cy, size * 0.36, -90, 360, argb(pal.line2, 90 / 255), 7);
    txt('启动中', cx, cy + size * 0.03, size * 0.115, argb(pal.cream, 1), 'center', true, false, 'alphabetic');
    txt(Math.round(p * 100) + '%', cx, cy + size * 0.13, size * 0.055, argb(pal.hot, 240 / 255), 'center', true, true, 'alphabetic');
    return;
  }
  if (!s || !powerOn(s)) {
    resetHullHoloWeb();
    txt('主电源关闭', cx, cy - size * 0.01, size * 0.105, argb(pal.cream, 235 / 255), 'center', true, false, 'alphabetic');
    txt('POWER OFF', cx, cy + size * 0.085, size * 0.048, argb(pal.dim, 235 / 255), 'center', true, true, 'alphabetic');
    txt(webText('分别操作下方电源和引擎','Use the power and engine keys below'), cx, cy + size * 0.165, size * 0.042, argb(pal.dim2, 245 / 255), 'center', false, false, 'alphabetic');
    return;
  }
  const h = hullHoloWeb;
  const fresh = hullFreshWeb(s);
  const hull = fresh && s.hasHealth && Number.isFinite(s.health) ? clamp01(s.health) : null;
  const animate = centerMotionWeb(t);
  const seat = [s.seatName, s.crewRole].join('|');
  if (seat !== h.seat || t - h.sampleAt > 500) {
    h.seat = seat; h.previous = null; h.hitAt = 0;
    SH.ready.fill(false); SH.rippleAt.fill(0);
  }
  h.sampleAt = t;
  if (!animate || hull === null || h.previous === null || hull > h.previous) h.hitAt = 0;
  else if (hull < h.previous - 0.004 && (!h.hitAt || t - h.hitAt >= 300)) h.hitAt = t;
  h.previous = hull;
  const pop = h.hitAt ? centerPulseWeb(t - h.hitAt) : 0;
  // 旧雷达由 drawShipCenter 统一绘制一次（不再画 MFD 表盘 / conic 雷达 / 舰体剪影）。
  // 大号装甲数字（不带 %；护盾读数单独作为下方小字）。
  const critical = hull !== null && hull < 0.3;
  const gradCol = hull === null ? pal.dim : hullGradColorWeb(hull, pal);
  const col = hull === null ? pal.dim : (pop > 0.02 ? mixColor(gradCol, pal.red, 0.40 * pop) : gradCol);
  const glowBase = hull === null ? pal.dim : ((critical || hull < 0.5 || pop > 0.2) ? pal.red : pal.mint);
  const glow = argb(glowBase, (120 + 95 * pop) / 255);
  const hvNum = hull === null ? '—' : String(Math.round(hull * 100));
  let ts = size * 0.50;
  let nw = measureT(hvNum, ts, true, true);
  const maxW = size * 0.57;
  if (nw > maxW && nw > 0) { ts *= maxW / nw; nw = measureT(hvNum, ts, true, true); }
  const baseY = cy + ts * 0.34;
  textGlowWeb(hvNum, cx, baseY, ts, argb(col, 1), glow);
  txt('HULL · ' + T('装甲'), cx, cy - ts * 0.62, size * 0.044, argb(critical ? pal.red : pal.dim, 0.95), 'center', true, true, 'alphabetic');

  // 护盾小字（无分段条）+ 外圈护盾弧（EXE 基线几何）。
  drawShieldReadoutWeb(cx, baseY, size, s, pal);
  if (fresh && s.hasShield && !isGroundVehicleWeb(s)) drawShieldsAndroid(cx, cy, size, t, s, pal);
}
/** Waiting / disconnected centre — Android drawEmblem() MODE_WAIT branch. */
function drawEmblemWait(cx, cy, size, t, live, pal) {
  resetHullHoloWeb();
  const b = S.fx.board;
  const leaving = live && b.leaveAt && !b.leaveByVeh && centerMotionWeb(t);
  const fade = leaving ? fxSmooth((t - b.leaveAt - 105) / 175) : 1;
  ctx.save();
  ctx.globalAlpha *= fade;
  const head = live ? '等待中' : '连接断开';
  const hfs = Math.max(size * 0.075, Math.min(size * 0.128, size * 0.128));
  fitTxt(head, cx, cy, hfs, size * 0.075, argb(live ? pal.cream : pal.red, 242 / 255), 'center', true, true, size * 0.64);
  txt(live ? 'WAITING' : 'DISCONNECTED', cx, cy + size * 0.12, Math.min(17, size * 0.052),
    argb(live ? pal.mint : pal.red, 225 / 255), 'center', true, true);
  ctx.restore();
}
// Flight instrument. No persisted preference: each view starts in fixed-key mode.
let dynamicDeck = false, flightBase = null, flight = null;
function setDeckMotion(on) {
  if (dynamicDeck === !!on) return;
  cancelLeavingPressWeb();
  dynamicDeck = !!on;
  S.fx.uiUntil = Date.now() + 650;
}
function rememberGeometry() {
  flightBase = {};
  for (const k of ['left','right','infoL','infoR','atc','modeBtn','speed','prev','next','notif']) flightBase[k] = L[k];
}
function phaseMix(a,b,k) { return a + (b-a) * k; }
function shiftGeometry(t,s,md) {
  if (!flightBase) rememberGeometry();
  const B = flightBase, F = S.fx.star;
  const active = md === 'ship' && hullLiveWeb(s) && powerOn(s) && !isGroundVehicleWeb(s) && !S.fx.board.at;
  const identity = active ? pilotShipKeyWeb(s) : '';
  // R8：换船 / 载具↔玩家模式切换时，左右信息列回到各自第 1 页（仅此重置，切页键不会改动它们）。
  if (active && identity) {
    if (S._infoShipKey !== undefined && S._infoShipKey !== identity) { S.infoP = 0; S.infoLP = 0; S.infoRP = 0; S.fx.infoAnim = null; }
    S._infoShipKey = identity;
  } else if (!active && S._infoShipKey !== undefined) {
    S.infoP = 0; S.infoLP = 0; S.infoRP = 0; S.fx.infoAnim = null; S._infoShipKey = undefined;
  }
  const fresh = !flight || flight.identity !== identity || t < flight.t || t-flight.t>700;
  const prev = fresh ? {} : flight;
  const dt = fresh ? 0 : Math.min(80,t-prev.t);
  const motion = hullMotionWeb();
  const state = active ? F.state : 'idle';
  const boost = state==='boost' && s.hasBoost, land=state==='landing' && s.hasRadarAlt;
  const jump = state==='quantum', danger = state==='missile';
  const hit = active && Math.min(t-F.shieldHitAt,t-F.hullHitAt) < 1160;
  const attack = danger || hit;
  const mode = attack?'defense':boost?'boost':land?'landing':jump?'jump':'cruise';
  const expanded = dynamicDeck && active;
  const blend=(key,end,ms)=>motionTrackWeb('layout:'+key,+end,t,ms,fresh || !active);
  let full=blend('full',expanded?(mode!=='cruise'?1:[.05,.75,.05,.75][S.page]||.05):0,470);
  const held=S.down?.hit?.key || S.fx.demoHold;
  if (active && !fresh && held && /^(slot:|modebtn|__prev|__next)/.test(held)) {
    full=prev.full;
    motionTrackWeb('layout:full',full,t,470,true);
  }
  const p = flight={identity,t,mode,active,full,at:prev.mode===mode?prev.at:t,
    boost:blend('boost',boost&&!attack,355), land:blend('land',land&&!attack,540), jump:blend('jump',jump&&!attack,545),
    alarm:blend('alert',attack,270), speed:blend('speed',boost&&!attack,283),
    head:prev.head??(s?.heading||0), raw:prev.raw??(s?.heading||0),
    clock:(prev.clock||0)+(motion?dt:0), lastReserve:s?.boostReserves, regenAt:prev.regenAt||0};
  if (active && s.hasBoost && !boost && prev.lastReserve!=null && s.boostReserves>prev.lastReserve+.0001) p.regenAt=t;
  if (!active) { Object.assign(L,B); return; }
  const heading = Number.isFinite(s.heading)?s.heading:0;
  p.raw+=((heading-p.raw)%360+540)%360-180;
  p.head=motion?phaseMix(p.head,p.raw,1-Math.exp(-dt/58)):p.raw;
  // A continuous hinge between neutral, page and event geometry. The middle
  // column never enters the two touch rails; the page keys retain their outline.
  if (!full) { Object.assign(L,B); return; }
  const cut=Math.min(68,B.left[0].w-190)*full, rise=72*full;
  const edge=(r,i,right)=>{
    const x=r.x+(right?cut:0);
    return {x,y:r.y+rise*(1-i*.25),w:r.w-cut,h:r.h-rise*.25};
  };
  L.left=B.left.map((r,i)=>edge(r,i,false));L.right=B.right.map((r,i)=>edge(r,i,true));
  L.infoL={...B.infoL,x:B.infoL.x-cut,w:B.infoL.w+cut};
  L.infoR={...B.infoR,w:B.infoR.w+cut};
  const inset=Math.min(68,B.prev.w*.20)*full, trim=Math.min(12,B.atc.w-185)*full;
  L.prev={...B.prev,w:B.prev.w-inset};L.next={...B.next,x:B.next.x+inset,w:B.next.w-inset};
  L.atc={...B.atc,x:B.atc.x-inset,w:B.atc.w-trim};
  L.modeBtn={...B.modeBtn,x:B.modeBtn.x+inset+trim,w:B.modeBtn.w-trim};
  L.speed={...B.speed,x:B.speed.x-inset-trim,w:B.speed.w+2*(inset+trim)};
}
function deckLegends(s,t){
  const p=flight, pal=P();
  // 17.0.6：未放大（动态布局未完全展开）时不显示左右按键上方的 HDG/速度信息。
  if(!p?.active||p.full<.9||L.left===flightBase.left) return;
  const msg=p.mode==='boost'?['HDG',String(Math.round(s.heading||0)%360).padStart(3,'0')+'°','THRUST',pctStr(s.boostOutput)]:
    p.mode==='jump'?['TRANSIT',s.hasEta&&S.fx.star.qTotal>0?pctStr(clamp01(1-s.eta/S.fx.star.qTotal)):'—','Q-FUEL',s.hasQuantumFuel?pctStr(s.quantumFuel):'—']:
    p.mode==='landing'?['ALT',Math.round(s.radarAlt)+' m','V/S',fmtNum(s.vsi,1)+' m/s']:
    p.mode==='defense'?['SHIELD',s.hasShield?pctStr(s.shieldLevel):'—','HULL',s.hasHealth?pctStr(s.health):'—']:
    ['HDG',String(Math.round(s.heading||0)%360).padStart(3,'0')+'°','VELOCITY',s.hasSpeed?Math.round(s.speed)+' m/s':'—'];
  const a=fxSmooth((p.full-.36)/.43),col=p.mode==='defense'?pal.hot:pal.mint;
  for(const side of [0,1]){
    const r=(side?L.right:L.left)[0], y=L.midT,h=r.y-y-6;
    ctx.save();clipPanelWeb(r.x,y,r.w,h);ctx.globalAlpha*=a;
    const w=r.w-24, cy=y+h*.49;
    line(r.x+8,y+h-3,r.x+8+(r.w-16)*a,y+h-3,argb(col,.63),1.5);
    fitTxt(msg[side*2],r.x+11,cy,15,10,argb(col,.92),'left',true,true,w*.40);
    fitTxt(msg[side*2+1],r.x+r.w-11,cy,Math.min(30,h*.60),12,argb(pal.cream,1),'right',true,true,w*.58);
    ctx.restore();
  }
}
// One parameterized family of paths: heading arc, thrust, approach baseline,
// shield sectors and a converging bundle of ellipses. Keep the hull readable.
function drawFlightScaleWeb(s,t,cx,cy,size,pal,turn) {
  const p=flight;
  if(!p?.active) return;
  const move=hullMotionWeb(), age=t-p.at, F=S.fx.star;
  const travel=turn?turn.wave:0;
  const b=p.boost,l=p.land,j=p.jump,d=p.alarm;
  const rot=turn?turn.lean:0, r=size*.542, phase=p.clock*.0026;
  const amount=clamp01(s.boostReserves||0);
  const progress=s.hasEta&&F.qTotal>0?clamp01(1-s.eta/F.qTotal):0;
  const c=d>.45?pal.hot:b>.4&&amount<.25?pal.orange:pal.mint;
  const h=Math.sqrt(clamp01((s.radarAlt||0)/450));
  const yFloor=r*(.86+.20*h);
  const contact=move&&F.landedAt&&t>=F.landedAt?Math.sin(Math.PI*clamp01((t-F.landedAt)/840)):0;
  ctx.save();ctx.translate(cx,cy);ctx.lineCap='round';
  const outerAlpha=ctx.globalAlpha;
  const rich=move&&(S.quality||1)>=.8 && navigator.hardwareConcurrency>4;
  const sweep=move?fxSmooth((age-220)/550):1;
  // Each hairline has a different phase. Close the gap as calibration finishes.
  const activity=Math.max(b,l,j,travel,d,contact);
  if(activity>.002){
    const count=rich?13:5;
    for(let k=0;k<count;k++){
      const u=k/(count-1), a=u-.5;
      const ink=k===0||k===count-1?c:mixColor(c,pal.cream,u*.7);
      ctx.strokeStyle=argb(ink,activity*(k===0||k===count-1?.62:.12));
      ctx.lineWidth=k===0?1.95:1.06;
      ctx.beginPath();
      if(j>.001){
        const angle=phase*.56+a*.89;
        const off=(1-progress)*j,rx=r*(.99+a*.13+.13*off),ry=r*(.99-a*.08-.27*off);
        ctx.ellipse(0,0,rx,ry,angle,0,Math.PI*2);
        ctx.globalAlpha=outerAlpha*j;ctx.stroke();ctx.globalAlpha=outerAlpha;ctx.beginPath();
      }
      if(Math.max(b,l,travel,d)>.002){
        const wind=phase+a*2.8;
        const m=rich?40:24;
        for(let z=0;z<=m;z++){
          const q=z/m, v=2*q-1;
          const theta=v*(2.97-1.78*b)+rot*(.5+a*.16);
          const wave=Math.sin(wind+v*4.6)*Math.cos(v*1.75+a*1.4);
          const rad=r*(1+a*(.10+.14*travel)+wave*(.092*b+.119*travel+.035*d));
          const x=phaseMix(Math.sin(theta)*rad,v*r*1.02,l);
          const y=phaseMix(-Math.cos(theta)*rad,yFloor+u*size*.075+v*v*(1-h)*4,l);
          if(z===0)ctx.moveTo(x,y);else ctx.lineTo(x,y);
        }
        ctx.globalAlpha=outerAlpha*Math.max(b,l,travel,d)*(.8+.2*Math.abs(a));ctx.stroke();ctx.globalAlpha=outerAlpha;
      }
    }
  }
  // A stationary reading index and a sliding heading scale at cruise.
  const idle=1-clamp01(b+l+j+d);
  // One set of 24 moving marks. They regroup into power banks, opposed
  // system rails or shield quadrants without replacing the ship illustration.
  if(idle>.002){
    const shapes=turn?relayParts(turn,'rim',0,392):null;
    let hdg=0, power=0, systems=0, combat=0;
    if(shapes){
      for(const e of shapes){
        if(e.page===0)hdg+=e.w;
        else if(e.page===1)power+=e.w;
        else if(e.page===2)systems+=e.w;
        else combat+=e.w;
      }
    }else{
      hdg=+(S.page===0);power=+(S.page===1);systems=+(S.page===2);combat=+(S.page===3);
    }
    const base=Math.floor(p.head/2);
    const ink=mixColor(pal.cream,c,.48);
    for(let i=0;i<24;i++){
      const m=base+i-11, a=(2*m-p.head)*.054;
      const group=Math.floor(i/6), local=i%6, side=i<12?-1:1;
      const v=(i%12-5.5)/5.5;
      const index=local===0||local===5;
      const onHeading=clamp01((1.10-Math.abs(a))/.20);
      const angle=a*hdg+((group-1.5)*.64+(local-2.5)*.083)*power+
        side*(Math.PI/2+v*.54*side)*systems+((group-1.5)*Math.PI/2+(local-2.5)*.158)*combat;
      const nx=Math.sin(angle),ny=-Math.cos(angle);
      const hot=Math.sin(Math.PI*clamp01((turn?.u||0)*1.6-(turn?.dir===-1?23-i:i)*.026));
      const len=(m%5===0?12:5)*hdg+(index?11:7)*power+
        (i%3===0?10:4)*systems+(index?12:4)*combat+hot*travel*8;
      const rad=r+(3+hot*5)*travel+combat*4+systems*3;
      const alpha=hdg*onHeading*(m%5===0?.70:.32)+(1-hdg)*(index?.76:.46);
      if(alpha<=.005)continue;
      line(nx*rad,ny*rad,nx*(rad+len),ny*(rad+len),argb(hdg>.98?pal.cream:ink,Math.min(1,alpha+travel*hot*.26)*idle),1.55+power*2.2+combat*.5);
    }
    if(hdg>.001)line(0,-r-3,0,-r-15,argb(c,idle*hdg),3);
    if(combat>.001)for(let i=0;i<4;i++)
      arcDeg(0,0,r+4,i*90-68,46,argb(c,combat*.44*idle),1.3);
  }

  const alpha=Math.max(activity,j);
  if(alpha>.001) for(let i=0;i<61;i++){
    const u=i/60,v=u*2-1;
    // The same tick marks gather into four banks, then settle back on the rim.
    const hub=Math.round(v*2)*.5;
    const gather=travel*idle*(.57+.18*Math.cos(v*Math.PI*2));
    const theta=phaseMix(v,hub,gather)*(2.96-1.79*b)+rot*.55, nx=Math.sin(theta),ny=-Math.cos(theta);
    const major=i%5===0, lit=p.mode==='boost'?u<=amount&&amount>0:p.mode==='jump'?u<=progress:false;
    const shine=lit&&b>.1?Math.max(0,1-Math.abs(u-sweep)*10)*Math.sin(Math.PI*sweep):0;
    const len=(major?12:5)+b*(lit?6:1)+shine*7+gather*(major?8:4);
    const x=phaseMix(nx*r,v*r*1.02,l),y=phaseMix(ny*r,yFloor,l);
    const gain=lit?.92:major?.68:.30;
    line(x,y,x+nx*(1-l)*len,y+phaseMix(ny,1,l)*len,argb(lit?mixColor(c,pal.cream,shine):pal.cream,gain*alpha),lit?2.8:1.65);
  }
  if(l>.005){
    const width=r*(.79+.21*(1-h));
    for(const dir of [-1,1]) {
      line(dir*r,-r*.42,dir*r,yFloor-8,argb(c,.36*l),1.4);
      for(let i=0;i<6;i++){
        const y=r*(-.36+i*.17);
        line(dir*r,y,dir*(r+7),y,argb(c,.65*l),1.5);
      }
      line(dir*(r-8),r*(.56-h*.93),dir*(r+12),r*(.56-h*.93),argb(c,l),4);
    }
    line(-width,yFloor,width,yFloor,argb(c,l),2.7+contact*5);
    if(contact) {
      const lift=contact*size*.052;
      for(let q=0;q<8;q++){
        const k=q/8;
        line(-width*contact,yFloor-lift*k,width*contact,yFloor-lift*k,argb(c,contact*(1-k)*.47),2.1);
      }
      line(-width*contact,yFloor,width*contact,yFloor,argb(pal.cream,contact),2);
    }
  }
  if(travel || d>0){
    const angle=turn?turn.angle:-Math.PI/2;
    if(travel)rimLightWeb(0,0,r,angle,turn.dir,1.15,travel,c);
    if(d>0)for(let i=0;i<4;i++){
      const v=s.shieldFaces?.[faceForArcWeb(s.shieldFaces?.length,i)]??s.shieldLevel;
      const col=s.hasShield&&v<.85?pal.orange:pal.cream;
      arcDeg(0,0,r+11,i*90-117,54,argb(col,.57*d),2.2);
    }
  }
  ctx.restore();
}


function drawFlightStrip(s,t) {
  const pal=P(),p=flight,r=L.speed;
  const b=p.active?p.speed:0, x=r.x+10, y=r.y, w=r.w-20;
  const has=s?.hasBoost, res=has?clamp01(s.boostReserves):0;
  const regen=p.active && t-p.regenAt<490 && !s.boostEngaged;
  const val=s?.hasSpeed?String(Math.round(s.speed)):'—';
  const mint=s?.boostCritical || (b>.2&&res<.25)?pal.orange:pal.mint;
  const age=t-p.at;
  const limit=w*(.34-.11*b), fs=70-23*b;
  const spdW=Math.min(limit,measureT(val,fs,false,true));
  ctx.save();clipPanelWeb(r.x,y,r.w,r.h);
  const cy=y+66-12*b;
  // A fixed baseline with independent, clipped digit columns. Never queue samples.
  const last=S.fx.flightDigits;
  if(!last || last.key!==p.identity || last.val!==val) {
    S.fx.flightDigits={key:p.identity,val,source:last?.key===p.identity&&t-last.at>=145?last.val:null,at:t};
  }
  const digits=S.fx.flightDigits, from=digits.source;
  const roll=hullMotionWeb()&&from&&from.length===val.length&&/^\d+$/.test(val)&&/^\d+$/.test(from)
    &&Math.abs(+from- +val)<=3&&t-digits.at<98;
  if(roll && measureT(val,fs,false,true)<=limit){
    const sign=+val>+from?1:-1;
    ctx.save();clipPanelWeb(x-2,cy-fs*.5,limit+5,fs);
    const cell=spdW/val.length;
    for(let i=0;i<val.length;i++){
      const step=from[i]===val[i]?1:fxOutCubic((t-digits.at-(val.length-1-i)*4)/88);
      const cx=x+cell*(i+.5);
      if(step<1)txt(from[i],cx,cy-sign*step*fs,fs,argb(pal.cream,1-step),'center',false,true);
      txt(val[i],cx,cy+sign*(1-step)*fs,fs,argb(pal.cream,.38+.62*step),'center',false,true);
    }
    ctx.restore();
  }else fitTxt(val,x,cy,fs,16,argb(pal.cream,1),'left',false,true,limit);
  fitTxt('m/s',x+spdW+6,cy+8,18-4*b,10,argb(pal.dim,1),'left',false,true,Math.max(24,w*.45-spdW-9));
  const bx=x+w*(.50-.15*b),bw=x+w-bx,by=y+66;
  const label=has?pctStr(s.boostReserves):'—';
  fitTxt(b>.5?'BOOST':regen?'REGEN':T('加力储备'),bx,y+28-6*b,16,11,argb(mint,.94),'left',true,true,bw*.52);
  fitTxt(label,x+w,y+28-6*b,21+11*b,14,argb(pal.cream,1),'right',true,true,bw*.45);
  const n=46, thick=13+29*b,dx=thick*.35;
  const glow=hullMotionWeb()&&p.mode==='boost'?fxSmooth((age-245)/525):1;
  // Same bar from rest through activation and recovery. No reset on release.
  for(let i=0;i<n;i++){
    const u=i/n,tx=bx+(bw-dx)*u;
    const light=Math.max(0,1-Math.abs(u-glow)*6)*Math.sin(glow*Math.PI);
    const lit=clamp01((res-u)*n);
    const col=mixColor(pal.line2,mixColor(mint,pal.cream,light*.95),lit);
    line(tx,by+thick/2,tx+dx,by-thick/2,argb(col,.89+light*.10),Math.max(1.7,(bw-dx)/n*.68));
  }
  const output=has?pctStr(s.boostOutput):'—';
  fitTxt(T('推力输出')+'   '+output,bx,y+103+7*b,15,10,argb(pal.dim,1),'left',false,true,bw*.68);
  const q=clamp01(s?.boostOutput||0);
  line(bx+bw*.71,y+104+7*b,bx+bw,y+104+7*b,argb(pal.line2,1),3);
  if(q)line(bx+bw*.71,y+104+7*b,bx+bw*(.71+.29*q),y+104+7*b,argb(mint,.98),3);
  if(b>.01&&s?.hasG)fitTxt(fmtNum(s.gCurrent,1)+' G',x,y+98,19,12,argb(mint,b),'left',true,true,w*.29);
  ctx.restore();
}
function drawFlightHeader(s,r,pal,t) {
  const f=S.fx.star, age=t-f.at, k=hullMotionWeb()?fxSmooth((age-40)/380):1;
  const low=s?.boostCritical||s?.boostReserves<.25, c=low?pal.orange:pal.mint;
  const x=r.x+23,y=r.y+r.h*.5;
  const w=r.w-46;
  fitTxt(low?'BOOST  /  LOW':'BOOST  /  ACTIVE',x,y,28,14,argb(c,1),'left',true,true,w*.36);
  const value=s?.hasG?fmtNum(s.gCurrent,1)+' G':'—';
  fitTxt(value,x+w,y,34,15,argb(pal.cream,1),'right',true,true,w*.19);
  const amp=clamp01((s?.gCurrent||0)/7), pulse=hullMotionWeb()?age*.006:0;
  const start=x+w*.4, span=w*.38;
  ctx.save();ctx.translate(start,y);
  for(let j=0;j<11;j++){
    const v=j/10;
    ctx.beginPath();
    for(let i=0;i<=44;i++){
      const u=i/44,angle=u*7.2+v*2.15-pulse;
      const a=Math.sin(u*Math.PI)**2*(12+amp*21)*k;
      const h=a*(Math.sin(angle)*.78+.26*Math.sin(angle*1.7+v));
      if(i===0)ctx.moveTo(0,h);else ctx.lineTo(u*span,h);
    }
    ctx.strokeStyle=argb(j===0?pal.cream:c,j===0?.88:.43);ctx.lineWidth=j===0?1.9:1.15;ctx.stroke();
  }
  ctx.restore();
}
function drawMotionSelector(t,ex) {
  const pal=P(), w=232, r={x:ex.x-w-16,y:ex.y-3,w,h:ex.h+6};
  const k=motionTrackWeb('layout:selector',+dynamicDeck,t,240);
  rr(r.x,r.y,w,r.h,12,argb(pal.panel,1),argb(pal.line2,.86),1.4);
  rr(r.x+4+k*w/2,r.y+4,w/2-8,r.h-8,9,argb(pal.mint,.94));
  const names=langCode==='zh'?['固定按键','动态布局']:['FIXED','DYNAMIC'];
  for(let i=0;i<2;i++){
    const x=r.x+i*w/2;
    txt(names[i],x+w/4,r.y+r.h/2,19,argb(mixColor(pal.cream,ink(),1-Math.abs(i-k)),1),'center',true,false);
    addHit('__layout'+i,{x,y:r.y,w:w/2,h:r.h});
  }
}
function drawCriticalNotice(s,t){
  if(!S.connected||S.preview||!s||S.liveStatus!=='live') return;
  const missile=S.fx.star.state==='missile', collision=String(s.annProx||'').includes('MAJOR');
  if(!(missile||collision)) return;
  if(!collision && !S.ringOpen&&!S.overlays.settings&&!S.overlays.cust&&!S.fx.board.at&&t-S.fx.returnAt>250&&t-S.ringCloseAt>230) return;
  const pal=P(),w=252,voiceLayer=(S.ringOpen||t-S.ringCloseAt<RING_CLOSE_MS)&&!S.overlays.settings;
  const x=voiceLayer?orbLayout().right:S.overlays.settings?345:S.W*.5-w/2,y=voiceLayer?orbLayout().top-20:22;
  bevelBox(x,y,w,49,10,argb(pal.bg,1),argb(pal.red,1),2.4);
  fitTxt(missile?'导弹预警   /   MISSILE':'碰撞预警   /   PROXIMITY',x+14,y+25,19,13,argb(mixColor(pal.red,pal.cream,.42),1),'left',true,true,w-28);
}
function motionOwner(hit) {
  if(!hit)return '';
  const k=hit.key;
  if(k.startsWith('slot:ship:'))return sideIds('ship',S.page)[hit.slotIdx]||'';
  if(k.startsWith('slot:player:'))return S.slotsPlayer[hit.slotIdx]||'';
  return k;
}
function ownerValid(d,x,y) {
  const h=d.hit;
  if(!h||document.hidden||!$('linkModal').hidden||!$('aiModal').hidden)return false;
  if(h.key==='__ring:autoland' && (d.vehicle!==pilotShipKeyWeb(S.snap)||d.live!==S.liveStatus||d.mode!==effectiveMode()))return false;
  const now=hitAt(x,y);
  if(!now||now.key!==h.key||now.slotPage!==h.slotPage||d.intent!==motionOwner(now))return false;
  if(/^(slot:|modebtn|__start)/.test(now.key)){
    if((!S.preview&&(!S.connected||S.liveStatus!=='live'||!hullFreshWeb(S.snap)))||d.vehicle!==pilotShipKeyWeb(S.snap)||d.live!==S.liveStatus||d.mode!==effectiveMode()||S.overlays.settings||S.overlays.cust||boardActiveWeb(Date.now()))return false;
    if(h.slotMode==='ship' && (!d.intent||btnInfo(d.intent).available===false))return false;
  }
  return true;
}



function drawShipCenter(s, t) {
  const pal = P(), cx = L.cx, cy = L.cy, size = L.logoSize || (L.ringR * 2);
  if (s) drawShipTitle(s);
  // 旧 APK 中心雷达始终只画一次（载具/电源关闭/地面载具/启动画面都由它打底）。
  drawEmblemRings(cx, cy, size, t, 1, pal);
  drawEmblemShip(cx, cy, size, t, s, pal);
  drawDialogueWaveWeb(cx,cy,size,t,pal);
  // page name + page dots live in the band below the emblem (Android belowR, 1:1 port):
  // 飞行/能量/舱门/战斗 + FLIGHT/POWER/DOORS/COMBAT, dots at cy+24 with 26 px gap.
  const below = L.below || { y: cy + size * 0.5 + 26, h: 60 };
  const bT = below.y, bB = below.y + below.h, bCx = cx;
  const by = bT + (bB - bT) * 0.42;
  const turn = pageTurnWeb(t);
  if (hullLiveWeb(s) && powerOn(s) && !isGroundVehicleWeb(s) && !S.fx.board.at) {
    // 17.0.6：中心读数/刻度不再随切页滑动或旋转（只做整体保持）。
    drawFlightScaleWeb(s, t, cx, cy, size, pal, null);
  }
  const prev = clamp(S.fx.prevPage | 0, 0, 3);
  const next = clamp(S.page | 0, 0, 3);
  // 17.0.6 任务1：原页面名位置改为显示玩家当前 aUEC 余额（数字在上，aUEC 小字在数字下方）。
  drawPageAuecWeb(s, bCx, bT + 19, bT + 33);
  drawPageTrackWeb(bCx, bT + 48, 4, next, prev, turn, 25);
}
function drawPageTrackWeb(cx, cy, count, cur, prev, turn, gap) {
  const pal = P();
  const at = i => cx + (i - (count - 1) / 2) * gap;
  const w = gap * 0.70;
  for (let i = 0; i < count; i++) rr(at(i) - w / 2, cy - 1.5, w, 3, 1.5, argb(pal.line2, 0.66));
  // 17.0.6：中心页点也保持纯 crossfade —— 旧页高亮淡出、新页高亮淡入，位置不滑动。
  const layer = (page, a) => {
    if (!(a > 0.004) || page < 0 || page >= count) return;
    ctx.save(); ctx.globalAlpha *= a;
    rr(at(page) - w / 2, cy - 1.5, w, 3, 1.5, argb(pal.mint, 1));
    ctx.restore();
  };
  const u = turn ? fxSmooth(clamp01(turn.age / PAGE_TURN_MS)) : 1;
  if (turn && u < 0.999) layer(clamp(prev | 0, 0, count - 1), 1 - u);
  layer(clamp(cur | 0, 0, count - 1), u);
}
const SHIP_PAGE_CN = ['飞行', '能量', '系统', '战斗'];
const SHIP_PAGE_EN = ['FLIGHT', 'POWER', 'SYSTEM', 'COMBAT'];
function panelHeader(r, cn, en) {
  const pal = P();
  const pad = Math.min(18, r.w * 0.06);
  const w = r.w - pad * 2;
  const title = T(cn);
  const tw = Math.min(w * 0.58, measureT(title, 20, true, false));
  fitTxt(title, r.x + pad, r.y + 31, 20, 11, argb(pal.cream, 1), 'left', true, false, tw);
  fitTxt(en, r.x + r.w - pad, r.y + 32, 12, 9, argb(pal.dim, 0.98), 'right', false, true, w - tw - 9);
  line(r.x + pad, r.y + 57, r.x + r.w - pad, r.y + 57, argb(pal.line2, 0.65), 1);
  line(r.x + pad, r.y + 57, r.x + pad + 24, r.y + 57, argb(pal.mint, 1), 3);
  return r.y + 66;
}
function drawInfoRows(rows, x0, y0, x1, y1, t, cell) {
  const pal = P(), n = rows.length;
  if (!n) return;
  const rowH = (y1 - y0) / n;
  const pad = Math.min(16, (x1 - x0) * 0.055);
  const w = x1 - x0 - 2 * pad;
  const large = rowH > 78 && (cell?.n??n) <= 6;
  rows.forEach((row, i) => {
    const y = y0 + i * rowH;
    // Instant readout, gradual emphasis for a change of discrete state or data availability.
    const phase = motionChangeWeb('row:' + x0 + ':' + (cell?.i??i) + ':' + row.k,
      /[0-9]/.test(String(row.v)) ? 'numeric' : row.v, t, 205);
    if (phase < 1) {
      const half = Math.min(14, rowH * 0.24) * Math.sin(phase * Math.PI);
      // 17.0.6：变化提示小竖条向面板内侧内移（x1-3 → x1-8），左右信息列观感一致。
      line(x1 - 8, y + rowH / 2 - half, x1 - 8, y + rowH / 2 + half, argb(pal.mint, 1 - phase), 2);
    }
    const col = typeof row.col === 'string' ? row.col : argb(row.col || pal.cream, 1);
    const name = argb(pal.dim, 1);
    if (large) {
      fitTxt(row.k, x0 + pad, y + rowH * 0.24, 15.5, 11, name, 'left', false, false, w);
      fitTxt(row.v, x0 + pad, y + rowH * 0.65, Math.min(36, rowH * 0.36), 14, col, 'left', false, true, w);
    } else {
      const width = Math.min(w * 0.58, Math.max(w * 0.36, measureT(T(row.v), 24, true, true)));
      fitTxt(row.k, x0 + pad, y + rowH / 2, 17, 11, name, 'left', false, false, w - width - 8);
      fitTxt(row.v, x1 - pad, y + rowH / 2, 24, 12, col, 'right', true, true, width);
    }
    if (i > 0) line(x0 + pad, y, x1 - pad, y, argb(pal.line, 0.69), 1);
  });
}
function shipPanelRows(s, page) {
  const pal = P(), hasV = !!(s && s.hasVehicle), hasP = hasV && s.hasPower, hasS = hasV && s.hasSettings, hasA = !!(s && s.hasActor);
  const C = pal, ground = isGroundVehicleWeb(s);
  const flightL = ground ? {
    lt: ['行驶数据', 'DRIVING DATA', '当前速度', hasV && s.hasSpeed ? Math.round(s.speed) + ' m/s' : '—', ''],
    lrows: [
      { k: '离地高度', v: hasV && s.hasRadarAlt ? fmtNum(s.radarAlt, 0) + ' m' : '—', col: hasV ? C.cream : C.dim },
      { k: '垂直速度', v: hasV ? (s.vsi >= 0 ? '+' : '') + s.vsi.toFixed(1) + ' m/s' : '—', col: hasV ? C.cream : C.dim },
      { k: '航向', v: hasV ? String((Math.round(s.heading)%360+360)%360).padStart(3, '0') + '°' : '—', col: hasV ? C.cream : C.dim },
      { k: '大气密度', v: hasV ? fmtNum(s.atmDensity, 2) : '—', col: hasV ? C.cream : C.dim },
      { k: '状态', v: hasV ? T(speedMoving(s) ? '行驶中' : '已停放') : '—', col: hasV ? C.mint : C.dim }
    ]
  } : (() => {
    const cm = hasV && (s.hasDecoy || s.hasNoise) ? (s.hasDecoy ? s.decoy : '—') + ' / ' + (s.hasNoise ? s.noise : '—') : '— / —';
    return {
      lt: ['飞行数据', 'FLIGHT DATA', '诱饵 / 噪声弹', cm, ''],
      lrows: [
        { k: '高度 ASL', v: hasV && s.hasAltitude ? fmtNum(s.altitude, 0) + ' m' : '—', col: hasV ? C.cream : C.dim },
        { k: '雷达高度', v: hasV && s.hasRadarAlt ? fmtNum(s.radarAlt, 0) + ' m' : '—', col: hasV ? C.cream : C.dim },
        { k: '垂直速度', v: hasV ? (s.vsi >= 0 ? '+' : '') + s.vsi.toFixed(1) + ' m/s' : '—', col: hasV ? C.cream : C.dim },
        { k: '航向', v: hasV ? String((Math.round(s.heading)%360+360)%360).padStart(3, '0') + '°' : '—', col: hasV ? C.cream : C.dim },
        { k: '大气密度', v: hasV ? fmtNum(s.atmDensity, 2) : '—', col: hasV ? C.cream : C.dim },
        { k: '状态', v: hasV ? T(s.isLanded ? '已着陆' : '飞行中') : '—', col: hasV ? C.mint : C.dim }
      ]
    };
  })();
  const systemsR = (() => {
    const advHud = (s && s.masterMode && String(s.masterMode).includes('NAV')) ? !!s.advHudNav : !!s.advHudScm;
    return {
      lt: ['系统与灯光', 'SYSTEM & LIGHTS'],
      rows: ground ? [
        ...doorRowsWeb(s, C),
        { k: '车灯', v: hasV && s.hasLights ? T(s.lightsOn ? '开' : '关') : '—', col: hasV && s.hasLights && s.lightsOn ? C.mint : C.dim },
        { k: '夜视', v: hasS ? T(s.nightVision ? '开' : '关') : '—', col: hasS && s.nightVision ? C.mint : C.dim },
        { k: '停火区', v: hasA ? T(s.armistice ? '是' : '否') : '—', col: hasA && s.armistice ? C.lime : C.dim },
        { k: '位置', v: hasA && s.locName ? locDisplayWeb(s).cn : '—', col: hasA ? C.cream : C.dim2 }
      ] : [
        ...doorRowsWeb(s, C),
        { k: '船灯', v: hasV && s.hasLights ? T(s.lightsOn ? '开' : '关') : '—', col: hasV && s.hasLights && s.lightsOn ? C.mint : C.dim },
        { k: '夜视', v: hasS ? T(s.nightVision ? '开' : '关') : '—', col: hasS && s.nightVision ? C.mint : C.dim },
        { k: '高级 HUD', v: hasS ? T(advHud ? '开' : '关') : '—', col: hasS && advHud ? C.mint : C.dim },
        { k: '停火区', v: hasA ? T(s.armistice ? '是' : '否') : '—', col: hasA && s.armistice ? C.lime : C.dim },
        { k: '位置', v: hasA && s.locName ? locDisplayWeb(s).cn : '—', col: hasA ? C.cream : C.dim2 }
      ]
    };
  })();
  const weaponsL = {
    lt: ['武器', 'WEAPONS'],
    lrows: [
      { k: '就绪 / 总数', v: hasV && s.hasWeapons ? s.wpnReady + ' / ' + s.wpnTotal : '—', col: hasV && s.hasWeapons ? C.mint : C.dim2 },
      { k: '预设', v: hasV && s.wpnPreset ? s.wpnPreset : '—', col: hasV ? C.cream : C.dim2 },
      { k: '诱饵', v: hasV && s.hasDecoy ? String(s.decoy) : '—', col: hasV ? C.cream : C.dim2 },
      { k: '噪声弹', v: hasV && s.hasNoise ? String(s.noise) : '—', col: hasV ? C.cream : C.dim2 },
      { k: '粒子 / 伤害', v: hasV && s.hasWeapons ? T('就绪') + ' ' + s.wpnReady : '—', col: hasV ? C.cream : C.dim2 }
    ]
  };
  const freshHull = hasV && hullFreshWeb(s);
  const combatR = {
    lt: ['战斗读数', 'COMBAT'],
    rows: (() => {
      const keys = ['prox','hit','misl'], labels = ['接近告警','被击中','导弹'];
      return [
        { k: '护盾', v: freshHull && s.hasShield ? ((isNavCruise(s) && shieldZeroWeb(s)) ? T('已关闭') : pctStr(s.shieldLevel)) : '—', col: freshHull && s.hasShield ? ((isNavCruise(s) && shieldZeroWeb(s)) ? shieldMutedColor(pal) : (shieldBroken(s) && !isNavCruise(s) ? C.red : C.sky)) : C.dim2 },
        { k: '船体', v: freshHull && s.hasHealth ? pctStr(s.health) : '—', col: freshHull && s.hasHealth ? (s.health < 0.3 ? C.red : C.cream) : C.dim2 },
        ...keys.map((kk, i) => { const raw = hasV ? (s['ann' + kk[0].toUpperCase() + kk.slice(1)] || '') : ''; return { k: labels[i], v: hasV ? annText(raw) : '—', col: hasV ? (raw.includes('MAJOR') ? C.red : raw.includes('MINOR') ? C.hot : C.dim) : C.dim2 }; })
      ];
    })()
  };
  const powerL = (() => {
    const names = ['发电机','武器','推进','护盾','冷却器','生命维持','重力发生器','传感器','护盾发射器'];
    const vals = hasP ? [s.pwPwr, s.pwWpn, s.pwThr, s.pwShld, s.pwCool, s.pwLife, s.pwGrav, s.pwRadr, s.pwEmit] : [];
    return {
      lt: ['电源组件', 'POWER'],
      lrows: names.map((k, i) => ({ k, v: hasP ? T(vals[i] ? '在线' : '离线') : '—', col: hasP ? (vals[i] ? C.mint : C.dim) : C.dim2 }))
    };
  })();
  const warningsR = {
    lt: ['系统告警', 'WARNINGS'],
    rows: (() => {
      const keys = ['pwr','wpn','thr','shld','cool','qdrv','radr','prox','hit','misl'];
      const labels = ['电力','武器','推进','护盾','冷却','量子引擎','雷达','接近','被击中','导弹'];
      return labels.map((k, i) => {
        let raw = hasV ? (s['ann' + keys[i][0].toUpperCase() + keys[i].slice(1)] || '') : '';
        if (keys[i] === 'pwr' && s) raw = powerOn(s) ? 'ANNUNCIATOR_STATE_NOMINAL' : 'ANNUNCIATOR_STATE_OFF';
        const c = raw.includes('MAJOR') ? C.red : raw.includes('MINOR') ? C.hot : raw.includes('NOMINAL') ? C.mint : C.dim2;
        return { k, v: hasV ? annText(raw) : '—', col: hasV ? c : C.dim2 };
      });
    })()
  };
  const quantumL = {
    lt: ['量子引擎', 'QUANTUM'],
    lrows: [
      { k: '状态', v: hasV && s.hasQuantum ? quantumText(s.qState) : '—', col: hasV && s.hasQuantum ? C.mint : C.dim2 },
      { k: '目的地', v: hasV && s.hasQuantum && s.qDest ? s.qDest : '—', col: hasV && s.hasQuantum ? C.cream : C.dim2 },
      { k: '预计到达', v: hasV && s.hasQuantum && s.hasEta ? fmtNum(s.eta, 0) + ' s' : '—', col: hasV && s.hasQuantum ? C.cream : C.dim2 },
      { k: '蓄能', v: hasV && s.hasQuantum ? pctStr(s.spoolRatio) : '—', col: hasV && s.hasQuantum ? C.cream : C.dim2 },
      { k: '校准', v: hasV && s.hasQuantum ? pctStr(s.calibRatio) : '—', col: hasV && s.hasQuantum ? C.cream : C.dim2 },
      { k: '作业模式', v: hasA && s.operatorMode ? s.operatorMode : '—', col: hasA ? C.mint : C.dim2 },
      { k: '驾驶员', v: hasA && s.playerName ? s.playerName : '—', col: hasA ? C.cream : C.dim2 }
    ]
  };
  const powerFuelR = {
    lt: ['动力与燃料', 'POWER & FUEL'],
    rows: [
      { k: 'G 当前', v: hasV && s.hasG ? fmtNum(s.gCurrent, 1) : '—', col: hasV ? C.cream : C.dim },
      { k: 'G 峰值', v: hasV && s.hasG ? fmtNum(s.gMax, 1) : '—', col: hasV && s.hasG && s.gMax > 8 && !ground ? C.hot : (hasV ? C.cream : C.dim) },
      { k: '加力储备', v: hasV && s.hasBoost ? pctStr(s.boostReserves) : '—', col: hasV && s.hasBoost && s.boostCritical ? C.red : (hasV ? C.cream : C.dim) },
      { k: '推力输出', v: hasV && s.hasBoost ? pctStr(s.boostOutput) : '—', col: hasV ? C.cream : C.dim },
      { k: '氢燃料', v: hasV && s.hasHydrogen ? pctStr(s.hydrogenFuel) : '—', col: hasV ? C.cream : C.dim },
      ...(ground ? [{ k: '主模式', v: hasV ? masterModeText(s.masterMode) : '—', col: hasV ? C.mint : C.dim }, { k: '载具类型', v: T('地面载具'), col: C.mint }]
        : [{ k: '量子燃料', v: hasV && s.hasQuantumFuel ? pctStr(s.quantumFuel) : '—', col: hasV ? C.cream : C.dim }, { k: '主模式', v: hasV ? masterModeText(s.masterMode) : '—', col: hasV ? C.mint : C.dim }])
    ]
  };
  if (page === 1) return { lt: weaponsL.lt, lrows: weaponsL.lrows, rt: combatR.lt, rrows: combatR.rows };
  if (page === 2) return { lt: powerL.lt, lrows: powerL.lrows, rt: warningsR.lt, rrows: warningsR.rows };
  if (page === 3) return { lt: quantumL.lt, lrows: quantumL.lrows, rt: powerFuelR.lt, rrows: powerFuelR.rows };
  return { lt: flightL.lt, lrows: flightL.lrows, rt: systemsR.lt, rrows: systemsR.rows };
}
/** R10：左右信息列共用一个 4 页索引；T07 改为平移 + 渐隐渐显（220ms）切换；滚轮 / 点击两列联动可循环。 */
function infoLanePageWeb(lane) { return clamp((S.infoP ?? S.infoLP ?? 0) | 0, 0, 3); }
function setInfoPageWeb(lane, target, at, dir) {
  const cur = infoLanePageWeb(lane), nv = ((target | 0) % 4 + 4) % 4;
  if (nv === cur) return false;
  S.infoP = nv; S.infoLP = nv; S.infoRP = nv;
  // dir：内容平移方向（1 = 向左移出 / 自右侧移入，-1 反向）；环绕时也保持手势方向而非最短路径。
  S.fx.infoAnim = { from: cur, to: nv, at: at || Date.now(), dir: dir === -1 ? -1 : 1 };
  return true;
}
function scrollInfoWeb(lane, delta) {
  const cur = infoLanePageWeb(lane);
  return setInfoPageWeb(lane, ((cur + (delta || 0)) % 4 + 4) % 4, Date.now(), (delta || 0) < 0 ? -1 : 1);
}
/** T07：切页动画参数（220ms 平移 + 渐隐渐显）；dir 优先取触发时记录的手势方向。 */
function infoColumnAnimWeb(lane, t) {
  const a = S.fx.infoAnim;
  if (!a) return null;
  const cur = infoLanePageWeb(lane), dur = 220, age = t - a.at;
  if (a.to !== cur || age < 0 || age >= dur || !hullMotionWeb()) { if (a.to === cur) S.fx.infoAnim = null; return null; }
  return { from: a.from, to: a.to, dir: a.dir || (cur > a.from ? 1 : -1), e: fxOutCubic(clamp01(age / dur)) };
}
function drawShipInfo(s, t, page, lane = 0) {
  // page 参数仅兼容旧调用保留；左右两列共用同一个页码（S.infoP），同步切换。
  const drawLane = (ln) => {
    const baseR = ln < 0 ? L.infoL : L.infoR, pal = P();
    // W6：星动栏激活展开时，下方左右信息区整体被挤压向下微移（避开星动栏底边），恢复后回位。
    let _push = 0;
    try {
      const sb = starBarRectNowWeb(), sbB = sb.y + sb.h;
      const st = S.fx && S.fx.star && S.fx.star.state;
      const act = !!(st && !['idle', 'maker', 'player', 'preview'].includes(st));
      if (act && sbB + 6 > baseR.y) _push = Math.min(40, Math.max(0, sbB + 6 - baseR.y));
    } catch (_) {}
    const r = _push > 0.01 ? { x: baseR.x, y: baseR.y + _push, w: baseR.w, h: Math.max(48, baseR.h - _push) } : baseR;
    const drawOne = (pg) => {
      const data = shipPanelRows(s, pg);
      if (ln < 0) {
        let y = panelHeader(r, data.lt[0], data.lt[1]);
        if (data.lt[2]) {
          txt(T(data.lt[2]), r.x + 16, y + 20, 15, argb(pal.dim, 0.92), 'left', true, false);
          fitTxt(data.lt[3], r.x + 14, y + 64, 52, 16, argb(pal.cream, 1), 'left', false, true, r.w - 32);
          y += 98;
        }
        drawInfoRows(data.lrows, r.x + 2, y, r.x + r.w - 2, r.y + r.h, t);
      } else {
        const y = panelHeader(r, data.rt[0], data.rt[1]);
        drawInfoRows(data.rrows, r.x + 2, y, r.x + r.w - 2, r.y + r.h, t);
      }
    };
    const drawAt = (pg, alpha, dx) => {
      if (alpha <= 0.003) return;
      ctx.save();
      if (alpha < 0.999) ctx.globalAlpha *= alpha;
      if (dx) ctx.translate(dx, 0);
      drawOne(pg);
      ctx.restore();
    };
    const anim = infoColumnAnimWeb(ln, t), cur = infoLanePageWeb(ln);
    ctx.save();
    ctx.beginPath(); ctx.rect(r.x - 4, r.y - 2, r.w + 8, r.h + 4); ctx.clip();
    if (anim) {
      // 17.0.6-Alpha1261230_8 T07：平移 + 渐隐渐显 —— 旧内容向行进方向平移 22% 列宽并淡出，
      // 新内容从对侧 22% 处平移淡入（dir=1 内容向左移出 / 自右移入，dir=-1 反向）。
      const span = r.w * 0.22, dir = anim.dir, e = anim.e;
      drawAt(anim.from, 1 - e, -dir * span * e);
      drawAt(anim.to, e, dir * span * (1 - e));
    } else drawAt(cur, 1);
    ctx.restore();
    // T07：四格竖条页位指示 —— 位于靠大按键一侧的外缘；当前页亮主色、其余暗线色（随星动栏下推一起走）。
    try {
      const cellW = 3, cellH = 12, cellGap = 3, n = 4;
      const total = n * cellH + (n - 1) * cellGap;
      const barX = ln < 0 ? r.x - 9 : r.x + r.w + 9;
      const y0 = r.y + Math.max(8, (r.h - total) / 2);
      for (let i = 0; i < n; i++) {
        const on = i === cur, by = y0 + i * (cellH + cellGap);
        rr(barX - cellW / 2, by, cellW, cellH, cellW / 2, argb(on ? pal.mint : pal.line2, on ? 1 : 0.55));
        if (on) { ctx.save(); ctx.globalAlpha *= 0.32; rr(barX - cellW / 2 - 2, by - 2, cellW + 4, cellH + 4, cellW / 2 + 2, argb(pal.mint, 0.85)); ctx.restore(); }
      }
    } catch (_) {}
  };
  if (lane <= 0) drawLane(-1);
  if (lane >= 0) drawLane(1);
}
function drawShipBottom(s, t) {
  const pal = P();
  // prev / next arrows
  drawArrow(L.prev, -1, S.pressed === '__prev', false, t);
  drawArrow(L.next, 1, S.pressed === '__next', false, t);
  // ATC
  // 17.0.6-Alpha1261227_7-r12：左下角恢复为「申请降落/起飞」（系统页右上角的申请装卸区另行处理）
  drawActionButton('v_atc_request', L.atc, { primary: true, hitKey: 'slot:atc', hitExtra: {} });
  // mode switch
  drawActionButton('__settings', L.modeBtn, { hitKey: 'modebtn', hitExtra: {} });
  // main power off: the speed panel becomes the one-key start plate (matches Android drawStart)
  if (bottomShowsStartWeb(s)) { drawStartWeb(s, t); return; }
  if (flight?.active) { drawFlightStrip(s,t); return; }
  // speed panel：与 Android 移动端 drawSpeedo 同版式同动效
  drawSpeedWeb(s, t);
}
/** 桌面端飞船速度表：1:1 复刻 Android 移动端 drawSpeedo（圆角 22、顶部短线、大数字+单位、
 *  34 格渐变条带/填充头火花/慢速扫光、推力与加力储备；加力时 HOT 主题流线、光束与 chevrons）。 */
function drawSpeedWeb(s, t) {
  const pal = P(), r = L.speed, l = r.x, tp = r.y, rg = r.x + r.w, b = r.y + r.h;
  const hasV = !!(s && s.hasVehicle !== false);
  const boost = !!(s && s.hasBoost && s.boostEngaged);
  const accent = boost ? pal.hot : pal.mint;
  const stroke = boost ? pal.hot : argb(pal.line2, 230 / 255);
  bevelBox(l, tp, r.w, r.h, 22, boost ? argb(mixColor(pal.panel, pal.hot, 0.14), 240 / 255) : argb(pal.panel, 235 / 255), stroke, boost ? 3.2 : 2.2);
  line(l + 24, tp + 1.2, l + 70, tp + 1.2, argb(accent, 225 / 255), 2.8);
  const sp = s && s.hasSpeed ? String(Math.round(s.speed)) : '—';
  let numSize = Math.min(r.h * 0.58, 86);
  let nw = measureT(sp, numSize, true, true);
  const maxNumW = Math.max(120, r.w * 0.42);
  if (nw > maxNumW) { numSize *= maxNumW / nw; nw = measureT(sp, numSize, true, true); }
  txt(T('速度') + ' SPEED', l + 24, tp + 26, 12, argb(pal.dim, 215 / 255), 'left', false, false);
  const spY = tp + r.h * 0.70;
  const spCol = boost ? mixColor(pal.hot, pal.cream, 0.25 * fxWave(t, 420, 0)) : pal.cream;
  txt(sp, l + 24, spY, numSize, argb(spCol, 1), 'left', true, true);
  txt('m/s', l + 30 + nw, spY, 20, argb(accent, 235 / 255), 'left', true, false);
  // 34 格条带：缓动、末端部分填充 + 火花、慢速扫光
  const bx0 = l + 24 + Math.max(nw + 54, r.w * 0.32), bx1 = rg - 24;
  const by = tp + r.h * 0.52, cells = 34, cw = (bx1 - bx0) / cells;
  const maxV = Math.max(400, (s && s.speed ? s.speed : 0) * 1.25);
  const litRaw = s && s.hasSpeed ? clamp01(s.speed / maxV) * cells : 0;
  if (!S.fx.spdBar) S.fx.spdBar = { v: 0, at: t };
  const bw = S.fx.spdBar;
  const dtb = Math.max(0, Math.min(0.1, (t - bw.at) / 1000)); bw.at = t;
  bw.v += (litRaw - bw.v) * (1 - Math.exp(-dtb * 12)); if (Math.abs(litRaw - bw.v) < 0.02) bw.v = litRaw;
  const lf = bw.v, barCol = accent;
  for (let i = 0; i < cells; i++) {
    const x = bx0 + i * cw, f = clamp01(lf - i);
    rr(x + 1.5, by - 13, cw - 3, 26, 2, argb(pal.panel2, 210 / 255));
    if (f > 0) {
      const x1 = x + 1.5 + (cw - 3) * f;
      rr(x + 1.5, by - 13, x1 - (x + 1.5), 26, 2, argb(barCol, 235 / 255));
      if (f < 0.999) {
        circle(x1, by, 4.2, argb(lighten(barCol, 0.65), 235 / 255));
        circle(x1, by, 8, argb(barCol, 60 / 255));
      }
    }
  }
  if (lf > 1) {
    const sweepX = bx0 + cw * lf * fxFrac(t / 1900 + 0.15);
    for (let k = -2; k <= 2; k++) {
      const xx = sweepX + k * 3;
      if (xx > bx0 && xx < bx0 + cw * lf) line(xx, by - 11, xx, by + 11, argb(lighten(barCol, 0.7), (70 - Math.abs(k) * 18) / 255), 2);
    }
  }
  txt(boost ? (T('加力') + ' BOOST') : (s && s.hasBoost ? T('推力输出') + ' ' + pctStr(s.boostOutput) : T('推力输出') + ' —'), bx0, b - 18, 12.5, argb(boost ? pal.hot : pal.dim, 225 / 255), 'left', true, false);
  txt(s && s.hasBoost ? T('加力储备') + ' ' + pctStr(s.boostReserves) : T('加力储备') + ' —', bx1, b - 18, 12.5, argb(s && s.hasBoost && s.boostCritical ? pal.red : pal.dim, 225 / 255), 'right', true, false);
  if (boost) {
    ctx.save();
    ctx.beginPath(); bevelPath(l + 2, tp + 2, r.w - 4, r.h - 4, 20); ctx.clip();
    const w = r.w;
    for (let i = 0; i < 22; i++) {
      const y = tp + 10 + i * ((r.h - 20) / 21), len = 36 + (i % 5) * 26, spd = 1.9 + (i % 4) * 0.55;
      const ph = ((t * spd + i * 131) % (w + len)), x = rg - ph, a = (40 + 150 * fxHash(i * 7 + 3)) / 255;
      line(x, y, x + len, y, argb(pal.hot, a), 2);
      line(x - len * 0.9, y, x - 4, y, argb(pal.hot, a / 4), 2);
      line(x - len * 1.8, y, x - len, y, argb(pal.hot, a / 10), 2);
    }
    const gx = l + ((t / 2.2) % (w + 120)) - 60;
    line(gx, tp + 6, gx, b - 6, argb(pal.cream, 90 / 255), 3);
    ctx.restore();
    chevronsFlowWeb(bx1 - 26, tp + 26, 1, 3, 8, argb(pal.hot, 1), 3, t, 760);
  }
}
/** One-key start plate shown in the speed panel while main power is off. */
function drawStartWeb(s, t) {
  // r19：一键启动改为滑动一键操作——水平两格「电源 / 引擎」；点击单格只发该官方动作，手指/鼠标横向滑过依次执行，无任何自动定时连发
  const pal = P(), r = L.speed, pressed = S.pressed === '__start' || S.comboSwipe && S.comboSwipe.slotKey === '__start';
  const bootAt = S.fx.bootAt || 0, BOOT_MS = 1300;
  const busy = bootAt > 0 && (t - bootAt) >= 0 && (t - bootAt) < BOOT_MS;
  const pulse = 0.5 + 0.5 * Math.sin(t / 500);
  // r20：整体与两格形状略微倾斜（平行四边形），叠加向右滑动的指引波动光线
  const slant = Math.max(4, Math.min(8, r.h * 0.12));
  const barPath = (x, y, ww, hh, sl) => { ctx.beginPath(); ctx.moveTo(x + sl, y); ctx.lineTo(x + ww + sl, y); ctx.lineTo(x + ww - sl, y + hh); ctx.lineTo(x - sl, y + hh); ctx.closePath(); };
  barPath(r.x, r.y, r.w, r.h, slant);
  ctx.fillStyle = argb(pressed ? pal.hot : mixColor(pal.panel2, pal.hot, 0.22), pressed ? 0.26 : 0.16 + 0.05 * pulse); ctx.fill();
  ctx.strokeStyle = argb(pal.hot, 0.80 + 0.14 * pulse); ctx.lineWidth = pressed ? 2.8 : 2.2; ctx.stroke();
  const pad = Math.max(3, Math.min(6, r.h * 0.06)), gap = 3.0;
  const cw = (r.w - pad * 2 - gap) / 2, ch = r.h - pad * 2;
  const defs = [['电源', 'POWER', '__start_power'], ['引擎', 'ENGINE', '__start_thr']];
  const cells = [];
  ctx.save(); barPath(r.x, r.y, r.w, r.h, slant); ctx.clip();
  // 向右滑动的指引波动光线（循环扫过两格）
  const gph = fxFrac(t / 1700), gx = r.x - 34 + (r.w + 68) * gph;
  try {
    const wg = ctx.createLinearGradient(gx - 42, 0, gx + 42, 0);
    wg.addColorStop(0, 'rgba(255,226,150,0)'); wg.addColorStop(0.5, 'rgba(255,238,190,0.34)'); wg.addColorStop(1, 'rgba(255,226,150,0)');
    ctx.fillStyle = wg; ctx.fillRect(gx - 42, r.y, 84, r.h);
  } catch (_) {}
  for (let q = 0; q < 3; q++) {
    const ph2 = fxFrac(t / 900 - q * 0.22), aa = 0.16 + 0.54 * Math.pow(Math.max(0, Math.sin(Math.PI * ph2)), 1.4);
    const cxx = r.x + r.w * 0.52 + q * 16 + 6, cyy = r.y + r.h * 0.5;
    ctx.strokeStyle = argb(0xFFF2C8, aa); ctx.lineWidth = 2.6; ctx.lineCap = 'round'; ctx.lineJoin = 'round';
    ctx.beginPath(); ctx.moveTo(cxx - 5, cyy - 8); ctx.lineTo(cxx + 4, cyy); ctx.lineTo(cxx - 5, cyy + 8); ctx.stroke();
  }
  for (let i = 0; i < 2; i++) {
    const x = r.x + pad + i * (cw + gap), y = r.y + pad;
    const cp = S.comboPress && S.comboPress.slotKey === '__start' && S.comboPress.idx === i;
    const cellSlant=Math.max(3,slant*0.72);
    barPath(x,y,cw,ch,cellSlant);
    ctx.fillStyle = argb(cp ? lighten(pal.hot, 0.32) : mixColor(pal.panel2, pal.hot, 0.42), 0.96); ctx.fill();
    ctx.strokeStyle = argb(cp ? pal.cream : lighten(pal.hot, 0.12), 0.96); ctx.lineWidth = cp ? 2.4 : 1.6; ctx.stroke();
    fitTxt(T(defs[i][0]), x + cw / 2, y + ch * 0.43, Math.min(28, ch * 0.40), 13, argb(cp ? pal.bg : pal.cream, 0.98), 'center', true, false, cw - 14);
    txt(busy && i === 1 ? T('启动中') : defs[i][1], x + cw / 2, y + ch - 14, 10.5, argb(pal.hot, 0.92), 'center', true, true);
    cells.push({ x: x, y: y, w: cw, h: ch, keyId: defs[i][2], idx: i });
    addSlantedHitWeb('__start',x,y,cw,ch,cellSlant,{combo:{macroId:'__start',keyId:defs[i][2],idx:i}});
  }
  ctx.restore();
  if (S.comboCells) S.comboCells['__start'] = cells;
  if (busy) {
    const bp = clamp01((t - bootAt) / BOOT_MS);
    const px = r.x + 20, pw = r.w - 40, py = r.y + r.h - 5;
    rr(px, py, pw, 3, 1.5, argb(pal.panel2, 0.8));
    rr(px, py, pw * bp, 3, 1.5, argb(pal.hot, 0.96));
  }
}
// Start is two independent controls. Nothing in telemetry can issue an engine action.
function oneKeyStartWeb() { fireComboKeyWeb('__start_power'); }
function pickPowerStartActionWeb() {
  if (S.snap && powerOn(S.snap)) return '';
  const knownOff = S.snap && (/_OFF$/i.test(S.snap.annPwr || '') || (S.snap.hasPower && S.snap.powerKnown !== false && S.snap.pwPwr === false));
  if (knownOff && S.actions.has('v_power_set_on')) return 'v_power_set_on';
  return knownOff && S.actions.has('v_power_toggle') ? 'v_power_toggle' : '';
}
function cancelShipStartWeb() { if (S.fx) S.fx.startPowerAct = ''; }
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
function arrowShapeWeb(r, dir) {
  const l = r.x, tp = r.y, rt = r.x + r.w, b = r.y + r.h, h = b - tp, w = rt - l;
  const cut = Math.min(22, h * 0.2), slant = Math.min(30, w * 0.2);
  const pts = dir < 0 ? [[l, tp + cut], [l + cut, tp], [rt - slant, tp], [rt, b], [l + cut * 0.5, b], [l, b - cut * 0.5]]
    : [[rt, tp + cut], [rt - cut, tp], [l + slant, tp], [l, b], [rt - cut * 0.5, b], [rt, b - cut * 0.5]];
  return { kind: 'poly', pts };
}
function drawArrow(r, dir, pr, edge, t) {
  // 与 Android drawArrow 1:1：切角斜边页切换键（图3/图4），按压缩放只改变填充和箭头亮度
  const pal = P();
  const l = r.x, tp = r.y, rt = r.x + r.w, b = r.y + r.h, h = b - tp, w = rt - l;
  const cut = Math.min(22, h * 0.2), slant = Math.min(30, w * 0.2);
  const key = dir < 0 ? '__prev' : '__next';
  const amt = motionTrackWeb(key, +pr, t, pr ? 74 : 176);
  const turn = pageTurnWeb(t);
  const touch = Math.max(amt, turn && turn.dir === dir ? 0.72 * Math.sin(Math.PI * turn.u) : 0);
  const fill = argb(mixColor(pal.bg, pal.panel2, 0.45 * touch), (235 + 20 * touch) / 255);
  const stroke = edge ? argb(pal.line2, 110 / 255) : argb(pal.sky, (215 - 45 * touch) / 255);
  const chev = edge ? pal.dim2 : mixColor(lighten(pal.sky, 0.35), pal.cream, touch);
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
    Math.max(4, size * 0.34), hullMotionWeb() ? t : 525, 1500);
  ctx.restore();
  addHit(dir < 0 ? '__prev' : '__next', r, { shape: arrowShapeWeb(r, dir) });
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
// Header remains keyed to its underline. The first flight readout shares
// the row grid so its reserved space can flow into the other rows.
function relayInfoWeb(turn,t,getData,lane,s) {
  const r=lane<0?L.infoL:L.infoR;
  const delay=lane*turn.dir>0?8:55, key='info'+lane;
  const label=relayParts(turn,key,delay,268);
  const pal=P(), pad=Math.min(18,r.w*.06), y=r.y+57;
  const base=r.y+66, h=r.h-66, x0=r.x+2, x1=r.x+r.w-2;
  if(turn.age>=delay+357){drawShipInfo(s,t,S.page,lane);return}
  const columns=new Map();
  function col(page) {
    if(!columns.has(page)){
      const data=getData(page), head=lane<0?data.lt:data.rt;
      const rows=lane<0?data.lrows:data.rrows, hero=!!head[2];
      const rh=(h-(hero?98:0))/rows.length;
      const cells=rows.map((row,i)=>({row,rh,i,n:rows.length}));
      if(hero)cells.unshift({head,rh:98});
      columns.set(page,{head,cells});
    }
    return columns.get(page);
  }
  for(const p of label){
    const {head}=col(p.page);
    ctx.save();clipPanelWeb(r.x,r.y+5,r.w,48);
    ctx.translate(0,p.y*48);ctx.globalAlpha*=(p.opacity??p.w);
    panelHeader(r,head[0],head[1]);ctx.restore();
  }
  line(r.x+pad,y,r.x+r.w-pad,y,argb(pal.line2,.65),1);
  const span=r.w-pad*2-24;
  const u=fxSmooth((turn.age-delay)/355), k=Math.sin(u*Math.PI);
  const center=r.x+pad+span*.74*k*(turn.dir>0?u:1-u);
  line(center,y,center+24+span*.18*k,y,argb(pal.mint,1),3);
  // All row boundaries follow one geometry; offsets within each row are staggered.
  const grid=relayParts(turn,key+'Grid',delay+18,301);
  const n=Math.max(...grid.map(p=>col(p.page).cells.length),col(S.page).cells.length);
  let top=base;
  for(let i=0;i<n;i++){
    const height=grid.reduce((sum,p)=>sum+p.w*(col(p.page).cells[i]?.rh||0),0);
    const parts=relayParts(turn,key+i,delay+12+i*13,248);
    if(height>1){
      ctx.save();clipPanelWeb(r.x,top,r.w,height);
      let divider=0;
      for(const p of parts){
        const cell=col(p.page).cells[i];if(!cell)continue;
        if(cell.i>0)divider+=p.w;
        const rh=cell.rh;
        ctx.save();ctx.translate(0,top+(height-rh)/2+p.y*height);
        ctx.globalAlpha*=(p.opacity??p.w)*clamp01(height/(rh*.78));
        if(cell.head){
          txt(T(cell.head[2]),r.x+16,20,15,argb(pal.dim,.92),'left',false,false);
          fitTxt(cell.head[3],r.x+14,64,52,16,argb(pal.cream,1),'left',false,true,r.w-32);
        }else{
          S.fx.ghost=p.page!==S.page;
          drawInfoRows([cell.row],x0,0,x1,rh,t,cell);
          S.fx.ghost=false;
        }
        ctx.restore();
      }
      ctx.restore();
      if(divider>.001)line(x0+Math.min(16,(x1-x0)*.055),top,x1-Math.min(16,(x1-x0)*.055),top,argb(pal.line,.69*divider),1);
    }
    top+=height;
  }
}
function drawPagePart(s,t,md,turn) {
  const ship=md==='ship',page=ship?S.page:S.playerPage,f=S.fx;
  // R8：页面切换只滚动左右侧键列；左右信息列由 drawShipInfo 单独绘制并各自维护页码，不随页面切换移动。
  if(!turn||!pageRollActiveWeb(t)){
    drawSides(s,t,md,page);
  } else {
    const count=ship?4:Math.max(1,playerPages());
    const from=ship?clamp(f.prevPage|0,0,3):clamp(f.prevPpage|0,0,count-1);
    const dir=turn.dir<0?-1:1;
    const steps=pageRollStepsWeb(from,page,count,dir);
    const top=L.midT,bandH=L.midB-L.midT;
    const e=fxOutCubic(clamp01(turn.age/PAGE_TURN_MS));
    if(steps<=0||bandH<=1){
      drawSides(s,t,md,page);
    } else {
      // 17.0.6 侧键列垂直轮转（对齐 Android drawPageRoll）；R8 修正方向：
      //   右切页键（下一页/向下滚）：旧页向上滚出、新页从下滚入；
      //   左切页键（上一页/向上滚）：旧页向下滚出、新页从上滚入。回绕/多步时中间页依次经过。
      // 左右信息列不再参与这段滚动（分别由 drawShipInfo 按其独立页码绘制）。
      ctx.save();
      clipPanelWeb(0,top-2,S.W,bandH+4);
      for(let i=0;i<=steps;i++){
        const pg=((from+dir*i)%count+count)%count;
        // 任务2：下一/上一轮按键沿正确方向滚入并精确停靠在目标页（steps>1 也不漂移）。
        const dy=dir * (i - e * steps) * bandH;
        if(dy>=bandH-0.5||dy<=-bandH+0.5)continue;
        const h0=S.hits.length;
        ctx.save();
        ctx.translate(0,dy);
        drawSides(s,t,md,pg);
        ctx.restore();
        // Only the target page may leave hits behind; the outgoing/intermediate pages are never tappable.
        if(i!==steps)S.hits.length=h0;
      }
      ctx.restore();
    }
  }
  if(ship) drawShipInfo(s,t);
}
function rollContentWeb(r,p) {
  // 17.0.6：滚动由外层整列 translate 完成，内容本身不再渐隐或做短位移。
  if(!p||p.w>=.999)return;
  clipPanelWeb(r.x+3,r.y+5,r.w-6,r.h-10);
}



function drawChrome(s, t, md) {
  // 启动 reveal 第 2 段（aB）：中心徽标/标题立即出现，底部主体行（body）随后渐显（对齐 APK drawChrome/drawBody）。
  const rv = S.fx.reveal || null;
  const body = (fn) => {
    if (rv && rv.aB < 0.999) {
      if (rv.aB <= 0.001) return;
      ctx.save(); ctx.globalAlpha *= rv.aB; try { fn(); } finally { ctx.restore(); }
    } else fn();
  };
  if (md === 'ship') {
    drawShipCenter(s, t);
    body(() => drawShipBottom(s, t));
  } else {
    drawPlayerCenter(s, t);
    drawPlayerInfo(s, t);          // 玩家左右数据栏与 APK 一样属于 chrome，立即出现（不随 body 渐显）
    body(() => drawPlayerBottom(s, t));
  }
}
function drawPlayerCenter(s, t) {
  if (!S.fx.ghost) resetHullHoloWeb();
  const pal = P(), cx = L.cx, cy = L.cy, size = L.logoSize || (L.ringR * 2);
  // 与 Android drawPlayerInfo()/drawPlayerHull() 1:1 对齐：上方标题区、中心环、生命值/血氧/页面标签。
  const ab = L.above || { y: cy - size * 0.5 - 100, w: size + 60, h: 90 };
  const ty = ab.y + ab.h * 0.46;
  fitTxt(T('生命体征'), cx, ty, 27, 17, argb(pal.cream, 0.96), 'center', true, false, Math.max(120, ab.w));
  txt('VITALS · ON FOOT', cx, ty + 22, 12.5, argb(pal.dim, 225 / 255), 'center', true, false);
  // 旧 APK 中心雷达（玩家模式叠加 ECG 心跳/光晕；不显示载具护盾）。
  drawEmblemRings(cx, cy, size, t, 1, pal, { player: true });
  drawEmblemPlayer(cx, cy, size, t, s, pal);
  const below = L.below || { y: cy + size * 0.5 + 26, h: 60 };
  const by = below.y + below.h * 0.42;
  const pn = playerPages();
  const turn = pageTurnWeb(t);
  // 17.0.6 任务1：玩家模式原页面名位置同样改为 aUEC 余额（数字在上，aUEC 小字在下）。
  drawPageAuecWeb(s, cx, below.y + 19, below.y + 33);
  pageDots(cx, below.y + 48, pn, S.playerPage);
}
/** 17.0.6-Alpha1261230_8 T16：页面点阵上方的 aUEC 余额 —— 数字字号 ×1.15（24→27.6）、整体下移约 8 虚拟px，
 *  标签改「AUEC」；点击数字区域（数字+标签）在其上方弹出最近十条收支面板（drawAuecPanelWeb），
 *  命中区在页面点阵上方结束，不与下方 pageDots 冲突。 */
function drawPageAuecWeb(s, cx, yNum, yUnit) {
  const pal = P();
  const n = s && s.uec !== '' && s.uec != null && Number.isFinite(Number(s.uec)) ? Number(s.uec) : NaN;
  const num = Number.isFinite(n) ? Math.round(n).toLocaleString('en-US') : '—';
  const yn = yNum + 8, yu = yUnit + 8, fs = 24 * 1.15;
  txt(num, cx, yn, fs, argb(pal.cream, 0.96), 'center', true, false);
  txt('AUEC', cx, yu, 11, argb(pal.dim, 0.92), 'center', true, false);
  const hw = Math.max(170, measureT(num, fs, true, false) + 48);
  addHit('__auec', { x: cx - hw / 2, y: yn - fs * 0.62, w: hw, h: (yu + 9) - (yn - fs * 0.62) }, { shape: { kind: 'bevel', cut: 10 } });
  drawAuecPanelWeb(cx, yn);
}
/** T16：aUEC 收支面板 —— 首行「总收支 TOTAL BALANCE」（收入金 #F2C860 / 支出灰 #98A4B0），
 *  下面最近 10 条（最新在上）「±金额 · 收入 INCOME / 支出 EXPENSE · 时间」；记账数据沿用 scmfd.ledger.v1。 */
const AUEC_PANEL_GOLD_WEB = 0xFFF2C860, AUEC_PANEL_GRAY_WEB = 0xFF98A4B0;
function auecPanelStateWeb() { return S.auecPanel || (S.auecPanel = { open: false, rect: null }); }
function ledgerTimeWeb(at) {
  const d = new Date(Number(at) || 0);
  if (!isFinite(d.getTime())) return '—';
  const p = v => String(v).padStart(2, '0');
  return (d.getMonth() + 1) + '-' + p(d.getDate()) + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}
function drawAuecPanelWeb(cx, yNum) {
  const a = auecPanelStateWeb();
  if (!a.open || S.overlays.settings || S.overlays.theme || S.overlays.lang || S.overlays.cust || S.ringOpen) { a.rect = null; return; }
  const pal = P(), l = ledgerStateWeb();
  const GOLD = AUEC_PANEL_GOLD_WEB, GRAY = AUEC_PANEL_GRAY_WEB;
  const rows = 10, rowH = 33, headH = 96, pad = 14;
  const pw = clamp(Math.max(360, S.W * 0.26), 300, 460);
  const ph = headH + rows * rowH + pad;
  const px = clamp(cx - pw / 2, 10, Math.max(10, S.W - pw - 10));
  const py = Math.max(10, yNum - 16 - ph);   // 面板底边在数字上方约 16 虚拟px
  a.rect = { x: px, y: py, w: pw, h: ph };
  ctx.save();
  ctx.shadowColor = argb(GOLD, 0.30); ctx.shadowBlur = 16;
  rr(px, py, pw, ph, 16, argb(pal.bg, 0.985));
  ctx.restore();
  bevelBox(px, py, pw, ph, 16, null, argb(GOLD, 0.85), 1.8);
  line(px + 22, py + 1.4, px + 78, py + 1.4, argb(lighten(GOLD, 0.2), 0.95), 3);
  // 首行：总收支 TOTAL BALANCE + 收入（金）/ 支出（灰）
  txt(T('总收支'), px + pad + 4, py + pad + 18, 17, argb(lighten(GOLD, 0.25), 0.98), 'left', true, false);
  txt('TOTAL BALANCE', px + pad + 4 + measureT(T('总收支'), 17, true, false) + 10, py + pad + 19, 10, argb(pal.dim, 0.9), 'left', true, true);
  let inc = 0, exp = 0;
  for (const e of l.entries) { if (e.delta > 0) inc += e.delta; else exp += -e.delta; }
  const incS = '+' + inc.toLocaleString('en-US'), expS = '-' + exp.toLocaleString('en-US');
  txt(incS, px + pw - pad - 4, py + pad + 14, 19, argb(GOLD, 0.98), 'right', true, true);
  txt(T('收入'), px + pw - pad - 8 - measureT(incS, 19, true, true) - measureT(T('收入'), 13, true, true), py + pad + 16, 13, argb(pal.dim, 0.85), 'right', true, false);
  txt(expS, px + pw - pad - 4, py + pad + 44, 15, argb(GRAY, 0.95), 'right', true, true);
  txt(T('支出'), px + pw - pad - 8 - measureT(expS, 15, true, true) - measureT(T('支出'), 13, true, true), py + pad + 45, 13, argb(pal.dim, 0.85), 'right', true, false);
  // 最近 10 条（最新在上）：±金额 · 收入 INCOME / 支出 EXPENSE · 时间
  const listY = py + headH;
  const entries = l.entries.slice(-rows).reverse();
  if (!entries.length) txt(T('暂无资金变化记录'), px + pw / 2, listY + rows * rowH * 0.5, 15, argb(pal.dim, 0.8), 'center', false, false);
  entries.forEach((e, i) => {
    const ry = listY + i * rowH;
    const isIn = e.delta > 0;
    const col = isIn ? GOLD : GRAY;
    rr(px + pad, ry, pw - pad * 2, rowH - 5, 8, argb(mixColor(pal.panel2, isIn ? 0x6B5A24 : 0x3A424B, 0.16), 0.92));
    const amt = (isIn ? '+' : '-') + Math.abs(e.delta).toLocaleString('en-US');
    const kind = isIn ? T('收入') + ' INCOME' : T('支出') + ' EXPENSE';
    const tm = ledgerTimeWeb(e.at);
    txt(amt, px + pad + 14, ry + (rowH - 5) / 2 + 1, 16, argb(col, 0.98), 'left', true, true);
    fitTxt(kind + ' · ' + tm, px + pw - pad - 14, ry + (rowH - 5) / 2 + 1, 13, 9, argb(col, 0.82), 'right', false, false, pw - pad * 2 - 40 - measureT(amt, 16, true, true));
  });
  addHit('__auecpanel', { x: px, y: py, w: pw, h: ph }, { noHover: true });
}
/** Player emblem centre — Android drawPlayerHull(): glowing number, alert colour, life arc with comet head. */
function drawEmblemPlayer(cx, cy, size, t, s, pal) {
  const has = !!(s && s.hasPHealth && s.pHealthMax > 0);
  const frac = has ? clamp01(s.pHealth / s.pHealthMax) : 0;
  const lvl = S.alert.lvl || 0;
  const aCol = lvl === 3 ? pal.red : (lvl === 1 ? pal.yellow : (lvl === 4 ? pal.lime : 0));
  // 玩家模式生命值大数字：100 → 0 由米白平滑渐变到红色（告警色仅用于外圈/光晕）。
  const col = !has ? pal.dim : hullGradColorWeb(frac, pal);
  const hv = has ? String(Math.round(frac * 100)) : '—';
  // 缓动血量弧 + 受伤爆点
  if (has) {
    const dt = t - (S._pHullAt || 0);
    if (S._pHull === undefined || !hullMotionWeb() || dt > 500 || dt < 0) S._pHull = frac;
    else S._pHull += (frac - S._pHull) * (1 - Math.exp(-dt / 75));
    S._pHullAt = t;
    if (S._pHullPrev !== undefined && frac < S._pHullPrev - 0.004) S.fx.hullHitAt = t;
    S._pHullPrev = frac;
  } else { S._pHull = undefined; S._pHullPrev = undefined; }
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
  let ts = size * 0.50;
  let numW = measureT(hv, ts, true, true);
  const maxW = size * 0.57;
  if (numW > maxW && numW > 0) { ts *= maxW / numW; numW = measureT(hv, ts, true, true); }
  if (!hullMotionWeb()) hb = 0;
  const dcol = pop > 0.05 ? mixColor(col, pal.red, 0.45 * pop) : col;
  const baseY = cy + ts * 0.34;
  const shownV = has ? String(Math.round(shown * 100)) : '—';
  // 大号生命数字不再带 %（Android drawPlayerHull：hv = round(frac*100)），血氧小字保留 %。
  textGlowWeb(shownV, cx, baseY, ts, argb(dcol, 1), argb(aCol || pal.mint, has ? 0.30 : 0));
  if (s && s.hasOxygen && s.pOxygenMax > 0) {
    const ox = clamp01(s.pOxygen / s.pOxygenMax);
    txt(T('血氧') + ' ' + Math.round(ox * 100) + '%', cx, cy + size * 0.235, size * 0.052,
      argb(ox < 0.30 ? pal.red : pal.sky, 235 / 255), 'center', true, true, 'alphabetic');
  }
  // 外圈生命弧：与移动端相同，低血/告警时整圈同步变色
  const rr0 = size * 0.5 + 12, sw = 7;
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
  if (pop > 0 && hullMotionWeb()) circle(cx, cy, rr0 + 8, null, argb(ringCol, pop * 0.7), 2);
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
/** 17.0.6：语音播报环当前是否应绘制 —— 层级为 ring > 星动栏 > 其他 UI；
 *  全屏设置 / 更新面板打开时不绘制（由 overlay 分支接管）。 */
function ringMenuShownWeb(t) {
  if (!ringAllowed()) return false;
  const o = S.overlays || {};
  if (o.settings || o.theme || o.lang || o.cust || o.update) return false;
  return !!(S.ringOpen || (S.ringCloseAt && t - S.ringCloseAt < RING_CLOSE_MS));
}
function closeRing(animate) {
  if (!S.ringOpen) return;
  S.fx.ringCloseFrom = ringOpacityWeb(Date.now());
  S.ringOpen = false;
  S.ringCloseAt = animate === false ? 0 : Date.now();
  if (S.pressed && S.pressed.indexOf('__ring') === 0) S.pressed = null;
}
function ringOpacityWeb(t) {
  if (!hullMotionWeb()) return +S.ringOpen;
  const start = S.fx.ringFrom || 0;
  if (!S.ringOpen) return S.ringCloseAt ? (S.fx.ringCloseFrom || 0) * (1 - fxSmooth(fxBurst(t,S.ringCloseAt,RING_CLOSE_MS*(.44+.56*(S.fx.ringCloseFrom||0))))) : 0;
  const u=fxBurst(t,S.ringAt,RING_OPEN_MS*(1-start*.62));
  return start+(1-start)*(1-(1-u)*(1-u));
}
function openRing() {
  S.fx.ringFrom = ringOpacityWeb(Date.now());
  if(S.fx.ringFrom<=.01 || S.ringMode!==effectiveMode()){
    S.ringView='root';S.ringPage=0;S.fx.orbit=null;
  }
  S.ringOpen=true;S.ringMode=effectiveMode();
  S.ringAt = Date.now();if(S.fx.orbit)S.fx.orbit.opened=S.ringAt; S.ringCloseAt = 0; S.notifExpand = false; S.voice.modalOpen = false;
}
function toggleRing() { if (S.ringOpen) closeRing(true); else openRing(); }
function ringGo(view) { S.ringView = view; S.ringPage = 0; S.notifExpand = false; }
function ringIsLocal() { return S.preview || !S.connected || !S.token; }
/** 17.0.6-Alpha1261230_8 T09g：右栏等待播报队列（最多 3 条，已播报的不显示；全空返回空数组 → 显示「—」）。
 *  在线时来自 SSE voice_queue / /api/voice/state；预览/未连接时读本地预览队列（S.voice.queue，默认空）。 */
function ringVoiceQueueWeb() {
  const q = S.voice && Array.isArray(S.voice.queue) ? S.voice.queue : [];
  return q.filter(x => typeof x === 'string' && x.trim()).slice(0, 3).map(x => x.trim().slice(0, 64));
}
function ringVoiceStatus() {
  if (S.preview) return { label: '预览就绪', sub: '本机设置 · 连接后同步', on: true, warn: false };
  if (!S.connected) return { label: '未连接', sub: '请先连接星桥', on: false, warn: true };
  const eng = S.voice.engine || {};
  if (eng.ready) return { label: '引擎在线', sub: eng.python === 'bundled' ? '内置语音内核' : '系统语音内核', on: true, warn: false };
  return { label: '引擎离线', sub: (eng.error || '点按重连').slice(0, 16), on: false, warn: true };
}
function ringModel() {
  const v = S.voice, st = v.settings, preview = ringIsLocal();
  const back = { key: '__ring:back', icon: 'back', label: '返回', value: '主环', sub: 'BACK', isBack: true };
  if (S.ringView === 'root') {
    const cnt = voiceEnabledCount(st), stat = ringVoiceStatus(), ai = st.ai_brain || {};
    const engV = /^[0-9][\w.-]{1,24}$/.test(v.engine?.version || '') ? ' ' + v.engine.version : '';
    const al = ((v.engine && v.engine.telemetry) || {}).auto_landing || {};
    const lang = st.language === 'en' ? 'en' : 'zh';
    return {
      title: '语音播报', sub: 'VERSE  COPILOT',
      items: [
        { key: '__ring:master', icon: 'power', label: '播报总开关', value: st.mute ? '已静音' : '播报中', sub: st.mute ? '点按开启播报' : 'MASTER VOICE ON', on: !st.mute, warn: st.mute },
        // 17.0.6-r7：根环右上角标签恢复为「音色」（原「音色/音量」，去掉“/音量”）；R8 起音量/语速仅在左侧读数条上调整。
        { key: '__ring:go:voice', icon: 'voice', label: '音色', value: st.voice_label, sub: T('点按切换音色'), on: true },
        { key: '__ring:go:alerts', icon: 'list', label: '播报项目', value: cnt.on + ' / ' + cnt.total + T(' 项'), sub: 'ALERT ITEMS', on: cnt.on > 0 },
        { key: '__ring:test', icon: 'test', label: '试听播报', value: '电脑端试听', sub: 'TEST VOICE', accent: true },
        { key: '__ring:report', icon: 'report', label: '播报飞船状态', value: '一键播报', sub: 'SHIP STATUS REPORT', accent: true },
        { key: '__ring:ai', icon: 'ai', label: 'AI 大脑', value: ai.configured ? '已配置' : '未接入', sub: ai.configured ? ai.key_hint : '可选 · 不接也能播', on: !!ai.configured },
        { key: '__ring:go:hf', icon: 'alert', label: '高频警告', value: (() => { const hl = hfNormalizeList(st.hf_alerts); const diff=hl.filter((x,i)=>x.freq!==HF_ALERT_DEFAULT[i].freq).length;return diff?(diff+T(' 项自定义')):T('按项目重复'); })(), sub: 'REPEAT ALERTS · 逐项频率', on: true },
        { key: '__ring:autoland', icon: 'radar', label: '降落提示', value: al.active ? (al.stage_text || '进行中') : '仅提醒 · 手动降落', sub: al.active ? '点按停止 · STOP' : '仅语音提醒 · 手动降落', on: !!al.active, accent: !al.active, warn: !!al.active },
        { key: '__ring:go:status', icon: 'status', label: '语音状态', value: stat.label, sub: stat.sub, on: stat.on, warn: stat.warn }
      ]
    };
  }
  if (S.ringView === 'voice') {
    const all=st.voices?.length?st.voices:VOICE_CATALOG_DEFAULT;
    // 17.0.6-r7：音色页按 baseline 恢复 8 音色/页；去掉「音量」键；保留「试听播报」与「播报参数」(go:tune → tune/播报参数页)。
    const items = [];
    (all.length ? all : VOICE_CATALOG_DEFAULT).forEach(vo => {
      const offBad = vo.available === false || vo.available === null;
      return items.push({
        key: '__ring:voice:' + vo.id, icon: vo.kind === 'offline' ? 'wave' : 'voice',
        label: vo.label, value: ({offline:'离线引擎',system:'系统保底',custom:'本机音色'})[vo.kind]||(vo.lang==='en'?'英文在线':'中文在线'),
        sub: vo.sub, on: st.voice_id === vo.id, active: st.voice_id === vo.id, disabled: offBad,
        badge: st.voice_id === vo.id ? '当前' : (offBad ? '不可用' : '')
      });
    });
    items.push({ key: '__ring:test', icon: 'test', label: '试听播报', value: '当前音色', sub: 'TEST VOICE', accent: true });
    items.push({ key: '__ring:lang', icon: 'voice', label: '播报语言', value: st.lang_label || '中文', sub: 'LANGUAGE', on: true });
    items.push({ key: '__ring:go:tune', icon: 'preset', label: '播报参数', value: T('语速与预设'), sub: 'TUNING', on: true });
    items.push(back);
    return { title: T('音色'), sub: (all.length || 1) + T(' 种音色 · 8 / 页'), items };
  }
  if (S.ringView === 'hf') {
    const list = hfNormalizeList(st.hf_alerts);
    const perPage = HF_PER_PAGE;
    const pages = Math.max(1, Math.ceil(list.length / perPage));
    const pg = clamp(S.ringPage | 0, 0, pages - 1);
    const slice = list.slice(pg * perPage, pg * perPage + perPage);
    const items = slice.map(h => ({
      // 任务6：移除所有加减键；点按整项向下轮换频率（可循环）。
      key: '__ring:cycle:hf_' + h.code, icon: 'alert', label: T(h.label), value: hfFreqLabel(h.freq), sub: h.sub,
      on: h.freq !== -1, tuneKey: 'hf_' + h.code, hfCode: h.code
    }));
    while (items.length < perPage) items.push({ key: '__ring:noop', icon: 'alert', label: '—', value: '', sub: '', disabled: true });
    // T09i：第一页时「上一页」=「返回」主环；最后一页「下一页」置灰不可点。
    items.push(pg > 0
      ? { key: '__ring:hfpage:' + (pg - 1), icon: 'prev', label: T('上一页'), value: T('第 ') + pg + T(' 页'), sub: 'PREV' }
      : { key: '__ring:pageback', icon: 'back', label: T('返回'), value: '主环', sub: 'BACK' });
    items.push({ key: '__ring:hfpage:' + (pg + 1), icon: 'next', label: T('下一页'), value: pg < pages - 1 ? (T('第 ') + pg + 2 + T(' 页')) : T('已是末页'), sub: 'NEXT', disabled: pg >= pages - 1 });
    items.push(back);
    return { title: T('高频警告'), sub: T('点按循环切换频率 · 每 5 秒 / 15 秒 / 30 秒 / 60 秒 / 3 分钟') + ' · ' + T('第 ') + (pg + 1) + ' / ' + pages + T(' 页'), items };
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
    items.push(pg > 0
      ? { key: '__ring:alertpage:' + (pg - 1), icon: 'prev', label: T('上一页'), value: T('第 ') + pg + T(' 页'), sub: 'PREV' }
      : { key: '__ring:pageback', icon: 'back', label: T('返回'), value: '主环', sub: 'BACK' });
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
      // 任务6：移除 +/- 键；点按调节项向下循环（频率项），不可调项仅展示。
      key: (sp.key === 'alert_frequency' ? '__ring:cycle:tune:' + sp.key : '__ring:tune:info:' + sp.key),
      icon: iconFor(sp.key), label: T(sp.label), value: T(sp.display), sub: sp.sub,
      on: !sp.locked, tuneKey: sp.key
    }));
    while (items.length < perPage) items.push({ key: '__ring:noop', icon: 'preset', label: '—', value: '', sub: '', disabled: true });
    items.push(pg > 0
      ? { key: '__ring:tunepage:' + (pg - 1), icon: 'prev', label: T('上一页'), value: T('第 ') + pg + T(' 页'), sub: 'PREV' }
      : { key: '__ring:pageback', icon: 'back', label: T('返回'), value: '主环', sub: 'BACK' });
    items.push({ key: '__ring:tunepage:' + (pg + 1), icon: 'next', label: T('下一页'), value: pg < pages - 1 ? (T('第 ') + (pg + 2) + T(' 页')) : T('已是末页'), sub: 'NEXT', disabled: pg >= pages - 1 });
    items.push(back);
    // 17.0.6-r7：播报参数页的右侧栏恢复语速预设（Android R7：RING_PRESET 的 presets 进 tools 栏）。
    for (const p of (st.presets || [])) {
      if (!p || !p.id) continue;
      items.push({ key: '__ring:preset:' + p.id, icon: 'preset', label: p.label, value: T('语速 ') + p.rate, sub: p.sub || '', on: p.id === st.preset });
    }
    return { title: T('播报参数'), sub: T('点按循环切换告警频率') + ' · ' + T('第 ') + (pg + 1) + ' / ' + pages + T(' 页'), items };
  }
  if (S.ringView === 'status') {
    const eng = v.engine || {}, tel = eng.telemetry || {};
    const cnt = voiceEnabledCount(st);
    const voices = st.voices && st.voices.length ? st.voices : VOICE_CATALOG_DEFAULT;
    const offOn = voices.filter(x => x.kind === 'offline' && x.available !== false && x.available !== null).length;
    const engReady = preview ? true : !!eng.ready;
    const items = [
      back,
      { key: '__ring:info:engine', icon: 'status', label: '语音引擎', value: preview ? '预览模式' : (engReady ? '在线' : '离线'), sub: preview ? ('VerseCopilot 0.2.1 · ' + T('连接星桥后启用')) : (engReady ? ('VerseCopilot ' + ((eng.version) || '0.2.1') + ' · ' + (eng.python === 'bundled' ? T('内置 Python') : T('系统 Python'))) : String(eng.error || T('未就绪')).slice(0, 18)), on: engReady, warn: !engReady },
      { key: '__ring:info:bridge', icon: 'link', label: '单星桥', value: S.preview ? '预览' : (S.connected ? '已连接' : '未连接'), sub: S.preview ? '本机设置' : ('StarBoxV ' + (v.bridge && v.bridge.version ? v.bridge.version : VERSION)), on: !!(S.connected || S.preview) },
      { key: '__ring:info:telemetry', icon: 'radar', label: '游戏遥测', value: S.preview ? '模拟数据' : (tel.telemetry_connected ? '已连接' : '待机'), sub: S.preview ? T('预览驾驶舱') : (tel.ship_name || tel.status_text || T('等待游戏遥测')), on: S.preview || !!tel.telemetry_connected },
      { key: '__ring:info:ai', icon: 'ai', label: 'AI 大脑', value: st.ai_brain && st.ai_brain.configured ? '已配置' : '未接入', sub: st.ai_brain && st.ai_brain.configured ? T('电脑端已保存') : T('不影响基础播报'), on: !!(st.ai_brain && st.ai_brain.configured) },
      { key: '__ring:restart', icon: 'restart', label: '重连引擎', value: '点按重载', sub: 'RELOAD ENGINE', accent: true, disabled: preview },
      { key: '__ring:test', icon: 'test', label: '试听播报', value: '电脑端试听', sub: 'TEST VOICE', accent: true }
    ];
    return { title: '语音状态', sub: T('单星桥 · 星声内核 · ') + cnt.on + '/' + cnt.total + T(' 项开启'), items };
  }
  return { title: '语音播报', sub: webText('星声','StarVoice'), items: [] };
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
  } else if (name === 'report') {
    ctx.strokeRect(-s * 0.78, -s * 0.66, s * 0.86, s * 1.32);
    for (const yy of [-0.30, 0, 0.30]) {
      ctx.beginPath(); ctx.moveTo(-s * 0.58, yy * s); ctx.lineTo(-s * 0.16, yy * s); ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(s * 0.20, 0, s * 0.34, -1.431, 1.431); ctx.stroke();
    ctx.beginPath(); ctx.arc(s * 0.20, 0, s * 0.62, -1.361, 1.361); ctx.stroke();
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
    const dir = name === 'prev' ? 1 : -1;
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
// Voice is a modal instrument. All coordinates, including hit regions, use the
// live centre of the same ship / player / waiting projection as the cockpit.
const orbTurn = Math.PI*2;
function orbParts(){
  const m=ringModel(), view=S.ringView, st=S.voice.settings;
  const get=k=>m.items.find(it=>it.key==='__ring:'+k);
  const dock=[], pages=[];
  let keys=m.items.filter(it=>!it.isBack&&it.key!=='__ring:noop'), page=S.ringPage, total=1;
  if(view==='root'){
    // 17.0.6-r7：恢复 baseline b72 的 6 扇区根环（顺序/位置同参考实拍）：
    // 顶=播报总开关、右上=音色、右下=播报项目、底=试听播报、左下=高频警告、左上=播报飞船状态。
    // 语音状态 / AI 大脑 / 降落提示 回到右侧栏工具区（dock），不再占用环扇区。
    keys=['master','go:voice','go:alerts','test','go:hf','report'].map(get);
    dock.push(get('go:status'),get('ai'),get('autoland'));
  }else if(view==='voice'){
    // 音色页：8 个音色/页（baseline）；右侧栏工具 = 试听播报 / 播报语言 / 播报参数（Android R7 同款三工具）。
    dock.push(get('test'),get('lang'),get('go:tune'));
    const voices=keys.filter(it=>it.key.startsWith('__ring:voice:'));
    total=Math.max(1,Math.ceil(voices.length/8));
    page=clamp(page,0,total-1);keys=voices.slice(page*8,page*8+8);
    // T09i：音色页第一页「上一页」=「返回」主环，最后一页「下一页」置灰。
    if(total>1)for(const d of [-1,1])pages.push(d<0&&page===0
      ?{key:'__ring:pageback',icon:'back',label:T('返回'),value:'主环',disabled:false}
      :{key:'__ring:voicepage:'+(page+d),icon:d<0?'prev':'next',
        label:d<0?T('上一页'):T('下一页'),
        value:page+d>=0&&page+d<total?(T('第 ')+(page+d+1)+T(' 页')):(d<0?T('已是首页'):T('已是末页')),
        disabled:page+d<0||page+d>=total});
  }else if(view==='tune'){
    // 播报参数页：环内 5 个调节项（仅告警频率可调）；右侧栏放语速预设（最多 3 个），分页大键在右下。
    pages.push(...keys.filter(it=>it.icon==='prev'||it.icon==='next'||it.icon==='back'));
    keys=keys.filter(it=>it.icon!=='prev'&&it.icon!=='next'&&it.icon!=='back');
    const presets=keys.filter(it=>it.key.indexOf('__ring:preset:')===0);
    dock.push(...presets.slice(0,3));
    keys=keys.filter(it=>it.key.indexOf('__ring:preset:')!==0);
    const tuning=(st.tuning&&st.tuning.length)?st.tuning:voiceBuildTuning(st);
    total=Math.max(1,Math.ceil(tuning.length/5));
    page=clamp(page,0,total-1);
  }else if(view==='alerts'||view==='hf'){
    // 播报项目 7/页、播报参数 5/页、高频警告 9/页（26 项共 3 页）；上一页/下一页在右侧栏底部大键，不在环内。
    pages.push(...keys.filter(it=>it.icon==='prev'||it.icon==='next'||it.icon==='back'));
    keys=keys.filter(it=>it.icon!=='prev'&&it.icon!=='next'&&it.icon!=='back');
    const per=view==='hf'?HF_PER_PAGE:view==='tune'?5:7;
    const listLen=view==='hf'?hfNormalizeList(st.hf_alerts).length
      :view==='tune'?((st.tuning&&st.tuning.length)?st.tuning:voiceBuildTuning(st)).length
      :(st.alerts_meta||VOICE_ALERTS_DEFAULT).length;
    total=Math.max(1,Math.ceil(listLen/per));
    page=clamp(page,0,total-1);
  }else if(view==='status'){
    keys=keys.filter(Boolean);
  }
  keys=keys.filter(Boolean);
  if(S.fx.orbDemo){
    for(const it of keys.concat(dock)){
      if(!it)continue;
      if(it.key==='__ring:test'){it.value='连接后试听';it.sub='连接星桥后在电脑端试听'}
      if(it.key==='__ring:autoland'){it.value='仅预览';it.sub='连接游戏后可用'}
      if(it.key==='__ring:info:bridge'||it.key==='__ring:info:telemetry')it.value='预览模式';
    }
  }
  return {view,title:m.title,sub:m.sub,keys,dock:dock.filter(Boolean),pages,page,total,
    id:view+'/'+page+(view==='voice'?'/'+st.language:'')};
}
function orbText(str,x,y,sz,col,w,align='left',bold=false,num=false){
  fitTxt(str||'—',x,y,sz,Math.min(14,sz),col,align,bold,num,w);
}
function orbDot(x,y,r,col){
  ctx.beginPath();ctx.arc(x,y,r,0,orbTurn);ctx.fillStyle=col;ctx.fill();
}
function orbArc(r,a,b,c,w){
  ctx.beginPath();ctx.arc(0,0,r,a,b);ctx.strokeStyle=c;ctx.lineWidth=w;ctx.stroke();
}
function orbChrome(p){
  const base=mixColor(p.bg,p.light?0xffffffff:0xff01080c,.62);
  return {base, pane:mixColor(base,p.panel2,.32),edge:mixColor(base,p.line2,.66),
    hi:p.mint,white:p.cream,soft:mixColor(p.dim,p.cream,.32),warm:p.hot,
    dim:p.dim,red:p.red,alt:p.sky,ink:p.light?0xffffffff:0xff08140f};
}
function orbLayout(){
  const c=S.ringC||{cx:L.cx,cy:L.cy}, W=S.W,H=S.DH;
  const x=c.cx,y=c.cy;
  const z=clamp(Math.min((Math.min(y,H-y)-10)/412,(Math.min(x,W-x)-304)/412),.72,1.32);
  const side=Math.min(x,W-x)-412*z;
  const w=Math.min(350,side-60),pad=Math.max(28,(side-w)/2-4);
  // 17.0.6-r7：顶栏/星动栏在语音环打开期间整层隐藏（与 Android R7 一致），侧栏按 baseline 从 ring 顶对齐。
  return {x,y,z,W,H,w,left:pad,right:W-pad-w,top:y-375*z};
}
function orbTouch(key,r,enable,extra){
  if(enable&&S.ringOpen)addHit(key,r,extra);
}
function orbRegion(key,r,arm){
  orbTouch(key,r,arm);
  const pos=S.mouse;
  return key===S.pressed||(pos?.inside&&inRect(pos,r));
}
function orbTween(name,on,t,delay=110){
  return clamp01(motionTrackWeb('orbit:'+name,Number(!!on),t,delay));
}
// A folded line bundle follows the input envelope. This is a graphic of the
// voice settings and recent interaction, never a microphone or VU reading.
function orbWave(x,y,w,gain,t,c,power){
  const live=hullMotionWeb(),ph=live?t*.0015:0;
  const n=live&&(S.quality||1)<.86?6:13;
  ctx.save();ctx.translate(x,y);ctx.lineCap='round';
  line(0,0,w,0,argb(c.edge,.42),1);
  for(let j=0;j<n;j++){
    const k=j/(n-1), bias=k-.5;
    ctx.beginPath();
    for(let i=0;i<=68;i++){
      const a=i/68, env=Math.sin(a*Math.PI);
      const bend=Math.sin(a*6.2+ph*.78+bias*1.8);
      const f=Math.sin(a*10.4-ph+bias*2.6+bend*.94);
      const b=Math.sin(a*15+ph*.62-bias*3);
      const A=env*(.4+.6*env)*gain;
      const Y=A*(f*.67+b*.30+bias*.31);
      if(i===0)ctx.moveTo(0,Y);else ctx.lineTo(w*a,Y);
    }
    ctx.strokeStyle=argb(j===0?c.warm:j===n-1?c.white:c.hi,(j===0||j===n-1?.79:.15+.26*k)*power);
    ctx.lineWidth=j===0?2.2:1.2;ctx.stroke();
  }
  ctx.restore();
}
function orbMeter(x,y,w,key,label,value,amount,t,c,hot){
  // R8：左侧读数条直接可调（点击即设值、按住拖动实时设值）——底部细轨 + 斜刻度填充 + 圆形滑块；
  // 悬停/拖动时整体提亮并放大滑块，给出可交互反馈。
  orbText(label,x,y,20,argb(hot?c.white:c.soft,1),w*.57);
  orbText(value,x+w,y-2,30,argb(c.white,1),w*.42,'right',false,true);
  const z=clamp01(motionTrackWeb('orb:'+key,amount,t,246));
  line(x,y+35,x+w,y+35,argb(c.edge,.72),2.2);
  line(x,y+35,x+w*z,y+35,argb(c.hi,.42+.5*(hot?1:0)),3);
  for(let i=0;i<36;i++){
    const a=x+i*w/36;
    line(a,y+31,a+3.1,y+19,argb(mixColor(c.edge,c.hi,clamp01(z*36-i)),hot?.98:.94),Math.max(2,w/36-3.4));
  }
  const kx=x+w*z;
  ctx.beginPath();ctx.arc(kx,y+25,hot?8.5:7,0,orbTurn);ctx.fillStyle=argb(c.white,hot?.98:.9);ctx.fill();
  ctx.strokeStyle=argb(c.hi,hot?.98:.8);ctx.lineWidth=hot?3:2.2;ctx.stroke();
  if(hot){ctx.beginPath();ctx.arc(kx,y+25,13.5,0,orbTurn);ctx.strokeStyle=argb(c.hi,.34);ctx.lineWidth=2;ctx.stroke();}
}
/** 17.0.6-r7：侧栏局部深色渐变底（与 Android R7 voiceRails 同方案）—— 不是全屏遮罩，也不注册命中区。
 *  仅覆盖左右两栏区域：从屏幕外缘 244/255 不透明度，到栏内侧 236/255，再向中心 120px 渐隐到 0；
 *  中心孔、环、下排大键保持可见；未被面板控件占用的背景按键仍然可以点击（且不关闭语音环）。 */
function orbSidePlate(g,c,side,k,ins){
  const a=clamp01(ins); if(a<=0.004) return;
  const H=g.H||S.DH;
  // 17.0.6 修复：shift / ba / bb 必须保留（旧版被误删会导致语音环打开时每帧抛 ReferenceError，
  // 触发「界面绘制中断，正在恢复…」并清空命中区 → 整界面假死）。
  const shift=(1-ins)*20, ba=244/255, bb=236/255;
  ctx.save(); ctx.globalAlpha*=a;
  // 任务6：左右渐变底改为贯穿整屏高度的上下衰减条带，上下边缘自然渐隐，不再在下方形成生硬分割线。
  const ringEdge=g.x-380*g.z-4;
  const N=20, sh=Math.ceil(H/N);
  for(let i=0;i<N;i++){
    const yy=i*sh, vmid=(i+0.5)/N;
    const va=clamp01(Math.min(1,vmid/0.18))*clamp01(Math.min(1,(1-vmid)/0.18));
    const vv=va*va*(3-2*va);
    if(side<0){
      const x=g.left-shift, end=Math.max(x+40,Math.min(x+g.w+120,ringEdge));
      const p=Math.max(0.01,Math.min(0.99,(x+g.w)/Math.max(1,end)));
      const gr=ctx.createLinearGradient(0,0,end,0);
      gr.addColorStop(0,argb(c.base,ba*vv)); gr.addColorStop(p,argb(c.base,bb*vv)); gr.addColorStop(1,argb(c.base,0));
      ctx.fillStyle=gr; ctx.fillRect(0,yy,end,sh+0.6);
    }else{
      const x=g.right+shift, ringRightEdge=g.x+380*g.z+4;
      const start=Math.min(x-40,Math.max(x-120,ringRightEdge+4));
      const p=Math.max(0.01,Math.min(0.99,(x-start)/Math.max(1,g.W-start)));
      const gr=ctx.createLinearGradient(start,0,g.W,0);
      gr.addColorStop(0,argb(c.base,0)); gr.addColorStop(p,argb(c.base,bb*vv)); gr.addColorStop(1,argb(c.base,ba*vv));
      ctx.fillStyle=gr; ctx.fillRect(start,yy,g.W-start,sh+0.6);
    }
  }
  ctx.restore();
}
/** 左侧信息栏（恢复 baseline b72 布局）：VERSE COPILOT / 页面标题 / 当前音色姓名 / 波形 / 音量与语速读数条。
 *  根环不绘制左下「收起语音环」键（点中心圈收起）；T09h 起二级页也不再画左下「返回」大键（返回入口在右下分页键）。 */
function orbLeft(g,c,state,m,t,k,arm){
  const st=S.voice.settings, w=g.w, root=m.view==='root';
  const ins=fxSmooth((k-.10)/.85);
  if(ins<=0.004) return;
  orbSidePlate(g,c,-1,k,ins);
  const x=g.left, z=g.z;
  ctx.save();ctx.translate(x-(1-ins)*22,g.top);ctx.scale(1,z);ctx.globalAlpha*=ins;
  const h=argb(c.hi,1),white=argb(c.white,1),dim=argb(c.soft,.93);
  for(let i=0;i<3;i++)line(1+8*i,13,7+8*i,-1,argb(c.hi,1-i*.22),4.2);
  orbText('VERSE  COPILOT',36,7,16,h,w-37,'left',true,true);
  const phase=motionChangeWeb('orb-view',m.view,t,290);
  ctx.save();clipPanelWeb(-3,30,w+6,75);
  orbText(m.title,0,64+(1-phase)*40,43,argb(c.white,.32+.68*phase),w,'left',true);
  ctx.restore();
  line(0,116,w,116,argb(c.edge,.64),1.3);line(0,116,40,116,h,3);
  const muted=orbTween('mute',st.mute,t,320);
  orbText(st.mute?'已静音':'当前音色',0,160,18,dim,w,'left',false);
  const morph=motionChangeWeb('orb-voice',st.voice_id,t,320);
  orbText(st.voice_label,0,205+(1-morph)*14,34,white,w,'left',false);
  orbText(st.voice_sub,0,241,16,dim,w);
  const burst=hullMotionWeb()?Math.sin(fxBurst(t,state.tap,610)*Math.PI):0;
  const gain=(28+state.level*18+burst*16)*(1-muted*.96);
  orbWave(0,326,w,gain,t,c,1-muted*.55);
  // R8：左侧两条读数条作为音量/语速的唯一直接控制器：命中覆盖整条（含无障碍余量），点击即设值、按住拖动实时设值。
  // 值域：音量 0–100（条宽线性映射并取整）；语速 110–280（按条宽映射并取整到 10）。
  S.ringBars={
    volume:{x:g.left,y:g.top+440*z,w:w*z,h:56*z},
    rate:{x:g.left,y:g.top+539*z,w:w*z,h:56*z}
  };
  const _hoverBar=(kind)=>{const q=S.ringBars[kind],p=S.mouse;return !!(p&&p.inside&&p.x>=q.x-10*z&&p.x<=q.x+q.w+10*z&&p.y>=q.y-22*z&&p.y<=q.y+42*z);};
  const rateSpec=st.tuning?.find(a=>a.key==='voice_rate');
  orbMeter(0,440,w,'volume','音量',st.volume+'%',st.volume/100,t,c,_hoverBar('volume')||S.ringDrag?.kind==='volume');
  orbMeter(0,539,w,'rate','语速',String(st.voice_rate),(st.voice_rate-(rateSpec?.min||110))/((rateSpec?.max||280)-(rateSpec?.min||110)),t,c,_hoverBar('rate')||S.ringDrag?.kind==='rate');
  if(arm){
    orbTouch('__ring:mix:volume',{x:g.left-10*z,y:g.top+418*z,w:w*z+20*z,h:64*z},true);
    orbTouch('__ring:mix:rate',{x:g.left-10*z,y:g.top+517*z,w:w*z+20*z,h:64*z},true);
  }
  // 17.0.6-Alpha1261230_8 T09h：删除二级菜单左下角的「返回」大键 —— 返回入口统一移到
  // 右下角分页键（第一页时「上一页」变为「返回」，见 orbRight）；主页环布局保持不变。
  // T09g 功能保全：右栏中段清空改显等待队列后，原右栏工具行（语音状态 / AI 大脑 / 降落提示 /
  // 试听·语言·参数 / 语速预设）移到左下原「返回」键的位置 —— ≤3 个小方块（图标 + 名称），与安卓同款。
  (m.dock||[]).slice(0,3).forEach((it,i)=>{
    const n=Math.max(1,Math.min(3,m.dock.length)),gap=10,tw=(w-gap*(n-1))/n,x0=i*(tw+gap),y0=660,bh=76;
    const hit=orbRegion(it.key,{x:x0,y:g.top+y0*z,w:tw*z,h:bh*z},arm&&!it.disabled);
    const u=orbTween('strip'+i,!!hit&&!it.disabled,t);
    ctx.save();
    if(it.disabled)ctx.globalAlpha*=.5;
    bevelBox(x0,y0,tw,bh,10,argb(mixColor(c.pane,c.hi,.16*u),1),argb(c.hi,.5+.4*u),1.4);
    ringIcon(it.icon,x0+tw/2,y0+24,14,argb(c.hi,.85+.15*u),2.2);
    orbText(T(it.label||''),x0+tw/2,y0+52,17,argb(c.white,.98),tw-12,'center',true);
    if(it.on)orbDot(x0+tw-9,y0+9,3.5,argb(c.hi,1));
    ctx.restore();
  });
  ctx.restore();
}
/** 右侧信息栏（baseline b72 布局 + T09 改版）：● 播报中/已静音、当前 title + 详情；
 *  中段（主环下方细线 → 分页区上方细线）= 等待播报队列三条文字（T09g，原工具行/信息对移除）；
 *  分页页右下「上一页 / 下一页」竖向排列、双倍大小（T09i，首页上键=返回主环、末页下键置灰），
 *  非分页页右下为播报项目计数。 */
function orbRight(g,c,state,m,t,k,arm,focus){
  const z=g.z,w=g.w,x=g.right;
  const ins=fxSmooth((k-.12)/.86);
  if(ins<=0.004) return;
  orbSidePlate(g,c,1,k,ins);
  ctx.save();ctx.translate(x+20*(1-ins),g.top);ctx.scale(1,z);ctx.globalAlpha*=ins;
  const st=S.voice.settings,local=ringIsLocal(), cnt=voiceEnabledCount(st);
  const h=argb(c.hi,1),white=argb(c.white,1),dim=argb(c.soft,.96);
  const active=!st.mute, signal=active?c.hi:c.warm;
  orbDot(6,8,5,argb(signal,1));
  orbText(active?'播报中':'已静音',23,8,18,argb(signal,1),w*.86,'left',true);
  line(0,43,w,43,argb(c.edge,.6),1);
  const explicit=S.failMsg&&S.failAt&&t-S.failAt<2600&&S.failAt>=S.ringAt?
    [S.failInfo?m.title:T('语音状态'),S.failMsg]:t-state.noteAt<2050?state.note:null;
  const selection=focus||state.picked;
  const selected=m.keys.concat(m.dock).find(v=>v.key===selection || (v.adjust&&selection?.startsWith('__ring:tune:'+v.tuneKey+':')));
  const pages={root:'主环',alerts:'播报项目',tune:'播报参数',voice:'音色',hf:'高频警告',status:'语音状态'};
  const title=explicit?.[0]||selected?.label||pages[m.view];
  const detail=explicit?.[1]||selected?.sub||(m.view==='root'?'VERSE  COPILOT':m.sub);
  const fade=motionChangeWeb('orb-detail',title,t,220);
  orbText(title,0,93+(1-fade)*14,29,argb(c.white,.48+.52*fade),w,'left',true);
  orbText(detail,0,139,17,dim,w);
  line(0,186,w,186,argb(c.edge,.64),1);
  // 17.0.6-Alpha1261230_8 T09g：「主环」下方细线 → 分页区上方细线之间清空（原工具行/信息对移除），
  // 改为显示等待播报队列的三条文字：每条单行省略、正文字体、暗色，第一条稍亮；不足三条留空，全空显示「—」；
  // 已播报的不显示（队列本身只含等待项）；预览/未连接用本地预览队列（S.voice.queue，默认空 →「—」）。
  {
    const q = ringVoiceQueueWeb();
    if (q.length) {
      for (let i = 0; i < 3; i++) {
        if (!q[i]) break;
        orbText(q[i], 0, 224 + i * 38, 19, i === 0 ? argb(mixColor(c.soft, c.white, 0.30), 1) : argb(c.soft, .62), w, 'left', false);
      }
    } else orbText('—', 0, 224, 19, argb(c.soft, .58), w, 'left', false);
    line(0, 336, w, 336, argb(c.edge, .5), 1);
  }
  if(m.total>1){
    // 17.0.6-Alpha1261230_8 T09i：上一页/下一页改竖向排列、尺寸放大一倍（整栏宽 × 高 152，上下叠放）。
    // 第一页时「上一页」=「返回」主环；最后一页「下一页」置灰不可点（orbParts 生成 keys/labels）。
    orbText((m.page+1)+' / '+m.total,0,372,25,h,w,'left',true,true);
    const bh=152,gap=14;
    m.pages.forEach((it,i)=>{
      const y=394+i*(bh+gap);
      const hit=orbRegion(it.key,{x,y:g.top+y*z,w,h:bh*z},arm&&!it.disabled);
      const u=orbTween('pg'+i,hit&&!it.disabled,t);
      ctx.save();if(it.disabled)ctx.globalAlpha*=.32;
      bevelBox(0,y,w,bh,16,argb(mixColor(c.pane,c.hi,.16*u),1),argb(c.hi,.5+.4*u),1.8);
      orbText(it.label||(i?T('下一页'):T('上一页')),w/2,y+62,26,argb(c.white,.98),w-24,'center',true);
      if(it.value)orbText(it.value,w/2,y+106,16,i?argb(c.soft,.9):argb(c.hi,.92),w-24,'center',false);
      ctx.restore();
    });
  }else{
    const notice=m.view==='voice'?'点按切换':m.view==='status'?'语音状态':'播报项目';
    orbText(notice,0,633,17,dim,w);
    orbText(m.view==='voice'?st.voice_label:m.view==='status'?(local?'预览模式':ringVoiceStatus().label):cnt.on+' / '+cnt.total,0,696,42,white,w,'left',false,true);
  }
  ctx.restore();
}
// Filleted annulus segments share tangent lengths at every radius.
function orbPath(r,R,a,b){
  const d=Math.min(11,(R-r)*.27,(b-a)*r*.18);
  const xy=(v,t)=>[v*Math.cos(t),v*Math.sin(t)];
  ctx.beginPath();
  ctx.arc(0,0,R,a+d/R,b-d/R);
  ctx.quadraticCurveTo(...xy(R,b),...xy(R-d,b));
  ctx.lineTo(...xy(r+d,b));
  ctx.quadraticCurveTo(...xy(r,b),...xy(r,b-d/r));
  ctx.arc(0,0,r,b-d/r,a+d/r,true);
  ctx.quadraticCurveTo(...xy(r,a),...xy(r+d,a));
  ctx.lineTo(...xy(R-d,a));
  ctx.quadraticCurveTo(...xy(R,a),...xy(R,a+d/R));ctx.closePath();
}
function orbMarks(c,t,k,s,move){
  const sweep=fxSmooth(k), stem=sweep*Math.PI, start=-Math.PI/2;
  const boost=move?Math.sin(fxBurst(t,s.tap,400)*Math.PI):0;
  const a=s.angle;
  ctx.lineCap='round';
  orbArc(194,start-stem,start+stem,argb(c.hi,.38),1.5);
  orbArc(388,start-stem,start+stem,argb(c.hi,.32),1);
  const live=move&&s.level>.01;
  for(let j=0;j<132;j++){
    const u=orbTurn*j/132-Math.PI/2;
    const d=Math.abs(Math.atan2(Math.sin(u-start),Math.cos(u-start)));
    if(d>stem)continue;
    const major=j%11===0;
    const len=major?13:j%2===0?7:3;
    const x=Math.cos(u),y=Math.sin(u);
    line(x*392,y*392,x*(392+len),y*(392+len),argb(c.hi,major?.85:.34),major?2.3:1.45);
    const focus=Math.pow(Math.max(0,Math.cos(u-a)),10);
    const v=live?(.55+.45*Math.sin(u*14-t*.0042)*Math.cos(u*7+t*.0025)):0;
    const l=2+(1+focus*6+boost*5)*v*s.level;
    line(x*198,y*198,x*(198+l),y*(198+l),argb(c.alt,.26+focus*.64),1.6);
  }
  for(let j=0;j<3;j++){
    const angle=a+(j-1)*.108;
    orbArc(384,angle-.042,angle+.042,argb(c.hi,j===1?1:.55),j===1?4:2);
  }
  orbDot(Math.cos(a)*402,Math.sin(a)*402,4,argb(c.white,.97));
  ctx.lineCap='butt';
}
function orbCapsule(x,y,on,c){
  rr(x-23,y-10,46,20,10,argb(mixColor(c.edge,c.hi,on),.88));
  orbDot(x-13+26*on,y,7,argb(on>.45?c.ink:c.white,1));
}
function orbSector(it,i,count,m,g,c,s,t,k,progress,outgoing,arm){
  const step=orbTurn/count, angle=-Math.PI/2+i*step;
  const half=step*.5-.014;
  const d=Math.abs(Math.atan2(Math.sin(angle-s.origin),Math.cos(angle-s.origin)));
  const a=fxSmooth((progress-d*.062)/.805);
  const v=outgoing?1-a:a;
  const open=fxSmooth((k-.12-.15*d/Math.PI)/.73);
  if(v<.005||open<.004)return;
  const alpha=v*open, key=it.key, pulse=S.fx.press[key]||0;
  const active=key===S.pressed, selected=it.active||key==='__ring:master'&&it.on;
  const focused=key===s.hot||active;
  const track=outgoing?0:orbTween('focus:'+key,focused,t);
  const on=outgoing?+!!it.on:orbTween('enabled:'+key,it.on,t);
  const pop=hullMotionWeb()?Math.sin(fxBurst(t,pulse,240)*Math.PI):0;
  const r=209-(1-open)*26+(1-v)*10, R=r+(163+track*4-pop*4)*(.46+.54*alpha);
  const theta=angle+(1-open)*.17+(outgoing?-.18:.18)*(1-v)*s.dir;
  const x=Math.cos(theta),y=Math.sin(theta), adjust=it.adjust;
  const clickable=arm&&!outgoing&&!it.disabled&&alpha>.84;
  const extra={sector:{cx:g.x,cy:g.y,r0:r*g.z,r1:R*g.z,ac:theta,ah:half}};
  orbTouch(key,{x:0,y:0,w:0,h:0},clickable,extra);
  const tone=it.warn&&m.view!=='alerts'?c.warm:it.accent?c.warm:c.hi;
  const accent=selected?mixColor(c.hi,c.white,.12):tone;
  ctx.save();
  ctx.globalAlpha*=alpha*(it.disabled?.36:1);
  const strength=.025+on*.06+(.215*(outgoing?+!!selected:orbTween('selected:'+key,selected,t,170)));
  const glow=strength+track*.12+pop*.11;
  const gradient=ctx.createLinearGradient(x*r,y*r,x*R,y*R);
  gradient.addColorStop(0,argb(mixColor(c.pane,tone,glow*.35),1));
  gradient.addColorStop(.84,argb(mixColor(c.pane,tone,glow*.86),1));
  gradient.addColorStop(1,argb(mixColor(c.pane,tone,glow+.035),1));
  orbPath(r,R,theta-half,theta+half);
  ctx.fillStyle=gradient;ctx.fill();
  ctx.strokeStyle=argb(selected||track>.1?accent:c.edge,selected?.97:.65+.3*track);
  ctx.lineWidth=selected||track>.45?2:1.2;ctx.stroke();
  ctx.clip();
  const beam=(.13+.48*track+.16*on)*half;
  orbArc(R-5,theta-beam,theta+beam,argb(accent,.41+track*.42+on*.17),selected?4.5:2.7);
  const base=(r+R)*.5;
  if(it.icon==='voice'&&it.active){
    for(let j=0;j<16;j++){
      const v=j/15, q=theta+(v-.5)*half*1.2;
      const l=2+Math.sin(v*Math.PI)*9*(.6+.4*Math.sin(v*11+(hullMotionWeb()?t*.006:0)))*s.level;
      line(Math.cos(q)*(R-12),Math.sin(q)*(R-12),Math.cos(q)*(R-12-l),Math.sin(q)*(R-12-l),argb(c.hi,.82),2);
    }
  }
  const X=x*(base+(adjust?(y>0?8:-1):0)),Y=y*(base-(adjust&&y>0?5:0));
  const textWidth=Math.min(205,(base*Math.sin(half)*2-22),Math.abs(x)>.76?144:176);
  const white=argb(c.white,1),ink=argb(accent,1);
  ctx.globalAlpha*=fxSmooth((alpha-.43)/.54);
  const compact=count>=7, tiny=count>=10;
  if(adjust){
    const spec=S.voice.settings.tuning?.find(v=>v.key===it.tuneKey);
    const low=spec?.choices?.[0]??spec?.min,high=spec?.choices?.[spec.choices.length-1]??spec?.max;
    const val=Number(S.voice.settings[it.tuneKey]);
    const tight=count>6;
    // 17.0.6-r7：对齐 Android R7 —— 高频警告页调节项带 bell 图标；± 键改为圆角方形倒角键（不再是圆点），
    // 左右布局、命中更大；8 扇区页字号/图标略缩以免重叠。
    if(m.view==='hf') ringIcon(it.icon, X, Y-(tight?65:68), 15, ink, 2.4);
    orbText(it.label,X,Y-(tight?43:47),tight?18:20,white,Math.max(90,textWidth),'center',true);
    orbText(it.value,X,Y-(tight?4:6),tight?24:28,ink,Math.max(40,textWidth-4),'center',true,true);
    for(const d of [-1,1]){
      const bx=X+46*d,by=Y+(y>.1?31:39), id='__ring:tune:'+it.tuneKey+':'+d;
      const blocked=spec?.choices?.length?(d<0?val===low:val===high):(d<0?val<=low:val>=high);
      const pr=!outgoing&&(S.pressed===id||s.hot===id);
      const u=outgoing?0:Math.max(orbTween(id,pr,t), hullMotionWeb()?Math.sin(Math.PI*fxBurst(t,S.fx.press[id],250)):0);
      const ks=(tight?18:21)*(1+0.035*u);
      bevelBox(bx-ks,by-ks,ks*2,ks*2,9,argb(mixColor(c.pane,accent,pr?.42:.26+.10*u),.98),
        argb(pr?c.white:lighten(accent,.24),blocked?.5:.95),pr?2.8:2.0);
      const gs=tight?7.5:9, glyph=argb(c.white,blocked?.45:.98);
      line(bx-gs,by,bx+gs,by,glyph,2.6);
      if(d>0)line(bx,by-gs,bx,by+gs,glyph,2.6);
      orbTouch(id,{x:0,y:0,w:0,h:0},clickable,{circle:{cx:g.x+bx*g.z,cy:g.y+by*g.z,r:(tight?34:40)*g.z}});
    }
  }else{

    const isAlert=m.view==='alerts';
    const iconY=Y-(tiny?31:compact?35:39);
    const ico=tiny?12:compact?15:18;
    if(it.active)drawRingCheck(X,iconY,13,ink);
    else ringIcon(it.icon,X,iconY,ico,ink,2.45);
    orbText(it.label,X,Y+5,tiny?18:compact?22:25,white,textWidth,'center',true);
    if(isAlert)orbCapsule(X,Y+42,on,c);
    else{
      const value=it.badge||it.value;
      orbText(value,X,Y+40,tiny?13:compact?16:18,argb(it.warn||it.accent?c.warm:it.on?c.hi:c.soft,1),Math.max(20,textWidth-2),'center',false,true);
    }
  }
  ctx.restore();
}
function orbArcAt(x,y,r,col){
  ctx.beginPath();ctx.arc(x,y,r,0,orbTurn);ctx.strokeStyle=col;ctx.lineWidth=1.4;ctx.stroke();
}
function orbFeedback(key,t){
  const a=S.fx.orbit;
  if(!a)return;
  a.tap=t;
  a.picked=key;
  a.noteAt=0;
  const index=a.model?.keys.findIndex(it=>it.key===key||it.adjust&&key.startsWith('__ring:tune:'+it.tuneKey+':'));
  if(index>=0)a.target=-Math.PI/2+orbTurn*index/a.model.keys.length;
}
/** 17.0.6：整环状态色 —— 在线且播报开=暗绿，离线=暗红，在线但播报关=暗橙。 */
function ringStatusWeb(pal) {
  const st = S.voice.settings || {}, eng = S.voice.engine || {};
  const local = ringIsLocal();
  const online = local ? true : !!(S.connected && (S.preview || eng.ready));
  if (!online) return { col: mixColor(pal.red, pal.bg, 0.45), bright: pal.red, label: T('离线') };
  if (st.mute) return { col: mixColor(pal.orange, pal.bg, 0.36), bright: pal.orange, label: T('已静音') };
  return { col: mixColor(pal.lime, pal.bg, 0.40), bright: pal.lime, label: T('播报中') };
}
/** 17.0.6-r8：外圈纯状态细环（略加粗）+ 状态色 + 缓速绕环流光。
 *  R8 已移除下方 120°–180°、0°–60° 的 AI 音量/语速弧、4 个弧段 ± 键以及拖动/点击逻辑；
 *  音量与语速改由左侧两条读数条直接控制（见 orbLeft / orbMeter）。 */
function orbOuterRing(c, t, k, a, m, g, arm) {
  const pal = P(), status = ringStatusWeb(pal), R = 382;
  const flow = (t / 6200) % 1;
  // 暗色细环 + 状态色描边（R8 加粗：12.5 / 4.8，流光同步 3.0）
  orbArc(R, 0, orbTurn, argb(0x000000, 0.60), 12.5);
  orbArc(R, 0, orbTurn, argb(status.col, 0.96), 4.8);
  // 缓速绕环流光（两道慢速彗尾）
  for (let q = 0; q < 2; q++) {
    const base = (flow + q * 0.5) % 1;
    for (let i = 0; i < 34; i++) {
      const u = (base - i * 0.008 + 1) % 1;
      const ang = u * orbTurn - Math.PI / 2;
      orbArc(R, ang - 0.034, ang + 0.034, argb(status.bright, (1 - i / 34) * 0.5 * k), 3.0);
    }
  }
}
/** R8：左侧读数条 → 值映射（虚拟坐标）。音量 0–100；语速 110–280 取整到 10。 */
function ringMeterValueWeb(p, kind) {
  const r = S.ringBars && S.ringBars[kind], st = S.voice.settings;
  if (!r || !r.w) return kind === 'volume' ? Math.round(st.volume) : Math.round(st.voice_rate);
  const u = clamp01((p.x - r.x) / r.w);
  if (kind === 'volume') return Math.round(u * 100);
  return Math.round((110 + u * 170) / 10) * 10;
}
function applyRingDragWeb(p) {
  const d = S.ringDrag; if (!d) return;
  const st = S.voice.settings;
  if (d.kind === 'volume') {
    const nv = ringMeterValueWeb(p, 'volume');
    if (nv !== st.volume) { voiceLocalApply({ volume: nv }); S.ringDragDirty = true; }
  } else if (d.kind === 'rate') {
    const nv = ringMeterValueWeb(p, 'rate');
    if (nv !== st.voice_rate) { voiceLocalApply({ voice_rate: nv }); S.ringDragDirty = true; }
  }
}
function finishRingDragWeb() {
  if (!S.ringDrag) return;
  const d = S.ringDrag; S.ringDrag = null;
  if (S.ringDragDirty) {
    S.ringDragDirty = false;
    try { voiceChanged({ silent: true }); } catch (_) {}
    const st = S.voice.settings;
    notifyEssential(d.kind === 'volume' ? T('音量') + ' · ' + Math.round(st.volume) + '%' : T('语速') + ' · ' + Math.round(st.voice_rate), false);
  }
}
function drawRingMenu(s,t){
  const f=S.fx, k=ringOpacityWeb(t), closing=!S.ringOpen;
  // 17.0.6：语音环不再铺背景遮罩、不再独占命中区——背景按键保持可点且不关闭语音环；
  // 只保留中心圈命中（再次点击即关闭）。本层命中后添加，因此会优先于背景按键。
  if(k<=.0001&&closing)return;
  const m=orbParts(),g=orbLayout(),c=orbChrome(P()),move=hullMotionWeb();
  const arm=!closing&&k>.88;
  addHit('__ringcenter',{x:0,y:0,w:0,h:0},{circle:{cx:g.x,cy:g.y,r:186*g.z}});
  let a=f.orbit;
  if(!a||a.opened!==S.ringAt){
    a=f.orbit={opened:S.ringAt,id:m.id,model:m,at:0,prev:null,origin:-Math.PI/2,
      last:t,angle:-Math.PI/2,target:-Math.PI/2,dir:1,hot:null,level:.8};
  }
  if(!m.keys.length){
    m.keys=[{key:'__ring:back',label:'返回',icon:'back',isBack:true}];
  }
  if(a.id!==m.id){
    const old=a.model;
    a.prev=move?old:null;a.at=t;a.origin=a.target;
    a.dir=m.view==='root'||m.page<old.page?-1:1;
    a.id=m.id;a.picked=a.hot=null;
    const i=Math.max(0,m.keys.findIndex(it=>it.active));
    a.target=-Math.PI/2+orbTurn*i/m.keys.length;
  }
  a.model=m;
  const u=move&&a.prev?fxBurst(t,a.at,250):1;
  if(u>=1)a.prev=null;
  const dt=clamp(t-a.last,0,64);a.last=t;
  const dist=a.target-a.angle;
  a.angle+=Math.atan2(Math.sin(dist),Math.cos(dist))*(move?1-Math.exp(-dt/55):1);
  const st=S.voice.settings;
  a.level=clamp01(motionTrackWeb('orb:level',st.mute?0:st.volume/100,t,160));
  ctx.save();
  const abs=ctx.globalAlpha;
  const hole=186*g.z;
  ctx.globalAlpha=abs*k;
  ctx.save();ctx.translate(g.x,g.y);ctx.scale(g.z,g.z);
  orbMarks(c,t,k,a,move);
  // Each page change leaves two short travelling traces from the selected sector.
  if(move && (u<1 || k<1)){
    const stage=u<1?u:k;
    const gain=Math.sin(Math.PI*stage);
    const home=u<1?a.origin:-Math.PI/2;
    for(const dir of [-1,1]){
      const head=home+dir*Math.PI*fxSmooth(stage);
      rimLightWeb(0,0,(u<1?382:192+190*fxSmooth(stage)),head,dir,.86,gain*.85,c.hi);
    }
  }
  if(a.prev)a.prev.keys.forEach((item,i)=>orbSector(item,i,a.prev.keys.length,a.prev,g,c,a,t,k,u,true,false));
  m.keys.forEach((item,i)=>orbSector(item,i,m.keys.length,m,g,c,a,t,k,u,false,arm));
  ctx.restore();
  const mouse=S.mouse;
  const hot=S.pressed||(mouse?.inside?hitAt(mouse.x,mouse.y)?.key:null);
  a.hot=hot;
  const index=m.keys.findIndex(it=>it.key===hot||it.adjust&&hot?.startsWith('__ring:tune:'+it.tuneKey+':'));
  if(index>=0)a.target=-Math.PI/2+orbTurn*index/m.keys.length;
  // 17.0.6-r7：先画左右信息栏（含局部深色渐变底），再把外细环/弧段 ± 键画在最上层（与 Android R7 顺序一致）。
  orbLeft(g,c,a,m,t,k,arm);
  orbRight(g,c,a,m,t,k,arm&&u>.60,hot);
  ctx.save();ctx.translate(g.x,g.y);ctx.scale(g.z,g.z);
  orbOuterRing(c,t,k,a,m,g,arm);
  ctx.restore();
  if(S.alert.alpha>.005){
    ctx.strokeStyle=argb(alertColor(S.alert.lvl),S.alert.alpha*.90);
    ctx.lineWidth=6;ctx.strokeRect(3,3,S.W-6,S.DH-6);
  }
  ctx.restore();
}

// ------------------------------------------------------------------ overlay panels
function dimScreen(alpha) { const pal = P(); ctx.fillStyle = argb(pal.bg, alpha === undefined ? 0.72 : alpha); ctx.fillRect(0, 0, S.W, S.DH); }
function overlayPanel(r, title, en, t) {
  const pal = P();
  dimScreen(0.70);
  bevelBox(r.x, r.y, r.w, r.h, 9, argb(pal.bg, 0.99), argb(pal.line2, 0.86), 1.25);
  line(r.x + 24, r.y + 8, r.x + 66, r.y + 8, argb(pal.mint, 0.85), 2);
  txt(T(title), r.x + 24, r.y + 34, 23, argb(pal.cream, 0.97), 'left', true, false);
  txt(en, r.x + 38 + measureT(T(title), 23, true, false), r.y + 36, 12.5, argb(pal.dim, 0.90), 'left', false, true);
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
const wrappedLinesWeb = new Map();
function wrapTxtWeb(text, x, y, size, col, lineH, maxW, bold, align) {
  const str = String(T(text));
  const key = [langCode, font(size, !!bold, false), maxW, str].join('|');
  let lines = wrappedLinesWeb.get(key);
  if (!lines) {
    lines = [];
    const chars = Array.from(str);
    for (let i = 0; i < chars.length;) {
      let lo = i + 1, hi = chars.length;
      while (lo < hi) {
        const mid = Math.ceil((lo + hi) / 2);
        if (measureT(chars.slice(i, mid).join(''), size, !!bold, false) > maxW) hi = mid - 1;
        else lo = mid;
      }
      lines.push(chars.slice(i, lo).join(''));
      i = lo;
    }
    if (wrappedLinesWeb.size >= 48) wrappedLinesWeb.clear();
    wrappedLinesWeb.set(key, lines);
  }
  for (const line of lines) {
    txt(line, x, y, size, col, align || 'left', !!bold, false);
    y += lineH;
  }
  return y;
}
// Overlay visibility follows the last painted progress, including a mid-close reopen.
function panelVisibilityWeb(kind, t, open) {
  const fx = S.fx;
  const at = open ? (kind === 'settings' ? S.setAt : fx.custAt) : fx.returnAt;
  let p = fx.panel;
  if (!p || p.kind !== kind || p.open !== open || p.at !== at) {
    const same = p && p.kind === kind && p.open !== open && t - p.last < 280;
    const from = same ? p.value : open ? 0 : 1;
    p = fx.panel = { kind, open, at, from };
  }
  const dist=open?1-p.from:p.from;
  const u=hullMotionWeb()?fxBurst(t,at,(open?312:220)*(.45+.55*dist)):1;
  p.last = t;
  p.value = open ? p.from + (1 - p.from) * fxSmooth(u) : p.from * (1 - fxSmooth(u));
  return p.value;
}
// Before clearing the canvas, retain just the opaque settings content for a tab handoff.
// No flight pixels, controls, modal fields, or full-screen readback.
function prepareTabBlendWeb(t) {
  const fx = S.fx, last = fx.tabFrame;
  fx.tabFrame = null;
  if(!S.overlays.settings && fx.returnAt && !fx.returnCust && t-fx.returnAt<221 &&
     !fx.motionDisabled && !S.alert.lvl && !fx.board.at)return;
  if (!S.overlays.settings || fx.motionDisabled || S.alert.lvl || S.fx.board.at) {
    fx.tabBlend = null;
    return;
  }
  if (!last || last.id === S.setTab || last.opened !== S.setAt || t - last.time > 300 ||
      last.w !== canvas.width || last.h !== canvas.height) return;
  const { x, y, w, h } = last.rect;
  const k = S.dpr * S.scale;
  const ratio = Math.min(k, 1280 / Math.max(w, h));
  const layer = fx.tabLayer || (fx.tabLayer = document.createElement('canvas'));
  const width = Math.ceil(w * ratio), height = Math.ceil(h * ratio);
  if (layer.width !== width || layer.height !== height) {
    layer.width = width; layer.height = height;
  }
  const g = layer.getContext('2d');
  g.clearRect(0, 0, width, height);
  g.drawImage(canvas, x * k + S.tx * S.dpr, y * k + S.ty * S.dpr, w * k, h * k, 0, 0, width, height);
  // Footer attribution and feedback remain fixed, outside the scrolling tab.
  g.fillStyle = argb(playerThemePalette().bg, 1);
  g.fillRect((S.W - 300 - x) * ratio, (S.DH - 129 - y) * ratio, 205 * ratio, 120 * ratio);
  fx.tabBlend = { at: S.setTabAt || t, dir: Math.sign(S.setTab - last.id) };
}
// Settings enter from their toolbar side. Only the revealed portion of a
// control can be hit. A closing sheet owns no hits.
function panelEdgeWeb(a){
  const first=S.hits.length, W=S.W, H=S.DH;
  ctx.save();
  const x=(W+156)*a-78;
  if(a<1){
    ctx.beginPath();ctx.moveTo(0,0);ctx.lineTo(x+54,0);
    ctx.lineTo(x-54,H);ctx.lineTo(0,H);ctx.closePath();ctx.clip();
  }
  return {a,first,x,H};
}
function finishPanelWeb({a,first,x,H}){
  ctx.restore();
  if(a>=1)return;
  for(let i=S.hits.length-1;i>=first;i--){
    const h=S.hits[i];
    if(h.r>x+54-108*h.b/H)S.hits.splice(i,1);
  }
  const pal=P(), k=Math.sin(a*Math.PI);
  for(const dx of [0,6,13]){
    line(x+54+dx,0,x-54+dx,H,argb(pal.mint,k*(dx===0?.83:dx===6?.36:.15)),dx===0?2.4:1.4);
  }
}

function drawSettingsWeb(t) {
  const drive=S.pal;
  S.pal=playerThemePalette();
  try { paintSettingsWeb(t); } finally { S.pal=drive; }
}
function paintSettingsWeb(t) {
  const pal = P(), W = S.W, DH = S.DH, M = 16;
  const a = S.fx.ghost ? S.fx.panel.value : panelVisibilityWeb('settings', t, true);
  if(a<=0)return;
  const sheet=panelEdgeWeb(a);
  ctx.save();
  ctx.fillStyle = argb(pal.bg, 1); ctx.fillRect(0, 0, W, DH); // 不透明纯色：与原生上框颜色完全一致，避免色差
  // W3：设置页顶栏与主界面顶栏同一骨架；进入设置页后左上角页面指示显示「设置」，原设置按钮不再显示。
  const TB_TOP = M, TB_H = 96, TB_MID = TB_TOP + TB_H / 2;
  const leftR = { x: M, y: TB_TOP, w: 226, h: TB_H };
  {
    const x = leftR.x + 12, y = TB_MID;
    for (let i = 0; i < 3; i++) line(x + i * 10, y + 12, x + 10 + i * 10, y - 12, argb(pal.mint, 1 - 0.25 * i), 5);
    drawHeaderSwapWeb(leftR.x + 60, TB_TOP + 32, TB_TOP + 64, T('设置'), 'SETTINGS', t, leftR.w - 65, 'headerSetMode');
  }
  line(M + 8, TB_TOP + TB_H + 4, W - M - 8, TB_TOP + TB_H + 4, argb(pal.line2, 0.52), 1.2);
  // 右 226×96 返回槽：与主界面 226 链接键相同扁平风格/位置/尺寸，不整块红底。
  const ex = { x: W - M - 226, y: TB_TOP, w: 226, h: TB_H };
  const exp = S.pressed === '__setexit';
  headerTouchWeb(ex, '__setexit', exp, t);
  const bax = ex.x + 20, bay = TB_MID;
  line(bax + 16, bay, bax, bay, argb(pal.cream, 0.95), 2.4);
  line(bax, bay, bax + 8, bay - 8, argb(pal.cream, 0.95), 2.4);
  line(bax, bay, bax + 8, bay + 8, argb(pal.cream, 0.95), 2.4);
  txt(T('返回'), ex.x + 50, TB_MID - 8, 24, argb(pal.cream, 0.97), 'left', true, false);
  txt('BACK', ex.x + 50, TB_MID + 18, 12, argb(pal.dim, 0.9), 'left', false, true);
  addHit('__setexit', ex, { shape: { kind: 'bevel', cut: 12 } });
  // 中间 4 个类别键放在主界面星动栏所在的中段，形状紧凑一致。
  const sq = 64, ly = TB_MID - sq / 2;
  const tabs = ['语言', '配色', DESKTOP ? '声音' : '声音与反馈', '关于星盒'];
  const tabGap = 10;
  const tabL0 = M + 226 + 8 + 96 + 12, tabR0 = ex.x - 12, tabAvail = Math.max(320, tabR0 - tabL0);
  const tabW = Math.max(96, Math.min(186, (tabAvail - 3 * tabGap) / 4));
  const tabRowW = 4 * tabW + 3 * tabGap, tabX0 = tabL0 + Math.max(0, (tabAvail - tabRowW) / 2);
  for (let i = 0; i < 4; i++) {
    const r = { x: tabX0 + i * (tabW + tabGap), y: ly, w: tabW, h: sq };
    const on = S.setTab === i, pr = S.pressed === '__settab:' + i;
    headerTouchWeb(r, '__settab:' + i, pr, t);
    if (on) bevelBox(r.x, r.y, r.w, r.h, 12, argb(mixColor(pal.panel2, pal.mint, 0.20), 0.72), argb(pal.mint, 0.95), 1.8);
    const iconS = Math.min(28, r.h * 0.56), iconR = iconS * 0.42;
    const icx = r.x + 14 + iconR;
    drawSetTabIconWeb(i, icx, r.y + r.h / 2, iconS, argb(on ? pal.mint : mixColor(pal.mint, pal.cream, 0.25), 0.95));
    const tx = icx + iconR + 12, availW = r.x + r.w - tx - 8;
    const label = T(tabs[i]);
    let fs = 20;
    while (fs > 12 && measureT(label, fs, true, false) > availW) fs -= 0.5;
    txt(label, tx, r.y + r.h / 2 + 1, fs, argb(pal.cream, on ? 0.98 : 0.88), 'left', true, false);
    addHit('__settab:' + i, r, { shape: { kind: 'bevel', cut: 12 } });
    // 四个页签之间加与主界面顶栏同口径的竖直分割细线（线在相邻按钮间隙正中）。
    if (i < 3) line(r.x + r.w + tabGap / 2, TB_TOP + 20, r.x + r.w + tabGap / 2, TB_TOP + TB_H - 20, argb(pal.line2, 0.55), 1);
  }
  const C = { x: M + 10, y: TB_TOP + TB_H + 12, w: W - 2 * (M + 10), h: DH - M - 10 - (TB_TOP + TB_H + 12) - (DESKTOP ? 72 : 0) };
  const blend = S.fx.tabBlend;
  const p = blend ? fxBurst(t, blend.at, 292) : 1;
  const slide = (1 - fxSmooth(p)) * (blend?.dir || 0) * -38;
  const firstHit = S.hits.length;
  ctx.save();
  if (p < 1) clipPanelWeb(C.x, C.y, C.w, C.h);
  ctx.translate(0, slide);
  const cx = C.x, cy = C.y;
  if (S.setTab === 0) {
    txt(T('语言'), cx + 12, cy + 30, 27, argb(pal.cream, 0.97), 'left', true, false);
    const cols = Math.max(3, Math.floor(C.w / 260)), gap = 14, bw = (C.w - 24 - (cols - 1) * gap) / cols, bh = 72;
    LANG_LIST.forEach((l, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const r = { x: cx + 12 + col * (bw + gap), y: cy + 78 + row * (bh + gap), w: bw, h: bh };
      const sel = l[0] === langCode, pr = S.pressed === 'lang:' + l[0];
      const selected = motionChoiceWeb('lang:' + i, sel, pr, r, pal.mint, t);
      txt(l[1], r.x + 16, r.y + bh * 0.40, 19, argb(pal.cream, 0.96), 'left', true, false);
      txt(l[0].toUpperCase(), r.x + 16, r.y + bh - 16, 10.5, argb(sel ? pal.mint : pal.dim, 0.9), 'left', true, true);
      if (selected) circle(r.x + r.w - 16, r.y + 16, 4.5 * selected, argb(pal.mint, 0.95));
      addHit('lang:' + l[0], r, { shape: { kind: 'bevel', cut: 12 } });
    });
  } else if (S.setTab === 1) {
    // 17.0.6-Alpha1261231_3：自定义主题开关（theme_custom_on）—— 开 = 整套界面用三槽自定义色派生的主题，
    // 色块阵 / 跟随 / 全局落点整体压暗停用（点按任一预设即可切回）；关 = 主题预设原样呈现，三张色卡灰置。
    const customOn = !!S.themeCustomOn;
    txt(T('配色'), cx + 12, cy + 30, 27, argb(pal.cream, 0.97), 'left', true, false);
    // 17.0.6-Alpha1261231_3：色块阵正上方改为「主题预设」标题（原「点按为载具模式配色」提示行作废，与 APK 同文案）。
    const preY = cy + 58;
    txt(T('主题预设'), cx + 12, preY, 16, argb(customOn ? pal.dim : pal.mint, customOn ? 0.84 : 0.94), 'left', true, false);
    const preTitleW = measureT(T('主题预设'), 16, true, false);
    txt('THEME PRESETS', cx + 22 + preTitleW + 10, preY - 1, 9.5, argb(pal.dim, 0.86), 'left', true, true);
    fitTxt(customOn ? T('自定义主题使用中 · 点按任一预设即可切回') : T('点按预设固定使用其配色 · 下方可恢复跟随飞船'),
      cx + C.w - 12, preY, 11.5, 9, argb(pal.dim, 0.9), 'right', false, false, 330);
    const cols = 7, gap = 14, bw = (C.w - 24 - (cols - 1) * gap) / cols, bh = 84;
    const brandFill = (b) => b.key === 'BLACK' ? 0xFF0E1013 : (b.key === 'WHITE' ? 0xFFF4F6F9 : (b.key === 'GRAY' ? 0xFF5B626C : mixColor(paletteFromBrand(b).panel, paletteFromBrand(b).mint, 0.18)));
    const dragNow = S.themeDrag && S.themeDrag.moved ? S.themeDrag : null;
    BRANDS.forEach((b, i) => {
      const col = i % cols, row = Math.floor(i / cols);
      const r = { x: cx + 12 + col * (bw + gap), y: cy + 76 + row * (bh + gap), w: bw, h: bh };
      const selected = !S.followTheme && S.themeKey === b.key, activeFollow = S.followTheme && S.pal.key === b.key;
      const nonDriveSel = !!S.playerThemeKey && S.playerThemeKey === b.key;
      const held = !!(dragNow && dragNow.key === b.key);
      let fillC = brandFill(b);
      const chosen = motionTrackWeb('paint:' + b.key, +selected, t, 205);
      const brand = paletteFromBrand(b);
      if (held) fillC = mixColor(fillC, pal.bg, 0.58);
      bevelBox(r.x, r.y, r.w, r.h, 11, argb(fillC, 0.96), argb(mixColor(activeFollow ? brand.mint : mixColor(fillC, 0xFFFFFFFF, 0.25), lighten(brand.mint, 0.45), chosen),
        held ? 0.55 : 0.68 + 0.32 * chosen), 1.4 + 1.6 * chosen);
      const darkFill = b.key === 'WHITE' || ((fillC >> 16 & 255) > 170 && (fillC >> 8 & 255) > 170);
      txt(T(b.short), r.x + r.w / 2, r.y + r.h / 2, Math.min(22, bh * 0.30), argb(darkFill ? 0xFF0E1622 : lighten(paletteFromBrand(b).cream, 0.1), held ? 0.5 : 0.97), 'center', true, false);
      rr(r.x + 13, r.y + 16, 5, r.h - 32, 2, argb(paletteFromBrand(b).mint, 1));
      if (chosen) circle(r.x + r.w - 14, r.y + 14, 4.5 * chosen, argb(lighten(brand.mint, 0.45), 0.95));
      if (nonDriveSel) circle(r.x + 14, r.y + 14, 4.5, null, argb(darkFill ? 0xFF0E1622 : lighten(paletteFromBrand(b).cream, 0.2), 0.95), 2);
      addHit('theme:' + b.key, r, { shape: { kind: 'bevel', cut: 11 } });
    });
    // 17.0.6-Alpha1261231_3：自定义主题使用中 —— 预设色块阵整体压暗表示已停用（半透明 pal.bg 蒙层，
    // 与 APK 的 al(BG,96) 同值 ≈0.38）；点按任一色块仍有效（切回该预设）。中间的「界面底色」渐变行
    // 与主题无关、不压暗（渐变行在其下方后画，自然盖在蒙层之上）。
    if (customOn) {
      const gridRows = Math.ceil(BRANDS.length / cols);
      const gTop = cy + 76 - 6, gBot = cy + 76 + gridRows * bh + (gridRows - 1) * gap;
      rr(cx + 6, gTop, C.w - 12, gBot - gTop, 14, argb(pal.bg, 0.38));
    }
    // two equal tiles mirrored about the content centre: 跟随飞船 on the left, player-mode drop target on the right
    // 17.0.6-Alpha1261230_8 T02：渐变预设行紧贴色块阵下方（与安卓同序：色块阵 → 渐变行 → 跟随/玩家配色 → 自定义主题）,
    // 因此两块开关整体下移到渐变行之下（高度 72 → 62，保证底部自定义色卡不与右下角「官方Q群 / 反馈」重叠）。
    const fw = Math.min((C.w - 24 - 14) / 2, 560), fh = 62;
    const fx0 = cx + 12 + ((C.w - 24) - (fw * 2 + 14)) / 2, fy0 = cy + 418;
    L.setThemeFollowR = { x: fx0, y: fy0, w: fw, h: fh };
    L.setThemePlayerR = { x: fx0 + fw + 14, y: fy0, w: fw, h: fh };
    L.setThemeTileW = bw;
    const f = L.setThemeFollowR;
    const on = S.followTheme;
    bevelBox(f.x, f.y, f.w, f.h, 14, argb(on ? lighten(pal.mint, 0.24) : pal.panel, 0.94), argb(on ? lighten(pal.mint, 0.35) : pal.line2, 0.95), on ? 2.4 : 1.4);
    fitTxt(T('跟随游戏所驾驶船舶配色'), f.x + f.w / 2 + 8, f.y + 27, 21, 14, on ? inkCss(0.95) : argb(pal.cream, 0.96), 'center', true, false, f.w - 72);
    txt('FOLLOW SHIP COLOURS', f.x + f.w / 2 + 8, f.y + 52, 11, on ? inkCss(0.68) : argb(pal.dim, 0.9), 'center', true, true);
    circle(f.x + 26, f.y + f.h / 2, 7, on ? inkCss(0.95) : null, argb(on ? ink() : pal.dim, 0.95), 2);
    addHit('theme:follow', f, { shape: { kind: 'bevel', cut: 14 } });
    // player-mode theme drop target (mirror of 跟随飞船)
    const pt = L.setThemePlayerR;
    const hot = !!(dragNow && dragNow.x >= pt.x && dragNow.x <= pt.x + pt.w && dragNow.y >= pt.y && dragNow.y <= pt.y + pt.h);
    const pb = S.playerThemeKey && BRAND_MAP[S.playerThemeKey] ? BRAND_MAP[S.playerThemeKey] : null;
    const pAcc = pb ? paletteFromBrand(pb).mint : pal.mint, pFill = pb ? brandFill(pb) : pal.panel2;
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
    // 17.0.6-Alpha1261231_3：跟随 / 全局落点两块同属主题预设区，自定义主题使用中一并压暗（渐变行不受影响）。
    if (customOn && L.setThemeFollowR && L.setThemePlayerR) {
      const fvR = L.setThemeFollowR, pvR = L.setThemePlayerR;
      rr(fvR.x - 8, fvR.y - 8, pvR.x + pvR.w + 8 - (fvR.x - 8), Math.max(fvR.h, pvR.h) + 16, 18, argb(pal.bg, 0.38));
    }
    // 17.0.6-Alpha1261231_3：自定义主题（独立主题）：标题行右端「使用自定义主题」开关，下方三张色卡
    // （背景色 / 强调色 / 点缀色，按 17.0.5 老星盒配色方案分工）。开关关闭（主题预设使用中）时色卡灰置不可调；
    // 点灰置色卡 = 打开自定义主题并进色盘（openCustomThemePicker 内处理）。
    {
      const csX = cx + 12, csW = C.w - 24;
      line(csX, cy + 490, csX + csW, cy + 490, argb(pal.line2, 0.42), 1.1);
      rr(csX, cy + 502, 4, 18, 2, argb(pal.mint, 0.96));
      // 17.0.6-Alpha1261231_3：标题行 = 「自定义主题 / CUSTOM THEME」+ 右端「使用自定义主题」胶囊拨杆。
      txt(T('自定义主题'), csX + 14, cy + 512, 18, argb(customOn ? pal.cream : pal.dim, customOn ? 0.96 : 0.92), 'left', true, false);
      const csTitleW = measureT(T('自定义主题'), 18, true, false);
      txt('CUSTOM THEME', csX + 14 + csTitleW + 12, cy + 513, 9.5, argb(pal.dim, 0.86), 'left', true, true);
      // 拨杆（与 APK drawCustomSwitch 同款）：开 = 强调色轨道、点在右；关 = 面板色轨道、点在左。
      const pillW = 58, pillH = 26, pillX = csX + csW - pillW, pillCy = cy + 508;
      const pillPr = S.pressed === '__customtheme';
      const swLabel = T('使用自定义主题');
      const swLabelW = Math.min(measureT(swLabel, 14.5, true, false), 150);
      fitTxt(swLabel, pillX - 14, pillCy + 5, 14.5, 10, argb(pal.cream, customOn ? 0.97 : 0.82), 'right', true, false, 150);
      // 提示行随开关状态切换（右对齐在拨杆标签左侧，与安卓同位）。
      fitTxt(customOn ? T('点击色卡打开色盘 · 实时预览') : T('主题预设使用中 · 打开右侧开关后可调'),
        pillX - 14 - swLabelW - 14, pillCy + 5, 11.5, 9, argb(pal.dim, 0.86), 'right', false, false, 240);
      const togX = pillX - 14 - swLabelW - 10, togW = pillX + pillW - togX + 10;
      const togR = { x: togX, y: pillCy - 21, w: togW, h: 42 };
      if (pillPr) bevelBox(togR.x, togR.y, togR.w, togR.h, 10, argb(pal.panel2, 0.94), argb(pal.mint, 0.72), 1.2);
      rr(pillX, pillCy - pillH / 2, pillW, pillH, pillH / 2,
        argb(customOn ? pal.mint : mixColor(pal.panel2, pal.line2, 0.35), customOn ? 0.88 : 0.98),
        argb(customOn ? lighten(pal.mint, 0.35) : pal.line2, customOn ? 0.95 : 0.86), 1.4);
      const knobX = customOn ? pillX + pillW - pillH / 2 : pillX + pillH / 2;
      circle(knobX, pillCy, pillH / 2 - 4, customOn ? inkCss(0.95) : argb(pal.cream, 0.92));
      addHit('__customtheme', togR, { shape: { kind: 'bevel', cut: 10 } });
      const csGap = 14, csCardW = (csW - 2 * csGap) / 3, csCardH = 118, csY = cy + 522;
      const csSlots = [
        // 17.0.6-Alpha1261231_3：三槽新分工（同 APK）—— primary=背景色、secondary=强调色、tertiary=点缀色；role = 调节范围提示。
        { slot: 'primary', key: 'theme:custom:primary', cn: '背景色', en: 'BACKGROUND', no: 'SLOT 01', role: '底色 / 面板 / 线条' },
        { slot: 'secondary', key: 'theme:custom:secondary', cn: '强调色', en: 'ACCENT', no: 'SLOT 02', role: '中心圈 / 主要 UI / 侧键描边' },
        { slot: 'tertiary', key: 'theme:custom:tertiary', cn: '点缀色', en: 'HIGHLIGHT', no: 'SLOT 03', role: '特殊按键（一键启动 / 组合键）' }
      ];
      csSlots.forEach((it, i) => {
        const r = { x: csX + i * (csCardW + csGap), y: csY, w: csCardW, h: csCardH };
        const defHex = CUSTOM_THEME_DEFAULT[it.slot];
        const custom = customThemeIsSaved(it.slot);
        // 17.0.6-Alpha1261231_3：预览发光等只在自定义主题使用中才有意义；关 = 灰置（色卡颜色混 72% 向 panel2）。
        const previewing = !!(customOn && S.themePreview && S.themePreview.slot === it.slot && normalizeCustomThemeHex(S.themePreview.hex));
        const hex = customThemeSlotHex(it.slot);
        const rawCol = (0xFF000000 | parseInt(hex.slice(1), 16)) >>> 0;
        const col = customOn ? rawCol : mixColor(rawCol, pal.panel2, 0.72);
        const lit = customOn && (previewing || custom);
        const pr = S.pressed === it.key;
        const acc = lit ? col : (customOn ? pal.mint : pal.dim);
        const fill = argb(lit ? mixColor(pal.panel, col, pr ? 0.24 : 0.13)
          : (customOn ? (pr ? pal.panel2 : pal.panel) : mixColor(pal.panel, pal.panel2, 0.5)), lit ? 0.95 : (pr ? 0.98 : 0.80));
        const stroke = argb(previewing ? lighten(col, 0.24) : ((custom && customOn) ? col : (pr ? acc : pal.line2)),
          previewing ? 1 : ((custom && customOn) ? 0.86 : (pr ? 0.92 : (customOn ? 1 : 0.59))));
        // 使用中 / 预览时加一圈柔和外发光；灰置保持细线
        if (lit) {
          const pulse = previewing ? 0.16 + 0.14 * fxWave(t, 1500, 0) : 0.10;
          bevelBox(r.x - 4, r.y - 4, r.w + 8, r.h + 8, 18, null, argb(col, pulse), 3);
        }
        bevelBox(r.x, r.y, r.w, r.h, 14, fill, stroke, lit ? 1.9 : 1.4);
        // 左侧色块 swatch：渐变 + 细描边 + 高光
        const spx = r.x + 24, spy = r.y + 30, spw = 72, sph = 72;
        rr(spx - 5, spy - 5, spw + 10, sph + 10, 19, argb(mixColor(pal.bg, col, 0.24), 0.86), argb(lit ? col : pal.line2, lit ? 0.82 : 0.55), 1.3);
        let sg = null;
        try {
          sg = ctx.createLinearGradient(0, spy, 0, spy + sph);
          sg.addColorStop(0, argb(lighten(col, 0.34), 0.98));
          sg.addColorStop(0.48, argb(col, 0.98));
          sg.addColorStop(1, argb(mixColor(col, 0x000000, 0.30), 0.98));
        } catch (_) { sg = argb(col, 0.98); }
        rr(spx, spy, spw, sph, 14, sg, argb(lighten(col, 0.5), 0.74), 1.2);
        line(spx + 12, spy + 11, spx + spw - 22, spy + 11, argb(0xFFFFFFFF, 0.34), 2);
        rr(spx + 4, spy + 4, spw - 8, sph - 8, 10, null, argb(0xFFFFFFFF, 0.12), 1);
        // 右侧文字：名称 + 状态徽标 / 英文小标 / HEX / 调节范围提示
        const tx = spx + spw + 22;
        const maxW = r.x + r.w - 48 - tx;
        // 17.0.6-Alpha1261231_3：浅底（pal.light）下 lighten(col) 会看不清 —— 徽标 / 说明文字改混 45%/50% 文字色（同 APK）。
        const badgeCol = pal.light ? mixColor(col, pal.cream, 0.45) : lighten(col, 0.32);
        const hintCol = pal.light ? mixColor(col, pal.cream, 0.5) : lighten(col, 0.25);
        txt(T(it.cn), tx, r.y + 35, 20, argb(customOn ? pal.cream : pal.dim, customOn ? 0.97 : 0.82), 'left', true, false);
        const nameW = measureT(T(it.cn), 20, true, false);
        const badgeLabel = !customOn ? T('已停用') : (previewing ? T('预览中') : (custom ? T('已自定义') : T('默认')));
        const badgeW = Math.max(38, measureT(badgeLabel, 10.5, true, false) + 18), badgeX = tx + nameW + 12, badgeY = r.y + 24;
        rr(badgeX, badgeY, badgeW, 22, 7, argb(lit ? mixColor(pal.bg, col, previewing ? 0.34 : 0.22) : pal.bg, 0.82), argb(lit ? col : pal.line2, lit ? 0.72 : 0.52), 1.1);
        txt(badgeLabel, badgeX + badgeW / 2, badgeY + 11.5, 10.5, argb(lit ? badgeCol : pal.dim, 0.96), 'center', true, false);
        fitTxt(it.en, tx, r.y + 59, 9.5, 8, argb(pal.dim, 0.86), 'left', true, true, maxW);
        txt('HEX', tx, r.y + 86, 9.5, argb(pal.dim, 0.72), 'left', true, true);
        txt(hex, tx + 34, r.y + 85, 19, argb(customOn ? pal.cream : pal.dim, customOn ? 0.98 : 0.84), 'left', true, false);
        const hint = !customOn ? T('预设使用中 · 打开右侧开关后可调')
          : (previewing ? (T('预览中') + ' · ' + T('默认') + ' ' + defHex + ' · ' + T('调节') + it.role)
          : (custom ? (T('已自定义') + ' · ' + T('默认') + ' ' + defHex + ' · ' + T('调节') + it.role)
          : (T('当前为默认色') + ' · ' + T('点击自定义') + ' · ' + T('调节') + it.role)));
        fitTxtEllipsis(hint, tx, r.y + 109, 11.5, 9, lit ? argb(hintCol, 0.9) : argb(pal.dim, 0.86), 'left', false, false, maxW);
        // 右上角槽位标签与右侧展开箭头
        txt(it.no, r.x + r.w - 24, r.y + 22, 9.5, argb(lit ? col : pal.dim, 0.86), 'right', true, true);
        const chx = r.x + r.w - 30, chy = r.y + r.h / 2 + 6;
        line(chx - 4, chy - 6, chx + 2, chy, argb(acc, 0.78), 1.8);
        line(chx + 2, chy, chx - 4, chy + 6, argb(acc, 0.78), 1.8);
        addHit(it.key, r, { shape: { kind: 'bevel', cut: 14 } });
      });
      // 17.0.6-Alpha1261231_3：脚注（同 APK）—— 预设 = 船厂整套配色；自定义主题三色按老星盒 10 色结构分工。
      fitTxtEllipsis(T('主题预设 = 船厂整套配色（点按固定 · 拖到落点设全局 / 跟随船舶）· 自定义主题：背景色 → 底色 / 面板 / 线条 · 强调色 → 中心圈与主要 UI · 点缀色 → 特殊按键'), csX, cy + 660, 11.5, 9, argb(pal.dim, 0.82), 'left', false, false, csW);
      // 17.0.6-Alpha1261230_8 T02：色块阵正下方新增「界面底色 BACKGROUND」渐变预设排（6 块，
      // 用当前调色板 panel2（bgGradSecondHexWeb）实时绘制该预设；选中态与色块阵同款）。位置与安卓同序：
      // 紧贴品牌色块阵下方、两块开关之上，整行宽 = 内容区宽。
      {
        // 版式与安卓 drawBgGradRow 同款：左侧竖排标题（界面底色 / BACKGROUND / 提示），右侧 6 个缩略块铺满余下宽度。
        const gY0 = cy + 358;
        const rightEdge = csX + csW;
        const rowW = Math.max(320, rightEdge - csX);
        const gBot = cy + 412;
        const gTitleW = 158;
        const thH = clamp(gBot - gY0 - 8, 34, 56);
        const ggY = gY0 + 8;
        line(csX, gY0, csX + rowW, gY0, argb(pal.line2, 0.42), 1.1);
        rr(csX, gY0 + 5, 4, 14, 2, argb(pal.mint, 0.96));
        txt(T('界面底色'), csX + 14, gY0 + 18, 16, argb(pal.cream, 0.96), 'left', true, false);
        txt('BACKGROUND', csX + 14, gY0 + 33, 9, argb(pal.dim, 0.86), 'left', true, true);
        fitTxt(T('点击切换 · 除星图页外生效'), csX + gTitleW - 6, gY0 + 49, 10, 8, argb(pal.dim, 0.86), 'right', false, false, gTitleW - 18);
        const ggGap = 12, ggN = BG_GRADIENT_PRESETS_WEB.length;
        const ggW = (rowW - gTitleW - (ggN - 1) * ggGap) / ggN;
        const cur = bgGradientKeyWeb();
        BG_GRADIENT_PRESETS_WEB.forEach((it, i) => {
          const r = { x: csX + gTitleW + i * (ggW + ggGap), y: ggY, w: ggW, h: thH };
          const chosen = motionTrackWeb('bggrad:' + it.key, +(cur === it.key), t, 205);
          // 块体 = 该预设渐变按当前调色板 panel2 实时绘制（自定义主题 / 品牌预设同源）；「纯色」回退当前底色。
          ctx.save();
          bevelPath(r.x, r.y, r.w, r.h, 11); ctx.clip();
          if (!bgGradientPaintWeb(ctx, r.x, r.y, r.w, r.h, it.key)) {
            ctx.fillStyle = rgbToCss(...hexToRgb(pal.bg)); ctx.fillRect(r.x, r.y, r.w, r.h);
          }
          ctx.restore();
          bevelBox(r.x, r.y, r.w, r.h, 11, null,
            argb(mixColor(pal.line2, lighten(pal.mint, 0.45), chosen), 0.62 + 0.34 * chosen), 1.3 + 1.7 * chosen);
          const cnS = Math.max(10, Math.min(15, thH * 0.30)), enS = Math.max(7, Math.min(9, thH * 0.17));
          txt(T(it.cn), r.x + r.w / 2, r.y + thH * 0.36, cnS, argb(pal.cream, 0.96), 'center', true, false);
          txt(it.en, r.x + r.w / 2, r.y + thH * 0.70, enS, argb(pal.dim, 0.9), 'center', true, true);
          if (chosen > 0.05) circle(r.x + r.w - 13, r.y + 13, 4.2 * chosen, argb(lighten(pal.mint, 0.45), 0.95));
          addHit('bggrad:' + it.key, r, { shape: { kind: 'bevel', cut: 11 } });
        });
      }
    }
  } else if (S.setTab === 2) {
    txt(DESKTOP ? '声音' : T('声音与反馈'), cx + 12, cy + 30, 27, argb(pal.cream, 0.97), 'left', true, false);
    // 移动全端：音效播放源（由星桥电脑播放 / 由此设备播放）
    if (!DESKTOP) {
      const src = S.fb.source || 'device';
      const sy = cy + 52, sh = 30;
      txt(T('音效播放源：'), cx + 12, sy + sh / 2, 15, argb(pal.cream, 0.94), 'left', true, false);
      const lx = cx + 12 + measureT(T('音效播放源：'), 15, true, false) + 10;
      const mkSrc = (key, val, label, bx, bw) => {
        const on = src === val, pr = S.pressed === key;
        motionChoiceWeb(key, on, pr, { x: bx, y: sy, w: bw, h: sh }, pal.mint, t);
        txt(T(label), bx + bw / 2, sy + sh / 2, 15.5, argb(pal.cream, 0.96), 'center', true, false);
        addHit(key, { x: bx, y: sy, w: bw, h: sh });
      };
      mkSrc('__sound_src:pc', 'pc', '电脑', lx, 84);
      mkSrc('__sound_src:device', 'device', '此设备', lx + 84 + 10, 96);
    }
    // 17.0.6：按键音效扩充为 9 套预置 + 自定义（两行各 5 键），并保留试听/长按自定义。
    const rowsSound = [
      [{ k: 0, cn: '关闭音效', en: 'SILENT' }, { k: 1, cn: '清脆', en: 'CLICK' }, { k: 2, cn: '气泡', en: 'POP' }, { k: 3, cn: '机械', en: 'TICK' }, { k: 4, cn: '和弦', en: 'CHIME' }],
      [{ k: 6, cn: '玻璃', en: 'GLASS' }, { k: 7, cn: '木鱼', en: 'WOOD' }, { k: 8, cn: '脉冲', en: 'PULSE' }, { k: 9, cn: '钟声', en: 'BELL' }, { k: 5, cn: '自定义音效', en: 'CUSTOM', custom: true }]
    ];
    const gapS = 12, gapY = 12, colN = 5;
    const bw = (C.w - 24 - (colN - 1) * gapS) / colN;
    const rowH = 78;
    const customHold = !!(S.down && S.down.hit && S.down.hit.key === '__setcustom' && !S.down.moved);
    const customProg = customHold ? clamp01((Date.now() - (S.down.at || Date.now())) / 1000) : 0;
    rowsSound.forEach((row, ri) => {
      row.forEach((it, ci) => {
        const r = { x: cx + 12 + ci * (bw + gapS), y: cy + 96 + ri * (rowH + gapY), w: bw, h: rowH };
        const on = S.fb.sound === it.k, pr = S.pressed === (it.custom ? '__setcustom' : '__setsnd:' + it.k);
        motionChoiceWeb('sound:' + it.k, on, pr, r, pal.mint, t,
          it.k === 0 ? mixColor(pal.panel, pal.red, 0.16) : pal.panel, it.k === 0 ? pal.red : pal.line2);
        const fs = it.custom ? Math.min(21, Math.max(15, r.w / 9.5)) : 22;
        txt(T(it.cn), r.x + r.w / 2, r.y + 34, fs, argb(pal.cream, 0.96), 'center', true, false, r.w - 18);
        txt(it.en, r.x + r.w / 2, r.y + 60, 10, argb(pal.dim, 0.86), 'center', true, true);
        addHit(it.custom ? '__setcustom' : '__setsnd:' + it.k, r, { shape: { kind: 'bevel', cut: 12 } });
        if (it.custom) {
          // 长按进度条：按住时在按钮底部逐步填充，满格提示松手打开文件选择器
          if (customHold) {
            const bx = r.x + 14, by = r.y + r.h - 11, bwid = r.w - 28;
            rr(bx, by, bwid, 4, 2, argb(pal.panel2, 0.92));
            if (customProg > 0) rr(bx, by, Math.max(2, bwid * customProg), 4, 2, argb(lighten(pal.mint, 0.35), 0.98));
          }
          const hint = customHold && customProg >= 1 ? T('松开选择音频文件') : T('长按设置，点按播放');
          txt(hint, r.x + r.w / 2, r.y + r.h + 14, 11.5, argb(customHold ? lighten(pal.mint, 0.3) : pal.dim, 0.92), 'center', false, false);
        }
      });
    });
    // Windows 桌面端没有震动硬件：完全不显示任何震动设置，仅保留按键音效与音量。
    if (!DESKTOP) {
      txt(T('震动反馈'), cx + 12, cy + 302, 17, argb(pal.mint, 0.92), 'left', true, false);
      const h = { x: cx + 12, y: cy + 318, w: 240, h: 70 };
      bevelBox(h.x, h.y, h.w, h.h, 12, argb(S.fb.haptic ? mixColor(pal.panel2, pal.mint, 0.22) : pal.panel, 0.94), argb(S.fb.haptic ? pal.mint : pal.line2, S.fb.haptic ? 0.95 : 0.6), S.fb.haptic ? 2.2 : 1.3);
      txt(T('震动反馈') + '  ' + T(S.fb.haptic ? '开' : '关'), h.x + h.w / 2, h.y + h.h / 2, 21, argb(pal.cream, 0.96), 'center', true, false);
      addHit('__sethap', h);
      const sv = { x: cx + 272, y: cy + 318, w: 360, h: 70 };
      bevelBox(sv.x, sv.y, sv.w, sv.h, 12, argb(pal.panel, 0.92), argb(pal.line2, 0.7), 1.3);
      txt(T('系统震动被关闭？前往系统震动设置'), sv.x + sv.w / 2, sv.y + sv.h / 2, 17, argb(pal.cream, 0.94), 'center', true, false);
      addHit('__setsysvib', sv);
    }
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
      const lit = motionTrackWeb(key, val / 100 * cells, t, 135, act);
      for (let i = 0; i < cells; i++) rr(bx0 + i * (bw + gap), by, bw, bh, 4, argb(mixColor(pal.panel2, pal.mint, clamp01(lit - i)), 0.94));
      addHit(key, r);
    };
    drawSliderWeb('__setvol', '按键音量', 'KEY VOLUME', S.fb.volume, DESKTOP ? cy + 286 : cy + 408);
    if (!DESKTOP) {
      drawSliderWeb('__sethaplvl', '震动强度', 'HAPTIC STRENGTH', S.fb.level, cy + 506);
      txt(T('滑动调节 · 按键音效与震动仅作用于星盒界面按钮，不影响游戏内声音。'), cx + 12, cy + 626, 12.5, argb(pal.dim, 0.88), 'left', false, false);
    } else {
      txt('按键音效仅作用于星盒界面按钮，不影响游戏内声音。', cx + 12, cy + 392, 12.5, argb(pal.dim, 0.88), 'left', false, false);
    }
  } else {
    // Keep the feedback action and its attribution clear of the scrolling text.
    const bottom = Math.min(C.y + C.h, DH - M - 114);
    const hitStart = S.hits.length;
    ctx.save(); clipPanelWeb(C.x, C.y, C.w, bottom - C.y); ctx.translate(0, -(S.setScroll || 0));
    S.hitDy = -(S.setScroll || 0);
    const ax = cx + 12, ay = cy;
    txt(T('关于星盒'), ax, ay + 30, 27, argb(pal.cream, 0.97), 'left', true, false);
    txt('STARBOX '+VERSION+'  ·  FOR STAR CITIZEN', ax + 120, ay + 28, 12.5, argb(pal.dim, 0.9), 'left', false, true);
    txt(T('当前版本'), ax, ay + 82, 17, argb(pal.mint, 0.92), 'left', true, false);
    txt('v' + VERSION + '  ·  Android / iOS PWA / HarmonyOS NEXT', ax + 96, ay + 82, 18, argb(pal.cream, 0.96), 'left', true, false);
    // 17.0.6-Alpha1261227_7-r17：版本号下方显示详细版号（如 1227_2）
    txt(T('详细版号') + '：' + BUILD_DETAIL, ax + 96, ay + 106, 13.5, argb(pal.dim, 0.94), 'left', false, false);
    const ub = { x: ax, y: ay + 128, w: 250, h: 70 };
    bevelBox(ub.x, ub.y, ub.w, ub.h, 12, argb(pal.mint, 0.86), argb(lighten(pal.mint, 0.25), 0.95), 1.8);
    txt(T('检测新版本'), ub.x + ub.w / 2, ub.y + ub.h / 2, 21, 'rgba(8,18,16,0.95)', 'center', true, false);
    addHit('__checkupdate', ub);
    let credY = ay + 224;
    // 17.0.6：作者的话移至致谢名单上方；首行逐字使用用户指定文案。
    const authorParas = [
      '星盒制作非常非常不易，作者持续熬夜中，豆包的效率实在是不高，更新较慢请谅解，感谢使用星盒的所有公民来体验，祝您使用愉快',
      '若对星盒使用较满意，有意愿资助的支持者可以点击右上角两个按钮：左：（国内）爱发电，右：（国外）ko-fi。作者在这里祝所有玩家：使用愉快！',
      '星盒官方QQ群号：1138724942，在群内提供您的宝贵建议并其他支持者交流，本项目为开源，但严禁未经作者允许将本项目用于任何商业行为',
      '作者游戏内ID为Fuyoo，可以添加作者好友一同进行游戏内星盒体验'
    ];
    {
      const aTitleY = credY + 22;
      txt(T('作者的话'), ax, aTitleY, 26, argb(pal.blue, 0.97), 'left', true, false);
      let ya0 = aTitleY + 44;
      for (let i = 0; i < authorParas.length; i++) {
        ya0 = wrapTxtWeb(authorParas[i], ax, ya0, 20, argb(pal.orange, 0.97), 28, C.w - 36, true, 'left');
        if (i < authorParas.length - 1) ya0 += 12;
      }
      credY = ya0 + 18;
    }
    // 致谢名单：页面居中的独立一栏，浅色面板 + 深色方框，分「功能相关致谢 / 灵感相关致谢」两个板块
    const credW = C.w - 8;
    const credX = C.x + 4;
    const credPad = 24, credInner = credW - credPad * 2;
    const credDesc1 = 'VerseCopilot 是小黑开发的开源《星际公民》语音播报与辅助工具，提供飞船、告警、星图等语音能力。星盒内置的语音播报内核来自该项目，当前内置版本为 v0.2.1：进入座舱后点击环形语音工具栏，即可使用语音播报、语言切换、辅助降落与告警音。推荐前往项目主页体验与支持。';
    const credDesc2 = 'MERIDIAN 是喵5开发的开源界面与动效项目，以克制的排版、状态驱动的转场、呼吸与扫光细节见长。星盒 17.0.0 的动效语言与星动栏信息显示均从该项目获得灵感，特此致谢并推荐前往体验。';
    const credLines = (text, size, bold, maxW) => {
      let n = 1, ln = '';
      for (const ch of String(T(text))) { if (ln && measureT(ln + ch, size, bold, false) > maxW) { n++; ln = ''; } ln += ch; }
      return n;
    };
    const credBoxPad = 18, credTextW = credInner - credBoxPad * 2;
    const credBoxH = (desc, url) => credBoxPad + 26 + 38 + 24 + 8 + credLines(desc, 17.5, false, credTextW) * 25 + credBoxPad;
    const credH1 = credBoxH(credDesc1, 'https://github.com/fuchunqing/VerseCopilot');
    const credH2 = credBoxH(credDesc2, 'https://github.com/NoctiluxM5/MERIDIAN');
    const teamH = credBoxPad + 28 + 34 + 30 + 30 + credBoxPad;   // 感谢制作组：作者 + 协同开发者
    const testH = credBoxPad + 28 + 34 + credBoxPad;              // 测试人员鸣谢
    const sponsorH = credBoxPad + 28 + 34 + 44 + credBoxPad;      // r20：感谢赞助者
    const credH = credPad + 42 + 18 + teamH + 14 + credH1 + 14 + credH2 + 14 + testH + 14 + sponsorH + credPad;
    bevelBox(credX, credY, credW, credH, 18, argb(mixColor(pal.cream, pal.mint, 0.10), 0.97), argb(lighten(pal.mint, 0.1), 0.86), 2.0);
    const credInk = 0xFF12222B;
    txt('致谢名单', credX + credW / 2, credY + 34, 28, argb(credInk, 0.97), 'center', true, false);
    txt('ACKNOWLEDGEMENTS', credX + credW / 2, credY + 54, 11, argb(credInk, 0.62), 'center', true, true);
    const credBox = (bx, by, bw, bh, head, headEn, name, url, desc) => {
      bevelBox(bx, by, bw, bh, 13, argb(mixColor(pal.panel, pal.bg, 0.35), 0.97), argb(lighten(pal.mint, 0.1), 0.62), 1.5);
      txt(head, bx + credBoxPad, by + credBoxPad + 16, 16, argb(lighten(pal.mint, 0.22), 0.98), 'left', true, false);
      txt(headEn, bx + credBoxPad + measureT(head, 16, true, false) + 10, by + credBoxPad + 16, 10.5, argb(pal.dim, 0.88), 'left', true, true);
      txt(name, bx + credBoxPad, by + credBoxPad + 48, 23, argb(pal.cream, 0.98), 'left', true, false);
      txt(url, bx + credBoxPad, by + credBoxPad + 70, 13, argb(lighten(pal.mint, 0.18), 0.94), 'left', false, true);
      wrapTxtWeb(desc, bx + credBoxPad, by + credBoxPad + 96, 17.5, argb(pal.cream, 0.88), 25, credTextW, false, 'left');
    };
    const cbx = credX + credPad, cbw = credInner;
    let cby = credY + credPad + 42 + 18;
    // 感谢制作组
    bevelBox(cbx, cby, cbw, teamH, 13, argb(mixColor(pal.panel, pal.bg, 0.35), 0.97), argb(lighten(pal.mint, 0.1), 0.62), 1.5);
    txt('感谢制作组', cbx + credBoxPad, cby + credBoxPad + 16, 16, argb(lighten(pal.mint, 0.22), 0.98), 'left', true, false);
    txt('PRODUCTION TEAM', cbx + credBoxPad + measureT('感谢制作组', 16, true, false) + 10, cby + credBoxPad + 16, 10.5, argb(pal.dim, 0.88), 'left', true, true);
    txt('作者：Fuyoo', cbx + credBoxPad, cby + credBoxPad + 48, 23, argb(pal.cream, 0.98), 'left', true, false);
    txt('协助开发者：Chinese_Ma、是小黑咯、AnvilAerospace', cbx + credBoxPad, cby + credBoxPad + 78, 20, argb(pal.cream, 0.90), 'left', true, false);
    cby += teamH + 14;
    // 借鉴项目致谢（原两项）
    credBox(cbx, cby, cbw, credH1, '借鉴项目致谢', 'PROJECT REFERENCES', 'VerseCopilot  ·  作者 小黑', 'https://github.com/fuchunqing/VerseCopilot', credDesc1);
    cby += credH1 + 14;
    credBox(cbx, cby, cbw, credH2, '借鉴项目致谢', 'PROJECT REFERENCES', 'MERIDIAN  ·  作者 喵5', 'https://github.com/NoctiluxM5/MERIDIAN', credDesc2);
    cby += credH2 + 14;
    // 测试人员鸣谢
    bevelBox(cbx, cby, cbw, testH, 13, argb(mixColor(pal.panel, pal.bg, 0.35), 0.97), argb(lighten(pal.mint, 0.1), 0.62), 1.5);
    txt('测试人员鸣谢', cbx + credBoxPad, cby + credBoxPad + 16, 16, argb(lighten(pal.mint, 0.22), 0.98), 'left', true, false);
    txt('TESTERS', cbx + credBoxPad + measureT('测试人员鸣谢', 16, true, false) + 10, cby + credBoxPad + 16, 10.5, argb(pal.dim, 0.88), 'left', true, true);
    txt('By_Sherewu、星河入星眸', cbx + credBoxPad, cby + credBoxPad + 48, 23, argb(pal.cream, 0.98), 'left', true, false);
    cby += testH + 14;
    // r21：感谢赞助者移至致谢名单最下方，名字之间用顿号连接
    bevelBox(cbx, cby, cbw, sponsorH, 13, argb(mixColor(pal.panel, pal.bg, 0.35), 0.97), argb(lighten(pal.mint, 0.1), 0.62), 1.5);
    txt('感谢赞助者', cbx + credBoxPad, cby + credBoxPad + 16, 16, argb(lighten(pal.mint, 0.22), 0.98), 'left', true, false);
    txt('SPONSORS', cbx + credBoxPad + measureT('感谢赞助者', 16, true, false) + 10, cby + credBoxPad + 16, 10.5, argb(pal.dim, 0.88), 'left', true, true);
    txt('m、Administrator、给点阳光就灿烂、【空】、星河入星眸', cbx + credBoxPad, cby + credBoxPad + 50, 22, argb(pal.cream, 0.98), 'left', true, false);
    // 17.0.6-Alpha1261227_7-r8：两个捐赠入口键移到「关于星盒」页面右上角（桌面端避让右上角关闭策略面板，置于其正下方右侧）。
    const btnGap = 12, btnW = 204, btnH = 56;
    const suY = DESKTOP ? ay + 14 + 148 + 10 : ay + 6;
    const kp = { x: C.x + C.w - 16 - btnW, y: suY, w: btnW, h: btnH };
    const sp = { x: kp.x - btnGap - btnW, y: suY, w: btnW, h: btnH };
    bevelBox(sp.x, sp.y, sp.w, sp.h, 14, argb(mixColor(pal.orange, pal.panel, 0.38), 0.96), argb(lighten(pal.orange, 0.2), 0.95), 1.8);
    txt(T('支持作者 · 爱发电'), sp.x + sp.w / 2, sp.y + 23, 19, argb(pal.cream, 0.98), 'center', true, false);
    txt('ifdian.net/a/StarBoxSC/plan', sp.x + sp.w / 2, sp.y + sp.h - 12, 10.5, argb(pal.cream, 0.82), 'center', false, true);
    bevelBox(kp.x, kp.y, kp.w, kp.h, 14, argb(mixColor(pal.blue, pal.panel, 0.34), 0.96), argb(lighten(pal.blue, 0.2), 0.95), 1.8);
    txt(T('支持作者 · Ko-fi'), kp.x + kp.w / 2, kp.y + 23, 19, argb(pal.cream, 0.98), 'center', true, false);
    txt('ko-fi.com/fuyoosc', kp.x + kp.w / 2, kp.y + kp.h - 12, 10.5, argb(pal.cream, 0.82), 'center', false, true);
    addHit('__setsupport', sp);
    addHit('__setkofi', kp);
    S.setScrollMax = Math.max(0, credY + credH + 150 - C.h);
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
    for (let i = S.hits.length - 1; i >= hitStart; i--) {
      const hit = S.hits[i];
      hit.t = Math.max(hit.t, C.y); hit.b = Math.min(hit.b, bottom);
      if (hit.t >= hit.b) S.hits.splice(i, 1);
    }
    ctx.restore();
  }
  ctx.restore();
  if (p < 1) {
    const forward = blend.dir < 0;
    const u = fxSmooth(p);
    const feather = Math.min(34, C.h / 12);
    const edge = C.y - feather + (forward ? 1 - u : u) * (C.h + 2 * feather);
    ctx.save();
    clipPanelWeb(C.x, C.y, C.w, C.h);
    ctx.save();
    ctx.beginPath();
    ctx.rect(C.x, forward ? C.y : edge, C.w, Math.max(0, forward ? edge - C.y : C.y + C.h - edge));
    ctx.clip();
    ctx.drawImage(S.fx.tabLayer, C.x, C.y + blend.dir * 38 * u, C.w, C.h);
    ctx.restore();
    ctx.drawImage(softBandWeb(pal.bg, true), C.x, edge - feather, C.w, 2 * feather);
    const pulse = Math.sin(Math.PI * p);
    line(C.x, edge, C.x + 52 * pulse, edge, argb(pal.mint, 0.53 * pulse), 1.5);
    ctx.restore();
    for (let i = S.hits.length - 1; i >= firstHit; i--) {
      const h = S.hits[i];
      h.t += slide; h.b += slide;
      if (forward ? h.t < edge + feather * 0.35 : h.b > edge - feather * 0.35) S.hits.splice(i, 1);
    }
  } else S.fx.tabBlend = null;
  if (!S.fx.ghost && a === 1 && !S.alert.lvl && !S.fx.board.at) {
    S.fx.tabFrame = { rect: C, id: S.setTab, opened: S.setAt, w: canvas.width, h: canvas.height, time: t };
  }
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
    // 17.0.6-Alpha1261227_7-r11：去掉作者水印；官方Q群文本移到右下角原水印位置
    const aw = measureT('官方Q群：1138724942', 20, true, true);
    const auCol = argb(lighten(mixColor(pal.mint, pal.cream, 0.5), 0.28), 1);
    txt('官方Q群：1138724942', AL_X + fb.w - aw, fb.y - 24, 20, auCol, 'left', true, true);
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
  finishPanelWeb(sheet);
}
/** Ghost colour disc following the finger after a 420 ms long-press on a colour tile (drawn on top of settings). */
function drawThemeGhostWeb(t) {
  const d = S.themeDrag; if (!d || !d.moved) return;
  const b = BRAND_MAP[d.key]; if (!b) return;
  const pal = P();
  let fillC = b.key === 'BLACK' ? 0xFF0E1013 : (b.key === 'WHITE' ? 0xFFF4F6F9 : (b.key === 'GRAY' ? 0xFF5B626C : mixColor(paletteFromBrand(b).panel, paletteFromBrand(b).mint, 0.18)));
  const acc = paletteFromBrand(b).mint;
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
    else fillC = mixColor(paletteFromBrand(b).panel, paletteFromBrand(b).mint, 0.18);
    const pr = S.pressed === 'theme:' + b.key;
    bevelBox(x, y, bw, bh, 9, argb(pr ? lighten(fillC, 0.12) : fillC, 0.96), argb(selected ? lighten(paletteFromBrand(b).mint, 0.45) : (activeFollow ? paletteFromBrand(b).mint : mixColor(fillC, 0xFFFFFFFF, 0.25)), selected ? 1 : 0.65), selected ? 3 : 1.5);
    if (selected) { ctx.save(); ctx.shadowColor = argb(paletteFromBrand(b).mint, 0.85); ctx.shadowBlur = 0; bevelBox(x, y, bw, bh, 9, null, argb(lighten(paletteFromBrand(b).mint, 0.35), 0.95), 2.4); ctx.restore(); brackets(x - 4, y - 4, bw + 8, bh + 8, 14, argb(lighten(paletteFromBrand(b).mint, 0.3), 0.9), 1.8); }
    // text: white unless light theme fill
    const darkFill = b.key === 'WHITE' || (fillC >> 16 & 255) > 170 && (fillC >> 8 & 255) > 170;
    txt(T(b.short), x + bw / 2, y + bh / 2, Math.min(22, bh * 0.32), darkFill ? 'rgba(14,22,34,0.95)' : argb(lighten(paletteFromBrand(b).cream, 0.1), 0.97), 'center', true, false);
    if (b.key === 'BLACK' || b.key === 'WHITE' || b.key === 'GRAY') txt(b.key, x + bw / 2, y + bh - 12, 9.5, darkFill ? 'rgba(14,22,34,0.6)' : 'rgba(255,255,255,0.55)', 'center', true, true);
    addHit('theme:' + b.key, rect, { theme: 1, shape: { kind: 'bevel', cut: 9 } });
  });
  // follow button
  const fw = Math.min(560, r.w * 0.56), fh = 60, fx = r.x + (r.w - fw) / 2, fy = r.y + r.h - 78;
  const on = S.followTheme, pr = S.pressed === 'theme:follow';
  bevelBox(fx, fy, fw, fh, 12, on ? argb(lighten(pal.mint, 0.24), pr ? 0.96 : 0.90) : argb(pal.panel, 0.9), argb(on ? lighten(pal.mint, 0.35) : pal.line2, 0.95), on ? 2.4 : 1.4);
  if (on) { ctx.save(); ctx.shadowColor = argb(pal.mint, 0.55); ctx.shadowBlur = 0; bevelBox(fx, fy, fw, fh, 12, null, argb(lighten(pal.mint, 0.3), 0.9), 2); ctx.restore(); }
  circle(fx + 24, fy + fh / 2, 7, on ? inkCss(0.95) : null, argb(on ? ink() : pal.dim, 0.95), 2);
  txt(T('跟随游戏所驾驶船舶配色'), fx + fw / 2 + 8, fy + 23, 21, on ? inkCss(0.95) : argb(pal.cream, 0.96), 'center', true, false);
  txt('FOLLOW SHIP COLOURS', fx + fw / 2 + 8, fy + 44, 11.5, on ? inkCss(0.68) : argb(pal.dim, 0.9), 'center', true, true);
  addHit('theme:follow', { x: fx, y: fy, w: fw, h: fh }, { theme: 1, shape: { kind: 'bevel', cut: 12 } });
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
    addHit('lang:' + l[0], { x, y, w: bw, h: bh }, { shape: { kind: 'bevel', cut: 8 } });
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
// ------------------------------------------------------------------ customiser（与 Android CockpitView.drawCust / layoutCust / drawEditSlot 完全镜像）
const CUST_SLOT_SCALE_WEB = 0.92;
// Keep the saved order within each category. Only missing entries use the
// initial order, so reloading never moves convenience buttons ahead of a key
// the player just returned to the front of its category.
function normalizeCatalogOrderWeb(saved) {
  const pools = new Map(), seen = new Set();
  const append = id => {
    if (typeof id !== 'string' || !Object.hasOwn(CAT_MAP, id) || seen.has(id)) return;
    const category = CAT_MAP[id].cat;
    if (!pools.has(category)) pools.set(category, []);
    pools.get(category).push(id);
    seen.add(id);
  };
  if (Array.isArray(saved)) {
    saved.forEach(append);
    // A valid permutation may interleave categories after a drag. The grid
    // reads each action's category, so no reordering of a complete save is needed.
    if (saved.length === CATALOG.length && seen.size === CATALOG.length) return saved.slice();
  }
  for (const {id} of CATALOG) if (derivedConvenienceWeb(id)) append(id);
  for (const {id} of CATALOG) append(id);
  return CATALOG.map(item => pools.get(item.cat).shift());
}
/** r23：被替换下场的侧边按键回归自定义菜单时排到所属分类页首部（此前保留原目录格位，常落在页尾）。 */
function promoteCatalogFrontWeb(id) {
  if (!id || id.indexOf('__macro:') === 0 || id === '__macro_entry') return;
  const c = CAT_MAP[id]; if (!c) return;
  const from = S.catalogOrder.indexOf(id); if (from < 0) return;
  const cat = c.cat, first = S.catalogOrder.findIndex(x => (CAT_MAP[x] || {}).cat === cat);
  if (first < 0 || from === first) return;
  S.catalogOrder.splice(from, 1);
  const at = S.catalogOrder.findIndex(x => (CAT_MAP[x] || {}).cat === cat);
  S.catalogOrder.splice(at < 0 ? 0 : at, 0, id);
}
function custSlotUsedWeb(mode, id) {
  if (!id) return false;
  if (mode === 'ship') { for (const pg of S.slotsShip) if (pg.includes(id)) return true; return false; }
  return S.slotsPlayer.includes(id);
}
/** 与 Android layoutCust() 完全一致：面板 = 中间信息区左右两侧按键之间的整块区域，3 列高 86 的方块，分类页签按文字宽度自动换行。 */
function custLayoutWeb() {
  const mode = S.custMode, r = L.mid, cm = 22;
  const close = { x: r.x + r.w - cm - 176, y: r.y + cm, w: 176, h: 58 };
  const tabs = [];
  let gy;
  if (mode === 'player') gy = r.y + cm + 58 + cm;
  else {
    let x = r.x + 22, y = r.y + cm + 58 + cm; const maxX = r.x + r.w - 22;
    CATS.forEach((cat, i) => {
      const w = measureT(T(cat[1]), 20, true, true) + 36;
      if (x + w > maxX) { x = r.x + 22; y += 54; }
      tabs.push({ id: cat[0], i, x, y, w, h: 46 });
      x += w + 8;
    });
    gy = y + 58;
  }
  return { r, close, tabs, grid: { x: r.x + 18, y: gy, w: r.w - 36, h: r.y + r.h - gy - 18 } };
}
/** 菜单目录：网格位置固定在原始分类（与 Android 一致），显示 catalogOrder 中该位置的当前动作；在役（已在槽位里）的动作不显示。
 *  17.0.6-Alpha1261230_8 T10d/f：组合键与特殊键（矿物计算/记账本）始终排在普通按键之前；
 *  玩家模式不出现任何组合键与「自定义组合键」入口（只有普通按键 + 特殊键按现状）。
 *  T10e：桌面端（EXE）完全删除「记账本」键（数据与面板保留给 T16 使用）。 */
function custCatalogList() {
  const mode = S.custMode, out = [];
  // R8：左上角「自定义组合键」入口（长按组合键进入待删除态时变红色「删除」）—— 仅载具模式显示（T10f）。
  if (mode === 'ship') out.push({ c: { id: '__macro_entry', cn: '自定义组合键', en: 'CUSTOM COMBO', hold: false }, pos: -1 });
  // 17.0.6：特殊键始终排在最前；T10e：桌面端不显示记账本键（移动端保持）。
  if (!DESKTOP) out.push({ c: { id: '__ledger', cn: '记账本', en: 'LEDGER', hold: false }, pos: -1 });
  out.push({ c: { id: '__mineral_calc', cn: '矿物计算', en: 'MINERAL CALC', hold: false }, pos: -1 });
  if (mode === 'ship') (S.macros || []).forEach(m => { out.push({ c: { id: m.id, cn: comboDisplayNameWeb(comboKeysWeb(m)), en: 'COMBO · ' + comboKeysWeb(m).length, hold: false }, pos: -1 }); });
  const tab = mode === 'player' ? 'player' : (CATS[S.custTab] ? CATS[S.custTab][0] : 'flight');
  CATALOG.forEach((e, pos) => {
    const id = S.catalogOrder[pos] || e.id, c = CAT_MAP[id] || e;
    if (id === '__mineral_calc' || id === '__ledger') return; // 已固定置顶显示
    if (c.cat !== tab) return;   // r22：按动作自身分类归页
    if (custSlotUsedWeb(mode, id)) return;
    if (S.deletedCombos && S.deletedCombos.includes(id)) return; // 17.0.6：默认组合键可删除
    out.push({ c, pos });
  });
  return out;
}
function drawDropFrameWeb(x, y, w, h, cut) {
  const pal = P();
  ctx.save(); ctx.shadowColor = argb(pal.mint, 0.9); ctx.shadowBlur = 16;
  bevelBox(x - 3, y - 3, w + 6, h + 6, cut + 2, null, argb(lighten(pal.mint, 0.45), 0.98), 2.8);
  ctx.restore();
  brackets(x - 7, y - 7, w + 14, h + 14, 16, argb(pal.mint, 0.95), 2);
}
function drawCustTileWeb(x, y, tw0, th, state) {
  // 与 Android drawCustTile 完全一致：被拖起的键暗下、悬停目标键高亮描边 + 角标；其余按键保持常亮。
  const pal = P(), tw = tw0, cut = Math.min(18, Math.min(tw, th) * 0.12);
  let fill, stroke, sw;
  if (state.lifted) { fill = argb(pal.panel, 0.55); stroke = argb(pal.mint, 0.51); sw = 1.6; }
  else if (state.gold) { fill = argb(mixColor(pal.panel2, pal.hot, 0.62), 0.96); stroke = argb(lighten(pal.hot, 0.22), 0.98); sw = 2.4; }
  else if (state.purple) { fill = argb(mixColor(pal.panel2, MINERAL_PURPLE_WEB, 0.26), 0.93); stroke = argb(mixColor(MINERAL_PURPLE_WEB, pal.line2, 0.24), 0.96); sw = 2.1; }
  else if (state.conv) { fill = argb(mixColor(pal.panel2, pal.hot, 0.22), 0.93); stroke = argb(mixColor(pal.hot, pal.line2, 0.28), 0.95); sw = 2.1; }
  else { fill = argb(lighten(pal.panel2, 0.06), 0.93); stroke = argb(pal.line2, 0.91); sw = 1.8; }
  if (state.flash) {
    const pulse = 0.5 + 0.5 * Math.sin((S.lastNow || Date.now()) / 260);
    bevelBox(x, y, tw, th, cut, fill, null, sw);
    ctx.save(); ctx.shadowColor = argb(lighten(pal.hot, 0.25), 0.35 + 0.55 * pulse); ctx.shadowBlur = 12 + 10 * pulse;
    bevelBox(x, y, tw, th, cut, null, argb(lighten(pal.hot, 0.35 + 0.2 * pulse), 0.96), 2.4);
    ctx.restore();
  }
  else bevelBox(x, y, tw, th, cut, fill, stroke, sw);
  const accent = state.purple ? MINERAL_PURPLE_WEB : ((state.conv || state.gold) ? pal.hot : pal.mint);
  line(x + cut + 6, y + 1.3, x + cut + 34, y + 1.3, argb(accent, state.lifted ? 0.43 : 0.92), 2.8);
  line(x + cut + 6, y + 8, x + cut + 24, y + 8, argb(stroke, 0.59), 1.5);
  line(x + tw - cut - 6, y + th - 8, x + tw - cut - 24, y + th - 8, argb(stroke, 0.59), 1.5);
  const tcol = state.lifted ? argb(pal.cream, 0.53) : argb(pal.cream, 0.97);
  const ecol = state.lifted ? argb(pal.dim, 0.47) : argb(pal.dim, 0.80);
  fitTxt(T(state.cn), x + tw / 2, y + th * 0.46, 22, 15, tcol, 'center', true, false, tw - 26);
  fitTxt(state.hold ? 'HOLD' : String(state.en || ''), x + tw / 2, y + th - 12, 11.5, 8.5, ecol, 'center', false, true, tw - 22);
  if (state.hover) drawDropFrameWeb(x, y, tw, th, cut);
}
function drawCustWarnWeb(now) {
  const pal = P(), W = S.W, DH = S.DH;
  S.hits = [];
  const w = Math.min(760, W - 120), h = 300, x = (W - w) / 2, y = (DH - h) / 2;
  dimScreen(0.86);
  rr(x, y, w, h, 18, argb(pal.bg, 0.985));
  bevelBox(x, y, w, h, 18, null, argb(pal.hot, 0.92), 2.2);
  brackets(x + 12, y + 12, w - 24, h - 24, 20, argb(pal.mint, 0.6), 1.6);
  txt(T('风险提示'), x + 28, y + 52, 28, argb(pal.hot, 0.98), 'left', true, false);
  txt('RISK NOTICE', x + 28 + measureT(T('风险提示'), 28, true, false) + 12, y + 49, 11, argb(pal.dim, 0.9), 'left', true, true);
  const msg = T('官方明令禁止宏功能，此菜单中的金色按键与自定义快捷键功能均可能被判定为宏功能，使用前请酌情考虑。');
  // 逐字换行
  const maxW = w - 56, fs = 21; let line0 = '', yy = y + 108;
  for (const ch of msg) {
    if (measureT(line0 + ch, fs, true, false) > maxW) { txt(line0, x + 28, yy, fs, argb(pal.cream, 0.97), 'left', true, false); line0 = ch; yy += fs + 12; }
    else line0 += ch;
  }
  if (line0) txt(line0, x + 28, yy, fs, argb(pal.cream, 0.97), 'left', true, false);
  const bw = 180, bh = 54, bx = x + w / 2 - bw / 2, by = y + h - bh - 24, pr = S.pressed === 'custwarn:ok';
  bevelBox(bx, by, bw, bh, 14, argb(pr ? lighten(pal.hot, 0.2) : mixColor(pal.hot, pal.bg, 0.32), 0.97), argb(pal.hot, 0.98), pr ? 2.6 : 2.0);
  txt(T('确认'), bx + bw / 2, by + bh / 2 + 1, 24, argb(pal.bg, 0.98), 'center', true, false);
  addHit('custwarn:ok', { x: bx, y: by, w: bw, h: bh });
}
function drawCustPanel(t) {
  const pal = P(), mode = S.custMode, lo = custLayoutWeb(), r = lo.r;
  dimScreen(0.78);
  // 面板：与 Android drawCust 同样的深色圆角底板 + 薄荷角标 + 左上高亮线
  rr(r.x, r.y, r.w, r.h, 18, argb(pal.bg, 0.97));
  bevelBox(r.x, r.y, r.w, r.h, 18, null, argb(pal.line2, 0.82), 1.8);
  brackets(r.x + 12, r.y + 12, r.w - 24, r.h - 24, 20, argb(pal.mint, 0.63), 1.6);
  line(r.x + 26, r.y + 1.2, r.x + 86, r.y + 1.2, argb(pal.mint, 0.88), 3);
  txt(T('自定义按钮'), r.x + 24, r.y + 50, 30, argb(pal.cream, 0.98), 'left', true, false);
  // 17.0.6-Alpha1261230_8 T10：提示文案对齐新交互（1 秒编辑态；玩家模式无组合键）。
  const hint = mode === 'player' ? '长按按钮 1 秒进入编辑态后拖动到下方按钮上即可互换 · 上下滑动浏览' : '长按按钮 1 秒进入编辑态后拖动到同类按钮或左右两侧按键上即可互换 · 长按组合键 1 秒后拖入左上角红色「删除」即删除 · 上下滑动浏览';
  const titleW = measureT(T('自定义按钮'), 30, true, false);
  const hintMaxW = Math.max(80, lo.close.x - 16 - (r.x + 24 + titleW + 18));
  fitTxt(T(hint), r.x + 24 + titleW + 18, r.y + 46, 13, 9, argb(pal.dim, 0.90), 'left', false, true, hintMaxW);
  // 完成键：与 Android 相同 176×58，右侧 22、上侧 22
  {
    const b = lo.close, pr = S.pressed === '__custclose';
    bevelBox(b.x, b.y, b.w, b.h, 12, argb(pr ? pal.panel2 : pal.panel, 0.96), argb(pr ? pal.mint : pal.line2, 0.86), pr ? 2.2 : 1.6);
    txt(T('完成'), b.x + b.w / 2, b.y + b.h / 2 + 1, 21, argb(pal.cream, 0.97), 'center', true, false);
    addHit('__custclose', b);
  }
  // 分类页签（仅载具模式）：按文字宽度自动换行，高 46
  lo.tabs.forEach(tb => {
    const sel = S.custTab === tb.i, pr = S.pressed === 'custtab:' + tb.i;
    bevelBox(tb.x, tb.y, tb.w, tb.h, 10, argb(sel ? mixColor(pal.mint, pal.bg, 0.72) : (pr ? pal.panel2 : pal.panel), 0.93),
      argb(sel ? lighten(pal.mint, 0.2) : pal.line2, 0.82), sel ? 2.2 : 1.4);
    txt(T(CATS[tb.i][1]), tb.x + tb.w / 2, tb.y + 31, 20, argb(sel ? pal.cream : pal.dim, 0.95), 'center', true, true);
    addHit('custtab:' + tb.i, tb);
  });
  // 3 列网格（高 86、间距 12）
  const list = custCatalogList(), cols = 3, gap = 12, th = 86;
  const firstGridHit=S.hits.length;
  const area = lo.grid, tw = (area.w - (cols - 1) * gap) / cols;
  const rows = Math.ceil(list.length / cols);
  const maxScroll = Math.max(0, rows * (th + gap) - area.h);
  S.custScroll = clamp(S.custScroll || 0, 0, maxScroll);
  S.custScrollMax = maxScroll;
  ctx.save(); ctx.beginPath(); ctx.rect(area.x, area.y, area.w, area.h); ctx.clip();
  const dragId = S.custDrag && S.custDrag.kind === 'tile' ? S.custDrag.id : null;
  list.forEach((it, i) => {
    const c = it.c, col = i % cols, row = Math.floor(i / cols);
    const x = area.x + col * (tw + gap), y = area.y + row * (th + gap) - S.custScroll;
    if (y + th < area.y - 6 || y > area.y + area.h + 6) return;
    const lifted = dragId === c.id;
    const hover = !!S.custDrag && S.custDrag.hoverKey === 'cust:tile:' + c.id && dragId !== c.id;
    const pend = !!S.custPending && S.custPending.id === c.id;
    const delHover = c.id === '__macro_entry' && !!S.custDrag && S.custDrag.hoverKey === 'cust:tile:__macro_entry' && !!(S.custDrag.id && String(S.custDrag.id).indexOf('__macro:') === 0 || (S.custDrag.kind === 'slot' && (() => { const ar = S.custMode === 'ship' ? S.slotsShip[S.page] : S.slotsPlayer; return String(ar[S.custDrag.from] || '').indexOf('__macro:') === 0; })()));
    if (delHover) {
      bevelBox(x, y, tw, th, 12, argb(mixColor(pal.red, pal.bg, 0.25), 0.96), argb(lighten(pal.red, 0.25), 0.99), 2.8);
      fitTxt(T('删除组合键'), x + tw / 2, y + th / 2 + 1, Math.min(26, th * 0.34), 12, argb(lighten(pal.cream, 0.15), 0.99), 'center', true, false, tw - 12);
      addHit('cust:tile:' + c.id, { x, y, w: tw, h: th }, { custTile: 1, pageY: y, tilePos: it.pos, shape: { kind: 'bevel', cut: 12 } });
    } else if (c.id === '__macro_entry' && S.comboDelPend) {
      // R8：长按组合键后，左上角「自定义组合键」入口变为红色「删除」；点击它执行删除；点别处/切页/关闭/拖动即取消。
      bevelBox(x, y, tw, th, 12, argb(mixColor(pal.red, pal.bg, 0.28), 0.98), argb(lighten(pal.red, 0.25), 0.99), 2.8);
      fitTxt(T('删除'), x + tw / 2, y + th / 2 - 8, Math.min(28, th * 0.36), 12, argb(lighten(pal.cream, 0.15), 0.99), 'center', true, false, tw - 12);
      fitTxt(T('点击或拖入此处删除'), x + tw / 2, y + th / 2 + 18, Math.min(14, th * 0.2), 9, argb(lighten(pal.cream, 0.2), 0.9), 'center', false, false, tw - 16);
      addHit('cust:tile:__macro_entry', { x, y, w: tw, h: th }, { custTile: 1, pageY: y, tilePos: it.pos, shape: { kind: 'bevel', cut: 12 } });
    } else if (String(c.id).startsWith('__macro:') || c.id === '__disembark' || c.id === '__takeoff_prep') {
      // 17.0.6：自定义组合键与默认组合键使用同一组合键外观/尺寸；不再在旁边画删除键。
      // R8：长按组合键后本键不再变红；删除入口移到左上角「自定义组合键」瓦片（见上一分支）。
      drawComboButtonWeb(c.id, { x: x, y: y, w: tw, h: th }, { customTile: true, hitKey: 'cust:tile:' + c.id, pageY: y, lifted: lifted, hover: hover });
      if (pend) brackets(x - 3, y - 3, tw + 6, th + 6, 12, argb(pal.mint, 0.95), 1.8);
    } else {
      drawCustTileWeb(x, y, tw, th, { lifted, hover, conv: derivedConvenienceWeb(c.id), purple: c.id === '__mineral_calc',
      gold: c.id === '__macro_entry' || c.id === '__ledger' || String(c.id).indexOf('__macro:') === 0, flash: c.id === '__ledger', cn: c.cn, en: c.en, hold: c.hold });
      if (pend) brackets(x - 3, y - 3, tw + 6, th + 6, 12, argb(pal.mint, 0.95), 1.8);
      addHit('cust:tile:' + c.id, { x, y, w: tw, h: th }, { custTile: 1, pageY: y, tilePos: it.pos, shape: { kind: 'bevel', cut: Math.min(18, Math.min(tw, th) * 0.12) } });
    }
  });
  ctx.restore();
  // Do not let offscreen or clipped rows intercept a tab or the close button.
  for (let i=S.hits.length-1;i>=firstGridHit;i--) {
    const h=S.hits[i]; h.t=Math.max(h.t,area.y); h.b=Math.min(h.b,area.y+area.h);
    if (h.b<=h.t) S.hits.splice(i,1);
  }
  if (S.custDrag?.kind==='slot') {
    const x=r.x+24, w=lo.close.x-x-18, y=r.y+16;
    const active=S.custDrag.hoverKey==='cust:unbind';
    bevelBox(x,y,w,64,12,argb(mixColor(pal.bg,pal.hot,active?.46:.14),1),argb(pal.hot,.92),2);
    fitTxt(webText('拖到这里移出槽位 · 保留原按键','Drop to unbind · Keep the original key'),x+w/2,y+32,20,12,argb(pal.cream,1),'center',true,false,w-24);
    addHit('cust:unbind',{x,y,w,h:64});
  }
  if (maxScroll > 0) {
    const gh = area.h;
    const bh = Math.max(40, gh * gh / (gh + maxScroll));
    const by = area.y + (gh - bh) * (S.custScroll / maxScroll);
    rr(area.x + area.w + 4, by, 5, bh, 2.5, argb(pal.mint, 0.75));
  }
  // 拖拽中的「幽灵片」：与 Android 完全一致（220×82，悬在手指上方 34，薄荷描边）
  // 17.0.6：长按 1s 后的幽灵按键待编辑态（S.comboDelPend 且手指仍按住）也画幽灵片，跟随手指。
  // T10b：1s 等待期（S.custPending）不画幽灵片 —— 幽灵只在进入编辑态（1s 到点转 S.custDrag / S.comboDelPend）后出现。
  const pendGhost = !!(S.comboDelPend && S.down);
  const ghostId = S.custDrag ? S.custDrag.id : (pendGhost ? S.comboDelPend.id : null);
  const gx0 = S.custDrag ? S.custDrag.x : (pendGhost ? S.down.x : 0);
  const gy0 = S.custDrag ? S.custDrag.y : (pendGhost ? S.down.y : 0);
  if (ghostId) {
    const lab = (String(ghostId).indexOf('__macro:') === 0 || ghostId === '__disembark' || ghostId === '__takeoff_prep') ? comboDisplayNameWeb(comboKeysWeb(ghostId === '__disembark' || ghostId === '__takeoff_prep' ? ghostId : macroByIdWeb(ghostId))) : actionLabel(ghostId), gw = 220, gh = 82;
    const gx = clamp(gx0 - gw / 2, 0, S.W - gw), gy = clamp(gy0 - gh - 34, 0, S.DH - gh);
    ctx.save(); ctx.globalAlpha = S.custDrag ? 0.96 : 0.82;
    bevelBox(gx, gy, gw, gh, 16, argb(lighten(pal.mint, 0.12), 0.47), argb(lighten(pal.mint, 0.4), 1), 3);
    fitTxt(lab, gx + gw / 2, gy + gh * 0.56, 28, 17, argb(lighten(pal.cream, 0.35), 0.98), 'center', true, false, gw - 24);
    ctx.restore();
  }
}
// ===== 17.0.6：aUEC 记账本（记录每笔变化 + 总收支，最多 88 条，金边面板贴近记账本键） =====
const LEDGER_STORE_KEY = 'scmfd.ledger.v1', LEDGER_MAX = 88, LEDGER_VIEW = 8, LEDGER_GOLD = 0xFFFFD24A;
function ledgerStateWeb() {
  if (S.ledger) return S.ledger;
  let saved = null; try { saved = JSON.parse(localStorage.getItem(LEDGER_STORE_KEY) || 'null'); } catch (_) {}
  const entries = Array.isArray(saved && saved.entries) ? saved.entries.filter(e => e && isFinite(e.delta) && isFinite(e.total)).slice(-LEDGER_MAX) : [];
  S.ledger = { open: false, side: 1, scroll: 0, entries, seq: (saved && Number(saved.seq)) || entries.length, lastUec: saved && isFinite(saved.lastUec) ? Number(saved.lastUec) : null, rect: null, drag: null };
  return S.ledger;
}
function ledgerSaveWeb() {
  const l = ledgerStateWeb();
  try { localStorage.setItem(LEDGER_STORE_KEY, JSON.stringify({ entries: l.entries.slice(-LEDGER_MAX), seq: l.seq, lastUec: l.lastUec })); } catch (_) {}
}
function updateLedgerWeb(s) {
  if (!s) return;
  const raw = s.uec;
  if (raw === undefined || raw === null || raw === '') return;
  const val = parseInt(String(raw).replace(/[^0-9-]/g, ''), 10);
  if (!isFinite(val) || val < 0) return;
  const l = ledgerStateWeb();
  if (l.lastUec === null) { l.lastUec = val; ledgerSaveWeb(); return; }
  if (val === l.lastUec) return;
  const delta = val - l.lastUec;
  l.seq += 1;
  l.entries.push({ n: l.seq, delta: delta, total: val, at: Date.now() });
  if (l.entries.length > LEDGER_MAX) l.entries = l.entries.slice(-LEDGER_MAX);
  l.lastUec = val;
  l.scroll = 0;
  ledgerSaveWeb();
}
function specialKeyHitWeb(id) {
  try {
    const ids = sideIds('ship', S.page) || [];
    for (let i = 0; i < 8; i++) {
      if (ids[i] !== id) continue;
      const h = (S.hits || []).find(q => q && q.key === 'slot:ship:' + i && q.r > q.l);
      if (h) return h;
    }
  } catch (_) {}
  return (S.hits || []).find(q => q && q.key === id && q.r > q.l) || null;
}
function ledgerKeyHitWeb() { return specialKeyHitWeb('__ledger'); }
function openLedgerWeb(side) { const l = ledgerStateWeb(); l.open = true; l.side = side || 1; l.scroll = 0; S.pressed = null; }
function closeLedgerWeb() { const l = ledgerStateWeb(); l.open = false; l.drag = null; }
function toggleLedgerWeb(side) { const l = ledgerStateWeb(); if (l.open) closeLedgerWeb(); else openLedgerWeb(side); }
function ledgerGeometryWeb() {
  const l = ledgerStateWeb(), pal = P();
  const r = custLayoutWeb().r;
  const dw = Math.min(r.w * 0.46, 420), dh = Math.min(r.h * 0.90, 620);
  const side = l.side || 1;
  const kh = ledgerKeyHitWeb();
  const sw = S.W || 1000;
  let x, y;
  if (kh) {
    const kcx = (kh.l + kh.r) / 2;
    x = kcx < sw / 2 ? Math.min(kh.r + 12, sw - dw - 6) : Math.max(6, kh.l - 12 - dw);
    y = clamp((kh.t + kh.b) / 2 - dh / 2, 6, Math.max(6, S.DH - dh - 6));
  } else { x = side < 0 ? r.x + 6 : r.x + r.w - dw - 6; y = r.y + (r.h - dh) / 2; }
  return { x, y, w: dw, h: dh };
}
function drawLedgerWeb(now) {
  const l = ledgerStateWeb();
  if (!l.open) return;
  const pal = P(), g = ledgerGeometryWeb(), x = g.x, y = g.y, dw = g.w, dh = g.h;
  l.rect = { x, y, w: dw, h: dh };
  const t = now || Date.now(), pulse = 0.5 + 0.5 * Math.sin(t / 280);
  // 记账本键高亮（金色描边）
  try {
    const ids = sideIds('ship', S.page) || [];
    for (let i = 0; i < 8; i++) {
      if (ids[i] !== '__ledger') continue;
      const b = i < 4 ? L.left[i] : L.right[i - 4]; if (!b) continue;
      const cut = Math.min(18, Math.min(b.w, b.h) * 0.12);
      ctx.save(); ctx.shadowColor = argb(LEDGER_GOLD, 0.55 + 0.35 * pulse); ctx.shadowBlur = 16;
      bevelBox(b.x - 3, b.y - 3, b.w + 6, b.h + 6, cut + 2, null, argb(lighten(LEDGER_GOLD, 0.2), 0.96), 2.6);
      ctx.restore();
    }
  } catch (_) {}
  ctx.save(); ctx.shadowColor = argb(LEDGER_GOLD, 0.32 + 0.25 * pulse); ctx.shadowBlur = 18;
  rr(x, y, dw, dh, 18, argb(pal.bg, 0.985));
  ctx.restore();
  ctx.save(); ctx.shadowColor = argb(LEDGER_GOLD, 0.55 + 0.3 * pulse); ctx.shadowBlur = 10 + 6 * pulse;
  bevelBox(x, y, dw, dh, 18, null, argb(lighten(LEDGER_GOLD, 0.15 + 0.1 * pulse), 0.96), 2.2);
  ctx.restore();
  line(x + 24, y + 1.4, x + 84, y + 1.4, argb(lighten(LEDGER_GOLD, 0.3), 0.95), 3);
  const pad = 14, iw = dw - pad * 2, titleH = 34;
  txt(T('记账本'), x + pad + 2, y + pad + 22, 21, argb(lighten(LEDGER_GOLD, 0.35), 0.98), 'left', true, false);
  txt('LEDGER', x + dw - pad - 2, y + pad + 20, 10, argb(pal.dim, 0.88), 'right', true, true);
  let inc = 0, exp = 0; for (const e of l.entries) { if (e.delta > 0) inc += e.delta; else exp += -e.delta; }
  const sumH = 76, sx = x + pad, sy = y + pad + titleH;
  bevelBox(sx, sy, iw, sumH, 12, argb(pal.panel, 0.97), argb(LEDGER_GOLD, 0.55), 1.5);
  const c1 = sx + iw * 0.18, c2 = sx + iw * 0.52, c3 = sx + iw * 0.84;
  txt(T('总收入'), c1, sy + 22, 12, argb(pal.dim, 0.9), 'center', true, false);
  txt('+' + inc.toLocaleString('en-US'), c1, sy + 51, 16, argb(0x66E39A, 0.98), 'center', true, false);
  txt(T('总支出'), c2, sy + 22, 12, argb(pal.dim, 0.9), 'center', true, false);
  txt('-' + exp.toLocaleString('en-US'), c2, sy + 51, 16, argb(0xFF7C7C, 0.98), 'center', true, false);
  txt(T('当前余额'), c3, sy + 22, 12, argb(pal.dim, 0.9), 'center', true, false);
  txt((l.lastUec == null ? '—' : Number(l.lastUec).toLocaleString('en-US')), c3, sy + 51, 16, argb(lighten(LEDGER_GOLD, 0.3), 0.98), 'center', true, false);
  const listY = sy + sumH + 10, listH = y + dh - pad - listY, rowH = Math.max(34, (listH - 8 - 7 * 6) / LEDGER_VIEW), gap = 6;
  const totalRows = l.entries.length, maxScrollRows = Math.max(0, totalRows - LEDGER_VIEW);
  l.scroll = clamp(l.scroll || 0, 0, maxScrollRows);
  l.scrollMax = maxScrollRows;
  ctx.save(); ctx.beginPath(); ctx.rect(x + pad, listY, iw, listH); ctx.clip();
  if (!totalRows) txt(T('暂无资金变化记录'), x + dw / 2, listY + listH * 0.44, 16, argb(pal.dim, 0.82), 'center', false, false);
  const start = Math.max(0, totalRows - LEDGER_VIEW - Math.round(l.scroll));
  const rows = l.entries.slice(start, start + LEDGER_VIEW);
  rows.forEach((e, ri) => {
    const ry = listY + ri * (rowH + gap), sign = e.delta > 0 ? '+' : '-', abs = Math.abs(e.delta);
    bevelBox(x + pad, ry, iw, rowH, 10, argb(mixColor(pal.panel2, e.delta > 0 ? 0x2E8B57 : 0xB03A3A, 0.16), 0.96), argb(LEDGER_GOLD, 0.35), 1.2);
    rr(x + pad + 6, ry + rowH / 2 - 12, 32, 24, 7, argb(LEDGER_GOLD, 0.16));
    txt(String(e.n), x + pad + 22, ry + rowH / 2 + 1, Math.min(14, rowH * 0.30), argb(lighten(LEDGER_GOLD, 0.2), 0.98), 'center', true, false);
    txt(sign + abs.toLocaleString('en-US'), x + pad + 50, ry + rowH / 2 + 1, Math.min(17, rowH * 0.34), argb(e.delta > 0 ? 0x66E39A : 0xFF7C7C, 0.98), 'left', true, false);
    txt(Number(e.total).toLocaleString('en-US'), x + dw - pad - 12, ry + rowH / 2 + 1, Math.min(15, rowH * 0.30), argb(pal.cream, 0.90), 'right', true, false);
  });
  ctx.restore();
  if (maxScrollRows > 0) {
    const bh = Math.max(36, listH * Math.min(1, LEDGER_VIEW / totalRows));
    const frac = 1 - (l.scroll / maxScrollRows);
    const by = listY + (listH - bh) * clamp(frac, 0, 1);
    rr(x + dw - 7, by, 4, bh, 2, argb(LEDGER_GOLD, 0.80));
  }
}

// ===== 17.0.6-Alpha1261227_7-r8 第9项：矿物计算（星际公民 5.0 / 4.7 RS 雷达信号表，cryon.rocks 5.0.0 数据） =====
const SC_ORE_SIGS_WEB = [
 ['Quantainium','量子石','QUANTAINIUM',3170], ['Stileron','稀铁铁矿石','STILERON',3185], ['Savrilium','萨维里金属矿石','SAVRILIUM',3200],
 ['Ouratite','欧拉特烃','OURATITE',3370], ['Riccite','愈金矿石','RICCITE',3385], ['Lindinium','林登金矿石','LINDINIUM',3400],
 ['Beryl','绿柱石','BERYL',3540], ['Taranite','塔兰导电石','TARANITE',3555], ['Borase','波射矿石','BORASE',3570],
 ['Gold','金矿石','GOLD',3585], ['Bexalite','贝沙电气石','BEXALITE',3600], ['Laranite','砬兰石','LARANITE',3825],
 ['Aslarite','阿斯莱晶体','ASLARITE',3840], ['Titanium','钛矿石','TITANIUM',3855], ['Tungsten','钨矿石','TUNGSTEN',3870],
 ['Agricium','艾格瑞矿石','AGRICIUM',3885], ['Torite','托瑞特金属矿石','TORITE',3900], ['Hephaestanite','火石','HEPHAESTANITE',4180],
 ['Tin','锡矿石','TIN',4195], ['Quartz','石英','QUARTZ',4210], ['Corundum','刚玉','CORUNDUM',4225], ['Copper','铜矿石','COPPER',4240],
 ['Raw Silicon','原硅','RAW SILICON',4255], ['Iron','铁矿石','IRON',4270], ['Aluminum','铝矿石','ALUMINUM',4285], ['Raw Ice','原冰','RAW ICE',4300],
 ['FPS 手采矿','FPS GEM','FPS GEM',3000], ['ROC 地面矿','ROC GEM','ROC GEM',4000], ['回收残骸','SALVAGE','SALVAGE',2000]
];
function mineralJudgeWeb(buf) {
  const empty = { main: T('请输入雷达信号数值'), sub: '', ok: false };
  if (!buf) return empty;
  const n = parseInt(buf, 10);
  if (!n || n <= 0) return empty;
  const exact = [];
  for (const m of SC_ORE_SIGS_WEB) if (n % m[3] === 0) exact.push({ m: m, k: n / m[3] });
  if (exact.length) {
    exact.sort((a, b) => a.k - b.k);
    const top = exact[0], rest = exact.slice(1, 4);
    // 17.0.6-Alpha1261227_7-r15：有中文翻译的矿物只显示中文名，不再附带英文名
    return { ok: true, main: top.m[1] + '  ×' + top.k + T(' 块'), sub: rest.length ? T('其他可能：') + rest.map(e => e.m[1] + ' ×' + e.k).join(' / ') : '' };
  }
  const combos = [];
  for (let i = 0; i < SC_ORE_SIGS_WEB.length && combos.length < 4; i++) for (let j = i + 1; j < SC_ORE_SIGS_WEB.length && combos.length < 4; j++)
    for (let a = 1; a <= 12 && combos.length < 4; a++) for (let b = 1; b <= 12 && combos.length < 4; b++)
      if (a * SC_ORE_SIGS_WEB[i][3] + b * SC_ORE_SIGS_WEB[j][3] === n) combos.push({ main: SC_ORE_SIGS_WEB[i][1] + ' ×' + a + ' + ' + SC_ORE_SIGS_WEB[j][1] + ' ×' + b, sub: '' });
  if (combos.length) return { ok: true, main: T('混合矿脉：') + combos[0].main, sub: combos.slice(1).map(c => c.main).join(' / ') };
  return { ok: false, main: T('未匹配到已知矿物'), sub: T('可能为混合矿脉或输入有误') };
}
function mineralKeyHitWeb() {
  // 17.0.6-Alpha1261227_7-r17：侧栏槽位命中 key 是 slot:ship:<i>（不是动作 id），按当前页动作反查「矿物计算」键的真实热区
  try {
    const ids = sideIds('ship', S.page) || [];
    for (let i = 0; i < 8; i++) {
      if (ids[i] !== '__mineral_calc') continue;
      const h = (S.hits || []).find(q => q && q.key === 'slot:ship:' + i && q.r > q.l);
      if (h) return h;
    }
  } catch (_) {}
  return (S.hits || []).find(q => q && q.key === '__mineral_calc' && q.r > q.l) || null;
}
function openMineralPadWeb(side) { S.mineralPad = { open: true, buf: '', side: side || 1 }; S.pressed = null; }
function closeMineralPadWeb() { if (S.mineralPad) S.mineralPad.open = false; }
function toggleMineralPadWeb(side) { if (S.mineralPad && S.mineralPad.open) closeMineralPadWeb(); else openMineralPadWeb(side); }
function fireMineralPadWeb(key) {
  const mp = S.mineralPad; if (!mp || !mp.open) return;
  if (key === 'mpad:close') { closeMineralPadWeb(); return; }
  if (key === 'mpad:clr') { mp.buf = ''; return; }
  if (key === 'mpad:del') { mp.buf = mp.buf.slice(0, -1); return; }
  if (key && key.indexOf('mpad:') === 0) {
    const d = key.slice(5);
    if (d.length === 1 && d >= '0' && d <= '9' && mp.buf.length < 8) mp.buf = (mp.buf === '0' ? '' : mp.buf) + d;
  }
}
function drawMineralPadWeb(now) {
  const pal = P(), mp = S.mineralPad;
  if (!mp || !mp.open) return;
  // 17.0.6-Alpha1261227_7-r10：面板缩小并放在与自定义菜单相同的区域，贴近矿物计算键一侧；无退出键
  const lo = custLayoutWeb(), r = lo.r;
  const dw = Math.min(r.w * 0.46, 420), dh = Math.min(r.h * 0.90, 620);
  const side = mp.side || 1;
  // 17.0.6-Alpha1261227_7-r15：面板紧贴「矿物计算」键一侧（此前固定在自定义面板区域，未贴近按键）
  const _keyHit = mineralKeyHitWeb();
  const _sw = S.W || 1000;
  let x, y;
  if (_keyHit) {
    const _kcx = (_keyHit.l + _keyHit.r) / 2;
    x = _kcx < _sw / 2 ? Math.min(_keyHit.r + 12, _sw - dw - 6) : Math.max(6, _keyHit.l - 12 - dw);
    y = clamp((_keyHit.t + _keyHit.b) / 2 - dh / 2, 6, Math.max(6, S.DH - dh - 6));
  } else {
    x = side < 0 ? r.x + 6 : r.x + r.w - dw - 6;
    y = r.y + (r.h - dh) / 2;
  }
  const pad = 14, iw = dw - pad * 2, titleH = 34;
  const purple = MINERAL_PURPLE_WEB;
  // 17.0.6-Alpha1261227_7-r17：不再把背景压暗/阻塞 —— 与移动端一致，计算器贴在按键一侧，其余按键照常可点
  // 17.0.6-Alpha1261227_7-r11：矿物计算打开时，其所在按键高亮
  try {
    const ids = sideIds('ship', S.page) || [];
    for (let i = 0; i < 8; i++) {
      if (ids[i] !== '__mineral_calc') continue;
      const b = i < 4 ? L.left[i] : L.right[i - 4];
      if (!b) continue;
      const cut = Math.min(18, Math.min(b.w, b.h) * 0.12);
      // r17：白紫色描边高亮，贴合按钮切角形状，不填充、不遮挡按键内文字
      ctx.save();
      ctx.shadowColor = 'rgba(234,219,255,0.85)'; ctx.shadowBlur = 18;
      bevelBox(b.x - 3, b.y - 3, b.w + 6, b.h + 6, cut + 2, null, 'rgba(234,219,255,0.96)', 2.6);
      ctx.restore();
    }
  } catch (_) {}
  rr(x, y, dw, dh, 18, argb(pal.bg, 0.985));
  bevelBox(x, y, dw, dh, 18, null, argb(purple, 0.82), 2);
  line(x + 24, y + 1.4, x + 84, y + 1.4, argb(purple, 0.92), 3);
  txt(T('矿物计算'), x + pad + 2, y + pad + 22, 21, argb(pal.cream, 0.98), 'left', true, false);
  txt('MINERAL CALC', x + dw - pad - 2, y + pad + 20, 10, argb(pal.dim, 0.88), 'right', true, true);
  // 大框：判定出的矿物
  const big = { x: x + pad, y: y + pad + titleH, w: iw, h: Math.max(92, dh * 0.26) };
  bevelBox(big.x, big.y, big.w, big.h, 14, argb(pal.panel, 0.97), argb(purple, 0.67), 1.8);
  const jd = mineralJudgeWeb(mp.buf);
  const hasSub = !!jd.sub;
  fitTxt(jd.main, big.x + big.w / 2, big.y + big.h * (hasSub ? 0.42 : 0.58), Math.min(30, big.h * 0.30), 14,
    argb(jd.ok ? pal.mint : pal.dim, 0.98), 'center', true, false, iw - 16);
  if (hasSub) fitTxt(jd.sub, big.x + big.w / 2, big.y + big.h * 0.76, Math.min(14, big.h * 0.16), 9, argb(pal.cream, 0.8), 'center', false, false, iw - 16);
  // 小框：输入的数字
  const sm = { x: x + pad, y: big.y + big.h + 8, w: iw, h: Math.max(42, dh * 0.11) };
  bevelBox(sm.x, sm.y, sm.w, sm.h, 12, argb(pal.panel, 0.97), argb(pal.line2, 0.86), 1.5);
  txt('RS', sm.x + 12, sm.y + sm.h * 0.62, 11, argb(pal.dim, 0.88), 'left', true, true);
  txt(mp.buf || '—', sm.x + sm.w / 2, sm.y + sm.h * 0.68, Math.min(26, sm.h * 0.56), argb(mp.buf ? pal.cream : pal.dim, 0.98), 'center', true, false);
  const keys = ['1','2','3','4','5','6','7','8','9','清空','0','⌫'], cols = 3, gap = 10;
  const gridY = sm.y + sm.h + 10, gridH = (y + dh - pad) - gridY;
  const kw = (iw - gap * (cols - 1)) / cols, kh = Math.max(44, (gridH - gap * 3) / 4);
  keys.forEach((k, i) => {
    const col = i % cols, row = Math.floor(i / cols), kx = x + pad + col * (kw + gap), ky = gridY + row * (kh + gap);
    const keyId = k === '清空' ? 'mpad:clr' : (k === '⌫' ? 'mpad:del' : 'mpad:' + k), pr = S.pressed === keyId;
    bevelBox(kx, ky, kw, kh, 12, argb(pr ? pal.panel2 : pal.panel, 0.96), argb(pr ? purple : pal.line2, pr ? 0.92 : 0.86), pr ? 2.2 : 1.5);
    txt(k === '清空' ? T('清空') : k, kx + kw / 2, ky + kh / 2 + kh * 0.16, k === '清空' ? Math.min(19, kh * 0.34) : Math.min(28, kh * 0.5), argb(pal.cream, 0.97), 'center', true, false);
    addHit(keyId, { x: kx, y: ky, w: kw, h: kh });
  });
  // 17.0.6-Alpha1261227_7-r17：不再额外叠加热区 —— 侧栏按键原热区仍在，点击同一按键即可关闭计算器
}

// ===== 17.0.6-Alpha1261227_7-r8 第12项：全端自定义快捷键（宏录制，载具模式）
function macroByIdWeb(id) { const l = S.macros || []; for (let i = 0; i < l.length; i++) if (l[i].id === id) return l[i]; return null; }
function stopMacroRunWeb() { const r = S.macroRun; if (!r) return; if (r.timer) clearTimeout(r.timer); S.macroRun = null; }
function actionGapMsWeb() {
  // 17.0.6-Alpha1261227_7-r18：所有快捷键触发间隔 0.8–2.2s 随机；约 78% 落在 1.2–1.6s，两侧保留波动可能
  const r = Math.random();
  if (r < 0.78) return 1200 + Math.random() * 400;
  if (r < 0.89) return 800 + Math.random() * 400;
  return 1600 + Math.random() * 600;
}
function startMacroRunWeb(id) { /* r19：严格禁止宏自动执行；组合键仅由子键点击/滑动触发 */ }
function macroNameRectWeb() { const r = custLayoutWeb().r, w = Math.min(360, Math.max(200, r.w - 128 * 2 - 28 - 40)); return { x: r.x + r.w / 2 - w / 2, y: r.y + r.h * 0.44, w: w, h: 76 }; }
function macroNameInputElWeb(show, val) {
  let el = document.getElementById('sbMacroNameInput');
  if (!el) {
    el = document.createElement('input'); el.id = 'sbMacroNameInput'; el.setAttribute('maxlength', '6'); el.setAttribute('autocomplete', 'off');
    // 17.0.6-Alpha1261227_7-r10：输入框本体由星盒画布绘制；此 DOM 控件只负责接收键盘输入，不参与点击
    el.style.cssText = 'position:fixed;left:0;top:0;width:2px;height:2px;opacity:0.01;pointer-events:none;border:0;padding:0;margin:0;z-index:60;';
    el.addEventListener('keydown', ev => { if (ev.key === 'Enter') { ev.preventDefault(); confirmMacroNameWeb(); } });
    el.addEventListener('input', () => { const mp = S.macroPage; if (mp && mp.open) mp.name = String(el.value || '').slice(0, 6); });
    document.body.appendChild(el);
  }
  if (!show) { try { el.blur(); } catch (_) {} return el; }
  el.value = val || '';
  try { el.focus(); el.select(); } catch (_) {}
  return el;
}
function openMacroPageWeb(editId) {
  const ex = editId ? macroByIdWeb(editId) : null;
  cancelCustPending(); S.custDrag = null; S.custHover = null; S.pressed = null; S.hold = null;
  S.macroPage = { open: true, editId: ex ? ex.id : '', picked: ex ? comboKeysWeb(ex).slice(0, 3) : [], proj: {} };
  macroNameInputElWeb(false);
}
function closeMacroPageWeb() { macroNameInputElWeb(false); S.macroPage = null; }
function confirmMacroNameWeb() { saveComboFromPageWeb(); }
function saveComboFromPageWeb() {
  const mp = S.macroPage; if (!mp || !mp.open) return;
  if (!mp.picked.length) { notify(T('请先选择至少一个按键'), false); return; }
  const keys = mp.picked.slice(0, 3).filter(k => typeof k === 'string' && k && k.indexOf('__macro:') !== 0 && k !== '__macro_entry' && k !== 'v_power_set_on');
  if (!keys.length) { notify(T('请先选择至少一个按键'), false); return; }
  const name = comboDisplayNameWeb(keys);
  const macros = S.macros.slice();
  if (mp.editId) {
    const idx=macros.findIndex(m=>m.id===mp.editId); if (idx<0) return;
    macros[idx]={...macros[idx],name,keys};
  } else {
    let id = '__macro:' + Date.now().toString(36); while (macroByIdWeb(id)) id += 'x';
    macros.unshift({id,name,keys});
  }
  if (!saveStore({macros})) { notifyEssential(webText('无法保存组合键，请重试','Could not save combo. Please retry.'),true); return; }
  S.macros=macros; S.custScroll=0; closeMacroPageWeb(); notify(T('已保存自定义组合键：{0}', name), true);
}
function fireMacroPageWeb(key) {
  const mp = S.macroPage; if (!mp || !mp.open) return;
  if (key === 'mp:exit') { closeMacroPageWeb(); return; }
  if (key === '__prev' || key === '__next') { try { cyclePage(key === '__prev' ? -1 : 1); } catch (_) {} return; }
  if (key === 'mp:done') { saveComboFromPageWeb(); return; }
  if (key.indexOf('cust:slot:') === 0) {
    const i = parseInt(key.slice(10), 10);
    if (!(i >= 0 && i < 8)) return;
    const sid = (sideIds('ship', S.page) || [])[i] || '';
    if (!sid || sid === '__macro_entry' || sid.indexOf('__macro:') === 0) { notify(T('该键位暂不可加入组合键'), false); return; }
    if (sid === 'v_power_set_on') { notify(T('全部开启暂不加入组合键'), false); return; }
    if (mp.picked.length >= 3) { notify(T('最多设置三个键'), false); return; }
    mp.picked.push(sid); mp.proj = {}; return;
  }
  if (key.indexOf('mp:proj:') === 0) {
    const i = parseInt(key.slice(8), 10);
    if (i >= 0 && i < mp.picked.length) { mp.picked.splice(i, 1); mp.proj = {}; }
  }
}
function drawMacroPageWeb(now) {
  const mp = S.macroPage; if (!mp || !mp.open) return;
  const pal = P(), r = custLayoutWeb().r;
  S.hits = S.hits.filter(h => String(h.key).indexOf('cust:slot:') === 0);
  if (L.prev) addHit('__prev', L.prev, { shape: arrowShapeWeb(L.prev, -1) });
  if (L.next) addHit('__next', L.next, { shape: arrowShapeWeb(L.next, 1) });
  rr(r.x, r.y, r.w, r.h, 18, argb(pal.bg, 0.988));
  bevelBox(r.x, r.y, r.w, r.h, 18, null, argb(pal.line2, 0.86), 1.8);
  brackets(r.x + 12, r.y + 12, r.w - 24, r.h - 24, 20, argb(pal.mint, 0.63), 1.6);
  line(r.x + 26, r.y + 1.2, r.x + 86, r.y + 1.2, argb(pal.hot, 0.95), 3);
  txt(T('自定义组合键'), r.x + 24, r.y + 50, 30, argb(pal.cream, 0.98), 'left', true, false);
  txt('CUSTOM COMBO', r.x + 24 + measureT(T('自定义组合键'), 30, true, false) + 14, r.y + 47, 12, argb(pal.dim, 0.9), 'left', true, true);
  txt(T('请点击您想组合的按键'), r.x + r.w / 2, r.y + 112, 26, argb(pal.cream, 0.96), 'center', true, false);
  txt(T('点击左右两侧的八个按键添加 · 可切换页面 · 最多 3 个 · 点击中央投影可放回 · 仅组合滑动操作，不含宏'), r.x + r.w / 2, r.y + 144, 14, argb(pal.dim, 0.92), 'center', false, false);
  const curIds = sideIds('ship', S.page) || [];
  for (let i = 0; i < 8; i++) {
    const sid = curIds[i]; if (!sid || !mp.picked.includes(sid)) continue;
    const base = i < 4 ? L.left[i] : L.right[i - 4]; if (!base) continue;
    const cut = Math.min(18, Math.min(base.w, base.h) * 0.12);
    bevelBox(base.x - 3, base.y - 3, base.w + 6, base.h + 6, cut + 2, null, argb(pal.hot, 0.96), 2.4);
  }
  const zoneL = r.x + 24, zoneR = r.x + r.w - 24, zoneW = zoneR - zoneL, cx = (zoneL + zoneR) / 2;
  const pw = Math.max(92, Math.min(150, (zoneW - 2 * 14) / 3 - 2)), ph = 84, pg2 = 14, n = mp.picked.length;
  if (!n) txt(T('尚未选择按键'), cx, r.y + r.h * 0.50, 22, argb(pal.dim, 0.8), 'center', false, false);
  else {
    const row1Y = r.y + r.h * 0.42, row2Y = row1Y + ph + 18;
    if (!mp.proj) mp.proj = {};
    mp.picked.forEach((sid, k) => {
      const row = Math.floor(k / 3), col = k % 3, cnt = Math.min(3, n - row * 3);
      const totW = cnt * pw + (cnt - 1) * pg2, tx = cx - totW / 2 + pw / 2 + col * (pw + pg2), ty = (row === 0 ? row1Y : row2Y) + ph / 2;
      let p = mp.proj[k];
      if (!p) {
        const si = curIds.indexOf(sid), base = si >= 0 && si < 8 ? (si < 4 ? L.left[si] : L.right[si - 4]) : null;
        p = mp.proj[k] = base ? { x: base.x + base.w / 2, y: base.y + base.h / 2 } : { x: (k % 2 ? zoneR + 30 : zoneL - 30), y: ty };
      }
      p.x += (tx - p.x) * 0.16; p.y += (ty - p.y) * 0.16;
      const x = p.x - pw / 2, y = p.y - ph / 2, label = actionLabel(sid) || T('空键位');
      const pr = S.pressed === 'mp:proj:' + k;
      ctx.save(); ctx.shadowColor = argb(pal.hot, 0.55); ctx.shadowBlur = 14;
      bevelBox(x, y, pw, ph, 14, argb(mixColor(pal.hot, pal.bg, 0.78), 0.97), argb(pr ? pal.cream : pal.hot, 0.96), pr ? 2.6 : 2.0);
      ctx.restore();
      fitTxt(label, p.x, p.y + 4, 20, 13, argb(pal.cream, 0.98), 'center', true, false, pw - 18);
      txt('#' + (k + 1), p.x, y + ph - 12, 11, argb(pal.hot, 0.9), 'center', true, true);
      addHit('mp:proj:' + k, { x: x, y: y, w: pw, h: ph });
    });
    for (const k in mp.proj) if (!(parseInt(k, 10) < mp.picked.length)) delete mp.proj[k];
  }
  const by = r.y + r.h - 86, bw = 168, bh = 56, gap = 20, bx0 = r.x + r.w / 2 - bw - gap / 2;
  const dn = { x: bx0, y: by, w: bw, h: bh }, dp = S.pressed === 'mp:done';
  bevelBox(dn.x, dn.y, dn.w, dn.h, 14, argb(dp ? lighten(pal.hot, 0.18) : mixColor(pal.hot, pal.bg, 0.32), 0.97), argb(pal.hot, 0.98), dp ? 2.6 : 2.0);
  txt(T('完成'), dn.x + dn.w / 2, dn.y + dn.h / 2 + 1, 24, argb(pal.bg, 0.98), 'center', true, false);
  addHit('mp:done', dn);
  const ex = { x: bx0 + bw + gap, y: by, w: bw, h: bh }, ep = S.pressed === 'mp:exit';
  bevelBox(ex.x, ex.y, ex.w, ex.h, 14, argb(ep ? lighten(pal.red, 0.12) : mixColor(pal.red, pal.bg, 0.55), 0.97), argb(pal.red, 0.95), ep ? 2.6 : 2.0);
  txt(T('退出'), ex.x + ex.w / 2, ex.y + ex.h / 2 + 1, 24, argb(pal.cream, 0.98), 'center', true, false);
  addHit('mp:exit', ex);
}
function drawCustomizerWeb(s, t) {
  const a=S.fx.ghost?S.fx.panel.value:panelVisibilityWeb('custom',t,true);
  if(a<=0)return;
  const drive=S.pal, frame=panelEdgeWeb(a);
  S.pal=playerThemePalette();
  try {
    drawCustPanel(t);
    drawCustSlotLayer(s,t);
    // 17.0.6-Alpha1261230_8 T10a：载具模式自定义菜单打开时，左下/右下切换键仍可点击换按键组
    // （custBlock 对 __prev/__next 放行；宏页/矿物面板/风险提示打开时不加）。
    if (S.custMode === 'ship' && L && L.prev && L.next && !(S.macroPage && S.macroPage.open)
        && !(S.mineralPad && S.mineralPad.open) && !S.custWarn) {
      addHit('__prev', L.prev, { shape: arrowShapeWeb(L.prev, -1) });
      addHit('__next', L.next, { shape: arrowShapeWeb(L.next, 1) });
    }
  }finally{
    finishPanelWeb(frame);
    S.pal=drive;
  }
}
// A short return to the live HUD. No screenshot or hidden panel can own a hit.
function drawPanelReturnWeb(t) {
  const fx = S.fx;
  if (!fx.returnAt || t - fx.returnAt >= 221 || !hullMotionWeb() ||
      S.overlays.settings || S.overlays.cust || S.overlays.lang || S.overlays.theme ||
      S.ringOpen || S.alert.lvl || S.fx.board.at) { fx.returnAt = 0; return; }
  const a = panelVisibilityWeb(fx.returnCust ? 'custom' : 'settings', t, false);
  if (a <= 0) { fx.returnAt = 0; return; }
  // Keep visible navigation responsive. Do not arm obscured game controls.
  if (a > 0.15) S.hits = S.hits.filter(h => h.key === '__setopen' || h.key === '__prev' || h.key === '__next');
  ctx.save();
  const current = S.pal;
  fx.ghost = true;
  try {
    if (fx.returnCust) drawCustomizerWeb(S.snap,t);
    else {
      S.pal = playerThemePalette();
      drawSettingsWeb(t);
    }
  } finally {
    S.pal = current;
    fx.ghost = false;
    ctx.restore();
  }
}
function clipPanelWeb(x, y, w, h) {
  const m = ctx.getTransform();
  const x0 = Math.round(x * m.a + m.e), y0 = Math.round(y * m.d + m.f);
  const x1 = Math.round((x + w) * m.a + m.e), y1 = Math.round((y + h) * m.d + m.f);
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.beginPath(); ctx.rect(x0, y0, x1 - x0, y1 - y0); ctx.clip();
  ctx.setTransform(m);
}
function drawCustSlotLayer(s, t) {
  // re-draw editable slots brightly above the dim layer so they remain valid drop targets.
  // 与 Android drawEditSlot 完全一致：按键整体缩到 92% 居中绘制，外圈薄荷描边光晕；
  // 拖拽时被拖起的源键暗下 + 发光外框，悬停目标键显示高亮边框（dropFrame）。
  const mode = S.custMode, pal = P();
  const shrink = (r) => ({ x: r.x + r.w * (1 - CUST_SLOT_SCALE_WEB) / 2, y: r.y + r.h * (1 - CUST_SLOT_SCALE_WEB) / 2, w: r.w * CUST_SLOT_SCALE_WEB, h: r.h * CUST_SLOT_SCALE_WEB });
  const drag = S.custDrag;
  const drawOne = (id, base, hitExtra, big) => {
    const i = hitExtra.slotIdx;
    const hover = !!drag && drag.hoverKey === 'cust:slot:' + i;
    const lifted = !!drag && drag.kind === 'slot' && drag.from === i;
    const r = shrink(base);
    if (!id) {
      drawEmptySlot(base);
      addHit('cust:slot:' + i, base, hitExtra);
      if (hover) drawDropFrameWeb(r.x, r.y, r.w, r.h, Math.min(18, Math.min(r.w, r.h) * 0.12));
      return;
    }
    if (lifted) ctx.save(), ctx.globalAlpha = 0.42;
    drawActionButton(id, r, { bigSize: big, hitKey: 'cust:slot:' + i, hitExtra, hover });
    if (lifted) ctx.restore();
    const cut = Math.min(18, Math.min(r.w, r.h) * 0.12);
    if (lifted) {
      ctx.save(); ctx.shadowColor = argb(pal.mint, 0.85); ctx.shadowBlur = 18;
      bevelBox(r.x - 4, r.y - 4, r.w + 8, r.h + 8, cut + 2, null, argb(lighten(pal.mint, 0.3), 0.95), 2.6); ctx.restore();
      brackets(r.x - 8, r.y - 8, r.w + 16, r.h + 16, 15, argb(pal.mint, 0.95), 2);
    } else if (!hover) {
      bevelBox(r.x - 3.5, r.y - 3.5, r.w + 7, r.h + 7, cut + 2, null, argb(pal.mint, 0.30), 2.4);
    }
    if (hover) drawDropFrameWeb(r.x, r.y, r.w, r.h, cut);
  };
  if (mode === 'ship') {
    const ids = sideIds('ship', S.page);
    for (let i = 0; i < 8; i++) {
      const base = i < 4 ? L.left[i] : L.right[i - 4];
      drawOne(ids[i] || '', base, { custSlot: 1, slotIdx: i }, 0);
    }
  } else {
    for (let i = 0; i < 3; i++) drawOne(S.slotsPlayer[i] || '', L.playBtn[i], { custSlot: 1, slotIdx: i, playerSlot: true }, 27);
  }
}

// ------------------------------------------------------------------ main frame
function resizeCanvas() {
  // 17.0.4：桌面端顶部有 32px 自绘无边框标题栏，画布不再从 y=0 开始，尺寸取画布自身矩形
  const cr = canvas.getBoundingClientRect();
  const cssW = Math.max(1, Math.round(cr.width || window.innerWidth));
  const cssH = Math.max(1, Math.round(cr.height || window.innerHeight));
  S.cvL = cr.left || 0; S.cvT = cr.top || 0; S.cvW = cssW; S.cvH = cssH;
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
  if (canvas.width !== pw || canvas.height !== ph) {
    // 17.0.6-Alpha1261230_8 T04a：重设 canvas.width/height 会立即清屏（画布全屏含顶栏区，清屏帧显示为黑）。
    // 改尺寸前先把当前画布内容复制到离屏位图，重设后立即按新尺寸回贴（stretch 保持画面连续），
    // 再同步重画一帧 —— 任何路径（画质看门狗降/升档、窗口变化、全屏切换、DPR 变化）都不再出现空白/黑帧。
    let keep = null;
    try {
      if (canvas.width > 0 && canvas.height > 0 && canvas.width * canvas.height < 33554432) {
        keep = document.createElement('canvas');
        keep.width = canvas.width; keep.height = canvas.height;
        keep.getContext('2d').drawImage(canvas, 0, 0);
      }
    } catch (_) { keep = null; }
    canvas.width = pw; canvas.height = ph;
    if (keep) {
      try { resetCtxStateWeb(); ctx.drawImage(keep, 0, 0, pw, ph); } catch (_) {}
    }
  }
  const probe = $('safeProbe'), cs = getComputedStyle(probe);
  const ins = { t: parseFloat(cs.paddingTop) || 0, r: parseFloat(cs.paddingRight) || 0, b: parseFloat(cs.paddingBottom) || 0, l: parseFloat(cs.paddingLeft) || 0 };
  const gutter=fleet?.margin(cssW)||0;
  ins.l+=gutter;ins.r+=gutter;
  computeLayout(cssW, cssH, ins);
  // 回贴的是旧布局画面：布局/尺寸变化后不等下一 rAF，同步重画一帧新布局，彻底消除「旧帧→黑帧→新帧」窗口。
  try { draw(Date.now()); } catch (_) {}
}
function drawBootSplash(now, el, reveal) {
  // EXE 启动画面 = Android drawSplash 同一套实现/时长（1500ms 进度 + 700ms 淡出）：旧雷达 + 厂家名 +
  // 64 格进度条 + 三阶段状态/百分比。生命周期由 drawFrameWeb 用 SPLASH_MS / REVEAL_MS 驱动。
  drawLegacySplashWeb(now, el, SPLASH_MS, 1 - fxSmooth(reveal), P());
}
let languageFontsQueued = false;
function prepareLanguageFontsWeb() {
  languageFontsQueued = true;
  if (!window.requestIdleCallback || !LANG_LIST.length) return;
  let i = 0;
  const probe = hullCanvasWeb(1, 1).getContext('2d');
  probe.font = font(19, true, false);
  function next(idle) {
    if (S.overlays.settings) return;
    if (idle.timeRemaining() > 3) probe.measureText(LANG_LIST[i++][1]);
    if (i < LANG_LIST.length) window.requestIdleCallback(next);
  }
  window.requestIdleCallback(next);
}
/** 17.0.6-Alpha1261230_8 T04c：替代每帧 ctx.reset() 的画布状态归一 —— 不清屏。
 *  依据：drawBackdrop() 每帧把缓存的静态底（不透明纯色/渐变 + 网格）整幅 drawImage 覆盖全部像素，
 *  启动画面分支同样先画不透明底，因此清屏步骤可安全去掉；ctx.reset() 在 WebView2 上附带整幅 clear，
 *  与 resize/DPR 切换叠加时会把「重设尺寸即清屏」的那一帧放大成可见黑帧。
 *  这里只显式恢复可能跨帧泄漏的状态（transform/alpha/合成/滤镜/虚线/阴影/线帽），全部为廉价赋值。
 *  保留错误恢复路径（主循环 catch 分支）里的整幅重置语义，不走本函数。 */
function resetCtxStateWeb() {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.globalAlpha = 1;
  try { ctx.globalCompositeOperation = 'source-over'; } catch (_) {}
  try { if ('filter' in ctx) ctx.filter = 'none'; } catch (_) {}
  try { ctx.setLineDash([]); ctx.lineDashOffset = 0; } catch (_) {}
  try { ctx.shadowColor = 'rgba(0,0,0,0)'; ctx.shadowBlur = 0; ctx.shadowOffsetX = 0; ctx.shadowOffsetY = 0; } catch (_) {}
  try { ctx.lineCap = 'butt'; ctx.lineJoin = 'miter'; ctx.miterLimit = 10; } catch (_) {}
}
function motionBurstWeb(t) {
  const f = S.fx, b = f.board;
  return (dialogueWeb.alpha>0 || t < f.uiUntil || t - f.sceneAt < 330 || t - f.bgAt < 300 || t - f.pageAt < 450 || t - f.star.at < 495 ||
    t - S.ringAt < 440 || t - S.ringCloseAt < 295 || t - f.orbit?.at < 395 || t - S.setTabAt < 305 ||
    t - f.custAt < 320 || t - S.setAt < 320 || t - f.returnAt < 225 || t - b.leaveAt < 330 ||
    t - b.at < 520 || t - b.doneAt < 500 || t - hullHoloWeb.revealAt < 340) &&
    hullMotionWeb() && canvas.width * canvas.height <= 2100000 && (S.quality || 1) >= 1;
}
/** 17.0.6-Alpha1261230_8 T04d：空闲降载判定 —— 把 drawFrameWeb 里所有时间驱动的动画
 *  （fx.*At 时间戳 / 星动栏 / 语音环 / 雷达扫描 / 跑马灯 / 对话 / 页面与 fleet 切换 / 登机卡 / 开场）
 *  连同「自上次绘制后有无新快照 / 指针活动 / 弹层开启 / 拖拽中」汇总成一个保守判定：
 *  全部不活跃且无新数据时返回 false，主循环跳过绘制；最多每 500ms 保底画一帧
 *  （环境动画按 2fps 缓慢推进而非硬冻结），任何事件立即恢复全速。
 *  保守取向：宁可多画不可漏画 —— 等待页/断线页/开场/报警层/气泡等含糊状态一律视为活跃。 */
function frameNeededWeb(now) {
  if (now - (S._drawAt || 0) >= 500) return true;   // 保底帧
  const f = S.fx || {}, hot = (at, ms) => !!(at && now - at >= 0 && now - at < ms);
  // 指针 / 手势 / 弹层 / 拖拽（悬停键不单独算活动：指针静止时画面保持，一动即唤醒重画）
  if (S.down || S.pressed || hot(S.pointerPos?.at, 800) || hot(S._wheelAt, 700)) return true;
  if (Object.values(S.overlays || {}).some(Boolean) || S.tut?.active || S.notifExpand) return true;
  if ((S.mineralPad && S.mineralPad.open) || (S.macroPage && S.macroPage.open) || (S.ledger && S.ledger.open) || (S.auecPanel && S.auecPanel.open)) return true;
  if (S.custDrag || S.custPending || S.comboDelPend || S.emoteDrag || S.themeDrag || S.ringDrag || S.sliderDrag || S.infoTap || S.comboSwipe || S.comboPress || S.holdPress) return true;
  if (S.ringOpen || hot(S.ringAt, 520) || hot(S.ringCloseAt, 520)) return true;
  // 转场 / 动效时间戳（motionBurstWeb 同源 + 各自动画时长裕量）
  if (dialogueWeb.alpha > 0.002) return true;
  if (f.uiUntil && now < f.uiUntil + 160) return true;
  if (f.wheel || f.tabBlend || f.turnFrame) return true;
  if (hot(f.sceneAt, 420) || hot(f.bgAt, 380) || hot(f.pageAt, 540) || hot(f.star?.at, 540) || hot(f.orbit?.at, 440) ||
      hot(f.custAt, 360) || hot(f.returnAt, 300) || hot(S.setAt, 360) || hot(S.setTabAt, 360) ||
      hot(f.board?.leaveAt, 380) || hot(f.board?.at, 560) || hot(f.board?.doneAt, 560) ||
      hot(hullHoloWeb.revealAt, 380) || hot(f.hullHitAt, 700) || hot(hullHoloWeb.hitAt, 700) || hot(SH.flashAt, 700) || hot(f.paletteAt, 900)) return true;
  for (let i = 0; i < SH.rippleAt.length; i++) if (hot(SH.rippleAt[i], 700)) return true;
  // 报警边缘呼吸 / 通知气泡 / 新快照与 SSE
  if ((S.alert?.alpha || 0) > 0.004 || (S.alert?.prevAlpha || 0) > 0.004) return true;
  if (hot(S.failAt, 3200)) return true;
  if (hot(S.lastSnapAt, 400) || hot(S.lastStreamAt, 400)) return true;
  if (f.fleetFade) return true;
  // 全屏时间驱动场景（持续跑马灯/极光/雷达动画）：等待/断线/登机/开场期间保持全速
  if (!S.bootDone) return true;
  if (boardActiveWeb(now)) return true;
  if (S.connected && !S.introByBoot && S.introShown && introElapsedWeb(now) < SPLASH_MS + REVEAL_MS) return true;
  if (!S.preview) {
    if (!S.connected) return true;
    const ls = String(S.liveStatus || '').toLowerCase();
    if (ls === 'offline' || ls === 'stale' || ls === 'auth_error') return true;
    if (leavingWaitWeb(now) || idleWaitingWeb() || boardWaitingWeb(now)) return true;
  }
  // 量子充能/校准期间主页有持续充能动画
  const s = S.snap;
  if (s && ((s.hasCalib && s.calibRatio > 0.001 && s.calibRatio < 0.999) ||
      (s.hasQuantum && s.spoolRatio > 0.001 && s.spoolRatio < 0.999))) return true;
  return false;
}
let drawCount = 0, failedDraws = 0;
function draw(now) {
  S._drawAt = now;   // T04d：空闲降载的「上次绘制时间」锚点（保底每 500ms 一帧）
  try { drawFrameWeb(now); drawCount++; }
  catch (error) { failedDraws++; throw error; }
}
function drawFrameWeb(now) {
  S.lastNow = now;
  updateMotionPolicyWeb(now);
  // Keep the fleet page tracker honest if fleet resets its page without a go() (e.g. shell rebuild).
  if (fleet && !S.fx.fleetFade && fleet.page !== undefined && fleet.page !== S.fx.fleetPage) {
    S.fx.fleetPage = fleet.page;
  }
  dialogueStepWeb(now);
  prepareTabBlendWeb(now);
  advanceWheelWeb(now);
  if (!languageFontsQueued) prepareLanguageFontsWeb();
  // 17.0.6-Alpha1261230_8 T04c：ctx.reset() → 状态归一（不清屏），底色由 drawBackdrop 整幅覆盖。
  resetCtxStateWeb();
  const k0 = S.dpr * S.scale;
  ctx.setTransform(k0, 0, 0, k0, S.tx * S.dpr, S.ty * S.dpr);
  S.hits = [];
  // 恢复正式版开场流程：Web 首帧先画中心圈第 0 帧并通知原生壳，等窗口真正显示后由 __sbStartBoot 从 0ms 完整播放
  if (!S.bootStarted) {
    resetCtxStateWeb(); ctx.setTransform(k0, 0, 0, k0, S.tx * S.dpr, S.ty * S.dpr);
    drawBootSplash(now, 0, 0);
    if (!S.bootSignaled) {
      S.bootSignaled = true;
      try { if (window.chrome && window.chrome.webview) window.chrome.webview.postMessage('page-ready'); } catch (_) {}
    }
    return;
  }
  const el = now - (S.bootStart || now);
  // 17.0.6-r6：启动动画 = APK drawSplash 同款 1500ms 启动 + 700ms reveal（此前 2740+1200）。
  // 启动阶段只画启动画面；reveal 阶段画真实场景并按 APK 的三段节奏渐显（顶栏 → 主体 → 面板/星动栏），
  // 不再用整屏交叉淡出。中心徽标在 1500ms 处立即出现（与 APK 一致）。
  if (el < SPLASH_MS) {
    resetCtxStateWeb(); ctx.setTransform(k0, 0, 0, k0, S.tx * S.dpr, S.ty * S.dpr);
    drawBootSplash(now, el, 0);
    return;
  }
  const rv = hullMotionWeb() ? clamp01((el - SPLASH_MS) / REVEAL_MS) : 1;
  S.fx.reveal = rv < 1 ? { aA: clamp01(rv * 3), aB: clamp01(rv * 3 - 1), aC: clamp01(rv * 3 - 2) } : null;
  try { drawScene(now); } finally { S.fx.reveal = null; }
  fleet?.draw();
  // 17.0.6-Alpha1261230_8 T13：fleet 页不再叠全屏淡色洗层（中心不着色）；改为在 fleet DOM 之上
  // 重画同一套边缘告警（drawAlertLayer 现在只画贴边描边 + 四边告警光带），与新告警口径一致。
  if (rv >= 1 && !S.preview) {
    if (S.alert.prevAlpha > 0.005) drawAlertLayer(alertColor(S.alert.prevLvl), S.alert.prevAlpha, S.alert.prevLvl, now, false);
    if (S.alert.alpha > 0.005 && S.alert.lvl) drawAlertLayer(alertColor(S.alert.lvl), S.alert.alpha, S.alert.lvl, now, false);
  }
  if (rv >= 1) drawHoverFrameWeb();
  // 17.0.4-r6: exe 端不再叠加通用白色鼠标悬停矩形框（会与切角按钮形成多余白框）；按压反馈由各控件自身绘制
  if (rv < 1) {
    S.hits = [];
  } else if (!S.bootDone) {
    S.bootDone = true;
    if (!S.token && !S.preview && tutStateWeb().done) { S.status = 'need_pair'; try { openLinkModal(); } catch (_) {} }
  }
}
// drawDesktopHover removed in 17.0.4-r6: the generic white hover rectangle around every hit box
// was visually wrong on chamfered/rotated buttons (e.g. page arrows). Buttons keep press feedback.
function drawHoverFrameWeb() {
  // 17.0.6：电脑端鼠标悬停 = 按真实轮廓（bevel/poly/circle/sector）低亮填充整键，不再画描边/发光方框；
  // 没有形状的命中区不画任何框；触摸端（S.hoverTouch）保持无 hover。
  try {
    if (!S.hoverKey || S.hoverTouch) return;
    const h = (S.hits || []).find(q => q && q.key === S.hoverKey);
    if (!h || h.noHover) return;
    const pal = P();
    const shape = h.shape;
    let path = null;
    if (shape && shape.kind === 'poly' && shape.pts && shape.pts.length >= 3) {
      path = () => {
        ctx.beginPath();
        shape.pts.forEach((p, i) => { if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]); });
        ctx.closePath();
      };
    } else if (shape && shape.kind === 'bevel' && h.r > h.l) {
      const bw = h.r - h.l, bh = h.b - h.t;
      const cut = Math.max(0, Math.min(shape.cut || 0, Math.min(bw, bh) / 2));
      path = () => bevelPath(h.l, h.t, bw, bh, cut);
    } else if (h.circle) {
      const c = h.circle;
      path = () => { ctx.beginPath(); ctx.arc(c.cx, c.cy, c.r, 0, Math.PI * 2); ctx.closePath(); };
    } else if (h.sector) {
      const sc = h.sector;
      path = () => {
        ctx.beginPath();
        ctx.arc(sc.cx, sc.cy, sc.r1, sc.ac - sc.ah, sc.ac + sc.ah);
        ctx.arc(sc.cx, sc.cy, sc.r0, sc.ac + sc.ah, sc.ac - sc.ah, true);
        ctx.closePath();
      };
    }
    if (!path) return;
    let top = h.t, bot = h.b;
    if (h.circle) { top = h.circle.cy - h.circle.r; bot = h.circle.cy + h.circle.r; }
    if (h.sector) { top = h.sector.cy - h.sector.r1; bot = h.sector.cy + h.sector.r1; }
    ctx.save();
    path();
    let fill;
    try {
      const g = ctx.createLinearGradient(0, top, 0, Math.max(top + 1, bot));
      // 低亮填充：柔和的薄荷/奶白渐变，按真实按键轮廓整键覆盖（足够可见但不抢眼、不画方框）。
      g.addColorStop(0, argb(mixColor(pal.mint, pal.cream, 0.45), 0.17));
      g.addColorStop(0.55, argb(pal.mint, 0.125));
      g.addColorStop(1, argb(mixColor(pal.mint, pal.cream, 0.25), 0.10));
      fill = g;
    } catch (_) { fill = argb(pal.mint, 0.125); }
    ctx.fillStyle = fill;
    ctx.fill();
    ctx.restore();
  } catch (_) {}
}
// The Beta orbit uses stable slots keyed by member ID, including the local pilot.
// Separate hit targets outside the voice circle keep PTT and the voice menu independent.
const crewOrbit=new Map();
function drawCrewOrbitWeb(t) {
  const members=fleet?.dots();
  if (!members?.length) {crewOrbit.clear();return;}
  const origin=S.ringC||{cx:L.cx,cy:L.cy,r:L.ringR};
  const {cx,cy}=origin, r=Math.min(origin.r+6,Math.min(cx-L.mid.x,L.mid.x+L.mid.w-cx)-21);
  const palette=P(),anim=hullMotionWeb();
  let selected;
  const ids=new Set(members.map(m=>m.id));
  for(const id of crewOrbit.keys())if(!ids.has(id))crewOrbit.delete(id);
  for(const [i,m] of members.entries()){
    const target=Math.PI*2*i/members.length-Math.PI/2;
    const d=crewOrbit.get(m.id)||{at:t,last:t,angle:target};
    const age=t-d.at,dt=clamp(t-d.last,0,64);
    d.last=t;d.angle=anim?d.angle+Math.atan2(Math.sin(target-d.angle),Math.cos(target-d.angle))*(1-Math.exp(-dt*.017)):target;
    crewOrbit.set(m.id,d);
    const k=anim?fxOutCubic(clamp01(age/450)):1;
    const radius=r+(1-k)*24;
    const x=cx+Math.cos(d.angle)*radius,y=cy+Math.sin(d.angle)*radius;
    const size=m.self?10:8.4;
    if(m.selected)selected=m;
    ctx.save();
    ctx.globalAlpha*=k;
    circle(x,y,size+5.2,argb(palette.bg,.98));
    circle(x,y,size+1.5,argb(m.tone,.21));
    arcDeg(x,y,size+3,-90,360,argb(m.tone,.85),1.4);
    if(m.online)circle(x,y,size*.82,argb(m.tone,1));
    if(m.self)circle(x,y,size*.4,argb(palette.bg,1));
    if(m.tx||m.selected)arcDeg(x,y,size+9+(anim?4*fxWave(t,980,0):0),-90,360,argb(m.tone,.76),1.5);
    ctx.restore();
    if(k>.32)addHit('__crew:'+m.id,{x:x-19,y:y-19,w:38,h:38},{circle:{cx:x,cy:y,r:21}});
  }
  if(selected){
    const w=clamp(r*1.58,195,302),h=74,x=cx-w/2,y=cy-h/2;
    rr(x,y,w,h,12,argb(palette.bg,.98),argb(selected.tone,.95),1.6);
    fitTxtEllipsis(selected.text,cx,y+24,22,15,argb(selected.tone,1),'center',true,false,w-20);
    fitTxtEllipsis((selected.self?webText('本人','You')+' · ':'')+selected.status+'  /  '+selected.id.slice(-6),
      cx,y+51,15,12,argb(palette.dim,1),'center',false,true,w-20);
  }
}
function drawSceneCore(now) {
  S.comboCells = {};
  S.lastNow = now;
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  // (no full-canvas clear here: drawBackdrop() blits the cached static layer over every pixel)
  const k = S.dpr * S.scale;
  ctx.setTransform(k, 0, 0, k, S.tx * S.dpr, S.ty * S.dpr);
  S.hits = [];
  const pal = P(), s = S.preview ? (S._demo || (S._demo = demoSnapshot())) : S.snap;
  const live = S.connected && !S.preview;
  // 17.0.6-r6 启动 reveal：与 APK CockpitView.drawFrame 的 reveal 分支对齐 —— 启动 1500ms 后，
  // 中心徽标立即出现，然后 700ms 分三段渐显：aA 顶栏/箭头 → aB 底部主体 → aC 页面面板 + 星动栏。
  // 仅由 drawFrameWeb 在 boot 的 SPLASH_MS..SPLASH_MS+REVEAL_MS 期间设置；其余时间 rv 为 null。
  const rv = S.fx.reveal || null;
  const withAlpha = (a, fn) => {
    if (a === undefined || a === null || a >= 0.999) { fn(); return; }
    if (a <= 0.001) return;
    ctx.save(); ctx.globalAlpha *= a;
    try { fn(); } finally { ctx.restore(); }
  };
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
  // R8：大页面切换 = 整页渐隐渐显（不再整页水平平移）。顶栏/星动栏固定；仅左上角页名/系统信息渐隐渐显。
  // 离开主页（0→1/2）时把主页快照按 fade.a 渐隐在 fleet DOM 页之下；返回主页（1/2→0）时主页内容按 fade.a 渐显。
  const fade = fleetFadeWeb(now);
  if(fleet?.page && !Object.values(S.overlays).some(Boolean)) {
    if (fade && fade.from === 0 && fade.a > 0.002 && S.fx.homeSnap) {
      // R8：只把顶栏以下的主页内容作为渐隐底层；顶栏/星动栏区域由下面按固定位置重绘（左上角信息单独渐隐渐显），
      // 避免旧顶栏文字从快照里透出造成重影。
      const gTop = Math.max(0, Math.round((S.ty + (L.top.y + L.top.h + 12) * S.scale) * S.dpr));
      ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha *= fade.a;
      try { ctx.beginPath(); ctx.rect(0, gTop, canvas.width, Math.max(0, canvas.height - gTop)); ctx.clip(); } catch (_) {}
      try { ctx.drawImage(S.fx.homeSnap, 0, 0); } catch (_) {}
      ctx.restore();
    }
    withAlpha(rv && rv.aA, () => { if (!S.ringOpen) drawTopBand(s, now); });
    drawCriticalNotice(s,now);
    drawStarFailWeb(now);
    // 层级：ring > 星动栏 > 其余 UI。fleet 页也先画星动栏，再画语音环（如打开）。
    // fleet DOM 页位于顶栏下方，不遮挡星动栏。
    withAlpha(rv && rv.aC, () => { if (!S.ringOpen) drawStarBarTopWeb(now, false); });
    if (ringMenuShownWeb(now)) drawRingMenu(s, now);
    return;
  }
  const waitTailWeb = (ss, liveWord) => {
    if (flightBase) Object.assign(L,flightBase);
    flight=null;
    // R7：语音环打开期间隐藏顶栏/星动栏（Android R7 同方案），环层独占顶部；关闭动画期间恢复。
    withAlpha(rv && rv.aA, () => { if (!S.ringOpen) drawTopBand(ss, now); });
    if (ringAllowed()) addHit('__ringcenter', { x: 0, y: 0, w: 0, h: 0 }, { circle: { cx: (S.ringC || {}).cx || L.cx, cy: (S.ringC || {}).cy || L.cy, r: ((S.ringC || {}).r || L.ringR) - 2 } });
    drawCrewOrbitWeb(now);
    if (S.overlays.settings || S.overlays.theme || S.overlays.lang || S.overlays.cust) {
      if (S.ringOpen) closeRing(false);
      // 叠层打开时只保留叠层自己的命中区，避免底层等待页的不可见命中区造成错误的悬停高亮
      S.hits = [];
      if (S.overlays.settings) drawSettingsWeb(now);
      else if (S.overlays.theme) drawThemePanel(now);
      else if (S.overlays.lang) drawLangPanel(now);
      else { const so = ss || S._demo || (S._demo = demoSnapshot()); drawCustomizerWeb(so, now); }
    }
    drawPanelReturnWeb(now);
    drawStarFailWeb(now);
    // 层级：ring > 星动栏 > 其余 UI。等待 / 断线 / 待机 / 登机等待页也先画星动栏再画语音环；
    // 全屏浮层、开场画面、登机动画期间星动栏自动跳过（intro 最后绘制，仍覆盖其下内容）。
    withAlpha(rv && rv.aC, () => { if (!S.ringOpen) drawStarBarTopWeb(now); });
    if (ringMenuShownWeb(now)) drawRingMenu(ss, now);
    drawIntro(now);
  };
  const waitA = (fade && fade.to === 0) ? fade.a : 1;
  const withWaitA = (fn) => {
    if (waitA >= 0.999) { fn(); return; }
    ctx.save(); ctx.globalAlpha *= waitA;
    try { fn(); } finally { ctx.restore(); }
  };
  if (!S.connected && !S.preview) {
    withWaitA(() => withAlpha(rv && rv.aA, () => drawDisconnected(now)));
    waitTailWeb(null, false);
    return;
  }
  // Bridge link is up but the game telemetry itself is not live (offline / stale / auth_error):
  // Android shows the same WAITING layout with the red DISCONNECTED marquee + reason text.
  if (!S.preview) {
    const ls = String(S.liveStatus || '').toLowerCase();
    if (ls === 'offline' || ls === 'stale' || ls === 'auth_error') {
      withWaitA(() => withAlpha(rv && rv.aA, () => drawWaitingWeb(now, false)));
      waitTailWeb(s, false);
      return;
    }
  }
  const leaveStage = leavingWaitWeb(now);
  if (leaveStage) {
    withWaitA(() => withAlpha(rv && rv.aA, () => drawWaitingWeb(now, true, leaveStage)));
    waitTailWeb(s, true);
    return;
  }
  if (idleWaitingWeb()) {
    withWaitA(() => withAlpha(rv && rv.aA, () => drawWaitingWeb(now, true)));
    waitTailWeb(s, true);
    return;
  }
  if (boardWaitingWeb(now)) {
    withWaitA(() => withAlpha(rv && rv.aA, () => drawWaitingWeb(now, true)));
    waitTailWeb(s, true);
    return;
  }
  S.ringC = { cx: L.cx, cy: L.cy, r: L.ringR, k: 1 };
  const homeA = (fade && fade.to === 0) ? fade.a : 1;
  ctx.save();
  if (homeA < 0.999) ctx.globalAlpha *= homeA;
  const md = effectiveMode();
  if (S.preview && S.previewMode === 'player') { S.recovery.prev = playerHealthFrac(s); }
  const fx = S.fx;
  const animate = hullMotionWeb();
  const modeAge = fx.modeSlide && fx.pageAt && !fx.board.at ? now - fx.pageAt : Infinity;
  shiftGeometry(now, s, md);
  const scene = sceneProgressWeb(md === 'ship' ? 'ship:' + (s?.shipClass || '') : md, now);
  const arrival = animate && !fx.board.at ? Math.min(scene, fxOutCubic(clamp01(modeAge / 300))) : 1;
  const turn = pageTurnWeb(now);
  ctx.save();
  ctx.globalAlpha *= 0.20 + 0.80 * arrival;
  if (arrival < 1) ctx.translate(0, 8 * (1 - arrival));
  const firstPageHit = S.hits.length;
  if (md === "ship") deckLegends(s, now);
  withAlpha(rv && rv.aC, () => drawPagePart(s, now, md, turn));
  if (arrival < 0.30) S.hits.length = firstPageHit;
  else if (arrival < 1) {
    const dy = 8 * (1 - arrival);
    for (let i = firstPageHit; i < S.hits.length; i++) {
      S.hits[i].t += dy; S.hits[i].b += dy;
    }
  }
  ctx.restore();
  // No old labels, touch actions or ship textures survive a change of mode.
  // A fixed circular guide links the incoming live instrument to the last one.
  if (arrival < 1) {
    const r = (L.logoSize || L.ringR * 2) * 0.52;
    for (let i = 0; i < 4; i++) {
      arcDeg(L.cx, L.cy, r, i * 90 - 41, 82, argb(P().sky, (1 - arrival) * 0.68), 2.6);
    }
  }
  ctx.save();
  ctx.globalAlpha *= 0.25 + 0.75 * arrival;
  drawChrome(s, now, md);
  ctx.restore();
  // StarBoxV 18: 中心圈呼出 VerseCopilot 语音播报环；环体放大到 360° 并允许盖住上下边缘组件，
  // 因此必须画在顶栏/告警洗层之后、浮层之前，命中区才会优先于被覆盖的底栏按钮。
  if (ringAllowed()) {
    addHit('__ringcenter', { x: 0, y: 0, w: 0, h: 0 }, { circle: { cx: (S.ringC || {}).cx || L.cx, cy: (S.ringC || {}).cy || L.cy, r: ((S.ringC || {}).r || L.ringR) - 2 } });
  } else if (S.ringOpen) closeRing(false);
  ctx.restore();
  // Fixed chrome: the top band (star bar) never slides with the page.
  withAlpha(rv && rv.aA, () => { if (!S.ringOpen) drawTopBand(s, now); });
  drawCrewOrbitWeb(now);
  // alert wash + edge band above UI
  if (S.alert.prevAlpha > 0.005) drawAlertLayer(alertColor(S.alert.prevLvl), S.alert.prevAlpha, S.alert.prevLvl, now, false);
  if (S.alert.alpha > 0.005) drawAlertLayer(alertColor(S.alert.lvl), S.alert.alpha, S.alert.lvl, now, false);
  if (!ringAllowed() && S.ringOpen) closeRing(false);
  // overlays
  if (S.overlays.notifSettings) S.overlays.notifSettings = false;
  else if (S.overlays.settings) { S.hits = []; drawSettingsWeb(now); }
  else if (S.overlays.theme) { S.hits = []; drawThemePanel(now); }
  else if (S.overlays.lang) { S.hits = []; drawLangPanel(now); }
  else if (S.overlays.cust) { S.hits = []; drawCustomizerWeb(s, now); }
  else if (S.emoteDrag && S.emoteDrag.moved) { drawEmoteDragGhost(now); }
  if (S.overlays.cust && S.macroPage?.open) drawMacroPageWeb(now);
  if (S.overlays.cust && S.custWarn) drawCustWarnWeb(now);
  if (S.mineralPad?.open) drawMineralPadWeb(now);
  if (ledgerStateWeb().open) drawLedgerWeb(now);
  drawPanelReturnWeb(now);
  drawCriticalNotice(s,now);
  // 失败气泡绘制在星动栏之下（随后由 drawStarBarTopWeb 覆盖）
  drawStarFailWeb(now);
  // 17.0.6 层级：ring > 星动栏 > 其他 UI（页面 / 侧栏 / 告警 / 气泡 / 面板返回动画）。
  // 星动栏在普通 UI 之后绘制，但位于语音播报环之前；全屏浮层 / 更新界面、开场画面、登机动画期间不绘制。
  withAlpha(rv && rv.aC, () => { if (!S.ringOpen) drawStarBarTopWeb(now); });
  // 语音播报环层级最高：在星动栏之后绘制，打开时覆盖星动栏。
  if (ringMenuShownWeb(now)) drawRingMenu(s, now);
  // intro 启动画面与登机动画仍覆盖其下全部内容（原行为），二者结束后星动栏/环恢复可见。
  drawIntro(now);
  if (S.connected && !S.preview) drawBoardingWeb(now);
}

// ===== 17.0.6-Alpha1261227_7-r20：全端新手使用导引（首次进入自动触发，长按屏幕跳过） =====
function tutStateWeb() {
  if (S.tut) return S.tut;
  let done = false;
  try { done = localStorage.getItem('sb_tutorial_v1') === '1'; } catch (_) {}
  S.tut = { active: false, done: done, initAt: Date.now(), step: 0, at: 0, pressAt: 0, pressX: 0, pressY: 0 };
  return S.tut;
}
function tutStartWeb(now) {
  const guide = tutStateWeb();
  if (!guide.done && !guide.active && !guide.failed && now - guide.initAt > 2200) {
    if (S.down || S.ringOpen || !S.bootDone || !$('linkModal').hidden || Object.values(S.overlays).some(Boolean)) return;
    onPointerCancel();
    S.hits = []; guide.active = true; guide.step = 0; guide.at = now; guide.pressAt = 0; }
}
function tutFinishWeb(skipped) {
  const guide = tutStateWeb();
  guide.active = false; guide.done = true; guide.pressAt = 0;
  try { localStorage.setItem('sb_tutorial_v1', '1'); } catch (_) {}
  onPointerCancel();
  if (!S.token && !S.preview) openLinkModal();
}
function tutNextWeb() { const guide = tutStateWeb(); guide.step = (guide.step | 0) + 1; guide.at = Date.now(); if (guide.step >= 4) tutFinishWeb(false); }
function invalidateTutWeb() { S.fx.uiUntil = Date.now()+180; }
const TUT_STEPS = [
  ['语音播报', '轻点中心圈，打开六区语音菜单。', '切换音色、音量与播报项目，调整高频警告。长按中心圈不会开启录音。'],
  ['自定义大按键', '长按左右大按键编辑，拖动按键替换槽位。', '「自定义组合键」最多容纳三个子键。长按组合键后，点左上角变红的「删除」入口即可删除（默认组合键也可删）。'],
  ['认识星动栏', '重要飞行告警优先。队友求援时，点红色求援提示接受。', '状态变化后按当前读数恢复。'],
['准备就绪', '从右上角打开游戏连接，发送配对申请，在电脑星桥上同意。', '在星动栏上左右滑动或点击两端切换驾驶舱、小队与星图；电脑可在星动栏上滚轮或点击两侧切换。']
];
const GUIDE_EN = [
  ['Voice settings', 'Tap the center ring to open the six-section menu.', 'Set voice, volume, callouts and alert frequency. Holding the ring does not start recording.'],
  ['Customize controls', 'Hold a side control, then drag a key to replace its binding.', 'A combo holds up to three keys. Hold the combo key, then tap the red Delete tile at the top-left of the menu to remove it (built-in combos included).'],
  ['Status bar', 'Flight warnings take priority. Tap a red rescue request to accept.', 'Live status resumes when alerts clear.'],
['Ready to connect', 'Open Game Link at the top right. Request pairing, then approve it on the PC.', 'Swipe or tap the ends of the star bar to switch Home, Squad and Map. On PC, scroll over or click the star bar ends.']
];
function webText(zh,en){ return langCode === 'zh' ? zh : langMap.get(zh) || en; }
function drawTutMockStarWeb(x, y, w, h, t, pal) {
  const ph = Math.floor(t / 2300) % 8, lt = (t % 2300) / 2300;
  rr(x, y, w, h, 16, argb(mixColor(pal.panel, pal.bg, 0.62), 0.98), argb(pal.mint, 0.80), 1.8);
  ctx.save(); ctx.beginPath(); rrPath(x + 2, y + 2, w - 4, h - 4, 14); ctx.clip();
  const cx = x + w / 2, cy = y + h / 2;
  if (ph === 0) {
    txt(T('飞船制造商') + '  ·  SHIP MANUFACTURER', x + 24, y + h * 0.25, 11.5, argb(pal.dim, 0.9), 'left', true, false);
    txt('ANVIL AEROSPACE', x + 24, y + h * 0.68, Math.min(38, h * 0.36), argb(lighten(pal.cream, 0.1), 0.97), 'left', true, false);
    const sw = clamp01((lt - 0.1) / 0.5), bx = x + 24 + (w - 120) * sw;
    try { const g = ctx.createLinearGradient(bx - 26, 0, bx + 26, 0); g.addColorStop(0, 'rgba(255,255,255,0)'); g.addColorStop(0.5, 'rgba(255,250,230,0.55)'); g.addColorStop(1, 'rgba(255,255,255,0)'); ctx.fillStyle = g; ctx.fillRect(bx - 26, y + h * 0.34, 52, h * 0.44); } catch (_) {}
    line(x + 24, y + h - 16, x + 24 + 180, y + h - 16, argb(pal.mint, 0.62), 1.6);
  } else if (ph === 1) {
    txt('已追踪合约  ·  TRACKED CONTRACT', x + 24, y + h * 0.26, 12, argb(pal.hot, 0.95), 'left', true, false);
    txt('→ 新巴贝奇 · New Babbage', x + 24, y + h * 0.58, 25, argb(pal.cream, 0.98), 'left', true, false);
    txt('一路顺风  ·  SAFE TRAVELS', cx, y + h - 24, 14, argb(pal.hot, 0.88 + 0.1 * fxWave(t, 900, 0)), 'center', true, false);
    line(x + 24, y + h - 42, x + w - 24, y + h - 42, argb(pal.hot, 0.35), 1.2);
  } else if (ph === 2) {
    for (let wi = 0; wi < 4; wi++) {
      const yy = y + h * (0.25 + wi * 0.17), amp = h * 0.045, ph0 = t / 900 + wi * 1.7; ctx.beginPath();
      for (let sx = x; sx <= x + w; sx += 10) { const sy = yy + Math.sin(sx / (w * 0.16) + ph0) * amp; if (sx === x) ctx.moveTo(sx, sy); else ctx.lineTo(sx, sy); }
      ctx.strokeStyle = 'rgba(86,172,255,0.22)'; ctx.lineWidth = 7; ctx.stroke();
    }
    txt('量子跃迁  ·  QUANTUM JUMP', x + 24, y + h * 0.25, 11.5, argb(pal.dim, 0.9), 'left', true, false);
    txt('→ 新巴贝奇', x + 24, y + h * 0.60, 26, argb(pal.cream, 0.98), 'left', true, false);
    txt('00:42', x + w - 24, y + h * 0.60, 24, argb(pal.mint, 0.98), 'right', true, false);
    const bw = w - 48, bx = x + 24, by = y + h - 24; rr(bx, by, bw, 6, 3, argb(pal.bg, 0.9), argb(pal.line2, 0.7), 1.2);
    rr(bx, by, bw * (0.15 + 0.72 * lt), 6, 3, argb(mixColor(pal.mint, pal.cream, 0.25), 0.94));
  } else if (ph === 3) {
    drawCalibrationWeb({x,y,w,h},lt,'New Babbage',t,pal);
  } else if (ph === 4) {
    txt('降落  ·  LANDING', x + 24, y + h * 0.26, 12, argb(pal.mint, 0.92), 'left', true, false);
    txt('距地 ' + Math.max(0, Math.round(120 * (1 - lt))) + ' m', x + 24, y + h * 0.62, 28, argb(pal.cream, 0.98), 'left', true, false);
    for (let i = 0; i < 3; i++) { const on = (Math.floor(lt * 6 + i) % 3) === i; circle(x + w - 100 + i * 26, y + h * 0.52, 8, on ? argb(pal.mint, 0.98) : argb(pal.panel2, 0.9), argb(pal.mint, 0.55), 1.4); }
    txt('起落架已展开', x + w - 24, y + h * 0.78, 11, argb(pal.dim, 0.9), 'right', true, false);
  } else if (ph === 5) {
    // gold UEC slot-machine style
    const gold = lighten(pal.hot, 0.15), goldHot = mixColor(pal.hot, 0xFFFFFFFF, 0.62);
    try { const g = ctx.createLinearGradient(x, 0, x + w, 0); g.addColorStop(0, argb(pal.hot, 0.22)); g.addColorStop(0.5, argb(pal.hot, 0.42)); g.addColorStop(1, argb(pal.hot, 0.22)); ctx.fillStyle = g; ctx.fillRect(x, y, w, h); } catch (_) {}
    ctx.strokeStyle = argb(gold, 0.95); ctx.lineWidth = 3; ctx.strokeRect(x + 3, y + 3, w - 6, h - 6);
    const showCur = lt > 0.68, str = showCur ? '1,284,620' : '+18,500', txtA = 0.7 + 0.3 * fxWave(t, 900, 0);
    txt('资金变化  ·  UEC', x + 24, y + h * 0.24, 12, argb(goldHot, 0.96), 'left', true, false);
    const dd = (!showCur && lt < 0.32) ? String((Math.floor(t / 42) % 10)) + ',000' : str;
    txt(dd, cx, y + h * 0.66, Math.min(44, h * 0.42), argb(showCur ? goldHot : lighten(gold, 0.2), 0.98), 'center', true, false);
  } else if (ph === 6) {
    const pulse = 0.5 + 0.5 * fxWave(t, 420, 0); rr(x + 6, y + 6, w - 12, h - 12, 12, argb(mixColor(pal.bg, pal.red, 0.42 + 0.16 * pulse), 0.95), argb(pal.red, 0.75 + 0.25 * pulse), 3);
    txt('导弹来袭  ·  MISSILE WARNING', x + 24, y + h * 0.30, 13, argb(lighten(pal.red, 0.36), 0.96), 'left', true, false);
    txt('导弹来袭', cx, y + h * 0.64, Math.min(34, h * 0.34), argb(lighten(pal.cream, 0.2), 0.98), 'center', true, false);
  } else {
    const pulse = 0.5 + 0.5 * fxWave(t, 520, 0); rr(x + 6, y + 6, w - 12, h - 12, 12, argb(mixColor(pal.bg, pal.orange, 0.32 + 0.12 * pulse), 0.95), argb(pal.orange, 0.75 + 0.25 * pulse), 3);
    txt('跃迁被打断  ·  QUANTUM INTERRUPTED', x + 24, y + h * 0.30, 13, argb(lighten(pal.orange, 0.3), 0.96), 'left', true, false);
    txt('跃迁被打断', cx, y + h * 0.64, Math.min(32, h * 0.32), argb(lighten(pal.cream, 0.2), 0.98), 'center', true, false);
  }
  // 底部四格状态提示
  const dots = ['飞船制造商', '已追踪合约', '量子校准', '量子跃迁', '降落', '资金变化', '导弹预警', '跃迁中断'];
  txt('演示 ' + (ph + 1) + '/8 · ' + T(dots[ph]), x + w - 18, y + 18, 10.5, argb(pal.cream, 0.72), 'right', true, false);
  ctx.restore();
}
function rrPath(x, y, w, h, r) {
  r = Math.min(r, w / 2, h / 2); ctx.beginPath();
  ctx.moveTo(x + r, y); ctx.lineTo(x + w - r, y); ctx.quadraticCurveTo(x + w, y, x + w, y + r);
  ctx.lineTo(x + w, y + h - r); ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
  ctx.lineTo(x + r, y + h); ctx.quadraticCurveTo(x, y + h, x, y + h - r);
  ctx.lineTo(x, y + r); ctx.quadraticCurveTo(x, y, x + r, y); ctx.closePath();
}
function drawTutorialWeb(now) {
  const guide = tutStateWeb();
  if (!guide.active) { tutStartWeb(now); if (!guide.active) return; }
  const pal = P(), W = S.W, H = S.DH;
  const step = clamp(guide.step | 0, 0, TUT_STEPS.length - 1), info = (langCode === 'zh' ? TUT_STEPS : GUIDE_EN)[step];
  const showDemo = step === 2, t = now || Date.now();
  // r21：全屏导引（不再使用小卡片与下一步按钮，单击屏幕任意位置继续）
  const x = 0, y = 0, cw = W, ch = H, cx = W / 2, cy = H / 2;
  S.hits = [];
  ctx.save();
  // 全屏底板与边框
  try { const bg = ctx.createLinearGradient(0, 0, 0, H); bg.addColorStop(0, '#041824'); bg.addColorStop(0.55, '#03111C'); bg.addColorStop(1, '#020B12'); ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H); } catch (_) { ctx.fillStyle = argb(pal.bg, 0.98); ctx.fillRect(0, 0, W, H); }
  line(14, 1.5, 14 + Math.min(220, W * 0.22), 1.5, argb(pal.mint, 0.92), 3);
  txt(webText('新手导引  ·  STARBOX GUIDE  ', 'STARBOX GUIDE  ') + (step + 1) + ' / ' + TUT_STEPS.length, cx, 40, 14, argb(pal.mint, 0.95), 'center', true, false);
  txt(T(info[0]), cx, 86, Math.min(34, W * 0.045), argb(lighten(pal.cream, 0.14), 0.99), 'center', true, false);
  txt(T(info[1]), cx, 122, Math.min(17.5, W * 0.022), argb(pal.cream, 0.88), 'center', false, false, W - 80);
  let body = T(info[2]);
  const bodyY = H - 112;
  if (showDemo) {
    // 星动栏真实比例演示
    const mw = Math.min(W - 56, 1180), mh = Math.min(210, H * 0.32), mx = cx - mw / 2, my = Math.max(146, 152);
    drawTutMockStarWeb(mx, my, mw, mh, t, pal);
    let by = my + mh + 44;
    const lines = langCode !== 'zh' ? ['• Blue streaks indicate quantum travel.', '• Twin bars show calibration progress.', '• Gold indicates funds, red a missile, and orange an interrupted jump.'] : [
      '• 顶部蓝色流光波动 = 量子跃迁进行中，进度条与 ETA 实时推进',
      '• 贯穿星动栏的梦幻极光 = 量子校准，随进度逐渐变亮并显示百分比',
      '• 金色大字滚动 = 资金变化；红色闪烁 = 导弹来袭；橙色 = 跃迁被打断'
    ];
    for (const ln of lines) { if (by < bodyY - 22) { fitTxt(T(ln), Math.max(36, mx), by, 15.5, 10.5, argb(pal.cream, 0.84), 'left', false, false, mw); by += 29; } }
  } else {
    // 基于真实布局绘制：中心语音环 / 左右两侧大按键
    const areaY = 148, areaH = H - 286;
    if (step === 0) {
      const rcx = cx, rcy = areaY + areaH * 0.50, r0 = Math.min(areaH * 0.20, 88), r1 = r0 + Math.min(areaH * 0.20, 86);
      try { ctx.beginPath(); ctx.arc(rcx, rcy, r1 + 16, 0, Math.PI * 2); ctx.fillStyle = argb(pal.mint, 0.05); ctx.fill(); } catch (_) {}
const labs = langCode === 'zh' ? ['播报总开关','音色','播报项目','试听播报','高频警告','播报飞船状态'] : ['Master','Voice','Callouts','Test','Warnings','Report'];
      for (let i = 0; i < labs.length; i++) {
        const a0 = -Math.PI / 2 + i * Math.PI / 3 + 0.045, a1 = a0 + Math.PI / 3 - 0.09;
        ctx.beginPath(); ctx.arc(rcx, rcy, r1, a0, a1); ctx.arc(rcx, rcy, r0, a1, a0, true); ctx.closePath();
        ctx.fillStyle = argb(mixColor(pal.panel, pal.panel2, 0.34 + (i % 2) * 0.22), 0.94); ctx.fill();
        ctx.strokeStyle = argb(i === 0 ? lighten(pal.mint, 0.2) : pal.line2, i === 0 ? 0.95 : 0.62); ctx.lineWidth = i === 0 ? 2.4 : 1.3; ctx.stroke();
        const am = (a0 + a1) / 2, rm = (r0 + r1) / 2;
        fitTxt(T(labs[i]), rcx + Math.cos(am) * rm, rcy + Math.sin(am) * rm + 4, Math.min(18, r1 * 0.20), 10, argb(pal.cream, 0.94), 'center', true, false, r1 * 0.56);
      }
      circle(rcx, rcy, r0 * 0.86, argb(mixColor(pal.panel, pal.bg, 0.5), 0.96), argb(pal.mint, 0.85), 2.2);
      const pulse = 0.5 + 0.5 * fxWave(t, 1300, 0);
      circle(rcx, rcy, r0 * 0.86 + 3 + pulse * 3, null, argb(pal.mint, 0.28 + 0.32 * (1 - pulse)), 2.4);
      fitTxt(webText('点我打开','Tap'), rcx, rcy + 4, Math.min(22, r0 * 0.40), 12, argb(lighten(pal.cream, 0.15), 0.98), 'center', true, false, r0 * 1.25);
      txt(webText('点击屏幕正中央的圆形区域','Tap the center ring'), rcx, rcy + r1 + 34, 16, argb(pal.mint, 0.92), 'center', true, false);
    } else if (step === 3) {
      const labels = langCode === 'zh' ? ['驾驶舱','小队','星图'] : ['Home','Squad','Map'];
      const gap = Math.min(W * .25, 315), r = Math.min(gap * .36, areaH * .33), mid = areaY + areaH * .49;
      for (let i = 0; i < labels.length; i++) {
        const x = cx + (i - 1) * gap, a = i === Math.floor((t - guide.at) / 1300) % 3 ? pal.mint : pal.line2;
        circle(x, mid, r, argb(mixColor(pal.bg,a,.09),.94), argb(a,.72), 2);
        brackets(x-r,mid-r,2*r,2*r,12,argb(a,.65),2);
        txt('0' + (i + 1), x, mid - r * .35, 14, argb(pal.mint,.9), 'center', true);
        fitTxt(labels[i], x, mid + r * .13, 28, 13, argb(pal.cream,.98), 'center', true, false, r*1.8);
        if(i < 2) txt('›››', x + gap/2, mid, 24, argb(pal.mint,.86), 'center', true);
      }
    } else {
      // 两侧 4 个大按键 + 中央提示
      const bw = Math.min(210, W * 0.22), bh = Math.min(74, (areaH - 54) / 4), gap = 13, sideX = 36;
      const leftL = ['雷达', '护盾', '电源', '照明'], rightL = ['降落', '起落架', '能源', '自助'];
      for (let i = 0; i < 4; i++) {
        const yy = areaY + 10 + i * (bh + gap), hotL = i === 0;
        for (const side of [0, 1]) {
          const bx = side === 0 ? sideX : W - sideX - bw;
          bevelBox(bx, yy, bw, bh, Math.min(14, bh * 0.20), argb(mixColor(pal.panel2, pal.hot, hotL ? 0.28 : 0.10), 0.94), argb(hotL ? lighten(pal.hot, 0.2) : pal.line2, hotL ? 0.98 : 0.72), hotL ? 2.4 : 1.4);
          fitTxt(T(side === 0 ? leftL[i] : rightL[i]), bx + bw / 2, yy + bh * 0.58, Math.min(24, bh * 0.36), 12, argb(hotL ? lighten(pal.cream, 0.15) : pal.cream, hotL ? 0.98 : 0.86), 'center', true, false, bw - 16);
        }
        if (i === 0) {
          const pulse = 0.5 + 0.5 * fxWave(t, 1100, 0.8);
          circle(sideX + bw - 24, yy + 24, 11 + pulse * 7, null, argb(pal.hot, 0.5 * (1 - pulse)), 2.6);
        }
      }
      const tw = Math.min(560, W - 2 * (sideX + bw + 40));
      textCWebDummy: try { fitTxt(webText('长按左侧或右侧任意大按键','Hold a side control'), cx, areaY + areaH * 0.35, Math.min(27, W * 0.035), 16, argb(lighten(pal.mint, 0.12), 0.97), 'center', true, false, tw); fitTxt(webText('→ 打开全屏「自定义大按键」面板','Open the customizer'), cx, areaY + areaH * 0.51, Math.min(22, W * 0.029), 14, argb(pal.cream, 0.90), 'center', true, false, tw); fitTxt(webText('按住约 0.4 秒触发，不要点按','Hold to edit'), cx, areaY + areaH * 0.64, 15, 10, argb(pal.dim, 0.92), 'center', false, false, tw); } catch (_) {}
    }
    fitTxt(body, cx, bodyY, 16, 11, argb(pal.cream, 0.82), 'center', false, false, W - 80);
  }
  // 步骤圆点
  for (let i = 0; i < TUT_STEPS.length; i++) circle(cx - 24 + i * 16, H - 66, i === step ? 5 : 3.5, i === step ? argb(pal.mint, 0.98) : argb(pal.line2, 0.9));
  // 操作提示：单击任意位置继续；左下角长按跳过
  txt(step === TUT_STEPS.length - 1 ? webText('单击屏幕任意位置开始使用','Tap anywhere to start') : webText('单击屏幕任意位置继续','Tap anywhere to continue'), cx, H - 34, 15, argb(pal.mint, 0.92), 'center', true, false);
  const hint = webText('长按屏幕跳过教程','Hold to skip');
  const pressing = S.down && S.down.tut && guide.pressAt;
  const prog = pressing ? clamp01((Date.now() - guide.pressAt) / 800) : 0;
  txt(hint, 24, H - 22, 13, argb(pal.dim, 0.92), 'left', true, false);
  line(24, H - 13, 24 + 118, H - 13, argb(pal.line2, 0.5), 2);
  if (prog > 0.002) line(24, H - 13, 24 + 118 * prog, H - 13, argb(pal.mint, 0.95), 2.4);
  ctx.restore();
}
function drawScene(now) {
  drawSceneCore(now);
  const guide = tutStateWeb();
  if (guide.done || guide.failed) return;
  ctx.save();
  try { drawTutorialWeb(now); }
  catch (e) {
    guide.active = false; guide.failed = true;
    onPointerCancel();
    console.error('[StarBox guide]', e);
    // Disable only the broken layer for this visit. Leave the saved completion flag untouched.
    notifyEssential(webText('引导暂不可用，重新打开可再试','Guide unavailable. Reopen to retry.'), true);
    drawSceneCore(now);
  } finally { ctx.restore(); }
}

// ------------------------------------------------------------------ interactions
function vxy(ev) { return { x: (ev.clientX - (S.cvL || 0) - S.tx) / S.scale, y: (ev.clientY - (S.cvT || 0) - S.ty) / S.scale }; }
let _keyAudioCtx = null, _keyMaster = null, _keySources = [], _keyCustomSource = null;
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
      // 常驻主增益：每次按键只创建一个 BufferSource，不重复搭 gain 链路。
      try { _keyMaster = _keyAudioCtx.createGain(); _keyMaster.gain.value = 1; _keyMaster.connect(_keyAudioCtx.destination); } catch (_) { _keyMaster = null; }
      ensureKeyPresetBuffers(_keyAudioCtx);
    }
    if (_keyAudioCtx.state === 'suspended') { try { _keyAudioCtx.resume(); } catch (_) {} }
    return _keyAudioCtx;
  } catch (_) { return null; }
}
// 17.0.6 改版：多声道/重叠——每个按键音都是独立 voice，不再 stop 旧音；同时最多 16 个 voice。
function trackKeyVoice(src) {
  if (!src) return;
  _keySources.push(src);
  const end = () => {
    const i = _keySources.indexOf(src);
    if (i >= 0) _keySources.splice(i, 1);
    if (_keyCustomSource === src) _keyCustomSource = null;
  };
  try { src.onended = end; } catch (_) {}
  while (_keySources.length > 16) {
    const old = _keySources.shift();
    try { old.stop(); } catch (_) {}
  }
}
function stopActiveKeySounds() {
  for (const n of _keySources) { try { n.stop(); } catch (_) {} }
  _keySources = [];
  if (_keyCustomSource) { try { _keyCustomSource.stop(); } catch (_) {} _keyCustomSource = null; }
}
// 与旧 WebAudio oscillator 相同的音色参数，提前合成为 PCM 缓冲
function buildKeyPresetBuffer(ac, kind) {
  const sr = ac.sampleRate;
  const dur = kind === 1 ? 0.060 : kind === 2 ? 0.100 : kind === 3 ? 0.070 : kind === 4 ? 0.290 :
    kind === 6 ? 0.085 : kind === 7 ? 0.060 : kind === 8 ? 0.090 : 0.380;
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
  else if (kind === 4) { add('sine', 880, 880, 0.28, 0.42); add('sine', 1109, 1109, 0.28, 0.34); add('sine', 1319, 1319, 0.28, 0.34); }
  else if (kind === 6) { add('sine', 2600, 2200, 0.080, 0.72); add('sine', 3900, 3300, 0.055, 0.28); }
  else if (kind === 7) { add('triangle', 560, 380, 0.055, 0.9); add('sine', 280, 280, 0.045, 0.35); }
  else if (kind === 8) { add('square', 660, 940, 0.050, 0.32); add('sine', 1320, 1560, 0.085, 0.62); }
  else if (kind === 9) { add('sine', 1320, 1320, 0.36, 0.36); add('sine', 1760, 1760, 0.30, 0.26); add('sine', 2640, 2640, 0.22, 0.18); }
  return buf;
}
function ensureKeyPresetBuffers(ac) {
  if (!ac) return;
  if (_keyPresetRate === ac.sampleRate && _keyPresetBuffers[1]) return;
  _keyPresetRate = ac.sampleRate;
  _keyPresetBuffers = {};
  for (const p of KEY_TONE_PRESETS) { try { _keyPresetBuffers[p.id] = buildKeyPresetBuffer(ac, p.id); } catch (_) {} }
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
    baseFetch('/api/key-sound', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body), cache: 'no-store' }).catch(() => {});
  } catch (_) {}
}
function playCustomKeySound(vol) {
  const ac = warmKeyAudio(); if (!ac || !_keyCustomBuffer) return false;
  try {
    if (ac.state === 'suspended') { try { ac.resume(); } catch (_) {} }
    const src = ac.createBufferSource(), g = ac.createGain();
    src.buffer = _keyCustomBuffer;
    g.gain.value = clamp(vol, 0, 1) * 0.9;
    src.connect(g); g.connect(_keyMaster || ac.destination);
    src.start(0, _keyCustomStart || 0); // 跳过音频开头自带的静音段；与新音效重叠播放
    _keyCustomSource = src; trackKeyVoice(src);
    return true;
  } catch (_) { return false; }
}
function playKeyTone(kind) {
  try {
    const vol = clamp((S.fb.volume === undefined ? 80 : S.fb.volume) / 100, 0, 1);
    kind = kind | 0;
    if (kind <= 0 || vol <= 0) return;
    const source = S.fb.source || 'device';
    // 移动端可选由星桥电脑播放；电脑端始终本机播放
    if (!DESKTOP && source === 'pc') { sendComputerKeySound(kind, vol * 100, kind === 5 && !_keyCustomSynced); return; }
    // 默认走本机 WebAudio 预合成（不走网络转发）；即使旧存档 source 为空也按本机播放。
    if (!DESKTOP && source !== 'device' && source !== 'pc') { /* fall through to local */ }
    if (kind === 5) { playCustomKeySound(vol); return; }
    const ac = warmKeyAudio();
    if (!ac) return;
    ensureKeyPresetBuffers(ac);
    const buf = _keyPresetBuffers[kind | 0];
    if (!buf) return;
    if (ac.state === 'suspended') { try { ac.resume(); } catch (_) {} }
    const src = ac.createBufferSource(), g = ac.createGain();
    src.buffer = buf;
    g.gain.value = 0.016 + 0.44 * vol;
    src.connect(g); g.connect(_keyMaster || ac.destination);
    src.start(0); // 点击后立刻播放；多个按键音可重叠，不再停掉旧音
    trackKeyVoice(src);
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
  // Size and scroll are native CSS so virtual keyboards never scale down fields.
  const modal=$('linkModal');
  if (modal && !modal.hidden) modal.style.setProperty('--visual-h', (window.visualViewport?.height || innerHeight)+'px');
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
    else if (S.connected && ls === 'offline') { text = T('星桥已连接 · 游戏离线'); cls = 'warn'; }
    else if (S.status === 'connecting' || S.es) { text = T('正在连接…'); cls = 'warn'; }
    else if (S.linkLost || S.status === 'offline') { text = T('无法连接星桥'); cls = 'err'; }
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
  stopPairing(); diagnosisRun++;
  $('linkModal').hidden=true;
  $('inToken').value='';
  clearInterval(S._linkTimer); S._linkTimer=0;
}
function syncPairInput() {
  let matches=false;
  try { matches=!!S.token && bridge.origin($('inHost').value)===getBase(); } catch {}
  $('linkOk').textContent=matches?(S.connected?webText('返回面板','Back to panel'):webText('重新连接','Reconnect')):webText('申请配对','Request pairing');
  $('linkForget').hidden=!matches;
  $('linkPreview').hidden=!!S.connected||S.preview;
  $('inName').parentElement.hidden=matches;
  $('inToken').parentElement.hidden=matches;
  $('linkDesc').textContent=matches?
    (S.remember?webText('电脑已记住这台设备。可在电脑星桥按设备撤销授权。','This device is remembered. Revoke devices in StarBridge.'):
    webText('仅此会话生效。关闭窗口后，下次需要重新配对。','Access applies to this visit. Pair again next time.')):
    webText('输入电脑星桥显示的地址并申请配对，在电脑上选择同意。游戏口令只在电脑填写。','Enter the address shown in StarBridge. Request pairing, then approve on the PC. Enter the game passphrase on the PC only.');
  $('linkReport').hidden=true;$('linkExport').hidden=true;
  $('linkHint').textContent='';
  $('linkVersion').textContent='StarBox '+VERSION;
  diagnosticReport=null; diagnosisRun++;
  setLinkFeedback(matches?null:webText('尚未授权，游戏操作已锁定','Not authorized. Controls are locked.'),'warn');
}
function openLinkModal(diagnose=false) {
  if (S.ringOpen) closeRing(false);
  cancelAllPressesWeb(); stopPairing(); fleet?.release();
  $('inHost').value=getBase();
  $('linkForget')._confirmUntil=0;
  $('inToken').value='';$('inToken').type='password';
  document.querySelector('#linkModal .link-eye')?.classList.remove('on');
  $('inName').value=DESKTOP?'StarBox · Windows':HARMONY?'StarBox · HarmonyOS':
    /Android|Mobile|iPhone|iPad/i.test(navigator.userAgent)?webText('我的手机','My phone'):webText('网页面板','Web panel');
  for (const [id,zh,en] of [
    ['linkTitle','游戏连接','Game link'],['linkCancel','关闭','Close'],['linkPreview','离线预览','Preview'],
    ['linkDevices','设备管理','Devices'],['linkForget','撤销本机授权','Revoke access'],['linkDiagnose','连接诊断','Diagnostics'],
    ['linkExport','保存脱敏报告','Save redacted report'],['linkTutorial','重看引导','Replay guide']
  ]) $(id).textContent=webText(zh,en);
  for (const [id,zh,en] of [['inHost','星桥地址','Bridge address'],['inName','设备名称','Device name'],['inToken','配对码','Pairing code']]) {
    const row=$(id).parentElement;
    row.querySelector('.lf-cn').textContent=webText(zh,en);
    row.querySelector('.lf-en').hidden=langCode!=='zh';
  }
  $('inToken').placeholder=webText('可选，6 位数字','Optional, 6 digits');
  $('inHost').placeholder=webText('如 192.168.1.20:8787','e.g. 192.168.1.20:8787');
  applyLinkTheme(true);
  $('linkModal').hidden=false;
  $('linkModal').querySelector('.link-panel-inner').scrollTop=0;
  syncPairInput();
  clearInterval(S._linkTimer);
  S._linkTimer=setInterval(refreshLinkModalStatus,750);
  if (diagnose) diagnoseLink();
  else $('linkCancel').focus({preventScroll:true});
}
function bindLinkPanel() {
  $('inHost').addEventListener('input',syncPairInput);
  $('linkDiagnose').onclick=diagnoseLink;
  const manage=$('linkDevices');
  if (DESKTOP && typeof window.StarBoxDesktop?.manageDevices==='function') {
    manage.hidden=false;
    manage.onclick=()=>{try{window.StarBoxDesktop.manageDevices();}catch{setLinkFeedback(webText('请在电脑星桥管理设备','Open Devices on the PC'),'warn');}};
  }
  $('linkExport').onclick=exportDiagnostics;
  $('linkOk').onclick=async()=>{
    if(pairing)return;
    try{ await saveLink($('inHost').value,$('inToken').value,$('inName').value); }
    catch(e){ if(e.message!=='cancelled')setLinkFeedback(pairError(e),'err'); }
  };
  $('linkForget').onclick=()=>{
    const button=$('linkForget');
    if (Date.now()>(button._confirmUntil||0)) {
      button._confirmUntil=Date.now()+4000;
      button.textContent=webText('确认撤销','Confirm revocation');
      setTimeout(()=>{button._confirmUntil=0;button.textContent=webText('撤销本机授权','Revoke access');},4000);
      return;
    }
    const token=S.token,base=getBase();
    button._confirmUntil=0;
    forgetAuthorization(false);openLinkModal();
    bridge.json(base,'/api/pair/logout',token,{method:'POST'}).then(()=>{
      if(!S.token)setLinkFeedback(webText('本机授权已撤销','Access revoked.'),'live');
    }).catch(()=>{
      if(!S.token)setLinkFeedback(webText('已清除本机记录，请在电脑设备管理中确认撤销','Local record cleared. Verify revocation on the PC.'),'warn');
    });
  };
  $('linkPreview').onclick=()=>{closeLinkModal(); fleet?.go(0); enterPreview();};
  $('linkTutorial').onclick=()=>{
    closeLinkModal(); fleet?.go(0);
    cancelAllPressesWeb();
    for (const k of Object.keys(S.overlays)) S.overlays[k]=false;
    Object.assign(tutStateWeb(),{step:0,done:false,failed:false,active:true,at:Date.now(),pressAt:0});
  };
  for (const id of ['inHost','inName','inToken']) {
    $(id).addEventListener('keydown',e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();$('linkOk').click();}});
  }
}


// ---- 自定义衍生便利键（仅走官方 TriggerGameAction，不做键盘模拟）
function pickSeatExitWeb() {
  const arr = ['v_exit_seat', 'v_leave_seat'];
  if (S.actions && S.actions.size) { for (const a of arr) if (S.actions.has(a)) return a; return ''; }
  return arr[0];
}
function pickEngineOffWeb() {
  if (!S.actions || !S.actions.size) return 'v_power_set_off';
  if (S.actions.has('v_power_set_off')) return 'v_power_set_off';
  if (S.actions.has('v_power_set_thrusters_off')) return 'v_power_set_thrusters_off';
  return '';
}
function enterPreview() {
  S.fx.disembarkGen = (S.fx.disembarkGen || 0) + 1;
  if (S.ringOpen) closeRing(false);
  closeAiModal();
  // 预览模式保留本机尚未同步的设置；否则从电脑星桥当前状态复制一份作为起点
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
function exitPreview(silent) {
  if (!S.preview) return;
  S.fx.disembarkGen = (S.fx.disembarkGen || 0) + 1;
  if (S.ringOpen) closeRing(false);
  closeAiModal();
  S.preview = false; S.previewMode = 'ship'; S.overlays.theme = S.overlays.lang = S.overlays.notifSettings = S.overlays.cust = false;
  S.notifExpand = false; S.emoteDrag = null; S.custDrag = null;
  S.alert.target = 0; S.alert.prevLvl = 0; S.alert.prevFrom = 0; S.alert.alpha = 0; S.alert.prevAlpha = 0;
  S.recovery.prev = 0; S.recovery.until = 0;
  S.mode = 'ship'; S.modeCand = null; applyCurrentTheme(false); saveStore();
  if (S.voice && S.voice.localPending) refreshVoiceState(true);
  else if (!silent) notify(T('已退出预览模式'), true);
}
function togglePreviewMode() {
  S.fx.disembarkGen = (S.fx.disembarkGen || 0) + 1;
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
  cancelCustPending();
  // 17.0.6-Alpha1261227_7-r11：首次打开自定义菜单时提示宏风险，确认后不再显示
  // 17.0.6-Alpha1261227_7-r12：仅在打开「载具模式」自定义菜单时提示（玩家模式不提示）
  S.custWarn = false;   // r19：严格禁止宏并移除宏风险提示
  S.fx.custAt = Date.now();
  S.overlays.cust = true; S.custMode = mode || effectiveMode(); S.custTab = 0; S.custScroll = 0; S.custDrag = null; S.custHover = null;
  S.overlays.theme = S.overlays.lang = S.overlays.notifSettings = false; haptic(28);
}
function closeCustomizer() { S.comboDelPend=null; cancelCustPending(); S.hits = []; S.fx.returnAt = Date.now(); S.fx.returnCust = true; S.overlays.cust = false; S.custWarn = false; S.macroHold = null; S.custDrag = null; S.custHover = null; if (S.mineralPad) S.mineralPad.open = false; closeMacroPageWeb(); saveStore(); }
function fireAction(id, holdMs) {
  if (!id) return;
  if (id === '__ledger') {
    let side = 1;
    try { const h = ledgerKeyHitWeb(); if (h && ((h.l + h.r) / 2) < S.W / 2) side = -1; } catch (_) {}
    toggleLedgerWeb(side); return;
  }
  if (id === '__mineral_calc') {
    // 17.0.6-Alpha1261227_7-r10：再次点击矿物计算键即退出；面板贴在按键所在一侧
    let side = 1;
    try { const h = mineralKeyHitWeb(); if (h && ((h.l + h.r) / 2) < S.W / 2) side = -1; } catch (_) {}
    toggleMineralPadWeb(side); return;
  }
  if (dangerActionWeb(id)) return;
  if (S.preview) { notify(T('{0} · 预览模式（未发送到游戏）', T(actionCN(id))), true); return; }
  if (id.startsWith('__macro:') || id === '__disembark' || id === '__takeoff_prep') return;
  if (id === '__cruise_toggle') {
    if (!S.snap?.hasCruise) { notifyEssential(webText('巡航状态未知，未发出','Cruise state unknown · Not sent'),true); return; }
    id = S.snap.cruise ? 'v_ifcs_throttle_set_normal' : 'v_ifcs_throttle_set_sticky';
  }
  if (id==='__mining'||id==='__salvage')id=industryAction(id);
  if (id==='__turret')return pickTurret();
  if (id==='__settings')id='v_master_mode_cycle';
  if (S.seatHold && /^v_power_/.test(id)) S.seatHold.userAt = Date.now();
  (S.fx.clickFlash ||= {})[id] = Date.now();
  sendAction(resolveGroundActionWeb(id),holdMs || 0);
  haptic(18);
}
// Each dangerous sub-key owns its timer. The game's hold duration is independent.
function clearDangerWeb() {
  const hp = S.holdPress;
  if (hp) clearTimeout(hp.timer);
  S.holdPress = null;
}
function stillOverKeyWeb(d, idx) {
  if (!d || d !== S.down || d.context !== activeContextWeb() || document.hidden || !ownerValid(d,d.x,d.y)) return false;
  const h = hitAt(d.x,d.y);
  return idx === undefined ? !h.combo : h.combo?.idx === idx && h.combo.macroId === d.hit.combo?.macroId;
}
function armDangerWeb(id,idx) {
  const owner = S.down;
  clearDangerWeb();
  if (!owner || !dangerActionWeb(id) || S.preview || !isAvail(id)) return;
  const hp = S.holdPress = {id,idx,at:performance.now(),active:true,fired:false,slotKey:owner.hit.key};
  haptic(18);
  const check = () => {
    if (S.holdPress !== hp || hp.fired) return;
    if (!stillOverKeyWeb(owner, idx) || !isAvail(id) || !S.token || !S.controlToken || !hullFreshWeb(S.snap)) { clearDangerWeb(); return; }
    const h = hitAt(owner.x,owner.y);
    if ((idx===undefined ? motionOwner(h) : h.combo.keyId) !== id) { clearDangerWeb(); return; }
    const elapsed = performance.now() - hp.at;
    if (elapsed < DANGER_HOLD_MS) { hp.timer = setTimeout(check,Math.ceil(DANGER_HOLD_MS - elapsed)); return; }
    hp.fired=true; S.holdFired = true;
    if (S.comboSwipe) S.comboSwipe.fired[idx] = true;
    sendAction(id,0,elapsed); haptic(30);
  };
  hp.timer=setTimeout(check,DANGER_HOLD_MS);
}
function comboStepWeb(d, idx, keyId, commit) {
  const swipe = S.comboSwipe;
  if (!swipe || swipe.fired[idx] || !d || d.context !== activeContextWeb()) return;
  if (dangerActionWeb(keyId)) {
    if (!commit && !S.preview) armDangerWeb(keyId,idx);
    return;
  }
  if (commit) { swipe.fired[idx] = true; fireComboKeyWeb(keyId); }
}
function comboMoveWeb(d,p) {
  const swipe = S.comboSwipe;
  if (!swipe || d.context !== activeContextWeb()) { onPointerCancel(); return; }
  const cells = S.comboCells?.[swipe.slotKey] || [];
  const h = hitAt(p.x,p.y);
  const c = h?.key===swipe.slotKey && h.combo?.macroId===swipe.macroId ? cells[h.combo.idx] : null;
  if (!c) { clearDangerWeb(); clearTimeout(S.lpTimer); S.comboPress=null; swipe.inside=false; return; }
  if (!stillOverKeyWeb(d,c.idx)) { onPointerCancel(); return; }
  if (swipe.inside && c.idx === swipe.last) return;
  clearDangerWeb(); clearTimeout(S.lpTimer);
  if (c.idx !== swipe.last) {
    // The initial ordinary key waits for tap or swipe, so a long press to edit sends nothing.
    d.moved = true;
    const dir = Math.sign(c.idx-swipe.last);
    for (let idx=swipe.last; idx!==c.idx; idx+=dir) {
      if (cells[idx]) comboStepWeb(d,idx,cells[idx].keyId,true);
    }
  }
  S.comboPress={slotKey:swipe.slotKey,idx:c.idx}; swipe.last=c.idx; swipe.inside=true;
  comboStepWeb(d,c.idx,c.keyId,!dangerActionWeb(c.keyId));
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
const CUST_LP_MS_WEB = 1000;
function cancelCustPending() {
  if (S.custPendingTimer) { clearTimeout(S.custPendingTimer); S.custPendingTimer = 0; }
  S.custPending = null;
}
function custBeginTileDrag(id, pos, vx, vy, delMode, delId) {
  S.custDrag = { kind: 'tile', id: id, pos: pos, from: -1, x: vx, y: vy, hoverKey: null };
  if (delMode) { S.custDrag.delMode = true; S.custDrag.delId = delId || id; }
  if (S.down) S.down.scroll = null;   // r19：长按进入拖拽后禁止列表滚动抢占，避免组合键闪回
  cancelCustPending(); S.pressed = null;
}
function comboReferencesWeb(id) {
  const slots=[];
  S.slotsShip.forEach((page,p)=>page.forEach((x,i)=>{
    if (x===id) slots.push(webText('飞船','Ship')+' '+(p+1)+' / '+(i<4?webText('左','L'):webText('右','R'))+(i%4+1));
  }));
  S.slotsPlayer.forEach((x,i)=>{if (x===id)slots.push(webText('角色栏','Player')+' '+(i+1));});
  return slots;
}
function comboItemWeb(id) {
  if (!id) return null;
  if (String(id).startsWith('__macro:')) return macroByIdWeb(id);
  if (id === '__disembark' || id === '__takeoff_prep') return { id, name: comboDisplayNameWeb(comboKeysWeb(id)), keys: comboKeysWeb(id) };
  return null;
}
/** 17.0.6：真正删除组合键（自定义宏 + 默认便捷离船/起飞准备都可删）。 */
function performDeleteComboWeb(id) {
  if (!id || document.hidden) return false;
  const isCust = String(id).startsWith('__macro:');
  const isDef = id === '__disembark' || id === '__takeoff_prep';
  if (!isCust && !isDef) return false;
  if (isCust && !macroByIdWeb(id)) return false;
  const remove = val => val === id ? '' : val;
  const deletedCombos = isDef ? Array.from(new Set([...(S.deletedCombos || []), id])) : (S.deletedCombos || []);
  const change = {
    macros: isCust ? S.macros.filter(m => m.id !== id) : S.macros,
    slotsShip: S.slotsShip.map(pg => pg.map(remove)),
    slotsPlayer: S.slotsPlayer.map(remove),
    deletedCombos
  };
  if (!saveStore(change)) return false;
  Object.assign(S, change);
  if (S.comboDelPend && S.comboDelPend.id === id) S.comboDelPend = null;
  return true;
}
/** 17.0.6-r8：删除组合键不再弹确认面板。这里服务于「把组合键拖到自定义组合键入口」手势：
 *  松开后不直接删，而是进入待删除态——左上角「自定义组合键」入口变红显示「删除」，点击该入口才会删除。 */
function requestDeleteComboWeb(id) {
  const item = comboItemWeb(id);
  if (!S.overlays.cust || !item) return;
  onPointerCancel();
  S.hits = [];
  const pos = String(id).startsWith('__macro:') ? -1 : S.catalogOrder.indexOf(id);
  S.comboDelPend = { id, pos };
  S.custScroll = 0; // 保证左上角红色「删除」入口可见
  try { haptic(22); } catch (_) {}
}
function applyCustDrop() {
  // 与 Android swapCustTiles / swapCustTileWithSlot / swapCustSlots 完全一致的交换语义：
  // 菜单格位置固定（catalogOrder[i] 为该格当前动作），直接交换两个格、换入槽位、或槽位之间互换。
  const d = S.custDrag; if (!d || !d.hoverKey) return;
  const mode = S.custMode;
  let targetSlot = null, targetId = null;
  const isMacroId = (x) => !!x && x.indexOf('__macro:') === 0;
  const isComboRef = (x) => isMacroId(x) || x === '__disembark' || x === '__takeoff_prep';
  // r21/r8：把任意组合键（自定义宏或默认便捷离船 / 起飞准备）拖到「自定义组合键」入口 = 进入待删除态（入口变红）。
  const _arrD = mode === 'ship' ? S.slotsShip[S.page] : S.slotsPlayer;
  const _dragMacro = d.kind === 'tile' ? (isComboRef(d.id) ? d.id : '') : (d.kind === 'slot' ? (_arrD[d.from] || '') : '');
  if (d.hoverKey === 'cust:tile:__macro_entry' && isComboRef(_dragMacro)) {
    // 17.0.6：删除态（长按 1s 后的幽灵按键待编辑态）下把组合键拖放到红色「删除」入口 = 立即删除；
    // 非删除态仍保持「先进入待删除态」的旧行为，避免误删。
    const delId = d.delMode ? (d.delId || _dragMacro) : '';
    if (delId) {
      S.custDrag = null;
      if (performDeleteComboWeb(delId)) {
        S.hits = [];
        try { notifyEssential(webText('组合键已删除', 'Combo deleted'), false); haptic(24); } catch (_) {}
      }
      return;
    }
    requestDeleteComboWeb(_dragMacro); return;
  }
  if (d.kind==='slot' && d.hoverKey==='cust:unbind' && _arrD[d.from]) {
    const old=_arrD[d.from]; _arrD[d.from]=''; promoteCatalogFrontWeb(old); saveStore(); haptic(14); return;
  }
  if (d.hoverKey.startsWith('cust:slot:')) targetSlot = parseInt(d.hoverKey.slice(10), 10);
  else if (d.hoverKey.startsWith('cust:tile:')) targetId = d.hoverKey.slice(10);
  const arr = mode === 'ship' ? S.slotsShip[S.page] : S.slotsPlayer;
  const posOf = (id) => S.catalogOrder.indexOf(id);
  let changed = false;
  if (d.kind === 'tile' && isMacroId(d.id)) {
    // 宏快捷键并非目录格位：只能拖入槽位（替换该槽位旧动作，旧动作回到菜单）
    if (targetSlot != null && !arr.includes(d.id)) { promoteCatalogFrontWeb(arr[targetSlot]); arr[targetSlot] = d.id; saveStore(); haptic(14); }
    return;
  }
  if (d.kind === 'tile') {
    const pos = (d.pos !== undefined && d.pos >= 0) ? d.pos : posOf(d.id);
    if (targetId != null) {
      // tile ↔ tile：两个菜单格互换（同分类页签内）
      const b = posOf(targetId);
      if (pos >= 0 && b >= 0 && pos !== b) { const t = S.catalogOrder[pos]; S.catalogOrder[pos] = S.catalogOrder[b]; S.catalogOrder[b] = t; changed = true; }
    } else if (targetSlot != null) {
      // tile → slot：槽位获得该动作；被替换的槽位动作回到该菜单格旧位置
      const tileId = S.catalogOrder[pos], slotId = arr[targetSlot] || '';
      if (pos >= 0 && tileId && tileId === d.id && !custSlotUsedWeb(mode, tileId) && tileId !== slotId) {
        arr[targetSlot] = tileId;
        // r23：被替换下场的侧边按键回到自己分类页首部，不再落到页尾
        promoteCatalogFrontWeb(slotId);
        changed = true;
      }
    }
  } else if (d.kind === 'slot') {
    const src = d.from;
    if (targetId != null && isMacroId(targetId)) {
      // slot → 宏快捷键瓦片：该槽位直接改指宏快捷键
      if (src >= 0 && !arr.includes(targetId)) { promoteCatalogFrontWeb(arr[src]); arr[src] = targetId; changed = true; }
    } else if (targetId != null) {
      // slot → tile：菜单格获得该槽位动作，原槽位动作回到该格旧位置
      const pos = posOf(targetId), slotId = arr[src] || '';
      if (pos >= 0 && targetId && targetId !== slotId) {
        arr[src] = targetId;
        // r23：旧槽位按键回到自己分类页首部
        promoteCatalogFrontWeb(slotId);
        changed = true;
      }
    } else if (targetSlot != null && targetSlot !== src) {
      const a = arr[src] || '', b = arr[targetSlot] || '';
      if (a !== b) { arr[src] = b; arr[targetSlot] = a; changed = true; }
    }
  }
  if (changed) { saveStore(); haptic(14); }
}
/** R8：待删除态下，只有左上角「自定义组合键」入口（此时显示为红色「删除」）算有效命中；
 *  点击它才执行删除，点其它任何位置（包括组合键本键）都取消待删除态。 */
function comboDelPendingHitWeb(hit) {
  const p = S.comboDelPend;
  if (!p || !hit) return false;
  return hit.key === 'cust:tile:__macro_entry';
}
function handleCustDown(hit, vx, vy, touch) {
  if (S.mineralPad && S.mineralPad.open) return false;
  if (S.macroPage && S.macroPage.open) return false;
  if (!hit) return false;
  // 待删除态下只有左上角红色「删除」入口生效；点其它按键即取消待处理。
  const pendHit = comboDelPendingHitWeb(hit);
  if (S.comboDelPend && !pendHit) S.comboDelPend = null;
  if (pendHit && S.comboDelPend) {
    // 点击左上角红色「删除」入口即删除待删组合键；进入待删除态后拖动则改为拖动（见 onPointerMove）。
    const id = S.comboDelPend.id;
    S.comboDelPend = null;
    if (performDeleteComboWeb(id)) { S.hits = []; notifyEssential(webText('组合键已删除','Combo deleted'), false); haptic(24); }
    return true;
  }
  if (hit.key.startsWith('cust:tile:')) {
    const id = hit.key.slice(10);
    if (id === '__macro_entry') { S.pressed = hit.key; S.hold = hit; S.pressedAt = Date.now(); S.fx.press[hit.key] = S.pressedAt; return true; }   // 入口瓦片：不参与拖拽互换，但保留普通点击（否则松开时 S.pressed 为空，永远打不开自定义快捷键页面）
    if (id.indexOf('__macro:') === 0 || id === '__disembark' || id === '__takeoff_prep') {
      // R8：所有组合键（含默认「便捷离船/起飞准备」）——长按本键进入待删除态：只有左上角「自定义组合键」入口变红显示「删除」，
      // 点击该入口才删除；组合键本键保持原样。按住后拖动仍可把组合键放进槽位。
      cancelCustPending();
      const cpos = id.indexOf('__macro:') === 0 ? -1 : ((hit.tilePos !== undefined && hit.tilePos >= 0) ? hit.tilePos : S.catalogOrder.indexOf(id));
      S.custPending = { id: id, pos: cpos, x: vx, y: vy, ox: vx, oy: vy, combo: true };
      S.pressed = null;
      S.custPendingTimer = setTimeout(() => {
        S.custPendingTimer = 0;
        const cp = S.custPending;
        if (cp && cp.id === id) {
          S.custPending = null; S.comboDelPend = { id, pos: cpos }; S.custScroll = 0; S.pressed = null;
          try { haptic(22); } catch (_) {}
        }
      }, CUST_LP_MS_WEB);
      return true;
    }
    const pos = (hit.tilePos !== undefined && hit.tilePos >= 0) ? hit.tilePos : S.catalogOrder.indexOf(id);
    // 17.0.6-Alpha1261230_8 T10b：鼠标与触屏统一 —— 按住按键 1s 后立刻暗下并出现「幽灵按键」（进入编辑态），
    // 此时再拖动才移动；1s 内松开 = 普通点击不进入编辑；未满 1s 就明显滑动则取消（触屏转为列表滚动）。
    cancelCustPending();
    S.custPending = { id: id, pos: pos, x: vx, y: vy, ox: vx, oy: vy };
    S.pressed = null;
    S.custPendingTimer = setTimeout(() => {
      S.custPendingTimer = 0;
      const cp = S.custPending;
      if (cp && cp.id === id) { try { haptic(22); } catch (_) {} custBeginTileDrag(id, pos, cp.x, cp.y); }
    }, CUST_LP_MS_WEB);
    return true;
  }
  if (hit.key.startsWith('cust:slot:')) {
    const id = S.custMode === 'ship' ? S.slotsShip[S.page][hit.slotIdx] : S.slotsPlayer[hit.slotIdx];
    if (!id) return true;                  // 空槽位不作为拖拽源
    if (id.indexOf('__macro:') === 0 || id === '__disembark' || id === '__takeoff_prep') {
      // R8：槽位上的组合键（默认/自定义）长按本键 → 左上角「自定义组合键」入口变红显示「删除」（本键不变红）；
      // 按住移动超过阈值仍是拖拽换位（见 onPointerMove 的 custPending 分支），两种手势都保留。
      cancelCustPending();
      S.custPending = { id: id, pos: -1, from: hit.slotIdx, slot: true, combo: true, x: vx, y: vy, ox: vx, oy: vy };
      S.pressed = null;
      S.custPendingTimer = setTimeout(() => {
        S.custPendingTimer = 0;
        const cp = S.custPending;
        if (cp && cp.id === id && cp.slot) {
          S.custPending = null; S.comboDelPend = { id, pos: -1, from: cp.from }; S.custScroll = 0;
          try { haptic(22); } catch (_) {}
        }
      }, CUST_LP_MS_WEB);
      return true;
    }
    // T10b：普通槽位键同样 1s 进入编辑态（幽灵按键 + 暗下），再拖动才移动；1s 内松开为普通点击。
    cancelCustPending();
    S.custPending = { id: id, pos: -1, from: hit.slotIdx, slot: true, x: vx, y: vy, ox: vx, oy: vy };
    S.pressed = null;
    S.custPendingTimer = setTimeout(() => {
      S.custPendingTimer = 0;
      const cp = S.custPending;
      if (cp && cp.id === id && cp.slot) {
        try { haptic(22); } catch (_) {}
        S.custPending = null;
        S.custDrag = { kind: 'slot', id: id, pos: -1, from: cp.from, x: cp.x, y: cp.y, hoverKey: null };
        if (S.down) S.down.scroll = null;
      }
    }, CUST_LP_MS_WEB);
    return true;
  }
  return false;
}
function fireRing(key) {
  orbFeedback(key,Date.now());
  if(key.startsWith('__ring:voicepage:')){
    S.ringPage=Math.max(0,Number(key.slice(17))||0);return;
  }
  const v = S.voice, st = v.settings;
  // 17.0.6-r7：左下「返回」大键返回上一级（音色→主环、播报参数→音色；其余→主环）。
  if (key === '__ring:back') { ringGo(S.ringView === 'tune' ? 'voice' : 'root'); return; }
  // 17.0.6-Alpha1261230_8 T09i：分页键「返回」——二级菜单第一页的上一页键变体，点击回主环。
  if (key === '__ring:pageback') { ringGo('root'); return; }
  if (key === '__ring:noop') return;
  if (key === '__ring:go:voice' || key === '__ring:go:alerts' || key === '__ring:go:volume' || key === '__ring:go:preset' || key === '__ring:go:tune' || key === '__ring:go:status' || key === '__ring:go:hf') {
    ringGo(key === '__ring:go:tune' ? 'tune' : (key === '__ring:go:hf' ? 'hf' : key.slice(10))); return;
  }
  if (key === '__ring:master') {
    const nextMute = !st.mute;
    voiceApplySettings({ mute: nextMute }, { silent: false });
    return;
  }
  if (key === '__ring:test') { voiceTestSpeak(); return; }
  if (key === '__ring:report') { voiceStatusReport(); return; }
  if (key === '__ring:lang') {
    const next = st.language === 'en' ? 'zh' : 'en';
    voiceApplySettings({ language: next }, { silent: false });
    return;
  }
  if (key === '__ring:autoland') { voiceAutoland(); return; }
  if (key === '__ring:ai') { closeRing(false); openAiModal(); return; }
  if (key === '__ring:restart') { voiceRestartEngine(); return; }
  if (key === '__ring:alertpage:') return;
  if (key.indexOf('__ring:alertpage:') === 0) {
    const n = parseInt(key.slice(17), 10) || 0;
    const meta = st.alerts_meta || [];
    const pages = Math.max(1, Math.ceil((meta.length||VOICE_ALERTS_DEFAULT.length) / 7));
    S.ringPage = clamp(n, 0, pages - 1); return;
  }
  if (key.indexOf('__ring:tunepage:') === 0) {
    const n = parseInt(key.slice(16), 10) || 0;
    const list = (st.tuning && st.tuning.length) ? st.tuning : voiceBuildTuning(st);
    const pages = Math.max(1, Math.ceil(list.length / 5));
    S.ringPage = clamp(n, 0, pages - 1); return;
  }
  if (key.indexOf('__ring:hfpage:') === 0) {
    // 17.0.6-Alpha1261227_7-r15：「__ring:hfpage:」长 14 个字符，此前 slice(15) 恒得空串→parseInt 0，导致永远跳回第 1 页
    const n = parseInt(key.slice(14), 10) || 0;
    const _hfLen = hfNormalizeList(st.hf_alerts).length || HF_ALERT_DEFAULT.length;
    const pages = Math.max(1, Math.ceil(_hfLen / HF_PER_PAGE));
    S.ringPage = clamp(n, 0, pages - 1); S.ringAt = Date.now(); return;
  }
  if (key.indexOf('__ring:cycle:') === 0) {
    // 任务6：整项点按 = 向下轮换频率（向下循环：10→300→180→60→10 等，保持可循环）。
    const restKey = key.slice('__ring:cycle:'.length);
    key = '__ring:tune:' + (restKey.indexOf('hf_') === 0 ? restKey : restKey.replace(/^tune:/, '')) + ':-1';
  }
  if (key.indexOf('__ring:ratestep:') === 0) {
    const d = parseInt(key.slice(16), 10) || 0;
    const cur = clamp(Math.round(Number(st.voice_rate) || 190), 110, 280);
    const nv = clamp(cur + d, 110, 280);
    if (nv !== cur) voiceApplySettings({ voice_rate: nv }, { silent: true });
    notifyEssential(T('语速') + ' · ' + nv + (nv === cur ? T(' · 已到边界') : ''), false);
    return;
  }
  if (key.indexOf('__ring:tune:info:hf_') === 0) { return; }
  if (key.indexOf('__ring:tune:info:') === 0) {const spec=st.tuning?.find(x=>x.key===key.slice(17));if(spec?.locked)notifyEssential(T('该项已锁定默认值，不可调整'),false);return; }
  if (key.indexOf('__ring:tune:hf_') === 0) {
    const rest = key.slice(12), ci = rest.lastIndexOf(':');
    if (ci <= 0) return;
    const code = rest.slice(3, ci), dir = parseInt(rest.slice(ci + 1), 10) || 0;
    if (!dir) return;
    // R8 对齐 Android VoiceState：HF_CHOICES={10,60,180,300}，+ 升档（10→60→180→300→10），
    // − 降档（10→300→180→60→10），到末尾循环。
    const ORDER = HF_ALERT_FREQ_CHOICES;
    const h = hfNormalizeList(st.hf_alerts).find(x => x.code === code);
    if (!h) return;
    const curFreq = h.freq;
    let i = ORDER.indexOf(curFreq); if (i < 0) i = 0;
    const ni = dir > 0 ? (i + 1) % ORDER.length : (i - 1 + ORDER.length) % ORDER.length;
    const nv = ORDER[ni];
    voiceApplySettings({ hf_alert_freqs: (() => { const p = {}; p[code] = nv; return p; })() }, { silent: true });
    notifyEssential(T(h.label) + ' · ' + T(hfFreqLabel(nv)), false);
    return;
  }
  if (key.indexOf('__ring:tune:') === 0) {
    const rest = key.slice(12), ci = rest.lastIndexOf(':');
    if (ci <= 0) return;
    const fk = rest.slice(0, ci), dir = parseInt(rest.slice(ci + 1), 10) || 0;
    if (!dir) return;
    if (fk === 'alert_frequency') {
      const ORDER = HF_ALERT_FREQ_CHOICES;
      const cur = ORDER.indexOf(parseInt(st.alert_frequency, 10)) >= 0 ? parseInt(st.alert_frequency, 10) : 15;
      const i = ORDER.indexOf(cur);
      const nv = ORDER[dir > 0 ? (i + 1) % ORDER.length : (i - 1 + ORDER.length) % ORDER.length];
      voiceApplySettings({ alert_frequency: nv }, { silent: true });
      notifyEssential(T('告警频率') + ' · ' + T(voiceFreqLabel(nv)), false);
      return;
    }
    // 语速/音量已改由环菜单左侧两条进度条直接控制，这里不再提供 +/- 调节。
    if (fk === 'voice_rate' || fk === 'volume') { notifyEssential(T('语速和音量请直接在左侧进度条上点击或拖动调节'), false); return; }
    notifyEssential(T('该项已锁定默认值，不可调整'), false);
    return;
  }
  if (key.indexOf('__ring:voice:') === 0) {
    const id = key.slice(13);
    const vo = (st.voices || VOICE_CATALOG_DEFAULT).find(x => x.id === id);
    if (!vo) return;
    if (vo.available === false || vo.available === null) { notify(T('离线语音包未安装') + ' · ' + vo.label + T(' · 可先用在线音色或系统离线'), false); return; }
    if (id === st.voice_id) { notifyEssential(T('当前已是') + ' · ' + vo.label, false); return; }
    voiceApplySettings({ voice_id: id,language:vo.lang==='en'?'en':'zh' }, { silent: false });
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
    voiceApplySettings({ volume: n }, { silent: true });
    notifyEssential(T('音量') + ' · ' + n + '%', true);
    return;
  }
  if (key.indexOf('__ring:volstep:') === 0) {
    const d = parseInt(key.slice(15), 10) || 0;
    const cur = clamp(Math.round(Number(st.volume) || 0), 0, 100);
    const n = clamp(cur + d, 0, 100);
    if (n !== cur) voiceApplySettings({ volume: n }, { silent: true });
    // 每次点击都立即给出当前点击对应的反馈，不等待星桥串行回包（避免快速连点被旧回包覆盖）
    notifyEssential(T('音量') + ' · ' + n + '%' + (n === cur ? T(' · 已到边界') : ''), true);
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
  // 只复制当前窗口的页面、主题和预览状态。新窗口自行恢复已记住的授权。
  const cfg = {
    page: S.page | 0, playerPage: S.playerPage | 0,
    mode: effectiveMode(), preview: !!S.preview, previewMode: S.previewMode || 'ship',
    themeKey: S.themeKey, followTheme: !!S.followTheme, playerThemeKey: S.playerThemeKey || '',
    themeCustomOn: !!S.themeCustomOn,   // 17.0.6-Alpha1261231_3：自定义主题开关随新窗口同步（theme_custom_on）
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
  if (S.overlays.cust && key?.startsWith('cust:delete:')) { requestDeleteComboWeb(hit?.deleteId); return; }
  if(S.overlays.settings && (key==='__layout0'||key==='__layout1')){setDeckMotion(key==='__layout1');return;}
  if (!key) return;
  if (key === '__deskspawn') { haptic(10); spawnDesktopInstance(); return; }
  if (key === '__deskfull') {
    haptic(10);
    try { if (window.StarBoxDesktop && window.StarBoxDesktop.toggleFullscreen) window.StarBoxDesktop.toggleFullscreen(); else toggleFullscreen(); } catch (_) {}
    return;
  }
  haptic(10);
  if (S.fb.sound > 0 && !key.startsWith('__setsnd:') && !key.startsWith('__sound_src:') && key !== '__setcustom' && key !== '__setexit'
      && Date.now() - (S._toneAt || 0) > 260) playKeyTone(S.fb.sound);
  if (key === '__ringcenter') { toggleRing(); return; }
  if (key.indexOf('__ring:') === 0) { fireRing(key); return; }
  if (key === 'cust:tile:__ledger') { S.custPending = null; notifyEssential(T('请长按拖动到左右按键区域后使用'), false); return; }
  // 17.0.6-Alpha1261227_7-r11：计算器与快捷键面板只捕获自己的按键，其余按键照常响应（此前会导致整机按键失灵）
  if (S.mineralPad && S.mineralPad.open) {
    if (key === '__mineral_calc') { closeMineralPadWeb(); return; }
    if (key.indexOf('mpad:') === 0) { fireMineralPadWeb(key); return; }
    // 17.0.6-Alpha1261227_7-r17：再次点击侧栏上的「矿物计算」键直接收回（此前只关面板又落到 fireAction 重新打开）
    if (key.indexOf('slot:ship:') === 0) {
      const _mi = parseInt(key.slice(10), 10);
      const _mids = sideIds('ship', S.page) || [];
      if (_mi >= 0 && _mids[_mi] === '__mineral_calc') { closeMineralPadWeb(); return; }
    }
    closeMineralPadWeb();   // 点击其他按键：不阻塞背景，关闭面板后该按键照常响应
  }
  if (S.macroPage && S.macroPage.open) {
    if (key.indexOf('mp:') === 0 || key.indexOf('cust:slot:') === 0 || key === '__prev' || key === '__next') { fireMacroPageWeb(key); return; }
    closeMacroPageWeb();
  }
  if (S.custWarn) { if (key === 'custwarn:ok') { S.custWarn = false; try { localStorage.setItem('sb_macro_warn_ack', '1'); } catch (_) {} } return; }
  if (S.overlays.cust) {
    if (key === '__custclose') { closeCustomizer(); return; }
    if (key === 'cust:tile:__mineral_calc') { S.custPending = null; notifyEssential(T('请长按拖动到左右按键区域后使用'), false); return; }
    if (key === 'cust:tile:__macro_entry') { openMacroPageWeb(''); return; }
    if (key.indexOf('cust:tile:__macro:') === 0) { notifyEssential(T('请长按拖动到左右按键区域后使用'), false); return; }
    if (key.startsWith('custtab:')) { S.fx.wheel = null; S.comboDelPend = null; S.custPending = null; S.custTab = parseInt(key.slice(8), 10) || 0; S.custScroll = 0; return; }
    if (key.startsWith('cust:tile:')) { notifyEssential(T('长按按钮后拖动到目标按钮上即可互换'), false); return; }
    return;
  }
  if (S.overlays.settings) {
    if (key === '__setexit') {
      closeSettingsWeb(); return;
    }
    if (key.startsWith('__settab:')) {
      closeCustomThemePicker();
      const next = clamp(parseInt(key.slice(9), 10) || 0, 0, 3);
      if (next !== S.setTab) {
        S.fx.wheel = null; S.fx.lastSetTab = S.setTab; S.setTab = next; S.setTabAt = Date.now();
      }
      S.setScroll = 0; return;
    }
    if (key.startsWith('lang:')) { setLang(key.slice(5)); saveStore(); notify(T('已切换语言'), true); return; }
    // 17.0.6-Alpha1261230_8 T02：界面底色渐变预设缩略块。
    if (key.startsWith('bggrad:')) { setBgGradientWeb(key.slice(7)); return; }
    if (key.startsWith('theme:custom:')) { openCustomThemePicker(key.slice(13)); return; }
    if (key === '__customtheme') { toggleCustomThemeWeb(); return; }   // 17.0.6-Alpha1261231_3：自定义主题开关（配色页「使用自定义主题」胶囊拨杆）
    if (key === 'theme:follow') { followTheme(); return; }
    if (key.startsWith('theme:')) { chooseTheme(key.slice(6)); return; }
    if (key.startsWith('__setsnd:')) { S.fb.sound = clamp(parseInt(key.slice(9), 10) || 0, 0, KEY_TONE_MAX); saveFeedback(); if (S.fb.sound > 0) playKeyTone(S.fb.sound); return; }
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
  if (key === '__exitpreview') { if (S.preview) exitPreview(); return; }
  if (key === '__settings') { if (S.preview) togglePreviewMode(); return; }
  if (key === '__setopen') { if (S.ringOpen) closeRing(false); S.overlays.settings = true; S.setAt = Date.now(); S.setTabAt = Date.now(); S.setScroll = 0; S.overlays.lang = S.overlays.theme = S.overlays.cust = false; return; }
  if (key === '__lang') { if (S.ringOpen) closeRing(false); S.overlays.lang = true; S.overlays.theme = S.overlays.cust = false; return; }
  if (key === '__theme') { if (S.ringOpen) closeRing(false); S.overlays.theme = !S.overlays.theme; S.overlays.lang = S.overlays.cust = false; return; }
  if (key === '__link') { openLinkModal(); return; } // 通缉等级不可点击：绝不打开游戏连接菜单
  if (key.startsWith('__crew:')) {fleet?.dot(key.slice(7));return;}
  if (key === '__notif') {
    // 17.0.6：星动栏 左40%/中20%/右40% 分别切到 小队页(1) / 主页面(0) / 星图页(2)，
    // 与 APK CockpitView 及 fleet.css DOM 三区（40/20/40）同口径；页位微光 1/6-1/2-5/6 仍居各区中心，不冲突。
    if (fleet && fleet.page !== undefined && !S.preview && !S.ringOpen && !S.overlays.lang && !S.overlays.theme && !S.overlays.cust && !S.overlays.settings && typeof hit?.clickX === 'number') {
      const xx = clamp01((hit.clickX - L.notif.x) / Math.max(1, L.notif.w));
      const dest = xx < 0.40 ? 1 : (xx > 0.60 ? 2 : 0);
      if (dest !== fleet.page && typeof fleet.go === 'function') { try { fleet.go(dest); } catch (_) {} }
    }
    return;
  }
  if (key.startsWith('ndel:')) return;
  if (key === '__prev') { cyclePage(-1); return; }
  if (key === '__next') { cyclePage(1); return; }
  // 17.0.6-Alpha1261230_8 T16：点击 aUEC 数字区域 → 在其上方弹出/收起最近十条收支面板。
  if (key === '__auec') { const a = auecPanelStateWeb(); a.open = !a.open; return; }
  if (key === '__start') { oneKeyStartWeb(); return; }
  if (key === '__checkupdate') { checkUpdate(true); return; }
  if (key === 'slot:atc') { fireAction('v_atc_request'); return; }
  if (key === 'modebtn') {
    if (S.snap && isGroundVehicleWeb(S.snap)) { notify('地面载具不支持主模式切换', false); return; }
    fireAction('v_master_mode_cycle'); return;
  }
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
  if (key==='__link') { S.lpFired=true; S.pressed=null; haptic(22); openLinkModal(true); return; } // 通缉键不可长按
  if (!key) return;
  // 17.0.6：自定义主题色卡片即便走长按分发也先打开色盘（不进入拖动 / 船厂配色逻辑）
  if (String(key).startsWith('theme:custom:')) {
    S.lpFired = true; S.pressed = null; S.hold = null; S.themeDrag = null; haptic(16);
    openCustomThemePicker(String(key).slice(13));
    return;
  }
  if (key === '__settings') {
    // Android 17.0.0: preview mode long-press exits preview; normal mode long-press opens SETTINGS
    // (never the game-connection sheet — that lives on the 游戏连接 button).
    S.lpFired = true; S.pressed = null; haptic(28);
    if (S.preview) return; // 全端预览退出改为点击星动栏中心半透明「退出预览」键
    if (S.ringOpen) closeRing(false);
    S.overlays.settings = true; S.setAt = Date.now(); S.setTabAt = Date.now(); S.setScroll = 0; S.overlays.lang = S.overlays.theme = S.overlays.cust = false;
    return;
  }
  if (key === '__notif') { S.lpFired = true; S.pressed = null; return; }
  if (key === '__setcustom') { S.lpFired = true; S.pressed = null; haptic(28); openCustomSoundPicker(); return; }
  if (hit && hit.long === 'emote' && S.down) {
    const id = key.slice(6);
    if (!id) return;
    S.lpFired = true; S.pressed = null; haptic(28);
    S.emoteDrag = { id, x: S.down.x, y: S.down.y, ox: S.down.x, oy: S.down.y, startedAt: Date.now(), moved: false, hoverMode: null, hoverIdx: -1, overCenter: false };
    return;
  }
  if (hit && hit.long === 'slot') {
    const sid = hit.combo?.keyId || motionOwner(hit);
    if (dangerActionWeb(sid) && !S.preview) return;
    if (!hit.combo && CAT_MAP[sid]?.hold && !S.preview) {
      S.lpFired = true; S.holdFired = true;
      sendAction(sid,1600); haptic(30); return;
    }
    S.comboSwipe=null; S.comboPress=null;
    S.lpFired = true; S.pressed = null; haptic(28);
    setCustomizerFromSlot(hit);
  }
}
function setCustomizerFromSlot(hit) {
  if (S.preview && S.previewMode === 'player') { /* edits player slots */ }
  openCustomizer(hit.slotMode === 'ship' ? 'ship' : 'player');
}
function onPointerDown(ev) {
  if (ev && ev.pointerId !== undefined && !S.down) {
    try {
      const _tp = vxy(ev), _tn = Date.now();
      S.pointerPos = { x: _tp.x, y: _tp.y, vx: 0, vy: 0, at: _tn, inside: true, touch: ev.pointerType !== 'mouse' };
      S.pointerTrail = [{ x: _tp.x, y: _tp.y, at: _tn }];
    } catch (_) {}
  }
  if (S.ringOpen && S.overlays && !S.overlays.settings && !(S.down && S.down.fromRing)) {
    // 任务6：语音播报环菜单打开期间，主界面按键一律不响应（环内按键仍由专用分支处理）。
    try { const _rp = vxy(ev); const _rh = hitAt(_rp.x, _rp.y); if (!_rh || !(String(_rh.key || '').startsWith('__ring:') || _rh.key === '__ringcenter')) { if (ev.preventDefault) ev.preventDefault(); return; } } catch (_) {}
  }
  if(S.down || ev.isPrimary===false) return;
  if (ev.button !== undefined && ev.button !== 0 && ev.pointerType === 'mouse') return;
  ev.preventDefault();
  warmKeyAudio(); // 用户手势内立即唤醒音频，保证点击音效零延迟
  keepAwake();
  // boarding title card: swallow taps while it runs (no click-to-skip in 17.0.0 final)
  if (boardActiveWeb(Date.now())) { S.pressed = null; keepAwake(); return; }
  try { canvas.setPointerCapture(ev.pointerId); } catch (_) {}
  const p = vxy(ev), hit = hitAt(p.x, p.y);
  if (ledgerStateWeb().open) {
    const l = ledgerStateWeb();
    if (l.rect && p.x >= l.rect.x && p.x <= l.rect.x + l.rect.w && p.y >= l.rect.y && p.y <= l.rect.y + l.rect.h) {
      l.drag = { y: p.y, scroll: l.scroll || 0, moved: false };
      S.down = { pointerId: ev.pointerId, context: activeContextWeb(), intent: '__ledger_panel', vehicle: pilotShipKeyWeb(S.snap), mode: effectiveMode(), live: S.liveStatus, x: p.x, y: p.y, ox: p.x, oy: p.y, hit: null, moved: false, scroll: null, at: Date.now(), ledgerPanel: true };
      return;
    }
  }
  // 待删除态：点到别处即取消（再次点按同一组合键——目录格或槽位——由 handleCustDown 直接删除）。
  if (S.comboDelPend && !comboDelPendingHitWeb(hit)) S.comboDelPend = null;
  // 17.0.6-Alpha1261230_8 T16：aUEC 收支面板打开时，点面板外（且不是 AUEC 数字本体）即关闭；本次点击继续按原语义分发。
  if (S.auecPanel && S.auecPanel.open && S.auecPanel.rect) {
    const r = S.auecPanel.rect;
    const inPanel = p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h;
    if (!inPanel && !(hit && hit.key === '__auec')) S.auecPanel.open = false;
  }
  const _T = tutStateWeb();
  if (_T.active) {
    _T.pressAt = Date.now(); _T.pressX = p.x; _T.pressY = p.y;
    S.down = { pointerId:ev.pointerId, context:activeContextWeb(), intent:motionOwner(hit), vehicle:pilotShipKeyWeb(S.snap), mode:effectiveMode(), live:S.liveStatus, x: p.x, y: p.y, ox: p.x, oy: p.y, hit: hit, moved: false, scroll: null, at: Date.now(), tut: true };
    S.pressed = null; S.lpFired = false; S.comboSwipe = null; S.comboPress = null;
    clearTimeout(S.lpTimer);
    S.lpTimer = setTimeout(() => { if (S.down && S.down.tut && _T.active) tutFinishWeb(true); }, 1000);
    invalidateTutWeb();
    return;
  }
  const em = effectiveMode();
  // The fleet capture listener owns blank-area swipes only. Controls retain the entire press.
  S.down = { pointerId:ev.pointerId, context:activeContextWeb(), intent:motionOwner(hit), vehicle:pilotShipKeyWeb(S.snap), mode:effectiveMode(), live:S.liveStatus, x: p.x, y: p.y, ox: p.x, oy: p.y, hit, moved: false, scroll: null, at: Date.now() };
  S.lpFired = false; S.holdFired = false;
  // 17.0.6-Alpha1261230_8 T07：信息列改为「点击切页」，移除上下滑动手势 —— 按下先记录，
  // 松开时未移动才算点击：点击左信息列 → 下一组（内容左移）、点击右信息列 → 上一组（内容右移）。
  // 信息列内若有可点击行（命中区）则不会进入此分支，原行为优先，不会误切页。
  // 预览模式同样可点击（信息列为纯展示，切页无副作用），方便演示与对照。
  S.infoSwipe = null;
  S.infoTap = null;
  if (!hit && S.bootDone && !S.ringOpen && !Object.values(S.overlays || {}).some(Boolean)
      && effectiveMode() === 'ship' && (!fleet || fleet.page === 0)) {
    const lane = inRect(p, L.infoL) ? -1 : (inRect(p, L.infoR) ? 1 : 0);
    if (lane) S.infoTap = { lane, id: ev.pointerId, x0: p.x, y0: p.y, moved: false, at: Date.now() };
  }
  // scroll gesture inside customiser area
  if (S.overlays.cust && (!hit || !hit.key.startsWith('cust:'))) {
    S.down.scroll = { y: p.y, start: S.custScroll || 0, inPanel: p.x >= L.mid.x && p.x <= L.mid.x + L.mid.w && p.y >= L.mid.y && p.y <= L.mid.y + L.mid.h };
  }
  if (S.overlays.cust && !(S.mineralPad && S.mineralPad.open) && !(S.macroPage && S.macroPage.open) && !S.custWarn && hit && handleCustDown(hit, p.x, p.y, ev.pointerType === 'touch')) {
    if (S.custPending) S.down.scroll = { y: p.y, start: S.custScroll || 0, inPanel: true };
    return;
  }
  if (S.overlays.settings && S.setTab === 2 && hit && (hit.key === '__setvol' || hit.key === '__sethaplvl')) {
    S.sliderDrag = hit.key; updateWebSlider(hit.key, p.x); S.pressed = null; S.down.sliding = true; return;
  }
  if (S.overlays.settings && S.setTab === 3) S.down.scrollSettings = { y: p.y, start: S.setScroll || 0 };
  // 配色页：按住色块可直接拖到「跟随飞船配色」区域上放下即设为玩家配色；不拖动则为点击选择船厂配色（无需长按）
  if (S.overlays.settings && S.setTab === 1 && hit && String(hit.key).startsWith('theme:') && hit.key !== 'theme:follow' && !String(hit.key).startsWith('theme:custom:')) {
    S.themeDrag = { key: hit.key.slice(6), x: p.x, y: p.y, ox: p.x, oy: p.y, at: Date.now(), active: true, moved: false, hot: false };
    S.pressed = hit.key; S.pressedAt = Date.now(); S.hold = hit;
    S.fx.press[hit.key] = S.pressedAt;
    clearTimeout(S.lpTimer);
    return;
  }
  S.pressed = hit ? hit.key : null; S.pressedAt = Date.now(); S.hold = hit;
  if (hit) S.fx.press[hit.key] = S.pressedAt;
  // 任务5：按键音在 pointerdown 立即触发（不再等抬起/fireClick），把双端听觉延迟降到最低。
  if (hit && S.fb.sound > 0 && !String(hit.key).startsWith('__setsnd:') && !String(hit.key).startsWith('__sound_src:')) {
    try { S._toneAt = Date.now(); playKeyTone(S.fb.sound); } catch (_) {}
  }
  if (hit && hit.combo && !S.overlays.cust) {
    const owner=S.down, {idx,keyId,macroId}=hit.combo;
    S.comboSwipe = {slotKey:hit.key,macroId,fired:{},last:idx,x0:p.x,y0:p.y,inside:true};
    S.comboPress = {slotKey:hit.key,idx};
    owner.combo = true;
    clearTimeout(S.lpTimer);
    if (dangerActionWeb(keyId) && !S.preview) armDangerWeb(keyId,idx);
    else if (hit.long === 'slot') {
      S.lpTimer=setTimeout(()=>{
        if(!owner.moved && stillOverKeyWeb(owner,idx)) longPressAction();
      },1000);
    }
    return;
  }
  // 17.0.6-r8：语音环内按键按下即响应（页面按下即切）；左侧两条读数条支持按下即设值并拖动；
  // 中心信息区（__ring:tune:info:）只展示不调整，不进入即时分支。
  const _hk0 = hit ? String(hit.key) : '';
  if (hit && S.ringOpen && (_hk0 === '__ring:mix:volume' || _hk0 === '__ring:mix:rate')) {
    S.fx.press[_hk0] = Date.now();
    S.down.fired = true; S.pressed = null;
    S.ringDrag = { kind: _hk0 === '__ring:mix:volume' ? 'volume' : 'rate' }; S.ringDragDirty = false;
    applyRingDragWeb(p);
    return;
  }
  if (hit && _hk0.indexOf('__ring:') === 0 && _hk0.indexOf('__ring:tune:info:') !== 0 && _hk0 !== '__ring:noop') {
    S.fx.press[_hk0] = Date.now();
    S.down.fired = true; S.pressed = null;
    fireClick(_hk0, hit);
    return;
  }
  clearTimeout(S.lpTimer);
  // 表情按钮：触摸端按下即可直接拖拽；电脑端（鼠标）改为长按 380ms 后才进入拖拽，不长按时松开仍是普通点击
  if (hit && hit.long === 'emote' && ev.pointerType !== 'touch') {
    clearTimeout(S.emoteLpTimer);
    S.emoteLpTimer = setTimeout(() => { if (S.pressed === hit.key && S.down && !S.down.moved) longPressAction(); }, 1000);
  }
  if (hit && hit.long === 'emote' && ev.pointerType === 'touch') {
    const rid = String(hit.key).replace(/^emote:/, '');
    S.emoteDrag = { id: rid, x: p.x, y: p.y, ox: p.x, oy: p.y, startedAt: Date.now(), moved: false, hoverMode: null, hoverIdx: -1, overCenter: false };
  }
  if (hit && hit.long === 'slot') {
    const hid = hit.slotMode === 'ship' ? sideIds('ship', S.page)[hit.slotIdx] : S.slotsPlayer[hit.slotIdx];
    if (hid && dangerActionWeb(hid) && !S.preview) { armDangerWeb(hid); return; }
  }
  if (hit && (hit.long === 'slot' || hit.long === 'notif' || hit.long === 'link' || hit.key === '__settings')) {
    const owner=S.down;
    S.lpTimer = setTimeout(() => {
      if(S.down!==owner || S.pressed!==hit.key || owner.moved) return;
      if(document.hidden || !ownerValid(owner,owner.x,owner.y)) { onPointerCancel(); return; }
      longPressAction();
    }, 1000);
  }
}
function onPointerMove(ev) {
  // 17.0.6-Alpha1261227_7-r15：此前在 const p = vxy(ev) 之前就引用了 p（暂时性死区抛错被 catch 吞掉），hoverKey 永远为空 → 悬停边框不显示
  try {
    const p = vxy(ev);
    const _now = Date.now();
    const _prev = S.pointerPos;
    const _dt = Math.max(1, _now - ((_prev && _prev.at) || _now));
    const _vx = _prev && _prev.inside ? (p.x - _prev.x) / _dt : 0;
    const _vy = _prev && _prev.inside ? (p.y - _prev.y) / _dt : 0;
    S.pointerPos = { x: p.x, y: p.y, vx: _vx, vy: _vy, at: _now, inside: true, touch: ev.pointerType !== 'mouse' };
    const tr = S.pointerTrail || (S.pointerTrail = []);
    if (!tr.length || Math.hypot(p.x - tr[tr.length - 1].x, p.y - tr[tr.length - 1].y) > 2) tr.push({ x: p.x, y: p.y, at: _now });
    while (tr.length > 7) tr.shift();
    let _hv = null;
    try { _hv = hitAt(p.x, p.y); } catch (_) { _hv = null; }
    S.hoverKey = _hv ? _hv.key : null; S.hoverTouch = (ev.pointerType === 'touch');
  } catch (_) {}

  if (ledgerStateWeb().open && S.ledger && S.ledger.drag) {
    try {
      const l = S.ledger, p = vxy(ev), d = l.drag;
      l.scroll = clamp(d.scroll + (p.y - d.y) / 40, 0, l.scrollMax || Math.max(0, l.entries.length - LEDGER_VIEW));
      if (Math.abs(p.y - d.y) > 6) d.moved = true;
      return;
    } catch (_) {}
  }
  if (!S.down || S.down.pointerId !== ev.pointerId) return;
  ev.preventDefault();
  const p = vxy(ev);
  S.down.x = p.x; S.down.y = p.y;
  if (S.infoTap && S.infoTap.id === ev.pointerId) {
    // T07：信息列点击跟踪 —— 明显移动即取消点击资格（信息列无其它拖拽语义，保持早退不触发底部通用逻辑）。
    if (!S.infoTap.moved && Math.hypot(p.x - S.infoTap.x0, p.y - S.infoTap.y0) > 10) { S.infoTap.moved = true; S.down.moved = true; }
    return;
  }
  if (S.ringDrag) { applyRingDragWeb(p); return; }
  if (S.down.tut) { if (!S.down.moved && Math.hypot(p.x - S.down.ox, p.y - S.down.oy) > 16) { S.down.moved = true; clearTimeout(S.lpTimer); tutStateWeb().pressAt = 0; } return; }
  if (S.sliderDrag) { updateWebSlider(S.sliderDrag, p.x); return; }
  if (S.down.combo && S.comboSwipe) { comboMoveWeb(S.down,p); return; }
  if (S.holdPress && !stillOverKeyWeb(S.down)) { onPointerCancel(); return; }
  if (S.custDrag) {
    S.custDrag.x = p.x; S.custDrag.y = p.y;
    const h = hitAt(p.x, p.y);
    let hk = null;
    if (h && (h.key.startsWith('cust:slot:') || h.key.startsWith('cust:tile:') || h.key==='cust:unbind')) {
      if (!(S.custDrag.kind === 'tile' && h.key === 'cust:tile:' + S.custDrag.id) && !(S.custDrag.kind === 'slot' && h.key === 'cust:slot:' + S.custDrag.from)) hk = h.key;
    }
    S.custDrag.hoverKey = hk;
    return;
  }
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
  if (S.custPending) {
    // 触屏长按等待中：小范围抖动仍算按住；一旦明显滑动即取消长按，转为列表滚动
    S.custPending.x = p.x; S.custPending.y = p.y;
    if (Math.hypot(p.x - S.custPending.ox, p.y - S.custPending.oy) > 12) {
      if (S.custPending.combo && S.overlays.cust) {
        const cp = S.custPending; cancelCustPending();
        if (cp.slot && cp.from >= 0) {
          S.custDrag = { kind: 'slot', id: cp.id, pos: -1, from: cp.from, x: p.x, y: p.y, hoverKey: null };
          if (S.down) S.down.scroll = null;
          S.pressed = null;
        } else custBeginTileDrag(cp.id, cp.pos, p.x, p.y);
        S.down.moved = true; return;
      }
      cancelCustPending();
    } else return;
  } else if (S.comboDelPend && S.down && S.overlays.cust && Math.hypot(p.x - S.down.ox, p.y - S.down.oy) > 14) {
    // 17.0.6：长按 1s 进入幽灵按键待编辑态（左上角入口变红「删除」）后继续拖动 → 保持删除态并拖动幽灵按键，
    // 松手在红色「删除」入口上即删除（拖放删除）；拖到别处则取消删除态，按普通拖拽处理。
    const pend = S.comboDelPend;
    const arr = S.custMode === 'ship' ? (S.slotsShip[S.page] || []) : S.slotsPlayer;
    const from = arr.indexOf(pend.id);
    if (from >= 0) {
      S.custDrag = { kind: 'slot', id: pend.id, pos: -1, from, x: p.x, y: p.y, hoverKey: null, delMode: true, delId: pend.id };
      if (S.down) S.down.scroll = null;
      S.pressed = null;
    } else custBeginTileDrag(pend.id, pend.pos, p.x, p.y, true, pend.id);
    S.down.moved = true; return;
  }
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
  if (!S.down || S.down.pointerId!==ev.pointerId) return;
  ev.preventDefault();
  clearTimeout(S.lpTimer);
  const d = S.down, up=vxy(ev);
  d.x=up.x; d.y=up.y;
  if (S.ledger && S.ledger.drag) { S.ledger.drag = null; if (d.ledgerPanel) { S.down = null; S.pressed = null; return; } }
  if (S.infoTap && S.infoTap.id === ev.pointerId) {
    // T07：未移动的松开 = 点击切页：左列 → 下一组（内容左移，dir=1）、右列 → 上一组（dir=-1）；环绕行为与滚轮一致。
    const tap = S.infoTap; S.infoTap = null; S.down = null; S.pressed = null;
    if (!tap.moved) scrollInfoWeb(tap.lane, tap.lane < 0 ? 1 : -1);
    return;
  }
  if (S.ringDrag) { finishRingDragWeb(); S.down = null; S.pressed = null; return; }
  if (d.combo && S.comboSwipe && !S.lpFired && stillOverKeyWeb(d,S.comboSwipe.last)) {
    const c = S.comboCells?.[S.comboSwipe.slotKey]?.[S.comboSwipe.last];
    if (c) comboStepWeb(d,c.idx,c.keyId,true);
  }
  if (!d.tut && !d.combo && !S.lpFired && !S.custDrag && !S.sliderDrag && !S.themeDrag && !S.emoteDrag?.moved && d.hit &&
     (d.context !== activeContextWeb() && /^(slot:|modebtn|emote:|__start)/.test(d.hit.key) || !ownerValid(d,up.x,up.y))) { onPointerCancel(); return; }
  if (S.holdPress || d.combo) {
    // 17.0.6：危险动作长按未满 1 秒就松开时给出明确提示，不再静默吞掉（此前表现为「按键失灵」）。
    const hp = S.holdPress;
    if (hp && !hp.fired && !S.preview) {
      try {
        notifyEssential(T(actionCN(hp.id) || hp.id) + ' · ' + webText('需长按 1 秒确认，未发出', 'Hold 1s to confirm · Not sent'), false);
      } catch (_) {}
    }
    onPointerCancel(); return;
  }
  S.down = null;
  if (d.tut) {
    const _T = tutStateWeb(); _T.pressAt = 0; clearTimeout(S.lpTimer);
    if (_T.active && !d.moved) tutNextWeb();   // r21：单击屏幕任意位置进入下一步
    invalidateTutWeb(); return;
  }
  if (d.fired) { S.pressed = null; return; }
  if (S.pointerPos && S.pointerPos.touch) { /* keep short residual fade; drawn by age */ S.pointerPos.inside = false; S.pointerPos.at = Date.now(); }
  if (S.themeDrag) {
    const td = S.themeDrag; S.themeDrag = null; S.pressed = null;
    const pt = L.setThemePlayerR;
    const over = !!(pt && d.x >= pt.x && d.x <= pt.x + pt.w && d.y >= pt.y && d.y <= pt.y + pt.h);
    if (td.moved) { if (over) { haptic(16); setPlayerThemeWeb(td.key); } }
    else { try { playKeyTone(S.fb.sound); } catch (_) {} chooseTheme(td.key); }
    return;
  }
  if (S.sliderDrag) { const sk = S.sliderDrag; S.sliderDrag = null; saveFeedback(); if (sk === '__setvol') playKeyTone(S.fb.sound); else haptic(16); return; }
  if (S.custPending) {
    // 未长按松开：不触发互换；自定义快捷键瓦片提示需长按拖到两侧大按键
    if (S.custPending.macro) { try { notifyEssential(T('请长按拖动到左右按键区域后使用'), false); } catch (_) {} }
    cancelCustPending(); S.pressed = null; return;
  }
  if (S.custDrag) {
    if (S.custDrag.hoverKey === hitAt(up.x,up.y)?.key) applyCustDrop();
    S.custDrag = null; S.pressed = null; return;
  }
  if (S.emoteDrag) {
    const ed = S.emoteDrag;
    if (ed.moved) { finishEmoteDrag(); S.pressed = null; return; }
    S.emoteDrag = null;   // 没拖动 → 走普通点击（播放表情），由下面的 fireClick 处理
  }
  const key = S.pressed; S.pressed = null;
  // 自定义音效：必须在 pointerup 用户手势内触发文件选择器（长按 ≥480ms 设置；普通点按播放）
  if (key === '__setcustom' && !d.moved && S.overlays.settings && S.setTab === 2 && Date.now() - (d.at || Date.now()) >= 1000) {
    S.lpFired = true; haptic(28); openCustomSoundPicker(); return;
  }
  if (S.holdFired) { S.holdFired = false; return; }
  if (S.lpFired) return;
  if (key && !d.moved) {
    // 17.0.6-Alpha1261227_7-r13：热区每帧重建，按下与松开之间可能对不上；按松开位置重新解析，
    // 并且只要按下过按键就一定给出响应（修复电脑端「有点击效果但完全无反应」）
    let hit = d.hit;
    try { const h2 = hitAt(d.x, d.y); if (h2 && h2.key === key) hit = h2; } catch (_) {}
    const macroOpen = !!(S.macroPage && S.macroPage.open), padOpen = !!(S.mineralPad && S.mineralPad.open);
    // T10a：载具模式下 __prev/__next（换按键组）在自定义菜单打开时仍可用。
    const custBlock = S.overlays.cust && !macroOpen && !padOpen && !S.custWarn && !key.startsWith('cust') && key !== '__custclose' && !key.startsWith('mpad:') && key.indexOf('mp:') !== 0
      && !(S.custMode === 'ship' && (key === '__prev' || key === '__next'));
    if (custBlock) return;
    if (hit && hit.key === key) { hit.clickX = d.x; fireClick(key, hit); }
    else if (key === 'emote_drop_center') fireClick(key, hit);
    else { try { fireClick(key, hit && hit.key === key ? hit : null); } catch (_) {} }
  }
}
function onPointerCancel() {
  clearDangerWeb(); clearTimeout(S.emoteLpTimer);
  S.comboDelPend = null; S.ringDrag = null; S.ringDragDirty = false; S.infoSwipe = null; S.infoTap = null;
  if (S.tut) S.tut.pressAt=0;
  clearTimeout(S.lpTimer);
  cancelCustPending();
  S.themeDrag = null; S.down = null; S.pressed = null; S.custDrag = null; S.emoteDrag = null; S.sliderDrag = null; S.holdPress = null; S.comboSwipe = null; S.comboPress = null;
  S.holdFired = false; S.lpFired = false; S.hold = null; S.emoteDrag = null; S.custDrag = null;
}
function cancelAllPressesWeb() { S.comboDelPend=null; if (S.down || S.pressed || S.holdPress || S.emoteDrag || S.custDrag || S.themeDrag || S.sliderDrag) onPointerCancel(); }

// ------------------------------------------------------------------ AI 大脑 modal (VerseCopilot optional)
function aiShowErr(msg) {
  const e=$('aiErr');e.hidden=!msg;e.textContent=msg||'';
}
function aiSetBusy(busy){
  const local=voiceIsLocalMode();
  S.voice.aiBusy=busy;
  for(const id of ['aiSaveTest','aiSaveOnly','aiClear','aiKey','aiBase','aiModel']){
    $(id).disabled=busy||local||(id==='aiClear'&&!S.voice.settings.ai_brain?.configured);
  }
  $('aiCancel').disabled=busy;
}
function aiStatusWeb(){
  const configured=!!S.voice.settings.ai_brain?.configured&&!voiceIsLocalMode();
  $('aiStatusPill').textContent=configured?webText('已配置','Saved'):webText('未配置','Not configured');
  $('aiStatusPill').className='voice-pill'+(configured?' on':'');
  $('aiKeyHint').textContent=configured?webText('电脑已保存，留空保持不变','Saved on PC. Leave blank to keep.'):webText('未保存','Not saved');
}
function openAiModal(){
  const v=S.voice, b=v.settings.ai_brain||{};
  v.modalOpen=true;
  $('aiKey').value='';
  $('aiBase').value=b.base_url||'https://api.deepseek.com';
  $('aiModel').value=b.model||'deepseek-flash';
  aiShowErr('');aiSetBusy(false);aiStatusWeb();
  $('aiNote').textContent=voiceIsLocalMode()?webText('连接并授权星桥后，才能在电脑上保存配置。','Pair with StarBridge to edit on your PC.'):
    webText('密钥只保存在电脑上。请在可信网络中操作，仅在选择测试时访问模型服务。','The key stays on the PC. Use a trusted network. Only a test contacts the model host.');
  $('aiCancel').textContent=webText('取消','Cancel');$('aiModal').hidden=false;
  if(!voiceIsLocalMode())setTimeout(()=>{if(v.modalOpen)$('aiKey').focus();},80);
}
function closeAiModal(){
  if(S.voice){S.voice.modalOpen=false;S.voice.aiBusy=false;}
  $('aiKey').value='';$('aiModal').hidden=true;
}
async function aiSubmitWeb(body){
  const v=S.voice, session=sessionNumber;
  if(v.aiBusy||voiceIsLocalMode()||!v.modalOpen)return;
  aiShowErr('');aiSetBusy(true);v.applying++;v.revision=(v.revision||0)+1;
  $('aiNote').textContent=body.test?webText('正在保存并测试…','Saving and testing…'):webText('正在保存…','Saving…');
  // Never put credentials into local settings, diagnostics, a retried job, or a URL.
  const request=voicePost('/api/voice/ai',body,30000);
  $('aiKey').value='';delete body.api_key;
  try{
    const res=await request;
    if(session!==sessionNumber)return;
    if(!res?.saved){
      $('aiNote').textContent=webText('未保存，原配置保持不变。','Changes were not saved.');
      aiShowErr(webText('请核对地址、模型与密钥后重试。','Check model, address and key, then retry.'));return;
    }
    voiceMergeState(res);
    if(!res.settings&&res.ai_brain)v.settings.ai_brain=res.ai_brain;
    aiStatusWeb();
    $('aiNote').textContent=body.clear?webText('已移除配置，基础播报仍可用。','Configuration removed. Basic speech is still available.'):
      res.test_ok===true?webText('配置已保存，连接测试通过。','Saved. Connection test passed.'):
      res.test_ok===false?webText('配置已保存，连接测试失败。','Saved. Connection test failed.'):
      webText('配置已保存，未测试连接。','Saved without a connection test.');
    if(res.test_ok===false)aiShowErr(webText('检查服务地址、模型与密钥后可以再次测试。','Check the provider, model and key, then retry.'));
    $('aiCancel').textContent=webText('关闭','Close');
  }catch{
    if(session===sessionNumber){
      $('aiNote').textContent=webText('星桥未返回保存结果。','No confirmation from StarBridge.');
      aiShowErr(webText('请重新打开核对电脑端状态。','Reopen to check the PC state.'));
    }
  }finally{
    if(session===sessionNumber){v.applying=Math.max(0,v.applying-1);aiSetBusy(false);}
  }
}
function aiSaveBrain(doTest){
  if(voiceIsLocalMode()||S.voice.aiBusy)return;
  const key=$('aiKey').value.trim(),base=$('aiBase').value.trim()||'https://api.deepseek.com';
  const model=$('aiModel').value.trim()||'deepseek-flash', b=S.voice.settings.ai_brain||{};
  let u;
  try{u=new URL(base);}catch{}
  if(!u||u.username||u.password||u.search||u.hash||/\s/.test(base)||
    !(u.protocol==='https:'||u.protocol==='http:'&&['localhost','127.0.0.1','[::1]'].includes(u.hostname))){
    aiShowErr(webText('请输入不含凭据与参数的 HTTPS 地址，本机可用 HTTP。','Use HTTPS without credentials or parameters. Local HTTP is allowed.'));return;
  }
  if(!key&&(!b.configured||String(b.base_url||'').replace(/\/+$/,'')!==base.replace(/\/+$/,''))){
    aiShowErr(webText('初次接入或更换地址时需要输入对应密钥。','Supply a key on first use or when changing the service URL.'));return;
  }
  aiSubmitWeb({base_url:base,model,test:!!doTest,...(key?{api_key:key}:{})});
}
function aiClearBrain(){if(S.voice.settings.ai_brain?.configured)aiSubmitWeb({clear:true,test:false});}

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
  bridge.watchBattery(value=>{S.deviceBattery=value;});
  // 星桥心跳看门狗：SSE 在部分 WebView2 版本里不会及时触发 error，只要 6 秒收不到任何事件就判定星桥已关闭
  try {
    setInterval(() => {
      if (S.es && S.lastStreamAt && Date.now() - S.lastStreamAt > 7000) {
        try { handleDisconnect('heartbeat-timeout'); } catch (_) {}
      }
    }, 1000);
  } catch (_) {}
  tutStateWeb();
  S.bootStart = 0;
  S.bootSignaled = false; S.bootDone = false; S.bootStarted = false;
  // 原生桌面壳显示窗口后调用；普通网页/移动端没有原生壳，直接在首帧开始官方开场动画
  if (!(window.chrome && window.chrome.webview && window.StarBoxDesktop)) {
    S.bootStarted = true; S.bootStart = Date.now();
  }
  window.__sbStartBoot = function () {
    // 17.0.6：同一份文档内只允许启动一次。原生壳会从 RevealWindow 的 140ms 延时器与 page-ready
    // 两条路径各调用一次（窗口已显示后再收到 page-ready 时还会走 resume-boot），重复调用会把
    // 已经播完的启动动画再播一遍，并在两次动画之间闪出主界面（用户看到的「启动动画前的无意义画面」）。
    // 刷新 / 渲染进程重启后是全新文档，bootStarted 仍为 false，仍可正常启动。
    if (S.bootStarted || S.bootDone) return;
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
      if (typeof cfg.themeCustomOn === 'boolean') S.themeCustomOn = cfg.themeCustomOn;   // 17.0.6-Alpha1261231_3：自定义主题开关随新窗口同步
      if (cfg.playerThemeKey && BRAND_MAP[cfg.playerThemeKey]) S.playerThemeKey = cfg.playerThemeKey;
      if (cfg.preview) { S.preview = true; S.previewMode = cfg.previewMode === 'player' ? 'player' : 'ship'; }
      if (cfg.settings) { S.overlays.settings = true; S.setAt = Date.now(); S.setTabAt = Date.now(); S.setScroll = 0; S.setTab = Math.max(0, cfg.setTab | 0); }
    }
  } catch (_) {}
  S.fb = Object.assign({ sound: 1, haptic: false, level: 60, volume: 80, source: 'device', customName: '' }, stored.fb || {});
  if (DESKTOP) S.fb.haptic = false;
  S.fb.sound = clamp(S.fb.sound | 0, 0, KEY_TONE_MAX);
  if (S.fb.source !== 'pc' && S.fb.source !== 'device' && S.fb.source !== '') S.fb.source = 'device';
  if (typeof loadCustomSoundBlob === 'function') setTimeout(() => { try { loadCustomSoundBlob(); } catch (_) {} }, 60);
S.fb.level = S.fb.level <= 2 ? (S.fb.level === 0 ? 35 : S.fb.level === 1 ? 60 : 90) : clamp(Math.round(S.fb.level), 0, 100);
S.fb.volume = clamp(Math.round(S.fb.volume === undefined ? 80 : S.fb.volume), 0, 100);
  refreshActions(true);
  S._demo = demoSnapshot();
  const releasePointers = new Set();
  document.addEventListener('pointerdown', e=>releasePointers.add(e.pointerId),true);
  for (const event of ['pointerup','pointercancel','lostpointercapture'])
    document.addEventListener(event,e=>releasePointers.delete(e.pointerId),true);
  window.addEventListener('blur',()=>releasePointers.clear());
  Object.defineProperty(window,'__sbCanOpenRelease',{value:()=>!!(
    !releasePointers.size && !S.down && !S.comboSwipe && !S.holdPress && !S.ringOpen &&
    !S.updating && !S.mineralPad?.open && !S.voice?.syncing && !S.voice?.applying &&
    !pairing && !Object.keys(S.actionPending).length && fleet?.canOpenRelease()
  )});
  // 17.0.6：星动栏实时矩形接口（虚拟画布坐标）。fleet.js 的滚轮切页/触控隐形键可按需读取；
  // 在 SBFleet.create 之前挂好，保证首帧即可用。不在此处接管滚轮，避免与 fleet 双触发。
  window.SBStarBar = Object.freeze({
    version: 1,
    rect: () => starBarRectNowWeb(),
    baseRect: () => Object.assign({}, L.notifBase || L.notif)
  });
  // 17.0.6-Alpha1261230_8 T11：星动栏对外图层接口 —— 供 fleet 外壳在小队页/星图页把「展开的星动栏」
  // 画到 DOM 页面之上。外壳自建透明画布，放在 max(rect().y, 外壳顶边) .. rect().y+rect().h 之间只露出
  // 被 DOM 盖住的那一段；主页（fleet page 0）仍由主画布正常绘制，本接口不改变主页行为。
  //   active()       星动栏处于激活/展开/非默认态（缓动后 grow>0.01 或状态非 idle/maker/player/preview）时 true
  //   rect()         激活态星动栏完整矩形 {x,y,w,h}，CSS px、相对主画布左上角；非激活返回 null
  //   draw(c,dpr,now) 在外部透明画布 c 上重画激活态星动栏（复用 drawStarBar 全套代码路径，
  //                  内部 translate(-rect.x,-rect.y)，now 建议传 performance.now 同源时间；
  //                  传入时钟与主循环不同源时自动回退主循环时钟），返回与 rect() 相同的矩形
  window.SBStarBarLayer = Object.freeze({
    version: 1,
    active() {
      const F = S.fx && S.fx.star;
      if (!F || S.preview || !S.bootDone) return false;
      if (fxOutCubic(clamp01(F.grow || 0)) > 0.01) return true;
      return !['idle', 'maker', 'player', 'preview'].includes(F.state);
    },
    rect() {
      if (!this.active()) return null;
      const r = starActiveRectWeb();
      // 虚拟画布坐标 → CSS px（S.tx/S.ty 为画布内容 CSS 偏移、S.scale 为虚拟→CSS 缩放）。
      return { x: S.tx + r.x * S.scale, y: S.ty + r.y * S.scale, w: r.w * S.scale, h: r.h * S.scale };
    },
    draw(c, dpr, now) {
      if (!c || !this.active()) return null;
      // 时钟防护：now 与主循环（performance.now 系）偏差过大视为异源时钟，回退主循环时钟。
      const tt = (Number.isFinite(now) && Math.abs(now - (S.lastNow || 0)) < 60000) ? now : (S.lastNow || Date.now());
      const r = starActiveRectWeb(), k = Math.max(0.05, Number(dpr) || 1);
      const css = { x: S.tx + r.x * S.scale, y: S.ty + r.y * S.scale, w: r.w * S.scale, h: r.h * S.scale };
      const prev = ctx;
      ctx = c; starLayerPaintWeb = true;
      try {
        c.setTransform(1, 0, 0, 1, 0, 0);
        c.clearRect(0, 0, c.canvas.width, c.canvas.height);
        c.setTransform(k, 0, 0, k, -r.x * k, -r.y * k);
        drawStarBar(tt);
      } finally {
        starLayerPaintWeb = false;
        ctx = prev;
      }
      return css;
    }
  });
  // 17.0.6-Alpha1261230_8 T02 对外接口：供外壳给小队页等 DOM 页面同步渐变底（与主画布 backdropStatic
  // 同一公式：P=当前调色板 panel2（bgGradSecondHexWeb：自定义主题 / 品牌预设同源），'' / 'off' 纯色时返回 ''）。css(w,h) 返回可直接用作
  // CSS background-image 的字符串；星图页是否使用由外壳自行决定（主画布在星图页固定纯色）。
  window.SBBgGradient = Object.freeze({
    version: 1,
    key: () => bgGradientKeyWeb(),
    css(w, h) {
      const key = bgGradientKeyWeb();
      if (key === 'off') return '';
      // 17.0.6-Alpha1261231_3 #6：第二色（P）= 当前调色板 panel2（bgGradSecondHexWeb：自定义主题 / 品牌预设同源）。
      const P = bgGradSecondHexWeb();
      const B = bgGradientBasesWeb();   // 浅色适配：纯白主题下基底换 #F3F7FB/#ECF1F7/#E6ECF3（比例不变）
      const s0 = bgGradientMixHexWeb(B.hi, P, 0.42), s1 = bgGradientMixHexWeb(B.mid, P, 0.30), s2 = bgGradientMixHexWeb(B.lo, P, 0.20);
      if (key === 'up') return 'linear-gradient(180deg, ' + s0 + ' 0%, ' + s1 + ' 52%, ' + s2 + ' 100%)';
      if (key === 'down') return 'linear-gradient(0deg, ' + s0 + ' 0%, ' + s1 + ' 48%, ' + s2 + ' 100%)';
      if (key === 'diag') return 'linear-gradient(135deg, ' + s0 + ' 0%, ' + s1 + ' 52%, ' + s2 + ' 100%)';
      if (key === 'radial') return 'radial-gradient(circle at 50% 50%, ' + bgGradientMixHexWeb(B.mid, P, 0.40) + ' 0%, ' + bgGradientMixHexWeb(B.lo, P, 0.14) + ' 100%)';
      if (key === 'dual') return 'linear-gradient(180deg, ' + bgGradientMixHexWeb(B.hi, P, 0.40) + ' 0%, ' + bgGradientMixHexWeb(B.lo, P, 0.28) + ' 100%)';
      return '';
    }
  });
  if (window.SBFleet) fleet=window.SBFleet.create({
    state:S,layout:L,canvas,palette:P,language:()=>langCode,w:webText,request:baseFetch,desktop:DESKTOP,
    modal:()=>$('turretPicker').open||!$('linkModal').hidden||!$('aiModal').hidden||!$('installModal').hidden||!$('updateModal').hidden,
    overlay:()=>Object.values(S.overlays).some(Boolean)||S.tut?.active,
    urgent:()=>S.fx.star.state==='missile'||S.fx.star.state==='interrupted'||S.fx.star.state==='interrupt'||!!S.alert.target,
    blank:ev=>{const p=vxy(ev),hit=hitAt(p.x,p.y);return !hit||hit.key==='__notif';},
    openLink:()=>openLinkModal(),
    cancelPresses:cancelAllPressesWeb,
    pageChanged:(page,direction)=>{
      const now=Date.now(), f=S.fx, from=Number.isFinite(f.fleetPage)?f.fleetPage:0, dir=direction<0?-1:1;
      f.fleetPage=page;
      // R8：大页面切换改为整页渐隐渐显（移除整页水平平移）。顶栏/星动栏固定；仅左上角页名/系统信息渐隐渐显。
      // 0→1/2：抓取当前主页画面作为渐隐底层，fleet 页在 DOM 层渐显；1/2→0：主页内容渐显。
      // 1↔2 不涉及 cockpit 主页内容，画布保持不变。
      // 17.0.6-r7：不再因 prefers-reduced-motion 跳过切页动画（星盒自身动效不受该系统开关影响）。
      if(page!==from && (page===0||from===0) && !Object.values(S.overlays).some(Boolean)){
        const api=window.__sbFleet;
        const dur=Math.max(260,(api&&Number(api.transitionMs))||300);
        if(from===0) captureHomeSnapWeb(); else f.homeSnap=null;
        f.fleetFade={from,to:page,dir,at:now,dur};
      } else { f.fleetFade=null; f.homeSnap=null; }
      f.fleetSlide=null; // 旧平移状态彻底清除（保留字段仅兼容旧调试接口）
      S.hits=[];S.pressed=null;S.fx.uiUntil=now+280;
      // 17.0.6-Alpha1261230_8 T05：大页面切回主页不再触发设置页渐隐（returnAt）——那会让主页顶栏
      // 短暂闪现「设置 / SETTINGS」顶栏；returnAt 只在真正关闭设置页 / 自定义菜单时设置
      // （closeSettingsWeb / closeCustomizer）。
      if (S.ringOpen) closeRing(false);
      if (S.bootDone) draw(now);
    },
    pageSlideEnd:(page,direction)=>{
      // fleet 报告其切换结束；主页返回时清掉快照，并让渐显/渐隐按自己的时钟自然结束。
      if (page === 0) S.fx.homeSnap = null;
      if(S.bootDone){try{draw(Date.now());}catch(_){}}
    },
    closePanels:()=>{
      closeCustomThemePicker();
      if(S.ringOpen)closeRing(false);
      if(S.overlays.cust)closeCustomizer();
      for(const k of Object.keys(S.overlays))S.overlays[k]=false;
      cancelAllPressesWeb();
    },
    goMapGame:()=>{
      if(fleet.page!==2||S.preview||!hullFreshWeb(S.snap)||!S.controlToken||!S.actions.has('v_starmap')||
         !S.actionsAt||Date.now()-S.actionsAt>45000||S.linkLost||document.hidden)return false;
      sendAction('v_starmap');return true;
    }
  });
  ensureLocIndexWeb(); // R8：地点显示规范化索引（星动栏地址/位置）
  // R8：EXE 星动栏滚轮跟手光效（仅记录鼠标位置/方向；滚轮切页仍由 fleet.js 的 onStarWheel 处理，不改 fleet.js）。
  // 与 fleet 同用 window capture 阶段，fleet 只 stopPropagation 不会阻断本监听。
  window.addEventListener('wheel', (e) => {
    try {
      S._wheelAt = Date.now();   // T04d：滚轮活动信号（空闲降载唤醒）
      if (!fleet || fleet.page === undefined || !S.bootDone || S.preview || S.ringOpen) return;
      if (Object.values(S.overlays || {}).some(Boolean)) return;
      if (e.ctrlKey) return;
      const r = (window.SBStarBar && window.SBStarBar.rect) ? window.SBStarBar.rect() : L.notif;
      if (!r || !(r.w > 0) || !(r.h > 0)) return;
      const cxp = (e.clientX - (S.cvL + S.tx)) / Math.max(0.01, S.scale || 1);
      const cyp = (e.clientY - (S.cvT + S.ty)) / Math.max(0.01, S.scale || 1);
      if (cxp < r.x || cxp > r.x + r.w || cyp < r.y || cyp > r.y + r.h) return;
      const dy = e.deltaY * (e.deltaMode === 1 ? 32 : (e.deltaMode === 2 ? 600 : 1));
      if (!dy || Math.abs(dy) < 0.5) return;
      S.fx.starWheelGlow = { at: Date.now(), x: cxp, dir: dy > 0 ? 1 : -1 };
    } catch (_) {}
  }, { capture: true, passive: true });
  resizeCanvas();
  applyCurrentTheme(true);
  keepAwake();
  window.addEventListener('resize', resizeCanvas);
  window.addEventListener('orientationchange', () => setTimeout(resizeCanvas, 200));
  if (window.visualViewport) window.visualViewport.addEventListener('resize', resizeCanvas);
  canvas.addEventListener('pointerdown', onPointerDown, { passive: false });
  canvas.addEventListener('pointermove', onPointerMove, { passive: false });
  canvas.addEventListener('pointerup', onPointerUp, { passive: false });
  for(const name of ['pointercancel','lostpointercapture']) canvas.addEventListener(name,e=>{
    if(e.pointerId === S.down?.pointerId) onPointerCancel();
  },{passive:true});
  window.addEventListener('resize',cancelAllPressesWeb);
  window.addEventListener('blur', cancelAllPressesWeb);
  document.addEventListener('visibilitychange', () => { if (document.hidden) { cancelAllPressesWeb(); } });
  window.addEventListener('pagehide', () => { cancelAllPressesWeb(); });
  // 17.0.6：Esc 先取消仍打开的自定义色盘（恢复实时预览），再关闭设置页；全屏 Esc 仍交给全屏逻辑。
  window.addEventListener('keydown', ev => {
    if (ev.key !== 'Escape' || ev.isComposing || ev.defaultPrevented) return;
    const tp = window.SBThemePicker;
    const pickerOpen = !!(tp && typeof tp.isOpen === 'function' && tp.isOpen());
    if (pickerOpen) {
      ev.preventDefault();
      ev.stopImmediatePropagation();
      closeCustomThemePicker();
      return;
    }
    if (!S.overlays.settings || S.deskFull) return;
    const dlg = $('turretPicker');
    if (!$('linkModal').hidden || !$('aiModal').hidden || !$('installModal').hidden || !$('updateModal').hidden || (dlg && dlg.open)) return;
    ev.preventDefault();
    ev.stopPropagation();
    closeSettingsWeb();
  }, true);
  // 17.0.4-r2 exe 桌面鼠标悬停：记录指针位置，统一绘制“待点击”边框高亮
  canvas.addEventListener('pointermove', ev => {
    if (ev.pointerType !== 'mouse') return; // touch/move tracked inside onPointerMove for the same glow
    const p = vxy(ev); S.mouse = { x: p.x, y: p.y, inside: true };
  }, { passive: true });
  canvas.addEventListener('pointerleave', () => { if (S.mouse) S.mouse.inside = false; if (S.pointerPos) { S.pointerPos.inside = false; S.pointerPos.at = Date.now(); } });
  canvas.addEventListener('contextmenu', e => {
    e.preventDefault();
    // 17.0.6-Alpha1261230_8 T10g：桌面端（EXE）右键点击载具/玩家模式按键 = 直接打开该键的自定义菜单
    // （与长按同一入口 setCustomizerFromSlot/openCustomizer）；与拖拽/待删除态/矿物计算/组合键面板互斥，先排空。
    if (!DESKTOP) return;
    try {
      if (boardActiveWeb(Date.now()) || S.ringOpen) return;
      const dlg = $('turretPicker');
      if (!$('linkModal').hidden || !$('aiModal').hidden || !$('installModal').hidden || !$('updateModal').hidden || (dlg && dlg.open)) return;
      const p = vxy(e), hit = hitAt(p.x, p.y);
      if (!hit || hit.long !== 'slot' || String(hit.key).indexOf('slot:') !== 0) return;
      // 排空互斥状态：拖拽 / 长按等待 / 待删除态 / 矿物计算与组合键面板 / 按压态
      onPointerCancel();
      S.custDrag = null; S.comboDelPend = null; S.emoteDrag = null; S.pressed = null; S.hold = null;
      if (S.mineralPad && S.mineralPad.open) closeMineralPadWeb();
      if (S.macroPage && S.macroPage.open) closeMacroPageWeb();
      if (S.ledger && S.ledger.open) closeLedgerWeb();
      haptic(20);
      setCustomizerFromSlot(hit);
    } catch (_) {}
  });
  document.addEventListener('keydown',ev=>{
    if(ev.key==='Escape'&&S.ringOpen&&!S.overlays.settings&&$('linkModal').hidden&&$('aiModal').hidden){
      ev.preventDefault();ev.stopImmediatePropagation();
      if(S.ringView!=='root')ringGo('root');else closeRing(true);
    }
  },true);
  canvas.addEventListener('wheel', (e) => {
    S._wheelAt = Date.now();   // T04d：滚轮活动信号（空闲降载唤醒）
    if (ledgerStateWeb().open) {
      const l = ledgerStateWeb(), p = vxy(e);
      if (l.rect && p.x >= l.rect.x && p.x <= l.rect.x + l.rect.w && p.y >= l.rect.y && p.y <= l.rect.y + l.rect.h) {
        e.preventDefault();
        const dy = (e.deltaMode === 1 ? e.deltaY * 32 : (e.deltaMode === 2 ? e.deltaY * 600 : e.deltaY));
        if (Math.abs(dy) > 0.5) l.scroll = clamp((l.scroll || 0) + (dy > 0 ? -1 : 1) * Math.max(0.35, Math.min(1.2, Math.abs(dy) / 90)), 0, l.scrollMax || Math.max(0, l.entries.length - LEDGER_VIEW));
        return;
      }
    }
    if (S.overlays.settings) {
      // 设置页：鼠标滚轮上下滚动（关于星盒长页面），所有栏目都响应
      if (S.setTab !== 3) return;
      e.preventDefault();
      const dy = (e.deltaMode === 1 ? e.deltaY * 32 : (e.deltaMode === 2 ? e.deltaY * 600 : e.deltaY));
      motionWheelWeb('setScroll', dy / Math.max(0.35, S.scale || 1));
      return;
    }
    if (S.overlays.cust) {
      e.preventDefault();
      const dy = (e.deltaMode === 1 ? e.deltaY * 32 : (e.deltaMode === 2 ? e.deltaY * 600 : e.deltaY));
      motionWheelWeb('custScroll', dy / Math.max(0.35, S.scale || 1));
      return;
    }
    // R10：主界面左右信息列 —— 鼠标滚轮在任一侧信息列区域滚动时，左右两列一起循环切换。
    // 17.0.6-Alpha1261230_8 T07：预览模式同样响应（与信息列点击切页一致，方便演示对照）。
    if (S.ringOpen || !S.bootDone) return;
    if (fleet && fleet.page) return;
    if (Object.values(S.overlays || {}).some(Boolean)) return;
    if (effectiveMode() !== 'ship') return;
    const p = vxy(e);
    const lane = inRect(p, L.infoL) ? -1 : (inRect(p, L.infoR) ? 1 : 0);
    if (!lane) return;
    e.preventDefault();
    const dy = (e.deltaMode === 1 ? e.deltaY * 32 : (e.deltaMode === 2 ? e.deltaY * 600 : e.deltaY));
    if (!dy || Math.abs(dy) < 0.5) return;
    const nowMs = Date.now();
    if (nowMs - (S._infoWheelAt || 0) < 110) return;
    S._infoWheelAt = nowMs;
    scrollInfoWeb(lane, dy > 0 ? 1 : -1);
  }, { passive: false });
  // DOM modals
  $('linkCancel').onclick = closeLinkModal;
  $('linkModal').onclick = e => { if (e.target === $('linkModal')) closeLinkModal(); };
  bindLinkPanel();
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
  ['inHost', 'inName', 'inToken'].forEach(id => {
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
  });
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
    const u = info && info.url;
    if (!u) { checkUpdate(true); return; }
    openExternalUrl(u);
  };
  $('updateNo').onclick = () => {
    $('updateModal').hidden = true;
    try { if (S.updateInfo) localStorage.setItem('update_skip_version', S.updateInfo.version); } catch {}
  };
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
  // 星声语音状态轮询（单星桥；预览模式只读本机设置，不轮询）。
  // 17.0.6-Alpha1261230_8 T09：环菜单打开期间轮询加密到 ~600ms（右栏等待队列展示），
  // 平时维持 1.8s；SSE voice_queue 事件到达时队列即时更新，不依赖轮询。
  setInterval(() => {
    if (S.preview || !S.token || !S.connected) return;
    const v = S.voice, now = Date.now();
    if (!S.ringOpen && now - (v.lastPollAt || 0) < 1800) return;
    v.lastPollAt = now;
    refreshVoiceState(false);
  }, 600);
  // Steady scenes and high-resolution WebViews keep the 60 Hz budget.
  // Only short transitions on light surfaces can use additional refreshes.
  let costAvg = 0, qualityAt = 0, lastTick = 0, frameAcc = 0, hotSince = 0, coolSince = 0;
  const FRAME_MS = 1000 / 60;
  const loop = (now) => {
    requestAnimationFrame(loop);
    if (!lastTick) { lastTick = now; frameAcc = FRAME_MS; }
    const dt = now - lastTick; lastTick = now;
    frameAcc += Math.min(Math.max(dt, 0), 120);
    const burst = dt >= 4 && dt < 15 && costAvg < 3.2 && motionBurstWeb(Date.now());
    if (burst) frameAcc = 0;
    else {
      if (frameAcc < FRAME_MS - 1 && dt < FRAME_MS - 1) return;
      frameAcc = Math.max(0, Math.min(frameAcc - FRAME_MS, FRAME_MS));
    }
    if (typeof document !== 'undefined' && document.hidden) return;
    // 17.0.6-Alpha1261230_8 T04d：空闲降载 —— 全部动画/输入/新数据不活跃时跳过绘制（保底每 500ms 一帧）。
    if (!frameNeededWeb(Date.now())) return;
    S.lastRaf = Date.now();
    const t0 = performance.now();
    try { draw(Date.now()); }
    catch (e) {
      // one bad frame must never kill the render loop or leave the canvas blank
      try { if (window.__sbDrawErr !== String(e)) { window.__sbDrawErr = String(e); console.error('[StarBox draw]', e); } } catch (_) {}
      try {
        ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1;
        ctx.fillStyle = '#101e2c'; ctx.fillRect(0, 0, canvas.width, 68);
        ctx.font = '16px sans-serif'; ctx.textAlign = 'left'; ctx.fillStyle = '#ffd594';
        ctx.fillText(webText('界面绘制中断，正在恢复…','Restoring the display…'), 22, 36);
        S.hits = []; onPointerCancel();
      } catch (_) {}
    }
    const cost = performance.now() - t0;
    costAvg = costAvg ? costAvg * 0.9 + cost * 0.1 : cost;
    try { window.__sbPerf = { drawCount, failedDraws, bootDone: !!S.bootDone, costAvg: Math.round(costAvg * 100) / 100, idleMs: Math.round(Date.now() - (S._drawAt || 0)), quality: S.quality || 1, cssW: innerWidth, cssH: innerHeight, canvasW: canvas.width, canvasH: canvas.height, dpr: S.dpr }; } catch (_) {}
    // 17.0.6-Alpha1261230_8 T04b：画质看门狗加迟滞，杜绝降/升档来回摆动 ——
    // 降档需 costAvg 持续 >11ms ≥3s 且距上次调整 ≥6s；回升需 costAvg 持续 <5ms ≥8s 且距上次调整 ≥6s。
    if (costAvg > 11) { if (!hotSince) hotSince = now; coolSince = 0; }
    else if (costAvg < 5) { if (!coolSince) coolSince = now; hotSince = 0; }
    else { hotSince = 0; coolSince = 0; }
    if (now - qualityAt >= 6000) {
      const q = S.quality || 1;
      if (hotSince && now - hotSince >= 3000 && q > 0.55) {
        S.quality = Math.max(0.55, q - 0.1); qualityAt = now; hotSince = coolSince = 0; resizeCanvas();
      } else if (coolSince && now - coolSince >= 8000 && q < 1) {
        S.quality = Math.min(1, q + 0.1); qualityAt = now; hotSince = coolSince = 0; resizeCanvas();
      }
    }
  };
  // WebView2 在窗口隐藏期间可能暂停 requestAnimationFrame；开场动画用 16ms 定时器兜底驱动，确保窗口显示后中心圈动画必定正常推进
  const bootFallback = setInterval(() => {
    if (!S.bootStarted) return;
    if (Date.now() - (S.lastRaf || 0) > 50) { try { draw(Date.now()); } catch (_) {} }
  }, 16);
  // 提前创建 AudioContext 并合成按键音缓冲；用户首次任意手势/键盘输入时再同步 resume，避免首次按键等待 suspend→running 的约 0.5s 延迟。
  try { warmKeyAudio(); } catch (_) {}
  try {
    const _kickAudio = () => { try { const a = warmKeyAudio(); if (a && a.state === 'suspended') a.resume(); } catch (_) {} };
    window.addEventListener('pointerdown', _kickAudio, { capture: true, passive: true });
    window.addEventListener('keydown', _kickAudio, { capture: true });
    document.addEventListener('visibilitychange', () => { if (!document.hidden) _kickAudio(); });
  } catch (_) {}
  // 首帧同步绘制中心圈第 0 帧并通知原生壳（等待窗口显示后再由 __sbStartBoot 开始计时播放）
  try { draw(Date.now()); } catch (_) {}
  requestAnimationFrame(loop);
  connectStream();
  if (!S.token) S.status = 'need_pair'; // modal opens after the boot splash finishes (see draw wrapper)
}
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init); else init();
// 调试/自动化预览钩子（仅在 ?debug=1 时暴露，不影响正常使用）
if (/[?&]debug=1/.test(location.search)) window.__SBVM = { get fleet(){return fleet;}, parseSnapshot, S, L, computeLayout, enterPreview, togglePreviewMode, cyclePage, pageTurnWeb, fleetSlideOffsetWeb, trackStarBarWeb, demoSnapshot, powerOn, bottomShowsStartWeb, applySeatIdentityWeb, leavingWaitWeb, tickLeavingWeb, seatLabelIdentityWeb, classToModelNameWeb, boardingIdentityWeb, refreshBoardWeb, isGroundVehicleWeb, isAvail, boardInfoReadyWeb, normalizeGroundSnapWeb, prepareGroundSnapWeb, resolveGroundActionWeb, btnInfo, heartStoppedWeb, tickBoardClock, cancelBoardWeb, playerPages, playerPageIds, drawGiantMarqueeWeb, drawSpectrumWeb, handlePayloadData, boardWaitingWeb, draw, drawWaitingWeb, drawActionButton, backdropStatic, chevronsFlowWeb, normalizeVehicleClassWeb, normalizeVehicleNameWeb, oneKeyStartWeb, cancelShipStartWeb, pickPowerStartActionWeb, startBoardWeb, drawBoardingWeb, trackPilotPowerMemoryWeb, seatPowerHeldWeb, pilotShipKeyWeb, shipPowerSigWeb, openLinkModal, closeLinkModal, fitLinkPanelScale, saveLink, restoreLink, applyLinkTheme, setPlayerThemeWeb, applyCurrentTheme, initDesktopChrome };
})();
