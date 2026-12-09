"""Face detection and embeddings, fully on our own server.

Uses OpenCV's YuNet detector (MIT) and SFace recogniser (Apache-2.0), both
licensed for commercial use. To swap engines later, keep the two public
functions (`detect_faces`, `embed_selfie`) and the embedding contract:
float32, L2-normalised, compared with cosine similarity.
"""

import threading
from dataclasses import dataclass
from pathlib import Path

import cv2
import numpy as np

from .config import get_settings

DETECTOR_FILE = "face_detection_yunet_2023mar.onnx"
RECOGNIZER_FILE = "face_recognition_sface_2021dec.onnx"

# Detection runs on a downscaled copy: big enough for faces at the back of a
# group photo, small enough to keep ~0.2s per image on CPU.
DETECT_MAX_SIDE = 1600
MIN_FACE_PX = 36
DETECT_SCORE = 0.8

_local = threading.local()


@dataclass
class DetectedFace:
    embedding: np.ndarray
    score: float
    area: float


def check_models() -> None:
    d = Path(get_settings().face_models_dir)
    if not (d / DETECTOR_FILE).exists() or not (d / RECOGNIZER_FILE).exists():
        raise RuntimeError(f"Face models missing in {d.resolve()}. Run: python scripts/download_models.py")


def _models():
    # cv2 model objects are not thread-safe; give each thread its own.
    if not hasattr(_local, "detector"):
        check_models()
        d = Path(get_settings().face_models_dir)
        det_path, rec_path = d / DETECTOR_FILE, d / RECOGNIZER_FILE
        _local.detector = cv2.FaceDetectorYN.create(str(det_path), "", (320, 320), DETECT_SCORE, 0.3, 5000)
        _local.recognizer = cv2.FaceRecognizerSF.create(str(rec_path), "")
    return _local.detector, _local.recognizer


def decode_image(data: bytes) -> np.ndarray:
    arr = np.frombuffer(data, dtype=np.uint8)
    img = cv2.imdecode(arr, cv2.IMREAD_COLOR)
    if img is None:
        raise ValueError("Not a readable image")
    return img


def _downscale(img: np.ndarray, max_side: int) -> np.ndarray:
    h, w = img.shape[:2]
    scale = max_side / max(h, w)
    if scale >= 1:
        return img
    return cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)


def detect_faces(img: np.ndarray) -> list[DetectedFace]:
    detector, recognizer = _models()
    small = _downscale(img, DETECT_MAX_SIDE)
    h, w = small.shape[:2]
    detector.setInputSize((w, h))
    _, rows = detector.detect(small)
    if rows is None:
        return []
    faces: list[DetectedFace] = []
    for row in rows:
        fw, fh = float(row[2]), float(row[3])
        if min(fw, fh) < MIN_FACE_PX:
            continue
        aligned = recognizer.alignCrop(small, row)
        feat = recognizer.feature(aligned).flatten().astype(np.float32)
        norm = np.linalg.norm(feat)
        if norm == 0:
            continue
        faces.append(DetectedFace(embedding=feat / norm, score=float(row[14]), area=fw * fh))
    return faces


def embed_selfie(data: bytes) -> np.ndarray:
    """Embedding of the largest face in a selfie. Raises ValueError if none found."""
    img = decode_image(data)
    faces = detect_faces(img)
    if not faces:
        raise ValueError("We could not find a face. Try a well-lit photo looking at the camera.")
    return max(faces, key=lambda f: f.area).embedding


def to_bytes(embedding: np.ndarray) -> bytes:
    return embedding.astype(np.float32).tobytes()


def from_bytes(blob: bytes) -> np.ndarray:
    return np.frombuffer(blob, dtype=np.float32)
