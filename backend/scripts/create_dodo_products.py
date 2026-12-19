"""Create ClickQue's plans as one-time products in Dodo Payments, and print the DODO_PRODUCTS line for .env.

    python scripts/create_dodo_products.py

Uses DODO_PAYMENTS_API_KEY and DODO_PAYMENTS_ENVIRONMENT from backend/.env. Safe to run again: products that already
exist with today's price are reused. After a price change in app/plans.py it creates a new product and prints its id.
"""

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent))

from app.billing import client  # noqa: E402
from app.config import get_settings  # noqa: E402
from app.plans import PLANS  # noqa: E402

PERIOD = {"once": "", "monthly": ", 1 month", "yearly": ", 1 year"}


def main() -> None:
    s = get_settings()
    if not s.dodo_payments_api_key:
        sys.exit("Set DODO_PAYMENTS_API_KEY in backend/.env first (see backend/.env.example).")
    dodo = client()
    existing = {
        (p.metadata.get("clickque_plan"), p.price, p.currency): p.product_id
        for p in dodo.products.list(page_size=100)
        if p.metadata
    }
    ids = {}
    for plan_key, plan in PLANS.items():
        for billing, paise in plan.paise.items():
            key = f"{plan_key}_{billing}"
            product_id = existing.get((key, paise, "INR"))
            if product_id is None:
                product_id = dodo.products.create(
                    name=f"ClickQue {plan.name}{PERIOD[billing]}",
                    description=f"{plan.max_storage_gb} GB of photo storage. One payment, does not renew by itself.",
                    tax_category="saas",
                    # Tax is inside the price, so people pay exactly what the website says.
                    price={"type": "one_time_price", "currency": "INR", "price": paise, "tax_inclusive": True},
                    metadata={"clickque_plan": key},
                ).product_id
            ids[key] = product_id
    print(f"# {s.dodo_payments_environment}: put this line in .env")
    print("DODO_PRODUCTS=" + ",".join(f"{k}:{v}" for k, v in ids.items()))


if __name__ == "__main__":
    main()
