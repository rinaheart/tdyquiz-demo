import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

/**
 * Automated Dependency Advisory & Multi-Layer Runtime Bundle Exposure Verifier (`GL43-06` + `GL44-04`).
 *
 * Fail-closed enforcement across 5 distinct layers:
 * 1. Lockfile (`bun.lock`) via `bun audit --json` (rejects empty output, network/command failures,
 *    invalid JSON, `{}` with non-zero exit code, malformed advisories, package mismatches,
 *    unknown GHSAs, and expired exceptions).
 * 2. Source imports (`src/` and `worker/`): 0 imports of `firebase/firestore`, `@firebase/firestore`, or `@grpc/grpc-js`.
 * 3. Browser bundle (`dist/` when built): 0 occurrences of `@grpc/grpc-js`, `grpc-js`, or Firestore symbols.
 * 4. Generated Cloudflare Worker bundle (`bun x wrangler deploy --dry-run --outdir <tmp>`):
 *    0 occurrences of `@grpc/grpc-js`, `grpc-js`, Firestore, or demo/mock symbols in bundled Worker JS.
 * 5. Deployed runtime: clearly marked as operator post-deploy verification (`Gate G-14` / `G-20`).
 */

export interface AcceptedTransitiveAdvisory {
  ghsaId: string;
  packageName: string;
  lockfileVersion: string;
  vulnerableVersionRange: string;
  severity: 'high' | 'low';
  transitivePath: string;
  rationale: string;
  expiresOnIsoDate: string;
}

export const ACCEPTED_UNUSED_TRANSITIVE_ADVISORIES: Readonly<
  Record<string, AcceptedTransitiveAdvisory>
> = {
  'GHSA-m9gg-hp2v-232j': {
    ghsaId: 'GHSA-m9gg-hp2v-232j',
    packageName: '@grpc/grpc-js',
    lockfileVersion: '1.9.16',
    vulnerableVersionRange: '<1.13.6',
    severity: 'high',
    transitivePath:
      'firebase@13.4.0 > @firebase/firestore-compat@0.4.18 > @firebase/firestore@4.20.0 > @grpc/grpc-js@1.9.16',
    rationale:
      'TdyQuiz uses only firebase/app and firebase/auth in browser and jose + Cloudflare D1 in Worker. Firestore and Node gRPC are never imported or bundled in dist/ or generated Worker output.',
    expiresOnIsoDate: '2027-03-05',
  },
  'GHSA-f596-whhp-79r4': {
    ghsaId: 'GHSA-f596-whhp-79r4',
    packageName: '@grpc/grpc-js',
    lockfileVersion: '1.9.16',
    vulnerableVersionRange: '<1.13.6',
    severity: 'low',
    transitivePath:
      'firebase@13.4.0 > @firebase/firestore-compat@0.4.18 > @firebase/firestore@4.20.0 > @grpc/grpc-js@1.9.16',
    rationale:
      'TdyQuiz uses only firebase/app and firebase/auth in browser and jose + Cloudflare D1 in Worker. Firestore and Node gRPC are never imported or bundled in dist/ or generated Worker output.',
    expiresOnIsoDate: '2027-03-05',
  },
};

export interface AuditEvaluationResult {
  passed: boolean;
  foundGhsaIds: string[];
  unacceptedGhsaIds: string[];
  expiredGhsaIds: string[];
  failureReasons: string[];
  matchedPackages: Array<{ packageName: string; ghsaId: string }>;
}

const GHSA_REGEX = /GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}/i;
const NETWORK_OR_AUDIT_ERROR_PATTERN =
  /\b(ECONNREFUSED|ENOTFOUND|ETIMEDOUT|EAI_AGAIN|ECONNRESET|FetchError)\b|failed to (fetch|resolve|connect)|network error|^error:/im;

function normalizeGhsaId(raw: string): string {
  const trimmed = raw.trim();
  return `GHSA-${trimmed.slice(5).toLowerCase()}`;
}

function collectFiles(dir: string, extensions: string[]): string[] {
  if (!existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) {
      results.push(...collectFiles(full, extensions));
    } else if (extensions.some((ext) => full.endsWith(ext))) {
      results.push(full);
    }
  }
  return results;
}

export function verifyZeroFirestoreOrGrpcImports(rootDir = process.cwd()): string[] {
  const errors: string[] = [];
  const sourceFiles = [
    ...collectFiles(resolve(rootDir, 'src'), ['.ts', '.tsx']),
    ...collectFiles(resolve(rootDir, 'worker'), ['.ts', '.tsx']),
  ];

  const forbiddenImportPatterns = [
    /from\s+['"]firebase\/firestore['"]/,
    /from\s+['"]@firebase\/firestore/,
    /from\s+['"]@grpc\/grpc-js['"]/,
    /import\s*\(\s*['"]firebase\/firestore['"]\s*\)/,
    /import\s*\(\s*['"]@firebase\/firestore/,
    /import\s*\(\s*['"]@grpc\/grpc-js['"]\s*\)/,
    /require\s*\(\s*['"]@grpc\/grpc-js['"]\s*\)/,
  ];

  for (const file of sourceFiles) {
    const content = readFileSync(file, 'utf-8');
    for (const pattern of forbiddenImportPatterns) {
      if (pattern.test(content)) {
        errors.push(`Forbidden Firestore/gRPC import detected in ${file}: ${pattern}`);
      }
    }
  }

  const distDir = resolve(rootDir, 'dist');
  if (existsSync(distDir)) {
    const distFiles = collectFiles(distDir, ['.js', '.mjs', '.html']);
    for (const file of distFiles) {
      const content = readFileSync(file, 'utf-8');
      if (
        content.includes('@grpc/grpc-js') ||
        content.includes('grpc-js') ||
        content.includes('initializeFirestore') ||
        content.includes('getFirestore') ||
        content.includes('persistentLocalCache') ||
        content.includes('FirestoreClient') ||
        /['"]firebase\/firestore['"]/.test(content)
      ) {
        errors.push(
          `Compiled browser bundle file ${file} unexpectedly contains Firestore/gRPC reference.`,
        );
      }
    }
  }

  return errors;
}

export function verifyGeneratedWorkerBundle(rootDir = process.cwd()): {
  passed: boolean;
  bundleFileCount: number;
  totalBytes: number;
  errors: string[];
} {
  const tmpOutDir = mkdtempSync(join(tmpdir(), 'tdyquiz-worker-bundle-audit-'));
  const errors: string[] = [];
  let bundleFileCount = 0;
  let totalBytes = 0;

  try {
    const tmpConfigPath = join(tmpOutDir, 'wrangler.audit.json');
    writeFileSync(
      tmpConfigPath,
      JSON.stringify({
        name: 'tdyquiz-audit-check',
        main: resolve(rootDir, 'worker', 'index.ts'),
        compatibility_date: '2026-12-01',
      }),
      'utf-8',
    );

    const wranglerJsPath = resolve(rootDir, 'node_modules', 'wrangler', 'bin', 'wrangler.js');
    const command = existsSync(wranglerJsPath) ? process.execPath : 'bun';
    const args = existsSync(wranglerJsPath)
      ? [
          wranglerJsPath,
          'deploy',
          '--dry-run',
          '--config',
          tmpConfigPath,
          '--outdir',
          tmpOutDir,
        ]
      : [
          'x',
          'wrangler',
          'deploy',
          '--dry-run',
          '--config',
          tmpConfigPath,
          '--outdir',
          tmpOutDir,
        ];

    const res = spawnSync(command, args, {
      cwd: rootDir,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });

    if (res.error) {
      errors.push(`Failed to invoke Wrangler dry-run Worker bundler: ${res.error.message}`);
      return { passed: false, bundleFileCount: 0, totalBytes: 0, errors };
    }
    if (res.status !== 0) {
      errors.push(
        `Wrangler dry-run Worker bundler exited with status ${res.status}: ${res.stderr || res.stdout}`,
      );
      return { passed: false, bundleFileCount: 0, totalBytes: 0, errors };
    }

    const bundleFiles = collectFiles(tmpOutDir, ['.js', '.mjs']);
    bundleFileCount = bundleFiles.length;
    if (bundleFiles.length === 0) {
      errors.push('Wrangler dry-run emitted zero JS bundle files.');
      return { passed: false, bundleFileCount: 0, totalBytes: 0, errors };
    }

    const forbiddenWorkerTokens = [
      '@grpc/grpc-js',
      'grpc-js',
      'firebase/firestore',
      '@firebase/firestore',
      'initializeFirestore',
      'MockDemoStore',
      'MockAuthService',
    ];

    for (const file of bundleFiles) {
      const content = readFileSync(file, 'utf-8');
      totalBytes += Buffer.byteLength(content, 'utf8');
      for (const token of forbiddenWorkerTokens) {
        if (content.includes(token)) {
          errors.push(`Generated Worker bundle ${file} unexpectedly contains "${token}".`);
        }
      }
    }

    return {
      passed: errors.length === 0,
      bundleFileCount,
      totalBytes,
      errors,
    };
  } finally {
    rmSync(tmpOutDir, { recursive: true, force: true });
  }
}

export function evaluateStructuredAuditResult(
  input: {
    exitCode: number | null;
    stdout: string;
    stderr?: string;
    spawnError?: string | null;
  },
  nowDate = new Date(),
): AuditEvaluationResult {
  const failureReasons: string[] = [];
  const foundGhsaSet = new Set<string>();
  const unacceptedGhsaIds: string[] = [];
  const expiredGhsaIds: string[] = [];
  const matchedPackages: Array<{ packageName: string; ghsaId: string }> = [];

  if (input.spawnError) {
    failureReasons.push(`Failed to execute bun audit --json: ${input.spawnError}`);
    return {
      passed: false,
      foundGhsaIds: [],
      unacceptedGhsaIds,
      expiredGhsaIds,
      failureReasons,
      matchedPackages,
    };
  }

  const trimmedStdout = input.stdout.trim();
  const trimmedStderr = (input.stderr ?? '').trim();

  if (trimmedStderr.length > 0 && NETWORK_OR_AUDIT_ERROR_PATTERN.test(trimmedStderr)) {
    failureReasons.push(`bun audit --json reported error on stderr: ${trimmedStderr}`);
  }

  if (trimmedStdout.length === 0) {
    failureReasons.push('bun audit --json returned empty stdout (fail-closed).');
    return {
      passed: false,
      foundGhsaIds: [],
      unacceptedGhsaIds,
      expiredGhsaIds,
      failureReasons,
      matchedPackages,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(trimmedStdout);
  } catch (err) {
    failureReasons.push(
      `bun audit --json produced invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
    );
    return {
      passed: false,
      foundGhsaIds: [],
      unacceptedGhsaIds,
      expiredGhsaIds,
      failureReasons,
      matchedPackages,
    };
  }

  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    failureReasons.push('bun audit --json did not return a JSON object map.');
    return {
      passed: false,
      foundGhsaIds: [],
      unacceptedGhsaIds,
      expiredGhsaIds,
      failureReasons,
      matchedPackages,
    };
  }

  const entries = Object.entries(parsed as Record<string, unknown>);
  if (entries.length === 0 && input.exitCode !== 0) {
    failureReasons.push(
      `bun audit --json returned empty {} with non-zero exit code (${String(input.exitCode)}).`,
    );
  }

  for (const [packageName, advisoriesRaw] of entries) {
    if (!Array.isArray(advisoriesRaw)) {
      failureReasons.push(
        `Malformed audit entry for package "${packageName}": expected advisory array.`,
      );
      continue;
    }

    for (const item of advisoriesRaw) {
      if (!item || typeof item !== 'object') {
        failureReasons.push(`Malformed advisory record under package "${packageName}".`);
        continue;
      }

      const rec = item as Record<string, unknown>;
      const urlOrIdCandidate = `${String(rec.url ?? '')} ${String(rec.ghsaId ?? '')} ${String(rec.title ?? '')}`;
      const match = urlOrIdCandidate.match(GHSA_REGEX);
      if (!match) {
        failureReasons.push(
          `Advisory for package "${packageName}" (id=${String(rec.id ?? 'unknown')}) lacks a parseable GHSA identifier.`,
        );
        continue;
      }

      const ghsaId = normalizeGhsaId(match[0]);
      foundGhsaSet.add(ghsaId);
      matchedPackages.push({ packageName, ghsaId });

      const accepted = ACCEPTED_UNUSED_TRANSITIVE_ADVISORIES[ghsaId];
      if (!accepted) {
        unacceptedGhsaIds.push(ghsaId);
        continue;
      }

      if (packageName !== accepted.packageName) {
        unacceptedGhsaIds.push(`${ghsaId} (unexpected package: ${packageName})`);
        continue;
      }

      const expiry = new Date(`${accepted.expiresOnIsoDate}T23:59:59Z`);
      if (nowDate.getTime() > expiry.getTime()) {
        expiredGhsaIds.push(ghsaId);
      }
    }
  }

  const passed =
    failureReasons.length === 0 &&
    unacceptedGhsaIds.length === 0 &&
    expiredGhsaIds.length === 0;

  return {
    passed,
    foundGhsaIds: Array.from(foundGhsaSet),
    unacceptedGhsaIds,
    expiredGhsaIds,
    failureReasons,
    matchedPackages,
  };
}

/**
 * Fail-closed evaluator for either structured JSON or plain-text `bun audit` output.
 * Empty output, network errors, unrecognized non-clean text, unknown GHSAs, or expired
 * review windows all fail closed (`passed: false`).
 */
export function evaluateAuditOutput(
  rawAuditText: string,
  nowDate = new Date(),
  exitCode: number | null = 0,
): AuditEvaluationResult {
  const cleanText = rawAuditText.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '').trim();

  if (cleanText.length === 0) {
    return {
      passed: false,
      foundGhsaIds: [],
      unacceptedGhsaIds: [],
      expiredGhsaIds: [],
      failureReasons: ['Empty bun audit output (fail-closed).'],
      matchedPackages: [],
    };
  }

  if (cleanText.startsWith('{') || cleanText.startsWith('[')) {
    return evaluateStructuredAuditResult(
      { exitCode, stdout: cleanText },
      nowDate,
    );
  }

  const failureReasons: string[] = [];
  if (NETWORK_OR_AUDIT_ERROR_PATTERN.test(cleanText)) {
    failureReasons.push('bun audit output indicates network or command error (fail-closed).');
  }

  const ghsaMatches = cleanText.match(/GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}/gi) ?? [];
  const foundGhsaIds = Array.from(new Set(ghsaMatches.map((id) => normalizeGhsaId(id))));
  const hasExplicitCleanMarker = /\bno vulnerabilities found\b/i.test(cleanText);

  if (foundGhsaIds.length === 0 && !hasExplicitCleanMarker) {
    failureReasons.push(
      'Unrecognized bun audit text output (no GHSA advisories and no "No vulnerabilities found" confirmation).',
    );
  }

  const unacceptedGhsaIds: string[] = [];
  const expiredGhsaIds: string[] = [];

  for (const id of foundGhsaIds) {
    const accepted = ACCEPTED_UNUSED_TRANSITIVE_ADVISORIES[id];
    if (!accepted) {
      unacceptedGhsaIds.push(id);
      continue;
    }
    const expiry = new Date(`${accepted.expiresOnIsoDate}T23:59:59Z`);
    if (nowDate.getTime() > expiry.getTime()) {
      expiredGhsaIds.push(id);
    }
  }

  return {
    passed:
      failureReasons.length === 0 &&
      unacceptedGhsaIds.length === 0 &&
      expiredGhsaIds.length === 0,
    foundGhsaIds,
    unacceptedGhsaIds,
    expiredGhsaIds,
    failureReasons,
    matchedPackages: foundGhsaIds.map((ghsaId) => ({
      packageName: ACCEPTED_UNUSED_TRANSITIVE_ADVISORIES[ghsaId]?.packageName ?? 'unknown',
      ghsaId,
    })),
  };
}

function main() {
  const rootDir = process.cwd();
  const sourceAndDistErrors = verifyZeroFirestoreOrGrpcImports(rootDir);
  const workerBundleResult = verifyGeneratedWorkerBundle(rootDir);

  const auditCmd = spawnSync('bun', ['audit', '--json'], {
    cwd: rootDir,
    encoding: 'utf-8',
    stdio: ['ignore', 'pipe', 'pipe'],
  });

  const auditEval = evaluateStructuredAuditResult({
    exitCode: auditCmd.status,
    stdout: auditCmd.stdout ?? '',
    stderr: auditCmd.stderr ?? '',
    spawnError: auditCmd.error ? auditCmd.error.message : null,
  });

  const allPassed =
    sourceAndDistErrors.length === 0 &&
    workerBundleResult.passed &&
    auditEval.passed;

  if (!allPassed) {
    console.error('❌ Dependency advisory & bundle isolation audit FAILED (fail-closed):');
    for (const err of sourceAndDistErrors) {
      console.error(`  - ${err}`);
    }
    for (const err of workerBundleResult.errors) {
      console.error(`  - ${err}`);
    }
    for (const reason of auditEval.failureReasons) {
      console.error(`  - ${reason}`);
    }
    if (auditEval.unacceptedGhsaIds.length > 0) {
      console.error(
        `  - Unaccepted vulnerability advisories detected: ${auditEval.unacceptedGhsaIds.join(', ')}`,
      );
    }
    if (auditEval.expiredGhsaIds.length > 0) {
      console.error(
        `  - Expired risk-acceptance advisories detected: ${auditEval.expiredGhsaIds.join(', ')}`,
      );
    }
    process.exit(1);
  }

  const distExists = existsSync(resolve(rootDir, 'dist'));

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        layers: {
          lockfile: {
            tool: 'bun audit --json (fail-closed)',
            findings: auditEval.matchedPackages,
          },
          sourceImports: 'PASS (0 Firestore/gRPC imports in src/ and worker/)',
          browserBundle: distExists
            ? 'PASS (0 Firestore/gRPC tokens in dist/)'
            : 'NOT_YET_BUILT_IN_THIS_STEP (verified in build:staging & build:production steps)',
          generatedWorkerBundle: {
            status: 'PASS',
            tool: 'wrangler deploy --dry-run (esbuild)',
            bundleFileCount: workerBundleResult.bundleFileCount,
            totalBytes: workerBundleResult.totalBytes,
            firestoreOrGrpcReferences: 0,
          },
          deployedRuntime:
            'PENDING_OPERATOR (verified live after deploy via Gate G-14 Staging & Gate G-20 Production)',
        },
        assessedTransitiveAdvisories: auditEval.foundGhsaIds.map(
          (id) => ACCEPTED_UNUSED_TRANSITIVE_ADVISORIES[id],
        ),
      },
      null,
      2,
    ),
  );
}

const isDirectExecution =
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(process.cwd(), 'scripts/verifyDependencyAudit.ts');

if (isDirectExecution) {
  main();
}

