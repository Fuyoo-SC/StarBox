'use strict';
/*
 * StarBoxV 星声引擎管理器
 * ---------------------------------------------------------------------------
 * 把 VerseCopilot 的语音内核作为内部子进程运行，通过 stdin/stdout JSON-RPC 控制。
 * 手机端只连接 StarBoxV 的单一桥接（默认 :8787），由 server.js 的 /api/voice/*
 * 代理到本管理器；VerseCopilot 自带的 LAN 桥接在 voice/config.json 中保持关闭，
 * 因此不会出现第二个端口 / 第二套配对。
 */
const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');
const readline = require('readline');

const VOICE_DIR = path.join(__dirname, '..', 'voice');
const WORKER_SCRIPT = path.join(VOICE_DIR, 'starvoice_worker.py');
const BUNDLED_PY = path.join(VOICE_DIR, 'runtime', 'python', 'python.exe');
const LOG_FILE = path.join(VOICE_DIR, 'worker.log');

const FALLBACK_CATALOG = [
  { id: 'beichen_1978_v2|beichen_1978_v2', label: '北辰 1978', sub: '复古中文广播女声 · 离线', kind: 'offline', lang: 'zh', available: false },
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
  { id: 'sapi5|sapi5', label: '系统离线', sub: 'Windows SAPI5 · 保底', kind: 'system', lang: 'zh', available: true },
];
const FALLBACK_ALERTS = [
  ['enable_landing_callouts', '高度与防撞', '高度倒数 / 拉起提醒'],
  ['enable_braking_alerts', '刹车减速', '制动距离 / 减速提醒'],
  ['enable_shield_alerts', '护盾告警', '护盾低电量 / 破盾'],
  ['enable_fuel_alerts', '燃料续航', '氢燃料 / 量子燃料不足'],
  ['enable_quantum_alerts', '量子驱动', '量子跃迁 / 故障提醒'],
  ['enable_vitals_alerts', '生命体征', '血量 / 血氧 / 过载'],
  ['enable_warning_lights', '告警灯光', '仪表告警灯 / 导弹 / 碰撞'],
  ['enable_countermeasure_alerts', '反制弹药', '诱饵 / 干扰弹余量'],
  ['enable_cabin_env_alerts', '舱内环境', '登离舰 / 加压 / 起火'],
  ['enable_weapon_self_check', '武器自检', '上电武器组自检'],
  ['enable_contract_alerts', '任务合约', '任务 / 赏金 / 进账'],
  ['enable_ship_state_alerts', '飞船状态', '起落架 / 大气 / 模式切换'],
  ['enable_traffic_easter_egg', '安全彩蛋', '交通委彩蛋播报'],
  ['enable_gear_check', '装备检查', '补给 / 弹药 / 装备提醒'],
];
const FALLBACK_FX = [
  { id: 'titan_v2', label: '钛核 V2', sub: '冷静舰载 AI' },
  { id: 'moss', label: 'MOSS', sub: '冷峻空间站 AI' },
  { id: 'jarvis', label: '贾维斯', sub: '战甲全息管家' },
  { id: 'friday', label: '星期五', sub: '战术头盔女声' },
  { id: 'radio', label: '战术无线电', sub: '空管对讲质感' },
  { id: 'none', label: '纯净原声', sub: '关闭滤镜' },
];
const FALLBACK_PRESETS = [
  { id: 'chatty', label: '话痨', sub: '高频 · 多聊两句', rate: 208, cooldown: 2.2 },
  { id: 'normal', label: '普通', sub: '均衡 · 标准副驾', rate: 190, cooldown: 5.0 },
  { id: 'aloof', label: '高冷', sub: '低频 · 惜字如金', rate: 168, cooldown: 9.0 },
];

function fallbackSettings() {
  return {
    language: 'zh',
    lang_label: '中文',
    mute: false,
    volume: 90,
    voice_rate: 190,
    voice_fx: 'titan_v2',
    engine: 'edge_tts',
    voice_name: 'zh-CN-XiaoyiNeural',
    voice_id: 'edge_tts|zh-CN-XiaoyiNeural',
    voice_label: '晓伊',
    voice_sub: '自然女声 · 在线',
    voice_available: true,
    sfx_enabled: true,
    preset: 'normal',
    preset_label: '普通',
    alerts: Object.fromEntries(FALLBACK_ALERTS.map(([k]) => [k, true])),
    ai_brain: { configured: false, key_hint: '', base_url: 'https://api.deepseek.com', model: 'deepseek-flash' },
    speech_ready: false,
    voices: FALLBACK_CATALOG.map((x) => ({ ...x, available: x.kind !== 'offline' })),
    fx_options: FALLBACK_FX,
    alerts_meta: FALLBACK_ALERTS.map(([key, label, sub]) => ({ key, label, sub, enabled: true })),
    presets: FALLBACK_PRESETS,
  };
}

class VoiceManager {
  constructor(opts = {}) {
    this.demo = !!opts.demo;
    this.version = opts.version || '';
    this.getLink = opts.getLink || (() => ({ host: '127.0.0.1', port: 2942, passphrase: '', mock: false }));
    this.child = null;
    this.ready = false;
    this.readyInfo = null;
    this.lastError = '';
    this.nextId = 1;
    this.pending = new Map();
    this.starting = null;
    this.closing = false;
    this.launchNote = '';
    this.lastLinkKey = '';
    this.workerLog = [];
    // v2 对讲机：worker 音频引擎状态缓存（GET /api/squad/state 同步读取，不阻塞）
    this.onRadioAudio = null;
    this.radio = {
      available: false, captureOk: false, playbackOk: false, capturing: false,
      message: '对讲机音频引擎尚未启动', device: '',
      micDevice: '', speakerDevice: '', micDeviceName: '', speakerDeviceName: '',
      txFrames: 0, txBytes: 0, rxFrames: 0, rxBytes: 0, dropFrames: 0,
      txFirstHex: '', rxFirstHex: '', probed: false,
    };
    this._radioProbing = false;
    this._radioDesired = { capture: false, micVolume: 100, speakerVolume: 100, micDevice: '', speakerDevice: '' };
    this._radioDevicesCache = null; // v4：{ at, data } 设备枚举缓存
  }

  _log(line) {
    const s = String(line || '').trim();
    if (!s) return;
    this.workerLog.push(s);
    if (this.workerLog.length > 80) this.workerLog.shift();
    try { fs.appendFileSync(LOG_FILE, `[${new Date().toISOString()}] ${s}\n`); } catch (_) {}
  }

  _resolvePython() {
    if (fs.existsSync(BUNDLED_PY)) {
      this.launchNote = 'bundled';
      return { exe: BUNDLED_PY, args: [WORKER_SCRIPT] };
    }
    this.launchNote = 'system';
    if (process.platform === 'win32') return { exe: 'py', args: ['-3', WORKER_SCRIPT] };
    return { exe: 'python3', args: [WORKER_SCRIPT] };
  }

  async ensureStarted() {
    if (this.ready && this.child && !this.child.killed) return;
    if (this.starting) return this.starting;
    this.starting = this._startWorker().finally(() => { this.starting = null; });
    return this.starting;
  }

  _startWorker() {
    return new Promise((resolve, reject) => {
      if (!fs.existsSync(WORKER_SCRIPT)) {
        this.lastError = '未找到语音内核 voice/starvoice_worker.py';
        reject(new Error(this.lastError));
        return;
      }
      const { exe, args } = this._resolvePython();
      let settled = false;
      let child;
      try {
        child = spawn(exe, args, {
          cwd: VOICE_DIR,
          windowsHide: true,
          stdio: ['pipe', 'pipe', 'pipe'],
          env: { ...process.env, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8', PYTHONUNBUFFERED: '1' },
        });
      } catch (e) {
        this.lastError = `无法启动语音内核：${e.message}`;
        reject(e);
        return;
      }
      this.child = child;
      this.ready = false;
      const bootTimer = setTimeout(() => {
        if (settled) return;
        settled = true;
        this.lastError = '语音内核启动超时（请检查 voice/runtime 或 Python 环境）';
        try { child.kill(); } catch (_) {}
        reject(new Error(this.lastError));
      }, 20000);

      const rl = readline.createInterface({ input: child.stdout });
      rl.on('line', (line) => {
        let msg;
        try { msg = JSON.parse(line); } catch (_) { return; }
        if (msg && msg.event === 'ready' && msg.id == null) {
          this.ready = true;
          this.readyInfo = msg;
          this.lastError = '';
          if (!settled) { settled = true; clearTimeout(bootTimer); resolve(); }
          // 预热对讲机音频状态（异步，不阻塞调用方）
          this.radioStatus().catch(() => {});
          return;
        }
        // v2 对讲机：采集线程异步推来的音频帧 / 音频设备错误（不打印、不落盘）
        if (msg && msg.event === 'radio_audio' && msg.pcm) {
          this._handleRadioPcm(msg.pcm);
          return;
        }
        if (msg && msg.event === 'radio_error') {
          this.radio.available = false;
          this.radio.capturing = false;
          this.radio.message = String(msg.message || '音频设备不可用');
          return;
        }
        if (msg && msg.id == null && msg.ok === false) {
          this.lastError = msg.error || '语音内核初始化失败';
          this._log(msg.trace || this.lastError);
          if (!settled) { settled = true; clearTimeout(bootTimer); reject(new Error(this.lastError)); }
          return;
        }
        if (msg && msg.id != null) {
          const p = this.pending.get(msg.id);
          if (!p) return;
          this.pending.delete(msg.id);
          clearTimeout(p.timer);
          if (msg.ok === false) {
            const err = new Error(msg.error || 'voice worker error');
            err.payload = msg;
            p.reject(err);
          } else {
            p.resolve(msg);
          }
        }
      });
      child.stderr.on('data', (d) => { this._log(String(d)); });
      child.on('error', (err) => {
        this.lastError = `无法启动语音内核（${exe}）：${err.message}`;
        if (!settled) { settled = true; clearTimeout(bootTimer); reject(new Error(this.lastError)); }
        this._onExit(child, err.message);
      });
      child.on('exit', (code, sig) => { this._onExit(child, `exit ${code}${sig ? ' ' + sig : ''}`); });
    });
  }

  _onExit(child, reason) {
    if (this.child !== child) return;
    this.child = null;
    this.ready = false;
    this.radio.available = false;
    this.radio.captureOk = false;
    this.radio.playbackOk = false;
    this.radio.capturing = false;
    this.radio.probed = false;
    this.radio.message = '语音内核未运行';
    for (const [, p] of this.pending) { clearTimeout(p.timer); p.reject(new Error('voice worker stopped: ' + reason)); }
    this.pending.clear();
    if (!this.closing) this._log(`worker exited: ${reason}`);
  }

  rpc(cmd, args = {}, timeoutMs = 12000) {
    return this.ensureStarted().then(() => new Promise((resolve, reject) => {
      const child = this.child;
      if (!child || !child.stdin || child.killed) { reject(new Error('语音内核未运行')); return; }
      const id = this.nextId++;
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`语音内核响应超时（${cmd}）`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer });
      try {
        child.stdin.write(JSON.stringify({ id, cmd, args }) + '\n');
      } catch (e) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(e);
      }
    })).then((msg) => msg.data || {});
  }

  _linkArgs() {
    const raw = this.getLink() || {};
    let host = raw.host || '127.0.0.1';
    let port = Number(raw.port) || 2942;
    if (raw.endpoint && typeof raw.endpoint === 'string') {
      const i = raw.endpoint.lastIndexOf(':');
      if (i > 0) {
        host = raw.endpoint.slice(0, i) || host;
        port = Number(raw.endpoint.slice(i + 1)) || port;
      } else {
        host = raw.endpoint;
      }
    }
    return { host, port, passphrase: raw.passphrase || '', mock: !!raw.mock };
  }

  async _connectTelemetry() {
    if (this.demo) return;
    const a = this._linkArgs();
    await this.rpc('start', a, 15000);
    this.lastLinkKey = JSON.stringify([a.host, a.port, a.passphrase]);
  }

  async ensureReadyAndConnected() {
    await this.ensureStarted();
    if (!this.demo) {
      const a = this._linkArgs();
      const key = JSON.stringify([a.host, a.port, a.passphrase]);
      if (key !== this.lastLinkKey) {
        await this.rpc('stop', {}, 8000).catch(() => {});
        await this.rpc('start', a, 15000);
        this.lastLinkKey = key;
      }
    }
  }

  async relink() {
    if (!this.ready) return;
    const a = this._linkArgs();
    const key = JSON.stringify([a.host, a.port, a.passphrase]);
    await this.rpc('stop', {}, 8000).catch(() => {});
    await this.rpc('start', a, 15000);
    this.lastLinkKey = key;
  }

  _wrapState(data) {
    const d = data || {};
    const engineReady = !!d.ready;
    return {
      ok: true,
      bridge: { version: this.version, online: true, single: true },
      engine: {
        ready: engineReady,
        python: this.launchNote || 'unknown',
        version: d.voice_version || '0.2.1',
        worker: d.worker || 'verse-engine',
        pid: d.worker_pid || 0,
        uptime_s: d.uptime_s || 0,
        error: engineReady ? '' : (this.lastError || '语音内核未就绪'),
        telemetry: d.telemetry || { mode: 'preview', telemetry_connected: false, status_text: '' },
      },
      settings: d.settings || fallbackSettings(),
      offline_available: d.offline_available || {},
    };
  }

  async getState(opts = {}) {
    try {
      await this.ensureReadyAndConnected();
      const data = await this.rpc('status', {}, 6000);
      return this._wrapState(data);
    } catch (e) {
      this.lastError = e.message || String(e);
      return this._fallbackState();
    }
  }

  _fallbackState() {
    return {
      ok: true,
      bridge: { version: this.version, online: true, single: true },
      engine: {
        ready: false,
        python: this.launchNote || 'unknown',
        worker: 'verse-engine',
        pid: 0,
        uptime_s: 0,
        error: this.lastError || '语音内核未就绪',
        telemetry: { mode: 'offline', telemetry_connected: false, status_text: '' },
      },
      settings: fallbackSettings(),
      offline_available: {},
      fallback: true,
    };
  }

  async call(cmd, args = {}, timeoutMs = 12000) {
    try {
      await this.ensureReadyAndConnected();
      const data = await this.rpc(cmd, args, timeoutMs);
      if (data && data.settings && typeof data.settings === 'object') {
        const s = data.settings;
        // engine payload sometimes has raw settings; normalize
      }
      return { ok: true, ...this._wrapState(data), message: (data && data.message) || '', test_ok: data && data.test_ok, speak_ok: data && data.speak_ok };
    } catch (e) {
      return { ok: false, error: e.message || String(e), ...this._fallbackState() };
    }
  }

  // -------------------------------------------------------------------------
  // 17.0.6Beta 小队语音：按住说话（PTT，本机电脑麦克风；绝不启用全局热键监听）与通用播报
  // 结构化错误透传：无麦克风 / 缺依赖 / 未配 AI 大脑时返回可读 message，不抛异常、不崩溃
  // -------------------------------------------------------------------------
  async pttPress() {
    try {
      await this.ensureReadyAndConnected();
      const d = (await this.rpc('ptt_press', {}, 5000)) || {};
      const status = String(d.status || (d.ok ? 'listening' : 'unavailable'));
      return { ok: !!d.ok && status === 'listening', status, message: String(d.message || '') };
    } catch (e) {
      return { ok: false, status: 'unavailable', message: '语音内核不可用：' + (e.message || String(e)) };
    }
  }

  async pttRelease() {
    try {
      await this.ensureReadyAndConnected();
      const d = (await this.rpc('ptt_release', {}, 45000)) || {};
      return {
        ok: !!d.ok,
        text: String(d.text || ''),
        reply: String(d.reply || ''),
        status: String(d.status || 'ready'),
        message: String(d.message || ''),
      };
    } catch (e) {
      return { ok: false, text: '', reply: '', status: 'unavailable', message: '语音识别失败：' + (e.message || String(e)) };
    }
  }

  async speak(text, opts = {}) {
    const clean = String(text == null ? '' : text).trim().slice(0, 300);
    if (!clean) return { ok: false, message: '缺少播报文本' };
    try {
      await this.ensureReadyAndConnected();
      const args = { text: clean };
      const ttl = Number(opts.ttl);
      if (Number.isFinite(ttl) && ttl > 0) args.ttl = Math.min(120, ttl);
      const pr = Number(opts.priority);
      if (Number.isFinite(pr)) args.priority = Math.max(0, Math.min(2, Math.round(pr)));
      const d = (await this.rpc('speak', args, 8000)) || {};
      return { ok: d.ok !== false && d.speak_ok !== false, message: String(d.message || (d.ok === false ? '语音已静音、设备不可用或队列已满。' : '已加入语音队列')) };
    } catch (e) {
      return { ok: false, message: '语音内核不可用：' + (e.message || String(e)) };
    }
  }

  // -------------------------------------------------------------------------
  // 17.0.6Beta v2 对讲机（Radio）：音频引擎状态 / 采集与音量配置 / 收帧播放 / 发帧回调
  // 与语音识别（/api/voice/ptt）互斥由 squad-room 统一门控：挂起时 capture=false。
  // -------------------------------------------------------------------------
  _applyRadio(d) {
    const r = d && d.radio && typeof d.radio === 'object' ? d.radio : (d && typeof d === 'object' ? d : null);
    if (!r) return;
    const cur = this.radio;
    for (const k of ['available', 'captureOk', 'playbackOk', 'capturing']) {
      if (typeof r[k] === 'boolean') cur[k] = r[k];
    }
    for (const k of ['txFrames', 'txBytes', 'rxFrames', 'rxBytes', 'dropFrames']) {
      if (r[k] !== undefined && Number.isFinite(Number(r[k]))) cur[k] = Number(r[k]);
    }
    for (const k of ['message', 'device', 'txFirstHex', 'rxFirstHex']) {
      if (typeof r[k] === 'string') cur[k] = r[k];
    }
    for (const k of ['micDevice', 'speakerDevice', 'micDeviceName', 'speakerDeviceName']) {
      if (typeof r[k] === 'string') cur[k] = r[k];
    }
    cur.probed = true;
  }

  radioSnapshot() {
    const r = this.radio;
    return {
      available: !!r.available,
      captureOk: !!r.captureOk,
      playbackOk: !!r.playbackOk,
      capturing: !!r.capturing,
      message: String(r.message || ''),
      device: String(r.device || ''),
      micDevice: String(r.micDevice || ''),
      speakerDevice: String(r.speakerDevice || ''),
      micDeviceName: String(r.micDeviceName || ''),
      speakerDeviceName: String(r.speakerDeviceName || ''),
      txFrames: Number(r.txFrames) || 0,
      txBytes: Number(r.txBytes) || 0,
      rxFrames: Number(r.rxFrames) || 0,
      rxBytes: Number(r.rxBytes) || 0,
      dropFrames: Number(r.dropFrames) || 0,
      txFirstHex: String(r.txFirstHex || ''),
      rxFirstHex: String(r.rxFirstHex || ''),
    };
  }

  setRadioAudioHandler(fn) { this.onRadioAudio = typeof fn === 'function' ? fn : null; }

  _handleRadioPcm(pcm) {
    const cb = this.onRadioAudio;
    if (!cb) return;
    try { cb(pcm); } catch (_) {}
  }

  async radioStatus() {
    try {
      await this.ensureStarted();
      const d = (await this.rpc('radio_status', {}, 5000)) || {};
      this._applyRadio(d);
      return { ok: true, status: this.radioSnapshot() };
    } catch (e) {
      this.radio.available = false;
      this.radio.captureOk = false;
      this.radio.playbackOk = false;
      this.radio.capturing = false;
      this.radio.probed = true;
      this.radio.message = '语音内核不可用：' + (e.message || String(e));
      return { ok: false, message: this.radio.message, status: this.radioSnapshot() };
    }
  }

  /** 首次访问 /api/squad/state 时异步探测一次（不阻塞响应）。 */
  probeRadio() {
    if (this._radioProbing || this.radio.probed) return;
    this._radioProbing = true;
    this.radioStatus().catch(() => {}).finally(() => { this._radioProbing = false; });
  }

  /**
   * 拉取最新对讲机状态（worker 已就绪时由 GET /api/squad/state 调用；合并并发请求，超时很短）。
   * worker 未就绪时直接返回缓存，不阻塞状态查询。
   */
  refreshRadio(timeoutMs = 900) {
    if (!this.ready || !this.child || this.child.killed) return Promise.resolve(this.radioSnapshot());
    if (this._radioRefresh) return this._radioRefresh;
    this._radioRefresh = (async () => {
      try {
        const d = (await this.rpc('radio_status', {}, timeoutMs)) || {};
        this._applyRadio(d);
      } catch (_) {}
      return this.radioSnapshot();
    })().finally(() => { this._radioRefresh = null; });
    return this._radioRefresh;
  }

  /** 把采集开关与音量同步给 worker 音频模块（capture 由 squad-room 按房间/mode/ptt/互斥计算）。 */
  async radioSet(cfg = {}) {
    const micVolume = Number.isFinite(Number(cfg.micVolume)) ? Math.max(0, Math.min(200, Math.round(Number(cfg.micVolume)))) : 100;
    const speakerVolume = Number.isFinite(Number(cfg.speakerVolume)) ? Math.max(0, Math.min(200, Math.round(Number(cfg.speakerVolume)))) : 100;
    const cleanDev = (v) => {
      if (v === null || v === undefined) return '';
      const s = String(v).trim();
      if (!s || s.toLowerCase() === 'auto' || s === '-1') return '';
      return /^\d{1,4}$/.test(s) || /^lb-(in|out)$/.test(s) ? s : '';
    };
    const d0 = this._radioDesired || {};
    const micDevice = Object.prototype.hasOwnProperty.call(cfg, 'micDevice') ? cleanDev(cfg.micDevice) : cleanDev(d0.micDevice);
    const speakerDevice = Object.prototype.hasOwnProperty.call(cfg, 'speakerDevice') ? cleanDev(cfg.speakerDevice) : cleanDev(d0.speakerDevice);
    this._radioDesired = { capture: !!cfg.capture, micVolume, speakerVolume, micDevice, speakerDevice };
    try {
      await this.ensureStarted();
      const d = (await this.rpc('radio_set', {
        capture: this._radioDesired.capture,
        micVolume: this._radioDesired.micVolume,
        speakerVolume: this._radioDesired.speakerVolume,
        micDevice: this._radioDesired.micDevice,
        speakerDevice: this._radioDesired.speakerDevice,
      }, 5000)) || {};
      this._applyRadio(d);
      if (this._radioDevicesCache) this._radioDevicesCache.at = 0; // 选择可能被系统纠正，让下次枚举刷新
      return { ok: true, status: this.radioSnapshot() };
    } catch (e) {
      this.radio.available = false;
      this.radio.capturing = false;
      this.radio.probed = true;
      this.radio.message = '语音内核不可用：' + (e.message || String(e));
      return { ok: false, message: this.radio.message, status: this.radioSnapshot() };
    }
  }

  /** v4：枚举系统音频设备（麦克风 / 扬声器），自动识别；结果缓存 8 秒。 */
  async radioDevices(force = false) {
    const cache = this._radioDevicesCache;
    if (!force && cache && cache.at && Date.now() - cache.at < 8000) return cache.data;
    try {
      await this.ensureStarted();
      const d = (await this.rpc('radio_devices', {}, 5000)) || {};
      const data = {
        ok: d.ok !== false,
        devices: Array.isArray(d.devices) ? d.devices : [],
        micDevice: String(d.micDevice || ''),
        speakerDevice: String(d.speakerDevice || ''),
        defaultMic: String(d.defaultMic || ''),
        defaultSpeaker: String(d.defaultSpeaker || ''),
        micDeviceName: String(d.micDeviceName || ''),
        speakerDeviceName: String(d.speakerDeviceName || ''),
        message: String(d.message || ''),
      };
      this._radioDevicesCache = { at: Date.now(), data };
      return data;
    } catch (e) {
      return { ok: false, devices: [], micDevice: '', speakerDevice: '', message: '语音内核不可用：' + (e.message || String(e)) };
    }
  }

  /** 收到对端音频帧 → 交给 worker 播放队列（fire-and-forget，不等待响应）。 */
  radioPlay(pcm) {
    if (typeof pcm !== 'string' || !pcm || pcm.length > 700) return false;
    const child = this.child;
    if (!child || !child.stdin || child.killed || !this.ready) return false;
    try {
      child.stdin.write(JSON.stringify({ id: 0, cmd: 'radio_play', args: { pcm } }) + '\n');
      return true;
    } catch (_) {
      return false;
    }
  }

  async shutdown() {
    this.closing = true;
    if (this.child && this.ready) {
      try { this.child.stdin.write(JSON.stringify({ id: 0, cmd: 'shutdown', args: {} }) + '\n'); } catch (_) {}
    }
    const child = this.child;
    setTimeout(() => { try { if (child) child.kill(); } catch (_) {} }, 800);
  }
}

module.exports = { VoiceManager, fallbackSettings };