import assert from 'node:assert/strict';
import test from 'node:test';
import type { SaveResponseInput, SaveResponseResult } from '../../src/types/domain';
import {
  AutosaveCoordinator,
  DEFAULT_AUTOSAVE_DEBOUNCE_MS,
  type AutosaveSnapshot,
} from '../../src/utils/autosave';

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

test('AutosaveCoordinator debounces rapid selections and persists latest revision', async () => {
  const received: SaveResponseInput[] = [];

  const coordinator = new AutosaveCoordinator({
    attemptId: 'att-1',
    debounceMs: 25,
    saveFn: async (input): Promise<SaveResponseResult> => {
      received.push(input);
      return {
        applied: true,
        stale: false,
        response: {
          attemptId: input.attemptId,
          questionId: input.questionId,
          selectedOptionId: input.selectedOptionId,
          revision: input.clientRevision,
          savedAt: new Date().toISOString(),
        },
      };
    },
  });

  coordinator.scheduleSave('q-1', 'a');
  coordinator.scheduleSave('q-1', 'b');
  const rev3 = coordinator.scheduleSave('q-1', 'c');
  assert.equal(rev3, 3);
  assert.equal(coordinator.getSnapshot().status, 'saving');

  await delay(60);

  assert.equal(received.length, 1);
  assert.equal(received[0].selectedOptionId, 'c');
  assert.equal(received[0].clientRevision, 3);
  assert.equal(coordinator.getSnapshot().status, 'saved');
  assert.equal(coordinator.hasUnsavedChanges(), false);

  coordinator.dispose();
});

test('AutosaveCoordinator retains failed writes, blocks flushAll/submit, and recovers on retry', async () => {
  let shouldFail = true;
  const persisted = new Map<string, { optionId: string | null; revision: number }>();

  const coordinator = new AutosaveCoordinator({
    attemptId: 'att-2',
    debounceMs: 15,
    saveFn: async (input): Promise<SaveResponseResult> => {
      if (shouldFail) {
        throw new Error('LocalStorage tạm thời không khả dụng');
      }
      persisted.set(input.questionId, {
        optionId: input.selectedOptionId,
        revision: input.clientRevision,
      });
      return {
        applied: true,
        stale: false,
        response: {
          attemptId: input.attemptId,
          questionId: input.questionId,
          selectedOptionId: input.selectedOptionId,
          revision: input.clientRevision,
          savedAt: new Date().toISOString(),
        },
      };
    },
  });

  coordinator.scheduleSave('q-1', 'b');
  await delay(40);

  const errorSnap = coordinator.getSnapshot();
  assert.equal(errorSnap.status, 'error');
  assert.deepEqual(errorSnap.failedQuestionIds, ['q-1']);
  assert.match(errorSnap.errorMessage ?? '', /LocalStorage/);
  assert.equal(coordinator.hasUnsavedChanges(), true);

  // Attempting to flush before submit while storage is still failing MUST fail -> blocks submit
  const blockedFlush = await coordinator.flushAll();
  assert.equal(blockedFlush.ok, false);
  assert.deepEqual(blockedFlush.failedQuestionIds, ['q-1']);
  assert.equal(persisted.size, 0);

  // Storage recovers -> retry flush succeeds and persists latest answer
  shouldFail = false;
  const recoveredFlush = await coordinator.flushAll();
  assert.equal(recoveredFlush.ok, true);
  assert.deepEqual(recoveredFlush.failedQuestionIds, []);
  assert.equal(coordinator.getSnapshot().status, 'saved');
  assert.deepEqual(persisted.get('q-1'), { optionId: 'b', revision: 1 });

  coordinator.dispose();
});

test('AutosaveCoordinator protects against in-flight race conditions when user changes answer mid-save', async () => {
  const snapshots: AutosaveSnapshot[] = [];
  const persisted = new Map<string, string | null>();
  let releaseFirstSave!: () => void;
  let callCount = 0;

  const coordinator = new AutosaveCoordinator({
    attemptId: 'att-race',
    debounceMs: 10,
    onStateChange: (snap) => snapshots.push(snap),
    saveFn: async (input): Promise<SaveResponseResult> => {
      callCount += 1;
      if (callCount === 1) {
        await new Promise<void>((resolve) => {
          releaseFirstSave = resolve;
        });
      }
      persisted.set(input.questionId, input.selectedOptionId);
      return {
        applied: true,
        stale: false,
        response: {
          attemptId: input.attemptId,
          questionId: input.questionId,
          selectedOptionId: input.selectedOptionId,
          revision: input.clientRevision,
          savedAt: new Date().toISOString(),
        },
      };
    },
  });

  // First selection fires save #1 after 10ms and blocks in-flight
  coordinator.scheduleSave('q-1', 'a');
  await delay(25);
  assert.equal(callCount, 1);

  // While save #1 is still in-flight, user changes answer to 'd'
  coordinator.scheduleSave('q-1', 'd');

  // Release slow save #1; coordinator MUST NOT report 'saved' because rev 2 is pending
  releaseFirstSave();
  await delay(5);
  const midSnap = coordinator.getSnapshot();
  assert.notEqual(midSnap.status, 'saved');

  // Flush before submit ensures rev 2 ('d') finishes saving cleanly
  const flushResult = await coordinator.flushAll();
  assert.equal(flushResult.ok, true);
  assert.equal(persisted.get('q-1'), 'd');
  assert.equal(coordinator.getSnapshot().status, 'saved');
  assert.ok(snapshots.length > 0);

  coordinator.dispose();
});

test('AutosaveCoordinator defaults to 2000ms debounce to minimize D1 writes while flushAll saves immediately', async () => {
  assert.equal(DEFAULT_AUTOSAVE_DEBOUNCE_MS, 2000);

  const received: SaveResponseInput[] = [];
  const coordinator = new AutosaveCoordinator({
    attemptId: 'att-default-debounce',
    saveFn: async (input): Promise<SaveResponseResult> => {
      received.push(input);
      return {
        applied: true,
        stale: false,
        response: {
          attemptId: input.attemptId,
          questionId: input.questionId,
          selectedOptionId: input.selectedOptionId,
          revision: input.clientRevision,
          savedAt: new Date().toISOString(),
        },
      };
    },
  });

  // Rapidly changing options on the same question stays debounced well beyond the old 350ms window
  coordinator.scheduleSave('q-1', 'a');
  coordinator.scheduleSave('q-1', 'b');
  coordinator.scheduleSave('q-1', 'c');

  await delay(60);
  assert.equal(received.length, 0, 'Rapid changes must not flush before the 2000ms debounce window');
  assert.equal(coordinator.hasUnsavedChanges(), true);

  // Explicit flushAll (e.g. before submit or visibility hidden) persists the latest revision immediately
  const flushResult = await coordinator.flushAll();
  assert.equal(flushResult.ok, true);
  assert.equal(received.length, 1);
  assert.equal(received[0].selectedOptionId, 'c');
  assert.equal(received[0].clientRevision, 3);
  assert.equal(coordinator.hasUnsavedChanges(), false);

  coordinator.dispose();
});

test('AutosaveCoordinator.flushQuestion flushes only the navigated-away question without extra writes', async () => {
  const received: SaveResponseInput[] = [];
  const coordinator = new AutosaveCoordinator({
    attemptId: 'att-nav',
    debounceMs: 2000,
    saveFn: async (input): Promise<SaveResponseResult> => {
      received.push(input);
      return {
        applied: true,
        stale: false,
        response: {
          attemptId: input.attemptId,
          questionId: input.questionId,
          selectedOptionId: input.selectedOptionId,
          revision: input.clientRevision,
          savedAt: new Date().toISOString(),
        },
      };
    },
  });

  // User clicks rapidly on q-1 then moves to q-2
  coordinator.scheduleSave('q-1', 'a');
  coordinator.scheduleSave('q-1', 'd');
  coordinator.scheduleSave('q-2', 'b');

  const ok = await coordinator.flushQuestion('q-1');
  assert.equal(ok, true);
  assert.equal(received.length, 1);
  assert.equal(received[0].questionId, 'q-1');
  assert.equal(received[0].selectedOptionId, 'd');
  assert.equal(received[0].clientRevision, 2);

  // Navigating away from an already-clean question issues 0 extra writes
  const noopOk = await coordinator.flushQuestion('q-1');
  assert.equal(noopOk, true);
  assert.equal(received.length, 1);

  // q-2 remains pending until flushed
  assert.equal(coordinator.hasUnsavedChanges(), true);
  await coordinator.flushAll();
  assert.equal(received.length, 2);
  assert.equal(received[1].questionId, 'q-2');

  coordinator.dispose();
});

test('AutosaveCoordinator.flushAndDispose persists pending writes on unmount and blocks new writes', async () => {
  const received: SaveResponseInput[] = [];
  let emitAfterDispose = 0;
  let disposedPhase = false;

  const coordinator = new AutosaveCoordinator({
    attemptId: 'att-unmount',
    debounceMs: 2000,
    onStateChange: () => {
      if (disposedPhase) emitAfterDispose += 1;
    },
    saveFn: async (input): Promise<SaveResponseResult> => {
      received.push(input);
      return {
        applied: true,
        stale: false,
        response: {
          attemptId: input.attemptId,
          questionId: input.questionId,
          selectedOptionId: input.selectedOptionId,
          revision: input.clientRevision,
          savedAt: new Date().toISOString(),
        },
      };
    },
  });

  coordinator.scheduleSave('q-9', 'c');
  disposedPhase = true;
  const res = await coordinator.flushAndDispose();

  assert.equal(res.ok, true);
  assert.equal(received.length, 1);
  assert.equal(received[0].questionId, 'q-9');
  assert.equal(received[0].selectedOptionId, 'c');
  assert.equal(emitAfterDispose, 0);

  // Subsequent scheduleSave after flushAndDispose is ignored
  coordinator.scheduleSave('q-10', 'a');
  assert.equal(coordinator.hasUnsavedChanges(), false);
});
