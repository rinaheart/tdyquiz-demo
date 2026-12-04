import { isValidEmail, normalizeEmail } from '../../src/utils/email';
import type { NormalizedTokenIdentity } from '../authSession';
import type { D1DatabaseLike } from './d1Types';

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

export interface EnsureOwnerCandidateResult {
  eligible: boolean;
  candidateUserId: string | null;
  createdNewCandidate: boolean;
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

/**
 * Ensures a non-privileged candidate row (`system_role = 'student'`, `account_status = 'pending'`)
 * and its `user_identities` link exist for a verified token matching `INITIAL_OWNER_EMAIL`
 * prior to running the atomic 3-statement Owner Bootstrap batch.
 *
 * Security invariants:
 * - Never runs unless `identity.emailVerified === true` and `identity.normalizedEmail` matches `INITIAL_OWNER_EMAIL`.
 * - Never grants `owner` or `teacher` role when creating a candidate (`system_role = 'student'`, `account_status = 'pending'`).
 * - Never activates or modifies an existing `blocked` account.
 * - Never creates a candidate if `owner_bootstrapped` marker or an `owner` already exists.
 */
export async function ensureInitialOwnerCandidate(
  db: D1DatabaseLike,
  input: EnsureOwnerCandidateInput,
): Promise<EnsureOwnerCandidateResult> {
  const configuredOwnerEmail = validateNormalizedInitialOwnerEmail(input.initialOwnerEmail);
  if (!configuredOwnerEmail) {
    return { eligible: false, candidateUserId: null, createdNewCandidate: false };
  }

  if (
    input.identity.emailVerified !== true ||
    normalizeEmail(input.identity.normalizedEmail) !== configuredOwnerEmail
  ) {
    return { eligible: false, candidateUserId: null, createdNewCandidate: false };
  }

  const nowIso = input.nowIso ?? new Date().toISOString();
  const generateUserId = input.userIdGenerator ?? (() => crypto.randomUUID());
  const generateIdentityId = input.identityIdGenerator ?? (() => crypto.randomUUID());
  const defaultDisplayName =
    typeof input.displayName === 'string' && input.displayName.trim().length > 0
      ? input.displayName.trim()
      : configuredOwnerEmail.split('@')[0] || 'System Owner';

  // 1. Check if firebaseUid is already linked
  const linkedRow = await db
    .prepare(
      `SELECT ui.user_id AS user_id, u.id AS app_user_id, u.email AS email
       FROM user_identities ui
       LEFT JOIN app_users u ON u.id = ui.user_id
       WHERE ui.firebase_uid = ?1
       LIMIT 1`,
    )
    .bind(input.identity.firebaseUid)
    .first<{ user_id: string; app_user_id: string | null; email: string | null }>();

  if (linkedRow) {
    if (!linkedRow.app_user_id || linkedRow.email !== configuredOwnerEmail) {
      return { eligible: false, candidateUserId: null, createdNewCandidate: false };
    }
    return {
      eligible: true,
      candidateUserId: linkedRow.app_user_id,
      createdNewCandidate: false,
    };
  }

  // 2. Check if a pre-provisioned app_users row already exists for configuredOwnerEmail
  const existingUser = await db
    .prepare(
      `SELECT u.id AS id, ui.firebase_uid AS existing_firebase_uid
       FROM app_users u
       LEFT JOIN user_identities ui ON ui.user_id = u.id AND ui.provider = 'google.com'
       WHERE u.email = ?1
       LIMIT 1`,
    )
    .bind(configuredOwnerEmail)
    .first<{ id: string; existing_firebase_uid: string | null }>();

  if (existingUser) {
    if (
      existingUser.existing_firebase_uid &&
      existingUser.existing_firebase_uid !== input.identity.firebaseUid
    ) {
      throw new OwnerBootstrapInvariantError(
        'Initial owner candidate email is already bound to a different firebase_uid',
      );
    }

    if (!existingUser.existing_firebase_uid) {
      await db
        .prepare(
          `INSERT INTO user_identities (
             id, user_id, provider, firebase_uid, provider_email, email_verified, linked_at
           )
           VALUES (?1, ?2, 'google.com', ?3, ?4, 1, ?5)
           ON CONFLICT (firebase_uid) DO NOTHING`,
        )
        .bind(
          generateIdentityId(),
          existingUser.id,
          input.identity.firebaseUid,
          configuredOwnerEmail,
          nowIso,
        )
        .run();
    }

    return {
      eligible: true,
      candidateUserId: existingUser.id,
      createdNewCandidate: false,
    };
  }

  // 3. Only create a fresh non-privileged candidate ('student', 'pending') if system is not yet bootstrapped
  const candidateUserId = generateUserId();
  const candidateIdentityId = generateIdentityId();

  const insertUserStmt = db
    .prepare(
      `INSERT INTO app_users (
         id, email, display_name, system_role, account_status, created_at, updated_at
       )
       SELECT ?1, ?2, ?3, 'student', 'pending', ?4, ?4
       WHERE NOT EXISTS (SELECT 1 FROM app_users WHERE email = ?2)
         AND NOT EXISTS (SELECT 1 FROM app_users WHERE system_role = 'owner')
         AND NOT EXISTS (SELECT 1 FROM system_settings WHERE key = 'owner_bootstrapped')
       RETURNING id`,
    )
    .bind(candidateUserId, configuredOwnerEmail, defaultDisplayName, nowIso);

  const insertIdentityStmt = db
    .prepare(
      `INSERT INTO user_identities (
         id, user_id, provider, firebase_uid, provider_email, email_verified, linked_at
       )
       SELECT ?1, u.id, 'google.com', ?2, u.email, 1, ?3
       FROM app_users u
       WHERE u.id = ?4
         AND u.email = ?5
         AND changes() = 1
       RETURNING id`,
    )
    .bind(
      candidateIdentityId,
      input.identity.firebaseUid,
      nowIso,
      candidateUserId,
      configuredOwnerEmail,
    );

  const [userInsertRes] = await db.batch([insertUserStmt, insertIdentityStmt]);
  if (userInsertRes && userInsertRes.results.length === 1) {
    return {
      eligible: true,
      candidateUserId,
      createdNewCandidate: true,
    };
  }

  // If concurrent request created the candidate first, look it up by email & firebase_uid
  const concurrentUser = await db
    .prepare(
      `SELECT u.id AS id, ui.firebase_uid AS firebase_uid
       FROM app_users u
       LEFT JOIN user_identities ui ON ui.user_id = u.id AND ui.provider = 'google.com'
       WHERE u.email = ?1
       LIMIT 1`,
    )
    .bind(configuredOwnerEmail)
    .first<{ id: string; firebase_uid: string | null }>();

  if (
    concurrentUser &&
    (!concurrentUser.firebase_uid || concurrentUser.firebase_uid === input.identity.firebaseUid)
  ) {
    return {
      eligible: true,
      candidateUserId: concurrentUser.id,
      createdNewCandidate: false,
    };
  }

  return { eligible: false, candidateUserId: null, createdNewCandidate: false };
}

/**
 * Executes the Phase B.0.2 race-free One-Time Owner Bootstrap atomic batch:
 *   Statement 1: Conditional UPDATE app_users -> system_role='owner', account_status='active'
 *   Statement 2: Conditional INSERT system_settings ('owner_bootstrapped') WHERE changes() = 1
 *   Statement 3: Conditional INSERT audit_logs ('OWNER_BOOTSTRAPPED') WHERE changes() = 1
 *
 * All non-qualifying states (marker already exists, another owner exists, target missing,
 * target blocked, or concurrent request lost the race) resolve cleanly as a 0-row no-op.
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
    input.targetUserId.trim().length === 0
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
  const nowIso = input.nowIso ?? new Date().toISOString();
  const auditLogId = input.auditLogId ?? crypto.randomUUID();

  const stmt1 = db
    .prepare(STATEMENT_1_CONDITIONAL_UPDATE_OWNER_SQL)
    .bind(targetUserId, configuredOwnerEmail, nowIso);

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
