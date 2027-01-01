# v87 桥接设置 / 隐藏测试模式（2027-01-01）

版本：`17.0.6-Alpha1261231_7` / versionCode 87（继承 v86 社交客户端 + 语音/唤醒/Star-80；按需求本次主要改 `StarBridge.exe`，APK 同步隐藏测试模式与去 IP 报错）。

## StarBridge.exe 设置面板（新增）

- 主界面左下角新增「设置」入口（检测新版本右侧，未安装核心模型/下载中显示小圆点）；启动时若核心模型未安装，在主界面弹一次气泡提示：“语音 AI 模型未安装，点击左下角「设置」安装（核心约 18 MB）”。
- 设置面板包含：
  1. **语音 AI 模型（Star-80）**：显示核心模型 / 文本 ASR 包状态（已安装动作数/版本，未安装提示约 18 MB / 300 MB）；未安装时显示安装提示；提供「安装核心 18MB」「安装文本包 300MB」「全部安装」「卸载模型」按钮；下载中显示进度条与百分比/已下载 MB，失败/上次错误显示在卡片内（错误文本去 IP）。
  2. **扫码连接星桥**：内嵌当前星桥连接地址二维码（`http://局域网IP:端口/#ios`，可用 #ios 开关控制）与地址文本；「复制链接」「打开二维码」；底部主界面原「iOS 扫码」更名为「扫码连接」，二维码弹层标题/说明同步改为通用扫码连接（兼容 Android 星盒「游戏连接 → 扫码」与 iPhone 相机）。
  3. **版本号行**：显示 `星桥 StarBridge v17.0.6-Alpha1261231_7 · Build 87`；**连点版本号 5 下**开启/关闭隐藏的「测试模式」，状态存 `%LOCALAPPDATA%\StarBox\bridge-settings.txt`（默认关闭，无外显入口提示；连点过程中才提示剩余次数）。
  4. **测试模式卡片（仅开启后显示）**：显示版本/build/runtime 摘要/端口/语音引擎状态、Star core/asr worker 状态、Python/ONNX/Sherpa 依赖、下载状态与最近错误；提供「刷新状态」「复制诊断」；底部标注连点 5 下关闭。
- 桥接本机管理接口（仅回环 + 随进程随机 `X-StarBox-Local` 密钥，不向局域网暴露）：`GET /api/local/star/status`、`POST /api/local/star/install`、`POST /api/local/star/uninstall`（内部映射 `/api/assistant/star/*`；无密钥/非本机 403；更新期间写操作 503）。
- 模型持久化修复：Star-80 模型安装目录从 runtime 解压目录改为持久化 `%LOCALAPPDATA%\StarBox\state-v2\star`（`SB_STAR_HOME`），worker 通过 `SB_STAR_VENDOR_DIR` 加载 vendor 依赖；`RuntimeFiles.Matches` 忽略嵌入式 Python 生成的 `__pycache__` / `.pyc`，避免重启或 worker 预热后误判 runtime 损坏而重新解压。已验证：安装 core+asr → 重启 exe → 设置页仍显示已安装，runtime 走 cache-verified 快速路径。

## 隐藏测试模式（APK 同步）

- 「关于星盒」页移除“测试渠道”字样；版本号区域连点 5 下切换测试模式（阈值 5 下、间隔 >2.2 秒重置；3 下起提示剩余次数）。
- 默认不显示任何测试/调试入口：
  - 「识别设置」底部的连接/识别诊断区仅在测试模式开启时显示/注册热区（标题改「测试模式」）；
  - 「语音指令」页的“调试模式·不发送动作”开关与调试工具仅在测试模式开启时显示；默认关闭测试模式时会强制关闭旧的 `vc_debug` 并持久化；旧版本遗留的 `dbg_mode=true` 在未解锁时不再恢复显示，需重新连点版本号 5 下。
  - 「社交」页 →「我的」里的社交调试区（社交连接状态/最近错误/测社交连接）同样仅在测试模式开启时显示（MainActivity 打开 SocialActivity 时传 `testMode` extra）。
- 测试模式开关持久化：prefs `dbg_unlocked` + `dbg_mode`；开启后诊断轮询/日志/测桥接/测 Star/测播报/复制/清空保持原 v85 行为。

## 报错不显示 IP

- 新增 Android `SafeText.noIp`（统一把 IPv4/带端口 IPv4 与 `https?://IPv4` 替换为“服务器”）：用于 `CockpitView` 气泡/结果/Star/调试/助手/唤醒/语音错误提示、`SocialActivity.errText()` 及社交调试错误行、`BridgeAssistantClient` 网络异常、`MainActivity.starErrText`。
- 桥接 JS：`app/social-client.js`、`app/voice-assistant/manager.js` 增加 `scrubIp`，归一化社交 REST/WS 错误、模型状态/下载错误再返回。
- `StarBridge.exe`：`NoIp` 统一清洗主界面原因气泡、更新气泡、设备授权/设置面板错误与提示文本。
- 保留：星桥连接地址/二维码/复制链接需要局域网 IP，不属于报错文本；设备授权列表中的设备地址与测试模式诊断里的连接地址保持原样。

## 本次构建

| 文件 | 大小(字节) | SHA-256 |
|---|---:|---|
| `StarBox-17.0.6-Alpha1261231_7.apk` | 122,018,145 | `7680279aeff02b235474de7388d4f3b1627df4fc045a5a00c38ae73aaf483b8c` |
| `StarBridge-17.0.6-Alpha1261231_7.exe` | 270,628,420 | `b82ba37dd3b0f5e86a8ef89815a858c107af5df37a8568248b7ce474f76bbc07` |
| 内嵌 `runtime.zip` | 203,914,277 | `0a0c41a449ef43eefb14b7f0b412fb2322c0c7fb2c88e763857b9b6f7c363a64` |

- 模型包 `star80-core.zip` / `star80-asr.zip` 未变，下载源仍指向 v86 Release（模型内容相同）。
- APK：vc87 / `17.0.6-Alpha1261231_7`，签名 v2/v3 证书同 v58；dex 含 `SafeText`/`onTestModeUnlockRequested`/`__ver`，无“测试渠道”字符串。
- exe：FileVersion 17.0.6.87 / ProductVersion `17.0.6-Alpha1261231_7`；probe `/api/health` 返回 `_7`/87/protocol 2，`/app.apk` 摘要与 APK 一致；probe 截图核对设置面板（未安装/已安装/测试模式）布局正常。
- 验证：桥接社交单元 73/73、WS PING 4/4、端到端 127/127、既有路由回归 18/18；`/api/local/star/status` 无密钥 403、带本机密钥 200，`install all` 后台安装 core+asr（80 动作）并预热两个 worker 成功，重启 exe 后仍为已安装且 runtime cache 校验通过。
- 未验证：真机 Android 连点版本号与隐藏测试模式交互（无设备/模拟器，仅编译与字符串检查）；Windows 窗口真实鼠标点击版本号/设置按钮（仅 probe 截图与接口验证）。

## 已知限制

- PC `StarBox.exe`（桌面 WebView）仍未重建、未做社交页；本次改动只在 `StarBridge.exe` 与 APK。
- 模型安装目录迁移到 `state-v2\star`，旧 v86 已装在 runtime 目录里的模型不会自动迁移，需要在新版设置页重新点一次安装（约 18 MB/300 MB）。
- 若后续发布 v87 Release，需同步上传模型包并把 `star_packs.json` / `manager.js` 默认下载地址切到 v87（本次保持 v86 以保证现有下载可用）。
