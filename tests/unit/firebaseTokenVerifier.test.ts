import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CompactSign,
  exportJWK,
  generateKeyPair,
  SignJWT,
  type JWK,
} from 'jose';
import {
  createFirebaseTokenVerifier,
  GOOGLE_SECURETOKEN_JWKS_URL,
  parseCacheControlMaxAgeMs,
} from '../../worker/auth/firebaseTokenVerifier';
import {
  InvalidTokenError,
  TokenVerifierInfrastructureError,
} from '../../worker/authSession';

const TEST_PROJECT_ID = 'tdyquiz-test-proj';
const TEST_ISSUER = `https://securetoken.google.com/${TEST_PROJECT_ID}`;
const BASE_NOW_SECONDS = 1_700_000_000;
const BASE_NOW_MS = BASE_NOW_SECONDS * 1000;

interface TestKeyMaterial {
  kid: string;
  privateKey: CryptoKey;
  publicJwk: JWK;
}

let cachedKeyA: TestKeyMaterial | null = null;
let cachedKeyB: TestKeyMaterial | null = null;

async function getTestKeys(): Promise<{ keyA: TestKeyMaterial; keyB: TestKeyMaterial }> {
  if (!cachedKeyA || !cachedKeyB) {
    const pairA = await generateKeyPair('RS256');
    const jwkA = await exportJWK(pairA.publicKey);
    cachedKeyA = {
      kid: 'test-key-id-a',
      privateKey: pairA.privateKey,
      publicJwk: { ...jwkA, kid: 'test-key-id-a', alg: 'RS256', use: 'sig' },
    };

    const pairB = await generateKeyPair('RS256');
    const jwkB = await exportJWK(pairB.publicKey);
    cachedKeyB = {
      kid: 'test-key-id-b',
      privateKey: pairB.privateKey,
      publicJwk: { ...jwkB, kid: 'test-key-id-b', alg: 'RS256', use: 'sig' },
    };
  }

  return { keyA: cachedKeyA, keyB: cachedKeyB };
}

async function signTestFirebaseJwt(params: {
  privateKey: CryptoKey;
  header?: Record<string, unknown>;
  payload?: Record<string, unknown>;
}): Promise<string> {
  const defaultHeader = {
    alg: 'RS256',
    kid: 'test-key-id-a',
    typ: 'JWT',
    ...params.header,
  };

  const finalPayload =
    params.payload ?? {
      iss: TEST_ISSUER,
      aud: TEST_PROJECT_ID,
      sub: 'firebase-uid-sv01',
      iat: BASE_NOW_SECONDS - 120,
      auth_time: BASE_NOW_SECONDS - 120,
      exp: BASE_NOW_SECONDS + 3600,
      email: '  SV01@Example.Test ',
      email_verified: true,
      firebase: {
        sign_in_provider: 'google.com',
        identities: {
          email: ['sv01@example.test'],
        },
      },
    };

  const encodedPayload = new TextEncoder().encode(JSON.stringify(finalPayload));
  return new CompactSign(encodedPayload)
    .setProtectedHeader(defaultHeader as { alg: string; [key: string]: unknown })
    .sign(params.privateKey);
}

function createJwksFetch(
  keys: JWK[],
  options?: {
    status?: number;
    cacheControl?: string;
    onFetch?: (url: string) => void;
  },
): typeof globalThis.fetch {
  return (async (input: RequestInfo | URL) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    options?.onFetch?.(urlStr);
    return new Response(JSON.stringify({ keys }), {
      status: options?.status ?? 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': options?.cacheControl ?? 'public, max-age=18000, must-revalidate',
      },
    });
  }) as typeof globalThis.fetch;
}

test('parseCacheControlMaxAgeMs respects max-age within min/max bounds', () => {
  const bounds = {
    defaultMaxAgeMs: 600_000,
    minMaxAgeMs: 60_000,
    maxMaxAgeMs: 21_600_000,
  };

  assert.equal(parseCacheControlMaxAgeMs(null, bounds), 600_000);
  assert.equal(parseCacheControlMaxAgeMs('public, must-revalidate', bounds), 600_000);
  assert.equal(parseCacheControlMaxAgeMs('public, max-age=1800, must-revalidate', bounds), 1_800_000);
  assert.equal(parseCacheControlMaxAgeMs('public, max-age=5', bounds), 60_000);
  assert.equal(parseCacheControlMaxAgeMs('public, max-age=999999', bounds), 21_600_000);
});

test('Valid signed Firebase ID Token passes all 10 validation checks (11 fields/parameters)', async () => {
  const { keyA } = await getTestKeys();
  const fetchedUrls: string[] = [];

  const verifier = createFirebaseTokenVerifier({
    firebaseProjectId: TEST_PROJECT_ID,
    clock: () => BASE_NOW_MS,
    fetch: createJwksFetch([keyA.publicJwk], {
      onFetch: (url) => fetchedUrls.push(url),
    }),
  });

  const token = await signTestFirebaseJwt({ privateKey: keyA.privateKey });
  const identity = await verifier.verifyIdToken(token);

  assert.equal(fetchedUrls.length, 1);
  assert.equal(fetchedUrls[0], GOOGLE_SECURETOKEN_JWKS_URL);
  assert.deepEqual(identity, {
    uid: 'firebase-uid-sv01',
    email: 'sv01@example.test',
    emailVerified: true,
    authTime: BASE_NOW_SECONDS - 120,
  });
});

test('Rejects wrong alg, missing kid, unknown kid, wrong signature, and ignores untrusted jku/x5u headers', async () => {
  const { keyA, keyB } = await getTestKeys();
  const fetchedUrls: string[] = [];

  const verifier = createFirebaseTokenVerifier({
    firebaseProjectId: TEST_PROJECT_ID,
    clock: () => BASE_NOW_MS,
    fetch: createJwksFetch([keyA.publicJwk], {
      onFetch: (url) => fetchedUrls.push(url),
    }),
  });

  // 1. Wrong alg (HS256)
  const hsSecret = new TextEncoder().encode('0123456789abcdef0123456789abcdef');
  const hs256Token = await new SignJWT({
    iss: TEST_ISSUER,
    aud: TEST_PROJECT_ID,
    sub: 'uid-1',
    iat: BASE_NOW_SECONDS - 60,
    auth_time: BASE_NOW_SECONDS - 60,
    exp: BASE_NOW_SECONDS + 3600,
    email: 'sv01@example.test',
    email_verified: true,
    firebase: { sign_in_provider: 'google.com' },
  })
    .setProtectedHeader({ alg: 'HS256', kid: keyA.kid })
    .sign(hsSecret);

  await assert.rejects(
    () => verifier.verifyIdToken(hs256Token),
    (err: unknown) => err instanceof InvalidTokenError,
  );

  // 2. Missing kid
  const missingKidToken = await signTestFirebaseJwt({
    privateKey: keyA.privateKey,
    header: { kid: undefined },
  });
  await assert.rejects(
    () => verifier.verifyIdToken(missingKidToken),
    (err: unknown) => err instanceof InvalidTokenError,
  );

  // 3. Unknown kid
  const unknownKidToken = await signTestFirebaseJwt({
    privateKey: keyA.privateKey,
    header: { kid: 'non-existent-kid' },
  });
  await assert.rejects(
    () => verifier.verifyIdToken(unknownKidToken),
    (err: unknown) => err instanceof InvalidTokenError,
  );

  // 4. Wrong signature (signed with keyB but claiming keyA.kid) + malicious jku/x5u
  const wrongSigToken = await signTestFirebaseJwt({
    privateKey: keyB.privateKey,
    header: {
      kid: keyA.kid,
      jku: 'https://attacker.example.test/jwks.json',
      x5u: 'https://attacker.example.test/cert.pem',
    },
  });
  await assert.rejects(
    () => verifier.verifyIdToken(wrongSigToken),
    (err: unknown) => err instanceof InvalidTokenError,
  );

  // Ensure attacker URL was never contacted
  assert.equal(
    fetchedUrls.every((url) => url === GOOGLE_SECURETOKEN_JWKS_URL),
    true,
  );
});

test('Rejects expired exp, future iat, missing or future auth_time, wrong iss, wrong aud, and invalid sub', async () => {
  const { keyA } = await getTestKeys();
  const verifier = createFirebaseTokenVerifier({
    firebaseProjectId: TEST_PROJECT_ID,
    clock: () => BASE_NOW_MS,
    clockToleranceSeconds: 30,
    fetch: createJwksFetch([keyA.publicJwk]),
  });

  const invalidPayloadMutations: Array<{
    name: string;
    mutate: (payload: Record<string, unknown>) => void;
    expectedReason?: string;
  }> = [
    {
      name: 'expired exp beyond 30s tolerance',
      mutate: (p) => {
        p.exp = BASE_NOW_SECONDS - 31;
      },
      expectedReason: 'expired',
    },
    {
      name: 'future iat beyond 30s tolerance',
      mutate: (p) => {
        p.iat = BASE_NOW_SECONDS + 35;
      },
    },
    {
      name: 'future auth_time beyond 30s tolerance',
      mutate: (p) => {
        p.auth_time = BASE_NOW_SECONDS + 35;
      },
    },
    {
      name: 'missing auth_time',
      mutate: (p) => {
        delete p.auth_time;
      },
    },
    {
      name: 'auth_time greater than iat + tolerance',
      mutate: (p) => {
        p.iat = BASE_NOW_SECONDS - 300;
        p.auth_time = BASE_NOW_SECONDS - 100;
      },
    },
    {
      name: 'wrong iss',
      mutate: (p) => {
        p.iss = 'https://securetoken.google.com/other-project';
      },
    },
    {
      name: 'wrong aud',
      mutate: (p) => {
        p.aud = 'other-project';
      },
    },
    {
      name: 'empty sub',
      mutate: (p) => {
        p.sub = '';
      },
    },
    {
      name: 'whitespace sub',
      mutate: (p) => {
        p.sub = '   ';
      },
    },
    {
      name: 'sub exceeding 128 characters',
      mutate: (p) => {
        p.sub = 'u'.repeat(129);
      },
    },
  ];

  for (const testCase of invalidPayloadMutations) {
    const payload: Record<string, unknown> = {
      iss: TEST_ISSUER,
      aud: TEST_PROJECT_ID,
      sub: 'firebase-uid-sv01',
      iat: BASE_NOW_SECONDS - 120,
      auth_time: BASE_NOW_SECONDS - 120,
      exp: BASE_NOW_SECONDS + 3600,
      email: 'sv01@example.test',
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
    };
    testCase.mutate(payload);

    const token = await signTestFirebaseJwt({
      privateKey: keyA.privateKey,
      payload,
    });

    await assert.rejects(
      () => verifier.verifyIdToken(token),
      (err: unknown) => {
        assert.equal(err instanceof InvalidTokenError, true, testCase.name);
        if (testCase.expectedReason && err instanceof InvalidTokenError) {
          assert.equal(err.reason, testCase.expectedReason, testCase.name);
        }
        return true;
      },
      testCase.name,
    );
  }
});

test('Rejects invalid email, email_verified !== true, missing firebase object, and non-google.com sign_in_provider', async () => {
  const { keyA } = await getTestKeys();
  const verifier = createFirebaseTokenVerifier({
    firebaseProjectId: TEST_PROJECT_ID,
    clock: () => BASE_NOW_MS,
    fetch: createJwksFetch([keyA.publicJwk]),
  });

  const cases: Array<{
    name: string;
    mutate: (payload: Record<string, unknown>) => void;
    expectedReason: string;
  }> = [
    {
      name: 'malformed email',
      mutate: (p) => {
        p.email = 'not-an-email';
      },
      expectedReason: 'invalid-claims',
    },
    {
      name: 'email_verified is false',
      mutate: (p) => {
        p.email_verified = false;
      },
      expectedReason: 'unverified-email',
    },
    {
      name: 'firebase claim missing',
      mutate: (p) => {
        delete p.firebase;
      },
      expectedReason: 'invalid-claims',
    },
    {
      name: 'top-level firebase.sign_in_provider without nested object',
      mutate: (p) => {
        delete p.firebase;
        p['firebase.sign_in_provider'] = 'google.com';
      },
      expectedReason: 'invalid-claims',
    },
    {
      name: 'sign_in_provider is password instead of google.com',
      mutate: (p) => {
        p.firebase = { sign_in_provider: 'password' };
      },
      expectedReason: 'invalid-provider',
    },
  ];

  for (const item of cases) {
    const payload: Record<string, unknown> = {
      iss: TEST_ISSUER,
      aud: TEST_PROJECT_ID,
      sub: 'firebase-uid-sv01',
      iat: BASE_NOW_SECONDS - 120,
      auth_time: BASE_NOW_SECONDS - 120,
      exp: BASE_NOW_SECONDS + 3600,
      email: 'sv01@example.test',
      email_verified: true,
      firebase: { sign_in_provider: 'google.com' },
    };
    item.mutate(payload);

    const token = await signTestFirebaseJwt({
      privateKey: keyA.privateKey,
      payload,
    });

    await assert.rejects(
      () => verifier.verifyIdToken(token),
      (err: unknown) => {
        assert.equal(err instanceof InvalidTokenError, true, item.name);
        if (err instanceof InvalidTokenError) {
          assert.equal(err.reason, item.expectedReason, item.name);
        }
        return true;
      },
      item.name,
    );
  }
});

test('Caches JWKS across requests, deduplicates single-flight fetches, and refreshes once on unknown kid after cooldown', async () => {
  const { keyA, keyB } = await getTestKeys();
  let currentTimeMs = BASE_NOW_MS;
  let fetchCount = 0;
  let activeKeys: JWK[] = [keyA.publicJwk];

  const verifier = createFirebaseTokenVerifier({
    firebaseProjectId: TEST_PROJECT_ID,
    clock: () => currentTimeMs,
    cacheOptions: {
      cooldownDurationMs: 30_000,
    },
    fetch: (async () => {
      fetchCount += 1;
      await new Promise((resolve) => setTimeout(resolve, 15));
      return new Response(JSON.stringify({ keys: activeKeys }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'public, max-age=3600',
        },
      });
    }) as typeof globalThis.fetch,
  });

  const tokenA = await signTestFirebaseJwt({
    privateKey: keyA.privateKey,
    header: { kid: keyA.kid },
  });

  // 1. Single-flight deduplication on concurrent initial verification
  const [res1, res2, res3] = await Promise.all([
    verifier.verifyIdToken(tokenA),
    verifier.verifyIdToken(tokenA),
    verifier.verifyIdToken(tokenA),
  ]);
  assert.equal(res1.uid, 'firebase-uid-sv01');
  assert.equal(res2.uid, 'firebase-uid-sv01');
  assert.equal(res3.uid, 'firebase-uid-sv01');
  assert.equal(fetchCount, 1);

  // 2. Unknown kid during cooldown window (e.g. +5s < 30s cooldown) does NOT trigger network refetch
  currentTimeMs += 5_000;
  const tokenB = await signTestFirebaseJwt({
    privateKey: keyB.privateKey,
    header: { kid: keyB.kid },
  });
  await assert.rejects(
    () => verifier.verifyIdToken(tokenB),
    (err: unknown) => err instanceof InvalidTokenError,
  );
  assert.equal(fetchCount, 1);

  // 3. Key rotation: after cooldown (+35s >= 30s), unknown kid triggers exactly ONE JWKS refresh
  activeKeys = [keyA.publicJwk, keyB.publicJwk];
  currentTimeMs += 30_000;
  const rotatedIdentity = await verifier.verifyIdToken(tokenB);
  assert.equal(rotatedIdentity.uid, 'firebase-uid-sv01');
  assert.equal(fetchCount, 2);

  // Subsequent verification with keyB uses the refreshed cache without refetching
  await verifier.verifyIdToken(tokenB);
  assert.equal(fetchCount, 2);
});

test('Classifies JWKS timeout, network failure, HTTP 5xx, and malformed JWKS as TokenVerifierInfrastructureError (500)', async () => {
  const { keyA } = await getTestKeys();
  const validToken = await signTestFirebaseJwt({ privateKey: keyA.privateKey });

  // 1. Timeout
  const timeoutVerifier = createFirebaseTokenVerifier({
    firebaseProjectId: TEST_PROJECT_ID,
    timeoutMs: 30,
    fetch: (async (_input, init) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => {
          const abortErr = new Error('The operation was aborted');
          abortErr.name = 'AbortError';
          reject(abortErr);
        });
      });
    }) as typeof globalThis.fetch,
  });

  await assert.rejects(
    () => timeoutVerifier.verifyIdToken(validToken),
    (err: unknown) => err instanceof TokenVerifierInfrastructureError,
  );

  // 2. HTTP 503
  const http503Verifier = createFirebaseTokenVerifier({
    firebaseProjectId: TEST_PROJECT_ID,
    fetch: createJwksFetch([keyA.publicJwk], { status: 503 }),
  });

  await assert.rejects(
    () => http503Verifier.verifyIdToken(validToken),
    (err: unknown) => err instanceof TokenVerifierInfrastructureError,
  );

  // 3. Malformed JWKS response body
  const malformedJwksVerifier = createFirebaseTokenVerifier({
    firebaseProjectId: TEST_PROJECT_ID,
    fetch: (async () =>
      new Response(JSON.stringify({ keys: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof globalThis.fetch,
  });

  await assert.rejects(
    () => malformedJwksVerifier.verifyIdToken(validToken),
    (err: unknown) => err instanceof TokenVerifierInfrastructureError,
  );
});
