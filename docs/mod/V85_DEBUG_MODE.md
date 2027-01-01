# v85 调试模式（2027-01-01）

版本：`17.0.6-Alpha1261231_5` / versionCode 85（继承 Alpha 83 + 语音/唤醒/Star-80 全部内容，仅新增调试模式；跨局域网方案未做）。

## 功能

- **设置 → 识别设置 → 调试模式** 开关（默认关，偏好 `dbg_mode`）：
  - 开启后显示「桥接状态 / 本机状态 / 最近识别 / 本地日志 / 桥接日志」诊断信息；
  - 不影响正常语音动作发送（现有「语音指令」页的「调试模式·不发送动作」开关保持独立）。
- 按钮：
  - `刷新诊断`：刷新本机与桥接诊断；
  - `测桥接`：请求 `/api/debug/status` 并显示耗时、桥接版本/构建、设备、遥测、SSE、内存、Star 状态；
  - `测 Star`：请求 `/api/assistant/star/status` 显示核心/文本包/worker 状态与耗时；
  - `测播报`：通过现有 `/api/voice/test` 触发电脑端星声试听（“调试模式播报测试”，需星声就绪）；
  - `复制诊断`：把版本、本机、桥接、最近识别、本地/桥接日志复制到剪贴板；
  - `清空日志`：清空本地日志与桥接内存日志环（`POST /api/debug/clear`）。
- 调试模式开启时，识别设置页可见期间每 2 秒轮询一次；其它时间每 10 秒；关闭后不轮询。
- 自动记录：PTT/唤醒识别结果、Star 动作/概率/耗时（`onStarInfo`）、ASR 提示、测试结果；桥接记录最近 150 条 API 摘要（方法/路径/状态码/耗时，敏感字段脱敏，`/api/debug/status` 自身除外）与 SSE 连接/断开发送 1 次事件。

## 桥接接口（已配对设备鉴权后）

- `GET /api/debug/status`：version/build/protocol/demo、uptime、pid、node、platform、memory(rss/heap)、device、port、urls、sseClients、telemetry(connected/status/hz/lastError/frameReceivedAt)、voice(ready/starting)、trust(blocked/sessions)、star(starStatus)、assistant(旧扩展包摘要)、diagnostics()、logs(最近 150 条)。
- `POST /api/debug/clear`：清空内存日志环。
- 新增 `app/debug-log.js`（300 条内存环，token/authorization/password/secret/apiKey/pcm/voiceprint/pairing 等字段自动脱敏，不落盘）。

## 本次构建

| 文件 | 大小(字节) | SHA-256 |
|---|---:|---|
| `StarBox-17.0.6-Alpha1261231_5.apk` | 121,964,897 | `490dba6fa801d27d5dc57cf4e7b07856e619b25f117eaea3915aacf112bd2a12` |
| `StarBridge-17.0.6-Alpha1261231_5.exe` | 270,517,828 | `46bdb0621c27f971a5b4e8d1e638e69bf930eaa4d7437d963d2173b776ecf870` |
| 内嵌 `runtime.zip` | 203,820,704 | `4adc00f2ae931d6337cf173ea1dbb51581e0c6b804e25ece5973ec8ddea334da` |

- 模型包（`star80-core.zip` / `star80-asr.zip`）与 v84 相同，下载源改为 v85 Release。
- 已验证：v85 exe probe（health `_5`/85、`/app.apk` sha=`490dba6f…`）；配对后 `/api/debug/status` 200（含 version/build/telemetry/star/logs），无令牌 401，`/api/debug/clear` 200；Android APK 构建通过（签名同 v58、vc85、assets/asr 12 文件 + 4 so）。
- 未验证：真机调试面板视觉/触摸布局（无模拟器/真机）；测播报依赖电脑端星声启动。
