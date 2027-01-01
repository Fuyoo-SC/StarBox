'use strict';
// Exercise the unmodified bridge through its real HTTP and telemetry protocols.
// Both listeners are bound to our own ephemeral loopback ports. The only game is this fixture.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {createRequire}=require('node:module');
const {randomBytes}=require('node:crypto');
const {setTimeout:pause}=require('node:timers/promises');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const http=require('node:http'),net=require('node:net');

const root=path.resolve(__dirname,'..');
const entry=path.join(root,'app','server.js');
const fromApp=createRequire(entry);
const grpc=fromApp('@grpc/grpc-js');
const loader=fromApp('@grpc/proto-loader');
const schema=loader.loadSync('sc/game/telemetry/v1/api.proto',{
  includeDirs:[path.join(root,'proto')],keepCase:false,longs:String,enums:String,defaults:true,oneofs:true
});
const service=grpc.loadPackageDefinition(schema).sc.game.telemetry.v1.GameTelemetryService.service;
const ok={status:'TRIGGER_GAME_ACTION_STATUS_OK'};
const actions=['v_atc_loading_area_request','v_atc_request','v_deploy_landing_system',
  'v_power_toggle_thrusters','v_lights','v_invoke_ping','v_starmap','v_eject','v_self_destruct',
  'v_open_all_doors','autoland','__macro_entry'].map(actionName=>({
    actionName,holdable:['v_invoke_ping','v_eject','v_self_destruct'].includes(actionName)
  }));

async function waitFor(read,label,timeout=7000){
  const stop=Date.now()+timeout;
  while(Date.now()<stop){
    const result=await read();
    if(result)return result;
    await pause(25);
  }
  throw Error('Waiting for '+label+' timed out');
}
async function unusedPort(){
  const listener=net.createServer();
  listener.listen(0,'127.0.0.1');
  await once(listener,'listening');
  const {port}=listener.address();
  listener.close();
  await once(listener,'close');
  return port;
}
async function telemetryFixture(key){
  const server=new grpc.Server();
  const fixture={
    frame:structuredClone(require('../app/demo-frame.json')),
    sequence:9007199254740993n,calls:[],streams:0,lists:0,held:[],authFailures:0,
    publish(){
      fixture.frame.header.sequence=String(++fixture.sequence);
      fixture.stream.write(fixture.frame);
    }
  };
  const valid=call=>{
    const accepted=call.metadata.get('authorization')[0]==='Bearer '+key;
    if(!accepted)fixture.authFailures++;
    return accepted;
  };
  server.addService(service,{
    telemetryStream(call){
      if(!valid(call))return call.end();
      if(fixture.refusal){
        call.emit('error',{code:fixture.refusal,details:'isolated diagnostic'});
        return;
      }
      fixture.stream=call;
      fixture.streams++;
      fixture.publish();
    },
    listTriggerableActions(call,done){
      if(!valid(call))return done({code:grpc.status.UNAUTHENTICATED});
      fixture.lists++;
      const list=fixture.listOverride||actions;
      if(fixture.deferList)fixture.releaseList=()=>done(null,{actions:list});
      else done(null,{actions:list});
    },
    triggerGameAction(call,done){
      if(!valid(call))return done({code:grpc.status.UNAUTHENTICATED});
      const {actionName,holdMs}=call.request;
      fixture.calls.push({actionName,holdMs:holdMs??0});
      if(actionName==='v_atc_request')
        return done(null,{status:'TRIGGER_GAME_ACTION_STATUS_FILTERED',message:'fixture rejected'});
      if(actionName==='v_atc_loading_area_request'||actionName==='v_lights'){
        fixture.held.push(()=>done(null,ok));
        return;
      }
      done(null,ok);
    }
  });
  fixture.port=await new Promise((resolve,reject)=>server.bindAsync('127.0.0.1:0',
    grpc.ServerCredentials.createInsecure(),(err,port)=>err?reject(err):resolve(port)));
  assert.ok(fixture.port>0 && fixture.port!==2942);
  fixture.stop=()=>server.forceShutdown();
  return fixture;
}
async function openEvents(base,token){
  const response=await fetch(base+'/events',{headers:{Authorization:'Bearer '+token},redirect:'error'});
  assert.equal(response.status,200);
  const events=[],decoder=new TextDecoder();
  const finished=(async()=>{
    let text='';
    for await(const data of response.body){
      text+=decoder.decode(data,{stream:true});
      let end;
      while((end=text.indexOf('\n\n'))>=0){
        const packet=text.slice(0,end);
        text=text.slice(end+2);
        const type=packet.match(/^event: (\w+)/)?.[1];
        if(['control_result','revoked'].includes(type))
          events.push({type,data:JSON.parse(packet.split('\ndata: ')[1])});
      }
    }
  })();
  return {events,finished};
}
async function halfWrittenAction(base,device,token){
  const body=JSON.stringify({action:'v_eject',token,confirmMs:1700});
  const request=http.request(base+'/api/trigger',{method:'POST',headers:{
    'Content-Type':'application/json','Content-Length':Buffer.byteLength(body),
    Authorization:'Bearer '+device.token
  }});
  const response=once(request,'response');
  await new Promise(resolve=>request.write(body.slice(0,-1),resolve));
  return async()=>{
    request.end('}');
    const [result]=await response;
    result.resume();
    return result.statusCode;
  };
}
test('AC02/04/14/15 | isolated gRPC, two real HTTP sessions, SSE, device lease, interrupted updates',
  {timeout:50000},async t=>{
  const parent=path.resolve(os.tmpdir());
  const dir=fs.mkdtempSync(path.join(parent,'starbox-grpc-'));
  const key=randomBytes(32).toString('hex');
  const game=await telemetryFixture(key);
  const port=await unusedPort(),base='http://127.0.0.1:'+port;
  const bridgeMarker=path.join(dir,'bridge-update.json'),panelMarker=path.join(dir,'panel-update.json');
  const env={...process.env,PORT:String(port),MFD_DEMO:'0',SB_BIND:'127.0.0.1',
    SB_STATE_DIR:dir,SB_VOICE_STATE_DIR:path.join(dir,'voice'),SB_VOICE_MIGRATE:'0',
    SC_TELEMETRY_HOST:'127.0.0.1:'+game.port,SC_PASSPHRASE:key,SC_ATTRIBUTES:path.join(dir,'no-profile'),
    SB_VOICE_PYTHON:path.join(dir,'intentionally-missing.exe'),SB_NO_SQUAD:'0',
    SB_SQUAD_RADIO_LOOPBACK:'1',SQUAD_UDP_PORT:'0',SB_SQUAD_STUN:'off',SB_SQUAD_CLOUD:'0',
    SB_SQUAD_RELAY_ADDR:'',SB_SQUAD_PUBLIC_ADDR:'',SB_UPDATING_MARKER:bridgeMarker,
    SB_PANEL_UPDATING_MARKER:panelMarker,SB_PANEL_ORIGINS:'',SB_SQUAD_RELAY_KEY:''};
  let child,admin;
  const stop=async()=>{
    if(child && child.exitCode===null&&!child.signalCode){
      const exit=once(child,'exit');
      child.kill();
      await exit;
    }
  };
  async function boot(workerTrace){
    const program=workerTrace?path.join(__dirname,'landing-worker-fixture.js'):entry;
    const vars=workerTrace?{...env,SB_NO_SQUAD:'1',SB_WORKER_FIXTURE:'1'}:env;
    child=spawn(process.execPath,[program],{cwd:path.dirname(entry),env:vars,windowsHide:true,
      stdio:workerTrace?['ignore','ignore','ignore','ipc']:'ignore'});

    if(workerTrace)child.on('message',msg=>workerTrace.push(msg.hint));
    await waitFor(async()=>{
      if(child.exitCode!==null)throw Error('isolated bridge exited');
      try{
        const response=await fetch(base+'/devices',{redirect:'error'});
        admin=(await response.text()).match(/'X-StarBox-Admin':'([^']+)'/)?.[1];
        return !!admin;
      }catch{return false;}
    },'isolated bridge startup');
  }
  const api=async(url,device,body,expected=200,extra={})=>{
    const response=await fetch(base+url,{
      headers:{'Content-Type':'application/json',...device?{Authorization:'Bearer '+device.token}:{},
        ...url.startsWith('/manage/')?{'X-StarBox-Admin':admin}:{},...extra},
      method:body?'POST':'GET',body:body?JSON.stringify(body):undefined,
      redirect:'error',signal:AbortSignal.timeout(10000)
    });
    assert.equal(response.status,expected,url.split('?')[0]);
    return response.json();
  };
  async function pair(platform,headers={}){
    const request=await api('/api/pair/request',null,{name:'test-'+platform,platform},200,headers);
    assert.equal((await api('/api/pair/status',null,request,200,headers)).status,'pending');
    await api('/manage/decide',null,{requestId:request.requestId,remember:true,allow:true});
    const device=await api('/api/pair/status',null,request,200,headers);
    assert.equal(device.remember,true);
    return device;
  }
  const status=device=>api('/api/status',device);
  const ready=async device=>waitFor(async()=>{
    const s=await status(device);
    return s.status==='live'&&s.control?.token&&s.actionCount>0&&s;
  },'usable action list');
  const advance=async device=>{
    game.publish();
    return waitFor(async()=>{
      const s=await status(device);
      return s.seq===String(game.sequence)&&s;
    },'telemetry sequence');
  };
  const send=(device,token,action,options={})=>api('/api/trigger',device,{action,key:action,token,...options});
  let keepAlive;
  try{
    const occupied=net.createServer();
    occupied.listen(port,'127.0.0.1');
    await once(occupied,'listening');
    try{
      const check=spawn(process.execPath,[entry],{cwd:path.dirname(entry),env,windowsHide:true,stdio:['ignore','ignore','pipe']});
      let message='';
      check.stderr.setEncoding('utf8').on('data',s=>{message+=s;});
      assert.equal((await once(check,'close'))[0],1);
      assert.match(message,/星桥端口被占用/);
      assert.equal(message.includes(key),false);
    }finally{
      occupied.close();
      await once(occupied,'close');
    }
    game.refusal=grpc.status.UNAVAILABLE;
    await boot();
    // 17.0.7 #28：默认「始终允许」会立即放行配对申请；本测试专测人工审批与来源限制，先在本机关闭。
    assert.equal((await api('/api/status',null)).autoApprove,true);
    await api('/api/local/devices/auto-approve',null,{on:false},200);
    const harmony='http://starbox.harmony.invalid';
    for(const Origin of ['https://starbox.local',harmony]){
      const preflight=await fetch(base+'/api/trigger',{method:'OPTIONS',headers:{
        Origin,'Access-Control-Request-Method':'POST','Access-Control-Request-Private-Network':'true'
      }});
      assert.equal(preflight.status,204);
      assert.equal(preflight.headers.get('Access-Control-Allow-Origin'),Origin);
      assert.equal(preflight.headers.get('Access-Control-Allow-Private-Network'),'true');
      assert.equal((await api('/api/health',null,null,200,{Origin})).ok,true);
      assert.equal(Object.hasOwn(await api('/api/status',null,null,200,{Origin}),'trustReady'),false);
      await api('/api/trigger',null,{action:'v_eject'},401,{Origin});
      await api('/devices',null,null,403,{Origin});
      await api('/manage/devices',null,null,403,{Origin});
      await api('/manage/decide',null,{allow:true},403,{Origin});
    }
    for(const headers of [{'X-Forwarded-Host':'local'},{'X-Real-IP':'192.0.2.7'}])
      await api('/manage/devices',null,null,403,headers);
    for(const Origin of ['https://untrusted.invalid','http://starbox.local','https://starbox.harmony.invalid',
      'http://other.starbox.harmony.invalid',harmony+'.other.invalid',harmony+':8080','null'])
      await api('/api/status',null,null,403,{Origin});
    const A=await pair('android'),B=await pair('Web',{Origin:harmony});
    assert.equal((await api('/api/ping',B,null,200,{Origin:harmony})).auth,true);
    t.diagnostic('Desktop and Harmony origins: preflight and health allowed, no management, no unpaired commands. Seven adjacent or unrelated origins denied.');
    await waitFor(async()=>(await status(B)).status==='offline','telemetry unavailable');
    const offline=await api('/api/diagnostics',A);
    assert.equal(offline.game.ok,false);
    assert.match(offline.hint,/开启游戏遥测/);
    game.refusal=grpc.status.UNAUTHENTICATED;
    await waitFor(async()=>(await status(B)).status==='auth_error','telemetry authentication refused');
    const denied=await api('/api/diagnostics',B);
    assert.match(denied.hint,/核对当前游戏的遥测口令/);
    assert.equal(JSON.stringify(denied).includes(key),false);
    assert.equal((await status(A)).control.token,'');
    game.refusal=0;
    const stream=await openEvents(base,A.token);
    const a=await ready(A),b=await ready(B);
    assert.equal(a.demo,false);
    assert.equal(a.control.dedupeMs,60);
    assert.ok(a.control.token!==b.control.token);
    const diag=await api('/api/diagnostics',B);
    assert.equal(diag.voice.ok,false);
    assert.equal(diag.game.ok,true);
    assert.equal(JSON.stringify(diag).includes(key),false);
    assert.equal('endpoint' in a,false);
    t.diagnostic('Port in use, unavailable telemetry, rejected telemetry authorization, unavailable voice and recovery distinguished.');
    const token=a.control.token;
    const direct=(name,data)=>send(A,token,name,data);
    for(const name of ['__disembark','__takeoff_prep','__macro_entry','__mineral_calc','autoland','unknown'])
      assert.equal((await direct(name)).status,'UNAVAILABLE');
    assert.equal((await direct('v_atc_request',{key:'v_atc_loading_area_request'})).status,'UNAVAILABLE');
    assert.equal((await direct('v_open_all_doors',{key:'__disembark'})).status,'UNAVAILABLE');
    await api('/api/start',A,{},410);
    await api('/api/session',A,{},410);
    assert.equal((await api('/api/voice/autoland',A,{action:'retry'})).ok,false);
    assert.equal((await api('/api/voice/autoland',A,{action:'start'})).ok,false);
    assert.equal((await direct('v_eject',{confirmMs:1499})).status,'REJECTED');
    assert.equal((await send(B,b.control.token,'v_self_destruct',{confirmMs:1599})).status,'REJECTED');
    assert.equal(game.calls.length,0);
    const loading=direct('v_atc_loading_area_request');
    await waitFor(()=>game.held.length===1,'delayed first command');
    const gear=await direct('v_deploy_landing_system',{clientRequestId:'manual-gear'});
    assert.equal(gear.awaitingReceipt,true);
    assert.equal(gear.clientRequestId,'manual-gear');
    assert.equal((await direct('v_invoke_ping',{holdMs:710})).status,'OK');
    assert.equal((await direct('v_power_toggle_thrusters',{holdMs:1400})).awaitingReceipt,true);
    game.held.shift()();
    assert.equal((await loading).status,'OK');
    game.frame.vehicle.state.flight.state.gear='VEHICLE_COMPONENT_DEPLOYMENT_STATE_DEPLOYED';
    game.frame.vehicle.state.power.engines=false;
    await advance(A);
    const receipt=await waitFor(()=>stream.events.find(e=>e.data.clientRequestId==='manual-gear'),'gear confirmation');
    assert.equal(receipt.data.status,'CONFIRMED');
    assert.equal(receipt.data.requestId,gear.requestId);
    assert.equal((await direct('v_eject',{confirmMs:1500,holdMs:1500})).status,'OK');
    assert.equal((await send(B,b.control.token,'v_self_destruct',{confirmMs:1600,holdMs:1600})).status,'OK');
    assert.equal((await direct('v_atc_request')).status,'REJECTED');
    assert.deepEqual(game.calls.map(x=>x.actionName),['v_atc_loading_area_request','v_deploy_landing_system',
      'v_invoke_ping','v_power_toggle_thrusters','v_eject','v_self_destruct','v_atc_request']);
    assert.deepEqual(game.calls.map(x=>x.holdMs),[0,0,710,0,0,0,0]);
    t.diagnostic('Manual calls (all synthetic): '+JSON.stringify(game.calls));
    const q=game.frame.vehicle.state.quantumTravel;
    Object.assign(q,{state:'QUANTUM_TRAVEL_STATE_TRAVELING',etaSeconds:40,remainingDistanceM:1000000});
    await advance(A);
    const old=structuredClone(game.frame);
    q.state='QUANTUM_TRAVEL_STATE_COOLDOWN';
    delete q.etaSeconds;delete q.remainingDistanceM;
    const ended=await advance(A);
    assert.equal(ended.jump.kind,'interrupted');
    old.actor.state.seatName='stale sample';
    game.stream.write(old);
    game.stream.write(game.frame);
    await pause(100);
    const retained=await status(A);
    assert.equal(retained.seq,ended.seq);
    assert.equal(retained.jump.id,ended.jump.id);
    assert.equal(retained.control.version,ended.control.version);
    const oldInput=direct('v_lights');
    await waitFor(()=>game.held.length===1,'in-flight lights');
    game.frame.actor.state.seatName='fixture-seat-2';
    const newSeat=await advance(A);
    assert.equal(newSeat.jump,null);
    assert.equal((await oldInput).status,'STALE');
    game.held.shift()();
    assert.equal((await direct('v_eject',{confirmMs:1800})).status,'STALE');
    game.frame.game.menuOpen=true;
    assert.equal((await advance(A)).control.token,'');
    assert.equal((await api('/api/actions',A)).actions.length,0);
    game.frame.game.menuOpen=false;
    game.frame.actor.state.locomotion='ACTOR_LOCOMOTION_STATE_ON_FOOT';
    const vehicle=game.frame.vehicle;
    delete game.frame.vehicle;
    await advance(A);
    const foot=await ready(A);
    assert.equal((await send(A,foot.control.token,'v_power_toggle_thrusters')).status,'UNAVAILABLE');
    assert.equal((await send(A,foot.control.token,'v_starmap')).status,'OK');
    game.frame.vehicle=vehicle;
    game.frame.actor.state.locomotion='ACTOR_LOCOMOTION_STATE_SEATED';
    await advance(A);
    await ready(A);
    const lists=game.lists;
    game.deferList=true;
    const refreshA=api('/api/actions?fresh=1',A);
    await waitFor(()=>game.releaseList,'first list request');
    const refreshB=api('/api/actions?fresh=1',B);
    await pause(120);
    game.deferList=false;
    game.releaseList();
    assert.ok((await refreshA).ok&&(await refreshB).ok);
    assert.equal(game.lists,lists+1);
    const live=await ready(A);
    const beforeStale=game.calls.length;
    await waitFor(async()=>(await status(A)).status==='stale','stale telemetry');
    assert.match((await api('/api/diagnostics',A)).hint,/停更/);
    game.stream.write(game.frame);
    await pause(125);
    assert.equal((await status(A)).status,'stale');
    assert.equal((await send(A,live.control.token,'v_starmap')).status,'STALE');
    await advance(A);
    assert.equal((await send(A,live.control.token,'v_starmap')).status,'STALE');
    const beforeDisconnect=await ready(A);
    game.stream.end();
    await waitFor(async()=>(await status(A)).status==='offline','stream disconnected');
    assert.equal((await send(A,beforeDisconnect.control.token,'v_starmap')).status,'STALE');
    await waitFor(()=>game.streams===2,'automatic telemetry reconnection');
    await ready(A);
    assert.equal((await send(A,beforeDisconnect.control.token,'v_starmap')).status,'STALE');
    assert.equal(game.calls.length,beforeStale);
    t.diagnostic('Duplicate and older uint64 frame ignored. Seat, menu, foot, stale and reconnect invalidations verified.');
    keepAlive=setInterval(()=>game.publish(),250);
    const beforeTimeout=await ready(A);
    const timedOut=await send(A,beforeTimeout.control.token,'v_lights');
    assert.equal(timedOut.status,'TIMEOUT');
    assert.equal(timedOut.unknown,true);
    game.held.shift()();
    await pause(300);
    assert.equal(game.calls.length,beforeStale+1);
    t.diagnostic('One delayed gRPC call expired, no retry or late dispatch.');
    const room=await api('/api/squad/create',A,{alias:'isolated'});
    assert.equal(room.ok,true);
    const setRadio=data=>api('/api/squad/radio',A,data);
    const watch=async seq=>{
      const heartbeat=await setRadio({clientAudio:true,clientSeq:seq,foreground:true,permission:true,
        epoch:room.room.epoch,lease:0});
      assert.equal(heartbeat.radio.owned,true);
      const enabled=await setRadio({mode:'ptt',micOn:true});
      const press=await setRadio({ptt:true,lease:enabled.radio.lease});
      assert.equal(press.radio.transmitting,true);
      return press.radio.lease;
    };
    const lease=await watch(1);
    const beforeUpdate=await ready(A);
    fs.writeFileSync(panelMarker,'{}');
    const locked=await send(A,beforeUpdate.control.token,'v_starmap');
    assert.equal(locked.updating,true);
    assert.equal((await setRadio({ptt:true,lease})).updating,true);
    await waitFor(async()=>!(await api('/api/squad/state',B)).radio.transmitting,'microphone suspended');
    assert.equal((await status(B)).control.token,'');
    fs.writeFileSync(bridgeMarker,'{}');
    fs.renameSync(panelMarker,panelMarker+'.done');
    await pause(300);
    assert.equal((await status(A)).updating,true);
    fs.renameSync(bridgeMarker,bridgeMarker+'.done');
    const resumed=await ready(A);
    assert.equal(resumed.updating,false);
    assert.equal((await send(A,beforeUpdate.control.token,'v_starmap')).status,'STALE');
    assert.equal((await api('/api/squad/state',A)).radio.transmitting,false);
    assert.equal((await setRadio({ptt:true,lease})).ok,false);
    await waitFor(async()=>{
      const heartbeat=await setRadio({clientAudio:true,clientSeq:Date.now(),foreground:true,
        permission:true,epoch:room.room.epoch,lease:0});
      return heartbeat.radio?.owned;
    },'new phone lease');
    const cfg=await setRadio({mode:'ptt',micOn:true});
    const newPress=await setRadio({ptt:true,lease:cfg.radio.lease});
    assert.equal(newPress.radio.transmitting,true);
    const finishPosting=await halfWrittenAction(base,A,resumed.control.token);
    const revokeAt=Date.now();
    await api('/manage/revoke',null,{deviceId:A.deviceId});
    await stream.finished;
    const elapsed=Date.now()-revokeAt;
    assert.equal(stream.events.filter(e=>e.type==='revoked').length,1);
    assert.equal(await finishPosting(),401);
    await api('/api/ping',A,null,401);
    await api('/api/lan-autofill',null,null,410);
    assert.equal((await api('/api/squad/state',B)).radio.transmitting,false);
    assert.equal((await api('/api/ping',B)).auth,true);
    assert.equal(game.calls.length,beforeStale+1);
    t.diagnostic('Two update markers, blocked write, old lease rejected, no auto-reopen. Revoke to SSE end: '+elapsed+' ms.');
    clearInterval(keepAlive);
    await stop();
    await boot();
    await api('/api/ping',A,null,401);
    assert.equal((await api('/api/ping',B)).auth,true);
    const restored=await ready(B);
    assert.equal((await send(B,restored.control.token,'v_starmap')).status,'OK');
    assert.equal(game.calls.length,beforeStale+2);
    assert.equal(game.authFailures,0);
    t.diagnostic('After restart the revoked session is still rejected, the other device completes one explicit map request.');
    // Switch just the audio worker transport to a controlled delayed responder in another child.
    await stop();
    const hints=[],expectedHints=[];
    await boot(hints);
    await ready(B);
    const priorCalls=game.calls.length;
    const hint=action=>api('/api/voice/autoland',B,{action});
    const observed=async action=>{
      expectedHints.push(action);
      await waitFor(()=>hints.length>=expectedHints.length,'worker receives '+action);
      assert.deepEqual(hints,expectedHints);
    };
    const heldStart=async()=>{
      const pending=hint('start');
      await observed('start');
      return {pending};
    };
    const complete=async()=>{
      const {pending}=await heldStart();
      child.send('ok');
      assert.equal((await pending).ok,true);
    };
    for(const invalid of ['retry','confirm','deploy','engine_off','run'])
      assert.equal((await hint(invalid)).ok,false);
    assert.equal(hints.length,0);
    for(const result of ['timeout','failure']){
      const {pending}=await heldStart();
      child.send(result);
      assert.equal((await pending).ok,false);
      await pause(120);
      assert.deepEqual(hints,expectedHints);
    }
    const delayedSeat=await heldStart();
    game.frame.actor.state.seatName='isolated-other-seat';
    await advance(B);
    child.send('ok');
    assert.equal((await delayedSeat.pending).ok,false);
    await observed('stop');
    await complete();
    game.frame.vehicle.state.className='Synthetic_OtherShip';
    await advance(B);
    await observed('stop');
    await complete();
    fs.writeFileSync(bridgeMarker,'{}');
    await observed('stop');
    fs.renameSync(bridgeMarker,bridgeMarker+'.second');
    await waitFor(async()=>!(await status(B)).updating,'update unlocked');
    await advance(B);
    await ready(B);
    await complete();
    const streams=game.streams;
    game.stream.end();
    await observed('stop');
    await waitFor(()=>game.streams>streams,'fresh stream after reminder interruption');
    await ready(B);
    assert.deepEqual(hints,expectedHints);
    const delayedRevoke=await heldStart();
    await api('/manage/revoke',null,{deviceId:B.deviceId});
    child.send('ok');
    assert.equal((await delayedRevoke.pending).ok,false);
    await observed('stop');
    await pause(300);
    assert.deepEqual(hints,expectedHints);
    assert.equal(game.calls.length,priorCalls);
    t.diagnostic('AC02-09: controlled worker timeout, refusal, seat change, ship change, update, reconnect and revocation. No automatic game calls or retries. Worker sequence '+JSON.stringify(hints)+'.');
  }finally{
    clearInterval(keepAlive);
    await stop();
    game.stop();
    assert.equal(path.dirname(dir),parent);
    assert.match(path.basename(dir),/^starbox-grpc-[\w-]+$/);
    fs.rmSync(dir,{recursive:true,force:true});
  }
});
