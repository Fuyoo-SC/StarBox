'use strict';
// Controlled release metadata. No request to a live repository or user profile.
const {test} = require('node:test');
const assert = require('node:assert/strict');
const {sign,generateKeyPairSync} = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const {checkManifest,comparable,newer,limited,UpdateSource,PRODUCTS} = require('../app/update-source');
const {publicKey,privateKey} = generateKeyPairSync('rsa',{modulusLength:2048});
const base='https://github.com/Fuyoo-SC/StarBox/releases/download/';
const current='17.0.6-Alpha1261227_7';
const next='17.0.6-Alpha1261227_8';
const web='StarBox-Web.zip';
const bridge='StarBridge.exe';
const manifest='starbox-update.json';
function fixture(name=web,version=next,build=65){
  const entry={name,sha256:'a'.repeat(64),size:2048,url:base+'v'+version+'/'+name,...PRODUCTS[name]};
  if(name.endsWith('.exe'))entry.arch='win-x64';
  if(name.endsWith('.apk'))Object.assign(entry,{versionCode:build,packageName:'com.fuyoo.starbox'});
  return {schema:1,channel:'test',version,build,minProtocol:2,artifacts:[entry]};
}
function signed(j,key=privateKey){
  const raw=Buffer.from(JSON.stringify(j)+'\n');
  return [raw,sign('RSA-SHA256',raw,key).toString('base64')];
}
test('AC14-01 | numeric prerelease precedence, release promotion and malformed labels',()=>{
  const labels=['17.0.5',current,next,'17.0.6Alpha1261227_10','17.0.6Beta11','17.0.6-RC2','17.0.6','17.0.7'];
  for(const [a,first] of labels.entries()){
    for(const [b,second] of labels.entries())assert.equal(newer('v'+first,second),a>b);
  }
  for(const invalid of ['',' 17.0.6','17.0.6\n','17.0.6Sigma','17.0.6-Alpha','017.0.6','17.0.6-RC1_','17.0.6Alpha1234567890123456','17.0.7+unsigned',null]){
    assert.equal(comparable(invalid),null);
    assert.throws(()=>newer(invalid,current));
  }
});
test('AC14-04/05 | detached signature, protocol, target, platform and package identity',()=>{
  const verify=j=>checkManifest(...signed(j),publicKey);
  for(const name of Object.keys(PRODUCTS))assert.equal(verify(fixture(name)).artifacts[0].name,name);
  const old=fixture(bridge);
  delete old.artifacts[0].product;
  delete old.artifacts[0].target;
  verify(old);
  for(const [name,changes] of [[web,{product:'StarBridge'}],[web,{target:'Android'}],[bridge,{arch:'win-arm64'}],
    ['StarBox.apk',{versionCode:64}],['StarBox.apk',{packageName:'unknown'}],[web,{size:0}],[web,{url:'https://example.invalid'}]]){
    const j=fixture(name);
    Object.assign(j.artifacts[0],changes);
    assert.throws(()=>verify(j));
  }
  for(const changes of [{build:0},{build:2**32},{schema:9},{minProtocol:3},{channel:'stable'},{version:'v'+next},{artifacts:[]}]){
    assert.throws(()=>verify({...fixture(),...changes}));
  }
  const repeated=fixture();
  repeated.artifacts.push(repeated.artifacts[0]);
  assert.throws(()=>verify(repeated));
  const [raw,sig]=signed(fixture());
  assert.throws(()=>checkManifest(raw,sig+'!',publicKey));
  assert.throws(()=>checkManifest(Buffer.concat([raw,Buffer.from(' ')]),sig,publicKey));
  assert.throws(()=>checkManifest(raw,sig));
});
test('AC14-04 | redirect, partial transfer, limits and source errors',async()=>{
  const url=base+'v'+next+'/'+web;
  const redirect=target=>new Response(null,{status:302,headers:{location:target}});
  let count=0;
  await assert.rejects(limited(url,32,async()=>{count++;return redirect('https://example.invalid');}),/不受信任/);
  assert.equal(count,1);
  await assert.rejects(limited(url,32,async()=>redirect(url)),/次数过多/);
  await assert.rejects(limited(url,4,async()=>new Response('12345')),/过大/);
  await assert.rejects(limited(url,8,async()=>new Response(null,{status:429})),/限流/);
  await assert.rejects(limited(url,8,async()=>new Response(null,{status:403})),/拒绝访问/);
  await assert.rejects(limited(url,8,async()=>new Response(null,{status:403,headers:{'x-ratelimit-remaining':'0'}})),/限流/);
  await assert.rejects(limited(url,8,async()=>new Response(null,{status:404})),/有效附件/);
  const broken={ok:true,status:200,body:(async function*(){yield Buffer.from('abc');throw Error('offline');})()};
  await assert.rejects(limited(url,8,async()=>broken),/offline/);
  assert.equal((await limited(url,3,async u=>u===url?redirect('https://release-assets.githubusercontent.com/local'):new Response('abc'))).toString(),'abc');
});
test('AC14-02/03 | independent product discovery, request coalescing and cache isolation', {skip: !process.env.SB_UPDATE_TEST_KEY}, async()=>{
  const testKey=fs.readFileSync(path.resolve(process.env.SB_UPDATE_TEST_KEY));
  const replies=new Map();
  const entries=[];
  for(const j of [fixture(web),fixture(bridge,'17.0.7',66)]){
    const tag='v'+j.version;
    const [raw,sig]=signed(j,testKey);
    replies.set(base+tag+'/'+manifest,raw);
    replies.set(base+tag+'/'+manifest+'.sig',sig);
    entries.push({tag_name:tag,draft:false,assets:[j.artifacts[0].name,manifest,manifest+'.sig'].map(name=>({name}))});
  }
  let requests=0;
  const get=async url=>{
    requests++;
    if(url.startsWith('https://api.github.com/'))return Response.json(entries);
    assert.ok(replies.has(url));
    return new Response(replies.get(url));
  };
  const source=new UpdateSource({version:current,build:64,get});
  const [one,two,other]=await Promise.all([source.check(web),source.check(web),source.check(bridge)]);
  assert.equal(one.latest,next);
  assert.deepEqual(two,one);
  assert.equal(one.available,true);
  assert.equal(other.latest,'17.0.7');
  assert.equal(requests,6);
  await source.check(web);
  assert.equal((await source.check('../other.exe')).ok,false);
  assert.equal(requests,6);
  assert.equal((await source.check('StarBox.apk')).ok,false);
  for(const [version,build] of [[current,65],[next,64],[next,66],['17.0.7',65]]){
    const mismatched=new UpdateSource({version,build,get});
    assert.match((await mismatched.check(web)).error,/构建号/);
  }
  for(const [version,build] of [[next,65],['17.0.7',66]]){
    const upToDate=await new UpdateSource({version,build,get}).check(web);
    assert.equal(upToDate.ok,true);
    assert.equal(upToDate.available,false);
  }
  replies.set(base+'v'+next+'/'+manifest+'.sig','invalid');
  const bad=new UpdateSource({version:current,build:64,get});
  assert.match((await bad.check(web)).error,/签名/);
  assert.equal((await bad.check(bridge)).ok,true);
});
