import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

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
    controller.abort(new Error(`Request timed out after ${timeoutMs}ms: ${init?.method ?? 'GET'} ${url}`));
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

function killProcessTree(proc: ChildProcess, signal: NodeJS.Signals): void {
  if (proc.pid && process.platform !== 'win32') {
    try {
      process.kill(-proc.pid, signal);
      return;
    } catch {
      // Fall back to direct child signal if process group already exited
    }
  }
  proc.kill(signal);
}

async function stopProcess(proc: ChildProcess | null): Promise<{
  stopped: boolean;
  exitCode: number | null;
  signalCode: NodeJS.Signals | null;
}> {
  if (!proc) {
    return { stopped: true, exitCode: null, signalCode: null };
  }

  if (proc.exitCode !== null || proc.signalCode !== null) {
    return { stopped: true, exitCode: proc.exitCode, signalCode: proc.signalCode };
  }

  await new Promise<void>((resolve) => {
    let settled = false;
    const finish = () => {
      if (!settled) {
        settled = true;
        clearTimeout(forceTimer);
        clearTimeout(hardTimeout);
        resolve();
      }
    };

    const forceTimer = setTimeout(() => {
      if (proc.exitCode === null && proc.signalCode === null) {
        try {
          killProcessTree(proc, 'SIGKILL');
        } catch {
          // Ignore already-dead process
        }
      }
    }, 2500);

    const hardTimeout = setTimeout(finish, 4000);
    proc.once('exit', finish);

    try {
      killProcessTree(proc, 'SIGTERM');
    } catch {
      finish();
    }
  });

  return {
    stopped: proc.exitCode !== null || proc.signalCode !== null,
    exitCode: proc.exitCode,
    signalCode: proc.signalCode,
  };
}

function resolveLocalWranglerBin(): string {
  const binName = process.platform === 'win32' ? 'wrangler.cmd' : 'wrangler';
  const localBin = path.resolve(process.cwd(), 'node_modules', '.bin', binName);
  if (!fs.existsSync(localBin)) {
    throw new Error(
      `Local Wrangler binary not found at ${localBin}. Run \`bun install --frozen-lockfile\` first (smoke test never downloads Wrangler from network).`,
    );
  }
  return localBin;
}

async function run(): Promise<void> {
  const distIndex = path.resolve(process.cwd(), 'dist/index.html');
  if (!fs.existsSync(distIndex)) {
    throw new Error('dist/index.html not found. Run `bun run build` before running `bun run smoke:worker`.');
  }

  const state: WorkerRuntimeState = {
    proc: null,
    logs: [],
    fatalError: null,
  };

  const externalBaseUrl = process.env.SMOKE_BASE_URL?.trim();
  const port = externalBaseUrl ? null : await getFreePort();
  const baseUrl = externalBaseUrl ?? `http://127.0.0.1:${port}`;
  let cleanupDone = false;

  const cleanup = async () => {
    if (cleanupDone) {
      return { stopped: true, exitCode: null, signalCode: null };
    }
    cleanupDone = true;
    return stopProcess(state.proc);
  };

  const onSignal = (signal: NodeJS.Signals) => {
    void cleanup().finally(() => process.exit(signal === 'SIGINT' ? 130 : 143));
  };

  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);

  try {
    if (!externalBaseUrl) {
      const wranglerBin = resolveLocalWranglerBin();
      const proc = spawn(
        wranglerBin,
        [
          'dev',
          '--local',
          '--ip',
          '127.0.0.1',
          '--port',
          String(port),
          '--show-interactive-dev-session=false',
        ],
        {
          cwd: process.cwd(),
          detached: process.platform !== 'win32',
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            CI: '1',
          },
        },
      );

      state.proc = proc;
      proc.stdout?.on('data', (chunk) => state.logs.push(String(chunk)));
      proc.stderr?.on('data', (chunk) => state.logs.push(String(chunk)));

      proc.once('error', (error) => {
        state.fatalError = error;
      });

      proc.once('exit', (code, signal) => {
        if (!cleanupDone && code !== 0) {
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

    const cleanupStatus = await cleanup();

    console.log(
      JSON.stringify(
        {
          baseUrl,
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
  } finally {
    process.removeListener('SIGINT', onSignal);
    process.removeListener('SIGTERM', onSignal);
    await cleanup();
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
