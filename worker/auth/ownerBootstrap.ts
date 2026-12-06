import { isValidEmail, normalizeEmail } from '../../src/utils/email';
import { apiErrorResponse, ApiHttpError } from '../api/httpError';
import {
  enforceRateLimit,
  resolveClientIpKey,
  type RateLimitBinding,
} from '../api/rateLimit';
import {
  DEFAULT_MAX_JSON_BODY_BYTES,
  readRequestBodyBytesWithLimit,
} from '../api/requestBody';
import {
  extractBearerToken,
  InvalidTokenError,
  normalizeVerifiedIdentity,
  StaleAuthTimeError,
  type NormalizedTokenIdentity,
  type TokenVerifier,
  type VerifiedTokenIdentity,
} from '../authSession';
import type { D1DatabaseLike } from './d1Types';

export type OwnerBootstrapStatus =
  | 'bootstrapped'
  | 'already_bootstrapped'
  | 'email_mismatch'
  | 'account_blocked'
  | 'identity_conflict'
  | 'not_eligible';

export type OwnerBootstrapOutcomeReason =
  | 'bootstrapped'
  | 'not-configured'
  | 'email-mismatch'
  | 'noop-condition-not-met';

export interface OwnerBootstrapResult {
  bootstrapped: boolean;
  reason: OwnerBootstrapOutcomeReason;
  userId: string | null;
  email: string | null;
  auditLogId: string | null;
}

export interface AttemptOwnerBootstrapInput {
  targetUserId: string;
  identity: NormalizedTokenIdentity;
  initialOwnerEmail: string | undefined | null;
  nowIso?: string;
  auditLogId?: string;
}

export interface EnsureOwnerCandidateInput {
  identity: NormalizedTokenIdentity;
  initialOwnerEmail: string | undefined | null;
  displayName?: string;
  nowIso?: string;
  userIdGenerator?: () => string;
  identityIdGenerator?: () => string;
}

export type CandidateResolutionReason =
  | 'ready'
  | 'already_bootstrapped'
  | 'email_mismatch'
  | 'account_blocked'
  | 'identity_conflict'
  | 'not_eligible';

export interface EnsureOwnerCandidateResult {
  eligible: boolean;
  reason: CandidateResolutionReason;
  candidateUserId: string | null;
  createdNewCandidate: boolean;
}

export interface ExecuteOwnerBootstrapInput {
  identity: NormalizedTokenIdentity;
  initialOwnerEmail: string | undefined | null;
  displayName?: string;
  nowIso?: string;
  userIdGenerator?: () => string;
  identityIdGenerator?: () => string;
  auditLogIdGenerator?: () => string;
}

export interface ExecuteOwnerBootstrapResult {
  ok: boolean;
  bootstrapped: boolean;
  status: OwnerBootstrapStatus;
  userId: string | null;
  auditLogId: string | null;
}

export interface OwnerBootstrapRateLimitConfig {
  binding?: RateLimitBinding;
  requireBinding?: boolean;
}

export interface OwnerBootstrapHandlerDependencies {
  tokenVerifier: TokenVerifier;
  db: D1DatabaseLike;
  initialOwnerEmail: string | undefined | null;
  rateLimit?: OwnerBootstrapRateLimitConfig;
  nowIso?: () => string;
  idGenerator?: () => string;
}

export interface OwnerBootstrapResponseBody {
  ok: boolean;
  status: OwnerBootstrapStatus;
}

export class OwnerBootstrapInvariantError extends Error {
  constructor(message = 'Owner bootstrap batch invariant violation') {
    super(message);
    this.name = 'OwnerBootstrapInvariantError';
  }
}

export const STATEMENT_1_CONDITIONAL_UPDATE_OWNER_SQL = `
UPDATE app_users
SET system_role = 'owner',
    account_status = 'active',
    updated_at = ?3
WHERE id = ?1
  AND email = ?2
  AND account_status IN ('pending', 'active')
  AND EXISTS (
    SELECT 1
    FROM user_identities ui
    WHERE ui.user_id = app_users.id
      AND ui.provider = 'google.com'
      AND ui.firebase_uid = ?4
      AND ui.provider_email = ?2
      AND ui.email_verified = 1
  )
  AND NOT EXISTS (
    SELECT 1 FROM app_users WHERE system_role = 'owner'
  )
  AND NOT EXISTS (
    SELECT 1 FROM system_settings WHERE key = 'owner_bootstrapped'
  )
RETURNING id, email, system_role, account_status
`.trim();

export const STATEMENT_2_CONDITIONAL_INSERT_MARKER_SQL = `
INSERT INTO system_settings (key, value_json, updated_at)
SELECT
  'owner_bootstrapped',
  json_object(
    'bootstrapped', json('true'),
    'bootstrapped_user_id', u.id,
    'bootstrapped_email', u.email,
    'bootstrapped_at', ?3
  ),
  ?3
FROM app_users u
WHERE u.id = ?1
  AND u.email = ?2
  AND u.system_role = 'owner'
  AND u.account_status = 'active'
  AND changes() = 1
RETURNING key, value_json, updated_at
`.trim();

export const STATEMENT_3_CONDITIONAL_INSERT_AUDIT_SQL = `
INSERT INTO audit_logs (
  id,
  actor_user_id,
  actor_email,
  action,
  target_type,
  target_id,
  metadata_json,
  created_at
)
SELECT
  ?4,
  u.id,
  u.email,
  'OWNER_BOOTSTRAPPED',
  'system',
  'owner_bootstrapped',
  s.value_json,
  ?3
FROM app_users u
INNER JOIN system_settings s
  ON s.key = 'owner_bootstrapped'
WHERE u.id = ?1
  AND u.email = ?2
  AND u.system_role = 'owner'
  AND u.account_status = 'active'
  AND json_extract(s.value_json, '$.bootstrapped_user_id') = u.id
  AND changes() = 1
RETURNING id, action, created_at
`.trim();

function validateNormalizedInitialOwnerEmail(
  rawInitialOwnerEmail: string | undefined | null,
): string | null {
  if (typeof rawInitialOwnerEmail !== 'string' || rawInitialOwnerEmail.trim().length === 0) {
    return null;
  }
  const normalized = normalizeEmail(rawInitialOwnerEmail);
  if (!isValidEmail(normalized)) {
    throw new OwnerBootstrapInvariantError('Invalid INITIAL_OWNER_EMAIL configuration format');
  }
  return normalized;
}

function enforceCandidateMinValidAuthTime(
  authTime: number,
  minValidAuthTime: unknown,
): void {
  if (minValidAuthTime === null || minValidAuthTime === undefined) {
    return;
  }
  if (
    typeof minValidAuthTime !== 'number' ||
    !Number.isInteger(minValidAuthTime) ||
    minValidAuthTime <= 0
  ) {
    throw new OwnerBootstrapInvariantError(
      'app_users.min_valid_auth_time must be a positive integer or NULL',
    );
  }
  if (authTime < minValidAuthTime) {
    throw new StaleAuthTimeError('Token auth_time predates candidate min_valid_auth_time');
  }
}

async function isSystemAlreadyBootstrapped(db: D1DatabaseLike): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT
         EXISTS (SELECT 1 FROM system_settings WHERE key = 'owner_bootstrapped') AS has_marker,
         EXISTS (SELECT 1 FROM app_users WHERE system_role = 'owner') AS has_owner`,
    )
    .first<{ has_marker: number; has_owner: number }>();

  return Number(row?.has_marker ?? 0) === 1 || Number(row?.has_owner ?? 0) === 1;
}

async function verifyStrictIdentityBinding(
  db: D1DatabaseLike,
  expectedUserId: string,
  expectedFirebaseUid: string,
  expectedEmail: string,
): Promise<boolean> {
  const row = await db
    .prepare(
      `SELECT
         u.id AS user_id,
         u.email AS user_email,
         ui.firebase_uid AS firebase_uid,
         ui.provider AS provider,
         ui.provider_email AS provider_email,
         ui.email_verified AS email_verified
       FROM app_users u
       INNER JOIN user_identities ui
         ON ui.user_id = u.id AND ui.provider = 'google.com'
       WHERE u.id = ?1
       LIMIT 1`,
    )
    .bind(expectedUserId)
    .first<{
      user_id: string;
      user_email: string;
      firebase_uid: string;
      provider: string;
      provider_email: string;
      email_verified: number;
    }>();

  if (!row) {
    return false;
  }

  return (
    row.user_id === expectedUserId &&
    row.user_email === expectedEmail &&
    row.firebase_uid === expectedFirebaseUid &&
    row.provider === 'google.com' &&
    row.provider_email === expectedEmail &&
    (row.email_verified === 1 || (row.email_verified as unknown) === true)
  );
}

/**
 * Ensures a non-privileged candidate row (`system_role = 'student'`, `account_status = 'pending'`)
 * and its verified `user_identities` link exist for a verified token matching `INITIAL_OWNER_EMAIL`
 * prior to running the atomic 3-statement Owner Bootstrap batch.
 *
 * Security invariants (Phase B.1.1):
 * - Never runs in `GET /api/auth/session`; invoked only in the dedicated Owner Bootstrap flow.
 * - Never runs unless `identity.emailVerified === true` and `identity.normalizedEmail === INITIAL_OWNER_EMAIL`.
 * - Rejects with `'identity_conflict'` if `firebaseUid` is already bound to another `app_users` row.
 * - Rejects with `'identity_conflict'` if the `app_users` row for `INITIAL_OWNER_EMAIL` is already bound to a different `firebaseUid`.
 * - Rejects with `'account_blocked'` without linking or unblocking if the target `app_users` row is `'blocked'`.
 * - Rejects with `'already_bootstrapped'` without creating or linking if an Owner or `'owner_bootstrapped'` marker already exists.
 * - Always verifies the persisted `(user_id, firebase_uid, email)` mapping in D1 before returning `eligible: true`.
 */
export async function ensureInitialOwnerCandidate(
  db: D1DatabaseLike,
  input: EnsureOwnerCandidateInput,
): Promise<EnsureOwnerCandidateResult> {
  const configuredOwnerEmail = validateNormalizedInitialOwnerEmail(input.initialOwnerEmail);
  if (!configuredOwnerEmail) {
    return {
      eligible: false,
      reason: 'not_eligible',
      candidateUserId: null,
      createdNewCandidate: false,
    };
  }

  if (
    input.identity.emailVerified !== true ||
    typeof input.identity.firebaseUid !== 'string' ||
    input.identity.firebaseUid.trim().length === 0 ||
    input.identity.firebaseUid.trim().length > 128
  ) {
    return {
      eligible: false,
      reason: 'not_eligible',
      candidateUserId: null,
      createdNewCandidate: false,
    };
  }

  const normalizedIdentityEmail = normalizeEmail(input.identity.normalizedEmail);
  if (!isValidEmail(normalizedIdentityEmail)) {
    return {
      eligible: false,
      reason: 'not_eligible',
      candidateUserId: null,
      createdNewCandidate: false,
    };
  }

  if (normalizedIdentityEmail !== configuredOwnerEmail) {
    return {
      eligible: false,
      reason: 'email_mismatch',
      candidateUserId: null,
      createdNewCandidate: false,
    };
  }

  const firebaseUid = input.identity.firebaseUid.trim();
  const nowIso = input.nowIso ?? new Date().toISOString();
  const generateUserId = input.userIdGenerator ?? (() => crypto.randomUUID());
  const generateIdentityId = input.identityIdGenerator ?? (() => crypto.randomUUID());
  const defaultDisplayName =
    typeof input.displayName === 'string' && input.displayName.trim().length > 0
      ? input.displayName.trim()
      : configuredOwnerEmail.split('@')[0] || 'System Owner';

  // 1. Check if firebaseUid is already bound in user_identities
  const linkedByUid = await db
    .prepare(
      `SELECT
         ui.user_id AS identity_user_id,
         ui.provider_email AS provider_email,
         u.id AS app_user_id,
         u.email AS user_email,
         u.account_status AS account_status,
         u.min_valid_auth_time AS min_valid_auth_time
       FROM user_identities ui
       LEFT JOIN app_users u ON u.id = ui.user_id
       WHERE ui.firebase_uid = ?1
       LIMIT 1`,
    )
    .bind(firebaseUid)
    .first<{
      identity_user_id: string;
      provider_email: string;
      app_user_id: string | null;
      user_email: string | null;
      account_status: string | null;
      min_valid_auth_time: number | null;
    }>();

  if (linkedByUid) {
    if (!linkedByUid.app_user_id) {
      throw new OwnerBootstrapInvariantError(
        'Orphan user_identities row detected during owner bootstrap',
      );
    }

    // Case 1: firebaseUid is already bound to a different user / email
    if (
      linkedByUid.user_email !== configuredOwnerEmail ||
      linkedByUid.provider_email !== configuredOwnerEmail
    ) {
      return {
        eligible: false,
        reason: 'identity_conflict',
        candidateUserId: null,
        createdNewCandidate: false,
      };
    }

    enforceCandidateMinValidAuthTime(
      input.identity.authTime,
      linkedByUid.min_valid_auth_time,
    );

    if (await isSystemAlreadyBootstrapped(db)) {
      return {
        eligible: false,
        reason: 'already_bootstrapped',
        candidateUserId: linkedByUid.app_user_id,
        createdNewCandidate: false,
      };
    }

    if (linkedByUid.account_status === 'blocked') {
      return {
        eligible: false,
        reason: 'account_blocked',
        candidateUserId: linkedByUid.app_user_id,
        createdNewCandidate: false,
      };
    }

    return {
      eligible: true,
      reason: 'ready',
      candidateUserId: linkedByUid.app_user_id,
      createdNewCandidate: false,
    };
  }

  // 2. Check if an app_users row already exists for configuredOwnerEmail
  const existingUserByEmail = await db
    .prepare(
      `SELECT
         u.id AS id,
         u.email AS email,
         u.account_status AS account_status,
         u.min_valid_auth_time AS min_valid_auth_time,
         ui.firebase_uid AS existing_firebase_uid
       FROM app_users u
       LEFT JOIN user_identities ui
         ON ui.user_id = u.id AND ui.provider = 'google.com'
       WHERE u.email = ?1
       LIMIT 1`,
    )
    .bind(configuredOwnerEmail)
    .first<{
      id: string;
      email: string;
      account_status: string;
      min_valid_auth_time: number | null;
      existing_firebase_uid: string | null;
    }>();

  if (existingUserByEmail) {
    // Case 2: Owner email is already bound to a different firebase_uid
    if (
      existingUserByEmail.existing_firebase_uid !== null &&
      existingUserByEmail.existing_firebase_uid !== undefined &&
      existingUserByEmail.existing_firebase_uid !== firebaseUid
    ) {
      return {
        eligible: false,
        reason: 'identity_conflict',
        candidateUserId: null,
        createdNewCandidate: false,
      };
    }

    enforceCandidateMinValidAuthTime(
      input.identity.authTime,
      existingUserByEmail.min_valid_auth_time,
    );

    if (await isSystemAlreadyBootstrapped(db)) {
      return {
        eligible: false,
        reason: 'already_bootstrapped',
        candidateUserId: existingUserByEmail.id,
        createdNewCandidate: false,
      };
    }

    // Case 5: Pre-existing candidate is blocked -> never link identity, never unblock, never promote
    if (existingUserByEmail.account_status === 'blocked') {
      return {
        eligible: false,
        reason: 'account_blocked',
        candidateUserId: existingUserByEmail.id,
        createdNewCandidate: false,
      };
    }

    // Safely link firebase_uid to the pre-existing candidate if not yet linked
    if (!existingUserByEmail.existing_firebase_uid) {
      await db
        .prepare(
          `INSERT INTO user_identities (
             id, user_id, provider, firebase_uid, provider_email, email_verified, linked_at
           )
           SELECT ?1, u.id, 'google.com', ?3, u.email, 1, ?4
           FROM app_users u
           WHERE u.id = ?2
             AND u.email = ?5
             AND u.account_status IN ('pending', 'active')
             AND NOT EXISTS (
               SELECT 1 FROM user_identities ui
               WHERE ui.firebase_uid = ?3
                  OR (ui.user_id = u.id AND ui.provider = 'google.com')
             )
             AND NOT EXISTS (
               SELECT 1 FROM app_users WHERE system_role = 'owner'
             )
             AND NOT EXISTS (
               SELECT 1 FROM system_settings WHERE key = 'owner_bootstrapped'
             )
           RETURNING id`,
        )
        .bind(
          generateIdentityId(),
          existingUserByEmail.id,
          firebaseUid,
          nowIso,
          configuredOwnerEmail,
        )
        .run();
    }

    // Post-link verification: confirm the persisted user_identities row strictly belongs to this (userId, firebaseUid, email)
    const verified = await verifyStrictIdentityBinding(
      db,
      existingUserByEmail.id,
      firebaseUid,
      configuredOwnerEmail,
    );

    if (!verified) {
      if (await isSystemAlreadyBootstrapped(db)) {
        return {
          eligible: false,
          reason: 'already_bootstrapped',
          candidateUserId: existingUserByEmail.id,
          createdNewCandidate: false,
        };
      }
      return {
        eligible: false,
        reason: 'identity_conflict',
        candidateUserId: null,
        createdNewCandidate: false,
      };
    }

    return {
      eligible: true,
      reason: 'ready',
      candidateUserId: existingUserByEmail.id,
      createdNewCandidate: false,
    };
  }

  // 3. No candidate exists yet; check if system is already bootstrapped before inserting
  if (await isSystemAlreadyBootstrapped(db)) {
    return {
      eligible: false,
      reason: 'already_bootstrapped',
      candidateUserId: null,
      createdNewCandidate: false,
    };
  }

  // 4. Atomically insert non-privileged candidate ('student', 'pending') + user_identities link
  const candidateUserId = generateUserId();
  const candidateIdentityId = generateIdentityId();

  const insertUserStmt = db
    .prepare(
      `INSERT INTO app_users (
         id, email, display_name, system_role, account_status, created_at, updated_at
       )
       SELECT ?1, ?2, ?3, 'student', 'pending', ?4, ?4
       WHERE NOT EXISTS (SELECT 1 FROM app_users WHERE email = ?2)
         AND NOT EXISTS (SELECT 1 FROM user_identities WHERE firebase_uid = ?5)
         AND NOT EXISTS (SELECT 1 FROM app_users WHERE system_role = 'owner')
         AND NOT EXISTS (SELECT 1 FROM system_settings WHERE key = 'owner_bootstrapped')
       RETURNING id`,
    )
    .bind(
      candidateUserId,
      configuredOwnerEmail,
      defaultDisplayName,
      nowIso,
      firebaseUid,
    );

  const insertIdentityStmt = db
    .prepare(
      `INSERT INTO user_identities (
         id, user_id, provider, firebase_uid, provider_email, email_verified, linked_at
       )
       SELECT ?1, u.id, 'google.com', ?2, u.email, 1, ?3
       FROM app_users u
       WHERE u.id = ?4
         AND u.email = ?5
         AND NOT EXISTS (SELECT 1 FROM user_identities WHERE firebase_uid = ?2)
         AND NOT EXISTS (
           SELECT 1 FROM user_identities WHERE user_id = u.id AND provider = 'google.com'
         )
         AND changes() = 1
       RETURNING id`,
    )
    .bind(
      candidateIdentityId,
      firebaseUid,
      nowIso,
      candidateUserId,
      configuredOwnerEmail,
    );

  const [userInsertRes, identityInsertRes] = await db.batch([
    insertUserStmt,
    insertIdentityStmt,
  ]);
  const insertedUserCount = userInsertRes?.results?.length ?? 0;
  const insertedIdentityCount = identityInsertRes?.results?.length ?? 0;

  if (insertedUserCount === 1 && insertedIdentityCount === 1) {
    const verified = await verifyStrictIdentityBinding(
      db,
      candidateUserId,
      firebaseUid,
      configuredOwnerEmail,
    );
    if (!verified) {
      throw new OwnerBootstrapInvariantError(
        'Failed to verify newly created owner candidate identity binding',
      );
    }
    return {
      eligible: true,
      reason: 'ready',
      candidateUserId,
      createdNewCandidate: true,
    };
  }

  // If concurrent request created the candidate or completed bootstrap first, inspect current state
  const concurrentRow = await db
    .prepare(
      `SELECT
         u.id AS id,
         u.account_status AS account_status,
         ui.firebase_uid AS firebase_uid
       FROM app_users u
       LEFT JOIN user_identities ui
         ON ui.user_id = u.id AND ui.provider = 'google.com'
       WHERE u.email = ?1
       LIMIT 1`,
    )
    .bind(configuredOwnerEmail)
    .first<{
      id: string;
      account_status: string;
      firebase_uid: string | null;
    }>();

  if (concurrentRow) {
    // Case 4: A concurrent request with a DIFFERENT firebase_uid claimed the email first
    if (concurrentRow.firebase_uid !== firebaseUid) {
      return {
        eligible: false,
        reason: 'identity_conflict',
        candidateUserId: null,
        createdNewCandidate: false,
      };
    }

    if (concurrentRow.account_status === 'blocked') {
      return {
        eligible: false,
        reason: 'account_blocked',
        candidateUserId: concurrentRow.id,
        createdNewCandidate: false,
      };
    }

    if (await isSystemAlreadyBootstrapped(db)) {
      return {
        eligible: false,
        reason: 'already_bootstrapped',
        candidateUserId: concurrentRow.id,
        createdNewCandidate: false,
      };
    }

    return {
      eligible: true,
      reason: 'ready',
      candidateUserId: concurrentRow.id,
      createdNewCandidate: false,
    };
  }

  if (await isSystemAlreadyBootstrapped(db)) {
    return {
      eligible: false,
      reason: 'already_bootstrapped',
      candidateUserId: null,
      createdNewCandidate: false,
    };
  }

  return {
    eligible: false,
    reason: 'identity_conflict',
    candidateUserId: null,
    createdNewCandidate: false,
  };
}

/**
 * Executes the race-free One-Time Owner Bootstrap atomic 3-statement D1 batch:
 *   Statement 1: Conditional UPDATE app_users -> system_role='owner', account_status='active'
 *                (requires verified user_identities link matching caller's firebase_uid & email)
 *   Statement 2: Conditional INSERT system_settings ('owner_bootstrapped') WHERE changes() = 1
 *   Statement 3: Conditional INSERT audit_logs ('OWNER_BOOTSTRAPPED') WHERE changes() = 1
 *
 * All non-qualifying states (marker already exists, another owner exists, target missing,
 * target blocked, unlinked/mismatched identity, or concurrent request lost the race)
 * resolve cleanly as a 0-row no-op.
 */
export async function attemptOwnerBootstrap(
  db: D1DatabaseLike,
  input: AttemptOwnerBootstrapInput,
): Promise<OwnerBootstrapResult> {
  const configuredOwnerEmail = validateNormalizedInitialOwnerEmail(input.initialOwnerEmail);
  if (!configuredOwnerEmail) {
    return {
      bootstrapped: false,
      reason: 'not-configured',
      userId: null,
      email: null,
      auditLogId: null,
    };
  }

  if (
    input.identity.emailVerified !== true ||
    typeof input.targetUserId !== 'string' ||
    input.targetUserId.trim().length === 0 ||
    typeof input.identity.firebaseUid !== 'string' ||
    input.identity.firebaseUid.trim().length === 0
  ) {
    return {
      bootstrapped: false,
      reason: 'email-mismatch',
      userId: null,
      email: null,
      auditLogId: null,
    };
  }

  const normalizedIdentityEmail = normalizeEmail(input.identity.normalizedEmail);
  if (normalizedIdentityEmail !== configuredOwnerEmail) {
    return {
      bootstrapped: false,
      reason: 'email-mismatch',
      userId: null,
      email: null,
      auditLogId: null,
    };
  }

  const targetUserId = input.targetUserId.trim();
  const firebaseUid = input.identity.firebaseUid.trim();
  const nowIso = input.nowIso ?? new Date().toISOString();
  const auditLogId = input.auditLogId ?? crypto.randomUUID();

  const stmt1 = db
    .prepare(STATEMENT_1_CONDITIONAL_UPDATE_OWNER_SQL)
    .bind(targetUserId, configuredOwnerEmail, nowIso, firebaseUid);

  const stmt2 = db
    .prepare(STATEMENT_2_CONDITIONAL_INSERT_MARKER_SQL)
    .bind(targetUserId, configuredOwnerEmail, nowIso);

  const stmt3 = db
    .prepare(STATEMENT_3_CONDITIONAL_INSERT_AUDIT_SQL)
    .bind(targetUserId, configuredOwnerEmail, nowIso, auditLogId);

  const batchResults = await db.batch([stmt1, stmt2, stmt3]);
  if (!Array.isArray(batchResults) || batchResults.length !== 3) {
    throw new OwnerBootstrapInvariantError(
      'Unexpected D1 batch response length during owner bootstrap',
    );
  }

  const [updateRes, markerRes, auditRes] = batchResults;
  const uLen = updateRes?.results?.length ?? 0;
  const mLen = markerRes?.results?.length ?? 0;
  const aLen = auditRes?.results?.length ?? 0;

  if (uLen === 1 && mLen === 1 && aLen === 1) {
    return {
      bootstrapped: true,
      reason: 'bootstrapped',
      userId: targetUserId,
      email: configuredOwnerEmail,
      auditLogId,
    };
  }

  if (uLen === 0 && mLen === 0 && aLen === 0) {
    return {
      bootstrapped: false,
      reason: 'noop-condition-not-met',
      userId: targetUserId,
      email: configuredOwnerEmail,
      auditLogId: null,
    };
  }

  throw new OwnerBootstrapInvariantError(
    `Partial owner bootstrap batch execution detected (update=${uLen}, marker=${mLen}, audit=${aLen})`,
  );
}

/**
 * High-level end-to-end One-Time Owner Bootstrap workflow for `POST /api/auth/bootstrap-owner`:
 *   1. Validates `INITIAL_OWNER_EMAIL` and caller's verified identity.
 *   2. Checks identity mapping integrity (`firebaseUid <-> app_users.id <-> email`).
 *   3. Creates or safely links a non-privileged candidate (`student` / `pending`).
 *   4. Runs the atomic 3-statement Owner Bootstrap batch.
 *   5. Classifies outcome into a canonical `OwnerBootstrapStatus`.
 */
export async function executeOwnerBootstrap(
  db: D1DatabaseLike,
  input: ExecuteOwnerBootstrapInput,
): Promise<ExecuteOwnerBootstrapResult> {
  const nowIso = input.nowIso ?? new Date().toISOString();
  const candidate = await ensureInitialOwnerCandidate(db, {
    identity: input.identity,
    initialOwnerEmail: input.initialOwnerEmail,
    displayName: input.displayName,
    nowIso,
    userIdGenerator: input.userIdGenerator,
    identityIdGenerator: input.identityIdGenerator,
  });

  if (!candidate.eligible || !candidate.candidateUserId) {
    const status: OwnerBootstrapStatus =
      candidate.reason === 'ready' ? 'not_eligible' : candidate.reason;
    return {
      ok: false,
      bootstrapped: false,
      status,
      userId: candidate.candidateUserId,
      auditLogId: null,
    };
  }

  const auditLogId = input.auditLogIdGenerator
    ? input.auditLogIdGenerator()
    : crypto.randomUUID();

  const batchOutcome = await attemptOwnerBootstrap(db, {
    targetUserId: candidate.candidateUserId,
    identity: input.identity,
    initialOwnerEmail: input.initialOwnerEmail,
    nowIso,
    auditLogId,
  });

  if (batchOutcome.bootstrapped) {
    return {
      ok: true,
      bootstrapped: true,
      status: 'bootstrapped',
      userId: batchOutcome.userId,
      auditLogId: batchOutcome.auditLogId,
    };
  }

  // Classify why the atomic 3-statement batch executed as a 0-row no-op
  if (await isSystemAlreadyBootstrapped(db)) {
    return {
      ok: false,
      bootstrapped: false,
      status: 'already_bootstrapped',
      userId: candidate.candidateUserId,
      auditLogId: null,
    };
  }

  const targetRow = await db
    .prepare(
      `SELECT u.account_status AS account_status, ui.firebase_uid AS firebase_uid
       FROM app_users u
       LEFT JOIN user_identities ui
         ON ui.user_id = u.id AND ui.provider = 'google.com'
       WHERE u.id = ?1
       LIMIT 1`,
    )
    .bind(candidate.candidateUserId)
    .first<{ account_status: string; firebase_uid: string | null }>();

  if (targetRow?.account_status === 'blocked') {
    return {
      ok: false,
      bootstrapped: false,
      status: 'account_blocked',
      userId: candidate.candidateUserId,
      auditLogId: null,
    };
  }

  if (
    targetRow &&
    targetRow.firebase_uid !== null &&
    targetRow.firebase_uid !== input.identity.firebaseUid.trim()
  ) {
    return {
      ok: false,
      bootstrapped: false,
      status: 'identity_conflict',
      userId: null,
      auditLogId: null,
    };
  }

  return {
    ok: false,
    bootstrapped: false,
    status: 'not_eligible',
    userId: candidate.candidateUserId,
    auditLogId: null,
  };
}

const BOOTSTRAP_HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
};

function jsonBootstrapResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...BOOTSTRAP_HEADERS,
      ...extraHeaders,
    },
  });
}

/**
 * Standalone POST /api/auth/bootstrap-owner handler.
 *
 * Security invariants:
 * - Strictly supports HTTP POST (returns 405 with `Allow: POST` for all other methods).
 * - Enforces streaming 128 KiB body limit via `readRequestBodyBytesWithLimit` before parsing.
 * - Requires a valid Firebase ID Token (`Authorization: Bearer <token>`).
 * - Enforces two-tier rate limiting on `RL_AUTH`: missing/invalid tokens are charged to
 *   `auth-bootstrap-unauth:<ip>`, while verified tokens are charged to `auth-bootstrap:user:<uid>`.
 * - Requires a valid JSON body containing `{ confirmBootstrap: true }` (returns 400 VALIDATION_ERROR otherwise).
 * - Forwards optional `displayName` from the request body while strictly ignoring any client-supplied
 *   `userId`, `targetUserId`, `email`, or `role`.
 * - Never leaks secrets, SQL errors, stack traces, or whether arbitrary emails exist in the database.
 * - Always sets `Cache-Control: no-store`.
 */
export function createOwnerBootstrapHandler(deps: OwnerBootstrapHandlerDependencies) {
  const nowIso = deps.nowIso ?? (() => new Date().toISOString());
  const generateId = deps.idGenerator ?? (() => crypto.randomUUID());

  const enforceBootstrapRateLimit = async (key: string): Promise<Response | null> => {
    if (!deps.rateLimit?.binding && !deps.rateLimit?.requireBinding) {
      return null;
    }
    try {
      await enforceRateLimit(deps.rateLimit?.binding, key, {
        message: 'Quá nhiều yêu cầu khởi tạo Owner. Vui lòng thử lại sau ít phút.',
        requireBinding: deps.rateLimit?.requireBinding,
        bindingName: 'RL_AUTH',
      });
      return null;
    } catch (err) {
      if (err instanceof ApiHttpError) {
        return apiErrorResponse(err);
      }
      throw err;
    }
  };

  return async function handlePostOwnerBootstrap(request: Request): Promise<Response> {
    if (request.method !== 'POST') {
      return jsonBootstrapResponse({ error: 'Method Not Allowed' }, 405, {
        allow: 'POST',
      });
    }

    const clientIpKey = resolveClientIpKey(request);
    const token = extractBearerToken(request.headers.get('authorization'));
    if (!token) {
      const rateLimitErrorRes = await enforceBootstrapRateLimit(
        `auth-bootstrap-unauth:${clientIpKey}`,
      );
      if (rateLimitErrorRes) {
        return rateLimitErrorRes;
      }
      return jsonBootstrapResponse({ error: 'Unauthorized' }, 401, {
        'www-authenticate': 'Bearer',
      });
    }

    let rawIdentity: VerifiedTokenIdentity;
    try {
      rawIdentity = await deps.tokenVerifier.verifyIdToken(token);
    } catch (error) {
      if (error instanceof InvalidTokenError) {
        const rateLimitErrorRes = await enforceBootstrapRateLimit(
          `auth-bootstrap-unauth:${clientIpKey}`,
        );
        if (rateLimitErrorRes) {
          return rateLimitErrorRes;
        }
        return jsonBootstrapResponse({ error: 'Unauthorized' }, 401, {
          'www-authenticate': 'Bearer',
        });
      }
      return jsonBootstrapResponse({ error: 'Internal Server Error' }, 500);
    }

    const normalizedIdentity = normalizeVerifiedIdentity(rawIdentity);
    if (!normalizedIdentity) {
      const rateLimitErrorRes = await enforceBootstrapRateLimit(
        `auth-bootstrap-unauth:${clientIpKey}`,
      );
      if (rateLimitErrorRes) {
        return rateLimitErrorRes;
      }
      return jsonBootstrapResponse({ error: 'Unauthorized' }, 401, {
        'www-authenticate': 'Bearer',
      });
    }

    const userRateLimitErrorRes = await enforceBootstrapRateLimit(
      `auth-bootstrap:user:${normalizedIdentity.firebaseUid}`,
    );
    if (userRateLimitErrorRes) {
      return userRateLimitErrorRes;
    }

    let rawBodyBytes: Uint8Array;
    try {
      rawBodyBytes = await readRequestBodyBytesWithLimit(
        request,
        DEFAULT_MAX_JSON_BODY_BYTES,
      );
    } catch (err) {
      if (err instanceof ApiHttpError) {
        return apiErrorResponse(err);
      }
      return jsonBootstrapResponse({ error: 'Internal Server Error' }, 500);
    }

    // Parse and validate JSON body: must contain { confirmBootstrap: true }
    let parsedBody: Record<string, unknown> | null = null;
    const rawText = new TextDecoder().decode(rawBodyBytes).trim();
    if (rawText.length > 0) {
      try {
        const candidate = JSON.parse(rawText) as unknown;
        if (
          candidate &&
          typeof candidate === 'object' &&
          !Array.isArray(candidate)
        ) {
          parsedBody = candidate as Record<string, unknown>;
        }
      } catch {
        parsedBody = null;
      }
    }

    if (!parsedBody || parsedBody.confirmBootstrap !== true) {
      return apiErrorResponse(
        new ApiHttpError(
          400,
          'VALIDATION_ERROR',
          'Yêu cầu khởi tạo Owner phải là đối tượng JSON hợp lệ có trường confirmBootstrap: true.',
        ),
      );
    }

    const bodyDisplayName =
      typeof parsedBody.displayName === 'string' &&
      parsedBody.displayName.trim().length > 0
        ? parsedBody.displayName.trim().slice(0, 120)
        : undefined;

    let result: ExecuteOwnerBootstrapResult;
    try {
      result = await executeOwnerBootstrap(deps.db, {
        identity: normalizedIdentity,
        initialOwnerEmail: deps.initialOwnerEmail,
        displayName: bodyDisplayName,
        nowIso: nowIso(),
        userIdGenerator: generateId,
        identityIdGenerator: generateId,
        auditLogIdGenerator: generateId,
      });
    } catch (error) {
      if (error instanceof InvalidTokenError) {
        return jsonBootstrapResponse({ error: 'Unauthorized' }, 401, {
          'www-authenticate': 'Bearer',
        });
      }
      return jsonBootstrapResponse({ error: 'Internal Server Error' }, 500);
    }

    const payload: OwnerBootstrapResponseBody = {
      ok: result.ok,
      status: result.status,
    };

    return jsonBootstrapResponse(payload, result.bootstrapped ? 200 : 409);
  };
}
