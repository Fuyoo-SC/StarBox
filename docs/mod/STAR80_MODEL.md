# Star-80 动作模型与按需模型包（2027-01-01）

本文记录把官方 35 动作 `star_command_action` 扩到我们 80 条指令（`android/voice-commands.tsv`）的训练、评测与打包过程。

## 1. 结构

- 由 `star_command_action.onnx` 反推：3×Conv2d(stride 2, 1→24→48→96) → Linear(480→128)+ReLU → BiGRU(128→256) → Linear(256→35)，320,931 参数。
- 保留原 21 个重合动作的 head 权重，其余 59 个动作新初始化后训练；导出 ONNX fp32 + 动态 int8，运行时优先 int8（int8 推理约 4–16ms/条，CPU）。
- 声音特征保持 `common.py` 的 40 mel / 400 FFT / 160 hop，`mel_stats` mean `-6.591438…`、std `5.698546…`；池化保持 时间维 logsumexp + sigmoid，按峰值帧排序。

## 2. 数据

| 数据 | 条数 | 说明 |
|---|---:|---|
| 基础 TTS | 3542 | Edge TTS 7 个中文音色；label 1200 / alias 1112 / variant 160 / combo 420 / neg 650 |
| 唤醒前缀 | 1284 | 星盒/小星盒/星际星盒/星盒星盒 + 指令 780，wake-only + 困难负样本 504 |
| HF 额外音色 | 538 | `csukuangfj/vits-zh-aishell3` 两个说话人，低信噪比风格，作为跨引擎扰动 |
| 评测·Yunxia | 259 | Edge `zh-CN-YunxiaNeural` 未参与训练：219 短语 + 40 负样本 |
| 评测·SAPI | 106 | Windows `Microsoft Huihui Desktop` 旧音色：80 label + 16 alias + 10 负样本 |

训练时对训练集做原始波形增广（语速/音高 ±12%、增益、白噪/低频噪、前后静音）并加轻度 mel SpecAugment；验证集按整句文本 hash 划分（约 12% 句子完全不在训练里）。

## 3. 训练与结果

| 阶段 | 训练集 | 验证集 exact（阈值≈0.4） | 备注 |
|---|---|---:|---|
| base（35 epoch） | 3542 | 48.7% | 仅基础 TTS |
| ft（15 epoch，取 best ep13） | 4826 + 增广 | 72.3% | 加唤醒前缀 + 波形增广 |
| **ft2（8 epoch，取 best ep2，采用）** | 5364 + 增广 | **74.0%** | 再加 HF 额外音色 |

最终模型 `star80_pack_final`（ft2 best ep2），逐类阈值在验证集基础上裁剪到 `[0.30, 0.40]`：

| 评测集 | 全对率（exact） | 未知指令误执行 |
|---|---:|---:|
| Yunxia（未见声音+未见引擎） | 90.9% | 1 / 40 |
| SAPI Huihui（差异更大的旧音色） | 75.0% | 0 / 10 |

- 失败样本大多是“top1 正确但置信度低于阈值”，手机端在动作结果为空时会用 ASR 文本 + 原有拼音/别名匹配兜底。
- 真实麦克风录音未纳入（用户无录音）；建议后续用真机误识别样本继续增广微调。

## 4. 按需下载包

桥接启动时只有 worker 代码，模型包首次安装时下载：

| 包 | 文件 | 大小 | SHA-256 | 内容 |
|---|---|---:|---|---|
| 核心 | `star80-core.zip` | 18,795,261 | `91edb0ff043d6fc38465529a3c0e8bb7fc06dd8038d2767cd9c7d91df6171a14` | `exported/star_command_action{.int8}.onnx`、meta（80 动作 + 阈值）、onnxruntime cp313 vendor、`pack.json` |
| 文本 | `star80-asr.zip` | 307,732,488 | `c4d7999ad0e5a31be4d32be8d24f4cf3c088c40e46421e5567444a19dacf2a4b` | Paraformer-zh int8 + tokens、punct-zh int8、sherpa-onnx 2.0.4 cp313 vendor |

- 默认下载源：`https://github.com/Chinese-Ma/StarBox/releases/download/v17.0.6-Alpha1261231_4/`，可用 `SB_STAR_PACK_BASE_URL` 或请求 `baseUrl` 覆盖，也支持 `SB_STAR_PACK_DIR` 本地目录离线安装。
- 桥接接口：`GET /api/assistant/star/status`、`POST /api/assistant/star/install|uninstall`、`POST /api/assistant/star/transcribe`（详见 `BRIDGE_STAR_INTEGRATION.md`）。
- 文本包作为可选安装：不装时只返回 80 动作结果；装了以后同时返回 Paraformer 文本，用作显示与低置信度兜底。sherpa 加载约 2.5–3.5s、峰值内存约 466MB。
- 模型元数据与导出报告见训练工作目录 `_work/star80/out/star80_pack_final/`（不随 git 提交，备份在 `D:\sb83\backup_20270101`）。
