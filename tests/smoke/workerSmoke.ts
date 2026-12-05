import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import {
  buildWranglerSpawnSpec,
  stopProcessTree,
  type ProcessCleanupResult,
} from './workerProcess';

const FETCH_TIMEOUT_MS = 5000;
const STARTUP_TIMEOUT_MS = 25000;

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        server.close(() => reject(new Error('Failed to allocate free port')));
        return;
      }
      const { port } = address;
      server.close((err) => {
        if (err) reject(err);
        else resolve(port);
      });
    });
  });
}

async function fetchWithTimeout(
  url: string,
  init?: RequestInit,
  timeoutMs = FETCH_TIMEOUT_MS,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(
      new Error(`Request timed out after ${timeoutMs}ms: ${init?.method ?? 'GET'} ${url}`),
    );
  }, timeoutMs);

  try {
    return await fetch(url, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

interface WorkerRuntimeState {
  proc: ChildProcess | null;
  logs: string[];
  fatalError: Error | null;
}

async function waitForHealth(
  baseUrl: string,
  timeoutMs: number,
  state: WorkerRuntimeState,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'No response yet';

  while (Date.now() < deadline) {
    const prePollError: Error | null = state.fatalError;
    if (prePollError) {
      throw new Error(
        `Wrangler failed before becoming ready: ${prePollError.message}\nLogs:\n${state.logs.join('')}`,
      );
    }

    try {
      const res = await fetchWithTimeout(`${baseUrl}/api/health`, undefined, 1500);
      if (res.status === 200) {
        return;
      }
      lastError = `HTTP ${res.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }

    const postPollError: Error | null = state.fatalError;
    if (postPollError) {
      throw new Error(
        `Wrangler exited while polling health: ${postPollError.message}\nLogs:\n${state.logs.join('')}`,
      );
    }

    await new Promise((resolve) => setTimeout(resolve, 300));
  }

  throw new Error(
    `Timed out waiting for local Worker at ${baseUrl}/api/health (${lastError}).\nLogs:\n${state.logs.join('')}`,
  );
}

async function run(): Promise<void> {
  const distIndex = path.resolve(process.cwd(), 'dist', 'index.html');
  if (!fs.existsSync(distIndex)) {
    throw new Error(
      'dist/index.html not found. Run `bun run build` before running `bun run smoke:worker`.',
    );
  }

  const state: WorkerRuntimeState = {
    proc: null,
    logs: [],
    fatalError: null,
  };

  const externalBaseUrl = process.env.SMOKE_BASE_URL?.trim();
  const port = externalBaseUrl ? null : await getFreePort();
  const baseUrl = externalBaseUrl ?? `http://127.0.0.1:${port}`;
  let shuttingDown = false;
  let cleanupPromise: Promise<ProcessCleanupResult> | null = null;

  const cleanup = (): Promise<ProcessCleanupResult> => {
    shuttingDown = true;
    if (!cleanupPromise) {
      cleanupPromise = stopProcessTree(state.proc);
    }
    return cleanupPromise;
  };

  const onSignal = (signal: NodeJS.Signals) => {
    void cleanup()
      .then((result) => {
        if (!result.stopped) {
          console.error(`Worker cleanup failed on ${signal}:`, result);
          process.exit(1);
        }
        process.exit(signal === 'SIGINT' ? 130 : 143);
      })
      .catch((error) => {
        console.error(`Worker cleanup threw on ${signal}:`, error);
        process.exit(1);
      });
  };

  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  let primaryError: unknown = null;

  try {
    if (!externalBaseUrl) {
      assert.ok(port !== null, 'Expected allocated port when SMOKE_BASE_URL is not set');
      const spawnSpec = buildWranglerSpawnSpec({
        port,
        cwd: process.cwd(),
      });
      const proc = spawn(spawnSpec.command, spawnSpec.args, spawnSpec.options);

      state.proc = proc;
      proc.stdout?.on('data', (chunk) => state.logs.push(String(chunk)));
      proc.stderr?.on('data', (chunk) => state.logs.push(String(chunk)));

      proc.once('error', (error) => {
        state.fatalError = error;
      });

      proc.once('exit', (code, signal) => {
        if (!shuttingDown && code !== 0) {
          state.fatalError = new Error(
            `wrangler dev exited unexpectedly (code=${String(code)}, signal=${String(signal)})`,
          );
        }
      });

      await waitForHealth(baseUrl, STARTUP_TIMEOUT_MS, state);
    }

    // 1. GET /api/health
    const healthRes = await fetchWithTimeout(`${baseUrl}/api/health`);
    const healthContentType = healthRes.headers.get('content-type') ?? '';
    const healthBodyText = await healthRes.text();
    assert.equal(healthRes.status, 200, `Expected 200 for /api/health, got ${healthRes.status}`);
    assert.match(healthContentType, /^application\/json\b/i);
    assert.equal(healthBodyText, '{"ok":true}');

    // 2. HEAD /api/health
    const headHealthRes = await fetchWithTimeout(`${baseUrl}/api/health`, {
      method: 'HEAD',
    });
    const headHealthContentType = headHealthRes.headers.get('content-type') ?? '';
    const headHealthBodyText = await headHealthRes.text();
    assert.equal(
      headHealthRes.status,
      200,
      `Expected 200 for HEAD /api/health, got ${headHealthRes.status}`,
    );
    assert.match(headHealthContentType, /^application\/json\b/i);
    assert.equal(headHealthBodyText, '', 'Expected empty body for HEAD /api/health');

    // 2b. GET & POST /api/auth/session contract checks on live local Worker runtime
    const authSessionUnauthRes = await fetchWithTimeout(`${baseUrl}/api/auth/session`, {
      method: 'GET',
    });
    const authSessionUnauthCt = authSessionUnauthRes.headers.get('content-type') ?? '';
    const authSessionUnauthCc = authSessionUnauthRes.headers.get('cache-control') ?? '';
    const authSessionUnauthWww = authSessionUnauthRes.headers.get('www-authenticate') ?? '';
    const authSessionUnauthBody = await authSessionUnauthRes.text();
    assert.equal(
      authSessionUnauthRes.status,
      401,
      `Expected 401 for unauthenticated GET /api/auth/session, got ${authSessionUnauthRes.status}`,
    );
    assert.match(authSessionUnauthCt, /^application\/json\b/i);
    assert.equal(authSessionUnauthCc, 'no-store');
    assert.equal(authSessionUnauthWww, 'Bearer');
    assert.deepEqual(JSON.parse(authSessionUnauthBody), { error: 'Unauthorized' });

    const authSessionPostRes = await fetchWithTimeout(`${baseUrl}/api/auth/session`, {
      method: 'POST',
    });
    const authSessionPostAllow = authSessionPostRes.headers.get('allow') ?? '';
    const authSessionPostCc = authSessionPostRes.headers.get('cache-control') ?? '';
    const authSessionPostBody = await authSessionPostRes.text();
    assert.equal(
      authSessionPostRes.status,
      405,
      `Expected 405 for POST /api/auth/session, got ${authSessionPostRes.status}`,
    );
    assert.equal(authSessionPostAllow, 'GET');
    assert.equal(authSessionPostCc, 'no-store');
    assert.deepEqual(JSON.parse(authSessionPostBody), { error: 'Method Not Allowed' });

    // 2c. POST & GET /api/auth/bootstrap-owner contract checks on live local Worker runtime
    const bootstrapUnauthPostRes = await fetchWithTimeout(`${baseUrl}/api/auth/bootstrap-owner`, {
      method: 'POST',
    });
    const bootstrapUnauthCt = bootstrapUnauthPostRes.headers.get('content-type') ?? '';
    const bootstrapUnauthCc = bootstrapUnauthPostRes.headers.get('cache-control') ?? '';
    const bootstrapUnauthWww = bootstrapUnauthPostRes.headers.get('www-authenticate') ?? '';
    const bootstrapUnauthBody = await bootstrapUnauthPostRes.text();
    assert.equal(
      bootstrapUnauthPostRes.status,
      401,
      `Expected 401 for unauthenticated POST /api/auth/bootstrap-owner, got ${bootstrapUnauthPostRes.status}`,
    );
    assert.match(bootstrapUnauthCt, /^application\/json\b/i);
    assert.equal(bootstrapUnauthCc, 'no-store');
    assert.equal(bootstrapUnauthWww, 'Bearer');
    assert.deepEqual(JSON.parse(bootstrapUnauthBody), { error: 'Unauthorized' });

    const bootstrapGetRes = await fetchWithTimeout(`${baseUrl}/api/auth/bootstrap-owner`, {
      method: 'GET',
    });
    const bootstrapGetAllow = bootstrapGetRes.headers.get('allow') ?? '';
    const bootstrapGetCc = bootstrapGetRes.headers.get('cache-control') ?? '';
    const bootstrapGetBody = await bootstrapGetRes.text();
    assert.equal(
      bootstrapGetRes.status,
      405,
      `Expected 405 for GET /api/auth/bootstrap-owner, got ${bootstrapGetRes.status}`,
    );
    assert.equal(bootstrapGetAllow, 'POST');
    assert.equal(bootstrapGetCc, 'no-store');
    assert.deepEqual(JSON.parse(bootstrapGetBody), { error: 'Method Not Allowed' });

    // 2d. GET /api/ready & POST/GET /api/auth/initialize contract checks
    const readyRes = await fetchWithTimeout(`${baseUrl}/api/ready`, { method: 'GET' });
    const readyCt = readyRes.headers.get('content-type') ?? '';
    const readyJson = JSON.parse(await readyRes.text()) as {
      expectedTablesCount?: number;
      presentTablesCount?: number;
      missingTables?: unknown;
      expectedTriggersCount?: number;
      presentTriggersCount?: number;
      missingTriggers?: unknown;
      infrastructureReady?: boolean;
      applicationSetup?: {
        ownerConfigured?: boolean;
        ownerBootstrapped?: boolean;
      };
      checks?: Record<string, boolean>;
      ready?: boolean;
    };
    assert.equal(
      readyRes.status === 200 || readyRes.status === 503,
      true,
      `Expected 200 or 503 for GET /api/ready, got ${readyRes.status}`,
    );
    assert.match(readyCt, /^application\/json\b/i);
    assert.equal(readyJson.expectedTablesCount, 22);
    assert.equal(readyJson.expectedTriggersCount, 7);
    assert.equal(readyJson.missingTables, undefined);
    assert.equal(readyJson.missingTriggers, undefined);
    assert.equal(typeof readyJson.infrastructureReady, 'boolean');
    assert.equal(typeof readyJson.applicationSetup?.ownerConfigured, 'boolean');
    assert.equal(typeof readyJson.applicationSetup?.ownerBootstrapped, 'boolean');
    assert.equal(typeof readyJson.checks?.schema0003, 'boolean');
    assert.equal(typeof readyJson.checks?.schema0004, 'boolean');
    assert.equal(typeof readyJson.checks?.ownerConfigured, 'boolean');

    const authInitUnauthRes = await fetchWithTimeout(`${baseUrl}/api/auth/initialize`, {
      method: 'POST',
    });
    assert.equal(
      authInitUnauthRes.status,
      401,
      `Expected 401 for unauthenticated POST /api/auth/initialize, got ${authInitUnauthRes.status}`,
    );
    assert.equal(authInitUnauthRes.headers.get('www-authenticate'), 'Bearer');

    const authInitGetRes = await fetchWithTimeout(`${baseUrl}/api/auth/initialize`, {
      method: 'GET',
    });
    assert.equal(
      authInitGetRes.status,
      405,
      `Expected 405 for GET /api/auth/initialize, got ${authInitGetRes.status}`,
    );
    assert.equal(authInitGetRes.headers.get('allow'), 'POST');

    // 3. Navigate-mode API 404 JSON checks (Sec-Fetch-Mode: navigate must NOT return SPA HTML)
    const navigateHeaders: Record<string, string> = {
      'Sec-Fetch-Mode': 'navigate',
      Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    };
    const unknownApiPaths = ['/api', '/api/', '/api/non-existent-route'];
    const unknownApiResults: Record<string, { status: number; contentType: string; body: string }> =
      {};

    for (const apiPath of unknownApiPaths) {
      const res = await fetchWithTimeout(`${baseUrl}${apiPath}`, {
        method: 'GET',
        headers: navigateHeaders,
      });
      const contentType = res.headers.get('content-type') ?? '';
      const bodyText = await res.text();
      assert.equal(res.status, 404, `Expected 404 for navigate GET ${apiPath}, got ${res.status}`);
      assert.match(contentType, /^application\/json\b/i);
      assert.equal(/<!doctype|<html/i.test(bodyText), false, `${apiPath} must not return HTML`);
      assert.deepEqual(JSON.parse(bodyText), { error: 'Not Found' });
      unknownApiResults[apiPath] = { status: res.status, contentType, body: bodyText };
    }

    // 4. GET /login (SPA fallback from dist/index.html)
    const loginRes = await fetchWithTimeout(`${baseUrl}/login`, {
      headers: navigateHeaders,
    });
    const loginContentType = loginRes.headers.get('content-type') ?? '';
    const loginHtml = await loginRes.text();
    assert.equal(loginRes.status, 200, `Expected 200 for /login, got ${loginRes.status}`);
    assert.match(loginContentType, /^text\/html\b/i);
    assert.match(loginHtml, /<div id="root"><\/div>/i);

    // 5. Built JS & CSS assets referenced in /login HTML
    const scriptMatch = loginHtml.match(/<script[^>]+src="([^"]+\.js)"/i);
    const styleMatch = loginHtml.match(/<link[^>]+href="([^"]+\.css)"/i);
    assert.ok(scriptMatch?.[1], 'Expected built JS asset reference in /login HTML');
    assert.ok(styleMatch?.[1], 'Expected built CSS asset reference in /login HTML');

    const jsUrl = new URL(scriptMatch[1], baseUrl).toString();
    const jsRes = await fetchWithTimeout(jsUrl);
    const jsContentType = jsRes.headers.get('content-type') ?? '';
    const jsBody = await jsRes.text();
    assert.equal(jsRes.status, 200, `Expected 200 for JS asset ${scriptMatch[1]}`);
    assert.match(jsContentType, /javascript/i);
    assert.ok(jsBody.length > 0, 'JS asset body should not be empty');

    const cssUrl = new URL(styleMatch[1], baseUrl).toString();
    const cssRes = await fetchWithTimeout(cssUrl);
    const cssContentType = cssRes.headers.get('content-type') ?? '';
    const cssBody = await cssRes.text();
    assert.equal(cssRes.status, 200, `Expected 200 for CSS asset ${styleMatch[1]}`);
    assert.match(cssContentType, /^text\/css\b/i);
    assert.ok(cssBody.length > 0, 'CSS asset body should not be empty');

    // Assert process cleanup succeeded before reporting PASS
    const cleanupStatus = await cleanup();
    assert.equal(
      cleanupStatus.stopped && cleanupStatus.verified,
      true,
      `Worker process cleanup failed: ${JSON.stringify(cleanupStatus)}`,
    );

    console.log(
      JSON.stringify(
        {
          baseUrl,
          platform: process.platform,
          checks: {
            healthGet: {
              status: healthRes.status,
              contentType: healthContentType,
              body: healthBodyText,
            },
            healthHead: {
              status: headHealthRes.status,
              contentType: headHealthContentType,
              bodyLength: headHealthBodyText.length,
            },
            authSessionUnauthenticatedGet: {
              status: authSessionUnauthRes.status,
              contentType: authSessionUnauthCt,
              cacheControl: authSessionUnauthCc,
              wwwAuthenticate: authSessionUnauthWww,
              body: authSessionUnauthBody,
            },
            authSessionPost: {
              status: authSessionPostRes.status,
              allow: authSessionPostAllow,
              cacheControl: authSessionPostCc,
              body: authSessionPostBody,
            },
            authBootstrapOwnerUnauthenticatedPost: {
              status: bootstrapUnauthPostRes.status,
              contentType: bootstrapUnauthCt,
              cacheControl: bootstrapUnauthCc,
              wwwAuthenticate: bootstrapUnauthWww,
              body: bootstrapUnauthBody,
            },
            authBootstrapOwnerGet: {
              status: bootstrapGetRes.status,
              allow: bootstrapGetAllow,
              cacheControl: bootstrapGetCc,
              body: bootstrapGetBody,
            },
            unknownApiNavigate: unknownApiResults,
            login: { status: loginRes.status, contentType: loginContentType },
            jsAsset: { path: scriptMatch[1], status: jsRes.status, contentType: jsContentType },
            cssAsset: { path: styleMatch[1], status: cssRes.status, contentType: cssContentType },
          },
          cleanup: cleanupStatus,
        },
        null,
        2,
      ),
    );
  } catch (error) {
    primaryError = error;
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);

    const finalCleanup = await cleanup();
    if (!finalCleanup.stopped || !finalCleanup.verified) {
      const cleanupError = new Error(
        `Worker process cleanup verification failed: ${JSON.stringify(finalCleanup)}`,
      );
      if (primaryError) {
        console.error(primaryError);
      }
      throw cleanupError;
    }

    if (primaryError) {
      throw primaryError;
    }
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
