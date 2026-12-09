"""Shared helpers used by several routers."""

import threading
from datetime import datetime, timedelta, timezone

import numpy as np
from sqlalchemy import case, func, select
from sqlalchemy.orm import Session

from . import faces, storage
from .config import get_settings
from .models import Bucket, Face, Photo, PhotographerProfile, PhotoStatus
from .schemas import BucketOut, GuestBranding, ProfileOut


def aware(dt: datetime) -> datetime:
    # SQLite returns naive datetimes; treat them as UTC.
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def bucket_expires_at(bucket: Bucket, profile: PhotographerProfile) -> datetime:
    # Computed from the photographer's current setting, so when the admin
    # changes link expiry it applies to existing links too.
    return aware(bucket.created_at) + timedelta(days=profile.link_expiry_days)


def share_url(slug: str) -> str:
    return f"{get_settings().frontend_url.rstrip('/')}/e/{slug}"


def logo_url(profile: PhotographerProfile) -> str | None:
    return storage.presign_get(profile.logo_key) if profile.logo_key else None


def profile_out(profile: PhotographerProfile) -> ProfileOut:
    data = {c: getattr(profile, c) for c in ProfileOut.model_fields if c != "logo_url"}
    return ProfileOut(**data, logo_url=logo_url(profile))


def guest_branding(profile: PhotographerProfile) -> GuestBranding:
    return GuestBranding(
        studio_name=profile.studio_name,
        tagline=profile.tagline,
        phone=profile.phone,
        public_email=profile.public_email,
        website=profile.website,
        instagram=profile.instagram,
        brand_color=profile.brand_color,
        logo_url=logo_url(profile),
    )


def bucket_counts(db: Session, bucket_ids: list[int]) -> dict[int, dict[str, int]]:
    if not bucket_ids:
        return {}
    in_flight = (PhotoStatus.pending, PhotoStatus.processing)
    rows = db.execute(
        select(
            Photo.bucket_id,
            func.count(Photo.id).filter(Photo.status != PhotoStatus.uploading),
            func.count(Photo.id).filter(Photo.status == PhotoStatus.ready),
            func.count(Photo.id).filter(Photo.status.in_(in_flight)),
            func.count(Photo.id).filter(Photo.status == PhotoStatus.failed),
        )
        .where(Photo.bucket_id.in_(bucket_ids))
        .group_by(Photo.bucket_id)
    ).all()
    out = {bid: {"photo": 0, "ready": 0, "pending": 0, "failed": 0} for bid in bucket_ids}
    for bid, total, ready, pending, failed in rows:
        out[bid] = {"photo": total, "ready": ready, "pending": pending, "failed": failed}
    return out


def bucket_out(db: Session, bucket: Bucket, profile: PhotographerProfile, counts=None) -> BucketOut:
    counts = counts or bucket_counts(db, [bucket.id])[bucket.id]
    expires = bucket_expires_at(bucket, profile)
    cover_key = db.scalar(
        select(Photo.thumb_key)
        .where(Photo.bucket_id == bucket.id, Photo.status == PhotoStatus.ready)
        .order_by(case((Photo.face_count > 0, 0), else_=1), Photo.id)
        .limit(1)
    )
    return BucketOut(
        id=bucket.id,
        name=bucket.name,
        event_date=bucket.event_date,
        slug=bucket.slug,
        share_url=share_url(bucket.slug),
        created_at=aware(bucket.created_at),
        expires_at=expires,
        is_expired=expires <= datetime.now(timezone.utc),
        photo_count=counts["photo"],
        ready_count=counts["ready"],
        pending_count=counts["pending"],
        failed_count=counts["failed"],
        cover_url=storage.presign_get(cover_key) if cover_key else None,
    )


# ---------- Face index cache ----------
#
# A wedding of 3,000 photos yields ~15,000 faces x 128 floats = ~7.5 MB.
# We keep each bucket's matrix in memory and rebuild it when the face count
# changes (i.e. the worker indexed more photos).

_cache: dict[int, tuple[int, np.ndarray, np.ndarray]] = {}
_cache_lock = threading.Lock()


def _bucket_index(db: Session, bucket_id: int) -> tuple[np.ndarray, np.ndarray]:
    count = db.scalar(select(func.count(Face.id)).where(Face.bucket_id == bucket_id)) or 0
    with _cache_lock:
        hit = _cache.get(bucket_id)
        if hit and hit[0] == count:
            return hit[1], hit[2]
    rows = db.execute(select(Face.photo_id, Face.embedding).where(Face.bucket_id == bucket_id)).all()
    if rows:
        photo_ids = np.fromiter((r[0] for r in rows), dtype=np.int64, count=len(rows))
        matrix = np.vstack([faces.from_bytes(r[1]) for r in rows])
    else:
        photo_ids = np.empty(0, dtype=np.int64)
        matrix = np.empty((0, 128), dtype=np.float32)
    with _cache_lock:
        _cache[bucket_id] = (len(rows), photo_ids, matrix)
    return photo_ids, matrix


def match_photos(db: Session, bucket_id: int, selfie: np.ndarray) -> list[tuple[int, float]]:
    """Photo ids containing the selfie's face, best match first."""
    photo_ids, matrix = _bucket_index(db, bucket_id)
    if len(photo_ids) == 0:
        return []
    sims = matrix @ selfie
    keep = sims >= get_settings().face_match_threshold
    best: dict[int, float] = {}
    for pid, sim in zip(photo_ids[keep].tolist(), sims[keep].tolist()):
        if sim > best.get(pid, -1.0):
            best[pid] = sim
    return sorted(best.items(), key=lambda kv: kv[1], reverse=True)


def forget_bucket(bucket_id: int) -> None:
    with _cache_lock:
        _cache.pop(bucket_id, None)
