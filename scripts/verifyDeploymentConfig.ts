import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * Automated deployment configuration & secret hygiene verifier.
 *
 * Ensures:
 * 1. `.env.example` documents all required VITE_FIREBASE_* keys without real secret leakage
 *    or VITE_INITIAL_OWNER_EMAIL client exposure.
 * 2. `wrangler.production.jsonc.example` (and `wrangler.production.jsonc` if present locally)
 *    uses the exact Cloudflare Custom Domain syntax (`custom_domain: true` on `quiz.tdy.io.vn`),
 *    keeps `INITIAL_OWNER_EMAIL` out of `vars`, defines `FIREBASE_PROJECT_ID` and
 *    `REQUIRE_RATE_LIMITS: "true"`, and includes all 5 required `ratelimits` bindings
 *    with unique positive integer `namespace_id` values.
 * 3. `wrangler.staging.jsonc.example` (and `wrangler.staging.jsonc` if present locally)
 *    is isolated from `quiz.tdy.io.vn` (uses `workers_dev: true`, no production custom domain),
 *    keeps `INITIAL_OWNER_EMAIL` out of `vars`, defines `REQUIRE_RATE_LIMITS: "true"`,
 *    and uses rate-limit `namespace_id` values completely disjoint from Production (`1001..1005` vs `2001..2005`).
 * 4. `public/_headers` defines all mandatory HTTP security headers including popup-safe COOP & CSP.
 */

export interface WranglerRateLimitEntry {
  name?: string;
  namespace_id?: string;
  simple?: {
    limit?: number;
    period?: number;
  };
}

export interface WranglerConfigShape {
  name?: string;
  main?: string;
  workers_dev?: boolean;
  routes?: Array<{
    pattern?: string;
    custom_domain?: boolean;
    zone_name?: string;
  }>;
  vars?: Record<string, unknown>;
  d1_databases?: Array<{
    binding?: string;
    database_name?: string;
    database_id?: string;
    migrations_dir?: string;
  }>;
  ratelimits?: WranglerRateLimitEntry[];
  assets?: {
    directory?: string;
    binding?: string;
    not_found_handling?: string;
    run_worker_first?: string[];
  };
}

export const REQUIRED_RATE_LIMIT_BINDINGS = [
  'RL_AUTH',
  'RL_ACCESS_REQUESTS',
  'RL_TEACHER_ADMIN',
  'RL_QUESTION_IMPORT',
  'RL_ATTEMPTS',
] as const;

const POSITIVE_INTEGER_NAMESPACE_REGEX = /^[1-9]\d*$/;

export function stripJsonComments(input: string): string {
  let result = '';
  let inString = false;
  let stringChar = '';
  let i = 0;

  while (i < input.length) {
    const ch = input[i];
    const next = input[i + 1];

    if (inString) {
      result += ch;
      if (ch === '\\' && i + 1 < input.length) {
        result += next;
        i += 2;
        continue;
      }
      if (ch === stringChar) {
        inString = false;
      }
      i += 1;
      continue;
    }

    if (ch === '"' || ch === "'") {
      inString = true;
      stringChar = ch;
      result += ch;
      i += 1;
      continue;
    }

    if (ch === '/' && next === '/') {
      while (i < input.length && input[i] !== '\n') {
        i += 1;
      }
      continue;
    }

    if (ch === '/' && next === '*') {
      i += 2;
      while (i < input.length && !(input[i] === '*' && input[i + 1] === '/')) {
        i += 1;
      }
      i += 2;
      continue;
    }

    result += ch;
    i += 1;
  }

  return result.replace(/,\s*([}\]])/g, '$1');
}

export function validateRateLimitsConfig(config: WranglerConfigShape): string[] {
  const errors: string[] = [];
  const rateLimits = config.ratelimits;
  if (!Array.isArray(rateLimits) || rateLimits.length === 0) {
    errors.push('Missing `ratelimits` array in wrangler config.');
    return errors;
  }

  const seenNames = new Map<string, WranglerRateLimitEntry>();
  const seenNamespaces = new Map<string, string>();

  for (const entry of rateLimits) {
    if (!entry || typeof entry.name !== 'string' || !entry.name.trim()) {
      errors.push('Every `ratelimits` entry must have a non-empty `name`.');
      continue;
    }

    if (seenNames.has(entry.name)) {
      errors.push(`Duplicate rate limit binding name "${entry.name}" in wrangler config.`);
    }
    seenNames.set(entry.name, entry);

    const namespaceId =
      typeof entry.namespace_id === 'string' ? entry.namespace_id.trim() : '';
    if (!namespaceId) {
      errors.push(
        `Rate limit binding "${entry.name}" must define a non-empty string \`namespace_id\`.`,
      );
    } else if (!POSITIVE_INTEGER_NAMESPACE_REGEX.test(namespaceId)) {
      errors.push(
        `Rate limit binding "${entry.name}" has invalid \`namespace_id\` "${entry.namespace_id}". Must be a positive integer string (e.g. "1001").`,
      );
    } else {
      const priorBinding = seenNamespaces.get(namespaceId);
      if (priorBinding && priorBinding !== entry.name) {
        errors.push(
          `Duplicate rate limit \`namespace_id\` "${namespaceId}" shared between bindings "${priorBinding}" and "${entry.name}" within the same wrangler config.`,
        );
      } else {
        seenNamespaces.set(namespaceId, entry.name);
      }
    }

    const limit = entry.simple?.limit;
    const period = entry.simple?.period;
    if (typeof limit !== 'number' || limit <= 0) {
      errors.push(
        `Rate limit binding "${entry.name}" must define a positive \`simple.limit\`.`,
      );
    }
    if (period !== 60) {
      errors.push(
        `Rate limit binding "${entry.name}" must use \`simple.period: 60\`.`,
      );
    }
  }

  for (const requiredBinding of REQUIRED_RATE_LIMIT_BINDINGS) {
    if (!seenNames.has(requiredBinding)) {
      errors.push(`Missing required rate limit binding "${requiredBinding}".`);
    }
  }

  return errors;
}

/**
 * Verifies that Staging and Production wrangler configs do not share any Cloudflare
 * Rate Limiting `namespace_id` within the same Cloudflare account.
 */
export function validateCrossEnvironmentRateLimitIsolation(
  productionConfig: WranglerConfigShape,
  stagingConfig: WranglerConfigShape,
  productionLabel = 'production',
  stagingLabel = 'staging',
): string[] {
  const errors: string[] = [];
  const prodEntries = Array.isArray(productionConfig.ratelimits)
    ? productionConfig.ratelimits
    : [];
  const stagingEntries = Array.isArray(stagingConfig.ratelimits)
    ? stagingConfig.ratelimits
    : [];

  const prodByNamespace = new Map<string, string[]>();
  for (const entry of prodEntries) {
    const name = typeof entry?.name === 'string' ? entry.name.trim() : '';
    const ns =
      typeof entry?.namespace_id === 'string' ? entry.namespace_id.trim() : '';
    if (!name || !ns) continue;
    const list = prodByNamespace.get(ns) ?? [];
    list.push(name);
    prodByNamespace.set(ns, list);
  }

  for (const entry of stagingEntries) {
    const stagingName = typeof entry?.name === 'string' ? entry.name.trim() : '';
    const ns =
      typeof entry?.namespace_id === 'string' ? entry.namespace_id.trim() : '';
    if (!stagingName || !ns) continue;

    const collidingProdBindings = prodByNamespace.get(ns);
    if (collidingProdBindings && collidingProdBindings.length > 0) {
      errors.push(
        `Cross-environment rate limit namespace collision detected: namespace_id "${ns}" is used by ${stagingLabel} binding "${stagingName}" and ${productionLabel} binding(s) "${collidingProdBindings.join(', ')}". Staging and Production must use disjoint namespace_id ranges.`,
      );
    }
  }

  return errors;
}

export function validateProductionWranglerConfig(
  config: WranglerConfigShape,
  options: { isTemplate: boolean },
): string[] {
  const errors: string[] = [];

  if (!Array.isArray(config.routes) || config.routes.length === 0) {
    errors.push('Missing `routes` array for Custom Domain `quiz.tdy.io.vn`.');
  } else {
    const customDomainRoute = config.routes.find(
      (r) => r.pattern === 'quiz.tdy.io.vn' && r.custom_domain === true,
    );
    if (!customDomainRoute) {
      errors.push(
        'Missing required Custom Domain route `{"pattern": "quiz.tdy.io.vn", "custom_domain": true}`.',
      );
    }

    for (const r of config.routes) {
      if (r.custom_domain && r.pattern && r.pattern.includes('*')) {
        errors.push(
          `Custom Domain route pattern "${r.pattern}" must not contain wildcards (\`*\`).`,
        );
      }
      if (r.custom_domain && 'zone_name' in r) {
        errors.push(
          'Custom Domain route must not mix `zone_name` with `custom_domain: true`.',
        );
      }
    }
  }

  if (config.vars && 'INITIAL_OWNER_EMAIL' in config.vars) {
    errors.push(
      '`INITIAL_OWNER_EMAIL` must NOT be placed in `vars` — configure it via `wrangler secret put INITIAL_OWNER_EMAIL`.',
    );
  }

  const fbProj = config.vars?.FIREBASE_PROJECT_ID;
  if (typeof fbProj !== 'string' || fbProj.trim().length === 0) {
    errors.push('`vars.FIREBASE_PROJECT_ID` must be defined as a non-empty string.');
  } else if (
    !options.isTemplate &&
    (fbProj.includes('YOUR_FIREBASE_PROJECT_ID') || fbProj.includes('REPLACE_WITH_'))
  ) {
    errors.push(
      '`vars.FIREBASE_PROJECT_ID` still contains an unreplaced template placeholder.',
    );
  }

  if (config.vars?.REQUIRE_RATE_LIMITS !== 'true') {
    errors.push(
      '`vars.REQUIRE_RATE_LIMITS` must be set to `"true"` in Production wrangler config so rate-limit bindings fail closed.',
    );
  }

  const d1 = config.d1_databases?.[0];
  if (!d1 || d1.binding !== 'DB') {
    errors.push('`d1_databases` must configure binding `"DB"`.');
  } else if (
    !options.isTemplate &&
    (!d1.database_id ||
      d1.database_id.includes('YOUR_PRODUCTION_D1_DATABASE_ID') ||
      d1.database_id.includes('REPLACE_WITH_'))
  ) {
    errors.push(
      '`d1_databases[0].database_id` still contains an unreplaced template placeholder.',
    );
  }

  errors.push(...validateRateLimitsConfig(config));

  if (config.assets?.not_found_handling !== 'single-page-application') {
    errors.push('`assets.not_found_handling` must be `"single-page-application"`.');
  }

  const runFirst = config.assets?.run_worker_first ?? [];
  if (!runFirst.includes('/api/*') || !runFirst.includes('/api')) {
    errors.push('`assets.run_worker_first` must include both `"/api/*"` and `"/api"`.');
  }

  return errors;
}

export function validateStagingWranglerConfig(
  config: WranglerConfigShape,
  options: { isTemplate: boolean },
): string[] {
  const errors: string[] = [];

  if (config.workers_dev !== true) {
    errors.push('Staging config must set `"workers_dev": true` for isolated staging URL testing.');
  }

  if (Array.isArray(config.routes)) {
    for (const r of config.routes) {
      if (r.pattern && r.pattern.toLowerCase().includes('tdy.io.vn')) {
        errors.push(
          `Staging config must NOT route to production domain "${r.pattern}".`,
        );
      }
    }
  }

  if (config.vars && 'INITIAL_OWNER_EMAIL' in config.vars) {
    errors.push(
      '`INITIAL_OWNER_EMAIL` must NOT be placed in `vars` — configure it via `wrangler secret put INITIAL_OWNER_EMAIL --config wrangler.staging.jsonc`.',
    );
  }

  const fbProj = config.vars?.FIREBASE_PROJECT_ID;
  if (typeof fbProj !== 'string' || fbProj.trim().length === 0) {
    errors.push('`vars.FIREBASE_PROJECT_ID` must be defined as a non-empty string.');
  } else if (
    !options.isTemplate &&
    (fbProj.includes('YOUR_STAGING_FIREBASE_PROJECT_ID') || fbProj.includes('REPLACE_WITH_'))
  ) {
    errors.push(
      '`vars.FIREBASE_PROJECT_ID` still contains an unreplaced template placeholder.',
    );
  }

  if (config.vars?.REQUIRE_RATE_LIMITS !== 'true') {
    errors.push(
      '`vars.REQUIRE_RATE_LIMITS` must be set to `"true"` in Staging wrangler config so rate-limit bindings fail closed.',
    );
  }

  const d1 = config.d1_databases?.[0];
  if (!d1 || d1.binding !== 'DB') {
    errors.push('`d1_databases` must configure binding `"DB"`.');
  } else if (
    !options.isTemplate &&
    (!d1.database_id ||
      d1.database_id.includes('YOUR_STAGING_D1_DATABASE_ID') ||
      d1.database_id.includes('REPLACE_WITH_'))
  ) {
    errors.push(
      '`d1_databases[0].database_id` still contains an unreplaced template placeholder.',
    );
  }

  errors.push(...validateRateLimitsConfig(config));

  if (config.assets?.not_found_handling !== 'single-page-application') {
    errors.push('`assets.not_found_handling` must be `"single-page-application"`.');
  }

  const runFirst = config.assets?.run_worker_first ?? [];
  if (!runFirst.includes('/api/*') || !runFirst.includes('/api')) {
    errors.push('`assets.run_worker_first` must include both `"/api/*"` and `"/api"`.');
  }

  return errors;
}

export function validateSecurityHeadersFile(headersContent: string): string[] {
  const errors: string[] = [];
  const requiredSnippets = [
    'X-Content-Type-Options: nosniff',
    'X-Frame-Options: DENY',
    'Referrer-Policy: strict-origin-when-cross-origin',
    'Cross-Origin-Opener-Policy: same-origin-allow-popups',
    'Strict-Transport-Security: max-age=31536000',
    'Content-Security-Policy:',
    'https://apis.google.com',
    'https://accounts.google.com',
    'https://*.firebaseapp.com',
    'https://securetoken.googleapis.com',
    'https://identitytoolkit.googleapis.com',
  ];

  for (const snippet of requiredSnippets) {
    if (!headersContent.includes(snippet)) {
      errors.push(`public/_headers is missing required security header/directive: "${snippet}".`);
    }
  }

  if (
    headersContent.includes('Cross-Origin-Opener-Policy: same-origin\n') ||
    headersContent.includes('Cross-Origin-Opener-Policy: same-origin\r\n')
  ) {
    errors.push(
      'public/_headers must use `Cross-Origin-Opener-Policy: same-origin-allow-popups` (not strict `same-origin`) so Firebase Google Sign-In popups work.',
    );
  }

  if (
    headersContent.includes('includeSubDomains') ||
    headersContent.includes('preload')
  ) {
    errors.push(
      'public/_headers HSTS must NOT enable `includeSubDomains` or `preload` to avoid impacting sibling subdomains of `tdy.io.vn`.',
    );
  }

  return errors;
}

export function validatePublicHeadersContent(headersContent: string): string[] {
  return validateSecurityHeadersFile(headersContent);
}

export function validateWranglerProductionConfig(
  config: WranglerConfigShape,
  options?: { allowTemplatePlaceholders?: boolean; isTemplate?: boolean },
): { valid: boolean; errors: string[] } {
  const isTemplate =
    options?.isTemplate ?? options?.allowTemplatePlaceholders ?? false;
  const errors = validateProductionWranglerConfig(config, { isTemplate });
  return { valid: errors.length === 0, errors };
}

export function validateWranglerStagingConfig(
  config: WranglerConfigShape,
  options?: { allowTemplatePlaceholders?: boolean; isTemplate?: boolean },
): { valid: boolean; errors: string[] } {
  const isTemplate =
    options?.isTemplate ?? options?.allowTemplatePlaceholders ?? false;
  const errors = validateStagingWranglerConfig(config, { isTemplate });
  return { valid: errors.length === 0, errors };
}

export function validateEnvExample(content: string): string[] {
  const errors: string[] = [];
  const requiredKeys = [
    'VITE_APP_MODE',
    'VITE_FIREBASE_API_KEY',
    'VITE_FIREBASE_AUTH_DOMAIN',
    'VITE_FIREBASE_PROJECT_ID',
    'VITE_FIREBASE_STORAGE_BUCKET',
    'VITE_FIREBASE_MESSAGING_SENDER_ID',
    'VITE_FIREBASE_APP_ID',
  ];

  for (const key of requiredKeys) {
    const regex = new RegExp(`^\\s*(?:#\\s*)?${key}=`, 'm');
    if (!regex.test(content)) {
      errors.push(`Missing required key \`${key}=\` in \`.env.example\`.`);
    }
  }

  if (/^\s*(?:#\s*)?VITE_INITIAL_OWNER_EMAIL=/m.test(content)) {
    errors.push(
      '`.env.example` must not expose `VITE_INITIAL_OWNER_EMAIL` to the client bundle.',
    );
  }

  return errors;
}

function main() {
  const root = process.cwd();
  const isStagingMode = process.argv.includes('--staging');
  const allErrors: string[] = [];

  const envExamplePath = resolve(root, '.env.example');
  if (!existsSync(envExamplePath)) {
    allErrors.push('Missing `.env.example` file.');
  } else {
    const envErrors = validateEnvExample(readFileSync(envExamplePath, 'utf-8'));
    allErrors.push(...envErrors.map((e) => `[.env.example] ${e}`));
  }

  const headersPath = resolve(root, 'public/_headers');
  if (!existsSync(headersPath)) {
    allErrors.push('Missing `public/_headers` file.');
  } else {
    const headerErrors = validateSecurityHeadersFile(readFileSync(headersPath, 'utf-8'));
    allErrors.push(...headerErrors.map((e) => `[public/_headers] ${e}`));
  }

  const prodTemplatePath = resolve(root, 'wrangler.production.jsonc.example');
  const stagingTemplatePath = resolve(root, 'wrangler.staging.jsonc.example');
  let parsedProdTemplate: WranglerConfigShape | null = null;
  let parsedStagingTemplate: WranglerConfigShape | null = null;

  if (existsSync(prodTemplatePath)) {
    try {
      parsedProdTemplate = JSON.parse(
        stripJsonComments(readFileSync(prodTemplatePath, 'utf-8')),
      ) as WranglerConfigShape;
    } catch (err) {
      allErrors.push(
        `[wrangler.production.jsonc.example] Invalid JSONC syntax: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  } else {
    allErrors.push('Missing `wrangler.production.jsonc.example` file.');
  }

  if (existsSync(stagingTemplatePath)) {
    try {
      parsedStagingTemplate = JSON.parse(
        stripJsonComments(readFileSync(stagingTemplatePath, 'utf-8')),
      ) as WranglerConfigShape;
    } catch (err) {
      allErrors.push(
        `[wrangler.staging.jsonc.example] Invalid JSONC syntax: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  } else {
    allErrors.push('Missing `wrangler.staging.jsonc.example` file.');
  }

  if (isStagingMode) {
    if (parsedStagingTemplate) {
      const errs = validateStagingWranglerConfig(parsedStagingTemplate, {
        isTemplate: true,
      });
      allErrors.push(...errs.map((e) => `[wrangler.staging.jsonc.example] ${e}`));
    }

    const localStagingPath = resolve(root, 'wrangler.staging.jsonc');
    let parsedLocalStaging: WranglerConfigShape | null = null;
    if (existsSync(localStagingPath)) {
      try {
        parsedLocalStaging = JSON.parse(
          stripJsonComments(readFileSync(localStagingPath, 'utf-8')),
        ) as WranglerConfigShape;
        const errs = validateStagingWranglerConfig(parsedLocalStaging, {
          isTemplate: false,
        });
        allErrors.push(...errs.map((e) => `[wrangler.staging.jsonc] ${e}`));
      } catch (err) {
        allErrors.push(
          `[wrangler.staging.jsonc] Invalid JSONC syntax: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (parsedProdTemplate && parsedStagingTemplate) {
      const crossErrs = validateCrossEnvironmentRateLimitIsolation(
        parsedProdTemplate,
        parsedStagingTemplate,
        'production (wrangler.production.jsonc.example)',
        'staging (wrangler.staging.jsonc.example)',
      );
      allErrors.push(...crossErrs.map((e) => `[cross-env-ratelimits] ${e}`));
    }

    if (parsedProdTemplate && parsedLocalStaging) {
      const crossLocalErrs = validateCrossEnvironmentRateLimitIsolation(
        parsedProdTemplate,
        parsedLocalStaging,
        'production (wrangler.production.jsonc.example)',
        'staging (wrangler.staging.jsonc)',
      );
      allErrors.push(...crossLocalErrs.map((e) => `[cross-env-ratelimits] ${e}`));
    }
  } else {
    if (parsedProdTemplate) {
      const errs = validateProductionWranglerConfig(parsedProdTemplate, {
        isTemplate: true,
      });
      allErrors.push(
        ...errs.map((e) => `[wrangler.production.jsonc.example] ${e}`),
      );
    }

    const localProdPath = resolve(root, 'wrangler.production.jsonc');
    let parsedLocalProd: WranglerConfigShape | null = null;
    if (existsSync(localProdPath)) {
      try {
        parsedLocalProd = JSON.parse(
          stripJsonComments(readFileSync(localProdPath, 'utf-8')),
        ) as WranglerConfigShape;
        const errs = validateProductionWranglerConfig(parsedLocalProd, {
          isTemplate: false,
        });
        allErrors.push(...errs.map((e) => `[wrangler.production.jsonc] ${e}`));
      } catch (err) {
        allErrors.push(
          `[wrangler.production.jsonc] Invalid JSONC syntax: ${err instanceof Error ? err.message : String(err)}`,
        );
      }
    }

    if (parsedProdTemplate && parsedStagingTemplate) {
      const crossErrs = validateCrossEnvironmentRateLimitIsolation(
        parsedProdTemplate,
        parsedStagingTemplate,
        'production (wrangler.production.jsonc.example)',
        'staging (wrangler.staging.jsonc.example)',
      );
      allErrors.push(...crossErrs.map((e) => `[cross-env-ratelimits] ${e}`));
    }

    if (parsedLocalProd && parsedStagingTemplate) {
      const crossLocalErrs = validateCrossEnvironmentRateLimitIsolation(
        parsedLocalProd,
        parsedStagingTemplate,
        'production (wrangler.production.jsonc)',
        'staging (wrangler.staging.jsonc.example)',
      );
      allErrors.push(...crossLocalErrs.map((e) => `[cross-env-ratelimits] ${e}`));
    }
  }

  if (allErrors.length > 0) {
    console.error('❌ Deployment config verification FAILED:');
    for (const err of allErrors) {
      console.error(`  - ${err}`);
    }
    process.exit(1);
  }

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        mode: isStagingMode ? 'staging' : 'production',
        checked: isStagingMode
          ? [
              '.env.example',
              'public/_headers',
              'wrangler.staging.jsonc.example',
              'wrangler.production.jsonc.example (cross-env rate-limit isolation)',
            ]
          : [
              '.env.example',
              'public/_headers',
              'wrangler.production.jsonc.example',
              'wrangler.staging.jsonc.example (cross-env rate-limit isolation)',
            ],
      },
      null,
      2,
    ),
  );
}

const isDirectExecution =
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(process.cwd(), 'scripts/verifyDeploymentConfig.ts');

if (isDirectExecution) {
  main();
}
