import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import {
  CANONICAL_STAGING_LOAD_TEST_ENV_VARS,
  formatStagingCliError,
  isForbiddenProductionHostname,
  runStagingLoadTest,
  sanitizeErrorMessage,
  StagingGuardError,
  validateStagingLoadTestConfig,
  type FetchLike,
  type StagingCcuLevel,
} from '../../scripts/loadTestStaging';

function makeSyntheticTokens(count: number, prefix = 'synthetic-staging-tok-'): string[] {
  return Array.from({ length: count }, (_, idx) => `${prefix}${idx + 1}`);
}

function makeBaseEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    LOAD_TEST_TARGET: 'staging',
    LOAD_TEST_CONFIRM: 'STAGING_ONLY',
    LOAD_TEST_BASE_URL: 'https://tdyquiz-staging.example.workers.dev',
    LOAD_TEST_STAGING_ALLOWLIST: 'tdyquiz-staging.example.workers.dev',
    LOAD_TEST_CCU: '50',
    LOAD_TEST_TIMEOUT_MS: '5000',
    LOAD_TEST_TOKENS_JSON: JSON.stringify(makeSyntheticTokens(50)),
    ...overrides,
  };
}

interface MockStagingController {
  fetchImpl: FetchLike;
  getStartAttemptCalls: () => number;
}

function createMockStagingFetch(options?: {
  healthStatus?: number;
  healthBody?: Record<string, unknown>;
  readyStatus?: number;
  readyBody?: Record<string, unknown>;
  redirectOnPath?: string;
  redirectLocation?: string;
  failInitForToken?: (token: string) => { status: number; body: Record<string, unknown> } | null;
  failTopicsForToken?: (token: string) => { status: number; body: Record<string, unknown> } | null;
  failSubmitForToken?: string;
  failSubmitStatus?: number;
  failSubmitBody?: Record<string, unknown>;
  throwNetworkErrorOnPath?: { path: string; message: string };
  delayMsOnPath?: { path: string; delayMs: number };
  accountStatus?: string;
  accountStatusForToken?: (token: string) => string;
  userIdForToken?: (token: string) => string | undefined;
  topics?: Array<Record<string, unknown>>;
  topicsForToken?: (token: string) => Array<Record<string, unknown>>;
}): MockStagingController {
  const attemptsById = new Map<
    string,
    {
      token: string;
      topicId: string;
      questions: Array<{ id: string; options: Array<{ id: string; text: string }> }>;
      answers: Map<string, string>;
      submitted: boolean;
      result?: Record<string, unknown>;
    }
  >();
  let startAttemptCalls = 0;

  const fetchImpl: FetchLike = async (input, init) => {
    const urlStr = String(input);
    const parsed = new URL(urlStr);
    const pathname = parsed.pathname;
    const method = (init?.method ?? 'GET').toUpperCase();

    if (options?.throwNetworkErrorOnPath && pathname.includes(options.throwNetworkErrorOnPath.path)) {
      throw new Error(options.throwNetworkErrorOnPath.message);
    }

    if (options?.delayMsOnPath && pathname.includes(options.delayMsOnPath.path)) {
      await new Promise<void>((resolve, reject) => {
        const timer = setTimeout(resolve, options.delayMsOnPath!.delayMs);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(timer);
          const err = new Error('The operation was aborted due to timeout');
          err.name = 'AbortError';
          reject(err);
        });
      });
    }

    if (options?.redirectOnPath && pathname === options.redirectOnPath) {
      return new Response(null, {
        status: 302,
        headers: {
          location: options.redirectLocation ?? 'https://evil-outside-host.example.com/steal',
        },
      });
    }

    if (pathname === '/api/health') {
      return new Response(JSON.stringify(options?.healthBody ?? { ok: true }), {
        status: options?.healthStatus ?? 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (pathname === '/api/ready') {
      return new Response(
        JSON.stringify(options?.readyBody ?? { ok: true, ready: true, status: 'ready' }),
        {
          status: options?.readyStatus ?? 200,
          headers: { 'content-type': 'application/json' },
        },
      );
    }

    const authHeader =
      init?.headers && !Array.isArray(init.headers)
        ? (init.headers as Record<string, string>).authorization ?? ''
        : '';
    const token = authHeader.replace(/^Bearer\s+/i, '');

    if (pathname === '/api/auth/initialize' && method === 'POST') {
      const failInit = options?.failInitForToken?.(token);
      if (failInit) {
        return new Response(JSON.stringify(failInit.body), {
          status: failInit.status,
          headers: { 'content-type': 'application/json' },
        });
      }
      const status = options?.accountStatusForToken
        ? options.accountStatusForToken(token)
        : options?.accountStatus ?? 'active';
      const userId = options?.userIdForToken ? options.userIdForToken(token) : `usr-${token}`;
      const userPayload =
        userId !== undefined
          ? { id: userId, role: 'student', accessStatus: status === 'active' ? 'active' : status }
          : { role: 'student', accessStatus: status === 'active' ? 'active' : status };
      return new Response(
        JSON.stringify({
          ok: true,
          status,
          user: userPayload,
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (pathname === '/api/topics' && method === 'GET') {
      const failTopics = options?.failTopicsForToken?.(token);
      if (failTopics) {
        return new Response(JSON.stringify(failTopics.body), {
          status: failTopics.status,
          headers: { 'content-type': 'application/json' },
        });
      }
      const topicsList = options?.topicsForToken
        ? options.topicsForToken(token)
        : options?.topics ?? [
            {
              id: 'topic-staging-1',
              title: 'Staging Topic 1',
              questionCounts: { easy: 2, medium: 2, hard: 1, total: 5 },
              defaultQuestionCount: 3,
            },
          ];
      return new Response(JSON.stringify({ topics: topicsList }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    if (pathname === '/api/attempts/start' && method === 'POST') {
      startAttemptCalls += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as { topicId?: string };
      const attemptId = `att-${crypto.randomUUID()}`;
      const questions = [
        { id: 'q1', options: [{ id: 'A', text: 'A1' }, { id: 'B', text: 'B1' }] },
        { id: 'q2', options: [{ id: 'A', text: 'A2' }, { id: 'B', text: 'B2' }] },
        { id: 'q3', options: [{ id: 'A', text: 'A3' }, { id: 'B', text: 'B3' }] },
      ];
      attemptsById.set(attemptId, {
        token,
        topicId: body.topicId ?? 'topic-staging-1',
        questions,
        answers: new Map(),
        submitted: false,
      });
      return new Response(
        JSON.stringify({
          attempt: { id: attemptId, topicId: body.topicId, status: 'in_progress' },
          questions,
        }),
        { status: 201, headers: { 'content-type': 'application/json' } },
      );
    }

    const respMatch = /^\/api\/attempts\/([^/]+)\/responses$/.exec(pathname);
    if (respMatch && method === 'PUT') {
      const att = attemptsById.get(decodeURIComponent(respMatch[1]));
      if (!att) {
        return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Missing' } }), {
          status: 404,
        });
      }
      const body = JSON.parse(String(init?.body ?? '{}')) as {
        questionId: string;
        selectedOptionId: string;
        clientRevision: number;
      };
      att.answers.set(body.questionId, body.selectedOptionId);
      return new Response(
        JSON.stringify({ applied: true, stale: false, revision: body.clientRevision }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    const subMatch = /^\/api\/attempts\/([^/]+)\/submit$/.exec(pathname);
    if (subMatch && method === 'POST') {
      if (options?.failSubmitForToken && token === options.failSubmitForToken) {
        return new Response(
          JSON.stringify(
            options.failSubmitBody ?? {
              error: { code: 'INTERNAL_ERROR', message: 'Simulated API 500 failure' },
            },
          ),
          { status: options.failSubmitStatus ?? 500 },
        );
      }
      const attemptId = decodeURIComponent(subMatch[1]);
      const att = attemptsById.get(attemptId);
      if (!att) {
        return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Missing' } }), {
          status: 404,
        });
      }
      att.submitted = true;
      const totalQuestions = att.questions.length;
      const correctCount = att.answers.size;
      const unansweredCount = totalQuestions - correctCount;
      const scorePercent = Math.round((correctCount / totalQuestions) * 100);
      att.result = {
        attemptId,
        topicId: att.topicId,
        totalQuestions,
        correctCount,
        incorrectCount: 0,
        unansweredCount,
        scorePercent,
        passThresholdPercent: 60,
        passed: scorePercent >= 60,
      };
      return new Response(JSON.stringify(att.result), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    const resMatch = /^\/api\/results\/([^/]+)$/.exec(pathname);
    if (resMatch && method === 'GET') {
      const attemptId = decodeURIComponent(resMatch[1]);
      const att = attemptsById.get(attemptId);
      if (!att?.result) {
        return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Missing' } }), {
          status: 404,
        });
      }
      return new Response(JSON.stringify(att.result), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }

    return new Response(JSON.stringify({ error: { code: 'NOT_FOUND', message: 'Unknown path' } }), {
      status: 404,
    });
  };

  return {
    fetchImpl,
    getStartAttemptCalls: () => startAttemptCalls,
  };
}

test('Staging runner guards reject missing/invalid LOAD_TEST_TARGET, HTTP, invalid URL, non-allowlisted host, production host, and tdy.io.vn subdomains', () => {
  // 1. Missing LOAD_TEST_TARGET
  assert.throws(
    () => validateStagingLoadTestConfig(makeBaseEnv({ LOAD_TEST_TARGET: undefined })),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'MISSING_TARGET',
  );

  // 2. Non-staging target
  assert.throws(
    () => validateStagingLoadTestConfig(makeBaseEnv({ LOAD_TEST_TARGET: 'production' })),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'INVALID_TARGET',
  );

  // 3. HTTP URL (must be HTTPS)
  assert.throws(
    () =>
      validateStagingLoadTestConfig(
        makeBaseEnv({ LOAD_TEST_BASE_URL: 'http://tdyquiz-staging.example.workers.dev' }),
      ),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'NON_HTTPS_URL',
  );

  // 4. Invalid URL
  assert.throws(
    () => validateStagingLoadTestConfig(makeBaseEnv({ LOAD_TEST_BASE_URL: 'not a valid url' })),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'INVALID_URL',
  );

  // 5. Hostname not in allowlist
  assert.throws(
    () =>
      validateStagingLoadTestConfig(
        makeBaseEnv({
          LOAD_TEST_BASE_URL: 'https://other-staging.example.workers.dev',
          LOAD_TEST_STAGING_ALLOWLIST: 'tdyquiz-staging.example.workers.dev',
        }),
      ),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'HOST_NOT_ALLOWLISTED',
  );

  // 6. Exact production hostname (quiz.tdy.io.vn & tdy.io.vn)
  assert.equal(isForbiddenProductionHostname('quiz.tdy.io.vn'), true);
  assert.equal(isForbiddenProductionHostname('tdy.io.vn'), true);
  assert.throws(
    () =>
      validateStagingLoadTestConfig(
        makeBaseEnv({
          LOAD_TEST_BASE_URL: 'https://quiz.tdy.io.vn',
          LOAD_TEST_STAGING_ALLOWLIST: 'quiz.tdy.io.vn',
        }),
      ),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'PRODUCTION_HOST_FORBIDDEN',
  );
  assert.throws(
    () =>
      validateStagingLoadTestConfig(
        makeBaseEnv({
          LOAD_TEST_BASE_URL: 'https://tdy.io.vn',
          LOAD_TEST_STAGING_ALLOWLIST: 'tdy.io.vn',
        }),
      ),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'PRODUCTION_HOST_FORBIDDEN',
  );

  // 7. ANY subdomain of tdy.io.vn (even if listed in allowlist!)
  assert.equal(isForbiddenProductionHostname('staging.tdy.io.vn'), true);
  assert.equal(isForbiddenProductionHostname('a.b.tdy.io.vn'), true);
  assert.throws(
    () =>
      validateStagingLoadTestConfig(
        makeBaseEnv({
          LOAD_TEST_BASE_URL: 'https://staging.tdy.io.vn',
          LOAD_TEST_STAGING_ALLOWLIST: 'staging.tdy.io.vn',
        }),
      ),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'PRODUCTION_HOST_FORBIDDEN',
  );
  assert.throws(
    () =>
      validateStagingLoadTestConfig(
        makeBaseEnv({
          LOAD_TEST_BASE_URL: 'https://tdyquiz-staging.example.workers.dev',
          LOAD_TEST_STAGING_ALLOWLIST: 'tdyquiz-staging.example.workers.dev,staging.tdy.io.vn',
        }),
      ),
    (err: unknown) =>
      err instanceof StagingGuardError && err.code === 'PRODUCTION_HOST_IN_ALLOWLIST',
  );
});

test('Staging runner validates token JSON, rejects empty/non-string tokens, enforces CCU (50/100/150) distinct token count, and never leaks tokens', () => {
  // Invalid JSON
  assert.throws(
    () => validateStagingLoadTestConfig(makeBaseEnv({ LOAD_TEST_TOKENS_JSON: '{bad json' })),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'INVALID_TOKENS_JSON',
  );

  // Empty string token or non-string element
  assert.throws(
    () =>
      validateStagingLoadTestConfig(
        makeBaseEnv({ LOAD_TEST_TOKENS_JSON: JSON.stringify(['', ...makeSyntheticTokens(49)]) }),
      ),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'INVALID_TOKEN_ELEMENT',
  );
  assert.throws(
    () =>
      validateStagingLoadTestConfig(
        makeBaseEnv({ LOAD_TEST_TOKENS_JSON: JSON.stringify([12345, ...makeSyntheticTokens(49)]) }),
      ),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'INVALID_TOKEN_ELEMENT',
  );

  // Insufficient distinct tokens for CCU=100 (even with duplicates)
  assert.throws(
    () =>
      validateStagingLoadTestConfig(
        makeBaseEnv({
          LOAD_TEST_CCU: '100',
          LOAD_TEST_TOKENS_JSON: JSON.stringify([
            ...makeSyntheticTokens(50),
            ...makeSyntheticTokens(50),
          ]),
        }),
      ),
    (err: unknown) =>
      err instanceof StagingGuardError && err.code === 'INSUFFICIENT_DISTINCT_TOKENS',
  );

  // Unsupported CCU value rejected
  assert.throws(
    () => validateStagingLoadTestConfig(makeBaseEnv({ LOAD_TEST_CCU: '75' })),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'INVALID_CCU',
  );

  // Valid 100 and 150 CCU configs accepted
  const cfg100 = validateStagingLoadTestConfig(
    makeBaseEnv({
      LOAD_TEST_CCU: '100',
      LOAD_TEST_TOKENS_JSON: JSON.stringify(makeSyntheticTokens(100)),
    }),
  );
  assert.equal(cfg100.ccu, 100);
  assert.equal(cfg100.tokens.length, 100);

  const cfg150 = validateStagingLoadTestConfig(
    makeBaseEnv({
      LOAD_TEST_CCU: '150',
      LOAD_TEST_TOKENS_JSON: JSON.stringify(makeSyntheticTokens(150)),
    }),
  );
  assert.equal(cfg150.ccu, 150);
  assert.equal(cfg150.tokens.length, 150);
});

test('Staging runner refuses redirects outside allowlist, failed health/ready preflight, and unprovisioned staging data without starting any attempt', async () => {
  // Redirect to external hostname on /api/health
  const redirMock = createMockStagingFetch({
    redirectOnPath: '/api/health',
    redirectLocation: 'https://quiz.tdy.io.vn/api/health',
  });
  await assert.rejects(
    () => runStagingLoadTest({ env: makeBaseEnv(), fetchImpl: redirMock.fetchImpl }),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'REDIRECT_BLOCKED',
  );
  assert.equal(redirMock.getStartAttemptCalls(), 0);

  // Health probe failure (503)
  const healthMock = createMockStagingFetch({ healthStatus: 503, healthBody: { ok: false } });
  await assert.rejects(
    () => runStagingLoadTest({ env: makeBaseEnv(), fetchImpl: healthMock.fetchImpl }),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'PREFLIGHT_HEALTH_FAILED',
  );
  assert.equal(healthMock.getStartAttemptCalls(), 0);

  // Ready probe failure (ready: false)
  const readyMock = createMockStagingFetch({ readyStatus: 503, readyBody: { ready: false } });
  await assert.rejects(
    () => runStagingLoadTest({ env: makeBaseEnv(), fetchImpl: readyMock.fetchImpl }),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'PREFLIGHT_READY_FAILED',
  );
  assert.equal(readyMock.getStartAttemptCalls(), 0);

  // Unprovisioned staging account returns actionable setup guidance instead of bootstrapping
  const bootstrapMock = createMockStagingFetch({ accountStatus: 'owner_bootstrap_required' });
  await assert.rejects(
    () => runStagingLoadTest({ env: makeBaseEnv(), fetchImpl: bootstrapMock.fetchImpl }),
    (err: unknown) =>
      err instanceof StagingGuardError &&
      err.code === 'STAGING_ACCOUNT_NOT_READY' &&
      Boolean(err.guidance),
  );
  assert.equal(bootstrapMock.getStartAttemptCalls(), 0);

  // Empty topics list refused with actionable setup guidance
  const emptyTopicsMock = createMockStagingFetch({ topics: [] });
  await assert.rejects(
    () => runStagingLoadTest({ env: makeBaseEnv(), fetchImpl: emptyTopicsMock.fetchImpl }),
    (err: unknown) =>
      err instanceof StagingGuardError &&
      err.code === 'STAGING_TOPIC_NOT_READY' &&
      Boolean(err.guidance),
  );
  assert.equal(emptyTopicsMock.getStartAttemptCalls(), 0);
});

test('Phase C.0.2 (Test D): Staging preflight enforces real user ID uniqueness, active status, and topic access across ALL accounts before creating any attempt', async () => {
  // 1. 50 DIFFERENT token strings that ALL resolve to the SAME user ID -> REFUSED before workload
  const sameUserMock = createMockStagingFetch({
    userIdForToken: () => 'usr-shared-single-account',
  });
  await assert.rejects(
    () => runStagingLoadTest({ env: makeBaseEnv({ LOAD_TEST_CCU: '50' }), fetchImpl: sameUserMock.fetchImpl }),
    (err: unknown) =>
      err instanceof StagingGuardError &&
      err.code === 'DUPLICATE_STAGING_USER_ID' &&
      Boolean(err.guidance),
  );
  assert.equal(sameUserMock.getStartAttemptCalls(), 0);

  // 2. 50 DIFFERENT token strings where only 2 tokens share 1 user ID (49 unique IDs) -> REFUSED
  const partialDupMock = createMockStagingFetch({
    userIdForToken: (tok) => (tok === 'synthetic-staging-tok-50' ? 'usr-synthetic-staging-tok-1' : `usr-${tok}`),
  });
  await assert.rejects(
    () => runStagingLoadTest({ env: makeBaseEnv({ LOAD_TEST_CCU: '50' }), fetchImpl: partialDupMock.fetchImpl }),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'DUPLICATE_STAGING_USER_ID',
  );
  assert.equal(partialDupMock.getStartAttemptCalls(), 0);

  // 3. One late account (#37) is 'pending' -> REFUSED before workload
  const pendingMock = createMockStagingFetch({
    accountStatusForToken: (tok) => (tok === 'synthetic-staging-tok-37' ? 'pending' : 'active'),
  });
  await assert.rejects(
    () => runStagingLoadTest({ env: makeBaseEnv({ LOAD_TEST_CCU: '50' }), fetchImpl: pendingMock.fetchImpl }),
    (err: unknown) =>
      err instanceof StagingGuardError &&
      err.code === 'STAGING_ACCOUNT_NOT_READY' &&
      err.message.includes('#37'),
  );
  assert.equal(pendingMock.getStartAttemptCalls(), 0);

  // 4. One late account (#49) is 'blocked' -> REFUSED before workload
  const blockedMock = createMockStagingFetch({
    accountStatusForToken: (tok) => (tok === 'synthetic-staging-tok-49' ? 'blocked' : 'active'),
  });
  await assert.rejects(
    () => runStagingLoadTest({ env: makeBaseEnv({ LOAD_TEST_CCU: '50' }), fetchImpl: blockedMock.fetchImpl }),
    (err: unknown) =>
      err instanceof StagingGuardError &&
      err.code === 'STAGING_ACCOUNT_NOT_READY' &&
      err.message.includes('#49'),
  );
  assert.equal(blockedMock.getStartAttemptCalls(), 0);

  // 5. One account (#42) cannot access target topic in GET /api/topics -> REFUSED before workload
  const noTopicAccessMock = createMockStagingFetch({
    topicsForToken: (tok) =>
      tok === 'synthetic-staging-tok-42'
        ? [{ id: 'other-topic-only', title: 'Other', questionCounts: { total: 5 } }]
        : [{ id: 'topic-staging-1', title: 'Staging Topic 1', questionCounts: { total: 5 } }],
  });
  await assert.rejects(
    () => runStagingLoadTest({ env: makeBaseEnv({ LOAD_TEST_CCU: '50' }), fetchImpl: noTopicAccessMock.fetchImpl }),
    (err: unknown) =>
      err instanceof StagingGuardError &&
      err.code === 'STAGING_TOPIC_ACCESS_DENIED' &&
      err.message.includes('#42'),
  );
  assert.equal(noTopicAccessMock.getStartAttemptCalls(), 0);

  // 6. One account (#15) returns response missing user.id -> REFUSED before workload
  const missingUidMock = createMockStagingFetch({
    userIdForToken: (tok) => (tok === 'synthetic-staging-tok-15' ? undefined : `usr-${tok}`),
  });
  await assert.rejects(
    () => runStagingLoadTest({ env: makeBaseEnv({ LOAD_TEST_CCU: '50' }), fetchImpl: missingUidMock.fetchImpl }),
    (err: unknown) =>
      err instanceof StagingGuardError &&
      err.code === 'STAGING_USER_ID_MISSING' &&
      err.message.includes('#15'),
  );
  assert.equal(missingUidMock.getStartAttemptCalls(), 0);

  // 7. 50 distinct tokens mapping to 50 distinct user IDs -> preflight PASS & workload executes
  const validMock = createMockStagingFetch();
  const report = await runStagingLoadTest({
    env: makeBaseEnv({ LOAD_TEST_CCU: '50' }),
    fetchImpl: validMock.fetchImpl,
  });
  assert.equal(report.status, 'PASS');
  assert.equal(report.distinctUserIdsVerified, 50);
  assert.equal(validMock.getStartAttemptCalls(), 50);
});

test('Phase C.0.2 (Test E): Token redaction strips reflected synthetic tokens across /api/auth/initialize, /api/topics, redirects, network errors, workload errors, and CLI stderr output', async () => {
  const syntheticJwtToken =
    'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJzeW50aGV0aWNfdXNlcjEifQ.syntheticSignatureValue0001';
  const baseTokens = [syntheticJwtToken, ...makeSyntheticTokens(49, 'synthetic-redact-tok-')];
  const env = makeBaseEnv({
    LOAD_TEST_CCU: '50',
    LOAD_TEST_TOKENS_JSON: JSON.stringify(baseTokens),
  });

  const assertNoTokenLeak = (text: string) => {
    assert.equal(text.includes(syntheticJwtToken), false);
    assert.equal(text.includes('synthetic-redact-tok-'), false);
    assert.equal(text.includes('syntheticSignatureValue0001'), false);
  };

  // 1. Server reflects synthetic token inside /api/auth/initialize JSON error message
  const initEchoMock = createMockStagingFetch({
    failInitForToken: (tok) =>
      tok === baseTokens[3]
        ? {
            status: 401,
            body: {
              error: {
                code: 'UNAUTHORIZED',
                message: `Rejected credential Bearer ${tok} and raw=${tok}`,
              },
            },
          }
        : null,
  });
  try {
    await runStagingLoadTest({ env, fetchImpl: initEchoMock.fetchImpl });
    assert.fail('Expected preflight to reject reflected /api/auth/initialize error');
  } catch (err) {
    assert.ok(err instanceof StagingGuardError);
    assert.equal(err.code, 'STAGING_ACCOUNT_NOT_READY');
    assertNoTokenLeak(err.message);
    assertNoTokenLeak(err.guidance ?? '');
    assertNoTokenLeak(formatStagingCliError(err, env));
    assert.equal(err.message.includes('[REDACTED_TOKEN]'), true);
  }

  // 2. Server reflects synthetic token inside /api/topics JSON error message
  const topicsEchoMock = createMockStagingFetch({
    failTopicsForToken: (tok) =>
      tok === syntheticJwtToken
        ? {
            status: 403,
            body: {
              error: {
                code: 'FORBIDDEN',
                message: `Token ${syntheticJwtToken} denied for topics`,
              },
            },
          }
        : null,
  });
  try {
    await runStagingLoadTest({ env, fetchImpl: topicsEchoMock.fetchImpl });
    assert.fail('Expected preflight to reject reflected /api/topics error');
  } catch (err) {
    assert.ok(err instanceof StagingGuardError);
    assert.equal(err.code, 'STAGING_TOPICS_FETCH_FAILED');
    assertNoTokenLeak(err.message);
    assertNoTokenLeak(formatStagingCliError(err, env));
  }

  // 3. Server reflects synthetic token inside workload HTTP 500 error response
  const workloadEchoMock = createMockStagingFetch({
    failSubmitForToken: baseTokens[2],
    failSubmitStatus: 500,
    failSubmitBody: {
      error: {
        code: 'INTERNAL_ERROR',
        message: `SQLITE_CONSTRAINT: FOREIGN KEY failed while processing Bearer ${baseTokens[2]} (${syntheticJwtToken})`,
      },
    },
  });
  const workloadReport = await runStagingLoadTest({ env, fetchImpl: workloadEchoMock.fetchImpl });
  assert.equal(workloadReport.status, 'FAIL');
  assert.equal(workloadReport.foreignKeyErrorCount, 1);
  const serializedReport = JSON.stringify(workloadReport);
  assertNoTokenLeak(serializedReport);
  assert.equal(serializedReport.includes('[REDACTED_TOKEN]'), true);

  // 4. Redirect Location header containing synthetic token
  const redirectEchoMock = createMockStagingFetch({
    redirectOnPath: '/api/topics',
    redirectLocation: `https://evil.example.com/steal?t=${encodeURIComponent(syntheticJwtToken)}`,
  });
  try {
    await runStagingLoadTest({ env, fetchImpl: redirectEchoMock.fetchImpl });
    assert.fail('Expected redirect to be blocked');
  } catch (err) {
    assert.ok(err instanceof StagingGuardError);
    assert.equal(err.code, 'REDIRECT_BLOCKED');
    assertNoTokenLeak(err.message);
    assertNoTokenLeak(formatStagingCliError(err, env));
  }

  // 5. Network error echoing synthetic token
  const netErrMock = createMockStagingFetch({
    throwNetworkErrorOnPath: {
      path: '/submit',
      message: `ECONNRESET while sending Authorization: Bearer ${baseTokens[5]} and ${syntheticJwtToken}`,
    },
  });
  const netErrReport = await runStagingLoadTest({ env, fetchImpl: netErrMock.fetchImpl });
  assert.equal(netErrReport.status, 'FAIL');
  assert.equal(netErrReport.networkErrors, 50);
  assertNoTokenLeak(JSON.stringify(netErrReport));

  // 6. Direct sanitizer + unexpected CLI error formatting check
  const directSanitized = sanitizeErrorMessage(
    `raw=${syntheticJwtToken} enc=${encodeURIComponent(syntheticJwtToken)} hdr=Bearer ${baseTokens[1]}`,
    baseTokens,
  );
  assertNoTokenLeak(directSanitized);
  const unexpectedCli = formatStagingCliError(
    new Error(`Crash dump with ${syntheticJwtToken} and ${baseTokens[4]}`),
    env,
  );
  assertNoTokenLeak(unexpectedCli);
});

test('Phase C.0.2: Staging runner executes 50, 100, and 150 CCU mock staging workloads cleanly with exact metrics, distinct user IDs, and timeout/API error handling', async () => {
  const levels: StagingCcuLevel[] = [50, 100, 150];

  for (const ccu of levels) {
    const tokens = makeSyntheticTokens(ccu, `synthetic-ccu${ccu}-tok-`);
    const mock = createMockStagingFetch();
    const report = await runStagingLoadTest({
      env: makeBaseEnv({
        LOAD_TEST_CCU: String(ccu),
        LOAD_TEST_TOKENS_JSON: JSON.stringify(tokens),
      }),
      fetchImpl: mock.fetchImpl,
    });

    assert.equal(report.status, 'PASS');
    assert.equal(report.classification, 'REMOTE_STAGING_LOAD_TEST');
    assert.equal(report.ccu, ccu);
    assert.equal(report.distinctUserIdsVerified, ccu);
    assert.equal(report.targetHostname, 'tdyquiz-staging.example.workers.dev');
    assert.equal(report.attemptsCreated, ccu);
    assert.equal(report.attemptsSubmitted, ccu);
    assert.equal(report.validResultsCount, ccu);
    assert.equal(report.failureCount, 0);
    assert.equal(report.timeoutErrors, 0);
    assert.equal(report.networkErrors, 0);
    assert.equal(report.redirectErrors, 0);
    assert.equal(report.dataIntegrityErrors, 0);
    assert.equal(report.foreignKeyErrorCount, 0);
    // Each user executes: 1 init + 1 start + 3 autosaves + 1 submit + 1 result = 7 workload requests
    assert.equal(report.totalRequests, ccu * 7);
    assert.equal(report.successCount, ccu * 7);
    assert.equal(report.httpStatusDistribution['200'], ccu * 6);
    assert.equal(report.httpStatusDistribution['201'], ccu);
    assert.equal(report.latencyMs.count, ccu * 7);
    assert.equal(report.latencyMs.p99Ms >= report.latencyMs.p95Ms, true);
    assert.equal(report.latencyMs.p95Ms >= report.latencyMs.p50Ms, true);
    assert.equal(mock.getStartAttemptCalls(), ccu);
    assert.equal(JSON.stringify(report).includes(`synthetic-ccu${ccu}-tok-`), false);
  }

  // Timeout handling under 50 CCU
  const timeoutMock = createMockStagingFetch({
    delayMsOnPath: { path: '/submit', delayMs: 300 },
  });
  const timeoutReport = await runStagingLoadTest({
    env: makeBaseEnv({ LOAD_TEST_CCU: '50', LOAD_TEST_TIMEOUT_MS: '100' }),
    fetchImpl: timeoutMock.fetchImpl,
  });
  assert.equal(timeoutReport.status, 'FAIL');
  assert.equal(timeoutReport.timeoutErrors, 50);
  assert.equal(timeoutReport.httpStatusDistribution.TIMEOUT, 50);
  assert.equal(timeoutReport.attemptsCreated, 50);
  assert.equal(timeoutReport.attemptsSubmitted, 0);
  assert.equal(JSON.stringify(timeoutReport).includes('synthetic-staging-tok-'), false);
});

test('GL45-02: Staging runner enforces LOAD_TEST_CONFIRM=STAGING_ONLY, validates LOAD_TEST_STAGING_TOKENS_FILE safely, makes 0 network calls on guard failure, and matches STAGING_DEPLOYMENT_RUNBOOK contract', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tdyquiz-gl45-tokens-'));
  try {
    const fileEnv = (filePath: string | undefined, overrides: Record<string, string | undefined> = {}) =>
      makeBaseEnv({
        LOAD_TEST_TOKENS_JSON: undefined,
        LOAD_TEST_STAGING_TOKENS_FILE: filePath,
        ...overrides,
      });

    // 1. Missing or invalid LOAD_TEST_CONFIRM -> refused with 0 network calls
    let networkCalls = 0;
    const spyFetch: FetchLike = async () => {
      networkCalls += 1;
      return new Response('{}', { status: 200 });
    };

    const guardFailureCases: Array<{
      name: string;
      env: Record<string, string | undefined>;
      expectedCode: string;
    }> = [
      {
        name: 'missing confirm',
        env: makeBaseEnv({ LOAD_TEST_CONFIRM: undefined }),
        expectedCode: 'MISSING_CONFIRM',
      },
      {
        name: 'invalid confirm',
        env: makeBaseEnv({ LOAD_TEST_CONFIRM: 'PRODUCTION' }),
        expectedCode: 'INVALID_CONFIRM',
      },
      {
        name: 'missing base url',
        env: makeBaseEnv({ LOAD_TEST_BASE_URL: undefined }),
        expectedCode: 'MISSING_BASE_URL',
      },
      {
        name: 'missing allowlist',
        env: makeBaseEnv({ LOAD_TEST_STAGING_ALLOWLIST: undefined }),
        expectedCode: 'MISSING_ALLOWLIST',
      },
      {
        name: 'url with embedded credentials',
        env: makeBaseEnv({ LOAD_TEST_BASE_URL: 'https://user:secret@tdyquiz-staging.example.workers.dev' }),
        expectedCode: 'URL_CREDENTIALS_FORBIDDEN',
      },
      {
        name: 'missing token file env',
        env: fileEnv(undefined),
        expectedCode: 'MISSING_TOKENS_FILE',
      },
      {
        name: 'non-existent token file',
        env: fileEnv(path.join(tmpDir, 'does-not-exist.json')),
        expectedCode: 'TOKENS_FILE_NOT_FOUND',
      },
      {
        name: 'directory instead of token file',
        env: fileEnv(tmpDir),
        expectedCode: 'INVALID_TOKENS_FILE',
      },
    ];

    for (const testCase of guardFailureCases) {
      await assert.rejects(
        () => runStagingLoadTest({ env: testCase.env, fetchImpl: spyFetch }),
        (err: unknown) =>
          err instanceof StagingGuardError && err.code === testCase.expectedCode,
        `Expected ${testCase.name} to fail with ${testCase.expectedCode}`,
      );
    }
    assert.equal(networkCalls, 0, 'Guard failures must execute 0 HTTP requests');

    // 2. Conflicting both LOAD_TEST_STAGING_TOKENS_FILE and LOAD_TEST_TOKENS_JSON -> refused
    const tokens50Path = path.join(tmpDir, 'tokens-50.json');
    fs.writeFileSync(tokens50Path, JSON.stringify(makeSyntheticTokens(50, 'file-tok-50-')), 'utf-8');
    assert.throws(
      () =>
        validateStagingLoadTestConfig(
          makeBaseEnv({ LOAD_TEST_STAGING_TOKENS_FILE: tokens50Path }),
        ),
      (err: unknown) =>
        err instanceof StagingGuardError && err.code === 'CONFLICTING_TOKENS_SOURCE',
    );

    // 3. Malformed token file containing sensitive synthetic JWT does NOT leak token on error/CLI output
    const secretLeakedJwt =
      'eyJhbGciOiJSUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiJzZWNyZXRfdXNlciJ9.fileLeakGuardSig9999';
    const malformedFilePath = path.join(tmpDir, 'malformed.json');
    fs.writeFileSync(malformedFilePath, `["${secretLeakedJwt}", invalid_json_trailing`, 'utf-8');
    const malformedEnv = fileEnv(malformedFilePath);
    try {
      validateStagingLoadTestConfig(malformedEnv);
      assert.fail('Expected malformed token file to throw');
    } catch (err) {
      assert.ok(err instanceof StagingGuardError);
      assert.equal(err.code, 'INVALID_TOKENS_JSON');
      assert.equal(err.message.includes(secretLeakedJwt), false);
      assert.equal(formatStagingCliError(err, malformedEnv).includes(secretLeakedJwt), false);
    }

    // 4. Duplicate tokens in file reducing distinct count below CCU -> refused cleanly
    const dupFilePath = path.join(tmpDir, 'dup-50.json');
    fs.writeFileSync(
      dupFilePath,
      JSON.stringify([...makeSyntheticTokens(49, 'file-dup-'), 'file-dup-1']),
      'utf-8',
    );
    assert.throws(
      () => validateStagingLoadTestConfig(fileEnv(dupFilePath, { LOAD_TEST_CCU: '50' })),
      (err: unknown) =>
        err instanceof StagingGuardError && err.code === 'INSUFFICIENT_DISTINCT_TOKENS',
    );

    // 5. Valid 50 / 100 / 150 token files execute cleanly with tokenSource='file' & 0 token leaks
    for (const ccu of [50, 100, 150] as const) {
      const ccuFilePath = path.join(tmpDir, `tokens-${ccu}.json`);
      const fileTokens = makeSyntheticTokens(ccu, `file-ccu${ccu}-tok-`);
      fs.writeFileSync(ccuFilePath, JSON.stringify(fileTokens), 'utf-8');

      const cfg = validateStagingLoadTestConfig(
        fileEnv(ccuFilePath, {
          LOAD_TEST_CCU: String(ccu),
          LOAD_TEST_TOPIC_ID: 'topic-staging-1',
        }),
      );
      assert.equal(cfg.tokenSource, 'file');
      assert.equal(cfg.confirm, 'STAGING_ONLY');
      assert.equal(cfg.ccu, ccu);
      assert.equal(cfg.tokens.length, ccu);
      assert.equal(cfg.topicId, 'topic-staging-1');

      const mock = createMockStagingFetch();
      const report = await runStagingLoadTest({
        env: fileEnv(ccuFilePath, {
          LOAD_TEST_CCU: String(ccu),
          LOAD_TEST_TOPIC_ID: 'topic-staging-1',
        }),
        fetchImpl: mock.fetchImpl,
      });
      assert.equal(report.status, 'PASS');
      assert.equal(report.distinctUserIdsVerified, ccu);
      assert.equal(JSON.stringify(report).includes(`file-ccu${ccu}-tok-`), false);
    }

    // 6. Contract assertion: STAGING_DEPLOYMENT_RUNBOOK uses 100% canonical env vars and zero legacy names
    const runbookPath = path.resolve(process.cwd(), 'docs', 'STAGING_DEPLOYMENT_RUNBOOK.md');
    const runbookContent = fs.readFileSync(runbookPath, 'utf-8');
    for (const envVar of CANONICAL_STAGING_LOAD_TEST_ENV_VARS) {
      assert.equal(
        runbookContent.includes(envVar),
        true,
        `Expected docs/STAGING_DEPLOYMENT_RUNBOOK.md to document canonical env var ${envVar}`,
      );
    }
    const legacyMismatchedNames = [
      'LOAD_TEST_STAGING_URL',
      'LOAD_TEST_STAGING_CCU',
      'LOAD_TEST_STAGING_TOPIC_ID',
      'LOAD_TEST_STAGING_CONFIRM',
    ];
    for (const legacyVar of legacyMismatchedNames) {
      assert.equal(
        runbookContent.includes(legacyVar),
        false,
        `Found obsolete mismatched env var ${legacyVar} in docs/STAGING_DEPLOYMENT_RUNBOOK.md`,
      );
    }

    // 7. Confirm gitignore protects staging token files
    const gitignoreContent = fs.readFileSync(path.resolve(process.cwd(), '.gitignore'), 'utf-8');
    assert.equal(gitignoreContent.includes('.dev.vars.*'), true);
    assert.equal(gitignoreContent.includes('.staging-tokens*'), true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
