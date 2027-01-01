'use strict';
// Isolated Node server and two different device sessions. Never connects to a game.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),os=require('node:os');
const {once}=require('node:events');
const {setTimeout:pause}=require('node:timers/promises');
const {DeviceTrust,atomic}=require('../app/device-trust');
const {ControlStateMachine,snapshotFromFrame}=require('../app/control-state');
const {JumpState}=require('../app/jump-state');
const demo=require('../app/demo-frame.json');
function temp(t){
 const parent=path.resolve(os.tmpdir());
 const dir=fs.mkdtempSync(path.join(parent,'starbox-isolated-'));
 t.after(()=>{
  assert.equal(path.dirname(dir),parent);
  assert.match(path.basename(dir),/^starbox-isolated-[\w-]+$/);
  fs.rmSync(dir,{force:true,recursive:true,maxRetries:10,retryDelay:100});
 });return dir;
}
async function port(){
 const s=net.createServer();s.listen(0,'127.0.0.1');await once(s,'listening');const n=s.address().port;s.close();await once(s,'close');return n;
}
test('AC15-03,07 / AC02-05,06 | PC approval, rejection, remembered + transient, SSE and revocation',{timeout:60000},async t=>{
 const dir=temp(t),log=path.join(dir,'actions'),p=await port(),base='http://127.0.0.1:'+p;
 let node,admin;
 const localKey='bridge-integration-local-'+'a'.repeat(40);
 const stop=async()=>{if(node&&node.exitCode===null&&!node.signalCode){node.kill();await once(node,'exit');}};
 try{
  const boot=async()=>{
   const env={...process.env,PORT:String(p),SB_BIND:'127.0.0.1',SB_STATE_DIR:dir,SB_VOICE_STATE_DIR:path.join(dir,'voice'),SB_SQUAD_RADIO_LOOPBACK:'1',SB_NO_SQUAD:process.env.SB_TEST_FULL?'0':'1',SQUAD_UDP_PORT:'0',SB_DEMO_ACTION_LOG:log,MFD_PAIRING:'234567',SB_LOCAL_ADMIN:localKey};
   Object.assign(env,{SB_VOICE_MIGRATE:'0',SB_SQUAD_STUN:'off',SB_SQUAD_RELAY_ADDR:'',
     SB_SQUAD_PUBLIC_ADDR:'',SB_SQUAD_RELAY_KEY:'',SC_ATTRIBUTES:path.join(dir,'no-profile'),
     SB_PANEL_UPDATING_MARKER:'',SB_UPDATING_MARKER:'',SB_VOICE_PYTHON:path.join(__dirname,'../voice/runtime/python/python.exe')});
   delete env.SC_PASSPHRASE;
   node=spawn(process.execPath,[path.join(__dirname,'../app/server.js'),'--demo'],{env,stdio:['ignore','ignore','pipe'],windowsHide:true});
   let errors='';node.stderr.on('data',s=>errors+=s);
   for(let i=0;i<120;i++){
    if(node.exitCode!=null)throw Error('Bridge failed to start '+errors.slice(0,480));
    try{const r=await fetch(base+'/devices');const h=await r.text();admin=h.match(/'X-StarBox-Admin':'([^']+)'/)?.[1];if(admin)return;}catch{}
    await pause(50);
   }
   throw Error('Approval page unavailable');
  };
  const api=async(url,body,token,code=200,extra={})=>{
   const r=await fetch(base+url,{method:body?'POST':'GET',headers:{'Content-Type':'application/json',...token?{Authorization:'Bearer '+token}:{},...url.startsWith('/manage/')?{'X-StarBox-Admin':admin}:{},...url.startsWith('/api/local/')?{'X-StarBox-Local':localKey}:{},...extra},body:body?JSON.stringify(body):undefined});
   assert.equal(r.status,code,url.split('?')[0]);return r.json();
  };
  const req=name=>api('/api/pair/request',{name,platform:'Web'});
  const poll=r=>api('/api/pair/status',r);
  const decide=(r,allow,remember)=>api('/manage/decide',{requestId:r.requestId,allow,remember});
  const authorize=async(name,remember)=>{
   const r=await req(name);assert.equal((await poll(r)).status,'pending');
   const status=await decide(r,true,remember);const d=await poll(r);
   assert.equal(d.deviceId,status.deviceId);assert.equal((await poll(r)).status,'expired');
   return d;
  };
  await boot();
  const plainIndex=await (await fetch(base+'/')).text();
  const iosIndex=await (await fetch(base+'/',{headers:{'User-Agent':'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1'}})).text();
  assert.equal(plainIndex.includes("location.hash!=='#ios'"),false);
  assert.equal(iosIndex.includes("location.hash!=='#ios'"),true);
  assert.equal((await (await fetch(base+'/devices')).text()).includes("'X-StarBox-Admin':'"),true);
  assert.equal((await api('/api/status')).authRequired,true);
  assert.equal((await api('/api/status')).trustReady,true);
  assert.equal(Object.hasOwn(await api('/api/status',null,null,200,{'X-Forwarded-For':'192.0.2.1'}),'trustReady'),false);
  await api('/api/trigger',{action:'v_eject'},null,401);
  await api('/api/lan-autofill',null,null,410);await api('/api/pair',{code:'234567'},null,410);
  await api('/api/actions',null,'234567',401);
  await api('/manage/devices',null,null,403,{'X-StarBox-Admin':'not-local-session'});
  await api('/manage/devices',null,null,403,{'X-Forwarded-For':'192.0.2.1'});
  // Bridge-only local device API: loopback + per-launch env key, never the browser admin key.
  const localList=await api('/api/local/devices');
  assert.equal(localList.ok,true);assert.equal(localList.blocked,false);
  assert.equal(localList.version,require('../version.json').version);
  assert.deepEqual(localList.requests,[]);assert.deepEqual(localList.devices,[]);
  await api('/api/local/devices',null,null,403,{'X-StarBox-Local':'wrong-local-key-'+'b'.repeat(40)});
  await api('/api/local/devices',null,null,403,{'X-StarBox-Local':''});
  await api('/api/local/devices',null,null,403,{'X-StarBox-Admin':admin,'X-StarBox-Local':''});
  await api('/api/local/devices',null,null,403,{Origin:'https://starbox.local'});
  await api('/api/local/devices',null,null,403,{'X-Forwarded-For':'192.0.2.1'});
  await api('/api/local/devices/decide',{requestId:'0'.repeat(32),allow:true},null,403,{'X-StarBox-Local':''});
  await api('/api/local/devices/revoke',{deviceId:'0'.repeat(32)},null,403,{'X-StarBox-Local':'wrong-local-key-'+'b'.repeat(40)});
  // 17.0.7 #28：默认「始终允许」——配对申请一到即自动放行并记住设备，token 仍只在 /api/pair/status 领取一次。
  assert.equal((await api('/api/status')).autoApprove,true);
  await api('/api/local/devices/auto-approve',{on:'no'},null,400);
  await api('/api/local/devices/auto-approve',{on:true},null,403,{'X-Forwarded-For':'192.0.2.1'});
  const auto=await req('auto-yes');
  assert.equal(auto.status,'approved');assert.ok(auto.deviceId);
  const autoDone=await poll(auto);
  assert.equal(autoDone.status,'approved');assert.equal(autoDone.remember,true);assert.ok(autoDone.token);
  assert.equal((await poll(auto)).status,'expired');
  assert.ok((await api('/api/local/devices')).devices.some(d=>d.id===autoDone.deviceId));
  await api('/api/local/devices/revoke',{deviceId:autoDone.deviceId});
  await api('/api/local/devices/auto-approve',{on:false});
  assert.equal((await api('/api/status')).autoApprove,false);
  const localDenied=await req('denied-local');
  await api('/api/local/devices/decide',{requestId:localDenied.requestId,allow:false,remember:true});
  assert.equal((await poll(localDenied)).status,'denied');
  const localRequest=await req('local-flow');
  await api('/api/local/devices/decide',{requestId:localRequest.requestId,allow:true,remember:false});
  const localDevice=await poll(localRequest);
  assert.equal(localDevice.status,'approved');
  assert.ok((await api('/api/local/devices')).devices.some(d=>d.id===localDevice.deviceId));
  await api('/api/local/devices/revoke',{deviceId:localDevice.deviceId});
  await api('/api/ping',null,localDevice.token,401);
  t.diagnostic('Loopback device API requires the bridge process key; external origin/proxy/wrong/missing keys denied; decide and revoke work.');
  const denied=await req('denied');await decide(denied,false,true);assert.equal((await poll(denied)).status,'denied');
  assert.ok(!fs.existsSync(log));
  const A=await authorize('A',true),B=await authorize('B',false);
  const sd=await api('/api/status',null,A.token);
  const ac=await api('/api/actions',null,A.token);
  assert.ok(ac.actions.length>0&&ac.token);
  // Read-only Game.log context: authorized devices only; demo mode reports itself disabled.
  const gameLog=await api('/api/game-log',null,A.token);
  assert.equal(gameLog.ok,true);assert.equal(gameLog.disabled,true);assert.equal(gameLog.available,false);
  await api('/api/game-log',null,null,401);
  const op={key:'v_power_toggle',action:'v_power_toggle',token:sd.control.token};
  assert.equal((await api('/api/trigger',op,B.token)).status,'STALE');
  await api('/api/actions?token='+encodeURIComponent(A.token),null,null,401);
  assert.equal((await api('/api/trigger',op,A.token)).ok,true);
  assert.equal((await api('/api/trigger',{...op,action:'v_not_listed'},A.token)).ok,false);
  await api('/api/start',{},A.token,410);
  await api('/api/session',{endpoint:'invalid'},A.token,410);
  const sse=await fetch(base+'/events',{headers:{Authorization:'Bearer '+A.token}});
  assert.equal(sse.status,200);const reader=sse.body.getReader();await reader.read();
  await api('/manage/revoke',{deviceId:A.deviceId});
  let revoked=false,done=false;while(!done){const packet=await reader.read();done=packet.done;if(packet.value)revoked ||= Buffer.from(packet.value).toString().includes('event: revoked');}
  assert.ok(revoked);
  await api('/api/trigger',op,A.token,401);
  assert.equal((await api('/api/ping',null,B.token)).auth,true);
  const C=await authorize('C',true);
  if(process.env.SB_TEST_CATALOGUE==='1')await require('./bridge-assets.js').checkCatalogue(t,base,C);
  if(process.env.SB_TEST_RUNTIME==='1')await require('./bridge-assets.js').checkPackages(t,base);
  const voiceChanges={preset:'aloof',voice_rate:210,volume:0,squad_alerts:false,mute:true};
  const checkVoice=result=>{
   assert.equal(result.ok,true);
   assert.equal(result.engine.ready,true);
   assert.equal(result.engine.telemetry.telemetry_connected,false);
   for(const [field,value] of Object.entries(voiceChanges))assert.equal(result.settings[field],value,field);
  };
  if(process.env.SB_TEST_FULL){
   const settings='/api/voice/settings';
   checkVoice(await api(settings,voiceChanges,C.token));
   assert.equal((await api(settings,{preset:'chatty',squad_alerts:'false'},C.token)).ok,false);
   assert.equal((await api(settings,{preset:'invalid',volume:99},C.token)).ok,false);
   await api(settings,{wake_mode:'ignored',volume:99},C.token,400);
   checkVoice(await api('/api/voice/state',null,C.token));
  }
  assert.equal(fs.readFileSync(log,'utf8').trim().split('\n').length,1);
  await stop();admin='';await boot();
  // 17.0.7 #28：「始终允许」随信任台账持久化，重启星桥后保持上一轮的关闭状态。
  assert.equal((await api('/api/status')).autoApprove,false);
  await api('/api/ping',null,A.token,401);await api('/api/ping',null,B.token,401);
  assert.equal((await api('/api/ping',null,C.token)).auth,true);
  if(process.env.SB_TEST_FULL){
   checkVoice(await api('/api/voice/state',null,C.token));
   t.diagnostic('AC07 / F29: preset + voice rate, muted zero volume and disabled squad alerts persisted together. Invalid edits rolled back.');
  }
  const diag=JSON.stringify(await api('/api/diagnostics',null,C.token));
  assert.doesNotMatch(diag,/token|passphrase|127\.|pairing|requestId|[/\\]Users/i);
  for(let i=0;i<8;i++)await api('/api/pair/request',{name:'bad',code:'100000'},null,401);
  await api('/api/pair/request',{name:'bad',code:'100000'},null,429);
  await stop();admin='';
  const ledger=path.join(dir,'trust','trusted-v2.json');
  assert.equal(fs.existsSync(ledger),true);
  fs.writeFileSync(ledger,'{');
  await boot();
  assert.equal((await api('/api/status')).trustReady,false);
  assert.equal(Object.hasOwn(await api('/api/status',null,null,200,{'X-Forwarded-For':'192.0.2.1'}),'trustReady'),false);
  await api('/api/ping',null,C.token,401);
  await api('/api/pair/request',{name:'blocked'},null,503);
  t.diagnostic('AC14-05 / AC15-06: local update check reports unreadable ledger, proxy cannot read the flag, old and new sessions rejected.');
 }finally{await stop();}
});
test('AC15-06 | Failed revocation commits are reconciled before serving sessions',t=>{
 const dir=temp(t);let now=123,fail=false;
 const trust=new DeviceTrust({dir,now:()=>now,save(file,v){if(fail&&file.endsWith('trusted-v2.json'))throw Error('simulated disk failure');atomic(file,v);}});
 const pair=()=>{const r=trust.request({},'loop');trust.decide({...r,allow:true,remember:true});return trust.status(r);};
 const x=pair(),y=pair();
 const pending=trust.request({},'loop');now+=120001;assert.equal(trust.status(pending).status,'expired');
 fail=true;
 assert.throws(()=>trust.revoke(x.deviceId));assert.ok(trust.blocked);assert.equal(trust.lookup(x.token),null);
 const fresh=new DeviceTrust({dir});
 assert.equal(fresh.lookup(x.token),null);assert.ok(fresh.lookup(y.token));
 assert.ok(!fs.readFileSync(fresh.file,'utf8').includes(y.token));
 fs.writeFileSync(fresh.file,'{');
 assert.equal(new DeviceTrust({dir}).blocked,true);
});
test('AC02-03,04,05,09,10 | controlled clock, stale context, simultaneous input, no retry',async()=>{
 let now=0;const calls=[];
 const c=new ControlStateMachine({now:()=>now,trigger:(action,hold,cb)=>calls.push({action,hold,cb})});
 const a='v_power_toggle',b='v_atc_loading_area_request';
 const origin=snapshotFromFrame(demo);
 c.updateTelemetry(origin);c.setCapabilities([a,b,'v_eject','helmet','v_invoke_ping'].map(actionName=>({actionName,holdable:actionName==='v_invoke_ping'})));
 const x=c.issueToken('X'),y=c.issueToken('Y');
 const run=(act,extra={})=>c.request(act,{deviceId:'X',token:x,...extra});
 const first=run(a);assert.equal(calls.length,1);
 assert.equal((await run(a,{deviceId:'Y',token:y})).status,'RATE_LIMITED');
 now=59;assert.ok((await run(a)).duplicate);const second=run(b);
 assert.deepEqual(calls.map(c=>c.action),[a,b]);
 calls[1].cb(null,{status:'OK'});assert.ok((await second).ok);
 now=60;const third=run(a);assert.equal(calls.length,3);calls[2].cb(null,{status:'OK'});assert.ok((await third).ok);
 calls[0].cb(null,{status:'OK'});assert.equal((await first).status,'STALE');
 const shot=run('helmet');calls.at(-1).cb(new Error('offline'));assert.equal((await shot).status,'TIMEOUT');
 assert.equal((await run('v_eject',{confirmMs:1599})).ok,false);
 const eject=run('v_eject',{confirmMs:1600,holdMs:1600});
 assert.equal(calls.at(-1).hold,0);calls.at(-1).cb(null,{status:'OK'});await eject;
 const ping=run('v_invoke_ping',{holdMs:800});assert.equal(calls.at(-1).hold,800);calls.at(-1).cb(null,{status:'OK'});await ping;
 const before=calls.length;const oldVersion=c.version,oldKey=c.contextKey();
 c.updateTelemetry({...origin,context:{...origin.context,seat:'copilot'}});
 assert.equal(c.setCapabilities([{actionName:a}],oldKey,now,oldVersion),false);
 assert.equal((await run(a)).status,'STALE');c.invalidate();assert.equal((await run(b)).ok,false);
 await pause(380);assert.equal(calls.length,before);assert.equal(c.start,undefined);
});
test('AC04-01,02 | jump end requires evidence of actual travel and fresh telemetry',()=>{
 const q=new JumpState();const f=structuredClone(demo);
 const step=(state,t,etaSeconds,remainingDistanceM)=>{f.vehicle.state.quantumTravel={state:'QUANTUM_TRAVEL_STATE_'+state,etaSeconds,remainingDistanceM};return q.step(f,t);};
 assert.equal(step('ALIGNING',0),null);assert.equal(step('COOLDOWN',10),null);
 // 17.0.6-Alpha1261231_2 #12：跃迁开始后 5 秒内退出不报中断（起步抖动）；持续 5 秒以上再中途退出才记 interrupted
 step('TRAVELING',20,40,1000000);assert.equal(step('COOLDOWN',60).kind,'unknown');assert.equal(q.routeSnapshot().routeHistory.length,0);
 step('TRAVELING',100,40,1000000);for(let t=1100;t<=5100;t+=1000)step('TRAVELING',t,40,1000000);
 const interrupted=step('COOLDOWN',5140);
 assert.equal(interrupted.kind,'interrupted');assert.equal(step('IDLE',5160).id,interrupted.id);assert.equal(step('IDLE',9200),null);
 step('TRAVELING',9300,2,10000);step('TRAVELING',9350,1,800);assert.equal(step('COOLDOWN',9400).kind,'arrived');
 step('TRAVELING',9600);assert.equal(step('COOLDOWN',9650).kind,'unknown');
 step('TRAVELING',9700,40,1000000);f.actor.state.seatName='Other';assert.equal(step('COOLDOWN',9750),null);
 step('TRAVELING',9800,40,1000000);assert.equal(step('COOLDOWN',11800),null);
 // #12：最后一个采样 ETA 仍很大但剩余不足全程 2% → 正常到达；持续 6 秒后半路退出 → interrupted
 step('TRAVELING',12000,180,40000000000);step('TRAVELING',12100,12,390000000);assert.equal(step('COOLDOWN',12150).kind,'arrived');
 step('TRAVELING',12300,100,1000000);for(let t=13000;t<=18000;t+=1000)step('TRAVELING',t,40,400000);
 assert.equal(step('COOLDOWN',18050).kind,'interrupted');
});
