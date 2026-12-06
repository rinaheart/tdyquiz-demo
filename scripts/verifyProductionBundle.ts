import fs from 'node:fs';
import path from 'node:path';

const DIST_DIR = path.resolve(process.cwd(), 'dist');

const SCANNED_EXTENSIONS = new Set([
  '.js',
  '.mjs',
  '.cjs',
  '.css',
  '.html',
  '.json',
  '.svg',
  '.txt',
]);

const FORBIDDEN_SENTINELS: readonly string[] = [
  'teacher@example.test',
  'sv01@example.test',
  'sv02@example.test',
  'sv03@example.test',
  'sv04@example.test',
  'sv05@example.test',
  'newstudent@example.test',
  'linh.tran@campus.edu.vn',
  'q-res-e1',
  'q-bio-e1',
  'q-inf-e1',
  'q-vars-e1',
  'q-dth-test-001',
  'topic-dth-test-table',
  'cls-yk24a',
  'cls-yk24b',
  'cls-dd25a',
  'tdyquiz.demo.v1.allowlist',
  'tdyquiz.demo.v1.requests',
  'tdyquiz.demo.v1.attempts',
  'tdyquiz.demo.v1.responses',
  'tdyquiz.demo.v1.results',
  'tdyquiz.demo.v1.session',
  'Demo và seed modules are excluded',
  'DEMO_QUICK_ACCOUNTS',
  'SEED_ALLOWLIST',
  'SEED_QUESTIONS',
  'MockDemoStore',
  'MockAuthService',
  'MockDataService',
  'Khôi phục dữ liệu Demo mặc định',
  '-----BEGIN PRIVATE KEY-----',
  'firebase-adminsdk',
  '@grpc/grpc-js',
  'initializeFirestore',
  '__TEST_AUTH_BYPASS__',
  '__TDYQUIZ_E2E__',
  'seedFirebaseAuthUserInBrowser',
];

function collectFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) {
    return [];
  }
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...collectFiles(fullPath));
    } else if (entry.isFile()) {
      results.push(fullPath);
    }
  }
  return results;
}

function main(): void {
  if (!fs.existsSync(DIST_DIR)) {
    console.error(`[verify:bundle:production] Missing dist directory at ${DIST_DIR}`);
    process.exit(1);
  }

  const distHeadersPath = path.join(DIST_DIR, '_headers');
  if (!fs.existsSync(distHeadersPath)) {
    console.error(
      JSON.stringify(
        {
          status: 'FAIL',
          reason: 'Production/Staging dist is missing dist/_headers security headers file.',
        },
        null,
        2,
      ),
    );
    process.exit(1);
  }

  const allDistFiles = collectFiles(DIST_DIR);
  const sourceMapFiles = allDistFiles
    .filter((f) => /\.map$/i.test(f))
    .map((f) => path.relative(process.cwd(), f));

  if (sourceMapFiles.length > 0) {
    console.error(
      JSON.stringify(
        {
          status: 'FAIL',
          reason: 'Production dist contains .map source map files.',
          sourceMapFiles,
        },
        null,
        2,
      ),
    );
    process.exit(1);
  }

  const scannedFiles = allDistFiles.filter((filePath) =>
    SCANNED_EXTENSIONS.has(path.extname(filePath).toLowerCase()),
  );

  if (scannedFiles.length === 0) {
    console.error('[verify:bundle:production] No bundle artifacts found in dist/');
    process.exit(1);
  }

  const violations: Array<{ file: string; sentinel: string }> = [];

  for (const filePath of scannedFiles) {
    const content = fs.readFileSync(filePath, 'utf8');
    for (const sentinel of FORBIDDEN_SENTINELS) {
      if (content.includes(sentinel)) {
        violations.push({
          file: path.relative(process.cwd(), filePath),
          sentinel,
        });
      }
    }
  }

  const output = {
    status: violations.length === 0 ? 'PASS' : 'FAIL',
    distHeadersPresent: true,
    checkedFiles: scannedFiles.length,
    totalDistFiles: allDistFiles.length,
    scannedExtensions: [...SCANNED_EXTENSIONS],
    sourceMapFilesCount: sourceMapFiles.length,
    sentinelCount: FORBIDDEN_SENTINELS.length,
    sentinelsChecked: FORBIDDEN_SENTINELS,
    limitation:
      'Static substring sentinel scan over built text assets, dist/_headers presence check, and zero-sourcemap check; verifies exclusion of known demo/seed identifiers, mock service symbols, and unused Firestore/gRPC modules.',
    violations,
  };

  if (violations.length > 0) {
    console.error(JSON.stringify(output, null, 2));
    process.exit(1);
  }

  console.log(JSON.stringify(output, null, 2));
}

main();
