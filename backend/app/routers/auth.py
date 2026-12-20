from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from ..db import get_db
from ..deps import get_current_user
from ..models import AccountType, PhotographerProfile, Role, User
from ..plans import limits
from ..ratelimit import RateLimit
from ..schemas import ChangePasswordIn, LoginIn, SignupIn, TokenOut, UserOut
from ..security import create_access_token, hash_password, verify_password

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/login", response_model=TokenOut)
def login(body: LoginIn, db: Session = Depends(get_db)):
    user = db.scalar(select(User).where(func.lower(User.email) == body.email.lower()))
    if user is None or not verify_password(body.password, user.password_hash):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "Email or password is incorrect")
    if not user.is_active:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "This account is disabled. Contact ClickQue.")
    return TokenOut(token=create_access_token(user.id, user.role.value), user=UserOut.model_validate(user))


@router.post("/signup", response_model=TokenOut, status_code=201, dependencies=[Depends(RateLimit(10, 3600))])
def signup(body: SignupIn, db: Session = Depends(get_db)):
    """A photographer creates their own account. It starts on the free trial (plans.py)."""
    if body.website:  # honeypot filled: a bot
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Could not create the account")
    email = body.email.lower()
    taken = HTTPException(status.HTTP_409_CONFLICT, "An account with this email already exists. Sign in instead.")
    if db.scalar(select(User.id).where(func.lower(User.email) == email)):
        raise taken
    user = User(email=email, password_hash=hash_password(body.password), role=Role.photographer, must_change_password=False)
    studio = body.account_type == "studio"
    user.profile = PhotographerProfile(
        account_type=AccountType(body.account_type),
        studio_name=body.studio_name,
        contact_name=None if studio else body.studio_name,
        phone=body.phone or None,
        public_email=email if studio else None,
        plan="free",
        **limits("free"),
    )
    db.add(user)
    try:
        db.commit()
    except IntegrityError:  # the same email, sent twice at once
        db.rollback()
        raise taken
    return TokenOut(token=create_access_token(user.id, user.role.value), user=UserOut.model_validate(user))


@router.get("/me", response_model=UserOut)
def me(user: User = Depends(get_current_user)):
    return user


@router.post("/change-password", response_model=UserOut)
def change_password(body: ChangePasswordIn, user: User = Depends(get_current_user), db: Session = Depends(get_db)):
    if not verify_password(body.current_password, user.password_hash):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Current password is incorrect")
    if body.current_password == body.new_password:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Choose a password different from the current one")
    user.password_hash = hash_password(body.new_password)
    user.must_change_password = False
    db.commit()
    return user
