"""Send photos that were never processed to the SQS processing queue.

For photos stuck after an outage, or failed ones worth another try (the Lambda's sweep skips failed photos).
Queues every photo that is pending, failed, stuck in processing, or still `uploading` with its file
already in storage, leaving alone photos touched in the last 15 minutes. Needs the same settings as
the API (backend/.env). Admins can do the same from the app: Admin > Processing > Queue photos.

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

from app import requeue  # noqa: E402
from app.db import SessionLocal  # noqa: E402


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--bucket", type=int, help="only this event bucket id")
    ap.add_argument("--dry-run", action="store_true")
    args = ap.parse_args()

    with SessionLocal() as db:
        res = requeue.requeue(db, bucket_id=args.bucket, dry_run=args.dry_run)
    verb = "would queue" if args.dry_run else "queued"
    print(f"{res['considered']} photos unprocessed, {verb} {res['queued']}, {res['missing_file']} never uploaded")


if __name__ == "__main__":
    main()
