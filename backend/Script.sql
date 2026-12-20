-- ClickQue database schema (PostgreSQL).
--
-- The database is shared with Inviteyaar (inviteyaar_*) and chess (chess_*), so every table here
-- starts with clickque_. Never touch the other apps' tables.
--
-- Run it on a new database to create everything, or on an existing one to bring it up to date.
-- Every statement is safe to run again: tables, indexes and columns that already exist are skipped.
--
--   psql "$DATABASE_URL" -v ON_ERROR_STOP=1 -f backend/Script.sql
--
-- (or paste it into the Supabase SQL editor). It runs in one transaction: if anything fails, nothing changes.
-- Run it before deploying code that needs a new table or column.
--
-- Keep it in step with app/models.py:
--   * New table: add a CREATE TABLE IF NOT EXISTS in part 1, after the tables it references.
--   * New column: add it to its CREATE TABLE in part 1 (for new databases) AND add an
--     ALTER TABLE ... ADD COLUMN IF NOT EXISTS at the end of part 2 (for existing ones).
--     A NOT NULL column needs a DEFAULT in the ALTER, or it fails on a table that has rows.
--   * Never edit or reorder statements in part 2 that have already run in production; only append.

BEGIN;

-- ---------------------------------------------------------------------------
-- Part 1: tables, in dependency order
-- ---------------------------------------------------------------------------

CREATE TABLE IF NOT EXISTS clickque_users (
    id SERIAL PRIMARY KEY,
    email VARCHAR(255) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(20) NOT NULL,                       -- admin | photographer
    must_change_password BOOLEAN NOT NULL,
    is_active BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ix_clickque_users_email ON clickque_users (email);

CREATE TABLE IF NOT EXISTS clickque_photographer_profiles (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE REFERENCES clickque_users (id) ON DELETE CASCADE,
    account_type VARCHAR(20) NOT NULL DEFAULT 'studio', -- studio | individual
    studio_name VARCHAR(120) NOT NULL,               -- an individual's own name
    contact_name VARCHAR(120),
    tagline VARCHAR(200),
    phone VARCHAR(40),
    public_email VARCHAR(255),
    website VARCHAR(255),
    instagram VARCHAR(120),
    brand_color VARCHAR(7) NOT NULL,
    logo_key VARCHAR(500),
    max_buckets INTEGER NOT NULL,
    max_photos_per_bucket INTEGER NOT NULL,
    link_expiry_days INTEGER NOT NULL,
    plan VARCHAR(20) NOT NULL DEFAULT 'custom',      -- free | event | solo | studio | custom
    max_storage_gb INTEGER,                          -- NULL: no storage limit
    plan_ends_at TIMESTAMP WITH TIME ZONE,           -- NULL: no end date
    trial_used BOOLEAN NOT NULL DEFAULT FALSE        -- a trial account deleted an event that had photos
);

CREATE TABLE IF NOT EXISTS clickque_buckets (
    id SERIAL PRIMARY KEY,
    photographer_id INTEGER NOT NULL REFERENCES clickque_users (id) ON DELETE CASCADE,
    name VARCHAR(160) NOT NULL,
    event_date VARCHAR(20),
    slug VARCHAR(32) NOT NULL,
    design JSON,                                     -- guest page design; NULL: the Classic template
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_clickque_buckets_photographer_id ON clickque_buckets (photographer_id);
CREATE UNIQUE INDEX IF NOT EXISTS ix_clickque_buckets_slug ON clickque_buckets (slug);

CREATE TABLE IF NOT EXISTS clickque_upload_sessions (
    id SERIAL PRIMARY KEY,
    photographer_id INTEGER NOT NULL REFERENCES clickque_users (id) ON DELETE CASCADE,
    bucket_id INTEGER REFERENCES clickque_buckets (id) ON DELETE SET NULL,
    bucket_name VARCHAR(160) NOT NULL,               -- kept when the bucket is deleted
    files_total INTEGER NOT NULL,                    -- photos the photographer tried to upload
    skipped_count INTEGER NOT NULL,                  -- chosen files that weren't JPG/PNG/WebP
    bytes_total BIGINT NOT NULL,
    uploaded_count INTEGER NOT NULL,                 -- reported by the browser at the end
    upload_failed_count INTEGER NOT NULL,
    cancelled BOOLEAN NOT NULL,
    error TEXT,
    processed_count INTEGER NOT NULL,                -- recounted as the Lambda finishes photos
    processing_failed_count INTEGER NOT NULL,
    started_at TIMESTAMP WITH TIME ZONE NOT NULL,
    upload_finished_at TIMESTAMP WITH TIME ZONE,
    processing_finished_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS ix_clickque_upload_sessions_photographer_id ON clickque_upload_sessions (photographer_id);
CREATE INDEX IF NOT EXISTS ix_clickque_upload_sessions_bucket_id ON clickque_upload_sessions (bucket_id);
CREATE INDEX IF NOT EXISTS ix_clickque_upload_sessions_started_at ON clickque_upload_sessions (started_at);

CREATE TABLE IF NOT EXISTS clickque_photos (
    id SERIAL PRIMARY KEY,
    bucket_id INTEGER NOT NULL REFERENCES clickque_buckets (id) ON DELETE CASCADE,
    upload_session_id INTEGER REFERENCES clickque_upload_sessions (id) ON DELETE SET NULL,
    filename VARCHAR(255) NOT NULL,
    content_type VARCHAR(80) NOT NULL,
    size_bytes INTEGER NOT NULL,
    original_key VARCHAR(500) NOT NULL,
    web_key VARCHAR(500),
    thumb_key VARCHAR(500),
    width INTEGER,
    height INTEGER,
    status VARCHAR(20) NOT NULL,                     -- uploading | pending | processing | ready | failed
    face_count INTEGER NOT NULL,
    error TEXT,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    processed_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS ix_clickque_photos_bucket_id ON clickque_photos (bucket_id);
CREATE INDEX IF NOT EXISTS ix_clickque_photos_status ON clickque_photos (status);

CREATE TABLE IF NOT EXISTS clickque_faces (
    id SERIAL PRIMARY KEY,
    photo_id INTEGER NOT NULL REFERENCES clickque_photos (id) ON DELETE CASCADE,
    bucket_id INTEGER NOT NULL REFERENCES clickque_buckets (id) ON DELETE CASCADE,
    embedding BYTEA NOT NULL,                        -- float32, L2-normalised
    score FLOAT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_clickque_faces_photo_id ON clickque_faces (photo_id);
CREATE INDEX IF NOT EXISTS ix_clickque_faces_bucket_id ON clickque_faces (bucket_id);

CREATE TABLE IF NOT EXISTS clickque_bookings (
    id SERIAL PRIMARY KEY,
    photographer_id INTEGER NOT NULL REFERENCES clickque_users (id) ON DELETE CASCADE,
    bucket_id INTEGER REFERENCES clickque_buckets (id) ON DELETE SET NULL,
    name VARCHAR(120) NOT NULL,
    email VARCHAR(255),
    phone VARCHAR(40),
    event_type VARCHAR(80),
    event_date VARCHAR(20),
    message TEXT,
    is_contacted BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_clickque_bookings_photographer_id ON clickque_bookings (photographer_id);
CREATE INDEX IF NOT EXISTS ix_clickque_bookings_created_at ON clickque_bookings (created_at);

CREATE TABLE IF NOT EXISTS clickque_payments (
    id SERIAL PRIMARY KEY,
    photographer_id INTEGER NOT NULL REFERENCES clickque_users (id) ON DELETE CASCADE,
    plan VARCHAR(20) NOT NULL,
    billing VARCHAR(20) NOT NULL,                    -- once | monthly | yearly
    environment VARCHAR(20) NOT NULL,                -- test_mode | live_mode
    status VARCHAR(20) NOT NULL,                     -- pending | paid | failed | refunded
    checkout_session_id VARCHAR(100) UNIQUE,
    dodo_payment_id VARCHAR(100) UNIQUE,
    amount INTEGER,                                  -- charged, with tax, in paise
    currency VARCHAR(3),
    error TEXT,                                      -- why the last try failed
    created_at TIMESTAMP WITH TIME ZONE NOT NULL,
    paid_at TIMESTAMP WITH TIME ZONE
);
CREATE INDEX IF NOT EXISTS ix_clickque_payments_photographer_id ON clickque_payments (photographer_id);

CREATE TABLE IF NOT EXISTS clickque_webhook_events (
    id SERIAL PRIMARY KEY,
    webhook_id VARCHAR(120) NOT NULL UNIQUE,         -- Dodo's id, the same on every retry
    kind VARCHAR(80) NOT NULL,                       -- e.g. payment.succeeded
    payment_id INTEGER REFERENCES clickque_payments (id) ON DELETE SET NULL,
    status VARCHAR(20) NOT NULL,                     -- processed | ignored | failed | refused
    error TEXT,
    attempts INTEGER NOT NULL,
    received_at TIMESTAMP WITH TIME ZONE NOT NULL,
    last_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_clickque_webhook_events_payment_id ON clickque_webhook_events (payment_id);
CREATE INDEX IF NOT EXISTS ix_clickque_webhook_events_last_at ON clickque_webhook_events (last_at);

CREATE TABLE IF NOT EXISTS clickque_enquiries (
    id SERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    email VARCHAR(255) NOT NULL,
    phone VARCHAR(40),
    studio VARCHAR(160),
    message TEXT,
    is_handled BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_clickque_enquiries_created_at ON clickque_enquiries (created_at);

-- ---------------------------------------------------------------------------
-- Part 2: changes to tables that already exist. Append new changes at the end.
-- ---------------------------------------------------------------------------

-- 2026-12-09: link each photo to the upload session it arrived in
ALTER TABLE clickque_photos ADD COLUMN IF NOT EXISTS upload_session_id INTEGER
    REFERENCES clickque_upload_sessions (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ix_clickque_photos_upload_session_id ON clickque_photos (upload_session_id);

-- 2026-12-18: plans, a storage limit and the free trial
ALTER TABLE clickque_photographer_profiles ADD COLUMN IF NOT EXISTS plan VARCHAR(20) NOT NULL DEFAULT 'custom';
ALTER TABLE clickque_photographer_profiles ADD COLUMN IF NOT EXISTS max_storage_gb INTEGER;
ALTER TABLE clickque_photographer_profiles ADD COLUMN IF NOT EXISTS trial_used BOOLEAN NOT NULL DEFAULT FALSE;

-- 2026-12-19: when a paid plan ends (payments themselves are a new table, in part 1)
ALTER TABLE clickque_photographer_profiles ADD COLUMN IF NOT EXISTS plan_ends_at TIMESTAMP WITH TIME ZONE;

-- 2026-12-19: why a payment failed (webhook calls are a new table, in part 1)
ALTER TABLE clickque_payments ADD COLUMN IF NOT EXISTS error TEXT;

-- 2026-12-19: studio or individual accounts, and a guest page design per event
ALTER TABLE clickque_photographer_profiles ADD COLUMN IF NOT EXISTS account_type VARCHAR(20) NOT NULL DEFAULT 'studio';
ALTER TABLE clickque_buckets ADD COLUMN IF NOT EXISTS design JSON;

-- 2026-12-20: photos are deleted 30 days after the plan ends, with two warnings by email (app/cleanup.py)
ALTER TABLE clickque_buckets ADD COLUMN IF NOT EXISTS deletion_due_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE clickque_buckets ADD COLUMN IF NOT EXISTS deletion_reminded_at TIMESTAMP WITH TIME ZONE;
ALTER TABLE clickque_buckets ADD COLUMN IF NOT EXISTS photos_deleted_at TIMESTAMP WITH TIME ZONE;

-- 2026-12-20: a gallery link's days count from the first upload, not from when the event was created
ALTER TABLE clickque_buckets ADD COLUMN IF NOT EXISTS first_photo_at TIMESTAMP WITH TIME ZONE;
UPDATE clickque_buckets b SET first_photo_at = (SELECT MIN(p.created_at) FROM clickque_photos p WHERE p.bucket_id = b.id)
    WHERE b.first_photo_at IS NULL;

COMMIT;
