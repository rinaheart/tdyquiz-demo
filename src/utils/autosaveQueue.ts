import type { AttemptResponse } from '../types/domain';

export const AUTOSAVE_QUEUE_DB_NAME = 'tdyquiz_autosave_queue';
export const AUTOSAVE_QUEUE_DB_VERSION = 1;
export const AUTOSAVE_QUEUE_STORE_NAME = 'pending_responses';
export const AUTOSAVE_QUEUE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

export interface QueuedResponseRecord {
  key: string;
  userId: string;
  attemptId: string;
  questionId: string;
  selectedOptionId: string | null;
  clientRevision: number;
  queuedAt: number;
}

export interface ReconciledAttemptQueueResult {
  mergedSelections: Record<string, string | null>;
  initialRevisions: Record<string, number>;
  pendingSyncItems: QueuedResponseRecord[];
  staleKeysToRemove: string[];
}

export function buildAutosaveQueueKey(
  userId: string,
  attemptId: string,
  questionId: string,
): string {
  return `${userId}::${attemptId}::${questionId}`;
}

/**
 * Pure reconciliation between server responses and user-scoped offline queued selections.
 * Only applies queued items whose clientRevision strictly exceeds the server revision
 * and have not expired past AUTOSAVE_QUEUE_TTL_MS.
 */
export function reconcileAttemptResponsesWithQueue(
  questionIds: string[],
  serverResponses: Record<string, AttemptResponse | undefined>,
  queuedItems: QueuedResponseRecord[],
  nowMs = Date.now(),
): ReconciledAttemptQueueResult {
  const mergedSelections: Record<string, string | null> = {};
  const initialRevisions: Record<string, number> = {};
  const questionSet = new Set(questionIds);

  for (const questionId of questionIds) {
    const serverResp = serverResponses[questionId];
    mergedSelections[questionId] = serverResp?.selectedOptionId ?? null;
    initialRevisions[questionId] = serverResp?.revision ?? 0;
  }

  const pendingSyncItems: QueuedResponseRecord[] = [];
  const staleKeysToRemove: string[] = [];

  for (const item of queuedItems) {
    const isExpired = nowMs - item.queuedAt > AUTOSAVE_QUEUE_TTL_MS;
    if (isExpired || !questionSet.has(item.questionId)) {
      staleKeysToRemove.push(item.key);
      continue;
    }

    const serverRevision = serverResponses[item.questionId]?.revision ?? 0;
    if (item.clientRevision > serverRevision) {
      mergedSelections[item.questionId] = item.selectedOptionId;
      initialRevisions[item.questionId] = Math.max(
        initialRevisions[item.questionId] ?? 0,
        item.clientRevision,
      );
      pendingSyncItems.push(item);
    } else {
      staleKeysToRemove.push(item.key);
    }
  }

  return {
    mergedSelections,
    initialRevisions,
    pendingSyncItems,
    staleKeysToRemove,
  };
}

function hasIndexedDb(): boolean {
  return typeof indexedDB !== 'undefined';
}

function openQueueDb(): Promise<IDBDatabase | null> {
  if (!hasIndexedDb()) {
    return Promise.resolve(null);
  }

  return new Promise((resolve) => {
    try {
      const request = indexedDB.open(
        AUTOSAVE_QUEUE_DB_NAME,
        AUTOSAVE_QUEUE_DB_VERSION,
      );
      request.onupgradeneeded = () => {
        const db = request.result;
        if (!db.objectStoreNames.contains(AUTOSAVE_QUEUE_STORE_NAME)) {
          const store = db.createObjectStore(AUTOSAVE_QUEUE_STORE_NAME, {
            keyPath: 'key',
          });
          store.createIndex('userId', 'userId', { unique: false });
          store.createIndex('attemptKey', ['userId', 'attemptId'], {
            unique: false,
          });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => resolve(null);
      request.onblocked = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

function readIdbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('IDB request failed'));
  });
}

async function runStoreOp<T>(
  mode: IDBTransactionMode,
  fallback: T,
  fn: (store: IDBObjectStore) => Promise<T>,
): Promise<T> {
  const db = await openQueueDb();
  if (!db) return fallback;

  return new Promise<T>((resolve) => {
    try {
      const tx = db.transaction(AUTOSAVE_QUEUE_STORE_NAME, mode);
      const store = tx.objectStore(AUTOSAVE_QUEUE_STORE_NAME);
      let result: T = fallback;

      tx.onabort = () => {
        db.close();
        resolve(fallback);
      };
      tx.onerror = () => {
        db.close();
        resolve(fallback);
      };
      tx.oncomplete = () => {
        db.close();
        resolve(result);
      };

      fn(store)
        .then((val) => {
          result = val;
        })
        .catch(() => {
          // Transaction completion/onerror will handle fallback
        });
    } catch {
      db.close();
      resolve(fallback);
    }
  });
}

export async function enqueuePendingResponse(input: {
  userId: string;
  attemptId: string;
  questionId: string;
  selectedOptionId: string | null;
  clientRevision: number;
  queuedAt?: number;
}): Promise<void> {
  if (!input.userId || !input.attemptId || !input.questionId) return;
  const record: QueuedResponseRecord = {
    key: buildAutosaveQueueKey(input.userId, input.attemptId, input.questionId),
    userId: input.userId,
    attemptId: input.attemptId,
    questionId: input.questionId,
    selectedOptionId: input.selectedOptionId,
    clientRevision: input.clientRevision,
    queuedAt: input.queuedAt ?? Date.now(),
  };

  await runStoreOp<void>('readwrite', undefined, async (store) => {
    await readIdbRequest(store.put(record));
  });
}

export async function dequeuePendingResponse(
  userId: string,
  attemptId: string,
  questionId: string,
): Promise<void> {
  if (!userId || !attemptId || !questionId) return;
  const key = buildAutosaveQueueKey(userId, attemptId, questionId);
  await runStoreOp<void>('readwrite', undefined, async (store) => {
    await readIdbRequest(store.delete(key));
  });
}

export async function dequeuePendingKeys(keys: string[]): Promise<void> {
  if (keys.length === 0) return;
  await runStoreOp<void>('readwrite', undefined, async (store) => {
    for (const key of keys) {
      store.delete(key);
    }
  });
}

export async function listPendingResponsesForAttempt(
  userId: string,
  attemptId: string,
): Promise<QueuedResponseRecord[]> {
  if (!userId || !attemptId) return [];
  return runStoreOp<QueuedResponseRecord[]>('readonly', [], async (store) => {
    const index = store.index('attemptKey');
    return readIdbRequest(
      index.getAll([userId, attemptId]) as IDBRequest<QueuedResponseRecord[]>,
    );
  });
}

export async function clearAttemptPendingResponses(
  userId: string,
  attemptId: string,
): Promise<void> {
  const items = await listPendingResponsesForAttempt(userId, attemptId);
  if (items.length === 0) return;
  await dequeuePendingKeys(items.map((item) => item.key));
}

export async function clearUserPendingResponses(userId: string): Promise<void> {
  if (!userId) return;
  const items = await runStoreOp<QueuedResponseRecord[]>(
    'readonly',
    [],
    async (store) => {
      const index = store.index('userId');
      return readIdbRequest(
        index.getAll(userId) as IDBRequest<QueuedResponseRecord[]>,
      );
    },
  );
  if (items.length === 0) return;
  await dequeuePendingKeys(items.map((item) => item.key));
}

export async function purgeStalePendingResponses(
  nowMs = Date.now(),
): Promise<number> {
  const allItems = await runStoreOp<QueuedResponseRecord[]>(
    'readonly',
    [],
    async (store) =>
      readIdbRequest(store.getAll() as IDBRequest<QueuedResponseRecord[]>),
  );
  const expiredKeys = allItems
    .filter((item) => nowMs - item.queuedAt > AUTOSAVE_QUEUE_TTL_MS)
    .map((item) => item.key);
  if (expiredKeys.length > 0) {
    await dequeuePendingKeys(expiredKeys);
  }
  return expiredKeys.length;
}
