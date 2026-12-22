-- Migration: 013_drop_advance_index.sql
-- Date: 2026-12-22
-- Description: Drop bre_advance_index — the stale copy of Nextcloud file metadata.
--
--   bre_advance_index was a denormalised copy of oc_filecache written by the old
--   Python/Streamlit version of this app. By 2026-12-22 nothing in the codebase
--   wrote to it, it had no primary key and no indexes, and its Drizzle definition
--   (src/lib/schema.ts) did not even match the live table:
--
--     live:    name, id, fileid, path, preview_url  — all text, all nullable,
--                                                      no PK, no FK, no triggers
--     drizzle: fileid (integer identity PK), name, preview_url
--
--   Verified against the live database before dropping:
--
--     rows                                        1517 (all distinct fileid)
--     rows with no matching oc_filecache row         0
--     rows outside the admin-configured folders      0
--     configured scope MISSING from the table       85   <- it was hiding files
--     indexes                                         0
--     INSERT/UPDATE/DELETE anywhere in the app        0
--
--   So the table was simultaneously stale, unindexed and slower than the source it
--   copied. oc_filecache (4205 rows, 11 indexes including fs_storage_path_prefix)
--   is now read directly by every file-browser surface.
--
--   Scope comes from App Settings -> Browse via server/utils/indexFolderScope.ts;
--   preview URLs are derived from the file id via server/utils/preview.ts.
--
--   Plan: plans/replace-advance-index-with-oc-filecache.md
--
-- SAFETY: nothing reads this table after the 2026-12-22 endpoint changes. The
-- rename-then-drop approach below keeps the data recoverable for one release cycle
-- instead of destroying it immediately.

BEGIN;

-- Rename rather than drop, so the data survives if anything was missed.
ALTER TABLE IF EXISTS bre_advance_index RENAME TO bre_advance_index_retired_20261222;

COMMIT;

-- ---------------------------------------------------------------------------
-- Verification (run manually after applying):
--
--   -- the table should be gone under its old name
--   SELECT tablename FROM pg_tables WHERE tablename LIKE 'bre_advance_index%';
--   -- expect exactly one row: bre_advance_index_retired_20261222
--
--   -- nothing should still reference it
--   -- (grep the codebase for bre_advance_index — only comments and docs remain)
--
-- To finish the retirement once the app is confirmed working, run:
--
--   DROP TABLE IF EXISTS bre_advance_index_retired_20261222;
-- ---------------------------------------------------------------------------