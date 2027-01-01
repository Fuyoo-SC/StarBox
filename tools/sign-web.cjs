'use strict';
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {hash,comparable}=require('../app/update-source.js');
const NAME='web-manifest.json';
function sign(folder,keyFile,version,build){
 const publicKey=fs.readFileSync(path.resolve(__dirname,'../app/release-public.pem'));
 if(!comparable(version)||build<65||!Number.isSafeInteger(build))throw Error('网页版本无效');
 const files=[];
 for(const f of fs.readdirSync(folder,{recursive:true}).sort()){
  const n=f.replaceAll('\\','/'),file=path.join(folder,f);
  if(n===NAME||n===NAME+'.sig'||fs.lstatSync(file).isDirectory())continue;
  if(!fs.lstatSync(file).isFile()||!/^([a-z0-9_-]+\/)*[a-z0-9_-][a-z0-9_.-]*\.(html|css|js|json|png|ico|svg|webmanifest|woff2|webp|wav)$/i.test(n))
   throw Error('未知的网页资源 '+n);
  const bytes=fs.readFileSync(file);
  if(!bytes.length||bytes.length>33554432)throw Error('网页资源大小不符合要求');
  files.push({name:n,size:bytes.length,sha256:hash(bytes)});
 }
 for(const name of ['style.css','cockpit.js','cockpit-data.js','bridge-client.js','index.html','locations.json','sw.js','lang.js','manifest.webmanifest','atlas.js','fleet.js','fleet.css','release-client.js']){
  if(!files.some(f=>f.name===name))throw Error('缺少必需文件 '+name);
 }
 const raw=Buffer.from(JSON.stringify({schema:1,channel:'test',product:'StarBox-Web',protocol:2,version,build,files},null,2)+'\n');
 const sig=crypto.sign('RSA-SHA256',raw,fs.readFileSync(keyFile));
 if(!crypto.verify('RSA-SHA256',raw,publicKey,sig))throw Error('测试签名与内置公钥不匹配');
 fs.writeFileSync(path.join(folder,NAME),raw);
 fs.writeFileSync(path.join(folder,NAME+'.sig'),sig.toString('base64')+'\n');
 return {id:hash(raw),version,build,files:files.length};
}
module.exports=sign;
if(require.main===module){
 const [folder,keyFile,version,build]=process.argv.slice(2);
 console.log(sign(folder,keyFile,version,+build));
}
