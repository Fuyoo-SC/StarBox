'use strict';
/*
 * StarBox 自绘色盘（theme-picker）端到端验证。
 * 使用本机 Edge/Chrome headless + DevTools 协议（不依赖 puppeteer/playwright），
 * 打开独立测试页 tests/theme-picker-demo.html，真实鼠标拖拽 / 键盘输入 / 点击，
 * 校验回调、界面预览（主/副双色实时绘制）与 DOM 状态，并输出截图到
 * ../shots/theme-picker-frame-*.png（同时覆盖旧的 theme-picker-*.png 文件名）。
 *
 *   node tests/theme-picker-e2e.cjs
 *   EDGE_PATH=... node tests/theme-picker-e2e.cjs
 *
 * 不启动任何常驻服务；结束时关闭浏览器并清理临时用户目录。
 */
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const net = require('node:net');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = path.resolve(ROOT, '..', 'shots');
const DEMO = pathToFileURL(path.join(__dirname, 'theme-picker-demo.html')).href;

const BROWSERS = [
  process.env.EDGE_PATH,
  'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe',
  'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe',
  'C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe'
].filter(Boolean);

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
let passed = 0;
function check(condition, message, detail) {
  if (!condition) throw new Error('FAIL  ' + message + (detail !== undefined ? ' :: ' + JSON.stringify(detail) : ''));
  passed++;
  console.log('PASS  ' + message);
}

function freePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

async function waitHttp(url, timeoutMs) {
  const end = Date.now() + timeoutMs;
  let lastErr;
  while (Date.now() < end) {
    try {
      const r = await fetch(url);
      if (r.ok) return await r.json();
    } catch (err) { lastErr = err; }
    await sleep(120);
  }
  throw new Error('browser devtools endpoint not ready: ' + (lastErr && lastErr.message));
}

class CDP {
  constructor(url) {
    this.url = url;
    this.nextId = 0;
    this.pending = new Map();
    this.waiters = [];
  }
  async connect() {
    this.ws = new WebSocket(this.url);
    await new Promise((resolve, reject) => {
      this.ws.addEventListener('open', resolve, { once: true });
      this.ws.addEventListener('error', () => reject(new Error('websocket connect failed')), { once: true });
    });
    this.ws.addEventListener('message', event => {
      let msg;
      try { msg = JSON.parse(String(event.data)); } catch { return; }
      if (msg.id && this.pending.has(msg.id)) {
        const { resolve, reject, timer } = this.pending.get(msg.id);
        this.pending.delete(msg.id);
        clearTimeout(timer);
        if (msg.error) reject(new Error('CDP ' + (msg.error.message || 'error') + (msg.error.data ? ' :: ' + msg.error.data : '')));
        else resolve(msg.result);
      } else if (msg.method) {
        for (let i = this.waiters.length - 1; i >= 0; i--) {
          const w = this.waiters[i];
          if (w.method === msg.method) {
            this.waiters.splice(i, 1);
            clearTimeout(w.timer);
            w.resolve(msg.params);
          }
        }
      }
    });
  }
  send(method, params) {
    const id = ++this.nextId;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        if (this.pending.delete(id)) reject(new Error('CDP timeout: ' + method));
      }, 20000);
      this.pending.set(id, { resolve, reject, timer });
      this.ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  waitFor(method, timeoutMs = 15000) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        const idx = this.waiters.findIndex(w => w.resolve === resolve);
        if (idx >= 0) this.waiters.splice(idx, 1);
        reject(new Error('CDP event timeout: ' + method));
      }, timeoutMs);
      this.waiters.push({ method, resolve, timer });
    });
  }
  close() { try { this.ws.close(); } catch { /* ignore */ } }
}

async function main() {
  const browser = BROWSERS.find(p => fs.existsSync(p));
  assert.ok(browser, '找不到 Edge/Chrome 可执行文件，请设置 EDGE_PATH');
  fs.mkdirSync(SHOTS, { recursive: true });
  console.log('browser: ' + browser);
  console.log('demo:    ' + DEMO);

  const port = await freePort();
  const profile = fs.mkdtempSync(path.join(os.tmpdir(), 'sb-theme-picker-'));
  const args = [
    '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-first-run', '--no-default-browser-check',
    '--disable-extensions', '--disable-background-networking', '--disable-component-update', '--disable-sync',
    '--disable-features=Translate,msEdgeCollections,msEdgeShopping', '--force-device-scale-factor=1',
    '--remote-debugging-port=' + port, '--remote-allow-origins=*',
    '--user-data-dir=' + profile, '--window-size=1280,720', 'about:blank'
  ];
  const child = spawn(browser, args, { stdio: 'ignore', windowsHide: true });
  let cdp = null;
  try {
    const version = await waitHttp('http://127.0.0.1:' + port + '/json/version', 20000);
    let pageInfo = null;
    for (let i = 0; i < 60 && !pageInfo; i++) {
      const list = await waitHttp('http://127.0.0.1:' + port + '/json/list', 5000);
      pageInfo = (Array.isArray(list) ? list : []).find(t => t.type === 'page' && t.webSocketDebuggerUrl);
      if (!pageInfo) await sleep(150);
    }
    assert.ok(pageInfo, '未找到可用的页面调试目标');
    cdp = new CDP(pageInfo.webSocketDebuggerUrl);
    await cdp.connect();
    await cdp.send('Page.enable');
    await cdp.send('Runtime.enable');
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
      source: "window.__nativeDialogs=0;['alert','confirm','prompt'].forEach(function(k){try{window[k]=function(){window.__nativeDialogs++;};}catch(e){}});"
    });

    const evaluate = async expression => {
      const res = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true, userGesture: true });
      if (res.exceptionDetails) {
        const d = res.exceptionDetails.exception && (res.exceptionDetails.exception.description || res.exceptionDetails.exception.value);
        throw new Error('页面脚本异常: ' + (d || res.exceptionDetails.text) + '\n  expression: ' + expression.slice(0, 200));
      }
      return res.result ? res.result.value : undefined;
    };
    const viewport = async (width, height) => {
      await cdp.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false, screenWidth: width, screenHeight: height });
      await sleep(260);
    };
    const shot = async (name, legacyName) => {
      const { data } = await cdp.send('Page.captureScreenshot', { format: 'png', fromSurface: true, captureBeyondViewport: false });
      const file = path.join(SHOTS, name);
      const buf = Buffer.from(data, 'base64');
      fs.writeFileSync(file, buf);
      console.log('shot  ' + file + ' (' + fs.statSync(file).size + ' bytes)');
      if (legacyName) fs.writeFileSync(path.join(SHOTS, legacyName), buf);
    };
    const waitLoaded = async () => {
      for (let i = 0; i < 100; i++) {
        const ready = await evaluate('document.readyState');
        if (ready === 'complete') return;
        await sleep(80);
      }
      throw new Error('页面加载超时');
    };
    const mouse = async (type, x, y, buttons) => {
      await cdp.send('Input.dispatchMouseEvent', { type, x, y, button: type === 'mouseMoved' ? (buttons ? 'left' : 'none') : 'left', buttons: buttons || 0, clickCount: type === 'mouseMoved' ? 0 : 1 });
    };
    const clickAt = async (x, y) => {
      await mouse('mouseMoved', x, y, 0);
      await mouse('mousePressed', x, y, 1);
      await mouse('mouseReleased', x, y, 0);
    };
    const drag = async points => {
      const p0 = points[0];
      await mouse('mouseMoved', p0.x, p0.y, 0);
      await mouse('mousePressed', p0.x, p0.y, 1);
      for (const p of points.slice(1)) { await mouse('mouseMoved', p.x, p.y, 1); await sleep(25); }
      const last = points[points.length - 1];
      await mouse('mouseReleased', last.x, last.y, 0);
    };
    const touchDrag = async points => {
      const tp = p => ({ x: p.x, y: p.y, id: 1, radiusX: 4, radiusY: 4, force: 1 });
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [tp(points[0])] });
      for (const p of points.slice(1)) {
        await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [tp(p)] });
        await sleep(35);
      }
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    };
    const rectOf = async selector => evaluate(`(function(){var e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;var r=e.getBoundingClientRect();return {x:r.left,y:r.top,w:r.width,h:r.height,cx:r.left+r.width/2,cy:r.top+r.height/2};})()`);
    const clickSel = async selector => {
      const r = await rectOf(selector);
      assert.ok(r, '找不到元素 ' + selector);
      await clickAt(r.cx, r.cy);
      return r;
    };
    const pressKey = async (key, code, vk) => {
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
      await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    };
    const snap = async () => evaluate(`(function(){
      var root=document.getElementById('sbThemePicker');
      if(!root) return {built:false};
      var panel=root.querySelector('.sb-tp-panel');
      var frame=root.querySelector('.sb-tp-frame');
      var scroller=root.querySelector('#sbTpScroll');
      var canvas=root.querySelector('#sbTpCanvas');
      var cs=getComputedStyle(root);
      var rr=root.getBoundingClientRect();
      var pr=panel.getBoundingClientRect();
      var fr=frame.getBoundingClientRect();
      var cr=canvas.getBoundingClientRect();
      var pressed=root.querySelector('.sb-tp-preset[aria-pressed="true"]');
      var active=document.activeElement;
      return {
        built:true, open:window.SBThemePicker.isOpen(), hidden:root.hidden,
        rootZ:cs.zIndex, rootPosition:cs.position, rootDisplay:cs.display,
        rootRect:{x:rr.left,y:rr.top,w:rr.width,h:rr.height},
        panelRect:{x:pr.left,y:pr.top,w:pr.width,h:pr.height,right:pr.right,bottom:pr.bottom},
        frameRect:{x:fr.left,y:fr.top,w:fr.width,h:fr.height,right:fr.right,bottom:fr.bottom},
        frameScroll:scroller.scrollHeight>scroller.clientHeight+1, frameScrollBy:scroller.scrollHeight-scroller.clientHeight,
        canvasSize:{w:canvas.clientWidth,h:canvas.clientHeight},
        title:root.querySelector('#sbTpTitle').textContent,
        sub:root.querySelector('#sbTpSubEn').textContent,
        slot:root.querySelector('#sbTpSlot').textContent,
        hexInput:root.querySelector('#sbTpHex').value,
        nowHex:root.querySelector('#sbTpNowHex').textContent,
        swatchBg:getComputedStyle(root.querySelector('#sbTpSwatch')).backgroundColor,
        hue:root.querySelector('#sbTpHue').textContent,
        sat:root.querySelector('#sbTpSat').textContent,
        val:root.querySelector('#sbTpVal').textContent,
        hint:root.querySelector('#sbTpHint').textContent,
        hintErr:root.querySelector('#sbTpHint').classList.contains('is-err'),
        invalid:root.querySelector('#sbTpHexWrap').classList.contains('is-invalid'),
        pressed:pressed?pressed.getAttribute('data-color'):null,
        presets:Array.prototype.map.call(root.querySelectorAll('.sb-tp-preset'),function(b){return b.getAttribute('data-color');}),
        activeId:active?(active.id||active.tagName):null,
        nativeColorInputs:document.querySelectorAll('input[type="color"]').length,
        nativeDialogs:window.__nativeDialogs,
        pv:(function(){
          var sc=root.querySelector('#sbTpScreen');
          var pv=root.querySelector('#sbTpPreview');
          var r=pv.getBoundingClientRect();
          var ed=root.querySelector('.sb-tp-pvitem.is-editing');
          return {
            w:r.width,h:r.height,x:r.left,y:r.top,right:r.right,bottom:r.bottom,
            primary:root.querySelector('#sbTpPvPrimary').textContent,
            secondary:root.querySelector('#sbTpPvSecondary').textContent,
            editing:ed?ed.getAttribute('data-slot'):null,
            dataPrimary:sc.getAttribute('data-primary'),
            dataSecondary:sc.getAttribute('data-secondary'),
            title:root.querySelector('#sbTpPvTitle').textContent,
            rolePrimary:root.querySelector('#sbTpPvItemPrimary .sb-tp-pvrole').textContent,
            roleSecondary:root.querySelector('#sbTpPvItemSecondary .sb-tp-pvrole').textContent
          };
        })(),
        demo:{
          committed:JSON.parse(JSON.stringify(window.__demo.committed)),
          preview:JSON.parse(JSON.stringify(window.__demo.preview)),
          lastPreview:window.__demo.lastPreview, lastCommit:window.__demo.lastCommit, lastCancel:window.__demo.lastCancel,
          events:window.__demo.events.slice(-6), canvasClicks:window.__demo.canvasClicks,
          hudEvent:document.getElementById('hudEvent').textContent,
          hudPreview:document.getElementById('hudPreview').textContent,
          hudCommitted:document.getElementById('hudCommitted').textContent,
          dotPrimary:getComputedStyle(document.getElementById('dotPrimary')).backgroundColor
        }
      };
    })()`);
    const elCenterInView = async selector => evaluate(`(function(){var e=document.querySelector(${JSON.stringify(selector)});if(!e)return null;var r=e.getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2,w:r.width,h:r.height,top:r.top,bottom:r.bottom};})()`);
    // 统计界面预览画布中与指定主题色一致的像素数（用于证明预览确实用三色实时绘制，而非静态小色块）
    // 17.0.6-Alpha1261231_3：背景色（primary）不直接出现在预览里 —— 预览底色 = 所选背景色的派生值
    // （同 theme-picker previewPalette：深色底向黑压 80%，感知亮度 > 0.62 的浅色底向白提亮 55%）
    const derivedBg = hex => {
      const c = parseInt(hex.slice(1), 16), r = (c >> 16) & 255, g = (c >> 8) & 255, b = c & 255;
      const light = (r * 0.2126 + g * 0.7152 + b * 0.0722) / 255 > 0.62;
      const t = light ? 0.55 : 0.8, w = light ? 255 : 0;               // mix(picked, target, t)
      const f = v => Math.round(v * (1 - t) + w * t).toString(16).padStart(2, '0').toUpperCase();
      return '#' + f(r) + f(g) + f(b);
    };
    const countPreviewColor = async (hex, tol = 3) => evaluate(`(function(){
      var cv=document.getElementById('sbTpPreview'); if(!cv) return -1;
      var d=cv.getContext('2d').getImageData(0,0,cv.width,cv.height).data;
      var c=parseInt(${JSON.stringify(hex)}.slice(1),16), r=(c>>16)&255, g=(c>>8)&255, b=c&255, n=0;
      for(var i=0;i<d.length;i+=4){ if(d[i+3]>200 && Math.abs(d[i]-r)<=${tol} && Math.abs(d[i+1]-g)<=${tol} && Math.abs(d[i+2]-b)<=${tol}) n++; }
      return n;
    })()`);

    // ---------------------------------------------------------------- 载入
    console.log('\n== 1. 载入测试页 ==');
    const loaded = cdp.waitFor('Page.loadEventFired');
    await cdp.send('Page.navigate', { url: DEMO });
    await loaded;
    await viewport(1280, 720);
    await waitLoaded();
    await sleep(250);

    const api = await evaluate(`({open:typeof SBThemePicker.open,close:typeof SBThemePicker.close,isOpen:typeof SBThemePicker.isOpen,open0:SBThemePicker.isOpen(),defaults:SBThemePicker.defaults,presets:SBThemePicker.presets.map(function(p){return p.hex;})})`);
    check(api.open === 'function' && api.close === 'function' && api.isOpen === 'function', 'window.SBThemePicker = { open, close, isOpen } 已暴露');
    check(api.open0 === false, '初始 isOpen() === false');
    check(api.presets.length === 10 && api.defaults.primary === '#0B1A2B' && api.defaults.secondary === '#7FD8FF' && api.defaults.tertiary === '#FFC24D', '10 个常用预设与默认色（背景色 / 强调色 / 点缀色）就绪', api);
    check(await evaluate(`document.getElementById('sbThemePicker') === null`), '色盘 DOM 采用懒构建（未打开前不插入页面）');
    check(await evaluate(`document.getElementById('demoCanvas') instanceof HTMLCanvasElement`), '底层为全屏 Canvas 设置页模拟');

    // ------------------------------------------------------------ 初始打开
    console.log('\n== 2. 打开背景色（初始状态） ==');
    const focusBefore = await evaluate(`document.getElementById('btnPrimary').focus(), document.activeElement.id`);
    await clickSel('#btnPrimary');
    await sleep(420);
    let s = await snap();
    check(s.open && s.hidden === false, '点击按钮后色盘打开且浮层可见');
    check(s.title === '背景色' && s.sub === 'BACKGROUND COLOUR' && s.slot === 'SLOT 01', '默认标题 / 英文小标 / SLOT 01 正确', { title: s.title, sub: s.sub, slot: s.slot });
    check(s.hexInput === '#0B1A2B' && s.nowHex === '#0B1A2B' && s.swatchBg === 'rgb(11, 26, 43)', '初始 HEX、当前色文字与色块一致', { input: s.hexInput, now: s.nowHex, bg: s.swatchBg });
    check(s.pressed === null, '默认背景色 #0B1A2B 不对应任何预设（无高亮）', { pressed: s.pressed });
    check(s.presets.length === 10 && ['#7FD8FF', '#35E0D0', '#6C9BFF', '#FFC24D', '#FF8E45', '#FF6B6B', '#B79BFF', '#9FE6A8', '#E8F8FF', '#7FB2C8'].every(c => s.presets.includes(c)), '预设含薄荷/青/天蓝/金/橙/红/紫/绿/白/灰', s.presets);
    check(s.nativeColorInputs === 0, '不存在浏览器原生取色控件 input[type=color]');
    check(Number(s.rootZ) >= 1000 && s.rootPosition === 'fixed', '浮层 fixed 且 z-index 足够高（' + s.rootZ + '）');
    check(s.rootRect.x === 0 && s.rootRect.y === 0 && s.rootRect.w === 1280 && s.rootRect.h === 720, '全屏遮罩铺满 1280×720 视口', s.rootRect);
    const cxErr = Math.abs((s.panelRect.x + s.panelRect.right) / 2 - 640);
    const cyErr = Math.abs((s.panelRect.y + s.panelRect.bottom) / 2 - 360);
    check(cxErr <= 1.5 && cyErr <= 1.5, '面板在视口内水平/垂直居中', { cxErr, cyErr, panel: s.panelRect });
    check(s.panelRect.x >= 0 && s.panelRect.y >= 0 && s.panelRect.right <= 1280 && s.panelRect.bottom <= 720, '面板完整落在 1280×720 内');
    check(!s.frameScroll, '1280×720 下面板无需内部滚动（内容自适应）', { scrollBy: s.frameScrollBy });
    check(s.canvasSize.w === 269, '色盘画布尺寸合理（269px）', s.canvasSize);
    // ---- 界面预览：大尺寸、主副双色、实时绘制 ----
    const pv0Primary = await countPreviewColor(derivedBg('#0B1A2B'));
    const pv0Secondary = await countPreviewColor('#7FD8FF');
    check(s.pv.editing === 'primary' && s.pv.primary === '#0B1A2B' && s.pv.secondary === '#7FD8FF', '界面预览图例：正在编辑背景色，强调色显示当前 #7FD8FF', s.pv);
    check(s.pv.dataPrimary === '#0B1A2B' && s.pv.dataSecondary === '#7FD8FF', '预览数据属性记录当前背景色 / 强调色');
    check(s.pv.title === '编辑 · 背景色', '预览标题标识正在编辑的槽位', s.pv.title);
    check(/底色/.test(s.pv.rolePrimary) && /面板/.test(s.pv.rolePrimary) && /线条/.test(s.pv.rolePrimary) && /中心圈/.test(s.pv.roleSecondary) && /主要 UI/.test(s.pv.roleSecondary), '图例标注三色映射：背景色 → 底色/面板/线条 vs 强调色 → 中心圈/主要 UI', { p: s.pv.rolePrimary, s: s.pv.roleSecondary });
    check(s.pv.w >= 560 && s.pv.w >= s.panelRect.w * 0.44, '界面预览占据面板右侧大区域（' + Math.round(s.pv.w) + '×' + Math.round(s.pv.h) + '，面板宽 ' + Math.round(s.panelRect.w) + '）', { pv: s.pv, panelW: s.panelRect.w });
    check(Math.abs(s.pv.h / s.pv.w - 9 / 16) < 0.02, '界面预览保持 16:9 画幅', { ratio: s.pv.h / s.pv.w });
    check(s.pv.x > s.panelRect.x + s.panelRect.w * 0.45, '界面预览位于面板中部/右侧大区域', { pvX: s.pv.x, panelX: s.panelRect.x, panelW: s.panelRect.w });
    check(pv0Primary >= 30 && pv0Secondary >= 300, '预览实际用背景色的派生底色铺底、用强调色绘制中心/边框（像素校验 ' + pv0Primary + ' / ' + pv0Secondary + '）', { primary: pv0Primary, secondary: pv0Secondary });
    const topEl = await evaluate(`(function(){var e=document.elementFromPoint(640,360);return e&&e.closest('#sbThemePicker')?'picker':'other';})()`);
    check(topEl === 'picker', '视口中心的命中元素属于色盘浮层');
    check(await evaluate(`SBThemePicker.isOpen()===true`), 'isOpen() 为 true');
    await shot('theme-picker-frame-initial.png', 'theme-picker-initial.png');

    // ---------------------------------------------------------- 拖拽选色
    console.log('\n== 3. 鼠标拖拽色相环 + SV 方块 ==');
    const cv = await rectOf('#sbTpCanvas');
    const S = cv.w;
    const cxp = cv.cx, cyp = cv.cy;
    const polar = (angleDeg, radiusRatio) => {
      const a = angleDeg * Math.PI / 180;
      return { x: cxp + Math.cos(a) * S * radiusRatio, y: cyp + Math.sin(a) * S * radiusRatio };
    };
    const ring1 = polar(-70, 0.38); // 色相 20°
    const ring2 = polar(-62, 0.38); // 色相 28°
    const ring3 = polar(-59, 0.38); // 拖拽过程再转 3°
    await drag([
      ring1,
      { x: (ring1.x + ring2.x) / 2, y: (ring1.y + ring2.y) / 2 },
      ring2, ring3
    ]);
    await sleep(160);
    let sHue = await snap();
    check(sHue.open && sHue.nowHex !== '#0B1A2B', '拖动色相环后当前色改变', { from: '#0B1A2B', to: sHue.nowHex });
    check(sHue.hue === '031°', '色相读数跟手（031°）', sHue.hue);
    check(sHue.demo.lastPreview === sHue.nowHex, '拖动时 onPreview 实时回调且与当前色一致', { preview: sHue.demo.lastPreview, now: sHue.nowHex });
    check(sHue.hexInput === sHue.nowHex && /^#[0-9A-F]{6}$/.test(sHue.nowHex), 'HEX 输入框跟随拖拽结果（大写 #RRGGBB）', sHue.hexInput);
    check(sHue.demo.lastCommit === null && sHue.demo.committed.primary === '#0B1A2B', '拖动阶段仅预览，不触发 onCommit、不改已确认色');
    const pvHuePrimary = await countPreviewColor(derivedBg(sHue.nowHex));
    const pvHueOld = await countPreviewColor(derivedBg('#0B1A2B'));
    check(sHue.pv.primary === sHue.nowHex && sHue.pv.dataPrimary === sHue.nowHex && sHue.pv.editing === 'primary', '拖动色相环时界面预览的主色即时切换', { pv: sHue.pv, now: sHue.nowHex });
    check(sHue.pv.secondary === '#7FD8FF' && sHue.pv.dataSecondary === '#7FD8FF', '拖动背景色时预览强调色保持 #7FD8FF 不变', sHue.pv.secondary);
    check(pvHuePrimary >= 30 && pvHueOld < 10, '预览画布派生底色像素随拖拽切换（新底色 ' + pvHuePrimary + ' 像素，旧主色 ' + pvHueOld + ' 像素）', { now: pvHuePrimary, old: pvHueOld });
    // SV：从 (s=.25, v=.5) 拖到 (s=.85, v=.95)
    const svPoint = (sat, val) => {
      const ringW = Math.max(20, S * 0.09);
      const outerR = S * 0.425;
      const innerR = outerR - ringW;
      const gap = Math.max(5, S * 0.022);
      const side = (innerR - gap) * 1.36;
      return { x: cxp - side / 2 + sat * side, y: cyp - side / 2 + (1 - val) * side };
    };
    const svA = svPoint(0.25, 0.5);
    const svB = svPoint(0.85, 0.95);
    await drag([svA, { x: (svA.x + svB.x) / 2, y: (svA.y + svB.y) / 2 }, svB]);
    await sleep(180);
    const sDrag = await snap();
    check(sDrag.open && sDrag.nowHex !== sHue.nowHex, '拖拽 SV 方块后颜色再次改变', { before: sHue.nowHex, after: sDrag.nowHex });
    check(sDrag.sat === '85%' && sDrag.val === '95%', '饱和度/明度读数跟手（85% / 95%）', { sat: sDrag.sat, val: sDrag.val });
    check(sDrag.demo.lastPreview === sDrag.nowHex && sDrag.demo.events.some(e => e.type === 'preview' && e.hex === sDrag.nowHex), 'SV 拖拽同样实时 onPreview');
    check(sDrag.demo.lastCommit === null && sDrag.demo.canvasClicks === 0, '拖拽未穿透到底层画布，也未提前提交');
    check(sDrag.demo.preview.primary === sDrag.nowHex && sDrag.demo.hudPreview === sDrag.nowHex, '演示页预览状态收到拖拽色', { preview: sDrag.demo.preview.primary, hud: sDrag.demo.hudPreview });
    const pvDragPrimary = await countPreviewColor(derivedBg(sDrag.nowHex));
    const pvDragOld = await countPreviewColor(derivedBg(sHue.nowHex));
    check(sDrag.pv.primary === sDrag.nowHex && sDrag.pv.dataPrimary === sDrag.nowHex && sDrag.pv.secondary === '#7FD8FF', '拖拽 SV 时界面预览同步更新背景色、强调色不变', { pv: sDrag.pv });
    check(pvDragPrimary >= 30 && pvDragOld < 10, 'SV 拖拽后预览仅保留最新派生底色（' + pvDragPrimary + ' 像素）', { now: pvDragPrimary, old: pvDragOld });
    await shot('theme-picker-frame-drag.png', 'theme-picker-drag.png');

    // ------------------------------------------------------------ HEX 输入
    console.log('\n== 4. 键盘输入 HEX（合法实时 / 非法拦截） ==');
    const inputRect = await rectOf('#sbTpHex');
    await clickAt(inputRect.cx, inputRect.cy);
    await sleep(90);
    await evaluate(`document.getElementById('sbTpHex').select()`);
    await cdp.send('Input.insertText', { text: '#FF5CA8' });
    await sleep(160);
    let sHex = await snap();
    check(sHex.nowHex === '#FF5CA8' && sHex.hexInput === '#FF5CA8', '键盘输入合法 #FF5CA8 后当前色即时更新', { input: sHex.hexInput, now: sHex.nowHex });
    check(sHex.swatchBg === 'rgb(255, 92, 168)' && sHex.demo.lastPreview === '#FF5CA8', '输入合法色触发 onPreview 且色块同步', { bg: sHex.swatchBg, preview: sHex.demo.lastPreview });
    check(sHex.pressed === null && sHex.hue !== sDrag.hue, '输入色不匹配任何预设，色相环游标同步移动', { pressed: sHex.pressed, hue: sHex.hue });
    check(sHex.activeId === 'sbTpHex' && !sHex.invalid, 'HEX 输入框持有焦点且状态正常');
    const pvHexPrimary = await countPreviewColor(derivedBg('#FF5CA8'));
    const pvHexOld = await countPreviewColor(derivedBg(sDrag.nowHex));
    check(sHex.pv.primary === '#FF5CA8' && sHex.pv.dataPrimary === '#FF5CA8' && sHex.pv.editing === 'primary', 'HEX 输入时界面预览背景色即时更新为 #FF5CA8', sHex.pv);
    check(pvHexPrimary >= 30 && pvHexOld < 10, 'HEX 输入后预览画布重绘为新背景色的派生底色（' + pvHexPrimary + ' 像素）', { now: pvHexPrimary, old: pvHexOld });
    await shot('theme-picker-frame-hex.png', 'theme-picker-hex.png');

    // 非法输入
    await evaluate(`document.getElementById('sbTpHex').select()`);
    await cdp.send('Input.insertText', { text: 'zzzzzz' });
    await sleep(110);
    let sBad = await snap();
    check(sBad.invalid && sBad.hintErr && /色值无效/.test(sBad.hint), '非法 HEX 标红并提示格式错误', { invalid: sBad.invalid, hint: sBad.hint });
    check(sBad.nowHex === '#FF5CA8', '非法输入不改变当前色');
    check(sBad.pv.primary === '#FF5CA8' && (await countPreviewColor(derivedBg('#FF5CA8'))) >= 30, '非法 HEX 不影响界面预览（仍为 #FF5CA8）', sBad.pv.primary);
    await pressKey('Enter', 'Enter', 13);
    await sleep(160);
    let sBadEnter = await snap();
    check(sBadEnter.open === true && sBadEnter.demo.lastCommit === null && sBadEnter.activeId === 'sbTpHex', '非法 HEX 下回车不会提交，色盘保持打开');
    // 恢复合法值
    await evaluate(`document.getElementById('sbTpHex').select()`);
    await cdp.send('Input.insertText', { text: '#FF5CA8' });
    await sleep(150);
    let sHex2 = await snap();
    check(!sHex2.invalid && sHex2.nowHex === '#FF5CA8' && sHex2.hintErr === false, '重新输入合法 HEX 后错误状态清除');

    // -------------------------------------------------------------- 确定
    console.log('\n== 5. 点击「确定」提交 ==');
    await clickSel('#sbTpOk');
    await sleep(300);
    let sCommit = await snap();
    check(sCommit.open === false && sCommit.hidden === true, '确定后色盘关闭');
    check(sCommit.demo.lastCommit === '#FF5CA8', 'onCommit 收到最终色 #FF5CA8', sCommit.demo.lastCommit);
    check(sCommit.demo.committed.primary === '#FF5CA8' && sCommit.demo.preview.primary === null, '演示页已确认色更新、预览态清空');
    check(sCommit.demo.dotPrimary === 'rgb(255, 92, 168)' && /#FF5CA8/.test(sCommit.demo.hudCommitted), '确认后页面主题色块与 HUD 同步变化', { dot: sCommit.demo.dotPrimary, hud: sCommit.demo.hudCommitted });
    check(sCommit.demo.hudEvent === 'commit #FF5CA8', 'HUD 记录 commit 事件');
    check(sCommit.demo.events.some(e => e.type === 'commit' && e.hex === '#FF5CA8'), '事件序列含 commit');
    await shot('theme-picker-frame-committed.png', 'theme-picker-committed.png');

    // ---------------------------------------------- 强调色 + 预设 + Esc
    console.log('\n== 6. 强调色：预设预览 + Esc 取消 ==');
    await clickSel('#btnSecondary');
    await sleep(380);
    let sSec = await snap();
    check(sSec.open && sSec.title === '强调色' && sSec.sub === 'ACCENT COLOUR' && sSec.slot === 'SLOT 02', '强调色标题 / 英文小标 / SLOT 02 正确');
    check(sSec.hexInput === '#7FD8FF' && sSec.pressed === '#7FD8FF', '强调色初始值 #7FD8FF 且「薄荷」预设高亮', { input: sSec.hexInput, pressed: sSec.pressed });
    check(sSec.pv.editing === 'secondary' && sSec.pv.title === '编辑 · 强调色', '强调色会话中预览高亮强调色图例', { editing: sSec.pv.editing, title: sSec.pv.title });
    check(sSec.pv.primary === '#FF5CA8' && sSec.pv.secondary === '#7FD8FF' && sSec.pv.dataPrimary === '#FF5CA8' && sSec.pv.dataSecondary === '#7FD8FF', '预览同时使用已确认背景色 #FF5CA8 与当前强调色 #7FD8FF', sSec.pv);
    const pvSecPrimary0 = await countPreviewColor(derivedBg('#FF5CA8'));
    const pvSecSecondary0 = await countPreviewColor('#7FD8FF');
    check(pvSecPrimary0 >= 30 && pvSecSecondary0 >= 300, '预览画布渲染已确认背景色 #FF5CA8 的派生底色与强调色 #7FD8FF（' + pvSecPrimary0 + ' / ' + pvSecSecondary0 + ' 像素）', { primary: pvSecPrimary0, secondary: pvSecSecondary0 });
    const redPreset = await rectOf('.sb-tp-preset[data-color="#FF6B6B"]');
    await clickAt(redPreset.cx, redPreset.cy);
    await sleep(160);
    let sPreset = await snap();
    check(sPreset.nowHex === '#FF6B6B' && sPreset.hexInput === '#FF6B6B' && sPreset.pressed === '#FF6B6B', '点击预设「红」更新当前色与输入框并高亮', { now: sPreset.nowHex, pressed: sPreset.pressed });
    check(sPreset.demo.lastPreview === '#FF6B6B' && sPreset.demo.preview.secondary === '#FF6B6B' && sPreset.open, '预设点击触发 onPreview 且保持打开', { open: sPreset.open, lastPreview: sPreset.demo.lastPreview, preview: sPreset.demo.preview, events: sPreset.demo.events });
    const pvPresetSecondary = await countPreviewColor('#FF6B6B');
    const pvPresetOld = await countPreviewColor('#7FD8FF');
    const pvPresetPrimary = await countPreviewColor(derivedBg('#FF5CA8'));
    check(sPreset.pv.secondary === '#FF6B6B' && sPreset.pv.dataSecondary === '#FF6B6B' && sPreset.pv.editing === 'secondary', '点击预设「红」时界面预览强调色即时变为 #FF6B6B', sPreset.pv);
    check(sPreset.pv.primary === '#FF5CA8' && pvPresetPrimary >= 30, '改强调色时预览背景色保持 #FF5CA8 不变（' + pvPresetPrimary + ' 像素）', { pv: sPreset.pv.primary, pixels: pvPresetPrimary });
    check(pvPresetSecondary >= 300 && pvPresetOld < 10, '预览强调色像素即时切换（新强调色 ' + pvPresetSecondary + ' 像素，旧强调色 ' + pvPresetOld + ' 像素）', { now: pvPresetSecondary, old: pvPresetOld });
    await shot('theme-picker-frame-secondary.png');
    await pressKey('Escape', 'Escape', 27);
    await sleep(220);
    let sEsc = await snap();
    check(sEsc.open === false && sEsc.hidden === true, 'Esc 关闭色盘');
    check(sEsc.demo.lastCancel === '#7FD8FF' && sEsc.demo.committed.secondary === '#7FD8FF', 'Esc 回调 onCancel(初始色 #7FD8FF)，不提交预设预览色', { cancel: sEsc.demo.lastCancel, committed: sEsc.demo.committed.secondary });
    check(sEsc.demo.lastCommit === '#FF5CA8' && sEsc.demo.preview.secondary === null, '取消后预览态清空，背景色提交值未被影响');
    check(sEsc.demo.hudEvent === 'cancel → #7FD8FF', 'HUD 记录 cancel 事件', sEsc.demo.hudEvent);

    // ----------------------------------------------- 遮罩取消 + 焦点恢复
    console.log('\n== 7. 点击遮罩取消 / 不穿透 / 焦点恢复 ==');
    await clickSel('#btnPrimary');
    await sleep(380);
    const beforeBackdrop = await snap();
    await clickAt(1200, 700);
    await sleep(220);
    let sBackdrop = await snap();
    check(sBackdrop.open === false && sBackdrop.hidden === true, '点击遮罩空白处关闭色盘');
    check(sBackdrop.demo.lastCancel === '#FF5CA8' && sBackdrop.demo.committed.primary === '#FF5CA8', '遮罩取消回调初始色且不入库', { cancel: sBackdrop.demo.lastCancel });
    check(sBackdrop.demo.canvasClicks === beforeBackdrop.demo.canvasClicks, '遮罩点击未穿透到底层画布', { before: beforeBackdrop.demo.canvasClicks, after: sBackdrop.demo.canvasClicks });
    check(sBackdrop.activeId === 'btnPrimary', '关闭后焦点还原到打开前的按钮', { active: sBackdrop.activeId });

    // ------------------------------------------------- 恢复默认 + 关闭按钮
    console.log('\n== 8. 恢复默认 + 关闭按钮取消 ==');
    await clickSel('#btnPrimary');
    await sleep(360);
    await clickSel('#sbTpReset');
    await sleep(160);
    let sReset = await snap();
    check(sReset.open && sReset.nowHex === '#0B1A2B' && sReset.hexInput === '#0B1A2B' && sReset.pressed === null, '「恢复默认」回到默认背景色 #0B1A2B（无对应预设）', { now: sReset.nowHex, pressed: sReset.pressed });
    check(sReset.demo.preview.primary === '#0B1A2B' && sReset.demo.lastPreview === '#0B1A2B' && sReset.demo.committed.primary === '#FF5CA8', '恢复默认仅预览，不直接改写已确认色', { preview: sReset.demo.preview.primary, committed: sReset.demo.committed.primary });
    const pvResetPrimary = await countPreviewColor(derivedBg('#0B1A2B'));
    const pvResetOld = await countPreviewColor(derivedBg('#FF5CA8'));
    check(sReset.pv.primary === '#0B1A2B' && sReset.pv.dataPrimary === '#0B1A2B' && sReset.pv.editing === 'primary', '「恢复默认」时界面预览背景色即时变为 #0B1A2B', sReset.pv);
    check(pvResetPrimary >= 30 && pvResetOld < 10, '恢复默认后预览画布重绘为默认背景色的派生底色（' + pvResetPrimary + ' 像素）', { now: pvResetPrimary, old: pvResetOld });
    await clickSel('#sbTpClose');
    await sleep(220);
    let sX = await snap();
    check(sX.open === false && sX.demo.lastCancel === '#FF5CA8' && sX.demo.committed.primary === '#FF5CA8' && sX.demo.preview.primary === null, '右上角关闭按钮按取消处理并还原预览');

    // ------------------------------------------------------- API 直接调用
    console.log('\n== 9. API 直接调用：close() / 重复 open / title / 3 位色 / 缺省值 ==');
    const apiFlow = await evaluate(`(async function(){
      var out={};
      window.__tp = {preview:[],commit:[],cancel:[]};
      SBThemePicker.open({slot:'primary', value:'#abc', title:'强调色', subtitle:'ACCENT COLOUR', onPreview:function(h){__tp.preview.push(h)}, onCommit:function(h){__tp.commit.push(h)}, onCancel:function(h){__tp.cancel.push(h)}});
      out.openA=SBThemePicker.isOpen();
      out.a={title:document.querySelector('#sbTpTitle').textContent,sub:document.querySelector('#sbTpSubEn').textContent,input:document.querySelector('#sbTpHex').value,now:document.querySelector('#sbTpNowHex').textContent};
      await new Promise(function(r){setTimeout(r,40)});
      SBThemePicker.open({slot:'secondary', value:'not-a-color', onPreview:function(){}, onCommit:function(){}, onCancel:function(h){__tp.cancel.push('B:'+h)}});
      out.openB=SBThemePicker.isOpen();
      out.b={title:document.querySelector('#sbTpTitle').textContent,input:document.querySelector('#sbTpHex').value,now:document.querySelector('#sbTpNowHex').textContent};
      out.cancelAfterReopen=__tp.cancel.slice();
      SBThemePicker.close();
      out.closed=SBThemePicker.isOpen();
      out.cancelAfterClose=__tp.cancel.slice();
      out.commit=__tp.commit.slice();
      out.hidden=document.getElementById('sbThemePicker').hidden;
      out.nativeDialogs=window.__nativeDialogs;
      return out;
    })()`);
    check(apiFlow.openA === true && apiFlow.a.title === '强调色' && apiFlow.a.sub === 'ACCENT COLOUR' && apiFlow.a.input === '#AABBCC' && apiFlow.a.now === '#AABBCC', 'open() 支持自定义 title/subtitle、3 位色归一化为 #AABBCC', apiFlow.a);
    check(apiFlow.openB === true && apiFlow.b.title === '强调色' && apiFlow.b.input === '#7FD8FF' && apiFlow.b.now === '#7FD8FF', '重复 open() 打开新会话，非法 value 回落强调色默认 #7FD8FF', apiFlow.b);
    check(JSON.stringify(apiFlow.cancelAfterReopen) === JSON.stringify(['#AABBCC']), '重复 open() 先以初始色取消上一会话', apiFlow.cancelAfterReopen);
    check(apiFlow.closed === false && apiFlow.hidden === true && JSON.stringify(apiFlow.cancelAfterClose) === JSON.stringify(['#AABBCC', 'B:#7FD8FF']) && apiFlow.commit.length === 0, 'close() 等价取消并回调初始色，未触发 onCommit', apiFlow.cancelAfterClose);
    check(apiFlow.nativeDialogs === 0, '组件全程未调用 alert/confirm/prompt 等原生弹窗');

    // 预览另一槽位色的来源：cockpit.js 不传 colors 时自动读取已保存的自定义主题色（localStorage）
    const storeTest = await evaluate(`(function(){
      try {
        window.__storePrev = localStorage.getItem('scmfd.cockpit.v1');
        localStorage.setItem('scmfd.cockpit.v1', JSON.stringify({customPrimary:'#123456', customSecondary:'#ABCDEF', lang:'zh'}));
        SBThemePicker.open({slot:'primary', value:'#7FD8FF'});
        var ed = document.querySelector('.sb-tp-pvitem.is-editing');
        return {
          ok:true,
          primary:document.querySelector('#sbTpPvPrimary').textContent,
          secondary:document.querySelector('#sbTpPvSecondary').textContent,
          editing:ed?ed.getAttribute('data-slot'):null
        };
      } catch (e) { return {ok:false, err:String(e)}; }
    })()`);
    if (storeTest.ok) {
      check(storeTest.primary === '#7FD8FF' && storeTest.secondary === '#ABCDEF' && storeTest.editing === 'primary', '未传 colors 时自动读取 cockpit 已保存的强调色用于预览（编辑槽位仍取 value）', storeTest);
      check((await countPreviewColor('#ABCDEF')) >= 300, '预览用已保存的强调色 #ABCDEF 绘制中心圈 / 主要 UI');
      await evaluate(`SBThemePicker.close()`);
      await sleep(130);
      await evaluate(`(function(){ try { if (window.__storePrev == null) localStorage.removeItem('scmfd.cockpit.v1'); else localStorage.setItem('scmfd.cockpit.v1', window.__storePrev); } catch(e){} })()`);
    } else {
      console.log('SKIP  localStorage 不可用，跳过已保存主题色读取用例:', storeTest.err);
    }

    // ------------------------------------------------------ 键盘可访问性
    console.log('\n== 10. 画布键盘微调 / Tab 焦点不出浮层 ==');
    await evaluate(`SBThemePicker.open({slot:'primary', value:'#7FD8FF'})`);
    await sleep(320);
    const hueBefore = await evaluate(`document.getElementById('sbTpHue').textContent`);
    await evaluate(`document.getElementById('sbTpCanvas').focus()`);
    await pressKey('ArrowRight', 'ArrowRight', 39);
    await pressKey('ArrowRight', 'ArrowRight', 39);
    await pressKey('ArrowUp', 'ArrowUp', 38);
    await sleep(140);
    const kb = await evaluate(`({hue:document.getElementById('sbTpHue').textContent, val:document.getElementById('sbTpVal').textContent, now:document.getElementById('sbTpNowHex').textContent, active:document.activeElement.id, pvPrimary:document.getElementById('sbTpPvPrimary').textContent, pvEditing:(document.querySelector('.sb-tp-pvitem.is-editing')||{getAttribute:function(){return null;}}).getAttribute('data-slot')})`);
    check(kb.hue !== hueBefore && kb.active === 'sbTpCanvas', '画布方向键可微调色相（' + hueBefore + ' → ' + kb.hue + '）', kb);
    check(kb.pvPrimary === kb.now && kb.pvEditing === 'primary', '画布方向键微调同样实时更新界面预览', { now: kb.now, pv: kb.pvPrimary });
    // Tab 从最后一个按钮回绕到第一个；Shift+Tab 反向
    await evaluate(`document.getElementById('sbTpOk').focus()`);
    await pressKey('Tab', 'Tab', 9);
    await sleep(80);
    const tabWrap = await evaluate(`document.activeElement.id`);
    check(tabWrap === 'sbTpClose', 'Tab 在最后一个控件上回绕到首个控件', { active: tabWrap });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers: 8 });
    await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Tab', code: 'Tab', windowsVirtualKeyCode: 9, nativeVirtualKeyCode: 9, modifiers: 8 });
    await sleep(80);
    const tabBack = await evaluate(`document.activeElement.id`);
    check(tabBack === 'sbTpOk', 'Shift+Tab 从首个控件回绕到最后一个控件', { active: tabBack });
    await pressKey('Escape', 'Escape', 27);
    await sleep(180);
    check((await snap()).open === false, '键盘会话 Esc 关闭');

    // ---------------------------------------------------------- 多分辨率
    console.log('\n== 11. 多分辨率自适应：1280×720 / 1600×900 / 2670×1200 / 390×844 ==');
    await evaluate(`(function(){window.__tp11={preview:[],commit:[],cancel:[]};SBThemePicker.open({slot:'primary', value:'#7FD8FF', onPreview:function(h){__tp11.preview.push(h);}, onCommit:function(h){__tp11.commit.push(h);}, onCancel:function(h){__tp11.cancel.push(h);}});})()`);
    await sleep(360);
    let base = await snap();
    check(base.canvasSize.w === 269, '1280×720 画布 269px', base.canvasSize);
    check(base.panelRect.w >= 1228 && base.panelRect.w <= 1232, '1280×720 面板加宽到 ' + Math.round(base.panelRect.w) + 'px 以容纳大预览', { w: base.panelRect.w });
    check(base.pv.w >= 560 && !base.frameScroll, '1280×720 界面预览 ' + Math.round(base.pv.w) + '×' + Math.round(base.pv.h) + '，无需滚动', { pv: base.pv });
    await viewport(1600, 900);
    await sleep(220);
    let s16 = await snap();
    check(s16.open && s16.canvasSize.w === 320, '1600×900 生效且画布自适应 320px', s16.canvasSize);
    check(s16.rootRect.w === 1600 && s16.rootRect.h === 900 && s16.panelRect.x >= 0 && s16.panelRect.y >= 0 && s16.panelRect.right <= 1600 && s16.panelRect.bottom <= 900, '1600×900 面板完整可见');
    check(Math.abs((s16.panelRect.x + s16.panelRect.right) / 2 - 800) <= 1.5 && Math.abs((s16.panelRect.y + s16.panelRect.bottom) / 2 - 450) <= 1.5, '1600×900 面板居中');
    check(s16.panelRect.w >= 1398 && s16.panelRect.w <= 1402 && s16.pv.w >= 640 && !s16.frameScroll, '1600×900 面板 1400px、界面预览 ' + Math.round(s16.pv.w) + '×' + Math.round(s16.pv.h) + '、无滚动', { panel: s16.panelRect.w, pv: s16.pv });
    check(Math.abs(s16.pv.h / s16.pv.w - 9 / 16) < 0.02 && s16.pv.x > s16.panelRect.x + s16.panelRect.w * 0.45, '1600×900 预览保持 16:9 并位于右侧大区域');
    await shot('theme-picker-frame-1600x900.png', 'theme-picker-1600x900.png');

    await viewport(2670, 1200);
    await sleep(260);
    let s26 = await snap();
    check(s26.open && s26.rootRect.w === 2670 && s26.rootRect.h === 1200 && s26.canvasSize.w === 380, '2670×1200 生效且色盘尺寸自适应（画布 380px）', s26.canvasSize);
    check(s26.panelRect.w >= 1698 && s26.panelRect.w <= 1702, '2670×1200 大屏面板加宽（' + s26.panelRect.w + 'px）');
    check(s26.pv.w >= 800 && !s26.frameScroll, '2670×1200 界面预览达 ' + Math.round(s26.pv.w) + '×' + Math.round(s26.pv.h) + '，无滚动', { pv: s26.pv });
    check(s26.panelRect.x >= 0 && s26.panelRect.y >= 0 && s26.panelRect.right <= 2670 && s26.panelRect.bottom <= 1200, '2670×1200 面板完整可见');
    check(Math.abs((s26.panelRect.x + s26.panelRect.right) / 2 - 1335) <= 1.5 && Math.abs((s26.panelRect.y + s26.panelRect.bottom) / 2 - 600) <= 1.5, '2670×1200 面板居中');
    await shot('theme-picker-frame-2670x1200.png', 'theme-picker-2670x1200.png');

    await viewport(390, 844);
    await sleep(300);
    let sMob = await snap();
    check(sMob.open && sMob.rootRect.w === 390 && sMob.rootRect.h === 844, '390×844 移动端视口生效');
    check(sMob.panelRect.x >= 0 && sMob.panelRect.right <= 390, '移动端面板不超出屏幕宽度', { panel: sMob.panelRect });
    check(sMob.canvasSize.w >= 224 && sMob.canvasSize.w <= 300, '移动端画布按公式放大到 ' + sMob.canvasSize.w + 'px');
    check(sMob.pv.w >= 320 && sMob.pv.x >= 0 && sMob.pv.right <= 390 && sMob.pv.bottom <= 844, '移动端界面预览整幅可见（' + Math.round(sMob.pv.w) + '×' + Math.round(sMob.pv.h) + '）', { pv: sMob.pv });
    check(Math.abs(sMob.pv.h / sMob.pv.w - 9 / 16) < 0.02 && sMob.pv.y > sMob.canvasSize.w && sMob.pv.editing === 'primary', '移动端预览保持 16:9、位于色盘下方且实时可辨', { ratio: sMob.pv.h / sMob.pv.w, pvY: sMob.pv.y });
    check(sMob.pv.primary === '#7FD8FF' && sMob.pv.secondary === '#7FD8FF', '移动端预览图例显示当前背景色 / 强调色', { p: sMob.pv.primary, s: sMob.pv.secondary });
    check(sMob.nativeColorInputs === 0, '移动端仍无原生取色控件');
    const mobOk = await elCenterInView('#sbTpOk');
    check(mobOk && mobOk.w >= 60, '移动端「确定」按钮可点击区域充足（' + (mobOk ? mobOk.w : 0) + 'px）');
    check(mobOk && mobOk.top >= 0 && mobOk.bottom <= 844, '移动端底部操作栏固定可见（无需滚动即可点确定）', { top: mobOk && mobOk.top, bottom: mobOk && mobOk.bottom });
    const mobScroll = await evaluate(`(function(){var s=document.getElementById('sbTpScroll');var before=s.scrollTop;s.scrollTop=s.scrollHeight;var after=s.scrollTop;s.scrollTop=before;return {scrollable:s.scrollHeight>s.clientHeight+1,after:after};})()`);
    check(mobScroll.scrollable && mobScroll.after > 0, '移动端内容可滚动查看且不挤走操作栏', mobScroll);
    const pvMobPrimary = await countPreviewColor(derivedBg('#7FD8FF'));
    const pvMobSecondary = await countPreviewColor('#FFC24D');
    check(pvMobPrimary >= 30 && pvMobSecondary >= 30, '移动端预览同样用派生底色 / 强调色 / 点缀色实际绘制（' + pvMobPrimary + ' / ' + pvMobSecondary + ' 像素）', { primary: pvMobPrimary, secondary: pvMobSecondary });
    await shot('theme-picker-frame-mobile.png', 'theme-picker-mobile.png');

    // 触摸拖拽（Pointer Events，CDP 注入真实 touch 事件）
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 });
    await sleep(120);
    const mcv = await rectOf('#sbTpCanvas');
    const mS = mcv.w;
    const mpolar = (angleDeg, ratio) => {
      const a = angleDeg * Math.PI / 180;
      return { x: mcv.cx + Math.cos(a) * mS * ratio, y: mcv.cy + Math.sin(a) * mS * ratio };
    };
    const tHueA = mpolar(60, 0.38);   // 色相 150°
    const tHueB = mpolar(80, 0.38);   // 色相 170°
    await touchDrag([tHueA, mpolar(70, 0.38), tHueB]);
    await sleep(180);
    let sTouch = await snap();
    const p11a = await evaluate(`({last: window.__tp11.preview[window.__tp11.preview.length-1] || null, count: window.__tp11.preview.length})`);
    const touchHue = parseInt(sTouch.hue, 10);
    check(sTouch.open && sTouch.nowHex !== '#7FD8FF' && p11a.count > 0 && p11a.last === sTouch.nowHex, '触摸拖拽色相环实时选色并触发 onPreview', { now: sTouch.nowHex, preview: p11a });
    check(Math.abs(touchHue - 170) <= 2, '触摸拖拽色相读数准确（' + touchHue + '° ≈ 170°）');
    check(sTouch.pv.primary === sTouch.nowHex && sTouch.pv.dataPrimary === sTouch.nowHex && (await countPreviewColor(derivedBg(sTouch.nowHex))) >= 30, '触摸拖拽时移动端界面预览同步重绘背景色', { pv: sTouch.pv.primary, now: sTouch.nowHex });
    const msvPoint = (sat, val) => {
      const ringW = Math.max(20, mS * 0.09);
      const side = (mS * 0.425 - ringW - Math.max(5, mS * 0.022)) * 1.36;
      return { x: mcv.cx - side / 2 + sat * side, y: mcv.cy - side / 2 + (1 - val) * side };
    };
    const beforeTouchSv = sTouch.nowHex;
    await touchDrag([msvPoint(0.4, 0.5), msvPoint(0.55, 0.7), msvPoint(0.7, 0.85)]);
    await sleep(180);
    let sTouchSv = await snap();
    const p11b = await evaluate(`({last: window.__tp11.preview[window.__tp11.preview.length-1] || null, count: window.__tp11.preview.length})`);
    const touchSat = parseInt(sTouchSv.sat, 10);
    const touchVal = parseInt(sTouchSv.val, 10);
    check(sTouchSv.open && sTouchSv.nowHex !== beforeTouchSv && p11b.last === sTouchSv.nowHex, '触摸拖拽 SV 方块实时选色', { before: beforeTouchSv, after: sTouchSv.nowHex, preview: p11b });
    check(Math.abs(touchSat - 70) <= 3 && Math.abs(touchVal - 85) <= 3, '触摸拖拽 S/V 读数准确（' + touchSat + '% / ' + touchVal + '% ≈ 70% / 85%）');
    check(sTouchSv.pv.primary === sTouchSv.nowHex && (await countPreviewColor(derivedBg(sTouchSv.nowHex))) >= 30, '触摸拖拽 SV 时移动端界面预览同步重绘背景色', { pv: sTouchSv.pv.primary, now: sTouchSv.nowHex });
    check(sTouchSv.demo.canvasClicks === 0, '触摸拖拽未穿透到底层画布');
    await pressKey('Escape', 'Escape', 27);
    await sleep(160);
    const p11c = await evaluate(`({cancel: window.__tp11.cancel.slice(), commit: window.__tp11.commit.slice()})`);
    check(p11c.cancel.length === 1 && p11c.cancel[0] === '#7FD8FF' && p11c.commit.length === 0, '触摸会话按 Esc 取消并回调初始色，不提交', p11c);
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: false });
    await sleep(100);

    await viewport(1280, 720);
    await sleep(200);

    // ------------------------------------------------------------ 收尾检查
    console.log('\n== 12. 收尾检查 ==');
    const final = await evaluate(`({open:SBThemePicker.isOpen(), rootHidden:document.getElementById('sbThemePicker').hidden, nativeDialogs:window.__nativeDialogs, canvasClicks:window.__demo.canvasClicks, committed:window.__demo.committed, events:window.__demo.events.length})`);
    check(final.open === false && final.rootHidden === true, '全部用例结束后色盘处于关闭状态');
    check(final.nativeDialogs === 0, '全程零原生弹窗');
    check(final.committed.primary === '#FF5CA8' && final.committed.secondary === '#7FD8FF', '演示页最终已确认色正确', final.committed);

    console.log('\nALL PASS  ' + passed + ' checks');
    console.log('screenshots:');
    for (const f of ['theme-picker-frame-initial.png', 'theme-picker-frame-drag.png', 'theme-picker-frame-hex.png', 'theme-picker-frame-committed.png', 'theme-picker-frame-secondary.png', 'theme-picker-frame-1600x900.png', 'theme-picker-frame-2670x1200.png', 'theme-picker-frame-mobile.png']) {
      const p = path.join(SHOTS, f);
      console.log('  ' + (fs.existsSync(p) ? 'OK ' : 'MISSING ') + p + (fs.existsSync(p) ? ' (' + fs.statSync(p).size + ' bytes)' : ''));
    }
  } finally {
    try { if (cdp) cdp.close(); } catch { /* ignore */ }
    try { child.kill(); } catch { /* ignore */ }
    await sleep(400);
    try { fs.rmSync(profile, { recursive: true, force: true, maxRetries: 6, retryDelay: 150 }); } catch { /* ignore */ }
  }
}

main().catch(err => {
  console.error('\n' + (err && err.stack ? err.stack : String(err)));
  process.exitCode = 1;
});
