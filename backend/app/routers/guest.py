"""Public guest pages: event info, selfie matching, booking requests."""

from datetime import datetime, timezone

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .. import faces, services, storage
from ..db import get_db
from ..models import Booking, Bucket, Photo, PhotoStatus, User
from ..schemas import BookingIn, GuestEvent, GuestMatch, GuestMatchResult

router = APIRouter(prefix="/api/g", tags=["guest"])

SELFIE_MAX_BYTES = 12 * 1024 * 1024


def _live_bucket(db: Session, slug: str) -> Bucket:
    bucket = db.scalar(select(Bucket).where(Bucket.slug == slug))
    if bucket is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This link does not exist. Check it with your photographer.")
    owner = db.get(User, bucket.photographer_id)
    if owner is None or not owner.is_active:
        raise HTTPException(status.HTTP_410_GONE, "This gallery is no longer available.")
    if services.bucket_expires_at(bucket, owner.profile) <= datetime.now(timezone.utc):
        raise HTTPException(status.HTTP_410_GONE, "This gallery link has expired. Ask your photographer for a new one.")
    return bucket


@router.get("/{slug}", response_model=GuestEvent)
def event(slug: str, db: Session = Depends(get_db)):
    bucket = _live_bucket(db, slug)
    owner = db.get(User, bucket.photographer_id)
    count = db.scalar(
        select(func.count(Photo.id)).where(Photo.bucket_id == bucket.id, Photo.status == PhotoStatus.ready)
    )
    return GuestEvent(
        name=bucket.name,
        event_date=bucket.event_date,
        photo_count=count or 0,
        branding=services.guest_branding(owner.profile),
    )


@router.post("/{slug}/match", response_model=GuestMatchResult)
async def match(slug: str, selfie: UploadFile = File(...), db: Session = Depends(get_db)):
    """Find the guest's photos. The selfie is only held in memory, never stored."""
    bucket = _live_bucket(db, slug)
    data = await selfie.read()
    if not data:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Add a selfie first")
    if len(data) > SELFIE_MAX_BYTES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "That photo is too large. Try one under 12 MB.")
    try:
        embedding = await run_in_threadpool(faces.embed_selfie, data)
    except ValueError as e:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(e))

    ranked = await run_in_threadpool(services.match_photos, db, bucket.id, embedding)
    by_id = {}
    if ranked:
        ids = [pid for pid, _ in ranked]
        by_id = {p.id: p for p in db.scalars(select(Photo).where(Photo.id.in_(ids))).all()}

    matches = []
    for pid, sim in ranked:
        p = by_id.get(pid)
        if p is None or p.status != PhotoStatus.ready:
            continue
        matches.append(
            GuestMatch(
                id=p.id,
                thumb_url=storage.presign_get(p.thumb_key),
                web_url=storage.presign_get(p.web_key),
                download_url=storage.presign_get(p.original_key, download_name=p.filename),
                width=p.width,
                height=p.height,
                similarity=round(sim, 3),
            )
        )
    still_processing = db.scalar(
        select(func.count(Photo.id)).where(
            Photo.bucket_id == bucket.id, Photo.status.in_((PhotoStatus.pending, PhotoStatus.processing))
        )
    )
    return GuestMatchResult(matches=matches, still_processing=still_processing or 0)


@router.post("/{slug}/booking", status_code=201)
def book(slug: str, body: BookingIn, db: Session = Depends(get_db)):
    bucket = _live_bucket(db, slug)
    if body.website:  # honeypot
        return {"ok": True}
    if not body.email and not body.phone:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Add an email or phone number so the photographer can reach you")
    db.add(Booking(photographer_id=bucket.photographer_id, bucket_id=bucket.id, **body.model_dump(exclude={"website"})))
    db.commit()
    # TODO: notify the photographer by email (Resend) here.
    return {"ok": True}
