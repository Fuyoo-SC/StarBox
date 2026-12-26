#!/usr/bin/env node
'use strict';
/*
 * StarBox 17.0.6Beta 小队 · 集成自测（无游戏可跑）
 * ---------------------------------------------------------------------------
 * 用法：
 *   node tools/squad-selftest.js              # 跑全部
 *   node tools/squad-selftest.js --summary    # MemberSummary 派生 / 白名单 / 状态机 / 加密 / 分片（含 v2 字段 / NAV 门控）
 *   node tools/squad-selftest.js --lan        # 房主+2 成员 LAN HTTP：加入 / 2Hz / 事件 / 离线恢复 / 踢人 / rotate / 离开
 *   node tools/squad-selftest.js --radio      # v2 对讲机：API / 校验 / 持久化 / 回环音频 LAN 转发 / 互斥 / 主 SSE 不受影响
 *   node tools/squad-selftest.js --p2p        # 邀请码 UDP P2P：握手 / 加密 / 明文泄漏检查 / 篡改 / 重放 / 8 人分片 / 12s 离线 / 音频
 *   node tools/squad-selftest.js --relay      # 自建中继：只转发密文 / 成员走 relay 链路 / 音频经中继
 *   node tools/squad-selftest.js --security   # 401 / 400 / 403 / 413 / 第 11 次限流 429
 *
 * 多开隔离：每个桥接实例都使用独立的 SB_STATE_DIR / PORT / MFD_PAIRING / SQUAD_UDP_PORT，
 * 不会读写真实的 .pairing / .squad-identity.json，也不会与正在运行的 StarBox 抢端口。
 */
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const dgram = require('dgram');
const crypto = require('crypto');
const { spawn } = require('child_process');

const ROOT = path.join(__dirname, '..');
const APP = path.join(ROOT, 'app');
const SERVER = path.join(APP, 'server.js');

const Summary = require(path.join(APP, 'squad-summary.js'));
const C = require(path.join(APP, 'squad-crypto.js'));
const { CounterWindow } = require(path.join(APP, 'squad-udp.js'));
const { EVENT_MIN_GAP, MAX_MEMBERS } = require(path.join(APP, 'squad-room.js'));
const SState = require(path.join(APP, 'squad-state.js'));

// ---------------------------------------------------------------------------
// 微型测试框架
// ---------------------------------------------------------------------------
const results = [];
let group = '';
const G = { pass: 0, fail: 0 };
function section(name) { group = name; console.log(`\n=== ${name} ===`); }
function pass(name) { G.pass += 1; results.push({ ok: true, group, name }); console.log(`PASS [${group}] ${name}`); }
function fail(name, err) { G.fail += 1; const msg = err && err.stack ? err.message : String(err); results.push({ ok: false, group, name, err: msg }); console.log(`FAIL [${group}] ${name}: ${msg}`); }
function check(cond, name, detail) { if (cond) { pass(name); return true; } fail(name, detail || 'assertion failed'); return false; }
function eq(actual, expected, name) {
  if (actual === expected) { pass(name); return true; }
  fail(name, `expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  return false;
}
async function step(name, fn) {
  try { await fn(); } catch (e) { if (String(e && e.message || '').startsWith('__already_failed__')) return; fail(name, e); }
}
function must(cond, msg) { if (!cond) { const e = new Error(msg); e.message = '__already_failed__:' + msg; throw e; } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function waitUntil(fn, timeoutMs = 5000, interval = 80) {
  const t0 = Date.now();
  while (Date.now() - t0 < timeoutMs) {
    try { const v = await fn(); if (v) return v; } catch (_) {}
    await sleep(interval);
  }
  return null;
}

// 端口段：按 pid 偏移，避免与正在运行的 StarBox / 其他测试冲突
const BASE = 21000 + ((process.pid % 300) * 10);
const P = {
  host: BASE, hostUdp: BASE + 1, m1: BASE + 2, m2: BASE + 3,
  p2pHost: BASE + 4, p2pHostUdp: BASE + 5, p2pM: BASE + 6,
  relayTcp: BASE + 7, relayUdp: BASE + 8, relayHost: BASE + 9, relayHostUdp: BASE + 10, relayM: BASE + 11,
  sec: BASE + 12, secUdp: BASE + 13,
  radioHost: BASE + 14, radioHostUdp: BASE + 15, radioM1: BASE + 16, radioM2: BASE + 17,
};

// 回环音频帧：前 8 字节 = "SBRD" + u32le(seq=1)
const LOOPBACK_FRAME1_HEX = '53425244010000000d141b222930373e';

// ---------------------------------------------------------------------------
// HTTP / SSE / 进程工具
// ---------------------------------------------------------------------------
function request(port, method, p, opts = {}) {
  return new Promise((resolve, reject) => {
    const headers = Object.assign({}, opts.headers || {});
    let payload = null;
    if (opts.raw !== undefined) {
      payload = Buffer.from(String(opts.raw), 'utf8');
      if (!headers['Content-Type']) headers['Content-Type'] = 'application/json';
    } else if (opts.body !== undefined) {
      payload = Buffer.from(JSON.stringify(opts.body), 'utf8');
      headers['Content-Type'] = 'application/json';
    }
    if (payload) headers['Content-Length'] = payload.length;
    const req = http.request({ host: '127.0.0.1', port, path: p, method, headers, agent: false }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8');
        let json = null;
        try { json = JSON.parse(text); } catch (_) {}
        resolve({ status: res.statusCode || 0, headers: res.headers, text, json });
      });
    });
    req.setTimeout(opts.timeout || 30000, () => { try { req.destroy(); } catch (_) {} reject(new Error('http timeout ' + method + ' ' + p)); });
    req.on('error', (e) => reject(e));
    if (payload) req.write(payload);
    req.end();
  });
}

function openSse(port, p, headers = {}) {
  return new Promise((resolve, reject) => {
    const events = [];
    const req = http.request({ host: '127.0.0.1', port, path: p, method: 'GET', agent: false, headers: Object.assign({ Accept: 'text/event-stream', 'Cache-Control': 'no-cache' }, headers) }, (res) => {
      if ((res.statusCode || 0) !== 200) { res.resume(); reject(new Error('sse http ' + res.statusCode)); return; }
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (c) => {
        buf += c;
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const blk = buf.slice(0, i); buf = buf.slice(i + 2);
          let ev = 'message'; const dl = [];
          for (const raw of blk.split('\n')) {
            const line = raw.replace(/\r$/, '');
            if (!line || line.startsWith(':')) continue;
            if (line.startsWith('event:')) ev = line.slice(6).trim();
            else if (line.startsWith('data:')) dl.push(line.slice(5).trim());
          }
          if (!dl.length) continue;
          let data; try { data = JSON.parse(dl.join('\n')); } catch (_) { continue; }
          events.push({ event: ev, data, at: Date.now() });
        }
      });
      const handle = {
        events, res,
        close() { try { res.destroy(); } catch (_) {} try { req.destroy(); } catch (_) {} },
        count(evName, pred) { return events.filter((e) => e.event === evName && (!pred || pred(e.data))).length; },
      };
      resolve(handle);
    });
    req.on('error', (e) => {});
    req.end();
  });
}

const spawned = [];
function spawnBridge(tag, { port, udpPort, stateDir, env = {}, args = [] } = {}) {
  const dir = stateDir || fs.mkdtempSync(path.join(os.tmpdir(), `sb-squad-${tag}-`));
  const pairing = '246810';
  const childEnv = Object.assign({}, process.env, {
    SB_STATE_DIR: dir, PORT: String(port), SQUAD_UDP_PORT: String(udpPort),
    MFD_PAIRING: pairing, SB_SQUAD_STUN: 'off', SB_SQUAD_RELAY: '', SB_SQUAD_RELAY_ADDR: '', SB_SQUAD_FORCE_RELAY: '', SB_SQUAD_TRACE: '', SB_SQUAD_CLOUD: '0',
    SB_SQUAD_RADIO_LOOPBACK: '',
  }, env);
  for (const k of Object.keys(childEnv)) if (childEnv[k] === '') delete childEnv[k];
  const child = spawn(process.execPath, [SERVER, '--demo', ...args], { env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  const b = { tag, child, port, udpPort, dir, pairing, token: pairing, stdout: '', stderr: '', exited: false };
  child.stdout.setEncoding('utf8');
  child.stderr.setEncoding('utf8');
  child.stdout.on('data', (d) => { b.stdout += d; });
  child.stderr.on('data', (d) => { b.stderr += d; });
  child.on('exit', () => { b.exited = true; });
  spawned.push(b);
  return b;
}

async function waitUp(b, timeoutMs = 12000) {
  const ok = await waitUntil(async () => {
    if (b.exited) return false;
    const r = await request(b.port, 'GET', '/api/status', { timeout: 1500 });
    return r.status === 200;
  }, timeoutMs, 150);
  if (!ok) throw new Error(`bridge ${b.tag} 未启动（port ${b.port}）：${b.stderr.slice(-400)} ${b.stdout.slice(-400)}`);
  return b;
}

async function api(b, method, p, body, opts = {}) {
  const headers = Object.assign({ 'x-mfd-token': b.token }, opts.headers || {});
  return request(b.port, method, p, Object.assign({}, opts, { body, headers }));
}

async function stopBridge(b) {
  if (!b || b.exited) return;
  try { b.child.kill(); } catch (_) {}
  await waitUntil(() => b.exited, 4000, 60);
  try { if (!b.exited) b.child.kill('SIGKILL'); } catch (_) {}
}

async function stopAll() {
  for (const b of spawned) { if (b.child && !b.exited) { try { b.child.kill(); } catch (_) {} } }
  await sleep(300);
}
process.on('exit', () => { for (const b of spawned) { try { if (!b.exited) b.child.kill(); } catch (_) {} } });

function traceLines(b) {
  return b.stdout.split(/\r?\n/).filter((l) => l.startsWith('[squad-udp]') || l.startsWith('[squad-relay]'));
}

// ---------------------------------------------------------------------------
// 原始 UDP 客户端（自测用：只依赖 squad-crypto 的公开算法，模拟一台「外部」成员）
// ---------------------------------------------------------------------------
class RawUdpClient {
  constructor({ roomId, code, hostId, hostPubB64, hostHost, hostPort, memberId, name }) {
    this.roomId = roomId; this.code = code; this.hostId = hostId; this.hostPubB64 = hostPubB64;
    this.hostHost = hostHost; this.hostPort = hostPort; this.memberId = memberId; this.name = name;
    this.kp = C.generateKeyPair();
    this.key = null; this.sendCounter = 0; this.window = new CounterWindow();
    this.reasm = new C.FragReassembler();
    this.sock = null;
    this.lastRoom = null;
    this.lastFragCount = 0;
    this._lastFragCnt = 0;
    this.maxWire = 0;
    this.messages = [];
    this.ack = false;
    this._onAck = null;
    this.timer = null;
    this.closed = false;
  }
  bind() {
    return new Promise((resolve, reject) => {
      const sock = dgram.createSocket('udp4');
      this.sock = sock;
      sock.on('error', reject);
      sock.on('message', (buf) => this._handle(buf));
      sock.bind(0, '127.0.0.1', () => resolve());
    });
  }
  _rawSend(obj) {
    if (this.closed || !this.sock) return;
    const s = JSON.stringify(obj);
    this.maxWire = Math.max(this.maxWire, Buffer.byteLength(s, 'utf8'));
    try { this.sock.send(Buffer.from(s, 'utf8'), this.hostPort, this.hostHost, () => {}); } catch (_) {}
  }
  _punch() {
    const pk = C.b64u(this.kp.pubRaw);
    const nonce = 'a1b2c3d4e5f60708';
    const tag = C.punchTag(this.code, this.roomId, this.memberId, nonce, pk);
    this._rawSend({ v: 1, t: 'p', room: this.roomId, from: this.memberId, pk, nonce, tag });
  }
  connect(timeoutMs = 8000) {
    return this.bind().then(() => new Promise((resolve, reject) => {
      const t0 = Date.now();
      const iv = setInterval(() => {
        if (this.ack) return;
        if (Date.now() - t0 > timeoutMs) { clearInterval(iv); reject(new Error('raw udp connect timeout (rate-limited? room full?)')); return; }
        this._punch();
      }, 450);
      this._onAck = () => { clearInterval(iv); resolve(); };
      this._punch();
    }));
  }
  _handle(buf) {
    let j; try { j = JSON.parse(buf.toString('utf8')); } catch (_) { return; }
    if (j.t === 'a' && j.to === this.memberId && j.from === this.hostId) {
      const expect = C.punchAckTag(this.code, this.roomId, this.hostId, this.memberId, String(j.nonce || ''), String(j.pk || ''));
      if (!C.tagEquals(j.tag, expect)) return;
      let pkRaw; try { pkRaw = C.b64uDecode(String(j.pk || '')); } catch (_) { return; }
      if (!pkRaw || pkRaw.length !== 32) return;
      if (!this.key) this.key = C.deriveSessionKey(this.kp.privRaw, pkRaw, this.roomId);
      if (!this.ack) { this.ack = true; if (this._onAck) { const f = this._onAck; this._onAck = null; f(); } }
      return;
    }
    if (j.t === 'd' && j.from === this.hostId && this.key) {
      const n = Number(j.n);
      const plain = C.unpackPacket(this.key, j);
      if (!plain) return;
      if (!this.window.check(n)) return;
      if (plain.m === '__frag') this._lastFragCnt = Number(plain.cnt) || 0;
      const msg = this.reasm.push(plain);
      if (!msg) return;
      this.messages.push(msg);
      if (msg.m === 'room') { this.lastRoom = msg.room; this.lastFragCount = this._lastFragCnt || 1; }
    }
  }
  /** 加密发送一条业务消息；tamper=true 时翻转密文第 1 个 bit。返回实际发出的数据报数组。 */
  sendPlain(obj, tamper = false) {
    const packed = C.packMessages(this.key, this.roomId, this.memberId, this.sendCounter, obj);
    this.sendCounter = packed.nextCounter;
    const sent = [];
    for (const pkt of packed.packets) {
      let out = pkt;
      if (tamper) {
        const ct = C.b64uDecode(pkt.ct);
        ct[0] ^= 0x01;
        out = Object.assign({}, pkt, { ct: C.b64u(out.length ? Buffer.from(ct) : ct) });
      }
      this._rawSend(out);
      sent.push(out);
    }
    return sent;
  }
  replay(packets) { for (const p of packets) this._rawSend(p); }
  buildSummary(overrides = {}) {
    return Object.assign({
      v: 1, id: this.memberId, name: this.name, role: 'member', ts: Date.now(), rev: 1,
      locomotion: 'SEATED', location: '',
      ship: {
        name: '测试船-' + this.memberId.slice(-4) + '-' + crypto.randomBytes(2).toString('hex'),
        className: 'TEST_Selftest_Ship', maker: 'Selftest Yard', type: 'SPACESHIP',
        health: 1, shield: 1, faces: [1, 1, 1, 1], landed: false, quantum: null,
      },
      vitals: { health: 1, oxygen: 1 },
      downed: false, dead: false,
    }, overrides);
  }
  hello() { this.sendPlain({ m: 'hello', memberId: this.memberId, name: this.name, version: 'selftest' }); }
  summary(overrides = {}) { return this.sendPlain({ m: 'summary', seq: 1, rev: 1, summary: this.buildSummary(overrides) }); }
  close() {
    this.closed = true;
    if (this.timer) clearInterval(this.timer);
    if (this.sock) { try { this.sock.close(); } catch (_) {} this.sock = null; }
  }
}

function summaryFromHostMember(mem, overrides = {}) {
  return Object.assign({
    v: 1, id: mem.id, name: mem.name, role: mem.role, ts: Date.now(), rev: 1,
    locomotion: mem.locomotion, location: mem.location,
    ship: mem.ship, vitals: mem.vitals, downed: mem.downed, dead: mem.dead,
  }, overrides);
}

async function hostMember(host, id) {
  const r = await api(host, 'GET', '/api/squad/state');
  if (!r.json || !r.json.room) return null;
  return r.json.room.members.find((m) => m.id === id) || null;
}

// ===========================================================================
// 1) --summary：纯逻辑单元测试（不启动进程）
// ===========================================================================
function makeFrame(mut) {
  const base = JSON.parse(fs.readFileSync(path.join(APP, 'demo-frame.json'), 'utf8'));
  if (typeof mut === 'function') mut(base);
  return base;
}

async function testSummary() {
  section('summary');
  // ---- 船名 / 类名清洗 ----
  eq(Summary.cleanVehicleName('Aurora Mk2 Pilot SeatDashboard'), 'Aurora Mk2', 'cleanVehicleName: Pilot SeatDashboard 后缀');
  eq(Summary.cleanVehicleName('Aurora Mk2 Pilot_SeatDashboard'), 'Aurora Mk2', 'cleanVehicleName: Pilot_SeatDashboard 后缀');
  eq(Summary.cleanVehicleName('RSI_Constellation_Phoenix_SEAT_DASHBOARD'), 'RSI_Constellation_Phoenix', 'cleanVehicleName: SEAT_DASHBOARD 后缀');
  eq(Summary.cleanVehicleName('Aurora Mk2\nPilot SeatDashboard'), 'Aurora Mk2', 'cleanVehicleName: 只取首行');
  eq(Summary.cleanVehicleName('Drake Cutlass Dashboard'), 'Drake Cutlass', 'cleanVehicleName: Dashboard 后缀');
  eq(Summary.cleanVehicleName('F8C 闪电'), 'F8C 闪电', 'cleanVehicleName: 正常船名保持不变');
  eq(Summary.cleanVehicleClass('RSI_Aurora_Mk2_SeatDashboard'), 'RSI_Aurora_Mk2', 'cleanVehicleClass: *_SeatDashboard');
  eq(Summary.cleanVehicleClass('RSI_Galaxy_Pilot_SeatDashboard'), 'RSI_Galaxy', 'cleanVehicleClass: *_Pilot_SeatDashboard');
  eq(Summary.cleanVehicleClass('AEGS_Gladius'), 'AEGS_Gladius', 'cleanVehicleClass: 正常类名保持不变');
  eq(Summary.shipType('VEHICLE_TYPE_SPACESHIP'), 'SPACESHIP', 'shipType: 取枚举尾部');

  // ---- 采集器派生 ----
  const id = 'm_0a1b2c3d';
  const col = new Summary.SummaryCollector({ id, role: 'member', getAlias: () => '备用昵称' });
  const t0 = Date.now();
  col.ingest(makeFrame(), t0);
  let s = col.build(t0 + 100);
  check(!!s, 'build: 有新帧时产出摘要');
  eq(s.v, 1, 'summary.v=1');
  eq(s.id, id, 'summary.id=memberId');
  eq(s.role, 'member', 'summary.role=member');
  eq(s.name, 'Fuyoo', 'summary.name 优先取 actor.state.playerName');
  eq(s.ship.name, 'F8C 闪电', 'summary.ship.name');
  eq(s.ship.maker, 'Anvil Aerospace', 'summary.ship.maker');
  eq(s.ship.type, 'SPACESHIP', 'summary.ship.type');
  eq(s.ship.health, 1, 'summary.ship.health');
  eq(s.ship.shield, 1, 'summary.ship.shield');
  eq(JSON.stringify(s.ship.faces), JSON.stringify([1, 1, 1, 1]), 'summary.ship.faces 四向护盾');
  eq(s.ship.landed, false, 'summary.ship.landed');
  eq(s.vitals.health, 1, 'summary.vitals.health');
  eq(s.vitals.oxygen, 1, 'summary.vitals.oxygen');
  eq(s.locomotion, 'SEATED', 'summary.locomotion=SEATED');
  eq(s.location, '尼克斯 - 人民服务空间站 阿尔法', 'v2: location 默认共享（移除 shareLocation 门控），取 hierarchy 末项 displayName');
  eq(s.ship.mode, 'SCM', 'v2: ship.mode 来自 vehicle.state.masterMode.mode（SCM）');
  eq(s.vitals.hunger, null, 'v2: vitals.hunger 无数据 → null（demo 帧缺字段不崩）');
  eq(s.vitals.thirst, null, 'v2: vitals.thirst 无数据 → null');
  eq(s.vitals.drug, null, 'v2: vitals.drug 无数据 → null');
  eq(s.vitals.radiation, 0, 'v2: vitals.radiation 取原始 ambientRadiationRate=0');
  eq(s.micOn, true, 'v2: 摘要默认 micOn=true');
  eq(s.speakerOn, true, 'v2: 摘要默认 speakerOn=true');
  eq(s.downed, false, '初始 downed=false');
  eq(s.dead, false, '初始 dead=false');
  const json = JSON.stringify(s);
  check(!/uec|crime|contract|jurisdiction|seatName|token|passphrase|coordinates/i.test(json), '白名单：摘要不含 uec/crimeStat/合同/辖区/坐标/seatName/token');
  eq(col.build(t0 + 5000), null, '无新帧超过 4 秒 → build 返回 null（不报假数据）');

  // 别名兜底 & location（v2 始终共享）
  const col2 = new Summary.SummaryCollector({ id, role: 'host', getAlias: () => '机长阿星' });
  col2.ingest(makeFrame((f) => { f.actor.state.playerName = ''; f.actor.state.location.hierarchy.push({ displayName: '尼克斯星系', id: 'x' }); }), t0);
  const s2 = col2.build(t0 + 50);
  eq(s2.name, '机长阿星', 'playerName 为空时回退 alias');
  eq(s2.role, 'host', 'host 角色写入摘要');
  eq(s2.location, '尼克斯星系', 'v2: location 取层级末项 displayName');
  check(s2.location.length > 0 && s2.location.length <= 48, 'location 截断 48');
  const col3 = new Summary.SummaryCollector({ id, role: 'member', getAlias: () => '' });
  col3.ingest(makeFrame((f) => { f.actor.state.playerName = ''; }), t0);
  eq(col3.build(t0).name, '队员-2c3d', '无 playerName 且无 alias → 队员-<后4位>');
  eq(SState.cleanText('张\u0000三\u0007', 24), '张 三', '控制字符替换为空格');

  // ---- v2 摘要字段：masterMode / vitals(hunger/thirst/drug/radiation) / micOn / speakerOn / location ----
  eq(Summary.normalizeMasterMode('VEHICLE_MASTER_MODE_SCM'), 'SCM', 'v2: VEHICLE_MASTER_MODE_SCM → SCM');
  eq(Summary.normalizeMasterMode('VEHICLE_MASTER_MODE_NAVIGATION'), 'NAV', 'v2: NAVIGATION → NAV');
  eq(Summary.normalizeMasterMode('VEHICLE_MASTER_MODE_STEALTH'), 'STEALTH', 'v2: STEALTH → STEALTH');
  eq(Summary.normalizeMasterMode('WHATEVER'), '', 'v2: 未知 masterMode → ""');
  eq(Summary.normalizeMasterMode(null), '', 'v2: 缺 masterMode → ""');
  const colN = new Summary.SummaryCollector({ id, role: 'member', getAlias: () => '', getRadio: () => ({ micOn: false, speakerOn: true }) });
  colN.ingest(makeFrame((f) => {
    f.vehicle.state.masterMode = { mode: 'VEHICLE_MASTER_MODE_NAVIGATION' };
    f.actor.vitals.hunger = { current: 72, max: 100 };
    f.actor.vitals.thirst = { current: 65, max: 100 };
    f.actor.vitals.intoxicationLevel = 5;
    f.actor.environment.ambientRadiationRate = 0.02;
  }), t0);
  const sn = colN.build(t0 + 10);
  eq(sn.ship.mode, 'NAV', 'v2: 巡航 NAV → ship.mode=NAV');
  eq(sn.vitals.hunger, 0.72, 'v2: hunger = current/max = 0.72');
  eq(sn.vitals.thirst, 0.65, 'v2: thirst = current/max = 0.65');
  eq(sn.vitals.drug, 0.05, 'v2: drug = intoxicationLevel/100 = 0.05');
  eq(sn.vitals.radiation, 0.02, 'v2: radiation = 原始 ambientRadiationRate');
  eq(sn.micOn, false, 'v2: micOn 来自本机 radio 配置（false）');
  eq(sn.speakerOn, true, 'v2: speakerOn 来自本机 radio 配置（true）');
  const colS = new Summary.SummaryCollector({ id, role: 'member', getAlias: () => '' });
  colS.ingest(makeFrame((f) => { f.vehicle.state.masterMode = { mode: 'VEHICLE_MASTER_MODE_STEALTH' }; delete f.actor.vitals; delete f.actor.environment; }), t0);
  const ss2 = colS.build(t0 + 10);
  eq(ss2.ship.mode, 'STEALTH', 'v2: STEALTH → ship.mode=STEALTH');
  eq(ss2.vitals, null, 'v2: 无 actor.vitals/environment → vitals=null 不崩');
  eq(ss2.location, '尼克斯 - 人民服务空间站 阿尔法', 'v2: 其余字段照常派生');
  const colD = new Summary.SummaryCollector({ id, role: 'member', getAlias: () => '' });
  colD.ingest(makeFrame((f) => { delete f.vehicle; delete f.actor.state.location; delete f.actor.vitals.intoxicationLevel; delete f.actor.environment.ambientRadiationRate; }), t0);
  const sd0 = colD.build(t0 + 10);
  eq(sd0.ship, null, 'v2: 无 vehicle → ship=null 不崩');
  eq(sd0.location, '', 'v2: 无 location.hierarchy → location=""');
  eq(sd0.vitals.drug, null, 'v2: 无 intoxicationLevel → drug=null');
  eq(sd0.vitals.radiation, null, 'v2: 无 ambientRadiationRate → radiation=null');
  const colL = new Summary.SummaryCollector({ id, role: 'member', getAlias: () => '' });
  colL.ingest(makeFrame((f) => { f.actor.state.location.hierarchy = [{ displayName: '  A\u0000B  ' + 'x'.repeat(80) }]; }), t0);
  const sl = colL.build(t0 + 10);
  eq(sl.location.length, 48, 'v2: location 最长 48 字符');
  check(sl.location.startsWith('A B') && !/[\u0000-\u001f]/.test(sl.location), 'v2: location 控制字符被清洗');

  // ---- downed / dead / respawn 状态机 ----
  const col4 = new Summary.SummaryCollector({ id, role: 'member', getAlias: () => '' });
  col4.ingest(makeFrame(), t0);
  col4.ingest(makeFrame((f) => { f.events.events = [{ type: 'GAME_EVENT_TYPE_ACTOR_DOWNED' }]; }), t0 + 50);
  let sd = col4.build(t0 + 60);
  check(sd.downed === true && sd.dead === false, 'downed 事件 → downed=true, dead=false');
  col4.ingest(makeFrame((f) => { f.events.events = [{ type: 'GAME_EVENT_TYPE_ACTOR_DEAD' }]; }), t0 + 100);
  sd = col4.build(t0 + 110);
  check(sd.dead === true && sd.downed === false, 'dead 事件 → dead=true, downed=false');
  col4.ingest(makeFrame((f) => { f.events.events = [{ type: 'GAME_EVENT_TYPE_ACTOR_RESPAWN' }]; }), t0 + 150);
  sd = col4.build(t0 + 160);
  check(sd.dead === false && sd.downed === false, 'respawn 事件 → 两者归零');
  col4.ingest(makeFrame((f) => { f.events.events = [{ type: 'GAME_EVENT_TYPE_ACTOR_DOWNED' }]; }), t0 + 200);
  col4.reset();
  col4.ingest(makeFrame(), t0 + 250);
  sd = col4.build(t0 + 260);
  check(sd.downed === false && sd.dead === false, 'reset()（hello/重连）后 downed/dead 归零');

  // ---- 白名单过滤 sanitizeSummary ----
  const dirty = {
    v: 1, id, name: 'A'.repeat(30) + 'B'.repeat(60), role: 'admin', ts: -5, rev: 'x',
    locomotion: 'SEATED', location: 'x'.repeat(200),
    ship: { name: 'N'.repeat(120), className: 'C', maker: 'M', type: 'SPACESHIP', mode: 'NAV', health: 1.9, shield: -0.4, faces: [0.1, 2, -1, 'bad', 0.5, 0.6], landed: 'yes', quantum: { state: 'S', dest: 'D'.repeat(80), etaSeconds: -3 }, evil: 'x' },
    vitals: { health: 0.5, oxygen: 7, hunger: 2, thirst: -0.5, drug: 'bad', radiation: -5, evil2: 1 },
    downed: 1, dead: 0, micOn: 'yes', speakerOn: false,
    uecBalance: 999999, crimeStat: 5, trackedContract: { id: 'x' }, jurisdiction: 'Pyro', coordinates: [1, 2, 3], seatName: 'Pilot',
    token: 'secret', playerName: 'leak', rawFrame: { huge: true },
  };
  const clean = Summary.sanitizeSummary(dirty);
  check(!!clean, 'sanitizeSummary: 合法 id 通过');
  const cj = JSON.stringify(clean);
  check(!/uecBalance|crimeStat|trackedContract|jurisdiction|coordinates|seatName|token|playerName|rawFrame|evil/.test(cj), 'sanitizeSummary: 非白名单字段全部丢弃');
  eq(clean.role, 'member', 'sanitizeSummary: 非法 role 归一为 member');
  eq(clean.name.length, 24, 'sanitizeSummary: name 截断 24');
  eq(clean.location.length, 48, 'sanitizeSummary: location 截断 48');
  eq(clean.ship.name.length, 48, 'sanitizeSummary: ship.name 截断 48');
  eq(clean.ship.health, 1, 'sanitizeSummary: health 1.9 → 1');
  eq(clean.ship.shield, 0, 'sanitizeSummary: shield -0.4 → 0');
  eq(JSON.stringify(clean.ship.faces), JSON.stringify([0.1, 1, 0, null]), 'sanitizeSummary: faces 最多 4 个并 clamp，非法值变 null');
  eq(clean.ship.landed, null, 'sanitizeSummary: 非布尔 landed → null');
  eq(clean.vitals.oxygen, 1, 'sanitizeSummary: oxygen 7 → 1');
  eq(clean.ship.mode, 'NAV', 'v2 sanitizeSummary: ship.mode 白名单 NAV 保留');
  eq(clean.vitals.hunger, 1, 'v2 sanitizeSummary: hunger 2 → 1');
  eq(clean.vitals.thirst, 0, 'v2 sanitizeSummary: thirst -0.5 → 0');
  eq(clean.vitals.drug, null, 'v2 sanitizeSummary: drug 非数值 → null');
  eq(clean.vitals.radiation, null, 'v2 sanitizeSummary: radiation -5 → null');
  eq(clean.micOn, true, 'v2 sanitizeSummary: 非布尔 micOn → true');
  eq(clean.speakerOn, false, 'v2 sanitizeSummary: speakerOn=false 保留');
  check(!/evil2/.test(cj), 'v2 sanitizeSummary: vitals 非白名单字段被丢弃');
  eq(clean.downed, true, 'sanitizeSummary: downed 归一布尔');
  // v2 白名单：合法 v2 摘要仍不含任何私密项
  const clean2 = Summary.sanitizeSummary({
    id, name: '罗伯茨', role: 'member', ts: Date.now(), rev: 3, locomotion: 'SEATED', location: '罗伯茨太空工业',
    ship: { name: '极光 MR', className: 'RSI_Aurora_MR', maker: 'Roberts Space Industries', type: 'SPACESHIP', mode: 'SCM', health: 0.8, shield: 0.9, faces: [1, 1, 1, 1], landed: false, hacked: 1 },
    vitals: { health: 1, oxygen: 1, hunger: 0.72, thirst: 0.65, drug: 0.05, radiation: 0.02, uec: 1 },
    downed: false, dead: false, micOn: false, speakerOn: true,
    uecBalance: 999999, crimeStat: -1, trackedContract: 'x', jurisdiction: 'Pyro', coordinates: [9, 9], seatName: 'Pilot', token: 't', passphrase: 'p',
  });
  check(!!clean2, 'v2 sanitizeSummary: 合法 v2 摘要通过');
  const cj2 = JSON.stringify(clean2);
  check(!/uec|crime|contract|jurisdiction|coordinates|seatName|token|passphrase|hacked|"rawFrame"/i.test(cj2), 'v2 白名单：仍无 uec/crimeStat/合同/辖区/坐标/seatName/token（含新增字段）');
  eq(clean2.ship.mode, 'SCM', 'v2 sanitizeSummary: mode SCM 保留');
  eq(clean2.vitals.hunger, 0.72, 'v2 sanitizeSummary: hunger 0.72 保留');
  eq(clean2.vitals.thirst, 0.65, 'v2 sanitizeSummary: thirst 0.65 保留');
  eq(clean2.vitals.drug, 0.05, 'v2 sanitizeSummary: drug 0.05 保留');
  eq(clean2.vitals.radiation, 0.02, 'v2 sanitizeSummary: radiation 0.02 保留');
  eq(clean2.micOn, false, 'v2 sanitizeSummary: micOn=false 保留');
  eq(clean2.speakerOn, true, 'v2 sanitizeSummary: speakerOn=true 保留');
  eq(clean2.location, '罗伯茨太空工业', 'v2 sanitizeSummary: location 保留');
  check(Summary.summaryBytes(clean2) <= 8192, 'v2 summaryBytes: 含新字段的摘要仍 ≤ 8192 字节');
  // 非白名单 masterMode / v2 字段注入
  const clean3 = Summary.sanitizeSummary({ id, name: 'x', ship: { name: 's', mode: 'HACK_MODE' }, vitals: { health: 1, radiation: 'big' }, micOn: 0, speakerOn: 'no' });
  eq(clean3.ship.mode, '', 'v2 sanitizeSummary: 非白名单 ship.mode → ""');
  eq(clean3.vitals.radiation, null, 'v2 sanitizeSummary: radiation 非数值 → null');
  eq(clean3.micOn, true, 'v2 sanitizeSummary: micOn=0（非布尔）→ true');
  eq(clean3.speakerOn, true, 'v2 sanitizeSummary: speakerOn 非布尔 → true');
  eq(clean.ts >= 0 && Number.isInteger(clean.ts), true, 'sanitizeSummary: ts 非负整数');
  eq(clean.rev, 0, 'sanitizeSummary: rev 非法 → 0');
  eq(Summary.sanitizeSummary({ id: 'evil', name: 'x' }), null, 'sanitizeSummary: 非法 id → null');
  eq(Summary.sanitizeSummary(null), null, 'sanitizeSummary: 非对象 → null');
  check(Summary.summaryBytes(clean) <= 8192, 'summaryBytes: 合规摘要 ≤ 8192 字节');
  check(Summary.summaryBytes({ id, name: 'x'.repeat(9000) }) > 8192, 'summaryBytes: 超长摘要 > 8192 字节（可被 413 拦截）');

  // ---- 状态派生 / 排序 / 事件判定 ----
  const mk = (o) => Object.assign({ role: 'member', online: true, dead: false, downed: false, ship: { health: 1, shield: 1 }, vitals: { health: 1, oxygen: 1 }, updatedAt: 1, name: 'a', state: 'ok' }, o);
  eq(Summary.deriveState(mk({ online: false })), 'offline', 'deriveState: 离线 → offline');
  eq(Summary.deriveState(mk({ downed: true, ship: { health: 0.1, shield: 0.01 } })), 'downed', 'deriveState: downed 优先于 critical');
  eq(Summary.deriveState(mk({ dead: true })), 'dead', 'deriveState: dead');
  eq(Summary.deriveState(mk({ ship: { health: 0.25, shield: 1 } })), 'critical', 'deriveState: hull≤0.25 → critical');
  eq(Summary.deriveState(mk({ vitals: { health: 0.2, oxygen: 1 } })), 'critical', 'deriveState: vitals.health≤0.25 → critical');
  eq(Summary.deriveState(mk({ ship: { health: 1, shield: 0.05 } })), 'critical', 'deriveState: shield≤0.05 → critical');
  eq(Summary.deriveState(mk({ ship: { health: 0.6, shield: 1 } })), 'hurt', 'deriveState: hull≤0.6 → hurt');
  eq(Summary.deriveState(mk({ ship: { health: 1, shield: 0.3 } })), 'hurt', 'deriveState: shield≤0.3 → hurt');
  eq(Summary.deriveState(mk({})), 'ok', 'deriveState: 全部健康 → ok');
  // v2：巡航（NAV）不因护盾判 critical/hurt，只看船体与生命
  eq(Summary.deriveState(mk({ ship: { health: 1, shield: 0.02, mode: 'NAV' } })), 'ok', 'v2 deriveState: NAV 护盾 0.02 不算 critical');
  eq(Summary.deriveState(mk({ ship: { health: 1, shield: 0.2, mode: 'NAV' } })), 'ok', 'v2 deriveState: NAV 护盾 0.2 不算 hurt');
  eq(Summary.deriveState(mk({ ship: { health: 1, shield: 0.3, mode: 'NAV' } })), 'ok', 'v2 deriveState: NAV 护盾 0.3 不算 hurt');
  eq(Summary.deriveState(mk({ ship: { health: 0.2, shield: 1, mode: 'NAV' } })), 'critical', 'v2 deriveState: NAV 船体 0.2 仍 critical');
  eq(Summary.deriveState(mk({ ship: { health: 0.5, shield: 1, mode: 'NAV' } })), 'hurt', 'v2 deriveState: NAV 船体 0.5 仍 hurt');
  eq(Summary.deriveState(mk({ vitals: { health: 0.2, oxygen: 1 }, ship: { health: 1, shield: 1, mode: 'NAV' } })), 'critical', 'v2 deriveState: NAV 生命 0.2 仍 critical');
  eq(Summary.deriveState(mk({ downed: true, ship: { health: 1, shield: 0.02, mode: 'NAV' } })), 'downed', 'v2 deriveState: NAV 下 downed 逻辑不变');
  eq(Summary.deriveState(mk({ dead: true, ship: { health: 1, shield: 0.02, mode: 'NAV' } })), 'dead', 'v2 deriveState: NAV 下 dead 逻辑不变');
  eq(Summary.deriveState(mk({ online: false, ship: { health: 1, shield: 1, mode: 'NAV' } })), 'offline', 'v2 deriveState: NAV 下 offline 逻辑不变');
  eq(Summary.deriveState(mk({ ship: { health: 1, shield: 0.05, mode: 'SCM' } })), 'critical', 'v2 deriveState: SCM 护盾 0.05 仍 critical');
  eq(Summary.deriveState(mk({ ship: { health: 1, shield: 0.3, mode: 'SCM' } })), 'hurt', 'v2 deriveState: SCM 护盾 0.3 仍 hurt');
  eq(Summary.deriveState(mk({ ship: { health: 1, shield: 0.05, mode: 'STEALTH' } })), 'critical', 'v2 deriveState: STEALTH 护盾 0.05 仍 critical');
  eq(Summary.deriveState(mk({ ship: { health: 1, shield: 0.05, mode: '' } })), 'critical', 'v2 deriveState: mode=""（未知）按战斗逻辑判 critical');
  eq(Summary.deriveState(mk({ ship: { health: 1, shield: 0.05 } })), 'critical', 'v2 deriveState: 旧结构无 mode → 仍按战斗逻辑');

  const ms = [
    { id: 'm_4', role: 'member', state: 'ok', updatedAt: 10, name: 'd' },
    { id: 'm_1', role: 'member', state: 'offline', updatedAt: 99, name: 'a' },
    { id: 'h_1', role: 'host', state: 'ok', updatedAt: 5, name: 'host' },
    { id: 'm_2', role: 'member', state: 'downed', updatedAt: 1, name: 'b' },
    { id: 'm_3', role: 'member', state: 'critical', updatedAt: 20, name: 'c' },
    { id: 'm_5', role: 'member', state: 'dead', updatedAt: 3, name: 'e' },
    { id: 'm_6', role: 'member', state: 'hurt', updatedAt: 4, name: 'f' },
  ].sort(Summary.memberSort).map((m) => m.id);
  eq(JSON.stringify(ms), JSON.stringify(['h_1', 'm_2', 'm_5', 'm_3', 'm_6', 'm_4', 'm_1']), 'memberSort: 房主优先 → downed → dead → critical → hurt → ok → offline');

  const ev1 = Summary.detectMemberEvents({ downed: false, dead: false, ship: { health: 1, shield: 1 }, vitals: { health: 1 } }, { downed: true, dead: false, ship: { health: 0.2, shield: 0.05 }, vitals: { health: 1 } });
  check(ev1.includes('member.downed') && ev1.includes('member.low_hull') && ev1.includes('member.shield_break'), 'detectMemberEvents: downed + low_hull + shield_break 同帧触发');
  eq(Summary.detectMemberEvents({ downed: true, dead: false, ship: { health: 0.2, shield: 0.05 } }, { downed: true, dead: false, ship: { health: 0.2, shield: 0.05 } }).length, 0, 'detectMemberEvents: 持续低血不重复触发');
  const ev3 = Summary.detectMemberEvents({ downed: true, dead: false }, { downed: false, dead: false, ship: { health: 1, shield: 1 } });
  eq(JSON.stringify(ev3), JSON.stringify(['member.respawn']), 'detectMemberEvents: downed→清醒 = member.respawn');
  // v2：NAV 不报 shield_break；切回 SCM/STEALTH/"" 恢复
  const snapOf = (o) => Object.assign({ downed: false, dead: false, ship: { health: 1, shield: 1, mode: 'SCM' }, vitals: { health: 1 } }, o);
  const evNav = Summary.detectMemberEvents(snapOf({ ship: { health: 1, shield: 1, mode: 'NAV' } }), snapOf({ ship: { health: 1, shield: 0.02, mode: 'NAV' } }));
  check(!evNav.includes('member.shield_break'), 'v2 detectMemberEvents: NAV 护盾掉到 0.02 不发 shield_break');
  const evNav2 = Summary.detectMemberEvents(snapOf({ ship: { health: 1, shield: 1, mode: 'NAV' } }), snapOf({ ship: { health: 1, shield: 0.2, mode: 'NAV' } }));
  check(!evNav2.includes('member.shield_break'), 'v2 detectMemberEvents: NAV 护盾掉到 0.2 也不发 shield_break');
  const evNavLowHull = Summary.detectMemberEvents(snapOf({ ship: { health: 1, shield: 1, mode: 'NAV' } }), snapOf({ ship: { health: 0.2, shield: 0.02, mode: 'NAV' } }));
  check(evNavLowHull.includes('member.low_hull') && !evNavLowHull.includes('member.shield_break'), 'v2 detectMemberEvents: NAV 仍报 low_hull，不报 shield_break');
  const evNavDowned = Summary.detectMemberEvents(snapOf({ ship: { health: 1, shield: 1, mode: 'NAV' } }), snapOf({ downed: true, ship: { health: 1, shield: 0.02, mode: 'NAV' } }));
  check(evNavDowned.includes('member.downed') && !evNavDowned.includes('member.shield_break'), 'v2 detectMemberEvents: NAV 下 downed 仍报（护盾不报）');
  const evScm = Summary.detectMemberEvents(snapOf({ ship: { health: 1, shield: 1, mode: 'SCM' } }), snapOf({ ship: { health: 1, shield: 0.02, mode: 'SCM' } }));
  check(evScm.includes('member.shield_break'), 'v2 detectMemberEvents: SCM 护盾 1→0.02 仍报 shield_break');
  const evStealth = Summary.detectMemberEvents(snapOf({ ship: { health: 1, shield: 1, mode: 'STEALTH' } }), snapOf({ ship: { health: 1, shield: 0.02, mode: 'STEALTH' } }));
  check(evStealth.includes('member.shield_break'), 'v2 detectMemberEvents: STEALTH 护盾 1→0.02 仍报 shield_break');
  const evUnk = Summary.detectMemberEvents(snapOf({ ship: { health: 1, shield: 1, mode: '' } }), snapOf({ ship: { health: 1, shield: 0.02, mode: '' } }));
  check(evUnk.includes('member.shield_break'), 'v2 detectMemberEvents: mode="" 护盾 1→0.02 仍报 shield_break');
  const evBackScm = Summary.detectMemberEvents(snapOf({ ship: { health: 1, shield: 0.02, mode: 'NAV' } }), snapOf({ ship: { health: 1, shield: 0.02, mode: 'SCM' } }));
  check(evBackScm.includes('member.shield_break'), 'v2 detectMemberEvents: NAV→SCM 且护盾已 ≤0.05 → 恢复告警一次');
  const evBackStealth = Summary.detectMemberEvents(snapOf({ ship: { health: 1, shield: 0.03, mode: 'NAV' } }), snapOf({ ship: { health: 1, shield: 0.03, mode: 'STEALTH' } }));
  check(evBackStealth.includes('member.shield_break'), 'v2 detectMemberEvents: NAV→STEALTH 且护盾低 → 恢复告警');
  const evBackNav = Summary.detectMemberEvents(snapOf({ ship: { health: 1, shield: 0.02, mode: 'SCM' } }), snapOf({ ship: { health: 1, shield: 0.02, mode: 'NAV' } }));
  check(!evBackNav.includes('member.shield_break'), 'v2 detectMemberEvents: SCM→NAV 且护盾低 → 不发 shield_break');
  const evBackHigh = Summary.detectMemberEvents(snapOf({ ship: { health: 1, shield: 1, mode: 'NAV' } }), snapOf({ ship: { health: 1, shield: 1, mode: 'SCM' } }));
  check(!evBackHigh.includes('member.shield_break'), 'v2 detectMemberEvents: NAV→SCM 护盾满 → 不误报');

  // ---- v3：取消小队人数上限 ----
  eq(MAX_MEMBERS, 0, 'v3: MAX_MEMBERS=0 表示无上限');
  eq(EVENT_MIN_GAP['member.quantum_interrupt'], 5000, 'v3 事件限频: quantum_interrupt 5s');

  // ---- v3：量子跃迁中断 member.quantum_interrupt（对齐 17.0.6Sigma 星动栏「跃迁被打断」启发式） ----
  // deriveShip：demo 帧非跃迁 → ship 仍为对象，quantum={state:IDLE,dest:"",etaSeconds:null}
  const dqShip = Summary.deriveShip(makeFrame());
  check(!!dqShip && dqShip.quantum && dqShip.quantum.state === 'QUANTUM_TRAVEL_STATE_IDLE' && dqShip.quantum.dest === '' && dqShip.quantum.etaSeconds === null, 'v3 deriveShip: demo 帧非跃迁 → ship 仍为对象，quantum={state:IDLE, dest:"", etaSeconds:null}');
  const qFrame = makeFrame((f) => {
    f.vehicle.state.quantumTravel = { state: 'QUANTUM_TRAVEL_STATE_TRAVELING', destination: { displayName: 'Area18' }, etaSeconds: 40 };
    f.vehicle.state.masterMode = { mode: 'VEHICLE_MASTER_MODE_NAVIGATION' };
  });
  const qDs = Summary.deriveShip(qFrame);
  eq(JSON.stringify(qDs && qDs.quantum), JSON.stringify({ state: 'QUANTUM_TRAVEL_STATE_TRAVELING', dest: 'Area18', etaSeconds: 40 }), 'v3 deriveShip: quantumTravel → quantum{state: TRAVELING, dest: Area18, etaSeconds: 40}（destination.displayName→dest）');
  eq(qDs && qDs.mode, 'NAV', 'v3 deriveShip: 跃迁帧 masterMode=NAVIGATION → ship.mode=NAV');
  // sanitizeShip / sanitizeSummary：ship.quantum 原样透传（含 dest=""、etaSeconds=null；非跃迁不清空 ship）
  const qShipRaw = { name: '极光 MK2', className: 'RSI_Aurora_Mk2', maker: 'Roberts Space Industries', type: 'SPACESHIP', mode: 'NAV', health: 1, shield: 1, faces: [1, 1, 1, 1], landed: false };
  const qSan = Summary.sanitizeShip(Object.assign({}, qShipRaw, { quantum: { state: 'QUANTUM_TRAVEL_STATE_TRAVELING', dest: 'Area18', etaSeconds: 40 } }));
  eq(JSON.stringify(qSan && qSan.quantum), JSON.stringify({ state: 'QUANTUM_TRAVEL_STATE_TRAVELING', dest: 'Area18', etaSeconds: 40 }), 'v3 sanitizeShip: ship.quantum state/dest/etaSeconds 原样透传');
  const qSanIdle = Summary.sanitizeShip(Object.assign({}, qShipRaw, { mode: 'SCM', quantum: { state: 'QUANTUM_TRAVEL_STATE_IDLE', dest: '', etaSeconds: null } }));
  eq(JSON.stringify(qSanIdle && qSanIdle.quantum), JSON.stringify({ state: 'QUANTUM_TRAVEL_STATE_IDLE', dest: '', etaSeconds: null }), 'v3 sanitizeShip: 非跃迁 quantum 保留 dest=""、etaSeconds=null（不被清成 null）');
  check(!!qSanIdle && qSanIdle.name === '极光 MK2' && qSanIdle.mode === 'SCM', 'v3 sanitizeShip: 非跃迁时 ship 仍为完整对象（未清空成 null ship）');
  const qSum = Summary.sanitizeSummary({ v: 1, id: 'm_0a1b2c3d', name: '跃迁队员', role: 'member', ship: Object.assign({}, qShipRaw, { quantum: { state: 'QUANTUM_TRAVEL_STATE_TRAVELING', dest: 'Area18', etaSeconds: 40 } }), vitals: { health: 1, oxygen: 1 } });
  eq(JSON.stringify(qSum && qSum.ship && qSum.ship.quantum), JSON.stringify({ state: 'QUANTUM_TRAVEL_STATE_TRAVELING', dest: 'Area18', etaSeconds: 40 }), 'v3 sanitizeSummary: 透传 ship.quantum（state/dest/etaSeconds）');
  check(!!qSum && qSum.ship && qSum.ship.mode === 'NAV' && qSum.ship.quantum.state === 'QUANTUM_TRAVEL_STATE_TRAVELING' && qSum.ship.quantum.dest === 'Area18' && qSum.ship.quantum.etaSeconds === 40, 'v3 sanitizeSummary: 同时保留 ship.mode=NAV 与完整 quantum');

  const QST = (s) => 'QUANTUM_TRAVEL_STATE_' + s;
  const qSnap = (qstate, etaSeconds, dest) => snapOf({ ship: { health: 1, shield: 1, mode: 'NAV', quantum: { state: qstate, dest: dest || '', etaSeconds } } });
  // 1) TRAVELING + eta=40 + dest=Area18 → IDLE：触发
  const evQi1 = Summary.detectMemberEvents(qSnap(QST('TRAVELING'), 40, 'Area18'), qSnap(QST('IDLE'), null));
  eq(JSON.stringify(evQi1), JSON.stringify(['member.quantum_interrupt']), 'v3 detectMemberEvents: TRAVELING(eta=40) → IDLE = member.quantum_interrupt');
  // 2) TRAVELING → COOLDOWN（正常抵达）：不触发
  const evQi2 = Summary.detectMemberEvents(qSnap(QST('TRAVELING'), 40, 'Area18'), qSnap(QST('COOLDOWN'), 0));
  check(!evQi2.includes('member.quantum_interrupt'), 'v3 detectMemberEvents: TRAVELING → COOLDOWN（正常抵达）不触发 quantum_interrupt');
  // 3) 临近到达（etaSeconds<=2.5）后结束：不触发
  const evQi3 = Summary.detectMemberEvents(qSnap(QST('TRAVELING'), 2.5, 'Area18'), qSnap(QST('IDLE'), null));
  check(!evQi3.includes('member.quantum_interrupt'), 'v3 detectMemberEvents: TRAVELING 且 etaSeconds=2.5（临近到达）后结束 → 不触发');
  const evQi3b = Summary.detectMemberEvents(qSnap(QST('TRAVELING'), 0.8, 'Area18'), qSnap(QST('OFF'), null));
  check(!evQi3b.includes('member.quantum_interrupt'), 'v3 detectMemberEvents: TRAVELING 且 etaSeconds=0.8（临近到达）后 OFF → 不触发');
  // 4) 校准/对齐阶段不触发
  for (const st of ['ALIGNING', 'SPOOLING', 'CALIBRATING', 'IDLE', 'OFF']) {
    const evQi4 = Summary.detectMemberEvents(qSnap(QST(st), 40), qSnap(QST('IDLE'), null));
    check(!evQi4.includes('member.quantum_interrupt'), `v3 detectMemberEvents: ${st} → IDLE 不算跃迁中，不触发`);
  }
  // 5) 仍处于跃迁中：不触发
  const evQi5 = Summary.detectMemberEvents(qSnap(QST('TRAVELING'), 40), qSnap(QST('TRAVELING'), 30));
  check(!evQi5.includes('member.quantum_interrupt'), 'v3 detectMemberEvents: TRAVELING → TRAVELING 持续跃迁不触发');
  // 6) 裸 "TRAVEL" 状态也算跃迁中
  const evQi6 = Summary.detectMemberEvents(qSnap('TRAVEL', null), qSnap(QST('IDLE'), null));
  check(evQi6.includes('member.quantum_interrupt'), 'v3 detectMemberEvents: state===TRAVEL → IDLE 触发 quantum_interrupt');
  // 7) 无 ETA（null）不视为临近到达 → 中断触发
  const evQi7 = Summary.detectMemberEvents(qSnap(QST('TRAVELING'), null), qSnap(QST('OFF'), null));
  check(evQi7.includes('member.quantum_interrupt'), 'v3 detectMemberEvents: TRAVELING 且 etaSeconds=null（未知 ETA）→ OFF 仍触发');
  // 8) 上一帧 COOLDOWN / IDLE → 当前 IDLE：不触发
  const evQi8 = Summary.detectMemberEvents(qSnap(QST('COOLDOWN'), 0), qSnap(QST('IDLE'), null));
  check(!evQi8.includes('member.quantum_interrupt'), 'v3 detectMemberEvents: COOLDOWN → IDLE 不触发');
  // 9) 当前帧无 quantum（ship 为 null）视作不再跃迁 → 触发
  const evQi9 = Summary.detectMemberEvents(qSnap(QST('TRAVELING'), 40, 'Area18'), { downed: false, dead: false, ship: null, vitals: { health: 1 } });
  check(evQi9.includes('member.quantum_interrupt'), 'v3 detectMemberEvents: TRAVELING → ship.quantum 消失（不再跃迁且非 COOLDOWN）触发 quantum_interrupt');

  eq(EVENT_MIN_GAP['member.downed'], 5000, '事件限频: downed 5s');
  eq(EVENT_MIN_GAP['member.dead'], 5000, '事件限频: dead 5s');
  eq(EVENT_MIN_GAP['member.respawn'], 5000, '事件限频: respawn 5s');
  eq(EVENT_MIN_GAP['member.low_hull'], 30000, '事件限频: low_hull 30s');
  eq(EVENT_MIN_GAP['member.shield_break'], 30000, '事件限频: shield_break 30s');

  // ---- 邀请码 ----
  const kp = C.generateKeyPair();
  const invText = C.encodeInvite({ v: 1, r: 'SQ-AB2C', c: '012345', n: '测试小队', id: 'h_0a1b2c3d', pk: C.b64u(kp.pubRaw), ep: ['192.168.1.10:8788', '203.0.113.5:51234'], relay: '203.0.113.5:8788', exp: Date.now() + 60000 });
  const inv = C.decodeInvite(invText);
  check(!!inv && inv.r === 'SQ-AB2C' && inv.c === '012345' && inv.ep.length === 2 && inv.relay === '203.0.113.5:8788', '邀请码: SBX1- 编解码往返');
  check(invText.startsWith('SBX1-'), '邀请码: 前缀 SBX1-');
  eq(C.decodeInvite('SBX1-xxxx'), null, '邀请码: 损坏内容被拒绝');
  eq(C.decodeInvite('hello'), null, '邀请码: 非 SBX1 前缀被拒绝');
  eq(C.decodeInvite(invText + 'A'), null, '邀请码: 粘贴多余字符导致校验失败（不静默截断）');

  // ---- 密码学 ----
  const a = C.generateKeyPair(); const b = C.generateKeyPair();
  const ka = C.deriveSessionKey(a.privRaw, b.pubRaw, 'SQ-AB2C');
  const kb = C.deriveSessionKey(b.privRaw, a.pubRaw, 'SQ-AB2C');
  check(ka.equals(kb), 'X25519+HKDF: 双方派生同一会话密钥');
  const ka2 = C.deriveSessionKey(a.privRaw, b.pubRaw, 'SQ-XXXX');
  check(!ka.equals(ka2), 'HKDF: 不同 roomId 得到不同密钥');
  const packed = C.packMessages(ka, 'SQ-AB2C', 'm_0a1b2c3d', 0, { m: 'summary', summary: { name: '机密船名-星盒号', health: 0.5 } });
  eq(packed.nextCounter, 1, 'packMessages: 小消息单包 counter=1');
  eq(packed.packets.length, 1, 'packMessages: 小消息不加密片');
  const wire = JSON.stringify(packed.packets[0]);
  check(!wire.includes('机密船名') && !wire.includes('summary') && !wire.includes('health'), 'AES-256-GCM: 线数据不含明文业务字段');
  const plain = C.unpackPacket(kb, packed.packets[0]);
  check(plain && plain.m === 'summary' && plain.summary.name === '机密船名-星盒号', 'AES-256-GCM: 对端可解密');
  eq(C.unpackPacket(kb, Object.assign({}, packed.packets[0], { room: 'SQ-ZZZZ' })), null, 'AES-GCM AAD: 篡改 room 字段 → 解密失败');
  eq(C.unpackPacket(kb, Object.assign({}, packed.packets[0], { n: '2' })), null, 'AES-GCM nonce/AAD: 篡改 counter → 解密失败');
  // 翻转 1 bit
  const ctBuf = C.b64uDecode(packed.packets[0].ct); ctBuf[3] ^= 0x01;
  eq(C.unpackPacket(kb, Object.assign({}, packed.packets[0], { ct: C.b64u(ctBuf) })), null, 'AES-GCM: 密文翻转 1 bit → 解密失败被丢弃');

  // 防重放窗口
  const win = new CounterWindow();
  check(win.check(1) && win.check(2) && win.check(3), 'CounterWindow: 正常递增接受');
  check(!win.check(2), 'CounterWindow: 重复 counter 拒绝（重放）');
  check(!win.check(1), 'CounterWindow: 回退 counter 拒绝');
  check(win.check(5) && win.check(4), 'CounterWindow: 窗口内乱序接受（UDP 分片可能乱序）');
  const win2 = new CounterWindow();
  win2.check(1); win2.check(500);
  check(!win2.check(300), 'CounterWindow: 远低于窗口下限（max-128）拒绝');

  // 分片：8 人满员大快照
  const bigRoom = { v: 1, type: 'squad.room', roomId: 'SQ-AB2C', roomName: '满员测试', ts: Date.now(), seq: 77, maxMembers: 8, hostId: 'h_0a1b2c3d', members: [] };
  for (let i = 0; i < 8; i++) {
    const mid = (i === 0 ? 'h_' : 'm_') + crypto.randomBytes(4).toString('hex');
    bigRoom.members.push({
      id: mid, name: '队员-' + crypto.randomBytes(3).toString('hex'), role: i === 0 ? 'host' : 'member',
      online: true, stale: false, transport: i === 0 ? 'local' : 'p2p', latencyMs: 20 + i, updatedAt: Date.now() - i * 100,
      state: ['ok', 'ok', 'hurt', 'critical', 'downed', 'dead', 'offline', 'ok'][i],
      ship: { name: '测试船-' + crypto.randomBytes(8).toString('hex'), className: 'TEST_Class_' + crypto.randomBytes(3).toString('hex'), maker: 'Selftest Yard ' + i, type: 'SPACESHIP', health: 0.1 + i * 0.1, shield: 0.2 + i * 0.08, faces: [0.5 + i * 0.05, 0.4, 0.3, 0.2], landed: i % 2 === 0, quantum: { state: 'QUANTUM_TRAVEL_STATE_CALIBRATING', dest: 'Stanton 星系 · 目的地 ' + i, etaSeconds: 120 + i * 7 } },
      vitals: { health: 0.3 + i * 0.08, oxygen: 0.9 }, downed: i === 4, dead: i === 5, locomotion: 'SEATED', location: i === 0 ? '' : '斯坦顿星系 · 麦克阿瑟港 ' + i,
    });
  }
  const bigJson = JSON.stringify({ m: 'room', room: bigRoom });
  const bigPacked = C.packMessages(ka, 'SQ-AB2C', 'h_0a1b2c3d', 10, { m: 'room', room: bigRoom });
  const fragCount = bigPacked.packets.length;
  check(fragCount >= 2 && fragCount <= 32, `分片: 8 人满员快照（明文 ${Buffer.byteLength(bigJson)}B）拆成 ${fragCount} 片（2..32）`);
  eq(bigPacked.nextCounter, 10 + fragCount, '分片: 每片独立 counter 递增');
  let maxWire = 0;
  for (const pkt of bigPacked.packets) maxWire = Math.max(maxWire, C.wireSize(pkt));
  check(maxWire <= C.MAX_DATAGRAM, `分片: 每个数据报 ≤ 1200 字节（实测最大 ${maxWire}B）`);
  check(!JSON.stringify(bigPacked.packets).includes('测试船'), '分片: 密文数据报不含明文船名');
  // 逆序喂入重组
  const reasm = new C.FragReassembler();
  let rebuilt = null;
  for (let i = bigPacked.packets.length - 1; i >= 0; i--) {
    const p = C.unpackPacket(kb, bigPacked.packets[i]);
    must(!!p, '分片解密失败');
    const r = reasm.push(p, Date.now() + 100);
    if (r) rebuilt = r;
  }
  check(!!rebuilt && rebuilt.m === 'room' && rebuilt.room.members.length === 8 && rebuilt.room.members[0].ship.name === bigRoom.members[0].ship.name, '分片: 乱序重组后与原始 8 人快照完全一致');
  // 缺片不产出
  const reasm2 = new C.FragReassembler();
  let partial = null;
  for (let i = 1; i < bigPacked.packets.length; i++) { const r = reasm2.push(C.unpackPacket(kb, bigPacked.packets[i])); if (r) partial = r; }
  eq(partial, null, '分片: 缺 1 片时不产出半截消息');
  // 过期清理
  const reasm3 = new C.FragReassembler({ ttlMs: 5000 });
  reasm3.push(C.unpackPacket(kb, bigPacked.packets[0]), 1000);
  reasm3.cleanup(7000);
  eq(reasm3.buckets.size, 0, '分片: 超过 5 秒未集齐自动清理');
}

// ===========================================================================
// 2) --lan：房主 + 2 个真实桥接成员（LAN HTTP）
// ===========================================================================
async function testLan() {
  section('lan');
  const H = spawnBridge('lan-host', { port: P.host, udpPort: P.hostUdp });
  const M1 = spawnBridge('lan-m1', { port: P.m1, udpPort: 0 });
  let M2 = spawnBridge('lan-m2', { port: P.m2, udpPort: 0 });
  try {
    await waitUp(H); await waitUp(M1); await waitUp(M2);

    // ---- 房主创建 ----
    const created = await api(H, 'POST', '/api/squad/create', { roomName: '自测小队' });
    must(created.status === 200 && created.json.ok === true, 'create failed');
    const cst = created.json;
    check(cst.role === 'host' && cst.room && cst.room.members.length === 1, 'create: 房主建房，初始 1 名成员');
    check(/^SQ-[A-Z0-9]{4}$/.test(cst.roomId) || /^SQ-[A-Z0-9]{4}$/.test(cst.room.roomId), 'create: roomId 形如 SQ-XXXX');
    check(/^\d{6}$/.test(cst.code), 'create: 6 位数字小队码');
    check(typeof cst.invite === 'string' && cst.invite.startsWith('SBX1-'), 'create: 返回 SBX1- 邀请码');
    eq(cst.room.selfId, cst.selfId, 'create: room.selfId 与 state.selfId 一致');
    eq(cst.room.members[0].role, 'host', 'create: 房主成员 role=host');
    eq(cst.room.maxMembers, 0, 'v3 create: RoomSnapshot.maxMembers=0（无人数上限）');
    const roomId = cst.room.roomId;
    const code = cst.code;

    await sleep(700);
    const selfAfter = await hostMember(H, cst.selfId);
    check(!!selfAfter && selfAfter.online && selfAfter.ship && selfAfter.ship.name === 'F8C 闪电', '房主自身 2Hz 摘要：ship=F8C 闪电 online');
    check(selfAfter.locomotion === 'SEATED' && selfAfter.vitals && selfAfter.vitals.oxygen === 1, '房主自身摘要：locomotion / vitals 正确');

    // ---- 成员 1、2 通过 LAN 加入 ----
    const j1 = await api(M1, 'POST', '/api/squad/join', { host: `127.0.0.1:${P.host}`, code, alias: '一号' });
    must(j1.status === 200 && j1.json.ok === true, 'm1 join failed: ' + j1.text);
    check(j1.json.role === 'member' && j1.json.transport === 'lan', 'm1 join: role=member transport=lan');
    eq(j1.json.room.roomId, roomId, 'm1 join: 拿到同一房间 roomId');
    check(j1.json.room.selfId === j1.json.selfId && j1.json.selfId.startsWith('m_'), 'm1 join: room.selfId === 自己的 memberId');
    check(j1.json.invite === null && j1.json.code === null, 'm1 join: 成员不暴露邀请码 / 小队码');
    const m1Id = j1.json.selfId;

    const j2 = await api(M2, 'POST', '/api/squad/join', { host: `127.0.0.1:${P.host}`, code });
    must(j2.status === 200 && j2.json.ok === true, 'm2 join failed: ' + j2.text);
    const m2Id = j2.json.selfId;

    // 3 人房间在 3 秒内齐备且都有摘要
    let room3 = await waitUntil(async () => {
      const st = await api(H, 'GET', '/api/squad/state');
      const r = st.json.room;
      if (!r || r.members.length !== 3) return null;
      if (!r.members.every((m) => m.ship && m.ship.name === 'F8C 闪电')) return null;
      return r;
    }, 4000, 100);
    check(!!room3, 'lan: 3 秒内房主聚合到 3 名成员且都有遥测摘要');
    if (room3) {
      const mm1 = room3.members.find((m) => m.id === m1Id);
      const mm2 = room3.members.find((m) => m.id === m2Id);
      check(!!mm1 && mm1.online && mm1.transport === 'lan' && mm1.stale === false, 'lan: m1 online transport=lan 非 stale');
      check(!!mm2 && mm2.online && mm2.transport === 'lan', 'lan: m2 online transport=lan');
      eq(room3.members[0].role, 'host', 'lan: 排序房主在最前');
      check(room3.seq >= 2, 'lan: 快照 seq 递增');
      // ---- v2 摘要字段透传 ----
      check(room3.members.every((m) => typeof m.micOn === 'boolean' && typeof m.speakerOn === 'boolean'), 'v2 lan: 成员快照含 micOn/speakerOn 布尔字段');
      check(room3.members.every((m) => m.ship && m.ship.mode === 'SCM'), 'v2 lan: 成员快照透传 ship.mode=SCM（demo 帧 masterMode）');
      check(room3.members.every((m) => m.vitals && Object.prototype.hasOwnProperty.call(m.vitals, 'hunger') && Object.prototype.hasOwnProperty.call(m.vitals, 'thirst') && Object.prototype.hasOwnProperty.call(m.vitals, 'drug') && m.vitals.radiation === 0), 'v2 lan: 成员快照 vitals 含 hunger/thirst/drug/radiation');
      check(room3.members.every((m) => m.location === '尼克斯 - 人民服务空间站 阿尔法'), 'v2 lan: 全体成员 location 默认共享（m1 未调用 shareLocation 也可见）');
      check(!!mm1 && mm1.micOn === true && mm1.speakerOn === true, 'v2 lan: m1 默认 micOn/speakerOn=true 对房主可见');
      const roomJson = JSON.stringify(room3);
      check(!/uec|crime|contract|jurisdiction|seatName|token|passphrase|coordinates/i.test(roomJson), 'v2 lan: 8KB 房间快照仍不含 uec/crimeStat/合同/辖区/坐标/seatName/token');
    }

    // ---- 主 /events：补发 squad + 独立通道 ----
    const sseH = await openSse(H.port, '/events', { 'x-mfd-token': H.token });
    const gotFirstFrame = await waitUntil(() => sseH.events.some((e) => e.event === 'frame'), 3000, 50);
    check(!!gotFirstFrame, 'lan: 主 /events 正常收到 20Hz frame（原有链路未受影响）');
    await waitUntil(() => sseH.events.some((e) => e.event === 'squad'), 2500, 50);
    const sqEvents = sseH.events.filter((e) => e.event === 'squad');
    check(sqEvents.length >= 1 && sqEvents[sqEvents.length - 1].data.roomId === roomId && sqEvents[sqEvents.length - 1].data.selfId === cst.selfId, 'lan: 主 /events 收到 event: squad，且 selfId 为房主自己');
    await sleep(700);
    const framesBetween = sseH.events.filter((e) => e.event === 'frame').length;
    check(framesBetween >= 5, `lan: squad 推送不占用 frame 节流（frame 仍持续到达，700ms 内 ${framesBetween} 帧）`);

    // 新连上的 /events 立即补发 squad
    const sseM1 = await openSse(M1.port, '/events', { 'x-mfd-token': M1.token });
    const backfill = await waitUntil(() => sseM1.events.find((e) => e.event === 'squad'), 2000, 50);
    check(!!backfill && backfill.data.selfId === m1Id && backfill.data.roomId === roomId, 'lan: 连上 /events 若已在房间立即补发 squad（成员端 selfId 正确）');

    // ---- v2：location 始终共享（shareLocation 开关失效） ----
    const cfg1 = await api(M1, 'POST', '/api/squad/config', { shareLocation: true });
    check(cfg1.json.ok === true && cfg1.json.shareLocation === true, 'lan: /api/squad/config shareLocation=true 生效');
    const locAtHost = await waitUntil(async () => {
      const m = await hostMember(H, m1Id);
      return m && m.location ? m : null;
    }, 1600, 60);
    check(!!locAtHost && locAtHost.location.length > 0, 'lan: m1 的 location 房主可见');
    const locAtM1 = await waitUntil(async () => {
      const st = await api(M1, 'GET', '/api/squad/state');
      const m = st.json.room && st.json.room.members.find((x) => x.id === m1Id);
      return m && m.location ? m : null;
    }, 1600, 60);
    check(!!locAtM1, 'lan: 房主广播的房间快照 1.2s 内回传到 m1 本地');
    const cfgFalse = await api(M1, 'POST', '/api/squad/config', { shareLocation: false });
    check(cfgFalse.json.ok === true && cfgFalse.json.shareLocation === true, 'v2 lan: shareLocation=false 不再生效（仍返回 true）');
    await sleep(650);
    const stillLoc = await hostMember(H, m1Id);
    check(!!stillLoc && stillLoc.location === '尼克斯 - 人民服务空间站 阿尔法', 'v2 lan: 关闭 shareLocation 后 location 仍持续共享');

    // ---- 远程成员（模拟另一台 LAN 成员）改 summary：500ms 内可见 + 事件 ----
    const fakeId = 'm_' + crypto.randomBytes(4).toString('hex');
    const hello = await request(H.port, 'POST', '/api/squad/remote/hello', { body: { v: 1, roomId, code, memberId: fakeId, name: '测试队员', version: 'selftest', nonce: 'a1b2c3d4e5f60708' } });
    must(hello.status === 200 && hello.json.ok === true, 'remote hello failed: ' + hello.text);
    check(hello.json.hostId === cst.room.hostId && hello.json.room.members.length === 4 && hello.json.heartbeatMs === 500, 'remote/hello: 200 返回 hostId / room / heartbeatMs=500');
    // 连接 fake 成员的 remote SSE（验证 event: room / squad_event 下发）
    const rSse = await openSse(H.port, `/api/squad/remote/events?roomId=${encodeURIComponent(roomId)}&memberId=${encodeURIComponent(fakeId)}&code=${encodeURIComponent(code)}`, {});
    await waitUntil(() => rSse.events.some((e) => e.event === 'room'), 1500, 40);
    check(rSse.events.some((e) => e.event === 'room' && e.data.roomId === roomId && e.data.selfId === undefined), 'remote/events: 连上即发 event: room（无 selfId）');

    // 先把 fake 成员变成 online + 有摘要，再测试状态切换
    const fakeBase = (over) => Object.assign({
      v: 1, id: fakeId, name: '测试队员', role: 'member', ts: Date.now(), rev: 1,
      locomotion: 'ON_FOOT', location: '', downed: false, dead: false,
      ship: { name: '极光 MK2', className: 'RSI_Aurora_Mk2', maker: 'Roberts Space Industries', type: 'SPACESHIP', health: 1, shield: 1, faces: [1, 1, 1, 1], landed: true, quantum: { state: 'QUANTUM_TRAVEL_STATE_IDLE', dest: '', etaSeconds: null } },
      vitals: { health: 1, oxygen: 1 },
    }, over);
    const postFake = (over) => request(H.port, 'POST', '/api/squad/remote/summary', { body: { code, roomId, memberId: fakeId, seq: 1, rev: 1, summary: fakeBase(over) } });
    async function fakeVisible(pred) {
      const t0 = Date.now();
      const hm = await waitUntil(async () => { const m = await hostMember(H, fakeId); return m && pred(m) ? m : null; }, 1200, 30);
      const tookHost = Date.now() - t0;
      const mm = await waitUntil(async () => { const st = await api(M1, 'GET', '/api/squad/state'); const m = st.json.room && st.json.room.members.find((x) => x.id === fakeId); return m && pred(m) ? m : null; }, 1500, 40);
      const tookM1 = Date.now() - t0;
      return { hm, mm, tookHost, tookM1 };
    }

    let r = await postFake({});
    eq(r.status, 200, 'remote/summary: 正常摘要 200');
    let vis = await fakeVisible((m) => m.online && m.ship && m.ship.name === '极光 MK2');
    check(!!vis.hm && vis.tookHost <= 600, `修改 summary 后房主 ≤600ms 可见（实测 ${vis.tookHost}ms）`);
    check(!!vis.mm, '修改 summary 后 ≤1.5s 经房主广播回传到 m1 本地状态');

    // downed：事件 + 状态 + 去重
    const beforeDowned = sseH.count('squad_event', (d) => d.type === 'member.downed' && d.memberId === fakeId);
    r = await postFake({ downed: true, ship: { name: '极光 MK2', className: 'RSI_Aurora_Mk2', maker: 'Roberts Space Industries', type: 'SPACESHIP', health: 0.9, shield: 1, faces: [1, 1, 1, 1], landed: true, quantum: null } });
    vis = await fakeVisible((m) => m.state === 'downed' && m.downed === true);
    check(!!vis.hm && vis.tookHost <= 600, `downed: 房主 ≤600ms 标 downed（实测 ${vis.tookHost}ms）`);
    await sleep(120);
    await postFake({ downed: true, ship: { name: '极光 MK2', className: 'RSI_Aurora_Mk2', maker: 'Roberts Space Industries', type: 'SPACESHIP', health: 0.9, shield: 1, faces: [1, 1, 1, 1], landed: true, quantum: null }, ts: Date.now() });
    await sleep(120);
    await postFake({ downed: true, ship: { name: '极光 MK2', className: 'RSI_Aurora_Mk2', maker: 'Roberts Space Industries', type: 'SPACESHIP', health: 0.9, shield: 1, faces: [1, 1, 1, 1], landed: true, quantum: null }, ts: Date.now() });
    await sleep(200);
    const afterDowned = sseH.count('squad_event', (d) => d.type === 'member.downed' && d.memberId === fakeId);
    eq(afterDowned - beforeDowned, 1, 'downed 事件: 5 秒内重复触发只广播 1 次');
    check(sseH.events.some((e) => e.event === 'squad_event' && e.data.type === 'member.downed' && e.data.memberId === fakeId && e.data.state === 'downed' && e.data.name === '测试队员' && e.data.roomId === roomId), 'squad_event: 字段完整（v/roomId/ts/type/memberId/name/state）');

    // dead → respawn
    r = await postFake({ dead: true, downed: false });
    vis = await fakeVisible((m) => m.state === 'dead' && m.dead === true);
    check(!!vis.hm, 'dead: 房主标 dead');
    await waitUntil(() => sseH.events.some((e) => e.event === 'squad_event' && e.data.type === 'member.dead' && e.data.memberId === fakeId), 800, 40);
    check(sseH.count('squad_event', (d) => d.type === 'member.dead' && d.memberId === fakeId) >= 1, 'squad_event: member.dead 广播');
    r = await postFake({ dead: false, downed: false });
    vis = await fakeVisible((m) => m.state === 'ok' && !m.dead && !m.downed);
    check(!!vis.hm, 'respawn: 房主恢复 ok');
    check(sseH.count('squad_event', (d) => d.type === 'member.respawn' && d.memberId === fakeId) >= 1, 'squad_event: member.respawn 广播');

    // low_hull / shield_break（30s 限频）
    r = await postFake({ ship: { name: '极光 MK2', className: 'RSI_Aurora_Mk2', maker: 'Roberts Space Industries', type: 'SPACESHIP', health: 0.2, shield: 1, faces: [1, 1, 1, 1], landed: true, quantum: null } });
    vis = await fakeVisible((m) => m.state === 'critical' && m.ship && m.ship.health === 0.2);
    check(!!vis.hm, 'low_hull: hull 0.2 → state=critical');
    await sleep(150);
    await postFake({ ship: { name: '极光 MK2', className: 'RSI_Aurora_Mk2', maker: 'Roberts Space Industries', type: 'SPACESHIP', health: 0.2, shield: 1, faces: [1, 1, 1, 1], landed: true, quantum: null } });
    await sleep(150);
    await postFake({ ship: { name: '极光 MK2', className: 'RSI_Aurora_Mk2', maker: 'Roberts Space Industries', type: 'SPACESHIP', health: 0.1, shield: 1, faces: [1, 1, 1, 1], landed: true, quantum: null } });
    await sleep(200);
    eq(sseH.count('squad_event', (d) => d.type === 'member.low_hull' && d.memberId === fakeId), 1, 'low_hull 事件: 30 秒内只广播 1 次');
    r = await postFake({ ship: { name: '极光 MK2', className: 'RSI_Aurora_Mk2', maker: 'Roberts Space Industries', type: 'SPACESHIP', health: 1, shield: 0.05, faces: [1, 1, 1, 1], landed: true, quantum: null } });
    vis = await fakeVisible((m) => m.ship && m.ship.shield === 0.05 && m.state === 'critical');
    check(!!vis.hm, 'shield_break: 护盾 0.05 → state=critical');
    await sleep(200);
    eq(sseH.count('squad_event', (d) => d.type === 'member.shield_break' && d.memberId === fakeId), 1, 'shield_break 事件: 广播 1 次');
    // 恢复
    await postFake({ ship: { name: '极光 MK2', className: 'RSI_Aurora_Mk2', maker: 'Roberts Space Industries', type: 'SPACESHIP', health: 1, shield: 1, faces: [1, 1, 1, 1], landed: true, quantum: null } });
    await waitUntil(async () => { const m = await hostMember(H, fakeId); return m && m.state === 'ok'; }, 1000, 50);

    // fake 成员离开
    const rl = await request(H.port, 'POST', '/api/squad/remote/leave', { body: { roomId, memberId: fakeId, code } });
    eq(rl.status, 200, 'remote/leave: 200');
    await waitUntil(async () => { const st = await api(H, 'GET', '/api/squad/state'); return st.json.room.members.length === 3; }, 1500, 60);
    eq((await api(H, 'GET', '/api/squad/state')).json.room.members.length, 3, 'remote/leave: 成员被移出房间');
    rSse.close();

    // ---- v2：巡航 NAV 不报 shield_break、不判 critical；切回 SCM 恢复（独立假成员，避开 30s 限频） ----
    const navId = 'm_' + crypto.randomBytes(4).toString('hex');
    const hNav = await request(H.port, 'POST', '/api/squad/remote/hello', { body: { v: 1, roomId, code, memberId: navId, name: '巡航队员', nonce: 'b1b2c3d4e5f60708' } });
    must(hNav.status === 200 && hNav.json.ok === true, 'v2 lan: fakeNav hello failed ' + hNav.text);
    let navSeq = 0;
    const postNav = (over) => { navSeq += 1; return request(H.port, 'POST', '/api/squad/remote/summary', { body: { code, roomId, memberId: navId, seq: navSeq, rev: navSeq, summary: fakeBase(Object.assign({ id: navId, name: '巡航队员', rev: navSeq }, over)) } }); };
    const navShip = (o) => Object.assign({ name: '极光 MK2', className: 'RSI_Aurora_Mk2', maker: 'Roberts Space Industries', type: 'SPACESHIP', health: 1, shield: 1, faces: [1, 1, 1, 1], landed: true, quantum: null }, o);
    const navSeen = (pred) => waitUntil(async () => { const m = await hostMember(H, navId); return m && pred(m) ? m : null; }, 1600, 40);
    await postNav({ ship: navShip({ mode: 'NAV', shield: 1 }) });
    await waitUntil(async () => { const m = await hostMember(H, navId); return m && m.ship && m.ship.mode === 'NAV'; }, 1200, 40);
    await postNav({ ship: navShip({ mode: 'NAV', shield: 0.02 }) });
    let navM = await navSeen((m) => m.ship && m.ship.mode === 'NAV' && m.ship.shield === 0.02);
    check(!!navM && navM.micOn === true && navM.speakerOn === true, 'v2 lan: 成员快照透传 ship.mode=NAV，且旧摘要缺 micOn/speakerOn 时默认 true');
    check(!!navM && navM.state === 'ok', 'v2 lan: NAV 护盾 0.02 → state 仍 ok（不 critical/hurt）');
    await sleep(260);
    eq(sseH.count('squad_event', (d) => d.type === 'member.shield_break' && d.memberId === navId), 0, 'v2 lan: NAV 护盾掉到 0.02 不发 member.shield_break');
    eq(sseH.count('squad_event', (d) => d.type === 'member.low_hull' && d.memberId === navId), 0, 'v2 lan: NAV 护盾低不误发 low_hull');
    // 切回 SCM：护盾仍 0.02 → 恢复 critical，并补发一次 shield_break
    await postNav({ ship: navShip({ mode: 'SCM', shield: 0.02 }) });
    navM = await navSeen((m) => m.ship && m.ship.mode === 'SCM' && m.state === 'critical');
    check(!!navM, 'v2 lan: NAV→SCM 后护盾 0.02 → state 恢复 critical');
    await sleep(260);
    eq(sseH.count('squad_event', (d) => d.type === 'member.shield_break' && d.memberId === navId), 1, 'v2 lan: NAV→SCM 且护盾低 → 恢复广播 shield_break 一次');
    // NAV 下 downed / low_hull 仍正常，护盾仍不报
    await postNav({ downed: true, ship: navShip({ mode: 'NAV', health: 0.2, shield: 0.02 }) });
    navM = await navSeen((m) => m.state === 'downed' && m.ship && m.ship.mode === 'NAV');
    check(!!navM, 'v2 lan: NAV 下 downed 仍优先 → state=downed');
    await sleep(260);
    check(sseH.count('squad_event', (d) => d.type === 'member.downed' && d.memberId === navId) >= 1, 'v2 lan: NAV 下 member.downed 仍广播');
    check(sseH.count('squad_event', (d) => d.type === 'member.low_hull' && d.memberId === navId) >= 1, 'v2 lan: NAV 下 member.low_hull 仍广播');
    eq(sseH.count('squad_event', (d) => d.type === 'member.shield_break' && d.memberId === navId), 1, 'v2 lan: NAV 下 shield_break 仍不重复广播');
    const navLeave = await request(H.port, 'POST', '/api/squad/remote/leave', { body: { roomId, memberId: navId, code } });
    eq(navLeave.status, 200, 'v2 lan: fakeNav 离开 200');
    await waitUntil(async () => { const st = await api(H, 'GET', '/api/squad/state'); return st.json.room.members.length === 3; }, 1500, 60);
    eq((await api(H, 'GET', '/api/squad/state')).json.room.members.length, 3, 'v2 lan: fakeNav 离开后恢复 3 人');

    // ---- v3：量子跃迁中断 member.quantum_interrupt（经房主聚合 + squad_event 广播） ----
    const qId = 'm_' + crypto.randomBytes(4).toString('hex');
    const hQ = await request(H.port, 'POST', '/api/squad/remote/hello', { body: { v: 1, roomId, code, memberId: qId, name: '跃迁队员', nonce: 'c1b2c3d4e5f60708' } });
    must(hQ.status === 200 && hQ.json.ok === true, 'v3 lan: fakeQ hello failed ' + hQ.text);
    let qSeq = 0;
    const postQ = (over) => { qSeq += 1; return request(H.port, 'POST', '/api/squad/remote/summary', { body: { code, roomId, memberId: qId, seq: qSeq, rev: qSeq, summary: fakeBase(Object.assign({ id: qId, name: '跃迁队员', rev: qSeq }, over)) } }); };
    const qShip = (qt) => ({ name: '极光 MK2', className: 'RSI_Aurora_Mk2', maker: 'Roberts Space Industries', type: 'SPACESHIP', mode: 'NAV', health: 1, shield: 1, faces: [1, 1, 1, 1], landed: false, quantum: qt });
    const qSeen = (pred) => waitUntil(async () => { const m = await hostMember(H, qId); return m && pred(m) ? m : null; }, 1600, 40);
    const qEvCount = (id) => sseH.count('squad_event', (d) => d.type === 'member.quantum_interrupt' && d.memberId === id);
    // 1) TRAVELING + etaSeconds=40 + dest=Area18 → IDLE
    await postQ({ ship: qShip({ state: 'QUANTUM_TRAVEL_STATE_TRAVELING', dest: 'Area18', etaSeconds: 40 }) });
    let qM = await qSeen((m) => m.ship && m.ship.quantum && m.ship.quantum.state === 'QUANTUM_TRAVEL_STATE_TRAVELING');
    check(!!qM && qM.ship.quantum.dest === 'Area18' && qM.ship.quantum.etaSeconds === 40 && qM.ship.mode === 'NAV', 'v3 lan: 成员 ship.quantum{state:TRAVELING, dest:Area18, etaSeconds:40} 与 ship.mode=NAV 原样进入房主成员快照');
    await sleep(260);
    eq(qEvCount(qId), 0, 'v3 lan: 跃迁进行中不发 quantum_interrupt');
    await postQ({ ship: qShip({ state: 'QUANTUM_TRAVEL_STATE_IDLE', dest: '', etaSeconds: null }) });
    const qIntEv = await waitUntil(() => sseH.events.find((e) => e.event === 'squad_event' && e.data.type === 'member.quantum_interrupt' && e.data.memberId === qId), 1600, 40);
    check(!!qIntEv, 'v3 lan: TRAVELING(eta=40, Area18) → IDLE 广播 member.quantum_interrupt');
    check(!!qIntEv && qIntEv.data.name === '跃迁队员' && qIntEv.data.state === 'ok' && qIntEv.data.roomId === roomId && typeof qIntEv.data.ts === 'number' && qIntEv.data.v === 1, 'v3 lan: quantum_interrupt 事件字段完整（v/roomId/ts/type/memberId/name/state）');
    qM = await qSeen((m) => m.ship && m.ship.quantum && m.ship.quantum.state === 'QUANTUM_TRAVEL_STATE_IDLE');
    check(!!qM && qM.ship && qM.ship.quantum.dest === '' && qM.ship.quantum.etaSeconds === null, 'v3 lan: 非跃迁帧快照里 ship 仍为对象，quantum={state:IDLE, dest:"", etaSeconds:null}（未清空成 null ship）');
    // 5s 去重：同一成员 5 秒内第二次 TRAVELING → IDLE 只广播 1 次
    await sleep(150);
    await postQ({ ship: qShip({ state: 'QUANTUM_TRAVEL_STATE_TRAVELING', dest: '新巴贝奇', etaSeconds: 60 }) });
    await qSeen((m) => m.ship && m.ship.quantum && m.ship.quantum.state === 'QUANTUM_TRAVEL_STATE_TRAVELING' && m.ship.quantum.dest === '新巴贝奇');
    await sleep(150);
    await postQ({ ship: qShip({ state: 'QUANTUM_TRAVEL_STATE_IDLE', dest: '', etaSeconds: null }) });
    await qSeen((m) => m.ship && m.ship.quantum && m.ship.quantum.state === 'QUANTUM_TRAVEL_STATE_IDLE' && m.ship.quantum.dest === '');
    await sleep(350);
    eq(qEvCount(qId), 1, 'v3 lan: 同一成员 5 秒内第二次中断只广播 1 次（5s 去重）');

    // 2) 正常抵达（TRAVELING → COOLDOWN）不产生；3) 临近到达（etaSeconds<=2.5）结束不产生
    const qId2 = 'm_' + crypto.randomBytes(4).toString('hex');
    const hQ2 = await request(H.port, 'POST', '/api/squad/remote/hello', { body: { v: 1, roomId, code, memberId: qId2, name: '抵达队员', nonce: 'c2b2c3d4e5f60708' } });
    must(hQ2.status === 200 && hQ2.json.ok === true, 'v3 lan: fakeQ2 hello failed ' + hQ2.text);
    let q2Seq = 0;
    const postQ2 = (over) => { q2Seq += 1; return request(H.port, 'POST', '/api/squad/remote/summary', { body: { code, roomId, memberId: qId2, seq: q2Seq, rev: q2Seq, summary: fakeBase(Object.assign({ id: qId2, name: '抵达队员', rev: q2Seq }, over)) } }); };
    const q2Seen = (pred) => waitUntil(async () => { const m = await hostMember(H, qId2); return m && pred(m) ? m : null; }, 1600, 40);
    await postQ2({ ship: qShip({ state: 'QUANTUM_TRAVEL_STATE_TRAVELING', dest: 'Area18', etaSeconds: 40 }) });
    await q2Seen((m) => m.ship && m.ship.quantum && m.ship.quantum.state === 'QUANTUM_TRAVEL_STATE_TRAVELING');
    await sleep(150);
    await postQ2({ ship: qShip({ state: 'QUANTUM_TRAVEL_STATE_COOLDOWN', dest: '', etaSeconds: 0 }) });
    await q2Seen((m) => m.ship && m.ship.quantum && m.ship.quantum.state === 'QUANTUM_TRAVEL_STATE_COOLDOWN');
    await sleep(300);
    eq(qEvCount(qId2), 0, 'v3 lan: TRAVELING → COOLDOWN（正常抵达）不产生 quantum_interrupt');
    await postQ2({ ship: qShip({ state: 'QUANTUM_TRAVEL_STATE_TRAVELING', dest: 'Area18', etaSeconds: 2 }) });
    await q2Seen((m) => m.ship && m.ship.quantum && m.ship.quantum.state === 'QUANTUM_TRAVEL_STATE_TRAVELING' && m.ship.quantum.etaSeconds === 2);
    await sleep(150);
    await postQ2({ ship: qShip({ state: 'QUANTUM_TRAVEL_STATE_IDLE', dest: '', etaSeconds: null }) });
    await q2Seen((m) => m.ship && m.ship.quantum && m.ship.quantum.state === 'QUANTUM_TRAVEL_STATE_IDLE');
    await sleep(300);
    eq(qEvCount(qId2), 0, 'v3 lan: TRAVELING 且 etaSeconds=2（临近到达）后结束不产生 quantum_interrupt');
    // 校准/对齐阶段结束不产生（ALIGNING → IDLE）
    await postQ2({ ship: qShip({ state: 'QUANTUM_TRAVEL_STATE_ALIGNING', dest: 'Area18', etaSeconds: 40 }) });
    await q2Seen((m) => m.ship && m.ship.quantum && m.ship.quantum.state === 'QUANTUM_TRAVEL_STATE_ALIGNING');
    await sleep(150);
    await postQ2({ ship: qShip({ state: 'QUANTUM_TRAVEL_STATE_IDLE', dest: '', etaSeconds: null }) });
    await q2Seen((m) => m.ship && m.ship.quantum && m.ship.quantum.state === 'QUANTUM_TRAVEL_STATE_IDLE');
    await sleep(300);
    eq(qEvCount(qId2), 0, 'v3 lan: ALIGNING → IDLE（对准阶段不算跃迁中）不产生 quantum_interrupt');
    for (const qid of [qId, qId2]) eq((await request(H.port, 'POST', '/api/squad/remote/leave', { body: { roomId, memberId: qid, code } })).status, 200, `v3 lan: ${qid === qId ? 'fakeQ' : 'fakeQ2'} 离开 200`);
    await waitUntil(async () => { const st = await api(H, 'GET', '/api/squad/state'); return st.json.room.members.length === 3; }, 1500, 60);
    eq((await api(H, 'GET', '/api/squad/state')).json.room.members.length, 3, 'v3 lan: 跃迁测试成员离开后恢复 3 人');

    // ---- v3：取消小队人数上限（maxMembers=0，第 9..12 名成员可正常加入并进入 RoomSnapshot） ----
    const cfgMax = await api(H, 'POST', '/api/squad/config', { maxMembers: 8 });
    eq(cfgMax.json.ok, true, 'v3 lan: /api/squad/config {maxMembers:8} 正常返回（入参忽略）');
    eq((await api(H, 'GET', '/api/squad/state')).json.room.maxMembers, 0, 'v3 lan: config 传 maxMembers=8 后 RoomSnapshot.maxMembers 仍为 0（无上限）');
    const manyIds = [];
    let helloAllOk = true, anyFull = false, hello12 = null, hello12Id = '';
    for (let i = 0; i < 9; i++) {
      const mid = 'm_' + crypto.randomBytes(4).toString('hex');
      manyIds.push(mid);
      const hr = await request(H.port, 'POST', '/api/squad/remote/hello', { body: { v: 1, roomId, code, memberId: mid, name: `批量队员${i + 4}`, nonce: 'd1b2c3d4e5f6070' + i } });
      if (!(hr.status === 200 && hr.json && hr.json.ok === true)) helloAllOk = false;
      if (hr.status === 409 || (hr.json && hr.json.error === 'room_full')) anyFull = true;
      if (i === 8) { hello12 = hr; hello12Id = mid; }
    }
    check(helloAllOk, 'v3 lan: 连续 9 名新成员 remote/hello 全部 200 ok（第 4..12 名成员）');
    check(!anyFull, 'v3 lan: 超过 8 人后不再出现 room_full(409)');
    const room12 = await waitUntil(async () => {
      const st = await api(H, 'GET', '/api/squad/state');
      const rm = st.json.room;
      if (!rm || rm.members.length !== 12) return null;
      return manyIds.every((id) => rm.members.some((m) => m.id === id && m.online)) ? rm : null;
    }, 4000, 100);
    check(!!room12, 'v3 lan: 第 9 / 10 / 11 / 12 名成员正常加入并全部出现在房主 RoomSnapshot（共 12 人）');
    eq(room12 && room12.maxMembers, 0, 'v3 lan: 12 人 RoomSnapshot.maxMembers=0（无上限）');
    check(!!hello12 && hello12.status === 200 && hello12.json.room && hello12.json.room.members.length === 12 && hello12.json.maxMembers === 0 && hello12.json.room.members.some((m) => m.id === hello12Id), 'v3 lan: 第 12 名成员 hello 返回 200、room.members=12、maxMembers=0 且本人已在快照中');
    check(!!room12 && room12.members.filter((m) => m.role === 'member').length === 11 && room12.members[0].role === 'host', 'v3 lan: 12 人快照 = 1 房主 + 11 成员，房主排首位');
    const m1Sees12 = await waitUntil(async () => { const st = await api(M1, 'GET', '/api/squad/state'); return st.json.room && st.json.room.maxMembers === 0 && st.json.room.members.length === 12 ? st.json.room : null; }, 3000, 100);
    check(!!m1Sees12, 'v3 lan: 12 人 RoomSnapshot 正常经 LAN SSE 扇出到真实成员（m1 收到 12 人快照）');
    for (const mid of manyIds) await request(H.port, 'POST', '/api/squad/remote/leave', { body: { roomId, memberId: mid, code } });
    await waitUntil(async () => { const st = await api(H, 'GET', '/api/squad/state'); return st.json.room.members.length === 3; }, 2500, 80);
    eq((await api(H, 'GET', '/api/squad/state')).json.room.members.length, 3, 'v3 lan: 批量成员离开后恢复 3 人');

    // ---- 4s stale / 12s offline / 回来 online ----
    const tKill = Date.now();
    await stopBridge(M2);
    const staleOk = await waitUntil(async () => { const m = await hostMember(H, m2Id); return m && m.stale === true && m.online === true ? m : null; }, 6500, 100);
    const staleTook = Date.now() - tKill;
    check(!!staleOk, `offline: m2 断开后 4s 标 stale、仍 online（实测 ${staleTook}ms）`);
    const offlineOk = await waitUntil(async () => { const m = await hostMember(H, m2Id); return m && m.online === false && m.state === 'offline' ? m : null; }, 10000, 150);
    const offTook = Date.now() - tKill;
    check(!!offlineOk, `offline: m2 断开 12s 后标 offline（实测 ${offTook}ms）`);
    check(sseH.count('squad_event', (d) => d.type === 'member.offline' && d.memberId === m2Id) >= 1, 'offline: 广播 member.offline（toast 用）');

    // 重启 m2（同一 state 目录 → 同一 memberId），再次加入 → online
    M2 = spawnBridge('lan-m2b', { port: P.m2, udpPort: 0, stateDir: M2.dir });
    await waitUp(M2);
    const j2b = await api(M2, 'POST', '/api/squad/join', { host: `127.0.0.1:${P.host}`, code });
    must(j2b.status === 200 && j2b.json.ok === true, 'm2 rejoin failed: ' + j2b.text);
    eq(j2b.json.selfId, m2Id, 'reconnect: 同一身份文件 → memberId 保持不变');
    const onlineAgain = await waitUntil(async () => { const m = await hostMember(H, m2Id); return m && m.online === true && m.ship ? m : null; }, 3000, 80);
    check(!!onlineAgain, 'online: 成员回来后重新 online 并有摘要');
    check(sseH.count('squad_event', (d) => d.type === 'member.online' && d.memberId === m2Id) >= 1, 'online: 广播 member.online');

    // ---- 踢人 ----
    const sseM1Ev = sseM1.events;
    const kick = await api(H, 'POST', '/api/squad/kick', { memberId: m2Id });
    check(kick.status === 200 && kick.json.ok === true && kick.json.room.members.length === 2, 'kick: 房主踢出 m2，房间剩 2 人');
    const m2Kicked = await waitUntil(async () => { const st = await api(M2, 'GET', '/api/squad/state'); return st.json.role === null && st.json.room === null && st.json.error === 'kicked' ? st.json : null; }, 3000, 80);
    check(!!m2Kicked, 'kick: 被踢成员本机退出房间并带 error=kicked');
    check(!!m2Kicked && m2Kicked.hint.includes('移出'), 'kick: hint 为可读中文提示');
    await waitUntil(() => sseM1Ev.some((e) => e.event === 'squad_event' && e.data.type === 'member.kicked' && e.data.memberId === m2Id), 1500, 50);
    check(sseM1Ev.some((e) => e.event === 'squad_event' && e.data.type === 'member.kicked' && e.data.memberId === m2Id), 'kick: 事件 member.kicked 广播给其余成员');
    check(sseH.count('squad', (d) => d.members.length === 2) >= 1, 'kick: 主 /events 收到更新后的 squad（2 人）');

    // ---- rotate：旧码立即失效，旧成员保留 ----
    const rot = await api(H, 'POST', '/api/squad/rotate', {});
    must(rot.status === 200, 'rotate failed');
    const newCode = rot.json.code;
    check(/^\d{6}$/.test(newCode) && newCode !== code, 'rotate: 小队码已更换');
    check(rot.json.invite !== cst.invite, 'rotate: 邀请码已重新生成');
    const oldFail = await request(H.port, 'POST', '/api/squad/remote/hello', { body: { v: 1, roomId, code, memberId: 'm_' + crypto.randomBytes(4).toString('hex'), name: '旧码用户' } });
    eq(oldFail.status, 403, 'rotate: 旧小队码 hello → 403');
    // m2 用旧码/新码都进不来（已踢出成员不保留旧码）… 旧成员 m1 仍可上报
    const cfgOff = await api(M1, 'POST', '/api/squad/config', { shareLocation: true });
    check(cfgOff.json.ok === true, 'rotate 后旧成员 m1 仍在本机房间');
    const locAgain = await waitUntil(async () => { const m = await hostMember(H, m1Id); return m && m.location ? m : null; }, 2000, 80);
    check(!!locAgain, 'rotate: 旧成员 m1 继续用旧码上报成功（按 memberId 保留）');
    const newMemberId = 'm_' + crypto.randomBytes(4).toString('hex');
    const newHello = await request(H.port, 'POST', '/api/squad/remote/hello', { body: { v: 1, roomId, code: newCode, memberId: newMemberId, name: '新码用户' } });
    eq(newHello.status, 200, 'rotate: 新小队码 hello → 200');
    const newLeave = await request(H.port, 'POST', '/api/squad/remote/leave', { body: { roomId, memberId: newMemberId, code: newCode } });
    eq(newLeave.status, 200, 'rotate: 新码用户可正常离开');
    await waitUntil(async () => { const st = await api(H, 'GET', '/api/squad/state'); return st.json.room.members.length === 2; }, 1500, 60);

    // ---- 成员离开 ----
    const lv = await api(M1, 'POST', '/api/squad/leave', {});
    check(lv.status === 200 && lv.json.role === null && lv.json.room === null, 'leave: m1 本机退出');
    const leftOk = await waitUntil(async () => { const st = await api(H, 'GET', '/api/squad/state'); return st.json.room.members.length === 1 ? st.json : null; }, 3000, 80);
    check(!!leftOk, 'leave: 房主房间移除 m1（剩余 1 人：房主）');
    check(sseM1Ev.some((e) => e.event === 'squad' && e.data.active === false), 'leave: 成员主 /events 收到 squad active:false 关闭提示');

    // ---- 房主解散 ----
    const hl = await api(H, 'POST', '/api/squad/leave', {});
    check(hl.status === 200 && hl.json.role === null && hl.json.room === null, 'disband: 房主解散本机房间清空');
    await waitUntil(() => sseH.events.some((e) => e.event === 'squad_event' && e.data.type === 'room.disbanded'), 1000, 40);
    check(sseH.count('squad_event', (d) => d.type === 'room.disbanded') >= 1, 'disband: 广播 room.disbanded 事件');
    check(sseH.count('squad', (d) => d.active === false) >= 1, 'disband: 广播 squad active:false');

    sseH.close(); sseM1.close();
  } finally {
    await stopBridge(H); await stopBridge(M1); await stopBridge(M2);
  }
}

// ===========================================================================
// 2.5) --radio：v2 对讲机（API / 校验 / 持久化 / 回环音频 LAN 转发 / 互斥 / 主 SSE）
// ===========================================================================
async function testRadio() {
  section('radio');
  const loop = { SB_SQUAD_RADIO_LOOPBACK: '1' };
  let H = spawnBridge('radio-host', { port: P.radioHost, udpPort: P.radioHostUdp, env: loop });
  const M1 = spawnBridge('radio-m1', { port: P.radioM1, udpPort: 0, env: loop });
  const M2 = spawnBridge('radio-m2', { port: P.radioM2, udpPort: 0, env: loop });
  const rawPcm = Buffer.alloc(320, 7).toString('base64');
  try {
    await waitUp(H); await waitUp(M1); await waitUp(M2);

    // ---- 默认状态（未入房）----
    let st = await api(H, 'GET', '/api/squad/state');
    let rd = st.json.radio;
    check(!!rd && typeof rd === 'object', 'radio: GET /api/squad/state 含 radio 对象');
    eq(rd.mode, 'off', 'radio: 默认 mode=off');
    eq(rd.micOn, true, 'radio: 默认 micOn=true');
    eq(rd.speakerOn, true, 'radio: 默认 speakerOn=true');
    eq(rd.micVolume, 100, 'radio: 默认 micVolume=100');
    eq(rd.speakerVolume, 100, 'radio: 默认 speakerVolume=100');
    eq(rd.active, false, 'radio: 未入房 active=false');
    eq(rd.transmitting, false, 'radio: 未入房 transmitting=false');
    check(typeof rd.available === 'boolean' && typeof rd.message === 'string', 'radio: available 为布尔、message 为字符串');

    // 首次 GET 会异步探测音频引擎（回环模式），随后 available=true
    const availOk = await waitUntil(async () => {
      const s = await api(H, 'GET', '/api/squad/state');
      return s.json.radio && s.json.radio.available === true ? s.json.radio : null;
    }, 12000, 120);
    check(!!availOk && availOk.captureOk === true && availOk.playbackOk === true && availOk.message === '', 'radio: 回环音频引擎就绪 available=true captureOk/playbackOk=true message=""');

    // ---- 参数校验：bad_request 且状态不变 ----
    const badBodies = [
      [{ mode: 'talk' }, 'mode 非法'],
      [{ micOn: 'yes' }, 'micOn 非布尔'],
      [{ speakerOn: 1 }, 'speakerOn 非布尔'],
      [{ micVolume: 201 }, 'micVolume > 200'],
      [{ micVolume: -1 }, 'micVolume < 0'],
      [{ speakerVolume: 'x' }, 'speakerVolume 非数字'],
      [{ micVolume: null }, 'micVolume null'],
      [{ ptt: 'down' }, 'ptt 非布尔'],
    ];
    for (const [body, label] of badBodies) {
      const rr = await api(H, 'POST', '/api/squad/radio', body);
      check(rr.status === 200 && rr.json && rr.json.ok === false && rr.json.error === 'bad_request' && rr.json.radio && rr.json.radio.mode === 'off', `radio: 非法参数（${label}）→ ok:false error=bad_request，状态不变`);
    }
    let r = await api(H, 'POST', '/api/squad/radio', null, { raw: '{oops' });
    eq(r.status, 400, 'radio: /api/squad/radio 非法 JSON → 400');
    r = await api(H, 'POST', '/api/squad/radio', null, { raw: '[1,2]' });
    eq(r.status, 400, 'radio: /api/squad/radio 数组 JSON → 400');
    eq((await api(H, 'GET', '/api/squad/state')).json.radio.mode, 'off', 'radio: 坏请求后配置保持默认');

    // ---- 局部更新 + 持久化（重启同 state 目录）----
    let rset = await api(H, 'POST', '/api/squad/radio', { mode: 'vox', micOn: true, speakerOn: false, micVolume: 150, speakerVolume: 80 });
    check(rset.status === 200 && rset.json.ok === true, 'radio: POST /api/squad/radio 局部更新 ok');
    eq(rset.json.radio.mode, 'vox', 'radio: POST 后返回 radio.mode=vox');
    eq(rset.json.radio.speakerOn, false, 'radio: POST 后返回 radio.speakerOn=false');
    eq(rset.json.radio.micVolume, 150, 'radio: POST 后返回 radio.micVolume=150');
    eq(rset.json.radio.speakerVolume, 80, 'radio: POST 后返回 radio.speakerVolume=80');
    eq(rset.json.radio.active, false, 'radio: 未入房时 mode=vox 仍 active=false');
    eq(rset.json.radio.transmitting, false, 'radio: 未入房时 vox&micOn 仍 transmitting=false（不采集）');
    const cfgFile = path.join(H.dir, '.squad-radio.json');
    check(fs.existsSync(cfgFile), 'radio: 配置落盘为 state 目录下 .squad-radio.json');
    const hDir = H.dir;
    await stopBridge(H);
    H = spawnBridge('radio-host2', { port: P.radioHost, udpPort: P.radioHostUdp, stateDir: hDir, env: loop });
    await waitUp(H);
    const persisted = (await api(H, 'GET', '/api/squad/state')).json.radio;
    check(persisted.mode === 'vox' && persisted.micOn === true && persisted.speakerOn === false && persisted.micVolume === 150 && persisted.speakerVolume === 80, 'radio: 重启后配置持久化保留（mode/micOn/speakerOn/音量）');
    const resetH = await api(H, 'POST', '/api/squad/radio', { mode: 'off', micOn: true, speakerOn: true, micVolume: 100, speakerVolume: 100 });
    check(resetH.json.ok === true && resetH.json.radio.mode === 'off' && resetH.json.radio.micVolume === 100, 'radio: 复位默认配置');

    // ---- 入房：M1 只发（vox+micOn），M2 只收（vox+micOn:false+speakerOn）----
    const created = await api(H, 'POST', '/api/squad/create', { roomName: '对讲机自测' });
    must(created.status === 200 && created.json.ok === true, 'radio: host create failed ' + created.text);
    const cst = created.json;
    const roomId = cst.room.roomId;
    const code = cst.code;
    eq(created.json.radio.active, false, 'radio: 房主创建后 mode=off → active=false');

    const m1cfg = await api(M1, 'POST', '/api/squad/radio', { mode: 'vox', micOn: true, speakerOn: true, micVolume: 100, speakerVolume: 100 });
    check(m1cfg.json.ok === true && m1cfg.json.radio.mode === 'vox' && m1cfg.json.radio.speakerOn === true, 'radio: M1 设为 vox 只发（speakerOn 保持 true 便于检测自回环）');
    const m2cfg = await api(M2, 'POST', '/api/squad/radio', { mode: 'vox', micOn: false, speakerOn: true, micVolume: 100, speakerVolume: 100 });
    check(m2cfg.json.ok === true && m2cfg.json.radio.mode === 'vox' && m2cfg.json.radio.micOn === false, 'radio: M2 设为 vox + micOn=false（只收不发）');
    eq(m2cfg.json.radio.transmitting, false, 'radio: M2 micOn=false 未入房 transmitting=false');

    const j1 = await api(M1, 'POST', '/api/squad/join', { host: `127.0.0.1:${P.radioHost}`, code, alias: '话务员' });
    must(j1.status === 200 && j1.json.ok === true, 'radio: m1 join failed ' + j1.text);
    const m1Id = j1.json.selfId;
    check(!!j1.json.radio && j1.json.radio.active === true && j1.json.radio.transmitting === true, 'radio: M1 入房后 vox&micOn → active=true transmitting=true');
    const j2 = await api(M2, 'POST', '/api/squad/join', { host: `127.0.0.1:${P.radioHost}`, code, alias: '收听员' });
    must(j2.status === 200 && j2.json.ok === true, 'radio: m2 join failed ' + j2.text);
    const m2Id = j2.json.selfId;
    check(j2.json.radio.active === true && j2.json.radio.transmitting === false, 'radio: M2 入房后 active=true（mode!=off）但 micOn=false → transmitting=false');

    // 对端可见 micOn/speakerOn（≤1s）
    const tFlag = Date.now();
    const seenFlags = await waitUntil(async () => {
      const a = await hostMember(H, m1Id);
      const b = await hostMember(H, m2Id);
      return a && b && a.micOn === true && a.speakerOn === true && b.micOn === false && b.speakerOn === true ? { a, b } : null;
    }, 1500, 40);
    check(!!seenFlags && Date.now() - tFlag <= 1200, `radio: 对端成员快照 ≤1s 可见 micOn/speakerOn（实测 ${Date.now() - tFlag}ms）`);
    const seenAtM2 = await waitUntil(async () => {
      const s = await api(M2, 'GET', '/api/squad/state');
      const a = s.json.room && s.json.room.members.find((m) => m.id === m1Id);
      const me = s.json.room && s.json.room.members.find((m) => m.id === m2Id);
      return a && me && a.micOn === true && me.micOn === false && me.speakerOn === true ? a : null;
    }, 1500, 60);
    check(!!seenAtM2, 'radio: 成员端收到的房间快照也带 micOn/speakerOn（M2 看到 M1 micOn=true）');

    // ---- LAN 音频链路：M1 → 房主 → M2（SSE event: audio）+ 监听端 ----
    const m2rx = await waitUntil(async () => {
      const s = await api(M2, 'GET', '/api/squad/state');
      return s.json.radio && s.json.radio.rxFrames > 0 ? s.json.radio : null;
    }, 5000, 80);
    check(!!m2rx && m2rx.rxFirstHex.startsWith('53425244'), 'radio(LAN): M2 经房主转发收到并播放 M1 音频（rxFrames>0，帧头 SBRD）');
    check(!!m2rx && m2rx.rxFrames % 1 === 0 && m2rx.rxBytes >= m2rx.rxFrames * 320 - 640, 'radio(LAN): M2 收到帧为 320B/20ms PCM');
    const m1tx = (await api(M1, 'GET', '/api/squad/state')).json.radio;
    check(m1tx.txFrames > 0 && m1tx.txFirstHex === LOOPBACK_FRAME1_HEX, 'radio: M1 回环采集首帧 = SBRD+seq1（320B）');
    eq(m1tx.txBytes, m1tx.txFrames * 320, 'radio: 每帧 320 字节（20ms · 8kHz · s16le · mono）');
    eq(m1tx.rxFrames, 0, 'radio: 房主不回发音频给发送者（M1 自身 rxFrames=0）');

    // 独立监听端（fake 成员，remote SSE）：观察 event: audio 的字段与大小
    const obsId = 'm_' + crypto.randomBytes(4).toString('hex');
    const obsHello = await request(H.port, 'POST', '/api/squad/remote/hello', { body: { v: 1, roomId, code, memberId: obsId, name: '监听端', nonce: 'c1c2c3d4e5f60708' } });
    must(obsHello.status === 200 && obsHello.json.ok === true, 'radio: observer hello failed ' + obsHello.text);
    const obsSse = await openSse(H.port, `/api/squad/remote/events?roomId=${encodeURIComponent(roomId)}&memberId=${encodeURIComponent(obsId)}&code=${encodeURIComponent(code)}`, {});
    await waitUntil(() => obsSse.events.some((e) => e.event === 'room'), 1500, 40);
    const audioEv = await waitUntil(() => obsSse.events.find((e) => e.event === 'audio' && e.data && e.data.from === m1Id), 3000, 60);
    check(!!audioEv, 'radio(LAN): remote SSE 收到 event: audio（房主把 M1 音频转发给其余在线成员）');
    if (audioEv) {
      const d = audioEv.data;
      let pcmLen = -1;
      try { pcmLen = Buffer.from(String(d.pcm), 'base64').length; } catch (_) {}
      check(d.v === 1 && d.roomId === roomId && d.from === m1Id && Number.isInteger(d.seq) && typeof d.ts === 'number' && pcmLen === 320, 'radio(LAN): event: audio 字段 {v,roomId,from,seq,ts,pcm} 且 PCM=320B');
      const evBytes = Buffer.byteLength(JSON.stringify(d));
      check(evBytes <= 1200, `radio(LAN): 单帧音频 JSON ≤ 1200 字节（实测 ${evBytes}B）`);
    }

    // ---- speakerOn 门控（对端 ≤1s 可见 + 停止播放/恢复播放）----
    const tSpk = Date.now();
    await api(M2, 'POST', '/api/squad/radio', { speakerOn: false });
    const spkSeen = await waitUntil(async () => { const m = await hostMember(H, m2Id); return m && m.speakerOn === false ? m : null; }, 1400, 40);
    check(!!spkSeen && Date.now() - tSpk <= 1200, `radio: speakerOn=false 变更后 ≤1s 对端可见（实测 ${Date.now() - tSpk}ms）`);
    await sleep(280);
    const rxA = (await api(M2, 'GET', '/api/squad/state')).json.radio.rxFrames;
    await sleep(520);
    const rxB = (await api(M2, 'GET', '/api/squad/state')).json.radio.rxFrames;
    eq(rxB, rxA, 'radio: speakerOn=false 时不再播放（rxFrames 不增长）');
    await api(M2, 'POST', '/api/squad/radio', { speakerOn: true });
    const rxResume = await waitUntil(async () => {
      const rr2 = (await api(M2, 'GET', '/api/squad/state')).json.radio;
      return rr2 && rr2.rxFrames > rxB ? rr2 : null;
    }, 2500, 60);
    check(!!rxResume, 'radio: speakerOn 恢复 true 后重新播放（rxFrames 继续增长）');

    // ---- micOn 静音源（停止采集 / 恢复采集）+ 音量上限 ----
    const mV = await api(M1, 'POST', '/api/squad/radio', { micVolume: 200 });
    check(mV.json.ok === true && mV.json.radio.micVolume === 200, 'radio: micVolume=200（上限）接受');
    await api(M1, 'POST', '/api/squad/radio', { micVolume: 100 });
    await api(M1, 'POST', '/api/squad/radio', { micOn: false });
    await sleep(280);
    const tx1 = (await api(M1, 'GET', '/api/squad/state')).json.radio;
    check(tx1.transmitting === false && tx1.micOn === false, 'radio: micOn=false → transmitting=false');
    const txA = tx1.txFrames;
    await sleep(520);
    const txB = (await api(M1, 'GET', '/api/squad/state')).json.radio.txFrames;
    eq(txB, txA, 'radio: micOn=false 停止采集（txFrames 不增长）');
    await api(M1, 'POST', '/api/squad/radio', { micOn: true });
    const txResume = await waitUntil(async () => {
      const rr2 = (await api(M1, 'GET', '/api/squad/state')).json.radio;
      return rr2.transmitting === true && rr2.txFrames > txB ? rr2 : null;
    }, 2500, 60);
    check(!!txResume, 'radio: micOn=true 恢复采集（txFrames 继续增长）');

    // ---- ptt 模式：按住才发，松开即停 ----
    const pttOff = await api(M1, 'POST', '/api/squad/radio', { mode: 'ptt' });
    check(pttOff.json.ok === true && pttOff.json.radio.mode === 'ptt' && pttOff.json.radio.transmitting === false, 'radio: mode=ptt 未按住 → transmitting=false');
    await sleep(300);
    const ptxA = (await api(M1, 'GET', '/api/squad/state')).json.radio.txFrames;
    await sleep(420);
    eq((await api(M1, 'GET', '/api/squad/state')).json.radio.txFrames, ptxA, 'radio: ptt 未按住不采集');
    const pttOn = await api(M1, 'POST', '/api/squad/radio', { ptt: true });
    check(pttOn.json.ok === true && pttOn.json.radio.transmitting === true, 'radio: ptt=true 按住 → transmitting=true');
    const pttSent = await waitUntil(async () => (await api(M1, 'GET', '/api/squad/state')).json.radio.txFrames > ptxA, 2000, 60);
    check(!!pttSent, 'radio: ptt 按住期间采集发送');
    const pttUp = await api(M1, 'POST', '/api/squad/radio', { ptt: false });
    check(pttUp.json.ok === true && pttUp.json.radio.transmitting === false, 'radio: ptt=false 松开 → transmitting=false');
    await sleep(240);
    const ptxB = (await api(M1, 'GET', '/api/squad/state')).json.radio.txFrames;
    await sleep(420);
    eq((await api(M1, 'GET', '/api/squad/state')).json.radio.txFrames, ptxB, 'radio: ptt 松开后停止采集');
    const voxBack = await api(M1, 'POST', '/api/squad/radio', { mode: 'vox', ptt: true });
    check(voxBack.json.ok === true && voxBack.json.radio.mode === 'vox' && voxBack.json.radio.transmitting === true, 'radio: vox 模式忽略 ptt 标志，按 vox&micOn 发送');

    // ---- /api/voice/ptt 长按期间挂起对讲机采集，release 后恢复 ----
    const txa = (await api(M1, 'GET', '/api/squad/state')).json.radio.txFrames;
    const press = await api(M1, 'POST', '/api/voice/ptt', { action: 'press' });
    check(press.status === 200 && press.json && typeof press.json.status === 'string' && typeof press.json.ok === 'boolean', `radio: /api/voice/ptt press 返回规范结构（status=${press.json && press.json.status}）`);
    if (press.json && press.json.status === 'listening') {
      await sleep(100);
      const during = (await api(M1, 'GET', '/api/squad/state')).json.radio;
      check(during.transmitting === false && during.suspended === true, 'radio: 语音识别按住期间对讲机采集挂起（transmitting=false, suspended=true）');
      const da = during.txFrames;
      await sleep(460);
      const db = (await api(M1, 'GET', '/api/squad/state')).json.radio.txFrames;
      eq(db, da, 'radio: 挂起期间不采集音频（txFrames 不增长）');
      const rel = await api(M1, 'POST', '/api/voice/ptt', { action: 'release' }, { timeout: 60000 });
      check(rel.status === 200 && rel.json && typeof rel.json.status === 'string', 'radio: /api/voice/ptt release 返回规范结构');
      const resumed = await waitUntil(async () => {
        const rr2 = (await api(M1, 'GET', '/api/squad/state')).json.radio;
        return rr2.transmitting === true && rr2.suspended === false && rr2.txFrames > db ? rr2 : null;
      }, 3000, 80);
      check(!!resumed, 'radio: 语音识别松开后对讲机采集自动恢复');
    } else {
      const during = (await api(M1, 'GET', '/api/squad/state')).json.radio;
      check(during.suspended === false && during.transmitting === true, 'radio: 本机无麦克风 → press 立即返回 available=false 且不残留挂起（自动恢复）');
      check(/麦克风|语音|不可用/.test(String(press.json && press.json.message || '')), 'radio: 无麦克风时 press 返回可读中文 message');
    }

    // ---- 主 /events 的 20Hz frame / squad 不受音频转发影响 ----
    const sseH = await openSse(H.port, '/events', { 'x-mfd-token': H.token });
    await waitUntil(() => sseH.events.some((e) => e.event === 'frame'), 3000, 50);
    const f0 = sseH.events.filter((e) => e.event === 'frame').length;
    await sleep(700);
    const f1 = sseH.events.filter((e) => e.event === 'frame').length;
    check(f1 - f0 >= 5, `radio: 音频转发（50 帧/秒）不拖慢主 /events frame（700ms 内 ${f1 - f0} 帧）`);
    check(sseH.events.some((e) => e.event === 'squad' && e.data.roomId === roomId), 'radio: 音频转发期间主 /events 仍正常收到 event: squad');
    sseH.close();

    // ---- /api/squad/remote/audio 鉴权 / 校验（本房主独立限流计数）----
    r = await request(H.port, 'POST', '/api/squad/remote/audio', { body: { code: '000000', roomId, memberId: m1Id, seq: 1, pcm: rawPcm } });
    eq(r.status, 403, 'radio: remote/audio 错码 → 403');
    r = await request(H.port, 'POST', '/api/squad/remote/audio', { body: { code, roomId, memberId: m1Id, seq: 1, pcm: 'not-base64!!' } });
    check(r.status === 400 && r.json && r.json.error === 'bad_audio', 'radio: remote/audio 非法 PCM → 400 bad_audio');
    r = await request(H.port, 'POST', '/api/squad/remote/audio', { body: { code, roomId, memberId: m1Id, seq: 1, pcm: rawPcm.slice(0, 300) } });
    check(r.status === 400 && r.json && r.json.error === 'bad_audio', 'radio: remote/audio PCM 长度非 20ms（截断）→ 400 bad_audio');
    r = await request(H.port, 'POST', '/api/squad/remote/audio', { body: { code, roomId, memberId: m1Id, seq: 1, pcm: 'A'.repeat(5000) } });
    eq(r.status, 413, 'radio: remote/audio 请求体超限（>4KB）→ 413');
    r = await request(H.port, 'POST', '/api/squad/remote/audio', { body: { code, roomId, memberId: 'm_' + crypto.randomBytes(4).toString('hex'), seq: 1, pcm: rawPcm } });
    eq(r.status, 403, 'radio: remote/audio 非小队成员 → 403');
    r = await request(H.port, 'POST', '/api/squad/remote/audio', { body: { code, roomId, memberId: m1Id, seq: 1, pcm: rawPcm } });
    eq(r.status, 200, 'radio: remote/audio 合法成员 → 200（房主播放并转发给其余成员）');
    const obsGotRaw = await waitUntil(() => obsSse.events.find((e) => e.event === 'audio' && e.data && e.data.from === m1Id && typeof e.data.pcm === 'string' && Buffer.from(e.data.pcm, 'base64').equals(Buffer.alloc(320, 7))), 2500, 50);
    check(!!obsGotRaw, 'radio(LAN): 房主把 remote/audio 收到的帧原样广播给其余成员（监听端收到同一 320B PCM）');

    // ---- 离房后对讲机自动停采 ----
    await api(M1, 'POST', '/api/squad/leave', {});
    const afterLeave = (await api(M1, 'GET', '/api/squad/state')).json.radio;
    check(afterLeave.active === false && afterLeave.transmitting === false, 'radio: 离开房间后 active=false transmitting=false（自动停采）');
    await sleep(360);
    const lvA = (await api(M1, 'GET', '/api/squad/state')).json.radio.txFrames;
    await sleep(420);
    eq((await api(M1, 'GET', '/api/squad/state')).json.radio.txFrames, lvA, 'radio: 离房后不再采集（txFrames 不增长）');
    obsSse.close();
    await api(H, 'POST', '/api/squad/leave', {});
  } finally {
    await stopBridge(H); await stopBridge(M1); await stopBridge(M2);
  }
}

// ===========================================================================
// 3) --p2p：邀请码 UDP P2P（真实桥接 + 原始 UDP 客户端）
// ===========================================================================
async function testP2p() {
  section('p2p');
  const H = spawnBridge('p2p-host', { port: P.p2pHost, udpPort: P.p2pHostUdp, env: { SB_SQUAD_TRACE: '1', SB_SQUAD_RADIO_LOOPBACK: '1' } });
  const M = spawnBridge('p2p-m', { port: P.p2pM, udpPort: 0, env: { SB_SQUAD_TRACE: '1', SB_SQUAD_RADIO_LOOPBACK: '1' } });
  const raws = [];
  let rawT = null;
  try {
    await waitUp(H); await waitUp(M);
    const created = await api(H, 'POST', '/api/squad/create', { roomName: 'P2P 自测' });
    must(created.status === 200 && created.json.ok === true, 'p2p host create failed');
    const cst = created.json;
    const roomId = cst.room.roomId;
    const code = cst.code;
    const inv = C.decodeInvite(cst.invite);
    must(!!inv, 'invite decode failed');
    check(inv.r === roomId && inv.c === code && inv.id === cst.room.hostId, 'p2p: 邀请码包含 roomId / code / hostId');
    const hostUdpPort = cst.udpPort;
    check(hostUdpPort === P.p2pHostUdp && inv.ep.length >= 1, `p2p: 邀请码 ep 含 LAN 端点（${inv.ep.join(', ')}）`);

    // ---- 真实桥接成员通过邀请码加入（UDP P2P） ----
    const j = await api(M, 'POST', '/api/squad/join', { inviteCode: cst.invite });
    must(j.status === 200 && j.json.ok === true, 'p2p join failed: ' + j.text);
    check(j.json.role === 'member' && j.json.transport === 'p2p', `p2p: 邀请码加入成功，transport=p2p（实际 ${j.json.transport}）`);
    eq(j.json.room.roomId, roomId, 'p2p: 成员拿到同一房间');
    const mBridgeId = j.json.selfId;
    const twoReady = await waitUntil(async () => {
      const st = await api(H, 'GET', '/api/squad/state');
      const rm = st.json.room;
      if (!rm || rm.members.length !== 2) return null;
      const mm = rm.members.find((x) => x.id === mBridgeId);
      return mm && mm.online && mm.transport === 'p2p' && mm.ship && mm.ship.name === 'F8C 闪电' ? rm : null;
    }, 4000, 100);
    check(!!twoReady, 'p2p: 房主侧看到成员 online、transport=p2p、摘要完整（F8C 闪电）');
    // 成员本地收到的 room
    const mState = await api(M, 'GET', '/api/squad/state');
    check(mState.json.room && mState.json.room.members.length === 2 && mState.json.room.selfId === mBridgeId, 'p2p: 成员本地状态含 selfId 与 2 名成员');

    const sseH = await openSse(H.port, '/events', { 'x-mfd-token': H.token });
    await waitUntil(() => sseH.events.some((e) => e.event === 'frame'), 3000, 50);

    // ---- 抓包/日志核对：UDP 线数据不含明文玩家名 / 船名 ----
    await sleep(600);
    const hTrace = traceLines(H);
    const mTrace = traceLines(M);
    const hUdpTx = hTrace.filter((l) => l.startsWith('[squad-udp] TX {'));
    check(hUdpTx.some((l) => l.includes('"t":"a"')) && hUdpTx.some((l) => l.includes('"t":"d"')), 'p2p: 日志可见 PUNCH_ACK 与加密数据报收发（抓包点有效）');
    // 密文 ct 字段本身就是随机 base64url，可能偶然出现短 ASCII 串（如 "F8C"）；检查时剔除 ct 值，只对明文字段做泄漏断言
    const stripCt = (l) => l.replace(/"ct":"[A-Za-z0-9_-]*"/g, '"ct":""');
    const leak = (lines) => lines.filter((l) => /Fuyoo|闪电|"summary"|"hello"|"health"|"ship"|"vitals"|F8C|极光/.test(stripCt(l)));
    const hLeak = leak(hTrace);
    check(hLeak.length === 0, 'p2p: 房主侧 UDP 收发数据报/日志不含明文玩家名、船名或业务字段', 'matched: ' + hLeak.slice(0, 2).map((l) => l.slice(0, 240)).join(' || '));
    const mLeak = leak(mTrace);
    check(mLeak.length === 0, 'p2p: 成员侧 UDP 收发数据报/日志不含明文玩家名、船名或业务字段', 'matched: ' + mLeak.slice(0, 2).map((l) => l.slice(0, 240)).join(' || '));
    const plainLeak = hUdpTx.filter((l) => l.includes('Fuyoo') || l.includes('闪电'));
    eq(plainLeak.length, 0, 'p2p: 握手后的数据报全部为 Base64 密文');

    // ---- 原始 UDP 客户端：篡改 / 重放 / 8 人分片 / 12s 离线 ----
    const hostEp = { hostHost: '127.0.0.1', hostPort: hostUdpPort };
    const baseCfg = { roomId, code, hostId: cst.room.hostId, hostPubB64: inv.pk, ...hostEp };

    // 篡改 1 bit：hello 被丢弃，成员不会被加入房间
    const tamperId = 'm_' + crypto.randomBytes(4).toString('hex');
    rawT = new RawUdpClient({ ...baseCfg, memberId: tamperId, name: '篡改测试' });
    await rawT.connect();
    check(!!rawT.key, 'p2p: 原始客户端 PUNCH/PUNCH_ACK 握手成功并派生出会话密钥');
    rawT.sendPlain({ m: 'hello', memberId: tamperId, name: '篡改测试' }, true);
    await sleep(600);
    const afterTamper = await hostMember(H, tamperId);
    check(afterTamper === null, 'p2p: 密文翻转 1 bit 的 hello 被丢弃（成员未被加入房间）');
    rawT.hello();
    const tamperJoined = await waitUntil(async () => { const m = await hostMember(H, tamperId); return m && m.online ? m : null; }, 2500, 80);
    check(!!tamperJoined, 'p2p: 同一客户端随后发送合法 hello → 正常加入（认证通过的连接不受影响）');
    const rT = await waitUntil(() => rawT.lastRoom && rawT.lastRoom.members.length >= 3, 2000, 60);
    check(!!rT, 'p2p: 原始客户端收到并解密房间快照');

    // ---- v2 对讲机音频：UDP P2P 加密转发（成员 → 房主 → 其余成员；房主本机播放）----
    const hRadioOn = await api(H, 'POST', '/api/squad/radio', { mode: 'vox', micOn: true, speakerOn: true, micVolume: 100, speakerVolume: 100 });
    check(hRadioOn.status === 200 && hRadioOn.json.ok === true && hRadioOn.json.radio.transmitting === true, 'p2p: 房主开启 vox 对讲机（transmitting=true）');
    const mRadioOn = await api(M, 'POST', '/api/squad/radio', { mode: 'vox', micOn: true, speakerOn: true, micVolume: 100, speakerVolume: 100 });
    check(mRadioOn.status === 200 && mRadioOn.json.ok === true && mRadioOn.json.radio.transmitting === true, 'p2p: 成员开启 vox 对讲机（transmitting=true）');
    // 原始 UDP 客户端收到房主转发的「成员音频」：解密后 {m:"audio", from:mBridgeId, seq, pcm}
    const p2pAudio = await waitUntil(() => rawT.messages.find((m) => m.m === 'audio' && m.from === mBridgeId), 8000, 80);
    let p2pPcm = null;
    try { p2pPcm = p2pAudio ? Buffer.from(String(p2pAudio.pcm), 'base64') : null; } catch (_) {}
    check(!!p2pAudio && !!p2pPcm && p2pPcm.length === 320, 'p2p: 成员音频经房主 UDP P2P 加密转发给原始客户端（解密后 320B PCM 帧）');
    check(!!p2pPcm && p2pPcm.subarray(0, 4).toString() === 'SBRD', 'p2p: 转发音频内容未被破坏（回环帧头 SBRD）');
    check(!!p2pAudio && Number.isInteger(p2pAudio.seq) && p2pAudio.seq > 0, 'p2p: 音频消息字段 {m:"audio", from, seq, pcm}');
    // 成员收到房主音频并播放
    const mRxP2p = await waitUntil(async () => { const s = await api(M, 'GET', '/api/squad/state'); return s.json.radio && s.json.radio.rxFrames > 0 ? s.json.radio : null; }, 6000, 100);
    check(!!mRxP2p && mRxP2p.rxFirstHex.startsWith('53425244'), 'p2p: 成员收到房主音频并播放（rxFrames>0，帧头 SBRD）');
    // 房主本机播放成员音频
    const hRxP2p = await waitUntil(async () => { const s = await api(H, 'GET', '/api/squad/state'); return s.json.radio && s.json.radio.rxFrames > 0 ? s.json.radio : null; }, 6000, 100);
    check(!!hRxP2p, 'p2p: 房主本机播放成员音频（rxFrames>0）');
    await sleep(250);
    // 抓包/日志核对：音频不落明文（无 pcm 字段、无 SBRD/U0JSRA 明文）
    const audLeak = (lines) => lines.filter((l) => /"pcm"|U0JSRA|SBRD|radio_audio/.test(l));
    eq(audLeak(traceLines(H)).length + audLeak(traceLines(M)).length, 0, 'p2p: UDP 收发日志/抓包不含音频明文或 pcm 字段（仅 Base64 密文）');
    // 关闭对讲机（避免 50 帧/秒音频影响后续 8 人分片 / 重放测试）
    await api(H, 'POST', '/api/squad/radio', { mode: 'off' });
    await api(M, 'POST', '/api/squad/radio', { mode: 'off' });
    const mOff = await waitUntil(async () => { const s = await api(M, 'GET', '/api/squad/state'); return s.json.radio && s.json.radio.transmitting === false && s.json.radio.active === false ? s.json.radio : null; }, 2000, 60);
    check(!!mOff, 'p2p: 对讲机关闭后 active=false transmitting=false');
    await sleep(300);

    // 重放：发新摘要后再重放旧密文数据报 → 不得回退状态
    const pktOld = rawT.sendPlain({ m: 'summary', seq: 2, rev: 2, summary: rawT.buildSummary({ ship: { name: '重放旧状态', className: 'X', maker: 'X', type: 'SPACESHIP', health: 0.5, shield: 1, faces: [1, 1, 1, 1], landed: false, quantum: null } }) });
    await waitUntil(async () => { const m = await hostMember(H, tamperId); return m && m.ship && m.ship.health === 0.5; }, 1500, 60);
    rawT.sendPlain({ m: 'summary', seq: 3, rev: 3, summary: rawT.buildSummary({ ship: { name: '新状态', className: 'X', maker: 'X', type: 'SPACESHIP', health: 1, shield: 1, faces: [1, 1, 1, 1], landed: false, quantum: null } }) });
    await waitUntil(async () => { const m = await hostMember(H, tamperId); return m && m.ship && m.ship.health === 1 && m.ship.name === '新状态'; }, 1500, 60);
    rawT.replay(pktOld); rawT.replay(pktOld); rawT.replay(pktOld);
    await sleep(700);
    const afterReplay = await hostMember(H, tamperId);
    check(!!afterReplay && afterReplay.ship && afterReplay.ship.health === 1 && afterReplay.ship.name === '新状态', 'p2p: 重放旧 counter 的密文数据报被丢弃（状态未被回退）');

    // >8KB 摘要：房主忽略且不崩
    const hugeShip = { name: 'x'.repeat(9000), className: 'X', maker: 'X', type: 'SPACESHIP', health: 1, shield: 1, faces: [], landed: false, quantum: null };
    rawT.sendPlain({ m: 'summary', seq: 4, rev: 4, summary: rawT.buildSummary({ ship: hugeShip }) });
    await sleep(500);
    const afterHuge = await hostMember(H, tamperId);
    const stAlive = await api(H, 'GET', '/api/squad/state');
    check(stAlive.status === 200 && afterHuge && afterHuge.ship && afterHuge.ship.name === '新状态', 'p2p: >8KB 的摘要被房主忽略且桥接不崩溃');

    // 4s stale / 12s offline（不报假数据）→ 回来 online
    const tSilent = Date.now();
    const staleHit = await waitUntil(async () => { const m = await hostMember(H, tamperId); return m && m.stale === true && m.online === true ? m : null; }, 6500, 100);
    check(!!staleHit, `p2p: 停止上报 4s 后 stale=true（实测 ${Date.now() - tSilent}ms）`);
    const offHit = await waitUntil(async () => { const m = await hostMember(H, tamperId); return m && m.online === false && m.state === 'offline' ? m : null; }, 9500, 150);
    check(!!offHit, `p2p: 停止上报 12s 后 offline（实测 ${Date.now() - tSilent}ms）`);
    check(sseH.count('squad_event', (d) => d.type === 'member.offline' && d.memberId === tamperId) >= 1, 'p2p: 广播 member.offline');
    rawT.sendPlain({ m: 'summary', seq: 5, rev: 5, summary: rawT.buildSummary({ ship: { name: '回来了', className: 'X', maker: 'X', type: 'SPACESHIP', health: 1, shield: 1, faces: [1, 1, 1, 1], landed: false, quantum: null } }) });
    const backHit = await waitUntil(async () => { const m = await hostMember(H, tamperId); return m && m.online === true && m.ship && m.ship.name === '回来了' ? m : null; }, 1500, 80);
    check(!!backHit && backHit.stale === false, 'p2p: 恢复上报后重新 online（成员未被踢出，无需重新加入）');
    check(sseH.count('squad_event', (d) => d.type === 'member.online' && d.memberId === tamperId) >= 1, 'p2p: 广播 member.online');

    // 8 人满员：再加 5 个原始客户端 → 房主 + 桥接成员 + rawT + 5 = 8
    for (let i = 0; i < 5; i++) {
      const rc = new RawUdpClient({ ...baseCfg, memberId: 'm_' + crypto.randomBytes(4).toString('hex'), name: `成员${i + 1}-${crypto.randomBytes(2).toString('hex')}` });
      await sleep(220);
      await rc.connect();
      rc.hello();
      rc.summary();
      raws.push(rc);
    }
    const eight = await waitUntil(async () => {
      const st = await api(H, 'GET', '/api/squad/state');
      const rm = st.json.room;
      if (!rm || rm.members.length !== 8) return null;
      const okAll = rm.members.every((m) => m.online && m.ship);
      return okAll ? rm : null;
    }, 6000, 150);
    check(!!eight, 'p2p: 8 人满员（房主 + 桥接成员 + 6 原始客户端）全部 online 且有摘要');
    // 等下一次 room 广播到 rawT
    await sleep(700);
    const snapJson = JSON.stringify({ m: 'room', room: rawT.lastRoom });
    check(rawT.lastRoom && rawT.lastRoom.members.length === 8, 'p2p: 8 人快照经分片重组后在原始客户端完整还原（8 名成员）');
    check(Buffer.byteLength(snapJson, 'utf8') > 1200, `p2p: 8 人快照明文 > 1200 字节（实测 ${Buffer.byteLength(snapJson, 'utf8')}B）→ 触发分片`);
    check(rawT.lastFragCount >= 2 && rawT.lastFragCount <= 32, `p2p: 8 人快照被拆成 ${rawT.lastFragCount} 片（2..32）`);
    check(rawT.maxWire <= 1200, `p2p: 客户端发出的所有数据报 ≤ 1200 字节（实测最大 ${rawT.maxWire}B）`);
    // 房主发出的每个 d 数据报都不超过 1200
    const hostTxD = traceLines(H).filter((l) => l.startsWith('[squad-udp] TX {"v":1,"t":"d"'));
    let maxHostTx = 0;
    for (const l of hostTxD) maxHostTx = Math.max(maxHostTx, Buffer.byteLength(l.slice('[squad-udp] TX '.length), 'utf8'));
    check(hostTxD.length > 0 && maxHostTx <= 1200, `p2p: 房主发出的加密数据报全部 ≤ 1200 字节（实测最大 ${maxHostTx}B）`);
    check(rawT.lastFragCount >= 2 && rawT.maxWire <= 1200, 'p2p: 房主侧 8 人快照确实以多片（每片 ≤1200B）加密发出，客户端重组成功');

    // v3：取消人数上限 —— 第 9 / 10 / 11 / 12 名成员可正常加入（不再 room_full）
    const more = [];
    for (let i = 0; i < 4; i++) {
      const rc = new RawUdpClient({ ...baseCfg, memberId: 'm_' + crypto.randomBytes(4).toString('hex'), name: `扩展成员${i + 9}-${crypto.randomBytes(2).toString('hex')}` });
      await sleep(220);
      await rc.connect();
      rc.hello();
      rc.summary();
      raws.push(rc); more.push(rc);
    }
    const twelve = await waitUntil(async () => {
      const st = await api(H, 'GET', '/api/squad/state');
      const rm = st.json.room;
      if (!rm || rm.members.length !== 12) return null;
      return rm.members.every((m) => m.online && m.ship) ? rm : null;
    }, 9000, 150);
    check(!!twelve, 'v3 p2p: 第 9/10/11/12 名成员（UDP join）可正常加入：房主 + 桥接成员 + 10 原始客户端 = 12 人全部 online 且有摘要');
    eq(twelve && twelve.maxMembers, 0, 'v3 p2p: 12 人 RoomSnapshot.maxMembers=0（无上限）');
    const moreOk = twelve && more.every((rc) => twelve.members.some((m) => m.id === rc.memberId && m.online));
    check(!!moreOk, 'v3 p2p: 第 9/10/11/12 名成员全部出现在 RoomSnapshot.members');
    check(more.every((rc) => !rc.messages.some((m) => m.m === 'error' && m.code === 'room_full')), 'v3 p2p: 超过 8 人后不再收到 room_full 错误（扩展成员 messages 无 error）');
    const rawTwelve = await waitUntil(() => (rawT.lastRoom && rawT.lastRoom.members.length === 12 ? rawT.lastRoom : null), 5000, 150);
    check(!!rawTwelve && rawTwelve.maxMembers === 0, `v3 p2p: 12 人快照经 UDP 分片重组后在原始客户端完整还原（12 名成员 / maxMembers=0；实测 members=${rawTwelve ? rawTwelve.members.length : '-'} maxMembers=${rawTwelve ? JSON.stringify(rawTwelve.maxMembers) : '-'}`);
    check(!!rawT.lastRoom && rawT.lastRoom.members.length === 12 && rawT.lastFragCount >= 2 && rawT.lastFragCount <= 32 && rawT.maxWire <= 1200, `v3 p2p: 12 人快照分片数 ${rawT.lastFragCount}（2..32），数据报 ≤1200B`);
    check(more.every((rc) => !rc.messages.some((m) => m.m === 'error')), 'v3 p2p: 扩展成员未收到任何 error 消息');
    for (const rc of more) { try { rc.sendPlain({ m: 'leave' }); } catch (_) {} }
    await waitUntil(async () => { const st = await api(H, 'GET', '/api/squad/state'); return st.json.room && st.json.room.members.length === 8; }, 2500, 100);
    check((await api(H, 'GET', '/api/squad/state')).json.room.members.length === 8, 'v3 p2p: 扩展成员 leave 后房间回到 8 人（原 8 人测试成员仍在）');
    more.forEach((rc) => { try { const i = raws.indexOf(rc); if (i >= 0) raws.splice(i, 1); rc.close(); } catch (_) {} });

    // rawT 离开
    rawT.sendPlain({ m: 'leave' });
    const leftT = await waitUntil(async () => { const m = await hostMember(H, tamperId); return m === null; }, 1500, 60);
    check(!!leftT, 'p2p: 成员发送 leave → 房主移除');
    rawT.close(); rawT = null;

    // 桥接成员离开
    const lv = await api(M, 'POST', '/api/squad/leave', {});
    check(lv.json.role === null && lv.json.room === null, 'p2p: 桥接成员 leave 本机退出');
    const hostLeft = await waitUntil(async () => { const m = await hostMember(H, mBridgeId); return m === null; }, 2000, 80);
    check(!!hostLeft, 'p2p: 房主收到成员 leave 并移除');
    await api(H, 'POST', '/api/squad/leave', {});
    sseH.close();
  } finally {
    for (const r of raws) { try { r.close(); } catch (_) {} }
    if (rawT) { try { rawT.close(); } catch (_) {} }
    await stopBridge(H); await stopBridge(M);
  }
}

// ===========================================================================
// 4) --relay：自建中继（只按 room+id 转发密文）
// ===========================================================================
async function testRelay() {
  section('relay');
  const R = spawnBridge('relay', { port: P.relayTcp, udpPort: P.relayUdp, args: ['--squad-relay'], env: { SB_SQUAD_TRACE: '1' } });
  const H = spawnBridge('relay-host', { port: P.relayHost, udpPort: P.relayHostUdp, env: { SB_SQUAD_TRACE: '1', SB_SQUAD_RELAY_ADDR: `127.0.0.1:${P.relayUdp}`, SB_SQUAD_RADIO_LOOPBACK: '1' } });
  const M = spawnBridge('relay-m', { port: P.relayM, udpPort: 0, env: { SB_SQUAD_TRACE: '1', SB_SQUAD_RELAY_ADDR: `127.0.0.1:${P.relayUdp}`, SB_SQUAD_FORCE_RELAY: '1', SB_SQUAD_RADIO_LOOPBACK: '1' } });
  try {
    await waitUp(R); await waitUp(H); await waitUp(M);
    const rUp = await waitUntil(() => /listening on udp/.test(R.stdout), 4000, 80);
    check(!!rUp, 'relay: 中继进程启动并监听 UDP（--squad-relay）');

    const created = await api(H, 'POST', '/api/squad/create', { roomName: '中继自测', relay: `127.0.0.1:${P.relayUdp}` });
    must(created.status === 200 && created.json.ok === true, 'relay host create failed');
    const cst = created.json;
    const inv = C.decodeInvite(cst.invite);
    eq(inv.relay, `127.0.0.1:${P.relayUdp}`, 'relay: 邀请码携带中继地址');
    check(inv.ep.length >= 1, 'relay: 邀请码仍携带直连候选（成员可同时尝试打洞）');

    const j = await api(M, 'POST', '/api/squad/join', { inviteCode: cst.invite });
    must(j.status === 200 && j.json.ok === true, 'relay join failed: ' + j.text);
    eq(j.json.transport, 'relay', 'relay: 强制中继模式下成员 transport=relay');
    const mId = j.json.selfId;
    const ready = await waitUntil(async () => {
      const st = await api(H, 'GET', '/api/squad/state');
      const rm = st.json.room;
      if (!rm || rm.members.length !== 2) return null;
      const mm = rm.members.find((x) => x.id === mId);
      return mm && mm.online && mm.transport === 'relay' && mm.ship && mm.ship.name === 'F8C 闪电' ? rm : null;
    }, 5000, 120);
    check(!!ready, 'relay: 房主看到成员 online、transport=relay、摘要完整（经中继转发）');
    await sleep(700);

    const relayLogs = traceLines(R).filter((l) => l.startsWith('[squad-relay]'));
    check(relayLogs.some((l) => /fwd room=/.test(l)), 'relay: 中继日志可见 fwd 转发记录');
    const leakLines = relayLogs.filter((l) => /Fuyoo|闪电|F8C|"summary"|"room"|"hello"|health|"pk"/.test(l));
    eq(leakLines.length, 0, 'relay: 中继日志只含 room/to/from/bytes，不含任何玩家名/船名/业务字段明文');
    // 中继只转发不解析：其 stdout 不应出现身份以外的解密信息
    check(!R.stdout.includes('F8C') && !R.stdout.includes('极光'), 'relay: 中继进程输出不含业务明文');

    // 成员本地状态
    const ms = await api(M, 'GET', '/api/squad/state');
    check(ms.json.transport === 'relay' && ms.json.room && ms.json.room.members.length === 2, 'relay: 成员本地 transport=relay 且房间快照正常');
    // 中继上成员仍能持续收到心跳（seq 增长）
    const seq1 = ms.json.room.seq;
    await sleep(1200);
    const ms2 = await api(M, 'GET', '/api/squad/state');
    check(ms2.json.room.seq > seq1, 'relay: 成员持续收到房主 2Hz 房间心跳（seq 递增）');

    // ---- v2 对讲机音频：中继链路（房主 → 中继只按 room 转发密文 → 成员播放）----
    const fwdBefore = relayLogs.length;
    const hr = await api(H, 'POST', '/api/squad/radio', { mode: 'vox', micOn: true, speakerOn: true, micVolume: 100, speakerVolume: 100 });
    check(hr.status === 200 && hr.json.ok === true && hr.json.radio.transmitting === true, 'relay: 房主开启 vox 对讲机（transmitting=true）');
    const mr = await api(M, 'POST', '/api/squad/radio', { mode: 'vox', micOn: false, speakerOn: true, micVolume: 100, speakerVolume: 100 });
    check(mr.status === 200 && mr.json.ok === true && mr.json.radio.mode === 'vox' && mr.json.radio.transmitting === false, 'relay: 成员设为只收听（vox + micOn=false → transmitting=false）');
    const relayRx = await waitUntil(async () => { const s = await api(M, 'GET', '/api/squad/state'); return s.json.radio && s.json.radio.rxFrames > 0 ? s.json.radio : null; }, 8000, 100);
    check(!!relayRx && relayRx.rxFirstHex.startsWith('53425244'), 'relay: 成员经自建中继收到房主音频并播放（rxFrames>0，帧头 SBRD）');
    await sleep(350);
    const rlogs2 = traceLines(R).filter((l) => l.startsWith('[squad-relay]'));
    check(rlogs2.length > fwdBefore, 'relay: 中继 fwd 转发计数随音频增长（密文按 room 转发）');
    eq(rlogs2.filter((l) => /"pcm"|U0JSRA|SBRD|radio_audio|Fuyoo|闪电/.test(l)).length, 0, 'relay: 中继日志不含音频明文/pcm（只转发密文）');
    let maxFwd = 0;
    for (const l of rlogs2) { const mm2 = l.match(/bytes=(\d+)/); if (mm2) maxFwd = Math.max(maxFwd, Number(mm2[1])); }
    check(maxFwd > 0 && maxFwd <= 1200, `relay: 中继转发的内层加密数据报 ≤ 1200 字节（实测最大 ${maxFwd}B，含音频帧）`);
    await api(H, 'POST', '/api/squad/radio', { mode: 'off' });
    await api(M, 'POST', '/api/squad/radio', { mode: 'off' });
    await sleep(300);

    await api(M, 'POST', '/api/squad/leave', {});
    const hostLeft = await waitUntil(async () => { const m = await hostMember(H, mId); return m === null; }, 2500, 80);
    check(!!hostLeft, 'relay: 成员 leave 经中继送达，房主移除');
    await api(H, 'POST', '/api/squad/leave', {});
    const rStop = await stopBridge(R);
    check(R.exited, 'relay: 中继进程可正常退出');
  } finally {
    await stopBridge(R); await stopBridge(H); await stopBridge(M);
  }
}

// ===========================================================================
// 5) --security：鉴权 / 限流 / 坏请求
// ===========================================================================
async function testSecurity() {
  section('security');
  const H = spawnBridge('sec', { port: P.sec, udpPort: P.secUdp });
  try {
    await waitUp(H);
    const created = await api(H, 'POST', '/api/squad/create', { roomName: '安全自测' });
    must(created.status === 200 && created.json.ok === true, 'sec host create failed');
    const cst = created.json;
    const roomId = cst.room.roomId;
    const code = cst.code;

    // ---- 无 token / 错误 token / 拿小队码当设备 token ----
    let r = await request(H.port, 'GET', '/api/squad/state');
    eq(r.status, 401, 'security: /api/squad/state 无 token → 401');
    r = await request(H.port, 'GET', '/api/squad/state', { headers: { 'x-mfd-token': '000000' } });
    eq(r.status, 401, 'security: /api/squad/state 错误 token → 401');
    r = await request(H.port, 'GET', '/api/squad/state', { headers: { 'x-mfd-token': code } });
    eq(r.status, 401, 'security: /api/squad/state 用小队码当 token → 401');
    r = await request(H.port, 'POST', '/api/trigger', { headers: { 'x-mfd-token': code }, body: { action: 'x' } });
    eq(r.status, 401, 'security: /api/trigger 用小队码当 token → 401（小队码不能触发任意动作）');
    r = await request(H.port, 'POST', '/api/squad/rotate', { headers: { 'x-mfd-token': code }, body: {} });
    eq(r.status, 401, 'security: /api/squad/rotate 用小队码当 token → 401');
    // v2：对讲机本机配置 API 同样必须设备 token，且没有远程端点
    r = await request(H.port, 'POST', '/api/squad/radio', { body: { mode: 'vox' } });
    eq(r.status, 401, 'security: POST /api/squad/radio 无 token → 401');
    r = await request(H.port, 'POST', '/api/squad/radio', { headers: { 'x-mfd-token': '000000' }, body: { mode: 'vox' } });
    eq(r.status, 401, 'security: POST /api/squad/radio 错误 token → 401');
    r = await request(H.port, 'POST', '/api/squad/radio', { headers: { 'x-mfd-token': code }, body: { mode: 'vox' } });
    eq(r.status, 401, 'security: POST /api/squad/radio 用小队码当 token → 401（对讲机配置不开放给远程）');
    r = await request(H.port, 'POST', '/api/squad/remote/radio', { body: { code, roomId, memberId: 'm_00000000', mode: 'vox' } });
    eq(r.status, 404, 'security: 不存在 /api/squad/remote/radio（对讲机配置无远程端点）');
    r = await request(H.port, 'GET', '/api/squad/remoteXYZ');
    eq(r.status, 401, 'security: publicApi 白名单仅前缀 /api/squad/remote/（/api/squad/remoteXYZ 仍需 token）');
    r = await api(H, 'GET', '/api/squad/state');
    eq(r.status, 200, 'security: 带正确设备 token 访问 /api/squad/state → 200');

    // ---- 格式错误 JSON → 400 不崩 ----
    r = await request(H.port, 'POST', '/api/squad/remote/hello', { raw: '{bad json', headers: { 'Content-Type': 'application/json' } });
    eq(r.status, 400, 'security: remote/hello 非法 JSON → 400');
    eq(r.json && r.json.error, 'bad_json', 'security: 400 返回 error=bad_json');
    r = await request(H.port, 'POST', '/api/squad/remote/audio', { raw: '{bad json', headers: { 'Content-Type': 'application/json' } });
    eq(r.status, 400, 'security: remote/audio 非法 JSON → 400');
    r = await api(H, 'POST', '/api/squad/create', null, { raw: '[1,2,3' });
    eq(r.status, 400, 'security: /api/squad/create 非法 JSON → 400');
    r = await api(H, 'POST', '/api/squad/kick', null, { raw: '"just a string"' });
    eq(r.status, 400, 'security: /api/squad/kick 非对象 JSON → 400');
    r = await api(H, 'GET', '/api/squad/state');
    eq(r.status, 200, 'security: 坏请求后桥接仍存活');

    // ---- 错码 403 / 非成员 403 / 超大摘要 413 ----
    const goodMember = 'm_' + crypto.randomBytes(4).toString('hex');
    const helloOk = await request(H.port, 'POST', '/api/squad/remote/hello', { body: { v: 1, roomId, code, memberId: goodMember, name: '安全测试员' } });
    eq(helloOk.status, 200, 'security: 正确小队码 hello → 200');

    // 超大摘要（>8KB）
    const bigSummary = { v: 1, id: goodMember, name: '安全测试员', role: 'member', ts: Date.now(), rev: 1, ship: { name: 'x'.repeat(9000), className: 'X', maker: 'X', type: 'SPACESHIP', health: 1, shield: 1, faces: [1, 1, 1, 1], landed: false, quantum: null }, vitals: { health: 1, oxygen: 1 }, downed: false, dead: false };
    r = await request(H.port, 'POST', '/api/squad/remote/summary', { body: { code, roomId, memberId: goodMember, seq: 1, rev: 1, summary: bigSummary } });
    eq(r.status, 413, 'security: 摘要 >8KB → 413');
    // 正常摘要
    r = await request(H.port, 'POST', '/api/squad/remote/summary', { body: { code, roomId, memberId: goodMember, seq: 1, rev: 1, summary: { v: 1, id: goodMember, name: '安全测试员', role: 'member', ts: Date.now(), rev: 1, ship: { name: '安全船', className: 'X', maker: 'X', type: 'SPACESHIP', health: 1, shield: 1, faces: [1], landed: false, quantum: null }, vitals: { health: 1, oxygen: 1 }, downed: false, dead: false } } });
    eq(r.status, 200, 'security: 合法摘要 → 200');
    r = await request(H.port, 'POST', '/api/squad/remote/summary', { body: { code: '000000', roomId, memberId: goodMember, summary: { id: goodMember, name: 'x' } } });
    eq(r.status, 403, 'security: summary 错码 → 403');
    r = await request(H.port, 'POST', '/api/squad/remote/summary', { body: { code, roomId, memberId: 'm_' + crypto.randomBytes(4).toString('hex'), summary: { id: goodMember, name: 'x' } } });
    eq(r.status, 403, 'security: summary 非小队成员 memberId → 403');
    r = await request(H.port, 'POST', '/api/squad/remote/leave', { body: { code: '000000', roomId, memberId: goodMember } });
    eq(r.status, 403, 'security: leave 错码 → 403');
    // 有效请求清除前的失败计数
    r = await request(H.port, 'POST', '/api/squad/remote/summary', { body: { code, roomId, memberId: goodMember, summary: { v: 1, id: goodMember, name: '安全测试员', role: 'member', ts: Date.now(), rev: 2, ship: { name: '安全船', className: 'X', maker: 'X', type: 'SPACESHIP', health: 1, shield: 1, faces: [1], landed: false, quantum: null }, vitals: { health: 1, oxygen: 1 }, downed: false, dead: false } } });
    eq(r.status, 200, 'security: 合法请求后失败计数清零（仍 200）');

    // ---- 错码 403 ×10 → 第 11 次 429，锁定期间正确码也 429 ----
    const statuses = [];
    for (let i = 0; i < 10; i++) {
      const rr = await request(H.port, 'POST', '/api/squad/remote/hello', { body: { v: 1, roomId, code: '000000', memberId: 'm_' + crypto.randomBytes(4).toString('hex'), name: '爆破' } });
      statuses.push(rr.status);
    }
    eq(statuses.join(','), '403,403,403,403,403,403,403,403,403,403', 'security: 错码 hello 第 1–10 次均 403');
    const r11 = await request(H.port, 'POST', '/api/squad/remote/hello', { body: { v: 1, roomId, code: '000000', memberId: 'm_' + crypto.randomBytes(4).toString('hex'), name: '爆破' } });
    eq(r11.status, 429, 'security: 同一 IP 第 11 次错码 → 429（限流锁定）');
    eq(r11.json && r11.json.error, 'rate_limited', 'security: 429 返回 error=rate_limited');
    const rLocked = await request(H.port, 'POST', '/api/squad/remote/hello', { body: { v: 1, roomId, code, memberId: 'm_' + crypto.randomBytes(4).toString('hex'), name: '正确码被锁' } });
    eq(rLocked.status, 429, 'security: 锁定期间即使小队码正确也 429');
    const rSumLocked = await request(H.port, 'POST', '/api/squad/remote/summary', { body: { code, roomId, memberId: goodMember, summary: { id: goodMember, name: 'x' } } });
    eq(rSumLocked.status, 429, 'security: 锁定期间 remote/summary 同样 429');
    // 本机控制 API（带设备 token）不受远程限流影响
    r = await api(H, 'GET', '/api/squad/state');
    eq(r.status, 200, 'security: 远程限流不影响本机 token API');
    await api(H, 'POST', '/api/squad/leave', {});
  } finally {
    await stopBridge(H);
  }
}

// ===========================================================================
// main
// ===========================================================================
async function main() {
  const args = process.argv.slice(2);
  const known = ['--summary', '--lan', '--radio', '--p2p', '--relay', '--security'];
  const picked = args.filter((a) => known.includes(a));
  const runAll = picked.length === 0;
  const want = (f) => runAll || picked.includes(f);
  console.log(`StarBox 小队自测  node ${process.version}  ${new Date().toISOString()}`);
  console.log(`端口段 ${BASE}-${BASE + 17}（独立 SB_STATE_DIR / PORT / MFD_PAIRING / SQUAD_UDP_PORT，不触碰真实配对文件）`);

  try {
    if (want('--summary')) await testSummary();
    if (want('--lan')) await testLan();
    if (want('--radio')) await testRadio();
    if (want('--p2p')) await testP2p();
    if (want('--relay')) await testRelay();
    if (want('--security')) await testSecurity();
  } catch (e) {
    fail('uncaught', e);
  } finally {
    await stopAll();
  }

  console.log(`\n================ 结果：${G.pass} PASS / ${G.fail} FAIL ================`);
  if (G.fail > 0) {
    for (const r of results) if (!r.ok) console.log(`  FAILED [${r.group}] ${r.name}: ${r.err}`);
    process.exit(1);
  }
  process.exit(0);
}

main();