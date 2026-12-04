import { SEED_ALLOWLIST, SEED_ACCESS_REQUESTS } from '../../data/seed/allowlist';
import {
  SEED_ATTEMPTS,
  SEED_HISTORY_RESULTS,
  SEED_RESPONSES,
} from '../../data/seed/attempts';
import type {
  AccessRequest,
  AllowlistEntry,
  Attempt,
  AttemptResponse,
  AttemptResultPayload,
  AuthSession,
} from '../../types/domain';
import {
  STORAGE_KEYS,
  clearAllDemoStorage,
  readStoredJson,
  writeStoredJson,
  type KeyValueStorage,
} from '../../utils/persistence';

function clone<T>(value: T): T {
  return JSON.parse(JSON.stringify(value)) as T;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isValidAccessStatus(value: unknown): boolean {
  return value === 'pending' || value === 'active' || value === 'blocked';
}

function isAllowlistArray(val: unknown): val is AllowlistEntry[] {
  if (!Array.isArray(val)) return false;
  return val.every(
    (item) =>
      isRecord(item) &&
      typeof item.id === 'string' &&
      typeof item.email === 'string' &&
      typeof item.displayName === 'string' &&
      typeof item.classId === 'string' &&
      (item.role === 'teacher' || item.role === 'owner' || item.role === 'student') &&
      isValidAccessStatus(item.status)
  );
}

function isAccessRequestArray(val: unknown): val is AccessRequest[] {
  if (!Array.isArray(val)) return false;
  return val.every(
    (item) =>
      isRecord(item) &&
      typeof item.id === 'string' &&
      typeof item.email === 'string' &&
      typeof item.displayName === 'string' &&
      typeof item.requestedClassId === 'string' &&
      (item.status === 'pending' ||
        item.status === 'approved' ||
        item.status === 'rejected')
  );
}

function isAttemptArray(val: unknown): val is Attempt[] {
  if (!Array.isArray(val)) return false;
  return val.every(
    (item) =>
      isRecord(item) &&
      typeof item.id === 'string' &&
      typeof item.userId === 'string' &&
      typeof item.topicId === 'string' &&
      Array.isArray(item.questionIds) &&
      isRecord(item.optionOrders) &&
      Array.isArray(item.flaggedQuestionIds) &&
      isRecord(item.config) &&
      (item.status === 'in_progress' || item.status === 'submitted')
  );
}

function isAttemptResponseArray(val: unknown): val is AttemptResponse[] {
  if (!Array.isArray(val)) return false;
  return val.every(
    (item) =>
      isRecord(item) &&
      typeof item.attemptId === 'string' &&
      typeof item.questionId === 'string' &&
      (item.selectedOptionId === null ||
        typeof item.selectedOptionId === 'string') &&
      typeof item.revision === 'number' &&
      Number.isInteger(item.revision) &&
      item.revision >= 1
  );
}

function isAttemptResultArray(val: unknown): val is AttemptResultPayload[] {
  if (!Array.isArray(val)) return false;
  return val.every(
    (item) =>
      isRecord(item) &&
      typeof item.attemptId === 'string' &&
      typeof item.userId === 'string' &&
      typeof item.topicId === 'string' &&
      typeof item.totalQuestions === 'number' &&
      typeof item.correctCount === 'number' &&
      typeof item.scorePercent === 'number' &&
      typeof item.passed === 'boolean' &&
      Array.isArray(item.items)
  );
}

function isAuthSessionOrNull(val: unknown): val is AuthSession | null {
  if (val === null) return true;
  return (
    isRecord(val) &&
    typeof val.email === 'string' &&
    (val.status === 'active' ||
      val.status === 'pending' ||
      val.status === 'blocked' ||
      val.status === 'unregistered' ||
      val.status === 'owner_bootstrap_required')
  );
}

/**
 * Encapsulates versioned LocalStorage access for Demo Mode.
 * Validates each key independently so corruption in one key never destroys valid data in other keys.
 */
export class MockDemoStore {
  private readonly storage: KeyValueStorage;

  constructor(storage: KeyValueStorage) {
    this.storage = storage;
    this.ensureSeeded();
  }

  private safeGetRaw(key: string): string | null {
    try {
      return this.storage.getItem(key);
    } catch {
      return null;
    }
  }

  private safeSeedKey<T>(key: string, seedValue: T): void {
    if (this.safeGetRaw(key) !== null) {
      return;
    }
    try {
      writeStoredJson(this.storage, key, clone(seedValue));
    } catch {
      // Do not crash app initialization if browser storage is temporarily full/restricted;
      // getters will still return valid fallback data and explicit writes will surface errors.
    }
  }

  public ensureSeeded(): void {
    this.safeSeedKey(STORAGE_KEYS.allowlist, SEED_ALLOWLIST);
    this.safeSeedKey(STORAGE_KEYS.requests, SEED_ACCESS_REQUESTS);
    this.safeSeedKey(STORAGE_KEYS.attempts, SEED_ATTEMPTS);
    this.safeSeedKey(STORAGE_KEYS.responses, SEED_RESPONSES);
    this.safeSeedKey(STORAGE_KEYS.history, SEED_HISTORY_RESULTS);
  }

  public resetAll(): void {
    const existingAuth = this.getAuthSession();
    clearAllDemoStorage(this.storage);
    writeStoredJson(this.storage, STORAGE_KEYS.allowlist, clone(SEED_ALLOWLIST));
    writeStoredJson(
      this.storage,
      STORAGE_KEYS.requests,
      clone(SEED_ACCESS_REQUESTS)
    );
    writeStoredJson(this.storage, STORAGE_KEYS.attempts, clone(SEED_ATTEMPTS));
    writeStoredJson(this.storage, STORAGE_KEYS.responses, clone(SEED_RESPONSES));
    writeStoredJson(
      this.storage,
      STORAGE_KEYS.history,
      clone(SEED_HISTORY_RESULTS)
    );

    if (existingAuth && existingAuth.email === 'teacher@example.test') {
      writeStoredJson(this.storage, STORAGE_KEYS.auth, existingAuth);
    }
  }

  public getAuthSession(): AuthSession | null {
    return readStoredJson<AuthSession | null>(
      this.storage,
      STORAGE_KEYS.auth,
      null,
      isAuthSessionOrNull
    );
  }

  public setAuthSession(session: AuthSession | null): void {
    if (session === null) {
      this.storage.removeItem(STORAGE_KEYS.auth);
      return;
    }
    writeStoredJson(this.storage, STORAGE_KEYS.auth, session);
  }

  public getAllowlist(): AllowlistEntry[] {
    return readStoredJson<AllowlistEntry[]>(
      this.storage,
      STORAGE_KEYS.allowlist,
      clone(SEED_ALLOWLIST),
      isAllowlistArray
    );
  }

  public saveAllowlist(entries: AllowlistEntry[]): void {
    writeStoredJson(this.storage, STORAGE_KEYS.allowlist, entries);
  }

  public getRequests(): AccessRequest[] {
    return readStoredJson<AccessRequest[]>(
      this.storage,
      STORAGE_KEYS.requests,
      clone(SEED_ACCESS_REQUESTS),
      isAccessRequestArray
    );
  }

  public saveRequests(requests: AccessRequest[]): void {
    writeStoredJson(this.storage, STORAGE_KEYS.requests, requests);
  }

  public getAttempts(): Attempt[] {
    return readStoredJson<Attempt[]>(
      this.storage,
      STORAGE_KEYS.attempts,
      clone(SEED_ATTEMPTS),
      isAttemptArray
    );
  }

  public saveAttempts(attempts: Attempt[]): void {
    writeStoredJson(this.storage, STORAGE_KEYS.attempts, attempts);
  }

  public getResponses(): AttemptResponse[] {
    return readStoredJson<AttemptResponse[]>(
      this.storage,
      STORAGE_KEYS.responses,
      clone(SEED_RESPONSES),
      isAttemptResponseArray
    );
  }

  public saveResponses(responses: AttemptResponse[]): void {
    writeStoredJson(this.storage, STORAGE_KEYS.responses, responses);
  }

  public getHistoryResults(): AttemptResultPayload[] {
    return readStoredJson<AttemptResultPayload[]>(
      this.storage,
      STORAGE_KEYS.history,
      clone(SEED_HISTORY_RESULTS),
      isAttemptResultArray
    );
  }

  public saveHistoryResults(results: AttemptResultPayload[]): void {
    writeStoredJson(this.storage, STORAGE_KEYS.history, results);
  }
}
