# StarBridge.exe 自定义语音构建打包说明（17.0.6-Alpha1261231_4 / build 84）

基于官方 Alpha 83 源码工作副本 `D:\sb83\star83`，把语音助手（v58 移植）与 Star-80 模型管理代码打入
`StarBridge.exe` 的内嵌 `runtime.zip`，并使用本项目自签名的 `StarBox.apk`（versionCode 84）。
官方构建脚本 `tools/bundle.py` / `tools/release.py` 保持原样，自定义构建走新增的 `tools/bundle_voice.py`。

## 1. 已修改的文件

| 文件 | 修改 |
| --- | --- |
| `D:\sb83\star83\version.json` | `version`/`tag` → `17.0.6-Alpha1261231_4`，`build`/`prerelease.revision` → 84；Android `versionCode` 84、`signingCertificateSha256` = `045a57a97eaac8368abbcfe774dd315046f6ea804501ad47cf238194a360d87c`（用 `keytool`/`apksigner` 从 APK 读出，与 v58 自签证书一致）；Harmony 条目同步为 `170006084`/`17.0.6.84`（仅清单一致，harmony 源目录未重建）；`notes` 更新为构建 84 自定义语音构建说明。channel/test、protocol/minProtocol 2、oldSharedKeys false、updatePublicKeySha256 等未变。 |
| `D:\sb83\star83\desktop\Shared\RuntimeFiles.cs` | `Version` → `17.0.6-Alpha1261231_4`，`Build` → 84；新增 `CustomVoiceBuild = true`；`VerifyEmbedded` 对自定义构建跳过 `web-manifest.json` 的 RSA 签名校验和与程序版本的严格相等校验，只保留：清单 schema=1/product=StarBox-Web、channel=test、protocol=2、`build <= Build`、`version <= Version`（`SecureUpdate.Compare`）、清单内每个网页文件的大小+SHA-256 校验、未登记文件检查。`version.json` 的 `CheckBuild` 仍严格匹配 `17.0.6-Alpha1261231_4`/84/test/protocol 2。`MinimumCompatibleVersion/Build` 保持 65 不变。 |
| `D:\sb83\star83\desktop\StarBoxBridge\StarBoxBridge.csproj` | `InformationalVersion` → `17.0.6-Alpha1261231_4`，`FileVersion` → `17.0.6.84`（`Version` 仍为 `17.0.6`）。 |
| `D:\sb83\star83\desktop\StarBoxDesktop\StarBoxDesktop.csproj` | 仅同步 `InformationalVersion`/`FileVersion` 为 `_4`/`17.0.6.84`，与共享 `RuntimeFiles.cs` 保持一致；未构建 StarBoxDesktop。 |
| `D:\sb83\star83\desktop\StarBoxBridge\Program.cs` | `RunUpdateFlowAsync` 在 `CustomVoiceBuild` 时直接显示「自定义构建 / NO AUTO UPDATE」与提示，不查询 GitHub 官方发布（界面上的「检测新版本」原本也只检查不下载）。 |
| `D:\sb83\star83\app\update-source.js` | 自定义构建更新源补丁：`check()` 不发起任何网络请求，直接返回 `{ok:false,current,error:'自定义语音构建不提供官方自动更新，请到发布页手动更新'}`；`serve('StarBox.apk')` 直接读取并下发内置 `StarBox.apk`（校验大小与 ZIP 魔数 `PK\x03\x04`，`Content-Type: application/vnd.android.package-archive`、`Content-Disposition`、`no-store`），不再比对官方清单；`serve('starbox-update.json')`/`serve('starbox-update.json.sig')` 返回 404；`checkManifest`/`comparable`/`newer`/`limited`/`PRODUCTS` 等纯函数原样保留并导出。 |
| `D:\sb83\star83\tools\bundle_voice.py`（新增） | 自定义 runtime 打包脚本，见第 2 节。 |
| `D:\sb83\star83\tools\make-bridge-runtime-voice.ps1`（新增） | 一键调用 `bundle_voice.py`，可选 `-Publish` 调用 `dotnet publish` 并复制 `StarBridge.exe`。 |

未改动：`android/`、`app/server.js`、`app/voice-assistant/**`、`app/public/**`、其它代理目录。
`app/server.js` 源码仍是官方 `17.0.6-Alpha1261231_3` / `BUILD=83`；打包时由 `bundle_voice.py` 在临时目录生成副本并把
`const VERSION = '...'`、`const BUILD=...` 替换为 `version.json` 的值（当前 `_4`/84）后再写入 zip，源文件不动。

## 2. tools/bundle_voice.py 行为

- 不调用官方 `verify_signed(apk)`、不调用 `check_panel()`（官方 `web-manifest.json` 仍为 v83 签名，无法重签）。
- `--apk`：可传目录（取目录下 `StarBox.apk`）或直接传 APK 文件路径；校验 ZIP 魔数、大小 1KB–256MB、`archive.testzip()`、含 `AndroidManifest.xml`/`classes.dex`，打印 APK 大小与 SHA-256。打包结束会回读 zip 内 `StarBox.apk` 摘要，若打包期间 APK 被其它进程改写则报错（防止并发重建写入残缺包）。
- 官方 `starbox-update.json` + `.sig`：若 APK 目录没有，则从 `--official-runtime-zip` 指定的官方 runtime.zip 原样提取；本构建取自
  `C:\Users\mayih\AppData\Roaming\com.qodercn.app.stable\remote-control\sessions\15edb4d56a28ddf7814f228e3f41087d\a679746afde42112dec79f0d\_work\new_bridge\runtime.zip`（该 zip 实际是官方 build 82 的 runtime，因此这两份文件是官方签名 build 82 的清单/签名；仅用于满足 `RuntimeFiles` 必需文件检查，运行时 `serve` 返回 404，不会被使用）。
- 文件集合与官方 `runtime()` 相同：`APP_FILES`（`app/update-source.js` 为修改后的版本；`app/server.js` 为临时补丁副本）、`app/public`（原样官方 v83 文件，哈希仍与 `web-manifest.json` 一致）、`app/node_modules`、`proto`、`voice/engine`、`voice/runtime/python`、`app/ship-images`、`voice/starvoice_worker.py`、`version.json`、`LICENSE`、`Sound.wav`、`reports/data-sources.md`、`reports/dependency-lock.json`、`StarBox.apk`、`starbox-update.json(.sig)`、`node/node.exe`（按 `version.json` 的 `nodeSha256` 校验）、`node/LICENSE`（按 `nodeLicenseSha256` 校验）。
- `app/voice-assistant`：递归加入全部运行文件，排除目录 `star/`、`__pycache__`、`.cache`、`vendor`、`voiceprints`、`logs` 等，排除文件 `state.json`、`config.json`、`assistant.json`、`voiceprint.json`、`.env*`、隐藏文件、`.pyc/.pyo/.log/.tmp/.bak/.wav/.pem/.key/...`；要求必需 10 个文件全部存在：`manager.js`、`asr_worker.py`、`speaker_worker.py`、`llm_client.js`、`config.default.json`、`star_runtime.py`、`star_worker.py`、`asr_lite_worker.py`、`star_pack_extract.py`、`star_packs.json`（本构建共打入 10 个）。
- 输出：`--out\runtime.zip`（固定时间戳、确定性写入），并原子复制到 `desktop\StarBoxBridge\runtime.zip` 供 dotnet 内嵌（`--no-embed` 可关闭）。

## 3. 本次构建产物

| 产物 | 大小（字节） | SHA-256 |
| --- | --- | --- |
| `D:\sb83\exe\runtime.zip` | 203,815,415 | `bc75ea33f7e841c81aef6531520d009a88a38c2ff12d190a12974d618d902ba1` |
| `D:\sb83\star83\desktop\StarBoxBridge\runtime.zip`（同上，内嵌副本） | 203,815,415 | `bc75ea33f7e841c81aef6531520d009a88a38c2ff12d190a12974d618d902ba1` |
| `D:\sb83\exe\StarBridge.exe` | 270,511,684 | `3e2f91b758dd7e07b80e93af2ddd579daed0f806213c73ee52b7c70e60822c24` |
| `D:\sb83\exe\publish\StarBridge.exe`（同 exe） | 270,511,684 | 同上 |
| 内嵌 `StarBox.apk`（打包时取自 `D:\sb83\work\out\StarBox.apk`） | 121,960,801 | `21f0864c68733d27a4499164bac9b7482a813af12e8cd249fbf6b8abbc5585a5` |

- `runtime.zip` 共 4,075 个文件；APK badging：`com.fuyoo.starbox` versionCode 84 / versionName `17.0.6-Alpha1261231_4`，签名证书 SHA-256 `045a57a9…60d87c`。
- `StarBridge.exe` 版本信息：`FileVersion 17.0.6.84`、`ProductVersion 17.0.6-Alpha1261231_4`、`OriginalFilename StarBridge.dll`（单文件自包含 win-x64，未签名）。
- 工具链：系统 `C:\Program Files\dotnet` 仅有损坏的 10.0.200-preview SDK（缺少 `dotnet.dll`）；已下载官方 .NET SDK 8.0.404 到 `D:\dotnet8`（`D:\dotnet8\dotnet.exe`）。首次 publish 通过 NuGet 还原了 win-x64 运行时包（缓存在用户 NuGet 缓存与 `D:\dotnet8` 内）。

## 4. 启动测试证据（隔离 profile + probe 模式）

命令：`STARBOX_PROFILE_HOME=D:\sb83\exe\profile SB_TEST_PORT=18788 STARBOX_PROBE=1 D:\sb83\exe\StarBridge.exe`

- `profile\StarBox\probe.jsonl`：`cache-opening` → `cache-embedded-verified`（4075 个文件，370ms，通过内嵌校验）→ `cache-extracting` → `cache-extracted`（约 12.2s）→ `node-started` → `ready`（stamp `bc75ea33…ba1`，port 18788）→ `node-status-ready`。`profile\StarBox\bridge.png` 已生成（167,919 字节）。
- `GET /api/health` → `{"ok":true,"mfd":"starbox","version":"17.0.6-Alpha1261231_4","build":84,"protocol":2}`
- `GET /api/status` → `version 17.0.6-Alpha1261231_4`、`build 84`、`protocol 2`、`demo true`、`runtimeStamp bc75ea33…ba1`、`trustReady true`、`authRequired true`。
- `GET /api/assistant/star/status`（无设备令牌）→ `401 {"ok":false,"error":"请先在电脑上同意配对","authRequired":true}`（`/api/assistant/*` 在 `server.js` 中位于设备鉴权之后，未改 `server.js`）。
- `GET /api/update` 与 `GET /api/bridge-update-check` → `503 {"ok":false,"current":"17.0.6-Alpha1261231_4","error":"自定义语音构建不提供官方自动更新，请到发布页手动更新"}`。
- `GET /updates/starbox-update.json`、`/updates/starbox-update.json.sig` → `404`。
- `GET /app.apk` → `200`，`Content-Type: application/vnd.android.package-archive`，`Content-Length: 121960801`，流式下载 SHA-256 = `21f0864c…85a5`，与 `D:\sb83\work\out\StarBox.apk` 一致。
- 解压目录：`D:\sb83\exe\profile\StarBox\runtimes\bc75ea33f7e841c81aef6531520d009a88a38c2ff12d190a12974d618d902ba1\`，其中 `app/voice-assistant` 为上述 10 个文件，无 `star/` 目录、无 `__pycache__`、无 `state.json/config.json/assistant.json/voiceprints/vendor`。
- 结束：写入 `profile\StarBox\stop` 后 exe 正常退出（exit code 0），node 子进程同时退出，18788 端口释放。
- 另做过一次直接解压 `runtime.zip` 后用内嵌 `node\node.exe app/server.js --demo`（PORT=18788，同环境）的测试：`/api/health`、`/api/status`、`/api/assistant/star/status`、`/api/update`、`/app.apk` 结果与上一致（该临时目录已删除）。

## 5. 重新构建命令（最终 APK / star_packs.json 更新后）

`D:\sb83\work\out\StarBox.apk` 可能被其它代理再次重建（同版本 vc84）。APK 或 `app\voice-assistant\star_packs.json` 更新后按下面步骤重打包即可（`star_packs.json` 每次打包直接从源目录读取）：

```powershell
# 1) 重新生成 runtime.zip 并自动复制到 desktop\StarBoxBridge\runtime.zip；-Publish 同时发布 exe
powershell -NoProfile -ExecutionPolicy Bypass -File D:\sb83\star83\tools\make-bridge-runtime-voice.ps1 `
  -Apk D:\sb83\work\out -Out D:\sb83\exe -DotNet D:\dotnet8\dotnet.exe -Publish
```

等价的显式命令：

```powershell
cd D:\sb83\star83
& D:\sb83\star83\voice\runtime\python\python.exe -B -X utf8 tools\bundle_voice.py `
  --packages D:\sb83\star83\packages --apk D:\sb83\work\out --out D:\sb83\exe `
  --official-runtime-zip C:\Users\mayih\AppData\Roaming\com.qodercn.app.stable\remote-control\sessions\15edb4d56a28ddf7814f228e3f41087d\a679746afde42112dec79f0d\_work\new_bridge\runtime.zip

$env:DOTNET_ROOT='D:\dotnet8'
& D:\dotnet8\dotnet.exe publish desktop\StarBoxBridge\StarBoxBridge.csproj -c Release -o D:\sb83\exe\publish `
  -p:NuGetAudit=false --ignore-failed-sources -p:UseSharedCompilation=false
Copy-Item D:\sb83\exe\publish\StarBridge.exe D:\sb83\exe\StarBridge.exe -Force
```

重新测试（隔离 profile，新 runtime 摘要会自动解压到新目录）：

```powershell
Remove-Item -Recurse -Force D:\sb83\exe\profile -ErrorAction SilentlyContinue
$env:STARBOX_PROFILE_HOME='D:\sb83\exe\profile'; $env:SB_TEST_PORT='18788'; $env:STARBOX_PROBE='1'
Start-Process D:\sb83\exe\StarBridge.exe
Invoke-RestMethod http://127.0.0.1:18788/api/health
# 结束：New-Item D:\sb83\exe\profile\StarBox\stop -ItemType File -Force
```

注意：每次重打包 `runtime.zip` 的 SHA 都会变（内嵌 APK 变化），因此**必须重新 publish exe**；旧的 `profile\StarBox\runtimes\<旧sha>` 可保留也可删除。

## 6. 注意事项 / 已知限制

- `app/public` 仍是官方 v83 签名网页：`web-manifest.json(.sig)` 为官方 v83 密钥签名，自定义构建无法重签，`RuntimeFiles.VerifyEmbedded` 已按上文放宽（跳过签名与版本相等，仍校验所有网页文件哈希与未登记文件）；面板 UI 中 `cockpit.js`/`index.html` 显示的版本号仍是 `17.0.6-Alpha1261231_3`（未改 `app/public`，否则哈希与清单不符）。
- `version.json` 的 Android/Harmony 条目为构建 84，但 Harmony 源目录（`harmony/`）仍为 v83，本次未重建 Harmony；`tools/check_inputs.py`/`release.py` 的官方校验（APK 官方签名、`web-host` 版本、`app/server.js` 源码版本 _3/83、harmony 资源哈希）**不适用于**本自定义构建，不应直接运行官方 release 流程；若要运行需由对应文件所有者把版本统一到 84 并重签清单（无官方私钥，故仍不可行）。
- 更新行为：内嵌 `update-source.js` 已禁用 `/api/update`、`/api/bridge-update-check` 与官方清单/签名下发；`/app.apk`、`/StarBox.apk`、`/StarBoxV.apk` 始终返回内置自签名 APK。桌面桥「检测新版本」按钮改为不联网提示。`tests/bridge-assets.js`、`tests/update-source.cjs` 中依赖官方更新清单/检查行为的旧验收用例按设计不再通过。
- Android 端 `UpdateChecker` 仍为官方/既有实现（不在本次范围，由 APK/安卓负责人处理），可能仍会查询 GitHub 官方发布；如需彻底禁止官方更新提示需在 Android 侧另行修改。
- `runtime.zip` 内的 `starbox-update.json` 是官方 build 82 的签名清单（来源见第 2 节），仅作必需文件占位；`app/update-source.js` 对其返回 404，`Program.cs`/`SecureUpdate` 的待完成更新状态处理保留不变（没有待更新标记时不会触发）。
- `StarBoxDesktop`（`StarBox.exe`，WebView2 Web 面板）未构建；共享的 `RuntimeFiles.cs` 与 `StarBoxDesktop.csproj` 已同步版本号，但 `desktop\StarBoxDesktop\Resources\web.zip` 未生成，后续构建同样会受官方 web-manifest 签名限制（自定义构建已放宽该检查）。
- `app/voice-assistant/star_packs.json` 当前仅含 `core` 包（`star80-core.zip`，sha `ed055193…ea01`，version `20261231`），`asr` 包信息为空；模型包本身不打入 runtime（运行时按需下载/解压到 `app/voice-assistant/star/`），打包脚本会排除 `star/`。
- `D:\sb83\exe\profile` 为本次测试证据（含 `probe.jsonl`、`bridge.png`、解压后的 runtime），分发前请删除。`D:\sb83\star83\desktop\StarBoxBridge\bin`、`obj` 为 dotnet 构建中间产物，可清理。
- 构建机网络：首次 `dotnet publish` 需要访问 NuGet 还原 win-x64 运行时包；`D:\dotnet8` 为本次下载的 .NET 8 SDK，保留供后续重打包。
