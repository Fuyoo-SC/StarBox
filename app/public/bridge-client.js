/* StarBox 17.0.6. Origin-bound device sessions, streamed events and local device data. */
(() => {
'use strict';
const packagedHarmony=!!window.StarBoxNative &&
  (/^(resource|file):$/.test(location.protocol)||location.origin==='http://starbox.harmony.invalid');
const deployed = !packagedHarmony && /^https?:$/.test(location.protocol);
const embedded = !!(window.StarBoxDesktop && window.chrome?.webview);
const nativeAddress=(()=>{
  if(!embedded)return '';
  const value=new URLSearchParams(location.search).get('host')||'';
  const m=/^(?:http:\/\/)?(?:localhost|127\.0\.0\.1):([1-9]\d{0,4})\/?$/i.exec(value);
  return m&&Number(m[1])<=65535?'http://127.0.0.1:'+m[1]:'';
})();
const automatic = nativeAddress || (embedded || !deployed ? 'http://127.0.0.1:8787' : location.origin);
const storageKey = 'starbox.pairedDevice.v2';
const hostKey = 'starbox.bridgeOrigin.v2';
const requestOptions = {cache:'no-store',credentials:'omit',redirect:'error',referrerPolicy:'no-referrer'};

function origin(raw) {
  let value = String(raw || '').trim() || automatic;
  if (!/^https?:\/\//i.test(value)) value = (location.protocol === 'https:' && !embedded ? 'https://' : 'http://') + value;
  let parsed;
  try { parsed = new URL(value); } catch { throw new Error('host'); }
  if (!/^https?:$/.test(parsed.protocol) || !parsed.hostname || parsed.username || parsed.password ||
      parsed.search || parsed.hash || parsed.pathname !== '/') throw new Error('host');
  if (location.protocol === 'https:' && parsed.protocol === 'http:' && !(embedded && parsed.hostname === '127.0.0.1')) throw new Error('mixed');
  return parsed.origin;
}
function restore() {
  let base=automatic,record=null;
  try {
    // Never exchange legacy shared credentials for a new session.
    const old=localStorage.getItem('scmfd.host');
    for (const k of ['scmfd.pass','scmfd.token','scmfd.code','scmfd.host','sb_control_device']) localStorage.removeItem(k);
    const next=localStorage.getItem(hostKey);
    try { base=origin(nativeAddress || next || old || automatic); } catch { base=automatic; }
    if (packagedHarmony && base===location.origin)base=automatic;
    const saved=JSON.parse(localStorage.getItem(storageKey) || 'null');
    if (saved && saved.origin===base && saved.remember===true && typeof saved.token==='string' &&
       saved.token.length>12 && saved.deviceId) record=saved;
  } catch { /* A private tab can still pair for this visit. */ }
  try {
    const u=new URL(location.href);
    for (const key of ['pass','token','host','pair','code','secret']) u.searchParams.delete(key);
    if (u.href!==location.href) history.replaceState(null,'',u.pathname+u.search+u.hash);
  } catch {}
  return {origin:base,token:record?.token || '',deviceId:record?.deviceId || '',remember:!!record};
}
function save(base,result) {
  try {
    localStorage.removeItem(storageKey);
    localStorage.setItem(hostKey,origin(base));
    if (result?.remember && result.deviceId && result.token) localStorage.setItem(storageKey,JSON.stringify({
      origin:origin(base), token:result.token, deviceId:result.deviceId, remember:true
    }));
    return true;
  } catch { return false; }
}
function headers(token,extra) {
  const h=new Headers(extra || {});
  if (token) h.set('Authorization','Bearer '+token);
  return h;
}
async function json(base,path,token,options={},timeout=7000) {
  if (!/^\/api\/[a-z0-9/_-]+(?:\?[a-z0-9_-]+=[\w.-]+)?$/i.test(path)) throw new Error('path');
  const link=origin(base), c=new AbortController();
  const abort=()=>c.abort();
  const timer=setTimeout(abort,timeout);
  if (options.signal?.aborted) c.abort();
  else options.signal?.addEventListener('abort',abort,{once:true});
  try {
    const res=await fetch(link+path,{...options,...requestOptions,signal:c.signal,headers:headers(token,options.headers)});
    let body;
    try { body=await res.json(); } catch { throw new Error('protocol'); }
    if (!res.ok) {
      const e=new Error(res.status===429?'throttled':res.status===401?'unauthorized':res.status===403?'forbidden':'http');
      e.status=res.status; e.body=body; throw e;
    }
    return body;
  } catch (e) {
    if (c.signal.aborted) throw new Error(options.signal?.aborted?'cancelled':'timeout');
    if (e.name==='TypeError') throw new Error('unreachable');
    throw e;
  } finally {
    clearTimeout(timer); options.signal?.removeEventListener('abort',abort);
  }
}
function delay(ms,signal) {
  return new Promise((resolve,reject)=>{
    if(signal.aborted) return reject(new Error('cancelled'));
    const end=()=>{signal.removeEventListener('abort',cancel);resolve();};
    const timer=setTimeout(end,ms);
    const cancel=()=>{clearTimeout(timer);reject(new Error('cancelled'));};
    signal.addEventListener('abort',cancel,{once:true});
  });
}
async function pair(base,name,platform,code,signal,onWaiting) {
  const api=(path,body)=>json(base,'/api/pair/'+path,'',{method:'POST',signal,
    headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});
  const clean=String(code || '').trim();
  if(clean && !/^\d{6}$/.test(clean)) throw new Error('pair');
  const health=await json(base,'/api/health','',{signal},4500);
  if(!health?.ok || health.mfd!=='starbox' || health.protocol!==2) throw new Error('protocol');
  const q=await api('request',{name:String(name||platform).trim().slice(0,48),platform,...(clean?{code:clean}:{})});
  if (!q?.ok || !q.requestId || !q.secret) throw new Error('pair');
  const started=performance.now();
  const budget=Math.min(120000, Number(q.ttlMs)>0 ? Number(q.ttlMs) : 120000);
  onWaiting(q.expiresAt,health);
  while (!signal.aborted && performance.now()-started<budget) {
    await delay(2000,signal);
    const r=await api('status',{requestId:q.requestId,secret:q.secret});
    if (signal.aborted) throw new Error('cancelled');
    if (r.status==='approved' && r.ok && r.token && r.deviceId) return r;
    if (r.status!=='pending') throw new Error(r.status==='denied'?'denied':r.status==='expired'?'expired':'pair');
  }
  throw new Error(signal.aborted?'cancelled':'expired');
}
// fetch + ReadableStream allows the same authorization header as every other endpoint.
// Keep the parser boundary independent of transport chunking and split UTF-8 sequences.
function events(base,token,handlers) {
  const controller=new AbortController(), signal=controller.signal;
  const stream={close(){controller.abort();}};
  (async()=>{
    try {
      const r=await fetch(origin(base)+'/events?dialogue=1',{...requestOptions,signal,
        headers:headers(token,{Accept:'text/event-stream'})});
      if(signal.aborted)return;
      if(r.status===401||r.status===403){handlers.revoked();return;}
      if(!r.ok||!r.body||!/^text\/event-stream/i.test(r.headers.get('Content-Type')||''))throw new Error('protocol');
      const reader=r.body.getReader(), decoder=new TextDecoder();
      let pending='',type='message',lines=[],bytes=0;
      handlers.open();
      while (!signal.aborted) {
        const {value,done}=await reader.read();
        if(signal.aborted)return;
        if(done)break;
        pending+=decoder.decode(value,{stream:true});
        if(pending.length>4*1024*1024)throw new Error('size');
        let end;
        while((end=pending.indexOf('\n'))!==-1){
          const line=pending.slice(0,end).replace(/\r$/,'');pending=pending.slice(end+1);
          if (!line) {
            if(lines.length) handlers.receive(type,lines.join('\n'));
            type='message'; lines=[]; bytes=0;
            if(signal.aborted)return;
          } else if(line.startsWith('event:')) type=line.slice(6).trim();
          else if(line.startsWith('data:')){
            bytes+=line.length;
            if(bytes>4*1024*1024)throw new Error('size');
            lines.push(line.slice(5).replace(/^ /,''));
          }
        }
      }
      if(!signal.aborted)handlers.failure('disconnected');
    } catch(e) { if(!signal.aborted)handlers.failure(e.message==='protocol'?'protocol':'unreachable'); }
  })();
  return stream;
}
// Battery observations never leave the surrounding browser context. A fresh
// "full and charging" default alone does not establish a physical battery.
function watchBattery(update) {
  if (embedded || window.StarBoxDesktop || /[?&]desktop=1/.test(location.search)) return;
  if (packagedHarmony && typeof window.StarBoxNative.localBattery==='function') {
    let timer=0;
    const stop=()=>{clearInterval(timer);timer=0;update(null);};
    const read=()=>{
      if(document.hidden||!document.hasFocus()){stop();return;}
      try {
        const {percent,charging}=JSON.parse(window.StarBoxNative.localBattery());
        if(Number.isInteger(percent)&&percent>=0&&percent<=100&&typeof charging==='boolean'){
          update({percent,charging:charging&&percent<100});return;
        }
      } catch { /* Native state absent or invalid. */ }
      update(null);
    };
    const resume=()=>{
      clearInterval(timer);timer=0;
      if(document.hidden||!document.hasFocus()){update(null);return;}
      read();timer=setInterval(read,30000);
    };
    window.addEventListener('focus',resume);
    window.addEventListener('blur',stop);
    window.addEventListener('pageshow',resume);
    window.addEventListener('pagehide',stop);
    document.addEventListener('visibilitychange',resume);
    resume();return;
  }
  if (
      !/Android|iPhone|iPad|Mobile|HarmonyOS|ArkWeb/i.test(navigator.userAgent) ||
      !window.isSecureContext || typeof navigator.getBattery!=='function') return;
  let battery=null, quality=false, generation=0;
  const changed=()=>{
    if (!battery || document.hidden) return;
    const level=battery.level, charging=battery.charging;
    if (!Number.isFinite(level) || level<0 || level>1 || typeof charging!=='boolean') {update(null);return;}
    if (level<1 || !charging) quality=true;
    update(quality ? {percent:Math.round(level*100),charging:charging && level<1} : null);
  };
  const end=()=>{
    generation++;
    battery?.removeEventListener('levelchange',changed);
    battery?.removeEventListener('chargingchange',changed);
    battery=null;update(null);
  };
  const refresh=async()=>{
    end(); if(document.hidden)return;
    const n=generation;
    try {
      const result=await navigator.getBattery();
      if(n!==generation||!result)return;
      battery=result;
      battery.addEventListener('levelchange',changed);
      battery.addEventListener('chargingchange',changed);changed();
    }catch { if(n===generation)end(); }
  };
  window.addEventListener('pagehide',end);
  window.addEventListener('pageshow',refresh);
  document.addEventListener('visibilitychange',refresh);
  refresh();
}
function versionParts(value) {
  if(typeof value!=='string')return null;
  const m=/^v?(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})(?:-?(alpha|beta|rc)(\d{1,15})(?:_(\d{1,15}))?)?$/i.exec(value);
  if(!m)return null;
  const rank={alpha:1,beta:2,rc:3,stable:4};
  const parts=[Number(m[1]),Number(m[2]),Number(m[3]),rank[(m[4]||'stable').toLowerCase()],Number(m[5]||0),Number(m[6]||0)];
  return parts.every(Number.isSafeInteger)?parts:null;
}
function newer(a,b) {
  const l=versionParts(a),r=versionParts(b);
  if(!l||!r)return null;
  for(let i=0;i<l.length;i++) if(l[i]!==r[i]) return l[i]>r[i];
  return false;
}
window.SBBridge = Object.freeze({origin,restore,save,headers,json,pair,events,watchBattery,newer});
})();
