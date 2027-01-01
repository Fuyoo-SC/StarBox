'use strict';
// 自定义语音构建（17.0.6-Alpha1261231_4）更新源补丁：
// 1. check() 不再访问 GitHub 官方发布，直接返回 ok:false 提示，防止官方版本覆盖自定义构建；
// 2. serve('StarBox.apk') 直接下发内置的自签名 StarBox.apk（校验 ZIP 魔数与大小），不再比对官方清单；
// 3. serve('starbox-update.json'/'.sig') 返回 404，表示自定义构建不提供官方更新。
// checkManifest 等纯函数保留原实现并继续导出，供其它工具与离线测试复用。
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const semver=require('semver');
const CHANNEL='test';
const PUBLIC_KEY=fs.readFileSync(path.join(__dirname,'release-public.pem'));
const REPO='https://github.com/Fuyoo-SC/StarBox/releases/download/';
const MANIFEST='starbox-update.json';
const PRODUCTS=Object.freeze({
  'StarBox.apk': {product:'StarBox', target:'Android'},
  'StarBox.hap': {product:'StarBox', target:'HarmonyOS'},
  'StarBox-Web.zip': {product:'StarBox-Web', target:'Web'},
  'StarBox.exe': {product:'StarBox', target:'win-x64'},
  'StarBridge.exe': {product:'StarBridge', target:'win-x64'}
});
const RELEASE_HOSTS=new Set(['github.com','api.github.com','release-assets.githubusercontent.com','objects.githubusercontent.com']);
const hash=b=>crypto.createHash('sha256').update(b).digest('hex');
function comparable(label){
  if(typeof label!=='string')return null;
  const m=/^v?(\d{1,9}\.\d{1,9}\.\d{1,9})(?:-?(Alpha|Beta|RC)?(\d{1,15})(?:_(\d{1,15}))?)?$/i.exec(label);
  if(!m)return null;
  const normalized=m[1]+(m[3]?'-'+String(m[2]||'alpha').toLowerCase()+'.'+Number(m[3])+'.'+Number(m[4]||0):'');
  return semver.valid(normalized);
}
function newer(candidate,current){
  const a=comparable(candidate),b=comparable(current);
  if(!a||!b)throw Error('无法识别版本');
  return semver.gt(a,b);
}
function checkManifest(raw,signature,key=PUBLIC_KEY,channel=CHANNEL){
  const text=String(signature).trim();
  const bytes=Buffer.from(text,'base64');
  if(!Buffer.isBuffer(raw)||raw.length>512000||text.length>4096||text!==bytes.toString('base64')||!crypto.verify('RSA-SHA256',raw,key,bytes))
    throw Error('清单签名不可信');
  const j=JSON.parse(raw.toString('utf8'));
  if(j?.schema!==1||j.channel!==channel||!comparable(j.version)||/^v/i.test(j.version)||!Number.isSafeInteger(j.build)||j.build<=0||j.build>2147483647||
     !Number.isSafeInteger(j.minProtocol)||j.minProtocol>2||j.minProtocol<1||!Array.isArray(j.artifacts)||!j.artifacts.length)
    throw Error('版本、协议或渠道不适用');
  if(channel==='stable'&&semver.prerelease(comparable(j.version)))throw Error('正式渠道不接收预发布版');
  const names=new Set();
  for(const a of j.artifacts){
    if(!a||typeof a.name!=='string'||!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,96}$/.test(a.name)||names.has(a.name.toLowerCase())||
       !Number.isSafeInteger(a.size)||a.size<1||a.size>2147483647||!/^[a-f0-9]{64}$/.test(a.sha256)||
       a.url!==REPO+'v'+j.version+'/'+a.name)throw Error('附件来源、名称、长度或摘要无效');
    names.add(a.name.toLowerCase());
    // Older signed manifests identify the target by its exact file name and platform fields.
    const expected=Object.hasOwn(PRODUCTS,a.name)?PRODUCTS[a.name]:null;
    if(expected&&('product' in a||'target' in a)&&(a.product!==expected.product||a.target!==expected.target))
      throw Error('附件产品或平台不匹配');
    if(expected?.target==='win-x64'&&a.arch!=='win-x64')throw Error('Windows 附件架构不匹配');
    if(a.name==='StarBox.apk'&&(a.versionCode!==j.build||a.packageName!=='com.fuyoo.starbox'||a.size>256*1024*1024))
      throw Error('Android 包名、版本或大小不匹配');
  }
  return j;
}
function releaseUrl(value){
  const url=new URL(value);
  if(url.protocol!=='https:'||url.port||url.username||url.password||!RELEASE_HOSTS.has(url.hostname))
    throw Error('不受信任的更新地址');
  return url.href;
}
async function limited(url,limit,get=fetch){
  const options={redirect:'manual',signal:AbortSignal.timeout(12000),headers:{'User-Agent':'StarBox/17.0.6'}};
  for(let hop=0;hop<=5;hop++){
    const r=await get(releaseUrl(url),options);
    releaseUrl(r.url||url);
    if([301,302,303,307,308].includes(r.status)){
      await r.body?.cancel?.();
      const target=r.headers.get('location');
      if(!target)throw Error('更新跳转缺少目的地址');
      url=new URL(target,url).href;
      continue;
    }
    if(!r.ok){
      await r.body?.cancel?.();
      if(r.status===429||r.status===403&&r.headers?.get?.('x-ratelimit-remaining')==='0')throw Error('更新源限流，请稍后再试');
      if(r.status===403)throw Error('更新源拒绝访问');
      throw Error('更新源未返回有效附件');
    }
    let size=0;
    const parts=[];
    for await(const part of r.body){
      size+=part.length;
      if(size>limit)throw Error('附件过大');
      parts.push(part);
    }
    return Buffer.concat(parts);
  }
  throw Error('更新跳转次数过多');
}
function readLimited(file,limit){
  if(fs.statSync(file).size>limit)throw Error('附件过大');
  return fs.readFileSync(file);
}
const CUSTOM_UPDATE_MESSAGE='自定义语音构建不提供官方自动更新，请到发布页手动更新';
class UpdateSource {
  constructor({folder,version,build,get=fetch}){
    this.folder=folder;this.version=version;this.build=build;this.get=get;
  }
  // 自定义构建：不请求官方发布接口，任何目标都直接返回不可自动更新。
  async check(asset='StarBox-Web.zip'){
    return {ok:false,current:this.version,error:CUSTOM_UPDATE_MESSAGE};
  }
  serve(name,res){
    const fail=(code,msg)=>{
      res.writeHead(code,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store'});
      res.end(msg);
    };
    if(name!== 'StarBox.apk'){
      // 官方 starbox-update.json(.sig) 仅保留在内置包中满足运行时必需文件检查，不再对外提供。
      if(name===MANIFEST||name===MANIFEST+'.sig')return fail(404,'自定义构建不提供官方更新清单');
      return fail(404,'附件不存在');
    }
    try{
      const body=readLimited(path.join(this.folder,name),256*1024*1024);
      // 内置 APK 必须是有效 ZIP（PK\x03\x04），避免把损坏或占位文件下发给手机。
      if(body.length<1024||body.length>256*1024*1024||body[0]!==0x50||body[1]!==0x4b||body[2]!==0x03||body[3]!==0x04)
        throw Error('内置手机包无效');
      res.writeHead(200,{
        'Content-Type':'application/vnd.android.package-archive',
        'Content-Length':body.length,
        'Cache-Control':'no-store',
        'Content-Disposition':'attachment; filename="StarBox.apk"'
      });
      res.end(body);
    }catch{return fail(503,'内置手机包缺失或校验失败');}
  }
}
module.exports={UpdateSource,checkManifest,comparable,newer,hash,limited,PRODUCTS};
