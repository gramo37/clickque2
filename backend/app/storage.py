"""S3-compatible object storage (AWS S3, Cloudflare R2, MinIO).

Two clients: one for server-side reads and writes (S3_ENDPOINT, may be a
private Docker hostname) and one that signs URLs for browsers
(S3_PUBLIC_ENDPOINT). The host is part of the signature, so presigned URLs
must be signed against the address the browser will actually call.
"""

from functools import lru_cache

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from .config import get_settings

PUT_EXPIRY_SECONDS = 60 * 60  # long batches of uploads on slow venue wifi
GET_EXPIRY_SECONDS = 60 * 60 * 6


def _client(endpoint: str | None):
    s = get_settings()
    return boto3.client(
        "s3",
        endpoint_url=endpoint or None,
        region_name=s.s3_region,
        aws_access_key_id=s.s3_access_key or None,
        aws_secret_access_key=s.s3_secret_key or None,
        config=Config(signature_version="s3v4", s3={"addressing_style": "path"}),
    )


@lru_cache
def internal_client():
    return _client(get_settings().s3_endpoint)


@lru_cache
def public_client():
    s = get_settings()
    return _client(s.s3_public_endpoint or s.s3_endpoint)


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
    return public_client().generate_presigned_url(
        "put_object",
        Params={"Bucket": bucket_name(), "Key": key, "ContentType": content_type},
        ExpiresIn=PUT_EXPIRY_SECONDS,
    )


def presign_get(key: str, download_name: str | None = None) -> str:
    params = {"Bucket": bucket_name(), "Key": key}
    if download_name:
        safe = download_name.replace('"', "")
        params["ResponseContentDisposition"] = f'attachment; filename="{safe}"'
    return public_client().generate_presigned_url("get_object", Params=params, ExpiresIn=GET_EXPIRY_SECONDS)


def get_bytes(key: str) -> bytes:
    return internal_client().get_object(Bucket=bucket_name(), Key=key)["Body"].read()


def put_bytes(key: str, data: bytes, content_type: str) -> None:
    internal_client().put_object(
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
        internal_client().head_object(Bucket=bucket_name(), Key=key)
        return True
    except ClientError as e:
        if e.response.get("Error", {}).get("Code") in ("404", "NoSuchKey", "NotFound"):
            return False
        raise


def delete_prefix(prefix: str) -> None:
    client = internal_client()
    paginator = client.get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=bucket_name(), Prefix=prefix):
        keys = [{"Key": o["Key"]} for o in page.get("Contents", [])]
        for i in range(0, len(keys), 1000):
            client.delete_objects(Bucket=bucket_name(), Delete={"Objects": keys[i : i + 1000]})


def ensure_bucket() -> None:
    """Check the storage bucket is reachable; create it only when it truly does not exist
    (MinIO in development). A 403 means the server's credentials lack access: raise that
    as is instead of trying to create a bucket someone else already owns."""
    client = internal_client()
    try:
        client.head_bucket(Bucket=bucket_name())
        return
    except ClientError as e:
        code = str(e.response.get("Error", {}).get("Code", ""))
        if code not in ("404", "NoSuchBucket", "NotFound"):
            raise RuntimeError(
                f"bucket not reachable ({code}): check S3_REGION and that the server's IAM role or keys allow s3:ListBucket"
            ) from e
    region = get_settings().s3_region
    if region and region not in ("us-east-1", "auto"):
        client.create_bucket(Bucket=bucket_name(), CreateBucketConfiguration={"LocationConstraint": region})
    else:
        client.create_bucket(Bucket=bucket_name())
