import type {
  AccessStatus,
  AuthResolutionStatus,
  UserRole,
} from '../src/types/domain';
import { isValidEmail, normalizeEmail } from '../src/utils/email';

export type SessionSystemRole = UserRole | 'owner';

export type InvalidTokenErrorReason =
  | 'malformed'
  | 'expired'
  | 'revoked'
  | 'invalid-claims'
  | 'unverified-email'
  | 'invalid-provider';

/**
 * Raw verified identity returned by a TokenVerifier implementation before
 * Worker-side email normalization and invariant checks.
 */
export interface VerifiedTokenIdentity {
  uid: string;
  email: string;
  emailVerified: true;
  authTime: number;
}

/**
 * Canonical identity contract passed to AccountStateReader.
 *
 * Identity resolution policy (Phase B.1.1.1):
 * - `firebaseUid` (immutable Firebase `sub` mapped via `user_identities.firebase_uid -> app_users.id`)
 *   is the primary identity key.
 * - `normalizedEmail` (`trim().toLowerCase()`) is the current verified email claim from the Firebase ID Token.
 * - For already-linked `firebaseUid` rows, if `normalizedEmail` differs from `app_users.email`,
 *   read-only resolution succeeds only when `normalizedEmail` does not collide with another `app_users` record
 *   (fail-closed on conflict), and never mutates `app_users.email` or `user_identities.provider_email` during GET.
 */
export interface NormalizedTokenIdentity {
  firebaseUid: string;
  normalizedEmail: string;
  emailVerified: true;
  authTime: number;
}

export interface SessionUserProfile {
  id: string;
  email: string;
  displayName: string;
  studentCode?: string;
  role: SessionSystemRole;
  accessStatus: AccessStatus;
  classIds: string[];
}

export type AccountStateRecord =
  | {
      status: 'active';
      user: SessionUserProfile;
    }
  | {
      status: 'pending' | 'blocked';
      user: SessionUserProfile | null;
    }
  | {
      status: 'unregistered';
      user: null;
    };

/**
 * HTTP response payload for `GET /api/auth/session`.
 *
 * Privacy & security contract (Option B for blocked accounts — Phase B.1.1.1):
 * - `status: 'active'`: `user` contains the full `SessionUserProfile`.
 * - `status: 'pending'`: `user` contains the pending `SessionUserProfile` (or `null` if pre-profile).
 * - `status: 'blocked'`: `user` is always redacted to `null` in the HTTP response to avoid
 *   exposing internal profile attributes (`id`, `studentCode`, `role`, `classIds`) to a blocked session.
 * - `status: 'unregistered'`: `user` is always `null`.
 */
export interface AuthSessionResponseBody {
  email: string;
  status: AuthResolutionStatus;
  user: SessionUserProfile | null;
}

export interface TokenVerifier {
  verifyIdToken(token: string): Promise<VerifiedTokenIdentity>;
}

export interface AccountStateReader {
  findByIdentity(identity: NormalizedTokenIdentity): Promise<AccountStateRecord>;
}

export interface AuthSessionDependencies {
  tokenVerifier: TokenVerifier;
  accountStateReader: AccountStateReader;
}

/**
 * Thrown strictly when the caller's bearer token fails cryptographic/claim
 * validation or revocation checks. Always maps to HTTP 401 without calling AccountStateReader.
 */
export class InvalidTokenError extends Error {
  readonly reason: InvalidTokenErrorReason;

  constructor(
    message = 'Invalid bearer credential',
    reason: InvalidTokenErrorReason = 'invalid-claims',
  ) {
    super(message);
    this.name = 'InvalidTokenError';
    this.reason = reason;
  }
}

/**
 * Thrown when a verified token's `auth_time` is older than the user's
 * `app_users.min_valid_auth_time` revocation threshold in D1.
 * Maps to HTTP 401 Unauthorized.
 */
export class StaleAuthTimeError extends InvalidTokenError {
  constructor(message = 'Token auth_time predates min_valid_auth_time') {
    super(message, 'revoked');
    this.name = 'StaleAuthTimeError';
  }
}

/**
 * Thrown when token verification cannot complete due to Firebase/JWKS network
 * failures, outages, or Worker configuration errors. Always maps to HTTP 500
 * without exposing internal details.
 */
export class TokenVerifierInfrastructureError extends Error {
  constructor(message = 'Token verification service unavailable') {
    super(message);
    this.name = 'TokenVerifierInfrastructureError';
  }
}

const SESSION_HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
};

function jsonSessionResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...SESSION_HEADERS,
      ...extraHeaders,
    },
  });
}

function unauthorizedResponse(): Response {
  return jsonSessionResponse({ error: 'Unauthorized' }, 401, {
    'www-authenticate': 'Bearer',
  });
}

function internalErrorResponse(): Response {
  return jsonSessionResponse({ error: 'Internal Server Error' }, 500);
}

export function extractBearerToken(authorizationHeader: string | null): string | null {
  if (!authorizationHeader) {
    return null;
  }

  const trimmed = authorizationHeader.trim();
  const match = /^Bearer\s+(\S+)$/i.exec(trimmed);
  if (!match?.[1]) {
    return null;
  }

  return match[1];
}

export function normalizeVerifiedIdentity(
  identity: VerifiedTokenIdentity | null | undefined,
): NormalizedTokenIdentity | null {
  if (!identity) {
    return null;
  }

  if (typeof identity.uid !== 'string') {
    return null;
  }
  const firebaseUid = identity.uid.trim();
  if (firebaseUid.length === 0 || firebaseUid.length > 128) {
    return null;
  }

  if (identity.emailVerified !== true || typeof identity.email !== 'string') {
    return null;
  }

  const normalizedEmail = normalizeEmail(identity.email);
  if (!isValidEmail(normalizedEmail)) {
    return null;
  }

  if (
    typeof identity.authTime !== 'number' ||
    !Number.isFinite(identity.authTime) ||
    identity.authTime <= 0
  ) {
    return null;
  }

  return {
    firebaseUid,
    normalizedEmail,
    emailVerified: true,
    authTime: identity.authTime,
  };
}

function isValidResolutionStatus(status: unknown): status is AuthResolutionStatus {
  return (
    status === 'active' ||
    status === 'pending' ||
    status === 'blocked' ||
    status === 'unregistered'
  );
}

function isValidSystemRole(role: unknown): role is SessionSystemRole {
  return role === 'owner' || role === 'teacher' || role === 'student';
}

function isValidSessionUserProfile(
  user: SessionUserProfile,
  expectedStatus: AccessStatus,
): boolean {
  if (typeof user.id !== 'string' || user.id.trim().length === 0) {
    return false;
  }
  if (typeof user.email !== 'string' || !isValidEmail(user.email)) {
    return false;
  }
  if (typeof user.displayName !== 'string') {
    return false;
  }
  if (!isValidSystemRole(user.role)) {
    return false;
  }
  if (user.accessStatus !== expectedStatus) {
    return false;
  }
  if (!Array.isArray(user.classIds)) {
    return false;
  }
  return true;
}

function isConsistentAccountState(record: AccountStateRecord | null | undefined): boolean {
  if (!record || !isValidResolutionStatus(record.status)) {
    return false;
  }

  if (record.status === 'unregistered') {
    return record.user === null;
  }

  if (record.status === 'active') {
    return record.user !== null && isValidSessionUserProfile(record.user, 'active');
  }

  // 'pending' | 'blocked': user profile may be null (e.g. pending request / pre-profile) or present
  if (record.user === null) {
    return true;
  }

  return isValidSessionUserProfile(record.user, record.status);
}

/**
 * Standalone GET /api/auth/session handler using dependency injection.
 * Strictly supports HTTP GET (returns 405 with `Allow: GET` for all other methods, including HEAD).
 */
export function createAuthSessionHandler(deps: AuthSessionDependencies) {
  return async function handleGetAuthSession(request: Request): Promise<Response> {
    if (request.method !== 'GET') {
      return jsonSessionResponse({ error: 'Method Not Allowed' }, 405, {
        allow: 'GET',
      });
    }

    const token = extractBearerToken(request.headers.get('authorization'));
    if (!token) {
      return unauthorizedResponse();
    }

    let rawIdentity: VerifiedTokenIdentity;
    try {
      rawIdentity = await deps.tokenVerifier.verifyIdToken(token);
    } catch (error) {
      if (error instanceof InvalidTokenError) {
        return unauthorizedResponse();
      }
      return internalErrorResponse();
    }

    const normalizedIdentity = normalizeVerifiedIdentity(rawIdentity);
    if (!normalizedIdentity) {
      return unauthorizedResponse();
    }

    let accountState: AccountStateRecord;
    try {
      accountState = await deps.accountStateReader.findByIdentity(normalizedIdentity);
    } catch (error) {
      if (error instanceof InvalidTokenError) {
        return unauthorizedResponse();
      }
      return internalErrorResponse();
    }

    if (!isConsistentAccountState(accountState)) {
      return internalErrorResponse();
    }

    const payload: AuthSessionResponseBody = {
      email: normalizedIdentity.normalizedEmail,
      status: accountState.status,
      user:
        accountState.status === 'unregistered' || accountState.status === 'blocked'
          ? null
          : accountState.user,
    };

    return jsonSessionResponse(payload, 200);
  };
}
