import {
  createLocalJWKSet,
  decodeProtectedHeader,
  errors,
  jwtVerify,
  type FlattenedJWSInput,
  type JSONWebKeySet,
  type JWSHeaderParameters,
} from 'jose';
import { isValidEmail, normalizeEmail } from '../../src/utils/email';
import {
  InvalidTokenError,
  TokenVerifierInfrastructureError,
  type TokenVerifier,
  type VerifiedTokenIdentity,
} from '../authSession';

/**
 * Official Google Secure Token JSON Web Key Set (JWKS) endpoint for Firebase ID Tokens.
 * Returns standard `{ keys: [{ kty, alg, use, kid, n, e }, ...] }`.
 * (Distinct from the X.509 certificate map endpoint at `/robot/v1/metadata/x509/...`).
 */
export const GOOGLE_SECURETOKEN_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

const DEFAULT_TIMEOUT_MS = 5000;
export const DEFAULT_CLOCK_TOLERANCE_SECONDS = 30;
export const MAX_CLOCK_TOLERANCE_SECONDS = 30;
export const DEFAULT_FALLBACK_CACHE_MAX_AGE_MS = 10 * 60 * 1000; // 10 minutes fallback ONLY when Cache-Control max-age is absent/malformed
export const DEFAULT_MAX_CACHE_MAX_AGE_MS = 6 * 60 * 60 * 1000; // 6 hours local upper bound
export const DEFAULT_COOLDOWN_DURATION_MS = 30 * 1000; // 30 seconds minimum interval between unknown-kid rotation refreshes

export interface FirebaseJwksCacheOptions {
  defaultMaxAgeMs?: number;
  maxMaxAgeMs?: number;
  cooldownDurationMs?: number;
}

export interface FirebaseTokenVerifierOptions {
  firebaseProjectId: string;
  jwksUrl?: string | URL;
  fetch?: typeof globalThis.fetch;
  clock?: () => number;
  timeoutMs?: number;
  clockToleranceSeconds?: number;
  cacheOptions?: FirebaseJwksCacheOptions;
}

interface CachedJwksSnapshot {
  localKeyResolver: ReturnType<typeof createLocalJWKSet>;
  knownKids: Set<string>;
  confirmedUnknownKids: Set<string>;
  fetchedAtMs: number;
  expiresAtMs: number;
}

/**
 * Parses the HTTP `Cache-Control` response header to determine JWKS cache TTL in milliseconds.
 *
 * Security & HTTP compliance invariants (Phase B.1.1 & B.1.1.1):
 * - Respects upstream `max-age=<seconds>` without enforcing any artificial minimum TTL above upstream.
 * - Because the verifier does not perform conditional revalidation (`If-None-Match` / `If-Modified-Since`)
 *   before reusing a cached snapshot, both `no-store` and `no-cache` (case-insensitive) return `0` TTL
 *   (do not cache across subsequent requests), taking precedence even if `max-age` is also present.
 * - If `max-age=0` is present, returns `0`.
 * - Caps upstream positive `max-age` at `bounds.maxMaxAgeMs` (default 6 hours) to prevent indefinite stale key caching.
 * - Uses `bounds.defaultMaxAgeMs` (default 10 minutes) strictly as a fallback when `Cache-Control` is absent
 *   or does not contain a valid non-negative integer `max-age` directive.
 */
export function parseCacheControlMaxAgeMs(
  cacheControlHeader: string | null,
  bounds?: {
    defaultMaxAgeMs?: number;
    maxMaxAgeMs?: number;
  },
): number {
  const defaultMaxAgeMs = bounds?.defaultMaxAgeMs ?? DEFAULT_FALLBACK_CACHE_MAX_AGE_MS;
  const maxMaxAgeMs = bounds?.maxMaxAgeMs ?? DEFAULT_MAX_CACHE_MAX_AGE_MS;

  if (!cacheControlHeader || typeof cacheControlHeader !== 'string') {
    return defaultMaxAgeMs;
  }

  const directives = cacheControlHeader
    .split(',')
    .map((part) => part.trim())
    .filter((part) => part.length > 0);

  if (directives.length === 0) {
    return defaultMaxAgeMs;
  }

  let parsedMaxAgeSeconds: number | null = null;

  for (const directive of directives) {
    const lower = directive.toLowerCase();
    if (
      lower === 'no-store' ||
      lower === 'no-cache' ||
      lower.startsWith('no-cache=')
    ) {
      return 0;
    }

    if (lower.startsWith('max-age=')) {
      const rawValue = directive.slice('max-age='.length).trim().replace(/^"|"$/g, '');
      if (!/^\d+$/.test(rawValue)) {
        return defaultMaxAgeMs;
      }
      const seconds = Number.parseInt(rawValue, 10);
      if (!Number.isSafeInteger(seconds) || seconds < 0) {
        return defaultMaxAgeMs;
      }
      parsedMaxAgeSeconds = seconds;
    }
  }

  if (parsedMaxAgeSeconds === null) {
    return defaultMaxAgeMs;
  }

  if (parsedMaxAgeSeconds === 0) {
    return 0;
  }

  return Math.min(maxMaxAgeMs, parsedMaxAgeSeconds * 1000);
}

function validateProjectId(rawProjectId: string): string {
  if (typeof rawProjectId !== 'string') {
    throw new TokenVerifierInfrastructureError('Missing or invalid FIREBASE_PROJECT_ID configuration');
  }
  const trimmed = rawProjectId.trim();
  if (trimmed.length === 0 || /[\s/]/.test(trimmed)) {
    throw new TokenVerifierInfrastructureError('Invalid FIREBASE_PROJECT_ID configuration format');
  }
  return trimmed;
}

function validateJwksPayload(rawData: unknown): {
  jwks: JSONWebKeySet;
  knownKids: Set<string>;
} {
  if (!rawData || typeof rawData !== 'object' || !Array.isArray((rawData as JSONWebKeySet).keys)) {
    throw new TokenVerifierInfrastructureError('JWKS response payload does not contain a valid keys array');
  }

  const jwks = rawData as JSONWebKeySet;
  if (jwks.keys.length === 0) {
    throw new TokenVerifierInfrastructureError('JWKS response contains zero public keys');
  }

  const knownKids = new Set<string>();
  for (const key of jwks.keys) {
    if (!key || typeof key !== 'object') {
      throw new TokenVerifierInfrastructureError('JWKS entry is not an object');
    }
    if ('d' in key || 'p' in key || 'q' in key || 'dp' in key || 'dq' in key || 'qi' in key) {
      throw new TokenVerifierInfrastructureError('JWKS response must never contain private key material');
    }
    if (typeof key.kid === 'string' && key.kid.trim().length > 0) {
      knownKids.add(key.kid);
    }
  }

  if (knownKids.size === 0) {
    throw new TokenVerifierInfrastructureError('JWKS response contains no keys with valid kid');
  }

  return { jwks, knownKids };
}

export function createFirebaseTokenVerifier(options: FirebaseTokenVerifierOptions): TokenVerifier {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const clock = options.clock ?? (() => Date.now());
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const rawTolerance = options.clockToleranceSeconds ?? DEFAULT_CLOCK_TOLERANCE_SECONDS;

  if (
    typeof timeoutMs !== 'number' ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs <= 0
  ) {
    throw new TokenVerifierInfrastructureError('Invalid JWKS timeoutMs configuration');
  }

  if (
    typeof rawTolerance !== 'number' ||
    !Number.isFinite(rawTolerance) ||
    rawTolerance < 0 ||
    rawTolerance > MAX_CLOCK_TOLERANCE_SECONDS
  ) {
    throw new TokenVerifierInfrastructureError(
      `clockToleranceSeconds must be between 0 and ${MAX_CLOCK_TOLERANCE_SECONDS}`,
    );
  }

  const defaultMaxAgeMs = options.cacheOptions?.defaultMaxAgeMs ?? DEFAULT_FALLBACK_CACHE_MAX_AGE_MS;
  const maxMaxAgeMs = options.cacheOptions?.maxMaxAgeMs ?? DEFAULT_MAX_CACHE_MAX_AGE_MS;
  const cooldownDurationMs = options.cacheOptions?.cooldownDurationMs ?? DEFAULT_COOLDOWN_DURATION_MS;

  let jwksEndpointUrl: string;
  try {
    const parsedUrl =
      options.jwksUrl instanceof URL
        ? options.jwksUrl
        : new URL(options.jwksUrl ?? GOOGLE_SECURETOKEN_JWKS_URL);
    jwksEndpointUrl = parsedUrl.toString();
  } catch {
    throw new TokenVerifierInfrastructureError('Invalid JWKS endpoint URL configuration');
  }

  let cachedSnapshot: CachedJwksSnapshot | null = null;
  let inFlightFetch: Promise<CachedJwksSnapshot> | null = null;
  let inFlightReason: 'cache-miss' | 'rotation' | null = null;
  let lastRotationRefreshAtMs: number | null = null;

  async function fetchAndCacheJwks(reason: 'cache-miss' | 'rotation'): Promise<CachedJwksSnapshot> {
    if (inFlightFetch) {
      return inFlightFetch;
    }

    if (reason === 'rotation') {
      lastRotationRefreshAtMs = clock();
    }

    inFlightReason = reason;
    const currentFetch = (async (): Promise<CachedJwksSnapshot> => {
      const controller = new AbortController();
      const timer = setTimeout(() => {
        controller.abort(new Error(`JWKS request timed out after ${timeoutMs}ms`));
      }, timeoutMs);

      let response: Response;
      try {
        response = await fetchImpl(jwksEndpointUrl, {
          method: 'GET',
          headers: {
            accept: 'application/json, application/jwk-set+json',
          },
          redirect: 'manual',
          signal: controller.signal,
        });
      } catch (error) {
        const isAbort =
          controller.signal.aborted ||
          (error instanceof Error &&
            (error.name === 'AbortError' || error.name === 'TimeoutError'));
        throw new TokenVerifierInfrastructureError(
          isAbort ? 'Timed out fetching Google Secure Token JWKS' : 'Failed to fetch Google Secure Token JWKS',
        );
      } finally {
        clearTimeout(timer);
      }

      if (response.status !== 200) {
        throw new TokenVerifierInfrastructureError(
          `Google Secure Token JWKS endpoint returned HTTP ${response.status}`,
        );
      }

      let rawJson: unknown;
      try {
        rawJson = await response.json();
      } catch {
        throw new TokenVerifierInfrastructureError('Failed to parse JWKS response as JSON');
      }

      const { jwks, knownKids } = validateJwksPayload(rawJson);

      let localKeyResolver: ReturnType<typeof createLocalJWKSet>;
      try {
        localKeyResolver = createLocalJWKSet(jwks);
      } catch {
        throw new TokenVerifierInfrastructureError('Failed to initialize JOSE LocalJWKSet from JWKS payload');
      }

      const nowMs = clock();
      const ttlMs = parseCacheControlMaxAgeMs(response.headers.get('cache-control'), {
        defaultMaxAgeMs,
        maxMaxAgeMs,
      });

      const snapshot: CachedJwksSnapshot = {
        localKeyResolver,
        knownKids,
        confirmedUnknownKids: new Set<string>(),
        fetchedAtMs: nowMs,
        expiresAtMs: nowMs + ttlMs,
      };

      // Only store snapshot across requests when ttlMs > 0 (respect max-age=0 / no-store / no-cache)
      cachedSnapshot = ttlMs > 0 ? snapshot : null;
      if (reason === 'rotation') {
        lastRotationRefreshAtMs = nowMs;
      }

      return snapshot;
    })().finally(() => {
      if (inFlightFetch === currentFetch) {
        inFlightFetch = null;
        inFlightReason = null;
      }
    });

    inFlightFetch = currentFetch;
    return currentFetch;
  }

  async function resolveKeyForKid(
    kid: string,
    protectedHeader: JWSHeaderParameters,
    tokenInput: FlattenedJWSInput,
  ) {
    const nowMs = clock();
    let snapshot = cachedSnapshot;

    if (!snapshot || nowMs >= snapshot.expiresAtMs) {
      // Check if a cache-miss fetch was ALREADY in flight before this token arrived.
      // If a key rotation occurred while that pre-existing cache-miss fetch was in flight,
      // the returned snapshot might predate this token's newly rotated kid.
      const joinedPreExistingCacheMiss =
        inFlightFetch !== null && inFlightReason === 'cache-miss';

      snapshot = await fetchAndCacheJwks('cache-miss');
      if (snapshot.knownKids.has(kid)) {
        return snapshot.localKeyResolver(protectedHeader, tokenInput);
      }

      if (!joinedPreExistingCacheMiss) {
        // This fetch was initiated at or after this token arrived (or was already a rotation fetch),
        // so upstream JWKS was queried after the token was presented and confirmed the kid is absent.
        snapshot.confirmedUnknownKids.add(kid);
        throw new InvalidTokenError('Unknown JWS key ID (kid)', 'invalid-claims');
      }
      // If we joined a pre-existing cache-miss fetch that did not contain `kid`, fall through
      // to the bounded single-flight rotation refresh check below (at most 1 rotation refresh per cooldown).
    }

    if (!snapshot.knownKids.has(kid)) {
      // If this exact kid was already checked against the current fresh JWKS and confirmed absent,
      // reject immediately with 401 without making any network request.
      if (snapshot.confirmedUnknownKids.has(kid)) {
        throw new InvalidTokenError('Unknown JWS key ID (kid)', 'invalid-claims');
      }

      // If an in-flight cache-miss fetch is currently running (e.g. triggered by a concurrent request
      // on TTL boundary), wait for it first before deciding whether a rotation refresh is needed.
      if (inFlightFetch !== null && inFlightReason === 'cache-miss') {
        snapshot = await inFlightFetch;
        if (snapshot.knownKids.has(kid)) {
          return snapshot.localKeyResolver(protectedHeader, tokenInput);
        }
        if (snapshot.confirmedUnknownKids.has(kid)) {
          throw new InvalidTokenError('Unknown JWS key ID (kid)', 'invalid-claims');
        }
      }

      const currentMs = clock();
      // Check whether an out-of-band rotation refresh is permitted or currently in-flight
      const canRefreshForRotation =
        (inFlightFetch !== null && inFlightReason === 'rotation') ||
        lastRotationRefreshAtMs === null ||
        currentMs - lastRotationRefreshAtMs >= cooldownDurationMs;

      if (canRefreshForRotation) {
        snapshot = await fetchAndCacheJwks('rotation');
        if (!snapshot.knownKids.has(kid)) {
          snapshot.confirmedUnknownKids.add(kid);
          throw new InvalidTokenError('Unknown JWS key ID (kid)', 'invalid-claims');
        }
      } else {
        // Another unknown-kid rotation refresh already executed within cooldownDurationMs,
        // so we cannot contact upstream right now to verify this uncached kid.
        throw new TokenVerifierInfrastructureError(
          'JWKS rotation refresh cooldown active; unable to verify uncached key ID',
        );
      }
    }

    return snapshot.localKeyResolver(protectedHeader, tokenInput);
  }

  return {
    async verifyIdToken(token: string): Promise<VerifiedTokenIdentity> {
      const projectId = validateProjectId(options.firebaseProjectId);

      if (typeof token !== 'string' || token.trim().length === 0) {
        throw new InvalidTokenError('Empty bearer token', 'malformed');
      }

      // 1. Decode and validate JOSE protected header (Checks 1 & 2: alg and kid)
      let protectedHeader: JWSHeaderParameters;
      try {
        protectedHeader = decodeProtectedHeader(token);
      } catch {
        throw new InvalidTokenError('Malformed JWT protected header', 'malformed');
      }

      if (protectedHeader.alg !== 'RS256') {
        throw new InvalidTokenError('JWS header alg must be RS256', 'invalid-claims');
      }

      if (
        typeof protectedHeader.kid !== 'string' ||
        protectedHeader.kid.trim().length === 0 ||
        protectedHeader.kid !== protectedHeader.kid.trim()
      ) {
        throw new InvalidTokenError('JWS header kid must be a non-empty string', 'invalid-claims');
      }

      const kid = protectedHeader.kid;
      const expectedIssuer = `https://securetoken.google.com/${projectId}`;
      const nowMs = clock();
      const nowSeconds = Math.floor(nowMs / 1000);

      // 2. Cryptographic signature verification + standard JOSE claim checks
      let payload: Record<string, unknown>;
      try {
        const verified = await jwtVerify(
          token,
          async (header, jwsInput) => resolveKeyForKid(kid, header, jwsInput),
          {
            algorithms: ['RS256'],
            issuer: expectedIssuer,
            audience: projectId,
            currentDate: new Date(nowMs),
            clockTolerance: rawTolerance,
            requiredClaims: [
              'iss',
              'aud',
              'exp',
              'iat',
              'auth_time',
              'sub',
              'email',
              'email_verified',
              'firebase',
            ],
          },
        );
        payload = verified.payload as Record<string, unknown>;
      } catch (error) {
        if (
          error instanceof InvalidTokenError ||
          error instanceof TokenVerifierInfrastructureError
        ) {
          throw error;
        }
        if (error instanceof errors.JWTExpired) {
          throw new InvalidTokenError('Firebase ID token has expired', 'expired');
        }
        if (error instanceof errors.JWSInvalid || error instanceof errors.JWTInvalid) {
          throw new InvalidTokenError('Malformed JWT or JWS structure', 'malformed');
        }
        if (
          error instanceof errors.JWSSignatureVerificationFailed ||
          error instanceof errors.JWKSNoMatchingKey ||
          error instanceof errors.JWTClaimValidationFailed ||
          error instanceof errors.JOSENotSupported
        ) {
          throw new InvalidTokenError('Firebase ID token verification failed', 'invalid-claims');
        }
        if (error instanceof errors.JOSEError) {
          throw new InvalidTokenError('JOSE token validation failed', 'invalid-claims');
        }
        throw new TokenVerifierInfrastructureError('Unexpected token verification infrastructure error');
      }

      // 3. Explicit defense-in-depth validation of all 8 top-level claims + 1 nested field
      // Check 3: iss
      if (payload.iss !== expectedIssuer) {
        throw new InvalidTokenError('Invalid JWT issuer (iss)', 'invalid-claims');
      }

      // Check 4: aud (must be the exact string projectId, not an array)
      if (typeof payload.aud !== 'string' || payload.aud !== projectId) {
        throw new InvalidTokenError('Invalid JWT audience (aud)', 'invalid-claims');
      }

      // Check 5: exp (integer UNIX timestamp in the future within clockTolerance)
      if (
        typeof payload.exp !== 'number' ||
        !Number.isInteger(payload.exp) ||
        payload.exp <= nowSeconds - rawTolerance
      ) {
        throw new InvalidTokenError('Expired or invalid JWT exp claim', 'expired');
      }

      // Check 6: iat (integer UNIX timestamp in the past within clockTolerance)
      if (
        typeof payload.iat !== 'number' ||
        !Number.isInteger(payload.iat) ||
        payload.iat <= 0 ||
        payload.iat > nowSeconds + rawTolerance
      ) {
        throw new InvalidTokenError('Invalid or future JWT iat claim', 'invalid-claims');
      }

      // Check 7: auth_time (positive integer UNIX timestamp in the past and <= iat + tolerance)
      if (
        typeof payload.auth_time !== 'number' ||
        !Number.isInteger(payload.auth_time) ||
        payload.auth_time <= 0 ||
        payload.auth_time > nowSeconds + rawTolerance ||
        payload.auth_time > payload.iat + rawTolerance
      ) {
        throw new InvalidTokenError('Invalid or future JWT auth_time claim', 'invalid-claims');
      }

      // Check 8: sub (non-empty trimmed string <= 128 chars)
      if (
        typeof payload.sub !== 'string' ||
        payload.sub.trim().length === 0 ||
        payload.sub !== payload.sub.trim() ||
        payload.sub.length > 128
      ) {
        throw new InvalidTokenError('Invalid JWT sub claim', 'invalid-claims');
      }

      // Check 9: email & email_verified (Atomic Verified Email Identity Check)
      if (payload.email_verified !== true) {
        throw new InvalidTokenError('Firebase token email_verified must be true', 'unverified-email');
      }

      if (typeof payload.email !== 'string') {
        throw new InvalidTokenError('Firebase token email claim must be a string', 'invalid-claims');
      }

      const normalizedEmail = normalizeEmail(payload.email);
      if (!isValidEmail(normalizedEmail)) {
        throw new InvalidTokenError('Firebase token email claim is malformed', 'invalid-claims');
      }

      // Check 10: Nested field firebase.sign_in_provider === 'google.com'
      const firebaseClaim = payload.firebase;
      if (
        !firebaseClaim ||
        typeof firebaseClaim !== 'object' ||
        Array.isArray(firebaseClaim)
      ) {
        throw new InvalidTokenError('Missing JWT firebase object claim', 'invalid-provider');
      }

      const signInProvider = (firebaseClaim as Record<string, unknown>).sign_in_provider;
      if (signInProvider !== 'google.com') {
        throw new InvalidTokenError(
          'Firebase token sign_in_provider must be google.com',
          'invalid-provider',
        );
      }

      return {
        uid: payload.sub,
        email: normalizedEmail,
        emailVerified: true,
        authTime: payload.auth_time,
      };
    },
  };
}
