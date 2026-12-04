import { createD1AccountStateReader } from './auth/d1AccountStateReader';
import type { D1DatabaseLike } from './auth/d1Types';
import { createFirebaseTokenVerifier } from './auth/firebaseTokenVerifier';
import {
  createOwnerBootstrapHandler,
  type OwnerBootstrapHandlerDependencies,
} from './auth/ownerBootstrap';
import { createAuthSessionHandler, TokenVerifierInfrastructureError, type AuthSessionDependencies, type TokenVerifier } from './authSession';
import { dispatchBusinessApiRoute } from './api/businessRoutes';

export interface AssetsBinding {
  fetch(input: RequestInfo | URL, init?: RequestInit): Promise<Response>;
}

export interface WorkerEnv {
  ASSETS?: AssetsBinding;
  DB?: D1DatabaseLike;
  FIREBASE_PROJECT_ID?: string;
  INITIAL_OWNER_EMAIL?: string;
}

const JSON_HEADERS: Record<string, string> = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store',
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
    Partial<OwnerBootstrapHandlerDependencies>,
): Promise<Response> {
  const { pathname, searchParams } = new URL(request.url);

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
    const handleAuthSession = buildRuntimeAuthSessionHandler(env, authDepsOverride);
    return handleAuthSession(request);
  }

  if (pathname === '/api/auth/bootstrap-owner') {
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
