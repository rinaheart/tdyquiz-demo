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

function isArray<T>(val: unknown): val is T[] {
  return Array.isArray(val);
}

/**
 * Encapsulates versioned LocalStorage access for Demo Mode.
 * Automatically seeds missing or corrupted keys without losing valid demo state.
 */
export class MockDemoStore {
  private readonly storage: KeyValueStorage;

  constructor(storage: KeyValueStorage) {
    this.storage = storage;
    this.ensureSeeded();
  }

  public ensureSeeded(): void {
    if (!this.storage.getItem(STORAGE_KEYS.allowlist)) {
      writeStoredJson(this.storage, STORAGE_KEYS.allowlist, clone(SEED_ALLOWLIST));
    }
    if (!this.storage.getItem(STORAGE_KEYS.requests)) {
      writeStoredJson(
        this.storage,
        STORAGE_KEYS.requests,
        clone(SEED_ACCESS_REQUESTS)
      );
    }
    if (!this.storage.getItem(STORAGE_KEYS.attempts)) {
      writeStoredJson(this.storage, STORAGE_KEYS.attempts, clone(SEED_ATTEMPTS));
    }
    if (!this.storage.getItem(STORAGE_KEYS.responses)) {
      writeStoredJson(
        this.storage,
        STORAGE_KEYS.responses,
        clone(SEED_RESPONSES)
      );
    }
    if (!this.storage.getItem(STORAGE_KEYS.history)) {
      writeStoredJson(
        this.storage,
        STORAGE_KEYS.history,
        clone(SEED_HISTORY_RESULTS)
      );
    }
  }

  public resetAll(): void {
    const existingAuth = this.getAuthSession();
    clearAllDemoStorage(this.storage);
    this.ensureSeeded();
    // If a teacher triggered reset, keep teacher logged in so UX doesn't abruptly strand them
    if (existingAuth && existingAuth.email === 'teacher@example.test') {
      writeStoredJson(this.storage, STORAGE_KEYS.auth, existingAuth);
    }
  }

  public getAuthSession(): AuthSession | null {
    return readStoredJson<AuthSession | null>(
      this.storage,
      STORAGE_KEYS.auth,
      null,
      (v): v is AuthSession | null =>
        v === null ||
        (typeof v === 'object' && v !== null && 'email' in v && 'status' in v)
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
      isArray<AllowlistEntry>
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
      isArray<AccessRequest>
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
      isArray<Attempt>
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
      isArray<AttemptResponse>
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
      isArray<AttemptResultPayload>
    );
  }

  public saveHistoryResults(results: AttemptResultPayload[]): void {
    writeStoredJson(this.storage, STORAGE_KEYS.history, results);
  }
}
