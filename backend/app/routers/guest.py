"""Public guest pages: event info, selfie matching, booking requests."""

import asyncio
import base64
import hashlib
import hmac
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from fastapi.concurrency import run_in_threadpool
from sqlalchemy import select
from sqlalchemy.orm import Session

from .. import faces, services, storage
from ..db import get_db
from ..models import AccountType, Booking, Bucket, Photo, PhotographerProfile, PhotoStatus, User
from ..config import get_settings
from ..schemas import BookingIn, GuestEvent, GuestLinks, GuestLinksIn, GuestMatch, GuestMatchResult, GuestPhotoLinks

router = APIRouter(prefix="/api/g", tags=["guest"])

SELFIE_MAX_BYTES = 12 * 1024 * 1024
# Signing a storage link costs about 1 ms, so /match signs thumbnails for the first page only.
# The guest page asks /links for the next pages, and for full-size and download links on demand.
FIRST_PAGE = 60


def _photo_token(bucket_id: int, photo_id: int) -> str:
    """Proves /match showed this photo to the guest, so /links cannot be used to list a whole gallery."""
    key = hashlib.sha256(b"guest-photo:" + get_settings().jwt_secret.encode()).digest()
    mac = hmac.new(key, f"{bucket_id}:{photo_id}".encode(), hashlib.sha256).digest()
    return base64.urlsafe_b64encode(mac[:16]).rstrip(b"=").decode()


def _live_bucket(db: Session, slug: str) -> tuple[Bucket, PhotographerProfile]:
    """The gallery and its photographer's profile, in one round trip: the database is far from the API."""
    row = db.execute(
        select(Bucket, User.is_active, PhotographerProfile)
        .join(User, User.id == Bucket.photographer_id)
        .outerjoin(PhotographerProfile, PhotographerProfile.user_id == User.id)
        .where(Bucket.slug == slug)
    ).first()
    if row is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This link does not exist. Check it with the person who sent it.")
    bucket, active, profile = row
    if not active or profile is None:
        raise HTTPException(status.HTTP_410_GONE, "This gallery is no longer available.")
    if bucket.photos_deleted_at is not None:
        services.forget_bucket(bucket.id)  # its face signatures may still be in memory
        raise HTTPException(status.HTTP_410_GONE, "The photos in this gallery have been deleted.")
    expires = services.bucket_expires_at(bucket, profile)
    if expires is not None and expires <= datetime.now(timezone.utc):
        raise HTTPException(status.HTTP_410_GONE, "This gallery link has expired. Ask the person who sent it for a new one.")
    return bucket, profile


@router.get("/{slug}", response_model=GuestEvent)
def event(slug: str, db: Session = Depends(get_db)):
    bucket, profile = _live_bucket(db, slug)
    return services.guest_event(db, bucket, profile)


@router.post("/{slug}/match", response_model=GuestMatchResult)
async def match(slug: str, selfie: UploadFile = File(...), db: Session = Depends(get_db)):
    """Find the guest's photos. The selfie is only held in memory, never stored.

    Two database round trips when the face index is cached: the gallery check, and one count query
    that runs while the selfie is being read.
    """
    bucket, _ = _live_bucket(db, slug)
    data = await selfie.read()
    if not data:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Add a selfie first")
    if len(data) > SELFIE_MAX_BYTES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "That photo is too large. Try one under 12 MB.")
    embedded, counted = await asyncio.gather(
        run_in_threadpool(faces.embed_selfie, data),
        run_in_threadpool(services.match_counts, db, bucket.id),
        return_exceptions=True,
    )
    if isinstance(counted, BaseException):
        raise counted
    if isinstance(embedded, ValueError):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, str(embedded))
    if isinstance(embedded, BaseException):
        raise embedded
    face_count, still_processing = counted

    found = await run_in_threadpool(services.match_photos, db, bucket.id, embedded, face_count)
    matches = [
        GuestMatch(
            id=p.id,
            token=_photo_token(bucket.id, p.id),
            thumb_url=storage.presign_get(p.thumb_key) if i < FIRST_PAGE else None,
            width=p.width,
            height=p.height,
            similarity=round(sim, 3),
        )
        for i, (p, sim) in enumerate(found)
    ]
    return GuestMatchResult(matches=matches, still_processing=still_processing)


@router.post("/{slug}/links", response_model=GuestLinks)
def links(slug: str, body: GuestLinksIn, db: Session = Depends(get_db)):
    """Signs storage links for photos /match returned: thumbnails for the next page, full size and download for the viewer."""
    bucket, _ = _live_bucket(db, slug)
    wanted = {
        p.id
        for p in body.photos
        if hmac.compare_digest(p.token, _photo_token(bucket.id, p.id))
    }
    if len(wanted) != len({p.id for p in body.photos}):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Take your selfie again to see these photos.")
    rows = db.scalars(
        select(Photo).where(Photo.id.in_(wanted), Photo.bucket_id == bucket.id, Photo.status == PhotoStatus.ready)
    ).all()
    kinds = set(body.kinds)
    return GuestLinks(
        photos=[
            GuestPhotoLinks(
                id=p.id,
                thumb_url=storage.presign_get(p.thumb_key) if "thumb" in kinds else None,
                web_url=storage.presign_get(p.web_key) if "web" in kinds else None,
                download_url=storage.presign_get(p.original_key, download_name=p.filename) if "download" in kinds else None,
            )
            for p in rows
        ]
    )


@router.post("/{slug}/booking", status_code=201)
def book(slug: str, body: BookingIn, db: Session = Depends(get_db)):
    bucket, profile = _live_bucket(db, slug)
    if profile.account_type == AccountType.individual:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "This gallery does not take bookings")
    if body.website:  # honeypot
        return {"ok": True}
    if not body.email and not body.phone:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Add an email or phone number so the photographer can reach you")
    db.add(Booking(photographer_id=bucket.photographer_id, bucket_id=bucket.id, **body.model_dump(exclude={"website"})))
    db.commit()
    # TODO: notify the photographer by email (Resend) here.
    return {"ok": True}
