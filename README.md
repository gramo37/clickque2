# ClickQue

Guests find their own event photos with a selfie, instead of scrolling a Drive folder of thousands.

```
backend/        FastAPI API + face worker (Python)
frontend/       React app: admin portal, photographer dashboard, guest gallery (/e/:slug)
clickque.app/   Static marketing site with the enquiry form
infra/          AWS CDK: hosting for clickque.app and app.clickque.app, and the photo bucket
```

## How it works

1. **Admin** (you) adds a photographer at `/admin` and gets a temporary password to send them. You set each photographer's limits: max buckets, max photos per bucket, guest-link expiry in days, and whether the account is active.
2. **Photographer** signs in, is made to change the temp password, sets their branding (logo, color, contact details), creates a bucket per event and drops in thousands of photos. The browser uploads straight to S3/R2 using presigned URLs, so photos never pass through the API server.
3. **Face worker** picks up each uploaded photo, makes a 1600px web copy and a 480px thumbnail, and stores a 128-number face embedding for every face it finds.
4. **Guest** opens the link or QR, takes a selfie and gets their photos. The selfie is matched in memory and never stored. Photos load a few at a time in best-match order, so the first ones appear while the rest download. A **Book** button saves a booking request to the photographer's dashboard.
5. **clickque.app** contact form saves enquiries, which you see at `/admin/enquiries`.

## Face matching

Runs on our own server with no external API: OpenCV **YuNet** (face detection, MIT license) and **SFace** (face embeddings, Apache-2.0). Both licenses allow commercial use. InsightFace's pretrained models were avoided because they are licensed for non-commercial research only.

- About 0.1–0.2 s per photo on one CPU core, so 3,000 photos take about 5–10 minutes with 2 worker threads. Raise `WORKER_THREADS`, or run more `worker.py` processes. On Postgres, several workers can share the queue safely.
- Matching compares the selfie with every face in the bucket in memory. That takes a few milliseconds even for 20,000 faces.
- `FACE_MATCH_THRESHOLD` (default `0.40`): raise it if guests see strangers' photos, lower it if they miss photos of themselves. In testing, two photos of the same person scored 0.80, and different people scored 0.13–0.24.
- The engine lives in `backend/app/faces.py`. To swap it, keep `detect_faces()` and `embed_selfie()` returning L2-normalised vectors.

## Run locally

Needs Python 3.12+, Node 20+, and Docker (for Postgres and MinIO, a local S3).

```bash
# 1. Postgres + MinIO
docker compose up -d postgres minio

# 2. API + face worker
cd backend
python -m venv .venv
.venv/Scripts/activate            # Windows; on macOS/Linux: source .venv/bin/activate
pip install -r requirements.txt
cp .env.example .env              # then edit secrets
python scripts/download_models.py
uvicorn app.main:app --reload --port 8000
python worker.py                  # in a second terminal
#   or set RUN_WORKER_IN_API=true in .env to run both in one process

# 3. Dashboard + guest pages
cd frontend
cp .env.example .env
npm install
npm run dev                       # http://localhost:5173

# 4. Marketing site
cd clickque.app
python -m http.server 8080        # http://localhost:8080
```

Sign in at http://localhost:5173/login with `ADMIN_EMAIL` / `ADMIN_PASSWORD` from `backend/.env`. That admin account is created on first start.

No Docker? Set `DATABASE_URL=sqlite:///./clickque.db` for the database. You still need an S3-compatible store: a free Cloudflare R2 bucket works.

Run the whole backend in Docker: `docker compose --profile full up --build`.

## Configuration (backend/.env)

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres (`postgresql+psycopg://…`) or SQLite |
| `JWT_SECRET` | Long random string. Changing it signs everyone out |
| `ADMIN_EMAIL`, `ADMIN_PASSWORD` | First admin account, created if missing |
| `FRONTEND_URL` | Base URL for guest links and QR codes, e.g. `https://app.clickque.app` |
| `CORS_ORIGINS` | Frontend and marketing-site origins, comma-separated |
| `S3_ENDPOINT` | S3/R2/MinIO endpoint the server uses |
| `S3_PUBLIC_ENDPOINT` | Endpoint used in browser URLs (same as above unless the server reaches storage on a private hostname) |
| `S3_BUCKET`, `S3_ACCESS_KEY`, `S3_SECRET_KEY`, `S3_REGION` | Storage credentials (`S3_REGION=auto` for R2) |
| `FACE_MATCH_THRESHOLD` | See above |
| `RUN_WORKER_IN_API`, `WORKER_THREADS` | Where and how fast faces are indexed |

## Deploying

| Address | What | Where |
| --- | --- | --- |
| clickque.app (www redirects) | `clickque.app/` | S3 + CloudFront, stack `ClickQue-Web` (us-east-1) |
| app.clickque.app | `frontend/` | S3 + CloudFront, stack `ClickQue-App` (us-east-1) |
| api.clickque.app | `backend/` | Your own server (Docker), set up by hand |
| Photos | | Private S3 bucket, stack `ClickQue-Photos` (ap-south-1, Mumbai) |
| Database | | Supabase Postgres, database `clickque2` (the old app keeps `postgres`) |

DNS is at Cloudflare. CDK reuses the account's existing `webcreatr` bootstrap, so no bootstrapping is needed.
Hostnames and CORS origins live in `infra/config.json`.

Every certificate deploy pauses until Cloudflare has the ACM validation CNAME. Print the records to add with:

```powershell
aws acm list-certificates --region us-east-1 --certificate-statuses PENDING_VALIDATION --query "CertificateSummaryList[].CertificateArn" --output text |
  % { aws acm describe-certificate --region us-east-1 --certificate-arn $_ --query "Certificate.DomainValidationOptions[].ResourceRecord" --output table }
```

### 1. Photos bucket

```powershell
cd infra; npm install
npm run deploy:photos
```

Attach the output `ApiPolicyArn` (managed policy `ClickQuePhotosAccess`) to the identity the API server runs as. On EC2,
that's its instance role, and you can leave the S3 keys in `.env` empty. Anywhere else, use an IAM user with the policy and fill in
`S3_ACCESS_KEY` / `S3_SECRET_KEY`.

### 2. API (api.clickque.app)

`backend/.env.production` (gitignored) holds the production settings: the Supabase URL for `clickque2`, a generated
`JWT_SECRET`, the first admin's password, and the bucket. Copy it to the server as `.env`, then:

```bash
docker build -t clickque-api ./backend
docker run -d --name clickque-api --restart unless-stopped --env-file .env -p 127.0.0.1:8000:8000 clickque-api
docker run -d --name clickque-worker --restart unless-stopped --env-file .env clickque-api python worker.py
```

Building on your laptop instead of the server? Match the server's CPU and copy the image over:
`docker build --platform linux/arm64 -t clickque-api ./backend` (Graviton, e.g. t4g; use `linux/amd64` for t3),
then `docker save clickque-api | gzip > clickque-api.tar.gz` and `docker load < clickque-api.tar.gz` on the server.
The image runs as a non-root user and reports health to Docker (`docker ps` shows `healthy`).

Put nginx + certbot in front of port 8000 for `api.clickque.app`, raise nginx's `client_max_body_size` to `15m`
for selfies, then point the Cloudflare `api` record at the new server. The old API stops receiving traffic at that point.
`GET https://api.clickque.app/api/health` returns `{"ok":true}`.

The database connection goes through Supabase's transaction pooler (port 6543), which is why `app/db.py` turns off
prepared statements. Tables are created on startup, and the admin account is created on first start.

### 3. App (app.clickque.app)

```powershell
npm run deploy:app          # add the validation CNAME it waits for
```

In Cloudflare add a CNAME `app` -> the output `DistributionDomainName`. Then build and upload:

```powershell
npm run publish:app         # builds with VITE_API_URL=https://api.clickque.app, uploads, invalidates
```

### 4. Marketing site (clickque.app)

A hostname can be on only one CloudFront distribution, and `clickque.app` + `www` are still on the old project's
`WebsiteCreator-Clickque`. Moving them takes the site offline for about 10–15 minutes:

1. In the old project (`clickque/cdk`), remove the `-Clickque` stack from `bin/app.ts` and run
   `npx cdk destroy WebsiteCreator-Clickque`. Its bucket is retained; empty and delete it in the console afterwards.
2. Here: `npm run deploy:web`. The validation CNAME for clickque.app is usually already in Cloudflare from the
   old certificate, so this rarely waits.
3. In Cloudflare, point `clickque.app` and `www` at the new `DistributionDomainName` (keep their proxy setting as it is today).
4. `npm run publish:web`

`clickque.app/config.js` switches to the production API and app URLs on its own when served from clickque.app.

### 5. Retire the old app

Once the new app is live: destroy `Clickque-Dashboard` (us-east-1) and remove the `dashboard` DNS record, stop
the old "Clickque" t3.micro in us-east-1, and decide about `Clickque-Api` in Mumbai. Its instance is stopped, but the
Elastic IP and disk still cost about $7/month. Termination protection is on, so it has to be switched off before deleting.

### Shipping updates

```powershell
cd infra
npm run publish:app         # frontend
npm run publish:web         # marketing site
```

Backend: rebuild and push the API image, then `docker compose up -d` on the server.
Photo processing (Lambda): `npm run deploy:photos` rebuilds and ships it.

### Photo processing in production (SQS + Lambda)

Browsers upload originals to `uploads/{bucket}/{photo}_...`. Each upload fires an S3 event into the SQS queue
`clickque-photo-processing`, and the Lambda `clickque-photo-processor` (arm64, `backend/Dockerfile.lambda`) makes the
web copy and thumbnail and indexes faces, using the same code as `worker.py`. A photo that crashes the Lambda three
times lands in `clickque-photo-processing-dlq`. Processing runs at most `photos.processing.maxConcurrency` at once
(`infra/config.json`); keep it under the account's Lambda concurrency limit for ap-south-1.

One-time setup:

1. Store the API's database URL for the Lambda (same value as `DATABASE_URL` in the server's `.env`):
   `aws ssm put-parameter --region ap-south-1 --name /clickque/database-url --type SecureString --value "<DATABASE_URL>"`
2. `cd infra; npm run deploy:photos`, and note the output `QueueUrl`.
3. In the server's `.env` set `SQS_QUEUE_URL=<QueueUrl>`, remove the `worker` service from the compose file,
   and redeploy the API image.
4. Queue photos uploaded before the switch: `docker compose exec api python scripts/enqueue_photos.py`.

Logs: CloudWatch log group `/aws/lambda/clickque-photo-processor` (ap-south-1), or
`aws logs tail /aws/lambda/clickque-photo-processor --region ap-south-1 --follow`.

## Not in this MVP yet

- Reel generation (shown as "coming soon" on clickque.app)
- Email to the photographer on new bookings via Resend (marked `TODO` in `backend/app/routers/guest.py`)
- Rate limiting on the public selfie and form endpoints. Add it at the proxy (e.g. Cloudflare) before launch
- Database migrations: tables are created on startup. Add Alembic before the first schema change in production
- HEIC uploads (iPhone originals). Photographers export JPEG today
