import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import {
  stripJsonComments,
  validatePublicHeadersContent,
  validateWranglerProductionConfig,
  validateWranglerStagingConfig,
} from '../../scripts/verifyDeploymentConfig';
import type { D1DatabaseLike } from '../../worker/auth/d1Types';
import type { TokenVerifier, VerifiedTokenIdentity } from '../../worker/authSession';
import type { RateLimitBindings } from '../../worker/api/rateLimit';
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

function makeStreamingJsonRequest(
  url: string,
  payloadString: string,
  options?: {
    method?: string;
    token?: string;
    spoofContentLength?: string | null;
  },
): Request {
  const encoder = new TextEncoder();
  const bytes = encoder.encode(payloadString);
  const chunkSize = 16 * 1024;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (let offset = 0; offset < bytes.byteLength; offset += chunkSize) {
        controller.enqueue(bytes.slice(offset, offset + chunkSize));
      }
      controller.close();
    },
  });

  const headers = new Headers();
  headers.set('content-type', 'application/json');
  if (options?.token) {
    headers.set('authorization', `Bearer ${options.token}`);
  }
  if (options?.spoofContentLength) {
    headers.set('content-length', options.spoofContentLength);
  }

  return new Request(url, {
    method: options?.method ?? 'POST',
    headers,
    body: stream,
    duplex: 'half',
  } as RequestInit & { duplex: 'half' });
}

async function createHardeningHarness() {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("ok"); } }',
      d1Databases: { DB: `gl-d1-${crypto.randomUUID()}` },
    }),
  );

  try {
    const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;
    await applySqlFile(db, MIGRATION_0001_PATH);
    await applySqlFile(db, MIGRATION_0002_PATH);
    await applySqlFile(db, MIGRATION_0003_PATH);
    await applySqlFile(db, MIGRATION_0004_PATH);

    const tokens = new Map<string, VerifiedTokenIdentity>();
    const verifier: TokenVerifier = {
      async verifyIdToken(token: string) {
        const identity = tokens.get(token);
        if (!identity) {
          throw new Error('Invalid token');
        }
        return identity;
      },
    };

    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: 'tdyquiz-hardening-proj',
      INITIAL_OWNER_EMAIL: 'owner@tdy.local',
    };

    const callApi = async (
      pathAndQuery: string,
      options?: {
        method?: string;
        token?: string;
        body?: unknown;
        headers?: Record<string, string>;
        rateLimits?: RateLimitBindings;
        initialOwnerEmail?: string | undefined;
      },
    ) => {
      const headers: Record<string, string> = { ...(options?.headers ?? {}) };
      if (options?.token) {
        headers.authorization = `Bearer ${options.token}`;
      }
      let bodyText: string | undefined;
      if (options?.body !== undefined) {
        headers['content-type'] = 'application/json';
        bodyText = JSON.stringify(options.body);
      }

      const res = await handleApiRequest(
        new Request(`https://quiz.tdy.io.vn${pathAndQuery}`, {
          method: options?.method ?? 'GET',
          headers,
          body: bodyText,
        }),
        env,
        {
          tokenVerifier: verifier,
          db,
          rateLimits: options?.rateLimits,
          ...(options && 'initialOwnerEmail' in options
            ? { initialOwnerEmail: options.initialOwnerEmail }
            : {}),
        },
      );

      const text = await res.text();
      return {
        status: res.status,
        headers: res.headers,
        text,
        json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
      };
    };

    return {
      mf,
      db,
      env,
      tokens,
      verifier,
      callApi,
      dispose: async () => {
        await mf.dispose();
      },
    };
  } catch (err) {
    await mf.dispose();
    throw err;
  }
}

test('Streaming 413 payload limits reject >128 KiB standard payloads (even with spoofed/missing Content-Length) and allow up to 512 KiB imports', async () => {
  const h = await createHardeningHarness();
  try {
    h.tokens.set('tok-owner', {
      uid: 'uid-owner',
      email: 'owner@tdy.local',
      emailVerified: true,
      authTime: 1_700_001_000,
    });

    await h.callApi('/api/auth/bootstrap-owner', {
      method: 'POST',
      token: 'tok-owner',
      body: { confirmBootstrap: true },
    });

    // 1. Spoofed small Content-Length (10 bytes) with 150 KiB streaming body -> 413 PAYLOAD_TOO_LARGE
    const largeStdPayload = JSON.stringify({
      code: 'CLS-OVER',
      name: 'x'.repeat(150 * 1024),
    });
    const spoofedReq = makeStreamingJsonRequest(
      'https://quiz.tdy.io.vn/api/classes',
      largeStdPayload,
      {
        method: 'POST',
        token: 'tok-owner',
        spoofContentLength: '10',
      },
    );
    const spoofedRes = await handleApiRequest(spoofedReq, h.env, {
      tokenVerifier: h.verifier,
      db: h.db,
    });
    assert.equal(spoofedRes.status, 413);
    const spoofedJson = (await spoofedRes.json()) as {
      error?: { code?: string };
    };
    assert.equal(spoofedJson.error?.code, 'PAYLOAD_TOO_LARGE');

    // 2. Missing Content-Length with 150 KiB streaming body on POST /api/auth/bootstrap-owner -> 413
    const oversizedBootstrapReq = makeStreamingJsonRequest(
      'https://quiz.tdy.io.vn/api/auth/bootstrap-owner',
      JSON.stringify({ padding: 'p'.repeat(150 * 1024) }),
      { method: 'POST', token: 'tok-owner' },
    );
    const oversizedBootstrapRes = await handleApiRequest(
      oversizedBootstrapReq,
      h.env,
      { tokenVerifier: h.verifier, db: h.db },
    );
    assert.equal(oversizedBootstrapRes.status, 413);

    // 3. Unauthenticated small non-JSON body on POST /api/auth/bootstrap-owner still yields 401 cleanly
    const unauthBootstrapRes = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/auth/bootstrap-owner', {
        method: 'POST',
        body: 'not-json',
      }),
      h.env,
      { tokenVerifier: h.verifier, db: h.db },
    );
    assert.equal(unauthBootstrapRes.status, 401);

    // 4. Import endpoint accepts ~200 KiB JSON (< 512 KiB) cleanly and rejects > 512 KiB with 413
    const valid200kImport = JSON.stringify({
      format: 'json',
      content: JSON.stringify([{ stem: 's'.repeat(180 * 1024) }]),
    });
    const okImportReq = makeStreamingJsonRequest(
      'https://quiz.tdy.io.vn/api/teacher/questions/import/preview',
      valid200kImport,
      { method: 'POST', token: 'tok-owner' },
    );
    const okImportRes = await handleApiRequest(okImportReq, h.env, {
      tokenVerifier: h.verifier,
      db: h.db,
    });
    assert.equal(okImportRes.status, 200);

    const over512kImport = JSON.stringify({
      format: 'json',
      content: JSON.stringify([{ stem: 's'.repeat(560 * 1024) }]),
    });
    const failImportReq = makeStreamingJsonRequest(
      'https://quiz.tdy.io.vn/api/teacher/questions/import/commit',
      over512kImport,
      { method: 'POST', token: 'tok-owner' },
    );
    const failImportRes = await handleApiRequest(failImportReq, h.env, {
      tokenVerifier: h.verifier,
      db: h.db,
    });
    assert.equal(failImportRes.status, 413);
  } finally {
    await h.dispose();
  }
});

test('Bulk allowlist rejects > 500 emails with 400 VALIDATION_ERROR without partial writes', async () => {
  const h = await createHardeningHarness();
  try {
    h.tokens.set('tok-owner', {
      uid: 'uid-owner',
      email: 'owner@tdy.local',
      emailVerified: true,
      authTime: 1_700_001_000,
    });
    await h.callApi('/api/auth/bootstrap-owner', {
      method: 'POST',
      token: 'tok-owner',
      body: { confirmBootstrap: true },
    });
    const cls = await h.callApi('/api/classes', {
      method: 'POST',
      token: 'tok-owner',
      body: { code: 'BULK-01', name: 'Bulk Class', academicYear: '2026-2027' },
    });
    const classId = (cls.json.class as { id: string }).id;

    const tooManyEmails = Array.from(
      { length: 501 },
      (_, idx) => `bulk${idx + 1}@student.tdy.local`,
    );
    const rejected = await h.callApi('/api/teacher/allowlist/bulk', {
      method: 'POST',
      token: 'tok-owner',
      body: { classId, rawEmails: tooManyEmails },
    });
    assert.equal(rejected.status, 400);

    const listRes = await h.callApi('/api/teacher/allowlist', {
      method: 'GET',
      token: 'tok-owner',
    });
    const entries = (listRes.json.entries as Array<{ email: string }>) ?? [];
    assert.equal(
      entries.some((e) => e.email === 'bulk1@student.tdy.local'),
      false,
    );
  } finally {
    await h.dispose();
  }
});

test('Rate limit bindings return 429 + Retry-After across auth, access-requests, teacher-admin, import, and attempts without leaking tokens', async () => {
  const h = await createHardeningHarness();
  try {
    h.tokens.set('tok-owner-rl', {
      uid: 'uid-owner-rl',
      email: 'owner@tdy.local',
      emailVerified: true,
      authTime: 1_700_001_000,
    });
    h.tokens.set('tok-student-rl', {
      uid: 'uid-student-rl',
      email: 'student.rl@tdy.local',
      emailVerified: true,
      authTime: 1_700_001_000,
    });

    await h.callApi('/api/auth/bootstrap-owner', {
      method: 'POST',
      token: 'tok-owner-rl',
      body: { confirmBootstrap: true },
    });

    const createLimiter = (maxAllowed: number) => {
      const counts = new Map<string, number>();
      return {
        async limit({ key }: { key: string }) {
          const next = (counts.get(key) ?? 0) + 1;
          counts.set(key, next);
          return { success: next <= maxAllowed };
        },
      };
    };

    const rateLimits: RateLimitBindings = {
      RL_AUTH: createLimiter(1),
      RL_ACCESS_REQUESTS: createLimiter(1),
      RL_TEACHER_ADMIN: createLimiter(1),
      RL_QUESTION_IMPORT: createLimiter(1),
      RL_ATTEMPTS: createLimiter(1),
    };

    // 1. RL_AUTH pre-auth on /api/auth/session
    const authOk = await h.callApi('/api/auth/session', {
      method: 'GET',
      token: 'tok-student-rl',
      headers: { 'cf-connecting-ip': '203.0.113.10' },
      rateLimits,
    });
    assert.equal(authOk.status, 200);
    const authLimited = await h.callApi('/api/auth/session', {
      method: 'GET',
      token: 'tok-student-rl',
      headers: { 'cf-connecting-ip': '203.0.113.10' },
      rateLimits,
    });
    assert.equal(authLimited.status, 429);
    assert.equal(authLimited.headers.get('retry-after'), '60');
    assert.equal(authLimited.headers.get('x-content-type-options'), 'nosniff');
    assert.equal(authLimited.text.includes('tok-student-rl'), false);

    // Create a seed class before applying RL_TEACHER_ADMIN so access request references an active class
    const seedCls = await h.callApi('/api/classes', {
      method: 'POST',
      token: 'tok-owner-rl',
      body: { code: 'RL-SEED', name: 'RL Seed Class', academicYear: '2026-2027' },
    });
    assert.equal(seedCls.status, 201);
    const seedClassId = (seedCls.json.class as { id: string }).id;

    // 2. RL_ACCESS_REQUESTS
    await h.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-student-rl',
      body: { displayName: 'RL Student' },
    });
    const req1 = await h.callApi('/api/access-requests', {
      method: 'POST',
      token: 'tok-student-rl',
      body: {
        displayName: 'RL Student',
        requestedClassId: seedClassId,
        note: 'First request',
      },
      rateLimits,
    });
    assert.equal(req1.status, 201);
    const reqLimited = await h.callApi('/api/access-requests', {
      method: 'POST',
      token: 'tok-student-rl',
      body: {
        displayName: 'RL Student',
        requestedClassId: seedClassId,
        note: 'Second request',
      },
      rateLimits,
    });
    assert.equal(reqLimited.status, 429);
    assert.equal(reqLimited.headers.get('retry-after'), '60');

    // 3. RL_TEACHER_ADMIN
    const cls1 = await h.callApi('/api/classes', {
      method: 'POST',
      token: 'tok-owner-rl',
      body: { code: 'RL-C1', name: 'RL Class 1', academicYear: '2026-2027' },
      rateLimits,
    });
    assert.equal(cls1.status, 201);
    const clsLimited = await h.callApi('/api/classes', {
      method: 'POST',
      token: 'tok-owner-rl',
      body: { code: 'RL-C2', name: 'RL Class 2', academicYear: '2026-2027' },
      rateLimits,
    });
    assert.equal(clsLimited.status, 429);

    // 4. RL_QUESTION_IMPORT
    const imp1 = await h.callApi('/api/teacher/questions/import/preview', {
      method: 'POST',
      token: 'tok-owner-rl',
      body: { format: 'json', content: JSON.stringify([{ stem: 'Preview row' }]) },
      rateLimits,
    });
    assert.equal(imp1.status, 200);
    const impLimited = await h.callApi('/api/teacher/questions/import/preview', {
      method: 'POST',
      token: 'tok-owner-rl',
      body: { format: 'json', content: JSON.stringify([{ stem: 'Preview row' }]) },
      rateLimits,
    });
    assert.equal(impLimited.status, 429);

    // 5. RL_ATTEMPTS
    const att1 = await h.callApi('/api/attempts/start', {
      method: 'POST',
      token: 'tok-owner-rl',
      body: { topicId: 'missing-topic' },
      rateLimits,
    });
    assert.notEqual(att1.status, 429);
    const attLimited = await h.callApi('/api/attempts/start', {
      method: 'POST',
      token: 'tok-owner-rl',
      body: { topicId: 'missing-topic' },
      rateLimits,
    });
    assert.equal(attLimited.status, 429);
    assert.equal(attLimited.text.includes('tok-owner-rl'), false);
  } finally {
    await h.dispose();
  }
});

test('Session revocation (POST /api/owner/users/:id/revoke-sessions) enforces RBAC, rejects stale tokens, and preserves 403 precedence over 401 when blocked', async () => {
  const h = await createHardeningHarness();
  try {
    h.tokens.set('tok-owner', {
      uid: 'uid-owner',
      email: 'owner@tdy.local',
      emailVerified: true,
      authTime: 1_700_000_100,
    });
    h.tokens.set('tok-sv-old', {
      uid: 'uid-sv-1',
      email: 'sv1@tdy.local',
      emailVerified: true,
      authTime: 1_700_000_200,
    });

    await h.callApi('/api/auth/bootstrap-owner', {
      method: 'POST',
      token: 'tok-owner',
      body: { confirmBootstrap: true },
    });

    const cls = await h.callApi('/api/classes', {
      method: 'POST',
      token: 'tok-owner',
      body: { code: 'REV-01', name: 'Revoke Class', academicYear: '2026-2027' },
    });
    const classId = (cls.json.class as { id: string }).id;

    await h.callApi('/api/teacher/allowlist', {
      method: 'POST',
      token: 'tok-owner',
      body: {
        email: 'sv1@tdy.local',
        displayName: 'SV One',
        classId,
        role: 'student',
        status: 'active',
      },
    });

    // Student initializes identity link
    const initRes = await h.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-sv-old',
      body: {},
    });
    assert.equal(initRes.status, 200);
    const svUserId = (initRes.json.user as { id: string }).id;

    // Non-owner cannot revoke sessions -> 403
    const nonOwnerRevoke = await h.callApi(
      `/api/owner/users/${svUserId}/revoke-sessions`,
      {
        method: 'POST',
        token: 'tok-sv-old',
      },
    );
    assert.equal(nonOwnerRevoke.status, 403);

    // Owner cannot revoke self -> 400
    const ownerRow = await h.db
      .prepare(`SELECT id FROM app_users WHERE email = 'owner@tdy.local'`)
      .first<{ id: string }>();
    const selfRevoke = await h.callApi(
      `/api/owner/users/${ownerRow?.id}/revoke-sessions`,
      {
        method: 'POST',
        token: 'tok-owner',
      },
    );
    assert.equal(selfRevoke.status, 400);

    // Unknown user -> 404
    const missingRevoke = await h.callApi(
      '/api/owner/users/non-existent-user/revoke-sessions',
      {
        method: 'POST',
        token: 'tok-owner',
      },
    );
    assert.equal(missingRevoke.status, 404);

    // Valid owner revocation of student -> 200 + audit log
    const revokeRes = await h.callApi(
      `/api/owner/users/${svUserId}/revoke-sessions`,
      {
        method: 'POST',
        token: 'tok-owner',
      },
    );
    assert.equal(revokeRes.status, 200);
    const minValidAuthTime = Number(revokeRes.json.minValidAuthTime);
    assert.equal(minValidAuthTime > 1_700_000_200, true);

    const auditRow = await h.db
      .prepare(
        `SELECT action, target_id FROM audit_logs WHERE action = 'USER_SESSIONS_REVOKED' AND target_id = ?1`,
      )
      .bind(svUserId)
      .first<{ action: string; target_id: string }>();
    assert.equal(auditRow?.action, 'USER_SESSIONS_REVOKED');

    // Old student token fails with 401 on /api/auth/session and business routes
    const staleSession = await h.callApi('/api/auth/session', {
      method: 'GET',
      token: 'tok-sv-old',
    });
    assert.equal(staleSession.status, 401);

    const staleCatalog = await h.callApi('/api/catalog', {
      method: 'GET',
      token: 'tok-sv-old',
    });
    assert.equal(staleCatalog.status, 401);

    // Refreshed student token (>= minValidAuthTime) succeeds
    h.tokens.set('tok-sv-fresh', {
      uid: 'uid-sv-1',
      email: 'sv1@tdy.local',
      emailVerified: true,
      authTime: minValidAuthTime + 5,
    });
    const freshCatalog = await h.callApi('/api/catalog', {
      method: 'GET',
      token: 'tok-sv-fresh',
    });
    assert.equal(freshCatalog.status, 200);

    // Block student globally -> even with stale authTime, business API returns 403 ACCOUNT_BLOCKED (not 401)
    const blockRes = await h.callApi(`/api/owner/users/${svUserId}/block`, {
      method: 'POST',
      token: 'tok-owner',
      body: { blocked: true },
    });
    assert.equal(blockRes.status, 200);

    const blockedOldToken = await h.callApi('/api/catalog', {
      method: 'GET',
      token: 'tok-sv-old',
    });
    assert.equal(blockedOldToken.status, 403);
    assert.equal(
      (blockedOldToken.json.error as { code?: string })?.code,
      'ACCOUNT_BLOCKED',
    );

    // Unblock clears min_valid_auth_time so student regains access
    const unblockRes = await h.callApi(`/api/owner/users/${svUserId}/block`, {
      method: 'POST',
      token: 'tok-owner',
      body: { blocked: false },
    });
    assert.equal(unblockRes.status, 200);
    const unblockedCatalog = await h.callApi('/api/catalog', {
      method: 'GET',
      token: 'tok-sv-fresh',
    });
    assert.equal(unblockedCatalog.status, 200);
  } finally {
    await h.dispose();
  }
});

test('Security invariants: IDOR protection, zero leaked answer keys in active attempt, tamper rejection, and 0-write GET /api/auth/session', async () => {
  const h = await createHardeningHarness();
  try {
    h.tokens.set('tok-owner', {
      uid: 'uid-owner',
      email: 'owner@tdy.local',
      emailVerified: true,
      authTime: 1_700_001_000,
    });
    h.tokens.set('tok-sv-a', {
      uid: 'uid-sv-a',
      email: 'sva@tdy.local',
      emailVerified: true,
      authTime: 1_700_001_000,
    });
    h.tokens.set('tok-sv-b', {
      uid: 'uid-sv-b',
      email: 'svb@tdy.local',
      emailVerified: true,
      authTime: 1_700_001_000,
    });

    await h.callApi('/api/auth/bootstrap-owner', {
      method: 'POST',
      token: 'tok-owner',
      body: { confirmBootstrap: true },
    });
    const cls = await h.callApi('/api/classes', {
      method: 'POST',
      token: 'tok-owner',
      body: { code: 'SEC-01', name: 'Security Class', academicYear: '2026-2027' },
    });
    const classId = (cls.json.class as { id: string }).id;
    const course = await h.callApi('/api/owner/courses', {
      method: 'POST',
      token: 'tok-owner',
      body: { code: 'SEC-C1', title: 'Security Course', classIds: [classId] },
    });
    const courseId = (course.json.course as { id: string }).id;
    const ch = await h.callApi('/api/owner/chapters', {
      method: 'POST',
      token: 'tok-owner',
      body: { courseId, title: 'Ch1' },
    });
    const chapterId = (ch.json.chapter as { id: string }).id;
    const les = await h.callApi('/api/owner/lessons', {
      method: 'POST',
      token: 'tok-owner',
      body: { chapterId, title: 'Les1' },
    });
    const lessonId = (les.json.lesson as { id: string }).id;
    const top = await h.callApi('/api/owner/topics', {
      method: 'POST',
      token: 'tok-owner',
      body: {
        courseId,
        chapterId,
        lessonId,
        title: 'Topic Sec',
        defaultPassThresholdPercent: 75,
      },
    });
    const topicId = (top.json.topic as { id: string }).id;

    // 4-option canonical SBA enforced on createQuestion
    const badOptionsQ = await h.callApi('/api/teacher/questions', {
      method: 'POST',
      token: 'tok-owner',
      body: {
        topicId,
        difficulty: 'easy',
        stem: 'Invalid 2-option question?',
        options: [
          { id: 'A', text: 'Opt A' },
          { id: 'B', text: 'Opt B' },
        ],
        correctOptionId: 'A',
        explanation: 'Exp',
        status: 'published',
      },
    });
    assert.equal(badOptionsQ.status, 400);

    await h.callApi('/api/teacher/questions', {
      method: 'POST',
      token: 'tok-owner',
      body: {
        topicId,
        difficulty: 'easy',
        stem: 'Valid 4-option question?',
        options: [
          { id: 'A', text: 'Opt A' },
          { id: 'B', text: 'Opt B' },
          { id: 'C', text: 'Opt C' },
          { id: 'D', text: 'Opt D' },
        ],
        correctOptionId: 'C',
        explanation: 'SECRET_EXPLANATION_SHOULD_NOT_LEAK',
        status: 'published',
      },
    });

    await h.callApi('/api/teacher/allowlist/bulk', {
      method: 'POST',
      token: 'tok-owner',
      body: { classId, rawEmails: ['sva@tdy.local', 'svb@tdy.local'] },
    });

    // Attempted role tamper during initialize stays 'student'
    const initA = await h.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-sv-a',
      body: { role: 'owner', systemRole: 'owner' },
    });
    assert.equal((initA.json.user as { role: string }).role, 'student');
    await h.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-sv-b',
      body: {},
    });

    // GET /api/auth/session invariance (0 writes even if unlinked email queried)
    const beforeAuditCount = (
      await h.db.prepare('SELECT COUNT(*) AS cnt FROM audit_logs').first<{ cnt: number }>()
    )?.cnt;
    h.tokens.set('tok-stranger', {
      uid: 'uid-stranger',
      email: 'stranger@tdy.local',
      emailVerified: true,
      authTime: 1_700_001_000,
    });
    const strangerSess = await h.callApi('/api/auth/session', {
      method: 'GET',
      token: 'tok-stranger',
    });
    assert.equal(strangerSess.status, 200);
    assert.equal(strangerSess.json.status, 'unregistered');
    const afterAuditCount = (
      await h.db.prepare('SELECT COUNT(*) AS cnt FROM audit_logs').first<{ cnt: number }>()
    )?.cnt;
    assert.equal(afterAuditCount, beforeAuditCount);

    // Start attempt as Student A with tampered threshold -> server uses 75% and strips answer keys
    const startRes = await h.callApi('/api/attempts/start', {
      method: 'POST',
      token: 'tok-sv-a',
      body: {
        topicId,
        passThresholdPercent: 1,
        config: { questionCount: 1, ratios: { easy: 100, medium: 0, hard: 0 } },
      },
    });
    assert.equal(startRes.status, 201);
    assert.equal(startRes.text.includes('correctOptionId'), false);
    assert.equal(startRes.text.includes('SECRET_EXPLANATION_SHOULD_NOT_LEAK'), false);
    const attempt = startRes.json.attempt as {
      id: string;
      config: { passThresholdPercent: number };
    };
    assert.equal(attempt.config.passThresholdPercent, 75);

    // Student B IDOR read/save/submit against Student A attempt -> 403
    const idorGet = await h.callApi(`/api/attempts/${attempt.id}`, {
      method: 'GET',
      token: 'tok-sv-b',
    });
    assert.equal(idorGet.status, 403);
    const idorSave = await h.callApi(`/api/attempts/${attempt.id}/responses`, {
      method: 'PUT',
      token: 'tok-sv-b',
      body: { questionId: 'any', selectedOptionId: 'C', clientRevision: 1 },
    });
    assert.equal(idorSave.status, 403);
    const idorSubmit = await h.callApi(`/api/attempts/${attempt.id}/submit`, {
      method: 'POST',
      token: 'tok-sv-b',
    });
    assert.equal(idorSubmit.status, 403);
  } finally {
    await h.dispose();
  }
});

test('Owner bootstrap negative matrix & deployment templates (production, staging, _headers) pass strict validation', async () => {
  const h = await createHardeningHarness();
  try {
    // 1. Missing token -> 401
    const noTok = await h.callApi('/api/auth/bootstrap-owner', { method: 'POST' });
    assert.equal(noTok.status, 401);

    // 2. Wrong method -> 405
    const wrongMethod = await h.callApi('/api/auth/bootstrap-owner', { method: 'GET' });
    assert.equal(wrongMethod.status, 405);

    // 3. Mismatched email -> 409 exact contract { ok: false, status: 'email_mismatch' }
    h.tokens.set('tok-other', {
      uid: 'uid-other',
      email: 'other@tdy.local',
      emailVerified: true,
      authTime: 1_700_001_000,
    });
    const mismatch = await h.callApi('/api/auth/bootstrap-owner', {
      method: 'POST',
      token: 'tok-other',
      body: { confirmBootstrap: true },
    });
    assert.equal(mismatch.status, 409);
    assert.deepEqual(mismatch.json, { ok: false, status: 'email_mismatch' });

    // 4. Invalid INITIAL_OWNER_EMAIL -> 500
    h.tokens.set('tok-owner', {
      uid: 'uid-owner',
      email: 'owner@tdy.local',
      emailVerified: true,
      authTime: 1_700_001_000,
    });
    const invalidEnv = await h.callApi('/api/auth/bootstrap-owner', {
      method: 'POST',
      token: 'tok-owner',
      initialOwnerEmail: 'not-an-email',
      body: { confirmBootstrap: true },
    });
    assert.equal(invalidEnv.status, 500);

    // 5. Wrangler production, staging, and public/_headers validators
    const prodTemplate = JSON.parse(
      stripJsonComments(
        fs.readFileSync(path.resolve(process.cwd(), 'wrangler.production.jsonc.example'), 'utf8'),
      ),
    ) as Record<string, unknown>;
    assert.equal(
      validateWranglerProductionConfig(prodTemplate, { allowTemplatePlaceholders: true }).valid,
      true,
    );

    const stagingTemplate = JSON.parse(
      stripJsonComments(
        fs.readFileSync(path.resolve(process.cwd(), 'wrangler.staging.jsonc.example'), 'utf8'),
      ),
    ) as Record<string, unknown>;
    assert.equal(
      validateWranglerStagingConfig(stagingTemplate, { allowTemplatePlaceholders: true }).valid,
      true,
    );
    // Staging must reject production domain if injected
    const badStaging = {
      ...stagingTemplate,
      routes: [{ pattern: 'quiz.tdy.io.vn', custom_domain: true }],
    };
    assert.equal(
      validateWranglerStagingConfig(badStaging, { allowTemplatePlaceholders: true }).valid,
      false,
    );

    const headersRaw = fs.readFileSync(path.resolve(process.cwd(), 'public', '_headers'), 'utf8');
    assert.deepEqual(validatePublicHeadersContent(headersRaw), []);
  } finally {
    await h.dispose();
  }
});
