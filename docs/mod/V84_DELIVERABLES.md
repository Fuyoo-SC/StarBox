# v84 交付与验证记录（2027-01-01）

基于官方 `StarBox-Source-17.0.6-Alpha1261231_3`（build 83）的语音增强构建，versionCode 84 / `17.0.6-Alpha1261231_4`，签名沿用 v58 自签证书 `045a57a9…d87c`。

## 交付文件

| 文件 | 大小(字节) | SHA-256 |
|---|---:|---|
| `StarBox-17.0.6-Alpha1261231_4.apk` | 121,956,705 | `550519056b172330a5136addb334d238c743d914ba1da5c2b482e4858382cd8a` |
| `StarBridge-17.0.6-Alpha1261231_4.exe` | 270,510,148 | `c5da35812f97fc0a0d30ef79a262043a93376875a598a7d630bf319981fcb33c` |
| `star80-core.zip` | 18,795,261 | `91edb0ff043d6fc38465529a3c0e8bb7fc06dd8038d2767cd9c7d91df6171a14` |
| `star80-asr.zip` | 307,732,488 | `c4d7999ad0e5a31be4d32be8d24f4cf3c088c40e46421e5567444a19dacf2a4b` |

> 说明：社交服务端为独立闭源软件，不随本仓库或 Release 发布；服务端软件（含源代码、服务端程序、管理后台、接口与数据库结构等）著作权归服务端开发者/运营方所有。

内嵌 `runtime.zip`（StarBridge.exe 内）：203,814,091 字节，SHA-256 `270065ad0b2c1d533e9cff317f1ab6b1497bdd494ac9b79c26cc87732c8b5300`（内嵌 APK 摘要 `55051905…`）。

## 已做验证

- APK：badging 84 / `17.0.6-Alpha1261231_4`，`zipalign` 通过，v1/v2/v3 签名，证书与 v58 一致；12 个 `assets/asr`、4 个 `lib/<abi>/*.so`；`WakeWordsTest` 27/0、`VoiceCommandMatcherTest` 57/0。
- StarBridge.exe（隔离 profile + probe 端口 18788）：启动解压/校验通过；`/api/health` 返回 `17.0.6-Alpha1261231_4`/84/protocol 2；`/api/update` 返回自定义构建不可自动更新；`/api/assistant/star/status` 无令牌 401；`/app.apk` 下载 SHA-256 = APK 摘要 `55051905…`。
- 桥接 Star 端到端（最终 exe 解压出的 runtime + 内置 Python 3.13 + `SB_STAR_PACK_DIR` 本地包）：`install all` 成功；`transcribe` `xinghe_kaihudun.wav` → action `v_power_set_shields_on`（护盾全开）+ text “星河打开护盾。”；`dakaihudun.wav` → 护盾全开；`xinghe_qiluo.wav` → 收起起落架；`jintian_tianqi.wav` → 无动作；`uninstall all` 成功。
- 模型评测（ft2 best ep2，阈值裁剪 [0.30,0.40]）：未参与训练的 Yunxia 男声 259 条 = 90.9% 全对、未知误触发 1/40；Windows SAPI 旧音色 106 条 = 75.0% 全对、未知误触发 0/10。
- 社交服务器：`node --test` 26/26 通过；未部署（目标 VPS 154.202.118.63 重置期间 22 端口超时）。

## 已知限制

- 无真机/模拟器 UI 实测；真实麦克风未录音训练，主要靠 TTS（Edge 7 音色 + 唤醒前缀 + VITS aishell3 扰动）与波形增广。
- PC 本地网页面板（`app/public` 官方 v83 签名，未改哈希）仍显示 `17.0.6-Alpha1261231_3`；`StarBoxDesktop`（StarBox.exe）未重建。
- 官方 release 校验脚本不适用于本自定义构建（已放宽 web-manifest 签名版本校验，关闭官方 OTA）。
- 文本 ASR 包未安装时只返回动作；安装后返回 Paraformer 文本与标点（加载约 2.5–3.5s、峰值内存约 466MB）。
