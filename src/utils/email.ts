import type {
  AccessRequest,
  AllowlistEntry,
  AuthResolutionStatus,
  BulkEmailParseResult,
} from '../types/domain';

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/**
 * Normalizes an email address by trimming surrounding whitespace and converting to lowercase.
 */
export function normalizeEmail(rawEmail: string): string {
  return rawEmail.trim().toLowerCase();
}

/**
 * Validates whether a normalized or raw string is a well-formed email address.
 * Accepts both @gmail.com and Google Workspace / custom domain emails.
 */
export function isValidEmail(rawEmail: string): boolean {
  const normalized = normalizeEmail(rawEmail);
  return EMAIL_PATTERN.test(normalized);
}

/**
 * Checks whether an email already exists in an allowlist (case- and whitespace-insensitive).
 */
export function hasDuplicateEmail(
  entries: Pick<AllowlistEntry, 'id' | 'email'>[],
  candidateEmail: string,
  excludeId?: string
): boolean {
  const normalized = normalizeEmail(candidateEmail);
  return entries.some(
    (entry) =>
      entry.id !== excludeId && normalizeEmail(entry.email) === normalized
  );
}

/**
 * Resolves a user's access status from the allowlist and pending access requests.
 * Role and accessStatus are kept separate; allowlist takes precedence over request records.
 */
export function resolveAccessStatus(
  rawEmail: string,
  allowlist: AllowlistEntry[],
  requests: AccessRequest[]
): AuthResolutionStatus {
  const normalized = normalizeEmail(rawEmail);
  const allowlistEntry = allowlist.find(
    (entry) => normalizeEmail(entry.email) === normalized
  );

  if (allowlistEntry) {
    return allowlistEntry.status;
  }

  const pendingRequest = requests.find(
    (req) => normalizeEmail(req.email) === normalized && req.status === 'pending'
  );

  if (pendingRequest) {
    return 'pending';
  }

  return 'unregistered';
}

/**
 * Parses multi-line bulk email input (one email per line, also tolerating trailing commas/semicolons),
 * normalizes emails, and classifies valid, duplicate, and invalid entries.
 */
export function parseBulkEmails(
  rawText: string,
  existingAllowlist: Pick<AllowlistEntry, 'email'>[]
): BulkEmailParseResult {
  const existingSet = new Set(
    existingAllowlist.map((entry) => normalizeEmail(entry.email))
  );
  const seenInInput = new Set<string>();

  const validEmails: string[] = [];
  const duplicateInInput: string[] = [];
  const duplicateInAllowlist: string[] = [];
  const invalidLines: string[] = [];

  const lines = rawText
    .split(/\r?\n/)
    .map((line) => line.replace(/[,;]+$/g, '').trim())
    .filter((line) => line.length > 0);

  for (const line of lines) {
    const normalized = normalizeEmail(line);

    if (!isValidEmail(normalized)) {
      invalidLines.push(line);
      continue;
    }

    if (seenInInput.has(normalized)) {
      duplicateInInput.push(normalized);
      continue;
    }
    seenInInput.add(normalized);

    if (existingSet.has(normalized)) {
      duplicateInAllowlist.push(normalized);
      continue;
    }

    validEmails.push(normalized);
  }

  return {
    validEmails,
    duplicateInInput,
    duplicateInAllowlist,
    invalidLines,
  };
}
