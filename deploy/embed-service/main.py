import asyncio
import io
import os
import threading
from contextlib import asynccontextmanager

import numpy as np
import onnxruntime as ort
from fastapi import FastAPI, File, HTTPException, UploadFile
from huggingface_hub import hf_hub_download
from PIL import Image, ImageOps

MODEL_REPO = os.getenv("MODEL_REPO", "Xenova/siglip-base-patch16-224")
MODEL_FILE = os.getenv("MODEL_FILE", "onnx/vision_model_quantized.onnx")
MODEL_NAME = os.getenv("MODEL_NAME", "siglip-base-patch16-224")
IMAGE_SIZE = int(os.getenv("IMAGE_SIZE", "224"))
MAX_BYTES = 5 * 1024 * 1024
INTRA_THREADS = max(1, int(os.getenv("OMP_NUM_THREADS", "2")))

_session: ort.InferenceSession | None = None
_input_name: str = "pixel_values"
_model_lock = threading.Lock()
_load_error: str | None = None


def _get_session() -> ort.InferenceSession:
    global _session, _input_name, _load_error
    if _session is not None:
        return _session
    with _model_lock:
        if _session is not None:
            return _session
        try:
            model_path = hf_hub_download(repo_id=MODEL_REPO, filename=MODEL_FILE)
            opts = ort.SessionOptions()
            opts.intra_op_num_threads = INTRA_THREADS
            opts.inter_op_num_threads = 1
            opts.graph_optimization_level = ort.GraphOptimizationLevel.ORT_ENABLE_ALL
            sess = ort.InferenceSession(model_path, sess_options=opts, providers=["CPUExecutionProvider"])
            _input_name = sess.get_inputs()[0].name
            _session = sess
            _load_error = None
            return sess
        except Exception as exc:
            _load_error = str(exc)
            raise


def _preprocess(raw_bytes: bytes) -> np.ndarray:
    try:
        img = Image.open(io.BytesIO(raw_bytes))
        img = ImageOps.exif_transpose(img).convert("RGB")
    except Exception as exc:
        raise HTTPException(status_code=400, detail="Invalid or unreadable image.") from exc

    img = img.resize((IMAGE_SIZE, IMAGE_SIZE), Image.Resampling.BICUBIC)
    arr = np.asarray(img, dtype=np.float32) / 255.0
    # SigLIP normalization: mean=0.5, std=0.5
    arr = (arr - 0.5) / 0.5
    # HWC -> NCHW
    arr = np.transpose(arr, (2, 0, 1))[np.newaxis, ...]
    return np.ascontiguousarray(arr, dtype=np.float32)


def _extract_embedding(outputs: list[np.ndarray]) -> list[float]:
    # Prefer pooler_output (2D: [1, dim]) if present; otherwise mean-pool token output
    vec: np.ndarray | None = None
    for out in outputs:
        if isinstance(out, np.ndarray) and out.ndim == 2:
            vec = out[0]
            break
    if vec is None:
        vec = outputs[0][0].mean(axis=0)
    vec = vec.astype(np.float32)
    norm = float(np.linalg.norm(vec))
    if norm > 0:
        vec = vec / norm
    return vec.tolist()


@asynccontextmanager
async def lifespan(_app: FastAPI):
    try:
        _get_session()
    except Exception:
        # Container stays up so /health reports exact error instead of crash-looping
        pass
    yield


app = FastAPI(title="Album Hosting Embed Service", lifespan=lifespan)


@app.get("/health")
def health():
    ready = _session is not None
    return {
        "ok": ready,
        "model": MODEL_NAME,
        "repo": MODEL_REPO,
        "error": _load_error,
    }


@app.post("/embed")
async def embed(file: UploadFile = File(...)):
    raw = await file.read()
    if not raw:
        raise HTTPException(status_code=400, detail="Empty file.")
    if len(raw) > MAX_BYTES:
        raise HTTPException(status_code=413, detail="Image exceeds 5 MB limit.")

    try:
        sess = _get_session()
    except Exception as exc:
        raise HTTPException(status_code=503, detail=f"Model unavailable: {exc}") from exc

    tensor = _preprocess(raw)
    outputs = await asyncio.to_thread(sess.run, None, {_input_name: tensor})
    embedding = _extract_embedding(outputs)
    return {
        "model": MODEL_NAME,
        "dim": len(embedding),
        "embedding": embedding,
    }
