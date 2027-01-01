'use strict';
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const assert = require('node:assert/strict');
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'starbox-log-'));
const log = path.join(dir, 'Game.log');
const sample = [
  '<2026-12-26T16:11:14.767Z> [Notice] <Calculate Route> |Projected Start Location is 人民服务空间站 德尔塔',
  '<2026-12-26T16:11:14.767Z> [Notice] <Calculate Route> |Successfully calculated route to 990491246472 fuel estimate 41562.617188',
  '<2026-12-26T16:17:12.265Z> [Notice] <Vehicle Control Flow> control token for \'RSI_Aurora_Mk2_1027844569022\'',
  '<2026-12-26T16:34:10.015Z> Loading screen for Frontend_Main : SC_Frontend closed after 1.0 seconds',
  '<2026-12-27T05:45:05.850Z> [Notice] <Player Selected Quantum Target - Local> Player has selected point 990416857580 as their destination',
  '<2026-12-27T08:20:27.004Z> [Notice] <Join PU> address[203.0.113.9] port[1234] shard[pub_test_1_2] locationId[1]',
  '<2026-12-28T18:27:13.358Z> Loading screen for Nyx : SC_Frontend closed after 5.33 seconds',
  '<2026-12-28T18:27:14.000Z> [Notice] <RequestLocationInventory> Location[AsteroidClusterBase_Nyx_Social_Keeger_002]',
  '<2026-12-28T18:27:15.000Z> [Chat] [handle] secret chat line',
].join('\r\n');
fs.writeFileSync(log, sample, 'utf8');
process.env.SC_GAME_LOG = log;
const g = require('../app/game-log');
try {
  const s = g.snapshot({ enabled: true });
  assert.equal(s.available, true);
  assert.equal(s.session.shard, 'pub_test_1_2');
  assert(s.locations.some(v => v.name === 'Nyx'));
  assert(s.locations.some(v => /AsteroidClusterBase Nyx Social Keeger 002/.test(v.name)));
  assert(!s.locations.some(v => /Frontend_Main/.test(v.name)));
  assert(s.routes.some(v => v.targetId === '990491246472' && v.start === '人民服务空间站 德尔塔'));
  assert(s.routes.some(v => v.targetId === '990416857580' && v.selected));
  assert(s.vehicles.some(v => v.name === 'RSI Aurora Mk2'));
  const wire = JSON.stringify(s);
  assert(!wire.includes('203.0.113.9'));
  assert(!wire.includes('secret chat'));
  assert(!wire.includes('1027844569022'));
  assert.equal(g.snapshot({ enabled: false }).available, false);
  console.log('PASS  Game.log 只读派生、路线/地点/载具与隐私过滤');
} finally {
  g.clearCache();
  fs.rmSync(dir, { recursive: true, force: true });
}
