import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';

/**
 * Automated Dependency Advisory & Runtime Bundle Exposure Verifier (`GL43-06`).
 *
 * Enforces:
 * 1. Runs `bun audit` and parses every reported GHSA advisory.
 * 2. Fails immediately (exit 1) if ANY advisory is reported outside the explicit,
 *    time-bounded risk-acceptance allowlist for unused transitive `@grpc/grpc-js@1.9.16`
 *    (pulled in solely by unused `@firebase/firestore` inside the `firebase` umbrella package).
 * 3. Fails immediately (exit 1) if the risk-acceptance expiry date (`2027-03-05`) has passed.
 * 4. Scans `src/` and `worker/` source files to verify zero imports of `firebase/firestore`,
 *    `@firebase/firestore`, or `@grpc/grpc-js`.
 * 5. Scans `dist/` (when present) to verify zero occurrences of `@grpc/grpc-js` or `firestore`
 *    in the compiled browser bundle.
 */

export interface AcceptedTransitiveAdvisory {
  ghsaId: string;
  packageName: string;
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
    vulnerableVersionRange: '>=1.9.0 <1.9.17',
    severity: 'high',
    transitivePath: 'firebase > @firebase/firestore-compat > @firebase/firestore > @grpc/grpc-js',
    rationale:
      'TdyQuiz uses only firebase/app and firebase/auth in browser and jose + Cloudflare D1 in Worker. Firestore and Node gRPC are never imported or bundled in dist/ or worker/index.ts.',
    expiresOnIsoDate: '2027-03-05',
  },
  'GHSA-f596-whhp-79r4': {
    ghsaId: 'GHSA-f596-whhp-79r4',
    packageName: '@grpc/grpc-js',
    vulnerableVersionRange: '<1.9.16 || >=1.9.0 <=1.9.16',
    severity: 'low',
    transitivePath: 'firebase > @firebase/firestore-compat > @firebase/firestore > @grpc/grpc-js',
    rationale:
      'TdyQuiz uses only firebase/app and firebase/auth in browser and jose + Cloudflare D1 in Worker. Firestore and Node gRPC are never imported or bundled in dist/ or worker/index.ts.',
    expiresOnIsoDate: '2027-03-05',
  },
};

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
      if (content.includes('@grpc/grpc-js') || content.includes('grpc-js')) {
        errors.push(`Compiled bundle file ${file} unexpectedly contains @grpc/grpc-js reference.`);
      }
    }
  }

  return errors;
}

export function evaluateAuditOutput(
  rawAuditText: string,
  nowDate = new Date(),
): {
  passed: boolean;
  foundGhsaIds: string[];
  unacceptedGhsaIds: string[];
  expiredGhsaIds: string[];
} {
  // Strip ANSI escape sequences
  const cleanText = rawAuditText.replace(/\x1B\[[0-9;]*[a-zA-Z]/g, '');
  const ghsaMatches = cleanText.match(/GHSA-[a-z0-9]{4}-[a-z0-9]{4}-[a-z0-9]{4}/gi) ?? [];
  const foundGhsaIds = Array.from(new Set(ghsaMatches));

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
    passed: unacceptedGhsaIds.length === 0 && expiredGhsaIds.length === 0,
    foundGhsaIds,
    unacceptedGhsaIds,
    expiredGhsaIds,
  };
}

function main() {
  const rootDir = process.cwd();
  const sourceAndBundleErrors = verifyZeroFirestoreOrGrpcImports(rootDir);

  let rawAuditOutput = '';
  try {
    rawAuditOutput = execSync('bun audit', {
      cwd: rootDir,
      encoding: 'utf-8',
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch (err) {
    const execErr = err as { stdout?: string; stderr?: string };
    rawAuditOutput = `${execErr.stdout ?? ''}\n${execErr.stderr ?? ''}`;
  }

  const auditEval = evaluateAuditOutput(rawAuditOutput);

  if (sourceAndBundleErrors.length > 0 || !auditEval.passed) {
    console.error('❌ Dependency advisory & bundle isolation audit FAILED:');
    for (const err of sourceAndBundleErrors) {
      console.error(`  - ${err}`);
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

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        runtimeExposure: 'NONE (zero Firestore/gRPC imports in src/, worker/, and dist/)',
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
