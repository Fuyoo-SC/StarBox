'use strict';
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto'), vm=require('node:vm');
const yauzl=require('yauzl');
const lib=fs.existsSync(path.join(__dirname,'update-source.js'))?__dirname:path.join(__dirname,'../app');
const {hash,checkManifest,comparable,newer,UpdateSource,limited}=require(path.join(lib,'update-source.js'));
const publicKey=fs.readFileSync(path.join(lib,'release-public.pem'));
const NAME='web-manifest.json';
const ARTIFACT='StarBox-Web.zip';
const idPattern=/^[a-f0-9]{64}$/;
const safe=/^([A-Za-z0-9_-]+\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*$/;
const read=(file,limit)=>{
 const stat=fs.lstatSync(file);
 if(!stat.isFile()||stat.size<1||stat.size>limit)throw Error('静态文件异常 '+path.basename(file));
 return fs.readFileSync(file);
};
function atomic(file,data){
 const tmp=file+'.'+crypto.randomUUID()+'.tmp';
 try{
  const fd=fs.openSync(tmp,'wx',0o600);
  try{fs.writeFileSync(fd,data);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}
  fs.renameSync(tmp,file);
 }finally{fs.rmSync(tmp,{force:true});}
}
function exactFiles(folder,files){
 for(const entry of fs.readdirSync(folder,{recursive:true,withFileTypes:true})){
  if(entry.isDirectory())continue;
  const name=path.relative(folder,path.join(entry.parentPath,entry.name)).replaceAll('\\','/');
  if(!entry.isFile()||!files.has(name))throw Error('网页目录含未签署的资源 '+name);
 }
}
function verify(folder,{full=true,expected}={}){
 const raw=read(path.join(folder,NAME),256000), sig=read(path.join(folder,NAME+'.sig'),4096);
 const id=hash(raw);
 const encoded=sig.toString('utf8').trim();
 const signature=Buffer.from(encoded,'base64');
 if((expected&&id!==expected)||signature.toString('base64')!==encoded||
    !crypto.verify('RSA-SHA256',raw,publicKey,signature))throw Error('静态清单签名或版本不匹配');
 const m=JSON.parse(raw.toString());
 if(m.schema!==1||m.channel!=='test'||m.product!=='StarBox-Web'||m.protocol!==2||!Number.isSafeInteger(m.build)||m.build<65||
   !comparable(m.version)||/^v/i.test(m.version)||!Array.isArray(m.files)||m.files.length>1024)throw Error('网页版本不适用');
 const files=new Map([[NAME,{size:raw.length,sha256:id}],[NAME+'.sig',{size:sig.length,sha256:hash(sig)}]]);
 const result={folder,id,version:m.version,build:m.build,files};
 const unique=new Set([NAME,NAME+'.sig']);
 for(const f of m.files){
  if(!f||typeof f.name!=='string'||!safe.test(f.name)||unique.has(f.name.toLowerCase())||/^(api|manage|events|devices|updates|_starbox)(\/|$)/i.test(f.name)||
   !Number.isSafeInteger(f.size)||f.size<1||f.size>33554432||!idPattern.test(f.sha256))throw Error('静态文件路径或摘要无效');
  unique.add(f.name.toLowerCase());files.set(f.name,f);
 }
 for(const n of ['index.html','style.css','cockpit.js','bridge-client.js','cockpit-data.js','lang.js','locations.json','sw.js','manifest.webmanifest','release-client.js','atlas.js','fleet.js','fleet.css'])
  if(!files.has(n))throw Error('缺少必要资源 '+n);
 if(full){
  exactFiles(folder,files);
  for(const n of files.keys()){
   const data=file(result,n);
   if(n.endsWith('.js'))new vm.Script(data.toString(),{filename:n});
   if(n.endsWith('.json')||n.endsWith('.webmanifest'))JSON.parse(data.toString());
  }
  const page=file(result,'index.html').toString();
  const script=file(result,'cockpit.js').toString();
  const label=script.match(/\bconst\s+VERSION\s*=\s*['"]([^'"]+)['"]/);
  const build=script.match(/\bconst\s+BUILD_NUMBER\s*=\s*(\d+)/);
  if(label?.[1]!==m.version||!page.includes('>'+m.version+'<')||(build&&Number(build[1])!==m.build))
   throw Error('驾驶舱和签名网页版本不一致');
  const sources=new Set();
  for(const a of page.matchAll(/<(?:script|link|img)[^>]*\s(?:src|href)=["']([^"'?#]+)/gi)){
   const n=a[1].replace(/^\.\//,'');
   if(!files.has(n))throw Error('页面资源不完整 '+n);
   sources.add(n);
  }
  for(const n of ['release-client.js','cockpit.js','atlas.js','fleet.js','bridge-client.js','cockpit-data.js','lang.js','style.css','fleet.css'])
   if(!sources.has(n))throw Error('入口缺少资源 '+n);
  const icons=JSON.parse(file(result,'manifest.webmanifest')).icons;
  if(!Array.isArray(icons)||!icons.length||!icons.every(x=>files.has(x.src.replace(/^\.\//,''))))throw Error('网页图标不完整');
 }
 return result;
}
function file(version,name){
 const item=version.files.get(name);
 if(!item||!safe.test(name))throw Error('文件不在清单中');
 const target=path.join(version.folder,...name.split('/'));
 if(!fs.realpathSync(target).startsWith(fs.realpathSync(version.folder)+path.sep))throw Error('资源目录无效');
 const b=read(target,item.size);
 if(b.length!==item.size||hash(b)!==item.sha256)throw Error('网页资源校验失败 '+name);
 return b;
}
class Deploy {
 constructor(root,clock=Date.now){
  this.root=path.resolve(root);this.pointer=path.join(this.root,'active.json');this.clock=clock;
  this.confirmed=path.join(this.root,'confirmed.json');
  fs.mkdirSync(this.root,{recursive:true});
 }
 folder(id){
  if(!idPattern.test(id))throw Error('版本摘要无效');
  return path.join(this.root,id);
 }
 readRecord(filename){
  const v=JSON.parse(read(filename,4096));
  if(!idPattern.test(v.id)||(v.previous&&!idPattern.test(v.previous))||v.previous===v.id||
   typeof v.pending!=='boolean'||(v.pending&&!v.previous)||!Number.isSafeInteger(v.build)||!comparable(v.version)||
   (v.opened!=null&&!Number.isSafeInteger(v.opened)))throw Error('部署记录损坏');
  return v;
 }
 read(){
  if(!fs.existsSync(this.pointer)&&!fs.existsSync(this.confirmed))return null;
  try{return this.readRecord(this.pointer);}
  catch(error){
   if(!fs.existsSync(this.confirmed))throw error;
   const state=this.readRecord(this.confirmed);
   if(state.pending)throw error;
   this.get(state.id,true);
   return {...state,reason:'部署记录损坏，沿用最近确认的版本'};
  }
 }
 // The CLI and the HTTP process both update the pointer. Never replace a newer decision.
 save(obj,expected){
  const lock=path.join(this.root,'.switch-lock');
  try{fs.mkdirSync(lock);}
  catch(error){
   if(error.code!=='EEXIST')throw error;
   if(Date.now()-fs.statSync(lock).mtimeMs<60000)throw Error('网页版本正在切换，请稍后重试');
   fs.rmdirSync(lock);
   fs.mkdirSync(lock);
  }
  try{
   if(JSON.stringify(this.read())!==JSON.stringify(expected))throw Error('网页版本已改变，请重新检查');
   const data=Buffer.from(JSON.stringify(obj,null,2)+'\n');
   if(obj.pending&&!expected?.pending){
    atomic(this.confirmed,Buffer.from(JSON.stringify(expected,null,2)+'\n'));
   }
   atomic(this.pointer,data);
   if(!obj.pending){
    try{atomic(this.confirmed,data);}
    catch(error){
     if(expected)atomic(this.pointer,Buffer.from(JSON.stringify(expected,null,2)+'\n'));
     else fs.unlinkSync(this.pointer);
     throw error;
    }
   }
   return obj;
  }finally{fs.rmdirSync(lock);}
 }
 get(id,full=false){return verify(this.folder(id),{full,expected:id});}
 activate(folder,postCheck){
  const next=verify(folder), current=this.read();
  if(current?.id===next.id){this.get(next.id,true);return current;}
  if(current){
   const old=this.get(current.id,true);
   if(next.build<=old.build||!newer(next.version,old.version))throw Error('禁止重复部署、同构建覆盖或降级');
   if(current.pending)throw Error('请先在浏览器确认上一次版本切换');
  }
  const temp=fs.mkdtempSync(path.join(this.root,'.install-'));
  try{
   for(const n of next.files.keys()){
    const full=path.join(temp,n);fs.mkdirSync(path.dirname(full),{recursive:true});fs.writeFileSync(full,file(next,n),{flag:'wx'});
   }
   verify(temp,{expected:next.id});
   const final=this.folder(next.id);
   if(fs.existsSync(final)){
    try{this.get(next.id,true);}
    catch{fs.renameSync(final,final+'.damaged-'+crypto.randomUUID());}
   }
   if(!fs.existsSync(final))fs.renameSync(temp,final);
   const state={id:next.id,previous:current?.id||null,pending:!!current,opened:null,version:next.version,build:next.build};
   this.get(next.id,true);
   if(postCheck)postCheck(state);
   return this.save(state,current);
  }finally{if(fs.existsSync(temp))fs.rmSync(temp,{recursive:true,force:true});}
 }
 rollback(reason='手动恢复',state=this.read()){
  if(!state?.previous)throw Error('没有可用旧版本，请重新安装完整包');
  const prev=this.get(state.previous,true);
  return this.save({id:prev.id,version:prev.version,build:prev.build,previous:null,pending:false,opened:null,reason},state);
 }
 startup(bundled){
  const state=this.read();
  if(!state)return this.activate(bundled);
  if(state.pending&&state.opened!=null)return this.rollback('启动确认前部署服务中断',state);
  return this.current();
 }
 current(onOpen=false){
  let r=this.read();if(!r)throw Error('尚未初始化');
  if(r.pending&&r.opened!=null&&this.clock()-r.opened>120000)r=this.rollback('新版网页启动超时',r);
  try{
   const signed=this.get(r.id,onOpen);
   if(signed.build!==r.build||signed.version!==r.version)throw Error('部署版本记录不匹配');
  }catch{r=this.rollback('新版资源校验未通过',r);}
  if(onOpen&&r.pending&&r.opened==null)r=this.save({...r,opened:this.clock()},r);
  return r;
 }
 ready(id){
  const state=this.current();
  if(state.id!==id)return false;
  if(state.pending){
   if(state.opened==null)return false;
   try{this.get(id,true);}
   catch{this.rollback('确认前发现资源不完整',state);return false;}
   this.save({...state,pending:false,opened:null},state);
  }
  return true;
 }
 async installArchive(manifest,sig,zip){
  const j=checkManifest(manifest,sig), a=j.artifacts.find(entry=>entry.name===ARTIFACT);
  if(!a||a.size>134217728||a.size!==zip.length||hash(zip)!==a.sha256)throw Error('Web 压缩包签名、长度或摘要不符');
  const temp=fs.mkdtempSync(path.join(this.root,'.incoming-'));
  try{
   const bundle=await yauzl.fromBufferPromise(zip,{strictFileNames:true});
   try{
    let sum=0,count=0;
    const names=new Set();
    for await(const e of bundle.eachEntry()){
     if(++count>3000)throw Error('压缩包文件过多');
     if(e.fileName.endsWith('/'))continue;
     if(!e.fileName.startsWith('StarBox-Web/')||names.has(e.fileName.toLowerCase()))throw Error('压缩包目录或文件名重复');
     names.add(e.fileName.toLowerCase());
     if(!e.fileName.startsWith('StarBox-Web/www/'))continue;
     const n=e.fileName.slice('StarBox-Web/www/'.length);
     if(!safe.test(n)||e.uncompressedSize>33554432||(sum+=e.uncompressedSize)>134217728)throw Error('静态资源路径或大小异常');
     const dest=path.join(temp,n);
     fs.mkdirSync(path.dirname(dest),{recursive:true});
     const chunks=[];
     for await(const b of await bundle.openReadStreamPromise(e))chunks.push(b);
     fs.writeFileSync(dest,Buffer.concat(chunks),{flag:'wx'});
    }
    for(const name of ['host.cjs','releases.cjs','update-source.js','package.json','package-lock.json','release-public.pem'])
     if(!names.has('starbox-web/'+name))throw Error('缺少独立部署文件 '+name);
   }finally{bundle.close();}
   const version=verify(temp);
   if(j.version!==version.version||j.build!==version.build)throw Error('包内外版本不匹配');
   return this.activate(temp);
  }finally{fs.rmSync(temp,{recursive:true,force:true});}
 }
 async update(folder,install=true,get=fetch){
  const state=this.current();
  let raw,sig,zip,check;
  if(folder){
   raw=read(path.join(folder,'starbox-update.json'),512000);
   sig=read(path.join(folder,'starbox-update.json.sig'),4096);
  }else{
   check=await new UpdateSource({folder:this.root,version:state.version,build:state.build,get}).check(ARTIFACT);
   if(!check.ok)throw Error(check.error);
   raw=await limited(check.manifestUrl,512000,get);sig=await limited(check.manifestUrl+'.sig',4096,get);
  }
  const j=checkManifest(raw,sig),a=j.artifacts.find(x=>x.name===ARTIFACT);
  if(!a||a.size>134217728)throw Error('没有适合的网页附件');
  if(check&&(check.latest!==j.version||check.build!==j.build||
    check.assets.find(x=>x.name===ARTIFACT)?.sha256!==a.sha256))throw Error('下载期间发布清单已改变');
  if(newer(j.version,state.version)!==(j.build>state.build))throw Error('版本与构建号顺序不一致');
  const available=j.build>state.build&&newer(j.version,state.version);
  if(!install||!available)return {current:state.version,available,latest:j.version};
  zip=folder?read(path.join(folder,a.name),a.size):await limited(a.url,a.size,get);
  return this.installArchive(raw,sig,zip);
 }
}
module.exports={Deploy,verify,file,NAME};
