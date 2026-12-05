import assert from 'node:assert/strict';
import test from 'node:test';
import type { AttemptResponse } from '../../src/types/domain';
import {
  AUTOSAVE_QUEUE_TTL_MS,
  buildAutosaveQueueKey,
  reconcileAttemptResponsesWithQueue,
  type QueuedResponseRecord,
} from '../../src/utils/autosaveQueue';

test('buildAutosaveQueueKey isolates pending entries strictly by userId, attemptId, and questionId', () => {
  const keyA = buildAutosaveQueueKey('user-1', 'att-1', 'q-1');
  const keyB = buildAutosaveQueueKey('user-2', 'att-1', 'q-1');
  assert.notEqual(keyA, keyB);
  assert.equal(keyA, 'user-1::att-1::q-1');
});

test('reconcileAttemptResponsesWithQueue prefers newer offline clientRevision over older server revision', () => {
  const now = 1_750_000_000_000;
  const serverResponses: Record<string, AttemptResponse | undefined> = {
    'q-1': {
      attemptId: 'att-1',
      questionId: 'q-1',
      selectedOptionId: 'A',
      revision: 2,
      savedAt: '2026-12-05T00:00:00Z',
    },
    'q-2': {
      attemptId: 'att-1',
      questionId: 'q-2',
      selectedOptionId: 'C',
      revision: 4,
      savedAt: '2026-12-05T00:00:00Z',
    },
  };

  const queuedItems: QueuedResponseRecord[] = [
    {
      key: buildAutosaveQueueKey('u-1', 'att-1', 'q-1'),
      userId: 'u-1',
      attemptId: 'att-1',
      questionId: 'q-1',
      selectedOptionId: 'D',
      clientRevision: 3, // newer than server revision 2
      queuedAt: now - 5_000,
    },
    {
      key: buildAutosaveQueueKey('u-1', 'att-1', 'q-2'),
      userId: 'u-1',
      attemptId: 'att-1',
      questionId: 'q-2',
      selectedOptionId: 'B',
      clientRevision: 4, // equal to server revision 4 -> already saved
      queuedAt: now - 5_000,
    },
  ];

  const reconciled = reconcileAttemptResponsesWithQueue(
    ['q-1', 'q-2', 'q-3'],
    serverResponses,
    queuedItems,
    now,
  );

  assert.equal(reconciled.mergedSelections['q-1'], 'D');
  assert.equal(reconciled.mergedSelections['q-2'], 'C');
  assert.equal(reconciled.mergedSelections['q-3'], null);
  assert.equal(reconciled.initialRevisions['q-1'], 3);
  assert.equal(reconciled.initialRevisions['q-2'], 4);
  assert.equal(reconciled.pendingSyncItems.length, 1);
  assert.equal(reconciled.pendingSyncItems[0]?.questionId, 'q-1');
  assert.deepEqual(reconciled.staleKeysToRemove, [
    buildAutosaveQueueKey('u-1', 'att-1', 'q-2'),
  ]);
});

test('reconcileAttemptResponsesWithQueue drops expired TTL (>7d) and unknown question records without storing answer keys', () => {
  const now = 1_750_000_000_000;
  const expiredKey = buildAutosaveQueueKey('u-1', 'att-1', 'q-1');
  const unknownKey = buildAutosaveQueueKey('u-1', 'att-1', 'q-unknown');

  const queuedItems: QueuedResponseRecord[] = [
    {
      key: expiredKey,
      userId: 'u-1',
      attemptId: 'att-1',
      questionId: 'q-1',
      selectedOptionId: 'B',
      clientRevision: 5,
      queuedAt: now - AUTOSAVE_QUEUE_TTL_MS - 1,
    },
    {
      key: unknownKey,
      userId: 'u-1',
      attemptId: 'att-1',
      questionId: 'q-unknown',
      selectedOptionId: 'A',
      clientRevision: 1,
      queuedAt: now - 1000,
    },
  ];

  const reconciled = reconcileAttemptResponsesWithQueue(
    ['q-1'],
    {},
    queuedItems,
    now,
  );

  assert.equal(reconciled.mergedSelections['q-1'], null);
  assert.equal(reconciled.pendingSyncItems.length, 0);
  assert.deepEqual(reconciled.staleKeysToRemove, [expiredKey, unknownKey]);
  assert.equal('correctOptionId' in queuedItems[0], false);
  assert.equal('score' in queuedItems[0], false);
});
