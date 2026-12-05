import fs from 'node:fs';
import path from 'node:path';

const DIST_DIR = path.resolve(process.cwd(), 'dist');

const FORBIDDEN_SENTINELS: readonly string[] = [
  'teacher@example.test',
  'sv01@example.test',
  'sv02@example.test',
  'sv03@example.test',
  'sv04@example.test',
  'newstudent@example.test',
  'q-res-e1',
  'q-bio-e1',
  'q-inf-e1',
  'cls-yk24a',
  'cls-yk24b',
  'cls-dd25a',
  'tdyquiz.demo.v1.allowlist',
  'tdyquiz.demo.v1.requests',
  'tdyquiz.demo.v1.attempts',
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

  const files = collectFiles(DIST_DIR).filter((filePath) =>
    /\.(js|mjs|css|html|json)$/i.test(filePath)
  );

  if (files.length === 0) {
    console.error('[verify:bundle:production] No bundle artifacts found in dist/');
    process.exit(1);
  }

  const violations: Array<{ file: string; sentinel: string }> = [];

  for (const filePath of files) {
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

  if (violations.length > 0) {
    console.error(
      JSON.stringify(
        {
          status: 'FAIL',
          checkedFiles: files.length,
          sentinelCount: FORBIDDEN_SENTINELS.length,
          violations,
        },
        null,
        2
      )
    );
    process.exit(1);
  }

  console.log(
    JSON.stringify(
      {
        status: 'PASS',
        checkedFiles: files.length,
        sentinelCount: FORBIDDEN_SENTINELS.length,
        violations: [],
      },
      null,
      2
    )
  );
}

main();
