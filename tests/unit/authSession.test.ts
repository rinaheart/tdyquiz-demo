import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createAuthSessionHandler,
  extractBearerToken,
  InvalidTokenError,
  TokenVerifierInfrastructureError,
  type AccountStateReader,
  type AccountStateRecord,
  type InvalidTokenErrorReason,
  type NormalizedTokenIdentity,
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

test('Invalid, expired, revoked, or malformed-identity tokens return 401 without calling reader or leaking token/reason', async () => {
  let readerCalled = false;

  const invalidReasons: InvalidTokenErrorReason[] = [
    'malformed',
    'expired',
    'revoked',
    'invalid-claims',
    'unverified-email',
    'invalid-provider',
  ];

  const verifiers: TokenVerifier[] = [
    ...invalidReasons.map((reason) => ({
      async verifyIdToken() {
        throw new InvalidTokenError(`token failed: ${reason}`, reason);
      },
    })),
    {
      async verifyIdToken() {
        return {
          uid: 'uid-1',
          email: 'sv01@example.test',
          emailVerified: false as unknown as true,
          authTime: 1700000000,
        };
      },
    },
    {
      async verifyIdToken() {
        return {
          uid: 'uid-2',
          email: 'not-an-email',
          emailVerified: true,
          authTime: 1700000000,
        };
      },
    },
    {
      async verifyIdToken() {
        return {
          uid: '   ',
          email: 'sv01@example.test',
          emailVerified: true,
          authTime: 1700000000,
        };
      },
    },
  ];

  const accountStateReader: AccountStateReader = {
    async findByIdentity() {
      readerCalled = true;
      return { status: 'active', user: createSampleProfile() };
    },
  };

  for (const tokenVerifier of verifiers) {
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
    assert.equal(res.headers.get('www-authenticate'), 'Bearer');
    const text = await res.text();
    assert.equal(text.includes('bad.jwt.secret-value'), false);
    assert.equal(text.includes('token failed'), false);
    assert.deepEqual(JSON.parse(text), { error: 'Unauthorized' });
  }
});

test('Email normalization (uppercase and leading/trailing spaces) happens before AccountStateReader and ignores client-supplied email', async () => {
  const identityCases: Array<{
    label: string;
    tokenIdentity: VerifiedTokenIdentity;
    expectedNormalized: NormalizedTokenIdentity;
  }> = [
    {
      label: 'uppercase email',
      tokenIdentity: {
        uid: 'uid-sv01',
        email: 'SV01@EXAMPLE.TEST',
        emailVerified: true,
        authTime: 1700000100,
      },
      expectedNormalized: {
        firebaseUid: 'uid-sv01',
        normalizedEmail: 'sv01@example.test',
        emailVerified: true,
        authTime: 1700000100,
      },
    },
    {
      label: 'leading and trailing whitespace around mixed-case email and uid',
      tokenIdentity: {
        uid: '  uid-sv02  ',
        email: ' \tSv02.Student@Campus.Edu.VN \n ',
        emailVerified: true,
        authTime: 1700000200,
      },
      expectedNormalized: {
        firebaseUid: 'uid-sv02',
        normalizedEmail: 'sv02.student@campus.edu.vn',
        emailVerified: true,
        authTime: 1700000200,
      },
    },
  ];

  for (const testCase of identityCases) {
    let readerInput: NormalizedTokenIdentity | null = null;
    const handler = createAuthSessionHandler({
      tokenVerifier: {
        async verifyIdToken() {
          return testCase.tokenIdentity;
        },
      },
      accountStateReader: {
        async findByIdentity(identity) {
          readerInput = identity;
          return {
            status: 'active',
            user: createSampleProfile({
              id: `usr-${identity.firebaseUid}`,
              email: identity.normalizedEmail,
              accessStatus: 'active',
            }),
          };
        },
      },
    });

    const res = await handler(
      new Request(
        'http://localhost:8787/api/auth/session?email=attacker-owner@example.test',
        {
          method: 'GET',
          headers: {
            authorization: 'Bearer valid.firebase.jwt',
            'x-user-email': 'spoofed-teacher@example.test',
          },
        },
      ),
    );

    assert.equal(res.status, 200, testCase.label);
    assert.deepEqual(readerInput, testCase.expectedNormalized, testCase.label);
    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.email, testCase.expectedNormalized.normalizedEmail, testCase.label);
  }
});

test('Consistent per-user fixtures resolve active, pending, blocked, and unregistered (not found) cleanly', async () => {
  const cases: Array<{
    name: string;
    tokenIdentity: VerifiedTokenIdentity;
    expectedNormalized: NormalizedTokenIdentity;
    record: AccountStateRecord;
  }> = [
    {
      name: 'active student',
      tokenIdentity: {
        uid: 'uid-sv01',
        email: '  SV01@Example.Test ',
        emailVerified: true,
        authTime: 1700000001,
      },
      expectedNormalized: {
        firebaseUid: 'uid-sv01',
        normalizedEmail: 'sv01@example.test',
        emailVerified: true,
        authTime: 1700000001,
      },
      record: {
        status: 'active',
        user: createSampleProfile({
          id: 'usr-sv01',
          email: 'sv01@example.test',
          accessStatus: 'active',
        }),
      },
    },
    {
      name: 'pending student (matching sv03 identity)',
      tokenIdentity: {
        uid: 'uid-sv03',
        email: 'sv03@example.test',
        emailVerified: true,
        authTime: 1700000002,
      },
      expectedNormalized: {
        firebaseUid: 'uid-sv03',
        normalizedEmail: 'sv03@example.test',
        emailVerified: true,
        authTime: 1700000002,
      },
      record: {
        status: 'pending',
        user: createSampleProfile({
          id: 'usr-sv03',
          email: 'sv03@example.test',
          accessStatus: 'pending',
        }),
      },
    },
    {
      name: 'blocked student (matching sv04 identity)',
      tokenIdentity: {
        uid: 'uid-sv04',
        email: 'sv04@example.test',
        emailVerified: true,
        authTime: 1700000003,
      },
      expectedNormalized: {
        firebaseUid: 'uid-sv04',
        normalizedEmail: 'sv04@example.test',
        emailVerified: true,
        authTime: 1700000003,
      },
      record: {
        status: 'blocked',
        user: createSampleProfile({
          id: 'usr-sv04',
          email: 'sv04@example.test',
          accessStatus: 'blocked',
        }),
      },
    },
    {
      name: 'unregistered identity (not found in DB)',
      tokenIdentity: {
        uid: 'uid-new-student',
        email: 'New.Student@Gmail.Com',
        emailVerified: true,
        authTime: 1700000004,
      },
      expectedNormalized: {
        firebaseUid: 'uid-new-student',
        normalizedEmail: 'new.student@gmail.com',
        emailVerified: true,
        authTime: 1700000004,
      },
      record: {
        status: 'unregistered',
        user: null,
      },
    },
  ];

  for (const item of cases) {
    let receivedIdentity: NormalizedTokenIdentity | null = null;
    const handler = createAuthSessionHandler({
      tokenVerifier: {
        async verifyIdToken(token) {
          assert.equal(token, 'valid.firebase.jwt');
          return item.tokenIdentity;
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

    assert.equal(res.status, 200, item.name);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.match(res.headers.get('content-type') ?? '', /^application\/json\b/i);
    assert.deepEqual(receivedIdentity, item.expectedNormalized, item.name);

    const body = (await res.json()) as Record<string, unknown>;
    assert.equal(body.email, item.expectedNormalized.normalizedEmail, item.name);
    assert.equal(body.status, item.record.status, item.name);
    const expectedHttpUser =
      item.record.status === 'blocked' || item.record.status === 'unregistered'
        ? null
        : item.record.user;
    assert.deepEqual(body.user, expectedHttpUser, item.name);
  }
});

test('Prioritizes firebaseUid resolution when user profile email changed from previous Workspace email', async () => {
  const handler = createAuthSessionHandler({
    tokenVerifier: {
      async verifyIdToken() {
        return {
          uid: 'uid-renamed-user',
          email: 'New.Alias@Campus.Edu.VN',
          emailVerified: true,
          authTime: 1700000500,
        };
      },
    },
    accountStateReader: {
      async findByIdentity(identity) {
        assert.equal(identity.firebaseUid, 'uid-renamed-user');
        assert.equal(identity.normalizedEmail, 'new.alias@campus.edu.vn');
        return {
          status: 'active',
          user: createSampleProfile({
            id: 'usr-stable-uuid',
            email: 'old.alias@campus.edu.vn',
            accessStatus: 'active',
          }),
        };
      },
    },
  });

  const res = await handler(
    new Request('http://localhost:8787/api/auth/session', {
      method: 'GET',
      headers: { authorization: 'Bearer renamed.jwt' },
    }),
  );

  assert.equal(res.status, 200);
  const body = (await res.json()) as Record<string, unknown>;
  assert.equal(body.email, 'new.alias@campus.edu.vn');
  assert.equal(body.status, 'active');
  assert.equal((body.user as SessionUserProfile).id, 'usr-stable-uuid');
});

test('Inconsistent AccountStateReader records fail closed with generic 500 JSON', async () => {
  const inconsistentRecords: AccountStateRecord[] = [
    { status: 'active', user: null as unknown as SessionUserProfile },
    {
      status: 'unregistered',
      user: createSampleProfile() as unknown as null,
    },
    {
      status: 'active',
      user: createSampleProfile({ accessStatus: 'blocked' }),
    },
    {
      status: 'blocked',
      user: createSampleProfile({ accessStatus: 'active' }),
    },
    {
      status: 'active',
      user: createSampleProfile({ id: '' }),
    },
    {
      status: 'active',
      user: createSampleProfile({ role: 'superadmin' as SessionUserProfile['role'] }),
    },
  ];

  for (const badRecord of inconsistentRecords) {
    const handler = createAuthSessionHandler({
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
          return badRecord;
        },
      },
    });

    const res = await handler(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: 'Bearer valid.jwt' },
      }),
    );

    assert.equal(res.status, 500);
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await res.json(), { error: 'Internal Server Error' });
  }
});

test('Firebase/JWKS infrastructure errors and DB mapping errors return generic 500 JSON without leaking internals', async () => {
  const secretToken = 'eyJ.sensitive.jwt-payload-secret';
  const internalLeakMsg = `JWKS fetch timeout env.FIREBASE_PROJECT_ID=prod-secret token=${secretToken}`;

  const infraHandlers = [
    createAuthSessionHandler({
      tokenVerifier: {
        async verifyIdToken() {
          throw new TokenVerifierInfrastructureError(internalLeakMsg);
        },
      },
      accountStateReader: {
        async findByIdentity() {
          throw new Error('should not be called');
        },
      },
    }),
    createAuthSessionHandler({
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
    }),
    createAuthSessionHandler({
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
          throw new Error(`UQ_app_users_email conflict ${internalLeakMsg}`);
        },
      },
    }),
  ];

  for (const handler of infraHandlers) {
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
    assert.equal(raw.includes('prod-secret'), false);
    assert.equal(raw.includes('JWKS fetch timeout'), false);
    assert.equal(raw.includes('UQ_app_users_email'), false);
    assert.deepEqual(JSON.parse(raw), { error: 'Internal Server Error' });
  }
});

test('Non-GET methods (including HEAD and POST) return 405 JSON with Allow: GET and Cache-Control: no-store', async () => {
  let verifierCalled = false;
  let readerCalled = false;

  const handler = createAuthSessionHandler({
    tokenVerifier: {
      async verifyIdToken() {
        verifierCalled = true;
        throw new Error('should not be called');
      },
    },
    accountStateReader: {
      async findByIdentity() {
        readerCalled = true;
        return { status: 'unregistered', user: null };
      },
    },
  });

  for (const method of ['HEAD', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS']) {
    const res = await handler(
      new Request('http://localhost:8787/api/auth/session', {
        method,
        headers: { authorization: 'Bearer valid.jwt' },
      }),
    );
    assert.equal(verifierCalled, false, method);
    assert.equal(readerCalled, false, method);
    assert.equal(res.status, 405, method);
    assert.equal(res.headers.get('cache-control'), 'no-store', method);
    assert.equal(res.headers.get('allow'), 'GET', method);
    assert.deepEqual(await res.json(), { error: 'Method Not Allowed' });
  }
});

test('StaleAuthTimeError from AccountStateReader (auth_time < min_valid_auth_time) returns 401 Unauthorized instead of 500', async () => {
  const { StaleAuthTimeError } = await import('../../worker/authSession');
  const handler = createAuthSessionHandler({
    tokenVerifier: {
      async verifyIdToken() {
        return {
          uid: 'uid-sv01',
          email: 'sv01@example.test',
          emailVerified: true,
          authTime: 1_700_000_000,
        };
      },
    },
    accountStateReader: {
      async findByIdentity() {
        throw new StaleAuthTimeError('Token auth_time is older than min_valid_auth_time');
      },
    },
  });

  const res = await handler(
    new Request('http://localhost:8787/api/auth/session', {
      method: 'GET',
      headers: { authorization: 'Bearer stale.firebase.jwt' },
    }),
  );

  assert.equal(res.status, 401);
  assert.equal(res.headers.get('cache-control'), 'no-store');
  assert.equal(res.headers.get('www-authenticate'), 'Bearer');
  const text = await res.text();
  assert.equal(text.includes('min_valid_auth_time'), false);
  assert.deepEqual(JSON.parse(text), { error: 'Unauthorized' });
});

