import assert from 'node:assert/strict';
import test from 'node:test';
import { SEED_ACCESS_REQUESTS, SEED_ALLOWLIST } from '../../src/data/seed/allowlist';
import { SEED_QUESTIONS } from '../../src/data/seed/questions';
import type { Attempt, AttemptResponse } from '../../src/types/domain';
import {
  hasDuplicateEmail,
  isValidEmail,
  normalizeEmail,
  parseBulkEmails,
  resolveAccessStatus,
} from '../../src/utils/email';
import {
  DEFAULT_QUIZ_CONFIG,
  InsufficientQuestionsError,
  allocateQuestionsByDifficulty,
  detectQuestionShortages,
  generateAttemptBlueprint,
  orderQuestionOptions,
  toStudentQuestionPayload,
} from '../../src/utils/quiz';
import {
  applyResponseRevision,
  gradeAttempt,
  isPassingScore,
} from '../../src/utils/scoring';

function createSeededRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (1664525 * state + 1013904223) >>> 0;
    return state / 0xffffffff;
  };
}

test('1. normalizeEmail trims whitespace and lowercases Google & Workspace emails', () => {
  assert.equal(normalizeEmail('  SV01@Example.TEST  '), 'sv01@example.test');
  assert.equal(normalizeEmail('\tLinh.Tran@Campus.Edu.VN\n'), 'linh.tran@campus.edu.vn');
  assert.equal(isValidEmail('student@campus.edu.vn'), true);
  assert.equal(isValidEmail('not-an-email'), false);
});

test('2. hasDuplicateEmail and parseBulkEmails detect duplicates and invalid lines', () => {
  assert.equal(hasDuplicateEmail(SEED_ALLOWLIST, '  SV01@EXAMPLE.TEST '), true);
  assert.equal(hasDuplicateEmail(SEED_ALLOWLIST, 'sv01@example.test', 'al-sv-01'), false);
  assert.equal(hasDuplicateEmail(SEED_ALLOWLIST, 'brandnew@campus.edu.vn'), false);

  const bulk = parseBulkEmails(
    [
      '  Alpha@Campus.edu.vn ',
      'alpha@campus.edu.vn',
      'sv01@example.test',
      'invalid-email-line',
      'beta@gmail.com,',
    ].join('\n'),
    SEED_ALLOWLIST
  );

  assert.deepEqual(bulk.validEmails, ['alpha@campus.edu.vn', 'beta@gmail.com']);
  assert.deepEqual(bulk.duplicateInInput, ['alpha@campus.edu.vn']);
  assert.deepEqual(bulk.duplicateInAllowlist, ['sv01@example.test']);
  assert.deepEqual(bulk.invalidLines, ['invalid-email-line']);
});

test('3. resolveAccessStatus distinguishes active, pending, blocked, and unregistered', () => {
  assert.equal(
    resolveAccessStatus('teacher@example.test', SEED_ALLOWLIST, SEED_ACCESS_REQUESTS),
    'active'
  );
  assert.equal(
    resolveAccessStatus('SV01@example.test', SEED_ALLOWLIST, SEED_ACCESS_REQUESTS),
    'active'
  );
  assert.equal(
    resolveAccessStatus('sv03@example.test', SEED_ALLOWLIST, SEED_ACCESS_REQUESTS),
    'pending'
  );
  assert.equal(
    resolveAccessStatus('linh.tran@campus.edu.vn', SEED_ALLOWLIST, SEED_ACCESS_REQUESTS),
    'pending'
  );
  assert.equal(
    resolveAccessStatus('sv04@example.test', SEED_ALLOWLIST, SEED_ACCESS_REQUESTS),
    'blocked'
  );
  assert.equal(
    resolveAccessStatus('newstudent@example.test', SEED_ALLOWLIST, SEED_ACCESS_REQUESTS),
    'unregistered'
  );
});

test('4. allocateQuestionsByDifficulty produces exact 3/5/2 split for 10 questions at 30/50/20', () => {
  const allocation = allocateQuestionsByDifficulty(10, DEFAULT_QUIZ_CONFIG.ratios);
  assert.deepEqual(allocation, { easy: 3, medium: 5, hard: 2 });

  const custom = allocateQuestionsByDifficulty(12, { easy: 25, medium: 50, hard: 25 });
  assert.deepEqual(custom, { easy: 3, medium: 6, hard: 3 });

  assert.throws(
    () => allocateQuestionsByDifficulty(10, { easy: 40, medium: 40, hard: 10 }),
    /100%/
  );
});

test('5. detectQuestionShortages reports exact missing difficulty buckets without silent alteration', () => {
  const ethicsQuestions = SEED_QUESTIONS.filter(
    (q) => q.topicId === 'topic-research-ethics'
  );
  const allocation = allocateQuestionsByDifficulty(10, DEFAULT_QUIZ_CONFIG.ratios);
  const shortages = detectQuestionShortages(ethicsQuestions, allocation);

  assert.deepEqual(shortages, [
    { difficulty: 'medium', required: 5, available: 3 },
    { difficulty: 'hard', required: 2, available: 1 },
  ]);

  assert.throws(
    () => generateAttemptBlueprint(ethicsQuestions, DEFAULT_QUIZ_CONFIG, createSeededRng(7)),
    (err: unknown) =>
      err instanceof InsufficientQuestionsError && err.shortages.length === 2
  );
});

test('6 & 7. generateAttemptBlueprint produces unique questions, deterministic order, and sanitized payload', () => {
  const topicQuestions = SEED_QUESTIONS.filter(
    (q) => q.topicId === 'topic-vars-design'
  );
  const blueprint = generateAttemptBlueprint(
    topicQuestions,
    DEFAULT_QUIZ_CONFIG,
    createSeededRng(42)
  );

  assert.equal(blueprint.questionIds.length, 10);
  assert.equal(new Set(blueprint.questionIds).size, 10);

  const byId = new Map(topicQuestions.map((q) => [q.id, q]));
  const counts = { easy: 0, medium: 0, hard: 0 };
  for (const id of blueprint.questionIds) {
    const q = byId.get(id)!;
    counts[q.difficulty] += 1;

    const savedOrder = blueprint.optionOrders[id];
    assert.equal(savedOrder.length, 4);
    const orderedFirst = orderQuestionOptions(q.options, savedOrder);
    const orderedSecond = orderQuestionOptions(q.options, savedOrder);
    assert.deepEqual(
      orderedFirst.map((o) => o.id),
      orderedSecond.map((o) => o.id)
    );

    const payload = toStudentQuestionPayload(q, savedOrder);
    assert.equal('correctOptionId' in payload, false);
    assert.equal('explanation' in payload, false);
  }

  assert.deepEqual(counts, { easy: 3, medium: 5, hard: 2 });
});

test('8. applyResponseRevision enforces monotonic positive integer revision', () => {
  assert.throws(
    () =>
      applyResponseRevision(undefined, {
        attemptId: 'att-1',
        questionId: 'q-1',
        selectedOptionId: 'a',
        clientRevision: 0,
        savedAt: '2026-12-03T10:00:00.000Z',
      }),
    /nguyên dương/
  );
  assert.throws(
    () =>
      applyResponseRevision(undefined, {
        attemptId: 'att-1',
        questionId: 'q-1',
        selectedOptionId: 'a',
        clientRevision: -2,
        savedAt: '2026-12-03T10:00:00.000Z',
      }),
    /nguyên dương/
  );
  assert.throws(
    () =>
      applyResponseRevision(undefined, {
        attemptId: 'att-1',
        questionId: 'q-1',
        selectedOptionId: 'a',
        clientRevision: 1.5,
        savedAt: '2026-12-03T10:00:00.000Z',
      }),
    /nguyên dương/
  );

  const first = applyResponseRevision(undefined, {
    attemptId: 'att-1',
    questionId: 'q-1',
    selectedOptionId: 'a',
    clientRevision: 1,
    savedAt: '2026-12-03T10:00:00.000Z',
  });
  assert.equal(first.applied, true);
  assert.equal(first.response.revision, 1);

  const newer = applyResponseRevision(first.response, {
    attemptId: 'att-1',
    questionId: 'q-1',
    selectedOptionId: 'c',
    clientRevision: 3,
    savedAt: '2026-12-03T10:00:02.000Z',
  });
  assert.equal(newer.applied, true);
  assert.equal(newer.response.selectedOptionId, 'c');
  assert.equal(newer.response.revision, 3);

  const stale = applyResponseRevision(newer.response, {
    attemptId: 'att-1',
    questionId: 'q-1',
    selectedOptionId: 'b',
    clientRevision: 2,
    savedAt: '2026-12-03T10:00:03.000Z',
  });
  assert.equal(stale.applied, false);
  assert.equal(stale.stale, true);
  assert.equal(stale.response.selectedOptionId, 'c');
  assert.equal(stale.response.revision, 3);
});

test('9. gradeAttempt separates incorrect vs unanswered and guarantees correct + incorrect + unanswered = total', () => {
  const topicQuestions = SEED_QUESTIONS.filter(
    (q) => q.topicId === 'topic-vars-design'
  ).slice(0, 10);

  const makeAttempt = (
    questionIds: string[],
    passThresholdPercent = DEFAULT_QUIZ_CONFIG.passThresholdPercent
  ): Attempt => ({
    id: 'att-grade-test',
    userId: 'al-sv-01',
    topicId: 'topic-vars-design',
    questionIds,
    optionOrders: Object.fromEntries(
      questionIds.map((id) => [id, ['d', 'c', 'b', 'a']])
    ),
    flaggedQuestionIds: [],
    config: { ...DEFAULT_QUIZ_CONFIG, passThresholdPercent },
    status: 'in_progress',
    startedAt: '2026-12-03T08:00:00.000Z',
    submittedAt: null,
  });

  // Case A: 10 questions -> 8 correct, 1 wrong, 1 unanswered -> 80% Pass
  const responsesPass: AttemptResponse[] = topicQuestions.slice(0, 9).map((q, idx) => ({
    attemptId: 'att-grade-test',
    questionId: q.id,
    selectedOptionId:
      idx < 8 ? q.correctOptionId : q.options.find((o) => o.id !== q.correctOptionId)!.id,
    revision: 1,
    savedAt: '2026-12-03T08:05:00.000Z',
  }));

  const resPass = gradeAttempt({
    attempt: makeAttempt(topicQuestions.map((q) => q.id)),
    topicTitle: 'Biến số và thiết kế nghiên cứu',
    courseTitle: 'Phương pháp nghiên cứu cơ bản',
    questionBank: SEED_QUESTIONS,
    responses: responsesPass,
    submittedAt: '2026-12-03T08:10:00.000Z',
  });

  assert.equal(resPass.totalQuestions, 10);
  assert.equal(resPass.correctCount, 8);
  assert.equal(resPass.incorrectCount, 1);
  assert.equal(resPass.unansweredCount, 1);
  assert.equal(
    resPass.correctCount + resPass.incorrectCount + resPass.unansweredCount,
    resPass.totalQuestions
  );
  assert.equal(resPass.scorePercent, 80);
  assert.equal(resPass.passed, true);
  assert.deepEqual(
    resPass.items[0].options.map((o) => o.id),
    ['d', 'c', 'b', 'a']
  );
  assert.ok(resPass.items[0].explanation.length > 10);

  // Case B: 10 questions -> 7 correct, 2 wrong, 1 unanswered -> 70% Fail
  const responsesFail: AttemptResponse[] = topicQuestions.slice(0, 9).map((q, idx) => ({
    attemptId: 'att-grade-test',
    questionId: q.id,
    selectedOptionId:
      idx < 7 ? q.correctOptionId : q.options.find((o) => o.id !== q.correctOptionId)!.id,
    revision: 1,
    savedAt: '2026-12-03T08:05:00.000Z',
  }));

  const resFail = gradeAttempt({
    attempt: makeAttempt(topicQuestions.map((q) => q.id)),
    topicTitle: 'Biến số và thiết kế nghiên cứu',
    courseTitle: 'Phương pháp nghiên cứu cơ bản',
    questionBank: SEED_QUESTIONS,
    responses: responsesFail,
    submittedAt: '2026-12-03T08:10:00.000Z',
  });

  assert.equal(resFail.correctCount, 7);
  assert.equal(resFail.incorrectCount, 2);
  assert.equal(resFail.unansweredCount, 1);
  assert.equal(resFail.scorePercent, 70);
  assert.equal(resFail.passed, false);

  // Case C: 9 questions -> 7 correct, 2 wrong, threshold 78%
  // 7/9 = 77.777...% rounds to 78 for display, MUST still FAIL because 100*7 (700) < 78*9 (702)
  const nineQuestions = topicQuestions.slice(0, 9);
  const nineResponses: AttemptResponse[] = nineQuestions.map((q, idx) => ({
    attemptId: 'att-grade-test',
    questionId: q.id,
    selectedOptionId:
      idx < 7 ? q.correctOptionId : q.options.find((o) => o.id !== q.correctOptionId)!.id,
    revision: 1,
    savedAt: '2026-12-03T08:05:00.000Z',
  }));

  const resBoundary = gradeAttempt({
    attempt: makeAttempt(nineQuestions.map((q) => q.id), 78),
    topicTitle: 'Biến số và thiết kế nghiên cứu',
    courseTitle: 'Phương pháp nghiên cứu cơ bản',
    questionBank: SEED_QUESTIONS,
    responses: nineResponses,
    submittedAt: '2026-12-03T08:10:00.000Z',
  });

  assert.equal(resBoundary.totalQuestions, 9);
  assert.equal(resBoundary.correctCount, 7);
  assert.equal(resBoundary.incorrectCount, 2);
  assert.equal(resBoundary.unansweredCount, 0);
  assert.equal(resBoundary.scorePercent, 78);
  assert.equal(resBoundary.passed, false);
  assert.equal(isPassingScore(7, 9, 78), false);
  assert.equal(isPassingScore(7, 9, 77), true);

  // Case D: 0 valid questions
  const resZero = gradeAttempt({
    attempt: makeAttempt(['non-existent-q']),
    topicTitle: 'Empty',
    courseTitle: 'Empty',
    questionBank: SEED_QUESTIONS,
    responses: [],
    submittedAt: '2026-12-03T08:10:00.000Z',
  });
  assert.equal(resZero.totalQuestions, 0);
  assert.equal(resZero.correctCount, 0);
  assert.equal(resZero.incorrectCount, 0);
  assert.equal(resZero.unansweredCount, 0);
  assert.equal(resZero.scorePercent, 0);
  assert.equal(resZero.passed, false);

  // Case E: All questions unanswered + invalid optionId ignored as unanswered
  const resUnanswered = gradeAttempt({
    attempt: makeAttempt(topicQuestions.map((q) => q.id)),
    topicTitle: 'Biến số và thiết kế nghiên cứu',
    courseTitle: 'Phương pháp nghiên cứu cơ bản',
    questionBank: SEED_QUESTIONS,
    responses: [
      {
        attemptId: 'att-grade-test',
        questionId: topicQuestions[0].id,
        selectedOptionId: 'invalid-option-xyz',
        revision: 1,
        savedAt: '2026-12-03T08:05:00.000Z',
      },
    ],
    submittedAt: '2026-12-03T08:10:00.000Z',
  });
  assert.equal(resUnanswered.correctCount, 0);
  assert.equal(resUnanswered.incorrectCount, 0);
  assert.equal(resUnanswered.unansweredCount, 10);
  assert.equal(resUnanswered.items[0].selectedOptionId, null);
  assert.equal(resUnanswered.passed, false);
});

