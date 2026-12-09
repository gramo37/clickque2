"""Download the OpenCV face models (YuNet + SFace) into FACE_MODELS_DIR."""

import os
import urllib.request
from pathlib import Path

# Same default as app.config.Settings.face_models_dir; kept import-free so the Docker build
# can fetch the models before the app code is copied (the layer then survives code changes).
DEFAULT_DIR = Path(__file__).resolve().parent.parent / "models"

BASE = "https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models"
FILES = {
    "face_detection_yunet_2023mar.onnx": f"{BASE}/face_detection_yunet/face_detection_yunet_2023mar.onnx",
    "face_recognition_sface_2021dec.onnx": f"{BASE}/face_recognition_sface/face_recognition_sface_2021dec.onnx",
}


def main() -> None:
    target = Path(os.environ.get("FACE_MODELS_DIR") or DEFAULT_DIR)
    target.mkdir(parents=True, exist_ok=True)
    for name, url in FILES.items():
        dest = target / name
        if dest.exists() and dest.stat().st_size > 100_000:
            print(f"ok  {name}")
            continue
        print(f"get {name}")
        urllib.request.urlretrieve(url, dest)
    print(f"Models ready in {target.resolve()}")


if __name__ == "__main__":
    main()
