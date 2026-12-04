import type {
  AccessRequest,
  ActiveAttemptPayload,
  AllowlistEntry,
  AllowlistInput,
  AttemptHistoryRow,
  AttemptResultPayload,
  Course,
  CreateAccessRequestInput,
  DemoClass,
  SaveResponseInput,
  SaveResponseResult,
  StartAttemptInput,
  StudentDashboardSummary,
  TeacherDashboardSummary,
  TopicWithStats,
} from '../../types/domain';

export interface BulkAddAllowlistResult {
  added: AllowlistEntry[];
  skippedDuplicates: string[];
  invalidEmails: string[];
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

  resetDemoData(): Promise<void>;
}
