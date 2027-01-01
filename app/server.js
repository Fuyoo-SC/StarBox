/*
 * StarCitizen phone MFD — local bridge server.
 *
 * - Connects to the game's local gRPC Telemetry service (127.0.0.1:2942)
 *   using the passphrase stored in the game profile (attributes.xml).
 * - Re-broadcasts the newest telemetry frame to phones / tablets on the LAN
 *   through Server-Sent Events (SSE), and serves the dashboard web app.
 * - Proxies game actions (TriggerGameAction / ListTriggerableActions) so the
 *   touch tiles on the dashboard can send commands back to the game.
 *
 * Usage:  node server.js [--demo]
 *         SC_PASSPHRASE=... node server.js   (override passphrase)
 *
 * Unofficial fan tool. Not affiliated with, endorsed by or supported by Roberts Space Industries
 * or Cloud Imperium Games. The game telemetry passphrase is never stored in this repository: it is
 * read from the local game profile at run time, or supplied through SC_PASSPHRASE.
 *
 * Devices request approval on the PC. Credentials never go in URLs.
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const net = require('net');
// 星桥程序（StarBoxBridge.exe）内置的按键音效播放管道：移动端选择「电脑」作为音效播放源时，把按键音发给星桥由电脑声卡即时播放
let _soundSock = null;
function sendKeySoundToBridge(msg) {
  try {
    const pipe = '\\\\.\\pipe\\StarBoxBridgeKeySound';
    const line = JSON.stringify(msg) + '\n';
    if (_soundSock && !_soundSock.destroyed && _soundSock.writable) { _soundSock.write(line); return; }
    const s = net.connect(pipe);
    s.on('connect', () => { try { s.write(line); } catch (_) {} });
    s.on('error', () => { try { s.destroy(); } catch (_) {} });
    s.on('close', () => { if (_soundSock === s) _soundSock = null; });
    _soundSock = s;
  } catch (_) {}
}
const grpc = require('@grpc/grpc-js');
const protoLoader = require('@grpc/proto-loader');
const vm = require('vm');
const { VoiceManager } = require('./voice-manager');
const voiceAssistant = require('./voice-assistant/manager');
const debugLog = require('./debug-log');
const socialClient = require('./social-client');
const { ControlStateMachine, snapshotFromFrame } = require('./control-state');

const VERSION = '17.0.6-Alpha1261231_3';
const BUILD=83;
const DEMO = process.argv.includes('--demo') || process.env.MFD_DEMO === '1';
const PORT = Number(process.env.PORT || (DEMO ? 8788 : 8787));
const GAME_ENDPOINT = /^127\.0\.0\.1:\d{1,5}$/.test(process.env.SC_TELEMETRY_HOST||'')?process.env.SC_TELEMETRY_HOST:'127.0.0.1:2942';
const STATE_DIR=path.resolve(process.env.SB_STATE_DIR||
  (DEMO?path.join(os.tmpdir(),'StarBox-Demo-'+PORT):path.join(process.env.LOCALAPPDATA||os.homedir(),'StarBox','state-v2')));
fs.mkdirSync(STATE_DIR,{recursive:true,mode:0o700});
const {ShipLibrary}=require('./ship-library');
const {UpdateSource}=require('./update-source');
const ships=new ShipLibrary(path.join(STATE_DIR,'ships'));
const updates=new UpdateSource({version:VERSION,build:BUILD,folder:process.env.SB_UPDATE_DIR||path.resolve(__dirname,'..')});
const PROTO_DIR = path.join(__dirname, '..', 'proto');
const PUBLIC_DIR = path.join(__dirname, 'public');
// The game profile (attributes.xml) can live anywhere the RSI launcher was pointed at; profile.js
// locates it automatically (SC_ATTRIBUTES still overrides).
const profile = require('./profile');

// ---------------------------------------------------------------------------
// gRPC client
// ---------------------------------------------------------------------------
const packageDef = protoLoader.loadSync('sc/game/telemetry/v1/api.proto', {
  includeDirs: [PROTO_DIR],
  keepCase: false,
  longs: String,
  enums: String,
  defaults: true,
  oneofs: true,
});
const proto = grpc.loadPackageDefinition(packageDef).sc.game.telemetry.v1;
const TelemetryClient = proto.GameTelemetryService;


function gameEndpoint(){return GAME_ENDPOINT;}
function getPassphrase(){return DEMO?'':process.env.SC_PASSPHRASE||profile.readPassphraseFromProfile();}
function authMeta() {
  const meta = new grpc.Metadata();
  meta.set('authorization', 'Bearer ' + getPassphrase());
  return meta;
}


// The optional short code only identifies this PC. It can never authorize any operation by itself.
const PAIRING_CODE=/^\d{6}$/.test(process.env.MFD_PAIRING||'')?process.env.MFD_PAIRING:String(crypto.randomInt(100000,1000000));
// Per-IP throttle for /api/pair: a six-digit code must not be brute-forceable online.
const pairFailures = new Map();
function pairBlocked(ip) {
  const e = pairFailures.get(ip);
  if (!e) return false;
  if (Date.now() > e.until) { pairFailures.delete(ip); return false; }
  return e.n >= 8;
}
function notePairFailure(ip) {
  const now = Date.now();
  const e = pairFailures.get(ip) || { n: 0, until: now + 60000 };
  e.n += 1;
  e.until = now + 60000;
  pairFailures.set(ip, e);
  if (pairFailures.size > 256) {
    for (const [k, v] of pairFailures) if (now > v.until) pairFailures.delete(k);
  }
}

const state = {
  connected: false,
  status: 'connecting',     // connecting | live | stale | offline | auth_error
  lastError: '',
  frame: null,
  frameReceivedAt: 0,
  seq: '',
  hz: 0,
  frameTimes: [],
  actionKeys: {},           // logical key -> engine action name
  actions: [],
  actionsFetchedAt: 0,
};

// P0-01：动作元数据集中在 app/public/cockpit-data.js（window.SB_CONTROL_META），星桥只读取不复制。
function loadControlMeta() {
  try {
    const code = fs.readFileSync(path.join(PUBLIC_DIR, 'cockpit-data.js'), 'utf8');
    const sandbox = { window: {} };
    vm.runInNewContext(code, sandbox, { timeout: 1000 });
    return (sandbox.window && sandbox.window.SB_CONTROL_META) || {};
  } catch (_) { return {}; }
}
// No global delay. Combine only repeated presses of the same action on one device.
const CONTROL_DEDUPE_MS = 60;
const CONTROL_RECEIPT_TIMEOUT_MS = Number(process.env.CONTROL_RECEIPT_TIMEOUT_MS || 8000);
const CONTROL_TOKEN_TTL_MS = Number(process.env.CONTROL_TOKEN_TTL_MS || 8000);
const control = new ControlStateMachine({
  meta: loadControlMeta(),
  dedupeMs: CONTROL_DEDUPE_MS,
  receiptTimeoutMs: CONTROL_RECEIPT_TIMEOUT_MS,
  tokenTtlMs: CONTROL_TOKEN_TTL_MS,
  onResult:(result,deviceId)=>emit('control_result',result,deviceId),
  trigger: (action, holdMs, cb) => triggerAction(action, holdMs, cb),
});

const sseClients=new Set();
let lastBroadcastAt=0,pendingBroadcast=null,squad=null;
const {DeviceTrust,secretEqual,bearer}=require('./device-trust');
const {handleApproval,localOnly,bridgeCallAllowed}=require('./approval');
const {JumpState}=require('./jump-state');
const jump=new JumpState();
// StarBridge star-map resolver: address telemetry at 1 Hz, player/squad map fix at 5 s.
const {Locator: MapLocator,setRouteContext}=require('./map-locator');
const mapLocator=new MapLocator();
const trust=new DeviceTrust({dir:path.join(STATE_DIR,'trust'),onRevoke(deviceId){
  control.revoke(deviceId);
  clearLandingHint(deviceId);
  for(const res of sseClients)if(res.deviceId===deviceId){
    sseClients.delete(res);
    try{res.end('event: revoked\ndata: {"authRequired":true}\n\n');}catch{}
  }
  squad?.revoke(deviceId);
}});
function emit(type,data,deviceId){
  if(!/^[a-z_]+$/.test(type))return;
  const msg='event: '+type+'\ndata: '+JSON.stringify(data)+'\n\n';
  for(const res of sseClients)if(!deviceId||res.deviceId===deviceId)writeEvent(res,msg);
}
function writeEvent(res,msg){
  if(res.writableEnded||res.destroyed)return;
  if(res.writableLength>2*1024*1024){res.destroy();return;}
  try{res.write(msg);}catch{res.destroy();}
}
const voice=new VoiceManager({stateDir:path.join(STATE_DIR,"squad"),demo:DEMO,version:VERSION,
  getLink:()=>({endpoint:gameEndpoint(),passphrase:getPassphrase()}),
  onDialogue:data=>emit('dialogue',data),
  // 17.0.6-Alpha1261230_8 T09g：语音队列快照经 SSE 全量下发（voice_queue，data={seq,queue,current}，客户端按 seq 去重）。
  onSpeechQueue:data=>emit('voice_queue',data)});
let landingHint=null, hintCommands=Promise.resolve();
function clearLandingHint(deviceId){
  if(!landingHint||(deviceId&&landingHint.owner!==deviceId))return;
  landingHint=null;
  // This only ends a reminder. A slow start must complete before its cancellation is sent.
  hintCommands=hintCommands.then(()=>voice.ready&&voice.call('landing_hint',{action:'stop'})).catch(()=>{});
}
function hintContext(){
  return JSON.stringify([control.snapshot.session,control.context.shipId,control.context.seat]);
}
async function setLandingHint(action,deviceId,authorized){
  if(action!=='start'&&action!=='stop')return {ok:false,error:'请选择开启或关闭进近提醒'};
  const start=action==='start';
  if(start&&(!control.active||!control.context.seat||!state.connected))
    return {ok:false,error:'请先在驾驶席连接遥测'};
  const request=start?{owner:deviceId,context:hintContext()}:null;
  landingHint=request;
  const cancelled={ok:false,error:'连接或席位已改变，请重新检查进近提醒'};
  const command=hintCommands.then(()=>{
    if(start&&(landingHint!==request||!authorized()||syncUpdateState()))return cancelled;
    return voice.call('landing_hint',{action},12000);
  });
  hintCommands=command.catch(()=>{});
  const result=await command;
  if(!authorized()||landingHint!==request)return cancelled;
  if(!result.ok)landingHint=null;
  return result;
}
if(process.env.SB_NO_SQUAD!=='1'){
  const {createSquadAPI}=require('./squad-api');
  squad=createSquadAPI({voice,httpPort:PORT,version:VERSION,stateDir:path.join(STATE_DIR,'squad'),emit,getTelemetry:()=>state.frame});
}
// 社交客户端：/api/social/* 与 WS 长连接；初始化失败不影响星桥启动
try{
  socialClient.init({stateDir:STATE_DIR,port:PORT,voice,debugLog,publicDir:PUBLIC_DIR,
    getTelemetry:()=>({connected:state.connected,status:state.status,frame:state.frame,frameReceivedAt:state.frameReceivedAt})});
}catch(e){try{debugLog.push('social','初始化失败 '+((e&&e.message)||e));}catch(_){}}
setInterval(()=>{try{trust.expire();}catch{}},10000).unref();

// The two Windows launchers own separate update journals. Never accept their paths over HTTP.
const updateMarkers=[process.env.SB_UPDATING_MARKER,process.env.SB_PANEL_UPDATING_MARKER]
  .filter(file=>file&&path.isAbsolute(file));
let updating=false, radioSuspended=false, switchingRadio=false;
function updatePending(){
  return updateMarkers.some(file=>{
    try{return !!fs.statSync(file,{throwIfNoEntry:false});}
    catch{return true;}
  });
}
function syncUpdateState(){
  if(!updateMarkers.length)return false;
  const pending=updatePending();
  if(pending&&!updating){
    updating=true;
    clearLandingHint();
    control.invalidate('正在更新，请等待星桥完成自检');
    pushStatus();
  }
  if(!updating||switchingRadio)return updating;
  // A failed microphone stop must be confirmed before any attempt to resume.
  const targetPaused=pending||radioSuspended===null;
  if(radioSuspended!==targetPaused){
    switchingRadio=true;
    Promise.resolve().then(()=>squad?.suspendRadio?.(targetPaused))
      .then(()=>{radioSuspended=targetPaused;})
      .catch(()=>{radioSuspended=null;})
      .finally(()=>{switchingRadio=false;});
  }else if(!pending){
    // The next fresh frame rebuilds capabilities and issues new control tokens.
    updating=false;
    pushStatus();
  }
  return updating;
}
if(updateMarkers.length){
  syncUpdateState();
  setInterval(syncUpdateState,150).unref();
}

function readJsonBody(req,res,limit,cb){
  let size=0,done=false; const parts=[];
  req.on('error',()=>{done=true;});
  req.on('data',chunk=>{
    if(done)return;
    size+=chunk.length;
    if(size>limit){done=true;sendJson(res,{ok:false,error:'内容过大'},413);return;}
    parts.push(chunk);
  });
  req.on('end',()=>{
    if(done)return;
    if(req.device&&trust.lookup(bearer(req))!==req.device){sendJson(res,{ok:false,authRequired:true},401);return;}
    if(req.device&&syncUpdateState())return sendJson(res,{ok:false,status:'STALE',updating:true,error:'星桥正在更新'});
    let j;
    try{
      j=JSON.parse(Buffer.concat(parts).toString()||'{}');
      if(!j||typeof j!=='object'||Array.isArray(j))throw Error();
    }catch{return sendJson(res,{ok:false,error:'请求格式错误'},400);}
    try{Promise.resolve(cb(j)).catch(()=>sendJson(res,{ok:false,error:'操作未完成'},500));}
    catch{sendJson(res,{ok:false,error:'操作未完成'},500);}
  });
}
function voiceStateInfo(){
  return {voiceReady:!!voice.ready,voiceStarting:!!voice.starting,voiceError:voice.lastError?'请在电脑检查语音运行环境':''};
}
function publicStatus(deviceId){
  return {
    mfd:'starbox',version:VERSION,build:BUILD,protocol:2,demo:DEMO,connected:state.connected,status:state.status,updating,
    lastError:state.lastError,hz:Number(state.hz.toFixed(1)),frameReceivedAt:state.frameReceivedAt,
    seq:state.seq,actionKeys:control.active?state.actionKeys:{},actionCount:control.capSet.size,
    control:control.controlPayload(deviceId),jump:state.jump||null,
    ...voiceStateInfo(),authRequired:false,
    // 17.0.7 #28：随状态下发「始终允许」当前值，设备端在申请配对前即可知道是否需要电脑点同意。
    autoApprove:trust.autoApprove(),
  };
}
function discoveryStatus(){
  return {mfd:'starbox',version:VERSION,build:BUILD,protocol:2,demo:DEMO,status:state.status,authRequired:true,updating,
    ...voiceStateInfo(),
    // 未配对设备同样可见「始终允许」（只是一个布尔值，不含敏感信息）。
    autoApprove:trust.autoApprove()};
}
function diagnostics(){
  const live=state.connected&&state.status==='live';
  let hint='请在手机上确认已连接同一网络，使用星桥显示的地址申请配对。';
  if(!voice.ready)hint='请检查语音运行环境。其它仪表仍可使用。';
  if(!live)hint='请在电脑上启动游戏并开启游戏遥测。星桥会自动重连。';
  if(state.status==='auth_error')hint='请在电脑上核对当前游戏的遥测口令。修改后星桥会自动重连。';
  if(state.status==='stale')hint='遥测已停更，请检查游戏连接和遥测设置。收到新数据后会恢复。';
  if(updating)hint='请等待电脑上的更新或恢复自检完成。';
  if(trust.blocked)hint='请检查设备记录的访问权限，修复后重启星桥。';
  return {time:new Date().toISOString(),version:VERSION,build:BUILD,protocol:2,updating,
    bridge:{ok:true,text:updating?'更新中，仅读取遥测':'运行中'},game:{ok:live,text:DEMO?'隔离演示':live?'已连接':state.status==='auth_error'?'口令不匹配':state.status==='stale'?'遥测已停更':'等待遥测'},
    voice:{ok:!!voice.ready,text:voice.ready?'已就绪':voice.starting?'正在启动':'未就绪'},
    network:{ok:true,text:'已连接星桥'},
    devices:{ok:!trust.blocked,text:trust.blocked?'请修复授权记录':trust.sessions.size?'已有设备获准':'等待设备申请'},
    trust:{ok:!trust.blocked,text:trust.blocked?'存储异常':'正常'},hint};
}
function broadcastNow(){
  if(!state.frame||!sseClients.size)return;
  lastBroadcastAt=Date.now();
  const body=JSON.stringify(state.frame);
  for(const res of sseClients){
    // A subscriber may already have received this frame as its initial snapshot.
    if(res.frameSeq===state.seq)continue;
    res.frameSeq=state.seq;
    const status=JSON.stringify(publicStatus(res.deviceId));
    writeEvent(res,'event: frame\ndata: {"now":'+lastBroadcastAt+',"status":'+status+',"frame":'+body+'}\n\n');
  }
}
function pushStatus(){
  for(const res of sseClients)writeEvent(res,'event: status\ndata: '+JSON.stringify({now:Date.now(),status:publicStatus(res.deviceId)})+'\n\n');
}
function lost(status,error=''){
  clearTimeout(pendingBroadcast);
  pendingBroadcast=null;
  for(const res of sseClients)res.frameSeq='';
  state.connected=false;state.frameTimes=[];state.hz=0;state.status=status;state.lastError=error;
  state.frame=null;state.frameReceivedAt=0;state.jump=null;state.actions=[];state.actionKeys={};state.actionsFetchedAt=0;
  // While the same stream is open, a repeated old sample cannot bring stale controls back.
  if(status!=='stale')state.seq='';
  control.invalidate('已断开遥测');clearLandingHint();jump.reset();mapLocator.reset();state.mapFix=null;squad?.frame(null);pushStatus();
}
function subscribe(req,res){
  res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store, no-transform',
    'Connection':'keep-alive','X-Accel-Buffering':'no'});
  res.deviceId=req.device.id;
  res.write('retry: 1000\n\n');
  sseClients.add(res);
  try{debugLog.push('sse','SSE 已连接 '+req.device.id);}catch(_){}
  const status=publicStatus(res.deviceId),now=Date.now();
  writeEvent(res,'event: status\ndata: '+JSON.stringify({now,status})+'\n\n');
  if(state.frame){
    res.frameSeq=state.seq;
    writeEvent(res,'event: frame\ndata: '+JSON.stringify({now,status,frame:state.frame})+'\n\n');
  }
  const room=squad?.snapshot(res.deviceId);
  if(room)writeEvent(res,'event: squad\ndata: '+JSON.stringify(room)+'\n\n');
  const hb=setInterval(()=>{
    if(trust.lookup(bearer(req))!==req.device){res.end();return;}
    writeEvent(res,'event: status\ndata: '+JSON.stringify({now:Date.now(),status:publicStatus(res.deviceId)})+'\n\n');
  },2000);
  res.on('close',()=>{
    clearInterval(hb);sseClients.delete(res);
    try{debugLog.push('sse','SSE 已断开 '+res.deviceId);}catch(_){}
    if(![...sseClients].some(c=>c.deviceId===res.deviceId)){
      control.revoke(res.deviceId);
      clearLandingHint(res.deviceId);
      squad?.disconnect?.(res.deviceId);
    }
  });
}

// v88：网卡名 → 类型（bt/usb/wifi/virtual/eth/other），授权页按 Wi-Fi 默认、USB/蓝牙备选分组展示
function lanKind(name) {
  const n = String(name || '').toLowerCase();
  // 蓝牙先判：蓝牙 PAN 的描述里常带 ndis / network，别被 USB 抢走
  if (n.includes('bluetooth') || n.includes('蓝牙')) return 'bt';
  // 虚拟网卡 / VPN 先于 Wi-Fi、USB：像 "Microsoft Wi-Fi Direct Virtual Adapter" 这种不算真无线
  if (/(vmware|virtual|vbox|vethernet|hyper-v|wsl|tap|loopback|docker|zerotier|radmin|wireguard|tailscale|vpn)/.test(n)) return 'virtual';
  // 中文系统里 USB 共享网卡叫「远程 NDIS …」，所以按 ndis/rndis 一起认
  if (n.includes('usb') || n.includes('rndis') || n.includes('ndis') || n.includes('nat')) return 'usb';
  if (n.includes('wlan') || n.includes('wi-fi') || n.includes('wifi')) return 'wifi';
  if (n.includes('以太网') || n.includes('ethernet') || /\beth\d*\b/.test(n)) return 'eth';
  return 'other';
}
// 17.0.7：网卡名 → 中文标注（无线 / USB 共享 / 蓝牙共享 / 虚拟 VPN），给授权页扫码区用
function lanNote(name) {
  switch (lanKind(name)) {
    case 'bt': return '蓝牙网络共享';
    case 'usb': return 'USB 网络共享';
    case 'wifi': return '无线网络';
    case 'eth': return '有线网络';
    case 'virtual': return '虚拟 / VPN';
    default: return '本机网卡';
  }
}
function lanUrls() {
  const urls = [];
  const ifs = os.networkInterfaces();
  for (const name of Object.keys(ifs)) {
    for (const ni of ifs[name] || []) {
      if (ni.family === 'IPv4' && !ni.internal) {
        urls.push({ name, note: lanNote(name), kind: lanKind(name), address: ni.address, url: `http://${ni.address}:${PORT}/` });
      }
    }
  }
  return urls;
}

// ---------------------------------------------------------------------------
// Frame rate measurement and broadcast at the normal game telemetry cadence.
// ---------------------------------------------------------------------------
// 遥测一旦开始出帧，立刻确保语音内核使用当前口令连接到同一游戏遥测，避免语音端长时间停留在“遥测未连接”。
let lastVoiceLinkSyncAt = 0;
function onFrame(frame) {
  const now = Date.now();
  // FrameHeader.sequence is a uint64. Never round it to a JavaScript number.
  const seq=String(frame?.header?.sequence??'');
  if(!/^\d{1,20}$/.test(seq))return;
  if(state.seq!=='' && BigInt(seq)<=BigInt(state.seq))return;
  state.seq=seq;
  state.jump=jump.step(frame,now);
  if(state.jump)frame.starboxJump=state.jump;else delete frame.starboxJump;
  // 17.0.6-Alpha1261230_8 T14：本机跃迁线（quantum.from/to + routeHistory，最多 3 条历史）
  // 随主遥测快照下发 —— 单人无小队时客户端同样能从 frame.starboxRoute 取到与小队成员摘要同构的字段。
  const _route=jump.routeSnapshot();
  if(_route.quantum.from||_route.quantum.to||_route.routeHistory.length)frame.starboxRoute=_route;
  else delete frame.starboxRoute;
  // 17.0.6-Alpha1261231_2 #10：跃迁途中 / 中断点位置上下文 → 星图定位沿跃迁线推算（小队摘要的定位器共用）。
  setRouteContext(jump.routeContext(now));
  const _mloc=mapLocator.update(frame,now);
  if(_mloc.addr)frame.starboxAddr=_mloc.addr;else delete frame.starboxAddr;
  if(_mloc.map){frame.starboxMap=_mloc.map;state.mapFix=_mloc.map;}else delete frame.starboxMap;
  state.frame=frame;
  squad?.frame(frame);
  state.frameReceivedAt = now;
  state.connected = true;
  state.status = 'live';
  state.lastError = '';
  // P0-01：每帧驱动上下文（船/座位/模式/角色）与遥测回执闭环；上下文变化立即使旧控制 token 失效。
  try {
    const ctxChanged = !updating && control.updateTelemetry(snapshotFromFrame(frame));
    if(landingHint&&(!control.active||landingHint.context!==hintContext()))clearLandingHint();
    if (ctxChanged && DEMO) control.setCapabilities(state.actions,control.contextKey(),now);
    if (ctxChanged && !DEMO) {
      state.actions=[];state.actionKeys={};state.actionsFetchedAt=0;
      // 换船 / 上下座 / 模式变化后重新拉取 ListTriggerableActions，并绑定到新上下文
      refreshActions(() => pushStatus());
    }
  } catch (_) { control.invalidate('遥测格式异常'); clearLandingHint(); }
  if (!DEMO && now - lastVoiceLinkSyncAt > 3000) {
    lastVoiceLinkSyncAt = now;
    try { voice.ensureReadyAndConnected().catch(() => {}); } catch (_) {}
  }
  state.frameTimes.push(now);
  while (state.frameTimes.length > 60) state.frameTimes.shift();
  if (state.frameTimes.length >= 2) {
    const dt = state.frameTimes[state.frameTimes.length - 1] - state.frameTimes[0];
    if (dt > 0) state.hz = (state.frameTimes.length - 1) * 1000 / dt;
  }
  scheduleBroadcast();
}

function scheduleBroadcast() {
  const now = Date.now();
  const minGap = 45;                         // ≈20 Hz, same cadence as the game stream
  if (now - lastBroadcastAt >= minGap) {
    clearTimeout(pendingBroadcast);
    pendingBroadcast=null;
    broadcastNow();
  } else if (!pendingBroadcast) {
    pendingBroadcast=setTimeout(() => { pendingBroadcast=null; broadcastNow(); }, minGap - (now - lastBroadcastAt));
  }
}

let streamCall = null;
let reconnectTimer = null;

function scheduleReconnect(delayMs) {
  if (DEMO) return;
  if (reconnectTimer) return;
  reconnectTimer = setTimeout(() => { reconnectTimer = null; connectStream(); }, delayMs);
}

function connectStream() {
  if (DEMO) return;
  if (streamCall) { try { streamCall.cancel(); } catch (_) {} streamCall = null; }
  const client = new TelemetryClient(gameEndpoint(), grpc.credentials.createInsecure());
  const call = client.telemetryStream({}, authMeta());
  streamCall = call;
  call.on('data', (frame) => { if(streamCall===call)onFrame(frame); });
  call.on('error', (err) => {
    if (streamCall !== call) return;
    streamCall = null;
    lost(err.code===grpc.status.UNAUTHENTICATED?'auth_error':'offline','请检查本机游戏遥测与口令');
    scheduleReconnect(state.status==='auth_error'?5000:2000);
    client.close();
  });
  call.on('end',()=>{
    if(streamCall!==call)return;
    streamCall=null;lost('offline');scheduleReconnect(1500);client.close();
  });
}
function matchActionKeys(actions) {
  const find = (re) => {
    const hit = actions.find(a => re.test(a.actionName || ''));
    return hit ? hit.actionName : '';
  };
  return {
    couple: find(/vector_decoupling_toggle|toggle_coupling/i),
    cruise: find(/ifcs_toggle_cruise|toggle_cruise|ifcs_throttle_set_sticky/i),
    cruise_off: find(/ifcs_throttle_set_normal/i),
    speed_limiter_toggle: find(/ifcs_speed_limiter_toggle/i),
    speed_limiter_up: find(/ifcs_speed_limiter_up/i),
    speed_limiter_down: find(/ifcs_speed_limiter_down/i),
    gear: find(/^v_toggle_landing_(system|gear)$/i),
    vtol: find(/vtol_toggle/i),
    master_scm: find(/master_mode_set_scm/i),
    master_nav: find(/master_mode_set_nav|master_mode_set_navigation/i),
    master_stealth: find(/master_mode_set_stealth/i),
    power_master: find(/^v_power_toggle$/),
    power_weapons: find(/^v_power_toggle_weapons$/),
    power_thrusters: find(/^v_power_toggle_thrusters$/),
    power_shields: find(/^v_power_toggle_shields$/),
    decoy: find(/countermeasure.*decoy|launch.*decoy|decoy/i),
    noise: find(/countermeasure.*noise|launch.*noise|chaff/i),
    ping: find(/invoke_ping/i),
  };
}


let actionRead=null;
function refreshActions(cb=()=>{}){
  if(updating||!state.connected||!control.active){cb(Error('offline'));return;}
  if(DEMO){control.setCapabilities(state.actions);cb();return;}
  const key=control.contextKey(),version=control.version;
  if(actionRead?.version===version){
    actionRead.waiters.push(cb);
    return;
  }
  const read={version,waiters:[cb]};
  actionRead=read;
  const client=new TelemetryClient(gameEndpoint(),grpc.credentials.createInsecure());
  client.listTriggerableActions({},authMeta(),{deadline:Date.now()+4000},(err,response)=>{
    client.close();
    if(read===actionRead)actionRead=null;
    if(version!==control.version||key!==control.contextKey())err=Error('stale');
    const list=(response?.actions||[]).map(a=>({actionName:a.actionName,category:a.category,holdable:!!a.holdable}));
    if(!err&&control.setCapabilities(list,key,Date.now(),version)){
      state.actions=list;state.actionsFetchedAt=Date.now();state.actionKeys=matchActionKeys(list);pushStatus();
    }
    for(const reply of read.waiters)reply(err);
  });
}
function triggerAction(actionName,holdMs,cb){
  if(DEMO){
    if(process.env.SB_DEMO_ACTION_LOG)fs.appendFileSync(process.env.SB_DEMO_ACTION_LOG,JSON.stringify({actionName,holdMs})+'\n');
    return cb(null,{status:'TRIGGER_GAME_ACTION_STATUS_OK',message:'demo'});
  }
  const client=new TelemetryClient(gameEndpoint(),grpc.credentials.createInsecure(),{'grpc.enable_retries':0});
  const request={actionName};
  if(holdMs>0)request.holdMs=holdMs;
  return client.triggerGameAction(request,authMeta(),{deadline:Date.now()+4000},(err,response)=>{
    client.close();cb(err,response);
  });
}
function startDemo() {
  const demoFile = path.join(__dirname, 'demo-frame.json');
  const frame = JSON.parse(fs.readFileSync(demoFile, 'utf8'));
  state.connected = true;
  state.status = 'live';
  state.actionKeys = { couple: 'v_ifcs_vector_decoupling_toggle', cruise: '', gear: 'v_deploy_landing_system', vtol: 'v_vtol_toggle', master_scm: 'v_master_mode_set_scm', master_nav: 'v_master_mode_set_nav', power_master: 'v_power_toggle', power_weapons: 'v_power_toggle_weapons', power_thrusters: 'v_power_toggle_thrusters', power_shields: 'v_power_toggle_shields' };
  state.actions = [...new Set([...Object.keys(control.metaMap || {}),...Object.values(state.actionKeys),'v_open_all_doors','v_power_set_thrusters_on','v_power_set_thrusters_off','v_power_set_on','v_power_set_off'])].filter(Boolean).filter((id) => !id.startsWith('__')).map((id) => {
    const m = control.metaMap[id] || {};
    return { actionName: id, category: m.icon || 'action', holdable: /invoke_ping|scanning_trigger_scan/.test(id) };
  });
  state.actionsFetchedAt = Date.now();
  onFrame(frame);
  let seq = 1;
  setInterval(() => {
    seq++;
    if(seq%400===0){state.actionsFetchedAt=Date.now();control.setCapabilities(state.actions);}
    frame.header.sequence = String(seq);
    onFrame(frame);
  }, 50);
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------
const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.webmanifest': 'application/manifest+json',
  '.sig':'text/plain; charset=us-ascii',
};

const allowOrigins=new Set((process.env.SB_PANEL_ORIGINS||'').split(',').filter(Boolean));
// Reserved origins for the two native WebViews. Device approval still requires a local request.
allowOrigins.add('https://starbox.local');
allowOrigins.add('http://starbox.harmony.invalid');
const voiceSettingNames=new Set([
  'mute','volume','voice_id','voice_fx','voice_rate','sfx_enabled','squad_alerts','preset','language',
  'alert_frequency','cooldown_seconds','shield_critical_pct','hydrogen_fuel_low_pct','quantum_fuel_low_pct',
  'thirst_low_pct','hunger_low_pct','countermeasure_low_count','hf_alert_freqs',
]);
function sendJson(res,obj,code=200) {
  if(res.headersSent||res.destroyed)return;
  res.writeHead(code,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
  res.end(JSON.stringify(obj));
}
// The iOS QR entry links to the ordinary LAN WebLink with "#ios". Only iPhone/iPad Safari
// navigations receive this tiny helper, and only when that fragment is present: the normal
// web page stays byte-identical for the signed manifest checks and for every other client.
// It waits for the existing "Game link" panel and presses its pairing button once; the PC
// still has to approve the request, and the fragment is removed so a refresh is not a retry.
const iosAutoPair = `(function(){
  if(location.hash!=='#ios')return;
  try{history.replaceState(null,'',location.pathname+location.search);}catch(e){}
  // A freshly scanned iPhone should land on the pairing panel, not the four-tap tutorial.
  // Existing remembered devices keep their saved tutorial state untouched.
  try{if(!localStorage.getItem('starbox.pairedDevice.v2'))localStorage.setItem('sb_tutorial_v1','1');}catch(e){}
  var tries=0,started=false;
  function tick(){
    if(started)return;
    tries++;
    var modal=document.getElementById('linkModal'),ok=document.getElementById('linkOk'),host=document.getElementById('inHost');
    if(modal&&!modal.hidden&&ok&&!ok.disabled&&host&&host.value){started=true;try{ok.click();}catch(e){}return;}
    if(tries<600)setTimeout(tick,250);
  }
  if(document.readyState==='complete')tick();else window.addEventListener('load',tick,{once:true});
  setTimeout(tick,800);
})();`;
function serveStatic(req,res,pathname){
  if(!['GET','HEAD'].includes(req.method))return sendJson(res,{ok:false},405);
  let rel;
  try{rel=decodeURIComponent(pathname==='/'?'index.html':pathname.slice(1));}
  catch{return sendJson(res,{ok:false},400);}
  if(!rel||rel.includes('\\')||rel.includes(':')||rel.includes('\0')||rel.split('/').some(v=>v.startsWith('.')))
    return sendJson(res,{ok:false},400);
  const file=path.resolve(PUBLIC_DIR,rel);
  if(!file.startsWith(PUBLIC_DIR+path.sep))return sendJson(res,{ok:false},403);
  fs.readFile(file,(err,buf)=>{
    if(err)return sendJson(res,{ok:false},404);
    if(rel==='index.html'&&/iPhone|iPad|iPod/i.test(req.headers['user-agent']||'')){
      const html=buf.toString('utf8'),cut=html.lastIndexOf('</body>');
      if(cut>=0)buf=Buffer.from(html.slice(0,cut)+'<script>'+iosAutoPair+'</'+'script>'+html.slice(cut),'utf8');
    }
    res.writeHead(200,{'Content-Type':MIME[path.extname(file).toLowerCase()]||'application/octet-stream',
      'Cache-Control':'no-cache, must-revalidate','Content-Length':buf.length});
    res.end(buf);
  });
}
function originAllowed(req,res){
  const origin=req.headers.origin;
  if(!origin)return true;
  if(origin!=='http://'+req.headers.host&&!allowOrigins.has(origin))return false;
  res.setHeader('Access-Control-Allow-Origin',origin);res.setHeader('Vary','Origin');
  res.setHeader('Access-Control-Allow-Private-Network','true');
  res.setHeader('Access-Control-Expose-Headers','X-Ship-Id, X-Ship-Rotation');
  res.setHeader('Access-Control-Allow-Headers','Authorization, X-Device-Token, X-MFD-Token, X-MFD-Control-Token, Content-Type');
  res.setHeader('Access-Control-Allow-Methods','GET, HEAD, POST, PATCH, OPTIONS');
  res.setHeader('Access-Control-Max-Age','600');return true;
}
async function handle(req,res){
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Cache-Control','no-store');
  const dbgStart=Date.now();
  let u;
  try{u=new URL(req.url,'http://localhost');}catch{return sendJson(res,{ok:false},400);}
  const p=u.pathname;
  // 调试模式：API 请求摘要进入内存日志环（/api/debug/status 自己与 /events 长连接不记）
  res.on('finish',()=>{
    try{
      if(p==='/api/debug/status'||p==='/events'||!p.startsWith('/api/'))return;
      debugLog.push('http',req.method+' '+p+' → '+res.statusCode+' ('+(Date.now()-dbgStart)+'ms)',{status:res.statusCode,ms:Date.now()-dbgStart});
    }catch(_){}
  });
  if(p==='/devices'||p.startsWith('/manage/')||p==='/api/local/devices'||p.startsWith('/api/local/devices/'))
    return handleApproval({req,res,p,port:PORT,trust,sendJson,readJsonBody,diagnose:diagnostics,version:VERSION});
  // 星桥窗口「设置」：本机语音模型状态/安装（仅回环 + 本机随机密钥，不向局域网暴露）
  if(p==='/api/local/star'||p.startsWith('/api/local/star/')){
    if(!localOnly(req,PORT)||!bridgeCallAllowed(req))
      return sendJson(res,{ok:false,error:'请从星桥窗口查看语音模型'},403);
    if(req.method!=='GET'&&syncUpdateState())
      return sendJson(res,{ok:false,status:'STALE',updating:true,error:'星桥正在更新'},503);
    const mapped='/api/assistant/star/'+p.slice('/api/local/star/'.length);
    return voiceAssistant.handle(req,res,mapped,u,sendJson);
  }
  if(!originAllowed(req,res))return sendJson(res,{ok:false,error:'请使用星桥地址或受信任的同源代理'},403);
  if(req.method==='OPTIONS'){res.writeHead(204);return res.end();}
  if(p==='/api/health')return sendJson(res,{ok:true,mfd:'starbox',version:VERSION,build:BUILD,protocol:2});
  if(p==='/api/hello'){
    const nonce=u.searchParams.get('nonce')||'';
    if(!/^[a-zA-Z0-9_-]{8,64}$/.test(nonce))return sendJson(res,{ok:false},400);
    return sendJson(res,{mfd:'starbox',version:VERSION,proof:trust.proof(u.searchParams.get('deviceId'),nonce)});
  }
  if(p==='/api/lan-autofill'||p==='/api/pair')
    return sendJson(res,{ok:false,authRequired:true,error:'请在电脑端同意新设备配对'},410);
  if(p==='/api/pair/request'||p==='/api/pair/status'){
    if(req.method!=='POST')return sendJson(res,{ok:false},405);
    const ip=req.socket.remoteAddress||'';
    if(p.endsWith('request')&&pairBlocked(ip))return sendJson(res,{ok:false,error:'请稍后重试'},429);
    return readJsonBody(req,res,2048,j=>{
      try{
        if(p.endsWith('status'))return sendJson(res,trust.status(j));
        if(j.code&& !secretEqual(String(j.code),PAIRING_CODE)){
          notePairFailure(ip);return sendJson(res,{ok:false,error:'配对码不匹配'},401);
        }
        const result=trust.request(j,ip);
        if(j.code)pairFailures.delete(ip);
        // 17.0.7 #28：开启「始终允许」时，配对申请一到就按人工同意的同一路径立即放行并记住设备；
        // 不直接发 token——APK 走与人工点同意完全相同的 /api/pair/status 流程领取一次性 token。
        if(trust.autoApprove()){
          const decided=trust.decide({requestId:result.requestId,allow:true,remember:true});
          Object.assign(result,{status:decided.status,deviceId:decided.deviceId});
        }
        return sendJson(res,result);
      }catch(e){sendJson(res,{ok:false,error:e.status?e.message:'请检查星桥'},e.status||503);}
    });
  }
  if(p.startsWith('/api/squad/remote/')){
    if(!squad)return sendJson(res,{ok:false},503);
    return squad.handle(req,res,{deviceId:''});
  }
  if(p.startsWith('/updates/'))return updates.serve(p.slice(9),res);
  if(p==='/app.apk'||p==='/StarBoxV.apk'||p==='/StarBox.apk')return updates.serve('StarBox.apk',res);
  if(p==='/api/update'||p==='/api/bridge-update-check'){
    const result=await updates.check(p==='/api/bridge-update-check'?'StarBridge.exe':u.searchParams.get('asset')||'StarBox-Web.zip');
    return sendJson(res,result,result.ok?200:503);
  }
  if(!p.startsWith('/api/')&&p!=='/events')return serveStatic(req,res,p==='/favicon.ico'?'/icons/favicon.ico':p);
  const device=trust.lookup(bearer(req));
  if(p==='/api/status'){
    const result=device?publicStatus(device.id):discoveryStatus();
    if(localOnly(req,PORT)){
      const localTrust=trust.list();
      result.pendingCount=localTrust.requests.length;
      result.trustReady=!localTrust.blocked;
      result.runtimeStamp=process.env.STARBOX_RUNTIME_STAMP||'';
      result.connected=state.connected;
      result.hz=Number(state.hz.toFixed(1));
      result.urls=lanUrls();
      // 17.0.7 #28：本机授权页的「始终允许」开关当前值（publicStatus/discoveryStatus 均已附带）。
      result.autoApprove=trust.autoApprove();
    }
    return sendJson(res,result);
  }
  if(!device)return sendJson(res,{ok:false,error:'请先在电脑上同意配对',authRequired:true},401);
  req.device=device;
  // 17.0.7：APK 通缉键 → 游戏日志面板的数据源（条目化：启动/登录/加载/分片/游玩时长）
  if(p==='/api/gamelog'&&req.method==='GET')
    return sendJson(res,require('./game-log-detail').entriesSnapshot({
      enabled:!DEMO,
      file:u.searchParams.get('file')||'',
      refresh:u.searchParams.get('refresh')==='1',
    }));

  if(p==='/api/game-log'&&req.method==='GET')
    return sendJson(res,require('./game-log').snapshot({enabled:!DEMO}));
  const deviceId=device.id,stillAuthorized=()=>trust.lookup(bearer(req))===device;
  if(p==='/api/pair/logout'&&req.method==='POST')return sendJson(res,trust.revoke(deviceId));
  if(p==='/events'&&req.method==='GET')return subscribe(req,res);
  if(p==='/api/diagnostics'&&req.method==='GET')return sendJson(res,diagnostics());
  // 调试模式：已配对设备可取的运行状态 + 日志环；清空日志
  if(p==='/api/debug/status'&&req.method==='GET'){
    let mem={};
    try{const m=process.memoryUsage();mem={rssMB:+(m.rss/1048576).toFixed(1),heapUsedMB:+(m.heapUsed/1048576).toFixed(1),heapTotalMB:+(m.heapTotal/1048576).toFixed(1),externalMB:+(m.external/1048576).toFixed(1)};}catch(_){}
    let star=null,assistant=null,social=null;
    try{if(voiceAssistant.starStatus)star=voiceAssistant.starStatus();}catch(_){}
    try{const a=voiceAssistant.status&&voiceAssistant.status();if(a)assistant={installed:!!a.installed,asrReady:!!a.asrReady,llmConfigured:!!a.llmConfigured,model:a.model||'',voiceprint:a.voiceprint||null};}catch(_){}
    try{social=socialClient.summary();}catch(_){}
    return sendJson(res,{ok:true,time:new Date().toISOString(),version:VERSION,build:BUILD,protocol:2,demo:DEMO,
      uptimeSec:Math.round(process.uptime()),pid:process.pid,node:process.version,platform:process.platform,memory:mem,
      device:{id:device.id,name:device.name,platform:device.platform,remember:!!device.remember},port:PORT,urls:lanUrls(),
      sseClients:sseClients.size,
      telemetry:{connected:!!state.connected,status:state.status,hz:Number(state.hz.toFixed(1)),lastError:state.lastError||'',frameReceivedAt:state.frameReceivedAt||0},
      voice:{ready:!!voice.ready,starting:!!voice.starting},
      trust:{blocked:!!trust.blocked,sessions:trust.sessions?trust.sessions.size:0},
      star,assistant,social,diagnostics:diagnostics(),logs:debugLog.list(150)});
  }
  if(p==='/api/debug/clear'&&req.method==='POST'){debugLog.clear();return sendJson(res,{ok:true});}
  if(req.method==='POST'&&syncUpdateState())return sendJson(res,{ok:false,status:'STALE',updating:true,
    message:'电脑正在更新，请等待自检完成后再操作',error:'星桥正在更新'});
  // 语音助手扩展包（v58 移植 + Star-80 模型管理）：挂在设备鉴权之后，只允许已配对设备访问
  if(p.startsWith('/api/assistant/')){
    if(syncUpdateState())return sendJson(res,{ok:false,status:'STALE',updating:true,error:'星桥正在更新'},503);
    return voiceAssistant.handle(req,res,p,u,sendJson);
  }
  // 社交：/api/social/*（GET 更新期间仍可读，写操作受更新门禁）
  if(p==='/api/social'||p.startsWith('/api/social/')){
    if(req.method!=='GET'&&syncUpdateState())return sendJson(res,{ok:false,status:'STALE',updating:true,error:'星桥正在更新'},503);
    return socialClient.handle(req,res,p,u,sendJson);
  }
  if(p.startsWith('/api/squad/')){
    if(!squad)return sendJson(res,{ok:false,error:'小队服务未启动'},503);
    return squad.handle(req,res,{deviceId,platform:device.platform.toLowerCase(),
      stillAuthorized:()=>stillAuthorized()&&(req.method==='GET'||!syncUpdateState())});
  }
  if(p==='/api/ping')return sendJson(res,{ok:true,mfd:'starbox',version:VERSION,auth:true,deviceId,remember:device.remember});
  if(p==='/api/start'||p==='/api/session')return sendJson(res,{ok:false,status:'UNAVAILABLE',
    message:p.endsWith('start')?'请分别点按电源与引擎':'请在运行星桥的电脑上核对遥测设置'},410);
  if(p==='/api/trigger'&&req.method==='POST'){
    return readJsonBody(req,res,4096,async j=>{
      const key=typeof j.key==='string'?j.key.trim():'';
      const direct=typeof j.action==='string'?j.action.trim():'';
      const resolved=Object.hasOwn(state.actionKeys,key)?state.actionKeys[key]:key;
      // Composite tiles have no action of their own. Only an explicitly selected subkey is sent.
      const name=key.startsWith('__')||(direct&&key&&direct!==resolved)?'':direct||resolved;
      const r=await control.request(name,{deviceId,stillAuthorized:()=>stillAuthorized()&&!syncUpdateState(),
        platform:device.platform.toLowerCase(),clientRequestId:j.clientRequestId,
        token:j.token||req.headers['x-mfd-control-token'],confirmMs:j.confirmMs,holdMs:j.holdMs});
      sendJson(res,{...r,error:r.ok?undefined:r.message});
    });
  }
  if(p==='/api/actions'&&req.method==='GET'){
    const reply=err=>{
      if(!stillAuthorized())return sendJson(res,{ok:false,authRequired:true},401);
      const ctl=control.controlPayload(deviceId);
      sendJson(res,{ok:!err,error:err?'暂时无法获取当前席位动作':undefined,keys:err?{}:state.actionKeys,
        actions:err?[]:state.actions,fetchedAt:state.actionsFetchedAt,token:ctl.token,control:ctl});
    };
    if(u.searchParams.get('fresh')==='1'||!control.active||!control.capSet.size||Date.now()-state.actionsFetchedAt>=30000)
      return refreshActions(reply);
    return reply();
  }
  if(p==='/api/ship-info'||p==='/api/ship-image'){
    const m=ships.find(u.searchParams.get('cls'),u.searchParams.get('name'));
    if(p==='/api/ship-info')return sendJson(res,m?{ok:true,...m}:{ok:false});
    if(!m?.image)return sendJson(res,{ok:false,error:m?.error||'暂无已核验的对应舰图'},404);
    const got=await ships.read(m);
    if(!stillAuthorized())return sendJson(res,{ok:false},401);
    if(!got)return sendJson(res,{ok:false,error:'舰图暂不可用'},502);
    res.writeHead(200,{'Content-Type':got.type,'Content-Length':got.bytes.length,'X-Ship-Id':m.id,
      'X-Ship-Rotation':String(m.rotate||0),'Cache-Control':'private, no-store'});
    return res.end(got.bytes);
  }

  if (p === '/api/key-sound' && req.method === 'POST') {
    readJsonBody(req, res, 16 * 1024 * 1024, (j) => {
      // 1–4 and 6–9 are preset tones synthesized by the bridge pipe; 5 is the uploaded custom sound.
      const kind = Math.max(0, Math.min(9, parseInt(j.kind, 10) || 0));
      const volume = Math.max(0, Math.min(100, parseInt(j.volume, 10) || 0));
      if (kind <= 0 || volume <= 0) { sendJson(res, { ok: true, skipped: true }); return; }
      const msg = { kind, volume };
      if (kind === 5 && typeof j.data === 'string' && j.data.length > 0) {
        msg.data = j.data;
        const nm = String(j.name || 'custom');
        const ext = (nm.match(/\.([A-Za-z0-9]{1,8})$/g) || [])[0] || '';
        msg.ext = ext;
      }
      sendKeySoundToBridge(msg);
      sendJson(res, { ok: true });
    });
    return;
  }

  if (p === '/api/voice/state' && req.method === 'GET') {
    voice.getState().then((r) => sendJson(res, r, 200));
    return;
  }
  if (p === '/api/voice/settings' && req.method === 'POST') {
    readJsonBody(req, res, 16384, async payload => {
      const keys=Object.keys(payload);
      if(!keys.length||keys.some(k=>!voiceSettingNames.has(k)))
        return sendJson(res,{ok:false,error:'含有未支持的语音设置，整组设置未保存'},400);
      // Apply the preset, then explicit overrides in one worker transaction.
      const command=keys.length===1&&keys[0]==='preset'?'preset':'settings';
      sendJson(res,await voice.call(command,payload));
    });
    return;
  }
  if (p === '/api/voice/toggle' && req.method === 'POST') {
    readJsonBody(req, res, 8192, (j) => {
      const key = String(j.key || '').trim();
      if (!key||typeof j.value!=='boolean') { sendJson(res, { ok: false, error: '语音开关无效' }, 400); return; }
      voice.call('toggle', { key, value: j.value }).then((r) => sendJson(res, r, 200));
    });
    return;
  }
  if (p === '/api/voice/preset' && req.method === 'POST') {
    readJsonBody(req, res, 4096, (j) => {
      voice.call('preset', { preset: String(j.preset || '').trim() }).then((r) => sendJson(res, r, 200));
    });
    return;
  }
  if (p === '/api/voice/ai' && req.method === 'POST') {
    readJsonBody(req, res, 16384, (j) => {
      const args = {
        clear: !!j.clear,
        test: j.test !== false,
      };
      if (typeof j.api_key === 'string') args.api_key = j.api_key;
      if (typeof j.base_url === 'string') args.base_url = j.base_url;
      if (typeof j.model === 'string') args.model = j.model;
      voice.call('ai', args, 26000).then((r) => sendJson(res, r, 200));
    });
    return;
  }
  if (p === '/api/voice/test' && req.method === 'POST') {
    readJsonBody(req, res, 4096, (j) => {
      const text = String(j.text || '').slice(0, 240);
      voice.call('test', text ? { text } : {}, 18000).then((r) => sendJson(res, r, 200));
    });
    return;
  }
  if (p === '/api/voice/status' && req.method === 'POST') {
    voice.call('report', {}, 20000).then((r) => sendJson(res, r, 200));
    return;
  }
  if (p === '/api/voice/restart' && req.method === 'POST') {
    voice.call('restart', {}, 22000).then((r) => sendJson(res, r, 200));
    return;
  }
  if (p === '/api/voice/speak' && req.method === 'POST') {
    readJsonBody(req,res,4096,j=>{
      const text=String(j.text||'').trim().slice(0,240);
      if(!text||typeof voice.speak!=='function')return sendJson(res,{ok:false,error:'无可播报内容或语音未就绪'},400);
      Promise.resolve(voice.speak(text,{ttl:j.ttl,priority:j.priority})).then(r=>sendJson(res,r||{ok:true})).catch(()=>sendJson(res,{ok:false,error:'播报失败'},503));
    });
    return;
  }
  if (p === '/api/voice/autoland' && req.method === 'POST') {
    readJsonBody(req, res, 4096, async j => {
      const result=await setLandingHint(j.action,deviceId,stillAuthorized);
      sendJson(res,result);
    });
    return;
  }


  return sendJson(res,{ok:false,error:'未知接口'},404);
}
const server=http.createServer((req,res)=>{
  handle(req,res).catch(()=>{if(res.headersSent)res.destroy();else sendJson(res,{ok:false,error:'暂时无法处理，请在星桥检查状态'},500);});
});
server.on('error',err=>{
  console.error(err.code==='EADDRINUSE'?'星桥端口被占用，请检查其他实例。':'星桥无法监听，请检查本机网络。');
  process.exit(1);
});
server.listen(PORT,process.env.SB_BIND||(DEMO?'127.0.0.1':'0.0.0.0'),()=>{
  console.log('StarBridge '+VERSION+' | '+(DEMO?'模拟遥测':'本机游戏遥测'));
  console.log('电脑设备管理 http://127.0.0.1:'+PORT+'/devices');
  for(const lan of lanUrls())if(!DEMO)console.log('面板 '+lan.url);
  if(DEMO){startDemo();return;}
  connectStream();
  voice.ensureReadyAndConnected().catch(()=>console.warn('星声未就绪，请检查语音运行环境。'));
  setInterval(()=>{if(state.connected&&Date.now()-state.actionsFetchedAt>30000)refreshActions();},5000);
  setInterval(()=>{if(state.status==='live'&&Date.now()-state.frameReceivedAt>3000)lost('stale');},500);
});
function shutdown(){
  for(const c of sseClients)c.end();
  try{socialClient.shutdown();}catch{}
  try{squad?.close();}catch{}
  try{voiceAssistant.shutdown();}catch{}
  try{voice.shutdown();}catch{}
  server.close();
  setTimeout(()=>process.exit(0),250).unref();
}
process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
process.on('exit',()=>{try{voiceAssistant.shutdown();socialClient.shutdown();}catch{}try{voice.shutdown();}catch{}});
