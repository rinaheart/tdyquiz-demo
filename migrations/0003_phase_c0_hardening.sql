-- ============================================================================
-- TdyQuiz Migration 0003: Phase C.0 Final Security & Data-Consistency Hardening
-- ============================================================================
-- Forward-only schema extensions for:
--   1. Attempt finalization lease / lock (Workstream B)
--   2. Access request decision claim nonce for D1 batch concurrency safety (Workstream A)
--   3. Account global vs allowlist block scope differentiation (Workstream C)
--   4. Durable multi-chunk question import tracking table (Workstream I)
--
-- Migrations 0001_auth_core.sql and 0002_business_schema.sql remain untouched.
-- ============================================================================

-- 1. Attempt finalization lease/lock columns & index (Workstream B)
ALTER TABLE attempts ADD COLUMN submission_started_at TEXT NULL;
ALTER TABLE attempts ADD COLUMN submission_lease_token TEXT NULL;
ALTER TABLE attempts ADD COLUMN submission_lease_expires_at TEXT NULL;

CREATE INDEX IDX_attempts_finalization_lease
  ON attempts (status, submission_started_at, submission_lease_expires_at);

-- 2. Access request single-winner claim nonce (Workstream A)
ALTER TABLE access_requests ADD COLUMN decision_nonce TEXT NULL;

-- 3. Global vs allowlist block differentiation (Workstream C)
ALTER TABLE app_users ADD COLUMN block_scope TEXT NULL
  CHECK (block_scope IS NULL OR block_scope IN ('global', 'allowlist'));

-- 4. Multi-chunk question import job progress & idempotency ledger (Workstream I)
CREATE TABLE question_import_jobs (
  id TEXT PRIMARY KEY,
  created_by_user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE RESTRICT,
  format TEXT NOT NULL CHECK (format IN ('csv', 'json')),
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'completed', 'partial', 'failed')),
  total_rows INTEGER NOT NULL CHECK (total_rows >= 0),
  imported_count INTEGER NOT NULL DEFAULT 0 CHECK (imported_count >= 0),
  skipped_invalid_count INTEGER NOT NULL DEFAULT 0 CHECK (skipped_invalid_count >= 0),
  chunks_committed INTEGER NOT NULL DEFAULT 0 CHECK (chunks_committed >= 0),
  total_chunks INTEGER NOT NULL CHECK (total_chunks >= 0),
  last_chunk_index INTEGER NOT NULL DEFAULT -1,
  idempotency_key TEXT NOT NULL,
  committed_chunk_keys_json TEXT NOT NULL DEFAULT '[]',
  errors_json TEXT NOT NULL DEFAULT '[]',
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (created_by_user_id, idempotency_key)
);

CREATE INDEX IDX_question_import_jobs_user_updated
  ON question_import_jobs (created_by_user_id, updated_at DESC);
