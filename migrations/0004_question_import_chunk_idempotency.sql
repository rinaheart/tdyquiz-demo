-- ============================================================================
-- TdyQuiz Migration 0004: Question Import Chunk Content Hash & Recovery Ledger
-- ============================================================================
-- Forward-only schema extension (Phase C.0.1 — Workstream C):
--   Adds durable per-chunk SHA-256 payload verification, atomic concurrency
--   claim lease, and committed-row tracking so chunk retries deduplicate ONLY
--   identical payloads, reject conflicting payloads with 409 CONFLICT, and
--   recover partial mid-chunk failures without duplicate questions or drifted
--   imported_count totals.
--
-- Migrations 0001_auth_core.sql, 0002_business_schema.sql, and
-- 0003_phase_c0_hardening.sql remain strictly untouched.
-- ============================================================================

CREATE TABLE question_import_job_chunks (
  id TEXT PRIMARY KEY,
  job_id TEXT NOT NULL REFERENCES question_import_jobs(id) ON DELETE CASCADE,
  chunk_index INTEGER NOT NULL CHECK (chunk_index >= 0),
  payload_sha256 TEXT NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('in_progress', 'committed', 'partial', 'failed')),
  claim_token TEXT NULL,
  claim_expires_at TEXT NULL,
  total_rows INTEGER NOT NULL DEFAULT 0 CHECK (total_rows >= 0),
  valid_rows_count INTEGER NOT NULL DEFAULT 0 CHECK (valid_rows_count >= 0),
  imported_count INTEGER NOT NULL DEFAULT 0 CHECK (imported_count >= 0),
  skipped_invalid_count INTEGER NOT NULL DEFAULT 0 CHECK (skipped_invalid_count >= 0),
  committed_row_indices_json TEXT NOT NULL DEFAULT '[]',
  error_message TEXT NULL,
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL,
  UNIQUE (job_id, chunk_index)
);

CREATE INDEX IDX_question_import_job_chunks_job_status
  ON question_import_job_chunks (job_id, status, chunk_index);
