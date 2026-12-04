import assert from 'node:assert/strict';
import test from 'node:test';
import { createServices } from '../../src/services/serviceFactory';
import { createMemoryStorage } from '../../src/utils/persistence';

function createTestEnv() {
  const storage = createMemoryStorage();
  let seed = 12345;
  const rng = () => {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 0xffffffff;
  };
  return {
    storage,
    ...createServices({ storage, rng }),
  };
}

test('10. Attempt resume across reload & submit idempotency work end-to-end', async () => {
  const env = createTestEnv();

  await env.authService.signInDemo('sv01@example.test');
  const started = await env.dataService.startAttempt({
    topicId: 'topic-cell-bio',
  });

  assert.equal(started.questions.length, 10);
  const firstQ = started.questions[0];

  await env.dataService.saveResponse({
    attemptId: started.attempt.id,
    questionId: firstQ.id,
    selectedOptionId: firstQ.options[1].id,
    clientRevision: 1,
  });

  // Simulate full browser reload by creating brand new service instances on same storage
  const reloaded = createServices({ storage: env.storage });
  const resumed = await reloaded.dataService.getAttempt(started.attempt.id);

  assert.equal(resumed.attempt.id, started.attempt.id);
  assert.deepEqual(
    resumed.questions.map((q) => q.id),
    started.questions.map((q) => q.id)
  );
  assert.deepEqual(
    resumed.questions[0].options.map((o) => o.id),
    started.questions[0].options.map((o) => o.id)
  );
  assert.equal(
    resumed.responses[firstQ.id]?.selectedOptionId,
    firstQ.options[1].id
  );

  // Starting the same topic while an attempt is in progress must resume, not create a duplicate
  const resumedViaStart = await reloaded.dataService.startAttempt({
    topicId: 'topic-cell-bio',
  });
  assert.equal(resumedViaStart.attempt.id, started.attempt.id);

  // Submit multiple times -> idempotent result, no duplicate history rows
  const firstSubmit = await reloaded.dataService.submitAttempt(started.attempt.id);
  const secondSubmit = await reloaded.dataService.submitAttempt(started.attempt.id);

  assert.deepEqual(secondSubmit, firstSubmit);

  // Cannot edit after submission
  await assert.rejects(
    () =>
      reloaded.dataService.saveResponse({
        attemptId: started.attempt.id,
        questionId: firstQ.id,
        selectedOptionId: firstQ.options[0].id,
        clientRevision: 2,
      }),
    /đã nộp/
  );
});

test('Data isolation prevents SV02 from viewing SV01 attempts or teacher endpoints', async () => {
  const env = createTestEnv();

  await env.authService.signInDemo('sv01@example.test');
  const sv01History = await env.dataService.listMyAttempts();
  assert.ok(sv01History.some((r) => r.attemptId === 'att-seed-sv01-01'));
  assert.ok(!sv01History.some((r) => r.attemptId === 'att-seed-sv02-01'));

  await env.authService.signOut();
  await env.authService.signInDemo('sv02@example.test');
  const sv02History = await env.dataService.listMyAttempts();
  assert.ok(sv02History.some((r) => r.attemptId === 'att-seed-sv02-01'));
  assert.ok(!sv02History.some((r) => r.attemptId === 'att-seed-sv01-01'));

  await assert.rejects(
    () => env.dataService.getAttemptResult('att-seed-sv01-01'),
    /không có quyền/
  );
  await assert.rejects(() => env.dataService.listAllowlist(), /giảng viên/);
});

test('Unregistered student request -> Teacher approval -> Student active flow', async () => {
  const env = createTestEnv();

  const initialSession = await env.authService.signInDemo('newstudent@example.test');
  assert.equal(initialSession.status, 'unregistered');

  await env.dataService.submitAccessRequest({
    email: 'newstudent@example.test',
    displayName: 'Nguyễn Minh Khôi',
    studentCode: 'YK24099',
    requestedClassId: 'cls-yk24a',
  });

  const pendingSession = await env.authService.refreshSession();
  assert.equal(pendingSession?.status, 'pending');

  // Blocked account cannot access catalog
  await env.authService.signInDemo('sv04@example.test');
  await assert.rejects(() => env.dataService.listCatalog(), /khóa/);

  // Teacher approves request
  await env.authService.signInDemo('teacher@example.test');
  const pending = await env.dataService.listPendingRequests();
  const targetReq = pending.find((r) => r.email === 'newstudent@example.test');
  assert.ok(targetReq);

  await env.dataService.approveRequest(targetReq.id, 'cls-yk24a');

  // Student logs back in and is now active
  const approvedSession = await env.authService.signInDemo('newstudent@example.test');
  assert.equal(approvedSession.status, 'active');
  assert.equal(approvedSession.user?.role, 'student');

  const catalog = await env.dataService.listCatalog();
  assert.ok(catalog.length >= 2);
});
