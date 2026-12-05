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

export function validateWranglerProductionConfig(
  config: Record<string, unknown>,
  options?: { allowTemplatePlaceholders?: boolean },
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

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

function main(): void {
  const root = process.cwd();
  const errors: string[] = [];
  const checks: Record<string, boolean> = {};

  // 1. Validate wrangler.production.jsonc.example
  const wranglerTemplatePath = path.join(root, 'wrangler.production.jsonc.example');
  const templateRaw = fs.readFileSync(wranglerTemplatePath, 'utf8');
  const templateParsed = JSON.parse(stripJsonComments(templateRaw)) as Record<
    string,
    unknown
  >;
  const templateRes = validateWranglerProductionConfig(templateParsed, {
    allowTemplatePlaceholders: true,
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
