"""Photo storage: the AWS S3 bucket from stack ClickQue-Photos.

Credentials come from boto3's usual chain (the server's IAM role on EC2, or AWS_* variables / an
AWS profile elsewhere). Browsers never get credentials, only short-lived presigned URLs.
"""

from functools import lru_cache

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from .config import get_settings

PUT_EXPIRY_SECONDS = 60 * 60  # long batches of uploads on slow venue wifi
GET_EXPIRY_SECONDS = 60 * 60 * 6


@lru_cache
def client():
    return boto3.client(
        "s3",
        region_name=get_settings().s3_region,
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
    )


def bucket_name() -> str:
    return get_settings().s3_bucket


# ---------- Key layout ----------
#
# uploads/{bucket}/{photo}_{uuid}_{name}   originals uploaded by the browser. S3 events on this prefix
#                                          start processing, and the photo id in the name finds its row.
# buckets/{bucket}/web|thumb/{photo}.jpg   copies written by processing (never trigger events)
# buckets/{bucket}/original/...            originals from before the uploads/ prefix existed

UPLOAD_PREFIX = "uploads/"


def upload_key(bucket_id: int, photo_id: int, unique: str, name: str) -> str:
    return f"{UPLOAD_PREFIX}{bucket_id}/{photo_id}_{unique}_{name}"


def photo_id_from_upload_key(key: str) -> int | None:
    """The photo id in an uploads/ key, or None for any other key."""
    if not key.startswith(UPLOAD_PREFIX):
        return None
    parts = key.split("/", 2)
    if len(parts) != 3:
        return None
    head = parts[2].split("_", 1)[0]
    return int(head) if head.isdigit() else None


def bucket_prefixes(bucket_id: int) -> list[str]:
    """Every prefix that holds files for one event bucket."""
    return [f"{UPLOAD_PREFIX}{bucket_id}/", f"buckets/{bucket_id}/"]


def presign_put(key: str, content_type: str) -> str:
    return client().generate_presigned_url(
        "put_object",
        Params={"Bucket": bucket_name(), "Key": key, "ContentType": content_type},
        ExpiresIn=PUT_EXPIRY_SECONDS,
    )


def presign_get(key: str, download_name: str | None = None) -> str:
    params = {"Bucket": bucket_name(), "Key": key}
    if download_name:
        safe = download_name.replace('"', "")
        params["ResponseContentDisposition"] = f'attachment; filename="{safe}"'
    return client().generate_presigned_url("get_object", Params=params, ExpiresIn=GET_EXPIRY_SECONDS)


def get_bytes(key: str) -> bytes:
    return client().get_object(Bucket=bucket_name(), Key=key)["Body"].read()


def put_bytes(key: str, data: bytes, content_type: str) -> None:
    client().put_object(
        Bucket=bucket_name(),
        Key=key,
        Body=data,
        ContentType=content_type,
        CacheControl="public, max-age=31536000, immutable",
    )


def object_exists(key: str) -> bool:
    """True if the object is there, False only if storage says it isn't. Other errors (permissions,
    network) raise, so callers never mistake a broken connection for a missing file."""
    try:
        client().head_object(Bucket=bucket_name(), Key=key)
        return True
    except ClientError as e:
        if e.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
            return False
        raise


def delete_prefix(prefix: str) -> None:
    client = client()
    paginator = client.get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=bucket_name(), Prefix=prefix):
        keys = [{"Key": o["Key"]} for o in page.get("Contents", [])]
        for i in range(0, len(keys), 1000):
            client.delete_objects(Bucket=bucket_name(), Delete={"Objects": keys[i : i + 1000]})


def check_bucket() -> None:
    """Raise if the photos bucket can't be reached with the server's credentials."""
    try:
        client().head_bucket(Bucket=bucket_name())
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code", "")
        raise RuntimeError(
            f"bucket not reachable ({code}): check S3_BUCKET, S3_REGION and that the server's IAM role "
            "or AWS credentials have the ClickQuePhotosAccess policy"
        ) from e
