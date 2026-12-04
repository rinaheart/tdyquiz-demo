import type {
  AccessStatus,
  AuthResolutionStatus,
  UserRole,
} from '../src/types/domain';

export type SessionSystemRole = UserRole | 'owner';

export interface VerifiedTokenIdentity {
  uid: string;
  email: string;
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

export interface AuthSessionResponseBody {
  email: string;
  status: AuthResolutionStatus;
  user: SessionUserProfile | null;
}

export interface TokenVerifier {
  verifyIdToken(token: string): Promise<VerifiedTokenIdentity>;
}

export interface AccountStateReader {
  findByIdentity(identity: VerifiedTokenIdentity): Promise<AccountStateRecord>;
}

export interface AuthSessionDependencies {
  tokenVerifier: TokenVerifier;
  accountStateReader: AccountStateReader;
}

export class InvalidTokenError extends Error {
  constructor(message = 'Invalid bearer credential') {
    super(message);
    this.name = 'InvalidTokenError';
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

function isValidVerifiedIdentity(identity: VerifiedTokenIdentity | null | undefined): boolean {
  if (!identity) {
    return false;
  }

  return (
    typeof identity.uid === 'string' &&
    identity.uid.trim().length > 0 &&
    typeof identity.email === 'string' &&
    identity.email.trim().length > 0 &&
    identity.emailVerified === true &&
    typeof identity.authTime === 'number' &&
    Number.isFinite(identity.authTime) &&
    identity.authTime > 0
  );
}

function isValidResolutionStatus(status: unknown): status is AuthResolutionStatus {
  return (
    status === 'active' ||
    status === 'pending' ||
    status === 'blocked' ||
    status === 'unregistered'
  );
}

export function createAuthSessionHandler(deps: AuthSessionDependencies) {
  return async function handleGetAuthSession(request: Request): Promise<Response> {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return jsonSessionResponse({ error: 'Method Not Allowed' }, 405, {
        allow: 'GET, HEAD',
      });
    }

    const token = extractBearerToken(request.headers.get('authorization'));
    if (!token) {
      return unauthorizedResponse();
    }

    let identity: VerifiedTokenIdentity;
    try {
      identity = await deps.tokenVerifier.verifyIdToken(token);
    } catch (error) {
      if (error instanceof InvalidTokenError) {
        return unauthorizedResponse();
      }
      return jsonSessionResponse({ error: 'Internal Server Error' }, 500);
    }

    if (!isValidVerifiedIdentity(identity)) {
      return unauthorizedResponse();
    }

    let accountState: AccountStateRecord;
    try {
      accountState = await deps.accountStateReader.findByIdentity(identity);
    } catch {
      return jsonSessionResponse({ error: 'Internal Server Error' }, 500);
    }

    if (!accountState || !isValidResolutionStatus(accountState.status)) {
      return jsonSessionResponse({ error: 'Internal Server Error' }, 500);
    }

    if (accountState.status === 'active' && !accountState.user) {
      return jsonSessionResponse({ error: 'Internal Server Error' }, 500);
    }

    const normalizedEmail = identity.email.trim().toLowerCase();
    const payload: AuthSessionResponseBody = {
      email: normalizedEmail,
      status: accountState.status,
      user: accountState.status === 'unregistered' ? null : (accountState.user ?? null),
    };

    if (request.method === 'HEAD') {
      return new Response(null, {
        status: 200,
        headers: SESSION_HEADERS,
      });
    }

    return jsonSessionResponse(payload, 200);
  };
}
