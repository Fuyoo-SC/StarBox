'use strict';
// Validate the exact bytes consumers will read, using the pinned public key.
const fs=require('node:fs');
const path=require('node:path');
const {checkManifest}=require('../app/update-source');
const {digest}=require('./sign-release.cjs');
const release=require('../version.json');
const name='starbox-update.json';

async function verify(dir,expected){
  const raw=fs.readFileSync(path.join(dir,name));
  const signature=fs.readFileSync(path.join(dir,name+'.sig'));
  const manifest=checkManifest(raw,signature);
  for(const field of ['version','build','channel','minProtocol']){
    if(manifest[field]!==release[field])throw Error('清单不属于当前候选 '+field);
  }
  const names=manifest.artifacts.map(a=>a.name);
  if(!expected.length||names.length!==expected.length||!names.every(n=>expected.includes(n))){
    throw Error('签名附件列表与预期不同');
  }
  for(const a of manifest.artifacts){
    const file=path.join(dir,a.name);
    const stat=fs.lstatSync(file);
    if(!stat.isFile()||stat.size!==a.size||await digest(file)!==a.sha256){
      throw Error('签名附件内容不一致 '+a.name);
    }
  }
  return {version:manifest.version,build:manifest.build,channel:manifest.channel,verified:names};
}
if(require.main===module){
  const [dir,...names]=process.argv.slice(2);
  verify(dir,names).then(v=>console.log(JSON.stringify(v))).catch(e=>{console.error(e.message);process.exitCode=1;});
}
module.exports=verify;
