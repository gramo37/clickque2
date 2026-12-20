"""AWS Lambda entry point: processes photos from the SQS queue, and runs the scheduled sweep.

Each SQS message is {"photo_id": 123}, sent by the API when an upload is confirmed, on retries, and by
the sweep. Processing (app/processing.py): web copy + thumbnail to R2, faces to the database.
The sweep ({"sweep": true}, from an EventBridge schedule) queues uploads whose confirmation was lost:
photos live in Cloudflare R2, which cannot notify SQS by itself (app/requeue.py).
The cleanup ({"cleanup": true}, from its own schedule) deletes photos 30 days after a plan ends (app/cleanup.py).

A photo that fails cleanly (unreadable file, ...) is marked `failed` and its message is done.
Only crashes (timeout, out of memory) and database outages make SQS retry the message;
after 3 tries it goes to the dead-letter queue.
"""

import json
import logging
import os
from datetime import datetime, timezone

log = logging.getLogger("clickque.lambda")
log.setLevel(logging.INFO)


def _load_secrets() -> None:
    """Read secrets from SSM Parameter Store once per container, before the app reads settings.

    SECRET_PARAMS maps variables to parameter names: "DATABASE_URL=/clickque/database-url,R2_SECRET_ACCESS_KEY=..."
    """
    pairs = [p.split("=", 1) for p in os.environ.get("SECRET_PARAMS", "").split(",") if "=" in p]
    wanted = {name.strip(): var.strip() for var, name in pairs if not os.environ.get(var.strip())}
    if not wanted:
        return
    import boto3

    res = boto3.client("ssm").get_parameters(Names=list(wanted), WithDecryption=True)
    if res.get("InvalidParameters"):
        raise RuntimeError(f"SSM parameters not found: {', '.join(res['InvalidParameters'])}")
    for param in res["Parameters"]:
        os.environ[wanted[param["Name"]]] = param["Value"]


_load_secrets()

from .config import LAMBDA_ENV, check_env  # noqa: E402

check_env(LAMBDA_ENV)  # fail the container's init, not each photo

from . import cleanup, faces, requeue  # noqa: E402  (settings must see DATABASE_URL first)
from .db import SessionLocal  # noqa: E402
from .models import Photo, PhotoStatus  # noqa: E402
from .processing import process_photo  # noqa: E402

faces._models()  # load the ONNX models during init, not on the first photo


def _claim(photo_id: int) -> bool:
    """Mark the photo `processing`. False if there is nothing to do."""
    with SessionLocal() as db:
        photo = db.get(Photo, photo_id)
        if photo is None:
            return False  # deleted before processing
        photo.status = PhotoStatus.processing
        photo.processed_at = datetime.now(timezone.utc)
        db.commit()
        return True


def handler(event, context):
    if event.get("sweep"):
        with SessionLocal() as db:
            result = requeue.sweep(db)
        log.info("sweep: %s", result)
        return result
    if event.get("cleanup"):
        with SessionLocal() as db:
            result = cleanup.run(db, lambda: context.get_remaining_time_in_millis() / 1000)
        log.info("cleanup: %s", result)
        return result
    failures = []
    for record in event.get("Records", []):
        try:
            photo_id = int(json.loads(record["body"])["photo_id"])
            if _claim(photo_id) and process_photo(photo_id):
                log.info("photo %s ready", photo_id)
        except Exception:
            log.exception("message %s failed; SQS will retry it", record.get("messageId"))
            failures.append({"itemIdentifier": record["messageId"]})
    # Partial batch response: only the failed messages go back to the queue.
    return {"batchItemFailures": failures}
