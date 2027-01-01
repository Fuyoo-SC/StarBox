# v88 多连接地址 + 离线误判防抖（2027-01-01）

版本：`17.0.6-Alpha1261231_8` / versionCode 88（继承 v87 桥接设置/隐藏测试模式/去 IP 报错 + 社交/语音/Star-80；本次新增多连接地址展示和 `/api/status` 防抖修复）。

## 1. StarBridge.exe 多连接地址

- `RefreshLan` 重写为多网卡识别（不再只存一个主 IP）：
  - 排序：`Wi-Fi`（score 0）→ `有线网络`（1）→ `USB 网络共享`（2）→ `蓝牙网络共享`（3）→ `其他网络`（4）；VMware/VirtualBox/Hyper-V/WSL/ZeroTier/Radmin/VPN 等虚拟网卡 score 20，默认不参与选择；如果机器只有虚拟网卡才回退显示。
  - 识别规则：名称/描述含 `bluetooth`/`蓝牙` → 蓝牙网络共享；含 `usb`/`rndis`/`ndis`/`remote ndis` → USB 网络共享；`Wireless80211` 或 `wlan`/`wi-fi`/`wifi`/`wireless` → Wi-Fi；其余 Ethernet → 有线网络。按 IP 去重。
  - 默认选中 Wi-Fi；`addrKind` 保存在 `%LOCALAPPDATA%\StarBox\bridge-settings.txt`（`testMode=...` + `addrKind=...`，默认空 = 自动 Wi-Fi 优先）；手动切换后记住类型，类型不可用时自动回退到当前最高优先级地址。
- 设置页「连接地址」卡片（替换原「扫码连接星桥」单地址卡片）：
  - 横向地址卡（最多显示 4 个）：标签 + `IP`，当前选中高亮；点击切换后下方 `http://IP:端口/#ios`、内嵌二维码、「复制链接」「打开二维码」、主界面「复制网络地址」和底部「扫码连接」二维码同步更新；
  - 新增「复制放行命令」按钮：复制 `netsh advfirewall firewall add rule name="StarBox Bridge 8787" dir=in action=allow protocol=TCP localport=8787`；底部提示“默认优先 Wi-Fi；无 Wi-Fi 自动回退 USB / 蓝牙网络共享；扫码或手填，需放行 TCP 8787”。
  - 主界面/二维码弹层地址统一使用 `AddrUrl`/`WebLink`（所选地址）。
- `app/server.js`：
  - 新增 `lanKind(name)`，`lanUrls()` 每个条目增加 `kind` 字段（保留 name/note/address/url 兼容）；
  - `lanNote` 拆分标注：蓝牙网络共享 / USB 网络共享 / 无线网络 / 有线网络 / 虚拟 / VPN / 本机网卡；`/api/status` 本机访问返回的 `urls` 自动带 kind。
- Android `BridgeFinder.java`：
  - 识别蓝牙 PAN 接口（`bt-pan`/`bnep`/含 `bluetooth`），即使 `isVirtual()` 也允许扫描；rank：Wi-Fi 0 < USB/RNDIS/以太网 1 < 蓝牙 PAN 2 < 蜂窝/VPN/tun 3；自动 /24 扫描继续支持 USB 与蓝牙子网。
  - 游戏连接页未配对提示改为「输入电脑星桥地址（Wi-Fi / USB / 蓝牙网络共享）并申请配对…」。APK 不新增权限、不改配对/遥测协议。
- 测试用 probe 环境变量（仅 `STARBOX_PROBE=1` 生效）：`SB_PROBE_LAN="Wi-Fi|wifi|192.168.3.87;USB 网络共享|usb|192.168.42.129;蓝牙网络共享|bt|192.168.44.1"`，用于截图验证多地址卡片与切换后的二维码/URL。

## 2. 随机 1 秒“离线”误判修复（防抖）

- 原因：`FetchStatusAsync` 的 `HttpClient` 超时原本仅 900ms，任意一次 `/api/status` 超时/连接抖动都会在 `catch` 立刻 `SetBridge(false)`，界面切到离线主题；下一次 700ms 轮询成功又恢复，形成随机约 1 秒离线。
- 修复：
  - 请求超时 900ms → 1500ms；
  - 新增 `statusFailStreak` / `statusFailTotal` / `lastStatusErr`；单次失败保持上一次在线状态，不再立刻切离线；**连续失败 3 次**才 `SetBridge(false)`（Node 子进程退出仍在函数开头直接判离线）；成功即清零；
  - 测试模式诊断（`BuildDiagText`）增加 `statusPoll=failTotal:N last=...`；probe 模式下失败记录 `status-poll-fail` 事件（含 streak/down/err，`NoIp` 去 IP）。
- 验证（probe 隔离 profile，暂停/恢复 Node 子进程模拟卡顿）：
  - 暂停 2.9s：仅记录 1 次 `status-poll-fail streak=1 down=false`，界面不切离线；恢复后正常。
  - 暂停 6.5s：连续 3 次超时依次 `streak=1/2 down=false` → `streak=3 down=true`；恢复后 `/api/health` 正常返回。

## 本次构建

| 文件 | 大小(字节) | SHA-256 |
|---|---:|---|
| `StarBox-17.0.6-Alpha1261231_8.apk` | 122,018,145 | `54f04fa5584fb87dbc3e8600c07dbdf0d769d6a8fd8d1b49d2aa25f639ee845a` |
| `StarBridge-17.0.6-Alpha1261231_8.exe` | 270,637,636 | `4c1f113eaf071a0c836a564d054eb1c4d1bd54f16ca8f8b04fa5b175e803b07d` |
| 内嵌 `runtime.zip` | 203,914,869 | `3f98387eab0f3e2fb19d53466a07c2c659ab3493712d520adfc5bf2a03d98352` |

- 模型包 `star80-core.zip` / `star80-asr.zip` 未变，下载源仍指向 v86 Release。
- APK：vc88 / `17.0.6-Alpha1261231_8`，签名 v2/v3 证书同 v58（`045a57a9…d87c`）；dex 含 `bt-pan`、新连接提示与 v87 隐藏测试模式符号。内嵌 APK 摘要与 APK 文件一致。
- exe：FileVersion 17.0.6.88 / ProductVersion `17.0.6-Alpha1261231_8`；probe `/api/health` 返回 `_8`/88/protocol 2；probe 截图核对：默认 Wi-Fi 选中、三个地址卡片（Wi-Fi/USB/蓝牙）排列正常，`addrKind=usb` 时 URL 与二维码切到 USB 地址，测试模式卡片与设置页布局完整。
- 回归：桥接社交单元 73/73、WS PING 4/4、端到端 127/127、既有路由 18/18；`lanNote`/`lanUrls` 实测 WLAN→无线网络、Bluetooth→蓝牙网络共享、Remote NDIS→USB 网络共享、Radmin VPN→虚拟 / VPN、以太网→有线网络。
- 未验证：真实手机 + Windows 蓝牙 PAN / Android USB 网络共享的端到端连通（本环境无手机/蓝牙实测）；真机 Android 扫码自动发现 `bt-pan`/`rndis` 子网；Windows 真实鼠标点击地址切换（逻辑与 probe 渲染已验证）。

## 已知限制

- 仍只改 StarBridge.exe 与 APK；PC `StarBox.exe` 未重建。
- Windows 防火墙放行 8787 需管理员执行（按钮只负责复制命令）；部分电脑蓝牙驱动不支持 PAN 时只能走 Wi-Fi/USB。
- 模型下载源仍为 v86 Release（未上传 v88）；v87 备份保留作回退基线。
