# StarBox 17.0.6Beta 小队远程信息共享 · 后端 / 传输 / 语音 交付报告

> 范围：`D:\StarCitizen\StarBox_17\StarBox17.0.6Beta`（17.0.6Beta 独立工作副本；未改动主仓库 `D:\StarCitizen\StarBox_17`，未执行 git 提交/切分支/还原）
> 协议依据：`docs/squad-protocol.md`（字段 / 路径 / 事件名未改，仅按需追加可选字段与可选控制消息）
> 前端 / Android / desktop / harmony / version.json / 主题配色 **未在本报告负责范围内改动**（git status 中 `app/public/**`、`android/**`、`desktop/**` 的改动来自并行工作的前端队友）

---

## 1. 结论摘要

| 项 | 结果 |
|---|---|
| `node tools/squad-selftest.js` | **236 PASS / 0 FAIL，退出码 0**（summary 101 / lan 66 / p2p 32 / relay 12 / security 25） |
| LAN HTTP 房主 + 成员 | 加入 / 2Hz 摘要上报（变化 ≤40–90ms 可见）/ 500ms 心跳 / 4s stale / 12s offline / 回来 online / kick / rotate / leave / disband 全部通过 |
| UDP P2P | PUNCH/PUNCH_ACK + X25519 + HKDF + AES-256-GCM 通过；日志抓包无任何明文玩家名/船名/业务字段；密文翻转 1 bit 丢弃；重放旧 counter 丢弃；8 人满员快照（明文 3726B）自动拆成 2 片、每片数据报 ≤1153B、乱序重组一致；第 9 人 room_full |
| 自建中继 | `--squad-relay` / `SB_SQUAD_RELAY=1` 只按 room+id 转发密文；成员 `transport=relay`；中继日志只有 `room/to/from/bytes`，无业务明文 |
| 安全 | 无/错 token 401；小队码当 token 访问 `/api/squad/state`、`/api/trigger`、`/api/squad/rotate` 均 401；公网白名单仅 `/api/squad/remote/` 前缀；坏 JSON 400；摘要 >8KB 413；错码 403；同 IP 第 11 次 429 并锁定 60s |
| 语音 | faster-whisper 1.2.1 + sounddevice 0.5.6 等已装入 `voice/runtime/site-packages`；base 多语言模型已放入 `voice/models/base/`（145MB，hf-mirror 来源，SHA256 见 §4）；真实 worker 实测 status / speak / ptt_press / ptt_release / settings 全部正常；无麦克风时 ptt_press 返回 `status:"unavailable"` + 可读中文 message，不崩 |
| 新增 / 修改文件 | 见 §2（后端 7 个新文件 + 3 个新模块文件之 `squad-state/summary/crypto/udp/room/link-lan`、`tools/squad-selftest.js`、`docs/squad-backend-report.md`；修改 `app/server.js`、`app/voice-manager.js`、`voice/starvoice_worker.py`、`voice/engine/core/bridge.py`、`voice/engine/config.example.json`、`.gitignore`） |
| **v2 调整轮（2026-12-25）** | 契约 `docs/squad-v2-contract.md` 全部落地，仅改后端文件：`node tools/squad-selftest.js` → **430 PASS / 0 FAIL，退出码 0**（summary 178 / lan 86 / radio 77 / p2p 41 / relay 18 / security 30；原 236 条全部保留通过）。摘要 v2（`ship.mode`、`vitals.hunger/thirst/drug/radiation`、`location` 始终共享、`micOn/speakerOn`）；NAV 巡航不报 `shield_break`、不按护盾判 critical/hurt；对讲机 `GET state.radio` + `POST /api/squad/radio` + worker sounddevice 8kHz/20ms 音频线程 + LAN/UDP/中继三链路房主星型转发 + `/api/voice/ptt` 互斥；新增 `voice/engine/core/radio_audio.py`；本轮未动 `bridge.py` / 前端 / 版本号。详情见 §8 |
| **v3 调整轮（2026-12-25，第三轮）** | 仅改后端 2 个模块 + selftest + 文档：`node tools/squad-selftest.js` → **484 PASS / 0 FAIL，退出码 0**（summary 202 / lan 109 / radio 77 / p2p 48 / relay 18 / security 30；v2 的 430 条全部保留通过，新增 54 条）。①取消小队人数上限：`maxMembers=0` 无上限、移除 `room_full`/`evictOneOffline`，第 9/10/11/12 名成员 LAN 与 UDP 均可正常加入并进入 RoomSnapshot（12 人快照仍 2 片、每片 ≤1200B）；②新增 SquadEvent `member.quantum_interrupt`（5s 去重，对齐 17.0.6Sigma 星动栏「跃迁被打断」启发式；`ship.quantum` 完整进入房主成员记录与 RoomSnapshot）。详情见 §9 |

---

## 2. 改动文件清单

### 2.1 新增（全部在 `StarBox17.0.6Beta/` 下）
| 文件 | 职责 |
|---|---|
| `app/squad-state.js` | `statePath()`/`SB_STATE_DIR`、身份文件 `.squad-identity.json`（hostId/memberId/alias/relay/shareLocation/squadVoiceAlerts）、`cleanText`、roomId `SQ-XXXX`、6 位小队码、`cleanRelay` |
| `app/squad-summary.js` | `SummaryCollector`（20Hz 帧 → 白名单 MemberSummary，4s 无帧返回 null 不报假数据）、船名/className 后缀清洗（对齐 Android `Snapshot.cleanVehicleName/cleanVehicleClass`）、downed/dead/respawn 状态机、`sanitizeSummary` 服务端白名单重建、`deriveState`、`memberSort`、`detectMemberEvents` |
| `app/squad-crypto.js` | X25519→HKDF-SHA256(salt=roomId, info=`starbox-squad-v1`)→AES-256-GCM（12B nonce=4B0‖8B counter，AAD `d\|v1\|room\|from\|n`）、HMAC(code) 握手标签、`SBX1-` 邀请码（规范编码校验）、STUN RFC5389 client、gzip+base64url 分片与 `FragReassembler` |
| `app/squad-udp.js` | `UdpHost`（监听 `SQUAD_UDP_PORT` 默认 8788）、`UdpMember`（随机源端口，直连候选 + 中继同时打洞，700ms PUNCH，20s 超时）、`RelayServer`（reg/fwd）、`CounterWindow`（128 包滑动窗口防重放，允许分片乱序） |
| `app/squad-room.js` | `createSquad()` 房间状态机：host 创建/解散/rotate/kick、成员 join（手填 IP+码 → LAN HTTP 3s；邀请码 → UDP 20s）、2Hz 上报（500ms 最多一次，变化或 ≥2s 心跳）、500ms 房主扇出心跳、4s stale / 12s offline / 恢复 online、事件去重限频、remote LAN 端点逻辑（hello/summary/events SSE/leave + 鉴权 + 每 IP 10 次/分锁 60s + 8KB 上限）、主 `/events` 的 `squad` / `squad_event` 推送 |
| `app/squad-link-lan.js` | `LanLink` 成员侧 LAN HTTP 客户端（hello 3s、summary、SSE 自动重连并重新 hello、leave） |
| `tools/squad-selftest.js` | 无游戏可跑的集成自测（`--summary / --lan / --p2p / --relay / --security`），每项打印 PASS/FAIL，失败退出码非 0；全程独立 `SB_STATE_DIR / PORT / MFD_PAIRING / SQUAD_UDP_PORT`，不触碰真实 `.pairing` / `.squad-identity.json` |
| `docs/squad-backend-report.md` | 本报告 |

### 2.2 修改
| 文件 | 改动 |
|---|---|
| `app/server.js` | `statePath()` 支持 `SB_STATE_DIR`（`.pairing`/`.device-token` 走 `statePath`，启动时 `ensureStateDir()`）；`/api/voice/ptt`、`/api/voice/speak` 路由；`/api/voice/settings` 转发键新增 `squad_alerts`；`/api/squad/state|create|join|leave|rotate|kick|config|relay|invite`；`publicApi` 白名单仅新增前缀 `/api/squad/remote/`；remote hello/summary/events/leave；`readStrictJson`（坏 JSON→400、超限→413）；`broadcastSquad`/`broadcastSquadEvent`（直接写主 `/events`，独立于 frame 45ms 节流）；`/events` 新建连接时若已在房间立即补发 `event: squad`；`onFrame` 每帧调用 `squad.onFrame(frame)`；启动时 `--squad-relay` 或 `SB_SQUAD_RELAY=1` 启动中继；`shutdownVoice()` 追加 `squad.shutdown()`。原有配对 / 20Hz SSE / trigger / DEMO 逻辑保持不变 |
| `app/voice-manager.js` | 新增 `pttPress()`（RPC 5s）、`pttRelease()`（RPC 45s）、`speak(text,{ttl,priority})`（RPC 8s），结构化错误透传（不抛异常） |
| `voice/starvoice_worker.py` | 新增命令 `ptt_press` / `ptt_release` / `speak`；`_status_data()` 增加 `ptt: {status, last_text}`；`ensure_config()` 写入 `starvoice.squad_alerts` 默认 `true`；`controls.ptt_enabled` 仍强制 `false`，**未调用** `_start_ptt_listener`（保持“不监听全局热键”） |
| `voice/engine/core/bridge.py` | 新增公共 `ptt_state()`、`speak_text(text, ttl=20, priority=2)`（走现有 `SpeechQueue` + `ai_brain.redact`）；`ptt_press()` 不可用时追加可读 `message`；`ptt_release()` 返回追加 `status` / `message`（含 `try/except` 防护）；`get_voice_settings`/`update_voice_settings` 支持 `squad_alerts`（持久化到 `cfg["starvoice"]["squad_alerts"]`）。**保留了文件里已有的「登舰语音」改动，未回退** |
| `voice/engine/config.example.json` | 只新增 `"starvoice": { "squad_alerts": true }` |
| `.gitignore` | `voice/runtime/` 旁新增 `voice/models/`（145MB 模型不进 git；发布时需随运行时一并分发或脚本重建） |

### 2.3 本机安装（不入 git）
- `voice/runtime/site-packages/`：faster-whisper 及依赖（版本见 §4）。
- `voice/models/base/`：`config.json`、`model.bin`、`tokenizer.json`、`vocabulary.txt`（SHA256 见 §4）。
- `voice/config.json`：worker 首次运行从 `config.example.json` 生成（gitignored），当前 `starvoice.squad_alerts=true`、`controls.ptt_enabled=false`。

---

## 3. 协议实现与必要偏差（给前端 / 联调同学）

协议 `docs/squad-protocol.md` 的路径、字段名、事件名全部按原文实现。以下为实现中发现**硬约束冲突**时的必要取舍，均已在代码中体现并由自测覆盖：

1. **分片阈值 / 切片长度**：协议写“压缩前 >900B 分片、按 850 字符切片”，同时又要求“数据报 ≤1200 字节、>1200 丢弃”。850 字符切片经 AES-GCM + base64url + 信封后约 1300B，必然超限。实现改为：**明文 JSON > 800B 触发分片；每片 base64url 文本 740 字符**；单片加密后数据报实测最大 1153B（自测断言每包 ≤1200B）。上限仍为 32 片（≈23KB base64，等价明文远超 8 人快照所需）。
2. **中继 fwd 信封**：`{t:"fwd", room, to, from, payload:<base64url 原数据报>}` 因 base64url 膨胀（4/3）必然大于内层 1200B 数据报；实现允许 **fwd 信封 ≤约 2000B（payload ≤1700 字符）**，内层原数据报仍严格 ≤1200B 并在目标端以原始数据报形式出现（源地址=中继）。中继只做 `room|id → rinfo` 查表与字节转发，不持有任何会话密钥。
3. **防重放窗口**：为容忍 UDP 分片乱序，接收端使用 **128 包滑动窗口**：窗口内乱序接受、重复与回退（≤max−128）拒绝；解密先于窗口检查（篡改 1 bit 不消耗计数器）。解密封装使用 `AES-256-GCM`（12B nonce = 4B 0 ‖ 8B counter），AAD 绑定 `room|from|n`。
4. **`invite` 严格校验**：粘贴多一个字符也会被拒绝（要求规范 base64url，不静默截断）。
5. **追加的可选字段 / 消息（不影响协议已有字段）**：
   - 快照 `RoomSnapshot` 增加 `type:"squad.room"`、`active`（仅退出/被踢/解散时发 `active:false`）、`reason`、`message`；成员记录额外带 `updatedAt`、`latencyMs`、`transport`（`local|lan|p2p|relay`）。
   - `GET /api/squad/state` 额外返回 `hint`（可读错误提示）。
   - UDP 控制消息：`{m:"relay", addr}`（房主切换中继时通知成员）、`{m:"error", code, hint}`（如 `room_full`）、`{m:"ping"/"pong", ts}`（测 RTT 填 `latencyMs`）。
   - 中继注册应答 `{v:1,t:"reg_ok",room,id}`（仅用于日志确认）。
6. **环境变量**（默认值即生产值，仅调试/自测使用）：`SB_STATE_DIR`、`SQUAD_UDP_PORT`（默认 8788）、`SB_SQUAD_STUN`（默认 `stun.cloudflare.com:3478, stun.l.google.com:19302, stun.miwifi.com:3478`；`off` 关闭）、`SB_SQUAD_RELAY=1` 或 `--squad-relay`、`SB_SQUAD_RELAY_ADDR`、`SB_SQUAD_FORCE_RELAY=1`、`SB_SQUAD_TRACE=1`（把收发数据报/中继转发摘要打到 stdout，供自测核对“无明文泄漏”）。
7. **STUN**：异步探测（1.8s 超时），成功后把 `ip:port` 追加进邀请码 `ep` 并刷新 `invite` —— 所以 **`state.invite` 可能在建房后 1–2 秒内更新**，前端每次请直接取 `state.invite` 或 `GET /api/squad/invite` 的最新值。

---

## 4. 语音依赖、模型与实测

### 4.1 依赖安装
- 环境事实：`voice/runtime/python/python.exe` 为 **Python 3.12.8 嵌入式发行版**（无 pip）；系统 `py` 为 Python 3.14。因此用系统 pip 交叉安装到 3.12 运行时（`--python-version 3.12 --platform win_amd64 --implementation cp --abi cp312 --only-binary=:all:`），源为默认 PyPI 镜像（huaweicloud，HTTP 200）：
  - 命令：`py -m pip install --target voice/runtime/site-packages --python-version 3.12 --platform win_amd64 --implementation cp --abi cp312 --only-binary=:all: faster-whisper sounddevice`
- 实际安装版本（均从 PyPI 下载 wheel，无源码编译）：
  | 包 | 版本 |
  |---|---|
  | faster-whisper | **1.2.1** |
  | ctranslate2 | **4.9.4**（cp312-win_amd64） |
  | sounddevice | **0.5.6**（win_amd64，含 PortAudio） |
  | tokenizers | **0.23.3**（cp310-abi3） |
  | onnxruntime | **1.32.0**（cp312） |
  | huggingface-hub | **2.8.0**（+ hf-xet 1.8.2、httpx2 2.18.2、httpcore2 2.18.2、anyio 4.16.0、h11 0.16.0、idna 3.22） |
  | av | **19.1.0**（与原有版本一致，同版本覆盖） |
  | numpy | **2.5.5**（与原有版本一致，同版本覆盖） |
  | protobuf | **7.37.1**（与原有版本一致，同版本覆盖） |
  | cffi / pycparser | 2.1.1 / 3.12 |
  | pyyaml / tqdm / filelock / fsspec / flatbuffers / packaging / click / colorama / truststore / typing-extensions | 6.0.5 / 4.70.2 / 4.7.0 / 2026.9.0 / 26.12.11 / 26.4 / 8.5.1 / 0.4.6 / 0.10.5 / 4.16.0 |
- 兼容性核对：主仓库既有 `voice/runtime/site-packages` 本身就是 protobuf 7.37.1 / numpy 2.5.5 / av 19.1.0 / grpcio 1.86.1，本次安装未降级/升级任何既有包；嵌入版 Python 实测 `import faster_whisper, sounddevice, ctranslate2, tokenizers, onnxruntime` 全部成功；`sounddevice.query_devices()` 能列出本机麦克风。

### 4.2 模型（faster-whisper `base` 多语言）
- 来源：`https://hf-mirror.com/Systran/faster-whisper-base/resolve/main/`（HuggingFace 在自测时不可达，改用 hf-mirror 镜像；上游仓库 `Systran/faster-whisper-base`，MIT）。
- 落盘目录：`voice/models/base/`
  | 文件 | 大小 | SHA256 |
  |---|---|---|
  | `model.bin` | 145,217,532 B | `d01c3014881c9c6f3133c182f3d2887eb6ca1c789a7538c5c007196857a0a6a9` |
  | `config.json` | 2,309 B | `56a6d8110d311f19c8f0471e562832c7527f146b567275bfca59fcf7c184da9a` |
  | `tokenizer.json` | 2,203,239 B | `fb7b63191e9bb045082c79fd742a3106a12c99513ab30df4a0d47fa6cb6fd0ab` |
  | `vocabulary.txt` | 459,861 B | `34ce3fe1c5041027b3f8d42912270993f986dbc4bb34cf27f951e34a1e453913` |
- `ai_brain.py` 从 `<config.json 所在目录>/models/base` 离线加载（`local_files_only`），无需联网。

### 4.3 真实语音引擎实测（`voice/runtime/python/python.exe voice/starvoice_worker.py`，逐行 JSON 驱动）
```
<< {"id": null, "ok": true, "event": "ready", "pid": 42464}
>> {"id":1,"cmd":"status"}
<< {..., "data": {..., "ptt": {"status": "ready", "last_text": ""}, ..., "settings": {..., "squad_alerts": true, ...}}}
STATUS ok=true ptt={"status":"ready","last_text":""} squad_alerts=true speech_ready=true
>> {"id":2,"cmd":"speak","args":{"text":"小队测试播报：护盾告急。","ttl":20,"priority":2}}
<< {"id": 2, "ok": true, "data": {"ok": true, "speak_ok": true, "message": "已加入语音队列。"}}
SPEAK data={"ok":true,"speak_ok":true,"message":"已加入语音队列。"}
>> {"id":3,"cmd":"ptt_press"}
<< {"id": 3, "ok": true, "data": {"ok": true, "status": "listening", ..., "ptt": {"status": "listening", "last_text": ""}, ...}}
PTT_PRESS ok=true data.ok=true status=listening message=
>> {"id":4,"cmd":"ptt_release"}
<< {"id": 4, "ok": true, "data": {"ok": false, "text": "", "reply": "", "status": "ready", "message": "未检测到有效语音。", "ptt": {"status": "ready", "last_text": ""}, ...}}
PTT_RELEASE outer.ok=true data.ok=false status=ready text="" reply="" message="未检测到有效语音。"
>> {"id":5,"cmd":"settings","args":{"squad_alerts":false}}
SETTINGS squad_alerts=false
>> {"id":6,"cmd":"settings","args":{"squad_alerts":true}}
>> {"id":7,"cmd":"shutdown"}
<< {"id": 7, "ok": true, "data": {"bye": true}}
```
（本机有麦克风 → `ptt_press= listening`；0.9 秒静音录音 → `ptt_release` 优雅返回 `ok:false` + “未检测到有效语音。”，不崩溃；`voice/config.json` 落盘 `starvoice.squad_alerts=true`、`controls.ptt_enabled=false`。）

**无麦克风 / 依赖缺失模拟**（`sys.modules["sounddevice"]` 替换为 `InputStream` 抛 `No input device available` 的桩）：
```
NO-MIC press: outer.ok=True data.ok=False status=unavailable message=无法使用麦克风：未检测到可用麦克风，或语音识别组件（faster-whisper / sounddevice）不可用。
NO-MIC release: outer.ok=True data.ok=False status=unavailable message=当前没有正在录音的语音（请先按住说话按钮）。
EMPTY speak: True {'ok': False, 'speak_ok': False, 'message': '缺少播报文本。'}
```

**经桥接 HTTP 端到端**（`node app/server.js --demo`，`POST` 带 `x-mfd-token`）：
```
/api/voice/speak -> 200 {"ok":true,"message":"已加入语音队列。"}
/api/voice/ptt   -> 200 {"ok":true,"status":"listening","message":""}
/api/voice/ptt   -> 200 {"ok":false,"text":"","reply":"","status":"ready","message":"未检测到有效语音。"}
/api/voice/ptt   -> 200 {"ok":false,"status":"unavailable","message":"action 只能是 press 或 release"}
/api/voice/settings -> 200 {"ok":true,...,"settings":{...,"squad_alerts":false...}}
```

---

## 5. 前端 / 联调必读：API 最终形态

### 5.1 本机控制 API（均需原有设备 token：`x-mfd-token: <token>` 或配对码；小队码不能当 token 用）
| 方法 & 路径 | 请求体 | 响应要点 |
|---|---|---|
| `GET /api/squad/state` | — | `{ok:true, enabled:true, role:"host"\|"member"\|null, room: RoomSnapshot\|null, selfId:"h_…"\|"m_…"\|null, invite: "SBX1-…"\|null, transport:"local"\|"lan"\|"p2p"\|"relay"\|null, udpPort:number, code:"123456"\|null, error:"", hint:""}`。`invite`/`code` 仅房主有值；成员的 `room` 已注入 `selfId` |
| `POST /api/squad/create` | `{roomName?, alias?, shareLocation?, relay?, maxMembers?}` | 成功 = 同 `state`（`role:"host"`，含 `invite`/`code`/`udpPort`）；失败 `{ok:false, error:"already_in_room", hint}` |
| `POST /api/squad/join` | `{inviteCode}` **或** `{host:"192.168.1.10:8787"\|"192.168.1.10", code:"123456", alias?}` | 成功 = `state`（`role:"member"`, `transport`）；失败 `{ok:false, error, hint}`，`error ∈ bad_code / room_full / bad_request / unreachable / p2p_failed / busy / already_in_room`。**手填 IP+码走 LAN（3s 超时）；邀请码走 UDP P2P/中继（最长 20s）→ 前端 fetch 超时请 ≥ 30s，并显示“正在加入…”** |
| `POST /api/squad/leave` | `{}` | 房主=解散（通知所有成员 `room.disbanded`），成员=退出；返回 `state`（`role:null`） |
| `POST /api/squad/rotate` | `{}` | 房主换 6 位小队码 + 新邀请码（旧成员按 memberId 保留继续上报；新成员必须新码）；返回 `state` |
| `POST /api/squad/kick` | `{memberId}` | 房主踢人；返回 `state`（最新成员列表）；失败 `{ok:false,error:"not_found"\|"not_host"\|"bad_request",hint}` |
| `POST /api/squad/config` | `{alias?, shareLocation?, squadVoiceAlerts?}` | 持久化到 `.squad-identity.json`；返回 `{ok:true, alias, shareLocation, squadVoiceAlerts, …state}` |
| `POST /api/squad/relay` | `{relay:"host:port"}`（空串=关闭） | 保存并即时生效（房主同时刷新邀请码并通知在线成员切换）；格式非法 → `{ok:false,error:"bad_request",hint}`；返回 `{ok:true, relay, …state}` |
| `GET /api/squad/invite` | — | 房主：`{ok:true, invite, roomId, code, expiresAt}`（有效期 6h）；成员：`{ok:false,error:"not_host",hint}` |

### 5.2 主 `/events` SSE 新增事件（独立通道，不占 frame 的 45ms 节流，不影响 20Hz）
- `event: squad` → data = `RoomSnapshot`（含 `selfId`）；连接建立时若已在房间**立即补发一次**。
- `event: squad_event` → data = `SquadEvent`。
- 退出房间场景会补发一份关闭包：`{v:1, type:"squad.room", active:false, roomId, ts, reason:"disbanded"|"kicked"|"left"|"host_lost", message}` —— 前端收到 `data.active === false` 即关闭小队界面（`room` 以随后的 `/api/squad/state` 为准，为 `null`）。

**`RoomSnapshot`**
```json
{ "v":1, "type":"squad.room", "roomId":"SQ-D8T2", "roomName":"我的小队", "ts":1798146261332, "seq":3,
  "maxMembers":8, "hostId":"h_4e30a134", "selfId":"h_4e30a134",
  "members":[ { "id":"h_4e30a134", "name":"Fuyoo", "role":"host", "online":true, "stale":false,
                "transport":"local", "latencyMs":0, "updatedAt":1798146261594, "state":"ok",
                "ship":{ "name":"F8C 闪电", "className":"ANVL_F8C_Lightning", "maker":"Anvil Aerospace", "type":"SPACESHIP",
                         "health":1, "shield":1, "faces":[1,1,1,1], "landed":false,
                         "quantum":{ "state":"QUANTUM_TRAVEL_STATE_IDLE", "dest":"", "etaSeconds":null } },
                "vitals":{ "health":1, "oxygen":1 }, "downed":false, "dead":false,
                "locomotion":"SEATED", "location":"" } ] }
```
- `state ∈ ok | hurt | critical | downed | dead | offline`（房主计算，端只显示）；排序：房主 → downed → dead → critical → hurt → ok → offline，同级按 `updatedAt` 新→旧。
- `ship` 可为 `null`（不在载具/无数据）；`quantum` 可为 `null`；`vitals` 可为 `null`；`landed` 可为 `null`；`location` 仅 `shareLocation=true` 时非空。
- `members[].transport`：房主自己 `local`；成员 `lan | p2p | relay`。
- `updatedAt` 为房主本机时钟的“最近收到该成员数据”时间（ms）；`stale=true` 表示 4–12s 未收到（仍 `online`）；`online=false` 表示 >12s。
- 房主扇出节奏：**变化即时**（≥60ms 间隔，成员增删/摘要变化/事件）**+ 每 500ms 心跳**；成员端只在收到房主广播时更新（约 2Hz+变化）。

**`SquadEvent`**
```json
{ "v":1, "roomId":"SQ-D8T2", "ts":1798146265000, "type":"member.downed", "memberId":"m_0a1b2c3d", "name":"测试队员", "state":"downed" }
```
- `type ∈ member.downed | member.dead | member.respawn | member.low_hull | member.shield_break | member.online | member.offline | member.kicked | room.disbanded`。
- `state`：`member.downed→"downed"`、`member.dead→"dead"`、`member.offline→"offline"`、`member.respawn/low_hull/shield_break/online→当前派生状态`。
- 去重限频：downed / dead / respawn 同成员 **5s**；low_hull / shield_break / online / offline **30s / 5s**（online、offline 5s）。
- 房主自己产生的 `squad_event` 也会推给自己（房主端也要 toast/播报）；成员端的事件来自房主广播。
- 被踢成员本机：先收到 `squad_event member.kicked`（`memberId` 为自己）→ 再收到 `squad active:false`；随后 `GET /api/squad/state` 返回 `role:null, room:null, error:"kicked", hint:"你已被房主移出小队"`。解散同理（`error:"disbanded"`，`hint:"房主已解散小队"`）。下次 `create`/`join` 成功会清空 `error`。

### 5.3 远程 LAN 端点（给其他桥接调用；**不走设备 token**，凭小队码；每 IP 错码 10 次/分钟 → 锁 60s 返回 429）
| 方法 & 路径 | 说明 |
|---|---|
| `POST /api/squad/remote/hello` | body `{v:1, roomId?, code, memberId:"m_…", name, version?, nonce?}` → 200 `{ok:true, hostId, room:{RoomSnapshot 无 selfId}, heartbeatMs:500, maxMembers}`；错码/房间不匹配 403 `bad_code`；满员 409 `room_full`；限流 429 `rate_limited`；坏 JSON 400 `bad_json` |
| `POST /api/squad/remote/summary` | body `{code, roomId, memberId, seq, rev, summary}` → 200 `{ok:true}`；摘要 JSON > 8192B → 413 `payload_too_large`；错码/非成员 403；坏摘要 400 `bad_summary` |
| `GET /api/squad/remote/events?roomId&memberId&code` | SSE：`event: room`（**无 selfId**）/`event: squad_event`/`: ping` 15s；连上即发一份 `room`；错误时 JSON 403/429 |
| `POST /api/squad/remote/leave` | body `{roomId, memberId, code}` → 200 `{ok:true}` |

### 5.4 语音 API（需设备 token）
| 方法 & 路径 | 请求 | 响应 |
|---|---|---|
| `POST /api/voice/ptt` | `{action:"press"}` | `{ok:true, status:"listening", message:""}` 或 `{ok:false, status:"unavailable", message:"无法使用麦克风：…"}`（RPC 超时 5s） |
| `POST /api/voice/ptt` | `{action:"release"}` | `{ok, text, reply, status:"ready"\|"unavailable"\|…, message}`；RPC 超时 45s；`ok:false` 时看 `message`（如“未检测到有效语音。”“当前没有正在录音的语音…”“未配置 AI 大脑…”，以及 `text` 可能已有识别文本） |
| `POST /api/voice/speak` | `{text, ttl?=20, priority?=2}` | `{ok:true|false, message}`；走现有 `SpeechQueue`（与告警/AI 回复共用队列、静音、音量）；`ttl` 1–120s，`priority` 0–2；空文本 → `{ok:false,message:"缺少播报文本"}` |
| `POST /api/voice/settings` | `{squad_alerts:true|false, …原有键}` | 原有响应（`settings.squad_alerts` 已回显）；持久化到 `voice/config.json → starvoice.squad_alerts` |

- 语音引擎状态（worker `status`）新增 `ptt: {status:"ready"|"listening"|"transcribing"|"unavailable", last_text}`（经 `/api/voice/*` 的 `engine` 字段透传）。
- **不监听任何全局热键**：PTT 只由前端按钮 `pointerdown/pointerup` 调 `/api/voice/ptt` 触发；`controls.ptt_enabled` 保持 `false`，代码中未调用 `_start_ptt_listener`，无 `SendInput` / 键盘模拟。
- 建议前端：按住 → `press`（失败即 toast `message`，按钮恢复）；松开 → `release`（期间显示“识别中…”），若 `reply` 非空可显示 AI 回复气泡；`/api/voice/ptt` 在网络失败时也返回 200 + `ok:false`，可直接展示 `message`。

---

## 6. 自测：`node tools/squad-selftest.js` 真实输出（236 PASS / 0 FAIL，exit 0）

运行方式：`cd StarBox17.0.6Beta && node tools/squad-selftest.js`（可加 `--summary` / `--lan` / `--p2p` / `--relay` / `--security` 单跑；端口段按 pid 自动偏移 `21000+pid%300*10`，每个子进程独立 `SB_STATE_DIR`、`PORT`、`SQUAD_UDP_PORT`、`MFD_PAIRING=246810`、`SB_SQUAD_STUN=off`）。
覆盖要点：`--summary` 船名清洗/白名单/状态机/排序/事件限频/邀请码/加密/分片；`--lan` 建房-加入-2Hz-变化可见-事件去重-离线恢复-踢人-轮换-离开-解散；`--p2p` 邀请码加入-日志无明文-篡改 1bit-重放-8 人分片-第 9 人满员-12s 离线恢复；`--relay` 强制中继；`--security` 401/400/403/413/429。

```text
StarBox 小队自测  node v22.23.2  2026-12-24T21:09:43.582Z
端口段 22880-22893（独立 SB_STATE_DIR / PORT / MFD_PAIRING / SQUAD_UDP_PORT，不触碰真实配对文件）

=== summary ===
PASS [summary] cleanVehicleName: Pilot SeatDashboard 后缀
PASS [summary] cleanVehicleName: Pilot_SeatDashboard 后缀
PASS [summary] cleanVehicleName: SEAT_DASHBOARD 后缀
PASS [summary] cleanVehicleName: 只取首行
PASS [summary] cleanVehicleName: Dashboard 后缀
PASS [summary] cleanVehicleName: 正常船名保持不变
PASS [summary] cleanVehicleClass: *_SeatDashboard
PASS [summary] cleanVehicleClass: *_Pilot_SeatDashboard
PASS [summary] cleanVehicleClass: 正常类名保持不变
PASS [summary] shipType: 取枚举尾部
PASS [summary] build: 有新帧时产出摘要
PASS [summary] summary.v=1
PASS [summary] summary.id=memberId
PASS [summary] summary.role=member
PASS [summary] summary.name 优先取 actor.state.playerName
PASS [summary] summary.ship.name
PASS [summary] summary.ship.maker
PASS [summary] summary.ship.type
PASS [summary] summary.ship.health
PASS [summary] summary.ship.shield
PASS [summary] summary.ship.faces 四向护盾
PASS [summary] summary.ship.landed
PASS [summary] summary.vitals.health
PASS [summary] summary.vitals.oxygen
PASS [summary] summary.locomotion=SEATED
PASS [summary] shareLocation=false 时 location 为空
PASS [summary] 初始 downed=false
PASS [summary] 初始 dead=false
PASS [summary] 白名单：摘要不含 uec/crimeStat/合同/辖区/坐标/seatName/token
PASS [summary] 无新帧超过 4 秒 → build 返回 null（不报假数据）
PASS [summary] playerName 为空时回退 alias
PASS [summary] host 角色写入摘要
PASS [summary] shareLocation=true 时 location 取层级末级并截断 48
PASS [summary] 无 playerName 且无 alias → 队员-<后4位>
PASS [summary] 控制字符替换为空格
PASS [summary] downed 事件 → downed=true, dead=false
PASS [summary] dead 事件 → dead=true, downed=false
PASS [summary] respawn 事件 → 两者归零
PASS [summary] reset()（hello/重连）后 downed/dead 归零
PASS [summary] sanitizeSummary: 合法 id 通过
PASS [summary] sanitizeSummary: 非白名单字段全部丢弃
PASS [summary] sanitizeSummary: 非法 role 归一为 member
PASS [summary] sanitizeSummary: name 截断 24
PASS [summary] sanitizeSummary: location 截断 48
PASS [summary] sanitizeSummary: ship.name 截断 48
PASS [summary] sanitizeSummary: health 1.9 → 1
PASS [summary] sanitizeSummary: shield -0.4 → 0
PASS [summary] sanitizeSummary: faces 最多 4 个并 clamp，非法值变 null
PASS [summary] sanitizeSummary: 非布尔 landed → null
PASS [summary] sanitizeSummary: oxygen 7 → 1
PASS [summary] sanitizeSummary: downed 归一布尔
PASS [summary] sanitizeSummary: ts 非负整数
PASS [summary] sanitizeSummary: rev 非法 → 0
PASS [summary] sanitizeSummary: 非法 id → null
PASS [summary] sanitizeSummary: 非对象 → null
PASS [summary] summaryBytes: 合规摘要 ≤ 8192 字节
PASS [summary] summaryBytes: 超长摘要 > 8192 字节（可被 413 拦截）
PASS [summary] deriveState: 离线 → offline
PASS [summary] deriveState: downed 优先于 critical
PASS [summary] deriveState: dead
PASS [summary] deriveState: hull≤0.25 → critical
PASS [summary] deriveState: vitals.health≤0.25 → critical
PASS [summary] deriveState: shield≤0.05 → critical
PASS [summary] deriveState: hull≤0.6 → hurt
PASS [summary] deriveState: shield≤0.3 → hurt
PASS [summary] deriveState: 全部健康 → ok
PASS [summary] memberSort: 房主优先 → downed → dead → critical → hurt → ok → offline
PASS [summary] detectMemberEvents: downed + low_hull + shield_break 同帧触发
PASS [summary] detectMemberEvents: 持续低血不重复触发
PASS [summary] detectMemberEvents: downed→清醒 = member.respawn
PASS [summary] 事件限频: downed 5s
PASS [summary] 事件限频: dead 5s
PASS [summary] 事件限频: respawn 5s
PASS [summary] 事件限频: low_hull 30s
PASS [summary] 事件限频: shield_break 30s
PASS [summary] 邀请码: SBX1- 编解码往返
PASS [summary] 邀请码: 前缀 SBX1-
PASS [summary] 邀请码: 损坏内容被拒绝
PASS [summary] 邀请码: 非 SBX1 前缀被拒绝
PASS [summary] 邀请码: 粘贴多余字符导致校验失败（不静默截断）
PASS [summary] X25519+HKDF: 双方派生同一会话密钥
PASS [summary] HKDF: 不同 roomId 得到不同密钥
PASS [summary] packMessages: 小消息单包 counter=1
PASS [summary] packMessages: 小消息不加密片
PASS [summary] AES-256-GCM: 线数据不含明文业务字段
PASS [summary] AES-256-GCM: 对端可解密
PASS [summary] AES-GCM AAD: 篡改 room 字段 → 解密失败
PASS [summary] AES-GCM nonce/AAD: 篡改 counter → 解密失败
PASS [summary] AES-GCM: 密文翻转 1 bit → 解密失败被丢弃
PASS [summary] CounterWindow: 正常递增接受
PASS [summary] CounterWindow: 重复 counter 拒绝（重放）
PASS [summary] CounterWindow: 回退 counter 拒绝
PASS [summary] CounterWindow: 窗口内乱序接受（UDP 分片可能乱序）
PASS [summary] CounterWindow: 远低于窗口下限（max-128）拒绝
PASS [summary] 分片: 8 人满员快照（明文 5033B）拆成 2 片（2..32）
PASS [summary] 分片: 每片独立 counter 递增
PASS [summary] 分片: 每个数据报 ≤ 1200 字节（实测最大 1153B）
PASS [summary] 分片: 密文数据报不含明文船名
PASS [summary] 分片: 乱序重组后与原始 8 人快照完全一致
PASS [summary] 分片: 缺 1 片时不产出半截消息
PASS [summary] 分片: 超过 5 秒未集齐自动清理

=== lan ===
PASS [lan] create: 房主建房，初始 1 名成员
PASS [lan] create: roomId 形如 SQ-XXXX
PASS [lan] create: 6 位数字小队码
PASS [lan] create: 返回 SBX1- 邀请码
PASS [lan] create: room.selfId 与 state.selfId 一致
PASS [lan] create: 房主成员 role=host
PASS [lan] 房主自身 2Hz 摘要：ship=F8C 闪电 online
PASS [lan] 房主自身摘要：locomotion / vitals 正确
PASS [lan] m1 join: role=member transport=lan
PASS [lan] m1 join: 拿到同一房间 roomId
PASS [lan] m1 join: room.selfId === 自己的 memberId
PASS [lan] m1 join: 成员不暴露邀请码 / 小队码
PASS [lan] lan: 3 秒内房主聚合到 3 名成员且都有遥测摘要
PASS [lan] lan: m1 online transport=lan 非 stale
PASS [lan] lan: m2 online transport=lan
PASS [lan] lan: 排序房主在最前
PASS [lan] lan: 快照 seq 递增
PASS [lan] 主 /events 正常收到 20Hz frame（原有链路未受影响）
PASS [lan] 主 /events 收到 event: squad，且 selfId 为房主自己
PASS [lan] squad 推送不占用 frame 节流（frame 仍持续到达，700ms 内 12 帧）
PASS [lan] 连上 /events 若已在房间立即补发 squad（成员端 selfId 正确）
PASS [lan] /api/squad/config shareLocation=true 生效
PASS [lan] m1 打开 shareLocation 后房主 1.2s 内看到 location
PASS [lan] 房主广播的房间快照 1.2s 内回传到 m1 本地
PASS [lan] remote/hello: 200 返回 hostId / room / heartbeatMs=500
PASS [lan] remote/events: 连上即发 event: room（无 selfId）
PASS [lan] remote/summary: 正常摘要 200
PASS [lan] 修改 summary 后房主 ≤600ms 可见（实测 40ms）
PASS [lan] 修改 summary 后 ≤1.5s 经房主广播回传到 m1 本地状态
PASS [lan] downed: 房主 ≤600ms 标 downed（实测 53ms）
PASS [lan] downed 事件: 5 秒内重复触发只广播 1 次
PASS [lan] squad_event: 字段完整（v/roomId/ts/type/memberId/name/state）
PASS [lan] dead: 房主标 dead
PASS [lan] squad_event: member.dead 广播
PASS [lan] respawn: 房主恢复 ok
PASS [lan] squad_event: member.respawn 广播
PASS [lan] low_hull: hull 0.2 → state=critical
PASS [lan] low_hull 事件: 30 秒内只广播 1 次
PASS [lan] shield_break: 护盾 0.05 → state=critical
PASS [lan] shield_break 事件: 广播 1 次
PASS [lan] remote/leave: 200
PASS [lan] remote/leave: 成员被移出房间
PASS [lan] offline: m2 断开后 4s 标 stale、仍 online（实测 3132ms）
PASS [lan] offline: m2 断开 12s 后标 offline（实测 10988ms）
PASS [lan] offline: 广播 member.offline（toast 用）
PASS [lan] reconnect: 同一身份文件 → memberId 保持不变
PASS [lan] online: 成员回来后重新 online 并有摘要
PASS [lan] online: 广播 member.online
PASS [lan] kick: 房主踢出 m2，房间剩 2 人
PASS [lan] kick: 被踢成员本机退出房间并带 error=kicked
PASS [lan] kick: hint 为可读中文提示
PASS [lan] kick: 事件 member.kicked 广播给其余成员
PASS [lan] kick: 主 /events 收到更新后的 squad（2 人）
PASS [lan] rotate: 小队码已更换
PASS [lan] rotate: 邀请码已重新生成
PASS [lan] rotate: 旧小队码 hello → 403
PASS [lan] rotate 后旧成员 m1 仍在本机房间
PASS [lan] rotate: 旧成员 m1 继续用旧码上报成功（按 memberId 保留）
PASS [lan] rotate: 新小队码 hello → 200
PASS [lan] rotate: 新码用户可正常离开
PASS [lan] leave: m1 本机退出
PASS [lan] leave: 房主房间移除 m1（剩余 1 人：房主）
PASS [lan] leave: 成员主 /events 收到 squad active:false 关闭提示
PASS [lan] disband: 房主解散本机房间清空
PASS [lan] disband: 广播 room.disbanded 事件
PASS [lan] disband: 广播 squad active:false

=== p2p ===
PASS [p2p] p2p: 邀请码包含 roomId / code / hostId
PASS [p2p] p2p: 邀请码 ep 含 LAN 端点（192.168.31.13:22885）
PASS [p2p] p2p: 邀请码加入成功，transport=p2p（实际 p2p）
PASS [p2p] p2p: 成员拿到同一房间
PASS [p2p] p2p: 房主侧看到成员 online、transport=p2p、摘要完整（F8C 闪电）
PASS [p2p] p2p: 成员本地状态含 selfId 与 2 名成员
PASS [p2p] p2p: 日志可见 PUNCH_ACK 与加密数据报收发（抓包点有效）
PASS [p2p] p2p: 房主侧 UDP 收发数据报/日志不含明文玩家名、船名或业务字段
PASS [p2p] p2p: 成员侧 UDP 收发数据报/日志不含明文玩家名、船名或业务字段
PASS [p2p] p2p: 握手后的数据报全部为 Base64 密文
PASS [p2p] p2p: 原始客户端 PUNCH/PUNCH_ACK 握手成功并派生出会话密钥
PASS [p2p] p2p: 密文翻转 1 bit 的 hello 被丢弃（成员未被加入房间）
PASS [p2p] p2p: 同一客户端随后发送合法 hello → 正常加入（认证通过的连接不受影响）
PASS [p2p] p2p: 原始客户端收到并解密房间快照
PASS [p2p] p2p: 重放旧 counter 的密文数据报被丢弃（状态未被回退）
PASS [p2p] p2p: >8KB 的摘要被房主忽略且桥接不崩溃
PASS [p2p] p2p: 停止上报 4s 后 stale=true（实测 2926ms）
PASS [p2p] p2p: 停止上报 12s 后 offline（实测 10745ms）
PASS [p2p] p2p: 广播 member.offline
PASS [p2p] p2p: 恢复上报后重新 online（成员未被踢出，无需重新加入）
PASS [p2p] p2p: 广播 member.online
PASS [p2p] p2p: 8 人满员（房主 + 桥接成员 + 6 原始客户端）全部 online 且有摘要
PASS [p2p] p2p: 8 人快照经分片重组后在原始客户端完整还原（8 名成员）
PASS [p2p] p2p: 8 人快照明文 > 1200 字节（实测 3726B）→ 触发分片
PASS [p2p] p2p: 8 人快照被拆成 2 片（2..32）
PASS [p2p] p2p: 客户端发出的所有数据报 ≤ 1200 字节（实测最大 712B）
PASS [p2p] p2p: 房主发出的加密数据报全部 ≤ 1200 字节（实测最大 1153B）
PASS [p2p] p2p: 房主侧 8 人快照确实以多片（每片 ≤1200B）加密发出，客户端重组成功
PASS [p2p] p2p: 第 9 人收到 room_full 错误
PASS [p2p] p2p: 成员发送 leave → 房主移除
PASS [p2p] p2p: 桥接成员 leave 本机退出
PASS [p2p] p2p: 房主收到成员 leave 并移除

=== relay ===
PASS [relay] relay: 中继进程启动并监听 UDP（--squad-relay）
PASS [relay] relay: 邀请码携带中继地址
PASS [relay] relay: 邀请码仍携带直连候选（成员可同时尝试打洞）
PASS [relay] relay: 强制中继模式下成员 transport=relay
PASS [relay] relay: 房主看到成员 online、transport=relay、摘要完整（经中继转发）
PASS [relay] relay: 中继日志可见 fwd 转发记录
PASS [relay] relay: 中继日志只含 room/to/from/bytes，不含任何玩家名/船名/业务字段明文
PASS [relay] relay: 中继进程输出不含业务明文
PASS [relay] relay: 成员本地 transport=relay 且房间快照正常
PASS [relay] relay: 成员持续收到房主 2Hz 房间心跳（seq 递增）
PASS [relay] relay: 成员 leave 经中继送达，房主移除
PASS [relay] relay: 中继进程可正常退出

=== security ===
PASS [security] security: /api/squad/state 无 token → 401
PASS [security] security: /api/squad/state 错误 token → 401
PASS [security] security: /api/squad/state 用小队码当 token → 401
PASS [security] security: /api/trigger 用小队码当 token → 401（小队码不能触发任意动作）
PASS [security] security: /api/squad/rotate 用小队码当 token → 401
PASS [security] security: publicApi 白名单仅前缀 /api/squad/remote/（/api/squad/remoteXYZ 仍需 token）
PASS [security] security: 带正确设备 token 访问 /api/squad/state → 200
PASS [security] security: remote/hello 非法 JSON → 400
PASS [security] security: 400 返回 error=bad_json
PASS [security] security: /api/squad/create 非法 JSON → 400
PASS [security] security: /api/squad/kick 非对象 JSON → 400
PASS [security] security: 坏请求后桥接仍存活
PASS [security] security: 正确小队码 hello → 200
PASS [security] security: 摘要 >8KB → 413
PASS [security] security: 合法摘要 → 200
PASS [security] security: summary 错码 → 403
PASS [security] security: summary 非小队成员 memberId → 403
PASS [security] security: leave 错码 → 403
PASS [security] security: 合法请求后失败计数清零（仍 200）
PASS [security] security: 错码 hello 第 1–10 次均 403
PASS [security] security: 同一 IP 第 11 次错码 → 429（限流锁定）
PASS [security] security: 429 返回 error=rate_limited
PASS [security] security: 锁定期间即使小队码正确也 429
PASS [security] security: 锁定期间 remote/summary 同样 429
PASS [security] security: 远程限流不影响本机 token API

================ 结果：236 PASS / 0 FAIL ================
```

---

## 7. 未决 / 需主控或前端知晓的事项

1. **打包分发**：`voice/models/` 145MB 已加入 `.gitignore`，与原 `voice/runtime/` 一样属于本机运行时资产。打包 Android/桌面端/发布包时需把 `voice/models/base/` 随语音运行时一起分发（或由打包脚本按 §4.2 的 URL + SHA256 重建），否则 PTT 会走 `unavailable` 分支（有可读提示，不崩）。
2. **STUN 可访问性**：默认 STUN 列表在受限网络可能全部超时（1.8s 后自动放弃，不影响 LAN/手动 IP+码）；跨公网建议在双方或房主配 `relay`（自建中继 `--squad-relay`，UDP 默认 8788）。
3. **UDP 端口**：房主监听 `SQUAD_UDP_PORT`（默认 8788）；Windows 防火墙首次可能弹窗放行 `node.exe`/`StarBox.exe`，前端可提示玩家放行 UDP 8788（或改用 LAN IP+小队码，走 TCP 8787）。
4. **`/api/voice/ptt` 的 release 最长 45s**：首次加载 faster-whisper base 模型（CPU）可能需要数秒；前端按钮在 release 返回前保持“识别中”态并设置 ≥50s 的超时。
5. **AI 回复**：`/api/voice/ptt release` 的 `reply` 依赖玩家已在语音设置里配置 AI 大脑（DeepSeek 等）；未配置时 `ok:false` 且 `text` 仍会返回识别出的文字，`message` 为可读原因，前端请把 `text` 作为语音输入气泡展示。
6. **不改动范围确认**：未触碰 `app/public/**`、`android/**`、`desktop/**`、`harmony/**`、`version.json`、各端版本号、主题/配色数据；`voice/engine/core/bridge.py` 原有的「登舰语音」未提交改动原样保留（仅追加 squad PTT/speak 相关方法）。

---

## 8. v2 调整轮（17.0.6Beta 对讲机 / 摘要 v2 / NAV 门控）— 2026-12-25

> 契约依据：`docs/squad-v2-contract.md`（已冻结，Web 与 Android 同遵守）；合并版协议说明见 `docs/squad-protocol.md` 末尾「附：v2 增量协议」（§11–§14）。
> 范围：仍在 `D:\StarCitizen\StarBox_17\StarBox17.0.6Beta`；**只改后端相关文件**；未执行 git 提交/切分支/还原；未触碰主仓库 `D:\StarCitizen\StarBox_17`、`app/public/**`、`android/**`、`harmony/**`、`desktop/**`、版本号、主题数据；`voice/engine/core/bridge.py`、`app/squad-crypto.js`、`voice/engine/config.example.json` **本轮未改动**；未引入新的第三方依赖。

### 8.1 结论与改动文件清单

`node tools/squad-selftest.js` → **430 PASS / 0 FAIL，退出码 0**（2026-12-25，全量约 2.5 分钟；v1 的 236 条断言全部保留并通过，新增/扩展 194 条）。分节：summary 178 / lan 86 / radio 77（新增 `--radio` 段）/ p2p 41 / relay 18 / security 30。

| 文件 | 类型 | 本轮改动要点 |
|---|---|---|
| `app/squad-state.js` | 修改 | identity `shareLocation` 恒为 `true`（`defaultIdentity`/`normalizeIdentity`/`updateIdentity` 强制；旧 identity 文件里的 `shareLocation:false` 不再生效）；新增对讲机配置持久化：`<SB_STATE_DIR>/.squad-radio.json`（`RADIO_NAME`、`RADIO_MODES=['off','vox','ptt']`、`clampVolume(0..200 取整)`、`defaultRadio()`、`normalizeRadio`、`loadRadio`、`saveRadio`、`resetRadioCache`） |
| `app/squad-summary.js` | 修改 | `SHIP_MODES`、`normalizeMasterMode`、`deriveShip.mode`；`deriveVitals` 容错新增 `hunger/thirst/drug/radiation`；`deriveLocation` 去掉 shareLocation 门控（仅 `hierarchy` 末项 `displayName`，≤48，`""`=未知，不再回退 id）；`SummaryCollector` 新增 `getRadio`（输出 `micOn/speakerOn`）；`sanitizeShip/sanitizeVitals/sanitizeSummary` 增加 v2 字段；`deriveState` / `detectMemberEvents` 增加 NAV 护盾门控；导出 `SHIP_MODES, normalizeMasterMode, drugRatio, radiationRate` |
| `app/squad-room.js` | 修改 | 成员记录/`publicMember`/`applySummaryToMember`/host pump/`stateSnap.ship`/`sigOfSummary` 透传 v2 字段；新增对讲机状态机：`radioState()`、`setRadio()`、`setVoicePttBusy()`、`onLocalRadioAudio()`、`forwardAudio()`、`onInboundAudio()`、`remoteAudio()`、`onUdpAudio()`、`isValidPcmB64()`；`createSquad` deps 新增 `radioGet/radioSet/radioPlay`；`config()` 忽略 `shareLocation` 入参；`getState()` 增 `radio`；导出新增 `setRadio, radioState, setVoicePttBusy, onLocalRadioAudio, remoteAudio, isValidPcmB64` |
| `app/squad-udp.js` | 修改 | `UdpHost`/`UdpMember` 新增 `onAudio` 回调；`UdpHost.broadcastAudio()`、`UdpMember.sendAudio()`；明文消息 `{m:"audio", seq, pcm}`（房主转发带 `from`）；仍走既有 AES-256-GCM 信封，单包 ≤1200B 不分片 |
| `app/squad-link-lan.js` | 修改 | `LanLink.onAudio` 回调（SSE `event: audio` → `onAudio(data)`）；`sendAudio()`（keep-alive `http.Agent(maxSockets:1)` → `POST /api/squad/remote/audio`，body 合并 `{code, roomId, memberId}`）；`leave()/close()` 关闭 audio agent |
| `app/voice-manager.js` | 修改 | 处理 `radio_audio` / `radio_error` 事件；新增 `_applyRadio/radioSnapshot/setRadioAudioHandler/_handleRadioPcm/radioStatus/probeRadio/refreshRadio/radioSet/radioPlay`；`_onExit` 重置对讲机状态；ready 后后台拉一次 `radio_status` |
| `app/server.js` | 修改 | `GET /api/squad/state`（token）：worker 就绪时先 `voice.refreshRadio(900)` 再返回 `squad.getState()`（未就绪则 `probeRadio()` 不等待）；新增 `POST /api/squad/radio`（token、<4KB、JSON 文本，**不在公网白名单**）；新增 `POST /api/squad/remote/audio`（仅 `/api/squad/remote/` 公网前缀内、小队码鉴权、沿用限流、<4KB）；`/api/voice/ptt` press/release 与 `squad.setVoicePttBusy(true/false)` 互斥（press 未进入 `listening` 或异常时立即复位，不残留挂起）；`voice.setRadioAudioHandler` → `squad.onLocalRadioAudio` |
| `voice/engine/core/radio_audio.py` | **新增** | `RadioAudio`：sounddevice 后台采集/播放线程（8kHz s16le mono 20ms=160 样本=320B）、增益 0..200%、播放队列上限 10 帧（≈200ms，满丢最旧）、设备探测与可读 `message`、回环模式 `SB_SQUAD_RADIO_LOOPBACK=1`、状态计数 `txFrames/txBytes/rxFrames/rxBytes/dropFrames/txFirstHex/rxFirstHex` |
| `voice/starvoice_worker.py` | 修改 | 新增 `_OUT_LOCK`（JSON 行输出加锁，防音频线程与主线程交错）；`Worker.radio = RadioAudio(...)` 推送 `{event:"radio_audio", pcm}` / `{event:"radio_error", code, message}`；命令 `radio_status` / `radio_set` / `radio_play`；`_status_data()` 增 `radio`；退出时先停 `radio` 再停 `bridge` |
| `tools/squad-selftest.js` | 修改 | 端口段扩展到 `BASE+17`（radioHost/radioHostUdp/radioM1/radioM2）；`spawnBridge` 默认清空 `SB_SQUAD_RADIO_LOOPBACK`；`--summary/--lan/--p2p/--relay/--security` 扩 v2 断言；新增 `--radio` 段（`testRadio()`） |
| `docs/squad-protocol.md` | 修改 | 末尾追加「附：v2 增量协议（§11–§14）」（与 `docs/squad-v2-contract.md` 合并） |
| `docs/squad-backend-report.md` | 修改 | §1 增 v2 结果行；新增本 §8 |

未改动：`app/squad-crypto.js`、`app/squad-invite.js`、`app/squad-relay.js`、`voice/engine/core/bridge.py`、`voice/engine/config.example.json`、`voice/engine/core/speech*.py`、`app/public/**`、`android/**`、`harmony/**`、`desktop/**`。

### 8.2 成员摘要 v2 + NAV 门控（字段与示例）

`MemberSummary` / `RoomSnapshot.members[]` v2 示例（白名单仍无 `uec` / `crimeStat` / `token` / 坐标 / `seatName` / 合同 / 辖区）：

```jsonc
{
  "id": "m-4f2a…", "name": "Fuyoo", "state": "ok", "role": "member",
  "loc": { "location": "罗伯茨太空工业", "system": "斯坦顿" },
  "ship": { "name": "Aurora MR", "className": "AEGS_Avenger…", "mode": "SCM",
            "health": 0.91, "shield": 0.64, "faces": [1,1,1,1], "landed": false,
            "quantum": { "state": "idle", "dest": "", "etaSeconds": 0 } },
  "vitals": { "health": 0.98, "oxygen": 0.97, "hunger": 0.72, "thirst": 0.65, "drug": 0.05, "radiation": 0.02 },
  "micOn": true, "speakerOn": true
}
```

| 字段 | 来源 / 规则 | 缺省 / 容错 |
|---|---|---|
| `ship.mode` | `frame.vehicle.state.masterMode.mode`：`VEHICLE_MASTER_MODE_SCM`→`"SCM"`；`VEHICLE_MASTER_MODE_NAVIGATION`→`"NAV"`；`VEHICLE_MASTER_MODE_STEALTH`→`"STEALTH"`；另兼容简写 `SCM/NAV/STEALTH`（以及 `..._NAV`） | 缺字段/未知/步行 → `""` |
| `vitals.hunger` | `actor.vitals.hunger.current / max` → 0..1 | 无数据或 max≤0 → `null` |
| `vitals.thirst` | `actor.vitals.thirst.current / max` → 0..1 | 同上 → `null` |
| `vitals.drug` | `actor.vitals.intoxicationLevel / 100` → clamp 0..1（兼容 `{current,max}` gauge 对象） | 无数据 → `null` |
| `vitals.radiation` | `actor.environment.ambientRadiationRate` 原值（有限且 ≥0，上限截断 1e6） | 无数据/负值/非数值 → `null` |
| `location` | `actor.location.hierarchy` 末项 `displayName`，≤48 字符；**始终共享**（移除 `identity.shareLocation` 门控）；`sanitizeSummary` 同规则清洗 | 未知 → `""`（不再回退 id） |
| `micOn` / `speakerOn` | 本机对讲机配置（与 `GET state.radio.micOn/speakerOn` 同源）；变更后立即触发一次摘要上报（selftest 实测对端 288–422ms 可见） | 旧摘要缺字段 → 默认 `true` |

- 当 `actor.vitals` 与 `actor.environment` 都缺失时 `vitals` 整体为 `null`（不改 v1 语义）；若只有其一，缺失子项按 `null`。
- 阈值（仅前端判定，不新增事件）：`hunger<0.50`、`thirst<0.50`、`drug>0.20`、`radiation>0.1` 任一异常 → 黄色；死亡 → 红色。
- **NAV 门控**：`ship.mode==="NAV"` 时（a）`deriveState` 忽略护盾（只按船体/生命/在线判 `ok/hurt/critical`，`downed/dead/offline/stale` 逻辑不变）；（b）`detectMemberEvents` 不发 `member.shield_break`（`low_hull/downed/dead/respawn` 在 NAV 下仍照常报）。`SCM/STEALTH/""` 保持 v1。NAV → SCM/STEALTH/`""` 后恢复原逻辑，且**若切回时护盾已 ≤0.05，会补发一次 `member.shield_break`**（见 8.7 说明 1）。
- `RoomSnapshot` 仍 ≤8KB（v2 字段很小；8 人满员实测数据报最大仍 1153B）。

### 8.3 对讲机本机 API（需 `x-mfd-token`；`/api/squad/radio` 不在公网白名单）

`GET /api/squad/state` 返回对象新增 `radio`（与 `room/invite/members/...` 同级）：

```json
{
  "room": { "id": "…" }, "invite": { "…": "…" },
  "radio": {
    "mode": "off", "micOn": true, "speakerOn": true,
    "micVolume": 100, "speakerVolume": 100,
    "available": true, "active": false, "transmitting": false, "message": "",
    "captureOk": true, "playbackOk": true, "suspended": false,
    "txFrames": 0, "rxFrames": 0, "txBytes": 0, "rxBytes": 0, "dropFrames": 0,
    "txFirstHex": "", "rxFirstHex": ""
  }
}
```

- 后 10 个字段（`captureOk/playbackOk/suspended/txFrames/rxFrames/txBytes/rxBytes/dropFrames/txFirstHex/rxFirstHex`）是**后端可选附加字段（只增不改）**，Web/Android 可完全忽略。
- 语义：`active = 已入房 && mode!=="off"`；`transmitting = 已入房 && available && micVolume>0 && !suspended && (mode==="vox" ? micOn : ptt按住中)`；`suspended` = 因 `/api/voice/ptt press` 正在挂起采集；`available` 来自 worker 音频设备探测（真实设备或回环模式）。
- `message` 可读中文示例：`对讲机音频引擎尚未启动`、`语音内核未运行`、`语音内核不可用：…`、`音频组件 sounddevice 不可用，对讲机暂不可用（语音播报与按住说话不受影响）。`、`未检测到可用的音频设备（麦克风 / 扬声器），对讲机暂不可用。`、`未检测到麦克风，对讲机目前只能收听。`、`未检测到扬声器，对讲机目前只能发送。`；正常为 `""`。
- 说明：语音 worker 就绪时 `GET /api/squad/state` 会先同步刷新一次 worker 侧对讲机状态（超时上限 900ms；worker 忙时该请求最多多等 ~0.9s，常态毫秒级；worker 未就绪时不等待）。

`POST /api/squad/radio`（需 token；JSON 对象；≤4KB；字段均可选，局部更新）：

```jsonc
// 请求示例
{ "mode": "vox", "micOn": true, "speakerOn": true, "micVolume": 150, "speakerVolume": 80 }
{ "mode": "ptt", "ptt": true }     // 按住开始发；{ "ptt": false } 松开停止
// 成功（HTTP 200）
{ "ok": true, "radio": { /* 同 GET state.radio */ } }
// 校验失败（HTTP 200；状态不变）
{ "ok": false, "error": "bad_request", "message": "mode 只能是 off / vox / ptt", "radio": { /* 当前 */ } }
```

| 字段 | 合法值 | 非法时 `message` |
|---|---|---|
| `mode` | `"off"` / `"vox"` / `"ptt"` | `mode 只能是 off / vox / ptt` |
| `micOn` / `speakerOn` / `ptt` | boolean（严格布尔） | `micOn 必须是布尔值` / `speakerOn 必须是布尔值` / `ptt 必须是布尔值` |
| `micVolume` / `speakerVolume` | 数字 0..200（小数取整，`NaN`/字符串/越界非法） | `micVolume 必须是 0..200 的数字` / `speakerVolume 必须是 0..200 的数字` |

- 坏 JSON → HTTP 400 `bad_json`；非对象（数组/字符串等）→ HTTP 400 `bad_request`；无/错 token → 401；`/api/squad/remote/radio` 不存在（404），对讲机配置不开放给任何远程节点。
- 持久化：`<SB_STATE_DIR>/.squad-radio.json`（与 identity 同目录，tmp+rename 写入、0600 权限），内容 `{mode,micOn,speakerOn,micVolume,speakerVolume}`；默认 `{mode:"off", micOn:true, speakerOn:true, micVolume:100, speakerVolume:100}`；重启后保留（selftest 跨进程重启验证）。
- 仅 `mode==="ptt"` 时 `ptt` 生效；切离 `ptt` 模式立即清除按住状态；`off` 时 `transmitting=false`。
- 每次 `setRadio` 后会异步 coalesce（30ms）把 `capture = radioTransmitting()` / `micVolume` / `speakerVolume` 下发给 worker（`radio_set`）；`micOn/speakerOn` 变更立即触发摘要上报（≤1s 对端可见）。

### 8.4 对讲机音频传输（三链路，房主星型转发）

| 项 | 值 |
|---|---|
| 采样格式 | PCM s16le 单声道 **8000 Hz**，20 ms/帧 = 160 样本 = **320 字节** |
| 编码 | JSON 内标准 base64（320B → 432 字符，含 `=` 填充） |
| 帧校验 `isValidPcmB64` | 规范 base64（`Buffer.from(s,'base64').toString('base64') === s`），解码长度 64..480 字节且为偶数（正常 320B） |
| 采集节奏 | 50 帧/秒；采集增益 = `micVolume/100`（0..200%，int16 饱和） |
| 播放缓冲 | 队列上限 10 帧（≈200ms），满则丢最旧；播放增益 = `speakerVolume/100`；仅在已入房且 `mode!=="off"` 且 `speakerOn===true` 时入队播放 |
| 转发拓扑 | 发送者 → 房主 → 其余所有在线成员；不回发给发送者；房主本机播放成员音频 |
| 单帧报文大小 | LAN SSE `event: audio` data JSON 实测 **511B**；UDP 加密数据报 ~630B（≤1200B，不分片） |
| 与主 SSE 关系 | 主 `/events` 的 `event: frame` 45ms 节流完全不受影响（selftest：50 帧/秒音频期间 700ms 内仍收到 11–12 帧，2Hz 摘要/事件正常） |

**链路 1：LAN（HTTP POST + SSE）**

```http
POST /api/squad/remote/audio            (公网白名单 /api/squad/remote/ 前缀；凭小队码，不走设备 token)
Content-Type: application/json
{ "code": "<小队码>", "roomId": "<roomId>", "memberId": "<senderMemberId>", "seq": 123, "pcm": "<base64 432 字符>" }
→ 200 { "ok": true }
```

```text
# 房主 → 其他在线成员（各自已连接的 GET /api/squad/remote/events SSE 连接）：
event: audio
data: {"v":1,"roomId":"…","from":"<senderMemberId>","seq":123,"ts":1766646000000,"pcm":"<base64 432 字符>"}
```

| 情形 | HTTP | body |
|---|---|---|
| 合法 | 200 | `{ok:true}`（房主本机播放 + 转发给除发送者外其余已连 remote SSE 的成员） |
| 坏 JSON | 400 | `{ok:false, error:"bad_json"}` |
| 无房间 | 403 | `{ok:false, error:"no_room"}` |
| 错码 / 非成员 / `roomId` 不符 | 403 | `{ok:false, error:"bad_code"}`（计入错码限流 10 次/60s → 锁 60s → 429 `rate_limited`） |
| `pcm` 非法 / 非 20ms | 400 | `{ok:false, error:"bad_audio"}`（**不计入**错码限流） |
| 请求体 > 4096B | 413 | `{ok:false, error:"payload_too_large"}` |

**链路 2：UDP P2P（加密信封内）**

- 成员 → 房主（明文，仍在 v1 AES-256-GCM 加密信封内）：`{ "m": "audio", "seq": 123, "pcm": "<base64>" }`
- 房主 → 其他成员：`{ "m": "audio", "from": "<senderMemberId>", "seq": 123, "pcm": "<base64>" }`（经 `UdpHost.broadcastAudio` 逐 peer 加密发送）
- 接收端按 `from` 去重排除自己；`pcm` 非合法字符串/超 700 字符丢弃；单包 ~630B < 800B 分片阈值，**不分片、≤1200B**。

**链路 3：自建中继**

- 中继不感知音频：成员/房主把上述加密 UDP 数据报按原 `fwd` 信封经中继转发；中继日志仅 `room/to/from/bytes`；实测最坏（8 人快照分片）内层加密数据报最大 1153B ≤1200B。

**互斥（语音识别长按）**

- `POST /api/voice/ptt {"action":"press"}` → 先 `setVoicePttBusy(true)`（立刻 `transmitting=false, suspended=true`，Node 侧丢弃任何在途采集帧）→ worker 在下一次 `radio_set{capture:false}`（30ms coalesce）停采。
- `{"action":"release"}` → 立即 `setVoicePttBusy(false)` 并下发 `radio_set{capture: radioTransmitting()}` 恢复采集。
- press 返回 `status!=="listening"`（无麦克风等）或异常时立即复位 `voicePttBusy=false`，不残留挂起（v1 的 `/api/voice/ptt` 请求/响应字段不变）。

**日志**：房主/成员/中继/worker 均不写 `pcm`、音频字节或明文玩家名（selftest 对日志与抓包正则断言无 `pcm` / `SBRD` / `radio_audio` / 明文名）。

### 8.5 worker / voice-manager / 环境变量 / 真实设备实测

- worker 新增命令（内部 RPC，字段与既有 `status`/`speak`/`ptt_*` 一致）：`radio_status` → `{ok:true, data:{radio:{available,captureOk,playbackOk,capturing,micVolume,speakerVolume,message,device,loopback,txFrames,txBytes,rxFrames,rxBytes,dropFrames,txFirstHex,rxFirstHex}}}`；`radio_set {capture?, micVolume?, speakerVolume?}`；`radio_play {pcm}`（入播放队列，`{ok:true, data:{queued:bool}}`）。`_status_data()` 增 `radio`（`/api/voice/state` 可见）。
- worker 异步事件（`id:null`）：`{"event":"radio_audio","pcm":"<base64>"}`（采集线程 50 帧/秒）；`{"event":"radio_error","code":"capture_failed|playback_failed","message":"<中文>"}`。`send()` 加 `_OUT_LOCK` 保证 JSON 行不交错。
- `controls.ptt_enabled` 仍为 `false`，不调用 `_start_ptt_listener()`、不监听热键；不模拟任何按键（只用官方遥测 frame）。
- 环境变量：**新增 `SB_SQUAD_RADIO_LOOPBACK=1`**（worker 不碰真实声卡：采集线程按 50fps 产生确定性回环帧——前 8 字节 `"SBRD" + u32le(seq)`，seq 从 1 起，其余字节 `(i*7+seq*13)&0xff`，首帧前 16 字节 hex `53425244010000000d141b222930373e`；播放线程只计数+20ms 节拍并记录 `rxFirstHex`）。原有 `SB_STATE_DIR`、`PORT`、`MFD_PAIRING`、`SQUAD_UDP_PORT`、`SB_SQUAD_STUN`、`SB_SQUAD_RELAY` / `--squad-relay`、`SB_SQUAD_RELAY_ADDR`、`SB_SQUAD_FORCE_RELAY`、`SB_SQUAD_TRACE` 不变。

真实硬件实测（非回环，`voice/runtime/python/python.exe voice/starvoice_worker.py`，Node 逐行 JSON 驱动，本机有麦克风/扬声器）：

```text
READY 后 status.radio → {"available":true,"captureOk":true,"playbackOk":true,"message":"","device":"in=1,out=5", ...}
radio_set {capture:false,micVolume:100,speakerVolume:100} → ok，capturing=false
speak {text:"已加入语音队列。"} → ok
ptt_press → ok status="listening"
ptt_release（约 800ms 静音）→ ok status="ready" text="" message="未检测到有效语音。"
```

无 `sounddevice` 桩测（`sys.modules['sounddevice']=None` 直接实例化 `RadioAudio`，退出码 0）：

```text
no-sounddevice status: {'available': False, 'captureOk': False, 'playbackOk': False, 'message': '音频组件 sounddevice 不可用，对讲机暂不可用（语音播报与按住说话不受影响）。', 'capturing': False}
set_config capture=True: {'available': False, 'capturing': False, 'micVolume': 150, 'speakerVolume': 50}
play() without playback: False rxFrames: 0 dropFrames: 1
stopped cleanly, frames captured: 0
```

（无音频设备/仅缺麦克风/仅缺扬声器的分支同样返回 `available:false` 或对应降级 `message`，不抛异常，其余 API 正常。）

### 8.6 自测：`node tools/squad-selftest.js` 最终实测输出（430 PASS / 0 FAIL，exit 0）

`2026-12-25T06:48:34.689Z` 全量跑（端口段 `22320-22337`，独立 `SB_STATE_DIR`/`PORT`/`MFD_PAIRING`/`SQUAD_UDP_PORT`，不触碰真实配对文件）。分节 PASS：summary 178 / lan 86 / radio 77 / p2p 41 / relay 18 / security 30。单跑：`node tools/squad-selftest.js --summary|--lan|--radio|--p2p|--relay|--security`。完整 430 行输出存于本次运行的临时文件（`%TEMP%\squad-selftest-v2-final.txt`，不随仓库分发），尾部与关键新增断言如下：

```text
StarBox 小队自测  node v22.23.2  2026-12-25T06:48:34.689Z
端口段 22320-22337（独立 SB_STATE_DIR / PORT / MFD_PAIRING / SQUAD_UDP_PORT，不触碰真实配对文件）

=== summary ===   （178 PASS：v2 摘要字段 ship.mode / hunger / thirst / drug / radiation 缺省与容错、location 始终共享且 shareLocation=false 失效、location ≤48 清洗、sanitize 白名单仍无 uec/crimeStat/token/坐标/seatName/合同/辖区、deriveState/detectMemberEvents 的 NAV 门控系列）
=== lan ===       （86 PASS：v2 快照透传、shareLocation 失效仍持续共享、NAV 不报 shield_break / 不判 critical / low_hull 仍报、NAV→SCM 恢复 critical 并补发 1 次 shield_break）
=== radio ===     （77 PASS；节选）
PASS [radio] radio: 默认 mode=off
PASS [radio] radio: 默认 micOn=true
PASS [radio] radio: 默认 speakerOn=true
PASS [radio] radio: 默认 micVolume=100
PASS [radio] radio: 默认 speakerVolume=100
PASS [radio] radio: speakerOn=false 变更后 ≤1s 对端可见（实测 422ms）
PASS [radio] radio: speakerOn=false 时不再播放（rxFrames 不增长）
PASS [radio] radio: speakerOn 恢复 true 后重新播放（rxFrames 继续增长）
PASS [radio] radio: micOn=false → transmitting=false
PASS [radio] radio: micOn=false 停止采集（txFrames 不增长）
PASS [radio] radio: micOn=true 恢复采集（txFrames 继续增长）
PASS [radio] radio: 语音识别按住期间对讲机采集挂起（transmitting=false, suspended=true）
PASS [radio] radio: 语音识别松开后对讲机采集自动恢复
PASS [radio] radio: remote/audio 合法成员 → 200（房主播放并转发给其余成员）
PASS [radio] radio: 离开房间后 active=false transmitting=false（自动停采）
PASS [radio] radio: 离房后不再采集（txFrames 不增长）
PASS [radio] radio: remote/audio 错码 → 403
PASS [radio] radio: remote/audio 非法 PCM → 400 bad_audio
PASS [radio] radio: remote/audio PCM 长度非 20ms（截断）→ 400 bad_audio
PASS [radio] radio: remote/audio 请求体超限（>4KB）→ 413
PASS [radio] radio: remote/audio 非小队成员 → 403
PASS [radio] radio: 音频转发（50 帧/秒）不拖慢主 /events frame（700ms 内 12 帧）
PASS [radio] radio: 音频转发期间主 /events 仍正常收到 event: squad
PASS [radio] radio(LAN): 房主把 remote/audio 收到的帧原样广播给其余成员（监听端收到同一 320B PCM）
=== p2p ===       （41 PASS；音频节选）
PASS [p2p] p2p: 成员音频经房主 UDP P2P 加密转发给原始客户端（解密后 320B PCM 帧）
PASS [p2p] p2p: 转发音频内容未被破坏（回环帧头 SBRD）
PASS [p2p] p2p: 音频消息字段 {m:"audio", from, seq, pcm}
PASS [p2p] p2p: 成员收到房主音频并播放（rxFrames>0，帧头 SBRD）
PASS [p2p] p2p: 房主本机播放成员音频（rxFrames>0）
PASS [p2p] p2p: UDP 收发日志/抓包不含音频明文或 pcm 字段（仅 Base64 密文）
=== relay ===     （18 PASS；音频节选）
PASS [relay] relay: 成员经自建中继收到房主音频并播放（rxFrames>0，帧头 SBRD）
PASS [relay] relay: 中继 fwd 转发计数随音频增长（密文按 room 转发）
PASS [relay] relay: 中继日志不含音频明文/pcm（只转发密文）
PASS [relay] relay: 中继转发的内层加密数据报 ≤ 1200 字节（实测最大 1153B，含音频帧）
=== security ===  （30 PASS；v2 新增节选）
PASS [security] security: POST /api/squad/radio 无 token → 401
PASS [security] security: POST /api/squad/radio 错误 token → 401
PASS [security] security: POST /api/squad/radio 用小队码当 token → 401（对讲机配置不开放给远程）
PASS [security] security: 不存在 /api/squad/remote/radio（对讲机配置无远程端点）
PASS [security] security: remote/audio 非法 JSON → 400
```

真实尾部输出（原样）：

```text
=== security ===
PASS [security] security: /api/squad/state 无 token → 401
PASS [security] security: /api/squad/state 错误 token → 401
PASS [security] security: /api/squad/state 用小队码当 token → 401
PASS [security] security: /api/trigger 用小队码当 token → 401（小队码不能触发任意动作）
PASS [security] security: /api/squad/rotate 用小队码当 token → 401
PASS [security] security: POST /api/squad/radio 无 token → 401
PASS [security] security: POST /api/squad/radio 错误 token → 401
PASS [security] security: POST /api/squad/radio 用小队码当 token → 401（对讲机配置不开放给远程）
PASS [security] security: 不存在 /api/squad/remote/radio（对讲机配置无远程端点）
PASS [security] security: publicApi 白名单仅前缀 /api/squad/remote/（/api/squad/remoteXYZ 仍需 token）
PASS [security] security: 带正确设备 token 访问 /api/squad/state → 200
PASS [security] security: remote/hello 非法 JSON → 400
PASS [security] security: 400 返回 error=bad_json
PASS [security] security: remote/audio 非法 JSON → 400
PASS [security] security: /api/squad/create 非法 JSON → 400
PASS [security] security: /api/squad/kick 非对象 JSON → 400
PASS [security] security: 坏请求后桥接仍存活
PASS [security] security: 正确小队码 hello → 200
PASS [security] security: 摘要 >8KB → 413
PASS [security] security: 合法摘要 → 200
PASS [security] security: summary 错码 → 403
PASS [security] security: summary 非小队成员 memberId → 403
PASS [security] security: leave 错码 → 403
PASS [security] security: 合法请求后失败计数清零（仍 200）
PASS [security] security: 错码 hello 第 1–10 次均 403
PASS [security] security: 同一 IP 第 11 次错码 → 429（限流锁定）
PASS [security] security: 429 返回 error=rate_limited
PASS [security] security: 锁定期间即使小队码正确也 429
PASS [security] security: 锁定期间 remote/summary 同样 429
PASS [security] security: 远程限流不影响本机 token API

================ 结果：430 PASS / 0 FAIL ================
```

退出码 0。

### 8.7 已知偏差 / 实现取舍 / 限制（给 Web 与 Android）

**无硬协议偏差**：`docs/squad-v2-contract.md` 的全部字段名、类型、接口路径、错误语义、默认值与阈值均已按原文实现；v1 的 236 条断言全部保留通过。以下是契约未逐字规定、由后端确定并需前端知晓的细化/只增项：

1. **NAV → SCM/STEALTH/`""` 切回时护盾已 ≤0.05 会补发一次 `member.shield_break`**。契约写「从 NAV 切回 SCM 后恢复正常逻辑（下次护盾掉到阈值再报）」：后端把“进入战斗时护盾已破”视为达到阈值，切回瞬间补报一次（受同成员 30s 限频约束）；切到 NAV 时若护盾本就低不会补报；`deriveState` 同时立刻按战斗逻辑计算 `critical`。这样回到战斗不会出现“红点不亮、护盾已 0 却不告警”。前端若在 NAV 期间保持“NAV 下护盾 0 不算 critical”，请在收到 `ship.mode !== "NAV"` 的快照后按 v1 规则渲染即可。
2. **`GET /api/squad/state` 的 `radio` 对象附带 10 个可选附加字段**（`captureOk/playbackOk/suspended/txFrames/rxFrames/txBytes/rxBytes/dropFrames/txFirstHex/rxFirstHex`）：只增不改，Web/Android 可忽略；`suspended` 可直接用于在 `/api/voice/ptt` 按住期间显示“对讲机已暂停”。
3. **`ship.mode` 归一化比契约略宽**：除 `VEHICLE_MASTER_MODE_SCM/NAVIGATION/STEALTH` 外，也接受简写 `SCM` / `NAV` / `STEALTH` 及 `VEHICLE_MASTER_MODE_NAV`；其他/缺省 → `""`。`vitals.radiation` 为原始值，负数或非数值按 `null`，超大截断 1e6；`vitals.drug` 兼容 `{current,max}` 对象形式；`vitals.hunger/thirst` 在 `max≤0` 时按 `null`。
4. **`location` 始终保持共享**：`identity.shareLocation` 字段为兼容旧文件仍保留，但恒为 `true`；`POST /api/squad/config` 若带 `shareLocation` 会被忽略（返回仍 `true`）。旧 identity 文件里 `shareLocation:false` 不再生效。`deriveLocation` 仅取 `hierarchy` 末项 `displayName`（≤48 字符），不再回退 id。
5. **`POST /api/squad/radio` 的校验错误返回 HTTP 200 + `{ok:false, error:"bad_request", message, radio}`**（契约 §3 的返回形态明确有 `ok:false`，故仅 JSON 语法错/非对象才用 400）；请求体上限 4KB。
6. **音频帧约束**：每帧必须是 20ms（320B），后端允许解码后 64..480 字节偶数长度以兼容边界，但**不实现跨帧重组/分片**——前端/Android 必须每次发送/接收完整 320B 20ms 帧；`remote/audio` 的 `pcm` 非法或截断 → 400 `bad_audio`（不计入错码限流）；错码/非成员/`roomId` 不符 → 403 `bad_code`（计入既有限流）。
7. **成员通过 `POST /api/squad/remote/audio` 发音频视为存活心跳**（会刷新该成员在线时间、清除 stale/offline），避免“只说话不报摘要”的旧端被误判离线。
8. **UDP 音频 `m:"audio"` 是新增的加密内层消息类型**：旧版本节点会因未知 `m` 忽略（不崩），不影响 v1 快照/PUNCH；中继只转发密文，不解析。
9. **LAN 侧音频只走 remote SSE 的 `event: audio`**（发给已连 `GET /api/squad/remote/events` 的成员），主 `/events` 不推音频；房主本机不回发自己的音；`event: audio` data 无 `type` 字段，结构固定 `{v:1, roomId, from, seq, ts, pcm}`。
10. **接收门控**：`speakerOn===false` 或 `mode==="off"` 时不播放（仍可接收、不转发给本机音频队列）；`micVolume===0` 时视为 `transmitting=false`（停采）；`micOn` 只对 `vox` 生效，`ptt` 模式下由按住状态决定（与契约 "vox&micOn，或 ptt 按住中" 一致）。
11. **`/api/voice/ptt` 互斥的实现**：press 进入 `listening` 后由 Node 立刻 `suspended=true` 并（≤30ms）让 worker 停采，release 到达即恢复；若 press 返回 `unavailable` 或超时异常，会立即复位不残留挂起。对讲机音频播放与 TTS 播报各自独立，不互相打断。
12. **`GET /api/squad/state` 增加最多 ~900ms 的等待上限**（仅在语音 worker 正在运行且对讲机探测未完成时发生；实测常规请求毫秒级，worker 未启动/演示模式不等待）。前端 1Hz 轮询不受影响。
13. **对讲机为 8kHz 单声道 20ms 语音级音质**（非音乐/HiFi）；仅支持单帧转发，8 人满员时房主上行转发为线性扇出（7 路 × 50 帧/秒 HTTP/SSE，selftest 已覆盖“不拖慢主 `/events`”与 2Hz 摘要）；高丢包下不重传、不纠错（实时优先，`dropFrames` 只增）。
14. **`.squad-radio.json`** 属于 state 目录运行时文件（本机私有配置，权限 0600），不随仓库提交；`voice/models/` 仍 gitignored（v1 说明不变）。
15. **`voice/engine/core/bridge.py` 本轮未改动**，原有「登舰语音」改动原样保留；对讲机音频完全在新增的 `voice/engine/core/radio_audio.py` 与 worker 命令层实现，不改 `bridge.py`、不改 `controls.ptt_enabled`。
16. **需要打包/分发方注意**：`radio_audio.py` 依赖 `voice/runtime/site-packages` 中的 `sounddevice`（v1 已装，无新依赖）；若目标机器缺 `sounddevice` 或没有音频设备，对讲机自动降级为 `available:false` + 可读 `message`，其余功能不受影响。测试模式环境变量 `SB_SQUAD_RADIO_LOOPBACK=1` 仅供自测，**不要带入正式启动**。

---

## 9. v3 调整轮（17.0.6Beta 第三轮：取消人数上限 + `member.quantum_interrupt`）— 2026-12-25

> 工作目录 `D:\StarCitizen\StarBox_17\StarBox17.0.6Beta`（分支 `feat/v17.0.5beta-squad`，HEAD `a530c72`）；只改后端文件，未 git commit / 切分支 / 还原；协议补充见 `docs/squad-protocol.md` 末尾「附：v3 增量协议」（§15–§16）。

### 9.1 结论与改动文件清单

`node tools/squad-selftest.js` → **484 PASS / 0 FAIL，退出码 0**（2026-12-25T10:36:35Z 全量运行；分节：**summary 202 / lan 109 / radio 77 / p2p 48 / relay 18 / security 30**）。v2 的 430 条断言全部保留通过；新增 54 条 = summary +24 / lan +23 / p2p +7。

| 文件 | 类型 | 改动要点 |
|---|---|---|
| `app/squad-room.js` | 修改 | ①`MAX_MEMBERS = 0`（0=无上限，`RoomSnapshot.maxMembers`/`remote/hello.maxMembers` 恒 0）；`create` 忽略 `maxMembers` 入参、`config` 忽略 `maxMembers` 入参；移除 `onUdpHello`/`remoteHello` 的 `members.size >= maxMembers` 检查与 `evictOneOffline()`（不再 `room_full` / 不再淘汰离线成员）；`join` 的 `room_full` 分支仅保留作旧版房主兼容提示。②新增 `shipSnapOf(sh)`：事件判定用成员快照携带完整 `ship.quantum{state,dest,etaSeconds}`（`stateSnap` 与 `applySummaryToMember.nextSnap` 共用），房主自身 pump 同样保留上一帧 `ship`（含 mode/quantum）；`EVENT_MIN_GAP` 新增 `'member.quantum_interrupt': 5000` |
| `app/squad-summary.js` | 修改 | 新增 `quantumTraveling(q)`（`state` 以 `TRAVELING` 结尾或 === `TRAVEL`）、`quantumNearArrival(q)`（`etaSeconds` 为数字且 `<= 2.5`）；`detectMemberEvents(prev, next)` 增加 `member.quantum_interrupt` 判定；导出 `quantumTraveling, quantumNearArrival`。`deriveShip`/`sanitizeShip`/`sanitizeSummary` 原有 `quantum{state,dest,etaSeconds}` 透传已满足要求（非跃迁时 `ship` 仍为对象，`dest=""`、`etaSeconds=null` 原样保留），本轮仅补断言验证、未改其逻辑 |
| `tools/squad-selftest.js` | 修改 | summary：+24 条（`MAX_MEMBERS=0`、`EVENT_MIN_GAP['member.quantum_interrupt']=5000`、`deriveShip`/`sanitizeShip`/`sanitizeSummary` 的 `ship.quantum` 透传与非跃迁不清空、`detectMemberEvents` 量子中断 14 种情形）。lan：+23 条（`create` `maxMembers=0`；`POST config {maxMembers:8}` 被忽略仍 0；量子跃迁中断端到端 13 条；连续 9 名新成员 `remote/hello` 全 200、无 `room_full`、12 人 RoomSnapshot / 12 人快照经 LAN SSE 扇出到真实成员 m1 等 10 条）。p2p：原「第 9 人 `room_full`」改为「第 9/10/11/12 名成员（UDP join）可正常加入」+7 条（12 人快照 UDP 分片重组 12 成员 / `maxMembers=0` / 无 `room_full` / 分片数 2 / 离开后回 8 人）。另修复一处 v1 遗留偶发 flake：明文泄漏断言先剔除随机密文字段 `"ct":"…"` 再匹配（3 字符 token `F8C` 可能在随机 base64url 密文中偶然命中），安全断言强度不变 |
| `docs/squad-protocol.md` | 修改 | 末尾追加「附：v3 增量协议」§15（`member.quantum_interrupt` 事件形态、判定规则表、快照透传）与 §16（`maxMembers=0` 无上限、取代 v1 的 8 人上限表述、扇形/分片实测） |
| `docs/squad-backend-report.md` | 修改 | §1 增 v3 结果行；新增本 §9 |

未改动：`app/server.js`、`app/squad-udp.js`、`app/squad-link-lan.js`、`app/squad-crypto.js`、`app/squad-state.js`、`voice/**`、`app/public/**`、`android/**`、`harmony/**`、`desktop/**`、版本号/主题数据。

### 9.2 取消人数上限（`maxMembers = 0`）

- `RoomSnapshot.maxMembers` 恒为 `0`（无上限）；`POST /api/squad/create` / `POST /api/squad/config` 的 `maxMembers` 入参忽略。
- `POST /api/squad/remote/hello` 不再返回 409 `room_full`；UDP `hello` 不再回 `{m:"error", code:"room_full"}`；`evictOneOffline` 移除（离线成员保持 `stale`/`offline` 展示直到 `leave`/`kick`/`disbanded`）。
- 扇出代码核查结论（无按 8 人写死）：`udpHost.broadcastRoom/broadcastEvent/broadcastAudio` 与 LAN `remoteClients` 均为逐成员循环；`EVENT_MIN_GAP` 限频是每成员独立 `eventSeen` Map；`hostTick`/`buildSnapshot`/`memberSort` 逐成员处理；大快照分片沿 v1（`gzip → base64url → 每片 ≤1200B，最多 32 片`）。实测快照体积/片数（`squad-crypto.packMessages`，成员字段取完整 v2 快照形态）：8 人 5210B → 2 片；**12 人 7746B → 2 片**；16 人 10286B → 2 片；32 人 20446B → 2 片；64 人 40766B → 3 片；每片数据报最大 1152B。`MAX_FRAGMENTS=32` 余量极大，未改分片常量与 `squad-crypto.js`。
- 旧版（≤17.0.5Beta 调整轮）房主仍可能返回 `room_full`：`join` 保留兼容分支，中文提示「房主的小队已满（仅旧版本房主可能限制人数）」。
- 前端注意：`maxMembers === 0` 表示无上限，不要显示「x/8」或 `x/maxMembers`。

### 9.3 新增事件 `member.quantum_interrupt`

```json
{ "v": 1, "roomId": "SQ-AB2C", "ts": 1766646000000, "type": "member.quantum_interrupt",
  "memberId": "m_4f2a…", "name": "跃迁队员", "state": "ok" }
```

走既有 `broadcastSquadEvent` 通道（房主本机主 `/events` 的 `event: squad_event`；成员 remote SSE 的 `event: squad_event`；UDP P2P/中继 `{m:"event"}`）；限频 5s/成员（`EVENT_MIN_GAP['member.quantum_interrupt'] = 5000`）；`state` 为触发帧派生状态；前端自行按 `ts` 做 4 秒黄色警告。

判定（`app/squad-summary.js` `detectMemberEvents(prev, next)`，对齐 `StarBox17.0.6Sigma/app/public/cockpit.js` 约 1307–1340 行）：

1. `prev.ship.quantum.state` 以 `TRAVELING` 结尾或等于 `TRAVEL`（大写比较）且 `!(prev.ship.quantum.etaSeconds 为数字且 <= 2.5)`；
2. `next.ship.quantum.state` 不以 `TRAVELING` 结尾且不等于 `TRAVEL`（`next.ship.quantum` 缺失/`ship:null` ⇒ 视为不再跃迁）；
3. `next.ship.quantum.state` 不含 `COOLDOWN`。

| 场景（prev → next） | 结果 | selftest |
|---|---|---|
| `QUANTUM_TRAVEL_STATE_TRAVELING`（etaSeconds=40, dest=Area18）→ `QUANTUM_TRAVEL_STATE_IDLE` | 产生 | summary 单元 + lan 端到端（含事件字段/名称/广播） |
| `TRAVEL` → `IDLE`；`TRAVELING`(eta=null) → `OFF`；`TRAVELING` → `ship:null` | 产生 | summary 单元（lan 仅覆盖 IDLE 场景） |
| `TRAVELING` → `COOLDOWN`（正常抵达） | 不产生 | summary 单元 + lan 端到端 |
| `TRAVELING` 且 `etaSeconds=2.5 / 2 / 0.8` → `IDLE`/`OFF`（临近到达） | 不产生 | summary 单元 + lan 端到端（eta=2） |
| `ALIGNING`/`SPOOLING`/`CALIBRATING`/`IDLE`/`OFF` → `IDLE` | 不产生 | summary 单元 + lan 端到端（ALIGNING） |
| `TRAVELING` → `TRAVELING`；`COOLDOWN` → `IDLE` | 不产生 | summary 单元 |
| 同一成员 5s 内第二次中断（TRAVELING→IDLE 再次发生） | 只广播 1 次 | lan 端到端（实测第 2 次在 ~0.45s 内被 5s 去重拦截） |

- 成员记录/快照透传：`stateSnap` / `applySummaryToMember.nextSnap` / 房主自身 pump 现均携带 `ship.quantum{state,dest,etaSeconds}`；`RoomSnapshot.members[].ship.quantum` 原样含 `state`/`dest`/`etaSeconds`（`dest=""`、`etaSeconds=null` 保留；非跃迁时 `ship` 仍为完整对象，不会被清空成 `null`）——已有 lan 断言验证。
- 校准/对齐阶段（ALIGN/SPOOL/CALIB/IDLE/OFF）不算跃迁中、也不触发（summary 断言逐项覆盖）。

### 9.4 自测：`node tools/squad-selftest.js` 最终实测（484 PASS / 0 FAIL，exit 0）

完整输出存于临时文件 `%TEMP%\squad-selftest-v3.txt`（不随仓库分发）。关键新增/变更片段与真实尾部：

```text
StarBox 小队自测  node v22.23.2  2026-12-25T10:36:35.676Z
端口段 21680-21697（独立 SB_STATE_DIR / PORT / MFD_PAIRING / SQUAD_UDP_PORT，不触碰真实配对文件）

=== summary ===   （202 PASS = v1 101 + v2 77 + v3 24）
PASS [summary] v3: MAX_MEMBERS=0 表示无上限
PASS [summary] v3 事件限频: quantum_interrupt 5s
PASS [summary] v3 deriveShip: demo 帧非跃迁 → ship 仍为对象，quantum={state:IDLE, dest:"", etaSeconds:null}
PASS [summary] v3 deriveShip: quantumTravel → quantum{state: TRAVELING, dest: Area18, etaSeconds: 40}（destination.displayName→dest）
PASS [summary] v3 sanitizeShip: ship.quantum state/dest/etaSeconds 原样透传
PASS [summary] v3 sanitizeShip: 非跃迁 quantum 保留 dest=""、etaSeconds=null（不被清成 null）
PASS [summary] v3 sanitizeShip: 非跃迁时 ship 仍为完整对象（未清空成 null ship）
PASS [summary] v3 detectMemberEvents: TRAVELING(eta=40) → IDLE = member.quantum_interrupt
PASS [summary] v3 detectMemberEvents: TRAVELING → COOLDOWN（正常抵达）不触发 quantum_interrupt
PASS [summary] v3 detectMemberEvents: TRAVELING 且 etaSeconds=2.5（临近到达）后结束 → 不触发
PASS [summary] v3 detectMemberEvents: ALIGNING → IDLE 不算跃迁中，不触发
PASS [summary] v3 detectMemberEvents: TRAVELING → ship.quantum 消失（不再跃迁且非 COOLDOWN）触发 quantum_interrupt

=== lan ===       （109 PASS = v1 + v2 86 + v3 23）
PASS [lan] v3 create: RoomSnapshot.maxMembers=0（无人数上限）
PASS [lan] v3 lan: 成员 ship.quantum{state:TRAVELING, dest:Area18, etaSeconds:40} 与 ship.mode=NAV 原样进入房主成员快照
PASS [lan] v3 lan: TRAVELING(eta=40, Area18) → IDLE 广播 member.quantum_interrupt
PASS [lan] v3 lan: quantum_interrupt 事件字段完整（v/roomId/ts/type/memberId/name/state）
PASS [lan] v3 lan: 非跃迁帧快照里 ship 仍为对象，quantum={state:IDLE, dest:"", etaSeconds:null}（未清空成 null ship）
PASS [lan] v3 lan: 同一成员 5 秒内第二次中断只广播 1 次（5s 去重）
PASS [lan] v3 lan: TRAVELING → COOLDOWN（正常抵达）不产生 quantum_interrupt
PASS [lan] v3 lan: TRAVELING 且 etaSeconds=2（临近到达）后结束不产生 quantum_interrupt
PASS [lan] v3 lan: ALIGNING → IDLE（对准阶段不算跃迁中）不产生 quantum_interrupt
PASS [lan] v3 lan: /api/squad/config {maxMembers:8} 正常返回（入参忽略）
PASS [lan] v3 lan: config 传 maxMembers=8 后 RoomSnapshot.maxMembers 仍为 0（无上限）
PASS [lan] v3 lan: 连续 9 名新成员 remote/hello 全部 200 ok（第 4..12 名成员）
PASS [lan] v3 lan: 超过 8 人后不再出现 room_full(409)
PASS [lan] v3 lan: 第 9 / 10 / 11 / 12 名成员正常加入并全部出现在房主 RoomSnapshot（共 12 人）
PASS [lan] v3 lan: 12 人 RoomSnapshot.maxMembers=0（无上限）
PASS [lan] v3 lan: 第 12 名成员 hello 返回 200、room.members=12、maxMembers=0 且本人已在快照中
PASS [lan] v3 lan: 12 人快照 = 1 房主 + 11 成员，房主排首位
PASS [lan] v3 lan: 12 人 RoomSnapshot 正常经 LAN SSE 扇出到真实成员（m1 收到 12 人快照）

=== radio ===     （77 PASS，与 v2 相同，全部保持通过）
=== p2p ===       （48 PASS = 原 41 + v3 7，其中原“第 9 人 room_full”替换为以下 v3 断言）
PASS [p2p] v3 p2p: 第 9/10/11/12 名成员（UDP join）可正常加入：房主 + 桥接成员 + 10 原始客户端 = 12 人全部 online 且有摘要
PASS [p2p] v3 p2p: 12 人 RoomSnapshot.maxMembers=0（无上限）
PASS [p2p] v3 p2p: 第 9/10/11/12 名成员全部出现在 RoomSnapshot.members
PASS [p2p] v3 p2p: 超过 8 人后不再收到 room_full 错误（扩展成员 messages 无 error）
PASS [p2p] v3 p2p: 12 人快照经 UDP 分片重组后在原始客户端完整还原（12 名成员 / maxMembers=0；实测 members=12 maxMembers=0）
PASS [p2p] v3 p2p: 12 人快照分片数 2（2..32），数据报 ≤1200B
PASS [p2p] v3 p2p: 扩展成员 leave 后房间回到 8 人（原 8 人测试成员仍在）
=== relay ===     （18 PASS，与 v2 相同）
=== security ===  （30 PASS，与 v2 相同）
```

真实尾部输出（原样，`%TEMP%\squad-selftest-v3.txt`）：

```text
PASS [security] security: 摘要 >8KB → 413
PASS [security] security: 合法摘要 → 200
PASS [security] security: summary 错码 → 403
PASS [security] security: summary 非小队成员 memberId → 403
PASS [security] security: leave 错码 → 403
PASS [security] security: 合法请求后失败计数清零（仍 200）
PASS [security] security: 错码 hello 第 1–10 次均 403
PASS [security] security: 同一 IP 第 11 次错码 → 429（限流锁定）
PASS [security] security: 429 返回 error=rate_limited
PASS [security] security: 锁定期间即使小队码正确也 429
PASS [security] security: 锁定期间 remote/summary 同样 429
PASS [security] security: 远程限流不影响本机 token API

================ 结果：484 PASS / 0 FAIL ================
```

（上为 `%TEMP%\squad-selftest-v3.txt` 的最后 13 行原样。）

### 9.5 已知偏差 / 实现取舍 / 给前端与 Android 的注意点

1. **判定用「后缀/全等」而非字面 `includes('TRAVEL')`**：真实遥测枚举形如 `QUANTUM_TRAVEL_STATE_TRAVELING / _IDLE / _ALIGNING / _SPOOLING / _CALIBRATING / _COOLDOWN / _OFF`，前缀 `QUANTUM_TRAVEL_STATE_` 本身含 `TRAVEL`，按字面「state 不含 TRAVEL」将永远不成立；故对齐 Sigma：`isTravel = state.endsWith('TRAVELING') || state === 'TRAVEL'`（大小写不敏感）。Sigma 的遗留 `JUMP/JUMPING` 与 `etaOk`（仅凭 ETA 猜跃迁）分支未启用（当前遥测不存在该形态）。
2. **当前帧 `ship.quantum` 缺失视为「不再跃迁且非 COOLDOWN」**：若上一帧真正跃迁中，下一帧 `ship:null`/`quantum:null` 会触发一次 `member.quantum_interrupt`（比 Sigma 的「当前帧必须 hasVehicle && hasQuantum」略宽，属“信号丢失也视为中断”的取舍；已在 summary 单元断言并记录）。正常 `IDLE/OFF/ALIGNING/...` 帧仍带 `quantum` 对象，保证「ALIGN→IDLE 不触发」不受影响。
3. **临近到达判定**：`etaSeconds` 为有限数字且 `<= 2.5` 视为临近到达；`etaSeconds === null`（未知 ETA）不视为临近到达（中断仍触发）。数值 `0`（若出现）按 `<= 2.5` 处理。
4. **`state`/`dest` 清洗**：沿用 `cleanText(..., 48)`；`etaSeconds` 负数归 0、非数值归 `null`（v1 起的既有规则，未改）。
5. **`room_full` 仅为旧房主兼容保留**：新版房主永不返回；`POST /api/squad/join` 收到 `room_full` 时提示「房主的小队已满（仅旧版本房主可能限制人数）」。`app/squad-link-lan.js` 中 409 → `room_full` 的映射未改（仅旧房主可能触发）。
6. **`POST /api/squad/create` / `config` 的 `maxMembers` 入参被忽略**（不报错、不回显）：`config` 响应仍为 `{ok, alias, shareLocation, squadVoiceAlerts, ...getState()}`，如需读取上限请看 `state.room.maxMembers`（恒 0）。
7. **旧版成员接入 12+ 人房间**：旧版（≤v2）成员自身没有人数校验，可正常加入；其渲染若按 8 人写死由前端处理。旧版房主（8 人上限）仍会拒绝第 9 人——这是旧房主行为，非本端。
8. **离线成员不再被淘汰**：满员淘汰逻辑已移除；离线成员会一直保留在 `RoomSnapshot.members`（`online:false`、`state:"offline"`）直到其 `leave`、被 `kick` 或房间解散。前端成员栏需容忍 `offline` 成员继续占位。
9. **selftest 测试调整（非行为变更）**：p2p 明文泄漏断言改为先剔除密文 `"ct":"…"` 再匹配（`F8C` 这类 3 字符短 token 在随机 base64url 密文中会偶发命中，已在本次调试中实际遇到一次；安全断言本身保留 `Fuyoo|闪电|"summary"|"hello"|"health"|"ship"|"vitals"|F8C|极光` 全套 token）；p2p 原「第 9 人 `room_full`」断言按新语义替换为 12 人加入断言；其余 v1/v2 断言未删未改。
10. **未改动的其它模块**：`squad-crypto.js`、`squad-udp.js`、`squad-link-lan.js`、`squad-state.js`、`server.js`、`voice/**`、`app/public/**`、`android/**`、`harmony/**`、`desktop/**`、版本号与主题数据均未动；本轮未新增任何依赖。