'use strict';
// Beta LAN HTTP + SSE。配对凭据从不进入远程路径。小队码、会话凭据和业务消息留在加密载荷内。
// 每次 hello 使用新密钥，只有成功准入才签发单次事件流票据。SSE 的 URL 不含凭据。
const http = require('node:http');
const {performance} = require('node:perf_hooks');
const S = require('./squad-state');
const C = require('./squad-crypto');
const P = require('./squad-protocol');
const {CounterWindow} = require('./squad-udp');

function codedError(code, hint) {
  const result = P.fail(code,hint);
  return Object.assign(new Error(result.hint),{code,hint:result.hint});
}
function postJson(host,port,path,data,timeout = 3000,agent) {
  return new Promise((resolve,reject)=>{
    const buf = Buffer.from(JSON.stringify(data));
    const req = http.request({host,port,path,agent:agent || false,method:'POST',
      headers:{'Content-Type':'application/json','Content-Length':buf.length,'Accept':'application/json'}},res=>{
      const chunks = [];
      let size = 0;
      res.on('data',chunk=>{
        size += chunk.length;
        if (size > 131072) { req.destroy(); reject(codedError('bad_request')); return; }
        chunks.push(chunk);
      });
      res.on('error',()=>reject(codedError('unreachable')));
      res.on('end',()=>{
        let body;
        try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { body = null; }
        resolve({status:res.statusCode || 0,body});
      });
    });
    const timeoutId = setTimeout(()=>{ req.destroy(); reject(codedError('unreachable')); },timeout);
    req.on('error',()=>reject(codedError('unreachable')));
    req.on('close',()=>clearTimeout(timeoutId));
    req.end(buf);
  });
}
function checkHttp(result) {
  if (result?.status === 200 && result.body?.ok === true) return result.body;
  const error = result?.body?.error;
  if (Object.hasOwn(P.HINT,error)) throw codedError(error);
  if ([404,405,426].includes(result?.status)) throw codedError('upgrade_required');
  throw codedError('unreachable');
}
class LanChannel {
  constructor(key,pub,roomId,epoch,ours,other,host) {
    this.ours = ours;
    this.other = other;
    this.roomId = roomId;
    this.epoch = epoch;
    this.tx = C.deriveSessionKey(key,pub,epoch,host ? 'downlink':'uplink');
    this.rx = C.deriveSessionKey(key,pub,epoch,host ? 'uplink':'downlink');
    this.counter = 0;
    this.window = new CounterWindow();
    this.ticket = '';
    this.events = null;
  }
  wrap(data) {
    const packed = C.packMessages(this.tx,this.roomId,this.ours,this.counter,data);
    this.counter = packed.nextCounter;
    return packed.packets;
  }
  read(list) {
    if (!Array.isArray(list) || !list.length || list.length > C.MAX_FRAGMENTS) return null;
    let result;
    const reassembler = new C.FragReassembler();
    for (const packet of list) {
      if (packet?.from !== this.other || packet?.room !== this.roomId || C.wireSize(packet) > C.MAX_DATAGRAM) return null;
      const part = C.unpackPacket(this.rx,packet);
      if (!part || !this.window.check(packet.n) || result) return null;
      result = reassembler.push(part);
    }
    return result || null;
  }
  push(event,payload) {
    const res = this.events;
    if (!res || res.destroyed || res.writableEnded) return false;
    if (res.writableLength > 512*1024) { this.close(); return false; }
    try {
      res.write('event: '+event+'\ndata: '+JSON.stringify(this.wrap(payload))+'\n\n');
      return true;
    } catch { this.close(); return false; }
  }
  open(req,res) {
    this.close();
    this.events = res;
    this.ticket = '';
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-store','Connection':'keep-alive','X-Accel-Buffering':'no'});
    res.write(': ready\n\n');
    res.on('close',()=>{ if (this.events === res) this.events = null; });
    res.on('error',()=>{ if (this.events === res) this.events = null; });
  }
  close() {
    const res = this.events;
    this.events = null;
    try { res?.end(); } catch {}
  }
}

class LanLink {
  constructor(opts) {
    this.opts = opts;
    this.host = opts.hostPort.host;
    this.port = opts.hostPort.port;
    this.memberId = opts.memberId;
    this.roomId = opts.roomId || '';
    this.epoch = opts.epoch || '';
    this.hostId = opts.hostId || '';
    this.pk = opts.hostPubB64 || '';
    this.channel = null;
    this.active = false;
    this.closed = false;
    this.agent = new http.Agent({keepAlive:true,maxSockets:6,maxFreeSockets:4});
    this.lastRoomAt = 0;
    this.events = null;
    this.failures = 0;
    this.inflight = 0;
    this.timer = null;
    this.stats = {reconnects:0,errors:0,dropped:0};
  }
  async post(route,body,timeout) {
    const reply = await postJson(this.host,this.port,'/api/squad/remote/'+route,body,timeout,this.agent);
    if (route === 'describe' && reply?.status === 404 && reply?.body?.error !== 'not_host') throw codedError('upgrade_required');
    return checkHttp(reply);
  }
  async hello(timeout = 2500) {
    if (!this.pk) {
      const remote = await this.post('describe',P.header(''),timeout);
      if (!P.compatible(remote) || !S.isValidId(remote.hostId,'host') ||
          !/^[0-9a-f]{24}$/.test(remote.epoch) || !/^SQ-[A-Z0-9]{4}$/.test(remote.roomId) ||
          typeof remote.pk !== 'string' || remote.pk.length !== 43) throw codedError('upgrade_required');
      this.epoch = remote.epoch;
      this.pk = remote.pk;
      this.hostId = remote.hostId;
      this.roomId = remote.roomId;
    }
    if (this.closed) throw codedError('closed');
    const key = C.generateKeyPair();
    const channel = new LanChannel(key.privRaw,C.b64uDecode(this.pk),this.roomId,this.epoch,this.memberId,this.hostId,false);
    const info = {...P.header(this.epoch),code:this.opts.code,name:this.opts.name,proof:this.opts.resumeProof?.(this.epoch) || this.opts.proof,
      memberId:this.memberId,ts:Date.now()};
    const reply = await this.post('hello',{...P.header(this.epoch),memberId:this.memberId,pk:C.b64u(key.pubRaw),
      packets:channel.wrap(info)},timeout);
    const data = channel.read(reply.packets);
    if (!P.sameEpoch(data,this.epoch) || !P.sameEpoch(data.room,this.epoch) || data.room.roomId !== this.roomId ||
        data.room.hostId !== this.hostId || !P.tokenValid(data.session) || !P.tokenValid(data.ticket)) throw codedError('upgrade_required');
    if (this.closed) throw codedError('closed');
    this.session = data.session;
    this.ticket = data.ticket;
    this.channel = channel;
    return data;
  }
  startEvents() {
    if (this.closed || !this.channel) return;
    this.active = true;
    this.lastRoomAt = performance.now();
    const channel = this.channel;
    const req = http.request({host:this.host,port:this.port,path:'/api/squad/remote/events',agent:false,method:'GET',
      headers:{'X-Squad-Member':this.memberId,'X-Squad-Ticket':this.ticket,'X-Squad-Epoch':this.epoch,
        'Accept':'text/event-stream','Cache-Control':'no-store'}},res=>{
      if (res.statusCode !== 200 || this.events !== req) { res.resume(); this.reconnect(req); return; }
      let buf = '';
      res.setEncoding('utf8');
      res.on('data',chunk=>{
        if (this.events !== req || this.closed) return;
        buf += chunk;
        if (buf.length > 512*1024) { this.reconnect(req); return; }
        let idx;
        while ((idx=buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0,idx);
          buf = buf.slice(idx+2);
          const match = /^event: (\w+)\ndata: (.+)$/.exec(block);
          if (!match) continue;
          try {
            const data = channel.read(JSON.parse(match[2]));
            if (!P.sameEpoch(data,this.epoch)) continue;
            if (match[1] === 'room') {
              if (this.opts.onRoom(data,'lan') !== false) this.lastRoomAt = performance.now();
            } else if (match[1] === 'audio') this.opts.onAudio?.(data);
            else if (match[1] === 'squad_event') this.opts.onEvent?.(data);
          } catch { this.stats.errors++; }
        }
      });
      res.on('error',()=>this.reconnect(req));
      res.on('close',()=>this.reconnect(req));
    });
    this.events = req;
    req.on('error',()=>this.reconnect(req));
    req.setTimeout(P.STALE_MS+500,()=>this.reconnect(req));
    req.end();
  }
  reconnect(req) {
    if (this.closed || this.events !== req || !this.active) return;
    this.events = null;
    this.active = false;
    req.destroy();
    this.opts.onStale?.();
    const retry = async ()=>{
      if (this.closed) return;
      try {
        const data = await this.hello(2000);
        if (this.closed) return;
        this.stats.reconnects++;
        this.opts.onRoom(data.room,'lan');
        this.startEvents();
      } catch (err) {
        if (this.closed) return;
        if (['kicked','bad_code','room_full','upgrade_required','stale_room','not_host'].includes(err.code)) {
          this.opts.onFatal?.(err.code,err.hint);
          return;
        }
        this.timer = setTimeout(retry,850);
      }
    };
    this.timer = setTimeout(retry,450);
  }
  async message(route,data,timeout = 1800) {
    if (!this.channel || this.closed || !this.active) return P.fail('offline');
    if (route === 'audio' && this.inflight >= 32) { this.stats.dropped++; return P.fail('busy'); }
    this.inflight++;
    try {
      const channel = this.channel;
      const res = await this.post(route,{v:P.V,epoch:this.epoch,memberId:this.memberId,
        packets:channel.wrap({...data,session:this.session,memberId:this.memberId,v:P.V,epoch:this.epoch})},timeout);
      const body = channel.read(res.packets);
      return P.sameEpoch(body,this.epoch) ? body : P.fail('bad_request');
    } catch (e) {
      this.stats.errors++;
      return P.fail(e.code || 'unreachable');
    } finally { this.inflight--; }
  }
  sendSummary(data) { return this.message('summary',data); }
  sendAudio(data) { return this.message('audio',data,1000); }
  sendCommand(command) { return this.message('command',{command}); }
  async leave() { await this.message('leave',{},1400); this.close(); }
  close() {
    this.closed = true;
    this.active = false;
    clearTimeout(this.timer);
    this.events?.destroy();
    this.events = null;
    this.agent.destroy();
  }
}
module.exports = {LanLink,LanChannel,postJson,codedError};

