# StarBox Android：PC Star-80 模型接入（Alpha 83 / v58 语音 UI）

日期：2026-12-31。范围：仅改动 `D:\sb83\star83\android` 与 `D:\sb83\work`，另复制 APK 到 `D:\sb83\exe_stage`。
未触碰 `D:\sb83\star83\tools`、`desktop`、`app`、`S\_work\star`、`_work\star80`、`D:\sbtrain`。
保留全部 v58 语音/唤醒/声纹/助手扩展包与官方 Alpha83 功能。

## 1. 改动文件

| 文件 | 改动 |
|---|---|
| `android/java/com/scmfd/app/BridgeAssistantClient.java` | 新增 `starStatus()` (GET `/api/assistant/star/status`, 5s)、`starInstall(part)` / `starUninstall(part)` (POST, 10s)、`starTranscribe(byte[] pcm16, boolean wantText)` (POST, 25s)；新增 `ResultCallback` + 静态 `async(Handler, ResultCallback, Callable<JSONObject>)`，后台线程调用并把结果 post 回主线程。 |
| `android/java/com/scmfd/app/VoiceCommandController.java` | `setAsrSource` 接受 `local`/`bridge`/`star`（旧值行为不变）。PTT 收尾与唤醒 `finishWakeCapture` 中：`star` 且 PCM ≥ 3200 采样 → `bridge.starTranscribe(bytes,true)`；`ok` 且 `actions` 非空 → 新监听回调 `onVcStarActions(text, actions, dur)`（唤醒走 `onWakeStarActions(wake, text, actions, dur)`），`onStarInfo(detail)` 输送调试行（动作/概率/耗时）；`ok` 且仅 `text` 非空 → 原 `onVcFinal`/唤醒文本流程；失败/异常 → `postNote("PC Star 识别失败，已用手机离线识别：" + msg)` 并回退已算出的本地流式 ASR 文本。本地流式识别、声纹校验（PTT vpMode≥2 / 唤醒 vpMode≥1）与预录音频逻辑不变。 |
| `android/java/com/scmfd/app/CockpitView.java` | 识别设置（tab 4）识别方式加第三项「PC Star 模型」；新增「PC Star 模型（80 指令）」区块与 `setStarStatus/setStarNote/setStarDetail/isRecogTabOpen`；`Listener` 新增默认回调 `onRecogSourceChanged(String)`、`onStarRefresh/onStarInstall/onStarUninstall`；新增 `onStarInfo/onVoiceCmdStarActions/onWakeStarActions` 及 `startStarActions/executeStarActions`（查 `VoiceCommandsData.COMMANDS` 得 label/confirm；全非确认按序直接执行；含确认项走现有二次确认，新增 `vcConfirmQueue` 支持多动作确认后顺序执行；调试/预览/未连接/不可用/限速语义沿用原 `executeVoiceAction`）；`setSettingsTab(4)`/`__setopen`(tab4) 触发 `onStarRefresh`。 |
| `android/java/com/scmfd/app/MainActivity.java` | 状态 `starCoreInstalled/starAsrInstalled/starDownActive/starDownloadText/starGateTicks/starStatusInFlight`；`wakeGateTask` 每 tick 按频率轮询 star 状态（下载中 1s / 识别设置页 5s / 其余 15s；配对令牌变化与 `onResume` 也立刻刷新）；`applyStarStatus` 解析 core/asr/download/lastError 并 `view.setStarStatus(...)`（主线程）；`onStarRefresh/onStarInstall/onStarUninstall` 后台调用 + 主线程 note；`onRecogSourceChanged(String)` 持久化 `vc_asr_source`；`onCreate` 恢复 `vc_asr_source`（非法值回落 local）并延后首刷 star 状态；监听 `onVcStarActions/onWakeStarActions/onStarInfo` 转发给 view；卸载核心后若识别方式为 star 自动回退 local。 |

## 2. UI 布局与热区（识别设置 tab 4）

- 识别方式一行：`手机离线` (local) / `语音助手扩展包` (bridge) / `PC Star 模型` (star) / `检测` / `安装扩展包|卸载扩展包`。
  热区：`__vc:r:source:local|bridge|star`，`__vc:r:check`，`__vc:r:install`。旧 `bridge` 文案由「语音助手扩展包（电脑）」缩为「语音助手扩展包」以适配 5 控件。
- 新区块位于「语音助手扩展包 · 调整」之后、「语音唤醒」之前，标题「PC Star 模型（80 指令）」，高度 152（`layoutRecogTab` `y += 152`，`recogContentH` 自动增加，滚动/热区 `-settingsScroll` 沿用现有机制）：
  - 状态行1：`核心模型：已安装 · 80 动作 [· v<version>] [· x.xMB]` / `核心模型：未安装（下载约 18 MB）`；
  - 状态行2：`文本 ASR 包：已安装（Paraformer-zh）` / `文本 ASR 包：未安装（不显示识别文字）`；
  - 进度/提示行：`正在下载 <currentPart> 47% (12.3/25.0MB)`、`下载失败：…`、`上次错误：…` 或操作 note；
  - 按钮：`安装核心`(`__vc:r:star_install_core` → part=core)、`安装文本 ASR 包（显示文字，约 300MB）`(`__vc:r:star_install_asr` → asr)、`全部安装`(`__vc:r:star_install_all` → all)、`卸载`(`__vc:r:star_uninstall` → all)。下载 `active` 时按钮置灰且点击被忽略；安装/卸载由主线程回调显示 note/notify。
- 语音结果：PTT/Wake Star 动作结果写 `vcRaw`（有 ASR 文字显示文字，否则显示动作标签）、`vcMatchedLabel/Action`（`[star]`）、结果卡 `Star: 标签 (+ 标签) (ids)`，唤醒同时闪显胶囊 `wakeFlash`；调试日志追加 `Star <ms>ms: 标签（概率）… · 文本`（`onStarInfo`）与 `语音 Star「…」→ 标签 (ids)`。

## 3. 桥接 API 调用

- `GET /api/assistant/star/status`（5s）：`core.installed/actionCount/version/bytes`、`asr.installed`、`download.{active,currentPart,part,percent,received,total,error,done}`、`lastError`。鉴权沿用 `Authorization: Bearer` + `X-Device-Token` + `X-MFD-Token`。
- `POST /api/assistant/star/install` `{"part":"core"|"asr"|"all"}`（10s，立即返回；随后轮询 status）。
- `POST /api/assistant/star/uninstall` `{"part":"all"}`（10s）。
- `POST /api/assistant/star/transcribe` `{"pcm": base64 PCM16 16k mono, "wantText": true}`（25s；`actions` 直接用于执行，`text` 可为空；失败 `message/error` 进 note 并回退手机离线识别）。

## 4. 构建与验证

命令（Git Bash，env 同 Phase 1/2：`SC_JDK/SC_SDK/JAVA_HOME` 指向 `S\_toolchain\jdk\jdk-17`、`S\_toolchain\sdk`，JDK bin 在 PATH）：

```
powershell -NoProfile -ExecutionPolicy Bypass -File 'D:\sb83\star83\android\build-voice.ps1' `
    -WorkDir 'D:\sb83\work' -Keystore "<S>\_signing\starbox17-release.keystore"
```

- 编译：仅 deprecation note，无错误；`-CompileOnly` 通过。
- 单元测试（JDK 17）：`WakeWordsTest pass=27 fail=0`；`VoiceCommandMatcherTest pass=57 fail=0`（aliases 213, bad 0）。
- APK：`D:\sb83\work\out\StarBox.apk`（copy `StarBox-17.0.6-Alpha1261231_4.apk`），121,960,801 bytes（116.31 MB）
  - sha256 `21f0864c68733d27a4499164bac9b7482a813af12e8cd249fbf6b8abbc5585a5`
  - 已复制：`D:\sb83\exe_stage\StarBox-17.0.6-Alpha1261231_4.apk`（sha256 相同；未改动 work/out）。
- badging：`com.fuyoo.starbox versionCode='84' versionName='17.0.6-Alpha1261231_4'`，minSdk 24 / target 34。
- `zipalign -c -p 4` OK；签名 v2/v3 true（v1 在 minSdk 24 验证中跳过，v4 false），证书 DN `CN=FUYOO StarBox, O=StarBox, C=CN`，SHA-256 `045a57a97eaac8368abbcfe774dd315046f6ea804501ad47cf238194a360d87c`（与 v58 一致）。
- APK 内容：`assets/asr/**` 12 个文件全部 STORED；`assets/locations.json`、`assets/manifest-test-public.pem`；4 个 `.so`（arm64-v8a + armeabi-v7a，onnxruntime + sherpa-onnx-jni）；单 `classes.dex`。
- dex 反编译确认新符号存在：`BridgeAssistantClient.starStatus/starInstall/starUninstall/starTranscribe`、`VoiceCommandController.starTranscribe/StarResult`、`VoiceCommandController$Listener.onVcStarActions/onWakeStarActions/onStarInfo`、`CockpitView.isRecogTabOpen/onWakeStarActions/onVoiceCmdStarActions/setStarStatus/executeStarActions`、`MainActivity.applyStarStatus`，以及字符串 `__vc:r:star_install_core|asr|all`、`__vc:r:star_uninstall`、`PC Star 模型（80 指令）` 等。

## 5. 已知风险 / TODO

- **未在真机/模拟器运行**：本机无 AVD；新 UI 区块在最小虚拟宽度 1500 下的排版、长按钮文案「安装文本 ASR 包（显示文字，约 300MB）」缩字效果、滚动与点击位置未目视验证（代码按现有 `layoutRecogTab`/`drawRecogTab` 累加高度对齐，热区随 `-settingsScroll` 位移）。
- **结果卡概率**：动作概率/耗时目前只进调试日志（`onStarInfo`），结果卡显示 `Star: 标签 (action_id)`，未把概率拼进结果卡文案（`onVcStarActions` 三参签名按需求固定）。
- **多动作确认**：含 confirm=1 的多动作会整组进入现有二次确认（`vcConfirmPending` + 新增 `vcConfirmQueue`），确认后按序执行；若用手机离线文本说“确认”走原 matcher 确认路径同样会执行整组队列。单动作仍走原 `executeVoiceAction`。限速沿用 1200ms 批次门限；被跳过的不可用动作会在结果/日志标注。
- **文本 ASR 语义**：`wantText:true` 时后端按已装包降级（仅 core → 只回动作、`text` 为空）；`asr` 包未配置时安装返回 `pack_unavailable`，UI 显示中文提示。ASR 文字仅用于显示/日志，动作执行不依赖文字匹配。
- **轮询频率**：下载中 1s、识别设置页 5s、其余 15s（前台且已配对令牌非空）；后台不轮询。若桥接不可达，单次请求最长约 4s connect + 5s read（后台线程，不阻塞主线程，`starStatusInFlight` 去重）。
- **卸载行为**：单一「卸载」按钮发送 `part=all`；核心卸载后若识别方式为 star 自动回落 local（扩展包 bridge 卸载回退逻辑保持不变）。
- **未改动**：`AndroidManifest`/`BuildInfo`/`build-voice.ps1`/assets/voice-commands 词表；`tools/` 与 `desktop/` 打包侧（另一 agent 负责）。
