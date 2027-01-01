# -*- coding: utf-8 -*-
"""Star-80 动作识别运行期：纯 numpy + onnxruntime，CPU、单线程、低内存。

适配自 base/star_model/star_runtime.py 的 Star-Command 动作分支（classify_actions）：
  - 去掉唤醒 / CTC / catalog 闭集映射依赖，只保留 80 动作多标签分类；
  - 特征数学与 base common.log_mel_numpy / tools/featlib.log_mel 完全一致（此处内联，无外部依赖）；
  - 模型目录可配置：meta=star_command_action_meta.json，模型=star_command_action[.int8].onnx。

推理口径（与 base 一致）：
  log-mel [40,T] -> ONNX logits [T',A] -> 时间维 logsumexp 池化 -> sigmoid
  每个动作按自己的阈值过滤（meta.thresholds，缺省回退 meta.threshold），
  按峰值帧升序（同帧按概率降序）排序，最多保留 MAX_ACTIONS 个。

CLI 自测：
  python star_runtime.py <wav> [--model-dir DIR] [--fp32] [--threads 1] [--no-trim]
"""
from __future__ import annotations

import json
import os
import sys
import time
import wave
from pathlib import Path

import numpy as np

# ---------------- 音频 / 特征超参数（与训练、base common.py 一致，改动需重训） ----------------
SR = 16000
N_FFT = 400          # 25 ms
HOP = 160            # 10 ms
WIN = 400
N_MELS = 40
F_MIN = 20.0
F_MAX = 7600.0

META_FILE = "star_command_action_meta.json"
MODEL_FP32 = "star_command_action.onnx"
MODEL_INT8 = "star_command_action.int8.onnx"

MAX_ACTIONS = 8      # 单句最多返回的动作数
MIN_SAMPLES = 400    # 与 base classify_actions 一致：不足 400 样本补零

_WINDOW = np.hanning(WIN).astype(np.float32)


def _hz_to_mel(f):
    return 2595.0 * np.log10(1.0 + np.asarray(f, dtype=np.float64) / 700.0)


def _mel_to_hz(m):
    return 700.0 * (10.0 ** (np.asarray(m, dtype=np.float64) / 2595.0) - 1.0)


def _make_mel_filterbank(sr: int = SR, n_fft: int = N_FFT, n_mels: int = N_MELS,
                         fmin: float = F_MIN, fmax: float = F_MAX) -> np.ndarray:
    """HTK mel 三角滤波器组，[n_mels, n_fft//2+1]，float32。"""
    n_bins = n_fft // 2 + 1
    fft_freqs = np.linspace(0.0, sr / 2.0, n_bins)
    mel_pts = np.linspace(_hz_to_mel(fmin), _hz_to_mel(fmax), n_mels + 2)
    hz_pts = _mel_to_hz(mel_pts)
    fb = np.zeros((n_mels, n_bins), dtype=np.float32)
    for i in range(n_mels):
        left, center, right = hz_pts[i], hz_pts[i + 1], hz_pts[i + 2]
        up = (fft_freqs - left) / max(center - left, 1e-9)
        down = (right - fft_freqs) / max(right - center, 1e-9)
        fb[i] = np.maximum(0.0, np.minimum(up, down))
    return fb


MEL_FB = _make_mel_filterbank()  # [40, 201]


# ---------------- 特征 / 音频工具 ----------------
def log_mel(wav: np.ndarray, mean: float = 0.0, std: float = 1.0) -> np.ndarray:
    """[N] float32 波形 -> [N_MELS, T] 归一化 log-mel（与 featlib.log_mel 逐位一致）。"""
    x = np.asarray(wav, dtype=np.float32).reshape(-1)
    if x.size < WIN:
        x = np.pad(x, (0, WIN - x.size))
    frames = np.lib.stride_tricks.sliding_window_view(x, WIN)[::HOP]
    spec = np.fft.rfft(frames * _WINDOW, axis=1)
    power = spec.real.astype(np.float32) ** 2 + spec.imag.astype(np.float32) ** 2
    mel = power @ MEL_FB.T
    lm = np.log(mel + 1e-6)
    lm = (lm - float(mean)) / float(std)
    return lm.T.astype(np.float32)  # [40, T]


def trim_silence(x: np.ndarray, thresh: float = 0.008, pad: int = 1600) -> np.ndarray:
    """掐掉首尾静音，保留 pad 样本余量（与 tools/featlib.trim_silence 一致）。"""
    x = np.asarray(x, dtype=np.float32).reshape(-1)
    if x.size == 0:
        return x
    idx = np.where(np.abs(x) > thresh)[0]
    if idx.size == 0:
        return x[:SR]
    a = max(0, int(idx[0]) - pad)
    b = min(x.size, int(idx[-1]) + pad)
    return x[a:b]


def resample_linear(x: np.ndarray, orig_sr: int, target_sr: int = SR) -> np.ndarray:
    """线性插值重采样兜底（worker 只接受 16k，此处仅给 CLI 读非常规 wav 用）。"""
    x = np.asarray(x, dtype=np.float32).reshape(-1)
    if orig_sr == target_sr or x.size == 0:
        return x
    n = max(1, int(round(len(x) * target_sr / float(orig_sr))))
    src = np.linspace(0, len(x) - 1, n)
    return np.interp(src, np.arange(len(x)), x).astype(np.float32)


def pcm16_to_float(pcm: bytes | bytearray | memoryview) -> np.ndarray:
    """PCM16 小端字节 -> [-1,1) float32。"""
    raw = bytes(pcm)
    if len(raw) % 2 != 0:
        raise ValueError("PCM16 字节数必须为偶数")
    return np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0


# ---------------- 模型目录解析 ----------------
def core_dir() -> str:
    """桥接核心目录：优先 SB_CORE_DIR，否则按部署位置 <core>/app/voice-assistant/ 回退两级。"""
    env = os.environ.get("SB_CORE_DIR")
    if env:
        return os.path.abspath(env)
    here = os.path.dirname(os.path.abspath(__file__))
    return os.path.abspath(os.path.join(here, "..", ".."))


def default_model_dir() -> str:
    env = os.environ.get("SB_STAR_MODEL_DIR")
    if env:
        return os.path.abspath(env)
    return os.path.join(core_dir(), "app", "voice-assistant", "star", "exported")


def resolve_model_dir(model_dir: str | os.PathLike | None = None) -> str:
    if model_dir:
        return os.path.abspath(os.fspath(model_dir))
    return default_model_dir()


def peak_rss_mb() -> float:
    """当前进程峰值物理内存（MB）；非 Windows 或取不到时返回 0。"""
    try:
        import ctypes
        import ctypes.wintypes as wt

        class _PMC(ctypes.Structure):
            _fields_ = [
                ("cb", wt.DWORD), ("PageFaultCount", wt.DWORD),
                ("PeakWorkingSetSize", ctypes.c_size_t), ("WorkingSetSize", ctypes.c_size_t),
                ("QuotaPeakPagedPoolUsage", ctypes.c_size_t), ("QuotaPagedPoolUsage", ctypes.c_size_t),
                ("QuotaPeakNonPagedPoolUsage", ctypes.c_size_t), ("QuotaNonPagedPoolUsage", ctypes.c_size_t),
                ("PagefileUsage", ctypes.c_size_t), ("PeakPagefileUsage", ctypes.c_size_t),
            ]

        pmc = _PMC()
        pmc.cb = ctypes.sizeof(_PMC)
        k32 = ctypes.windll.kernel32
        k32.GetCurrentProcess.restype = wt.HANDLE
        psapi = ctypes.windll.psapi
        psapi.GetProcessMemoryInfo.argtypes = [wt.HANDLE, ctypes.POINTER(_PMC), wt.DWORD]
        psapi.GetProcessMemoryInfo.restype = wt.BOOL
        if psapi.GetProcessMemoryInfo(k32.GetCurrentProcess(), ctypes.byref(pmc), pmc.cb):
            return pmc.PeakWorkingSetSize / 1048576.0
    except Exception:
        pass
    return 0.0


# ---------------- 动作识别引擎 ----------------
class StarActionEngine:
    """Star-80 动作多标签分类引擎（常驻会话，CPU）。"""

    def __init__(self, model_dir: str | os.PathLike | None = None, threads: int = 1,
                 prefer_int8: bool = True):
        try:
            import onnxruntime as ort
        except Exception as e:  # noqa: BLE001
            raise RuntimeError("StarActionEngine 需要 onnxruntime（pip install onnxruntime），CPU 即可") from e
        self._ort = ort
        self.threads = max(1, int(threads or 1))
        self.model_dir = resolve_model_dir(model_dir)

        meta_path = os.path.join(self.model_dir, META_FILE)
        if not os.path.isfile(meta_path):
            raise FileNotFoundError("找不到 Star 动作模型 meta: " + meta_path)
        self.meta = json.loads(Path(meta_path).read_text(encoding="utf-8"))
        self.action_ids: list[str] = [str(a) for a in self.meta["action_ids"]]
        self.n_actions = len(self.action_ids)
        self.canon: dict[str, str] = {str(k): str(v) for k, v in (self.meta.get("canon") or {}).items()}
        stats = self.meta["mel_stats"]
        self.mean = float(stats["mean"])
        self.std = float(stats["std"])
        self.threshold = float(self.meta.get("threshold", 0.5))
        self.thresholds: list[float] = self._load_thresholds(self.meta.get("thresholds"))

        self.model_path = self._pick_model(bool(prefer_int8))
        self.precision = "int8" if ".int8." in os.path.basename(self.model_path) else "fp32"
        self.sess = self._session(self.model_path)
        self.input_name = self.sess.get_inputs()[0].name  # 导出约定为 "mel"

    # ---- 配置 ----
    def _load_thresholds(self, raw) -> list[float]:
        """逐动作阈值：支持 list（与 action_ids 等长）或 {id: th}；缺失/非法回退单一阈值。"""
        out: list[float] = []
        for i, aid in enumerate(self.action_ids):
            v = None
            if isinstance(raw, dict):
                v = raw.get(aid)
            elif isinstance(raw, (list, tuple)) and i < len(raw):
                v = raw[i]
            try:
                v = float(v)
            except (TypeError, ValueError):
                v = self.threshold
            if v != v:  # NaN
                v = self.threshold
            out.append(v)
        return out

    def _pick_model(self, prefer_int8: bool) -> str:
        fp32 = os.path.join(self.model_dir, MODEL_FP32)
        int8 = os.path.join(self.model_dir, MODEL_INT8)
        if prefer_int8 and os.path.isfile(int8):
            return int8
        if os.path.isfile(fp32):
            return fp32
        if os.path.isfile(int8):
            return int8
        raise FileNotFoundError(f"找不到 Star 动作模型 {fp32} / {int8}")

    def _session(self, path: str):
        ort = self._ort
        so = ort.SessionOptions()
        so.intra_op_num_threads = self.threads
        so.inter_op_num_threads = 1
        so.execution_mode = ort.ExecutionMode.ORT_SEQUENTIAL
        so.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
        so.add_session_config_entry("session.intra_op.allow_spinning", "0")
        return ort.InferenceSession(path, so, providers=["CPUExecutionProvider"])

    def label_of(self, aid: str) -> str:
        return self.canon.get(aid, aid)

    # ---- 推理 ----
    def classify_float(self, x, trim: bool = False) -> dict:
        """float32 波形（[-1,1]）-> 动作列表。trim=True 时先掐首尾静音。"""
        wav = np.asarray(x, dtype=np.float32).reshape(-1)
        if trim:
            wav = trim_silence(wav)
        if wav.size < MIN_SAMPLES:
            wav = np.pad(wav, (0, MIN_SAMPLES - wav.size))
        feat = log_mel(wav, self.mean, self.std)  # [40, T]
        t0 = time.perf_counter()
        logits = self.sess.run(None, {self.input_name: feat[None, None, :, :].astype(np.float32)})[0][0]  # [T',A]
        elapsed_ms = (time.perf_counter() - t0) * 1000.0
        # 时间维 logsumexp 池化 + sigmoid（与 base classify_actions 逐行一致）
        m = logits.max(axis=0)
        pooled = m + np.log(np.exp(logits - m).sum(axis=0) + 1e-12)
        probs = 1.0 / (1.0 + np.exp(-pooled))
        frames = logits.argmax(axis=0)
        n = min(len(self.action_ids), int(probs.shape[0]))
        cand = [i for i in range(n) if float(probs[i]) >= self.thresholds[i]]
        cand.sort(key=lambda i: (int(frames[i]), -float(probs[i])))  # 按峰值帧还原组合子句顺序
        cand = cand[:MAX_ACTIONS]
        actions = [self.action_ids[i] for i in cand]
        return {
            "actions": actions,
            "action_labels": [self.label_of(a) for a in actions],
            "action_probs": {self.action_ids[i]: round(float(probs[i]), 5) for i in cand},
            "action_scores_all": {self.action_ids[i]: round(float(probs[i]), 5) for i in range(n)},
            "action_frames": {self.action_ids[i]: int(frames[i]) for i in cand},
            "elapsed_ms": round(elapsed_ms, 3),
            "duration_ms": round(len(wav) * 1000.0 / SR, 1),
            "frames": int(feat.shape[1]),
        }

    def classify_pcm16(self, pcm_bytes: bytes | bytearray | memoryview, sample_rate: int = SR,
                       trim: bool = True) -> dict:
        """PCM16 字节（默认 16k 单声道）-> 动作列表。"""
        x = pcm16_to_float(pcm_bytes)
        sr = int(sample_rate or SR)
        if sr != SR:
            x = resample_linear(x, sr, SR)
        return self.classify_float(x, trim=trim)


# ---------------- CLI 自测 ----------------
def _read_wav(path: str):
    """读 PCM16 wav -> (float32, sr)；多声道取均值。"""
    with wave.open(path, "rb") as w:
        ch, sw, sr, n = w.getnchannels(), w.getsampwidth(), w.getframerate(), w.getnframes()
        raw = w.readframes(n)
    if sw != 2:
        raise ValueError(f"只支持 PCM16 wav（sampwidth={sw}）: {path}")
    x = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    if ch > 1:
        x = x.reshape(-1, ch).mean(axis=1)
    return x.astype(np.float32), sr


def _main(argv: list[str]) -> int:
    if hasattr(sys.stdout, "reconfigure"):
        try:
            sys.stdout.reconfigure(errors="replace")
        except Exception:
            pass
    args = list(argv[1:])
    wav_path, model_dir, threads, prefer_int8, trim = None, None, 1, True, True
    i = 0
    while i < len(args):
        a = args[i]
        if a == "--model-dir" and i + 1 < len(args):
            model_dir = args[i + 1]; i += 2
        elif a == "--threads" and i + 1 < len(args):
            threads = int(args[i + 1]); i += 2
        elif a == "--fp32":
            prefer_int8 = False; i += 1
        elif a == "--no-trim":
            trim = False; i += 1
        elif a in ("-h", "--help"):
            print(__doc__)
            return 0
        elif wav_path is None:
            wav_path = a; i += 1
        else:
            print("未知参数:", a, file=sys.stderr)
            return 2
    if not wav_path:
        print(__doc__)
        return 2
    eng = StarActionEngine(model_dir=model_dir, threads=threads, prefer_int8=prefer_int8)
    x, sr = _read_wav(wav_path)
    if sr != SR:
        x = resample_linear(x, sr, SR)
    res = eng.classify_float(x, trim=trim)
    print(f"model: {eng.precision} ({eng.n_actions} actions) {eng.model_path}")
    print(f"wav: {os.path.basename(wav_path)} input={len(x) * 1000.0 / SR:.0f} ms "
          f"used={res['duration_ms']:.0f} ms frames={res['frames']} infer={res['elapsed_ms']:.2f} ms")
    if not res["actions"]:
        print("top: (无动作超过阈值)")
    for k, (aid, lab) in enumerate(zip(res["actions"], res["action_labels"]), 1):
        print(f"top{k}: {aid} {lab} p={res['action_probs'][aid]} frame={res['action_frames'][aid]}")
    return 0


if __name__ == "__main__":
    sys.exit(_main(sys.argv))
