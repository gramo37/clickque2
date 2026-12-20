# ClickQue

Guests find their own event photos with a selfie, instead of scrolling a Drive folder of thousands.

```
backend/        FastAPI API + photo-processing Lambda (Python)
frontend/       React app: admin portal, photographer dashboard, guest gallery (/e/:slug)
clickque.app/   Static marketing site with the plans
infra/          AWS CDK: hosting for clickque.app and app.clickque.app, the photo bucket and its processing queue
```

## How it works

1. **Admin** (you) adds a photographer at `/admin` and gets a temporary password to send them. You set each photographer's limits: max buckets, max photos per bucket, guest-link expiry in days, and whether the account is active.
2. **Photographer** signs in, is made to change the temp password, sets their branding (logo, color, contact details), creates a bucket per event and drops in thousands of photos. The browser uploads straight to Cloudflare R2 using presigned URLs, so photos never pass through the API server.
3. **Processing Lambda** picks up each uploaded photo (API confirm -> SQS -> Lambda), makes a 1600px web copy and a 480px thumbnail, and stores a 128-number face embedding for every face it finds.
4. **Guest** opens the link or QR, takes a selfie and gets their photos. The selfie is matched in memory and never stored. Photos load a few at a time in best-match order, so the first ones appear while the rest download. A **Book** button saves a booking request to the photographer's dashboard.
5. **Sign-up and plans**: photographers create an account at `/signup` and start on the free trial. They buy a plan from the plan buttons on clickque.app or the **Plan** page, and it is set up as soon as Dodo Payments confirms the payment (see Payments). While online payment is off, they send a request you see at `/admin/enquiries`; after they pay, pick their plan on the Photographers page. Plan limits and prices are in `backend/app/plans.py`.

## Account types and guest page designs

An account is a **studio** or an **individual**, chosen at signup and changeable under Branding / Profile. Guests of a studio see its brand, contacts and Book buttons. Guests of an individual see none of that, only "Shared by {name}", which can be turned off; the API does not send an individual's contact details and refuses bookings for them.

Each bucket has its own guest page design, edited at `/dashboard/buckets/:id/design`: one of six templates, a cover photo (phones can have their own photo, and have their own crop), text, a color, and extra sections (note, schedule, photos). It is stored as JSON in `clickque_buckets.design` and checked by `Design` in `backend/app/schemas.py`. Cover and section photos are visible to everyone with the link.

To add a template: its key in `Design` (schemas.py) and `frontend/src/lib/design.ts`, its colors and font in `styles/tokens.css` (fonts must be ones devices already have; the app and website download none), its layout in `pages/guest/templates.css`, and its card in `pages/dashboard/design.css`. The editor's preview is the real guest page (`GuestHome.tsx`) in a frame at `/design-preview`.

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
| `DODO_PAYMENTS_ENVIRONMENT`, `DODO_PAYMENTS_API_KEY`, `DODO_PRODUCTS`, `DODO_PAYMENTS_WEBHOOK_KEY` | Optional, see Payments |

## Payments

Plans are paid for through [Dodo Payments](https://dodopayments.com). Each is a one-time payment for one event, one month
or one year, and never renews by itself, as the terms on clickque.app say. The code is `backend/app/billing.py`.
Without `DODO_PAYMENTS_API_KEY`, online payment is off and photographers send a plan request instead.

Try it in test mode (no real money):

1. Run `backend/Script.sql` on the database: it adds `clickque_payments` and the plan end date.
2. In the [Dodo dashboard](https://app.dodopayments.com) switch on **Test Mode** and create an API key (Developer > API Keys).
3. In `backend/.env` set `DODO_PAYMENTS_ENVIRONMENT=test_mode` and `DODO_PAYMENTS_API_KEY=<key>`.
4. From `backend/`:
   ```powershell
   pip install -r requirements.txt
   python scripts/create_dodo_products.py    # creates the 5 plans in Dodo and prints a DODO_PRODUCTS line
   ```
   Put the line it prints in `backend/.env`, then start the API and the app.
5. Sign in as a photographer, open **Plan** and buy one. Billing country India, and one of:

   | Pay with | Result |
   | --- | --- |
   | Card `4576 2389 1277 1450`, expiry `06/32`, CVV `123` | succeeds |
   | Card `4706 1312 1121 2123`, expiry `06/32`, CVV `123` | declined |
   | UPI `success@upi` / `failure@upi` | succeeds / fails |

   The page you return to asks Dodo how the payment went, so this works locally without a webhook.

Webhook: it sets the plan when someone pays and closes the tab. In Dodo, Developer > Webhooks > Add endpoint
`https://api.clickque.app/api/billing/webhook`, with the events `payment.succeeded`, `payment.failed`,
`payment.cancelled` and `refund.succeeded`, and put its signing secret in `DODO_PAYMENTS_WEBHOOK_KEY`. To receive it
locally, use Dodo's CLI (`dodo wh listen`, forwarding to `http://localhost:8000/api/billing/webhook`) or a tunnel.

The admin's **Payments** page lists every attempt to pay and every webhook call with its result. The body of a webhook is
not stored, as it holds billing addresses and card details.

How plans behave: renewing the same plan adds to its end date; changing plan starts today. A single event adds one
event and 50 GB to the account. After a paid period ends no events
or photos can be added, and the photos are deleted 30 days later (next section). A refund made in Dodo is shown on the Plan page but does not end the plan: change it on the
Photographers page.

Going live: repeat steps 2 to 4 with Test Mode off and `live_mode`, in `.env.production`. Never put test keys on the production
server: anyone could get a plan with a test card.

## Deleting photos after a plan ends

The photos and face signatures of an event are deleted 30 days after the plan covering it ends, unless it is renewed
(`backend/app/cleanup.py`, dates in `retention.py`). Solo and Studio end on their end date; the free event and Single event
end with their gallery link, 30 and 60 days after the first upload to the event. Plans you set without an end date never end. Its own Lambda, `clickque-cleanup`, runs it every 6 hours:

1. The plan has ended: email the photographer. The 30 days count from this email.
2. At least 7 days before the date: a second email.
3. On the date: delete the files in R2, the face signatures and the photo rows. The event and its bookings stay.

An email Resend does not accept is tried again on the next run and the deletion waits for it. Resend accepting an email does
not mean it arrived: check the bounces in its dashboard. Renewing cancels the deletion.

It is switched on in `infra/config.json` (`photos.cleanup.enabled`). **Once on, everyone whose plan has already ended gets the first email**. Setting it up from scratch:

1. Run `backend/Script.sql` on the database, then publish the API.
2. In [Resend](https://resend.com), verify the domain clickque.app (DNS records in Cloudflare) and create an API key that can only send.
3. `aws ssm put-parameter --region ap-south-1 --name /clickque/resend-api-key --type SecureString --value "<key>"`
4. In `infra/config.json` set `photos.cleanup.enabled` to `true`, then `npm run deploy:photos`.

Logs: CloudWatch log group `/aws/lambda/clickque-cleanup` (ap-south-1).

## Deploying

| Address | What | Where |
| --- | --- | --- |
| clickque.app (www redirects) | `clickque.app/` | S3 + CloudFront, stack `ClickQue-Web` (us-east-1) |
| app.clickque.app | `frontend/` | S3 + CloudFront, stack `ClickQue-App` (us-east-1) |
| api.clickque.app | `backend/` | Docker on the shared EC2 server behind CloudFront, stack `ClickQue-Backend` (ap-south-1) |
| Photos | | Private Cloudflare R2 bucket; processing queue + Lambda in stack `ClickQue-Photos` (ap-south-1, Mumbai) |
| Database | | Supabase Postgres shared with Inviteyaar and chess. ClickQue's tables start with `clickque_` |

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

### 2. API (api.clickque.app)

The API runs on an EC2 server in Mumbai that belongs to the Inviteyaar project and must exist first.
This project only adds its own image repository, permissions and CloudFront address.

1. Request the certificate, and add the CNAME it prints in Cloudflare (DNS only):
   ```powershell
   aws acm request-certificate --region us-east-1 --validation-method DNS --domain-name api.clickque.app
   aws acm describe-certificate --region us-east-1 --certificate-arn <CertificateArn> --query "Certificate.DomainValidationOptions[].ResourceRecord"
   ```
   Once it is issued, put its ARN in `infra/config.json` (`api.certificateArn`).
2. `cd infra; npm run deploy:api`, then in Cloudflare point the CNAME `api` at the output `ApiCdnDomain`, DNS only (grey cloud).
3. Fill in `backend/.env.production` (gitignored): every Required value in `.env.example`, with the shared
   Supabase URL on port 6543.
4. `npm run publish:api:env` builds the image (Docker must be running), uploads the settings and starts the API.
5. Once, if the database has no admin yet, from `backend/` with `.env` pointing at the same database:
   `python scripts/create_admin.py you@example.com`. Run it again with an existing admin's email to set a new
   password. After the first admin, add more from the app: Admin > Admins > Add admin.

The settings and `backend/docker-compose.yml` are kept in Parameter Store (`/apps/clickque/`), so a replaced
server starts the API by itself. `GET https://api.clickque.app/api/health` returns `{"ok":true}`.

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

The site has no settings: its buttons link to app.clickque.app.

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

Backend: `npm run publish:api` (`publish:api:env` when `backend/.env.production` changed).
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
4. In `backend/.env.production` set `SQS_QUEUE_URL=<QueueUrl>` and the `R2_*` values, then `npm run publish:api:env`.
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
