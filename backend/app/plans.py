"""The plans sold on clickque.app and the limits each one sets.

Prices are also on the website (clickque.app/index.html, #pricing). Change both together.
There is no online payment yet: a photographer asks for a plan, the admin arranges payment and then
picks the plan on the Photographers page, which copies its limits to the account. "custom" has no preset.
"""

from dataclasses import dataclass

GB = 1024**3


@dataclass(frozen=True)
class Plan:
    name: str
    max_buckets: int
    max_photos_per_bucket: int
    max_storage_gb: int
    link_expiry_days: int
    prices: dict[str, str]  # billing period -> price as shown to people


UNLIMITED_BUCKETS = 10_000  # the most the admin form accepts

PLANS = {
    "free": Plan("Free trial", 1, 1_000, 10, 30, {}),
    "event": Plan("Single event", 1, 50_000, 50, 90, {"once": "₹499 per event"}),
    "solo": Plan("Solo", UNLIMITED_BUCKETS, 50_000, 100, 365, {"monthly": "₹599 per month", "yearly": "₹4,999 per year"}),
    "studio": Plan("Studio", UNLIMITED_BUCKETS, 50_000, 300, 365, {"monthly": "₹1,199 per month", "yearly": "₹9,999 per year"}),
}

LIMITS = ("max_buckets", "max_photos_per_bucket", "max_storage_gb", "link_expiry_days")


def limits(plan: str) -> dict[str, int]:
    return {k: getattr(PLANS[plan], k) for k in LIMITS}
