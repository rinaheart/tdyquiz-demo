export const STORAGE_KEYS = {
  auth: 'tdyquiz:demo:v1:auth',
  allowlist: 'tdyquiz:demo:v1:allowlist',
  requests: 'tdyquiz:demo:v1:requests',
  attempts: 'tdyquiz:demo:v1:attempts',
  responses: 'tdyquiz:demo:v1:responses',
  history: 'tdyquiz:demo:v1:history',
} as const;

export type StorageKeyName = keyof typeof STORAGE_KEYS;

export interface KeyValueStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

/**
 * In-memory storage fallback for Node unit tests or restricted browser environments.
 */
export function createMemoryStorage(): KeyValueStorage {
  const store = new Map<string, string>();
  return {
    getItem(key: string): string | null {
      return store.has(key) ? store.get(key)! : null;
    },
    setItem(key: string, value: string): void {
      store.set(key, value);
    },
    removeItem(key: string): void {
      store.delete(key);
    },
  };
}

export function getBrowserStorage(): KeyValueStorage {
  if (typeof window !== 'undefined' && typeof window.localStorage !== 'undefined') {
    return window.localStorage;
  }
  return createMemoryStorage();
}

/**
 * Safely reads and validates JSON from storage; returns fallback if missing or corrupted.
 */
export function readStoredJson<T>(
  storage: KeyValueStorage,
  key: string,
  fallback: T,
  validator?: (value: unknown) => value is T
): T {
  try {
    const raw = storage.getItem(key);
    if (!raw) {
      return fallback;
    }
    const parsed: unknown = JSON.parse(raw);
    if (validator && !validator(parsed)) {
      return fallback;
    }
    return parsed as T;
  } catch {
    return fallback;
  }
}

export function writeStoredJson<T>(
  storage: KeyValueStorage,
  key: string,
  value: T
): void {
  storage.setItem(key, JSON.stringify(value));
}

export function clearAllDemoStorage(storage: KeyValueStorage): void {
  for (const key of Object.values(STORAGE_KEYS)) {
    storage.removeItem(key);
  }
}
