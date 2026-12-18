"""Sends photos to the processing queue (SQS_QUEUE_URL).

R2 has no events that reach SQS, so the API queues every photo itself: when the browser confirms an
upload, on retries, and from the admin Processing page. A scheduled sweep in the Lambda queues uploads
whose confirmation never arrived (app/requeue.py). Messages look like {"photo_id": 123}.
"""

import json
from functools import lru_cache
from urllib.parse import urlparse

import boto3

from .config import get_settings


@lru_cache
def _client():
    # The queue URL names its region: https://sqs.ap-south-1.amazonaws.com/<account>/<name>
    host = urlparse(get_settings().sqs_queue_url).hostname or ""
    parts = host.split(".")
    if len(parts) < 3 or parts[0] != "sqs":
        raise RuntimeError(f"SQS_QUEUE_URL should look like https://sqs.<region>.amazonaws.com/..., not {host}")
    return boto3.client("sqs", region_name=parts[1])


def send_photos(photo_ids: list[int]) -> int:
    """Queue photos for processing. Returns how many were accepted."""
    url = get_settings().sqs_queue_url
    sent = 0
    for i in range(0, len(photo_ids), 10):  # SQS takes at most 10 messages per batch
        chunk = photo_ids[i : i + 10]
        res = _client().send_message_batch(
            QueueUrl=url,
            Entries=[{"Id": str(pid), "MessageBody": json.dumps({"photo_id": pid})} for pid in chunk],
        )
        sent += len(res.get("Successful", []))
    return sent
