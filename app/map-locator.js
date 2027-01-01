'use strict';
/**
 * StarBridge star-map location resolver.
 * Resolves live telemetry hierarchy -> atlas node once every 2s so Web/EXE and Android
 * never need to guess from raw strings independently. Output is a compact, whitelisted fix.
 */
const fs = require('fs');
const path = require('path');

let DATA = null;
function load() {
  if (DATA) return DATA;
  try {
    const raw = JSON.parse(fs.readFileSync(path.join(__dirname, 'public', 'locations.json'), 'utf8'));
    const nodes = Array.isArray(raw.nodes) ? raw.nodes : [];
    const byId = new Map(), byName = new Map();
    const norm = (s) => String(s == null ? '' : s).toLowerCase()
      .replace(/\([^)]*\)/g, '')
      .replace(/[\s_\-·:：,，.。/\\]+/g, '')
      .trim();
    for (const n of nodes) {
      if (!n || !n.id) continue;
      byId.set(String(n.id).toLowerCase(), n);
      const keys = [n.name, n.zh, n.en, n.code].concat(Array.isArray(n.aliases) ? n.aliases : []);
      for (const k of keys) {
        const s = norm(k);
        if (s) {
          if (!byName.has(s) || (n.type === 'LandingZone' && byName.get(s).type !== 'LandingZone')) byName.set(s, n);
        }
      }
    }
    const systems = {};
    for (const n of nodes) if (n.type === 'Star' && n.system) systems[n.system] = n;
    DATA = { nodes, byId, byName, systems, rotations: raw.systemRotations || {} };
  } catch (_) { DATA = { nodes: [], byId: new Map(), byName: new Map(), systems: {}, rotations: {} }; }
  return DATA;
}

function normName(s) {
  return String(s == null ? '' : s).toLowerCase()
    .replace(/\([^)]*\)/g, '')
    .replace(/[\s_\-·:：,，.。/\\]+/g, '')
    .trim();
}
function cleanText(v, max) {
  return String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max || 80);
}
function findSystemFromText(D, text) {
  const t = normName(text);
  if (!t) return null;
  for (const key of Object.keys(D.systems)) {
    const n = D.systems[key];
    const names = [key, n.name, n.zh, n.en].map(normName).filter(Boolean);
    if (names.some(x => t === x || t.includes(x))) return n;
  }
  return null;
}

/** Extract ordered hierarchy levels from a raw telemetry frame. */
function hierarchy(frame) {
  const h = frame && frame.actor && frame.actor.state && frame.actor.state.location && frame.actor.state.location.hierarchy;
  if (!Array.isArray(h)) return [];
  const out = [];
  for (const raw of h.slice(0, 16)) {
    if (raw == null) continue;
    if (typeof raw === 'string') out.push({ id: '', name: cleanText(raw, 96) });
    else if (typeof raw === 'object') out.push({
      id: cleanText(raw.id || raw.uuid || '', 96),
      name: cleanText(raw.displayName || raw.name || raw.id || '', 96),
    });
  }
  return out;
}

function resolve(frame, now, route) {
  const rt = route === undefined ? currentRoute : route;
  const { D, levels, systemNode, place } = walk(frame);
  const system = (place && place.system) || (systemNode && systemNode.system) || '';
  const sysNode = system ? (D.systems[system] || systemNode) : null;
  const rawLast = levels.length ? levels[levels.length - 1].name : '';
  const lastClean = cleanText(rawLast, 80);
  const state = (() => {
    const q = frame && frame.actor && frame.actor.state && frame.actor.state.quantum;
    if (q && typeof q === 'object') {
      const st = String(q.state || '').toUpperCase();
      if (st.includes('TRAVEL')) return 'travel';
      if (st.includes('CALIBRAT')) return 'calibrating';
      if (st.includes('SPOOL')) return 'spooling';
    }
    return 'idle';
  })();
  let map = null;
  // 17.0.6-Alpha1261231_2 #10：跃迁途中（已离开出发地）与中断后（层级仍报出发地）优先用跃迁线上的推算点，
  // 其余情况以解析到的地点为准。
  const nowMs = now || Date.now();
  const useRoute = !!(rt && rt.progress != null && (!place
    || (rt.state === 'travel' && rt.progress > 0.02 && place.id !== (rt.to && rt.to.id))
    // 中断后游戏会继续报出发地一段时间：这段时间内以中断点为准，超过 90 秒仍报出发地则认为真的回去了
    || (rt.state === 'interrupted' && place.id === (rt.from && rt.from.id) && nowMs - rt.at <= 90000)));
  const p = useRoute ? routePoint(rt) : null;
  if (p) {
    // 深空（层级只剩星系名 / 仍是出发地）不再落到恒星上：途中 = 出发→目的地直线上的当前点，
    // 中断后 = 最后一个采样的点。wx/wy/wz 为米制 xyz（与 locations.json 同系），x/y 为图表坐标插值。
    map = { kind: 'route', system: rt.to.system || system, nodeId: rt.to.id || '', name: cleanText(rt.to.name, 48),
      x: lerp(rt.from.cx, rt.to.cx, rt.progress), y: lerp(rt.from.cy, rt.to.cy, rt.progress),
      wx: p.x, wy: p.y, wz: p.z, from: rt.from.id || '', to: rt.to.id || '',
      progress: Math.round(rt.progress * 1000) / 1000, remainingM: rt.remainingM == null ? null : Math.round(rt.remainingM),
      routeState: rt.state, state, ts: now || Date.now() };
  } else if (place) {
    map = { kind: 'exact', system, nodeId: place.id, name: cleanText(place.zh || place.name || '', 48),
      x: Number(place.x) || 0, y: Number(place.y) || 0, state, ts: now || Date.now() };
  } else if (system && sysNode) {
    map = { kind: 'system', system, nodeId: sysNode.id || '', name: cleanText(sysNode.zh || sysNode.name || system, 48),
      x: Number(sysNode.x) || 0, y: Number(sysNode.y) || 0, state, ts: now || Date.now() };
  }
  const addr = map && map.kind === 'route' ? routeAddr(rt)
    : place ? cleanText(place.zh || place.name || place.en || lastClean, 80)
    : (lastClean || (sysNode ? cleanText(sysNode.zh || sysNode.name, 80) : ''));
  if (map) map.addr = addr;
  const addrKey = addr ? (map && map.kind === 'route' ? 'route|' + map.nodeId : place ? place.id : system + '|' + addr) : '';
  return { addr, addrKey, map, hasLocation: !!levels.length && !!addr };
}

// ---------------------------------------------------------------------------
// 17.0.6-Alpha1261231_2 #10：跃迁线位置上下文（jump-state 提供）—— 没有世界坐标的遥测只能这样定位深空里的船
// ---------------------------------------------------------------------------
let currentRoute = null;
function setRouteContext(ctx) { currentRoute = ctx && typeof ctx === 'object' ? ctx : null; }
function lerp(a, b, t) { return (Number.isFinite(a) ? a : 0) + ((Number.isFinite(b) ? b : 0) - (Number.isFinite(a) ? a : 0)) * t; }
/** 出发→目的地直线上进度 t 处的米制坐标；任一端缺坐标返回 null。 */
function routePoint(rt) {
  const f = rt.from, t = rt.to;
  if (!f || !t || rt.progress == null) return null;
  if (![f.x, f.y, f.z, t.x, t.y, t.z].every(Number.isFinite)) return null;
  const p = Math.max(0, Math.min(1, rt.progress));
  return { x: f.x + (t.x - f.x) * p, y: f.y + (t.y - f.y) * p, z: f.z + (t.z - f.z) * p };
}
function fmtDist(m) {
  if (m == null || !Number.isFinite(m)) return '';
  if (m >= 1e9) return (m / 1e7).toFixed(1) + ' 万 km';
  if (m >= 1e4) return Math.round(m / 1e3).toLocaleString('en-US') + ' km';
  return Math.round(m) + ' m';
}
/** 途中：「→ 目的地 · 进度」；中断后：「目的地 途中 · 跃迁中断」。 */
function routeAddr(rt) {
  const to = cleanText(rt.to && rt.to.name, 48);
  if (rt.state === 'interrupted') return `${to} 途中 · 跃迁中断`;
  return `→ ${to} · ${Math.round(Math.max(0, Math.min(1, rt.progress)) * 100)}%`;
}

/** Shared hierarchy walk: deepest recognized non-star node wins (place), else the system star. */
function walk(frame) {
  const D = load();
  const levels = hierarchy(frame);
  let systemNode = null, place = null;
  for (const lv of levels) {
    let n = null;
    if (lv.id) n = D.byId.get(lv.id.toLowerCase()) || null;
    if (!n && lv.name) n = D.byName.get(normName(lv.name)) || null;
    if (!n && lv.name) {
      // hierarchy display names sometimes carry a ship/seat suffix; try the longest known token.
      const t = normName(lv.name);
      let best = null;
      for (const [k, cand] of D.byName) if (k.length >= 3 && (t.includes(k) || k.includes(t)) && (!best || k.length > best.k)) best = { k, cand };
      if (best) n = best.cand;
    }
    if (!n) {
      const sys = findSystemFromText(D, lv.id + ' ' + lv.name);
      if (sys && !systemNode) systemNode = sys;
      continue;
    }
    if (!systemNode && n.system && D.systems[n.system]) systemNode = D.systems[n.system];
    if (n.type === 'Star') systemNode = n;
    else place = n; // deepest recognized non-star body / location wins
  }
  return { D, levels, systemNode, place };
}

// ---------------------------------------------------------------------------
// 17.0.6-Alpha1261230_8 T14：跃迁线端点（米制 xyz，与 locations.json / 星图同一坐标系）
// ---------------------------------------------------------------------------
function nodePoint(n) {
  if (!n || !Array.isArray(n.xyz) || n.xyz.length < 3) return null;
  const x = Number(n.xyz[0]), y = Number(n.xyz[1]), z = Number(n.xyz[2]);
  if (![x, y, z].every(Number.isFinite)) return null;
  return { id: cleanText(n.id, 96), system: cleanText(n.system, 24), x, y, z, name: cleanText(n.zh || n.name || n.en || '', 48),
    cx: Number(n.x), cy: Number(n.y) };   // cx/cy：目录里的 2D 图表坐标（0..1），route 定位插值用
}

/** 按 id / 名称查 locations.json 节点（量子目的地解析用）。 */
function findNode(ref) {
  if (ref == null) return null;
  const D = load();
  const s = String(ref);
  return D.byId.get(s.toLowerCase()) || D.byName.get(normName(s)) || null;
}

/** 目的地（dest 字符串/ID）→ 米制 xyz 端点；解析不到返回 null。 */
function destPoint(ref) { return nodePoint(findNode(ref)); }

/** 当前帧所在最深层 locations.json 节点 → 出发点；解析不到返回 null。 */
function placePoint(frame) {
  const { place, systemNode } = walk(frame);
  return nodePoint(place || systemNode);
}

/** Lightweight stateful resolver for one stream: address every 1s, map fix every 2s
 *  (17.0.6-Alpha1261231_2 #9：5s → 2s；星桥主定位与小队摘要共用同一节奏). */
class Locator {
  constructor(opts = {}) {
    this.addrInterval = 1000;
    this.mapInterval = 2000;
    this.lastAddrAt = 0;
    this.lastMapAt = 0;
    this.lastAddrKey = '';
    this.addr = null;
    this.map = null;
  }
  update(frame, now) {
    const t = now || Date.now();
    const r = resolve(frame, t);
    if (t - this.lastAddrAt >= this.addrInterval || r.addrKey !== this.lastAddrKey) {
      this.lastAddrAt = t;
      this.lastAddrKey = r.addrKey;
      this.addr = r.hasLocation ? { text: r.addr, key: r.addrKey, ts: t } : null;
    }
    if (t - this.lastMapAt >= this.mapInterval || (r.map && this.map && (r.map.kind !== this.map.kind
        || r.map.routeState !== this.map.routeState || r.map.nodeId !== this.map.nodeId))) {
      // 节点 / 跃迁线状态（途中 → 中断）一变就立即刷新，不等下一个 2s 节拍；纯进度变化仍按节拍。
      this.lastMapAt = t;
      if (r.map) this.map = r.map;
      else if (!r.hasLocation) this.map = null;
    }
    return { addr: this.addr, map: this.map };
  }
  reset() { this.lastAddrAt = 0; this.lastMapAt = 0; this.lastAddrKey = ''; this.addr = null; this.map = null; }
}

module.exports = { load, resolve, Locator, hierarchy, cleanText, walk, nodePoint, findNode, destPoint, placePoint,
  setRouteContext, routePoint };