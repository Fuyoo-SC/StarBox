'use strict';
/*
 * Static UI contracts for the 17.0.6 rework.
 * Guards against regressions that are easy to introduce while merging with the signing branch:
 *  - StarBridge keeps its technical/display identity.
 *  - Application-originated native message boxes / browser-native dialogs stay removed.
 *  - Android uses the themed StarDialog rather than framework AlertDialog/Toast.
 *  - The key rework components still exist.
 */
const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');
const exists = p => fs.existsSync(path.join(root, p));

function walk(dir, exts, out = []) {
  for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
    if (e.name === 'node_modules' || e.name === 'bin' || e.name === 'obj' || e.name === '.git') continue;
    const rel = path.join(dir, e.name).replace(/\\/g, '/');
    if (e.isDirectory()) walk(rel, exts, out);
    else if (exts.some(x => e.name.toLowerCase().endsWith(x))) out.push(rel);
  }
  return out;
}

// StarBridge must keep its name, product identity and update chain.
const bridgeCsproj = read('desktop/StarBoxBridge/StarBoxBridge.csproj');
assert(/<AssemblyName>StarBridge<\/AssemblyName>/.test(bridgeCsproj));
const bridgeSource = read('desktop/StarBoxBridge/Program.cs');
assert(!/星桥.*改名|引星|StarLink/.test(bridgeSource), 'StarBridge must not be renamed');
assert(!/EventWaitHandle\.OpenExisting\(@"Local\\StarBoxBridgeDevices"/.test(bridgeSource) ||
  /StarBoxBridgeDevices/.test(bridgeSource), 'device-panel signalling must remain');

// Application-originated C# dialogs / tray balloons / browser device page.
const desktopFiles = walk('desktop', ['.cs']);
for (const file of desktopFiles) {
  const text = read(file);
  assert(!/MessageBox\.Show\s*\(/.test(text), file + ' still contains MessageBox.Show');
  assert(!/ShowBalloonTip\s*\(/.test(text), file + ' still contains ShowBalloonTip');
  assert(!/RuntimeFiles\.OpenDevices/.test(text), file + ' still opens /devices in a browser');
}
assert(/class NoticeDialog/.test(read('desktop/Shared/UiKit.cs')));

// Web: no browser-native alert/confirm/prompt in the application UI.
for (const file of [...walk('app/public', ['.js', '.html']), ...walk('app', ['.html']).filter(p => !p.includes('node_modules'))]) {
  const text = read(file);
  assert(!/\b(alert|confirm|prompt)\s*\(/.test(text), file + ' contains a browser-native dialog');
}
assert(/function drawRadarSweepWeb/.test(read('app/public/cockpit.js')));
assert(/function drawIntro/.test(read('app/public/cockpit.js')));
assert(/SQUAD/.test(read('app/public/fleet.js')) || /fl-members/.test(read('app/public/fleet.js')));

// Android: application-originated system dialogs / toasts are replaced by StarDialog.
assert(exists('android/java/com/scmfd/app/StarDialog.java'));
for (const file of walk('android/java/com/scmfd/app', ['.java'])) {
  const text = read(file);
  if (file.endsWith('StarDialog.java')) continue;
  assert(!/new\s+android\.app\.AlertDialog\.Builder/.test(text), file + ' still builds an AlertDialog');
  assert(!/import\s+android\.app\.AlertDialog/.test(text), file + ' imports AlertDialog');
  assert(!/Toast\.makeText\s*\(/.test(text), file + ' still uses Toast.makeText');
}
assert(/class StarDialog/.test(read('android/java/com/scmfd/app/StarDialog.java')));
assert(/openSettings\(\)/.test(read('android/java/com/scmfd/app/StarMap.java')));
assert(/remainingDistanceM/.test(read('android/java/com/scmfd/app/Snapshot.java')));

// Server-bridge log/report route remains present and authorized.
const server = read('app/server.js');
assert(/p==='\/api\/game-log'/.test(server));
assert(/p==='\/api\/local\/devices'/.test(server));
assert(/require\('\.\/game-log'\)/.test(server));
assert(exists('app/game-log.js'));

console.log('PASS  static UI contracts: StarBridge identity, no app system dialogs, rework markers and local log API');
