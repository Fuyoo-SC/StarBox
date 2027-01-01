/*!
 * StarBox · 自绘主题色色盘 (Theme Picker) — 独立、无依赖、无外链
 *
 * 用法：
 *   window.SBThemePicker.open({
 *     slot: 'primary' | 'secondary' | 'tertiary',
 *     title: '背景色',              // 可选；不传则按 slot 显示默认标题（背景色 / 强调色 / 点缀色）
 *     value: '#0B1A2B',             // 当前色（#RGB / #RRGGBB 均可）
 *     defaultValue: '#0B1A2B',      // 可选；「恢复默认」按钮的目标色，不传按 slot 默认
 *     subtitle: 'BACKGROUND COLOUR', // 可选；标题下的英文小标
 *     colors: { primary: '#0B1A2B', secondary: '#7FD8FF', tertiary: '#FFC24D' }, // 可选；预览用的三槽原始挑选色
 *     onPreview(hex) {},             // 拖动/输入/预设/恢复默认时同步实时回调（大写 #RRGGBB）
 *     onCommit(hex) {},              // 点「确定」/ 输入框回车时回调（大写 #RRGGBB）
 *     onCancel(hex) {}               // Esc / 遮罩 / 关闭 / 取消 / close() 时回调（参数为打开时的初始色）
 *   });
 *   window.SBThemePicker.close();     // 等价于取消；未打开时安全无操作
 *   window.SBThemePicker.isOpen();    // boolean
 *
 * 说明：onCommit 的调用者必须自行把最终色落盘/应用到主题（组件不会修改调用方状态）。
 *       打开期间组件接管焦点与 Esc；不调用浏览器原生取色、对话框或任何网络资源。
 *
 * 界面预览：面板右侧（移动端在色盘下方）实时绘制一块星盒驾驶舱缩略图。当前编辑槽位
 *   用色盘所选色，其它槽位优先取 opts.colors / opts.primary / opts.secondary / opts.tertiary，其次读取
 *   星盒 cockpit 已保存的自定义色（localStorage: scmfd.cockpit.v1），再退回本组件记住的
 *   已确认色 / 默认色 —— 因此 cockpit.js 不传 colors 也能显示真实的三色组合。
 * 17.0.6-Alpha1261231_3：三槽 = 背景色（primary）/ 强调色（secondary）/ 点缀色（tertiary），缩略图按 APK
 *   Theme.applyCustomTheme 同一公式派生：背景色 → 底色 / 面板族（深色底压暗 80%，浅色底向白提亮并换深墨），
 *   强调色 → 中心圈 / 主要 UI / 侧键描边（+ 蓝紫粉派生），点缀色 → 特殊按键暖色。
 */
(function (global) {
  'use strict';

  var doc = global.document;
  if (!doc || !global.addEventListener) return;

  var existing = global.SBThemePicker;
  if (existing && existing.__sbThemePicker) return;

  /* ------------------------------------------------------------------ 常量 */

  // 17.0.6-Alpha1261231_3：默认 背景色 / 强调色 / 点缀色（与 APK Theme.DEFAULT_BG / DEFAULT_ACCENT / DEFAULT_HOT 一致）
  var DEFAULTS = Object.freeze({ primary: '#0B1A2B', secondary: '#7FD8FF', tertiary: '#FFC24D' });

  var PRESETS = Object.freeze([
    { cn: '薄荷', en: 'MINT', hex: '#7FD8FF' },
    { cn: '青', en: 'CYAN', hex: '#35E0D0' },
    { cn: '天蓝', en: 'SKY', hex: '#6C9BFF' },
    { cn: '金', en: 'GOLD', hex: '#FFC24D' },
    { cn: '橙', en: 'ORANGE', hex: '#FF8E45' },
    { cn: '红', en: 'RED', hex: '#FF6B6B' },
    { cn: '紫', en: 'VIOLET', hex: '#B79BFF' },
    { cn: '绿', en: 'GREEN', hex: '#9FE6A8' },
    { cn: '白', en: 'WHITE', hex: '#E8F8FF' },
    { cn: '灰', en: 'GRAY', hex: '#7FB2C8' }
  ].map(function (item) { return Object.freeze(item); }));

  var SLOTS = {
    primary: { title: '背景色', en: 'BACKGROUND COLOUR', badge: 'SLOT 01' },
    secondary: { title: '强调色', en: 'ACCENT COLOUR', badge: 'SLOT 02' },
    tertiary: { title: '点缀色', en: 'HIGHLIGHT COLOUR', badge: 'SLOT 03' }
  };

  var HEX_RE = /^#?([0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
  var HEX_CHARS_RE = /^[0-9a-fA-F]*$/;
  var TAU = Math.PI * 2;
  var RAD = Math.PI / 180;
  var HINT_IDLE = '输入 #RRGGBB，合法即实时预览';
  var HINT_TYPING = '继续输入 6 位 HEX，例如 #7FD8FF';
  var HINT_ERR = '色值无效，请输入 #RRGGBB，例如 #7FD8FF';

  /* ------------------------------------------------------------- 颜色工具 */

  function clamp(n, min, max) { return n < min ? min : (n > max ? max : n); }
  function pad2(n) { return (n < 10 ? '0' : '') + n; }
  function pad3(n) { return (n < 10 ? '00' : (n < 100 ? '0' : '')) + n; }
  function wrapHue(h) { return ((h % 360) + 360) % 360; }

  /** 接受 #RGB / #RRGGBB（# 可省略），返回大写 #RRGGBB；非法返回 null。 */
  function parseHex(value) {
    if (typeof value !== 'string') return null;
    var m = HEX_RE.exec(value.trim());
    if (!m) return null;
    var body = m[1].toUpperCase();
    if (body.length === 3) body = body.charAt(0) + body.charAt(0) + body.charAt(1) + body.charAt(1) + body.charAt(2) + body.charAt(2);
    return '#' + body;
  }

  function hexToRgb(hex) {
    var n = parseInt(hex.slice(1), 16);
    return { r: (n >> 16) & 255, g: (n >> 8) & 255, b: n & 255 };
  }

  function toHex2(n) {
    n = clamp(Math.round(n), 0, 255);
    return (n < 16 ? '0' : '') + n.toString(16).toUpperCase();
  }

  function rgbToHex(r, g, b) { return '#' + toHex2(r) + toHex2(g) + toHex2(b); }

  function rgbToHsv(r, g, b) {
    r /= 255; g /= 255; b /= 255;
    var max = Math.max(r, g, b), min = Math.min(r, g, b), d = max - min, h = 0;
    if (d) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return { h: h, s: max ? d / max : 0, v: max };
  }

  function hsvToRgb(h, s, v) {
    h = wrapHue(h);
    var c = v * s;
    var x = c * (1 - Math.abs(((h / 60) % 2) - 1));
    var m = v - c;
    var r = 0, g = 0, b = 0;
    if (h < 60) { r = c; g = x; }
    else if (h < 120) { r = x; g = c; }
    else if (h < 180) { g = c; b = x; }
    else if (h < 240) { g = x; b = c; }
    else if (h < 300) { r = x; b = c; }
    else { r = c; b = x; }
    return {
      r: Math.round((r + m) * 255),
      g: Math.round((g + m) * 255),
      b: Math.round((b + m) * 255)
    };
  }

  function relLuminance(hex) {
    var c = hexToRgb(hex);
    function lin(v) { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }
    return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
  }

  /** 在薄荷色取色块上为文字挑选对比度更高的深色/浅色。 */
  function contrastInk(hex) {
    var l = relLuminance(hex);
    var dark = relLuminance('#04131C');
    var light = relLuminance('#E8F8FF');
    var withDark = (Math.max(l, dark) + 0.05) / (Math.min(l, dark) + 0.05);
    var withLight = (Math.max(l, light) + 0.05) / (Math.min(l, light) + 0.05);
    return withDark >= withLight ? '#04131C' : '#E8F8FF';
  }

  /* ------------------------------------------------------------- 运行状态 */

  var STORE_KEY = 'scmfd.cockpit.v1';

  var state = {
    built: false,
    open: false,
    slot: 'primary',
    hex: DEFAULTS.primary,
    initialHex: DEFAULTS.primary,
    defaultHex: DEFAULTS.primary,
    h: 200, s: 0.5, v: 1,
    drag: null,               // { id, zone: 'hue' | 'sv' }
    cb: { onPreview: null, onCommit: null, onCancel: null },
    prevFocus: null,
    size: 0, dpr: 1, geom: null, ringCache: null,
    // 界面预览用的 背景色 / 强调色 / 点缀色 原始挑选色（当前会话实时值）与跨会话记住的已确认色
    preview: { primary: DEFAULTS.primary, secondary: DEFAULTS.secondary, tertiary: DEFAULTS.tertiary },
    known: { primary: null, secondary: null, tertiary: null },
    pvW: 0, pvH: 0,
    // 17.0.6-Alpha1261230_8 T02：界面底色渐变预设读取器（open({gradient}) 传入，可为函数；空 = 默认对角观感）
    gradientGet: null,
    backdropDown: false
  };
  var el = {};

  /* --------------------------------------------------------------- 模板 */

  function presetHtml() {
    return PRESETS.map(function (p) {
      var label = p.cn + ' ' + p.en + ' ' + p.hex;
      return '<button type="button" class="sb-tp-preset" data-color="' + p.hex + '" title="' + label + '" aria-label="' + label + '" aria-pressed="false">' +
        '<span class="sb-tp-chip" style="--c:' + p.hex + '"></span>' +
        '<span class="sb-tp-pname">' + p.cn + '</span>' +
        '</button>';
    }).join('');
  }

  function template() {
    return '' +
      '<div class="sb-tp-panel">' +
        '<div class="sb-tp-bevel">' +
          '<div class="sb-tp-frame" id="sbTpFrame" role="dialog" aria-modal="true" aria-labelledby="sbTpTitle" aria-describedby="sbTpSub" tabindex="-1">' +
            '<div class="sb-tp-scroll" id="sbTpScroll">' +
            '<header class="sb-tp-head">' +
              '<div class="sb-tp-heading">' +
                '<div class="sb-tp-kicker">' +
                  '<span class="sb-tp-led"></span><span>STARBOX</span><span class="sb-tp-sep">/</span><span>APPEARANCE</span><span class="sb-tp-sep">/</span><span>THEME PICKER</span>' +
                '</div>' +
                '<h2 class="sb-tp-title" id="sbTpTitle">背景色</h2>' +
                '<div class="sb-tp-sub" id="sbTpSub">' +
                  '<span class="sb-tp-en" id="sbTpSubEn">BACKGROUND COLOUR</span>' +
                  '<span class="sb-tp-dot">·</span>' +
                  '<span class="sb-tp-hint">拖动色相环与明度方块实时预览</span>' +
                '</div>' +
              '</div>' +
              '<div class="sb-tp-headright">' +
                '<span class="sb-tp-slotbadge"><i></i><span id="sbTpSlot">SLOT 01</span></span>' +
                '<button type="button" class="sb-tp-x" id="sbTpClose" aria-label="关闭色盘" title="关闭 (Esc)">' +
                  '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3 3l10 10M13 3L3 13"/></svg>' +
                '</button>' +
              '</div>' +
            '</header>' +
            '<div class="sb-tp-body">' +
              '<div class="sb-tp-visual sb-tp-col-wheel">' +
                '<canvas class="sb-tp-canvas" id="sbTpCanvas" role="group" tabindex="0" aria-label="色相环与饱和度明度方块：按住拖动选色，方向键左右调色相、上下调明度，PageUp/PageDown 调饱和度"></canvas>' +
                '<div class="sb-tp-meters" aria-hidden="true">' +
                  '<span><span class="sb-tp-k">H</span><b id="sbTpHue">000°</b></span>' +
                  '<span><span class="sb-tp-k">S</span><b id="sbTpSat">00%</b></span>' +
                  '<span><span class="sb-tp-k">V</span><b id="sbTpVal">00%</b></span>' +
                '</div>' +
              '</div>' +
              '<div class="sb-tp-side sb-tp-col-controls">' +
                '<div class="sb-tp-now">' +
                  '<div class="sb-tp-swatch" id="sbTpSwatch" aria-hidden="true"></div>' +
                  '<div class="sb-tp-nowtext">' +
                    '<div class="sb-tp-nowlabel">当前颜色 <span class="sb-tp-en">CURRENT COLOUR</span></div>' +
                    '<div class="sb-tp-nowhex" id="sbTpNowHex">#7FD8FF</div>' +
                  '</div>' +
                '</div>' +
                '<div class="sb-tp-field">' +
                  '<label class="sb-tp-lab" for="sbTpHex"><span class="sb-tp-cn">HEX 色值</span><span class="sb-tp-en">HEX CODE</span></label>' +
                  '<div class="sb-tp-hexwrap" id="sbTpHexWrap">' +
                    '<input class="sb-tp-hex" id="sbTpHex" type="text" inputmode="text" autocomplete="off" autocapitalize="characters" autocorrect="off" spellcheck="false" maxlength="7" placeholder="#7FD8FF" aria-describedby="sbTpHint">' +
                    '<span class="sb-tp-hexstate" aria-hidden="true">' +
                      '<svg viewBox="0 0 20 20"><path d="M4.6 10.4l3.5 3.5 7.3-8"/></svg>' +
                      '<b class="sb-tp-bang">!</b>' +
                    '</span>' +
                  '</div>' +
                  '<div class="sb-tp-hexhint" id="sbTpHint" role="status" aria-live="polite">' + HINT_IDLE + '</div>' +
                '</div>' +
                '<div class="sb-tp-presets">' +
                  '<div class="sb-tp-lab"><span class="sb-tp-cn">常用预设</span><span class="sb-tp-en">PRESETS</span></div>' +
                  '<div class="sb-tp-grid" id="sbTpPresets" role="group" aria-label="常用预设色">' + presetHtml() + '</div>' +
                '</div>' +
              '</div>' +
              '<div class="sb-tp-col-preview">' +
                '<div class="sb-tp-pvhead">' +
                  '<div class="sb-tp-lab"><span class="sb-tp-cn">界面预览</span><span class="sb-tp-en">LIVE COCKPIT PREVIEW</span></div>' +
                  '<span class="sb-tp-pvslot"><i></i><span id="sbTpPvTitle">编辑 · 背景色</span></span>' +
                '</div>' +
                '<div class="sb-tp-screen" id="sbTpScreen" data-primary="#0B1A2B" data-secondary="#7FD8FF" data-tertiary="#FFC24D">' +
                  '<canvas class="sb-tp-previewcanvas" id="sbTpPreview" aria-label="星盒驾驶舱界面预览：当前背景色 / 强调色 / 点缀色的实际配色效果"></canvas>' +
                '</div>' +
                '<div class="sb-tp-pvlegend">' +
                  '<span class="sb-tp-pvitem" id="sbTpPvItemPrimary" data-slot="primary"><i class="sb-tp-pvsw"></i><span class="sb-tp-pvname">背景色</span><b class="sb-tp-pvhex" id="sbTpPvPrimary">#0B1A2B</b><span class="sb-tp-pvrole">底色 / 面板 / 线条</span></span>' +
                  '<span class="sb-tp-pvitem" id="sbTpPvItemSecondary" data-slot="secondary"><i class="sb-tp-pvsw"></i><span class="sb-tp-pvname">强调色</span><b class="sb-tp-pvhex" id="sbTpPvSecondary">#7FD8FF</b><span class="sb-tp-pvrole">中心圈 / 主要 UI / 侧键描边</span></span>' +
                  '<span class="sb-tp-pvitem" id="sbTpPvItemTertiary" data-slot="tertiary"><i class="sb-tp-pvsw"></i><span class="sb-tp-pvname">点缀色</span><b class="sb-tp-pvhex" id="sbTpPvTertiary">#FFC24D</b><span class="sb-tp-pvrole">特殊按键（一键启动 / 组合键）</span></span>' +
                '</div>' +
              '</div>' +
            '</div>' +
            '</div>' +
            '<footer class="sb-tp-foot">' +
              '<button type="button" class="sb-tp-btn is-reset" id="sbTpReset" title="恢复默认">' +
                '<svg viewBox="0 0 18 18" aria-hidden="true"><path d="M3.2 6.4A6.2 6.2 0 1 1 3 10"/><path d="M3 2.8v3.8h3.8"/></svg>' +
                '<span>恢复默认</span><span class="sb-tp-en">RESET</span>' +
              '</button>' +
              '<span class="sb-tp-footsp"></span>' +
              '<div class="sb-tp-actions">' +
                '<button type="button" class="sb-tp-btn is-ghost" id="sbTpCancel"><span>取消</span><span class="sb-tp-en">ESC</span></button>' +
                '<button type="button" class="sb-tp-btn is-primary" id="sbTpOk"><span>确定</span><span class="sb-tp-en">APPLY</span></button>' +
              '</div>' +
            '</footer>' +
          '</div>' +
        '</div>' +
      '</div>';
  }

  /* ------------------------------------------------------------ 画布几何 */

  function computeCanvasSize() {
    var vw = global.innerWidth || (doc.documentElement && doc.documentElement.clientWidth) || 1280;
    var vh = global.innerHeight || (doc.documentElement && doc.documentElement.clientHeight) || 720;
    if (vw <= 700) return Math.round(clamp(Math.min(vw * 0.62, vh * 0.38, 300), 224, 300));
    if (vw >= 2200) return Math.round(clamp(Math.min(vw * 0.19, vh * 0.40, 380), 220, 380));
    return Math.round(clamp(Math.min(vw * 0.21, vh * 0.42, 320), 200, 320));
  }

  function makeGeometry(size) {
    var cx = size / 2, cy = size / 2;
    var outerR = size * 0.5 - size * 0.075;
    var ringW = Math.max(20, size * 0.09);
    var innerR = outerR - ringW;
    var gap = Math.max(5, size * 0.022);
    var svSide = (innerR - gap) * 1.36;
    return {
      size: size, cx: cx, cy: cy,
      outerR: outerR, ringW: ringW, innerR: innerR, ringMid: outerR - ringW / 2, gap: gap,
      svX: cx - svSide / 2, svY: cy - svSide / 2, svSide: svSide, svR: Math.max(6, svSide * 0.07)
    };
  }

  function roundRectPath(c, x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + r, y);
    c.arcTo(x + w, y, x + w, y + h, r);
    c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r);
    c.arcTo(x, y, x + w, y, r);
    c.closePath();
  }

  /** 色相环 + 刻度 + SV 底板只画一次，缓存成离屏位图；拖动时仅重绘 SV 与游标。 */
  function buildRingCache() {
    var size = state.size, dpr = state.dpr, g = state.geom;
    var cache = doc.createElement('canvas');
    cache.width = Math.max(1, Math.round(size * dpr));
    cache.height = Math.max(1, Math.round(size * dpr));
    var c = cache.getContext('2d');
    if (!c) return;
    c.setTransform(dpr, 0, 0, dpr, 0, 0);

    // 环境光晕
    var glow = c.createRadialGradient(g.cx, g.cy, g.outerR * 0.42, g.cx, g.cy, size * 0.5);
    glow.addColorStop(0, 'rgba(127,216,255,0.11)');
    glow.addColorStop(0.7, 'rgba(127,216,255,0.045)');
    glow.addColorStop(1, 'rgba(127,216,255,0)');
    c.fillStyle = glow;
    c.beginPath();
    c.arc(g.cx, g.cy, size * 0.5, 0, TAU);
    c.fill();

    // 外圈刻度（72 格，每 30° 一个长刻度）
    for (var i = 0; i < 72; i++) {
      var major = i % 6 === 0;
      var a = (i * 5 - 90) * RAD;
      var r0 = g.outerR + (major ? 4 : 6);
      var r1 = g.outerR + (major ? 10.5 : 8.5);
      c.beginPath();
      c.moveTo(g.cx + Math.cos(a) * r0, g.cy + Math.sin(a) * r0);
      c.lineTo(g.cx + Math.cos(a) * r1, g.cy + Math.sin(a) * r1);
      c.lineWidth = major ? 1.4 : 1;
      c.strokeStyle = major ? 'rgba(127,216,255,0.58)' : 'rgba(127,216,255,0.24)';
      c.stroke();
    }

    // 环底暗边
    c.beginPath();
    c.arc(g.cx, g.cy, g.ringMid, 0, TAU);
    c.lineWidth = g.ringW + 3;
    c.strokeStyle = 'rgba(2,9,16,0.85)';
    c.stroke();

    // 360 段色相环（0° 红在正上方，顺时针递增）
    for (var j = 0; j < 360; j++) {
      c.beginPath();
      c.arc(g.cx, g.cy, g.ringMid, (j - 90 - 0.9) * RAD, (j - 90 + 0.9) * RAD, false);
      c.strokeStyle = 'hsl(' + j + ',100%,50%)';
      c.lineWidth = g.ringW;
      c.stroke();
    }

    // 内外细边
    c.beginPath();
    c.arc(g.cx, g.cy, g.outerR + 0.8, 0, TAU);
    c.lineWidth = 1.2;
    c.strokeStyle = 'rgba(232,248,255,0.36)';
    c.stroke();
    c.beginPath();
    c.arc(g.cx, g.cy, g.innerR - 0.8, 0, TAU);
    c.lineWidth = 1.2;
    c.strokeStyle = 'rgba(2,9,16,0.55)';
    c.stroke();

    // SV 方块底板
    var pad = 5;
    roundRectPath(c, g.svX - pad, g.svY - pad, g.svSide + pad * 2, g.svSide + pad * 2, g.svR + 4);
    c.fillStyle = 'rgba(2,10,18,0.72)';
    c.fill();
    c.lineWidth = 1.2;
    c.strokeStyle = 'rgba(127,216,255,0.24)';
    c.stroke();

    state.ringCache = cache;
  }

  function drawCanvas() {
    if (!el.canvas || !state.geom || !state.size) return;
    var dpr = state.dpr, size = state.size, g = state.geom;
    var c = el.canvas.getContext('2d');
    if (!c) return;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, el.canvas.width, el.canvas.height);
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    if (state.ringCache) c.drawImage(state.ringCache, 0, 0, size, size);

    // SV 方块：当前色相底 + 横向白 + 纵向黑
    c.save();
    roundRectPath(c, g.svX, g.svY, g.svSide, g.svSide, g.svR);
    c.clip();
    c.fillStyle = 'hsl(' + state.h.toFixed(2) + ',100%,50%)';
    c.fillRect(g.svX, g.svY, g.svSide, g.svSide);
    var gw = c.createLinearGradient(g.svX, 0, g.svX + g.svSide, 0);
    gw.addColorStop(0, 'rgba(255,255,255,1)');
    gw.addColorStop(1, 'rgba(255,255,255,0)');
    c.fillStyle = gw;
    c.fillRect(g.svX, g.svY, g.svSide, g.svSide);
    var gb = c.createLinearGradient(0, g.svY, 0, g.svY + g.svSide);
    gb.addColorStop(0, 'rgba(0,0,0,0)');
    gb.addColorStop(1, 'rgba(0,0,0,1)');
    c.fillStyle = gb;
    c.fillRect(g.svX, g.svY, g.svSide, g.svSide);
    c.restore();
    roundRectPath(c, g.svX + 0.5, g.svY + 0.5, g.svSide - 1, g.svSide - 1, g.svR);
    c.lineWidth = 1.2;
    c.strokeStyle = 'rgba(232,248,255,0.42)';
    c.stroke();

    // SV 游标
    var mx = g.svX + state.s * g.svSide;
    var my = g.svY + (1 - state.v) * g.svSide;
    var mr = Math.max(6.5, g.svSide * 0.055);
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.6)';
    c.shadowBlur = 6;
    c.shadowOffsetY = 1;
    c.beginPath();
    c.arc(mx, my, mr + 1.6, 0, TAU);
    c.fillStyle = 'rgba(3,11,18,0.92)';
    c.fill();
    c.restore();
    c.beginPath();
    c.arc(mx, my, mr, 0, TAU);
    c.lineWidth = Math.max(2.2, mr * 0.36);
    c.strokeStyle = '#FFFFFF';
    c.stroke();
    c.beginPath();
    c.arc(mx, my, Math.max(2, mr - 3.4), 0, TAU);
    c.fillStyle = state.hex;
    c.fill();

    // 色相游标
    var ha = (state.h - 90) * RAD;
    var hx = g.cx + Math.cos(ha) * g.ringMid;
    var hy = g.cy + Math.sin(ha) * g.ringMid;
    var hr = Math.max(7, g.ringW * 0.30);
    c.save();
    c.shadowColor = 'rgba(0,0,0,0.55)';
    c.shadowBlur = 7;
    c.shadowOffsetY = 1;
    c.beginPath();
    c.arc(hx, hy, hr + 2.6, 0, TAU);
    c.fillStyle = 'rgba(3,11,18,0.92)';
    c.fill();
    c.restore();
    c.beginPath();
    c.arc(hx, hy, hr, 0, TAU);
    c.lineWidth = Math.max(2.2, hr * 0.34);
    c.strokeStyle = '#F4FBFF';
    c.stroke();
    c.beginPath();
    c.arc(hx, hy, Math.max(2.6, hr - 4.2), 0, TAU);
    c.fillStyle = 'hsl(' + state.h.toFixed(2) + ',100%,50%)';
    c.fill();
  }

  function resizeCanvas() {
    if (!el.canvas) return;
    var size = computeCanvasSize();
    var dpr = clamp(global.devicePixelRatio || 1, 1, 3);
    if (size === state.size && dpr === state.dpr && state.ringCache) return;
    state.size = size;
    state.dpr = dpr;
    el.canvas.style.width = size + 'px';
    el.canvas.style.height = size + 'px';
    el.canvas.width = Math.max(1, Math.round(size * dpr));
    el.canvas.height = Math.max(1, Math.round(size * dpr));
    state.geom = makeGeometry(size);
    buildRingCache();
  }

  /* ------------------------------------------- 界面预览（星盒驾驶舱缩略图） */

  var PV_EN = '"Bahnschrift", "DIN Alternate", "Segoe UI", "Microsoft YaHei", sans-serif';
  var PV_CN = '"Segoe UI Variable", "Segoe UI", "Microsoft YaHei", "PingFang SC", "Noto Sans SC", sans-serif';

  function cssRgba(hex, a) {
    var c = hexToRgb(hex);
    return 'rgba(' + c.r + ',' + c.g + ',' + c.b + ',' + a + ')';
  }

  function mixHex(a, b, t) {
    var ca = hexToRgb(a), cb = hexToRgb(b);
    return '#' + toHex2(ca.r + (cb.r - ca.r) * t) + toHex2(ca.g + (cb.g - ca.g) * t) + toHex2(ca.b + (cb.b - ca.b) * t);
  }

  /** 读取 cockpit.js 已保存的自定义主题色（同源 localStorage；失败 / 不存在时返回 null）。 */
  function readSavedThemeColors() {
    var out = { primary: null, secondary: null, tertiary: null };
    try {
      var raw = global.localStorage && global.localStorage.getItem(STORE_KEY);
      if (!raw) return out;
      var data = JSON.parse(raw);
      if (data && typeof data === 'object') {
        out.primary = parseHex(data.customPrimary || '');
        out.secondary = parseHex(data.customSecondary || '');
        out.tertiary = parseHex(data.customTertiary || '');
      }
    } catch (err) {}
    return out;
  }

  /**
   * 预览用的 背景色 / 强调色 / 点缀色：显式参数 > 已保存的 cockpit 自定义色 > 本组件记住的已确认色 > 默认色；
   * 当前正在编辑的槽位始终取色盘当前值（初始 value / 实时选色）。
   */
  function resolveThemeColors(opts, slot, initialHex) {
    var saved = readSavedThemeColors();
    var out = { primary: null, secondary: null, tertiary: null };
    if (opts && opts.colors && typeof opts.colors === 'object') {
      out.primary = parseHex(opts.colors.primary || '');
      out.secondary = parseHex(opts.colors.secondary || '');
      out.tertiary = parseHex(opts.colors.tertiary || '');
    }
    if (opts && opts.primary != null) {
      var p1 = parseHex(opts.primary);
      if (p1) out.primary = p1;
    }
    if (opts && opts.secondary != null) {
      var s1 = parseHex(opts.secondary);
      if (s1) out.secondary = s1;
    }
    if (opts && opts.tertiary != null) {
      var t1 = parseHex(opts.tertiary);
      if (t1) out.tertiary = t1;
    }
    if (!out.primary) out.primary = saved.primary || state.known.primary || DEFAULTS.primary;
    if (!out.secondary) out.secondary = saved.secondary || state.known.secondary || DEFAULTS.secondary;
    if (!out.tertiary) out.tertiary = saved.tertiary || state.known.tertiary || DEFAULTS.tertiary;
    out[slot] = initialHex;
    return out;
  }

  function pvText(c, text, x, y, size, color, bold, align, family, spacing) {
    c.font = (bold === false ? '500 ' : '700 ') + size + 'px ' + (family || PV_CN);
    c.textAlign = align || 'left';
    c.textBaseline = 'middle';
    c.fillStyle = color;
    if ('letterSpacing' in c) c.letterSpacing = (spacing || 0) + 'px';
    c.fillText(String(text), x, y);
    if ('letterSpacing' in c) c.letterSpacing = '0px';
  }

  function pvBevel(c, x, y, w, h, cut, fill, stroke, lw) {
    cut = Math.min(cut, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + cut, y);
    c.lineTo(x + w, y);
    c.lineTo(x + w, y + h - cut);
    c.lineTo(x + w - cut, y + h);
    c.lineTo(x, y + h);
    c.lineTo(x, y + cut);
    c.closePath();
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw || 1; c.stroke(); }
  }

  function pvRound(c, x, y, w, h, r, fill, stroke, lw) {
    roundRectPath(c, x, y, w, h, r);
    if (fill) { c.fillStyle = fill; c.fill(); }
    if (stroke) { c.strokeStyle = stroke; c.lineWidth = lw || 1; c.stroke(); }
  }

  function pvLine(c, x1, y1, x2, y2, color, lw) {
    c.beginPath();
    c.moveTo(x1, y1);
    c.lineTo(x2, y2);
    c.strokeStyle = color;
    c.lineWidth = lw || 1;
    c.lineCap = 'round';
    c.stroke();
  }

  function pvStar(c, cx, cy, r, color) {
    c.beginPath();
    for (var i = 0; i < 10; i++) {
      var rr = i % 2 === 0 ? r : r * 0.44;
      var a = -Math.PI / 2 + i * Math.PI / 5;
      var px = cx + Math.cos(a) * rr;
      var py = cy + Math.sin(a) * rr;
      if (i === 0) c.moveTo(px, py); else c.lineTo(px, py);
    }
    c.closePath();
    c.fillStyle = color;
    c.fill();
  }

  function pvChevrons(c, cx, cy, dir, color) {
    c.save();
    c.strokeStyle = color;
    c.lineWidth = 2.4;
    c.lineCap = 'round';
    c.lineJoin = 'round';
    for (var i = 0; i < 3; i++) {
      var x = cx + dir * (i - 1) * 9;
      c.globalAlpha = 1 - i * 0.22;
      c.beginPath();
      c.moveTo(x - dir * 5, cy - 8);
      c.lineTo(x + dir * 3, cy);
      c.lineTo(x - dir * 5, cy + 8);
      c.stroke();
    }
    c.restore();
  }

  /**
   * 17.0.6-Alpha1261230_8 T02：预览背景跟随已选「界面底色」渐变预设（opts.gradient，可为函数）。
   * G 取值与 cockpit.js BG_GRADIENT_PRESETS_WEB 同口径：off 纯色 / up 上亮 / down 下亮 /
   * diag 对角（默认，未提供时沿用旧观感）/ radial 径向 / dual 主辅双色；停点公式与主界面一致。
   */
  /* 17.0.6-Alpha1261231_3：缩略图派生色（与 APK Theme.applyCustomTheme 同一公式）。
   * PV_BASE = 底色三档（hi 面板二色 / mid 底色 / lo 更深一档），PV_INK = 文字两档；浅色底换深墨。 */
  var PV_BASE = { hi: '#07131F', mid: '#040D16', lo: '#02070D', loSoft: '#02070D', vign: 0.34 };
  var PV_INK = { cream: '#E8F8FF', dim: '#93BACE', light: false };

  function pvLum(hex) {
    var c = hexToRgb(hex);
    return (c.r * 0.2126 + c.g * 0.7152 + c.b * 0.0722) / 255;
  }

  /** 由三槽原始挑选色派生缩略图用的底色 / 文字色，并返回蓝紫粉点缀色（由强调色派生）。 */
  function previewPalette(picked, accent, hot) {
    picked = parseHex(picked) || DEFAULTS.primary;
    accent = parseHex(accent) || DEFAULTS.secondary;
    hot = parseHex(hot) || DEFAULTS.tertiary;
    var light = pvLum(picked) > 0.62;
    var bg = light ? mixHex(picked, '#FFFFFF', 0.55) : mixHex(picked, '#000000', 0.80);
    var panel2 = light ? mixHex(bg, '#FFFFFF', 0.80) : mixHex(bg, accent, 0.16);
    PV_BASE.hi = panel2;
    PV_BASE.mid = bg;
    PV_BASE.lo = mixHex(bg, '#000000', light ? 0.10 : 0.35);
    PV_BASE.loSoft = mixHex(bg, '#000000', light ? 0.04 : 0.18);
    PV_BASE.vign = light ? 0.10 : 0.34;
    PV_INK.light = light;
    PV_INK.cream = light ? mixHex('#0E141B', bg, 0.10) : mixHex('#FFFFFF', bg, 0.10);
    PV_INK.dim = mixHex(PV_INK.cream, bg, light ? 0.28 : 0.30);
    return { bg: bg, panel2: panel2, light: light, tint: mixHex(accent, '#B79BFF', 0.4) };
  }

  function pvBackdrop(c, W, H, P, S, G) {
    var solid = PV_BASE.mid;
    var painted = false;
    try {
      if (G === 'up' || G === 'down') {
        var vg = c.createLinearGradient(0, 0, 0, H);
        if (G === 'up') {
          vg.addColorStop(0, PV_BASE.hi);
          vg.addColorStop(0.52, PV_BASE.mid);
          vg.addColorStop(1, PV_BASE.lo);
        } else {
          vg.addColorStop(0, PV_BASE.lo);
          vg.addColorStop(0.48, PV_BASE.mid);
          vg.addColorStop(1, PV_BASE.hi);
        }
        c.fillStyle = vg; c.fillRect(0, 0, W, H); painted = true;
      } else if (G === 'radial') {
        var rg = c.createRadialGradient(W * 0.5, H * 0.5, 0, W * 0.5, H * 0.5, Math.max(1, Math.hypot(W, H) / 2));
        rg.addColorStop(0, PV_BASE.hi);
        rg.addColorStop(1, PV_BASE.loSoft);
        c.fillStyle = rg; c.fillRect(0, 0, W, H); painted = true;
      } else if (G === 'dual') {
        var dg = c.createLinearGradient(0, 0, 0, H);
        dg.addColorStop(0, PV_BASE.hi);
        dg.addColorStop(1, mixHex(PV_BASE.mid, S, 0.28));
        c.fillStyle = dg; c.fillRect(0, 0, W, H); painted = true;
      } else if (G === 'off') {
        c.fillStyle = solid; c.fillRect(0, 0, W, H); painted = true;
      }
    } catch (err) { painted = false; }
    if (painted) return;
    var bg = c.createLinearGradient(0, 0, W, H);
    bg.addColorStop(0, PV_BASE.hi);
    bg.addColorStop(0.52, PV_BASE.mid);
    bg.addColorStop(1, PV_BASE.lo);
    c.fillStyle = bg;
    c.fillRect(0, 0, W, H);
    c.save();
    c.strokeStyle = cssRgba(P, 0.055);
    c.lineWidth = 0.8;
    var step = W >= 600 ? 40 : 28;
    var gx;
    for (gx = 0; gx <= W; gx += step) {
      c.beginPath();
      c.moveTo(gx + 0.5, 0);
      c.lineTo(gx + 0.5, H);
      c.stroke();
    }
    for (gx = 0; gx <= H; gx += step) {
      c.beginPath();
      c.moveTo(0, gx + 0.5);
      c.lineTo(W, gx + 0.5);
      c.stroke();
    }
    c.restore();
    var g1 = c.createRadialGradient(W * 0.5, H * 0.49, 10, W * 0.5, H * 0.49, W * 0.42);
    g1.addColorStop(0, cssRgba(P, 0.17));
    g1.addColorStop(0.55, cssRgba(P, 0.05));
    g1.addColorStop(1, cssRgba(P, 0));
    c.fillStyle = g1;
    c.fillRect(0, 0, W, H);
    var g2 = c.createRadialGradient(W * 0.9, H * 0.93, 6, W * 0.9, H * 0.93, W * 0.3);
    g2.addColorStop(0, cssRgba(S, 0.12));
    g2.addColorStop(1, cssRgba(S, 0));
    c.fillStyle = g2;
    c.fillRect(0, 0, W, H);
    // 暗角只压在背景层，界面元素的主题色保持纯净
    var v = c.createRadialGradient(W / 2, H / 2, Math.min(W, H) * 0.36, W / 2, H / 2, Math.max(W, H) * 0.72);
    v.addColorStop(0, 'rgba(0,0,0,0)');
    v.addColorStop(1, 'rgba(0,0,0,' + PV_BASE.vign + ')');
    c.fillStyle = v;
    c.fillRect(0, 0, W, H);
  }

  /** 桌面 / 平板：800×450 虚拟画布的完整星盒驾驶舱缩略图。P = 强调色，S = 点缀色，T = 强调色派生的蓝紫粉点缀；
   *  底色 / 文字色来自 previewPalette() 写入的 PV_BASE / PV_INK。 */
  function drawPreviewFull(c, P, S, T, G) {
    var W = 800, H = 450;
    var cream = PV_INK.cream, dim = PV_INK.dim;
    T = T || DEFAULTS.tertiary;
    pvBackdrop(c, W, H, P, S, G);

    /* ---------- 顶栏：载具模式 / 设置 / 星动栏 / 游戏连接 ---------- */
    pvBevel(c, 10, 10, 126, 44, 8, cssRgba(P, 0.10), cssRgba(P, 0.56), 1.2);
    c.save();
    c.strokeStyle = P;
    c.lineWidth = 2.4;
    c.lineCap = 'round';
    for (var mb = 0; mb < 3; mb++) {
      c.beginPath();
      c.moveTo(21 + mb * 5, 37 - mb * 1.5);
      c.lineTo(29 + mb * 5, 22 - mb * 1.5);
      c.stroke();
    }
    c.restore();
    pvText(c, '载具模式', 50, 26, 13, cream, true, 'left');
    pvText(c, '点击切换模式', 50, 41, 8, dim, false, 'left');
    pvText(c, 'MODE', 128, 41, 6.8, cssRgba(P, 0.9), true, 'right', PV_EN, 0.8);

    pvBevel(c, 144, 10, 38, 44, 7, cssRgba(PV_BASE.mid, 0.86), cssRgba(P, 0.4), 1.0);
    c.save();
    c.strokeStyle = P;
    c.lineWidth = 1.5;
    c.lineCap = 'round';
    for (var sl = 0; sl < 3; sl++) {
      var sy2 = 21 + sl * 6;
      c.beginPath();
      c.moveTo(153, sy2);
      c.lineTo(173, sy2);
      c.stroke();
      c.fillStyle = P;
      c.beginPath();
      c.arc(158 + ((sl * 7 + 2) % 12), sy2, 1.8, 0, TAU);
      c.fill();
    }
    c.restore();

    // 星动栏（Star Bar）：左制造商 / 中 STARBOX / 右当前位置；主色描边与强调线，副色光点
    c.save();
    c.shadowColor = cssRgba(P, 0.5);
    c.shadowBlur = 14;
    var sbg = c.createLinearGradient(190, 10, 610, 54);
    sbg.addColorStop(0, PV_BASE.hi);
    sbg.addColorStop(1, mixHex(PV_BASE.mid, P, 0.10));
    roundRectPath(c, 190, 10, 420, 44, 10);
    c.fillStyle = sbg;
    c.fill();
    c.restore();
    roundRectPath(c, 190, 10, 420, 44, 10);
    c.lineWidth = 1.8;
    c.strokeStyle = cssRgba(P, 0.92);
    c.stroke();
    c.fillStyle = P;
    roundRectPath(c, 200, 22, 3.5, 20, 1.7);
    c.fill();
    pvText(c, '飞船制造商 · MANUFACTURER', 211, 22, 7.2, dim, false, 'left', PV_EN, 0.4);
    pvText(c, 'ROBERTS SPACE IND.', 211, 37, 12.5, cream, true, 'left', PV_EN, 0.4);
    pvLine(c, 211, 48, 300, 48, cssRgba(P, 0.62), 1.2);
    c.fillStyle = S;
    c.beginPath();
    c.arc(304, 48, 1.8, 0, TAU);
    c.fill();
    pvText(c, 'STARBOX', 400, 33, 11.5, mixHex(P, cream, 0.35), true, 'center', PV_EN, 2.2);
    c.fillStyle = cssRgba(P, 0.45);
    c.fillRect(338, 21.5, 26, 1.1);
    c.fillRect(436, 21.5, 26, 1.1);
    c.fillRect(338, 46.5, 26, 1.1);
    c.fillRect(436, 46.5, 26, 1.1);
    c.fillStyle = P;
    c.beginPath();
    c.arc(400, 22, 1.5, 0, TAU);
    c.fill();
    c.fillStyle = S;
    c.beginPath();
    c.arc(400, 47, 1.5, 0, TAU);
    c.fill();
    pvText(c, '当前位置 · LOCATION', 589, 22, 7.2, dim, false, 'right', PV_EN, 0.4);
    pvText(c, 'AREA 18', 589, 37, 12.5, cream, true, 'right', PV_EN, 0.5);
    pvLine(c, 508, 48, 589, 48, cssRgba(P, 0.62), 1.2);
    c.fillStyle = S;
    c.beginPath();
    c.arc(504, 48, 1.8, 0, TAU);
    c.fill();

    pvBevel(c, 620, 10, 170, 44, 8, cssRgba(PV_BASE.mid, 0.9), cssRgba(S, 0.55), 1.1);
    pvStar(c, 638, 32, 7.5, S);
    pvText(c, '游戏连接', 652, 26, 13, cream, true, 'left');
    pvText(c, '预览模式 · PREVIEW', 652, 40, 7.2, dim, false, 'left', PV_EN, 0.4);
    pvRound(c, 752, 24, 28, 17, 6, cssRgba(S, 0.16), cssRgba(S, 0.85), 1);
    pvText(c, 'LIVE', 766, 32.8, 6.4, S, true, 'center', PV_EN, 0.8);

    /* ---------- 左右两侧驾驶舱大按键 ---------- */
    function bigKey(x, y, w, h, cn, status, en, active) {
      if (active) {
        var fill = mixHex(PV_BASE.mid, '#FFFFFF', 0.58);   // 17.0.6-Alpha1261231_3：侧键填充跟随背景色族（点亮 = 底色提亮）
        var ink = contrastInk(fill);
        c.save();
        c.shadowColor = cssRgba(P, 0.5);
        c.shadowBlur = 14;
        pvBevel(c, x, y, w, h, 11, fill, mixHex(P, '#FFFFFF', 0.35), 1.3);
        c.restore();
        pvText(c, cn, x + w / 2, y + h * 0.35, 18, ink, true, 'center');
        pvText(c, status, x + w / 2, y + h * 0.61, 11.5, cssRgba(ink, 0.82), true, 'center');
        pvText(c, en, x + w / 2, y + h * 0.82, 7, cssRgba(ink, 0.66), true, 'center', PV_EN, 0.9);
      } else {
        pvBevel(c, x, y, w, h, 11, cssRgba(PV_BASE.mid, 0.9), cssRgba(P, 0.82), 1.15);
        c.fillStyle = cssRgba(P, 0.9);
        roundRectPath(c, x + 8, y + 16, 2.5, h - 32, 1.2);
        c.fill();
        pvText(c, cn, x + w / 2 + 2, y + h * 0.35, 17, cream, true, 'center');
        pvText(c, status, x + w / 2 + 2, y + h * 0.60, 10.5, mixHex(P, dim, 0.4), true, 'center');
        pvText(c, en, x + w / 2 + 2, y + h * 0.81, 7, dim, true, 'center', PV_EN, 0.9);
      }
    }
    bigKey(10, 62, 150, 74, '起落架', '已收起', 'GEAR', false);
    bigKey(10, 144, 150, 74, '垂直起降', '已关闭', 'VTOL', false);
    bigKey(10, 226, 150, 74, '机翼变形', '已收起', 'WING', false);
    bigKey(10, 308, 150, 74, '耦合', '耦合', 'COUPLED', true);
    bigKey(640, 62, 150, 74, '采矿', '已就绪', 'MINING', false);
    bigKey(640, 144, 150, 74, '打捞', '待命', 'SALVAGE', false);
    bigKey(640, 226, 150, 74, '高级 HUD', '开启', 'ADV HUD', false);
    bigKey(640, 308, 150, 74, '船灯', '开', 'LIGHTS', true);

    /* ---------- 居中标题与左右数据列 ---------- */
    pvText(c, 'Aurora Mk2', 400, 76, 20, cream, true, 'center');
    pvText(c, 'ROBERTS SPACE INDUSTRIES · RSI_AURORA_MK2', 400, 93, 7, dim, false, 'center', PV_EN, 0.7);

    pvText(c, '飞行数据', 164, 116, 11.5, cream, true, 'left');
    pvText(c, 'FLIGHT DATA', 300, 117, 6.6, dim, true, 'right', PV_EN, 0.8);
    pvLine(c, 164, 126, 300, 126, cssRgba(P, 0.36), 1);
    var leftRows = [
      ['高度 ASL', '1250 m', cream], ['雷达高度', '420 m', cream], ['垂直速度', '-12.5 m/s', cream],
      ['航向', '275°', cream], ['大气密度', '1.12', cream], ['状态', '飞行中', P]
    ];
    for (var li = 0; li < leftRows.length; li++) {
      var ly = 143 + li * 25;
      pvText(c, leftRows[li][0], 164, ly, 9.6, dim, false, 'left');
      pvText(c, leftRows[li][1], 300, ly, 11.6, leftRows[li][2], true, 'right');
      if (li < leftRows.length - 1) pvLine(c, 164, ly + 12, 300, ly + 12, cssRgba(P, 0.10), 1);
    }
    pvText(c, '动力与燃料', 500, 116, 11.5, cream, true, 'left');
    pvText(c, 'POWER & FUEL', 636, 117, 6.6, dim, true, 'right', PV_EN, 0.8);
    pvLine(c, 500, 126, 636, 126, cssRgba(P, 0.36), 1);
    var rightRows = [
      ['G 当前', '2.4', cream], ['G 峰值', '6.1', cream], ['加力储备', '78%', cream],
      ['推力输出', '35%', cream], ['量子燃料', '62%', S], ['主模式', '战斗', S]
    ];
    for (var ri = 0; ri < rightRows.length; ri++) {
      var ry = 143 + ri * 25;
      pvText(c, rightRows[ri][0], 500, ry, 9.6, dim, false, 'left');
      pvText(c, rightRows[ri][1], 636, ry, 11.6, rightRows[ri][2], true, 'right');
      if (ri < rightRows.length - 1) pvLine(c, 500, ry + 12, 636, ry + 12, cssRgba(P, 0.10), 1);
    }

    /* ---------- 中央雷达 / 护盾仪表 ---------- */
    var gx = 400, gy = 212;
    c.save();
    var glow = c.createRadialGradient(gx, gy, 10, gx, gy, 112);
    glow.addColorStop(0, cssRgba(P, 0.24));
    glow.addColorStop(0.6, cssRgba(P, 0.07));
    glow.addColorStop(1, cssRgba(P, 0));
    c.fillStyle = glow;
    c.beginPath();
    c.arc(gx, gy, 112, 0, TAU);
    c.fill();
    c.restore();
    for (var ti = 0; ti < 60; ti++) {
      var ta = (-90 + ti * 6) * RAD;
      var major = ti % 5 === 0;
      var r0 = major ? 75 : 78;
      pvLine(c, gx + Math.cos(ta) * r0, gy + Math.sin(ta) * r0, gx + Math.cos(ta) * 82, gy + Math.sin(ta) * 82, major ? cssRgba(P, 0.78) : cssRgba(P, 0.32), major ? 1.6 : 1);
    }
    c.beginPath();
    c.arc(gx, gy, 72, 0, TAU);
    c.strokeStyle = cssRgba(P, 0.26);
    c.lineWidth = 1.1;
    c.stroke();
    c.beginPath();
    c.arc(gx, gy, 65, 0, TAU);
    c.strokeStyle = cssRgba(P, 0.16);
    c.lineWidth = 7;
    c.lineCap = 'round';
    c.stroke();
    c.save();
    c.shadowColor = cssRgba(P, 0.7);
    c.shadowBlur = 10;
    c.beginPath();
    c.arc(gx, gy, 65, (-90) * RAD, (-90 + 360 * 0.86) * RAD, false);
    c.strokeStyle = P;
    c.lineWidth = 6;
    c.lineCap = 'round';
    c.stroke();
    c.restore();
    // 蓝紫粉点缀（强调色派生）：护盾预警弧段
    c.beginPath();
    c.arc(gx, gy, 65, 148 * RAD, 178 * RAD, false);
    c.strokeStyle = T;
    c.lineWidth = 3;
    c.lineCap = 'round';
    c.stroke();
    c.beginPath();
    c.arc(gx, gy, 52, 0, TAU);
    c.strokeStyle = cssRgba(P, 0.20);
    c.lineWidth = 1;
    c.stroke();
    c.beginPath();
    c.arc(gx, gy, 40, 0, TAU);
    c.strokeStyle = cssRgba(P, 0.16);
    c.lineWidth = 1;
    c.stroke();
    c.save();
    c.beginPath();
    c.moveTo(gx, gy);
    c.arc(gx, gy, 52, (-35) * RAD, 15 * RAD, false);
    c.closePath();
    var sweep = c.createRadialGradient(gx, gy, 4, gx, gy, 52);
    sweep.addColorStop(0, cssRgba(P, 0.32));
    sweep.addColorStop(1, cssRgba(P, 0));
    c.fillStyle = sweep;
    c.fill();
    c.restore();
    pvLine(c, gx, gy, gx + Math.cos(15 * RAD) * 52, gy + Math.sin(15 * RAD) * 52, cssRgba(P, 0.6), 1.3);
    c.fillStyle = S;
    c.beginPath();
    c.arc(gx + 24, gy - 18, 2, 0, TAU);
    c.fill();
    c.fillStyle = P;
    c.beginPath();
    c.arc(gx - 22, gy + 14, 1.7, 0, TAU);
    c.fill();
    c.fillStyle = T;
    c.beginPath();
    c.arc(gx + 10, gy + 28, 1.5, 0, TAU);
    c.fill();
    pvText(c, 'HULL · 装甲', gx, 155, 8, dim, true, 'center', PV_EN, 0.8);
    c.save();
    c.shadowColor = cssRgba(P, 0.65);
    c.shadowBlur = 16;
    pvText(c, '86', gx, gy + 2, 58, mixHex(P, cream, 0.72), true, 'center', PV_EN, 0.5);
    c.restore();
    pvText(c, '护盾 100%', gx, 262, 9.5, mixHex(P, cream, 0.25), true, 'center');
    pvRound(c, gx - 42, 270, 84, 4, 2, cssRgba(P, 0.2), null, 0);
    pvRound(c, gx - 42, 270, 84 * 0.86, 4, 2, P, null, 0);

    // 副色警示 pill
    pvRound(c, 326, 301, 148, 21, 7, cssRgba(S, 0.15), cssRgba(S, 0.78), 1.2);
    c.fillStyle = S;
    c.beginPath();
    c.moveTo(340, 315.5);
    c.lineTo(345, 306.5);
    c.lineTo(350, 315.5);
    c.closePath();
    c.fill();
    pvText(c, '船体预警 · 86%', 358, 311.5, 9.6, S, true, 'left');
    // 蓝紫粉点缀光点（强调色派生）
    c.fillStyle = T;
    c.beginPath();
    c.arc(464, 311.5, 1.8, 0, TAU);
    c.fill();

    pvText(c, '飞行', 386, 341, 12, cream, true, 'right');
    pvText(c, 'FLIGHT', 394, 343, 7, dim, true, 'left', PV_EN, 0.8);
    for (var di = 0; di < 5; di++) {
      c.fillStyle = di === 0 ? P : cssRgba(P, 0.35);
      c.fillRect(368 + di * 12, 352, 8, 2);
    }

    /* ---------- 底部：方向键 / 申请降落起飞 / 速度 / 模式切换 ---------- */
    pvBevel(c, 10, 398, 120, 42, 10, cssRgba(PV_BASE.mid, 0.9), cssRgba(P, 0.82), 1.15);
    pvChevrons(c, 70, 419, -1, P);
    c.save();
    c.shadowColor = cssRgba(S, 0.35);
    c.shadowBlur = 10;
    pvBevel(c, 138, 398, 138, 42, 10, cssRgba(S, 0.18), cssRgba(S, 0.88), 1.4);
    c.restore();
    pvText(c, '申请降落/起飞', 207, 414, 11.5, cream, true, 'center');
    pvText(c, 'ATC REQUEST', 207, 429, 6.4, cssRgba(S, 0.85), true, 'center', PV_EN, 1);
    pvRound(c, 284, 398, 248, 42, 10, cssRgba(PV_BASE.mid, 0.9), cssRgba(P, 0.4), 1.1);
    pvText(c, '速度 SPEED', 294, 407, 6.6, dim, true, 'left', PV_EN, 0.7);
    pvText(c, '312', 294, 424, 24, cream, true, 'left', PV_EN, 0.5);
    pvText(c, 'm/s', 346, 428, 8.2, dim, true, 'left', PV_EN, 0.3);
    for (var si = 0; si < 26; si++) {
      c.fillStyle = si < 18 ? P : cssRgba(P, 0.18);
      roundRectPath(c, 368 + si * 5.8, 414, 3.4, 13, 1.4);
      c.fill();
    }
    pvText(c, '推力输出 35% · 加力储备 78%', 368, 433, 6.4, dim, false, 'left', PV_CN, 0.2);
    var sInk = contrastInk(S);
    c.save();
    c.shadowColor = cssRgba(S, 0.45);
    c.shadowBlur = 12;
    pvBevel(c, 540, 398, 126, 42, 10, S, mixHex(S, '#FFFFFF', 0.38), 1.3);
    c.restore();
    c.save();
    pvBevel(c, 540, 398, 126, 42, 10, null, null, 0);
    c.clip();
    var sh = c.createLinearGradient(0, 398, 0, 440);
    sh.addColorStop(0, 'rgba(255,255,255,0.22)');
    sh.addColorStop(0.45, 'rgba(255,255,255,0)');
    c.fillStyle = sh;
    c.fillRect(540, 398, 126, 42);
    c.restore();
    pvText(c, '模式切换', 603, 413, 11.5, sInk, true, 'center');
    pvText(c, 'MASTER MODE', 603, 428, 6.2, cssRgba(sInk, 0.7), true, 'center', PV_EN, 1);
    pvBevel(c, 674, 398, 116, 42, 10, cssRgba(PV_BASE.mid, 0.9), cssRgba(P, 0.82), 1.15);
    pvChevrons(c, 732, 419, 1, P);
  }

  /** 移动端：420×236 虚拟画布的简化版驾驶舱缩略图（字号更大、信息更少，保证清晰）。 */
  function drawPreviewCompact(c, P, S, T, G) {
    var W = 420, H = 236;
    var cream = PV_INK.cream, dim = PV_INK.dim;
    T = T || DEFAULTS.tertiary;
    pvBackdrop(c, W, H, P, S, G);

    // 星动栏
    c.save();
    c.shadowColor = cssRgba(P, 0.5);
    c.shadowBlur = 12;
    var sbg = c.createLinearGradient(8, 8, 412, 40);
    sbg.addColorStop(0, PV_BASE.hi);
    sbg.addColorStop(1, mixHex(PV_BASE.mid, P, 0.10));
    roundRectPath(c, 8, 8, 404, 32, 9);
    c.fillStyle = sbg;
    c.fill();
    c.restore();
    roundRectPath(c, 8, 8, 404, 32, 9);
    c.strokeStyle = cssRgba(P, 0.92);
    c.lineWidth = 1.5;
    c.stroke();
    c.fillStyle = P;
    roundRectPath(c, 15, 18, 3, 13, 1.5);
    c.fill();
    pvText(c, 'AURORA MK2', 23, 24, 10.5, cream, true, 'left', PV_EN, 0.5);
    pvLine(c, 23, 35, 96, 35, cssRgba(P, 0.62), 1);
    c.fillStyle = S;
    c.beginPath();
    c.arc(100, 35, 1.6, 0, TAU);
    c.fill();
    pvText(c, 'STARBOX', 210, 24, 10.5, mixHex(P, cream, 0.35), true, 'center', PV_EN, 2);
    c.fillStyle = cssRgba(P, 0.45);
    c.fillRect(166, 14, 18, 1);
    c.fillRect(236, 14, 18, 1);
    c.fillRect(166, 34, 18, 1);
    c.fillRect(236, 34, 18, 1);
    c.fillStyle = S;
    c.beginPath();
    c.arc(210, 14.5, 1.3, 0, TAU);
    c.fill();
    pvText(c, 'AREA 18', 398, 24, 10.5, cream, true, 'right', PV_EN, 0.5);
    pvLine(c, 330, 35, 398, 35, cssRgba(P, 0.62), 1);
    c.fillStyle = S;
    c.beginPath();
    c.arc(326, 35, 1.6, 0, TAU);
    c.fill();

    // 左右按键
    pvBevel(c, 8, 48, 76, 40, 9, cssRgba(PV_BASE.mid, 0.9), cssRgba(P, 0.82), 1.15);
    c.fillStyle = cssRgba(P, 0.9);
    roundRectPath(c, 14, 57, 2.2, 22, 1.1);
    c.fill();
    pvText(c, '起落架', 48, 63, 11.5, cream, true, 'center');
    pvText(c, 'GEAR', 48, 77, 6.6, dim, true, 'center', PV_EN, 0.8);
    var pFill = mixHex(PV_BASE.mid, '#FFFFFF', 0.58);
    var pInk = contrastInk(pFill);
    c.save();
    c.shadowColor = cssRgba(P, 0.45);
    c.shadowBlur = 12;
    pvBevel(c, 8, 94, 76, 40, 9, pFill, mixHex(P, '#FFFFFF', 0.35), 1.2);
    c.restore();
    pvText(c, '耦合', 46, 109, 11.5, pInk, true, 'center');
    pvText(c, 'COUPLED', 46, 123, 6.4, cssRgba(pInk, 0.68), true, 'center', PV_EN, 0.8);
    pvBevel(c, 336, 48, 76, 40, 9, cssRgba(PV_BASE.mid, 0.9), cssRgba(P, 0.82), 1.15);
    pvText(c, '采矿', 374, 63, 11.5, cream, true, 'center');
    pvText(c, 'MINING', 374, 77, 6.6, dim, true, 'center', PV_EN, 0.8);
    var sInk = contrastInk(S);
    c.save();
    c.shadowColor = cssRgba(S, 0.45);
    c.shadowBlur = 12;
    pvBevel(c, 336, 94, 76, 40, 9, S, mixHex(S, '#FFFFFF', 0.38), 1.2);
    c.restore();
    pvText(c, '模式切换', 374, 109, 9.6, sInk, true, 'center');
    pvText(c, 'MASTER', 374, 123, 6.2, cssRgba(sInk, 0.7), true, 'center', PV_EN, 0.9);

    // 标题 + 雷达
    pvText(c, 'Aurora Mk2', 210, 57, 14, cream, true, 'center');
    pvText(c, 'ROBERTS SPACE IND.', 210, 69, 6.2, dim, false, 'center', PV_EN, 0.6);
    var gx = 210, gy = 122;
    c.save();
    var glow = c.createRadialGradient(gx, gy, 4, gx, gy, 62);
    glow.addColorStop(0, cssRgba(P, 0.24));
    glow.addColorStop(1, cssRgba(P, 0));
    c.fillStyle = glow;
    c.beginPath();
    c.arc(gx, gy, 62, 0, TAU);
    c.fill();
    c.restore();
    for (var ti = 0; ti < 36; ti++) {
      var ta = (-90 + ti * 10) * RAD;
      var major = ti % 3 === 0;
      pvLine(c, gx + Math.cos(ta) * (major ? 40 : 42), gy + Math.sin(ta) * (major ? 40 : 42), gx + Math.cos(ta) * 46, gy + Math.sin(ta) * 46, major ? cssRgba(P, 0.75) : cssRgba(P, 0.3), major ? 1.3 : 0.9);
    }
    c.beginPath();
    c.arc(gx, gy, 38, 0, TAU);
    c.strokeStyle = cssRgba(P, 0.16);
    c.lineWidth = 4.6;
    c.lineCap = 'round';
    c.stroke();
    c.save();
    c.shadowColor = cssRgba(P, 0.7);
    c.shadowBlur = 8;
    c.beginPath();
    c.arc(gx, gy, 38, (-90) * RAD, (-90 + 360 * 0.86) * RAD, false);
    c.strokeStyle = P;
    c.lineWidth = 4.2;
    c.lineCap = 'round';
    c.stroke();
    c.restore();
    c.beginPath();
    c.arc(gx, gy, 38, 148 * RAD, 178 * RAD, false);
    c.strokeStyle = T;
    c.lineWidth = 2.2;
    c.lineCap = 'round';
    c.stroke();
    c.beginPath();
    c.arc(gx, gy, 30, 0, TAU);
    c.strokeStyle = cssRgba(P, 0.2);
    c.lineWidth = 0.9;
    c.stroke();
    c.beginPath();
    c.arc(gx, gy, 22, 0, TAU);
    c.strokeStyle = cssRgba(P, 0.16);
    c.lineWidth = 0.9;
    c.stroke();
    c.save();
    c.beginPath();
    c.moveTo(gx, gy);
    c.arc(gx, gy, 30, (-35) * RAD, 10 * RAD, false);
    c.closePath();
    var sw = c.createRadialGradient(gx, gy, 2, gx, gy, 30);
    sw.addColorStop(0, cssRgba(P, 0.3));
    sw.addColorStop(1, cssRgba(P, 0));
    c.fillStyle = sw;
    c.fill();
    c.restore();
    pvLine(c, gx, gy, gx + Math.cos(10 * RAD) * 30, gy + Math.sin(10 * RAD) * 30, cssRgba(P, 0.55), 1);
    c.fillStyle = S;
    c.beginPath();
    c.arc(gx + 14, gy - 9, 1.7, 0, TAU);
    c.fill();
    pvText(c, 'HULL · 装甲', gx, 97, 6.6, dim, true, 'center', PV_EN, 0.6);
    c.save();
    c.shadowColor = cssRgba(P, 0.65);
    c.shadowBlur = 11;
    pvText(c, '86', gx, gy + 2, 29, mixHex(P, cream, 0.72), true, 'center', PV_EN, 0.4);
    c.restore();
    pvText(c, '护盾 100%', gx, 147, 7.6, mixHex(P, cream, 0.25), true, 'center');

    // 副色警示 pill
    pvRound(c, 146, 172, 128, 16, 5, cssRgba(S, 0.16), cssRgba(S, 0.8), 1);
    c.fillStyle = S;
    c.beginPath();
    c.moveTo(159, 183.5);
    c.lineTo(163, 176);
    c.lineTo(167, 183.5);
    c.closePath();
    c.fill();
    pvText(c, '船体预警 · 86%', 173, 180, 7.8, S, true, 'left');
    // 蓝紫粉点缀光点（强调色派生）
    c.fillStyle = T;
    c.beginPath();
    c.arc(266, 180, 1.5, 0, TAU);
    c.fill();

    // 底部：ATC / 速度 / 方向键
    pvBevel(c, 8, 196, 100, 32, 8, cssRgba(S, 0.18), cssRgba(S, 0.88), 1.2);
    pvText(c, '申请降落/起飞', 58, 207, 8.6, cream, true, 'center');
    pvText(c, 'ATC REQUEST', 58, 218, 5.8, cssRgba(S, 0.85), true, 'center', PV_EN, 0.7);
    pvRound(c, 114, 196, 188, 32, 8, cssRgba(PV_BASE.mid, 0.9), cssRgba(P, 0.4), 1);
    pvText(c, '312', 124, 211, 16, cream, true, 'left', PV_EN, 0.4);
    pvText(c, 'm/s', 153, 214, 7, dim, true, 'left', PV_EN, 0.2);
    for (var si = 0; si < 16; si++) {
      c.fillStyle = si < 11 ? P : cssRgba(P, 0.18);
      roundRectPath(c, 175 + si * 7.2, 205, 4.2, 11, 1.6);
      c.fill();
    }
    pvText(c, '速度 SPEED', 294, 214, 5.8, dim, true, 'right', PV_EN, 0.5);
    pvBevel(c, 310, 196, 102, 32, 8, cssRgba(PV_BASE.mid, 0.9), cssRgba(P, 0.82), 1.05);
    pvChevrons(c, 361, 212, 1, P);
  }

  /** 重绘界面预览。布局尺寸取自 clientWidth/clientHeight（不受打开动画 transform 影响）。 */
  function drawPreview() {
    if (!el.previewCanvas) return;
    var w = el.previewCanvas.clientWidth;
    var h = el.previewCanvas.clientHeight;
    if (w < 8 || h < 8) return;
    var dpr = clamp(global.devicePixelRatio || 1, 1, 3);
    var bw = Math.round(w * dpr), bh = Math.round(h * dpr);
    if (el.previewCanvas.width !== bw || el.previewCanvas.height !== bh) {
      el.previewCanvas.width = bw;
      el.previewCanvas.height = bh;
    }
    state.pvW = w;
    state.pvH = h;
    var c = el.previewCanvas.getContext('2d');
    if (!c) return;
    c.setTransform(1, 0, 0, 1, 0, 0);
    c.clearRect(0, 0, bw, bh);
    var compact = w < 480;
    var VW = compact ? 420 : 800;
    var VH = compact ? 236 : 450;
    c.setTransform(dpr * (w / VW), 0, 0, dpr * (h / VH), 0, 0);
    // T02：预览背景跟随已选渐变预设（gradientGet 可为函数；未提供 = 'diag' 旧观感）
    var G = null;
    try {
      if (typeof state.gradientGet === 'function') G = state.gradientGet();
      else if (typeof state.gradientGet === 'string') G = state.gradientGet;
    } catch (err) { G = null; }
    // 17.0.6-Alpha1261231_3：三槽 = 背景色 / 强调色 / 点缀色 —— 主强调 P = 强调色，暖色 S = 点缀色，
    // 蓝紫粉点缀 T 由强调色派生；底色 / 文字色由背景色派生（previewPalette 写入 PV_BASE / PV_INK）
    var pvPal = previewPalette(state.preview.primary, state.preview.secondary, state.preview.tertiary);
    var dP = state.preview.secondary, dS = state.preview.tertiary, dT = pvPal.tint;
    if (compact) drawPreviewCompact(c, dP, dS, dT, G);
    else drawPreviewFull(c, dP, dS, dT, G);
  }

  /* --------------------------------------------------------- DOM 渲染同步 */

  function setHexState(kind, hint) {
    if (!el.hexWrap) return;
    el.hexWrap.classList.toggle('is-invalid', kind === 'invalid');
    el.hexWrap.classList.toggle('is-typing', kind === 'typing');
    if (el.hex) el.hex.setAttribute('aria-invalid', kind === 'invalid' ? 'true' : 'false');
    if (hint != null && el.hint) {
      el.hint.textContent = hint;
      el.hint.classList.toggle('is-err', kind === 'invalid');
    }
  }

  function render(opts) {
    opts = opts || {};
    var hex = state.hex;
    // 当前编辑槽位的预览色始终跟随色盘当前值
    state.preview[state.slot] = hex;
    el.root.style.setProperty('--sb-tp-pick', hex);
    el.root.style.setProperty('--sb-tp-on-pick', contrastInk(hex));
    el.root.style.setProperty('--sb-tp-primary', state.preview.primary);
    el.root.style.setProperty('--sb-tp-secondary', state.preview.secondary);
    el.root.style.setProperty('--sb-tp-tertiary', state.preview.tertiary);
    el.nowHex.textContent = hex;
    if (!opts.fromInput) {
      el.hex.value = hex;
      setHexState('ok', HINT_IDLE);
    }
    for (var i = 0; i < el.presetBtns.length; i++) {
      var btn = el.presetBtns[i];
      btn.setAttribute('aria-pressed', btn.getAttribute('data-color') === hex ? 'true' : 'false');
    }
    el.hueText.textContent = pad3(Math.round(state.h) % 360) + '°';
    el.satText.textContent = pad2(Math.round(state.s * 100)) + '%';
    el.valText.textContent = pad2(Math.round(state.v * 100)) + '%';
    // 界面预览：三色图例 / 编辑中标记 / 三色数据属性（供集成与测试读取）
    el.pvPrimaryHex.textContent = state.preview.primary;
    el.pvSecondaryHex.textContent = state.preview.secondary;
    el.pvTertiaryHex.textContent = state.preview.tertiary;
    el.pvItemPrimary.classList.toggle('is-editing', state.slot === 'primary');
    el.pvItemSecondary.classList.toggle('is-editing', state.slot === 'secondary');
    el.pvItemTertiary.classList.toggle('is-editing', state.slot === 'tertiary');
    if (el.previewScreen) {
      el.previewScreen.setAttribute('data-primary', state.preview.primary);
      el.previewScreen.setAttribute('data-secondary', state.preview.secondary);
      el.previewScreen.setAttribute('data-tertiary', state.preview.tertiary);
    }
    drawCanvas();
    drawPreview();
  }

  /* ------------------------------------------------------------- 回调派发 */

  function callSafely(fn, arg) {
    if (typeof fn !== 'function') return;
    try {
      fn(arg);
    } catch (err) {
      if (global.console && global.console.error) global.console.error('[SBThemePicker] callback error', err);
    }
  }

  /**
   * 预览同步派发：不依赖 requestAnimationFrame / 定时器，弱机或后台帧被节流时
   * 调用方仍能立即拿到颜色。指针拖拽本身已由浏览器按帧合并 pointermove。
   */
  function queuePreview(hex) {
    if (!state.open) return;
    callSafely(state.cb.onPreview, hex);
  }

  /* ------------------------------------------------------------- 颜色入口 */

  /** 由 HEX 设定颜色；source='input' 时不回写输入框，'silent' 时不触发预览。 */
  function applyHex(value, source) {
    var norm = parseHex(value);
    if (!norm) return false;
    var rgb = hexToRgb(norm);
    var hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    state.hex = norm;
    // 无彩色（灰/黑/白）没有色相：保留当前色相环位置，避免游标乱跳
    if (hsv.s > 0.0001) state.h = hsv.h;
    state.s = hsv.s;
    state.v = hsv.v;
    render({ fromInput: source === 'input' });
    if (source !== 'silent') queuePreview(norm);
    return true;
  }

  function syncFromHsv() {
    var rgb = hsvToRgb(state.h, state.s, state.v);
    state.hex = rgbToHex(rgb.r, rgb.g, rgb.b);
    render({ fromInput: false });
    queuePreview(state.hex);
  }

  /* ------------------------------------------------------------ 生命周期 */

  function finish(kind) {
    if (!state.open) return;
    var cb = state.cb;
    var finalHex = state.hex;
    var initialHex = state.initialHex;
    if (kind === 'commit') state.known[state.slot] = finalHex;
    closeInternal(true);
    if (kind === 'commit') callSafely(cb.onCommit, finalHex);
    else callSafely(cb.onCancel, initialHex);
  }

  function closeInternal(restoreFocus) {
    var focusBack = state.prevFocus;
    state.open = false;
    state.drag = null;
    state.backdropDown = false;
    state.cb = { onPreview: null, onCommit: null, onCancel: null };
    state.prevFocus = null;
    if (el.root) {
      el.root.hidden = true;
      el.root.classList.remove('is-open');
    }
    if (restoreFocus !== false && focusBack && focusBack !== doc.body) {
      try {
        if (doc.contains(focusBack) && typeof focusBack.focus === 'function') focusBack.focus({ preventScroll: true });
      } catch (err) {}
    }
  }

  function open(opts) {
    opts = opts || {};
    build();

    // 若已有色盘打开：按「取消」结束上一会话，再打开新会话
    var keepFocus = state.prevFocus;
    if (state.open) {
      var prevCb = state.cb;
      var prevInitial = state.initialHex;
      closeInternal(false);
      callSafely(prevCb.onCancel, prevInitial);
    } else {
      keepFocus = doc.activeElement;
    }

    var slot = opts.slot === 'secondary' || opts.slot === 'tertiary' ? opts.slot : 'primary';
    var slotInfo = SLOTS[slot];
    var initialHex = parseHex(opts.value) || DEFAULTS[slot];
    var defaultHex = parseHex(opts.defaultValue) || DEFAULTS[slot];
    var title = (typeof opts.title === 'string' && opts.title.trim()) ? opts.title.trim() : slotInfo.title;
    var subtitle = (typeof opts.subtitle === 'string' && opts.subtitle.trim()) ? opts.subtitle.trim() : slotInfo.en;

    state.slot = slot;
    state.initialHex = initialHex;
    state.defaultHex = defaultHex;
    state.preview = resolveThemeColors(opts, slot, initialHex);
    state.cb = {
      onPreview: typeof opts.onPreview === 'function' ? opts.onPreview : null,
      onCommit: typeof opts.onCommit === 'function' ? opts.onCommit : null,
      onCancel: typeof opts.onCancel === 'function' ? opts.onCancel : null
    };
    // 17.0.6-Alpha1261230_8 T02：界面底色渐变预设（函数每次重绘求值；字符串按值；空 = 默认对角观感）
    state.gradientGet = (typeof opts.gradient === 'function' || typeof opts.gradient === 'string') ? opts.gradient : null;

    el.title.textContent = title;
    el.subEn.textContent = subtitle;
    el.slot.textContent = slotInfo.badge;
    el.pvTitle.textContent = '编辑 · ' + slotInfo.title;
    el.reset.title = '恢复默认 ' + defaultHex;
    el.root.setAttribute('data-slot', slot);

    var rgb = hexToRgb(initialHex);
    var hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
    state.hex = initialHex;
    state.h = hsv.h;
    state.s = hsv.s;
    state.v = hsv.v;
    state.drag = null;
    state.prevFocus = keepFocus || null;
    state.open = true;

    el.hex.value = initialHex;
    setHexState('ok', HINT_IDLE);
    el.root.hidden = false;
    el.root.classList.add('is-open');

    resizeCanvas();
    render();

    // 焦点落在对话框本身（tabindex=-1）：不主动弹软键盘，Tab 可进入各控件
    try { el.frame.focus({ preventScroll: true }); }
    catch (err) { try { el.frame.focus(); } catch (err2) {} }
  }

  function close() {
    finish('cancel');
  }

  function commit() {
    if (!state.open) return;
    var raw = el.hex.value.trim();
    if (raw) {
      var norm = parseHex(raw);
      if (!norm) {
        setHexState('invalid', HINT_ERR);
        try { el.hex.focus({ preventScroll: true }); el.hex.select(); } catch (err) {}
        return;
      }
      if (norm !== state.hex) {
        // 例如 3 位简写：尚未实时应用，确定时补上
        var rgb = hexToRgb(norm);
        var hsv = rgbToHsv(rgb.r, rgb.g, rgb.b);
        state.hex = norm;
        state.preview[state.slot] = norm;
        if (hsv.s > 0.0001) state.h = hsv.h;
        state.s = hsv.s;
        state.v = hsv.v;
      }
    }
    finish('commit');
  }

  /* ------------------------------------------------------------ 键盘事件 */

  function focusables() {
    var nodes = el.frame.querySelectorAll('button:not([disabled]), input:not([disabled]), [href], [tabindex]:not([tabindex="-1"])');
    var list = [];
    for (var i = 0; i < nodes.length; i++) {
      var n = nodes[i];
      if (n.getClientRects().length > 0) list.push(n);
    }
    return list;
  }

  function trapTab(ev) {
    var list = focusables();
    if (!list.length) { ev.preventDefault(); return; }
    var first = list[0];
    var last = list[list.length - 1];
    var active = doc.activeElement;
    var inside = active && (active === el.frame || el.frame.contains(active));
    if (ev.shiftKey) {
      if (!inside || active === first) { ev.preventDefault(); try { last.focus({ preventScroll: true }); } catch (err) { last.focus(); } }
    } else if (!inside || active === last) {
      ev.preventDefault();
      try { first.focus({ preventScroll: true }); } catch (err) { first.focus(); }
    }
  }

  function onWindowKeyDown(ev) {
    if (!state.open) return;
    if (ev.key === 'Escape') {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
      finish('cancel');
      return;
    }
    if (ev.key === 'Tab') {
      trapTab(ev);
      return;
    }
    // 焦点意外落到浮层外：吞掉按键并收回到对话框，避免底层画布响应快捷键
    var t = ev.target;
    var inside = t && (t === el.root || el.root.contains(t));
    if (!inside) {
      ev.preventDefault();
      ev.stopPropagation();
      if (ev.stopImmediatePropagation) ev.stopImmediatePropagation();
      try { el.frame.focus({ preventScroll: true }); } catch (err) {}
    }
  }

  /* -------------------------------------------------------------- HEX 输入 */

  function onHexInput() {
    if (!state.open) return;
    var raw = el.hex.value.trim();
    if (!raw) {
      setHexState('typing', HINT_TYPING);
      return;
    }
    var body = raw.charAt(0) === '#' ? raw.slice(1) : raw;
    if (!HEX_CHARS_RE.test(body) || body.length > 6) {
      setHexState('invalid', HINT_ERR);
      return;
    }
    if (body.length === 6) {
      var norm = '#' + body.toUpperCase();
      if (norm !== state.hex) applyHex(norm, 'input');
      setHexState('ok', HINT_IDLE);
    } else {
      // 1~5 位（含合法 3 位简写）等待继续输入；3 位在失焦/回车时生效
      setHexState('typing', HINT_TYPING);
    }
  }

  function onHexBlur() {
    if (!state.open) return;
    var raw = el.hex.value.trim();
    if (!raw) {
      el.hex.value = state.hex;
      setHexState('ok', HINT_IDLE);
      return;
    }
    var norm = parseHex(raw);
    if (norm) {
      if (norm !== state.hex) applyHex(norm, 'input');
      el.hex.value = norm;
      setHexState('ok', HINT_IDLE);
    } else {
      el.hex.value = state.hex;
      setHexState('ok', HINT_IDLE);
    }
  }

  function onHexKeyDown(ev) {
    if (ev.key === 'Enter' && !ev.isComposing) {
      ev.preventDefault();
      commit();
    } else if (ev.key === 'Escape') {
      // 统一交给 window 捕获层处理（取消）
      ev.preventDefault();
    }
  }

  /* -------------------------------------------------------------- 指针事件 */

  function canvasPoint(ev) {
    var rect = el.canvas.getBoundingClientRect();
    var w = rect.width || state.size, h = rect.height || state.size;
    return {
      x: (ev.clientX - rect.left) * (state.size / w),
      y: (ev.clientY - rect.top) * (state.size / h)
    };
  }

  function pickZone(x, y) {
    var g = state.geom, slack = 5;
    if (x >= g.svX - slack && x <= g.svX + g.svSide + slack && y >= g.svY - slack && y <= g.svY + g.svSide + slack) return 'sv';
    return 'hue';
  }

  function applyPointer(x, y) {
    var g = state.geom;
    if (!g) return;
    if (state.drag && state.drag.zone === 'sv') {
      state.s = clamp((x - g.svX) / g.svSide, 0, 1);
      state.v = clamp(1 - (y - g.svY) / g.svSide, 0, 1);
    } else {
      var deg = Math.atan2(y - g.cy, x - g.cx) / RAD + 90;
      state.h = wrapHue(deg);
    }
    syncFromHsv();
  }

  function onCanvasDown(ev) {
    if (!state.open || !state.geom) return;
    if (ev.pointerType === 'mouse' && ev.button !== 0) return;
    if (ev.isPrimary === false) return;
    ev.preventDefault();
    var p = canvasPoint(ev);
    state.drag = { id: ev.pointerId, zone: pickZone(p.x, p.y) };
    try { el.canvas.setPointerCapture(ev.pointerId); } catch (err) {}
    try { el.canvas.focus({ preventScroll: true }); } catch (err2) {}
    applyPointer(p.x, p.y);
  }

  function onCanvasMove(ev) {
    if (!state.open || !state.drag || ev.pointerId !== state.drag.id) return;
    ev.preventDefault();
    var p = canvasPoint(ev);
    applyPointer(p.x, p.y);
  }

  function onCanvasUp(ev) {
    if (!state.drag || (ev && ev.pointerId !== state.drag.id)) return;
    state.drag = null;
    if (ev) {
      try { el.canvas.releasePointerCapture(ev.pointerId); } catch (err) {}
    }
  }

  function onCanvasKeyDown(ev) {
    if (!state.open) return;
    var changed = true;
    var big = ev.shiftKey;
    if (ev.key === 'ArrowLeft') state.h = wrapHue(state.h - (big ? 10 : 2));
    else if (ev.key === 'ArrowRight') state.h = wrapHue(state.h + (big ? 10 : 2));
    else if (ev.key === 'ArrowUp') state.v = clamp(state.v + (big ? 0.1 : 0.02), 0, 1);
    else if (ev.key === 'ArrowDown') state.v = clamp(state.v - (big ? 0.1 : 0.02), 0, 1);
    else if (ev.key === 'PageUp') state.s = clamp(state.s + 0.05, 0, 1);
    else if (ev.key === 'PageDown') state.s = clamp(state.s - 0.05, 0, 1);
    else changed = false;
    if (changed) {
      ev.preventDefault();
      syncFromHsv();
    }
  }

  /* ------------------------------------------------------------ 构建与事件 */

  function build() {
    if (state.built) return;
    state.built = true;

    var root = doc.createElement('div');
    root.className = 'sb-tp-root';
    root.id = 'sbThemePicker';
    root.hidden = true;
    root.setAttribute('data-sb-theme-picker', '');
    root.innerHTML = template();
    (doc.body || doc.documentElement).appendChild(root);

    el.root = root;
    el.frame = root.querySelector('#sbTpFrame');
    el.canvas = root.querySelector('#sbTpCanvas');
    el.hex = root.querySelector('#sbTpHex');
    el.hexWrap = root.querySelector('#sbTpHexWrap');
    el.hint = root.querySelector('#sbTpHint');
    el.title = root.querySelector('#sbTpTitle');
    el.subEn = root.querySelector('#sbTpSubEn');
    el.slot = root.querySelector('#sbTpSlot');
    el.nowHex = root.querySelector('#sbTpNowHex');
    el.pvTitle = root.querySelector('#sbTpPvTitle');
    el.previewScreen = root.querySelector('#sbTpScreen');
    el.previewCanvas = root.querySelector('#sbTpPreview');
    el.pvPrimaryHex = root.querySelector('#sbTpPvPrimary');
    el.pvSecondaryHex = root.querySelector('#sbTpPvSecondary');
    el.pvTertiaryHex = root.querySelector('#sbTpPvTertiary');
    el.pvItemPrimary = root.querySelector('#sbTpPvItemPrimary');
    el.pvItemSecondary = root.querySelector('#sbTpPvItemSecondary');
    el.pvItemTertiary = root.querySelector('#sbTpPvItemTertiary');
    el.hueText = root.querySelector('#sbTpHue');
    el.satText = root.querySelector('#sbTpSat');
    el.valText = root.querySelector('#sbTpVal');
    el.reset = root.querySelector('#sbTpReset');
    el.presetBtns = Array.prototype.slice.call(root.querySelectorAll('.sb-tp-preset'));

    // 背板点击取消（要求按下与抬起都发生在遮罩上，避免拖动误触）
    root.addEventListener('pointerdown', function (ev) {
      state.backdropDown = ev.target === root;
    });
    root.addEventListener('click', function (ev) {
      if (ev.target === root && state.backdropDown) finish('cancel');
      state.backdropDown = false;
    });
    // 浮层内按键不再冒泡到底层页面监听
    root.addEventListener('keydown', function (ev) { ev.stopPropagation(); });
    root.addEventListener('keyup', function (ev) { ev.stopPropagation(); });

    root.querySelector('#sbTpClose').addEventListener('click', function () { finish('cancel'); });
    root.querySelector('#sbTpCancel').addEventListener('click', function () { finish('cancel'); });
    root.querySelector('#sbTpOk').addEventListener('click', function () { commit(); });
    el.reset.addEventListener('click', function () {
      if (!state.open) return;
      applyHex(state.defaultHex, 'reset');
    });

    root.querySelector('#sbTpPresets').addEventListener('click', function (ev) {
      var btn = ev.target && ev.target.closest ? ev.target.closest('.sb-tp-preset') : null;
      if (!btn || !state.open) return;
      var hex = btn.getAttribute('data-color');
      if (hex) applyHex(hex, 'preset');
    });

    el.hex.addEventListener('input', onHexInput);
    el.hex.addEventListener('blur', onHexBlur);
    el.hex.addEventListener('keydown', onHexKeyDown);
    el.hex.addEventListener('focus', function () {
      try { el.hex.select(); } catch (err) {}
    });

    el.canvas.addEventListener('pointerdown', onCanvasDown);
    el.canvas.addEventListener('pointermove', onCanvasMove);
    el.canvas.addEventListener('pointerup', onCanvasUp);
    el.canvas.addEventListener('pointercancel', onCanvasUp);
    el.canvas.addEventListener('lostpointercapture', function (ev) {
      if (state.drag && state.drag.id === ev.pointerId) state.drag = null;
    });
    el.canvas.addEventListener('keydown', onCanvasKeyDown);
    el.canvas.addEventListener('contextmenu', function (ev) { ev.preventDefault(); });

    global.addEventListener('keydown', onWindowKeyDown, true);
    global.addEventListener('resize', function () {
      if (!state.open) return;
      resizeCanvas();
      render();
    });
    // 预览区域尺寸变化（窗口缩放 / 响应式换列）时立即重绘，保持 16:9 清晰
    if (typeof global.ResizeObserver === 'function' && el.previewScreen) {
      var pvObserver = new global.ResizeObserver(function () {
        if (state.open) drawPreview();
      });
      pvObserver.observe(el.previewScreen);
    }
  }

  /* ------------------------------------------------------------------ API */

  var api = {
    open: open,
    close: close,
    isOpen: function () { return state.open; },
    defaults: DEFAULTS,
    presets: PRESETS
  };
  try {
    Object.defineProperty(api, '__sbThemePicker', { value: true, enumerable: false });
  } catch (err) {
    api.__sbThemePicker = true;
  }
  global.SBThemePicker = api;
})(typeof window !== 'undefined' ? window : this);
