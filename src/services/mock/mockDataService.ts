import { SEED_COURSES } from '../../data/seed/courses';
import { SEED_QUESTIONS } from '../../data/seed/questions';
import { SEED_CLASSES } from '../../data/seed/users';
import type {
  AccessRequest,
  ActiveAttemptPayload,
  AllowlistEntry,
  AllowlistInput,
  AppUser,
  AssignTeacherInput,
  Attempt,
  AttemptHistoryRow,
  AttemptResponse,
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
  Question,
  QuestionImportCommitInput,
  QuestionImportCommitResult,
  QuestionImportPreview,
  QuestionImportPreviewRow,
  QuestionInput,
  QuestionStatus,
  QuizConfig,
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
import {
  normalizeEscapedNewlines,
  parseCsvMatrix,
  parseSemicolonTags,
} from '../../utils/csvParser';
import {
  hasDuplicateEmail,
  isValidEmail,
  normalizeEmail,
  parseBulkEmails,
} from '../../utils/email';
import {
  DEFAULT_QUIZ_CONFIG,
  generateAttemptBlueprint,
  toStudentQuestionPayload,
} from '../../utils/quiz';
import { applyResponseRevision, gradeAttempt } from '../../utils/scoring';
import type { IAuthService } from '../interfaces/authService';
import type {
  BulkAddAllowlistResult,
  IDataService,
  QuestionListFilter,
} from '../interfaces/dataService';
import type { MockDemoStore } from './mockStore';

function createId(prefix: string): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}-${Date.now().toString(36)}-${rand}`;
}

interface TopicLookup {
  course: Course;
  chapterTitle: string;
  lessonTitle: string;
  topic: Topic;
}

export class MockDataService implements IDataService {
  private readonly store: MockDemoStore;
  private readonly authService: IAuthService;
  private readonly rng: () => number;
  private demoClasses: ManagedClass[];
  private demoCourses: Course[];
  private demoQuestions: ManagedQuestion[];

  constructor(
    store: MockDemoStore,
    authService: IAuthService,
    rng: () => number = Math.random
  ) {
    this.store = store;
    this.authService = authService;
    this.rng = rng;
    this.demoClasses = this.buildInitialDemoClasses();
    this.demoCourses = JSON.parse(JSON.stringify(SEED_COURSES)) as Course[];
    this.demoQuestions = this.buildInitialDemoQuestions();
  }

  private buildInitialDemoClasses(): ManagedClass[] {
    const nowIso = '2026-09-01T00:00:00.000Z';
    return SEED_CLASSES.map((cls) => ({
      ...cls,
      ownerTeacherId: 'al-teacher-01',
      ownerTeacherEmail: 'teacher@example.test',
      isArchived: false,
      createdAt: nowIso,
    }));
  }

  private buildInitialDemoQuestions(): ManagedQuestion[] {
    const nowIso = '2026-09-01T00:00:00.000Z';
    return (JSON.parse(JSON.stringify(SEED_QUESTIONS)) as Question[]).map(
      (q) => ({
        ...q,
        status: 'published' as QuestionStatus,
        version: 1,
        externalCode: q.externalCode ?? q.id.toUpperCase(),
        ...(q.tags && q.tags.length > 0 ? { tags: q.tags } : {}),
        createdAt: nowIso,
        updatedAt: nowIso,
      })
    );
  }

  private async requireActiveUser(): Promise<AppUser> {
    const session = await this.authService.getCurrentSession();
    if (!session || !session.user) {
      throw new Error('Bạn chưa đăng nhập hoặc tài khoản chưa được cấp quyền.');
    }
    if (session.user.accessStatus !== 'active') {
      throw new Error(
        session.user.accessStatus === 'blocked'
          ? 'Tài khoản của bạn đang bị khóa quyền truy cập.'
          : 'Tài khoản của bạn đang chờ giảng viên phê duyệt.'
      );
    }
    return session.user;
  }

  private async requireTeacher(): Promise<AppUser> {
    const user = await this.requireActiveUser();
    if (user.role !== 'teacher' && user.role !== 'owner') {
      throw new Error('Chỉ giảng viên mới có quyền thực hiện thao tác này.');
    }
    return user;
  }

  private requireValidClassId(classId: string): DemoClass {
    const found = this.demoClasses.find(
      (cls) => cls.id === classId && !cls.isArchived
    );
    if (!found) {
      throw new Error(`Mã lớp "${classId}" không tồn tại trong hệ thống.`);
    }
    return found;
  }

  private getAllTopicLookups(): TopicLookup[] {
    const list: TopicLookup[] = [];
    for (const course of this.demoCourses) {
      for (const chapter of course.chapters) {
        for (const lesson of chapter.lessons) {
          for (const topic of lesson.topics) {
            list.push({
              course,
              chapterTitle: chapter.title,
              lessonTitle: lesson.title,
              topic,
            });
          }
        }
      }
    }
    return list;
  }

  private findTopicLookup(topicId: string): TopicLookup | undefined {
    return this.getAllTopicLookups().find((item) => item.topic.id === topicId);
  }

  private getQuestionsForTopic(topicId: string): Question[] {
    return this.demoQuestions.filter(
      (q) => q.topicId === topicId && q.status === 'published'
    );
  }

  private buildTopicWithStats(
    lookup: TopicLookup,
    userId: string
  ): TopicWithStats {
    const questions = this.getQuestionsForTopic(lookup.topic.id);
    const easy = questions.filter((q) => q.difficulty === 'easy').length;
    const medium = questions.filter((q) => q.difficulty === 'medium').length;
    const hard = questions.filter((q) => q.difficulty === 'hard').length;

    const attempts = this.store
      .getAttempts()
      .filter((a) => a.userId === userId && a.topicId === lookup.topic.id);
    const results = this.store
      .getHistoryResults()
      .filter((r) => r.userId === userId && r.topicId === lookup.topic.id);

    const inProgress = attempts
      .filter((a) => a.status === 'in_progress')
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];

    const bestScorePercent =
      results.length > 0
        ? Math.max(...results.map((r) => r.scorePercent))
        : null;

    return {
      ...lookup.topic,
      courseTitle: lookup.course.title,
      chapterTitle: lookup.chapterTitle,
      lessonTitle: lookup.lessonTitle,
      questionCounts: {
        total: questions.length,
        easy,
        medium,
        hard,
      },
      completedAttemptsCount: results.length,
      bestScorePercent,
      inProgressAttemptId: inProgress?.id ?? null,
      isStudied: results.length > 0 || Boolean(inProgress),
    };
  }

  private getAccessibleCoursesForUser(user: AppUser): Course[] {
    if (user.role === 'teacher' || user.role === 'owner') {
      return this.demoCourses;
    }
    return this.demoCourses.filter((course) =>
      course.allowedClassIds.some((cid) => user.classIds.includes(cid))
    );
  }

  private buildActivePayload(
    attempt: Attempt,
    lookup: TopicLookup
  ): ActiveAttemptPayload {
    const questionMap = new Map(this.demoQuestions.map((q) => [q.id, q]));
    const questions = attempt.questionIds
      .map((qid) => {
        const question = questionMap.get(qid);
        if (!question) {
          return null;
        }
        return toStudentQuestionPayload(question, attempt.optionOrders[qid]);
      })
      .filter((q): q is NonNullable<typeof q> => q !== null);

    const responseRecords = this.store
      .getResponses()
      .filter((r) => r.attemptId === attempt.id);
    const responses: Record<string, AttemptResponse> = {};
    for (const resp of responseRecords) {
      responses[resp.questionId] = resp;
    }

    return {
      attempt,
      topic: lookup.topic,
      courseTitle: lookup.course.title,
      questions,
      responses,
    };
  }

  private buildHistoryRowsForUser(userId: string): AttemptHistoryRow[] {
    const attempts = this.store
      .getAttempts()
      .filter((a) => a.userId === userId);
    const responses = this.store.getResponses();
    const results = this.store.getHistoryResults();
    const resultByAttemptId = new Map(results.map((r) => [r.attemptId, r]));

    return attempts
      .map((attempt): AttemptHistoryRow => {
        const lookup = this.findTopicLookup(attempt.topicId);
        const result = resultByAttemptId.get(attempt.id);
        const answeredCount = responses.filter(
          (r) => r.attemptId === attempt.id && r.selectedOptionId !== null
        ).length;

        return {
          attemptId: attempt.id,
          userId: attempt.userId,
          topicId: attempt.topicId,
          topicTitle: lookup?.topic.title ?? 'Chủ đề không xác định',
          courseTitle: lookup?.course.title ?? 'Khóa học',
          status: attempt.status,
          totalQuestions: attempt.questionIds.length,
          answeredCount,
          correctCount: result ? result.correctCount : null,
          scorePercent: result ? result.scorePercent : null,
          passed: result ? result.passed : null,
          startedAt: attempt.startedAt,
          submittedAt: attempt.submittedAt,
        };
      })
      .sort((a, b) => b.startedAt.localeCompare(a.startedAt));
  }

  public async listClasses(): Promise<DemoClass[]> {
    return this.demoClasses
      .filter((cls) => !cls.isArchived)
      .map(({ id, code, name, academicYear, description }) => ({
        id,
        code,
        name,
        academicYear,
        description,
      }));
  }

  public async listCatalog(): Promise<Course[]> {
    const user = await this.requireActiveUser();
    return this.getAccessibleCoursesForUser(user);
  }

  public async listTopics(courseId?: string): Promise<TopicWithStats[]> {
    const user = await this.requireActiveUser();
    const accessibleCourseIds = new Set(
      this.getAccessibleCoursesForUser(user).map((c) => c.id)
    );

    return this.getAllTopicLookups()
      .filter((lookup) => accessibleCourseIds.has(lookup.course.id))
      .filter((lookup) => !courseId || lookup.course.id === courseId)
      .map((lookup) => this.buildTopicWithStats(lookup, user.id));
  }

  public async getTopicById(topicId: string): Promise<TopicWithStats | null> {
    const user = await this.requireActiveUser();
    const lookup = this.findTopicLookup(topicId);
    if (!lookup) {
      return null;
    }
    const accessibleCourseIds = new Set(
      this.getAccessibleCoursesForUser(user).map((c) => c.id)
    );
    if (!accessibleCourseIds.has(lookup.course.id)) {
      throw new Error('Bạn không có quyền truy cập chủ đề này.');
    }
    return this.buildTopicWithStats(lookup, user.id);
  }

  public async getStudentDashboard(): Promise<StudentDashboardSummary> {
    const user = await this.requireActiveUser();
    const courses = this.getAccessibleCoursesForUser(user);
    const topics = await this.listTopics();
    const historyRows = this.buildHistoryRowsForUser(user.id);

    const submittedRows = historyRows.filter(
      (row) => row.status === 'submitted' && row.scorePercent !== null
    );
    const inProgressAttempts = historyRows.filter(
      (row) => row.status === 'in_progress'
    );

    const averageScorePercent =
      submittedRows.length > 0
        ? Math.round(
            submittedRows.reduce((sum, row) => sum + (row.scorePercent ?? 0), 0) /
              submittedRows.length
          )
        : null;

    return {
      accessibleCoursesCount: courses.length,
      accessibleTopicsCount: topics.length,
      completedAttemptsCount: submittedRows.length,
      averageScorePercent,
      inProgressAttempts,
      recentAttempts: historyRows.slice(0, 5),
      activeTopics: topics,
    };
  }

  public async startAttempt(
    input: StartAttemptInput
  ): Promise<ActiveAttemptPayload> {
    const user = await this.requireActiveUser();
    const lookup = this.findTopicLookup(input.topicId);
    if (!lookup) {
      throw new Error('Không tìm thấy chủ đề yêu cầu.');
    }

    const accessibleCourseIds = new Set(
      this.getAccessibleCoursesForUser(user).map((c) => c.id)
    );
    if (!accessibleCourseIds.has(lookup.course.id)) {
      throw new Error('Bạn chưa được cấp quyền học chủ đề này.');
    }

    const existingAttempts = this.store.getAttempts();
    if (!input.forceNew) {
      const existingInProgress = existingAttempts
        .filter(
          (a) =>
            a.userId === user.id &&
            a.topicId === input.topicId &&
            a.status === 'in_progress'
        )
        .sort((a, b) => b.startedAt.localeCompare(a.startedAt))[0];

      if (existingInProgress) {
        return this.buildActivePayload(existingInProgress, lookup);
      }
    }

    const rawConfig = input.config as Record<string, unknown> | undefined;
    if (rawConfig && rawConfig.passThresholdPercent !== undefined) {
      throw new Error(
        'Ngưỡng đạt do hệ thống quy định theo chủ đề, client không được phép ghi đè passThresholdPercent.',
      );
    }

    const questionCount =
      input.config?.questionCount ??
      lookup.topic.defaultQuestionCount ??
      DEFAULT_QUIZ_CONFIG.questionCount;
    const ratios = input.config?.ratios ?? {
      easy: lookup.topic.defaultRatios?.easy ?? DEFAULT_QUIZ_CONFIG.ratios.easy,
      medium:
        lookup.topic.defaultRatios?.medium ?? DEFAULT_QUIZ_CONFIG.ratios.medium,
      hard: lookup.topic.defaultRatios?.hard ?? DEFAULT_QUIZ_CONFIG.ratios.hard,
    };

    if (
      !Number.isInteger(questionCount) ||
      questionCount < 1 ||
      questionCount > 100
    ) {
      throw new Error('Số lượng câu hỏi phải là số nguyên từ 1 đến 100.');
    }
    if (
      !Number.isInteger(ratios.easy) ||
      !Number.isInteger(ratios.medium) ||
      !Number.isInteger(ratios.hard) ||
      ratios.easy < 0 ||
      ratios.medium < 0 ||
      ratios.hard < 0 ||
      ratios.easy + ratios.medium + ratios.hard !== 100
    ) {
      throw new Error(
        'Tỷ lệ độ khó Dễ / Trung bình / Khó phải là số nguyên không âm có tổng bằng 100%.',
      );
    }

    const config: QuizConfig = {
      questionCount,
      ratios,
      passThresholdPercent:
        lookup.topic.defaultPassThresholdPercent ??
        DEFAULT_QUIZ_CONFIG.passThresholdPercent,
    };

    const topicQuestions = this.getQuestionsForTopic(input.topicId);
    const blueprint = generateAttemptBlueprint(topicQuestions, config, this.rng);

    const newAttempt: Attempt = {
      id: createId('att'),
      userId: user.id,
      topicId: input.topicId,
      questionIds: blueprint.questionIds,
      optionOrders: blueprint.optionOrders,
      flaggedQuestionIds: [],
      config,
      status: 'in_progress',
      startedAt: new Date().toISOString(),
      submittedAt: null,
    };

    this.store.saveAttempts([newAttempt, ...existingAttempts]);
    return this.buildActivePayload(newAttempt, lookup);
  }

  public async getAttempt(attemptId: string): Promise<ActiveAttemptPayload> {
    const user = await this.requireActiveUser();
    const attempt = this.store.getAttempts().find((a) => a.id === attemptId);
    if (!attempt) {
      throw new Error('Không tìm thấy bài làm yêu cầu.');
    }
    if (attempt.userId !== user.id) {
      throw new Error('Bạn không có quyền truy cập bài làm của tài khoản khác.');
    }
    const lookup = this.findTopicLookup(attempt.topicId);
    if (!lookup) {
      throw new Error('Không tìm thấy thông tin chủ đề của bài làm.');
    }
    return this.buildActivePayload(attempt, lookup);
  }

  public async saveResponse(
    input: SaveResponseInput
  ): Promise<SaveResponseResult> {
    const user = await this.requireActiveUser();
    const attempt = this.store
      .getAttempts()
      .find((a) => a.id === input.attemptId);

    if (!attempt) {
      throw new Error('Không tìm thấy bài làm để lưu câu trả lời.');
    }
    if (attempt.userId !== user.id) {
      throw new Error('Bạn không có quyền chỉnh sửa bài làm này.');
    }
    if (attempt.status !== 'in_progress') {
      throw new Error('Bài làm đã nộp, không thể chỉnh sửa đáp án.');
    }
    if (!attempt.questionIds.includes(input.questionId)) {
      throw new Error('Câu hỏi không thuộc bài làm hiện tại.');
    }
    if (
      !Number.isInteger(input.clientRevision) ||
      input.clientRevision < 1
    ) {
      throw new Error('Số revision không hợp lệ.');
    }

    const question = this.demoQuestions.find((q) => q.id === input.questionId);
    if (!question) {
      throw new Error('Không tìm thấy dữ liệu câu hỏi trong ngân hàng.');
    }
    if (
      input.selectedOptionId !== null &&
      !question.options.some((opt) => opt.id === input.selectedOptionId)
    ) {
      throw new Error('Đáp án đã chọn không thuộc câu hỏi này.');
    }

    const allResponses = this.store.getResponses();
    const existingIndex = allResponses.findIndex(
      (r) =>
        r.attemptId === input.attemptId && r.questionId === input.questionId
    );
    const existing = existingIndex >= 0 ? allResponses[existingIndex] : undefined;

    const result = applyResponseRevision(existing, {
      attemptId: input.attemptId,
      questionId: input.questionId,
      selectedOptionId: input.selectedOptionId,
      clientRevision: input.clientRevision,
      savedAt: new Date().toISOString(),
    });

    if (result.applied) {
      if (existingIndex >= 0) {
        allResponses[existingIndex] = result.response;
      } else {
        allResponses.push(result.response);
      }
      this.store.saveResponses(allResponses);
    }

    return result;
  }

  public async toggleFlagQuestion(
    attemptId: string,
    questionId: string
  ): Promise<string[]> {
    const user = await this.requireActiveUser();
    const attempts = this.store.getAttempts();
    const index = attempts.findIndex((a) => a.id === attemptId);
    if (index < 0) {
      throw new Error('Không tìm thấy bài làm.');
    }
    const attempt = attempts[index];
    if (attempt.userId !== user.id) {
      throw new Error('Bạn không có quyền chỉnh sửa bài làm này.');
    }
    if (attempt.status !== 'in_progress') {
      throw new Error('Bài làm đã nộp, không thể thay đổi đánh dấu câu hỏi.');
    }
    if (!attempt.questionIds.includes(questionId)) {
      throw new Error('Câu hỏi không thuộc bài làm hiện tại.');
    }

    const validQuestionSet = new Set(attempt.questionIds);
    const currentValidFlags = attempt.flaggedQuestionIds.filter((id) =>
      validQuestionSet.has(id)
    );
    const exists = currentValidFlags.includes(questionId);
    const updatedFlags = exists
      ? currentValidFlags.filter((id) => id !== questionId)
      : [...currentValidFlags, questionId];

    attempts[index] = {
      ...attempt,
      flaggedQuestionIds: updatedFlags,
    };
    this.store.saveAttempts(attempts);
    return updatedFlags;
  }

  public async submitAttempt(attemptId: string): Promise<AttemptResultPayload> {
    const user = await this.requireActiveUser();
    const attempts = this.store.getAttempts();
    const attemptIndex = attempts.findIndex((a) => a.id === attemptId);
    if (attemptIndex < 0) {
      throw new Error('Không tìm thấy bài làm cần nộp.');
    }
    const attempt = attempts[attemptIndex];
    if (attempt.userId !== user.id) {
      throw new Error('Bạn không có quyền nộp bài làm này.');
    }

    // Idempotent check: if already submitted, return existing result without duplicating
    const existingResults = this.store.getHistoryResults();
    const existingResult = existingResults.find(
      (r) => r.attemptId === attemptId
    );
    if (attempt.status === 'submitted' && existingResult) {
      return existingResult;
    }

    const lookup = this.findTopicLookup(attempt.topicId);
    const responses = this.store
      .getResponses()
      .filter((r) => r.attemptId === attempt.id);
    const submittedAt = attempt.submittedAt ?? new Date().toISOString();

    const graded = gradeAttempt({
      attempt,
      topicTitle: lookup?.topic.title ?? 'Chủ đề',
      courseTitle: lookup?.course.title ?? 'Khóa học',
      questionBank: this.demoQuestions,
      responses,
      submittedAt,
    });

    attempts[attemptIndex] = {
      ...attempt,
      status: 'submitted',
      submittedAt,
    };
    this.store.saveAttempts(attempts);

    const dedupedResults = existingResults.filter(
      (r) => r.attemptId !== attemptId
    );
    this.store.saveHistoryResults([graded, ...dedupedResults]);

    return graded;
  }

  public async getAttemptResult(
    attemptId: string
  ): Promise<AttemptResultPayload> {
    const user = await this.requireActiveUser();
    const result = this.store
      .getHistoryResults()
      .find((r) => r.attemptId === attemptId);

    if (!result) {
      throw new Error('Không tìm thấy kết quả bài làm.');
    }
    if (
      result.userId !== user.id &&
      user.role !== 'teacher' &&
      user.role !== 'owner'
    ) {
      throw new Error('Bạn không có quyền xem kết quả bài làm của người khác.');
    }
    return result;
  }

  public async listMyAttempts(): Promise<AttemptHistoryRow[]> {
    const user = await this.requireActiveUser();
    return this.buildHistoryRowsForUser(user.id);
  }

  public async submitAccessRequest(
    input: CreateAccessRequestInput
  ): Promise<AccessRequest> {
    const email = normalizeEmail(input.email);
    if (!isValidEmail(email)) {
      throw new Error('Địa chỉ email không hợp lệ.');
    }
    const displayName = input.displayName.trim();
    if (displayName.length < 2) {
      throw new Error('Vui lòng nhập họ tên đầy đủ (tối thiểu 2 ký tự).');
    }
    this.requireValidClassId(input.requestedClassId);

    const allowlist = this.store.getAllowlist();
    const existingAllow = allowlist.find(
      (entry) => normalizeEmail(entry.email) === email
    );
    if (existingAllow?.status === 'blocked') {
      throw new Error(
        'Email này đang bị khóa truy cập. Vui lòng liên hệ giảng viên.'
      );
    }
    if (existingAllow?.status === 'active') {
      throw new Error('Email này đã được duyệt truy cập.');
    }

    const requests = this.store.getRequests();
    const existingPendingIndex = requests.findIndex(
      (req) => normalizeEmail(req.email) === email && req.status === 'pending'
    );

    if (existingPendingIndex >= 0) {
      const updated: AccessRequest = {
        ...requests[existingPendingIndex],
        displayName,
        studentCode: input.studentCode?.trim() || undefined,
        requestedClassId: input.requestedClassId,
        note: input.note?.trim() || undefined,
      };
      requests[existingPendingIndex] = updated;
      this.store.saveRequests(requests);
      await this.authService.refreshSession();
      return updated;
    }

    const created: AccessRequest = {
      id: createId('req'),
      email,
      displayName,
      studentCode: input.studentCode?.trim() || undefined,
      requestedClassId: input.requestedClassId,
      status: 'pending',
      createdAt: new Date().toISOString(),
      reviewedAt: null,
      reviewedBy: null,
      note: input.note?.trim() || undefined,
    };

    this.store.saveRequests([created, ...requests]);
    await this.authService.refreshSession();
    return created;
  }

  public async getAccessRequestByEmail(
    rawEmail: string
  ): Promise<AccessRequest | null> {
    const email = normalizeEmail(rawEmail);
    const requests = this.store
      .getRequests()
      .filter((r) => normalizeEmail(r.email) === email)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    return requests[0] ?? null;
  }

  // =========================================================================
  // TEACHER OPERATIONS
  // =========================================================================

  public async getTeacherDashboard(): Promise<TeacherDashboardSummary> {
    await this.requireTeacher();
    const allowlist = this.store.getAllowlist();
    const requests = this.store.getRequests();
    const attempts = this.store.getAttempts();
    const topics = this.getAllTopicLookups();

    const students = allowlist.filter((e) => e.role === 'student');

    return {
      classesCount: this.demoClasses.filter((c) => !c.isArchived).length,
      totalStudentsCount: students.length,
      activeAccountsCount: students.filter((s) => s.status === 'active').length,
      blockedAccountsCount: students.filter((s) => s.status === 'blocked')
        .length,
      pendingRequestsCount: requests.filter((r) => r.status === 'pending')
        .length,
      topicsCount: topics.length,
      totalDemoAttemptsCount: attempts.length,
      submittedDemoAttemptsCount: attempts.filter(
        (a) => a.status === 'submitted'
      ).length,
    };
  }

  public async listAllowlist(): Promise<AllowlistEntry[]> {
    await this.requireTeacher();
    return this.store
      .getAllowlist()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async addAllowlist(input: AllowlistInput): Promise<AllowlistEntry> {
    const teacher = await this.requireTeacher();
    const email = normalizeEmail(input.email);
    if (!isValidEmail(email)) {
      throw new Error('Địa chỉ email không hợp lệ.');
    }
    this.requireValidClassId(input.classId);

    if (input.role === 'teacher') {
      throw new Error(
        'Không thể tự tạo thêm tài khoản Giảng viên từ Accept List sinh viên.'
      );
    }

    const entries = this.store.getAllowlist();
    if (hasDuplicateEmail(entries, email)) {
      throw new Error(`Email "${email}" đã tồn tại trong Accept List.`);
    }

    const now = new Date().toISOString();
    const status = input.status ?? 'active';
    const entry: AllowlistEntry = {
      id: createId('al'),
      email,
      displayName: input.displayName.trim() || email.split('@')[0],
      studentCode: input.studentCode?.trim() || undefined,
      classId: input.classId,
      role: 'student',
      status,
      createdAt: now,
      approvedAt: status === 'active' ? now : null,
      approvedBy: status === 'active' ? teacher.email : null,
    };

    this.store.saveAllowlist([entry, ...entries]);

    // Keep pending access requests consistent with newly added active/blocked allowlist entry
    if (status === 'active' || status === 'blocked') {
      const requests = this.store.getRequests();
      let changed = false;
      const updatedRequests = requests.map((req) => {
        if (normalizeEmail(req.email) === email && req.status === 'pending') {
          changed = true;
          return {
            ...req,
            requestedClassId: input.classId,
            status: status === 'active' ? ('approved' as const) : ('rejected' as const),
            reviewedAt: now,
            reviewedBy: teacher.email,
          };
        }
        return req;
      });
      if (changed) {
        this.store.saveRequests(updatedRequests);
      }
    }

    return entry;
  }

  public async bulkAddAllowlist(
    rawEmails: string[],
    classId: string
  ): Promise<BulkAddAllowlistResult> {
    const teacher = await this.requireTeacher();
    this.requireValidClassId(classId);

    const entries = this.store.getAllowlist();
    const parsed = parseBulkEmails(rawEmails.join('\n'), entries);
    const now = new Date().toISOString();

    const added: AllowlistEntry[] = parsed.validEmails.map((email) => ({
      id: createId('al'),
      email,
      displayName: email.split('@')[0],
      classId,
      role: 'student',
      status: 'active',
      createdAt: now,
      approvedAt: now,
      approvedBy: teacher.email,
    }));

    if (added.length > 0) {
      this.store.saveAllowlist([...added, ...entries]);
      const addedSet = new Set(added.map((e) => e.email));
      const requests = this.store.getRequests();
      const updatedRequests = requests.map((req) =>
        req.status === 'pending' && addedSet.has(normalizeEmail(req.email))
          ? {
              ...req,
              requestedClassId: classId,
              status: 'approved' as const,
              reviewedAt: now,
              reviewedBy: teacher.email,
            }
          : req
      );
      this.store.saveRequests(updatedRequests);
    }

    return {
      added,
      skippedDuplicates: [
        ...parsed.duplicateInInput,
        ...parsed.duplicateInAllowlist,
      ],
      invalidEmails: parsed.invalidLines,
    };
  }

  public async updateAllowlist(
    id: string,
    input: Partial<AllowlistInput>
  ): Promise<AllowlistEntry> {
    const teacher = await this.requireTeacher();
    const entries = this.store.getAllowlist();
    const index = entries.findIndex((e) => e.id === id);
    if (index < 0) {
      throw new Error('Không tìm thấy tài khoản trong Accept List.');
    }

    const current = entries[index];

    if (input.role !== undefined && input.role !== current.role) {
      throw new Error('Không được phép thay đổi vai trò tài khoản tùy tiện.');
    }

    if (
      normalizeEmail(current.email) === normalizeEmail(teacher.email) &&
      input.status &&
      input.status !== 'active'
    ) {
      throw new Error('Không thể tự khóa tài khoản giảng viên đang đăng nhập.');
    }

    if (input.classId !== undefined) {
      this.requireValidClassId(input.classId);
    }

    let nextEmail = current.email;
    if (input.email !== undefined) {
      const normalized = normalizeEmail(input.email);
      if (!isValidEmail(normalized)) {
        throw new Error('Địa chỉ email không hợp lệ.');
      }
      if (
        normalizeEmail(current.email) === normalizeEmail(teacher.email) &&
        normalized !== normalizeEmail(current.email)
      ) {
        throw new Error(
          'Không thể đổi email của tài khoản giảng viên đang đăng nhập.'
        );
      }
      if (hasDuplicateEmail(entries, normalized, id)) {
        throw new Error(`Email "${normalized}" đã tồn tại trong Accept List.`);
      }
      nextEmail = normalized;
    }

    const nextStatus = input.status ?? current.status;
    const nextClassId = input.classId ?? current.classId;
    const now = new Date().toISOString();
    const updated: AllowlistEntry = {
      ...current,
      email: nextEmail,
      displayName:
        input.displayName !== undefined
          ? input.displayName.trim() || current.displayName
          : current.displayName,
      studentCode:
        input.studentCode !== undefined
          ? input.studentCode.trim() || undefined
          : current.studentCode,
      classId: nextClassId,
      role: current.role,
      status: nextStatus,
      approvedAt:
        nextStatus === 'active'
          ? current.approvedAt ?? now
          : current.approvedAt,
      approvedBy:
        nextStatus === 'active'
          ? current.approvedBy ?? teacher.email
          : current.approvedBy,
    };

    entries[index] = updated;
    this.store.saveAllowlist(entries);

    // Keep any pending request for this email synchronized when activated/blocked
    if (nextStatus === 'active' || nextStatus === 'blocked') {
      const requests = this.store.getRequests();
      let changed = false;
      const updatedRequests = requests.map((req) => {
        if (
          normalizeEmail(req.email) === normalizeEmail(nextEmail) &&
          req.status === 'pending'
        ) {
          changed = true;
          return {
            ...req,
            requestedClassId: nextClassId,
            status:
              nextStatus === 'active'
                ? ('approved' as const)
                : ('rejected' as const),
            reviewedAt: now,
            reviewedBy: teacher.email,
          };
        }
        return req;
      });
      if (changed) {
        this.store.saveRequests(updatedRequests);
      }
    }

    return updated;
  }

  public async removeAllowlist(id: string): Promise<void> {
    const teacher = await this.requireTeacher();
    const entries = this.store.getAllowlist();
    const target = entries.find((e) => e.id === id);
    if (!target) {
      return;
    }
    if (normalizeEmail(target.email) === normalizeEmail(teacher.email)) {
      throw new Error('Không thể xóa tài khoản giảng viên đang đăng nhập.');
    }
    if (target.role === 'teacher') {
      throw new Error('Không thể xóa tài khoản Giảng viên từ Accept List.');
    }
    this.store.saveAllowlist(entries.filter((e) => e.id !== id));
  }

  public async listPendingRequests(): Promise<AccessRequest[]> {
    await this.requireTeacher();
    return this.store
      .getRequests()
      .filter((r) => r.status === 'pending')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async listAllRequests(): Promise<AccessRequest[]> {
    await this.requireTeacher();
    return this.store
      .getRequests()
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  }

  public async approveRequest(
    id: string,
    classId: string
  ): Promise<AllowlistEntry> {
    const teacher = await this.requireTeacher();
    this.requireValidClassId(classId);

    const requests = this.store.getRequests();
    const reqIndex = requests.findIndex((r) => r.id === id);
    if (reqIndex < 0) {
      throw new Error('Không tìm thấy yêu cầu truy cập.');
    }

    const request = requests[reqIndex];
    if (request.status !== 'pending') {
      throw new Error('Yêu cầu này đã được xử lý trước đó, không thể duyệt lại.');
    }

    const allowlist = this.store.getAllowlist();
    const normalizedEmail = normalizeEmail(request.email);
    const existingIndex = allowlist.findIndex(
      (e) => normalizeEmail(e.email) === normalizedEmail
    );

    if (
      existingIndex >= 0 &&
      allowlist[existingIndex].status === 'blocked'
    ) {
      throw new Error(
        'Tài khoản này đang bị khóa trong Accept List. Hãy kích hoạt lại trực tiếp tại mục Accept List nếu cần.'
      );
    }

    const now = new Date().toISOString();
    requests[reqIndex] = {
      ...request,
      email: normalizedEmail,
      requestedClassId: classId,
      status: 'approved',
      reviewedAt: now,
      reviewedBy: teacher.email,
    };

    let resultEntry: AllowlistEntry;
    if (existingIndex >= 0) {
      resultEntry = {
        ...allowlist[existingIndex],
        email: normalizedEmail,
        displayName: request.displayName,
        studentCode: request.studentCode ?? allowlist[existingIndex].studentCode,
        classId,
        status: 'active',
        approvedAt: now,
        approvedBy: teacher.email,
      };
      allowlist[existingIndex] = resultEntry;
      this.store.saveAllowlist(allowlist);
    } else {
      resultEntry = {
        id: createId('al'),
        email: normalizedEmail,
        displayName: request.displayName,
        studentCode: request.studentCode,
        classId,
        role: 'student',
        status: 'active',
        createdAt: request.createdAt,
        approvedAt: now,
        approvedBy: teacher.email,
      };
      this.store.saveAllowlist([resultEntry, ...allowlist]);
    }

    this.store.saveRequests(requests);
    return resultEntry;
  }

  public async rejectRequest(id: string): Promise<AccessRequest> {
    const teacher = await this.requireTeacher();
    const requests = this.store.getRequests();
    const reqIndex = requests.findIndex((r) => r.id === id);
    if (reqIndex < 0) {
      throw new Error('Không tìm thấy yêu cầu truy cập.');
    }

    const current = requests[reqIndex];
    if (current.status !== 'pending') {
      throw new Error('Yêu cầu này đã được xử lý trước đó, không thể từ chối lại.');
    }

    const now = new Date().toISOString();
    const normalizedEmail = normalizeEmail(current.email);
    const updated: AccessRequest = {
      ...current,
      email: normalizedEmail,
      status: 'rejected',
      reviewedAt: now,
      reviewedBy: teacher.email,
    };
    requests[reqIndex] = updated;
    this.store.saveRequests(requests);

    // Keep Allowlist consistent: remove any stale pending student entry for the rejected email
    const allowlist = this.store.getAllowlist();
    const filteredAllowlist = allowlist.filter(
      (entry) =>
        !(
          normalizeEmail(entry.email) === normalizedEmail &&
          entry.role === 'student' &&
          entry.status === 'pending'
        )
    );
    if (filteredAllowlist.length !== allowlist.length) {
      this.store.saveAllowlist(filteredAllowlist);
    }

    return updated;
  }

  public async listTeacherQuestions(
    filters?: QuestionListFilter
  ): Promise<ManagedQuestion[]> {
    await this.requireTeacher();
    const searchLower = filters?.search?.trim().toLowerCase() ?? '';
    return this.demoQuestions.filter((q) => {
      if (filters?.topicId && q.topicId !== filters.topicId) return false;
      if (filters?.difficulty && q.difficulty !== filters.difficulty) {
        return false;
      }
      if (filters?.status && q.status !== filters.status) return false;
      if (searchLower) {
        const hay = `${q.stem} ${q.explanation} ${q.externalCode ?? ''} ${(q.tags ?? []).join(' ')}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    });
  }

  public async createQuestion(input: QuestionInput): Promise<ManagedQuestion> {
    await this.requireTeacher();
    if (!this.findTopicLookup(input.topicId)) {
      throw new Error('Chủ đề được chọn không tồn tại.');
    }
    const nowIso = new Date().toISOString();
    const created: ManagedQuestion = {
      id: createId('q'),
      topicId: input.topicId.trim(),
      difficulty: input.difficulty,
      stem: normalizeEscapedNewlines(input.stem).trim(),
      options: input.options.map((o) => ({
        id: o.id.trim().toUpperCase(),
        text: normalizeEscapedNewlines(o.text).trim(),
      })),
      correctOptionId: input.correctOptionId.trim().toUpperCase(),
      explanation: normalizeEscapedNewlines(input.explanation).trim(),
      status: input.status ?? 'published',
      version: 1,
      externalCode: input.externalCode?.trim() || undefined,
      ...(input.tags && input.tags.length > 0 ? { tags: input.tags } : {}),
      createdAt: nowIso,
      updatedAt: nowIso,
    };
    this.demoQuestions = [created, ...this.demoQuestions];
    return created;
  }

  public async updateQuestion(
    id: string,
    input: Partial<QuestionInput>
  ): Promise<ManagedQuestion> {
    await this.requireTeacher();
    const idx = this.demoQuestions.findIndex((q) => q.id === id);
    if (idx < 0) {
      throw new Error('Không tìm thấy câu hỏi.');
    }
    const cur = this.demoQuestions[idx];
    const updated: ManagedQuestion = {
      ...cur,
      topicId: input.topicId !== undefined ? input.topicId.trim() : cur.topicId,
      difficulty: input.difficulty ?? cur.difficulty,
      stem:
        input.stem !== undefined
          ? normalizeEscapedNewlines(input.stem).trim()
          : cur.stem,
      options:
        input.options !== undefined
          ? input.options.map((o) => ({
              id: o.id.trim().toUpperCase(),
              text: normalizeEscapedNewlines(o.text).trim(),
            }))
          : cur.options,
      correctOptionId:
        input.correctOptionId !== undefined
          ? input.correctOptionId.trim().toUpperCase()
          : cur.correctOptionId,
      explanation:
        input.explanation !== undefined
          ? normalizeEscapedNewlines(input.explanation).trim()
          : cur.explanation,
      status: input.status ?? cur.status,
      externalCode:
        input.externalCode !== undefined
          ? input.externalCode.trim() || undefined
          : cur.externalCode,
      tags: input.tags !== undefined ? input.tags : cur.tags,
      version: cur.version + 1,
      updatedAt: new Date().toISOString(),
    };
    this.demoQuestions[idx] = updated;
    return updated;
  }

  public async publishQuestion(id: string): Promise<ManagedQuestion> {
    return this.updateQuestion(id, { status: 'published' });
  }

  public async archiveQuestion(id: string): Promise<ManagedQuestion> {
    return this.updateQuestion(id, { status: 'archived' });
  }

  private parseDemoImportItems(input: {
    format: 'csv' | 'json';
    content: string;
    defaultTopicId?: string;
  }): {
    preview: QuestionImportPreview;
    validInputs: QuestionInput[];
  } {
    const validTopics = new Set(this.getAllTopicLookups().map((t) => t.topic.id));
    const resolveTopicId = (explicitTopicId: string, topicCode: string): string => {
      if (explicitTopicId) return explicitTopicId;
      if (topicCode) {
        if (validTopics.has(topicCode)) return topicCode;
        if (input.defaultTopicId?.trim()) return input.defaultTopicId.trim();
        return topicCode;
      }
      return (input.defaultTopicId ?? '').trim();
    };

    const existingExternalCodes = new Set(
      this.demoQuestions
        .map((q) => q.externalCode?.trim())
        .filter((code): code is string => Boolean(code)),
    );
    const seenExternalCodes = new Set<string>();
    const rows: QuestionImportPreviewRow[] = [];
    const validInputs: QuestionInput[] = [];

    const pushValidatedRow = (params: {
      rowNumber: number;
      topicId: string;
      difficulty: Difficulty;
      stem: string;
      options: { id: string; text: string }[];
      correctOptionId: string;
      explanation: string;
      externalCode?: string;
      status: QuestionStatus;
      tags: string[];
    }) => {
      const errors: string[] = [];
      if (!params.topicId || !validTopics.has(params.topicId)) {
        errors.push(`Topic "${params.topicId}" không tồn tại`);
      }
      if (
        params.difficulty !== 'easy' &&
        params.difficulty !== 'medium' &&
        params.difficulty !== 'hard'
      ) {
        errors.push('Độ khó không hợp lệ');
      }
      if (params.stem.length < 3) {
        errors.push('Nội dung câu hỏi quá ngắn');
      }
      if (params.options.length !== 4 || params.options.some((o) => !o.id || !o.text)) {
        errors.push('Mỗi câu hỏi cần đủ 4 phương án A, B, C, D');
      }
      if (!params.options.some((o) => o.id === params.correctOptionId)) {
        errors.push('Đáp án đúng không khớp phương án');
      }
      if (params.externalCode) {
        if (existingExternalCodes.has(params.externalCode)) {
          errors.push(`Mã external_code "${params.externalCode}" đã tồn tại`);
        } else if (seenExternalCodes.has(params.externalCode)) {
          errors.push(`Mã external_code "${params.externalCode}" bị trùng trong tệp nhập`);
        }
      }

      const isValid = errors.length === 0;
      if (isValid && params.externalCode) {
        seenExternalCodes.add(params.externalCode);
      }
      rows.push({
        rowNumber: params.rowNumber,
        externalCode: params.externalCode,
        topicId: params.topicId,
        difficulty: params.difficulty,
        stemPreview: params.stem.replace(/\s+/g, ' ').trim().slice(0, 90),
        ...(params.tags.length > 0 ? { tags: params.tags } : {}),
        isValid,
        errors,
      });
      if (isValid) {
        validInputs.push({
          topicId: params.topicId,
          difficulty: params.difficulty,
          stem: params.stem,
          options: params.options,
          correctOptionId: params.correctOptionId,
          explanation: params.explanation || 'Đáp án đúng đã được xác nhận.',
          status: params.status,
          externalCode: params.externalCode,
          ...(params.tags.length > 0 ? { tags: params.tags } : {}),
        });
      }
    };

    if (input.format === 'json') {
      let parsed: unknown;
      try {
        parsed = JSON.parse(input.content.replace(/^\uFEFF/, ''));
      } catch {
        throw new Error('Nội dung JSON không hợp lệ.');
      }
      const list = Array.isArray(parsed)
        ? parsed
        : parsed &&
            typeof parsed === 'object' &&
            Array.isArray((parsed as { questions?: unknown[] }).questions)
          ? (parsed as { questions: unknown[] }).questions
          : [];
      list.forEach((raw, idx) => {
        const rec = (raw ?? {}) as Record<string, unknown>;
        const explicitTopicId = String(rec.topicId ?? rec.topic_id ?? '').trim();
        const topicCode = String(rec.topic ?? '').trim();
        const topicId = resolveTopicId(explicitTopicId, topicCode);
        const difficulty = String(rec.difficulty ?? '').trim().toLowerCase() as Difficulty;
        const stem = normalizeEscapedNewlines(
          String(rec.stem ?? rec.question_text ?? rec.questionText ?? ''),
        ).trim();
        const options = Array.isArray(rec.options)
          ? rec.options.map((o, optIdx) => {
              const opt = (o ?? {}) as Record<string, unknown>;
              const fallbackId = ['A', 'B', 'C', 'D'][optIdx] ?? `O${optIdx + 1}`;
              return {
                id: String(opt.id ?? fallbackId).trim().toUpperCase(),
                text: normalizeEscapedNewlines(String(opt.text ?? '')).trim(),
              };
            })
          : [
              { id: 'A', text: normalizeEscapedNewlines(String(rec.option_a ?? rec.optionA ?? '')).trim() },
              { id: 'B', text: normalizeEscapedNewlines(String(rec.option_b ?? rec.optionB ?? '')).trim() },
              { id: 'C', text: normalizeEscapedNewlines(String(rec.option_c ?? rec.optionC ?? '')).trim() },
              { id: 'D', text: normalizeEscapedNewlines(String(rec.option_d ?? rec.optionD ?? '')).trim() },
            ].filter((o) => o.text.length > 0);
        const correctOptionId = String(
          rec.correctOptionId ??
            rec.correct_option_id ??
            rec.correct_option ??
            rec.correctOption ??
            '',
        )
          .trim()
          .toUpperCase();
        const explanation = normalizeEscapedNewlines(String(rec.explanation ?? '')).trim();
        const rawCode = rec.externalCode ?? rec.external_code;
        const externalCode =
          rawCode !== undefined && rawCode !== null
            ? String(rawCode).trim() || undefined
            : undefined;
        const status = (
          rec.status === 'draft' || rec.status === 'archived'
            ? rec.status
            : 'published'
        ) as QuestionStatus;
        const tags = parseSemicolonTags(rec.tags);

        pushValidatedRow({
          rowNumber: idx + 1,
          topicId,
          difficulty,
          stem,
          options,
          correctOptionId,
          explanation,
          externalCode,
          status,
          tags,
        });
      });
    } else {
      const matrix = parseCsvMatrix(input.content);
      if (matrix.length < 2) {
        return {
          preview: {
            format: 'csv',
            totalRows: 0,
            validCount: 0,
            invalidCount: 0,
            rows: [],
          },
          validInputs: [],
        };
      }

      const headers = matrix[0].map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase());
      for (let i = 1; i < matrix.length; i += 1) {
        const cols = matrix[i];
        const rowMap: Record<string, string> = {};
        headers.forEach((h, idx) => {
          rowMap[h] = (cols[idx] ?? '').trim();
        });
        const explicitTopicId = (rowMap.topic_id || rowMap.topicid || '').trim();
        const topicCode = (rowMap.topic || '').trim();
        const topicId = resolveTopicId(explicitTopicId, topicCode);
        const difficulty = (rowMap.difficulty ?? '').trim().toLowerCase() as Difficulty;
        const stem = normalizeEscapedNewlines(
          rowMap.stem || rowMap.question_text || rowMap.questiontext || '',
        ).trim();
        const options = [
          { id: 'A', text: normalizeEscapedNewlines(rowMap.option_a || rowMap.optiona || '').trim() },
          { id: 'B', text: normalizeEscapedNewlines(rowMap.option_b || rowMap.optionb || '').trim() },
          { id: 'C', text: normalizeEscapedNewlines(rowMap.option_c || rowMap.optionc || '').trim() },
          { id: 'D', text: normalizeEscapedNewlines(rowMap.option_d || rowMap.optiond || '').trim() },
        ].filter((o) => o.text.length > 0);
        const correctOptionId = (
          rowMap.correct_option_id ||
          rowMap.correct_option ||
          rowMap.correctoptionid ||
          rowMap.correctoption ||
          ''
        )
          .trim()
          .toUpperCase();
        const explanation = normalizeEscapedNewlines(rowMap.explanation ?? '').trim();
        const externalCode = (rowMap.external_code || rowMap.externalcode || '').trim() || undefined;
        const status = (
          rowMap.status === 'draft' || rowMap.status === 'archived'
            ? rowMap.status
            : 'published'
        ) as QuestionStatus;
        const tags = parseSemicolonTags(rowMap.tags);

        pushValidatedRow({
          rowNumber: i,
          topicId,
          difficulty,
          stem,
          options,
          correctOptionId,
          explanation,
          externalCode,
          status,
          tags,
        });
      }
    }

    const validCount = rows.filter((r) => r.isValid).length;
    return {
      preview: {
        format: input.format,
        totalRows: rows.length,
        validCount,
        invalidCount: rows.length - validCount,
        rows,
      },
      validInputs,
    };
  }

  public async previewQuestionImport(input: {
    format: 'csv' | 'json';
    content: string;
    defaultTopicId?: string;
  }): Promise<QuestionImportPreview> {
    await this.requireTeacher();
    return this.parseDemoImportItems(input).preview;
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
    await this.requireTeacher();
    const { preview, validInputs } = this.parseDemoImportItems(input);
    for (const item of validInputs) {
      await this.createQuestion(item);
    }
    options?.onProgress?.({
      chunkIndex: 1,
      totalChunks: 1,
      importedSoFar: validInputs.length,
      totalRows: preview.totalRows,
    });
    return {
      format: input.format,
      totalRows: preview.totalRows,
      importedCount: validInputs.length,
      skippedInvalidCount: preview.invalidCount,
      chunksCommitted: validInputs.length > 0 ? 1 : 0,
      idempotencyKey: input.idempotencyKey,
      totalChunks: 1,
      chunkIndex: 0,
      chunkImportedCount: validInputs.length,
    };
  }

  public async createClass(input: ClassInput): Promise<ManagedClass> {
    const teacher = await this.requireTeacher();
    const code = input.code.trim().toUpperCase();
    const name = input.name.trim();
    const academicYear = input.academicYear.trim();
    const description = (input.description ?? '').trim();
    if (!code || !name || !academicYear) {
      throw new Error('Mã lớp, tên lớp và năm học không được để trống.');
    }
    if (
      this.demoClasses.some((c) => c.code.toUpperCase() === code)
    ) {
      throw new Error(`Mã lớp "${code}" đã tồn tại.`);
    }
    const created: ManagedClass = {
      id: createId('cls'),
      code,
      name,
      academicYear,
      description,
      ownerTeacherId: input.ownerTeacherId ?? teacher.id,
      ownerTeacherEmail: teacher.email,
      isArchived: false,
      createdAt: new Date().toISOString(),
    };
    this.demoClasses = [...this.demoClasses, created];
    return created;
  }

  public async updateClass(
    id: string,
    input: Partial<ClassInput>
  ): Promise<ManagedClass> {
    await this.requireTeacher();
    const idx = this.demoClasses.findIndex((c) => c.id === id);
    if (idx < 0) {
      throw new Error('Không tìm thấy lớp học.');
    }
    const cur = this.demoClasses[idx];
    const updated: ManagedClass = {
      ...cur,
      code: input.code !== undefined ? input.code.trim().toUpperCase() : cur.code,
      name: input.name !== undefined ? input.name.trim() : cur.name,
      academicYear:
        input.academicYear !== undefined
          ? input.academicYear.trim()
          : cur.academicYear,
      description:
        input.description !== undefined
          ? input.description.trim()
          : cur.description,
      ownerTeacherId:
        input.ownerTeacherId !== undefined
          ? input.ownerTeacherId
          : cur.ownerTeacherId,
    };
    this.demoClasses[idx] = updated;
    return updated;
  }

  public async archiveClass(id: string): Promise<ManagedClass> {
    await this.requireTeacher();
    const idx = this.demoClasses.findIndex((c) => c.id === id);
    if (idx < 0) {
      throw new Error('Không tìm thấy lớp học.');
    }
    this.demoClasses[idx] = { ...this.demoClasses[idx], isArchived: true };
    return this.demoClasses[idx];
  }

  public async listTeachers(): Promise<TeacherAccountSummary[]> {
    await this.requireTeacher();
    return this.store
      .getAllowlist()
      .filter((e) => e.role === 'teacher' || e.role === 'owner')
      .map((e) => ({
        id: e.id,
        email: e.email,
        displayName: e.displayName,
        role: e.role,
        accessStatus: e.status,
        assignedClassIds: e.classId ? [e.classId] : [],
      }));
  }

  public async assignTeacher(
    input: AssignTeacherInput
  ): Promise<TeacherAccountSummary> {
    const current = await this.requireTeacher();
    const email = normalizeEmail(input.email);
    if (!isValidEmail(email)) {
      throw new Error('Địa chỉ email giảng viên không hợp lệ.');
    }
    const allowlist = this.store.getAllowlist();
    const idx = allowlist.findIndex((e) => normalizeEmail(e.email) === email);
    const now = new Date().toISOString();
    const targetRole = input.role === 'student' ? 'student' : 'teacher';
    const classId =
      input.assignClassIds?.[0] ?? this.demoClasses[0]?.id ?? 'cls-yk24a';

    let savedEntry: AllowlistEntry;
    if (idx >= 0) {
      savedEntry = {
        ...allowlist[idx],
        role: targetRole,
        status: 'active',
        displayName: input.displayName?.trim() || allowlist[idx].displayName,
        classId,
      };
      allowlist[idx] = savedEntry;
      this.store.saveAllowlist(allowlist);
    } else {
      savedEntry = {
        id: createId('al'),
        email,
        displayName: input.displayName?.trim() || email.split('@')[0],
        classId,
        role: targetRole,
        status: 'active',
        createdAt: now,
        approvedAt: now,
        approvedBy: current.email,
      };
      this.store.saveAllowlist([savedEntry, ...allowlist]);
    }
    return {
      id: savedEntry.id,
      email: savedEntry.email,
      displayName: savedEntry.displayName,
      role: savedEntry.role,
      accessStatus: savedEntry.status,
      assignedClassIds: input.assignClassIds ?? [classId],
    };
  }

  public async createCourse(input: CourseSetupInput): Promise<Course> {
    const teacher = await this.requireTeacher();
    const created: Course = {
      id: createId('course'),
      code: input.code.trim().toUpperCase(),
      title: input.title.trim(),
      description: (input.description ?? '').trim(),
      instructorName: input.instructorName?.trim() || teacher.displayName,
      allowedClassIds: input.classIds ?? [],
      chapters: [],
    };
    this.demoCourses = [...this.demoCourses, created];
    return created;
  }

  public async setCourseClasses(
    courseId: string,
    classIds: string[]
  ): Promise<void> {
    await this.requireTeacher();
    const course = this.demoCourses.find((c) => c.id === courseId);
    if (!course) {
      throw new Error('Không tìm thấy khóa học.');
    }
    course.allowedClassIds = [...classIds];
  }

  public async createChapter(
    input: ChapterSetupInput
  ): Promise<{ id: string; title: string; order: number }> {
    await this.requireTeacher();
    const course = this.demoCourses.find((c) => c.id === input.courseId);
    if (!course) {
      throw new Error('Không tìm thấy khóa học.');
    }
    const chapter = {
      id: createId('chap'),
      title: input.title.trim(),
      order: input.order ?? course.chapters.length + 1,
      lessons: [],
    };
    course.chapters = [...course.chapters, chapter];
    return {
      id: chapter.id,
      title: chapter.title,
      order: chapter.order,
    };
  }

  public async createLesson(
    input: LessonSetupInput
  ): Promise<{ id: string; title: string; summary: string }> {
    await this.requireTeacher();
    for (const course of this.demoCourses) {
      const ch = course.chapters.find((c) => c.id === input.chapterId);
      if (ch) {
        const lesson = {
          id: createId('les'),
          title: input.title.trim(),
          summary: (input.summary ?? '').trim(),
          topics: [],
        };
        ch.lessons = [...ch.lessons, lesson];
        return {
          id: lesson.id,
          title: lesson.title,
          summary: lesson.summary,
        };
      }
    }
    throw new Error('Không tìm thấy chương học.');
  }

  public async createTopic(input: TopicSetupInput): Promise<Topic> {
    await this.requireTeacher();
    const course = this.demoCourses.find((c) => c.id === input.courseId);
    const ch = course?.chapters.find((c) => c.id === input.chapterId);
    const les = ch?.lessons.find((l) => l.id === input.lessonId);
    if (!course || !ch || !les) {
      throw new Error('Không tìm thấy bài học hoặc chương học.');
    }
    const topic: Topic = {
      id: createId('topic'),
      courseId: course.id,
      chapterId: ch.id,
      lessonId: les.id,
      title: input.title.trim(),
      description: (input.description ?? '').trim(),
      estimatedMinutes: input.estimatedMinutes ?? 15,
      defaultQuestionCount: input.defaultQuestionCount,
      ...(input.defaultEasyRatio !== undefined &&
      input.defaultMediumRatio !== undefined &&
      input.defaultHardRatio !== undefined
        ? {
            defaultRatios: {
              easy: input.defaultEasyRatio,
              medium: input.defaultMediumRatio,
              hard: input.defaultHardRatio,
            },
          }
        : {}),
      defaultPassThresholdPercent: input.defaultPassThresholdPercent,
    };
    les.topics = [...les.topics, topic];
    return topic;
  }

  public async resetDemoData(): Promise<void> {
    this.store.resetAll();
    this.demoClasses = this.buildInitialDemoClasses();
    this.demoCourses = JSON.parse(JSON.stringify(SEED_COURSES)) as Course[];
    this.demoQuestions = this.buildInitialDemoQuestions();
    await this.authService.refreshSession();
  }
}
