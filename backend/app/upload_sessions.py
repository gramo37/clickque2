"""Keeps each upload session's processing counts and finish time in step with its photos.

Called by the processing Lambda after every photo and by the API when the browser reports the end
of an upload, so whichever happens last sets processing_finished_at.
"""

from datetime import timezone

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from .models import Photo, PhotoStatus, UploadSession


def refresh(db: Session, session_id: int) -> None:
    """Recount the session's photos and set processing_finished_at once none are left to process.

    Counting (rather than incrementing) keeps it right when SQS delivers twice or a failed photo is retried.
    Locks the session row; the caller commits.
    """
    session = db.get(UploadSession, session_id, with_for_update=True)
    if session is None:
        return
    counts = dict(
        db.execute(
            select(Photo.status, func.count())
            .where(Photo.upload_session_id == session_id)
            .group_by(Photo.status)
        ).all()
    )
    ready = counts.get(PhotoStatus.ready, 0)
    failed = counts.get(PhotoStatus.failed, 0)
    busy = counts.get(PhotoStatus.pending, 0) + counts.get(PhotoStatus.processing, 0)
    session.processed_count = ready
    session.processing_failed_count = failed
    # Photos whose PUT failed stay `uploading` forever, so compare with what the browser says arrived.
    done = session.upload_finished_at is not None and busy == 0 and ready + failed >= session.uploaded_count
    if done:
        session.processing_finished_at = db.scalar(
            select(func.max(Photo.processed_at)).where(
                Photo.upload_session_id == session_id,
                Photo.status.in_((PhotoStatus.ready, PhotoStatus.failed)),
            )
        ) or session.upload_finished_at
    else:
        session.processing_finished_at = None


def to_out(session: UploadSession, studio_name: str | None = None, email: str | None = None):
    from .schemas import UploadSessionOut

    def utc(dt):
        return dt if dt.tzinfo else dt.replace(tzinfo=timezone.utc)

    def seconds(end):
        return max((utc(end) - utc(session.started_at)).total_seconds(), 0.0) if end else None

    return UploadSessionOut.model_validate(session).model_copy(
        update={
            "studio_name": studio_name,
            "photographer_email": email,
            "upload_seconds": seconds(session.upload_finished_at),
            "total_seconds": seconds(session.processing_finished_at),
        }
    )
