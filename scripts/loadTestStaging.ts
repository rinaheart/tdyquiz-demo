/**
 * Optional Remote Staging Load Test Runner (NEVER executed by default or in CI).
 *
 * Requires explicit safety opt-in environment variables:
 *   LOAD_TEST_TARGET=staging
 *   LOAD_TEST_BASE_URL=https://staging-quiz.example.workers.dev
 *   LOAD_TEST_STAGING_ALLOWLIST=staging-quiz.example.workers.dev
 *   LOAD_TEST_TOKENS_JSON='["<firebase-id-token-1>", "..."]'
 */
function main(): void {
  const target = (process.env.LOAD_TEST_TARGET ?? '').trim().toLowerCase();
  if (target !== 'staging') {
    console.error(
      'Refusing to execute remote load test: set LOAD_TEST_TARGET=staging explicitly. Staging tests never run by default.',
    );
    process.exit(1);
  }

  const baseUrlRaw = (process.env.LOAD_TEST_BASE_URL ?? '').trim();
  const allowlistRaw = (process.env.LOAD_TEST_STAGING_ALLOWLIST ?? '').trim();
  const tokensRaw = (process.env.LOAD_TEST_TOKENS_JSON ?? '').trim();

  if (!baseUrlRaw || !allowlistRaw || !tokensRaw) {
    console.error(
      'Missing required env vars: LOAD_TEST_BASE_URL, LOAD_TEST_STAGING_ALLOWLIST, LOAD_TEST_TOKENS_JSON.',
    );
    process.exit(1);
  }

  const url = new URL(baseUrlRaw);
  const hostname = url.hostname.toLowerCase();
  const blockedProdHosts = new Set(['quiz.tdy.io.vn', 'tdy.io.vn']);
  if (blockedProdHosts.has(hostname)) {
    console.error(`REFUSED: Hostname "${hostname}" is reserved for production.`);
    process.exit(1);
  }

  const allowlistedHosts = allowlistRaw
    .split(',')
    .map((h) => h.trim().toLowerCase())
    .filter(Boolean);
  if (!allowlistedHosts.includes(hostname)) {
    console.error(
      `REFUSED: Hostname "${hostname}" is not in LOAD_TEST_STAGING_ALLOWLIST (${allowlistedHosts.join(', ')}).`,
    );
    process.exit(1);
  }

  const tokens = JSON.parse(tokensRaw) as string[];
  if (!Array.isArray(tokens) || tokens.length === 0) {
    console.error('LOAD_TEST_TOKENS_JSON must be a non-empty JSON array of staging ID tokens.');
    process.exit(1);
  }

  console.log(
    JSON.stringify({
      status: 'READY_FOR_STAGING_EXECUTION',
      targetHostname: hostname,
      tokenCount: tokens.length,
      note: 'Execute health & /api/ready probe only in this stub runner; supply full staging scenario tokens when staging Firebase + D1 are provisioned.',
    }),
  );
}

main();
