# StarBox Alpha 83 桥接：v58 语音助手 + Star-80 模型接入

日期：2026-12-31。范围：仅改动 `D:\sb83\star83\app`（`server.js`、新增 `app/voice-assistant/*`）；测试脚本在 `D:\sb83\bridge-tests`。
未触碰 `android/`、`desktop/`、`tools/`、`S\_work\*`、`D:\sbtrain`。官方 `/api/voice/*`（星声 TTS）与 `/api/squad/*` 行为保持不变。

## 1. 改动文件

新增/复制到 `D:\sb83\star83\app\voice-assistant\`：

| 文件 | 说明 |
|---|---|
| `manager.js` | 由 v58 `manager.js` 移植并扩展：保留旧扩展包（faster-whisper / LLM 纠错 / 电脑模型 / 声纹）全部接口，新增 Star-80 包管理、下载校验解包、常驻 worker 推理与转写 |
| `asr_worker.py` | v58 原样复制（faster-whisper，读 `voice/models`；新运行环境无此模型时优雅报错 `asr_failed` 503 / 安装前缀检查 `missing_prereq`） |
| `speaker_worker.py` | v58 原样复制（声纹 CAM++，缺 `voice/models/speaker` 时 `speaker_unavailable` 503） |
| `llm_client.js` | v58 原样复制 |
| `config.default.json` | v58 原样复制 |
| `star_runtime.py` | 自 `S\_work\star80\integration` 原样复制 |
| `star_worker.py` | 同上（80 动作常驻 worker） |
| `asr_lite_worker.py` | 同上（文本包 Paraformer-zh worker） |
| `star_pack_extract.py` | 新增：纯 stdlib zip 解包助手（zip-slip / 符号链接 / 绝对路径 / `..` / 总量 2 GiB 防护），由 runtime python 调用 |
| `star_packs.json` | 新增占位清单：`core` 指向测试包（`star80-core.zip`, sha256 `ed0551…ea01`, size 18791813, version `20261231`）；`asr` 为占位空值（`sha256:""`, `size:0`，安装时返回 `pack_unavailable`，待真实包发布后填值） |

修改 `D:\sb83\star83\app\server.js`（仅 4 处）：
- L46：`const voiceAssistant = require('./voice-assistant/manager');`
- L733-737：在 `if(!device)return 401` 鉴权门禁与 `syncUpdateState()` POST 门禁之后挂载：
  ```js
  if(p.startsWith('/api/assistant/')){
    if(syncUpdateState())return sendJson(res,{ok:false,status:'STALE',updating:true,error:'星桥正在更新'},503);
    return voiceAssistant.handle(req,res,p,u,sendJson);
  }
  ```
- L897：`shutdown()` 内 `try{voiceAssistant.shutdown();}catch{}`（在 `voice.shutdown()` 之前）
- L903：`process.on('exit', ...)` 同时尝试 `voiceAssistant.shutdown()`

v58 路径适配：
- `PYTHON = <core>/voice/runtime/python/python.exe`（存在，3.13.12）；测试可用 `SB_STAR_PYTHON` 覆盖。
- `SITE_PKGS` 改为 Alpha 83 实际路径 `voice/runtime/python/Lib/site-packages`（含 numpy 2.5.5；无 onnxruntime/sherpa/faster-whisper）。
- `voice/models` 在新包不存在：`scanModels()` 返回 `[]`，旧 `/api/assistant/status` 正常返回，`prereq.fasterWhisper=false`、`prereq.models=[]`，旧 install 返回 `409 missing_prereq`（不阻塞）。
- 旧 `/api/assistant/uninstall` 只清 v58 文件，不删除 `star/` 目录（Star 走独立卸载接口）。

## 2. 状态目录与包布局

```
<core>/app/voice-assistant/
  manager.js star_worker.py star_runtime.py asr_lite_worker.py asr_worker.py speaker_worker.py
  star_pack_extract.py star_packs.json llm_client.js config.default.json
  star/                         # 可用 SB_STAR_HOME 覆盖（测试用）
    exported/                   # core 包：star_command_action.onnx / .int8.onnx / star_command_action_meta.json
    asr/                        # asr 包：paraformer-zh/{model.int8.onnx,tokens.txt}，可选 punct-zh/model.int8.onnx
    vendor/                     # core 包自带 onnxruntime（~46MB 解包）；asr 包 sherpa_onnx 2.0.4 也放这里（按子项合并）
    state.json                  # {"core":{installed,installedAt,version,actionCount,bytes,sha256},"asr":{...}}
    .tmp/                       # 下载 .part 与解包临时目录，任务结束/失败即清理
```

zip 包根目录约定：`exported/**`（core）、`asr/**`（asr）、`vendor/**`（按子目录合并进 `star/vendor/<child>`，先改名旧目录再改名新目录、失败回滚；`exported`/`asr` 整目录原子替换）。`pack.json` 等其它根文件忽略。

### 清单 `star_packs.json` 与来源解析
```json
{ "schema": 1, "packs": { "core": { "file": "star80-core.zip", "sha256": "<64 hex>", "size": 18791813, "version": "20261231" },
                          "asr":  { "file": "star80-asr.zip",  "sha256": "", "size": 0, "version": "" } } }
```
- 若设置 `SB_STAR_PACK_DIR`：该目录下的 `packs.json`（若有）按条目覆盖/补充 `star_packs.json`；若目录内存在 `file` 则本地复制（同样做 size+sha256 校验），不发起网络请求；本地缺文件且未配 URL 时返回 `409 pack_unavailable`。
- 否则/本地无文件时走 URL：`body.baseUrl` > `SB_STAR_PACK_BASE_URL`（http/https，自动补 `/`），最终 URL = `base + file`。未配任何来源返回 `409 pack_unavailable`（`no_source`）。
- 环境变量：`SB_STAR_PACK_BASE_URL`、`SB_STAR_PACK_DIR`、`SB_STAR_PYTHON`（测试覆盖 python）、`SB_STAR_HOME`（覆盖 `star/` 目录，测试隔离用）。
- worker spawn 环境：`PYTHONUTF8=1 PYTHONIOENCODING=utf-8 PYTHONUNBUFFERED=1 PYTHONDONTWRITEBYTECODE=1 SB_CORE_DIR=<core> SB_STAR_MODEL_DIR=<star>/exported SB_STAR_ASR_DIR=<star>/asr PYTHONPATH=<star>/vendor`、`HF_HUB_OFFLINE=1`。

### 安装流程（后台任务，同步返回 200）
1. 参数/前置检查（`bad_part` 400、`busy` 409、无 python `missing_prereq` 409、包未配置/无来源 `pack_unavailable` 409、已装 `already:true` 200）。
2. `download` 进度对象：`{part, active, currentPart, file, received, total, percent, error, done, startedAt, finishedAt, finishedParts}`（`part` 为请求的 `core|asr|all`，`currentPart` 为当前下载的包名）。
3. 复制/HTTP 下载（http/https，跟随最多 6 次重定向，`content-length` 或清单 size 作为 total）到 `.tmp/<file>.part`。
4. 校验 size 与 sha256（不一致 -> 记录中文错误 `包校验失败…`/`包大小校验失败…`，清理 `.part` 与解包目录，不落盘）。
5. `python -I star_pack_extract.py <zip> <tmp/x-…>` 解包；校验内容（core：meta 合法、`action_ids` 长度 80、`mel_stats.mean/std`、存在 onnx；asr：`paraformer-zh/model.int8.onnx` + `tokens.txt`）。
6. 停对应 worker（`stopWorker(starW/asrLiteW)` 等进程退出，最多 1.5s），原子提交目录，写 `state.json`，清理临时文件，后台预热 worker。
7. 失败：`download.active=false, done=false, error=<msg>`，`lastError` 同步记录；不残留临时文件。下载进行中 `install`/`uninstall` 返回 `409 busy`。

## 3. HTTP 接口契约（均需设备鉴权：`Authorization: Bearer <token>` 或 `X-MFD-Token`；未配对 401；`syncUpdateState()` 期间 503 STALE）

旧 v58 接口（行为保持不变）：`GET /api/assistant/status`、`GET /api/assistant/voiceprint/status`、`POST /api/assistant/install|uninstall|config|test|models/download|transcribe|voiceprint/enroll|verify|delete`。
说明：旧接口在未安装 v58 扩展包时（除 status / star 接口外）仍返回 `409 not_installed`。

Star-80 接口（独立于旧扩展包安装状态）：

### `GET /api/assistant/star/status`（200）
```json
{"ok":true,"version":1,
 "core":{"installed":true,"ready":true,"actionCount":80,"precision":"int8","modelDir":"...\\star\\exported",
         "files":["export_report.json","star_command_action.int8.onnx","star_command_action.onnx","star_command_action_meta.json"],
         "bytes":2285600,"workerReady":true,"peakRssMB":0,"version":"20261231","installedAt":1798731725963},
 "asr":{"installed":false,"ready":false,"model":"paraformer-zh","punct":false,"modelDir":"...\\star\\asr",
        "modelBytes":0,"punctBytes":0,"tokensBytes":0,"workerReady":false,"peakRssMB":0,"version":"","installedAt":0},
 "runtime":{"python":true,"pythonPath":"...\\voice\\runtime\\python\\python.exe","numpy":true,"onnxruntime":true,
            "sherpaOnnx":false,"sherpaVersion":"","vendorDir":"...\\star\\vendor","sitePackages":"..."},
 "download":null,"lastError":""}
```
`installed` 判定：core = `exported/star_command_action_meta.json` 且存在任一 onnx；asr = `asr/paraformer-zh/model.int8.onnx` + `tokens.txt`（也兼容平铺在 `asr/`）。`workerReady`/`ready` = 常驻 worker 已 warmup 成功。status 本身不等待 warmup，但会非阻塞触发预热（幂等去重）。

### `POST /api/assistant/star/install`（body `{"part":"core"|"asr"|"all"}`，可选 `baseUrl`）
- 200 `{"ok":true,"part":"core","status":{...同 status...},"message":"开始下载动作模型（约 18 MB）"}`（立即返回，后台执行）
- 200 `{"ok":true,"already":true,"part":...,"status":{...},"message":"…已安装"}`
- 400 `{"ok":false,"error":"bad_part"}`
- 409 `{"ok":false,"error":"busy","download":{...}}`
- 409 `{"ok":false,"error":"missing_prereq","message":"缺少内置 Python 运行时","prereq":{"python":false}}`
- 409 `{"ok":false,"error":"pack_unavailable","part":"asr"|"core","message":"…尚未配置…/未配置 Star 模型下载源…"}`
- 异步失败体现在 `status.download.error` 与 `status.lastError`（如 `包校验失败（sha256 不匹配）`、`解包失败：…`、`bad_model: …`）。

### `POST /api/assistant/star/uninstall`（body `{"part":"core"|"asr"|"all"}`，默认 `all`）
先停 worker 再删 `star/exported` 和/或 `star/asr`（保留 `star/vendor`、worker 代码与 `star_packs.json`），更新/清理 `state.json`，清空 `download` 与错误；返回 `200 {"ok":true,"part":...,"status":{...},"message":"已卸载…"}`；下载进行中 409 `busy`；`bad_part` 400。

### `POST /api/assistant/star/transcribe`
请求：`{"pcm":"<base64 PCM16 16k 单声道 150–15000ms>","wantText":false,"mode":"action|text|both","trim":true,"punc":true}`
- 未写 `mode` 时：`wantText:true` -> 自动 `both`，并按已装包降级（只有 core -> action；只有 asr -> text）；否则 `action`。
- 校验：非法 base64 / 奇数长度 / <4800 B / >480000 B -> `400 {"ok":false,"error":"bad_audio","message":"…"}`。
- 未安装所需包 -> `409 {"ok":false,"error":"not_installed","part":"core"|"asr","message":"…"}`。
- worker 未就绪先自动 `warmup`（star 30s / asr 120s），再 `infer`/`transcribe`（超时 10s / 30s）；worker 错误 -> `503 {"ok":false,"error":"star_failed"|"asr_failed","message":"…"}`；worker 报 `bad_audio` -> 400。
- 成功 200（同时给出 snake_case 与 camelCase 别名，兼容 worker 契约与手机端）：
```json
{"ok":true,"mode":"action","actions":["v_lock_all_doors","..."],"action_labels":["全部上锁","..."],"actionLabels":["…"],
 "action_probs":{"v_lock_all_doors":0.57985},"actionProbs":{"…":"…"},
 "action_scores_all":{"…80项…":0.0},"actionScoresAll":{"…":"…"},
 "action_frames":{"…":8},"actionFrames":{"…":8},
 "text":"","asrText":"","asrAvailable":false,
 "actionMs":5.2,"asrMs":0,"asrPunct":false,"durationMs":4438.9,"frames":276,"precision":"int8",
 "elapsedMs":21,"ms":21}
```
`mode:"both"` 时先 star 后 asr，`text`/`asrText` 为文本包结果；`asrAvailable` 表示 asr 包是否已安装。`mode:"text"` 不调用动作 worker。

## 4. 测试脚本与结果（`D:\sb83\bridge-tests`，Node v24.16.0）

运行命令（Git Bash，`NODE=S\_work\node24\node\node.exe`）：
```bash
cd D:/sb83/bridge-tests
"$NODE" test_manager_star.js     # 48 pass / 0 fail
"$NODE" test_http_install.js     # 8 pass / 0 fail
"$NODE" test_http_bad_sha.js     # 7 pass / 0 fail
"$NODE" test_server_routes.js    # 18 pass / 0 fail
"$NODE" test_real_layout.js      # 10 pass / 0 fail
```
合计 91 项断言全部通过：
- `test_manager_star.js`：用 `SB_STAR_HOME=bridge-tests/tmp/star-home-local` + `SB_STAR_PACK_DIR=<packs_test>` + `SB_STAR_PYTHON=D:/sbtrain/python/python.exe` 调 `manager.handle`（mock req/res）：初始 status -> bad_part/未配置 asr/短音频错误 -> 本地复制安装 core（`download` 100%、sha256、解包 329 文件、`star/vendor/onnxruntime` 就位、`state.json` actionCount=80）-> 并发 busy -> 预热 `precision=int8` -> 重复 install `already` -> `POST star/transcribe` 跑 `hh_1.wav`（5.16s，21ms，返回 8 个动作如 `v_starmap`/`星图`，字段齐全）与 `xinghe_kaihudun.wav`（`wantText:true` 自动降级 action、`text:""`、`asrAvailable:false`）-> `mode:"text"` 409、100ms 音频 400 -> 旧 v58 `status`/`voiceprint/status`/`install`(missing_prereq)/`uninstall`(不清 Star 包) 正常 -> Star `uninstall all`（目录删除、vendor 保留、代码保留、state 清空、再 transcribe 409）。
- `test_http_install.js`：本地 HTTP 服务（302 重定向 `/redir/` -> `/files/`，分块限速）走 `SB_STAR_PACK_BASE_URL`，验证进度增长、`received==total==18791813`、sha256、解包、transcribe（`xinghe_kaihudun.wav`）、卸载。
- `test_http_bad_sha.js`：本地 `packs.json` 覆盖为错误 sha256，下载后报 `包校验失败（sha256 不匹配）`，不落盘、`.tmp` 已清理、可重新发起安装。
- `test_server_routes.js`：`node --check server.js/manager.js`；静态检查 require/鉴权后挂载/官方 `/api/voice` 与 `/api/squad` 保留/shutdown 与 exit 钩子/syncUpdateState 门禁；DEMO 模式真起 Alpha83 服务器（随机端口 187xx）：`/api/health` 200（build 83）、未带 token 或伪造 token 访问 `GET star/status`、`GET /api/assistant/status`、`POST star/install|transcribe`、`GET /api/voice/state` 均 401、公开 `/api/status` 200。
- `test_real_layout.js`：不覆盖 `SB_STAR_HOME/SB_STAR_PYTHON`，验证真实布局 `app/voice-assistant/star` + 内置 `voice/runtime/python/python.exe` 安装 core 包 -> 加载 `star/vendor/onnxruntime` 预热 int8 -> transcribe `hh_1.wav` 成功 -> 卸载并清理 `app/voice-assistant/star`（工作副本保持干净）。

注意事项：
- 内置嵌入式 Python 带 `python313._pth`，会**忽略 `PYTHONPATH`**；真实部署下 `star/` 就在 `app/voice-assistant/star`，worker 自身的 `HERE/star/vendor` 生效。若用 `SB_STAR_HOME` 把 `star/` 挪到别处，需同时设置 `SB_STAR_PYTHON` 指向普通 Python（如 `D:\sbtrain\python\python.exe`）或提供 vendor 路径。
- `durationMs` 为 worker 截静音后的时长（hh_1.wav 原始 5.16s，trim 后约 4.44s）。
- 测试包为未训练占位模型，输出动作是随机的，仅验证协议/字段/耗时；真模型替换 `star_packs.json` 后无需改代码。
- `asr_lite_worker.py` 未做真实模型测试（本机无 Paraformer 模型；集成方已测），仅语法编译与代码复制。

## 5. 待办（exe / 运行时打包 与 Android UI）

1. **打包**：`tools/bundle.py` 目前只按 `APP_FILES` + 固定目录拷贝（`app/public`、`app/node_modules`、`proto`、`voice/engine`、`voice/runtime/python`），**尚未包含 `app/voice-assistant/`**。需要把 `voice-assistant/*.js|*.py|*.json` 加入 `bundle.py` 的 `APP_FILES`（或 `addtree(files,'app/voice-assistant',...)`，并排除运行时生成的 `star/`、`state.json`、`config.json`、`assistant.json`、`voiceprints/`、`vendor/`）。`desktop/Shared/RuntimeFiles.cs` 的 required 清单（L124-125）可加入 `app\voice-assistant\manager.js`、`star_worker.py`、`star_runtime.py`、`asr_lite_worker.py`、`star_pack_extract.py`、`star_packs.json`。
2. **版本**：按流程升 build 84（`version.json`、`server.js` 的 `VERSION/BUILD`、`RuntimeFiles.cs`、`BuildInfo.java` 等，遵循 `tools/check_inputs.py` 校验）；本次未改，保持 Alpha 83 原值。
3. **真实模型包**：训练完成后发布 `star80-core.zip`（含 `exported/` 真模型 + 可选 `vendor/onnxruntime`）与 `star80-asr.zip`（`asr/paraformer-zh/*`、可选 `asr/punct-zh/model.int8.onnx`、`vendor/sherpa_onnx*`），把最终 `sha256/size/version` 写入 `app/voice-assistant/star_packs.json`（当前 `asr` 为空占位）。若发布地址不固定，由启动器/安装器设置 `SB_STAR_PACK_BASE_URL`（或由桌面端写入配置）；本次未写死默认 URL。
4. **运行期写入权限**：`star/` 落在 `<core>/app/voice-assistant/star`，安装目录需可写（若 exe 安装到 Program Files，需确认采用 per-user 安装目录或迁移状态目录）。
5. **Android UI**：手机侧在现有语音录音通道上把 PCM base64 后调用 `POST /api/assistant/star/transcribe`（`Authorization: Bearer`，`mode:"action"` 或 `wantText`）；PC 面板/手机设置页通过 `GET /api/assistant/star/status` 展示 core/asr 安装与 `download.percent`，按钮调用 `install {"part":"core"|"asr"|"all"}`、`uninstall`。手机端 `voice-commands.tsv` 的 action_id/confirm 表不变；`action_labels` 可直接用于显示。
6. **旧规划可选项**（未做）：`part:"vendor"` 单独安装（当前由 core 包自带 onnxruntime、asr 包自带 sherpa）；下载 Range 断点续传（当前失败清理 `.part` 重下）；`/api/assistant/status` 聚合 Star 摘要字段。
