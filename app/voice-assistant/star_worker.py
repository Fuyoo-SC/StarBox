# -*- coding: utf-8 -*-
"""Star-80 动作识别常驻 worker（stdin/stdout JSON 行协议）。

协议与 v58 语音助手扩展包 asr_worker.py 同款，方便 Node 桥接复用同一套 rpc：
  - stdout 只写协议 JSON，日志一律改道 stderr；启动先发 {"event":"started","pid":...}。
  - 模型首次 warmup/infer 时惰性加载，之后常驻；model_dir/threads/精度变化时才重载。

请求：
  {"id":1,"cmd":"warmup","model_dir":"...","threads":1,"prefer_int8":true}
  {"id":2,"cmd":"transcribe"|"infer","pcm":"<base64 PCM16 16k mono>","trim":true,"sampleRate":16000}
  {"id":3,"cmd":"status"}

响应：
  {"id":2,"ok":true,"actions":[...],"action_labels":[...],"action_probs":{...},
   "action_scores_all":{...},"action_frames":{...},"elapsedMs":..,"inferMs":..,
   "durationMs":..,"frames":..,"precision":"int8"}
  {"id":2,"ok":false,"error":"bad_audio"|"worker_error","message":"..."}

音频校验：PCM16 小端、16k 单声道、0.15–15 秒（太长/太短/非 16k 一律 bad_audio，不加载模型）。
"""
import base64
import binascii
import json
import os
import sys
import time

_OUT = sys.stdout
sys.stdout = sys.stderr  # 运行期日志/三方库输出全部走 stderr，协议只走 _OUT
HERE = os.path.dirname(os.path.abspath(__file__))
if HERE not in sys.path:
    sys.path.insert(0, HERE)
# sherpa-onnx 等额外依赖的 vendored site-packages（兼容 integration 与部署两种目录布局）
_vendors = [os.path.join(HERE, "vendor"), os.path.join(HERE, "star", "vendor"), os.environ.get("SB_STAR_VENDOR_DIR", "")]
for _v in _vendors:
    if _v and os.path.isdir(_v) and _v not in sys.path:
        sys.path.append(_v)

import star_runtime  # noqa: E402

SR = 16000
MIN_MS = 150
MAX_MS = 15000
MIN_BYTES = SR * 2 * MIN_MS // 1000      # 4800
MAX_BYTES = SR * 2 * MAX_MS // 1000      # 480000

_engine = None
_engine_key = ""
# 记住 warmup 成功的模型参数；后续不带 model_dir/threads 的 infer/transcribe 沿用，避免莫名重载
_cfg = {"model_dir": None, "threads": 1, "prefer_int8": True}


def send(obj):
    _OUT.write(json.dumps(obj, ensure_ascii=False) + "\n")
    _OUT.flush()


def log(msg):
    try:
        sys.stderr.write("[star_worker] " + str(msg) + "\n")
        sys.stderr.flush()
    except Exception:
        pass


def _flag(v, default=True):
    """兼容 JSON 布尔与 "0"/"false" 字符串。"""
    if v is None:
        return default
    if isinstance(v, bool):
        return v
    if isinstance(v, (int, float)):
        return bool(v)
    s = str(v).strip().lower()
    if s in ("0", "false", "no", "off", ""):
        return False
    return True


def _bad_audio(msg):
    return {"ok": False, "error": "bad_audio", "message": msg}


def _params_from_req(req):
    """从请求里取 (model_dir, threads, prefer_int8)，缺省项为 None。"""
    d = req.get("model_dir") or req.get("modelDir")
    d = d.strip() if isinstance(d, str) and d.strip() else None
    t = req.get("threads")
    try:
        t = max(1, int(t)) if t is not None else None
    except (TypeError, ValueError):
        t = None
    p = req.get("prefer_int8", req.get("preferInt8"))
    p = None if p is None else _flag(p, True)
    return d, t, p


def _effective_params(req):
    """请求参数优先，缺省回落到上次 warmup 成功记住的配置。"""
    d, t, p = _params_from_req(req)
    return (d if d is not None else _cfg["model_dir"],
            t if t is not None else _cfg["threads"],
            p if p is not None else _cfg["prefer_int8"])


def ensure_engine(model_dir=None, threads=1, prefer_int8=True):
    """惰性加载/复用常驻引擎；model_dir|threads|精度不变则直接返回已有实例。"""
    global _engine, _engine_key
    d = star_runtime.resolve_model_dir(model_dir)
    try:
        th = max(1, int(threads or 1))
    except (TypeError, ValueError):
        th = 1
    key = "%s|%d|%s" % (d, th, "int8" if prefer_int8 else "fp32")
    if _engine is not None and _engine_key == key:
        return _engine
    t0 = time.perf_counter()
    eng = star_runtime.StarActionEngine(model_dir=d, threads=th, prefer_int8=prefer_int8)  # 失败则保留旧会话
    if _engine is not None:
        log("reload engine: %s -> %s" % (_engine_key, key))
    log("engine loaded: %s (%s, %d actions) in %.1f ms" % (eng.model_path, eng.precision, eng.n_actions,
                                                         (time.perf_counter() - t0) * 1000.0))
    _engine = eng
    _engine_key = key
    return _engine


def cmd_warmup(req):
    global _cfg
    t0 = time.perf_counter()
    d, t, p = _params_from_req(req)
    use = {"model_dir": d, "threads": t if t is not None else 1, "prefer_int8": p if p is not None else True}
    eng = ensure_engine(use["model_dir"], use["threads"], use["prefer_int8"])
    # 空跑一段静音：把 onnxruntime 首次推理的分配/优化开销消化在预热里
    eng.classify_float([0.0] * SR, trim=False)
    _cfg = use  # 加载成功后才记住参数
    return {"ok": True, "ready": True, "modelDir": eng.model_dir, "precision": eng.precision,
            "actionCount": eng.n_actions,
            "elapsedMs": round((time.perf_counter() - t0) * 1000.0, 3)}


def _decode_audio(req):
    """校验并解码请求里的 pcm -> (raw_bytes, sample_rate) 或错误响应 dict。"""
    pcm = req.get("pcm")
    if not isinstance(pcm, str) or not pcm.strip():
        return None, _bad_audio("缺少 pcm（base64 PCM16 16k 单声道）")
    try:
        raw = base64.b64decode(pcm, validate=True)
    except (binascii.Error, ValueError):
        try:  # 容忍带换行/空格的 base64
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
        return sr  # 校验失败直接返回 bad_audio，不触发模型加载
    md, th, pr = _effective_params(req)
    try:
        eng = ensure_engine(md, th, pr)
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": "worker_error", "message": "模型加载失败: " + repr(e)}
    _cfg = {"model_dir": md, "threads": th, "prefer_int8": pr}
    trim = _flag(req.get("trim"), True)
    try:
        res = eng.classify_pcm16(raw, sample_rate=sr, trim=trim)
    except Exception as e:  # noqa: BLE001
        return {"ok": False, "error": "worker_error", "message": "推理失败: " + repr(e)}
    return {
        "ok": True,
        "actions": res["actions"],
        "action_labels": res["action_labels"],
        "action_probs": res["action_probs"],
        "action_scores_all": res["action_scores_all"],
        "action_frames": res["action_frames"],
        "elapsedMs": round((time.perf_counter() - t0) * 1000.0, 3),
        "inferMs": res["elapsed_ms"],
        "durationMs": res["duration_ms"],
        "frames": res["frames"],
        "precision": eng.precision,
    }


def cmd_status(_req):
    eng = _engine
    return {
        "ok": True,
        "pid": os.getpid(),
        "ready": eng is not None,
        "modelDir": eng.model_dir if eng else "",
        "precision": eng.precision if eng else "",
        "actionCount": eng.n_actions if eng else 0,
        "threads": eng.threads if eng else 0,
        "peakRssMB": round(star_runtime.peak_rss_mb(), 1),
    }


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
            elif cmd in ("transcribe", "infer"):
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
