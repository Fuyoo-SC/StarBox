**简体中文**　·　**[下载 17.0.5 正式版](https://github.com/Fuyoo-SC/StarBox/releases/download/v17.0.5/StarBox.zip)**　·　[快速开始](#第一次使用)　·　[更新记录](https://github.com/Fuyoo-SC/StarBox/releases/tag/v17.0.5)

> **17.0.6Beta · 小队远程信息共享（本地测试版，第 54 版）**：本目录 `StarBox17.0.6Beta/` 是基于 17.0.5 的独立工作副本，新增「小队」屏、P2P / 局域网 / 自建中继远程摘要、队友状态语音告警，并在调整轮重做顶栏、可折叠小队成员栏与二级面板、受击 / 回血光效、主界面长按中心圈语音识别气泡与小队对讲机；未推送公开仓库，主仓库未被修改。详见 [docs/releases/17.0.6Beta.md](docs/releases/17.0.6Beta.md) 与 [docs/squad-protocol.md](docs/squad-protocol.md)。

![星盒 StarBox 正式版](docs/release/cover.png)

**把《星际公民》的遥测仪表装进口袋。** 星盒 StarBox 是一套开源、免费的《星际公民》移动 / 桌面遥测仪表盘：电脑端桥接程序读取游戏遥测，手机、平板与桌面端实时显示飞船和玩家状态，并可将触控按键发回游戏。

17.0.2 已带来语音播报与语音环形菜单、星动栏状态联动、每艘飞船专属登机动画、全面视效与震感音效、Windows 电脑端和桥接程序。**17.0.5 正式版（第 51 版）**在 17.0.4 斜切连接页、无边框窗口与跨电脑连接的基础上，补齐页面 / 模式过渡动效、等待页预览、设置页滚动点击命中修复、自定义按键音效与电脑声源、低延迟语音、护盾恢复告警抑制、PWA 图标与缓存版本更新；桥接程序改为原生无边框标题栏、关闭行为可选（退出 / 最小化至托盘 / 每次询问），并修复 Android 7.0 / 7.1 按键音效兼容问题，保留 17.0.3 全部修复。

## 遥测接口与封号风险说明

**星盒内所有游戏内操作，均为通过《星际公民》Alpha 5.0 官方 Telemetry 遥测接口输入游戏。** 星盒不是外挂、修改器或键鼠模拟器：

- **官方接口**　数据读取使用官方 SDK 5.0.0 的 `TelemetryStream`；界面与语音触发的所有游戏内操作使用官方 `ListTriggerableActions` / `TriggerGameAction`（本地 gRPC `127.0.0.1:2942`），与玩家按键等价。官方接口不开放战斗动作，并由游戏端限频。
- **不碰游戏本体**　不读取游戏内存、不注入 DLL、不修改游戏文件、不模拟键鼠、不截获或篡改游戏网络通信，也不需要 RSI 账号或密码。
- **玩家主动开启**　需在游戏「选项 → COMMS / FOIP / Etc.」中手动开启 `Game Telemetry`、`Game Telemetry Actions`；关闭遥测后星盒只能进入离线预览。

**真实封号风险评估：正常手动使用风险很低，但不存在官方承诺的绝对零风险。**

- 官方推出 Telemetry API 与开源 StarDeck 正是用于外设、仪表盘和伴随应用；星盒只调用该公开接口，动作全部来自官方可触发列表。正常手动使用前提下，目前没有公开证据表明使用官方 Telemetry 伴随应用会被封号。
- 但 CIG / RSI 服务条款与 EAC 仍保留针对作弊、宏、自动化和未授权第三方工具的宽泛条款；CIG 未提供“第三方遥测应用永不被处理”的保证，并明确保留移除被滥用接口功能的权利。[官方 Telemetry 文档](https://developers.robertsspaceindustries.com/sc/sdk/5.0.0/telemetry/) 的 Acceptable Use 禁止利用接口自动化游戏操作、获取不公平优势、滥用游戏或其玩家、破解游戏，并要求动作由玩家操作触发、不要循环或定时触发。
- **本项目需注意的边界**　「辅助降落」在玩家手动启动后，会在达到高度 / 预警条件时自动发送放下起落架和着陆后关闭引擎的动作；这些动作仍走官方 `TriggerGameAction`，但属于自动执行游戏操作，是星盒中最接近官方禁止的 gameplay automation 的功能。追求最低风险请勿启用辅助降落，所有操作保持手动逐次点按。
- **一键启动算不算宏**　它由玩家单次手动点击触发，依次发送官方主电源与引擎动作，不循环、不定时、不模拟键鼠，属于短序列辅助而非挂机宏；若追求最严格手动逐项操作，可分别手动点主电源与引擎。
- **结论**　使用原版星盒、仅做遥测显示与手动点按官方非战斗动作时，真实封号风险很低；若启用辅助降落，或自行改造成循环 / 定时触发、自动战斗、按键模拟、读取内存等用法，风险显著上升并需自行承担。请遵守 RSI 服务条款与官方 Telemetry 可接受使用规范。

## 小队远程信息共享（17.0.6Beta 新增）

像打团本一样看全队状态：把几位队友的飞船与生命摘要集中投屏到一块「小队」屏。

- **入口**　顶栏顺序为 `状态 · 设置 · 星动栏 · 游戏连接 · 小队 · 信号角`：「小队」方块在「游戏连接」右侧（成员数徽标；有队友倒地 / 阵亡 / 危险时红色呼吸），信号条独立成最右角小格。全屏小队屏与设置页同一套视觉语言，Web / iOS PWA、Android、HarmonyOS 与 Windows 桌面端完全一致。
- **创建 / 加入**　房主填房间名点「创建小队」，复制 `SBX1-` 邀请码发给队友；队友粘贴邀请码加入，或在同一 Wi‑Fi 下手填房主电脑的 `IP:8787` 与 6 位小队码走局域网。全部手动填写，不做 mDNS、不扫描局域网、不自动获取配对码。
- **小队成员栏**　单列独立细线成员栏（高 138）：玩家名、我 / 房主徽标、所在位置（与名字同行、整栏居中）、状态胶囊、船名 · 船厂、船体 / 护盾 / 玩家血量三条；右侧浅色倒三角展开 / 收起二级面板（二级面板 = 载具量子跃迁：是 → 目的地 + 剩余到达时间，否 → 自动顺滑补齐空位；玩家异常状态：饥饿 / 水分 < 50%、血药浓度 > 20%、辐射过高），面板高度随内容自适应；整页可拖动 / 滚轮上下滑动，展开时下方成员栏顺滑下移、收起自动补位。房主可重新生成 / 复制邀请码、解散小队、在二级面板里二次确认踢出队员；队员可离开小队。
- **成员栏光效**　受击短促告警：血量减少红；护盾减少（仅战斗模式）> 50% 白、25–50% 黄、0–25% 红；船体完整度减少 > 50% 橙、≤ 50% 红。回血：绿色呼吸光（回血亮起、结束散去）。血量 0 整栏红色主题；二级面板存在异常时整栏黄色主题；量子巡航（NAV）模式护盾关闭属正常，护盾条置暗且不触发护盾告警 / 语音。
- **传输**　局域网 HTTP（只认小队码、限流、摘要 ≤8KB）优先；跨网络用 UDP P2P 打洞（STUN → HMAC(code) 握手 → X25519 + HKDF + AES-256-GCM，单包 ≤1200B、gzip 分片，8 人满员自动分片，篡改 / 重放丢弃）；打洞失败可降级到自建中继（`node app/server.js --squad-relay` 或 `SB_SQUAD_RELAY=1`，只转发密文）。无云端。
- **事件与语音告警**　队友倒地、阵亡、重生、船体过低、护盾被击破（巡航模式除外）时，小队屏弹出事件横幅，电脑端星声同步语音播报（顶条「语音告警」可一键开关，只播报队友，不播报自己）。
- **主界面语音识别**　长按主界面中心圈约 0.46 秒 → 中心圈下方弹出大语音气泡，按住即开麦，松开后显示识别原文与「星声：」回复（短按中心圈仍是环形菜单）；使用电脑端桥接内置 faster-whisper 本地模型（`voice/models/base`），不联网、不监听全局热键、非按住状态绝不开麦，切后台 / 离开立即释放。
- **小队对讲机**　小队屏底栏为对讲机：`关闭 / 保持开启 / 按下说话`、麦克风开/关、扬声器开/关、麦克风音量与接收音量两条 0–200% 滑条；PTT 模式按住「按住说话」发射（滑出取消、切后台自动松开），其它模式显示状态胶囊。语音由房主桥接星型转发（PCM s16le / 8 kHz / 20 ms，局域网 SSE、UDP P2P、中继三条链路）；任何成员关闭麦克风或扬声器时，其成员栏右侧显示红 / 橙小角标。
- **安全边界**　只上报白名单摘要（船名 / 船厂 / 船体 / 护盾 / 玩家血量 / 量子 / 倒地 / 阵亡）；远程消息永远只读，**不会触发 `TriggerGameAction` 或任何按键 / 自动化**；不读内存、不改游戏文件、不做敌方识别。

## 语音播报与语音环形菜单

星盒的语音播报能力来自开源项目 **VerseCopilot**，感谢原作者开源与持续维护。原项目地址：[https://github.com/fuchunqing/VerseCopilot](https://github.com/fuchunqing/VerseCopilot)　·　作者 B 站：**是小黑咯**

点击中心圈即可打开语音环形菜单，在「语音播报设置」中集中管理语音与告警：

<p align="center"><img width="48%" src="docs/release/10-voice-ring.png" alt="语音播报设置第一页">
<img width="48%" src="docs/release/10-voice-ring-2.png" alt="语音播报设置第二页"></p>

- **环形菜单交互**　靠中心圈侧「−」、靠外侧「+」，支持连续点按；调整即时生效并以气泡提示当前值，到边界提示已到边界。
- **可调项目**　语速、音量、告警频率、普通告警防刷屏冷却、护盾危险阈值、氢燃料 / 量子燃料低量阈值、水分 / 饥饿提醒阈值、诱饵弹余量提醒。
- **告警频率与限频**　告警频率提供跟随冷却、每 10 / 20 / 30 / 60 秒、仅提醒一次六档；全局冷却、同类告警复播间隔与同一语音短时间去重同时生效，修复水分 / 燃料较低时反复播报的问题；恢复正常后重新计数。
- **原有语音能力**　播报总开关、AI 音色、识别语言、播报项目开关、试听、AI 大脑、辅助降落与语音状态均保留。
- **全端同步**　Windows 桌面端、Android、Web / iOS、HarmonyOS 内置网页均支持同一套语音环形菜单与设置。

## 星动栏

顶栏星动栏持续显示飞船 / 载具 / 地点与连接状态，统一驱动以下状态与动效：

- **着陆**　起落架放下 / 收起、降落状态与着陆提示。
- **跃迁**　量子跃迁准备、跃迁中与到达状态。
- **导弹预警**　来袭导弹警告与高亮提醒。
- **受击联动**　受到攻击时与飞船状态联动反馈。
- **加力条**　加力储备 / 推进输出状态条实时显示。
- **桥接星动栏**　桥接窗口复用星盒星动栏造型语言，显示语音播报连接状态与断开 / 启动原因。

## 登机动画

- **每艘飞船均有专属登机动画**　进入驾驶座时按飞船身份播放对应登机序列，不再是通用占位动画；从步行状态登船、切换座位与登机完成状态均保持连续。
- **17.0.3 名称清洗**　自动剥离官方遥测附加的 `SeatDashboard` / `Pilot_SeatDashboard` 等内部座位后缀，登机大标题与副标题只显示干净醒目的飞船型号与类名（如 `AURORA MK2` / `RSI_Aurora_Mk2`、`GALAXY` / `RSI_Galaxy`）；Android、Web / iOS、HarmonyOS 与 Windows 桌面端同步生效。
- **玩家模式**　生命体征、环境数据、表情动作、收藏与拖拽互换完整保留。

## 17.0.3 一键启动与断电同步修复

- **无电源 / 按 U 断电回到一键启动**　进入无电源飞船驾驶座时直接显示「一键启动」面板；刚叫出、默认关电的飞船即使遥测同时报出滞后的 `pwr=NOMINAL` 与电源分组为真，只要子系统告警（引擎 / 武器 / 护盾 / 冷却 / 量子 / 雷达）全部为 `OFF` 或所有电源分组均为 `false`，仍正确判定为断电并显示一键启动；在座位按 U 关闭主电源后，面板同步切回一键启动；断电状态下下座再上同一艘飞船仍保持一键启动，直到真正上电后才切回速度表。
- **飞船一键启动启动全部组件**　优先发送主电源 `v_power_set_on`，等待遥测确认反应堆上线后再发送引擎 `v_power_set_thrusters_on`（必要时幂等重试一次），避免旧逻辑只执行 `v_flightready` 或 180ms 连发被官方限频，导致只启动部分组件；战斗 / 巡航模式均适用。断电、离座或切换载具会取消未完成的后续启动序列。
- **地面载具兼容**　地面载具原有本地模拟与回退逻辑保持不动；Android、Web / iOS、HarmonyOS 与 Windows 桌面端同步。
- **Windows 端一键启动图标动效**　修复电脑端电源图标分段光环旋转过快的问题，待机约 9.36 秒/圈、启动中约 0.86 秒/圈，与移动端动效速度一致。

## 全面视效升级、震感反馈与音效

- **全面视效**　切角组件、动态雷达中心圈、星动栏、主题配色与转场动效统一重做；飞船 / 玩家模式切换仅左右侧键和信息面板滑出 / 滑入，顶栏、中心圈与底栏保持静止。
- **左右切换键**　与移动端一致的切角斜边外形 + 偏白浅色流动箭头。
- **启动动画**　去掉原生第一段启动画面，只保留第二段进场动画；动画中心圈与进入界面后的中心圈同心对齐。
- **音效**　提供关闭 / 清脆 / 气泡 / 机械 / 和弦五种预置按键音效、自定义音效与音量调节，并可选择由手机本机或游戏电脑播放。
- **震感反馈**　支持震动开关与 0–100 强度调节；开关与强度可跨重启保存，拖动强度不会自动重新开启震动。
- **多屏适配**　手机、平板、折叠屏横竖屏自适应，竖屏统一提示「请横屏使用」。

## Windows 电脑端 StarBox.exe

与移动端共用同一套驾驶舱引擎、界面、动效与设置，首次启动自动读取桥接配对码并连接。

<p align="center"><img width="48%" src="docs/release/02-desktop-ship.png" alt="桌面端飞船模式">
<img width="48%" src="docs/release/03-desktop-player.png" alt="桌面端玩家模式"></p>

- **17.0.4 无边框窗口**　默认无边框，自绘深色标题栏（左侧 StarBox 图标 + 版本号，右侧最小化 / 最大化 / 关闭）；支持拖动、双击最大化 / 还原、窗口四边与四角缩放；F11 全屏、Esc 退出全屏。17.0.5 保留网页中心圈启动动画，并在首帧合成后再显示窗口，避免启动闪烁。
- **17.0.4 游戏连接页**　与移动端统一的斜切三栏面板（桥接地址 / 遥测口令 / 配对码），跟随非载具模式主题色；支持跨电脑连接游戏电脑上的 `StarBoxBridge.exe`，游戏内无需开启外部 / 局域网访问。17.0.5 修正桌面端本机连接时可只填配对码（地址留空默认连接 `127.0.0.1:8787`）。
- 支持全屏、多开、记忆配对码与桌面按键音效（含自定义音效与电脑声源播放）。
- 桥接在线但游戏未启动时也可直接进入飞船 / 玩家预览。
- 离线冷启动预览不再因遥测快照为空而闪退。
- 17.0.3 修复登机动画船名后缀与无电源 / U 断电后一键启动状态、组件启动不完整问题。

## 桥接程序 StarBoxBridge.exe（桥接模式升级）

电脑上的数据与语音中枢，界面与星盒驾驶舱使用同一套切角组件、字体、配色和动效。

<p align="center"><img width="48%" src="docs/release/01-bridge-connected.png" alt="桥接已连接">
<img width="48%" src="docs/release/09-bridge-starting.png" alt="桥接未连接"></p>

- **状态主题**　已连接为青绿主题并滚动粗体 **LINK**；未连接平滑切换橙色主题、红色高亮并滚动 **NONE**，中心圈显示 **ERROR** 与原因气泡。
- **中央配对码**　6 位配对码直接显示在动态雷达中心圈内，点击中心圈即可复制配对码。
- **四角组件**　顶栏中心显示语音播报连接状态；左上「复制网络地址」、右上「复制网页版链接」、底部三段按钮选择右上角 X 的行为（退出 / 最小化至托盘 / 每次询问）。
- **内嵌运行时**　单文件内嵌 `app`、`proto`、`voice`（含 Python 运行库），首次启动自动解压到 `%LOCALAPPDATA%\StarBox\core`，保留配对与设备令牌；版本升级自动替换旧运行时。
- **关闭策略**　默认每次询问；可在窗口底部选择直接退出、最小化至托盘或每次询问，选择会跨重启保存。

## 移动端：Android / iOS / HarmonyOS

安卓安装 `StarBox.apk`；iPhone / iPad 用 Safari 打开电脑地址并「添加到主屏幕」；HarmonyOS 4 可安装 APK，HarmonyOS NEXT 可用浏览器访问同一地址或使用 `harmony/` 工程。

<p align="center"><img width="48%" src="docs/release/05-mobile-ship.png" alt="手机横屏飞船模式">
<img width="48%" src="docs/release/06-mobile-player.png" alt="手机横屏玩家模式"></p>

<p align="center"><img width="48%" src="docs/release/07-tablet-ship.png" alt="平板横屏自适应">
<img width="22%" src="docs/release/08-portrait-hint.png" alt="竖屏提示"></p>

- 同步包含 17.0.5 等待页预览、连接页密码显示 / 光标定位、设置页滚动点击修复、自定义音效与音效播放源、护盾恢复告警抑制，并保留 17.0.3 登机名称清洗、无电源面板回到一键启动与飞船全组件启动修复。
- 自定义按键、主题色、语言、音效、震动与连接信息跨重启保留。

## 设置页与作者的话

<p align="center"><img width="60%" src="docs/release/04-settings-author.png" alt="设置页作者的话"></p>

全端设置 → 关于星盒底部为「作者的话」：蓝色标题、橙色正文，保留原橙色字号且末尾无句号；下方附作者游戏内 ID 行：「作者游戏内ID为Fuyoo，可以添加作者好友一同进行游戏内星盒体验」。支持作者可通过「爱发电」或「Ko-fi」按钮。

## 第一次使用

1. 从 [v17.0.5 Release](https://github.com/Fuyoo-SC/StarBox/releases/tag/v17.0.5) 下载 `StarBox.zip` 并完整解压，`StarBox/` 下只有 7 个文件。
2. 电脑安装 **Node.js 18+**；双击 **`StarBoxBridge.exe`**，等待窗口中央显示 6 位配对码。
3. 在《星际公民》内开启 **Telemetry** 遥测；手机 / 平板与电脑连接**同一 Wi-Fi**。
4. 选择设备：

| 设备 | 操作方法 |
| --- | --- |
| 安卓手机 / 平板 | 安装 `StarBox.apk`，地址填 `电脑IP:8787`，配对码填桥接窗口 6 位数字。 |
| HarmonyOS 4 / EMUI | 安装 `StarBox.apk`，连接方式同安卓。 |
| iPhone / iPad | Safari 打开 `http://电脑IP:8787/` → 添加到主屏幕 → 填配对码，详见 `IOS用户看这里.txt`。 |
| HarmonyOS NEXT | 浏览器访问 `http://电脑IP:8787/`，或按 `鸿蒙用户看这里.txt` 使用 `harmony/` 工程。 |
| Windows 电脑 | 本机：双击 `StarBox.exe`，自动读取配对码并连接桥接。另一台电脑：在游戏电脑运行 `StarBoxBridge.exe`，另一台电脑打开 `StarBox.exe`，在「游戏连接」填 `游戏电脑IP:8787` + 6 位配对码，遥测口令留空；游戏内保持「本地服务访问 = 仅本地」即可。 |

> 配对码请只在可信局域网内使用；不要把 8787 端口暴露到公网，也不要在直播或公开截图中展示配对码与局域网地址。

<details>
<summary>发布包文件清单与常见问题</summary>

| 文件 | 用途 |
| --- | --- |
| `StarBoxBridge.exe` | 电脑桥接主程序（内嵌运行时，首次启动自动解压） |
| `StarBox.exe` | Windows 桌面驾驶舱 |
| `StarBox.apk` | Android / HarmonyOS 4 安装包 |
| `IOS用户看这里.txt` | iPhone / iPad 使用说明 |
| `鸿蒙用户看这里.txt` | 鸿蒙设备使用说明 |
| `使用步骤.txt` | 快速上手步骤 |
| `星盒说明书.pdf` | 图文说明书 |

- **打不开网页 / 连不上？** 确认同一 Wi-Fi、Windows 防火墙放行 `StarBoxBridge.exe` 的 8787 端口，并保持桥接运行；另一台电脑连接时游戏本体无需开启外部 / 局域网访问。
- **提示未找到 Node.js？** 安装 Node.js 18+ 后重新启动桥接。
- **语音没声音？** 确认桥接顶部显示「已就绪 · 引擎在线」，在星盒中开启语音播报并检查语音环内音量与语速。

</details>

## 安卓离线语音指令与语音唤醒（17.0.6-beta 新增）

- **设置 → 语音指令**　纯手机本地离线中文识别（sherpa-onnx，内置 14M 流式 zipformer 与 small-CTC 两个模型可选），按住说话、松手才停（静音不自动停）；80 条指令 / 213 个别名可滚动查看；支持拼音优先（同音错字也能锁定指令）、危险指令二次确认（6 秒超时）与调试模式（不连桥接、不开游戏即可用文字模拟测试）。
- **语音唤醒（默认关）**　在「语音指令」页打开后生效：预设「星盒 / 星盒星盒 / 小星盒 / 星际星盒」+ 自定义 2–4 个汉字，三档灵敏度；只在主驾驶舱页（飞船 / 玩家模式）前台监听，进设置、切后台、按住说话、环形菜单或官方中心圈语音气泡期间自动暂停。支持一句连说「星盒 + 指令」，只喊唤醒词则进入「我在听…」窗口（约 5 秒，最长 8 秒，静音约 1.3 秒收尾）。
- **与官方中心圈语音气泡共存**　官方「长按中心圈 → 电脑桥接识别」的入口保留不变；主驾驶舱页只显示一个不遮挡的小状态胶囊（待唤醒 / 识别中 / 我在听… / 最近结果）。

## 已知问题

1.驾驶地面载具时可能会在使用上遇到一些小bug，星盒一直在全力制作地面载具适配，但由于官方地面载具遥测数据缺失，部分功能无法实现

2.IOS及鸿蒙端未经测试，是否适用未知，请根据压缩包内相应文件进行尝试

## 贡献者

- **Chinese-Ma**　[github.com/Chinese-Ma](https://github.com/Chinese-Ma) — 17.0.6-beta 安卓离线中文语音指令、语音唤醒、设置内调试模式与强制横屏

## English Overview

StarBox 17.0.5 is the official release (build 51, Android versionCode 51, HarmonyOS 170005) of an open-source, free Star Citizen telemetry dashboard for Windows, Android, iOS and HarmonyOS. Its voice broadcast system is built on the open-source **VerseCopilot** project by **是小黑咯** on Bilibili (original project: https://github.com/fuchunqing/VerseCopilot), integrated into a voice ring menu for speech rate, volume, alert frequency, cooldown and fuel/shield/hydration/hunger/countermeasure thresholds, with strict rate limiting, duplicate suppression and lower-latency playback. 17.0.5 adds page/mode transitions, waiting-page preview, settings scroll hit fixes, custom key sounds with device/PC playback source, shield-recovery alert suppression, PWA icons and cache refresh, a native borderless bridge titlebar with selectable close policy, WebView2 first-frame anti-flicker startup, multi-instance tray ownership, LAN connection handling, and an Android 7.0/7.1 key-sound compatibility fix. The top Star Bar visualizes landing, quantum travel, missile warnings, incoming-hit reactions and afterburner status. Every ship has its own dedicated boarding animation. Android, Web/iOS and HarmonyOS share the same cockpit, persistence and voice settings. 17.0.3 fixes the boarding title/class suffix (`SeatDashboard` / `Pilot_SeatDashboard`), restores the one-key-start panel when a ship is unpowered or main power is cut with U, and makes ship one-key start bring main power up first, then engines after telemetry confirmation (with one idempotent retry, covering SCM and NAV modes) across Windows, Android, Web/iOS, HarmonyOS and the bridge. Known issues: minor ground-vehicle telemetry gaps remain because official telemetry is incomplete; iOS and HarmonyOS have not been tested on real devices and should be tried using the included instructions.

**Telemetry & Fair-Play Notice:** All in-game inputs from StarBox are sent exclusively through Star Citizen Alpha 5.0's official local Telemetry API (gRPC, `127.0.0.1:2942`, `ListTriggerableActions` / `TriggerGameAction`). StarBox does not read game memory, inject code, modify game files, simulate keyboard/mouse input, or tamper with network traffic. Manual use carries a very low practical ban risk, but there is no absolute zero-risk guarantee: CIG/RSI terms and EAC include broad anti-cheat and anti-automation rules, and the official Telemetry acceptable-use policy prohibits gameplay automation and loop/timer triggers. The optional auto-landing assist can automatically trigger landing gear deployment and engine shutdown after manual activation; disable it for the lowest-risk manual-only setup.
