'use strict';
/*
 * StarBox 17.0.7 · 纯 JS 二维码生成器（app/public/qr-gen.js）。
 * 用途：星桥设备授权页把「http://电脑IP:端口/#sb」编成二维码，供安卓星盒 App 扫码连接。
 * 实现：QR Code Model 2，byte 编码，纠错级别 L，固定掩码 pattern 0，版本 1-5（单 RS 块，
 * 短 URL 一律够用）。算法参照 Nayuki qrcodegen 的公开领域实现改写为紧凑单文件；
 * 在 node 里可 require 单测，浏览器侧由 approval.js 内联注入设备授权页。
 *
 * 不做高版本 / 高纠错 / 多块交错：本页只编码 ≤108 字节的 LAN URL，无需更大容量。
 */
(function (global) {
  // 版本 1-5 纠错 L 级：数据 codeword 数（容量）与纠错 codeword 数（单块）
  const CAP_L = { 1: 19, 2: 34, 3: 55, 4: 80, 5: 108 };
  const ECC_L = { 1: 7, 2: 10, 3: 15, 4: 20, 5: 26 };

  // GF(256) 指数 / 对数表（本原多项式 0x11D）
  const EXP = new Array(512).fill(0);
  const LOG = new Array(256).fill(0);
  (function () {
    let x = 1;
    for (let i = 0; i < 255; i++) { EXP[i] = x; LOG[x] = i; x = (x << 1) ^ ((x & 0x80) ? 0x11D : 0); }
    for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
  })();
  function mul(a, b) {
    if (a === 0 || b === 0) return 0;
    return EXP[LOG[a] + LOG[b]];
  }
  function getBit(x, i) { return ((x >>> i) & 1) !== 0; }

  // RS 生成多项式（degree 个系数，Nayuki 公开领域算法）
  function rsDivisor(degree) {
    const result = [];
    for (let i = 0; i < degree - 1; i++) result.push(0);
    result.push(1);
    let root = 1;
    for (let i = 0; i < degree; i++) {
      for (let j = 0; j < result.length; j++) {
        result[j] = mul(result[j], root);
        if (j + 1 < result.length) result[j] ^= result[j + 1];
      }
      root = mul(root, 0x02);
    }
    return result;
  }
  function rsRemainder(data, divisor) {
    const result = divisor.map(() => 0);
    for (const b of data) {
      const factor = b ^ result.shift();
      result.push(0);
      for (let i = 0; i < divisor.length; i++) result[i] ^= mul(divisor[i], factor);
    }
    return result;
  }

  function encodeCodewords(text) {
    const bytes = typeof TextEncoder !== 'undefined' ? [...new TextEncoder().encode(text)]
      : [...Buffer.from(text, 'utf8')];
    let ver = 0;
    for (const v of [1, 2, 3, 4, 5]) if (bytes.length <= CAP_L[v]) { ver = v; break; }
    if (!ver) throw new Error('QR 内容过长（>108 字节）');
    const bits = [];
    const put = (val, n) => { for (let i = n - 1; i >= 0; i--) bits.push((val >>> i) & 1); };
    put(4, 4);                     // 模式：byte
    put(bytes.length, 8);          // 字符数（版本 1-9 用 8 位）
    for (const b of bytes) put(b, 8);
    const totalBits = CAP_L[ver] * 8;
    put(0, Math.min(4, totalBits - bits.length));   // 终止符（不足 4 位就全放）
    while (bits.length % 8 !== 0) bits.push(0);
    for (let i = 0, alt = true; bits.length < totalBits; i++, alt = !alt) put(alt ? 0xEC : 0x11, 8);
    const out = [];
    for (let i = 0; i < bits.length; i += 8) {
      let b = 0;
      for (let j = 0; j < 8; j++) b = (b << 1) | bits[i + j];
      out.push(b);
    }
    return { ver, data: out };
  }

  /** 生成 QR 矩阵：返回 size×size 的 0/1 数组数组（true=黑模块）。 */
  function qrMatrix(text) {
    const { ver, data } = encodeCodewords(text);
    const ecc = rsRemainder(data, rsDivisor(ECC_L[ver]));
    const all = data.concat(ecc);
    const size = 17 + 4 * ver;
    const modules = [];
    const isFunc = [];
    for (let r = 0; r < size; r++) { modules.push(new Array(size).fill(false)); isFunc.push(new Array(size).fill(false)); }
    const setFn = (y, x, isDark) => {
      modules[y][x] = isDark;
      isFunc[y][x] = true;
    };
    // 位置探测图形（含分隔带）
    const drawFinder = (y, x) => {
      for (let dy = -1; dy <= 7; dy++) for (let dx = -1; dx <= 7; dx++) {
        const yy = y + dy, xx = x + dx;
        if (yy < 0 || yy >= size || xx < 0 || xx >= size) continue;
        const d = Math.max(Math.abs(dy - 3), Math.abs(dx - 3));
        setFn(yy, xx, d !== 2 && d !== 4);   // d=4 是分隔带（白）
      }
    };
    drawFinder(0, 0); drawFinder(0, size - 7); drawFinder(size - 7, 0);
    // 校正图形（版本 2+）
    if (ver >= 2) {
      const pos = [6, size - 7];
      for (const ay of pos) for (const ax of pos) {
        // 三个 finder 角（左上/右上/左下）不画；右下角正常画（Nayuki 索引跳过同构）
        if ((ay === 6 && ax === 6) || (ay === 6 && ax === size - 7) || (ay === size - 7 && ax === 6)) continue;   // 三个 finder 角附近不画
        for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++)
          setFn(ay + dy, ax + dx, Math.max(Math.abs(dy), Math.abs(dx)) !== 1);
      }
    }
    // 时序线
    for (let i = 8; i < size - 8; i++) { setFn(6, i, i % 2 === 0); setFn(i, 6, i % 2 === 0); }
    // 格式信息（级别 L=01，掩码 0）两份 + 暗模块（坐标按 Nayuki 公开领域实现，setFn(y, x)）
    {
      const fmtData = (1 << 3) | 0;   // 级别 L（01）+ 掩码编号 0（000）
      let rem = fmtData;
      for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
      const fb = ((fmtData << 10) | rem) ^ 0x5412;
      const bit = (i) => getBit(fb, i);
      for (let i = 0; i <= 5; i++) setFn(i, 8, bit(i));          // 第一份：8 列，行 0..5
      setFn(7, 8, bit(6)); setFn(8, 8, bit(7)); setFn(8, 7, bit(8));
      for (let i = 9; i < 15; i++) setFn(8, 14 - i, bit(i));     // 第一份续：8 行左侧
      for (let i = 0; i < 8; i++) setFn(8, size - 1 - i, bit(i));      // 第二份：右下 8 行
      for (let i = 8; i < 15; i++) setFn(size - 15 + i, 8, bit(i));    // 第二份续：左下 8 列
      setFn(size - 8, 8, true);   // 暗模块（row 4v+9, col 8）
    }
    // 数据码字：蛇形扫描（两列一组向左，跳过第 6 列；方向交替）
    {
      let i = 0;
      for (let right = size - 1; right >= 1; right -= 2) {
        if (right === 6) right = 5;
        for (let vert = 0; vert < size; vert++) {
          for (let j = 0; j < 2; j++) {
            const x = right - j;
            const upward = ((right + 1) & 2) === 0;
            const y = upward ? size - 1 - vert : vert;
            if (isFunc[y][x] || i >= all.length * 8) continue;
            modules[y][x] = getBit(all[i >>> 3], 7 - (i & 7));
            i++;
          }
        }
      }
    }
    // 掩码 pattern 0：(y + x) 偶数 → 翻转数据模块
    for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
      if (isFunc[y][x]) continue;
      if ((y + x) % 2 === 0) modules[y][x] = !modules[y][x];
    }
    return modules;
  }

  const api = { qrMatrix };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else global.SBqr = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);