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

test('saveResponse and toggleFlagQuestion reject invalid questionId, optionId, clientRevision, and foreign attempts', async () => {
  const env = createTestEnv();

  await env.authService.signInDemo('sv01@example.test');
  const started = await env.dataService.startAttempt({ topicId: 'topic-cell-bio' });
  const validQ = started.questions[0];

  // Invalid optionId not in question options
  await assert.rejects(
    () =>
      env.dataService.saveResponse({
        attemptId: started.attempt.id,
        questionId: validQ.id,
        selectedOptionId: 'option-does-not-exist',
        clientRevision: 1,
      }),
    /không thuộc câu hỏi/
  );

  // Invalid questionId not in attempt
  await assert.rejects(
    () =>
      env.dataService.saveResponse({
        attemptId: started.attempt.id,
        questionId: 'q-not-in-this-attempt',
        selectedOptionId: 'a',
        clientRevision: 1,
      }),
    /không thuộc bài làm/
  );

  // Invalid clientRevision
  await assert.rejects(
    () =>
      env.dataService.saveResponse({
        attemptId: started.attempt.id,
        questionId: validQ.id,
        selectedOptionId: validQ.options[0].id,
        clientRevision: 0,
      }),
    /revision/i
  );

  // Invalid questionId on toggleFlagQuestion
  await assert.rejects(
    () => env.dataService.toggleFlagQuestion(started.attempt.id, 'q-not-in-this-attempt'),
    /không thuộc bài làm/
  );

  // Valid flag toggle & unflag
  const flagged = await env.dataService.toggleFlagQuestion(started.attempt.id, validQ.id);
  assert.deepEqual(flagged, [validQ.id]);
  const unflagged = await env.dataService.toggleFlagQuestion(started.attempt.id, validQ.id);
  assert.deepEqual(unflagged, []);

  // Foreign user cannot flag or save on SV01 attempt
  await env.authService.signInDemo('sv02@example.test');
  await assert.rejects(
    () => env.dataService.toggleFlagQuestion(started.attempt.id, validQ.id),
    /không có quyền/
  );
  await assert.rejects(
    () =>
      env.dataService.saveResponse({
        attemptId: started.attempt.id,
        questionId: validQ.id,
        selectedOptionId: validQ.options[0].id,
        clientRevision: 1,
      }),
    /không có quyền/
  );

  // Cannot flag after submission
  await env.authService.signInDemo('sv01@example.test');
  await env.dataService.submitAttempt(started.attempt.id);
  await assert.rejects(
    () => env.dataService.toggleFlagQuestion(started.attempt.id, validQ.id),
    /đã nộp/
  );
});

test('Access request state machine forbids double-approve/re-reject and keeps allowlist consistent', async () => {
  const env = createTestEnv();

  await env.authService.signInDemo('teacher@example.test');
  const pending = await env.dataService.listPendingRequests();
  const sv03Req = pending.find((r) => r.email === 'sv03@example.test');
  assert.ok(sv03Req, 'Seed should include pending request for sv03@example.test');

  // Reject sv03 request -> must also clean up stale pending allowlist row
  await env.dataService.rejectRequest(sv03Req.id);

  const allowlistAfterReject = await env.dataService.listAllowlist();
  assert.equal(
    allowlistAfterReject.some((a) => a.email === 'sv03@example.test'),
    false
  );

  // Cannot re-reject or approve an already rejected request
  await assert.rejects(
    () => env.dataService.rejectRequest(sv03Req.id),
    /đã được xử lý/
  );
  await assert.rejects(
    () => env.dataService.approveRequest(sv03Req.id, 'cls-yk24a'),
    /đã được xử lý/
  );

  // Approve linh.tran request -> cannot double-approve
  const linhReq = pending.find((r) => r.email === 'linh.tran@campus.edu.vn');
  assert.ok(linhReq);
  await env.dataService.approveRequest(linhReq.id, 'cls-yk24b');
  await assert.rejects(
    () => env.dataService.approveRequest(linhReq.id, 'cls-yk24b'),
    /đã được xử lý/
  );
});

test('Class validation, blocked account enforcement, and teacher role protection work strictly', async () => {
  const env = createTestEnv();

  // Blocked student cannot bypass blocked status via access request (case/whitespace insensitive)
  await assert.rejects(
    () =>
      env.dataService.submitAccessRequest({
        email: '  SV04@EXAMPLE.TEST  ',
        displayName: 'SV04',
        requestedClassId: 'cls-yk24a',
      }),
    /bị khóa/
  );

  // Invalid classId rejected in submitAccessRequest
  await assert.rejects(
    () =>
      env.dataService.submitAccessRequest({
        email: 'brandnew@campus.edu.vn',
        displayName: 'New User',
        requestedClassId: 'cls-nonexistent',
      }),
    /không tồn tại trong hệ thống/
  );

  await env.authService.signInDemo('teacher@example.test');

  // Invalid classId rejected in addAllowlist, bulkAddAllowlist, updateAllowlist, approveRequest
  await assert.rejects(
    () =>
      env.dataService.addAllowlist({
        email: 'validnew@campus.edu.vn',
        displayName: 'Valid New',
        classId: 'cls-nonexistent',
      }),
    /không tồn tại trong hệ thống/
  );

  await assert.rejects(
    () => env.dataService.bulkAddAllowlist(['bulk1@campus.edu.vn'], 'cls-nonexistent'),
    /không tồn tại trong hệ thống/
  );

  await assert.rejects(
    () => env.dataService.updateAllowlist('al-sv-01', { classId: 'cls-nonexistent' }),
    /không tồn tại trong hệ thống/
  );

  await assert.rejects(
    () => env.dataService.approveRequest('req-01', 'cls-nonexistent'),
    /không tồn tại trong hệ thống/
  );

  // Role escalation via addAllowlist / updateAllowlist is blocked
  await assert.rejects(
    () =>
      env.dataService.addAllowlist({
        email: 'rogue@campus.edu.vn',
        displayName: 'Rogue',
        role: 'teacher',
        classId: 'cls-yk24a',
      }),
    /giảng viên/i
  );

  await assert.rejects(
    () => env.dataService.updateAllowlist('al-sv-01', { role: 'teacher' }),
    /vai trò/i
  );

  // Teacher cannot block or remove themselves
  await assert.rejects(
    () => env.dataService.updateAllowlist('al-teacher-01', { status: 'blocked' }),
    /tài khoản giảng viên đang đăng nhập/
  );
  await assert.rejects(
    () => env.dataService.removeAllowlist('al-teacher-01'),
    /giảng viên/i
  );
});

test('LocalStorage corruption in one key recovers safely without wiping other keys, quota error surfaces cleanly, and reset restores seed', async () => {
  const { STORAGE_KEYS, StoragePersistenceError, writeStoredJson } = await import(
    '../../src/utils/persistence'
  );
  const env = createTestEnv();

  await env.authService.signInDemo('teacher@example.test');
  await env.dataService.addAllowlist({
    email: 'preserved@campus.edu.vn',
    displayName: 'Preserved Student',
    classId: 'cls-yk24a',
  });

  // Corrupt ONLY attempts and requests keys with broken JSON / wrong schema
  env.storage.setItem(STORAGE_KEYS.attempts, '{corrupted-json');
  env.storage.setItem(STORAGE_KEYS.requests, JSON.stringify({ notAnArray: true }));

  const reloaded = createServices({ storage: env.storage });
  const allowlist = await reloaded.dataService.listAllowlist();
  assert.ok(
    allowlist.some((a) => a.email === 'preserved@campus.edu.vn'),
    'Valid allowlist data must remain intact when unrelated keys are corrupted'
  );

  const requests = await reloaded.dataService.listPendingRequests();
  assert.ok(Array.isArray(requests));

  // QuotaExceededError surfaces as StoragePersistenceError with clear Vietnamese message
  const fullStorage = {
    getItem: () => null,
    setItem: () => {
      const err = new Error('Storage full');
      err.name = 'QuotaExceededError';
      throw err;
    },
    removeItem: () => {},
  };

  assert.throws(
    () => writeStoredJson(fullStorage, STORAGE_KEYS.attempts, []),
    (err: unknown) =>
      err instanceof StoragePersistenceError &&
      err.code === 'QUOTA_EXCEEDED' &&
      /LocalStorage/.test(err.message)
  );

  // Reset Demo Data restores original seed and clears custom entries
  await reloaded.dataService.resetDemoData();
  await reloaded.authService.signInDemo('teacher@example.test');
  const resetAllowlist = await reloaded.dataService.listAllowlist();
  assert.equal(
    resetAllowlist.some((a) => a.email === 'preserved@campus.edu.vn'),
    false
  );
  assert.ok(resetAllowlist.some((a) => a.email === 'sv01@example.test'));
});

