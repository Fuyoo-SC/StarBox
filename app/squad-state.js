'use strict';
// 17.0.6 · 一台星桥一份本地偏好。保留 Beta 文件名和可迁移字段。
// 持久化禁止包含租约、房间码、按键按下状态、发言记录、钱包基准和队员音量。
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const IDENTITY_NAME = '.squad-identity.json';
const RADIO_NAME = '.squad-radio.json';
const RADIO_MODES = ['off', 'vox', 'ptt'];
const STRATEGIES = ['auto', 'desktop', 'remember'];
const CONTROL_RE = /[\u0000-\u001f\u007f-\u009f\u202a-\u202e\u2066-\u2069]+/g;

function stateDir() { return path.resolve(process.env.SB_STATE_DIR || path.join(require('node:os').homedir(),'.starbox'),'squad'); }
function statePath(name) { return path.join(stateDir(), name); }
function ensureStateDir() { fs.mkdirSync(stateDir(), {recursive:true, mode:0o700}); }
function cleanText(value, maxLen = 24) {
  if (typeof value !== 'string' && typeof value !== 'number') return '';
  return Array.from(String(value).replace(CONTROL_RE,' ').replace(/\s+/g,' ').trim()).slice(0,maxLen).join('').trim();
}
function randomHex(bytes = 4) { return crypto.randomBytes(bytes).toString('hex'); }
function genHostId() { return 'h_' + randomHex(); }
function genMemberId() { return 'm_' + randomHex(); }
function genNonce() { return randomHex(12); }
function genRoomId() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return 'SQ-' + Array.from({length:4}, () => chars[crypto.randomInt(chars.length)]).join('');
}
function genCode() { return String(crypto.randomInt(1000000)).padStart(6,'0'); }
function isValidId(id, role) {
  return typeof id === 'string' && /^[hm]_[0-9a-f]{8}$/.test(id)
    && (role !== 'host' || id[0] === 'h') && (role !== 'member' || id[0] === 'm');
}
function cleanRelay(value) {
  if (typeof value !== 'string') return '';
  const m = value.trim().match(/^([A-Za-z0-9][A-Za-z0-9.-]{0,62}):(\d{1,5})$/);
  return m && +m[2] > 0 && +m[2] <= 65535 ? m[1]+':'+Number(m[2]) : '';
}
// 本机凭据不进入邀请、队员列表和日志。每代房间生成不同的复连证明。
function resumeProof(identity,epoch) {
  return crypto.createHmac('sha256',Buffer.from(identity.resumeKey,'hex'))
    .update(JSON.stringify(['starbox-squad-member',identity.memberId,epoch])).digest('hex').slice(0,48);
}
function normalizeIdentity(raw = {}) {
  return {
    schema:2,
    resumeKey:typeof raw.resumeKey === 'string' && /^[a-f0-9]{64}$/.test(raw.resumeKey) ? raw.resumeKey : randomHex(32),
    hostId:isValidId(raw.hostId,'host') ? raw.hostId : genHostId(),
    memberId:isValidId(raw.memberId,'member') ? raw.memberId : genMemberId(),
    alias:cleanText(raw.alias), relay:cleanRelay(raw.relay),
    shareLocation:true, shareIncome:raw.shareIncome !== false, squadVoiceAlerts:raw.squadVoiceAlerts !== false,
  };
}
function clampVolume(v, def = 100) {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(200, Math.round(v))) : def;
}
function cleanRadioDevice(value) {
  const v = String(value ?? '').trim();
  return /^(?:[0-9]{1,5}|lb-(?:in|out))$/.test(v) ? v : '';
}
function validPttKey(value) {
  // 只允许不带修饰键的 KeyboardEvent.code。排除系统操作、菜单导航及刷新键。
  return typeof value === 'string' && /^(?:CapsLock|Space|Key[A-Z]|Digit[0-9]|Numpad(?:[0-9]|Add|Subtract|Multiply|Divide|Decimal)|F(?:[1-4]|[6-9]|10|1[3-9]|2[0-4])|Backquote|Bracket(?:Left|Right)|Backslash|Semicolon|Quote|Comma|Period|Slash|Minus|Equal|Insert|Home|End|PageUp|PageDown|ScrollLock|Pause|Control(?:Left|Right)|Alt(?:Left|Right)|Shift(?:Left|Right))$/.test(value);
}
function normalizeRadio(raw = {}) {
  if (!raw || typeof raw !== 'object') raw = {};
  return {
    schema:2,
    mode:RADIO_MODES.includes(raw.mode) ? raw.mode : 'off',
    micOn:raw.micOn !== false, speakerOn:raw.speakerOn !== false,
    micVolume:clampVolume(raw.micVolume), speakerVolume:clampVolume(raw.speakerVolume),
    micDevice:cleanRadioDevice(raw.micDevice), speakerDevice:cleanRadioDevice(raw.speakerDevice),
    micDeviceLabel:cleanText(raw.micDeviceLabel,120), speakerDeviceLabel:cleanText(raw.speakerDeviceLabel,120),
    strategy:STRATEGIES.includes(raw.strategy) ? raw.strategy : 'auto',
    remembered:['desktop','phone'].includes(raw.remembered) ? raw.remembered : '',
    rememberedPhone:typeof raw.rememberedPhone === 'string' && /^[a-f0-9]{64}$/.test(raw.rememberedPhone) ? raw.rememberedPhone : '',
    pttKey:validPttKey(raw.pttKey) ? raw.pttKey : 'CapsLock',
  };
}
function defaultRadio() { return normalizeRadio(); }

// 原子替换。写盘失败不得更新缓存或退化为直接覆盖原文件。
function writeAtomic(file, value) {
  fs.mkdirSync(path.dirname(file), {recursive:true,mode:0o700});
  const tmp = file + '.' + randomHex(8) + '.tmp';
  let fd;
  try {
    fd = fs.openSync(tmp, 'wx', 0o600);
    fs.writeFileSync(fd, JSON.stringify(value,null,2)+'\n', 'utf8');
    fs.fsyncSync(fd);
    fs.closeSync(fd);
    fd = undefined;
    fs.renameSync(tmp,file);
  } finally {
    if (fd !== undefined) try { fs.closeSync(fd); } catch {}
    try { fs.unlinkSync(tmp); } catch {}
  }
}
function createStore(dir = stateDir(), writer = writeAtomic) {
  const root = path.resolve(dir);
  const warnings = new Set();
  const cache = new Map();
  const damaged = new Set();
  const file = name => path.join(root,name);
  function load(name, normalize) {
    if (cache.has(name)) return {...cache.get(name)};
    let raw = {}, fresh = false;
    try {
      raw = JSON.parse(fs.readFileSync(file(name),'utf8').replace(/^\uFEFF/,''));
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('invalid');
    } catch (err) {
      fresh = err.code === 'ENOENT';
      raw = {};
      if (!fresh) {
        damaged.add(name);
        warnings.add('小队配置无法读取，已保留原文件，请确认设置后保存');
        if (name === IDENTITY_NAME) raw.shareIncome = false;
      }
    }
    if (name === RADIO_NAME && raw.pttKey !== undefined && !validPttKey(raw.pttKey)) warnings.add('原按住说话快捷键无效，已恢复 CapsLock');
    const clean = normalize(raw);
    cache.set(name,clean);
    if (name === IDENTITY_NAME && !damaged.has(name) &&
      (fresh || raw.memberId !== clean.memberId || raw.hostId !== clean.hostId || raw.resumeKey !== clean.resumeKey)) {
      try { writer(file(name),clean); } catch { warnings.add('小队身份暂时无法保存'); }
    }
    return {...clean};
  }
  function save(name, normalize, value) {
    const clean = normalize(value);
    if (damaged.has(name)) {
      fs.copyFileSync(file(name),file(name)+'.invalid-'+randomHex(8),fs.constants.COPYFILE_EXCL);
    }
    writer(file(name),clean);
    cache.set(name,clean);
    damaged.delete(name);
    return {...clean};
  }
  return {
    loadIdentity:()=>load(IDENTITY_NAME,normalizeIdentity),
    saveIdentity:v=>save(IDENTITY_NAME,normalizeIdentity,v),
    updateIdentity:patch=>save(IDENTITY_NAME,normalizeIdentity,{...load(IDENTITY_NAME,normalizeIdentity),...patch}),
    loadRadio:()=>load(RADIO_NAME,normalizeRadio),
    saveRadio:v=>save(RADIO_NAME,normalizeRadio,v),
    warnings:()=>Array.from(warnings),
  };
}
let shared, sharedDir;
function defaultStore() {
  if (!shared || sharedDir !== stateDir()) { sharedDir = stateDir(); shared = createStore(sharedDir); }
  return shared;
}
function resetIdentityCache() { shared = null; }
module.exports = {
  stateDir,statePath,resumeProof,ensureStateDir,cleanText,randomHex,genHostId,genMemberId,genNonce,genRoomId,genCode,
  isValidId,cleanRelay,clampVolume,cleanRadioDevice,defaultRadio,normalizeRadio,validPttKey,
  createStore,writeAtomic,IDENTITY_NAME,RADIO_NAME,RADIO_MODES,STRATEGIES,
  loadIdentity:()=>defaultStore().loadIdentity(),saveIdentity:x=>defaultStore().saveIdentity(x),
  updateIdentity:x=>defaultStore().updateIdentity(x),loadRadio:()=>defaultStore().loadRadio(),saveRadio:x=>defaultStore().saveRadio(x),
  resetIdentityCache,resetRadioCache:resetIdentityCache,
};
