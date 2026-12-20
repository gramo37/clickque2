"""Deletes an event's photos and face signatures 30 days after the plan that covered it ended.

Run every few hours by its own Lambda (cleanup_handler.py). For each event with photos whose plan has ended:

  1. Email the photographer, and set `deletion_due_at` to 30 days from then.
  2. Email again in the last 7 days.
  3. On the due date, check once more that the plan was not renewed, then delete.

Nothing is deleted that was not warned about twice: each step needs the one before it, and an email Resend did not
accept does not count, so without RESEND_API_KEY nothing is ever deleted. Renewing at any point starts over.
The event itself stays in the dashboard, without photos, and so do its bookings.
"""

import hashlib
import html
import logging
import time
from collections import defaultdict
from collections.abc import Callable
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from . import mailer, storage
from .config import get_settings
from .models import Bucket, Face, Photo, PhotographerProfile, PhotoStatus, User
from .retention import KEEP_AFTER_END, aware, cover_ends_at

log = logging.getLogger("clickque.cleanup")

REMIND_BEFORE = timedelta(days=7)
IST = timezone(timedelta(hours=5, minutes=30))
SPARE_SECONDS = 15  # stop starting work with this much of the run left; the next run carries on


def run(db: Session, seconds_left: Callable[[], float] = lambda: float("inf")) -> dict:
    result = {"warned": 0, "reminded": 0, "deleted": 0, "email_failed": 0, "unfinished": 0}
    if not get_settings().resend_api_key.strip():
        log.warning("RESEND_API_KEY is not set: nobody can be warned, so nothing is deleted")
        return result
    more_time = lambda: seconds_left() > SPARE_SECONDS  # noqa: E731
    now = datetime.now(timezone.utc)

    has_photos = select(Photo.id).where(Photo.bucket_id == Bucket.id, Photo.status != PhotoStatus.uploading).exists()
    rows = db.execute(
        select(Bucket, PhotographerProfile, User)
        .join(User, User.id == Bucket.photographer_id)
        .join(PhotographerProfile, PhotographerProfile.user_id == User.id)
        .where(Bucket.photos_deleted_at.is_(None), has_photos)
        .order_by(Bucket.id)
    ).all()

    warn, remind, due = defaultdict(list), defaultdict(list), []
    people = {}
    for bucket, profile, user in rows:
        people[user.id] = (user, profile)
        ends = cover_ends_at(bucket, profile)
        if ends is None or ends > now:
            bucket.deletion_due_at = bucket.deletion_reminded_at = None  # renewed, or never ended
        elif bucket.deletion_due_at is None:
            warn[user.id].append(bucket)
        elif bucket.deletion_reminded_at is None:
            if now >= aware(bucket.deletion_due_at) - REMIND_BEFORE:
                remind[user.id].append(bucket)
        elif now >= aware(bucket.deletion_due_at):
            due.append(bucket.id)
    db.commit()

    # One email per person, however many of their events it is about.
    for group, notice, reminder in ((warn, KEEP_AFTER_END, False), (remind, REMIND_BEFORE, True)):
        for user_id, buckets in group.items():
            if not more_time():
                break
            user, profile = people[user_id]
            # A late reminder moves the date, so that it always gives the full 7 days.
            dates = {b.id: max(now + notice, aware(b.deletion_due_at or now)) for b in buckets}
            try:
                _send_notice(user, profile, buckets, dates, reminder)
            except Exception:
                log.exception("could not email photographer %s; trying again next run", user_id)
                result["email_failed"] += 1
                continue
            for b in buckets:
                b.deletion_due_at = dates[b.id]
                if reminder:
                    b.deletion_reminded_at = now
            db.commit()
            result["reminded" if reminder else "warned"] += 1
            time.sleep(0.6)  # stay under Resend's requests per second

    for bucket_id in due:
        if not more_time():
            break
        if _mark_deleted(db, bucket_id):
            result["deleted"] += 1

    # Those just marked, and any an earlier run could not finish.
    for bucket_id in db.scalars(
        select(Bucket.id)
        .where(Bucket.photos_deleted_at.is_not(None), select(Photo.id).where(Photo.bucket_id == Bucket.id).exists())
        .order_by(Bucket.id)
    ).all():
        try:
            done = more_time() and _purge(db, bucket_id, more_time)
        except Exception:
            log.exception("could not delete the files of bucket %s; trying again next run", bucket_id)
            db.rollback()
            done = False
        result["unfinished"] += not done
    return result


def _mark_deleted(db: Session, bucket_id: int) -> bool:
    """The point of no return. False if the plan was renewed since the run began."""
    owner = select(Bucket.photographer_id).where(Bucket.id == bucket_id).scalar_subquery()
    # A payment locks the same row (billing.settle), so it lands wholly before or after this.
    profile = db.scalar(
        select(PhotographerProfile)
        .where(PhotographerProfile.user_id == owner)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    bucket = db.get(Bucket, bucket_id, populate_existing=True)
    now = datetime.now(timezone.utc)
    ends = cover_ends_at(bucket, profile) if bucket and profile else None
    if ends is None or ends > now or bucket.deletion_reminded_at is None or aware(bucket.deletion_due_at) > now:
        db.rollback()
        return False
    bucket.photos_deleted_at = now
    if profile.plan == "free":
        profile.trial_used = True  # as when they delete the event themselves
    db.commit()
    log.info("bucket %s: plan ended %s, deleting its photos", bucket_id, ends)
    return True


def _purge(db: Session, bucket_id: int, more_time: Callable[[], bool]) -> bool:
    """Delete a marked event's face signatures, files and photo rows. The rows go last: they are how an
    unfinished event is found again."""
    db.execute(delete(Face).where(Face.bucket_id == bucket_id))
    db.commit()
    for prefix in storage.bucket_prefixes(bucket_id):
        if not storage.delete_prefix(prefix, more_time) or storage.has_files(prefix):
            return False
    db.execute(delete(Face).where(Face.bucket_id == bucket_id))  # indexed meanwhile by a late processing run
    db.execute(delete(Photo).where(Photo.bucket_id == bucket_id))
    db.commit()
    return True


# ---------- Emails ----------


def _day(dt: datetime) -> str:
    local = dt.astimezone(IST)
    return f"{local.day} {local:%B %Y}"


def _send_notice(user: User, profile: PhotographerProfile, buckets: list[Bucket], dates: dict, reminder: bool) -> None:
    first = _day(min(dates.values()))
    subject = f"{'Reminder: your' if reminder else 'Your'} ClickQue photos will be deleted on {first}"
    ended = (
        f"Your ClickQue plan ended on {_day(aware(profile.plan_ends_at))}."
        if profile.plan_ends_at
        else "The gallery link for the events below has ended, and so has the plan that covered them."
    )
    what = "We will permanently delete the photos and face signatures of:"
    events = [f"{b.name}, on {_day(dates[b.id])}" for b in buckets]
    keep = "To keep them, renew or choose a Solo or Studio plan before that date:"
    link = f"{get_settings().frontend_url.rstrip('/')}/dashboard/plan"
    after = "If you do not need them, you do not have to do anything. Save your own copies first: we cannot bring photos back."
    hello = f"Hello {profile.contact_name or profile.studio_name},"
    bye = "ClickQue"

    text = "\n\n".join([hello, ended, what + "\n" + "\n".join(f"- {e}" for e in events), f"{keep}\n{link}", after, bye])
    p = lambda s: f"<p>{html.escape(s)}</p>"  # noqa: E731
    items = "".join(f"<li>{html.escape(e)}</li>" for e in events)
    body = (
        p(hello) + p(ended) + p(what) + f"<ul>{items}</ul>" + p(keep)
        + f'<p><a href="{html.escape(link)}">See plans</a></p>' + p(after) + p(bye)
    )
    about = f"{user.id}:{reminder}:{sorted((i, _day(d)) for i, d in dates.items())}"
    mailer.send(user.email, subject, text, body, "cleanup-" + hashlib.sha256(about.encode()).hexdigest())
