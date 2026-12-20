"""The plans sold on clickque.app and the limits each one sets.

Prices are also on the website (clickque.app/index.html, #pricing). Change both together.
They are also products in Dodo Payments: run scripts/create_dodo_products.py after changing one.
A payment sets the plan by itself (billing.py). The admin can also pick a plan on the Photographers page, which
copies its limits to the account. "custom" has no preset.
"""

from dataclasses import dataclass

GB = 1024**3


@dataclass(frozen=True)
class Plan:
    name: str
    max_buckets: int
    max_photos_per_bucket: int
    max_storage_gb: int
    link_expiry_days: int  # counted from the first upload to each event (retention.py)
    prices: dict[str, str]  # billing period -> price as shown to people
    paise: dict[str, int]  # billing period -> the same price, as charged


UNLIMITED_BUCKETS = 10_000  # the most the admin form accepts

PLANS = {
    "free": Plan("Free trial", 1, 1_000, 10, 30, {}, {}),
    "event": Plan("Single event", 1, 50_000, 50, 60, {"once": "₹499 per event"}, {"once": 499_00}),
    "solo": Plan(
        "Solo", UNLIMITED_BUCKETS, 50_000, 100, 365,
        {"monthly": "₹599 per month", "yearly": "₹4,999 per year"}, {"monthly": 599_00, "yearly": 4_999_00},
    ),
    "studio": Plan(
        "Studio", UNLIMITED_BUCKETS, 50_000, 300, 365,
        {"monthly": "₹1,199 per month", "yearly": "₹9,999 per year"}, {"monthly": 1_199_00, "yearly": 9_999_00},
    ),
}

PERIOD_MONTHS = {"monthly": 1, "yearly": 12}

LIMITS = ("max_buckets", "max_photos_per_bucket", "max_storage_gb", "link_expiry_days")


def limits(plan: str) -> dict[str, int]:
    return {k: getattr(PLANS[plan], k) for k in LIMITS}
