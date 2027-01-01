# -*- coding: utf-8 -*-
"""Star-80 文本包（ASR Lite）常驻 worker：sherpa-onnx 2.0.4 + Paraformer-zh int8。

协议与 star_worker.py / v58 asr_worker.py 一致（stdin/stdout JSON 行）：
  - stdout 只写协议 JSON，日志走 stderr；启动先发 {"event":"started","pid":...}。
  - 识别器首次 warmup/transcribe 时惰性加载，之后常驻；model_dir/threads 变化才重载。
  - 标点模型（punct-zh/model.int8.onnx）可选：存在且请求未关闭时自动挂载，失败不影响识别。

请求：
  {"id":1,"cmd":"warmup","model_dir":"...","threads":2}
  {"id":2,"cmd":"transcribe","pcm":"<base64 PCM16 16k mono>","trim":false,"punc":true}
  {"id":3,"cmd":"status"}

响应：
  {"id":2,"ok":true,"text":"...","elapsedMs":..,"inferMs":..,"durationMs":..,"punct":true,"model":"paraformer-zh"}
  {"id":2,"ok":false,"error":"bad_audio"|"worker_error","message":"..."}

模型目录解析：请求 model_dir > 环境变量 SB_STAR_ASR_DIR > <core>/app/voice-assistant/star/asr，
目录内约定 paraformer-zh/{model.int8.onnx,tokens.txt}（也兼容直接放 model.int8.onnx + tokens.txt）
以及可选的 punct-zh/model.int8.onnx。
"""
import base64
import binascii
import json
import os
import sys
import time

_OUT = sys.stdout
sys.stdout = sys.stderr  # 协议只走 _OUT；库日志全部进 stderr
HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
# vendored sherpa-onnx（兼容 integration 与部署 <core>/app/voice-assistant/star/vendor 两种布局）
_vendors = [os.path.join(HERE, "vendor"), os.path.join(HERE, "star", "vendor"), os.environ.get("SB_STAR_VENDOR_DIR", "")]
for _v in _vendors:
    if _v and os.path.isdir(_v) and _v not in sys.path:
        sys.path.append(_v)

try:
    from star_runtime import peak_rss_mb, trim_silence
except Exception:  # 极端情况下也能独立跑
    def peak_rss_mb():
        return 0.0

    def trim_silence(x, thresh=0.008, pad=1600):
        return x

import numpy as np  # noqa: E402

SR = 16000
MIN_MS = 150
MAX_MS = 15000
MIN_BYTES = SR * 2 * MIN_MS // 1000      # 4800
MAX_BYTES = SR * 2 * MAX_MS // 1000      # 480000
DEFAULT_THREADS = 2

_rec = None
_punct = None
_rec_key = ""
_rec_info = {}
# 记住 warmup 成功的 model_dir / threads；后续不带这些参数的 transcribe 沿用，
# 避免识别中途因参数缺省而重载 243MB 模型（punc 只是开关标点后处理，不影响识别器）
_cfg = {"model_dir": None, "threads": DEFAULT_THREADS}


def send(obj):
    _OUT.write(json.dumps(obj, ensure_ascii=False) + "\n")
    _OUT.flush()


def log(msg):
    try:
        sys.stderr.write("[asr_lite_worker] " + str(msg) + "\n")
        sys.stderr.flush()
    except Exception:
        pass


def _flag(v, default=True):
    if v is None:
        return default
    if isinstance(v, bool):
        return v
    if isinstance(v, (int, float)):
        return bool(v)
    return str(v).strip().lower() not in ("0", "false", "no", "off", "")


def _bad_audio(msg):
    return {"ok": False, "error": "bad_audio", "message": msg}


# ---------------- 目录解析 ----------------
def _core_dir():
    env = os.environ.get("SB_CORE_DIR")
    if env:
        return os.path.abspath(env)
    return os.path.abspath(os.path.join(HERE, "..", ".."))


def resolve_asr_dir(model_dir=None):
    if model_dir:
        return os.path.abspath(os.fspath(model_dir))
    env = os.environ.get("SB_STAR_ASR_DIR")
    if env:
        return os.path.abspath(env)
    return os.path.join(_core_dir(), "app", "voice-assistant", "star", "asr")


def resolve_model_files(d):
    """在目录 d 里找 Paraformer-zh 模型与词表，返回 (model, tokens, name)。"""
    for sub, name in (("paraformer-zh", "paraformer-zh"), ("", "paraformer-zh")):
        base = os.path.join(d, sub) if sub else d
        tokens = os.path.join(base, "tokens.txt")
        for mf in ("model.int8.onnx", "model.onnx"):
            model = os.path.join(base, mf)
            if os.path.isfile(model) and os.path.isfile(tokens):
                return model, tokens, name
    raise FileNotFoundError("找不到 Paraformer-zh 模型（paraformer-zh/model.int8.onnx + tokens.txt）: " + d)


def resolve_punct_file(d):
    for rel in (("punct-zh", "model.int8.onnx"), ("punct-zh", "model.onnx"), ("punc-zh", "model.int8.onnx")):
        p = os.path.join(d, *rel)
        if os.path.isfile(p):
            return p
    return ""


# ---------------- 识别器 ----------------
def ensure_recognizer(model_dir=None, threads=DEFAULT_THREADS):
    """惰性加载/复用常驻识别器；标点模型存在就一并加载（是否加标点由请求里的 punc 决定）。"""
    global _rec, _punct, _rec_key, _rec_info
    d = resolve_asr_dir(model_dir)
    try:
        th = max(1, int(threads or DEFAULT_THREADS))
    except (TypeError, ValueError):
        th = DEFAULT_THREADS
    model, tokens, name = resolve_model_files(d)
    punct_path = resolve_punct_file(d)
    key = "%s|%d|%s" % (model, th, punct_path)
    if _rec is not None and _rec_key == key:
        return _rec, _punct, _rec_info
    import sherpa_onnx

    t0 = time.perf_counter()
    rec = sherpa_onnx.OfflineRecognizer.from_paraformer(
        paraformer=model, tokens=tokens, num_threads=th, sample_rate=SR, feature_dim=80,
        decoding_method="greedy_search", debug=False, provider="cpu")
    punct = None
    if punct_path:
        try:
            cfg = sherpa_onnx.OfflinePunctuationConfig(
                model=sherpa_onnx.OfflinePunctuationModelConfig(
                    ct_transformer=punct_path, num_threads=th, debug=False, provider="cpu"))
            punct = sherpa_onnx.OfflinePunctuation(cfg)
        except Exception as e:  # noqa: BLE001
            log("punctuation disabled: %r" % (e,))
            punct = None
    _rec, _punct, _rec_key = rec, punct, key
    _rec_info = {"model": name, "modelPath": model, "tokens": tokens, "modelDir": d,
                 "threads": th, "punct": punct_path if punct is not None else ""}
    log("recognizer loaded: %s (%s) in %.0f ms" % (model, "punct" if punct else "no-punct",
                                                   (time.perf_counter() - t0) * 1000.0))
    return _rec, _punct, _rec_info


def decode_text(rec, samples):
    """float32 波形 -> 文本。"""
    stream = rec.create_stream()
    stream.accept_waveform(SR, np.ascontiguousarray(samples, dtype=np.float32).reshape(-1))
    rec.decode_stream(stream)
    res = stream.result
    return res.text if hasattr(res, "text") else str(res)


# ---------------- 请求处理 ----------------
def _params_from_req(req):
    """从请求里取 (model_dir, threads)，缺省项为 None。"""
    d = req.get("model_dir") or req.get("modelDir")
    d = d.strip() if isinstance(d, str) and d.strip() else None
    t = req.get("threads")
    try:
        t = max(1, int(t)) if t is not None else None
    except (TypeError, ValueError):
        t = None
    return d, t


def _effective_params(req):
    """请求参数优先，缺省回落到上次 warmup 成功记住的配置。"""
    d, t = _params_from_req(req)
    return (d if d is not None else _cfg["model_dir"],
            t if t is not None else _cfg["threads"])


def cmd_warmup(req):
    global _cfg
    t0 = time.perf_counter()
    d, t = _params_from_req(req)
    use = {"model_dir": d, "threads": t if t is not None else DEFAULT_THREADS}
    rec, _punct_eng, info = ensure_recognizer(use["model_dir"], use["threads"])
    decode_text(rec, np.zeros(SR // 2, dtype=np.float32))  # 半秒静音热身
    _cfg = use  # 加载成功后才记住参数
    return {"ok": True, "ready": True, "model": info["model"], "modelDir": info["modelDir"],
            "punct": bool(info["punct"]), "elapsedMs": round((time.perf_counter() - t0) * 1000.0, 3)}


def _decode_audio(req):
    pcm = req.get("pcm")
    if not isinstance(pcm, str) or not pcm.strip():
        return None, _bad_audio("缺少 pcm（base64 PCM16 16k 单声道）")
    try:
        raw = base64.b64decode(pcm, validate=True)
    except (binascii.Error, ValueError):
        try:
            raw = base64.b64decode("".join(pcm.split()))
        except Exception:
            return None, _bad_audio("pcm base64 解码失败")
    sr_raw = req.get("sampleRate", req.get("sample_rate", SR))
    try:
        sr = int(sr_raw if sr_raw is not None else SR)
    except (TypeError, ValueError):
        return None, _bad_audio("sampleRate 非法: %r" % (sr_raw,))
    if sr != SR:
        return None, _bad_audio("仅支持 16k 采样率（收到 %d）" % sr)
    if len(raw) % 2 != 0:
        return None, _bad_audio("PCM16 字节数必须为偶数")
    if len(raw) < MIN_BYTES:
        return None, _bad_audio("音频太短（%.0f ms，至少 %d ms）" % (len(raw) / 32.0, MIN_MS))
    if len(raw) > MAX_BYTES:
        return None, _bad_audio("音频太长（%.1f 秒，最多 %d 秒）" % (len(raw) / 32000.0, MAX_MS // 1000))
    return raw, sr


def cmd_transcribe(req):
    global _cfg
    t0 = time.perf_counter()
    raw, sr = _decode_audio(req)
    if raw is None:
        return sr
    md, th = _effective_params(req)
    try:
        rec, punct_eng, info = ensure_recognizer(md, th)
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": "worker_error", "message": "模型加载失败: " + repr(e)}
    _cfg = {"model_dir": md, "threads": th}
    x = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    if _flag(req.get("trim"), False):
        x = trim_silence(x)
    use_punc = bool(_punct is not None) and _flag(req.get("punc"), True)
    try:
        t1 = time.perf_counter()
        text = decode_text(rec, x)
        if use_punc and punct_eng is not None:
            try:
                text = punct_eng.add_punctuation(text) or text
            except Exception as e:  # noqa: BLE001
                log("punctuation failed: %r" % (e,))
        infer_ms = (time.perf_counter() - t1) * 1000.0
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": "worker_error", "message": "识别失败: " + repr(e)}
    return {"ok": True, "text": text.strip(), "elapsedMs": round((time.perf_counter() - t0) * 1000.0, 3),
            "inferMs": round(infer_ms, 3), "durationMs": round(len(x) * 1000.0 / SR, 1),
            "punct": use_punc, "model": info["model"],
            "peakRssMB": round(peak_rss_mb(), 1)}


def cmd_status(_req):
    return {"ok": True, "pid": os.getpid(), "ready": _rec is not None,
            "modelDir": _rec_info.get("modelDir", ""), "model": _rec_info.get("model", ""),
            "threads": _rec_info.get("threads", 0), "punct": bool(_rec_info.get("punct")),
            "peakRssMB": round(peak_rss_mb(), 1)}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = {}
        try:
            req = json.loads(line)
            if not isinstance(req, dict):
                raise ValueError("request must be a JSON object")
            cmd = req.get("cmd")
            rid = req.get("id")
            if cmd == "warmup":
                res = cmd_warmup(req)
            elif cmd == "transcribe":
                res = cmd_transcribe(req)
            elif cmd == "status":
                res = cmd_status(req)
            else:
                res = {"ok": False, "error": "unknown_cmd", "message": "未知命令: %r" % (cmd,)}
            res["id"] = rid
        except Exception as e:  # noqa: BLE001
            res = {"ok": False, "error": "worker_error", "message": repr(e),
                   "id": req.get("id") if isinstance(req, dict) else None}
        send(res)


if __name__ == "__main__":
    send({"event": "started", "pid": os.getpid()})
    main()
