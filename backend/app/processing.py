"""Photo processing: turns one uploaded original into a web copy, a thumbnail and face embeddings.

Runs in the Lambda (app/lambda_handler.py), which SQS starts for every upload.
"""

import logging
from datetime import datetime, timezone

import cv2

from . import faces, storage, upload_sessions
from .db import SessionLocal
from .models import Face, Photo, PhotoStatus

log = logging.getLogger("clickque.processing")

WEB_MAX_SIDE = 1600
THUMB_MAX_SIDE = 480


def _jpeg(img, max_side: int, quality: int) -> bytes:
    h, w = img.shape[:2]
    scale = min(1.0, max_side / max(h, w))
    if scale < 1:
        img = cv2.resize(img, (int(w * scale), int(h * scale)), interpolation=cv2.INTER_AREA)
    ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, quality, cv2.IMWRITE_JPEG_PROGRESSIVE, 1])
    if not ok:
        raise ValueError("Could not encode JPEG")
    return buf.tobytes()


def process_photo(photo_id: int) -> bool:
    """Process one photo. True if it is ready, False if it failed or no longer exists."""
    db = SessionLocal()
    try:
        photo = db.get(Photo, photo_id)
        if photo is None:
            return False
        try:
            data = storage.get_bytes(photo.original_key)
            img = faces.decode_image(data)  # OpenCV applies EXIF rotation
            h, w = img.shape[:2]
            base = f"buckets/{photo.bucket_id}"
            web_key = f"{base}/web/{photo.id}.jpg"
            thumb_key = f"{base}/thumb/{photo.id}.jpg"
            storage.put_bytes(web_key, _jpeg(img, WEB_MAX_SIDE, 85), "image/jpeg")
            storage.put_bytes(thumb_key, _jpeg(img, THUMB_MAX_SIDE, 78), "image/jpeg")
            detected = faces.detect_faces(img)

            db.query(Face).filter(Face.photo_id == photo.id).delete()
            for f in detected:
                db.add(Face(photo_id=photo.id, bucket_id=photo.bucket_id, embedding=faces.to_bytes(f.embedding), score=f.score))
            photo.width, photo.height = w, h
            photo.web_key, photo.thumb_key = web_key, thumb_key
            photo.face_count = len(detected)
            photo.status = PhotoStatus.ready
            photo.error = None
        except Exception as e:  # keep going; the photographer can retry failed photos
            log.warning("photo %s failed: %s", photo_id, e)
            db.rollback()
            photo = db.get(Photo, photo_id)
            if photo is None:
                return False
            photo.status = PhotoStatus.failed
            photo.error = str(e)[:500]
        photo.processed_at = datetime.now(timezone.utc)
        ok = photo.status == PhotoStatus.ready
        db.commit()
        if photo.upload_session_id is not None:
            try:
                upload_sessions.refresh(db, photo.upload_session_id)
                db.commit()
            except Exception:  # upload stats must never fail the photo or make SQS retry it
                log.exception("photo %s: could not update upload session %s", photo_id, photo.upload_session_id)
                db.rollback()
        return ok
    finally:
        db.close()
