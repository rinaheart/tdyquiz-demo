import assert from 'node:assert/strict';
import test from 'node:test';
import {
  isForbiddenProductionHostname,
  runStagingLoadTest,
  StagingGuardError,
  validateStagingLoadTestConfig,
  type FetchLike,
} from '../../scripts/loadTestStaging';

function makeSyntheticTokens(count: number): string[] {
  return Array.from({ length: count }, (_, idx) => `synthetic-staging-tok-${idx + 1}`);
}

function makeBaseEnv(overrides: Record<string, string | undefined> = {}): Record<string, string | undefined> {
  return {
    LOAD_TEST_TARGET: 'staging',
    LOAD_TEST_BASE_URL: 'https://tdyquiz-staging.example.workers.dev',
    LOAD_TEST_STAGING_ALLOWLIST: 'tdyquiz-staging.example.workers.dev',
    LOAD_TEST_CCU: '50',
    LOAD_TEST_TIMEOUT_MS: '5000',
    LOAD_TEST_TOKENS_JSON: JSON.stringify(makeSyntheticTokens(50)),
    ...overrides,
  };
}

function createMockStagingFetch(options?: {
  healthStatus?: number;
  healthBody?: Record<string, unknown>;
  readyStatus?: number;
  readyBody?: Record<string, unknown>;
  redirectOnPath?: string;
  redirectLocation?: string;
  failSubmitForToken?: string;
  failSubmitStatus?: number;
  failSubmitBody?: Record<string, unknown>;
  delayMsOnPath?: { path: string; delayMs: number };
  accountStatus?: string;
  topics?: Array<Record<string, unknown>>;
}): FetchLike {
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

  return async (input, init) => {
    const urlStr = String(input);
    const parsed = new URL(urlStr);
    const pathname = parsed.pathname;
    const method = (init?.method ?? 'GET').toUpperCase();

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
      return new Response(
        JSON.stringify({
          ok: true,
          status: options?.accountStatus ?? 'active',
          user: { id: `usr-${token}`, role: 'student', accessStatus: 'active' },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (pathname === '/api/topics' && method === 'GET') {
      return new Response(
        JSON.stringify({
          topics: options?.topics ?? [
            {
              id: 'topic-staging-1',
              title: 'Staging Topic 1',
              questionCounts: { easy: 2, medium: 2, hard: 1, total: 5 },
              defaultQuestionCount: 3,
            },
          ],
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      );
    }

    if (pathname === '/api/attempts/start' && method === 'POST') {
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

test('Staging runner refuses redirects outside allowlist, failed health/ready preflight, and unprovisioned staging data', async () => {
  // Redirect to external hostname on /api/health
  await assert.rejects(
    () =>
      runStagingLoadTest({
        env: makeBaseEnv(),
        fetchImpl: createMockStagingFetch({
          redirectOnPath: '/api/health',
          redirectLocation: 'https://quiz.tdy.io.vn/api/health',
        }),
      }),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'REDIRECT_BLOCKED',
  );

  // Health probe failure (503)
  await assert.rejects(
    () =>
      runStagingLoadTest({
        env: makeBaseEnv(),
        fetchImpl: createMockStagingFetch({ healthStatus: 503, healthBody: { ok: false } }),
      }),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'PREFLIGHT_HEALTH_FAILED',
  );

  // Ready probe failure (ready: false)
  await assert.rejects(
    () =>
      runStagingLoadTest({
        env: makeBaseEnv(),
        fetchImpl: createMockStagingFetch({ readyStatus: 503, readyBody: { ready: false } }),
      }),
    (err: unknown) => err instanceof StagingGuardError && err.code === 'PREFLIGHT_READY_FAILED',
  );

  // Unprovisioned staging account returns actionable setup guidance instead of bootstrapping
  await assert.rejects(
    () =>
      runStagingLoadTest({
        env: makeBaseEnv(),
        fetchImpl: createMockStagingFetch({ accountStatus: 'owner_bootstrap_required' }),
      }),
    (err: unknown) =>
      err instanceof StagingGuardError &&
      err.code === 'STAGING_ACCOUNT_NOT_READY' &&
      Boolean(err.guidance),
  );

  // Empty topics list refused with actionable setup guidance
  await assert.rejects(
    () =>
      runStagingLoadTest({
        env: makeBaseEnv(),
        fetchImpl: createMockStagingFetch({ topics: [] }),
      }),
    (err: unknown) =>
      err instanceof StagingGuardError &&
      err.code === 'STAGING_TOPIC_NOT_READY' &&
      Boolean(err.guidance),
  );
});

test('Staging runner executes 50 CCU mock staging workload cleanly, reports all metrics, and redacts tokens on API/timeout errors', async () => {
  // 1. Happy path with 50 concurrent mock users
  const report = await runStagingLoadTest({
    env: makeBaseEnv({ LOAD_TEST_CCU: '50' }),
    fetchImpl: createMockStagingFetch(),
  });

  assert.equal(report.status, 'PASS');
  assert.equal(report.classification, 'REMOTE_STAGING_LOAD_TEST');
  assert.equal(report.ccu, 50);
  assert.equal(report.targetHostname, 'tdyquiz-staging.example.workers.dev');
  assert.equal(report.attemptsCreated, 50);
  assert.equal(report.attemptsSubmitted, 50);
  assert.equal(report.validResultsCount, 50);
  assert.equal(report.failureCount, 0);
  assert.equal(report.dataIntegrityErrors, 0);
  assert.equal(report.foreignKeyErrorCount, 0);
  // 50 users * (1 init + 1 start + 3 autosaves + 1 submit + 1 result) = 350 requests
  assert.equal(report.totalRequests, 350);
  assert.equal(report.successCount, 350);
  assert.equal(report.httpStatusDistribution['200'], 300);
  assert.equal(report.httpStatusDistribution['201'], 50);
  assert.equal(report.latencyMs.count, 350);
  assert.equal(report.latencyMs.p99Ms >= report.latencyMs.p50Ms, true);
  assert.equal(JSON.stringify(report).includes('synthetic-staging-tok-'), false);

  // 2. API error on one submit request -> status FAIL, HTTP 500 captured, token never leaked
  const apiErrReport = await runStagingLoadTest({
    env: makeBaseEnv({ LOAD_TEST_CCU: '50' }),
    fetchImpl: createMockStagingFetch({
      failSubmitForToken: 'synthetic-staging-tok-1',
      failSubmitStatus: 500,
      failSubmitBody: {
        error: { code: 'INTERNAL_ERROR', message: 'SQLITE_CONSTRAINT: FOREIGN KEY constraint failed' },
      },
    }),
  });
  assert.equal(apiErrReport.status, 'FAIL');
  assert.equal(apiErrReport.failureCount, 1);
  assert.equal(apiErrReport.httpStatusDistribution['500'], 1);
  assert.equal(apiErrReport.attemptsSubmitted, 49);
  assert.equal(apiErrReport.validResultsCount, 49);
  assert.equal(apiErrReport.foreignKeyErrorCount, 1);
  assert.equal(JSON.stringify(apiErrReport).includes('synthetic-staging-tok-'), false);

  // 3. Request timeout handling
  const timeoutReport = await runStagingLoadTest({
    env: makeBaseEnv({ LOAD_TEST_CCU: '50', LOAD_TEST_TIMEOUT_MS: '100' }),
    fetchImpl: createMockStagingFetch({
      delayMsOnPath: { path: '/submit', delayMs: 300 },
    }),
  });
  assert.equal(timeoutReport.status, 'FAIL');
  assert.equal(timeoutReport.timeoutErrors, 50);
  assert.equal(timeoutReport.httpStatusDistribution.TIMEOUT, 50);
  assert.equal(timeoutReport.attemptsCreated, 50);
  assert.equal(timeoutReport.attemptsSubmitted, 0);
  assert.equal(JSON.stringify(timeoutReport).includes('synthetic-staging-tok-'), false);
});
