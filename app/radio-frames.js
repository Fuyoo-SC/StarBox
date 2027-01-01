'use strict';
// 8 kHz、单声道、16 位小端、20 ms。上行在星桥仅增益一次，接收端保留来源到最终混音。
// 每个来源各有重排/去重窗口与缓存。cursor 仅是手机拉取游标，绝不能代替 stream/seq。
const P = require('./squad-protocol');
const S = require('./squad-state');
const FRAME_BYTES = 320;
const SOURCE_CAPACITY = 120;
const PAGE_SIZE = 96;
const MAX_AGE = 1600;
const PCM = /^[A-Za-z0-9+/]{427}=$/;
function isValidPcmB64(value) {
  return typeof value === 'string' && PCM.test(value) && Buffer.from(value,'base64').toString('base64') === value;
}
function applyMicGain(pcm,volume) {
  if (!isValidPcmB64(pcm)) return '';
  const gain = S.clampVolume(volume);
  if (gain === 100) return pcm;
  const buf = Buffer.from(pcm,'base64');
  for (let i=0;i<FRAME_BYTES;i+=2) {
    const sample = Math.trunc(buf.readInt16LE(i)*gain/100);
    buf.writeInt16LE(Math.max(-32768,Math.min(32767,sample)),i);
  }
  return buf.toString('base64');
}
function validateFrame(data,epoch,source,now = Date.now()) {
  if (!data || data.epoch !== epoch || !S.isValidId(source) || !P.opaqueId(data.stream) ||
      !Number.isSafeInteger(data.seq) || data.seq <= 0 || !P.fresh(data.at,now,MAX_AGE) || !isValidPcmB64(data.pcm)) return null;
  return {v:P.V,epoch,from:source,pcm:data.pcm,seq:data.seq,stream:data.stream,at:data.at};
}
class FrameQueue {
  constructor(wall = Date.now) {
    this.wall = wall;
    this.cursor = 0;
    this.sources = new Map();
    this.dropped = 0;
  }
  reset() { this.sources.clear(); }
  retain(ids) { for (const id of this.sources.keys()) if (!ids.has(id)) this.sources.delete(id); }
  count() {
    const result = {};
    for (const [id,s] of this.sources) result[id] = {...s.stats,queue:s.frames.length};
    return result;
  }
  source(id) {
    if (!this.sources.has(id)) this.sources.set(id,{
      frames:[],max:0,seen:new Set(),retired:new P.Recent(128),stream:'',lastAt:0,
      stats:{received:0,accepted:0,duplicate:0,late:0,overflow:0,delivered:0}
    });
    return this.sources.get(id);
  }
  accept(frame) {
    const s = this.source(frame.from);
    s.stats.received++;
    if (s.stream !== frame.stream) {
      if (s.retired.ids.has(frame.stream) || frame.at < s.lastAt) { s.stats.late++; this.dropped++; return false; }
      if (s.stream) s.retired.first(s.stream);
      s.stream = frame.stream;
      s.max = 0;
      s.seen.clear();
    }
    if (s.seen.has(frame.seq)) { s.stats.duplicate++; this.dropped++; return false; }
    if (frame.seq <= s.max-SOURCE_CAPACITY) { s.stats.late++; this.dropped++; return false; }
    s.stats.accepted++;
    s.seen.add(frame.seq);
    s.max = Math.max(s.max,frame.seq);
    s.lastAt = Math.max(s.lastAt,frame.at);
    if (s.seen.size > SOURCE_CAPACITY*2) for (const n of s.seen) if (n <= s.max-SOURCE_CAPACITY) s.seen.delete(n);
    return true;
  }
  enqueue(frame) {
    const s = this.source(frame.from);
    s.frames.push({...frame,cursor:++this.cursor});
    if (s.frames.length > SOURCE_CAPACITY) {
      s.frames.shift();
      s.stats.overflow++;
      this.dropped++;
    }
  }
  // 仅在下一次请求确认 after 后释放上一页，允许响应丢失后重读。
  drain(after = 0) {
    const now = this.wall();
    const all = [];
    for (const s of this.sources.values()) {
      // cursor 按抵达顺序递增，采样时间在乱序网络上不一定递增。
      s.frames = s.frames.filter(item=>{
        if (item.cursor <= after) s.stats.delivered++;
        else if (item.at < now-MAX_AGE) { s.stats.late++; this.dropped++; }
        else return true;
        return false;
      });
      all.push(...s.frames);
    }
    all.sort((a,b)=>a.cursor-b.cursor);
    const frames = all.slice(0,PAGE_SIZE);
    return {ok:true,frames,seq:frames.at(-1)?.cursor ?? this.cursor,more:all.length > frames.length};
  }
}
module.exports = {FRAME_BYTES,SOURCE_CAPACITY,PAGE_SIZE,MAX_AGE,isValidPcmB64,applyMicGain,validateFrame,FrameQueue};

