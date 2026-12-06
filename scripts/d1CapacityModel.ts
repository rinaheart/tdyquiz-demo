/**
 * Pure D1 Free Tier Capacity & Secondary-Index Write Arithmetic (`GL44-05` + `GL45-04`).
 *
 * Status Label: CALCULATED ESTIMATE — PENDING STAGING MEASUREMENT
 *
 * Derived directly from D1 schema (`migrations/0001`..`0004`) and actual SQL
 * in `worker/repositories/businessRepository.ts`. Must be cross-checked against
 * observed Cloudflare D1 Analytics `rows_written` during Staging Gate G-16.
 */

export const D1_FREE_DAILY_ROWS_WRITTEN_LIMIT = 100_000;
export const D1_FREE_DAILY_ROWS_READ_LIMIT = 5_000_000;
export const WORKERS_FREE_DAILY_REQUESTS_LIMIT = 100_000;
export const D1_FREE_EARLY_WARNING_RATIO = 0.7;

export const WORKERS_PAID_PLAN_INFO = {
  minimumMonthlyUsd: 5,
  includedMonthlyRowsWritten: 50_000_000,
  includedMonthlyRowsRead: 25_000_000_000,
  overagesBilledSeparately: true,
} as const;

export interface QuestionImportWriteEstimate {
  questionCount: number;
  chunkCount: number;
  subBatchCount: number;
  baseRowsWritten: number;
  indexRowsWritten: number;
  totalRowsWritten: number;
  subBatchBatchRowsWritten: number;
}

/**
 * Computes D1 rows written (base table rows + PK/secondary index writes) for
 * `commitQuestionsImport` in `worker/repositories/businessRepository.ts`:
 *   - Per question (`N`, with `external_code` & 4 options):
 *       `questions`: 1 base + 3 index (PK, UQ_questions_external_code, IDX_questions_topic_status_diff)
 *       `question_options` (x4): 4 base + 4 index (PK autoindex)
 *       -> 5N base + 7N index = 12N
 *   - Per import job (initial INSERT into `question_import_jobs` on chunk 0):
 *       1 base + 3 index (PK, UNIQUE(created_by_user_id, idempotency_key), IDX_question_import_jobs_user_updated) = 4
 *   - Per chunk (`C = ceil(N / 40)`):
 *       claim INSERT chunk: 1 base + 3 index
 *       finalize UPDATE chunk (modifies `status`): 1 base + 1 index
 *       recompute UPDATE job (modifies `updated_at`): 1 base + 1 index
 *       audit INSERT `audit_logs`: 1 base + 3 index
 *       -> 4C base + 8C index = 12C
 *   - Per sub-batch (`B = sum_chunk ceil(chunkRows / 8)`, equals `ceil(N / 8)` when chunkSize=40):
 *       progress/lease UPDATE `question_import_job_chunks` (non-indexed columns): 1 base + 0 index = B
 */
export function estimateQuestionImportRowsWritten(params: {
  questionCount: number;
  chunkSize?: number;
  subBatchSize?: number;
  optionsPerQuestion?: number;
  includeExternalCode?: boolean;
}): QuestionImportWriteEstimate {
  const N = params.questionCount;
  const chunkSize = params.chunkSize ?? 40;
  const subBatchSize = params.subBatchSize ?? 8;
  const optionsPerQuestion = params.optionsPerQuestion ?? 4;
  const includeExternalCode = params.includeExternalCode ?? true;

  if (!Number.isInteger(N) || N <= 0) {
    throw new Error('questionCount must be a positive integer.');
  }
  if (!Number.isInteger(chunkSize) || chunkSize <= 0 || chunkSize > 40) {
    throw new Error('chunkSize must be an integer between 1 and 40.');
  }
  if (!Number.isInteger(subBatchSize) || subBatchSize <= 0) {
    throw new Error('subBatchSize must be a positive integer.');
  }

  let C = 0;
  let B = 0;
  let remaining = N;
  while (remaining > 0) {
    const chunkRows = Math.min(chunkSize, remaining);
    C += 1;
    B += Math.ceil(chunkRows / subBatchSize);
    remaining -= chunkRows;
  }

  const questionIndexPerRow = includeExternalCode ? 3 : 2;
  const basePerQuestion = 1 + optionsPerQuestion;
  const indexPerQuestion = questionIndexPerRow + optionsPerQuestion;

  const baseRowsWritten = basePerQuestion * N + 4 * C + B + 1;
  const indexRowsWritten = indexPerQuestion * N + 8 * C + 3;
  const totalRowsWritten = baseRowsWritten + indexRowsWritten;
  const subBatchBatchRowsWritten = (basePerQuestion + indexPerQuestion) * N + B;

  return {
    questionCount: N,
    chunkCount: C,
    subBatchCount: B,
    baseRowsWritten,
    indexRowsWritten,
    totalRowsWritten,
    subBatchBatchRowsWritten,
  };
}

export interface AttemptWriteEstimate {
  questionCount: number;
  autosaveWrites: number;
  baseRowsWritten: number;
  indexRowsWritten: number;
  totalRowsWritten: number;
  workerRequests: number;
}

export function estimateAttemptRowsWritten(params: {
  questionCount: number;
  totalResponseSaves: number;
}): AttemptWriteEstimate {
  const Q = params.questionCount;
  const R = params.totalResponseSaves;
  if (!Number.isInteger(Q) || Q <= 0) {
    throw new Error('questionCount must be a positive integer.');
  }
  if (!Number.isInteger(R) || R < Q) {
    throw new Error('totalResponseSaves must be an integer >= questionCount.');
  }

  // Start attempt: 1 attempts (+4 idx) + Q attempt_items (+2Q idx)
  const startBase = 1 + Q;
  const startIndex = 4 + 2 * Q;

  // Autosave: Q initial inserts (+Q idx) + (R - Q) ON CONFLICT DO UPDATE (0 idx)
  const autosaveBase = R;
  const autosaveIndex = Q;

  // Submit attempt: claim lease (1 base + 1 idx) + finalize (1 base + 2 idx) + attempt_results (1 base + 3 idx)
  const submitBase = 3;
  const submitIndex = 6;

  const baseRowsWritten = startBase + autosaveBase + submitBase;
  const indexRowsWritten = startIndex + autosaveIndex + submitIndex;

  // Requests: 1 start + R autosaves + 1 submit + 1 result (+ 1 login init counted separately if desired)
  const workerRequests = 1 + R + 1 + 1;

  return {
    questionCount: Q,
    autosaveWrites: R,
    baseRowsWritten,
    indexRowsWritten,
    totalRowsWritten: baseRowsWritten + indexRowsWritten,
    workerRequests,
  };
}
