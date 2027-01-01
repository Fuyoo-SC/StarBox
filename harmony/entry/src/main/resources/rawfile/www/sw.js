/* StarBox · cache only the authenticated static file set for this service worker's scope. */
'use strict';
const key='MIIBojANBgkqhkiG9w0BAQEFAAOCAY8AMIIBigKCAYEA8+EkMlMIdUPrr+cMKiYhS4z2l0BxX6TXxxDaH9NQ2/YJH7jVTUoQrF6pwXdExEaDYL4xeZGjrxooGUzsBxX1iE4pGTAWz4t8gyq5Dw0C7DhA60qSPSvyiBDZjQEqAPFsGamQBIYOEzI9RZFN2P2JsxSwfV2/Cf8gW/+vmB9/ov1Y9a411UxXM22PR1qsM2AQCa6ybDM7yHX4wb6Soo/kFa+Ssn7hLSgSB1vlgA+huurX7I0Rdz8UerheJTbu1WVtZpJQfaRTV2IlJKzg6hE+x7VylS8Bkv8zS70dzN3m78jHdT9G2Wah7pA7sFNmO8eaW+yMzIYrJz5ofFK4Nr343ZL8xaGOMAE9+qVUmhi1H3rPjYu+P507OVrjefTDwaxOzk35jZi8uBKvZDW+9Sb+06iGVyMZdEDEYC9gCU3H2XAIXzaBXVLxQ08OufE3O+yYRhLfXRzQSvxB7HXAtDVKo1GojDRjpIVE70/+yvZS7QQ6YYzil+AtHFjNBbSAfDwZAgMBAAE=';
const scope=new URL(self.registration.scope);
const own='starbox.panel.2:'+scope.pathname+':';
const url=name=>new URL(name,scope).href;
const bytes=base64=>Uint8Array.from(atob(base64.trim()),c=>c.charCodeAt(0));
const hash=async b=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',b)),x=>x.toString(16).padStart(2,'0')).join('');
const manifest='web-manifest.json';
const firstCompatibleBuild=65; // Retain the signed recovery version across updates.
const safe=/^(?:[A-Za-z0-9_-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const reserved=/^(?:api|events|updates|manage|devices|_starbox)(?:\/|$)/i;
const pinned=scope.pathname.match(/^\/releases\/([a-f0-9]{64})\/$/)?.[1];
const essential=['index.html','cockpit.js','style.css','lang.js','locations.json','sw.js',
 'bridge-client.js','fleet.js','fleet.css','atlas.js','release-client.js','cockpit-data.js','manifest.webmanifest'];
const req=n=>fetch(url(n),{cache:'no-store',credentials:'omit',redirect:'error'}).then(r=>{
 if(!r.ok||!r.url.startsWith(scope.href))throw Error('静态资源不可用');return r;
});
let active;
async function verify(data,sig){
 const k=await crypto.subtle.importKey('spki',bytes(key),{name:'RSASSA-PKCS1-v1_5',hash:'SHA-256'},false,['verify']);
 if(data.byteLength>256000||!await crypto.subtle.verify('RSASSA-PKCS1-v1_5',k,bytes(sig),data))throw Error('网页清单签名无效');
 const m=JSON.parse(new TextDecoder().decode(data));
 if(m.schema!==1||m.channel!=='test'||m.protocol!==2||m.product!=='StarBox-Web'||
    !Number.isSafeInteger(m.build)||m.build<firstCompatibleBuild||!Array.isArray(m.files)||m.files.length>1024)
  throw Error('网页版本不适用');
 const names=m.files.map(x=>x.name);
 const unique=new Set([manifest,manifest+'.sig',...names.map(n=>n.toLowerCase())]);
 if(!essential.every(n=>names.includes(n))||unique.size!==names.length+2||
   m.files.some(x=>!safe.test(x.name)||reserved.test(x.name)||!Number.isSafeInteger(x.size)||
     x.size<1||x.size>33554432||!/^[a-f0-9]{64}$/.test(x.sha256)))throw Error('网页资源列表无效');
 const id=await hash(data);
 if(pinned&&pinned!==id)throw Error('静态目录版本不一致');
 return {m,id};
}
async function install(){
 const [data,sig]=await Promise.all([req(manifest).then(r=>r.arrayBuffer()),req(manifest+'.sig').then(r=>r.text())]);
 const {m,id}=await verify(data,sig);
 const cacheName=own+id;
 const cache=await caches.open(cacheName);
 const ready=await cache.match(url(manifest));
 try{
  async function storeItem(item){
   const r=await req(item.name),body=await r.arrayBuffer();
   if(body.byteLength!==item.size||await hash(body)!==item.sha256)throw Error('静态文件损坏');
   const headers=new Headers();
   headers.set('Content-Type',r.headers.get('content-type')||'application/octet-stream');
   if(item.name.endsWith('.html')&&r.headers.has('content-security-policy'))headers.set('content-security-policy',r.headers.get('content-security-policy'));
   headers.set('X-Content-Type-Options','nosniff');
   headers.set('Referrer-Policy','no-referrer');
   if(item.name.endsWith('.html'))headers.set('X-Frame-Options','DENY');
   await cache.put(url(item.name),new Response(body,{headers}));
  }
  // Keep installation bounded on mobile. Wait for every write in the batch
  // before cleanup so a failed install cannot leave a late partial cache.
  for(let i=0;i<m.files.length;i+=4){
   const done=await Promise.allSettled(m.files.slice(i,i+4).map(storeItem));
   const error=done.find(result=>result.status==='rejected');
   if(error)throw error.reason;
  }
  await cache.put(url(manifest+'.sig'),new Response(sig));
  await cache.put(url(manifest),new Response(data,{headers:{'Content-Type':'application/json'}}));
  active={cache,m,id};
 }catch(e){if(!ready)await caches.delete(cacheName);throw e;}
}
self.addEventListener('install',e=>e.waitUntil(install()));
// Existing tabs keep their worker. Activation occurs after the last such tab closes.
async function load(activating=false){
 if(active)return active;
 const meta=await caches.open(own+'index');
 const last=await (await meta.match(url('active-version')))?.text();
 const target=pinned||(!activating&&last);
 const names=target&&/^[a-f0-9]{64}$/.test(target)?[own+target]:
  (await caches.keys()).filter(n=>n.startsWith(own)&&/^[a-f0-9]{64}$/.test(n.slice(own.length))).reverse();
 for(const name of names){
  try{
   const cache=await caches.open(name);
   const data=await (await cache.match(url(manifest))).arrayBuffer();
   const sig=await (await cache.match(url(manifest+'.sig'))).text();
   const {m,id}=await verify(data,sig);
   if(name===own+id)return active={cache,m,id};
  }catch{}
 }
 throw Error('没有完整的网页缓存');
}
self.addEventListener('activate',e=>e.waitUntil((async()=>{
 const entry=await load(true);
 await (await caches.open(own+'index')).put(url('active-version'),new Response(entry.id));
 await self.clients.claim();
})()));
self.addEventListener('fetch',e=>{
 const r=e.request,u=new URL(r.url);
 if(r.method!=='GET'||u.origin!==scope.origin||!u.pathname.startsWith(scope.pathname)||r.headers.has('Authorization')||
   r.headers.has('X-Device-Token')||r.headers.has('X-MFD-Token')||r.headers.has('X-MFD-Control-Token'))return;
 const rel=u.pathname.slice(scope.pathname.length)||'index.html';
 if(!safe.test(rel)||reserved.test(rel))return;
 for(const key of u.searchParams.keys())if(/^(?:token|pass|code|secret|auth|deviceToken)$/i.test(key))return;
 e.respondWith((async()=>{
  let entry;
  try{entry=await load();}
  catch{
   // The host validates every resource under a content-addressed release path.
   // If storage was cleared, an online browser can still open that release.
   if(pinned)return fetch(r,{cache:'no-store',redirect:'error'});
   throw Error('网页缓存不可用，请联网后从入口重试');
  }
  const {cache,m}=entry;
  const file=m.files.find(x=>x.name===rel);
  if(!file)return fetch(r);
  const saved=await cache.match(url(rel));
  if(saved&&await hash(await saved.clone().arrayBuffer())===file.sha256)return saved;
  const fresh=await req(rel);
  const body=await fresh.clone().arrayBuffer();
  if(body.byteLength!==file.size||await hash(body)!==file.sha256)return new Response('资源不一致，请从入口重新打开星盒。',{status:503});
  try{await cache.put(url(rel),fresh.clone());}catch{/* Storage may be full. */}
  return fresh;
 })());
});
