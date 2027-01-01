'use strict';
/*
 * 语音助手扩展包：合并进基础桥接的可选模块管理。
 * 负责安装/卸载/调整状态、faster-whisper 识别 worker、大模型纠错、电脑模型扫描/下载、远端声纹注册/校验；
 * 另含 Star-80：动作模型（core）/ 文本包（asr）按需下载、解包、常驻 worker 推理与转写。
 * 接口都在 server.js 设备鉴权之后调用，沿用 8787 单端口。
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const http = require('http');
const https = require('https');
const { spawn } = require('child_process');
const readline = require('readline');
const llm = require('./llm_client');

// 报错文案不暴露 IP（APK/星桥界面直接显示）
function scrubIp(v) {
  let s = String(v == null ? '' : v);
  s = s.replace(/https?:\/\/(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?/gi, '服务器');
  s = s.replace(/(?<![0-9A-Za-z])(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?(?![0-9A-Za-z])/g, '服务器');
  return s;
}
const PACK_DIR = __dirname;
const APP_DIR = path.join(PACK_DIR, '..');
const CORE_DIR = path.join(APP_DIR, '..');
const VOICE_DIR = path.join(CORE_DIR, 'voice');
// Alpha 83 内置 Python 3.13；测试可用 SB_STAR_PYTHON 覆盖
const PYTHON = process.env.SB_STAR_PYTHON
  ? path.resolve(process.env.SB_STAR_PYTHON)
  : path.join(VOICE_DIR, 'runtime', 'python', 'python.exe');
// Alpha 83 的第三方包在 runtime/python/Lib/site-packages（v58 是 runtime/site-packages）
const SITE_PKGS = path.join(VOICE_DIR, 'runtime', 'python', 'Lib', 'site-packages');
const MODELS_DIR = path.join(VOICE_DIR, 'models');
const VENDOR_DIR = path.join(PACK_DIR, 'vendor');
const STATE_FILE = path.join(PACK_DIR, 'state.json');
const CONFIG_FILE = path.join(PACK_DIR, 'config.json');
const ASSISTANT_FILE = path.join(PACK_DIR, 'assistant.json');
const VP_DIR = path.join(PACK_DIR, 'voiceprints');
const VP_FILE = path.join(VP_DIR, 'owner.json');
const ASR_SCRIPT = path.join(PACK_DIR, 'asr_worker.py');
const SPK_SCRIPT = path.join(PACK_DIR, 'speaker_worker.py');
const SPEAKER_MODEL = path.join(MODELS_DIR, 'speaker', '3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx');
const VERSION = '1.0';
const DOWNLOAD_WHITELIST = ['small', 'medium'];

// ---------------------------------------------------------------- Star-80 路径/常量
const STAR_DIR = process.env.SB_STAR_HOME ? path.resolve(process.env.SB_STAR_HOME) : path.join(PACK_DIR, 'star');
const STAR_EXPORTED = path.join(STAR_DIR, 'exported');
const STAR_ASR = path.join(STAR_DIR, 'asr');
const STAR_VENDOR = path.join(STAR_DIR, 'vendor');
const STAR_TMP = path.join(STAR_DIR, '.tmp');
const STAR_STATE_FILE = path.join(STAR_DIR, 'state.json');
const STAR_PACKS_FILE = path.join(PACK_DIR, 'star_packs.json');
// 默认从镜像库 Release 按需下载 Star-80 模型包，可用 SB_STAR_PACK_BASE_URL / body.baseUrl 覆盖
const DEFAULT_STAR_PACK_BASE_URL = 'https://github.com/Chinese-Ma/StarBox/releases/download/v17.0.6-Alpha1260101_1/';
const STAR_WORKER = path.join(PACK_DIR, 'star_worker.py');
const ASR_LITE_WORKER = path.join(PACK_DIR, 'asr_lite_worker.py');
const STAR_EXTRACT = path.join(PACK_DIR, 'star_pack_extract.py');
const STAR_ACTION_COUNT = 80;
const STAR_MIN_BYTES = 4800;    // 150 ms * 32 B/ms
const STAR_MAX_BYTES = 480000;  // 15 s * 32 B/ms

const DEFAULT_CONFIG = {
  model: 'base', threads: 4, beamSize: 1, language: 'zh',
  hotwordsOn: true, hotwords: [], promptExtra: '',
  voiceprint: { threshold: 0.55 }
};
const DEFAULT_ASSISTANT = {
  mode: 'off', baseUrl: '', model: '', apiKey: '', timeoutMs: 6000
};

let installed = false;
let config = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
let assistant = JSON.parse(JSON.stringify(DEFAULT_ASSISTANT));
let download = null;
let vpSessions = new Map();

// Star 运行时状态（download 单独命名，避免和旧 whisper 模型下载混淆）
let starDownload = null;
let starInstalling = false;
let starLastError = '';
let starShuttingDown = false;

function newWorker() {
  return {
    proc: null, script: '', pending: new Map(), nextId: 1, ready: false, lastError: '', logTail: '',
    warmPromise: null, info: null, peakRssMB: 0
  };
}
const asrW = newWorker();
const spkW = newWorker();
const starW = newWorker();
const asrLiteW = newWorker();

function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (_) { return fallback; }
}
function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2));
  fs.renameSync(tmp, file);
}
function rmrf(p) {
  try { fs.rmSync(p, { recursive: true, force: true }); } catch (_) {}
}
function ensureDir(dir) {
  fs.mkdirSync(dir, { recursive: true });
}
function mergeConfig(raw) {
  const c = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  if (raw && typeof raw === 'object') {
    if (typeof raw.model === 'string' && raw.model) c.model = raw.model;
    if (Number.isFinite(Number(raw.threads))) c.threads = Math.max(1, Math.min(8, Math.round(Number(raw.threads))));
    if (Number.isFinite(Number(raw.beamSize))) c.beamSize = Math.max(1, Math.min(5, Math.round(Number(raw.beamSize))));
    if (typeof raw.language === 'string' && raw.language) c.language = raw.language;
    if (typeof raw.hotwordsOn === 'boolean') c.hotwordsOn = raw.hotwordsOn;
    if (Array.isArray(raw.hotwords)) c.hotwords = raw.hotwords.filter(x => typeof x === 'string').map(x => x.trim()).filter(Boolean).slice(0, 200);
    if (typeof raw.promptExtra === 'string') c.promptExtra = raw.promptExtra.slice(0, 300);
    if (raw.voiceprint && typeof raw.voiceprint === 'object') {
      const th = Number(raw.voiceprint.threshold);
      if (Number.isFinite(th)) c.voiceprint.threshold = Math.max(0.3, Math.min(0.9, th));
    }
  }
  return c;
}
function mergeAssistant(raw) {
  const a = JSON.parse(JSON.stringify(DEFAULT_ASSISTANT));
  if (raw && typeof raw === 'object') {
    if (['off', 'correct', 'assistant'].includes(raw.mode)) a.mode = raw.mode;
    if (typeof raw.baseUrl === 'string') a.baseUrl = raw.baseUrl.trim().slice(0, 300);
    if (typeof raw.model === 'string') a.model = raw.model.trim().slice(0, 120);
    if (typeof raw.apiKey === 'string') a.apiKey = raw.apiKey.trim();
    if (Number.isFinite(Number(raw.timeoutMs))) a.timeoutMs = Math.max(1000, Math.min(15000, Math.round(Number(raw.timeoutMs))));
  }
  return a;
}

function loadAll() {
  const st = readJson(STATE_FILE, null);
  installed = !!(st && st.installed === true);
  config = mergeConfig(readJson(CONFIG_FILE, null));
  assistant = mergeAssistant(readJson(ASSISTANT_FILE, null));
}
loadAll();

function scanModels() {
  const out = [];
  try {
    for (const name of fs.readdirSync(MODELS_DIR)) {
      if (name === 'speaker') continue;
      const dir = path.join(MODELS_DIR, name);
      try {
        const bin = path.join(dir, 'model.bin');
        if (!fs.statSync(dir).isDirectory() || !fs.existsSync(bin)) continue;
        out.push({ name, sizeMB: Math.round(fs.statSync(bin).size / 1048576) });
      } catch (_) {}
    }
  } catch (_) {}
  out.sort((a, b) => (a.name === 'base' ? -1 : b.name === 'base' ? 1 : a.name.localeCompare(b.name)));
  return out;
}

function prereqs() {
  const models = scanModels().map(m => m.name);
  return {
    python: fs.existsSync(PYTHON),
    fasterWhisper: fs.existsSync(path.join(SITE_PKGS, 'faster_whisper', '__init__.py')),
    models,
    speakerRuntime: fs.existsSync(path.join(VENDOR_DIR, 'sherpa_onnx', '__init__.py')),
    speakerModel: fs.existsSync(SPEAKER_MODEL)
  };
}

function vpOwner() {
  const o = readJson(VP_FILE, null);
  if (!o || !Array.isArray(o.embedding) || !o.embedding.length) return null;
  return o;
}

function vpSummary() {
  const o = vpOwner();
  return {
    enrolled: !!o,
    name: o ? (o.name || 'owner') : '',
    dim: o ? o.dim : 0,
    updatedAt: o ? o.updatedAt : 0,
    threshold: config.voiceprint.threshold,
    model: o ? (o.model || 'campplus') : ''
  };
}

function status() {
  const pr = prereqs();
  const cfg = JSON.parse(JSON.stringify(config));
  const llmCfg = {
    mode: assistant.mode,
    configured: !!(assistant.baseUrl && assistant.model),
    baseUrl: assistant.baseUrl,
    model: assistant.model,
    timeoutMs: assistant.timeoutMs
  };
  return {
    ok: true,
    pack: '语音助手扩展包',
    version: VERSION,
    installed,
    prereq: pr,
    models: scanModels(),
    model: config.model,
    config: cfg,
    llm: llmCfg,
    voiceprint: vpSummary(),
    voiceprintRuntime: !!(pr.speakerRuntime && pr.speakerModel),
    asrReady: !!(asrW.proc && asrW.ready),
    speakerReady: !!(spkW.proc && spkW.ready),
    busy: asrW.pending.size > 0,
    lastError: asrW.lastError || spkW.lastError || '',
    download: download,
    endpoints: { transcribe: '/api/assistant/transcribe' }
  };
}

// ---------------------------------------------------------------- workers
function workerEnvFor(script) {
  if (script === STAR_WORKER || script === ASR_LITE_WORKER) {
    const cur = process.env.PYTHONPATH ? path.delimiter + process.env.PYTHONPATH : '';
    return {
      SB_STAR_MODEL_DIR: STAR_EXPORTED,
      SB_STAR_ASR_DIR: STAR_ASR,
      SB_STAR_VENDOR_DIR: STAR_VENDOR,
      PYTHONPATH: STAR_VENDOR + cur
    };
  }
  return null;
}

function spawnWorker(w, script) {
  if (w.proc && !w.proc.killed && w.script === script) return;
  if (w.proc && !w.proc.killed) stopWorker(w);
  if (!fs.existsSync(PYTHON)) throw new Error('missing_python');
  const extra = workerEnvFor(script);
  const env = {
    ...process.env,
    PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1',
    SB_CORE_DIR: CORE_DIR, HF_HUB_OFFLINE: '1',
    ...(extra || {})
  };
  const proc = spawn(PYTHON, ['-u', script], { cwd: PACK_DIR, env, windowsHide: true });
  w.proc = proc;
  w.script = script;
  w.ready = false;
  w.lastError = '';
  w.logTail = '';
  w.info = null;
  const rl = readline.createInterface({ input: proc.stdout });
  rl.on('line', (line) => {
    let msg;
    try { msg = JSON.parse(line); } catch (_) { return; }
    if (msg.event) return;
    const id = msg.id;
    if (id == null) return;
    const p = w.pending.get(id);
    if (!p) return;
    w.pending.delete(id);
    clearTimeout(p.timer);
    if (msg.ok === false) {
      const err = new Error(msg.error || msg.message || 'worker_error');
      err.payload = msg;
      p.reject(err);
    } else {
      // 带 ready 字段的（如 star status）以它为准，其余成功响应视为就绪
      if (typeof msg.ready === 'boolean') w.ready = msg.ready; else w.ready = true;
      if (Number.isFinite(Number(msg.peakRssMB))) w.peakRssMB = Number(msg.peakRssMB);
      p.resolve(msg);
    }
  });
  proc.stderr.on('data', (d) => {
    const s = String(d || '');
    w.logTail = (w.logTail + s).slice(-4000);
    if (/Traceback|Error|Exception/i.test(s)) w.lastError = s.trim().split(/\r?\n/).slice(-1)[0].slice(0, 300);
  });
  proc.on('error', (e) => {
    w.lastError = String(e && e.message || e);
    if (w.proc !== proc) return;
    for (const [, p] of w.pending) { clearTimeout(p.timer); p.reject(new Error('worker_exited')); }
    w.pending.clear();
    w.proc = null; w.script = ''; w.ready = false; w.info = null;
  });
  proc.on('exit', () => {
    if (w.proc !== proc) return;
    for (const [, p] of w.pending) { clearTimeout(p.timer); p.reject(new Error('worker_exited')); }
    w.pending.clear();
    w.proc = null; w.script = ''; w.ready = false; w.info = null;
  });
  try { proc.stdin.on('error', () => {}); } catch (_) {}
}

function stopWorker(w) {
  for (const [, p] of w.pending) { clearTimeout(p.timer); p.reject(new Error('worker_stopped')); }
  w.pending.clear();
  w.warmPromise = null;
  const proc = w.proc;
  w.proc = null; w.ready = false; w.script = ''; w.info = null;
  if (!proc) return Promise.resolve();
  return new Promise((resolve) => {
    let done = false;
    const fin = () => { if (done) return; done = true; resolve(); };
    try { proc.once('exit', fin); } catch (_) {}
    if (proc.exitCode !== null && proc.exitCode !== undefined) { fin(); return; }
    try { proc.kill(); } catch (_) { fin(); return; }
    const t = setTimeout(fin, 1500);
    if (t.unref) t.unref();
  });
}

function rpc(w, script, cmd, args, timeoutMs) {
  return new Promise((resolve, reject) => {
    try { spawnWorker(w, script); } catch (e) { reject(e); return; }
    const id = w.nextId++;
    const timer = setTimeout(() => {
      w.pending.delete(id);
      w.lastError = 'worker_timeout:' + cmd;
      reject(new Error('worker_timeout'));
    }, timeoutMs || 15000);
    w.pending.set(id, { resolve, reject, timer });
    try {
      w.proc.stdin.write(JSON.stringify(Object.assign({ id, cmd }, args || {})) + '\n');
    } catch (e) {
      clearTimeout(timer);
      w.pending.delete(id);
      reject(e);
    }
  });
}

function warmAsr() {
  const args = { model: config.model, threads: config.threads };
  rpc(asrW, ASR_SCRIPT, 'warmup', args, 30000).then(() => { asrW.ready = true; }).catch((e) => {
    asrW.lastError = String(e && e.message || e);
  });
}
function warmSpeaker() {
  rpc(spkW, SPK_SCRIPT, 'warmup', { threads: 2 }, 15000).then(() => { spkW.ready = true; }).catch((e) => {
    spkW.lastError = String(e && e.message || e);
  });
}

// ---------------------------------------------------------------- voiceprint math
function norm(v) {
  let s = 0;
  for (const x of v) s += x * x;
  s = Math.sqrt(s) || 1;
  return v.map(x => x / s);
}
function cosine(a, b) {
  if (!a || !b || a.length !== b.length) return -1;
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
}
async function embedPcm(pcmB64) {
  const r = await rpc(spkW, SPK_SCRIPT, 'embed', { pcm: pcmB64, threads: 2 }, 10000);
  if (!r || !Array.isArray(r.embedding)) throw new Error('speaker_bad_result');
  return { emb: norm(r.embedding.map(Number)), dim: r.dim };
}

// ---------------------------------------------------------------- old model download
function downloadFile(url, dest, st, redirects) {
  return new Promise((resolve, reject) => {
    const mod = /^https:/i.test(url) ? https : http;
    const req = mod.get(url, { timeout: 30000 }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && (redirects || 0) < 6) {
        res.resume();
        const next = new URL(res.headers.location, url).toString();
        resolve(downloadFile(next, dest, st, (redirects || 0) + 1));
        return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error('http_' + res.statusCode)); return; }
      const total = Number(res.headers['content-length'] || 0);
      st.total = total || st.total;
      const tmp = dest + '.part';
      const out = fs.createWriteStream(tmp);
      let got = 0;
      res.on('data', (c) => { got += c.length; st.received = got; });
      res.pipe(out);
      out.on('finish', () => { out.close(() => { try { fs.renameSync(tmp, dest); } catch (_) {} resolve(); }); });
      out.on('error', reject);
      res.on('error', reject);
    });
    req.on('timeout', () => { try { req.destroy(); } catch (_) {} reject(new Error('timeout')); });
    req.on('error', reject);
  });
}

function startModelDownload(name) {
  const files = ['config.json', 'model.bin', 'tokenizer.json', 'vocabulary.txt'];
  const base = (process.env.SB_HF_ENDPOINT || 'https://hf-mirror.com').replace(/\/+$/, '');
  const destDir = path.join(MODELS_DIR, name);
  download = { model: name, active: true, file: '', received: 0, total: 0, error: '', done: false };
  const st = download;
  (async () => {
    try {
      fs.mkdirSync(destDir, { recursive: true });
      for (const f of files) {
        st.file = f; st.received = 0; st.total = 0;
        const url = base + '/Systran/faster-whisper-' + name + '/resolve/main/' + f;
        await downloadFile(url, path.join(destDir, f), st, 0);
      }
      st.active = false; st.done = true; st.file = '';
    } catch (e) {
      st.active = false; st.error = String(e && e.message || e);
    }
  })();
  return st;
}

// ================================================================ Star-80
function starCoreInstalled() {
  try {
    if (!fs.existsSync(path.join(STAR_EXPORTED, 'star_command_action_meta.json'))) return false;
    return fs.existsSync(path.join(STAR_EXPORTED, 'star_command_action.int8.onnx')) ||
      fs.existsSync(path.join(STAR_EXPORTED, 'star_command_action.onnx'));
  } catch (_) { return false; }
}
function starAsrInstalled() {
  for (const base of [path.join(STAR_ASR, 'paraformer-zh'), STAR_ASR]) {
    if (fs.existsSync(path.join(base, 'model.int8.onnx')) && fs.existsSync(path.join(base, 'tokens.txt'))) return true;
  }
  return false;
}
function asrFileInfo() {
  const base = fs.existsSync(path.join(STAR_ASR, 'paraformer-zh')) ? path.join(STAR_ASR, 'paraformer-zh') : STAR_ASR;
  const sizeOf = (p) => { try { return fs.statSync(p).size; } catch (_) { return 0; } };
  const modelBytes = sizeOf(path.join(base, 'model.int8.onnx')) || sizeOf(path.join(base, 'model.onnx'));
  const tokensBytes = sizeOf(path.join(base, 'tokens.txt'));
  const punctBytes = sizeOf(path.join(STAR_ASR, 'punct-zh', 'model.int8.onnx')) ||
    sizeOf(path.join(STAR_ASR, 'punct-zh', 'model.onnx'));
  return { base, modelBytes, tokensBytes, punctBytes };
}

function findModule(name, dirs) {
  for (const d of dirs) {
    if (!d) continue;
    const p = path.join(d, name);
    try {
      if (fs.existsSync(path.join(p, '__init__.py')) || fs.existsSync(path.join(p, name + '.py'))) return p;
    } catch (_) {}
    try {
      for (const f of fs.readdirSync(d)) {
        if (f.toLowerCase().startsWith(name.toLowerCase() + '.') && /\.(pyd|py|so)$/i.test(f)) return path.join(d, f);
      }
    } catch (_) {}
  }
  return '';
}
function sherpaVersionOf(dirs) {
  for (const d of dirs) {
    if (!d) continue;
    try {
      for (const f of fs.readdirSync(d)) {
        const m = /^sherpa_onnx-([0-9][\w.\-]*)\.dist-info$/i.exec(f);
        if (m) return m[1];
      }
    } catch (_) {}
  }
  return '';
}
function starRuntimeInfo() {
  const dirs = [STAR_VENDOR, VENDOR_DIR, SITE_PKGS];
  const ort = findModule('onnxruntime', dirs);
  const sherpa = findModule('sherpa_onnx', dirs);
  return {
    python: fs.existsSync(PYTHON),
    pythonPath: PYTHON,
    numpy: !!findModule('numpy', dirs),
    onnxruntime: !!ort,
    sherpaOnnx: !!sherpa,
    sherpaVersion: sherpaVersionOf([STAR_VENDOR, VENDOR_DIR, SITE_PKGS]),
    vendorDir: STAR_VENDOR,
    sitePackages: SITE_PKGS
  };
}

function readManifestFile(file) {
  const m = readJson(file, null);
  if (!m || typeof m !== 'object' || !m.packs || typeof m.packs !== 'object') return null;
  return m;
}
// 包清单：app/voice-assistant/star_packs.json 为底；SB_STAR_PACK_DIR 下的 packs.json 可覆盖/补充
function loadStarPacks() {
  const base = readManifestFile(STAR_PACKS_FILE) || { schema: 1, packs: {} };
  const packs = {};
  for (const [k, v] of Object.entries(base.packs)) if (v && typeof v === 'object') packs[k] = { ...v };
  const localDir = process.env.SB_STAR_PACK_DIR ? path.resolve(process.env.SB_STAR_PACK_DIR) : '';
  if (localDir) {
    const lm = readManifestFile(path.join(localDir, 'packs.json'));
    if (lm) for (const [k, v] of Object.entries(lm.packs)) if (v && typeof v === 'object') packs[k] = { ...(packs[k] || {}), ...v };
  }
  return { schema: base.schema || 1, packs };
}
function packEntry(packs, name) {
  const e = packs && packs[name];
  if (!e || typeof e !== 'object') return null;
  return {
    file: typeof e.file === 'string' ? e.file : '',
    sha256: typeof e.sha256 === 'string' ? e.sha256.toLowerCase() : '',
    size: Number(e.size) || 0,
    version: typeof e.version === 'string' ? e.version : ''
  };
}
function packConfigured(e) {
  return !!(e && e.file && !/[\\/]|\.\./.test(e.file) && /^[0-9a-f]{64}$/.test(e.sha256) && e.size > 0);
}

function starStatus() {
  const rt = starRuntimeInfo();
  const coreIn = starCoreInstalled();
  const asrIn = starAsrInstalled();
  const stRaw = readJson(STAR_STATE_FILE, {});
  const st = (stRaw && typeof stRaw === 'object' && !Array.isArray(stRaw)) ? stRaw : {};
  const coreState = (st.core && typeof st.core === 'object') ? st.core : {};
  const asrState = (st.asr && typeof st.asr === 'object') ? st.asr : {};
  const files = [];
  let bytes = 0;
  let actionCount = 0;
  if (coreIn) {
    try {
      for (const f of fs.readdirSync(STAR_EXPORTED)) {
        try {
          const s = fs.statSync(path.join(STAR_EXPORTED, f));
          if (s.isFile()) { files.push(f); bytes += s.size; }
        } catch (_) {}
      }
    } catch (_) {}
    files.sort();
    const meta = readJson(path.join(STAR_EXPORTED, 'star_command_action_meta.json'), null);
    actionCount = meta && Array.isArray(meta.action_ids) ? meta.action_ids.length : 0;
  }
  const asrInfo = asrFileInfo();
  const coreWorkerReady = !!(starW.proc && starW.ready);
  const asrWorkerReady = !!(asrLiteW.proc && asrLiteW.ready);
  return {
    ok: true,
    version: 1,
    core: {
      installed: coreIn,
      ready: coreIn && coreWorkerReady,
      actionCount,
      precision: (starW.info && starW.info.precision) || '',
      modelDir: STAR_EXPORTED,
      files,
      bytes,
      workerReady: coreWorkerReady,
      peakRssMB: starW.peakRssMB || 0,
      version: coreState.version || '',
      installedAt: coreState.installedAt || 0
    },
    asr: {
      installed: asrIn,
      ready: asrIn && asrWorkerReady,
      model: 'paraformer-zh',
      punct: asrInfo.punctBytes > 0,
      modelDir: STAR_ASR,
      modelBytes: asrInfo.modelBytes,
      punctBytes: asrInfo.punctBytes,
      tokensBytes: asrInfo.tokensBytes,
      workerReady: asrWorkerReady,
      peakRssMB: asrLiteW.peakRssMB || 0,
      version: asrState.version || '',
      installedAt: asrState.installedAt || 0
    },
    runtime: rt,
    download: starDownload ? { ...starDownload, error: scrubIp(starDownload.error || '') } : null,
    lastError: scrubIp(starW.lastError || asrLiteW.lastError || starLastError || '')
  };
}

function workerErrText(e) {
  if (!e) return 'worker_error';
  const p = e.payload;
  if (p && typeof p === 'object') return String(p.message || p.error || e.message || 'worker_error');
  return String(e.message || e);
}
function friendlyWorkerErr(e) {
  const t = workerErrText(e);
  if (t === 'worker_timeout') return '模型处理超时';
  if (t === 'worker_exited') return '模型进程异常退出';
  if (t === 'missing_python') return '缺少内置 Python 运行时';
  if (t === 'worker_stopped') return '模型进程已停止';
  if (t === 'worker_error') return '模型进程报错';
  return t;
}

function warmStar() {
  if (starW.warmPromise) return starW.warmPromise;
  if (!fs.existsSync(STAR_WORKER)) return Promise.reject(new Error('missing_worker_script'));
  if (!fs.existsSync(PYTHON)) return Promise.reject(new Error('missing_python'));
  if (!starCoreInstalled()) return Promise.reject(new Error('not_installed'));
  const p = rpc(starW, STAR_WORKER, 'warmup', { model_dir: STAR_EXPORTED, threads: 1, prefer_int8: true }, 30000)
    .then((r) => { starW.ready = true; starW.info = r; starW.lastError = ''; return r; })
    .catch((e) => { starW.lastError = friendlyWorkerErr(e); throw e; })
    .finally(() => { if (starW.warmPromise === p) starW.warmPromise = null; });
  starW.warmPromise = p;
  return p;
}
function warmAsrLite() {
  if (asrLiteW.warmPromise) return asrLiteW.warmPromise;
  if (!fs.existsSync(ASR_LITE_WORKER)) return Promise.reject(new Error('missing_asr_worker'));
  if (!fs.existsSync(PYTHON)) return Promise.reject(new Error('missing_python'));
  if (!starAsrInstalled()) return Promise.reject(new Error('not_installed'));
  const p = rpc(asrLiteW, ASR_LITE_WORKER, 'warmup', { model_dir: STAR_ASR, threads: 2 }, 120000)
    .then((r) => { asrLiteW.ready = true; asrLiteW.info = r; asrLiteW.lastError = ''; return r; })
    .catch((e) => { asrLiteW.lastError = friendlyWorkerErr(e); throw e; })
    .finally(() => { if (asrLiteW.warmPromise === p) asrLiteW.warmPromise = null; });
  asrLiteW.warmPromise = p;
  return p;
}
// status 被轮询时顺手非阻塞预热，避免首次指令慢
function maybeWarmFromStatus() {
  if (starShuttingDown || !fs.existsSync(PYTHON)) return;
  if (starCoreInstalled() && !(starW.proc && starW.ready) && !starW.warmPromise && fs.existsSync(STAR_WORKER)) {
    warmStar().catch(() => {});
  }
  if (starAsrInstalled() && !(asrLiteW.proc && asrLiteW.ready) && !asrLiteW.warmPromise && fs.existsSync(ASR_LITE_WORKER)) {
    warmAsrLite().catch(() => {});
  }
}

function starPackSource(entry, bodyBaseUrl) {
  const localDir = process.env.SB_STAR_PACK_DIR ? path.resolve(process.env.SB_STAR_PACK_DIR) : '';
  if (localDir) {
    const p = path.join(localDir, entry.file);
    if (fs.existsSync(p)) return { type: 'local', path: p };
  }
  let base = bodyBaseUrl || process.env.SB_STAR_PACK_BASE_URL || DEFAULT_STAR_PACK_BASE_URL || '';
  if (!base) return { error: 'no_source', message: '未配置 Star 模型下载源（设置 SB_STAR_PACK_BASE_URL 或 SB_STAR_PACK_DIR）' };
  base = String(base).trim();
  if (!/^https?:\/\/.+/i.test(base)) return { error: 'bad_base_url', message: '下载地址必须是 http/https' };
  if (!base.endsWith('/')) base += '/';
  return { type: 'url', url: base + entry.file };
}

function copyLocalFile(src, dest, st, expectedSize) {
  return new Promise((resolve, reject) => {
    let total = expectedSize || 0;
    if (!total) { try { total = fs.statSync(src).size; } catch (_) {} }
    st.total = total; st.received = 0; st.percent = 0;
    const rs = fs.createReadStream(src);
    const ws = fs.createWriteStream(dest);
    let got = 0, failed = false;
    const fail = (e) => {
      if (failed) return;
      failed = true;
      try { rs.destroy(); } catch (_) {}
      try { ws.destroy(); } catch (_) {}
      reject(e);
    };
    rs.on('error', fail);
    ws.on('error', fail);
    rs.on('data', (c) => {
      got += c.length; st.received = got;
      st.percent = total > 0 ? Math.min(100, Math.round(got * 1000 / total) / 10) : 0;
    });
    ws.on('finish', () => ws.close(() => resolve(got)));
    rs.pipe(ws);
  });
}

// Star 包下载：http/https、跟随重定向、进度写入 st
function downloadStarFile(url, dest, st, expectedSize) {
  const go = (u, count) => new Promise((resolve, reject) => {
    let parsed;
    try { parsed = new URL(u); } catch (_) { reject(new Error('bad_url')); return; }
    const mod = parsed.protocol === 'https:' ? https : http;
    const req = mod.get(parsed, { timeout: 30000, headers: { 'User-Agent': 'StarBoxBridge' } }, (res) => {
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location && count < 6) {
        res.resume();
        let next;
        try { next = new URL(res.headers.location, u).toString(); } catch (_) { reject(new Error('bad_redirect')); return; }
        if (!/^https?:\/\//i.test(next)) { reject(new Error('bad_redirect')); return; }
        resolve(go(next, count + 1));
        return;
      }
      if (res.statusCode !== 200) { res.resume(); reject(new Error('http_' + res.statusCode)); return; }
      const clen = Number(res.headers['content-length'] || 0);
      if (clen > 0) st.total = clen; else if (expectedSize) st.total = expectedSize;
      const out = fs.createWriteStream(dest);
      let got = 0, failed = false;
      const fail = (e) => {
        if (failed) return;
        failed = true;
        try { res.destroy(); } catch (_) {}
        try { out.destroy(); } catch (_) {}
        reject(e);
      };
      res.on('data', (c) => {
        got += c.length; st.received = got;
        st.percent = st.total > 0 ? Math.min(100, Math.round(got * 1000 / st.total) / 10) : 0;
      });
      res.on('error', fail);
      res.on('aborted', () => fail(new Error('download_aborted')));
      out.on('error', fail);
      out.on('finish', () => out.close(() => resolve(got)));
      res.pipe(out);
    });
    req.on('timeout', () => { try { req.destroy(); } catch (_) {} reject(new Error('timeout')); });
    req.on('error', reject);
  });
  return go(url, 0);
}

function hashFile(file) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash('sha256');
    const s = fs.createReadStream(file);
    s.on('error', reject);
    s.on('data', (d) => h.update(d));
    s.on('end', () => resolve(h.digest('hex')));
  });
}

function runExtract(zipPath, destDir) {
  return new Promise((resolve, reject) => {
    if (!fs.existsSync(STAR_EXTRACT)) { reject(new Error('missing_extract_script')); return; }
    const env = { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1', PYTHONDONTWRITEBYTECODE: '1' };
    const proc = spawn(PYTHON, ['-I', STAR_EXTRACT, zipPath, destDir], { cwd: STAR_TMP, env, windowsHide: true });
    let out = '', err = '';
    const timer = setTimeout(() => { try { proc.kill(); } catch (_) {} }, 120000);
    if (timer.unref) timer.unref();
    proc.stdout.on('data', (d) => { if (out.length < 65536) out += String(d); });
    proc.stderr.on('data', (d) => { if (err.length < 4096) err += String(d); });
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
    proc.on('close', (code) => {
      clearTimeout(timer);
      const line = out.trim().split(/\r?\n/).filter(Boolean).pop() || '';
      let j = null;
      try { j = JSON.parse(line); } catch (_) {}
      if (code === 0 && j && j.ok === true) { resolve(j); return; }
      reject(new Error((j && j.error) || ('extract_exit_' + code + (err ? ' ' + err.trim().slice(-200) : ''))));
    });
  });
}

function validateExtractedPart(part, dir) {
  if (part === 'core') {
    const exp = path.join(dir, 'exported');
    const metaPath = path.join(exp, 'star_command_action_meta.json');
    if (!fs.existsSync(metaPath)) throw new Error('bad_model: 缺少 star_command_action_meta.json');
    if (!fs.existsSync(path.join(exp, 'star_command_action.int8.onnx')) &&
        !fs.existsSync(path.join(exp, 'star_command_action.onnx'))) {
      throw new Error('bad_model: 缺少 star_command_action(.int8).onnx');
    }
    let meta;
    try { meta = JSON.parse(fs.readFileSync(metaPath, 'utf8')); } catch (_) { throw new Error('bad_model: meta 不是合法 JSON'); }
    if (!meta || !Array.isArray(meta.action_ids) || meta.action_ids.length !== STAR_ACTION_COUNT) {
      throw new Error('bad_model: action_ids 数量应为 ' + STAR_ACTION_COUNT);
    }
    const ms = meta.mel_stats || {};
    if (!Number.isFinite(Number(ms.mean)) || !Number.isFinite(Number(ms.std))) {
      throw new Error('bad_model: mel_stats.mean/std 缺失');
    }
  } else if (part === 'asr') {
    const ok = [path.join(dir, 'asr', 'paraformer-zh'), path.join(dir, 'asr')].some((b) =>
      fs.existsSync(path.join(b, 'model.int8.onnx')) && fs.existsSync(path.join(b, 'tokens.txt')));
    if (!ok) throw new Error('bad_model: 缺少 asr/paraformer-zh/model.int8.onnx 或 tokens.txt');
  }
}

function replaceDirAtomic(src, dest) {
  ensureDir(path.dirname(dest));
  const old = dest + '.old-' + Date.now() + '-' + crypto.randomBytes(2).toString('hex');
  let hadOld = false;
  if (fs.existsSync(dest)) {
    fs.renameSync(dest, old);
    hadOld = true;
  }
  try {
    fs.renameSync(src, dest);
  } catch (e) {
    if (hadOld) { try { fs.renameSync(old, dest); } catch (_) {} }
    throw e;
  }
  if (hadOld) rmrf(old);
}

// 提交解包结果：core 换 exported；asr 换 asr；vendor 按子项合并（core 带 onnxruntime，asr 带 sherpa_onnx）
function commitExtracted(root, part) {
  const sub = part === 'core' ? 'exported' : 'asr';
  const srcSub = path.join(root, sub);
  if (fs.existsSync(srcSub)) replaceDirAtomic(srcSub, path.join(STAR_DIR, sub));
  const vend = path.join(root, 'vendor');
  if (fs.existsSync(vend)) {
    ensureDir(STAR_VENDOR);
    for (const child of fs.readdirSync(vend)) {
      replaceDirAtomic(path.join(vend, child), path.join(STAR_VENDOR, child));
    }
  }
}

function updateStarState(name, info) {
  const raw = readJson(STAR_STATE_FILE, {});
  let st = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw : {};
  if (info === null) delete st[name]; else st[name] = info;
  ensureDir(STAR_DIR);
  if (Object.keys(st).length) writeJson(STAR_STATE_FILE, st);
  else rmrf(STAR_STATE_FILE);
}

async function runStarInstall(todo, dl) {
  let firstErr = '';
  try {
    rmrf(STAR_TMP);
    ensureDir(STAR_TMP);
    for (const item of todo) {
      if (starShuttingDown || firstErr) break;
      const { name, entry, src } = item;
      dl.currentPart = name; dl.file = entry.file; dl.received = 0; dl.total = entry.size || 0; dl.percent = 0;
      const partFile = path.join(STAR_TMP, entry.file + '.part');
      const extractDir = path.join(STAR_TMP, 'x-' + name + '-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex'));
      try {
        if (src.type === 'local') {
          const localSize = fs.statSync(src.path).size;
          if (entry.size && localSize !== entry.size) throw new Error('包大小校验失败（本地 ' + localSize + ' 字节，期望 ' + entry.size + '）');
          await copyLocalFile(src.path, partFile, dl, entry.size);
        } else {
          await downloadStarFile(src.url, partFile, dl, entry.size);
        }
        const st = fs.statSync(partFile);
        if (entry.size && st.size !== entry.size) throw new Error('包大小校验失败（' + st.size + ' != ' + entry.size + '）');
        const sha = await hashFile(partFile);
        if (sha !== entry.sha256) throw new Error('包校验失败（sha256 不匹配）');
        ensureDir(extractDir);
        let ext;
        try { ext = await runExtract(partFile, extractDir); }
        catch (e2) { throw new Error('解包失败：' + String((e2 && e2.message) || e2)); }
        if (!ext || ext.ok !== true) throw new Error('解包失败');
        validateExtractedPart(name, extractDir);
        // 先停掉占用旧模型文件的 worker，再替换目录
        if (name === 'core') await stopWorker(starW);
        else await stopWorker(asrLiteW);
        commitExtracted(extractDir, name);
        const info = { installed: true, installedAt: Date.now(), version: entry.version || '', bytes: st.size, sha256: entry.sha256 };
        if (name === 'core') {
          const meta = readJson(path.join(STAR_EXPORTED, 'star_command_action_meta.json'), null);
          info.actionCount = meta && Array.isArray(meta.action_ids) ? meta.action_ids.length : 0;
        }
        updateStarState(name, info);
        rmrf(partFile);
        rmrf(extractDir);
        dl.received = dl.total = st.size; dl.percent = 100;
        dl.finishedParts = (dl.finishedParts || []).concat(name);
        // 装完立刻在后台预热，不阻塞状态返回
        if (name === 'core') warmStar().catch(() => {});
        else warmAsrLite().catch(() => {});
      } catch (e) {
        rmrf(partFile);
        rmrf(extractDir);
        firstErr = scrubIp((e && e.message) || e);
      }
    }
    if (firstErr) {
      dl.active = false; dl.done = false; dl.error = firstErr; dl.finishedAt = Date.now();
      starLastError = firstErr;
    } else if (!starShuttingDown) {
      dl.active = false; dl.done = true; dl.error = ''; dl.finishedAt = Date.now();
    }
  } finally {
    starInstalling = false;
    rmrf(STAR_TMP);
  }
}

async function handleStarInstall(body, res, sendJson) {
  const part = (typeof body.part === 'string' && body.part) ? body.part : 'all';
  if (!['core', 'asr', 'all'].includes(part)) {
    sendJson(res, { ok: false, error: 'bad_part', message: 'part 只支持 core / asr / all' }, 400);
    return;
  }
  if (starInstalling || (starDownload && starDownload.active)) {
    sendJson(res, { ok: false, error: 'busy', message: '已有下载任务在进行', download: starDownload ? { ...starDownload } : null }, 409);
    return;
  }
  if (!fs.existsSync(PYTHON)) {
    sendJson(res, { ok: false, error: 'missing_prereq', message: '缺少内置 Python 运行时', prereq: { python: false } }, 409);
    return;
  }
  const packs = loadStarPacks().packs;
  const list = part === 'all' ? ['core', 'asr'] : [part];
  const todo = [];
  for (const name of list) {
    const inst = name === 'core' ? starCoreInstalled() : starAsrInstalled();
    if (inst) continue;
    const entry = packEntry(packs, name);
    if (!packConfigured(entry)) {
      sendJson(res, {
        ok: false, error: 'pack_unavailable', part: name,
        message: (name === 'core' ? '动作模型包' : '文本包') + '尚未配置（star_packs.json 缺少 file/sha256/size）'
      }, 409);
      return;
    }
    const src = starPackSource(entry, body.baseUrl);
    if (src.error) {
      sendJson(res, { ok: false, error: 'pack_unavailable', part: name, message: src.message }, 409);
      return;
    }
    todo.push({ name, entry, src });
  }
  if (!todo.length) {
    const msg = part === 'all' ? '动作模型和文本包已安装' : (part === 'core' ? '动作模型已安装' : '文本包已安装');
    sendJson(res, { ok: true, already: true, part, status: starStatus(), message: msg }, 200);
    return;
  }
  starInstalling = true;
  starLastError = '';
  starDownload = {
    part, active: true, currentPart: todo[0].name, file: todo[0].entry.file,
    received: 0, total: todo[0].entry.size || 0, percent: 0, error: '', done: false,
    startedAt: Date.now(), finishedAt: 0, finishedParts: []
  };
  const dl = starDownload;
  runStarInstall(todo, dl).catch((e) => {
    const msg = scrubIp((e && e.message) || e);
    dl.active = false; dl.done = false; dl.error = msg; dl.finishedAt = Date.now();
    starLastError = msg; starInstalling = false;
  });
  const label = todo.map((t) => t.name === 'core' ? '动作模型（约 18 MB）' : '文本包').join('、');
  sendJson(res, { ok: true, part, status: starStatus(), message: '开始下载' + label }, 200);
}

async function handleStarUninstall(body, res, sendJson) {
  const part = (typeof body.part === 'string' && body.part) ? body.part : 'all';
  if (!['core', 'asr', 'all'].includes(part)) {
    sendJson(res, { ok: false, error: 'bad_part', message: 'part 只支持 core / asr / all' }, 400);
    return;
  }
  if (starInstalling || (starDownload && starDownload.active)) {
    sendJson(res, { ok: false, error: 'busy', message: '正在下载模型包，请稍后再卸载', download: starDownload ? { ...starDownload } : null }, 409);
    return;
  }
  const targets = part === 'all' ? ['core', 'asr'] : [part];
  if (targets.includes('core')) await stopWorker(starW);
  if (targets.includes('asr')) await stopWorker(asrLiteW);
  for (const name of targets) {
    rmrf(name === 'core' ? STAR_EXPORTED : STAR_ASR);
    try { updateStarState(name, null); } catch (_) {}
  }
  if (targets.includes('core')) starW.lastError = '';
  if (targets.includes('asr')) asrLiteW.lastError = '';
  starLastError = '';
  if (starDownload && !starDownload.active) starDownload = null;
  const msg = part === 'all' ? '已卸载动作模型和文本包' : (part === 'core' ? '已卸载动作模型' : '已卸载文本包');
  sendJson(res, { ok: true, part, status: starStatus(), message: msg }, 200);
}

function decodePcmBase64(pcm) {
  if (typeof pcm !== 'string') return null;
  const s = pcm.replace(/\s+/g, '');
  if (!s || s.length > 700000) return null;
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return null;
  let raw;
  try { raw = Buffer.from(s, 'base64'); } catch (_) { return null; }
  if (!raw || !raw.length || raw.length % 2 !== 0) return null;
  return raw;
}

async function handleStarTranscribe(body, res, sendJson) {
  const raw = decodePcmBase64(body.pcm);
  if (!raw) {
    sendJson(res, { ok: false, error: 'bad_audio', message: '音频数据无效（需要 base64 PCM16 16k 单声道）' }, 400);
    return;
  }
  if (raw.length < STAR_MIN_BYTES || raw.length > STAR_MAX_BYTES) {
    sendJson(res, {
      ok: false, error: 'bad_audio',
      message: raw.length < STAR_MIN_BYTES ? '音频太短（至少 150 ms）' : '音频太长（最多 15 s）'
    }, 400);
    return;
  }
  const coreIn = starCoreInstalled();
  const asrIn = starAsrInstalled();
  const reqMode = ['action', 'text', 'both'].includes(body.mode) ? body.mode : '';
  const wantTextHint = body.wantText === true;
  let mode = reqMode || (wantTextHint ? 'both' : 'action');
  // 自动模式（没写 mode）按已安装的包降级：只装了一个就用一个
  if (!reqMode && mode === 'both') {
    if (coreIn && asrIn) mode = 'both';
    else if (asrIn) mode = 'text';
    else if (coreIn) mode = 'action';
  }
  const wantAction = mode === 'action' || mode === 'both';
  const wantText = mode === 'text' || mode === 'both';
  if (wantAction && !coreIn) {
    sendJson(res, { ok: false, error: 'not_installed', part: 'core', message: 'Star 动作模型未安装，请先安装动作模型' }, 409);
    return;
  }
  if (wantText && !asrIn) {
    sendJson(res, { ok: false, error: 'not_installed', part: 'asr', message: 'Star 文本包未安装，请先安装文本包' }, 409);
    return;
  }
  const pcmB64 = raw.toString('base64');
  const t0 = Date.now();
  let starRes = null, asrRes = null;
  if (wantAction) {
    try {
      if (!(starW.proc && starW.ready)) await warmStar();
      starRes = await rpc(starW, STAR_WORKER, 'infer', {
        pcm: pcmB64, trim: body.trim !== false, sampleRate: 16000
      }, 10000);
    } catch (e) {
      const payload = e && e.payload;
      if (payload && payload.error === 'bad_audio') {
        sendJson(res, { ok: false, error: 'bad_audio', message: payload.message || '音频无效' }, 400);
        return;
      }
      sendJson(res, { ok: false, error: 'star_failed', message: friendlyWorkerErr(e) }, 503);
      return;
    }
  }
  if (wantText) {
    try {
      if (!(asrLiteW.proc && asrLiteW.ready)) await warmAsrLite();
      asrRes = await rpc(asrLiteW, ASR_LITE_WORKER, 'transcribe', {
        pcm: pcmB64, trim: body.trim === true, punc: body.punc !== false
      }, 30000);
    } catch (e) {
      const payload = e && e.payload;
      if (payload && payload.error === 'bad_audio') {
        sendJson(res, { ok: false, error: 'bad_audio', message: payload.message || '音频无效' }, 400);
        return;
      }
      sendJson(res, { ok: false, error: 'asr_failed', message: friendlyWorkerErr(e) }, 503);
      return;
    }
  }
  const elapsedMs = Date.now() - t0;
  const actions = starRes && Array.isArray(starRes.actions) ? starRes.actions : [];
  const actionLabels = starRes && Array.isArray(starRes.action_labels) ? starRes.action_labels : [];
  const actionProbs = starRes && starRes.action_probs ? starRes.action_probs : {};
  const scoresAll = starRes && starRes.action_scores_all ? starRes.action_scores_all : {};
  const frames = starRes && starRes.action_frames ? starRes.action_frames : {};
  const text = asrRes && typeof asrRes.text === 'string' ? asrRes.text : '';
  const actionMs = starRes ? Number(starRes.elapsedMs || 0) : 0;
  const asrMs = asrRes ? Number(asrRes.elapsedMs || 0) : 0;
  const resp = {
    ok: true,
    mode: wantAction && wantText ? 'both' : (wantAction ? 'action' : 'text'),
    actions,
    action_labels: actionLabels,
    actionLabels,
    action_probs: actionProbs,
    actionProbs,
    action_scores_all: scoresAll,
    actionScoresAll: scoresAll,
    action_frames: frames,
    actionFrames: frames,
    text,
    asrText: text,
    asrAvailable: asrIn,
    actionMs,
    asrMs,
    asrPunct: asrRes ? !!asrRes.punct : false,
    durationMs: starRes ? Number(starRes.durationMs || 0) : (asrRes ? Number(asrRes.durationMs || 0) : Math.round(raw.length * 1000 / 32000)),
    frames: starRes ? Number(starRes.frames || 0) : 0,
    precision: starRes ? (starRes.precision || '') : '',
    elapsedMs,
    ms: elapsedMs
  };
  sendJson(res, resp, 200);
}

// ---------------------------------------------------------------- route handlers
function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        const e = new Error('body_too_large'); e.status = 413; reject(e);
        try { req.destroy(); } catch (_) {}
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (!chunks.length) { resolve({}); return; }
      try {
        const j = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(j && typeof j === 'object' && !Array.isArray(j) ? j : {});
      } catch (_) { const e = new Error('bad_json'); e.status = 400; reject(e); }
    });
    req.on('error', (e) => reject(e));
  });
}

function decodeAudioDurationMs(b64) {
  if (typeof b64 !== 'string' || !b64) return -1;
  // base64 长度换算成 PCM16 字节数，只做上下限校验
  const pad = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  const bytes = Math.floor(b64.length * 3 / 4) - pad;
  return Math.floor(bytes / 32); // 16k * 2 bytes = 32 bytes/ms
}

function buildPrompt(bodyHotwords) {
  const parts = [];
  if (config.hotwordsOn) {
    const list = Array.isArray(bodyHotwords) && bodyHotwords.length ? bodyHotwords : config.hotwords;
    if (Array.isArray(list) && list.length) parts.push(list.join('、'));
  }
  if (config.promptExtra) parts.push(config.promptExtra);
  return parts.join('、').slice(0, 320);
}

async function handle(req, res, p, u, sendJson) {
  (async () => {
    try {
      if (p === '/api/assistant/status' && req.method === 'GET') { sendJson(res, status(), 200); return; }
      if (p === '/api/assistant/voiceprint/status' && req.method === 'GET') {
        const pr = prereqs();
        sendJson(res, { ok: true, voiceprint: vpSummary(), runtime: !!(pr.speakerRuntime && pr.speakerModel), ready: !!(spkW.proc && spkW.ready) }, 200);
        return;
      }
      // Star-80：独立于旧扩展包的安装状态，鉴权由 server.js 设备门禁负责
      if (p.startsWith('/api/assistant/star/')) {
        if (p === '/api/assistant/star/status' && req.method === 'GET') {
          maybeWarmFromStatus();
          sendJson(res, starStatus(), 200);
          return;
        }
        if (req.method !== 'POST') { sendJson(res, { ok: false, error: 'method_not_allowed' }, 405); return; }
        const sb = await readBody(req, 4 * 1024 * 1024);
        if (p === '/api/assistant/star/install') { await handleStarInstall(sb, res, sendJson); return; }
        if (p === '/api/assistant/star/uninstall') { await handleStarUninstall(sb, res, sendJson); return; }
        if (p === '/api/assistant/star/transcribe') { await handleStarTranscribe(sb, res, sendJson); return; }
        sendJson(res, { ok: false, error: 'not_found' }, 404);
        return;
      }
      if (req.method !== 'POST') { sendJson(res, { ok: false, error: 'method_not_allowed' }, 405); return; }
      const body = await readBody(req, 4 * 1024 * 1024);

      if (p === '/api/assistant/install') {
        if (installed) { sendJson(res, { ok: true, status: status(), message: '扩展包已安装' }, 200); return; }
        const pr = prereqs();
        const missing = [];
        if (!pr.python) missing.push('缺少内置 Python 运行时');
        if (!pr.fasterWhisper) missing.push('缺少 faster-whisper 组件');
        if (!pr.models.length) missing.push('缺少语音模型（voice/models）');
        if (missing.length) {
          sendJson(res, { ok: false, error: 'missing_prereq', message: missing.join('；'), prereq: pr }, 409);
          return;
        }
        installed = true;
        writeJson(STATE_FILE, { installed: true, installedAt: Date.now(), version: VERSION });
        if (!fs.existsSync(CONFIG_FILE)) writeJson(CONFIG_FILE, config);
        if (!fs.existsSync(ASSISTANT_FILE)) writeJson(ASSISTANT_FILE, assistant);
        asrW.lastError = '';
        warmAsr();
        sendJson(res, { ok: true, status: status(), message: '已安装，电脑识别正在预热' }, 200);
        return;
      }

      if (p === '/api/assistant/uninstall') {
        stopWorker(asrW);
        stopWorker(spkW);
        installed = false;
        vpSessions.clear();
        try { fs.rmSync(VP_DIR, { recursive: true, force: true }); } catch (_) {}
        for (const f of [STATE_FILE, CONFIG_FILE, ASSISTANT_FILE]) { try { fs.rmSync(f, { force: true }); } catch (_) {} }
        config = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
        assistant = JSON.parse(JSON.stringify(DEFAULT_ASSISTANT));
        download = null;
        // 注意：旧扩展包卸载不清 Star 包（Star 走 /api/assistant/star/uninstall）
        sendJson(res, { ok: true, status: status(), message: '语音助手扩展包已卸载，配置与 Key 已清除' }, 200);
        return;
      }

      if (!installed && p.startsWith('/api/assistant/') && p !== '/api/assistant/status') {
        sendJson(res, { ok: false, error: 'not_installed', message: '语音助手扩展包未安装' }, 409);
        return;
      }

      if (p === '/api/assistant/config') {
        const oldModel = config.model;
        const next = JSON.parse(JSON.stringify(config));
        if (typeof body.model === 'string' && body.model) {
          const names = scanModels().map(m => m.name);
          if (!names.includes(body.model)) {
            sendJson(res, { ok: false, error: 'model_not_found', message: '电脑端找不到模型：' + body.model, models: names }, 409);
            return;
          }
          next.model = body.model;
        }
        if (Number.isFinite(Number(body.threads))) next.threads = Math.max(1, Math.min(8, Math.round(Number(body.threads))));
        if (Number.isFinite(Number(body.beamSize))) next.beamSize = Math.max(1, Math.min(5, Math.round(Number(body.beamSize))));
        if (typeof body.hotwordsOn === 'boolean') next.hotwordsOn = body.hotwordsOn;
        if (typeof body.promptExtra === 'string') next.promptExtra = body.promptExtra.slice(0, 300);
        if (Array.isArray(body.hotwords)) {
          next.hotwords = body.hotwords.filter(x => typeof x === 'string').map(x => x.trim()).filter(Boolean).slice(0, 200);
        }
        if (body.voiceprint && typeof body.voiceprint === 'object' && Number.isFinite(Number(body.voiceprint.threshold))) {
          next.voiceprint = { threshold: Math.max(0.3, Math.min(0.9, Number(body.voiceprint.threshold))) };
        }
        const na = JSON.parse(JSON.stringify(assistant));
        if (body.llm && typeof body.llm === 'object') {
          const l = body.llm;
          if (['off', 'correct', 'assistant'].includes(l.mode)) na.mode = l.mode;
          if (typeof l.baseUrl === 'string') na.baseUrl = l.baseUrl.trim().slice(0, 300);
          if (typeof l.model === 'string') na.model = l.model.trim().slice(0, 120);
          if (Number.isFinite(Number(l.timeoutMs))) na.timeoutMs = Math.max(1000, Math.min(15000, Math.round(Number(l.timeoutMs))));
          if (l.clearKey === true) na.apiKey = '';
          else if (typeof l.apiKey === 'string' && l.apiKey.trim()) na.apiKey = l.apiKey.trim();
        }
        config = next;
        assistant = na;
        writeJson(CONFIG_FILE, config);
        writeJson(ASSISTANT_FILE, assistant);
        if (config.model !== oldModel) {
          stopWorker(asrW);
          warmAsr();
        }
        sendJson(res, { ok: true, status: status(), message: '配置已保存' }, 200);
        return;
      }

      if (p === '/api/assistant/test') {
        const kind = body.kind === 'llm' ? 'llm' : 'asr';
        if (kind === 'llm') {
          if (!assistant.baseUrl || !assistant.model) {
            sendJson(res, { ok: false, error: 'missing_config', message: '还没有填写大模型 Base URL / 模型名' }, 400);
            return;
          }
          const t0 = Date.now();
          const r = await llm.testLlm(assistant);
          sendJson(res, { ok: !!r.ok, kind, ms: Date.now() - t0, text: r.text || '', error: r.error || '', message: r.ok ? '大模型连通' : ('大模型连接失败：' + r.error) }, 200);
          return;
        }
        const t0 = Date.now();
        try {
          const r = await rpc(asrW, ASR_SCRIPT, 'warmup', { model: config.model, threads: config.threads }, 30000);
          sendJson(res, { ok: true, kind: 'asr', ms: Date.now() - t0, model: r.model || config.model, message: '电脑识别就绪' }, 200);
        } catch (e) {
          sendJson(res, { ok: false, kind: 'asr', ms: Date.now() - t0, error: String(e.message || e), message: '电脑识别不可用' }, 200);
        }
        return;
      }

      if (p === '/api/assistant/models/download') {
        const name = String(body.model || '').trim();
        if (!DOWNLOAD_WHITELIST.includes(name)) {
          sendJson(res, { ok: false, error: 'bad_model', message: '只支持下载 small / medium' }, 400);
          return;
        }
        if (scanModels().some(m => m.name === name)) {
          sendJson(res, { ok: false, error: 'exists', message: name + ' 模型已经存在' }, 409);
          return;
        }
        if (download && download.active) {
          sendJson(res, { ok: false, error: 'busy', message: '已有模型正在下载', download }, 409);
          return;
        }
        startModelDownload(name);
        sendJson(res, { ok: true, status: status(), message: '开始下载 ' + name + ' 模型' }, 200);
        return;
      }

      if (p === '/api/assistant/transcribe') {
        const pcm = body.pcm;
        const durMs = decodeAudioDurationMs(pcm);
        if (durMs < 200) { sendJson(res, { ok: false, error: 'bad_audio', message: '音频太短' }, 400); return; }
        if (durMs > 15000) { sendJson(res, { ok: false, error: 'bad_audio', message: '音频太长（最多 15 秒）' }, 400); return; }
        const t0 = Date.now();
        const prompt = (typeof body.prompt === 'string' && body.prompt.trim()) ? body.prompt.trim().slice(0, 320) : buildPrompt(body.hotwords);
        let rawText = '';
        let asrMs = 0;
        let usedModel = config.model;
        try {
          const r = await rpc(asrW, ASR_SCRIPT, 'transcribe', {
            pcm, model: config.model, threads: config.threads, beamSize: config.beamSize,
            prompt: (body.hotwordsOn === false ? '' : prompt), lang: 'zh'
          }, 25000);
          rawText = String(r.text || '');
          asrMs = Number(r.ms || 0);
          usedModel = r.model || usedModel;
        } catch (e) {
          const msg = (e.payload && (e.payload.message || e.payload.error)) || e.message || 'asr_failed';
          sendJson(res, { ok: false, error: 'asr_failed', message: String(msg) }, 503);
          return;
        }
        let text = rawText;
        let llmUsed = false, llmError = '', llmAction = null, llmMs = 0;
        const mode = assistant.mode || 'off';
        if (mode !== 'off' && body.assist !== false && assistant.baseUrl && assistant.model) {
          const t1 = Date.now();
          try {
            if (mode === 'assistant') {
              const res2 = await llm.assistantAct(assistant, rawText, Array.isArray(body.actions) ? body.actions : [], body.hotwords || config.hotwords);
              if (res2.ok) { text = res2.text || rawText; llmUsed = true; llmAction = res2.action || null; }
              else llmError = res2.error || 'llm_error';
            } else {
              const res2 = await llm.correctText(assistant, rawText, body.hotwords || config.hotwords);
              if (res2.ok) { text = res2.text || rawText; llmUsed = true; }
              else llmError = res2.error || 'llm_error';
            }
          } catch (e) { llmError = 'llm_error'; }
          llmMs = Date.now() - t1;
        }
        let vpChecked = false, vpOk = false, vpScore = 0, vpError = '';
        const owner = vpOwner();
        if (body.voiceprint === true && owner) {
          try {
            const em = await embedPcm(pcm);
            vpScore = cosine(em.emb, owner.embedding);
            vpChecked = true;
            vpOk = vpScore >= config.voiceprint.threshold;
          } catch (e) {
            vpError = String(e.message || e);
          }
        }
        sendJson(res, {
          ok: true, rawText, text, llmUsed, llmError, llmAction, llmMs, asrMs, ms: Date.now() - t0,
          model: usedModel, durationMs: durMs,
          vpChecked, vpOk, vpScore: vpChecked ? Number(vpScore.toFixed(4)) : 0,
          vpThreshold: config.voiceprint.threshold, vpError
        }, 200);
        return;
      }

      if (p === '/api/assistant/voiceprint/enroll') {
        const pcm = body.pcm;
        const durMs = decodeAudioDurationMs(pcm);
        if (durMs < 800) { sendJson(res, { ok: false, error: 'too_short', message: '录音太短，请完整读完约 20 字' }, 400); return; }
        if (durMs > 12000) { sendJson(res, { ok: false, error: 'too_long', message: '录音太长，请控制在 12 秒内' }, 400); return; }
        let em;
        try { em = await embedPcm(pcm); }
        catch (e) {
          sendJson(res, { ok: false, error: 'speaker_unavailable', message: '电脑端声纹组件不可用：' + String(e.message || e) }, 503);
          return;
        }
        const pass = Number(body.pass) === 2 ? 2 : 1;
        if (pass === 1) {
          const sid = crypto.randomBytes(8).toString('hex');
          const now = Date.now();
          for (const [k, v] of vpSessions) if (now - v.at > 5 * 60000) vpSessions.delete(k);
          vpSessions.set(sid, { emb: em.emb, dim: em.dim, at: now });
          sendJson(res, { ok: true, pass: 1, session: sid, dim: em.dim, message: '第 1 遍完成，请再读一遍' }, 200);
          return;
        }
        const sess = vpSessions.get(String(body.session || ''));
        if (!sess) {
          sendJson(res, { ok: false, error: 'session_missing', message: '第 1 遍的录音已过期，请重新开始录入' }, 409);
          return;
        }
        const score = cosine(sess.emb, em.emb);
        if (score < 0.60) {
          sendJson(res, { ok: false, pass: 2, score: Number(score.toFixed(4)), needRetry: true, message: '两次声音差异较大，请重读' }, 200);
          return;
        }
        const avg = norm(sess.emb.map((x, i) => x + em.emb[i]));
        const now = Date.now();
        const rec = { name: String(body.name || 'owner').slice(0, 24) || 'owner', dim: em.dim, model: 'campplus', updatedAt: now, embedding: avg };
        writeJson(VP_FILE, rec);
        vpSessions.delete(String(body.session));
        sendJson(res, { ok: true, pass: 2, score: Number(score.toFixed(4)), dim: em.dim, updatedAt: now, message: '声纹已保存' }, 200);
        return;
      }
      if (p === '/api/assistant/voiceprint/verify') {
        const owner = vpOwner();
        if (!owner) { sendJson(res, { ok: false, error: 'not_enrolled', checked: false, message: '尚未注册声纹' }, 409); return; }
        let em;
        try { em = await embedPcm(body.pcm); }
        catch (e) {
          sendJson(res, { ok: false, error: 'speaker_unavailable', checked: false, message: '电脑端声纹组件不可用：' + String(e.message || e) }, 503);
          return;
        }
        const score = cosine(em.emb, owner.embedding);
        const thr = config.voiceprint.threshold;
        sendJson(res, { ok: score >= thr, checked: true, score: Number(score.toFixed(4)), threshold: thr }, 200);
        return;
      }
      if (p === '/api/assistant/voiceprint/delete') {
        vpSessions.clear();
        try { fs.rmSync(VP_FILE, { force: true }); } catch (_) {}
        sendJson(res, { ok: true, voiceprint: vpSummary(), message: '声纹已删除' }, 200);
        return;
      }

      sendJson(res, { ok: false, error: 'not_found' }, 404);
    } catch (e) {
      const code = e && e.status ? e.status : 500;
      try { sendJson(res, { ok: false, error: (e && e.message) || 'error' }, code); } catch (_) {}
    }
  })();
  return true;
}

function shutdown() {
  starShuttingDown = true;
  try { stopWorker(asrW); } catch (_) {}
  try { stopWorker(spkW); } catch (_) {}
  try { stopWorker(starW); } catch (_) {}
  try { stopWorker(asrLiteW); } catch (_) {}
  if (starDownload && starDownload.active) {
    starDownload.active = false;
    starDownload.error = 'shutdown';
    starDownload.finishedAt = Date.now();
  }
}

module.exports = {
  handle, status, shutdown, prereqs, scanModels, VERSION,
  starStatus, starCoreInstalled, starAsrInstalled
};
