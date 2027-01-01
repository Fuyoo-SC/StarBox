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
const os = require('node:os');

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
  ['enable_cabin_env_alerts', '舱内环境', '离舰 / 出舱 / 起火'],
  ['enable_boarding_alerts', '登船播报', '进入飞船内部 / 维生状态'],
  ['enable_ship_self_check', '飞船自检', '飞船上电自检'],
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
// 17.0.6-Alpha1261230_8 T09a：三端统一的试听全文（语音内核未就绪时的兜底值，与 Python 侧一致）。
const TEST_TEXT = '星盒语音播报测试，机长您好，当前播报链路正常';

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
    voice_available: false,
    sfx_enabled: true,
    preset: 'normal',
    preset_label: '普通',
    alerts: Object.fromEntries(FALLBACK_ALERTS.map(([k]) => [k, true])),
    ai_brain: { configured: false, key_hint: '', base_url: 'https://api.deepseek.com', model: 'deepseek-flash' },
    speech_ready: false,
    voices: FALLBACK_CATALOG.map((x) => ({ ...x, available: false })),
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
    this.stateDir = path.resolve(process.env.SB_VOICE_STATE_DIR || path.join(opts.stateDir || process.env.SB_STATE_DIR || path.join(os.homedir(),'.starbox'),'voice'));
    this.onDialogue = typeof opts.onDialogue === 'function' ? opts.onDialogue:null;
    this.dialogueTurn = -1;
    this.dialogueSeq = -1;
    this.turnBase = 0;
    this.dialogueEnded = false;
    // 17.0.6-Alpha1261230_8 T09g：语音队列快照（speech_queue 事件）按 seq 去重后转发。
    this.onSpeechQueue = typeof opts.onSpeechQueue === 'function' ? opts.onSpeechQueue:null;
    this.queueSeq = 0;
    this.queueView = { seq: 0, queue: [], current: '' };
    this.generation = 0;
    this.radio = {available:false,captureOk:false,playbackOk:false,capturing:false,message:'正在检查电脑音频'};
    this.radioAt = this.lastProbe = 0;
    this.devicesCache = this.probing = null;
    this.onRadioAudio = this.onRadioReset = null;
    this.connecting = null;
  }

  _resolvePython() {
    const args = ['-B','-X','utf8',WORKER_SCRIPT];
    if (process.env.SB_VOICE_PYTHON) {
      this.launchNote = 'configured';
      return {exe:path.resolve(process.env.SB_VOICE_PYTHON),args};
    }
    if (fs.existsSync(BUNDLED_PY)) {
      this.launchNote = 'bundled';
      return {exe:BUNDLED_PY,args};
    }
    this.launchNote = 'system';
    return process.platform === 'win32' ? {exe:'py',args:['-3',...args]} : {exe:'python3',args};
  }

  async ensureStarted() {
    if (this.closing) throw new Error('语音内核正在关闭');
    if (this.ready && this.child && !this.child.killed) return;
    if (this.starting) return this.starting;
    this.starting = this._startWorker().finally(()=>{ this.starting = null; });
    return this.starting;
  }

  _dialogue(data) {
    if (!this.onDialogue || !data || !['idle','wake','listen','think','reply','end'].includes(data.phase)) return;
    const turn = Number(data.turn), seq = Number(data.seq);
    if (!Number.isSafeInteger(turn) || turn < 0 || !Number.isSafeInteger(seq) || seq < 0) return;
    if (turn < this.dialogueTurn || (turn === this.dialogueTurn && (this.dialogueEnded || seq <= this.dialogueSeq))) return;
    this.dialogueTurn = turn;
    this.dialogueSeq = seq;
    this.dialogueEnded = data.phase === 'end' || data.phase === 'idle';
    const packet = {phase:data.phase,turn:this.turnBase+turn,seq,at:Date.now(),source:'speech'};
    if (typeof data.text === 'string') packet.text = data.text.slice(0,320);
    if (Number.isFinite(data.level)) packet.level = Math.max(0,Math.min(1,data.level));
    this.onDialogue(packet);
  }

  // 17.0.6-Alpha1261230_8 T09g：{seq,queue(最多3条等待文本),current(正在播放)}；seq 落后即丢弃。
  _speechQueue(data) {
    if (!data || typeof data !== 'object') return;
    const seq = Number(data.seq);
    if (!Number.isSafeInteger(seq) || seq < 0) return;
    const queue = Array.isArray(data.queue) ? data.queue.filter(x => typeof x === 'string').slice(0,3) : [];
    const current = typeof data.current === 'string' ? data.current : '';
    if (seq < this.queueSeq) return;
    this.queueSeq = seq;
    this.queueView = { seq, queue, current };
    this.onSpeechQueue?.({ ...this.queueView });
  }

  _startWorker() {
    return new Promise((resolve,reject)=>{
      if (!fs.existsSync(WORKER_SCRIPT)) {
        this.lastError = '缺少语音内核文件，请修复星声组件';
        return reject(new Error(this.lastError));
      }
      const {exe,args} = this._resolvePython();
      let settled = false;
      let child;
      try {
        fs.mkdirSync(this.stateDir,{recursive:true,mode:0o700});
        child = spawn(exe,args,{
          cwd:this.stateDir,windowsHide:true,stdio:['pipe','pipe','pipe'],
          env:{...process.env,SB_VOICE_STATE_DIR:this.stateDir,PYTHONUTF8:'1',PYTHONDONTWRITEBYTECODE:'1',PYTHONIOENCODING:'utf-8',PYTHONUNBUFFERED:'1'}
        });
      } catch {
        this.lastError = '无法启动语音内核，请检查可写目录和运行环境';
        return reject(new Error(this.lastError));
      }
      this.child = child;
      this.ready = false;
      const failure = (message)=>{
        if (settled) return;
        settled = true;
        clearTimeout(bootTimer);
        this.lastError = message;
        try { child.kill(); } catch {}
        reject(new Error(message));
      };
      const bootTimer = setTimeout(()=>failure('语音内核启动超时，请检查运行环境'),20000);
      const lines = readline.createInterface({input:child.stdout});
      lines.on('line',line=>{
        if (child !== this.child || child.killed) return;
        let msg;
        try { msg = JSON.parse(line); } catch { return; }
        if (!msg || typeof msg !== 'object') return;
        if (msg.id == null) {
          if (msg.event === 'ready' && !settled) {
            this.ready = true;
            this.readyInfo = msg;
            this.lastError = '';
            settled = true;
            clearTimeout(bootTimer);
            resolve();
          } else if (!this.ready && msg.ok === false) {
            failure('语音内核初始化失败，请检查星声运行时及配置');
          } else if (this.ready && !this.closing) {
            if (msg.event === 'dialogue') this._dialogue(msg.data);
            else if (msg.event === 'speech_queue') this._speechQueue(msg.data);
            else if (msg.event === 'radio_audio') this.onRadioAudio?.(msg.pcm,{lease:msg.lease,stream:msg.stream});
            else if (msg.event === 'radio_error') {
              const field = msg.code === 'capture_failed' ? 'captureOk' : 'playbackOk';
              this.radio[field] = false;
              if (field === 'captureOk') this.radio.capturing = false;
              this.radio.available = this.radio.captureOk || this.radio.playbackOk;
              this.radio.message = String(msg.message || '音频设备不可用').slice(0,160);
              this.generation++;
              this.onRadioReset?.();
            }
          }
          return;
        }
        const pending = this.pending.get(msg.id);
        if (!pending) return;
        this.pending.delete(msg.id);
        clearTimeout(pending.timer);
        if (msg.ok === false) pending.reject(Object.assign(new Error(msg.error || '语音操作失败'),{payload:msg}));
        else pending.resolve(msg);
      });
      // 不保存语音文本、配置、设备标识或第三方异常原文。
      child.stderr.resume();
      child.stdin.on('error',()=>{ try { child.kill(); } catch {} });
      const gone = ()=>{
        failure('语音内核未能启动，请检查 Python 和运行时文件');
        this._onExit(child);
      };
      child.on('error',gone);
      child.on('exit',gone);
    });
  }

  _onExit(child) {
    if (this.child !== child) return;
    const wasReady = this.ready;
    this.child = null;
    this.ready = false;
    this.readyInfo = null;
    this.lastLinkKey = '';
    for (const p of this.pending.values()) { clearTimeout(p.timer); p.reject(new Error('语音内核已停止')); }
    this.pending.clear();
    this.radio = {available:false,capturing:false,captureOk:false,playbackOk:false,message:'星声进程已停止，请检查运行环境'};
    this.radioAt = 0;
    this.devicesCache = null;
    if (wasReady) {
      this.generation++;
      this.turnBase += Math.max(0,this.dialogueTurn)+1;
      this.dialogueTurn = -1;
      this.dialogueSeq = -1;
      this.dialogueEnded = false;
      this.onDialogue?.({phase:'idle',turn:this.turnBase,seq:0,level:0,at:Date.now(),source:'speech'});
      if (!this.closing) this.onRadioReset?.();
    }
    // 17.0.6-Alpha1261230_8 T09g：内核退出即清空队列视图并广播一次空快照。
    this.queueSeq = 0;
    this.queueView = { seq: 0, queue: [], current: '' };
    if (wasReady) this.onSpeechQueue?.({ ...this.queueView });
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
        reject(new Error('语音进程通信失败'));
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

  async ensureReadyAndConnected() {
    await this.ensureStarted();
    if (this.demo) return;
    if (this.connecting) await this.connecting;
    const args = this._linkArgs();
    const key = JSON.stringify([args.host,args.port,args.passphrase]);
    if (key === this.lastLinkKey) return;
    this.connecting = (async()=>{
      if (this.lastLinkKey) await this.rpc('stop',{},8000);
      await this.rpc('start',args,15000);
      this.lastLinkKey = key;
    })().finally(()=>{this.connecting = null;});
    return this.connecting;
  }

  async relink() {
    if (!this.ready || this.demo) return;
    return this.ensureReadyAndConnected();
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
        version: d.voice_version || '',
        worker: d.worker || 'verse-engine',
        pid: d.worker_pid || 0,
        uptime_s: d.uptime_s || 0,
        error: engineReady ? '' : (this.lastError || '语音内核未就绪'),
        telemetry: d.telemetry || { mode: 'preview', telemetry_connected: false, status_text: '' },
      },
      settings: d.settings || fallbackSettings(),
      offline_available: d.offline_available || {},
      // 17.0.6-Alpha1261230_8 T09a/T09g：state 接口每次都回最新队列快照与统一试听全文（事件丢失时的兜底）。
      queue: Array.isArray(d.queue) ? d.queue.filter(x => typeof x === 'string').slice(0,3) : [],
      current: typeof d.current === 'string' ? d.current : '',
      test_text: typeof d.test_text === 'string' && d.test_text ? d.test_text : TEST_TEXT,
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
      queue: [],
      current: '',
      test_text: TEST_TEXT,
      fallback: true,
    };
  }

  async call(cmd,args = {},timeoutMs = 12000) {
    if (!['settings','preset','toggle','ai','report','test','landing_hint','restart'].includes(cmd)) return {ok:false,error:'该语音入口未启用'};
    try {
      await this.ensureReadyAndConnected();
      if (cmd === 'restart') {
        await this.radioSet({capture:false,playback:false});
        this.generation++;
        this.onRadioReset?.();
        if (this.demo) return this.getState();
      }
      const data = await this.rpc(cmd,args,timeoutMs);
      return {...this._wrapState(data),message:data.message || '',test_ok:data.test_ok,speak_ok:data.speak_ok,saved:data.saved};
    } catch (e) {
      const state = e.payload && this.ready ? await this.getState() : this._fallbackState();
      return {...state,ok:false,error:e.message || '语音操作失败',test_ok:e.payload?.test_ok,saved:e.payload?.saved};
    }
  }

  async speak(text,{ttl=20,priority=2} = {}) {
    if (typeof text !== 'string' || !text.trim()) return {ok:false,error:'请输入播报内容'};
    try {
      await this.ensureReadyAndConnected();
      const result = await this.rpc('speak',{text:text.trim().slice(0,300),
        ttl:Math.min(30,Math.max(1,Number(ttl)||20)),priority:[0,1,2].includes(priority) ? priority:2});
      return {ok:!!result.speak_ok,message:result.message || ''};
    } catch { return {ok:false,error:'星声暂不可用，未能播报'}; }
  }

  setRadioAudioHandler(fn) { this.onRadioAudio = typeof fn === 'function' ? fn:null; }
  setRadioResetHandler(fn) { this.onRadioReset = typeof fn === 'function' ? fn:null; }
  radioSnapshot() { return {...this.radio,generation:this.generation}; }
  _applyRadio(data) {
    if (data?.radio) {
      const wasAvailable = this.radio.available;
      const oldInput = this.radio.captureOk;
      this.radio = data.radio;
      this.radioAt = Date.now();
      if (wasAvailable && (!this.radio.available || (oldInput && !this.radio.captureOk))) {
        this.generation++;
        this.onRadioReset?.();
      }
    }
    return this.radioSnapshot();
  }
  async radioStatus() {
    return this._applyRadio(await this.rpc('radio_status',{},5000));
  }
  async refreshRadio(minAgeMs=1000) {
    if (this.closing || Date.now()-this.radioAt < minAgeMs) return this.radioSnapshot();
    if (!this.probing) this.probing = this.radioStatus().finally(()=>{this.probing = null;});
    return this.probing;
  }
  probeRadio() {
    if (this.closing || Date.now()-this.lastProbe < 3000) return;
    this.lastProbe = Date.now();
    this.refreshRadio(2500).catch(()=>{this.radio.message = '无法加载电脑音频，请检查星声组件';});
  }
  async radioDevices(force = false) {
    if (!force && this.devicesCache && Date.now()-this.devicesCache.at<10000) return this.devicesCache.value;
    try {
      const value = await this.rpc('radio_devices',{},8000);
      this.devicesCache = {at:Date.now(),value};
      await this.refreshRadio(0);
      return value;
    } catch { return {ok:false,message:'电脑音频设备列表不可用，请检查星声组件'}; }
  }
  async radioSet(cfg) {
    if (!this.ready && !cfg.capture && !cfg.playback) return {ok:true,radio:this.radioSnapshot()};
    try {
      const radio = this._applyRadio(await this.rpc('radio_set',cfg,5000));
      if ((cfg.capture && !radio.captureOk) || (cfg.playback && !radio.playbackOk && !cfg.capture)) {
        return {ok:false,radio,message:radio.message || '电脑音频设备不可用'};
      }
      return {ok:true,radio};
    } catch {
      // 无法确认旧端已停采集时，终止子进程，再由仲裁器重新发放租约。
      try { this.child?.kill(); } catch {}
      return {ok:false,message:'电脑音频切换失败，已停止星声进程'};
    }
  }
  radioPlay(frame) {
    const child = this.child;
    if (!this.ready || this.closing || !child || child.killed || !child.stdin.writable || child.stdin.writableLength > 262144) return false;
    try {
      child.stdin.write(JSON.stringify({id:0,cmd:'radio_play',args:frame})+'\n');
      return true;
    } catch { return false; }
  }

  async shutdown() {
    this.closing = true;
    const child = this.child;
    if (!child || child.killed || child.exitCode != null) return;
    await new Promise(resolve=>{
      const timer = setTimeout(()=>{try {child.kill();}catch{} resolve();},1200);
      const done = ()=>{clearTimeout(timer);resolve();};
      child.once('exit',done);
      child.once('error',done);
      try {
        child.stdin.end(JSON.stringify({id:0,cmd:'shutdown',args:{}})+'\n');
      } catch { try {child.kill();} catch {} }
    });
  }
}
module.exports = {VoiceManager,fallbackSettings};
