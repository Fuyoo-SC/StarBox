'use strict';
// 本机唯一音频仲裁器。策略和音量为偏好，当前端、租期和发射许可永不从配置恢复。
const crypto = require('node:crypto');
const {performance} = require('node:perf_hooks');
const S = require('./squad-state');
const P = require('./squad-protocol');
const {FrameQueue,validateFrame,applyMicGain,isValidPcmB64} = require('./radio-frames');
const DESKTOP = '@desktop';
const LEASE_MS = 4500;
const PTT_WATCH_MS = 3000;
const DEVICE_FIELDS = ['micDevice','speakerDevice'];
const hashId = id=>crypto.createHash('sha256').update('starbox-radio-device:'+String(id)).digest('hex');
function endpoint(id) { return id === DESKTOP ? 'desktop' : id ? 'phone':'none'; }
function modeVolume(value) { return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 200; }
function isObject(value) { return value && typeof value === 'object' && !Array.isArray(value); }

class Radio {
  constructor(deps) {
    this.deps = deps;
    this.clock = deps.clock || (()=>performance.now());
    this.wall = deps.wall || Date.now;
    this.store = deps.store;
    this.prefs = this.store.loadRadio();
    this.devices = [];
    this.phones = new Map();
    this.manual = '';
    this.current = '';
    this.epoch = '';
    this.selfId = '';
    this.online = false;
    this.lease = crypto.randomInt(1,0x3fffffff);
    this.pending = null;
    this.sender = '';
    this.pttDeadline = 0;
    this.stream = '';
    this.seq = 0;
    this.mix = Object.create(null);
    this.members = new Set();
    this.queue = new FrameQueue(this.wall);
    this.stats = {captured:0,sent:0,received:0,played:0,invalid:0,denied:0,late:0,transitions:0};
    this.lastSync = '';
    this.tail = Promise.resolve();
    this.syncError = '';
    this.deviceError = '';
    this.selectMic = this.selectSpeaker = false;
    this.workerGeneration = this.worker().generation;
    this.revision = 0;
    this.paused = false;
    this.session = 0;
  }
  worker() { return this.deps.radioGet?.() || {available:false,message:'语音引擎尚未就绪'}; }
  dispatch(fn) {
    const result = this.tail.then(fn,fn);
    this.tail = result.catch(()=>{});
    return result;
  }
  get active() { return !!this.epoch && this.online && !this.paused && this.prefs.mode !== 'off'; }
  get canReceive() { return this.active && this.prefs.speakerOn && (this.current === DESKTOP ?
    !this.deviceError && this.worker().playbackOk !== false : this.validPhone(this.current)); }
  get transmitting() {
    return !!this.sender && !!this.current && (!this.pttDeadline || this.clock() < this.pttDeadline) && this.active && this.prefs.micOn && this.prefs.micVolume > 0
      && (this.current === DESKTOP ? !this.deviceError && this.worker().captureOk !== false : this.validPhone(this.current));
  }
  state(deviceId = '') {
    const cfg = this.prefs;
    const key = deviceId ? hashId(deviceId) : '';
    const local = this.worker();
    const phone = endpoint(this.current) === 'phone';
    const owned = !!key && phone && key === this.current;
    const release = !!key && this.pending?.device === key;
    const available = !this.paused && (!!this.current || (!this.epoch && !!local.available));
    const needsConfirm = cfg.mode === 'vox' && !!this.current && cfg.micOn && !this.transmitting;
    let message = this.paused ? '电脑正在更新，已暂停小队收发' : phone ? '' : this.deviceError || this.syncError || '';
    if (!message && this.pending) message = '正在等待原设备释放麦克风和扬声器';
    if (!message && !this.online && this.epoch) message = '小队正在恢复连接，已暂停收发';
    if (!message && !available && cfg.strategy === 'remember') {
      message = cfg.remembered ? '记住的设备不可用，请手动重新选择收发端' : '请先选择要记住的收发端';
    }
    if (!message && needsConfirm) message = '发射已停止，请确认重新开启麦克风';
    if (!message && !phone) message = local.message || (!available ? '电脑音频不可用，请检查星声运行环境和设备':'');
    return {
      mode:cfg.mode,strategy:cfg.strategy,endpoint:endpoint(this.current),remembered:cfg.remembered,
      micOn:cfg.micOn,speakerOn:cfg.speakerOn,micVolume:cfg.micVolume,speakerVolume:cfg.speakerVolume,
      micDevice:cfg.micDevice,speakerDevice:cfg.speakerDevice,micDeviceName:local.micDeviceName || '',
      speakerDeviceName:local.speakerDeviceName || '',pttKey:cfg.pttKey,
      available,active:this.active,transmitting:this.transmitting,clientAudio:phone,owned,release:!!release,
      lease:this.lease,leaseMs:LEASE_MS,needsConfirm,stream:this.stream,epoch:this.epoch,
      message,suspended:this.paused || !!this.pending || !this.online,phoneAvailable:!!this.phone(),
      captureOk:phone || !!local.captureOk,playbackOk:phone || !!local.playbackOk,
      mix:{...this.mix},txFrames:this.stats.sent,rxFrames:this.stats.received,
      txBytes:this.stats.sent*320,rxBytes:this.stats.received*320,
      dropFrames:this.queue.dropped+this.stats.invalid+this.stats.late+(Number(local.dropFrames)||0)
    };
  }
  diagnostics() {
    const worker = this.worker();
    return {...this.stats,queueDrops:this.queue.dropped,bySource:this.queue.count(),
      worker:{capture:Number(worker.txFrames)||0,playback:Number(worker.rxFrames)||0,dropped:Number(worker.dropFrames)||0,
        sources:worker.sources || {}}};
  }
  emit() { this.deps.emit?.(this.state()); }
  begin(epoch,selfId) {
    this.end();
    this.epoch = epoch;
    this.selfId = selfId;
    this.online = true;
    return this.refresh();
  }
  end() {
    // 退房后可马上加入另一房。旧手机可能尚未收到退房事件，须等它停止或者租期结束。
    if (this.validPhone(this.current)) this.pending = {device:this.current,until:this.phones.get(this.current).until};
    this.session++;
    this.stopTx();
    this.online = false;
    this.epoch = '';
    this.selfId = '';
    this.phones.clear();
    this.manual = '';
    this.current = '';
    this.queue.reset();
    this.mix = Object.create(null);
    this.members.clear();
    this.lease++;
    this.revision++;
    this.lastSync = '';
    // 立即取消发射许可。关闭 worker 的请求在下一个授权之前完成。
    return this.dispatch(async()=>{
      if (!await this.sync() && this.worker().capturing) this.pending = {device:DESKTOP,until:Infinity};
    });
  }
  // Drop ownership synchronously. A reconnect can arrive in the same tick, before the
  // serialized worker command runs. It must never keep the old microphone open.
  interrupt() {
    if (this.validPhone(this.current)) {
      this.pending = {device:this.current,until:this.phones.get(this.current).until};
    }
    this.session++;
    this.lease++;
    this.revision++;
    this.stopTx();
    this.current = '';
    this.manual = '';
    this.queue.reset();
    for (const phone of this.phones.values()) phone.available = false;
    this.emit();
    return this.dispatch(async()=>{
      const stopped = await this.sync();
      if (!stopped && this.worker().capturing) {
        this.pending = {device:DESKTOP,until:Infinity};
        throw new Error('电脑麦克风未确认停止');
      }
    });
  }
  suspend(paused = true) {
    if (paused && !this.paused) {
      this.paused = true;
      return this.interrupt();
    }
    if (paused) {
      return this.dispatch(async()=>{
        if (!await this.sync() && this.worker().capturing) throw new Error('电脑麦克风未确认停止');
      });
    }
    this.paused = false;
    return this.dispatch(async()=>{ await this.reconcile(); this.emit(); });
  }
  setOnline(value) {
    if (this.online === value) return;
    this.online = value;
    if (!value) {
      this.interrupt();
      return;
    }
    this.refresh();
  }
  roster(ids) {
    const next = new Set(ids);
    next.delete(this.selfId);
    const changed = this.members.size !== next.size || Array.from(this.members).some(id=>!next.has(id));
    if (!changed) return;
    this.members = next;
    this.queue.retain(next);
    for (const id of Object.keys(this.mix)) if (!next.has(id)) delete this.mix[id];
    if (this.current === DESKTOP && this.active) this.dispatch(()=>this.sync());
  }
  validPhone(id) {
    const record = id && this.phones.get(id);
    return !!record && record.available && record.until > this.clock();
  }
  phone(preferred) {
    if (this.validPhone(preferred)) return preferred;
    if (this.validPhone(this.current)) return this.current;
    for (const key of this.phones.keys()) if (this.validPhone(key)) return key;
    return '';
  }
  desired() {
    if (!this.epoch || !this.online || this.paused) return '';
    const desktop = this.worker().available && !this.deviceError ? DESKTOP : '';
    if (this.prefs.strategy === 'remember') {
      if (this.prefs.remembered === 'desktop') return desktop;
      return this.validPhone(this.prefs.rememberedPhone) ? this.prefs.rememberedPhone : '';
    }
    if (this.prefs.strategy === 'desktop') return this.validPhone(this.manual) ? this.manual : desktop;
    return this.phone() || desktop;
  }
  stopTx() { this.sender = ''; this.pttDeadline = 0; this.stream = ''; this.seq = 0; }
  startTx(key) {
    if (this.sender === key && this.stream) return;
    this.sender = key;
    this.stream = S.genNonce();
    this.seq = 0;
  }
  resetEngine() {
    if (this.current === DESKTOP) {
      this.stopTx();
      this.current = '';
      this.queue.reset();
      this.lease++;
      this.revision++;
    }
    this.lastSync = '';
    this.refresh();
  }
  async sync() {
    const enabled = this.current === DESKTOP;
    const cfg = {
      capture:enabled && this.transmitting,playback:enabled && this.canReceive,
      micVolume:100,speakerVolume:this.prefs.speakerVolume,micDevice:this.prefs.micDevice,speakerDevice:this.prefs.speakerDevice,
      micDeviceLabel:this.prefs.micDeviceLabel,speakerDeviceLabel:this.prefs.speakerDeviceLabel,
      lease:this.lease,epoch:this.epoch,stream:this.stream,mix:this.mix,members:Array.from(this.members).sort()
    };
    const signature = JSON.stringify(cfg);
    cfg.selectMic = this.selectMic;
    cfg.selectSpeaker = this.selectSpeaker;
    if (this.selectMic || this.selectSpeaker) this.lastSync = '';
    if (signature === this.lastSync || !this.deps.radioSet) return true;
    if (!enabled && !this.worker().available && !this.worker().capturing && !this.lastSync && !cfg.selectMic && !cfg.selectSpeaker) return true;
    this.lastSync = signature;
    this.selectMic = this.selectSpeaker = false;
    let result;
    try { result = await this.deps.radioSet(cfg); } catch { result = {ok:false}; }
    if (result?.ok === false) {
      this.stopTx();
      this.lastSync = '';
      this.syncError = result.message || '电脑音频同步失败，请检查语音进程';
      return false;
    }
    this.syncError = '';
    return true;
  }
  async reconcile() {
    const now = this.clock();
    const worker = this.worker();
    if (worker.generation !== this.workerGeneration) {
      this.workerGeneration = worker.generation;
      if (this.current === DESKTOP) { this.current = ''; this.stopTx(); this.queue.reset(); this.lease++; }
      this.lastSync = '';
    }
    const released = !!this.pending && this.pending.until <= now;
    if (released) this.pending = null;
    if (this.manual && !this.validPhone(this.manual)) this.manual = '';
    const wanted = this.desired();
    if (this.pending || this.current === wanted) return released;
    const old = this.current;
    const revision = ++this.revision;
    this.stopTx();
    this.current = '';
    this.queue.reset();
    this.lease++;
    this.stats.transitions++;
    if (old && old !== DESKTOP && this.validPhone(old)) {
      this.pending = {device:old,until:this.phones.get(old).until};
    }
    if (old === DESKTOP) {
      const stopped = await this.sync();
      if (!stopped && this.worker().capturing) {
        this.pending = {device:DESKTOP,until:Infinity};
      }
    }
    if (this.pending || revision !== this.revision) return true;
    this.current = this.desired();
    await this.sync();
    return true;
  }
  refresh() {
    return this.dispatch(async()=>{ if (await this.reconcile()) this.emit(); });
  }
  tick() {
    const now = this.clock();
    if (this.pttDeadline && now >= this.pttDeadline) {
      this.stopTx();
      this.lease++;
      this.revision++;
      this.dispatch(async()=>{ await this.sync(); this.emit(); });
    }
    if (this.pending?.device === DESKTOP && !this.worker().capturing) this.pending = null;
    if (this.pending ? this.pending.until <= now : this.current !== this.desired() ||
         this.worker().generation !== this.workerGeneration) this.refresh();
  }
  disconnect(deviceId) { this.revoke(deviceId,false); }
  revoke(deviceId,permanent = true) {
    const id = hashId(deviceId);
    const phone = this.phones.get(id);
    if (phone && permanent) phone.revoked = true;
    if (this.sender === id || this.current === id) {
      this.stopTx();
      this.lease++;
      this.revision++;
      if (this.current === id) {
        this.pending = {device:id,until:phone?.until || this.clock()};
        this.current = '';
        this.queue.reset();
      }
      this.dispatch(async()=>{ await this.sync(); await this.reconcile(); this.emit(); });
    }
    if (phone) phone.available = false;
    if (this.manual === id) this.manual = '';
  }

  set(body,deviceId,authorized = ()=>true) {
    const session = this.session;
    return this.dispatch(async()=>{
      const id = hashId(deviceId);
      const error = (code,hint)=>({...P.fail(code,hint),radio:this.state(deviceId)});
      const ok = ()=>({ok:true,radio:this.state(deviceId)});
      if (!authorized()) return error('not_authorized');
      if (this.paused || this.session !== session) return error('stale_lease');
      if (!isObject(body)) return error('bad_request');
      if (body.epoch && body.epoch !== this.epoch) return error('stale_room');
      const has = key=>Object.hasOwn(body,key);
      if (has('released')) {
        if (body.released !== true || this.pending?.device !== id || body.lease !== this.lease) return error('stale_lease');
        this.pending = null;
        await this.reconcile();
        this.emit();
        return ok();
      }
      if (has('clientAudio')) {
        if (!this.epoch || body.epoch !== this.epoch) return error('stale_room');
        if (!Number.isSafeInteger(body.lease) || body.lease < 0) return error('stale_lease');
        const old = this.phones.get(id);
        if (typeof body.clientAudio !== 'boolean' || !Number.isSafeInteger(body.clientSeq) || body.clientSeq <= 0 ||
            (old && body.clientSeq <= old.seq) || old?.revoked) return error('stale_lease');
        const available = body.clientAudio && body.permission === true && body.foreground === true;
        // 即使到期后的首个请求早于定时器，也先撤掉旧端及其发射许可。
        if (old && this.current === id && !this.validPhone(id)) {
          await this.reconcile();
          if (!authorized() || session !== this.session || old.revoked) return error('stale_lease');
          this.emit();
        }
        if (available && body.lease && body.lease !== this.lease) {
          // 只返回交接状态，过期的续租包没有接管权。原端可据此确认释放。
          if (old) old.seq = body.clientSeq;
          return ok();
        }
        const wasAvailable = this.validPhone(id);
        this.phones.set(id,{seq:body.clientSeq,available,until:available ? this.clock()+LEASE_MS : 0});
        if (!available) {
          if (this.pending?.device === id) this.pending = null;
          if (this.manual === id) this.manual = '';
        }
        const changed = await this.reconcile();
        if (changed || wasAvailable !== available) this.emit();
        return ok();
      }
      const next = {...this.prefs};
      for (const key of ['micOn','speakerOn','ptt','confirm','watch']) if (has(key) && typeof body[key] !== 'boolean') return error('bad_request');
      for (const key of ['micVolume','speakerVolume']) if (has(key)) {
        if (!modeVolume(body[key])) return error('bad_request','音量范围为 0% 至 200%');
        next[key] = Math.round(body[key]);
      }
      if (has('mode') && !S.RADIO_MODES.includes(body.mode)) return error('bad_request','对讲模式无效');
      if (has('strategy') && !S.STRATEGIES.includes(body.strategy)) return error('bad_request','收发策略无效');
      if (has('pttKey') && (!S.validPttKey(body.pttKey) || this.deps.keyConflict?.(body.pttKey))) {
        return error('bad_request','快捷键无效或与系统操作冲突，请更换');
      }
      for (const key of ['mode','strategy','micOn','speakerOn','pttKey']) if (has(key)) next[key] = body[key];
      for (const field of DEVICE_FIELDS) if (has(field)) {
        const value = S.cleanRadioDevice(body[field]);
        if (!value && !['','auto','-1',-1,null].includes(body[field])) return error('bad_device');
        const kind = field === 'micDevice' ? 'in':'out';
        if (value && !this.devices.length) await this.audioDevices(true);
        const device = this.devices.find(d=>d.kind === kind && d.id === value);
        if (value && !device) return error('bad_device','设备列表已变化，请刷新后选择');
        next[field] = value;
        next[field+'Label'] = device?.name || '';
      }
      const strategyChanged = next.strategy !== this.prefs.strategy;
      let manual = strategyChanged ? '' : this.manual;
      if (has('endpoint')) {
        if (next.strategy === 'auto') return error('bad_request','自动接管时由星桥选择设备');
        if (!['desktop','phone'].includes(body.endpoint)) return error('bad_device');
        const pick = body.endpoint === 'phone' ? this.phone(id) : DESKTOP;
        if (!pick || (pick === DESKTOP && (!this.worker().available || this.deviceError))) return error('bad_device','收发端不可用，请检查设备与录音授权');
        if (next.strategy === 'remember') {
          next.remembered = body.endpoint;
          next.rememberedPhone = pick === DESKTOP ? '' : pick;
        } else manual = pick === DESKTOP ? '' : pick;
      }
      const deviceChanged = DEVICE_FIELDS.some(f=>has(f));
      const requestedTx = body.ptt === true || body.confirm === true;
      if (requestedTx || body.ptt === false) {
        if (this.pttDeadline && this.clock() >= this.pttDeadline) {
          this.stopTx();
          this.lease++;
          this.revision++;
          await this.sync();
          this.emit();
          return error('stale_lease');
        }
        if (strategyChanged || has('endpoint') || has('mode') || deviceChanged) return error('bad_request','请在设备切换后重新按下');
        if (body.lease !== this.lease || !this.current || (this.current !== DESKTOP && this.current !== id)) return error('stale_lease');
        if (requestedTx && (!this.active || !next.micOn || next.micVolume === 0 || this.desired() !== this.current)) return error('stale_lease');
        if (requestedTx && this.current === DESKTOP && this.worker().captureOk === false) return error('bad_device','麦克风不可用');
        if ((body.ptt === true && next.mode !== 'ptt') || (body.confirm === true && next.mode !== 'vox')) return error('bad_request');
        if (this.sender && this.sender !== id) return error('busy','另一个控制端正在发射');
      }
      if (!authorized()) return error('not_authorized');
      if (session !== this.session) return error('stale_lease');
      const previous = this.prefs;
      const edited = JSON.stringify(next) !== JSON.stringify(previous);
      if (edited) {
        try { this.prefs = this.store.saveRadio(next); } catch { return error('save_failed'); }
      }
      if (deviceChanged) {
        this.deviceError = '';
        this.selectMic = has('micDevice');
        this.selectSpeaker = has('speakerDevice');
      }
      this.manual = manual;
      const mustStop = strategyChanged || deviceChanged || next.mode !== previous.mode ||
        next.pttKey !== previous.pttKey || !next.micOn || next.micVolume === 0;
      if (mustStop || (body.ptt === false && previous.mode === 'ptt')) this.stopTx();
      if (!next.speakerOn || next.mode === 'off') this.queue.reset();
      if (strategyChanged || deviceChanged || next.pttKey !== previous.pttKey) this.lease++;
      const changed = await this.reconcile();
      if (!authorized()) return error('not_authorized');
      if (session !== this.session) return error('stale_lease');
      if (requestedTx && (changed || this.lease !== body.lease)) return error('stale_lease');
      const explicitVox = previous.mode !== 'vox' && next.mode === 'vox' && !strategyChanged && !has('endpoint') && !deviceChanged;
      if ((requestedTx || explicitVox) && !changed && this.active && next.micOn && next.micVolume > 0 &&
          (this.current === DESKTOP ? this.worker().captureOk !== false : this.current === id)) this.startTx(id);
      if (body.ptt === true && this.sender === id) this.pttDeadline = this.clock()+PTT_WATCH_MS;
      const synced = await this.sync();
      if (!authorized()) { this.revoke(deviceId); return error('not_authorized'); }
      this.emit();
      if (!synced && requestedTx) return error('bad_device',this.syncError);
      return ok();
    });
  }
  setMix(body,deviceId,authorized = ()=>true) {
    const session = this.session;
    return this.dispatch(async()=>{
      if (!authorized()) return P.fail('not_authorized');
      if (this.paused || this.session !== session) return P.fail('stale_lease');
      if (body?.epoch && body.epoch !== this.epoch) return P.fail('stale_room');
      const id = body?.memberId;
      if (!this.members.has(id)) return P.fail('not_found');
      if (Object.hasOwn(body,'volume') && !modeVolume(body.volume)) return P.fail('bad_request','队员音量范围为 0% 至 200%');
      if (Object.hasOwn(body,'muted') && typeof body.muted !== 'boolean') return P.fail('bad_request');
      const old = this.mix[id] || {volume:100,muted:false};
      this.mix[id] = {volume:Math.round(body.volume ?? old.volume),muted:body.muted ?? old.muted};
      if (this.current === DESKTOP) await this.sync();
      this.emit();
      return {ok:true,radio:this.state(deviceId)};
    });
  }
  async audioDevices(force = false) {
    let raw;
    try { raw = await this.deps.radioDevices?.(force); } catch {}
    if (!raw?.ok) return {...P.fail('bad_device',raw?.message || '音频设备不可用，请检查星声运行环境'),devices:[],advancedDevices:[]};
    const clean = list=>{
      const seen = new Set();
      return (Array.isArray(list) ? list : []).filter(d=>d && ['in','out'].includes(d.kind) && d.active !== false && d.available !== false && S.cleanRadioDevice(d.id))
        .map(d=>({id:String(d.id),kind:d.kind,name:S.cleanText(d.displayName || d.name,120),default:!!d.default,api:S.cleanText(d.api,40)}))
        .filter(d=>{ const k = d.kind+'|'+d.id; if (seen.has(k)) return false; seen.add(k); return true; });
    };
    const devices = clean(raw.devices);
    const advancedDevices = clean(raw.advancedDevices || raw.devices);
    this.devices = advancedDevices.length ? advancedDevices : devices;
    const invalid = DEVICE_FIELDS.some(f=>this.prefs[f] && !this.devices.some(d=>
      d.id === this.prefs[f] && d.kind === (f === 'micDevice' ? 'in':'out') &&
      (!this.prefs[f+'Label'] || this.prefs[f+'Label'] === d.name)));
    if (invalid && !this.deviceError) {
      this.deviceError = '已选电脑音频设备已移除或变更，请重新选择，已暂停外放';
      if (this.current === DESKTOP) this.stopTx();
      this.refresh();
    }
    return {ok:true,devices,advancedDevices,micDevice:this.prefs.micDevice,speakerDevice:this.prefs.speakerDevice,
      defaultMic:String(raw.defaultMic ?? ''),defaultSpeaker:String(raw.defaultSpeaker ?? ''),
      micDeviceName:S.cleanText(raw.micDeviceName,120),speakerDeviceName:S.cleanText(raw.speakerDeviceName,120),
      message:this.deviceError || S.cleanText(raw.message,160)};
  }
  capture(pcm,meta = {},phoneId = '') {
    const now = this.wall();
    if (!this.transmitting || meta.lease !== this.lease ||
        (this.current === DESKTOP ? !!phoneId : !phoneId || this.current !== phoneId || !this.validPhone(phoneId)) ||
        this.stream !== meta.stream) { this.stats.denied++; return false; }
    const scaled = applyMicGain(pcm,this.prefs.micVolume);
    if (!scaled) { this.stats.invalid++; return false; }
    this.stats.captured++;
    const frame = {v:P.V,epoch:this.epoch,from:this.selfId,stream:this.stream,seq:++this.seq,at:now,pcm:scaled};
    if (this.deps.send?.(frame) === false) return false;
    this.stats.sent++;
    return true;
  }
  tx(body,deviceId) {
    const id = hashId(deviceId);
    const reject = code=>({...P.fail(code),radio:this.state(deviceId)});
    if (id !== this.current || !this.validPhone(id) || body?.lease !== this.lease || !this.transmitting ||
        body.stream !== this.stream) return reject('stale_lease');
    if (!Array.isArray(body.frames) || !body.frames.length || body.frames.length > 48 || !body.frames.every(isValidPcmB64)) return reject('bad_request');
    let accepted = 0;
    for (const pcm of body.frames) if (this.capture(pcm,body,id)) accepted++;
    // Phone heartbeats keep the device lease only. If a button-up request is lost,
    // a stopped recording must not leave the sender active through later heartbeats.
    if (accepted && this.prefs.mode === 'ptt') this.pttDeadline = this.clock()+PTT_WATCH_MS;
    return {ok:true,accepted,transmitting:this.transmitting,radio:this.state(deviceId)};
  }
  receive(data) {
    if (!this.canReceive || !this.members.has(data?.from)) return false;
    const frame = validateFrame(data,this.epoch,data.from,this.wall());
    if (!frame) { this.stats.invalid++; return false; }
    if (!this.queue.accept(frame)) return false;
    this.stats.received++;
    if (this.current === DESKTOP) {
      if (this.deps.radioPlay?.({...frame,lease:this.lease})) {
        this.queue.source(frame.from).stats.delivered++;
        this.stats.played++;
      } else this.stats.late++;
    } else if (this.validPhone(this.current)) this.queue.enqueue(frame);
    else return false;
    return true;
  }
  rx(after,lease,deviceId) {
    const id = hashId(deviceId);
    const radio = this.state(deviceId);
    if (id !== this.current || lease !== this.lease || !this.validPhone(id)) return {...P.fail('stale_lease'),frames:[],seq:0,radio};
    if (!Number.isSafeInteger(after) || after < 0 || after > this.queue.cursor) return {...P.fail('bad_request'),frames:[],seq:0,radio};
    return {...this.queue.drain(after),mode:radio.mode,clientAudio:radio.clientAudio,transmitting:radio.transmitting,radio};
  }
}
module.exports = {Radio,LEASE_MS,PTT_WATCH_MS,hashId};

