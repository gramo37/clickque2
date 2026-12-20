"""When an event's photos have reached the end of the plan that covers them.

Kept free of FastAPI, so the Lambda can use it too. The deletion itself is in cleanup.py.
"""

from datetime import datetime, timedelta, timezone

from .models import Bucket, PhotographerProfile

# Photos and face signatures go this long after the plan ends, unless it is renewed. clickque.app promises it
# (terms, privacy, refund and photo policies, pricing): change them together.
KEEP_AFTER_END = timedelta(days=30)


def aware(dt: datetime) -> datetime:
    # SQLite returns naive datetimes; treat them as UTC.
    return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)


def bucket_expires_at(bucket: Bucket, profile: PhotographerProfile) -> datetime | None:
    """None until the first upload, which starts the clock."""
    if bucket.first_photo_at is None:
        return None
    # Computed from the photographer's current setting, so when the admin
    # changes link expiry it applies to existing links too.
    return aware(bucket.first_photo_at) + timedelta(days=profile.link_expiry_days)


def cover_ends_at(bucket: Bucket, profile: PhotographerProfile) -> datetime | None:
    """When the plan stops covering this event. None: no end in sight, e.g. nothing uploaded yet, or a plan the
    admin set with no end date.

    Solo and Studio end on their end date. The free event and Single event end with their gallery link.
    """
    if profile.plan_ends_at is not None:
        return aware(profile.plan_ends_at)
    if profile.plan in ("free", "event"):
        return bucket_expires_at(bucket, profile)
    return None


def deletes_at(bucket: Bucket, profile: PhotographerProfile) -> datetime | None:
    """The date the photographer was told, while it still stands: renewing the plan lifts it at once."""
    ends = cover_ends_at(bucket, profile)
    if bucket.deletion_due_at is None or bucket.photos_deleted_at is not None:
        return None
    if ends is None or ends > datetime.now(timezone.utc):
        return None
    return aware(bucket.deletion_due_at)
