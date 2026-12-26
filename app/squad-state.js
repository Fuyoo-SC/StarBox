'use strict';
/*
 * StarBox 17.0.6Beta 小队 · 本地状态与身份文件
 * ---------------------------------------------------------------------------
 * 所有状态文件（.pairing / .device-token / .squad-identity.json）统一走 statePath()，
 * 这样集成自测可以在同一台电脑上用 SB_STATE_DIR 多开多个桥接实例而互不干扰。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const CONTROL_RE = /[\u0000-\u001F\u007F-\u009F]+/g;

function stateDir() {
  return process.env.SB_STATE_DIR ? path.resolve(process.env.SB_STATE_DIR) : __dirname;
}
function statePath(name) {
  return path.join(stateDir(), name);
}
function ensureStateDir() {
  try { fs.mkdirSync(stateDir(), { recursive: true }); } catch (_) {}
}

/** 去控制字符、合并空白、截断。 */
function cleanText(value, maxLen) {
  let s = String(value == null ? '' : value).replace(CONTROL_RE, ' ');
  s = s.replace(/\s+/g, ' ').trim();
  const max = Number(maxLen) || 24;
  if (s.length > max) s = s.slice(0, max).trim();
  return s;
}

function randomHex(bytes) {
  return crypto.randomBytes(bytes || 4).toString('hex');
}
function genHostId() { return 'h_' + randomHex(4); }
function genMemberId() { return 'm_' + randomHex(4); }
function genNonce() { return randomHex(12); }

// 去掉容易看错的 0 / O / 1 / I
const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function genRoomId() {
  let s = '';
  for (let i = 0; i < 4; i++) s += ROOM_ALPHABET[crypto.randomInt(0, ROOM_ALPHABET.length)];
  return 'SQ-' + s;
}
function genCode() {
  return String(crypto.randomInt(0, 1000000)).padStart(6, '0');
}

const ID_RE = /^[hm]_[0-9a-f]{8}$/;
function isValidId(id, role) {
  if (!ID_RE.test(String(id || ''))) return false;
  if (role === 'host') return String(id).startsWith('h_');
  if (role === 'member') return String(id).startsWith('m_');
  return true;
}

const IDENTITY_NAME = '.squad-identity.json';
let _identityCache = null;
let _identityCachePath = '';

function defaultIdentity() {
  return {
    hostId: genHostId(),
    memberId: genMemberId(),
    alias: '',
    relay: '',
    // v2：位置始终共享（identity.shareLocation 仅为兼容旧文件保留字段，恒为 true）
    shareLocation: true,
    squadVoiceAlerts: true,
  };
}

function identityFile() {
  return statePath(IDENTITY_NAME);
}

function normalizeIdentity(raw) {
  const def = defaultIdentity();
  const out = defaultIdentity();
  if (raw && typeof raw === 'object') {
    if (ID_RE.test(String(raw.hostId || '')) && String(raw.hostId).startsWith('h_')) out.hostId = raw.hostId;
    if (ID_RE.test(String(raw.memberId || '')) && String(raw.memberId).startsWith('m_')) out.memberId = raw.memberId;
    out.alias = cleanText(raw.alias, 24);
    out.relay = cleanRelay(raw.relay);
    // v2：旧 identity 文件里 shareLocation=false 也不再生效，位置始终共享
    out.shareLocation = true;
    if (typeof raw.squadVoiceAlerts === 'boolean') out.squadVoiceAlerts = raw.squadVoiceAlerts;
    else out.squadVoiceAlerts = def.squadVoiceAlerts;
  }
  return out;
}

/** 中继地址只接受 "host:port"（IPv4 或主机名），空串表示不使用。 */
function cleanRelay(value) {
  const s = String(value == null ? '' : value).trim();
  if (!s) return '';
  const m = s.match(/^([A-Za-z0-9.\-]{1,64}):(\d{1,5})$/);
  if (!m) return '';
  const port = Number(m[2]);
  if (!(port > 0 && port < 65536)) return '';
  return m[1] + ':' + port;
}

function loadIdentity() {
  const file = identityFile();
  if (_identityCache && _identityCachePath === file) return _identityCache;
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { raw = null; }
  const id = normalizeIdentity(raw);
  const same = raw && raw.hostId === id.hostId && raw.memberId === id.memberId;
  _identityCache = id;
  _identityCachePath = file;
  if (!same) saveIdentity(id);
  return id;
}

function saveIdentity(id) {
  const file = identityFile();
  const clean = normalizeIdentity(id);
  ensureStateDir();
  try {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(clean, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (_) {
    try { fs.writeFileSync(file, JSON.stringify(clean, null, 2) + '\n', { mode: 0o600 }); } catch (_) {}
  }
  _identityCache = clean;
  _identityCachePath = file;
  return clean;
}

function updateIdentity(patch) {
  const cur = Object.assign({}, loadIdentity());
  if (patch && typeof patch === 'object') {
    if (Object.prototype.hasOwnProperty.call(patch, 'alias')) cur.alias = cleanText(patch.alias, 24);
    if (Object.prototype.hasOwnProperty.call(patch, 'relay')) cur.relay = cleanRelay(patch.relay);
    // v2：shareLocation 不再可关闭（始终 true）
    cur.shareLocation = true;
    if (Object.prototype.hasOwnProperty.call(patch, 'squadVoiceAlerts')) cur.squadVoiceAlerts = !!patch.squadVoiceAlerts;
  }
  return saveIdentity(cur);
}

function resetIdentityCache() {
  _identityCache = null;
  _identityCachePath = '';
  _radioCache = null;
  _radioCachePath = '';
}

// ---------------------------------------------------------------------------
// v2 对讲机配置（.squad-radio.json，与 identity 同目录；重启保留）
// ---------------------------------------------------------------------------
const RADIO_NAME = '.squad-radio.json';
const RADIO_MODES = ['off', 'vox', 'ptt'];
let _radioCache = null;
let _radioCachePath = '';

function clampVolume(v, def) {
  if (v === null || v === undefined || v === '') return def;
  const n = Number(v);
  if (!Number.isFinite(n)) return def;
  return Math.max(0, Math.min(200, Math.round(n)));
}

function defaultRadio() {
  return { mode: 'off', micOn: true, speakerOn: true, micVolume: 100, speakerVolume: 100, micDevice: '', speakerDevice: '' };
}

function cleanRadioDevice(v) {
  if (v === null || v === undefined) return '';
  const s = String(v).trim();
  if (!s || s.toLowerCase() === 'auto' || s === '-1') return '';
  if (!/^[0-9]{1,4}$/.test(s) && !/^lb-(in|out)$/.test(s)) return '';
  return s;
}

function normalizeRadio(raw) {
  const d = defaultRadio();
  if (!raw || typeof raw !== 'object') return d;
  return {
    mode: RADIO_MODES.includes(raw.mode) ? raw.mode : d.mode,
    micOn: typeof raw.micOn === 'boolean' ? raw.micOn : d.micOn,
    speakerOn: typeof raw.speakerOn === 'boolean' ? raw.speakerOn : d.speakerOn,
    micVolume: clampVolume(raw.micVolume, d.micVolume),
    speakerVolume: clampVolume(raw.speakerVolume, d.speakerVolume),
    micDevice: cleanRadioDevice(raw.micDevice),
    speakerDevice: cleanRadioDevice(raw.speakerDevice),
  };
}

function radioFile() { return statePath(RADIO_NAME); }

function loadRadio() {
  const file = radioFile();
  if (_radioCache && _radioCachePath === file) return Object.assign({}, _radioCache);
  let raw = null;
  try { raw = JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { raw = null; }
  const r = normalizeRadio(raw);
  _radioCache = r;
  _radioCachePath = file;
  return Object.assign({}, r);
}

function saveRadio(radio) {
  const file = radioFile();
  const clean = normalizeRadio(radio);
  ensureStateDir();
  try {
    const tmp = file + '.tmp';
    fs.writeFileSync(tmp, JSON.stringify(clean, null, 2) + '\n', { mode: 0o600 });
    fs.renameSync(tmp, file);
  } catch (_) {
    try { fs.writeFileSync(file, JSON.stringify(clean, null, 2) + '\n', { mode: 0o600 }); } catch (_) {}
  }
  _radioCache = clean;
  _radioCachePath = file;
  return Object.assign({}, clean);
}

function resetRadioCache() {
  _radioCache = null;
  _radioCachePath = '';
}

module.exports = {
  stateDir,
  statePath,
  ensureStateDir,
  cleanText,
  randomHex,
  genHostId,
  genMemberId,
  genNonce,
  genRoomId,
  genCode,
  isValidId,
  cleanRelay,
  loadIdentity,
  saveIdentity,
  updateIdentity,
  resetIdentityCache,
  IDENTITY_NAME,
  RADIO_NAME,
  RADIO_MODES,
  clampVolume,
  cleanRadioDevice,
  defaultRadio,
  normalizeRadio,
  loadRadio,
  saveRadio,
  resetRadioCache,
};