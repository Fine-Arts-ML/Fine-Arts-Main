-- Migration 010: Thread resolution & archive
-- Adds resolution state to annotation threads so conversations can be
-- permanently archived (frozen) once the discussion is concluded.
-- DEFAULT false means all existing threads remain active — no data migration.

ALTER TABLE bre_annotations
  ADD COLUMN IF NOT EXISTS is_resolved boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS resolved_at timestamp,
  ADD COLUMN IF NOT EXISTS resolved_by integer REFERENCES bre_user_accounts(id);

-- Fast filtering: "unresolved threads, newest first" is the primary query pattern
CREATE INDEX IF NOT EXISTS idx_annotations_resolved ON bre_annotations (is_resolved, created_at DESC);