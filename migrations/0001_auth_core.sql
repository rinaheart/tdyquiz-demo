-- ============================================================================
-- TdyQuiz Phase B.1 / Slice 1A — D1 Authentication Foundation Schema
-- Migration: 0001_auth_core.sql
-- Scope: 4 Core Authentication Tables (system_settings, app_users,
--        user_identities, audit_logs) + Integrity & Append-Only Triggers
-- ============================================================================

PRAGMA foreign_keys = ON;

-- ----------------------------------------------------------------------------
-- Table 0: system_settings
-- Stores global system state markers, specifically the immutable
-- 'owner_bootstrapped' marker for race-free One-Time Owner Bootstrap.
-- ----------------------------------------------------------------------------
CREATE TABLE system_settings (
  key TEXT PRIMARY KEY CHECK (length(trim(key)) > 0),
  value_json TEXT NOT NULL CHECK (json_valid(value_json) = 1),
  updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0)
);

-- ----------------------------------------------------------------------------
-- Table 1: app_users
-- Internal TdyQuiz user profile (UUID primary key decoupled from Firebase UID).
-- ----------------------------------------------------------------------------
CREATE TABLE app_users (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  email TEXT NOT NULL CHECK (length(trim(email)) > 0 AND email = lower(trim(email))),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
  student_code TEXT NULL,
  system_role TEXT NOT NULL DEFAULT 'student' CHECK (system_role IN ('owner', 'teacher', 'student')),
  account_status TEXT NOT NULL DEFAULT 'pending' CHECK (account_status IN ('pending', 'active', 'blocked')),
  min_valid_auth_time INTEGER NULL CHECK (
    min_valid_auth_time IS NULL OR (typeof(min_valid_auth_time) = 'integer' AND min_valid_auth_time > 0)
  ),
  created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
  updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
  last_login_at TEXT NULL,
  CONSTRAINT UQ_app_users_email UNIQUE (email)
);

CREATE INDEX IDX_app_users_role_status ON app_users (system_role, account_status);

-- ----------------------------------------------------------------------------
-- Table 2: user_identities
-- Maps verified external Firebase Authentication UID (sub) to app_users.id.
-- ----------------------------------------------------------------------------
CREATE TABLE user_identities (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  user_id TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'google.com' CHECK (provider = 'google.com'),
  firebase_uid TEXT NOT NULL CHECK (length(trim(firebase_uid)) > 0 AND length(firebase_uid) <= 128),
  provider_email TEXT NOT NULL CHECK (
    length(trim(provider_email)) > 0 AND provider_email = lower(trim(provider_email))
  ),
  email_verified INTEGER NOT NULL CHECK (email_verified = 1),
  linked_at TEXT NOT NULL CHECK (length(trim(linked_at)) > 0),
  CONSTRAINT UQ_user_identities_firebase_uid UNIQUE (firebase_uid),
  CONSTRAINT UQ_user_identities_user_provider UNIQUE (user_id, provider),
  CONSTRAINT FK_user_identities_user FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE CASCADE
);

-- ----------------------------------------------------------------------------
-- Table 19: audit_logs
-- Strictly append-only security and governance audit trail.
-- ----------------------------------------------------------------------------
CREATE TABLE audit_logs (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  actor_user_id TEXT NULL,
  actor_email TEXT NOT NULL CHECK (length(trim(actor_email)) > 0),
  action TEXT NOT NULL CHECK (length(trim(action)) > 0),
  target_type TEXT NOT NULL CHECK (
    target_type IN ('system', 'user', 'allowlist', 'access_request', 'class', 'question')
  ),
  target_id TEXT NOT NULL CHECK (length(trim(target_id)) > 0),
  metadata_json TEXT NULL CHECK (metadata_json IS NULL OR json_valid(metadata_json) = 1),
  created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
  CONSTRAINT FK_audit_logs_actor FOREIGN KEY (actor_user_id) REFERENCES app_users(id) ON DELETE SET NULL
);

CREATE INDEX IDX_audit_logs_created ON audit_logs (created_at DESC);
CREATE INDEX IDX_audit_logs_actor ON audit_logs (actor_user_id, created_at DESC);

-- ----------------------------------------------------------------------------
-- Triggers: One-Time Owner Bootstrap Invariant & Immutability Guards
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_system_settings_owner_bootstrap_guard
BEFORE INSERT ON system_settings
WHEN NEW.key = 'owner_bootstrapped'
BEGIN
  SELECT CASE
    WHEN json_valid(NEW.value_json) != 1
      OR json_extract(NEW.value_json, '$.bootstrapped') != 1
      OR typeof(json_extract(NEW.value_json, '$.bootstrapped_user_id')) != 'text'
      OR length(trim(json_extract(NEW.value_json, '$.bootstrapped_user_id'))) = 0
      OR typeof(json_extract(NEW.value_json, '$.bootstrapped_email')) != 'text'
      OR length(trim(json_extract(NEW.value_json, '$.bootstrapped_email'))) = 0
    THEN RAISE(ABORT, 'BOOTSTRAP_INVARIANT_VIOLATION: invalid owner_bootstrapped marker payload')
    WHEN (
      SELECT COUNT(*)
      FROM app_users
      WHERE id = json_extract(NEW.value_json, '$.bootstrapped_user_id')
        AND email = json_extract(NEW.value_json, '$.bootstrapped_email')
        AND system_role = 'owner'
        AND account_status = 'active'
    ) != 1
    THEN RAISE(ABORT, 'BOOTSTRAP_INVARIANT_VIOLATION: target user is not an active owner')
    WHEN (
      SELECT COUNT(*)
      FROM app_users
      WHERE system_role = 'owner'
    ) != 1
    THEN RAISE(ABORT, 'BOOTSTRAP_INVARIANT_VIOLATION: total owner count must be exactly 1')
  END;
END;

CREATE TRIGGER trg_system_settings_no_delete_bootstrap_marker
BEFORE DELETE ON system_settings
WHEN OLD.key = 'owner_bootstrapped'
BEGIN
  SELECT RAISE(ABORT, 'owner_bootstrapped marker is immutable and cannot be deleted');
END;

CREATE TRIGGER trg_system_settings_no_update_bootstrap_marker
BEFORE UPDATE ON system_settings
WHEN OLD.key = 'owner_bootstrapped' OR NEW.key = 'owner_bootstrapped'
BEGIN
  SELECT RAISE(ABORT, 'owner_bootstrapped marker is immutable and cannot be updated');
END;

-- ----------------------------------------------------------------------------
-- Triggers: Strictly Append-Only Audit Logs Protection
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_audit_logs_no_update
BEFORE UPDATE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit_logs table is strictly append-only and cannot be updated');
END;

CREATE TRIGGER trg_audit_logs_no_delete
BEFORE DELETE ON audit_logs
BEGIN
  SELECT RAISE(ABORT, 'audit_logs table is strictly append-only and cannot be deleted');
END;
