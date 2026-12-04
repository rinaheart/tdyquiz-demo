import type { AccessStatus } from '../../src/types/domain';
import { isValidEmail, normalizeEmail } from '../../src/utils/email';
import {
  StaleAuthTimeError,
  type AccountStateReader,
  type AccountStateRecord,
  type NormalizedTokenIdentity,
  type SessionSystemRole,
  type SessionUserProfile,
} from '../authSession';
import type { D1DatabaseLike } from './d1Types';

export type AccountStateErrorCode =
  | 'AUTH_DB_ORPHAN_IDENTITY'
  | 'AUTH_DB_INVALID_IDENTITY_ROW'
  | 'AUTH_DB_INVALID_USER_ROW'
  | 'AUTH_DB_INVALID_MIN_VALID_AUTH_TIME'
  | 'AUTH_IDENTITY_EMAIL_CONFLICT'
  | 'AUTH_PREPROVISIONED_USER_ALREADY_LINKED';

export class AccountStateDataIntegrityError extends Error {
  readonly code: AccountStateErrorCode;

  constructor(code: AccountStateErrorCode, message: string) {
    super(message);
    this.name = 'AccountStateDataIntegrityError';
    this.code = code;
  }
}

export interface D1AccountStateReaderOptions {
  logger?: (code: AccountStateErrorCode, details?: Record<string, unknown>) => void;
}

interface JoinedIdentityUserRow {
  identity_id: unknown;
  identity_user_id: unknown;
  identity_provider: unknown;
  identity_firebase_uid: unknown;
  identity_provider_email: unknown;
  identity_email_verified: unknown;
  user_id: unknown;
  user_email: unknown;
  user_display_name: unknown;
  user_student_code: unknown;
  user_system_role: unknown;
  user_account_status: unknown;
  user_min_valid_auth_time: unknown;
}

interface PreProvisionedUserRow {
  user_id: unknown;
  user_email: unknown;
  user_display_name: unknown;
  user_student_code: unknown;
  user_system_role: unknown;
  user_account_status: unknown;
  user_min_valid_auth_time: unknown;
  existing_firebase_uid: unknown;
}

interface ValidatedAppUserRow {
  id: string;
  email: string;
  displayName: string;
  studentCode?: string;
  role: SessionSystemRole;
  accessStatus: AccessStatus;
  minValidAuthTime: number | null;
}

const FIND_BY_FIREBASE_UID_SQL = `
SELECT
  ui.id AS identity_id,
  ui.user_id AS identity_user_id,
  ui.provider AS identity_provider,
  ui.firebase_uid AS identity_firebase_uid,
  ui.provider_email AS identity_provider_email,
  ui.email_verified AS identity_email_verified,
  u.id AS user_id,
  u.email AS user_email,
  u.display_name AS user_display_name,
  u.student_code AS user_student_code,
  u.system_role AS user_system_role,
  u.account_status AS user_account_status,
  u.min_valid_auth_time AS user_min_valid_auth_time
FROM user_identities ui
LEFT JOIN app_users u ON u.id = ui.user_id
WHERE ui.firebase_uid = ?1
LIMIT 1
`.trim();

const CHECK_EMAIL_CONFLICT_SQL = `
SELECT id
FROM app_users
WHERE email = ?1
  AND id != ?2
LIMIT 1
`.trim();

const FIND_PREPROVISIONED_BY_EMAIL_SQL = `
SELECT
  u.id AS user_id,
  u.email AS user_email,
  u.display_name AS user_display_name,
  u.student_code AS user_student_code,
  u.system_role AS user_system_role,
  u.account_status AS user_account_status,
  u.min_valid_auth_time AS user_min_valid_auth_time,
  ui.firebase_uid AS existing_firebase_uid
FROM app_users u
LEFT JOIN user_identities ui
  ON ui.user_id = u.id AND ui.provider = 'google.com'
WHERE u.email = ?1
LIMIT 1
`.trim();

function isValidRole(role: unknown): role is SessionSystemRole {
  return role === 'owner' || role === 'teacher' || role === 'student';
}

function isValidAccessStatus(status: unknown): status is AccessStatus {
  return status === 'active' || status === 'pending' || status === 'blocked';
}

function validateAppUserColumns(
  raw: {
    user_id: unknown;
    user_email: unknown;
    user_display_name: unknown;
    user_student_code: unknown;
    user_system_role: unknown;
    user_account_status: unknown;
    user_min_valid_auth_time: unknown;
  },
  fail: (code: AccountStateErrorCode, message: string) => never,
): ValidatedAppUserRow {
  if (typeof raw.user_id !== 'string' || raw.user_id.trim().length === 0) {
    fail('AUTH_DB_INVALID_USER_ROW', 'app_users.id is missing or invalid');
  }

  if (typeof raw.user_email !== 'string' || raw.user_email.trim().length === 0) {
    fail('AUTH_DB_INVALID_USER_ROW', 'app_users.email is missing or invalid');
  }

  const normalizedDbEmail = normalizeEmail(raw.user_email);
  if (raw.user_email !== normalizedDbEmail || !isValidEmail(normalizedDbEmail)) {
    fail('AUTH_DB_INVALID_USER_ROW', 'app_users.email is not stored in canonical normalized form');
  }

  if (typeof raw.user_display_name !== 'string' || raw.user_display_name.trim().length === 0) {
    fail('AUTH_DB_INVALID_USER_ROW', 'app_users.display_name is missing or empty');
  }

  if (!isValidRole(raw.user_system_role)) {
    fail('AUTH_DB_INVALID_USER_ROW', 'app_users.system_role has an unsupported value');
  }

  if (!isValidAccessStatus(raw.user_account_status)) {
    fail('AUTH_DB_INVALID_USER_ROW', 'app_users.account_status has an unsupported value');
  }

  if (
    raw.user_student_code !== null &&
    raw.user_student_code !== undefined &&
    typeof raw.user_student_code !== 'string'
  ) {
    fail('AUTH_DB_INVALID_USER_ROW', 'app_users.student_code must be string or null');
  }

  let minValidAuthTime: number | null = null;
  if (raw.user_min_valid_auth_time !== null && raw.user_min_valid_auth_time !== undefined) {
    if (
      typeof raw.user_min_valid_auth_time !== 'number' ||
      !Number.isInteger(raw.user_min_valid_auth_time) ||
      raw.user_min_valid_auth_time <= 0
    ) {
      fail(
        'AUTH_DB_INVALID_MIN_VALID_AUTH_TIME',
        'app_users.min_valid_auth_time must be a positive integer or NULL',
      );
    }
    minValidAuthTime = raw.user_min_valid_auth_time;
  }

  const studentCode =
    typeof raw.user_student_code === 'string' && raw.user_student_code.trim().length > 0
      ? raw.user_student_code.trim()
      : undefined;

  return {
    id: raw.user_id,
    email: normalizedDbEmail,
    displayName: raw.user_display_name,
    ...(studentCode ? { studentCode } : {}),
    role: raw.user_system_role,
    accessStatus: raw.user_account_status,
    minValidAuthTime,
  };
}

function enforceMinValidAuthTime(authTime: number, minValidAuthTime: number | null): void {
  if (minValidAuthTime !== null && authTime < minValidAuthTime) {
    throw new StaleAuthTimeError('Token auth_time is older than user min_valid_auth_time');
  }
}

function toAccountStateRecord(user: ValidatedAppUserRow): AccountStateRecord {
  const profile: SessionUserProfile = {
    id: user.id,
    email: user.email,
    displayName: user.displayName,
    ...(user.studentCode ? { studentCode: user.studentCode } : {}),
    role: user.role,
    accessStatus: user.accessStatus,
    // Slice 1A / B.1.1 migrates the 4 auth core tables only; class_memberships belong to Slice 2.
    classIds: [],
  };

  if (user.accessStatus === 'active') {
    return {
      status: 'active',
      user: profile,
    };
  }

  return {
    status: user.accessStatus,
    user: profile,
  };
}

/**
 * Pure read-only D1 AccountStateReader for `GET /api/auth/session`.
 *
 * Security, Purity & Identity Resolution invariants (Phase B.1.1 & B.1.1.1):
 * - Executes SELECT queries only (`db.prepare(...).bind(...).first()`).
 * - Never executes INSERT, UPDATE, DELETE, or `db.batch()`.
 * - Never creates candidate users, links `user_identities`, synchronizes email changes,
 *   promotes Owner, writes `system_settings`, or appends `audit_logs`.
 * - Primary identity key is `user_identities.firebase_uid` (immutable Firebase `sub` claim).
 * - `user_identities.provider_email` records the verified Google email at the time the identity link
 *   was established (or last explicitly synchronized via a write endpoint), whereas
 *   `identity.normalizedEmail` is the current verified email claim inside the live Firebase ID Token.
 * - Because a user's Google Workspace email/alias may change while their `firebase_uid` remains
 *   unchanged, `findByIdentity` does NOT require `ui.provider_email === identity.normalizedEmail`.
 *   Instead:
 *   1. It validates that `ui.provider_email` and `u.email` stored in D1 are both well-formed,
 *      canonical normalized emails.
 *   2. If `identity.normalizedEmail` differs from `u.email`, it executes `CHECK_EMAIL_CONFLICT_SQL`
 *      to ensure no other `app_users` record owns `identity.normalizedEmail` (failing closed with
 *      `AUTH_IDENTITY_EMAIL_CONFLICT` if another account owns that email).
 *   3. It resolves the session to the existing `app_users` record without mutating `u.email` or
 *      `ui.provider_email` during `GET /api/auth/session`.
 */
export function createD1AccountStateReader(
  db: D1DatabaseLike,
  options?: D1AccountStateReaderOptions,
): AccountStateReader {
  const logError =
    options?.logger ??
    ((code: AccountStateErrorCode) => {
      console.error(`[d1AccountStateReader] ${code}`);
    });

  function failClosed(code: AccountStateErrorCode, message: string): never {
    logError(code);
    throw new AccountStateDataIntegrityError(code, message);
  }

  return {
    async findByIdentity(identity: NormalizedTokenIdentity): Promise<AccountStateRecord> {
      const normalizedEmail = normalizeEmail(identity.normalizedEmail);

      // 1. Primary read-only lookup by immutable Firebase UID (`user_identities.firebase_uid -> app_users.id`)
      const byUidRow = await db
        .prepare(FIND_BY_FIREBASE_UID_SQL)
        .bind(identity.firebaseUid)
        .first<JoinedIdentityUserRow>();

      if (byUidRow) {
        if (
          typeof byUidRow.identity_id !== 'string' ||
          byUidRow.identity_id.trim().length === 0 ||
          typeof byUidRow.identity_user_id !== 'string' ||
          byUidRow.identity_user_id.trim().length === 0 ||
          byUidRow.identity_provider !== 'google.com' ||
          byUidRow.identity_firebase_uid !== identity.firebaseUid ||
          typeof byUidRow.identity_provider_email !== 'string' ||
          normalizeEmail(byUidRow.identity_provider_email) !== byUidRow.identity_provider_email ||
          !isValidEmail(byUidRow.identity_provider_email) ||
          (byUidRow.identity_email_verified !== 1 && byUidRow.identity_email_verified !== true)
        ) {
          failClosed(
            'AUTH_DB_INVALID_IDENTITY_ROW',
            'user_identities row failed integrity validation',
          );
        }

        if (byUidRow.user_id === null || byUidRow.user_id === undefined) {
          failClosed(
            'AUTH_DB_ORPHAN_IDENTITY',
            'user_identities row references a non-existent app_users record',
          );
        }

        const validatedUser = validateAppUserColumns(byUidRow, failClosed);

        // Enforce min_valid_auth_time before returning session state
        enforceMinValidAuthTime(identity.authTime, validatedUser.minValidAuthTime);

        // If the verified token email differs from the stored app_users.email,
        // verify that the new email does not collide with another app_users record.
        // Note: GET /api/auth/session is read-only and intentionally does not update
        // app_users.email or user_identities.provider_email.
        if (validatedUser.email !== normalizedEmail) {
          const conflictingUser = await db
            .prepare(CHECK_EMAIL_CONFLICT_SQL)
            .bind(normalizedEmail, validatedUser.id)
            .first<{ id: string }>();

          if (conflictingUser) {
            failClosed(
              'AUTH_IDENTITY_EMAIL_CONFLICT',
              'Verified token email conflicts with a different app_users record',
            );
          }
        }

        return toAccountStateRecord(validatedUser);
      }

      // 2. Read-only fallback lookup for pre-provisioned app_users by verified normalizedEmail
      const preProvisionedRow = await db
        .prepare(FIND_PREPROVISIONED_BY_EMAIL_SQL)
        .bind(normalizedEmail)
        .first<PreProvisionedUserRow>();

      if (!preProvisionedRow) {
        return {
          status: 'unregistered',
          user: null,
        };
      }

      const validatedUser = validateAppUserColumns(preProvisionedRow, failClosed);
      if (validatedUser.email !== normalizedEmail) {
        failClosed(
          'AUTH_DB_INVALID_USER_ROW',
          'Pre-provisioned app_users email does not match normalized lookup email',
        );
      }

      // If already linked to a different firebase_uid, fail closed!
      if (
        preProvisionedRow.existing_firebase_uid !== null &&
        preProvisionedRow.existing_firebase_uid !== undefined
      ) {
        if (
          typeof preProvisionedRow.existing_firebase_uid !== 'string' ||
          preProvisionedRow.existing_firebase_uid !== identity.firebaseUid
        ) {
          failClosed(
            'AUTH_PREPROVISIONED_USER_ALREADY_LINKED',
            'Pre-provisioned app_users record is already linked to a different firebase_uid',
          );
        }
      }

      // Enforce min_valid_auth_time before returning session state
      enforceMinValidAuthTime(identity.authTime, validatedUser.minValidAuthTime);

      return toAccountStateRecord(validatedUser);
    },
  };
}
