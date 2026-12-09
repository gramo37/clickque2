"""AWS Lambda entry point: processes photos from the SQS queue.

Each SQS message is either an S3 event (a browser finished uploading uploads/{bucket}/{photo}_...)
or {"photo_id": 123} sent by the API for retries. Processing (app/processing.py):
web copy + thumbnail to S3, faces to the database.

A photo that fails cleanly (unreadable file, ...) is marked `failed` and its message is done.
Only crashes (timeout, out of memory) and database outages make SQS retry the message;
after 3 tries it goes to the dead-letter queue.
"""

import json
import logging
import os
from datetime import datetime, timezone
from urllib.parse import unquote_plus

log = logging.getLogger("clickque.lambda")
log.setLevel(logging.INFO)


def _load_database_url() -> None:
    """Read DATABASE_URL from SSM Parameter Store once per container, before the app reads settings."""
    name = os.environ.get("DATABASE_URL_PARAM")
    if name and not os.environ.get("DATABASE_URL"):
        import boto3

        param = boto3.client("ssm").get_parameter(Name=name, WithDecryption=True)
        os.environ["DATABASE_URL"] = param["Parameter"]["Value"]


_load_database_url()

from .config import LAMBDA_ENV, check_env  # noqa: E402

check_env(LAMBDA_ENV)  # fail the container's init, not each photo

from . import faces, storage  # noqa: E402  (settings must see DATABASE_URL first)
from .db import SessionLocal  # noqa: E402
from .models import Photo, PhotoStatus  # noqa: E402
from .processing import process_photo  # noqa: E402

faces._models()  # load the ONNX models during init, not on the first photo


def _photo_ids(body: dict) -> list[tuple[int, str | None]]:
    """(photo id, S3 key or None) pairs named by one message body."""
    if "photo_id" in body:
        return [(int(body["photo_id"]), None)]
    out = []
    for rec in body.get("Records", []):  # S3 event notification; s3:TestEvent has no Records
        key = unquote_plus(rec.get("s3", {}).get("object", {}).get("key", ""))
        pid = storage.photo_id_from_upload_key(key)
        if pid is not None:
            out.append((pid, key))
    return out


def _claim(photo_id: int, key: str | None) -> bool:
    """Mark the photo `processing`. False if there is nothing to do."""
    with SessionLocal() as db:
        photo = db.get(Photo, photo_id)
        if photo is None:
            return False  # deleted before processing
        if key is not None and photo.original_key != key:
            log.warning("photo %s: event key %s does not match %s, skipped", photo_id, key, photo.original_key)
            return False
        if key is not None and photo.status == PhotoStatus.ready:
            return False  # S3 can deliver an event twice; a retry ({"photo_id"}) always reprocesses
        photo.status = PhotoStatus.processing
        photo.processed_at = datetime.now(timezone.utc)
        db.commit()
        return True


def handler(event, context):
    failures = []
    for record in event.get("Records", []):
        try:
            for photo_id, key in _photo_ids(json.loads(record["body"])):
                if _claim(photo_id, key) and process_photo(photo_id):
                    log.info("photo %s ready", photo_id)
        except Exception:
            log.exception("message %s failed; SQS will retry it", record.get("messageId"))
            failures.append({"itemIdentifier": record["messageId"]})
    # Partial batch response: only the failed messages go back to the queue.
    return {"batchItemFailures": failures}
