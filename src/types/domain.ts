export type UserRole = 'owner' | 'teacher' | 'student';

export type AccessStatus = 'pending' | 'active' | 'blocked';

export type AuthResolutionStatus =
  | AccessStatus
  | 'unregistered'
  | 'owner_bootstrap_required';

export type Difficulty = 'easy' | 'medium' | 'hard';

export type AttemptStatus = 'in_progress' | 'submitted';

export interface DemoClass {
  id: string;
  code: string;
  name: string;
  academicYear: string;
  description: string;
}

export interface AppUser {
  id: string;
  email: string;
  displayName: string;
  studentCode?: string;
  role: UserRole;
  accessStatus: AccessStatus;
  classIds: string[];
}

export interface AuthSession {
  email: string;
  status: AuthResolutionStatus;
  user: AppUser | null;
  signedInAt: string;
  tokenEmail?: string;
  emailMismatch?: boolean;
}

export interface AllowlistEntry {
  id: string;
  email: string;
  displayName: string;
  studentCode?: string;
  classId: string;
  role: UserRole;
  status: AccessStatus;
  createdAt: string;
  approvedAt: string | null;
  approvedBy: string | null;
}

export interface AllowlistInput {
  email: string;
  displayName: string;
  studentCode?: string;
  classId: string;
  role?: UserRole;
  status?: AccessStatus;
}

export type AccessRequestStatus = 'pending' | 'approved' | 'rejected';

export interface AccessRequest {
  id: string;
  email: string;
  displayName: string;
  studentCode?: string;
  requestedClassId: string;
  status: AccessRequestStatus;
  createdAt: string;
  reviewedAt: string | null;
  reviewedBy: string | null;
  note?: string;
}

export interface CreateAccessRequestInput {
  email: string;
  displayName: string;
  studentCode?: string;
  requestedClassId: string;
  note?: string;
}

export interface Topic {
  id: string;
  courseId: string;
  chapterId: string;
  lessonId: string;
  title: string;
  description: string;
  estimatedMinutes: number;
  defaultQuestionCount?: number;
  defaultRatios?: Record<Difficulty, number>;
  defaultPassThresholdPercent?: number;
}

export interface TopicWithStats extends Topic {
  courseTitle: string;
  chapterTitle: string;
  lessonTitle: string;
  questionCounts: {
    total: number;
    easy: number;
    medium: number;
    hard: number;
  };
  completedAttemptsCount: number;
  bestScorePercent: number | null;
  inProgressAttemptId: string | null;
  isStudied: boolean;
}

export interface Lesson {
  id: string;
  title: string;
  summary: string;
  topics: Topic[];
}

export interface Chapter {
  id: string;
  title: string;
  order: number;
  lessons: Lesson[];
}

export interface Course {
  id: string;
  code: string;
  title: string;
  description: string;
  instructorName: string;
  allowedClassIds: string[];
  chapters: Chapter[];
}

export interface QuestionOption {
  id: string;
  text: string;
}

/**
 * Bank question model (server-side / internal mock store only).
 * Never send `correctOptionId` or `explanation` inside StudentQuestionPayload during an active attempt.
 */
export interface Question {
  id: string;
  topicId: string;
  difficulty: Difficulty;
  stem: string;
  options: QuestionOption[];
  correctOptionId: string;
  explanation: string;
  externalCode?: string;
  tags?: string[];
}

/**
 * Sanitized question payload sent to student during an in-progress attempt.
 */
export interface StudentQuestionPayload {
  id: string;
  topicId: string;
  difficulty: Difficulty;
  stem: string;
  options: QuestionOption[];
}

export interface QuizConfig {
  questionCount: number;
  ratios: Record<Difficulty, number>;
  passThresholdPercent: number;
}

export interface DifficultyAllocation {
  easy: number;
  medium: number;
  hard: number;
}

export interface DifficultyShortage {
  difficulty: Difficulty;
  required: number;
  available: number;
}

export interface Attempt {
  id: string;
  userId: string;
  topicId: string;
  questionIds: string[];
  /** Preserves deterministic option ordering for each question across reloads */
  optionOrders: Record<string, string[]>;
  flaggedQuestionIds: string[];
  config: QuizConfig;
  status: AttemptStatus;
  startedAt: string;
  submittedAt: string | null;
}

export interface AttemptResponse {
  attemptId: string;
  questionId: string;
  selectedOptionId: string | null;
  revision: number;
  savedAt: string;
}

export interface StartAttemptConfigInput {
  questionCount?: number;
  ratios?: Record<Difficulty, number>;
}

export interface StartAttemptInput {
  topicId: string;
  config?: StartAttemptConfigInput;
  forceNew?: boolean;
}

export interface ActiveAttemptPayload {
  attempt: Attempt;
  topic: Topic;
  courseTitle: string;
  questions: StudentQuestionPayload[];
  responses: Record<string, AttemptResponse>;
}

export interface SaveResponseInput {
  attemptId: string;
  questionId: string;
  selectedOptionId: string | null;
  clientRevision: number;
}

export interface SaveResponseResult {
  applied: boolean;
  stale: boolean;
  response: AttemptResponse;
}

export interface GradedQuestionItem {
  questionId: string;
  difficulty: Difficulty;
  stem: string;
  options: QuestionOption[];
  selectedOptionId: string | null;
  correctOptionId: string;
  isCorrect: boolean;
  explanation: string;
}

export interface AttemptResultPayload {
  attemptId: string;
  userId: string;
  topicId: string;
  topicTitle: string;
  courseTitle: string;
  totalQuestions: number;
  correctCount: number;
  incorrectCount: number;
  unansweredCount: number;
  scorePercent: number;
  passThresholdPercent: number;
  passed: boolean;
  startedAt: string;
  submittedAt: string;
  items: GradedQuestionItem[];
}

export interface AttemptHistoryRow {
  attemptId: string;
  userId: string;
  topicId: string;
  topicTitle: string;
  courseTitle: string;
  status: AttemptStatus;
  totalQuestions: number;
  answeredCount: number;
  correctCount: number | null;
  scorePercent: number | null;
  passed: boolean | null;
  startedAt: string;
  submittedAt: string | null;
}

export interface StudentDashboardSummary {
  accessibleCoursesCount: number;
  accessibleTopicsCount: number;
  completedAttemptsCount: number;
  averageScorePercent: number | null;
  inProgressAttempts: AttemptHistoryRow[];
  recentAttempts: AttemptHistoryRow[];
  activeTopics: TopicWithStats[];
}

export interface TeacherDashboardSummary {
  classesCount: number;
  totalStudentsCount: number;
  activeAccountsCount: number;
  blockedAccountsCount: number;
  pendingRequestsCount: number;
  topicsCount: number;
  totalDemoAttemptsCount: number;
  submittedDemoAttemptsCount: number;
}

export interface BulkEmailParseResult {
  validEmails: string[];
  duplicateInInput: string[];
  duplicateInAllowlist: string[];
  invalidLines: string[];
}

export interface ManagedClass extends DemoClass {
  ownerTeacherId: string | null;
  ownerTeacherEmail?: string | null;
  isArchived: boolean;
  createdAt: string;
}

export interface ClassInput {
  code: string;
  name: string;
  academicYear: string;
  description?: string;
  ownerTeacherId?: string | null;
}

export interface TeacherAccountSummary {
  id: string;
  email: string;
  displayName: string;
  role: UserRole;
  accessStatus: AccessStatus;
  assignedClassIds: string[];
}

export interface AssignTeacherInput {
  email: string;
  displayName?: string;
  role?: 'teacher' | 'student';
  assignClassIds?: string[];
}

export interface CourseSetupInput {
  code: string;
  title: string;
  description?: string;
  instructorName?: string;
  classIds?: string[];
}

export interface ChapterSetupInput {
  courseId: string;
  title: string;
  order?: number;
}

export interface LessonSetupInput {
  chapterId: string;
  title: string;
  summary?: string;
  order?: number;
}

export interface TopicSetupInput {
  courseId: string;
  chapterId: string;
  lessonId: string;
  title: string;
  description?: string;
  estimatedMinutes?: number;
  defaultQuestionCount?: number;
  defaultEasyRatio?: number;
  defaultMediumRatio?: number;
  defaultHardRatio?: number;
  defaultPassThresholdPercent?: number;
  order?: number;
}

export type QuestionDifficulty = Difficulty;

export type QuestionStatus = 'draft' | 'published' | 'archived';

export interface QuestionInput {
  topicId: string;
  difficulty: Difficulty;
  stem: string;
  options: QuestionOption[];
  correctOptionId: string;
  explanation: string;
  status?: QuestionStatus;
  externalCode?: string;
  tags?: string[];
}

export interface ManagedQuestion extends Question {
  status: QuestionStatus;
  version: number;
  externalCode?: string;
  tags?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface QuestionImportPreviewRow {
  rowNumber: number;
  externalCode?: string;
  topicId?: string;
  difficulty?: string;
  stemPreview: string;
  tags?: string[];
  isValid: boolean;
  errors: string[];
}

export interface QuestionImportPreview {
  format: 'csv' | 'json';
  totalRows: number;
  validCount: number;
  invalidCount: number;
  rows: QuestionImportPreviewRow[];
}

export interface QuestionImportCommitInput {
  format: 'csv' | 'json';
  content: string;
  defaultTopicId?: string;
  idempotencyKey?: string;
  chunkIndex?: number;
  totalChunks?: number;
  totalRows?: number;
}

export interface QuestionImportCommitResult {
  format: 'csv' | 'json';
  totalRows: number;
  importedCount: number;
  skippedInvalidCount: number;
  chunksCommitted: number;
  importJobId?: string;
  idempotencyKey?: string;
  chunkIndex?: number;
  chunkImportedCount?: number;
  totalChunks?: number;
  status?: 'in_progress' | 'completed' | 'partial' | 'failed';
  deduplicated?: boolean;
  partial?: boolean;
}
