# SC-MFD · 星际公民手机遥测仪表盘

> **非官方粉丝工具。** 本项目与 Roberts Space Industries（RSI）、Cloud Imperium Games（CIG）**没有任何关联，
> 未获其背书或支持。Star Citizen 与 StarDeck 是 Cloud Imperium Games 的商标。
> 本工具只通过 CIG 官方公开的 Telemetry 接口读取数据、触发玩家本人主动发起的游戏动作：
> 不读游戏内存、不修改游戏文件、不注入进程、不使用宏或自动化。完全免费、无广告、无付费。
>
> 许可证：**MIT**（见 [`LICENSE`](LICENSE)）。飞船轮廓图运行时从 FleetYards 图库下载并缓存，不在仓库内，版权归原作者。

把《星际公民》的实时遥测数据投到手机浏览器里，做成一块和参考照片同风格的便携 MFD 仪表盘（PC 端桥接 + 手机端网页，无需 Stream Deck）。

> **GitHub 仓库：** <https://github.com/Fuyoo-SC/StarBox>
> **下载成品（Android APK / 完整分发包）：** [Releases · v16.4.6](https://github.com/Fuyoo-SC/StarBox/releases/tag/v16.4.6)
> 源码运行只需 Node.js 18+：`cd app && npm install && node server.js`（详见下方）。

## 快速使用

**准备**：Windows 10/11 + Node.js 18 及以上（仅电脑端桥接需要，给出 Node.js 安装包：<https://nodejs.org/zh-cn>）；Android 7.0+ 手机（原生 App），或直接用手机浏览器。游戏《星际公民》需按第 2 步打开官方 Telemetry。

1. **启动电脑端桥接**：双击 `start-mfd.bat`（或 `一键桥接.bat`），保持黑窗口开着；也可以命令行 `cd app && npm install && node server.js` 运行（macOS / Linux 同样适用）。
   首次运行会自动安装依赖；窗口会打印 **6 位配对码**和本机局域网地址（配对码首次启动自动生成，保存在 `app/.pairing`，重启不变）。
2. 打开《星际公民》→ **选项 → 通讯 / FOIP / VR 与头部追踪**，把 `Game Telemetry`、`Game Telemetry Actions`、`Game Telemetry Debug Info` 三项全设为"是"。桥接会自动从游戏配置 `attributes.xml` 读取口令（默认安装位置都能自动找到）；如果游戏装在非默认目录或提示找不到口令，用 `SC_ATTRIBUTES=<attributes.xml 完整路径>` 或 `SC_PASSPHRASE=<口令>` 环境变量指定即可。
3. 手机连电脑的**同一 Wi-Fi**（或电脑热点），**横屏**打开桥接窗口 "LAN:" 行给出的地址（形如 `http://192.168.x.x:8787/`；连电脑热点一般是 `http://192.168.137.1:8787/`）。首次打开会提示输入配对码。连不上时，先确认 Windows 防火墙放行了 Node.js（首次启动弹出提示时勾选「专用网络」允许即可，或放行 TCP 8787）。
4. 做成手机 App 打开：页面已带 `manifest.webmanifest` + Service Worker + 应用图标（横屏、全屏）。在 Chrome 里点菜单 **⋮ → 添加到主屏幕 → 安装/创建快捷方式**，桌面会出现 "SC-MFD" 图标，点开即全屏仪表盘。注：手机 Chrome 只在 HTTPS/localhost 下才会弹出自动安装横幅和启用 Service Worker；经局域网 `http://192.168.x.x` 访问时用上述菜单手动添加即可，功能不受影响。
5. 在游戏里**坐上飞船驾驶座**后，仪表盘会自动点亮；在舰内步行时会显示步行面板（表情、手电、头盔等）。

> **原生 Android App（推荐）**：安装包在 [Releases · v16.4.6](https://github.com/Fuyoo-SC/StarBox/releases/tag/v16.4.6) 的 `StarBox.apk`；或下载 `StarBox.zip` 解压，内含 APK、桥接源码与全部文档（解压后直接双击 `start-mfd.bat` 即可，无需 `npm install`）。
> 直接 `git clone` 源码的话仓库里不含 APK：可以下载 Release 的 APK 放进项目根目录，然后手机浏览器打开 `http://<电脑IP>:8787/StarBox.apk` 下载安装（旧地址 `/app.apk` 同样可用）。
> 面向使用者的完整说明见 [`使用说明.md`](使用说明.md)，最简步骤见 [`0-先看这里-快速上手.txt`](0-先看这里-快速上手.txt)。

## 界面显示内容（对照参考照片）

| 区域                                   | 数据来源（Telemetry API）                                                                                       |
| ------------------------------------ | --------------------------------------------------------------------------------------------------------- |
| 左侧 环形护盾 + 总图 + 当前飞船轮廓 + 厂商/型号        | `vehicle.shields.level`（外圈环形）、`vehicle.health`（左上"总图"）、`vehicle.className` → 舰船俯视轮廓、`manufacturer`、`name` |
| 中间 系统状态 7 行（电力/武器/推进器/护盾/冷却/量子引擎/雷达） | `vehicle.annunciators.*`（缺失时回退到 `vehicle.power.*`）                                                        |
| 速度、弧形表盘、刻度条                          | `flight.instruments.speed`（SCM/OST 上限遥测未提供，显示 `—`）                                                        |
| 诱饵/噪声余额                              | `weapons.countermeasures[]`                                                                               |
| 武器 x/x 就绪                            | `weapons.weapons[]` 中 `readyToFire` / `containedInPreset`                                                 |
| 护盾 / 船体 百分比条                         | `vehicle.shields.level` / `vehicle.health`                                                                |
| 右侧竖条                                 | `flight.instruments.boost.reserves`（推力储备）                                                                 |
| 耦合 / 巡航 / 起落架 / 垂直起降 / SCM 模式        | `flight.settings.ifcsCoupled`、`ifcsCruiseMode`、`flight.state.gear`、`vtol`、`masterMode.mode`               |
| 受击 / 导弹 / 接近                         | `vehicle.annunciators.hit / misl / prox`（轻微/严重时亮起）                                                        |
| 海拔高度 / 雷达离地高度                        | `flight.instruments.altitude` / `radarAltitude`                                                           |
| 位置 / 司法管辖区                           | `actor.state.location.hierarchy` 末项 / `jurisdiction.displayName`                                          |
| 遥测频率 / 帧率 / 延迟 / UTC                 | 桥接实测帧率、`game.debug.fps`、`game.debug.network.pingMs`、本机 UTC 时钟                                             |
| 底部 故障通告                              | `actor.state.trackedContract`（无合约时显示"未提供故障通告 —"）                                                          |

**触摸操作**（在游戏内并已开启 Game Telemetry Actions 时可用，点击有提示）：耦合、巡航、起落架、SCM 模式、诱饵、噪声。桥接通过 `ListTriggerableActions` 动态匹配动作名，再调用 `TriggerGameAction`；未匹配到的格子不可点。首次连接后动作列表会自动刷新。

## 目录结构

```
StarBox/
├─ start-mfd.bat / 一键桥接.bat   双击启动桥接（Windows）
├─ preview.png            仪表盘界面预览（演示数据）
├─ proto/                 官方 Star Citizen SDK 5.0.4 的遥测 proto（api.proto / types.proto）
├─ app/                   Node.js 桥接 + 手机网页
│  ├─ server.js           gRPC→SSE，配对鉴权、触发动作代理、自动重连、自动读取口令
│  ├─ public/             手机端网页（index.html / style.css / app.js / sw.js）
│  ├─ ship-index.json     256 款舰船索引（FleetYards 图库）
│  ├─ probe.js / probe2.js / actions.js / frame.js / game-auth.js   调试脚本
│  └─ package.json        依赖：@grpc/grpc-js、@grpc/proto-loader
├─ android/               原生 Android 客户端（纯 Java + Canvas，无第三方库）
│  ├─ java/com/scmfd/app/ 客户端源码（MainActivity / CockpitView / Lang …）
│  ├─ lang/ res/          15 种语言词表（gen.js 生成 Lang.java）与资源
│  ├─ build.ps1           构建签名 APK（JDK 17 + Android SDK 34）
│  └─ preview/            桌面渲染预览 + 交互自检（Java2D shim，无需模拟器）
└─ 使用说明.md / README.md / HANDOFF.md / 0-先看这里-快速上手.txt
```

## 技术要点

- 数据源：CIG 官方 **Star Citizen SDK 5.0.4 Telemetry API**（gRPC，`127.0.0.1:2942`，metadata `authorization: Bearer <passphrase>`），三接口 `TelemetryStream`（20Hz）、`ListTriggerableActions`、`TriggerGameAction`。
- 口令自动从 `D:\StarCitizen\StarCitizen\LIVE\user\client\0\Profiles\default\attributes.xml` 的 `GameTelemetryPassphrase` 读取，改口令后无需改代码；也可用环境变量 `SC_PASSPHRASE` 覆盖。**口令不写进代码或文档**，读不到时桥接会在启动日志里警告。
- 桥接监听 `0.0.0.0:8787`（HTTP + SSE），Windows 防火墙需放行 `TCP 8787`（首次启动弹窗勾选「专用网络」即可；手机打不开页面时优先排查这里和是否同 Wi-Fi）。
- **配对码鉴权**：桥接首次启动生成 6 位数字配对码，存在 `app\.pairing`（已进 `.gitignore`），并打印在控制台。
  `/events`、`/api/actions`、`/api/trigger`、`/api/session`、`/api/ship-info`、`/api/ship-image` 全部要求
  `X-MFD-Token: <配对码>` 请求头（SSE 用 `?token=`）；未配对的设备只会拿到 `/api/status` 的最小发现信息
  （版本 / 状态 / 局域网地址），读不到遥测、也发不出任何动作。
- 演示模式：`node server.js --demo` 用 `demo-frame.json` 模拟数据，端口 8788，仅本机可访问，用于不开游戏时调界面。
- 出错自愈：游戏没开时每 2 秒重连；口令错误时标记 `auth_error`；游戏内重开遥测服务后自动恢复。
- **实时性**：遥测本身 20Hz，桥接 SSE 节流 45ms（≈20 次/秒推送），手机端收到即渲染；右下角"遥测频率"显示实测 Hz。
- **飞船轮廓同步**：桥接内置 256 款舰船索引 `app/ship-index.json`（来自 FleetYards 图库，按 `scIdentifier` / 名称 / 词集合匹配游戏里的 `vehicle.className`），首次遇到某艘船时下载其俯视图并缓存到 `app/cache/ships/`（之后离线可用）；接口 `/api/ship-image?cls=&name=`、`/api/ship-info`。匹配不到或下载失败时回退到页面内置的通用飞船剪影；徒步状态显示暗色剪影。
- **PWA**：`public/manifest.webmanifest`（fullscreen、landscape）、`public/sw.js`（应用外壳缓存，`/events` 与 `/api/*` 不缓存）、`public/icons/icon.svg|icon-192.png|icon-512.png`；页面在支持的环境下尝试屏幕常亮（Wake Lock）和横屏锁定。
- 调试：`%TEMP%\mfd-shot\shot.js`（puppeteer-core + Edge headless）可给仪表盘截图验证界面，`icons.js` 把 `icon.svg` 栅格化为 PNG。

## 手机 App（原生 Android APK，不是网页）

- 安装包：`StarBox.apk`（包名 `com.scmfd.app`，当前 **v16.4.6 / versionCode 26**，minSdk 24（Android 7.0）/ targetSdk 34，约 221 KB）。从 [Releases](https://github.com/Fuyoo-SC/StarBox/releases/tag/v16.4.6) 下载，或解压 `StarBox.zip`；也可在桥接运行时用手机浏览器打开 `http://<电脑IP>:8787/StarBox.apk` 下载（需先把 APK 放到项目根目录，需允许"安装未知应用"）。
- 源码：`android\java\com\scmfd\app\`（纯 Java + Canvas 自绘，无第三方库、无 WebView）：
  `MainActivity`（全屏沉浸、横屏、常亮、编排工具条）、`MfdView`（绘制 + 触摸/拖拽/缩放/布局存取）、`Widgets`（22 个模块的绘制与默认布局）、`Snapshot`（遥测帧解析）、`TelemetryClient`（SSE + 触发动作）、`ShipImages`（舰船轮廓下载/缓存/回退剪影）。
- 构建：需要 **JDK 17 + Android SDK（platform-34、build-tools 34）**，执行 `powershell -ExecutionPolicy Bypass -File android\build.ps1` 即可重新出包（aapt2 → javac → d8 → zipalign → apksigner）。脚本按 `SC_JDK` / `JAVA_HOME` 找 JDK，按 `ANDROID_HOME` / `ANDROID_SDK_ROOT` 找 SDK；签名密钥可用 `SC_KEYSTORE` 指定，找不到时会用 keytool 自动生成 `android/scmfd-release.keystore`（已在 `.gitignore`，仅本地自签用途）。产物在 `android/out/StarBox.apk` 并自动复制到项目根目录。
- 模块（均可在编排模式里移动 / 改大小 / 换色 / 隐藏 / 增删）：飞船视图（当前座驾真实俯视轮廓）、电力分配面板、连接状态、系统状态、飞行模式、量子航行、燃料、告警、合约通告、速度表、反制措施、武器、护盾条、船体条、推力储备、控制按钮（耦合/起落架/巡航/垂直起降/SCM）、高度、G 力、航向、垂直速度、位置管辖、性能统计、UTC 时钟。
- 默认不再显示护盾条与船体条（可在“模块”里重新勾选显示）；飞船视图移除了护盾环，只保留实时飞船轮廓。
- **电力分配面板**：仿驾驶座电力 MFD —— 左侧三角为 武器 / 引擎 / 护盾，实时显示在线/离线，**点击节点即可开关**（调用 `v_power_toggle_weapons / _thrusters / _shields`，已实测游戏内生效）；右侧为本舰其他系统实时状态（发电机、冷却器、生命维持、重力发生器、传感器、护盾发射器，来自 `vehicle.power` 的 9 组布尔值）。官方遥测不提供三路电力“分配比例/百分比”，除武器/引擎/护盾/主电源外也没有其它组件的开关动作，所以这些行只显示实时状态、不可点。
- 触摸操作：普通模式点控制格 / 电力三角节点触发动作；**长按屏幕进入编排模式**（拖动=移动、拖右下角=改大小、底部条=换色/±缩放/隐藏/模块/地址/重置/完成），布局保存在本机 SharedPreferences。右下角显示“遥测频率/帧率/延迟/UTC”。

## 已清理的 Stream Deck 残留

- 已删除：`D:\StarCitizen\StarBox\StreamDeck`、`D:\StarCitizen\StarBox\installers`、`%APPDATA%\Elgato`、`%LOCALAPPDATA%\Elgato`、`%TEMP%` 下 Stream Deck 安装包/缓存、`C:\Program Files\Elgato`（StreamDeck 空目录 + Volume Controller）、开始菜单 `Elgato` 文件夹、公共桌面快捷方式、注册表 `HKLM\SOFTWARE\Elgato`、卸载项 `{8D534CFD-0C2A-4F13-81C6-20240520D36D}`、`HKCU\Software\Elgato*`、`HKCU\...\Run` 的 `Stream Deck` 启动项。
- 进程/服务/计划任务中已无 Elgato / StreamDeck 相关项。
- 手机上的 Stream Deck Mobile App 可自行卸载（不影响本方案）。

## 验证状态

- [x] 官方遥测接口连通性：2026-12-19 15:55 实测 `TelemetryStream` 20Hz 实时帧（当时在舰内步行，`actor` 有数据、`vehicle` 为空）。
- [x] 桥接 HTTP/SSE、局域网地址 192.168.137.1 / 192.168.31.13 返回 200，防火墙规则生效。
- [x] 界面在演示数据下按参考照片布局渲染（1280×900 与 16:9 宽屏、手机横屏自适应缩放），演示数据 `ANVL_F8C_Lightning` 已成功匹配并显示 F8C 真实俯视轮廓，外圈护盾/左上总图语义已调整。
- [x] PWA 资源经局域网地址全部返回 200（manifest/sw/图标/舰船图）；headless 均无 JS 报错。
- [ ] 游戏内上船后的实时 `vehicle` 数据显示 + 手机浏览器实机访问（等下次开游戏联调，需要知道用户实际座驾的 className 以确认能匹配到轮廓）。
- [ ] 触摸触发操作（`ListTriggerableActions` 匹配的动作名取决于游戏中实际上船后的可触发列表）。
- [ ] 手机实机"添加到主屏幕"后的全屏效果（需用户在手机上手动添加）。

## v3.0.0（2026-12-19）原生 APK 改版

- 分页 MFD：底部左下 `<<<` / 右下 `>>>`（游戏内同款切角胶囊）翻页，中间显示页名：`主控面板` ↔ `能量管理`。
- `能量管理` 页照 RSI Galaxy 驾驶舱 MFD 实拍复刻：顶栏 IR/EM/CS；左栏 输出/最大/电池/离线；武器/推进/护盾 三列 9 段电源条 + 推力度/盾强度 竖刻度 + 底部图标块；右侧 电力/武器/推进/护盾 菜单 + 其他组件（发电机/冷却器/生命维持/重力发生器/传感器/护盾发射器）。
  - 可点：整列（武器/推进/护盾）与右侧四个菜单按钮 → v_power_toggle / _weapons / _thrusters / _shields，真实开关游戏供电；其他组件只读。
  - 官方遥测只有 9 个电源布尔，没有分配比例/输出 0001/0028/电池/IR/EM/CS → 这些位显示占位 "—"，电源条只能表达 在线=整列亮 / 离线=全灭。
- 板块（tile）编排：每个模块都是圆角卡片，拖动/缩放自动吸附 8 单位网格，长按进入编排、可换色/显隐/重置；底部编辑栏按钮加大到 ≥48dp。
- 厂商驾驶舱配色同步（Theme.java）：按遥测 manufacturer/className 自动切换主题：RSI(海军蓝+钢蓝+琥珀，与实拍一致) / ANVL / AEGS / DRAK / CRUS / ORIG / MISC / ESPR。
- 布局存储键 layout_v3（旧 layout_v2 自动忽略，首次启动为全新默认布局）。
- 注：本版仍未在手机真机实测（无 adb/模拟器），仅通过编译、aapt2 badging 与 apksigner verify。

## v4.0.0（2026-12-19）整屏重设计（去掉自定义，单屏固定排版）

- 删除编排/拖动/换色/分页，整套 UI 重写为 `CockpitView`：一块自适应整屏（设计高 900，宽随屏幕比例 1600–2400 单位），适配小屏机横屏。
- 布局三栏：左=飞船轮廓 + 系统状态（7 项 annunciator）；中=能量管理（IR/EM/CS 信号条、武器/推进/护盾三列分段条 + 推力度/盾强度刻度）；右=其他组件（只读）+ 快捷控制。
- 电源开关改为**方块按钮**（≈134×134 设计单位，居中放在每列底部）：武器/推进/护盾，各对应 v_power_toggle_weapons/thrusters/shields。
- 快捷控制 6 个方块按钮：耦合 / 起落架 / 垂直起降 / 飞行模式(SCM↔NAV) / 量子引擎(v_toggle_qdrive_engagement) / 扫描(v_invoke_ping)。
- 视觉按游戏内实拍（RSI Galaxy 驾驶舱 MFD）：深海军蓝底、切角面板、钢蓝/长春花蓝亮条、琥珀高亮、扫描线和呼吸灯；RSI 主题色按实拍校色，其余船厂主题保留自动切换。
- 关闭编辑栏；长按左上角 LIVE 状态胶囊可改桥接地址。仍未经真机实测（仅编译+签名+静态校验）。

## v5.0.0（2026-12-19）五页大按钮重做

- **删除**：飞船轮廓图（`ShipImages.java` 已删）、三条长竖条电源分段条、IR/EM/CS 信号条、所有自定义/编排功能。
- **五页固定排版**，每页底部左下 `<<<` / 右下 `>>>` 翻页（位置尺寸每页一致，250×92 设计单位）：
  1. 飞行 FLIGHT：左=飞行数据（速度大字 + 高度/雷达高度/垂直速度/航向/G/加力/推力/氢/量子燃料/大气密度/状态 12 格），右=起落架、垂直起降、机翼变形、耦合、SCM、NAV、量子引擎、起飞就绪。
  2. 能量 POWER：主电源/武器/推进/护盾四个大方块 + 全部开启/全部关闭；底部只读显示冷却器/生命维持/重力/传感器/护盾发射器。
  3. 系统 SYSTEMS：舱门全开/全关/全部上锁/全部解锁、船灯、夜视、星图、高级HUD、扫描、雷达脉冲。
  4. 空管 COMMS：呼叫空管·申请降落（琥珀主按钮）、申请停靠、呼叫目标、申请装卸区、确认 `{`、拒绝 `}`；底部显示位置/管辖区/停火区/合同/告警。
  5. 辅助 ASSIST：G-SAFE、ESP、稳定性、重力补偿、风补偿、近距辅助、限速、指令模式、云台锁定、炮塔 1/2/3、作业模式前后、G 峰值复位。
- 按钮状态**实时来自官方遥测**（起落架/垂直起降/机翼变形状态、IFCS 各辅助的 active、舱门开合与锁、灯光、夜视、高级 HUD、电源九项布尔量、量子状态）。
- 按钮可用性**按当前飞船自动判定**：App 启动与换船时向桥接拉取 `ListTriggerableActions`（191 个动作），当前船没有的动作按钮变暗并提示"该飞船未提供此功能"。
- 桥接 v1.1.0：新增 `GET /api/actions` 缓存快返。（同版本曾加入 `POST /api/key` 按键注入，**v15 已彻底移除**，见 v15 章节。）
- **按键注入实测结论**：`StarCitizen.exe` 以高完整性（管理员）运行，桥接为中等完整性，Windows UIPI 会丢弃注入按键 —— SendInput 返回成功但游戏无反应（已用夜视键、空格、起落架键验证）。要启用 `{` / `}` 需以管理员身份运行桥接：`& D:\StarCitizen\StarBox\app\start-bridge-admin.ps1`（会弹一次 UAC）。游戏动作 API 不受影响，已实测起落架可远程收放。
- 桌面预览工具：`android\preview\preview.ps1` 用 Java2D 垫片渲染**同一份** `CockpitView` 绘制代码，输出各页 PNG，用于在无真机时检查排版（字体为微软雅黑，与真机略有差异）。
- 验证状态：APK 编译 + v2/v3 签名 verify 通过；界面排版经桌面渲染核对；**仍未在手机真机运行**。

### 官方遥测的数据边界（无法还原的部分）

- 没有电力分配百分比、没有输出 0001/0028、没有电池、没有 IR/EM/CS 雷达信号值 → 能量页信号格标注"遥测未提供"。
- 冷却器 / 生命维持 / 重力发生器 / 传感器 / 护盾发射器 **没有对应动作**，只能只读显示。
- 确认 / 拒绝请求（`{` / `}`）无动作；按键注入已在 v15 移除，App 不再提供这两个功能。

## v6.0.0（2026-12-19）中心 RSI 标识 + 环绕布局 + 进入动画

- **全屏统一布局**（每页完全相同）：正中心是 RSI 英文标识（微光 + 持续向四周发射的波形脉冲，标识与动画**始终显示**）；标识**上方三个、下方三个常驻键**，永不随翻页变化 —— 上：起落架 / 起飞就绪 / 垂直起降，下：船灯 / 申请降落·起飞 / 接受；两侧是当前页功能键；标识左右两块信息面板 + 上下两条读数随页面切换。
- **按钮尺寸全 App 统一**：宽 ≈ 2.5 × 高（随屏宽自适应，2000 宽时 337×135 设计单位，小屏自动缩小），所有页面位置一致。
- **翻页键改为游戏内 MFD 底部样式**：深色切角板 + 浅钢蓝三连箭头 `<<<` / `>>>` + 四角刻度线、无文字，位于左下 / 右下角。
- **删除**：信号 IR/EM/CS 占位格、星图、扫描、呼叫目标。
- **七页**：飞行 / 能量 / 系统 / 空管 / 辅助 / 辅助二 / 遥测。信息面板内容：飞行数据、动力与燃料、电源组件、系统告警、舱门与灯光、量子引擎、位置、合同与告警、IFCS 状态、HUD 与设置、武器、模式、桥接状态、使用说明。
- **遥测接口页**：可在 App 内输入另一台电脑的桥接地址与该玩家的遥测口令（`GameTelemetryPassphrase`），点「测试连接」；桥接 v1.2.0 新增 `POST /api/session`，收到口令后重连游戏遥测流并重拉动作清单。标识动画在该页照常运行。
- **进入动画**：打开 App 先显示 RSI 标识 + 科幻分段进度条（带扫描线与百分比），播完后先出标识动画，再分三段淡入固定键、侧键、信息面板。
- 桥接 v1.2.0：状态新增 `passphraseSource` / `actionCount` / `endpoint`，口令可运行时覆盖。
- 验证状态：APK 编译 + v2/v3 签名 verify 通过（53,727 bytes）；桌面渲染核对 2000 / 1600 两种屏宽；`/api/session` 实测可用（测完已重启桥接恢复本机口令）；**仍未在手机真机运行**；测试时游戏已关闭，桥接当前 offline。
- 已知限制：「接受 / 拒绝」当时依赖按键注入；该能力已在 v15 删除。

## v7.0.0（2026-12-19）HUD 化美术升级 + 等待接入态 + 遥测接口移入右上角

- **美术参照游戏内实机截图重做**：极细线条、大量留白、蓝白字 + 琥珀强调；信息面板**去掉背景框**，改为 HUD 悬浮读数（细标题线 + 强调短划 + 行间细线）。
- **中心标识动画改为雷达式呼吸**：去掉线圈状波形，改为同心细环缓慢外扩并淡出（约 7.2 s 一轮，4 环错峰）+ 静态刻度环 + 缓慢扫描扇区（约 9.5 s 一圈）+ 约 4.5 s 的柔光呼吸。
- **删除第四页（空管以外的辅助）与全部辅助页**：现在共 4 页 —— 飞行 / 能量 / 系统 / 空管；IFCS 辅助开关（GSafe/ESP/稳定性/重力/风/近距/限速/指令/炮塔/作业模式）全部移除。
- **遥测接口从翻页移到右上角按钮**（取代原 UTC 时钟）：按钮带动态信号条与状态点；点开是一个浮层面板，含 桥接地址 / 遥测口令 / 测试连接 / 恢复本机口令 四个大按钮 + 桥接实时读数（状态、版本、帧率、动作数、口令来源、驾驶位、当前飞船、位置）。浮层打开时中心标识动画照常运行。
- **等待接入态**：没有接入游戏、或游戏内不在驾驶位时，整个 App 只显示中心标识 + 「等待接入…」+ 具体原因（未连接桥接 / 游戏未运行 / 口令被拒 / 已在游戏内但不在驾驶位），其余按钮与信息全部隐藏；左上状态胶囊与右上遥测接口按钮保持可用。
- **飞船显示**：标识上方固定显示当前驾驶的飞船名称 + 制造商 + 内部代号。
- 验证状态：APK 编译 + v2/v3 签名 verify 通过（57,823 bytes）；桌面渲染核对 2000 / 1600 两种屏宽（4 页 + 浮层 + 两种等待态）；桥接 live（19.3 Hz，191 动作）；**仍未在手机真机运行**。
- 游戏内远程点击仍被系统拦截（SetCursorPos failed），本次美术参考来自实机截图。

## v8.0.0（2026-12-20）星盒：血量/护盾中心 + 通知栏 + 速度表 + 步行模式 + 厂商主题

- **App 改名「星盒」**（`res/values/strings.xml`），图标重做（`android/make-icon.ps1` 用 System.Drawing 生成 mdpi~xxxhdpi 五档 PNG：深蓝底板 + 四段护盾弧 + 方盒与四角星）。
- **中心圆圈改为装甲血量值**：RSI 同款窄体粗字、数字占满内圆（字号按内圆宽度自适应）；外圈护盾弧在特效环之外，**按官方遥测 `VehicleShields.faces` 长度自动判定盾型** —— 1 面=泡泡盾（画四段同值）、2 面=前后盾（只画上下两段）、4 面=四面盾；护盾下降时该面橙色闪烁、低于 30% 红色闪烁、破碎红色快闪。
- **血量 < 30%**：全屏外圈红色呼吸光框 + 整屏红雾 + 靠近圆环的按钮被染红；**导弹来袭**（`misl` 告警灯亮）时上下两条橙色光条 + 橙色外环 + 「导弹来袭」。
- **厂商主题色**：驾驶飞船时按制造商自动换配色（`Theme.java` 内置 19 个厂商：RSI / AEGS / ANVL / DRAK / ORIG / CRUS / MISC / CNOU / ARGO / BANU / VNCL / GAMA / AOPOA / ESPR / KRIG / TMBL / GREY / MIRAI）。**注意：CIG 没有官方色表，这些是按各品牌标识与涂装常识自建的近似值**，要调只需改 `Theme.BRANDS` 一处。
- **去掉上下六个常驻键**，全部并入左右按键栏；上方原位置改为**通知栏**。
- **通知栏**：27 种通知类型（合约接取/完成、主电源、起落架、机翼、着陆、模式切换、护盾破碎、严重警告、导弹、进出停火区、进入量子、目的地设立、到达、上下座、飞船切换、角色事件等），默认只开"安静集"；变化检测在 `Notif.java`。点击通知栏铺满全屏列表（最新在上，每条右侧红底倒角方叉可单删，底部「一键删除所有通知」）；**长按通知栏进入通知设置页**（27 个方形开关，选择持久化到 SharedPreferences）。
- **底部中心改为速度表**：大号速度数字 + 34 段分段条 + 推力/加力储备；加力时整块变琥珀色并出现速度线与扫光。主电源关闭时该位置改为**「一键启动」**（触发 `v_flightready`，不可用时回退 `v_power_set_on`），按下后中心圈转一圈（约 1.3 s）才显示血量与护盾；主电源关闭期间不显示血量与护盾。
- **底部行**：左下/右下为**游戏内 MFD 样式的不规则斜切翻页板**（深色板 + 钢蓝三连箭头，与普通按钮配色区分）；左=申请降落/起飞（点按即发 `v_atc_request` 并向上展开「申请装卸区」，再点收回）；船灯、夜视改为**方形键**；右=模式切换（点按在战斗/巡航间切换）。
- **四页、每页左右各四个大按钮**（宽 ≈ 2.5 × 高）：
  1. 飞行：起落架 / 垂直起降 / 机翼变形 / 耦合 ‖ 量子引擎 / 高级HUD / 限速 / G峰值复位
  2. 能量：主电源 / 武器 / 推进 / 护盾 ‖ 全部开启 / 全部关闭 / 起飞就绪 / 紧急离机
  3. 系统：舱门全开 / 全关 / 全部上锁 / 全部解锁 ‖ 申请停靠 / 手电 / 头盔 / 擦面罩
  4. 战斗：预瞄提前滞后 / 预判线 / 准心放大 / 交错开火 ‖ 准星组合 / 准心淡出 / 远程炮塔（向左展开 1/2/3）/ 弹射（**长按 1.5 s，带进度条**，通过桥接 `holdMs` 透传）
- **删除**：接受 / 拒绝、雷达脉冲、云台锁定、星图、扫描、呼叫目标。
- **步行（操控人物）模式**：不在驾驶位时整屏切换为同风格的 2×5 表情网格（34 个 `emote_*`，第一页收藏在前、其余自动补位）；**长按表情拖到底部血量位即收藏**（带 ★ 标记，持久化）；下方中心=生命值，左=水份、右=饥饿（遥测未提供时显示「无数据」），此时主题为天蓝色、背景仍为深色。
- 桥接：`POST /api/trigger` 已支持 `holdMs`（v1.2.0 起），本版无桥接改动。
- 验证状态：APK 编译 + v2/v3 签名 verify 通过（112.8 KB，versionCode 8 / 8.0.0，label 星盒）；桌面渲染核对 2000 宽下 24 张状态图（4 页、两个弹窗、泡泡/前后/四面盾、血量告急、加力、断电、通知栏/列表/设置、遥测浮层、步行模式、两种等待态）；**仍未在手机真机运行**。
- 已知限制：厂商配色为近似值；护盾类型依赖遥测 `faces` 长度，若某船未上报 faces 则不画护盾弧。

---

## v9（2026-12-20）· 界面重排 + 通知堆叠 + 游戏连接面板

用户实测 v8 后提出的 18 条修改，全部在本版实现。

### 1. 按钮重排

- **飞行页**：左 = 起落架 / 垂直起降 / 机翼变形 / 耦合；右 = 量子引擎 / 高级HUD / **船灯** / **夜视**（船灯、夜视从速度表两侧移到这里）。
- **能量页**：不变（主电源 / 武器 / 推进 / 护盾；全部开启 / 全部关闭 / 起飞就绪 / 紧急离机）。
- **系统页**：左 = 舱门全开 / 舱门全关 / 全部上锁 / 全部解锁；右 = **申请装卸区** / 切换舱门 / 端口全锁 / 端口全解。
- **战斗页**：不变（预瞄提前滞后 / 预判线 / 准心放大 / 交错开火；准星组合 / 准心淡出 / 远程炮塔 / 长按弹射）。
- **删除**：限速、G 峰值复位、申请停靠（与申请降落/起飞重复）。
- **底部行**：`<<<` 申请降落/起飞（只做这一件事，不再弹出装卸区）· 速度表 / 一键启动 · 模式切换 `>>>`。
- **步行模式左侧竖排三键**：手电 / 头盔 / 擦面罩（从系统页移过来）。
- **模式切换「始终不可用」已修复**：该键是 UI 伪 id（`mode:toggle`），过去被动作可用性判定过滤；现在标记为 `alwaysAvail`，点击发送 `v_master_mode_set_scm` / `v_master_mode_set_nav`。

### 2. 翻页键

恢复 v7 尺寸：**338 × 135**（v8 曾缩到 168 × 112），形状仍是游戏内 MFD 的斜切不规则板。

### 3. 通知栏改为「滑入堆叠」

- 新通知从上方滑入并**覆盖**下方通知（最多露出 13 px 的叠边），不再是全屏列表。
- 点击堆叠 → 展开（最多 6 条 + 「清空全部通知」按钮），再次点击 → 缩回。
- 每条右侧红底倒角方叉可单条删除；**长按**通知栏进入通知设置页（27 类开关）。
- 「已执行 / 未执行」等动作反馈不再用浮层，改为**进通知栏**（类型「操作反馈」）。

### 4. 游戏连接面板（原「遥测接口」）

- 右上角按钮改名为 **游戏连接**；点开后只有两个槽位：**桥接地址**、**遥测口令**，加一个「连接并保存口令」大按钮；**下方的信息显示已删除**。
- **槽内输入**：面板自己画输入框，隐藏的 1 px 透明 `EditText` 只负责承接软键盘，**不再调用安卓旧 AlertDialog**。
- 口令**默认保存**（SharedPreferences `passphrase`），可随时输入新口令覆盖；留空 = 改回本机配置。
- 另一个玩家拿到 App 后：填对方电脑的桥接地址 + 对方游戏的 `GameTelemetryPassphrase`，点「连接并保存口令」即可。App 启动时会把已保存的口令重新下发（桥接重启后仍有效）。

### 5. 等待 / 断开

- 「等待接入」改为 **等待中...**，中心大字放大，标识整体放大；标识下方一条基线 + **频谱波动**（76 根柱 + 波形描边 + 扫描线）。
- 离开驾驶位 / 飞船连接断开时先醒目大字 **已断开连接**（1.9 s），再切到等待中或步行面板。

### 6. 主题

- **整体主题色变换**：背景不再发黑（各厂商背景/面板/线条都做了亮度下限抬升），UI 为均色/浅色；**主题切换带 700 ms 交叉渐变**（整套色板逐项插值）。
- 背景新增**对称线条图案**（参考游戏内 MFD：左右倒角括号框 + 四条斜线 + 中线刻度），线条颜色跟随主题色，无文字。

### 7. 其它

- 所有面板切换（翻页、模式切换、面板开合）**快速淡入**（170 ms）。
- 护盾条**加粗**（11 → 16 px）并**缩小间隙**（四面盾 8°、前后盾 12°）。
- 左右信息面板字号放大（标题 24、条目最大 26、hero 最大 80）。
- 左上角不再显示帧率，改为显示**当前模式：飞船 / 玩家 / 等待中**。

### 验证

- APK 编译 + v2/v3 签名 verify 通过（versionCode 9 / 9.0.0，label 星盒，112.8 KB）。
- 桌面预览渲染核对：4 页、翻页键尺寸、通知堆叠（收起/展开）、游戏连接面板、断开连接、等待中 + 频谱、步行模式（含左侧三键）、主题渐变、四面盾、血量告急、加力、断电、通知设置。
- **未在手机真机验证**；槽内输入依赖真机软键盘。

---

## v10.0.0（versionCode 10）

### 1. 断开 / 等待逻辑重做

- **「已断开连接」大字只在真断链时出现**（遥测断流 / 桥接离线）。下座不再弹。
- **下驾驶位**：从下座动画**开始**就显示「等待中…」（副标题「正在离开驾驶位…」），动画播完才显示玩家面板。
  动画起点取 `LEAVE_SEAT` 事件 / seated→on-foot 跳变 / vehicle 帧消失；等待时长 `EXIT_SEAT_MS = 2000 ms`（经验值）。

### 2. 页面切换改为交叉淡化（不再经过黑场）

- 旧 UI 淡出的同时新 UI 淡入，**背景完全不动**（190 ms）。
- 模式切换（飞船 ↔ 步行 ↔ 等待）走整场景交叉淡化。
- 顺手修掉**切换时 UI 轻微错位**：根因是通知栏被画了两次，现在只画一次且不参与淡化。

### 3. 通知改回单条通知栏

- 去掉堆叠 / 展开 / 清空全部；通知卡片**占满整个通知栏**，保留从上方滑入。
- **点击 = 删除当前这条**，长按 = 通知设置页。

### 4. 机翼变形不再显示「无变形」

- 遥测上报 `transformation` 时用遥测；不上报时按**动作可用性 + 本地乐观状态**（按一次翻转，1.6 s 内显示「展开中 / 收起中」）；
  动作不可用时按钮整体变灰。换船时重置。

### 5. 步行模式布局统一

- 左侧三个按钮（手电 / 头盔 / 擦面罩）**与飞船按钮同尺寸、同形状、同位置**（2.5:1，落在飞船左列前三行）。
- 翻页箭头与飞船模式一致（底部左右斜切键）；**页码点移到表情网格下方，点上方显示「第 N / M 页」**。
- 翻到尽头页再翻**不再重播动画**。

### 6. 其它

- 「水份」→ **「水分」**。
- 左上角胶囊**第二行显示服务器延迟**（`延迟 N ms · 厂商/步行`），需要游戏开着 `server.game.telemetry.debug.displayinfo`。
  服务器总人数 / 片区人数遥测里没有，未显示。

### 未实现

- 系统页右列三个键（用户明确「别动」）。
- `RL: entities`：游戏内调试叠层的复制层实体数，遥测与 Game.log 都不提供，无法获取。

### 验证

- APK 编译 + v2/v3 签名 verify 通过（versionCode 10 / 10.0.0，label 星盒，112.8 KB）。
- 桌面预览核对：交叉淡化中途帧、下座等待中、真断链大字、步行模式（新布局 + 页码）、机翼变形两种回退、系统页未改动。
- **未在手机真机验证**；下座动画 2000 ms 需真机确认。

---

## v11.0.0（versionCode 11）

### 1. 修复「手机始终连不上游戏」

- **根因**：① 电脑上的桥接没在运行（8787 端口无监听）；② App 里保存的桥接地址是电脑热点的
  `192.168.137.1:8787`，而手机与电脑连同一个 Wi-Fi 时应该连 `192.168.31.13:8787`。
- **新增 `BridgeFinder`**：启动时先探测当前地址；不通就并行扫描手机所在 /24 网段的 8787 端口
  （外加热点地址 `192.168.137.1`），找到会自动切换并保存；SSE 每次断线都会重新扫描（6 秒节流）。
  换网络、换 IP 都不用再手填地址。启动时一个都没找到会提示「请确认电脑已运行 start-mfd.bat」。
- 电脑端仍需先运行 `start-mfd.bat`（我这边已启动，桥接 `status=live`，19 Hz，191 个动作）。

### 2. 通知恢复堆叠

- 折叠态：最新一条占满通知栏，**完全覆盖**旧通知（不再露边）。
- **点击通知栏 → 展开全部通知**（最新在上，最多 7 条，更早的显示「另有 N 条」）；**再次点击 → 缩回**。
- 展开时每条右侧红叉 = 删除这一条；**长按红叉 = 一键清空全部**。长按通知栏仍是通知设置页。

### 3. 等待中 / 已断开连接页面

- 去掉雷达圆环；标题字号与「已断开连接」一致（92）。
- **等待中**保留频谱动画（在标题下方）。
- **未连接游戏时直接显示「已断开连接」并常驻**（原来是 1.9 秒遮罩）；下座仍显示「等待中」。

### 4. 步行模式左侧三键垂直居中（原来紧贴上方）。

### 验证

- APK 编译 + v2/v3 签名 verify 通过（versionCode 11 / 11.0.0，116.8 KB）。
- 桌面预览核对：通知折叠 / 展开、等待中（带频谱）、已断开连接、步行模式居中。
- 未在手机真机验证；自动发现需要手机与电脑在同一网段且防火墙放行 8787。

---

## v12.0.0（versionCode 12）

### 1. 座位切换改为实时遥测驱动（等待不再过长）

- 下座：先提示 **「当前不在驾驶位」** → **「正在离开驾驶位…」** → 检测到角色已在步行（`ON_FOOT` / `EVA`）**立即**切到玩家模式。
  最短停留 `EXIT_MIN_MS = 450 ms`，兜底上限 `EXIT_MAX_MS = 1200 ms`（原来固定 2000 ms）。
- 上座：检测到 `ENTER_SEAT` 事件或 seated 跳变后显示 **「正在进入驾驶位…」**（最长 `ENTER_MAX_MS = 4000 ms`），
  不再误报「当前不在驾驶位」；飞船帧一到就进飞船模式。

### 2. 远程炮塔

- 实时读取当前飞船的可用动作列表：`v_enter_remote_turret_1/2/3` 有几个就显示几个按钮；
  **0 个 → 按钮显示不可用**并提示「这艘飞船没有可用的远程炮塔」；动作列表未知时保留 3 个。

### 3. 机翼展开 / 闭合与游戏同步

- 不再盲发 `v_transform_cycle`。按钮按当前状态显式下发 `v_transform_deploy` / `v_transform_retract`
  （动作列表里没有时才退回 cycle），并同步本地乐观状态；换船时重置。

### 4. 面板与信息修正

- 能量页删掉 **起飞就绪**；第一页原「量子引擎」位置改为 **工作模式**（采矿 / 打捞等作业模式循环）。
- 告警面板改用 `annEffective()`：遥测没上报告警灯时按电源状态推导，**冷却开着不再显示「关」**。

### 5. 按钮自定义（长按任意按钮）

- 长按飞船两侧或步行左侧任意按钮 → 中央区域（通知栏下、速度表上、左右按钮列之间）弹出自定义面板。
- 顶部按 **分类标签**（飞行 / 能量 / 舱门 / 模式·炮塔 / 武器 / 量子 / 采矿 / 打捞 / 扫描 / 玩家）显示可添加的按钮，
  **可上下滑动**；**按住按钮进入拖放**（按钮会轻轻晃动 + 触感反馈），拖到左右任一已采用按钮上即**替换 / 互换**。
- 步行模式同一位置、同样式；左侧改为 **4 个按钮**（与飞船模式同尺寸同形状），默认含 **手机界面 mobiglas**。
- 布局保存在本机（`slots_ship` / `slots_player`）。

### 6. 语言切换

- 左上角模式胶囊右侧新增 **小 L 按钮**，点开语言面板。
- 内置 16 种：**简体中文 / 繁體中文 / English / 日本語 / Français / Русский / Español / Deutsch / Português /
  Italiano / 한국어 / Türkçe / Polski / Nederlands / العربية / हिन्दी**。选择后立即生效并保存。
- 翻译在绘制层统一完成（`Lang.t()`），未收录的词条回退英文、再回退中文，不会出现空白。

### 7. 其它

- 进入动画里厂商字样（RSI 等）**放大**。
- 断开连接界面文案改为 **「连接断开」**（原「已断开连接」）。

### 验证

- APK 编译 + v2/v3 签名 verify 通过（versionCode 12 / 12.0.0，136.8 KB）。
- 桌面预览核对：语言面板 / 英文界面、自定义面板（飞船 + 步行）、下座等待中、炮塔弹窗、能量页。
- **未在手机真机验证**；座位切换时长与炮塔数量依赖真机遥测。

## v13.0.0（versionCode 13）

### 1. 第一页「采矿 / 打捞」一键作业模式（不再是模式循环）

- 原「工作模式（循环）」改为 **工业作业模式直达键**（伪 id `__workmode`，默认在第一页右列第一格）：
  - 飞船同时有采矿与打捞 → 标签显示 **「采矿 / 打捞」**，点一下在两者之间切换（当前采矿 → 发 `v_set_salvage_mode`，否则发 `v_set_mining_mode`）；
  - 只有采矿 / 只有打捞 → 标签只显示那一个，点一下直接进入；已在目标模式时提示「已在采矿模式 / 已在打捞模式」；
  - 两者都没有 → 回退为 `v_operator_mode_cycle_forward`。
- 按钮状态行**只在处于采矿 / 打捞时**显示当前模式并高亮；其它模式（飞行 / 炮术 / 扫描 …）不显示副标题。
- 旧的「工作模式循环」仍保留在自定义面板的「模式/炮塔」分类里。
- 已保存的 v12 布局会自动迁移：默认位置上的 `v_operator_mode_cycle_forward` 换成新键。

### 2. 机翼展开 / 收起修复

- v12 无条件发显式 `v_transform_deploy` / `v_transform_retract`，部分飞船不响应 → 表现为「按钮没用了」。
- 现在：**只有遥测给出明确机翼状态**（DEPLOYED / DEPLOYING / RETRACTED / RETRACTING）时才按状态发显式动作；
  遥测不报状态（UNSPECIFIED / 无字段）时一律发游戏原生的 `v_transform_cycle`。
- 自检回退：发出显式动作 2.4 s 后遥测状态若没朝目标变化，标记该船显式动作无效，之后改发 `v_transform_cycle`。

### 3. 能量页右下角默认「自毁 · 长按」

- 原本空缺的右下角槽位默认放 **自毁**；为防误触设为 **长按触发**（`v_self_destruct`，hold）。
- 已保存的旧布局里该槽位为空时自动补上。

### 4. 自定义面板「能量」分类新增维生 / 冷却开关

- 新增 `v_power_toggle_lifesupport` / `v_power_set_lifesupport_on|off`、`v_power_toggle_coolers` / `v_power_set_coolers_on|off`。
- 按钮状态读遥测 `vehicle.power.lifeSupport` / `coolers`（在线 / 离线）。
- **注意**：当前游戏版本的可触发动作清单（191 项）**没有暴露**这两个电源组的开关动作，
  所以在不支持的飞船上它们显示为不可用；游戏一旦暴露即自动可用。

### 5. 全量翻译（16 种语言，界面内所有文字）

- 之前只有约 130 条核心词条，其余大量文字切换语言后仍是中文。现在 **450 条词条 × 16 种语言**，
  覆盖：全部按钮与状态、通知类型与通知文案、自定义面板（标题 / 说明 / 分类 / 按钮主副标签）、
  信息面板、连接面板、语言面板、提示与错误文案。
- 动态句子改为模板（`Lang.f("第 {0} / {1} 页", …)` 等），各语言语序正确。
- 按钮与面板的 **英文副标题** 也随语言翻译（`Lang.tEn()`），不再固定英文。
- 繁體中文由 Windows 语言映射自动生成；词表在 `android/lang/strings-*.tsv`，改完跑 `node android/lang/gen.js`
  重新生成 `Lang.java`（生成器会校验源码里每个中文字符串是否都已收录）。

### 验证

- APK 编译 + v2/v3 签名 verify 通过（versionCode 13 / 13.0.0，208.8 KB）。
- 桌面预览核对：中文 / 英文 / 日文 / 德文界面，自定义面板（含副标题翻译）、能量页自毁键、采矿/打捞键。
- **未在手机真机验证**；机翼回退逻辑与维生/冷却动作可用性需真机确认。

## v14.0.0（versionCode 14）

### 1. 启动动画：制造商英文名，完整显示 + 放大 + 品牌色

- 原来只画厂商代号（`ARGO` / `RSI`），宽度不够时用 `fit()` 截断成 `AR…`，下面还有一行中文小字。
- 现在：**只显示制造商英文全名**（`ARGO ASTRONAUTICS`、`ROBERTS SPACE INDUSTRIES`…），中文小字已删除。
- 排版：按单词自动折行（最多 3 行）并**自动缩小字号直到整名放得下**，绝不截断；
  徽章本身在启动动画里放大 1.22 倍，厂名最大可占徽章高度的 30%，上下各加一条细线，整体像一块标牌。
- 厂名用**该厂商自己的主题强调色**（RSI 钢蓝 / ARGO 橙 / DRAKE 锈橙 / CNOU 黄 / AEGS 红…）并带同色辉光，
  背景与进度条同样跟随厂商配色。
- 步行状态下没有厂商，沿用默认 RSI 的英文名。

### 2. 远程炮塔：单键循环

- 取消原来的弹窗选择，**一个按钮循环**：按一下进第 1 个远程炮塔 → 再按进第 2 个 → 再按进第 3 个
  → 没有下一个时**退出炮塔**，然后重新从第 1 个开始。
- 按钮副标题实时显示下一步：「进入炮塔 1」/「进入炮塔 2」/「退出炮塔」。
- 退出动作按优先级自动挑选游戏当前暴露的动作：`v_exit_remote_turret` → `v_leave_remote_turret`
  → `v_exit_turret` → `v_exit_seat` → `v_leave_seat` → `v_emergency_exit`；都没有时提示「当前没有可用的退出动作」。
- 每次切换后会自动向桥接重新拉一次可触发动作清单（炮塔座位暴露的动作与驾驶座不同）。
- 循环在换船、离座（LEAVE_SEAT 事件）或角色步行时重置。

### 验证

- APK 编译 + v2/v3 签名 verify 通过（versionCode 14 / 14.0.0，212.8 KB）。
- 桌面预览核对：RSI / ARGO / CNOU / DRAKE / KRIG 五个厂商的启动帧（名字完整、颜色各不相同）。
- **未在手机真机验证**；炮塔循环的退出动作取决于游戏在炮塔座位暴露的动作清单，需真机确认。

## v15.0.0（versionCode 15）

### 1. 退出炮塔 = 只退出遥控炮塔，绝不离座

- 之前「退出炮塔」在没有专用动作时会回退到 `v_emergency_exit`（紧急离机）/ `v_exit_seat` —— 那是**把人从座位上弹出去**，不是退出遥控炮塔。
- 现在退出候选里**彻底移除**所有离座动作（`v_emergency_exit` / `v_eject` / `v_exit_seat` / `v_leave_seat`）。
  只接受明确的「离开遥控炮塔」动作：`v_exit_remote_turret` / `v_leave_remote_turret` / `v_exit_turret` / `v_leave_turret` 等，
  并会动态扫描当前动作清单里任何名字含 `turret` 且含 exit / leave / return / back / stop 的动作。
- 游戏一个都没暴露时：**什么都不发**，只提示「游戏未提供退出炮塔的动作」并重拉一次动作清单 —— 宁可停在炮塔里，也不把玩家弹下座位。
- 循环仍按「进第 1 个 → 第 2 个 → 第 3 个 → 没有下一个就退出炮塔 → 重新从第 1 个开始」。
- 炮塔数量按**连续编号**（1..n）统计，并且**记住驾驶座时看到的数量**：进入炮塔后游戏暴露的动作清单会变，
  不能因为炮塔座位里没有 enter 动作就把按钮判成「不可用」。

### 2. 去掉进入 App 时「蓝色 → 厂商主题色」的渐变

- 根因：构造函数先套用默认 RSI 蓝，第一帧遥测到达时 `applyTheme()` 用 700 ms 交叉渐变切到飞船厂商色。
- 现在：**本次会话的第一个主题、以及进入动画（Splash + Reveal）期间的任何主题切换都直接生效，不做渐变** ——
  App 一打开就是飞船自己的配色。动画结束之后换船仍然保留交叉渐变。
- 新增 `themeSeeded` 标记，`restartIntro()` 期间同样走「直接生效」。

### 3. 移除模拟按键注入，全程只走官方遥测

- 桥接（v1.3.0）：删除 `POST /api/key` 路由、`sendKey()`、`detectElevated()`、`keysender.exe` 引用、
  状态里的 `elevated` / `keySender` 字段以及 `child_process` 依赖。
- 删除文件：`app\keysender\`、`app\keysender.exe`、`app\start-bridge-admin.ps1`。
- App 端：删除 `TelemetryClient.sendKey()`。
- 现在整套程序只有两条通路：**读** = CIG 官方 Telemetry gRPC（`127.0.0.1:2942`）；**写** = 官方 `TriggerGameAction`。
  没有内存读写、没有文件修改、没有输入模拟、没有宏。
- 代价：需要直接发按键的功能（确认 / 拒绝请求 `{` `}`）不再提供。

### 验证

- APK 编译 + v2/v3 签名 verify 通过（versionCode 15 / 15.0.0，212.8 KB）。
- 桥接已重启为 v1.3.0：`POST /api/key` 返回 404，`POST /api/trigger` 返回 200，`/api/status` 不再含 `elevated` / `keySender`。
- 桌面预览核对：ARGO 启动帧直接是厂商橙（无蓝色渐变）、第四页炮塔键显示「进入炮塔 1」。
- **未在手机真机验证**；炮塔退出最终命中哪个动作取决于游戏在炮塔座位暴露的动作清单。

## v16.0.0（versionCode 16）合规加固：去口令、非官方声明、配对码鉴权

CIG 于 2026-12-18 随 Telemetry / StarDeck 一并发布了 **Star Citizen Developer Terms and Licence**，
明确授权第三方通过官方指定接口做**免费、非商业**的 Star Citizen 集成，同时对连接游戏的工具提出硬性要求：
玩家必须亲自触发每个动作、遥测只在本机与本地外设处理、**密钥不得进公开代码**、分发须标明非官方。
本版按条款把三处问题补齐。

### 1. 遥测口令不再硬编码

- 之前把游戏遥测口令写死在 `server.js` / `actions.js` / `probe.js` / `probe2.js`，还写进了 README 与 HANDOFF（**该口令已从所有文件里删除，若曾公开过请在游戏里重置**）。
- 现在：`server.js` 的 `getPassphrase()` 只认「运行时覆盖 → `SC_PASSPHRASE` → 游戏配置」，
  读不到就返回空并**在启动日志里警告**（gRPC 会以 `UNAUTHENTICATED` 失败，属于预期行为）。
- 新增 `app/game-auth.js`，`actions.js` / `probe.js` / `probe2.js` 统一从它取口令，取不到直接退出并提示。
- README / HANDOFF 里的口令字面量已删除。新增 `.gitignore`（忽略 `node_modules`、`app/.pairing`、`app/cache`、
  `app/actions-cache.json`、日志与构建产物）。

### 2. 非官方声明

- README 顶部加声明段落。
- Android「游戏连接」面板底部、Web 仪表盘页面底部各加一行
  **「非官方工具 · 与 RSI / CIG 无关」**（词条进 `android/lang/strings-9.tsv`，16 种语言）。

### 3. 桥接配对码鉴权（v1.4.0）

- 首次启动用 `crypto.randomInt` 生成 6 位配对码，写入 `app/.pairing`（权限 0600，已 gitignore），并在控制台打印。
- `X-MFD-Token` 请求头或 `?token=` 查询参数校验（`crypto.timingSafeEqual`）。
  `/events`、`/api/actions`、`/api/trigger`、`/api/session`、`/api/ship-info`、`/api/ship-image` 未配对一律 `401`。
- `/api/status` 保持免鉴权（手机要靠它发现桥接），但未配对时只返回
  `{version, demo, status, urls, authRequired}`，不再暴露遥测状态细节。
- 网页端：配对码存 `localStorage`，首次 401 时弹输入框；所有 `fetch` 带请求头，`EventSource` 用 `?token=`。
- Android：`TelemetryClient` 所有请求带 `X-MFD-Token`；「游戏连接」面板新增第三个槽位 **配对码**（存在 SharedPreferences `token`）。
- `BridgeFinder` 无需改动（用公开的 `/api/status` 发现桥接）。

### 4. 自动识别桥接地址 + 挑战应答（v16.2 / 桥接 v1.5.0）

- 桥接新增 `app/.device-token`（128 位随机令牌，0600，已 gitignore）；`POST /api/pair` 用 6 位配对码换取
  （每 IP 每 60 s 最多 8 次失败，超出 429）；`GET /api/hello?nonce=` 返回 `HMAC-SHA256(设备令牌, nonce)` 证明身份。
- 手机扫描到新地址的桥接后，先发随机 nonce 验证 HMAC：真的桥接才切换（自动写 host/token、刷新动作），
  伪造的服务器过不了验证，拿不到令牌和口令；旧 6 位码会先 `pair` 换成设备令牌。
- `X-MFD-Token` 同时接受设备令牌与旧 6 位配对码（旧 APK / 网页端无需改动）。
- `server.js` 启动打印配对码横幅；端口被占用时（已有实例在跑）打印原因 + 配对码后正常退出。
- `start-mfd.bat` 重写：去掉写死的旧 IP，启动前后各显示一次配对码。

### 5. 采矿 / 打捞分键 + 厂商主题色校准（v16.3.0）

- 第一页原「采矿 / 打捞」一键拆成 **采矿（`__mining`）** 和 **打捞（`__salvage`）** 两个按键：
  - 点采矿发 `v_set_mining_mode`，点打捞发 `v_set_salvage_mode`；
  - 已处于该模式时再次点击 → **退回主模式**（`masterMode` 含 `SCM` 发 `v_set_guns_mode`（炮塔），
    含 `NAV` 发 `v_set_quantum_mode`（量子），并按动作可用性回退）；
  - 当前飞船/座位动作列表里没有对应动作 → 显示「不可用」且不发送指令；
  - 处于采矿/打捞时按键高亮并显示副标题（`Notif.opCn`：采矿 / 回收）；
  - 旧布局自动迁移：`v_operator_mode_cycle_forward` / `__workmode` → `__mining`，原出厂布局右侧补 `__salvage`，
    夜视（`v_light_amplification_toggle`）移出默认第一页但仍在按钮库中。
- `Theme.java` 按厂商重调 17 个主题色板（`detect()` 新增「南船座」「剜度」别名）：
  十字军=天蓝、剜度=血红、南船座(ARGO)=工装橙、圣盾=青、武藏=金黄、铁砧=橄榄绿、德雷克=黑+锈橙、
  起源=黑+金、克鲁格=银白、灰猫=安全橙+钢灰、加塔克=紫、奥波亚=青柠绿、埃斯佩里亚=赤陶红、
  未来重工=赛车红、联合外域=琥珀金、巴努=紫+金、坦布里尔=橄榄褐；RSI 保持藏青+琥珀。
  中文名同步：`阿尔戈宇航`→`南船座宇航`、`范杜尔`→`剜度`（`strings-5.tsv`，15 语言）。
- `gen.js` 校验：459 keys，源码引用 434，`missing: 0`。

### 6. 点击音效 + 一键桥接 + 快速上手（v16.4.0，最终分发版）

- 新增 `res/raw/sfx_click.wav`（85 ms，22.05 kHz 单声道，合成的下降扫频「玻璃提示音」+短促泛音+低频
  垫底+1.5 ms 噪声触感，峰值归一化 0.78）。
- 新增 `SoundFx.java`：`SoundPool`（4 路并发，`USAGE_GAME` 走媒体音量，左右各 0.55，`setOnLoadCompleteListener`
  加载完成后才播放）；`MainActivity.onCreate` 初始化、`onDestroy` 释放。
- `MainActivity.dispatchTouchEvent`：`ACTION_DOWN` 时 `fx.play()`，因此 **App 内任意位置每次按下**都会响
  （按键、翻页、表情、自定义面板、弹窗、输入面板等），不阻塞原有点击逻辑。
- **一键桥接**：`start-mfd.bat` 重写——自动定位 Node.js（Program Files / LOCALAPPDATA / PATH，缺失时
  提示下载并暂停）；启动前用 `/api/status` 探测 8787，若 StarBox 桥接已在跑则直接显示配对码 + 当前
  可连接地址并提示无需重复启动；首次才 `npm install`；失败有中文提示和 pause。新增根目录 `一键桥接.bat`
  作为入口（内部 `call start-mfd.bat`）。路径含括号等特殊字符也不破坏流程（用 goto 而非 if 块）。
- 根目录新增 `0-先看这里-快速上手.txt`（UTF-8 BOM、CRLF，一屏以内的电脑端/手机端/常见问题速查）。
- **分发压缩包 `StarBox.zip`**（根目录，约 2.7 MB / 1203 个文件）：`StarBox/` 顶层，含两个 bat、快速上手、
  使用说明、README、LICENSE、APK、`app/`（server.js + public + ship-index + 已装好的 `node_modules`，
  含 `@grpc/grpc-js`）和 `proto/`；**剔除** `.pairing`、`.device-token`、`.workbuddy`、`android/`、缓存/日志/
  调试脚本、`HANDOFF.md`。实测解压到全新目录、`PORT=8799` 启动：自动生成新配对码 `733580` 与
  新 `.device-token`，`status: live`，`/StarBox.apk` 下发 SHA-1 与主包一致。
- APK 16.4.0 / versionCode 20，224.8 KB（230,246 字节），v2/v3 签名通过；`/StarBox.apk` 下发 SHA-1 一致。未上真机。

### 验证

- 桥接 v1.4.0 实测：未带 token 请求 `/api/trigger` → `401`；`/api/status` 未带 token → 只有发现字段；
  带正确 token → `200`。
- v16.4.0：APK 内已确认含 `res/raw/sfx_click.wav` 与 `SoundFx`；`一键桥接.bat` 实测两条路径（桥接已在运行 →
  显示配对码+双地址；8787 端口空闲时启动 → 监听 8787、`status: live`、下发新 APK 200）。点击音效
  **未在手机真机试听**（需真机确认音量/延迟）。

### 7. 表情收藏交互（v16.4.1）

- **上限 10 个**（`FAV_MAX = 10`，一整页表情）：`setFavorites()` 从存档读取时也会截断到 10 并去重、只留已知表情；
  已满 10 个后再拖入不新增，走 `notify(..., false)` 通知栏警告「表情收藏已满 · 最多 10 个」，收藏页右上角
  `★ n / 10` 满额时变琥珀色。
- **拖到血量框 = 切换收藏**（`onTouchEvent` 的 `ACTION_UP`）：长按表情进入拖拽；松手时若落在血量框
  （`inHealthDrop()`，原矩形外扩 16 px 便于命中）——
  - 已在收藏里 → **移除**，并通知「已取消收藏表情：{0}」；
  - 未收藏且未满 → 加入并切到第 1 页，通知「已收藏表情：{0}」；
  - 未收藏且已满 → 只发通知，不改数据；
  - 落在框外 → 不改动。
  收藏/取消后立即 `rebuildEmotes() + rebuildHits() + onFavoritesChanged()`（写入 prefs），页码越界自动收敛。
- **按住期间血量数字隐藏，血量框变成投放引导**（`drawHealth` 在 `dragging && dragId != null` 时改调
  `drawHealthDropHint()`）：
  - 未悬停：主文字「拖到此处」，副文字「松手收藏」/「松手取消收藏」/「收藏已满」；
  - 悬停：边框加粗到 3.8 px + 外圈脉冲光晕 + 底色按色相加深，主文字变成「松手收藏」/「松手取消收藏」/「收藏已满」，
    副文字显示表情名（已满且不可取消时显示「先取消一个已收藏的表情」）；
  - 配色：可收藏 = 青色 `C.MINT`，可取消/已满 = 琥珀 `C.HOT`；拖拽中的表情键与浮标同步变色（收藏页里的
    ★ 表情拖起时呈琥珀色）；**悬停在血量框上时不再画浮动浮标**（`onDraw` 判断 `!inHealthDrop`），避免遮住引导文字。
- 新增 8 条词条（`strings-9.tsv`，15 语言）：长按提示、已取消收藏、收藏已满通知、拖到此处、松手收藏、
  松手取消收藏、收藏已满、先取消一个已收藏的表情；删掉 `strings-3.tsv` 旧提示行。`gen.js`：466 keys，
  源码引用 441，`missing: 0`。
- 预览/校验：`PreviewDrag.java`（桌面 shim 的 `MotionEvent` 支持构造坐标，`Handler.postDelayed` 立即执行，
  从而用真实 `onTouchEvent` 驱动长按 → 拖拽 → 松手）+ 4 张截图 `drag-add.png` / `drag-add-hover.png` /
  `drag-remove-hover.png` / `drag-full-hover.png`；12 项断言全部通过（加入 / 移除 / 框外忽略 / 上限截断 /
  第 11 个被拒+警告通知 / 满额时移除释放名额 / 长按进入拖拽与取消）。
- APK 16.4.1 / versionCode 21，230,246 字节（224.8 KB），v2/v3 签名通过，SHA-256
  `B951C636EAB7A82CEBA9C14251586E375A3A7E67EE675A3691ED05D6FAC4D014`；根目录 `StarBox.apk`、
  `android/out/StarBox.apk` 与桥接 `/StarBox.apk` 下发一致。未上手机真机。

### 8. 点击音效替换（v16.4.2，versionCode 22）

- 点击音效由合成的 `res/raw/sfx_click.wav`（85 ms）换为用户提供的 `res/raw/sfx_click.mp3`
  （MPEG1 Layer III，48 kHz 单声道，约 0.3 秒）；`SoundFx` 的 `SoundPool` 逻辑不变，资源名仍为 `R.raw.sfx_click`。
- 音量调低：`SoundFx.play()` 的左右声道增益 `0.55 → 0.40`（约 −2.8 dB），偏轻但清晰。
- APK `16.4.2 / versionCode 22`，230,246 字节（224.8 KB），v2/v3 签名通过，SHA-256
  `84b84afaee9a513271407885e25febd077f0fb92516a781f25afe58ab6897271`；`aapt2 dump badging` 已核实版本，
  APK 内 `res/raw/sfx_click.mp3` 与源文件哈希一致。点击音效仍未上手机真机试听。

### 9. 自毁长按修复 + 断电冷舰一键启动（v16.4.3，versionCode 23）

- **自毁/弹射长按“未执行”修复**：官方动作清单中 `v_self_destruct`、`v_eject` 为 `holdable: false`
  （不接受 `hold_ms`），此前长按满 1.5 s 下发 `holdMs` 被返回 `HOLD_NOT_ALLOWED`。
  现在这两种键的长按只是**客户端本地防误触确认**，到时按普通点击（不带 `holdMs`）下发；
  仅 `v_invoke_ping` / `v_scanning_trigger_scan`（真正 holdable 的动作）继续使用 API 长按。
  `server.js` 额外兜底：已知非 holdable 的动作自动丢弃 `holdMs`，若游戏仍返回 `HOLD_NOT_ALLOWED` 自动按普通点击重试一次。
- **主电源实时检测**：`Snapshot.powerOn()` 同时参考主电源告警 `annunciators.pwr` 与 `power.powerplants`：
  告警明确为 `OFF` 时一律视为断电（冷舰刚进船时 `powerplants` 可能残留为 true）；无 `power` 块时由告警兜底。
  能量页主电源键、状态面板的“电力”行同步这一判定。
- **冷舰显示并可按「一键启动」**：速度表位置在 `!powerOn()` 时始终绘制「一键启动」，
  点击热区不再要求 `hasPower`；按下后下发真正的主电源开启指令 `v_power_set_on`（不可用时回退
  `v_power_toggle`），不再依赖冷舰上可能被拒绝的 `v_flightready`。
- 预览自检：新增 `PreviewActions.java`，12 项断言全过（自毁/弹射长按按点击下发、冷舰/残留 true/无 power 块
  均显示且可点一键启动、通电后恢复速度表、`annEffective("pwr")` 一致）；截图 `cold-start.png`。
- APK `16.4.3 / versionCode 23`，230,246 字节（224.8 KB），v2/v3 签名通过，SHA-256
  `bbe3aece1497a4d2dff2e6e919f406694a8e3fe8ac9acf354120c26cc0853fa0`；`aapt2 dump badging` 已核实版本。
  详见 HANDOFF §7.2l。

### 10. 音效重做（v16.4.4，versionCode 24）

- 改用脚本合成音效（`android/tools/gen_sfx.py`，纯 Python 标准库，可重跑生成 `res/raw` 下两个 48 kHz 单声道 16-bit WAV）：
  - `sfx_click.wav`（0.115 s，11,084 字节）：**星际公民面板风格**的按压声——玻璃质感的短促「thock」+ 极短高频 tick + 轻低频垫底，替代用户提供的 MP3；播放增益 0.42。
  - `sfx_progress.wav`（1.500 s，144,044 字节）：**科幻充能扫频**——165→780 Hz 上扬主音 + 五度泛音 + 逐渐加快的脉冲调制 + 随进度变亮的气声噪声，结尾（1.37 s 起）一个锁定提示 blip；播放增益 0.50。
- 进度条音效触发：长按确认键（自毁 / 弹射 / 雷达脉冲 / 触发扫描）按下即播放 1.0 倍速；提前松手或取消立即停止；满 1.5 s 触发时自然播完与动作对齐。
  冷舰「一键启动」以 `1500/1300 = 1.1538` 倍速播放，结尾 blip 正好落在启动环转满时。
- 新增监听回调 `CockpitView.Listener.onProgressSound(boolean start, float rate)`，`MainActivity` 转给 `SoundFx.startProgress/stopProgress`（SoundPool 最大 6 路）。
- 自检：`PreviewActions` 扩到 16 项断言全过（长按开始 1.0x、满时不被截断、提前松手停止且不触发、一键启动 1.15x），`PreviewDrag` 12 项仍全过。
- APK `16.4.4 / versionCode 24`，381,868 字节（372.9 KB），v2/v3 签名通过，SHA-256
  `84d0dfb27ba95f95458cc32645a57452c7fddb4642b2369252720ddddbb48804`；APK 内 `res/raw/sfx_click.wav`、
  `res/raw/sfx_progress.wav` 与生成文件哈希一致。音效仍未上手机真机试听。

### 11. 全终端适配 + 删除全部音效（v16.4.5，versionCode 25）

- **删除全部音效**：移除了 `SoundFx.java`、`res/raw/sfx_click.wav`、`res/raw/sfx_progress.wav`、`android/tools/gen_sfx.py`
  以及 `CockpitView.Listener.onProgressSound`、`MainActivity` 的 SoundPool 初始化/释放/触摸播放与相关预览断言；APK 内不再含 `res/raw`。
- **适配所有移动终端**（手机 / 平板 / 折叠屏 / 超宽屏）：
  - 虚拟画布由固定 900 高改为自适应：默认高度 900 等比缩放；当按高度缩放后虚拟宽度不足 **1500**（16:10、4:3 平板，方屏折叠屏）时改为按宽度适配，
    虚拟宽度保持 1500、画布高度 `DH` 随屏幕变高（如 4:3 → 1500×1125，折叠屏 1.11:1 → 1500×1350），布局分区按 `DH` 计算。
  - 左右信息面板最小宽度由 176 提到 **260**，Logo 尺寸随中间区域高度增长（上限 320），底部速度表按宽度自动缩数字/条形起点并重新分配间距。
  - **文字自适应**：新增 `fitSize / textMShrink / textCShrink`，面板行、状态副标题、飞船名/副标题、按钮中英文、通知正文、设置项、连接面板字段、
    等待页文案等在超宽时会先把字号等比缩到最小（面板行 26→11，其余约 60%–78%），仍放不下才截断；面板行回退时把剩余宽度让给数值列，
    示例 "Area18 · Riker Memorial Spaceport" 在 1500 宽下完整显示。
  - **安全区**：`MainActivity` 给根布局设置 `OnApplyWindowInsetsListener`，按 `displayCutout` 安全边距加 padding（API 30+ 用 `WindowInsets.Type.displayCutout()`，
    API 28–29 用 `DisplayCutout`），并处理 `onConfigurationChanged`（折叠屏展开/分屏时重新请求 insets 与沉浸式）。
  - 预览自检的 `PreviewDrag` / `PreviewActions` 触摸坐标改为乘以 `scale`，在任意宽高比下可跑；已在 4:3(1200)、16:10(1440)、16:9(1600)、20:9(2000)、超宽(2400)
    五档宽度运行 Preview：**PreviewDrag 12 项、PreviewActions 12 项全部通过**，并逐张核对了 page0–3、player、等待页、通知、语言、连接、自定义面板截图。
- APK `16.4.5 / versionCode 25`，226,083 字节（220.8 KB），v2/v3 签名通过，`aapt2 dump badging` 已核实版本，无 `res/raw`，SHA-256
  `adb384191152ac76a8871ce88bfa9729a3eccd9b0439f47a771528382e2fe500`。

### 12. 撤销刘海 / 挖孔内边距（v16.4.6，versionCode 26）

- 按用户要求**不再为刘海 / 挖孔让位**：删除 `MainActivity` 根布局的 `OnApplyWindowInsetsListener`（原先按 `displayCutout` 给根 `FrameLayout` 加 padding），
  同时移除 `rootView` 字段、`onConfigurationChanged` 中的 `requestApplyInsets()` 以及 `Insets` / `DisplayCutout` 导入；`onConfigurationChanged` 仅保留 `hideSystemBars()`。
- `layoutInDisplayCutoutMode = SHORT_EDGES` 保留，因此横竖屏都按整屏铺满绘制，内容会直接延伸到摄像头开孔 / 刘海区域，界面不再被整体挤偏。
- 其余自适应逻辑（自适应虚拟画布、文字缩放、触摸坐标×`scale` 的预览自检）不变。
- APK `16.4.6 / versionCode 26`，226,083 字节（220.8 KB），v2/v3 签名通过，`aapt2 dump badging` 已核实版本，SHA-256
  `9484b51e230adc44ad9307b3bed158ab8cc675a2812f5e3a75a909b31e7620c5`。
