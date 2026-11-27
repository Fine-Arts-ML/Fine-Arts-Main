-- Migration: 007_create_annotations_tables
-- Date: 2026-10-09
-- Description: Create tables for likes, claims, annotations, and annotation messages
-- Purpose: Implement licensing consideration workflow with annotation chat

BEGIN;

-- 1. Likes Table
CREATE TABLE bre_likes (
    id SERIAL PRIMARY KEY,
    gallery_id INTEGER NOT NULL REFERENCES bre_galleries(id) ON DELETE CASCADE,
    file_id BIGINT NOT NULL REFERENCES oc_filecache(fileid),
    user_id INTEGER NOT NULL REFERENCES bre_user_accounts(id),
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    UNIQUE (gallery_id, file_id, user_id)
);

CREATE INDEX idx_bre_likes_gallery ON bre_likes(gallery_id);
CREATE INDEX idx_bre_likes_file ON bre_likes(file_id);
CREATE INDEX idx_bre_likes_user ON bre_likes(user_id);

-- 2. Claims Table
CREATE TABLE bre_claims (
    id SERIAL PRIMARY KEY,
    gallery_id INTEGER NOT NULL REFERENCES bre_galleries(id) ON DELETE CASCADE,
    file_id BIGINT NOT NULL REFERENCES oc_filecache(fileid),
    user_id INTEGER NOT NULL REFERENCES bre_user_accounts(id),
    status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'claimed', 'declined')),
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW(),
    resolved_by INTEGER REFERENCES bre_user_accounts(id),
    resolved_at TIMESTAMP
);

CREATE INDEX idx_bre_claims_gallery ON bre_claims(gallery_id);
CREATE INDEX idx_bre_claims_file ON bre_claims(file_id);
CREATE INDEX idx_bre_claims_user ON bre_claims(user_id);
CREATE INDEX idx_bre_claims_status ON bre_claims(status);
CREATE INDEX idx_bre_claims_resolved ON bre_claims(resolved_by);

CREATE TRIGGER update_bre_claims_updated_at
    BEFORE UPDATE ON bre_claims
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();

-- 3. Annotations Table
CREATE TABLE bre_annotations (
    id SERIAL PRIMARY KEY,
    gallery_id INTEGER NOT NULL REFERENCES bre_galleries(id) ON DELETE CASCADE,
    file_id BIGINT NOT NULL REFERENCES oc_filecache(fileid),
    user_id INTEGER NOT NULL REFERENCES bre_user_accounts(id),
    is_edited BOOLEAN NOT NULL DEFAULT FALSE,
    edited_at TIMESTAMP,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_bre_annotations_gallery ON bre_annotations(gallery_id);
CREATE INDEX idx_bre_annotations_file ON bre_annotations(file_id);
CREATE INDEX idx_bre_annotations_user ON bre_annotations(user_id);
CREATE INDEX idx_bre_annotations_created ON bre_annotations(created_at);

CREATE TRIGGER update_bre_annotations_updated_at
    BEFORE UPDATE ON bre_annotations
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();

-- 4. Annotation Messages Table
CREATE TABLE bre_annotation_messages (
    id SERIAL PRIMARY KEY,
    annotation_id INTEGER NOT NULL REFERENCES bre_annotations(id) ON DELETE CASCADE,
    user_id INTEGER NOT NULL REFERENCES bre_user_accounts(id),
    message TEXT NOT NULL,
    created_at TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMP NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_bre_annotation_messages_annotation ON bre_annotation_messages(annotation_id);
CREATE INDEX idx_bre_annotation_messages_user ON bre_annotation_messages(user_id);
CREATE INDEX idx_bre_annotation_messages_created ON bre_annotation_messages(created_at);

CREATE TRIGGER update_bre_annotation_messages_updated_at
    BEFORE UPDATE ON bre_annotation_messages
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();

COMMIT;
