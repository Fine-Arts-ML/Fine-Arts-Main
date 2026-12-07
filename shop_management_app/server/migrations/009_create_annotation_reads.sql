-- Migration 009: Create annotation read tracking table
-- Date: 2026-12-06
-- Description: Track per-user read state for annotation threads
-- Purpose: Remove "new"/"unread" badges once a user has actually read a thread

CREATE TABLE IF NOT EXISTS bre_annotation_reads (
  annotation_id INTEGER NOT NULL REFERENCES bre_annotations(id) ON DELETE CASCADE,
  user_id INTEGER NOT NULL REFERENCES bre_user_accounts(id) ON DELETE CASCADE,
  last_read_at TIMESTAMP NOT NULL DEFAULT NOW(),
  PRIMARY KEY (annotation_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_annotation_reads_user ON bre_annotation_reads(user_id);

COMMENT ON TABLE bre_annotation_reads IS 'Tracks when each user last read each annotation thread (for unread badges)';
