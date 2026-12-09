"""Send photos that were never processed to the SQS processing queue.

For photos uploaded before the queue existed (no S3 event will come for them), or after an outage.
Queues every photo that is pending, failed, stuck in processing, or still `uploading` with its file
already in storage. Needs the same settings as the API (backend/.env).

    python scripts/enqueue_photos.py              # all event buckets
    python scripts/enqueue_photos.py --bucket 1   # one event bucket
    python scripts/enqueue_photos.py --dry-run    # only count
"""

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config import check_env  # noqa: E402

check_env()  # before app.db, which needs DATABASE_URL on import

from sqlalchemy import select, update  # noqa: E402

from app import jobs, storage  # noqa: E402
from app.db import SessionLocal  # noqa: E402
from app.models import Photo, PhotoStatus  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--bucket", type=int, help="only this event bucket id")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    with SessionLocal() as db:
        q = select(Photo.id, Photo.status, Photo.original_key).where(Photo.status != PhotoStatus.ready)
        if args.bucket:
            q = q.where(Photo.bucket_id == args.bucket)
        rows = db.execute(q.order_by(Photo.id)).all()
        ids = [
            pid
            for pid, status, key in rows
            if status != PhotoStatus.uploading or (key and storage.object_exists(key))
        ]
        print(f"{len(rows)} photos not ready, {len(ids)} to queue")
        if args.dry_run or not ids:
            return
        db.execute(update(Photo).where(Photo.id.in_(ids)).values(status=PhotoStatus.pending, error=None))
        db.commit()
    print(f"queued {jobs.send_photos(ids)}")


if __name__ == "__main__":
    main()
