/**
 * Remote Staging Load Test Runner (NEVER executed automatically or in CI).
 *
 * Classification:
 *   - Local concurrency smoke test : `bun run load:test:local`  (scripts/loadTestHarness.ts, in-process Miniflare D1)
 *   - Remote staging load test     : `bun run load:test:staging` (this script, HTTPS against allowlisted staging only)
 *   - Production test              : STRICTLY FORBIDDEN (quiz.tdy.io.vn, tdy.io.vn, *.tdy.io.vn are unconditionally refused)
 *
 * Canonical environment variables:
 *   LOAD_TEST_TARGET=staging                                  (required; must equal 'staging')
 *   LOAD_TEST_CONFIRM=STAGING_ONLY                            (required; explicit operator confirmation)
 *   LOAD_TEST_BASE_URL=https://<worker>.<sub >.workers.dev    (required; HTTPS only, in allowlist)
 *   LOAD_TEST_STAGING_ALLOWLIST=<worker>.<sub>.workers.dev    (required; exact staging hostname allowlist)
 *   LOAD_TEST_STAGING_TOKENS_FILE=.dev.vars.staging.tokens.json (required; local JSON array of >= CCU distinct tokens)
 *   LOAD_TEST_CCU=50                                          (optional; strictly 50 | 100 | 150; default: 50)
 *   LOAD_TEST_TOPIC_ID=<topic-id>                             (optional; pre-provisioned staging topic ID)
 *   LOAD_TEST_TIMEOUT_MS=10000                                (optional; 100..120000 ms; default: 10000)
 *   LOAD_TEST_MAX_AUTOSAVES=5                                 (optional; 1..10 autosaves per attempt; default: 5)
 *
 * Security invariants:
 *   - Refuses missing or non-'staging' LOAD_TEST_TARGET.
 *   - Refuses missing or non-'STAGING_ONLY' LOAD_TEST_CONFIRM.
 *   - Refuses HTTP, malformed URLs, or credentials embedded in URL.
 *   - Unconditionally blocks quiz.tdy.io.vn, tdy.io.vn, and ALL *.tdy.io.vn subdomains.
 *   - Requires exact hostname membership in LOAD_TEST_STAGING_ALLOWLIST.
 *   - Reads tokens from local UTF-8 JSON file (LOAD_TEST_STAGING_TOKENS_FILE) and never prints tokens.
 *   - Uses `redirect: 'manual'` and refuses any 3xx redirect (preventing cross-host token leakage).
 *   - Never creates an Owner account, never bootstraps the system, never seeds admin data.
 */

import fs from 'node:fs';
import path from 'node:path';

export const ALLOWED_STAGING_CCU_LEVELS = [50, 100, 150] as const;
export type StagingCcuLevel = (typeof ALLOWED_STAGING_CCU_LEVELS)[number];

export const CANONICAL_STAGING_LOAD_TEST_ENV_VARS = [
  'LOAD_TEST_TARGET',
  'LOAD_TEST_CONFIRM',
  'LOAD_TEST_BASE_URL',
  'LOAD_TEST_STAGING_ALLOWLIST',
  'LOAD_TEST_STAGING_TOKENS_FILE',
  'LOAD_TEST_CCU',
  'LOAD_TEST_TOPIC_ID',
  'LOAD_TEST_TIMEOUT_MS',
  'LOAD_TEST_MAX_AUTOSAVES',
] as const;

export interface StagingLoadTestConfig {
  target: 'staging';
  confirm: 'STAGING_ONLY';
  baseUrl: string;
  hostname: string;
  allowlistedHosts: string[];
  ccu: StagingCcuLevel;
  tokens: string[];
  tokenSource: 'file' | 'env_json';
  topicId?: string;
  timeoutMs: number;
  maxAutosavesPerAttempt: number;
}

export interface LatencySummary {
  count: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

export interface StagingLoadTestReport {
  status: 'PASS' | 'FAIL';
  classification: 'REMOTE_STAGING_LOAD_TEST';
  environmentDistinction: {
    localSmokeScript: 'scripts/loadTestHarness.ts';
    remoteStagingScript: 'scripts/loadTestStaging.ts';
    productionTestingAllowed: false;
  };
  targetHostname: string;
  ccu: StagingCcuLevel;
  distinctUserIdsVerified: number;
  topicId: string;
  elapsedMs: number;
  totalRequests: number;
  successCount: number;
  failureCount: number;
  timeoutErrors: number;
  networkErrors: number;
  redirectErrors: number;
  httpStatusDistribution: Record<string, number>;
  latencyMs: LatencySummary;
  stepLatencyMs: {
    initialize: LatencySummary;
    start: LatencySummary;
    autosave: LatencySummary;
    submit: LatencySummary;
    result: LatencySummary;
  };
  attemptsCreated: number;
  attemptsSubmitted: number;
  validResultsCount: number;
  dataIntegrityErrors: number;
  foreignKeyErrorCount: number;
  errorsSample: string[];
}

export class StagingGuardError extends Error {
  readonly code: string;
  readonly guidance?: string;

  constructor(code: string, message: string, guidance?: string) {
    super(message);
    this.name = 'StagingGuardError';
    this.code = code;
    this.guidance = guidance;
  }
}

export type FetchLike = (
  input: string | URL | Request,
  init?: RequestInit,
) => Promise<Response>;

export interface StagingRunnerDependencies {
  env?: Record<string, string | undefined>;
  fetchImpl?: FetchLike;
  nowMs?: () => number;
}

export function isForbiddenProductionHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/\.+$/, '');
  return (
    normalized === 'quiz.tdy.io.vn' ||
    normalized === 'tdy.io.vn' ||
    normalized.endsWith('.tdy.io.vn')
  );
}

export function parseAllowlist(raw: string): string[] {
  return Array.from(
    new Set(
      raw
        .split(',')
        .map((entry) => entry.trim().toLowerCase().replace(/\.+$/, ''))
        .filter(Boolean),
    ),
  );
}

function extractTokensFromRawText(raw: string): string[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  const extracted: string[] = [];
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    if (Array.isArray(parsed)) {
      for (const item of parsed) {
        if (typeof item === 'string' && item.trim().length > 0) {
          extracted.push(item.trim());
        }
      }
    }
  } catch {
    // Best-effort quoted string extraction for malformed JSON so partial tokens never leak
    const matches = trimmed.match(/"([^"\\]{6,})"/g) ?? [];
    for (const m of matches) {
      const inner = m.slice(1, -1).trim();
      if (inner.length > 0) extracted.push(inner);
    }
  }
  return Array.from(new Set(extracted));
}

export function extractTokensFromEnvForRedaction(
  env: Record<string, string | undefined>,
): string[] {
  const extracted = new Set<string>();
  const tokensFile = (env.LOAD_TEST_STAGING_TOKENS_FILE ?? '').trim();
  if (tokensFile) {
    try {
      const resolvedPath = path.resolve(process.cwd(), tokensFile);
      const stat = fs.statSync(resolvedPath);
      if (stat.isFile()) {
        const fileContent = fs.readFileSync(resolvedPath, 'utf-8');
        for (const tok of extractTokensFromRawText(fileContent)) {
          extracted.add(tok);
        }
      }
    } catch {
      // Ignore unreadable file during redaction gathering
    }
  }

  const rawEnvJson = (env.LOAD_TEST_TOKENS_JSON ?? '').trim();
  if (rawEnvJson) {
    for (const tok of extractTokensFromRawText(rawEnvJson)) {
      extracted.add(tok);
    }
  }

  return Array.from(extracted);
}

export function sanitizeErrorMessage(raw: string, tokens: readonly string[]): string {
  let clean = raw;
  const sortedTokens = Array.from(new Set(tokens.filter((t) => typeof t === 'string' && t.length > 0)))
    .sort((a, b) => b.length - a.length);

  for (const tok of sortedTokens) {
    if (clean.includes(tok)) {
      clean = clean.split(tok).join('[REDACTED_TOKEN]');
    }
    try {
      const encoded = encodeURIComponent(tok);
      if (encoded !== tok && clean.includes(encoded)) {
        clean = clean.split(encoded).join('[REDACTED_TOKEN]');
      }
    } catch {
      // Ignore unencodable string edge cases
    }
  }

  clean = clean.replace(/Bearer\s+[^\s"',;)}]+/gi, 'Bearer [REDACTED_TOKEN]');
  clean = clean.replace(
    /\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\b/g,
    '[REDACTED_JWT]',
  );
  return clean;
}

function createGuardError(
  code: string,
  message: string,
  tokens: readonly string[],
  guidance?: string,
): StagingGuardError {
  return new StagingGuardError(
    code,
    sanitizeErrorMessage(message, tokens),
    guidance ? sanitizeErrorMessage(guidance, tokens) : undefined,
  );
}

export function validateStagingLoadTestConfig(
  env: Record<string, string | undefined>,
): StagingLoadTestConfig {
  const redactionTokens = extractTokensFromEnvForRedaction(env);
  const target = (env.LOAD_TEST_TARGET ?? '').trim().toLowerCase();
  if (!target) {
    throw createGuardError(
      'MISSING_TARGET',
      'Refusing to execute remote load test: LOAD_TEST_TARGET is not set. Set LOAD_TEST_TARGET=staging explicitly.',
      redactionTokens,
    );
  }
  if (target !== 'staging') {
    throw createGuardError(
      'INVALID_TARGET',
      `Refusing to execute remote load test: LOAD_TEST_TARGET="${target}" is not allowed. Only LOAD_TEST_TARGET=staging is permitted.`,
      redactionTokens,
    );
  }

  const confirm = (env.LOAD_TEST_CONFIRM ?? '').trim();
  if (!confirm) {
    throw createGuardError(
      'MISSING_CONFIRM',
      'Refusing to execute remote load test: LOAD_TEST_CONFIRM is not set. Set LOAD_TEST_CONFIRM=STAGING_ONLY explicitly.',
      redactionTokens,
      'Remote staging load tests require explicit operator confirmation: LOAD_TEST_CONFIRM=STAGING_ONLY.',
    );
  }
  if (confirm !== 'STAGING_ONLY') {
    throw createGuardError(
      'INVALID_CONFIRM',
      `Refusing to execute remote load test: LOAD_TEST_CONFIRM="${confirm}" is invalid. Must equal "STAGING_ONLY".`,
      redactionTokens,
      'Set LOAD_TEST_CONFIRM=STAGING_ONLY when targeting an allowlisted staging environment.',
    );
  }

  const baseUrlRaw = (env.LOAD_TEST_BASE_URL ?? '').trim();
  const allowlistRaw = (env.LOAD_TEST_STAGING_ALLOWLIST ?? '').trim();
  const tokensFileRaw = (env.LOAD_TEST_STAGING_TOKENS_FILE ?? '').trim();
  const tokensJsonRaw = (env.LOAD_TEST_TOKENS_JSON ?? '').trim();

  if (!baseUrlRaw) {
    throw createGuardError(
      'MISSING_BASE_URL',
      'Missing required environment variable LOAD_TEST_BASE_URL (no default URL is permitted).',
      redactionTokens,
    );
  }
  if (!allowlistRaw) {
    throw createGuardError(
      'MISSING_ALLOWLIST',
      'Missing required environment variable LOAD_TEST_STAGING_ALLOWLIST.',
      redactionTokens,
    );
  }
  if (tokensFileRaw && tokensJsonRaw) {
    throw createGuardError(
      'CONFLICTING_TOKENS_SOURCE',
      'Provide only one token source: prefer LOAD_TEST_STAGING_TOKENS_FILE and unset LOAD_TEST_TOKENS_JSON.',
      redactionTokens,
    );
  }
  if (!tokensFileRaw && !tokensJsonRaw) {
    throw createGuardError(
      'MISSING_TOKENS_FILE',
      'Missing required environment variable LOAD_TEST_STAGING_TOKENS_FILE.',
      redactionTokens,
      'Create a local git-ignored JSON array file (e.g. .dev.vars.staging.tokens.json) containing at least LOAD_TEST_CCU distinct staging student ID tokens.',
    );
  }

  let parsedUrl: URL;
  try {
    parsedUrl = new URL(baseUrlRaw);
  } catch {
    throw createGuardError(
      'INVALID_URL',
      `Invalid LOAD_TEST_BASE_URL: "${baseUrlRaw}" is not a valid URL.`,
      redactionTokens,
    );
  }

  if (parsedUrl.protocol !== 'https:') {
    throw createGuardError(
      'NON_HTTPS_URL',
      `REFUSED: LOAD_TEST_BASE_URL must use https:// (received protocol "${parsedUrl.protocol}").`,
      redactionTokens,
    );
  }

  if (parsedUrl.username || parsedUrl.password) {
    throw createGuardError(
      'URL_CREDENTIALS_FORBIDDEN',
      'REFUSED: LOAD_TEST_BASE_URL must not contain embedded credentials.',
      redactionTokens,
    );
  }

  const hostname = parsedUrl.hostname.trim().toLowerCase().replace(/\.+$/, '');
  if (!hostname) {
    throw createGuardError(
      'INVALID_URL',
      'REFUSED: LOAD_TEST_BASE_URL must contain a valid hostname.',
      redactionTokens,
    );
  }

  if (isForbiddenProductionHostname(hostname)) {
    throw createGuardError(
      'PRODUCTION_HOST_FORBIDDEN',
      `REFUSED: Hostname "${hostname}" belongs to tdy.io.vn / production and is unconditionally blocked from load testing.`,
      redactionTokens,
    );
  }

  const allowlistedHosts = parseAllowlist(allowlistRaw);
  if (allowlistedHosts.length === 0) {
    throw createGuardError(
      'EMPTY_ALLOWLIST',
      'REFUSED: LOAD_TEST_STAGING_ALLOWLIST must contain at least one explicit staging hostname.',
      redactionTokens,
    );
  }

  for (const allowedHost of allowlistedHosts) {
    if (isForbiddenProductionHostname(allowedHost)) {
      throw createGuardError(
        'PRODUCTION_HOST_IN_ALLOWLIST',
        `REFUSED: Allowlist entry "${allowedHost}" belongs to tdy.io.vn / production and is unconditionally blocked.`,
        redactionTokens,
      );
    }
  }

  if (!allowlistedHosts.includes(hostname)) {
    throw createGuardError(
      'HOST_NOT_ALLOWLISTED',
      `REFUSED: Hostname "${hostname}" is not explicitly listed in LOAD_TEST_STAGING_ALLOWLIST.`,
      redactionTokens,
    );
  }

  const ccuRaw = (env.LOAD_TEST_CCU ?? '50').trim();
  const ccuNum = Number(ccuRaw);
  if (
    !Number.isInteger(ccuNum) ||
    !(ALLOWED_STAGING_CCU_LEVELS as readonly number[]).includes(ccuNum)
  ) {
    throw createGuardError(
      'INVALID_CCU',
      `Invalid LOAD_TEST_CCU="${ccuRaw}". Allowed staging concurrency levels are strictly 50, 100, or 150.`,
      redactionTokens,
    );
  }
  const ccu = ccuNum as StagingCcuLevel;

  const timeoutRaw = (env.LOAD_TEST_TIMEOUT_MS ?? '10000').trim();
  const timeoutMs = Number(timeoutRaw);
  if (!Number.isFinite(timeoutMs) || !Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 120_000) {
    throw createGuardError(
      'INVALID_TIMEOUT',
      `Invalid LOAD_TEST_TIMEOUT_MS="${timeoutRaw}". Must be an integer between 100 and 120000 ms.`,
      redactionTokens,
    );
  }

  const maxAutosavesRaw = (env.LOAD_TEST_MAX_AUTOSAVES ?? '5').trim();
  const maxAutosavesPerAttempt = Number(maxAutosavesRaw);
  if (
    !Number.isFinite(maxAutosavesPerAttempt) ||
    !Number.isInteger(maxAutosavesPerAttempt) ||
    maxAutosavesPerAttempt < 1 ||
    maxAutosavesPerAttempt > 10
  ) {
    throw createGuardError(
      'INVALID_MAX_AUTOSAVES',
      `Invalid LOAD_TEST_MAX_AUTOSAVES="${maxAutosavesRaw}". Must be an integer between 1 and 10.`,
      redactionTokens,
    );
  }

  let tokensRawText: string;
  let tokenSource: 'file' | 'env_json';
  const tokenSourceLabel = tokensFileRaw
    ? 'LOAD_TEST_STAGING_TOKENS_FILE'
    : 'LOAD_TEST_TOKENS_JSON';

  if (tokensFileRaw) {
    tokenSource = 'file';
    const resolvedTokensPath = path.resolve(process.cwd(), tokensFileRaw);
    try {
      const stat = fs.statSync(resolvedTokensPath);
      if (!stat.isFile()) {
        throw createGuardError(
          'INVALID_TOKENS_FILE',
          'LOAD_TEST_STAGING_TOKENS_FILE must point to a readable JSON file (not a directory).',
          redactionTokens,
        );
      }
      tokensRawText = fs.readFileSync(resolvedTokensPath, 'utf-8');
    } catch (err) {
      if (err instanceof StagingGuardError) {
        throw err;
      }
      throw createGuardError(
        'TOKENS_FILE_NOT_FOUND',
        `Unable to read LOAD_TEST_STAGING_TOKENS_FILE at "${tokensFileRaw}".`,
        redactionTokens,
        'Verify the local staging tokens JSON file exists and is readable before running load:test:staging.',
      );
    }
  } else {
    tokenSource = 'env_json';
    tokensRawText = tokensJsonRaw;
  }

  let parsedTokens: unknown;
  try {
    parsedTokens = JSON.parse(tokensRawText);
  } catch {
    throw createGuardError(
      'INVALID_TOKENS_JSON',
      `${tokenSourceLabel} must contain a valid JSON array of non-empty staging ID token strings.`,
      redactionTokens,
    );
  }

  if (!Array.isArray(parsedTokens) || parsedTokens.length === 0) {
    throw createGuardError(
      'INVALID_TOKENS_JSON',
      `${tokenSourceLabel} must contain a non-empty JSON array of staging test account tokens.`,
      redactionTokens,
    );
  }

  const normalizedTokens: string[] = [];
  for (let i = 0; i < parsedTokens.length; i += 1) {
    const item = parsedTokens[i];
    if (typeof item !== 'string' || item.trim().length === 0) {
      throw createGuardError(
        'INVALID_TOKEN_ELEMENT',
        `${tokenSourceLabel} contains an invalid or empty token at index ${i}. Every entry must be a non-empty string.`,
        redactionTokens,
      );
    }
    normalizedTokens.push(item.trim());
  }

  const distinctTokens = Array.from(new Set(normalizedTokens));
  if (distinctTokens.length < ccu) {
    throw createGuardError(
      'INSUFFICIENT_DISTINCT_TOKENS',
      `Insufficient distinct staging test accounts: LOAD_TEST_CCU=${ccu} requires at least ${ccu} distinct test tokens, received ${distinctTokens.length}.`,
      Array.from(new Set([...redactionTokens, ...distinctTokens])),
      `Provision at least ${ccu} dedicated staging student accounts in Firebase Staging + D1 staging email_allowlist and store their distinct tokens in LOAD_TEST_STAGING_TOKENS_FILE.`,
    );
  }

  const topicId = (env.LOAD_TEST_TOPIC_ID ?? '').trim() || undefined;
  const normalizedBaseUrl = `${parsedUrl.origin}${parsedUrl.pathname.replace(/\/+$/, '')}`;

  return {
    target: 'staging',
    confirm: 'STAGING_ONLY',
    baseUrl: normalizedBaseUrl,
    hostname,
    allowlistedHosts,
    ccu,
    tokens: distinctTokens.slice(0, ccu),
    tokenSource,
    topicId,
    timeoutMs,
    maxAutosavesPerAttempt,
  };
}

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Math.round(sorted[idx] * 100) / 100;
}

export function summarizeLatencies(samples: number[]): LatencySummary {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted.length > 0 ? Math.round(sorted[sorted.length - 1] * 100) / 100 : 0,
  };
}

function extractApiErrorSummary(
  json: Record<string, unknown> | null,
  tokens: readonly string[],
): string {
  if (!json) return 'empty error response';
  const errField = json.error;
  let summary = 'unknown error payload';
  if (typeof errField === 'string') {
    summary = errField;
  } else if (errField && typeof errField === 'object') {
    const obj = errField as Record<string, unknown>;
    const code = typeof obj.code === 'string' ? obj.code : 'UNKNOWN';
    const message = typeof obj.message === 'string' ? obj.message : '';
    summary = `${code}${message ? ` (${message})` : ''}`;
  }
  const sanitized = sanitizeErrorMessage(summary, tokens);
  return sanitized.length > 240 ? `${sanitized.slice(0, 237)}...` : sanitized;
}

interface HttpCallOutcome {
  ok: boolean;
  status: number | null;
  json: Record<string, unknown> | null;
  elapsedMs: number;
  errorType?: 'timeout' | 'network' | 'redirect' | 'http' | 'parse';
  errorMessage?: string;
}

async function guardedFetchJson(params: {
  config: StagingLoadTestConfig;
  fetchImpl: FetchLike;
  nowMs: () => number;
  pathname: string;
  method?: 'GET' | 'POST' | 'PUT';
  token?: string;
  body?: unknown;
}): Promise<HttpCallOutcome> {
  const { config, fetchImpl, nowMs, pathname, method = 'GET', token, body } = params;
  const tokensForRedaction = token
    ? Array.from(new Set([...config.tokens, token]))
    : config.tokens;
  const targetUrl = `${config.baseUrl}${pathname}`;
  const controller = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort(new Error(`Request timed out after ${config.timeoutMs}ms`));
  }, config.timeoutMs);

  const headers: Record<string, string> = {
    accept: 'application/json',
  };
  if (token) {
    headers.authorization = `Bearer ${token}`;
  }
  let bodyText: string | undefined;
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    bodyText = JSON.stringify(body);
  }

  const started = nowMs();
  try {
    const res = await fetchImpl(targetUrl, {
      method,
      headers,
      body: bodyText,
      redirect: 'manual',
      signal: controller.signal,
    });
    const elapsedMs = Math.max(0, nowMs() - started);

    // Explicitly block redirects (especially cross-host / non-allowlisted redirects)
    if (res.status >= 300 && res.status < 400) {
      const location = res.headers.get('location') ?? '';
      let redirectHost = '(missing Location header)';
      if (location) {
        try {
          const resolved = new URL(location, targetUrl);
          redirectHost = `${resolved.protocol}//${resolved.hostname}`;
        } catch {
          redirectHost = '(malformed Location header)';
        }
      }
      return {
        ok: false,
        status: res.status,
        json: null,
        elapsedMs,
        errorType: 'redirect',
        errorMessage: sanitizeErrorMessage(
          `REFUSED redirect HTTP ${res.status} on ${method} ${pathname} toward ${redirectHost}. Redirects are disallowed in staging load tests.`,
          tokensForRedaction,
        ),
      };
    }

    // Defensive check in case a custom fetch implementation followed a redirect anyway
    if (res.url) {
      try {
        const finalUrl = new URL(res.url);
        const finalHost = finalUrl.hostname.trim().toLowerCase().replace(/\.+$/, '');
        if (
          finalUrl.protocol !== 'https:' ||
          finalHost !== config.hostname ||
          isForbiddenProductionHostname(finalHost) ||
          !config.allowlistedHosts.includes(finalHost)
        ) {
          return {
            ok: false,
            status: res.status,
            json: null,
            elapsedMs,
            errorType: 'redirect',
            errorMessage: sanitizeErrorMessage(
              `REFUSED unexpected response origin "${finalUrl.protocol}//${finalHost}" on ${method} ${pathname} (expected https://${config.hostname}).`,
              tokensForRedaction,
            ),
          };
        }
      } catch {
        // Ignore unparseable mock Response.url
      }
    }

    const text = await res.text();
    let parsed: Record<string, unknown> | null = null;
    if (text.trim().length > 0) {
      try {
        const rawJson = JSON.parse(text) as unknown;
        if (rawJson && typeof rawJson === 'object' && !Array.isArray(rawJson)) {
          parsed = rawJson as Record<string, unknown>;
        }
      } catch {
        return {
          ok: false,
          status: res.status,
          json: null,
          elapsedMs,
          errorType: 'parse',
          errorMessage: sanitizeErrorMessage(
            `Non-JSON response on ${method} ${pathname} (HTTP ${res.status}).`,
            tokensForRedaction,
          ),
        };
      }
    }

    const isHttpSuccess = res.status >= 200 && res.status < 300;
    return {
      ok: isHttpSuccess,
      status: res.status,
      json: parsed,
      elapsedMs,
      ...(!isHttpSuccess
        ? {
            errorType: 'http' as const,
            errorMessage: sanitizeErrorMessage(
              `HTTP ${res.status} on ${method} ${pathname}: ${extractApiErrorSummary(parsed, tokensForRedaction)}`,
              tokensForRedaction,
            ),
          }
        : {}),
    };
  } catch (err) {
    const elapsedMs = Math.max(0, nowMs() - started);
    const isAbort =
      timedOut ||
      (err instanceof Error &&
        (err.name === 'AbortError' || /timed out|aborted/i.test(err.message)));
    const msg = err instanceof Error ? err.message : String(err);
    return {
      ok: false,
      status: null,
      json: null,
      elapsedMs,
      errorType: isAbort ? 'timeout' : 'network',
      errorMessage: sanitizeErrorMessage(
        `${isAbort ? 'Timeout' : 'Network error'} on ${method} ${pathname}: ${msg}`,
        tokensForRedaction,
      ),
    };
  } finally {
    clearTimeout(timer);
  }
}

function looksLikeForeignKeyOrConstraintError(msg: string): boolean {
  return /FOREIGN KEY|SQLITE_CONSTRAINT|foreign_key|constraint failed/i.test(msg);
}

async function mapWithBoundedConcurrency<T, R>(
  items: readonly T[],
  concurrency: number,
  worker: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.max(1, Math.min(concurrency, items.length));

  await Promise.all(
    Array.from({ length: workerCount }, async () => {
      while (true) {
        const current = nextIndex;
        nextIndex += 1;
        if (current >= items.length) return;
        results[current] = await worker(items[current], current);
      }
    }),
  );

  return results;
}

interface StagingTopicSummary {
  id?: string;
  questionCounts?: { total?: number; easy?: number; medium?: number; hard?: number };
  defaultQuestionCount?: number;
}

function extractInitializedUserIdentity(json: Record<string, unknown> | null): {
  status: string;
  userId: string | null;
  accessStatus: string | null;
} {
  const status = typeof json?.status === 'string' ? json.status.trim() : '';
  const userObj =
    json?.user && typeof json.user === 'object' && !Array.isArray(json.user)
      ? (json.user as Record<string, unknown>)
      : null;
  const rawUserId = typeof userObj?.id === 'string' ? userObj.id.trim() : '';
  const rawAccessStatus =
    typeof userObj?.accessStatus === 'string' ? userObj.accessStatus.trim() : null;
  return {
    status,
    userId: rawUserId.length > 0 ? rawUserId : null,
    accessStatus: rawAccessStatus,
  };
}

export async function runStagingLoadTest(
  deps: StagingRunnerDependencies = {},
): Promise<StagingLoadTestReport> {
  const env = deps.env ?? process.env;
  const fetchImpl = deps.fetchImpl ?? fetch;
  const nowMs = deps.nowMs ?? (() => performance.now());

  const config = validateStagingLoadTestConfig(env);
  const PREFLIGHT_CONCURRENCY = 20;

  // ------------------------------------------------------------------
  // Preflight 1: GET /api/health
  // ------------------------------------------------------------------
  const healthRes = await guardedFetchJson({
    config,
    fetchImpl,
    nowMs,
    pathname: '/api/health',
    method: 'GET',
  });
  if (healthRes.errorType === 'redirect') {
    throw createGuardError(
      'REDIRECT_BLOCKED',
      healthRes.errorMessage ?? 'Redirect blocked on /api/health.',
      config.tokens,
    );
  }
  if (!healthRes.ok || healthRes.status !== 200 || healthRes.json?.ok !== true) {
    throw createGuardError(
      'PREFLIGHT_HEALTH_FAILED',
      `Staging preflight GET /api/health failed (${healthRes.errorMessage ?? `HTTP ${String(healthRes.status)}`}).`,
      config.tokens,
      'Verify staging Worker is deployed and reachable at LOAD_TEST_BASE_URL before running load tests.',
    );
  }

  // ------------------------------------------------------------------
  // Preflight 2: GET /api/ready (must return ready === true)
  // ------------------------------------------------------------------
  const readyRes = await guardedFetchJson({
    config,
    fetchImpl,
    nowMs,
    pathname: '/api/ready',
    method: 'GET',
  });
  if (readyRes.errorType === 'redirect') {
    throw createGuardError(
      'REDIRECT_BLOCKED',
      readyRes.errorMessage ?? 'Redirect blocked on /api/ready.',
      config.tokens,
    );
  }
  if (!readyRes.ok || readyRes.status !== 200 || readyRes.json?.ready !== true) {
    throw createGuardError(
      'PREFLIGHT_READY_FAILED',
      `Staging preflight GET /api/ready failed: ready is not true (${readyRes.errorMessage ?? `HTTP ${String(readyRes.status)}`}).`,
      config.tokens,
      'Apply all D1 migrations (0001..0004), verify FIREBASE_PROJECT_ID & Owner bootstrap on staging, and confirm GET /api/ready returns ready=true.',
    );
  }

  // ------------------------------------------------------------------
  // Preflight 3: Verify EVERY single token via POST /api/auth/initialize
  //   - All accounts must be status === 'active' (never pending/blocked/bootstrap)
  //   - Response contract must provide a non-empty user.id
  //   - All CCU tokens MUST resolve to DISTINCT real user IDs
  //   (NEVER create accounts, grant roles, or bootstrap Owner!)
  // ------------------------------------------------------------------
  const preflightInitResults = await mapWithBoundedConcurrency(
    config.tokens,
    PREFLIGHT_CONCURRENCY,
    async (token, idx) => {
      const outcome = await guardedFetchJson({
        config,
        fetchImpl,
        nowMs,
        pathname: '/api/auth/initialize',
        method: 'POST',
        token,
        body: {},
      });
      return { idx, outcome };
    },
  );

  const verifiedUserIdByIndex = new Map<number, string>();
  const firstAccountByUserId = new Map<string, number>();
  const duplicatePairs: Array<{ firstAccount: number; duplicateAccount: number }> = [];

  for (const { idx, outcome } of preflightInitResults) {
    const accountNumber = idx + 1;
    if (outcome.errorType === 'redirect') {
      throw createGuardError(
        'REDIRECT_BLOCKED',
        outcome.errorMessage ?? `Redirect blocked on /api/auth/initialize for account #${accountNumber}.`,
        config.tokens,
      );
    }
    if (!outcome.ok) {
      throw createGuardError(
        'STAGING_ACCOUNT_NOT_READY',
        `Staging preflight /api/auth/initialize failed for test account #${accountNumber} (${outcome.errorMessage ?? `HTTP ${String(outcome.status)}`}).`,
        config.tokens,
        `Prepare staging beforehand: bootstrap staging Owner manually, create a staging class + course + topic, add all ${config.ccu} dedicated test student emails to staging email_allowlist, and ensure their Firebase staging ID tokens are valid and active.`,
      );
    }

    const identity = extractInitializedUserIdentity(outcome.json);
    if (
      identity.status !== 'active' ||
      (identity.accessStatus !== null && identity.accessStatus !== 'active')
    ) {
      const safeStatus = sanitizeErrorMessage(
        identity.status || identity.accessStatus || 'unknown',
        config.tokens,
      );
      throw createGuardError(
        'STAGING_ACCOUNT_NOT_READY',
        `Staging preflight account check failed for test account #${accountNumber} (status=${safeStatus}). All ${config.ccu} test accounts must be active before starting load tests.`,
        config.tokens,
        `Ensure test account #${accountNumber} is allowlisted/active in staging D1 (not pending, blocked, or awaiting owner bootstrap).`,
      );
    }

    if (!identity.userId) {
      throw createGuardError(
        'STAGING_USER_ID_MISSING',
        `Staging preflight /api/auth/initialize response for test account #${accountNumber} is missing a valid user.id.`,
        config.tokens,
        'Verify staging Worker returns the standard /api/auth/initialize contract with non-empty user.id for active accounts.',
      );
    }

    const existingOwnerIdx = firstAccountByUserId.get(identity.userId);
    if (existingOwnerIdx !== undefined) {
      duplicatePairs.push({
        firstAccount: existingOwnerIdx + 1,
        duplicateAccount: accountNumber,
      });
    } else {
      firstAccountByUserId.set(identity.userId, idx);
      verifiedUserIdByIndex.set(idx, identity.userId);
    }
  }

  if (firstAccountByUserId.size < config.ccu || duplicatePairs.length > 0) {
    const sampleDup = duplicatePairs
      .slice(0, 5)
      .map((p) => `#${p.firstAccount}=#${p.duplicateAccount}`)
      .join(', ');
    throw createGuardError(
      'DUPLICATE_STAGING_USER_ID',
      `REFUSED: LOAD_TEST_CCU=${config.ccu} requires ${config.ccu} distinct real user IDs, but only ${firstAccountByUserId.size} unique user ID(s) were returned by /api/auth/initialize (duplicate token mappings: ${sampleDup}).`,
      config.tokens,
      `Distinct token strings for the same Firebase account are not valid concurrent users. Provision ${config.ccu} separate staging student accounts with distinct Firebase UIDs / D1 user IDs.`,
    );
  }

  // ------------------------------------------------------------------
  // Preflight 4: Verify EVERY user can access targetTopicId via GET /api/topics
  //   (Must complete BEFORE creating any practice attempt)
  // ------------------------------------------------------------------
  const preflightTopicsResults = await mapWithBoundedConcurrency(
    config.tokens,
    PREFLIGHT_CONCURRENCY,
    async (token, idx) => {
      const outcome = await guardedFetchJson({
        config,
        fetchImpl,
        nowMs,
        pathname: '/api/topics',
        method: 'GET',
        token,
      });
      return { idx, outcome };
    },
  );

  for (const { idx, outcome } of preflightTopicsResults) {
    const accountNumber = idx + 1;
    if (outcome.errorType === 'redirect') {
      throw createGuardError(
        'REDIRECT_BLOCKED',
        outcome.errorMessage ?? `Redirect blocked on /api/topics for account #${accountNumber}.`,
        config.tokens,
      );
    }
    if (!outcome.ok || !Array.isArray(outcome.json?.topics)) {
      throw createGuardError(
        'STAGING_TOPICS_FETCH_FAILED',
        `Staging preflight GET /api/topics failed for test account #${accountNumber} (${outcome.errorMessage ?? `HTTP ${String(outcome.status)}`}).`,
        config.tokens,
        'Confirm staging class-course mappings and published topics are prepared for every test account before running load tests.',
      );
    }
  }

  const firstAccountTopics = (preflightTopicsResults[0].outcome.json?.topics ??
    []) as StagingTopicSummary[];
  const selectedTopic = config.topicId
    ? firstAccountTopics.find((t) => t.id === config.topicId)
    : firstAccountTopics.find((t) => Number(t.questionCounts?.total ?? 0) > 0) ??
      firstAccountTopics[0];

  if (!selectedTopic?.id) {
    throw createGuardError(
      'STAGING_TOPIC_NOT_READY',
      config.topicId
        ? `Configured LOAD_TEST_TOPIC_ID="${config.topicId}" is not accessible to staging test account #1.`
        : 'No accessible staging topic found for staging test account #1.',
      config.tokens,
      'Pre-create at least one published course/chapter/lesson/topic mapped to the staging test class with published questions, and optionally set LOAD_TEST_TOPIC_ID.',
    );
  }

  const availableQuestions = Number(selectedTopic.questionCounts?.total ?? 0);
  if (selectedTopic.questionCounts && availableQuestions <= 0) {
    throw createGuardError(
      'STAGING_QUESTIONS_NOT_READY',
      `Staging topic "${selectedTopic.id}" has 0 published questions.`,
      config.tokens,
      'Import and publish questions for the staging test topic before running the load test.',
    );
  }

  const targetTopicId = selectedTopic.id;

  // Verify accounts #2..#ccu also have access to targetTopicId
  for (let i = 1; i < preflightTopicsResults.length; i += 1) {
    const accountNumber = i + 1;
    const topicsForUser = (preflightTopicsResults[i].outcome.json?.topics ??
      []) as StagingTopicSummary[];
    const matchedTopic = topicsForUser.find((t) => t.id === targetTopicId);
    if (!matchedTopic) {
      throw createGuardError(
        'STAGING_TOPIC_ACCESS_DENIED',
        `Staging preflight refused: test account #${accountNumber} does not have access to target topic "${targetTopicId}".`,
        config.tokens,
        `Ensure all ${config.ccu} staging test accounts belong to an active class mapped to the course containing topic "${targetTopicId}".`,
      );
    }
    if (matchedTopic.questionCounts && Number(matchedTopic.questionCounts.total ?? 0) <= 0) {
      throw createGuardError(
        'STAGING_QUESTIONS_NOT_READY',
        `Staging topic "${targetTopicId}" reports 0 published questions for test account #${accountNumber}.`,
        config.tokens,
        'Import and publish questions for the staging test topic before running the load test.',
      );
    }
  }

  // ------------------------------------------------------------------
  // Concurrent Workload Execution across `config.ccu` distinct verified users
  // ------------------------------------------------------------------
  const httpStatusDistribution: Record<string, number> = {};
  const allLatencies: number[] = [];
  const stepLatencies = {
    initialize: [] as number[],
    start: [] as number[],
    autosave: [] as number[],
    submit: [] as number[],
    result: [] as number[],
  };

  let totalRequests = 0;
  let successCount = 0;
  let failureCount = 0;
  let timeoutErrors = 0;
  let networkErrors = 0;
  let redirectErrors = 0;
  let attemptsCreated = 0;
  let attemptsSubmitted = 0;
  let validResultsCount = 0;
  let dataIntegrityErrors = 0;
  let foreignKeyErrorCount = 0;
  const errorsSample: string[] = [];

  const recordError = (message: string) => {
    const clean = sanitizeErrorMessage(message, config.tokens);
    if (looksLikeForeignKeyOrConstraintError(clean)) {
      foreignKeyErrorCount += 1;
    }
    if (errorsSample.length < 10) {
      errorsSample.push(clean);
    }
  };

  const trackCall = (
    step: keyof typeof stepLatencies,
    outcome: HttpCallOutcome,
  ): HttpCallOutcome => {
    totalRequests += 1;
    allLatencies.push(outcome.elapsedMs);
    stepLatencies[step].push(outcome.elapsedMs);

    const statusKey =
      outcome.status !== null
        ? String(outcome.status)
        : outcome.errorType === 'timeout'
          ? 'TIMEOUT'
          : 'NETWORK_ERROR';
    httpStatusDistribution[statusKey] = (httpStatusDistribution[statusKey] ?? 0) + 1;

    if (outcome.ok) {
      successCount += 1;
    } else {
      failureCount += 1;
      if (outcome.errorType === 'timeout') timeoutErrors += 1;
      if (outcome.errorType === 'network') networkErrors += 1;
      if (outcome.errorType === 'redirect') redirectErrors += 1;
      if (outcome.errorMessage) {
        recordError(outcome.errorMessage);
      }
    }
    return outcome;
  };

  const benchStarted = nowMs();

  await Promise.all(
    config.tokens.map(async (token, userIdx) => {
      const expectedUserId = verifiedUserIdByIndex.get(userIdx);

      // 1. Initialize authenticated session under load
      const initOutcome = trackCall(
        'initialize',
        await guardedFetchJson({
          config,
          fetchImpl,
          nowMs,
          pathname: '/api/auth/initialize',
          method: 'POST',
          token,
          body: {},
        }),
      );
      const workloadIdentity = extractInitializedUserIdentity(initOutcome.json);
      if (
        !initOutcome.ok ||
        workloadIdentity.status !== 'active' ||
        !workloadIdentity.userId ||
        (expectedUserId && workloadIdentity.userId !== expectedUserId)
      ) {
        if (initOutcome.ok) {
          dataIntegrityErrors += 1;
          recordError(
            `User #${userIdx + 1} initialize returned unexpected status=${workloadIdentity.status || 'unknown'} or mismatched user.id`,
          );
        }
        return;
      }

      // 2. Start practice attempt
      const startOutcome = trackCall(
        'start',
        await guardedFetchJson({
          config,
          fetchImpl,
          nowMs,
          pathname: '/api/attempts/start',
          method: 'POST',
          token,
          body: {
            topicId: targetTopicId,
            forceNew: true,
          },
        }),
      );
      if (!startOutcome.ok) {
        return;
      }

      const attemptObj = startOutcome.json?.attempt as { id?: string } | undefined;
      const questionsArr = Array.isArray(startOutcome.json?.questions)
        ? (startOutcome.json?.questions as Array<{
            id?: string;
            options?: Array<{ id?: string }>;
          }>)
        : [];

      if (!attemptObj?.id || questionsArr.length === 0) {
        dataIntegrityErrors += 1;
        recordError(`User #${userIdx + 1} start attempt returned missing attempt.id or empty questions`);
        return;
      }
      const attemptId = attemptObj.id;
      attemptsCreated += 1;

      // 3. Valid autosave requests (monotonic revisions)
      const questionsToSave = questionsArr.slice(0, config.maxAutosavesPerAttempt);
      for (let qIdx = 0; qIdx < questionsToSave.length; qIdx += 1) {
        const q = questionsToSave[qIdx];
        if (!q?.id) continue;
        const firstOptId = q.options?.[0]?.id ?? 'A';
        const saveOutcome = trackCall(
          'autosave',
          await guardedFetchJson({
            config,
            fetchImpl,
            nowMs,
            pathname: `/api/attempts/${encodeURIComponent(attemptId)}/responses`,
            method: 'PUT',
            token,
            body: {
              questionId: q.id,
              selectedOptionId: firstOptId,
              clientRevision: 1,
            },
          }),
        );
        if (saveOutcome.ok && saveOutcome.json?.applied !== true) {
          dataIntegrityErrors += 1;
          recordError(`User #${userIdx + 1} autosave did not apply revision 1 for attempt ${attemptId}`);
        }
      }

      // 4. Submit attempt
      const submitOutcome = trackCall(
        'submit',
        await guardedFetchJson({
          config,
          fetchImpl,
          nowMs,
          pathname: `/api/attempts/${encodeURIComponent(attemptId)}/submit`,
          method: 'POST',
          token,
          body: {},
        }),
      );
      if (!submitOutcome.ok || !submitOutcome.json) {
        return;
      }
      attemptsSubmitted += 1;

      const subTotal = Number(submitOutcome.json.totalQuestions);
      const subCorrect = Number(submitOutcome.json.correctCount);
      const subIncorrect = Number(submitOutcome.json.incorrectCount);
      const subUnanswered = Number(submitOutcome.json.unansweredCount);
      const subScore = Number(submitOutcome.json.scorePercent);

      const submitCountsValid =
        submitOutcome.json.attemptId === attemptId &&
        Number.isInteger(subTotal) &&
        subTotal === questionsArr.length &&
        Number.isInteger(subCorrect) &&
        Number.isInteger(subIncorrect) &&
        Number.isInteger(subUnanswered) &&
        subCorrect + subIncorrect + subUnanswered === subTotal &&
        Number.isFinite(subScore) &&
        subScore >= 0 &&
        subScore <= 100;

      if (!submitCountsValid) {
        dataIntegrityErrors += 1;
        recordError(`User #${userIdx + 1} submit payload failed grading invariant for attempt ${attemptId}`);
      }

      // 5. Fetch persisted result & cross-check consistency
      const resultOutcome = trackCall(
        'result',
        await guardedFetchJson({
          config,
          fetchImpl,
          nowMs,
          pathname: `/api/results/${encodeURIComponent(attemptId)}`,
          method: 'GET',
          token,
        }),
      );
      if (!resultOutcome.ok || !resultOutcome.json) {
        return;
      }

      const resTotal = Number(resultOutcome.json.totalQuestions);
      const resCorrect = Number(resultOutcome.json.correctCount);
      const resIncorrect = Number(resultOutcome.json.incorrectCount);
      const resUnanswered = Number(resultOutcome.json.unansweredCount);
      const resScore = Number(resultOutcome.json.scorePercent);

      const resultValid =
        resultOutcome.json.attemptId === attemptId &&
        resTotal === subTotal &&
        resCorrect === subCorrect &&
        resIncorrect === subIncorrect &&
        resUnanswered === subUnanswered &&
        resScore === subScore &&
        resCorrect + resIncorrect + resUnanswered === resTotal;

      if (resultValid && submitCountsValid) {
        validResultsCount += 1;
      } else {
        dataIntegrityErrors += 1;
        recordError(`User #${userIdx + 1} /api/results/${attemptId} mismatched submit payload or count invariant`);
      }
    }),
  );

  const elapsedMs = Math.max(0, Math.round((nowMs() - benchStarted) * 100) / 100);
  const overallPassed =
    failureCount === 0 &&
    timeoutErrors === 0 &&
    networkErrors === 0 &&
    redirectErrors === 0 &&
    dataIntegrityErrors === 0 &&
    foreignKeyErrorCount === 0 &&
    firstAccountByUserId.size === config.ccu &&
    attemptsCreated === config.ccu &&
    attemptsSubmitted === config.ccu &&
    validResultsCount === config.ccu;

  return {
    status: overallPassed ? 'PASS' : 'FAIL',
    classification: 'REMOTE_STAGING_LOAD_TEST',
    environmentDistinction: {
      localSmokeScript: 'scripts/loadTestHarness.ts',
      remoteStagingScript: 'scripts/loadTestStaging.ts',
      productionTestingAllowed: false,
    },
    targetHostname: config.hostname,
    ccu: config.ccu,
    distinctUserIdsVerified: firstAccountByUserId.size,
    topicId: targetTopicId,
    elapsedMs,
    totalRequests,
    successCount,
    failureCount,
    timeoutErrors,
    networkErrors,
    redirectErrors,
    httpStatusDistribution,
    latencyMs: summarizeLatencies(allLatencies),
    stepLatencyMs: {
      initialize: summarizeLatencies(stepLatencies.initialize),
      start: summarizeLatencies(stepLatencies.start),
      autosave: summarizeLatencies(stepLatencies.autosave),
      submit: summarizeLatencies(stepLatencies.submit),
      result: summarizeLatencies(stepLatencies.result),
    },
    attemptsCreated,
    attemptsSubmitted,
    validResultsCount,
    dataIntegrityErrors,
    foreignKeyErrorCount,
    errorsSample,
  };
}

export function formatStagingCliError(
  err: unknown,
  env: Record<string, string | undefined> = process.env,
): string {
  const tokens = extractTokensFromEnvForRedaction(env);
  if (err instanceof StagingGuardError) {
    const payload = JSON.stringify(
      {
        status: 'REFUSED',
        code: err.code,
        message: sanitizeErrorMessage(err.message, tokens),
        ...(err.guidance ? { guidance: sanitizeErrorMessage(err.guidance, tokens) } : {}),
      },
      null,
      2,
    );
    return sanitizeErrorMessage(payload, tokens);
  }
  const rawMessage = err instanceof Error ? err.message : String(err);
  return sanitizeErrorMessage(
    `Staging load test runner aborted unexpectedly: ${rawMessage}`,
    tokens,
  );
}

async function main(): Promise<void> {
  try {
    const report = await runStagingLoadTest();
    const tokens = extractTokensFromEnvForRedaction(process.env);
    console.log(sanitizeErrorMessage(JSON.stringify(report, null, 2), tokens));
    if (report.status !== 'PASS') {
      process.exit(1);
    }
  } catch (err) {
    console.error(formatStagingCliError(err, process.env));
    process.exit(1);
  }
}

if (
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]).endsWith('loadTestStaging.ts')
) {
  void main();
}
