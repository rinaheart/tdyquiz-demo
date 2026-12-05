import assert from 'node:assert/strict';
import test from 'node:test';
import { ApiClient, ApiClientError } from '../../src/services/production/apiClient';
import { ApiDataService } from '../../src/services/production/apiDataService';
import { FirebaseAuthService } from '../../src/services/production/firebaseAuthService';
import {
  createServices,
  resolveAppRuntimeMode,
} from '../../src/services/serviceFactory';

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
