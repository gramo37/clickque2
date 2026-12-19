import logging

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session
from standardwebhooks import WebhookVerificationError

from .. import billing
from ..config import get_settings
from ..db import get_db
from ..deps import require_photographer
from ..models import Payment, PaymentStatus, User
from ..schemas import BillingOut, CheckoutOut, PaymentOut, PlanRequestIn

log = logging.getLogger("clickque.billing")
router = APIRouter(tags=["billing"])


@router.get("/api/me/billing", response_model=BillingOut)
def get_billing(user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    """Whether plans can be paid for online, and the photographer's past payments."""
    s = get_settings()
    shown = (PaymentStatus.paid, PaymentStatus.refunded)  # not the checkouts they opened and left
    payments = db.scalars(
        select(Payment).where(Payment.photographer_id == user.id, Payment.status.in_(shown)).order_by(Payment.id.desc())
    ).all()
    return BillingOut(
        online=s.billing_enabled,
        test_mode=s.billing_enabled and s.dodo_payments_environment == "test_mode",
        payments=[PaymentOut.model_validate(p) for p in payments],
    )


@router.post("/api/me/billing/checkout", response_model=CheckoutOut)
def checkout(body: PlanRequestIn, user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    if not get_settings().billing_enabled:
        raise HTTPException(status.HTTP_409_CONFLICT, "Online payment is not available yet. Send a plan request instead.")
    billing.check_can_buy(user.profile, body.plan, body.billing)
    return CheckoutOut(checkout_url=billing.start_checkout(db, user, body.plan, body.billing))


@router.post("/api/me/billing/payments/{payment_id}/check", response_model=PaymentOut)
def check_payment(payment_id: int, user: User = Depends(require_photographer), db: Session = Depends(get_db)):
    """The page Dodo sends people back to calls this until the payment is settled."""
    payment = db.get(Payment, payment_id)
    if payment is None or payment.photographer_id != user.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Payment not found")
    if get_settings().billing_enabled:
        billing.refresh(db, payment)
    return payment


async def _raw_body(request: Request) -> bytes:
    return await request.body()


@router.post("/api/billing/webhook")
def webhook(request: Request, body: bytes = Depends(_raw_body), db: Session = Depends(get_db)):
    """Events from Dodo Payments. Anything but a 2xx makes Dodo send the event again later."""
    if not get_settings().dodo_payments_webhook_key:
        billing.record_refused(db, "DODO_PAYMENTS_WEBHOOK_KEY is not set on the server")
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "DODO_PAYMENTS_WEBHOOK_KEY is not set")
    try:
        event = billing.verify_webhook(body, dict(request.headers))
    except WebhookVerificationError:
        log.warning("Refused a webhook with a bad signature")
        billing.record_refused(db, "The signature does not match DODO_PAYMENTS_WEBHOOK_KEY, or the call is too old")
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Bad signature")
    billing.receive_event(db, request.headers["webhook-id"][:120], event)
    return {"ok": True}
