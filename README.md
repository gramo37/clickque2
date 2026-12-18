# ClickQue

Guests find their own event photos with a selfie, instead of scrolling a Drive folder of thousands.

```
backend/        FastAPI API + photo-processing Lambda (Python)
frontend/       React app: admin portal, photographer dashboard, guest gallery (/e/:slug)
clickque.app/   Static marketing site with the enquiry form
infra/          AWS CDK: hosting for clickque.app and app.clickque.app, the photo bucket and its processing queue
```

## How it works

1. **Admin** (you) adds a photographer at `/admin` and gets a temporary password to send them. You set each photographer's limits: max buckets, max photos per bucket, guest-link expiry in days, and whether the account is active.
2. **Photographer** signs in, is made to change the temp password, sets their branding (logo, color, contact details), creates a bucket per event and drops in thousands of photos. The browser uploads straight to Cloudflare R2 using presigned URLs, so photos never pass through the API server.
3. **Processing Lambda** picks up each uploaded photo (API confirm -> SQS -> Lambda), makes a 1600px web copy and a 480px thumbnail, and stores a 128-number face embedding for every face it finds.
4. **Guest** opens the link or QR, takes a selfie and gets their photos. The selfie is matched in memory and never stored. Photos load a few at a time in best-match order, so the first ones appear while the rest download. A **Book** button saves a booking request to the photographer's dashboard.
5. **clickque.app** contact form saves enquiries, which you see at `/admin/enquiries`.

## Face matching

Runs on our own server with no external API: OpenCV **YuNet** (face detection, MIT license) and **SFace** (face embeddings, Apache-2.0). Both licenses allow commercial use. InsightFace's pretrained models were avoided because they are licensed for non-commercial research only.

- About 0.1–0.2 s per photo on one CPU core. The Lambda processes up to `photos.processing.maxConcurrency` photos at once (`infra/config.json`).
- Matching compares the selfie with every face in the bucket in memory. That takes a few milliseconds even for 20,000 faces.
- `FACE_MATCH_THRESHOLD` (default `0.40`): raise it if guests see strangers' photos, lower it if they miss photos of themselves. In testing, two photos of the same person scored 0.80, and different people scored 0.13–0.24.
- The engine lives in `backend/app/faces.py`. To swap it, keep `detect_faces()` and `embed_selfie()` returning L2-normalised vectors.

## Run locally

The local API uses the production services (Postgres, the R2 bucket and the SQS + Lambda stack), so set up R2
and deploy the photos stack first (Deploying). Needs Python 3.12+ and Node 20+.

```powershell
# API
cd backend
python -m venv .venv
.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python scripts/download_models.py
cp .env.example .env               # fill in every Required value
python scripts/create_admin.py you@example.com   # once: your admin account (asks for a password)
uvicorn app.main:app --reload --port 8000

# Dashboard + guest pages
cd frontend
cp .env.example .env
npm install
npm run dev                        # http://localhost:5173

# Marketing site
cd clickque.app
python -m http.server 8080         # http://localhost:8080
```

If something isn't set up, the API refuses to start and lists each missing setting with where to get it.
Locally, R2 uses the `R2_*` keys in `.env`, and SQS uses your AWS credentials (an AWS profile or
`AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`) with the `ClickQuePhotosAccess` policy.

Sign in at http://localhost:5173/login with the admin email and password you just created.

## Configuration (backend/.env)

All variables are in `backend/.env.example`.

| Variable | Purpose |
| --- | --- |
| `DATABASE_URL` | Postgres URL (Supabase pooler) |
| `JWT_SECRET` | Long random string. Changing it signs everyone out |
| `FRONTEND_URL` | Base URL for guest links and QR codes, e.g. `https://app.clickque.app` |
| `CORS_ORIGINS` | Frontend and marketing-site origins, comma-separated |
| `R2_ACCOUNT_ID`, `R2_BUCKET` | Cloudflare account id and the R2 photos bucket |
| `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY` | R2 API token with Object Read & Write on that bucket |
| `SQS_QUEUE_URL` | Processing queue (stack output `QueueUrl`) |
| `FACE_MATCH_THRESHOLD` | Optional, see above |

## Deploying

| Address | What | Where |
| --- | --- | --- |
| clickque.app (www redirects) | `clickque.app/` | S3 + CloudFront, stack `ClickQue-Web` (us-east-1) |
| app.clickque.app | `frontend/` | S3 + CloudFront, stack `ClickQue-App` (us-east-1) |
| api.clickque.app | `backend/` | Your own server (Docker), set up by hand |
| Photos | | Private Cloudflare R2 bucket; processing queue + Lambda in stack `ClickQue-Photos` (ap-south-1, Mumbai) |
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
that's its instance role. Anywhere else, use an IAM user with the policy and set `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`.

### 2. API (api.clickque.app)

`backend/.env.production` (gitignored) holds the production settings: the Supabase URL for `clickque2`, a generated
`JWT_SECRET`, the bucket and the queue URL. Copy it to the server as `.env`, then:

```bash
docker build -t clickque-api ./backend
docker run -d --name clickque-api --restart unless-stopped --env-file .env -p 127.0.0.1:8000:8000 clickque-api
docker exec -it clickque-api python scripts/create_admin.py you@example.com   # once, if the database has no admin yet
```

Run `create_admin.py` again with an existing admin's email to set a new password. After the first admin,
add more from the app: Admin > Admins > Add admin (they get a temporary password).

Building on your laptop instead of the server? Match the server's CPU and copy the image over:
`docker build --platform linux/arm64 -t clickque-api ./backend` (Graviton, e.g. t4g; use `linux/amd64` for t3),
then `docker save clickque-api | gzip > clickque-api.tar.gz` and `docker load < clickque-api.tar.gz` on the server.
The image runs as a non-root user and reports health to Docker (`docker ps` shows `healthy`).

Put nginx + certbot in front of port 8000 for `api.clickque.app`, raise nginx's `client_max_body_size` to `15m`
for selfies, then point the Cloudflare `api` record at the new server. The old API stops receiving traffic at that point.
`GET https://api.clickque.app/api/health` returns `{"ok":true}`.

The database connection goes through Supabase's transaction pooler (port 6543), which is why `app/db.py` turns off
prepared statements. The API doesn't create tables: run `backend/Script.sql` on the database first
(`psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/Script.sql`, or paste it into the Supabase SQL editor),
and again before deploying code that adds a table or column. It skips whatever already exists.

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

Backend: rebuild the API image, then replace the `clickque-api` container on the server.
Photo processing (Lambda): `npm run deploy:photos` rebuilds and ships it.

### Photo processing in production (SQS + Lambda)

Browsers upload originals to R2 at `uploads/{bucket}/{photo}_...`. R2 cannot notify SQS, so when the browser
confirms an upload the API sends the photo to the SQS queue `clickque-photo-processing` itself. Every
`photos.processing.sweepMinutes` (10) the same Lambda runs a sweep that queues the last day's uploads whose
confirmation never arrived (tab closed mid-upload), once they are 15 minutes old. The Lambda `clickque-photo-processor` (arm64, `backend/Dockerfile.lambda`) makes the
web copy and thumbnail and indexes faces (`backend/app/processing.py`). A photo that crashes the Lambda three
times lands in `clickque-photo-processing-dlq`. Processing runs at most `photos.processing.maxConcurrency` at once
(`infra/config.json`); keep it under the account's Lambda concurrency limit for ap-south-1.

One-time setup:

1. **Cloudflare R2.** In the Cloudflare dashboard, create the bucket `clickque-photos` (location hint: Asia-Pacific).
   Leave public access off. Under the bucket's Settings > CORS policy, add:
   ```json
   [{ "AllowedOrigins": ["https://app.clickque.app", "http://localhost:5173"],
      "AllowedMethods": ["PUT", "GET", "HEAD"], "AllowedHeaders": ["Content-Type"], "MaxAgeSeconds": 3600 }]
   ```
   Then R2 > Manage API tokens > create a token with **Object Read & Write** on this bucket only. Note its
   access key id and secret, and your account id. Put the account id in `infra/config.json` (`photos.r2.accountId`).
2. Store the Lambda's secrets in SSM (same values as in the server's `.env`):
   ```
   aws ssm put-parameter --region ap-south-1 --name /clickque/database-url --type SecureString --value "<DATABASE_URL>"
   aws ssm put-parameter --region ap-south-1 --name /clickque/r2-access-key-id --type SecureString --value "<R2 access key id>"
   aws ssm put-parameter --region ap-south-1 --name /clickque/r2-secret-access-key --type SecureString --value "<R2 secret>"
   ```
3. `cd infra; npm run deploy:photos`, and note the output `QueueUrl`.
4. In the server's `.env` set `SQS_QUEUE_URL=<QueueUrl>` and the `R2_*` values, and redeploy the API image.
5. Queue photos that never got processed: in the app, Admin > Processing > Queue all photos
   (or `docker exec clickque-api python scripts/enqueue_photos.py`). The Processing page also lists every
   event bucket with photos that are not ready yet.

Logs: CloudWatch log group `/aws/lambda/clickque-photo-processor` (ap-south-1), or
`aws logs tail /aws/lambda/clickque-photo-processor --region ap-south-1 --follow`.

## Not in this MVP yet

- Reel generation (shown as "coming soon" on clickque.app)
- Email to the photographer on new bookings via Resend (marked `TODO` in `backend/app/routers/guest.py`)
- Rate limiting on the public selfie and form endpoints. Add it at the proxy (e.g. Cloudflare) before launch
- HEIC uploads (iPhone originals). Photographers export JPEG today
