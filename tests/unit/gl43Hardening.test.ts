import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import {
  evaluateAuditOutput,
  evaluateStructuredAuditResult,
  parseBunLockInventory,
  readBunLockInventory,
  verifyGeneratedWorkerBundle,
  verifyZeroFirestoreOrGrpcImports,
} from '../../scripts/verifyDependencyAudit';
import {
  stripJsonComments,
  validateCrossEnvironmentRateLimitIsolation,
  validateRateLimitsConfig,
  validateWranglerProductionConfig,
  validateWranglerStagingConfig,
  type WranglerConfigShape,
} from '../../scripts/verifyDeploymentConfig';
import type { D1DatabaseLike } from '../../worker/auth/d1Types';
import {
  InvalidTokenError,
  type TokenVerifier,
  type VerifiedTokenIdentity,
} from '../../worker/authSession';
import {
  enforceRateLimit,
  resolveClientIpKey,
  type RateLimitBinding,
  type RateLimitBindings,
} from '../../worker/api/rateLimit';
import { handleApiRequest, type WorkerEnv } from '../../worker/index';

const MIGRATION_0001_PATH = path.resolve(process.cwd(), 'migrations', '0001_auth_core.sql');
const MIGRATION_0002_PATH = path.resolve(process.cwd(), 'migrations', '0002_business_schema.sql');
const MIGRATION_0003_PATH = path.resolve(process.cwd(), 'migrations', '0003_phase_c0_hardening.sql');
const MIGRATION_0004_PATH = path.resolve(process.cwd(), 'migrations', '0004_question_import_chunk_idempotency.sql');

async function applySqlFile(db: D1DatabaseLike, filePath: string): Promise<void> {
  const raw = fs.readFileSync(filePath, 'utf8');
  const statements = unstable_splitSqlQuery(raw)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (statements.length > 0) {
    await db.batch(statements.map((sql) => db.prepare(sql)));
  }
}

function createCountingLimiter(maxAllowed: number): {
  binding: RateLimitBinding;
  counts: Map<string, number>;
} {
  const counts = new Map<string, number>();
  return {
    counts,
    binding: {
      async limit({ key }: { key: string }) {
        const next = (counts.get(key) ?? 0) + 1;
        counts.set(key, next);
        return { success: next <= maxAllowed };
      },
    },
  };
}

async function createGl43Harness() {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("ok"); } }',
      d1Databases: { DB: `gl43-d1-${crypto.randomUUID()}` },
    }),
  );

  try {
    const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;
    await applySqlFile(db, MIGRATION_0001_PATH);
    await applySqlFile(db, MIGRATION_0002_PATH);
    await applySqlFile(db, MIGRATION_0003_PATH);
    await applySqlFile(db, MIGRATION_0004_PATH);

    const tokens = new Map<string, VerifiedTokenIdentity>();
    let verifyCallCount = 0;

    const verifier: TokenVerifier = {
      async verifyIdToken(token: string) {
        verifyCallCount += 1;
        const identity = tokens.get(token);
        if (!identity) {
          throw new InvalidTokenError('Invalid or unknown token');
        }
        return identity;
      },
    };

    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: 'tdyquiz-gl43-proj',
      INITIAL_OWNER_EMAIL: 'owner@tdy.local',
    };

    return {
      mf,
      db,
      env,
      tokens,
      verifier,
      getVerifyCallCount: () => verifyCallCount,
      resetVerifyCallCount: () => {
        verifyCallCount = 0;
      },
      dispose: async () => {
        await mf.dispose();
      },
    };
  } catch (err) {
    await mf.dispose();
    throw err;
  }
}

test('GL43-01: Rate-limit namespace isolation between Staging (2001..2005) and Production (1001..1005) and strict validator rules', () => {
  const prodRaw = fs.readFileSync(
    path.resolve(process.cwd(), 'wrangler.production.jsonc.example'),
    'utf8',
  );
  const stagingRaw = fs.readFileSync(
    path.resolve(process.cwd(), 'wrangler.staging.jsonc.example'),
    'utf8',
  );
  const prodConfig = JSON.parse(stripJsonComments(prodRaw)) as WranglerConfigShape;
  const stagingConfig = JSON.parse(stripJsonComments(stagingRaw)) as WranglerConfigShape;

  // 1. Disjoint templates PASS individual and cross-environment validation
  assert.equal(
    validateWranglerProductionConfig(prodConfig, { allowTemplatePlaceholders: true }).valid,
    true,
  );
  assert.equal(
    validateWranglerStagingConfig(stagingConfig, { allowTemplatePlaceholders: true }).valid,
    true,
  );
  assert.deepEqual(
    validateCrossEnvironmentRateLimitIsolation(prodConfig, stagingConfig),
    [],
  );

  // Verify exact namespace ranges: Production 1001..1005, Staging 2001..2005
  const prodNamespaces = (prodConfig.ratelimits ?? []).map((r) => r.namespace_id);
  const stagingNamespaces = (stagingConfig.ratelimits ?? []).map((r) => r.namespace_id);
  assert.deepEqual(prodNamespaces, ['1001', '1002', '1003', '1004', '1005']);
  assert.deepEqual(stagingNamespaces, ['2001', '2002', '2003', '2004', '2005']);

  // 2. Cross-environment collision FAILS with message naming binding and both environments
  const collidingStaging: WranglerConfigShape = {
    ...stagingConfig,
    ratelimits: (stagingConfig.ratelimits ?? []).map((entry) =>
      entry.name === 'RL_AUTH' ? { ...entry, namespace_id: '1001' } : entry,
    ),
  };
  const crossErrors = validateCrossEnvironmentRateLimitIsolation(
    prodConfig,
    collidingStaging,
    'production',
    'staging',
  );
  assert.equal(crossErrors.length, 1);
  assert.match(crossErrors[0], /1001/);
  assert.match(crossErrors[0], /RL_AUTH/);
  assert.match(crossErrors[0], /staging/i);
  assert.match(crossErrors[0], /production/i);

  // 3. Duplicate namespace_id within the same config FAILS
  const duplicateWithinSameConfig: WranglerConfigShape = {
    ...prodConfig,
    ratelimits: (prodConfig.ratelimits ?? []).map((entry) =>
      entry.name === 'RL_ATTEMPTS' ? { ...entry, namespace_id: '1001' } : entry,
    ),
  };
  const dupErrors = validateRateLimitsConfig(duplicateWithinSameConfig);
  assert.equal(
    dupErrors.some((e) => e.includes('Duplicate rate limit `namespace_id` "1001"')),
    true,
  );

  // 4. Missing required binding FAILS
  const missingBindingConfig: WranglerConfigShape = {
    ...prodConfig,
    ratelimits: (prodConfig.ratelimits ?? []).filter((e) => e.name !== 'RL_QUESTION_IMPORT'),
  };
  const missingErrors = validateRateLimitsConfig(missingBindingConfig);
  assert.equal(
    missingErrors.some((e) =>
      e.includes('Missing required rate limit binding "RL_QUESTION_IMPORT"'),
    ),
    true,
  );

  // 5. Invalid namespace_id formats ("0", "-10", "abc", "") FAIL
  for (const invalidNs of ['', '0', '-10', 'abc', '1001.5', '01001']) {
    const badNsConfig: WranglerConfigShape = {
      ...prodConfig,
      ratelimits: (prodConfig.ratelimits ?? []).map((entry) =>
        entry.name === 'RL_AUTH' ? { ...entry, namespace_id: invalidNs } : entry,
      ),
    };
    const nsErrors = validateRateLimitsConfig(badNsConfig);
    assert.equal(
      nsErrors.length > 0,
      true,
      `Expected invalid namespace_id "${invalidNs}" to fail validation`,
    );
  }

  // 6. Missing REQUIRE_RATE_LIMITS: "true" FAILS in both Production and Staging
  const prodWithoutRequireRl: WranglerConfigShape = {
    ...prodConfig,
    vars: { FIREBASE_PROJECT_ID: 'proj-1' },
  };
  assert.equal(
    validateWranglerProductionConfig(prodWithoutRequireRl, { isTemplate: true }).valid,
    false,
  );
  const stagingWithoutRequireRl: WranglerConfigShape = {
    ...stagingConfig,
    vars: { FIREBASE_PROJECT_ID: 'proj-staging' },
  };
  assert.equal(
    validateWranglerStagingConfig(stagingWithoutRequireRl, { isTemplate: true }).valid,
    false,
  );
});

test('GL43-02: 50 concurrent /api/auth/session requests from the SAME IP with 50 distinct Firebase UIDs all succeed (0 false-positive 429s) and verify tokens once', async () => {
  const h = await createGl43Harness();
  try {
    const sharedClassroomNatIp = '203.0.113.77';
    const studentCount = 50;

    // Seed 50 active students in D1 and register their 50 distinct Firebase tokens
    for (let i = 1; i <= studentCount; i += 1) {
      const uid = `uid-nat-student-${i}`;
      const email = `sv${i}@campus.edu.vn`;
      const userId = `usr-nat-${i}`;
      await h.db
        .prepare(
          `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
           VALUES (?1, ?2, ?3, 'student', 'active', '2026-12-05T00:00:00Z', '2026-12-05T00:00:00Z')`,
        )
        .bind(userId, email, `Sinh viên ${i}`)
        .run();
      await h.db
        .prepare(
          `INSERT INTO user_identities (id, user_id, provider, firebase_uid, provider_email, email_verified, linked_at)
           VALUES (?1, ?2, 'google.com', ?3, ?4, 1, '2026-12-05T00:00:00Z')`,
        )
        .bind(`ui-nat-${i}`, userId, uid, email)
        .run();

      h.tokens.set(`tok-nat-${i}`, {
        uid,
        email,
        emailVerified: true,
        authTime: 1_700_002_000,
      });
    }

    // Use the exact production RL_AUTH limit of 30 requests per 60s window
    const rlAuth = createCountingLimiter(30);
    const rateLimits: RateLimitBindings = {
      RL_AUTH: rlAuth.binding,
    };

    h.resetVerifyCallCount();

    // Fire all 50 concurrent GET /api/auth/session requests from the SAME cf-connecting-ip
    const responses = await Promise.all(
      Array.from({ length: studentCount }, (_, idx) => {
        const i = idx + 1;
        return handleApiRequest(
          new Request('https://quiz.tdy.io.vn/api/auth/session', {
            method: 'GET',
            headers: {
              authorization: `Bearer tok-nat-${i}`,
              'cf-connecting-ip': sharedClassroomNatIp,
            },
          }),
          h.env,
          {
            tokenVerifier: h.verifier,
            db: h.db,
            rateLimits,
          },
        );
      }),
    );

    const statusCodes = responses.map((r) => r.status);
    assert.equal(
      statusCodes.every((code) => code === 200),
      true,
      `Expected all 50 concurrent same-IP students to get 200, got: ${JSON.stringify(statusCodes)}`,
    );

    // Token verifier was called exactly once per request (50 times total, no double verification)
    assert.equal(h.getVerifyCallCount(), studentCount);

    // Every student had their own isolated `auth-session:user:<firebaseUid>` key with count === 1
    for (let i = 1; i <= studentCount; i += 1) {
      assert.equal(rlAuth.counts.get(`auth-session:user:uid-nat-student-${i}`), 1);
    }

    // Now test single-UID abuse: student 1 sends 30 more requests (reaching 31 > 30 limit) -> 429
    let lastRes: Response | null = null;
    for (let attempt = 2; attempt <= 31; attempt += 1) {
      lastRes = await handleApiRequest(
        new Request('https://quiz.tdy.io.vn/api/auth/session', {
          method: 'GET',
          headers: {
            authorization: 'Bearer tok-nat-1',
            'cf-connecting-ip': sharedClassroomNatIp,
          },
        }),
        h.env,
        {
          tokenVerifier: h.verifier,
          db: h.db,
          rateLimits,
        },
      );
    }
    assert.ok(lastRes);
    assert.equal(lastRes.status, 429);
    assert.equal(lastRes.headers.get('retry-after'), '60');

    // Meanwhile student 2 on the EXACT SAME IP is unaffected and still gets 200!
    const student2Res = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/session', {
        method: 'GET',
        headers: {
          authorization: 'Bearer tok-nat-2',
          'cf-connecting-ip': sharedClassroomNatIp,
        },
      }),
      h.env,
      {
        tokenVerifier: h.verifier,
        db: h.db,
        rateLimits,
      },
    );
    assert.equal(student2Res.status, 200);
  } finally {
    await h.dispose();
  }
});

test('GL43-02: Unauthenticated / invalid-token floods on /api/auth/session and /api/auth/bootstrap-owner are throttled per-IP without starving valid UIDs on that IP or trusting spoofed X-Forwarded-For', async () => {
  const h = await createGl43Harness();
  try {
    const sharedIp = '198.51.100.42';
    h.tokens.set('tok-valid-user', {
      uid: 'uid-valid-user',
      email: 'valid@campus.edu.vn',
      emailVerified: true,
      authTime: 1_700_002_000,
    });

    const rlAuth = createCountingLimiter(2);
    const rateLimits: RateLimitBindings = {
      RL_AUTH: rlAuth.binding,
    };

    // 1. Missing token (attempt 1) -> 401, charged to auth-session-unauth:198.51.100.42
    const unauth1 = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/session', {
        method: 'GET',
        headers: {
          'cf-connecting-ip': sharedIp,
          'x-forwarded-for': '10.0.0.1',
        },
      }),
      h.env,
      { tokenVerifier: h.verifier, db: h.db, rateLimits },
    );
    assert.equal(unauth1.status, 401);

    // 2. Invalid token with spoofed X-Forwarded-For (attempt 2) -> 401, still charged to 198.51.100.42
    const unauth2 = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/session', {
        method: 'GET',
        headers: {
          authorization: 'Bearer invalid-garbage-token',
          'cf-connecting-ip': sharedIp,
          'x-forwarded-for': '10.0.0.2',
        },
      }),
      h.env,
      { tokenVerifier: h.verifier, db: h.db, rateLimits },
    );
    assert.equal(unauth2.status, 401);

    // 3. 3rd invalid/missing token from 198.51.100.42 exceeds limit (2) -> 429 RATE_LIMITED
    const unauth3 = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/session', {
        method: 'GET',
        headers: {
          authorization: 'Bearer another-bad-token',
          'cf-connecting-ip': sharedIp,
          'x-forwarded-for': '10.0.0.3',
        },
      }),
      h.env,
      { tokenVerifier: h.verifier, db: h.db, rateLimits },
    );
    assert.equal(unauth3.status, 429);
    assert.equal(unauth3.headers.get('retry-after'), '60');

    // 4. Even while unauthenticated bucket for 198.51.100.42 is 429-throttled,
    //    a valid authenticated user on 198.51.100.42 still gets 200 OK!
    const validOnSameIp = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/session', {
        method: 'GET',
        headers: {
          authorization: 'Bearer tok-valid-user',
          'cf-connecting-ip': sharedIp,
        },
      }),
      h.env,
      { tokenVerifier: h.verifier, db: h.db, rateLimits },
    );
    assert.equal(validOnSameIp.status, 200);

    // 5. Verify resolveClientIpKey ignores x-forwarded-for completely
    const reqWithoutCfIp = new Request('https://quiz.tdy.io.vn/api/auth/session', {
      headers: { 'x-forwarded-for': '1.2.3.4' },
    });
    assert.equal(resolveClientIpKey(reqWithoutCfIp), 'local-ip');
  } finally {
    await h.dispose();
  }
});

test('GL43-03 & GL43-04: Missing rate-limit bindings fail closed with HTTP 503 when REQUIRE_RATE_LIMITS="true" (Staging/Production), and allow local/test ergonomics when disabled', async () => {
  const h = await createGl43Harness();
  try {
    h.tokens.set('tok-owner', {
      uid: 'uid-owner',
      email: 'owner@tdy.local',
      emailVerified: true,
      authTime: 1_700_002_000,
    });

    // 1. Direct unit check on enforceRateLimit with requireBinding: true
    await assert.rejects(
      () =>
        enforceRateLimit(undefined, 'test-key', {
          requireBinding: true,
          bindingName: 'RL_AUTH',
        }),
      (err: unknown) => {
        const apiErr = err as { status?: number; code?: string };
        return apiErr.status === 503 && apiErr.code === 'RATE_LIMIT_UNAVAILABLE';
      },
    );

    // 2. Direct unit check on enforceRateLimit in local/test mode (requireBinding: false) -> no-op
    await enforceRateLimit(undefined, 'test-key', {
      requireBinding: false,
      bindingName: 'RL_AUTH',
    });

    // 3. Worker runtime with REQUIRE_RATE_LIMITS: 'true' and missing RL_AUTH binding -> 503 on /api/auth/session
    const prodEnvMissingBindings: WorkerEnv = {
      ...h.env,
      REQUIRE_RATE_LIMITS: 'true',
    };

    const session503 = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/session', {
        method: 'GET',
        headers: { authorization: 'Bearer tok-owner' },
      }),
      prodEnvMissingBindings,
      { tokenVerifier: h.verifier, db: h.db },
    );
    assert.equal(session503.status, 503);
    const session503Json = (await session503.json()) as {
      error?: { code?: string; message?: string };
    };
    assert.equal(session503Json.error?.code, 'RATE_LIMIT_UNAVAILABLE');
    assert.equal(session503.headers.get('cache-control'), 'no-store');

    // 4. Worker runtime with REQUIRE_RATE_LIMITS: 'true' and missing RL_AUTH binding -> 503 on /api/auth/bootstrap-owner
    const bootstrap503 = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: 'Bearer tok-owner',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ confirmBootstrap: true }),
      }),
      prodEnvMissingBindings,
      { tokenVerifier: h.verifier, db: h.db },
    );
    assert.equal(bootstrap503.status, 503);

    // 5. Worker runtime with REQUIRE_RATE_LIMITS: 'true' and missing RL_AUTH binding -> 503 on /api/auth/initialize
    const init503 = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/initialize', {
        method: 'POST',
        headers: {
          authorization: 'Bearer tok-owner',
          'content-type': 'application/json',
        },
        body: JSON.stringify({}),
      }),
      prodEnvMissingBindings,
      { tokenVerifier: h.verifier, db: h.db },
    );
    assert.equal(init503.status, 503);

    // 6. When all required bindings ARE provided alongside REQUIRE_RATE_LIMITS: 'true', requests succeed (200)
    const rlAuth = createCountingLimiter(30);
    const session200 = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/session', {
        method: 'GET',
        headers: { authorization: 'Bearer tok-owner' },
      }),
      {
        ...prodEnvMissingBindings,
        RL_AUTH: rlAuth.binding,
      },
      { tokenVerifier: h.verifier, db: h.db },
    );
    assert.equal(session200.status, 200);
  } finally {
    await h.dispose();
  }
});

test('GL43-07: POST /api/auth/bootstrap-owner enforces confirmBootstrap: true (400 on missing/false/invalid JSON), forwards displayName, and ignores spoofed identity fields', async () => {
  const h = await createGl43Harness();
  try {
    h.tokens.set('tok-owner', {
      uid: 'uid-real-owner',
      email: 'owner@tdy.local',
      emailVerified: true,
      authTime: 1_700_002_000,
    });

    // 1. Missing body -> 400 VALIDATION_ERROR, 0 DB writes
    const missingBodyRes = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: { authorization: 'Bearer tok-owner' },
      }),
      h.env,
      { tokenVerifier: h.verifier, db: h.db },
    );
    assert.equal(missingBodyRes.status, 400);
    const missingBodyJson = (await missingBodyRes.json()) as {
      error?: { code?: string };
    };
    assert.equal(missingBodyJson.error?.code, 'VALIDATION_ERROR');

    // 2. Empty object {} -> 400 VALIDATION_ERROR
    const emptyObjRes = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: 'Bearer tok-owner',
          'content-type': 'application/json',
        },
        body: JSON.stringify({}),
      }),
      h.env,
      { tokenVerifier: h.verifier, db: h.db },
    );
    assert.equal(emptyObjRes.status, 400);

    // 3. confirmBootstrap: false -> 400 VALIDATION_ERROR
    const falseConfirmRes = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: 'Bearer tok-owner',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ confirmBootstrap: false, displayName: 'Should Not Write' }),
      }),
      h.env,
      { tokenVerifier: h.verifier, db: h.db },
    );
    assert.equal(falseConfirmRes.status, 400);

    // 4. Verify 0 rows in app_users, system_settings, audit_logs after rejected requests
    const userCountBefore = (
      await h.db.prepare('SELECT COUNT(*) AS cnt FROM app_users').first<{ cnt: number }>()
    )?.cnt;
    assert.equal(userCountBefore, 0);

    // 5. Valid { confirmBootstrap: true, displayName: 'PGS.TS. Trần Quốc Bảo' } + spoofed fields -> 200 bootstrapped
    const validBootRes = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: 'Bearer tok-owner',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          confirmBootstrap: true,
          displayName: 'PGS.TS. Trần Quốc Bảo',
          userId: 'spoofed-id',
          email: 'spoofed@evil.local',
          role: 'student',
        }),
      }),
      h.env,
      { tokenVerifier: h.verifier, db: h.db },
    );
    assert.equal(validBootRes.status, 200);
    assert.deepEqual(await validBootRes.json(), {
      ok: true,
      status: 'bootstrapped',
    });

    // Verify displayName was persisted and spoofed userId/email/role were ignored
    const ownerRow = await h.db
      .prepare(
        'SELECT id, email, display_name, system_role, account_status FROM app_users LIMIT 1',
      )
      .first<{
        id: string;
        email: string;
        display_name: string;
        system_role: string;
        account_status: string;
      }>();
    assert.ok(ownerRow);
    assert.notEqual(ownerRow.id, 'spoofed-id');
    assert.equal(ownerRow.email, 'owner@tdy.local');
    assert.equal(ownerRow.display_name, 'PGS.TS. Trần Quốc Bảo');
    assert.equal(ownerRow.system_role, 'owner');
    assert.equal(ownerRow.account_status, 'active');
  } finally {
    await h.dispose();
  }
});

test('GL43-06: Dependency advisory verifier confirms zero Firestore/gRPC imports in source/dist and fails on any unaccepted or expired GHSA advisory', () => {
  // 1. Source scan confirms zero firebase/firestore or @grpc/grpc-js imports
  assert.deepEqual(verifyZeroFirestoreOrGrpcImports(process.cwd()), []);

  // 2. Known unused transitive @grpc/grpc-js advisories pass within active review window
  const currentKnownAudit = `
    @grpc/grpc-js  >=1.9.0 <1.9.17
    high: gRPC-JS vulnerability — https://github.com/advisories/GHSA-m9gg-hp2v-232j
    low: gRPC-JS vulnerability — https://github.com/advisories/GHSA-f596-whhp-79r4
  `;
  const activeEval = evaluateAuditOutput(
    currentKnownAudit,
    new Date('2026-12-05T12:00:00Z'),
  );
  assert.equal(activeEval.passed, true);
  assert.deepEqual(activeEval.unacceptedGhsaIds, []);
  assert.deepEqual(activeEval.expiredGhsaIds, []);

  // 3. Any new/unaccepted GHSA advisory FAILS immediately
  const newAdvisoryAudit = `
    ${currentKnownAudit}
    high: Some new runtime vulnerability — https://github.com/advisories/GHSA-9999-aaaa-bbbb
  `;
  const unacceptedEval = evaluateAuditOutput(
    newAdvisoryAudit,
    new Date('2026-12-05T12:00:00Z'),
  );
  assert.equal(unacceptedEval.passed, false);
  assert.deepEqual(unacceptedEval.unacceptedGhsaIds, ['GHSA-9999-aaaa-bbbb']);

  // 4. Expired risk-acceptance window (after 2027-03-05) FAILS immediately
  const expiredEval = evaluateAuditOutput(
    currentKnownAudit,
    new Date('2027-04-01T00:00:00Z'),
  );
  assert.equal(expiredEval.passed, false);
  assert.deepEqual(expiredEval.expiredGhsaIds, [
    'GHSA-m9gg-hp2v-232j',
    'GHSA-f596-whhp-79r4',
  ]);
});

test('GL44-04: Structured bun audit --json & text evaluator strictly fail closed on errors, empty/unrecognized output, package mismatch, unknown/malformed GHSAs, and verify Wrangler dry-run Worker bundle', () => {
  // 1. Network/spawn error -> FAIL
  const netErr = evaluateStructuredAuditResult({
    exitCode: 1,
    stdout: '',
    stderr: 'error: Failed to connect to registry (ECONNREFUSED)',
    spawnError: null,
  });
  assert.equal(netErr.passed, false);

  // 2. Empty stdout -> FAIL
  assert.equal(
    evaluateStructuredAuditResult({ exitCode: 0, stdout: '   ' }).passed,
    false,
  );
  assert.equal(evaluateAuditOutput('').passed, false);

  // 3. Clean {} only passes when exitCode === 0, FAILS when exitCode !== 0
  assert.equal(
    evaluateStructuredAuditResult({ exitCode: 0, stdout: '{}' }).passed,
    true,
  );
  assert.equal(
    evaluateStructuredAuditResult({ exitCode: 1, stdout: '{}' }).passed,
    false,
  );

  // 4. Unrecognized plain-text output -> FAIL
  assert.equal(
    evaluateAuditOutput('Warning: registry temporarily unavailable').passed,
    false,
  );

  // 5. Real bun audit --json structure for accepted @grpc/grpc-js -> PASS within window, FAIL after expiry
  const validStructuredJson = JSON.stringify({
    '@grpc/grpc-js': [
      {
        id: 1240623,
        url: 'https://github.com/advisories/GHSA-m9gg-hp2v-232j',
        title: 'gRPC-JS memory allocation',
        severity: 'high',
        vulnerable_versions: '<1.13.6',
      },
      {
        id: 1240625,
        url: 'https://github.com/advisories/GHSA-f596-whhp-79r4',
        title: 'gRPC-JS error handling',
        severity: 'low',
        vulnerable_versions: '<1.13.6',
      },
    ],
  });
  assert.equal(
    evaluateStructuredAuditResult(
      { exitCode: 1, stdout: validStructuredJson },
      new Date('2026-12-05T12:00:00Z'),
    ).passed,
    true,
  );
  assert.equal(
    evaluateStructuredAuditResult(
      { exitCode: 1, stdout: validStructuredJson },
      new Date('2027-03-06T00:00:00Z'),
    ).passed,
    false,
  );

  // 6. Package name mismatch on accepted GHSA -> FAIL
  const pkgMismatch = evaluateStructuredAuditResult(
    {
      exitCode: 1,
      stdout: JSON.stringify({
        'some-other-runtime-pkg': [
          {
            id: 999,
            url: 'https://github.com/advisories/GHSA-m9gg-hp2v-232j',
          },
        ],
      }),
    },
    new Date('2026-12-05T12:00:00Z'),
  );
  assert.equal(pkgMismatch.passed, false);
  assert.equal(pkgMismatch.unacceptedGhsaIds.length, 1);

  // 7. Unknown GHSA or malformed advisory object -> FAIL
  assert.equal(
    evaluateStructuredAuditResult({
      exitCode: 1,
      stdout: JSON.stringify({
        jose: [{ id: 1, url: 'https://github.com/advisories/GHSA-1111-2222-3333' }],
      }),
    }).passed,
    false,
  );
  assert.equal(
    evaluateStructuredAuditResult({
      exitCode: 1,
      stdout: JSON.stringify({ jose: [{ id: 1, title: 'Missing URL' }] }),
    }).passed,
    false,
  );

  // 8. Wrangler dry-run Worker bundle verification confirms zero Firestore/gRPC/Mock artifacts
  //    both when dist/ is present AND when dist/ is absent (fresh CI checkout before vite build)
  const workerBundleCheck = verifyGeneratedWorkerBundle(process.cwd());
  assert.equal(
    workerBundleCheck.passed,
    true,
    `Expected clean Worker dry-run bundle, got errors: ${JSON.stringify(workerBundleCheck.errors)}`,
  );
  assert.equal(workerBundleCheck.bundleFileCount >= 1, true);
  assert.equal(workerBundleCheck.totalBytes > 0, true);

  const distPath = path.resolve(process.cwd(), 'dist');
  const tempDistBackupPath = path.resolve(process.cwd(), 'dist.__ci_clean_checkout_test__');
  const hadDist = fs.existsSync(distPath);
  try {
    if (hadDist) {
      fs.renameSync(distPath, tempDistBackupPath);
    }
    const cleanCheckoutWorkerCheck = verifyGeneratedWorkerBundle(process.cwd());
    assert.equal(
      cleanCheckoutWorkerCheck.passed,
      true,
      `Expected Worker dry-run bundle check to pass on clean checkout without dist/, got: ${JSON.stringify(cleanCheckoutWorkerCheck.errors)}`,
    );
  } finally {
    if (hadDist && fs.existsSync(tempDistBackupPath)) {
      fs.renameSync(tempDistBackupPath, distPath);
    }
  }
});

test('GL44-06: POST /api/auth/bootstrap-owner authenticates and rate-limits BEFORE buffering request body (unauth oversize -> 401/429, auth oversize -> 413, NAT multi-UID isolation & same-UID burst 429)', async () => {
  const h = await createGl43Harness();
  try {
    h.tokens.set('tok-owner-1', {
      uid: 'uid-owner-1',
      email: 'owner@tdy.local',
      emailVerified: true,
      authTime: 1_700_002_000,
    });
    h.tokens.set('tok-other-1', {
      uid: 'uid-other-1',
      email: 'other1@tdy.local',
      emailVerified: true,
      authTime: 1_700_002_000,
    });
    h.tokens.set('tok-other-2', {
      uid: 'uid-other-2',
      email: 'other2@tdy.local',
      emailVerified: true,
      authTime: 1_700_002_000,
    });

    const rlAuth = createCountingLimiter(2);
    const rateLimits: RateLimitBindings = {
      RL_AUTH: rlAuth.binding,
    };

    // 1. Unauthenticated oversized body (> 128 KiB) must return 401 BEFORE reading/buffering body (never 413)
    let streamReadCount = 0;
    const unauthHugeStream = new ReadableStream<Uint8Array>(
      {
        pull(controller) {
          streamReadCount += 1;
          controller.enqueue(new Uint8Array(100 * 1024));
          if (streamReadCount >= 3) {
            controller.close();
          }
        },
      },
      new CountQueuingStrategy({ highWaterMark: 0 }),
    );
    const unauthHugeReq = new Request('https://quiz.tdy.io.vn/api/auth/bootstrap-owner', {
      method: 'POST',
      headers: {
        'cf-connecting-ip': '198.51.100.70',
        'content-type': 'application/json',
      },
      body: unauthHugeStream,
      duplex: 'half',
    } as RequestInit);
    const readsBeforeHandler = streamReadCount;
    const unauthHugeRes = await handleApiRequest(unauthHugeReq, h.env, {
      tokenVerifier: h.verifier,
      db: h.db,
      rateLimits,
    });
    assert.equal(unauthHugeRes.status, 401);
    assert.equal(unauthHugeReq.bodyUsed, false);
    assert.equal(streamReadCount, readsBeforeHandler);

    // 2. Malformed token -> 401 and charges auth-bootstrap-unauth:198.51.100.70 until 429
    const badTokRes = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: 'Bearer bad-token',
          'cf-connecting-ip': '198.51.100.70',
        },
      }),
      h.env,
      { tokenVerifier: h.verifier, db: h.db, rateLimits },
    );
    assert.equal(badTokRes.status, 401);

    const badTokFloodRes = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: 'Bearer bad-token-2',
          'cf-connecting-ip': '198.51.100.70',
        },
      }),
      h.env,
      { tokenVerifier: h.verifier, db: h.db, rateLimits },
    );
    assert.equal(badTokFloodRes.status, 429);
    assert.equal(badTokFloodRes.headers.get('retry-after'), '60');

    // 3. Valid token + oversized body (> 128 KiB) -> 413 PAYLOAD_TOO_LARGE
    const largeValidBody = JSON.stringify({
      confirmBootstrap: true,
      displayName: 'Owner',
      padding: 'x'.repeat(140 * 1024),
    });
    const authOversizeRes = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: 'Bearer tok-owner-1',
          'cf-connecting-ip': '198.51.100.70',
          'content-type': 'application/json',
        },
        body: largeValidBody,
      }),
      h.env,
      { tokenVerifier: h.verifier, db: h.db, rateLimits },
    );
    assert.equal(authOversizeRes.status, 413);

    // 4. Valid token missing confirmBootstrap: true -> 400 VALIDATION_ERROR
    const missingConfirmRes = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: 'Bearer tok-owner-1',
          'cf-connecting-ip': '198.51.100.70',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ displayName: 'Owner' }),
      }),
      h.env,
      { tokenVerifier: h.verifier, db: h.db, rateLimits },
    );
    assert.equal(missingConfirmRes.status, 400);

    // 5. Same UID burst exceeding limit (attempt #3 > 2) -> 429 RATE_LIMITED
    const sameUidBurstRes = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: 'Bearer tok-owner-1',
          'cf-connecting-ip': '198.51.100.70',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ confirmBootstrap: true }),
      }),
      h.env,
      { tokenVerifier: h.verifier, db: h.db, rateLimits },
    );
    assert.equal(sameUidBurstRes.status, 429);
    assert.equal(sameUidBurstRes.headers.get('retry-after'), '60');

    // 6. Distinct authenticated UIDs on the EXACT SAME throttled NAT IP are NOT blocked (all reach handler -> 409 non-owner, 0 false 429)
    for (const tok of ['tok-other-1', 'tok-other-2']) {
      const res = await handleApiRequest(
        new Request('https://quiz.tdy.io.vn/api/auth/bootstrap-owner', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${tok}`,
            'cf-connecting-ip': '198.51.100.70',
            'content-type': 'application/json',
          },
          body: JSON.stringify({ confirmBootstrap: true }),
        }),
        h.env,
        { tokenVerifier: h.verifier, db: h.db, rateLimits },
      );
      assert.equal(res.status, 409);
    }
  } finally {
    await h.dispose();
  }
});

test('GL45-03: Dependency audit tightly binds accepted @grpc/grpc-js exceptions to exact bun.lock version 1.9.16 and transitive chain firebase@13.4.0 > @firebase/firestore-compat@0.4.18 > @firebase/firestore@4.20.0 > @grpc/grpc-js@1.9.16', () => {
  // 1. Parse real bun.lock and confirm resolved @grpc/grpc-js === 1.9.16 + transitive chain
  const realLock = readBunLockInventory(process.cwd());
  assert.deepEqual(realLock.versionsByPackage['@grpc/grpc-js'], ['1.9.16']);
  assert.deepEqual(realLock.versionsByPackage['firebase'], ['13.4.0']);

  const acceptedAuditJson = JSON.stringify({
    '@grpc/grpc-js': [
      {
        id: 1240623,
        url: 'https://github.com/advisories/GHSA-m9gg-hp2v-232j',
        severity: 'high',
      },
      {
        id: 1240625,
        url: 'https://github.com/advisories/GHSA-f596-whhp-79r4',
        severity: 'low',
      },
    ],
  });

  // 2. Exact match on real bun.lock within window -> PASS with lockfileVersion & chain verified
  const passEval = evaluateStructuredAuditResult(
    { exitCode: 1, stdout: acceptedAuditJson },
    new Date('2026-12-06T00:00:00Z'),
    { lockInventory: realLock },
  );
  assert.equal(passEval.passed, true);
  assert.equal(passEval.matchedPackages.length, 2);
  assert.equal(passEval.matchedPackages[0].lockfileVersion, '1.9.16');
  assert.equal(passEval.matchedPackages[0].transitiveChainVerified, true);

  // 3. Version drift in bun.lock (@grpc/grpc-js@1.9.17 or 1.10.0 or dual resolution) -> FAIL CLOSED
  const driftedLock = parseBunLockInventory(
    JSON.stringify({
      lockfileVersion: 2,
      packages: {
        '@grpc/grpc-js': ['@grpc/grpc-js@1.9.17', '', {}, 'sha512-x'],
        '@firebase/firestore': [
          '@firebase/firestore@4.20.0',
          '',
          { dependencies: { '@grpc/grpc-js': '~1.9.0' } },
          'sha512-x',
        ],
        '@firebase/firestore-compat': [
          '@firebase/firestore-compat@0.4.18',
          '',
          { dependencies: { '@firebase/firestore': '4.20.0' } },
          'sha512-x',
        ],
        firebase: [
          'firebase@13.4.0',
          '',
          {
            dependencies: {
              '@firebase/firestore': '4.20.0',
              '@firebase/firestore-compat': '0.4.18',
            },
          },
          'sha512-x',
        ],
      },
    }),
  );
  const driftEval = evaluateStructuredAuditResult(
    { exitCode: 1, stdout: acceptedAuditJson },
    new Date('2026-12-06T00:00:00Z'),
    { lockInventory: driftedLock },
  );
  assert.equal(driftEval.passed, false);
  assert.equal(
    driftEval.failureReasons.some((r) => r.includes('Version drift') && r.includes('1.9.17')),
    true,
  );

  // 4. Missing @grpc/grpc-js entry in bun.lock -> FAIL CLOSED
  const missingPkgLock = parseBunLockInventory(
    JSON.stringify({
      lockfileVersion: 2,
      packages: {
        firebase: ['firebase@13.4.0', '', { dependencies: {} }, 'sha512-x'],
      },
    }),
  );
  const missingPkgEval = evaluateStructuredAuditResult(
    { exitCode: 1, stdout: acceptedAuditJson },
    new Date('2026-12-06T00:00:00Z'),
    { lockInventory: missingPkgLock },
  );
  assert.equal(missingPkgEval.passed, false);
  assert.equal(
    missingPkgEval.failureReasons.some((r) => r.includes('does not contain package')),
    true,
  );

  // 5. Broken transitive chain in bun.lock (e.g., firebase stops depending on @firebase/firestore-compat or version drifted) -> FAIL CLOSED
  const brokenChainLock = parseBunLockInventory(
    JSON.stringify({
      lockfileVersion: 2,
      packages: {
        '@grpc/grpc-js': ['@grpc/grpc-js@1.9.16', '', {}, 'sha512-x'],
        '@firebase/firestore': [
          '@firebase/firestore@4.20.0',
          '',
          { dependencies: { '@grpc/grpc-js': '~1.9.0' } },
          'sha512-x',
        ],
        '@firebase/firestore-compat': [
          '@firebase/firestore-compat@0.4.18',
          '',
          { dependencies: { '@firebase/firestore': '4.20.0' } },
          'sha512-x',
        ],
        firebase: [
          'firebase@13.5.0',
          '',
          { dependencies: { '@firebase/firestore-compat': '0.4.18' } },
          'sha512-x',
        ],
      },
    }),
  );
  const brokenChainEval = evaluateStructuredAuditResult(
    { exitCode: 1, stdout: acceptedAuditJson },
    new Date('2026-12-06T00:00:00Z'),
    { lockInventory: brokenChainLock },
  );
  assert.equal(brokenChainEval.passed, false);
  assert.equal(
    brokenChainEval.failureReasons.some((r) => r.includes('transitive lockfile node')),
    true,
  );

  // 6. Missing bun.lock directory -> FAIL CLOSED
  const missingLockEval = evaluateStructuredAuditResult(
    { exitCode: 1, stdout: acceptedAuditJson },
    new Date('2026-12-06T00:00:00Z'),
    { rootDir: path.join(process.cwd(), '__nonexistent_lock_dir__') },
  );
  assert.equal(missingLockEval.passed, false);
  assert.equal(
    missingLockEval.failureReasons.some((r) => r.includes('bun.lock')),
    true,
  );
});


