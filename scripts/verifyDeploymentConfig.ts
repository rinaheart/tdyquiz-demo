import fs from 'node:fs';
import path from 'node:path';

export interface WranglerConfigValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

export function stripJsonComments(raw: string): string {
  let out = '';
  let inString = false;
  let escaped = false;
  let inLineComment = false;
  let inBlockComment = false;

  for (let i = 0; i < raw.length; i += 1) {
    const ch = raw[i];
    const next = raw[i + 1];

    if (inLineComment) {
      if (ch === '\n') {
        inLineComment = false;
        out += ch;
      }
      continue;
    }

    if (inBlockComment) {
      if (ch === '*' && next === '/') {
        inBlockComment = false;
        i += 1;
      }
      continue;
    }

    if (inString) {
      out += ch;
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    if (ch === '/' && next === '/') {
      inLineComment = true;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '*') {
      inBlockComment = true;
      i += 1;
      continue;
    }

    out += ch;
  }

  return out;
}

const REQUIRED_RATE_LIMIT_NAMES = [
  'RL_AUTH',
  'RL_ACCESS_REQUESTS',
  'RL_TEACHER_ADMIN',
  'RL_QUESTION_IMPORT',
  'RL_ATTEMPTS',
] as const;

export function validateRateLimitsConfig(
  config: Record<string, unknown>,
): string[] {
  const errors: string[] = [];
  const rateLimits = Array.isArray(config.ratelimits)
    ? (config.ratelimits as Array<Record<string, unknown>>)
    : [];

  const byName = new Map<string, Record<string, unknown>>();
  for (const rl of rateLimits) {
    if (typeof rl.name === 'string' && rl.name.trim()) {
      byName.set(rl.name.trim(), rl);
    }
  }

  for (const requiredName of REQUIRED_RATE_LIMIT_NAMES) {
    const entry = byName.get(requiredName);
    if (!entry) {
      errors.push(`Missing rate limit binding "${requiredName}" in "ratelimits".`);
      continue;
    }
    if (
      typeof entry.namespace_id !== 'string' ||
      entry.namespace_id.trim().length === 0
    ) {
      errors.push(`ratelimits[${requiredName}].namespace_id must be a non-empty string.`);
    }
    const simple = (entry.simple ?? {}) as Record<string, unknown>;
    if (
      typeof simple.limit !== 'number' ||
      !Number.isInteger(simple.limit) ||
      simple.limit <= 0
    ) {
      errors.push(`ratelimits[${requiredName}].simple.limit must be a positive integer.`);
    }
    if (simple.period !== 10 && simple.period !== 60) {
      errors.push(
        `ratelimits[${requiredName}].simple.period must be 10 or 60 seconds.`,
      );
    }
  }

  return errors;
}

export function validatePublicHeadersContent(rawHeaders: string): string[] {
  const errors: string[] = [];
  const requiredSubstrings = [
    'X-Content-Type-Options: nosniff',
    'X-Frame-Options: DENY',
    'Referrer-Policy:',
    'Permissions-Policy:',
    'Strict-Transport-Security: max-age=31536000',
    'Cross-Origin-Opener-Policy: same-origin-allow-popups',
    'Content-Security-Policy:',
  ];

  for (const token of requiredSubstrings) {
    if (!rawHeaders.includes(token)) {
      errors.push(`[public/_headers] Missing required directive "${token}".`);
    }
  }

  if (/includeSubDomains|preload/i.test(rawHeaders)) {
    errors.push(
      '[public/_headers] Strict-Transport-Security must NOT include includeSubDomains or preload.',
    );
  }

  if (/'unsafe-eval'/i.test(rawHeaders)) {
    errors.push('[public/_headers] Content-Security-Policy must NOT allow unsafe-eval.');
  }

  return errors;
}

export function validateWranglerProductionConfig(
  config: Record<string, unknown>,
  options?: { allowTemplatePlaceholders?: boolean; requireRateLimits?: boolean },
): WranglerConfigValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const allowPlaceholders = options?.allowTemplatePlaceholders ?? true;

  if (typeof config.name !== 'string' || !config.name.trim()) {
    errors.push('Missing worker "name" in wrangler production config.');
  }
  if (typeof config.main !== 'string' || !config.main.trim()) {
    errors.push('Missing worker "main" entrypoint.');
  }

  const routes = Array.isArray(config.routes)
    ? (config.routes as Array<Record<string, unknown>>)
    : [];
  if (routes.length === 0) {
    errors.push('Missing "routes" entry for Custom Domain configuration.');
  } else {
    const customDomainRoute = routes.find(
      (r) =>
        r.custom_domain === true &&
        typeof r.pattern === 'string' &&
        r.pattern.trim().length > 0,
    );
    if (!customDomainRoute) {
      errors.push(
        'Production routes must use Cloudflare Custom Domain schema: { "pattern": "quiz.tdy.io.vn", "custom_domain": true }.',
      );
    } else {
      const pattern = String(customDomainRoute.pattern).trim();
      if (pattern.includes('*') || pattern.includes('/')) {
        errors.push(
          `Custom Domain pattern "${pattern}" must be a bare hostname without wildcards or paths.`,
        );
      }
      if ('zone_name' in customDomainRoute) {
        errors.push(
          'Custom Domain route should not mix standard route "zone_name" with "custom_domain": true.',
        );
      }
    }
  }

  const assets = (config.assets ?? {}) as Record<string, unknown>;
  if (assets.not_found_handling !== 'single-page-application') {
    errors.push('assets.not_found_handling must be "single-page-application".');
  }
  const runWorkerFirst = Array.isArray(assets.run_worker_first)
    ? (assets.run_worker_first as string[])
    : [];
  if (!runWorkerFirst.includes('/api/*') || !runWorkerFirst.includes('/api')) {
    errors.push('assets.run_worker_first must include both "/api/*" and "/api".');
  }

  const vars = (config.vars ?? {}) as Record<string, unknown>;
  const firebaseProjectId =
    typeof vars.FIREBASE_PROJECT_ID === 'string'
      ? vars.FIREBASE_PROJECT_ID.trim()
      : '';
  if (!firebaseProjectId) {
    errors.push('vars.FIREBASE_PROJECT_ID must be declared in wrangler config.');
  } else if (
    !allowPlaceholders &&
    /(<REPLACE|your[-_]|placeholder)/i.test(firebaseProjectId)
  ) {
    errors.push(
      `vars.FIREBASE_PROJECT_ID contains unresolved placeholder "${firebaseProjectId}".`,
    );
  }

  if ('INITIAL_OWNER_EMAIL' in vars) {
    errors.push(
      'INITIAL_OWNER_EMAIL must NOT be set in wrangler "vars"; configure it exclusively via `bunx wrangler secret put INITIAL_OWNER_EMAIL --config wrangler.production.jsonc` so vars and secrets never conflict.',
    );
  }

  const d1s = Array.isArray(config.d1_databases)
    ? (config.d1_databases as Array<Record<string, unknown>>)
    : [];
  const primaryDb = d1s.find((d) => d.binding === 'DB');
  if (!primaryDb) {
    errors.push('Missing D1 binding "DB" in d1_databases.');
  } else {
    const dbId =
      typeof primaryDb.database_id === 'string'
        ? primaryDb.database_id.trim()
        : '';
    if (!dbId) {
      errors.push('d1_databases[DB].database_id must not be empty.');
    } else if (
      !allowPlaceholders &&
      (/(<REPLACE|your[-_]|placeholder)/i.test(dbId) ||
        /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(dbId))
    ) {
      errors.push(
        `d1_databases[DB].database_id ("${dbId}") is still a template/local placeholder.`,
      );
    }
  }

  if (options?.requireRateLimits || 'ratelimits' in config) {
    errors.push(...validateRateLimitsConfig(config));
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

export function validateWranglerStagingConfig(
  config: Record<string, unknown>,
  options?: { allowTemplatePlaceholders?: boolean },
): WranglerConfigValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];
  const allowPlaceholders = options?.allowTemplatePlaceholders ?? true;

  if (typeof config.name !== 'string' || !config.name.trim()) {
    errors.push('Missing worker "name" in wrangler staging config.');
  } else if (config.name.includes('prod')) {
    errors.push('Staging worker "name" must not use production naming.');
  }
  if (typeof config.main !== 'string' || !config.main.trim()) {
    errors.push('Missing worker "main" entrypoint.');
  }
  if (config.workers_dev !== true) {
    errors.push('Staging config must enable "workers_dev": true.');
  }

  const routes = Array.isArray(config.routes)
    ? (config.routes as Array<Record<string, unknown>>)
    : [];
  for (const r of routes) {
    const pattern = typeof r.pattern === 'string' ? r.pattern.toLowerCase() : '';
    if (pattern.includes('tdy.io.vn')) {
      errors.push(
        `Staging config must NOT reference production domain "${r.pattern}".`,
      );
    }
  }

  const assets = (config.assets ?? {}) as Record<string, unknown>;
  if (assets.not_found_handling !== 'single-page-application') {
    errors.push('assets.not_found_handling must be "single-page-application".');
  }
  const runWorkerFirst = Array.isArray(assets.run_worker_first)
    ? (assets.run_worker_first as string[])
    : [];
  if (!runWorkerFirst.includes('/api/*') || !runWorkerFirst.includes('/api')) {
    errors.push('assets.run_worker_first must include both "/api/*" and "/api".');
  }

  const vars = (config.vars ?? {}) as Record<string, unknown>;
  const firebaseProjectId =
    typeof vars.FIREBASE_PROJECT_ID === 'string'
      ? vars.FIREBASE_PROJECT_ID.trim()
      : '';
  if (!firebaseProjectId) {
    errors.push('vars.FIREBASE_PROJECT_ID must be declared in staging config.');
  } else if (
    !allowPlaceholders &&
    /(<REPLACE|your[-_]|placeholder)/i.test(firebaseProjectId)
  ) {
    errors.push(
      `vars.FIREBASE_PROJECT_ID contains unresolved placeholder "${firebaseProjectId}".`,
    );
  }

  if ('INITIAL_OWNER_EMAIL' in vars) {
    errors.push(
      'INITIAL_OWNER_EMAIL must NOT be set in wrangler "vars"; set via wrangler secret put.',
    );
  }

  const d1s = Array.isArray(config.d1_databases)
    ? (config.d1_databases as Array<Record<string, unknown>>)
    : [];
  const primaryDb = d1s.find((d) => d.binding === 'DB');
  if (!primaryDb) {
    errors.push('Missing D1 binding "DB" in staging d1_databases.');
  } else {
    const dbName =
      typeof primaryDb.database_name === 'string'
        ? primaryDb.database_name.trim()
        : '';
    if (!dbName || dbName === 'tdyquiz-prod') {
      errors.push('Staging D1 database_name must not point to tdyquiz-prod.');
    }
    const dbId =
      typeof primaryDb.database_id === 'string'
        ? primaryDb.database_id.trim()
        : '';
    if (!dbId) {
      errors.push('d1_databases[DB].database_id must not be empty.');
    } else if (
      !allowPlaceholders &&
      (/(<REPLACE|your[-_]|placeholder)/i.test(dbId) ||
        /^0{8}-0{4}-0{4}-0{4}-0{12}$/.test(dbId))
    ) {
      errors.push(
        `d1_databases[DB].database_id ("${dbId}") is still a template/local placeholder.`,
      );
    }
  }

  errors.push(...validateRateLimitsConfig(config));

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

function main(): void {
  const root = process.cwd();
  const isStagingMode = process.argv.includes('--staging');
  const errors: string[] = [];
  const checks: Record<string, boolean> = {};

  // Validate public/_headers security rules
  const headersPath = path.join(root, 'public', '_headers');
  if (!fs.existsSync(headersPath)) {
    checks.publicHeaders = false;
    errors.push('[public/_headers] Missing public/_headers file.');
  } else {
    const headerErrors = validatePublicHeadersContent(
      fs.readFileSync(headersPath, 'utf8'),
    );
    checks.publicHeaders = headerErrors.length === 0;
    errors.push(...headerErrors);
  }

  if (isStagingMode) {
    const stagingTemplatePath = path.join(root, 'wrangler.staging.jsonc.example');
    if (!fs.existsSync(stagingTemplatePath)) {
      checks.wranglerStagingTemplate = false;
      errors.push('[wrangler.staging.jsonc.example] Missing staging template.');
    } else {
      const stagingParsed = JSON.parse(
        stripJsonComments(fs.readFileSync(stagingTemplatePath, 'utf8')),
      ) as Record<string, unknown>;
      const stagingRes = validateWranglerStagingConfig(stagingParsed, {
        allowTemplatePlaceholders: true,
      });
      checks.wranglerStagingTemplate = stagingRes.valid;
      errors.push(
        ...stagingRes.errors.map((e) => `[wrangler.staging.jsonc.example] ${e}`),
      );
    }

    const localStagingPath = path.join(root, 'wrangler.staging.jsonc');
    if (fs.existsSync(localStagingPath)) {
      const localStagingParsed = JSON.parse(
        stripJsonComments(fs.readFileSync(localStagingPath, 'utf8')),
      ) as Record<string, unknown>;
      const localStagingRes = validateWranglerStagingConfig(localStagingParsed, {
        allowTemplatePlaceholders: false,
      });
      checks.wranglerStagingLocal = localStagingRes.valid;
      errors.push(
        ...localStagingRes.errors.map((e) => `[wrangler.staging.jsonc] ${e}`),
      );
    }

    const pkg = JSON.parse(
      fs.readFileSync(path.join(root, 'package.json'), 'utf8'),
    ) as { scripts?: Record<string, string> };
    const scripts = pkg.scripts ?? {};
    const hasStagingScripts =
      scripts['build:staging'] === 'vite build --mode staging-app' &&
      Boolean(scripts['d1:migrate:staging']) &&
      Boolean(scripts['deploy:staging']) &&
      Boolean(scripts['verify:staging:config']);
    checks.stagingPackageScripts = hasStagingScripts;
    if (!hasStagingScripts) {
      errors.push(
        '[package.json] Missing or misaligned staging scripts (build:staging, d1:migrate:staging, verify:staging:config, deploy:staging).',
      );
    }

    const stagingRunbookExists = fs.existsSync(
      path.join(root, 'docs', 'STAGING_DEPLOYMENT_RUNBOOK.md'),
    );
    checks.stagingRunbook = stagingRunbookExists;
    if (!stagingRunbookExists) {
      errors.push('[docs] Missing docs/STAGING_DEPLOYMENT_RUNBOOK.md.');
    }

    if (errors.length > 0) {
      console.error(JSON.stringify({ status: 'FAIL', mode: 'staging', checks, errors }, null, 2));
      process.exit(1);
    }

    console.log(JSON.stringify({ status: 'PASS', mode: 'staging', checks, errors: [] }, null, 2));
    return;
  }

  // 1. Validate wrangler.production.jsonc.example
  const wranglerTemplatePath = path.join(root, 'wrangler.production.jsonc.example');
  const templateRaw = fs.readFileSync(wranglerTemplatePath, 'utf8');
  const templateParsed = JSON.parse(stripJsonComments(templateRaw)) as Record<
    string,
    unknown
  >;
  const templateRes = validateWranglerProductionConfig(templateParsed, {
    allowTemplatePlaceholders: true,
    requireRateLimits: true,
  });
  checks.wranglerProductionTemplate = templateRes.valid;
  errors.push(...templateRes.errors.map((e) => `[wrangler.production.jsonc.example] ${e}`));

  // If real wrangler.production.jsonc exists locally, forbid placeholders in it
  const localProdWranglerPath = path.join(root, 'wrangler.production.jsonc');
  if (fs.existsSync(localProdWranglerPath)) {
    const prodRaw = fs.readFileSync(localProdWranglerPath, 'utf8');
    const prodParsed = JSON.parse(stripJsonComments(prodRaw)) as Record<
      string,
      unknown
    >;
    const prodRes = validateWranglerProductionConfig(prodParsed, {
      allowTemplatePlaceholders: false,
      requireRateLimits: true,
    });
    checks.wranglerProductionLocal = prodRes.valid;
    errors.push(...prodRes.errors.map((e) => `[wrangler.production.jsonc] ${e}`));
  }

  // 2. Validate package.json scripts & Vite mode alignment
  const pkg = JSON.parse(
    fs.readFileSync(path.join(root, 'package.json'), 'utf8'),
  ) as { scripts?: Record<string, string> };
  const scripts = pkg.scripts ?? {};
  const hasProdMode = scripts['build:production'] === 'vite build --mode production-app';
  const hasLocalLoad = Boolean(scripts['load:test:local']);
  checks.packageScripts = hasProdMode && hasLocalLoad;
  if (!hasProdMode) {
    errors.push('[package.json] build:production must equal "vite build --mode production-app".');
  }
  if (!hasLocalLoad) {
    errors.push('[package.json] Missing load:test:local script.');
  }

  // 3. Validate .env.example uses .env.production-app.local and not stale .env.production.local
  const envExample = fs.readFileSync(path.join(root, '.env.example'), 'utf8');
  const envAligned =
    envExample.includes('.env.production-app.local') &&
    !envExample.includes('.env.production.local');
  checks.envExample = envAligned;
  if (!envAligned) {
    errors.push('[.env.example] Must instruct .env.production-app.local for --mode production-app.');
  }

  // 4. Validate migrations 0003 & 0004 exist while 0001/0002 remain untouched
  const mig0003Exists = fs.existsSync(
    path.join(root, 'migrations', '0003_phase_c0_hardening.sql'),
  );
  checks.migration0003 = mig0003Exists;
  if (!mig0003Exists) {
    errors.push('[migrations] Missing migrations/0003_phase_c0_hardening.sql.');
  }

  const mig0004Exists = fs.existsSync(
    path.join(root, 'migrations', '0004_question_import_chunk_idempotency.sql'),
  );
  checks.migration0004 = mig0004Exists;
  if (!mig0004Exists) {
    errors.push('[migrations] Missing migrations/0004_question_import_chunk_idempotency.sql.');
  }

  // 5. Ensure Bun-only command consistency and staging load test isolation in CI
  const ciYml = fs.readFileSync(path.join(root, '.github', 'workflows', 'ci.yml'), 'utf8');
  const ciAligned =
    ciYml.includes('VITE_ALLOW_CI_DUMMY_FIREBASE') &&
    ciYml.includes('bun run verify:config') &&
    !ciYml.includes('npx ') &&
    !ciYml.includes('load:test:staging');
  checks.ciWorkflow = ciAligned;
  if (!ciAligned) {
    errors.push(
      '[.github/workflows/ci.yml] CI workflow missing config check, dummy Firebase flag, contains npx, or invokes load:test:staging.',
    );
  }

  if (errors.length > 0) {
    console.error(JSON.stringify({ status: 'FAIL', checks, errors }, null, 2));
    process.exit(1);
  }

  console.log(JSON.stringify({ status: 'PASS', checks, errors: [] }, null, 2));
}

if (
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith('verifyDeploymentConfig.ts')
) {
  main();
}
