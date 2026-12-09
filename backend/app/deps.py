from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from sqlalchemy.orm import Session

from .db import get_db
from .models import Role, User
from .security import decode_access_token

bearer = HTTPBearer(auto_error=False)


def _current_user(
    creds: HTTPAuthorizationCredentials | None = Depends(bearer),
    db: Session = Depends(get_db),
) -> User:
    if creds is None:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Not signed in")
    try:
        payload = decode_access_token(creds.credentials)
    except Exception:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Session expired, sign in again")
    user = db.get(User, int(payload["sub"]))
    if user is None or not user.is_active:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Account not active")
    return user


def get_current_user(user: User = Depends(_current_user)) -> User:
    """Any signed-in user, including one who still has to change a temp password."""
    return user


def require_admin(user: User = Depends(_current_user)) -> User:
    if user.role != Role.admin:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Admins only")
    return user


def require_photographer(user: User = Depends(_current_user)) -> User:
    if user.role != Role.photographer:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Photographers only")
    if user.must_change_password:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Change your temporary password first")
    return user
