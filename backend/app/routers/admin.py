from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from ..config import get_settings
from ..db import get_db
from ..deps import require_admin
from .. import requeue, services, upload_sessions
from ..models import (
    AccountType,
    Bucket,
    Enquiry,
    Payment,
    Photo,
    PhotographerProfile,
    PhotoStatus,
    Role,
    UploadSession,
    User,
    WebhookEvent,
)
from ..schemas import (
    AdminCreate,
    AdminCreated,
    AdminOut,
    AdminPaymentOut,
    AdminPayments,
    AdminStats,
    EnquiryOut,
    HandledIn,
    PaymentOut,
    PhotographerCreate,
    PhotographerCreated,
    PhotographerOut,
    PhotographerUpdate,
    RequeueIn,
    RequeueOut,
    UnprocessedBucket,
    UploadSessionOut,
    WebhookEventOut,
)
from ..security import generate_temp_password, hash_password

router = APIRouter(prefix="/api/admin", tags=["admin"], dependencies=[Depends(require_admin)])

# Fields an update may not blank. max_storage_gb may be: no limit.
CONFIG_FIELDS = ("max_buckets", "max_photos_per_bucket", "link_expiry_days", "plan")


def _photographer_out(db: Session, user: User) -> PhotographerOut:
    p = user.profile
    bucket_count = db.scalar(select(func.count(Bucket.id)).where(Bucket.photographer_id == user.id)) or 0
    photo_count = (
        db.scalar(
            select(func.count(Photo.id))
            .join(Bucket, Bucket.id == Photo.bucket_id)
            .where(Bucket.photographer_id == user.id, Photo.status != PhotoStatus.uploading)
        )
        or 0
    )
    return PhotographerOut(
        id=user.id,
        email=user.email,
        is_active=user.is_active,
        must_change_password=user.must_change_password,
        created_at=user.created_at,
        account_type=p.account_type,
        studio_name=p.studio_name,
        contact_name=p.contact_name,
        phone=p.phone,
        max_buckets=p.max_buckets,
        max_photos_per_bucket=p.max_photos_per_bucket,
        link_expiry_days=p.link_expiry_days,
        plan=p.plan,
        plan_ends_at=p.plan_ends_at,
        max_storage_gb=p.max_storage_gb,
        bucket_count=bucket_count,
        photo_count=photo_count,
        storage_used_bytes=services.usage(db, user.id)[0],
    )


def _get_photographer(db: Session, user_id: int) -> User:
    user = db.scalar(
        select(User).options(joinedload(User.profile)).where(User.id == user_id, User.role == Role.photographer)
    )
    if user is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Photographer not found")
    return user


@router.get("/stats", response_model=AdminStats)
def stats(db: Session = Depends(get_db)):
    is_p = User.role == Role.photographer
    return AdminStats(
        photographers=db.scalar(select(func.count(User.id)).where(is_p)) or 0,
        active_photographers=db.scalar(select(func.count(User.id)).where(is_p, User.is_active)) or 0,
        buckets=db.scalar(select(func.count(Bucket.id))) or 0,
        photos=db.scalar(select(func.count(Photo.id)).where(Photo.status != PhotoStatus.uploading)) or 0,
        open_enquiries=db.scalar(select(func.count(Enquiry.id)).where(Enquiry.is_handled.is_(False))) or 0,
    )


@router.get("/photographers", response_model=list[PhotographerOut])
def list_photographers(db: Session = Depends(get_db)):
    users = db.scalars(
        select(User).options(joinedload(User.profile)).where(User.role == Role.photographer).order_by(User.id.desc())
    ).all()
    return [_photographer_out(db, u) for u in users]


@router.post("/photographers", response_model=PhotographerCreated, status_code=201)
def create_photographer(body: PhotographerCreate, db: Session = Depends(get_db)):
    if db.scalar(select(User.id).where(func.lower(User.email) == body.email.lower())):
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists")
    s = get_settings()
    temp = generate_temp_password()
    user = User(email=body.email.lower(), password_hash=hash_password(temp), role=Role.photographer)
    user.profile = PhotographerProfile(
        account_type=AccountType(body.account_type),
        studio_name=body.studio_name,
        contact_name=body.contact_name,
        phone=body.phone,
        public_email=body.email.lower() if body.account_type == "studio" else None,
        max_buckets=body.max_buckets if body.max_buckets is not None else s.default_max_buckets,
        max_photos_per_bucket=body.max_photos_per_bucket or s.default_max_photos_per_bucket,
        link_expiry_days=body.link_expiry_days or s.default_link_expiry_days,
        plan=body.plan or "custom",
        max_storage_gb=body.max_storage_gb,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return PhotographerCreated(photographer=_photographer_out(db, user), temp_password=temp)


@router.patch("/photographers/{user_id}", response_model=PhotographerOut)
def update_photographer(user_id: int, body: PhotographerUpdate, db: Session = Depends(get_db)):
    user = _get_photographer(db, user_id)
    data = body.model_dump(exclude_unset=True)
    if "is_active" in data:
        user.is_active = data.pop("is_active")
    if data.get("plan", user.profile.plan) != user.profile.plan:
        user.profile.plan_ends_at = None  # the old plan's end date; a new one can come with this update
    for key, value in data.items():
        if key in CONFIG_FIELDS and value is None:
            continue
        setattr(user.profile, key, value)
    db.commit()
    return _photographer_out(db, user)


@router.post("/photographers/{user_id}/reset-password", response_model=PhotographerCreated)
def reset_password(user_id: int, db: Session = Depends(get_db)):
    user = _get_photographer(db, user_id)
    temp = generate_temp_password()
    user.password_hash = hash_password(temp)
    user.must_change_password = True
    db.commit()
    return PhotographerCreated(photographer=_photographer_out(db, user), temp_password=temp)


@router.get("/uploads", response_model=list[UploadSessionOut])
def list_uploads(photographer_id: int | None = None, limit: int = 200, db: Session = Depends(get_db)):
    """Every upload photographers started, newest first: what they tried, what arrived, how long it took."""
    query = (
        select(UploadSession, PhotographerProfile.studio_name, User.email)
        .join(User, User.id == UploadSession.photographer_id)
        .outerjoin(PhotographerProfile, PhotographerProfile.user_id == User.id)
        .order_by(UploadSession.id.desc())
        .limit(max(1, min(limit, 500)))
    )
    if photographer_id is not None:
        query = query.where(UploadSession.photographer_id == photographer_id)
    return [upload_sessions.to_out(s, studio, email) for s, studio, email in db.execute(query).all()]


@router.get("/payments", response_model=AdminPayments)
def list_payments(db: Session = Depends(get_db)):
    """Every attempt to pay, newest first, with what Dodo's webhook said about it, and the latest webhook calls."""
    rows = db.execute(
        select(Payment, PhotographerProfile.studio_name, User.email)
        .join(User, User.id == Payment.photographer_id)
        .outerjoin(PhotographerProfile, PhotographerProfile.user_id == User.id)
        .order_by(Payment.id.desc())
        .limit(200)
    ).all()
    about = select(WebhookEvent).where(WebhookEvent.payment_id.in_([p.id for p, _, _ in rows]))
    latest = {e.payment_id: e for e in db.scalars(about.order_by(WebhookEvent.last_at))}
    return AdminPayments(
        payments=[
            AdminPaymentOut(
                **PaymentOut.model_validate(p).model_dump(),
                studio_name=studio,
                photographer_email=email,
                error=p.error,
                dodo_payment_id=p.dodo_payment_id,
                created_at=p.created_at,
                webhook_status=latest[p.id].status.value if p.id in latest else None,
                webhook_kind=latest[p.id].kind if p.id in latest else None,
            )
            for p, studio, email in rows
        ],
        webhooks=[
            WebhookEventOut.model_validate(e)
            for e in db.scalars(select(WebhookEvent).order_by(WebhookEvent.last_at.desc()).limit(100))
        ],
        webhook_ready=bool(get_settings().dodo_payments_webhook_key.strip()),
    )


@router.get("/enquiries", response_model=list[EnquiryOut])
def list_enquiries(db: Session = Depends(get_db)):
    return db.scalars(select(Enquiry).order_by(Enquiry.created_at.desc())).all()


@router.patch("/enquiries/{enquiry_id}", response_model=EnquiryOut)
def mark_enquiry(enquiry_id: int, body: HandledIn, db: Session = Depends(get_db)):
    enquiry = db.get(Enquiry, enquiry_id)
    if enquiry is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Enquiry not found")
    enquiry.is_handled = body.value
    db.commit()
    return enquiry


@router.get("/admins", response_model=list[AdminOut])
def list_admins(db: Session = Depends(get_db)):
    return db.scalars(select(User).where(User.role == Role.admin).order_by(User.id)).all()


@router.post("/admins", response_model=AdminCreated, status_code=201)
def create_admin(body: AdminCreate, db: Session = Depends(get_db)):
    """A new admin gets a temporary password and must change it on first sign-in."""
    if db.scalar(select(User.id).where(func.lower(User.email) == body.email.lower())):
        raise HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists")
    temp = generate_temp_password()
    user = User(email=body.email.lower(), password_hash=hash_password(temp), role=Role.admin, must_change_password=True)
    db.add(user)
    db.commit()
    db.refresh(user)
    return AdminCreated(admin=AdminOut.model_validate(user), temp_password=temp)


@router.get("/processing", response_model=list[UnprocessedBucket])
def unprocessed_photos(db: Session = Depends(get_db)):
    """Event buckets with photos that are not ready yet, oldest first."""
    return requeue.summary(db)


@router.post("/processing/requeue", response_model=RequeueOut)
def requeue_photos(body: RequeueIn, db: Session = Depends(get_db)):
    """Same as scripts/enqueue_photos.py: send settled unprocessed photos to the processing queue."""
    return requeue.requeue(db, bucket_id=body.bucket_id)
