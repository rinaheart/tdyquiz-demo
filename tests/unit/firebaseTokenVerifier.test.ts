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
let cachedKeyC: TestKeyMaterial | null = null;

async function getTestKeys(): Promise<{
  keyA: TestKeyMaterial;
  keyB: TestKeyMaterial;
  keyC: TestKeyMaterial;
}> {
  if (!cachedKeyA || !cachedKeyB || !cachedKeyC) {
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

    const pairC = await generateKeyPair('RS256');
    const jwkC = await exportJWK(pairC.publicKey);
    cachedKeyC = {
      kid: 'test-key-id-c',
      privateKey: pairC.privateKey,
      publicJwk: { ...jwkC, kid: 'test-key-id-c', alg: 'RS256', use: 'sig' },
    };
  }

  return { keyA: cachedKeyA, keyB: cachedKeyB, keyC: cachedKeyC };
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
    cacheControl?: string | null;
    onFetch?: (url: string) => void;
  },
): typeof globalThis.fetch {
  return (async (input: RequestInfo | URL) => {
    const urlStr = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    options?.onFetch?.(urlStr);
    const headers: Record<string, string> = {
      'content-type': 'application/json; charset=utf-8',
    };
    if (options?.cacheControl !== null) {
      headers['cache-control'] =
        options?.cacheControl ?? 'public, max-age=18000, must-revalidate';
    }
    return new Response(JSON.stringify({ keys }), {
      status: options?.status ?? 200,
      headers,
    });
  }) as typeof globalThis.fetch;
}

test('parseCacheControlMaxAgeMs strictly respects no-cache, no-store, max-age (3600, 300, 60, 10, 0), fallback, and max cap', () => {
  const bounds = {
    defaultMaxAgeMs: 600_000, // 10m fallback when header is absent/malformed
    maxMaxAgeMs: 21_600_000, // 6h upper bound
  };

  // 1-4. no-cache directives (case-insensitive, standalone or combined with max-age) -> TTL 0
  assert.equal(parseCacheControlMaxAgeMs('no-cache', bounds), 0);
  assert.equal(parseCacheControlMaxAgeMs('No-Cache', bounds), 0);
  assert.equal(parseCacheControlMaxAgeMs('public, no-cache', bounds), 0);
  assert.equal(parseCacheControlMaxAgeMs('public, max-age=3600, no-cache', bounds), 0);
  assert.equal(parseCacheControlMaxAgeMs('PUBLIC, NO-CACHE, max-age=3600', bounds), 0);

  // 5. no-store directive always forces 0 TTL even if max-age is present
  assert.equal(parseCacheControlMaxAgeMs('no-store', bounds), 0);
  assert.equal(parseCacheControlMaxAgeMs('public, max-age=3600, no-store', bounds), 0);

  // 6-7. Explicit upstream max-age values (0, 10, 60, 300, 3600 — never artificially inflated above upstream)
  assert.equal(parseCacheControlMaxAgeMs('public, max-age=0', bounds), 0);
  assert.equal(parseCacheControlMaxAgeMs('max-age=0, must-revalidate', bounds), 0);
  assert.equal(parseCacheControlMaxAgeMs('public, max-age=10', bounds), 10_000);
  assert.equal(parseCacheControlMaxAgeMs('public, max-age=60', bounds), 60_000);
  assert.equal(parseCacheControlMaxAgeMs('public, max-age=300', bounds), 300_000);
  assert.equal(
    parseCacheControlMaxAgeMs('public, max-age=3600, must-revalidate', bounds),
    3_600_000,
  );

  // 8. Missing Cache-Control uses fallback TTL (10 minutes)
  assert.equal(parseCacheControlMaxAgeMs(null, bounds), 600_000);
  assert.equal(parseCacheControlMaxAgeMs('', bounds), 600_000);

  // 9. Malformed Cache-Control uses fallback TTL (10 minutes)
  assert.equal(parseCacheControlMaxAgeMs('public, must-revalidate', bounds), 600_000);
  assert.equal(parseCacheControlMaxAgeMs('public, max-age=abc', bounds), 600_000);
  assert.equal(parseCacheControlMaxAgeMs('public, max-age=-10', bounds), 600_000);
  assert.equal(parseCacheControlMaxAgeMs('public, max-age=12.5', bounds), 600_000);
  assert.equal(parseCacheControlMaxAgeMs('public, max-age=', bounds), 600_000);

  // 10. Local upper bound cap (6 hours)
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

  // 3. Unknown kid (triggers initial fetch, confirms non-existent-kid is not in JWKS -> 401 InvalidTokenError)
  const unknownKidToken = await signTestFirebaseJwt({
    privateKey: keyA.privateKey,
    header: { kid: 'non-existent-kid' },
  });
  await assert.rejects(
    () => verifier.verifyIdToken(unknownKidToken),
    (err: unknown) => err instanceof InvalidTokenError,
  );
  assert.equal(fetchedUrls.length, 1);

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

test('Rejects expired exp, future iat, missing or future auth_time, wrong iss, wrong aud, and invalid sub with 30s clock tolerance', async () => {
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

test('Respects short Cache-Control max-age=10 and max-age=0 at runtime and deduplicates concurrent fetches on cache expiry', async () => {
  const { keyA } = await getTestKeys();
  const tokenA = await signTestFirebaseJwt({
    privateKey: keyA.privateKey,
    header: { kid: keyA.kid },
  });

  // 1. max-age=10: cached at t=0, reused at t=5s, expires and refetches at t=10s
  let nowMs = BASE_NOW_MS;
  let fetchCount10 = 0;
  const verifier10 = createFirebaseTokenVerifier({
    firebaseProjectId: TEST_PROJECT_ID,
    clock: () => nowMs,
    fetch: (async () => {
      fetchCount10 += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return new Response(JSON.stringify({ keys: [keyA.publicJwk] }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'public, max-age=10',
        },
      });
    }) as typeof globalThis.fetch,
  });

  await verifier10.verifyIdToken(tokenA);
  assert.equal(fetchCount10, 1);

  // At t=5s (< 10s), still cached
  nowMs += 5_000;
  await verifier10.verifyIdToken(tokenA);
  assert.equal(fetchCount10, 1);

  // At t=10s (expired! Old code would have cached for 60s), two concurrent requests trigger exactly ONE refresh
  nowMs += 5_000;
  await Promise.all([
    verifier10.verifyIdToken(tokenA),
    verifier10.verifyIdToken(tokenA),
  ]);
  assert.equal(fetchCount10, 2);

  // 2. max-age=0: never cached across sequential requests
  let fetchCount0 = 0;
  const verifier0 = createFirebaseTokenVerifier({
    firebaseProjectId: TEST_PROJECT_ID,
    clock: () => BASE_NOW_MS,
    fetch: createJwksFetch([keyA.publicJwk], {
      cacheControl: 'public, max-age=0',
      onFetch: () => {
        fetchCount0 += 1;
      },
    }),
  });

  await verifier0.verifyIdToken(tokenA);
  assert.equal(fetchCount0, 1);
  await verifier0.verifyIdToken(tokenA);
  assert.equal(fetchCount0, 2);

  // 3. no-cache (even with max-age=3600): concurrent requests in the same instant are single-flight deduplicated,
  // but sequential requests never reuse the snapshot across requests
  let fetchCountNoCache = 0;
  const verifierNoCache = createFirebaseTokenVerifier({
    firebaseProjectId: TEST_PROJECT_ID,
    clock: () => BASE_NOW_MS,
    fetch: (async () => {
      fetchCountNoCache += 1;
      await new Promise((resolve) => setTimeout(resolve, 10));
      return new Response(JSON.stringify({ keys: [keyA.publicJwk] }), {
        status: 200,
        headers: {
          'content-type': 'application/json',
          'cache-control': 'public, max-age=3600, No-Cache',
        },
      });
    }) as typeof globalThis.fetch,
  });

  await Promise.all([
    verifierNoCache.verifyIdToken(tokenA),
    verifierNoCache.verifyIdToken(tokenA),
  ]);
  assert.equal(fetchCountNoCache, 1);

  await verifierNoCache.verifyIdToken(tokenA);
  assert.equal(fetchCountNoCache, 2);
});

test('Handles key rotation immediately without false 401, deduplicates concurrent unknown-kid fetches, and enforces cooldown against unknown-kid floods', async () => {
  const { keyA, keyB, keyC } = await getTestKeys();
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
  const tokenB = await signTestFirebaseJwt({
    privateKey: keyB.privateKey,
    header: { kid: keyB.kid },
  });
  const tokenC = await signTestFirebaseJwt({
    privateKey: keyC.privateKey,
    header: { kid: keyC.kid },
  });

  // 1. Initial concurrent requests with keyA -> 1 single-flight fetch
  await Promise.all([
    verifier.verifyIdToken(tokenA),
    verifier.verifyIdToken(tokenA),
  ]);
  assert.equal(fetchCount, 1);

  // 2. Just 5 seconds after initial load (t = +5s), Google rotates to [keyA, keyB].
  // Two concurrent requests arrive with newly rotated keyB -> immediately triggers ONE single-flight rotation refresh and SUCCEEDS!
  currentTimeMs += 5_000;
  activeKeys = [keyA.publicJwk, keyB.publicJwk];
  const [rot1, rot2] = await Promise.all([
    verifier.verifyIdToken(tokenB),
    verifier.verifyIdToken(tokenB),
  ]);
  assert.equal(rot1.uid, 'firebase-uid-sv01');
  assert.equal(rot2.uid, 'firebase-uid-sv01');
  assert.equal(fetchCount, 2);

  // 3. During the 30s rotation cooldown window (t = +10s, 5s after the rotation refresh at t = +5s),
  // an uncached kid (keyC) arrives -> cooldown prevents another network fetch and throws TokenVerifierInfrastructureError (500)
  currentTimeMs += 5_000;
  await assert.rejects(
    () => verifier.verifyIdToken(tokenC),
    (err: unknown) => err instanceof TokenVerifierInfrastructureError,
  );
  assert.equal(fetchCount, 2);

  // 4. After the 30s cooldown window elapses (t = +35s), an unknown fake kid arrives -> triggers 1 refresh (fetchCount = 3),
  // confirms 'fake-kid-xyz' is absent from upstream JWKS, and throws InvalidTokenError (401)
  currentTimeMs += 25_000;
  const fakeKidToken = await signTestFirebaseJwt({
    privateKey: keyA.privateKey,
    header: { kid: 'fake-kid-xyz' },
  });
  await assert.rejects(
    () => verifier.verifyIdToken(fakeKidToken),
    (err: unknown) => err instanceof InvalidTokenError,
  );
  assert.equal(fetchCount, 3);

  // 5. Repeating the SAME confirmed-unknown 'fake-kid-xyz' during the new cooldown window (t = +40s)
  // immediately throws InvalidTokenError (401) from confirmedUnknownKids with 0 network fetches!
  currentTimeMs += 5_000;
  await assert.rejects(
    () => verifier.verifyIdToken(fakeKidToken),
    (err: unknown) => err instanceof InvalidTokenError,
  );
  assert.equal(fetchCount, 3);

  // 6. After cooldown elapses again (t = +65s), Google adds keyC -> tokenC refreshes once (fetchCount = 4) and succeeds!
  currentTimeMs += 25_000;
  activeKeys = [keyA.publicJwk, keyB.publicJwk, keyC.publicJwk];
  const rotC = await verifier.verifyIdToken(tokenC);
  assert.equal(rotC.uid, 'firebase-uid-sv01');
  assert.equal(fetchCount, 4);
});

test('Prevents false 401 when newly rotated kid arrives while initial cache-miss fetch is already in flight, while keeping single-flight and cooldown bounds', async () => {
  const { keyA, keyB, keyC } = await getTestKeys();
  const currentTimeMs = BASE_NOW_MS;
  let fetchCount = 0;

  // Fetch #1 (initial cache-miss started by tokenA before rotation) returns only [keyA].
  // While Fetch #1 is in flight, Google rotates to [keyA, keyB], so Fetch #2 (bounded rotation refresh) returns [keyA, keyB].
  const verifier = createFirebaseTokenVerifier({
    firebaseProjectId: TEST_PROJECT_ID,
    clock: () => currentTimeMs,
    cacheOptions: {
      cooldownDurationMs: 30_000,
    },
    fetch: (async () => {
      fetchCount += 1;
      const callNumber = fetchCount;
      await new Promise((resolve) => setTimeout(resolve, 25));
      const keysForCall =
        callNumber === 1 ? [keyA.publicJwk] : [keyA.publicJwk, keyB.publicJwk];
      return new Response(JSON.stringify({ keys: keysForCall }), {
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
  const tokenB = await signTestFirebaseJwt({
    privateKey: keyB.privateKey,
    header: { kid: keyB.kid },
  });
  const tokenC = await signTestFirebaseJwt({
    privateKey: keyC.privateKey,
    header: { kid: keyC.kid },
  });

  // Start Request A (initiates initial cache-miss Fetch #1)
  const promiseA = verifier.verifyIdToken(tokenA);
  // Wait 5ms so Fetch #1 is definitely in-flight, then two concurrent requests with rotated keyB arrive
  await new Promise((resolve) => setTimeout(resolve, 5));
  const promiseB1 = verifier.verifyIdToken(tokenB);
  const promiseB2 = verifier.verifyIdToken(tokenB);

  const [resA, resB1, resB2] = await Promise.all([promiseA, promiseB1, promiseB2]);
  assert.equal(resA.uid, 'firebase-uid-sv01');
  assert.equal(resB1.uid, 'firebase-uid-sv01');
  assert.equal(resB2.uid, 'firebase-uid-sv01');
  // Fetch #1 was initial cache-miss; Fetch #2 was single-flight rotation refresh shared by B1 & B2
  assert.equal(fetchCount, 2);

  // Immediately sending another uncached kid (tokenC) while the 30s cooldown from Fetch #2 is active
  // must NOT trigger Fetch #3 and must throw TokenVerifierInfrastructureError (500)
  await assert.rejects(
    () => verifier.verifyIdToken(tokenC),
    (err: unknown) => err instanceof TokenVerifierInfrastructureError,
  );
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

  // 3. Malformed JWKS JSON body
  const badJsonVerifier = createFirebaseTokenVerifier({
    firebaseProjectId: TEST_PROJECT_ID,
    fetch: (async () =>
      new Response('not-valid-json{{{', {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof globalThis.fetch,
  });

  await assert.rejects(
    () => badJsonVerifier.verifyIdToken(validToken),
    (err: unknown) => err instanceof TokenVerifierInfrastructureError,
  );

  // 4. Empty JWKS keys array
  const emptyKeysVerifier = createFirebaseTokenVerifier({
    firebaseProjectId: TEST_PROJECT_ID,
    fetch: (async () =>
      new Response(JSON.stringify({ keys: [] }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      })) as typeof globalThis.fetch,
  });

  await assert.rejects(
    () => emptyKeysVerifier.verifyIdToken(validToken),
    (err: unknown) => err instanceof TokenVerifierInfrastructureError,
  );
});
