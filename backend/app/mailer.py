"""Email through Resend (https://resend.com/docs/api-reference/emails/send-email)."""

import json
import urllib.request

from .config import get_settings


def send(to: str, subject: str, text: str, html: str, idempotency_key: str) -> None:
    """Raises unless Resend accepted the email. The same key within 24 hours does not send it twice."""
    s = get_settings()
    request = urllib.request.Request(
        "https://api.resend.com/emails",
        data=json.dumps(
            {"from": s.email_from, "to": [to], "reply_to": s.support_email, "subject": subject, "text": text, "html": html}
        ).encode(),
        headers={
            "Authorization": f"Bearer {s.resend_api_key}",
            "Content-Type": "application/json",
            "User-Agent": "clickque/1.0",  # Resend refuses requests without one
            "Idempotency-Key": idempotency_key,
        },
    )
    with urllib.request.urlopen(request, timeout=10) as response:
        response.read()
