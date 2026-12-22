// StarBox 桥接 · 配对码横幅
// 由 start-mfd.bat 在桥接启动后调用：从本机 API 取版本与可连接地址，打印配对码并写入「桥接连接信息.txt」。
// 用法： node bridge-banner.js "<app 目录>" "<信息文件>" "<桥接版本>"
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const appDir = process.argv[2];
const infoFile = process.argv[3];
const version = process.argv[4] || '2.0.0V';

function readTrim(p) { try { return String(fs.readFileSync(p, 'utf8')).trim(); } catch (_) { return ''; } }
function get(url) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      let b = '';
      res.on('data', (c) => { b += c; });
      res.on('end', () => resolve(b));
    });
    req.on('error', () => resolve(''));
    req.setTimeout(2000, () => { req.destroy(); resolve(''); });
  });
}

(async () => {
  const code = readTrim(path.join(appDir, '.pairing'));
  const raw = await get('http://127.0.0.1:8787/api/status');
  let j = null;
  try { j = JSON.parse(raw); } catch (_) {}
  const running = !!(j && j.version);
  const ver = (j && j.version) || version;
  let urls = (j && Array.isArray(j.urls)) ? j.urls : [];
  // 去掉 169.254.x.x 这类自动分配的无效地址（手机连不上）
  urls = urls.filter((u) => u && u.url && !/^https?:\/\/169\.254\./.test(u.url));
  // WLAN 排在最前
  urls.sort((a, b) => (String(b.name).toUpperCase().indexOf('WLAN') >= 0 ? 1 : 0) - (String(a.name).toUpperCase().indexOf('WLAN') >= 0 ? 1 : 0));

  const line = '==============================================================';
  const L = [];
  L.push('');
  L.push('  ' + line);
  L.push('        StarBox 桥接 v' + ver + '  ·  已在后台运行（无窗口 / 不在任务栏显示）');
  L.push('  ' + line);
  L.push('');
  L.push('        配对码 PAIRING CODE :    ' + (code || '（未找到，请检查 app\\.pairing）'));
  L.push('');
  if (urls.length) {
    L.push('        手机 / 平板 / 电脑可连接的地址（需在同一 Wi-Fi 或热点）：');
    for (const u of urls) {
      const nm = String(u.name || '').trim();
      L.push('            ' + nm + '  :  ' + u.url);
    }
  } else {
    L.push('        （暂时没取到可用地址：请确认电脑已连上 Wi-Fi / 已开热点，然后重新双击本脚本）');
  }
  L.push('');
  L.push('  --------------------------------------------------------------');
  L.push('    1. 手机 App 或网页版「游戏连接」里填上面的配对码；地址一般会自动发现，');
  L.push('       连不上时手动填上面任一 http 地址。');
  L.push('    2. 电脑端 StarBox.exe 会自动读取配对码，无需手动填写。');
  L.push('    3. 支持多端同时连接：手机、平板、电脑可以一起连、互不影响。');
  L.push('    4. 本窗口按任意键即可隐藏，桥接会继续在后台运行；');
  L.push('       想再次查看配对码：双击「查看配对码.bat」');
  L.push('       想停止桥接：双击「停止桥接.bat」');
  L.push('  ' + line);
  L.push('');
  process.stdout.write(L.join('\n'));

  // 写「桥接连接信息.txt」，窗口隐藏后随时可查
  if (infoFile) {
    const F = [];
    F.push('StarBox 桥接 v' + ver + (running ? ' · 后台运行中（无窗口 / 不在任务栏显示）' : ' · 当前未运行'));
    F.push('生成时间：' + new Date().toLocaleString('zh-CN', { hour12: false }));
    F.push('');
    F.push('配对码 PAIRING CODE :  ' + (code || '（未找到）'));
    F.push('');
    F.push('可连接的地址（手机与电脑在同一 Wi-Fi / 热点）：');
    if (urls.length) { for (const u of urls) F.push('    ' + String(u.name || '').trim() + ' : ' + u.url); }
    else F.push('    （未取到地址）');
    F.push('');
    F.push('使用方法：');
    F.push('  1. 手机 App / 网页「游戏连接」里填配对码，地址一般会自动发现。');
    F.push('  2. 电脑端 StarBox.exe 会自动读取配对码，无需手动填写。');
    F.push('  3. 支持多端同时连接：手机、平板、电脑可以同时使用。');
    F.push('  4. 停止桥接：双击「停止桥接.bat」。');
    try { fs.writeFileSync(infoFile, F.join('\r\n') + '\r\n', 'utf8'); } catch (_) {}
  }
})();