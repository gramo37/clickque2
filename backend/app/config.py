"""Settings, read from the environment or backend/.env.

ClickQue runs one way, the production way: Postgres for data, a Cloudflare R2 bucket for photos, and
the SQS + Lambda stack (infra/, stack ClickQue-Photos) for photo processing. Run locally, it uses
the same services. R2 has its own keys (R2_*). AWS credentials, used only for SQS, come from boto3's
usual chain: the server's IAM role on EC2, or AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / an AWS profile.

check_env() stops the app at startup, with instructions, if anything required is missing.
"""

from functools import lru_cache
from typing import Literal

from pydantic_settings import BaseSettings, SettingsConfigDict

from .plans import PLANS


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Required: check_env() refuses to start while any of these is empty.
    database_url: str = ""
    jwt_secret: str = ""
    frontend_url: str = ""
    cors_origins: str = ""
    r2_account_id: str = ""
    r2_access_key_id: str = ""
    r2_secret_access_key: str = ""
    r2_bucket: str = ""
    sqs_queue_url: str = ""

    # Optional
    jwt_expire_hours: int = 72
    face_models_dir: str = "./models"
    face_match_threshold: float = 0.40

    # Online payment (billing.py). Off while the API key is empty.
    dodo_payments_environment: Literal["test_mode", "live_mode"] = "test_mode"
    dodo_payments_api_key: str = ""
    dodo_payments_webhook_key: str = ""
    dodo_products: str = ""  # "event_once:pdt_...,solo_monthly:pdt_...", printed by scripts/create_dodo_products.py

    # Emails (mailer.py). Only the cleanup Lambda sends any so far: warnings before photos are deleted (cleanup.py).
    resend_api_key: str = ""
    email_from: str = "ClickQue <support@clickque.app>"  # its domain must be verified in Resend
    support_email: str = "support@clickque.app"

    # Defaults applied to newly created photographers
    default_max_buckets: int = 5
    default_max_photos_per_bucket: int = 5000
    default_link_expiry_days: int = 30

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    @property
    def billing_enabled(self) -> bool:
        return bool(self.dodo_payments_api_key.strip())

    @property
    def dodo_product_ids(self) -> dict[str, str]:
        pairs = (p.split(":", 1) for p in self.dodo_products.split(",") if ":" in p)
        return {key.strip(): product_id.strip() for key, product_id in pairs}


@lru_cache
def get_settings() -> Settings:
    return Settings()


# What each required variable is, shown when it is missing.
API_ENV = {
    "database_url": "Postgres connection string, e.g. the Supabase pooler URL (postgresql://...)",
    "jwt_secret": "long random string that signs logins: python -c \"import secrets; print(secrets.token_urlsafe(48))\"",
    "frontend_url": "base URL of the app for guest links and QR codes, e.g. https://app.clickque.app",
    "cors_origins": "comma-separated origins allowed to call the API, e.g. https://app.clickque.app,https://clickque.app",
    "r2_account_id": "Cloudflare account id (Cloudflare dashboard > R2 > Account details)",
    "r2_access_key_id": "access key id of an R2 API token with Object Read & Write on the photos bucket",
    "r2_secret_access_key": "secret access key of that R2 API token",
    "r2_bucket": "name of the R2 photos bucket, e.g. clickque-photos",
    "sqs_queue_url": "photos are processed by SQS + Lambda: the QueueUrl output of `cd infra; npm run deploy:photos`",
}

# The photo-processing Lambda touches the database and the bucket, and its sweep sends to the queue.
LAMBDA_ENV = ("database_url", "r2_account_id", "r2_access_key_id", "r2_secret_access_key", "r2_bucket", "sqs_queue_url")

# The cleanup Lambda. Without RESEND_API_KEY it runs, but warns nobody and so deletes nothing.
CLEANUP_ENV = ("database_url", "frontend_url", "r2_account_id", "r2_access_key_id", "r2_secret_access_key", "r2_bucket")


class MissingEnvError(RuntimeError):
    pass


def _billing_problems(s: Settings) -> list[str]:
    wanted = [f"{key}_{billing}" for key, plan in PLANS.items() for billing in plan.paise]
    missing = [k for k in wanted if not s.dodo_product_ids.get(k)]
    problems = []
    if missing:
        problems.append(
            f"DODO_PRODUCTS has no product for {', '.join(missing)}: run `python scripts/create_dodo_products.py` "
            "and copy the line it prints"
        )
    if s.dodo_payments_environment == "live_mode" and not s.dodo_payments_webhook_key.strip():
        problems.append("DODO_PAYMENTS_WEBHOOK_KEY is not set: the signing secret of the webhook in Dodo (required in live_mode)")
    return problems


def check_env(required=tuple(API_ENV)) -> None:
    """Raise MissingEnvError, listing every problem at once, if the environment is not set up."""
    s = get_settings()
    problems = [f"{name.upper()} is not set: {API_ENV[name]}" for name in required if not getattr(s, name).strip()]
    if s.database_url.strip() and not s.database_url.startswith(("postgres://", "postgresql://", "postgresql+psycopg://")):
        problems.append("DATABASE_URL must be a Postgres URL (postgresql://...). Nothing else is supported.")
    if s.billing_enabled and "jwt_secret" in required:  # the API, not the Lambda
        problems += _billing_problems(s)
    if problems:
        raise MissingEnvError(
            "ClickQue is not set up, refusing to start:\n  - "
            + "\n  - ".join(problems)
            + "\nSet these in the environment or in backend/.env (see backend/.env.example)."
        )
