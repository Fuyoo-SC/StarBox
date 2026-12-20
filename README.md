# 星盒 SC-MFD · 星际公民手机遥测仪表盘

把《星际公民》的遥测数据投到手机 / 平板上，做成一块可触控的实时 MFD 仪表盘：电脑跑桥接，手机用浏览器或 Android App 打开即可，无需 Stream Deck。

> **非官方粉丝工具。** 与 Roberts Space Industries（RSI）、Cloud Imperium Games（CIG）无关联，未获其背书。Star Citizen 与 StarDeck 是 CIG 的商标。本工具仅通过 CIG 官方公开的 Telemetry 接口读取数据、触发玩家本人主动发起的游戏动作：不读内存、不改游戏文件、不模拟输入。免费、无广告。代码以 MIT 协议开源（见 [`LICENSE`](LICENSE)）；飞船轮廓图运行时取自 FleetYards 图库并缓存在本机，不在仓库内。

## 功能

- **实时仪表**：船体、护盾、速度、燃料、起落架、量子航行等数据约 20 Hz 刷新。
- **四页操控**：飞行 / 能量 / 系统 / 战斗；按钮随当前飞船自动过滤，长按可自定义替换。
- **步行模式**：表情、手电、头盔、擦面罩；长按表情拖到血量位即可收藏。
- **自定义按键（v16.9.0）**：长按任意侧栏按钮进入编辑模式，菜单不再显示现役按钮并自动补齐空位；长按菜单按钮拖到同类别按钮或左右按钮即可互换（被替换按钮回到原位，悬停目标高亮，无晃动）。
- **心率告警（v16.9.0）**：玩家模式生命体征心率 ≥95 黄色告警、≥170 红色告警（暗黄/暗红底、边框闪烁、文字与心电图变色）；心率拖到左右卡片也照常显示实时心电图与告警。
- **远程炮塔**：按飞船 / 座位实际可用的遥控炮塔数量循环（圣骑士 1 个，C2 2 个：进入 1 → 进入 2）；进入后按钮显示「退出炮塔」。官方遥测接口目前不开放「退出遥控炮塔」这个动作，所以点它不会发送无效指令，而是提示你在游戏内按 **Y** 退出——你在游戏里退出后，按钮会自动复位成「进入炮塔 1」。
- **通知与语言**：27 类游戏通知；界面支持 16 种语言。
- **全终端适配**：手机、平板、折叠屏自动排版；Android 有原生 App，iPhone / iPad 用 Safari 网页版（添加到主屏幕后全屏运行）。

## 下载

- **Android / 完整分发包**：在 [Releases](https://github.com/Fuyoo-SC/StarBox/releases/latest) 下载 `StarBox.apk` 或 `StarBox.zip`。
- **iPhone / iPad**：无需安装，见下方快速开始。
- **直接运行源码**：`cd app && npm install && node server.js`（需要 Node.js 18+）。

## 快速开始

1. 电脑双击 `一键桥接-1.6.1.bat`（或 `start-mfd.bat`），窗口会显示 **6 位配对码**和访问地址 `http://电脑IP:8787`。
2. 游戏中打开 **选项 → 通讯 / FOIP / VR 与头部追踪**，把 `Game Telemetry`、`Game Telemetry Actions`、`Game Telemetry Debug Info` 三项都设为「是」。
3. 手机连同一 Wi-Fi，横屏打开上面的地址：Android 可直接安装 `StarBox.apk` 并在 App 里填配对码；iPhone / iPad 用 Safari 打开后点「分享 → 添加到主屏幕」。
4. 坐进驾驶座即自动显示仪表；没电的飞船会直接显示「一键启动」。

详细步骤见 [`使用说明.md`](使用说明.md)，最简速查见 [`0-先看这里-快速上手.txt`](0-先看这里-快速上手.txt)。

## 目录

| 路径 | 内容 |
|---|---|
| `app/` | Node.js 桥接（gRPC → SSE）+ 手机网页（PWA） |
| `android/` | Android 原生 App 源码（纯 Java Canvas） |
| `proto/` | CIG 官方遥测接口定义 |
| `一键桥接-1.6.1.bat` / `start-mfd.bat` | 双击启动电脑端桥接（桥接 v1.6.1；检测到旧版会自动停掉并重启） |

## 说明

- 仅使用 CIG 官方 Star Citizen SDK Telemetry 接口：`TelemetryStream`、`ListTriggerableActions`、`TriggerGameAction`。
- 桥接会自动在各个磁盘查找游戏配置 `attributes.xml`（默认目录或自定义安装目录均可），无需手动填路径；在游戏里打开 Game Telemetry 保存后自动读取，不用重启。
- 没有原生 iOS 安装包；iOS 端即本项目的网页版（PWA）。
- **已知问题**：鸿蒙（HarmonyOS / EMUI）系统自带的**小艺键盘**（小艺输入法）与 App 内输入框不适配，配对码输入时可能无法弹出键盘。请切换到讯飞、搜狗等第三方输入法后再试；App 已针对该场景加入增强的弹出重试与自适应布局。
- 许可证：[MIT](LICENSE)。
