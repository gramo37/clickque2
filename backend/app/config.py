from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    model_config = SettingsConfigDict(env_file=".env", extra="ignore")

    database_url: str = "sqlite:///./clickque.db"
    jwt_secret: str = "dev-secret-change-me"
    jwt_expire_hours: int = 72

    admin_email: str = "admin@clickque.app"
    admin_password: str = "change-me"

    frontend_url: str = "http://localhost:5173"
    cors_origins: str = "http://localhost:5173,http://localhost:8080"

    s3_endpoint: str | None = None
    s3_public_endpoint: str | None = None
    s3_region: str = "us-east-1"
    s3_bucket: str = "clickque"
    s3_access_key: str = ""
    s3_secret_key: str = ""

    face_models_dir: str = "./models"
    face_match_threshold: float = 0.40

    # Face worker: run inside the API process (simple single-server deploys)
    # or as its own process with `python worker.py`.
    run_worker_in_api: bool = False
    worker_threads: int = 2
    # Set in production: photos are processed by the Lambda behind this SQS queue instead of the worker.
    # New uploads reach the queue through S3 events; the API only sends retries and re-processing here.
    sqs_queue_url: str = ""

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
