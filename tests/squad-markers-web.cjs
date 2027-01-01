'use strict';
// Web 小队共享标记测试：静态契约 + Chrome/Edge headless 行为测试。
// 仅使用本机回环与临时 HTTP 服务，不访问外网、不修改应用配置。
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const http = require('node:http');
const vm = require('node:vm');
const {spawn} = require('node:child_process');
const assert = require('node:assert/strict');
const root = path.resolve(__dirname, '..');
const read = p => fs.readFileSync(path.join(root, p), 'utf8');

function staticChecks() {
  const atlas = read('app/public/atlas.js');
  const fleet = read('app/public/fleet.js');
  const css = read('app/public/fleet.css');
  for (const [name, src] of [['atlas.js', atlas], ['fleet.js', fleet]]) {
    new vm.Script(src, {filename: name});
    assert(!/\b(alert|confirm|prompt)\s*\(/.test(src), name + ' 不得使用系统弹窗');
  }
  assert(/markSquadMarker/.test(fleet) && /clearSquadMarker/.test(fleet), 'fleet 暴露标记 set/clear 接口');
  assert(/\/api\/squad\//.test(fleet) && /'marker'/.test(fleet), 'fleet 通过 /api/squad/marker 发送');
  assert(/epoch/.test(fleet) && /squadMarkerSet/.test(fleet) && /squadMarkerClear/.test(fleet), 'fleet 向 atlas 提供带 epoch 的 set/clear');
  assert(/cleanMarkers/.test(fleet) && /squadMarkers/.test(fleet), 'fleet 净化并同步 room markers');
  assert(/syncMarkers/.test(atlas) && /队友标记/.test(atlas) && /PEER_PREFIX/.test(atlas), 'atlas 展示队友标记并同步');
  assert(/is-peer/.test(css) && /st-mark-head/.test(css), 'fleet.css 含队友标记样式');
  // 旧文本不应再声称小队标记仅本机显示。
  assert(!/当前版本仅本机显示，不向队友广播/.test(atlas), '详情不再声称小队标记仅本机');
  console.log('PASS  静态契约与语法：fleet.js / atlas.js / fleet.css');
}

const ATLAS_PAGE = `<!doctype html><html><head><meta charset="utf-8">
<style>
  body{margin:0;background:#07111c;color:#e6f2ff;font-family:sans-serif}
  #atlas-host{position:relative;width:1120px;height:720px;display:block}
  #atlas-map{position:relative;width:1120px;height:720px}
  #atlas-map .st-space{position:absolute;left:340px;top:0;width:780px;height:720px;overflow:hidden}
  #st-field{width:780px;height:720px;display:block}
  #atlas-map .st-right{position:absolute;right:0;top:0;width:290px;height:720px;overflow:auto;z-index:5;background:#0a1622}
  #atlas-map .st-side{position:absolute;left:0;top:0;width:330px;height:720px;overflow:auto;z-index:4}
</style></head><body>
<div class="fleet" id="atlas-map"></div>
<pre id="result">RUNNING</pre>
<script src="atlas.js"></script>
<script>
(async()=>{
  const out=document.getElementById('result');
  const log=[];
  const errors=[];
  window.addEventListener('error',e=>errors.push(String(e.message||e.error||e)));
  window.addEventListener('unhandledrejection',e=>errors.push('unhandled: '+String(e.reason&&e.reason.message||e.reason)));
  const assert=(c,m)=>{if(!c)throw Error('断言失败: '+m);log.push('ok '+m);};
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  async function waitUntil(fn,what,timeout=12000){const end=Date.now()+timeout;while(Date.now()<end){try{if(fn())return;}catch{}await sleep(40);}throw Error('等待超时: '+what);}
  try{
    localStorage.clear();
    const raw=await (await fetch('./locations.json')).json();
    const chart=window.SBAtlas.parseChart(raw);
    const stanton=chart.entries.filter(n=>n.parent!==null&&n.chain[0].name==='Stanton'&&Number.isFinite(n.x)&&Number.isFinite(n.y)&&n.x>=0&&n.x<=1&&n.y>=0&&n.y<=1);
    const byName=name=>stanton.find(n=>n.name===name);
    const nodeA=byName('Area18')||stanton.find(n=>n.type==='LandingZone')||stanton[0];
    const nodeB=byName('Lorville')||byName('New Babbage')||stanton.find(n=>n.id!==nodeA.id&&n.type==='LandingZone')||stanton.find(n=>n.id!==nodeA.id);
    const nodeC=stanton.find(n=>n.id!==nodeA.id&&n.id!==nodeB.id&&n.type==='Manmade')||stanton.find(n=>n.id!==nodeA.id&&n.id!==nodeB.id);
    const nodeOld=stanton.find(n=>![nodeA.id,nodeB.id,nodeC.id].includes(n.id))||nodeA;
    const root=chart.systems.find(s=>s.name==='Stanton');
    assert(!!(nodeA&&nodeB&&nodeC&&root),'测试节点已从真实 locations.json 选取');
    const legacyMark={id:'Mlegacy',name:'旧版小队标记',node:nodeOld.id,squad:true,at:1};
    localStorage.setItem('starbox.atlas.v1',JSON.stringify({favorites:[],marks:[legacyMark]}));
    const members=[{id:'h_self0001',name:'本机房主',role:'host',online:true,state:'ok'},{id:'m_peer0001',name:'队友甲',role:'member',online:true,state:'ok'},{id:'m_peer0002',name:'队友乙',role:'member',online:true,state:'ok'}];
    const room={active:true,role:'host',epoch:'e'.repeat(24),roomId:'SQ-TEST',hostId:'h_self0001',members};
    const meState={id:'h_self0001',name:'本机房主'};
    let inSquadFlag=true;
    let peers=[];
    const setCalls=[],clearCalls=[],feedbackLog=[];
    const el=document.getElementById('atlas-map');
    const show=(node,yes=true)=>{if(node)node.hidden=!yes;};
    const label=(node,textValue)=>{if(node&&node.textContent!==textValue)node.textContent=textValue;};
    const atlas=window.SBAtlas.create({
      el,w:(cn,en)=>cn,icon:()=> '<svg viewBox="0 0 24 24"></svg>',show,label,
      feedback:(msg,danger)=>feedbackLog.push({msg,danger}),
      palette:()=>({mint:0x8be0f4,cream:0xffffff}),language:()=>'zh',
      room:()=>room,me:()=>meState,member:id=>members.find(m=>m.id===id),
      hostNow:()=>Date.now(),now:()=>Date.now(),rescues:()=>[],rescue:()=>{},
      shortPlace:()=>'',role:()=>'',stateTitle:()=>'',tone:()=>0xffffff,
      shortId:m=>String(m&&m.id||'').slice(-6),fmtTime:()=>'—',saved:undefined,
      inSquad:()=>inSquadFlag,online:()=>true,telemetry:()=>null,request:async()=>({ok:false}),goMapGame:()=>true,
      squadMarkers:()=>peers,
      squadMarkerSet:payload=>{setCalls.push(payload);return Promise.resolve(true);},
      squadMarkerClear:()=>{clearCalls.push(1);return Promise.resolve(true);}
    });
    const $=sel=>el.querySelector(sel);
    const click=sel=>{const b=$(sel);assert(!!b,'存在元素 '+sel);b.click();};
    atlas.visible(true);
    await waitUntil(()=>$('#st-list')&&$('#st-list').children.length>0,'星图资料加载');
    assert(localStorage.getItem('starbox.atlas.v1').includes('Mlegacy'),'本地旧标记存储保留');

    // 1) 已入队：选中地点 → 标记于小队，发送 set 并保留本机金色标记。
    atlas.select({kind:'node',id:nodeA.id});
    await sleep(80);
    let sqBtn=$('#st-btn-squad');
    assert(!!(sqBtn&&!sqBtn.hidden),'已入队显示标记于小队按钮');
    assert(!sqBtn.disabled,'选中地点后按钮可用');
    assert(sqBtn.querySelector('span').textContent==='标记于小队','按钮初始文案正确');
    sqBtn.click();
    await sleep(60);
    assert(setCalls.length===1,'点击后发送一次 set');
    const sent=setCalls[0];
    assert(sent.nodeId===nodeA.id,'set.nodeId 为所选地点');
    assert(typeof sent.name==='string'&&sent.name.length>0&&sent.name.length<=48,'set.name 为地点标题且<=48');
    assert(sent.system==='Stanton','set.system 为系统名');
    assert(sent.x===nodeA.x&&sent.y===nodeA.y,'set.x/y 为地点坐标');
    assert(!('memberId' in sent)&&!('memberId' in sent),'发送体不包含 memberId');
    let stored=JSON.parse(localStorage.getItem('starbox.atlas.v1'));
    assert(stored.marks.some(m=>m.node===nodeA.id&&m.squad===true),'本机金色小队标记已保存');
    assert(stored.marks.some(m=>m.id==='Mlegacy'),'旧本地标记仍保留');
    sqBtn=$('#st-btn-squad');
    assert(sqBtn.getAttribute('aria-pressed')==='true','按钮显示已标记');
    assert(sqBtn.querySelector('span').textContent==='取消小队标记','按钮文案变为取消');

    // 2) 再次点击：删除本机小队标记并通知房间 clear。
    sqBtn.click();
    await sleep(60);
    assert(clearCalls.length===1,'取消小队标记时通知房间 clear');
    assert(setCalls.length===1,'取消不重复发送 set');
    stored=JSON.parse(localStorage.getItem('starbox.atlas.v1'));
    assert(!stored.marks.some(m=>m.node===nodeA.id),'取消后本机标记已删除');
    assert(stored.marks.some(m=>m.id==='Mlegacy'),'取消不破坏其他本地标记');

    // 3) 删除本机小队标记（标记点菜单 → 详情 → 二次确认删除）也要 clear。
    click('#st-btn-squad');
    await sleep(60);
    assert(setCalls.length===2,'再次标记发送 set');
    const markId=JSON.parse(localStorage.getItem('starbox.atlas.v1')).marks.find(m=>m.node===nodeA.id).id;
    click('#st-btn-marks');
    await sleep(60);
    const localRow=$('.st-mark[data-key="'+markId+'"]');
    assert(!!(localRow&&localRow.classList.contains('is-squad')),'标记点菜单显示本机金色小队标记');
    localRow.click();
    await sleep(60);
    let erase=$('#st-info .st-detail-actions [data-map="erase"]');
    assert(!!erase,'本机小队标记详情有删除按钮');
    erase.click();
    await sleep(40);
    erase=$('#st-info .st-detail-actions [data-map="erase"]');
    assert(!!erase&&erase.textContent==='确认删除','删除需要二次确认');
    erase.click();
    await sleep(60);
    assert(clearCalls.length===2,'删除本机小队标记时通知房间 clear');
    assert(!JSON.parse(localStorage.getItem('starbox.atlas.v1')).marks.some(m=>m.id===markId),'删除后本机标记移除');

    // 4) 队友共享标记：菜单、地图、详情；队友标记不可被本机修改/删除。
    peers=[{memberId:'m_peer0001',name:'队友甲',title:'队友金色地点',nodeId:nodeB.id,system:'Stanton',x:nodeB.x,y:nodeB.y,ts:1000},
           {memberId:'m_peer0002',name:'队友乙',title:'无坐标队友地点',nodeId:nodeC.id,system:root.id,x:null,y:null,ts:2000}];
    atlas.syncMarkers();
    await sleep(80);
    if(!$('#st-right')||$('#st-right').hidden){click('#st-btn-marks');await sleep(60);}
    let peerRows=[...el.querySelectorAll('.st-mark.is-peer')];
    assert(peerRows.length===2,'标记点菜单显示两个队友标记');
    assert(peerRows.some(r=>r.textContent.includes('队友甲')&&r.textContent.includes('队友标记')&&r.textContent.includes('队友金色地点')),'菜单体现队友标记、共享者与地点');
    assert(peerRows.some(r=>r.textContent.includes('队友乙')&&r.textContent.includes('无坐标队友地点')),'无坐标队友标记仍在菜单显示');
    peerRows[0].click();
    await sleep(80);
    let infoText=$('#st-info').textContent;
    assert(infoText.includes('队友标记'),'详情标明队友标记');
    assert(infoText.includes('队友甲'),'详情显示共享者');
    assert(infoText.includes('队友金色地点'),'详情显示地点标题');
    assert(!$('#st-info [data-map="erase"]')&&!$('#st-info [data-map="rename"]'),'队友标记不提供修改/删除');
    assert(peers[1].nodeId===nodeC.id,'无坐标标记节点保存正确');
    const noCoordRow=[...el.querySelectorAll('.st-mark.is-peer')].find(r=>r.textContent.includes('无坐标队友地点'));
    assert(!!noCoordRow,'无坐标标记可点击');
    noCoordRow.click();
    await sleep(80);
    infoText=$('#st-info').textContent;
    assert(infoText.includes('队友标记')&&infoText.includes('无坐标队友地点'),'无坐标队友标记可查看详情');
    assert(errors.length===0,'无坐标队友标记未触发绘制异常');

    // 5) 与本机相同 nodeId：优先本机，不重复显示；删除本机后队友标记恢复。
    const peerAtB=[...el.querySelectorAll('.st-mark.is-peer')].find(r=>r.textContent.includes('队友金色地点'));
    assert(!!peerAtB,'切回队友标记行');
    peerAtB.click();
    await sleep(80);
    const peerSqButton=$('#st-btn-squad');
    assert(!peerSqButton.disabled,'查看队友标记时仍可标记于小队');
    peerSqButton.click();
    await sleep(80);
    assert(setCalls.length===3,'在队友标记地点标记于小队发送 set');
    assert(setCalls[2].nodeId===nodeB.id,'set.nodeId 为队友标记节点');
    assert(JSON.parse(localStorage.getItem('starbox.atlas.v1')).marks.some(m=>m.node===nodeB.id&&m.squad===true),'本机在相同节点创建金色标记');
    let peerAfter=[...el.querySelectorAll('.st-mark.is-peer')];
    assert(peerAfter.length===1,'相同 nodeId 的队友标记不重复显示（本机优先）');
    infoText=$('#st-info').textContent;
    assert(infoText.includes('小队标记')&&infoText.includes('已共享'),'焦点转到本机共享标记详情');
    erase=$('#st-info .st-detail-actions [data-map="erase"]');
    assert(!!erase,'本机共享标记可删除');
    erase.click();await sleep(40);
    erase=$('#st-info .st-detail-actions [data-map="erase"]');erase.click();await sleep(80);
    assert(clearCalls.length===3,'删除新本机共享标记时 clear');
    peerAfter=[...el.querySelectorAll('.st-mark.is-peer')];
    assert(peerAfter.length===2,'删除本机标记后队友标记重新显示');

    // 6) system 可能是根星系 place id；本机资料无该节点时按 x/y 兜底显示并解析到对应星系。
    peers=[{memberId:'m_peer0001',name:'队友甲',title:'未知节点地点',nodeId:'99999999-9999-4999-8999-999999999999',system:root.id,x:.4,y:.6,ts:3000}];
    atlas.syncMarkers();
    await sleep(80);
    const unknownRow=[...el.querySelectorAll('.st-mark.is-peer')].find(r=>r.textContent.includes('未知节点地点'));
    assert(!!unknownRow,'未知节点队友标记进入菜单');
    unknownRow.click();
    await sleep(80);
    const st=atlas.state();
    assert(st.mode==='system'&&st.system==='Stanton','system 根节点 UUID 解析到 Stanton');
    assert($('#st-info').textContent.includes('本机地点资料中没有该节点'),'未知节点详情有说明');

    // 7) 小队外：按钮隐藏，不发送 set。
    inSquadFlag=false;room.active=false;peers=[];
    atlas.syncMarkers();
    await sleep(60);
    atlas.select({kind:'node',id:nodeA.id});
    await sleep(60);
    const hiddenBtn=$('#st-btn-squad');
    assert(hiddenBtn.hidden,'小队外隐藏标记于小队按钮');
    hiddenBtn.click();
    await sleep(40);
    assert(setCalls.length===3,'小队外不发送 set');
    assert(errors.length===0,'页面无未捕获异常');
    out.textContent='RESULT:PASS\\n'+log.join('\\n');
  }catch(e){
    out.textContent='RESULT:FAIL '+String(e&&e.stack||e)+'\\n'+log.join('\\n');
  }
})();
</script></body></html>`;

const FLEET_PAGE = `<!doctype html><html><head><meta charset="utf-8">
<link rel="stylesheet" href="fleet.css">
<style>html,body{margin:0;height:800px;background:#07111c;color:#e6f2ff}</style>
</head><body>
<pre id="result" style="position:fixed;left:0;bottom:0;z-index:99;margin:0">RUNNING</pre>
<script src="fleet.js"></script>
<script src="atlas.js"></script>
<script>
(async()=>{
  const out=document.getElementById('result');
  const log=[];
  const errors=[];
  window.addEventListener('error',e=>errors.push(String(e.message||e.error||e)));
  window.addEventListener('unhandledrejection',e=>errors.push('unhandled: '+String(e.reason&&e.reason.message||e.reason)));
  const assert=(c,m)=>{if(!c)throw Error('断言失败: '+m);log.push('ok '+m);};
  const sleep=ms=>new Promise(r=>setTimeout(r,ms));
  async function waitUntil(fn,what,timeout=12000){const end=Date.now()+timeout;while(Date.now()<end){try{if(fn())return;}catch{}await sleep(40);}throw Error('等待超时: '+what);}
  try{
    localStorage.clear();
    const raw=await (await fetch('./locations.json')).json();
    const chart=window.SBAtlas.parseChart(raw);
    const stanton=chart.entries.filter(n=>n.parent!==null&&n.chain[0].name==='Stanton'&&Number.isFinite(n.x)&&Number.isFinite(n.y)&&n.x>=0&&n.x<=1&&n.y>=0&&n.y<=1);
    const nodeA=stanton.find(n=>n.type==='LandingZone')||stanton[0];
    const nodeB=stanton.find(n=>n.id!==nodeA.id)||nodeA;
    const epoch='e'.repeat(24);
    const posts=[];
    let markerReply={ok:true};
    const stateReply={ok:true,role:null,room:null,connection:'idle',alias:'',relay:'',radio:{}};
    const request=async(path,opts={})=>{
      let body=null;
      try{body=opts.body?JSON.parse(opts.body):null;}catch{}
      if(path==='/api/squad/marker'){posts.push(body);return markerReply;}
      if(path==='/api/squad/state')return JSON.parse(JSON.stringify(stateReply));
      if(path==='/api/game-log')return {available:false};
      return {ok:true};
    };
    const S={bootDone:true,tut:{done:true},token:'tok',connected:true,updating:false,preview:false,snap:null,liveStatus:'offline',
      ringOpen:false,comboDelete:false,scale:1,tx:0,ty:0,cvL:0,cvT:0,DH:600,W:1000,lastSnapAt:0,hits:[],hoverKey:null};
    const layout={top:{x:0,y:0,w:1000,h:48},notif:{x:0,y:400,w:300,h:40}};
    const palette=()=>({bg:0x081018,panel:0x0d1a26,panel2:0x0d1a26,mint:0x8be0f4,cream:0xffffff,line:0x334455,line2:0x445566,dim:0x8899aa,red:0xff6771,yellow:0xffcd88,sky:0x88ccff,lime:0x74fbb5,light:0});
    const env={state:S,layout,palette,language:()=>'zh',w:(cn,en)=>cn,canvas:document.createElement('canvas'),
      desktop:null,goMapGame:()=>true,request,modal:()=>false,overlay:()=>false,urgent:()=>false,blank:()=>true,
      closePanels:()=>{},openLink:()=>{},cancelPresses:()=>{},pageChanged:()=>{}};
    const fleet=window.SBFleet.create(env);
    assert(typeof fleet.markSquadMarker==='function'&&typeof fleet.clearSquadMarker==='function','fleet 返回对象暴露 markSquadMarker / clearSquadMarker');
    fleet.online();
    await sleep(80);
    fleet.go(2);
    fleet.draw();
    await waitUntil(()=>document.querySelector('#st-list')&&document.querySelector('#st-list').children.length>0,'fleet 内星图加载');
    const members=[
      {id:'h_self0001',name:'本机房主',role:'host',online:true,state:'ok'},
      {id:'m_peer0001',name:'队友甲',role:'member',online:true,state:'ok'},
      {id:'m_peer0002',name:'队友乙',role:'member',online:true,state:'ok'}
    ];
    const snapshot={v:2,type:'squad.room',active:true,epoch,roomId:'SQ-TEST',roomName:'测试小队',maxMembers:8,
      hostId:'h_self0001',seq:5,ts:Date.now(),selfId:'h_self0001',connection:'connected',transport:'lan',members,rescues:[],
      markers:[
        {memberId:'h_self0001',name:'本机房主',title:'自己的',nodeId:nodeA.id,system:'Stanton',x:nodeA.x,y:nodeA.y,ts:1},
        {memberId:'m_peer0001',name:'队友甲',title:'队友金色地点',nodeId:nodeB.id,system:'Stanton',x:nodeB.x,y:nodeB.y,ts:2},
        {memberId:'m_peer0002',name:'队友乙',title:'无坐标队友地点',nodeId:nodeB.id,system:'Stanton',x:null,y:null,ts:3},
        {memberId:'m_peer0001',name:'重复',title:'重复成员应丢弃',nodeId:nodeB.id,system:'Stanton',x:0,y:0,ts:4},
        {memberId:'m_bad',name:'陌生人',title:'非成员应丢弃',nodeId:nodeB.id,system:'Stanton',x:0,y:0,ts:5},
        {memberId:'m_peer0002',name:'队友乙',title:'晚到坏节点',nodeId:'bad id',system:'Stanton',x:0,y:0,ts:6}
      ]};
    fleet.receive('squad',snapshot);
    await sleep(120);
    fleet.draw();
    const sm=fleet.squadMarkers();
    assert(sm.length===2,'room markers 净化后仅保留两名队友各一条');
    assert(sm.every(m=>m.memberId!=='h_self0001'),'自己的标记由本机显示，不从共享列表重复给出');
    assert(sm.some(m=>m.memberId==='m_peer0001'&&m.title==='队友金色地点'&&m.nodeId===nodeB.id&&m.x===nodeB.x&&m.y===nodeB.y),'队友甲标记字段保留');
    const noCoord=sm.find(m=>m.memberId==='m_peer0002');
    assert(!!noCoord&&noCoord.title==='无坐标队友地点'&&noCoord.x===null&&noCoord.y===null,'无坐标队友标记 x/y 为 null 且被接受');
    assert(!sm.some(m=>m.title==='重复成员应丢弃'||m.title==='非成员应丢弃'||m.title==='晚到坏节点'),'重复/非成员/坏节点条目被丢弃');
    // 星图标记菜单显示队友标记，可点击查看。
    const marksBtn=document.querySelector('#st-btn-marks');
    assert(!!marksBtn,'星图标记菜单按钮存在');
    marksBtn.click();
    await sleep(120);
    let peerRows=[...document.querySelectorAll('.st-mark.is-peer')];
    assert(peerRows.length===2,'fleet 快照中的队友标记进入星图标记菜单');
    assert(peerRows.some(r=>r.textContent.includes('队友甲')&&r.textContent.includes('队友金色地点')&&r.textContent.includes('队友标记')),'菜单显示队友标记与共享者');
    peerRows[0].click();
    await sleep(120);
    let infoText=document.querySelector('#st-info').textContent;
    assert(infoText.includes('队友标记')&&infoText.includes('队友甲'),'点击队友标记可在详情查看');
    // 发送 set / clear：必须带当前 epoch；失败使用页面提示。
    const payload={nodeId:nodeA.id,name:'测试地点',system:'Stanton',x:nodeA.x,y:nodeA.y};
    const ok=await fleet.markSquadMarker(payload);
    assert(ok===true,'markSquadMarker 成功返回 true');
    assert(posts.length===1,'markSquadMarker 发送一次 POST /api/squad/marker');
    const sent=posts[0];
    assert(sent.action==='set'&&sent.epoch===epoch,'set 请求带当前 epoch 与 action');
    assert(sent.marker&&sent.marker.nodeId===nodeA.id&&sent.marker.name==='测试地点'&&sent.marker.system==='Stanton','set 携带净化后的 marker');
    assert(sent.marker.x===nodeA.x&&sent.marker.y===nodeA.y,'set 携带 x/y');
    assert(!('memberId' in sent)&&!('memberId' in sent.marker),'不发送 memberId');
    const okClear=await fleet.clearSquadMarker();
    assert(okClear===true,'clearSquadMarker 成功返回 true');
    assert(posts.length===2&&posts[1].action==='clear'&&posts[1].epoch===epoch,'clear 请求带当前 epoch 与 action');
    const count=posts.length;
    const bad=await fleet.markSquadMarker({nodeId:'bad id',name:'x',system:'Stanton',x:0,y:0});
    assert(bad===false&&posts.length===count,'非法 marker 不发送到房间');
    const notice=document.querySelector('#fl-notice');
    assert(!!(notice&&!notice.hidden&&notice.textContent.includes('未共享')),'非法 marker 使用已有页面提示');
    markerReply={ok:false,error:'stale_room',message:'小队已更新，请使用当前房主的新邀请码'};
    const failed=await fleet.markSquadMarker(payload);
    assert(failed===false,'房间拒绝时返回 false');
    assert(notice.classList.contains('negative')&&notice.textContent.includes('小队已更新'),'失败用已有页面提示（不弹系统框）');
    markerReply={ok:true};
    // 离队：清空共享标记，星图移除队友标记。
    fleet.receive('squad',{v:2,type:'squad.room',active:false,epoch,roomId:'SQ-TEST',ts:Date.now(),reason:'left',message:'已离开小队'});
    await sleep(150);
    fleet.draw();
    assert(fleet.squadMarkers().length===0,'离队后共享标记清空');
    peerRows=[...document.querySelectorAll('.st-mark.is-peer')];
    assert(peerRows.length===0,'离队后星图移除队友标记');
    assert(errors.length===0,'页面无未捕获异常');
    out.textContent='RESULT:PASS\\n'+log.join('\\n');
  }catch(e){
    out.textContent='RESULT:FAIL '+String(e&&e.stack||e)+'\\n'+log.join('\\n');
  }
})();
</script></body></html>`;

function findBrowser() {
  const names = ['chrome.exe', 'msedge.exe'];
  const dirs = [
    process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA,
    'C:\\Program Files\\Google\\Chrome\\Application', 'C:\\Program Files (x86)\\Google\\Chrome\\Application',
    'C:\\Program Files\\Microsoft\\Edge\\Application', 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application'
  ].filter(Boolean);
  for (const dir of dirs) for (const name of names) {
    const file = path.join(dir, name);
    if (fs.existsSync(file)) return file;
  }
  return '';
}

function runBrowser(browser, args, timeout = 90000) {
  return new Promise(resolve => {
    const child = spawn(browser, args, {windowsHide: true});
    let out = '', err = '';
    const timer = setTimeout(() => { try { child.kill(); } catch {} }, timeout);
    child.stdout.on('data', chunk => { out += chunk.toString('utf8'); });
    child.stderr.on('data', chunk => { err += chunk.toString('utf8'); });
    child.on('error', e => { clearTimeout(timer); resolve({stdout: out, stderr: err + '\n' + e.message}); });
    child.on('close', () => { clearTimeout(timer); resolve({stdout: out, stderr: err}); });
  });
}

async function run() {
  staticChecks();
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://127.0.0.1');
    const p = url.pathname;
    const send = (status, type, body) => {
      res.writeHead(status, {'Content-Type': type, 'Cache-Control': 'no-store'});
      res.end(body);
    };
    if (p === '/atlas-test.html') return send(200, 'text/html; charset=utf-8', ATLAS_PAGE);
    if (p === '/fleet-test.html') return send(200, 'text/html; charset=utf-8', FLEET_PAGE);
    const files = {
      '/atlas.js': ['application/javascript; charset=utf-8', 'app/public/atlas.js'],
      '/fleet.js': ['application/javascript; charset=utf-8', 'app/public/fleet.js'],
      '/fleet.css': ['text/css; charset=utf-8', 'app/public/fleet.css'],
      '/locations.json': ['application/json; charset=utf-8', 'app/public/locations.json']
    };
    const entry = files[p];
    if (!entry) return send(404, 'text/plain; charset=utf-8', 'not found');
    return send(200, entry[0], fs.readFileSync(path.join(root, entry[1])));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + server.address().port;
  const browser = findBrowser();
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'starbox-marker-web-'));
  let failed = false, ran = 0;
  try {
    if (!browser) {
      console.log('SKIP  未找到 Chrome/Edge，跳过 headless 行为测试（静态检查已通过）');
      return;
    }
    for (const page of ['atlas-test.html', 'fleet-test.html']) {
      const result = await runBrowser(browser, ['--headless=new', '--disable-gpu', '--no-sandbox', '--hide-scrollbars',
        '--window-size=1280,900', '--user-data-dir=' + path.join(temp, page), '--virtual-time-budget=25000',
        '--dump-dom', base + '/' + page]);
      ran++;
      const dom = (result.stdout || '') + '\n' + (result.stderr || '');
      const match = /<pre id="result"[^>]*>([\s\S]*?)<\/pre>/.exec(dom);
      if (!match) {
        failed = true;
        console.error('FAIL  ' + page + ' 未产生结果：' + dom.slice(0, 1600));
        continue;
      }
      const text = match[1].replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&').replace(/&quot;/g, '"');
      if (!text.startsWith('RESULT:PASS')) {
        failed = true;
        console.error('FAIL  ' + page + '\n' + text.slice(0, 4000));
      } else {
        const count = text.split('\n').filter(line => line.startsWith('ok ')).length;
        console.log('PASS  ' + page + ' headless（' + count + ' 项断言）');
      }
    }
    if (ran !== 2) failed = true;
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    if (path.dirname(temp) === path.resolve(os.tmpdir()) && path.basename(temp).startsWith('starbox-marker-web-')) {
      try { fs.rmSync(temp, {recursive: true, force: true}); } catch {}
    }
  }
  if (failed) process.exitCode = 1;
}
run().catch(e => { console.error(e.stack || e); process.exitCode = 1; });
