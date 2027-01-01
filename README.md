# 星盒 StarBox 17.0.6

**本地测试构建 73 · 17.0.6-Alpha1261229_1 · 房间协议 2**

星盒把《星际公民》的飞船与角色遥测显示在电脑、手机和平板上。运行在游戏电脑上的星桥负责逐台批准设备、接收遥测、校验手动按键和处理小队通讯。星盒是独立的玩家工具，与 RSI、CIG 无隶属关系。

## 从哪里开始

| 目标 | 入口 |
| --- | --- |
| 启动并连接 | 阅读 [使用步骤](使用步骤.txt) 或 [图文手册](星盒说明书.pdf)。解压完整包，在游戏电脑启动 `StarBridge.exe`，打开星盒并申请配对，然后在电脑点星桥中央配对码，核对申请并同意。 |
| 查看设备与功能 | [使用说明](使用说明.md) 包含桌面、Android、网页、对讲、星图、更新与故障处理。[iOS 指南](IOS用户看这里.txt) 和 [鸿蒙指南](鸿蒙用户看这里.txt) 说明对应浏览器入口。 |
| 核对版本 | [版本表](version.json) 记录客户端、协议、构建与运行时。[本版更新记录](docs/releases/17.0.6-Alpha1261229_1.md) 说明变更与验证边界。 |
| 检查舰图 | 查看 [逐型号覆盖表](reports/ship-coverage.csv) 和 [待补清单](reports/ship-gaps.csv)。只有型号和授权都可核实的资源才能用于本型号显示。 |

## 本版行为

- 电脑批准后，设备即可使用当前会话可用的游戏按键。临时设备需要重新申请，记住的设备可在电脑上单独撤销。游戏遥测口令留在电脑。
- 游戏动作由玩家逐次触发。电源和引擎分格操作。辅助降落提供进近提醒和状态检测，起落架、引擎继续使用原键。预览模式用于离线熟悉界面。
- 长按普通大键即可编辑。换下的普通键回到原分类首位，已保存的组合可以只移出槽位，也可以逐项删除。
- 主页、小队、星图双向循环。新房只接纳支持新版协议的成员，最多八人，含房主。默认分享本次连接中新收到的个人收入正增量，可在小队设置里关闭。
- 中心圈短按打开星声轮盘，提供播报、试听和设置。小队对讲可选择前台 Android 手机优先、电脑优先且本次手选、记住上次明确选择。语音输入仅供小队通讯。
- 星图按地点层级展示搜索、收藏、本机标记、队友和求援。核准连线可用于辅助路线，玩家在游戏内手动确认目的地。

## 工程入口

| 目录 | 用途 |
| --- | --- |
| `app`、`proto` | 星桥服务、设备授权、控制、小队、遥测协议。共享网页位于 `app/public`。 |
| `android` | Android 原生画布、设备配对、更新安装与对讲。 |
| `desktop` | .NET 8 的 Windows x64 星盒与星桥，桌面星盒使用 WebView2。 |
| `voice` | 星声播报、告警、配置与音频处理。可用音色取决于本机依赖、模型与网络。 |
| `web-host` | 独立网页部署程序。使用单独的 `StarBox-Web.zip` 和随包部署说明。 |
| `harmony` | 鸿蒙工程。共享网页镜像位于 `entry/src/main/resources/rawfile/www`。 |
| `tools`、`tests`、`reports` | 生成、校验、测试、覆盖记录与数据来源。 |

请依据同一批交付物的构建说明核验依赖和文件摘要。程序版本以 `version.json` 及运行时标识为准。历史版本的开发记录只对应各自版本。测试签发与正式发布使用独立身份。当前的实际构建、设备环境和未验项目见本批交付的核验记录。

## 来源与署名

- 星盒由 Fuyoo 与项目贡献者开发。许可见 [LICENSE](LICENSE)。[项目主页](https://github.com/Fuyoo-SC/StarBox)
- 星声播报基于 **是小黑咯** 的 [VerseCopilot](https://github.com/fuchunqing/VerseCopilot)。具体代码、音色与模型各按其来源和许可使用。
- 地点资料来自 [Star Citizen Wiki](https://api.star-citizen.wiki/developers)，跳跃门连通资料来自 [UEX](https://uexcorp.space/api/documentation/)。逐项来源和版本见 `reports`。第三方资料、图片和语音模型的使用范围以相应授权为准。

## English overview

StarBox 17.0.6 build 73 is a local test build. Run StarBridge on the game PC, request pairing in StarBox and approve each device on the PC. The panel supports manual cockpit controls, status announcements, eight-person squads and location-based route hints. Confirm your destination in the game. Use the delivery records for platform-specific test results and signing status.
