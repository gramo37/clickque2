# ClickQue API. The same image runs the face worker: override the command with `python worker.py`.
FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1 \
    PIP_DISABLE_PIP_VERSION_CHECK=1 \
    FACE_MODELS_DIR=/app/models
WORKDIR /app

COPY requirements.txt .
RUN pip install -r requirements.txt

# Face models are baked into the image so containers start without network access to fetch them.
COPY scripts ./scripts
RUN python scripts/download_models.py

COPY app ./app
COPY worker.py .

RUN useradd --system --uid 10001 --no-create-home clickque && chown -R clickque /app
USER clickque

# PORT picks the listening port (default 8000), e.g. to match an existing reverse proxy.
ENV PORT=8000
EXPOSE 8000
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD python -c "import os, urllib.request; urllib.request.urlopen('http://127.0.0.1:' + os.environ['PORT'] + '/api/health', timeout=4)" || exit 1

# Behind a load balancer or reverse proxy, trust its X-Forwarded-* headers.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port \"$PORT\" --proxy-headers --forwarded-allow-ips '*'"]
