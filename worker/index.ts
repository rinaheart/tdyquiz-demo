import { createD1AccountStateReader } from './auth/d1AccountStateReader';
import type { D1DatabaseLike } from './auth/d1Types';
import { createFirebaseTokenVerifier } from './auth/firebaseTokenVerifier';
import {
  createOwnerBootstrapHandler,
  type OwnerBootstrapHandlerDependencies,
} from './auth/ownerBootstrap';
import { createAuthSessionHandler, TokenVerifierInfrastructureError, type AuthSessionDependencies, type TokenVerifier } from './authSession';
import { dispatchBusinessApiRoute } from './api/businessRoutes';
import { apiErrorResponse } from './api/httpError';
import {
  enforceRateLimit,
  resolveClientIpKey,
  type RateLimitBinding,
  type RateLimitBindings,
} from './api/rateLimit';
import { enforceRequestBodyByteLimit } from './api/requestBody';

export type { RateLimitBinding, RateLimitBindings };

export interface AssetsBinding {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface WorkerEnv extends RateLimitBindings {
  ASSETS?: AssetsBinding;
  DB?: D1DatabaseLike;
  FIREBASE_PROJECT_ID?: string;
  INITIAL_OWNER_EMAIL?: string;
}

const JSON_HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'strict-origin-when-cross-origin',
};

// Isolate-scoped verifier cache keyed by trimmed FIREBASE_PROJECT_ID so JWKS
// public keys are reused across requests within the same Cloudflare Worker isolate.
const isolateVerifierCache = new Map<string, TokenVerifier>();

function getOrCreateIsolateTokenVerifier(projectId: string | undefined): TokenVerifier {
  const trimmed = typeof projectId === 'string' ? projectId.trim() : '';
  if (trimmed.length === 0 || /[\s/]/.test(trimmed)) {
    return {
      async verifyIdToken() {
        console.error('[worker] AUTH_CONFIG_MISSING_FIREBASE_PROJECT_ID');
        throw new TokenVerifierInfrastructureError('Missing valid runtime auth configuration');
      },
    };
  }

  let verifier = isolateVerifierCache.get(trimmed);
  if (!verifier) {
    verifier = createFirebaseTokenVerifier({
      firebaseProjectId: trimmed,
    });
    isolateVerifierCache.set(trimmed, verifier);
  }
  return verifier;
}

function createUnconfiguredD1Proxy(): D1DatabaseLike {
  const fail = (): never => {
    console.error('[worker] AUTH_CONFIG_MISSING_D1_BINDING');
    throw new Error('D1 binding is not configured');
  };

  return {
    prepare(): never {
      return fail();
    },
    async batch(): Promise<never> {
      return fail();
    },
  };
}

function buildRuntimeAuthSessionHandler(
  env?: WorkerEnv,
  depsOverride?: Partial<AuthSessionDependencies>,
) {
  const tokenVerifier: TokenVerifier =
    depsOverride?.tokenVerifier ?? getOrCreateIsolateTokenVerifier(env?.FIREBASE_PROJECT_ID);

  // Pure read-only AccountStateReader: never passes INITIAL_OWNER_EMAIL or triggers writes
  const accountStateReader =
    depsOverride?.accountStateReader ??
    (env?.DB
      ? createD1AccountStateReader(env.DB)
      : {
          async findByIdentity() {
            console.error('[worker] AUTH_CONFIG_MISSING_D1_BINDING');
            throw new Error('D1 binding is not configured');
          },
        });

  return createAuthSessionHandler({
    tokenVerifier,
    accountStateReader,
  });
}

function buildRuntimeOwnerBootstrapHandler(
  env?: WorkerEnv,
  depsOverride?: Partial<OwnerBootstrapHandlerDependencies>,
) {
  const tokenVerifier: TokenVerifier =
    depsOverride?.tokenVerifier ?? getOrCreateIsolateTokenVerifier(env?.FIREBASE_PROJECT_ID);

  const db: D1DatabaseLike = depsOverride?.db ?? env?.DB ?? createUnconfiguredD1Proxy();

  const initialOwnerEmail =
    depsOverride && 'initialOwnerEmail' in depsOverride
      ? depsOverride.initialOwnerEmail
      : env?.INITIAL_OWNER_EMAIL;

  return createOwnerBootstrapHandler({
    tokenVerifier,
    db,
    initialOwnerEmail,
    nowIso: depsOverride?.nowIso,
    idGenerator: depsOverride?.idGenerator,
  });
}

function jsonResponse(
  body: unknown,
  status: number,
  extraHeaders?: Record<string, string>,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...JSON_HEADERS,
      ...extraHeaders,
    },
  });
}

export function isApiPath(pathname: string): boolean {
  return pathname === '/api' || pathname.startsWith('/api/');
}

export async function handleApiRequest(
  request: Request,
  env?: WorkerEnv,
  authDepsOverride?: Partial<AuthSessionDependencies> &
    Partial<OwnerBootstrapHandlerDependencies> & {
      rateLimits?: RateLimitBindings;
    },
): Promise<Response> {
  const { pathname, searchParams } = new URL(request.url);
  const rateLimits: RateLimitBindings = {
    RL_AUTH: authDepsOverride?.rateLimits?.RL_AUTH ?? env?.RL_AUTH,
    RL_ACCESS_REQUESTS:
      authDepsOverride?.rateLimits?.RL_ACCESS_REQUESTS ?? env?.RL_ACCESS_REQUESTS,
    RL_TEACHER_ADMIN:
      authDepsOverride?.rateLimits?.RL_TEACHER_ADMIN ?? env?.RL_TEACHER_ADMIN,
    RL_QUESTION_IMPORT:
      authDepsOverride?.rateLimits?.RL_QUESTION_IMPORT ?? env?.RL_QUESTION_IMPORT,
    RL_ATTEMPTS: authDepsOverride?.rateLimits?.RL_ATTEMPTS ?? env?.RL_ATTEMPTS,
  };

  if (pathname === '/api/health') {
    if (request.method === 'GET' || request.method === 'HEAD') {
      return new Response(
        request.method === 'HEAD' ? null : JSON.stringify({ ok: true }),
        {
          status: 200,
          headers: JSON_HEADERS,
        },
      );
    }

    return jsonResponse({ error: 'Method Not Allowed' }, 405, {
      allow: 'GET, HEAD',
    });
  }

  if (pathname === '/api/auth/session') {
    try {
      await enforceRateLimit(
        rateLimits.RL_AUTH,
        `auth-session:${resolveClientIpKey(request)}`,
      );
    } catch (err) {
      return apiErrorResponse(err);
    }
    const handleAuthSession = buildRuntimeAuthSessionHandler(env, authDepsOverride);
    return handleAuthSession(request);
  }

  if (pathname === '/api/auth/bootstrap-owner') {
    if (request.method === 'POST') {
      try {
        await enforceRateLimit(
          rateLimits.RL_AUTH,
          `auth-bootstrap:${resolveClientIpKey(request)}`,
        );
        if (request.body) {
          await enforceRequestBodyByteLimit(request);
        }
      } catch (err) {
        return apiErrorResponse(err);
      }
    }
    const handleOwnerBootstrap = buildRuntimeOwnerBootstrapHandler(env, authDepsOverride);
    return handleOwnerBootstrap(request);
  }

  const businessResponse = await dispatchBusinessApiRoute({
    request,
    pathname,
    searchParams,
    db: authDepsOverride?.db ?? env?.DB,
    tokenVerifier:
      authDepsOverride?.tokenVerifier ??
      getOrCreateIsolateTokenVerifier(env?.FIREBASE_PROJECT_ID),
    firebaseProjectId: env?.FIREBASE_PROJECT_ID,
    initialOwnerEmail:
      authDepsOverride && 'initialOwnerEmail' in authDepsOverride
        ? (authDepsOverride.initialOwnerEmail ?? undefined)
        : env?.INITIAL_OWNER_EMAIL,
    rateLimits,
  });

  if (businessResponse) {
    return businessResponse;
  }

  return jsonResponse({ error: 'Not Found' }, 404);
}

const worker = {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    const { pathname } = new URL(request.url);

    if (isApiPath(pathname)) {
      return handleApiRequest(request, env);
    }

    if (env.ASSETS) {
      return env.ASSETS.fetch(request);
    }

    return jsonResponse({ error: 'Static assets binding is unavailable' }, 500);
  },
};

export default worker;
