import type { Attempt, AttemptResponse, AttemptResultPayload } from '../../types/domain';
import { DEFAULT_QUIZ_CONFIG } from '../../utils/quiz';
import { gradeAttempt } from '../../utils/scoring';
import { SEED_QUESTIONS } from './questions';

const sv01QuestionIds = [
  'q-res-01',
  'q-res-02',
  'q-res-03',
  'q-res-08',
  'q-res-09',
  'q-res-10',
  'q-res-11',
  'q-res-12',
  'q-res-18',
  'q-res-19',
];

const sv01OptionOrders: Record<string, string[]> = Object.fromEntries(
  sv01QuestionIds.map((id) => [id, ['a', 'b', 'c', 'd']])
);

const sv01Attempt: Attempt = {
  id: 'att-seed-sv01-01',
  userId: 'al-sv-01',
  topicId: 'topic-vars-design',
  questionIds: sv01QuestionIds,
  optionOrders: sv01OptionOrders,
  flaggedQuestionIds: ['q-res-19'],
  config: DEFAULT_QUIZ_CONFIG,
  status: 'submitted',
  startedAt: '2026-11-30T08:10:00.000Z',
  submittedAt: '2026-11-30T08:21:30.000Z',
};

// SV01 answers 9/10 correct (90% - Đạt)
const sv01Responses: AttemptResponse[] = [
  { attemptId: sv01Attempt.id, questionId: 'q-res-01', selectedOptionId: 'b', revision: 1, savedAt: '2026-11-30T08:11:00.000Z' },
  { attemptId: sv01Attempt.id, questionId: 'q-res-02', selectedOptionId: 'a', revision: 1, savedAt: '2026-11-30T08:12:00.000Z' },
  { attemptId: sv01Attempt.id, questionId: 'q-res-03', selectedOptionId: 'b', revision: 1, savedAt: '2026-11-30T08:13:00.000Z' },
  { attemptId: sv01Attempt.id, questionId: 'q-res-08', selectedOptionId: 'a', revision: 1, savedAt: '2026-11-30T08:14:00.000Z' },
  { attemptId: sv01Attempt.id, questionId: 'q-res-09', selectedOptionId: 'b', revision: 1, savedAt: '2026-11-30T08:15:00.000Z' },
  { attemptId: sv01Attempt.id, questionId: 'q-res-10', selectedOptionId: 'a', revision: 1, savedAt: '2026-11-30T08:16:00.000Z' },
  { attemptId: sv01Attempt.id, questionId: 'q-res-11', selectedOptionId: 'b', revision: 1, savedAt: '2026-11-30T08:17:00.000Z' },
  { attemptId: sv01Attempt.id, questionId: 'q-res-12', selectedOptionId: 'a', revision: 1, savedAt: '2026-11-30T08:18:00.000Z' },
  { attemptId: sv01Attempt.id, questionId: 'q-res-18', selectedOptionId: 'a', revision: 1, savedAt: '2026-11-30T08:19:00.000Z' },
  { attemptId: sv01Attempt.id, questionId: 'q-res-19', selectedOptionId: 'b', revision: 1, savedAt: '2026-11-30T08:20:00.000Z' },
];

const sv02QuestionIds = [
  'q-inf-01',
  'q-inf-02',
  'q-inf-03',
  'q-inf-08',
  'q-inf-09',
  'q-inf-10',
  'q-inf-11',
  'q-inf-12',
  'q-inf-18',
  'q-inf-19',
];

const sv02OptionOrders: Record<string, string[]> = Object.fromEntries(
  sv02QuestionIds.map((id) => [id, ['a', 'b', 'c', 'd']])
);

const sv02Attempt: Attempt = {
  id: 'att-seed-sv02-01',
  userId: 'al-sv-02',
  topicId: 'topic-excel-data',
  questionIds: sv02QuestionIds,
  optionOrders: sv02OptionOrders,
  flaggedQuestionIds: [],
  config: DEFAULT_QUIZ_CONFIG,
  status: 'submitted',
  startedAt: '2026-12-01T13:00:00.000Z',
  submittedAt: '2026-12-01T13:14:00.000Z',
};

// SV02 answers 7/10 correct (70% - Chưa đạt)
const sv02Responses: AttemptResponse[] = [
  { attemptId: sv02Attempt.id, questionId: 'q-inf-01', selectedOptionId: 'a', revision: 1, savedAt: '2026-12-01T13:01:00.000Z' },
  { attemptId: sv02Attempt.id, questionId: 'q-inf-02', selectedOptionId: 'a', revision: 1, savedAt: '2026-12-01T13:02:00.000Z' },
  { attemptId: sv02Attempt.id, questionId: 'q-inf-03', selectedOptionId: 'a', revision: 1, savedAt: '2026-12-01T13:03:00.000Z' },
  { attemptId: sv02Attempt.id, questionId: 'q-inf-08', selectedOptionId: 'a', revision: 1, savedAt: '2026-12-01T13:04:00.000Z' },
  { attemptId: sv02Attempt.id, questionId: 'q-inf-09', selectedOptionId: 'a', revision: 1, savedAt: '2026-12-01T13:05:00.000Z' },
  { attemptId: sv02Attempt.id, questionId: 'q-inf-10', selectedOptionId: 'a', revision: 1, savedAt: '2026-12-01T13:06:00.000Z' },
  { attemptId: sv02Attempt.id, questionId: 'q-inf-11', selectedOptionId: 'a', revision: 1, savedAt: '2026-12-01T13:07:00.000Z' },
  { attemptId: sv02Attempt.id, questionId: 'q-inf-12', selectedOptionId: 'b', revision: 1, savedAt: '2026-12-01T13:08:00.000Z' },
  { attemptId: sv02Attempt.id, questionId: 'q-inf-18', selectedOptionId: 'b', revision: 1, savedAt: '2026-12-01T13:09:00.000Z' },
  { attemptId: sv02Attempt.id, questionId: 'q-inf-19', selectedOptionId: 'c', revision: 1, savedAt: '2026-12-01T13:10:00.000Z' },
];

export const SEED_ATTEMPTS: Attempt[] = [sv01Attempt, sv02Attempt];

export const SEED_RESPONSES: AttemptResponse[] = [
  ...sv01Responses,
  ...sv02Responses,
];

export const SEED_HISTORY_RESULTS: AttemptResultPayload[] = [
  gradeAttempt({
    attempt: sv01Attempt,
    topicTitle: 'Biến số và thiết kế nghiên cứu',
    courseTitle: 'Phương pháp nghiên cứu cơ bản',
    questionBank: SEED_QUESTIONS,
    responses: sv01Responses,
    submittedAt: sv01Attempt.submittedAt!,
  }),
  gradeAttempt({
    attempt: sv02Attempt,
    topicTitle: 'Xử lý và phân tích dữ liệu bảng tính',
    courseTitle: 'Tin học ứng dụng',
    questionBank: SEED_QUESTIONS,
    responses: sv02Responses,
    submittedAt: sv02Attempt.submittedAt!,
  }),
];
