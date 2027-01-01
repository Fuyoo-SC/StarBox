'use strict';
// One trust ledger per bridge installation. This file never participates in version rollback.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const id = () => crypto.randomBytes(16).toString('hex');
const opaque = () => crypto.randomBytes(32).toString('base64url');
const sha = x => crypto.createHash('sha256').update(x).digest('hex');
const ID = /^[a-f0-9]{32}$/;
const secretEqual = (a,b) => typeof a === 'string' && typeof b === 'string'
  && a.length === b.length && crypto.timingSafeEqual(Buffer.from(sha(a)), Buffer.from(sha(b)));
const error = (status,message) => Object.assign(new Error(message), {status});
const label = (s,fallback) => String(s || '').replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim().slice(0,64) || fallback;
function atomic(file,value) {
  fs.mkdirSync(path.dirname(file), {recursive:true, mode:0o700});
  const temp=file+'.'+id()+'.part';
  let fd;
  try {
    fd=fs.openSync(temp,'wx',0o600);
    fs.writeFileSync(fd,JSON.stringify(value)+'\n');
    fs.fsyncSync(fd);
    fs.closeSync(fd); fd=undefined;
    fs.renameSync(temp,file);
  } finally {
    if(fd!==undefined) fs.closeSync(fd);
    try {fs.unlinkSync(temp);} catch {}
  }
}
function parse(file) {return JSON.parse(fs.readFileSync(file,'utf8'));}
// 17.0.7 #28：「始终允许新设备」开关（autoApprove，默认开启）与信任台账同文件持久化。
const fresh = () => ({schema:2,rev:0,autoApprove:true,devices:{}});
class DeviceTrust {
  constructor({dir, onRevoke=()=>{}, now=Date.now, ttl=120000, save=atomic}) {
    this.dir=dir; this.now=now; this.ttl=Math.min(120000,ttl); this.save=save; this.onRevoke=onRevoke;
    this.file=path.join(dir,'trusted-v2.json'); this.journal=path.join(dir,'revoking-v2.json');
    this.data=fresh(); this.pending=new Map(); this.sessions=new Map(); this.blocked=false; this.rate=new Map();
    this.adminKey=opaque();
    try {
      fs.mkdirSync(dir,{recursive:true,mode:0o700});
      if(!fs.existsSync(this.file))this.save(this.file,this.data);
      this.data=parse(this.file);
      // 老台账（17.0.6 及更早）没有 autoApprove 字段或值异常时，一律按默认开启处理。
      if(typeof this.data.autoApprove!=='boolean')this.data.autoApprove=true;
      if(this.data.schema!==2 || !Number.isSafeInteger(this.data.rev) || this.data.rev<0 ||
          !this.data.devices || typeof this.data.devices!=='object' || Array.isArray(this.data.devices))throw Error('ledger');
      for(const [k,d] of Object.entries(this.data.devices)) {
        if(!ID.test(k)||!d||d.id!==k||!Number.isSafeInteger(d.generation)||d.generation<1||
            d.generation>this.data.rev||typeof d.revoked!=='boolean'||
            (!d.revoked&&(!/^[a-f0-9]{64}$/.test(d.hash)||d.remember!==true||
              typeof d.platform!=='string'||typeof d.name!=='string')))throw Error('invalid entry');
      }
      if(fs.existsSync(this.journal)){
        const r=parse(this.journal);
        if(!ID.test(r.id)||!Number.isSafeInteger(r.generation)||r.generation<1)throw Error('journal');
        this.finishRevocation(r);
      }
      this.savedStamp=this.stamp();
      for(const d of Object.values(this.data.devices))if(!d.revoked)this.sessions.set(d.id,d);
    } catch {this.blocked=true;this.sessions.clear();}
  }
  stamp(){
    const stat=fs.statSync(this.file,{bigint:true});
    return [stat.ino,stat.size,stat.mtimeNs].join(':');
  }
  suspend(){
    this.blocked=true;
    this.pending.clear();
    const active=[...this.sessions.keys()];
    this.sessions.clear();
    for(const deviceId of active)this.onRevoke(deviceId);
  }
  // A second bridge or a file restore may have replaced this process's copy of the ledger.
  // Never let the older process overwrite or continue serving stale credentials.
  current(){
    if(this.blocked)return false;
    try{
      if(!fs.existsSync(this.journal)&&this.savedStamp===this.stamp())return true;
    }catch{}
    this.suspend();
    return false;
  }
  check(){if(!this.current())throw error(503,'设备授权存储异常，请在电脑上修复后再配对');}
  expire(){
    const now=this.now();
    for(const [key,p] of this.pending)if(now>=p.expiresAt){
      this.pending.delete(key);
      if(p.status==='approved')this.revoke(p.deviceId);
    }
    for(const [key,limit] of this.rate)if(now>=limit.until)this.rate.delete(key);
    for(const d of this.sessions.values())if(!d.remember&&now-d.lastActive>=30*60*1000)this.revoke(d.id);
  }
  request({name,platform},address){
    this.check();this.expire();
    const now=this.now(), bucket=this.rate.get(address)||{count:0,until:now+60000};
    if(this.pending.size>=48||++bucket.count>10)throw error(429,'请求过多，请稍后再试');
    this.rate.set(address,bucket);
    const requestId=id(),secret=opaque(),expiresAt=now+this.ttl;
    this.pending.set(requestId,{requestId,secretHash:sha(secret),expiresAt,status:'pending',
      name:label(name,'新设备'),platform:label(platform,'Web'),address:label(address,'未知地址'),time:now});
    return {ok:true,requestId,secret,expiresAt,ttlMs:this.ttl};
  }
  status({requestId,secret}){
    this.check();this.expire();
    const p=this.pending.get(requestId);
    if(!p)return {ok:true,status:'expired'};
    if(!secretEqual(p.secretHash,sha(String(secret||''))))throw error(403,'配对请求不匹配');
    if(p.status!=='approved')return {ok:true,status:p.status};
    const d=this.sessions.get(p.deviceId);
    if(!d||d.revoked)return {ok:true,status:'denied'};
    const result={ok:true,status:p.status,deviceId:p.deviceId,token:p.token,remember:d.remember};
    // One successful collection, never a second authorization or a reusable pairing code.
    this.pending.delete(requestId);
    return result;
  }
  decide({requestId,allow,remember}){
    this.check();this.expire();
    const p=this.pending.get(requestId);
    if(!p||p.status!=='pending')throw error(409,'申请已处理或过期');
    if(allow!==true){p.status='denied';return {ok:true,status:'denied'};}
    const deviceId=id(), token=deviceId+'.'+opaque();
    const d={id:deviceId,name:p.name,platform:p.platform,remember:remember===true,hash:sha(token),
      issued:this.now(),lastActive:this.now(),generation:this.data.rev+1,revoked:false};
    if(d.remember){
      const data={...this.data,rev:d.generation,devices:{...this.data.devices,[d.id]:d}};
      try{
        this.save(this.file,data);
        this.data=data;
        this.savedStamp=this.stamp();
      }catch{
        this.suspend();
        this.check();
      }
    }
    this.sessions.set(d.id,d);
    Object.assign(p,{status:'approved',deviceId,token});
    return {ok:true,status:p.status,deviceId};
  }
  // 17.0.7 #28：「始终允许」当前值——true 时新配对申请在 server.js 里即到即按「同意+记住」放行。
  autoApprove(){return this.data.autoApprove===true;}
  // 只允许本机授权页/星桥窗口经 approval.js 的本机开关接口改写，与台账同一原子写通道。
  setAutoApprove(on){
    this.check();
    const value=on===true;
    if(this.data.autoApprove===value)return {ok:true,autoApprove:value};
    const data={...this.data,autoApprove:value};
    try{
      this.save(this.file,data);
      this.data=data;
      this.savedStamp=this.stamp();
    }catch{
      this.suspend();
      this.check();
    }
    return {ok:true,autoApprove:this.data.autoApprove};
  }
  lookup(token){
    if(this.blocked||typeof token!=='string'||token.length!==76)return null;
    const d=this.sessions.get(token.slice(0,32));
    if(!d||d.revoked||!secretEqual(sha(token),d.hash)||!this.current())return null;
    if(!d.remember&&this.now()-d.lastActive>=30*60*1000){this.revoke(d.id);return null;}
    d.lastActive=this.now();
    return d;
  }
  proof(deviceId,nonce){
    const d=this.sessions.get(deviceId);
    return (d&&!d.revoked&&this.current()&&/^[a-zA-Z0-9_-]{8,64}$/.test(nonce))?
      crypto.createHmac('sha256',Buffer.from(d.hash,'hex')).update(nonce).digest('hex'):'';
  }
  list(){
    this.current();
    this.expire();
    return {ok:true,blocked:this.blocked,requests:[...this.pending.values()].filter(x=>x.status==='pending')
      .map(({requestId,name,platform,time,address,expiresAt})=>({requestId,name,platform,time,address,expiresAt})),
      devices:[...this.sessions.values()].map(({id,name,platform,remember,issued,lastActive})=>({id,name,platform,remember,issued,lastActive}))};
  }
  finishRevocation(r){
    const data={...this.data,rev:Math.max(this.data.rev,r.generation),devices:{...this.data.devices,
      [r.id]:{id:r.id,revoked:true,generation:r.generation,when:r.when}}};
    this.save(this.file,data);this.data=data;
    this.savedStamp=this.stamp();
    fs.unlinkSync(this.journal);
  }
  revoke(deviceId){
    this.check();
    const d=this.sessions.get(deviceId);
    if(!d)return {ok:true,alreadyGone:true};
    this.sessions.delete(deviceId);d.revoked=true;
    for(const p of this.pending.values())if(p.deviceId===deviceId){delete p.token;p.status='denied';}
    try{
      if(d.remember){
        const r={id:d.id,generation:this.data.rev+1,when:this.now()};
        this.save(this.journal,r);
        this.finishRevocation(r);
      }
    }catch{
      this.suspend();
      this.check();
    }finally{
      this.onRevoke(deviceId);
    }
    return {ok:true};
  }
}
function bearer(req){
  const auth=req.headers.authorization||'';
  const m=auth.match(/^Bearer ([\w.-]+)$/i);
  return m?m[1]:req.headers['x-device-token']||req.headers['x-mfd-token']||'';
}
module.exports={DeviceTrust,secretEqual,bearer,atomic};
