# StarBox 17.0.6Beta 「小队远程信息共享」协议规范（冻结）

> 本文件是 17.0.6Beta 小队功能的唯一协议依据。字段名、路径、事件名冻结，任何实现必须与此一致；
> 需要扩展时只能新增可选字段，不得改名/改语义。参考来源：`本地记录/StarBox-17.0.6-小队远程信息共享-执行方案.md`。

## 0. 红线

- 只读遥测，不读内存、不注入、不改游戏文件、不模拟键鼠；**任何远程/小队消息都不得触发 `TriggerGameAction`**。
- 不做敌方识别 / 交战建议；只共享队员主动上报的本机摘要白名单。
- 手动加入：`房主IP:8787 + 6位小队码` 或粘贴邀请码；**禁止** mDNS/局域网扫描自动发现、禁止自动填配对码或设备令牌。
- 无云端、无账号、无遥测上传；纯局域网 HTTP + UDP P2P（公共 STUN 仅取映射地址）+ 可选自建中继（只转发密文）。
- 本机 `/api/squad/*`（remote 除外）全部要求现有设备 token / 配对码；远程端点只认小队码并限流。

## 1. 角色与拓扑

- 星型：`host`（聚合节点，任何人的桥接）+ `member`（1–7 人，总上限 8 人）。
- UI **只连自己本机桥接**：squad 状态、事件全部由本机桥接经现有 `/events` SSE 的 `squad` / `squad_event` 事件推给 Web/桌面/鸿蒙/Android。
- 房主维护 `members`、计算状态与事件、广播同一份 `RoomSnapshot`；房间不持久化（房主退出/重启即解散）。
- 两套传输共用同一套消息：LAN HTTP（成员 POST 到房主 `/api/squad/remote/*` + 订阅房主 SSE）与 UDP P2P/中继。

## 2. 多开 / 状态文件

- `statePath(name) = path.join(process.env.SB_STATE_DIR || __dirname, name)`；`.pairing`、`.device-token` 也走它。
- 端口：`PORT`（默认 8787）、`SQUAD_UDP_PORT`（默认 8788）、`MFD_PAIRING`、`MFD_DEMO=1`、`SB_SQUAD_RELAY=1`、`SB_SQUAD_STUN="host:port,host:port"`、`SB_SQUAD_RELAY_ADDR="host:port"`。
- `.squad-identity.json`：`{ "hostId":"h_xxxxxxxx", "memberId":"m_xxxxxxxx", "alias":"", "relay":"", "shareLocation":false }`（id 为前缀 + 8 位随机 hex，首次生成后持久）。
- 房间口令/邀请码仅在内存；`rotate` 后旧码立即失效（旧成员按 memberId 保留）。

## 3. MemberSummary（4.1）

```json
{
  "v": 1, "id": "m_3fa9c2d1", "name": "Fuyoo", "role": "member",
  "ts": 1767000000000, "rev": 1234,
  "locomotion": "SEATED", "location": "",
  "ship": {
    "name": "AURORA MK2", "className": "RSI_Aurora_Mk2", "maker": "Roberts Space Industries",
    "type": "SPACESHIP", "health": 0.82, "shield": 0.64, "faces": [0.6, 0.7, 0.6, 0.65],
    "landed": false,
    "quantum": { "state": "QUANTUM_TRAVEL_STATE_TRAVELING", "dest": "Hurston", "etaSeconds": 42.0 }
  },
  "vitals": { "health": 0.95, "oxygen": 0.98 },
  "downed": false, "dead": false
}
```

派生规则（`app/squad-summary.js`）：

- `name`：`frame.actor.state.playerName` → 空则本地 alias → 空则 `"队员-" + id 后 4 位`；去控制字符，最长 24 字符。
- `ship`：仅 `frame.vehicle.state` 存在时生成。`name` 去掉 `SeatDashboard / Pilot SeatDashboard / Pilot_SeatDashboard / Dashboard` 后缀（与 Android `Snapshot.cleanVehicleName` 一致，且只取首行）；`className` 同样去后缀；`maker = manufacturer`；`type` = 枚举尾段（`SPACESHIP / GROUND / GRAVLEV / BOAT …`）；`health = clamp01(v.health)`（缺失 null）；`shield = clamp01(v.shields.level)`；`faces = (v.shields.faces||[]).slice(0,4).map(clamp01)`；`landed = v.flight?.state?.isLanded ?? null`；`quantum` 仅 `v.quantumTravel` 存在时 `{state, dest: destination?.displayName || destination?.id || '', etaSeconds: etaSeconds ?? null}`。
- `vitals`：`health = current/max`（max>0），`oxygen = current/max`；无则 null。
- `downed/dead`：状态机：`GAME_EVENT_TYPE_ACTOR_DOWNED` → downed=true, dead=false；`..._DEAD` → dead=true, downed=false；`..._RESPAWN` → 都 false。无事件不重置；`hello`/重连归零。
- 不上报：`uecBalance`、`crimeStat`、`trackedContract`、`jurisdiction`、坐标、`SC_PASSPHRASE`、任何 token/key、原始帧、seatName、武器细节。`location` 只有本机 `shareLocation=true` 才填（默认空串）。
- 房主服务端过滤：按白名单逐字段重建对象，丢额外字段；字符串 `trim().slice(0,24/48)` 去控制字符；数字 `Number.isFinite` 后 clamp；摘要 JSON ≤ 8KB（超限 413/400）。

## 4. RoomSnapshot（4.2）

```json
{
  "v": 1, "type": "squad.room", "roomId": "SQ-7K2M", "roomName": "Fuyoo 的小队",
  "ts": 1767000000123, "seq": 88, "maxMembers": 8,
  "hostId": "h_ab12cd34", "selfId": "m_3fa9c2d1",
  "members": [
    {
      "id": "h_ab12cd34", "name": "Fuyoo", "role": "host",
      "online": true, "stale": false, "transport": "local", "latencyMs": 0,
      "updatedAt": 1767000000000, "state": "ok",
      "ship": { "...同第 3 节 ship..." }, "vitals": { "health": 0.95, "oxygen": 0.98 },
      "downed": false, "dead": false, "locomotion": "SEATED", "location": ""
    }
  ]
}
```

- `roomId = "SQ-" + 4 位 base32（去掉 0/O/1/I）`；小队码 `code` = 6 位数字。
- `transport`：成员到房主的链路 `lan | p2p | relay | local`。
- 排序：`host` 第一；其余按 `downed > dead > critical > hurt > ok > offline`，同级 `updatedAt` 降序，再 name。
- 状态派生（房主算，端只显示）：`offline` = `!online`（12s 无消息）；`stale` = online 但 4–12s 无消息（仍显示旧值，淡化 + 数据延迟）；`dead` > `downed` > `critical`（ship.health≤0.25 或 vitals.health≤0.25 或 ship.shield≤0.05）> `hurt`（ship.health≤0.6 或 vitals.health≤0.6 或 ship.shield≤0.3）> `ok`。
- 心跳：成员 500ms 最多上报一次，仅变化或 ≥2s 心跳；房主状态变化立即扇出，另外 ≥2Hz 心跳；stale 4s、offline 12s。
- `selfId`：每个本机桥接发给本机 UI 前注入本人 id（房主 = hostId，成员 = memberId）。

## 5. SquadEvent（4.3）

```json
{ "v":1, "roomId":"SQ-7K2M", "ts":1767000001000, "type":"member.downed",
  "memberId":"m_3fa9c2d1", "name":"Fuyoo", "state":"downed" }
```

- `type`：`member.downed | member.dead | member.respawn | member.low_hull | member.shield_break | member.offline | member.online | member.kicked | room.disbanded`。
- 限频（房主按 `(memberId,type)`）：倒地/阵亡/重生即时，去重 5s；低船体/破盾 30s；online/offline 不语音只 toast。
- 房主广播给所有成员（含自己端）；各端语音只播报 **非自己** 的 `member.downed / member.dead / member.low_hull / member.shield_break / member.respawn`，遵守 `mute`、`squadVoiceAlerts` 开关；推荐端侧调用 `POST /api/voice/speak {text}`。
- `member.kicked`：被踢成员本机收到后退出房间并在 UI 提示；`room.disbanded`：房主解散，成员本机清空房间并在 UI 提示。

## 6. HTTP API（本机 :8787）

除 `remote` 外全部走现有 `authorized()`。

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| GET | `/api/squad/state` | — | `{ok, enabled:true, role:"host"|"member"|null, room:RoomSnapshot|null, selfId, invite:string|null, transport, udpPort, code:string|null, error}`（`room` 含 selfId；`invite` 仅房主返回） |
| POST | `/api/squad/create` | `{roomName?, maxMembers?:8, alias?, shareLocation?:false}` | 同 state；启动 LAN HTTP 服务（复用 :8787）+ UDP 8788 listener + STUN |
| POST | `/api/squad/join` | `{inviteCode}` 或 `{host:"192.168.1.10:8787", code:"482913", alias?}` | 先 LAN HTTP（3s 超时）；失败且邀请码含 P2P 端点则 UDP（20s）；错误 `{ok:false,error:"bad_code"|"unreachable"|"p2p_failed"|"room_full"|"bad_request",hint}` |
| POST | `/api/squad/leave` | — | host=解散并通知成员；member=退出并通知房主 |
| POST | `/api/squad/rotate` | — | host：重生成小队码 + 邀请码（旧成员保留） |
| POST | `/api/squad/kick` | `{memberId}` | host：踢人并通知成员端（`member.kicked`） |
| POST | `/api/squad/config` | `{alias?, shareLocation?, squadVoiceAlerts?}` | 本地配置（alias/shareLocation/relay 持久到 `.squad-identity.json`） |
| POST | `/api/squad/relay` | `{relay:"host:port"}` | 设置自定义中继并重试 P2P/中继（存 `.squad-identity.json`） |
| GET | `/api/squad/invite` | — | `{ok, invite, roomId, code, expiresAt}`（房主） |

### Remote API（LAN HTTP，供其他桥接调用；加入 `publicApi` 白名单仅限 `/api/squad/remote/` 前缀；内部校验 code + 每 IP 限流）

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| POST | `/api/squad/remote/hello` | `{v:1, roomId, code, memberId, name, version, nonce}` | `{ok:true, hostId, room, heartbeatMs:500, maxMembers}`；错码 403，按 IP 限流（10 次/分钟锁 60s） |
| POST | `/api/squad/remote/summary` | `{code, roomId, memberId, seq, rev, summary}` | `{ok:true}`；8KB 上限；非成员/错码 403 |
| GET | `/api/squad/remote/events?roomId=&memberId=&code=` | SSE | `event: room` data RoomSnapshot（无 selfId）；`event: squad_event`；15s `: ping` |
| POST | `/api/squad/remote/leave` | `{roomId, memberId, code}` | `{ok:true}` |

### 主 `/events` SSE 新增事件（同一条连接）

- `event: squad` → `RoomSnapshot`（含 `selfId`；状态变化立即推 + ≥2Hz 心跳；未加入房间不推）。
- `event: squad_event` → 第 5 节 SquadEvent（含本机事件；端侧自行过滤自己）。
- `/events` 连接建立时若已在房间，立即补发一次 `squad`。
- `broadcastSquad` / `broadcastSquadEvent` 独立于原 `frame` 45ms 节流，不影响 20Hz。

## 7. 邀请码（4.5）

`SBX1-` + base64url(无 padding) 的 UTF-8 JSON：

```json
{ "v":1, "r":"SQ-7K2M", "c":"482913", "n":"Fuyoo 的小队", "id":"h_ab12cd34",
  "pk":"<32B X25519 公钥 base64url>", "ep":["192.168.1.10:8788","203.0.113.5:51234"],
  "relay":"", "exp":1767020000000 }
```

- `ep` = LAN 地址 + STUN srflx 候选；`exp` 默认 6 小时；`rotate` 后失效。邀请码即凭证，UI 提示只发给队友。

## 8. UDP P2P / 中继（4.6）

- `dgram` + `crypto`，零第三方依赖；数据报 ≤ 1200 字节；JSON UTF-8。host/relay 监听 `SQUAD_UDP_PORT`（8788），member 用随机源端口。
- 握手（明文，不含敏感数据）：
  - `PUNCH`: `{v:1,t:"p",room,from,pk,nonce,tag}`；`tag = HMAC-SHA256(key=code, "p|"+room+"|"+from+"|"+nonce+"|"+pk)` base64url。
  - `PUNCH_ACK`: `{v:1,t:"a",room,from:<hostId>,to:<memberId>,pk,nonce,tag}`；`tag = HMAC-SHA256(key=code, "a|"+room+"|"+from+"|"+to+"|"+nonce+"|"+pk)`。
  - 成员每 700ms 向所有候选 `ep` 发 PUNCH；host 校验通过后记录 `memberId → rinfo` 并回 PUNCH_ACK；双方 `X25519(priv, peer_pk)` → `HKDF-SHA256(shared, salt=roomId, info="starbox-squad-v1", 32)` 得会话 key。
- 数据包：`{v:1,t:"d",room,from,n,ct}`；`ct = base64url(AES-256-GCM(key, nonce=12B: 4B 0 || 8B counter, plaintext, AAD="d|v1|"+room+"|"+from+"|"+n))`；`n` 为每 sender 单调递增十进制字符串；接收端拒绝重复/回退/解密失败；单包 >1200B 丢弃。
- 分片：明文 JSON 若压缩前 > 900B：`gzipSync` → base64url → 按 850 字符切片，逐片单独加密发送，明文 `{m:"__frag", sid:"<8hex>", idx, cnt, data}`；接收端按 `sid` 5s 内重组后 gunzip+parse；最多 32 片。`room` 快照必须走此路径（8 人约 3–4KB）。
- 中继：`SB_SQUAD_RELAY=1` 或 `--squad-relay` 的桥接监听同一 UDP 端口。注册 `{v:1,t:"reg",room,id}`；映射 `room:id → rinfo`（90s 过期，收到数据刷新）；转发包 `{v:1,t:"fwd",room,to,from,payload}` → `payload` 为 base64url 的原始加密 datagram，relay 原样发出（源为 relay）；中继不持有会话 key，只见 room/id/长度。
- 传输选择：成员同时尝试直连候选与 relay；直连握手成功且先回包 → `p2p`，否则经 relay → `relay`；LAN HTTP 成功 → `lan`。20s 无任何响应返回 `p2p_failed` + 中文 hint。
- 安全：错 code HMAC 失败丢包；PUNCH 限速 5/s/IP；同 memberId 新地址仅 HMAC 合法时允许迁移。

## 9. 语音 PTT / speak

| 方法 | 路径 | 请求 | 响应 |
|---|---|---|---|
| POST | `/api/voice/ptt` | `{action:"press"}` 或 `{action:"release"}` | press: `{ok, status:"listening"|"unavailable", message?}`；release: `{ok, text, reply, status:"ready"|..., message?}`（超时 5s / 45s） |
| POST | `/api/voice/speak` | `{text, ttl?, priority?}` | `{ok, message}`（走 SpeechQueue，priority 默认 2，ttl 默认 20） |

- worker 新命令：`ptt_press`、`ptt_release`、`speak`；`_status_data()` 增加 `ptt:{status,last_text}`；`controls.ptt_enabled` 保持 `false`（绝不调用 `_start_ptt_listener()`、不监听全局热键）。
- 无麦克风 / 缺依赖 / 未配置 AI 大脑：返回明确可读的 `message/hint`，不崩溃。
- 依赖：`faster-whisper`、`sounddevice` 安装到 `voice/runtime/site-packages`；模型放 `voice/models/base/model.bin`（`_new_ptt` 以 `models/base/model.bin` 判断本地模型）。

## 10. 版本与产物（17.0.6Beta）

Android `versionCode 55 / versionName 17.0.6Beta`；HarmonyOS `17000601 / 17.0.6Beta`；桌面/桥接 `17.0.6-beta`（AppVersion / RuntimeStamp `17.0.6Beta`）；Web `VERSION = '17.0.6Beta'`，`sw.js` 缓存 `starbox-web-v17.0.6beta`。

---

# 附：v2 增量协议（17.0.6Beta 调整轮，2026-12-25）

> 增量契约原文见 `docs/squad-v2-contract.md`（前端 / Android / 后端共同遵守，已冻结）；本节是同一内容的合并版，并补充后端已落地的传输细节。
> 原则：**只增字段，不删除、不改名任何 v1 字段**；未实现 v2 的旧节点仍可互通（缺字段按“未知”处理：`ship.mode` 缺省 `""`、`micOn/speakerOn` 缺省 `true`、新 vitals 缺省 `null`）。
> 自测与实现报告见 `docs/squad-backend-report.md` §v2（`node tools/squad-selftest.js` 430 PASS / 0 FAIL）。

## 11. MemberSummary v2（2Hz 上报 → 房主 → RoomSnapshot.members[]）

在 v1 字段基础上新增（白名单仍禁止 uec / crimeStat / 合同 / 辖区 / 坐标 / seatName / token 等私密项）：

| 字段 | 来源 | 语义 |
|---|---|---|
| `ship.mode` | `vehicle.state.masterMode.mode` | `"SCM"` / `"NAV"` / `"STEALTH"` / `""`（缺省、未知、步行等）。`VEHICLE_MASTER_MODE_SCM`→SCM，`..._NAVIGATION`→NAV，`..._STEALTH`→STEALTH |
| `vitals.hunger` | `actor.vitals.hunger.current / max` | 0..1；无数据 `null` |
| `vitals.thirst` | `actor.vitals.thirst.current / max` | 0..1；无数据 `null` |
| `vitals.drug` | `actor.vitals.intoxicationLevel / 100` | 0..1（>0.20 视为异常）；兼容 `{current,max}` 对象；无数据 `null` |
| `vitals.radiation` | `actor.environment.ambientRadiationRate` | 原始数值（>0.1 视为异常）；无数据/负值/非数值 `null` |
| `location` | `actor.location.hierarchy` 末项 `displayName` | ≤48 字符，`""`=未知；**始终共享**（不再受 `identity.shareLocation` 门控） |
| `micOn` | 本机对讲机配置（默认 `true`） | 麦克风开关；`false` 时其他成员栏显示角标 |
| `speakerOn` | 本机对讲机配置（默认 `true`） | 扬声器开关；`false` 时其他成员栏显示角标 |

- 阈值（仅前端展示用，不新增服务端事件）：饥饿异常 `hunger < 0.50`；水分异常 `thirst < 0.50`；血药浓度异常 `drug > 0.20`；辐射异常 `radiation > 0.1`；死亡（`vitals.health === 0` / `state=dead`）→ 红色主题。
- RoomSnapshot 仍受 ≤8KB 上限（新增字段很小，8 人满员仍 2 片 / 最慢 1153B 数据报）。
- `micOn` / `speakerOn` 变更后本机立即触发一次上报（实测对端可见 ≤ 0.4s，满足 ≤1s 要求）。

## 12. 巡航（NAV）护盾告警门控

- `ship.mode === "NAV"`：
  - `detectMemberEvents` **不发** `member.shield_break`（`low_hull` / `downed` / `dead` / `respawn` 等 v1 事件不变）；
  - `deriveState` 不用护盾判 `critical` / `hurt`（只看船体与生命；`downed` / `dead` / `offline` 不变）；
  - RoomSnapshot 的 `members[].state` 在 NAV 下不会因护盾归零变成 critical / hurt。
- `ship.mode` 为 `"SCM"`、`"STEALTH"` 或 `""`：保持 v1 逻辑（未知按战斗处理）。
- 从 NAV 切回 SCM / STEALTH / `""`：恢复正常逻辑；**若切回时护盾仍 ≤0.05，后端会补报一次 `member.shield_break`**（进入战斗时护盾已破视为“达到阈值”，避免回到战斗却静默；见报告 §v2 偏差说明）。切到 NAV 时若护盾本就低，不会补报。

## 13. 对讲机 Radio 本机 API（需 `x-mfd-token`，公网 `/api/squad/remote/*` 不暴露配置）

### GET `/api/squad/state` 新增 `radio`

```jsonc
"radio": {
  "mode": "off" | "vox" | "ptt",   // off=关闭；vox=保持开启；ptt=按下说话
  "micOn": true, "speakerOn": true,
  "micVolume": 100, "speakerVolume": 100,   // 0..200 (%)
  "available": true,               // 音频设备/worker 是否可用；false 时 message 给出可读原因
  "active": false,                 // 是否正在房间内对讲（已入房且 mode != off）
  "transmitting": false,           // 本机当前是否在发音频：入房 && available && micVolume>0 && !语音识别挂起 && (vox?micOn:ptt按住)
  "message": "",
  // ---- 后端可选附加字段（只增不改，Web/Android 可忽略）----
  "captureOk": true, "playbackOk": true, "suspended": false,
  "txFrames": 0, "rxFrames": 0, "txBytes": 0, "rxBytes": 0, "dropFrames": 0,
  "txFirstHex": "", "rxFirstHex": ""
}
```

### POST `/api/squad/radio`

请求体（字段均可选，局部更新）：`{ "mode"?, "micOn"?, "speakerOn"?, "micVolume"?, "speakerVolume"?, "ptt"? }`
- `mode ∈ {"off","vox","ptt"}`；`micOn/speakerOn/ptt` 必须布尔；`micVolume/speakerVolume` 必须 0..200 的数字（取整）。
- 返回（HTTP 200）：`{ "ok": true, "radio": { …同 GET… } }`；校验失败：`{ "ok": false, "error": "bad_request", "message": "中文原因", "radio": { …当前未变… } }`；请求体非 JSON / 非对象 → 400 `bad_json` / `bad_request`。
- 持久化：`<SB_STATE_DIR>/.squad-radio.json`（与 identity 同目录），默认 `{mode:"off", micOn:true, speakerOn:true, micVolume:100, speakerVolume:100}`，重启保留；重启后不自动入房（`active:false`）。
- `ptt` 仅 `mode==="ptt"` 时有意义；切离 ptt 模式自动复位按住状态。

## 14. 对讲机音频传输（后端最终实现）

- **帧格式**：PCM s16le 单声道 8000 Hz，20 ms/帧 = 160 样本 = **320 字节**；JSON 内为标准 **base64（432 字符，含 `=` 填充）**。发送端增益按 `micVolume/100`，接收端按 `speakerVolume/100`（0..200%，int16 饱和）。
- **拓扑**：房主星型转发（发送者 → 房主 → 其余所有在线成员；**不回发给发送者**）。房主本机播放收到的成员音频（房主 `mode!=="off" && speakerOn` 时）。
- **LAN 链路**：
  - 成员 → 房主：`POST /api/squad/remote/audio`，body `{ code, roomId, memberId, seq, pcm }`；走 `/api/squad/remote/` 公网前缀（**无设备 token**，凭小队码/成员身份；错码 403、非成员 403，共用既有限流 10 次/分 → 锁 60s；请求体 >4KB → 413 `payload_too_large`；`pcm` 非法 → 400 `bad_audio`，**不计入**错码计数）。返回 `{ok:true}`（200）。
  - 房主 → 成员：房主为该成员已连接的 `GET /api/squad/remote/events` SSE 连接写 `event: audio`，data：`{ "v": 1, "roomId", "from": "<发送者 memberId>", "seq": <int>, "ts": <ms>, "pcm": "<base64>" }`（约 511 字节 JSON）。
- **UDP P2P / 自建中继链路**：明文 `{ m: "audio", from, seq, pcm }`（成员 → 房主为 `{ m: "audio", seq, pcm }`），仍按 v1 加密封装（AES-256-GCM，AAD 不变），整帧 ~630B < 800B 分片阈值 → **单包 ≤1200B，不分片**；中继只按 room 转发密文（日志仅 `room/to/from/bytes`）。
- **解码限制**：`pcm` 必须规范 base64，解码后 64..480 字节且为偶数（正常 320B）；否则丢弃 / 400 `bad_audio`。
- **接收门控**：仅在已入房、`mode !== "off"` 且 `speakerOn === true` 时播放；播放队列上限 10 帧（≈200 ms），满则丢最旧帧；采集停止/离房/被踢/解散/主机丢失后自动停采。
- **与语音识别互斥**：`POST /api/voice/ptt {action:"press"}` 成功进入 listening 后立即挂起对讲机采集（`transmitting=false, suspended=true`，worker 停采），`release` 到达即恢复（若 press 失败/无麦克风，立即恢复不残留挂起）。对讲机音频与 TTS 播报互不影响（不同流）。
- **日志红线**：后端/worker/中继日志均不输出 `pcm`、音频内容或明文玩家名（selftest 用抓包断言）。
- **worker 命令（内部 RPC，`voice/starvoice_worker.py`）**：`radio_status`、`radio_set {capture?, micVolume?, speakerVolume?}`、`radio_play {pcm}`；异步事件 `{event:"radio_audio", pcm}`（采集线程 50 帧/秒推送）、`{event:"radio_error", code, message}`。`_status_data()` 增 `radio`。`controls.ptt_enabled` 仍为 `false`，不监听热键。
- **离线自测环境变量**：`SB_SQUAD_RADIO_LOOPBACK=1` → worker 不碰真实声卡，采集线程产生确定性 20ms 回环帧（前 8 字节 `"SBRD" + u32le(seq)`，seq 从 1 递增），播放线程只计数并记录首帧头（`rxFirstHex`）。真实设备缺失/`sounddevice` 不可用 → `available:false` + 可读 `message`，其余 API 正常。
- **依赖**：无新增第三方依赖（`sounddevice` 已在 `voice/runtime/site-packages`）。

---

# 附：v3 增量协议（17.0.6Beta 第三轮调整，2026-12-25）

> 叠加在 v1（§0–§10）与 v2（§11–§14）之上，仅两项：**取消小队人数上限** + **新增 SquadEvent `member.quantum_interrupt`**。其余字段/接口/事件/阈值全部不变；只增不改。

## 15. 新增 SquadEvent：`member.quantum_interrupt`（量子跃迁中断，前端 4 秒黄色警告用）

事件形态与 v1 §5 其他 SquadEvent 完全一致（走既有通道：房主本机主 `/events` 的 `event: squad_event`、各成员 `GET /api/squad/remote/events` 的 `event: squad_event`、UDP P2P / 中继 `{m:"event"}`）：

```json
{
  "v": 1, "roomId": "SQ-AB2C", "ts": 1766646000000,
  "type": "member.quantum_interrupt",
  "memberId": "m_4f2a…", "name": "Fuyoo", "state": "ok"
}
```

- `state` = 触发帧派生的成员状态（`ok/hurt/critical/downed/dead`）；`name` 为成员显示名（≤24 字符，已清洗）。
- **限频**：同一成员 5 秒内只广播 1 次（`EVENT_MIN_GAP['member.quantum_interrupt'] = 5000`，每成员独立 `eventSeen`）。前端请自行按事件 `ts` 计时 4 秒黄色警告。

### 判定规则（对齐 StarBox 17.0.6Sigma 星动栏「跃迁被打断」启发式，`app/public/cockpit.js` 约 1307–1340 行）

对同一成员的「上一帧快照 `prev`（房主保存的上一份成员记录，含完整 `ship.quantum` 与 `ship.mode`）」与「当前帧快照 `next`」，三者同时成立才产生一次 `member.quantum_interrupt`：

1. **上一帧处于真正跃迁中且非临近到达**：`prev.ship.quantum.state` 以 `TRAVELING` 结尾或等于 `TRAVEL`（大小写不敏感；`QUANTUM_TRAVEL_STATE_TRAVELING` ✓、裸 `TRAVEL` ✓），且 `prev.ship.quantum.etaSeconds` 为 `null`/缺失 或 `> 2.5`。
2. **当前帧不再跃迁**：`next.ship.quantum.state` 不以 `TRAVELING` 结尾且不等于 `TRAVEL`（`next.ship.quantum` 为 `null`/缺失 ⇒ 视为不再跃迁）。
3. **不是正常抵达**：`next.ship.quantum.state` 不含 `COOLDOWN`。

| 场景（prev → next） | 是否产生 |
|---|---|
| `QUANTUM_TRAVEL_STATE_TRAVELING`（etaSeconds=40, dest=Area18）→ `QUANTUM_TRAVEL_STATE_IDLE` | ✅ 产生 |
| `TRAVEL` → `IDLE` / `OFF` / `SPOOLING` … | ✅ 产生 |
| `TRAVELING`（etaSeconds=null 未知 ETA）→ `OFF` | ✅ 产生 |
| `TRAVELING` → `QUANTUM_TRAVEL_STATE_COOLDOWN`（正常抵达） | ❌ 不产生 |
| `TRAVELING` 且 `etaSeconds <= 2.5`（临近到达）→ `IDLE` / `OFF` | ❌ 不产生 |
| `ALIGNING` / `SPOOLING` / `CALIBRATING` / `IDLE` / `OFF` → `IDLE` | ❌ 不产生（校准/对齐阶段不算跃迁中） |
| `TRAVELING` → `TRAVELING`（持续跃迁） | ❌ 不产生 |
| `TRAVELING` → `ship.quantum` 消失 / `ship=null`（不再跃迁且非 COOLDOWN） | ✅ 产生 |

- **说明**：真实遥测枚举均带 `QUANTUM_TRAVEL_STATE_` 前缀（demo 帧 `QUANTUM_TRAVEL_STATE_IDLE`），前缀本身含 `TRAVEL` 字样，故「不再跃迁」按 Sigma 的**后缀/全等匹配**实现（`endsWith('TRAVELING') || === 'TRAVEL'`），不做 `includes('TRAVEL')`；Sigma 的遗留 `JUMP/JUMPING` 与 `etaOk`（仅凭 ETA 猜跃迁）分支未启用（当前遥测不存在该形态数据）。
- **快照透传**：`RoomSnapshot.members[].ship.quantum` 原样透传 `{state, dest, etaSeconds}`（包括非跃迁时的 `state="QUANTUM_TRAVEL_STATE_IDLE"`、`dest=""`、`etaSeconds=null`；`ship.quantum` 只在摘要本身 `quantum` 不是对象时为 `null`，**非跃迁不会把 `ship` 清空成 `null`**）。房主在 `applySummaryToMember` 与房主自身 pump 中都保留上一帧的 `ship {health, shield, mode, quantum{state,dest,etaSeconds}}` 用于本判定（以及 v2 的 NAV 护盾门控）。
- **与 v2 的关系**：`quantum_interrupt` 判定与 `ship.mode` 无关（NAV 通常伴随跃迁，但事件只在跃迁真正结束且非 COOLDOWN/非临近到达时发）；NAV 护盾门控逻辑不变。

## 16. 取消小队人数上限（`maxMembers = 0` 表示无上限）

取代 v1 §1「`member`（1–7 人，总上限 8 人）」、§4 示例 `"maxMembers": 8`、§6 `POST /api/squad/create {maxMembers?:8}` 的表述：

- **`RoomSnapshot.maxMembers` 恒为 `0`**（`0` = 无上限）。`POST /api/squad/remote/hello` 响应里的 `maxMembers` 同样为 `0`；`GET /api/squad/state` → `room.maxMembers` 为 `0`。
- `POST /api/squad/create` 与 `POST /api/squad/config` 的 `maxMembers` 入参**忽略**（无论传 8 / 16 / 任意值，`RoomSnapshot.maxMembers` 均为 `0`）。
- **不再因人数拒绝加入**：LAN `POST /api/squad/remote/hello` 永不返回 `409 room_full`；UDP `hello` 永不回 `{m:"error", code:"room_full"}`；同时移除「满员时淘汰离线成员」逻辑（离线成员按 v1 保持 `stale` / `offline` 展示直到 `leave` / `kick` / `disbanded`）。`room_full` 仅在本端 `POST /api/squad/join` 收到**旧版房主**（≤17.0.5Beta 调整轮）的 `room_full` 时作为兼容错误保留（中文提示「房主的小队已满（仅旧版本房主可能限制人数）」）。
- **任意人数的聚合 / 扇出**（无按 8 人写死的上限）：
  - 摘要聚合、`memberSort`、成员 `eventSeen` 限频表、`hostTick` 在线/离线判定均按成员逐条处理，与人数无关；
  - LAN：每个 LAN 成员一条 `remote/events` SSE 连接，房主对 `remoteClients` 线性扇出 `event: room` / `event: squad_event` / `event: audio`（`event: squad` 主通道不变）；
  - UDP P2P / 中继：`broadcastRoom` / `broadcastEvent` / `broadcastAudio` 逐 peer 加密发送；大快照仍走 v1 分片（gzip → base64url → 每片 ≤1200B，最多 32 片）。实测：12 人快照 ~7.7KB 明文 → **2 片**；64 人 ~40KB → 仅 3 片（远低于 32 片上限，未改分片常量）；中继只按 room 转发密文；
  - 主 `/events` 的 frame 45ms 节流与 2Hz 摘要/事件不受人数或音频影响。
- **前端注意**：`maxMembers === 0` 表示无上限，不要再显示「x/8」或 `x/maxMembers`；成员栏（16 人以上仅为显示优化）滚动/分页由前端自行处理；`POST /api/squad/config {maxMembers}` 传了也会被忽略，不要依赖其回显。