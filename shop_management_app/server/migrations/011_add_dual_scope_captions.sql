-- Migration: 011_add_dual_scope_captions.sql
-- Date: 2026-12-20
-- Description: Dual-scope caption junction + caption provenance.
--
--   bre_captions            gains `provenance` ('manual' | 'ai') so generated captions
--                           can be distinguished from hand-written ones.
--
--   bre_gallery_image_captions gains a nullable `file_id`, making a caption link
--                           EITHER gallery-image scoped (per-gallery caption choice)
--                           OR file scoped (applies to the file everywhere, including
--                           files that are not in any gallery yet).
--
--   Scope rules:
--     gallery_image_id NOT NULL + file_id set  -> gallery-scoped link (existing rows)
--     gallery_image_id NULL    + file_id set   -> file-level link  (new)
--     both NULL                               -> forbidden (CHECK constraint)
--
--   All changes are additive. Existing rows keep their values and keep working.

BEGIN;

-- ---------------------------------------------------------------------------
-- 1. Provenance on the caption pool
--    Named `provenance` (not `source`): the client-side GalleryImageCaption type
--    already uses `source` for 'shop' | 'gallery', meaning something different.
-- ---------------------------------------------------------------------------
ALTER TABLE bre_captions
  ADD COLUMN IF NOT EXISTS provenance VARCHAR(32) NOT NULL DEFAULT 'manual';

-- Guard against a bad value slipping in from a future code path
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_bre_captions_provenance'
      AND conrelid = 'bre_captions'::regclass
  ) THEN
    ALTER TABLE bre_captions
      ADD CONSTRAINT chk_bre_captions_provenance
      CHECK (provenance IN ('manual', 'ai'));
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_bre_captions_provenance
  ON bre_captions (provenance);

-- ---------------------------------------------------------------------------
-- 2. Add the file-level scope to the junction
--    ON DELETE CASCADE matches the verified behaviour of the existing FKs.
-- ---------------------------------------------------------------------------
ALTER TABLE bre_gallery_image_captions
  ADD COLUMN IF NOT EXISTS file_id BIGINT REFERENCES oc_filecache(fileid) ON DELETE CASCADE;

CREATE INDEX IF NOT EXISTS idx_gic_file
  ON bre_gallery_image_captions (file_id);

-- ---------------------------------------------------------------------------
-- 3. Backfill file_id for existing gallery-scoped rows.
--    Purely additive: lets file-level lookups resolve pre-existing links too.
-- ---------------------------------------------------------------------------
UPDATE bre_gallery_image_captions j
SET file_id = gi.file_id
FROM bre_gallery_images gi
WHERE j.gallery_image_id = gi.id
  AND j.file_id IS NULL;

-- ---------------------------------------------------------------------------
-- 4. Allow file-level rows: gallery_image_id becomes nullable.
--    Existing rows are untouched; only the NOT NULL flag changes.
-- ---------------------------------------------------------------------------
ALTER TABLE bre_gallery_image_captions
  ALTER COLUMN gallery_image_id DROP NOT NULL;

-- ---------------------------------------------------------------------------
-- 5. Invariant: a row must be scoped to something.
-- ---------------------------------------------------------------------------
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'chk_gic_has_scope'
      AND conrelid = 'bre_gallery_image_captions'::regclass
  ) THEN
    ALTER TABLE bre_gallery_image_captions
      ADD CONSTRAINT chk_gic_has_scope
      CHECK (gallery_image_id IS NOT NULL OR file_id IS NOT NULL);
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 6. Uniqueness per scope.
--
--    IMPORTANT: the existing uq_gallery_image_caption is a UNIQUE INDEX over
--    (gallery_image_id, caption_id). Once gallery_image_id is nullable, Postgres
--    treats NULLs as distinct, so file-level rows would escape that index entirely
--    and could be linked to the same file twice. We therefore rebuild it as an
--    explicit partial unique index and add a second partial index for file-level
--    rows.
--
--    Postgres >= 15 defaults to NULLS NOT DISTINCT; we do not rely on that and
--    express the intent explicitly instead.
-- ---------------------------------------------------------------------------
DROP INDEX IF EXISTS uq_gallery_image_caption;

-- Gallery-scoped links: one row per (image, caption)
CREATE UNIQUE INDEX IF NOT EXISTS uq_gic_gallery_caption
  ON bre_gallery_image_captions (gallery_image_id, caption_id)
  WHERE gallery_image_id IS NOT NULL;

-- File-level links: one row per (file, caption)
CREATE UNIQUE INDEX IF NOT EXISTS uq_gic_file_caption
  ON bre_gallery_image_captions (file_id, caption_id)
  WHERE gallery_image_id IS NULL;

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification queries (run manually after applying):
--
--   -- no unscoped rows
--   SELECT COUNT(*) FROM bre_gallery_image_captions
--   WHERE gallery_image_id IS NULL AND file_id IS NULL;                    -- expect 0
--
--   -- no gallery-scoped rows missing a file_id
--   SELECT COUNT(*) FROM bre_gallery_image_captions
--   WHERE gallery_image_id IS NOT NULL AND file_id IS NULL;                 -- expect 0
--
--   -- existing links survived
--   SELECT COUNT(*) FROM bre_gallery_image_captions;                        -- expect 6
--
--   -- provenance defaults applied
--   SELECT provenance, COUNT(*) FROM bre_captions GROUP BY provenance;      -- manual = 6
--
--   -- indexes in place
--   SELECT indexname FROM pg_indexes
--   WHERE tablename = 'bre_gallery_image_captions' ORDER BY indexname;
-- ---------------------------------------------------------------------------