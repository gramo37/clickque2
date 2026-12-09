"""Find photos that never finished processing and send them to the queue again.

Used by the admin API (Processing page) and by scripts/enqueue_photos.py.

A photo counts as unprocessed when it is pending, failed, stuck in processing, or still `uploading`
with its file already in storage. Photos touched in the last IN_FLIGHT minutes are left alone:
they are most likely being uploaded or processed right now, and queuing them twice wastes a Lambda run.
"""

from datetime import datetime, timedelta, timezone

from sqlalchemy import and_, func, or_, select, update
from sqlalchemy.orm import Session

from . import jobs, storage
from .models import Bucket, Photo, PhotographerProfile, PhotoStatus, User

IN_FLIGHT = timedelta(minutes=15)

STATUSES = (PhotoStatus.uploading, PhotoStatus.pending, PhotoStatus.processing, PhotoStatus.failed)


def _queueable(now: datetime):
    """Not ready, and old enough that nothing should still be working on it."""
    cutoff = now - IN_FLIGHT
    return or_(
        Photo.status == PhotoStatus.failed,
        and_(Photo.status == PhotoStatus.processing, or_(Photo.processed_at.is_(None), Photo.processed_at < cutoff)),
        and_(Photo.status.in_((PhotoStatus.pending, PhotoStatus.uploading)), Photo.created_at < cutoff),
    )


def summary(db: Session) -> list[dict]:
    """Event buckets that have unprocessed photos, with counts by status. No storage calls, so it is fast."""
    queueable = _queueable(datetime.now(timezone.utc))
    rows = db.execute(
        select(
            Bucket.id,
            Bucket.name,
            PhotographerProfile.studio_name,
            User.email,
            *(func.count(Photo.id).filter(Photo.status == s) for s in STATUSES),
            func.count(Photo.id).filter(queueable),
            func.min(Photo.created_at),
        )
        .join(Bucket, Bucket.id == Photo.bucket_id)
        .join(User, User.id == Bucket.photographer_id)
        .outerjoin(PhotographerProfile, PhotographerProfile.user_id == User.id)
        .where(Photo.status != PhotoStatus.ready)
        .group_by(Bucket.id, Bucket.name, PhotographerProfile.studio_name, User.email)
        .order_by(func.min(Photo.created_at))
    ).all()
    return [
        {
            "bucket_id": bid,
            "bucket_name": name,
            "studio_name": studio,
            "photographer_email": email,
            "uploading": up,
            "pending": pend,
            "processing": proc,
            "failed": fail,
            "queueable": q,
            "oldest_at": oldest,
        }
        for bid, name, studio, email, up, pend, proc, fail, q, oldest in rows
    ]


def requeue(db: Session, bucket_id: int | None = None, dry_run: bool = False) -> dict:
    """Queue every settled unprocessed photo (optionally in one bucket).

    `uploading` photos are queued only if their file is in storage: the others were never uploaded.
    Returns {"considered", "queued", "missing_file"}.
    """
    q = select(Photo.id, Photo.status, Photo.original_key).where(_queueable(datetime.now(timezone.utc)))
    if bucket_id is not None:
        q = q.where(Photo.bucket_id == bucket_id)
    rows = db.execute(q.order_by(Photo.id)).all()
    ids, missing = [], 0
    for pid, st, key in rows:
        if st != PhotoStatus.uploading or (key and storage.object_exists(key)):
            ids.append(pid)
        else:
            missing += 1
    if dry_run or not ids:
        return {"considered": len(rows), "queued": 0 if not dry_run else len(ids), "missing_file": missing}
    db.execute(update(Photo).where(Photo.id.in_(ids)).values(status=PhotoStatus.pending, error=None))
    db.commit()
    return {"considered": len(rows), "queued": jobs.send_photos(ids), "missing_file": missing}
