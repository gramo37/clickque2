from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session

from ..db import get_db
from ..models import Enquiry
from ..schemas import EnquiryIn

router = APIRouter(prefix="/api/public", tags=["public"])


@router.post("/enquiries", status_code=201)
def create_enquiry(body: EnquiryIn, db: Session = Depends(get_db)):
    if body.website:  # honeypot filled: a bot. Pretend it worked.
        return {"ok": True}
    db.add(Enquiry(**body.model_dump(exclude={"website"})))
    db.commit()
    return {"ok": True}
