import enum
import secrets
from datetime import datetime, timezone

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    DateTime,
    Enum,
    Float,
    ForeignKey,
    Integer,
    LargeBinary,
    String,
    Text,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from .db import Base


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def new_slug() -> str:
    # Short, URL-safe, hard to guess: guests only see buckets whose link they were given.
    return secrets.token_urlsafe(9)


class Role(str, enum.Enum):
    admin = "admin"
    photographer = "photographer"


class AccountType(str, enum.Enum):
    studio = "studio"  # a photography business: guests see its brand and can book it
    individual = "individual"  # someone sharing their own event: guests see a name at most


class PhotoStatus(str, enum.Enum):
    uploading = "uploading"  # presigned URL issued, upload not confirmed
    pending = "pending"  # uploaded, waiting for the processing Lambda
    processing = "processing"
    ready = "ready"
    failed = "failed"


class PaymentStatus(str, enum.Enum):
    pending = "pending"  # checkout opened, not paid (yet)
    paid = "paid"
    failed = "failed"  # the last try failed; the same checkout can still succeed
    refunded = "refunded"


class WebhookStatus(str, enum.Enum):
    processed = "processed"
    ignored = "ignored"  # genuine, but not about something we act on
    failed = "failed"  # our code broke on it; Dodo sends it again
    refused = "refused"  # not signed with our secret


class User(Base):
    __tablename__ = "clickque_users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    role: Mapped[Role] = mapped_column(Enum(Role, native_enum=False, length=20))
    must_change_password: Mapped[bool] = mapped_column(Boolean, default=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    profile: Mapped["PhotographerProfile | None"] = relationship(
        back_populates="user", uselist=False, cascade="all, delete-orphan"
    )

    @property
    def account_type(self) -> AccountType | None:
        return self.profile.account_type if self.profile else None  # None: an admin


class PhotographerProfile(Base):
    """Branding plus the admin-controlled configuration for one photographer."""

    __tablename__ = "clickque_photographer_profiles"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("clickque_users.id", ondelete="CASCADE"), unique=True)

    account_type: Mapped[AccountType] = mapped_column(
        Enum(AccountType, native_enum=False, length=20), default=AccountType.studio
    )

    # Branding (editable by the photographer)
    studio_name: Mapped[str] = mapped_column(String(120))  # an individual's own name
    contact_name: Mapped[str | None] = mapped_column(String(120))
    tagline: Mapped[str | None] = mapped_column(String(200))
    phone: Mapped[str | None] = mapped_column(String(40))
    public_email: Mapped[str | None] = mapped_column(String(255))
    website: Mapped[str | None] = mapped_column(String(255))
    instagram: Mapped[str | None] = mapped_column(String(120))
    brand_color: Mapped[str] = mapped_column(String(7), default="#1f6feb")
    logo_key: Mapped[str | None] = mapped_column(String(500))

    # Configuration (editable by the admin only)
    max_buckets: Mapped[int] = mapped_column(Integer, default=5)
    max_photos_per_bucket: Mapped[int] = mapped_column(Integer, default=5000)
    link_expiry_days: Mapped[int] = mapped_column(Integer, default=30)
    plan: Mapped[str] = mapped_column(String(20), default="custom")  # a key of plans.PLANS, or custom
    max_storage_gb: Mapped[int | None] = mapped_column(Integer)  # None: no storage limit
    plan_ends_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # None: no end date
    # The free trial covers one event: set when a trial account deletes an event that had photos.
    trial_used: Mapped[bool] = mapped_column(Boolean, default=False)

    user: Mapped[User] = relationship(back_populates="profile")


class Bucket(Base):
    """One event's photo collection, shared with guests via a link and QR."""

    __tablename__ = "clickque_buckets"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    photographer_id: Mapped[int] = mapped_column(ForeignKey("clickque_users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(160))
    event_date: Mapped[str | None] = mapped_column(String(20))
    slug: Mapped[str] = mapped_column(String(32), unique=True, index=True, default=new_slug)
    design: Mapped[dict | None] = mapped_column(JSON)  # schemas.Design; None: the Classic template as it comes
    # When its first upload started: the gallery link's days count from here. Deleting photos does not reset it.
    first_photo_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    # Deletion after the plan ends (cleanup.py). Emptied again when the plan is renewed.
    deletion_due_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))  # the date in the first warning
    deletion_reminded_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    photos_deleted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    photos: Mapped[list["Photo"]] = relationship(back_populates="bucket", cascade="all, delete-orphan")


class UploadSession(Base):
    """One upload a photographer started: what they tried to send, what arrived, and how long it took.

    Timeline: started_at (files chosen) -> upload_finished_at (browser done or stopped)
    -> processing_finished_at (last of its photos ready or failed, refreshed by every processed photo).
    """

    __tablename__ = "clickque_upload_sessions"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    photographer_id: Mapped[int] = mapped_column(ForeignKey("clickque_users.id", ondelete="CASCADE"), index=True)
    bucket_id: Mapped[int | None] = mapped_column(ForeignKey("clickque_buckets.id", ondelete="SET NULL"), index=True)
    bucket_name: Mapped[str] = mapped_column(String(160))  # kept when the bucket is deleted

    # What the photographer tried to upload
    files_total: Mapped[int] = mapped_column(Integer, default=0)  # photos sent to the uploader
    skipped_count: Mapped[int] = mapped_column(Integer, default=0)  # chosen files that weren't JPG/PNG/WebP
    bytes_total: Mapped[int] = mapped_column(BigInteger, default=0)

    # Reported by the browser when the upload ends
    uploaded_count: Mapped[int] = mapped_column(Integer, default=0)
    upload_failed_count: Mapped[int] = mapped_column(Integer, default=0)
    cancelled: Mapped[bool] = mapped_column(Boolean, default=False)
    error: Mapped[str | None] = mapped_column(Text)

    # Counted from its photos as the processing Lambda finishes them
    processed_count: Mapped[int] = mapped_column(Integer, default=0)
    processing_failed_count: Mapped[int] = mapped_column(Integer, default=0)

    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)
    upload_finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    processing_finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class Photo(Base):
    __tablename__ = "clickque_photos"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    bucket_id: Mapped[int] = mapped_column(ForeignKey("clickque_buckets.id", ondelete="CASCADE"), index=True)
    upload_session_id: Mapped[int | None] = mapped_column(
        ForeignKey("clickque_upload_sessions.id", ondelete="SET NULL"), index=True
    )
    filename: Mapped[str] = mapped_column(String(255))
    content_type: Mapped[str] = mapped_column(String(80), default="image/jpeg")
    size_bytes: Mapped[int] = mapped_column(Integer, default=0)
    original_key: Mapped[str] = mapped_column(String(500))
    web_key: Mapped[str | None] = mapped_column(String(500))  # ~1600px JPEG for viewing
    thumb_key: Mapped[str | None] = mapped_column(String(500))  # ~480px JPEG for grids
    width: Mapped[int | None] = mapped_column(Integer)
    height: Mapped[int | None] = mapped_column(Integer)
    status: Mapped[PhotoStatus] = mapped_column(
        Enum(PhotoStatus, native_enum=False, length=20), default=PhotoStatus.uploading, index=True
    )
    face_count: Mapped[int] = mapped_column(Integer, default=0)
    error: Mapped[str | None] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    processed_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))

    bucket: Mapped[Bucket] = relationship(back_populates="photos")
    faces: Mapped[list["Face"]] = relationship(back_populates="photo", cascade="all, delete-orphan")


class Face(Base):
    __tablename__ = "clickque_faces"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    photo_id: Mapped[int] = mapped_column(ForeignKey("clickque_photos.id", ondelete="CASCADE"), index=True)
    bucket_id: Mapped[int] = mapped_column(ForeignKey("clickque_buckets.id", ondelete="CASCADE"), index=True)
    embedding: Mapped[bytes] = mapped_column(LargeBinary)  # float32, L2-normalised
    score: Mapped[float] = mapped_column(Float, default=0.0)

    photo: Mapped[Photo] = relationship(back_populates="faces")


class Booking(Base):
    """A guest's 'Book appointment' request to a photographer."""

    __tablename__ = "clickque_bookings"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    photographer_id: Mapped[int] = mapped_column(ForeignKey("clickque_users.id", ondelete="CASCADE"), index=True)
    bucket_id: Mapped[int | None] = mapped_column(ForeignKey("clickque_buckets.id", ondelete="SET NULL"))
    name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str | None] = mapped_column(String(255))
    phone: Mapped[str | None] = mapped_column(String(40))
    event_type: Mapped[str | None] = mapped_column(String(80))
    event_date: Mapped[str | None] = mapped_column(String(20))
    message: Mapped[str | None] = mapped_column(Text)
    is_contacted: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


class Payment(Base):
    """One checkout for a plan at Dodo Payments (billing.py)."""

    __tablename__ = "clickque_payments"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    photographer_id: Mapped[int] = mapped_column(ForeignKey("clickque_users.id", ondelete="CASCADE"), index=True)
    plan: Mapped[str] = mapped_column(String(20))
    billing: Mapped[str] = mapped_column(String(20))  # once | monthly | yearly
    environment: Mapped[str] = mapped_column(String(20))  # test_mode | live_mode
    status: Mapped[PaymentStatus] = mapped_column(
        Enum(PaymentStatus, native_enum=False, length=20), default=PaymentStatus.pending
    )
    checkout_session_id: Mapped[str | None] = mapped_column(String(100), unique=True)
    dodo_payment_id: Mapped[str | None] = mapped_column(String(100), unique=True)
    amount: Mapped[int | None] = mapped_column(Integer)  # charged, with tax, in paise
    currency: Mapped[str | None] = mapped_column(String(3))
    error: Mapped[str | None] = mapped_column(Text)  # why the last try failed
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    paid_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))


class WebhookEvent(Base):
    """A webhook call from Dodo, for the admin's Payments page. One row per event: repeats add to `attempts`.

    The body is not kept: it holds billing addresses and card details.
    """

    __tablename__ = "clickque_webhook_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    webhook_id: Mapped[str] = mapped_column(String(120), unique=True)  # Dodo's id, the same on every retry
    kind: Mapped[str] = mapped_column(String(80))  # e.g. payment.succeeded
    payment_id: Mapped[int | None] = mapped_column(ForeignKey("clickque_payments.id", ondelete="SET NULL"), index=True)
    status: Mapped[WebhookStatus] = mapped_column(Enum(WebhookStatus, native_enum=False, length=20))
    error: Mapped[str | None] = mapped_column(Text)
    attempts: Mapped[int] = mapped_column(Integer, default=1)
    received_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    last_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


class Enquiry(Base):
    """Messages for the admin: photographers asking for a paid plan."""

    __tablename__ = "clickque_enquiries"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    name: Mapped[str] = mapped_column(String(120))
    email: Mapped[str] = mapped_column(String(255))
    phone: Mapped[str | None] = mapped_column(String(40))
    studio: Mapped[str | None] = mapped_column(String(160))
    message: Mapped[str | None] = mapped_column(Text)
    is_handled: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, index=True)


__all__ = [
    "AccountType",
    "Role",
    "PhotoStatus",
    "PaymentStatus",
    "WebhookStatus",
    "User",
    "PhotographerProfile",
    "Bucket",
    "UploadSession",
    "Photo",
    "Face",
    "Booking",
    "Payment",
    "WebhookEvent",
    "Enquiry",
]
