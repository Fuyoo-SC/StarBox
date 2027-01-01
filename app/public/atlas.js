/* Local, location-level navigation (v2, 2D-only).
   GALAXY overview → SYSTEM 2D → station/moon detail via zoom. Only reviewed jump links
   and inferred QT reference points are used for route hints. Nothing is sent to the game. */
(() => {
'use strict';
// Shared CN/EN place-name rotation: 4s per language, ~250ms fade. atlas.js loads
// before fleet.js, so it defines the single clock used by both pages.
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
const STORAGE='starbox.atlas.v1';
const SUPPORTED_GAME='5.0.0-LIVE.13486822', SUPPORTED_CATALOG='2026.12.27-1';
const PAGE_SIZE=10, MAX_PAGES=5, MAX_MARKS=50, LIST_STEP=40;
const DBL_TAP_MS=450, DBL_TAP_DIST=18;
const SMALL_LABEL_MIN_REL=3.5, FULL_TANK_RANGE_M=60_000_000_000;
const FUEL_OK='#6EC8FF', FUEL_LOW='#FF6B6B';
const STAR_FALLBACK={Nyx:{color:'#7FE3FF',color2:'#2FA8FF'},Pyro:{color:'#FF8E4F',color2:'#D94B22'},Stanton:{color:'#FFD27A',color2:'#FFF1C2'}};
// 2D-only zoom ladder (relative to each view's fit zoom):
// galaxy overview → zoom 2.05× auto-enters the nearest system; system overview → up to 220×
// (station/moon detail, starts at 16×); R9 allows zooming out to 0.35× fit while still showing
// the whole system; only a further wheel/pinch below 0.35× fit returns to galaxy. A focused
// place releases at 2.0×. There is no 3D focus layer.
const GALAXY_ENTER=2.05, MAX_DETAIL_REL=1900, STATION_LEVEL=16, PLANET_LEVEL=5;
const FOCUS_RETURN_REL=2.0, SYSTEM_MIN_REL=.35, SYSTEM_LEAVE_REL=.35, GALAXY_MIN_REL=.6;
// APK StarMap parity: fixed quantum-route blue (theme-independent, StarMap.java:232) and the
// zoom-limit ripple window (ZOOM_LIMIT_MS, StarMap.java:102).
const QT_BLUE='#4FB6FF',QT_BLUE_HI='#6EC8FF',QT_BLUE_PALE='#D8F4FF';
const QT_CREAM='#F5EFE0',QT_TEXT='#DDF3FF',QT_NO_ETA='--:--';
const ZOOM_LIMIT_MS=640;
// R9 unified body scale (shared with android-map): all moons equal, all planets = 2×moon,
// all stars = 2×planet (4×moon). No subject/context/selection-dependent radius.
// Caps are RADII: moon/base=.0225, planet=.045, star=.09 → at 1600×1000 (base=1000) the
// highest zoom has moon Ø45px, planet Ø90px, star Ø180px. (Agreed with android-map R9.)
const BODY_MOON_COEF=.0034, BODY_MOON_EXP=.479, BODY_MOON_MAX=.125, BODY_PLANET_FACTOR=2, BODY_STAR_FACTOR=4;
// APK StarMap.R9_GROUND_RING_GAP（92）：主城绕母体的径向环层基准间距。
const R9_GROUND_RING_GAP=5;
// R10: all ground POIs are removed from the star map except the four major cities.
const GROUND_TYPES=new Set(['LandingZone','Outpost','PointOfInterest','NavPoint']);
const REMOVED_GROUND=new Set(['Outpost','PointOfInterest','NavPoint']);
const CITY_IDS=new Set(['Area18','Orison','Lorville','NewBabbage']);
const CITY_KEYS=new Set(['area18','lorville','newbabbage','orison','18区','罗威尔','新巴贝奇','奥里森']);
const isRemovedGround=n=>!!n&&REMOVED_GROUND.has(n.type);
const isCity=n=>{
  if(!n||n.type!=='LandingZone')return false;
  if(['name','en','zh'].some(k=>CITY_KEYS.has(norm(n[k]||''))))return true;
  return /area.?18|orison|lorville|new.?babbage/i.test(String(n.id||''));
};
const PEER_PREFIX='P:', MARK_NODE_RE=/^[A-Za-z0-9_.:-]{1,64}$/;
const finite=Number.isFinite;
const fraction=v=>finite(v)&&v>=0&&v<=1;
const point=n=>!!n&&n.positionKnown!==false&&fraction(n.x)&&fraction(n.y);
const hasXYZ=n=>Array.isArray(n?.xyz)&&n.xyz.length===3&&n.xyz.every(finite);
// Valid projected world position (metres after the APK display transform). `point()` keeps its
// original meaning: a verified chart-fraction coordinate (catalog x/y or a free marker).
const okPos=p=>!!p&&finite(p.x)&&finite(p.y);
const clamp=(v,lo,hi)=>Math.max(lo,Math.min(hi,v));
const text=v=>String(v??'').replace(/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/g,' ').trim().slice(0,220);
const norm=s=>text(s).normalize('NFKC').toLocaleLowerCase().replace(/[\s_'’"()（）\-·.,:：/\\]/g,'');
const clean=s=>typeof s==='string'&&s.trim().length>0;
const byId=(a,b)=>String(a.id).localeCompare(String(b.id));
const same=(a,b)=>!!(a&&b&&a.kind===b.kind&&a.id===b.id);
const stale=(v,t)=>!finite(v)||v<=0||t-v>15000||v-t>3500;
const isPeer=t=>['member','rescue'].includes(t?.kind);
const hot=n=>n?.type==='Star';
const easeOut=t=>1-Math.pow(1-clamp(t,0,1),3);
const rank={Star:0,JumpPoint:1,Planet:2,Moon:3,LandingZone:4,Manmade:5,LagrangePoint:5,Manmade_VisibleOnInteraction:6,Outpost:7,Asteroid_ValidQT:8,Asteroid:9,PointOfInterest:9,NavPoint:9};
const PRIORITY=type=>rank[type]??9;
const CANDIDATE_PRIORITY={Star:0,Planet:1,Moon:2,JumpPoint:3,Manmade:3,Manmade_VisibleOnInteraction:4,LagrangePoint:4,LandingZone:5,Asteroid_ValidQT:6,Outpost:7,Asteroid:8,PointOfInterest:8,NavPoint:8};
const DRAW_TYPES=new Set(['Star','Planet','Moon','JumpPoint','Manmade','Manmade_VisibleOnInteraction','LagrangePoint','Asteroid_ValidQT']);
// R10: map shows celestial bodies, jump gates, stations and the four major cities only.
const MAP_TYPES=new Set(['Star','Planet','Moon','JumpPoint','Manmade','Manmade_VisibleOnInteraction','LagrangePoint']);
// R10: the only ground sites allowed on the map are the four golden major cities.
const isGroundCity=n=>isCity(n);
// Android-aligned conservative heuristic (locations.json carries no QT flag). These types are
// treated as direct-quantum reference points; facilities named *Gateway* are jump gates.
const QT_TYPES=new Set(['Star','Planet','Moon','JumpPoint','LagrangePoint','Asteroid_ValidQT']);
const ALIASES={
  stanton:['斯坦顿星系','stanton system'],pyro:['派罗星系','pyro system'],nyx:['尼克斯星系','nyx system'],
  microtech:['微科星','micro tech'],arccorp:['弧光星','arc corp'],crusader:['十字军星'],hurston:['赫斯顿星'],
  area18:['18区','area 18'],newbabbage:['新巴贝奇市','new babbage city'],lorville:['洛维尔市'],orison:['奥里森市'],
  everusharbor:['埃弗鲁斯'],porttressler:['特雷斯勒'],seraphimstation:['炽天使']
};
const labels={
  Star:'恒星',Planet:'行星',Moon:'卫星',LandingZone:'着陆区',JumpPoint:'跳跃点',Manmade:'空间站',
  Manmade_VisibleOnInteraction:'轨道设施',LagrangePoint:'拉格朗日点',Outpost:'前哨站',NavPoint:'导航点',
  PointOfInterest:'兴趣点',Asteroid:'小行星',Asteroid_ValidQT:'可跃迁小行星'
};
const labelsEn={
  Star:'Star',Planet:'Planet',Moon:'Moon',LandingZone:'Landing zone',JumpPoint:'Jump point',Manmade:'Station',
  Manmade_VisibleOnInteraction:'Orbital facility',LagrangePoint:'Lagrange point',Outpost:'Outpost',NavPoint:'Nav point',
  PointOfInterest:'Point of interest',Asteroid:'Asteroid',Asteroid_ValidQT:'QT asteroid'
};
const TYPES=[
  ['all','全部地点','All places'],['worlds','星系与星球','Worlds'],['ports','站点与着陆区','Ports'],
  ['gate','已核实跃迁门','Gates']
];
const SYS_HUE={Pyro:'#ff9a6b',Nyx:'#9ec4ff',Stanton:'#ffd98a'};
const PLANET_HUE=['#8bb8f5','#ac94d8','#87ccce','#e1a06c','#b8ccdf','#cd907b','#88bca1'];
const QT_HUES=['#ffd98a','#9ec4ff','#ff9a6b'];
const rgbaInt=(n,a=1)=>'rgba('+((n>>>16)&255)+','+((n>>>8)&255)+','+(n&255)+','+clamp(a,0,1)+')';
const hexA=(hex,a=1)=>{const n=parseInt(String(hex).slice(1),16);return rgbaInt(n,a);};
const hashStr=s=>{let h=2166136261;for(let i=0;i<String(s).length;i++){h^=String(s).charCodeAt(i);h=Math.imul(h,16777619);}return h>>>0;};
const planetHue=name=>PLANET_HUE[hashStr(name)%PLANET_HUE.length];
const systemHue=name=>SYS_HUE[name]||'#ffd98a';
// Celestial appearance metadata (radius / colors / surface pattern) is carried by
// locations.json for every Star/Planet/Moon. Unknown values fall back to the old hues.
const HEX6=/^#[0-9a-f]{6}$/i;
const bodyColor=n=>{
  let c=text(n?.color);const fb=n?.type==='Star'?STAR_FALLBACK[text(n?.name)]:null;
  if(fb&&(!HEX6.test(c)||(text(n?.name)==='Nyx'&&c.toUpperCase()==='#FFB36B')))c=fb.color;
  return HEX6.test(c)?c:'#a9c0d6';
};
const bodyColor2=n=>{
  let c=text(n?.color2);const fb=n?.type==='Star'?STAR_FALLBACK[text(n?.name)]:null;
  if(fb&&(!HEX6.test(c)||(text(n?.name)==='Nyx'&&bodyColor(n)==='#7FE3FF'&&c.toUpperCase()==='#FF7A3C')))c=fb.color2;
  return HEX6.test(c)?c:'#3c4c5e';
};
const bodyPattern=n=>text(n?.pattern).toLowerCase()||(n?.type==='Star'?'star':'rocky');
const mixHex=(a,b,t)=>{
  const pa=HEX6.test(a)?a:'#888888',pb=HEX6.test(b)?b:'#333333';
  const ai=parseInt(pa.slice(1),16),bi=parseInt(pb.slice(1),16);
  const k=clamp(t,0,1);
  const ch=sh=>Math.round(((ai>>sh)&255)*(1-k)+((bi>>sh)&255)*k);
  return 'rgb('+ch(16)+','+ch(8)+','+ch(0)+')';
};
const toHex6=v=>{
  if(typeof v==='string'&&HEX6.test(v.trim()))return v.trim().toUpperCase();
  if(Number.isFinite(Number(v)))return '#'+((Number(v)>>>0)&0xffffff).toString(16).padStart(6,'0').toUpperCase();
  return '';
};
// 17.0.6-Alpha1261230_8 APK 对齐（C.lighten，StarMap.java 大量使用）：向白色混合。
const lightenHex=(hex,f)=>{
  const p=toHex6(hex)||'#888888',n=parseInt(p.slice(1),16),k=clamp(f,0,1);
  const r=Math.min(255,Math.round(((n>>16)&255)+(255-((n>>16)&255))*k));
  const g=Math.min(255,Math.round(((n>>8)&255)+(255-((n>>8)&255))*k));
  const b=Math.min(255,Math.round((n&255)+(255-(n&255))*k));
  return '#'+((1<<24)|(r<<16)|(g<<8)|b).toString(16).slice(1).toUpperCase();
};
// Java String.hashCode()（星体噪声图案与 APK StarMap.hs 逐值一致的前提）。
const javaHash=s=>{
  let h=0;const t=String(s??'');
  for(let i=0;i<t.length;i++)h=(Math.imul(h,31)+t.charCodeAt(i))|0;
  return h;
};
// APK StarMap.hs(id,k)（2731-2735）：确定性 0..1 伪随机，salt 区分不同用途。
const hs=(id,k)=>{
  let h=(Math.imul(javaHash(id),0x9E3779B1)+Math.imul(k,0x85EBCA77))|0;
  h^=h>>>15;h=Math.imul(h,0x2C1B3C6D);h^=h>>>12;h=Math.imul(h,0x297A2D39);h^=h>>>15;
  return (h&0x7fffffff)/0x7fffffff;
};
// APK StarMap.hashAngle(id)（1415-1419）：无坐标天体的确定性方位角。
const hashAngleRad=id=>{
  let h=javaHash(id);
  h^=h>>>16;h=Math.imul(h,0x7feb352d);h^=h>>>15;
  return ((h&0x7fffffff)%360)*Math.PI/180;
};
// ?debug=1 时才计算布局/轨道调试序列化（热路径零分配的一部分）。
const DIAG=(()=>{try{return new URLSearchParams(location.search).has('debug');}catch{return false;}})();
const mixHex6=(a,b,t)=>{
  const pa=toHex6(a)||'#888888',pb=toHex6(b)||'#333333',ai=parseInt(pa.slice(1),16),bi=parseInt(pb.slice(1),16),k=clamp(t,0,1);
  const ch=sh=>Math.round(((ai>>sh)&255)*(1-k)+((bi>>sh)&255)*k);
  return '#'+((1<<24)|(ch(16)<<16)|(ch(8)<<8)|ch(0)).toString(16).slice(1).toUpperCase();
};
// Per-channel clamp (APK mapBgColor: Math.min per channel, never a proportional scale-down).
const chanMin=(h,rM,gM,bM)=>{
  const p=toHex6(h)||'#050D18',n=parseInt(p.slice(1),16);
  const r=Math.min(rM,(n>>16)&255),g=Math.min(gM,(n>>8)&255),b=Math.min(bM,n&255);
  return '#'+((1<<24)|(r<<16)|(g<<8)|b).toString(16).slice(1).toUpperCase();
};
// R8 theme-derived map colors, line-by-line port of StarMap.mapBgColor() (1529-1552):
// bg = mix(#050D18, C.MINT, .10); when the theme bg's Rec.709 luminance < 95 the theme bg is
// mixed in at .25 (dark themes); the galaxy overview then clamps channels to min(58,58,64).
// In-system views add the system tint (Nyx 0x0F4E52 / Pyro 0x5A2E10 / Stanton 0x12325E) at .62
// and clamp every channel to 68 (see drawBackdrop). Values stay theme-linked (C.MINT / C.BG).
const themeMap=p=>{
  const mint=toHex6(p?.mint)||'#6EC8FF',bg=toHex6(p?.bg)||'#050D18',sky=toHex6(p?.sky)||mint;
  let dark=mixHex6('#050D18',mint,.10);
  const nb=parseInt(bg.slice(1),16);
  const lum=.2126*((nb>>16)&255)+.7152*((nb>>8)&255)+.0722*(nb&255);
  if(lum<95)dark=mixHex6(dark,bg,.25);
  return {bg:chanMin(dark,58,58,64),orbit:mixHex6(mixHex6(sky,mint,.5),'#FFFFFF',.25),band:mixHex6(mint,sky,.4)};
};
const looseName=s=>norm(s).replace(/(空间站|空間站|太空站|station|stn|站)/g,'');
const bodyRng=seed=>{let s=(seed>>>0)||1;return ()=>{s=(Math.imul(s,1664525)+1013904223)>>>0;return s/4294967296;};};
const clip=(s,max=30)=>{const v=text(s);return v.length>max?v.slice(0,max-1)+'…':v;};
const formatDistance=m=>{
  if(!finite(m)||m<0)return '—';
  if(m>=1e12)return (m/1e12).toFixed(2)+' Tm';
  if(m>=1e9)return (m/1e9).toFixed(2)+' Gm';
  if(m>=1e6)return (m/1e6).toFixed(1)+' Mm';
  if(m>=1e3)return Math.round(m/1e3)+' km';
  return Math.round(m)+' m';
};
const formatEta=sec=>{
  if(!finite(sec)||sec<0)return '—';
  const total=Math.max(0,Math.round(sec));
  if(total<60)return total+w_(' 秒','s');
  const m=Math.floor(total/60),s=total%60;
  if(m<60)return m+':'+String(s).padStart(2,'0');
  return Math.floor(m/60)+':'+String(m%60).padStart(2,'0')+':'+String(s).padStart(2,'0');
};
// Localisation helper usable before create() binds its w(). Replaced inside create().
let w_=(cn,en)=>cn;
function parseChart(raw) {
  if(raw?.schema!==1 || !clean(raw.version)||!clean(raw.gameVersion)||!clean(raw.source))throw Error('format');
  if(raw.gameVersion!==SUPPORTED_GAME)throw Error('game');
  if(raw.version!==SUPPORTED_CATALOG)throw Error('catalog');
  if(raw.authorized!==true||!clean(raw.license))throw Error('license');
  const until=Date.parse(raw.validUntil);
  if(!finite(until)||!Array.isArray(raw.nodes)||raw.nodes.length<1||raw.nodes.length>30000||!Array.isArray(raw.edges))throw Error('format');
  const nodes=new Map(),labelsByName=new Map(),links=new Map(),systems=[],gates=new Set();
  for(const n of raw.nodes) {
    if(!clean(n?.id)||n.id.length>180||nodes.has(n.id)||!clean(n.name)||!clean(n.type)||
       n.parent!==null&&!clean(n.parent)||!(fraction(n.x)&&fraction(n.y)||n.x===null&&n.y===null))throw Error('invalidNode');
    if ((n.positionKnown===false&&n.x!==null)||(n.positionKnown===true&&!point(n)))throw Error('invalidNode');
    if(Array.isArray(n.xyz)&&(n.xyz.length!==3||!n.xyz.every(finite)))throw Error('invalidNode');
    if(n.parent===null){if(!hot(n))throw Error('root');systems.push(n);}
    const extra=[];
    for(const key of [norm(n.name),norm(n.en),norm(n.zh),norm(n.id)])if(ALIASES[key])extra.push(...ALIASES[key]);
    const aliases=[...new Set([n.name,n.en,n.zh,n.id,...(Array.isArray(n.aliases)?n.aliases:[]),...extra].filter(clean).map(norm).filter(Boolean))];
    nodes.set(n.id,{...n,
      radius:finite(n.radius)&&n.radius>0?n.radius:null,
      color:clean(n.color)?n.color:'',color2:clean(n.color2)?n.color2:'',pattern:clean(n.pattern)?n.pattern:'',
      terms:aliases});
    for(const name of aliases) {
      if(!labelsByName.has(name))labelsByName.set(name,[]);
      labelsByName.get(name).push(n.id);
    }
  }
  const lineage=n=>{
    const path=[n],seen=new Set([n.id]);
    while(n.parent!==null){
      if(seen.has(n.parent)||!nodes.has(n.parent)||path.length>24)throw Error('hierarchy');
      n=nodes.get(n.parent);seen.add(n.id);path.unshift(n);
    }
    return path;
  };
  for(const n of nodes.values()){
    n.chain=lineage(n);
    if(clean(n.system)&&norm(n.system)!==norm(n.chain[0].name))throw Error('system');
  }
  const edges=[];
  const add=(a,b,e)=>{
    if(!links.has(a))links.set(a,new Map());
    if(links.get(a).has(b))throw Error('edge');
    links.get(a).set(b,e);
  };
  for (const edge of raw.edges){
    if(!nodes.has(edge?.from)||!nodes.has(edge?.to)||edge.from===edge.to||nodes.get(edge.from).structural||
        nodes.get(edge.to).structural||typeof edge.bidirectional!=='boolean')throw Error('edge');
    if(!(edge.verified===true&&clean(edge.source)))continue;
    add(edge.from,edge.to,edge);
    if(edge.bidirectional)add(edge.to,edge.from,edge);
    edges.push(edge);gates.add(edge.from);gates.add(edge.to);
  }
  const entries=[...nodes.values()].filter(n=>!n.structural).sort((a,b)=>
    (gates.has(b.id)?1:0)-(gates.has(a.id)?1:0)||PRIORITY(a.type)-PRIORITY(b.type)||a.name.localeCompare(b.name)||byId(a,b));
  function resolve(path) {
    const terms=(Array.isArray(path)?path:[path]).filter(clean).map(norm).filter(Boolean);
    if(!terms.length)return null;
    let choices=(labelsByName.get(terms.at(-1))||[]).map(id=>nodes.get(id)).filter(n=>!n.structural);
    if(!choices.length)return null;
    for(let i=0;i<terms.length-1;i++) {
      const token=terms[i];
      if(!labelsByName.has(token))continue;
      choices=choices.filter(n=>n.chain.some(p=>p.terms.includes(token)));
    }
    return choices.length===1?choices[0]:null;
  }
  const fresh=()=>Date.now()<=until;
  function route(a,b) {
    if(!fresh()||!a||!b||a.id===b.id||!nodes.has(a.id)||!nodes.has(b.id))return [];
    const queue=[a.id],prev=new Map([[a.id,null]]);
    for(let i=0;i<queue.length;i++){
      const id=queue[i];
      for(const next of links.get(id)?.keys()||[]) {
        if(prev.has(next))continue;
        prev.set(next,id);
        if(next===b.id) {
          const seq=[];let end=next;
          while(end){seq.unshift(nodes.get(end));end=prev.get(end);}
          return seq;
        }
        queue.push(next);
      }
    }
    return [];
  }
  const systemPositions={};
  if(raw.systemPositions&&typeof raw.systemPositions==='object')for(const [k,v] of Object.entries(raw.systemPositions)){
    if(clean(k)&&v&&['x','y','z'].every(a=>finite(v[a])))systemPositions[k]={x:v.x,y:v.y,z:v.z};
  }
  const {version,gameVersion,source,license,validUntil}=raw;
  const systemRotations=raw.systemRotations&&typeof raw.systemRotations==='object'?raw.systemRotations:null;
  return {version,gameVersion,source,license,validUntil,systemPositions,systemRotations,systems:systems.map(n=>nodes.get(n.id)),entries,nodes,edges,gates,links,route,resolve,fresh};
}
function preferences() {
  let saved=null,broken=false;
  try{
    const value=localStorage.getItem(STORAGE);
    if(value) {
      saved=JSON.parse(value);
      if(!Array.isArray(saved?.favorites)||!Array.isArray(saved?.marks)||
         !saved.favorites.every(clean)||!saved.marks.every(m=>clean(m?.id)&&clean(m.name)&&(point(m)||clean(m.node))))throw Error('format');
    }
  } catch {saved=null;broken=true;}
  return {favorites:new Set(saved?.favorites||[]),marks:new Map((saved?.marks||[]).map(m=>[m.id,m])),broken};
}
function create(args) {
  const {el,w,icon,feedback,show,label,room,me,member,hostNow,now,rescues,stateTitle,tone,shortId,fmtTime,saved}=args;
  w_=w;
  let alive=true,enabled=false,epoch=0,loading=false,chart=null,error='';
  const cn=()=>args.language()==='zh';
  const prefs=preferences();
  let mode='galaxy',system=null,focus=null,destination=null,start=null;
  let view={x:.5,y:.5,zoom:1},viewTouched=false;
  let gview={x:.5,y:.5,zoom:1},gviewTouched=false;
  let viewSystem='';
  let query='',composing=false,compositionEndedAt=0;
  let listMode='places',typeFilter='all',limit=LIST_STEP;
  let marksOpen=false,markPage=0;
  let crewHidden=false;
  let editor=null,dropMode=false,confirmErase='',confirmEraseUntil=0;
  let motion=null,dirty=true,raf=0,cw=0,ch=0,dpr=1;
  let field=null,hover=null,labelHits=[],galaxyHits=[],visibleList=[];
  let pointerMap=new Map(),gesture=null;
  let listStamp='',detailStamp='',rightStamp='',crumbStamp='';
  let resultRows=new Map();
  let systemFitCache=new Map();
  let galaxyCache=null,safeKey='';
  let lastTapAt=0,lastClick=null;
  let boundaryAt=0,boundaryDir='',boundaryX=0,boundaryY=0;
  let quantumRoutesCache=[];
  let flowTimer=0,themeKey='';
  let surfaceVarKey='';
  let routeDebug=[];
  let playerTrack=null;
  let layoutNodes=[]; // last per-node layout (screen/world) for diagnostics (?debug=1 only)
  let orbitDebug=[];
  let recenterId='';
  // 17.0.6-Alpha1261230_8（T04）：热路径复用的数组/缓冲——每帧只清空不重建。
  const drawOrder=[];
  const specBuf=[];
  const labelRectBuf=[];
  const quantumEta=new Map();
  const rotatedCache=new Map();
  // ---- 17.0.6-Alpha1261230_8（B-1/B-3-1）：APK StarMap.ensureR9Layout 的网页移植 ---------------
  // 屏幕空间求解 + 桶化缓存（StarMap.java 1447-1602、radialPush 1426-1444、r9PosKey 1451-1464）：
  // 恒星/顶层行星取真实投影；每颗行星的卫星系统用统一径向放大 needOut/maxRaw + minD 下限
  // （全部卫星塌缩到同一圈 → 每行星一圈轨道环，不再逐子体等比放大出多圈嵌套环）；设施/主城沿
  // 「锚体→自身」真实方向 radialPush。key = (系统, 资料版本, rel 1.5% 桶, 相机 6px 桶, 尺寸,
  // 选中/本机地点)，跨桶才重算；桶内平移复用上一次的屏幕位置（与 APK 一致的步进式平移）。
  const r9Screen=new Map(); // id -> [sx,sy,wx,wy]（wx/wy 为求解时相机反解的世界坐标）
  let r9Key='';
  function radialPush(x,y,r,ux,uy,occ) {
    for(let iter=0;iter<64;iter++){
      let hit=false;
      for(let i=0;i<occ.length;i++){
        const o=occ[i],R=o[2]+r+.8;
        const vx=x-o[0],vy=y-o[1];
        if(vx*vx+vy*vy>=R*R)continue;
        const b=vx*ux+vy*uy,c=vx*vx+vy*vy-R*R,disc=b*b-c;
        let t=disc>0?-b+Math.sqrt(disc):1;
        if(t<.5)t=.5;
        x+=ux*t;y+=uy*t;hit=true;break;
      }
      if(!hit)break;
    }
    return [x,y];
  }
  function ensureR9Layout(rel) {
    if(!chart||!system){r9Screen.clear();r9Key='';return;}
    const sclQ=scale();
    const pxStep=6/Math.max(1e-4,sclQ);
    const cxq=Math.round(view.x/pxStep)*pxStep,cyq=Math.round(view.y/pxStep)*pxStep;
    const zq=Math.exp(Math.round(Math.log(Math.max(1e-4,view.zoom))/0.015)*0.015);
    let hereId='';
    {const pl=playerInfo();hereId=pl?.nodeId||'';}
    const key=[system,chart.version,zq.toFixed(5),cxq.toFixed(3),cyq.toFixed(3),Math.round(cw),Math.round(ch),
      focus?.id||'',hereId].join('|');
    if(key===r9Key)return;
    r9Key=key;r9Screen.clear();
    // 17.0.6-Alpha1261230_8（B 阶段）：base/symbolOf 与 drawSystem 同口径（APK bodyBase 的
    // 770 设计单位高 + symbolRadiusPx × DK），保证布局求解与绘制一致。
    const K=DK();
    const base=Math.max(200*K,Math.min(cw/K,770)*K);
    const detail=rel>=STATION_LEVEL;
    const lift=detail?clamp((rel-STATION_LEVEL)/(MAX_DETAIL_REL-STATION_LEVEL),0,1):0;
    const moonR=clamp(base*BODY_MOON_COEF*Math.pow(clamp(rel,.05,MAX_DETAIL_REL),BODY_MOON_EXP),2.2,base*BODY_MOON_MAX);
    const planetR=Math.min(base*BODY_MOON_MAX*BODY_PLANET_FACTOR,moonR*BODY_PLANET_FACTOR);
    const starR=Math.min(base*BODY_MOON_MAX*BODY_STAR_FACTOR,moonR*BODY_STAR_FACTOR);
    const radiusOf=n=>n.type==='Star'?starR:n.type==='Planet'?planetR:n.type==='Moon'?moonR:0;
    const symbolOf=n=>GROUND_TYPES.has(n.type)?(detail?5.2+.8*lift:5)*K:(detail?9.5+1.5*lift:6.5)*K;
    const sizeOf=n=>['Star','Planet','Moon'].includes(n.type)?radiusOf(n):symbolOf(n);
    const gap=Math.max(8,base*.012);
    const commit=(n,q)=>{
      const wx=view.x+(q[0]-cw*.5)/sclQ,wy=view.y+(q[1]-ch*.5)/sclQ;
      r9Screen.set(n.id,[q[0],q[1],wx,wy]);
    };
    const rawPlace=n=>{
      const w=displayPos(n)||(point(n)?n:null);
      return w?{sx:cw*.5+(w.x-view.x)*sclQ,sy:ch*.5+(w.y-view.y)*sclQ,wx:w.x,wy:w.y}:null;
    };
    const stars=[],topPlanets=[],childBodies=[],facilities=[],grounds=[];
    for(const n of chart.entries){
      if(systemOf(n)!==system||!point(n))continue;
      if(n.type==='Star')stars.push(n);
      else if(n.type==='Planet'){
        const par=chart.nodes.get(n.parent);
        if(par&&par.type==='Planet')childBodies.push(n);else topPlanets.push(n);
      }else if(n.type==='Moon')childBodies.push(n);
      else if(isCity(n))grounds.push(n);
      else if(MAP_TYPES.has(n.type))facilities.push(n);
    }
    const byId=(a,b)=>String(a.id).localeCompare(String(b.id));
    stars.sort(byId);topPlanets.sort(byId);childBodies.sort(byId);
    const byPrio=(a,b)=>(PRIORITY(a.type)??9)-(PRIORITY(b.type)??9)||byId(a,b);
    facilities.sort(byPrio);grounds.sort(byPrio);
    const occ=[];
    // 1) 恒星固定在真实投影（系统中心）。
    let starW=null;
    for(const n of stars){
      const q=rawPlace(n);if(!q)continue;
      commit(n,[q.sx,q.sy]);occ.push([q.sx,q.sy,radiusOf(n)+2.5]);
      starW=starW||{x:q.wx,y:q.wy};
    }
    if(!starW){const root=chart.systems.find(s=>s.name===system);const rq=root?rawPlace(root):null;if(rq)starW={x:rq.wx,y:rq.wy};}
    // 2) 顶层行星：真实轨道，仅在与恒星/先前天体重叠时沿真实方向外推。
    for(const n of topPlanets){
      const q=rawPlace(n);if(!q)continue;
      const r=radiusOf(n)+2.5;
      const ddx=starW?q.wx-starW.x:0,ddy=starW?q.wy-starW.y:0,len=Math.hypot(ddx,ddy);
      let ux,uy;
      if(len>1){ux=ddx/len;uy=ddy/len;}
      else{const a=hashAngleRad(n.id);ux=Math.cos(a);uy=Math.sin(a);}
      const p=radialPush(q.sx,q.sy,r,ux,uy,occ);
      commit(n,p);occ.push([p[0],p[1],r]);
    }
    // 3) 母体为行星/卫星的子天体：真实方向 + 每母体一次统一径向放大（needOut/maxRaw）+
    //    minD 下限，再沿同一真实方位 radialPush。六轮扫描处理“卫星的卫星”。
    {
      let pending=childBodies.slice();
      for(let pass=0;pass<6&&pending.length;pass++){
        const groups=new Map(),next=[];
        for(const p of pending){
          const par=chart.nodes.get(p.parent);
          if(par&&r9Screen.has(par.id)){
            let g=groups.get(par.id);if(!g){g=[];groups.set(par.id,g);}
            g.push(p);
          }else next.push(p);
        }
        for(const [parId,kids] of groups){
          const pq=r9Screen.get(parId),parNode=chart.nodes.get(parId);
          if(!pq||!parNode)continue;
          const parR=radiusOf(parNode);
          let maxRaw=0,maxKidR=0;
          const raw=new Map();
          for(const k of kids){
            const kw=rawPlace(k);if(!kw)continue;
            const rx=(kw.wx-pq[2])*sclQ,ry=(kw.wy-pq[3])*sclQ;
            raw.set(k.id,[rx,ry]);
            maxRaw=Math.max(maxRaw,Math.hypot(rx,ry));
            maxKidR=Math.max(maxKidR,radiusOf(k));
          }
          const needOut=parR+maxKidR+gap;
          const mag=maxRaw>.01?Math.max(1,needOut/maxRaw):1;
          for(const k of kids){
            const rv=raw.get(k.id);if(!rv)continue;
            const rd0=Math.hypot(rv[0],rv[1]);
            let ang,ux,uy,rd;
            if(rd0>.01){rd=rd0;ux=rv[0]/rd;uy=rv[1]/rd;ang=Math.atan2(uy,ux);}
            else{rd=0;ang=hashAngleRad(k.id);ux=Math.cos(ang);uy=Math.sin(ang);}
            const rk=radiusOf(k),minD=parR+rk+gap;
            const dist=Math.max(minD,rd*mag);
            const x=pq[0]+Math.cos(ang)*dist,y=pq[1]+Math.sin(ang)*dist;
            const q=radialPush(x,y,rk+1.8,ux,uy,occ);
            commit(k,q);occ.push([q[0],q[1],rk+1.8]);
          }
        }
        pending=next;
      }
    }
    // 4) 站点/跳跃门/拉格朗日点：真实位置，仅与天体/徽标重叠时沿「锚体→自身」方向外推。
    for(const n of facilities){
      const q=rawPlace(n);if(!q)continue;
      const r=symbolOf(n)+1.2;
      let anc=anchorFor(n);
      if(!anc||anc.id===n.id)anc=chart.nodes.get(system)||stars[0]||null;
      let ax=null,ay=null;
      const aq=anc?(r9Screen.get(anc.id)||rawPlace(anc)):null;
      if(aq){if(aq.length===4){ax=aq[2];ay=aq[3];}else{ax=aq.wx;ay=aq.wy;}}
      const dx=ax==null?0:q.wx-ax,dy=ay==null?0:q.wy-ay,len=Math.hypot(dx,dy);
      let ux,uy;
      if(len>1){ux=dx/len;uy=dy/len;}
      else{const a=hashAngleRad(n.id);ux=Math.cos(a);uy=Math.sin(a);}
      const p=radialPush(q.sx,q.sy,r,ux,uy,occ);
      commit(n,p);occ.push([p[0],p[1],r]);
    }
    // 5) 主城（R10 仅存地面点）：绕母体真实方位的径向环层（APK grounds 1575-1601）。
    const ringGap=Math.max(R9_GROUND_RING_GAP,base*.006);
    for(const g of grounds){
      const anc=anchorFor(g);
      if(!anc||!r9Screen.has(anc.id))continue;
      const gw=rawPlace(g),aq=r9Screen.get(anc.id);
      if(!gw||!aq)continue;
      const ar=sizeOf(anc),rg=symbolOf(g)+1.2;
      const dx=gw.wx-aq[2],dy=gw.wy-aq[3],len=Math.hypot(dx,dy);
      let ang,ux,uy;
      if(len>1){ux=dx/len;uy=dy/len;ang=Math.atan2(uy,ux);}
      else{ang=hashAngleRad(g.id);ux=Math.cos(ang);uy=Math.sin(ang);}
      let dist=ar+rg+ringGap,x=aq[0]+Math.cos(ang)*dist,y=aq[1]+Math.sin(ang)*dist;
      for(let iter=0;iter<80;iter++){
        let hit=false;
        for(const o of occ){
          const R=o[2]+rg+.8;
          if((x-o[0])*(x-o[0])+(y-o[1])*(y-o[1])<R*R){hit=true;break;}
        }
        if(!hit)break;
        dist+=2*rg+ringGap;
        x=aq[0]+Math.cos(ang)*dist;y=aq[1]+Math.sin(ang)*dist;
      }
      commit(g,[x,y]);occ.push([x,y,rg]);
    }
  }
  // 求解时的世界坐标（定位后重定心 / 我的位置 用）。
  function laidWorldOf(id){
    if(!id)return null;
    const q=r9Screen.get(id);
    return q?{x:q[2],y:q[3]}:null;
  }

  // ---- restore session across language re-init ------------------------------------------------
  const s=saved||{};
  if(s.mode==='galaxy'||s.mode==='system'||s.mode==='focus')mode=s.mode;
  else if(s.system)mode='system';
  if(mode==='focus')mode='system';
  if(clean(s.system))system=s.system;
  if(s.focus&&clean(s.focus.kind)&&clean(s.focus.id))focus={kind:s.focus.kind,id:s.focus.id};
  if(s.destination&&clean(s.destination.kind)&&clean(s.destination.id))destination={kind:s.destination.kind,id:s.destination.id};
  if(s.start&&clean(s.start.kind)&&clean(s.start.id))start={kind:s.start.kind,id:s.start.id};
  if(typeof s.query==='string')query=s.query.slice(0,90);
  if(s.view&&finite(s.view.x)&&finite(s.view.y)&&finite(s.view.zoom)&&s.view.zoom>0){view={x:s.view.x,y:s.view.y,zoom:s.view.zoom};viewTouched=true;}
  if(s.gview&&finite(s.gview.x)&&finite(s.gview.y)&&finite(s.gview.zoom)&&s.gview.zoom>0){gview={x:s.gview.x,y:s.gview.y,zoom:s.gview.zoom};gviewTouched=true;}
  if(s.listMode==='saved'||s.listMode==='places')listMode=s.listMode;
  // 17.0.6-Alpha1261230_8（T03）：类型筛选下拉已移除，旧会话的非 all 值一律回到 all。
  typeFilter='all';
  if(finite(s.limit))limit=clamp(Math.round(s.limit),LIST_STEP,600);
  marksOpen=!!s.marksOpen;markPage=clamp(Math.round(Number(s.markPage)||0),0,MAX_PAGES-1);
  // 17.0.6-Alpha1261230_8（T03）：右侧成员列表常驻于小队（无关闭/重开按钮，APK 口径）。
  crewHidden=false;

  // ---- small helpers -------------------------------------------------------------------------
  const $=key=>el.querySelector('#st-'+key);
  const all=sel=>el.querySelectorAll(sel);
  const dataButton=(node,value)=>{if(node&&node.getAttribute('aria-pressed')!==String(!!value))node.setAttribute('aria-pressed',String(!!value));};
  const editable=t=>t?.closest?.('input,select,textarea,[contenteditable],[role=textbox]');
  const activeInput=(t=document.activeElement)=>!!editable(t);
  const name=n=>text(cn()?(n?.zh||n?.name):(n?.en||n?.name));
  const altName=n=>{const a=text(n?.zh||n?.name),b=text(n?.en||n?.name);return a&&b&&a!==b?b:'';};
  const galName=n=>text(n?.zh||n?.en||n?.name);
  const full=n=>{const a=name(n),b=altName(n);return b?a+'  /  '+clip(b,44):a;};
  const nameOf=m=>text(m?.name)||shortId(m);
  // 17.0.6 性能：systemOf 在每帧里被大量调用，按节点对象缓存结果。
  const sysOfCache=new WeakMap();
  const systemOf=n=>{
    if(!n)return '';
    let v=sysOfCache.get(n);
    if(v===undefined){v=text(n?.chain?.[0]?.name||n?.system||'');sysOfCache.set(n,v);}
    return v;
  };
  // Four catalog bodies (Nyx II/III, Green, Delamar) have no verified coordinates and stay out
  // of map display/fit/hit. 17.0.6 (APK parity): every placed body now uses the REAL catalog
  // xyz (heliocentric metres, n.xyz[0]/n.xyz[1]) projected around its star exactly like
  // StarMap.worldXY() (853-896): Pyro follows the transposed mapping (dx,dy)→(dy,dx) around the
  // star (Bloom upper-left of the star, Pyro IV/V below-left), Stanton/Nyx keep the dy=-dy
  // mirrorY. The star itself is the origin (xyz 0,0,0) and never transforms.
  function systemMode(sys){
    const s=norm(sys);
    if(s.includes('pyro')||s.includes('派罗'))return 'cw90';
    if(s.includes('stanton')||s.includes('斯坦顿')||s.includes('nyx')||s.includes('尼克斯'))return 'flipY';
    return '';
  }
  function displayPos(n){
    if(!n||!hasXYZ(n))return null;
    if(n.parent===null||n.type==='Star')return {x:n.xyz[0],y:n.xyz[1]};
    const mode=systemMode(systemOf(n));
    if(!mode)return {x:n.xyz[0],y:n.xyz[1]};
    const key=n.id+'@'+mode;
    if(rotatedCache.has(key))return rotatedCache.get(key);
    const root=chart?.nodes.get(n.chain?.[0]?.id);
    const ox=root&&hasXYZ(root)?root.xyz[0]:0,oy=root&&hasXYZ(root)?root.xyz[1]:0;
    let dx=n.xyz[0]-ox,dy=n.xyz[1]-oy;
    if(mode==='cw90'){const t=dx;dx=dy;dy=t;} // (dx,dy)→(dy,dx) transpose, self-inverse
    else if(mode==='flipY')dy=-dy;
    const p={...n,x:ox+dx,y:oy+dy};
    rotatedCache.set(key,p);return p;
  }
  const isMapNode=n=>!!n&&MAP_TYPES.has(n.type)&&point(n);
  function routePointNode(n){if(!n)return null;if(point(n))return n;const a=qtAnchor(n);return a&&point(a)?a:null;}
  const pathName=n=>n?.chain?.map(name).join('  ›  ')||'';
  const category=n=>chart?.gates.has(n.id)||/gateway/i.test(n?.name||'')?w('跳跃门','Gateway'):w(labels[n?.type]||n?.type||'',String(n?.type||'').replace(/_/g,' '));
  // CN/EN place-name pairs. The UI language still drives search, labels around
  // controls and every non-place word; only place names themselves rotate.
  const namePair=n=>{
    const zh=text(n?.zh||n?.en||n?.name),en=text(n?.en||n?.zh||n?.name);
    return {zh,en:en||zh};
  };
  const clipPair=(pair,max=30)=>({zh:clip(pair?.zh,max),en:clip(pair?.en,max)});
  const pathPair=n=>{
    if(!n?.chain?.length)return null;
    const parts=n.chain.map(namePair);
    return {zh:parts.map(p=>p.zh).join('  ›  '),en:parts.map(p=>p.en).join('  ›  ')};
  };
  const categoryPair=n=>{
    const gate=chart?.gates.has(n?.id)||/gateway/i.test(n?.name||'');
    return gate?{zh:'跳跃门',en:'Gateway'}:{zh:labels[n?.type]||text(n?.type),en:labelsEn[n?.type]||text(n?.type).replace(/_/g,' ')};
  };
  const noCoordPair={zh:'未核实坐标',en:'Unverified position'};
  const missingPair={zh:'位置未知',en:'Unknown location'};
  const locationPair=value=>{
    const arr=(Array.isArray(value)?value:[value]).map(x=>text(x)).filter(Boolean);
    const raw=arr.join('  ›  ');
    if(!raw)return null;
    const n=chart?.resolve(arr);
    if(n)return pathPair(n);
    if(arr.length>1){
      const segs=arr.flatMap(s=>s.split(/\s*›\s*/)).filter(Boolean);
      const parts=segs.map(seg=>{const hit=chart?.resolve([seg]);return hit?namePair(hit):{zh:seg,en:seg};});
      return {zh:parts.map(p=>p.zh).join('  ›  '),en:parts.map(p=>p.en).join('  ›  ')};
    }
    const hit=chart?.resolve(arr);
    if(hit)return pathPair(hit);
    return {zh:raw,en:raw};
  };
  const biSet=(el,pair,fallback)=>{
    if(!el)return;
    const zh=pair?.zh??fallback??'',en=pair?.en??zh;
    // Star-map place names are always bilingual: Chinese primary line, English
    // secondary line underneath (single-language names stay one line). Remove any
    // old alternation state first, then let CSS render the English line.
    delete el.dataset.biCn;delete el.dataset.biEn;el.classList.remove('bi-text');el.style.opacity='';
    if(en&&en!==zh){el.classList.add('st-bi');el.dataset.biEn=en;}
    else {el.classList.remove('st-bi');}
    if(el.textContent!==zh)el.textContent=zh;
  };
  const biPlain=(el,text)=>{
    if(!el)return;
    el.classList.remove('st-bi','bi-text');delete el.dataset.biCn;delete el.dataset.biEn;el.style.opacity='';
    if(el.textContent!==text)el.textContent=text;
  };
  const detailPair=d=>d?.entry?pathPair(d.entry):(d?.wherePair||d?.titlePair||{zh:d?.title||'',en:d?.title||''});
  const inSquad=()=>typeof args.inSquad==='function'?!!args.inSquad():room()?.active===true;
  const online=()=>typeof args.online==='function'?!!args.online():true;
  const missing=w('位置未知','Unknown location');
  const noCoord=w('未核实坐标','Unverified position');
  const invalidData=w('地点资料不可用，请检查完整发布包','Location data unavailable. Check the complete release.');
  const outOfDate=w('资料已过复查期，路线暂停','Review overdue. Routing paused.');
  // 17.0.6-Alpha1261230_8（T03）：数据来源角标（#st-credit）已按 APK 对齐移除。
  const noEstimate=w('基于地点类型推断的 QT 参考，仅供估算；距离为静态坐标直线值，ETA 仅取实时遥测，不可在游戏外精确计算。','QT reference inferred from location types, for estimates only. Distances are straight-line from static coordinates; ETA comes from live telemetry only and is not exact outside the game.');
  const shortName=(n,max=28)=>clip(galName(n),max);
  function feedbackLocal(msg,danger=false,delay=3800){if(msg)feedback(msg,danger,delay);}
  function slot(kind,id){return {kind,id};}
  function obj(n){return slot('node',n.id);}
  function localStatus(){const m=me();return m?slot('member',m.id):null;}
  function isSquadMark(m){return !!(m&&m.squad&&!m.peer);}
  // Matches both display names (Stanton) and root catalog node ids shared by the Android client.
  function systemKey(value){
    const v=text(value);if(!v||!chart)return '';
    if(chart.systems.some(s=>s.name===v))return v;
    const root=chart.systems.find(s=>[s.id,s.name,s.zh,s.en].some(x=>text(x)===v));
    return root?root.name:'';
  }
  function markSystem(m){
    if(!m)return '';
    if(m.node){const n=chart?.nodes.get(m.node);if(n)return systemOf(n);}
    const named=systemKey(m.system);
    if(named)return named;
    return inferSystem(m);
  }
  function inferSystem(m){
    if(!chart||!point(m))return '';
    let best='',bestD=Infinity;
    for(const sys of chart.systems){if(!point(sys))continue;const dx=(sys.x-m.x)*1.6,dy=(sys.y-m.y);const d=dx*dx+dy*dy;if(d<bestD){bestD=d;best=sys.name;}}
    return best;
  }
  function markForNode(nodeId){for(const m of prefs.marks.values())if(m.squad&&m.node===nodeId)return m;return null;}
  // Crew-shared markers come from the room snapshot via fleet.js. Only their owner may change them;
  // a locally stored marker at the same node always wins (local first, one pin per place).
  function peerMarks(){
    let raw=null;
    try{raw=typeof args.squadMarkers==='function'?args.squadMarkers():null;}catch{raw=null;}
    if(!Array.isArray(raw))return [];
    const selfId=me()?.id||'';
    const localNodes=new Set();
    for(const m of prefs.marks.values())if(clean(m.node))localNodes.add(m.node);
    const seen=new Set(),out=[];
    for(const r of raw.slice(0,8)){
      if(!r||typeof r!=='object'||Array.isArray(r))continue;
      const id=typeof r.memberId==='string'?r.memberId:'';
      if(!id||id===selfId||seen.has(id))continue;
      if(typeof r.nodeId!=='string'||!MARK_NODE_RE.test(r.nodeId)||localNodes.has(r.nodeId))continue;
      const title=text(r.title).slice(0,48);if(!title)continue;
      const x=fraction(r.x)?r.x:null,y=fraction(r.y)?r.y:null;
      seen.add(id);
      out.push({id:PEER_PREFIX+id,peer:true,memberId:id,owner:text(r.name).slice(0,24)||id,title,name:title,
        node:r.nodeId,system:text(r.system).slice(0,64),x,y,at:finite(r.ts)?r.ts:0});
    }
    return out;
  }
  function isPeerMark(t){return !!t&&t.kind==='mark'&&typeof t.id==='string'&&t.id.startsWith(PEER_PREFIX);}
  function markById(id){
    if(typeof id!=='string')return null;
    const local=prefs.marks.get(id);if(local)return local;
    if(id.startsWith(PEER_PREFIX))return peerMarks().find(m=>m.id===id)||null;
    return null;
  }
  function markerPayload(mk){
    if(!mk||!clean(mk.node))return null;
    const n=chart?.nodes.get(mk.node);
    const x=n&&point(n)?n.x:(fraction(mk.x)?mk.x:null);
    const y=n&&point(n)?n.y:(fraction(mk.y)?mk.y:null);
    return {nodeId:mk.node,name:clip(text(mk.title||mk.name),48),system:text(markSystem(mk)).slice(0,64),x,y};
  }
  function sharedSet(mk){
    if(typeof args.squadMarkerSet!=='function')return Promise.resolve(false);
    const payload=markerPayload(mk);
    if(!payload)return Promise.resolve(false);
    try{return Promise.resolve(args.squadMarkerSet(payload)).then(ok=>ok!==false).catch(()=>false);}catch{return Promise.resolve(false);}
  }
  function sharedClear(){
    if(typeof args.squadMarkerClear!=='function')return Promise.resolve(false);
    try{return Promise.resolve(args.squadMarkerClear()).then(ok=>ok!==false).catch(()=>false);}catch{return Promise.resolve(false);}
  }
  function qty(n){return Number.isFinite(n)?n:null;}
  function world(x,y){return {x:view.x+(x-cw*.5)/scale(),y:view.y+(y-ch*.5)/scale()};}
  const scale=()=>Math.max(1,Math.min(cw,ch))*view.zoom;
  function starSize(){return clamp(Math.min(cw,ch)*.045,15,34);}

  // ---- data records --------------------------------------------------------------------------
  function peerStyle(r,m){return r?w('求援','SOS'):m?.ship?w('舰船','Ship'):w('队员','Crew');}
  function peerRecord(t) {
    const r=t.kind==='rescue'?rescues().find(q=>q.id===t.id):null;
    const id=r?.from||t.id;
    const m=member(id)||(me()?.id===id?me():null);
    if(!m || t.kind==='rescue'&&!r)return null;
    const self=me()?.id===m.id;
    const hasNow=!!(m.locName||m.locationPath?.length||m.location);
    const source=hasNow?m:r||m,location=source.locationPath?.length?source.locationPath:[source.location].filter(Boolean);
    const rec=text(location.join('  ›  '));
    const n=locationNode(source);
    const age=room()?hostNow():now();
    const offline=!m.online || (!!room() && !online());
    const old=offline||m.telemetryFresh===false||!hasNow||stale(source.locationAt,age);
    const stamp=source.locationAt?fmtTime(Math.max(0,age-source.locationAt)):'—';
    const original=r?.locationPath?.join('  ›  ')||r?.location||'';
    const sameLocation=!!original&&norm(original)===norm(rec);
    const state=offline?w('离线','Offline'):old?w('最近记录','Last known'):stateTitle(m);
    const q=m.ship?.quantum||null;
    const wp=n?pathPair(n):locationPair(location);
    const wherePair=wp||missingPair;
    return {tag:t,m,r,n,p:displayPos(n)||(point(n)?n:null),entry:n,stale:old,unknown:!rec,ship:m.ship||null,quantum:q,
      title:(self?w('本人','You')+' · ':'')+nameOf(m),kind:peerStyle(r,m),subtitle:(rec||missing)+' · '+state+' · '+stamp,
      where:rec||missing,state,stamp,original:r&&!sameLocation?text(original):'',self,
      titlePair:null,wherePair,subtitlePair:{zh:(wherePair.zh||missing)+' · '+state+' · '+stamp,en:(wherePair.en||missing)+' · '+state+' · '+stamp},
      originalPair:r&&!sameLocation?locationPair(original):null};
  }
  function details(t) {
    if(!t)return null;
    if(isPeer(t))return peerRecord(t);
    const mark=t.kind==='mark'?markById(t.id):null;
    if(t.kind==='mark'&&!mark)return null;
    const peer=!!mark?.peer;
    const n=chart?.nodes.get(mark?.node||t.id);
    if(n?.structural)return null;
    if(mark) {
      const free=!peer&&!mark.node;
      const p=peer?(displayPos(n)||(fraction(mark.x)&&fraction(mark.y)?{x:mark.x,y:mark.y}:null)):(free?(point(mark)?mark:null):(displayPos(n)||(point(n)?n:null)));
      const sys=markSystem(mark);
      const sysLabel=sys?name(chart?.systems.find(s=>s.name===sys))||sys:'';
      const where=n?pathName(n):peer
        ?w('队友共享地点','Shared by crew')+(sys?' · '+sysLabel:'')
        :w('自由选点','Free marker')+(sys?' · '+sysLabel:'');
      const sysNode=sys?chart?.systems.find(s=>s.name===sys):null;
      const sysPair=sysNode?namePair(sysNode):sys?{zh:sys,en:sys}:null;
      const wherePair=n?pathPair(n):peer
        ?{zh:'队友共享地点'+(sysPair?' · '+sysPair.zh:''),en:'Shared by crew'+(sysPair?' · '+sysPair.en:'')}
        :{zh:'自由选点'+(sysPair?' · '+sysPair.zh:''),en:'Free marker'+(sysPair?' · '+sysPair.en:'')};
      return {tag:t,mark,n,p,entry:n,title:text(mark.title||mark.name),
        kind:peer?w('队友标记','Crew marker'):isSquadMark(mark)?w('小队标记','Squad marker'):w('个人标记','Personal marker'),
        where,subtitle:n?pathName(n):peer?w('队友共享 · 按队友提供的位置显示','Shared by crew · shown at their position'):w('自由选点 · 无游戏地点','Free marker · no game location'),
        titlePair:null,wherePair,
        subtitlePair:n?pathPair(n):peer?{zh:'队友共享 · 按队友提供的位置显示',en:'Shared by crew · shown at their position'}:{zh:'自由选点 · 无游戏地点',en:'Free marker · no game location'},
        stale:!peer&&!!mark.node&&!n,entryNode:n,
        squad:isSquadMark(mark),peer,free,system:sys,owner:peer?mark.owner:'',at:mark.at||0};
    }
    if(!n)return null;
    const cp=categoryPair(n),pp=n.chain.length>1?pathPair({chain:n.chain.slice(0,-1)}):null;
    const wherePair=pathPair(n),titlePair=namePair(n);
    const dp=displayPos(n)||(point(n)?n:null);
    return {tag:t,n,p:dp,title:name(n),alt:altName(n),kind:category(n),where:pathName(n),
      subtitle:[pathName(n.chain.at(-2)),category(n),point(n)?'':noCoord].filter(Boolean).join('  ·  '),entry:n,
      titlePair,wherePair,
      subtitlePair:{zh:[pp?.zh,cp.zh,point(n)?'':noCoordPair.zh].filter(Boolean).join('  ·  '),en:[pp?.en,cp.en,point(n)?'':noCoordPair.en].filter(Boolean).join('  ·  ')},
      stale:false,qt:qtPoint(n),xyz:hasXYZ(n)};
  }
  function xyzDistance(a,b){if(!hasXYZ(a)||!hasXYZ(b))return null;return Math.hypot(a.xyz[0]-b.xyz[0],a.xyz[1]-b.xyz[1],a.xyz[2]-b.xyz[2]);}
  function qtPoint(n){if(!n)return false;if(QT_TYPES.has(n.type))return true;return /gateway/i.test(String(n.name||''));}
  function qtAnchor(n){
    if(!n)return null;
    if(qtPoint(n))return n;
    let cur=chart?.nodes.get(n.parent),guard=0;
    while(cur&&guard++<24){if(qtPoint(cur))return cur;cur=chart.nodes.get(cur.parent);}
    return null;
  }
  function jumpPath(sysA,sysB) {
    const adj=new Map();
    const push=(a,b,departure,arrival,edge)=>{if(!adj.has(a))adj.set(a,[]);adj.get(a).push({to:b,departure,arrival,edge});};
    for(const e of chart.edges){
      const a=chart.nodes.get(e.from),b=chart.nodes.get(e.to);if(!a||!b)continue;
      const sa=systemOf(a),sb=systemOf(b);if(!sa||!sb||sa===sb)continue;
      push(sa,sb,a,b,e);
      if(e.bidirectional===true)push(sb,sa,b,a,e);
    }
    const queue=[sysA],prev=new Map([[sysA,null]]);
    for(let i=0;i<queue.length;i++){
      const cur=queue[i];
      for(const step of adj.get(cur)||[]){
        if(prev.has(step.to))continue;
        prev.set(step.to,{from:cur,step});
        if(step.to===sysB){
          const path=[];let at=sysB;
          while(prev.get(at)){const v=prev.get(at);path.unshift(v.step);at=v.from;}
          return path;
        }
        queue.push(step.to);
      }
    }
    return null;
  }
  function buildRoute(oNode,dNode) {
    if(!oNode||!dNode)return {error:'noend'};
    if(oNode.id===dNode.id)return {error:'same'};
    const oa=qtAnchor(oNode),da=qtAnchor(dNode);
    if(!oa||!da)return {error:'noqt'};
    const sysA=systemOf(oa),sysB=systemOf(da);
    const legs=[],nodes=[oNode];
    const addLeg=leg=>{legs.push(leg);const last=nodes[nodes.length-1];if(!last||last.id!==leg.to.id)nodes.push(leg.to);};
    if(oa.id!==oNode.id)addLeg({kind:'manual',role:'start',from:oNode,to:oa,distanceM:xyzDistance(oNode,oa)});
    if(sysA===sysB){
      if(oa.id!==da.id)addLeg({kind:'local',from:oa,to:da,distanceM:xyzDistance(oa,da)});
    }else{
      const path=jumpPath(sysA,sysB);
      if(!path)return {error:'nolink',oa,da};
      let cur=oa;
      for(const step of path){
        if(cur.id!==step.departure.id)addLeg({kind:'local',from:cur,to:step.departure,distanceM:xyzDistance(cur,step.departure)});
        addLeg({kind:'jump',from:step.departure,to:step.arrival,edge:step.edge});
        cur=step.arrival;
      }
      if(cur.id!==da.id)addLeg({kind:'local',from:cur,to:da,distanceM:xyzDistance(cur,da)});
    }
    if(da.id!==dNode.id)addLeg({kind:'manual',role:'final',from:da,to:dNode,distanceM:xyzDistance(da,dNode)});
    if(!legs.length)return {error:'same'};
    return {legs,nodes,oa,da};
  }
  function trip() {
    const d=details(destination),o=details(start||localStatus());
    let route=null,hint='';
    if(!d)return {d,o,route,hint,legs:[],nodes:[],canSwap:false,telemetry:liveTelemetry(),fuel:fuelStatus([])};
    if(!chart?.fresh())hint=outOfDate;
    else if(d.stale||o?.stale)hint=w('有位置过期或已离线，请核对后手动选点。','A location is stale or offline. Verify it in-game.');
    else if(!d.entry)hint=d.mark?w('自由标记没有游戏地点，请在游戏中手动选择。','Free markers have no game location. Select manually.'):
      w('目标地点未知或名称不唯一，请核对地点层级。','Destination unknown or ambiguous. Check the hierarchy.');
    else if(!o?.entry)hint=w('当前位置未知，请在任一地点点击「设为起点」后再设立航线。','Current location unknown. Choose a starting point first.');
    else if(o.entry.id===d.entry.id)hint=w('起点与目标位于同一已知地点，实际距离请在游戏核对。','Same location record. Verify the actual distance in-game.');
    else {
      route=buildRoute(o.entry,d.entry);
      if(route.error==='noqt')hint=w('缺少可用的 QT 参考点，路线不可计算。','No reliable QT reference point. Route cannot be calculated.');
      else if(route.error==='nolink')hint=w('两地间缺少已核实的跳跃连线，不可计算。','No verified jump link. Route cannot be calculated.');
      else if(route.error)hint=w('两地之间无法建立参考航线，不可计算。','Route cannot be calculated.');
    }
    const canSwap=!!(o?.entry&&d.entry&&o.entry.id!==d.entry.id&&buildRoute(d.entry,o.entry)&&!buildRoute(d.entry,o.entry).error);
    const legs=route?.legs||[];
    return {d,o,route,hint,legs,nodes:route?.nodes||[],canSwap,telemetry:liveTelemetry(),fuel:fuelStatus(legs)};
  }
  // 17.0.6-Alpha1261230_8（T04）：trip() 按签名节流——每帧重跑 buildRoute BFS 是星图页的
  // 隐性热点；只有 (起/终点, 本机位置, 资料版本) 变化或超过 1.5s 才重算。
  let tripCache=null,tripSig='\u0000',tripAt=0;
  function tripCached() {
    const now=performance.now();
    const sig=[chart?.version||'',destination?.kind||'',destination?.id||'',start?.kind||'',start?.id||'',
      (me()?.locationPath||[me()?.location||'']).join('/'),liveTelemetry()?.dest||''].join('|');
    if(sig!==tripSig||now-tripAt>1500){
      tripSig=sig;tripAt=now;
      tripCache=trip();
    }
    return tripCache;
  }
  // R10: the star map samples telemetry once every 5 seconds (location + quantum state +
  // progress/ETA/remaining). Between samples only a local-clock QT extrapolation runs.
  const TELEMETRY_SAMPLE_MS=5000;
  let telemetrySample=null;
  function readRawTelemetry() {
    let t=null;
    try{t=typeof args.telemetry==='function'?args.telemetry():null;}catch{t=null;}
    if(t&&t.live)return {...t,map:t.map||t.starboxMap||null,source:'local'};
    const m=me(),q=m?.ship?.quantum||null;
    if(q)return {live:false,active:/TRAVELING|^TRAVEL$/i.test(String(q.state||'').split('_').pop()||''),hasQuantum:true,
      state:q.state||'',dest:q.dest||'',etaSeconds:q.etaSeconds??null,remainingDistanceM:q.remainingDistanceM??null,
      hasQuantumFuel:!!q.hasQuantumFuel,quantumFuel:Number.isFinite(Number(q.quantumFuel))?Number(q.quantumFuel):null,source:'squad',
      location:m?.location||'',locName:m?.locName||'',locationPath:m?.locationPath||m?.locPath||[],locPath:m?.locPath||m?.locationPath||[],
      locHierarchy:m?.locHierarchy||m?.locationPath||[],locId:m?.locationId||m?.locId||'',locationId:m?.locationId||m?.locId||'',
      map:m?.mapFix||null};
    return null;
  }
  function liveTelemetry() {
    const now=Date.now();
    if(!telemetrySample||now-telemetrySample.at>=TELEMETRY_SAMPLE_MS)
      telemetrySample={at:now,raw:readRawTelemetry()};
    if(!telemetrySample.raw)return null;
    return {...telemetrySample.raw,sampledAt:telemetrySample.at,sampleAgeMs:Math.max(0,now-telemetrySample.at),source:telemetrySample.raw.source||(telemetrySample.raw.live?'local':'squad')};
  }
  // R8 fuel estimate. The bridge exposes only hasQuantumFuel + quantumFuel (0..1 ratio);
  // there is no ship range/consumption model. Per the shared Web/Android rule we assume a
  // full tank gives FULL_TANK_RANGE_M = 60 Gm: range = quantumFuel * 60 Gm. This is an
  // explicit estimate, never a claim of in-game reachability. Missing fuel fields fall
  // back to "sufficient" (blue) and the route panel states that limitation.
  function fuelStatus(legs) {
    let t=null;try{t=liveTelemetry();}catch{t=null;}
    let known=false,q=null;
    const take=(v,has)=>{
      if(known)return;
      const n=Number(v);
      if(has!==false&&v!=null&&v!==''&&Number.isFinite(n)){known=true;q=clamp(n,0,1);}
    };
    if(t){
      const has=t.hasQuantumFuel!==undefined?!!t.hasQuantumFuel:undefined;
      take(t.quantumFuel,has);take(t.qFuel,has);
    }
    if(!known){
      const m=me(),mq=m?.ship?.quantum||m?.quantum||null;
      if(mq)take(mq.quantumFuel,mq.hasQuantumFuel===undefined?true:!!mq.hasQuantumFuel);
    }
    const dist=(legs||[]).reduce((sum,l)=>sum+(finite(Number(l?.distanceM))?Number(l.distanceM):0),0);
    const rangeM=known?q*FULL_TANK_RANGE_M:null;
    return {known,quantumFuel:q,rangeM,distanceM:dist,enough:!known||rangeM>=dist,estimated:true,fuelPct:known?Math.round(q*100):null};
  }
  const fuelHue=fuel=>fuel&&fuel.known&&!fuel.enough?FUEL_LOW:FUEL_OK;

  // ---- automatic quantum travel routes (local snapshot + squad members) ------------------------
  const isQuantumTravel=state=>/TRAVELING|^TRAVEL$/i.test(String(state||''));
  const etaNumber=v=>Number.isFinite(Number(v))&&Number(v)>=0?Number(v):null;
  function resolvePlaceName(raw,hintSystem) {
    if(!chart||raw==null)return null;
    const s=text(raw);if(!s)return null;
    const direct=chart.nodes.get(s);if(direct&&!direct.structural)return direct;
    const all=chart.entries||[];
    const key=norm(s);
    const hint=hintSystem?norm(hintSystem):'';
    const inHint=n=>!hint||norm(systemOf(n))===hint||(n.chain||[]).some(c=>norm(c.name)===hint||norm(c.zh)===hint||norm(c.en)===hint);
    const pick=list=>{
      if(!list.length)return null;
      if(list.length===1)return list[0];
      const h=list.filter(inHint);
      if(h.length===1)return h[0];
      const pool=h.length?h:list;
      // Multiple systems share a short name: prefer the highest-priority (station over
      // moon/asteroid) only when it is unambiguous; otherwise report ambiguity (null).
      const best=Math.min(...pool.map(x=>PRIORITY(x.type)??9));
      const top=pool.filter(x=>(PRIORITY(x.type)??9)===best);
      return top.length===1?top[0]:null;
    };
    const segs=s.split(/\s*(?:›|>|→|\/)\s*/).map(text).filter(Boolean);
    // 1) Full hierarchy path first (e.g. "Nyx › People's Service Station Delta").
    if(segs.length>1){const n=chart.resolve(segs);if(n&&inHint(n))return n;}
    // 2) Exact normalized alias/name/id (aliases already cover no-space Chinese forms).
    const byKey=k=>all.filter(x=>x.terms?.includes(k)||norm(x.name)===k||norm(x.en)===k||norm(x.zh)===k||norm(x.id)===k);
    let matches=byKey(key);
    if(!matches.length&&segs.length>1)matches=byKey(norm(segs.at(-1)));
    if(matches.length){
      const full=matches.some(x=>[norm(x.name),norm(x.en),norm(x.zh)].includes(key));
      // A bare short alias ("Delta", "Alpha"…) is not decisive without a hierarchy hint,
      // even if it happens to match one alias entry; full names/prefixes still resolve.
      if(!full&&!hint&&key.length<=8)return null;
      const n=pick(matches);if(n)return n;
    }
    // 3) Type-word-insensitive match: drop 空间站/Station/站 from both sides so
    //    "人民联盟空间站Delta" and "人民联盟Delta"/"People's Service Delta" meet.
    const lk=looseName(s);
    if(lk){
      const loose=all.filter(x=>x.terms?.some(t=>looseName(t)===lk));
      if(loose.length){const n=pick(loose);if(n)return n;}
    }
    const sys=(chart.systems||[]).find(x=>[x.name,x.en,x.zh,x.id].some(v=>norm(v)===key));
    if(sys)return sys;
    // 4) Last-resort unique substring match (never for very short generic tokens).
    if(key.length>=4){
      const loose=all.filter(x=>{const a=norm(x.name),b=norm(x.en),c=norm(x.zh);return a.includes(key)||b.includes(key)||c.includes(key);});
      const hit=loose.filter(inHint);
      if(hit.length===1)return hit[0];
      if(loose.length===1)return loose[0];
    }
    return null;
  }
  function locationNode(m) {
    if(!m)return null;
    // Prefer the most specific resolvable record: locName / a node id can name the actual
    // station while locationPath only lists its system (e.g. "Nyx"). Pick the deepest node.
    const found=[];
    const push=n=>{if(n&&!n.structural&&!found.some(x=>x.id===n.id))found.push(n);};
    if(m.mapFix&&m.mapFix.nodeId){const n=chart?.nodes.get(m.mapFix.nodeId);if(n)push(n);}
    for(const k of ['locationId','locId','nodeId','node']){
      const id=m[k];if(typeof id==='string'&&id){const n=chart?.nodes.get(id);if(n)push(n);}
    }
    const hint=Array.isArray(m.locationPath)&&m.locationPath.length?m.locationPath[0]:(Array.isArray(m.locPath)&&m.locPath.length?m.locPath[0]:null);
    const named=[m.locName,m.location];
    for(const v of named){
      if(typeof v==='string'&&v.trim()){const n=resolvePlaceName(v,hint);if(n)push(n);}
    }
    for(const p of [m.locationPath,m.locPath,m.locHierarchy]){
      if(Array.isArray(p)&&p.length){
        let n=chart?.resolve(p.map(text).filter(Boolean))||resolvePlaceName(p.join(' › '),hint);
        if(n)push(n);
        const last=text(p.at(-1));if(last){n=resolvePlaceName(last,hint);if(n)push(n);}
      }
    }
    if(!found.length)return null;
    const score=n=>(n.type==='Star'?0:10)+((n.chain?.length||1)*3)+(isMapNode(n)?1:0);
    found.sort((a,b)=>score(b)-score(a));
    return found[0];
  }
// ---- R10 player position (sampled telemetry, no speculation) --------------------------------
  // Location comes only from the 5-second telemetry sample. A precise place updates the marker;
  // a system-only name (Stanton/Pyro/Nyx or a star root) never moves the marker and never creates
  // a "推测" fallback. During QT the marker follows the sampled start→destination by progress
  // (extrapolated locally between samples); when QT ends the marker freezes at that interruption
  // point until a later precise telemetry location arrives.
  function playerExact(m) {
    const n=locationNode(m);
    if(!n||n.type==='Star'||n.parent===null)return null;
    const p=displayPos(n)||(point(n)?n:null);if(!p)return null;
    return {kind:'exact',system:systemOf(n),x:p.x,y:p.y,nodeId:n.id,label:name(n),note:''};
  }
  function playerSystemHint(m) {
    if(!m)return null;
    const n=locationNode(m);
    if(n)return systemOf(n);
    const vals=[m.locName,m.location];
    if(Array.isArray(m.locationPath))vals.push(m.locationPath[0]);
    if(Array.isArray(m.locPath))vals.push(m.locPath[0]);
    for(const v of vals){
      if(typeof v!=='string'||!v.trim())continue;
      const r=resolvePlaceName(v);
      if(r)return systemOf(r);
    }
    return null;
  }
  function playerFallbackCenter(systemName) {
    const root=(chart?.systems||[]).find(s=>s.name===systemName)||null;
    const p=root&&(displayPos(root)||(point(root)?root:null));
    return {system:root?root.name:null,x:p?.x??.5,y:p?.y??.5,nodeId:root?root.id:null,label:root?name(root):''};
  }
  function qtDestInfo(t) {
    const raw=t?.dest?text(t.dest):'';
    if(!raw)return {node:null,system:null,label:'',approx:true,point:null};
    const n=resolvePlaceName(raw);
    if(n){
      const p=displayPos(n)||(point(n)?n:null);
      const approx=n.type==='Star'||n.parent===null;
      return {node:n,system:systemOf(n),label:name(n),approx,point:approx?null:p};
    }
    const sys=(chart.systems||[]).find(s=>[s.name,s.en,s.zh].some(v=>norm(v)===norm(raw)));
    if(sys)return {node:sys,system:sys.name,label:name(sys),approx:true,point:null};
    return {node:null,system:null,label:raw,approx:true,point:null};
  }
  function telemetryLocationRecord(t) {
    if(t&&(t.locName||t.location||(Array.isArray(t.locationPath)&&t.locationPath.length)))return {
      location:t.location||'',locName:t.locName||'',locationPath:Array.isArray(t.locationPath)?t.locationPath:[],
      locPath:Array.isArray(t.locPath)?t.locPath:[],locHierarchy:Array.isArray(t.locHierarchy)?t.locHierarchy:[],
      locationId:t.locationId||t.locId||'',locId:t.locId||t.locationId||''};
    return me();
  }
  function updatePlayer() {
    if(!chart)return null;
    const now=Date.now();
    if(!playerTrack)playerTrack={qtActive:false,qt:null,lastExact:null,interrupted:null,lastResult:null,seenSampleAt:0};
    const pt=playerTrack;
    let t=null;try{t=liveTelemetry();}catch{t=null;}
    const sampleAt=t?.sampledAt||0;
    const freshSample=!!sampleAt&&sampleAt!==pt.seenSampleAt;
    if(freshSample)pt.seenSampleAt=sampleAt;
    const active=!!(t&&(t.active||isQuantumTravel(t.state)));
    const locRec=telemetryLocationRecord(t);
    let exact=playerExact(locRec);
    const fix=t&&t.map&&typeof t.map==='object'?t.map:null;
    if(!exact&&fix&&fix.kind==='exact'&&fix.nodeId){
      const fn=chart.nodes.get(fix.nodeId);
      if(fn&&fn.type!=='Star'&&fn.parent!==null){const fp=displayPos(fn)||(point(fn)?fn:null);
        if(fp)exact={kind:'exact',system:systemOf(fn)||fix.system||'',x:fp.x,y:fp.y,nodeId:fn.id,label:name(fn),note:''};}
    }
    const num=v=>v!==null&&v!==undefined&&v!==''&&Number.isFinite(Number(v))?Number(v):null;
    const finish=r=>{pt.lastResult=r;return r;};
    if(active){
      const dest=qtDestInfo(t);
      const newJump=!pt.qtActive||!pt.qt||(dest.node&&pt.qt.destId!==dest.node.id)||(!pt.qt.destId&&dest.node&&!pt.qt.approx);
      if(newJump){
        let start=null;
        const startHint=t.startLocation?playerExact(t.startLocation):null;
        if(startHint)start={...startHint,kind:'exact'};
        else if(pt.interrupted&&finite(pt.interrupted.x)&&finite(pt.interrupted.y)&&pt.interrupted.system)
          start={system:pt.interrupted.system,x:pt.interrupted.x,y:pt.interrupted.y,nodeId:null,label:pt.interrupted.label||'',kind:'interrupted'};
        else if(pt.lastExact)start={...pt.lastExact,kind:'exact'};
        else if(exact)start={...exact,kind:'exact'};
        else {
          // Telemetry may report only a system name while in QT (fresh map opened mid-jump or
          // after re-entry). Use that system's catalog root as a coarse anchor so the player
          // marker, QT progress distance and "My location" remain available without guessing.
          const sysHint=playerSystemHint(locRec)||(fix&&fix.system)||dest.system||(mode==='system'?system:null);
          if(sysHint){const fb=playerFallbackCenter(sysHint);if(fb.system)start={system:fb.system,x:fb.x,y:fb.y,nodeId:null,label:fb.label,kind:'system'};}
        }
        const rem=num(t.remainingDistanceM),eta=num(t.etaSeconds),totalRem=num(t.totalDistanceM),totalEta=num(t.totalEtaS);
        const initRem=rem!=null&&rem>=0?rem:null;
        const initEta=eta!=null&&eta>=0?eta:null;
        pt.qt={destId:dest.node?.id||null,destLabel:dest.label,destSystem:dest.system||start?.system||null,
          destPoint:dest.point,approx:!!dest.approx,start,entryPoint:null,
          originId:start?.nodeId||pt.lastExact?.nodeId||null,
          totalM:totalRem&&totalRem>0?totalRem:(initRem!=null&&initRem>0?initRem:null),
          totalEta:totalEta&&totalEta>0?totalEta:(initEta!=null&&initEta>0?initEta:null),
          sampleAt:sampleAt||now,progAtSample:0,remAtSample:initRem,etaAtSample:initEta,
          progRate:null,remRate:null,prevProg:null,prevRem:null,prevAt:sampleAt||now,
          lastProgress:0,lastResult:null};
        // First-sample progress from explicit progress / remaining / ETA totals when available.
        let p=num(t.progress);
        if(p!=null)p=clamp(p,0,1);
        else if(initRem!=null&&pt.qt.totalM>0)p=clamp(1-initRem/pt.qt.totalM,0,1);
        else if(initEta!=null&&pt.qt.totalEta>0)p=clamp(1-initEta/pt.qt.totalEta,0,1);
        else p=0;
        pt.qt.progAtSample=p;pt.qt.lastProgress=p;pt.qt.prevProg=p;pt.qt.prevRem=initRem;
        pt.qtActive=true;pt.interrupted=null;pt.arrived=null;
      }
      const qt=pt.qt;
      if(freshSample){
        const rem=num(t.remainingDistanceM),eta=num(t.etaSeconds),totalRem=num(t.totalDistanceM),totalEta=num(t.totalEtaS);
        if(totalRem&&totalRem>0)qt.totalM=Math.max(qt.totalM||0,totalRem);
        if(totalEta&&totalEta>0)qt.totalEta=Math.max(qt.totalEta||0,totalEta);
        let prog=num(t.progress);
        if(prog!=null)prog=clamp(prog,0,1);
        else if(rem!=null&&qt.totalM>0)prog=clamp(1-rem/qt.totalM,0,1);
        else if(eta!=null&&qt.totalEta>0)prog=clamp(1-eta/qt.totalEta,0,1);
        if(prog==null)prog=qt.prevProg!=null?qt.prevProg:qt.lastProgress;
        const dt=qt.prevAt?Math.max(.001,(sampleAt-qt.prevAt)/1000):0;
        if(dt>0){
          if(qt.prevProg!=null)qt.progRate=clamp((prog-qt.prevProg)/dt,-2,2);
          if(rem!=null&&qt.prevRem!=null)qt.remRate=Math.min(0,(rem-qt.prevRem)/dt);
        }
        qt.prevProg=prog;qt.prevRem=rem;qt.prevAt=sampleAt;
        qt.sampleAt=sampleAt;qt.progAtSample=prog;qt.etaAtSample=eta;
        qt.remAtSample=rem!=null?rem:(qt.totalM&&prog!=null?Math.max(0,qt.totalM*(1-prog)):null);
        if(qt.totalM==null&&qt.remAtSample!=null)qt.totalM=qt.remAtSample;
        qt.lastProgress=prog;
      }
      if(!qt.start)return null;
      const travelAt=ms=>{
        const el=Math.max(0,ms-qt.sampleAt)/1000;
        let prog=qt.progAtSample;
        if(qt.totalEta>0&&qt.etaAtSample!=null)prog=clamp(1-Math.max(0,qt.etaAtSample-el)/qt.totalEta,0,1);
        if(qt.progRate!=null)prog=clamp(qt.progAtSample+qt.progRate*el,0,1);
        prog=clamp(prog,0,1);
        let rem=qt.remAtSample;
        if(rem!=null&&qt.remRate!=null)rem=Math.max(0,rem+qt.remRate*el);
        else if(qt.totalM>0)rem=Math.max(0,qt.totalM*(1-prog));
        const eta=qt.etaAtSample!=null?Math.max(0,qt.etaAtSample-el):null;
        const start=qt.start,destPoint=qt.destPoint,destSystem=qt.destSystem||start?.system||null;
        let sys=start.system,pos={x:start.x,y:start.y},basis='hold';
        if(destPoint&&destSystem&&!qt.approx){
          if(start.system===destSystem){
            pos={x:start.x+(destPoint.x-start.x)*prog,y:start.y+(destPoint.y-start.y)*prog};sys=destSystem;basis='qt';
          }else{
            if(!qt.entryPoint&&start.nodeId&&qt.destId){
              const sn=chart.nodes.get(start.nodeId),dn=chart.nodes.get(qt.destId);
              if(sn&&dn){const route=buildRoute(sn,dn);if(route&&!route.error){for(const leg of route.legs){if(leg.kind==='jump'&&systemOf(leg.to)===destSystem){const p=displayPos(leg.to)||(point(leg.to)?leg.to:null);if(p){qt.entryPoint={system:destSystem,x:p.x,y:p.y};break;}}}}}
            }
            if(qt.entryPoint&&qt.entryPoint.system===destSystem){
              const ep=qt.entryPoint;
              pos={x:ep.x+(destPoint.x-ep.x)*prog,y:ep.y+(destPoint.y-ep.y)*prog};sys=destSystem;basis='qt-cross';
            }
          }
        }
        return {kind:'travel',system:sys,x:pos.x,y:pos.y,nodeId:null,label:qt.destLabel||w('跃迁中','In quantum'),
          progress:prog,remainingDistanceM:rem,distanceM:rem,etaSeconds:eta,basis,
          start:qt.start,startSystem:qt.start?.system||null,destSystem:qt.destSystem||null,destId:qt.destId,destLabel:qt.destLabel,note:''};
      };
      const r=travelAt(now);
      qt.lastResult=r;finish(r);return r;
    }
    // Not in QT: freeze at the last QT progress point when a jump has just ended.
    if(pt.qtActive&&pt.qt){
      const stopAt=sampleAt?Math.min(now,sampleAt):now;
      let fr=null;
      try{
        const qt=pt.qt;
        if(qt.start){const tmp=pt.lastResult;const savedQt=pt.qt;fr=null;
          const el=Math.max(0,stopAt-qt.sampleAt)/1000;
          let prog=qt.progAtSample;
          if(qt.totalEta>0&&qt.etaAtSample!=null)prog=clamp(1-Math.max(0,qt.etaAtSample-el)/qt.totalEta,0,1);
          if(qt.progRate!=null)prog=clamp(qt.progAtSample+qt.progRate*el,0,1);
          prog=clamp(prog,0,1);
          let rem=qt.remAtSample;
          if(rem!=null&&qt.remRate!=null)rem=Math.max(0,rem+qt.remRate*el);
          else if(qt.totalM>0)rem=Math.max(0,qt.totalM*(1-prog));
          const last=qt.lastResult||tmp;
          if(last)fr={...last,kind:'interrupted',progress:prog,remainingDistanceM:rem,distanceM:rem};
        }
      }catch{}
      if(fr){pt.interrupted=fr;pt.lastResult=fr;}
      pt.qtActive=false;
    }
    const originId=pt.qt?.originId||null;
    let acceptExact=!!exact;
    if(exact&&pt.interrupted){
      // Ignore the stale launch-origin snapshot until fresh location telemetry arrives.
      if(originId&&exact.nodeId===originId)acceptExact=false;
    }
    if(acceptExact){pt.interrupted=null;pt.lastExact=exact;return finish({...exact});}
    if(pt.interrupted)return finish({...pt.interrupted});
    if(pt.lastExact)return finish({...pt.lastExact});
    // Telemetry gives only a system name (no precise place yet): keep the player marker and
    // "My location" usable at that system's catalog root. The star map marker stays at the
    // interrupted QT point when no new precise location has arrived (handled above).
    {
      const sysHint=(fix&&fix.system)||playerSystemHint(locRec);
      if(sysHint){const fb=playerFallbackCenter(sysHint);if(fb.system)return finish({kind:'system',system:fb.system,x:fb.x,y:fb.y,nodeId:fb.nodeId||null,label:fb.label,note:''});}
    }
    pt.lastResult=null;
    return null;
  }
  // 17.0.6-Alpha1261230_8（T04）：updatePlayer（节点解析 + QT 外推）每帧最多被调用 4 次
  // （ensureR9Layout / drawSystem / 玩家标记 / draw 尾部），按帧号记忆化成一次。
  let playerCacheFrame=-1,playerCacheVal=null,frameSeq=0;
  function playerInfo() {
    if(playerCacheFrame===frameSeq)return playerCacheVal;
    playerCacheFrame=frameSeq;
    playerCacheVal=updatePlayer();
    return playerCacheVal;
  }
  function playerStatusText(pl) {
    if(!pl)return '';
    const pct=pl.progress!=null?Math.round(clamp(pl.progress,0,1)*100)+'%':'';
    if(pl.kind==='travel'){
      // T11：跃迁旁注改为「ID + 剩余到达时间（ETA，mm:ss）」— APK fmtEta 口径。
      const id=(me()&&nameOf(me()))||w('本机','You');
      const eta=finite(Number(pl.etaSeconds))?'ETA '+fmtEtaMmss(Math.max(0,Number(pl.etaSeconds))):'';
      return eta?id+'  '+eta:w('本机 · 跃迁','You · QT');
    }
    if(pl.kind==='interrupted')return w('本机 · 中断 '+pct,'You · interrupted '+pct);
    return w('本机','You');
  }
  function quantumEtaFor(key,src) {
    if(src==null||!Number.isFinite(Number(src))||Number(src)<0)return null;
    const now=performance.now();
    let rec=quantumEta.get(key);
    if(!rec||Math.abs(rec.src-src)>1.5||now-rec.at>12000){rec={src:Number(src),at:now};quantumEta.set(key,rec);}
    return Math.max(0,rec.src-(now-rec.at)/1000);
  }
  // 17.0.6-Alpha1261230_8（T13）：跃迁航线数据契约（星桥侧同步实现）——
  // ship.quantum.{from,to} = {system,x,y,z,name}|null 提供真实出发点/目的地；
  // 优先于地点推断使用，缺字段时回退原逻辑并保持防御（解析失败不画线）。
  function contractPoint(raw) {
    if(!raw||typeof raw!=='object'||Array.isArray(raw))return null;
    const sys=systemKey(text(raw.system))||text(raw.system)||'';
    if(clean(raw.name)){
      const n=resolvePlaceName(text(raw.name),sys);
      if(n&&point(n)){const p=displayPos(n)||n;return {node:n,system:systemOf(n)||sys,x:p.x,y:p.y};}
    }
    if(finite(raw.x)&&finite(raw.y))return {node:null,system:sys,x:Number(raw.x),y:Number(raw.y)};
    return null;
  }
  const worldPtOf=n=>{
    if(!n)return null;
    const p=displayPos(n)||(point(n)?n:null);
    return p?{system:systemOf(n)||'',x:p.x,y:p.y}:null;
  };
  function quantumRoutes() {
    if(!chart)return [];
    const out=[],seen=new Set(),self=me();
    let t=null;try{t=liveTelemetry();}catch{t=null;}
    const totalM=legs=>legs.reduce((s,l)=>s+(finite(Number(l?.distanceM))?Number(l.distanceM):0),0);
    const push=(id,label,isSelf,member,startNode,destNode,q,extra)=>{
      const fromC=q&&q.from?contractPoint(q.from):null;
      const toC=q&&q.to?contractPoint(q.to):null;
      const start=fromC?.node||startNode||null;
      const dest=toC?.node||destNode||null;
      const fromPt=fromC||(start?worldPtOf(start):null);
      const toPt=toC||(dest?worldPtOf(dest):null);
      if(!fromPt&&!toPt)return;
      const route=(start&&dest)?buildRoute(start,dest):null;
      const legs=route&&!route.error?route.legs:[];
      out.push({id,label,self:isSelf,member,start,dest,fromPt,toPt,
        legs,etaSrc:etaNumber(q?.etaSeconds),color:QT_BLUE,destText:text(q?.dest),
        quantum:q&&extra?{state:q.state,dest:q.dest,etaSeconds:q.etaSeconds,remainingDistanceM:q.remainingDistanceM,
          spoolRatio:q.spoolRatio,calibrationRatio:q.calibrationRatio,
          totalDistanceM:finite(Number(q.totalDistanceM))?Number(q.totalDistanceM):null,
          totalEtaS:finite(Number(q.totalEtaS))?Number(q.totalEtaS):null}:q||null,
        totalM:(extra&&finite(Number(q.totalDistanceM))&&Number(q.totalDistanceM)>0)?Number(q.totalDistanceM):(totalM(legs)||null),
        totalEta:(extra&&finite(Number(q.totalEtaS))&&Number(q.totalEtaS)>0)?Number(q.totalEtaS):null});
      seen.add(id);
    };
    if(t&&isQuantumTravel(t.state)&&(t.dest||t.active)){
      // 17.0.6-Alpha1261230_8（T13）：本机跃迁线优先用星桥下发的真实出发点/目的地（frame.starboxRoute →
      // selfForAtlas → me().ship.quantum.from/to），没有时回退到按当前位置/地点名的推断。
      const sq=(self&&self.ship&&self.ship.quantum)||{};
      push('self',(self&&nameOf(self))||w('本机','You'),true,self,
        routePointNode(locationNode(telemetryLocationRecord(t))),routePointNode(resolvePlaceName(t.dest)),
        {...t,from:t.from||sq.from||null,to:t.to||sq.to||null},true);
    }
    for(const m of room()?.members||[]){
      if(!m||m.id===self?.id)continue;
      const q=m.ship?.quantum;
      if(!q||!isQuantumTravel(q.state)||!q.dest)continue;
      push('m:'+m.id,nameOf(m),false,m,routePointNode(locationNode(m)),routePointNode(resolvePlaceName(q.dest)),q,false);
    }
    for(const k of [...quantumEta.keys()])if(!seen.has(k))quantumEta.delete(k);
    return out;
  }
  // 17.0.6-Alpha1261230_8（T13）：前两次跃迁路径线数据契约 ship.routeHistory（≤2，最新在
  // 前）：{from,to,at,state:"arrived"|"interrupted"}，from/to 同 quantum.from/to。缺字段整条不画。
  function routeHistoryOf(owner) {
    const arr=owner?.ship?.routeHistory;
    if(!Array.isArray(arr))return [];
    const out=[];
    for(const h of arr.slice(0,2)){
      if(!h||typeof h!=='object'||Array.isArray(h))continue;
      const f=contractPoint(h.from),t=contractPoint(h.to);
      if(!f||!t)continue;
      out.push({from:f,to:t,at:finite(h.at)?h.at:0,state:text(h.state)});
    }
    return out;
  }
  // Requirement 7 progress point: position of the member along its route line from
  // remainingDistanceM/totalDistanceM (or the static legs total), falling back to spoolRatio.
  function trackProgress(tr) {
    const q=tr?.quantum;
    if(!q)return null;
    const rem=Number(q.remainingDistanceM);
    if(finite(rem)&&rem>=0&&finite(tr.totalM)&&tr.totalM>0)return clamp(1-rem/tr.totalM,0,1);
    const eta=Number(q.etaSeconds);
    if(finite(eta)&&eta>=0&&finite(tr.totalEta)&&tr.totalEta>0)return clamp(1-eta/tr.totalEta,0,1);
    if(fraction(Number(q.spoolRatio)))return Number(q.spoolRatio);
    if(fraction(Number(q.calibrationRatio)))return Number(q.calibrationRatio)*.5;
    return null;
  }
  function routeSystemSeq(track) {
    const seq=[],push=s=>{if(s&&seq.at(-1)!==s)seq.push(s);};
    for(const leg of track.legs||[]){push(systemOf(leg.from));push(systemOf(leg.to));}
    if(!seq.length){if(track.fromPt)push(track.fromPt.system);if(track.toPt)push(track.toPt.system);}
    return seq;
  }
  function quadPoints(pa,pb,bend,steps=16) {
    const dx=pb.x-pa.x,dy=pb.y-pa.y,len=Math.hypot(dx,dy)||1;
    const nx=-dy/len,ny=dx/len,cx=(pa.x+pb.x)/2+nx*bend,cy=(pa.y+pb.y)/2+ny*bend,out=[];
    for(let i=0;i<=steps;i++){
      const t=i/steps,u=1-t;
      out.push({x:u*u*pa.x+2*u*t*cx+t*t*pb.x,y:u*u*pa.y+2*u*t*cy+t*t*pb.y});
    }
    return out;
  }
  // R8 flowing route: a soft glow, a moving bright central dash and a comet head, plus two
  // side lanes (±3 px normal) whose short dashes/dots travel toward the destination.
  // opts: {width, speed, glow, weak, count}. Direction follows the points order.
  function drawFlowPath(ctx,pts,phase,color,opts={}) {
    if(!pts||pts.length<2)return;
    const base=color||'#4FB6FF';
    const width=Math.max(1.3,Number(opts.width)||2.2);
    const speed=Math.max(.25,Number(opts.speed)||1);
    const glow=Math.max(0,Number(opts.glow)||0);
    const weak=!!opts.weak;
    const boost=glow>0?clamp(glow/40,1,2.4):1;
    const trace=()=>{ctx.beginPath();ctx.moveTo(pts[0].x,pts[0].y);for(let i=1;i<pts.length;i++)ctx.lineTo(pts[i].x,pts[i].y);};
    ctx.save();ctx.lineJoin='round';ctx.lineCap='round';
    trace();ctx.strokeStyle=hexA(base,weak?.055:.10);ctx.lineWidth=width*(weak?4.4:5.4)*boost;ctx.stroke();
    trace();ctx.strokeStyle=hexA(base,weak?.12:.20);ctx.lineWidth=width*(weak?2.2:2.9)*boost;ctx.stroke();
    trace();ctx.strokeStyle=hexA(base,weak?.56:.86);ctx.lineWidth=width;ctx.stroke();
    // moving bright segment (center flow)
    const dash=[Math.max(13,width*6.5),Math.max(24,width*12)],cycle=dash[0]+dash[1],off=-((phase*speed*62)%cycle);
    ctx.setLineDash(dash);ctx.lineDashOffset=off;
    trace();ctx.strokeStyle=hexA(QT_BLUE_PALE,weak?.68:.94);ctx.lineWidth=Math.max(1.2,width*.92);ctx.stroke();
    ctx.setLineDash([]);
    const segs=[],cum=[0];let total=0;
    for(let i=1;i<pts.length;i++){
      const d=Math.hypot(pts[i].x-pts[i-1].x,pts[i].y-pts[i-1].y);
      segs.push(d);total+=d;cum.push(total);
    }
    if(total>1){
      const at=d=>{
        const wrapped=((d%total)+total)%total;
        let i=0;while(i<segs.length-1&&wrapped>cum[i+1])i++;
        const len=segs[i]||1,k=clamp((wrapped-cum[i])/len,0,1);
        const tx=(pts[i+1].x-pts[i].x)/len,ty=(pts[i+1].y-pts[i].y)/len;
        return {x:pts[i].x+(pts[i+1].x-pts[i].x)*k,y:pts[i].y+(pts[i+1].y-pts[i].y)*k,tx,ty,nx:-ty,ny:tx};
      };
      // Comet head + short trail in the center lane.
      const f=((phase*speed*.22)%1+1)%1,head=at(f*total),tail=at(f*total-Math.min(total*.16,42));
      ctx.beginPath();ctx.moveTo(tail.x,tail.y);ctx.lineTo(head.x,head.y);
      ctx.strokeStyle=hexA(base,.38);ctx.lineWidth=Math.max(2,width*1.5);ctx.stroke();
      ctx.beginPath();ctx.arc(head.x,head.y,Math.max(5,width*2.4),0,Math.PI*2);ctx.fillStyle=hexA(base,.22);ctx.fill();
      ctx.beginPath();ctx.arc(head.x,head.y,Math.max(2.4,width*1.15),0,Math.PI*2);ctx.fillStyle='#F2FBFF';ctx.fill();
      // Two side lanes: a short dash + dot moving toward the destination.
      const sideOff=3+Math.max(0,width-2)*.5;
      for(const side of [-1,1]){
        for(const [shift,alpha,size] of [[0,.92,1.75],[.36,.52,1.2]]){
          const g=((f+shift)%1+1)%1,p=at(g*total);
          const ox=p.nx*side*sideOff,oy=p.ny*side*sideOff,dx=p.tx*Math.max(4,width*2.4),dy=p.ty*Math.max(4,width*2.4);
          line(ctx,p.x-dx+ox,p.y-dy+oy,p.x+dx+ox,p.y+dy+oy,hexA('#E9F8FF',alpha),Math.max(1.1,width*.48));
          ctx.beginPath();ctx.arc(p.x+ox+dx,p.y+oy+dy,size,0,Math.PI*2);ctx.fillStyle=hexA(base,alpha*.85);ctx.fill();
        }
      }
    }
    ctx.restore();
  }
  // APK quantumChip (StarMap.java 3589-3621) look: rounded 8 plate, coloured border, left dot,
  // faint ETA progress bar under the text. Used for auto-route ETA chips and status pills.
  function drawRoutePill(ctx,x,y,label,color,self=false,used=null) {
    let t=String(label||'');if(!t)return;
    const base=color||QT_BLUE,hi=self?QT_BLUE_HI:base,pale=self?QT_BLUE_PALE:QT_BLUE_HI;
    ctx.save();
    ctx.font='700 12.5px "Microsoft YaHei","PingFang SC",system-ui,sans-serif';
    const maxW=Math.min(Math.max(120,cw-24),320);
    while(t.length>3&&ctx.measureText(t).width>maxW-24)t=t.slice(0,-2)+'…';
    const w=Math.min(maxW,Math.ceil(ctx.measureText(t).width)+30),h=26;
    const px=clamp(x-w/2,6,Math.max(6,cw-w-6));
    let py=clamp(y-h/2,6,Math.max(6,ch-h-6));
    if(used){
      for(const sh of [0,30,-30,60,-60,90,-90,120,-120]){
        const tt=clamp(py+sh,6,Math.max(6,ch-h-6));
        if(!used.some(([u0,u1,u2,u3])=>px-3<u2&&px+w+3>u0&&tt-3<u3&&tt+h+3>u1)){py=tt;break;}
      }
      used.push([px,py,px+w,py+h]);
    }
    ctx.fillStyle=hexA(bgTheme&&bgTheme.bg?bgTheme.bg:'#050D18',.92);
    ctx.beginPath();if(ctx.roundRect)ctx.roundRect(px,py,w,h,8);else ctx.rect(px,py,w,h);ctx.fill();
    ctx.strokeStyle=hexA(hi,.91);ctx.lineWidth=1.4;ctx.stroke();
    ctx.beginPath();ctx.arc(px+11,py+h*.5,3.3,0,Math.PI*2);ctx.fillStyle=pale;ctx.fill();
    ctx.fillStyle=hexA(QT_BLUE,.35);ctx.fillRect(px+18,py+h-5,Math.max(0,w-26),1.6);
    ctx.fillStyle=self?QT_CREAM:QT_TEXT;
    ctx.textBaseline='middle';ctx.fillText(t,px+18,py+h*.5+1);
    ctx.restore();
  }
  // APK fmtEta (StarMap.java 3216-3220): mm:ss, h:mm:ss past an hour; missing → --:--.
  function fmtEtaMmss(sec) {
    if(!finite(sec)||sec<0)return QT_NO_ETA;
    const s=Math.max(0,Math.ceil(sec));
    if(s>=3600)return Math.floor(s/3600)+':'+String(Math.floor(s/60)%60).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
    return String(Math.floor(s/60)).padStart(2,'0')+':'+String(s%60).padStart(2,'0');
  }
  // Auto-route ETA chip: "成员 ID  ·  ETA mm:ss" with vertical stacking against `used`.
  function drawQuantumChip(ctx,x,y,label,etaSec,self,used) {
    drawRoutePill(ctx,x,y,label+'  ·  ETA '+fmtEtaMmss(etaSec),QT_BLUE,!!self,used);
  }
  function drawCountBadge(ctx,x,y,n) {
    if(n<2)return;
    ctx.save();
    ctx.beginPath();ctx.arc(x,y,8.6,0,Math.PI*2);
    ctx.fillStyle='rgba(4,15,28,.95)';ctx.fill();
    ctx.strokeStyle=hexA(QT_BLUE_HI,.92);ctx.lineWidth=1.5;ctx.stroke();
    ctx.font='700 10.5px "Microsoft YaHei","PingFang SC",system-ui,sans-serif';
    ctx.textAlign='center';ctx.textBaseline='middle';ctx.fillStyle=QT_BLUE_PALE;
    ctx.fillText(String(Math.min(n,99)),x,y+.5);
    ctx.restore();
  }
  // 17.0.6：银河总览里的小队成员仍用「浅色小光点」（亮白内核 + 淡蓝光晕）。
  function drawLightDot(ctx,x,y,r,alpha=1) {
    const rr=clamp(r||4.4,2.4,9);
    ctx.save();
    const g=ctx.createRadialGradient(x,y,0,x,y,rr*3.4);
    g.addColorStop(0,'rgba(232,246,255,'+(0.52*alpha)+')');
    g.addColorStop(.45,'rgba(170,220,255,'+(0.17*alpha)+')');
    g.addColorStop(1,'rgba(170,220,255,0)');
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(x,y,rr*3.4,0,Math.PI*2);ctx.fill();
    ctx.beginPath();ctx.arc(x,y,rr,0,Math.PI*2);ctx.fillStyle='rgba(246,252,255,'+alpha+')';ctx.fill();
    ctx.restore();
  }
  // 17.0.6-Alpha1261230_8（11b，T12 口径）：玩家/成员位置 = 「光点 + 常显 ID」，样式参照主界面
  // 小队光点——白色小圆点 + 柔和光晕，颜色跟随成员报警色（本机为主色）。半径 4 虚拟px 亮点 +
  // 10px 光晕；ID 文本在光点右侧 6px 处，字号同小标签（mini chip 同底板）。蓝黑同心圆标已删除。
  function drawPlayerDot(ctx,x,y,col,now=0,alpha=1) {
    const pulse=.86+.14*Math.sin((now||0)/520);
    ctx.save();
    const g=ctx.createRadialGradient(x,y,0,x,y,10);
    g.addColorStop(0,hexA(col,.5*alpha*pulse));g.addColorStop(.55,hexA(col,.16*alpha*pulse));g.addColorStop(1,hexA(col,0));
    ctx.beginPath();ctx.arc(x,y,10,0,Math.PI*2);ctx.fillStyle=g;ctx.fill();
    ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);ctx.fillStyle='rgba(246,252,255,'+(.96*alpha)+')';ctx.fill();
    ctx.beginPath();ctx.arc(x,y,4,0,Math.PI*2);ctx.strokeStyle=hexA(col,.55*alpha);ctx.lineWidth=1;ctx.stroke();
    ctx.restore();
  }
  // 光点右侧 6px 的常显 ID 小标签（小号、chip 同底板，mini chip 度量）。
  function drawDotIdChip(ctx,x,y,label,used) {
    let t=String(label||'');if(!t)return;
    const fs=10.5,family='"Microsoft YaHei","PingFang SC",system-ui,sans-serif';
    ctx.save();
    ctx.font='600 '+fs+'px '+family;
    t=clip(t,20);
    const tw=Math.ceil(ctx.measureText(t).width)+10,th=fs+7;
    let px=x+6,py=clamp(y-th*.5,6,Math.max(6,ch-th-6));
    if(used){
      for(const sh of [0,22,-22,44,-44]){
        const tt=clamp(py+sh,6,Math.max(6,ch-th-6));
        if(!used.some(([u0,u1,u2,u3])=>px-2<u2&&px+tw+2>u0&&tt-2<u3&&tt+th+2>u1)){py=tt;break;}
      }
      used.push([px,py,px+tw,py+th]);
    }
    ctx.beginPath();if(ctx.roundRect)ctx.roundRect(px,py,tw,th,4.5);else ctx.rect(px,py,tw,th);
    ctx.fillStyle=hexA(bgTheme&&bgTheme.bg?bgTheme.bg:'#050D18',232/255);ctx.fill();
    ctx.strokeStyle='rgba(190,228,255,.45)';ctx.lineWidth=.9;ctx.stroke();
    ctx.textAlign='left';ctx.textBaseline='alphabetic';
    ctx.fillStyle='#E6F2FF';ctx.fillText(t,px+5,py+fs+1.5);
    ctx.restore();
  }
  // APK drawMemberPins (3178-3195)：成员光点（11b 同款）+ 常显 ID；同地点成员用 crowd 偏移。
  function drawMemberPin(ctx,x,y,col,crowdOff=0,selected=false,now=0,label='',used=null) {
    const ox=crowdOff*5,oy=crowdOff*3;
    drawPlayerDot(ctx,x+ox,y+oy,col,now);
    if(selected){
      ctx.save();
      ctx.beginPath();ctx.arc(x+ox,y+oy,13+1.8*(.5+.5*Math.sin(now/450)),0,Math.PI*2);
      ctx.strokeStyle=hexA('#FF6B6B',.75);ctx.lineWidth=1.6;ctx.stroke();
      ctx.restore();
    }
    if(label)drawDotIdChip(ctx,x+ox+6,y+oy-8,label,used);
  }
  // 跃迁进度点：成员标记的缩小版（环 + 点），画在跃迁线上的当前位置。
  function drawMemberMini(ctx,x,y) {
    ctx.save();
    ctx.beginPath();ctx.arc(x,y,6.5,0,Math.PI*2);
    ctx.strokeStyle=hexA(QT_BLUE,.92);ctx.lineWidth=1.5;ctx.stroke();
    ctx.beginPath();ctx.arc(x,y,2.4,0,Math.PI*2);ctx.fillStyle=QT_BLUE_PALE;ctx.fill();
    ctx.restore();
  }
  function exceptionNodeIds() {
    const ids=new Set();
    for(const t of [focus,destination,start]){const d=t?details(t):null;const n=d?.entry;if(n?.id)ids.add(n.id);}
    const selfN=locationNode(me());if(selfN?.id)ids.add(selfN.id);
    for(const m of room()?.members||[]){const n=locationNode(m);if(n?.id)ids.add(n.id);}
    let qr=[];try{qr=quantumRoutes();}catch{}
    for(const tr of qr){if(tr.start?.id)ids.add(tr.start.id);if(tr.dest?.id)ids.add(tr.dest.id);}
    return ids;
  }

  // ---- markup --------------------------------------------------------------------------------
  // 17.0.6-Alpha1261230_8（T03）：组件与 APK StarMap 对齐——去掉星系 tab（#st-systems）、视图
  // 控制键组（#st-camera 含适配按钮）、缩放/状态条（#st-scale）、数据来源角标（#st-credit）、
  // 面包屑（#st-crumb）与标记选点提示；新增 APK 同款右侧竖排 + / − 缩放键（drawZoomButtons
  // 2562-2582）、顶部 HUD 行（mapHeader）与底部操作提示（mapFooter）。左栏默认只有搜索栏 +
  // 「我的位置」，候选列表仅在搜索输入后出现（APK drawLeftPanel 4664-4686）。
  function injectApkStyle() {
    if(document.getElementById('st-apk-style'))return;
    const st=document.createElement('style');
    st.id='st-apk-style';
    st.textContent=`
/* 17.0.6-Alpha1261230_8 A 阶段（T03）：星图悬浮框/顶栏 HUD 的 APK floatPanel 外观（StarMap.java
   4582-4633）——底色 = 地图底色掺 accent 7% @242、边 1.6px LINE2@225、圆角 18、切角 20，
   半透明、无 backdrop-filter。B 阶段（fleet.css #fl-map 段）定稿后可回收。 */
.st-side,.st-right{
  background:var(--st-panel-bg,rgba(13,27,41,.95))!important;
  background-image:none!important;
  border:1.6px solid var(--st-line2,rgba(120,150,180,.88))!important;
  border-radius:18px!important;
  backdrop-filter:none!important;-webkit-backdrop-filter:none!important;
  box-shadow:0 6px 18px rgba(0,0,0,.45)!important;
}
.st-side{border-top-right-radius:0!important;clip-path:polygon(0 0,calc(100% - 20px) 0,100% 20px,100% 100%,0 100%)!important;}
.st-right{border-top-left-radius:0!important;clip-path:polygon(20px 0,100% 0,100% 100%,0 100%,0 20px)!important;}
.st-side::after,.st-right::after{content:'';position:absolute;top:-1.6px;width:27px;height:2px;background:var(--st-accent,#6EC8FF);opacity:.9;pointer-events:none;}
.st-side::after{right:0;transform:rotate(45deg);transform-origin:top right;}
.st-right::after{left:0;transform:rotate(-45deg);transform-origin:top left;}
.st-side::before,.st-right::before{content:'';position:absolute;top:1.4px;left:24px;width:64px;height:2.8px;background:var(--st-accent,#6EC8FF);opacity:.9;pointer-events:none;}
/* APK 同款 + / − 缩放键（drawZoomButtons 2562-2572 / drawZoomKey 2574-2582）：46×46 设计单位
   （×--st-dk）、圆角 12、上缘高光、25px 字符；位置 = hudR-82（无右栏时距屏幕右缘 96，有右栏
   时距右栏左缘 94，均设计单位）。 */
#st-zoompad{position:absolute;right:calc(96px*var(--st-dk,1));top:50%;transform:translateY(-50%);display:flex;flex-direction:column;gap:calc(8px*var(--st-dk,1));z-index:6;}
.st-has-right #st-zoompad{right:var(--st-zoom-right,calc(96px*var(--st-dk,1)));}
#st-zoompad button{
  width:calc(46px*var(--st-dk,1));height:calc(46px*var(--st-dk,1));border-radius:calc(12px*var(--st-dk,1));cursor:pointer;position:relative;
  font:700 calc(25px*var(--st-dk,1))/1 "Segoe UI Symbol","Microsoft YaHei",system-ui,sans-serif;
  color:var(--st-cream,#F5EFE0);background:var(--st-zoom-bg,rgba(13,27,41,.93));
  border:1.5px solid var(--st-accent,#6EC8FF);
}
#st-zoompad button::before{content:'';position:absolute;left:8px;right:8px;top:1.2px;height:2px;background:var(--st-accent,#6EC8FF);opacity:.75;border-radius:1px;}
#st-zoompad button[disabled]{border-color:var(--st-line2,rgba(120,150,180,.59));color:var(--st-dim,#8FA3B8);cursor:default;}
#st-zoompad button[disabled]::before{opacity:.31;}
/* 顶部 HUD 行（mapHeader 2108-2117）与底部操作提示（mapFooter 2119-2122）。字号 = APK 设计
   单位 ×--st-dk（18/11.5/12/12）。 */
#st-maphead{position:absolute;left:calc(var(--st-safe-left,0px) + 18px);right:calc(var(--st-safe-right,0px) + 18px);top:6px;height:calc(44px*var(--st-dk,1));display:flex;align-items:flex-end;gap:12px;pointer-events:none;z-index:5;}
#st-maphead .st-mh-title{font-size:calc(18px*var(--st-dk,1));font-weight:700;color:var(--st-cream,#F5EFE0);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:45%;}
#st-maphead .st-mh-sub{font-size:calc(11.5px*var(--st-dk,1));color:var(--st-dim,#8FA3B8);letter-spacing:.08em;white-space:nowrap;}
#st-maphead .st-mh-right{margin-left:auto;font-size:calc(12px*var(--st-dk,1));color:var(--st-dim,#8FA3B8);white-space:nowrap;}
#st-maphead::after{content:'';position:absolute;left:0;right:0;bottom:calc(-9px*var(--st-dk,1));height:1px;background:var(--st-line2,rgba(120,150,180,.35));}
#st-mapfoot{position:absolute;left:calc(var(--st-safe-left,0px) + 18px);right:calc(var(--st-safe-right,0px) + 18px);bottom:calc(8px*var(--st-dk,1));font-size:calc(12px*var(--st-dk,1));color:var(--st-dim,#8FA3B8);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;pointer-events:none;z-index:5;}
/* APK drawBottomButtons/drawControl（4777-4811）：「我的位置」= 面板内通栏按钮（宽 =
   leftW-2·pad、高 42、圆角 10、居中文字；位置可用时 LIME+菱形）。 */
.st-actions{display:block!important;padding:0 14px 14px!important;margin-top:auto!important;}
#st-btn-here{display:flex!important;width:100%!important;justify-content:center!important;align-items:center!important;
  height:calc(42px*var(--st-dk,1))!important;border-radius:calc(10px*var(--st-dk,1))!important;
  font-size:calc(15px*var(--st-dk,1))!important;font-weight:600!important;}
/* 左栏：候选列表仅在搜索后出现（APK T15 口径）；列表头 = 候选地点 N · 轻触定位。 */
#st-list-head{display:none!important;}
.st-cand-head{display:flex;align-items:baseline;gap:.5em;padding:.35em .2em .3em;flex:none;}
.st-cand-head strong{font-size:13.5px;color:var(--st-cream,#F5EFE0);font-weight:700;}
.st-cand-head #st-cand-count{font-size:12.5px;color:var(--st-accent,#6EC8FF);}
.st-cand-head .st-cand-hint{margin-left:auto;font-size:11.5px;color:var(--st-dim,#8FA3B8);}
.st-search{background:var(--st-search-bg,rgba(20,36,52,.97))!important;border:1.4px solid var(--st-line2,rgba(120,150,180,.86))!important;border-radius:11px!important;backdrop-filter:none!important;-webkit-backdrop-filter:none!important;}
#st-btn-here{background:var(--st-zoom-bg,rgba(13,27,41,.93))!important;border:1.4px solid var(--st-accent,#6EC8FF)!important;border-radius:10px!important;color:var(--st-cream,#F5EFE0)!important;}
#st-btn-here[disabled]{border-color:var(--st-line2,rgba(120,150,180,.59))!important;color:var(--st-dim,#8FA3B8)!important;}
/* APK drawControl：位置可用 = LIME 高亮 + 菱形标记。 */
#st-btn-here.is-ready{border-color:#9FE6A8!important;color:#D9F5DE!important;background:rgba(46,74,56,.9)!important;}
#st-btn-here.is-ready svg{display:none;}
#st-btn-here.is-ready span::before{content:'◆';margin-right:.45em;color:#9FE6A8;font-size:.85em;}
.st-right .st-right-head .st-right-close{display:none!important;}
#st-crew-open{display:none!important;}`;
    (document.head||document.documentElement).appendChild(st);
  }
  function markup() {
    injectApkStyle();
    el.innerHTML=`<aside class="st-side">
      <div class="st-search" role="search">
        ${icon('search',17)}
        <input id="st-query" type="search" autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" maxlength="90"
          aria-label="${w('全局搜索所有地点','Search all locations')}" placeholder="${w('搜索地点 · 中文 / English / 别名','Search places · Chinese / English / alias')}">
        <button type="button" id="st-clear-q" data-map="clear-query" class="st-search-clear" aria-label="${w('清除搜索','Clear search')}" hidden>${icon('cross',13)}</button>
      </div>
      <div id="st-results" class="st-results fl-scroll" hidden>
        <div class="st-cand-head" id="st-cand-head" hidden>
          <strong>${w('候选地点','Places')}</strong><span id="st-cand-count"></span>
          <span class="st-cand-hint">${w('轻触定位 · 回车一键定位','Tap to locate · Enter locates the first')}</span>
        </div>
        <p id="st-empty" class="fl-hint" role="status"></p>
        <div id="st-list"></div>
        <button type="button" id="st-more" data-map="more" class="fl-wide" hidden></button>
      </div>
      <article id="st-detail" class="st-detail fl-scroll" hidden>
        <div id="st-info"></div>
        <div id="st-support"></div>
      </article>
      <form id="st-editor" class="st-editor" hidden>
        <label>${w('标记名称','Marker name')}<input id="st-mark-name" type="text" maxlength="48" required autocomplete="off"></label>
        <p id="st-mark-at" class="fl-hint"></p>
        <div class="fl-inline"><button type="submit" class="fl-primary">${w('保存','Save')}</button>
          <button type="button" data-map="abort">${w('取消','Cancel')}</button></div>
      </form>
      <div class="st-actions" id="st-actions" role="group" aria-label="${w('星图操作','Map actions')}">
        <button type="button" id="st-btn-here" data-map="here">${icon('locate',15)}<span>${w('我的位置','My location')}</span></button>
      </div>
    </aside>
    <div class="st-space" id="st-space">
      <canvas id="st-field" tabindex="0" aria-label="${w('星图：拖动平移，滚轮或双指缩放，轻触选中，双击定位','Map: drag to pan, wheel or pinch to zoom, tap to select, double-tap to locate')}"></canvas>
      <div id="st-maphead" aria-hidden="true"><span class="st-mh-title"></span><span class="st-mh-sub"></span><span class="st-mh-right"></span></div>
      <div id="st-mapfoot" aria-hidden="true"></div>
      <div id="st-zoompad" role="group" aria-label="${w('缩放','Zoom')}">
        <button type="button" data-map="in" title="${w('放大','Zoom in')}" aria-label="${w('放大','Zoom in')}">+</button>
        <button type="button" data-map="out" title="${w('缩小','Zoom out')}" aria-label="${w('缩小','Zoom out')}">−</button>
      </div>
      <div id="st-error" hidden><p id="st-error-text"></p><button type="button" data-map="retry">${w('重新加载','Retry')}</button></div>
    </div>
    <aside class="st-right" id="st-right" hidden aria-label="${w('小队成员','Crew')}">
      <header class="st-right-head"><div><span class="fl-eyebrow" id="st-right-eyebrow"></span><h2 id="st-right-title"></h2></div></header>
      <div id="st-right-body" class="st-right-body fl-scroll"></div>
      <div id="st-right-foot" class="st-right-foot"></div>
    </aside>`;
    $('query').value=query;
    const q=$('query');
    q.addEventListener('compositionstart',()=>{composing=true;});
    q.addEventListener('compositionend',()=>{composing=false;compositionEndedAt=performance.now();query=q.value;limit=LIST_STEP;onQueryChanged();});
    q.addEventListener('input',()=>{if(composing)return;query=q.value;limit=LIST_STEP;onQueryChanged();});
    q.addEventListener('keydown',e=>{
      if(e.key!=='Enter'||e.shiftKey||e.repeat)return;
      // IME composition (including browsers that report keyCode 229) must never jump the map.
      if(e.isComposing||composing||e.keyCode===229||performance.now()-compositionEndedAt<90)return;
      e.preventDefault();
      if(q.value!==query){query=q.value;limit=LIST_STEP;}
      const term=norm(q.value);
      if(!term)return;
      const found=searchResults(term);
      if(!found.length){feedbackLocal(w('没有匹配项，请试试其他名称或别名。','No matches. Try another name or alias.'),true);return;}
      q.blur();
      chooseResult(found[0].tag);
      const dd=details(found[0].tag);
      if(dd)feedbackLocal(w('已定位：','Located: ')+clip(dd.title,36),false,2200);
    });
    $('editor').addEventListener('submit',saveMarker);
    el.addEventListener('click',click);
    field=$('field');bindChart();
  }
  function onQueryChanged() {
    const term=norm(query);
    if(term){
      limit=LIST_STEP;
      if(focus){focus=null;detailStamp='';if(mode==='focus')mode=system;}
      if($('results'))$('results').scrollTop=0;
    }
    if(focus&&!term)return;
    render();
  }

  // ---- chart loading -------------------------------------------------------------------------
  async function load() {
    if(loading||!alive)return;
    loading=true;error='';const revision=++epoch;
    render();
    const ctl=new AbortController();
    const timer=setTimeout(()=>ctl.abort(),12000);
    try {
      const res=await fetch('./locations.json',{cache:'no-cache',signal:ctl.signal,credentials:'omit',redirect:'error'});
      if(!alive||revision!==epoch)return;
      if(!res.ok)throw Error('resource');
      const next=parseChart(await res.json());
      if(!alive||revision!==epoch)return;
      chart=next;systemFitCache.clear();galaxyCache=null;rotatedCache.clear();
      // 17.0.6-Alpha1261230_8（B-2）：资料版本变化时清空星体精灵缓存（APK syncSpriteCaches）。
      if(spriteAtlasVer!==chart.version){spriteAtlasVer=chart.version;bodySprites.clear();}
      applySaved();
      // 17.0.6-Alpha1261230_8（T03）：资料详情随 #st-credit 角标一并移除（APK 无此组件）。
      if(!chart.fresh())feedbackLocal(outOfDate,true);
      if(prefs.broken)feedbackLocal(w('本机标记存储异常，已保留原记录','Marker storage error. Existing data preserved.'),true);
    }catch(e){
      if(alive&&revision===epoch){
        error=e.message==='license'?w('资料缺少授权，无法加载','Missing data permission'):
          e.message==='catalog'?w('星图资料版本不符，请更新完整版本','Map data version mismatch. Update the complete package.'):
          e.message==='game'?w('星图与当前游戏版本不符，请更新资料','Map data does not match this game build. Update the map.'):invalidData;
        chart=null;
      }
    }finally{
      clearTimeout(timer);loading=false;if(alive)render();
    }
  }
  // 17.0.6-Alpha1261230_8（T03）：星系切换 tab（#st-systems）已按 APK 对齐移除——进入星系只
  // 有「银河总览轻触星系 / 放大到 2.05×」两条路径，与 StarMap 一致；buildSystems 随之删除。
  function applySaved() {
    if(system&&!chart.systems.some(s=>s.name===system))system=null;
    if(focus&&focus.kind==='mark'&&!markById(focus.id))focus=null;
    if(focus&&focus.kind==='node'&&!chart.nodes.has(focus.id))focus=null;
    if(destination&&destination.kind==='node'&&!chart.nodes.has(destination.id))destination=null;
    if(destination&&destination.kind==='mark'&&!markById(destination.id))destination=null;
    if(start&&start.kind==='node'&&!chart.nodes.has(start.id))start=null;
    if(start&&start.kind==='mark'&&!markById(start.id))start=null;
    if(mode==='focus')mode='system';
    if(mode==='system'){
      if(!system){mode='galaxy';return;}
      const info=systemInfo(system);
      if(info){if(saved?.view&&saved?.mode==='system'){view={...saved.view};viewTouched=true;viewSystem=system;constrainView();}else{view={...info.fit};viewTouched=false;viewSystem=system;}}
      return;
    }
    mode='galaxy';system=null;focus=null;
    const ginfo=galaxyInfo();
    if(ginfo){
      if(saved?.mode==='galaxy'&&saved?.gview&&saved?.gviewTouched&&finite(saved.gview.x)&&finite(saved.gview.y)&&finite(saved.gview.zoom)){
        gview={x:saved.gview.x,y:saved.gview.y,zoom:saved.gview.zoom};gviewTouched=true;constrainGalaxy();
      }else{gview={...ginfo.fit};gviewTouched=false;}
    }
  }

  // ---- preferences ---------------------------------------------------------------------------
  function stamps(){listStamp='';detailStamp='';rightStamp='';crumbStamp='';}
  function commit(update) {
    if(prefs.broken){feedbackLocal(w('设备存储异常，未覆盖原记录','Storage error. Existing records unchanged.'),true);return false;}
    const next={favorites:new Set(prefs.favorites),marks:new Map(prefs.marks)};
    update(next);
    try {
      localStorage.setItem(STORAGE,JSON.stringify({favorites:[...next.favorites],marks:[...next.marks.values()]}));
      Object.assign(prefs,next);
      stamps();return true;
    } catch {feedbackLocal(w('本机存储失败，未更改原记录','Device storage failed. No changes saved.'),true);return false;}
  }
  function editMarker(item) {
    if(!item)return;
    if(!item.id&&prefs.marks.size>=MAX_MARKS){
      feedbackLocal(w('标记点已达上限 50 个，请先在标记点菜单删除。','Marker limit of 50 reached. Remove one first.'),true);return;
    }
    editor={...item};
    if(item.id){const existing=prefs.marks.get(item.id);if(existing)editor={...existing,...item};}
    else editor.id='M'+Date.now().toString(36)+Math.random().toString(36).slice(2,8);
    dropMode=false;
    $('mark-name').value=editor.name||'';
    {const ma=$('mark-at'),pn=editor.node?chart?.nodes.get(editor.node):null;biSet(ma,pn?pathPair(pn):null,pn?pathName(pn):w('自由标记只保存在星盒，不能转为游戏位置。','Free markers stay in StarBox and cannot become game locations.'));}
    render();$('mark-name').focus();$('mark-name').select();
  }
  function saveMarker(e) {
    e.preventDefault();
    const n=text($('mark-name').value).slice(0,48);
    if(!n||!editor)return;
    const updated={...editor,name:n};
    if(!updated.id)updated.id='M'+Date.now().toString(36)+Math.random().toString(36).slice(2,8);
    const isNew=!prefs.marks.has(updated.id);
    if(isNew&&prefs.marks.size>=MAX_MARKS){feedbackLocal(w('标记点已达上限 50 个。','Marker limit of 50 reached.'),true);return;}
    if(commit(p=>p.marks.set(updated.id,updated))){
      editor=null;focus=slot('mark',updated.id);confirmErase='';
      if(updated.squad)marksOpen=true;
      if(updated.system)system=updated.system;
      if(destination&&destination.kind==='mark'&&destination.id===updated.id){/* keep */}
      feedbackLocal(w('标记已保存到本机','Marker saved on this device')); render();
      if(updated.squad&&inSquad())sharedSet(updated);
    }
  }
  function startDrop() {
    if(mode!=='system'){feedbackLocal(w('请先进入一个星系，再在地图上选点。','Enter a system first, then pick a point on the map.'),true);return;}
    editor=null;dropMode=true;render();
  }
  function placeFreeMarker(pt) {
    const p=world(pt.x,pt.y);
    const c=chartFromWorld(p.x,p.y);
    if(!point(c)){feedbackLocal(w('请选择资料范围内的位置','Pick within the chart'),true);return;}
    dropMode=false;
    editMarker({x:c.x,y:c.y,system});
  }

  // ---- navigation / state --------------------------------------------------------------------
  function startMotion(kind='fade',dur=280){if(matchMedia('(prefers-reduced-motion: reduce)').matches){motion=null;return;}motion={kind,start:performance.now(),dur};}
  function motionAlpha(){if(!motion)return 1;return easeOut(clamp((performance.now()-motion.start)/motion.dur,0,1));}
  function bumpBoundary(dir='in',x=null,y=null){boundaryAt=performance.now();boundaryDir=dir;boundaryX=finite(x)?x:Math.max(12,cw*.5);boundaryY=finite(y)?y:Math.max(12,ch*.5);invalidate();}
  function toGalaxy() {
    if(!chart)return;
    mode='galaxy';system=null;focus=null;editor=null;dropMode=false;viewTouched=false;hover=null;
    pointerMap.clear();gesture=null;
    const info=galaxyInfo();if(info){gview={...info.fit};gviewTouched=false;}
    startMotion('fade',300);render();invalidate();
  }
  function enterSystem(sysName) {
    if(!chart)return;
    const target=chart.systems.find(s=>s.name===sysName);
    if(!target)return;
    system=target.name;mode='system';focus=null;editor=null;dropMode=false;hover=null;
    pointerMap.clear();gesture=null;
    fitSystem(system,true);viewTouched=false;startMotion('fade',300);render();invalidate();
  }
  function fitGalaxy(silent=false) {
    const info=galaxyInfo();if(!info)return;
    gview={...info.fit};gviewTouched=false;
    if(!silent)startMotion('fade',220);
    invalidate();
  }
  function toSystem() {
    if(mode==='focus'){
      mode='system';focus=null;dropMode=false;editor=null;
      if(viewSystem!==system)fitSystem(system,true);
      startMotion('fade',240);render();invalidate();return true;
    }
    if(focus){
      focus=null;detailStamp='';
      if(mode==='system'&&system){fitSystem(system,true);viewTouched=false;startMotion('fade',220);}
      render();invalidate();return true;
    }
    return false;
  }
  function anchorFor(n) {
    let cur=n,guard=0;
    while(cur&&guard++<24){if(['Star','Planet','Moon'].includes(cur.type))return cur;cur=chart?.nodes.get(cur.parent);}
    return null;
  }
  function goNode(target,node,opts={}) {
    if(!node)return;
    const sys=systemOf(node);
    if(node.parent===null||node.type==='Star'){
      // Only clicking/selecting a system from the galaxy overview enters that system.
      if(mode==='galaxy'&&(node.name||sys)){enterSystem(node.name||sys);return;}
      focus=target;editor=null;dropMode=false;render();invalidate();return;
    }
    // Selection never changes the current zoom/center. Cross-system picks switch to the
    // target's system at its normal fit view; same-system picks only select the target.
    const cross=!system||mode==='galaxy'||(sys&&system!==sys);
    if(cross){
      if(sys&&chart.systems.some(s=>s.name===sys))system=sys;
      mode='system';focus=target;editor=null;dropMode=false;
      const info=systemInfo(system);
      if(info){view={...info.fit};viewTouched=false;viewSystem=system;}
      if(!opts.silent)startMotion('fade',180);
      render();invalidate();return;
    }
    focus=target;editor=null;dropMode=false;
    if(!opts.silent)startMotion('fade',150);
    render();invalidate();
  }
  // Explicit "Locate / zoom" action from the detail panel: the only select-related path
  // that centers and zooms (planet ≥5×, station/moon ≥16×); also reachable via wheel/pinch.
  function locateFocus() {
    const d=details(focus);if(!d?.entry||d.stale)return;
    const node=d.entry,sys=systemOf(node);
    if(sys&&chart.systems.some(s=>s.name===sys)&&(mode==='galaxy'||system!==sys)){
      system=sys;mode='system';const info=systemInfo(system);
      if(info){view={...info.fit};viewTouched=false;viewSystem=system;}
    }
    const facility=['Manmade','Manmade_VisibleOnInteraction','LandingZone','Outpost','PointOfInterest','NavPoint','LagrangePoint'].includes(node.type);
    const anchor=facility?anchorFor(node):null;
    const targetPoint=(anchor&&anchor.type!=='Star'&&point(anchor))?anchor:node;
    const minRel=node.type==='Planet'?PLANET_LEVEL:(node.type==='Moon'||facility)?STATION_LEVEL:PLANET_LEVEL;
    // R9: center the actual laid-out position (radial collision expansion can move a child
    // planet/moon/station away from its raw catalog point) when this system has been drawn.
    // 17.0.6-Alpha1261230_8：取自 r9 缓存布局（不再读调试序列 layoutNodes）。
    const tp=laidWorldOf(targetPoint.id)||(displayPos(targetPoint)||(point(targetPoint)?targetPoint:null));
    if(tp&&okPos(tp))center2D(tp,minRel);
    recenterId=targetPoint.id||'';
    startMotion('fade',220);render();invalidate();
  }
  // "My location": resolve the live snapshot to the most specific catalog node (a station
  // such as People's Service Station Delta, not merely the Nyx system) and focus it like
  // the detail panel's Locate action. Disabled when no reliable position is known.
  function locateHere() {
    const pr=playerInfo();
    if(!pr||!chart?.systems?.length){
      feedbackLocal(w('未检测到当前位置，暂时无法定位。','Current position unavailable; cannot locate yet.'),true,2600);
      render();
      return false;
    }
    if(pr.kind==='exact'&&pr.nodeId&&chart.nodes.has(pr.nodeId)){
      const n=chart.nodes.get(pr.nodeId);
      if(n&&n.type!=='Star'&&n.parent!==null){
        goTarget(obj(n));
        const d=details(focus);
        if(d?.entry&&!d.stale)locateFocus();
        else{render();invalidate();}
        return true;
      }
    }
    const sys=pr.system&&chart.systems.some(s=>s.name===pr.system)?pr.system:(mode==='system'?system:null);
    if(!sys)return false;
    if(mode==='galaxy'||mode==='focus'||system!==sys){
      system=sys;mode='system';editor=null;dropMode=false;
      const info=systemInfo(sys);if(info){view={...info.fit};viewTouched=false;viewSystem=sys;}
    }
    focus=null;detailStamp='';
    center2D({x:pr.x,y:pr.y},pr.kind==='travel'||pr.kind==='interrupted'?PLANET_LEVEL:1);
    startMotion('fade',220);render();invalidate();
    return true;
  }
  // R9 search result/Enter semantics: switch to its system, select AND focus it (same as the
  // Locate / double-click action). Plain list clicks without an active query keep R7's
  // select-only behaviour.
  function chooseResult(target) {
    goTarget(target);
    const d=details(focus);
    if(d?.entry&&!d.stale)locateFocus();
    else{render();invalidate();}
  }
  function goTarget(target) {
    if(!target||!chart)return;
    const d=details(target);if(!d)return;
    if(target.kind==='mark'&&!markById(target.id))return;
    hover=null;field?.classList.remove('hot');
    if(target.kind==='mark'&&(d.free||(d.peer&&!d.entry))){
      const sys=d.system||inferSystem(d.p);
      if(!(sys&&chart.systems.some(s=>s.name===sys))&&d.peer){focus=target;editor=null;render();return;}
      const cross=mode==='galaxy'||(!system&&!!sys)||(sys&&system!==sys);
      if(cross&&sys&&chart.systems.some(s=>s.name===sys)){
        system=sys;mode='system';const info=systemInfo(system);if(info){view={...info.fit};viewTouched=false;viewSystem=system;}
      }
      focus=target;editor=null;dropMode=false;
      if(cross)startMotion('fade',180);
      render();invalidate();return;
    }
    const n=d.entry||d.n;
    if(!n){focus=target;editor=null;render();return;}
    goNode(target,n,{});
  }
  function setStart() {
    const d=details(focus);
    if(!d?.entry||d.stale){feedbackLocal(w('当前地点没有可用作起点的游戏位置。','This place has no usable starting point.'),true);return;}
    start={...focus};render();
    feedbackLocal(w('已设为起点。再选目标并点击「设立航线」。','Starting point set. Pick a target and set the route.'),false,2600);
  }
  function fitRouteNodes(nodes) {
    const coords=(nodes||[]).map(n=>displayPos(n)).filter(Boolean);if(!coords.length)return false;
    const sys=systemOf(coords[0]);
    if(!sys||sys!==system)return false;
    const xs=coords.map(n=>n.x),ys=coords.map(n=>n.y);
    const l=Math.min(...xs),r=Math.max(...xs),t=Math.min(...ys),b=Math.max(...ys);
    const info=systemInfo(system);if(!info)return false;
    const safe=safeInsets();
    const padX=Math.min(110,Math.max(60,Math.min(cw,ch)*.13)),padTop=Math.min(110,Math.max(70,ch*.14)),padBottom=Math.min(100,Math.max(64,ch*.13));
    const padL=safe.left+padX,padR=safe.right+padX;
    const fit=Math.min(Math.max(90,cw-padL-padR)/Math.max(.000002,r-l),Math.max(90,ch-padTop-padBottom)/Math.max(.000002,b-t));
    view={x:(l+r)/2+(padR-padL)/(2*fit),y:(t+b)/2+(padBottom-padTop)/(2*fit),zoom:clamp(fit/Math.max(1,Math.min(cw,ch)),info.minZoom,info.maxZoom)};
    constrainView();viewTouched=true;return true;
  }
  function setRoute() {
    const d=details(focus);
    if(!d?.entry){feedbackLocal(w('当前地点没有可用于航线的游戏位置。','No game location is available for a route.'),true);return;}
    destination={...focus};
    if(!start){
      const cur=localStatus(),cd=cur?details(cur):null;
      if(cur&&!same(cur,focus)&&(cd?.entry||cd?.n))start=cur;
    }
    const plan=tripCached();
    const systems=new Set((plan.nodes||[]).map(systemOf).filter(Boolean));
    if(plan.legs?.length){
      if(systems.size===1){
        const sys=[...systems][0];
        if(chart.systems.some(s=>s.name===sys)){mode='system';system=sys;fitRouteNodes(plan.nodes);startMotion('fade',220);}
      }else{
        const sys=systemOf(d.entry);
        if(sys&&chart.systems.some(s=>s.name===sys)){mode='system';system=sys;fitSystem(sys,true);viewTouched=false;}
      }
    }else if(d.entry){
      const sys=systemOf(d.entry);
      if(mode==='galaxy'&&sys&&chart.systems.some(s=>s.name===sys)){mode='system';system=sys;fitSystem(sys,true);viewTouched=false;}
    }
    render();invalidate();
    if(plan.hint)feedbackLocal(plan.hint,true,4600);
    else feedbackLocal(w('已设立参考航线（估算，仅供游戏外参考）','Reference route set (estimate only)'),false,3000);
  }

  // ---- search / lists ------------------------------------------------------------------------
  function inTypeFilter(n) {
    if(isRemovedGround(n)||(n.type==='LandingZone'&&!isCity(n)))return false;
    return typeFilter==='all'||typeFilter==='worlds'&&['Star','Planet','Moon'].includes(n.type)||
      typeFilter==='ports'&&/Manmade|LandingZone/.test(n.type)||typeFilter==='gate'&&(chart.gates.has(n.id)||/gateway/i.test(n.name||''));
  }
  function crewSlots() {
    return [...rescues().map(r=>slot('rescue',r.id)),...(room()?.members||[]).map(m=>slot('member',m.id))];
  }
  function markSlots() {return [...prefs.marks.keys(),...peerMarks().map(m=>m.id)].map(id=>slot('mark',id));}
  function searchResults(termRaw) {
    const term=norm(termRaw);
    if(!term||!chart)return [];
    // R10: ground outposts/POIs/nav points are removed from the map and search;
    // only celestial bodies, stations/gates and the four golden major cities remain.
    const entries=chart.entries.filter(n=>!isRemovedGround(n)&&(n.type!=='LandingZone'||isCity(n)));
    const words=String(termRaw).split(/[\s/\\>›→，,]+/).map(norm).filter(Boolean);
    const exact=entries.some(n=>n.terms.includes(term));
    const paths=exact?[]:words.slice(1).map((_,i)=>({parents:words.slice(0,i+1),place:words.slice(i+1).join('')}));
    const ranked=[];
    for(const n of entries){
      if(n.terms.includes(term))ranked.push([0,n]);
      else if(exact)continue;
      else if(n.terms.some(k=>k.startsWith(term)))ranked.push([1,n]);
      else if(n.terms.some(k=>k.includes(term)))ranked.push([2,n]);
      else if(paths.some(({parents,place})=>n.terms.some(k=>k.includes(place))&&
        parents.every(word=>n.chain.some(p=>p!==n&&p.terms.some(k=>k.includes(word))))))ranked.push([3,n]);
      else if(norm(n.chain.map(name).join('')).includes(term))ranked.push([4,n]);
    }
    const personal=[...crewSlots(),...markSlots()].map(details).filter(d=>d&&norm(d.title+' '+d.subtitle).includes(term));
    // Place matches stay ahead of personal records so a mark named after a place never steals
    // Enter-to-locate from the place itself. Personal records remain searchable afterwards.
    return [...ranked.sort((a,b)=>a[0]-b[0]||(CANDIDATE_PRIORITY[a[1].type]??9)-(CANDIDATE_PRIORITY[b[1].type]??9)||a[1].name.localeCompare(b[1].name)).map(v=>details(obj(v[1]))),...personal].filter(Boolean);
  }
  function currentList() {
    if(!chart)return [];
    if(query&&norm(query))return searchResults(query);
    const exceptions=exceptionNodeIds();
    const listable=n=>!!n&&!isRemovedGround(n)&&(n.type==='LandingZone'?isCity(n):(isMapNode(n)||(exceptions.has(n.id)&&point(n))));
    if(mode==='galaxy')return chart.systems.map(n=>details(obj(n))).filter(Boolean);
    return chart.entries.filter(n=>systemOf(n)===system&&inTypeFilter(n)&&listable(n)).map(n=>details(obj(n)))
      .filter(Boolean).sort((a,b)=>(CANDIDATE_PRIORITY[a.n.type]??9)-(CANDIDATE_PRIORITY[b.n.type]??9)||a.title.localeCompare(b.title));
  }
  function listSignature() {
    const marks=[...prefs.marks.values()].map(m=>m.id+':'+m.name+':'+(m.squad?'s':'p')).join('|');
    const peers=peerMarks().map(m=>[m.id,m.title,m.node,m.owner].join(':')).join('|');
    return [chart?.version,mode,system,typeFilter,limit,query,marks,peers,loading,error,
      rescues().map(r=>r.id+r.from+r.responders?.length).join('|'),(room()?.members||[]).map(m=>[m.id,m.online,m.location,m.state,m.ship?.quantum?.state||'',m.ship?.quantum?.dest||'',m.telemetryFresh===false?'stale':'fresh'].join('~')).join('|'),
      (me()?.locationPath||[me()?.location||'']).join('/'),[focus,destination,start].map(t=>t?.kind+':'+t?.id).join('|'),
      (()=>{const t=liveTelemetry();return t?[t.state,t.dest,t.etaSeconds,t.remainingDistanceM,t.progress].join('~'):'';})()].join(',');
  }
  function item(d) {
    const b=document.createElement('button');
    b.type='button';b.className='st-item';b.dataset.map='choose';b.dataset.kind=d.tag.kind;b.dataset.key=d.tag.id;
    if(d.squad||d.peer)b.classList.add('is-squad');
    if(d.mark&&!d.squad&&!d.peer)b.classList.add('is-personal');
    const glyph=d.r?'rescue':d.m?(d.m.ship?'ship':'person'):d.mark?(d.squad?'flag':'flag'):isCity(d.n)?'star':(d.n&&(chart?.gates.has(d.n.id)||/gateway/i.test(d.n.name||'')))?'link':'locate';
    const iconEl=document.createElement('span');iconEl.className='st-item-ico';iconEl.innerHTML=icon(glyph,16);
    if(d.m)iconEl.style.color=d.r?'rgb(var(--alert))':rgbaInt(tone(d.m));
    const main=document.createElement('span');main.className='st-item-main';
    const t=document.createElement('b');t.title=d.title;
    const s=document.createElement('small');s.title=(d.subtitle||d.where||'');
    const titlePair=d.titlePair?clipPair(d.r?{zh:'求援 · '+d.titlePair.zh,en:'SOS · '+d.titlePair.en}:d.titlePair,34):null;
    biSet(t,titlePair,clip((d.r?w('求援 · ','SOS · '):'')+d.title,34));
    biSet(s,d.subtitlePair?clipPair(d.subtitlePair,60):null,clip(d.subtitle||d.where||'',60));
    main.append(t,s);
    const arr=document.createElement('span');arr.className='st-item-arr';arr.innerHTML=icon('arrow',14);
    b.append(iconEl,main,arr);
    b.title=d.title+(d.subtitle?' · '+d.subtitle:'');
    return b;
  }
  function renderRows() {
    if(!$('results'))return;
    const signature=listSignature();
    if(signature===listStamp)return;
    listStamp=signature;
    const term=norm(query);
    const active=!!term;
    // 17.0.6-Alpha1261230_8（T03/APK T15）：无搜索词时左栏不列候选——仅显示
    // “输入地点名称、English 或别名搜索”提示（APK drawLeftPanel 4683）。
    const values=active?currentList():[];
    const total=values.length;
    show($('more'),active&&total>limit);
    if(active&&total>limit)label($('more'),w('加载更多','More results')+'  ('+(total-limit)+')');
    // APK 候选列表头（drawLeftPanel 4675-4678）：「候选地点 N · 轻触定位 · 回车一键定位」。
    show($('cand-head'),active);
    if(active)label($('cand-count'),String(total));
    let empty='';
    if(!active)empty=w('输入地点名称、English 或别名搜索','Type a place name, English or alias to search');
    else if(!total){
      if(loading)empty=w('正在读取资料…','Loading…');
      else if(error)empty=error;
      else empty=w('没有匹配地点 · 可尝试中文名、English 或别名','No matches. Try Chinese, English or an alias.');
    }
    label($('empty'),empty);
    const list=$('list');list.replaceChildren();resultRows.clear();
    const shown=active?values.slice(0,limit):[];
    const frag=document.createDocumentFragment();
    for(const d of shown){const row=item(d);resultRows.set(d.tag.kind+'|'+d.tag.id,row);frag.appendChild(row);}
    list.appendChild(frag);
    // If the previously selected row vanished from the list it is fine: detail is driven by focus.
    if(!shown.length)list.replaceChildren();
  }

  // ---- detail / plan / support ---------------------------------------------------------------
  function addText(parent,tag,value,cls='') {
    const node=document.createElement(tag);if(cls)node.className=cls;node.textContent=value;parent.appendChild(node);return node;
  }
  function tinyButton(labelText,map,extra={}) {
    const b=document.createElement('button');b.type='button';b.dataset.map=map;b.textContent=labelText;
    for(const [k,v] of Object.entries(extra))if(v!==undefined)b.dataset[k]=v;
    b.className='st-mini';return b;
  }
  function renderSupport(d) {
    const support=$('support');support.replaceChildren();
    const r=d?.r;if(!r)return;
    const mine=r.from===me()?.id,responded=r.responders.includes(me()?.id);
    const btn=addText(support,'button',mine?w('撤销求援','Cancel SOS'):responded?w('退出应援','Withdraw'):w('接受求援','Accept SOS'),'fl-wide');
    btn.type='button';btn.dataset.map='respond';btn.dataset.action=mine?'cancel':responded?'withdraw':'accept';
    addText(support,'h3',w('应援者','Responders')+'  /  '+r.responders.length);
    for(const id of r.responders){
      const responder=details(slot('member',id));
      if(responder){
        const b=item(responder);
        const small=b.querySelector('small');
        if(small){
          const ship=responder.m.ship?.name||w('角色','Character');
          biSet(small,responder.subtitlePair?{zh:ship+' · '+responder.subtitlePair.zh,en:ship+' · '+responder.subtitlePair.en}:null,ship+' · '+responder.subtitle);
        }
        support.appendChild(b);
      }
    }
    addText(support,'p',w('接受只代表已响应，未确认出发或抵达。','A response confirms availability only. Departure and arrival are unconfirmed.'),'fl-hint');
  }
  function legRow(leg,plan) {
    const wrap=document.createElement('div');wrap.className='st-leg st-leg-'+leg.kind;
    let role='';
    if(leg.kind==='jump')role=w('跳跃门','Jump');
    else if(leg.kind==='manual')role=leg.role==='final'?w('末段无 QT','No-QT final'):w('起点无 QT','No-QT start');
    else role=w('QT 参考','QT ref');
    const roleEl=addText(wrap,'span',role,'st-leg-role');
    const body=document.createElement('div');body.className='st-leg-body';
    const title=addText(body,'b','');title.className='st-leg-pair';
    const dot=document.createElement('span');dot.className='st-leg-dot';dot.textContent='→';
    const from=document.createElement('span');biSet(from,leg.from?clipPair(namePair(leg.from),24):null,clip(leg.from?name(leg.from):'—',24));
    const to=document.createElement('span');biSet(to,leg.to?clipPair(namePair(leg.to),24):null,clip(leg.to?name(leg.to):'—',24));
    title.append(from,dot,to);
    let detail='';
    if(leg.kind==='jump'){
      const src=clean(leg.edge?.source)?text(leg.edge.source):'';
      detail=w('已核实跳跃连线','Verified jump link')+(src?' · '+clip(src,36):'');
    }else if(leg.kind==='manual'){
      detail=(leg.role==='final'?w('末段无 QT · 手动飞行','No-QT final leg · manual flight'):w('起点无 QT · 先离场','No-QT start · leave manually'))+
        ' · '+(finite(leg.distanceM)?w('直线参考 ','straight-line ')+formatDistance(leg.distanceM):w('距离不可计算','distance not calculable'));
    }else{
      detail=(finite(leg.distanceM)?w('直线估算 ','straight-line ')+formatDistance(leg.distanceM):w('坐标不足 · 不可计算','missing coordinates · not calculable'))+
        ' · '+w('类型推断，仅供估算','inferred, estimate only');
    }
    addText(body,'small',detail);
    wrap.append(roleEl,body);
    if(leg.kind==='manual'&&leg.role==='final')wrap.classList.add('no-qt');
    return wrap;
  }
  function renderPlan(plan) {
    const box=$('plan-route');box.replaceChildren();
    show($('swap'),!!plan.canSwap);
    const oName=plan.o?.entry?pathName(plan.o.entry):plan.o?.title||missing;
    const dName=plan.d?.entry?pathName(plan.d.entry):plan.d?.title||missing;
    const oPair=plan.o?.entry?pathPair(plan.o.entry):(plan.o?.title?{zh:plan.o.title,en:plan.o.title}:missingPair);
    const dPair=plan.d?.entry?pathPair(plan.d.entry):(plan.d?.title?{zh:plan.d.title,en:plan.d.title}:missingPair);
    const head=addText(box,'p','', 'st-plan-ends');
    const from=addText(head,'span','','st-plan-from');
    biSet(from,oPair?{zh:'起点  '+clip(oPair.zh,54),en:'From  '+clip(oPair.en,54)}:null,w('起点  ','From  ')+clip(oName,54));
    const arrow=addText(head,'span','→','st-plan-arrow');
    const to=addText(head,'span','','st-plan-to');
    biSet(to,dPair?{zh:'目标  '+clip(dPair.zh,54),en:'To  '+clip(dPair.en,54)}:null,w('目标  ','To  ')+clip(dName,54));
    if(plan.hint)addText(box,'p',plan.hint,'fl-hint st-plan-warn');
    for(const leg of plan.legs||[])box.appendChild(legRow(leg,plan));
    if(plan.legs?.some(l=>l.kind==='manual'&&l.role==='final'))addText(box,'p',w('末段没有 QT 点，需手动飞行接近；直线距离不是游戏内 QT 距离。','The final leg has no QT point and must be flown manually; straight-line distance is not an in-game QT distance.'),'fl-hint st-plan-warn');
    // Explicit fuel estimate (see fuelStatus): red = insufficient, blue = sufficient/unknown.
    const fs=plan.fuel;
    if(fs&&(plan.legs||[]).length){
      let ft='',fc='fl-hint st-plan-fuel';
      if(!fs.known){
        ft=w('尚无量子燃料遥测：航线按「足够」显示蓝色；按满箱 60 Gm 估算续航，仅供游戏外参考。',
          'No quantum-fuel telemetry: route is shown blue (assumed sufficient); range assumes a 60 Gm full tank. Estimate only.');
      }else if(!fs.enough){
        fc+=' negative st-plan-fuel-low';
        ft=w('燃料不足（估算）：剩余 '+fs.fuelPct+'% ≈ '+formatDistance(fs.rangeM)+'，航线 '+formatDistance(fs.distanceM)+'（按满箱 60 Gm 估算）→ 航线显示为红色。',
          'Fuel low (estimate): '+fs.fuelPct+'% left ≈ '+formatDistance(fs.rangeM)+' vs route '+formatDistance(fs.distanceM)+' (60 Gm full-tank assumption) → route shown in red.');
      }else{
        ft=w('燃料估算：剩余 '+fs.fuelPct+'% ≈ '+formatDistance(fs.rangeM)+' ≥ 航线 '+formatDistance(fs.distanceM)+'（按满箱 60 Gm 估算）→ 足够，航线蓝色。',
          'Fuel estimate: '+fs.fuelPct+'% left ≈ '+formatDistance(fs.rangeM)+' ≥ route '+formatDistance(fs.distanceM)+' (60 Gm full-tank assumption) → sufficient, blue route.');
      }
      addText(box,'p',ft,fc);
    }
    // Telemetry block: only live local telemetry or the squad summary can supply ETA/distance.
    const t=plan.telemetry;
    const tele=document.createElement('div');tele.className='st-telemetry'+(t?.active?' is-live':'');
    const tr=addText(tele,'span',w('遥测','Telemetry'),'st-leg-role');
    const tb=document.createElement('div');tb.className='st-leg-body';
    let headText='',sub='';
    if(!t)headText=w('遥测不可用','Telemetry unavailable'),sub=w('未连接实时遥测；ETA/剩余距离显示为 —，不作离线估算。','No live telemetry. ETA/distance stay —; no offline estimate.');
    else if(t.active){
      headText=w('跃迁中','In quantum')+(t.dest?' · '+w('目标 ','to ')+clip(t.dest,28):'');
      sub=w('实时 ETA ','live ETA ')+(finite(t.etaSeconds)?formatEta(t.etaSeconds):'—')+' · '+w('剩余距离 ','remaining ')+(finite(t.remainingDistanceM)?formatDistance(t.remainingDistanceM):'—')+
        (t.source==='squad'?w(' · 来自小队遥测',' · from squad telemetry'):w(' · 来自本机遥测',' · from local telemetry'));
    }else{
      headText=w('当前未在跃迁','Not in quantum');
      sub=w('实时 ETA/剩余距离仅取本机遥测；无数据时显示 —。','Live ETA/distance come only from telemetry; — when unavailable.');
    }
    const tbHead=addText(tb,'b',headText);
    if(t&&t.active&&t.dest){
      const dp=locationPair([t.dest]);
      if(dp)biSet(tbHead,{zh:'跃迁中 · 目标 '+clip(dp.zh,28),en:'In quantum · to '+clip(dp.en,28)},headText);
    }
    addText(tb,'small',sub);tele.append(tr,tb);box.appendChild(tele);
    label($('plan-hint'),noEstimate);
  }
  function renderDetail() {
    if(confirmErase&&Date.now()>confirmEraseUntil)confirmErase='';
    const d=details(focus);
    const mark=d?.mark;
    const sq=markForNode(d?.entry?.id);
    const m=d?.m,r=d?.r;
    const stamp=[focus?.kind,focus?.id,d?.title,d?.subtitle,d?.where,d?.p?.x,d?.p?.y,d?.stale,d?.kind,m?.id,
      chart?.version,sq?.id,
      d?.r?.responders?.join(','),d?.state,d?.stamp,d?.peer?1:0,d?.owner||'',d?.mark?.at||0,d?.mark?.ts||0,confirmErase].join('|');
    if(stamp===detailStamp)return;
    detailStamp=stamp;
    const info=$('info');info.replaceChildren();
    show($('back'),true);
    label($('back').querySelector('span'),w('返回系内','Back to system'));
    if(!d){addText(info,'p',w('当前记录已失效。','This record is no longer active.'),'negative');return;}
    addText(info,'small',d.kind+(d.peer&&d.owner?'  /  '+text(d.owner):'')+(m?'  /  '+m.id:'')+(d.squad||d.peer?'  /  '+w('金色','GOLD'):''),'fl-eyebrow st-detail-eyebrow');
    const h=addText(info,'h2','');h.title=d.title;
    biSet(h,d.titlePair?clipPair(d.titlePair,60):null,clip(d.title,60));
    // The localized alt-name line is intentionally gone: the title itself rotates
    // between CN and EN, so only one language is on screen at a time.
    const where=addText(info,'p','','st-where');
    biSet(where,d.wherePair||null,d.where);
    if(m){
      addText(info,'p',d.state+'  ·  '+d.stamp+(m.ship?.name?'  /  '+text(m.ship.name):''),d.stale?'negative':'fl-hint');
      if(d.original){
        const p=addText(info,'p','','fl-hint');
        biSet(p,d.originalPair?{zh:'原求援位置  '+clip(d.originalPair.zh,54),en:'Initial location  '+clip(d.originalPair.en,54)}:null,w('原求援位置  ','Initial location  ')+d.original);
      }
      if(m.ship?.quantum?.dest&&!d.stale){
        const p=addText(info,'p','','fl-hint');
        const dest=locationPair([m.ship.quantum.dest]);
        biSet(p,dest?{zh:'遥测目标  '+clip(dest.zh,36),en:'Reported target  '+clip(dest.en,36)}:null,w('遥测目标  ','Reported target  ')+text(m.ship.quantum.dest));
      }
      if(d.n&&d.where!==pathName(d.n)){
        const p=addText(info,'p','','fl-hint');
        biSet(p,d.wherePair||null,pathName(d.n));
      }
    }
    if(d.n&&!m&&!mark){
      const tags=[];
      if(d.qt)tags.push(w('QT 参考点（类型推断）','QT reference (type-inferred)'));
      else tags.push(w('非 QT 点 · 末段手动','Non-QT · manual final leg'));
      if(d.n.xyz)tags.push(w('有空间坐标','spatial coordinates'));
      if(chart.gates.has(d.n.id))tags.push(w('已核实跳跃门','Verified gate'));
      addText(info,'p',tags.join('  ·  '),'fl-hint st-tags');
    }
    if(d.mark&&!d.n&&!d.peer)addText(info,'p',w('自由标记只保存在本机，不能作为游戏地点。','Free markers are local only and are not game locations.'),'fl-hint');
    if(d.peer)addText(info,'p',w('队友标记为金色，由「'+text(d.owner||w('队友','Crew'))+'」共享；仅本人可取消。','Crew marker in gold, shared by "'+text(d.owner||w('Crew','Crew'))+'"; only its owner can remove it.'),'fl-hint');
    else if(d.mark&&d.squad)addText(info,'p',inSquad()
      ?w('小队标记为金色，已共享给当前小队，队友地图可见。','Squad markers are gold and shared with the current squad; crew can see them on the map.')
      :w('小队标记为金色；当前不在小队，仅本机显示。','Squad markers are gold; not in a squad, so local only.'),'fl-hint');
    if(d.peer&&!d.n)addText(info,'p',w('本机地点资料中没有该节点，已按队友提供的位置显示。','This node is not in the local catalog; shown at the position shared by the crew.'),'fl-hint');
    if(!d.p)addText(info,'p',d.entry?noCoord:w('无法确定唯一地点，未绘制位置。','No unambiguous location to plot.'),'fl-hint');
    if(d.stale)addText(info,'p',w('标记对应的地点已不在当前资料中。','The marked location is no longer in the current catalog.'),'negative');
    if(!chart?.fresh())addText(info,'p',outOfDate,'negative');
    // Secondary actions.
    const acts=document.createElement('div');acts.className='st-detail-actions';
    if(d.entry&&!d.stale)acts.appendChild(tinyButton(w('定位/放大','Locate / zoom'),'locate'));
    // T15：标记点功能已移除，不再提供添加/修改/删除/小队标记入口。
    acts.appendChild(tinyButton(w('打开游戏星图','Open in-game map'),'game'));
    info.appendChild(acts);
    renderSupport(d);
  }

  // ---- chrome / actions / right panel --------------------------------------------------------
  function updateButtons() {
    const d=details(focus);
    const sq=markForNode(d?.entry?.id);
    const removeMark=!!(d?.mark&&!d.mark.peer);
    const sqBtn=$('btn-squad');if(sqBtn){show(sqBtn,inSquad());
      sqBtn.disabled=removeMark?false:(!d?.entry||(!!d?.mark&&!d?.peer));
      dataButton(sqBtn,!removeMark&&!!sq);sqBtn.classList.toggle('is-remove',removeMark);
      const sp=sqBtn.querySelector('span');if(sp)label(sp,removeMark?w('移除','Remove'):(sq?w('取消小队标记','Unmark squad'):w('标记于小队','Mark for squad')));}
    const marksBtn=$('btn-marks');if(marksBtn)dataButton(marksBtn,marksOpen);
    const hereBtn=$('btn-here');
    if(hereBtn){
      const pr=playerInfo();
      hereBtn.disabled=!pr;
      // 17.0.6-Alpha1261230_8（T03）：APK drawControl（4777-4811）——位置可用时 LIME 高亮 +
      // 菱形标记，不可用时灰化。
      hereBtn.classList.toggle('is-ready',!!pr);
      hereBtn.title=!pr?w('当前位置未知，暂无可用地点','Current position unavailable'):w('定位到我的当前位置','Locate my current position');
      dataButton(hereBtn,!!(pr&&pr.nodeId&&focus?.kind==='node'&&focus.id===pr.nodeId));
    }
  }
  function updateChrome() {
    if(!$('maphead'))return;
    // 17.0.6-Alpha1261230_8（T03）：tab/相机/面包屑/缩放条已随 APK 对齐移除；这里只保留
    // + / − 缩放键的可用态（APK drawZoomButtons 2562-2572：canIn/canOut）。
    const btns=el.querySelectorAll('#st-zoompad button');
    if(btns.length===2){
      let canIn=false,canOut=false;
      if(chart){
        if(mode==='galaxy'){
          const gi=galaxyInfo();
          // 缩放值是绝对小数（fit/minDim 量级 ~1e-11），一律用相对倍率比较，避免 epsilon 失效。
          if(gi){const r=gview.zoom/gi.fit.zoom;canIn=r<GALAXY_ENTER*1.04-.001;canOut=r>GALAXY_MIN_REL+.001;}
        }else{
          const info=systemInfo(system);
          if(info){const r=view.zoom/info.fit.zoom;canIn=r<MAX_DETAIL_REL-.01;canOut=r>SYSTEM_MIN_REL+.001;}
        }
      }
      btns[0].disabled=!canIn;
      btns[1].disabled=!canOut;
    }
  }
  // APK mapHeader/mapFooter（2108-2122 / 2451-2466 / 2245-2251）逐字对齐的 HUD 行与底部提示。
  function updateScaleText() {
    if(!$('maphead'))return;
    updateChrome(); // 每帧刷新 + / − 可用态（缩放中 render 不会跑）
    const head=$('maphead'),foot=$('mapfoot');
    const titleEl=head.children[0],subEl=head.children[1],rightEl=head.children[2];
    let title='',sub='',right='',hint='';
    if(error){title=error;sub='';right='';}
    else if(!chart){title=loading?w('正在读取星图资料…','Loading catalog…'):w('等待星图资料','Waiting for catalog');}
    else if(mode==='galaxy'){
      const gi=galaxyInfo();
      const rel=gi?gview.zoom/gi.fit.zoom:1;
      const lim=boundaryAt&&performance.now()-boundaryAt<1400;
      if(lim)right=boundaryDir==='in'?w('已达最大缩放 · 轻触星系进入','Max zoom · tap a system to enter'):w('已达最小缩放','Min zoom');
      else if(rel>=1.55)right=w('缩放 '+rel.toFixed(2)+'× · 继续放大进入星系','Zoom '+rel.toFixed(2)+'× · keep zooming in to enter');
      else right=w('缩放 '+rel.toFixed(2)+'×','Zoom '+rel.toFixed(2)+'×');
      title=w('星系总览','Galaxy overview');sub='GALAXY';
      hint=w('按 systemPositions 相对位置示意 · 单指拖动平移 · 双指缩放至 2.05× 自动进入最近星系 · 轻触星系进入',
        'Schematic systemPositions layout · drag to pan · pinch to 2.05× enters the nearest system · tap a system to enter');
    }else{
      const sysNode=chart.systems.find(s=>s.name===system),info=systemInfo(system);
      const rel=info?view.zoom/info.fit.zoom:1;
      const tier=rel<PLANET_LEVEL?w('系内总览','System overview'):rel<STATION_LEVEL?w('行星级','Planet tier'):w('卫星 / 空间站级','Moon / station tier');
      // 相对倍率判定（绝对 zoom 是 ~1e-11 量级的小数，不能用 1e-6 这类绝对 epsilon）。
      const atMax=info&&rel>=MAX_DETAIL_REL-.01;
      const justHit=boundaryAt&&performance.now()-boundaryAt<1400&&boundaryDir==='in';
      title=w('系内 · '+(sysNode?name(sysNode):system||''),'System · '+(sysNode?name(sysNode):system||''));
      sub='SYSTEM';
      right=w('缩放 '+(rel<1?rel.toFixed(2):rel.toFixed(1))+'× · '+tier,'Zoom '+(rel<1?rel.toFixed(2):rel.toFixed(1))+'× · '+tier);
      if(justHit)right=w('已达最大层级 · 卫星 / 空间站级','Max tier · moon / station tier');
      else if(atMax)right+=w(' · 已达上限',' · at limit');
      if(justHit)hint=w('已达最大层级（1900× · 卫星 / 空间站级）· 双指放大无效 · 双指缩小返回上一级','Max tier (1900× · moon / station) · pinch-in locked · pinch out to go back');
      else if(atMax)hint=w('已达最大层级（1900× · 卫星 / 空间站级）· 双指缩小返回上一级 · 轻触地点选中','Max tier (1900× · moon / station) · pinch out to go back · tap to select');
      else if(rel<=1.0)hint=w('拖动平移 · 双指缩小可至 0.35×（仍显示全系）· 继续缩小返回星系总览 · 放大至 5×/16× 查看行星 / 卫星 / 地面站点 · 轻触选中 · 双击定位',
        'Drag to pan · pinch out to 0.35× (whole system stays visible) · pinch further out for the galaxy overview · zoom to 5×/16× for planets / moons / ground sites · tap to select · double-tap to locate');
      else if(rel<PLANET_LEVEL)hint=w('拖动平移 · 双指放大至 5× 行星级（可见所选行星的主城）· 轻触选中 · 双击定位',
        'Drag to pan · pinch in to 5× planet tier (major cities of the selected planet) · tap to select · double-tap to locate');
      else if(rel<STATION_LEVEL)hint=w('行星级 · 继续放大到 16× 查看卫星 / 空间站 / 地面站点 · 轻触选中 · 双击定位',
        'Planet tier · zoom to 16× for moons / stations / ground sites · tap to select · double-tap to locate');
      else hint=w('卫星 / 空间站级 · 卫星与站点按真实方位/距离排列 · 地面站点围绕母体显示 · 轻触选中 · 双击定位',
        'Moon / station tier · moons and stations at true bearings/distances · ground sites ring their parent · tap to select · double-tap to locate');
    }
    if(titleEl.textContent!==title)titleEl.textContent=title;
    if(subEl.textContent!==sub)subEl.textContent=sub;
    if(rightEl.textContent!==right)rightEl.textContent=right;
    if(foot.textContent!==hint)foot.textContent=hint;
  }
  function crewCard(d) {
    const wrap=document.createElement('div');wrap.className='st-crew'+(d.r?' st-crew-rescue':'');
    const b=document.createElement('button');b.type='button';b.className='st-crew-main';b.dataset.map='jump-peer';b.dataset.kind=d.tag.kind;b.dataset.key=d.tag.id;
    const dot=document.createElement('span');dot.className='st-crew-dot';dot.style.setProperty('--tone',d.r?'rgb(var(--alert))':rgbaInt(tone(d.m)));
    const txt=document.createElement('span');txt.className='st-crew-text';
    const title=document.createElement('b');title.textContent=clip((d.r?w('求援 · ','SOS · '):'')+d.title,28);
    const sub=document.createElement('small');
    biSet(sub,d.wherePair?{zh:clip(d.wherePair.zh+' · '+d.state,58),en:clip(d.wherePair.en+' · '+d.state,58)}:null,clip(d.where+' · '+d.state,58));
    txt.append(title,sub);
    const q=d.quantum;
    if(q&&(q.etaSeconds||q.dest)){
      const ql=document.createElement('small');ql.className='st-crew-q';
      const dp=q.dest?locationPair([q.dest]):null;
      const tail=(q.etaSeconds?' · ETA '+formatEta(q.etaSeconds):'')+(d.stale?' · '+w('可能过期','stale'):'');
      biSet(ql,dp?{zh:clip('目标 '+clip(dp.zh,28)+tail,58),en:clip('to '+clip(dp.en,28)+tail,58)}:null,clip((q.dest?w('目标 ','to ')+q.dest:'')+tail,58));
      txt.appendChild(ql);
    }
    const arr=document.createElement('span');arr.className='st-crew-arr';arr.innerHTML=icon('arrow',14);
    b.append(dot,txt,arr);wrap.appendChild(b);
    if(d.r){
      const mine=d.r.from===me()?.id,responded=d.r.responders.includes(me()?.id);
      const act=document.createElement('button');act.type='button';act.className='st-crew-act';act.dataset.map='rescue';act.dataset.verb=mine?'cancel':responded?'withdraw':'accept';act.dataset.key=d.r.id;
      act.textContent=mine?w('撤销','Cancel'):responded?w('退出','Withdraw'):w('接受','Accept');wrap.appendChild(act);
    }
    return wrap;
  }
  function updateRight() {
    marksOpen=false; // T15：移除标记点面板；右侧仅在有小队时显示成员列表
    const right=$('right');if(!right)return;
    // 17.0.6-Alpha1261230_8（T03）：APK drawRightPanel/layout（4814-4822 / 855）——右侧悬浮窗
    // 仅在小队激活时常驻（无关闭/重开按钮）。
    const visible=inSquad();
    show(right,visible);
    right.style.display=visible?'':'none';
    el.classList.toggle('has-right',visible);
    el.classList.toggle('st-has-right',visible);
    try{
      const host=el.closest('#fleet')||el;
      const rect=right.getBoundingClientRect();
      host.style.setProperty('--st-panel-offset',(visible&&rect.width?Math.ceil(innerWidth-rect.left):0)+'px');
      updateSafeVars();
    }catch{}
    if(!visible){rightStamp='';return;}
    const allMarks=[...prefs.marks.values()];
    const peers=peerMarks();
    const pages=Math.max(1,Math.min(MAX_PAGES,Math.ceil(allMarks.length/PAGE_SIZE)));
    if(marksOpen)markPage=clamp(markPage,0,pages-1);
    const marksSig=allMarks.slice(0,MAX_MARKS).map(m=>[m.id,m.name,m.squad?1:0,m.node||'',m.x,m.y,m.system||''].join('~')).join('|');
    const peersSig=peers.map(m=>[m.id,m.title,m.node,m.owner,m.system,m.x,m.y,m.at].join('~')).join('|');
    const rs=rescues(),rf=new Set(rs.map(r=>r.from));
    const crew=[...rs.map(r=>slot('rescue',r.id)),...(room()?.members||[]).filter(m=>!rf.has(m.id)).map(m=>slot('member',m.id))].map(details).filter(Boolean);
    const crewSig=crew.map(d=>[d.tag.kind,d.tag.id,d.title,d.subtitle,d.where,d.state,d.stale?1:0,d.quantum?.state||'',d.quantum?.dest||'',d.quantum?.etaSeconds??'',d.quantum?.remainingDistanceM??'',d.r?.responders?.join(',')].join('~')).join('|');
    const sig=[marksOpen,markPage,marksSig,peersSig,crewSig,inSquad()?1:0,languageSafe(),prefs.marks.size].join('#');
    if(sig===rightStamp)return;
    rightStamp=sig;
    const body=$('right-body'),foot=$('right-foot');
    body.replaceChildren();foot.replaceChildren();
    if(marksOpen){
      label($('right-eyebrow'),'MARKERS');label($('right-title'),w('标记点','Markers')+'  '+Math.min(allMarks.length,MAX_MARKS)+' / '+MAX_MARKS);
      show($('right-close'),true);
      const shown=allMarks.slice(0,MAX_MARKS);
      if(!shown.length&&!peers.length){
        addText(body,'p',w('还没有标记点。可在选中地点后点「添加个人标记」，或点上方旗标在地图上选点。','No markers yet. Add one from a selected place, or use the flag button to pick a point on the map.'),'fl-hint st-right-empty');
      }else{
        if(!shown.length)addText(body,'p',w('本机还没有标记点。','No local markers yet.'),'fl-hint st-right-empty');
        const page=shown.slice(markPage*PAGE_SIZE,markPage*PAGE_SIZE+PAGE_SIZE);
        for(const mk of page){
          const d=details(slot('mark',mk.id));if(!d)continue;
          const b=document.createElement('button');b.type='button';b.className='st-mark'+(d.squad?' is-squad':' is-personal');b.dataset.map='jump-mark';b.dataset.key=mk.id;
          const ic=document.createElement('span');ic.innerHTML=icon(d.squad?'flag':'flag',15);
          const tx=document.createElement('span');tx.className='st-mark-text';
          const nm=document.createElement('b');nm.textContent=clip(d.title,26);nm.title=d.title;
          const sb=document.createElement('small');
          const pre=d.squad?{zh:'小队标记 · 金色 · ',en:'Squad · gold · '}:{zh:'',en:''};
          biSet(sb,d.wherePair?{zh:pre.zh+clip(d.wherePair.zh,40),en:pre.en+clip(d.wherePair.en,40)}:null,(d.squad?w('小队标记 · 金色','Squad · gold')+' · ':'')+(d.free?w('自由选点','Free marker'):clip(d.where,40)));
          tx.append(nm,sb);
          const ar=document.createElement('span');ar.className='st-mark-arr';ar.innerHTML=icon('arrow',13);
          b.append(ic,tx,ar);body.appendChild(b);
        }
      }
      if(peers.length){
        addText(body,'h3',w('队友标记','Crew markers')+' · '+peers.length,'st-mark-head');
        for(const peer of peers){
          const d=details(slot('mark',peer.id));if(!d)continue;
          const b=document.createElement('button');b.type='button';b.className='st-mark is-squad is-peer';b.dataset.map='jump-mark';b.dataset.key=peer.id;
          const ic=document.createElement('span');ic.innerHTML=icon('flag',15);
          const tx=document.createElement('span');tx.className='st-mark-text';
          const nm=document.createElement('b');nm.textContent=clip(d.title,26);nm.title=d.title;
          const sb=document.createElement('small');
          const place=d.n?clip(d.where,32):(d.p?w('按队友坐标','crew position'):w('本机资料无此节点','not in local catalog'));
          const owner=clip(d.owner||w('队友','Crew'),16);
          const placePair=d.n?{zh:clip(d.wherePair?.zh||d.where,32),en:clip(d.wherePair?.en||d.where,32)}:d.p?{zh:'按队友坐标',en:'crew position'}:{zh:'本机资料无此节点',en:'not in local catalog'};
          biSet(sb,{zh:'队友标记 · '+owner+' · '+placePair.zh,en:'Crew · '+owner+' · '+placePair.en},w('队友标记 · ','Crew · ')+owner+' · '+place);
          tx.append(nm,sb);
          const ar=document.createElement('span');ar.className='st-mark-arr';ar.innerHTML=icon('arrow',13);
          b.append(ic,tx,ar);body.appendChild(b);
        }
        addText(body,'p',w('金色为队友共享标记，仅本人可取消；与本机同一地点的标记不重复显示。','Gold pins are shared by crew and only their owner can remove them. A local marker at the same place takes precedence.'),'fl-hint st-right-empty');
      }
      // Pager + add controls
      const pager=document.createElement('div');pager.className='st-pager';
      const prev=document.createElement('button');prev.type='button';prev.dataset.map='mark-page';prev.dataset.dir='prev';prev.disabled=markPage<=0;prev.innerHTML=icon('arrow',14);prev.setAttribute('aria-label',w('上一页','Previous page'));prev.style.rotate='180deg';
      const next=document.createElement('button');next.type='button';next.dataset.map='mark-page';next.dataset.dir='next';next.disabled=markPage>=pages-1;next.innerHTML=icon('arrow',14);next.setAttribute('aria-label',w('下一页','Next page'));
      const info=document.createElement('span');info.textContent=(markPage+1)+' / '+pages+'  ·  '+w('每页 10','10 per page');
      pager.append(prev,info,next);
      foot.appendChild(pager);
      const add=document.createElement('button');add.type='button';add.className='st-foot-btn';add.dataset.map='add-mark';add.innerHTML=icon('flag',14)+'<span>'+w('在选中地点添加','Add at selection')+'</span>';
      add.disabled=!details(focus)?.n;
      foot.appendChild(add);
      const pick=document.createElement('button');pick.type='button';pick.className='st-foot-btn';pick.dataset.map='drop';pick.innerHTML=icon('locate',14)+'<span>'+w('地图选点','Pick on map')+'</span>';
      pick.disabled=mode!=='system';
      foot.appendChild(pick);
    }else{
      label($('right-eyebrow'),'CREW');label($('right-title'),w('小队成员','Crew')+'  '+(room()?.members?.length||0)+' / 8');
      if(!crew.length)addText(body,'p',w('尚无队友。','No crew yet.'),'fl-hint');
      for(const d of crew)body.appendChild(crewCard(d));
      addText(body,'p',w('位置来自队友上报的地点节点，不绘制精确坐标；点击可定位。','Positions come from reported location nodes, not precise coordinates. Click to locate.'),'fl-hint st-right-empty');
    }
  }
  function languageSafe(){try{return args.language();}catch{return 'zh';}}

  // ---- render --------------------------------------------------------------------------------
  function render() {
    if(!enabled||!alive||!$('query'))return;
    show($('error'),!!error);
    if($('error-text'))label($('error-text'),error);
    show($('editor'),!!editor);
    show($('results'),!editor);
    // 17.0.6-Alpha1261230_8（T03）：APK 左栏没有选中地点卡片（T15 移除）——选中态只在星图
    // 上显示金色环/标签；定位走双击 / 回车 / 搜索候选点击。
    show($('detail'),false);
    show($('actions'),!editor);
    if(editor){
      const ma=$('mark-at'),pn=editor.node?chart?.nodes.get(editor.node):null;
      biSet(ma,pn?pathPair(pn):null,pn?pathName(pn):w('自由标记只保存在星盒，不能转为游戏位置。','Free markers stay in StarBox and cannot become game locations.'));
    }else renderRows();
    updateButtons();updateChrome();updateRight();syncMapLayout();
    // Query clear affordance.
    show($('clear-q'),!!query);
    if($('query')&&$('query').value!==query&&document.activeElement!==$('query'))$('query').value=query;
    invalidate();
  }

  // ---- chart cameras -------------------------------------------------------------------------
  // The map camera uses the whole area below the top bar. Glass panels overlay the
  // canvas, so they no longer inset fit, pan limits or label placement.
  function safeInsets(){return {left:0,right:0,top:0,bottom:0};}
  // Panel insets are still measured so HUD controls can stay in the uncovered middle.
  function panelInsets(){
    if(!field)return {left:0,right:0,top:0,bottom:0};
    const map=field.getBoundingClientRect();
    if(!map.width||!map.height)return {left:0,right:0,top:0,bottom:0};
    let left=0,right=0;
    const overlap=r=>Math.min(map.bottom,r.bottom)-Math.max(map.top,r.top)>0&&r.left<map.right&&r.right>map.left;
    const side=el.querySelector('.st-side');
    if(side&&!side.hidden){const r=side.getBoundingClientRect();if(r.width&&overlap(r))left=Math.max(left,Math.min(map.width,r.right-map.left));}
    const rp=$('right');
    if(rp&&!rp.hidden){const r=rp.getBoundingClientRect();if(r.width&&overlap(r))right=Math.max(right,Math.min(map.width,map.right-r.left));}
    const maxTotal=Math.max(120,map.width*.78);
    if(left+right>maxTotal){const k=maxTotal/Math.max(1,left+right);left*=k;right*=k;}
    left=Math.min(left,map.width*.4);right=Math.min(right,map.width*.4);
    return {left:Math.round(left),right:Math.round(right),top:0,bottom:0};
  }
  function updateSafeVars(){
    const s=panelInsets();
    el.style.setProperty('--st-safe-left',s.left+'px');
    el.style.setProperty('--st-safe-right',s.right+'px');
    // 17.0.6-Alpha1261230_8（T03/B 阶段）：+ / − 缩放键避让右侧悬浮窗（APK drawZoomButtons
    // 的 hudR = rightL-G，键右缘 = hudR-82 → 距右栏左缘 94 设计单位）。
    el.style.setProperty('--st-zoom-right',(s.right+94*DK())+'px');
  }
  function safeCenter(){return {x:cw*.5,y:ch*.5};}
  function syncMapLayout(){
    if(!alive||!enabled||!field)return;
    const s=safeInsets(),p=panelInsets();const key=[cw,ch,s.left,s.right,p.left,p.right].join(',');
    if(key===safeKey)return;
    safeKey=key;updateSafeVars();
    systemFitCache.clear();galaxyCache=null;
    if(!chart||!cw||!ch){invalidate();return;}
    if(mode==='system'&&system){
      const info=systemInfo(system);
      if(info){if(viewSystem!==system||!viewTouched){view={...info.fit};viewTouched=false;viewSystem=system;}else constrainView();}
    }else if(mode==='galaxy'){
      const info=galaxyInfo();
      if(info){if(!gviewTouched)gview={...info.fit};else constrainGalaxy();}
    }
    invalidate();
  }
  function systemInfo(sys) {
    if(!chart||!sys||!cw||!ch)return null;
    const safe=safeInsets();
    const cached=systemFitCache.get(sys);
    if(cached&&cached.cw===cw&&cached.ch===ch&&cached.safeL===safe.left&&cached.safeR===safe.right)return cached;
    const nodes=chart.entries.filter(n=>systemOf(n)===sys&&isMapNode(n));
    if(!nodes.length){
      const info={sys,cw,ch,safeL:safe.left,safeR:safe.right,minX:-5e10,maxX:5e10,minY:-5e10,maxY:5e10,
        chartMinX:0,chartMaxX:1,chartMinY:0,chartMaxY:1,fit:{x:.5,y:.5,zoom:1},minZoom:.5,maxZoom:90};
      systemFitCache.set(sys,info);return info;
    }
    // APK parity (ensureSystemFit 905-945): bounds come from the REAL world-metre projection.
    let l=Infinity,r=-Infinity,t=Infinity,b=-Infinity;
    let cl=Infinity,cr=-Infinity,ct=Infinity,cb=-Infinity;
    for(const n of nodes){
      const p=displayPos(n);
      if(p&&okPos(p)){l=Math.min(l,p.x);r=Math.max(r,p.x);t=Math.min(t,p.y);b=Math.max(b,p.y);}
      if(point(n)){cl=Math.min(cl,n.x);cr=Math.max(cr,n.x);ct=Math.min(ct,n.y);cb=Math.max(cb,n.y);}
    }
    if(!finite(l)||!finite(t)){l=-5e10;r=5e10;t=-5e10;b=5e10;}
    // APK: tiny spans are inflated to ±5e7 m around the centre so fit never divides by ~0.
    if(r-l<1e8){const c=(l+r)*.5;l=c-5e7;r=c+5e7;}
    if(b-t<1e8){const c=(t+b)*.5;t=c-5e7;b=c+5e7;}
    if(!finite(cl)||cr-cl<1e-9){cl=0;cr=1;ct=0;cb=1;}
    // APK padding: padX=max(58, mapW*.075) on both sides, padTop=60, padBottom=54; the fit
    // scale covers every drawn node and ×1.16 adds breathing room at 1×.
    const padX=Math.max(58,cw*.075),padTop=60,padBottom=54;
    const padL=safe.left+padX,padR=safe.right+padX;
    const availW=Math.max(40,cw-padL-padR),availH=Math.max(40,ch-padTop-padBottom);
    const fit=Math.min(availW/Math.max(1e-8,r-l),availH/Math.max(1e-8,b-t))*1.16;
    const minDim=Math.max(1,Math.min(cw,ch));
    const zoom=fit/minDim;
    const info={sys,cw,ch,safeL:safe.left,safeR:safe.right,minX:l,maxX:r,minY:t,maxY:b,
      chartMinX:cl,chartMaxX:cr,chartMinY:ct,chartMaxY:cb,
      fit:{x:(l+r)/2+(padR-padL)/(2*fit),y:(t+b)/2+(padBottom-padTop)/(2*fit),zoom},minZoom:zoom*SYSTEM_MIN_REL,maxZoom:zoom*MAX_DETAIL_REL};
    systemFitCache.set(sys,info);return info;
  }
  // World metres → chart fraction (APK worldFromChart inverse); only used by the free-marker
  // drop path, which still stores verified chart coordinates.
  function chartFromWorld(wx,wy) {
    const info=systemInfo(system);
    if(!info||info.chartMaxX-info.chartMinX<1e-9||info.maxX-info.minX<1e-6)return {x:.5,y:.5};
    return {x:info.chartMinX+(wx-info.minX)/(info.maxX-info.minX)*(info.chartMaxX-info.chartMinX),
      y:info.chartMinY+(wy-info.minY)/(info.maxY-info.minY)*(info.chartMaxY-info.chartMinY)};
  }
  function fitSystem(sys,silent=false) {
    if(!chart||!cw)return;
    const info=systemInfo(sys);if(!info)return;
    system=sys;viewSystem=sys;view={...info.fit};viewTouched=false;
    if(!silent)startMotion('fade',220);
    invalidate();
  }
  function constrainView() {
    const info=systemInfo(system);if(!info)return;
    view.zoom=clamp(view.zoom,info.minZoom,info.maxZoom);
    // APK clampCx/clampCy: pan margin = 35% of the system span + 1e7 m.
    const mx=(info.maxX-info.minX)*.35+1e7,my=(info.maxY-info.minY)*.35+1e7;
    view.x=clamp(view.x,info.minX-mx,info.maxX+mx);
    view.y=clamp(view.y,info.minY-my,info.maxY+my);
  }
  function center2D(p,minRel=PLANET_LEVEL) {
    if(!okPos(p))return;
    const info=systemInfo(system);
    view.x=p.x;view.y=p.y;
    if(info){view.zoom=Math.max(view.zoom,info.fit.zoom*minRel);view.zoom=Math.min(view.zoom,info.maxZoom);}
    viewTouched=true;constrainView();
  }
  function galaxyZoomAt(k,x,y) {
    const info=galaxyInfo();if(!info)return;
    const target=gview.zoom*k;
    // Zooming in far enough enters the system under the pointer (or the nearest one).
    if(k>1&&target>=info.enterZoom){
      const sys=galaxyNearestSystem(x,y)||chart.systems[0]?.name;
      if(sys){enterSystem(sys);return;}
    }
    const limitedOut=k<1&&target<=info.minZoom;
    const limitedIn=k>1&&target>=info.maxZoom;
    const before=galaxyWorldAt(x,y);
    gview.zoom=clamp(target,info.minZoom,info.maxZoom);
    const after=galaxyWorldAt(x,y);
    gview.x+=before.x-after.x;gview.y+=before.y-after.y;
    gviewTouched=true;constrainGalaxy();
    if(limitedOut)bumpBoundary('out',x,y);else if(limitedIn)bumpBoundary('in',x,y);
    invalidate();
  }
  function zoomAt(k,x,y,fromCursor=false) {
    recenterId='';
    if(mode==='galaxy'){galaxyZoomAt(k,x,y);return;}
    const info=systemInfo(system);if(!info)return;
    const target=view.zoom*k;
    // Layer-by-layer exit: release a focused place, then return to the galaxy overview.
    // R9: allow zooming out to 0.35× fit while still showing the whole system. Only a
    // further wheel/pinch below that layer enters the galaxy overview.
    // 17.0.6-Alpha1261230_8：绝对 zoom 是 ~1e-11 量级小数，跨层判定一律用相对倍率。
    if(k<1&&target/info.fit.zoom<SYSTEM_MIN_REL-1e-6){toGalaxy();return;}
    if(k<1&&focus&&target<info.fit.zoom*FOCUS_RETURN_REL){focus=null;detailStamp='';if(mode==='focus')mode='system';render();}
    const atMax=k>1&&target>=info.maxZoom,atMin=k<1&&target<=info.minZoom;
    // R8: every zoom keeps the world point under the supplied cursor/anchor fixed.
    // (Wheel passes the pointer; buttons/keys pass the safe centre; pinch passes its midpoint.)
    const before=world(x,y);
    view.zoom=clamp(target,info.minZoom,info.maxZoom);
    const after=world(x,y);
    view.x+=before.x-after.x;view.y+=before.y-after.y;
    viewTouched=true;constrainView();
    // Button/keyboard zoom keeps the selected celestial/station-centred view stable while the
    // real-direction layout relaxes at higher zoom. Pointer wheel/right-drag (fromCursor=true)
    // ALWAYS stays anchored to the cursor, so it never auto-recentres.
    if(!fromCursor&&focus?.kind==='node'){
      const fn=chart?.nodes.get(focus.id);
      if(fn){
        let target=fn;
        if(['Manmade','Manmade_VisibleOnInteraction','LandingZone','Outpost','PointOfInterest','NavPoint','LagrangePoint'].includes(fn.type)){
          const a=anchorFor(fn);if(a&&a.type!=='Star')target=a;
        }
        recenterId=target.id;
      }
    }
    if(atMax)bumpBoundary('in',x,y);else if(atMin)bumpBoundary('out',x,y);
    invalidate();
  }
  function pointer(e){const rect=field.getBoundingClientRect();return {x:e.clientX-rect.left,y:e.clientY-rect.top};}
  function pinchInfo() {
    const pts=[...pointerMap.values()];
    return {gap:Math.max(1,Math.hypot(pts[0].x-pts[1].x,pts[0].y-pts[1].y)),x:(pts[0].x+pts[1].x)/2,y:(pts[0].y+pts[1].y)/2};
  }

  // ---- canvas helpers ------------------------------------------------------------------------
  function line(ctx,x1,y1,x2,y2,col,w=1){ctx.beginPath();ctx.moveTo(x1,y1);ctx.lineTo(x2,y2);ctx.strokeStyle=col;ctx.lineWidth=w;ctx.stroke();}
  function glowAt(ctx,x,y,r,hue,alpha=.5) {
    if(r<=0)return;
    const g=ctx.createRadialGradient(x,y,0,x,y,r);
    g.addColorStop(0,hexA(hue,alpha));g.addColorStop(.4,hexA(hue,alpha*.16));g.addColorStop(1,hexA(hue,0));
    ctx.fillStyle=g;ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fill();
  }
  // 17.0.6-Alpha1261230_8 APK 对齐：恒星外观 = drawStarLook（StarMap.java 2813-2827）——静态部分
  // （光晕 + 米粒光球 + 黑子 + 弧光 + 明暗）进精灵缓存，仅 10 条旋转耀斑实时绘制。程序与
  // 参数逐项照抄 drawStarStatic（2829-2870）：光照固定左上 (-.22r,-.26r)，不做方向分桶。
  function drawStarLook(ctx,x,y,r,node,nowMs) {
    if(r<=.5)return;
    const c1=bodyColor(node),c2=bodyColor2(node),id=String(node?.id||node?.name||'star');
    if(!drawBodySprite(ctx,x,y,r,id,true,node,c1,c2))drawStarStatic(ctx,x,y,r,id,c1,c2);
    // 旋转耀斑保持实时（每帧动画，绝不烘进精灵）——APK drawStarLook 2818-2826。
    const rot=((nowMs||0)/12000)%(Math.PI*2);
    ctx.save();ctx.lineCap='round';
    for(let k=0;k<10;k++){
      const a=rot+k*Math.PI*2/10,cs=Math.cos(a),sn=Math.sin(a);
      const len=r*(1.28+.32*hs(id,40+k));
      const alpha=46+58*hs(id,60+k);
      line(ctx,x+cs*r*1.04,y+sn*r*1.04,x+cs*len,y+sn*len,hexA(c1,alpha/255),Math.max(1.2,r*.028));
    }
    ctx.restore();
  }
  function drawStarStatic(ctx,x,y,r,id,c1,c2) {
    const halo=ctx.createRadialGradient(x,y,0,x,y,r*3);
    halo.addColorStop(0,hexA(c1,138/255));halo.addColorStop(.42,hexA(c2,58/255));halo.addColorStop(1,hexA(c1,0));
    ctx.beginPath();ctx.arc(x,y,r*3,0,Math.PI*2);ctx.fillStyle=halo;ctx.fill();
    ctx.save();ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.clip();
    const base=ctx.createRadialGradient(x-r*.22,y-r*.26,0,x-r*.22,y-r*.26,r*1.6);
    base.addColorStop(0,lightenHex(c2,.45));base.addColorStop(.34,lightenHex(c1,.12));
    base.addColorStop(.74,c1);base.addColorStop(1,mixHex6(c2,'#000000',.32));
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=base;ctx.fill();
    const n=Math.round(clamp(20+r*.55,20,90));
    for(let k=0;k<n;k++){
      const a=hs(id,100+k)*Math.PI*2,rr=Math.sqrt(hs(id,300+k))*r*.84;
      const gx=x+Math.cos(a)*rr,gy=y+Math.sin(a)*rr,gr=r*(.022+.05*hs(id,500+k));
      const gc=k%3===0?hexA(lightenHex(c2,.35),72/255):k%3===1?hexA(lightenHex(c1,.42),62/255):hexA(c2,72/255);
      ctx.beginPath();ctx.arc(gx,gy,gr,0,Math.PI*2);ctx.fillStyle=gc;ctx.fill();
    }
    for(let k=0;k<3;k++){
      const a=hs(id,700+k)*Math.PI*2,rr=Math.sqrt(hs(id,720+k))*r*.52;
      ctx.beginPath();ctx.arc(x+Math.cos(a)*rr,y+Math.sin(a)*rr,r*(.05+.04*hs(id,740+k)),0,Math.PI*2);
      ctx.fillStyle=hexA(mixHex6(c2,'#000000',.45),108/255);ctx.fill();
    }
    ctx.beginPath();ctx.arc(x,y,r*.66,-155*Math.PI/180,(-155+95)*Math.PI/180);
    ctx.strokeStyle=hexA(lightenHex(c2,.55),92/255);ctx.lineWidth=Math.max(1.2,r*.035);ctx.stroke();
    ctx.beginPath();ctx.arc(x,y,r*.82,20*Math.PI/180,(20+70)*Math.PI/180);
    ctx.strokeStyle=hexA(lightenHex(c1,.5),72/255);ctx.lineWidth=Math.max(1,r*.025);ctx.stroke();
    const shade=ctx.createRadialGradient(x-r*.30,y-r*.32,0,x-r*.30,y-r*.32,r*1.85);
    shade.addColorStop(0,'rgba(255,255,255,0)');shade.addColorStop(.45,'rgba(255,255,255,0)');
    shade.addColorStop(.82,'rgba(0,0,0,.333)');shade.addColorStop(1,'rgba(0,0,0,.667)');
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=shade;ctx.fill();
    ctx.restore();
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);
    ctx.strokeStyle=hexA(lightenHex(c1,.35),205/255);ctx.lineWidth=Math.max(1.1,r*.016);ctx.stroke();
  }
  function bodyPath(ctx,x,y,r,node) {
    const pat=bodyPattern(node);
    if(pat==='asteroid'&&r>=4){
      const rnd=bodyRng(hashStr(node.name||'asteroid')+31),n=18,rot=rnd()*Math.PI*2;
      ctx.beginPath();
      for(let i=0;i<n;i++){
        const a=rot+i/n*Math.PI*2,rr=r*(.84+rnd()*.28);
        const px=x+Math.cos(a)*rr,py=y+Math.sin(a)*rr;
        if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);
      }
      ctx.closePath();
    }else{ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);}
  }
  // 17.0.6-Alpha1261230_8 APK 对齐（B-2）：星体精灵缓存照抄 StarMap.bodySprite（2765-2810）——
  // key = (地点 id, 半径桶 0.115, S/W)，光照固定左上（drawWorldStatic -.34r/-.38r），无光照方向
  // 分桶，平移/换父节点不再重建；桶内复用仅做 ≤~6% 的矩阵缩放。行星纹理逐项照抄
  // drawWorldStatic + gas/ice/lava/urban/terran/rocky 各 pattern（2892-3144）。
  const bodySprites=new Map();
  const BODY_SPRITE_MAX=42;
  let spriteAtlasVer='';
  function drawBodySprite(ctx,x,y,r,id,star,node,c1,c2) {
    if(r<3)return false; // APK：过小的星体保持矢量直绘
    const b=Math.round(Math.log(r/2)/0.115);
    const key=id+'|'+b+(star?'|S':'|W');
    let sp=bodySprites.get(key);
    if(!sp){
      const m=star?3.05:1.32;
      const half=Math.ceil(r*m)+1,dim=half*2;
      if(dim<8||dim>1024)return false; // 过大星体保持矢量直绘（APK renderBodySprite 同口径）
      const cv=document.createElement('canvas');cv.width=dim;cv.height=dim;
      const c=cv.getContext('2d');
      const cxy=dim*.5;
      if(star)drawStarStatic(c,cxy,cxy,r,id,c1,c2);
      else drawWorldStatic(c,cxy,cxy,r,node,id,c1,c2);
      sp={cv,r,half};
      if(bodySprites.size>=BODY_SPRITE_MAX){const first=bodySprites.keys().next().value;bodySprites.delete(first);}
      bodySprites.set(key,sp);
    }
    const k=r/sp.r,h=sp.half*k*2;
    ctx.drawImage(sp.cv,x-sp.half*k,y-sp.half*k,h,h);
    return true;
  }
  function drawBody(ctx,x,y,r,node) {
    if(r<=.5)return;
    const c1=bodyColor(node),c2=bodyColor2(node),id=String(node?.id||node?.name||'body');
    if(!drawBodySprite(ctx,x,y,r,id,false,node,c1,c2))
      drawWorldStatic(ctx,x,y,r,node,id,c1,c2);
  }
  function drawWorldStatic(ctx,x,y,r,node,id,c1,c2) {
    let pat=bodyPattern(node);if(!pat)pat='rocky';
    const asteroid=pat==='asteroid';
    if(!asteroid&&(pat==='gas'||pat==='ice')){
      // APK：仅气态/冰星球有贴边柔光晕（2897-2901）。
      const halo=ctx.createRadialGradient(x,y,r*.72,x,y,r*1.24);
      halo.addColorStop(0,hexA(c2,48/255));halo.addColorStop(.14,hexA(c1,22/255));halo.addColorStop(1,hexA(c1,0));
      ctx.beginPath();ctx.arc(x,y,r*1.24,0,Math.PI*2);ctx.fillStyle=halo;ctx.fill();
    }
    ctx.save();
    if(asteroid)asteroidPath(ctx,x,y,r,id);else{ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);}
    ctx.clip();
    const terran=pat==='terran';
    const light=lightenHex(c1,.38);
    const mid=terran?mixHex6(c1,'#000000',.30):c2;
    const dark=mixHex6(mid,'#000000',.52);
    const base=ctx.createRadialGradient(x-r*.34,y-r*.38,0,x-r*.34,y-r*.38,r*1.72);
    base.addColorStop(0,light);base.addColorStop(.36,c1);base.addColorStop(.74,mid);base.addColorStop(1,dark);
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=base;ctx.fill();
    if(r>=7){
      if(pat==='gas')gasPattern(ctx,x,y,r,id,c1,c2);
      else if(pat==='ice')icePattern(ctx,x,y,r,id,c1,c2);
      else if(pat==='lava')lavaPattern(ctx,x,y,r,id,c1,c2);
      else if(pat==='urban')urbanPattern(ctx,x,y,r,id,c1,c2);
      else if(pat==='terran')terranPattern(ctx,x,y,r,id,c1,c2);
      else if(pat==='asteroid')rockyPattern(ctx,x,y,r,id,c1,c2,true);
      else rockyPattern(ctx,x,y,r,id,c1,c2,false);
    }
    const shade=ctx.createRadialGradient(x-r*.34,y-r*.36,0,x-r*.34,y-r*.36,r*1.9);
    shade.addColorStop(0,'rgba(255,255,255,0)');shade.addColorStop(.42,'rgba(255,255,255,0)');
    shade.addColorStop(.82,'rgba(0,0,0,.333)');shade.addColorStop(1,'rgba(0,0,0,.733)');
    ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);ctx.fillStyle=shade;ctx.fill();
    ctx.restore();
    if(asteroid){
      asteroidPath(ctx,x,y,r,id);
      ctx.strokeStyle=hexA(lightenHex(c1,.25),190/255);ctx.lineWidth=Math.max(1,r*.014);ctx.stroke();
    }else{
      ctx.beginPath();ctx.arc(x,y,r,0,Math.PI*2);
      ctx.strokeStyle=hexA(lightenHex(c1,.28),185/255);ctx.lineWidth=Math.max(1,r*.012);ctx.stroke();
      if(r>=7){ctx.beginPath();ctx.arc(x,y,r+1.2,0,Math.PI*2);ctx.strokeStyle=hexA(c2,70/255);ctx.lineWidth=1;ctx.stroke();}
    }
  }
  // APK buildAsteroidPath（2872-2882）：16 顶点不规则岩石轮廓。
  function asteroidPath(ctx,x,y,r,id) {
    ctx.beginPath();
    for(let i=0;i<16;i++){
      const a=i*Math.PI*2/16,rr=r*(.80+.28*hs(id,900+i));
      const px=x+Math.cos(a)*rr,py=y+Math.sin(a)*rr;
      if(i===0)ctx.moveTo(px,py);else ctx.lineTo(px,py);
    }
    ctx.closePath();
  }
  // APK gasPattern（2942-2969）：条带 + 细线 + 大红斑。
  function gasPattern(ctx,x,y,r,id,c1,c2) {
    const bands=Math.round(clamp(7+r*.05,7,16)),bh=2*r/bands;
    for(let k=0;k<bands;k++){
      const cy=y-r+(k+.5)*bh+(hs(id,1100+k)-.5)*bh*.35;
      const hh=bh*(.55+.45*hs(id,1200+k));
      let col=mixHex6(c1,c2,.12+.68*hs(id,1300+k));
      if(k%3===0)col=lightenHex(col,.14);
      const a=74+76*hs(id,1400+k);
      ctx.beginPath();ctx.ellipse(x,cy,r*1.08,hh*.5,0,0,Math.PI*2);
      ctx.fillStyle=hexA(col,a/255);ctx.fill();
    }
    for(let k=0;k<3;k++){
      const yy=y+(hs(id,1500+k)*1.4-.7)*r;
      ctx.beginPath();ctx.ellipse(x,yy,r*.98,r*.02,0,0,Math.PI*2);
      ctx.strokeStyle=hexA(lightenHex(c1,.35),62/255);ctx.lineWidth=Math.max(1,r*.012);ctx.stroke();
    }
    const sx=x-r*(.18+.12*hs(id,1600)),sy=y+r*(.06+.16*hs(id,1601));
    const srx=r*(.22+.08*hs(id,1602)),sry=srx*.58;
    const sp=ctx.createRadialGradient(sx,sy,0,sx,sy,srx);
    sp.addColorStop(0,hexA(lightenHex(c1,.45),215/255));sp.addColorStop(.55,hexA(mixHex6(c1,c2,.5),190/255));sp.addColorStop(1,hexA(c2,130/255));
    ctx.beginPath();ctx.ellipse(sx,sy,srx,sry,0,0,Math.PI*2);ctx.fillStyle=sp;ctx.fill();
    ctx.beginPath();ctx.ellipse(sx,sy,srx*.78,sry*.78,0,-200*Math.PI/180,(-200+210)*Math.PI/180);
    ctx.strokeStyle=hexA(lightenHex(c1,.5),160/255);ctx.lineWidth=Math.max(1.2,r*.014);ctx.stroke();
  }
  // APK icePattern（2971-3002）：冰斑 + 裂纹 + 极冠。
  function icePattern(ctx,x,y,r,id,c1,c2) {
    for(let k=0;k<7;k++){
      const a=hs(id,1700+k)*Math.PI;
      const cx=x+(hs(id,1710+k)-.5)*r*1.1,cy=y+(hs(id,1720+k)-.5)*r*1.2;
      const rw=r*(.35+.4*hs(id,1730+k)),rh=rw*(.16+.18*hs(id,1740+k));
      ctx.beginPath();ctx.ellipse(cx,cy,rw,rh,a,0,Math.PI*2);
      ctx.fillStyle=hexA(k%2===0?lightenHex(c1,.45):lightenHex('#F5EFE0',.5),(36+44*hs(id,1750+k))/255);ctx.fill();
    }
    for(let k=0;k<7;k++){
      const a0=hs(id,1800+k)*Math.PI*2,rr=r*(.25+.55*hs(id,1810+k));
      const px=x+Math.cos(a0)*rr,py=y+Math.sin(a0)*rr;
      const ang=a0+1.2+hs(id,1820+k)*1.6,len=r*(.25+.45*hs(id,1830+k));
      const ex=px+Math.cos(ang)*len,ey=py+Math.sin(ang)*len;
      const mx=(px+ex)*.5+(hs(id,1840+k)-.5)*r*.14,my=(py+ey)*.5+(hs(id,1850+k)-.5)*r*.14;
      const bright=k%3===0;
      ctx.beginPath();ctx.moveTo(px,py);ctx.lineTo(mx,my);ctx.lineTo(ex,ey);
      ctx.strokeStyle=hexA(bright?lightenHex(c1,.55):mixHex6(c2,'#000000',.25),bright?95/255:130/255);
      ctx.lineWidth=Math.max(1,r*.012);ctx.stroke();
    }
    const cap=ctx.createRadialGradient(x,y-r*.88,0,x,y-r*.88,r*.42);
    cap.addColorStop(0,hexA(lightenHex(c1,.6),120/255));cap.addColorStop(1,hexA(lightenHex(c1,.5),0));
    ctx.beginPath();ctx.arc(x,y-r*.88,r*.42,0,Math.PI*2);ctx.fillStyle=cap;ctx.fill();
  }
  // APK lavaPattern（3004-3040）：暗斑 + 熔岩裂纹 + 热点。
  function lavaPattern(ctx,x,y,r,id,c1,c2) {
    for(let k=0;k<5;k++){
      const cx=x+(hs(id,1900+k)-.5)*r*1.1,cy=y+(hs(id,1910+k)-.5)*r*1.1;
      const rw=r*(.22+.28*hs(id,1920+k)),rh=rw*(.55+.4*hs(id,1930+k));
      ctx.beginPath();ctx.ellipse(cx,cy,rw,rh,0,0,Math.PI*2);
      ctx.fillStyle=hexA(mixHex6(c2,'#000000',.35),95/255);ctx.fill();
    }
    for(let k=0;k<9;k++){
      const a0=hs(id,2000+k)*Math.PI*2,rr=r*(.15+.65*hs(id,2010+k));
      let px=x+Math.cos(a0)*rr,py=y+Math.sin(a0)*rr,ang=a0+1.6+hs(id,2020+k)*1.8;
      const len=r*(.16+.38*hs(id,2030+k));
      ctx.beginPath();ctx.moveTo(px,py);
      let cx=px,cy=py;
      for(let s=1;s<=3;s++){
        ang+=(hs(id,2040+k*4+s)-.5)*.8;
        const step=len/3;
        cx+=Math.cos(ang)*step;cy+=Math.sin(ang)*step;
        ctx.lineTo(cx,cy);
      }
      ctx.strokeStyle=hexA(mixHex6(c1,'#FF6A1A',.35),62/255);ctx.lineWidth=Math.max(2.2,r*.045);ctx.stroke();
      ctx.strokeStyle=hexA(lightenHex(c1,.25),225/255);ctx.lineWidth=Math.max(1.2,r*.018);ctx.stroke();
    }
    for(let k=0;k<4;k++){
      const a=hs(id,2100+k)*Math.PI*2,rr=r*(.2+.55*hs(id,2110+k));
      const hx=x+Math.cos(a)*rr,hy=y+Math.sin(a)*rr,hr=r*(.10+.06*hs(id,2120+k));
      const hp=ctx.createRadialGradient(hx,hy,0,hx,hy,hr);
      hp.addColorStop(0,hexA(lightenHex(c1,.35),165/255));hp.addColorStop(.5,hexA(c1,70/255));hp.addColorStop(1,hexA(c1,0));
      ctx.beginPath();ctx.arc(hx,hy,hr,0,Math.PI*2);ctx.fillStyle=hp;ctx.fill();
    }
  }
  // APK urbanPattern（3042-3068）：暗斑 + 夜灯 + 弧线云。
  function urbanPattern(ctx,x,y,r,id,c1,c2) {
    for(let k=0;k<4;k++){
      const a=hs(id,2200+k)*Math.PI;
      const cx=x+(hs(id,2210+k)-.5)*r*1.05,cy=y+(hs(id,2220+k)-.5)*r*1.05;
      const rw=r*(.26+.26*hs(id,2230+k)),rh=rw*(.5+.4*hs(id,2240+k));
      ctx.beginPath();ctx.ellipse(cx,cy,rw,rh,a,0,Math.PI*2);
      ctx.fillStyle=hexA(mixHex6(c2,'#000000',.18),118/255);ctx.fill();
    }
    const lights=Math.round(clamp(34+r*.5,34,120));
    for(let k=0;k<lights;k++){
      const a=hs(id,2300+k)*Math.PI*2,rr=Math.sqrt(hs(id,2310+k))*r*.84;
      const lx=x+Math.cos(a)*rr,ly=y+Math.sin(a)*rr;
      const col=k%5===0?'#FFF3C4':(k%5===1?'#9FE0FF':'#FFD27A');
      ctx.beginPath();ctx.arc(lx,ly,Math.max(.7,r*(.008+.012*hs(id,2320+k))),0,Math.PI*2);
      ctx.fillStyle=hexA(col,(150+80*hs(id,2330+k))/255);ctx.fill();
    }
    for(let k=0;k<3;k++){
      const yy=y+(hs(id,2340+k)-.5)*r*1.2;
      ctx.beginPath();ctx.ellipse(x,yy,r*.9,r*.35,0,190*Math.PI/180,(190+130)*Math.PI/180);
      ctx.strokeStyle=hexA(lightenHex(c1,.4),46/255);ctx.lineWidth=Math.max(1,r*.012);ctx.stroke();
    }
  }
  // APK terranPattern（3071-3112）：蓝色海洋 + 绿色大陆瓣 + 白云带 + 冰冠。
  function terranPattern(ctx,x,y,r,id,c1,c2) {
    for(let k=0;k<6;k++){
      const a=hs(id,2700+k)*Math.PI*2,rr=r*(.15+.62*hs(id,2710+k));
      const cx=x+Math.cos(a)*rr,cy=y+Math.sin(a)*rr;
      const lobes=3+Math.floor(hs(id,2720+k)*3);
      const baseAng=hs(id,2730+k)*Math.PI;
      for(let j=0;j<lobes;j++){
        const la=baseAng+j*1.1;
        const lx=cx+Math.cos(la)*r*(.08+.10*hs(id,2740+k*5+j));
        const ly=cy+Math.sin(la)*r*(.06+.07*hs(id,2750+k*5+j));
        const rw=r*(.14+.12*hs(id,2760+k*5+j)),rh=rw*(.55+.35*hs(id,2770+k*5+j));
        ctx.beginPath();ctx.ellipse(lx,ly,rw,rh,baseAng+j*.7,0,Math.PI*2);
        ctx.fillStyle=hexA(mixHex6(c2,lightenHex(c2,.30),hs(id,2780+k*5+j)),205/255);ctx.fill();
      }
    }
    for(let k=0;k<7;k++){
      const a=hs(id,2800+k)*Math.PI;
      const cx=x+(hs(id,2810+k)-.5)*r*1.15,cy=y+(hs(id,2820+k)-.5)*r*1.15;
      const rw=r*(.30+.45*hs(id,2830+k)),rh=rw*(.10+.14*hs(id,2840+k));
      ctx.beginPath();ctx.ellipse(cx,cy,rw,rh,a,0,Math.PI*2);
      ctx.fillStyle=hexA(lightenHex('#F5EFE0',.30),(84+92*hs(id,2850+k))/255);ctx.fill();
    }
    ctx.fillStyle=hexA(lightenHex('#F5EFE0',.42),140/255);
    ctx.beginPath();ctx.ellipse(x,y-r*.865,r*.86,r*.165,0,0,Math.PI*2);ctx.fill();
    ctx.beginPath();ctx.ellipse(x,y+r*.88,r*.86,r*.16,0,0,Math.PI*2);ctx.fill();
  }
  // APK rockyPattern（3114-3144）：暗斑 + 环形山 + 亮弧。
  function rockyPattern(ctx,x,y,r,id,c1,c2,asteroid) {
    for(let k=0;k<3;k++){
      const a=hs(id,2400+k)*Math.PI;
      const cx=x+(hs(id,2410+k)-.5)*r,cy=y+(hs(id,2420+k)-.5)*r;
      const rw=r*(.28+.30*hs(id,2430+k)),rh=rw*(.5+.4*hs(id,2440+k));
      ctx.beginPath();ctx.ellipse(cx,cy,rw,rh,a,0,Math.PI*2);
      ctx.fillStyle=hexA(mixHex6(c2,'#000000',.22),asteroid?130/255:72/255);ctx.fill();
    }
    const n=Math.round(clamp((asteroid?8:11)+r*.28,8,46));
    for(let k=0;k<n;k++){
      const a=hs(id,2500+k)*Math.PI*2,rr=Math.sqrt(hs(id,2510+k))*r*.84;
      const cx=x+Math.cos(a)*rr,cy=y+Math.sin(a)*rr;
      const cr=r*(.035+.075*hs(id,2520+k));
      ctx.beginPath();ctx.arc(cx,cy,cr,0,Math.PI*2);
      ctx.fillStyle=hexA(mixHex6(c2,'#000000',.30),(76+68*hs(id,2530+k))/255);ctx.fill();
      ctx.beginPath();ctx.arc(cx,cy,cr,-172*Math.PI/180,(-172+110)*Math.PI/180);
      ctx.strokeStyle=hexA(lightenHex(c1,.34),88/255);ctx.lineWidth=Math.max(.8,r*.012);ctx.stroke();
    }
    for(let k=0;k<3;k++){
      const a=hs(id,2600+k)*Math.PI*2,rr=r*(.2+.5*hs(id,2610+k));
      const cx=x+Math.cos(a)*rr,cy=y+Math.sin(a)*rr;
      ctx.beginPath();ctx.ellipse(cx,cy,r*.16,r*.10,0,0,Math.PI*2);
      ctx.fillStyle=hexA(lightenHex(c1,.28),42/255);ctx.fill();
    }
  }
  function diamond(ctx,x,y,r,fill,stroke,w=1.4) {
    ctx.beginPath();ctx.moveTo(x,y-r);ctx.lineTo(x+r,y);ctx.lineTo(x,y+r);ctx.lineTo(x-r,y);ctx.closePath();
    if(fill){ctx.fillStyle=fill;ctx.fill();}if(stroke){ctx.strokeStyle=stroke;ctx.lineWidth=w;ctx.stroke();}
  }
  const FACILITY_TYPES=new Set(['Manmade','Manmade_VisibleOnInteraction','LandingZone','LagrangePoint','Outpost','PointOfInterest','NavPoint']);
  const isGateNode=n=>!!n&&(n.type==='JumpPoint'||chart?.gates.has(n.id)||/gateway/i.test(n.name||''));
  // Small circular map badges: deep disc + thin ring + compact glyph. Selection never
  // enlarges the glyph; it only adds the gold focus ring around it.
  const facilityMarkerSize=(n,detail,lift)=>isGateNode(n)
    ?(detail?clamp(8+lift*2,8,10):6.5)
    :(detail?clamp(8+lift*3,8,11):6);
  function drawFacilityBadge(ctx,x,y,n,size,active){
    const gate=isGateNode(n),city=isCity(n);
    const gold='#FFD27A',col=(active||city)?gold:'#c9e6ff';
    if(gate){
      diamond(ctx,x,y,size*1.12,'rgba(6,18,31,.92)',active?gold:'rgba(255,215,138,.88)',active?1.8:1.3);
      ctx.beginPath();ctx.arc(x,y,Math.max(1.2,size*.22),0,Math.PI*2);ctx.fillStyle=active?gold:'rgba(255,222,160,.9)';ctx.fill();
    }else{
      ctx.beginPath();ctx.arc(x,y,size,0,Math.PI*2);ctx.fillStyle=city?'rgba(36,26,8,.92)':'rgba(6,18,31,.92)';ctx.fill();
      ctx.strokeStyle=(active||city)?gold:'rgba(190,228,255,.58)';ctx.lineWidth=(active||city)?1.5:1;ctx.stroke();
      const kind=n.type==='LandingZone'?'landing':n.type==='Outpost'?'outpost':n.type==='LagrangePoint'?'lagrange':(n.type==='PointOfInterest'||n.type==='NavPoint')?'poi':'station';
      ctx.save();
      if(kind==='station'){
        ctx.beginPath();ctx.arc(x,y,size*.47,0,Math.PI*2);ctx.strokeStyle=col;ctx.lineWidth=Math.max(1,size*.11);ctx.stroke();
        ctx.beginPath();ctx.arc(x,y,size*.17,0,Math.PI*2);ctx.fillStyle=col;ctx.fill();
        for(const a of [0,Math.PI/2,Math.PI,3*Math.PI/2]){
          line(ctx,x+Math.cos(a)*size*.57,y+Math.sin(a)*size*.57,x+Math.cos(a)*size*.73,y+Math.sin(a)*size*.73,col,Math.max(.8,size*.09));
        }
      }else if(kind==='landing'){
        ctx.beginPath();ctx.moveTo(x,y-size*.5);ctx.lineTo(x-size*.5,y+size*.36);ctx.lineTo(x+size*.5,y+size*.36);ctx.closePath();ctx.fillStyle=col;ctx.fill();
      }else if(kind==='outpost'){
        const w=size*.56,h=size*.4;
        ctx.fillStyle=col;ctx.fillRect(x-w*.5,y-h*.35,w,h);
        ctx.beginPath();ctx.moveTo(x-w*.68,y-h*.35);ctx.lineTo(x,y-h*.92);ctx.lineTo(x+w*.68,y-h*.35);ctx.closePath();ctx.fill();
      }else if(kind==='lagrange'){
        diamond(ctx,x,y,size*.48,col,col,1);
      }else{
        ctx.beginPath();ctx.arc(x,y,size*.28,0,Math.PI*2);ctx.fillStyle=col;ctx.fill();
        line(ctx,x-size*.48,y,x+size*.48,y,col,Math.max(.8,size*.08));
      }
      ctx.restore();
    }
    if(active){
      const hr=size*(gate?1.12:1)+4.8;
      ctx.save();
      ctx.beginPath();ctx.arc(x,y,hr,0,Math.PI*2);ctx.strokeStyle='rgba(255,210,122,.22)';ctx.lineWidth=4;ctx.stroke();
      ctx.beginPath();ctx.arc(x,y,hr,0,Math.PI*2);ctx.strokeStyle=gold;ctx.lineWidth=1.8;ctx.stroke();
      ctx.restore();
    }
  }
  let hudBoxesCache=null,hudBoxesKey='';
  function hudBoxes() {
    // 17.0.6-Alpha1261230_8（T04）：控件包围盒按 (布局 key × 面板状态 × 尺寸) 缓存，避免
    // 每帧 N 次 getBoundingClientRect；返回副本（调用方还会往里 push 天体矩形）。
    const key=[safeKey,r9Key,listStamp,rightStamp,mode,Math.round(cw),Math.round(ch)].join('#');
    if(key===hudBoxesKey&&hudBoxesCache)return hudBoxesCache.slice();
    const bounds=field.getBoundingClientRect(),out=[];
    for(const control of all('.st-space > :not(canvas):not([hidden])')){
      const r=control.getBoundingClientRect();if(!r.width||!r.height)continue;
      out.push([r.left-bounds.left-2,r.top-bounds.top-2,r.right-bounds.left+2,r.bottom-bounds.top+2]);
    }
    // Labels avoid the floating side panels so station names stay readable; the map
    // itself remains full-bleed underneath them.
    for(const panel of [el.querySelector('.st-side'),$('right')]){
      if(!panel||panel.hidden)continue;
      const r=panel.getBoundingClientRect();if(!r.width||!r.height)continue;
      out.push([r.left-bounds.left-2,r.top-bounds.top-2,r.right-bounds.left+2,r.bottom-bounds.top+2]);
    }
    hudBoxesKey=key;hudBoxesCache=out;
    return out.slice();
  }
  // APK tagBi/tagChip label system (StarMap.java 3015-3129): every label is a chip with a
  // dark plate, a thin coloured border and a left colour bar. Slots fan out over 8 expanding
  // rings (4 cardinal + 4 diagonal from ring 2 on, 56+ candidates) with leader lines;
  // labels never overlap and are only FORCED for the selected/current place (least-overlap
  // in-bounds fallback). Mini mode below fs 11.6 tightens padding/fonts.
  function drawLabelChip(ctx,t,t2,l,tp,tw,th,col,fs,fs2,mini,family) {
    const rad=mini?4.5:6,pad=mini?5:8;
    ctx.save();
    ctx.beginPath();
    if(ctx.roundRect)ctx.roundRect(l,tp,tw,th,rad);else ctx.rect(l,tp,tw,th);
    // APK chip plate fill = C.BG @ 232/255 — theme-linked via bgTheme (set each frame).
    ctx.fillStyle=hexA(bgTheme&&bgTheme.bg?bgTheme.bg:'#050D18',.91);ctx.fill();
    ctx.strokeStyle=hexA(col,.45);ctx.lineWidth=mini?.9:1;ctx.stroke();
    const barW=mini?1.9:2.6,barPad=mini?2.5:4;
    ctx.fillStyle=col;
    ctx.fillRect(l,tp+barPad,barW,Math.max(0,th-barPad*2));
    ctx.textAlign='left';ctx.textBaseline='alphabetic';
    ctx.font='600 '+fs+'px '+family;
    ctx.fillStyle=col;ctx.fillText(t,l+pad,tp+fs+1.5);
    if(t2){
      // APK tagChip（3383）：第二行颜色 = mix(col, C.DIM, .38) @230，比主行更柔和。
      ctx.font='500 '+fs2+'px '+family;
      ctx.fillStyle=hexA(mixHex6(col,'#8FA3B8',.38),230/255);ctx.fillText(t2,l+pad,tp+fs+(mini?2.6:5)+fs2+1);
    }
    ctx.restore();
  }
  // 17.0.6-Alpha1261230_8（B-3-2）：标签槽缓存——APK labelSlotCache（305-310、2360-2395）。
  // 当 (r9 布局 key × 可见集合 × 标签相关标志) 不变时直接复用上一次解出的槽位，
  // 不再每帧重跑 56 槽扇形搜索与 measureText。
  const labelSlotCache=new Map();
  const labelCacheIds=[];
  let labelCacheKey='',labelCacheExtra='',labelReuse=false;
  function drawLabels(ctx,specs,occupied,groundActive=false) {
    if(!specs.length)return;
    // Placement order is stable and independent of selection/hover: selecting a place
    // only recolours its label, it never makes other labels jump to different slots.
    specs.sort((a,b)=>(a.order??a.priority)-(b.order??b.priority)||String(a.tag?.id||a.title||'').localeCompare(String(b.tag?.id||b.title||'')));
    const family='"Microsoft YaHei","PingFang SC",system-ui,sans-serif';
    ctx.textBaseline='alphabetic';ctx.lineJoin='round';ctx.textAlign='left';
    const labelRects=labelRectBuf;labelRects.length=0;
    // 复用判定（APK labelReuse）：布局 key + 可见 id 序列 + compact/小名可见/选中标志。
    const extra=[specs.some(s=>(s.font||12)<=11.6),focus?.id||'',hover?.tag?.id||'',occupied.length].join('|');
    let idsSame=specs.length===labelCacheIds.length;
    if(idsSame){
      for(let i=0;i<specs.length;i++){
        const id=specs[i].tag?specs[i].tag.kind+':'+specs[i].tag.id:String(specs[i].title||'');
        if(id!==labelCacheIds[i]){idsSame=false;break;}
      }
    }
    labelReuse=idsSame&&!!r9Key&&r9Key===labelCacheKey&&extra===labelCacheExtra;
    if(!labelReuse){
      labelSlotCache.clear();
      labelCacheKey=r9Key;labelCacheExtra=extra;
      labelCacheIds.length=0;
      for(const s of specs)labelCacheIds.push(s.tag?s.tag.kind+':'+s.tag.id:String(s.title||''));
    }
    let used=0;
    for(const v of specs){
      if(used>=160)break; // APK tagBi hard cap
      const active=!!v.active||v.priority<=0;
      const fs=v.font||12;
      const mini=fs<=11.6;
      const main=text(v.cn||v.en||v.title);
      if(!main)continue;
      const t=clip(main,38);
      const enRaw=text(v.en||'');
      const two=!!(enRaw&&enRaw!==main);
      const t2=two?clip(enRaw,42):'';
      const fs2=two?(mini?Math.max(7.6,Math.min(8,fs*.74)):Math.max(9.5,fs*.66)):0;
      const cacheId=v.tag?v.tag.kind+':'+v.tag.id:'';
      if(labelReuse&&cacheId){
        const slot=labelSlotCache.get(cacheId);
        if(slot){
          const [l,tp,tw,th]=slot;
          labelRects.push([l,tp,l+tw,tp+th]);
          used++;
          const nx=clamp(v.x,l,l+tw),ny=clamp(v.y,tp,tp+th);
          if(Math.hypot(nx-v.x,ny-v.y)>22){
            line(ctx,v.x,v.y,nx,ny,hexA(v.hue||'#cfe9ff',.31),1);
            ctx.beginPath();ctx.arc(nx,ny,1.6,0,Math.PI*2);ctx.fillStyle=hexA(v.hue||'#cfe9ff',.65);ctx.fill();
          }
          drawLabelChip(ctx,t,t2,l,tp,tw,th,v.hue||'#e6f2ff',fs,fs2,mini,family);
          if(v.tag)labelHits.push({left:l,top:tp,right:l+tw,bottom:tp+th,tag:v.tag,font:fs,title:v.title});
        }
        continue;
      }
      const padX=mini?11:16;
      ctx.font='600 '+fs+'px '+family;
      let tw=Math.max(mini?34:46,ctx.measureText(t).width+padX);
      if(two){ctx.font='500 '+fs2+'px '+family;tw=Math.max(tw,ctx.measureText(t2).width+padX);}
      tw=Math.min(tw,Math.min(360,cw*.46));
      const th=mini?(fs+(two?fs2+8:5)):(fs+11+(two?fs2+6:0));
      const bodyR=v.size||4;
      const gap=mini?Math.max(10,bodyR+6):Math.max(14,bodyR+10);
      const clashPad=mini?.8:3;
      const slots=[];
      for(const k of [1,1.45,2,2.7,3.6,4.7,6,7.4]){
        const rad=Math.min(380,gap*k);
        slots.push([v.x+rad,v.y-th*.5]);
        slots.push([v.x-rad-tw,v.y-th*.5]);
        slots.push([v.x-tw*.5,v.y+rad]);
        slots.push([v.x-tw*.5,v.y-rad-th]);
        if(k>=1.5){
          const dd=rad*.82;
          slots.push([v.x+dd-tw*.5,v.y-dd-th*.5]);
          slots.push([v.x-dd-tw*.5,v.y-dd-th*.5]);
          slots.push([v.x+dd-tw*.5,v.y+dd-th*.5]);
          slots.push([v.x-dd-tw*.5,v.y+dd-th*.5]);
        }
      }
      const inBounds=(l,tp)=>l>=6&&l+tw<=cw-6&&tp>=6&&tp+th<=ch-6;
      const hits=(l,tp,rects,pad)=>rects.some(([x0,y0,x1,y1])=>l<x1+pad&&l+tw>x0-pad&&tp<y1+pad&&tp+th>y0-pad);
      let placed=false,l=0,tp=0;
      for(const [sl,stp] of slots){
        if(!inBounds(sl,stp))continue;
        if(hits(sl,stp,labelRects,clashPad))continue;
        if(hits(sl,stp,occupied,1.2))continue;
        l=sl;tp=stp;placed=true;break;
      }
      if(!placed&&active){
        // Forced fallback: least-overlap in-bounds candidate (APK tagBi force path).
        let best=Infinity;
        for(const [sl,stp] of slots){
          if(!inBounds(sl,stp))continue;
          let area=0;
          for(const [x0,y0,x1,y1] of labelRects){const ow=Math.min(sl+tw,x1)-Math.max(sl,x0),oh=Math.min(stp+th,y1)-Math.max(stp,y0);if(ow>0&&oh>0)area+=ow*oh;}
          for(const [x0,y0,x1,y1] of occupied){const ow=Math.min(sl+tw,x1)-Math.max(sl,x0),oh=Math.min(stp+th,y1)-Math.max(stp,y0);if(ow>0&&oh>0)area+=ow*oh*4;}
          if(area<best){best=area;l=sl;tp=stp;}
        }
        if(best===Infinity){l=clamp(v.x+gap,6,Math.max(6,cw-6-tw));tp=clamp(v.y-th*.5,6,Math.max(6,ch-6-th));}
        placed=true;
      }
      if(!placed)continue;
      labelRects.push([l,tp,l+tw,tp+th]);
      used++;
      if(cacheId)labelSlotCache.set(cacheId,[l,tp,tw,th]);
      // Leader line when displaced far from the point (APK tagLeader: >22px).
      const nx=clamp(v.x,l,l+tw),ny=clamp(v.y,tp,tp+th);
      const d=Math.hypot(nx-v.x,ny-v.y);
      if(d>22){
        line(ctx,v.x,v.y,nx,ny,hexA(v.hue||'#cfe9ff',.31),1);
        ctx.beginPath();ctx.arc(nx,ny,1.6,0,Math.PI*2);ctx.fillStyle=hexA(v.hue||'#cfe9ff',.65);ctx.fill();
      }
      drawLabelChip(ctx,t,t2,l,tp,tw,th,v.hue||'#e6f2ff',fs,fs2,mini,family);
      if(v.tag)labelHits.push({left:l,top:tp,right:l+tw,bottom:tp+th,tag:v.tag,font:fs,title:v.title});
    }
  }

  // ---- galaxy view ---------------------------------------------------------------------------
  // 17.0.6-Alpha1261230_8（B 阶段）：APK CockpitView 把整屏按「900 高设计空间」缩放
  // （CockpitView.java 7721-7727：scale=h/BASE_H, W=w/scale, DH=900），StarMap 全部常量都是
  // 设计单位。网页取同一比例因子 DK = 视口高/900，保证任意分辨率下与 APK 同比例。
  function DK(){return clamp((typeof innerHeight==='number'&&innerHeight>0?innerHeight:ch)/900,.55,2.2);}
  function galaxyWorldPoints() {
    const systems=chart.systems;
    const sp=chart.systemPositions||{};
    const fallback=[{x:0,y:1},{x:.5,y:.5},{x:1,y:0}];
    const pts=systems.map((s,i)=>{const q=sp[s.name];return {s,q:q?{x:q.x,y:q.y}:fallback[i%3]};});
    const xs=pts.map(p=>p.q.x),ys=pts.map(p=>p.q.y);
    const minX=Math.min(...xs),maxX=Math.max(...xs),minY=Math.min(...ys),maxY=Math.max(...ys);
    const span=Math.max(1e-6,maxX-minX,maxY-minY),midX=(minX+maxX)/2,midY=(minY+maxY)/2;
    for(const p of pts){p.x=.5+(p.q.x-midX)/span;p.y=.5-(p.q.y-midY)/span;}
    return pts;
  }
  function galaxyInfo() {
    if(!chart||!cw||!ch)return null;
    const safe=safeInsets();const key=[cw,ch,safe.left,safe.right].join(',');
    if(galaxyCache&&galaxyCache.key===key)return galaxyCache;
    const pts=galaxyWorldPoints();if(!pts.length)return null;
    const xs=pts.map(p=>p.x),ys=pts.map(p=>p.y);
    const l=Math.min(...xs),r=Math.max(...xs),t=Math.min(...ys),b=Math.max(...ys);
    const minDim=Math.max(1,Math.min(cw,ch));
    // 17.0.6-Alpha1261230_8（B 阶段）：留白照抄 APK galaxyMetrics（1112-1117）——
    // padX=max(100, mapW*.12)、padTop=86、padBottom=162（设计单位 × DK）。
    const K=DK();
    const edge=Math.max(100*K,cw*.12);
    const padL=safe.left+edge,padR=safe.right+edge,padTop=86*K,padBottom=162*K;
    const availW=Math.max(140,cw-padL-padR),availH=Math.max(140,ch-padTop-padBottom);
    const fit=Math.min(availW/Math.max(1e-4,r-l),availH/Math.max(1e-4,b-t));
    const zoom=fit/minDim;
    const info={key,pts,minX:l,maxX:r,minY:t,maxY:b,
      fit:{x:(l+r)/2+(padR-padL)/(2*fit),y:(t+b)/2+(padBottom-padTop)/(2*fit),zoom},
      minZoom:zoom*GALAXY_MIN_REL,maxZoom:zoom*GALAXY_ENTER*1.04,enterZoom:zoom*GALAXY_ENTER};
    galaxyCache=info;return info;
  }
  const scaleG=()=>Math.max(1,Math.min(cw,ch))*gview.zoom;
  function projectGalaxy(x,y) {const s=scaleG();return {x:cw*.5+(x-gview.x)*s,y:ch*.5+(y-gview.y)*s};}
  function galaxyWorldAt(x,y) {const s=scaleG();return {x:gview.x+(x-cw*.5)/s,y:gview.y+(y-ch*.5)/s};}
  function constrainGalaxy() {
    const info=galaxyInfo();if(!info)return;
    gview.zoom=clamp(gview.zoom,info.minZoom,info.maxZoom);
    const mx=(info.maxX-info.minX)*.5+.01,my=(info.maxY-info.minY)*.5+.01;
    gview.x=clamp(gview.x,info.minX-mx,info.maxX+mx);gview.y=clamp(gview.y,info.minY-my,info.maxY+my);
  }
  function galaxyNearestSystem(x,y) {
    if(galaxyHits.length){
      let inside=null,insideD=Infinity,nearest=null,nearD=Infinity;
      for(const h of galaxyHits){const d=Math.hypot(h.x-x,h.y-y);if(d<=h.r&&d<insideD){insideD=d;inside=h;}if(d<nearD){nearD=d;nearest=h;}}
      return (inside||nearest)?.sys||'';
    }
    const info=galaxyInfo();if(!info)return '';
    let best='',bestD=Infinity;
    for(const p of info.pts){const q=projectGalaxy(p.x,p.y);const d=Math.hypot(q.x-x,q.y-y);if(d<bestD){bestD=d;best=p.s.name;}}
    return best;
  }
  function systemCounts(sysName) {
    let planets=0,moons=0,places=0;
    for(const n of chart.nodes.values()){
      if(systemOf(n)!==sysName)continue;
      if(n.type==='Planet')planets++;else if(n.type==='Moon')moons++;
      if(!['Star','Planet','Moon'].includes(n.type))places++;
    }
    return {planets,moons,places};
  }
  function drawCorridor(ctx,x1,y1,x2,y2,color,w=1,dash=[3,6]) {
    const mx=(x1+x2)/2,my=(y1+y2)/2,dx=x2-x1,dy=y2-y1,len=Math.hypot(dx,dy)||1;
    const nx=-dy/len,ny=dx/len,off=Math.min(72,len*.14);
    const cx=mx+nx*off,cy=my+ny*off;
    ctx.beginPath();ctx.moveTo(x1,y1);ctx.quadraticCurveTo(cx,cy,x2,y2);ctx.setLineDash(dash);ctx.strokeStyle=color;ctx.lineWidth=w;ctx.stroke();ctx.setLineDash([]);
  }
  function drawGalaxy(ctx,p) {
    galaxyHits.length=0;const info=galaxyInfo();if(!info)return;
    const tm=themeMap(p),orbitHue=tm.orbit;
    const sysRow={};
    const pts=info.pts.map(o=>{const q=projectGalaxy(o.x,o.y);return {s:o.s,sx:q.x,sy:q.y};});const P={};
    for(const q of pts)P[q.s.name]=q;
    const rel=clamp(gview.zoom/info.fit.zoom,.25,6);
    // 17.0.6-Alpha1261230_8（B 阶段）：星系间连线照抄 APK drawGalaxy 2182-2199——直线
    // LINE2@170 虚线 7/8（w 1.5）+ 中点「跃迁」小 chip（48×20 圆角 8，BG@200 底、SKY@220 字）。
    // 像素取样（B 验证）：双端主题默认值不同（web line2 偏亮蓝、bg 偏亮），暂用 APK C 系默认
    // 常量保证与实拍一致；主题 token 统一后（fleet.css 侧）再换回 palette。
    {
      const K=DK();
      const line2='#35659F',bg='#061020',sky=toHex6(p?.sky)||'#A6DCFF';
      const seen=new Set();
      for(const e of chart.edges){
        const a=chart.nodes.get(e.from),b=chart.nodes.get(e.to);if(!a||!b)continue;
        const sa=systemOf(a),sb=systemOf(b);if(!sa||!sb||sa===sb)continue;
        const key=[sa,sb].sort().join('|');if(seen.has(key))continue;seen.add(key);
        const pa=P[sa],pb=P[sb];if(!pa||!pb)continue;
        ctx.save();
        ctx.setLineDash([7*K,8*K]);
        ctx.beginPath();ctx.moveTo(pa.sx,pa.sy);ctx.lineTo(pb.sx,pb.sy);
        ctx.strokeStyle=hexA(line2,170/255);ctx.lineWidth=1.5*K;ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
        const mx=(pa.sx+pb.sx)*.5,my=(pa.sy+pb.sy)*.5;
        ctx.beginPath();
        if(ctx.roundRect)ctx.roundRect(mx-24*K,my-10*K,48*K,20*K,8*K);else ctx.rect(mx-24*K,my-10*K,48*K,20*K);
        ctx.fillStyle=hexA(bg,200/255);ctx.fill();
        ctx.font='700 '+11*K+'px "Microsoft YaHei","PingFang SC",system-ui,sans-serif';
        ctx.textAlign='center';ctx.textBaseline='alphabetic';
        ctx.fillStyle=hexA(sky,220/255);ctx.fillText(w('跃迁','Jump'),mx,my+5*K);
        ctx.textAlign='left';
      }
    }
    // highlight the current reference route's jump arcs
    const plan=tripCached();
    const qphase=performance.now()/1000;
    const routeSystems=[...(plan.nodes||[]).map(systemOf).filter(Boolean)];
    let routePairs=[];
    if(new Set(routeSystems).size>1){
      const o=plan.o?.entry,d=plan.d?.entry;
      if(o&&d){const path=jumpPath(systemOf(o),systemOf(d))||[];routePairs=path.map(s=>({a:P[systemOf(s.departure)],b:P[systemOf(s.arrival)]})).filter(v=>v.a&&v.b);}
    }
    {
      const hue=fuelHue(plan.fuel);
      for(const pair of routePairs){
        const ax=pair.a.sx,ay=pair.a.sy,bx=pair.b.sx,by=pair.b.sy,len=Math.hypot(bx-ax,by-ay)||1;
        drawCorridor(ctx,ax,ay,bx,by,hexA(hue,.34),2.0,[7,5]);
        drawFlowPath(ctx,quadPoints({x:ax,y:ay},{x:bx,y:by},Math.min(72,len*.14)),qphase,hue,{width:2.1,speed:1,glow:40,weak:false});
      }
    }
    // Automatic local/squad quantum routes in the galaxy overview (APK drawQuantumGalaxyLines
    // 3828-3852): cross-system travel draws a straight weak blue flow between the origin and
    // destination systems; a same-system route draws a pulsing dashed ring around that system.
    const sizeK=clamp(.86+.14*((gview.zoom/info.fit.zoom)-1)/1.05,.8,1.08);
    const qOverlays=[];
    for(const tr of quantumRoutesCache){
      const seq=routeSystemSeq(tr),qpts=[];
      for(const nm of seq){const q=P[nm];if(q)qpts.push({x:q.sx,y:q.sy,name:nm});}
      if(!qpts.length)continue;
      const a=qpts[0],b=qpts.at(-1),cross=b.name!==a.name;
      if(cross&&qpts.length>=2){
        drawFlowPath(ctx,[{x:a.x,y:a.y},{x:b.x,y:b.y}],qphase,QT_BLUE,{width:2.0,speed:1,weak:true});
      }else{
        // Same-system route: pulse ring + orbiting dot around the origin system root.
        const rad=46*sizeK*DK(),ph=(performance.now()/900)%1,now=performance.now();
        ctx.beginPath();ctx.arc(a.x,a.y,rad,0,Math.PI*2);ctx.strokeStyle=hexA(QT_BLUE,.59);ctx.lineWidth=2.2;ctx.stroke();
        ctx.beginPath();ctx.arc(a.x,a.y,rad+7,0,Math.PI*2);ctx.strokeStyle=hexA(QT_BLUE,.24);ctx.lineWidth=1.4;ctx.stroke();
        ctx.save();ctx.setLineDash([14,20]);ctx.lineDashOffset=-((now/13)%34);
        ctx.beginPath();ctx.arc(a.x,a.y,rad,0,Math.PI*2);ctx.strokeStyle=hexA(QT_BLUE_PALE,.94);ctx.lineWidth=3;ctx.stroke();
        ctx.restore();
        const ang=ph*Math.PI*2;
        ctx.beginPath();ctx.arc(a.x+Math.cos(ang)*rad,a.y+Math.sin(ang)*rad,3.2,0,Math.PI*2);
        ctx.fillStyle=QT_BLUE_PALE;ctx.fill();
      }
      qOverlays.push({tr,a,b,cross,sizeK});
    }
    // destination system ring
    let destSys='';const dd=details(destination);if(dd?.entry)destSys=systemOf(dd.entry);
    // 17.0.6-Alpha1261230_8（B 阶段）：星系图标/标签照抄 APK drawGalaxy（2206-2257）——
    // r = 25·sizeK + 1.5·pulse（固定设计单位，不再随视口放大）；2.9r 光晕 + 两段慢速旋转弧
    // （44 半径 58°/150、52 半径 34°/80）；球体 = (-.32r,-.36r) 心 1.7r 渐变；r+1 亮环 + 3.5 心点；
    // 中文名白色粗体（28·sizeK），英文名/统计行用星系色（mix(索引色,恒星色,.55)）。
    const nowMs=performance.now();
    {
      const K=DK(),CREAM='#DCEBFF';
      const fam='"Microsoft YaHei","PingFang SC",system-ui,sans-serif';
      // 索引色用 APK C 系默认（SKY/HOT/MINT/VIOLET，C.java 12-19）——web 主题同名色偏亮，
      // 实拍对照后按 APK 常量取值；主题 token 统一后可换回 palette。
      const idxCols=['#A6DCFF','#FFB24A','#8FC4F5','#AE9CFF'];
      pts.forEach((item,i)=>{
        const s=item.s,x=item.sx,y=item.sy;
        const c1=bodyColor(s),c2=bodyColor2(s);
        const ringCol=mixHex6(idxCols[i%4],c1,.55);
        const active=hover?.tag?.kind==='node'&&hover.tag.id===s.id;
        const isDest=destSys===s.name;
        const pulse=.5+.5*Math.sin(nowMs/1700+i*2.1);
        const r=(25*sizeK+1.5*pulse)*K;
        // 光晕（APK galaxyShade halo：[70,26,0]@[0,.45,1]，半径 2.9r）
        const halo=ctx.createRadialGradient(x,y,0,x,y,r*2.9);
        halo.addColorStop(0,hexA(ringCol,70/255));halo.addColorStop(.45,hexA(ringCol,26/255));halo.addColorStop(1,hexA(ringCol,0));
        ctx.beginPath();ctx.arc(x,y,r*2.9,0,Math.PI*2);ctx.fillStyle=halo;ctx.fill();
        // 两段慢速弧（APK 2221-2226）：44 半径 58°、52 半径 34°，反向旋转。
        ctx.beginPath();ctx.arc(x,y,44*K,((nowMs/26+i*70)%360)*Math.PI/180,(((nowMs/26+i*70)%360)+58)*Math.PI/180);
        ctx.strokeStyle=hexA(ringCol,150/255);ctx.lineWidth=1.6*K;ctx.stroke();
        ctx.beginPath();ctx.arc(x,y,52*K,-((nowMs/38+i*50)%360)*Math.PI/180,-(((nowMs/38+i*50)%360)-34)*Math.PI/180);
        ctx.strokeStyle=hexA(ringCol,80/255);ctx.lineWidth=1.2*K;ctx.stroke();
        // 球体（APK galaxyShade sphere：(-.32,-.36) 心 1.7 半径单位渐变）
        const scx=x-.32*r,scy=y-.36*r;
        const sg=ctx.createRadialGradient(scx,scy,0,scx,scy,1.7*r);
        sg.addColorStop(0,lightenHex(c1,.58));sg.addColorStop(.52,c1);sg.addColorStop(1,mixHex6(c2,'#000000',.28));
        ctx.beginPath();ctx.arc(scx,scy,1.7*r,0,Math.PI*2);ctx.fillStyle=sg;ctx.fill();
        ctx.beginPath();ctx.arc(x,y,r+1*K,0,Math.PI*2);
        ctx.strokeStyle=hexA(lightenHex(ringCol,.25),210/255);ctx.lineWidth=1.6*K;ctx.stroke();
        ctx.beginPath();ctx.arc(x,y,3.5*K,0,Math.PI*2);ctx.fillStyle=hexA(CREAM,210/255);ctx.fill();
        if(active||isDest){
          ctx.save();
          ctx.beginPath();ctx.arc(x,y,r+6,0,Math.PI*2);ctx.strokeStyle='rgba(255,210,122,.23)';ctx.lineWidth=4;ctx.stroke();
          ctx.beginPath();ctx.arc(x,y,r+6,0,Math.PI*2);ctx.strokeStyle='#FFD27A';ctx.lineWidth=1.8;ctx.stroke();
          ctx.restore();
        }
        // 标签：中文 CREAM 粗体（28·sizeK，限宽 220 收缩），英文 mix(ringCol,CREAM,.25)@232，
        // 统计行 ringCol@235；行距 46/52、efs+5、21（设计单位）。
        const np=namePair(s),nm=clip(np.zh||np.en,14),enNm=text(np.en);
        const two=!!(enNm&&enNm!==nm);
        const enName=two?clip(enNm,22):'';
        let fs=28*sizeK*K;
        ctx.font='700 '+fs+'px '+fam;
        while(fs>18*K&&ctx.measureText(nm).width>220*K){fs-=1*K;ctx.font='700 '+fs+'px '+fam;}
        const nameY=y+r+(two?46*K:52*K);
        const dots=systemCounts(s.name);
        const efs=Math.max(12*K,14.5*sizeK*K);
        const enY=nameY+efs+5*K,statsY=enY+21*K;
        ctx.textAlign='center';ctx.textBaseline='alphabetic';
        ctx.font='700 '+fs+'px '+fam;
        const cnW=ctx.measureText(nm).width;
        ctx.fillStyle=active?'#FFD27A':CREAM;
        ctx.fillText(nm,x,nameY);
        let enW=0;
        if(two){
          ctx.font='600 '+efs+'px '+fam;
          enW=ctx.measureText(enName).width;
          ctx.fillStyle=active?'rgba(255,226,170,.9)':hexA(mixHex6(ringCol,CREAM,.25),232/255);
          ctx.fillText(enName,x,enY);
        }
        const sub=w('行星 ','Planets ')+dots.planets+w(' · 卫星 ',' · Moons ')+dots.moons;
        ctx.font='500 '+12.5*K+'px '+fam;
        const sw=ctx.measureText(sub).width;
        ctx.fillStyle=hexA(ringCol,235/255);
        ctx.fillText(sub,x,statsY);
        ctx.textAlign='left';
        const box=[x-Math.max(cnW,enW,sw)/2-12,nameY-fs*.8,x+Math.max(cnW,enW,sw)/2+12,statsY+12.5*K*.65];
        sysRow[s.name]={x,y:statsY+12.5*K*.6+13,r};
        galaxyHits.push({tag:obj(s),sys:s.name,x,y,r:96*sizeK*K,box});
      });
    }
    // R9: inferred player position in the galaxy overview (moves between systems during a
    // cross-system QT; otherwise marks the inferred system). Per-route ETA pills follow.
    // 17.0.6：同一星系内的玩家与小队成员合并为图标下方的一行浅色小光点。
    {
      const dotsBySys={};
      const addDot=sysName=>{const a=sysRow[sysName];if(!a)return false;(dotsBySys[sysName]=dotsBySys[sysName]||[]).push(1);return true;};
      for(const m of (room()?.members||[]).filter(m=>m.id!==me()?.id)){
        const d=details(slot('member',m.id));if(!d)continue;
        addDot(d.n?systemOf(d.n):(d.system||''));
      }
      const pl=playerInfo();
      let gx=null,gy=null,cross=false;
      if(pl){
        cross=(pl.kind==='travel'||pl.kind==='interrupted')&&pl.startSystem&&pl.destSystem&&pl.startSystem!==pl.destSystem;
        if(cross&&P[pl.startSystem]&&P[pl.destSystem]){
          const a=P[pl.startSystem],b=P[pl.destSystem],k=clamp(pl.progress||0,0,1);
          gx=a.sx+(b.sx-a.sx)*k;gy=a.sy+(b.sy-a.sy)*k;
        }else if(!addDot(pl.system||pl.startSystem||'')){
          const q=P[pl.system]||P[pl.startSystem]||null;
          if(q){gx=q.sx;gy=q.sy+((sysRow[pl.system||pl.startSystem]?.r)||30)+13;}
        }
      }
      if(gx!=null){
        // 跨星系跃迁途中：光点落在两星系之间的航道上（不压图标）。
        // 17.0.6-Alpha1261230_8（11b）：银河总览的本机标记同样改为「光点 + 常显 ID」。
        const mint=toHex6((args.palette()||{}).mint)||QT_BLUE_HI;
        const col=(pl&&(pl.kind==='travel'||pl.kind==='interrupted'))?(pl.kind==='travel'?QT_BLUE_HI:'#FFB24A'):mint;
        drawPlayerDot(ctx,gx,gy,col,performance.now());
        drawDotIdChip(ctx,gx+6,gy-8,playerStatusText(pl),null);
      }
      for(const name of Object.keys(dotsBySys)){
        const a=sysRow[name],ids=dotsBySys[name],gap=15,n=ids.length;
        for(let i=0;i<n;i++)drawLightDot(ctx,a.x+(i-(n-1)/2)*gap,a.y,4.2);
      }
    }
    // ETA chips for auto routes in the galaxy overview (APK drawQuantumGalaxyChips 3870-3893):
    // cross-system chips sit beside the leg midpoint, same-system chips sit below the pulse ring.
    {
      const chipUsed=[];
      for(const o of qOverlays){
        const eta=quantumEtaFor(o.tr.id,o.tr.etaSrc);
        if(o.cross){
          const dx=o.b.x-o.a.x,dy=o.b.y-o.a.y,len=Math.max(1,Math.hypot(dx,dy));
          let nx=-dy/len,ny=dx/len;
          if(ny>0){nx=-nx;ny=-ny;}
          const off=Math.min(64,Math.max(34,len*.16));
          drawQuantumChip(ctx,(o.a.x+o.b.x)*.5+nx*off,(o.a.y+o.b.y)*.5+ny*off,o.tr.label,eta,o.tr.self,chipUsed);
        }else{
          const rad=46*o.sizeK+30;
          drawQuantumChip(ctx,o.a.x,o.a.y+rad+52,o.tr.label,eta,o.tr.self,chipUsed);
        }
      }
    }
  }
  function hitGalaxy(pt) {
    for(const h of galaxyHits){if(h.box&&pt.x>=h.box[0]&&pt.x<=h.box[2]&&pt.y>=h.box[1]&&pt.y<=h.box[3])return h;}
    const hits=galaxyHits.filter(h=>Math.hypot(h.x-pt.x,h.y-pt.y)<h.r).sort((a,b)=>Math.hypot(a.x-pt.x,a.y-pt.y)-Math.hypot(b.x-pt.x,b.y-pt.y));
    return hits[0]||null;
  }

  // ---- system 2D view ------------------------------------------------------------------------
  function bodyRadius(n,rel,base) {
    if(n.type==='Star')return clamp(base*.048*Math.pow(rel,.40),14,base*.22);
    if(n.type==='Planet')return clamp(base*.016*Math.pow(rel,.50),7,base*.30);
    if(n.type==='Moon')return clamp(base*.008*Math.pow(rel,.62),3,base*.26);
    if(n.type==='JumpPoint')return clamp(base*.007*Math.pow(rel,.18),4,9);
    if(n.type==='Manmade'||n.type==='Manmade_VisibleOnInteraction')return clamp(base*.0075*Math.pow(rel,.32),4,base*.028);
    if(n.type==='LagrangePoint')return clamp(base*.0065*Math.pow(rel,.18),3.4,8);
    return clamp(base*.004*Math.pow(rel,.18),2.2,5);
  }
  // 17.0.6 性能：只描画与视口相交的那段圆弧。放大后轨道半径可达数千像素，
  // 整圆描边即使被裁剪也会让光栅化成本暴涨（EXE 明显卡顿），按可见角度分段描边即可。
  const ARC_MARGIN=12;
  function visibleArcRanges(cx,cy,rad){
    const x0=-ARC_MARGIN,y0=-ARC_MARGIN,x1=cw+ARC_MARGIN,y1=ch+ARC_MARGIN;
    if(cx-rad>x1||cx+rad<x0||cy-rad>y1||cy+rad<y0)return [];
    const angs=[];
    const add=a=>{angs.push(((a%(Math.PI*2))+Math.PI*2)%(Math.PI*2));};
    for(const X of [x0,x1]){
      const dx=X-cx,s=rad*rad-dx*dx;if(s<0)continue;
      const dy=Math.sqrt(s);add(Math.atan2(dy,dx));add(Math.atan2(-dy,dx));
    }
    for(const Y of [y0,y1]){
      const dy=Y-cy,s=rad*rad-dy*dy;if(s<0)continue;
      const dx=Math.sqrt(s);add(Math.atan2(dy,dx));add(Math.atan2(dy,-dx));
    }
    if(!angs.length){
      // 无交点：整圆在视口内，或视口完全落在圆内（圆本身不可见）
      const inside=(x,y)=>x>=x0&&x<=x1&&y>=y0&&y<=y1;
      if(inside(cx,cy)&&inside(cx+rad,cy)&&inside(cx-rad,cy)&&inside(cx,cy+rad)&&inside(cx,cy-rad))return [[0,Math.PI*2]];
      return [];
    }
    angs.sort((a,b)=>a-b);
    const out=[];
    for(let i=0;i<angs.length;i++){
      const a0=angs[i],a1=i+1<angs.length?angs[i+1]:angs[0]+Math.PI*2;
      if(a1-a0<1e-4)continue;
      const mid=(a0+a1)/2,px=cx+Math.cos(mid)*rad,py=cy+Math.sin(mid)*rad;
      if(px>=x0&&px<=x1&&py>=y0&&py<=y1)out.push([a0,a1]);
    }
    return out;
  }
  // APK StarMap.drawOrbits (2319-2359) visual params: planet rings 96+26k base / 206+22k arc
  // (w 1.35/1.7), moons 86+24k / 176+26k (w 1.15/1.45), Lagrange dashed 4/6 at 92 (w 1.2);
  // k=clamp((rel-1)/6,0,1); emphasis (selected or selected parent) lifts alphas to ≥176/226
  // and adds +0.9 width, colour flips to gold. The arc-hugging tick marks (±3px, alpha .46)
  // draw at 90° steps when the radius is ≥9. Large radii stay viewport-clipped (arc culling).
  function drawOrbitRing(ctx,cx,cy,rad,angle,hue,emphasis=false,force=false,kind='planet',rel=1) {
    if(!(rad>=1.2)||(!force&&rad>Math.max(cw,ch)*3.5))return;
    const ranges=visibleArcRanges(cx,cy,rad);
    if(!ranges.length)return;
    const k=clamp((rel-1)/6,0,1);
    let baseA,arcA,baseW,arcW;
    if(kind==='moon'){baseA=(86+24*k)/255;arcA=(176+26*k)/255;baseW=1.15;arcW=1.45;}
    else if(kind==='lag'){baseA=92/255;arcA=92/255;baseW=1.2;arcW=1.2;}
    else{baseA=(96+26*k)/255;arcA=(206+22*k)/255;baseW=1.35;arcW=1.7;}
    if(emphasis){baseA=Math.max(baseA,176/255);arcA=Math.max(arcA,226/255);baseW+=.9;arcW+=.9;}
    const col=emphasis?'#FFD27A':hue;
    for(const [s,e] of ranges){
      ctx.save();
      if(kind==='lag')ctx.setLineDash([4,6]);
      ctx.beginPath();ctx.arc(cx,cy,rad,s,e);ctx.strokeStyle=hexA(col,baseA);ctx.lineWidth=baseW;ctx.stroke();
      ctx.restore();
    }
    if(kind==='lag')return;
    const span=clamp(26/Math.max(rad,1),.12,.62);
    ctx.beginPath();ctx.arc(cx,cy,rad,angle-span,angle+span);
    ctx.strokeStyle=hexA(col,arcA);ctx.lineWidth=arcW;ctx.stroke();
    if(rad>=9&&rad<Math.max(cw,ch)*4){
      for(let kk=1;kk<=3;kk++){
        const a=angle+kk*Math.PI/2,r1=rad-3,r2=rad+3,px=cx+Math.cos(a)*rad,py=cy+Math.sin(a)*rad;
        if(px<-ARC_MARGIN||px>cw+ARC_MARGIN||py<-ARC_MARGIN||py>ch+ARC_MARGIN)continue;
        line(ctx,cx+Math.cos(a)*r1,cy+Math.sin(a)*r1,cx+Math.cos(a)*r2,cy+Math.sin(a)*r2,hexA(col,.46),1.1);
      }
    }
  }
  function drawSystem(ctx,p) {
    visibleList.length=0;
    const info=systemInfo(system);if(!info)return;
    const scl=scale();
    // 17.0.6-Alpha1261230_8（B 阶段）：APK bodyBase()=max(200,min(mapW,mapH))，其中 mapH =
    // DH-PANEL_TOP = 770 设计单位 → 宽屏下 base = 770·DK（此前误用整幅 min(cw,ch)，星体偏大）。
    const base=Math.max(200*DK(),Math.min(cw/DK(),770)*DK());
    const layout=new Map();
    // 17.0.6-Alpha1261230_8（B-1/B-3）：project 优先取 r9 缓存布局的屏幕位置（桶内冻结，
    // 与 APK pos() 一致）；未入布局的地点（无坐标等）退回真实投影。
    const worldOf=n=>layout.get(n?.id)||displayPos(n)||n;
    const project=n=>{
      const q=n?r9Screen.get(n.id):null;
      if(q)return {x:q[0],y:q[1]};
      const w=worldOf(n);
      return {x:cw*.5+(w.x-view.x)*scl,y:ch*.5+(w.y-view.y)*scl};
    };
    const onScreen=(x,y,m=0)=>x>=-m&&y>=-m&&x<=cw+m&&y<=ch+m;
    // 世界坐标（跃迁契约 from/to 的原始点）→ 屏幕。
    const projectW=wpt=>({x:cw*.5+(wpt.x-view.x)*scl,y:ch*.5+(wpt.y-view.y)*scl});
    const sysRoot=chart.systems.find(s=>s.name===system);
    const tm=themeMap(p),orbitHue=tm.orbit;
    const hue=sysRoot?bodyColor(sysRoot):systemHue(system);
    const rel=clamp(view.zoom/info.fit.zoom,.05,MAX_DETAIL_REL*1.15);
    const detail=rel>=STATION_LEVEL;
    const labelLift=rel>=STATION_LEVEL?clamp((rel-STATION_LEVEL)/(MAX_DETAIL_REL-STATION_LEVEL),0,1):0;
    ensureR9Layout(rel);
    const allNodes=chart.entries.filter(n=>systemOf(n)===system&&point(n));
    const plan=tripCached();
    const fd=details(focus),dd=details(destination),sd=details(start);
    const focusNodeId=fd?.entry?.id||fd?.n?.id||'';
    const destNodeId=dd?.entry?.id||dd?.n?.id||'';
    const startNodeId=sd?.entry?.id||sd?.n?.id||'';
    const hoverNodeId=hover?.tag?((details(hover.tag)?.entry?.id)||(hover.tag.kind==='node'?hover.tag.id:'')):'';
    const activeIds=new Set([focusNodeId,destNodeId,startNodeId].filter(Boolean));
    const routeIds=new Set();
    for(const leg of plan.legs||[]){if(leg.from?.id)routeIds.add(leg.from.id);if(leg.to?.id)routeIds.add(leg.to.id);}
    for(const n of plan.nodes||[])if(n?.id)routeIds.add(n.id);
    // R9: all markers/badges stay visible at every zoom; only ground sites are gated to
    // their focused planet/moon (or its planet detail layer). Names are handled separately.
    const pinfo=playerInfo();
    const exceptionIds=new Set([...activeIds,...routeIds]);
    if(hoverNodeId)exceptionIds.add(hoverNodeId);
    for(const tr of quantumRoutesCache){if(tr.start?.id)exceptionIds.add(tr.start.id);if(tr.dest?.id)exceptionIds.add(tr.dest.id);}
    const selfLoc=locationNode(me());if(selfLoc?.id)exceptionIds.add(selfLoc.id);
    for(const m of room()?.members||[]){const n=locationNode(m);if(n?.id)exceptionIds.add(n.id);}
    if(pinfo?.nodeId)exceptionIds.add(pinfo.nodeId);
    // Nearest celestial to the view centre drives the planet-detail ground layer (never body size).
    let subjectNode=null;
    {
      let best=Infinity;
      for(const n of chart.entries){
        const dp=displayPos(n);
        if(systemOf(n)!==system||!dp||!['Star','Planet','Moon'].includes(n.type))continue;
        const d=Math.hypot(dp.x-view.x,dp.y-view.y);if(d<best){best=d;subjectNode=n;}
      }
    }
    const groundAnchors=new Set();
    const fEntry=fd?.entry||fd?.n||null;
    if(fEntry){
      if(['Planet','Moon'].includes(fEntry.type))groundAnchors.add(fEntry.id);
      else if(GROUND_TYPES.has(fEntry.type)){const a=anchorFor(fEntry);if(a&&['Planet','Moon'].includes(a.type))groundAnchors.add(a.id);}
    }
    if(subjectNode&&['Planet','Moon'].includes(subjectNode.type)&&rel>=PLANET_LEVEL)groundAnchors.add(subjectNode.id);
    // R10: only the four major cities remain as ground markers, shown at every zoom.
    const groundAllowed=n=>isCity(n);
    // Cull off-screen nodes when zoomed so desktop EXE does not layout hundreds of invisible
    // ground facilities every frame. Keep a generous margin so labels/routes can bleed in.
    // 17.0.6-Alpha1261230_8：剔除口径与冻结布局一致（project 的 r9 缓存位置）。
    const rawOnScreen=n=>{const v=project(n);return v.x>-320&&v.x<cw+320&&v.y>-320&&v.y<ch+320;};
    const nodes=allNodes.filter(n=>!isRemovedGround(n)&&(isMapNode(n)||isCity(n)||(exceptionIds.has(n.id)&&!GROUND_TYPES.has(n.type)))
      &&(rel<8||isCity(n)||exceptionIds.has(n.id)||rawOnScreen(n)));
    // Non-city ground sites never draw as nodes; the local player's marker still uses the
    // telemetry coordinate directly when no catalog node is shown.
    const layoutExtra=[];
    if(pinfo?.nodeId){
      const pn=chart.nodes.get(pinfo.nodeId);
      if(pn&&GROUND_TYPES.has(pn.type)&&systemOf(pn)===system&&point(pn)&&!nodes.some(n=>n.id===pn.id))layoutExtra.push(pn);
    }
    // Orbit paths for planets and moons (drawn through the recorded parent→body vector,
    // so they scale and pan with the camera and highlight the arc where the body sits).
    // Celestial bodies first, then small facility/gate badges on top so nothing is
    // hidden behind a planet disc.
    const drawRank=n=>n.type==='Star'?0:(n.type==='Planet'||n.type==='Moon')?1:2;
    drawOrder.length=0;drawOrder.push(...nodes);
    drawOrder.sort((a,b)=>drawRank(a)-drawRank(b)||PRIORITY(b.type)-PRIORITY(a.type)||a.name.localeCompare(b.name));
    // route lines inside this system: R8 red (fuel estimate low) / blue (sufficient), with
    // weak glow and flow moving toward the destination.
    const qphase=performance.now()/1000;
    const routeHue=fuelHue(plan.fuel);
    for(const leg of plan.legs||[]){
      const a=leg.from,b=leg.to;if(!point(a)||!point(b))continue;
      if(systemOf(a)!==system||systemOf(b)!==system)continue;
      const va=project(a),vb=project(b),dist=Math.hypot(vb.x-va.x,vb.y-va.y);
      if(dist<3||dist>Math.max(cw,ch)*4)continue;
      drawFlowPath(ctx,[{x:va.x,y:va.y},{x:vb.x,y:vb.y}],qphase,routeHue,{width:2.35,speed:1.35,glow:44,weak:false});
      if(DIAG)routeDebug.push({kind:'manual',leg:leg.kind,role:leg.role||'',color:routeHue,width:2.35,glow:44,speed:1.35,weak:false,
        fuel:plan.fuel?{known:plan.fuel.known,enough:plan.fuel.enough,fuelPct:plan.fuel.fuelPct,rangeM:plan.fuel.rangeM,distanceM:plan.fuel.distanceM}:null});
    }
    // Automatic local/squad quantum routes: show the part of each route that touches
    // the current system, with weak blue flow and ETA pills. Overlapping corridors are
    // merged per direction: same-direction tracks share one line with a count badge (n≥2)
    // and grow thicker/faster with n; opposing tracks become up to two slight curves.
    const qOverlays=[],qtracks=[];
    for(const tr of quantumRoutesCache){
      const segs=[];
      const addSeg=(a,b)=>{
        if(!a||!b||!point(a)||!point(b))return;
        if(systemOf(a)!==system&&systemOf(b)!==system)return;
        segs.push({from:a,to:b,pa:project(a),pb:project(b)});
      };
      if(tr.legs&&tr.legs.length)for(const leg of tr.legs)addSeg(leg.from,leg.to);
      else if(tr.fromPt&&tr.toPt&&(tr.fromPt.system===system||tr.toPt.system===system)){
        // T13：契约给了原始出发点/目的地（无可解析节点）时直接连真实点。
        segs.push({from:{id:tr.id+':f'},to:{id:tr.id+':t'},pa:projectW(tr.fromPt),pb:projectW(tr.toPt)});
      }
      if(!segs.length)continue;
      qtracks.push({tr,segs});
      let best=-1,bp=null,bothOn=false;
      for(const s of segs){
        const onA=onScreen(s.pa.x,s.pa.y,0),onB=onScreen(s.pb.x,s.pb.y,0);
        if(!onA&&!onB)continue;
        const d=Math.hypot(s.pb.x-s.pa.x,s.pb.y-s.pa.y);
        const score=(onA&&onB?1e9:0)+d;
        if(score>best){best=score;bp=s;bothOn=onA&&onB;}
      }
      let etaPos=null;
      if(bp){
        const mid={x:(bp.pa.x+bp.pb.x)/2,y:(bp.pa.y+bp.pb.y)/2};
        if(bothOn&&onScreen(mid.x,mid.y,10))etaPos=mid;
        else{
          const onA=onScreen(bp.pa.x,bp.pa.y,0),st=onA?bp.pa:bp.pb,en=onA?bp.pb:bp.pa;
          const len=Math.hypot(en.x-st.x,en.y-st.y)||1,adv=Math.min(len*.25,90);
          etaPos={x:clamp(st.x+(en.x-st.x)/len*adv,90,cw-90),y:clamp(st.y+(en.y-st.y)/len*adv,80,ch-60)};
        }
      }else if(tr.fromPt&&tr.fromPt.system===system){const p=projectW(tr.fromPt);etaPos={x:p.x+24,y:p.y+26};}
      else if(tr.toPt&&tr.toPt.system===system){const p=projectW(tr.toPt);etaPos={x:p.x+24,y:p.y+26};}
      qOverlays.push({tr,etaPos});
    }
    const corridors=new Map();
    for(const {tr,segs} of qtracks){
      for(const s of segs){
        const aId=s.from?.id,bId=s.to?.id;
        if(!aId||!bId||aId===bId)continue;
        const key=[aId,bId].sort().join('|'),dirKey=aId+'>'+bId;
        if(!corridors.has(key))corridors.set(key,new Map());
        const dirs=corridors.get(key);
        if(!dirs.has(dirKey))dirs.set(dirKey,{aId,bId,pa:s.pa,pb:s.pb,tracks:new Set()});
        dirs.get(dirKey).tracks.add(tr.id);
      }
    }
    for(const dirs of corridors.values()){
      const list=[...dirs.values()],opposing=list.length>1;
      for(const d of list){
        const n=Math.max(1,d.tracks.size);
        const w=2.0+.6*(n-1),glow=40+14*(n-1),speed=1+.4*(n-1);
        const len=Math.hypot(d.pb.x-d.pa.x,d.pb.y-d.pa.y);
        const pts=opposing?quadPoints(d.pa,d.pb,Math.min(48,len*.18)):[{x:d.pa.x,y:d.pa.y},{x:d.pb.x,y:d.pb.y}];
        const rep=qtracks.find(t=>d.tracks.has(t.tr.id));
        drawFlowPath(ctx,pts,qphase,QT_BLUE,{width:w,speed,glow,weak:true,count:n});
        if(DIAG)routeDebug.push({kind:'quantum',corridor:[d.aId,d.bId],dir:d.aId+'>'+d.bId,opposing,n,width:w,glow,speed,weak:true,
          curve:opposing?Math.min(48,len*.18):0,badge:n>=2,color:QT_BLUE});
        if(n>=2){
          const mid=pts[Math.floor(pts.length/2)];
          drawCountBadge(ctx,mid.x,mid.y,n);
        }
      }
    }
    // 17.0.6-Alpha1261230_8（T13）：前两次跃迁路径线（本机 + 小队成员互见）——暗红虚线
    // #8A2A2A、线宽 1.5、透明度 .85，线中点小标签「跃迁路径线」（成员线带成员 ID）。
    // 数据来自 ship.routeHistory 契约；缺字段整条不画（防御）。
    {
      const histLabel=(x,y,text)=>{
        let t=String(text||'');if(!t)return;
        const fs=10.5,family='"Microsoft YaHei","PingFang SC",system-ui,sans-serif';
        ctx.save();
        ctx.font='600 '+fs+'px '+family;
        t=clip(t,26);
        const tw=Math.ceil(ctx.measureText(t).width)+12,th=fs+8;
        const px=clamp(x-tw/2,6,Math.max(6,cw-tw-6)),py=clamp(y-th/2,6,Math.max(6,ch-th-6));
        ctx.beginPath();if(ctx.roundRect)ctx.roundRect(px,py,tw,th,4.5);else ctx.rect(px,py,tw,th);
        ctx.fillStyle=hexA(bgTheme&&bgTheme.bg?bgTheme.bg:'#050D18',.9);ctx.fill();
        ctx.strokeStyle=hexA('#C46A6A',.75);ctx.lineWidth=.9;ctx.stroke();
        ctx.textAlign='left';ctx.textBaseline='alphabetic';
        ctx.fillStyle='#E8C0B8';ctx.fillText(t,px+6,py+fs+2);
        ctx.restore();
      };
      const drawHist=(from,to,label)=>{
        if(from.system!==system&&to.system!==system)return;
        const a=projectW(from),b=projectW(to);
        if(!onScreen(a.x,a.y,40)&&!onScreen(b.x,b.y,40))return;
        ctx.save();
        ctx.setLineDash([7,6]);
        ctx.strokeStyle=hexA('#8A2A2A',.85);ctx.lineWidth=1.5;ctx.lineCap='round';
        ctx.beginPath();ctx.moveTo(a.x,a.y);ctx.lineTo(b.x,b.y);ctx.stroke();
        ctx.setLineDash([]);
        ctx.restore();
        histLabel((a.x+b.x)*.5,(a.y+b.y)*.5,label);
      };
      const selfRec=me();
      for(const h of routeHistoryOf(selfRec))drawHist(h.from,h.to,w('跃迁路径线','Jump path'));
      for(const m of room()?.members||[]){
        if(!m||m.id===selfRec?.id)continue;
        for(const h of routeHistoryOf(m))drawHist(h.from,h.to,clip(nameOf(m),14)+' · '+w('跃迁路径线','Jump path'));
      }
    }
    const starNode=chart.systems.find(s=>s.name===system);
    const starPos=starNode&&point(starNode)?project(starNode):null;
    const specs=specBuf;specs.length=0;const occupied=hudBoxes();
    const focusCelestial=!!(subjectNode&&['Planet','Moon'].includes(subjectNode.type)&&rel>=PLANET_LEVEL);
    // R9 unified body scale (shared with android-map): ALL moons equal, ALL planets (incl. gas
    // giants) = 2×moon, ALL stars = 2×planet (4×moon). No subject/context/selection-dependent
    // radius. Caps are radii: @base=1000 (1600×1000) highest zoom → moon 22.5 / planet 45 / star 90px.
    const moonR=clamp(base*BODY_MOON_COEF*Math.pow(clamp(rel,.05,MAX_DETAIL_REL),BODY_MOON_EXP),2.2,base*BODY_MOON_MAX);
    const planetR=Math.min(base*BODY_MOON_MAX*BODY_PLANET_FACTOR,moonR*BODY_PLANET_FACTOR);
    const starR=Math.min(base*BODY_MOON_MAX*BODY_STAR_FACTOR,moonR*BODY_STAR_FACTOR);
    const radiusFor=n=>n.type==='Star'?starR:n.type==='Planet'?planetR:n.type==='Moon'?moonR:0;
    const labelFontFor=(n,rl)=>{
      // 17.0.6-Alpha1261230_8（B 阶段）：字号照抄 APK labelSizeFor（1191-1207）× DK；compact =
      // rel<16。选中态只变金色，不改字号（APK 口径）。
      const K2=DK(),compact=rl<STATION_LEVEL;
      let v;
      switch(n.type){
        case 'Star':v=compact?15.5:17;break;
        case 'Planet':v=compact?13.5:14.5;break;
        case 'Moon':v=compact?10:11.5;break;
        case 'JumpPoint':case 'Manmade':v=compact?10:11;break;
        case 'Manmade_VisibleOnInteraction':v=compact?9.6:10.8;break;
        case 'LagrangePoint':v=compact?10:10.8;break;
        case 'LandingZone':v=compact?10:12;break;
        default:v=compact?9.8:10.8;
      }
      return Math.round(v*K2*10)/10;
    };
    const isMinorName=n=>{
      if(['Star','Manmade_VisibleOnInteraction','LagrangePoint','JumpPoint','Planet','Moon'].includes(n.type))return false;
      return n.type==='Manmade'&&/comm\s*array|通讯矩阵|通信矩阵|通讯阵列|通信阵列|commarray|comm-array/i.test(String(n.name||'')+' '+(n.zh||''));
    };
    const markerSizeFor=n=>{
      if(['Star','Planet','Moon'].includes(n.type))return radiusFor(n);
      // 17.0.6-Alpha1261230_8：APK symbolRadiusPx（2594-2605）× DK——地面点 5 / 5.2+.8·lift，
      // 其余徽标（站点/跳跃门/拉格朗日）6.5 / 9.5+1.5·lift。
      if(GROUND_TYPES.has(n.type))return (detail?5.2+.8*labelLift:5)*DK();
      return (detail?9.5+1.5*labelLift:6.5)*DK();
    };
    const layoutSet=nodes.concat(layoutExtra);
    // 布局本体已在 ensureR9Layout（B-1/B-3）按 APK 口径求出；这里只把世界坐标同步给
    // worldOf（本机标记等用），并在 ?debug=1 时输出诊断序列（热路径零分配）。
    for(const [id,q] of r9Screen)layout.set(id,{x:q[2],y:q[3]});
    if(DIAG){
      layoutNodes.length=0;
      for(const n of layoutSet){
        const v=project(n);
        layoutNodes.push({id:n.id,name:n.name,type:n.type,system,world:{x:+worldOf(n).x.toFixed(8),y:+worldOf(n).y.toFixed(8)},screen:{x:+v.x.toFixed(2),y:+v.y.toFixed(2)},r:+markerSizeFor(n).toFixed(2)});
      }
    }
    // R9 star-centred planet orbits and real parent→body orbits are drawn at EVERY zoom level
    // (including focused planet/moon and 220×), clipped to the viewport instead of being skipped
    // when their radius exceeds the canvas. The star's orbit arc through the focused planet
    // therefore always remains visible.
    {
      ctx.save();ctx.beginPath();ctx.rect(0,0,cw,ch);ctx.clip();
      const sv=starPos||(starNode?project(starNode):null);
      if(starNode&&sv){
        for(const n of chart.entries){
          if(systemOf(n)!==system||n.type!=='Planet'||!point(n))continue;
          const b=project(n);const rad=Math.hypot(b.x-sv.x,b.y-sv.y);if(rad<1.2)continue;
          const active=n.id===focusNodeId||n.id===destNodeId||n.id===startNodeId||n.id===hoverNodeId;
          drawOrbitRing(ctx,sv.x,sv.y,rad,Math.atan2(b.y-sv.y,b.x-sv.x),active?'#FFE3A8':orbitHue,active,true,'planet',rel);
          if(DIAG)orbitDebug.push({kind:'star',to:n.id,name:n.name,rad:+rad.toFixed(1),active});
        }
      }
      for(const n of nodes){
        if(n.type!=='Planet'&&n.type!=='Moon'&&n.type!=='LagrangePoint')continue;
        const par=chart.nodes.get(n.parent);if(!par||!r9Screen.has(n.id)||!r9Screen.has(par.id))continue;
        if(par.type==='Star'&&n.type!=='LagrangePoint')continue; // star-centred orbit already drawn above
        const a=project(par),b=project(n),rad=Math.hypot(a.x-b.x,a.y-b.y);if(rad<1.2)continue;
        const active=n.id===focusNodeId||n.id===destNodeId||n.id===startNodeId||n.id===hoverNodeId;
        const kind=n.type==='Moon'?'moon':n.type==='LagrangePoint'?'lag':'planet';
        drawOrbitRing(ctx,a.x,a.y,rad,Math.atan2(b.y-a.y,b.x-a.x),active?'#FFE3A8':orbitHue,active,true,kind,rel);
        if(DIAG)orbitDebug.push({kind:'parent',to:n.id,name:n.name,rad:+rad.toFixed(1),active});
      }
      ctx.restore();
    }
    const nowMs=performance.now();
    for(const n of drawOrder){
      const v=project(n);if(!onScreen(v.x,v.y,70))continue;
      const celestial=n.type==='Star'||n.type==='Planet'||n.type==='Moon';
      const isGate=isGateNode(n);
      const isTarget=n.id===destNodeId,isStart=n.id===startNodeId,isFocus=n.id===focusNodeId;
      const hovered=n.id===hoverNodeId;
      const active=isTarget||isStart||isFocus||hovered;
      // R9 unified radii (Star = 4×moon, Planet = 2×moon, Moon = moon) or compact marker size.
      // Selection/focus/double-click NEVER changes any radius.
      const r=markerSizeFor(n);
      if(n.type==='Star'){
        drawStarLook(ctx,v.x,v.y,r,n,nowMs);
      }else if(n.type==='Planet'||n.type==='Moon'){
        drawBody(ctx,v.x,v.y,r,n);
      }else if(isGate||FACILITY_TYPES.has(n.type)){
        drawFacilityBadge(ctx,v.x,v.y,n,r,active);
      }else{
        ctx.beginPath();ctx.arc(v.x,v.y,r,0,Math.PI*2);ctx.fillStyle=hexA('#9fd8ff',active?.9:.55);ctx.fill();
      }
      // Indicator ring around every celestial body（APK drawCelestial 2742-2757 的参数）：
      // ringCol = mix(hue, CREAM, .28)，基础环 alpha 106/198 w1.35/2.0；亮弧 -124°..68°
      // （mix(hue,CREAM,.42) alpha 210/236 w1.6/2.2）；四个 ±2.5 刻度 alpha 124。
      if(celestial){
        const ringR=n.type==='Star'?r*1.3+8:n.type==='Planet'?r+6:r+4.2;
        const ringHue=mixHex6(n.type==='Star'?hue:bodyColor(n),'#F5EFE0',.28);
        ctx.beginPath();ctx.arc(v.x,v.y,ringR,0,Math.PI*2);
        ctx.strokeStyle=hexA(ringHue,active?198/255:106/255);ctx.lineWidth=active?2:1.35;ctx.stroke();
        ctx.beginPath();ctx.arc(v.x,v.y,ringR,-124*Math.PI/180,(-124+68)*Math.PI/180);
        ctx.strokeStyle=hexA(mixHex6(n.type==='Star'?hue:bodyColor(n),'#F5EFE0',.42),active?236/255:210/255);
        ctx.lineWidth=active?2.2:1.6;ctx.stroke();
        if(r>=8){
          for(const a of [0,Math.PI/2,Math.PI,3*Math.PI/2]){
            const r1=ringR-2.5,r2=ringR+2.5;
            line(ctx,v.x+Math.cos(a)*r1,v.y+Math.sin(a)*r1,v.x+Math.cos(a)*r2,v.y+Math.sin(a)*r2,hexA(ringHue,124/255),1.1);
          }
        }
        // 选中金环（APK target 高亮 2346-2359）：pr = r+8+2.4·sin(t/430)，双环 GOLD@235/@72。
        if(active){
          const col=(isFocus||isTarget||hovered)?'#FFD27A':isStart?'#bfe9ff':'#FFD27A';
          const pr=r+8+2.4*(.5+.5*Math.sin(nowMs/430));
          ctx.save();
          ctx.beginPath();ctx.arc(v.x,v.y,pr+4,0,Math.PI*2);ctx.strokeStyle=hexA(col,235/255);ctx.lineWidth=2.4;ctx.stroke();
          ctx.beginPath();ctx.arc(v.x,v.y,pr+10,0,Math.PI*2);ctx.strokeStyle=hexA(col,72/255);ctx.lineWidth=1.4;ctx.stroke();
          ctx.restore();
        }
      }
      const hitR=celestial?Math.max(r,8):Math.max(r+4,10);
      const boxR=r+(celestial?2:4);
      occupied.push([v.x-boxR-1,v.y-boxR-1,v.x+boxR+1,v.y+boxR+1]);
      let hitPriority=(CANDIDATE_PRIORITY[n.type]??7);
      if(isTarget)hitPriority=-8;else if(isStart)hitPriority=-7;else if(isFocus)hitPriority=-6;else if(hovered)hitPriority=-5;
      visibleList.push({tag:obj(n),n,x:v.x,y:v.y,r:hitR,priority:hitPriority,kind:'node'});
      const labelPriority=isTarget?-8:isStart?-7:isFocus?-6:hovered?-5:(CANDIDATE_PRIORITY[n.type]??7);
      const mapLabel=isMapNode(n)||isCity(n);
      // Names follow the zoom-relative scale threshold: minor places (Comm Arrays) are
      // hidden below 3.5× fit unless selected/active; everything else keeps its label.
      const minorHidden=isMinorName(n)&&rel<SMALL_LABEL_MIN_REL&&labelPriority>0;
      const showLabel=(mapLabel||labelPriority<=0)&&!minorHidden;
      if(showLabel){
        const fs=labelFontFor(n,rel);
        const selectedLabel=isFocus||isTarget||hovered;
        const labelHue=isCity(n)?'#FFD27A':selectedLabel?'#FFD27A':isStart?'#bfe9ff':'#e6f2ff';
        const labelSize=celestial?(n.type==='Star'?r*1.3+4:n.type==='Planet'?r+5:n.type==='Moon'?r+4:r):r+4;
        const np=namePair(n);
        const order=isCity(n)?-0.5:(GROUND_TYPES.has(n.type)?(n.type==='LandingZone'?1.5:Math.min(6,PRIORITY(n.type)??7)):(CANDIDATE_PRIORITY[n.type]??7));
        specs.push({x:v.x,y:v.y,size:labelSize,title:name(n),cn:np.zh,en:np.en,priority:labelPriority,order,font:fs,hue:labelHue,tag:obj(n),active:selectedLabel||isStart,mandatory:mapLabel});
      }
    }
    // crew positions (location nodes only, never fabricated coordinates). The local player is
    // drawn separately from the inferred player tracker below (exact/QT/interrupted/fallback).
    // 17.0.6-Alpha1261230_8（11b）：成员 = 光点 + 常显 ID 小标签（颜色 = 成员报警色 tone()），
    // 同地点成员用 crowd 偏移 + ID 标签竖向避让。
    {
      const crowd=new Map();
      const idUsed=[];
      for(const m of (room()?.members||[]).filter(m=>m.id!==me()?.id)){
        const d=details(slot('member',m.id));if(!d?.p)continue;
        if(d.n&&systemOf(d.n)!==system)continue;
        if(!d.n&&okPos(d.p)&&inferSystem(d.p)!==system)continue;
        const v=d.n?project(d.n):project(d.p);if(!onScreen(v.x,v.y,20))continue;
        const nodeKey=d.n?.id||'';
        const off=crowd.get(nodeKey)||0;crowd.set(nodeKey,off+1);
        const col=d.stale?'#9dacc0':d.r?'#ff8a93':rgbaInt(tone(m));
        const rr=10;
        drawMemberPin(ctx,v.x,v.y,col,off,hover?.tag?.kind==='member'&&hover.tag.id===m.id,nowMs,nameOf(m),idUsed);
        visibleList.push({tag:d.tag,x:v.x,y:v.y,r:rr+2,priority:-10,kind:'member'});
        occupied.push([v.x-rr-2,v.y-rr-2,v.x+rr+2,v.y+rr+2]);
      }
    }
    for(const r of rescues()){
      const d=details(slot('rescue',r.id));if(!d?.p)continue;
      if(d.n&&systemOf(d.n)!==system)continue;
      const v=project(d.p);if(!onScreen(v.x,v.y,20))continue;
      const col='#ff8a93',rr=11;
      ctx.beginPath();ctx.arc(v.x,v.y,rr,'#091929');ctx.fillStyle='#091929';ctx.fill();ctx.strokeStyle=col;ctx.lineWidth=1.6;ctx.stroke();
      line(ctx,v.x-5,v.y,v.x+5,v.y,col,2.6);line(ctx,v.x,v.y-5,v.x,v.y+5,col,2.6);
      visibleList.push({tag:d.tag,x:v.x,y:v.y,r:rr+2,priority:-11,kind:'rescue'});
      occupied.push([v.x-rr-2,v.y-rr-2,v.x+rr+2,v.y+rr+2]);
      specs.push({x:v.x,y:v.y,size:rr,title:'SOS · '+clip(d.title,22),priority:-11,order:-11,font:12,hue:col,tag:d.tag,active:true});
    }
    // T15：标记点（含小队/队友标记）已移除，星图上不再绘制任何标记图钉。
    for(const [id,mk] of []){
      const d=details(slot('mark',id));if(!d?.p)continue;
      if((d.system||'')!==system)continue;
      const v=project(d.p);if(!onScreen(v.x,v.y,20))continue;
      const col=d.squad?'#ffc768':rgbaInt(p.mint||0x8be0f4);
      const selected=same(focus,d.tag)||same(destination,d.tag)||same(start,d.tag)||(hover?.tag&&same(hover.tag,d.tag));
      ctx.beginPath();ctx.moveTo(v.x,v.y+8);ctx.lineTo(v.x,v.y-8);ctx.lineTo(v.x+10,v.y-3.5);ctx.lineTo(v.x,v.y);
      ctx.strokeStyle=col;ctx.lineWidth=2;ctx.stroke();
      if(selected){ctx.beginPath();ctx.arc(v.x+2,v.y-2,15,0,Math.PI*2);ctx.strokeStyle='rgba(255,210,122,.22)';ctx.lineWidth=4;ctx.stroke();ctx.beginPath();ctx.arc(v.x+2,v.y-2,15,0,Math.PI*2);ctx.strokeStyle='#FFD27A';ctx.lineWidth=1.8;ctx.stroke();}
      visibleList.push({tag:d.tag,x:v.x,y:v.y,r:12,priority:-9,kind:'mark'});
      occupied.push([v.x-12,v.y-12,v.x+12,v.y+12]);
      specs.push({x:v.x,y:v.y,size:10,title:(d.squad?w('小队 · ','Squad · '):'')+clip(d.title,22),priority:-9,order:-9,font:12,hue:selected?'#FFD27A':col,tag:d.tag,active:true});
    }
    // Teammate-shared markers: gold pin with a small crew dot; same interaction as local marks.
    for(const peer of []){
      const d=details(slot('mark',peer.id));if(!d?.p)continue;
      if((d.system||'')!==system)continue;
      const v=project(d.p);if(!onScreen(v.x,v.y,20))continue;
      const col='#ffc768';
      const selected=same(focus,d.tag)||same(destination,d.tag)||same(start,d.tag)||(hover?.tag&&same(hover.tag,d.tag));
      ctx.beginPath();ctx.moveTo(v.x,v.y+8);ctx.lineTo(v.x,v.y-8);ctx.lineTo(v.x+10,v.y-3.5);ctx.lineTo(v.x,v.y);
      ctx.strokeStyle=col;ctx.lineWidth=2;ctx.stroke();
      ctx.beginPath();ctx.arc(v.x-4,v.y-12,2.6,0,Math.PI*2);ctx.fillStyle=col;ctx.fill();
      if(selected){ctx.beginPath();ctx.arc(v.x+2,v.y-2,16,0,Math.PI*2);ctx.strokeStyle='rgba(255,210,122,.22)';ctx.lineWidth=4;ctx.stroke();ctx.beginPath();ctx.arc(v.x+2,v.y-2,16,0,Math.PI*2);ctx.strokeStyle='#FFD27A';ctx.lineWidth=1.8;ctx.stroke();}
      visibleList.push({tag:d.tag,x:v.x,y:v.y,r:12,priority:-9,kind:'mark'});
      occupied.push([v.x-14,v.y-16,v.x+12,v.y+12]);
      specs.push({x:v.x,y:v.y,size:10,title:w('队友 · ','Crew · ')+clip(d.title,22),priority:-9,order:-9,font:12,hue:selected?'#FFD27A':col,tag:d.tag,active:true});
    }
    drawLabels(ctx,specs,occupied,groundAnchors.size>0);
    // R9: local player marker comes from the same inferred tracker as "My location" —
    // exact node coordinate when docked/landed (never forced to the star), interpolated in
    // QT, frozen at the interruption point. 17.0.6-Alpha1261230_8（11b）：光点 + 常显 ID
    // （本机 = 主色 mint；跃迁中 ID 行附 ETA，T11 口径），不再画蓝黑同心圆标。
    {
      const pl=playerInfo();
      if(pl&&pl.system===system&&finite(pl.x)&&finite(pl.y)){
        let wp=pl.nodeId&&layout.has(pl.nodeId)?layout.get(pl.nodeId):null;
        if(!wp)wp={x:pl.x,y:pl.y};
        const sx=cw*.5+(wp.x-view.x)*scl,sy=ch*.5+(wp.y-view.y)*scl;
        if(onScreen(sx,sy,30)){
          const mint=toHex6((args.palette()||{}).mint)||QT_BLUE_HI;
          const col=pl.kind==='travel'?QT_BLUE_HI:pl.kind==='interrupted'?'#FFB24A':mint;
          drawPlayerDot(ctx,sx,sy,col,nowMs);
          drawDotIdChip(ctx,sx+6,sy-8,playerStatusText(pl),null);
          // R9 玩家光晕（APK 2337-2345）：随状态色的双圈呼吸环。
          const pr=10+6+2*(.5+.5*Math.sin(nowMs/520));
          ctx.beginPath();ctx.arc(sx,sy,pr+4,0,Math.PI*2);ctx.strokeStyle=hexA(col,220/255);ctx.lineWidth=2.2;ctx.stroke();
          ctx.beginPath();ctx.arc(sx,sy,pr+9,0,Math.PI*2);ctx.strokeStyle=hexA(col,70/255);ctx.lineWidth=1.2;ctx.stroke();
        }
      }
    }
    // Progress dots on the member quantum lines (requirement 7): the member's current
    // position interpolated along start→destination from remaining/total or spool ratio.
    for(const {tr} of qtracks){
      const prog=trackProgress(tr);
      if(prog==null)continue;
      const a=tr.fromPt&&tr.fromPt.system===system?projectW(tr.fromPt):null;
      const b=tr.toPt&&tr.toPt.system===system?projectW(tr.toPt):null;
      if(!a||!b)continue;
      const x=a.x+(b.x-a.x)*prog,y=a.y+(b.y-a.y)*prog;
      if(!onScreen(x,y,20))continue;
      drawMemberMini(ctx,x,y);
    }
    // ETA chips for auto routes (APK drawQuantumRouteChipsSystem 3734-3761): "ID · ETA mm:ss"
    // chip per route, stacked vertically against `chipUsed` when they collide.
    {
      const chipUsed=[];
      for(const o of qOverlays){
        if(!o.etaPos)continue;
        drawQuantumChip(ctx,o.etaPos.x,o.etaPos.y,o.tr.label,quantumEtaFor(o.tr.id,o.tr.etaSrc),o.tr.self,chipUsed);
      }
    }
  }
  function hitSystem(pt) {
    const lbl=labelHits.find(b=>pt.x>=b.left&&pt.x<=b.right&&pt.y>=b.top&&pt.y<=b.bottom);
    if(lbl)return {tag:lbl.tag,x:pt.x,y:pt.y};
    const hits=visibleList.filter(q=>Math.hypot(q.x-pt.x,q.y-pt.y)<Math.max(q.r+6,12))
      .sort((a,b)=>a.priority-b.priority||Math.hypot(a.x-pt.x,a.y-pt.y)-Math.hypot(b.x-pt.x,b.y-pt.y));
    return hits[0]?{tag:hits[0].tag,x:hits[0].x,y:hits[0].y}:null;
  }

  function pickAt(pt) {
    if(dropMode){placeFreeMarker(pt);return null;}
    if(mode==='galaxy'){
      const hit=hitGalaxy(pt);if(!hit)return null;
      // Clicking a galaxy enters the system view (single click, no extra locate).
      enterSystem(hit.sys);return null;
    }
    if(mode==='system'){
      const hit=hitSystem(pt);if(!hit)return null;
      goTarget(hit.tag);
      return {tag:hit.tag,mode:'system'};
    }
    return null;
  }
  function hoverAt(pt) {
    let next=null;
    if(dropMode)next=null;
    else if(mode==='galaxy'){
      const h=hitGalaxy(pt);if(h)next={tag:h.tag,x:h.x,y:h.y};
    }else if(mode==='system'){
      const h=hitSystem(pt);if(h)next=h;
    }
    const sameHover=(a,b)=>!!a&&!!b&&same(a.tag,b.tag);
    if(!sameHover(hover,next)){
      hover=next;field.classList.toggle('hot',!!hover);invalidate();
    }
  }

  // ---- rendering entry -----------------------------------------------------------------------
  function invalidate() {
    dirty=true;
    if(!raf&&enabled&&alive)raf=requestAnimationFrame(()=>{raf=0;if(dirty&&alive&&enabled&&cw&&ch)draw();});
  }
  function applyThemeSurface(p) {
    const tm=themeMap(p);
    if(tm.bg!==themeKey){
      themeKey=tm.bg;
      el.style.backgroundColor=tm.bg;
      const space=el.querySelector('.st-space');if(space){space.style.backgroundColor=tm.bg;space.style.backgroundImage='none';}
      if(field)field.style.backgroundColor=tm.bg;
    }
    // 17.0.6-Alpha1261230_8（T03/T14）：注入样式的取色变量。面板底 = 当前地图底色（含星系
    // tint）掺 accent 7% @242（APK floatPanel 4618），缩放键底 = 地图底色掺 PANEL2 16% @236
    // （drawZoomKey 2576）。全部随主题/星系实时刷新。
    const bgNow=bgTheme&&bgTheme.bg?bgTheme.bg:tm.bg;
    const mint=toHex6(p?.mint)||'#6EC8FF';
    const panel2=toHex6(p?.panel2)||toHex6(p?.panel)||'#16283C';
    const cream=toHex6(p?.cream)||'#F5EFE0';
    const dim=toHex6(p?.dim)||'#8FA3B8';
    const line2=toHex6(p?.line2)||'#5A7288';
    const key2=[bgNow,mint,panel2,cream,dim,line2].join('|');
    if(key2!==surfaceVarKey){
      surfaceVarKey=key2;
      const pb=mixHex6(bgNow,mint,.07);
      const pn=parseInt(pb.slice(1),16);
      const zb=mixHex6(bgNow,panel2,.16);
      const zn=parseInt(zb.slice(1),16);
      el.style.setProperty('--st-panel-bg','rgba('+((pn>>16)&255)+','+((pn>>8)&255)+','+(pn&255)+',.949)');
      el.style.setProperty('--st-zoom-bg','rgba('+((zn>>16)&255)+','+((zn>>8)&255)+','+(zn&255)+',.925)');
      el.style.setProperty('--st-search-bg',hexA(mixHex6(bgNow,panel2,.22),248/255));
      el.style.setProperty('--st-map-bg',bgNow);
      el.style.setProperty('--st-accent',mint);
      el.style.setProperty('--st-cream',cream);
      el.style.setProperty('--st-dim',dim);
      el.style.setProperty('--st-line2',hexA(line2,.88));
    }
    return tm;
  }
  // Very low-cost ambient flow: two wide, soft theme-coloured bands drifting along x
  // (24s/31s cycles) plus a faint radial breath. It sits below every map element and
  // never captures pointer input; opacity stays around 5–7% for readability.
  // 17.0.6 性能：整幅背景（径向渐变 + 两条漂移光带）改为离屏缓存，每 ~180ms 刷新一次，
  // 每帧只做一次位图贴图，避免在 WebView2 里每帧重算三次全画布渐变填充。
  let bgCache=null,bgAt=-1e9,bgKey='';
  // 17.0.6 性能：自适应分辨率缩放（1=基准上限；连续帧率不足时下调，恢复后缓慢回升）。
  let dprScale=1,dprAdaptAt=0,dprEma=16.7,dprSlow=0,lastDrawAt=0;
  function paintBackdrop(c,w,h,now) {
    const tm=bgTheme;
    c.fillStyle=tm.bg;c.fillRect(0,0,w,h);
    const breath=.5+.5*Math.sin(now*.00021);
    const rg=c.createRadialGradient(w*.5,h*.42,0,w*.5,h*.42,Math.max(w,h)*.74);
    rg.addColorStop(0,hexA(tm.orbit,.042+.016*breath));
    rg.addColorStop(.58,hexA(tm.orbit,.018+.008*breath));
    rg.addColorStop(1,hexA(tm.orbit,0));
    c.fillStyle=rg;c.fillRect(0,0,w,h);
    const bands=[{period:24000,offset:0,width:.46,alpha:.072},{period:31000,offset:.43,width:.38,alpha:.052}];
    for(const b of bands){
      const t=((now+b.offset*b.period)%b.period)/b.period; // 0..1, seamless loop
      const cx=(t*1.5-.25)*w;
      const bw=Math.max(w*b.width,420);
      const lg=c.createLinearGradient(cx-bw/2,0,cx+bw/2,0);
      lg.addColorStop(0,hexA(tm.band,0));
      lg.addColorStop(.5,hexA(tm.orbit,b.alpha));
      lg.addColorStop(1,hexA(tm.band,0));
      c.fillStyle=lg;c.fillRect(cx-bw/2,0,bw,h);
    }
  }
  // T16：星系背景 = 主页面主题色的深色 + 星系色相倾向（尼克斯深青 / 派罗暗橙 / 斯坦顿深蓝）。
  // 只作用于星系视图；银河总览仍用纯主题深色。与 Android StarMap.mapBgColor 同公式：
  // tint 与主题深色按 .62 混合后逐通道钳到 68（StarMap.java:1544-1548）。
  const SYS_BG_TINT={Nyx:'#0F4E52',Pyro:'#5A2E10',Stanton:'#12325E'};
  // 17.0.6-Alpha1261230_8（T14）：初值取 APK mapBgColor 默认主题的结果 mix(#050D18,MINT,.10)
  // ≈ #0F202F（而非旧的主题 bg #0D1B29），首帧起与 APK 同底色。
  let bgTheme={bg:'#0F202F',orbit:'#92D6FF',band:'#6EC8FF'};
  function drawBackdrop(ctx,p,now) {
    bgTheme=themeMap(p);
    const sysTint=(mode==='system'&&system&&SYS_BG_TINT[system])||'';
    if(sysTint)bgTheme={...bgTheme,bg:chanMin(mixHex6(bgTheme.bg,sysTint,.62),68,68,68)};
    const pw=field.width,ph=field.height;
    const key=[pw,ph,bgTheme.bg,bgTheme.orbit,bgTheme.band].join('|');
    if(!bgCache)bgCache=document.createElement('canvas');
    const stale=key!==bgKey||now-bgAt>180;
    if(stale){
      if(bgCache.width!==pw||bgCache.height!==ph){bgCache.width=pw;bgCache.height=ph;}
      const c=bgCache.getContext('2d');
      c.setTransform(dpr,0,0,dpr,0,0);
      paintBackdrop(c,cw,ch,now);
      bgKey=key;bgAt=now;
    }
    ctx.save();
    ctx.setTransform(1,0,0,1,0,0);
    ctx.drawImage(bgCache,0,0);
    ctx.restore();
  }
  function scheduleFlow() {
    // 17.0.6-Alpha1261230_8（T04）：95ms 流光定时只在有可见航线（本机/成员跃迁）时运行；
    // 无航线时星图静止零重绘（背景光带冻结，不做空闲刷新）。
    if(flowTimer||!enabled||!alive)return;
    if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    flowTimer=setTimeout(()=>{
      flowTimer=0;
      if(enabled&&alive&&dirty===false)invalidate();
    },95);
  }
  // 17.0.6-Alpha1261230_8（B 阶段）：银河总览的慢速弧线/脉冲是 APK 的连续动画
  // （drawGalaxy 2214/2221-2226 随 time 旋转）；80ms 低频刷新，系内视图仍保持静止零重绘。
  function scheduleGalaxyFlow() {
    if(flowTimer||!enabled||!alive)return;
    if(matchMedia('(prefers-reduced-motion: reduce)').matches)return;
    flowTimer=setTimeout(()=>{flowTimer=0;if(enabled&&alive)invalidate();},80);
  }
  // 17.0.6-Alpha1261230_8（T04）：量子航线按签名节流重建（APK quantumSig + lastQRefreshAt，
  // StarMap.java 3634-3656 口径）——ETA 行走仍由 quantumEtaFor 的锚点倒计时承担。
  let qRoutesCacheBuf=[],qRoutesSig='\u0000',qRoutesAt=0;
  function quantumRoutesCached() {
    const now=performance.now();
    let live='-',msig='';
    let t=null;try{t=liveTelemetry();}catch{t=null;}
    if(t&&(t.active||isQuantumTravel(t.state))&&clean(t.dest))
      live='L'+text(t.dest)+'|'+(finite(t.etaSeconds)?Math.round(t.etaSeconds*2):-9)+'|'+(finite(t.remainingDistanceM)?Math.round(t.remainingDistanceM/1000):-9)+'|'+(t.from?text(t.from.name)+text(t.from.system)+Math.round(Number(t.from.x)||0):'');
    for(const m of room()?.members||[]){
      const q=m?.ship?.quantum;
      if(!q||!isQuantumTravel(q.state)||!clean(q.dest))continue;
      msig+=m.id+'|'+text(q.dest)+'|'+(finite(q.etaSeconds)?Math.round(q.etaSeconds*2):-9)+'|'+(finite(q.remainingDistanceM)?Math.round(q.remainingDistanceM/1000):-9)+'|'+(q.from?text(q.from.name)+text(q.from.system):'')+'|';
    }
    const sig=live+'#'+msig;
    if(sig!==qRoutesSig||now-qRoutesAt>2500){
      qRoutesSig=sig;qRoutesAt=now;
      qRoutesCacheBuf=quantumRoutes();
    }
    return qRoutesCacheBuf;
  }
  // 17.0.6-Alpha1261230_8（T04）：dpr 自适应带迟滞——只在同一帧内同步改画布尺寸（改完立刻
  // 整幅重画背景），不再用 setTimeout(resize) 造成画布重分配闪烁/空白帧；降档需连续慢帧
  // 且距上次调整 ≥1.5s，回升需 ≥6s 稳定快帧。
  function applyDprScale(now) {
    const nt=now,dt=nt-lastDrawAt;
    if(!(dt>0&&dt<60))return false;
    dprEma=dprEma*.88+dt*.12;
    let next=dprScale;
    if(dprEma>21.5){
      dprSlow++;
      if(dprSlow>=14&&nt-dprAdaptAt>1500&&dprScale>0.5)next=Math.max(0.5,dprScale-0.12);
    }else{
      dprSlow=Math.max(0,dprSlow-1);
      if(dprEma<12&&dprScale<1&&nt-dprAdaptAt>6000)next=Math.min(1,dprScale+0.06);
    }
    if(next!==dprScale){
      dprScale=next;dprAdaptAt=nt;dprSlow=0;dprEma=16.7;
      return true; // 本帧内同步应用（无空白帧）
    }
    return false;
  }
  function draw() {
    const now=performance.now();
    frameSeq++;
    const dprChanged=applyDprScale(now);
    lastDrawAt=now;
    if(dprChanged){
      // 同步重设画布尺寸后立刻整幅重画（drawBackdrop 全覆盖），观察不到空白帧。
      dpr=Math.max(0.5,Math.min(2,devicePixelRatio||1,Math.sqrt(2000000/(Math.max(1,cw)*Math.max(1,ch))))*dprScale);
      const w=Math.round(cw*dpr),h=Math.round(ch*dpr);
      if(field.width!==w||field.height!==h){field.width=w;field.height=h;}
      bgKey='';bgAt=-1e9;
    }
    dirty=false;
    // 17.0.6-Alpha1261230_8（T04）：热路径数组复用（不每帧重建）。
    labelHits.length=0;galaxyHits.length=0;visibleList.length=0;routeDebug.length=0;orbitDebug.length=0;
    if(!cw||!ch||!field)return;
    const ctx=field.getContext('2d');
    // 17.0.6 性能：背景位图每帧整幅覆盖，无需再 clearRect（省一次全画布清屏）。
    ctx.setTransform(dpr,0,0,dpr,0,0);
    const p=args.palette()||{};
    drawBackdrop(ctx,p,now);
    applyThemeSurface(p);
    const alpha=motionAlpha();
    ctx.globalAlpha=alpha;
    quantumRoutesCache=quantumRoutesCached();
    if(chart){
      if(mode==='galaxy')drawGalaxy(ctx,p);
      else drawSystem(ctx,p);
    }
    ctx.globalAlpha=1;
    // APK drawZoomLimit (2372-2391): 640 ms ripple at the pinch/wheel focus — an edge frame
    // flash for the first ~520 ms plus three expanding rings and a centre dot. No scale change.
    if(boundaryAt){
      const age=now-boundaryAt;
      if(age>=0&&age<=ZOOM_LIMIT_MS){
        const p0=clamp(age/ZOOM_LIMIT_MS,0,1);
        const col=boundaryDir==='in'?'#FF6B6B':QT_BLUE_HI;
        const ea=1-easeOut(clamp(age/520,0,1));
        ctx.save();
        ctx.strokeStyle=hexA('#D6F5FF',.59*ea);ctx.lineWidth=2;
        ctx.beginPath();if(ctx.roundRect)ctx.roundRect(2,2,cw-4,ch-4,8);else ctx.rect(2,2,cw-4,ch-4);ctx.stroke();
        ctx.strokeStyle=hexA('#D6F5FF',.17*ea);ctx.lineWidth=5;
        ctx.beginPath();if(ctx.roundRect)ctx.roundRect(5,5,cw-10,ch-10,6);else ctx.rect(5,5,cw-10,ch-10);ctx.stroke();
        for(let k=0;k<3;k++){
          const pr=p0+k*.28;
          if(pr>1)continue;
          const rad=16+54*easeOut(pr);
          ctx.beginPath();ctx.arc(boundaryX,boundaryY,rad,0,Math.PI*2);
          ctx.strokeStyle=hexA(col,(1-pr)*(1-pr)*.63);ctx.lineWidth=2.4-k*.5;ctx.stroke();
        }
        ctx.beginPath();ctx.arc(boundaryX,boundaryY,3.4,0,Math.PI*2);
        ctx.fillStyle=hexA(col,(1-p0)*.86);ctx.fill();
        ctx.restore();
        invalidate();
      }else boundaryAt=0;
    }
    // R9: when a locate action changes zoom, a pushed child planet/moon moves slightly because
    // the radial expansion factor depends on zoom. Re-centre once on its final laid-out point.
    // 17.0.6-Alpha1261230_8：取 r9 缓存布局的求解时世界坐标（不再读调试序列）。
    if(recenterId&&mode==='system'){
      const w=laidWorldOf(recenterId);
      if(w){view.x=w.x;view.y=w.y;viewTouched=true;constrainView();}
      recenterId='';invalidate();
    }
    updateScaleText();
    if(motion){
      if(now-motion.start>=motion.dur)motion=null;
      else invalidate();
    }
    // 17.0.6-Alpha1261230_8（T04/B 阶段）：有航线时保持流光连续重绘；无航线时系内完全静止，
    // 银河总览用 80ms 低频定时驱动 APK 同款慢速弧线/脉冲动画。
    if(enabled&&alive){
      if(quantumRoutesCache.length)invalidate();
      else{
        const pl=playerInfo();
        if(pl&&pl.kind==='travel')invalidate();
        else if(mode==='galaxy')scheduleGalaxyFlow();
      }
    }
  }
  function resize() {
    if(!enabled||!alive||!field)return;
    const rect=field.getBoundingClientRect();if(!rect.width||!rect.height)return;
    const nextW=Math.round(rect.width),nextH=Math.round(rect.height);
    const sizeChanged=nextW!==cw||nextH!==ch;
    cw=nextW;ch=nextH;
    // 17.0.6 性能：星图画布像素总量上限由 460 万降到 290 万（高分屏下光栅化成本约降 37%），
    // 1920×1080 @100% 缩放不受影响；文字与线条仍按 CSS 尺寸渲染，清晰度基本无损。
    // 17.0.6 性能：像素总量上限进一步降到 200 万（高分屏/大窗口下光栅化成本再降 ~31%），
    // 1920×1080 @100% 缩放仍不受影响；文字与线条按 CSS 尺寸渲染。
    // 自适应清晰度：基准上限 200 万像素；连续绘制帧间隔偏高时自动阶梯下调 dpr 以保住 60fps。
    dpr=Math.max(0.5,Math.min(2,devicePixelRatio||1,Math.sqrt(2000000/(cw*ch)))*dprScale);
    if(field.width!==Math.round(cw*dpr)||field.height!==Math.round(ch*dpr)){
      field.width=Math.round(cw*dpr);field.height=Math.round(ch*dpr);
    }
    // 17.0.6-Alpha1261230_8（B 阶段）：APK 900 高设计空间比例因子，注入样式按此缩放。
    el.style.setProperty('--st-dk',DK().toFixed(4));
    if(chart&&sizeChanged){
      systemFitCache.clear();
      galaxyCache=null;
      if(mode==='system'&&system){
        const info=systemInfo(system);
        if(info){if(!viewTouched)view={...info.fit};else constrainView();}
      }
      if(mode==='focus')mode='system';
    }
    if(sizeChanged){safeKey='';syncMapLayout();}
    invalidate();
  }

  // ---- events --------------------------------------------------------------------------------
  function saveMarkerName() {}
  function click(e) {
    const b=e.target.closest('[data-map]');if(!b||b.disabled)return;
    const k=b.dataset.key;
    switch(b.dataset.map){
      case 'galaxy':toGalaxy();break;
      case 'system':enterSystem(k);break;
      case 'retry':load();break;
      case 'back':toSystem();break;
      case 'list':listMode=k;limit=LIST_STEP;query='';$('query').value='';focus=null;detailStamp='';$('results').scrollTop=0;render();break;
      case 'more':limit+=LIST_STEP;render();break;
      case 'clear-query':query='';$('query').value='';limit=LIST_STEP;render();$('query').focus();break;
      case 'choose':{
        const target=slot(b.dataset.kind,k);
        if(norm(query))chooseResult(target);else goTarget(target);
        break;
      }
      case 'locate':locateFocus();break;
      case 'jump-mark':goTarget(slot('mark',k));break;
      case 'jump-peer':goTarget(slot(b.dataset.kind,k));break;
      case 'squad-mark':{
        if(!inSquad())break;
        const d=details(focus);
        // A selected saved marker (personal or squad-owned) turns this action into
        // "Remove": delete it, clear the selection and refresh the marker list.
        if(d?.mark&&!d.mark.peer){
          const id=d.mark.id,squad=!!d.mark.squad;
          if(commit(p=>p.marks.delete(id))){
            if(same(destination,focus)||destination?.kind==='mark'&&destination.id===id)destination=null;
            if(same(start,focus)||start?.kind==='mark'&&start.id===id)start=null;
            focus=null;confirmErase='';confirmEraseUntil=0;detailStamp='';
            feedbackLocal(w('已移除标记','Marker removed'));render();
            if(squad)sharedClear();
          }
          break;
        }
        if(!d?.entry||(d.mark&&!d.peer))break;
        const n=d.entry,existing=markForNode(n.id);
        if(existing){
          if(commit(p=>p.marks.delete(existing.id))){
            feedbackLocal(w('已取消小队标记','Squad marker removed'));render();
            sharedClear();
          }
        }else{
          if(prefs.marks.size>=MAX_MARKS){feedbackLocal(w('标记点已达上限 50 个。','Marker limit of 50 reached.'),true);break;}
          const id='M'+Date.now().toString(36)+Math.random().toString(36).slice(2,8);
          const mk={id,name:clip(name(n),48),node:n.id,squad:true,at:Date.now()};
          if(commit(p=>p.marks.set(id,mk))){
            markPage=Math.min(MAX_PAGES-1,Math.floor((prefs.marks.size-1)/PAGE_SIZE));
            // A teammate marker at this node is now superseded by our local gold marker.
            if(isPeerMark(d.tag)){
              if(isPeerMark(focus))focus=slot('mark',id);
              if(isPeerMark(destination))destination=slot('mark',id);
              if(isPeerMark(start))start=slot('mark',id);
            }
            feedbackLocal(w('已标记于小队，队友可见（金色）','Marked for squad (gold, visible to crew)'));render();
            sharedSet(mk);
          }
        }
        break;
      }
      case 'marks-toggle':marksOpen=!marksOpen;if(marksOpen){markPage=clamp(Math.floor([...prefs.marks.keys()].indexOf(focus?.kind==='mark'?focus.id:'')/PAGE_SIZE),0,MAX_PAGES-1);}render();break;
      case 'here':locateHere();break;
      case 'right-close':if(marksOpen)marksOpen=false;else crewHidden=true;render();break;
      case 'crew-open':crewHidden=false;render();break;
      case 'mark-page':{
        const total=Math.min(prefs.marks.size,MAX_MARKS),pages=Math.max(1,Math.min(MAX_PAGES,Math.ceil(total/PAGE_SIZE)));
        markPage=clamp(markPage+(b.dataset.dir==='next'?1:-1),0,pages-1);render();break;
      }
      case 'in':{const c=safeCenter();zoomAt(1.75,c.x,c.y);invalidate();break;}
      case 'out':{const c=safeCenter();zoomAt(1/1.75,c.x,c.y);invalidate();break;}
      case 'home':if(mode==='system'){fitSystem(system,true);viewTouched=false;focus=null;detailStamp='';startMotion('fade',220);render();}else if(mode==='galaxy'){fitGalaxy(true);}invalidate();break;
      case 'drop':if(mode==='system'){dropMode=!dropMode;editor=null;render();}else if(mode==='galaxy'){feedbackLocal(w('请先进入一个星系，再在地图上选点。','Enter a system first, then pick a point.'),true);}break;
      case 'abort':if(editor){editor=null;}else{dropMode=false;}render();break;
      case 'pin':{
        const d=details(focus);if(d?.n&&!d.mark)editMarker({node:d.n.id,name:clip(name(d.n),48)});
        break;
      }
      case 'rename':{const d=details(focus);if(d?.mark&&!d.mark.peer)editMarker(d.mark);break;}
      case 'erase':{
        const d=details(focus),mark=d?.mark,id=mark?.id;if(!id||mark.peer)break;
        if(confirmErase!==id||Date.now()>confirmEraseUntil){confirmErase=id;confirmEraseUntil=Date.now()+3800;detailStamp='';feedbackLocal(w('再次点击确认删除标记','Click again to delete the marker'),true,3800);render();break;}
        confirmErase='';confirmEraseUntil=0;
        if(commit(p=>p.marks.delete(id))){
          if(same(destination,focus))destination=null;
          if(same(start,focus))start=null;
          if(destination?.kind==='mark'&&destination.id===id)destination=null;
          if(start?.kind==='mark'&&start.id===id)start=null;
          focus=null;feedbackLocal(w('已删除标记','Marker deleted'));render();
          if(mark.squad)sharedClear();
        }
        break;
      }
      case 'respond':{const d=details(focus);if(d?.r)args.rescue(b.dataset.action,d.r.id);break;}
      case 'rescue':if(k)args.rescue(b.dataset.verb,k);break;
      case 'add-mark':{
        const d=details(focus);if(d?.n&&!d.mark)editMarker({node:d.n.id,name:clip(name(d.n),48)});
        break;
      }
      case 'game':feedbackLocal(args.goMapGame&&args.goMapGame()?w('已请求打开，请在游戏里选点确认','Open requested. Confirm your selection in-game.'):
        w('当前无法请求打开，请自行打开游戏星图','Unavailable. Open the game map manually.'));break;
    }
  }
  function bindChart() {
    field.addEventListener('wheel',e=>{
      e.preventDefault();
      lastClick=null;
      const at=pointer(e),dy=clamp(e.deltaY*(e.deltaMode?12:1),-260,260);
      zoomAt(Math.exp(-dy*.0028),at.x,at.y,true);
    },{passive:false});
    field.addEventListener('contextmenu',e=>e.preventDefault());
    field.addEventListener('pointerdown',e=>{
      if(!enabled)return;
      recenterId='';
      if(e.pointerType==='mouse'&&e.button!==0&&e.button!==2)return;
      if(e.pointerType!=='mouse'&&e.button!==0)return;
      e.preventDefault();
      try{field.setPointerCapture(e.pointerId);}catch{}
      const pt=pointer(e),button=e.pointerType==='mouse'?e.button:0;
      pointerMap.set(e.pointerId,{...pt,button});
      if(pointerMap.size===1){
        const kind=button===2?'zoom':'pan';
        gesture={kind,at:pt,moved:false,started:performance.now(),button};
      }else{
        gesture={kind:'pinch',pinch:pinchInfo(),moved:true};
      }
    });
    field.addEventListener('pointermove',e=>{
      const pt=pointer(e);
      if(!pointerMap.has(e.pointerId)||!gesture){hoverAt(pt);return;}
      const last=pointerMap.get(e.pointerId);
      pointerMap.set(e.pointerId,{...pt,button:last.button});
      if(pointerMap.size>=2){
        const next=pinchInfo(),before=gesture.pinch||next,factor=next.gap/Math.max(1,before.gap);
        if(mode==='system'){
          const info=systemInfo(system);
          if(info){
            const target=view.zoom*factor;
            if(factor<1&&target/info.fit.zoom<SYSTEM_MIN_REL-1e-6){toGalaxy();return;}
            if(factor<1&&focus&&target<info.fit.zoom*FOCUS_RETURN_REL){focus=null;detailStamp='';if(mode==='focus')mode='system';render();}
            const atMax=factor>1&&target>=info.maxZoom;
            const b0=world(before.x,before.y);view.zoom=clamp(target,info.minZoom,info.maxZoom);const a0=world(before.x,before.y);
            view.x+=b0.x-a0.x+(before.x-next.x)/scale();view.y+=b0.y-a0.y+(before.y-next.y)/scale();
            viewTouched=true;constrainView();
            if(atMax)bumpBoundary('in',before.x,before.y);
            else if(factor<1&&target/info.fit.zoom<=SYSTEM_MIN_REL+1e-6&&view.zoom/info.fit.zoom<=SYSTEM_MIN_REL+1e-6)bumpBoundary('out',before.x,before.y);
          }
        }else if(mode==='galaxy'){
          const info=galaxyInfo();
          if(info){
            const target=gview.zoom*factor;
            if(factor>1&&target>=info.enterZoom){
              const sys=galaxyNearestSystem(before.x,before.y)||chart.systems[0]?.name;
              if(sys){enterSystem(sys);return;}
            }
            const b0=galaxyWorldAt(before.x,before.y);gview.zoom=clamp(target,info.minZoom,info.maxZoom);const a0=galaxyWorldAt(before.x,before.y);
            gview.x+=b0.x-a0.x+(before.x-next.x)/scaleG();gview.y+=b0.y-a0.y+(before.y-next.y)/scaleG();
            gviewTouched=true;constrainGalaxy();
            if(factor>1&&target>=info.maxZoom)bumpBoundary('in',before.x,before.y);
            else if(factor<1&&target<=info.minZoom&&gview.zoom<=info.minZoom+1e-12)bumpBoundary('out',before.x,before.y);
          }
        }
        gesture={kind:'pinch',pinch:next,moved:true};invalidate();return;
      }
      if(!gesture.moved&&Math.hypot(pt.x-gesture.at.x,pt.y-gesture.at.y)<5)return;
      gesture.moved=true;
      const dx=pt.x-last.x,dy=pt.y-last.y;
      if(mode==='system'){
        if(gesture.kind==='zoom'){zoomAt(Math.exp(-dy*.006),pt.x,pt.y,true);}
        else{view.x-=dx/scale();view.y-=dy/scale();viewTouched=true;constrainView();}
      }else if(mode==='galaxy'){
        if(gesture.kind==='zoom'){galaxyZoomAt(Math.exp(-dy*.006),gesture.at.x,gesture.at.y);}
        else{gview.x-=dx/scaleG();gview.y-=dy/scaleG();gviewTouched=true;constrainGalaxy();}
      }
      invalidate();
    });
    const end=e=>{
      if(!pointerMap.has(e.pointerId))return;
      const g=gesture,pt=pointer(e);
      const isClick=e.type==='pointerup'&&g&&g.button===0&&!g.moved&&g.kind!=='pinch'&&Math.hypot(pt.x-g.at.x,pt.y-g.at.y)<7;
      pointerMap.delete(e.pointerId);
      if(isClick){
        const now=performance.now();
        if(now-lastTapAt>80){
          lastTapAt=now;
          const wasDrop=dropMode;
          const hit=pickAt(pt);
          if(hit&&!wasDrop){
            const prev=lastClick;
            if(prev&&same(prev.tag,hit.tag)&&now-prev.at<=DBL_TAP_MS&&Math.hypot(pt.x-prev.x,pt.y-prev.y)<=DBL_TAP_DIST){
              // Second click/tap on the same place within 350ms: single click already
              // selected it; now center+zoom exactly like the detail Locate button.
              lastClick=null;
              locateFocus();
            }else{
              lastClick={tag:hit.tag,x:pt.x,y:pt.y,at:now};
            }
          }else lastClick=null;
        }
      }else{
        lastClick=null;
      }
      if(pointerMap.size>1){gesture={kind:'pinch',pinch:pinchInfo(),moved:true};}
      else if(pointerMap.size===1){
        const rem=[...pointerMap.values()][0];
        gesture={kind:rem.button===2?'zoom':'pan',at:{x:rem.x,y:rem.y},moved:true,started:performance.now(),button:rem.button};
      }else gesture=null;
    };
    for(const event of ['pointerup','pointercancel','lostpointercapture'])field.addEventListener(event,end);
    field.addEventListener('pointerleave',()=>{if(!pointerMap.size){hover=null;field.classList.remove('hot');invalidate();}});
    field.addEventListener('keydown',e=>{
      if(e.ctrlKey||e.metaKey||e.altKey||activeInput(e.target))return;
      if(mode==='galaxy'){
        const idx=Number(e.key)-1;
        if(idx>=0&&idx<chart.systems.length){enterSystem(chart.systems[idx].name);e.preventDefault();return;}
        const c=safeCenter();
        if(['=','+'].includes(e.key)){zoomAt(1.75,c.x,c.y);e.preventDefault();return;}
        if(e.key==='-'){zoomAt(1/1.75,c.x,c.y);e.preventDefault();return;}
        if(e.key==='Home'||e.key==='0'){fitGalaxy();e.preventDefault();return;}
        if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)){
          const step=60/scaleG();
          if(e.key==='ArrowUp')gview.y-=step;else if(e.key==='ArrowDown')gview.y+=step;else if(e.key==='ArrowLeft')gview.x-=step;else gview.x+=step;
          gviewTouched=true;constrainGalaxy();invalidate();e.preventDefault();
        }
        return;
      }
      const c=safeCenter();
      if(['=','+'].includes(e.key)){zoomAt(1.75,c.x,c.y);e.preventDefault();return;}
      if(e.key==='-'){zoomAt(1/1.75,c.x,c.y);e.preventDefault();return;}
      if(e.key==='Home'||e.key==='0'){fitSystem(system,true);viewTouched=false;focus=null;detailStamp='';render();invalidate();e.preventDefault();return;}
      if(['ArrowUp','ArrowDown','ArrowLeft','ArrowRight'].includes(e.key)){
        const step=54/scale();
        if(e.key==='ArrowUp')view.y-=step;else if(e.key==='ArrowDown')view.y+=step;else if(e.key==='ArrowLeft')view.x-=step;else view.x+=step;
        viewTouched=true;constrainView();invalidate();e.preventDefault();
      }
    });
  }
  function visible(value) {
    if(!alive)return;
    enabled=!!value;
    if(!enabled){
      pointerMap.clear();gesture=null;hover=null;dropMode=false;editor=null;
      if(raf)cancelAnimationFrame(raf);raf=0;motion=null;
      if(flowTimer){clearTimeout(flowTimer);flowTimer=0;}
      return;
    }
    resize();
    if(!chart&&!error)load();
    render();
  }
  function update() {
    if(!enabled||!alive)return;
    if(isPeer(focus)&&!details(focus)){focus=null;if(mode==='focus')mode='system';detailStamp='';}
    if(isPeer(destination)&&!details(destination))destination=null;
    if(isPeer(start)&&!details(start))start=null;
    if(focus?.kind==='mark'&&!markById(focus.id)){focus=null;if(mode==='focus')mode='system';detailStamp='';}
    if(destination?.kind==='mark'&&!markById(destination.id))destination=null;
    if(start?.kind==='mark'&&!markById(start.id))start=null;
    render();
  }
  // Called by fleet.js whenever the room snapshot's shared markers change.
  function syncMarkers() {
    if(!alive)return;
    stamps();
    if(focus?.kind==='mark'&&!markById(focus.id)){focus=null;if(mode==='focus')mode='system';}
    if(destination?.kind==='mark'&&!markById(destination.id))destination=null;
    if(start?.kind==='mark'&&!markById(start.id))start=null;
    if(enabled)render();
  }
  function clearPeers() {
    const gone=t=>isPeer(t)||isPeerMark(t);
    if(gone(start))start=null;
    if(gone(destination))destination=null;
    if(gone(focus)){focus=null;if(mode==='focus')mode='system';}
    stamps();render();
  }
  function escape() {
    if(editor){editor=null;render();return true;}
    if(dropMode){dropMode=false;render();return true;}
    if(marksOpen){marksOpen=false;render();return true;}
    if(mode==='focus'){toSystem();return true;}
    if(focus){focus=null;detailStamp='';render();return true;}
    if(query){query='';$('query').value='';limit=LIST_STEP;render();return true;}
    if(mode==='system'){toGalaxy();return true;}
    return false;
  }
  function destroy(){
    alive=false;epoch++;if(motion)motion=null;
    if(flowTimer){clearTimeout(flowTimer);flowTimer=0;}
    if(raf)cancelAnimationFrame(raf);raf=0;
    if(observer)observer.disconnect();
    el.removeEventListener('click',click);
  }
  markup();
  const observer=typeof ResizeObserver==='function'?new ResizeObserver(resize):null;
  observer?.observe(field);
  // 17.0.6-Alpha1261230_8：?debug=1 时的验证钩子（进入星系 / 设定视图 / 实例引用），仅在
  // 调试模式下挂载，不影响生产路径。
  const api={visible,select:goTarget,here:locateHere,resize,clearPeers,syncMarkers,escape,update,destroy,
    debug:DIAG?{
      enter:enterSystem,
      setView(v){if(v&&finite(v.x))view.x=v.x;if(v&&finite(v.y))view.y=v.y;if(v&&finite(v.zoom))view.zoom=v.zoom;viewTouched=true;constrainView();invalidate();},
      galaxy(){toGalaxy();},
      ensure(){ensureR9Layout(clamp(view.zoom/(systemInfo(system)?.fit.zoom||1),.05,MAX_DETAIL_REL*1.15));}
    }:null,
    state:()=>({mode,system,focus,destination,start,query,listMode,typeFilter,limit,marksOpen,markPage,crewHidden,view:{...view},gview:{...gview},gviewTouched,
      labels:labelHits.map(b=>({left:b.left,top:b.top,right:b.right,bottom:b.bottom,tag:b.tag,font:b.font,title:b.title})),
      visible:visibleList.map(q=>({x:q.x,y:q.y,r:q.r,priority:q.priority,kind:q.kind,tag:q.tag})),
      routes:routeDebug.map(r=>({...r})),theme:themeMap(args.palette()||{}),
      player:playerInfo(),layout:layoutNodes.map(n=>({...n})),orbits:orbitDebug.map(o=>({...o}))})};
  if(DIAG){try{window.__SBAtlasInst=api;}catch{}}
  return api;
}
window.SBAtlas=Object.freeze({create,parseChart});
})();
