'use strict';
/*
 * 17.0.6-Alpha1261230_8 T14 跃迁路线历史自测（假遥测帧驱动，不联网、不占端口）。
 * 运行：node tests/jump-route-history-test.cjs
 */
const assert = require('assert');
const { JumpState } = require('../app/jump-state');
const M = require('../app/squad-summary');

let seq = 0;
function mkFrame(qt, hierarchy) {
  seq += 1;
  return {
    header: { sequence: String(seq) },
    game: { state: 'GAME_STATE_IN_GAME', debug: { shardId: 'shard-1' } },
    vehicle: { state: { className: 'RSI_Aurora_Mk2', name: 'Aurora', quantumTravel: qt } },
    actor: {
      state: {
        locomotion: 'ACTOR_LOCOMOTION_STATE_SEATED',
        seatName: 'Pilot', crewRole: 'CREW_ROLE_PILOT', playerName: 'Tester',
        location: { hierarchy: hierarchy || [{ displayName: '斯坦顿 (Stanton)' }, { displayName: '罗威尔 (Lorville)' }] },
      },
    },
  };
}
const IDLE = { state: 'QUANTUM_TRAVEL_STATE_IDLE' };
function traveling(dest, eta, dist) {
  return { state: 'QUANTUM_TRAVEL_STATE_TRAVELING', destination: { displayName: dest }, etaSeconds: eta, remainingDistanceM: dist };
}

let pass = 0;
function ok(name, fn) {
  fn();
  pass += 1;
  console.log(`[PASS] ${name}`);
}

// ---------------------------------------------------------------------------
// 1) 跃迁开始 → 摘要含 from/to
// ---------------------------------------------------------------------------
ok('跃迁开始 → 快照含 from/to', () => {
  const jump = new JumpState();
  const t = 1000000;
  assert.strictEqual(jump.step(mkFrame(IDLE), t), null);
  assert.strictEqual(jump.step(mkFrame(traveling('Everus Harbor', 60, 1e9)), t + 1000), null); // 跃迁开始
  const snap = jump.routeSnapshot();
  assert.ok(snap.quantum.from, 'from 应解析出罗威尔节点');
  assert.strictEqual(snap.quantum.from.name, '罗威尔');
  assert.strictEqual(snap.quantum.from.system, 'Stanton');
  assert.ok(Number.isFinite(snap.quantum.from.x) && Number.isFinite(snap.quantum.from.y) && Number.isFinite(snap.quantum.from.z));
  assert.ok(snap.quantum.to, 'to 应解析出埃弗勒斯空间站节点');
  assert.strictEqual(snap.quantum.to.system, 'Stanton');
  assert.deepStrictEqual(snap.quantum.routeHistory ?? snap.routeHistory, []);
  assert.deepStrictEqual(snap.routeHistory, []);
});

// ---------------------------------------------------------------------------
// 2) 跃迁结束（到达）→ routeHistory +1；from/to 保持
// ---------------------------------------------------------------------------
ok('跃迁结束（到达）→ 历史 +1', () => {
  const jump = new JumpState();
  let t = 2000000;
  jump.step(mkFrame(IDLE), t);
  jump.step(mkFrame(traveling('Everus Harbor', 5, 1e8)), t += 100);   // 开始
  jump.step(mkFrame(traveling('Everus Harbor', 1.0, 900)), t += 100); // 逼近 → confident
  const ev = jump.step(mkFrame(IDLE), t += 100);                     // 结束
  assert.strictEqual(ev.kind, 'arrived');
  const snap = jump.routeSnapshot();
  assert.strictEqual(snap.routeHistory.length, 1);
  assert.strictEqual(snap.routeHistory[0].state, 'arrived');
  assert.strictEqual(snap.routeHistory[0].at, t);
  assert.strictEqual(snap.routeHistory[0].from.name, '罗威尔');
  assert.strictEqual(snap.routeHistory[0].to.name, '埃弗勒斯空间站');
  // 跃迁结束后 from/to 保持到下一次跃迁开始再更新
  assert.strictEqual(snap.quantum.from.name, '罗威尔');
  assert.strictEqual(snap.quantum.to.name, '埃弗勒斯空间站');
});

// ---------------------------------------------------------------------------
// 3) 中断也记录
// ---------------------------------------------------------------------------
ok('跃迁中断 → 历史 +1（interrupted）', () => {
  const jump = new JumpState();
  let t = 3000000;
  jump.step(mkFrame(IDLE), t);
  jump.step(mkFrame(traveling('New Babbage', 60, 5e9)), t += 100); // 远距离，开始
  for (let i = 1; i <= 6; i++) jump.step(mkFrame(traveling('New Babbage', 60 - i * 5, 5e9 - i * 4e8)), t += 1000); // 持续 6 秒，仍在半路
  const ev = jump.step(mkFrame(IDLE), t += 100);
  assert.strictEqual(ev.kind, 'interrupted');
  const snap = jump.routeSnapshot();
  assert.strictEqual(snap.routeHistory.length, 1);
  assert.strictEqual(snap.routeHistory[0].state, 'interrupted');
  assert.strictEqual(snap.routeHistory[0].to.name, '新巴贝奇');
});

// ---------------------------------------------------------------------------
// 4) 三次跃迁后只保留最新 2 条，最新在前；第二次跃迁开始时 from/to 更新
// ---------------------------------------------------------------------------
ok('三次跃迁 → 环形缓冲只留最新 2 条', () => {
  const jump = new JumpState();
  let t = 4000000;
  // 第 1 次：罗威尔 → 埃弗勒斯（到达）
  jump.step(mkFrame(IDLE), t);
  jump.step(mkFrame(traveling('Everus Harbor', 5, 1e8)), t += 100);
  jump.step(mkFrame(traveling('Everus Harbor', 1.0, 900)), t += 100);
  jump.step(mkFrame(IDLE), t += 100);
  // 第 2 次：罗威尔 → 新巴贝奇（中断；持续 6 秒后退出）
  jump.step(mkFrame(traveling('New Babbage', 60, 5e9)), t += 100);
  for (let i = 1; i <= 6; i++) jump.step(mkFrame(traveling('New Babbage', 60 - i * 5, 5e9 - i * 4e8)), t += 1000);
  jump.step(mkFrame(IDLE), t += 100);
  // 第 3 次：出发层级换成 18区 → 奥里森（到达）
  const hA18 = [{ displayName: '斯坦顿 (Stanton)' }, { displayName: '18区 (Area18)' }];
  jump.step(mkFrame(traveling('Orison', 5, 1e8), hA18), t += 100);   // 新跃迁开始 → from 更新为 18区
  const snapMid = jump.routeSnapshot();
  assert.strictEqual(snapMid.quantum.from.name, '18区');
  assert.strictEqual(snapMid.quantum.to.name, '奥里森');
  jump.step(mkFrame(traveling('Orison', 1.0, 800), hA18), t += 100);
  jump.step(mkFrame(IDLE), t += 100);
  const snap = jump.routeSnapshot();
  // 环形缓冲保留最近 3 次（发布说明口径「保留最近三次」；旧测试写的 2 条与代码不符）
  assert.strictEqual(snap.routeHistory.length, 3, '三次跃迁 = 3 条');
  assert.strictEqual(snap.routeHistory[0].state, 'arrived');
  assert.strictEqual(snap.routeHistory[0].from.name, '18区');
  assert.strictEqual(snap.routeHistory[0].to.name, '奥里森');
  assert.strictEqual(snap.routeHistory[1].state, 'interrupted');
  assert.strictEqual(snap.routeHistory[1].to.name, '新巴贝奇', '最新在前');
  assert.strictEqual(snap.routeHistory[2].to.name, '埃弗勒斯空间站', '最老的一次排最后');
  assert.ok(snap.routeHistory[0].at > snap.routeHistory[1].at);
  // 第 4 次（中断）→ 最老的（第 1 次）被挤掉
  jump.step(mkFrame(traveling('New Babbage', 60, 5e9), hA18), t += 100);
  for (let i = 1; i <= 6; i++) jump.step(mkFrame(traveling('New Babbage', 60 - i * 5, 5e9 - i * 4e8)), t += 1000);
  jump.step(mkFrame(IDLE, hA18), t += 100);
  const snap4 = jump.routeSnapshot();
  assert.strictEqual(snap4.routeHistory.length, 3, '最多 3 条');
  assert.ok(!snap4.routeHistory.some(h => h.to && h.to.name === '埃弗勒斯空间站'), '第 1 次已被挤掉');
});

// ---------------------------------------------------------------------------
// 5) 遥测断线不清历史（lost() 只 reset 瞬态）；重启（新实例）才清空
// ---------------------------------------------------------------------------
ok('断线不清历史 / 新实例清空', () => {
  const jump = new JumpState();
  let t = 5000000;
  jump.step(mkFrame(IDLE), t);
  jump.step(mkFrame(traveling('Everus Harbor', 5, 1e8)), t += 100);
  jump.step(mkFrame(traveling('Everus Harbor', 1.0, 900)), t += 100);
  jump.step(mkFrame(IDLE), t += 100);
  jump.reset(); // 模拟 lost()
  const snap = jump.routeSnapshot();
  assert.strictEqual(snap.routeHistory.length, 1);
  const fresh = new JumpState();
  assert.deepStrictEqual(fresh.routeSnapshot(), { quantum: { from: null, to: null }, routeHistory: [] });
});

// ---------------------------------------------------------------------------
// 6) 成员摘要：deriveShip 读 frame.starboxRoute；sanitizeSummary 白名单透传
// ---------------------------------------------------------------------------
ok('成员摘要 ship.quantum.from/to + ship.routeHistory', () => {
  const jump = new JumpState();
  let t = 6000000;
  jump.step(mkFrame(IDLE), t);
  jump.step(mkFrame(traveling('Everus Harbor', 5, 1e8)), t += 100);
  jump.step(mkFrame(traveling('Everus Harbor', 1.0, 900)), t += 100);
  const frame = mkFrame(IDLE);
  frame.starboxRoute = jump.routeSnapshot(); // server.js 在 squad.frame(frame) 前附加
  jump.step(frame, t += 100);
  frame.starboxRoute = jump.routeSnapshot();
  const ship = M.deriveShip(frame);
  assert.strictEqual(ship.quantum.from.name, '罗威尔');
  assert.strictEqual(ship.quantum.to.name, '埃弗勒斯空间站');
  assert.strictEqual(ship.routeHistory.length, 1);
  assert.strictEqual(ship.routeHistory[0].state, 'arrived');
  // SummaryCollector → build()（本地成员摘要上报路径）
  const collector = new M.SummaryCollector({ id: 'm_00000001' });
  collector.ingest(frame, Date.now());
  const summary = collector.build();
  assert.strictEqual(summary.ship.quantum.from.name, '罗威尔');
  assert.strictEqual(summary.ship.routeHistory[0].to.name, '埃弗勒斯空间站');
  // 房主白名单重建后字段仍在，脏字段仍被丢弃
  const sanitized = M.sanitizeSummary({ ...summary, ship: { ...summary.ship, quantum: { ...summary.ship.quantum, secret: 1 } } });
  assert.strictEqual(sanitized.ship.quantum.from.name, '罗威尔');
  assert.strictEqual(sanitized.ship.quantum.to.name, '埃弗勒斯空间站');
  assert.strictEqual(sanitized.ship.routeHistory.length, 1);
  assert(!('secret' in sanitized.ship.quantum));
  // 解析不到目的地 → to 为 null（用未知目的地跑一次完整跃迁）
  const j2 = new JumpState();
  let t2 = 7000000;
  j2.step(mkFrame(IDLE), t2);
  j2.step(mkFrame(traveling('某处不存在的点', 5, 1e8)), t2 += 100);
  j2.step(mkFrame(traveling('某处不存在的点', 1.0, 900)), t2 += 100);
  const f2 = mkFrame(IDLE);
  j2.step(f2, t2 += 100);
  f2.starboxRoute = j2.routeSnapshot();
  const ship2 = M.deriveShip(f2);
  assert.strictEqual(ship2.quantum.to, null);
  assert.strictEqual(ship2.quantum.from.name, '罗威尔');
});

// ---------------------------------------------------------------------------
// 7) 目的地无法解析时 to=null，但跃迁/历史仍正常工作
// ---------------------------------------------------------------------------
ok('未知目的地 → to=null 仍记录历史', () => {
  const j = new JumpState();
  let t = 8000000;
  j.step(mkFrame(IDLE), t);
  j.step(mkFrame(traveling('未知小行星', 60, 5e9)), t += 100);
  for (let i = 1; i <= 6; i++) j.step(mkFrame(traveling('未知小行星', 60 - i * 5, 5e9 - i * 4e8)), t += 1000);
  const ev = j.step(mkFrame(IDLE), t += 100);
  assert.strictEqual(ev.kind, 'interrupted');
  const snap = j.routeSnapshot();
  assert.strictEqual(snap.quantum.to, null);
  assert.strictEqual(snap.routeHistory.length, 1);
  assert.strictEqual(snap.routeHistory[0].to, null);
});

// ---------------------------------------------------------------------------
// 8) 17.0.6-Alpha1261231_2 #12：正常到达但最后一个采样还「很远」→ 到达，不报跃迁中止
// ---------------------------------------------------------------------------
ok('最后一个采样 ETA 仍很大但剩余距离不足全程 2% → arrived', () => {
  const jump = new JumpState();
  let t = 9000000;
  jump.step(mkFrame(IDLE), t);
  jump.step(mkFrame(traveling('New Babbage', 180, 4e10)), t += 100);          // 开始：全程 4e7 km
  for (let i = 1; i <= 30; i++) jump.step(mkFrame(traveling('New Babbage', 180 - i * 6, 4e10 * (1 - i / 31))), t += 1000);
  jump.step(mkFrame(traveling('New Babbage', 12, 3.9e8)), t += 100);           // 剩 0.98% · ETA 12s（高速下一帧就到了）
  const ev = jump.step(mkFrame(IDLE), t += 100);
  assert.strictEqual(ev.kind, 'arrived');
  assert.strictEqual(jump.routeSnapshot().routeHistory[0].state, 'arrived');
  assert.strictEqual(jump.routeContext(t), null, '到达后不再有途中 / 中断点上下文');
});

ok('层级已解析到目的地 → arrived（不看最后采样）', () => {
  const jump = new JumpState();
  let t = 9500000;
  jump.step(mkFrame(IDLE), t);
  jump.step(mkFrame(traveling('New Babbage', 180, 4e10)), t += 100);
  for (let i = 1; i <= 10; i++) jump.step(mkFrame(traveling('New Babbage', 180 - i * 6, 4e10 * (1 - i / 31))), t += 1000);
  const hNB = [{ displayName: '斯坦顿 (Stanton)' }, { displayName: '新巴贝奇 (New Babbage)' }];
  const ev = jump.step(mkFrame(IDLE, hNB), t += 100);
  assert.strictEqual(ev.kind, 'arrived');
});

// ---------------------------------------------------------------------------
// 9) #12：跃迁开始后 5 秒内退出（起步抖动 / 对准回落）→ 不报中断、不落史
// ---------------------------------------------------------------------------
ok('前 5 秒内退出 → unknown，不报跃迁中止', () => {
  const jump = new JumpState();
  let t = 10000000;
  jump.step(mkFrame(IDLE), t);
  jump.step(mkFrame(traveling('New Babbage', 60, 5e9)), t += 100);
  jump.step(mkFrame(traveling('New Babbage', 55, 4.5e9)), t += 2000);
  const ev = jump.step(mkFrame(IDLE), t += 500);
  assert.strictEqual(ev.kind, 'unknown');
  assert.strictEqual(jump.routeSnapshot().routeHistory.length, 0);
  assert.strictEqual(jump.routeContext(t), null);
});

// ---------------------------------------------------------------------------
// 10) #10：途中 / 中断点的位置上下文 + map-locator 的 route 定位（深空不再落到恒星上）
// ---------------------------------------------------------------------------
ok('routeContext + resolve(route) → 跃迁线上的点', () => {
  const L = require('../app/map-locator');
  const jump = new JumpState();
  let t = 11000000;
  jump.step(mkFrame(IDLE), t);
  jump.step(mkFrame(traveling('New Babbage', 100, 4e10)), t += 100);           // 罗威尔 → 新巴贝奇
  jump.step(mkFrame(traveling('New Babbage', 50, 2e10)), t += 1000);           // 进度 50%
  const ctx = jump.routeContext(t);
  assert.strictEqual(ctx.state, 'travel');
  assert.ok(Math.abs(ctx.progress - 0.5) < 1e-6, '进度 = 1 − 剩余/全程');
  L.setRouteContext(ctx);
  const deep = mkFrame(traveling('New Babbage', 50, 2e10), [{ displayName: '斯坦顿 (Stanton)' }]);
  let r = L.resolve(deep, t);
  assert.strictEqual(r.map.kind, 'route');
  assert.strictEqual(r.map.nodeId, jump.routeSnapshot().quantum.to.id, 'nodeId = 目的地');
  assert.ok(Number.isFinite(r.map.wx) && Number.isFinite(r.map.wy) && Number.isFinite(r.map.wz));
  const q = jump.routeSnapshot().quantum;
  assert.ok(Math.abs(r.map.wx - (q.from.x + q.to.x) / 2) < 1, 'wx 在出发→目的地直线的中点');
  assert.ok(r.map.x >= 0 && r.map.x <= 1 && r.map.y >= 0 && r.map.y <= 1, '图表坐标在 0..1');
  assert.strictEqual(r.addr, '→ 新巴贝奇 · 50%');
  assert.ok(r.map.from && r.map.to);
  // 成员摘要（SummaryCollector 的定位器共用同一上下文）→ mapFix 透传 route 定位
  const collector = new M.SummaryCollector({ id: 'm_00000002' });
  collector.ingest(deep, Date.now());
  const summary = collector.build();
  assert.strictEqual(summary.mapFix.kind, 'route');
  assert.strictEqual(summary.mapFix.routeState, 'travel');
  assert.ok(Number.isFinite(summary.mapFix.wx) && summary.mapFix.from && summary.mapFix.to);
  // 中断：6 秒后半路退出 → 中断点上下文 + 地址
  for (let i = 1; i <= 6; i++) jump.step(mkFrame(traveling('New Babbage', 50 - i * 4, 2e10 - i * 1.6e9)), t += 1000);
  jump.step(mkFrame(IDLE, [{ displayName: '斯坦顿 (Stanton)' }]), t += 100);
  const ctx2 = jump.routeContext(t);
  assert.strictEqual(ctx2.state, 'interrupted');
  assert.ok(Math.abs(ctx2.progress - 0.74) < 1e-6, '中断点进度 = 最后一个采样');
  L.setRouteContext(ctx2);
  r = L.resolve(mkFrame(IDLE, [{ displayName: '斯坦顿 (Stanton)' }]), t);
  assert.strictEqual(r.map.kind, 'route');
  assert.strictEqual(r.map.routeState, 'interrupted');
  assert.strictEqual(r.addr, '新巴贝奇 途中 · 跃迁中断');
  // 刚中断时游戏仍报出发地（罗威尔）→ 仍以中断点为准
  r = L.resolve(mkFrame(IDLE), t + 1000);
  assert.strictEqual(r.map.kind, 'route');
  // 90 秒后仍报出发地 → 认为已经回到出发地，以地点为准
  r = L.resolve(mkFrame(IDLE), t + 95000);
  assert.strictEqual(r.map.kind, 'exact');
  assert.strictEqual(r.addr, '罗威尔');
});

console.log(`\nALL ${pass} JUMP ROUTE HISTORY TESTS PASSED`);
