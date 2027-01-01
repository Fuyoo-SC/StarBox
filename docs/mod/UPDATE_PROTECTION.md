# StarBox 官方 OTA 更新禁用说明（语音增强构建）

日期：2027-01-01。目标：官方 GitHub / 星桥 OTA 更新流程永不替换或提示本自定义构建（官方发布由不同签名签发，且不含语音功能）。

## 禁用了什么

- **在线检查**：`UpdateChecker.check(boolean local, Checked callback)` 不再访问 GitHub API / Releases 或星桥 `/updates/`，不启动线程，直接回调
  `callback.done(null, false, "当前为语音增强构建，不支持官方在线更新，请到发布页手动更新")`（常量 `UpdateChecker.DISABLED`）。
- **下载/暂存/安装**：`UpdateChecker.download(Info, Staged)` 直接回调 `done(null, DISABLED)`，不会创建 `staged/` 临时包、不会校验或提交
  `PackageInstaller` 会话。`check()` 永不返回 `Info`，`MainActivity.candidate` 始终为 `null`，`onUpdateChoice(true,...)` 只提示“更新确认已失效”，
  `beginDownload/submitInstall/InstallJournal.commit` 无法被触发。
- **启动自动检查**：`MainActivity.silentUpdateCheck()` 改为空操作（连接成功后静默跳过，不弹任何气泡/错误）。
- **手动“检测新版本”按钮**：仍可见；点击后 `manualUpdateCheck()` 不再弹“选择更新源”，直接以“安卓更新”对话框显示上述中文说明与“关闭”。
- 类签名未变（`Checked`/`Staged`/`Info`/`Problem` 及静态工具方法均保留，`InstallJournal` 编译不受影响）；`UpdateChecker` 中旧的私有网络辅助方法成为
  不可达死代码，未删除以保持最小改动。

## 改动文件（仅 `D:\sb83\star83\android`）

- `android/java/com/scmfd/app/UpdateChecker.java`：新增 `DISABLED` 常量；`check()`、`download()` 改为立即回调错误，无网络/无安装。
- `android/java/com/scmfd/app/MainActivity.java`：`silentUpdateCheck()` 置空；`manualUpdateCheck()` 直接显示 `UpdateChecker.DISABLED`。

未改动 `app`、`tools`、`desktop` 及其他目录。

## 构建

```
SC_JDK=$S\_toolchain\jdk\jdk-17  SC_SDK=$S\_toolchain\sdk  (JDK bin 在 PATH)
powershell -NoProfile -ExecutionPolicy Bypass -File D:\sb83\star83\android\build-voice.ps1 ^
  -WorkDir D:\sb83\work -Keystore $S\_signing\starbox17-release.keystore
```
（`S=C:\Users\mayih\AppData\Roaming\com.qodercn.app.stable\remote-control\sessions\15edb4d56a28ddf7814f228e3f41087d\a679746afde42112dec79f0d`；仅 deprecation 提示，无编译错误。）

## 验证结果

- APK：`D:\sb83\work\out\StarBox.apk` = `StarBox-17.0.6-Alpha1261231_4.apk`，已复制到
  `D:\sb83\exe_stage\StarBox-17.0.6-Alpha1261231_4.apk`（三份字节一致）。
- 大小 121,956,705 bytes（116.31 MiB）。
- sha256 `550519056b172330a5136addb334d238c743d914ba1da5c2b482e4858382cd8a`。
- badging：`package: com.fuyoo.starbox versionCode='84' versionName='17.0.6-Alpha1261231_4'`，minSdk 24 / target 34。
- 签名（apksigner `--min-sdk-version 19`）：v1/v2/v3 true，v3.1/v4 false；证书 `CN=FUYOO StarBox, O=StarBox, C=CN`，
  SHA-256 `045a57a97eaac8368abbcfe774dd315046f6ea804501ad47cf238194a360d87c`（以 `045a57a9` 开头，与 v58 同证书）。
- `zipalign -c -p 4` 通过；`assets/asr/**` 12 个文件与 `lib/{arm64-v8a,armeabi-v7a}/{libonnxruntime.so,libsherpa-onnx-jni.so}` 4 个 .so 均在。
- `classes.dex` 含字符串 `当前为语音增强构建，不支持官方在线更新，请到发布页手动更新`。
- 语音相关单元测试（WakeWordsTest / VoiceCommandMatcherTest）不引用 UpdateChecker/MainActivity，未受影响。
