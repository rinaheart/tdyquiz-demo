import type {
  Difficulty,
  DifficultyAllocation,
  DifficultyShortage,
  Question,
  QuestionOption,
  QuizConfig,
  StudentQuestionPayload,
} from '../types/domain';

export const DEFAULT_QUIZ_CONFIG: QuizConfig = {
  questionCount: 10,
  ratios: {
    easy: 30,
    medium: 50,
    hard: 20,
  },
  passThresholdPercent: 80,
};

export const DIFFICULTY_ORDER: Difficulty[] = ['easy', 'medium', 'hard'];

export const DIFFICULTY_LABELS: Record<Difficulty, string> = {
  easy: 'Dễ',
  medium: 'Trung bình',
  hard: 'Khó',
};

export class InsufficientQuestionsError extends Error {
  public readonly shortages: DifficultyShortage[];

  constructor(shortages: DifficultyShortage[]) {
    const details = shortages
      .map(
        (s) =>
          `${DIFFICULTY_LABELS[s.difficulty]}: cần ${s.required}, hiện có ${s.available}`
      )
      .join('; ');
    super(`Không đủ câu hỏi theo tỷ lệ độ khó (${details}).`);
    this.name = 'InsufficientQuestionsError';
    this.shortages = shortages;
  }
}

/**
 * Calculates integer question counts per difficulty from percentages using the largest-remainder method.
 * Throws if ratios do not sum to 100 or contain negatives.
 */
export function allocateQuestionsByDifficulty(
  totalQuestions: number,
  ratios: Record<Difficulty, number>
): DifficultyAllocation {
  if (!Number.isInteger(totalQuestions) || totalQuestions <= 0) {
    throw new Error('Số lượng câu hỏi phải là số nguyên dương.');
  }

  const ratioSum = ratios.easy + ratios.medium + ratios.hard;
  if (
    ratios.easy < 0 ||
    ratios.medium < 0 ||
    ratios.hard < 0 ||
    Math.abs(ratioSum - 100) > 0.001
  ) {
    throw new Error('Tổng tỷ lệ độ khó phải bằng 100% và không âm.');
  }

  const exact = DIFFICULTY_ORDER.map((difficulty) => {
    const raw = (totalQuestions * ratios[difficulty]) / 100;
    const base = Math.floor(raw);
    return {
      difficulty,
      base,
      remainder: raw - base,
    };
  });

  let remaining = totalQuestions - exact.reduce((sum, item) => sum + item.base, 0);

  const sortedByRemainder = [...exact].sort((a, b) => {
    if (b.remainder !== a.remainder) {
      return b.remainder - a.remainder;
    }
    return DIFFICULTY_ORDER.indexOf(a.difficulty) - DIFFICULTY_ORDER.indexOf(b.difficulty);
  });

  for (let i = 0; i < remaining; i += 1) {
    sortedByRemainder[i % sortedByRemainder.length].base += 1;
  }

  const result: DifficultyAllocation = { easy: 0, medium: 0, hard: 0 };
  for (const item of exact) {
    result[item.difficulty] = item.base;
  }

  return result;
}

/**
 * Checks whether the available question pool satisfies the required difficulty allocation.
 * Never silently alters ratios.
 */
export function detectQuestionShortages(
  questions: Question[],
  allocation: DifficultyAllocation
): DifficultyShortage[] {
  const counts: Record<Difficulty, number> = {
    easy: 0,
    medium: 0,
    hard: 0,
  };

  for (const question of questions) {
    counts[question.difficulty] += 1;
  }

  const shortages: DifficultyShortage[] = [];
  for (const difficulty of DIFFICULTY_ORDER) {
    const required = allocation[difficulty];
    const available = counts[difficulty];
    if (available < required) {
      shortages.push({
        difficulty,
        required,
        available,
      });
    }
  }

  return shortages;
}

/**
 * Fisher-Yates shuffle with injectable PRNG (deterministic in unit tests).
 */
export function shuffleArray<T>(
  items: readonly T[],
  rng: () => number = Math.random
): T[] {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rng() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

export interface GeneratedAttemptBlueprint {
  questionIds: string[];
  optionOrders: Record<string, string[]>;
  allocation: DifficultyAllocation;
}

/**
 * Generates an attempt question list and per-question option ordering.
 * Guarantees no duplicate questions and throws InsufficientQuestionsError if any bucket lacks items.
 */
export function generateAttemptBlueprint(
  topicQuestions: Question[],
  config: QuizConfig = DEFAULT_QUIZ_CONFIG,
  rng: () => number = Math.random
): GeneratedAttemptBlueprint {
  // Deduplicate source pool by id defensively
  const uniqueById = new Map<string, Question>();
  for (const q of topicQuestions) {
    if (!uniqueById.has(q.id)) {
      uniqueById.set(q.id, q);
    }
  }
  const pool = Array.from(uniqueById.values());

  const allocation = allocateQuestionsByDifficulty(
    config.questionCount,
    config.ratios
  );
  const shortages = detectQuestionShortages(pool, allocation);

  if (shortages.length > 0) {
    throw new InsufficientQuestionsError(shortages);
  }

  const selected: Question[] = [];
  for (const difficulty of DIFFICULTY_ORDER) {
    const bucket = pool.filter((q) => q.difficulty === difficulty);
    const shuffledBucket = shuffleArray(bucket, rng);
    selected.push(...shuffledBucket.slice(0, allocation[difficulty]));
  }

  const orderedQuestions = shuffleArray(selected, rng);
  const questionIds = orderedQuestions.map((q) => q.id);
  const optionOrders: Record<string, string[]> = {};

  for (const q of orderedQuestions) {
    const shuffledOptions = shuffleArray(q.options, rng);
    optionOrders[q.id] = shuffledOptions.map((opt) => opt.id);
  }

  return {
    questionIds,
    optionOrders,
    allocation,
  };
}

/**
 * Reconstructs ordered options for a question using the saved option order array.
 */
export function orderQuestionOptions(
  options: QuestionOption[],
  savedOrder?: string[]
): QuestionOption[] {
  if (!savedOrder || savedOrder.length === 0) {
    return [...options];
  }
  const byId = new Map(options.map((opt) => [opt.id, opt]));
  const ordered: QuestionOption[] = [];

  for (const id of savedOrder) {
    const found = byId.get(id);
    if (found) {
      ordered.push(found);
      byId.delete(id);
    }
  }

  for (const leftover of byId.values()) {
    ordered.push(leftover);
  }

  return ordered;
}

/**
 * Converts a bank Question into a sanitized StudentQuestionPayload without answer key or explanation.
 */
export function toStudentQuestionPayload(
  question: Question,
  savedOptionOrder?: string[]
): StudentQuestionPayload {
  return {
    id: question.id,
    topicId: question.topicId,
    difficulty: question.difficulty,
    stem: question.stem,
    options: orderQuestionOptions(question.options, savedOptionOrder),
  };
}
