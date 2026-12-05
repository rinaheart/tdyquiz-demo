import type {
  AccessRequest,
  ActiveAttemptPayload,
  AllowlistEntry,
  AllowlistInput,
  AssignTeacherInput,
  AttemptHistoryRow,
  AttemptResultPayload,
  ChapterSetupInput,
  ClassInput,
  Course,
  CourseSetupInput,
  CreateAccessRequestInput,
  DemoClass,
  Difficulty,
  LessonSetupInput,
  ManagedClass,
  ManagedQuestion,
  QuestionImportCommitInput,
  QuestionImportCommitResult,
  QuestionImportPreview,
  QuestionInput,
  QuestionStatus,
  SaveResponseInput,
  SaveResponseResult,
  StartAttemptInput,
  StudentDashboardSummary,
  TeacherAccountSummary,
  TeacherDashboardSummary,
  Topic,
  TopicSetupInput,
  TopicWithStats,
} from '../../types/domain';

export interface BulkAddAllowlistResult {
  added: AllowlistEntry[];
  skippedDuplicates: string[];
  invalidEmails: string[];
}

export interface QuestionListFilter {
  topicId?: string;
  difficulty?: Difficulty;
  status?: QuestionStatus;
  search?: string;
}

export interface IDataService {
  listClasses(): Promise<DemoClass[]>;
  listCatalog(): Promise<Course[]>;
  listTopics(courseId?: string): Promise<TopicWithStats[]>;
  getTopicById(topicId: string): Promise<TopicWithStats | null>;

  getStudentDashboard(): Promise<StudentDashboardSummary>;

  startAttempt(input: StartAttemptInput): Promise<ActiveAttemptPayload>;
  getAttempt(attemptId: string): Promise<ActiveAttemptPayload>;
  saveResponse(input: SaveResponseInput): Promise<SaveResponseResult>;
  toggleFlagQuestion(attemptId: string, questionId: string): Promise<string[]>;
  submitAttempt(attemptId: string): Promise<AttemptResultPayload>;
  getAttemptResult(attemptId: string): Promise<AttemptResultPayload>;
  listMyAttempts(): Promise<AttemptHistoryRow[]>;

  submitAccessRequest(input: CreateAccessRequestInput): Promise<AccessRequest>;
  getAccessRequestByEmail(email: string): Promise<AccessRequest | null>;

  // Teacher operations
  getTeacherDashboard(): Promise<TeacherDashboardSummary>;
  listAllowlist(): Promise<AllowlistEntry[]>;
  addAllowlist(input: AllowlistInput): Promise<AllowlistEntry>;
  bulkAddAllowlist(
    rawEmails: string[],
    classId: string
  ): Promise<BulkAddAllowlistResult>;
  updateAllowlist(
    id: string,
    input: Partial<AllowlistInput>
  ): Promise<AllowlistEntry>;
  removeAllowlist(id: string): Promise<void>;

  listPendingRequests(): Promise<AccessRequest[]>;
  listAllRequests(): Promise<AccessRequest[]>;
  approveRequest(id: string, classId: string): Promise<AllowlistEntry>;
  rejectRequest(id: string): Promise<AccessRequest>;

  // Question Bank CRUD & Import (Slice 4)
  listTeacherQuestions(filters?: QuestionListFilter): Promise<ManagedQuestion[]>;
  createQuestion(input: QuestionInput): Promise<ManagedQuestion>;
  updateQuestion(
    id: string,
    input: Partial<QuestionInput>
  ): Promise<ManagedQuestion>;
  publishQuestion(id: string): Promise<ManagedQuestion>;
  archiveQuestion(id: string): Promise<ManagedQuestion>;
  previewQuestionImport(input: {
    format: 'csv' | 'json';
    content: string;
    defaultTopicId?: string;
  }): Promise<QuestionImportPreview>;
  commitQuestionImport(
    input: QuestionImportCommitInput,
    options?: {
      onProgress?: (progress: {
        chunkIndex: number;
        totalChunks: number;
        importedSoFar: number;
        totalRows: number;
      }) => void;
    },
  ): Promise<QuestionImportCommitResult>;

  // Classes & Owner Setup (Slice 2 & 4)
  createClass(input: ClassInput): Promise<ManagedClass>;
  updateClass(id: string, input: Partial<ClassInput>): Promise<ManagedClass>;
  archiveClass(id: string): Promise<ManagedClass>;
  listTeachers(): Promise<TeacherAccountSummary[]>;
  assignTeacher(input: AssignTeacherInput): Promise<TeacherAccountSummary>;
  createCourse(input: CourseSetupInput): Promise<Course>;
  setCourseClasses(courseId: string, classIds: string[]): Promise<void>;
  createChapter(
    input: ChapterSetupInput
  ): Promise<{ id: string; title: string; order: number }>;
  createLesson(
    input: LessonSetupInput
  ): Promise<{ id: string; title: string; summary: string }>;
  createTopic(input: TopicSetupInput): Promise<Topic>;

  resetDemoData(): Promise<void>;
}
