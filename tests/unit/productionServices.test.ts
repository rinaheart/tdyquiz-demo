import assert from 'node:assert/strict';
import test from 'node:test';
import { validateWranglerProductionConfig } from '../../scripts/verifyDeploymentConfig';
import { MockAuthService } from '../../src/services/mock/mockAuthService';
import { MockDataService } from '../../src/services/mock/mockDataService';
import { MockDemoStore } from '../../src/services/mock/mockStore';
import { createMemoryStorage } from '../../src/utils/persistence';
import { ApiClient, ApiClientError } from '../../src/services/production/apiClient';
import {
  ApiDataService,
  CLIENT_MAX_IMPORT_ROWS_PER_CHUNK,
  splitImportContentIntoChunks,
} from '../../src/services/production/apiDataService';
import {
  FirebaseAuthService,
  type FirebaseAuthUserLike,
} from '../../src/services/production/firebaseAuthService';
import {
  createServices,
  resolveAppRuntimeMode,
} from '../../src/services/serviceFactory';
import type { AuthSession } from '../../src/types/domain';

test('resolveAppRuntimeMode defaults to demo and switches to production strictly on production/production-app', () => {
  assert.equal(resolveAppRuntimeMode(undefined), 'demo');
  assert.equal(resolveAppRuntimeMode('demo'), 'demo');
  assert.equal(resolveAppRuntimeMode('production'), 'production');
  assert.equal(resolveAppRuntimeMode('production-app'), 'production');
});

test('ApiClient injects Bearer token, retries once on 401 with forceRefresh, and parses ApiClientError', async () => {
  const tokenCalls: boolean[] = [];
  let attemptNumber = 0;

  const client = new ApiClient({
    baseUrl: 'https://quiz.tdy.io.vn',
    getToken: async (forceRefresh = false) => {
      tokenCalls.push(forceRefresh);
      return forceRefresh ? 'fresh-token' : 'stale-token';
    },
    fetchImpl: async (_input, init) => {
      attemptNumber += 1;
      const authHeader = (init?.headers as Record<string, string>)?.authorization;
      if (attemptNumber === 1) {
        assert.equal(authHeader, 'Bearer stale-token');
        return new Response(JSON.stringify({ error: { code: 'UNAUTHORIZED', message: 'Expired' } }), {
          status: 401,
        });
      }
      assert.equal(authHeader, 'Bearer fresh-token');
      return new Response(JSON.stringify({ classes: [{ id: 'cls-1' }] }), {
        status: 200,
      });
    },
  });

  const dataService = new ApiDataService(client);
  const classes = await dataService.listClasses();
  assert.equal(classes.length, 1);
  assert.deepEqual(tokenCalls, [false, true]);

  const errorClient = new ApiClient({
    getToken: async () => 'tok',
    fetchImpl: async () =>
      new Response(
        JSON.stringify({
          error: {
            code: 'INSUFFICIENT_QUESTIONS',
            message: 'Thiếu câu hỏi',
            details: { shortages: [{ difficulty: 'hard', required: 2, available: 0 }] },
          },
        }),
        { status: 409 },
      ),
  });

  await assert.rejects(
    () => errorClient.post('/api/attempts/start', { topicId: 'top-1' }),
    (err: unknown) =>
      err instanceof ApiClientError &&
      err.status === 409 &&
      err.code === 'INSUFFICIENT_QUESTIONS',
  );
});

test('createServices builds FirebaseAuthService + ApiDataService in production mode without touching LocalStorage', async () => {
  const calls: string[] = [];
  const fakeClient = new ApiClient({
    getToken: async () => 'tok-owner',
    fetchImpl: async (input) => {
      const url = String(input);
      calls.push(url);
      if (url.endsWith('/api/auth/initialize')) {
        return new Response(
          JSON.stringify({
            ok: true,
            status: 'active',
            email: 'owner@tdy.local',
            user: {
              id: 'u1',
              email: 'owner@tdy.local',
              displayName: 'Owner',
              role: 'owner',
              accessStatus: 'active',
              classIds: [],
            },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ ok: true }), { status: 200 });
    },
  });

  const services = createServices({
    mode: 'production',
    firebaseAdapter: {
      async getCurrentUser() {
        return {
          uid: 'uid-owner',
          email: 'owner@tdy.local',
          displayName: 'Owner',
          async getIdToken() {
            return 'tok-owner';
          },
        };
      },
      async signInWithGooglePopup() {
        return {
          uid: 'uid-owner',
          email: 'owner@tdy.local',
          displayName: 'Owner',
          async getIdToken() {
            return 'tok-owner';
          },
        };
      },
      async signOut() {},
    },
    apiClient: fakeClient,
  });

  assert.equal(services.mode, 'production');
  assert.equal(services.isDemoMode, false);
  assert.equal(services.authService instanceof FirebaseAuthService, true);
  assert.equal(services.dataService instanceof ApiDataService, true);

  const session = await services.authService.getCurrentSession();
  assert.equal(session?.status, 'active');
  assert.equal(session?.user?.role, 'owner');
  assert.deepEqual(calls, ['/api/auth/initialize']);
});

test('FirebaseAuthService subscribeAuthState propagates cross-tab signout, UID switch, same-UID token refresh, and guards stale async init', async () => {
  let activeFbUser: FirebaseAuthUserLike | null = {
    uid: 'uid-a',
    email: 'a@tdy.local',
    displayName: 'User A',
    async getIdToken() {
      return 'tok-a';
    },
  };
  let listener: ((u: FirebaseAuthUserLike | null) => void) | null = null;
  let unsubscribeCalls = 0;
  let initCalls = 0;

  let releaseDelayedInit!: () => void;
  let delayNextInit = false;

  const client = new ApiClient({
    getToken: async () => (activeFbUser ? activeFbUser.getIdToken() : null),
    fetchImpl: async (input, init) => {
      const url = String(input);
      assert.equal(url, '/api/auth/initialize');
      initCalls += 1;
      const auth = (init?.headers as Record<string, string>)?.authorization;
      if (delayNextInit) {
        delayNextInit = false;
        await new Promise<void>((resolve) => {
          releaseDelayedInit = resolve;
        });
      }
      const isB = auth === 'Bearer tok-b';
      const email = isB ? 'b@tdy.local' : 'a@tdy.local';
      return new Response(
        JSON.stringify({
          ok: true,
          status: 'active',
          email,
          tokenEmail: email,
          user: {
            id: isB ? 'user-b' : 'user-a',
            email,
            displayName: isB ? 'User B' : 'User A',
            role: 'student',
            accessStatus: 'active',
            classIds: ['cls-a'],
          },
        }),
        { status: 200 },
      );
    },
  });

  const authService = new FirebaseAuthService({
    adapter: {
      async getCurrentUser() {
        return activeFbUser;
      },
      onAuthStateChanged(cb) {
        listener = cb;
        return () => {
          unsubscribeCalls += 1;
          listener = null;
        };
      },
      async signInWithGooglePopup() {
        return activeFbUser!;
      },
      async signOut() {
        activeFbUser = null;
      },
    },
    apiClient: client,
  });

  const observed: Array<string | null> = [];
  const unsubscribe = authService.subscribeAuthState((session: AuthSession | null) => {
    observed.push(session ? `${session.user?.id}:${session.email}` : null);
  });

  // 1. Initial load caches user A
  const initialSession = await authService.getCurrentSession();
  assert.equal(initialSession?.user?.id, 'user-a');
  assert.equal(initCalls, 1);

  // 2. Same-UID token refresh keeps cached session without re-initializing
  listener!(activeFbUser);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(initCalls, 1);

  // 3. Account switched in another tab -> clears cache and initializes User B
  activeFbUser = {
    uid: 'uid-b',
    email: 'b@tdy.local',
    displayName: 'User B',
    async getIdToken() {
      return 'tok-b';
    },
  };
  listener!(activeFbUser);
  await new Promise((r) => setTimeout(r, 20));
  assert.equal(observed[observed.length - 1], 'user-b:b@tdy.local');

  // 4. Cross-tab sign-out emits null and clears cached session
  activeFbUser = null;
  listener!(null);
  await new Promise((r) => setTimeout(r, 15));
  assert.equal(observed[observed.length - 1], null);
  assert.equal(await authService.getCurrentSession(), null);

  // 5. Stale in-flight initialize discarded if signOut happens mid-flight
  activeFbUser = {
    uid: 'uid-a',
    email: 'a@tdy.local',
    displayName: 'User A',
    async getIdToken() {
      return 'tok-a';
    },
  };
  delayNextInit = true;
  const inflightPromise = authService.getCurrentSession();
  await new Promise((r) => setTimeout(r, 10));
  await authService.signOut();
  releaseDelayedInit();
  const staleResult = await inflightPromise;
  assert.equal(staleResult, null);
  assert.equal(await authService.getCurrentSession(), null);

  // 6. Unsubscribe tears down adapter listener cleanly
  unsubscribe();
  assert.equal(unsubscribeCalls, 1);
  assert.equal(listener, null);
});

test('splitImportContentIntoChunks & ApiDataService.commitQuestionImport chunk 500 CSV rows into <=40-row requests with shared idempotencyKey and retry', async () => {
  const header = 'external_code,topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status';
  const quotedMultiline = 'Q-M1,top-1,easy,"Câu hỏi có\nxuống dòng bên trong ngoặc kép?",A1,B1,C1,D1,A,Giải thích,published';
  const csvRows = [header, quotedMultiline];
  for (let i = 2; i <= 500; i += 1) {
    csvRows.push(`Q-${i},top-1,easy,"Câu hỏi ${i}?",A1,B1,C1,D1,A,Giải thích ${i},published`);
  }
  const csv500 = csvRows.join('\n');

  const split = splitImportContentIntoChunks('csv', csv500, CLIENT_MAX_IMPORT_ROWS_PER_CHUNK);
  assert.equal(split.totalRows, 500);
  assert.equal(split.chunks.length, 13); // 12*40 + 20 = 500

  // JSON array / { questions } splitting
  const jsonItems = Array.from({ length: 85 }, (_, idx) => ({
    externalCode: `QJ-${idx + 1}`,
    topicId: 'top-1',
    difficulty: 'easy',
    stem: `JSON câu ${idx + 1}?`,
    options: [
      { id: 'A', text: 'A' },
      { id: 'B', text: 'B' },
      { id: 'C', text: 'C' },
      { id: 'D', text: 'D' },
    ],
    correctOptionId: 'A',
    explanation: 'OK',
  }));
  const jsonSplit = splitImportContentIntoChunks('json', JSON.stringify({ questions: jsonItems }), 40);
  assert.equal(jsonSplit.totalRows, 85);
  assert.equal(jsonSplit.chunks.length, 3);

  // ApiDataService retries chunk #2 on transient 503 and reuses single idempotencyKey
  const requestsSeen: Array<{
    chunkIndex: number;
    totalChunks: number;
    idempotencyKey: string;
    rowCount: number;
  }> = [];
  let failedOnceForChunk2 = false;

  const client = new ApiClient({
    getToken: async () => 'tok-teacher',
    fetchImpl: async (_input, init) => {
      const payload = JSON.parse(String(init?.body)) as {
        chunkIndex: number;
        totalChunks: number;
        idempotencyKey: string;
        content: string;
      };
      const rowCount = splitImportContentIntoChunks('csv', payload.content, 40).totalRows;
      if (payload.chunkIndex === 2 && !failedOnceForChunk2) {
        failedOnceForChunk2 = true;
        return new Response(
          JSON.stringify({ error: { code: 'SERVICE_UNAVAILABLE', message: 'Transient error' } }),
          { status: 503 },
        );
      }
      requestsSeen.push({
        chunkIndex: payload.chunkIndex,
        totalChunks: payload.totalChunks,
        idempotencyKey: payload.idempotencyKey,
        rowCount,
      });
      return new Response(
        JSON.stringify({
          format: 'csv',
          totalRows: 500,
          importedCount: requestsSeen.reduce((acc, r) => acc + r.rowCount, 0),
          skippedInvalidCount: 0,
          chunksCommitted: Math.ceil(rowCount / 8),
          importJobId: 'imp-500',
          idempotencyKey: payload.idempotencyKey,
          chunkImportedCount: rowCount,
          totalChunks: payload.totalChunks,
          status: payload.chunkIndex === 12 ? 'completed' : 'in_progress',
          deduplicated: false,
        }),
        { status: 201 },
      );
    },
  });

  const apiData = new ApiDataService(client);
  const progressEvents: number[] = [];
  const res = await apiData.commitQuestionImport(
    {
      format: 'csv',
      content: csv500,
      defaultTopicId: 'top-1',
    },
    {
      onProgress(p) {
        progressEvents.push(p.importedSoFar);
      },
    },
  );

  assert.equal(requestsSeen.length, 13);
  assert.equal(res.importedCount, 500);
  assert.equal(new Set(requestsSeen.map((r) => r.idempotencyKey)).size, 1);
  assert.equal(requestsSeen.every((r) => r.rowCount <= 40), true);
  assert.equal(progressEvents[progressEvents.length - 1], 500);
});

test('ApiDataService.commitQuestionImport fails immediately on non-recoverable 409 CHUNK_PAYLOAD_MISMATCH without retrying', async () => {
  const header =
    'external_code,topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status';
  const csv = `${header}\nQ-1,top-1,easy,"Câu hỏi 1?",A1,B1,C1,D1,A,Giải thích,published`;
  let calls = 0;

  const client = new ApiClient({
    getToken: async () => 'tok-teacher',
    fetchImpl: async () => {
      calls += 1;
      return new Response(
        JSON.stringify({
          error: {
            code: 'CONFLICT',
            message: 'Chunk payload hash mismatch',
            details: { reason: 'CHUNK_PAYLOAD_MISMATCH', recoverable: false },
          },
        }),
        { status: 409 },
      );
    },
  });

  const apiData = new ApiDataService(client);
  await assert.rejects(
    () =>
      apiData.commitQuestionImport({
        format: 'csv',
        content: csv,
        defaultTopicId: 'top-1',
        idempotencyKey: 'fixed-idem-key',
      }),
    (err: unknown) => err instanceof ApiClientError && err.status === 409 && err.code === 'CONFLICT',
  );
  assert.equal(calls, 1, 'Non-recoverable 409 CHUNK_PAYLOAD_MISMATCH must never be retried');
});

test('MockDataService.startAttempt rejects client passThresholdPercent override in Demo Mode too', async () => {
  const store = new MockDemoStore(createMemoryStorage());
  const auth = new MockAuthService(store);
  const data = new MockDataService(store, auth);
  await auth.signInDemo('sv01@example.test');

  const topics = await data.listTopics();
  assert.ok(topics.length > 0);
  await assert.rejects(
    () =>
      data.startAttempt({
        topicId: topics[0].id,
        config: {
          questionCount: 5,
          ratios: { easy: 40, medium: 40, hard: 20 },
          passThresholdPercent: 1,
        } as unknown as { questionCount: number; ratios: Record<'easy' | 'medium' | 'hard', number> },
      }),
    /passThresholdPercent/,
  );
});

test('validateWranglerProductionConfig rejects wildcard routes, zone_name mixing, INITIAL_OWNER_EMAIL in vars, and placeholders', () => {
  const validConfig = {
    name: 'tdyquiz',
    main: 'worker/index.ts',
    routes: [{ pattern: 'quiz.tdy.io.vn', custom_domain: true }],
    assets: {
      not_found_handling: 'single-page-application',
      run_worker_first: ['/api/*', '/api'],
    },
    vars: {
      FIREBASE_PROJECT_ID: 'tdyquiz-prod-123',
      REQUIRE_RATE_LIMITS: 'true',
    },
    d1_databases: [
      {
        binding: 'DB',
        database_name: 'tdyquiz-prod-db',
        database_id: 'a1b2c3d4-e5f6-4789-9012-abcdef123456',
      },
    ],
    ratelimits: [
      { name: 'RL_AUTH', namespace_id: '1001', simple: { limit: 30, period: 60 } },
      { name: 'RL_ACCESS_REQUESTS', namespace_id: '1002', simple: { limit: 10, period: 60 } },
      { name: 'RL_TEACHER_ADMIN', namespace_id: '1003', simple: { limit: 60, period: 60 } },
      { name: 'RL_QUESTION_IMPORT', namespace_id: '1004', simple: { limit: 30, period: 60 } },
      { name: 'RL_ATTEMPTS', namespace_id: '1005', simple: { limit: 120, period: 60 } },
    ],
  };

  assert.equal(
    validateWranglerProductionConfig(validConfig, { allowTemplatePlaceholders: false }).valid,
    true,
  );

  // Wildcard + zone_name route instead of Custom Domain schema
  const badRoute = validateWranglerProductionConfig({
    ...validConfig,
    routes: [{ pattern: 'quiz.tdy.io.vn/*', zone_name: 'tdy.io.vn' }],
  });
  assert.equal(badRoute.valid, false);

  // INITIAL_OWNER_EMAIL placed in vars (contradicts Worker Secret policy)
  const badVars = validateWranglerProductionConfig({
    ...validConfig,
    vars: {
      ...validConfig.vars,
      INITIAL_OWNER_EMAIL: 'owner@tdy.edu.vn',
    },
  });
  assert.equal(badVars.valid, false);

  // Unresolved placeholders rejected when allowTemplatePlaceholders = false
  const badPlaceholders = validateWranglerProductionConfig(
    {
      ...validConfig,
      vars: { FIREBASE_PROJECT_ID: '<REPLACE_WITH_FIREBASE_PROJECT_ID>' },
      d1_databases: [
        {
          binding: 'DB',
          database_name: 'tdyquiz-prod-db',
          database_id: '00000000-0000-0000-0000-000000000000',
        },
      ],
    },
    { allowTemplatePlaceholders: false },
  );
  assert.equal(badPlaceholders.valid, false);
  assert.equal(badPlaceholders.errors.length >= 2, true);
});

