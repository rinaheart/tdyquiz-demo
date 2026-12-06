import { apiErrorResponse, ApiHttpError } from './api/httpError';
import {
  enforceRateLimit,
  resolveClientIpKey,
  type RateLimitBinding,
} from './api/rateLimit';

export type AccessStatus = 'active' | 'pending' | 'blocked' | 'unregistered';
export type UserRole = 'owner' | 'teacher' | 'student';
export type SessionSystemRole = UserRole;

export type InvalidTokenErrorReason =
  | 'malformed'
  | 'expired'
  | 'revoked'
  | 'invalid-claims'
  | 'unverified-email'
  | 'invalid-provider';

export interface SessionUserProfile {
  id: string;
  email: string;
  displayName: string;
  studentCode?: string;
  role: UserRole;
  accessStatus: Exclude<AccessStatus, 'unregistered'>;
  classIds: string[];
}

export interface AuthSessionPayload {
  email: string;
  status: AccessStatus;
  user: SessionUserProfile | null;
}

export interface AccountStateRecord {
  status: AccessStatus;
  user: SessionUserProfile | null;
}

export type PersistedAccountRecord = AccountStateRecord;

/**
 * Verified identity extracted from a Firebase ID Token after signature and claim checks.
 */
export interface VerifiedTokenIdentity {
  uid: string;
  email: string;
  emailVerified: boolean;
  /** UNIX timestamp in seconds when the user last authenticated (`auth_time` claim). */
  authTime?: number;
  displayName?: string;
}

/**
 * Normalized, invariant-checked identity passed to D1 account state readers and bootstrap handlers.
 */
export interface NormalizedTokenIdentity {
  firebaseUid: string;
  normalizedEmail: string;
  emailVerified: true;
  authTime: number;
  displayName?: string;
}

/**
 * Thrown by `TokenVerifier.verifyIdToken` when the caller-supplied token is invalid,
 * expired, malformed, unverified, or from an untrusted provider (maps to HTTP 401).
 */
export class InvalidTokenError extends Error {
  readonly reason: InvalidTokenErrorReason;

  constructor(
    message = 'Invalid or expired authentication token',
    reason: InvalidTokenErrorReason = 'invalid-claims',
  ) {
    super(message);
    this.name = 'InvalidTokenError';
    this.reason = reason;
  }
}

/**
 * Thrown by `TokenVerifier.verifyIdToken` when verification cannot be completed due to
 * a server-side or upstream infrastructure problem (missing `FIREBASE_PROJECT_ID`,
 * JWKS network outage, invalid JWKS response, or key-rotation cooldown window).
 * Must fail closed as HTTP 500 (never disguised as a client 401).
 */
export class TokenVerifierInfrastructureError extends Error {
  constructor(message = 'Authentication verification infrastructure unavailable') {
    super(message);
    this.name = 'TokenVerifierInfrastructureError';
  }
}

/**
 * Thrown by `AccountStateReader.findByIdentity` when the token's `auth_time` is older than
 * the user's persisted `min_valid_auth_time` (revoked session -> maps to HTTP 401).
 */
export class StaleAuthTimeError extends Error {
  readonly reason: 'revoked' = 'revoked';

  constructor(message = 'Token auth_time precedes user min_valid_auth_time') {
    super(message);
    this.name = 'StaleAuthTimeError';
  }
}

/**
 * Thrown by `AccountStateReader.findByIdentity` when persisted D1 account data violates
 * schema or identity invariants (e.g., invalid enum values or conflicting identity links).
 * Must fail closed as HTTP 500.
 */
export class AccountStateDataIntegrityError extends Error {
  constructor(message = 'Persisted account state failed integrity check') {
    super(message);
    this.name = 'AccountStateDataIntegrityError';
  }
}

export interface TokenVerifier {
  /**
   * Verifies a raw Bearer token and returns the verified identity.
   * Must throw `InvalidTokenError` if the token is invalid/expired/unverified,
   * or `TokenVerifierInfrastructureError` on server config / JWKS fetch failures.
   */
  verifyIdToken(token: string): Promise<VerifiedTokenIdentity>;
}

export interface AccountStateReader {
  /**
   * Read-only lookup of the user's persisted account state by verified identity.
   * Must NEVER insert, update, delete, or bootstrap any rows during session resolution.
   */
  findByIdentity(identity: NormalizedTokenIdentity): Promise<AccountStateRecord>;
}

export interface AuthSessionRateLimitConfig {
  binding?: RateLimitBinding;
  requireBinding?: boolean;
}

export interface AuthSessionDependencies {
  tokenVerifier: TokenVerifier;
  accountStateReader: AccountStateReader;
  rateLimit?: AuthSessionRateLimitConfig;
}

const VALID_ROLES: ReadonlySet<UserRole> = new Set(['owner', 'teacher', 'student']);
const VALID_PERSISTED_STATUSES: ReadonlySet<Exclude<AccessStatus, 'unregistered'>> = new Set([
  'active',
  'pending',
  'blocked',
]);
const VALID_SESSION_STATUSES: ReadonlySet<AccessStatus> = new Set([
  'active',
  'pending',
  'blocked',
  'unregistered',
]);

const AUTH_SESSION_SECURITY_HEADERS: Readonly<Record<string, string>> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
};

function jsonResponse(
  status: number,
  body: unknown,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...AUTH_SESSION_SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

/**
 * Canonical email normalization: trim leading/trailing whitespace and lowercase.
 */
export function normalizeEmail(rawEmail: string): string {
  return rawEmail.trim().toLowerCase();
}

const BASIC_EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function isValidNormalizedEmail(email: string): boolean {
  return email.length > 0 && email.length <= 320 && BASIC_EMAIL_REGEX.test(email);
}

/**
 * Extracts a Bearer token from an Authorization header using RFC 7235 case-insensitive scheme matching.
 */
export function extractBearerToken(authorizationHeader: string | null): string | null {
  if (!authorizationHeader) {
    return null;
  }
  const trimmed = authorizationHeader.trim();
  const match = /^bearer\s+(\S+)$/i.exec(trimmed);
  if (!match) {
    return null;
  }
  return match[1];
}

/**
 * Validates and normalizes the output of `TokenVerifier.verifyIdToken` before any D1 query.
 * Returns `null` if any required identity invariant is missing or malformed.
 */
export function normalizeVerifiedIdentity(
  identity: VerifiedTokenIdentity | null | undefined,
): NormalizedTokenIdentity | null {
  if (!identity || typeof identity !== 'object') {
    return null;
  }

  if (identity.emailVerified !== true) {
    return null;
  }

  if (typeof identity.uid !== 'string' || identity.uid.trim().length === 0) {
    return null;
  }

  if (typeof identity.email !== 'string') {
    return null;
  }

  const normalizedEmail = normalizeEmail(identity.email);
  if (!isValidNormalizedEmail(normalizedEmail)) {
    return null;
  }

  let authTime = 0;
  if (identity.authTime !== undefined) {
    if (
      typeof identity.authTime !== 'number' ||
      !Number.isFinite(identity.authTime) ||
      !Number.isInteger(identity.authTime) ||
      identity.authTime <= 0
    ) {
      return null;
    }
    authTime = identity.authTime;
  }

  return {
    firebaseUid: identity.uid.trim(),
    normalizedEmail,
    emailVerified: true,
    authTime,
    ...(typeof identity.displayName === 'string' && identity.displayName.trim().length > 0
      ? { displayName: identity.displayName.trim() }
      : {}),
  };
}

function isValidUserProfile(profile: SessionUserProfile | null): profile is SessionUserProfile {
  if (!profile || typeof profile !== 'object') {
    return false;
  }
  if (typeof profile.id !== 'string' || profile.id.trim().length === 0) {
    return false;
  }
  if (typeof profile.email !== 'string' || !isValidNormalizedEmail(normalizeEmail(profile.email))) {
    return false;
  }
  if (typeof profile.displayName !== 'string' || profile.displayName.trim().length === 0) {
    return false;
  }
  if (!VALID_ROLES.has(profile.role)) {
    return false;
  }
  if (!VALID_PERSISTED_STATUSES.has(profile.accessStatus)) {
    return false;
  }
  if (
    !Array.isArray(profile.classIds) ||
    !profile.classIds.every((item) => typeof item === 'string')
  ) {
    return false;
  }
  if (
    profile.studentCode !== undefined &&
    (typeof profile.studentCode !== 'string' || profile.studentCode.trim().length === 0)
  ) {
    return false;
  }
  return true;
}

function isValidAccountStateRecord(record: AccountStateRecord): boolean {
  if (!record || typeof record !== 'object') {
    return false;
  }
  if (!VALID_SESSION_STATUSES.has(record.status)) {
    return false;
  }
  if (record.status === 'unregistered') {
    return record.user === null;
  }
  if (record.status === 'blocked') {
    if (record.user === null) {
      return true;
    }
    return isValidUserProfile(record.user) && record.user.accessStatus === 'blocked';
  }
  if (!isValidUserProfile(record.user)) {
    return false;
  }
  return record.user.accessStatus === record.status;
}

/**
 * Pure read-only handler for `GET /api/auth/session`.
 *
 * Security & Concurrency Invariants:
 * 1. Method guard: only `GET` is allowed (returns 405 with `Allow: GET` otherwise).
 * 2. Requires a valid `Authorization: Bearer <token>` header.
 * 3. NAT-safe two-tier rate limiting on `RL_AUTH`:
 *    - Missing or invalid tokens are charged to the pre-auth IP bucket (`auth-session-unauth:<ip>`)
 *      so unauthenticated floods from an IP are throttled with 429 without touching valid users' buckets.
 *    - Valid Firebase ID tokens are verified ONCE and charged to an isolated per-UID bucket
 *      (`auth-session:user:<firebaseUid>`) so 50+ students behind a shared classroom/campus NAT IP
 *      never cross-throttle each other.
 * 4. Performs 100% read-only account state lookup via `accountStateReader.findByIdentity`.
 * 5. Never writes to D1 and never performs Owner Bootstrap on `GET`.
 * 6. For `blocked` accounts, enforces the Option B blocked session contract:
 *    returns HTTP 200 with `{ email, status: 'blocked', user: null }` so no internal user profile is exposed.
 * 7. All responses include `Cache-Control: no-store` and security headers.
 */
export function createAuthSessionHandler(deps: AuthSessionDependencies) {
  if (!deps || !deps.tokenVerifier || !deps.accountStateReader) {
    throw new Error('createAuthSessionHandler requires both tokenVerifier and accountStateReader');
  }

  const enforceSessionRateLimit = async (key: string): Promise<Response | null> => {
    if (!deps.rateLimit?.binding && !deps.rateLimit?.requireBinding) {
      return null;
    }
    try {
      await enforceRateLimit(deps.rateLimit?.binding, key, {
        message: 'Quá nhiều yêu cầu xác thực. Vui lòng thử lại sau ít phút.',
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

  return async function handleAuthSession(request: Request): Promise<Response> {
    if (request.method !== 'GET') {
      return jsonResponse(
        405,
        { error: 'Method Not Allowed' },
        { allow: 'GET' },
      );
    }

    const clientIpKey = resolveClientIpKey(request);
    const token = extractBearerToken(request.headers.get('authorization'));
    if (!token) {
      const rateLimitErrorRes = await enforceSessionRateLimit(
        `auth-session-unauth:${clientIpKey}`,
      );
      if (rateLimitErrorRes) {
        return rateLimitErrorRes;
      }
      return jsonResponse(
        401,
        { error: 'Unauthorized' },
        { 'www-authenticate': 'Bearer' },
      );
    }

    let rawIdentity: VerifiedTokenIdentity;
    try {
      rawIdentity = await deps.tokenVerifier.verifyIdToken(token);
    } catch (err) {
      if (err instanceof InvalidTokenError) {
        const rateLimitErrorRes = await enforceSessionRateLimit(
          `auth-session-unauth:${clientIpKey}`,
        );
        if (rateLimitErrorRes) {
          return rateLimitErrorRes;
        }
        return jsonResponse(
          401,
          { error: 'Unauthorized' },
          { 'www-authenticate': 'Bearer' },
        );
      }
      console.error('[auth/session] Token verification infrastructure error');
      return jsonResponse(500, { error: 'Internal Server Error' });
    }

    const normalizedIdentity = normalizeVerifiedIdentity(rawIdentity);
    if (!normalizedIdentity) {
      const rateLimitErrorRes = await enforceSessionRateLimit(
        `auth-session-unauth:${clientIpKey}`,
      );
      if (rateLimitErrorRes) {
        return rateLimitErrorRes;
      }
      return jsonResponse(
        401,
        { error: 'Unauthorized' },
        { 'www-authenticate': 'Bearer' },
      );
    }

    // Verified Firebase identity -> isolate rate-limit bucket by immutable Firebase UID
    const userRateLimitErrorRes = await enforceSessionRateLimit(
      `auth-session:user:${normalizedIdentity.firebaseUid}`,
    );
    if (userRateLimitErrorRes) {
      return userRateLimitErrorRes;
    }

    let record: AccountStateRecord;
    try {
      record = await deps.accountStateReader.findByIdentity(normalizedIdentity);
    } catch (err) {
      if (err instanceof StaleAuthTimeError) {
        return jsonResponse(
          401,
          { error: 'Unauthorized' },
          { 'www-authenticate': 'Bearer' },
        );
      }
      console.error('[auth/session] Failed to read account state');
      return jsonResponse(500, { error: 'Internal Server Error' });
    }

    if (!isValidAccountStateRecord(record)) {
      console.error('[auth/session] Invalid persisted account record encountered');
      return jsonResponse(500, { error: 'Internal Server Error' });
    }

    if (record.status === 'unregistered') {
      const payload: AuthSessionPayload = {
        email: normalizedIdentity.normalizedEmail,
        status: 'unregistered',
        user: null,
      };
      return jsonResponse(200, payload);
    }

    // Option B blocked session contract: never leak internal user profile when status === 'blocked'
    if (record.status === 'blocked') {
      const blockedPayload: AuthSessionPayload = {
        email: normalizedIdentity.normalizedEmail,
        status: 'blocked',
        user: null,
      };
      return jsonResponse(200, blockedPayload);
    }

    const rawUser = record.user!;
    const userProfile: SessionUserProfile = {
      id: rawUser.id.trim(),
      email: normalizeEmail(rawUser.email),
      displayName: rawUser.displayName.trim(),
      ...(rawUser.studentCode ? { studentCode: rawUser.studentCode.trim() } : {}),
      role: rawUser.role,
      accessStatus: rawUser.accessStatus,
      classIds: [...rawUser.classIds],
    };

    const payload: AuthSessionPayload = {
      email: normalizedIdentity.normalizedEmail,
      status: record.status,
      user: userProfile,
    };

    return jsonResponse(200, payload);
  };
}
