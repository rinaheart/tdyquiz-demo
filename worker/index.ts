import { createD1AccountStateReader } from './auth/d1AccountStateReader';
import type { D1DatabaseLike } from './auth/d1Types';
import { createFirebaseTokenVerifier } from './auth/firebaseTokenVerifier';
import {
  createOwnerBootstrapHandler,
  type OwnerBootstrapHandlerDependencies,
} from './auth/ownerBootstrap';
import {
  createAuthSessionHandler,
  TokenVerifierInfrastructureError,
  type AccountStateReader,
  type AuthSessionDependencies,
  type TokenVerifier,
} from './authSession';
import { dispatchBusinessApiRoute } from './api/businessRoutes';
import {
  createMissingRequiredRateLimitBinding,
  type RateLimitBinding,
  type RateLimitBindings,
} from './api/rateLimit';

export interface AssetsFetcher {
  fetch(request: Request): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS?: AssetsFetcher;
  DB?: D1DatabaseLike;
  FIREBASE_PROJECT_ID?: string;
  INITIAL_OWNER_EMAIL?: string;
  /**
   * When set to `'true'` (configured in `wrangler.production.jsonc` and `wrangler.staging.jsonc`),
   * any missing required Cloudflare `[[ratelimits]]` binding fails closed with HTTP 503.
   */
  REQUIRE_RATE_LIMITS?: string;
  RL_AUTH?: RateLimitBinding;
  RL_ACCESS_REQUESTS?: RateLimitBinding;
  RL_TEACHER_ADMIN?: RateLimitBinding;
  RL_QUESTION_IMPORT?: RateLimitBinding;
  RL_ATTEMPTS?: RateLimitBinding;
}

export interface HandleApiRequestOptions {
  authSession?: Partial<AuthSessionDependencies>;
  ownerBootstrap?: Partial<OwnerBootstrapHandlerDependencies>;
  tokenVerifier?: TokenVerifier;
  accountStateReader?: AccountStateReader;
  db?: D1DatabaseLike;
  initialOwnerEmail?: string;
  rateLimits?: RateLimitBindings;
  requireRateLimits?: boolean;
}

const API_SECURITY_HEADERS: Readonly<Record<string, string>> = {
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
      ...API_SECURITY_HEADERS,
      ...extraHeaders,
    },
  });
}

export function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/');
}

const verifierCache = new Map<string, TokenVerifier>();

function resolveTokenVerifier(
  env?: WorkerEnv,
  options?: HandleApiRequestOptions,
): TokenVerifier {
  if (options?.tokenVerifier) {
    return options.tokenVerifier;
  }
  const projectId = env?.FIREBASE_PROJECT_ID?.trim() ?? '';
  if (!projectId) {
    return {
      async verifyIdToken() {
        throw new TokenVerifierInfrastructureError(
          'Missing FIREBASE_PROJECT_ID in Worker environment',
        );
      },
    };
  }

  let cached = verifierCache.get(projectId);
  if (!cached) {
    cached = createFirebaseTokenVerifier({ firebaseProjectId: projectId });
    verifierCache.set(projectId, cached);
  }
  return cached;
}

export function isRateLimitBindingRequired(
  env?: WorkerEnv,
  options?: HandleApiRequestOptions,
): boolean {
  if (typeof options?.requireRateLimits === 'boolean') {
    return options.requireRateLimits;
  }
  return env?.REQUIRE_RATE_LIMITS?.trim().toLowerCase() === 'true';
}

function resolveRateLimitBindings(
  env?: WorkerEnv,
  options?: HandleApiRequestOptions,
): RateLimitBindings {
  const requireBindings = isRateLimitBindingRequired(env, options);
  const pickBinding = (
    name: keyof RateLimitBindings,
    candidate: RateLimitBinding | undefined,
  ): RateLimitBinding | undefined => {
    if (candidate) {
      return candidate;
    }
    if (requireBindings) {
      return createMissingRequiredRateLimitBinding(name);
    }
    return undefined;
  };

  return {
    RL_AUTH: pickBinding('RL_AUTH', options?.rateLimits?.RL_AUTH ?? env?.RL_AUTH),
    RL_ACCESS_REQUESTS: pickBinding(
      'RL_ACCESS_REQUESTS',
      options?.rateLimits?.RL_ACCESS_REQUESTS ?? env?.RL_ACCESS_REQUESTS,
    ),
    RL_TEACHER_ADMIN: pickBinding(
      'RL_TEACHER_ADMIN',
      options?.rateLimits?.RL_TEACHER_ADMIN ?? env?.RL_TEACHER_ADMIN,
    ),
    RL_QUESTION_IMPORT: pickBinding(
      'RL_QUESTION_IMPORT',
      options?.rateLimits?.RL_QUESTION_IMPORT ?? env?.RL_QUESTION_IMPORT,
    ),
    RL_ATTEMPTS: pickBinding(
      'RL_ATTEMPTS',
      options?.rateLimits?.RL_ATTEMPTS ?? env?.RL_ATTEMPTS,
    ),
  };
}

function resolveAuthSessionHandler(
  env?: WorkerEnv,
  options?: HandleApiRequestOptions,
) {
  const tokenVerifier =
    options?.authSession?.tokenVerifier ?? resolveTokenVerifier(env, options);
  const db = options?.db ?? env?.DB;
  const accountStateReader =
    options?.authSession?.accountStateReader ??
    options?.accountStateReader ??
    (db ? createD1AccountStateReader(db) : null);

  if (!accountStateReader) {
    return null;
  }

  const rateLimits = resolveRateLimitBindings(env, options);
  const requireBinding = isRateLimitBindingRequired(env, options);

  return createAuthSessionHandler({
    tokenVerifier,
    accountStateReader,
    rateLimit: {
      binding: rateLimits.RL_AUTH,
      requireBinding,
    },
  });
}

function resolveOwnerBootstrapHandler(
  env?: WorkerEnv,
  options?: HandleApiRequestOptions,
) {
  const tokenVerifier =
    options?.ownerBootstrap?.tokenVerifier ?? resolveTokenVerifier(env, options);
  const db = options?.ownerBootstrap?.db ?? options?.db ?? env?.DB;
  if (!db) {
    return null;
  }

  const initialOwnerEmail =
    options?.ownerBootstrap && 'initialOwnerEmail' in options.ownerBootstrap
      ? options.ownerBootstrap.initialOwnerEmail
      : options && 'initialOwnerEmail' in options
        ? options.initialOwnerEmail
        : env?.INITIAL_OWNER_EMAIL;

  const rateLimits = resolveRateLimitBindings(env, options);
  const requireBinding = isRateLimitBindingRequired(env, options);

  return createOwnerBootstrapHandler({
    tokenVerifier,
    db,
    initialOwnerEmail,
    rateLimit: {
      binding: rateLimits.RL_AUTH,
      requireBinding,
    },
    nowIso: options?.ownerBootstrap?.nowIso,
    idGenerator: options?.ownerBootstrap?.idGenerator,
  });
}

export async function handleApiRequest(
  request: Request,
  env?: WorkerEnv,
  options?: HandleApiRequestOptions,
): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname.replace(/\/+$/, '') || '/';

  // 1. Health check endpoint
  if (pathname === '/api/health') {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return jsonResponse(
        405,
        { error: 'Method Not Allowed' },
        { allow: 'GET, HEAD' },
      );
    }

    if (request.method === 'HEAD') {
      return new Response(null, {
        status: 200,
        headers: API_SECURITY_HEADERS,
      });
    }

    return jsonResponse(200, { ok: true });
  }

  // 2. Auth Session endpoint (100% read-only on GET, NAT-safe two-tier RL_AUTH inside handler)
  if (pathname === '/api/auth/session') {
    const handleAuthSession = resolveAuthSessionHandler(env, options);
    if (!handleAuthSession) {
      if (request.method !== 'GET') {
        return jsonResponse(
          405,
          { error: 'Method Not Allowed' },
          { allow: 'GET' },
        );
      }
      if (!request.headers.get('authorization')) {
        return jsonResponse(
          401,
          { error: 'Unauthorized' },
          { 'www-authenticate': 'Bearer' },
        );
      }
      console.error('[worker] Missing D1 binding for /api/auth/session');
      return jsonResponse(500, { error: 'Internal Server Error' });
    }
    return handleAuthSession(request);
  }

  // 3. One-time Owner Bootstrap endpoint (POST only, 128 KiB limit + confirmBootstrap:true + two-tier RL_AUTH inside handler)
  if (pathname === '/api/auth/bootstrap-owner') {
    const handleOwnerBootstrap = resolveOwnerBootstrapHandler(env, options);
    if (!handleOwnerBootstrap) {
      if (request.method !== 'POST') {
        return jsonResponse(
          405,
          { error: 'Method Not Allowed' },
          { allow: 'POST' },
        );
      }
      if (!request.headers.get('authorization')) {
        return jsonResponse(
          401,
          { error: 'Unauthorized' },
          { 'www-authenticate': 'Bearer' },
        );
      }
      console.error('[worker] Missing D1 binding for /api/auth/bootstrap-owner');
      return jsonResponse(500, { error: 'Internal Server Error' });
    }
    return handleOwnerBootstrap(request);
  }

  // 4. Readiness & Slices 1B..8 Business API routes
  const businessResponse = await dispatchBusinessApiRoute({
    request,
    pathname,
    searchParams: url.searchParams,
    db: options?.db ?? env?.DB,
    tokenVerifier: resolveTokenVerifier(env, options),
    firebaseProjectId: env?.FIREBASE_PROJECT_ID,
    initialOwnerEmail:
      options && 'initialOwnerEmail' in options
        ? options.initialOwnerEmail
        : env?.INITIAL_OWNER_EMAIL,
    rateLimits: resolveRateLimitBindings(env, options),
  });
  if (businessResponse) {
    return businessResponse;
  }

  // 5. All other /api/* paths return clean JSON 404 (never HTML SPA fallback)
  return jsonResponse(404, { error: 'Not Found' });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const url = new URL(request.url);

    if (isApiPath(url.pathname)) {
      return handleApiRequest(request, env);
    }

    if (env.ASSETS && typeof env.ASSETS.fetch === 'function') {
      return env.ASSETS.fetch(request);
    }

    return jsonResponse(404, { error: 'Not Found' });
  },
};
