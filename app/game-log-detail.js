'use strict';
/*
 * StarBox 17.0.7 · Game.log 条目化解析（APK「通缉键 → 游戏日志」面板的数据源）。
 *
 * 与 game-log.js 同一隐私立场：只返回派生条目（启动 / 玩家登录 / 游戏加载 / 加入分片 /
 * 游玩时长），绝不返回原始日志行、账号 id、坐标、IP 或聊天。文件参数只接受 LIVE 根的
 * Game.log 与 logbackups 目录内真实存在的 .log 文件名（白名单解析，无路径穿越）。
 *
 * 条目类型（kind）与呈现：
 *   launch   「游戏启动」  <时间戳> Build 13468xxx
 *   login    「玩家 XXX 登录」 <时间戳>
 *   load     「游戏加载（X 模式）」 用时 N 秒（Loading screen closed after）
 *   joinpu   「加入 PU 分片」 shard 名
 *   duration 「游玩时长」  本会话 start → quit（或文件末尾）的时间差
 */
const fs = require('node:fs');
const path = require('node:path');
const { locateLog } = require('./game-log');

const MAX_BYTES = 4 * 1024 * 1024;
const MAX_ENTRIES = 400;
const CACHE_MS = 10000;

let cachedKey = '';
let cachedAt = 0;
let cachedValue = null;

function isoTime(raw) {
  const n = Date.parse(String(raw || ''));
  return Number.isFinite(n) ? new Date(n).toISOString() : '';
}

/** LIVE 目录（Game.log 所在目录），找不到返回 ''。 */
function liveDir() {
  try {
    const f = locateLog();
    return f ? path.dirname(f) : '';
  } catch (_) { return ''; }
}

/** 读文件（utf8，超过上限只取尾部）。 */
function readTail(file) {
  try {
    const st = fs.statSync(file);
    if (!st.isFile() || st.size <= 0) return { text: '', at: 0 };
    const start = Math.max(0, st.size - MAX_BYTES);
    const length = st.size - start;
    const buf = Buffer.alloc(length);
    const fd = fs.openSync(file, 'r');
    try { fs.readSync(fd, buf, 0, length, start); } finally { fs.closeSync(fd); }
    return { text: buf.toString('utf8'), at: st.mtimeMs };
  } catch (_) { return { text: '', at: 0 }; }
}

/** 可选日志文件列表：当前 Game.log + logbackups 里的备份，按修改时间倒序（新→旧）。 */
function listLogs() {
  const dir = liveDir();
  const out = [];
  if (!dir) return out;
  try {
    const cur = path.join(dir, 'Game.log');
    const st = fs.statSync(cur);
    if (st.isFile()) out.push({ name: 'Game.log', label: 'Game.log · 当前会话', mtime: st.mtimeMs, size: st.size });
  } catch (_) {}
  try {
    const backups = fs.readdirSync(path.join(dir, 'logbackups'), { withFileTypes: true })
      .filter(e => e.isFile() && /\.log$/i.test(e.name))
      .map(e => {
        const f = path.join(dir, 'logbackups', e.name);
        const st = fs.statSync(f);
        return { name: e.name, label: e.name, mtime: st.mtimeMs, size: st.size };
      });
    out.push(...backups);
  } catch (_) {}
  out.sort((a, b) => b.mtime - a.mtime);
  return out.slice(0, 40);
}

/** 白名单解析：name 只允许 LIVE 根的 Game.log 或 logbackups 内真实存在的 .log 文件名；否则 ''。 */
function resolveLog(name) {
  const raw = String(name || '').trim();
  // 路径穿越防御：文件名不含斜杠 / .. / 控制字符；再对实际文件做存在性校验
  if (!raw || !/\.log$/i.test(raw) || /[\\/]|\.\.|[\u0000-\u001f]/.test(raw)) return '';
  const dir = liveDir();
  if (!dir) return '';
  const cand = raw === 'Game.log' ? path.join(dir, 'Game.log') : path.join(dir, 'logbackups', raw);
  try { return fs.statSync(cand).isFile() ? cand : ''; } catch (_) { return ''; }
}

/** 解析一个日志文本为按时间升序的条目列表。 */
function parseEntries(text) {
  const entries = [];
  const push = e => { if (entries.length < MAX_ENTRIES) entries.push(e); };
  let sessionStartAt = 0;
  let sessionEndAt = 0;
  let build = '';
  let lastAt = 0;
  for (const rawLine of String(text || '').split(/\r?\n/)) {
    if (!rawLine || entries.length >= MAX_ENTRIES) continue;
    const tm = rawLine.match(/^<([^>]+)>/);
    const at = tm ? isoTime(tm[1]) : '';
    if (at) lastAt = Date.parse(at);
    let m;
    if ((m = rawLine.match(/BackupNameAttachment="\s*Build\((\d+)\)/))) {
      build = m[1];
      continue;
    }
    if (/Log started on/.test(rawLine)) {
      sessionStartAt = at ? Date.parse(at) : 0;
      push({ kind: 'launch', at, build, text: '游戏启动' });
      continue;
    }
    if ((m = rawLine.match(/\[HubAuth\] Authentication \{success\} : name\[([^\]]+)\]/))) {
      push({ kind: 'login', at, player: m[1], text: '玩家 ' + m[1] + ' 登录' });
      continue;
    }
    if ((m = rawLine.match(/Loading screen for\s+(.+?)\s*:\s*([A-Za-z0-9_]+)\s+closed after\s+([\d.]+)\s+seconds/))) {
      const name = m[1].trim();
      // 前端菜单等内部加载不是地点，同样给出模式与用时（面板可自行筛掉 Frontend_Main）
      push({ kind: 'load', at, name, mode: m[2], seconds: Math.round(parseFloat(m[3]) * 100) / 100,
        text: '游戏加载 · ' + name + '（模式：' + m[2] + '）' });
      continue;
    }
    if ((m = rawLine.match(/<Join PU>.*?shard\[([^\]]+)\]/i))) {
      push({ kind: 'joinpu', at, shard: m[1], text: '加入 PU 分片 ' + m[1] });
      continue;
    }
    if (/SystemQuit CSystem::Quit invoked/.test(rawLine) || /CGame::OnDisconnected Client quitting game/.test(rawLine)) {
      sessionEndAt = at ? Date.parse(at) : lastAt;
      const startAt = sessionStartAt > 0 ? sessionStartAt : sessionEndAt;
      if (sessionEndAt > startAt) {
        push({ kind: 'duration', at, seconds: Math.round((sessionEndAt - startAt) / 1000),
          text: '游玩时长 ' + humanDuration(sessionEndAt - startAt) });
      }
    }
  }
  // 当前 Game.log（会话仍在跑、无退出行）：用文件内最后一条日志时间补一条进行中的时长
  if (sessionStartAt > 0 && !entries.some(e => e.kind === 'duration') && lastAt > sessionStartAt) {
    push({ kind: 'duration', at: new Date(lastAt).toISOString(), seconds: Math.round((lastAt - sessionStartAt) / 1000),
      text: '游玩时长 ' + humanDuration(lastAt - sessionStartAt) });
  }
  entries.sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
  return entries;
}

function humanDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), r = s % 60;
  return h + ' 小时 ' + m + ' 分钟 ' + r + ' 秒';
}

/**
 * 面板数据快照：{ok, installPath, current, files:[{name,label,mtime,size}], entries}。
 * opts.file 缺省 = 当前 Game.log；opts.refresh=true 时绕过缓存强读。
 */
function entriesSnapshot(opts = {}) {
  const enabled = opts.enabled !== false;
  const list = listLogs();
  const fallback = {
    ok: true, available: false, disabled: !enabled, installPath: liveDir(), current: '',
    files: list.map(f => ({ name: f.name, label: f.label, mtime: new Date(f.mtime).toISOString(), size: f.size })),
    entries: [], note: enabled ? '未找到游戏日志：请确认星桥能定位 SC 安装路径（LIVE 目录）' : '演示模式不读取本机日志',
  };
  if (!enabled) return fallback;
  const want = opts.file && String(opts.file).trim() ? String(opts.file).trim() : (list[0] ? list[0].name : '');
  if (!want) return fallback;
  const key = want + (opts.refresh ? ':r' : '');
  const now = Date.now();
  if (cachedValue && key === cachedKey && !opts.refresh && now - cachedAt < CACHE_MS) return cachedValue;
  const file = resolveLog(want);
  if (!file) return fallback;
  const { text } = readTail(file);
  const value = {
    ok: true, available: true, installPath: liveDir(), current: want,
    files: list.map(f => ({ name: f.name, label: f.label, mtime: new Date(f.mtime).toISOString(), size: f.size })),
    entries: parseEntries(text),
    note: '只读派生条目；不包含原始日志行、账号、坐标或聊天。',
  };
  cachedKey = key; cachedAt = now; cachedValue = value;
  return value;
}

module.exports = { entriesSnapshot, listLogs, liveDir, parseEntries };