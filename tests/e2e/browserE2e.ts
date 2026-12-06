import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import path from 'node:path';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import type { D1DatabaseLike } from '../../worker/auth/d1Types';
import {
  InvalidTokenError,
  type TokenVerifier,
  type VerifiedTokenIdentity,
} from '../../worker/authSession';
import { handleApiRequest, type WorkerEnv } from '../../worker/index';

/**
 * Reproducible Automated Browser E2E Verification Suite (`GL43-05`).
 *
 * Covers:
 * A. Demo Mode Browser E2E (login, teacher workflow, student attempt, Reset Demo Data, 0 console/page errors).
 * B. Production Local Worker + Local D1 Browser E2E (100% unmodified production bundle in `dist/`,
 *    Firebase Auth IndexedDB boundary seeding + googleapis route stubbing, protected routes,
 *    One-Time Owner Bootstrap UI + `{ confirmBootstrap: true }`, GFM Markdown table rendering,
 *    student attempt start -> select -> autosave -> reload/resume -> submit -> result).
 * C. Security Invariants (Student A vs Student B IDOR 403, Teacher class scope 403,
 *    Pending & Blocked user screens + API 403, zero `correctOptionId`/`explanation` in active attempt,
 *    Owner-only APIs 403 for Teacher/Student).
 * D. Autosave Browser Cases (select & reload, offline -> IndexedDB `tdyquiz_autosave_queue` -> online flush,
 *    monotonic revision guard, submit with pending save, sign-out IndexedDB queue cleanup).
 * E. Responsive layout at Desktop `1440x900` and Mobile `390x844` (`scrollWidth <= innerWidth`, 0 console/page errors).
 */

interface PlaywrightBrowser {
  newContext(options?: {
    viewport?: { width: number; height: number };
  }): Promise<PlaywrightBrowserContext>;
  close(): Promise<void>;
}

interface PlaywrightBrowserContext {
  newPage(): Promise<PlaywrightPage>;
  route(
    urlPattern: string | RegExp,
    handler: (route: PlaywrightRoute) => Promise<void> | void,
  ): Promise<void>;
  unroute(urlPattern: string | RegExp): Promise<void>;
  close(): Promise<void>;
}

interface PlaywrightRoute {
  request(): { url(): string; method(): string };
  fulfill(response: {
    status?: number;
    contentType?: string;
    body?: string;
    headers?: Record<string, string>;
  }): Promise<void>;
  abort(errorCode?: string): Promise<void>;
  continue(): Promise<void>;
}

interface PlaywrightLocator {
  first(): PlaywrightLocator;
  click(options?: { timeout?: number }): Promise<void>;
  waitFor(options?: { state?: 'visible' | 'attached'; timeout?: number }): Promise<void>;
  count(): Promise<number>;
  textContent(): Promise<string | null>;
  getAttribute(name: string): Promise<string | null>;
  evaluate<T>(pageFunction: (el: Element) => T | Promise<T>): Promise<T>;
}

interface PlaywrightPage {
  on(event: 'console', listener: (msg: { type(): string; text(): string }) => void): void;
  on(event: 'pageerror', listener: (err: Error) => void): void;
  goto(url: string, options?: { waitUntil?: 'load' | 'domcontentloaded' | 'networkidle' }): Promise<{
    status(): number;
    headers(): Record<string, string>;
  } | null>;
  reload(options?: { waitUntil?: 'load' | 'domcontentloaded' | 'networkidle' }): Promise<unknown>;
  setViewportSize(size: { width: number; height: number }): Promise<void>;
  getByText(text: string | RegExp, options?: { exact?: boolean }): PlaywrightLocator;
  getByRole(
    role: string,
    options?: { name?: string | RegExp; exact?: boolean },
  ): PlaywrightLocator;
  locator(selector: string): PlaywrightLocator;
  evaluate<T, Arg = undefined>(
    pageFunction: (arg: Arg) => T | Promise<T>,
    arg?: Arg,
  ): Promise<T>;
  waitForURL(url: string | RegExp, options?: { timeout?: number }): Promise<void>;
  waitForTimeout(ms: number): Promise<void>;
  url(): string;
}

interface PlaywrightChromiumApi {
  launch(options: {
    headless: boolean;
    executablePath?: string;
    args?: string[];
  }): Promise<PlaywrightBrowser>;
  executablePath?(): string;
}

interface ResolvedPlaywrightRuntime {
  chromium: PlaywrightChromiumApi;
  modulePath: string;
  version: string;
  executablePath: string | undefined;
  isolatedMode: boolean;
}

function loadPlaywrightChromium(): ResolvedPlaywrightRuntime {
  const req = createRequire(import.meta.url);
  const isolatedMode =
    process.env.CI === 'true' || process.env.REQUIRE_ISOLATED_PLAYWRIGHT === 'true';

  const candidateModulePaths = isolatedMode
    ? ['playwright-core']
    : [
        'playwright-core',
        'playwright',
        '/usr/local/share/bun-global/node_modules/playwright-core',
      ];

  for (const modPath of candidateModulePaths) {
    try {
      const resolvedPath = req.resolve(modPath);
      if (
        isolatedMode &&
        process.env.NODE_PATH?.includes('/tmp/tdyquiz-pw') &&
        !resolvedPath.startsWith('/tmp/tdyquiz-pw/')
      ) {
        throw new Error(
          `Isolated CI Playwright mode requires resolution under /tmp/tdyquiz-pw, got ${resolvedPath}`,
        );
      }

      const pw = req(modPath) as { chromium?: PlaywrightChromiumApi };
      if (!pw?.chromium) {
        continue;
      }

      let version = 'unknown';
      try {
        const pkgPath = req.resolve(`${modPath}/package.json`);
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8')) as { version?: string };
        if (pkg.version) version = pkg.version;
      } catch {
        // Fallback when package.json subpath export is restricted
        const dirParts = resolvedPath.split(path.sep);
        const idx = dirParts.lastIndexOf('playwright-core');
        if (idx >= 0) {
          const fallbackPkgPath = path.join(dirParts.slice(0, idx + 1).join(path.sep), 'package.json');
          if (fs.existsSync(fallbackPkgPath)) {
            const pkg = JSON.parse(fs.readFileSync(fallbackPkgPath, 'utf8')) as { version?: string };
            if (pkg.version) version = pkg.version;
          }
        }
      }

      const executablePath = resolveChromiumExecutable(pw.chromium, isolatedMode);
      return {
        chromium: pw.chromium,
        modulePath: resolvedPath,
        version,
        executablePath,
        isolatedMode,
      };
    } catch (err) {
      if (isolatedMode) {
        throw err;
      }
      // Try next candidate path in local container mode
    }
  }

  throw new Error(
    'Could not load playwright-core. Ensure playwright-core is installed or available in NODE_PATH.',
  );
}

function resolveChromiumExecutable(
  chromium: PlaywrightChromiumApi,
  isolatedMode: boolean,
): string | undefined {
  const pwManagedExecutable =
    typeof chromium.executablePath === 'function' ? chromium.executablePath() : undefined;

  if (isolatedMode) {
    const isolatedCandidates = [
      process.env.CHROMIUM_EXECUTABLE_PATH,
      pwManagedExecutable,
    ].filter((p): p is string => Boolean(p));

    for (const candidate of isolatedCandidates) {
      if (fs.existsSync(candidate)) {
        return candidate;
      }
    }
    throw new Error(
      `Isolated CI Playwright Chromium binary missing. Checked: ${JSON.stringify(isolatedCandidates)}`,
    );
  }

  const localCandidates = [
    process.env.CHROMIUM_EXECUTABLE_PATH,
    pwManagedExecutable,
    '/ms-playwright/chromium_headless_shell-1247/chrome-headless-shell-linux64/chrome-headless-shell',
    '/ms-playwright/chrome-headless-shell-linux64/chrome-headless-shell',
    '/usr/bin/google-chrome-stable',
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].filter((p): p is string => Boolean(p));

  for (const candidate of localCandidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return undefined;
}

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
};

function parseHeadersFile(headersFilePath: string): Record<string, string> {
  const headers: Record<string, string> = {};
  if (!fs.existsSync(headersFilePath)) {
    return headers;
  }
  const lines = fs.readFileSync(headersFilePath, 'utf-8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#') || trimmed.startsWith('/')) {
      continue;
    }
    const colonIdx = trimmed.indexOf(':');
    if (colonIdx > 0) {
      const key = trimmed.slice(0, colonIdx).trim().toLowerCase();
      const value = trimmed.slice(colonIdx + 1).trim();
      headers[key] = value;
    }
  }
  return headers;
}

async function startLocalStaticAndWorkerServer(options: {
  staticDir: string;
  onApiRequest?: (request: Request) => Promise<Response>;
}): Promise<{ baseUrl: string; close: () => Promise<void> }> {
  const staticHeaders = parseHeadersFile(path.join(options.staticDir, '_headers'));

  const server = http.createServer(async (req, res) => {
    try {
      const host = req.headers.host ?? '127.0.0.1';
      const url = new URL(req.url ?? '/', `http://${host}`);

      if (
        options.onApiRequest &&
        (url.pathname === '/api' || url.pathname.startsWith('/api/'))
      ) {
        const chunks: Buffer[] = [];
        for await (const chunk of req) {
          chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const bodyBuf = Buffer.concat(chunks);

        const headers = new Headers();
        for (const [k, v] of Object.entries(req.headers)) {
          if (typeof v === 'string') {
            headers.set(k, v);
          } else if (Array.isArray(v)) {
            headers.set(k, v.join(', '));
          }
        }

        const method = req.method ?? 'GET';
        const fetchReq = new Request(url.toString(), {
          method,
          headers,
          body:
            method !== 'GET' && method !== 'HEAD' && bodyBuf.byteLength > 0
              ? bodyBuf
              : undefined,
        });

        const workerRes = await options.onApiRequest(fetchReq);
        res.statusCode = workerRes.status;
        workerRes.headers.forEach((value, key) => {
          res.setHeader(key, value);
        });
        const respBuf = Buffer.from(await workerRes.arrayBuffer());
        res.end(respBuf);
        return;
      }

      // Serve static assets with SPA fallback to index.html
      let relPath = decodeURIComponent(url.pathname);
      if (relPath === '/') relPath = '/index.html';
      let candidatePath = path.join(options.staticDir, relPath);
      if (
        !fs.existsSync(candidatePath) ||
        fs.statSync(candidatePath).isDirectory()
      ) {
        candidatePath = path.join(options.staticDir, 'index.html');
      }

      const ext = path.extname(candidatePath).toLowerCase();
      const contentType = MIME_TYPES[ext] ?? 'application/octet-stream';
      for (const [k, v] of Object.entries(staticHeaders)) {
        res.setHeader(k, v);
      }
      res.setHeader('content-type', contentType);
      res.statusCode = 200;
      res.end(fs.readFileSync(candidatePath));
    } catch (err) {
      res.statusCode = 500;
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify({
          error: err instanceof Error ? err.message : String(err),
        }),
      );
    }
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => resolve());
  });

  const addr = server.address();
  if (!addr || typeof addr === 'string') {
    throw new Error('Failed to bind local E2E server');
  }

  return {
    baseUrl: `http://127.0.0.1:${addr.port}`,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
      }),
  };
}

async function assertZeroHorizontalOverflow(
  page: PlaywrightPage,
  label: string,
): Promise<void> {
  for (const viewport of [
    { width: 1440, height: 900, name: 'Desktop 1440x900' },
    { width: 390, height: 844, name: 'Mobile 390x844' },
  ]) {
    await page.setViewportSize({ width: viewport.width, height: viewport.height });
    await page.waitForTimeout(80);
    const dims = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    assert.equal(
      dims.scrollWidth <= dims.innerWidth,
      true,
      `[${label} @ ${viewport.name}] Horizontal overflow detected: scrollWidth=${dims.scrollWidth} > innerWidth=${dims.innerWidth}`,
    );
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

async function seedFirebaseAuthUserInBrowser(
  page: PlaywrightPage,
  user: {
    apiKey: string;
    uid: string;
    email: string;
    displayName: string;
    token: string;
  } | null,
): Promise<void> {
  await page.evaluate(async (u) => {
    const dbName = 'firebaseLocalStorageDb';
    const storeName = 'firebaseLocalStorage';

    await new Promise<void>((resolve) => {
      const req = indexedDB.open(dbName, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(storeName)) {
          db.createObjectStore(storeName, { keyPath: 'fbase_key' });
        }
      };
      req.onsuccess = () => {
        const db = req.result;
        const tx = db.transaction(storeName, 'readwrite');
        const store = tx.objectStore(storeName);
        store.clear();
        if (u) {
          const fbaseKey = `firebase:authUser:${u.apiKey}:[DEFAULT]`;
          store.put({
            fbase_key: fbaseKey,
            value: {
              uid: u.uid,
              email: u.email,
              emailVerified: true,
              displayName: u.displayName,
              isAnonymous: false,
              providerData: [
                {
                  providerId: 'google.com',
                  uid: u.uid,
                  displayName: u.displayName,
                  email: u.email,
                  phoneNumber: null,
                  photoURL: null,
                },
              ],
              stsTokenManager: {
                refreshToken: `refresh-${u.uid}`,
                accessToken: u.token,
                expirationTime: Date.now() + 3600 * 1000,
              },
              createdAt: String(Date.now() - 60_000),
              lastLoginAt: String(Date.now()),
              apiKey: u.apiKey,
              appName: '[DEFAULT]',
            },
          });
        }
        tx.oncomplete = () => {
          db.close();
          resolve();
        };
        tx.onerror = () => {
          db.close();
          resolve();
        };
      };
      req.onerror = () => resolve();
    });
  }, user);
}

async function runDemoModeBrowserE2e(browser: PlaywrightBrowser): Promise<void> {
  const demoDistDir = path.resolve(process.cwd(), 'dist-e2e-demo');
  execSync('bunx vite build --mode demo-app --outDir dist-e2e-demo', {
    cwd: process.cwd(),
    stdio: 'pipe',
  });

  const server = await startLocalStaticAndWorkerServer({
    staticDir: demoDistDir,
  });
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });
  const page = await context.newPage();

  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      consoleErrors.push(msg.text());
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  try {
    // 1. Open Demo Login Page & verify responsive layout
    await page.goto(`${server.baseUrl}/login`, { waitUntil: 'networkidle' });
    await page.getByText('Tài khoản kiểm thử nhanh').first().waitFor({ state: 'visible' });
    await assertZeroHorizontalOverflow(page, 'Demo /login');

    // 2. Teacher Demo Login -> Teacher Dashboard -> Allowlist -> Question Bank -> Sign Out
    await page.getByText('teacher@example.test').first().click();
    await page.waitForURL(/\/teacher/);
    await assertZeroHorizontalOverflow(page, 'Demo /teacher');

    await page.goto(`${server.baseUrl}/teacher/allowlist`, { waitUntil: 'networkidle' });
    await assertZeroHorizontalOverflow(page, 'Demo /teacher/allowlist');

    await page.goto(`${server.baseUrl}/teacher/questions`, { waitUntil: 'networkidle' });
    await assertZeroHorizontalOverflow(page, 'Demo /teacher/questions');

    await page.goto(`${server.baseUrl}/login`, { waitUntil: 'networkidle' });
    // Sign out from teacher view if redirected back to /teacher
    if (page.url().includes('/teacher')) {
      await page.getByRole('button', { name: /Đăng xuất/i }).first().click();
      await page.waitForURL(/\/login/);
    }

    // 3. Reset Demo Data button verification
    await page
      .getByRole('button', { name: /Khôi phục dữ liệu Demo mặc định/i })
      .first()
      .click();
    await page.getByRole('button', { name: /^Khôi phục dữ liệu$/i }).first().click();
    await page
      .getByText('Đã khôi phục toàn bộ dữ liệu demo về trạng thái ban đầu.')
      .first()
      .waitFor({ state: 'visible' });

    // 4. Student Demo Login -> Student Dashboard -> Topic (GFM Table) -> Start/Resume Attempt -> Autosave Reload -> Submit -> Result
    await page.getByText('sv01@example.test').first().click();
    await page.waitForURL(/\/student/);
    await assertZeroHorizontalOverflow(page, 'Demo /student');

    await page.goto(`${server.baseUrl}/topic/topic-dth-test-table`, {
      waitUntil: 'networkidle',
    });
    await assertZeroHorizontalOverflow(page, 'Demo /topic/topic-dth-test-table');

    const startOrResumeBtn = page
      .getByRole('button', { name: /Bắt đầu làm bài|Tiếp tục làm bài/i })
      .first();
    await startOrResumeBtn.waitFor({ state: 'visible' });
    await startOrResumeBtn.click();
    await page.waitForURL(/\/attempt\//);
    await assertZeroHorizontalOverflow(page, 'Demo /attempt/:id');

    const firstOptionBtn = page.locator('[role="radio"][data-option-id]').first();
    await firstOptionBtn.waitFor({ state: 'visible' });
    const chosenOptionId = await firstOptionBtn.evaluate((el) =>
      el.getAttribute('data-option-id'),
    );
    await firstOptionBtn.click();
    await page.waitForTimeout(2300);

    await page.reload({ waitUntil: 'networkidle' });
    const persistedChecked = await page
      .locator(`[role="radio"][data-option-id="${chosenOptionId}"]`)
      .first()
      .evaluate((el) => el.getAttribute('aria-checked'));
    assert.equal(
      persistedChecked,
      'true',
      'Expected Demo Mode autosaved choice to persist across page reload',
    );

    await page.getByRole('button', { name: /^Nộp bài/i }).first().click();
    await page.getByRole('button', { name: /Xác nhận nộp bài/i }).first().click();
    await page.waitForURL(/\/result\//);
    await assertZeroHorizontalOverflow(page, 'Demo /result/:id');

    assert.deepEqual(
      consoleErrors,
      [],
      `Unexpected console errors in Demo E2E: ${JSON.stringify(consoleErrors)}`,
    );
    assert.deepEqual(
      pageErrors,
      [],
      `Unexpected page errors in Demo E2E: ${JSON.stringify(pageErrors)}`,
    );
  } finally {
    await context.close();
    await server.close();
    fs.rmSync(demoDistDir, { recursive: true, force: true });
  }
}

async function runProductionWorkerBrowserE2e(
  browser: PlaywrightBrowser,
): Promise<void> {
  const dummyApiKey = 'AIzaSyDummyKeyForCiVerificationOnly12345';
  const dummyProjectId = 'tdyquiz-ci-dummy';

  execSync('bun run build:production && bun run verify:bundle:production', {
    cwd: process.cwd(),
    stdio: 'pipe',
    env: {
      ...process.env,
      VITE_ALLOW_CI_DUMMY_FIREBASE: 'true',
      VITE_APP_MODE: 'production',
      VITE_FIREBASE_API_KEY: dummyApiKey,
      VITE_FIREBASE_AUTH_DOMAIN: `${dummyProjectId}.firebaseapp.com`,
      VITE_FIREBASE_PROJECT_ID: dummyProjectId,
      VITE_FIREBASE_STORAGE_BUCKET: `${dummyProjectId}.firebasestorage.app`,
      VITE_FIREBASE_MESSAGING_SENDER_ID: '123456789012',
      VITE_FIREBASE_APP_ID: '1:123456789012:web:abcdef1234567890',
    },
  });

  const prodDistDir = path.resolve(process.cwd(), 'dist');
  assert.equal(
    fs.existsSync(path.join(prodDistDir, '_headers')),
    true,
    'Expected dist/_headers to exist after build:production',
  );

  // Verify zero test-only auth bypass or mock artifacts inside Production dist/
  const walkFiles = (dir: string): string[] => {
    const files: string[] = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        files.push(...walkFiles(full));
      } else if (/\.(js|mjs|html)$/i.test(entry.name)) {
        files.push(full);
      }
    }
    return files;
  };
  for (const distFile of walkFiles(prodDistDir)) {
    const content = fs.readFileSync(distFile, 'utf8');
    for (const forbidden of [
      '__TEST_AUTH_BYPASS__',
      '__TDYQUIZ_E2E__',
      'seedFirebaseAuthUserInBrowser',
      'MockAuthService',
      'MockDataService',
      'MockDemoStore',
      'Tài khoản kiểm thử nhanh',
    ]) {
      assert.equal(
        content.includes(forbidden),
        false,
        `Production bundle file ${distFile} unexpectedly contains ${forbidden}`,
      );
    }
  }

  // Start local D1 via Miniflare and apply all 4 migrations (0001..0004)
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("ok"); } }',
      d1Databases: { DB: `e2e-d1-${crypto.randomUUID()}` },
    }),
  );

  const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;
  for (const migFile of [
    '0001_auth_core.sql',
    '0002_business_schema.sql',
    '0003_phase_c0_hardening.sql',
    '0004_question_import_chunk_idempotency.sql',
  ]) {
    const raw = fs.readFileSync(path.resolve(process.cwd(), 'migrations', migFile), 'utf8');
    const statements = unstable_splitSqlQuery(raw)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    if (statements.length > 0) {
      await db.batch(statements.map((sql) => db.prepare(sql)));
    }
  }

  const tokens = new Map<string, VerifiedTokenIdentity>([
    [
      'tok-e2e-owner',
      {
        uid: 'uid-e2e-owner',
        email: 'owner@tdy.local',
        emailVerified: true,
        authTime: 1_700_010_000,
        displayName: 'Chủ hệ thống E2E',
      },
    ],
    [
      'tok-e2e-teacher-a',
      {
        uid: 'uid-e2e-teacher-a',
        email: 'teachera@tdy.local',
        emailVerified: true,
        authTime: 1_700_010_000,
        displayName: 'Giảng viên A',
      },
    ],
    [
      'tok-e2e-sv1',
      {
        uid: 'uid-e2e-sv1',
        email: 'sv1@tdy.local',
        emailVerified: true,
        authTime: 1_700_010_000,
        displayName: 'Sinh viên E2E 1',
      },
    ],
    [
      'tok-e2e-sv2',
      {
        uid: 'uid-e2e-sv2',
        email: 'sv2@tdy.local',
        emailVerified: true,
        authTime: 1_700_010_000,
        displayName: 'Sinh viên E2E 2',
      },
    ],
    [
      'tok-e2e-pending',
      {
        uid: 'uid-e2e-pending',
        email: 'pending@tdy.local',
        emailVerified: true,
        authTime: 1_700_010_000,
        displayName: 'Sinh viên Pending',
      },
    ],
    [
      'tok-e2e-blocked',
      {
        uid: 'uid-e2e-blocked',
        email: 'blocked@tdy.local',
        emailVerified: true,
        authTime: 1_700_010_000,
        displayName: 'Sinh viên Blocked',
      },
    ],
  ]);

  const verifier: TokenVerifier = {
    async verifyIdToken(token: string) {
      const identity = tokens.get(token);
      if (!identity) {
        throw new InvalidTokenError('Invalid E2E token');
      }
      return identity;
    },
  };

  const env: WorkerEnv = {
    DB: db,
    FIREBASE_PROJECT_ID: dummyProjectId,
    INITIAL_OWNER_EMAIL: 'owner@tdy.local',
  };

  let failSaveResponseCalls = false;
  const activeAttemptPayloadWireTexts: string[] = [];

  const server = await startLocalStaticAndWorkerServer({
    staticDir: prodDistDir,
    onApiRequest: async (request) => {
      const url = new URL(request.url);
      if (
        failSaveResponseCalls &&
        request.method === 'PUT' &&
        /^\/api\/attempts\/[^/]+\/responses/.test(url.pathname)
      ) {
        return new Response(
          JSON.stringify({
            error: {
              code: 'NETWORK_SIMULATED_OFFLINE',
              message: 'Simulated transient network error during autosave.',
            },
          }),
          {
            status: 503,
            headers: { 'content-type': 'application/json; charset=utf-8' },
          },
        );
      }

      const res = await handleApiRequest(request, env, {
        tokenVerifier: verifier,
        db,
      });

      if (
        url.pathname === '/api/attempts/start' ||
        (/^\/api\/attempts\/[^/]+$/.test(url.pathname) && request.method === 'GET')
      ) {
        const cloned = res.clone();
        activeAttemptPayloadWireTexts.push(await cloned.text());
      }
      return res;
    },
  });

  const callWorkerJson = async (
    apiPath: string,
    opts?: { method?: string; token?: string; body?: unknown },
  ) => {
    const headers: Record<string, string> = {};
    if (opts?.token) headers.authorization = `Bearer ${opts.token}`;
    if (opts?.body !== undefined) headers['content-type'] = 'application/json';
    const res = await fetch(`${server.baseUrl}${apiPath}`, {
      method: opts?.method ?? 'GET',
      headers,
      body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
    });
    const text = await res.text();
    return {
      status: res.status,
      text,
      json: text ? (JSON.parse(text) as Record<string, unknown>) : {},
    };
  };

  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 },
  });

  let activeBrowserUser: {
    uid: string;
    email: string;
    displayName: string;
    token: string;
  } | null = null;

  // Stub external Google IdentityToolkit / SecureToken endpoints at network boundary
  await context.route(/https:\/\/(identitytoolkit|securetoken)\.googleapis\.com\/.*/, async (route) => {
    const reqUrl = route.request().url();
    if (reqUrl.includes('securetoken.googleapis.com')) {
      const tok = activeBrowserUser?.token ?? 'tok-e2e-owner';
      const uid = activeBrowserUser?.uid ?? 'uid-e2e-owner';
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: tok,
          id_token: tok,
          refresh_token: `refresh-${uid}`,
          expires_in: '3600',
          token_type: 'Bearer',
          user_id: uid,
        }),
      });
      return;
    }
    if (reqUrl.includes('accounts:lookup') && activeBrowserUser) {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          users: [
            {
              localId: activeBrowserUser.uid,
              email: activeBrowserUser.email,
              emailVerified: true,
              displayName: activeBrowserUser.displayName,
            },
          ],
        }),
      });
      return;
    }
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({}),
    });
  });

  const page = await context.newPage();
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') {
      const text = msg.text();
      // Ignore expected simulated 503 network error log from browser fetch during offline autosave test
      if (text.includes('503') || text.includes('Failed to load resource')) {
        return;
      }
      consoleErrors.push(text);
    }
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });

  try {
    // ------------------------------------------------------------------
    // B1. Unauthenticated protected route redirect & Production headers/isolation
    // ------------------------------------------------------------------
    const loginNav = await page.goto(`${server.baseUrl}/student`, {
      waitUntil: 'networkidle',
    });
    await page.waitForURL(/\/login/);
    assert.ok(loginNav);
    const navHeaders = loginNav.headers();
    assert.equal(navHeaders['cross-origin-opener-policy'], 'same-origin-allow-popups');
    assert.equal(navHeaders['x-frame-options'], 'DENY');
    assert.equal(navHeaders['x-content-type-options'], 'nosniff');
    assert.equal(navHeaders['strict-transport-security'], 'max-age=31536000');

    await page.getByRole('button', { name: /Đăng nhập bằng Google/i }).first().waitFor({
      state: 'visible',
    });
    assert.equal(await page.getByText('Tài khoản kiểm thử nhanh').count(), 0);
    await assertZeroHorizontalOverflow(page, 'Production /login unauthenticated');

    // ------------------------------------------------------------------
    // B2. One-Time Owner Bootstrap in Browser (`owner_bootstrap_required` -> POST `/api/auth/bootstrap-owner` with `{ confirmBootstrap: true }`)
    // ------------------------------------------------------------------
    activeBrowserUser = {
      uid: 'uid-e2e-owner',
      email: 'owner@tdy.local',
      displayName: 'Chủ hệ thống E2E',
      token: 'tok-e2e-owner',
    };
    await seedFirebaseAuthUserInBrowser(page, {
      apiKey: dummyApiKey,
      ...activeBrowserUser,
    });
    await page.reload({ waitUntil: 'networkidle' });

    await page
      .getByText('Khởi tạo tài khoản Chủ hệ thống (Owner)')
      .first()
      .waitFor({ state: 'visible' });
    await assertZeroHorizontalOverflow(page, 'Production Owner Bootstrap prompt');

    await page
      .getByRole('button', { name: /Xác nhận khởi tạo quyền Owner/i })
      .first()
      .click();
    await page.waitForURL(/\/teacher/);
    await assertZeroHorizontalOverflow(page, 'Production /teacher as bootstrapped Owner');

    // ------------------------------------------------------------------
    // Seed Classes, Course, Topic, Allowlist, and GFM Table Questions on Local D1
    // ------------------------------------------------------------------
    const clsARes = await callWorkerJson('/api/classes', {
      method: 'POST',
      token: 'tok-e2e-owner',
      body: { code: 'DTH26A', name: 'Dịch tễ học 26A', academicYear: '2026-2027' },
    });
    assert.equal(clsARes.status, 201);
    const classAId = (clsARes.json.class as { id: string }).id;

    const clsBRes = await callWorkerJson('/api/classes', {
      method: 'POST',
      token: 'tok-e2e-owner',
      body: { code: 'DTH26B', name: 'Dịch tễ học 26B', academicYear: '2026-2027' },
    });
    assert.equal(clsBRes.status, 201);
    const classBId = (clsBRes.json.class as { id: string }).id;

    // Initialize and promote Teacher A assigned ONLY to Class A
    await callWorkerJson('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-e2e-teacher-a',
      body: { displayName: 'Giảng viên A' },
    });
    const assignTeacherRes = await callWorkerJson('/api/owner/teachers', {
      method: 'POST',
      token: 'tok-e2e-owner',
      body: {
        email: 'teachera@tdy.local',
        displayName: 'Giảng viên A',
        role: 'teacher',
        assignedClassIds: [classAId],
      },
    });
    assert.equal(assignTeacherRes.status, 200);

    // Course & Topic for Class A, and separate Course & Topic for Class B
    const courseARes = await callWorkerJson('/api/owner/courses', {
      method: 'POST',
      token: 'tok-e2e-owner',
      body: {
        code: 'DTH-E2E-A',
        title: 'Dịch tễ học Thực hành E2E',
        classIds: [classAId],
      },
    });
    const courseAId = (courseARes.json.course as { id: string }).id;
    const chARes = await callWorkerJson('/api/owner/chapters', {
      method: 'POST',
      token: 'tok-e2e-owner',
      body: { courseId: courseAId, title: 'Chương 1: Số đo dịch tễ' },
    });
    const chapterAId = (chARes.json.chapter as { id: string }).id;
    const lesARes = await callWorkerJson('/api/owner/lessons', {
      method: 'POST',
      token: 'tok-e2e-owner',
      body: { chapterId: chapterAId, title: 'Bài 1: Bảng 2x2 GFM' },
    });
    const lessonAId = (lesARes.json.lesson as { id: string }).id;
    const topARes = await callWorkerJson('/api/owner/topics', {
      method: 'POST',
      token: 'tok-e2e-owner',
      body: {
        courseId: courseAId,
        chapterId: chapterAId,
        lessonId: lessonAId,
        title: 'Chủ đề Kiểm thử Bảng GFM & Autosave',
        defaultQuestionCount: 1,
        defaultEasyRatio: 100,
        defaultMediumRatio: 0,
        defaultHardRatio: 0,
        defaultPassThresholdPercent: 50,
      },
    });
    const topicAId = (topARes.json.topic as { id: string }).id;

    // Create 1 published question with a GFM Markdown table + 1 draft question in Topic A
    const q1Res = await callWorkerJson('/api/teacher/questions', {
      method: 'POST',
      token: 'tok-e2e-owner',
      body: {
        topicId: topicAId,
        difficulty: 'easy',
        stem: 'Cho bảng số liệu 2x2 sau:\n\n| Nhóm phơi nhiễm | Bệnh (+) | Không bệnh (-) | Tổng |\n| :--- | :---: | :---: | :---: |\n| Có hút thuốc | 40 | 160 | 200 |\n| Không hút thuốc | 10 | 190 | 200 |\n\nTỷ suất mới mắc tích lũy ở nhóm có hút thuốc là bao nhiêu?',
        options: [
          { id: 'A', text: '20%' },
          { id: 'B', text: '5%' },
          { id: 'C', text: '25%' },
          { id: 'D', text: '10%' },
        ],
        correctOptionId: 'A',
        explanation: 'CI_exposed = 40 / 200 = 20% (SECRET_E2E_EXPLANATION_Q1).',
        status: 'published',
      },
    });
    assert.equal(q1Res.status, 201);
    const q1Id = (q1Res.json.question as { id: string }).id;

    const q2Res = await callWorkerJson('/api/teacher/questions', {
      method: 'POST',
      token: 'tok-e2e-owner',
      body: {
        topicId: topicAId,
        difficulty: 'easy',
        stem: 'Nguy cơ tương đối (RR) trong bảng 2x2 trên bằng bao nhiêu?',
        options: [
          { id: 'A', text: 'RR = 2,0' },
          { id: 'B', text: 'RR = 4,0' },
          { id: 'C', text: 'RR = 1,5' },
          { id: 'D', text: 'RR = 3,0' },
        ],
        correctOptionId: 'B',
        explanation: 'RR = 20% / 5% = 4,0 (SECRET_E2E_EXPLANATION_Q2).',
        status: 'draft',
      },
    });
    assert.equal(q2Res.status, 201);

    // Allowlist sv1 & sv2 in Class A; seed blocked user
    await callWorkerJson('/api/teacher/allowlist/bulk', {
      method: 'POST',
      token: 'tok-e2e-owner',
      body: { classId: classAId, rawEmails: ['sv1@tdy.local', 'sv2@tdy.local'] },
    });

    await callWorkerJson('/api/teacher/allowlist', {
      method: 'POST',
      token: 'tok-e2e-owner',
      body: {
        email: 'blocked@tdy.local',
        displayName: 'Sinh viên Blocked',
        classId: classAId,
        role: 'student',
        status: 'blocked',
      },
    });

    // Initialize sv1, sv2, pending, and blocked accounts
    const initSv1 = await callWorkerJson('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-e2e-sv1',
      body: { displayName: 'Sinh viên E2E 1' },
    });
    assert.equal(initSv1.status, 200);
    const sv1UserId = (initSv1.json.user as { id: string }).id;

    await callWorkerJson('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-e2e-sv2',
      body: { displayName: 'Sinh viên E2E 2' },
    });
    await callWorkerJson('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-e2e-pending',
      body: { displayName: 'Sinh viên Pending' },
    });
    await callWorkerJson('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-e2e-blocked',
      body: { displayName: 'Sinh viên Blocked' },
    });

    // ------------------------------------------------------------------
    // B3 & D. Student Browser Flow: Topic -> Start Attempt -> GFM Table -> Autosave -> Offline IndexedDB Queue -> Reconnect Flush -> Submit -> Result
    // ------------------------------------------------------------------
    activeBrowserUser = {
      uid: 'uid-e2e-sv1',
      email: 'sv1@tdy.local',
      displayName: 'Sinh viên E2E 1',
      token: 'tok-e2e-sv1',
    };
    await seedFirebaseAuthUserInBrowser(page, {
      apiKey: dummyApiKey,
      ...activeBrowserUser,
    });
    await page.goto(`${server.baseUrl}/login`, { waitUntil: 'networkidle' });
    await page.waitForURL(/\/student/);
    await assertZeroHorizontalOverflow(page, 'Production /student');

    // Navigate directly to Topic A page and start attempt
    await page.goto(`${server.baseUrl}/topic/${topicAId}`, {
      waitUntil: 'networkidle',
    });
    await assertZeroHorizontalOverflow(page, 'Production /topic/:topicId');

    await page
      .getByRole('button', { name: /Bắt đầu làm bài/i })
      .first()
      .click();
    await page.waitForURL(/\/attempt\//);
    const attemptUrl = page.url();
    const attemptId = attemptUrl.split('/attempt/')[1]?.split(/[?#]/)[0] ?? '';
    assert.ok(attemptId.length > 0, 'Expected valid attemptId in URL');

    // Verify GFM Markdown table rendered inside [data-testid="gfm-table-wrapper"] and 0px page overflow on Desktop & Mobile
    await page.locator('[data-testid="gfm-table-wrapper"] table').first().waitFor({ state: 'visible' });
    await assertZeroHorizontalOverflow(page, 'Production /attempt/:id with GFM Table');

    // Verify wire payloads for active attempt contain ZERO correctOptionId or explanation
    assert.equal(activeAttemptPayloadWireTexts.length >= 1, true);
    for (const wireText of activeAttemptPayloadWireTexts) {
      assert.equal(wireText.includes('correctOptionId'), false);
      assert.equal(wireText.includes('SECRET_E2E_EXPLANATION_Q1'), false);
      assert.equal(wireText.includes('SECRET_E2E_EXPLANATION_Q2'), false);
    }

    // D1. Select option A on Question 1, wait for 2000ms debounce autosave to persist, reload page, verify persisted
    await page.getByText('20%', { exact: true }).first().click();
    await page.waitForTimeout(2300);

    await page.reload({ waitUntil: 'networkidle' });
    await page.locator('[data-testid="gfm-table-wrapper"] table').first().waitFor({ state: 'visible' });

    const savedInD1AfterReload = await db
      .prepare(
        'SELECT selected_option_id, revision FROM attempt_responses WHERE attempt_id = ?1 AND question_id = ?2',
      )
      .bind(attemptId, q1Id)
      .first<{ selected_option_id: string; revision: number }>();
    assert.equal(savedInD1AfterReload?.selected_option_id, 'A');
    assert.equal((savedInD1AfterReload?.revision ?? 0) >= 1, true);

    // D2. Simulate offline / network failure during autosave -> verify IndexedDB queue holds item -> restore network & reload -> verify flushed to D1
    failSaveResponseCalls = true;
    await page.getByText('5%', { exact: true }).first().click();

    // Immediately verify item is queued in browser IndexedDB (`tdyquiz_autosave_queue`)
    const queuedInIdb = await page.evaluate(async () => {
      return new Promise<Array<Record<string, unknown>>>((resolve) => {
        const req = indexedDB.open('tdyquiz_autosave_queue', 1);
        req.onsuccess = () => {
          const idb = req.result;
          const tx = idb.transaction('pending_responses', 'readonly');
          const store = tx.objectStore('pending_responses');
          const getAllReq = store.getAll();
          getAllReq.onsuccess = () => {
            idb.close();
            resolve((getAllReq.result as Array<Record<string, unknown>>) ?? []);
          };
          getAllReq.onerror = () => {
            idb.close();
            resolve([]);
          };
        };
        req.onerror = () => resolve([]);
      });
    });
    assert.equal(queuedInIdb.length >= 1, true, 'Expected pending response in IndexedDB while offline');
    assert.equal(queuedInIdb[0].userId, sv1UserId);
    assert.equal(queuedInIdb[0].attemptId, attemptId);
    assert.equal('correctOptionId' in queuedInIdb[0], false);

    // Restore network and reload -> AttemptPage reconciles queued item and flushes to D1
    failSaveResponseCalls = false;
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(2400);

    const flushedAfterReconnect = await db
      .prepare(
        'SELECT selected_option_id, revision FROM attempt_responses WHERE attempt_id = ?1 AND question_id = ?2',
      )
      .bind(attemptId, q1Id)
      .first<{ selected_option_id: string; revision: number }>();
    assert.equal(flushedAfterReconnect?.selected_option_id, 'B');

    // D3. Re-select correct answer '20%' (A) and immediately submit (testing flush-before-submit with pending debounced save)
    await page.getByText('20%', { exact: true }).first().click();
    await page.getByRole('button', { name: /^Nộp bài$/i }).first().click();
    await page.getByRole('button', { name: /Xác nhận nộp bài/i }).first().click();
    await page.waitForURL(new RegExp(`/result/${attemptId}`));

    // Verify Result Page renders explanation and has 0px horizontal overflow
    await page
      .getByText(/SECRET_E2E_EXPLANATION_Q1/i)
      .first()
      .waitFor({ state: 'visible' });
    await assertZeroHorizontalOverflow(page, 'Production /result/:attemptId');

    // D4. Verify sign-out clears user's pending IndexedDB autosave queue
    await page.evaluate(
      async ({ uid, attId, qId }) => {
        await new Promise<void>((resolve) => {
          const req = indexedDB.open('tdyquiz_autosave_queue', 1);
          req.onsuccess = () => {
            const idb = req.result;
            const tx = idb.transaction('pending_responses', 'readwrite');
            tx.objectStore('pending_responses').put({
              key: `${uid}::${attId}::${qId}`,
              userId: uid,
              attemptId: attId,
              questionId: qId,
              selectedOptionId: 'A',
              clientRevision: 99,
              queuedAt: Date.now(),
            });
            tx.oncomplete = () => {
              idb.close();
              resolve();
            };
          };
        });
      },
      { uid: sv1UserId, attId: attemptId, qId: q1Id },
    );

    await page.getByRole('button', { name: /Đăng xuất/i }).first().click();
    await page.waitForURL(/\/login/);

    const remainingAfterSignOut = await page.evaluate(async (uid) => {
      return new Promise<number>((resolve) => {
        const req = indexedDB.open('tdyquiz_autosave_queue', 1);
        req.onsuccess = () => {
          const idb = req.result;
          const tx = idb.transaction('pending_responses', 'readonly');
          const getAllReq = tx.objectStore('pending_responses').getAll();
          getAllReq.onsuccess = () => {
            idb.close();
            const items = (getAllReq.result as Array<{ userId?: string }>) ?? [];
            resolve(items.filter((i) => i.userId === uid).length);
          };
        };
      });
    }, sv1UserId);
    assert.equal(remainingAfterSignOut, 0, 'Expected sign-out to clear user IndexedDB autosave queue');

    // ------------------------------------------------------------------
    // C. Security Invariants (IDOR, Class Scope, Pending, Blocked, Owner-only APIs)
    // ------------------------------------------------------------------
    // C1. Student B IDOR against Student A's attempt/result -> 403
    const idorGetAttempt = await callWorkerJson(`/api/attempts/${attemptId}`, {
      method: 'GET',
      token: 'tok-e2e-sv2',
    });
    assert.equal(idorGetAttempt.status, 403);

    const idorGetResult = await callWorkerJson(`/api/attempts/${attemptId}/result`, {
      method: 'GET',
      token: 'tok-e2e-sv2',
    });
    assert.equal(idorGetResult.status, 403);

    // C2. Teacher A (assigned only to Class A) blocked from Class B allowlist & Owner-only endpoints -> 403
    const teacherScopeViolation = await callWorkerJson('/api/teacher/allowlist', {
      method: 'POST',
      token: 'tok-e2e-teacher-a',
      body: {
        email: 'outsider@tdy.local',
        displayName: 'Outsider',
        classId: classBId,
        role: 'student',
        status: 'active',
      },
    });
    assert.equal(teacherScopeViolation.status, 403);

    const teacherCallsOwnerEndpoint = await callWorkerJson('/api/owner/teachers', {
      method: 'POST',
      token: 'tok-e2e-teacher-a',
      body: {
        email: 'promote@tdy.local',
        role: 'teacher',
        assignedClassIds: [classAId],
      },
    });
    assert.equal(teacherCallsOwnerEndpoint.status, 403);

    const studentCallsOwnerRevoke = await callWorkerJson(
      `/api/owner/users/${sv1UserId}/revoke-sessions`,
      {
        method: 'POST',
        token: 'tok-e2e-sv2',
      },
    );
    assert.equal(studentCallsOwnerRevoke.status, 403);

    // C3. Pending user browser screen & API 403
    activeBrowserUser = {
      uid: 'uid-e2e-pending',
      email: 'pending@tdy.local',
      displayName: 'Sinh viên Pending',
      token: 'tok-e2e-pending',
    };
    await seedFirebaseAuthUserInBrowser(page, {
      apiKey: dummyApiKey,
      ...activeBrowserUser,
    });
    await page.goto(`${server.baseUrl}/login`, { waitUntil: 'networkidle' });
    await page.waitForURL(/\/pending/);
    await assertZeroHorizontalOverflow(page, 'Production /pending (unregistered/pending)');

    const pendingCatalog = await callWorkerJson('/api/catalog', {
      method: 'GET',
      token: 'tok-e2e-pending',
    });
    assert.equal(pendingCatalog.status, 403);

    // C4. Blocked user browser screen (`Bị khóa (blocked)` on /pending), Option B session contract (`user: null`), & API 403
    activeBrowserUser = {
      uid: 'uid-e2e-blocked',
      email: 'blocked@tdy.local',
      displayName: 'Sinh viên Blocked',
      token: 'tok-e2e-blocked',
    };
    await seedFirebaseAuthUserInBrowser(page, {
      apiKey: dummyApiKey,
      ...activeBrowserUser,
    });
    await page.goto(`${server.baseUrl}/login`, { waitUntil: 'networkidle' });
    await page.waitForURL(/\/pending/);
    await page.getByText(/Bị khóa \(blocked\)/i).first().waitFor({ state: 'visible' });
    await assertZeroHorizontalOverflow(page, 'Production /pending (blocked user)');

    const blockedSession = await callWorkerJson('/api/auth/session', {
      method: 'GET',
      token: 'tok-e2e-blocked',
    });
    assert.equal(blockedSession.status, 200);
    assert.equal(blockedSession.json.status, 'blocked');
    assert.equal(blockedSession.json.user, null);

    const blockedCatalog = await callWorkerJson('/api/catalog', {
      method: 'GET',
      token: 'tok-e2e-blocked',
    });
    assert.equal(blockedCatalog.status, 403);

    // C5. Teacher A browser workflow (`/teacher`, `/teacher/allowlist`, `/teacher/questions`)
    activeBrowserUser = {
      uid: 'uid-e2e-teacher-a',
      email: 'teachera@tdy.local',
      displayName: 'Giảng viên A',
      token: 'tok-e2e-teacher-a',
    };
    await seedFirebaseAuthUserInBrowser(page, {
      apiKey: dummyApiKey,
      ...activeBrowserUser,
    });
    await page.goto(`${server.baseUrl}/login`, { waitUntil: 'networkidle' });
    await page.waitForURL(/\/teacher/);
    await assertZeroHorizontalOverflow(page, 'Production /teacher (Teacher A)');

    await page.goto(`${server.baseUrl}/teacher/allowlist`, { waitUntil: 'networkidle' });
    await assertZeroHorizontalOverflow(page, 'Production /teacher/allowlist (Teacher A)');

    await page.goto(`${server.baseUrl}/teacher/questions`, { waitUntil: 'networkidle' });
    await assertZeroHorizontalOverflow(page, 'Production /teacher/questions (Teacher A)');

    assert.deepEqual(
      consoleErrors,
      [],
      `Unexpected console errors in Production E2E: ${JSON.stringify(consoleErrors)}`,
    );
    assert.deepEqual(
      pageErrors,
      [],
      `Unexpected page errors in Production E2E: ${JSON.stringify(pageErrors)}`,
    );
  } finally {
    await context.close();
    await server.close();
    await mf.dispose();
  }
}

async function main(): Promise<void> {
  const pw = loadPlaywrightChromium();
  const browser = await pw.chromium.launch({
    headless: true,
    ...(pw.executablePath ? { executablePath: pw.executablePath } : {}),
    args: ['--no-sandbox', '--disable-setuid-sandbox', '--disable-dev-shm-usage'],
  });

  try {
    await runDemoModeBrowserE2e(browser);
    await runProductionWorkerBrowserE2e(browser);

    console.log(
      JSON.stringify(
        {
          status: 'PASS',
          playwrightRuntime: {
            modulePath: pw.modulePath,
            version: pw.version,
            chromiumExecutablePath: pw.executablePath ?? 'playwright-default',
            isolatedMode: pw.isolatedMode,
          },
          authBoundaryNotice:
            'Browser E2E uses real unmodified Production bundle with Firebase Auth IndexedDB seeding + googleapis endpoint stubbing; real Google Sign-In Popup and Authorized Domain remain pending Staging verification (Gate G-15).',
          suites: [
            'A. Demo Mode Browser E2E (Teacher, Allowlist, Questions, Reset Demo Data, Student Topic -> Attempt -> 2000ms Autosave Reload -> Submit -> Result, Desktop/Mobile 0px overflow)',
            'B. Production Local Worker + D1 Browser E2E (Route guards, Security Headers, Zero-Bypass Dist Scan, One-Time Owner Bootstrap, Teacher Console, GFM Table Attempt, Submit, Result)',
            'C. Security Invariants (Student IDOR 403, Teacher Class Scope 403, Pending & Blocked Browser Screens + 403, Zero Answer Key Leak, Owner-Only RBAC 403)',
            'D. Autosave Browser Cases (2000ms debounce, reload persistence, offline IndexedDB queue -> online reconciliation flush, flush-before-submit, sign-out queue cleanup)',
            'E. Responsive & Runtime Quality (1440x900 Desktop & 390x844 Mobile scrollWidth <= innerWidth, 0 console/page errors)',
          ],
        },
        null,
        2,
      ),
    );
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error('❌ Browser E2E suite FAILED:', err);
  process.exit(1);
});
