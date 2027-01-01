'use strict';
// Independent test thresholds. Nothing in this file connects to the game.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const path=require('node:path');
const fs=require('node:fs');
const os=require('node:os');
const {setTimeout:pause}=require('node:timers/promises');
const {ControlStateMachine}=require('../app/control-state');
const {DeviceTrust,atomic}=require('../app/device-trust');
const {JumpState}=require('../app/jump-state');
const demo=require('../app/demo-frame.json');

function temporaryLedger(t){
  const parent=path.resolve(os.tmpdir());
  const dir=fs.mkdtempSync(path.join(parent,'starbox-test-trust-'));
  t.after(()=>{
    assert.equal(path.dirname(dir),parent);
    assert.match(path.basename(dir),/^starbox-test-trust-[\w-]+$/);
    fs.rmSync(dir,{recursive:true,force:true});
  });
  return dir;
}
function grant(trust,remember=true){
  const request=trust.request({name:'test',platform:'Web'},'local');
  trust.decide({requestId:request.requestId,allow:true,remember});
  return trust.status(request);
}
test('AC15-03/06 | expiry, duplicate approval, transient logout, independent state and rollback',t=>{
  const dir=temporaryLedger(t);
  let now=10000;
  const revoked=[];
  const trust=new DeviceTrust({dir,now:()=>now,onRevoke:id=>revoked.push(id)});
  const r=trust.request({name:'unclaimed'},'local');
  assert.equal(r.expiresAt-now,120000);
  assert.throws(()=>trust.status({...r,secret:'wrong'}),{status:403});
  const unclaimed=trust.decide({...r,allow:true,remember:true});
  assert.throws(()=>trust.decide({...r,allow:true,remember:true}),{status:409});
  now+=120000;
  assert.equal(trust.status(r).status,'expired');
  assert.deepEqual(revoked,[unclaimed.deviceId]);
  const a=grant(trust),b=grant(trust),temporary=grant(trust,false);
  now+=1800000;
  assert.equal(trust.lookup(temporary.token),null);
  const preferences=path.join(dir,'preferences.json');
  const backup=JSON.stringify({layout:1,language:'en',voice:'test'});
  fs.writeFileSync(preferences,backup);
  const otherProcess=new DeviceTrust({dir});
  assert.ok(otherProcess.lookup(a.token));
  trust.revoke(a.deviceId);
  assert.equal(otherProcess.lookup(a.token),null);
  assert.ok(otherProcess.blocked);
  fs.writeFileSync(preferences,backup);
  const restored=new DeviceTrust({dir});
  assert.equal(restored.lookup(a.token),null);
  assert.ok(restored.lookup(b.token));
  assert.equal(restored.proof(a.deviceId,'isolated-inspection'),'');
  assert.equal(restored.list().devices.length,1);
  assert.ok(restored.data.devices[a.deviceId].generation>restored.data.devices[b.deviceId].generation);
  assert.ok(!fs.readFileSync(trust.file,'utf8').includes(a.token));
});
test('AC15-06 | journal precedes disconnection, durable failure blocks until recovery',t=>{
  const dir=temporaryLedger(t);
  const events=[];
  let fail='';
  const trust=new DeviceTrust({dir,onRevoke:()=>events.push('disconnect'),save(file,data){
    events.push(path.basename(file));
    if(path.basename(file)===fail)throw Error('test: write interrupted');
    atomic(file,data);
  }});
  const a=grant(trust),b=grant(trust);
  events.length=0;
  fail='trusted-v2.json';
  assert.throws(()=>trust.revoke(a.deviceId),{status:503});
  assert.equal(trust.lookup(a.token),null);
  assert.equal(trust.lookup(b.token),null);
  assert.deepEqual(events,['revoking-v2.json','trusted-v2.json','disconnect','disconnect']);
  assert.equal(fs.existsSync(trust.journal),true);
  const fresh=new DeviceTrust({dir});
  assert.equal(fs.existsSync(trust.journal),false);
  assert.equal(fresh.lookup(a.token),null);
  assert.ok(fresh.lookup(b.token));
  const oldDoc={schema:1,rev:0,devices:{}};
  atomic(fresh.file,oldDoc);
  assert.equal(fresh.lookup(b.token),null);
  assert.equal(new DeviceTrust({dir}).blocked,true);
  assert.deepEqual(JSON.parse(fs.readFileSync(fresh.file)),oldDoc);
});
test('AC02-03/05/10 | four platforms, independent long-press and hold durations',t=>{
  const proof=[];
  for(const [platform,threshold] of [['android',1500],['web',1600],['desktop',1600],['harmony',1600]]){
    for(const action of ['v_eject','v_self_destruct']){
      const calls=[];
      const c=new ControlStateMachine({now:()=>12,trigger:(name,hold,done)=>{
        calls.push({name,hold});done(null,{status:'OK'});
      }});
      c.updateTelemetry(demo);
      c.setCapabilities([{actionName:action,holdable:true}]);
      const token=c.issueToken(platform);
      const send=confirmMs=>c.request(action,{token,platform,deviceId:platform,confirmMs,holdMs:2000});
      proof.push({platform,threshold,action,calls,send});
    }
  }
  return Promise.all(proof.map(async row=>{
    for(const ms of [undefined,520,row.threshold-1,'1600',false])assert.equal((await row.send(ms)).status,'REJECTED');
    assert.equal(row.calls.length,0);
    assert.equal((await row.send(row.threshold)).status,'OK');
    assert.equal((await row.send(row.threshold+1)).duplicate,true);
    assert.deepEqual(row.calls,[{name:row.action,hold:0}]);
  })).then(()=>t.diagnostic('8 platform/action pairs, 40 invalid inputs rejected, 8 single taps, 0 hold parameters'));
});
test('AC02-05 | 59/60/61 ms, pending and rejected responses, separate devices',async t=>{
  const counts=[];
  for(const gap of [59,60,61]){
    let now=0;
    const calls=[];
    const c=new ControlStateMachine({now:()=>now,trigger:(name,hold,done)=>calls.push({name,hold,done})});
    c.updateTelemetry(demo);
    c.setCapabilities([{actionName:'v_lights'},{actionName:'v_invoke_ping',holdable:true}]);
    const token=c.issueToken('first'),second=c.issueToken('second');
    const one=c.request('v_lights',{token,deviceId:'first',clientRequestId:'press-A'});
    now=gap;
    assert.equal((await c.request('v_lights',{token:second,deviceId:'second'})).status,'RATE_LIMITED');
    const ping=c.request('v_invoke_ping',{token,deviceId:'first',holdMs:540});
    assert.equal(calls[1].hold,540);
    calls[1].done(null,{status:'OK'});
    assert.equal((await ping).status,'OK');
    const next=c.request('v_lights',{token,deviceId:'first',clientRequestId:'press-B'});
    if(gap===59){
      const pending=await next;
      assert.equal(pending.duplicate,true);
      assert.equal(pending.status,'PENDING');
      calls[0].done(null,{status:'TRIGGER_GAME_ACTION_STATUS_FILTERED'});
      const original=await one;
      const duplicate=await c.request('v_lights',{token,deviceId:'first'});
      assert.equal(duplicate.requestId,original.requestId);
      assert.equal(duplicate.clientRequestId,'press-A');
      assert.equal(duplicate.status,'REJECTED');
      assert.equal(duplicate.ok,false);
    }else{
      calls[2].done(null,{status:'OK'});
      calls[0].done(null,{status:'OK'});
      assert.equal((await one).status,'STALE');
      const result=await next;
      assert.equal(result.awaitingReceipt,true);
      assert.equal(result.clientRequestId,'press-B');
    }
    counts.push(calls.filter(x=>x.name==='v_lights').length);
    c.invalidate();
  }
  assert.deepEqual(counts,[1,2,2]);
  t.diagnostic('Single-device switch calls at gaps 59/60/61 ms: 1/2/2. Independent ping sent immediately.');
});
test('AC02-03/05/06 | cancelled dispatch, expired capabilities, late callback and token renewal',async()=>{
  let clock=0,cancelled=0;
  const calls=[];
  const c=new ControlStateMachine({now:()=>clock,dispatchTimeoutMs:65,trigger:(name,hold,done)=>{
    calls.push(done);
    return {cancel(){cancelled++;}};
  }});
  const f=structuredClone(demo);
  const action='v_toggle_landing_system';
  const refresh=()=>{c.updateTelemetry(f);c.setCapabilities([{actionName:action}]);return c.issueToken('input');};
  let token=refresh();
  const send=()=>c.request(action,{token,deviceId:'input'});
  const deferred=send();
  f.actor.state.playerName='other-test-player';
  c.updateTelemetry(f);
  assert.equal((await deferred).status,'STALE');
  assert.equal(cancelled,1);
  calls[0](null,{status:'OK'});
  assert.equal((await send()).status,'STALE');
  token=refresh();
  const abandoned=send();
  c.revoke('input');
  assert.equal((await abandoned).status,'STALE');
  calls[1](null,{status:'OK'});
  assert.equal(cancelled,2);
  token=refresh();
  assert.equal((await send()).status,'TIMEOUT');
  assert.equal(cancelled,3);
  calls[2](null,{status:'OK'});
  await pause(80);
  assert.equal(c.pending.size,0);
  assert.equal(c.controlPayload('input').lastResult.status,'TIMEOUT');
  clock+=8001;
  c.updateTelemetry(f);
  assert.equal((await send()).status,'STALE');
  clock+=45000;
  c.updateTelemetry(f);
  token=c.issueToken('input');
  assert.equal((await send()).status,'UNAVAILABLE');
  assert.equal(calls.length,3);
});
function replay(){
  const tracker=new JumpState();
  const f=structuredClone(demo),q=f.vehicle.state.quantumTravel;
  const trace=[];
  function step(t,state,etaSeconds,remainingDistanceM,destination='A'){
    Object.assign(q,{etaSeconds,remainingDistanceM,state:'QUANTUM_TRAVEL_STATE_'+state,destination:{id:destination}});
    const evt=tracker.step(f,t);
    trace.push(evt?.kind||'-');
    return evt;
  }
  step(0,'ALIGNING');step(100,'COOLDOWN');
  step(300,'TRAVELING',40,1000000);
  step(350,'TRAVELING');
  const interrupted=step(400,'COOLDOWN');
  assert.equal(interrupted.id,step(500,'COOLDOWN').id);
  assert.equal(interrupted.id,step(4399,'IDLE').id);
  step(4400,'IDLE');
  step(4500,'TRAVELING',2,10000);step(4550,'TRAVELING',1,800);step(4560,'TRAVELING',1,800);step(4600,'COOLDOWN');
  step(4700,'TRAVELING',1,500,'A');step(4750,'TRAVELING',0.5,400,'B');step(4800,'IDLE');
  step(4900,'TRAVELING',10,100000);f.actor.state.seatName='Gunner';step(4950,'COOLDOWN');
  step(5100,'TRAVELING',10,100000);step(7100,'COOLDOWN');
  step(7200,'TRAVELING',40,200);step(7300,'COOLDOWN');
  step(7400,'TRAVELING');step(7450,'COOLDOWN');
  return trace;
}
test('AC04-01/02, AC15-05 | same offline timeline twice, one 4s event, no game action',t=>{
  // 17.0.6-Alpha1261231_2 #12：跃迁开始 5 秒内退出 = unknown（不报中断）；最后一个采样 ETA ≤ 15s 或
  // 剩余距离 ≤ max(全程 2%, 50km) = arrived。300→400ms 那段由 interrupted 变 unknown；
  // 4700→4800ms（ETA 0.5s / 400m）与 7200→7300ms（剩余 200m）两段由 unknown 变 arrived。
  const expected=['-','-','-','-','unknown','unknown','unknown','-','-','-','-','arrived',
    '-','-','arrived','-','-','-','-','-','arrived','-','unknown'];
  assert.deepEqual(replay(),expected);
  assert.deepEqual(replay(),expected);
  t.diagnostic('Two identical 23-step traces, 4000ms alert window. '+JSON.stringify(expected));
});
