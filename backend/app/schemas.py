from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator

PlanKey = Literal["free", "event", "solo", "studio", "custom"]
HEX_COLOR = r"^#[0-9a-fA-F]{6}$"


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ---------- Auth ----------


class LoginIn(BaseModel):
    email: EmailStr
    password: str


class SignupIn(BaseModel):
    studio_name: str = Field(min_length=1, max_length=120)
    email: EmailStr
    phone: str | None = Field(default=None, max_length=40)
    password: str = Field(min_length=8, max_length=72)
    # Honeypot: real people never fill this hidden field.
    website: str | None = None

    @field_validator("studio_name", "phone", mode="before")
    @classmethod
    def strip(cls, v):
        return v.strip() if isinstance(v, str) else v


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str = Field(min_length=8, max_length=72)


class UserOut(ORM):
    id: int
    email: str
    role: str
    must_change_password: bool


class TokenOut(BaseModel):
    token: str
    user: UserOut


# ---------- Profile / branding ----------


class ProfileOut(ORM):
    studio_name: str
    contact_name: str | None = None
    tagline: str | None = None
    phone: str | None = None
    public_email: str | None = None
    website: str | None = None
    instagram: str | None = None
    brand_color: str
    logo_url: str | None = None
    max_buckets: int
    max_photos_per_bucket: int
    link_expiry_days: int
    plan: str
    plan_ends_at: datetime | None
    max_storage_gb: int | None
    trial_used: bool
    storage_used_bytes: int


class PlanRequestIn(BaseModel):
    plan: Literal["event", "solo", "studio"]
    billing: Literal["once", "monthly", "yearly"]


class CheckoutOut(BaseModel):
    checkout_url: str


class PaymentOut(ORM):
    id: int
    plan: str
    billing: str
    environment: str
    status: str
    amount: int | None
    currency: str | None
    paid_at: datetime | None


class BillingOut(BaseModel):
    online: bool
    test_mode: bool
    payments: list[PaymentOut]


class AdminPaymentOut(PaymentOut):
    """One attempt to pay, whatever came of it."""

    studio_name: str | None
    photographer_email: str
    error: str | None
    dodo_payment_id: str | None
    created_at: datetime
    webhook_status: str | None  # of the latest webhook call about it; None if there was none
    webhook_kind: str | None


class WebhookEventOut(ORM):
    id: int
    kind: str
    payment_id: int | None
    status: str
    error: str | None
    attempts: int
    received_at: datetime
    last_at: datetime


class AdminPayments(BaseModel):
    payments: list[AdminPaymentOut]
    webhooks: list[WebhookEventOut]
    webhook_ready: bool  # the signing secret is set


class ProfileUpdate(BaseModel):
    studio_name: str | None = Field(default=None, min_length=1, max_length=120)
    contact_name: str | None = Field(default=None, max_length=120)
    tagline: str | None = Field(default=None, max_length=200)
    phone: str | None = Field(default=None, max_length=40)
    public_email: EmailStr | None = None
    website: str | None = Field(default=None, max_length=255)
    instagram: str | None = Field(default=None, max_length=120)
    brand_color: str | None = Field(default=None, pattern=HEX_COLOR)

    @field_validator("public_email", mode="before")
    @classmethod
    def blank_email_is_none(cls, v):
        return v or None


# ---------- Admin ----------


class PhotographerCreate(BaseModel):
    email: EmailStr
    studio_name: str = Field(min_length=1, max_length=120)
    contact_name: str | None = Field(default=None, max_length=120)
    phone: str | None = Field(default=None, max_length=40)
    max_buckets: int | None = Field(default=None, ge=0, le=10_000)
    max_photos_per_bucket: int | None = Field(default=None, ge=1, le=100_000)
    link_expiry_days: int | None = Field(default=None, ge=1, le=3650)
    plan: PlanKey | None = None
    max_storage_gb: int | None = Field(default=None, ge=1, le=100_000)  # None: no limit


class PhotographerUpdate(BaseModel):
    studio_name: str | None = Field(default=None, min_length=1, max_length=120)
    contact_name: str | None = Field(default=None, max_length=120)
    phone: str | None = Field(default=None, max_length=40)
    max_buckets: int | None = Field(default=None, ge=0, le=10_000)
    max_photos_per_bucket: int | None = Field(default=None, ge=1, le=100_000)
    link_expiry_days: int | None = Field(default=None, ge=1, le=3650)
    plan: PlanKey | None = None
    max_storage_gb: int | None = Field(default=None, ge=1, le=100_000)  # None: no limit
    plan_ends_at: datetime | None = None  # None: no end date
    is_active: bool | None = None


class PhotographerOut(BaseModel):
    id: int
    email: str
    is_active: bool
    must_change_password: bool
    created_at: datetime
    studio_name: str
    contact_name: str | None
    phone: str | None
    max_buckets: int
    max_photos_per_bucket: int
    link_expiry_days: int
    plan: str
    plan_ends_at: datetime | None
    max_storage_gb: int | None
    bucket_count: int
    photo_count: int
    storage_used_bytes: int


class PhotographerCreated(BaseModel):
    photographer: PhotographerOut
    temp_password: str


class EnquiryOut(ORM):
    id: int
    name: str
    email: str
    phone: str | None
    studio: str | None
    message: str | None
    is_handled: bool
    created_at: datetime


class HandledIn(BaseModel):
    value: bool


class AdminCreate(BaseModel):
    email: EmailStr


class AdminOut(ORM):
    id: int
    email: str
    is_active: bool
    must_change_password: bool
    created_at: datetime


class AdminCreated(BaseModel):
    admin: AdminOut
    temp_password: str


class UnprocessedBucket(BaseModel):
    bucket_id: int
    bucket_name: str
    studio_name: str | None
    photographer_email: str
    uploading: int
    pending: int
    processing: int
    failed: int
    queueable: int  # settled photos the queue button picks up (uploading ones only if their file arrived)
    oldest_at: datetime


class RequeueIn(BaseModel):
    bucket_id: int | None = None


class RequeueOut(BaseModel):
    considered: int
    queued: int
    missing_file: int


class AdminStats(BaseModel):
    photographers: int
    active_photographers: int
    buckets: int
    photos: int
    open_enquiries: int


# ---------- Buckets & photos ----------


class BucketCreate(BaseModel):
    name: str = Field(min_length=1, max_length=160)
    event_date: str | None = Field(default=None, max_length=20)


class BucketUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=160)
    event_date: str | None = Field(default=None, max_length=20)


class BucketOut(BaseModel):
    id: int
    name: str
    event_date: str | None
    slug: str
    share_url: str
    created_at: datetime
    expires_at: datetime
    is_expired: bool
    photo_count: int
    ready_count: int
    pending_count: int
    failed_count: int
    cover_url: str | None = None


class UploadFile(BaseModel):
    filename: str = Field(max_length=255)
    content_type: str = Field(max_length=80)
    size: int = Field(ge=1, le=80 * 1024 * 1024)


class UploadRequest(BaseModel):
    files: list[UploadFile] = Field(min_length=1, max_length=100)
    session_id: int | None = None


class UploadSessionStart(BaseModel):
    files_total: int = Field(ge=0, le=1_000_000)
    skipped_count: int = Field(default=0, ge=0, le=1_000_000)
    bytes_total: int = Field(ge=0)


class UploadSessionFinish(BaseModel):
    uploaded_count: int = Field(ge=0)
    upload_failed_count: int = Field(ge=0)
    cancelled: bool = False
    error: str | None = Field(default=None, max_length=500)


class UploadSessionOut(ORM):
    id: int
    photographer_id: int
    studio_name: str | None = None
    photographer_email: str | None = None
    bucket_id: int | None
    bucket_name: str
    files_total: int
    skipped_count: int
    bytes_total: int
    uploaded_count: int
    upload_failed_count: int
    cancelled: bool
    error: str | None
    processed_count: int
    processing_failed_count: int
    started_at: datetime
    upload_finished_at: datetime | None
    processing_finished_at: datetime | None
    upload_seconds: float | None = None  # started -> browser finished
    total_seconds: float | None = None  # started -> last photo processed


class UploadTarget(BaseModel):
    photo_id: int
    filename: str
    url: str
    content_type: str


class UploadComplete(BaseModel):
    photo_ids: list[int] = Field(min_length=1, max_length=100)


class PhotoOut(BaseModel):
    id: int
    filename: str
    status: str
    face_count: int
    thumb_url: str | None
    error: str | None = None


class PhotoDelete(BaseModel):
    photo_ids: list[int] = Field(min_length=1, max_length=500)


class PhotoPage(BaseModel):
    items: list[PhotoOut]
    total: int


# ---------- Bookings ----------


class BookingIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    email: EmailStr | None = None
    phone: str | None = Field(default=None, max_length=40)
    event_type: str | None = Field(default=None, max_length=80)
    event_date: str | None = Field(default=None, max_length=20)
    message: str | None = Field(default=None, max_length=4000)
    website: str | None = None  # honeypot

    @field_validator("email", mode="before")
    @classmethod
    def blank_email_is_none(cls, v):
        return v or None


class BookingOut(ORM):
    id: int
    name: str
    email: str | None
    phone: str | None
    event_type: str | None
    event_date: str | None
    message: str | None
    is_contacted: bool
    created_at: datetime
    bucket_name: str | None = None


# ---------- Guest ----------


class GuestBranding(BaseModel):
    studio_name: str
    tagline: str | None
    phone: str | None
    public_email: str | None
    website: str | None
    instagram: str | None
    brand_color: str
    logo_url: str | None


class GuestEvent(BaseModel):
    name: str
    event_date: str | None
    photo_count: int
    branding: GuestBranding


class GuestMatch(BaseModel):
    id: int
    token: str
    thumb_url: str | None  # only for the first page; the rest come from /links
    width: int | None
    height: int | None
    similarity: float


class GuestMatchResult(BaseModel):
    matches: list[GuestMatch]
    still_processing: int


class GuestPhotoRef(BaseModel):
    id: int
    token: str = Field(max_length=64)


class GuestLinksIn(BaseModel):
    photos: list[GuestPhotoRef] = Field(min_length=1, max_length=60)
    kinds: list[Literal["thumb", "web", "download"]] = Field(min_length=1, max_length=3)


class GuestPhotoLinks(BaseModel):
    id: int
    thumb_url: str | None
    web_url: str | None
    download_url: str | None


class GuestLinks(BaseModel):
    photos: list[GuestPhotoLinks]
