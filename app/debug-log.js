'use strict';
// 调试模式用的小日志环：只存内存最近 300 条，敏感字段脱敏，不落盘。
const MAX = 300;
const ring = [];
let seq = 0;
const SENSITIVE = /(token|authorization|password|passwd|secret|cookie|apikey|api_key|pcm|voiceprint|pairing)/i;

function clean(value, depth) {
  depth = depth || 0;
  if (value == null) return value;
  if (typeof value === 'string') return value.length > 500 ? value.slice(0, 500) + '…' : value;
  if (typeof value === 'number' || typeof value === 'boolean') return value;
  if (depth >= 3) return '[deep]';
  if (Array.isArray(value)) return value.slice(0, 20).map((v) => clean(v, depth + 1));
  if (typeof value === 'object') {
    const out = {};
    for (const k of Object.keys(value).slice(0, 30)) {
      out[k] = SENSITIVE.test(k) ? '[redacted]' : clean(value[k], depth + 1);
    }
    return out;
  }
  return String(value).slice(0, 200);
}

function push(cat, msg, data) {
  try {
    const entry = {
      seq: ++seq,
      ts: Date.now(),
      iso: new Date().toISOString(),
      cat: String(cat || 'info').slice(0, 24),
      msg: String(msg == null ? '' : msg).replace(/[\r\n]+/g, ' ').slice(0, 300),
    };
    if (data !== undefined) entry.data = clean(data, 0);
    ring.push(entry);
    if (ring.length > MAX) ring.splice(0, ring.length - MAX);
  } catch (_) { /* 调试日志不能影响主流程 */ }
}

function list(limit) {
  const n = Math.max(1, Math.min(MAX, Number(limit) || 120));
  return ring.slice(-n);
}

function clear() {
  ring.length = 0;
}

module.exports = { push, list, clear };
