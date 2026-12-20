"""Secrets for the Lambdas. Call load() before anything reads the settings."""

import os


def load() -> None:
    """Read secrets from SSM Parameter Store once per container, before the app reads settings.

    SECRET_PARAMS maps variables to parameter names: "DATABASE_URL=/clickque/database-url,R2_SECRET_ACCESS_KEY=..."
    """
    pairs = [p.split("=", 1) for p in os.environ.get("SECRET_PARAMS", "").split(",") if "=" in p]
    wanted = {name.strip(): var.strip() for var, name in pairs if not os.environ.get(var.strip())}
    if not wanted:
        return
    import boto3

    res = boto3.client("ssm").get_parameters(Names=list(wanted), WithDecryption=True)
    if res.get("InvalidParameters"):
        raise RuntimeError(f"SSM parameters not found: {', '.join(res['InvalidParameters'])}")
    for param in res["Parameters"]:
        os.environ[wanted[param["Name"]]] = param["Value"]
