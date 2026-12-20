# 星盒（SC-MFD）交接文档

> **非官方粉丝工具。** 与 Roberts Space Industries（RSI）、Cloud Imperium Games（CIG）没有任何关联，
> 未获其背书或支持。只通过 CIG 官方公开的 Telemetry 接口读数据、触发玩家本人主动发起的动作；
> 不读内存、不改游戏文件、不注入进程、无宏无自动化；完全免费、无广告、无付费。
>
> 写给下一个接手的 AI / 开发者。本文包含：项目现状、架构、文件位置、构建与调试方法、已交付内容、**尚未实现的需求**、已知卡点与用户硬约束。
> 最后更新：2026-12-20（**v16.4.6 已交付**，见 §7.2o；仍然没做的两项见 §7.3）。

---

## 1. 项目是什么

《星际公民》（Star Citizen）手机端 MFD 仪表盘，名字叫 **星盒**。

- **PC 端**：Node 桥接服务，读取游戏遥测（`127.0.0.1:2942`），把飞船状态以 JSON + SSE 推给手机；并把手机上的按钮点击转成游戏内按键/动作。
- **手机端**：原生 Android App（Java，自绘 Canvas，无第三方库），横屏使用。
- 目标：手机上点按钮比按键盘方便，手机上看信息比电脑上看方便。

## 2. 环境

| 项 | 值 |
|---|---|
| 执行环境 | `client:582478:1729968196356713`（FUYOO-PC，Windows，PowerShell 7.6.4，full_access） |
| 注意 | **Bash 不可用**；PowerShell 里不要设 `sandbox_permissions`；`vm`（Linux）看不到项目文件 |
| 项目根目录 | `D:\StarCitizen\StarBox` |
| 游戏 | `D:\StarCitizen\StarCitizen\LIVE\Bin64\StarCitizen.exe` |
| 遥测 | `127.0.0.1:2942`，口令从 `...\LIVE\user\client\0\Profiles\default\attributes.xml` 的 `GameTelemetryPassphrase` 运行时读取（**不写进代码或文档**；也可用 `SC_PASSPHRASE` 覆盖） |
| 桥接 | `C:\Program Files\nodejs\node.exe server.js`，cwd `D:\StarCitizen\StarBox\app`，端口 **8787**，VERSION 1.5.0 |
| 配对码 | 首次启动生成 6 位数字，存在 `app\.pairing`（已 gitignore），控制台会打印；所有遥测/动作接口都要它 |
| 手机下载 APK | `http://<电脑IP>:8787/StarBox.apk`（旧地址 `/app.apk` 同样可用；桥接直接读项目根目录 `StarBox\StarBox.apk`，改完 APK 不用重启桥接） |

## 3. 目录结构

```
D:\StarCitizen\StarBox
├─ README.md                 # 版本历史（已含 v9 章节）
├─ HANDOFF.md                # 本文
├─ start-mfd.bat             # 一键启动桥接
├─ app\                      # PC 桥接
│  ├─ server.js              # v1.5.0，端口 8787（**只有官方遥测 + 官方动作触发** + 配对码鉴权）
│  ├─ game-auth.js           # 从游戏配置 / 环境变量读取遥测口令（调试脚本共用，不硬编码）
│  ├─ .pairing               # 6 位配对码（本地文件，已 gitignore）
│  ├─ actions-cache.json     # 游戏动作清单缓存（191 个动作）
│  ├─ frame.js               # 调试：打印当前遥测帧里某个关键字
│  └─ （按键注入相关文件已全部删除，见 §7.2d）
├─ proto\sc\game\telemetry\v1\   # 遥测 proto（types.proto / api.proto），字段以此为准
└─ android\
   ├─ build.ps1              # 构建 + 签名 APK
   ├─ preview\preview.ps1    # 桌面渲染预览图（用法：preview.ps1 [宽] [输出目录]）
   ├─ lang\strings-*.tsv     # ★ 界面词表（451 条 × 15 语言，繁中自动生成）
   ├─ lang\gen.js            # ★ tsv → Lang.java 生成器（含覆盖率校验）
   ├─ preview\Preview.java   # 预览用的状态图脚本（shim 环境）
   ├─ preview\out\*.png      # 预览渲染结果
   ├─ make-icon.ps1          # 生成应用图标
   ├─ AndroidManifest.xml    # versionCode / versionName / label
   ├─ out\StarBox.apk         # 签名产物（build.ps1 结束时会复制到项目根目录 StarBox\StarBox.apk）
   └─ java\com\scmfd\app\
      ├─ CockpitView.java    # ★ 全部界面（2308 行，自绘）
      ├─ MainActivity.java   # Activity、软键盘、口令持久化（293 行）
      ├─ Snapshot.java       # 遥测 JSON → 字段（544 行）
      ├─ TelemetryClient.java# SSE 客户端 + 动作下发（274 行）
      ├─ Theme.java          # 19 厂商主题色 + 亮度下限（204 行）
      ├─ Notif.java          # 27 类通知的检测与生成（279 行）
      └─ C.java              # 调色板常量（62 行）
```

## 4. 构建 / 预览 / 调试

```powershell
# 构建签名 APK（约 30 秒）
& 'D:\StarCitizen\StarBox\android\build.ps1'

# 桌面渲染预览图（改完 UI 必做，用来肉眼核对）
& 'D:\StarCitizen\StarBox\android\preview\preview.ps1' 2000 'D:\StarCitizen\StarBox\android\preview\out'

# 桥接状态（免鉴权）
Invoke-RestMethod http://127.0.0.1:8787/api/status

# 配对码（本地文件）
Get-Content D:\StarCitizen\StarBox\app\.pairing

# 动作清单（要配对码）
$t = (Get-Content D:\StarCitizen\StarBox\app\.pairing).Trim()
Invoke-RestMethod -Headers @{ 'X-MFD-Token' = $t } http://127.0.0.1:8787/api/actions

# 看当前遥测帧里的某个字段（排查"某个值一直不对"时用）
node D:\StarCitizen\StarBox\app\frame.js transformation
```

工具链：JDK `D:\AndroidDev\jdk17\jdk-17.0.21.1+2`；`D:\AndroidDev\sdk\android-34\android.jar`；`D:\AndroidDev\sdk\build-tools-34\`（含 aapt2）；keystore `D:\AndroidDev\scmfd-release.keystore`（alias `scmfd`，storepass/keypass `android`）。包名 `com.scmfd.app`，minSdk 24 / targetSdk 34。

### 预览 shim 的硬约束（改 CockpitView 必须遵守，否则预览编译不过）

- `Path` 只有 `moveTo/lineTo/close/reset`；`Canvas` 只有 `drawRect/drawRoundRect/drawPath/drawLine/drawCircle/drawArc/drawText/save/saveLayerAlpha/restore/scale/translate/rotate`；`Paint` 无 `pathEffect/maskFilter/letterSpacing`；`Typeface.create` 统一返回微软雅黑。
- `SharedPreferences` shim 是空接口；`org.json` shim 只有 `optJSONObject/optJSONArray/optString(1或2参)/optDouble/optBoolean/optInt/has/isNull/opt/keys`。
- `Handler.postDelayed` 返回 false（预览里长按不触发）。
- shim 画布初始透明 → 需要自己先画不透明底，否则预览背景发白。
- 预览里每页渲染前要 `Thread.sleep(260)`，否则淡入会被截在半透明。

## 5. 界面结构（v9 现状）

设计空间：宽 `W` 自适应、高 `DH = 900`。

- **顶部**：左上模式胶囊（飞船模式 / 玩家模式 / 等待中）· 中间通知栏 · 右上「游戏连接」按钮。
- **中部**：中心 RSI 标识（血量数字 + 外圈护盾弧 + 雷达呼吸波）· 左右两侧各 4 个 2.5:1 大按钮 · 标识两侧是信息面板（无背景框）。
- **底部**：`<<<` 申请降落/起飞 · 速度表（主电源关闭时变为一键启动键）· 模式切换 `>>>`；最外侧是斜切不规则形状的翻页键 **338 × 135**。
- **四页**：飞行 / 能量 / 系统 / 战斗。
  - 飞行：左 起落架·垂直起降·机翼变形·耦合；右 量子引擎·高级HUD·船灯·夜视
  - 能量：左 主电源·武器·推进·护盾；右 全部开启·全部关闭·起飞就绪·紧急离机
  - 系统：左 舱门全开·舱门全关·全部上锁·全部解锁；右 申请装卸区·切换舱门·端口全锁·端口全解
  - 战斗：左 预瞄提前滞后·预判线·准心放大·交错开火；右 准星组合·准心淡出·远程炮塔·长按弹射
- **步行（玩家）模式**：左侧竖排三键（手电/头盔/擦面罩）· 2×5 表情网格（长按表情拖到底部血量位 = 收藏）· 底部中心生命值、左水分、右饥饿。
- **等待态**：中心大字「等待中...」+ 放大的标识 + 下方基线频谱波动。
- **浮层**：游戏连接面板、通知设置页（长按通知栏）、已断开连接大字。

### CockpitView 关键位置（行号会随改动漂移，先 grep 再改）

| 功能 | 位置 |
|---|---|
| `onDraw` 主流程（背景 → 危险光 → 淡入层 → 各面板 → 通知 → 浮层） | ~880–944 |
| 面板切换淡入（`transAt` + `saveLayerAlpha`，170 ms） | ~908–935 |
| 背景对称线条图案 `drawBackdrop` | ~947 |
| 已断开连接 `drawDisconnect` | ~985 |
| 进入动画 `drawSplash` | ~1170 |
| 通知堆叠 `drawNotifStack` / 展开 / 单条卡片 | ~1300–1370 |
| 翻页键 `drawArrows` | ~1370 |
| 游戏连接面板 `drawLinkPanel` | ~1621 |
| 步行模式 `drawPlayer`（"水份"在 1721 行） | ~1688 |
| 按钮状态推导 `updateStates`（机翼变形在 1869–1877） | ~1844 |
| 点击分发 `fire` / 翻页（2260、2266） | ~2216 |
| 主题应用 `applyTheme` / 渐变 `tickPalette` | ~754 / ~764 |

## 6. 已交付版本

- **v5**：五页固定大按钮（删掉自定义编排、飞船轮廓、三角电力、长条电源）。
- **v6**：中心 RSI 标识 + 上下六常驻键 + 两侧 2.5:1 按钮 + 遥测页 + 进入动画。
- **v7**：4 页、雷达式呼吸标识、信息去背景框、等待态、遥测接口移到右上角、翻页键 338×135。
- **v8**：中心装甲血量数字、外圈护盾弧（按 `VehicleShields.faces` 长度 1/2/4 自动判泡泡盾/前后盾/四面盾）、血量 <30% 全屏红色呼吸光、导弹橙色光条、19 厂商主题色、27 类通知、速度表/一键启动、战斗页集中、步行模式 2×5 表情、改名「星盒」+ 新图标。
- **v9（当前，versionCode 9 / 9.0.0 / label 星盒 / 112.8 KB，已交付）**：
  1. 「等待接入」→「等待中...」+ 放大标识 + 基线频谱波动；
  2. 船灯/夜视移到飞行页右列；
  3. 申请降落/起飞只做这一件事，申请装卸区移到系统页；
  4. 模式切换"始终不可用"已修（伪 id `mode:toggle` 被可用性过滤 → 新增 `Btn.alwaysAvail`，发 `v_master_mode_set_scm` / `v_master_mode_set_nav`）；
  5. 翻页键恢复 338×135；
  6. 动作反馈进通知栏（`flash()` 浮层删除，改 `CockpitView.notify(text, ok)`）；
  7. 删除限速、G 峰值复位；
  8. 手电/头盔/擦面罩移到步行面板左侧竖排；
  9. 删除申请停靠；
  10. 「遥测接口」→「游戏连接」：只有桥接地址 + 口令槽 + 「连接并保存口令」，口令默认保存可覆盖，槽内输入（隐藏 1 px `EditText` 承接软键盘，不再用 AlertDialog）；
  11. 面板切换 170 ms 淡入；
  12. 主题整体染色（`Theme.set()` 加 `lift()` 亮度下限：BG 52 / PANEL 70 / PANEL2 98 / LINE 128 / LINE2 168 / DIM 150 / DIM2 138）+ 700 ms 交叉渐变；
  13. 断开连接大字 1.9 s；
  14. 护盾条 11→16 px、间隙缩小（四面盾 8°、前后盾 12°）；左右信息字号放大；
  15. 通知滑入堆叠（叠边 13 px、点击展开最多 6 条 + 清空、红叉单删、长按进设置）；
  16. 左上角帧率 → 当前模式；
  17. 背景对称线条图案（颜色随主题）。
  - 交付前最后两处修补：`applyTheme()` 改为**只在厂商变化时**才重算色板（否则 19 Hz 的遥测帧会把 700 ms 渐变冲掉）；`tickPalette()` 在渐变结束时写入最终色板。
- **v10（当前，versionCode 10 / 10.0.0 / label 星盒 / 112.8 KB，已交付）**：
  1. **断开 / 等待逻辑重做**：「已断开连接」大字只在**真断链**（遥测断流 / 桥接离线，`wasLive && !live`）时出现；下座不再弹。下座时 `trackSeat()` 以 `LEAVE_SEAT` 事件 / seated→on-foot 跳变 / vehicle 帧消失 作为**动画起点**，`mode()` 在 `EXIT_SEAT_MS = 2000 ms` 内返回 `MODE_WAIT`，等待画面副标题显示「正在离开驾驶位…」，动画结束后才出玩家面板。
  2. **交叉淡化（无黑场）**：删掉整屏 `saveLayerAlpha` 淡入层。新增 `beginTransition()` 冻结旧场景（`prevMode/prevPage/prevPpage/prevPL/prevPR/prevEmotes`），拆成 `drawPagePart()`（随页变化）+ `drawChrome()`（页面无关）；同模式翻页只交叉淡化页面相关部分，背景完全不动；模式切换走 `drawFullScene()` 整场景交叉淡化。`XFADE_MS = 190 ms`。
  3. **通知改回单条通知栏**：删掉堆叠 / 展开 / 清空全部。`drawNotifBar()` 画一张占满 `notifR` 的卡片，保留从上方滑入；**点击 = 删除当前这条**，长按 = 通知设置。
  4. **切换错位修复**：根因是通知栏被画了两次（`drawTopBand` 里一次 + `onDraw` 末尾一次）。现在只在 `onDraw` 末尾画一次，且不参与淡入淡出。
  5. **步行尽头页不再重播动画**：新增 `setPlayerPage(int)`，到边界直接 `return false`，不设 `transAt`、不重绘动画。
  6. **机翼变形不再显示「无变形」**：遥测有 `transformation` 就用遥测；没有则按动作可用性 + 本地乐观状态（`xformLocal` / `xformAt`，按一次翻转，1.6 s 内显示「展开中 / 收起中」）；动作不可用时按钮整体变灰。换船（`shipClass` 变化）时重置。
  7. **步行翻页 UI 到底部**：箭头本来就在底部；页码点 + 「第 N / M 页」移到表情网格下方（`PLAYER_IND_H = 84f` 预留带）。
  8. **步行左侧三键与飞船按钮统一**：直接复用 `bw / bh` 与飞船左列前 3 行的坐标，`playerColW()` 已删除。
  9. **「水份」→「水分」**。
  10. **左上角服务器信息**：用户选「模式 + 延迟两行并存」。第二行在 `game.debug.network.pingMs` 有值时显示「延迟 N ms · 厂商/步行」。**服务器总人数 / 片区人数遥测里没有，未显示**（需要 `server.game.telemetry.debug.displayinfo` 开着才有 ping）。
  - **未实现**：系统页右列三个键（用户明确「没让你删，别动」）、`RL: entities`（见 §7）。

## 7. v10 遗留 + v11 / v12 交付记录

> v10 全部条目已在 §6.5 交付；v11、v12 见下。仍然没做的只有两项（§7.3）。

### 7.1 v11（versionCode 11）
- **连接修复**：桥接未运行 + App 存的地址是热点 `192.168.137.1:8787`（同 Wi-Fi 应为 `192.168.31.13:8787`）。
  新增 `BridgeFinder.java`：探测当前地址 → 并行扫手机 /24 网段 8787 端口（外加快点地址），找到自动切换保存；
  `MainActivity.autoDiscover()` 在启动与每次 SSE 断线时触发（6 秒节流）。电脑端仍需先跑 `start-mfd.bat`。
- **通知恢复堆叠**：折叠态最新一条占满通知栏并完全覆盖旧通知；点击展开全部（最多 7 条），再点缩回；
  展开时红叉删单条、**长按红叉清空全部**；长按通知栏 = 通知设置页。展开态命中区在 `topHits`，优先于下层按钮。
- 等待中 / 断开页：去掉雷达圆环，标题 92 号字；等待中保留频谱动画；断链时常驻显示断开文案（删除 1.9 s 遮罩）。
- 步行左侧三键改为垂直居中（v12 又改成 4 键、与飞船同位置）。
- `build.ps1` 修复：javac 的 stderr 提示在 `$ErrorActionPreference='Stop'` 下会中断脚本，改为收集输出、仅按退出码判错。

### 7.2 v12（versionCode 12，当前版本）
- **座位切换实时化**（`trackSeat` + `mode()`）：下座先「当前不在驾驶位」→「正在离开驾驶位…」→
  遥测报 `ON_FOOT`/`EVA` 立即进玩家模式（`EXIT_MIN_MS=450`、`EXIT_MAX_MS=1200`，原来固定 2000）；
  上座显示「正在进入驾驶位…」（`ENTER_MAX_MS=4000`），不再误报「当前不在驾驶位」。
- **远程炮塔**：`turretCount()` 按动作列表里 `v_enter_remote_turret_1/2/3` 的数量显示 1/2/3 个按钮，
  0 个 → 按钮不可用 + 提示；动作列表未知时保留 3 个。`layoutTurret()` 按数量布局。
- **机翼变形同步**：不再盲发 `v_transform_cycle`；`fire()` 按 `xformBelieved()` 显式下发
  `v_transform_deploy` / `v_transform_retract`（动作列表没有才退回 cycle），并同步 `xformLocal`。
- **面板修正**：能量页删掉「起飞就绪」；第一页原「量子引擎」位改为「工作模式」`v_operator_mode_cycle_forward`；
  告警面板改用 `Snapshot.annEffective()`（遥测没上报告警灯时按电源状态推导，冷却开着不再显示「关」）。
- **按钮自定义**：长按任意侧键/步行键 → `setCustomiser(true, mode)`，中央区域面板（`custR`，
  通知栏下、速度表上、左右按钮列之间），顶部分类标签（`CATS`），可上下滑动（`custScroll`），
  按住进入拖放（`custLong` 380 ms，按钮左右轻晃 + 触感），拖到已采用按钮上 `assignSlot()` 替换/互换。
  步行左侧改为 **4 个按钮**（`PLAYER_SLOTS=4`），默认含 `mobiglas`。布局存 `slots_ship` / `slots_player`。
- **语言切换**：左上角胶囊右侧小 **L** 按钮（`langR`）→ `drawLangPanel()`，16 种语言；
  `Lang.java` 在**绘制层**统一翻译（`text()` / `measure()` / `fit()` 都过 `Lang.t()`），
  未收录词条回退英文再回退中文。存 `lang`。
- 进入动画厂商字样放大（`size * 0.27f`，原 `0.19f`）；断开文案统一为「连接断开」。
- `Listener` 新增 `onSlotsChanged` / `onLanguageChanged`，`MainActivity` 已实现并持久化；
  返回键依次关闭语言面板 → 自定义面板 → 游戏连接面板。

### 7.2b v13（versionCode 13，当前版本）
- **采矿 / 打捞一键键**（`__workmode`，默认第一页右列第一格）：不再发 `v_operator_mode_cycle_forward`。
  动作列表同时有 `v_set_mining_mode` + `v_set_salvage_mode` → 标签「采矿 / 打捞」，点击在两者间切换；
  只有其一时直接进那个；都没有时回退 cycle。状态行只在采矿 / 打捞时显示当前 `actor.state.operatorMode`，其它模式留空。
  `setSlots()` 会把旧默认位置的 cycle 迁移成该键。
  > v16.3 起已拆为 `__mining` / `__salvage` 两键，见 §7.2h。
- **机翼修复**：v12 无条件发显式 deploy/retract，部分船不响应（用户反馈「按钮没用了」）。
  现在仅在遥测 `transformation` 给出确定状态时发显式动作，否则发 `v_transform_cycle`；
  显式动作发出 2.4 s 后遥测没变化 → `xformExplicitBroken = true`，之后改发 cycle。
- **能量页右下角**默认 `v_self_destruct`（CATALOG 里改为 **长按** hold，防误触）；旧布局空槽自动补上。
- **维生 / 冷却开关**加入自定义面板「能量」分类（`v_power_toggle_lifesupport`、`v_power_toggle_coolers`
  及 on/off 变体），状态读 `vehicle.power.lifeSupport` / `coolers`。
  **当前游戏的可触发动作清单里没有这两个动作 → 按钮显示不可用**；游戏暴露后自动可用。
- **全量翻译**：`android/lang/strings-*.tsv`（450 条 × 15 列，繁中由 Windows 语言映射生成）→
  `node android/lang/gen.js` 生成 `Lang.java`（校验源码里所有中文字符串都被收录）。
  新增 `Lang.f(模板, 参数…)`（动态句子）与 `Lang.tEn(英文)`（英文副标题也随语言翻译）。
  改文案时**改 tsv 再跑 gen.js**，不要直接改 Lang.java。
- 预览新增 `cust-ship-ja.png` / `page0-de.png` / `notif-settings-de.png` 用于核对多语言。

### 7.2c v14（versionCode 14，当前版本）
- **启动动画**：只画制造商英文全名（`Theme.brandEn()`），中文小字删除；`drawBrandName()` 按单词折行（≤3 行）
  并自动缩小字号保证整名显示（不再用 `fit()` 截断成 `AR…`）；徽章在 splash 阶段 ×1.22，厂名用厂商强调色 + 辉光 + 上下细线。
  预览新增 `splash-<className>.png`（ARGO / CNOU / DRAK / KRIG）用于核对。
- **远程炮塔单键循环**：`turretIdx`（0 = 不在炮塔）+ `turretExitAction()`。
  点击 → `v_enter_remote_turret_{idx+1}`，到最后一个之后再按 → 退出动作（优先 exit/leave 炮塔或座位动作，
  回退 `v_emergency_exit`），然后 idx 归零。弹窗选择器不再打开（`turretOpen` 恒为 false）。
  每次切换调用新增的 `Listener.onRefreshActions()`（MainActivity → `refreshActions()`），
  因为炮塔座位暴露的动作清单与驾驶座不同。`setSnapshot` 在换船 / LEAVE_SEAT / 步行时把 `turretIdx` 归零
  （**不能**用 `!hasVehicle` 判断，操作远程炮塔时载具帧可能缺失）。
- 新增词条（`android/lang/strings-7.tsv`）：进入炮塔 {0} / 退出炮塔 / 当前没有可用的退出动作。
- **装甲值未做**：官方遥测 proto 里没有装甲字段；外部数据（scunpacked）只有装甲等级与伤害系数、
  没有装甲 HP，按用户要求放弃，临时数据已清理。

### 7.2d v15（versionCode 15，当前版本）
- **退出炮塔只退遥控炮塔**：`SEAT_EXIT_IDS`（`v_emergency_exit` / `v_eject` / `v_exit_seat` / `v_leave_seat`）
  从退出候选里彻底移除；`turretExitAction()` 只接受 `TURRET_EXIT_IDS`（exit/leave remote turret 等）
  或动态扫描出的「含 turret 且含 exit/leave/return/back/stop」动作；都没有 → 提示「游戏未提供退出炮塔的动作」
  并 `onRefreshActions()`，**绝不发离座动作**。`turretCount()` 改为连续编号 1..n，并用 `turretSeen`
  记住驾驶座时看到的数量（炮塔座位的动作清单里可能没有 enter 动作）。
- **启动不再有蓝色渐变**：`applyTheme()` 里 `instant = !themeSeeded || introElapsed() < SPLASH_MS + REVEAL_MS`
  → 直接 `putPalette(grabPalette())`、清空 `palFrom/palTo`；动画结束后换船仍交叉渐变。
- **按键注入整体删除**：server.js（v1.3.0）去掉 `/api/key`、`sendKey()`、`detectElevated()`、`KEYSENDER`、
  `state.elevated`、`publicStatus().elevated/keySender`、`child_process`；删除 `app/keysender/`、`app/keysender.exe`、
  `app/start-bridge-admin.ps1`；删除 `TelemetryClient.sendKey()`。**现在只走官方遥测（读）+ 官方 TriggerGameAction（写）。**
  已重启桥接验证：`POST /api/key` → 404，`POST /api/trigger` → 200。
- 词表：新增「游戏未提供退出炮塔的动作」（`strings-8.tsv`），删除「按键注入失败」「当前没有可用的退出动作」「{0} 个炮塔」。

### 7.2e v16（versionCode 16，当前版本）合规加固
背景：CIG 2026-12-18 随 Telemetry / StarDeck 发布 **Star Citizen Developer Terms and Licence**，
授权第三方做免费非商业集成，同时要求：玩家亲自触发每个动作、遥测只在本机与本地外设处理、
**密钥不得进公开代码**、分发须标明非官方。本版补齐三处。

- **口令不再硬编码**：`getPassphrase()` 去掉了写死的兜底口令（只认 运行时覆盖 → `SC_PASSPHRASE` → 游戏配置），
  读不到返回空串并在启动日志警告。新增 `app/game-auth.js`（`requirePassphrase()`），`actions.js` / `probe.js` / `probe2.js`
  统一改用它，取不到直接退出。README / HANDOFF 的口令字面量已删。新增 `.gitignore`。
- **非官方声明**：README / HANDOFF 顶部；Android 游戏连接面板底部 + Web 仪表盘底部各一行
  「非官方工具 · 与 RSI / CIG 无关」（词条在 `strings-9.tsv`）。
- **配对码鉴权（桥接 v1.4.0）**：`crypto.randomInt` 生成 6 位码 → `app/.pairing`（0600，gitignore）+ 控制台打印；
  `X-MFD-Token` 头或 `?token=`，`crypto.timingSafeEqual` 校验；`/events`、`/api/actions`、`/api/trigger`、
  `/api/session`、`/api/ship-info`、`/api/ship-image` 未配对 → 401；`/api/status` 免鉴权但未配对只返回
  `discoveryStatus()`（`{version, demo, status, urls, authRequired}`）。
  网页端配对码存 `localStorage`、401 时弹输入；Android `TelemetryClient` 全请求带 token，
  「游戏连接」面板新增第三个槽位 **配对码**（SharedPreferences `token`），`onLinkApply(host, passphrase, token)`。
  `BridgeFinder` 不用改（靠公开 `/api/status` 发现）。

### 7.2f v16.1（versionCode 17）自动发现不再自动换主机

评估外部的《星盒_v16.md》安全优化计划书后只采纳了最要紧的一条（其余 8 个 WP 判为过设计，未做）：

- **漏洞**：`MainActivity.autoDiscover` 在桥接不可达时扫描，`BridgeFinder.isBridge` 只认 HTTP 返回
  `{version,status,urls}` 就放行，发现新 host 后立即 `client.setHost(h)` + `client.setSession(savedPass)`，
  把手机里存的遥测口令（以及随后的 `X-MFD-Token`）发给对方。同 Wi-Fi 任意设备起个假 `/api/status`
  即可收走凭据；拿到 token 还能对真桥接发 `v_eject` / `v_self_destruct`（长按是客户端画的）。
- **修复**：发现新 host 只 `view.setLinkValues(h, ...)` 预填「游戏连接」面板并发一条提示
  「发现桥接 {0} · 请在「游戏连接」确认后切换」（`strings-4.tsv` 旧「已自动找到桥接」行被替换，
  15 语言补齐，`gen.js` missing=0），**不再写 prefs、不再 setHost、不再 setSession**；
  用户点「连接并保存」才切换（`onLinkApply` 原有路径）。同一候选地址 60 秒内只提示一次
  （新增字段 `offeredHost` / `offeredAt`）。
- 未做（评估结论：家庭同一 Wi-Fi 下收益低、回归风险高）：HTTPS 自签+SPKI pin、配对码一次性/轮换、
  gzip、诊断浮层、拆 CockpitView、Keystore 加密。封号风险不受影响（传输层与游戏接口无关）。
- 补 `LICENSE`（MIT；附注 Star Citizen 商标归属与 FleetYards 轮廓图不在仓库内），README 顶部加许可证与来源行。
- APK 16.1.0 / versionCode 17，212.8 KB，v2/v3 签名通过；**覆盖安装不用重新配对**。未上真机。

### 7.2g v16.2（versionCode 18）恢复自动识别桥接地址 + 挑战应答 + 启动脚本修复

用户反馈「手机上显示连接断开 / 完全连不上」：PC 的 WLAN 地址从 `10.54.59.208` 变成 `10.16.245.183`
（DHCP 重分），而 v16.1 取消了自动切换，必须手动确认；且 `start-mfd.bat` 看不到配对码
（8787 已被后台桥接占用 → 第二个实例 EADDRINUSE 直接堆栈退出）。

- **恢复自动切换，但不再泄密**：桥接新增 `POST /api/pair`（6 位配对码换 128 位设备令牌，存
  `app/.device-token` 0600、已 gitignore；每 IP 60s 内 8 次失败后 429）与公开
  `GET /api/hello?nonce=`（返回 `{mfd:'starbox',version,proof}`，`proof = HMAC-SHA256(设备令牌, nonce)`）。
  `authorized()` 同时接受设备令牌和旧 6 位码（兼容旧 APK 与网页端）。
- Android `BridgeFinder`：新增 `proves(host, token)`（随机 nonce + HMAC 常量时间比较）与
  `pair(host, code)`；`candidates()` 按网卡优先级排序（wlan 先、rmnet/tun 跳过），扫描等待 8s→12s。
- `MainActivity.autoDiscover`：扫到新桥接 → 后台验证（旧 6 位码先 `pair` 换令牌再 `proves`；
  已有设备令牌直接 `proves`；全新安装无口令无令牌时直接切）→ 通过则写 `host`、必要时写新 `token`、
  `setHost` + `refreshActions` + 重发已存口令，提示「已自动找到桥接 {0}」。未通过只提示
  「发现未认证的桥接 {0} · 未自动切换」（60s 节流），不预填、不切换。
- `MainActivity.onLinkApply`：保存 6 位配对码时先 `POST /api/pair` 换设备令牌再入库；
  失败提示「配对码无效或桥接未响应」（新词条 3 条进 `strings-4.tsv`，15 语言，`gen.js` missing=0）。
- `server.js` v1.5.0：`printPairingBanner()` 醒目横幅；`server.on('error')` 捕获 `EADDRINUSE`，
  打印「端口已被占用」+ 配对码横幅后 `exit(0)`（配合 bat 的 pause 窗口不闪退）。
- `start-mfd.bat` 重写（CRLF）：删掉写死的旧 IP；启动前读 `app\.pairing` 显示配对码，
  node 退出后再显示一次；保留 pause。
- 实测：`/api/hello` 的 proof 与 Node HMAC 一致；`/api/pair` 正确码 200 返回令牌、错误码 401；
  无 token `/api/actions` 401；坏 nonce 400；重复启动打印占用提示 + 横幅并 exit 0。
- APK 16.2.0 / versionCode 18，216.8 KB（221,987 字节），v2/v3 签名通过；`/StarBox.apk` 下发 SHA-1 一致。未上真机。

### 7.2h v16.3（versionCode 19）采矿/打捞拆键 + 退回主模式 + 全厂商主题色校准

- `CockpitView.java`：删 `K_WORK="__workmode"`，新增 `K_MINING="__mining"` / `K_SALVAGE="__salvage"`。
  CATALOG 两项；默认第一页右列 `__mining, __salvage, v_flight_advanced_hud_toggle, v_lights`（夜视移出默认页）。
  - `availFor`：`__mining` 仅当动作表含 `v_set_mining_mode`，`__salvage` 仅当含 `v_set_salvage_mode`（否则「不可用」）。
  - `updateStates`：处于对应模式时 `ST_ON` 且 `b.value = Notif.opCn(raw)`（打捞亮起显示「回收」）。
  - 点击：当前已在对应模式 → `masterReturnAction()` 退回主模式并提示「已返回主模式」（`strings-9.tsv` 新增词条，15 语言）；
    否则发 `v_set_mining_mode` / `v_set_salvage_mode`。
  - `masterReturnAction()`：`masterMode` 含 `NAV` → `v_set_quantum_mode`；含 `SCM` → `v_set_guns_mode`（战斗=炮塔）；
    按 `avail` 回退到可用项（flight / guns / quantum）。
  - `setSlots()` 迁移：旧 `v_operator_mode_cycle_forward` → `__mining`；`__workmode` → `__mining`；
    出厂 v16.2 右列布局（slot5=HUD,6=lights,7=light_amp）精确改为 `[5]=__salvage,[6]=HUD,[7]=lights`；
    其它布局复用 `v_light_amplification_toggle` 槽位 / 首个空槽 / 下一槽放 `__salvage`；`migrated` 触发 `onSlotsChanged`。
- `Theme.java` 17 厂商色板重写（依据 CIG/RSI 官方公告 + starcitizen.tools `Sc-logo-*.svg` 取色，玩家指定覆盖）：
  RSI 藏青+琥珀(不变)、AEGS 青 `#5FE8E0`、ANVL 橄榄绿 `#9EDB87`、DRAK 黑+锈橙 `#FF9B5C`、ORIG 黑+金(不变)、
  CRUS 天蓝 `#6FB6FF`、MISC 金黄 `#FFE066`、CNOU 琥珀 `#FFC857`、ARGO 橙 `#FF9442`、BANU 紫+金(不变)、
  VNCL 血红 `#FF5A5A`、GAMA 紫 `#D08CFF`、AOPOA 青柠绿 `#B6E855`、ESPR 赤陶红 `#FF8E73`、
  KRIG 银白 `#E6EDF5`、TMBL 橄榄褐(不变)、GREY 安全橙 `#FFA72B`、MIRAI 赛车红 `#FF4D5A`。
  `detect()` 新增「南船座」「剜度」；`strings-5.tsv` 中文名改「南船座宇航」「剜度」。`gen.js` missing=0。
- `Preview.java` 扩到 18 厂商并改默认输出到 `StarBox/android/preview/out`；`preview.ps1` 修正旧 Deck 路径。
- 构建 APK 16.3.0 / versionCode 19，221,987 字节，v2/v3 签名通过；`/StarBox.apk` 下载与根目录 SHA-1 一致（`7b6f1681…`）。未上真机。

### 7.2i v16.4（versionCode 20，最终分发版）点击科幻音效 + 一键桥接 + 快速上手

- 音效资源 `android/res/raw/sfx_click.wav`（3792 字节，85 ms / 22.05 kHz / 16-bit mono，Node 合成：
  1900→850 Hz 主扫频 + 高次泛音 + 低频 thump + 1.5 ms 噪声 tick，尾部 4 ms 淡出，峰值归一 0.78）。
- 新类 `SoundFx.java`：`SoundPool.Builder`（maxStreams=4，`AudioAttributes.USAGE_GAME` +
  `CONTENT_TYPE_SONIFICATION` 走媒体音量），`load(R.raw.sfx_click)` 完成后置 `ready`，`play()` 以 0.55 播放。
- `MainActivity`：字段 `fx`，`onCreate` 里 `new SoundFx(this)`，`onDestroy` 里 `fx.release()`，
  覆写 `dispatchTouchEvent`：`ACTION_DOWN` → `fx.play()`。所有触摸都经 Activity 分发，因此全 App 每次按下都响；
  不拦截事件、不影响既有手势/长按。
- 一键桥接：`start-mfd.bat` 重写（UTF-8 无 BOM + CRLF，label/goto 结构）：
  1) 依次探测 `C:\Program Files\nodejs\node.exe`、`%ProgramFiles%\nodejs\node.exe`、
     `%LOCALAPPDATA%\Programs\nodejs\node.exe`、`where node`，全找不到 → 中文提示下载 + pause + exit 1；
  2) 用 node 一行 GET `127.0.0.1:8787/api/status`，若返回含 `version`+`urls` 的 JSON → 打印「已经在本机运行」、
     读 `.pairing` 配对码、打印 status.urls 的各网卡地址，然后 pause 结束（不再启动第二个实例）；
  3) `node_modules\@grpc\grpc-js` 不存在才 `npm install`（npm 取 node 同目录 npm.cmd，回退 PATH）；
  4) 打印配对码后前台 `node server.js`，退出后再显示配对码并 pause。
- 新增根目录 `一键桥接.bat`（仅 `call "%~dp0start-mfd.bat"`）；新增 `0-先看这里-快速上手.txt`
  （UTF-8 BOM + CRLF，电脑 3 步 / 手机 3 步 / 常见问题）。
- 实测：桥接在跑时 `cmd /c start-mfd.bat` 显示「已经在本机运行」+ `251445` + 两条 LAN 地址（exit 0）；
  停掉后台实例后再执行 `一键桥接.bat`，正常监听 `0.0.0.0:8787`、`status: live`、新 APK 下发 200。
- 构建 APK 16.4.0 / versionCode 20，224.8 KB（230,246 字节），v2/v3 签名；根目录与 `android/out` 同一文件，
  `/StarBox.apk` 下发 SHA-1 `4c50688878c6ab4da2f6ba2992ba956b59251041` 与本地一致。点击音效未真机试听。
- 文档同步：`使用说明.md`（新增 §6.7、版本/大小、快速开始改一键桥接）、`README.md` §6、本表。
- 分发包：根目录 `StarBox.zip`（2.7 MB，StarBox/ 顶层，含 APK/docs/bat/app+node_modules/proto；不含
  `.pairing` / `.device-token` / `.workbuddy` / `android` / cache / logs / HANDOFF）。新手解压后按
  `0-先看这里-快速上手.txt` 装 Node.js → 双击 `一键桥接.bat` 即可。实测全新解压 `PORT=8799` 启动：自动生成
  新配对码 + 设备令牌，`status: live`，APK SHA-1 一致（测试目录已删）。更改随包文档后需重新打 zip。

### 7.2j v16.4.1（versionCode 21）步行表情收藏交互改造

- 需求（用户原话要点）：玩家模式最多收藏 10 个表情；收藏页把表情拖向血量值可取消收藏；按住表情时无论
  收藏还是取消收藏，血量值都要有反馈和引导，这时候血量不显示；收藏达到上限后再收藏以通知模式提示。
  版本号定为 16.4.1。
- `CockpitView`：
  - `setFavorites()` 截断到 `FAV_MAX`(10)、去重、只收已知 `emote_*`。
  - 新增 `inHealthDrop(x,y)`（healthR 外扩 16px）、`dragEmoteName()`、`drawHealthDropHint(c,t)`；
    `drawHealth()` 在 `dragging && dragId != null` 时整块改画引导（**不再画生命数字/血条/血氧**）。
    未悬停：主「拖到此处」+ 副「松手收藏 / 松手取消收藏 / 收藏已满」；悬停：3.8px 边框 + 脉冲光晕 +
    主文字换成对应动作、副文字为表情名（满额不可取消时为「先取消一个已收藏的表情」）。配色：可收藏 MINT /
    可取消或已满 HOT。
  - `ACTION_UP` 拖拽分支改为切换：已收藏 → 移除 + 通知「已取消收藏表情：{0}」；未收藏且 <10 → 加入 +
    通知「已收藏表情：{0}」；未收藏且已满 → 仅通知「表情收藏已满 · 最多 {0} 个」(ok=false)；框外无操作。
  - 拖拽中的键/浮标按收藏与否变色（MINT/HOT）；`onDraw` 悬停在血量框上时不再画 `drawDragGhost`（避免遮字）。
- 词表：`strings-9.tsv` 追加 8 行×15 语言，删 `strings-3.tsv` 旧提示行；`gen.js` → 466 keys / used 441 /
  missing 0。（`keys.txt` 为旧快照，未参与生成。）
- 预览/测试：`preview/shim` 的 `MotionEvent` 增加坐标构造，`Handler.postDelayed` 改为立即执行；
  新增 `preview/PreviewDrag.java`，用真实 `onTouchEvent` 跑 12 项断言全过，并生成 `drag-add.png`、
  `drag-add-hover.png`、`drag-remove-hover.png`、`drag-full-hover.png`（已逐张查看）。`Preview.main` 中调用。
- 构建：APK 16.4.1 / versionCode 21，230,246 字节，v2/v3 签名；根目录/`android/out`/`/StarBox.apk` SHA-256 一致
  `B951C636EAB7A82CEBA9C14251586E375A3A7E67EE675A3691ED05D6FAC4D014`。未上真机。
- 文档：`使用说明.md`（§七 表情收藏新交互、版本/大小、未验证项）、`README.md` §7、`0-先看这里`（v16.4.1）、
  本表。`StarBox.zip` 已用新 APK 与文档重打。

### 7.2k v16.4.2（versionCode 22）点击音效替换为用户提供的 MP3（音量调低）

- 需求：把点击音效换成 `D:\微软下载\音效.mp3`，音量稍微小一点。
- 资源：`android/res/raw/sfx_click.mp3`（2541 字节，ID3v2.4 + MPEG1 Layer III 48 kHz 单声道 64 kbps，约 0.3 秒），
  删除旧 `sfx_click.wav`；资源名仍为 `R.raw.sfx_click`，`SoundFx.java` 逻辑不变。
- 音量：`SoundFx.play()` 左右声道增益 `0.55f → 0.40f`（约 −2.8 dB），`USAGE_GAME` 走媒体音量、最多 4 路并发不变。
- 构建：APK `v16.4.2 / versionCode 22`，230,246 字节（224.8 KB），v2/v3 签名通过，SHA-256
  `84b84afaee9a513271407885e25febd077f0fb92516a781f25afe58ab6897271`；`aapt2 dump badging` 核实版本，
  APK 内 `res/raw/sfx_click.mp3` 与源文件哈希一致。未上手机真机试听。
- 文档：`使用说明.md` §6.7 / 版本号 / 未验证项，`README.md` 顶部与 v16.4.2 小节，`0-先看这里-快速上手.txt`。
- 发布：GitHub `Fuyoo-SC/StarBox` 推送 main，新增 tag/Release `v16.4.2`，附件 `StarBox.apk` 与重打的 `StarBox.zip`。

### 7.2l v16.4.3（versionCode 23）自毁长按修复 + 断电冷舰一键启动

- 用户反馈：①自毁长按无法正常自毁，显示「未执行」；②首次进入飞船默认电源全关，界面速度表应实时检测
  主电源开关并正常显示「一键启动」。
- 自毁根因：官方动作清单 `v_self_destruct` / `v_eject` 为 `holdable:false`，客户端却以
  `onFireActionHold(id, 1500)` 下发 `holdMs`，游戏返回 `TRIGGER_GAME_ACTION_STATUS_HOLD_NOT_ALLOWED`。
  修复：`CockpitView.apiHoldAction(id)` 只对 `v_invoke_ping` / `v_scanning_trigger_scan` 发 API hold；
  其余（自毁、弹射）长按 1.5 s 只做本地防误触确认，到时按普通点击 `onFireAction(id)` 下发。
  `server.js triggerAction()` 兜底：缓存里已知非 holdable 的动作自动丢弃 `holdMs`；若回包仍为
  `HOLD_NOT_ALLOWED` 则以 0ms 重试一次（旧桥接进程需重启后生效）。
- 主电源：`Snapshot.powerOn()` 改为 `hasPower ? (pwPwr && pwr告警≠OFF) : (pwr告警存在且≠OFF/UNSPECIFIED)`；
  冷舰进入时 `powerplants` 残留 true 而 `annunciators.pwr = OFF` 也会判定为断电。`annEffective("pwr")` 同步。
  能量页主电源键状态改用 `s.powerOn()`。
- 一键启动：`rebuildHits()` 的 `K_START` 条件去掉 `snap.hasPower`（断电即绘制即可点）；
  触发改为 `v_power_set_on`（不可用时 `v_power_toggle`，再退 `v_flightready`），不再用冷舰可能被拒的 `v_flightready`。
- 校验：新增 `android/preview/PreviewActions.java`（12 项断言全过：自毁/弹射长按→点击、冷舰/残留/无 power 块
  均可点启动、通电恢复速度表、pwr 告警一致）；`PreviewDrag` 12 项仍全过；截图 `preview/out/cold-start.png`。
- 构建：APK `16.4.3 / versionCode 23`，230,246 字节（224.8 KB），v2/v3 签名通过，`aapt2 dump badging` 核实版本，
  SHA-256 `bbe3aece1497a4d2dff2e6e919f406694a8e3fe8ac9acf354120c26cc0853fa0`；APK 内仍为 `res/raw/sfx_click.mp3`。
  文档 `使用说明.md` §6.5/版本/未验证项、`README.md` §9、快速上手。
  仍未上手机真机；桥接进程需重启一次以加载 `server.js` 兜底改动。

### 7.2m v16.4.4（versionCode 24）音效重做：SC 面板点击声 + 进度条充能音效

- 用户需求：重做音效；给进度条加一个科幻音效；按钮音效重做成和星际公民里的点击面板音效一样。
- 生成器：新增 `android/tools/gen_sfx.py`（纯 Python 标准库，无 numpy/ffmpeg），输出 48 kHz / 16-bit / 单声道 WAV：
  - `android/res/raw/sfx_click.wav` 0.115 s / 11,084 B：噪声瞬态 + 790→540 Hz 空心「thock」+ 190 Hz 低频垫底
    + 2.15/3.45 kHz 玻璃 tick + 980 Hz 短尾，tanh 软饱和，末尾 12 ms 淡出；峰值 0.86。
  - `android/res/raw/sfx_progress.wav` 1.500 s / 144,044 B：165→780 Hz 指数扫频（基音+2/3 次谐波）、
    1.4983 倍五度微颤泛音、6.5→28.5 Hz 加速脉冲调制、环调气声噪声随进度变亮；
    1.37 s 起主音 35 ms 衰减退场，1318.5/1975.5 Hz 锁定提示 blip（40 ms 衰减）；峰值 0.82。
  - 删除旧 `android/res/raw/sfx_click.mp3`（用户提供的 MP3）。
- `SoundFx.java`：`clickId`/`progressId` 双采样载入 SoundPool（maxStreams 6）；`play()` 增益 0.42；
  新增 `startProgress(rate)`（先停旧流、增益 0.50、rate 限幅 0.5–2.0）与 `stopProgress()`；
  `release()` 同步清标志。
- 进度条触发：
  - `CockpitView.Listener` 新增 `onProgressSound(boolean start, float rate)`；`MainActivity` 转 `fx.startProgress/stopProgress`。
  - 长按确认键（`b.hold`：自毁/弹射/雷达脉冲/触发扫描）ACTION_DOWN 起播 rate=1.0；ACTION_UP 未触发与 ACTION_CANCEL 停播；
    满 1.5 s 自然播完不截断（音频时长 = HOLD_MS = 1500 ms）。
  - 冷舰「一键启动」`fire(K_START)` 起播 rate = `HOLD_MS / BOOT_MS` = 1.1538，blip 落在启动环结尾；
    `onDraw` 在 `t - bootStart >= BOOT_MS` 后停播并清 `bootProgressSfx`。
- 校验：`PreviewActions` 增至 16 项断言全过（新增长按开始 1.0x、完成后不截断、提前松手停止且不触发、一键启动 1.15x），
  `PreviewDrag` 12 项仍全过。
- 构建：APK `16.4.4 / versionCode 24`，381,868 字节（372.9 KB），v2/v3 签名通过，`aapt2 dump badging` 核实版本，
  SHA-256 `84d0dfb27ba95f95458cc32645a57452c7fddb4642b2369252720ddddbb48804`；
  APK 内两个 WAV 与 `res/raw` 文件哈希一致。文档 `使用说明.md` §6.7/版本/未验证项、`README.md` §10、快速上手。
  仍未上手机真机试听。

### 7.2n v16.4.5（versionCode 25）全终端适配 + 删除全部音效

- 用户需求：①平板打开会怎样；②适配所有移动终端；③让信息显示完全，不要大量 "XX…"，可按屏幕大小缩小字体和 UI；④删除所有音效。
- 删除音效：删 `SoundFx.java`、`res/raw/sfx_click.wav`、`res/raw/sfx_progress.wav`、`android/tools/gen_sfx.py`；
  `CockpitView.Listener` 去掉 `onProgressSound`，删除 ACTION_DOWN/UP/CANCEL、K_START、onDraw 中的音效回调与 `bootProgressSfx`；
  `MainActivity` 去掉 `SoundFx fx`、初始化、`onDestroy` 释放与 `dispatchTouchEvent` 播放；`PreviewActions` 去掉音效断言（回到 12 项）；
  `gen_sfx.py` 随之删除。APK 内无 `res/raw`，dex 无 `SoundFx`。
- 自适应画布：`CockpitView.DH` 由 `public static final 900f` 改为实例字段（默认 900）；`onSizeChanged`：先 `s=h/900`，
  若 `w/s < 1500` 则 `s=w/1500`、`W=1500`；`DH=Math.max(900,h/s)`。效果：4:3 平板 1500×1125，16:10 1500×937，1.11:1 折叠屏 1500×1350，
  16:9 1600×900，20:9 2000×900，超宽 2400×900（手机布局不变）。
- `layout()`：`infoMin 176→260`；`logoSize = clamp(min(midH-220, max(W*0.19, min(midH*0.26,320))),240,320)`；
  其余分区全部沿 `DH` 推导，无需改。
- `drawPanel`：行高上限 `68*clamp(DH/900,1,1.35)`；每行按 `measureRaw` 循环缩 ts（26→最低 11）直到 标签+数值 ≤ 面板宽-8，
  仍超才截断且短标签保留完整、剩余宽度给数值列（修复 "位置 Area18 · Riker Memorial Spaceport" 被截成 "Area18 · Rik…"）。
- 新辅助：`fitSize / textMShrink / textCShrink`（命中不了不缩小，按比例一次或多次缩到 minSize，仍超再 `fit()`）。
  已替换：状态栏副标题、飞船名/厂商型号/护盾类型、通知卡正文、通知设置项、连接面板状态行与输入值/占位/页脚、按钮中英文标签、表情格、
  自定义按钮卡片、拖拽提示主副文案、等待页主副文案。`fit()` 仅剩拖拽浮标等极少处。
- `MainActivity`：根 `rootView` 设 `setOnApplyWindowInsetsListener`，API30+ `getInsets(displayCutout())`、API28–29 `getDisplayCutout()` 的 safe inset
  作为 padding；新增 `onConfigurationChanged` 调 `hideSystemBars()` + `rootView.requestApplyInsets()`；root 背景 `C.BG`。
- 预览自检：`PreviewDrag` / `PreviewActions` 新增 `touch()`（虚拟坐标×`scale` 后构造 MotionEvent，因 `onTouchEvent` 会除 `scale`）。
  在 1200/1440/1600/2000/2400 五档宽度跑 Preview：Drag 12 项、Actions 12 项全过；逐张核对 page0–3、player、等待页、cust、lang、link、notif、turret 截图无截断/重叠。
- 构建：APK `16.4.5 / versionCode 25`，226,083 字节（220.8 KB），v2/v3 签名通过，`aapt2 dump badging` 核实版本，SHA-256
  `adb384191152ac76a8871ce88bfa9729a3eccd9b0439f47a771528382e2fe500`；APK 无 `res/raw`。
  文档 `使用说明.md`（§1 列表、§4.1、§6.7 改为屏幕适配、§10 未验证项）、`README.md` §11、快速上手。仍未上真机。

### 7.2o v16.4.6（versionCode 26）撤销刘海 / 挖孔内边距

- 用户要求：「别自动给刘海 / 挖孔让出内边距，撤销，无视刘海/挖孔情况」。
- `MainActivity`：删除根 `FrameLayout` 的 `setOnApplyWindowInsetsListener`（v16.4.5 加入的按 `displayCutout` 安全区 padding）；
  删除 `rootView` 字段、`onConfigurationChanged` 里 `rootView.requestApplyInsets()`，以及 `android.graphics.Insets`、`android.view.DisplayCutout` 导入。
  `onConfigurationChanged` 仍调 `hideSystemBars()`。`layoutInDisplayCutoutMode = SHORT_EDGES` 保留 → 整屏铺满、无视刘海/挖孔。
- 其余 v16.4.5 的自适应画布、文字缩放、预览自检（`touch()` 乘 `scale`）均未改动；未改 Java 逻辑以外代码，未重跑预览（`CockpitView` 未变）。
- 构建：APK `16.4.6 / versionCode 26`，226,083 字节（220.8 KB），v2/v3 签名通过，`aapt2 dump badging` 核实版本，SHA-256
  `9484b51e230adc44ad9307b3bed158ab8cc675a2812f5e3a75a909b31e7620c5`。
  文档同步：`README.md` §12、`使用说明.md` §6.7 / 包信息 / 未验证项、快速上手标题。

### 7.3 仍然没做
1. **系统页右列三个自选键（切换舱门 / 端口全锁 / 端口全解）** —— 用户 2026-12-20 明确回复「**没让你删，别动**」。
   原始 v10 需求里写的是「不要」，但用户后来推翻了。**不要删，也不要重排系统页。**
2. **「RL: entities」** —— 用户提供了游戏内调试叠层截图确认含义：复制层（Replication Layer）实体数
   `RL: entities: 1230`、`Entities: 2515`、`Component updates`、`Events handled` 等。
   **遥测 gRPC 的 152 个字段里没有这些，Game.log 也不写，RSI 状态页 `index.json` 也只有
   Platform / PU / AC 的 up-down 状态。** 手机端唯一能拿到的方式是屏幕 OCR（不建议）。
   → 结论：**无法实现**。若将来游戏把这些数字加进遥测，再放到「游戏连接」按钮下方。

### 7.4 待验证（v12 ~ v15）
- **座位切换时长**：`EXIT_MIN_MS / EXIT_MAX_MS / ENTER_MAX_MS` 需真机确认。
- **炮塔数量**：依赖 `/api/actions` 返回的 `v_enter_remote_turret_N`，真机上换船后要确认刷新。
- **机翼变形**：真机上开可变形船按一次，看是否与游戏一致。
- **自定义拖放 / 语言面板**：仅桌面预览核对，触摸拖放未上真机。
- v10 ~ v15 均未在手机真机验证。
- **v15 新增待验证**：炮塔「退出」能否命中游戏在炮塔座位暴露的退出动作（当前驾驶座 191 个动作里没有）；启动配色直接生效的观感。
- **v14 新增待验证**：炮塔循环（尤其"退出"这一步能否命中游戏暴露的退出动作）、启动动画在各厂商下的观感。
- **v13 新增待验证**：机翼回退（显式动作无效时是否正确改发 cycle）、采矿/打捞键在真机工业船上的切换、
  能量页自毁长按、维生/冷却按钮的可用性（当前动作清单未暴露）、切换语言后是否还有残留中文。

### 仍然悬空、需要用户拍板的旧问题
- 厂商主题色是近似值（没有官方色表）。
- 护盾类型完全依赖遥测 `faces` 长度判断，没有硬编码船表；某些船若不上报 faces 就不画护盾弧。
- 「一键启动」自 v16.4.3 起映射 `v_power_set_on`（不可用时回退 `v_power_toggle` / `v_flightready`）。
- 预瞄提前/滞后是单键循环切换。

## 8. 已知卡点 / 未验证

- ~~按键注入失效~~：**已在 v15 整体删除**（用户要求全程只走官方遥测）。确认 / 拒绝请求（`{` / `}`）因此不再提供。
- **v9 未在手机真机验证**。桌面预览已逐张核对，但槽内输入依赖真机软键盘（隐藏 1 px `EditText` 能否拉起 IME）没有实测。
- 预览 shim 与真机有差异（见 §4），预览通过 ≠ 真机通过。

## 9. 用户硬约束（不要再做）

**已被否决**：自定义编排、飞船轮廓、三角电力、长条电源、IR/EM/CS 信号条、星图、扫描、呼叫目标、雷达脉冲、云台锁定、IFCS 辅助页、接受/拒绝按钮、网页版、Stream Deck / StarDeck、申请停靠、限速、G 峰值复位、全屏通知列表面板、安卓 AlertDialog 输入。

**风格要求**：
- 手机小屏，按钮必须大、尺寸统一、好点。
- 美术贴合《星际公民》游戏内与官网：极细线条、深色背景、均色/浅色 UI、雷达式呼吸动画（不要线圈式波）。
- 原生 App，不要网页版。
- 厂商主题色要整体染色（背景深色但不发黑、UI 浅色），**换船时**切换要渐变；**但进入 App 时不能从默认蓝渐变过去，必须直接是厂商色**（v15）。
- 用户偏好：自主完成、少问，但真正需要决策/资源时集中问；说话短、要结果、直接动手。

## 10. 桥接接口速查（server.js v1.5.0）

除 `/api/status`、`/api/hello`、`/api/pair`（免鉴权，见下）、`/app.apk`、`/StarBox.apk` 与静态文件外，
**所有接口都要 `X-MFD-Token: <设备令牌或 6 位配对码>` 请求头**（SSE 也可用 `/events?token=`）；
未配对返回 `401 {"ok":false,"error":"unauthorized"}`。设备令牌见 `app/.device-token`（32 位 hex，0600，已 gitignore），
由 `POST /api/pair` 用配对码换取；旧 6 位码和网页端仍然可用。

| 端点 | 鉴权 | 说明 |
|---|---|---|
| `GET /events` | 需要 | SSE，实时遥测帧 |
| `GET /api/status` | 可选 | 桥接状态；未配对时只返回 `{version, demo, status, urls, authRequired}` |
| `GET /api/hello?nonce=<8..64 字符>` | 免 | `{mfd:"starbox", version, proof}`，`proof = HMAC-SHA256(设备令牌, nonce)`，用于自动切换前验证桥接身份 |
| `POST /api/pair` | 免（限速） | `{"code":"251445"}` → `{ok:true, token:"<设备令牌>"}`；每 IP 60s 内 8 次失败后 429 |
| `GET /api/actions` | 需要 | 动作清单（45 s 缓存，191 个） |
| `POST /api/trigger` | 需要 | `{"action":"v_xxx","holdMs":0}` 下发动作 |
| `POST /api/session` | 需要 | `{"passphrase":"...","endpoint":"..."}`，空串 = 恢复本机配置 |
| `GET /api/ship-info` / `/api/ship-image` | 需要 | 舰船信息 / 俯视轮廓（FleetYards 图库） |
| `GET /app.apk` · `GET /StarBox.apk` | 免 | 直接读项目根目录 `StarBox.apk` |

## 11. 接手第一步建议

1. 读 `README.md`（版本历史）+ 本文。
2. 跑一次 `& 'D:\StarCitizen\StarBox\android\preview\preview.ps1' 2000 'D:\StarCitizen\StarBox\android\preview\out'`，看 `preview\out\*.png` 建立视觉印象。
3. 按 §7.2 的 v12 清单与 §7.4 的待验证项继续；每改一批就重新渲染预览核对，最后 `build.ps1` 出包并交付。
4. 交付时明确区分：已完成 / 已实现未验证 / 未实现。
