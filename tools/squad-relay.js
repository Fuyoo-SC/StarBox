#!/usr/bin/env node
'use strict';
// 独立受控中继，不加载游戏、星声、面板、配对数据和房间密钥。
// 默认 127.0.0.1:8788。外网需显式设 SB_SQUAD_RELAY_BIND 和 SB_SQUAD_RELAY_KEY。
// 每个获准使用的星桥配置相同服务密钥、SB_SQUAD_RELAY_ADDR=主机:端口。
const {RelayServer} = require('../app/squad-cloud');
const server = new RelayServer({
  address:process.env.SB_SQUAD_RELAY_BIND || '127.0.0.1',port:Number(process.env.SQUAD_UDP_PORT || 8788)
});
server.start().then(({port})=>{
  console.log('StarBox 17.0.6 受控中继 UDP '+port);
  const periodic = setInterval(()=>console.log(JSON.stringify(server.stats())),60000);
  periodic.unref();
  const close = ()=>{ server.stop(); console.log(JSON.stringify(server.stats())); };
  process.once('SIGINT',close);
  process.once('SIGTERM',close);
}).catch(err=>{ console.error('中继未启动，'+(err.code || err.message)); process.exitCode = 1; });
