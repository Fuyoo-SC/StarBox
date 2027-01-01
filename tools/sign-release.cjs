'use strict';
// Detached signatures cover the exact serialized bytes, including the final newline.
const fs=require('node:fs'), path=require('node:path'), crypto=require('node:crypto');
const {checkManifest,PRODUCTS}=require('../app/update-source.js');
const REPO='https://github.com/Fuyoo-SC/StarBox/releases/download/';
async function digest(file){
 const h=crypto.createHash('sha256');
 for await(const chunk of fs.createReadStream(file))h.update(chunk);
 return h.digest('hex');
}
async function sign(folder,version,build,privateKey,files){
 const channel='test',artifacts=[];
 const key=crypto.createPrivateKey(fs.readFileSync(privateKey));
 if(key.asymmetricKeyType!=='rsa'||key.asymmetricKeyDetails.modulusLength<2048)throw Error('需要 2048 位或更强的 RSA 签名密钥');
 for(const name of files){
  if(!/^[a-zA-Z0-9_-][a-zA-Z0-9_.-]{0,96}$/.test(name)||/\.pem$/i.test(name))throw Error('禁止签署该文件名');
  const file=path.join(folder,name);
  if(!fs.lstatSync(file).isFile())throw Error('仅可签署普通文件');
  const item={name,size:fs.statSync(file).size,sha256:await digest(file),url:REPO+'v'+version+'/'+name,...PRODUCTS[name]};
  if(name==='StarBox.apk')Object.assign(item,{versionCode:build,packageName:'com.fuyoo.starbox'});
  if(name.endsWith('.exe')||name.endsWith('.msi'))item.arch='win-x64';
  artifacts.push(item);
 }
 const raw=Buffer.from(JSON.stringify({schema:1,channel,version,build,minProtocol:2,notes:process.env.SB_RELEASE_NOTES||'星盒测试版 · 设备授权、小队与辅助导航。请先退出游戏并保存设置。',artifacts},null,2)+'\n','utf8');
 const sig=crypto.sign('RSA-SHA256',raw,key).toString('base64');
 checkManifest(raw,sig);
 const target=path.join(folder,'starbox-update.json');
 fs.writeFileSync(target+'.sig',sig+'\n','ascii');
 fs.writeFileSync(target,raw);
 console.log('已签署并用内置公钥核验',version,build,files.join(', '));
}
if(require.main===module){
 const [folder,version,build,privateKey,...files]=process.argv.slice(2);
 if(!files.length)throw Error('用法 node sign-release.cjs 目录 版本 构建号 私钥文件 附件文件名…');
 sign(folder,version,Number(build),privateKey,files).catch(e=>{console.error(e.message); process.exitCode=1;});
}
module.exports={sign,digest};
