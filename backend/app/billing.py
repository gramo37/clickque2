"""Online payment for plans, through Dodo Payments.

Every plan is a one-time payment for a fixed period and never renews by itself, as the terms and the refund policy
on clickque.app say, so this uses Dodo's one-time products, not its subscriptions.

  1. POST /api/me/billing/checkout saves a `pending` Payment and opens a Dodo checkout session for it.
  2. The photographer pays on Dodo's page and is sent back to /dashboard/plan/payments/{id}.
  3. settle() marks the payment `paid` and sets the plan, once. Two things call it, in either order: Dodo's
     webhook, and the page in step 2, which asks Dodo itself. So local tests work without a public webhook URL.

Off until DODO_PAYMENTS_API_KEY is set: photographers then send a plan request to the admin instead.
"""

import calendar
import json
import logging
from datetime import datetime, timezone
from functools import lru_cache

from dodopayments import DodoPayments
from fastapi import HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from standardwebhooks import Webhook

from . import services
from .config import get_settings
from .models import Bucket, Payment, PaymentStatus, PhotographerProfile, User, WebhookEvent, WebhookStatus
from .plans import GB, PERIOD_MONTHS, PLANS, limits

log = logging.getLogger("clickque.billing")


@lru_cache
def client() -> DodoPayments:
    s = get_settings()
    return DodoPayments(bearer_token=s.dodo_payments_api_key, environment=s.dodo_payments_environment, timeout=20)


def add_months(start: datetime, months: int) -> datetime:
    """The same day, `months` later, or that month's last day if it is shorter."""
    index = start.month - 1 + months
    year, month = start.year + index // 12, index % 12 + 1
    return start.replace(year=year, month=month, day=min(start.day, calendar.monthrange(year, month)[1]))


# ---------- Plans ----------


def check_can_buy(profile: PhotographerProfile, plan: str, billing: str) -> None:
    """Refuse a purchase that would give the photographer nothing, or less than they have."""
    if billing not in PLANS[plan].prices:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Choose a billing period this plan has")
    if services.plan_ended(profile):
        return
    if plan == "event" and profile.plan not in ("free", "event"):
        raise HTTPException(status.HTTP_409_CONFLICT, "Your current plan already covers more than a single event")
    if plan != "event" and plan == profile.plan and profile.plan_ends_at is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "You already have this plan, with no end date")


def apply_plan(db: Session, profile: PhotographerProfile, plan: str, billing: str, now: datetime) -> None:
    """Give a photographer what they paid for."""
    current = profile.plan
    new = limits(plan)
    if plan == "event":
        # Each payment adds one event and its storage to what the account already holds.
        used = services.usage(db, profile.user_id)[0]
        events = db.scalar(select(func.count(Bucket.id)).where(Bucket.photographer_id == profile.user_id)) or 0
        storage = -(-used // GB)
        if current == "event":
            events = max(events, profile.max_buckets)
            storage = max(storage, profile.max_storage_gb or 0)
        elif current == "free" and not profile.trial_used:
            events = max(events, profile.max_buckets)  # an unused free event is still theirs
        new["max_buckets"] += events
        new["max_storage_gb"] += storage
        profile.plan_ends_at = None  # a single event ends with its gallery link
    else:
        ends = profile.plan_ends_at
        extend = current == plan and ends is not None and services.aware(ends) > now
        profile.plan_ends_at = add_months(services.aware(ends) if extend else now, PERIOD_MONTHS[billing])
    # Link expiry applies to existing galleries too, so a purchase must never shorten it.
    new["link_expiry_days"] = max(new["link_expiry_days"], profile.link_expiry_days)
    for key, value in new.items():
        setattr(profile, key, value)
    profile.plan = plan


# ---------- Payments ----------


def start_checkout(db: Session, user: User, plan: str, billing: str) -> str:
    """Open a Dodo checkout for a plan and return the address of its payment page."""
    s = get_settings()
    payment = Payment(photographer_id=user.id, plan=plan, billing=billing, environment=s.dodo_payments_environment)
    db.add(payment)
    db.commit()  # its id goes into the return address
    app_url = s.frontend_url.rstrip("/")
    try:
        session = client().checkout_sessions.create(
            product_cart=[{"product_id": s.dodo_product_ids[f"{plan}_{billing}"], "quantity": 1}],
            customer={"email": user.email, "name": user.profile.contact_name or user.profile.studio_name},
            billing_currency="INR",
            return_url=f"{app_url}/dashboard/plan/payments/{payment.id}",
            cancel_url=f"{app_url}/dashboard/plan",
            metadata={"clickque_payment_id": str(payment.id)},
        )
        if not session.checkout_url:
            raise RuntimeError("Dodo returned no checkout address")
    except Exception:
        log.exception("Could not open a Dodo checkout for payment %s", payment.id)
        payment.status = PaymentStatus.failed  # kept, so the admin sees the attempt
        payment.error = "Could not open the payment page at Dodo"
        db.commit()
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Could not open the payment page. Try again in a moment.")
    payment.checkout_session_id = session.session_id
    db.commit()
    return session.checkout_url


def settle(db: Session, payment_id: int, dodo_payment_id: str, amount: int | None, currency: str | None) -> None:
    """Record a successful payment and set the plan. Safe to call any number of times."""
    payment = db.get(Payment, payment_id, with_for_update=True, populate_existing=True)
    if payment is None or payment.status in (PaymentStatus.paid, PaymentStatus.refunded):
        db.rollback()
        return
    now = datetime.now(timezone.utc)
    payment.status = PaymentStatus.paid
    payment.dodo_payment_id = dodo_payment_id
    payment.amount = amount
    payment.currency = currency
    payment.paid_at = now
    payment.error = None
    profile = db.scalar(
        select(PhotographerProfile)
        .where(PhotographerProfile.user_id == payment.photographer_id)
        .with_for_update()
        .execution_options(populate_existing=True)
    )
    apply_plan(db, profile, payment.plan, payment.billing, now)
    db.commit()
    log.info("Payment %s settled: %s %s for photographer %s", payment.id, payment.plan, payment.billing, payment.photographer_id)


def refresh(db: Session, payment: Payment) -> None:
    """Ask Dodo how an unsettled payment went."""
    if payment.status not in (PaymentStatus.pending, PaymentStatus.failed) or not payment.checkout_session_id:
        return
    if payment.environment != get_settings().dodo_payments_environment:
        return  # the other mode's payments cannot be looked up with this key
    try:
        session = client().checkout_sessions.retrieve(payment.checkout_session_id)
        settled = session.payment_id and session.payment_status in ("succeeded", "failed", "cancelled")
        result = client().payments.retrieve(session.payment_id) if settled else None
    except Exception:
        log.exception("Could not look up payment %s at Dodo", payment.id)
        return  # still unsettled: the page asks again, and the webhook may arrive first
    if result and session.payment_status == "succeeded":
        settle(db, payment.id, result.payment_id, result.total_amount, result.currency)
    elif result:
        mark_failed(db, payment.id, result.error_message or f"Payment {session.payment_status}")
    db.refresh(payment)


def mark_failed(db: Session, payment_id: int, error: str) -> None:
    """Not final: the photographer can try again on the same checkout page, and settle() then takes over."""
    payment = db.get(Payment, payment_id, with_for_update=True, populate_existing=True)
    if payment is not None and payment.status in (PaymentStatus.pending, PaymentStatus.failed):
        payment.status = PaymentStatus.failed
        payment.error = error
    db.commit()


# ---------- Webhook ----------


def verify_webhook(body: bytes, headers: dict[str, str]) -> dict:
    """The event, or WebhookVerificationError if Dodo did not sign it with our key."""
    Webhook(get_settings().dodo_payments_webhook_key).verify(body, headers)
    return json.loads(body)


def receive_event(db: Session, webhook_id: str, event: dict) -> None:
    """Act on a verified event and keep a record of the call. Raises if it failed, so that Dodo sends it again."""
    kind = str(event.get("type"))
    data = event.get("data") or {}
    payment_id = None
    try:
        payment = _find_payment(db, kind, data)
        payment_id = payment.id if payment else None
        handled = payment is not None and _handle(db, payment, kind, data)
    except Exception as e:
        db.rollback()
        record_call(db, webhook_id, kind, WebhookStatus.failed, payment_id, f"{type(e).__name__}: {e}"[:500])
        raise
    record_call(db, webhook_id, kind, WebhookStatus.processed if handled else WebhookStatus.ignored, payment_id)


def _find_payment(db: Session, kind: str, data: dict) -> Payment | None:
    if kind.startswith("payment.") and data.get("checkout_session_id"):
        return db.scalar(select(Payment).where(Payment.checkout_session_id == data["checkout_session_id"]))
    if kind.startswith("refund.") and data.get("payment_id"):
        return db.scalar(select(Payment).where(Payment.dodo_payment_id == data["payment_id"]))
    return None  # about something we did not sell


def _handle(db: Session, payment: Payment, kind: str, data: dict) -> bool:
    """Whether the event is one we act on."""
    if kind == "payment.succeeded":
        settle(db, payment.id, data["payment_id"], data.get("total_amount"), data.get("currency"))
    elif kind in ("payment.failed", "payment.cancelled"):
        mark_failed(db, payment.id, data.get("error_message") or f"Payment {kind.split('.')[1]}")
    elif kind == "refund.succeeded" and not data.get("is_partial"):
        # Only recorded. Whether the plan ends is the admin's call (a double payment is refunded, the plan stays).
        payment.status = PaymentStatus.refunded
        db.commit()
    else:
        return False
    return True


def record_call(
    db: Session, webhook_id: str, kind: str, outcome: WebhookStatus, payment_id: int | None = None, error: str | None = None
) -> None:
    for _ in range(2):
        now = datetime.now(timezone.utc)
        call = db.scalar(select(WebhookEvent).where(WebhookEvent.webhook_id == webhook_id).with_for_update())
        if call is None:
            call = WebhookEvent(webhook_id=webhook_id, kind=kind[:80], attempts=0, received_at=now)
            db.add(call)
        call.status, call.error, call.last_at = outcome, error, now
        call.payment_id = payment_id or call.payment_id
        call.attempts += 1
        try:
            db.commit()
            return
        except IntegrityError:  # the same event, arriving twice at once: count it on the other's row
            db.rollback()


def record_refused(db: Session, reason: str) -> None:
    """One row for all refused calls: anyone can send them, so they must not be able to fill the table."""
    record_call(db, "refused", "Unverified call", WebhookStatus.refused, error=reason)
