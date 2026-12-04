import assert from 'node:assert/strict';
import test from 'node:test';
import worker, { handleApiRequest, isApiPath, type WorkerEnv } from '../../worker/index';

test('isApiPath matches /api and /api/* only', () => {
  assert.equal(isApiPath('/api'), true);
  assert.equal(isApiPath('/api/'), true);
  assert.equal(isApiPath('/api/health'), true);
  assert.equal(isApiPath('/api/unknown/nested'), true);
  assert.equal(isApiPath('/login'), false);
  assert.equal(isApiPath('/apiv2'), false);
});

test('GET /api/health returns 200 JSON {"ok":true} without leaking env or secrets', async () => {
  let assetsCalled = false;
  const env: WorkerEnv & Record<string, unknown> = {
    SECRET_TOKEN: 'must-not-leak',
    USER_EMAIL: 'secret@example.test',
    ASSETS: {
      async fetch() {
        assetsCalled = true;
        return new Response('<html>should not be called</html>', {
          status: 200,
          headers: { 'content-type': 'text/html' },
        });
      },
    },
  };

  const response = await worker.fetch(
    new Request('http://localhost:8787/api/health', { method: 'GET' }),
    env,
  );

  assert.equal(assetsCalled, false);
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/i);

  const rawBody = await response.text();
  assert.equal(rawBody, '{"ok":true}');

  const parsed = JSON.parse(rawBody) as Record<string, unknown>;
  assert.deepEqual(Object.keys(parsed), ['ok']);
  assert.equal(parsed.ok, true);
  assert.equal(rawBody.includes('must-not-leak'), false);
  assert.equal(rawBody.includes('secret@example.test'), false);
});

test('Non-GET /api/health returns 405 JSON', async () => {
  const response = await handleApiRequest(
    new Request('http://localhost:8787/api/health', { method: 'POST' }),
  );

  assert.equal(response.status, 405);
  assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/i);
  assert.equal(response.headers.get('allow'), 'GET, HEAD');
  const body = (await response.json()) as Record<string, unknown>;
  assert.deepEqual(body, { error: 'Method Not Allowed' });
});

test('Unknown /api/* routes return 404 JSON and never return index.html', async () => {
  let assetsCalled = false;
  const env: WorkerEnv = {
    ASSETS: {
      async fetch() {
        assetsCalled = true;
        return new Response('<!doctype html><html><body>SPA</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      },
    },
  };

  for (const path of ['/api', '/api/', '/api/unknown', '/api/v1/missing']) {
    const response = await worker.fetch(
      new Request(`http://localhost:8787${path}`, { method: 'GET' }),
      env,
    );

    assert.equal(assetsCalled, false);
    assert.equal(response.status, 404, `Expected 404 for ${path}`);
    assert.match(response.headers.get('content-type') ?? '', /^application\/json\b/i);
    const text = await response.text();
    assert.equal(/<!doctype|<html/i.test(text), false);
    assert.deepEqual(JSON.parse(text), { error: 'Not Found' });
  }
});

test('Non-API route delegates to ASSETS binding when worker fetch is invoked', async () => {
  let requestedPath = '';
  const env: WorkerEnv = {
    ASSETS: {
      async fetch(input) {
        const req = input instanceof Request ? input : new Request(input);
        requestedPath = new URL(req.url).pathname;
        return new Response('<!doctype html><html><body>Login</body></html>', {
          status: 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      },
    },
  };

  const response = await worker.fetch(
    new Request('http://localhost:8787/login', { method: 'GET' }),
    env,
  );

  assert.equal(requestedPath, '/login');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('content-type') ?? '', /^text\/html\b/i);
});
