# -*- coding: utf-8 -*-
"""语音助手扩展包：说话人向量（CAM++）worker，给远端声纹注册/校验用。
用 app/voice-assistant/vendor 里的 sherpa_onnx（与桥接自带 onnxruntime 1.17 兼容）。
"""
import base64
import json
import os
import sys
import time

_OUT = sys.stdout
sys.stdout = sys.stderr
HERE = os.path.dirname(os.path.abspath(__file__))
VENDOR = os.path.join(HERE, "vendor")
if VENDOR not in sys.path:
    sys.path.insert(0, VENDOR)
CORE = os.path.abspath(os.environ.get("SB_CORE_DIR") or os.path.join(HERE, "..", ".."))
MODEL = os.path.join(CORE, "voice", "models", "speaker", "3dspeaker_speech_campplus_sv_zh-cn_16k-common.onnx")

_ext = None
_dim = 0


def send(obj):
    _OUT.write(json.dumps(obj, ensure_ascii=False) + "\n")
    _OUT.flush()


def ensure_ext(threads=2):
    global _ext, _dim
    if _ext is not None:
        return _ext
    if not os.path.isfile(MODEL):
        raise RuntimeError("找不到声纹模型: " + MODEL)
    import sherpa_onnx
    cfg = sherpa_onnx.SpeakerEmbeddingExtractorConfig(
        model=MODEL, num_threads=max(1, int(threads or 2)), debug=False, provider="cpu")
    _ext = sherpa_onnx.SpeakerEmbeddingExtractor(cfg)
    _dim = int(_ext.dim)
    return _ext


def cmd_embed(req):
    import numpy as np
    t0 = time.time()
    raw = base64.b64decode(req.get("pcm") or "")
    if len(raw) < 8000:  # 至少 0.25s
        return {"ok": False, "error": "bad_audio", "message": "音频太短"}
    if len(raw) > 484000:
        return {"ok": False, "error": "bad_audio", "message": "音频太长"}
    ext = ensure_ext(req.get("threads") or 2)
    audio = np.frombuffer(raw, dtype="<i2").astype(np.float32) / 32768.0
    s = ext.create_stream()
    s.accept_waveform(16000, audio)
    s.input_finished()
    emb = [float(x) for x in ext.compute(s)]
    return {"ok": True, "embedding": emb, "dim": int(_dim), "ms": int((time.time() - t0) * 1000)}


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        req = {}
        try:
            req = json.loads(line)
            cmd = req.get("cmd")
            if cmd == "warmup":
                ext = ensure_ext(req.get("threads") or 2)
                res = {"ok": True, "dim": int(_dim), "ms": 0}
            elif cmd == "embed":
                res = cmd_embed(req)
            elif cmd == "status":
                res = {"ok": True, "pid": os.getpid(), "dim": int(_dim)}
            else:
                res = {"ok": False, "error": "unknown_cmd"}
            res["id"] = req.get("id")
        except Exception as e:
            res = {"ok": False, "error": "worker_error", "message": repr(e), "id": req.get("id")}
        send(res)


if __name__ == "__main__":
    send({"event": "started", "pid": os.getpid()})
    main()
