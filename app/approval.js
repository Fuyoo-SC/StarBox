'use strict';
const fs=require('node:fs');
const crypto=require('node:crypto');
const path=require('node:path');
const {secretEqual}=require('./device-trust');
const page=fs.readFileSync(path.join(__dirname,'approval.html'),'utf8');
// 17.0.7 #17a：二维码生成器内联进授权页——CSP 只放行带 nonce 的内联脚本，qr-gen.js 不能作外链引入，
// 因此启动时读入其源码填进页面的占位脚本标签（文件缺失时授权页其余功能照常，扫码区会显示提示）。
let qrGen='';
try{qrGen=fs.readFileSync(path.join(__dirname,'qr-gen.js'),'utf8');}catch{}
const pageWithQr=page.replace('/*SB_QR_GEN*/',()=>qrGen);
const local=/^(?:127\.0\.0\.1|::1|::ffff:127\.0\.0\.1)$/;
// The bridge window generates one random key per launch and passes it only through the
// child process environment (SB_LOCAL_ADMIN). It is never written to the web page, so even
// a local browser cannot call the bridge-only endpoints without the native window.
const bridgeKey=process.env.SB_LOCAL_ADMIN||'';
const bridgeHeader='x-starbox-local';
function localOnly(req,port){
  const host=req.headers.host;
  return local.test(req.socket.remoteAddress)&&['127.0.0.1:'+port,'localhost:'+port,'[::1]:'+port].includes(host)&&
    (!req.headers.origin||req.headers.origin==='http://'+host)&&
    !Object.keys(req.headers).some(name=>name==='forwarded'||name.startsWith('x-forwarded-')||name==='x-real-ip')&&
    (!req.headers['sec-fetch-site']||['none','same-origin'].includes(req.headers['sec-fetch-site']));
}
function bridgeCallAllowed(req){
  return bridgeKey.length>=32&&secretEqual(bridgeKey,req.headers[bridgeHeader]);
}
function handleApproval({req,res,p,port,trust,sendJson,readJsonBody,diagnose,version}){
  if(!localOnly(req,port))return sendJson(res,{ok:false,error:'只能在运行星桥的电脑上管理设备'},403);
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Cross-Origin-Resource-Policy','same-origin');res.setHeader('Referrer-Policy','no-referrer');
  if(p==='/devices'&&req.method==='GET'){
    const nonce=crypto.randomBytes(20).toString('base64');
    res.setHeader('Content-Security-Policy',"default-src 'none'; style-src 'nonce-"+nonce+"'; script-src 'nonce-"+nonce+"'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'");
    res.setHeader('Content-Type','text/html; charset=utf-8');
    res.end(pageWithQr.replaceAll('ADMIN_NONCE',nonce).replace('ADMIN_KEY',trust.adminKey));return;
  }
  // Bridge-only local API: loopback + per-launch key from the native process environment.
  // The browser admin key is deliberately not accepted here.
  // 17.0.7 #28：「始终允许新设备」开关，仅本机可改：上方 localOnly 已按回环地址、同源 Origin、无代理头
  // 拒绝一切非本机来源；本机其它进程本就能从 /devices 页读到管理口令，此处无需再叠加口令校验。
  if(p==='/api/local/devices/auto-approve'){
    if(req.method!=='POST')return sendJson(res,{ok:false},405);
    return readJsonBody(req,res,256,body=>{
      if(typeof body.on!=='boolean')return sendJson(res,{ok:false,error:'开关参数无效'},400);
      try{sendJson(res,trust.setAutoApprove(body.on));}
      catch(err){sendJson(res,{ok:false,error:err.status?err.message:'授权记录保存失败，请检查文件夹权限'},err.status||503);}
    });
  }
  if(p==='/api/local/devices'||p.startsWith('/api/local/devices/')){
    if(!bridgeCallAllowed(req))return sendJson(res,{ok:false,error:'请从星桥窗口打开设备授权'},403);
    if(p==='/api/local/devices'){
      if(req.method!=='GET')return sendJson(res,{ok:false},405);
      try{return sendJson(res,{...trust.list(),version:version||''});}
      catch(err){return sendJson(res,{ok:false,error:'设备授权记录暂时无法读取，请检查数据目录权限'},503);}
    }
    if(req.method!=='POST'||!['/api/local/devices/decide','/api/local/devices/revoke'].includes(p))return sendJson(res,{ok:false},404);
    return readJsonBody(req,res,2048,body=>{
      try{sendJson(res,p==='/api/local/devices/decide'?trust.decide(body):trust.revoke(body.deviceId));}
      catch(err){sendJson(res,{ok:false,error:err.status?err.message:'授权记录保存失败，请检查文件夹权限'},err.status||503);}
    });
  }
  if(!secretEqual(trust.adminKey,req.headers['x-starbox-admin']))return sendJson(res,{ok:false,error:'请重新打开设备管理'},403);
  if(p==='/manage/devices'&&req.method==='GET')return sendJson(res,{...trust.list(),version:version||'',diagnostics:diagnose()});
  if(req.method!=='POST'||!['/manage/decide','/manage/revoke'].includes(p))return sendJson(res,{ok:false},404);
  readJsonBody(req,res,2048,body=>{
    try{sendJson(res,p==='/manage/decide'?trust.decide(body):trust.revoke(body.deviceId));}
    catch(err){sendJson(res,{ok:false,error:err.status?err.message:'授权记录保存失败，请检查文件夹权限'},err.status||503);}
  });
}
module.exports={handleApproval,localOnly,bridgeCallAllowed};
