-- Migration: 008_create_companies_and_annotation_scoping
-- Date: 2026-11-30
-- Description: Create company scoping tables and annotate annotation threads per company
-- Purpose: Implement company-separated annotation threads — guests only see threads from their assigned companies

BEGIN;

-- ============================================================
-- 1. Companies Table
-- ============================================================
CREATE TABLE bre_companies (
    id          SERIAL PRIMARY KEY,
    name        VARCHAR(255) NOT NULL,
    domain      VARCHAR(255) UNIQUE,
    email_regex VARCHAR(255),
    is_active   BOOLEAN NOT NULL DEFAULT TRUE,
    created_at  TIMESTAMP NOT NULL DEFAULT NOW(),
    updated_at  TIMESTAMP NOT NULL DEFAULT NOW()
);

COMMENT ON TABLE bre_companies IS 'Organizational entities whose guests interact with galleries';
COMMENT ON COLUMN bre_companies.domain IS 'Primary email domain for auto-assignment matching (e.g., "acme.com")';
COMMENT ON COLUMN bre_companies.email_regex IS 'Fallback regex for email matching';

-- ============================================================
-- 2. User-Companies Association Table (Many-to-Many)
-- ============================================================
CREATE TABLE bre_user_companies (
    user_id     INTEGER NOT NULL REFERENCES bre_user_accounts(id) ON DELETE CASCADE,
    company_id  INTEGER NOT NULL REFERENCES bre_companies(id) ON DELETE CASCADE,
    assigned_by INTEGER NOT NULL REFERENCES bre_user_accounts(id),
    assigned_at TIMESTAMP NOT NULL DEFAULT NOW(),
    PRIMARY KEY (user_id, company_id)
);

COMMENT ON TABLE bre_user_companies IS 'Maps users to one or more companies';
COMMENT ON COLUMN bre_user_companies.assigned_by IS 'User ID who assigned this relationship (usually admin)';

-- ============================================================
-- 3. Add company_id to bre_annotations
-- ============================================================
ALTER TABLE bre_annotations
    ADD COLUMN company_id INTEGER REFERENCES bre_companies(id) ON DELETE SET NULL;

COMMENT ON COLUMN bre_annotations.company_id IS 'Company scope for this annotation thread (NULL = admin/global)';

-- ============================================================
-- 4. Add email column to bre_user_accounts (if not exists)
-- ============================================================
DO $$
BEGIN
    IF NOT EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_name = 'bre_user_accounts' AND column_name = 'email'
    ) THEN
        ALTER TABLE bre_user_accounts ADD COLUMN email VARCHAR(255);
    END IF;
END
$$;

COMMENT ON COLUMN bre_user_accounts.email IS 'Email address synced from Nextcloud oc_accounts';

-- ============================================================
-- 5. Indexes
-- ============================================================
CREATE INDEX idx_annotations_company_id ON bre_annotations(company_id);
CREATE INDEX idx_user_companies_user_id ON bre_user_companies(user_id);
CREATE INDEX idx_user_companies_company_id ON bre_user_companies(company_id);

-- ============================================================
-- 6. Seed default "Unclassified" company for legacy data
-- ============================================================
INSERT INTO bre_companies (id, name, domain, email_regex, is_active, created_at, updated_at)
VALUES (1, 'Unclassified', NULL, NULL, TRUE, NOW(), NOW());

-- Reset sequence if needed
SELECT setval('bre_companies_id_seq', GREATEST((SELECT MAX(id) FROM bre_companies), 1));

-- ============================================================
-- 7. Backfill existing annotations with Unclassified company
-- ============================================================
UPDATE bre_annotations
SET company_id = 1
WHERE company_id IS NULL;

-- ============================================================
-- 8. Add updated_at trigger for bre_companies
-- ============================================================
CREATE TRIGGER update_bre_companies_updated_at
    BEFORE UPDATE ON bre_companies
    FOR EACH ROW
    EXECUTE FUNCTION update_updated_at_column();

COMMIT;
