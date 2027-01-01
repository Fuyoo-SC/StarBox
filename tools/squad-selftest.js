#!/usr/bin/env node
'use strict';
// 17.0.6 小队协议自检。仅使用独立临时目录和本机回环。不会载入游戏、个人配置、麦克风或外部服务。
// node tools/squad-selftest.js [--summary] [--radio] [--security] [--lan] [--p2p] [--relay]
const fs=require('node:fs');
const os=require('node:os');
const path=require('node:path');
const http=require('node:http');
const {once}=require('node:events');
const {setTimeout:delay}=require('node:timers/promises');
const assert=require('node:assert/strict');
const P=require('../app/squad-protocol');
const S=require('../app/squad-state');
const C=require('../app/squad-crypto');
const M=require('../app/squad-summary');
const {FrameQueue,applyMicGain,validateFrame}=require('../app/radio-frames');
const {createSquadAPI}=require('../app/squad-api');
const {cleanRoom}=require('../app/squad-room');
const {RelayServer}=require('../app/squad-cloud');
const address='127.0.0.1';
const pcm=Buffer.alloc(320,2).toString('base64');
const frame=(seq,amount,name='fixture')=>({header:{sequence:String(seq)},actor:{state:{playerName:name,
  uecBalance:String(amount),location:{hierarchy:[{displayName:'Stanton'},{displayName:'Area18'}]}}}});
function summary(){
  const meter=new P.IncomeMeter();
  const outputs=[1000,1250,1250,1200].map((v,i)=>meter.sample(frame(i+1,v),true,i));
  assert.deepEqual(outputs,[null,'250',null,null]);
  assert.equal(meter.sample(frame(3,2500)),null);
  meter.reset();
  assert.equal(meter.sample(frame(5,'905719925474099234'),true,10),null);
  assert.equal(meter.sample(frame(6,'905719925474099235'),true,11),'1');
  assert.equal(meter.sample(frame(7,'905719925474099905','other'),true,12),null);
  assert.equal(meter.sample(frame(8,'905719925474099999','other'),false,13),null);
  assert.equal(meter.sample(frame(9,'905719925474099999','other'),true,14),null);
  const collector=new M.SummaryCollector({id:'m_00000001'});
  const raw=frame(1,1000);
  collector.ingest(raw,10);
  const m=collector.build(15);
  assert.deepEqual(m.locationPath,['Stanton','Area18']);
  assert.equal(m.locationAt,10);
  assert.equal(collector.build(4011),null);
  assert(!JSON.stringify(m).includes('uecBalance'));
  // 17.0.7: 载具组件/量子剩余距离随白名单摘要共享，未知字段与危险值不得穿透。
  const rich={actor:{state:{location:{hierarchy:[{displayName:'Stanton'},{displayName:'Hurston'}]}},
    vitals:{intoxicationLevel:2,health:{current:50,max:100}}},
    vehicle:{state:{name:'Aurora',className:'RSI_Aurora_MR',type:'VEHICLE_TYPE_SPACESHIP',health:.8,
      shields:{level:.7,faces:[.7,.8]},power:{powerplants:true,engines:true,weapons:false},
      flight:{state:{isLanded:false,gear:'VEHICLE_COMPONENT_DEPLOYMENT_STATE_RETRACTED'}},
      annunciators:{pwr:'ANNUNCIATOR_STATE_NOMINAL',shld:'ANNUNCIATOR_STATE_MAJOR_FLASHING'},
      doors:{openState:'DOOR_OPEN_STATE_CLOSED',lockState:'DOOR_LOCK_STATE_LOCKED'},
      quantumTravel:{state:'QUANTUM_TRAVEL_STATE_TRAVELING',destination:{displayName:'Lorville'},
        etaSeconds:42,remainingDistanceM:1234567,spoolRatio:1,calibrationRatio:.5,secret:'drop-me'}}}};
  const richShip=M.deriveShip(rich);
  assert.equal(richShip.quantum.remainingDistanceM,1234567);
  assert.equal(richShip.components.flight.gear,'retracted');
  assert.equal(richShip.components.alerts.shld,'major_flashing');
  assert.equal(richShip.components.doors.lock,'locked');
  assert.equal(richShip.components.power.weapons,false);
  assert(!('secret' in richShip.quantum));
  const sanitizedShip=M.sanitizeShip({...richShip,quantum:{...richShip.quantum,remainingDistanceM:-5,secret:1},
    components:{...richShip.components,evil:'x'}});
  assert.equal(sanitizedShip.quantum.remainingDistanceM,null);
  assert(!('secret' in sanitizedShip.quantum));
  assert(!('evil' in sanitizedShip.components));
  assert.equal(M.sanitizeShip({components:{flight:{gear:'<script>'}}}).components.flight.gear,'');
  assert.equal(M.sanitizeVitals({drugLevel:9}).drugLevel,3);
  assert.equal(M.deriveVitals(rich).drug,2/3);
  assert.equal(M.sanitizeVitals(M.deriveVitals(rich)).drugLevel,2);
  assert.equal(M.deriveVitals({actor:{vitals:{intoxicationLevel:3}}}).drug,1);
  const nav={online:true,ship:{mode:'NAV',shield:0,health:1}};
  assert.equal(M.deriveState(nav),'ok');
  assert.equal(M.detectMemberEvents({},nav).length,0);
  assert(M.detectMemberEvents({},{jump:{kind:'interrupted',id:'q'}}).includes('member.quantum_interrupt'));
  for(const kind of ['arrived','unknown']) assert.equal(M.detectMemberEvents({},{jump:{kind,id:'q'}}).length,0);
  for(const mode of ['SCM','NAV','STEALTH']){
    assert.equal(M.deriveState({online:true,ship:{mode,health:.22,shield:.9}}),'critical');
    assert.equal(M.deriveState({online:true,ship:{mode,health:.55,shield:.9}}),'hurt');
  }
  console.log('PASS  摘要、地点、跃迁事件、收入精度与隐私');
}
function protocol(){
  let t=0;
  const epoch=S.genNonce(),hostId=S.genHostId(),code=S.genCode();
  const clock=()=>t,wall=()=>1000000+t;
  const roster=new P.Roster({epoch,hostId,code,clock,wall});
  const joins=Array.from({length:8},()=>({...P.header(epoch),code,memberId:S.genMemberId(),proof:S.randomHex(24)}));
  for(const transport of ['lan','p2p','relay']){
    for(const bad of [{v:1},{} ,{v:2,capabilities:[]}]){
      const r=roster.admit(bad,transport);
      assert.equal(r.error,'upgrade_required');
      assert(!r.member);
    }
  }
  assert.equal(roster.members.size,1);
  for(const j of joins.slice(0,7))assert(roster.admit(j,'lan').ok);
  const old=joins[0],m=roster.members.get(old.memberId);
  for(const lane of ['p2p','relay','lan']){
    const r=roster.admit(old,lane);
    assert(r.ok&&!r.created);
    assert.equal(r.member,m);
    assert.equal(roster.members.size,8);
  }
  assert.equal(roster.admit(joins.at(-1),'p2p').error,'room_full');
  assert.equal(roster.admit({...old,proof:S.randomHex(24)},'lan').error,'duplicate_id');
  t=4000;roster.tick();assert(!m.stale);
  t=4001;roster.tick();assert(m.stale);
  t=12000;roster.tick();assert(m.online);
  t=12001;roster.tick();assert(!m.online);
  t=29999;roster.tick();assert.equal(roster.members.size,8);
  assert(!roster.admit(old,'relay').created);
  t=30000;roster.tick();assert.equal(roster.members.size,2);
  assert(roster.admit(joins.at(-1),'p2p').ok);
  const book=new P.RescueBook({members:roster.members,clock,wall,ttl:1000});
  const request=book.handle(hostId,{action:'request',id:'fixture'});
  assert.equal(request.rescue.location,'');
  const accept={action:'accept',id:'fixture'};
  for(let i=0;i<2;i++)assert.equal(book.handle(old.memberId,accept).rescue.responders.length,1);
  assert.equal(book.handle(joins.at(-1).memberId,accept).rescue.responders.length,2);
  book.leave(old.memberId);
  assert.equal(book.list()[0].responders.length,1);
  t+=1000;assert(book.tick());assert.equal(book.list().length,0);
  assert.equal(book.handle(old.memberId,accept).error,'rescue_ended');
  assert.equal(book.handle(hostId,{action:'request',id:'fixture'}).error,'rescue_ended');
  console.log('PASS  三种准入、八人上限、断线窗口和求援终态');
}
function audio(){
  const raw=Buffer.alloc(320);
  for(let i=0;i<320;i+=2)raw.writeInt16LE(i%4===0?25000:-25000,i);
  const signal=raw.toString('base64');
  for(const [gain,positive,negative] of [[0,0,0],[50,12500,-12500],[100,25000,-25000],[200,32767,-32768]]){
    const scaled=Buffer.from(applyMicGain(signal,gain),'base64');
    assert.equal(scaled.readInt16LE(0),positive);
    assert.equal(scaled.readInt16LE(2),negative);
  }
  const counts=[];
  for(const n of [3,5,7])for(const interval of [70,135,310]){
    let wall=500000,next=interval,after=0,pages=0;
    const q=new FrameQueue(()=>wall);
    const tracks=Array.from({length:n},()=>S.genMemberId());
    const got=tracks.map(()=>new Set());
    const poll=()=>{
      while(true){
        const batch=q.drain(after);
        pages++;
        for(const f of batch.frames){
          const set=got[tracks.indexOf(f.from)];
          assert(!set.has(f.seq));set.add(f.seq);
        }
        after=batch.seq;
        if(!batch.more)break;
      }
    };
    for(let seq=1;seq<=250;seq++){
      for(const from of tracks){
        const frame=validateFrame({v:2,epoch:'E',seq,stream:'U',at:wall,pcm},'E',from,wall);
        assert(frame&&q.accept(frame));
        q.enqueue(frame);
      }
      wall+=20;
      if(seq*20>=next){poll();next+=interval;}
    }
    poll();poll();
    assert.equal(q.dropped,0);
    for(const track of got)assert.equal(track.size,250);
    counts.push({n,interval,pages,delivered:got.map(t=>t.size)});
  }
  console.log('PASS  3/5/7 音源、70/135/310ms 拉取、增益和限幅');
  return counts;
}

async function transport(root,kind){
  const bridges=[];
  const relay=new RelayServer({address,port:0,secret:''});
  const relayAddr=address+':'+(await relay.start()).port;
  try{
    for(let i=0;i<9;i++) {
      const server=http.createServer((req,res)=>api.handle(req,res,{deviceId:'fixture'}));
      server.listen(0,address);await once(server,'listening');
      const port=server.address().port;
      const api=createSquadAPI({httpPort:port,bindAddress:address,lanIPs:[address],udpPort:0,relayAddr,relayKey:'',
        stateDir:path.join(root,kind+'-'+i),radioGet:()=>({available:true,captureOk:true,playbackOk:true}),
        radioSet:async()=>({ok:true}),radioPlay:()=>true});
      const post=async(route,data={})=>{
        const result=await fetch('http://'+address+':'+port+'/api/squad/'+route,{method:'POST',
          headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(12000)});
        return result.json();
      };
      bridges.push({api,post,server});
    }
    const host=bridges[0],invitation=await host.post('create',{alias:'测试房主'});
    assert(invitation.ok);
    const join=b=>b.post('join',{inviteCode:invitation.invite,transport:kind});
    for(const b of bridges.slice(1,7)){
      const result=await join(b);
      assert.equal(result.transport,kind,result.error||kind);
    }
    const last=await Promise.all(bridges.slice(7).map(join));
    assert.equal(last.filter(r=>r.ok).length,1);
    assert.equal(last.filter(r=>r.error==='room_full').length,1);
    const loser=bridges[7+last.findIndex(r=>!r.ok)];
    const member=bridges[1];
    const req=await member.post('rescue',{action:'request'});
    assert(req.ok);
    assert((await host.post('rescue',{action:'accept',id:req.rescue.id})).ok);
    assert.equal(host.api.snapshot().members.length,8);
    assert.equal(loser.api.snapshot(),null);
    assert((await member.post('leave')).ok);
    await delay(160);
    assert.equal(host.api.snapshot().members.length,7);
    assert((await join(loser)).ok);
    assert.equal(host.api.snapshot().rescues.length,0);
    assert.equal(host.api.snapshot().members.length,8);
    assert.equal(relay.stats().forwarded>0,kind==='relay');
    console.log('PASS  '+kind+' · 八人、并发抢位、拒绝、求援和离队释放');
  }finally{
    for(const b of bridges.reverse()){
      await b.api.close();
      b.server.closeAllConnections();b.server.close();
    }
    relay.stop();
  }
}
async function waitFor(what,read,timeout = 5000){
  const until = Date.now()+timeout;
  for(;;){
    const value = read();
    if(value)return value;
    if(Date.now()>until)throw Error('等待超时: '+what);
    await delay(40);
  }
}
// 小队共享标记：两个成员 set→快照可见、覆盖/clear、离队/被踢/重建清理、非法/未授权/无 epoch 拒绝。
async function markers(root,kind){
  const bridges=[];
  const relay=new RelayServer({address,port:0,secret:''});
  const relayAddr=address+':'+(await relay.start()).port;
  let denied=null;
  try{
    for(let i=0;i<4;i++){
      const server=http.createServer((req,res)=>api.handle(req,res,{deviceId:'fixture'}));
      server.listen(0,address);await once(server,'listening');
      const port=server.address().port;
      const api=createSquadAPI({httpPort:port,bindAddress:address,lanIPs:[address],udpPort:0,relayAddr,relayKey:'',
        stateDir:path.join(root,kind+'-marker-'+i),radioGet:()=>({available:true,captureOk:true,playbackOk:true}),
        radioSet:async()=>({ok:true}),radioPlay:()=>true});
      const post=async(route,data={})=>{
        const result=await fetch('http://'+address+':'+port+'/api/squad/'+route,{method:'POST',
          headers:{'Content-Type':'application/json'},body:JSON.stringify(data),signal:AbortSignal.timeout(12000)});
        return result.json();
      };
      bridges.push({api,post,server,port});
    }
    const [host,a,b,idle]=bridges;
    const created=await host.post('create',{alias:'房主甲'});
    assert(created.ok,created.error);
    const epoch=created.room.epoch;
    assert(Array.isArray(created.room.markers)&&created.room.markers.length===0,'新房间 markers 为空');
    for(const [bridge,alias] of [[a,'队员甲'],[b,'队员乙']]){
      const r=await bridge.post('join',{inviteCode:created.invite,transport:kind,alias});
      assert.equal(r.transport,kind,r.error||kind);
    }
    await waitFor(kind+' 成员就位',()=>host.api.snapshot().members.length===3);
    const hostId=host.api.snapshot().selfId,aId=a.api.snapshot().selfId,bId=b.api.snapshot().selfId;
    assert.notEqual(aId,bId);
    const markerA={nodeId:'11111111-1111-4111-8111-111111111111',name:'地点甲',system:'Stanton',x:.25,y:.5};
    const markerB={nodeId:'22222222-2222-4222-8222-222222222222',name:'地点乙',system:'33333333-3333-4333-8333-333333333333',x:.75,y:.25};
    // 房主同样只能操作自己的标记。
    const hostMarker={nodeId:'00000000-0000-4000-8000-000000000000',name:'房主地点',system:'Stanton',x:.5,y:.5};
    assert((await host.post('marker',{action:'set',epoch:created.room.epoch,marker:hostMarker})).ok);
    await waitFor(kind+' 房主标记同步',()=>host.api.snapshot().markers.length===1&&a.api.snapshot().markers.length===1);
    assert.equal(host.api.snapshot().markers[0].memberId,hostId);
    assert.equal(host.api.snapshot().markers[0].name,'房主甲');
    assert((await host.post('marker',{action:'clear',epoch})).ok);
    await waitFor(kind+' 房主清除',()=>host.api.snapshot().markers.length===0&&a.api.snapshot().markers.length===0);
    // 两个成员各自 set，房主与成员快照都可见，name=成员名、title=地点名。
    const first=await a.post('marker',{action:'set',epoch,marker:markerA});
    assert(first.ok,first.error);
    assert.equal(first.marker.memberId,aId);assert.equal(first.marker.name,'队员甲');
    assert.equal(first.marker.title,'地点甲');assert.equal(first.marker.nodeId,markerA.nodeId);
    assert.equal(first.marker.system,'Stanton');assert.equal(first.marker.x,.25);assert.equal(first.marker.y,.5);
    assert((await b.post('marker',{action:'set',epoch,marker:markerB})).ok);
    await waitFor(kind+' 两个成员标记同步',()=>host.api.snapshot().markers.length===2&&a.api.snapshot().markers.length===2&&b.api.snapshot().markers.length===2);
    const snap=host.api.snapshot();
    assert.deepEqual(snap.markers.map(m=>m.memberId).sort(),[aId,bId].sort());
    const ma=snap.markers.find(m=>m.memberId===aId),mb=snap.markers.find(m=>m.memberId===bId);
    assert.equal(ma.name,'队员甲');assert.equal(ma.title,'地点甲');assert.equal(ma.nodeId,markerA.nodeId);
    assert.equal(ma.system,'Stanton');assert.equal(ma.x,.25);assert.equal(ma.y,.5);assert(Number.isSafeInteger(ma.ts)&&ma.ts>0);
    assert.equal(mb.name,'队员乙');assert.equal(mb.title,'地点乙');assert.equal(mb.system,markerB.system);
    // 同一成员再次 set 覆盖本人旧标记，不增加条数；无坐标 marker 的 x/y 固定回传 null。
    const markerA2={nodeId:'44444444-4444-4444-8444-444444444444',name:'地点甲二',system:'Pyro'};
    const updated=await a.post('marker',{action:'set',epoch,marker:markerA2});
    assert(updated.ok);
    assert.equal(host.api.snapshot().markers.length,2);
    const ma2=host.api.snapshot().markers.find(m=>m.memberId===aId);
    assert.equal(ma2.title,'地点甲二');assert.equal(ma2.nodeId,markerA2.nodeId);assert.equal(ma2.x,null);assert.equal(ma2.y,null);
    // 禁止替他人设置：请求体里的 memberId 被忽略，永远只作用于当前认证成员。
    const spoof={nodeId:markerA.nodeId,name:'冒充',system:'Stanton',x:.1,y:.2};
    assert((await a.post('marker',{action:'set',epoch,memberId:bId,marker:{...spoof,memberId:bId}})).ok);
    await waitFor(kind+' 冒充不生效',()=>host.api.snapshot().markers.find(m=>m.memberId===aId)?.title==='冒充');
    const afterSpoof=host.api.snapshot();
    assert.equal(afterSpoof.markers.length,2);
    assert.equal(afterSpoof.markers.find(m=>m.memberId===bId).title,'地点乙');
    assert.equal(afterSpoof.markers.find(m=>m.memberId===bId).nodeId,markerB.nodeId);
    // clear 幂等，只删本人；再次 clear 仍 ok。
    assert((await a.post('marker',{action:'clear',epoch})).ok);
    await waitFor(kind+' clear 同步',()=>host.api.snapshot().markers.length===1&&a.api.snapshot().markers.length===1&&b.api.snapshot().markers.length===1);
    assert.equal(host.api.snapshot().markers[0].memberId,bId);
    // 旧版房主快照没有 markers 字段；新版房主快照的非法/重复条目被净化而不影响房间。
    const legacyInput=JSON.parse(JSON.stringify(host.api.snapshot()));delete legacyInput.markers;
    const legacyRoom=cleanRoom(legacyInput,hostId,hostId);
    assert(legacyRoom&&Array.isArray(legacyRoom.markers)&&legacyRoom.markers.length===0);
    const tampered=JSON.parse(JSON.stringify(host.api.snapshot()));
    tampered.markers.push({memberId:'m_deadbeef',name:'x',title:'x',nodeId:'x',system:'',x:0,y:0,ts:1},
      {memberId:aId,name:'x',title:'<x>',nodeId:'bad id',system:'',x:2,y:0,ts:1},
      {memberId:bId,name:'x',title:'重复',nodeId:'x',system:'',x:null,y:null,ts:1});
    assert.deepEqual(cleanRoom(tampered,hostId,hostId).markers,host.api.snapshot().markers);
    assert((await a.post('marker',{action:'clear',epoch})).ok);
    // 拒绝矩阵：无 epoch / 错 epoch / 无房间 / 未授权 / 非法字段。
    const rejects=[
      [{action:'set',marker:markerA},'stale_room'],
      [{action:'clear'},'stale_room'],
      [{action:'set',epoch:'0'.repeat(24),marker:markerA},'stale_room'],
      [{action:'set',epoch,marker:null},'bad_request'],
      [{action:'set',epoch},'bad_request'],
      [{action:'set',epoch,marker:{...markerA,nodeId:''}},'bad_request'],
      [{action:'set',epoch,marker:{...markerA,nodeId:'<script>'}},'bad_request'],
      [{action:'set',epoch,marker:{...markerA,nodeId:'a'.repeat(65)}},'bad_request'],
      [{action:'set',epoch,marker:{...markerA,name:''}},'bad_request'],
      [{action:'set',epoch,marker:{...markerA,name:'名'.repeat(49)}},'bad_request'],
      [{action:'set',epoch,marker:{...markerA,system:'s'.repeat(65)}},'bad_request'],
      [{action:'set',epoch,marker:{...markerA,x:1.2}},'bad_request'],
      [{action:'set',epoch,marker:{...markerA,y:-.1}},'bad_request'],
      [{action:'set',epoch,marker:{...markerA,x:'0.5'}},'bad_request'],
      [{action:'set',epoch,marker:{...markerA,x:null,y:.5}},'bad_request'],
      [{action:'set',epoch,marker:{...markerA,x:.5,y:null}},'bad_request'],
      [{action:'set',epoch,marker:{...markerA,x:.5,y:undefined}},'bad_request'],
      [{action:'bogus',epoch},'bad_request'],
    ];
    for(const [body,error] of rejects){
      const result=await a.post('marker',body);
      assert.equal(result.ok,false,JSON.stringify(body));
      assert.equal(result.error,error,JSON.stringify(body));
    }
    assert((await idle.post('marker',{action:'set',epoch,marker:markerA})).error==='not_member');
    // 未授权设备（无设备凭据）不能调用认证路由。
    denied=http.createServer((req,res)=>host.api.handle(req,res,{deviceId:''}));
    denied.listen(0,address);await once(denied,'listening');
    const deniedReply=await fetch('http://'+address+':'+denied.address().port+'/api/squad/marker',{method:'POST',
      headers:{'Content-Type':'application/json'},body:JSON.stringify({action:'set',epoch,marker:markerA})});
    assert.equal(deniedReply.status,403);
    assert.equal((await deniedReply.json()).error,'not_authorized');
    // 离队清理：成员甲离队后其标记消失，成员乙保留。
    assert((await b.post('marker',{action:'set',epoch,marker:markerB})).ok);
    assert((await a.post('marker',{action:'set',epoch,marker:markerA})).ok);
    await waitFor(kind+' 离队前标记',()=>host.api.snapshot().markers.length===2);
    assert((await a.post('leave')).ok);
    await waitFor(kind+' 离队清理',()=>host.api.snapshot().members.length===2&&host.api.snapshot().markers.length===1);
    assert.equal(host.api.snapshot().markers[0].memberId,bId);
    assert.equal((await a.post('marker',{action:'set',epoch,marker:markerA})).error,'not_member');
    // 被踢清理。
    assert((await host.post('kick',{memberId:bId})).ok);
    await waitFor(kind+' 踢出清理',()=>host.api.snapshot().members.length===1&&host.api.snapshot().markers.length===0);
    // 房主解散重建：新房间快照清空 markers。
    assert((await host.post('leave')).ok);
    assert.equal(host.api.snapshot(),null);
    const recreated=await host.post('create',{alias:'房主甲'});
    assert(recreated.ok);
    assert(Array.isArray(recreated.room.markers)&&recreated.room.markers.length===0);
    console.log('PASS  '+kind+' · 共享标记 set/覆盖/clear、成员名与地点名、冒充与非法拒绝、离队/踢出/重建清理');
  }finally{
    for(const b of bridges.reverse()){
      await b.api.close();
      b.server.closeAllConnections();b.server.close();
    }
    try{denied?.closeAllConnections();denied?.close();}catch{}
    relay.stop();
  }
}
async function main(){
  Object.assign(process.env,{SB_SQUAD_STUN:'off',SB_SQUAD_CLOUD:'0',SB_SQUAD_RELAY_ADDR:'',SB_SQUAD_RELAY_KEY:'',
    SB_SQUAD_FORCE_RELAY:'0',SB_SQUAD_PUBLIC_ADDR:'',SB_SQUAD_RADIO_LOOPBACK:'1'});
  const args=process.argv.slice(2);
  const enabled=flag=>!args.length||args.includes('--'+flag);
  if(args.some(flag=>!['--summary','--radio','--security','--lan','--p2p','--relay','--markers'].includes(flag))) {
    throw Error('支持 --summary --radio --security --lan --p2p --relay --markers');
  }
  const parent=path.resolve(os.tmpdir());
  const root=fs.mkdtempSync(path.join(parent,'starbox-squad-'));
  try{
    if(enabled('summary'))summary();
    if(enabled('security'))protocol();
    if(enabled('radio'))audio();
    for(const kind of ['lan','p2p','relay']){
      if(enabled(kind))await transport(root,kind);
      if(enabled('markers')||enabled(kind))await markers(root,kind);
    }
  }finally{
    if(path.dirname(root)===parent && path.basename(root).startsWith('starbox-squad-')) {
      fs.rmSync(root,{recursive:true,force:true});
    }
  }
}
if(require.main===module)main().catch(e=>{console.error(e.stack||e.message);process.exitCode=1;});
module.exports={summary,protocol,audio};
