# StarBox 17.0.6Beta 小队远程信息共享 · 前端交付报告（Web / Android / HarmonyOS / 桌面 exe）

> 范围：`D:\StarCitizen\StarBox_17\StarBox17.0.6Beta`（17.0.6Beta 独立工作副本）。后端 / 传输 / 语音由子代理 A 完成，见 `docs/squad-backend-report.md`；协议见 `docs/squad-protocol.md`。

## 1. 结论

| 端 | 实现方式 | 状态 |
|---|---|---|
| Web / iOS PWA | `app/public/cockpit.js` 新增小队模块（Canvas 自绘 + `#sqInputs` 透明真实输入框叠层） | 完成，12 张无头截图人工核对 |
| Android 原生 | `CockpitView.java` 追加同几何 Canvas 小队屏 + 触摸/输入/PTT；`SquadState.java` 解析；`TelemetryClient.java` SSE + JSON API；`MainActivity.java` 回调接线 | 完成，`android/build.ps1` 编译、d8、签名通过（无设备可 adb 实测） |
| HarmonyOS | `harmony/entry/src/main/resources/rawfile/www` 与 `app/public` 全量镜像（MD5 一致） | 完成 |
| Windows `StarBox.exe` | `tools/build-desktop.ps1` 重建 `web.zip` + 单文件发布，内嵌新前端 | 完成（67,383,134 字节） |
| 多语言 | `Lang.java` 新增 `rows16()` 85 条 × 16 列，`python tools/gen-lang-js.py` 生成 `app/public/lang.js`（1029 行） | 完成，key 校验 0 缺失 |

## 2. 版式与视觉（遵守星盒既有设计语言）

- 入口：顶栏「设置」方块右侧新增同尺寸方块「小队」（三节点图标、底部 11sp「小队」、已加入时右上角成员数徽标、有队友倒地/阵亡/危险时红色描边呼吸）；星动栏左边界随设置+小队两枚方块右移 6，其余顶栏几何不变。
- 全屏小队屏与设置页同几何：`BG 248` 底、5 条斜线扫入、`brackets` 四角、左标题「小队」+ `SQUAD · STARBOX 17.0.6Beta`、居中 `StarBox` 标识、右上薄荷绿「返回」（`W-M-186-88, 24, 176×48`，与设置页退出按钮同位置同尺寸）。
- 颜色全部来自主题色板 `pal.bg/panel/panel2/line/line2/mint/cream/dim/dim2/hot/sky/red/orange/lime/yellow`（Android `C.*`），状态色：正常 lime、受损 orange、危险/倒地 red、阵亡 lighten(red)、离线 dim2、数据延迟 dim；离线 / 数据延迟整卡用 `saveLayerAlpha` 淡化到 140 / 200。
- 未加入（双栏同宽）：创建卡片（标题+`CREATE SQUAD`、说明、房间名输入、主按钮、三条说明）；加入卡片（标题+`JOIN SQUAD`、说明、房主地址、6 位小队码 / 或粘贴邀请码两列输入、错误提示行、主按钮、三条说明）。输入框在 Web 为透明真实 `<input>` 精确叠在 Canvas 字段上（`.sq-input` fixed 透明、无边框、光标与选择可用，键盘输入法/粘贴/自动填充正常）；Android 复用既有隐藏 `EditText` 通道（`inputField = sq_room / sq_host / sq_code / sq_invite`），`onInputRequested` 弹键盘、`setInputText` 实时过滤（小队码只留数字限 6 位、地址/邀请码去空白）、`commitInput` 回写。
- 已加入：顶部 62px 房间条（房名 + `roomId · 小队码 · 房主/队员 · LAN/直连/中继/本机 · n/8`；右侧按钮 124/118/132×40）；成员网格：1 人 1×1、2–4 人 2×2 大卡、5–8 人 2×4 紧凑卡；底部 88px 栏（左侧 PTT 状态 / 事件气泡 / 默认说明，右侧「语音告警 开/关」144×48 与「按住说话」320×64 大按钮；聆听态外发光呼吸 + 红点 + 「松开结束」）。
- 文字防溢出：所有长文本（房名、船名 · 船厂、量子跃迁、提示、错误、PTT 结果）走 `fitTxt / textCShrink / textMShrink`，按钮文字限制在按钮宽 −16/−18 内并自动缩字号；按钮采用「主文案居中 + 英文小字」或单行居中，无换行错位。
- 触控 / 鼠标：Web 用 Pointer Events + `setPointerCapture`，按下 PTT 即 `press`（不触发 click），松开 / `pointercancel` / `pointerleave` / 窗口失焦 / `visibilitychange=hidden` 均 `release`；Android 在 `onSquadTouch` 中同样处理 `DOWN/MOVE/UP/CANCEL`，并在 `Activity.onPause()` 调 `view.onAppPause()` 释放 PTT 与提交输入。Esc / 返回键先关小队屏（`isSquadOpen → closeSquad`），不离开房间。

## 3. 交互与后端对接

- 本地 REST：`GET /api/squad/state|invite`，`POST /api/squad/create|join|leave|rotate|kick`，`POST /api/voice/ptt {press|release}`，`POST /api/voice/speak`。Web 用 `baseFetch`（带 `X-MFD-Token`，join 超时 60s、create 14s、ptt press 7s / release 46s）；Android 用 `TelemetryClient.apiGet / apiPost`（apiPost 读取 4xx 错误流以解析 `{ok:false,error,hint}`），MainActivity 固定白名单路径并把 join 超时设为 34s。
- SSE：`/events` 的 `event: squad`（RoomSnapshot）与 `event: squad_event`。Web 在 `connectStream` 增加两个 `addEventListener`；Android `TelemetryClient.handle` 解析后主线程回调 `SquadState.parseRoom / parseEvent`。
- 失败文案：`room_full / bad_code / unreachable / p2p_failed / bad_request / squad_disabled` 与网络失败均有本地化中文提示；后端返回 `hint` 时优先显示 `hint`。join 按钮在请求期间显示「加入中…」并禁用重复提交。
- 邀请码刷新：创建成功后 3 秒再拉一次 `/api/squad/invite`（房主 STUN 探测完成后会把公网端点追加进邀请码）；「复制邀请码」复制 `SBX1-…` 全文（Web `navigator.clipboard` + textarea 回退；Android `ClipboardManager`）。
- 踢出：房主在成员卡点「踢出」→ 变红色「确认踢出？/ 确认」，4 秒内再点才真正 `POST /api/squad/kick`。
- 事件与语音：`member.downed/dead/respawn/low_hull/shield_break` 触发星盒内事件横幅（红/橙/绿，红色伴随震动），并在「语音告警」开启、星盒语音未静音、未连接预览时调用 `/api/voice/speak`；自己的事件不提示不播报；`member.kicked(self)` 与 `room.disbanded` 清空房间并提示。Web 额外遵守 `S.voice.settings.mute`；Android 通过 `squad_voice_alerts` 偏好持久化「语音告警」开关。
- 按住说话结果：`press` 返回失败或 `status != listening` 立即结束聆听态并显示可读错误；`release` 返回 `text / reply` 显示 14 秒（`“<原文>”` + `星声：<回复>`），失败显示 `message / hint` 12 秒。

## 4. 修改文件清单（前端）

- 新增：`android/java/com/scmfd/app/SquadState.java`、`docs/squad-frontend-report.md`、`docs/releases/17.0.6Beta.md`。
- Web：`app/public/cockpit.js`（squad 模块、顶栏入口、overlay 路由、指针、SSE、`__SBVM.squad*` 调试钩子）、`app/public/index.html`（`#sqInputs` 四个输入框、版本标识）、`app/public/style.css`（`.sq-input`）、`app/public/sw.js`（缓存 `starbox-web-v17.0.6beta`）、`app/public/lang.js`（生成）。
- Android：`CockpitView.java`（imports、Listener 6 个默认方法、squad 字段、layout 顶栏 `squadBtnR` + `layoutSquad()`、`rebuildHits` 小队分支、onDraw 小队层、`drawTopBand → drawSquadBtn`、`setInputText/commitInput` sq_ 分支、`onTouchEvent → onSquadTouch`、`fire → __squadopen / sq:*`、约 700 行小队绘制与交互方法）、`MainActivity.java`（6 个 Listener 实现 + `onSquadRoom/onSquadEvent`、剪贴板、偏好、返回键、`onPause`）、`TelemetryClient.java`、`Lang.java`（`rows16()`）。
- HarmonyOS：`harmony/entry/src/main/resources/rawfile/www/{cockpit.js,cockpit-data.js,index.html,lang.js,manifest.webmanifest,style.css,sw.js,icons}` 镜像同步。
- 构建产物：`StarBox.exe`、`StarBox.apk`、`StarBoxBridge.exe`、`desktop/StarBoxDesktop/Resources/web.zip`、`desktop/StarBoxBridge/runtime.zip`、`StarBox.zip`（最终打包）。
- 版本：Android `versionCode 55 / 17.0.6Beta`、`BuildInfo.VERSION`、Harmony `17000601`、桌面 / 桥接 `RuntimeStamp 17.0.6Beta`、`version.json`、`sw.js`、`index.html dtb-ver`、`runtime.version`。

## 5. 验证记录

- `node --check app/public/cockpit.js` 通过；`python tools/gen-lang-js.py` → `rows 1029 langs 16`；自写校验脚本：Web 小队 92 个 key 缺失 0、Android 小队相关 key 缺失 0、所有行 16 列非空。
- Web 无头 Chrome（1500×900，`--headless=new --force-device-scale-factor=1`）截图：`form / formerr / room4 / room8 / member4 / ptt / pttlisten / toast / main / room8_1280 / room4_1200`，人工检查无 UI 重叠、按钮文字居中无错位、输入值/占位与错误文案对齐、8 人紧凑卡仍可读；临时测试壳 `_sq_harness.html` 已移出 `app/public`（不随包发布）。
- 双 demo 桥接实测（`MFD_DEMO=1`、独立 `SB_STATE_DIR`、端口 19100/19110）：`GET /api/squad/state` 初始 `{ok:true,enabled:true,room:null}`；`POST /api/squad/create {"roomName":"测试小队"}` 返回 `role:"host"`、`SQ-XXXX`、6 位 `code`、`SBX1-…` 邀请码、`udpPort`；另一实例 `POST /api/squad/join {"host":"127.0.0.1:19100","code":"…"}` 返回 `role:"member", transport:"lan"`；随后两端 `state` 均为 `Fuyoo/host/local` + `Fuyoo/member/lan`，成员侧 `transport=lan`。
- Android：`android/build.ps1` 全流程通过（aapt2 → javac → d8 → zipalign → v2/v3 签名，`StarBox.apk` 529,191 字节）。**本机无 adb / 模拟器，未做真机截图与实机触控测试**；布局参数与已截图的 Web 版逐项一致（虚拟宽 ≥1500、高约 720，`M=14`）。
- 桌面：`tools/build-desktop.ps1` 成功（`StarBox.exe` 67,383,134 字节，`web.zip` 重新打包自最新 `app/public`）；`tools/make-bridge-runtime.ps1` 生成 `runtime.zip`（含 `app/squad-*.js`、`voice/runtime/site-packages` 与 `voice/models/base`），`dotnet publish desktop/StarBoxBridge/StarBoxBridge.csproj` 产出 `StarBoxBridge.exe` 并复制到根目录。

## 6. 已知限制 / 后续建议

- Android 原生小队屏未经真机目视验证：建议装机后重点看 4 人 / 8 人卡在 16:9 与 20:9 机型上的底部条留白、输入法弹出时字段是否被键盘遮挡（与既有游戏连接面板同一套隐藏 EditText 机制，行为一致）。
- 成员侧 `state.code` 为空串，房间条显示 `------`（房主侧显示真实 6 位小队码）；成员加入时已知小队码，如需显示可让后端在成员 state 回显（当前按后端设计不暴露）。
- 13 种小语种中，短标签（小队、房主、队员、船体、护盾、血量、状态词、按钮等约 50 条）已逐条翻译，长句提示暂用英文占位（按既定决策「非 zh/en 可先英文、繁中写繁体」），后续可补译。
- 邀请码加入最长 20 秒（UDP 打洞 + 中继），期间界面保持「加入中…」，请勿重复点击。
---

## 7. 调整轮（v2）前端变更摘要

- **顶栏**：Web `computeLayout` 改为 `sqx = lang右+6; sigW=64; sig={…, W-2M-sigW}; squad={sig.x-6-topH,…}; linkW=clamp(round((W-2M)*0.145),152,216); link={squad.x-6-linkW,…}; notif={sqx,…, link.x-6-sqx}`；`drawLinkBtn` 只画两行文字；新增 `drawSigBox`（信号条 + 状态点，命中共用 `K_LINK/__link`）；Android `layout()` 同几何（`sigR/squadBtnR/teleR/notifR`），K_LINK 同时命中 `sigR` 与 `teleR`。
- **Web 小队屏**（`cockpit.js`，已提交 `6adc905`）：`SQ_MEMBER_H=138 / SQ_MEMBER_GAP=10 / SQ_BAR_H=140`；`squadMemberBar/panel/chevron/offBadge/kickBtn/slider/radioBar`、`squadFx`、`squadAbnormalList`、`squadQuantumInfo`、`squadPanelMetrics`；滚动 `st.scroll/scrollTarget/scrollMax` + `S.hitDy` 命中偏移；二级面板高度动画（ease 16/22）；`sq:mem:<id>`、`sq:radio:off|vox|ptt|mic|spk`、`sq:radio:pttv`、`sq:slider:mic|spk`、`sq:alerts` 键。
- **Android 小队屏**（`CockpitView.java` + `SquadState.java` + `MainActivity.java` + `Lang.java`）：`SqRow/sqBuildRows/drawSquadMemberBar/drawSquadMemberPanel/drawSquadOffBadge/drawSquadMiniRing/drawSquadRadioBar/drawSquadSeg/drawSquadToggle/drawSquadVolume/drawSquadBars(nav)`；`onSquadTouch` 处理 PTT 按住 / 滑条拖动 / 拖动滚动（阈值 9px）/ 点按展开收起 / 面板踢出；`sqTrack` 记录每人 hp/shd/hull 与告警时戳；`squadUi.radio`（`SquadState.Radio`），`POST /api/squad/radio` 走 `MainActivity.onSquadApi("radio", …)`（白名单新增 `radio`）。
- **Android 语音气泡**：`vbLong`（ACTION_DOWN 命中 `K_RING_CENTER` 且 `ringAllowed()` 时 460ms 触发，移动 > 14px 或松手取消）、`vbBegin/vbEnd/onSquadPttResult`（走既有 `/api/voice/ptt`）、`drawVoiceBubble`（中心圈下方，宽 clamp(W·0.44, 420, 700)，listening 23 柱波形 / busy 三点 / result 文本+回复 / error 红标题）；绘制位置在 `drawRingMenu` 之后、覆盖层之前。
- **Android 编译**：`android/build.ps1` 通过，`StarBox.apk` 524.8 KB（v2+v3 签名）；无真机 / 模拟器，未做真机截图与触控实测。
- **多语言**：`Lang.java` rows16 追加 32 条（保持开启 / 保持开启中 / 对讲机 / 对讲机不可用 / 对讲机已关闭 / 对讲机未开启 / 按下说话 / 按住下方按钮说话 / 按住中心圈仍可语音识别 / … / 等待队友加入…），`python tools/gen-lang-js.py` → `rows 1061 langs 16`。
