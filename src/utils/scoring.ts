import type {
  Attempt,
  AttemptResponse,
  AttemptResultPayload,
  GradedQuestionItem,
  Question,
} from '../types/domain';
import { orderQuestionOptions } from './quiz';

/**
 * Enforces monotonic revision updates so stale/out-of-order autosave responses
 * can never overwrite a newer selection.
 */
export function applyResponseRevision(
  existing: AttemptResponse | undefined,
  incoming: {
    attemptId: string;
    questionId: string;
    selectedOptionId: string | null;
    clientRevision: number;
    savedAt: string;
  }
): { applied: boolean; stale: boolean; response: AttemptResponse } {
  if (!Number.isInteger(incoming.clientRevision) || incoming.clientRevision < 1) {
    throw new Error('Số revision của câu trả lời phải là số nguyên dương.');
  }

  if (existing && incoming.clientRevision <= existing.revision) {
    return {
      applied: false,
      stale: true,
      response: existing,
    };
  }

  const nextRevision = existing
    ? Math.max(existing.revision + 1, incoming.clientRevision)
    : incoming.clientRevision;

  const updated: AttemptResponse = {
    attemptId: incoming.attemptId,
    questionId: incoming.questionId,
    selectedOptionId: incoming.selectedOptionId,
    revision: nextRevision,
    savedAt: incoming.savedAt,
  };

  return {
    applied: true,
    stale: false,
    response: updated,
  };
}

/**
 * Evaluates pass/fail using exact integer arithmetic without rounding bias:
 * 100 * correctCount >= passThresholdPercent * totalQuestions.
 */
export function isPassingScore(
  correctCount: number,
  totalQuestions: number,
  passThresholdPercent: number
): boolean {
  if (totalQuestions <= 0) {
    return false;
  }
  return 100 * correctCount >= passThresholdPercent * totalQuestions;
}

/**
 * Grades an attempt against the internal question bank using saved responses and exact question/option orders.
 * Guarantees: correctCount + incorrectCount + unansweredCount === totalQuestions.
 */
export function gradeAttempt(params: {
  attempt: Attempt;
  topicTitle: string;
  courseTitle: string;
  questionBank: Question[];
  responses: AttemptResponse[];
  submittedAt: string;
}): AttemptResultPayload {
  const { attempt, topicTitle, courseTitle, questionBank, responses, submittedAt } =
    params;

  const questionMap = new Map(questionBank.map((q) => [q.id, q]));
  const responseMap = new Map(responses.map((r) => [r.questionId, r]));

  const items: GradedQuestionItem[] = [];
  let correctCount = 0;
  let unansweredCount = 0;

  for (const questionId of attempt.questionIds) {
    const question = questionMap.get(questionId);
    if (!question) {
      continue;
    }

    const response = responseMap.get(questionId);
    const rawSelected = response?.selectedOptionId ?? null;
    // Only treat a selectedOptionId as valid if it belongs to this question's options
    const validSelected =
      rawSelected !== null &&
      question.options.some((opt) => opt.id === rawSelected)
        ? rawSelected
        : null;

    const isCorrect =
      validSelected !== null && validSelected === question.correctOptionId;

    if (validSelected === null) {
      unansweredCount += 1;
    }
    if (isCorrect) {
      correctCount += 1;
    }

    items.push({
      questionId: question.id,
      difficulty: question.difficulty,
      stem: question.stem,
      options: orderQuestionOptions(
        question.options,
        attempt.optionOrders[question.id]
      ),
      selectedOptionId: validSelected,
      correctOptionId: question.correctOptionId,
      isCorrect,
      explanation: question.explanation,
    });
  }

  const totalQuestions = items.length;
  const incorrectCount = totalQuestions - correctCount - unansweredCount;
  const scorePercent =
    totalQuestions === 0
      ? 0
      : Math.round((correctCount / totalQuestions) * 100);
  const passThresholdPercent = attempt.config.passThresholdPercent;
  const passed = isPassingScore(
    correctCount,
    totalQuestions,
    passThresholdPercent
  );

  return {
    attemptId: attempt.id,
    userId: attempt.userId,
    topicId: attempt.topicId,
    topicTitle,
    courseTitle,
    totalQuestions,
    correctCount,
    incorrectCount,
    unansweredCount,
    scorePercent,
    passThresholdPercent,
    passed,
    startedAt: attempt.startedAt,
    submittedAt,
    items,
  };
}
