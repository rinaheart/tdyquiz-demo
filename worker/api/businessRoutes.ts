import type {
  AccessStatus,
  AssignTeacherInput,
  ChapterSetupInput,
  ClassInput,
  CourseSetupInput,
  Difficulty,
  LessonSetupInput,
  QuestionInput,
  QuestionStatus,
  StartAttemptInput,
  TopicSetupInput,
  UserRole,
} from '../../src/types/domain';
import type {
  NormalizedTokenIdentity,
  TokenVerifier,
} from '../authSession';
import {
  initializeAccountSession,
  synchronizeAccountEmail,
} from '../auth/accountLifecycle';
import type { D1DatabaseLike } from '../auth/d1Types';
import {
  authenticatePrincipal,
  verifyBearerTokenIdentity,
} from '../middleware/authMiddleware';
import {
  addAllowlistEntryRecord,
  archiveClassRecord,
  archiveQuestionRecord,
  approveAccessRequestRecord,
  assignTeacherAccount,
  bulkAddAllowlistRecords,
  checkDatabaseReadiness,
  commitQuestionsImport,
  createChapterRecord,
  createClassRecord,
  createCourseRecord,
  createLessonRecord,
  createQuestionRecord,
  createStudentAccessRequest,
  createTopicRecord,
  EXPECTED_SCHEMA_TABLES,
  EXPECTED_SCHEMA_TRIGGERS,
  getActiveAttemptForPrincipal,
  getAttemptResultForPrincipal,
  getCatalogForPrincipal,
  getQuestionForTeacher,
  getStudentDashboardForPrincipal,
  getTeacherDashboardForPrincipal,
  getTopicDetailForPrincipal,
  listAllowlistEntries,
  listAttemptHistoryForPrincipal,
  listClassesForPrincipal,
  listMyAccessRequestRecords,
  listQuestionsForTeacher,
  listTeacherAccessRequestRecords,
  listTeacherAccounts,
  listTopicsWithStatsForPrincipal,
  previewQuestionsImport,
  publishQuestionRecord,
  rejectAccessRequestRecord,
  removeAllowlistEntryRecord,
  revokeUserSessions,
  saveAttemptResponseMonotonic,
  setCourseClassMappings,
  setUserGlobalBlockStatus,
  startPracticeAttempt,
  submitPracticeAttempt,
  toggleAttemptQuestionFlag,
  updateAllowlistEntryRecord,
  updateClassRecord,
  updateQuestionRecord,
} from '../repositories/businessRepository';
import {
  ApiHttpError,
  apiErrorResponse,
  jsonApiResponse,
} from './httpError';
import {
  enforceRateLimit,
  resolveClientIpKey,
  type RateLimitBindings,
} from './rateLimit';
import {
  DEFAULT_MAX_JSON_BODY_BYTES,
  IMPORT_MAX_JSON_BODY_BYTES,
  readJsonBodyWithLimit,
} from './requestBody';

export interface BusinessRouteContext {
  request: Request;
  pathname: string;
  searchParams: URLSearchParams;
  db?: D1DatabaseLike;
  tokenVerifier: TokenVerifier;
  firebaseProjectId?: string;
  initialOwnerEmail?: string;
  rateLimits?: RateLimitBindings;
}

async function readJsonBody<T = Record<string, unknown>>(
  request: Request,
  maxBytes = DEFAULT_MAX_JSON_BODY_BYTES,
): Promise<T> {
  return readJsonBodyWithLimit<T>(request, { maxBytes });
}

function requireConfiguredDb(db?: D1DatabaseLike): D1DatabaseLike {
  if (!db) {
    throw new ApiHttpError(
      503,
      'SERVICE_UNAVAILABLE',
      'Cơ sở dữ liệu D1 chưa được cấu hình.',
    );
  }
  return db;
}

export async function dispatchBusinessApiRoute(
  ctx: BusinessRouteContext,
): Promise<Response | null> {
  const { request, pathname, searchParams, tokenVerifier } = ctx;
  const method = request.method.toUpperCase();

  try {
    // ------------------------------------------------------------------
    // 1. GET /api/ready (Readiness probe checking all 22 D1 tables & 7 triggers)
    // ------------------------------------------------------------------
    if (pathname === '/api/ready') {
      if (method !== 'GET') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed', {
          headers: { allow: 'GET' },
        });
      }

      const hasProjectId =
        typeof ctx.firebaseProjectId === 'string' &&
        ctx.firebaseProjectId.trim().length > 0;
      const hasOwnerEmail =
        typeof ctx.initialOwnerEmail === 'string' &&
        ctx.initialOwnerEmail.trim().length > 0;

      if (!ctx.db) {
        return jsonApiResponse(
          {
            ok: false,
            ready: false,
            status: 'not_ready',
            infrastructureReady: false,
            applicationSetup: {
              ownerConfigured: hasOwnerEmail,
              ownerBootstrapped: false,
            },
            presentTablesCount: 0,
            expectedTablesCount: EXPECTED_SCHEMA_TABLES.length,
            presentTriggersCount: 0,
            expectedTriggersCount: EXPECTED_SCHEMA_TRIGGERS.length,
            checks: {
              db: false,
              schemaTables: false,
              schemaTriggers: false,
              schema0003: false,
              schema0004: false,
              firebaseProjectId: hasProjectId,
              initialOwnerEmail: hasOwnerEmail,
              ownerBootstrapped: false,
              ownerConfigured: hasOwnerEmail,
            },
          },
          503,
        );
      }

      const readiness = await checkDatabaseReadiness(ctx.db);
      const infrastructureReady = readiness.ready && hasProjectId;
      const ownerConfigured = readiness.ownerBootstrapped || hasOwnerEmail;
      const ready = infrastructureReady && ownerConfigured;
      return jsonApiResponse(
        {
          ok: ready,
          ready,
          status: ready ? 'ready' : 'not_ready',
          infrastructureReady,
          applicationSetup: {
            ownerConfigured,
            ownerBootstrapped: readiness.ownerBootstrapped,
          },
          presentTablesCount: readiness.tableCount,
          expectedTablesCount: readiness.expectedTableCount,
          presentTriggersCount: readiness.triggerCount,
          expectedTriggersCount: readiness.expectedTriggerCount,
          checks: {
            db: readiness.ready,
            schemaTables: readiness.missingTables.length === 0,
            schemaTriggers: readiness.missingTriggers.length === 0,
            schema0003: readiness.schema0003Ready,
            schema0004: readiness.schema0004Ready,
            firebaseProjectId: hasProjectId,
            initialOwnerEmail: hasOwnerEmail,
            ownerBootstrapped: readiness.ownerBootstrapped,
            ownerConfigured,
          },
        },
        ready ? 200 : 503,
      );
    }

    // ------------------------------------------------------------------
    // 2. Auth Lifecycle (Slice 1B)
    // ------------------------------------------------------------------
    if (pathname === '/api/auth/initialize') {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed', {
          headers: { allow: 'POST' },
        });
      }
      const db = requireConfiguredDb(ctx.db);
      let identity: NormalizedTokenIdentity;
      try {
        identity = await verifyBearerTokenIdentity(request, tokenVerifier);
      } catch (err) {
        if (err instanceof ApiHttpError && err.status === 401) {
          await enforceRateLimit(
            ctx.rateLimits?.RL_AUTH,
            `auth-init-unauth:${resolveClientIpKey(request)}`,
          );
        }
        throw err;
      }
      await enforceRateLimit(
        ctx.rateLimits?.RL_AUTH,
        `auth-init:user:${identity.firebaseUid}`,
      );
      const body = await readJsonBody<{ displayName?: string }>(request);
      const result = await initializeAccountSession(db, {
        identity,
        initialOwnerEmail: ctx.initialOwnerEmail,
        displayName:
          typeof body.displayName === 'string' ? body.displayName : undefined,
      });
      return jsonApiResponse(result, 200);
    }

    if (
      pathname === '/api/auth/sync-profile' ||
      pathname === '/api/auth/sync-email'
    ) {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed', {
          headers: { allow: 'POST' },
        });
      }
      const db = requireConfiguredDb(ctx.db);
      let identity: NormalizedTokenIdentity;
      try {
        identity = await verifyBearerTokenIdentity(request, tokenVerifier);
      } catch (err) {
        if (err instanceof ApiHttpError && err.status === 401) {
          await enforceRateLimit(
            ctx.rateLimits?.RL_AUTH,
            `auth-sync-unauth:${resolveClientIpKey(request)}`,
          );
        }
        throw err;
      }
      await enforceRateLimit(
        ctx.rateLimits?.RL_AUTH,
        `auth-sync:user:${identity.firebaseUid}`,
      );
      const result = await synchronizeAccountEmail(db, identity);
      return jsonApiResponse(result, 200);
    }

    // ------------------------------------------------------------------
    // 3. Classes & Owner Setup (Slice 2 & 3)
    // ------------------------------------------------------------------
    if (pathname === '/api/classes' || pathname === '/api/teacher/classes') {
      const db = requireConfiguredDb(ctx.db);
      if (method === 'GET') {
        const principal = await authenticatePrincipal(request, db, tokenVerifier, {
          allowPending: true,
        });
        const classes = await listClassesForPrincipal(db, principal);
        return jsonApiResponse({ classes }, 200);
      }
      if (method === 'POST') {
        const principal = await authenticatePrincipal(request, db, tokenVerifier);
        await enforceRateLimit(
          ctx.rateLimits?.RL_TEACHER_ADMIN,
          `teacher-admin:user:${principal.userId}`,
        );
        const body = await readJsonBody<ClassInput>(request);
        const created = await createClassRecord(db, principal, body);
        return jsonApiResponse({ class: created }, 201);
      }
      throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
    }

    const archiveClassMatch =
      /^\/api\/(?:teacher\/)?classes\/([^/]+)\/archive$/.exec(pathname);
    if (archiveClassMatch) {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const updated = await archiveClassRecord(
        db,
        principal,
        decodeURIComponent(archiveClassMatch[1]),
      );
      return jsonApiResponse({ class: updated }, 200);
    }

    const classDetailMatch = /^\/api\/(?:teacher\/)?classes\/([^/]+)$/.exec(
      pathname,
    );
    if (classDetailMatch) {
      if (method !== 'PATCH') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const body = await readJsonBody<Partial<ClassInput>>(request);
      const updated = await updateClassRecord(
        db,
        principal,
        decodeURIComponent(classDetailMatch[1]),
        body,
      );
      return jsonApiResponse({ class: updated }, 200);
    }

    if (pathname === '/api/owner/teachers') {
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      if (method === 'GET') {
        const teachers = await listTeacherAccounts(db, principal);
        return jsonApiResponse({ teachers }, 200);
      }
      if (method === 'POST') {
        const body = await readJsonBody<AssignTeacherInput>(request);
        const teacher = await assignTeacherAccount(db, principal, body);
        return jsonApiResponse({ teacher }, 200);
      }
      throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
    }

    const ownerUserBlockMatch = /^\/api\/owner\/users\/([^/]+)\/block$/.exec(
      pathname,
    );
    if (ownerUserBlockMatch) {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const body = await readJsonBody<{ blocked?: boolean }>(request);
      const user = await setUserGlobalBlockStatus(
        db,
        principal,
        decodeURIComponent(ownerUserBlockMatch[1]),
        body.blocked !== false,
      );
      return jsonApiResponse({ user }, 200);
    }

    const ownerUserRevokeMatch = /^\/api\/owner\/users\/([^/]+)\/revoke-sessions$/.exec(
      pathname,
    );
    if (ownerUserRevokeMatch) {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed', {
          headers: { allow: 'POST' },
        });
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      await readJsonBody(request);
      const result = await revokeUserSessions(
        db,
        principal,
        decodeURIComponent(ownerUserRevokeMatch[1]),
      );
      return jsonApiResponse(result, 200);
    }

    if (pathname === '/api/owner/courses') {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const body = await readJsonBody<CourseSetupInput>(request);
      const course = await createCourseRecord(db, principal, body);
      return jsonApiResponse({ course }, 201);
    }

    const courseClassesMatch = /^\/api\/owner\/courses\/([^/]+)\/classes$/.exec(
      pathname,
    );
    if (courseClassesMatch) {
      if (method !== 'PUT') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const body = await readJsonBody<{ classIds?: string[] }>(request);
      const courseId = decodeURIComponent(courseClassesMatch[1]);
      const classIds = await setCourseClassMappings(
        db,
        principal,
        courseId,
        Array.isArray(body.classIds) ? body.classIds : [],
      );
      return jsonApiResponse({ courseId, classIds }, 200);
    }

    if (pathname === '/api/owner/chapters') {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const body = await readJsonBody<
        ChapterSetupInput & { sortOrder?: number }
      >(request);
      const chapter = await createChapterRecord(db, principal, {
        courseId: body.courseId,
        title: body.title,
        order: body.order ?? body.sortOrder,
      });
      return jsonApiResponse({ chapter }, 201);
    }

    if (pathname === '/api/owner/lessons') {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const body = await readJsonBody<
        LessonSetupInput & { sortOrder?: number }
      >(request);
      const lesson = await createLessonRecord(db, principal, {
        chapterId: body.chapterId,
        title: body.title,
        summary: body.summary,
        order: body.order ?? body.sortOrder,
      });
      return jsonApiResponse({ lesson }, 201);
    }

    if (pathname === '/api/owner/topics') {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const body = await readJsonBody<TopicSetupInput & { sortOrder?: number }>(
        request,
      );
      const topic = await createTopicRecord(db, principal, {
        courseId: body.courseId,
        chapterId: body.chapterId,
        lessonId: body.lessonId,
        title: body.title,
        description: body.description,
        estimatedMinutes: body.estimatedMinutes,
        order: body.order ?? body.sortOrder,
        defaultQuestionCount: body.defaultQuestionCount,
        defaultEasyRatio: body.defaultEasyRatio,
        defaultMediumRatio: body.defaultMediumRatio,
        defaultHardRatio: body.defaultHardRatio,
        defaultPassThresholdPercent: body.defaultPassThresholdPercent,
      });
      return jsonApiResponse({ topic }, 201);
    }

    // ------------------------------------------------------------------
    // 4. Allowlist CRUD & Bulk Add (Slice 2)
    // ------------------------------------------------------------------
    if (
      pathname === '/api/allowlist/bulk' ||
      pathname === '/api/teacher/allowlist/bulk'
    ) {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const body = await readJsonBody<{
        rawEmails?: string[];
        emails?: string[];
        classId?: string;
      }>(request);
      const rawEmails = Array.isArray(body.rawEmails)
        ? body.rawEmails
        : Array.isArray(body.emails)
          ? body.emails
          : [];
      const result = await bulkAddAllowlistRecords(
        db,
        principal,
        rawEmails,
        String(body.classId ?? ''),
      );
      return jsonApiResponse(result, 200);
    }

    if (pathname === '/api/allowlist' || pathname === '/api/teacher/allowlist') {
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      if (method === 'GET') {
        const classId = searchParams.get('classId') ?? undefined;
        const status = (searchParams.get('status') as AccessStatus | null) ?? undefined;
        const search = searchParams.get('search') ?? undefined;
        const entries = await listAllowlistEntries(db, principal, {
          classId,
          status,
          search,
        });
        return jsonApiResponse({ entries }, 200);
      }
      if (method === 'POST') {
        const body = await readJsonBody<{
          email: string;
          displayName: string;
          studentCode?: string;
          classId: string;
          role?: UserRole;
          status?: AccessStatus;
        }>(request);
        const entry = await addAllowlistEntryRecord(db, principal, body);
        return jsonApiResponse({ entry }, 201);
      }
      throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
    }

    const allowlistItemMatch = /^\/api\/(?:teacher\/)?allowlist\/([^/]+)$/.exec(
      pathname,
    );
    if (allowlistItemMatch) {
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const id = decodeURIComponent(allowlistItemMatch[1]);
      if (method === 'PATCH') {
        const body = await readJsonBody<Record<string, unknown>>(request);
        const entry = await updateAllowlistEntryRecord(db, principal, id, body);
        return jsonApiResponse({ entry }, 200);
      }
      if (method === 'DELETE') {
        await removeAllowlistEntryRecord(db, principal, id);
        return jsonApiResponse({ ok: true }, 200);
      }
      throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
    }

    // ------------------------------------------------------------------
    // 5. Access Requests (Slice 2)
    // ------------------------------------------------------------------
    if (
      pathname === '/api/access-requests/me' ||
      pathname === '/api/access-requests/mine'
    ) {
      if (method !== 'GET') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier, {
        allowPending: true,
      });
      const requests = await listMyAccessRequestRecords(db, principal);
      return jsonApiResponse(
        {
          requests,
          request: requests[0] ?? null,
        },
        200,
      );
    }

    const approveReqMatch =
      /^\/api\/(?:teacher\/)?access-requests\/([^/]+)\/approve$/.exec(pathname);
    if (approveReqMatch) {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const body = await readJsonBody<{ classId?: string; reviewNote?: string }>(
        request,
      );
      const entry = await approveAccessRequestRecord(
        db,
        principal,
        decodeURIComponent(approveReqMatch[1]),
        body.classId,
        body.reviewNote,
      );
      return jsonApiResponse({ entry }, 200);
    }

    const rejectReqMatch =
      /^\/api\/(?:teacher\/)?access-requests\/([^/]+)\/reject$/.exec(pathname);
    if (rejectReqMatch) {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const body = await readJsonBody<{ reviewNote?: string }>(request);
      const rejected = await rejectAccessRequestRecord(
        db,
        principal,
        decodeURIComponent(rejectReqMatch[1]),
        body.reviewNote,
      );
      return jsonApiResponse({ request: rejected }, 200);
    }

    if (pathname === '/api/teacher/access-requests') {
      if (method !== 'GET') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const status =
        (searchParams.get('status') as 'pending' | 'approved' | 'rejected' | null) ??
        undefined;
      const requests = await listTeacherAccessRequestRecords(
        db,
        principal,
        status,
      );
      return jsonApiResponse({ requests }, 200);
    }

    if (pathname === '/api/access-requests') {
      const db = requireConfiguredDb(ctx.db);
      if (method === 'POST') {
        const principal = await authenticatePrincipal(request, db, tokenVerifier, {
          allowPending: true,
        });
        await enforceRateLimit(
          ctx.rateLimits?.RL_ACCESS_REQUESTS,
          `access-req:user:${principal.userId}`,
        );
        const body = await readJsonBody<{
          displayName?: string;
          studentCode?: string;
          requestedClassId?: string;
          note?: string;
        }>(request);
        const created = await createStudentAccessRequest(db, principal, {
          displayName: String(body.displayName ?? ''),
          studentCode: body.studentCode,
          requestedClassId: String(body.requestedClassId ?? ''),
          note: body.note,
        });
        return jsonApiResponse({ request: created }, 201);
      }
      if (method === 'GET') {
        const principal = await authenticatePrincipal(request, db, tokenVerifier);
        await enforceRateLimit(
          ctx.rateLimits?.RL_TEACHER_ADMIN,
          `teacher-admin:user:${principal.userId}`,
        );
        const status =
          (searchParams.get('status') as 'pending' | 'approved' | 'rejected' | null) ??
          undefined;
        const requests = await listTeacherAccessRequestRecords(
          db,
          principal,
          status,
        );
        return jsonApiResponse({ requests }, 200);
      }
      throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
    }

    // ------------------------------------------------------------------
    // 6. Catalog, Topics & Dashboards (Slice 3 & 8)
    // ------------------------------------------------------------------
    if (pathname === '/api/catalog') {
      if (method !== 'GET') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      const courses = await getCatalogForPrincipal(db, principal);
      return jsonApiResponse({ courses }, 200);
    }

    if (pathname === '/api/topics') {
      if (method !== 'GET') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      const courseId = searchParams.get('courseId') ?? undefined;
      const topics = await listTopicsWithStatsForPrincipal(
        db,
        principal,
        courseId,
      );
      return jsonApiResponse({ topics }, 200);
    }

    const topicMatch = /^\/api\/topics\/([^/]+)$/.exec(pathname);
    if (topicMatch) {
      if (method !== 'GET') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      const topic = await getTopicDetailForPrincipal(
        db,
        principal,
        decodeURIComponent(topicMatch[1]),
      );
      return jsonApiResponse({ topic }, 200);
    }

    if (
      pathname === '/api/student/dashboard' ||
      pathname === '/api/dashboard/student'
    ) {
      if (method !== 'GET') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      const summary = await getStudentDashboardForPrincipal(db, principal);
      return jsonApiResponse(summary, 200);
    }

    if (
      pathname === '/api/teacher/dashboard' ||
      pathname === '/api/dashboard/teacher'
    ) {
      if (method !== 'GET') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      const summary = await getTeacherDashboardForPrincipal(db, principal);
      return jsonApiResponse(summary, 200);
    }

    // ------------------------------------------------------------------
    // 7. Teacher Question Bank CRUD & Import (Slice 4)
    // ------------------------------------------------------------------
    if (pathname === '/api/teacher/questions/import/preview') {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_QUESTION_IMPORT,
        `q-import:user:${principal.userId}`,
      );
      const body = await readJsonBody<{
        format?: 'csv' | 'json';
        content?: string;
        defaultTopicId?: string;
      }>(request, IMPORT_MAX_JSON_BODY_BYTES);
      const preview = await previewQuestionsImport(db, principal, {
        format: body.format === 'json' ? 'json' : 'csv',
        content: String(body.content ?? ''),
        defaultTopicId: body.defaultTopicId,
      });
      return jsonApiResponse(preview, 200);
    }

    if (pathname === '/api/teacher/questions/import/commit') {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_QUESTION_IMPORT,
        `q-import:user:${principal.userId}`,
      );
      const body = await readJsonBody<{
        format?: 'csv' | 'json';
        content?: string;
        defaultTopicId?: string;
        idempotencyKey?: string;
        chunkIndex?: number;
        totalChunks?: number;
        totalRows?: number;
      }>(request, IMPORT_MAX_JSON_BODY_BYTES);
      const result = await commitQuestionsImport(db, principal, {
        format: body.format === 'json' ? 'json' : 'csv',
        content: String(body.content ?? ''),
        defaultTopicId: body.defaultTopicId,
        idempotencyKey:
          typeof body.idempotencyKey === 'string'
            ? body.idempotencyKey
            : undefined,
        chunkIndex:
          typeof body.chunkIndex === 'number' ? body.chunkIndex : undefined,
        totalChunks:
          typeof body.totalChunks === 'number' ? body.totalChunks : undefined,
        totalRows:
          typeof body.totalRows === 'number' ? body.totalRows : undefined,
      });
      return jsonApiResponse(result, 201);
    }

    const publishQuestionMatch =
      /^\/api\/teacher\/questions\/([^/]+)\/publish$/.exec(pathname);
    if (publishQuestionMatch) {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const question = await publishQuestionRecord(
        db,
        principal,
        decodeURIComponent(publishQuestionMatch[1]),
      );
      return jsonApiResponse({ question }, 200);
    }

    const archiveQuestionMatch =
      /^\/api\/teacher\/questions\/([^/]+)\/archive$/.exec(pathname);
    if (archiveQuestionMatch) {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const question = await archiveQuestionRecord(
        db,
        principal,
        decodeURIComponent(archiveQuestionMatch[1]),
      );
      return jsonApiResponse({ question }, 200);
    }

    const questionItemMatch = /^\/api\/teacher\/questions\/([^/]+)$/.exec(
      pathname,
    );
    if (questionItemMatch) {
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      const questionId = decodeURIComponent(questionItemMatch[1]);
      if (method === 'GET') {
        const question = await getQuestionForTeacher(db, principal, questionId);
        return jsonApiResponse({ question }, 200);
      }
      if (method === 'PATCH') {
        const body = await readJsonBody<Partial<QuestionInput>>(request);
        const question = await updateQuestionRecord(
          db,
          principal,
          questionId,
          body,
        );
        return jsonApiResponse({ question }, 200);
      }
      throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
    }

    if (pathname === '/api/teacher/questions') {
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_TEACHER_ADMIN,
        `teacher-admin:user:${principal.userId}`,
      );
      if (method === 'GET') {
        const questions = await listQuestionsForTeacher(db, principal, {
          topicId: searchParams.get('topicId') ?? undefined,
          difficulty:
            (searchParams.get('difficulty') as Difficulty | null) ?? undefined,
          status:
            (searchParams.get('status') as QuestionStatus | null) ?? undefined,
          search: searchParams.get('search') ?? undefined,
        });
        return jsonApiResponse({ questions }, 200);
      }
      if (method === 'POST') {
        const body = await readJsonBody<QuestionInput>(request);
        const question = await createQuestionRecord(db, principal, body);
        return jsonApiResponse({ question }, 201);
      }
      throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
    }

    // ------------------------------------------------------------------
    // 8. Attempts, Autosave, Flagging, Grading & History (Slices 5–7)
    // ------------------------------------------------------------------
    if (
      pathname === '/api/attempts/history' ||
      pathname === '/api/history'
    ) {
      if (method !== 'GET') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      const attempts = await listAttemptHistoryForPrincipal(db, principal);
      return jsonApiResponse({ attempts }, 200);
    }

    if (
      pathname === '/api/attempts/start' ||
      pathname === '/api/attempts'
    ) {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_ATTEMPTS,
        `attempt:user:${principal.userId}`,
      );
      const body = await readJsonBody<StartAttemptInput>(request);
      const payload = await startPracticeAttempt(db, principal, body);
      return jsonApiResponse(payload, 201);
    }

    const attemptResponseWithQMatch =
      /^\/api\/attempts\/([^/]+)\/responses\/([^/]+)$/.exec(pathname);
    if (attemptResponseWithQMatch) {
      if (method !== 'PUT') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_ATTEMPTS,
        `attempt:user:${principal.userId}`,
      );
      const body = await readJsonBody<{
        selectedOptionId?: string | null;
        clientRevision?: number;
      }>(request);
      const result = await saveAttemptResponseMonotonic(db, principal, {
        attemptId: decodeURIComponent(attemptResponseWithQMatch[1]),
        questionId: decodeURIComponent(attemptResponseWithQMatch[2]),
        selectedOptionId:
          body.selectedOptionId === undefined ? null : body.selectedOptionId,
        clientRevision: Number(body.clientRevision),
      });
      return jsonApiResponse(result, 200);
    }

    const attemptResponseMatch =
      /^\/api\/attempts\/([^/]+)\/responses$/.exec(pathname);
    if (attemptResponseMatch) {
      if (method !== 'PUT') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_ATTEMPTS,
        `attempt:user:${principal.userId}`,
      );
      const body = await readJsonBody<{
        questionId?: string;
        selectedOptionId?: string | null;
        clientRevision?: number;
      }>(request);
      const result = await saveAttemptResponseMonotonic(db, principal, {
        attemptId: decodeURIComponent(attemptResponseMatch[1]),
        questionId: String(body.questionId ?? ''),
        selectedOptionId:
          body.selectedOptionId === undefined ? null : body.selectedOptionId,
        clientRevision: Number(body.clientRevision),
      });
      return jsonApiResponse(result, 200);
    }

    const attemptFlagWithQMatch =
      /^\/api\/attempts\/([^/]+)\/flags\/([^/]+)$/.exec(pathname);
    if (attemptFlagWithQMatch) {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_ATTEMPTS,
        `attempt:user:${principal.userId}`,
      );
      const flaggedQuestionIds = await toggleAttemptQuestionFlag(
        db,
        principal,
        decodeURIComponent(attemptFlagWithQMatch[1]),
        decodeURIComponent(attemptFlagWithQMatch[2]),
      );
      return jsonApiResponse({ flaggedQuestionIds }, 200);
    }

    const attemptFlagMatch = /^\/api\/attempts\/([^/]+)\/flag$/.exec(pathname);
    if (attemptFlagMatch) {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_ATTEMPTS,
        `attempt:user:${principal.userId}`,
      );
      const body = await readJsonBody<{ questionId?: string }>(request);
      const flaggedQuestionIds = await toggleAttemptQuestionFlag(
        db,
        principal,
        decodeURIComponent(attemptFlagMatch[1]),
        String(body.questionId ?? ''),
      );
      return jsonApiResponse({ flaggedQuestionIds }, 200);
    }

    const attemptSubmitMatch = /^\/api\/attempts\/([^/]+)\/submit$/.exec(
      pathname,
    );
    if (attemptSubmitMatch) {
      if (method !== 'POST') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      await enforceRateLimit(
        ctx.rateLimits?.RL_ATTEMPTS,
        `attempt:user:${principal.userId}`,
      );
      const result = await submitPracticeAttempt(
        db,
        principal,
        decodeURIComponent(attemptSubmitMatch[1]),
      );
      return jsonApiResponse(result, 200);
    }

    const attemptResultMatch =
      /^\/api\/(?:attempts\/([^/]+)\/result|results\/([^/]+))$/.exec(pathname);
    if (attemptResultMatch) {
      if (method !== 'GET') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      const attemptId = decodeURIComponent(
        attemptResultMatch[1] ?? attemptResultMatch[2] ?? '',
      );
      const result = await getAttemptResultForPrincipal(db, principal, attemptId);
      return jsonApiResponse(result, 200);
    }

    const attemptGetMatch = /^\/api\/attempts\/([^/]+)$/.exec(pathname);
    if (attemptGetMatch) {
      if (method !== 'GET') {
        throw new ApiHttpError(405, 'METHOD_NOT_ALLOWED', 'Method Not Allowed');
      }
      const db = requireConfiguredDb(ctx.db);
      const principal = await authenticatePrincipal(request, db, tokenVerifier);
      const payload = await getActiveAttemptForPrincipal(
        db,
        principal,
        decodeURIComponent(attemptGetMatch[1]),
      );
      return jsonApiResponse(payload, 200);
    }

    return null;
  } catch (err) {
    return apiErrorResponse(err);
  }
}
