"""Settings, read from the environment or backend/.env.

ClickQue runs one way, the production way: Postgres for data, an AWS S3 bucket for photos, and
the SQS + Lambda stack (infra/, stack ClickQue-Photos) for photo processing. Run locally, it uses
the same services. AWS credentials come from boto3's usual chain: the server's IAM role on EC2,
or AWS_ACCESS_KEY_ID / AWS_SECRET_ACCESS_KEY / an AWS profile anywhere else.

check_env() stops the app at startup, with instructions, if anything required is missing.
"""

from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    # Required: check_env() refuses to start while any of these is empty.
    database_url: str = ""
    jwt_secret: str = ""
    admin_email: str = ""
    admin_password: str = ""
    frontend_url: str = ""
    cors_origins: str = ""
    s3_bucket: str = ""
    s3_region: str = ""
    sqs_queue_url: str = ""

    # Optional
    jwt_expire_hours: int = 72
    face_models_dir: str = "./models"
    face_match_threshold: float = 0.40

    # Defaults applied to newly created photographers
    default_max_buckets: int = 5
    default_max_photos_per_bucket: int = 5000
    default_link_expiry_days: int = 30

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]


@lru_cache
def get_settings() -> Settings:
    return Settings()


# What each required variable is, shown when it is missing.
API_ENV = {
    "database_url": "Postgres connection string, e.g. the Supabase pooler URL (postgresql://...)",
    "jwt_secret": "long random string that signs logins: python -c \"import secrets; print(secrets.token_urlsafe(48))\"",
    "admin_email": "email of the first admin account, created on first start",
    "admin_password": "password of the first admin account",
    "frontend_url": "base URL of the app for guest links and QR codes, e.g. https://app.clickque.app",
    "cors_origins": "comma-separated origins allowed to call the API, e.g. https://app.clickque.app,https://clickque.app",
    "s3_bucket": "photos bucket: the BucketName output of `cd infra; npm run deploy:photos`",
    "s3_region": "region of the photos bucket, e.g. ap-south-1",
    "sqs_queue_url": "photos are processed by SQS + Lambda: the QueueUrl output of `cd infra; npm run deploy:photos`",
}

# The photo-processing Lambda only touches the database and the bucket.
LAMBDA_ENV = ("database_url", "s3_bucket", "s3_region")


class MissingEnvError(RuntimeError):
    pass


def check_env(required=tuple(API_ENV)) -> None:
    """Raise MissingEnvError, listing every problem at once, if the environment is not set up."""
    s = get_settings()
    problems = [f"{name.upper()} is not set: {API_ENV[name]}" for name in required if not getattr(s, name).strip()]
    if s.database_url.strip() and not s.database_url.startswith(("postgres://", "postgresql://", "postgresql+psycopg://")):
        problems.append("DATABASE_URL must be a Postgres URL (postgresql://...). Nothing else is supported.")
    if problems:
        raise MissingEnvError(
            "ClickQue is not set up, refusing to start:\n  - "
            + "\n  - ".join(problems)
            + "\nSet these in the environment or in backend/.env (see backend/.env.example)."
        )
