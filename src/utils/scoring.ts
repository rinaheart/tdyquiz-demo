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
  if (existing && incoming.clientRevision <= existing.revision) {
    return {
      applied: false,
      stale: true,
      response: existing,
    };
  }

  const nextRevision = existing
    ? Math.max(existing.revision + 1, incoming.clientRevision)
    : Math.max(1, incoming.clientRevision);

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
 * Grades an attempt against the internal question bank using saved responses and exact question/option orders.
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
    const selectedOptionId = response?.selectedOptionId ?? null;
    const isCorrect =
      selectedOptionId !== null && selectedOptionId === question.correctOptionId;

    if (selectedOptionId === null) {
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
      selectedOptionId,
      correctOptionId: question.correctOptionId,
      isCorrect,
      explanation: question.explanation,
    });
  }

  const totalQuestions = items.length;
  const incorrectCount = totalQuestions - correctCount;
  const scorePercent =
    totalQuestions === 0
      ? 0
      : Math.round((correctCount / totalQuestions) * 100);
  const passThresholdPercent = attempt.config.passThresholdPercent;
  const passed = scorePercent >= passThresholdPercent;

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
