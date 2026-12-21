-- Migration: 012_add_caption_staging.sql
-- Date: 2026-12-21
-- Description: Session-scoped staging table for AI-generated captions.
--
--   Mirrors bre_descriptions_staging so the caption generator pipeline follows the
--   exact same generate -> stage -> review -> sync flow as tags and descriptions.
--
--   Staging is FILE-scoped (session_id + file_id): at generation time a file may not
--   belong to any gallery yet, so a gallery-image key would be unusable. On push to
--   production these become FILE-LEVEL caption links (gallery_image_id IS NULL) with
--   provenance 'ai', acting as defaults everywhere the file appears.

BEGIN;

CREATE TABLE IF NOT EXISTS bre_captions_staging (
  id          SERIAL PRIMARY KEY,
  session_id  VARCHAR(128) NOT NULL,
  file_id     VARCHAR(255) NOT NULL,
  caption     TEXT NOT NULL,
  created_at  TIMESTAMP DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_bre_captions_staging_session
  ON bre_captions_staging (session_id, file_id);

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification (run manually after applying):
--
--   SELECT COUNT(*) FROM bre_captions_staging;                       -- expect 0
--   SELECT indexname FROM pg_indexes
--   WHERE tablename = 'bre_captions_staging';
-- ---------------------------------------------------------------------------