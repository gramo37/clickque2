"""Create an admin account, or set a new password for an existing admin. Asks for the password.

Needs DATABASE_URL (backend/.env). Run once, before the first sign-in:

    python scripts/create_admin.py you@example.com                            # locally
    docker exec -it clickque-api python scripts/create_admin.py you@example.com  # on the server
"""

import argparse
import getpass
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.config import check_env  # noqa: E402

check_env(("database_url",))  # before app.db, which needs DATABASE_URL on import

from sqlalchemy import select  # noqa: E402

from app.db import Base, SessionLocal, engine  # noqa: E402
from app.models import Role, User  # noqa: E402
from app.security import hash_password  # noqa: E402

MIN_LENGTH = 8  # same as changing a password in the app


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("email")
    email = ap.parse_args().email.strip().lower()

    password = getpass.getpass("Password: ")
    if len(password) < MIN_LENGTH:
        sys.exit(f"The password needs at least {MIN_LENGTH} characters.")
    if getpass.getpass("Again: ") != password:
        sys.exit("The passwords don't match.")

    Base.metadata.create_all(engine)  # in case the API hasn't started against this database yet
    with SessionLocal() as db:
        user = db.scalar(select(User).where(User.email == email))
        if user is None:
            db.add(User(email=email, password_hash=hash_password(password), role=Role.admin, must_change_password=False))
            print(f"Created admin {email}.")
        elif user.role == Role.admin:
            user.password_hash = hash_password(password)
            print(f"Set a new password for admin {email}.")
        else:
            sys.exit(f"{email} is a photographer account, not an admin. Nothing changed.")
        db.commit()


if __name__ == "__main__":
    main()
