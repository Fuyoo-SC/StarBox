'use strict';
// HTTP checks over the extracted StarBridge candidate. No online checks or external redirects.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),crypto=require('node:crypto');
const {checkManifest}=require('../app/update-source');
const release=require('../version.json');
const hash=bytes=>crypto.createHash('sha256').update(bytes).digest('hex');

async function checkCatalogue(t,base,device){
  const index=require('../app/ship-index.json');
  const rows=Object.entries(index);
  assert.equal(rows.length,release.vehicleSet.ships+release.vehicleSet.other);
  const origin='http://starbox.harmony.invalid';
  const images=new Map();
  const headers={Authorization:'Bearer '+device.token,Origin:origin};
  let delivered=0,missing=0,aliases=0,rotated=0;
  async function request(name,entry){
    const key=name.toLowerCase();
    const response=await fetch(base+'/api/ship-image?cls='+encodeURIComponent(name),{
      headers,redirect:'error',signal:AbortSignal.timeout(4000)
    });
    assert.equal(response.headers.get('Access-Control-Allow-Origin'),origin);
    assert.match(response.headers.get('Cache-Control')||'',/\bno-store\b/);
    const included=entry?.status==='已核验交付';
    if(!included){
      assert.equal(response.status,404,key);
      const body=await response.json();
      assert.equal(body.ok,false);
      assert.ok(body.error);
      assert.equal(response.headers.get('X-Ship-Id'),null);
      return false;
    }
    assert.equal(response.status,200,key);
    assert.equal(response.headers.get('Content-Type'),'image/webp');
    assert.equal(response.headers.get('X-Ship-Id'),key);
    assert.equal(response.headers.get('X-Ship-Rotation'),String(entry.rotate));
    assert.ok([0,90].includes(entry.rotate));
    const exposed=response.headers.get('Access-Control-Expose-Headers').toLowerCase().split(/,\s*/);
    assert.ok(exposed.includes('x-ship-id')&&exposed.includes('x-ship-rotation'));
    const data=Buffer.from(await response.arrayBuffer());
    assert.equal(data.length,Number(response.headers.get('Content-Length')));
    assert.equal(hash(data),entry.sha256,key);
    assert.equal(data.toString('ascii',0,4),'RIFF');
    assert.equal(data.toString('ascii',8,12),'WEBP');
    images.set(entry.image,entry.sha256);
    return true;
  }
  for(const [key,entry] of rows){
    assert.equal(entry.classId.toLowerCase(),key);
    if(await request(entry.classId,entry)){
      delivered++;
      if(entry.rotate===90)rotated++;
    }else missing++;
    for(const name of entry.aliases||[]){
      await request(name,entry);
      aliases++;
    }
  }
  assert.ok(delivered>0);
  await request('StarBox_unknown_vehicle_987654321',null);
  t.diagnostic('AC06 / AC15-05: HTTP catalogue '+JSON.stringify({
    entries:rows.length,delivered,rotated,missing,aliases,uniqueFiles:images.size,
    unknownReturned404:true
  }));
}

async function checkPackages(t,base){
  const publicKey=fs.readFileSync(path.join(__dirname,'../app/release-public.pem'));
  assert.equal(hash(publicKey),release.updatePublicKeySha256);
  const read=async url=>{
    if(url!=='/')assert.match(url,/^\/[A-Za-z0-9_\-./]+$/);
    assert.doesNotMatch(url,/\/\/|\.\./);
    const response=await fetch(base+url,{redirect:'error',signal:AbortSignal.timeout(10000)});
    assert.equal(response.status,200,url);
    if(url.startsWith('/updates/'))assert.match(response.headers.get('Cache-Control')||'',/\bno-store\b/);
    const bytes=Buffer.from(await response.arrayBuffer());
    assert.equal(Number(response.headers.get('Content-Length')),bytes.length);
    return bytes;
  };
  const raw=await read('/updates/starbox-update.json');
  const signature=await read('/updates/starbox-update.json.sig');
  const manifest=checkManifest(raw,signature);
  for(const field of ['version','build','channel','minProtocol'])assert.equal(manifest[field],release[field],field);
  assert.deepEqual(manifest.artifacts.map(a=>a.name),['StarBox.apk']);
  const apk=manifest.artifacts[0],data=await read('/updates/StarBox.apk');
  assert.equal(data.length,apk.size);
  assert.equal(hash(data),apk.sha256);
  assert.equal(apk.versionCode,release.build);
  assert.equal(apk.packageName,release.products.find(p=>p.target==='Android').packageName);
  const wrong=await fetch(base+'/updates/StarBox.exe',{redirect:'error',signal:AbortSignal.timeout(5000)});
  assert.equal(wrong.status,404);
  await wrong.body.cancel();
  t.diagnostic('AC14: local signed APK over HTTP, size '+data.length+', SHA-256 '+apk.sha256+', only Android update exposed.');

  const web=await read('/web-manifest.json'),sig=await read('/web-manifest.json.sig');
  assert.ok(crypto.verify('RSA-SHA256',web,publicKey,Buffer.from(sig.toString().trim(),'base64')));
  const panel=JSON.parse(web);
  assert.equal(panel.product,'StarBox-Web');
  for(const field of ['version','build','channel','protocol'])assert.equal(panel[field],release[field],field);
  const names=new Set();
  for(const file of panel.files){
    assert.ok(!names.has(file.name));
    names.add(file.name);
    const bytes=await read('/'+file.name);
    assert.equal(bytes.length,file.size,file.name);
    assert.equal(hash(bytes),file.sha256,file.name);
    if(file.name==='index.html')assert.equal(hash(await read('/')),file.sha256);
  }
  for(const file of ['index.html','cockpit.js','atlas.js','fleet.css','locations.json','sw.js'])
    assert.ok(names.has(file),file);
  t.diagnostic('AC14: signed Web manifest and '+names.size+' HTTP resources match. Manifest SHA-256 '+hash(web)+'.');
}
module.exports={checkCatalogue,checkPackages};
