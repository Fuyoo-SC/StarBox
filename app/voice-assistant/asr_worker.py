# -*- coding: utf-8 -*-
"""语音助手扩展包：faster-whisper 常驻 worker（stdin/stdout JSON 行协议）。
复用桥接运行时自带的 Python 与 voice/models/<name> 模型目录，不联网也能跑。
"""
import base64
import json
import os
import sys
import time

_OUT = sys.stdout
sys.stdout = sys.stderr
HERE = os.path.dirname(os.path.abspath(__file__))
CORE = os.path.abspath(os.environ.get("SB_CORE_DIR") or os.path.join(HERE, "..", ".."))
MODELS_DIR = os.path.join(CORE, "voice", "models")

_model = None
_model_key = ""


def send(obj):
    _OUT.write(json.dumps(obj, ensure_ascii=False) + "\n")
    _OUT.flush()


def resolve_model(name):
    n = str(name or "base").strip() or "base"
    if "/" in n or "\\" in n or ".." in n:
        n = "base"
    d = os.path.join(MODELS_DIR, n)
    if os.path.isfile(os.path.join(d, "model.bin")):
        return d, n
    d = os.path.join(MODELS_DIR, "base")
    if os.path.isfile(os.path.join(d, "model.bin")):
        return d, "base"
    raise RuntimeError("找不到 faster-whisper 模型目录: " + os.path.join(MODELS_DIR, n))


def ensure_model(name, threads=4):
    global _model, _model_key
    path, key = resolve_model(name)
    sig = key + "|" + str(int(threads or 4))
    if _model is not None and _model_key == sig:
        return _model, key
    from faster_whisper import WhisperModel
    if _model is not None:
        try: del _model
        except Exception: pass
        _model = None
    _model = WhisperModel(path, device="cpu", compute_type="int8", cpu_threads=max(1, int(threads or 4)))
    _model_key = sig
    return _model, key


def cmd_warmup(req):
    t0 = time.time()
    name = req.get("model") or "base"
    threads = req.get("threads") or 4
    _, key = ensure_model(name, threads)
    return {"ok": True, "model": key, "ms": int((time.time() - t0) * 1000)}


def cmd_transcribe(req):
    import numpy as np
    t0 = time.time()
    name = req.get("model") or "base"
    threads = req.get("threads") or 4
    model, key = ensure_model(name, threads)
    raw = base64.b64decode(req.get("pcm") or "")
    if len(raw) < 640:
        return {"ok": False, "error": "bad_audio", "message": "音频太短"}
    if len(raw) > 484000:
        return {"ok": False, "error": "bad_audio", "message": "音频太长（最多15秒）"}
    audio = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    prompt = str(req.get("prompt") or "").strip()
    lang = str(req.get("lang") or "zh").strip().lower() or "zh"
    beam = int(req.get("beamSize") or 1)
    try:
        segs, _ = model.transcribe(
            audio,
            language=lang,
            vad_filter=True,
            initial_prompt=(prompt if prompt else None),
            beam_size=max(1, min(5, beam)),
            condition_on_previous_text=False,
            temperature=0.0,
        )
        text = "".join(s.text for s in segs).strip()
    except Exception as e:
        return {"ok": False, "error": "asr_failed", "message": repr(e)}
    return {"ok": True, "text": text, "model": key, "ms": int((time.time() - t0) * 1000),
            "durationMs": int(len(raw) / 32)}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = {}
        try:
            req = json.loads(line)
            cmd = req.get("cmd")
            rid = req.get("id")
            if cmd == "warmup":
                res = cmd_warmup(req)
            elif cmd == "transcribe":
                res = cmd_transcribe(req)
            elif cmd == "status":
                res = {"ok": True, "pid": os.getpid(), "model": _model_key}
            else:
                res = {"ok": False, "error": "unknown_cmd"}
            res["id"] = rid
        except Exception as e:
            res = {"ok": False, "error": "worker_error", "message": repr(e), "id": req.get("id")}
        send(res)


if __name__ == "__main__":
    send({"event": "started", "pid": os.getpid()})
    main()
