"""Shared helpers used by several routers."""

import threading
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

import numpy as np
from fastapi import HTTPException, status
from sqlalchemy import case, func, or_, select
from sqlalchemy.orm import Session

from . import faces, storage
from .config import get_settings
from .models import AccountType, Bucket, Face, Photo, PhotographerProfile, PhotoStatus
from .plans import GB
from .schemas import BucketOut, Design, GuestBranding, GuestEvent, ProfileOut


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


def profile_out(db: Session, profile: PhotographerProfile) -> ProfileOut:
    computed = ("logo_url", "storage_used_bytes")
    data = {c: getattr(profile, c) for c in ProfileOut.model_fields if c not in computed}
    return ProfileOut(**data, logo_url=logo_url(profile), storage_used_bytes=usage(db, profile.user_id)[0])


def counts_towards_limits():
    """Photos that take up room: all that arrived, and those that may still be on their way.

    An upload link works for an hour. A photo still `uploading` after that never arrived.
    """
    cutoff = datetime.now(timezone.utc) - timedelta(seconds=storage.PUT_EXPIRY_SECONDS)
    return or_(Photo.status != PhotoStatus.uploading, Photo.created_at > cutoff)


def usage(db: Session, user_id: int, bucket_id: int | None = None) -> tuple[int, int]:
    """Bytes of originals stored by a photographer, and the number of photos in one of their buckets."""
    return db.execute(
        select(
            func.coalesce(func.sum(Photo.size_bytes), 0),
            func.count(Photo.id).filter(Photo.bucket_id == bucket_id),
        )
        .join(Bucket, Bucket.id == Photo.bucket_id)
        .where(Bucket.photographer_id == user_id, counts_towards_limits())
    ).one()._tuple()


def plan_ended(profile: PhotographerProfile) -> bool:
    return profile.plan_ends_at is not None and aware(profile.plan_ends_at) <= datetime.now(timezone.utc)


def check_plan_active(profile: PhotographerProfile) -> None:
    """After a paid period, existing galleries stay up until their links expire, but nothing new can be added."""
    if plan_ended(profile):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "Your plan has ended. Renew it on the Plan page to add events and photos."
        )


def check_room(db: Session, profile: PhotographerProfile, bucket_id: int, files: int, size: int) -> None:
    """Refuse an upload that would pass the plan's photo or storage limit, or comes after the plan ended."""
    check_plan_active(profile)
    used, photos = usage(db, profile.user_id, bucket_id)
    room = max(profile.max_photos_per_bucket - photos, 0)
    if files > room:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            f"You chose {files:,} photos. This bucket can hold {profile.max_photos_per_bucket:,} and has room for {room:,} more.",
        )
    if profile.max_storage_gb is not None:
        left = max(profile.max_storage_gb * GB - used, 0)
        if size > left:
            raise HTTPException(
                status.HTTP_403_FORBIDDEN,
                f"You chose {size / GB:.2f} GB. Your plan has {profile.max_storage_gb} GB of storage with {left / GB:.2f} GB left.",
            )


def guest_branding(profile: PhotographerProfile) -> GuestBranding:
    if profile.account_type == AccountType.individual:  # a private person: their name and nothing else
        return GuestBranding(
            account_type="individual",
            studio_name=profile.studio_name,
            brand_color=profile.brand_color,
            tagline=None, phone=None, public_email=None, website=None, instagram=None, logo_url=None,
        )
    return GuestBranding(
        account_type="studio",
        studio_name=profile.studio_name,
        tagline=profile.tagline,
        phone=profile.phone,
        public_email=profile.public_email,
        website=profile.website,
        instagram=profile.instagram,
        brand_color=profile.brand_color,
        logo_url=logo_url(profile),
    )


def guest_event(db: Session, bucket: Bucket, profile: PhotographerProfile, for_owner: bool = False) -> GuestEvent:
    """Everything the guest page shows before a selfie. The design editor previews with the same data."""
    design = Design.model_validate(bucket.design or {})
    branding = guest_branding(profile)
    if branding.account_type == "individual" and not design.show_owner and not for_owner:
        branding.studio_name = ""  # they chose not to be named, so do not send it either
    ready = (Photo.bucket_id == bucket.id, Photo.status == PhotoStatus.ready)
    count = db.scalar(select(func.count(Photo.id)).where(*ready)) or 0
    # Photos deleted since the design was saved are simply left out.
    shown = design.photo_ids() | design.cover_ids()
    photos = db.execute(select(Photo.id, Photo.web_key, Photo.thumb_key).where(*ready, Photo.id.in_(shown))).all() if shown else []
    covers = {p.id: storage.presign_get(p.web_key) for p in photos if p.web_key and p.id in design.cover_ids()}
    return GuestEvent(
        name=bucket.name,
        event_date=bucket.event_date,
        photo_count=count,
        branding=branding,
        design=design,
        cover_url=covers.get(design.cover_photo_id),
        phone_cover_url=covers.get(design.phone_cover_photo_id),
        photo_urls={p.id: storage.presign_get(p.thumb_key) for p in photos if p.thumb_key and p.id in design.photo_ids()},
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
# We keep each bucket's matrix in memory, with what a match result needs from
# each photo, and rebuild it when the face count changes (the Lambda indexed
# more photos, or photos were deleted). The database is a long way from the
# API, so a match should cost one count query, not a reload.


@dataclass(frozen=True)
class IndexedPhoto:
    id: int
    filename: str
    original_key: str
    web_key: str
    thumb_key: str
    width: int | None
    height: int | None


@dataclass(frozen=True)
class _Index:
    face_count: int
    photo_ids: np.ndarray  # one per face
    matrix: np.ndarray  # faces x 128
    photos: dict[int, IndexedPhoto]


_cache: dict[int, _Index] = {}
_cache_lock = threading.Lock()


def match_counts(db: Session, bucket_id: int) -> tuple[int, int]:
    """Faces indexed and photos still being processed, in one round trip."""
    faces_q = select(func.count(Face.id)).where(Face.bucket_id == bucket_id).scalar_subquery()
    busy_q = (
        select(func.count(Photo.id))
        .where(Photo.bucket_id == bucket_id, Photo.status.in_((PhotoStatus.pending, PhotoStatus.processing)))
        .scalar_subquery()
    )
    face_count, busy = db.execute(select(faces_q, busy_q)).one()
    return face_count or 0, busy or 0


def _bucket_index(db: Session, bucket_id: int, face_count: int) -> _Index:
    with _cache_lock:
        hit = _cache.get(bucket_id)
    if hit and hit.face_count == face_count:
        return hit
    rows = db.execute(
        select(
            Face.photo_id, Face.embedding, Photo.filename, Photo.original_key,
            Photo.web_key, Photo.thumb_key, Photo.width, Photo.height,
        )
        .join(Photo, Photo.id == Face.photo_id)
        .where(Face.bucket_id == bucket_id, Photo.status == PhotoStatus.ready)
    ).all()
    photos = {
        r.photo_id: IndexedPhoto(r.photo_id, r.filename, r.original_key, r.web_key, r.thumb_key, r.width, r.height)
        for r in rows
        if r.web_key and r.thumb_key
    }
    rows = [r for r in rows if r.photo_id in photos]
    if rows:
        photo_ids = np.fromiter((r.photo_id for r in rows), dtype=np.int64, count=len(rows))
        matrix = np.vstack([faces.from_bytes(r.embedding) for r in rows])
    else:
        photo_ids = np.empty(0, dtype=np.int64)
        matrix = np.empty((0, 128), dtype=np.float32)
    # Keyed by the count the caller saw, so the next match with the same count is a hit.
    index = _Index(face_count, photo_ids, matrix, photos)
    with _cache_lock:
        _cache[bucket_id] = index
    return index


def match_photos(db: Session, bucket_id: int, selfie: np.ndarray, face_count: int) -> list[tuple[IndexedPhoto, float]]:
    """Photos containing the selfie's face, in upload order. face_count comes from match_counts.

    Not best match first: similarity changes a little with every selfie, which would shuffle the guest's photos.
    """
    index = _bucket_index(db, bucket_id, face_count)
    if len(index.photo_ids) == 0:
        return []
    sims = index.matrix @ selfie
    keep = sims >= get_settings().face_match_threshold
    best: dict[int, float] = {}
    for pid, sim in zip(index.photo_ids[keep].tolist(), sims[keep].tolist()):
        if sim > best.get(pid, -1.0):
            best[pid] = sim
    return [(index.photos[pid], best[pid]) for pid in sorted(best)]


def forget_bucket(bucket_id: int) -> None:
    with _cache_lock:
        _cache.pop(bucket_id, None)
