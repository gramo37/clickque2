-- ClickQue database schema (PostgreSQL).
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

CREATE TABLE IF NOT EXISTS users (
    id SERIAL PRIMARY KEY,
    email VARCHAR(255) NOT NULL,
    password_hash VARCHAR(255) NOT NULL,
    role VARCHAR(20) NOT NULL,                       -- admin | photographer
    must_change_password BOOLEAN NOT NULL,
    is_active BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS ix_users_email ON users (email);

CREATE TABLE IF NOT EXISTS photographer_profiles (
    id SERIAL PRIMARY KEY,
    user_id INTEGER NOT NULL UNIQUE REFERENCES users (id) ON DELETE CASCADE,
    studio_name VARCHAR(120) NOT NULL,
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
    link_expiry_days INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS buckets (
    id SERIAL PRIMARY KEY,
    photographer_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    name VARCHAR(160) NOT NULL,
    event_date VARCHAR(20),
    slug VARCHAR(32) NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_buckets_photographer_id ON buckets (photographer_id);
CREATE UNIQUE INDEX IF NOT EXISTS ix_buckets_slug ON buckets (slug);

CREATE TABLE IF NOT EXISTS upload_sessions (
    id SERIAL PRIMARY KEY,
    photographer_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    bucket_id INTEGER REFERENCES buckets (id) ON DELETE SET NULL,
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
CREATE INDEX IF NOT EXISTS ix_upload_sessions_photographer_id ON upload_sessions (photographer_id);
CREATE INDEX IF NOT EXISTS ix_upload_sessions_bucket_id ON upload_sessions (bucket_id);
CREATE INDEX IF NOT EXISTS ix_upload_sessions_started_at ON upload_sessions (started_at);

CREATE TABLE IF NOT EXISTS photos (
    id SERIAL PRIMARY KEY,
    bucket_id INTEGER NOT NULL REFERENCES buckets (id) ON DELETE CASCADE,
    upload_session_id INTEGER REFERENCES upload_sessions (id) ON DELETE SET NULL,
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
CREATE INDEX IF NOT EXISTS ix_photos_bucket_id ON photos (bucket_id);
CREATE INDEX IF NOT EXISTS ix_photos_status ON photos (status);

CREATE TABLE IF NOT EXISTS faces (
    id SERIAL PRIMARY KEY,
    photo_id INTEGER NOT NULL REFERENCES photos (id) ON DELETE CASCADE,
    bucket_id INTEGER NOT NULL REFERENCES buckets (id) ON DELETE CASCADE,
    embedding BYTEA NOT NULL,                        -- float32, L2-normalised
    score FLOAT NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_faces_photo_id ON faces (photo_id);
CREATE INDEX IF NOT EXISTS ix_faces_bucket_id ON faces (bucket_id);

CREATE TABLE IF NOT EXISTS bookings (
    id SERIAL PRIMARY KEY,
    photographer_id INTEGER NOT NULL REFERENCES users (id) ON DELETE CASCADE,
    bucket_id INTEGER REFERENCES buckets (id) ON DELETE SET NULL,
    name VARCHAR(120) NOT NULL,
    email VARCHAR(255),
    phone VARCHAR(40),
    event_type VARCHAR(80),
    event_date VARCHAR(20),
    message TEXT,
    is_contacted BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_bookings_photographer_id ON bookings (photographer_id);
CREATE INDEX IF NOT EXISTS ix_bookings_created_at ON bookings (created_at);

CREATE TABLE IF NOT EXISTS enquiries (
    id SERIAL PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    email VARCHAR(255) NOT NULL,
    phone VARCHAR(40),
    studio VARCHAR(160),
    message TEXT,
    is_handled BOOLEAN NOT NULL,
    created_at TIMESTAMP WITH TIME ZONE NOT NULL
);
CREATE INDEX IF NOT EXISTS ix_enquiries_created_at ON enquiries (created_at);

-- ---------------------------------------------------------------------------
-- Part 2: changes to tables that already exist. Append new changes at the end.
-- ---------------------------------------------------------------------------

-- 2026-12-09: link each photo to the upload session it arrived in
ALTER TABLE photos ADD COLUMN IF NOT EXISTS upload_session_id INTEGER
    REFERENCES upload_sessions (id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS ix_photos_upload_session_id ON photos (upload_session_id);

COMMIT;
