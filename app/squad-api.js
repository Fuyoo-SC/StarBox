'use strict';
// 本机 API 由 server.js 先按设备授权。/remote/ 仅接收受限星桥报文，永不进入本机命令分发。
const {createSquad,replyStatus} = require('./squad-room');
const {fail} = require('./squad-protocol');
const REMOTE = new Set(['describe','hello','events','summary','command','leave','audio']);
const SCOPE = '/api/squad/';
function strictJson(req,limit) {
  return new Promise((resolve,reject)=>{
    let size = 0;
    const chunks = [];
    const bad = http=>reject(Object.assign(new Error('bad_request'),{http}));
    req.on('data',chunk=>{
      size += chunk.length;
      if (size > limit) return bad(413);
      chunks.push(chunk);
    });
    req.once('error',()=>bad(400));
    req.once('aborted',()=>bad(400));
    req.once('end',()=>{
      if (size > limit) return;
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { bad(400); }
    });
  });
}
function createSquadAPI(options = {}) {
  const {voice,emit = ()=>{}} = options;
  const local = (voice?.demo || process.env.MFD_DEMO === '1' || process.env.SB_BIND === '127.0.0.1');
  const core = createSquad({
    ...(local ? {bindAddress:'127.0.0.1',lanIPs:['127.0.0.1']} : {}),
    ...options,
    broadcastSquad:room=>emit('squad',room),broadcastSquadEvent:event=>emit('squad_event',event),
    broadcastRadio:radio=>emit('squad_radio',radio),
    radioProbe:options.radioProbe || (()=>voice?.probeRadio?.()),
    announce:options.announce || ((text,opts)=>voice && !voice.demo && voice.ready ? voice.speak(text,opts):null),
    radioGet:options.radioGet || (()=>voice?.radioSnapshot?.() || {available:false,message:'星声运行环境未就绪'}),
    radioSet:options.radioSet || (cfg=>voice?.radioSet?.(cfg)),
    radioPlay:options.radioPlay || (frame=>voice?.radioPlay?.(frame)),
    radioDevices:options.radioDevices || (force=>voice?.radioDevices?.(force))
  });
  voice?.setRadioAudioHandler?.((pcm,meta)=>core.radio.capture(pcm,meta));
  voice?.setRadioResetHandler?.(()=>core.radio.resetEngine());
  if (options.getTelemetry) {
    const initial = options.getTelemetry();
    if (initial) core.onFrame(initial);
  }
  const handle = async(req,res,context = {})=>{
    const reply = context.reply || ((status,body)=>{
      if (res.writableEnded || res.destroyed) return;
      res.writeHead(status,{'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store','X-Content-Type-Options':'nosniff'});
      res.end(JSON.stringify(body));
    });
    const denied = ()=>reply(403,fail('not_authorized'));
    try {
      const url = new URL(req.url,'http://127.0.0.1');
      if (!url.pathname.startsWith(SCOPE)) return reply(404,fail('not_found'));
      const route = url.pathname.slice(SCOPE.length);
      const remote = route.startsWith('remote/');
      const deviceId = String(context.deviceId || '');
      const authorized = ()=>!!deviceId && (!context.stillAuthorized || context.stillAuthorized());
      if (!remote && !authorized()) return denied();
      if (remote && (req.headers.origin || !REMOTE.has(route.slice(7)))) return denied();
      const post = req.method === 'POST';
      if (remote && ((route === 'remote/events' && req.method !== 'GET') || (route !== 'remote/events' && !post))) return reply(405,fail('bad_request'));
      if (remote && post && !/^application\/json\b/i.test(req.headers['content-type'] || '')) return reply(415,fail('bad_request'));
      const limit = remote ? 49152 : route === 'radio/tx' ? 32768 : 16384;
      const body = !post ? {} : context.readJson ? await context.readJson(limit) : await strictJson(req,limit);
      if (!body || typeof body !== 'object' || Array.isArray(body)) return reply(400,fail('bad_request'));
      if (remote) {
        const result = core.remote(route.slice(7),body,req.socket?.remoteAddress || '',req,res);
        if (result) reply(replyStatus(result),result);
        return;
      }
      if (!authorized()) return denied();
      // A browser or desktop panel can change the strategy but cannot take the native phone audio lease.
      const phoneAudio = route === 'radio/rx' || route === 'radio/tx' ||
        (route === 'radio' && (Object.hasOwn(body,'clientAudio') || Object.hasOwn(body,'released')));
      if (phoneAudio && context.platform !== 'android') return denied();
      let result;
      if (req.method === 'GET') {
        if (route === 'state') {
          if (voice?.ready) voice.refreshRadio?.(900)?.catch(()=>{});
          else if (core.st) voice?.probeRadio?.();
          result = core.getState(deviceId);
        } else if (route === 'invite') result = core.getInvite();
        else if (route === 'audio/devices') result = await core.radio.audioDevices(url.searchParams.get('force') === '1');
        else if (route === 'radio/rx') result = core.radio.rx(Number(url.searchParams.get('after') || 0),Number(url.searchParams.get('lease')),deviceId);
        else if (route === 'diagnostics') result = {ok:true,...core.diagnostics()};
      } else if (post) {
        switch (route) {
          case 'create': result = await core.create(body,deviceId,authorized); break;
          case 'join': result = await core.join(body,deviceId,authorized); break;
          case 'leave': result = await core.leave(deviceId); break;
          case 'rotate': result = core.rotate(deviceId); break;
          case 'config': result = core.config(body,deviceId); break;
          case 'kick': result = core.kick(body,deviceId); break;
          case 'relay': result = await core.setRelay(body,deviceId); break;
          case 'rescue': result = await core.rescue(body,deviceId); break;
          case 'marker': result = await core.marker(body,deviceId); break;
          case 'radio': result = await core.radio.set(body,deviceId,authorized); break;
          case 'radio/tx': result = core.radio.tx(body,deviceId); break;
          case 'mix': result = await core.radio.setMix(body,deviceId,authorized); break;
        }
      }
      if (!authorized()) return denied();
      if (!result) return reply(404,fail('not_found'));
      return reply(200,result);
    } catch (err) {
      if (res.headersSent || res.writableEnded || res.destroyed) return;
      return reply(err?.http || 400,fail('bad_request',err?.http === 413 ? '小队消息过长':'小队请求无法处理，请检查格式和连接状态'));
    }
  };
  return {handle,frame:frame=>core.onFrame(frame),snapshot:()=>core.uiRoom(),revoke:id=>core.revoke(id),disconnect:id=>core.radio.disconnect(id),
    suspendRadio:(paused = true)=>core.radio.suspend(paused),
    diagnostics:()=>core.diagnostics(),startRelayServer:()=>core.startRelayServer(),
    close:()=>{ voice?.setRadioAudioHandler?.(null); voice?.setRadioResetHandler?.(null); return core.shutdown(); }};
}
module.exports = {createSquadAPI};
