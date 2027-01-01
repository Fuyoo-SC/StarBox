# v86 社交客户端（2027-01-01）

版本：`17.0.6-Alpha1261231_6` / versionCode 86（继承 v85 的 Alpha 83 + 语音/唤醒/Star-80/调试模式；新增桥接社交客户端 + 安卓原生社交页；按需求 PC `StarBox.exe` 不再做社交页，社交界面只放 APK）。

## 架构

- 服务端：`https://154.202.119.190:443`（独立闭源社交服务，直连 TLS 443，自签 IP 证书；管理台 `/admin/login` 仅用户名+密码、已关闭动态码；服务端软件及源代码不随本仓库发布，著作权归服务端开发者/运营方所有）。
- 桥接是唯一 C/S 客户端：`app/social-client.js` 负责 REST、自研 RFC6455 WSS、本地 SQLite、位置上报、语音提示与 `/api/social/*` 路由；APK 只访问本地桥接，不直连社交服。
- 证书固定：runtime 内置 `app/social/server.crt`，`https/tls` 用 `ca:[cert]` + `rejectUnauthorized:true`；`SB_SOCIAL_URL`/`SB_SOCIAL_CA` 可覆盖，`SB_SOCIAL_INSECURE=1` 仅限本地调试。
- 持久化（`SB_STATE_DIR`，默认 `%LOCALAPPDATA%\StarBox\state-v2`）：
  - `social/account.json`：`{uid, token, nickname, avatar, faction, createdAt, origin}`，token 不回传 UI/日志；
  - `social/settings.json`：`voicePrompt`（默认 false）、`autoLoc`（默认 true）、`maxStoreMB`（默认 50，可 10–500）、已读游标 `read`、手填位置 `manualLoc`；
  - `chat message/chat.db`：SQLite（WAL）本地聊天库，保存超过 48h 的历史，超限按最旧消息清理。

## 桥接社交客户端（`app/social-client.js`，新增）

- 状态机：WSS `hello → ONLINE → SX`；应用层 PING 20s / PONG 超时 15s；断线指数退避 1→2→5→10→30s；`UNAUTHORIZED`/close 4001/401 进入 `auth_error` 停止重试；503/1013 进入 `maintenance`。
- 缓存：好友、在线/SX、小队、申请、封禁、条款、配置、更新；`/v1/me`、`/v1/friends`、`/v1/terms`、`/v1/privacy` 刷新；服务端错误统一归一化为 `{ok:false,error:"CODE",message,...extras}`。
- 消息：WS `MSG` 发送 + 唯一 `clientId`，等 `ACK`/`ERR`（5s 超时）后落库；`history` 合并本地与服务端（离线返回缓存 + `offline:true`）；`MSG_DEL` 置已删并清正文；未读只对实时收到的非自己消息计数，`read` 游标单调递增。
- 位置：`autoLoc` 时从遥测 `frame.actor.state.location.hierarchy` + `app/public/locations.json` 推算 `35 星系 / 36 行星 / 37 区域 / 38 舰船`（FNV-1a 32-bit `stableId`，例如 Stanton=1435221550、Hurston=730521638、Lorville=2392371670、Nyx=2080768256），每 2–5s 变化或心跳上报 WS `LOC`，服务器 10min TTL；支持手填 `manualLoc`（优先）和清除恢复自动；`gameServer` 仅来自手填。
- 语音提示：`voicePrompt=true` 时对好友上线、同服、新私信、好友请求调用桥接 `voice.speak`（最小间隔 6s、队列 5，默认关）。
- 调试：社交连接/重连/收发帧摘要写入 `app/debug-log.js`（cat=`social`，敏感字段脱敏），`/api/debug/status` 增加 `social` 摘要；日志不落盘。
- 本地接口（均需现有设备鉴权，更新期间 GET 可读、写操作受门禁）：
  - `POST /api/social/register`、`GET /api/social/status`、`GET /api/social/snapshot`（状态+好友+在线+三频道最近消息+未读，供 APK 1.5s 轮询）、`POST /api/social/consent`、`PATCH|POST /api/social/profile`、`POST /api/social/settings`、`POST /api/social/manual-loc`
  - `GET /api/social/friends`、`GET /api/social/friends/search`、`POST /api/social/friends/action`、`GET /api/social/roster`、`GET /api/social/squads`、`GET /api/social/squad`、`POST /api/social/squad/action`、`POST /api/social/report`
  - `GET /api/social/history`、`POST /api/social/send`、`POST /api/social/read`

## Android 社交页（`SocialActivity.java`，新增）

- 入口：主驾驶舱顶栏「设置」右侧新增 92 宽「社交」键（对话气泡图标 + 未读红色角标，99+ 封顶）；点击携带 host + 设备令牌打开 `SocialActivity`（未配对提示先连星桥），返回时刷新角标。
- 全屏前置门：首次注册（昵称 1–20 字 / 阵营 / 头像）、条款与隐私同意（版本不一致自动刷新）、加载/错误重试；未同意不可关闭写入。
- 顶栏 + 横幅 + 5 标签：`世界 / 小队 / 好友 / 众生相 / 我的`；横幅展示离线重连、更新提示、封禁只读（至/原因）、维护；封禁/维护/未同意/未注册时全部输入与写按钮置灰拦截。
- 轮询：前台每 1.5s `GET /api/social/snapshot`（404 自动退化 `/api/social/status`），消息增量 `since` + 每 20s 全量补齐，新消息/发送自动吸底。
- 功能：世界/小队/私聊历史与发送、未读清零；好友申请/同意/拒绝/取消/删除/屏蔽/解除、搜索 UID、在线/联机/同服/位置徽标、点击昵称看资料（加好友/举报/复制 UID）；小队创建/加入/退出/踢人/转让/解散与小队聊天；众生相分页搜索；我的（资料可见性、位置分享、装扮、语音提示/自动位置开关、手填位置、条款隐私、调试信息、测社交连接）；长按他人消息举报。
- 只读/安全：`SocialActivity` 不导出（`exported=false`）、`sensorLandscape`、`adjustResize|stateHidden`；不新增权限；打开社交页时暂停驾驶舱保活通知与语音唤醒门控，返回后恢复；未使用任何 WebView。
- `BridgeAssistantClient.java` 新增 18 个 `social*` 方法（Bearer + `X-Device-Token` + `X-MFD-Token`）；`CockpitView.java` 增加 `onSocialRequested()`/`setSocialUnread()` 与 `__social` 命中；`MainActivity.java` 处理启动/返回/角标刷新。

## 测试与验证

| 项目 | 结果 |
|---|---|
| 社交服务端自测（Node 24 `node --test`，本地） | 26/26 通过 |
| 桥接社交单元测试 | 73/73 通过 |
| WSS PING/PONG 测试 | 4/4 通过 |
| 桥接社交端到端（DEMO + 本地社交服，含重读/离线重启/本地库超限清理） | 127/127 通过 |
| 线上固定 TLS/WSS（`154.202.119.190`） | 19/19 通过 |
| 既有桥接路由回归 | 18/18 通过 |
| 线上参考客户端联调 | 91 项 86 通过；4 项服务端/契约差异已在桥接归一化（嵌套错误、`entries/items`、`bit` 转布尔、`FRIEND_ACCEPT` 单推、`leave.squad` 语义、`hello.t="hello"` 等），1 项为测试驱动自身 bug 已修 |
| 最终 v86 exe probe | `/api/health`=`17.0.6-Alpha1261231_6`/86/protocol 2；配对后已注册账号 online/ws=true；`/api/social/snapshot` 200（含 profile/friends/online/tail/unread/terms/config）；`/api/social/history?channel=world` 200（count 4）；空消息发送 400 `EMPTY_TEXT`；`/app.apk` 与 v86 APK 摘要一致 |
| Android 构建 | 通过；`aapt dump badging` vc86 / `17.0.6-Alpha1261231_6`，minSdk 24 / target 34；签名 v2/v3 有效，证书 SHA-256 `045a57a9…d87c`（同 v58）；dex 含 `SocialActivity`/`__social`/`/api/social/*` |

## 本次构建

| 文件 | 大小(字节) | SHA-256 |
|---|---:|---|
| `StarBox-17.0.6-Alpha1261231_6.apk` | 122,018,145 | `43b6b32a3dcfb111cd8ea3e92af72c4e86e753c47134a7dd0258d969f075da5e` |
| `StarBridge-17.0.6-Alpha1261231_6.exe` | 270,606,404 | `450f93cd70a023e6e64b2997a1d8703447291533162b31b9037c29befc2fc896` |
| 内嵌 `runtime.zip` | 203,910,337 | `6bc795effb3e730e5ccf0c574f95d7518fcb7482ff8d88a9c11a0daf040396d1` |
| `star80-core.zip`（未变，v86 下载源） | 18,795,261 | `91edb0ff043d6fc38465529a3c0e8bb7fc06dd8038d2767cd9c7d91df6171a14` |
| `star80-asr.zip`（未变，v86 下载源） | 307,732,488 | `c4d7999ad0e5a31be4d32be8d24f4cf3c088c40e46421e5567444a19dacf2a4b` |

> 说明：社交服务端为独立闭源组件，不随本仓库或 Release 发布；服务端软件著作权归服务端开发者/运营方所有。用户协议（1.1）与隐私政策（1.2）由服务端 `/v1/terms`、`/v1/privacy` 下发。

## 已知限制 / 待验证

- **未在真机运行社交页**：本机无设备/模拟器，全部界面排版、软键盘、吸底滚动与交互流程只通过编译、dex 字符串检查与代码走查，需要真机回归一次。
- **PC `StarBox.exe` 社交界面未做**（按用户决定取消）；`StarBox.exe` 未重建，公开 Web 页面保持官方原样。
- 桥接离线重启后好友/小队/在线仅存内存缓存，重连 `hello` 后恢复；离线时 `friends` 返回 503 `OFFLINE`，本地聊天记录仍可读。
- `gameServer` 不从遥测自动推断，只用手填；真实电脑星声 TTS 提示未在正式进程中实测（开关默认关）。
- 清理本地聊天库超限时同步 SQLite DELETE/VACUUM 可能阻塞事件循环约 1–2 秒（10–50MB 量级）。
- 顶栏「社交」键占用 92 宽，主驾驶舱/小队页星动栏左缘相应右移约 98 虚拟像素。
- 线上留有联调测试账号/消息与 1 条 open 举报，消息 48h 自动过期，属预期测试足迹。
