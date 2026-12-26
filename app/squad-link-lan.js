'use strict';
/*
 * StarBox 17.0.6Beta 小队 · 成员侧 LAN HTTP 链路
 * ---------------------------------------------------------------------------
 * 成员桥接 → 房主桥接（:8787）：
 *   POST /api/squad/remote/hello   （3s 超时；错误码 bad_code / unreachable / room_full / rate_limited）
 *   POST /api/squad/remote/summary （2Hz 摘要上报）
 *   GET  /api/squad/remote/events  （SSE：event: room / squad_event / : ping；断线自动重连并重新 hello）
 *   POST /api/squad/remote/leave
 */
const http = require('http');

function codedError(code, message) {
  const e = new Error(message || code);
  e.code = code;
  return e;
}

function postJson(host, port, path, bodyObj, timeoutMs, agent) {
  return new Promise((resolve, reject) => {
    const payload = Buffer.from(JSON.stringify(bodyObj || {}), 'utf8');
    const req = http.request({
      host, port, path, method: 'POST', agent: agent || false,
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': payload.length,
        'Accept': 'application/json',
      },
    }, (res) => {
      const chunks = [];
      let size = 0;
      res.on('data', (c) => { size += c.length; if (size <= 65536) chunks.push(c); });
      res.on('end', () => {
        let j = {};
        try { j = JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}'); } catch (_) { j = {}; }
        resolve({ status: res.statusCode || 0, body: j });
      });
    });
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      try { req.destroy(); } catch (_) {}
      reject(codedError('unreachable', 'connection timeout'));
    }, timeoutMs || 3000);
    req.on('error', (err) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      reject(codedError('unreachable', err.message || 'network error'));
    });
    req.on('close', () => { if (!done) clearTimeout(timer); });
    req.end(payload);
  });
}

function mapHttpError(status, body) {
  const err = String((body && (body.error || body.hint)) || '');
  if (status === 403) return codedError('bad_code', err || 'bad squad code');
  if (status === 429) return codedError('rate_limited', 'too many attempts, try again later');
  if (status === 409) return codedError(err === 'room_full' ? 'room_full' : 'room_full', 'room is full');
  if (status === 400) return codedError('bad_request', err || 'bad request');
  return codedError('unreachable', err || ('http ' + status));
}

class LanLink {
  constructor(opts = {}) {
    const hp = opts.hostPort || {};
    this.host = hp.host;
    this.port = hp.port;
    this.code = String(opts.code || '');
    this.roomId = String(opts.roomId || '');
    this.memberId = String(opts.memberId || '');
    this.name = String(opts.name || '');
    this.version = String(opts.version || '');
    this.log = opts.log || (() => {});
    this.onRoom = opts.onRoom || null;
    this.onEvent = opts.onEvent || null;
    this.onKicked = opts.onKicked || null;
    this.onDisbanded = opts.onDisbanded || null;
    this.onFatal = opts.onFatal || null;
    this.onReconnected = opts.onReconnected || null;
    this.onAudio = opts.onAudio || null;   // v2 对讲机：房主 SSE 转发的音频帧 {v,roomId,from,seq,ts,pcm}
    this._audioAgent = null;
    this.active = false;
    this.closed = false;
    this.sseReq = null;
    this.sseRes = null;
    this.reconnectTimer = null;
    this.lastDataAt = 0;
    this.helloCount = 0;
    this.hostId = '';
  }

  async hello(timeoutMs = 3000) {
    const body = {
      v: 1, roomId: this.roomId || '', code: this.code,
      memberId: this.memberId, name: this.name, version: this.version,
      nonce: require('crypto').randomBytes(8).toString('hex'),
    };
    let r;
    try {
      r = await postJson(this.host, this.port, '/api/squad/remote/hello', body, timeoutMs);
    } catch (e) {
      throw codedError(e.code || 'unreachable', e.message);
    }
    if (r.status !== 200 || !r.body || r.body.ok !== true) throw mapHttpError(r.status, r.body);
    if (!r.body.room || !r.body.room.roomId) throw codedError('bad_request', 'missing room in hello response');
    this.hostId = String(r.body.hostId || '');
    this.roomId = String(r.body.room.roomId || this.roomId);
    this.helloCount += 1;
    return r.body;
  }

  startEvents() {
    this.active = true;
    this._openSse();
  }

  _openSse() {
    if (!this.active || this.closed) return;
    const q = `roomId=${encodeURIComponent(this.roomId)}&memberId=${encodeURIComponent(this.memberId)}&code=${encodeURIComponent(this.code)}`;
    let settled = false;
    const req = http.request({
      host: this.host, port: this.port, path: '/api/squad/remote/events?' + q, method: 'GET', agent: false,
      headers: { 'Accept': 'text/event-stream', 'Cache-Control': 'no-cache' },
    }, (res) => {
      if (res.statusCode !== 200) {
        res.resume();
        this._onSseClosed(res.statusCode);
        return;
      }
      settled = true;
      this.sseRes = res;
      this.lastDataAt = Date.now();
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        this.lastDataAt = Date.now();
        buf += chunk;
        if (buf.length > 512 * 1024) buf = buf.slice(-32768);
        let idx;
        while ((idx = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, idx);
          buf = buf.slice(idx + 2);
          this._onSseBlock(block);
        }
      });
      res.on('end', () => this._onSseClosed(0));
      res.on('error', () => this._onSseClosed(0));
      res.on('close', () => this._onSseClosed(0));
    });
    this.sseReq = req;
    req.on('error', () => { if (!settled) this._onSseClosed(0); });
    req.setTimeout(0);
    req.end();
  }

  _onSseBlock(block) {
    let event = 'message';
    const dataLines = [];
    for (const rawLine of block.split('\n')) {
      const line = rawLine.replace(/\r$/, '');
      if (!line || line.startsWith(':')) continue;
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
    }
    if (!dataLines.length) return;
    let data;
    try { data = JSON.parse(dataLines.join('\n')); } catch (_) { return; }
    if (event === 'room') {
      if (this.onRoom && data && data.roomId) this.onRoom(data);
    } else if (event === 'audio') {
      // 音频帧不打印日志、不落盘：直接交给上层决定是否播放
      if (this.onAudio && data && typeof data.pcm === 'string') this.onAudio(data);
    } else if (event === 'squad_event') {
      if (!data || typeof data !== 'object') return;
      if (data.type === 'member.kicked' && data.memberId === this.memberId) {
        if (this.onKicked) this.onKicked(data);
        return;
      }
      if (data.type === 'room.disbanded') {
        if (this.onDisbanded) this.onDisbanded(data);
        return;
      }
      if (this.onEvent) this.onEvent(data);
    }
  }

  _onSseClosed(status) {
    if (this.sseRes) { try { this.sseRes.destroy(); } catch (_) {} this.sseRes = null; }
    if (this.sseReq) { try { this.sseReq.destroy(); } catch (_) {} this.sseReq = null; }
    if (!this.active || this.closed) return;
    if (status === 403) {
      // 房主已不认识本成员（房间解散 / 重启 / 被踢）：交给上层退出房间
      this.active = false;
      if (this.onFatal) this.onFatal('bad_code', '房主不再接受本成员（房间可能已解散或小队码已更换）');
      return;
    }
    this._scheduleReconnect();
  }

  _scheduleReconnect() {
    if (this.reconnectTimer || !this.active || this.closed) return;
    this.reconnectTimer = setTimeout(async () => {
      this.reconnectTimer = null;
      if (!this.active || this.closed) return;
      try {
        await this.hello(3000);
        if (this.onReconnected) this.onReconnected();
        this._openSse();
      } catch (e) {
        if (e.code === 'bad_code' || e.code === 'room_full') {
          this.active = false;
          if (this.onFatal) this.onFatal(e.code, e.message);
          return;
        }
        this._scheduleReconnect();
      }
    }, 900);
  }

  async sendSummary(payload, timeoutMs = 2500) {
    const body = Object.assign({ code: this.code, roomId: this.roomId, memberId: this.memberId }, payload || {});
    const r = await postJson(this.host, this.port, '/api/squad/remote/summary', body, timeoutMs);
    if (r.status === 200 && r.body && r.body.ok === true) return { ok: true };
    const e = mapHttpError(r.status, r.body);
    return { ok: false, error: e.code, message: e.message };
  }

  /** v2 对讲机：成员 → 房主 POST 一帧音频（50 帧/秒，用 keep-alive 复用连接降低开销）。 */
  async sendAudio(payload, timeoutMs = 1500) {
    if (!this.active || this.closed) return { ok: false, error: 'closed' };
    if (!this._audioAgent) this._audioAgent = new http.Agent({ keepAlive: true, maxSockets: 1, keepAliveMsecs: 10000 });
    const body = Object.assign({ code: this.code, roomId: this.roomId, memberId: this.memberId }, payload || {});
    try {
      const r = await postJson(this.host, this.port, '/api/squad/remote/audio', body, timeoutMs, this._audioAgent);
      if (r.status === 200 && r.body && r.body.ok === true) return { ok: true };
      const e = mapHttpError(r.status, r.body);
      return { ok: false, error: e.code, message: e.message };
    } catch (e) {
      return { ok: false, error: e.code || 'unreachable', message: e.message };
    }
  }

  _closeAudioAgent() {
    if (this._audioAgent) { try { this._audioAgent.destroy(); } catch (_) {} this._audioAgent = null; }
  }

  async leave() {
    this.active = false;
    this.closed = true;
    this._closeAudioAgent();
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    if (this.sseRes) { try { this.sseRes.destroy(); } catch (_) {} this.sseRes = null; }
    if (this.sseReq) { try { this.sseReq.destroy(); } catch (_) {} this.sseReq = null; }
    try {
      await postJson(this.host, this.port, '/api/squad/remote/leave', { roomId: this.roomId, memberId: this.memberId, code: this.code }, 1200);
    } catch (_) {}
  }

  close() {
    this.active = false;
    this.closed = true;
    this._closeAudioAgent();
    if (this.reconnectTimer) { clearTimeout(this.reconnectTimer); this.reconnectTimer = null; }
    if (this.sseRes) { try { this.sseRes.destroy(); } catch (_) {} this.sseRes = null; }
    if (this.sseReq) { try { this.sseReq.destroy(); } catch (_) {} this.sseReq = null; }
  }
}

module.exports = { LanLink, postJson };