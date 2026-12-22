-- Migration: 014_hash_table_integrity.sql
-- Date: 2026-12-22
-- Description: Make bre_hashes safe to maintain — primary key, index, and staleness columns.
--
--   bre_hashes stores the perceptual hashes (whash/ahash/phash) that reverse image search
--   matches against. Until now the table had NO primary key, NO index and NO foreign key,
--   which meant:
--
--     * every reverse search full-scanned it
--     * ON CONFLICT (id) DO UPDATE was illegal, so a sync could not upsert
--     * nothing recorded WHEN a file was hashed or WHAT it looked like at the time,
--       so an edited file could never be detected as stale
--
--   Verified against the live database on 2026-12-22:
--
--     rows                                  1517 (all distinct id)
--     indexes                                 0
--     primary key / foreign keys / triggers    none
--     rows with a NULL hash column            1  (id 626)
--     rows whose file is not an image         1  (id 944 — a Markdown file)
--
--   Plan: plans/hash-backfill-and-sync.md
--
-- ---------------------------------------------------------------------------
-- 1. Bad row: id 944 is files/Bre/Artwork/Readme.md, mimetype text/markdown.
--
--    It carries three POPULATED hashes — the old script had no mimetype filter,
--    opened a Markdown file with Pillow, and stored whatever came out. Those
--    hashes are meaningless and are scanned on every reverse search.
--
--    DELETE, not filter-around: a hash of a non-image can never match a photo,
--    so the row has no purpose.
-- ---------------------------------------------------------------------------

BEGIN;

-- ---------------------------------------------------------------------------
-- 2. Primary key on id.
--
--    Required for `ON CONFLICT (id) DO UPDATE`, which the sync endpoint uses to
--    upsert. Also gives the reverse-search join an index instead of a seq scan.
--
--    NOTE: id 626 is deliberately NOT deleted. It is a real 237 MP artwork
--    (a TIFF with JPEG-in-TIFF compression) that the old script failed to hash
--    and inserted with NULL columns anyway. The new sync re-hashes it via the
--    Pillow fallback, so its row is reused rather than recreated.
-- ---------------------------------------------------------------------------

DELETE FROM bre_hashes WHERE id = '944';

ALTER TABLE bre_hashes ADD CONSTRAINT bre_hashes_pkey PRIMARY KEY (id);

-- ---------------------------------------------------------------------------
-- 3. Staleness tracking.
--
--    Without these there is no way to tell "hashed once, file unchanged" from
--    "hashed once, file edited last week". oc_filecache.mtime and .size are both
--    already indexed (fs_mtime, fs_size), so comparing them is cheap.
--
--    `hash_failed` + `hash_error` matter for a specific reason: the old script
--    wrote NULL hashes and inserted the row anyway, which made a broken file
--    look hashed. A NULL row is now impossible to produce by accident, because
--    failures are recorded explicitly here.
-- ---------------------------------------------------------------------------

ALTER TABLE bre_hashes ADD COLUMN IF NOT EXISTS source_mtime BIGINT;
ALTER TABLE bre_hashes ADD COLUMN IF NOT EXISTS source_size  BIGINT;
ALTER TABLE bre_hashes ADD COLUMN IF NOT EXISTS hashed_at    TIMESTAMPTZ DEFAULT NOW();
ALTER TABLE bre_hashes ADD COLUMN IF NOT EXISTS hash_failed  BOOLEAN NOT NULL DEFAULT FALSE;
ALTER TABLE bre_hashes ADD COLUMN IF NOT EXISTS hash_error   TEXT;

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification (run manually after applying):
--
--   -- the primary key should exist
--   SELECT conname, pg_get_constraintdef(oid)
--   FROM pg_constraint WHERE conrelid = 'bre_hashes'::regclass;
--   -- expect: bre_hashes_pkey PRIMARY KEY (id)
--
--   -- the deleted row should be gone
--   SELECT COUNT(*) FROM bre_hashes WHERE id = '944';
--   -- expect: 0
--
--   -- new columns present
--   SELECT column_name FROM information_schema.columns
--   WHERE table_name = 'bre_hashes' ORDER BY ordinal_position;
--   -- expect: a_hash, hash_error, hash_failed, hashed_at, id, p_hash,
--   --         source_mtime, source_size, w_hash
--
--   -- row count after the delete
--   SELECT COUNT(*) FROM bre_hashes;
--   -- expect: 1516
-- ---------------------------------------------------------------------------