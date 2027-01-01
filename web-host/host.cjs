'use strict';
const fs=require('node:fs'),path=require('node:path');
const http=require('node:http'),https=require('node:https'),net=require('node:net');
const {Deploy,file,verify}=require('./releases.cjs');
const TYPES={'.html':'text/html; charset=utf-8','.js':'text/javascript; charset=utf-8','.css':'text/css; charset=utf-8','.json':'application/json; charset=utf-8','.sig':'text/plain','.webmanifest':'application/manifest+json','.ico':'image/x-icon','.svg':'image/svg+xml','.png':'image/png','.webp':'image/webp','.wav':'audio/wav','.woff2':'font/woff2'};
const metadata=v=>({ok:true,id:v.id,version:v.version,build:v.build,protocol:2,pending:!!v.pending,recovered:!!v.reason});
const send=(res,code,value)=>{
 const b=Buffer.from(JSON.stringify(value));
 res.writeHead(code,{'Cache-Control':'no-store','Content-Type':'application/json; charset=utf-8','Content-Length':b.length});res.end(b);
};
function bridgeOrigin(raw){
 const u=new URL(raw);
 if(!['http:','https:'].includes(u.protocol)||u.username||u.password||u.pathname!=='/'||u.hash||u.search||
    (u.hostname!=='localhost'&&net.isIP(u.hostname.replace(/^\[|\]$/g,''))===0&&u.protocol!=='https:'))throw Error('请输入固定的星桥地址，不带路径或口令');
 return u;
}
function proxy(base,path,req,res){
 // Only the operator can select the upstream. Never forward cookies, redirects, admin headers or a client-provided Host.
 if(!['POST','GET','HEAD'].includes(req.method))return send(res,405,{ok:false});
 if(/^\/api\/squad\/(?:internal|peer|remote)(?:[/?]|$)/i.test(path)||path.includes('\\')||path.includes('%2f')||
    /(?:[?&])(token|pass|code|secret|deviceToken|auth)=/i.test(path))return send(res,403,{ok:false,error:'不支持这种接口或认证方式'});
 const headers={'X-Forwarded-For':req.socket.remoteAddress||'unknown','Accept-Encoding':'identity'};
 for(const name of ['accept','authorization','x-device-token','x-mfd-token','x-mfd-control-token','content-type','content-length','last-event-id'])
  if(req.headers[name]!=null)headers[name]=req.headers[name];
 const upstream=(base.protocol==='https:'?https:http).request({protocol:base.protocol,hostname:base.hostname.replace(/^\[|\]$/g,''),port:base.port||undefined,
  method:req.method,path,headers,agent:false},reply=>{
   if(reply.statusCode>=300&&reply.statusCode<400){reply.destroy();return send(res,502,{ok:false,error:'不接受星桥重定向'});}
   const responseHeaders={'Cache-Control':'no-store, no-transform','X-Accel-Buffering':'no'};
   for(const key of ['content-type','content-length','content-disposition','x-ship-id','x-ship-rotation','retry-after'])if(reply.headers[key])responseHeaders[key]=reply.headers[key];
   res.writeHead(reply.statusCode,responseHeaders);res.flushHeaders();
   reply.on('error',()=>res.destroy());reply.pipe(res);
 });
 upstream.on('error',()=>{if(!res.headersSent&&!res.destroyed)send(res,502,{ok:false,error:'星桥未连接，请核对本机服务和部署地址'});else res.destroy();});
 upstream.setTimeout(path.startsWith('/events')?30000:90000,()=>upstream.destroy());
 req.on('aborted',()=>upstream.destroy());res.on('close',()=>upstream.destroy());req.pipe(upstream);
}
function create({deploy,bridge='http://127.0.0.1:8787',tls,publicOrigin}){
 const base=bridgeOrigin(bridge);
 const site=publicOrigin&&new URL(publicOrigin);
 if(site&&(!['http:','https:'].includes(site.protocol)||site.href!==site.origin+'/'||(tls&&site.protocol!=='https:')))
  throw Error('站点地址须含协议和主机，不能包含路径、口令或查询参数');
 const handler=async(req,res)=>{
  res.setHeader('Referrer-Policy','no-referrer');res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('Cache-Control','no-store');res.setHeader('X-Frame-Options','DENY');
  try{
   if(!req.url.startsWith('/')||req.url.startsWith('//')||/[\\\r\n]/.test(req.url)||!req.headers.host)return send(res,400,{ok:false});
   const host=new URL((site?.protocol||(tls?'https:':'http:'))+'//'+req.headers.host);
   const expected=site?.origin||host.origin;
   const local=req.socket.localAddress?.replace(/^::ffff:/,'');
   const hostname=host.hostname.replace(/^\[|\]$/g,'');
   const isLocal=hostname===local||(hostname==='localhost'&&['127.0.0.1','::1'].includes(local));
   const port=Number(host.port||(host.protocol==='https:'?443:80));
   const allowed=site?host.origin===expected:isLocal&&port===req.socket.localPort;
   if(!allowed||host.href!==host.origin+'/'||(req.headers.origin&&req.headers.origin!==expected)||
      (req.headers['sec-fetch-site']==='cross-site'&&req.headers['sec-fetch-mode']!=='navigate'))return send(res,403,{ok:false,error:'仅接受本站请求'});
   const u=new URL(req.url,host),p=u.pathname;
   for(const k of u.searchParams.keys())if(/^(token|pass|code|secret|auth|deviceToken)$/i.test(k))return send(res,400,{ok:false});
   if(p.startsWith('/api/')||p==='/events'||p.startsWith('/updates/')){
    if(!/^\/(?:events|(?:api|updates)\/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)*)$/.test(p))return send(res,404,{ok:false});
    return proxy(base,p+u.search,req,res);
   }
   if(p==='/_starbox/ready'&&req.method==='POST'){
    if(req.headers.origin!==expected||!/^application\/json/.test(req.headers['content-type']||''))return send(res,403,{ok:false});
    let body='';for await(const part of req){body+=part;if(body.length>180)return send(res,413,{ok:false});}
    let id;try{id=JSON.parse(body).id;}catch{return send(res,400,{ok:false});}
    return send(res,200,{ok:deploy.ready(id)});
   }
   if(!['GET','HEAD'].includes(req.method))return send(res,405,{ok:false});
   if(p==='/_starbox/health')return send(res,200,metadata(deploy.current()));
   if(['/', '/index.html','/favicon.ico'].includes(p)){
    const state=deploy.current(req.method==='GET'&&p!=='/favicon.ico');
    res.writeHead(302,{Location:'/releases/'+state.id+'/'+(p==='/favicon.ico'?'icons/favicon.ico':'index.html')});return res.end();
   }
   const target=/^\/releases\/([a-f0-9]{64})\/(.*)$/.exec(p);
   if(!target)return send(res,404,{ok:false});
   const id=target[1],name=target[2]||'index.html';
   try{
    const version=deploy.get(id);
    if(!version.files.has(name))return send(res,404,{ok:false});
    const payload=file(version,name);
    res.writeHead(200,{'Content-Type':TYPES[path.extname(name)]||'application/octet-stream','Content-Length':payload.length,
      'Cache-Control':name==='sw.js'||name.endsWith('.html')?'no-cache, must-revalidate':'public, max-age=31536000, immutable'});
    res.end(req.method==='HEAD'?undefined:payload);
   }catch(err){
    const active=deploy.read();
    if(active?.id===id&&active.previous)deploy.rollback('资源读取失败',active);
    return send(res,503,{ok:false,error:'网页文件不完整，请从首页重新打开'});
   }
  }catch{if(res.headersSent)res.destroy();else send(res,503,{ok:false,error:'部署未通过校验，请检查资源与签名'});}
 };
 const server=tls?https.createServer({...tls,minVersion:'TLSv1.2'},handler):http.createServer(handler);
 const timer=setInterval(()=>{try{if(deploy.read()?.pending)deploy.current();}catch{}},10000);
 timer.unref();server.on('close',()=>clearInterval(timer));
 return server;
}
async function cli(){
 const [mode='serve',arg]=process.argv.slice(2),env=process.env;
 const bundled=fs.existsSync(path.join(__dirname,'update-source.js'))?path.join(__dirname,'www'):path.join(__dirname,'../app/public');
 if(mode==='verify')return console.log(metadata(verify(arg||bundled)));
 const deploy=new Deploy(env.SB_WEB_STATE||path.join(__dirname,'deploy'));
 if(mode!=='serve'&&!deploy.read())deploy.activate(bundled);
 switch(mode){
  case 'activate':if(!arg)throw Error('请选择新版 www 目录');return console.log(metadata(deploy.activate(path.resolve(arg))));
  case 'rollback':return console.log(metadata(deploy.rollback()));
  case 'check':case 'update':return console.log(await deploy.update(arg?path.resolve(arg):null,mode==='update'));
  case 'status':return console.log(metadata(deploy.current()));
  case 'serve':break;
  default:throw Error('用法 node host.cjs serve | verify | status | check | update | activate | rollback');
 }
 const addr=env.SB_WEB_BIND||'127.0.0.1',port=Number(env.SB_WEB_PORT||8899);
 if(!!env.SB_WEB_CERT!==!!env.SB_WEB_KEY)throw Error('证书和私钥必须同时提供');
 const tls=env.SB_WEB_CERT?{cert:fs.readFileSync(env.SB_WEB_CERT),key:fs.readFileSync(env.SB_WEB_KEY)}:null;
 const server=create({deploy,bridge:env.SB_WEB_BRIDGE,tls,publicOrigin:env.SB_WEB_ORIGIN});
 server.on('error',e=>{console.error('无法启动网页服务',e.code);process.exitCode=1;});
 server.listen(port,addr,()=>{
  try{
   const state=deploy.startup(bundled);
   const origin=env.SB_WEB_ORIGIN||(tls?'https':'http')+'://'+(net.isIPv6(addr)?'['+addr+']':addr)+':'+server.address().port;
   console.log('星盒 Web '+state.version+' '+new URL(origin).origin+'/');
  }catch(error){
   server.close();
   reportFailure(error);
  }
 });
}
function reportFailure(error){
 const reasons={ENOSPC:'磁盘空间不足，未完成部署',EACCES:'无权读写部署目录或附件',EPERM:'无权修改部署文件',ENOENT:'文件不存在，请核对包与部署路径'};
 console.error('未完成',reasons[error.code]||error.message);
 process.exitCode=1;
}
module.exports={create,bridgeOrigin,metadata};
if(require.main===module)cli().catch(reportFailure);
