"""Photo storage: a private Cloudflare R2 bucket, through R2's S3-compatible API.

Credentials are an R2 API token (R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY), separate from the AWS
credentials used for SQS. Browsers never get credentials, only short-lived presigned URLs.
Guest views and downloads come straight from R2, which charges nothing for data out.
"""

from collections.abc import Callable
from functools import lru_cache

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError

from .config import get_settings

PUT_EXPIRY_SECONDS = 60 * 60  # long batches of uploads on slow venue wifi
GET_EXPIRY_SECONDS = 60 * 60 * 6


@lru_cache
def client():
    s = get_settings()
    return boto3.client(
        "s3",
        endpoint_url=f"https://{s.r2_account_id}.r2.cloudflarestorage.com",
        aws_access_key_id=s.r2_access_key_id,
        aws_secret_access_key=s.r2_secret_access_key,
        region_name="auto",
        config=Config(
            signature_version="s3v4",
            s3={"addressing_style": "path"},
            # R2 rejects the checksum headers newer boto3 adds to every upload by default.
            request_checksum_calculation="when_required",
            response_checksum_validation="when_required",
        ),
    )


def bucket_name() -> str:
    return get_settings().r2_bucket


# ---------- Key layout ----------
#
# uploads/{bucket}/{photo}_{uuid}_{name}   originals uploaded by the browser (the photo id leads the name)
# buckets/{bucket}/web|thumb/{photo}.jpg   copies written by processing (never trigger events)
# buckets/{bucket}/original/...            originals from before the uploads/ prefix existed

UPLOAD_PREFIX = "uploads/"


def upload_key(bucket_id: int, photo_id: int, unique: str, name: str) -> str:
    return f"{UPLOAD_PREFIX}{bucket_id}/{photo_id}_{unique}_{name}"


def bucket_prefixes(bucket_id: int) -> list[str]:
    """Every prefix that holds files for one event bucket."""
    return [f"{UPLOAD_PREFIX}{bucket_id}/", f"buckets/{bucket_id}/"]


def presign_put(key: str, content_type: str, size: int) -> str:
    # The size is part of the signature: storage refuses a file larger or smaller than the one declared.
    return client().generate_presigned_url(
        "put_object",
        Params={"Bucket": bucket_name(), "Key": key, "ContentType": content_type, "ContentLength": size},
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


def delete_prefix(prefix: str, keep_going: Callable[[], bool] = lambda: True) -> bool:
    """Delete every file under a prefix. False if keep_going() stopped it before the end."""
    paginator = client().get_paginator("list_objects_v2")
    for page in paginator.paginate(Bucket=bucket_name(), Prefix=prefix):
        if not keep_going():
            return False
        delete_keys([o["Key"] for o in page.get("Contents", [])])
    return True


def has_files(prefix: str) -> bool:
    return client().list_objects_v2(Bucket=bucket_name(), Prefix=prefix, MaxKeys=1).get("KeyCount", 0) > 0


def delete_keys(keys: list[str]) -> None:
    s3 = client()
    for i in range(0, len(keys), 1000):
        s3.delete_objects(Bucket=bucket_name(), Delete={"Objects": [{"Key": k} for k in keys[i : i + 1000]], "Quiet": True})


def check_bucket() -> None:
    """Raise if the photos bucket can't be reached with the server's credentials."""
    try:
        client().head_bucket(Bucket=bucket_name())
    except ClientError as e:
        code = e.response.get("Error", {}).get("Code", "")
        raise RuntimeError(
            f"bucket not reachable ({code}): check R2_BUCKET, R2_ACCOUNT_ID and that the R2 API token "
            "(R2_ACCESS_KEY_ID / R2_SECRET_ACCESS_KEY) has Object Read & Write on that bucket"
        ) from e
