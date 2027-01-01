# 星盒鸿蒙工程与网页资源

交付的 `entry/src/main/resources/rawfile/www` 含完整网页、图标、地点资料、静态签名和清单。ArkWeb 从内置 `www/index.html` 启动。联网时需要运行星桥的电脑逐台批准。网页资源随应用更新。此工程 ZIP 供开发者构建，安装到鸿蒙设备需要另备经过签名的 HAP。

内置页面使用保留地址 `http://starbox.harmony.invalid/index.html`。容器逐项映射包内资源，找不到的文件返回 404。请在星盒中输入电脑的局域网 IPv4 地址和星桥端口，例如 `http://192.168.1.8:8787`。设备管理仍在电脑上进行。手机电量由当前设备提供，读不到时不显示。此设计还需在鸿蒙实机上复验。[华为 ArkWeb 资源加载说明](https://developer.huawei.com/consumer/cn/doc/HarmonyOS-Guides/web-page-loading/)

## 核对版本和资源

本次产品版本为 `17.0.6-Alpha1261229_1`，测试渠道，构建 73。应用配置使用数字版本名 `17.0.6.73` 和递增版本码 `170006073`。两个模块清单使用规范化版本号 `17.0.6-alpha.1261229.1`。包名为 `com.scmfd.starbox`。随包的 `version.json` 记录版本映射，`reports/harmony-web.json` 逐项对照源文件路径和 SHA-256，`reports/data-sources.md` 说明地点资料来源和适用范围。[华为应用配置说明](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides-v5/app-configuration-file-V5/)

在完整源码根目录安装网页宿主的锁定依赖后，使用 Python 3.12 以上和 Node.js 24 运行以下命令。默认只核验并输出本次工程归档。加 `--sync` 才会保存旧目录、同步已核验的网页、重新逐文件对照并出包。每次选择新的输出目录。

```powershell
python -B -X utf8 harmony/sync.py --out ../work/harmony/check
python -B -X utf8 harmony/sync.py --sync --out ../work/harmony/rebuild
```

## 构建和安装

使用支持 API 12 的华为官方 Command Line Tools 或 DevEco Studio，按对应版本配置 JDK 和 SDK。解压工程到新的本地目录，在包含 `build-profile.json5` 的位置检查工具并构建。[华为工具获取说明](https://developer.huawei.com/consumer/cn/doc/harmonyos-guides/ide-commandline-get) [华为命令行构建说明](https://developer.huawei.com/consumer/cn/doc/HarmonyOS-Guides/ide-command-line-building-app/)

```powershell
ohpm --version
hvigorw --version
ohpm install
hvigorw --mode module -p product=default -p module=entry@default -p buildMode=release assembleHap --no-daemon
```

本工程不含签名配置。安装前由有权限的开发者在自己的构建副本中配置对应应用与测试设备的证书、Profile 和密钥。签发后核对真正安装包的包名、版本、证书、图标和内置网页摘要。设备上再分别验证首次启动、批准配对、只读遥测、页面切换、离线重开和撤权。只有已同步资源时，上述安装与运行项目均需补验。
