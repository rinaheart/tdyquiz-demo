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

export class StoragePersistenceError extends Error {
  public readonly code: 'QUOTA_EXCEEDED' | 'STORAGE_UNAVAILABLE' | 'WRITE_FAILED';

  constructor(
    message: string,
    code: 'QUOTA_EXCEEDED' | 'STORAGE_UNAVAILABLE' | 'WRITE_FAILED'
  ) {
    super(message);
    this.name = 'StoragePersistenceError';
    this.code = code;
  }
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

let cachedFallbackStorage: KeyValueStorage | null = null;

/**
 * Safely resolves browser LocalStorage; falls back to in-memory storage if LocalStorage
 * is unavailable or throws SecurityError (e.g. restricted iframe / private mode).
 */
export function getBrowserStorage(): KeyValueStorage {
  try {
    if (
      typeof window !== 'undefined' &&
      typeof window.localStorage !== 'undefined'
    ) {
      const probeKey = '__tdyquiz_storage_probe__';
      window.localStorage.setItem(probeKey, '1');
      window.localStorage.removeItem(probeKey);
      return window.localStorage;
    }
  } catch {
    // Fall through to in-memory storage fallback
  }

  if (!cachedFallbackStorage) {
    cachedFallbackStorage = createMemoryStorage();
  }
  return cachedFallbackStorage;
}

/**
 * Safely reads and validates JSON from storage; returns fallback if missing, corrupted, or malformed.
 * Never wipes unrelated keys when one key is corrupted.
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

function isQuotaError(err: unknown): boolean {
  if (!(err instanceof Error)) {
    return false;
  }
  return (
    err.name === 'QuotaExceededError' ||
    err.name === 'NS_ERROR_DOM_QUOTA_REACHED' ||
    /quota/i.test(err.message)
  );
}

/**
 * Persists JSON to storage with explicit Vietnamese error reporting when storage fails or exceeds quota.
 */
export function writeStoredJson<T>(
  storage: KeyValueStorage,
  key: string,
  value: T
): void {
  try {
    storage.setItem(key, JSON.stringify(value));
  } catch (err) {
    if (isQuotaError(err)) {
      throw new StoragePersistenceError(
        'Bộ nhớ trình duyệt (LocalStorage) đã đầy, không thể lưu thay đổi. Hãy xóa bớt dữ liệu hoặc dùng Reset Demo Data.',
        'QUOTA_EXCEEDED'
      );
    }
    throw new StoragePersistenceError(
      'Không thể lưu dữ liệu vào trình duyệt. Vui lòng kiểm tra quyền lưu trữ của trình duyệt và thử lại.',
      'WRITE_FAILED'
    );
  }
}

export function clearAllDemoStorage(storage: KeyValueStorage): void {
  for (const key of Object.values(STORAGE_KEYS)) {
    try {
      storage.removeItem(key);
    } catch {
      // Ignore removal error on individual key so remaining keys still clear
    }
  }
}
