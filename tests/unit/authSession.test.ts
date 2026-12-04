import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createAuthSessionHandler,
  extractBearerToken,
  InvalidTokenError,
  type AccountStateReader,
  type AccountStateRecord,
  type SessionUserProfile,
  type TokenVerifier,
  type VerifiedTokenIdentity,
} from '../../worker/authSession';

function createSampleProfile(
  overrides?: Partial<SessionUserProfile>,
): SessionUserProfile {
  return {
    id: 'usr-sv01',
    email: 'sv01@example.test',
    displayName: 'Nguyễn Thảo Linh',
    studentCode: 'YK24001',
    role: 'student',
    accessStatus: 'active',
    classIds: ['cls-yk24a'],
    ...overrides,
  };
}

test('extractBearerToken validates Bearer syntax strictly', () => {
  assert.equal(extractBearerToken(null), null);
  assert.equal(extractBearerToken(''), null);
  assert.equal(extractBearerToken('Basic abc123'), null);
  assert.equal(extractBearerToken('Bearer'), null);
  assert.equal(extractBearerToken('Bearer   '), null);
  assert.equal(extractBearerToken('Bearer token-one extra'), null);
  assert.equal(extractBearerToken('Bearer valid.jwt.token'), 'valid.jwt.token');
  assert.equal(extractBearerToken('bearer valid.jwt.token'), 'valid.jwt.token');
});

test('Missing or malformed Authorization header returns 401 and never invokes verifier or account reader', async () => {
  let verifierCalled = false;
  let readerCalled = false;

  const handler = createAuthSessionHandler({
    tokenVerifier: {
      async verifyIdToken() {
        verifierCalled = true;
        throw new Error('should not run');
      },
    },
    accountStateReader: {
      async findByIdentity() {
        readerCalled = true;
        return { status: 'unregistered', user: null };
      },
    },
  });

  const headerCases: HeadersInit[] = [
    {},
    { authorization: '' },
    { authorization: 'Basic dXNlcjpwYXNz' },
    { authorization: 'Bearer ' },
    { authorization: 'Bearer token-1 token-2' },
  ];

  for (const headers of headerCases) {
    const res = await handler(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers,
      }),
    );

    assert.equal(verifierCalled, false);
    assert.equal(readerCalled, false);
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.headers.get('www-authenticate'), 'Bearer');
    assert.match(res.headers.get('content-type') ?? '', /^application\/json\b/i);
    assert.deepEqual(await res.json(), { error: 'Unauthorized' });
  }
});

test('Invalid or rejected bearer token returns 401 and does not read account state', async () => {
  let readerCalled = false;

  const invalidTokenVerifier: TokenVerifier = {
    async verifyIdToken() {
      throw new InvalidTokenError('token expired');
    },
  };

  const unverifiedIdentityVerifier: TokenVerifier = {
    async verifyIdToken() {
      return {
        uid: 'uid-1',
        email: 'sv01@example.test',
        emailVerified: false as unknown as true,
        authTime: 1700000000,
      };
    },
  };

  const accountStateReader: AccountStateReader = {
    async findByIdentity() {
      readerCalled = true;
      return { status: 'active', user: createSampleProfile() };
    },
  };

  for (const tokenVerifier of [invalidTokenVerifier, unverifiedIdentityVerifier]) {
    const handler = createAuthSessionHandler({ tokenVerifier, accountStateReader });
    const res = await handler(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: 'Bearer bad.jwt.secret-value' },
      }),
    );

    assert.equal(readerCalled, false);
    assert.equal(res.status, 401);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    const text = await res.text();
    assert.equal(text.includes('bad.jwt.secret-value'), false);
    assert.equal(text.includes('token expired'), false);
    assert.deepEqual(JSON.parse(text), { error: 'Unauthorized' });
  }
});

test('Valid verified identity resolves active, pending, blocked, and unregistered with Cache-Control: no-store', async () => {
  const identity: VerifiedTokenIdentity = {
    uid: 'firebase-uid-123',
    email: '  SV01@Example.Test ',
    emailVerified: true,
    authTime: 1700000000,
  };

  const cases: Array<{
    record: AccountStateRecord;
    expectedStatus: AccountStateRecord['status'];
    expectUser: boolean;
  }> = [
    {
      record: { status: 'active', user: createSampleProfile({ accessStatus: 'active' }) },
      expectedStatus: 'active',
      expectUser: true,
    },
    {
      record: {
        status: 'pending',
        user: createSampleProfile({ id: 'usr-sv03', email: 'sv03@example.test', accessStatus: 'pending' }),
      },
      expectedStatus: 'pending',
      expectUser: true,
    },
    {
      record: {
        status: 'blocked',
        user: createSampleProfile({ id: 'usr-sv04', email: 'sv04@example.test', accessStatus: 'blocked' }),
      },
      expectedStatus: 'blocked',
      expectUser: true,
    },
    {
      record: { status: 'unregistered', user: null },
      expectedStatus: 'unregistered',
      expectUser: false,
    },
  ];

  for (const item of cases) {
    let receivedIdentity: VerifiedTokenIdentity | null = null;
    const handler = createAuthSessionHandler({
      tokenVerifier: {
        async verifyIdToken(token) {
          assert.equal(token, 'valid.firebase.jwt');
          return identity;
        },
      },
      accountStateReader: {
        async findByIdentity(id) {
          receivedIdentity = id;
          return item.record;
        },
      },
    });

    const res = await handler(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: 'Bearer valid.firebase.jwt' },
      }),
    );

    assert.equal(res.status, 200);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('content-type') ?? '', /^application\/json\b/i);
    assert.deepEqual(receivedIdentity, identity);

    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.email, 'sv01@example.test');
    assert.equal(body.status, item.expectedStatus);
    if (item.expectUser) {
      assert.deepEqual(body.user, item.record.user);
    } else {
      assert.equal(body.user, null);
    }
  }
});

test('Internal verifier or reader failures return generic 500 JSON without leaking token, env, or error details', async () => {
  const secretToken = 'eyJ.sensitive.jwt-payload-secret';
  const internalLeakMsg = `DB connection failed env.D1_SECRET=super-secret token=${secretToken}`;

  const verifierFailureHandler = createAuthSessionHandler({
    tokenVerifier: {
      async verifyIdToken() {
        throw new Error(internalLeakMsg);
      },
    },
    accountStateReader: {
      async findByIdentity() {
        throw new Error('should not be called');
      },
    },
  });

  const readerFailureHandler = createAuthSessionHandler({
    tokenVerifier: {
      async verifyIdToken() {
        return {
          uid: 'uid-1',
          email: 'sv01@example.test',
          emailVerified: true,
          authTime: 1700000000,
        };
      },
    },
    accountStateReader: {
      async findByIdentity() {
        throw new Error(internalLeakMsg);
      },
    },
  });

  for (const handler of [verifierFailureHandler, readerFailureHandler]) {
    const res = await handler(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: `Bearer ${secretToken}` },
      }),
    );

    assert.equal(res.status, 500);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('content-type') ?? '', /^application\/json\b/i);
    const raw = await res.text();
    assert.equal(raw.includes(secretToken), false);
    assert.equal(raw.includes('super-secret'), false);
    assert.equal(raw.includes('D1_SECRET'), false);
    assert.equal(raw.includes('DB connection failed'), false);
    assert.deepEqual(JSON.parse(raw), { error: 'Internal Server Error' });
  }
});

test('Non-GET method on session handler returns 405 JSON with Cache-Control: no-store', async () => {
  const handler = createAuthSessionHandler({
    tokenVerifier: {
      async verifyIdToken() {
        throw new Error('should not be called');
      },
    },
    accountStateReader: {
      async findByIdentity() {
        return { status: 'unregistered', user: null };
      },
    },
  });

  const res = await handler(
    new Request('http://localhost:8787/api/auth/session', { method: 'POST' }),
  );
  assert.equal(res.status, 405);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('allow'), 'GET, HEAD');
  assert.deepEqual(await res.json(), { error: 'Method Not Allowed' });
});
