"""AWS Lambda entry point for the scheduled cleanup (cleanup.py): same image as photo processing, its own function.

Apart, so that a missing Resend key or a long deletion can never hold up photo processing.
"""

import logging

from . import lambda_secrets

log = logging.getLogger("clickque")
log.setLevel(logging.INFO)

lambda_secrets.load()

from .config import CLEANUP_ENV, check_env  # noqa: E402

check_env(CLEANUP_ENV)

from . import cleanup  # noqa: E402  (settings must see DATABASE_URL first)
from .db import SessionLocal  # noqa: E402


def handler(event, context):
    with SessionLocal() as db:
        result = cleanup.run(db, lambda: context.get_remaining_time_in_millis() / 1000)
    log.info("cleanup: %s", result)
    return result
