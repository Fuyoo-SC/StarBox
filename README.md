**简体中文**　·　**[下载 Windows 发布包](https://github.com/Fuyoo-SC/StarBox/releases/download/v17.0.0/StarBox.zip)**　·　[快速开始](#第一次使用)　·　[更新记录](https://github.com/Fuyoo-SC/StarBox/releases/tag/v17.0.0)

![星盒 StarBox 17.0.0](docs/release/cover.png)

**把《星际公民》的遥测仪表装进口袋。** 星盒 StarBox 是一套开源、免费的手机 / 平板遥测仪表盘：Windows 桥接读取游戏遥测，安卓、iPhone、iPad 与鸿蒙设备实时显示飞船和玩家状态，并可把触控按键发回游戏。电脑端还提供一个与移动端同风格的 Windows 桌面驾驶舱。

**第一次打开？** 下载 `StarBox.zip` 并完整解压，先双击 `StarBoxBridge.exe`，再安装 `StarBox.apk` 或按 `IOS用户看这里.txt` / `鸿蒙用户看这里.txt` 连接同一 Wi-Fi。[使用步骤.txt](使用步骤.txt) 与 `星盒说明书.pdf` 已随包附带。

## 一个桥接，三端同屏

桥接程序 `StarBoxBridge.exe` 是电脑上的数据与语音中枢。界面完全沿用星盒驾驶舱风格：中央是与移动端相同的动态雷达圈，配对码直接显示在圈内；顶栏星动栏显示语音播报状态，背景是循环滚动的粗体超大字。

<p align="center"><img width="48%" src="docs/release/01-bridge-connected.png" alt="桥接已连接：绿色荧光、LINK 滚动大字与配对码">
<img width="48%" src="docs/release/09-bridge-starting.png" alt="桥接未连接：橙色主题与 NONE 滚动大字"></p>

- **已连接**　整体青绿主题、边框绿色高亮，星动栏显示「已就绪 · 引擎在线」，背景滚动 **LINK**。
- **未连接**　界面平滑切换橙色主题，星动栏红色高亮，背景滚动 **NONE**，中心圈显示 **ERROR** 并弹出原因气泡。
- **一键复制**　左上「复制网络地址」、右上「复制网页版链接」、底部「复制配对码」「隐藏至托盘」；点右上角 X 会彻底结束后台桥接服务。
- **内置运行时**　首次启动自动解压应用、语音引擎和 Python 运行库到本机用户目录，后续启动直接复用；无需在压缩包里塞入大量零散文件。

## 电脑端：像星盒里多了一个桥接模式

`StarBox.exe` 是 Windows 桌面驾驶舱，和手机端共用同一套界面、动效与设置。启动后会读取桥接配对码并自动连接，无需手动输入。

<p align="center"><img width="48%" src="docs/release/02-desktop-ship.png" alt="桌面端飞船模式：中心雷达圈、设备键与飞行数据">
<img width="48%" src="docs/release/03-desktop-player.png" alt="桌面端玩家模式：生命体征、环境数据与表情键"></p>

- **飞船模式**　中心动态雷达圈、左右设备状态键、飞行数据与动力燃料双信息面板、底部模式切换。
- **玩家模式**　心率、血氧、水分、体温等生命体征，环境数据，表情动作与收藏；中心圈生命值上方不再显示多余小字。
- **页面与模式切换**　只让左右侧键与信息面板滑出 / 滑入，中心圈、顶栏和底栏保持静止；左右切换键照抄移动端切角斜边与浅色流动箭头。
- **进场动画**　移除了原生第一段启动画面，只保留网页第二段进入动画，动画中心圈与界面中心圈同心对齐。
- **全屏设置**　语言、配色、声音与反馈、关于星盒四个标签；底部「作者的话」采用蓝色标题 + 橙色正文，并附支持作者按钮与作者游戏内 ID。

## 移动端：手机、平板、折叠屏都适配

安卓安装 `StarBox.apk`；iPhone / iPad 用 Safari 打开电脑地址并「添加到主屏幕」；HarmonyOS 4 可直接安装 APK，HarmonyOS NEXT 可用浏览器访问同一地址或使用仓库 `harmony/` 原生工程。手机横屏铺满，平板和折叠屏自动重排信息面板；竖屏统一显示「请横屏使用」。

<p align="center"><img width="48%" src="docs/release/05-mobile-ship.png" alt="手机横屏飞船模式">
<img width="48%" src="docs/release/06-mobile-player.png" alt="手机横屏玩家模式"></p>

<p align="center"><img width="48%" src="docs/release/07-tablet-ship.png" alt="平板横屏自适应布局">
<img width="22%" src="docs/release/08-portrait-hint.png" alt="竖屏时提示请横屏使用"></p>

- **双模式**　飞船 / 玩家模式一键切换，4 页轮转，自定义按键与长按，表情收藏与拖拽互换。
- **主题与语言**　船厂主题色、黑白灰与跟随飞船配色、整体告警、16 种语言。
- **星动栏与语音播报**　顶栏持续显示当前飞船 / 地点与连接状态；桥接语音引擎就绪后可播报关键事件。
- **预览模式**　没开游戏或未连接时也能离线体验全部界面和按键，不会向游戏发送输入。

## 设置页与作者的话

<p align="center"><img width="60%" src="docs/release/04-settings-author.png" alt="设置页作者的话与支持作者按钮"></p>

设置 → 关于星盒底部是「作者的话」板块：蓝色标题、橙色正文，保留原橙色字字号与行高。正文下方新增一行：**作者游戏内 ID 为 Fuyoo，可以添加作者好友一同进行游戏内星盒体验**。有意支持作者可点击「支持作者 · 爱发电」或「支持作者 · Ko-fi」按钮。

## 第一次使用

1. 从 [v17.0.0 Release](https://github.com/Fuyoo-SC/StarBox/releases/tag/v17.0.0) 下载 `StarBox.zip` 并完整解压，文件夹内只保留 7 项。
2. 电脑若未安装 Node.js，请先安装 **Node.js 18 或更高版本**；双击 **`StarBoxBridge.exe`**，等待窗口中央显示 6 位配对码。
3. 进入《星际公民》的遥测设置并开启 **Telemetry** 相关选项；手机 / 平板与电脑连接**同一个 Wi-Fi**。
4. 选择设备：

| 设备 | 操作方法 |
| --- | --- |
| 安卓手机 / 平板 | 安装 `StarBox.apk`，打开后地址填 `电脑IP:8787`，配对码填桥接窗口的 6 位数字。 |
| HarmonyOS 4 / EMUI | 同样安装 `StarBox.apk`，连接方式与安卓一致。 |
| iPhone / iPad | 用 Safari 打开 `http://电脑IP:8787/` → 分享 → 添加到主屏幕 → 填入配对码。详见 `IOS用户看这里.txt`。 |
| HarmonyOS NEXT | 用浏览器访问 `http://电脑IP:8787/`；或按 `鸿蒙用户看这里.txt` 使用仓库 `harmony/` 工程构建。 |
| Windows 电脑 | 直接双击 `StarBox.exe`，自动读取配对码并连接桥接。 |

> **配对码请只在可信局域网内使用。** 请勿把 `8787` 端口直接暴露到公网，也不要在直播或公开截图中展示配对码与局域网地址。

<details>
<summary>展开文件清单与常见问题</summary>

### 发布包内的 7 个文件

| 文件 | 用途 |
| --- | --- |
| `StarBoxBridge.exe` | 电脑桥接主程序（首次运行自动解压内置 app / proto / voice 运行时） |
| `StarBox.exe` | Windows 桌面驾驶舱 |
| `StarBox.apk` | 安卓 / HarmonyOS 4 客户端 |
| `IOS用户看这里.txt` | iPhone / iPad Safari PWA 安装步骤 |
| `鸿蒙用户看这里.txt` | HarmonyOS 4 与 HarmonyOS NEXT 使用方式 |
| `使用步骤.txt` | 最简全流程说明 |
| `星盒说明书.pdf` | 图文使用说明书 |

### 常见问题

| 现象 | 先检查这里 |
| --- | --- |
| 手机打不开网页 / 连不上桥接 | 确认手机和电脑在同一 Wi-Fi；Windows 防火墙允许 `StarBoxBridge.exe` 与 `node.exe`；桥接窗口保持运行。 |
| 桥接提示未找到 Node.js | 安装 Node.js 18+ 后重新双击 `StarBoxBridge.exe`。 |
| 配对码错误 | 看桥接窗口中央的 6 位配对码；点「复制配对码」后再粘贴；手机端地址填写 `电脑IP:8787`。 |
| 语音播报没有声音 | 桥接顶部须显示绿色「已就绪 · 引擎在线」；在星盒设置 → 声音与反馈中开启播报并调高音量。 |
| 首次启动桥接较慢 | 首次会把内置组件解压到 `%LOCALAPPDATA%\StarBox\core`，通常几秒到十几秒；之后启动直接复用。 |
| 手机竖屏只显示提示 | 星盒为横屏驾驶舱设计，请旋转设备至横屏；平板同样建议横屏使用。 |

</details>

## 开发与许可

<details>
<summary>从源码构建与目录导航</summary>

- 网页端与桌面内嵌前端：`app/public`（`cockpit.js` / `style.css`），电脑服务：`app/server.js`（Node.js）。
- Windows 桌面端：`desktop/StarBoxDesktop`（.NET 8 WinForms + WebView2），构建脚本 `tools/build-desktop.ps1`。
- 桥接程序：`desktop/StarBoxBridge`，运行库用 `tools/make-bridge-runtime.ps1` 生成 `runtime.zip` 并嵌入 `StarBoxBridge.exe`。
- 安卓端：`android/`，构建脚本 `android/build.ps1`；鸿蒙原生工程：`harmony/`（ArkTS，API 12），网页端 `app/public` 会同步到其 `rawfile/www`。
- 发布打包：`tools/pack-zip.ps1`（仅将 7 个文件放入 `StarBox/`）；`tools/make-manual-pdf.py` 生成说明书 PDF。

```powershell
pwsh tools/build-desktop.ps1
pwsh tools/make-bridge-runtime.ps1
dotnet publish desktop/StarBoxBridge/StarBoxBridge.csproj -c Release -r win-x64 --self-contained true -p:PublishSingleFile=true -o desktop/bridge-publish
powershell -File android/build.ps1
pwsh tools/pack-zip.ps1
```

</details>

星盒 StarBox 是独立的《星际公民》玩家项目，与 Cloud Imperium Games 和 Roberts Space Industries 无隶属或背书关系。17.0.0 为第 45 版（versionCode 45），项目以开源方式提供；严禁未经作者允许将本项目用于任何商业行为。作者游戏内 ID：**Fuyoo**，官方 QQ 群：**1138724942**。

[完整使用步骤](使用步骤.txt) · [更新记录](https://github.com/Fuyoo-SC/StarBox/releases) · [提交反馈](https://github.com/Fuyoo-SC/StarBox/issues)