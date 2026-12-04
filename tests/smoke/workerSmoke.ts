import assert from 'node:assert/strict';
import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import path from 'node:path';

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

async function waitForHealth(baseUrl: string, timeoutMs: number, logs: string[]): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = 'No response yet';

  while (Date.now() < deadline) {
    try {
      const res = await fetch(`${baseUrl}/api/health`);
      if (res.status === 200) {
        return;
      }
      lastError = `HTTP ${res.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((resolve) => setTimeout(resolve, 350));
  }

  throw new Error(
    `Timed out waiting for local Worker at ${baseUrl}/api/health (${lastError}).\nLogs:\n${logs.join('')}`,
  );
}

async function stopProcess(proc: ChildProcess | null): Promise<void> {
  if (!proc || proc.exitCode !== null || proc.killed) {
    return;
  }

  proc.kill('SIGTERM');
  await new Promise<void>((resolve) => {
    const timer = setTimeout(() => {
      if (proc.exitCode === null) {
        proc.kill('SIGKILL');
      }
      resolve();
    }, 3000);
    proc.once('exit', () => {
      clearTimeout(timer);
      resolve();
    });
  });
}

async function run(): Promise<void> {
  const distIndex = path.resolve(process.cwd(), 'dist/index.html');
  if (!fs.existsSync(distIndex)) {
    throw new Error('dist/index.html not found. Run `bun run build` before running `bun run smoke:worker`.');
  }

  let workerProc: ChildProcess | null = null;
  const logs: string[] = [];
  const externalBaseUrl = process.env.SMOKE_BASE_URL?.trim();
  const port = externalBaseUrl ? null : await getFreePort();
  const baseUrl = externalBaseUrl ?? `http://127.0.0.1:${port}`;

  try {
    if (!externalBaseUrl) {
      workerProc = spawn(
        'bunx',
        [
          'wrangler',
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
          stdio: ['ignore', 'pipe', 'pipe'],
          env: {
            ...process.env,
            CI: '1',
          },
        },
      );

      workerProc.stdout?.on('data', (chunk) => logs.push(String(chunk)));
      workerProc.stderr?.on('data', (chunk) => logs.push(String(chunk)));

      workerProc.once('exit', (code) => {
        if (code !== null && code !== 0) {
          logs.push(`\nwrangler dev exited early with code ${code}\n`);
        }
      });

      await waitForHealth(baseUrl, 25000, logs);
    }

    // 1. GET /api/health
    const healthRes = await fetch(`${baseUrl}/api/health`);
    const healthContentType = healthRes.headers.get('content-type') ?? '';
    const healthBodyText = await healthRes.text();
    assert.equal(healthRes.status, 200, `Expected 200 for /api/health, got ${healthRes.status}`);
    assert.match(healthContentType, /^application\/json\b/i);
    assert.equal(healthBodyText, '{"ok":true}');

    // 2. GET /api/<unknown>
    const unknownRes = await fetch(`${baseUrl}/api/non-existent-route`);
    const unknownContentType = unknownRes.headers.get('content-type') ?? '';
    const unknownBodyText = await unknownRes.text();
    assert.equal(unknownRes.status, 404, `Expected 404 for unknown API route, got ${unknownRes.status}`);
    assert.match(unknownContentType, /^application\/json\b/i);
    assert.equal(/<!doctype|<html/i.test(unknownBodyText), false);
    assert.deepEqual(JSON.parse(unknownBodyText), { error: 'Not Found' });

    // 3. GET /login (SPA fallback from dist/index.html)
    const loginRes = await fetch(`${baseUrl}/login`);
    const loginContentType = loginRes.headers.get('content-type') ?? '';
    const loginHtml = await loginRes.text();
    assert.equal(loginRes.status, 200, `Expected 200 for /login, got ${loginRes.status}`);
    assert.match(loginContentType, /^text\/html\b/i);
    assert.match(loginHtml, /<div id="root"><\/div>/i);

    // 4. Built JS & CSS assets referenced in /login HTML
    const scriptMatch = loginHtml.match(/<script[^>]+src="([^"]+\.js)"/i);
    const styleMatch = loginHtml.match(/<link[^>]+href="([^"]+\.css)"/i);
    assert.ok(scriptMatch?.[1], 'Expected built JS asset reference in /login HTML');
    assert.ok(styleMatch?.[1], 'Expected built CSS asset reference in /login HTML');

    const jsUrl = new URL(scriptMatch[1], baseUrl).toString();
    const jsRes = await fetch(jsUrl);
    const jsContentType = jsRes.headers.get('content-type') ?? '';
    const jsBody = await jsRes.text();
    assert.equal(jsRes.status, 200, `Expected 200 for JS asset ${scriptMatch[1]}`);
    assert.match(jsContentType, /javascript/i);
    assert.ok(jsBody.length > 0, 'JS asset body should not be empty');

    const cssUrl = new URL(styleMatch[1], baseUrl).toString();
    const cssRes = await fetch(cssUrl);
    const cssContentType = cssRes.headers.get('content-type') ?? '';
    const cssBody = await cssRes.text();
    assert.equal(cssRes.status, 200, `Expected 200 for CSS asset ${styleMatch[1]}`);
    assert.match(cssContentType, /^text\/css\b/i);
    assert.ok(cssBody.length > 0, 'CSS asset body should not be empty');

    console.log(
      JSON.stringify(
        {
          baseUrl,
          checks: {
            health: { status: healthRes.status, contentType: healthContentType, body: healthBodyText },
            unknownApi: {
              path: '/api/non-existent-route',
              status: unknownRes.status,
              contentType: unknownContentType,
              body: unknownBodyText,
            },
            login: { status: loginRes.status, contentType: loginContentType },
            jsAsset: { path: scriptMatch[1], status: jsRes.status, contentType: jsContentType },
            cssAsset: { path: styleMatch[1], status: cssRes.status, contentType: cssContentType },
          },
        },
        null,
        2,
      ),
    );
  } finally {
    await stopProcess(workerProc);
  }
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
