"""Sends photos to the processing queue (SQS) when SQS_QUEUE_URL is set.

New uploads reach the queue on their own through S3 events. The API only sends
photos that need processing again: retries, and originals uploaded before the queue existed.
Messages look like {"photo_id": 123}; the Lambda accepts these and S3 event notifications.
"""

import json
from functools import lru_cache
from urllib.parse import urlparse

import boto3

from .config import get_settings


def enabled() -> bool:
    return bool(get_settings().sqs_queue_url)


@lru_cache
def _client():
    # The queue URL names its region: https://sqs.ap-south-1.amazonaws.com/<account>/<name>
    host = urlparse(get_settings().sqs_queue_url).hostname or ""
    parts = host.split(".")
    region = parts[1] if len(parts) > 2 and parts[0] == "sqs" else get_settings().s3_region
    return boto3.client("sqs", region_name=region)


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
