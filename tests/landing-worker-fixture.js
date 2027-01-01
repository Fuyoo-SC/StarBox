'use strict';
// Child of bridge-replay.cjs only. Preserve the bridge and VoiceManager, drive just the
// worker transport to exercise late success and failure without any audio devices.
const assert=require('node:assert/strict');
const path=require('node:path'),os=require('node:os');
const {once}=require('node:events');
const {VoiceManager}=require('../app/voice-manager');

if(require.main===module&&process.env.SB_WORKER_FIXTURE==='1'){
  const dir=path.resolve(process.env.SB_STATE_DIR||'.');
  assert.equal(path.dirname(dir),path.resolve(os.tmpdir()));
  assert.match(path.basename(dir),/^starbox-grpc-[\w-]+$/);
  assert.equal(process.env.SB_BIND,'127.0.0.1');
  assert.equal(process.env.SB_NO_SQUAD,'1');
  assert.match(process.env.SC_TELEMETRY_HOST,/^127\.0\.0\.1:\d+$/);
  assert.notEqual(process.env.SC_TELEMETRY_HOST,'127.0.0.1:2942');
  assert.equal(typeof process.send,'function');
  VoiceManager.prototype.ensureStarted=async function(){this.ready=true;};
  VoiceManager.prototype.rpc=async function(command,args){
    if(command==='start'||command==='status')return {ready:true};
    if(command!=='landing_hint')throw Error('Unexpected worker command in isolated test');
    process.send({hint:args.action});
    if(args.action==='start'){
      const [reply]=await once(process,'message');
      if(reply==='timeout')throw Error('模拟语音响应超时');
      if(reply!=='ok')throw Error('模拟语音服务失败');
    }
    return {ready:true};
  };
  require('../app/server');
}
