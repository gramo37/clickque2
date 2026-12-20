import re
import uuid
from datetime import datetime, timedelta, timezone

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile, status
from sqlalchemy import delete, func, or_, select, update
from sqlalchemy.orm import Session

from .. import jobs, services, storage, upload_sessions
from ..db import get_db
from ..deps import require_photographer
from ..models import Booking, Bucket, Enquiry, Face, Photo, PhotographerProfile, PhotoStatus, UploadSession, User
from ..plans import PLANS
from ..schemas import (
    BookingOut,
    BucketCreate,
    BucketOut,
    BucketUpdate,
    Design,
    GuestEvent,
    HandledIn,
    PhotoDelete,
    PhotoOut,
    PhotoPage,
    PhotoUrl,
    PlanRequestIn,
    ProfileOut,
    ProfileUpdate,
    UploadComplete,
    UploadRequest,
    UploadSessionFinish,
    UploadSessionOut,
    UploadSessionStart,
    UploadTarget,
)

router = APIRouter(prefix="/api/me", tags=["photographer"])

ALLOWED_TYPES = {"image/jpeg": "jpg", "image/png": "png", "image/webp": "webp"}
LOGO_MAX_BYTES = 2 * 1024 * 1024


def _check_not_deleted(bucket: Bucket) -> None:
    if bucket.photos_deleted_at is not None:
        raise HTTPException(status.HTTP_409_CONFLICT, "The photos in this bucket were deleted after your plan ended. Create a new bucket.")


def _own_bucket(db: Session, user: User, bucket_id: int) -> Bucket:
    bucket = db.get(Bucket, bucket_id)
    if bucket is None or bucket.photographer_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Bucket not found")
    return bucket


def _safe_name(name: str) -> str:
    base = re.sub(r"[^A-Za-z0-9._-]+", "_", name).strip("._") or "photo"
    return base[-120:]


# ---------- Profile & branding ----------


@router.get("/profile", response_model=ProfileOut)
def get_profile(user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    return services.profile_out(db, user.profile)


@router.patch("/profile", response_model=ProfileOut)
def update_profile(body: ProfileUpdate, user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    for key, value in body.model_dump(exclude_unset=True).items():
        if key in ("account_type", "studio_name", "brand_color") and not value:
            continue
        setattr(user.profile, key, value)
    db.commit()
    return services.profile_out(db, user.profile)


@router.post("/profile/logo", response_model=ProfileOut)
async def upload_logo(
    file: UploadFile = File(...),
    user: User = Depends(require_photographer),
    db: Session = Depends(get_db),
):
    if file.content_type not in ALLOWED_TYPES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Use a JPG, PNG or WebP image")
    data = await file.read()
    if len(data) > LOGO_MAX_BYTES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Logo must be under 2 MB")
    key = f"logos/{user.id}/{uuid.uuid4().hex}.{ALLOWED_TYPES[file.content_type]}"
    storage.put_bytes(key, data, file.content_type)
    user.profile.logo_key = key
    db.commit()
    return services.profile_out(db, user.profile)


@router.delete("/profile/logo", response_model=ProfileOut)
def remove_logo(user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    user.profile.logo_key = None
    db.commit()
    return services.profile_out(db, user.profile)


@router.post("/plan-request", status_code=201)
def request_plan(body: PlanRequestIn, user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    """Ask for a paid plan. It lands in the admin's Enquiries; payment is arranged by hand."""
    plan = PLANS[body.plan]
    if body.billing not in plan.prices:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Choose a billing period this plan has")
    p = user.profile
    message = f"Wants the {plan.name} plan, {plan.prices[body.billing]}."
    repeat = select(Enquiry.id).where(
        Enquiry.email == user.email, Enquiry.message == message, Enquiry.is_handled.is_(False)
    )
    if db.scalar(repeat.limit(1)) is None:
        db.add(Enquiry(name=p.contact_name or p.studio_name, email=user.email, phone=p.phone, studio=p.studio_name if p.account_type == "studio" else None, message=message))
        db.commit()
    return {"ok": True}


# ---------- Buckets ----------


def _lock_profile(db: Session, user: User) -> PhotographerProfile:
    """Hold the profile row until commit, so parallel requests cannot pass a limit together."""
    return db.get(PhotographerProfile, user.profile.id, with_for_update=True, populate_existing=True)


@router.get("/buckets", response_model=list[BucketOut])
def list_buckets(user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    buckets = db.scalars(
        select(Bucket).where(Bucket.photographer_id == user.id).order_by(Bucket.created_at.desc())
    ).all()
    counts = services.bucket_counts(db, [b.id for b in buckets])
    return [services.bucket_out(db, b, user.profile, counts[b.id]) for b in buckets]


@router.post("/buckets", response_model=BucketOut, status_code=201)
def create_bucket(body: BucketCreate, user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    profile = _lock_profile(db, user)
    services.check_plan_active(profile)
    existing = db.scalar(select(func.count(Bucket.id)).where(Bucket.photographer_id == user.id)) or 0
    limit = profile.max_buckets
    if profile.plan == "free" and (existing >= limit or profile.trial_used):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "The free trial covers one event. Choose a plan to add another."
        )
    if existing >= limit:
        raise HTTPException(
            status.HTTP_403_FORBIDDEN,
            f"Your plan allows {limit} bucket{'s' if limit != 1 else ''}. Delete one or contact ClickQue to raise the limit.",
        )
    bucket = Bucket(photographer_id=user.id, name=body.name.strip(), event_date=body.event_date or None)
    db.add(bucket)
    db.commit()
    db.refresh(bucket)
    return services.bucket_out(db, bucket, user.profile)


@router.get("/buckets/{bucket_id}", response_model=BucketOut)
def get_bucket(bucket_id: int, user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    return services.bucket_out(db, _own_bucket(db, user, bucket_id), user.profile)


@router.patch("/buckets/{bucket_id}", response_model=BucketOut)
def update_bucket(
    bucket_id: int, body: BucketUpdate, user: User = Depends(require_photographer), db: Session = Depends(get_db)
):
    bucket = _own_bucket(db, user, bucket_id)
    for key, value in body.model_dump(exclude_unset=True).items():
        if key == "name" and not value:
            continue
        setattr(bucket, key, (value or None) if key == "event_date" else value)
    db.commit()
    return services.bucket_out(db, bucket, user.profile)


@router.delete("/buckets/{bucket_id}", status_code=204)
def delete_bucket(bucket_id: int, user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    bucket = _own_bucket(db, user, bucket_id)
    arrived = select(Photo.id).where(Photo.bucket_id == bucket.id, Photo.status != PhotoStatus.uploading).limit(1)
    if user.profile.plan == "free" and db.scalar(arrived):
        user.profile.trial_used = True
    db.execute(update(Booking).where(Booking.bucket_id == bucket.id).values(bucket_id=None))
    db.execute(delete(Face).where(Face.bucket_id == bucket.id))
    db.execute(delete(Photo).where(Photo.bucket_id == bucket.id))
    db.delete(bucket)
    db.commit()
    services.forget_bucket(bucket_id)
    for prefix in storage.bucket_prefixes(bucket_id):
        storage.delete_prefix(prefix)


# ---------- Guest page design ----------


@router.get("/buckets/{bucket_id}/design", response_model=GuestEvent)
def get_design(bucket_id: int, user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    """What guests see now, design included, so the editor can preview it."""
    return services.guest_event(db, _own_bucket(db, user, bucket_id), user.profile, for_owner=True)


@router.put("/buckets/{bucket_id}/design", response_model=GuestEvent)
def save_design(bucket_id: int, body: Design, user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    """Guests see the new design the next time they open the link."""
    bucket = _own_bucket(db, user, bucket_id)
    bucket.design = body.model_dump()
    db.commit()
    return services.guest_event(db, bucket, user.profile, for_owner=True)


@router.get("/buckets/{bucket_id}/photos/{photo_id}/web", response_model=PhotoUrl)
def photo_web_url(bucket_id: int, photo_id: int, user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    """The large copy of one photo, to preview it as a cover."""
    bucket = _own_bucket(db, user, bucket_id)
    photo = db.get(Photo, photo_id)
    if photo is None or photo.bucket_id != bucket.id or not photo.web_key:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Photo not found")
    return PhotoUrl(url=storage.presign_get(photo.web_key))


# ---------- Uploads ----------
#
# Browsers upload straight to R2 with presigned PUT URLs, so thousands of
# full-resolution photos never pass through this server. Flow:
#   0. POST /upload-sessions when the photographer picks files -> a session that records the attempt
#   1. POST /uploads with up to 100 file descriptions -> presigned URLs
#   2. browser PUTs each file to R2
#   3. POST /uploads/complete with the ids that succeeded -> pending, and sent to SQS for the Lambda
#   4. POST /upload-sessions/{id}/finish with what succeeded, failed or was cancelled
# R2 cannot notify SQS, so step 3 is what starts processing. If it is lost (tab closed, network), the
# Lambda's scheduled sweep finds the file in R2 and queues the photo within ~25 minutes (app/requeue.py).
# Processing counts and the session's finish time are filled in by the Lambda (app/upload_sessions.py).


def _own_session(db: Session, user: User, session_id: int) -> UploadSession:
    session = db.get(UploadSession, session_id)
    if session is None or session.photographer_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Upload not found")
    return session


@router.post("/buckets/{bucket_id}/upload-sessions", response_model=UploadSessionOut, status_code=201)
def start_upload_session(
    bucket_id: int, body: UploadSessionStart, user: User = Depends(require_photographer), db: Session = Depends(get_db)
):
    bucket = _own_bucket(db, user, bucket_id)
    # Refuse the whole upload now, rather than halfway through it.
    _check_not_deleted(bucket)
    services.check_room(db, user.profile, bucket.id, body.files_total, body.bytes_total)
    session = UploadSession(
        photographer_id=user.id,
        bucket_id=bucket.id,
        bucket_name=bucket.name,
        files_total=body.files_total,
        skipped_count=body.skipped_count,
        bytes_total=body.bytes_total,
    )
    db.add(session)
    db.commit()
    return upload_sessions.to_out(session)


@router.post("/upload-sessions/{session_id}/finish", response_model=UploadSessionOut)
def finish_upload_session(
    session_id: int, body: UploadSessionFinish, user: User = Depends(require_photographer), db: Session = Depends(get_db)
):
    session = _own_session(db, user, session_id)
    if session.upload_finished_at is None:  # the first report wins; a repeat changes nothing
        session.upload_finished_at = datetime.now(timezone.utc)
        session.uploaded_count = body.uploaded_count
        session.upload_failed_count = body.upload_failed_count
        session.cancelled = body.cancelled
        session.error = body.error
        db.flush()
        upload_sessions.refresh(db, session.id)  # the Lambda may already have processed every photo
        db.commit()
    return upload_sessions.to_out(session)


@router.get("/buckets/{bucket_id}/upload-sessions", response_model=list[UploadSessionOut])
def list_upload_sessions(bucket_id: int, user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    bucket = _own_bucket(db, user, bucket_id)
    rows = db.scalars(
        select(UploadSession).where(UploadSession.bucket_id == bucket.id).order_by(UploadSession.id.desc()).limit(50)
    ).all()
    return [upload_sessions.to_out(s) for s in rows]


@router.post("/buckets/{bucket_id}/uploads", response_model=list[UploadTarget])
def start_uploads(
    bucket_id: int, body: UploadRequest, user: User = Depends(require_photographer), db: Session = Depends(get_db)
):
    bucket = _own_bucket(db, user, bucket_id)
    session_id = None
    if body.session_id is not None:
        session = _own_session(db, user, body.session_id)
        if session.bucket_id != bucket.id:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "This upload belongs to another bucket")
        session_id = session.id
    _check_not_deleted(bucket)
    services.check_room(db, _lock_profile(db, user), bucket.id, len(body.files), sum(f.size for f in body.files))
    photos = []
    for f in body.files:
        if f.content_type not in ALLOWED_TYPES:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, f"{f.filename}: only JPG, PNG and WebP are supported")
        name = _safe_name(f.filename)
        ext = ALLOWED_TYPES[f.content_type]
        if not name.lower().endswith(("." + ext, ".jpeg")):
            name = f"{name}.{ext}"
        photo = Photo(
            bucket_id=bucket.id,
            upload_session_id=session_id,
            filename=f.filename,
            content_type=f.content_type,
            size_bytes=f.size,
            original_key="",  # needs the photo id, set after the flush below
            status=PhotoStatus.uploading,
        )
        db.add(photo)
        photos.append((photo, name))
    db.flush()
    for photo, name in photos:
        photo.original_key = storage.upload_key(bucket.id, photo.id, uuid.uuid4().hex, name)
    photos = [photo for photo, _ in photos]
    if bucket.first_photo_at is None:
        bucket.first_photo_at = datetime.now(timezone.utc)
    db.commit()
    return [
        UploadTarget(
            photo_id=p.id,
            filename=p.filename,
            content_type=p.content_type,
            url=storage.presign_put(p.original_key, p.content_type, p.size_bytes),
        )
        for p in photos
    ]


@router.post("/buckets/{bucket_id}/uploads/complete")
def complete_uploads(
    bucket_id: int, body: UploadComplete, user: User = Depends(require_photographer), db: Session = Depends(get_db)
):
    bucket = _own_bucket(db, user, bucket_id)
    ids = list(
        db.scalars(
            update(Photo)
            .where(Photo.bucket_id == bucket.id, Photo.id.in_(body.photo_ids), Photo.status == PhotoStatus.uploading)
            .values(status=PhotoStatus.pending)
            .returning(Photo.id)
        ).all()
    )
    db.commit()
    # A failed send leaves them `pending`; the sweep queues pending photos older than 15 minutes.
    return {"queued": jobs.send_photos(ids) if ids else 0}


@router.get("/buckets/{bucket_id}/photos", response_model=PhotoPage)
def list_photos(
    bucket_id: int,
    offset: int = 0,
    limit: int = 60,
    user: User = Depends(require_photographer),
    db: Session = Depends(get_db),
):
    bucket = _own_bucket(db, user, bucket_id)
    limit = max(1, min(limit, 200))
    visible = (Photo.bucket_id == bucket.id, Photo.status != PhotoStatus.uploading)
    total = db.scalar(select(func.count(Photo.id)).where(*visible)) or 0
    photos = db.scalars(select(Photo).where(*visible).order_by(Photo.id.desc()).offset(offset).limit(limit)).all()
    return PhotoPage(
        total=total,
        items=[
            PhotoOut(
                id=p.id,
                filename=p.filename,
                status=p.status.value,
                face_count=p.face_count,
                thumb_url=storage.presign_get(p.thumb_key) if p.thumb_key else None,
                error=p.error,
            )
            for p in photos
        ],
    )


@router.post("/buckets/{bucket_id}/retry-failed")
def retry_failed(bucket_id: int, user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    bucket = _own_bucket(db, user, bucket_id)
    # A Lambda that crashed (timeout, out of memory) on its last try leaves the photo in `processing`.
    cutoff = datetime.now(timezone.utc) - timedelta(minutes=15)
    stuck = or_(
        Photo.status == PhotoStatus.failed,
        (Photo.status == PhotoStatus.processing) & (Photo.processed_at < cutoff),
    )
    ids = list(db.scalars(select(Photo.id).where(Photo.bucket_id == bucket.id, stuck)).all())
    if ids:
        db.execute(update(Photo).where(Photo.id.in_(ids)).values(status=PhotoStatus.pending, error=None))
    db.commit()
    if ids:
        jobs.send_photos(ids)
    return {"queued": len(ids)}


@router.post("/buckets/{bucket_id}/photos/delete")
def delete_photos(bucket_id: int, body: PhotoDelete, user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    bucket = _own_bucket(db, user, bucket_id)
    photos = db.scalars(select(Photo).where(Photo.bucket_id == bucket.id, Photo.id.in_(set(body.photo_ids)))).all()
    keys = [k for p in photos for k in (p.original_key, p.web_key, p.thumb_key) if k]
    ids = [p.id for p in photos]
    if ids:
        db.execute(delete(Face).where(Face.photo_id.in_(ids)))
        db.execute(delete(Photo).where(Photo.id.in_(ids)))
    db.commit()
    services.forget_bucket(bucket.id)
    try:
        storage.delete_keys(keys)
    except Exception:
        pass
    return {"deleted": len(ids)}


@router.delete("/photos/{photo_id}", status_code=204)
def delete_photo(photo_id: int, user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    photo = db.get(Photo, photo_id)
    if photo is None or photo.bucket.photographer_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Photo not found")
    keys = [k for k in (photo.original_key, photo.web_key, photo.thumb_key) if k]
    bucket_id = photo.bucket_id
    db.delete(photo)
    db.commit()
    services.forget_bucket(bucket_id)
    client = storage.client()
    for key in keys:
        try:
            client.delete_object(Bucket=storage.bucket_name(), Key=key)
        except Exception:
            pass


# ---------- Bookings ----------


@router.get("/bookings", response_model=list[BookingOut])
def list_bookings(user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    rows = db.execute(
        select(Booking, Bucket.name)
        .outerjoin(Bucket, Bucket.id == Booking.bucket_id)
        .where(Booking.photographer_id == user.id)
        .order_by(Booking.created_at.desc())
    ).all()
    return [BookingOut.model_validate(b).model_copy(update={"bucket_name": name}) for b, name in rows]


@router.patch("/bookings/{booking_id}", response_model=BookingOut)
def mark_booking(
    booking_id: int, body: HandledIn, user: User = Depends(require_photographer), db: Session = Depends(get_db)
):
    booking = db.get(Booking, booking_id)
    if booking is None or booking.photographer_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Booking not found")
    booking.is_contacted = body.value
    db.commit()
    return booking

