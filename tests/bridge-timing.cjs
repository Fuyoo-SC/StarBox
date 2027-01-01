'use strict';
// Optional two-minute real-clock exercise. An ephemeral demo server owns its whole temp directory.
// Run through verify-bridge.py --timing. There is no direct connection to a game or a relay.
const {test}=require('node:test');
const assert=require('node:assert/strict');
const {spawn}=require('node:child_process');
const {once}=require('node:events');
const {randomInt}=require('node:crypto');
const {setTimeout:pause}=require('node:timers/promises');
const fs=require('node:fs'),path=require('node:path'),net=require('node:net'),os=require('node:os');

test('AC15-02,03 | real-clock expiry, backoff recovery, eight independent revocations',
  {timeout:165000,skip:process.env.SB_TEST_TIMING!=='1'},async t=>{
  const listener=net.createServer();
  listener.listen(0,'127.0.0.1');
  await once(listener,'listening');
  const port=listener.address().port;
  listener.close();
  await once(listener,'close');
  const parent=path.resolve(os.tmpdir());
  const dir=fs.mkdtempSync(path.join(parent,'starbox-clock-'));
  const code=String(randomInt(100000,1000000)),log=path.join(dir,'actions.jsonl');
  const root=path.join(__dirname,'..','app');
  const env={...process.env,PORT:String(port),SB_BIND:'127.0.0.1',SB_STATE_DIR:dir,
    SB_NO_SQUAD:'1',SB_VOICE_MIGRATE:'0',SB_VOICE_PYTHON:path.join(dir,'no-audio.exe'),
    SB_VOICE_STATE_DIR:path.join(dir,'voice'),SC_ATTRIBUTES:path.join(dir,'no-attributes'),
    SB_UPDATING_MARKER:'',SB_PANEL_UPDATING_MARKER:'',SB_PANEL_ORIGINS:'',
    MFD_PAIRING:code,SB_DEMO_ACTION_LOG:log};
  delete env.SC_PASSPHRASE;
  const node=spawn(process.execPath,[path.join(root,'server.js'),'--demo'],{
    cwd:root,env,stdio:'ignore',windowsHide:true
  });
  try{
    const base='http://127.0.0.1:'+port;
    let admin;
    for(let i=0;i<200&&!admin;i++){
      if(node.exitCode!==null)throw Error('Test service exited');
      try{
        const page=await fetch(base+'/devices',{redirect:'error',signal:AbortSignal.timeout(1000)});
        admin=(await page.text()).match(/'X-StarBox-Admin':'([^']+)'/)?.[1];
      }catch{}
      if(!admin)await pause(35);
    }
    assert.ok(admin);
    const request=async(url,body,expected=200,token='')=>{
      const local=url.startsWith('/manage/')||url.startsWith('/api/local/');
      const headers=local?{'X-StarBox-Admin':admin}:{Origin:'https://starbox.local'};
      if(token)headers.Authorization='Bearer '+token;
      if(body)headers['Content-Type']='application/json';
      const response=await fetch(base+url,{method:body?'POST':'GET',redirect:'error',
        headers,body:body?JSON.stringify(body):undefined,signal:AbortSignal.timeout(5000)});
      assert.equal(response.status,expected,url);
      return response.json();
    };
    // 17.0.7 #28：默认「始终允许」会立即放行配对申请；本测试验证人工审批节奏，先在本机关闭。
    await request('/api/local/devices/auto-approve',{on:false});
    const discovery=await request('/api/status');
    assert.deepEqual(Object.keys(discovery).sort(),['authRequired','autoApprove','build','demo','mfd','protocol','status',
      'updating','version','voiceError','voiceReady','voiceStarting'].sort());
    assert.equal(discovery.autoApprove,false);
    assert.ok(discovery.authRequired && discovery.demo);
    await request('/api/actions',null,401);
    await request('/api/diagnostics',null,401);
    const apply=name=>request('/api/pair/request',{name,platform:'Web',code});
    const approve=entry=>request('/manage/decide',{requestId:entry.requestId,allow:true,remember:true});
    const collect=entry=>request('/api/pair/status',entry);
    const grant=async name=>{
      const entry=await apply(name);
      assert.equal((await collect(entry)).status,'pending');
      await approve(entry);
      const device=await collect(entry);
      assert.equal(device.status,'approved');
      return device;
    };
    const sent=Date.now();
    const waiting=await apply('pending');
    const uncollected=await apply('unclaimed');
    const unclaimedId=(await approve(uncollected)).deviceId;
    assert.equal(waiting.ttlMs,120000);
    assert.ok(waiting.expiresAt>=sent+120000&&waiting.expiresAt<=Date.now()+120000);
    const witness=await grant('witness');
    const durations=[];
    const revokeOne=async()=>{
      const device=await grant('timed-'+durations.length);
      const headers={Authorization:'Bearer '+device.token,Origin:'https://starbox.local'};
      const stream=await fetch(base+'/events',{headers,redirect:'error',signal:AbortSignal.timeout(5000)});
      assert.equal(stream.status,200);
      const received=stream.text().then(text=>({text,at:performance.now()}));
      const start=performance.now();
      await request('/manage/revoke',{deviceId:device.deviceId});
      const closed=await received;
      assert.equal((closed.text.match(/^event: revoked$/gm)||[]).length,1);
      const ms=Math.ceil(closed.at-start);
      durations.push(ms);
      assert.ok(ms<=1000,'Revoke to SSE closure exceeded one second');
      await request('/api/ping',null,401,device.token);
      await request('/api/trigger',{action:'v_eject'},401,device.token);
      assert.equal((await request('/api/ping',null,200,witness.token)).auth,true);
    };
    for(let i=0;i<6;i++)await revokeOne();
    const wrong={name:'bad-code',platform:'Web',code:'000000'};
    for(let i=0;i<8;i++)await request('/api/pair/request',wrong,401);
    const lastWrong=Date.now();
    const retry=()=>request('/api/pair/request',{name:'retry',platform:'Web',code},429);
    await retry();
    const until=target=>pause(Math.max(0,target-Date.now()));
    await until(lastWrong+57000);
    if(Date.now()<lastWrong+59000)await retry();
    await until(lastWrong+60120);
    const recovered=await apply('retry-allowed');
    assert.equal((await collect(recovered)).status,'pending');
    t.diagnostic('Eight wrong-code submissions rejected. Retry returned 429, valid code accepted after '+(Date.now()-lastWrong)+' ms and still required approval.');
    await request('/manage/decide',{requestId:recovered.requestId,allow:false});
    assert.equal((await collect(recovered)).status,'denied');
    await revokeOne();
    await revokeOne();
    await until(waiting.expiresAt-2500);
    assert.equal((await collect(waiting)).status,'pending');
    const pendingObserved=Date.now()-sent;
    await until(uncollected.expiresAt+75);
    assert.equal((await collect(waiting)).status,'expired');
    assert.equal((await collect(uncollected)).status,'expired');
    const expiredObserved=Date.now()-sent;
    await request('/manage/decide',{requestId:waiting.requestId,allow:true,remember:true},409);
    const list=await request('/manage/devices');
    assert.equal(list.devices.some(d=>d.id===unclaimedId),false);
    assert.ok(list.devices.length===1&&list.devices[0].id===witness.deviceId);
    assert.equal((await request('/api/ping',null,200,witness.token)).auth,true);
    assert.equal(fs.existsSync(log),false);
    t.diagnostic('Pair TTL '+waiting.ttlMs+' ms. Pending observed after '+pendingObserved+' ms, expired observed after '+expiredObserved+' ms. Unclaimed approval retired.');
    t.diagnostic('Revoke to SSE end in ms '+JSON.stringify(durations)+', max '+Math.max(...durations)+' ms. Witness valid, zero action calls.');
  }finally{
    if(node.exitCode===null&&!node.signalCode){
      const done=once(node,'exit');
      node.kill();
      await done;
    }
    assert.equal(path.dirname(dir),parent);
    assert.match(path.basename(dir),/^starbox-clock-[\w-]+$/);
    fs.rmSync(dir,{recursive:true,force:true,maxRetries:10,retryDelay:100});
  }
});
