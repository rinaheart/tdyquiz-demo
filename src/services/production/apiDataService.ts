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
  QuestionImportCommitInput,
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

export const CLIENT_MAX_IMPORT_ROWS_PER_CHUNK = 40;

export function splitCsvLogicalLines(rawContent: string): string[] {
  const cleaned = rawContent.replace(/^\uFEFF/, '');
  const records: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < cleaned.length; i += 1) {
    const ch = cleaned[i];
    if (ch === '"') {
      if (inQuotes && cleaned[i + 1] === '"') {
        current += '""';
        i += 1;
      } else {
        inQuotes = !inQuotes;
        current += ch;
      }
    } else if ((ch === '\n' || ch === '\r') && !inQuotes) {
      if (ch === '\r' && cleaned[i + 1] === '\n') {
        i += 1;
      }
      if (current.trim().length > 0) {
        records.push(current);
      }
      current = '';
    } else {
      current += ch;
    }
  }
  if (current.trim().length > 0) {
    records.push(current);
  }
  return records;
}

export function splitImportContentIntoChunks(
  format: 'csv' | 'json',
  content: string,
  maxRowsPerChunk = CLIENT_MAX_IMPORT_ROWS_PER_CHUNK,
): { chunks: string[]; totalRows: number } {
  const chunkLimit = Math.max(1, Math.floor(maxRowsPerChunk));
  if (format === 'json') {
    try {
      const parsed = JSON.parse(content.replace(/^\uFEFF/, '')) as unknown;
      const list = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === 'object' &&
            Array.isArray((parsed as { questions?: unknown[] }).questions)
          ? (parsed as { questions: unknown[] }).questions
          : null;
      if (!list) {
        return { chunks: [content], totalRows: 0 };
      }
      if (list.length <= chunkLimit) {
        return { chunks: [content], totalRows: list.length };
      }
      const chunks: string[] = [];
      for (let i = 0; i < list.length; i += chunkLimit) {
        chunks.push(JSON.stringify({ questions: list.slice(i, i + chunkLimit) }));
      }
      return { chunks, totalRows: list.length };
    } catch {
      return { chunks: [content], totalRows: 0 };
    }
  }

  const lines = splitCsvLogicalLines(content);
  if (lines.length <= 1) {
    return { chunks: [content], totalRows: 0 };
  }
  const header = lines[0];
  const dataLines = lines.slice(1);
  if (dataLines.length <= chunkLimit) {
    return { chunks: [content], totalRows: dataLines.length };
  }
  const chunks: string[] = [];
  for (let i = 0; i < dataLines.length; i += chunkLimit) {
    chunks.push([header, ...dataLines.slice(i, i + chunkLimit)].join('\n'));
  }
  return { chunks, totalRows: dataLines.length };
}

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
    defaultTopicId?: string;
  }): Promise<QuestionImportPreview> {
    return this.client.post<QuestionImportPreview>(
      '/api/teacher/questions/import/preview',
      input,
    );
  }

  public async commitQuestionImport(
    input: QuestionImportCommitInput,
    options?: {
      onProgress?: (progress: {
        chunkIndex: number;
        totalChunks: number;
        importedSoFar: number;
        totalRows: number;
      }) => void;
    },
  ): Promise<QuestionImportCommitResult> {
    const idempotencyKey = input.idempotencyKey ?? crypto.randomUUID();
    const hasExplicitChunk = input.chunkIndex !== undefined;
    const { chunks, totalRows } = hasExplicitChunk
      ? {
          chunks: [input.content],
          totalRows: input.totalRows ?? 0,
        }
      : splitImportContentIntoChunks(input.format, input.content);

    const totalChunks = input.totalChunks ?? chunks.length;
    let totalImported = 0;
    let totalSkipped = 0;
    let totalBatches = 0;
    let importJobId: string | undefined;
    let allDeduplicated = chunks.length > 0;

    for (let idx = 0; idx < chunks.length; idx += 1) {
      const effectiveChunkIndex = hasExplicitChunk ? (input.chunkIndex ?? 0) : idx;
      let chunkResult: QuestionImportCommitResult | null = null;
      let lastError: unknown = null;

      for (let attempt = 0; attempt < 3; attempt += 1) {
        try {
          chunkResult = await this.client.post<QuestionImportCommitResult>(
            '/api/teacher/questions/import/commit',
            {
              format: input.format,
              content: chunks[idx],
              defaultTopicId: input.defaultTopicId,
              idempotencyKey,
              chunkIndex: effectiveChunkIndex,
              totalChunks,
              ...(totalRows > 0 ? { totalRows } : {}),
            },
          );
          break;
        } catch (err) {
          lastError = err;
          const details =
            err instanceof ApiClientError &&
            err.details &&
            typeof err.details === 'object'
              ? (err.details as Record<string, unknown>)
              : null;
          const isRecoverableConflict =
            err instanceof ApiClientError &&
            err.status === 409 &&
            (details?.recoverable === true || details?.reason === 'CHUNK_IN_PROGRESS');
          const retryable =
            !(err instanceof ApiClientError) ||
            err.status >= 500 ||
            isRecoverableConflict;
          if (!retryable || attempt === 2) {
            break;
          }
        }
      }

      if (!chunkResult) {
        if (totalImported === 0 && lastError instanceof ApiClientError) {
          throw lastError;
        }
        const message =
          lastError instanceof Error
            ? lastError.message
            : 'Lỗi kết nối khi nhập dữ liệu.';
        throw new Error(
          totalImported > 0
            ? `Import bị gián đoạn tại phần ${effectiveChunkIndex + 1}/${totalChunks} (${message}). Đã lưu ${totalImported} câu ở các phần trước với idempotencyKey=${idempotencyKey}; thử lại sẽ tự bỏ qua phần đã lưu.`
            : message,
        );
      }

      importJobId = chunkResult.importJobId ?? importJobId;
      totalImported = chunkResult.importJobId
        ? chunkResult.importedCount
        : totalImported + (chunkResult.chunkImportedCount ?? chunkResult.importedCount);
      totalSkipped = chunkResult.importJobId
        ? chunkResult.skippedInvalidCount
        : totalSkipped + chunkResult.skippedInvalidCount;
      totalBatches = chunkResult.importJobId
        ? chunkResult.chunksCommitted
        : totalBatches + chunkResult.chunksCommitted;
      if (!chunkResult.deduplicated) {
        allDeduplicated = false;
      }

      options?.onProgress?.({
        chunkIndex: effectiveChunkIndex + 1,
        totalChunks,
        importedSoFar: totalImported,
        totalRows: chunkResult.totalRows || totalRows,
      });
    }

    return {
      format: input.format,
      totalRows: totalRows || totalImported + totalSkipped,
      importedCount: totalImported,
      skippedInvalidCount: totalSkipped,
      chunksCommitted: totalBatches,
      importJobId,
      idempotencyKey,
      chunkIndex: chunks.length > 1 ? chunks.length - 1 : (input.chunkIndex ?? 0),
      totalChunks,
      chunkImportedCount: totalImported,
      status: 'completed',
      deduplicated: allDeduplicated,
      partial: false,
    };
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
