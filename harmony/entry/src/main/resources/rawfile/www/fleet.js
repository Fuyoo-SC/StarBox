/* StarBox • panel navigation, squad telemetry and desktop radio. No game action is
   accepted from a room, a peer, a map gesture, a timer or a reconnection. */
(() => {
'use strict';
const SLIDE_MS=260, SLIDE_EASE='cubic-bezier(.22,.8,.24,1)';
// Shared CN/EN place-name rotation: 4s per language, ~250ms fade. Both the squad
// page (this file) and the star map (atlas.js) read the same clock so a place
// never flips independently in two panels.
(function(){
  if(window.SBBilingual)return;
  const HOLD=4000,FADE=250,CYCLE=HOLD*2;
  function phase(now){
    const t=(((now??Date.now())%CYCLE)+CYCLE)%CYCLE;
    const useEn=t>=HOLD,current=useEn?'en':'zh',previous=useEn?'zh':'en';
    const progress=Math.min(1,(t%HOLD)/FADE);
    return {current,previous,progress,transitioning:progress<1,alpha:{zh:useEn?1-progress:progress,en:useEn?progress:1-progress}};
  }
  function apply(el,p){
    if(!el||el.dataset.biCn==null)return;
    let lang=p.current,op=1;
    if(p.transitioning){
      if(p.progress<.5){lang=p.previous;op=1-p.progress*2;}
      else{lang=p.current;op=(p.progress-.5)*2;}
    }
    const value=lang==='en'?el.dataset.biEn:el.dataset.biCn;
    if(el.textContent!==value)el.textContent=value;
    el.style.opacity=p.transitioning?String(Math.max(0,Math.min(1,op))):'';
  }
  function tick(root){
    const p=phase();
    const scope=root||document;
    if(scope&&scope.querySelectorAll)for(const el of scope.querySelectorAll('.bi-text'))apply(el,p);
    return p;
  }
  window.SBBilingual={
    hold:HOLD,fade:FADE,cycle:CYCLE,phase,tick,
    set(el,cn,en){
      if(!el)return;
      cn=String(cn??'');en=String(en??'');
      if(!en||en===cn){
        delete el.dataset.biCn;delete el.dataset.biEn;el.classList.remove('bi-text');el.style.opacity='';
        if(el.textContent!==cn)el.textContent=cn;
        return;
      }
      el.dataset.biCn=cn;el.dataset.biEn=en;el.classList.add('bi-text');
      apply(el,phase());
    }
  };
  setInterval(()=>{try{tick(document);}catch{}},50);
})();
const normPlace=s=>String(s??'').normalize('NFKC').toLocaleLowerCase().replace(/[\s_'’"()（）\-·.,:：/\\]/g,'');
let placeIndex=null,placeLoad=null;
function ensurePlaceIndex(){
  if(placeIndex)return Promise.resolve(placeIndex);
  if(!placeLoad){
    placeLoad=fetch('./locations.json',{cache:'force-cache',credentials:'omit'}).then(r=>r.ok?r.json():null).then(data=>{
      const idx=new Map();
      for(const n of data?.nodes||[]){
        const zh=String(n.zh||'').trim(),en=String(n.en||n.name||'').trim();
        if(!zh&&!en)continue;
        const pair={zh:zh||en,en:en||zh};
        for(const key of [n.zh,n.en,n.name,...(Array.isArray(n.aliases)?n.aliases:[])]){
          const k=normPlace(key);if(k&&!idx.has(k))idx.set(k,pair);
        }
      }
      placeIndex=idx;return idx;
    }).catch(()=>{placeIndex=new Map();return placeIndex;});
  }
  return placeLoad;
}
function splitMixedPlace(s){
  if(!placeIndex)return null;
  const parts=String(s).match(/[\u3400-\u9fff]+|[A-Za-z][A-Za-z0-9'’.\- ]*/g)||[];
  const zh=parts.filter(p=>/[\u3400-\u9fff]/.test(p)).join(' ').trim();
  const en=parts.filter(p=>/[A-Za-z]/.test(p)).join(' ').trim();
  if(!zh||!en)return null;
  const a=placeIndex.get(normPlace(zh)),b=placeIndex.get(normPlace(en)),base=a||b;
  return base?{zh:a?a.zh:base.zh,en:b?b.en:base.en}:null;
}
function placePair(value){
  if(!value||!placeIndex)return null;
  const segs=Array.isArray(value)?value.map(String):String(value).split(/\s*(?:›|>|→|\||\/)\s*/);
  const zh=[],en=[];let diff=false;
  for(const raw of segs){
    const s=String(raw||'').trim();if(!s)continue;
    const pair=placeIndex.get(normPlace(s))||splitMixedPlace(s);
    if(!pair){zh.push(s);en.push(s);continue;}
    zh.push(pair.zh);en.push(pair.en);if(pair.zh!==pair.en)diff=true;
  }
  if(!zh.length)return null;
  return diff?{zh:zh.join('  ›  '),en:en.join('  ›  ')}:{zh:zh.join('  ›  '),en:zh.join('  ›  ')};
}
function fullPlacePair(m){
  return placePair(m?.locationPath?.length?m.locationPath:m?.location);
}
function shortPlacePair(m){
  const raw=m?.locationPath?.length?m.locationPath.at(-1):m?.location;
  return placePair(raw);
}
let runtime=null;
const number=(v,d=0)=>typeof v==='number'&&Number.isFinite(v)?v:d;
const pct=v=>number(v,null)===null?'—':Math.round(100*Math.max(0,Math.min(1,v)))+'%';
const rgb=n=>[(n>>>16)&255,(n>>>8)&255,n&255].join(' ');
const color=n=>'rgb('+rgb(n)+')';
const safe=v=>String(v??'').replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,160);
const shortId=m=>String(m?.id||'').slice(-6);
const icons={
  arrow:'M9 5l7 7-7 7',plus:'M4 12h16M12 4v16',minus:'M4 12h16',
  exit:'M9 4H4v16h5M8 12h13m-5-5 5 5-5 5',
  group:'M16 20v-2a6 6 0 0 0-6-6H8a6 6 0 0 0-6 6v2 M12.5 6.5a3.5 3.5 0 1 1-7 0 3.5 3.5 0 0 1 7 0 M16 4a3.5 3.5 0 0 1 0 6.8 M17 13a6 6 0 0 1 5 6v1',
  mic:'M9 5a3 3 0 1 1 6 0v6a3 3 0 1 1-6 0z M5 10v1a7 7 0 0 0 14 0v-1M12 18v4M9 22h6',
  volume:'M3 9h4l5-5v16l-5-5H3z M16 9a5 5 0 0 1 0 6M19 6a9 9 0 0 1 0 12',
  radio:'M12 11v10M8 21h8M10 9a2 2 0 1 1 4 0 2 2 0 1 1-4 0M7 5a6 6 0 0 0 0 8M17 5a6 6 0 0 1 0 8M4 2a10 10 0 0 0 0 14M20 2a10 10 0 0 1 0 14',
  person:'M12 12a4 4 0 1 0 0-8 4 4 0 1 0 0 8M4 21a8 7 0 0 1 16 0z',
  ship:'M12 2 2 20l10-4 10 4z M12 9v7',
  locate:'M4 12a8 8 0 1 1 16 0 8 8 0 1 1-16 0M12 1v5M12 18v5M1 12h5M18 12h5M10 12a2 2 0 1 1 4 0 2 2 0 0 1-4 0',
  cross:'M6 6l12 12M18 6 6 18',
  rescue:'M9 3h6v6h6v6h-6v6H9v-6H3V9h6z',
  copy:'M9 8h11v13H9zM15 5V3H4v13h2',
  key:'M2 5h20v14H2zM6 9h1M11 9h1M16 9h1M6 12h1M11 12h1M16 12h1M8 15h8',
  reload:'M20 9a8 8 0 1 0 0 7M20 3v6h-6',
  link:'M10 15l4-6M7 14H6a4 4 0 1 1 0-8h5M17 10h1a4 4 0 1 1 0 8h-5',
  settings:'M4 6h16M4 12h16M4 18h16M8 3v6M16 9v6M10 15v6',
  flag:'M6 21V3l14 4-14 4',
  star:'M12 2l3.1 6 6.7 1-4.9 4.8L18 21l-6-3.2L6 21l1.1-7.2L2.2 9l6.7-1z',
  search:'M4 10a6 6 0 1 1 12 0 6 6 0 1 1-12 0M15 15l6 6',
  map:'M3 6l6-3 6 3 6-3v15l-6 3-6-3-6 3zM9 3v15M15 6v15',
  check:'M4 12l5 5L20 6',
  edit:'M3 17 17 3l4 4L7 21H3z M14 6l4 4',
  list:'M4 6h16M4 12h16M4 18h16',
  route:'M5 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4M19 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4M7 17h5a4 4 0 0 0 4-4V9',
  globe:'M12 2a10 10 0 1 0 0 20 10 10 0 0 0 0-20M2 12h20M12 2c3 3 3 17 0 20M12 2c-3 3-3 17 0 20',
  orbit:'M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18M3 12h18M12 3c4 3 4 15 0 18M12 3c-4 3-4 15 0 18'
};
const icon=(id,size=18)=>`<svg class="fl-icon i-${id}" aria-hidden="true" width="${size}" height="${size}" viewBox="0 0 24 24"><path d="${icons[id]||''}"/></svg>`;
const label=(el,text)=>{if(el.textContent!==text)el.textContent=text;};
// DOM CN/EN fields use the shared clock; non-place text keeps the UI language.
const biSet=(el,pair,fallback)=>{if(!el)return;if(pair&&window.SBBilingual)window.SBBilingual.set(el,pair.zh,pair.en);else label(el,fallback??pair?.zh??'');};
const show=(el,yes=true)=>{if(el.hidden===!!yes)el.hidden=!yes;};
const dataButton=(el,value)=>{if(el.getAttribute('aria-pressed')!==String(!!value))el.setAttribute('aria-pressed',String(!!value));};
const editable=t=>t?.closest?.('input,select,textarea,[contenteditable],[role=textbox]');
const activeInput=(t=document.activeElement)=>!!editable(t);
const busyPointer=t=>t?.closest?.('a,button,label,input,summary,textarea,select,[role=button],[data-interactive]');
const validKey=k=>typeof k==='string'&&/^(?:CapsLock|Space|Key[A-Z]|Digit[0-9]|Numpad(?:[0-9]|Add|Subtract|Multiply|Divide|Decimal)|F(?:[1-4]|[6-9]|10|1[3-9]|2[0-4])|Backquote|Bracket(?:Left|Right)|Backslash|Semicolon|Quote|Comma|Period|Slash|Minus|Equal|Insert|Home|End|PageUp|PageDown|ScrollLock|Pause|Control(?:Left|Right)|Alt(?:Left|Right)|Shift(?:Left|Right))$/.test(k);
const defaults=()=>({mode:'off',strategy:'auto',endpoint:'none',micOn:true,speakerOn:true,
  micVolume:100,speakerVolume:100,pttKey:'CapsLock',mix:{},lease:0});
const empty=()=>({room:null,role:null,selfId:'',invite:'',code:'',connection:'idle',alias:'',relay:'',
  shareIncome:true,squadVoiceAlerts:true,radio:defaults()});
const MARK_LIMIT=8;
const markText=(v,max)=>String(v??'').replace(/[\x00-\x1f\u202a-\u202e\u2066-\u2069]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
const markNodeId=v=>typeof v==='string'&&/^[A-Za-z0-9_.:-]{1,64}$/.test(v);
const markUnit=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0&&v<=1?v:null;
// Shared crew markers are untrusted room data: one per member, bounded, strictly typed.
function cleanMarkers(raw,members){
  if(!Array.isArray(raw))return [];
  const byId=new Map((members||[]).map(m=>[m.id,m]));
  const out=new Map();
  for(const item of raw.slice(0,MARK_LIMIT)){
    if(!item||typeof item!=='object'||Array.isArray(item))continue;
    const id=item.memberId;
    if(typeof id!=='string'||!byId.has(id)||out.has(id))continue;
    if(!markNodeId(item.nodeId))continue;
    const title=markText(item.title,48);
    if(!title)continue;
    if(item.system!=null&&typeof item.system!=='string')continue;
    const system=markText(item.system??'',64);
    let x=null,y=null;
    if(item.x!=null||item.y!=null){
      if(markUnit(item.x)===null||markUnit(item.y)===null)continue;
      x=item.x;y=item.y;
    }
    const owner=byId.get(id);
    const ts=Number.isSafeInteger(item.ts)&&item.ts>0?item.ts:0;
    out.set(id,{memberId:id,name:markText(item.name,24)||markText(owner?.name,24)||shortId(owner||{id}),
      title,nodeId:item.nodeId,system,x,y,ts});
  }
  return [...out.values()].sort((a,b)=>a.ts-b.ts||a.memberId.localeCompare(b.memberId));
}
const markerSignature=list=>Array.isArray(list)?list.map(m=>[m.memberId,m.nodeId,m.title,m.name,m.system,m.x,m.y,m.ts].join('~')).join('|'):'';
const frequency=(v,d,u)=>number(v,null)===null?'—':Number(v.toFixed(d)).toLocaleString('en-US')+u;
const jumpActive=m=>/(?:TRAVELING|^TRAVEL)$/.test(String(m?.ship?.quantum?.state||'').toUpperCase());
function create(env) {
  const {state:S,layout:L,canvas,palette,language,w,request,desktop,goMapGame}=env;
  const shell=document.createElement('div');
  shell.id='fleet';shell.className='fleet';
  document.body.appendChild(shell);
  const $=id=>shell.querySelector('#fl-'+id);
  const all=selector=>shell.querySelectorAll(selector);
  let current=0,previous=0,lastDirection=0,tab='join',data=empty(),busy=false,armed='',confirmTimer=0;
  let languageKey='',paletteKey='',geometryKey='',navMargin=0,shown=false;
  let starBox=null,starGlowTimer=0,lastStarStep=0,wheelLock=0;
  let slide=null;
  // R9: player-position inference hints for the star map (telemetry()/me() are read by atlas.js).
  let qtMemo={active:false,start:null,dest:'',maxEta:null,maxRemaining:null,lastState:'',endedAt:0,last:null};
  let lastSolidLocation=null;
  let linked=false,session=0,operation=0,retired=new Set(),loaded=false,loadTask=null,roomReadOnly=false;
  let roster=new Map(),expanded=new Set(),memberFx=new Map(),seen=new Map(),feedbackTimer=0,selectedDot=null;
  let announceId='',lastDisplay=0,offset=0,modeHint='',deferred=false;
  let atlas=null,held=null,binding=null,radioSeq=0,radioQueue=Promise.resolve(),radioEditing=0,radioPending=0,deviceOptions=null;
  let roomTime=0,roomLocalTime=0,roomArrival=0;
  const endedRescues=new Set();
  let requestPending=new Set(),rescues=new Map(),selectedHelp='',dismissed=new Set();
  const now=()=>Date.now()+offset;
  const hostNow=()=>roomTime?roomTime+(Date.now()-roomLocalTime):now();
  const member=id=>data.room?.members?.find(m=>m.id===id);
  const self=()=>member(data.selfId);
  const inSquad=()=>data.room?.active===true;
  const writable=()=>linked&&S.token&&S.connected&&!S.updating&&!roomReadOnly;
  const talkAllowed=()=>writable()&&uiReady()&&inSquad()&&data.radio.epoch===data.room.epoch&&data.radio.active&&Number.isInteger(data.radio.lease)&&['connected','fallback'].includes(data.connection)&&
    !document.hidden&&document.hasFocus()&&!env.modal()&&!env.overlay()&&!binding&&!S.preview&&data.radio.endpoint==='desktop'&&data.radio.available&&
    !data.radio.suspended&&data.radio.mode==='ptt'&&data.radio.micOn&&data.radio.micVolume>0&&data.radio.captureOk!==false;
  const uiReady=()=>S.bootDone&&(S.tut?.done||S.tut?.failed)&&!S.tut?.active;
  const canSwitch=()=>uiReady()&&!env.modal()&&!env.overlay()&&!binding&&!S.ringOpen&&!S.comboDelete;
  function feedback(text,danger=false,delay=3800) {
    if(!text)return;
    const msg=$('notice');label(msg,safe(text));msg.classList.toggle('negative',danger);show(msg);
    clearTimeout(feedbackTimer);feedbackTimer=setTimeout(()=>show(msg,false),delay);
  }
  function disarm() {
    if(!armed)return;
    armed='';clearTimeout(confirmTimer);
    for (const el of all('.armed'))el.classList.remove('armed');
    clearTimeout(feedbackTimer);show($('notice'),false);
  }
  function confirmTwice(id,target,description,work) {
    if(armed===id){disarm();work();return;}
    armed=id; clearTimeout(confirmTimer);
    for (const b of all('.armed'))b.classList.remove('armed');
    target.classList.add('armed');feedback(description,true,3700);
    confirmTimer=setTimeout(()=>{armed='';target.classList.remove('armed');},3900);
  }
  function fmtTime(ms) {
    if(!Number.isFinite(ms)||ms<0)return '—';
    if(ms<1500)return w('刚刚','now');
    if(ms<60000)return Math.floor(ms/1000)+w(' 秒前','s ago');
    if(ms<3600000)return Math.floor(ms/60000)+w(' 分钟前','m ago');
    return new Date(Date.now()-ms).toLocaleString();
  }
  function stateTitle(m) {
    if(!m.online)return w('离线','Offline');
    if(m.telemetryFresh===false)return w('遥测暂停','Stale');
    if(m.dead)return w('阵亡','Dead');
    if(m.downed)return w('倒地','Downed');
    const fx=memberFx.get(m.id);
    if(fx?.jumpUntil>Date.now())return w('跃迁中断','Interrupted');
    if(jumpActive(m))return w('跃迁','Quantum');
    if(m.state==='critical')return w('危险','Critical');
    if(m.state==='hurt')return w('受损','Hurt');
    if(m.transmitting)return w('发射中','Speaking');
    return w('在线','Online');
  }
  function tone(m,p=palette()) {
    const fx=memberFx.get(m.id),t=Date.now();
    if(!m?.online||m.telemetryFresh===false)return p.dim;
    if(m.dead||m.downed||m.state==='critical')return p.red;
    if(fx?.jumpUntil>t||fx?.damage>t||m.state==='hurt')return p.yellow||p.hot;
    if(fx?.healing>t||m.transmitting)return p.lime||p.mint;
    return p.cream;
  }
  const place=m=>m?.locationPath?.filter(Boolean).join('  ›  ')||m?.location||w('位置未知','Unknown location');
  const shortPlace=m=>m?.locationPath?.at(-1)||m?.location||w('位置未知','Unknown location');
  // R9: live telemetry + player-location hints for the star map. Only a live local snapshot is
  // authoritative; nothing here is invented from the static catalog.
  function snapLocation(s) {
    if(!s)return null;
    const names=(Array.isArray(s.locHierarchy)?s.locHierarchy:[])
      .map(o=>typeof o==='string'?o:(o&&(o.name||o.displayName||o.id))||'').filter(Boolean);
    const path=Array.isArray(s.locPath)&&s.locPath.length?s.locPath.slice():(names.length?names.slice():(s.locName?[s.locName]:[]));
    const locName=String(s.locName||path[path.length-1]||'').trim();
    if(!locName&&!path.length)return null;
    return {location:locName||path[path.length-1]||'',locName,locationPath:path,locPath:path.slice(),
      locHierarchy:names.length?names.slice():path.slice(),locId:String(s.locId||''),locationId:String(s.locId||''),
      jurisdiction:String(s.jurisdiction||'')};
  }
  function snapQuantum(s) {
    const state=String(s&&s.qState||'');
    const eta=Number.isFinite(Number(s&&s.eta))&&s.hasEta&&s.eta>=0?Number(s.eta):null;
    const rem=Number.isFinite(Number(s&&s.qRemaining))&&s.qRemaining>=0?Number(s.qRemaining):null;
    return {state,dest:String(s&&s.qDest||''),etaSeconds:eta,remainingDistanceM:rem,
      hasQuantum:!!(s&&s.hasQuantum),hasQuantumFuel:!!(s&&s.hasQuantumFuel),
      quantumFuel:Number.isFinite(Number(s&&s.quantumFuel))?Number(s.quantumFuel):null};
  }
  function qtSample(s) {
    if(!s||S.preview||S.liveStatus!=='live')return;
    const q=snapQuantum(s),loc=snapLocation(s),traveling=/TRAVELING|JUMPING|^TRAVEL$/i.test(q.state),nowMs=Date.now();
    if(!traveling){
      if(loc)lastSolidLocation={...loc,at:nowMs};
      if(qtMemo.active){
        const arrived=(q.remainingDistanceM!==null&&q.remainingDistanceM<=1000)||(q.etaSeconds!==null&&q.etaSeconds<=2.5);
        qtMemo.last={start:qtMemo.start,dest:qtMemo.dest,state:q.state||qtMemo.lastState,etaSeconds:q.etaSeconds,
          remainingDistanceM:q.remainingDistanceM,totalEtaS:qtMemo.maxEta,totalDistanceM:qtMemo.maxRemaining,
          endedAt:nowMs,interrupted:!arrived};
        qtMemo.active=false;qtMemo.endedAt=nowMs;
      }
    }else if(!qtMemo.active){
      qtMemo={active:true,start:lastSolidLocation||loc,dest:q.dest,maxEta:q.etaSeconds,maxRemaining:q.remainingDistanceM,
        lastState:q.state,endedAt:0,last:null};
    }else{
      if(q.etaSeconds!==null)qtMemo.maxEta=qtMemo.maxEta===null?q.etaSeconds:Math.max(qtMemo.maxEta,q.etaSeconds);
      if(q.remainingDistanceM!==null)qtMemo.maxRemaining=qtMemo.maxRemaining===null?q.remainingDistanceM:Math.max(qtMemo.maxRemaining,q.remainingDistanceM);
      if(!qtMemo.dest&&q.dest)qtMemo.dest=q.dest;
      if(q.state)qtMemo.lastState=q.state;
    }
  }
  function telemetry() {
    const s=S.snap;
    if(!s||S.preview||S.liveStatus!=='live')return null;
    qtSample(s);
    const q=snapQuantum(s),state=q.state,traveling=/TRAVELING|JUMPING|^TRAVEL$/i.test(state);
    const loc=snapLocation(s)||{};
    let progress=null;
    if(traveling&&qtMemo.active){
      if(qtMemo.maxRemaining>0&&q.remainingDistanceM!==null)progress=Math.min(1,Math.max(0,1-q.remainingDistanceM/qtMemo.maxRemaining));
      else if(qtMemo.maxEta>0&&q.etaSeconds!==null)progress=Math.min(1,Math.max(0,1-q.etaSeconds/qtMemo.maxEta));
    }
    const recent=qtMemo.last&&Date.now()-qtMemo.endedAt<60000?qtMemo.last:null;
    return {live:true,hasQuantum:q.hasQuantum,active:jumpActive({ship:{quantum:{state}}}),
      state,qState:state,dest:q.dest,qDest:q.dest,
      // R10: location snapshot travels with the sampled telemetry so the star map reads
      // exact location telemetry from the same 5-second sample (system-only names included).
      location:loc.location||'',locName:loc.locName||'',locationPath:Array.isArray(loc.locationPath)?loc.locationPath.slice():[],
      locPath:Array.isArray(loc.locPath)?loc.locPath.slice():[],locHierarchy:Array.isArray(loc.locHierarchy)?loc.locHierarchy.slice():[],
      locId:loc.locId||'',locationId:loc.locationId||'',jurisdiction:loc.jurisdiction||'',
      map:(s&&s.starboxMap)||null,
      etaSeconds:q.etaSeconds,eta:q.etaSeconds,hasEta:!!s.hasEta,
      remainingDistanceM:q.remainingDistanceM,qRemaining:q.remainingDistanceM,
      // R8: atlas fuel check (0..1 fraction; no range/consumption field exists in telemetry).
      quantumFuel:q.quantumFuel,hasQuantumFuel:q.hasQuantumFuel,
      // R9: QT start/total/progress hints (atlas may ignore; all optional).
      traveling,startLocation:traveling&&qtMemo.active?qtMemo.start:null,
      totalEtaS:qtMemo.maxEta,totalDistanceM:qtMemo.maxRemaining,progress,
      lastTravel:recent,interrupted:!!(recent&&recent.interrupted)};
  }
  /** R9: the local player record handed to the atlas (full location hierarchy + live QT mirror). */
  function selfForAtlas() {
    const roomSelf=self()||null;
    const s=S.snap;
    let local=null;
    if(!S.preview&&S.liveStatus==='live'&&s){
      const loc=snapLocation(s);const q=snapQuantum(s);
      if(loc){
        // 17.0.6-Alpha1261230_8（T13）：星桥在主快照 frame.starboxRoute 里下发本机的真实出发点/目的地
        // 与前两次跃迁历史（与成员摘要同构）；parseSnapshot 透传为 s.starboxRoute，这里并入本机记录。
        const sr=s.starboxRoute||null,rq=sr&&sr.quantum&&typeof sr.quantum==='object'?sr.quantum:{};
        const qt={state:q.state,dest:q.dest,etaSeconds:q.etaSeconds,remainingDistanceM:q.remainingDistanceM,
          hasQuantum:q.hasQuantum,hasQuantumFuel:q.hasQuantumFuel,quantumFuel:q.quantumFuel,
          ...(rq.from?{from:rq.from}:{}),...(rq.to?{to:rq.to}:{})};
        const hist=Array.isArray(sr&&sr.routeHistory)?sr.routeHistory.slice(0,2):null;
        local={id:'self',name:s.playerName||w('本人','Me'),...loc,locationAt:S.lastSnapAt+offset,online:true,telemetryFresh:true,
          mapFix:(s&&s.starboxMap)||null,
          ship:{quantum:qt,...(hist&&hist.length?{routeHistory:hist}:{})},quantum:qt};
      }
    }
    if(!roomSelf)return local;
    if(!local)return roomSelf;
    const rq=roomSelf.ship?.quantum||{};
    const lq=Object.fromEntries(Object.entries(local.ship.quantum).filter(([,v])=>v!==null&&v!==undefined&&v!==''));
    const mergedQ={...rq,...lq};
    return {...roomSelf,...local,id:roomSelf.id||local.id,name:roomSelf.name||local.name,
      locationAt:local.locationAt||roomSelf.locationAt,
      ship:{...(roomSelf.ship||{}),...(local.ship||{}),quantum:mergedQ},quantum:mergedQ};
  }
  const role=m=>m.role==='host'||data.room?.hostId===m.id?w('房主','Host'):w('成员','Crew');
  const tags=m=>[m.id===data.selfId?w('本人','You'):'',role(m)].filter(Boolean).join(' · ');
  const modality=m=>m.ship?.name||m.ship?.className||(m.locomotion?w('步行','On foot'):'—');
  const connectionName=()=>({
    joining:w('连接中','Connecting'),connected:w('已连接','Connected'),fallback:w('已回退','Fallback'),
    stale:w('等待恢复','Reconnecting'),offline:w('离线','Offline'),failed:w('连接失败','Failed')
  })[data.connection]||w('未入队','Standby');
  const channel=k=>({local:w('本机','Local'),lan:w('局域网','LAN'),p2p:w('UDP 直连','Direct UDP'),relay:w('中继','Relay')})[k]||'';
  function rosterAnimation(before,m) {
    const fx=memberFx.get(m.id)||{};
    if(before && m.telemetryFresh!==false && m.online && before.online && before.telemetryFresh!==false) {
      const rows=[[before.ship?.health,m.ship?.health],[before.vitals?.health,m.vitals?.health]];
      if(before.ship?.mode!=='NAV'&&m.ship?.mode!=='NAV')rows.push([before.ship?.shield,m.ship?.shield]);
      for(const [prev,n] of rows)if(Number.isFinite(prev)&&Number.isFinite(n)) {
        if(n-prev>.0009)fx.healing=Date.now()+950;
        if(prev-n>.0009)fx.damage=Date.now()+680;
      }
    }
    if(m.jump?.kind==='interrupted'&&m.jump?.id&&before?.jump?.id!==m.jump?.id&&Date.now()-roomLocalTime<5000) {
      const dt=m.ts-m.jump.at;
      if(dt>=0&&dt<4000)fx.jumpUntil=Date.now()+4000-dt;
    }
    memberFx.set(m.id,fx);
  }
  function statusText(error) {
    return safe(error?.message||error?.hint||error?.error||error)||w('请求未完成，请检查星桥','Check your bridge connection');
  }
  async function api(path,body) {
    if (!linked || !S.token)throw Error(w('请先配对电脑星桥','Pair your computer first'));
    const epoch=session;
    const result=await request('/api/squad/'+path,body===undefined?{}:{
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),keepalive:path==='radio'&&body.ptt===false
    });
    if(epoch!==session||!linked)throw Error('cancelled');
    if(result?.ok!==true)throw Error(statusText(result||{}));
    return result;
  }
  function clearRoom() {
    release();disarm();binding=null;endedRescues.clear();
    const old=data.room;
    if(old?.epoch){retired.add(old.epoch);if(retired.size>40)retired.delete(retired.values().next().value);}
    data.room=null;data.role=null;data.selfId='';data.invite='';data.code='';data.connection='idle';data.transport='';
    roomTime=roomLocalTime=roomArrival=0;roomReadOnly=false;
    data.radio={...data.radio,endpoint:'none',active:false,transmitting:false,mix:{}};
    for(const row of roster.values())row.remove();
    roster.clear();expanded.clear();memberFx.clear();seen.clear();rescues.clear();dismissed.clear();requestPending.clear();
    selectedDot=null;announceId='';selectedHelp='';
    if ($('invite')) {
      $('invite').value=''; $('room-code').textContent='';$('share').open=false;
      $('rescues').replaceChildren(); $('incoming').hidden=true;
    }
    atlas?.clearPeers();
  }
  function acceptSnapshot(raw,authoritative=false) {
    if(!raw || typeof raw!=='object')return false;
    const old=data.room;
    if(raw.active===false) {
      if(!old || raw.epoch!==old.epoch || raw.roomId!==old.roomId)return false;
      clearRoom();feedback(raw.message||w('已离开小队','Left the squad'));paint();return true;
    }
    if(raw.v!==2 && raw.v!==1)return false;
    const legacy=raw.v===1;
    if (!Array.isArray(raw.members) || !raw.roomId || (!raw.epoch&&!legacy) || retired.has(raw.epoch))return false;
    if(!legacy && (!Number.isSafeInteger(raw.seq)||raw.seq<0))return false;
    if(raw.rescues!=null&&!Array.isArray(raw.rescues))return false;
    const members=raw.members.filter(m=>m&&typeof m.id==='string'&&m.id.length&&m.id.length<=96);
    if(members.length!==raw.members.length||members.length>8||new Set(members.map(m=>m.id)).size!==members.length)return false;
    const local=raw.selfId||(old?.epoch===raw.epoch?data.selfId:'');
    if(!legacy&&(!members.some(m=>m.id===local)||!members.some(m=>m.id===raw.hostId)))return false;
    if(old && old.epoch!==raw.epoch) {
      if (!authoritative) {refresh();return false;}
      clearRoom();
    } else if (old && old.roomId!==raw.roomId) return false;
    else if (old && !legacy && raw.seq<old.seq) return false;
    const sorted=[...members].sort((a,b)=>{
      if(a.id===b.id)return 0;
      if(a.id===raw.hostId)return -1;
      if(b.id===raw.hostId)return 1;
      const ai=old?.members.findIndex(m=>m.id===a.id)??-1,bi=old?.members.findIndex(m=>m.id===b.id)??-1;
      return (ai<0?100:ai)-(bi<0?100:bi)||a.id.localeCompare(b.id);
    });
    roomArrival=Date.now();roomTime=Number(raw.ts)||now();roomLocalTime=Date.now();
    if(!old||old.epoch!==raw.epoch||raw.seq!==old.seq) for(const m of sorted)rosterAnimation(old?.members.find(o=>o.id===m.id),m);
    roomReadOnly=legacy;
    const markers=legacy?[]:cleanMarkers(raw.markers,members);
    data.room={...raw,members:sorted,markers,active:true};
    data.selfId=local;data.role=local===raw.hostId?'host':'member';
    data.connection=raw.connection||'connected';data.transport=raw.transport||data.transport;
    if(markerSignature(markers)!==markerSignature(old?.markers))atlas?.syncMarkers?.();
    for(const k of memberFx.keys())if(!member(k)){memberFx.delete(k);expanded.delete(k);}
    if (selectedDot&&!member(selectedDot.id))selectedDot=null;
    const updates=new Map();
    for (const r of raw.rescues||[]) {
      if(!eligible(r)){markEnded(r);continue;}
      const previous=rescues.get(r.id);
      updates.set(r.id,previous && number(previous.seq)>number(r.seq)?previous:r);
    }
    rescues=updates;
    if (legacy||!['connected','fallback'].includes(data.connection)){release();disarm();binding=null;}
    deferred=true;
    return true;
  }
  function applyState(bundle,first=false) {
    if(!bundle || !bundle.ok)return;
    if(bundle.room) {
      const accepted=acceptSnapshot(bundle.room,true);
      if(!accepted&&data.room?.epoch!==bundle.room.epoch)return;
    } else if(data.room)clearRoom();
    if(!data.room){data.role=null;data.connection=bundle.connection||'idle';}
    else data.transport=data.transport||bundle.transport;
    data.invite=data.role==='host'?String(bundle.invite||''):'';
    data.code=data.role==='host'?String(bundle.code||''):'';
    data.expiresAt=bundle.expiresAt||0;
    data.alias=safe(bundle.alias||'');data.relay=safe(bundle.relay||'');
    data.shareIncome=bundle.shareIncome!==false;data.squadVoiceAlerts=bundle.squadVoiceAlerts!==false;
    data.hint=safe(bundle.hint||bundle.error||'');
    if(bundle.radio)acceptRadio(bundle.radio);
    if(first||!loaded){
      if(!$('alias').value)$('alias').value=data.alias;
      if(!$('relay').value)$('relay').value=data.relay;
    }
    loaded=true;
    paint();
  }
  function acceptRadio(r) {
    if(!r||typeof r!=='object')return;
    if (r.epoch && r.epoch!==data.room?.epoch)return;
    if (r.epoch===data.radio.epoch&&Number.isInteger(r.lease)&&r.lease<data.radio.lease)return;
    const old=data.radio;
    if(old.lease!==r.lease||old.mode!==r.mode||old.endpoint!==r.endpoint)disarm();
    data.radio={...defaults(),...r};
    if (!validKey(data.radio.pttKey)) {
      data.radio.pttKey='CapsLock';data.hint=w('快捷键无效，已恢复 CapsLock','Invalid binding. Restored CapsLock.');
    }
    if (held&&(data.radio.lease!==held.lease||!talkAllowed()||old.pttKey!==data.radio.pttKey))release();
    deferred=true;
  }
  function refresh() {
    if(!linked||loadTask||busy)return loadTask;
    const id=++operation,gen=session;
    const task=api('state').then(b=>{
      if(id===operation&&gen===session)applyState(b,true);
    }).catch(e=>{if(id===operation&&gen===session){data.hint=statusText(e);paint();}})
      .finally(()=>{if(task===loadTask)loadTask=null;});
    loadTask=task;return task;
  }
  async function changeRoom(path,body,success) {
    if(busy||!writable())return;
    busy=true;const id=++operation,gen=session;
    if(path==='join'||path==='create')data.connection='joining';
    paint();
    try {
      const result=await api(path,body);
      if(id!==operation||gen!==session)return;
      applyState(result);
      if (success)feedback(success);
      if (path==='join'||path==='create') {
        $('invitation').value='';$('code').value='';
        $('members').scrollTop=0;
      }
    }catch(e) {
      if(id!==operation||gen!==session)return;
      if(!inSquad())data.connection='failed';
      data.hint=statusText(e); feedback(data.hint,true);
    } finally {
      if(id===operation&&gen===session){busy=false;paint();}
    }
  }
  function rememberEvent(event) {
    if(!event?.eventId||!data.room||event.epoch!==data.room.epoch||event.roomId!==data.room.roomId||
      seen.has(event.eventId)||!Number.isSafeInteger(event.ts))return false;
    seen.set(event.eventId,event.ts);
    if(seen.size>192)seen.delete(seen.keys().next().value);
    const age=hostNow()-event.ts;
    return age>-2000 && age<6500;
  }
  function markEnded(r) {
    if(!r?.id||!['lost','expired','cancelled'].includes(r.status))return;
    endedRescues.add(r.id);
    if(endedRescues.size>256)endedRescues.delete(endedRescues.values().next().value);
    rescues.delete(r.id);dismissed.delete(r.id);
    if(selectedHelp===r.id)selectedHelp='';
  }
  function onEvent(ev) {
    if(!rememberEvent(ev)||roomReadOnly)return;
    const m=member(ev.memberId);
    if(ev.type==='rescue.request'||ev.type==='rescue.update') {
      const r=ev.rescue;
      if (!r?.id || endedRescues.has(r.id) || !Number.isSafeInteger(r.seq) || (rescues.get(r.id)?.seq??-1)>r.seq)return;
      if(eligible(r))rescues.set(r.id,r);
      else {
        markEnded(r);
        const why={expired:w('求援已到期','Rescue expired'),cancelled:w('求援已撤销','Rescue cancelled'),lost:w('求援者失联','Requester offline')}[r.status];
        if(why)feedback(why);
      }
      deferred=true;paintRescue();return;
    }
    if (ev.memberId===data.selfId)return;
    const fx=memberFx.get(ev.memberId);
    if (ev.type==='member.income') {
      if(!m||!fx||typeof ev.amount!=='string'||!/^[1-9]\d{0,23}$/.test(ev.amount))return;
      fx.gain='+'+ev.amount.replace(/\B(?=(\d{3})+(?!\d))/g,',')+' aUEC';
      fx.gainAt=Date.now();
      deferred=true;return;
    }
    if (!m && !['member.joined','member.left','member.kicked'].includes(ev.type))return;
    if(ev.type==='member.shield_break'&&m?.ship?.mode==='NAV')return;
    if(ev.type==='member.quantum_interrupt'&&fx)fx.jumpUntil=Date.now()+4000;
    const title={
      'member.joined':w('已加入','joined'),'member.left':w('已离队','left'),'member.offline':w('暂时离线','offline'),
      'member.downed':w('倒地','downed'),'member.dead':w('阵亡','dead'),'member.respawn':w('已复活','respawned'),
      'member.low_hull':w('舰体危险','low hull'),'member.shield_break':w('护盾已破','shield down'),
      'member.quantum_interrupt':w('跃迁中断','jump interrupted')
    }[ev.type];
    if(title)feedback(safe(m?.name||ev.name)+' · '+title,/dead|downed|hull|shield|interrupt/.test(ev.type));
    deferred=true;
  }
  function receive(type,packet) {
    if(!linked||!packet)return;
    if(type==='squad')acceptSnapshot(packet);
    if(type==='squad_radio')acceptRadio(packet);
    if(type==='squad_event')onEvent(packet);
  }
  function online() {
    linked=true;loaded=false;data.hint='';retired.clear();
    refresh();
  }
  function disconnect(reason) {
    // A lost stream can leave POST available. Stop promptly even before the bridge watchdog expires.
    if(held?.submitted&&reason!=='revoked'&&linked&&S.token)api('radio',{ptt:false,lease:held.lease}).catch(()=>{});
    linked=false;loaded=false;session++;operation++;radioSeq++;loadTask=null;radioQueue=Promise.resolve();
    clearTimeout(held?.pulse);radioEditing=radioPending=0;busy=false;held=null;binding=null;
    clearRoom();data=empty();deviceOptions=null;
    if(reason==='revoked'){
      for(const key of ['alias','relay','host','room-name','invitation','code'])$(key).value='';
      $('prefs').open=false;
    }
    paint();
  }
  function eligible(r) {
    return !!r && typeof r.id==='string' && !!r.id&&!endedRescues.has(r.id)&&Number.isSafeInteger(r.seq)&&!!member(r.from)&&
      ['active','accepted'].includes(r.status)&&Number.isFinite(r.expiresAt)&&r.expiresAt>hostNow()&&Array.isArray(r.responders);
  }
  function viewTarget(target) {
    if(!target)return;
    if(env.overlay())env.closePanels();
    go(2);
    atlas?.select(target);
  }
  // Shared crew markers: every request carries the current room epoch; failures use the page notice.
  function squadMarkers() {
    if(!inSquad()||!data.room||!Array.isArray(data.room.markers))return [];
    return data.room.markers.filter(m=>m&&typeof m.memberId==='string'&&m.memberId!==data.selfId&&member(m.memberId));
  }
  function outgoingMarker(marker) {
    if(!marker||typeof marker!=='object')return null;
    if(!markNodeId(marker.nodeId))return null;
    const title=markText(marker.name,48);
    if(!title)return null;
    if(marker.system!=null&&typeof marker.system!=='string')return null;
    let x=null,y=null;
    if(marker.x!=null||marker.y!=null){
      if(markUnit(marker.x)===null||markUnit(marker.y)===null)return null;
      x=marker.x;y=marker.y;
    }
    return {nodeId:marker.nodeId,name:title,system:markText(marker.system??'',64),x,y};
  }
  async function markerRequest(body) {
    if(!inSquad()||!data.room?.epoch)return false;
    if(roomReadOnly){feedback(w('旧版快照只读，请升级并重新创建房间','Read-only snapshot. Upgrade and recreate the room.'),true);return false;}
    const epoch=data.room.epoch;
    try {
      await api('marker',{epoch,...body});
      return true;
    } catch(e) {
      if(epoch===data.room?.epoch)feedback(statusText(e),true);
      return false;
    }
  }
  function markSquadMarker(marker) {
    const clean=outgoingMarker(marker);
    if(!clean){feedback(w('标记信息不完整，未共享给小队','Marker is incomplete; nothing was shared'),true);return Promise.resolve(false);}
    return markerRequest({action:'set',marker:clean});
  }
  function clearSquadMarker() {
    return markerRequest({action:'clear'});
  }
  async function rescue(action,id='') {
    if(!writable()||!data.room||requestPending.has(id))return;
    const epoch=data.room.epoch;
    if(action!=='request'&&!eligible(rescues.get(id)))return;
    requestPending.add(id);paintRescue();
    try {
      const result=await api('rescue',{action,epoch,...(id?{id}:{})});
      if(epoch!==data.room?.epoch)return;
      const r=result.rescue;
      if (eligible(r)) {
        if((rescues.get(r.id)?.seq??-1)<=number(r.seq))rescues.set(r.id,r);
      } else if(id&&r?.id===id&&(rescues.get(id)?.seq??-1)<=number(r.seq))markEnded(r);
      if (action==='accept'&&eligible(r)) {
        selectedHelp=r.id;
        viewTarget({kind:'rescue',id:r.id});
        feedback(w('已登记应援，请在游戏中手动确认路线','Response registered. Confirm the route in-game.'));
      } else if(action==='request'&&eligible(r)) {
        selectedHelp=r.id;
        feedback(w('已向本队发出求援','Rescue sent to your squad'));
      } else if(action==='withdraw'||action==='cancel')feedback(w('已撤销','Cancelled'));
    } catch(e){if(epoch===data.room?.epoch)feedback(statusText(e),true);}
    finally{if(epoch===data.room?.epoch){requestPending.delete(id);deferred=true;paintRescue();}}
  }
  function paintRescue() {
    const list=[...rescues.values()].filter(eligible);
    const mine=list.find(r=>r.from===data.selfId),available=list.filter(r=>
      r.from!==data.selfId&&!r.responders.includes(data.selfId)&&!dismissed.has(r.id));
    const incoming=available[0];
    if(!inSquad()||!incoming||!uiReady()||!linked||roomReadOnly)show($('incoming'),false);
    else {
      const m=member(incoming.from);
      const el=$('incoming');
      el.dataset.id=incoming.id;
      if(announceId!==incoming.id) {
        announceId=incoming.id;
        if(!matchMedia('(prefers-reduced-motion: reduce)').matches)
          el.animate?.([{transform:'translateY(-7px)',opacity:.72},{transform:'translateY(0)',opacity:1}],{duration:240,easing:'ease-out'});
      }
      label($('signal'),w('求援','SOS')+(available.length>1?' ×'+available.length:''));
      label($('who'),safe(m.name)+' · '+shortId(m));
      const iw=shortPlacePair(incoming),it=incoming.locationAt?'  ·  '+fmtTime(hostNow()-incoming.locationAt):'';
      biSet($('where'),iw?{zh:safe(iw.zh)+it,en:safe(iw.en)+it}:null,safe(shortPlace(incoming))+it);
      $('respond').disabled=requestPending.has(incoming.id)||!m.online;
      show(el,!env.modal());
    }
    if(current!==1||!inSquad())return;
    const sos=$('sos');sos.disabled=!writable()||requestPending.has('')||!!(mine&&requestPending.has(mine.id));
    label(sos.querySelector('span'),mine?w('撤回求援','Cancel SOS'):w('求援','SOS'));
    sos.classList.toggle('active',!!mine);
    const box=$('rescues');show(box,list.length>0);
    const children=new Map([...box.children].map(e=>[e.dataset.id,e]));
    for(const r of list) {
      const own=r.from===data.selfId,accepted=r.responders.includes(data.selfId),requester=member(r.from);
      let row=children.get(r.id);
      if(!row){
        row=document.createElement('div');row.className='fl-help';row.dataset.id=r.id;
        row.innerHTML=`<button data-do="locate-rescue" class="help-target">${icon('rescue')}<span><b></b><small></small></span></button><button class="help-act" data-do="rescue"></button>`;
        box.appendChild(row);
      }
      children.delete(r.id);
      const responders=r.responders.map(member).filter(Boolean);
      const who=own?w('我的求援','My SOS'):safe(requester?.name)+' · '+shortId(requester);
      const rw=shortPlacePair(r);
      biSet(row.querySelector('b'),rw?{zh:who+'  /  '+safe(rw.zh),en:who+'  /  '+safe(rw.en)}:null,who+'  /  '+shortPlace(r));
      label(row.querySelector('small'),(responders.length?responders.map(m=>safe(m.name)+(m.online?'':' · '+w('离线','offline'))).join(' / ')+w(' 已响应',' responded'):w('等待响应','Request open'))+' · '+Math.ceil((r.expiresAt-hostNow())/1000)+'s');
      const button=row.querySelector('.help-act');
      button.dataset.verb=own?'cancel':accepted?'withdraw':'accept';
      label(button,own?w('撤销','Cancel'):accepted?w('退出应援','Withdraw'):w('接受','Accept'));
      button.disabled=requestPending.has(r.id)||!writable()||!requester?.online;
    }
    for(const el of children.values())el.remove();
  }
  function pickup(source,code) {
    if(held||!talkAllowed()||radioEditing)return;
    const intent={source,code,lease:data.radio.lease,epoch:data.room.epoch,session,submitted:false};
    held=intent;
    const transmit=()=>{
      if(held!==intent)return;
      if(!talkAllowed()||data.radio.lease!==intent.lease||intent.session!==session||intent.epoch!==data.room?.epoch){
        release();return;
      }
      const start=performance.now();
      if(intent.submitted&&start-intent.lastSent>=2500){release();return;}
      // Renew a single transmission. StarBridge stops after 3s without renewal.
      pushRadio({ptt:true,lease:intent.lease,watch:true},{guard:()=>{
        if(held!==intent||!talkAllowed()||data.radio.lease!==intent.lease)return false;
        if(performance.now()-start>=2500||intent.submitted&&performance.now()-intent.lastSent>=2500)return false;
        intent.lastSent=performance.now();intent.submitted=true;return true;
      }}).then(ok=>{
        if(held!==intent)return;
        if(!ok||performance.now()-start>=2500){release();paintRadio();return;}
        intent.pulse=setTimeout(transmit,Math.max(100,1000-(performance.now()-start)));
      });
    };
    transmit();
  }
  function release() {
    const r=held;held=null;clearTimeout(r?.pulse);
    if(!r||!r.submitted||r.session!==session||r.epoch!==data.room?.epoch||!linked)return;
    pushRadio({ptt:false,lease:r.lease},{quiet:true});
  }
  function pushRadio(body,opts={}) {
    const gen=session,epoch=data.room?.epoch;
    const valid=()=>gen===session&&linked&&writable()&&epoch===data.room?.epoch;
    const choice=!('ptt' in body);
    radioPending++;
    if(choice)radioEditing++;
    const run=async()=>{
      if(!valid() || (opts.guard&&!opts.guard()))return false;
      const seq=++radioSeq;
      try {
        const j=await api(opts.mix?'mix':'radio',body);
        if(!valid()||seq!==radioSeq)return false;
        if(j.radio)acceptRadio(j.radio);
        if(opts.success)feedback(opts.success);
        return true;
      }catch(e) {
        if(valid()&&!opts.quiet)feedback(statusText(e),true);
        return false;
      }finally{if(valid())paintRadio();}
    };
    const p=radioQueue.then(run,run).finally(()=>{
      if(gen===session)radioPending=Math.max(0,radioPending-1);
      if(gen===session&&choice)radioEditing=Math.max(0,radioEditing-1);
      if(gen===session)paintRadio();
    });
    radioQueue=p.catch(()=>{});
    return p;
  }
  function setRadio(key,value) {
    if(!writable())return;
    if(!['speakerVolume','speakerOn'].includes(key))release();
    return pushRadio({[key]:value});
  }
  async function loadDevices(force=true) {
    if(!writable()||$('refresh').disabled)return;
    const gen=session;
    $('refresh').disabled=true;
    try {
      const j=await api('audio/devices'+(force?'?force=1':''));
      deviceOptions=j;
      if(j.message)feedback(j.message);
      populateDevices();
    }catch(e){if(gen===session)feedback(statusText(e),true);}
    finally{$('refresh').disabled=false;}
  }
  function populateDevices() {
    const adv=$('advanced').checked;
    const list=deviceOptions?.devices||[];
    const candidates=adv?[...list,...(deviceOptions?.advancedDevices||[])]:list;
    for(const kind of ['mic','speaker']) {
      const r=data.radio,select=$(kind+'-dev'),currentId=r[kind+'Device']||'';
      const defaultName=kind==='mic'?deviceOptions?.defaultMic:deviceOptions?.defaultSpeaker;
      const name=typeof defaultName==='string'?defaultName:defaultName?.name;
      select.replaceChildren(new Option(w('系统默认','System default')+(name?' · '+safe(name):''),''));
      const seenIds=new Set(),names=new Set();
      for(const d of candidates) {
        if (d.kind!==(kind==='mic'?'in':'out')||d.available===false||!d.id||!d.name||seenIds.has(d.id))continue;
        const norm=safe(d.name).toLowerCase().replace(/\s+/g,' ');
        if(!adv&&names.has(norm)&&currentId!==d.id)continue;
        seenIds.add(d.id);names.add(norm);
        select.add(new Option(safe(d.name),String(d.id)));
      }
      if(currentId&&!seenIds.has(currentId)) {
        const text=safe(r[kind+'DeviceName'])||w('当前设备','Current device');
        select.add(new Option(text+(deviceOptions?w(' · 待确认',' · check device'):''),currentId));
      }
      select.value=currentId;
    }
  }
  function cancelBinding() {
    if(binding){binding=null;paintRadio();}
  }
  function captureKey(e) {
    if (e.type==='keyup') {
      if (held?.source==='key'&&held.code===e.code) {e.preventDefault();e.stopImmediatePropagation();release();}
      return;
    }
    if (binding) {
      if (env.overlay()||env.modal()||!writable()||document.hidden||current!==1) {cancelBinding();return;}
      if (e.key==='Tab'){cancelBinding();return;}
      e.preventDefault();e.stopImmediatePropagation();
      if(e.key==='Escape'){cancelBinding();return;}
      if(e.repeat||e.isComposing)return;
      if (!validKey(e.code)||e.metaKey||(e.altKey&&!e.code.startsWith('Alt'))||(e.ctrlKey&&!e.code.startsWith('Control'))||
          (e.shiftKey&&!e.code.startsWith('Shift'))||['F1','F3','F4','F6','F10','F11','F12'].includes(e.code)) {
        binding.key='';feedback(w('快捷键不可用，请按单个有效按键','Conflict. Press one available key.'),true);
      } else binding.key=e.code;
      paintRadio();return;
    }
    if(e.repeat&&held?.source==='key'&&held.code===e.code){e.preventDefault();e.stopImmediatePropagation();return;}
    if(e.defaultPrevented||e.isComposing||e.repeat||activeInput(e.target)||activeInput())return;
    // R8-7: Escape only closes an atlas panel (back inside the map), never switches big pages.
    if(e.code==='Escape'&&current===2&&canSwitch()&&atlas?.escape()) {
      e.preventDefault();return;
    }
    // R8-7 (user): no keyboard shortcut switches big pages — the 星动栏 is the only entry.
    if(e.code===data.radio.pttKey && talkAllowed()&&!e.metaKey&&!(e.code==='Space'&&e.target?.closest?.('button,summary'))){
      if(e.ctrlKey&&!e.code.startsWith('Control')||e.altKey&&!e.code.startsWith('Alt')||e.shiftKey&&!e.code.startsWith('Shift'))return;
      e.preventDefault();e.stopImmediatePropagation();pickup('key',e.code);
    }
  }
  function radar() {
    const rings=[45,73,110,146,175].map((r,i)=>`<circle r="${r}" fill="none" stroke="currentColor" opacity="${i===4?.14:.23}" ${i===2?'stroke-dasharray="2 5"':''}/>`).join('');
    const marks=Array.from({length:96},(_,i)=>`<path d="M0 -153v${i%8===0?10:4}" transform="rotate(${i*3.75})" opacity="${i%8===0?.7:.34}"/>`).join('');
    const dots=[[29,110],[85,73],[164,146],[212,110],[244,45],[281,146],[341,73]].map(([a,r],i)=>{
      const x=Math.sin(a*Math.PI/180)*r,y=-Math.cos(a*Math.PI/180)*r;
      return `<g transform="translate(${x} ${y})"><circle r="9" fill="currentColor" opacity=".16"/><circle r="${i===0?4.5:3.2}" fill="currentColor"/></g>`;
    }).join('');
    return `<svg class="fl-radar" viewBox="0 0 370 370" aria-hidden="true">
      <defs><radialGradient id="fl-glow"><stop stop-color="currentColor" stop-opacity=".17"/><stop offset="1" stop-color="currentColor" stop-opacity="0"/></radialGradient></defs>
      <g transform="translate(185 185)">
        <circle r="182" fill="url(#fl-glow)"/>${rings}
        <g stroke="currentColor" stroke-width="1">${marks}<path d="M0 -177v125M0 52v125M-177 0h125M52 0h125" opacity=".18"/></g>
        <g class="fl-scan" fill="none" stroke="currentColor"><circle r="110" stroke-width="2" stroke-dasharray="70 276" opacity=".72"/><circle r="145" stroke-dasharray="38 420" stroke-width="3"/></g>
        <path d="M-72 -6L-40 91 117 85M-72 -6L55 -96 70 -6" fill="none" stroke="currentColor" stroke-opacity=".16" stroke-dasharray="3 5"/>
        ${dots}<path d="M0 -24 -17 17 0 10 17 17z" fill="currentColor"/><circle r="31" fill="none" stroke="currentColor" stroke-opacity=".4"/>
      </g></svg>`;
  }
  const radioLevel=(key,text,ico)=>`<div class="fl-level">
    <button id="fl-${key}-power" data-do="${key}-power" title="${text}" aria-label="${text}">${icon(ico,17)}</button>
    <label><span>${text}</span><output id="fl-${key}-pct"></output>
      <input type="range" min="0" max="200" step="1" id="fl-${key}-range" aria-label="${text}"></label>
  </div>`;
  function shellMarkup() {
    return `<main class="fl-pages" id="fl-page" hidden>
      <section class="fl-screen" id="fl-team">
        <header class="fl-heading">
          <div class="fl-heading-name">${icon('group',24)}<div><span class="fl-eyebrow">SQUAD &nbsp; / &nbsp; 02</span><h1 id="fl-name" aria-label="小队 / SQUAD">小队 <span class="fl-title-slash">/</span> SQUAD</h1></div></div>
          <span id="fl-channel"></span><span id="fl-seat-count"></span>
          <div class="fl-room-tools" id="fl-room-tools">
            <button id="fl-sos" data-do="sos">${icon('rescue',15)}<span>${w('求援','SOS')}</span></button>
            <button id="fl-crew-prefs" data-do="crew-prefs" title="${w('小队设置','Squad settings')}">${icon('settings',17)}<span>${w('设置','Setup')}</span></button>
            <button id="fl-leave" data-do="leave">${icon('exit',16)}<span></span></button>
          </div>
        </header>
        <div class="fl-entry fl-scroll" id="fl-lobby">
          <div class="fl-intro">
            <div class="fl-intro-visual">${radar()}</div>
            <div class="fl-intro-text"><span class="fl-eyebrow">STARBOX &nbsp;/&nbsp; SQUAD LINK</span>
              <h2>${w('组建你的小队','Fly as a team')}</h2>
              <p>${w('最多 8 人共享队伍状态、地点与对讲。加入小队不会授予他人操控权限。','Share status, locations and radio with up to 8 pilots. No game controls are shared.')}</p>
            </div>
          </div>
          <div class="fl-form">
            <div class="fl-tabs" id="fl-entry-tabs" role="group" aria-label="${w('入队方式','Squad access')}">
              <button data-do="tab" data-choice="join">${w('加入小队','Join')}</button>
              <button data-do="tab" data-choice="create">${w('创建小队','Host')}</button>
              <button data-do="tab" data-choice="lan">${w('局域网','LAN')}</button>
            </div>
            <div id="fl-access" hidden><span>${w('需要电脑星桥授权','Bridge access required')}</span><button data-do="link">${w('游戏连接','Pair')}</button></div>
            <label>${w('呼号','Call sign')}<input type="text" placeholder="${w('未进入游戏时使用','Used while out of game')}" id="fl-alias" maxlength="24" autocomplete="off"></label>
            <label id="fl-by-join">${w('邀请信息','Invitation')}<textarea rows="2" id="fl-invitation" autocorrect="off" autocapitalize="off" spellcheck="false" maxlength="8192" placeholder="${w('粘贴 SBX2 邀请信息','Paste your SBX2 invitation')}"></textarea></label>
            <label id="fl-by-create" hidden>${w('小队名称','Squad name')}<input id="fl-room-name" maxlength="48" autocomplete="off" placeholder="${w('例如 远征小队','e.g. Expedition')}"></label>
            <div class="fl-2col" id="fl-by-lan" hidden>
              <label>${w('房主星桥地址','Host address')}<input type="text" id="fl-host" autocomplete="off" inputmode="url" placeholder="192.168.1.20:8787"></label>
              <label>${w('房间码','Room code')}<input id="fl-code" autocomplete="off" inputmode="numeric" maxlength="6" placeholder="${w('6 位数字','6 digits')}"></label>
            </div>
            <button data-do="submit" class="fl-primary" id="fl-submit"><span></span>${icon('arrow',16)}</button>
            <label class="fl-check"><input type="checkbox" id="fl-share-income" checked>${w('向本队分享新增收入，不含余额和支出','Share new income only, without balance or expenses')}</label>
            <details id="fl-prefs"><summary>${w('网络与播报','Network and alerts')}</summary>
              <label class="fl-check"><input type="checkbox" id="fl-alerts" checked>${w('播报队友状态告警','Announce crew alerts')}</label>
              <label>${w('中继地址','Relay address')}<input type="text" id="fl-relay" autocomplete="off" placeholder="${w('可选，主机名和端口','Optional host and port')}"></label>
              <button data-do="relay">${w('保存中继','Save relay')}</button>
            </details>
            <p class="fl-hint" id="fl-hint" role="status"></p>
          </div>
        </div>
        <div id="fl-room" class="fl-room" hidden>
          <div class="fl-roster fl-scroll" id="fl-members">
            <div id="fl-settings" hidden>
              <label class="fl-check"><input type="checkbox" id="fl-my-income">${w('共享收入增量','Share new income')}</label>
              <label class="fl-check"><input type="checkbox" id="fl-my-alerts">${w('播报队友告警','Announce crew alerts')}</label>
              <div class="fl-inline"><input id="fl-my-alias" maxlength="24" aria-label="${w('呼号','Call sign')}" placeholder="${w('队内呼号','Call sign')}"><button data-do="alias">${w('保存','Save')}</button></div>
            </div>
            <details id="fl-share">
              <summary>
                <span class="fl-share-main">${icon('link',16)}<span class="fl-share-title">${w('邀请成员','Invite')}</span><b id="fl-room-code"></b><span id="fl-expiry"></span></span>
                <span class="fl-share-copy" data-do="copy" role="button" tabindex="0" aria-label="${w('复制邀请码','Copy invite code')}">${icon('copy',15)}<span>${w('复制邀请码','Copy code')}</span></span>
              </summary>
              <textarea id="fl-invite" readonly rows="2" spellcheck="false" aria-label="${w('邀请信息','Invitation')}"></textarea>
              <div class="fl-inline"><button data-do="copy">${icon('copy',15)}${w('复制邀请','Copy')}</button>
              <button data-do="rotate">${icon('reload',15)}${w('更新邀请码','Rotate code')}</button></div>
            </details>
            <div id="fl-rescues"></div><p class="fl-hint" id="fl-problem"></p>
            <div id="fl-list"></div>
          </div>
          <aside class="fl-radio fl-scroll" id="fl-radio">
            <header><h2>${icon('radio',20)}${w('对讲机','Radio')}</h2><strong id="fl-running"></strong></header>
            <div class="fl-tabs" id="fl-modes" aria-label="${w('对讲模式','Radio mode')}">
              <button data-do="mode" data-choice="off">${w('关闭','Off')}</button>
              <button data-do="mode" data-choice="vox">${w('保持开启','Always on')}</button>
              <button data-do="mode" data-choice="ptt">${w('按住说话','PTT')}</button>
            </div>
            <button id="fl-ptt" class="fl-wide" data-interactive>${icon('mic')}<span></span></button>
            <button id="fl-resume" class="fl-wide" data-do="resume">${w('确认恢复发射','Resume transmission')}</button>
            <div class="fl-levels">
              ${radioLevel('mic',w('麦克风 · 发送','Microphone'), 'mic')}
              ${radioLevel('speaker',w('扬声器 · 接收','Master output'),'volume')}
            </div>
            <label>${w('收发策略','Device preference')}
              <select id="fl-strategy"><option value="auto">${w('手机前台自动接管','Phone when in foreground')}</option>
              <option value="desktop">${w('电脑优先，手动切换','Desktop first, switch manually')}</option>
              <option value="remember">${w('记住上次选择','Remember last device')}</option></select></label>
            <div id="fl-endpoints" class="fl-tabs">
              <button data-do="endpoint" data-choice="desktop">${w('电脑','Desktop')}</button>
              <button data-do="endpoint" data-choice="phone">${w('手机','Phone')}</button>
            </div>
            <p id="fl-radio-warning" class="fl-hint"></p>
            <details id="fl-devices">
              <summary>${w('电脑音频设备','Desktop audio')}</summary>
              <label>${w('输入','Input')}<select id="fl-mic-dev"></select></label>
              <label>${w('输出','Output')}<select id="fl-speaker-dev"></select></label>
              <div class="fl-inline">
                <label class="fl-check"><input id="fl-advanced" type="checkbox">${w('高级列表','Advanced')}</label>
                <button data-do="refresh" id="fl-refresh">${icon('reload',14)}${w('刷新','Refresh')}</button>
              </div>
            </details>
            <details id="fl-shortcuts">
              <summary>${icon('key',16)}${w('电脑快捷键','Desktop shortcut')}<kbd id="fl-key"></kbd></summary>
              <div class="fl-inline">
                <button id="fl-bind" data-do="bind"></button>
                <button id="fl-save" data-do="save-key">${w('保存','Save')}</button>
                <button id="fl-reset" data-do="reset-key">${w('恢复默认','Reset')}</button>
              </div>
            </details>
            <footer><span id="fl-tx"></span><span id="fl-rx"></span><span id="fl-drop"></span></footer>
          </aside>
        </div>
      </section>
      <section id="fl-map" class="fl-screen" hidden></section>
    </main>
    <canvas id="fl-star-layer" class="fl-star-layer" aria-hidden="true"></canvas>
    <div id="fl-incoming" role="alert" hidden>
      <strong>${icon('rescue',17)}<span id="fl-signal"></span></strong>
      <button data-do="view-incoming" class="fl-source"><b id="fl-who"></b><small id="fl-where"></small></button>
      <button id="fl-respond" data-do="accept-incoming">${w('接受','Accept')}</button>
      <button data-do="silence" title="${w('稍后在小队查看','Find this in Squad')}" aria-label="${w('稍后在小队查看','Dismiss')}">${icon('cross',16)}</button>
    </div>
    <div id="fl-notice" role="status" aria-live="polite" hidden></div>
    <div id="fl-starnav" class="fl-starnav" aria-hidden="false">
      <button type="button" id="fl-star-z0" class="fl-star-zone" data-star-page="1" title="${w('小队页','Squad page')}" aria-label="${w('小队页','Squad page')}"></button>
      <button type="button" id="fl-star-z1" class="fl-star-zone" data-star-page="0" title="${w('主页面','Home page')}" aria-label="${w('主页面','Home page')}"></button>
      <button type="button" id="fl-star-z2" class="fl-star-zone" data-star-page="2" title="${w('星图页','Star map page')}" aria-label="${w('星图页','Star map page')}"></button>
    </div>
    <i id="fl-star-nudge" aria-hidden="true"></i>`;
  }
  const deployText=v=>({retracted:w('收起','Retracted'),deploying:w('展开中','Deploying'),deployed:w('展开','Deployed'),retracting:w('收起中','Retracting')})[v]||'—';
  function powerText(p) {
    const keys=['powerplants','engines','weapons','coolers','lifeSupport','gravityGenerators','sensors','shieldGenerators','shieldEmitters'];
    const known=keys.filter(k=>typeof p?.[k]==='boolean');
    if(!known.length)return '—';
    const on=known.filter(k=>p[k]).length;
    return on===known.length?w('全部在线','All online'):on+'/'+known.length+' '+w('在线','on');
  }
  function quantumText(q) {
    const raw=String(q?.state||'').trim();
    if(!raw)return '—';
    const tail=raw.split('_').pop().toLowerCase();
    return ({traveling:w('跃迁中','Traveling'),travel:w('跃迁中','Traveling'),
      spooling:w('校准中','Spooling'),spool:w('校准中','Spooling'),
      calibrating:w('校准中','Calibrating'),calibration:w('校准中','Calibrating'),
      idle:w('就绪','Ready'),ready:w('就绪','Ready'),off:w('关闭','Off')})[tail]||safe(raw).slice(0,24);
  }
  function alertText(a) {
    const vals=Object.values(a||{}).filter(v=>typeof v==='string'&&v&&v!=='unspecified');
    if(!vals.length)return '—';
    if(vals.some(v=>v.startsWith('major')))return w('严重','Major');
    if(vals.some(v=>v.startsWith('minor')))return w('注意','Minor');
    if(vals.some(v=>v==='off'))return w('部分关闭','Some off');
    if(vals.some(v=>v==='nominal'))return w('正常','Nominal');
    return '—';
  }
  function doorText(d) {
    const open={opened:w('开启','Open'),closed:w('关闭','Closed')}[d?.open]||'—';
    const lock={locked:w('已锁','Locked'),unlocked:w('未锁','Unlocked')}[d?.lock]||'—';
    return open==='—'&&lock==='—'?'—':open+'/'+lock;
  }
  const fmtDistance=v=>{
    const n=number(v,null);
    if(n===null||n<0)return '—';
    if(n>=1e9)return (n/1e9).toFixed(2)+' Gm';
    if(n>=1e6)return (n/1e6).toFixed(1)+' Mm';
    if(n>=1e3)return Math.round(n/1e3)+' km';
    return Math.round(n)+' m';
  };
  function expandInfo(m) {
    // The secondary menu is height-capped at 1.5x the member summary row. Keep both modes to
    // exactly two compact rows: vehicle crew see only quantum/vehicle state, on-foot crew see vitals.
    const sh=m.ship;
    if(sh){
      const q=sh.quantum||{},c=sh.components||{},p=c.power||{},flight=c.flight||{};
      const eta=number(q.etaSeconds,null);
      const landed=typeof sh.landed==='boolean'?sh.landed:(typeof flight.landed==='boolean'?flight.landed:null);
      return [
        [w('量子','Quantum'),quantumText(q)],
        [w('目标','Dest'),safe(q.dest||'—'),q.dest?placePair(q.dest):null],
        ['ETA',jumpActive(m)&&eta!==null&&eta>0?frequency(eta,0,' s'):'—'],
        [w('距离','Distance'),fmtDistance(q.remainingDistanceM)],
        [w('舰体','Hull'),pct(sh.health)],
        [w('护盾','Shield'),pct(sh.shield)],
        [w('电源','Power'),powerText(p)],
        [w('起落架','Gear'),deployText(flight.gear)],
        ['VTOL',deployText(flight.vtol)],
        [w('舱门','Doors'),doorText(c.doors)],
        [w('告警','Alerts'),alertText(c.alerts)],
        [w('航行','Flight'),landed===null?'—':landed?w('已着陆','Landed'):w('飞行中','In flight')]
      ];
    }
    const v=m.vitals||{};
    return [
      [w('生命','Health'),pct(v.health)],[w('血氧','Oxygen'),pct(v.oxygen)],
      [w('饱食','Food'),pct(v.hunger)],[w('水分','Water'),pct(v.thirst)],
      [w('心率','Pulse'),frequency(v.heartRate,0,' bpm')],[w('体温','Body'),frequency(v.bodyTemp,1,' °C')],
      [w('药物','BDL'),pct(v.drug)],[w('环温','Ambient'),frequency(v.externalTemp,1,' °C')],
      [w('重力','Gravity'),frequency(v.gravity,2,' g')],[w('气压','Pressure'),frequency(v.pressure,2,' atm')],
      [w('辐射','Radiation'),frequency(v.radiation,3,'')],[w('大气','Air'),v.breathable===true?w('可呼吸','Breathable'):v.breathable===false?w('不可呼吸','Unbreathable'):'—']
    ];
  }
  const metric=(name)=>`<span class="fl-stat"><small>${name}</small><b></b><i></i></span>`;
  function buildRow(id) {
    const row=document.createElement('article');row.className='fl-member';row.dataset.id=id;
    row.innerHTML=`<button class="fl-summary" data-do="expand" aria-expanded="false">
        <span class="fl-indicator"></span>
        <span class="fl-identity"><b class="m-name"></b><small class="m-label"></small></span>
        <span class="fl-location"><b class="m-where"></b><small class="m-ship"></small></span>
        <span class="fl-health">${metric(w('生命','HP'))}${metric(w('舰体','Hull'))}${metric(w('护盾','Shield'))}</span>
        <span class="fl-audio">${icon('mic',14)}${icon('volume',14)}</span>
        <span class="fl-caret">${icon('arrow',16)}</span>
        <span class="fl-income" hidden></span>
      </button>
      <div class="fl-extra" hidden>
        <p class="m-path"></p>
        <div class="fl-readings"></div>
        <div class="fl-extra-foot">
          <div class="fl-mix">
            <button data-do="mute">${icon('volume',15)}<span></span></button>
            <label class="fl-inline"><input type="range" min="0" max="200" step="1"><output></output></label>
          </div>
          <div class="fl-extra-acts">
            <button data-do="locate">${icon('locate',15)}<span>${w('星图定位','Find on map')}</span></button>
            <button data-do="kick" class="fl-negative">${w('移出小队','Remove')}</button>
          </div>
        </div>
      </div>`;
    roster.set(id,row);$('list').appendChild(row);return row;
  }
  function putRange(input,output,value) {
    if (input.dataset.edit==='1')return;
    value=Math.min(200,Math.max(0,number(value,100)));
    if(String(value)!==input.value)input.value=String(value);
    label(output,value+'%');
    input.style.setProperty('--gain',value/2+'%');
  }
  function renderMember(row,m) {
    const q=s=>row.querySelector(s);
    const detail=expanded.has(m.id),live=m.online&&m.telemetryFresh!==false,fx=memberFx.get(m.id);
    row.style.setProperty('--tone',color(tone(m)));
    row.classList.toggle('muted',!live);
    row.classList.toggle('open',detail);
    row.classList.toggle('is-vehicle',!!m.ship);
    row.classList.toggle('speaking',!!m.transmitting&&live);
    const choice=q('.fl-summary');choice.setAttribute('aria-expanded',String(detail));
    choice.title=safe(m.name)+' · '+m.id;
    label(q('.m-name'),safe(m.name)||shortId(m));
    label(q('.m-label'),tags(m)+'  /  '+stateTitle(m));
    biSet(q('.m-where'),shortPlacePair(m),shortPlace(m));
    biSet(q('.m-path'),fullPlacePair(m),place(m));
    label(q('.m-ship'),modality(m)+(m.ship?.mode?'  ·  '+safe(m.ship.mode):''));
    const mic=q('.i-mic'),out=q('.i-volume');
    mic.classList.toggle('is-off',!m.micOn);out.classList.toggle('is-off',!m.speakerOn);
    const audio=q('.fl-audio');
    audio.title=(m.micOn?w('麦克风开','Mic on'):w('麦克风关','Mic off'))+' · '+(m.speakerOn?w('扬声器开','Output on'):w('扬声器关','Output off'));
    audio.setAttribute('aria-label',audio.title);
    // W14：玩家模式（无舰体帧）成员主条改为 血量 / 水量 / 血药浓度；载具模式仍为 生命/舰体/护盾。
    const onFoot=!(m.ship&&(m.ship.health!=null||m.ship.shield!=null||m.ship.mode));
    const values=onFoot?[m.vitals?.health,m.vitals?.thirst,m.vitals?.drug]:[m.vitals?.health,m.ship?.health,m.ship?.shield];
    const statLabels=onFoot?[w('血量','Health'),w('水量','Water'),w('血药浓度','BDL')]:[w('生命','HP'),w('舰体','Hull'),w('护盾','Shield')];
    row.querySelectorAll('.fl-stat').forEach((stat,i)=>{
      const value=values[i];
      const sm=stat.querySelector('small');if(sm) sm.textContent=statLabels[i];
      label(stat.querySelector('b'),pct(value));
      stat.style.setProperty('--value',Math.round(number(value)*100)+'%');
      stat.classList.toggle('weak',live&&Number.isFinite(value)&&value<=(onFoot?(i===2?0.34:0.25):(i===2?.05:.25))&&!(i===2&&m.ship?.mode==='NAV'));
    });
    const chip=q('.fl-income');
    const gain=fx?.gain&&Date.now()-fx.gainAt<3400;
    show(chip,!!gain);
    if(gain) {
      label(chip,fx.gain);
      if (chip.dataset.last!==String(fx.gainAt)) {
        chip.dataset.last=String(fx.gainAt);
        if(!matchMedia('(prefers-reduced-motion: reduce)').matches)
          chip.animate?.([{backgroundPosition:'140% 0',transform:'translateY(4px)'},{backgroundPosition:'-40% 0',transform:'translateY(0)'}],
            {duration:1800,easing:'ease-out'});
      }
    }
    show(q('.fl-extra'),detail);
    if (!detail)return;
    const grid=q('.fl-readings'),items=expandInfo(m);
    if(grid.children.length!==items.length)grid.innerHTML='<div><small></small><strong></strong></div>'.repeat(items.length);
    items.forEach(([key,value,pair],i)=>{
      const cell=grid.children[i];
      label(cell.firstChild,key);
      biSet(cell.lastChild,pair?{zh:safe(pair.zh),en:safe(pair.en)}:null,safe(value));
      cell.title=key+' · '+safe(value);
    });
    const others=m.id!==data.selfId&&!roomReadOnly;
    show(q('.fl-mix'),others);show(q('[data-do=kick]'),others&&data.role==='host');
    if(others){
      const mix=data.radio.mix?.[m.id],mute=q('[data-do=mute]'),input=q('input');
      dataButton(mute,mix?.muted);
      label(mute.querySelector('span'),mix?.muted?w('取消静音','Unmute'):w('静音','Mute'));
      input.setAttribute('aria-label',safe(m.name)+' · '+w('本机接收','Local mix'));
      putRange(input,q('output'),mix?.volume);
    }
  }
  function paintRadio() {
    if(current!==1||!inSquad())return;
    const r=data.radio;
    const endpoint={desktop:w('电脑','PC'),phone:w('手机','Phone'),none:w('未接管','No device')}[r.endpoint]||'—';
    const tx=r.transmitting&&r.active;
    label($('running'),endpoint+' · '+(tx?w('发射中','TX'):r.mode==='off'?w('已关闭','Off'):r.available?w('待机','Ready'):w('不可用','Offline')));
    $('running').classList.toggle('sending',!!tx);
    for(const b of all('#fl-modes button'))dataButton(b,b.dataset.choice===r.mode);
    for(const b of all('#fl-endpoints button')){
      dataButton(b,b.dataset.choice===r.endpoint);
      b.disabled=b.dataset.choice==='phone'&&!r.phoneAvailable;
    }
    show($('ptt'),r.mode==='ptt');
    $('ptt').disabled=!talkAllowed()&&!held;
    $('ptt').classList.toggle('sending',!!tx);
    label($('ptt').querySelector('span'),r.endpoint==='phone'?w('请在手机上发射','Use your phone'):tx?w('正在发射','Transmitting'):w('按住说话','Hold to talk')+' · '+r.pttKey);
    show($('resume'),r.needsConfirm===true&&r.mode==='vox'&&r.endpoint==='desktop'&&!S.preview);
    for(const key of ['mic','speaker']) {
      const on=r[key+'On'];
      const button=$(key+'-power');
      dataButton(button,on);
      button.classList.toggle('is-off',!on);
      const text=(key==='mic'?w('麦克风','Microphone'):w('扬声器','Speaker'))+' · '+(on?w('开','On'):w('关','Off'));
      button.title=text;button.setAttribute('aria-label',text);
      putRange($(key+'-range'),$(key+'-pct'),r[key+'Volume']);
      const dev=$(key+'-dev');
      if(!dev.options.length || dev.value!==(r[key+'Device']||''))populateDevices();
    }
    if(document.activeElement!==$('strategy'))$('strategy').value=r.strategy;
    show($('endpoints'),r.strategy!=='auto');
    const info=r.message||(r.strategy==='auto'?w('手机获得录音权限且在前台时自动接管。','An authorized foreground phone takes over.'):
      r.strategy==='desktop'?w('电脑优先，手动切换仅本次有效。','Desktop first. Manual selection lasts this session.'):
      w('记住明确选择，设备不可用时暂停收发。','Keeps your choice. Pauses if unavailable.'));
    label($('radio-warning'),safe(info));
    $('radio-warning').classList.toggle('negative',!!r.message);
    label($('key'),binding?(binding.key||w('请按键','Press key')):r.pttKey);
    label($('bind'),binding?w('取消','Cancel'):w('录入按键','Change key'));
    show($('save'),!!binding);$('save').disabled=!binding?.key;
    show($('reset'),!binding);
    label($('tx'),'TX '+(r.txFrames??'—'));label($('rx'),'RX '+(r.rxFrames??'—'));label($('drop'),'DROP '+(r.dropFrames??'—'));
    $('radio').inert=roomReadOnly;
  }
  function paint() {
    deferred=false;lastDisplay=Date.now();
    paintRescue();
    if(current===2){atlas?.update();return;}
    if(current!==1)return;
    const inRoom=inSquad(),members=data.room?.members||[];
    show($('lobby'),!inRoom);show($('room'),inRoom);
    show($('room-tools'),inRoom&&!roomReadOnly);
    // Page name stays a fixed, non-clickable "小队 / SQUAD"; room name + link state
    // live in the adjacent status text. Navigation remains via the star bar.
    const roomState=inRoom?(safe(data.room.roomName)||w('我的小队','My squad')):'';
    const linkState=roomReadOnly?w('旧版只读','Read only'):[connectionName(),channel(data.transport)].filter(Boolean).join(' · ');
    label($('channel'),[roomState,linkState].filter(Boolean).join(' · '));
    $('channel').classList.toggle('negative',['failed','stale','offline'].includes(data.connection));
    label($('seat-count'),members.length+' / 8');
    if(!inRoom) {
      for(const b of all('#fl-entry-tabs button')){
        dataButton(b,b.dataset.choice===tab);show($('by-'+b.dataset.choice),b.dataset.choice===tab);b.disabled=busy;
      }
      show($('access'),!linked);
      label($('submit').querySelector('span'),busy?w('连接中…','Connecting…'):tab==='create'?w('创建小队','Create squad'):w('加入小队','Join squad'));
      $('submit').disabled=busy||!linked||!loaded;
      if(!busy)$('share-income').checked=data.shareIncome;
      if(!busy)$('alerts').checked=data.squadVoiceAlerts;
      for (const el of [$('share-income'),$('alerts'),$('prefs').querySelector('button')])el.disabled=busy||!linked||!loaded;
      label($('hint'),data.hint||'');
      $('hint').classList.toggle('negative',!!data.hint);
      return;
    }
    if(!busy)$('my-income').checked=data.shareIncome;
    if(!busy)$('my-alerts').checked=data.squadVoiceAlerts;
    $('my-income').disabled=$('my-alerts').disabled=busy;
    if (document.activeElement!==$('my-alias')&&!$('my-alias').dataset.edited)$('my-alias').value=data.alias;
    label($('leave').querySelector('span'),data.role==='host'?w('解散','Disband'):w('离队','Leave'));
    label($('problem'),roomReadOnly?w('旧版快照只读，请升级并重新创建房间','Read-only snapshot. Upgrade and recreate the room.'):data.hint||'');
    show($('share'),data.role==='host'&&!roomReadOnly);
    if($('invite').value!==data.invite)$('invite').value=data.invite;
    label($('room-code'),data.code||'');
    label($('expiry'),data.expiresAt?new Date(data.expiresAt).toLocaleTimeString()+w(' 过期',' expiry'):'');
    let pos=0;
    for (const m of members) {
      const row=roster.get(m.id)||buildRow(m.id);
      if ($('list').children[pos]!==row)$('list').insertBefore(row,$('list').children[pos]||null);
      pos++;renderMember(row,m);
    }
    for(const [id,row] of roster)if(!member(id)){row.remove();roster.delete(id);}
    paintRadio();
  }
  async function shareInvitation() {
    if(!data.invite)return;
    const value=data.invite;
    let copied=false;
    try{await navigator.clipboard.writeText(value);copied=true;}catch{}
    if(!copied){
      if($('share'))$('share').open=true;
      $('invite').focus();$('invite').select();$('invite').setSelectionRange(0,value.length);
      try{copied=document.execCommand('copy');}catch{}
    }
    feedback(copied?w('邀请已复制，仅分享给受邀队友','Invite copied. Share only with invited pilots.'):
      w('已选中邀请信息，请手动复制','Invitation selected. Copy manually.'));
  }
  function submit() {
    if(!writable()||busy||inSquad())return;
    const config={alias:$('alias').value.trim(),shareIncome:$('share-income').checked};
    if(tab==='create')return changeRoom('create',{...config,roomName:$('room-name').value.trim()});
    if(tab==='lan') {
      const host=$('host').value.trim(),code=$('code').value.trim();
      if(!host||!/^\d{6}$/.test(code))return feedback(w('请输入房主地址及 6 位房间码','Enter the host and a 6-digit room code'),true);
      return changeRoom('join',{...config,host,code});
    }
    const invitation=$('invitation').value.trim();
    if(!invitation)return feedback(w('请粘贴邀请信息','Paste your invitation'),true);
    if (/SBX1-/.test(invitation)&&!/SBX2-/.test(invitation))return feedback(w('旧房间协议已停用，请升级并重建小队','Old rooms are incompatible. Upgrade and recreate.'),true);
    return changeRoom('join',{...config,inviteCode:invitation});
  }
  function click(e) {
    const button=e.target.closest('[data-do]');
    if(!button||button.disabled)return;
    const cmd=button.dataset.do,action=button.dataset.choice,row=button.closest('.fl-member'),
      id=row?.dataset.id,m=member(id),r=data.radio,own=[...rescues.values()].find(a=>a.from===data.selfId&&eligible(a));
    switch(cmd){
      case 'prev':if(canSwitch())move(-1);break;
      case 'next':if(canSwitch())move(1);break;
      case 'tab':tab=action;paint();break;
      case 'link':env.openLink();break;
      case 'submit':submit();break;
      case 'crew-prefs':
        show($('settings'),$('settings').hidden);
        dataButton(button,!$('settings').hidden);
        if(!$('settings').hidden)$('members').scrollTop=0; break;
      case 'leave':
        confirmTwice(cmd,button,data.role==='host'?w('再次点击解散，所有成员将离队','Click again to disband for everyone'):w('再次点击确认离队','Click again to leave'),()=>{
          release();changeRoom('leave',{},w('已离队','Left squad'));
        });break;
      case 'copy':shareInvitation();break;
      case 'rotate':confirmTwice(cmd,button,w('再次点击后旧邀请码立即失效','Click again to invalidate the previous invite'),
        ()=>changeRoom('rotate',{},w('已更新邀请','Invite rotated')));break;
      case 'relay':changeRoom('relay',{relay:$('relay').value.trim()},w('中继设置已保存','Relay saved'));break;
      case 'alias':delete $('my-alias').dataset.edited;changeRoom('config',{alias:$('my-alias').value.trim()},w('呼号已保存','Call sign saved'));break;
      case 'expand':
        if(!m)return;
        if(expanded.has(id))expanded.delete(id);else expanded.add(id);
        renderMember(row,m);
        if(expanded.has(id)) {
          const scroll=$('members'),margin=row.getBoundingClientRect().top-scroll.getBoundingClientRect().top;
          if (margin+row.offsetHeight>scroll.clientHeight)scroll.scrollTop+=margin;
        }
        break;
      case 'kick':if(m&&data.role==='host'&&id!==data.selfId)
        confirmTwice('kick-'+id,button,w('再次点击移出 ','Click again to remove ')+safe(m.name),
          ()=>changeRoom('kick',{memberId:id},w('已移出','Removed')));break;
      case 'mute':if(m&&id!==data.selfId)pushRadio({memberId:id,muted:!r.mix?.[id]?.muted},{mix:true});break;
      case 'locate':if(m)viewTarget({kind:'member',id});break;
      case 'sos':
        if(own)rescue('cancel',own.id);
        else confirmTwice('sos',button,w('再次点击向当前小队发出求援','Click again to send SOS to your squad'),()=>rescue('request'));
        break;
      case 'locate-rescue':viewTarget({kind:'rescue',id:button.closest('.fl-help').dataset.id});break;
      case 'rescue':rescue(button.dataset.verb,button.closest('.fl-help').dataset.id);break;
      case 'view-incoming':viewTarget({kind:'rescue',id:$('incoming').dataset.id});break;
      case 'accept-incoming':
        if(env.overlay())env.closePanels();
        rescue('accept',$('incoming').dataset.id);break;
      case 'silence':dismissed.add($('incoming').dataset.id);paintRescue();feedback(w('有效求援可在小队页找回','Active requests remain in Squad'));break;
      case 'mode':
        if(S.preview&&action!=='off')return feedback(w('请先退出预览再开启对讲','Exit preview before enabling radio'),true);
        if(action==='vox'&&r.mode!=='vox')confirmTwice('vox',button,w('再次点击允许持续发射麦克风音频','Click again to enable an open microphone'),()=>setRadio('mode',action));
        else if(action!==r.mode)setRadio('mode',action);
        break;
      case 'endpoint':setRadio('endpoint',action);break;
      case 'mic-power':case 'speaker-power':{
        const key=cmd.split('-')[0]+'On';
        if(S.preview&&key==='micOn'&&!r[key])return;
        setRadio(key,!r[key]);break;
      }
      case 'resume':if(r.needsConfirm&&!S.preview)pushRadio({confirm:true,lease:r.lease});break;
      case 'refresh':loadDevices(true);break;
      case 'bind':release();binding=binding?null:{key:''};paintRadio();break;
      case 'save-key':case 'reset-key':{
        const key=cmd==='save-key'?binding?.key:'CapsLock';
        if(!validKey(key))return;
        release();
        pushRadio({pttKey:key},{success:w('按住说话快捷键已保存','PTT key saved')}).then(ok=>{if(ok)cancelBinding();});
        break;
      }
    }
  }
  function input(e) {
    const node=e.target;
    if(node===$('my-alias'))node.dataset.edited='1';
    if(node.type!=='range')return;
    node.dataset.edit='1';
    node.style.setProperty('--gain',node.valueAsNumber/2+'%');
    label(node.parentElement.querySelector('output'),node.value+'%');
  }
  function changed(e) {
    const el=e.target;
    if(el.type==='range'){
      const mix=el.closest('.fl-member');
      let op;
      if(mix&&member(mix.dataset.id))op=pushRadio({memberId:mix.dataset.id,volume:el.valueAsNumber},{mix:true});
      else if(!mix)op=setRadio(el===$('mic-range')?'micVolume':'speakerVolume',el.valueAsNumber);
      const changeId=el.dataset.send=String(number(Number(el.dataset.send))+1);
      Promise.resolve(op).finally(()=>{if(el.dataset.send===changeId)delete el.dataset.edit;paint();});
      return;
    }
    if (el===$('advanced'))populateDevices();
    if (el===$('strategy'))setRadio('strategy',el.value)?.then(ok=>{if(!ok)el.value=data.radio.strategy;});
    for (const k of ['mic','speaker']) if (el===$(k+'-dev'))setRadio(k+'Device',el.value)?.then(()=>populateDevices());
    if (el===$('share-income')||el===$('my-income'))changeRoom('config',{shareIncome:el.checked});
    if (el===$('alerts')||el===$('my-alerts'))changeRoom('config',{squadVoiceAlerts:el.checked});
  }
  function bindControls() {
    $('ptt').addEventListener('pointerdown',e=>{
      if(e.button!==0||e.isPrimary===false)return;
      e.preventDefault();
      try{e.currentTarget.setPointerCapture(e.pointerId);}catch{}
      pickup('pointer',e.pointerId);
    });
    const stop=e=>{if(held?.source==='pointer'&&held.code===e.pointerId)release();};
    for (const event of ['pointerup','pointercancel','lostpointercapture'])$('ptt').addEventListener(event,stop);
    $('ptt').addEventListener('pointermove',e=>{
      if (held?.source!=='pointer')return;
      const r=e.currentTarget.getBoundingClientRect();
      if(e.clientX<r.left||e.clientY<r.top||e.clientX>r.right||e.clientY>r.bottom)stop(e);
    });
    $('ptt').addEventListener('contextmenu',e=>e.preventDefault());
    $('devices').addEventListener('toggle',()=>{if($('devices').open)loadDevices(true);});
    $('shortcuts').addEventListener('toggle',()=>{if(!$('shortcuts').open)cancelBinding();});
    // The invite row's "copy" chip sits inside <summary>; stop the native toggle so it only copies.
    const shareCopy=shell.querySelector('#fl-share .fl-share-copy');
    if(shareCopy){
      const copy=e=>{e.preventDefault();e.stopPropagation();shareInvitation();};
      shareCopy.addEventListener('click',copy);
      shareCopy.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){copy(e);}});
    }
  }
  function shellInit() {
    const draft={};
    for(const key of ['alias','host','code','room-name','relay','invitation','my-alias'])if($(key))draft[key]=$(key).value;
    cancelSlide();
    const savedMap=atlas?.state();atlas?.destroy();atlas=null;
    release();disarm();binding=null;
    shell.innerHTML=shellMarkup();
    starLayer=null;starLayerGeo=''; // 17.0.6-Alpha1261230_8 T11：markup 重建后覆盖画布引用失效，下一帧重取
    roster.clear();languageKey=language();
    for(const [key,value] of Object.entries(draft))$(key).value=value;
    bindControls();
    bindStarNav();
    if(window.SBAtlas)atlas=window.SBAtlas.create({
      el:$('map'),w,icon,show,label,feedback,palette,language,goMapGame,
      room:()=>data.room,me:selfForAtlas,
      targetable:()=>!!(writable()&&S.liveStatus==='live'&&!S.preview),
      member,hostNow,now,rescues:()=>[...rescues.values()].filter(eligible),rescue,shortPlace,role,stateTitle,tone,
      online:()=>['connected','fallback'].includes(data.connection),saved:savedMap,shortId,fmtTime,
      telemetry,inSquad,request,squadMarkers,squadMarkerSet:markSquadMarker,squadMarkerClear:clearSquadMarker
    });
    geometryKey='';updatePages(0);paint();
  }
  function cancelSlide() {
    if(!slide)return;
    const s=slide;slide=null;clearTimeout(s.timer);if(s.raf)try{cancelAnimationFrame(s.raf);}catch{}
    for(const a of s.anims||[]){try{a.cancel();}catch{}}
    for(const el of [s.prevEl,s.nextEl])resetSlideEl(el);
    show($('team'),current===1);show($('map'),current===2);
    show($('page'),!!current&&!env.overlay());
    atlas?.visible(current===2&&!env.overlay());
    shown=!!current&&!env.overlay();
  }
  /** R10: clear inline/animation-owned transforms, opacities, masks and stacking after a page wipe. */
  function resetSlideEl(el) {
    if(!el)return;
    el.style.transform='';el.style.opacity='';
    el.style.webkitMaskImage='';el.style.maskImage='';
    el.style.webkitMaskSize='';el.style.maskSize='';
    el.style.webkitMaskRepeat='';el.style.maskRepeat='';
    el.style.zIndex='';
    for(const child of el.querySelectorAll('.fl-radio,.st-side,.st-space')){
      child.style.transform='';child.style.opacity='';
    }
  }
  // 17.0.6-Alpha1261230_8 T06（共享口径，对齐 APK）：大页面切换 = 旧页原地不动、透明度恒 1、垫在下层；
  // 新页在上层，从进场方向平移进场并渐显（透明度 0.15+0.85u），同时带 10° 倾角软边遮罩从进场侧向
  // 对侧扫开（软边宽约 6%，边位置 110% → -15%，倾角方向随进场方向翻号）。X→0 时主页由画布承接，
  // 新页没有 DOM 元素：旧 DOM 页保持原位与透明度 1，用同一把遮罩从进场侧擦除让主页露出。
  // 时长 260ms，缓动 u=1-(1-raw)^3；被打断时沿用 cancelSlide 的原地复位思路（go 先改 current 再取消）。
  const WIPE_TILT=10, WIPE_SOFT=6, WIPE_FROM=110, WIPE_TO=-15, WIPE_SPAN=WIPE_FROM-WIPE_TO, WIPE_MS=SLIDE_MS;
  function wipeMask(el,dir,erase,u){
    const b=WIPE_SOFT;
    // 遮罩边（渐变轴百分比）：dir+1（从右进）从 110% 扫到 -15%；dir-1（从左进）反向。
    const p=dir>0?(WIPE_FROM-u*WIPE_SPAN):(WIPE_TO+u*WIPE_SPAN);
    const angle=dir>0?(90-WIPE_TILT):(270+WIPE_TILT);
    // erase=false：新页显现区从进场侧向对侧展开；erase=true：旧页从进场侧向对侧被擦除（主页在画布上）。
    let css;
    if(dir>0)css=erase
      ?`linear-gradient(${angle}deg,#000 0%,#000 ${(p-b).toFixed(2)}%,transparent ${(p+b).toFixed(2)}%,transparent 100%)`
      :`linear-gradient(${angle}deg,transparent 0%,transparent ${(p-b).toFixed(2)}%,#000 ${(p+b).toFixed(2)}%,#000 100%)`;
    else css=erase
      ?`linear-gradient(${angle}deg,transparent 0%,transparent ${(p-b).toFixed(2)}%,#000 ${(p+b).toFixed(2)}%,#000 100%)`
      :`linear-gradient(${angle}deg,#000 0%,#000 ${(p-b).toFixed(2)}%,transparent ${(p+b).toFixed(2)}%,transparent 100%)`;
    el.style.webkitMaskImage=css;el.style.maskImage=css;
    el.style.webkitMaskSize='100% 100%';el.style.maskSize='100% 100%';
    el.style.webkitMaskRepeat='no-repeat';el.style.maskRepeat='no-repeat';
  }
  function updatePages(direction) {
    const panel=$('page');
    const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
    const prev=previous,next=current,d=direction>0?1:-1;
    shell.dataset.page=String(next);
    if(!direction||reduced||env.overlay()||!panel) {
      show($('team'),next===1);show($('map'),next===2);
      show($('page'),!!next&&!env.overlay());
      atlas?.visible(next===2&&!env.overlay());
      if(!next||next===2)cancelBinding();
      return;
    }
    const prevEl=prev===1?$('team'):prev===2?$('map'):null;
    const nextEl=next===1?$('team'):next===2?$('map'):null;
    show($('page'),true);
    show($('team'),prev===1||next===1);
    show($('map'),prev===2||next===2);
    resetSlideEl(prevEl);resetSlideEl(nextEl);
    (prev===2||next===2)&&atlas?.visible(true);
    // 17.0.6-Alpha1261230_8 T06 层序：旧页原地不动、透明度恒 1（z=1 垫底）；新页在上层（z=2）
    // 平移渐显进场。X→0 主页由画布承接，新页无 DOM 元素，旧页单独置顶等待遮罩擦除。
    if(prevEl)prevEl.style.zIndex='1';
    if(nextEl)nextEl.style.zIndex='2';
    const token={prevEl,nextEl,anims:[],timer:0,raf:0};
    slide=token;shown=true;
    const finish=()=>{
      if(slide!==token)return;
      slide=null;clearTimeout(token.timer);
      (token.raf)&&(()=>{try{cancelAnimationFrame(token.raf);}catch{}})();
      for(const el of [prevEl,nextEl])resetSlideEl(el);
      (prevEl&&prevEl!==nextEl)&&(prevEl.hidden=true);
      show($('page'),!!current&&!env.overlay());
      atlas?.visible(current===2&&!env.overlay());
      shown=!!current&&!env.overlay();
      try{env.pageSlideEnd&&env.pageSlideEnd(current,lastDirection);}catch{}
    };
    const t0=performance.now();
    // 17.0.6-Alpha1261230_8（对齐共享口径）：260ms / u=1-(1-raw)^3；全程只用 transform/opacity/mask，
    // GPU 合成、不触发布局。0→X 与 X↔Y 共用「新页上层平移渐显 + 倾斜软边遮罩」；X→0 时新页在画布上，
    // 改为对旧 DOM 页施加同一把遮罩（从进场侧擦除、原位不动、透明度恒 1），主页从画布渐显露出。
    const paintWipe=now=>{
      if(slide!==token)return;
      const raw=Math.min(1,Math.max(0,(now-t0)/WIPE_MS));
      const u=1-Math.pow(1-raw,3);
      if(nextEl){
        // 新页平移：进场侧 × 7% 画面宽 × (1-u)。dir+1 从右进（初始 +7% 向左归位），dir-1 反之。
        const span=Math.max(1,innerWidth)*0.07*(1-u);
        nextEl.style.transform='translate3d('+((direction>0?span:-span).toFixed(2))+'px,0,0)';
        nextEl.style.opacity=String(0.15+0.85*u);
        wipeMask(nextEl,d,false,u);
      }else if(prevEl){
        // X→0：旧 DOM 页原位、透明度恒 1，遮罩从进场侧向对侧扫开擦除。
        wipeMask(prevEl,d,true,u);
      }
      if(raw<1){try{token.raf=requestAnimationFrame(paintWipe);}catch{finish();}}
      else finish();
    };
    try{token.raf=requestAnimationFrame(paintWipe);}catch{finish();}
    token.timer=setTimeout(finish,WIPE_MS+180);
    if(!current||current===2)cancelBinding();
  }
  // 页面在星动栏上的水平位置：主页 0 居中、小队页 1 在左、星图页 2 在右（T06 进场方向依据）。
  const PAGE_X=[0,-1,1];
  function go(index,direction=0) {
    if(index===current||![0,1,2].includes(index))return;
    // 17.0.6：先更新 previous/current 再取消进行中的切页动画，避免 cancelSlide 按旧页位
    // 强制 show/清样式造成顶栏闪烁；cancelSlide 仅在真正滑动中清理（slide!=null 时才执行）。
    previous=current;current=index;selectedDot=null;
    cancelSlide();
    release();disarm();cancelBinding();env.cancelPresses();
    S.hits=[];S.hoverKey=null;
    if (shell.contains(document.activeElement))document.activeElement.blur();
    // 17.0.6-Alpha1261230_8：进场方向按页面的空间位置决定，而不是循环页序——小队页在星动栏左区、
    // 主页居中、星图页在右区：目标页在当前页右侧 → 从右进（+1），在左侧 → 从左进（-1）；
    // 小队页 ↔ 星图页直接切换同样按左右。滚轮/手势传入的 direction 只用来选目标页。
    direction=PAGE_X[index]>PAGE_X[previous]?1:-1;
    lastDirection=direction;
    updatePages(direction);paint();
    if(index===1&&linked&&!busy)refresh();
    env.pageChanged(index,direction);
  }
  function move(direction){go((current+direction+3)%3,direction);}
  function starStep(dir) {
    const nowMs=performance.now();
    if(nowMs-lastStarStep<260||!canSwitch())return;
    lastStarStep=nowMs;
    // 顶部微光指示由 cockpit 画布统一绘制并自动丝滑跟随 page，这里只切页。
    move(dir==='prev'?-1:1);
  }
  function starNudge() {
    // 17.0.6：滚轮/点击被核心门槛拒绝（导引未完成、弹层等）时的轻量提示——星动栏短暂高亮。
    shell.classList.add('star-nudge');
    clearTimeout(starGlowTimer);
    starGlowTimer=setTimeout(()=>shell.classList.remove('star-nudge'),430);
  }
  // ── 17.0.6-Alpha1261230_8 T11：星动栏激活态覆盖画布 ──────────────────────────────────────
  // cockpit.js 提供 window.SBStarBarLayer = { active(), rect(), draw(ctx,dpr,now) }：
  //   active() —— 星动栏是否处于激活态（量子/告警等向下展开的状态）；
  //   rect()   —— 激活态星动栏矩形，{x,y,w,h} CSS px、相对主画布左上角；
  //   draw()   —— 在外部透明画布上重画激活态星动栏，内部 translate(-rect.x,-rect.y)。
  // 激活态展开段超过 --top 的部分在小队/星图页被 .fl-pages 盖住（T11 根因），这里在页面层之上
  // （z-index 8，高于 .fl-starnav 的 7；语音菜单只在主页画布上出现，无需避让）挂一块透明覆盖画布：
  // active() 为真且当前页 ≠ 0 时显示，几何 = rect() 与「--top 以下区域」的交集
  // （上边 = max(rect.y, top)，下边 = rect.y+rect.h，宽 = rect.w），每帧调用 draw()。
  // 不激活或主页时隐藏——循环整体停掉，不产生任何开销；绝不动 --top（星图/小队页布局不跳动）。
  let starLayer=null,starLayerRaf=0,starLayerGeo='',pagesTopPx=0;
  function starLayerWanted() {
    // 显示门槛：非主页、无画布弹层、非预览，且 cockpit 声明星动栏处于激活态。
    if(current===0||env.overlay()||S.preview)return false;
    const layer=window.SBStarBarLayer;
    if(!layer||typeof layer.active!=='function')return false;
    try{return !!layer.active();}catch{return false;}
  }
  function starLayerStop() {
    if(starLayerRaf){try{cancelAnimationFrame(starLayerRaf);}catch{}starLayerRaf=0;}
    if(starLayer&&starLayer.style.display!=='none')starLayer.style.display='none';
  }
  function starLayerFrame() {
    starLayerRaf=0;
    const layer=window.SBStarBarLayer;
    if(!starLayerWanted()){starLayerStop();return;}
    if(!starLayer)starLayer=$('star-layer');
    if(!starLayer){starLayerStop();return;}
    let r=null;
    try{r=layer&&typeof layer.rect==='function'?layer.rect():null;}catch{}
    if(!r||![r.x,r.y,r.w,r.h].every(Number.isFinite)||r.w<=0||r.h<=0){starLayerStop();return;}
    // rect() 相对主画布左上角；覆盖画布钉在 .fleet（视口坐标）上，先换回视口坐标再与 --top 求交集。
    const cvL=Math.round(S.cvL||0),cvT=Math.round(S.cvT||0);
    const left=cvL+r.x,top=Math.max(cvT+r.y,pagesTopPx),bottom=cvT+r.y+r.h;
    if(bottom<=top){starLayerStop();return;}
    const w=Math.max(1,Math.round(r.w)),h=Math.max(1,Math.round(bottom-top));
    const dpr=Math.min(2.5,window.devicePixelRatio||1);
    const geo=left+','+top+','+w+','+h+','+dpr;
    if(geo!==starLayerGeo) {
      starLayerGeo=geo;
      starLayer.style.left=left+'px';starLayer.style.top=top+'px';
      starLayer.style.width=w+'px';starLayer.style.height=h+'px';
      const bw=Math.max(1,Math.round(w*dpr)),bh=Math.max(1,Math.round(h*dpr));
      if(starLayer.width!==bw||starLayer.height!==bh){starLayer.width=bw;starLayer.height=bh;}
    }
    starLayer.style.display='block';
    // 每帧重画：先清成全透明，设 dpr 基变换 + 顶部裁剪偏移（画布顶边 = max(rect.y, --top)），
    // 再交给 cockpit 的 draw(ctx,dpr,now)（其内部 translate(-rect.x,-rect.y) 完成坐标系对齐）。
    // 假设：draw() 不整体重置 setTransform（否则偏移丢失，联调时对齐此处即可）。
    const g=starLayer.getContext('2d');
    g.setTransform(1,0,0,1,0,0);
    g.clearRect(0,0,starLayer.width,starLayer.height);
    g.setTransform(dpr,0,0,dpr,0,0);
    g.translate(0,(cvT+r.y)-top);
    try{layer.draw(g,dpr,Date.now());}catch{}
    starLayerRaf=requestAnimationFrame(starLayerFrame);
  }
  function starLayerEnsure() {
    if(starLayerWanted()) {
      if(!starLayer)starLayer=$('star-layer');
      if(starLayer&&!starLayerRaf)starLayerRaf=requestAnimationFrame(starLayerFrame);
    } else starLayerStop();
  }
  function bindStarNav() {
    // 触摸/APK Web/EXE 鼠标：点击星动栏 左40%/中20%/右40% = 小队页(1)/主页面(0)/星图页(2)。
    // id 与 DOM 完全一致（fl-star-z0/z1/z2），直接按完整 id 查询。
    // 17.0.6-Alpha1261230_8 T11：三区在所有页都截得住星动栏频段的指针，画布(#cockpit)自己的
    // pointermove 监听收不到——把 pointermove 以同坐标合成事件转发给画布，保证 cockpit 的悬停
    // 跟手状态（S.pointerPos/S.hoverKey，星动栏跟手光团等）在小队/星图页与主页完全一致。
    // pointerdown 不转发：切页动作三区自身已与主页 '__notif' 分区同口径，且转发会造成画布侧
    // S.down 悬挂（合成事件的 setPointerCapture 会抛错被吞）。
    const forwardMove=e=>{
      try{
        canvas.dispatchEvent(new PointerEvent('pointermove',{clientX:e.clientX,clientY:e.clientY,
          pointerId:e.pointerId,pointerType:e.pointerType,buttons:e.buttons,isPrimary:e.isPrimary,bubbles:false}));
      }catch{}
    };
    for(const [id,page] of [['fl-star-z0',1],['fl-star-z1',0],['fl-star-z2',2]]) {
      const button=shell.querySelector('#'+id);if(!button)continue;
      button.addEventListener('pointermove',forwardMove);
      button.addEventListener('pointerdown',e=>{
        if(e.button!==0||e.isPrimary===false)return;
        e.preventDefault();
        const nowMs=performance.now();
        if(nowMs-lastStarStep<260||!canSwitch())return;
        lastStarStep=nowMs;
        go(page);
      });
      button.addEventListener('keydown',e=>{
        if(e.repeat||(e.key!=='Enter'&&e.key!==' '))return;
        e.preventDefault();
        const nowMs=performance.now();
        if(nowMs-lastStarStep<260||!canSwitch())return;
        lastStarStep=nowMs;
        go(page);
      });
    }
  }
  const fine=matchMedia('(pointer:fine)');
  function margin(width) {
    // Full-bleed: the old side gutters carried the page arrows. Both are gone now.
    navMargin=0;
    return navMargin;
  }
  // 17.0.6-Alpha1261230_8 T02：小队页渐变底。cockpit.js 提供 window.SBBgGradient.css(w,h) →
  // 可直接用作 CSS background-image 的字符串（纯色预设时返回 ''）。非空时把 #fl-team 的
  // background-image 换成该纵向渐变（页面区从 --top 顶起，与主页渐变同公式同色带）；
  // 纯色时清掉内联回落到样式表默认底（现状不变）。走 layout() 的几何/配色刷新链，
  // 字符串没变就不写 style，避免每帧样式抖动。星图页 #fl-map 背景由星图自绘，不参与。
  function applyPageGradient() {
    const page=$('team');if(!page)return;
    const g=window.SBBgGradient;
    let css='';
    if(g&&typeof g.css==='function') {
      const pw=Math.max(1,page.clientWidth||innerWidth),ph=Math.max(1,page.clientHeight||innerHeight);
      try{css=String(g.css(pw,ph)||'');}catch{css='';}
    }
    if(css===(page.dataset.grad||''))return;
    page.dataset.grad=css;
    page.style.backgroundImage=css;
  }
  function layout() {
    const y=Math.ceil((S.cvT||0)+S.ty+(L.top.y+L.top.h+9)*S.scale);
    pagesTopPx=y; // 17.0.6-Alpha1261230_8 T11：--top（顶栏下沿，视口坐标），供星动栏覆盖画布求交集
    const x=Math.round(S.tx+S.cvL);
    const bottom=Math.ceil(Math.max(0,innerHeight-(S.cvT+S.ty+S.DH*S.scale)));
    const height=innerHeight-y-bottom;
    const star=L.notif;
    const width=Math.max(1,Math.round(star.w*S.scale)),starY=Math.round(S.cvT+S.ty+star.y*S.scale);
    const band=Math.max(1,Math.floor(star.h*S.scale));
    let box={x:Math.round(S.cvL+S.tx+star.x*S.scale),y:starY,w:width,h:band};
    try {
      const r=window.SBStarBar?.rect?.();
      if(r&&[r.x,r.y,r.w,r.h].every(Number.isFinite)&&r.w>0&&r.h>0) {
        // cockpit exposes virtual-canvas coordinates. Fall back to CSS pixels if a build ever
        // returns the already converted rectangle.
        const scaledW=r.w*S.scale;
        const virtual=Math.abs(scaledW-width)<=Math.max(8,width*.35);
        box=virtual?{x:Math.round(S.cvL+S.tx+r.x*S.scale),y:Math.round(S.cvT+S.ty+r.y*S.scale),w:Math.max(1,Math.round(scaledW)),h:Math.max(1,Math.round(r.h*S.scale))}
          :{x:Math.round(S.cvL+r.x),y:Math.round(S.cvT+r.y),w:Math.max(1,Math.round(r.w)),h:Math.max(1,Math.round(r.h))};
      }
    } catch {}
    starBox=box;
    const starX=box.x,starRight=Math.max(0,Math.round(innerWidth-box.x-box.w)),starRadius=Math.max(7,Math.min(16,Math.round(Math.min(14,star.h*.16)*S.scale))),starTap=Math.max(44,Math.round(box.h));
    const key=[x,y,innerWidth,innerHeight,bottom,navMargin,width,starY,band,starX,box.y,box.w,box.h,starRight,starRadius,starTap].join();
    if(key!==geometryKey) {
      geometryKey=key;
      for (const [k,v] of Object.entries({top:y,left:x,right:Math.max(0,innerWidth-x-S.W*S.scale),bottom,nav:navMargin,
        centerY:y+height*.5,starY:box.y,starX,starW:box.w,starH:box.h,starRight,starRadius,starTap})) shell.style.setProperty('--'+k,Math.round(v)+'px');
      shell.classList.toggle('is-tight',height<460);
      shell.classList.toggle('is-compact',band<46);
      atlas?.resize();
    }
    const p=palette();
    const colors=[p.bg,p.panel,p.panel2,p.mint,p.cream,p.line,p.line2,p.dim,p.red,p.yellow,p.sky,p.lime,p.light];
    const key2=colors.join();
    if(key2!==paletteKey) {
      paletteKey=key2;
      const light=!!p.light;
      for(const [k,n] of Object.entries({base:p.bg,panel:p.panel2||p.panel,accent:p.mint,ink:p.cream,rule:p.line2,
        dim:p.dim,alert:p.red||0xff6771,gold:p.yellow||p.hot,sky:p.sky||p.mint,ok:p.lime||p.mint}))
        shell.style.setProperty('--'+k,rgb(n));
      shell.classList.toggle('is-light',light);
      shell.style.colorScheme=light?'light':'dark';
      atlas?.resize();
    }
    applyPageGradient(); // 17.0.6-Alpha1261230_8 T02：小队页渐变底随几何/配色刷新链走
  }
  function draw() {
    if(!L.top||!S.bootDone){shell.hidden=true;return;}
    qtSample(S.snap); // R9: keep QT start/interrupt hints fresh even when the map is closed
    const ready=uiReady();
    show(shell,ready);
    if(!ready){starLayerStop();return;}
    if(languageKey!==language())shellInit();
    layout();
    starLayerEnsure(); // 17.0.6-Alpha1261230_8 T11：星动栏激活态覆盖画布按帧接管/停表
    const blocking=env.overlay(),visible=!!current&&!blocking;
    const switchable=canSwitch();
    // 17.0.6：切页动画进行中冻结 can-nav/is-urgent 的 class 切换，避免动画期间顶栏区抖动；动画结束后恢复。
    if(!slide){
      // In preview the whole star bar is the "exit preview" control; keep it tappable on touch.
      shell.classList.toggle('can-nav',switchable&&!S.preview);
    }
    if(visible!==shown){
      shown=visible;
      if(!slide){show($('page'),visible);atlas?.visible(visible&&current===2);}
    }
    if (held&&(!switchable||!talkAllowed()))release();
    if(armed&&(blocking||binding||!writable()))disarm();
    const urgent=env.urgent()||blocking||S.ringOpen;
    if(!slide&&modeHint!==String(urgent)) {modeHint=String(urgent);shell.classList.toggle('is-urgent',!!urgent);}
    if (deferred&&Date.now()-lastDisplay>95||Date.now()-lastDisplay>850)paint();
  }
  function dot(id) {
    if(!member(id))return;
    selectedDot={id,until:Date.now()+3200};
  }
  function dots() {
    if(!inSquad()||current||env.overlay()||S.ringOpen||!uiReady())return [];
    return data.room.members.map(m=>({id:m.id,text:safe(m.name),selected:selectedDot?.id===m.id&&selectedDot.until>Date.now(),
      tone:tone(m),status:stateTitle(m),online:!!m.online,self:m.id===data.selfId,tx:m.transmitting&&m.online}));
  }
  function overStar(e) {
    // 上下各外扩 12px，降低鼠标悬停命中门槛。
    return !!(starBox&&e.clientX>=starBox.x&&e.clientX<=starBox.x+starBox.w&&e.clientY>=starBox.y-12&&e.clientY<=starBox.y+starBox.h+12);
  }
  function onStarWheel(e) {
    // The star bar is the only wheel-to-page region. Map zoom, lists, modals and inputs are
    // untouched: everything below the top band belongs to the page itself.
    if(!overStar(e)||e.ctrlKey)return;
    if(activeInput(e.target)||activeInput(document.activeElement))return;
    // 17.0.6：canSwitch 拒绝时不再无声返回——星动栏短暂高亮提示（核心阻塞如导引未完成仍保持拒绝）。
    if(!canSwitch()){starNudge();return;}
    const nowMs=performance.now();
    if(nowMs<wheelLock){e.preventDefault();return;}
    const dy=e.deltaY*(e.deltaMode?12:1);
    if(!dy||Math.abs(dy)<0.5)return;
    e.preventDefault();e.stopPropagation();
    wheelLock=nowMs+260;
    starStep(dy>0?'next':'prev');
  }
  // R8-7 (user): big pages switch ONLY from the 星动栏 (wheel on EXE, invisible left/right tap
  // zones on touch). The old anywhere-swipe and map-edge page gestures are disabled, so normal
  // page content never changes the top-level page. We still track active fingers to keep the
  // radio PTT release interlock accurate.
  const fingers=new Set();
  const fingerDown=e=>{if(e.pointerType!=='mouse')fingers.add(e.pointerId);};
  const fingerUp=e=>{fingers.delete(e.pointerId);};
  shell.addEventListener('click',click);
  shell.addEventListener('input',input);
  shell.addEventListener('change',changed);
  document.addEventListener('pointerdown',fingerDown,true);
  document.addEventListener('pointerup',fingerUp,true);
  document.addEventListener('pointercancel',fingerUp,true);
  document.addEventListener('keydown',captureKey,true);
  document.addEventListener('keyup',captureKey,true);
  document.addEventListener('focusin',e=>{if(activeInput(e.target))release();});
  document.addEventListener('lostpointercapture',fingerUp,true);
  try{layout();}catch{} // 17.0.6：绑定滚轮前先算一次 layout，保证首帧 starBox 可用（滚轮切页不再空转）
  window.addEventListener('wheel',onStarWheel,{capture:true,passive:false});
  const lose=()=>{fingers.clear();release();disarm();cancelBinding();};
  window.addEventListener('blur',lose);
  window.addEventListener('pagehide',lose);
  document.addEventListener('visibilitychange',()=>{if(document.hidden)lose();});
  shell.hidden=true;
  shellInit();
  ensurePlaceIndex().then(()=>{try{paint();}catch{}});
  const publicApi=Object.freeze({get page(){return current;},get lastDirection(){return lastDirection;},
    transitionMs:SLIDE_MS,transitionEasing:SLIDE_EASE,isSliding:()=>!!slide,
    canOpenRelease:()=>!held&&!binding&&!busy&&!radioPending&&!data.radio.transmitting&&!armed&&!requestPending.size&&!fingers.size&&!env.modal()&&!env.overlay(),
    margin,draw,go,receive,online,disconnect,release,dots,dot,ownsStarWheel:true,starRect:()=>starBox?{...starBox}:null,
    clock(serverMs){if(Number.isFinite(serverMs))offset=serverMs-Date.now();},
    markSquadMarker,clearSquadMarker,squadMarkers});
  runtime=publicApi;
  try{window.__sbFleet=publicApi;}catch{}
  return publicApi;
}
window.SBFleet=Object.freeze({create,runtime:()=>runtime});
})();
