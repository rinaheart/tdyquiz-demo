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
  LessonSetupInput,
  ManagedClass,
  ManagedQuestion,
  QuestionImportCommitResult,
  QuestionImportPreview,
  QuestionInput,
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
import type {
  BulkAddAllowlistResult,
  IDataService,
  QuestionListFilter,
} from '../interfaces/dataService';
import { ApiClient, ApiClientError } from './apiClient';

export class ApiDataService implements IDataService {
  private readonly client: ApiClient;

  constructor(client: ApiClient) {
    this.client = client;
  }

  public async listClasses(): Promise<DemoClass[]> {
    const res = await this.client.get<{ classes: DemoClass[] }>('/api/classes');
    return res.classes;
  }

  public async listCatalog(): Promise<Course[]> {
    const res = await this.client.get<{ courses: Course[] }>('/api/catalog');
    return res.courses;
  }

  public async listTopics(courseId?: string): Promise<TopicWithStats[]> {
    const query = courseId
      ? `?courseId=${encodeURIComponent(courseId)}`
      : '';
    const res = await this.client.get<{ topics: TopicWithStats[] }>(
      `/api/topics${query}`,
    );
    return res.topics;
  }

  public async getTopicById(topicId: string): Promise<TopicWithStats | null> {
    try {
      const res = await this.client.get<{ topic: TopicWithStats }>(
        `/api/topics/${encodeURIComponent(topicId)}`,
      );
      return res.topic;
    } catch (err) {
      if (err instanceof ApiClientError && err.status === 404) {
        return null;
      }
      throw err;
    }
  }

  public getStudentDashboard(): Promise<StudentDashboardSummary> {
    return this.client.get<StudentDashboardSummary>('/api/student/dashboard');
  }

  public startAttempt(input: StartAttemptInput): Promise<ActiveAttemptPayload> {
    return this.client.post<ActiveAttemptPayload>('/api/attempts/start', input);
  }

  public getAttempt(attemptId: string): Promise<ActiveAttemptPayload> {
    return this.client.get<ActiveAttemptPayload>(
      `/api/attempts/${encodeURIComponent(attemptId)}`,
    );
  }

  public saveResponse(input: SaveResponseInput): Promise<SaveResponseResult> {
    return this.client.put<SaveResponseResult>(
      `/api/attempts/${encodeURIComponent(input.attemptId)}/responses`,
      {
        questionId: input.questionId,
        selectedOptionId: input.selectedOptionId,
        clientRevision: input.clientRevision,
      },
    );
  }

  public async toggleFlagQuestion(
    attemptId: string,
    questionId: string,
  ): Promise<string[]> {
    const res = await this.client.post<{ flaggedQuestionIds: string[] }>(
      `/api/attempts/${encodeURIComponent(attemptId)}/flags/${encodeURIComponent(questionId)}`,
      {},
    );
    return res.flaggedQuestionIds;
  }

  public submitAttempt(attemptId: string): Promise<AttemptResultPayload> {
    return this.client.post<AttemptResultPayload>(
      `/api/attempts/${encodeURIComponent(attemptId)}/submit`,
      {},
    );
  }

  public getAttemptResult(attemptId: string): Promise<AttemptResultPayload> {
    return this.client.get<AttemptResultPayload>(
      `/api/attempts/${encodeURIComponent(attemptId)}/result`,
    );
  }

  public async listMyAttempts(): Promise<AttemptHistoryRow[]> {
    const res = await this.client.get<{ attempts: AttemptHistoryRow[] }>(
      '/api/attempts/history',
    );
    return res.attempts;
  }

  public async submitAccessRequest(
    input: CreateAccessRequestInput,
  ): Promise<AccessRequest> {
    const res = await this.client.post<{ request: AccessRequest }>(
      '/api/access-requests',
      input,
    );
    return res.request;
  }

  public async getAccessRequestByEmail(
    _email: string,
  ): Promise<AccessRequest | null> {
    const res = await this.client.get<{
      request: AccessRequest | null;
      requests?: AccessRequest[];
    }>('/api/access-requests/me');
    return res.request ?? res.requests?.[0] ?? null;
  }

  public getTeacherDashboard(): Promise<TeacherDashboardSummary> {
    return this.client.get<TeacherDashboardSummary>('/api/teacher/dashboard');
  }

  public async listAllowlist(): Promise<AllowlistEntry[]> {
    const res = await this.client.get<{ entries: AllowlistEntry[] }>(
      '/api/teacher/allowlist',
    );
    return res.entries;
  }

  public async addAllowlist(input: AllowlistInput): Promise<AllowlistEntry> {
    const res = await this.client.post<{ entry: AllowlistEntry }>(
      '/api/teacher/allowlist',
      input,
    );
    return res.entry;
  }

  public bulkAddAllowlist(
    rawEmails: string[],
    classId: string,
  ): Promise<BulkAddAllowlistResult> {
    return this.client.post<BulkAddAllowlistResult>(
      '/api/teacher/allowlist/bulk',
      {
        rawEmails,
        classId,
      },
    );
  }

  public async updateAllowlist(
    id: string,
    input: Partial<AllowlistInput>,
  ): Promise<AllowlistEntry> {
    const res = await this.client.patch<{ entry: AllowlistEntry }>(
      `/api/teacher/allowlist/${encodeURIComponent(id)}`,
      input,
    );
    return res.entry;
  }

  public async removeAllowlist(id: string): Promise<void> {
    await this.client.delete<{ ok: boolean }>(
      `/api/teacher/allowlist/${encodeURIComponent(id)}`,
    );
  }

  public async listPendingRequests(): Promise<AccessRequest[]> {
    const res = await this.client.get<{ requests: AccessRequest[] }>(
      '/api/teacher/access-requests?status=pending',
    );
    return res.requests;
  }

  public async listAllRequests(): Promise<AccessRequest[]> {
    const res = await this.client.get<{ requests: AccessRequest[] }>(
      '/api/teacher/access-requests',
    );
    return res.requests;
  }

  public async approveRequest(
    id: string,
    classId: string,
  ): Promise<AllowlistEntry> {
    const res = await this.client.post<{ entry: AllowlistEntry }>(
      `/api/teacher/access-requests/${encodeURIComponent(id)}/approve`,
      { classId },
    );
    return res.entry;
  }

  public async rejectRequest(id: string): Promise<AccessRequest> {
    const res = await this.client.post<{ request: AccessRequest }>(
      `/api/teacher/access-requests/${encodeURIComponent(id)}/reject`,
      {},
    );
    return res.request;
  }

  public async listTeacherQuestions(
    filters?: QuestionListFilter,
  ): Promise<ManagedQuestion[]> {
    const params = new URLSearchParams();
    if (filters?.topicId) params.set('topicId', filters.topicId);
    if (filters?.difficulty) params.set('difficulty', filters.difficulty);
    if (filters?.status) params.set('status', filters.status);
    if (filters?.search) params.set('search', filters.search);
    const qs = params.toString();
    const res = await this.client.get<{ questions: ManagedQuestion[] }>(
      `/api/teacher/questions${qs ? `?${qs}` : ''}`,
    );
    return res.questions;
  }

  public async createQuestion(input: QuestionInput): Promise<ManagedQuestion> {
    const res = await this.client.post<{ question: ManagedQuestion }>(
      '/api/teacher/questions',
      input,
    );
    return res.question;
  }

  public async updateQuestion(
    id: string,
    input: Partial<QuestionInput>,
  ): Promise<ManagedQuestion> {
    const res = await this.client.patch<{ question: ManagedQuestion }>(
      `/api/teacher/questions/${encodeURIComponent(id)}`,
      input,
    );
    return res.question;
  }

  public async publishQuestion(id: string): Promise<ManagedQuestion> {
    const res = await this.client.post<{ question: ManagedQuestion }>(
      `/api/teacher/questions/${encodeURIComponent(id)}/publish`,
      {},
    );
    return res.question;
  }

  public async archiveQuestion(id: string): Promise<ManagedQuestion> {
    const res = await this.client.post<{ question: ManagedQuestion }>(
      `/api/teacher/questions/${encodeURIComponent(id)}/archive`,
      {},
    );
    return res.question;
  }

  public previewQuestionImport(input: {
    format: 'csv' | 'json';
    content: string;
  }): Promise<QuestionImportPreview> {
    return this.client.post<QuestionImportPreview>(
      '/api/teacher/questions/import/preview',
      input,
    );
  }

  public commitQuestionImport(input: {
    format: 'csv' | 'json';
    content: string;
  }): Promise<QuestionImportCommitResult> {
    return this.client.post<QuestionImportCommitResult>(
      '/api/teacher/questions/import/commit',
      input,
    );
  }

  public async createClass(input: ClassInput): Promise<ManagedClass> {
    const res = await this.client.post<{ class: ManagedClass }>(
      '/api/classes',
      input,
    );
    return res.class;
  }

  public async updateClass(
    id: string,
    input: Partial<ClassInput>,
  ): Promise<ManagedClass> {
    const res = await this.client.patch<{ class: ManagedClass }>(
      `/api/classes/${encodeURIComponent(id)}`,
      input,
    );
    return res.class;
  }

  public async archiveClass(id: string): Promise<ManagedClass> {
    const res = await this.client.post<{ class: ManagedClass }>(
      `/api/classes/${encodeURIComponent(id)}/archive`,
      {},
    );
    return res.class;
  }

  public async listTeachers(): Promise<TeacherAccountSummary[]> {
    const res = await this.client.get<{ teachers: TeacherAccountSummary[] }>(
      '/api/owner/teachers',
    );
    return res.teachers;
  }

  public async assignTeacher(
    input: AssignTeacherInput,
  ): Promise<TeacherAccountSummary> {
    const res = await this.client.post<{ teacher: TeacherAccountSummary }>(
      '/api/owner/teachers',
      input,
    );
    return res.teacher;
  }

  public async createCourse(input: CourseSetupInput): Promise<Course> {
    const res = await this.client.post<{ course: Course }>(
      '/api/owner/courses',
      input,
    );
    return res.course;
  }

  public async setCourseClasses(
    courseId: string,
    classIds: string[],
  ): Promise<void> {
    await this.client.put<{ courseId: string; classIds: string[] }>(
      `/api/owner/courses/${encodeURIComponent(courseId)}/classes`,
      { classIds },
    );
  }

  public async createChapter(
    input: ChapterSetupInput,
  ): Promise<{ id: string; title: string; order: number }> {
    const res = await this.client.post<{
      chapter: { id: string; title: string; order: number };
    }>('/api/owner/chapters', input);
    return res.chapter;
  }

  public async createLesson(
    input: LessonSetupInput,
  ): Promise<{ id: string; title: string; summary: string }> {
    const res = await this.client.post<{
      lesson: { id: string; title: string; summary: string };
    }>('/api/owner/lessons', input);
    return res.lesson;
  }

  public async createTopic(input: TopicSetupInput): Promise<Topic> {
    const res = await this.client.post<{ topic: Topic }>(
      '/api/owner/topics',
      input,
    );
    return res.topic;
  }

  public async resetDemoData(): Promise<void> {
    throw new Error(
      'Chức năng Reset Demo Data không khả dụng trong chế độ Production.',
    );
  }
}
