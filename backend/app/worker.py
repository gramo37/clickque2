"""Face worker: turns uploaded photos into thumbnails + face embeddings.

Polls the database for `pending` photos, so no queue service is needed.
Safe to run several worker processes against Postgres (rows are claimed
with SKIP LOCKED).
"""

import logging
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

import cv2
from sqlalchemy import select, update

from . import faces, storage
from .config import get_settings
from .db import SessionLocal, engine
from .models import Face, Photo, PhotoStatus

log = logging.getLogger("clickque.worker")

WEB_MAX_SIDE = 1600
THUMB_MAX_SIDE = 480
BATCH = 16
IDLE_SLEEP = 2.0
STALE_AFTER = timedelta(minutes=10)
# Uploads the browser never confirmed (tab closed, refresh, lost network): after this long, queue them if
# the file reached storage. After ABANDON_AFTER with no file, drop the row so it stops counting against limits.
UNCONFIRMED_AFTER = timedelta(minutes=15)
ABANDON_AFTER = timedelta(hours=2)
RECOVER_BATCH = 200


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
        return ok
    finally:
        db.close()


def _claim(limit: int) -> list[int]:
    db = SessionLocal()
    try:
        q = select(Photo.id).where(Photo.status == PhotoStatus.pending).order_by(Photo.id).limit(limit)
        if engine.dialect.name == "postgresql":
            q = q.with_for_update(skip_locked=True)
        ids = list(db.scalars(q).all())
        if ids:
            db.execute(update(Photo).where(Photo.id.in_(ids)).values(status=PhotoStatus.processing, processed_at=datetime.now(timezone.utc)))
        db.commit()
        return ids
    finally:
        db.close()


def _requeue_stale() -> None:
    """Photos stuck in `processing` (worker crashed mid-way) go back to the queue."""
    db = SessionLocal()
    try:
        cutoff = datetime.now(timezone.utc) - STALE_AFTER
        db.execute(
            update(Photo)
            .where(Photo.status == PhotoStatus.processing, Photo.processed_at < cutoff)
            .values(status=PhotoStatus.pending)
        )
        db.commit()
    finally:
        db.close()


def _recover_unconfirmed() -> None:
    """Photos stuck in `uploading`: queue the ones whose file is in storage, drop long-abandoned ones."""
    db = SessionLocal()
    try:
        now = datetime.now(timezone.utc)
        rows = db.execute(
            select(Photo.id, Photo.original_key, Photo.created_at)
            .where(Photo.status == PhotoStatus.uploading, Photo.created_at < now - UNCONFIRMED_AFTER)
            .order_by(Photo.id)
            .limit(RECOVER_BATCH)
        ).all()
        queued, dropped = [], []
        for pid, key, created in rows:
            if created.tzinfo is None:  # SQLite drops the zone; values are stored as UTC
                created = created.replace(tzinfo=timezone.utc)
            if storage.object_exists(key):
                queued.append(pid)
            elif created < now - ABANDON_AFTER:
                dropped.append(pid)
        if queued:
            db.execute(
                update(Photo)
                .where(Photo.id.in_(queued), Photo.status == PhotoStatus.uploading)
                .values(status=PhotoStatus.pending)
            )
        if dropped:
            db.query(Photo).filter(Photo.id.in_(dropped), Photo.status == PhotoStatus.uploading).delete(
                synchronize_session=False
            )
        db.commit()
        if queued or dropped:
            log.info("unconfirmed uploads: queued %d, dropped %d", len(queued), len(dropped))
    finally:
        db.close()


def run_forever(stop: threading.Event | None = None) -> None:
    stop = stop or threading.Event()
    threads = max(1, get_settings().worker_threads)
    log.info("face worker started with %d threads", threads)
    last_requeue = 0.0
    with ThreadPoolExecutor(max_workers=threads) as pool:
        while not stop.is_set():
            if time.monotonic() - last_requeue > 60:
                _requeue_stale()
                try:
                    _recover_unconfirmed()
                except Exception as e:  # storage hiccup: try again next minute
                    log.warning("recovering unconfirmed uploads failed: %s", e)
                last_requeue = time.monotonic()
            ids = _claim(BATCH)
            if not ids:
                stop.wait(IDLE_SLEEP)
                continue
            started = time.monotonic()
            list(pool.map(process_photo, ids))
            log.info("processed %d photos in %.1fs", len(ids), time.monotonic() - started)
