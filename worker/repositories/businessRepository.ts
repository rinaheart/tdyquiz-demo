import type {
  AccessRequest,
  AccessStatus,
  ActiveAttemptPayload,
  AllowlistEntry,
  AllowlistInput,
  AssignTeacherInput,
  Attempt,
  AttemptHistoryRow,
  AttemptResponse,
  AttemptResultPayload,
  Chapter,
  ChapterSetupInput,
  ClassInput,
  Course,
  CourseSetupInput,
  CreateAccessRequestInput,
  Difficulty,
  GradedQuestionItem,
  Lesson,
  LessonSetupInput,
  ManagedClass,
  ManagedQuestion,
  Question,
  QuestionImportCommitInput,
  QuestionImportCommitResult,
  QuestionImportPreview,
  QuestionInput,
  QuestionOption,
  QuestionStatus,
  QuizConfig,
  SaveResponseInput,
  SaveResponseResult,
  StartAttemptInput,
  StudentDashboardSummary,
  StudentQuestionPayload,
  TeacherAccountSummary,
  TeacherDashboardSummary,
  Topic,
  TopicSetupInput,
  TopicWithStats,
  UserRole,
} from '../../src/types/domain';
import type {
  BulkAddAllowlistResult,
  QuestionListFilter,
} from '../../src/services/interfaces/dataService';
import { isValidEmail, normalizeEmail, parseBulkEmails } from '../../src/utils/email';
import {
  DEFAULT_QUIZ_CONFIG,
  InsufficientQuestionsError,
  generateAttemptBlueprint,
} from '../../src/utils/quiz';
import { gradeAttempt } from '../../src/utils/scoring';
import { ApiHttpError } from '../api/httpError';
import type { D1DatabaseLike, D1PreparedStatement } from '../auth/d1Types';
import type { VerifiedPrincipal } from '../middleware/authMiddleware';
import {
  validateAndBuildQuestionImportPreview,
  type TopicLookupInfo,
} from '../services/questionImportService';

export type AuditTargetType =
  | 'system'
  | 'user'
  | 'allowlist'
  | 'access_request'
  | 'class'
  | 'question';

export const EXPECTED_SCHEMA_TABLES: readonly string[] = [
  'system_settings',
  'app_users',
  'user_identities',
  'audit_logs',
  'classes',
  'email_allowlist',
  'class_memberships',
  'access_requests',
  'courses',
  'course_classes',
  'chapters',
  'lessons',
  'topics',
  'questions',
  'question_options',
  'exam_sessions',
  'attempts',
  'attempt_items',
  'attempt_responses',
  'attempt_results',
  'question_import_jobs',
  'question_import_job_chunks',
];

export const EXPECTED_SCHEMA_TRIGGERS: readonly string[] = [
  'trg_system_settings_owner_bootstrap_guard',
  'trg_system_settings_no_delete_bootstrap_marker',
  'trg_system_settings_no_update_bootstrap_marker',
  'trg_audit_logs_no_update',
  'trg_audit_logs_no_delete',
  'trg_attempt_results_no_update',
  'trg_attempt_results_no_delete',
];

export const MAX_QUESTIONS_PER_COMMIT_REQUEST = 40;
export const MAX_BULK_ALLOWLIST_EMAILS = 500;
const CANONICAL_SBA_OPTION_IDS = new Set(['A', 'B', 'C', 'D']);

export interface FrozenQuestionSnapshot {
  id: string;
  topicId: string;
  version: number;
  difficulty: Difficulty;
  stem: string;
  options: QuestionOption[];
  correctOptionId: string;
  explanation: string;
}

export function buildAuditLogStatement(
  db: D1DatabaseLike,
  params: {
    actorUserId: string | null;
    actorEmail: string;
    action: string;
    targetType: AuditTargetType;
    targetId: string;
    metadata?: Record<string, unknown>;
    createdAt?: string;
  },
): D1PreparedStatement {
  const nowIso = params.createdAt ?? new Date().toISOString();
  return db
    .prepare(
      `INSERT INTO audit_logs (
         id, actor_user_id, actor_email, action, target_type, target_id, metadata_json, created_at
       )
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)`,
    )
    .bind(
      crypto.randomUUID(),
      params.actorUserId,
      params.actorEmail,
      params.action,
      params.targetType,
      params.targetId,
      params.metadata ? JSON.stringify(params.metadata) : null,
      nowIso,
    );
}

export async function checkDatabaseReadiness(db: D1DatabaseLike): Promise<{
  ready: boolean;
  tableCount: number;
  expectedTableCount: number;
  missingTables: string[];
  triggerCount: number;
  expectedTriggerCount: number;
  missingTriggers: string[];
  schema0003Ready: boolean;
  schema0004Ready: boolean;
  ownerBootstrapped: boolean;
}> {
  try {
    const [
      tablesRes,
      triggersRes,
      attemptsInfo,
      reqInfo,
      usersInfo,
      importChunksInfo,
      bootstrapRow,
    ] = await Promise.all([
      db
        .prepare(
          `SELECT name
           FROM sqlite_master
           WHERE type = 'table'
             AND name NOT LIKE 'sqlite_%'
             AND name NOT LIKE '_cf_%'
             AND name != 'd1_migrations'`,
        )
        .all<{ name: string }>(),
      db
        .prepare(
          `SELECT name
           FROM sqlite_master
           WHERE type = 'trigger'`,
        )
        .all<{ name: string }>(),
      db.prepare(`PRAGMA table_info(attempts)`).all<{ name: string }>(),
      db.prepare(`PRAGMA table_info(access_requests)`).all<{ name: string }>(),
      db.prepare(`PRAGMA table_info(app_users)`).all<{ name: string }>(),
      db
        .prepare(`PRAGMA table_info(question_import_job_chunks)`)
        .all<{ name: string }>(),
      db
        .prepare(
          `SELECT
             EXISTS (SELECT 1 FROM system_settings WHERE key = 'owner_bootstrapped') AS has_marker,
             EXISTS (SELECT 1 FROM app_users WHERE system_role = 'owner' AND account_status = 'active') AS has_owner`,
        )
        .first<{ has_marker: number; has_owner: number }>(),
    ]);

    const presentSet = new Set((tablesRes.results ?? []).map((r) => r.name));
    const missingTables = EXPECTED_SCHEMA_TABLES.filter((t) => !presentSet.has(t));

    const presentTriggers = new Set((triggersRes.results ?? []).map((r) => r.name));
    const missingTriggers = EXPECTED_SCHEMA_TRIGGERS.filter(
      (trg) => !presentTriggers.has(trg),
    );

    const attemptCols = new Set((attemptsInfo.results ?? []).map((r) => r.name));
    const reqCols = new Set((reqInfo.results ?? []).map((r) => r.name));
    const userCols = new Set((usersInfo.results ?? []).map((r) => r.name));
    const importChunkCols = new Set((importChunksInfo.results ?? []).map((r) => r.name));

    const schema0003Ready =
      presentSet.has('question_import_jobs') &&
      attemptCols.has('submission_started_at') &&
      attemptCols.has('submission_lease_token') &&
      attemptCols.has('submission_lease_expires_at') &&
      reqCols.has('decision_nonce') &&
      userCols.has('block_scope');

    const schema0004Ready =
      presentSet.has('question_import_job_chunks') &&
      importChunkCols.has('payload_sha256') &&
      importChunkCols.has('claim_token') &&
      importChunkCols.has('claim_expires_at') &&
      importChunkCols.has('committed_row_indices_json');

    const ownerBootstrapped =
      Number(bootstrapRow?.has_marker ?? 0) === 1 ||
      Number(bootstrapRow?.has_owner ?? 0) === 1;

    const ready =
      missingTables.length === 0 &&
      missingTriggers.length === 0 &&
      schema0003Ready &&
      schema0004Ready;

    return {
      ready,
      tableCount: EXPECTED_SCHEMA_TABLES.length - missingTables.length,
      expectedTableCount: EXPECTED_SCHEMA_TABLES.length,
      missingTables,
      triggerCount: EXPECTED_SCHEMA_TRIGGERS.length - missingTriggers.length,
      expectedTriggerCount: EXPECTED_SCHEMA_TRIGGERS.length,
      missingTriggers,
      schema0003Ready,
      schema0004Ready,
      ownerBootstrapped,
    };
  } catch {
    return {
      ready: false,
      tableCount: 0,
      expectedTableCount: EXPECTED_SCHEMA_TABLES.length,
      missingTables: [...EXPECTED_SCHEMA_TABLES],
      triggerCount: 0,
      expectedTriggerCount: EXPECTED_SCHEMA_TRIGGERS.length,
      missingTriggers: [...EXPECTED_SCHEMA_TRIGGERS],
      schema0003Ready: false,
      schema0004Ready: false,
      ownerBootstrapped: false,
    };
  }
}

function assertTeacherOrOwner(principal: VerifiedPrincipal): void {
  if (principal.role !== 'teacher' && principal.role !== 'owner') {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Chỉ giảng viên hoặc quản trị viên hệ thống (Owner) mới có quyền thực hiện thao tác này.',
    );
  }
}

function assertOwnerOnly(principal: VerifiedPrincipal): void {
  if (principal.role !== 'owner') {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Chỉ quản trị viên hệ thống (Owner) mới có quyền thực hiện thao tác này.',
    );
  }
}

async function assertClassManagePermission(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  classId: string,
): Promise<{
  id: string;
  code: string;
  name: string;
  academic_year: string;
  description: string;
  owner_teacher_id: string | null;
  is_archived: number;
  created_at: string;
}> {
  assertTeacherOrOwner(principal);

  const cls = await db
    .prepare(
      `SELECT id, code, name, academic_year, description, owner_teacher_id, is_archived, created_at
       FROM classes
       WHERE id = ?1
       LIMIT 1`,
    )
    .bind(classId)
    .first<{
      id: string;
      code: string;
      name: string;
      academic_year: string;
      description: string;
      owner_teacher_id: string | null;
      is_archived: number;
      created_at: string;
    }>();

  if (!cls) {
    throw new ApiHttpError(404, 'NOT_FOUND', `Không tìm thấy lớp học "${classId}".`);
  }

  if (principal.role !== 'owner' && cls.owner_teacher_id !== principal.userId) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Bạn chỉ có quyền quản lý các lớp học được phân công phụ trách.',
    );
  }

  return cls;
}

// ============================================================================
// SLICE 2: CLASSES, TEACHERS, ALLOWLIST & ACCESS REQUESTS
// ============================================================================

export async function listClassesForPrincipal(
  db: D1DatabaseLike,
  principal?: VerifiedPrincipal,
): Promise<ManagedClass[]> {
  const includeArchived = principal?.role === 'owner' || principal?.role === 'teacher';
  const sql = includeArchived
    ? `SELECT
         c.id,
         c.code,
         c.name,
         c.academic_year,
         c.description,
         c.owner_teacher_id,
         u.email AS owner_teacher_email,
         c.is_archived,
         c.created_at
       FROM classes c
       LEFT JOIN app_users u ON u.id = c.owner_teacher_id
       ORDER BY c.is_archived ASC, c.code ASC`
    : `SELECT
         c.id,
         c.code,
         c.name,
         c.academic_year,
         c.description,
         c.owner_teacher_id,
         u.email AS owner_teacher_email,
         c.is_archived,
         c.created_at
       FROM classes c
       LEFT JOIN app_users u ON u.id = c.owner_teacher_id
       WHERE c.is_archived = 0
       ORDER BY c.code ASC`;

  const res = await db.prepare(sql).all<{
    id: string;
    code: string;
    name: string;
    academic_year: string;
    description: string;
    owner_teacher_id: string | null;
    owner_teacher_email: string | null;
    is_archived: number;
    created_at: string;
  }>();

  return (res.results ?? []).map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    academicYear: row.academic_year,
    description: row.description,
    ownerTeacherId: row.owner_teacher_id,
    ownerTeacherEmail: row.owner_teacher_email,
    isArchived: row.is_archived === 1,
    createdAt: row.created_at,
  }));
}

export async function createClassRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  input: ClassInput,
): Promise<ManagedClass> {
  assertTeacherOrOwner(principal);

  const code = (input.code ?? '').trim().toUpperCase();
  const name = (input.name ?? '').trim();
  const academicYear = (input.academicYear ?? '').trim();
  const description = (input.description ?? '').trim();

  if (!code || code.length < 2 || code.length > 32) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Mã lớp (code) phải từ 2 đến 32 ký tự.');
  }
  if (!name || name.length < 2 || name.length > 120) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Tên lớp (name) phải từ 2 đến 120 ký tự.');
  }
  if (!academicYear || academicYear.length > 40) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Năm học (academicYear) không hợp lệ hoặc vượt quá 40 ký tự.');
  }
  if (description.length > 1000) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Mô tả lớp học vượt quá 1000 ký tự.');
  }

  const existingCode = await db
    .prepare(`SELECT id FROM classes WHERE upper(code) = ?1 LIMIT 1`)
    .bind(code)
    .first<{ id: string }>();
  if (existingCode) {
    throw new ApiHttpError(409, 'CONFLICT', `Mã lớp "${code}" đã tồn tại trong hệ thống.`);
  }

  let ownerTeacherId: string | null = principal.userId;
  if (principal.role === 'owner' && input.ownerTeacherId !== undefined) {
    ownerTeacherId = input.ownerTeacherId ? input.ownerTeacherId.trim() : null;
    if (ownerTeacherId) {
      const targetUser = await db
        .prepare(`SELECT id, system_role FROM app_users WHERE id = ?1 LIMIT 1`)
        .bind(ownerTeacherId)
        .first<{ id: string; system_role: string }>();
      if (!targetUser || (targetUser.system_role !== 'teacher' && targetUser.system_role !== 'owner')) {
        throw new ApiHttpError(
          400,
          'VALIDATION_ERROR',
          'Giảng viên phụ trách được chọn không tồn tại hoặc chưa có quyền giảng viên.',
        );
      }
    }
  }

  const nowIso = new Date().toISOString();
  const classId = `cls-${code.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.randomUUID().slice(0, 6)}`;

  await db.batch([
    db
      .prepare(
        `INSERT INTO classes (
           id, code, name, academic_year, description, owner_teacher_id, is_archived, created_at, updated_at
         )
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 0, ?7, ?7)`,
      )
      .bind(classId, code, name, academicYear, description, ownerTeacherId, nowIso),
    buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: 'CLASS_CREATED',
      targetType: 'class',
      targetId: classId,
      metadata: { code, name, academicYear, ownerTeacherId },
      createdAt: nowIso,
    }),
  ]);

  return {
    id: classId,
    code,
    name,
    academicYear,
    description,
    ownerTeacherId,
    isArchived: false,
    createdAt: nowIso,
  };
}

export async function updateClassRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  classId: string,
  input: Partial<ClassInput>,
): Promise<ManagedClass> {
  const existing = await assertClassManagePermission(db, principal, classId);

  const nextCode = input.code !== undefined ? input.code.trim().toUpperCase() : existing.code;
  const nextName = input.name !== undefined ? input.name.trim() : existing.name;
  const nextYear =
    input.academicYear !== undefined ? input.academicYear.trim() : existing.academic_year;
  const nextDesc =
    input.description !== undefined ? input.description.trim() : existing.description;

  if (!nextCode || !nextName || !nextYear) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Thông tin mã lớp, tên lớp và năm học không được rỗng.');
  }

  if (nextCode !== existing.code) {
    const codeCollision = await db
      .prepare(`SELECT id FROM classes WHERE upper(code) = ?1 AND id != ?2 LIMIT 1`)
      .bind(nextCode, classId)
      .first<{ id: string }>();
    if (codeCollision) {
      throw new ApiHttpError(409, 'CONFLICT', `Mã lớp "${nextCode}" đã tồn tại.`);
    }
  }

  let nextOwnerTeacherId = existing.owner_teacher_id;
  if (input.ownerTeacherId !== undefined) {
    if (principal.role !== 'owner') {
      throw new ApiHttpError(
        403,
        'FORBIDDEN',
        'Chỉ quản trị viên hệ thống (Owner) mới có quyền phân công lại giảng viên phụ trách lớp.',
      );
    }
    nextOwnerTeacherId = input.ownerTeacherId ? input.ownerTeacherId.trim() : null;
  }

  const nowIso = new Date().toISOString();
  await db.batch([
    db
      .prepare(
        `UPDATE classes
         SET code = ?2,
             name = ?3,
             academic_year = ?4,
             description = ?5,
             owner_teacher_id = ?6,
             updated_at = ?7
         WHERE id = ?1`,
      )
      .bind(classId, nextCode, nextName, nextYear, nextDesc, nextOwnerTeacherId, nowIso),
    buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: 'CLASS_UPDATED',
      targetType: 'class',
      targetId: classId,
      metadata: { code: nextCode, name: nextName, ownerTeacherId: nextOwnerTeacherId },
      createdAt: nowIso,
    }),
  ]);

  return {
    id: classId,
    code: nextCode,
    name: nextName,
    academicYear: nextYear,
    description: nextDesc,
    ownerTeacherId: nextOwnerTeacherId,
    isArchived: existing.is_archived === 1,
    createdAt: existing.created_at,
  };
}

export async function archiveClassRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  classId: string,
): Promise<ManagedClass> {
  const existing = await assertClassManagePermission(db, principal, classId);
  const nowIso = new Date().toISOString();

  await db.batch([
    db
      .prepare(`UPDATE classes SET is_archived = 1, updated_at = ?2 WHERE id = ?1`)
      .bind(classId, nowIso),
    buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: 'CLASS_ARCHIVED',
      targetType: 'class',
      targetId: classId,
      metadata: { code: existing.code },
      createdAt: nowIso,
    }),
  ]);

  return {
    id: existing.id,
    code: existing.code,
    name: existing.name,
    academicYear: existing.academic_year,
    description: existing.description,
    ownerTeacherId: existing.owner_teacher_id,
    isArchived: true,
    createdAt: existing.created_at,
  };
}

export async function listTeacherAccounts(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
): Promise<TeacherAccountSummary[]> {
  assertTeacherOrOwner(principal);

  const usersRes = await db
    .prepare(
      `SELECT id, email, display_name, system_role, account_status
       FROM app_users
       WHERE system_role IN ('owner', 'teacher')
       ORDER BY system_role ASC, email ASC`,
    )
    .all<{
      id: string;
      email: string;
      display_name: string;
      system_role: UserRole;
      account_status: AccessStatus;
    }>();

  const classesRes = await db
    .prepare(`SELECT id, owner_teacher_id FROM classes WHERE is_archived = 0`)
    .all<{ id: string; owner_teacher_id: string | null }>();

  const classMap = new Map<string, string[]>();
  for (const cls of classesRes.results ?? []) {
    if (cls.owner_teacher_id) {
      const list = classMap.get(cls.owner_teacher_id) ?? [];
      list.push(cls.id);
      classMap.set(cls.owner_teacher_id, list);
    }
  }

  return (usersRes.results ?? []).map((u) => ({
    id: u.id,
    email: u.email,
    displayName: u.display_name,
    role: u.system_role,
    accessStatus: u.account_status,
    assignedClassIds: classMap.get(u.id) ?? [],
  }));
}

export async function assignTeacherAccount(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  input: AssignTeacherInput,
): Promise<TeacherAccountSummary> {
  assertOwnerOnly(principal);

  const email = normalizeEmail(input.email ?? '');
  if (!isValidEmail(email)) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Địa chỉ email giảng viên không hợp lệ.');
  }

  if (email === principal.storedProfileEmail || email === principal.email) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Owner không thể tự hạ quyền hoặc thay đổi vai trò của chính mình.',
    );
  }

  const targetRole = input.role === 'student' ? 'student' : 'teacher';
  const displayName =
    input.displayName && input.displayName.trim().length > 0
      ? input.displayName.trim()
      : email.split('@')[0];
  const nowIso = new Date().toISOString();

  const existing = await db
    .prepare(
      `SELECT id, email, display_name, system_role, account_status
       FROM app_users
       WHERE email = ?1
       LIMIT 1`,
    )
    .bind(email)
    .first<{
      id: string;
      email: string;
      display_name: string;
      system_role: UserRole;
      account_status: AccessStatus;
    }>();

  if (existing?.system_role === 'owner') {
    throw new ApiHttpError(403, 'FORBIDDEN', 'Không thể thay đổi vai trò của tài khoản Owner.');
  }

  const userId = existing?.id ?? crypto.randomUUID();
  const nextStatus: AccessStatus =
    existing?.account_status === 'blocked' ? 'blocked' : 'active';

  const stmts: D1PreparedStatement[] = [];
  if (existing) {
    stmts.push(
      db
        .prepare(
          `UPDATE app_users
           SET system_role = ?2,
               account_status = ?3,
               display_name = ?4,
               updated_at = ?5
           WHERE id = ?1`,
        )
        .bind(
          userId,
          targetRole,
          nextStatus,
          input.displayName?.trim() || existing.display_name,
          nowIso,
        ),
    );
  } else {
    stmts.push(
      db
        .prepare(
          `INSERT INTO app_users (
             id, email, display_name, system_role, account_status, created_at, updated_at
           )
           VALUES (?1, ?2, ?3, ?4, 'active', ?5, ?5)`,
        )
        .bind(userId, email, displayName, targetRole, nowIso),
    );
  }

  if (Array.isArray(input.assignClassIds) && targetRole === 'teacher') {
    for (const classId of input.assignClassIds) {
      stmts.push(
        db
          .prepare(`UPDATE classes SET owner_teacher_id = ?2, updated_at = ?3 WHERE id = ?1`)
          .bind(classId, userId, nowIso),
      );
    }
  } else if (targetRole === 'student') {
    stmts.push(
      db
        .prepare(
          `UPDATE classes SET owner_teacher_id = NULL, updated_at = ?2 WHERE owner_teacher_id = ?1`,
        )
        .bind(userId, nowIso),
    );
  }

  stmts.push(
    buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: targetRole === 'teacher' ? 'TEACHER_ASSIGNED' : 'TEACHER_REVOKED',
      targetType: 'user',
      targetId: userId,
      metadata: {
        email,
        role: targetRole,
        assignClassIds: input.assignClassIds ?? [],
      },
      createdAt: nowIso,
    }),
  );

  await db.batch(stmts);

  const assignedClassesRes = await db
    .prepare(`SELECT id FROM classes WHERE owner_teacher_id = ?1 AND is_archived = 0`)
    .bind(userId)
    .all<{ id: string }>();

  return {
    id: userId,
    email,
    displayName: input.displayName?.trim() || existing?.display_name || displayName,
    role: targetRole,
    accessStatus: nextStatus,
    assignedClassIds: (assignedClassesRes.results ?? []).map((c) => c.id),
  };
}

export async function listAllowlistEntries(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  filters?: { classId?: string; status?: AccessStatus; search?: string },
): Promise<AllowlistEntry[]> {
  assertTeacherOrOwner(principal);

  const res = await db
    .prepare(
      `SELECT
         ea.id,
         ea.email,
         ea.display_name,
         ea.student_code,
         ea.class_id,
         ea.status,
         ea.created_at,
         ea.approved_at,
         u.email AS added_by_email,
         c.owner_teacher_id
       FROM email_allowlist ea
       INNER JOIN classes c ON c.id = ea.class_id
       LEFT JOIN app_users u ON u.id = ea.added_by_user_id
       ORDER BY ea.created_at DESC`,
    )
    .all<{
      id: string;
      email: string;
      display_name: string;
      student_code: string | null;
      class_id: string;
      status: AccessStatus;
      created_at: string;
      approved_at: string | null;
      added_by_email: string | null;
      owner_teacher_id: string | null;
    }>();

  const allowedClassSet = new Set(principal.activeClassIds);
  const searchLower = filters?.search?.trim().toLowerCase() ?? '';

  return (res.results ?? [])
    .filter((row) => {
      if (
        principal.role !== 'owner' &&
        row.owner_teacher_id !== principal.userId &&
        !allowedClassSet.has(row.class_id)
      ) {
        return false;
      }
      if (filters?.classId && row.class_id !== filters.classId) {
        return false;
      }
      if (filters?.status && row.status !== filters.status) {
        return false;
      }
      if (searchLower) {
        const hay = `${row.email} ${row.display_name} ${row.student_code ?? ''}`.toLowerCase();
        if (!hay.includes(searchLower)) {
          return false;
        }
      }
      return true;
    })
    .map((row) => ({
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      ...(row.student_code ? { studentCode: row.student_code } : {}),
      classId: row.class_id,
      role: 'student',
      status: row.status,
      createdAt: row.created_at,
      approvedAt: row.approved_at,
      approvedBy: row.added_by_email,
    }));
}

async function hasOtherActiveClassMembership(
  db: D1DatabaseLike,
  userId: string,
  excludedClassIds: string[],
): Promise<boolean> {
  const activeRows = await db
    .prepare(
      `SELECT cm.class_id
       FROM class_memberships cm
       INNER JOIN classes c ON c.id = cm.class_id
       WHERE cm.user_id = ?1
         AND cm.membership_status = 'active'
         AND c.is_archived = 0`,
    )
    .bind(userId)
    .all<{ class_id: string }>();

  const excluded = new Set(excludedClassIds);
  return (activeRows.results ?? []).some((r) => !excluded.has(r.class_id));
}

async function reconcileOldAllowlistMembership(
  db: D1DatabaseLike,
  params: {
    oldEmail: string;
    oldClassId: string;
    willActivateAnotherClassForSameUser: boolean;
    willBlockAccountDirectly: boolean;
    excludedClassIdsForActiveCheck: string[];
    nowIso: string;
  },
): Promise<D1PreparedStatement[]> {
  const userRow = await db
    .prepare(
      `SELECT id, account_status, block_scope, system_role
       FROM app_users
       WHERE email = ?1
       LIMIT 1`,
    )
    .bind(params.oldEmail)
    .first<{
      id: string;
      account_status: AccessStatus;
      block_scope: string | null;
      system_role: UserRole;
    }>();

  if (!userRow) {
    return [];
  }

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE class_memberships
         SET membership_status = 'suspended',
             updated_at = ?3
         WHERE user_id = ?1 AND class_id = ?2`,
      )
      .bind(userRow.id, params.oldClassId, params.nowIso),
  ];

  if (
    userRow.system_role === 'student' &&
    userRow.account_status !== 'blocked' &&
    !params.willActivateAnotherClassForSameUser &&
    !params.willBlockAccountDirectly
  ) {
    const stillHasActive = await hasOtherActiveClassMembership(
      db,
      userRow.id,
      params.excludedClassIdsForActiveCheck,
    );
    if (!stillHasActive) {
      stmts.push(
        db
          .prepare(
            `UPDATE app_users
             SET account_status = 'pending',
                 updated_at = ?2
             WHERE id = ?1
               AND system_role = 'student'
               AND account_status = 'active'`,
          )
          .bind(userRow.id, params.nowIso),
      );
    }
  }

  return stmts;
}

async function syncUserMembershipFromAllowlistChange(
  db: D1DatabaseLike,
  params: {
    email: string;
    classId: string;
    allowlistStatus: AccessStatus;
    displayName: string;
    studentCode?: string;
    actorUserId: string;
    nowIso: string;
    allowReactivateBlocked?: boolean;
    additionalExcludedClassIds?: string[];
  },
): Promise<D1PreparedStatement[]> {
  const userRow = await db
    .prepare(
      `SELECT id, account_status, block_scope, system_role
       FROM app_users
       WHERE email = ?1
       LIMIT 1`,
    )
    .bind(params.email)
    .first<{
      id: string;
      account_status: AccessStatus;
      block_scope: string | null;
      system_role: UserRole;
    }>();

  if (!userRow) {
    return [];
  }

  // Global blocks (block_scope === 'global' or legacy NULL when blocked) CANNOT be bypassed by allowlist actions
  const isGloballyBlocked =
    userRow.account_status === 'blocked' && userRow.block_scope !== 'allowlist';
  if (isGloballyBlocked) {
    return [];
  }

  if (userRow.account_status === 'blocked' && !params.allowReactivateBlocked) {
    return [];
  }

  const stmts: D1PreparedStatement[] = [];

  if (params.allowlistStatus === 'active') {
    stmts.push(
      db
        .prepare(
          `INSERT INTO class_memberships (
             id, user_id, class_id, membership_role, membership_status, source, joined_at, updated_at, approved_by_user_id
           )
           VALUES (?1, ?2, ?3, 'student', 'active', 'allowlist_auto', ?4, ?4, ?5)
           ON CONFLICT (user_id, class_id) DO UPDATE SET
             membership_status = 'active',
             updated_at = excluded.updated_at,
             approved_by_user_id = excluded.approved_by_user_id`,
        )
        .bind(crypto.randomUUID(), userRow.id, params.classId, params.nowIso, params.actorUserId),
    );
    if (
      userRow.account_status === 'pending' ||
      (userRow.account_status === 'blocked' &&
        userRow.block_scope === 'allowlist' &&
        params.allowReactivateBlocked &&
        userRow.system_role === 'student')
    ) {
      stmts.push(
        db
          .prepare(
            `UPDATE app_users
             SET account_status = 'active',
                 block_scope = NULL,
                 student_code = COALESCE(student_code, ?2),
                 updated_at = ?3
             WHERE id = ?1
               AND system_role = 'student'
               AND (account_status = 'pending' OR (account_status = 'blocked' AND block_scope = 'allowlist'))`,
          )
          .bind(userRow.id, params.studentCode ?? null, params.nowIso),
      );
    }
  } else if (params.allowlistStatus === 'blocked') {
    // Suspend membership in this specific class
    stmts.push(
      db
        .prepare(
          `UPDATE class_memberships
           SET membership_status = 'suspended',
               updated_at = ?3
           WHERE user_id = ?1 AND class_id = ?2`,
        )
        .bind(userRow.id, params.classId, params.nowIso),
    );

    // If a student has no remaining active memberships in other classes, enforce allowlist-scoped block
    if (userRow.system_role === 'student') {
      const otherActive = await hasOtherActiveClassMembership(db, userRow.id, [
        params.classId,
        ...(params.additionalExcludedClassIds ?? []),
      ]);

      if (!otherActive) {
        stmts.push(
          db
            .prepare(
              `UPDATE app_users
               SET account_status = 'blocked',
                   block_scope = CASE
                     WHEN block_scope = 'global' THEN 'global'
                     ELSE 'allowlist'
                   END,
                   updated_at = ?2
               WHERE id = ?1 AND system_role = 'student'`,
            )
            .bind(userRow.id, params.nowIso),
        );
      }
    }
  }

  return stmts;
}

export async function setUserGlobalBlockStatus(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  targetUserId: string,
  blocked: boolean,
): Promise<void> {
  assertOwnerOnly(principal);
  if (targetUserId === principal.userId) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Owner không thể tự khóa tài khoản của chính mình.',
    );
  }

  const target = await db
    .prepare(
      `SELECT id, email, system_role, account_status, block_scope
       FROM app_users
       WHERE id = ?1
       LIMIT 1`,
    )
    .bind(targetUserId)
    .first<{
      id: string;
      email: string;
      system_role: UserRole;
      account_status: AccessStatus;
      block_scope: string | null;
    }>();

  if (!target) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Không tìm thấy tài khoản người dùng.');
  }
  if (target.system_role === 'owner') {
    throw new ApiHttpError(403, 'FORBIDDEN', 'Không thể khóa tài khoản Owner.');
  }

  const nowIso = new Date().toISOString();
  const nowSec = Math.floor(Date.now() / 1000);
  if (blocked) {
    await db.batch([
      db
        .prepare(
          `UPDATE app_users
           SET account_status = 'blocked',
               block_scope = 'global',
               min_valid_auth_time = MAX(COALESCE(min_valid_auth_time, 0), ?3),
               updated_at = ?2
           WHERE id = ?1`,
        )
        .bind(targetUserId, nowIso, nowSec),
      buildAuditLogStatement(db, {
        actorUserId: principal.userId,
        actorEmail: principal.email,
        action: 'USER_GLOBALLY_BLOCKED',
        targetType: 'user',
        targetId: targetUserId,
        metadata: { email: target.email, blockScope: 'global', minValidAuthTime: nowSec },
        createdAt: nowIso,
      }),
    ]);
  } else {
    await db.batch([
      db
        .prepare(
          `UPDATE app_users
           SET account_status = 'active',
               block_scope = NULL,
               min_valid_auth_time = NULL,
               updated_at = ?2
           WHERE id = ?1`,
        )
        .bind(targetUserId, nowIso),
      buildAuditLogStatement(db, {
        actorUserId: principal.userId,
        actorEmail: principal.email,
        action: 'USER_GLOBALLY_UNBLOCKED',
        targetType: 'user',
        targetId: targetUserId,
        metadata: { email: target.email },
        createdAt: nowIso,
      }),
    ]);
  }
}

export async function revokeUserSessions(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  targetUserId: string,
): Promise<{ ok: true; userId: string; minValidAuthTime: number }> {
  assertOwnerOnly(principal);
  if (targetUserId === principal.userId) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Owner không thể tự thu hồi phiên làm việc hiện tại của chính mình từ màn hình này.',
    );
  }

  const target = await db
    .prepare(
      `SELECT id, email, system_role, min_valid_auth_time
       FROM app_users
       WHERE id = ?1
       LIMIT 1`,
    )
    .bind(targetUserId)
    .first<{
      id: string;
      email: string;
      system_role: UserRole;
      min_valid_auth_time: number | null;
    }>();

  if (!target) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Không tìm thấy tài khoản người dùng.');
  }
  if (target.system_role === 'owner') {
    throw new ApiHttpError(403, 'FORBIDDEN', 'Không thể thu hồi phiên của tài khoản Owner.');
  }

  const nowIso = new Date().toISOString();
  const minValidAuthTime = Math.max(
    Math.floor(Date.now() / 1000) + 1,
    (target.min_valid_auth_time ?? 0) + 1,
  );

  await db.batch([
    db
      .prepare(
        `UPDATE app_users
         SET min_valid_auth_time = ?2,
             updated_at = ?3
         WHERE id = ?1`,
      )
      .bind(targetUserId, minValidAuthTime, nowIso),
    buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: 'USER_SESSIONS_REVOKED',
      targetType: 'user',
      targetId: targetUserId,
      metadata: {
        email: target.email,
        minValidAuthTime,
      },
      createdAt: nowIso,
    }),
  ]);

  return {
    ok: true,
    userId: targetUserId,
    minValidAuthTime,
  };
}

export async function addAllowlistEntryRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  input: AllowlistInput,
): Promise<AllowlistEntry> {
  await assertClassManagePermission(db, principal, input.classId);

  if (input.role && input.role !== 'student') {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Không được phép cấp quyền Giảng viên hoặc Owner thông qua danh sách Accept List sinh viên.',
    );
  }

  const email = normalizeEmail(input.email ?? '');
  if (!isValidEmail(email)) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Địa chỉ email không hợp lệ.');
  }

  const existing = await db
    .prepare(`SELECT id FROM email_allowlist WHERE email = ?1 AND class_id = ?2 LIMIT 1`)
    .bind(email, input.classId)
    .first<{ id: string }>();

  if (existing) {
    throw new ApiHttpError(
      409,
      'CONFLICT',
      `Email "${email}" đã tồn tại trong Accept List của lớp này.`,
    );
  }

  const displayName = (input.displayName ?? '').trim() || email.split('@')[0];
  const studentCode = input.studentCode?.trim() || undefined;
  const status: AccessStatus =
    input.status === 'pending' || input.status === 'blocked' ? input.status : 'active';
  const nowIso = new Date().toISOString();
  const id = crypto.randomUUID();

  const membershipStmts = await syncUserMembershipFromAllowlistChange(db, {
    email,
    classId: input.classId,
    allowlistStatus: status,
    displayName,
    studentCode,
    actorUserId: principal.userId,
    nowIso,
  });

  await db.batch([
    db
      .prepare(
        `INSERT INTO email_allowlist (
           id, email, display_name, student_code, class_id, status, created_at, updated_at, approved_at, added_by_user_id
         )
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?8, ?9)`,
      )
      .bind(
        id,
        email,
        displayName,
        studentCode ?? null,
        input.classId,
        status,
        nowIso,
        status === 'active' ? nowIso : null,
        principal.userId,
      ),
    ...membershipStmts,
    buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: 'ALLOWLIST_ADDED',
      targetType: 'allowlist',
      targetId: id,
      metadata: { email, classId: input.classId, status },
      createdAt: nowIso,
    }),
  ]);

  return {
    id,
    email,
    displayName,
    ...(studentCode ? { studentCode } : {}),
    classId: input.classId,
    role: 'student',
    status,
    createdAt: nowIso,
    approvedAt: status === 'active' ? nowIso : null,
    approvedBy: status === 'active' ? principal.email : null,
  };
}

export async function bulkAddAllowlistRecords(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  rawEmails: string[],
  classId: string,
): Promise<BulkAddAllowlistResult> {
  await assertClassManagePermission(db, principal, classId);

  if (!Array.isArray(rawEmails)) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Danh sách email phải là một mảng hợp lệ.');
  }

  const flattenedTokens = rawEmails
    .flatMap((item) => String(item ?? '').split(/[\n\r,;]+/))
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  if (flattenedTokens.length > MAX_BULK_ALLOWLIST_EMAILS) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      `Mỗi lần thêm hàng loạt chỉ hỗ trợ tối đa ${MAX_BULK_ALLOWLIST_EMAILS} email.`,
    );
  }

  const existingRes = await db
    .prepare(`SELECT email FROM email_allowlist WHERE class_id = ?1`)
    .bind(classId)
    .all<{ email: string }>();

  const existingForClass = (existingRes.results ?? []).map((r) => ({ email: r.email }));
  const parsed = parseBulkEmails(rawEmails.join('\n'), existingForClass);
  const nowIso = new Date().toISOString();

  const added: AllowlistEntry[] = [];
  const CHUNK_SIZE = 25;

  for (let offset = 0; offset < parsed.validEmails.length; offset += CHUNK_SIZE) {
    const slice = parsed.validEmails.slice(offset, offset + CHUNK_SIZE);
    const batchStmts: D1PreparedStatement[] = [];

    for (const email of slice) {
      const id = crypto.randomUUID();
      const displayName = email.split('@')[0];
      added.push({
        id,
        email,
        displayName,
        classId,
        role: 'student',
        status: 'active',
        createdAt: nowIso,
        approvedAt: nowIso,
        approvedBy: principal.email,
      });

      batchStmts.push(
        db
          .prepare(
            `INSERT INTO email_allowlist (
               id, email, display_name, student_code, class_id, status, created_at, updated_at, approved_at, added_by_user_id
             )
             VALUES (?1, ?2, ?3, NULL, ?4, 'active', ?5, ?5, ?5, ?6)
             ON CONFLICT (email, class_id) DO NOTHING`,
          )
          .bind(id, email, displayName, classId, nowIso, principal.userId),
      );

      const syncStmts = await syncUserMembershipFromAllowlistChange(db, {
        email,
        classId,
        allowlistStatus: 'active',
        displayName,
        actorUserId: principal.userId,
        nowIso,
      });
      batchStmts.push(...syncStmts);
    }

    if (batchStmts.length > 0) {
      await db.batch(batchStmts);
    }
  }

  if (added.length > 0) {
    await buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: 'ALLOWLIST_BULK_ADDED',
      targetType: 'allowlist',
      targetId: classId,
      metadata: {
        classId,
        addedCount: added.length,
        skippedDuplicatesCount:
          parsed.duplicateInInput.length + parsed.duplicateInAllowlist.length,
        invalidCount: parsed.invalidLines.length,
      },
      createdAt: nowIso,
    }).run();
  }

  return {
    added,
    skippedDuplicates: [...parsed.duplicateInInput, ...parsed.duplicateInAllowlist],
    invalidEmails: parsed.invalidLines,
  };
}

export async function updateAllowlistEntryRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  id: string,
  input: Partial<AllowlistInput>,
): Promise<AllowlistEntry> {
  assertTeacherOrOwner(principal);

  const current = await db
    .prepare(
      `SELECT
         ea.id,
         ea.email,
         ea.display_name,
         ea.student_code,
         ea.class_id,
         ea.status,
         ea.created_at,
         ea.approved_at,
         u.email AS added_by_email
       FROM email_allowlist ea
       LEFT JOIN app_users u ON u.id = ea.added_by_user_id
       WHERE ea.id = ?1
       LIMIT 1`,
    )
    .bind(id)
    .first<{
      id: string;
      email: string;
      display_name: string;
      student_code: string | null;
      class_id: string;
      status: AccessStatus;
      created_at: string;
      approved_at: string | null;
      added_by_email: string | null;
    }>();

  if (!current) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Không tìm thấy dòng Accept List cần cập nhật.');
  }

  await assertClassManagePermission(db, principal, current.class_id);

  if (input.role !== undefined && input.role !== 'student') {
    throw new ApiHttpError(403, 'FORBIDDEN', 'Không được phép nâng quyền vai trò trong Accept List.');
  }

  const nextClassId = input.classId ?? current.class_id;
  if (nextClassId !== current.class_id) {
    await assertClassManagePermission(db, principal, nextClassId);
  }

  const nextEmail =
    input.email !== undefined ? normalizeEmail(input.email) : current.email;
  if (!isValidEmail(nextEmail)) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Địa chỉ email không hợp lệ.');
  }

  if (
    (nextEmail === principal.email || nextEmail === principal.storedProfileEmail) &&
    input.status &&
    input.status !== 'active'
  ) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Không thể tự khóa tài khoản đang đăng nhập của chính mình.',
    );
  }

  if (nextEmail !== current.email || nextClassId !== current.class_id) {
    const duplicate = await db
      .prepare(
        `SELECT id FROM email_allowlist WHERE email = ?1 AND class_id = ?2 AND id != ?3 LIMIT 1`,
      )
      .bind(nextEmail, nextClassId, id)
      .first<{ id: string }>();
    if (duplicate) {
      throw new ApiHttpError(
        409,
        'CONFLICT',
        `Email "${nextEmail}" đã tồn tại trong Accept List của lớp mục tiêu.`,
      );
    }
  }

  const nextDisplayName =
    input.displayName !== undefined
      ? input.displayName.trim() || current.display_name
      : current.display_name;
  const nextStudentCode =
    input.studentCode !== undefined
      ? input.studentCode.trim() || null
      : current.student_code;
  const nextStatus: AccessStatus = input.status ?? current.status;
  const nowIso = new Date().toISOString();
  const nextApprovedAt =
    nextStatus === 'active' ? current.approved_at ?? nowIso : current.approved_at;

  const emailChanged = nextEmail !== current.email;
  const classChanged = nextClassId !== current.class_id;

  const oldReconcileStmts =
    emailChanged || classChanged
      ? await reconcileOldAllowlistMembership(db, {
          oldEmail: current.email,
          oldClassId: current.class_id,
          willActivateAnotherClassForSameUser: !emailChanged && nextStatus === 'active',
          willBlockAccountDirectly: !emailChanged && nextStatus === 'blocked',
          excludedClassIdsForActiveCheck: [current.class_id, nextClassId],
          nowIso,
        })
      : [];

  const syncStmts = await syncUserMembershipFromAllowlistChange(db, {
    email: nextEmail,
    classId: nextClassId,
    allowlistStatus: nextStatus,
    displayName: nextDisplayName,
    studentCode: nextStudentCode ?? undefined,
    actorUserId: principal.userId,
    nowIso,
    allowReactivateBlocked:
      nextStatus === 'active' &&
      (current.status === 'blocked' || emailChanged || classChanged),
    additionalExcludedClassIds: classChanged && !emailChanged ? [current.class_id] : [],
  });

  const auditAction =
    nextStatus === 'blocked' && current.status !== 'blocked'
      ? 'ALLOWLIST_BLOCKED'
      : 'ALLOWLIST_UPDATED';

  await db.batch([
    db
      .prepare(
        `UPDATE email_allowlist
         SET email = ?2,
             display_name = ?3,
             student_code = ?4,
             class_id = ?5,
             status = ?6,
             approved_at = ?7,
             updated_at = ?8
         WHERE id = ?1`,
      )
      .bind(
        id,
        nextEmail,
        nextDisplayName,
        nextStudentCode,
        nextClassId,
        nextStatus,
        nextApprovedAt,
        nowIso,
      ),
    ...oldReconcileStmts,
    ...syncStmts,
    buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: auditAction,
      targetType: 'allowlist',
      targetId: id,
      metadata: {
        previousEmail: current.email,
        email: nextEmail,
        previousClassId: current.class_id,
        classId: nextClassId,
        previousStatus: current.status,
        nextStatus,
      },
      createdAt: nowIso,
    }),
  ]);

  return {
    id,
    email: nextEmail,
    displayName: nextDisplayName,
    ...(nextStudentCode ? { studentCode: nextStudentCode } : {}),
    classId: nextClassId,
    role: 'student',
    status: nextStatus,
    createdAt: current.created_at,
    approvedAt: nextApprovedAt,
    approvedBy: current.added_by_email ?? principal.email,
  };
}

export async function removeAllowlistEntryRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  id: string,
): Promise<void> {
  assertTeacherOrOwner(principal);

  const current = await db
    .prepare(`SELECT id, email, class_id FROM email_allowlist WHERE id = ?1 LIMIT 1`)
    .bind(id)
    .first<{ id: string; email: string; class_id: string }>();

  if (!current) {
    return;
  }

  await assertClassManagePermission(db, principal, current.class_id);

  if (current.email === principal.email || current.email === principal.storedProfileEmail) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Không thể xóa email của tài khoản giảng viên đang đăng nhập.',
    );
  }

  const nowIso = new Date().toISOString();
  const reconcileStmts = await reconcileOldAllowlistMembership(db, {
    oldEmail: current.email,
    oldClassId: current.class_id,
    willActivateAnotherClassForSameUser: false,
    willBlockAccountDirectly: false,
    excludedClassIdsForActiveCheck: [current.class_id],
    nowIso,
  });

  await db.batch([
    db.prepare(`DELETE FROM email_allowlist WHERE id = ?1`).bind(id),
    ...reconcileStmts,
    buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: 'ALLOWLIST_REMOVED',
      targetType: 'allowlist',
      targetId: id,
      metadata: {
        email: current.email,
        classId: current.class_id,
        membershipSuspended: reconcileStmts.length > 0,
      },
      createdAt: nowIso,
    }),
  ]);
}

export async function createStudentAccessRequest(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  input: {
    displayName: string;
    studentCode?: string;
    requestedClassId: string;
    note?: string;
  },
): Promise<AccessRequest> {
  const displayName = (input.displayName ?? '').trim();
  if (displayName.length < 2 || displayName.length > 120) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Họ và tên phải từ 2 đến 120 ký tự.',
    );
  }
  if (input.studentCode && input.studentCode.trim().length > 32) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Mã sinh viên không được vượt quá 32 ký tự.',
    );
  }
  if (input.note && input.note.trim().length > 1000) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Ghi chú không được vượt quá 1000 ký tự.',
    );
  }

  const classRow = await db
    .prepare(`SELECT id, is_archived FROM classes WHERE id = ?1 LIMIT 1`)
    .bind(input.requestedClassId)
    .first<{ id: string; is_archived: number }>();

  if (!classRow || classRow.is_archived === 1) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Lớp học bạn yêu cầu không tồn tại hoặc đã đóng.');
  }

  // Check if blocked in allowlist for that class
  const allowEntry = await db
    .prepare(
      `SELECT status FROM email_allowlist WHERE email = ?1 AND class_id = ?2 LIMIT 1`,
    )
    .bind(principal.storedProfileEmail, input.requestedClassId)
    .first<{ status: AccessStatus }>();

  if (allowEntry?.status === 'blocked') {
    throw new ApiHttpError(
      403,
      'ACCOUNT_BLOCKED',
      'Email của bạn đang bị khóa quyền truy cập tại lớp học này.',
    );
  }

  const existingPending = await db
    .prepare(
      `SELECT id, created_at
       FROM access_requests
       WHERE user_id = ?1
         AND requested_class_id = ?2
         AND status = 'pending'
       LIMIT 1`,
    )
    .bind(principal.userId, input.requestedClassId)
    .first<{ id: string; created_at: string }>();

  const studentCode = input.studentCode?.trim() || undefined;
  const studentNote = input.note?.trim() || undefined;
  const nowIso = new Date().toISOString();

  if (existingPending) {
    await db
      .prepare(
        `UPDATE access_requests
         SET display_name = ?2,
             student_code = ?3,
             student_note = ?4
         WHERE id = ?1 AND status = 'pending'`,
      )
      .bind(existingPending.id, displayName, studentCode ?? null, studentNote ?? null)
      .run();

    return {
      id: existingPending.id,
      email: principal.storedProfileEmail,
      displayName,
      ...(studentCode ? { studentCode } : {}),
      requestedClassId: input.requestedClassId,
      status: 'pending',
      createdAt: existingPending.created_at,
      reviewedAt: null,
      reviewedBy: null,
      ...(studentNote ? { note: studentNote } : {}),
    };
  }

  const reqId = crypto.randomUUID();
  await db.batch([
    db
      .prepare(
        `INSERT INTO access_requests (
           id, user_id, email, display_name, student_code, requested_class_id, status, student_note, created_at
         )
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, 'pending', ?7, ?8)`,
      )
      .bind(
        reqId,
        principal.userId,
        principal.storedProfileEmail,
        displayName,
        studentCode ?? null,
        input.requestedClassId,
        studentNote ?? null,
        nowIso,
      ),
    db
      .prepare(
        `UPDATE app_users
         SET display_name = ?2,
             student_code = COALESCE(?3, student_code),
             updated_at = ?4
         WHERE id = ?1`,
      )
      .bind(principal.userId, displayName, studentCode ?? null, nowIso),
  ]);

  return {
    id: reqId,
    email: principal.storedProfileEmail,
    displayName,
    ...(studentCode ? { studentCode } : {}),
    requestedClassId: input.requestedClassId,
    status: 'pending',
    createdAt: nowIso,
    reviewedAt: null,
    reviewedBy: null,
    ...(studentNote ? { note: studentNote } : {}),
  };
}

export async function listMyAccessRequestRecords(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
): Promise<AccessRequest[]> {
  const res = await db
    .prepare(
      `SELECT
         ar.id,
         ar.email,
         ar.display_name,
         ar.student_code,
         ar.requested_class_id,
         ar.status,
         ar.student_note,
         ar.review_note,
         ar.created_at,
         ar.reviewed_at,
         u.email AS reviewed_by_email
       FROM access_requests ar
       LEFT JOIN app_users u ON u.id = ar.reviewed_by_user_id
       WHERE ar.user_id = ?1
       ORDER BY ar.created_at DESC`,
    )
    .bind(principal.userId)
    .all<{
      id: string;
      email: string;
      display_name: string;
      student_code: string | null;
      requested_class_id: string;
      status: 'pending' | 'approved' | 'rejected';
      student_note: string | null;
      review_note: string | null;
      created_at: string;
      reviewed_at: string | null;
      reviewed_by_email: string | null;
    }>();

  return (res.results ?? []).map((row) => ({
    id: row.id,
    email: row.email,
    displayName: row.display_name,
    ...(row.student_code ? { studentCode: row.student_code } : {}),
    requestedClassId: row.requested_class_id,
    status: row.status,
    createdAt: row.created_at,
    reviewedAt: row.reviewed_at,
    reviewedBy: row.reviewed_by_email,
    ...(row.student_note ? { note: row.student_note } : {}),
  }));
}

export async function listTeacherAccessRequestRecords(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  statusFilter?: 'pending' | 'approved' | 'rejected',
): Promise<AccessRequest[]> {
  assertTeacherOrOwner(principal);

  const res = await db
    .prepare(
      `SELECT
         ar.id,
         ar.email,
         ar.display_name,
         ar.student_code,
         ar.requested_class_id,
         ar.status,
         ar.student_note,
         ar.review_note,
         ar.created_at,
         ar.reviewed_at,
         u.email AS reviewed_by_email,
         c.owner_teacher_id
       FROM access_requests ar
       INNER JOIN classes c ON c.id = ar.requested_class_id
       LEFT JOIN app_users u ON u.id = ar.reviewed_by_user_id
       ORDER BY ar.created_at DESC`,
    )
    .all<{
      id: string;
      email: string;
      display_name: string;
      student_code: string | null;
      requested_class_id: string;
      status: 'pending' | 'approved' | 'rejected';
      student_note: string | null;
      review_note: string | null;
      created_at: string;
      reviewed_at: string | null;
      reviewed_by_email: string | null;
      owner_teacher_id: string | null;
    }>();

  const allowedClassSet = new Set(principal.activeClassIds);

  return (res.results ?? [])
    .filter((row) => {
      if (
        principal.role !== 'owner' &&
        row.owner_teacher_id !== principal.userId &&
        !allowedClassSet.has(row.requested_class_id)
      ) {
        return false;
      }
      if (statusFilter && row.status !== statusFilter) {
        return false;
      }
      return true;
    })
    .map((row) => ({
      id: row.id,
      email: row.email,
      displayName: row.display_name,
      ...(row.student_code ? { studentCode: row.student_code } : {}),
      requestedClassId: row.requested_class_id,
      status: row.status,
      createdAt: row.created_at,
      reviewedAt: row.reviewed_at,
      reviewedBy: row.reviewed_by_email,
      ...(row.student_note ? { note: row.student_note } : {}),
    }));
}

export async function approveAccessRequestRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  requestId: string,
  overrideClassId?: string,
  reviewNote?: string,
): Promise<AllowlistEntry> {
  assertTeacherOrOwner(principal);

  const reqRow = await db
    .prepare(
      `SELECT
         id,
         user_id,
         email,
         display_name,
         student_code,
         requested_class_id,
         status,
         created_at
       FROM access_requests
       WHERE id = ?1
       LIMIT 1`,
    )
    .bind(requestId)
    .first<{
      id: string;
      user_id: string;
      email: string;
      display_name: string;
      student_code: string | null;
      requested_class_id: string;
      status: 'pending' | 'approved' | 'rejected';
      created_at: string;
    }>();

  if (!reqRow) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Không tìm thấy yêu cầu truy cập.');
  }

  // Must authorize BOTH the original requested class AND any override target class
  await assertClassManagePermission(db, principal, reqRow.requested_class_id);

  const targetClassId = overrideClassId?.trim() || reqRow.requested_class_id;
  if (targetClassId !== reqRow.requested_class_id) {
    await assertClassManagePermission(db, principal, targetClassId);
  }

  if (reqRow.status !== 'pending') {
    throw new ApiHttpError(
      409,
      'REQUEST_ALREADY_REVIEWED',
      'Yêu cầu truy cập này đã được xử lý trước đó, không thể duyệt lại.',
    );
  }

  const targetUser = await db
    .prepare(`SELECT account_status FROM app_users WHERE id = ?1 LIMIT 1`)
    .bind(reqRow.user_id)
    .first<{ account_status: AccessStatus }>();

  if (targetUser?.account_status === 'blocked') {
    throw new ApiHttpError(
      409,
      'CONFLICT',
      'Tài khoản sinh viên này đang bị khóa toàn cục (blocked), không thể phê duyệt yêu cầu.',
    );
  }

  const nowIso = new Date().toISOString();
  const allowlistId = crypto.randomUUID();
  const decisionNonce = crypto.randomUUID();
  const auditMetadataJson = JSON.stringify({
    userId: reqRow.user_id,
    email: reqRow.email,
    requestedClassId: reqRow.requested_class_id,
    classId: targetClassId,
    transferred: targetClassId !== reqRow.requested_class_id,
  });

  // Single-winner decision_nonce claim: EVERY dependent statement checks ar.decision_nonce
  const [updateReqRes] = await db.batch([
    db
      .prepare(
        `UPDATE access_requests
         SET status = 'approved',
             requested_class_id = ?2,
             review_note = ?3,
             reviewed_by_user_id = ?4,
             reviewed_at = ?5,
             decision_nonce = ?6
         WHERE id = ?1
           AND status = 'pending'
         RETURNING id`,
      )
      .bind(
        requestId,
        targetClassId,
        reviewNote?.trim() ?? null,
        principal.userId,
        nowIso,
        decisionNonce,
      ),
    db
      .prepare(
        `INSERT INTO class_memberships (
           id, user_id, class_id, membership_role, membership_status, source, joined_at, updated_at, approved_by_user_id
         )
         SELECT ?1, ?2, ?3, 'student', 'active', 'request_approved', ?4, ?4, ?5
         FROM access_requests ar
         WHERE ar.id = ?6
           AND ar.status = 'approved'
           AND ar.decision_nonce = ?7
         ON CONFLICT (user_id, class_id) DO UPDATE SET
           membership_status = 'active',
           source = 'request_approved',
           updated_at = excluded.updated_at,
           approved_by_user_id = excluded.approved_by_user_id
         WHERE EXISTS (
           SELECT 1 FROM access_requests ar2
           WHERE ar2.id = ?6
             AND ar2.status = 'approved'
             AND ar2.decision_nonce = ?7
         )`,
      )
      .bind(
        crypto.randomUUID(),
        reqRow.user_id,
        targetClassId,
        nowIso,
        principal.userId,
        requestId,
        decisionNonce,
      ),
    db
      .prepare(
        `INSERT INTO email_allowlist (
           id, email, display_name, student_code, class_id, status, created_at, updated_at, approved_at, added_by_user_id
         )
         SELECT ?1, ?2, ?3, ?4, ?5, 'active', ?6, ?6, ?6, ?7
         FROM access_requests ar
         WHERE ar.id = ?8
           AND ar.status = 'approved'
           AND ar.decision_nonce = ?9
         ON CONFLICT (email, class_id) DO UPDATE SET
           display_name = excluded.display_name,
           student_code = COALESCE(excluded.student_code, email_allowlist.student_code),
           status = 'active',
           updated_at = excluded.updated_at,
           approved_at = excluded.approved_at,
           added_by_user_id = excluded.added_by_user_id
         WHERE EXISTS (
           SELECT 1 FROM access_requests ar2
           WHERE ar2.id = ?8
             AND ar2.status = 'approved'
             AND ar2.decision_nonce = ?9
         )`,
      )
      .bind(
        allowlistId,
        reqRow.email,
        reqRow.display_name,
        reqRow.student_code,
        targetClassId,
        nowIso,
        principal.userId,
        requestId,
        decisionNonce,
      ),
    db
      .prepare(
        `UPDATE app_users
         SET account_status = 'active',
             block_scope = NULL,
             display_name = ?2,
             student_code = COALESCE(?3, student_code),
             updated_at = ?4
         WHERE id = ?1
           AND account_status = 'pending'
           AND EXISTS (
             SELECT 1 FROM access_requests ar
             WHERE ar.id = ?5
               AND ar.status = 'approved'
               AND ar.decision_nonce = ?6
           )`,
      )
      .bind(
        reqRow.user_id,
        reqRow.display_name,
        reqRow.student_code,
        nowIso,
        requestId,
        decisionNonce,
      ),
    db
      .prepare(
        `INSERT INTO audit_logs (
           id, actor_user_id, actor_email, action, target_type, target_id, metadata_json, created_at
         )
         SELECT ?1, ?2, ?3, 'ACCESS_REQUEST_APPROVED', 'access_request', ?4, ?5, ?6
         FROM access_requests ar
         WHERE ar.id = ?4
           AND ar.status = 'approved'
           AND ar.decision_nonce = ?7`,
      )
      .bind(
        crypto.randomUUID(),
        principal.userId,
        principal.email,
        requestId,
        auditMetadataJson,
        nowIso,
        decisionNonce,
      ),
  ]);

  if (!updateReqRes.results || updateReqRes.results.length === 0) {
    throw new ApiHttpError(
      409,
      'REQUEST_ALREADY_REVIEWED',
      'Yêu cầu truy cập này vừa được xử lý bởi một yêu cầu đồng thời khác.',
    );
  }

  const finalAllowRow = await db
    .prepare(
      `SELECT id, created_at, approved_at
       FROM email_allowlist
       WHERE email = ?1 AND class_id = ?2
       LIMIT 1`,
    )
    .bind(reqRow.email, targetClassId)
    .first<{ id: string; created_at: string; approved_at: string | null }>();

  return {
    id: finalAllowRow?.id ?? allowlistId,
    email: reqRow.email,
    displayName: reqRow.display_name,
    ...(reqRow.student_code ? { studentCode: reqRow.student_code } : {}),
    classId: targetClassId,
    role: 'student',
    status: 'active',
    createdAt: finalAllowRow?.created_at ?? reqRow.created_at,
    approvedAt: finalAllowRow?.approved_at ?? nowIso,
    approvedBy: principal.email,
  };
}

export async function rejectAccessRequestRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  requestId: string,
  reviewNote?: string,
): Promise<AccessRequest> {
  assertTeacherOrOwner(principal);

  const reqRow = await db
    .prepare(
      `SELECT
         id,
         user_id,
         email,
         display_name,
         student_code,
         requested_class_id,
         status,
         student_note,
         created_at
       FROM access_requests
       WHERE id = ?1
       LIMIT 1`,
    )
    .bind(requestId)
    .first<{
      id: string;
      user_id: string;
      email: string;
      display_name: string;
      student_code: string | null;
      requested_class_id: string;
      status: 'pending' | 'approved' | 'rejected';
      student_note: string | null;
      created_at: string;
    }>();

  if (!reqRow) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Không tìm thấy yêu cầu truy cập.');
  }

  await assertClassManagePermission(db, principal, reqRow.requested_class_id);

  if (reqRow.status !== 'pending') {
    throw new ApiHttpError(
      409,
      'REQUEST_ALREADY_REVIEWED',
      'Yêu cầu truy cập này đã được xử lý trước đó, không thể từ chối lại.',
    );
  }

  const nowIso = new Date().toISOString();
  const decisionNonce = crypto.randomUUID();
  const auditMetadataJson = JSON.stringify({
    userId: reqRow.user_id,
    email: reqRow.email,
    classId: reqRow.requested_class_id,
  });

  const [updateRes] = await db.batch([
    db
      .prepare(
        `UPDATE access_requests
         SET status = 'rejected',
             review_note = ?2,
             reviewed_by_user_id = ?3,
             reviewed_at = ?4,
             decision_nonce = ?5
         WHERE id = ?1
           AND status = 'pending'
         RETURNING id`,
      )
      .bind(requestId, reviewNote?.trim() ?? null, principal.userId, nowIso, decisionNonce),
    db
      .prepare(
        `INSERT INTO audit_logs (
           id, actor_user_id, actor_email, action, target_type, target_id, metadata_json, created_at
         )
         SELECT ?1, ?2, ?3, 'ACCESS_REQUEST_REJECTED', 'access_request', ?4, ?5, ?6
         FROM access_requests ar
         WHERE ar.id = ?4
           AND ar.status = 'rejected'
           AND ar.decision_nonce = ?7`,
      )
      .bind(
        crypto.randomUUID(),
        principal.userId,
        principal.email,
        requestId,
        auditMetadataJson,
        nowIso,
        decisionNonce,
      ),
  ]);

  if (!updateRes.results || updateRes.results.length === 0) {
    throw new ApiHttpError(
      409,
      'REQUEST_ALREADY_REVIEWED',
      'Yêu cầu truy cập này vừa được xử lý bởi một thao tác đồng thời khác.',
    );
  }

  return {
    id: reqRow.id,
    email: reqRow.email,
    displayName: reqRow.display_name,
    ...(reqRow.student_code ? { studentCode: reqRow.student_code } : {}),
    requestedClassId: reqRow.requested_class_id,
    status: 'rejected',
    createdAt: reqRow.created_at,
    reviewedAt: nowIso,
    reviewedBy: principal.email,
    ...(reqRow.student_note ? { note: reqRow.student_note } : {}),
  };
}

// ============================================================================
// SLICE 3: COURSE / CHAPTER / LESSON / TOPIC CATALOG & OWNER CONTENT SETUP
// ============================================================================

async function resolveTeacherManagedCourseIds(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
): Promise<Set<string> | null> {
  if (principal.role === 'owner') {
    return null;
  }
  if (principal.role !== 'teacher') {
    return new Set();
  }

  const res = await db
    .prepare(
      `SELECT DISTINCT cc.course_id
       FROM course_classes cc
       INNER JOIN classes c ON c.id = cc.class_id
       INNER JOIN courses co ON co.id = cc.course_id
       WHERE c.owner_teacher_id = ?1
         AND c.is_archived = 0
         AND co.is_archived = 0`,
    )
    .bind(principal.userId)
    .all<{ course_id: string }>();

  return new Set((res.results ?? []).map((r) => r.course_id));
}

async function assertTeacherCourseManagePermission(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  courseId: string,
): Promise<void> {
  assertTeacherOrOwner(principal);
  const courseRow = await db
    .prepare(`SELECT id, is_archived FROM courses WHERE id = ?1 LIMIT 1`)
    .bind(courseId)
    .first<{ id: string; is_archived: number }>();

  if (!courseRow || courseRow.is_archived === 1) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Không tìm thấy môn học.');
  }

  if (principal.role === 'owner') {
    return;
  }

  const managedCourseIds = await resolveTeacherManagedCourseIds(db, principal);
  if (!managedCourseIds || !managedCourseIds.has(courseId)) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Bạn chỉ có quyền quản lý khóa học gắn với các lớp bạn phụ trách.',
    );
  }
}

async function assertTeacherTopicManagePermission(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  topicId: string,
): Promise<void> {
  assertTeacherOrOwner(principal);
  const topicRow = await db
    .prepare(`SELECT id, course_id, is_archived FROM topics WHERE id = ?1 LIMIT 1`)
    .bind(topicId)
    .first<{ id: string; course_id: string; is_archived: number }>();

  if (!topicRow || topicRow.is_archived === 1) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Chủ đề được chọn không tồn tại.');
  }

  if (principal.role === 'owner') {
    return;
  }

  const managedCourseIds = await resolveTeacherManagedCourseIds(db, principal);
  if (!managedCourseIds || !managedCourseIds.has(topicRow.course_id)) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Bạn không có quyền quản lý ngân hàng câu hỏi cho chủ đề thuộc lớp khác.',
    );
  }
}

async function resolveAccessibleCourseIds(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
): Promise<Set<string>> {
  if (principal.role === 'owner') {
    const res = await db
      .prepare(`SELECT id FROM courses WHERE is_archived = 0`)
      .all<{ id: string }>();
    return new Set((res.results ?? []).map((r) => r.id));
  }

  if (principal.role === 'teacher') {
    const managed = (await resolveTeacherManagedCourseIds(db, principal)) ?? new Set<string>();
    if (principal.activeClassIds.length > 0) {
      const enrolledRes = await db
        .prepare(
          `SELECT DISTINCT cc.course_id
           FROM course_classes cc
           INNER JOIN courses c ON c.id = cc.course_id
           INNER JOIN class_memberships cm ON cm.class_id = cc.class_id
           INNER JOIN classes cl ON cl.id = cm.class_id
           WHERE cm.user_id = ?1
             AND cm.membership_status = 'active'
             AND cl.is_archived = 0
             AND c.is_published = 1
             AND c.is_archived = 0`,
        )
        .bind(principal.userId)
        .all<{ course_id: string }>();
      for (const row of enrolledRes.results ?? []) {
        managed.add(row.course_id);
      }
    }
    return managed;
  }

  if (principal.activeClassIds.length === 0) {
    return new Set();
  }

  const res = await db
    .prepare(
      `SELECT DISTINCT cc.course_id
       FROM course_classes cc
       INNER JOIN courses c ON c.id = cc.course_id
       INNER JOIN class_memberships cm ON cm.class_id = cc.class_id
       INNER JOIN classes cl ON cl.id = cm.class_id
       WHERE cm.user_id = ?1
         AND cm.membership_status = 'active'
         AND cl.is_archived = 0
         AND c.is_published = 1
         AND c.is_archived = 0`,
    )
    .bind(principal.userId)
    .all<{ course_id: string }>();

  return new Set((res.results ?? []).map((r) => r.course_id));
}

export async function getCatalogForPrincipal(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
): Promise<Course[]> {
  const accessibleIds = await resolveAccessibleCourseIds(db, principal);
  if (accessibleIds.size === 0) {
    return [];
  }

  const [coursesRes, courseClassesRes, chaptersRes, lessonsRes, topicsRes] = await Promise.all([
    db
      .prepare(
        `SELECT id, code, title, description, instructor_name
         FROM courses
         WHERE is_archived = 0
         ORDER BY created_at ASC`,
      )
      .all<{
        id: string;
        code: string;
        title: string;
        description: string;
        instructor_name: string;
      }>(),
    db
      .prepare(`SELECT course_id, class_id FROM course_classes`)
      .all<{ course_id: string; class_id: string }>(),
    db
      .prepare(
        `SELECT id, course_id, title, sort_order
         FROM chapters
         ORDER BY sort_order ASC, created_at ASC`,
      )
      .all<{ id: string; course_id: string; title: string; sort_order: number }>(),
    db
      .prepare(
        `SELECT id, chapter_id, title, summary, sort_order
         FROM lessons
         ORDER BY sort_order ASC, created_at ASC`,
      )
      .all<{ id: string; chapter_id: string; title: string; summary: string; sort_order: number }>(),
    db
      .prepare(
        `SELECT
           id, course_id, chapter_id, lesson_id, title, description, estimated_minutes,
           default_question_count, default_easy_ratio, default_medium_ratio, default_hard_ratio,
           default_pass_threshold_percent, sort_order
         FROM topics
         WHERE is_archived = 0 AND is_published = 1
         ORDER BY sort_order ASC, created_at ASC`,
      )
      .all<{
        id: string;
        course_id: string;
        chapter_id: string;
        lesson_id: string;
        title: string;
        description: string;
        estimated_minutes: number;
        default_question_count: number;
        default_easy_ratio: number;
        default_medium_ratio: number;
        default_hard_ratio: number;
        default_pass_threshold_percent: number;
        sort_order: number;
      }>(),
  ]);

  const classIdsByCourse = new Map<string, string[]>();
  for (const cc of courseClassesRes.results ?? []) {
    const arr = classIdsByCourse.get(cc.course_id) ?? [];
    arr.push(cc.class_id);
    classIdsByCourse.set(cc.course_id, arr);
  }

  const topicsByLesson = new Map<string, Topic[]>();
  for (const t of topicsRes.results ?? []) {
    const arr = topicsByLesson.get(t.lesson_id) ?? [];
    arr.push({
      id: t.id,
      courseId: t.course_id,
      chapterId: t.chapter_id,
      lessonId: t.lesson_id,
      title: t.title,
      description: t.description,
      estimatedMinutes: t.estimated_minutes,
      defaultQuestionCount: t.default_question_count,
      defaultRatios: {
        easy: t.default_easy_ratio,
        medium: t.default_medium_ratio,
        hard: t.default_hard_ratio,
      },
      defaultPassThresholdPercent: t.default_pass_threshold_percent,
    });
    topicsByLesson.set(t.lesson_id, arr);
  }

  const lessonsByChapter = new Map<string, Lesson[]>();
  for (const l of lessonsRes.results ?? []) {
    const arr = lessonsByChapter.get(l.chapter_id) ?? [];
    arr.push({
      id: l.id,
      title: l.title,
      summary: l.summary,
      topics: topicsByLesson.get(l.id) ?? [],
    });
    lessonsByChapter.set(l.chapter_id, arr);
  }

  const chaptersByCourse = new Map<string, Chapter[]>();
  for (const ch of chaptersRes.results ?? []) {
    const arr = chaptersByCourse.get(ch.course_id) ?? [];
    arr.push({
      id: ch.id,
      title: ch.title,
      order: ch.sort_order,
      lessons: lessonsByChapter.get(ch.id) ?? [],
    });
    chaptersByCourse.set(ch.course_id, arr);
  }

  return (coursesRes.results ?? [])
    .filter((c) => accessibleIds.has(c.id))
    .map((c) => ({
      id: c.id,
      code: c.code,
      title: c.title,
      description: c.description,
      instructorName: c.instructor_name,
      allowedClassIds: classIdsByCourse.get(c.id) ?? [],
      chapters: chaptersByCourse.get(c.id) ?? [],
    }));
}

export async function listTopicsWithStatsForPrincipal(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  courseId?: string,
): Promise<TopicWithStats[]> {
  const accessibleIds = await resolveAccessibleCourseIds(db, principal);
  if (accessibleIds.size === 0) {
    return [];
  }

  const [topicsRes, questionCountsRes, attemptsRes, resultsRes] = await Promise.all([
    db
      .prepare(
        `SELECT
           t.id,
           t.course_id,
           t.chapter_id,
           t.lesson_id,
           t.title,
           t.description,
           t.estimated_minutes,
           t.default_question_count,
           t.default_easy_ratio,
           t.default_medium_ratio,
           t.default_hard_ratio,
           t.default_pass_threshold_percent,
           c.title AS course_title,
           ch.title AS chapter_title,
           l.title AS lesson_title
         FROM topics t
         INNER JOIN courses c ON c.id = t.course_id
         INNER JOIN chapters ch ON ch.id = t.chapter_id
         INNER JOIN lessons l ON l.id = t.lesson_id
         WHERE t.is_archived = 0
           AND t.is_published = 1
           AND c.is_archived = 0
         ORDER BY ch.sort_order ASC, l.sort_order ASC, t.sort_order ASC`,
      )
      .all<{
        id: string;
        course_id: string;
        chapter_id: string;
        lesson_id: string;
        title: string;
        description: string;
        estimated_minutes: number;
        default_question_count: number;
        default_easy_ratio: number;
        default_medium_ratio: number;
        default_hard_ratio: number;
        default_pass_threshold_percent: number;
        course_title: string;
        chapter_title: string;
        lesson_title: string;
      }>(),
    db
      .prepare(
        `SELECT topic_id, difficulty, COUNT(*) AS cnt
         FROM questions
         WHERE status = 'published'
         GROUP BY topic_id, difficulty`,
      )
      .all<{ topic_id: string; difficulty: Difficulty; cnt: number }>(),
    db
      .prepare(
        `SELECT id, topic_id
         FROM attempts
         WHERE user_id = ?1
           AND status = 'in_progress'
           AND mode = 'practice'`,
      )
      .bind(principal.userId)
      .all<{ id: string; topic_id: string }>(),
    db
      .prepare(
        `SELECT topic_id, COUNT(*) AS completed_cnt, MAX(score_percent) AS best_score
         FROM attempt_results
         WHERE user_id = ?1
         GROUP BY topic_id`,
      )
      .bind(principal.userId)
      .all<{ topic_id: string; completed_cnt: number; best_score: number | null }>(),
  ]);

  const countsMap = new Map<
    string,
    { total: number; easy: number; medium: number; hard: number }
  >();
  for (const row of questionCountsRes.results ?? []) {
    const entry = countsMap.get(row.topic_id) ?? { total: 0, easy: 0, medium: 0, hard: 0 };
    const n = Number(row.cnt) || 0;
    if (row.difficulty === 'easy') entry.easy += n;
    if (row.difficulty === 'medium') entry.medium += n;
    if (row.difficulty === 'hard') entry.hard += n;
    entry.total += n;
    countsMap.set(row.topic_id, entry);
  }

  const inProgressByTopic = new Map<string, string>();
  for (const att of attemptsRes.results ?? []) {
    inProgressByTopic.set(att.topic_id, att.id);
  }

  const statsByTopic = new Map<string, { completedCount: number; bestScore: number | null }>();
  for (const r of resultsRes.results ?? []) {
    statsByTopic.set(r.topic_id, {
      completedCount: Number(r.completed_cnt) || 0,
      bestScore: r.best_score !== null && r.best_score !== undefined ? Number(r.best_score) : null,
    });
  }

  return (topicsRes.results ?? [])
    .filter((t) => accessibleIds.has(t.course_id))
    .filter((t) => !courseId || t.course_id === courseId)
    .map((t) => {
      const qCounts = countsMap.get(t.id) ?? { total: 0, easy: 0, medium: 0, hard: 0 };
      const inProgressId = inProgressByTopic.get(t.id) ?? null;
      const st = statsByTopic.get(t.id) ?? { completedCount: 0, bestScore: null };

      return {
        id: t.id,
        courseId: t.course_id,
        chapterId: t.chapter_id,
        lessonId: t.lesson_id,
        title: t.title,
        description: t.description,
        estimatedMinutes: t.estimated_minutes,
        defaultQuestionCount: t.default_question_count,
        defaultRatios: {
          easy: t.default_easy_ratio,
          medium: t.default_medium_ratio,
          hard: t.default_hard_ratio,
        },
        defaultPassThresholdPercent: t.default_pass_threshold_percent,
        courseTitle: t.course_title,
        chapterTitle: t.chapter_title,
        lessonTitle: t.lesson_title,
        questionCounts: qCounts,
        completedAttemptsCount: st.completedCount,
        bestScorePercent: st.bestScore,
        inProgressAttemptId: inProgressId,
        isStudied: st.completedCount > 0 || Boolean(inProgressId),
      };
    });
}

export async function getTopicDetailForPrincipal(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  topicId: string,
): Promise<TopicWithStats> {
  const topicRow = await db
    .prepare(
      `SELECT id, course_id, is_archived, is_published
       FROM topics
       WHERE id = ?1
       LIMIT 1`,
    )
    .bind(topicId)
    .first<{ id: string; course_id: string; is_archived: number; is_published: number }>();

  if (!topicRow || topicRow.is_archived === 1 || topicRow.is_published === 0) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Không tìm thấy chủ đề học tập.');
  }

  const accessibleIds = await resolveAccessibleCourseIds(db, principal);
  if (!accessibleIds.has(topicRow.course_id)) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Bạn không thuộc lớp học được cấp quyền truy cập chủ đề này.',
    );
  }

  const allTopics = await listTopicsWithStatsForPrincipal(db, principal, topicRow.course_id);
  const found = allTopics.find((t) => t.id === topicId);
  if (!found) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Không tìm thấy chủ đề học tập.');
  }
  return found;
}

export async function createCourseRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  input: CourseSetupInput,
): Promise<Course> {
  assertTeacherOrOwner(principal);

  const code = (input.code ?? '').trim().toUpperCase();
  const title = (input.title ?? '').trim();
  const description = (input.description ?? '').trim();
  const instructorName = (input.instructorName ?? '').trim() || principal.displayName;

  if (!code || !title) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Mã môn học và tên môn học không được để trống.');
  }

  const validClassIds = Array.isArray(input.classIds)
    ? Array.from(
        new Set(
          input.classIds
            .filter((cid): cid is string => typeof cid === 'string' && cid.trim().length > 0)
            .map((cid) => cid.trim()),
        ),
      )
    : [];

  if (principal.role === 'teacher') {
    if (validClassIds.length === 0) {
      throw new ApiHttpError(
        403,
        'FORBIDDEN',
        'Giảng viên phải gắn khóa học mới vào ít nhất một lớp mình phụ trách.',
      );
    }
    for (const cid of validClassIds) {
      await assertClassManagePermission(db, principal, cid);
    }
  }

  const existing = await db
    .prepare(`SELECT id FROM courses WHERE upper(code) = ?1 LIMIT 1`)
    .bind(code)
    .first<{ id: string }>();
  if (existing) {
    throw new ApiHttpError(409, 'CONFLICT', `Mã môn học "${code}" đã tồn tại.`);
  }

  const courseId = `course-${code.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${crypto.randomUUID().slice(0, 6)}`;
  const nowIso = new Date().toISOString();

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO courses (
           id, code, title, description, instructor_name, is_published, is_archived, created_by_user_id, created_at, updated_at
         )
         VALUES (?1, ?2, ?3, ?4, ?5, 1, 0, ?6, ?7, ?7)`,
      )
      .bind(courseId, code, title, description, instructorName, principal.userId, nowIso),
  ];

  for (const cid of validClassIds) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO course_classes (course_id, class_id, created_at)
           VALUES (?1, ?2, ?3)
           ON CONFLICT (course_id, class_id) DO NOTHING`,
        )
        .bind(courseId, cid, nowIso),
    );
  }

  stmts.push(
    buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: 'COURSE_CREATED',
      targetType: 'system',
      targetId: courseId,
      metadata: { code, title, classIds: validClassIds },
      createdAt: nowIso,
    }),
  );

  await db.batch(stmts);

  return {
    id: courseId,
    code,
    title,
    description,
    instructorName,
    allowedClassIds: validClassIds,
    chapters: [],
  };
}

export async function setCourseClassMappings(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  courseId: string,
  classIds: string[],
): Promise<string[]> {
  await assertTeacherCourseManagePermission(db, principal, courseId);

  const nowIso = new Date().toISOString();
  const deduped = Array.from(
    new Set((classIds ?? []).map((id) => id.trim()).filter((id) => id.length > 0)),
  );

  if (principal.role === 'teacher') {
    for (const cid of deduped) {
      await assertClassManagePermission(db, principal, cid);
    }
  }

  const stmts: D1PreparedStatement[] = [
    db.prepare(`DELETE FROM course_classes WHERE course_id = ?1`).bind(courseId),
  ];

  for (const cid of deduped) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO course_classes (course_id, class_id, created_at)
           VALUES (?1, ?2, ?3)
           ON CONFLICT (course_id, class_id) DO NOTHING`,
        )
        .bind(courseId, cid, nowIso),
    );
  }

  stmts.push(
    buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: 'COURSE_CLASSES_UPDATED',
      targetType: 'class',
      targetId: courseId,
      metadata: { courseId, classIds: deduped },
      createdAt: nowIso,
    }),
  );

  await db.batch(stmts);
  return deduped;
}

export async function createChapterRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  input: ChapterSetupInput,
): Promise<Chapter> {
  assertTeacherOrOwner(principal);

  const title = (input.title ?? '').trim();
  if (!input.courseId || !title) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Thiếu mã khóa học hoặc tên chương.');
  }

  await assertTeacherCourseManagePermission(db, principal, input.courseId);

  const chapterId = `chap-${crypto.randomUUID().slice(0, 8)}`;
  const order = input.order && input.order >= 1 ? Math.floor(input.order) : 1;
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO chapters (id, course_id, title, sort_order, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?5)`,
    )
    .bind(chapterId, input.courseId, title, order, nowIso)
    .run();

  return {
    id: chapterId,
    title,
    order,
    lessons: [],
  };
}

export async function createLessonRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  input: LessonSetupInput,
): Promise<Lesson> {
  assertTeacherOrOwner(principal);

  const title = (input.title ?? '').trim();
  const summary = (input.summary ?? '').trim();
  if (!input.chapterId || !title) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Thiếu mã chương hoặc tên bài học.');
  }

  const chapterRow = await db
    .prepare(`SELECT course_id FROM chapters WHERE id = ?1 LIMIT 1`)
    .bind(input.chapterId)
    .first<{ course_id: string }>();
  if (!chapterRow) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Không tìm thấy chương học.');
  }
  await assertTeacherCourseManagePermission(db, principal, chapterRow.course_id);

  const lessonId = `les-${crypto.randomUUID().slice(0, 8)}`;
  const order = input.order && input.order >= 1 ? Math.floor(input.order) : 1;
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO lessons (id, chapter_id, title, summary, sort_order, created_at, updated_at)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)`,
    )
    .bind(lessonId, input.chapterId, title, summary, order, nowIso)
    .run();

  return {
    id: lessonId,
    title,
    summary,
    topics: [],
  };
}

export async function createTopicRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  input: TopicSetupInput,
): Promise<Topic> {
  assertTeacherOrOwner(principal);

  const title = (input.title ?? '').trim();
  const description = (input.description ?? '').trim();
  const estimatedMinutes =
    input.estimatedMinutes && input.estimatedMinutes >= 1
      ? Math.floor(input.estimatedMinutes)
      : 15;
  const order = input.order && input.order >= 1 ? Math.floor(input.order) : 1;

  if (!input.courseId || !input.chapterId || !input.lessonId || !title) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Thiếu thông tin khóa học, chương, bài học hoặc tiêu đề chủ đề.',
    );
  }

  await assertTeacherCourseManagePermission(db, principal, input.courseId);

  const defaultQuestionCount =
    input.defaultQuestionCount !== undefined ? input.defaultQuestionCount : 10;
  if (
    !Number.isInteger(defaultQuestionCount) ||
    defaultQuestionCount < 1 ||
    defaultQuestionCount > 50
  ) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Số câu mặc định của chủ đề phải là số nguyên từ 1 đến 50.',
    );
  }

  const defaultEasyRatio =
    input.defaultEasyRatio !== undefined ? input.defaultEasyRatio : 30;
  const defaultMediumRatio =
    input.defaultMediumRatio !== undefined ? input.defaultMediumRatio : 50;
  const defaultHardRatio =
    input.defaultHardRatio !== undefined ? input.defaultHardRatio : 20;
  if (
    !Number.isInteger(defaultEasyRatio) ||
    !Number.isInteger(defaultMediumRatio) ||
    !Number.isInteger(defaultHardRatio) ||
    defaultEasyRatio < 0 ||
    defaultMediumRatio < 0 ||
    defaultHardRatio < 0 ||
    defaultEasyRatio + defaultMediumRatio + defaultHardRatio !== 100
  ) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Tỷ lệ dễ/trung bình/khó mặc định của chủ đề phải là số nguyên >= 0 và có tổng bằng 100.',
    );
  }

  const defaultPassThresholdPercent =
    input.defaultPassThresholdPercent !== undefined
      ? input.defaultPassThresholdPercent
      : 80;
  if (
    !Number.isInteger(defaultPassThresholdPercent) ||
    defaultPassThresholdPercent < 1 ||
    defaultPassThresholdPercent > 100
  ) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Ngưỡng điểm đạt mặc định của chủ đề phải là số nguyên từ 1 đến 100.',
    );
  }

  const topicId = `topic-${crypto.randomUUID().slice(0, 8)}`;
  const nowIso = new Date().toISOString();

  await db
    .prepare(
      `INSERT INTO topics (
         id, course_id, chapter_id, lesson_id, title, description, estimated_minutes,
         default_question_count, default_easy_ratio, default_medium_ratio, default_hard_ratio,
         default_pass_threshold_percent, sort_order, is_published, is_archived, created_at, updated_at
       )
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13, 1, 0, ?14, ?14)`,
    )
    .bind(
      topicId,
      input.courseId,
      input.chapterId,
      input.lessonId,
      title,
      description,
      estimatedMinutes,
      defaultQuestionCount,
      defaultEasyRatio,
      defaultMediumRatio,
      defaultHardRatio,
      defaultPassThresholdPercent,
      order,
      nowIso,
    )
    .run();

  return {
    id: topicId,
    courseId: input.courseId,
    chapterId: input.chapterId,
    lessonId: input.lessonId,
    title,
    description,
    estimatedMinutes,
    defaultQuestionCount,
    defaultRatios: {
      easy: defaultEasyRatio,
      medium: defaultMediumRatio,
      hard: defaultHardRatio,
    },
    defaultPassThresholdPercent,
  };
}

// ============================================================================
// SLICE 4: TEACHER QUESTION BANK CRUD & CSV/JSON IMPORT
// ============================================================================

function validateQuestionPayloadForPublishOrSave(input: {
  topicId: string;
  difficulty: Difficulty;
  stem: string;
  options: QuestionOption[];
  correctOptionId: string;
  explanation: string;
  externalCode?: string;
}): void {
  if (!input.topicId || !input.topicId.trim()) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Phải chọn chủ đề (topicId) cho câu hỏi.');
  }
  if (
    input.difficulty !== 'easy' &&
    input.difficulty !== 'medium' &&
    input.difficulty !== 'hard'
  ) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Độ khó của câu hỏi phải là easy, medium hoặc hard.',
    );
  }
  const stem = (input.stem ?? '').trim();
  if (!stem || stem.length > 4000) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Nội dung câu hỏi (stem) không được rỗng và không vượt quá 4000 ký tự.',
    );
  }
  if (!Array.isArray(input.options) || input.options.length !== 4) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Mỗi câu hỏi bắt buộc có đúng 4 phương án trả lời.',
    );
  }

  const seenIds = new Set<string>();
  for (const opt of input.options) {
    const oid = (opt.id ?? '').trim().toUpperCase();
    const otext = (opt.text ?? '').trim();
    if (!oid || !CANONICAL_SBA_OPTION_IDS.has(oid) || seenIds.has(oid)) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        'Mã phương án trả lời phải gồm đủ và không trùng lặp 4 mã A, B, C, D.',
      );
    }
    if (!otext || otext.length > 1000) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        `Nội dung phương án "${oid}" không được để trống và không vượt quá 1000 ký tự.`,
      );
    }
    seenIds.add(oid);
  }

  const correctId = (input.correctOptionId ?? '').trim().toUpperCase();
  if (!seenIds.has(correctId)) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Phương án đúng (correctOptionId) phải trùng với một trong 4 phương án A, B, C, D.',
    );
  }

  const explanation = (input.explanation ?? '').trim();
  if (!explanation || explanation.length > 4000) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Giải thích đáp án (explanation) không được rỗng và không vượt quá 4000 ký tự.',
    );
  }

  if (input.externalCode && input.externalCode.trim().length > 80) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Mã câu hỏi (externalCode) không được vượt quá 80 ký tự.',
    );
  }
}

export async function listQuestionsForTeacher(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  filter?: QuestionListFilter,
): Promise<ManagedQuestion[]> {
  assertTeacherOrOwner(principal);
  const managedCourseIds = await resolveTeacherManagedCourseIds(db, principal);
  if (managedCourseIds && managedCourseIds.size === 0) {
    return [];
  }

  const [questionsRes, optionsRes] = await Promise.all([
    db
      .prepare(
        `SELECT
           q.id,
           q.topic_id,
           t.course_id,
           q.difficulty,
           q.stem,
           q.correct_option_id,
           q.explanation,
           q.status,
           q.version,
           q.external_code,
           q.created_at,
           q.updated_at
         FROM questions q
         INNER JOIN topics t ON t.id = q.topic_id
         ORDER BY q.created_at DESC`,
      )
      .all<{
        id: string;
        topic_id: string;
        course_id: string;
        difficulty: Difficulty;
        stem: string;
        correct_option_id: string;
        explanation: string;
        status: QuestionStatus;
        version: number;
        external_code: string | null;
        created_at: string;
        updated_at: string;
      }>(),
    db
      .prepare(
        `SELECT question_id, option_id, option_text
         FROM question_options
         ORDER BY sort_order ASC`,
      )
      .all<{ question_id: string; option_id: string; option_text: string }>(),
  ]);

  const optionsByQuestion = new Map<string, QuestionOption[]>();
  for (const opt of optionsRes.results ?? []) {
    const arr = optionsByQuestion.get(opt.question_id) ?? [];
    arr.push({ id: opt.option_id, text: opt.option_text });
    optionsByQuestion.set(opt.question_id, arr);
  }

  const searchLower = filter?.search?.trim().toLowerCase() ?? '';

  return (questionsRes.results ?? [])
    .filter((q) => {
      if (managedCourseIds && !managedCourseIds.has(q.course_id)) return false;
      if (filter?.topicId && q.topic_id !== filter.topicId) return false;
      if (filter?.difficulty && q.difficulty !== filter.difficulty) return false;
      if (filter?.status && q.status !== filter.status) return false;
      if (searchLower) {
        const hay = `${q.stem} ${q.explanation} ${q.external_code ?? ''}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }
      return true;
    })
    .map((q) => ({
      id: q.id,
      topicId: q.topic_id,
      difficulty: q.difficulty,
      stem: q.stem,
      options: optionsByQuestion.get(q.id) ?? [],
      correctOptionId: q.correct_option_id,
      explanation: q.explanation,
      status: q.status,
      version: q.version,
      ...(q.external_code ? { externalCode: q.external_code } : {}),
      createdAt: q.created_at,
      updatedAt: q.updated_at,
    }));
}

export async function getQuestionForTeacher(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  questionId: string,
): Promise<ManagedQuestion> {
  assertTeacherOrOwner(principal);

  const q = await db
    .prepare(
      `SELECT
         q.id, q.topic_id, t.course_id, q.difficulty, q.stem, q.correct_option_id, q.explanation,
         q.status, q.version, q.external_code, q.created_at, q.updated_at
       FROM questions q
       INNER JOIN topics t ON t.id = q.topic_id
       WHERE q.id = ?1
       LIMIT 1`,
    )
    .bind(questionId)
    .first<{
      id: string;
      topic_id: string;
      course_id: string;
      difficulty: Difficulty;
      stem: string;
      correct_option_id: string;
      explanation: string;
      status: QuestionStatus;
      version: number;
      external_code: string | null;
      created_at: string;
      updated_at: string;
    }>();

  if (!q) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Không tìm thấy câu hỏi.');
  }

  if (principal.role === 'teacher') {
    const managedCourseIds = await resolveTeacherManagedCourseIds(db, principal);
    if (!managedCourseIds || !managedCourseIds.has(q.course_id)) {
      throw new ApiHttpError(
        403,
        'FORBIDDEN',
        'Bạn không có quyền truy cập câu hỏi thuộc khóa học do giảng viên khác phụ trách.',
      );
    }
  }

  const optsRes = await db
    .prepare(
      `SELECT option_id, option_text
       FROM question_options
       WHERE question_id = ?1
       ORDER BY sort_order ASC`,
    )
    .bind(questionId)
    .all<{ option_id: string; option_text: string }>();

  return {
    id: q.id,
    topicId: q.topic_id,
    difficulty: q.difficulty,
    stem: q.stem,
    options: (optsRes.results ?? []).map((o) => ({ id: o.option_id, text: o.option_text })),
    correctOptionId: q.correct_option_id,
    explanation: q.explanation,
    status: q.status,
    version: q.version,
    ...(q.external_code ? { externalCode: q.external_code } : {}),
    createdAt: q.created_at,
    updatedAt: q.updated_at,
  };
}

export async function createQuestionRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  input: QuestionInput,
): Promise<ManagedQuestion> {
  assertTeacherOrOwner(principal);
  validateQuestionPayloadForPublishOrSave(input);
  await assertTeacherTopicManagePermission(db, principal, input.topicId.trim());

  const externalCode = input.externalCode?.trim() || undefined;
  if (externalCode) {
    const dup = await db
      .prepare(`SELECT id FROM questions WHERE external_code = ?1 LIMIT 1`)
      .bind(externalCode)
      .first<{ id: string }>();
    if (dup) {
      throw new ApiHttpError(
        409,
        'CONFLICT',
        `Mã câu hỏi "${externalCode}" đã tồn tại trong ngân hàng câu hỏi.`,
      );
    }
  }

  const status: QuestionStatus =
    input.status === 'draft' || input.status === 'archived' ? input.status : 'published';
  const questionId = `q-${crypto.randomUUID()}`;
  const nowIso = new Date().toISOString();
  const normalizedOptions = input.options.map((o) => ({
    id: o.id.trim().toUpperCase(),
    text: o.text.trim(),
  }));
  const correctOptionId = input.correctOptionId.trim().toUpperCase();

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO questions (
           id, topic_id, difficulty, stem, correct_option_id, explanation,
           status, version, external_code, created_by_user_id, created_at, updated_at
         )
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, ?9, ?10, ?10)`,
      )
      .bind(
        questionId,
        input.topicId.trim(),
        input.difficulty,
        input.stem.trim(),
        correctOptionId,
        input.explanation.trim(),
        status,
        externalCode ?? null,
        principal.userId,
        nowIso,
      ),
  ];

  normalizedOptions.forEach((opt, idx) => {
    stmts.push(
      db
        .prepare(
          `INSERT INTO question_options (question_id, option_id, option_text, sort_order)
           VALUES (?1, ?2, ?3, ?4)`,
        )
        .bind(questionId, opt.id, opt.text, idx + 1),
    );
  });

  stmts.push(
    buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: 'QUESTION_CREATED',
      targetType: 'question',
      targetId: questionId,
      metadata: {
        topicId: input.topicId.trim(),
        difficulty: input.difficulty,
        status,
        externalCode,
      },
      createdAt: nowIso,
    }),
  );

  await db.batch(stmts);

  return {
    id: questionId,
    topicId: input.topicId.trim(),
    difficulty: input.difficulty,
    stem: input.stem.trim(),
    options: normalizedOptions,
    correctOptionId,
    explanation: input.explanation.trim(),
    status,
    version: 1,
    ...(externalCode ? { externalCode } : {}),
    createdAt: nowIso,
    updatedAt: nowIso,
  };
}

export async function updateQuestionRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  questionId: string,
  input: Partial<QuestionInput>,
): Promise<ManagedQuestion> {
  const current = await getQuestionForTeacher(db, principal, questionId);

  const nextTopicId = input.topicId !== undefined ? input.topicId.trim() : current.topicId;
  const nextDifficulty = input.difficulty ?? current.difficulty;
  const nextStem = input.stem !== undefined ? input.stem.trim() : current.stem;
  const nextOptions =
    input.options !== undefined
      ? input.options.map((o) => ({ id: o.id.trim().toUpperCase(), text: o.text.trim() }))
      : current.options;
  const nextCorrect =
    input.correctOptionId !== undefined
      ? input.correctOptionId.trim().toUpperCase()
      : current.correctOptionId;
  const nextExplanation =
    input.explanation !== undefined ? input.explanation.trim() : current.explanation;
  const nextStatus = input.status ?? current.status;
  const nextExternalCode =
    input.externalCode !== undefined
      ? input.externalCode.trim() || undefined
      : current.externalCode;

  validateQuestionPayloadForPublishOrSave({
    topicId: nextTopicId,
    difficulty: nextDifficulty,
    stem: nextStem,
    options: nextOptions,
    correctOptionId: nextCorrect,
    explanation: nextExplanation,
  });

  if (nextTopicId !== current.topicId) {
    await assertTeacherTopicManagePermission(db, principal, nextTopicId);
  }

  if (nextExternalCode && nextExternalCode !== current.externalCode) {
    const dup = await db
      .prepare(`SELECT id FROM questions WHERE external_code = ?1 AND id != ?2 LIMIT 1`)
      .bind(nextExternalCode, questionId)
      .first<{ id: string }>();
    if (dup) {
      throw new ApiHttpError(
        409,
        'CONFLICT',
        `Mã câu hỏi "${nextExternalCode}" đã được sử dụng cho một câu hỏi khác.`,
      );
    }
  }

  const nextVersion = current.version + 1;
  const nowIso = new Date().toISOString();

  const stmts: D1PreparedStatement[] = [
    db
      .prepare(
        `UPDATE questions
         SET topic_id = ?2,
             difficulty = ?3,
             stem = ?4,
             correct_option_id = ?5,
             explanation = ?6,
             status = ?7,
             version = version + 1,
             external_code = ?8,
             updated_at = ?9
         WHERE id = ?1`,
      )
      .bind(
        questionId,
        nextTopicId,
        nextDifficulty,
        nextStem,
        nextCorrect,
        nextExplanation,
        nextStatus,
        nextExternalCode ?? null,
        nowIso,
      ),
    db.prepare(`DELETE FROM question_options WHERE question_id = ?1`).bind(questionId),
  ];

  nextOptions.forEach((opt, idx) => {
    stmts.push(
      db
        .prepare(
          `INSERT INTO question_options (question_id, option_id, option_text, sort_order)
           VALUES (?1, ?2, ?3, ?4)`,
        )
        .bind(questionId, opt.id, opt.text, idx + 1),
    );
  });

  stmts.push(
    buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: 'QUESTION_UPDATED',
      targetType: 'question',
      targetId: questionId,
      metadata: {
        previousVersion: current.version,
        newVersion: nextVersion,
        status: nextStatus,
      },
      createdAt: nowIso,
    }),
  );

  await db.batch(stmts);

  return {
    id: questionId,
    topicId: nextTopicId,
    difficulty: nextDifficulty,
    stem: nextStem,
    options: nextOptions,
    correctOptionId: nextCorrect,
    explanation: nextExplanation,
    status: nextStatus,
    version: nextVersion,
    ...(nextExternalCode ? { externalCode: nextExternalCode } : {}),
    createdAt: current.createdAt,
    updatedAt: nowIso,
  };
}

export async function publishQuestionRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  questionId: string,
): Promise<ManagedQuestion> {
  const current = await getQuestionForTeacher(db, principal, questionId);
  validateQuestionPayloadForPublishOrSave(current);

  const nowIso = new Date().toISOString();
  await db.batch([
    db
      .prepare(`UPDATE questions SET status = 'published', updated_at = ?2 WHERE id = ?1`)
      .bind(questionId, nowIso),
    buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: 'QUESTION_PUBLISHED',
      targetType: 'question',
      targetId: questionId,
      metadata: { version: current.version },
      createdAt: nowIso,
    }),
  ]);

  return {
    ...current,
    status: 'published',
    updatedAt: nowIso,
  };
}

export async function archiveQuestionRecord(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  questionId: string,
): Promise<ManagedQuestion> {
  const current = await getQuestionForTeacher(db, principal, questionId);
  const nowIso = new Date().toISOString();

  await db.batch([
    db
      .prepare(`UPDATE questions SET status = 'archived', updated_at = ?2 WHERE id = ?1`)
      .bind(questionId, nowIso),
    buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: 'QUESTION_ARCHIVED',
      targetType: 'question',
      targetId: questionId,
      metadata: { version: current.version },
      createdAt: nowIso,
    }),
  ]);

  return {
    ...current,
    status: 'archived',
    updatedAt: nowIso,
  };
}

async function loadQuestionImportValidationContext(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
): Promise<{
  topicsById: Map<string, TopicLookupInfo>;
  unauthorizedTopicIds: Set<string>;
  existingExternalCodes: Set<string>;
}> {
  const [topicsRes, codesRes, managedCourseIds] = await Promise.all([
    db
      .prepare(`SELECT id, title, course_id FROM topics WHERE is_archived = 0`)
      .all<{ id: string; title: string; course_id: string }>(),
    db
      .prepare(`SELECT external_code FROM questions WHERE external_code IS NOT NULL`)
      .all<{ external_code: string }>(),
    resolveTeacherManagedCourseIds(db, principal),
  ]);

  const topicsById = new Map<string, TopicLookupInfo>();
  const unauthorizedTopicIds = new Set<string>();
  for (const t of topicsRes.results ?? []) {
    if (managedCourseIds !== null && !managedCourseIds.has(t.course_id)) {
      unauthorizedTopicIds.add(t.id);
    } else {
      topicsById.set(t.id, { id: t.id, title: t.title });
    }
  }

  const existingExternalCodes = new Set<string>();
  for (const c of codesRes.results ?? []) {
    if (c.external_code) {
      existingExternalCodes.add(c.external_code);
    }
  }

  return { topicsById, unauthorizedTopicIds, existingExternalCodes };
}

export async function previewQuestionsImport(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  params: {
    format: 'csv' | 'json';
    content: string;
    defaultTopicId?: string;
  },
): Promise<QuestionImportPreview> {
  assertTeacherOrOwner(principal);
  const ctx = await loadQuestionImportValidationContext(db, principal);

  if (params.defaultTopicId && ctx.unauthorizedTopicIds.has(params.defaultTopicId.trim())) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Bạn không có quyền nhập câu hỏi vào chủ đề thuộc lớp do giảng viên khác phụ trách.',
    );
  }

  const preview = validateAndBuildQuestionImportPreview({
    format: params.format,
    content: params.content,
    defaultTopicId: params.defaultTopicId,
    topicsById: ctx.topicsById,
    existingExternalCodes: ctx.existingExternalCodes,
  });

  if (preview.rows.some((r) => r.topicId && ctx.unauthorizedTopicIds.has(r.topicId))) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Tệp nhập chứa câu hỏi trỏ đến chủ đề ngoài phạm vi lớp bạn phụ trách.',
    );
  }

  return {
    format: preview.format,
    totalRows: preview.totalRows,
    validCount: preview.validCount,
    invalidCount: preview.invalidCount,
    rows: preview.rows.map((r) => ({
      rowNumber: r.rowNumber,
      ...(r.externalCode ? { externalCode: r.externalCode } : {}),
      ...(r.topicId ? { topicId: r.topicId } : {}),
      ...(r.difficulty ? { difficulty: r.difficulty } : {}),
      stemPreview: r.stemPreview,
      isValid: r.isValid,
      errors: r.errors,
    })),
  };
}

export const DEFAULT_IMPORT_CHUNK_CLAIM_TTL_MS = 30_000;

interface ImportJobLedgerRow {
  id: string;
  format: 'csv' | 'json';
  status: 'in_progress' | 'completed' | 'partial' | 'failed';
  total_rows: number;
  imported_count: number;
  skipped_invalid_count: number;
  chunks_committed: number;
  total_chunks: number;
  last_chunk_index: number;
  committed_chunk_keys_json: string;
}

interface ImportChunkLedgerRow {
  id: string;
  job_id: string;
  chunk_index: number;
  payload_sha256: string;
  status: 'in_progress' | 'committed' | 'partial' | 'failed';
  claim_token: string | null;
  claim_expires_at: string | null;
  total_rows: number;
  valid_rows_count: number;
  imported_count: number;
  skipped_invalid_count: number;
  committed_row_indices_json: string;
  error_message: string | null;
}

export async function computeQuestionImportChunkSha256(params: {
  format: 'csv' | 'json';
  defaultTopicId?: string;
  content: string;
}): Promise<string> {
  const normalizedContent = (params.content ?? '').replace(/\r\n/g, '\n').trim();
  const canonical = JSON.stringify({
    format: params.format,
    defaultTopicId: (params.defaultTopicId ?? '').trim(),
    content: normalizedContent,
  });
  const encoded = new TextEncoder().encode(canonical);
  const digest = await crypto.subtle.digest('SHA-256', encoded);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

async function readImportJobRow(
  db: D1DatabaseLike,
  userId: string,
  idempotencyKey: string,
): Promise<ImportJobLedgerRow | null> {
  return db
    .prepare(
      `SELECT
         id, format, status, total_rows, imported_count, skipped_invalid_count,
         chunks_committed, total_chunks, last_chunk_index, committed_chunk_keys_json
       FROM question_import_jobs
       WHERE created_by_user_id = ?1 AND idempotency_key = ?2
       LIMIT 1`,
    )
    .bind(userId, idempotencyKey)
    .first<ImportJobLedgerRow>();
}

async function readImportChunkRow(
  db: D1DatabaseLike,
  jobId: string,
  chunkIndex: number,
): Promise<ImportChunkLedgerRow | null> {
  return db
    .prepare(
      `SELECT
         id, job_id, chunk_index, payload_sha256, status, claim_token, claim_expires_at,
         total_rows, valid_rows_count, imported_count, skipped_invalid_count,
         committed_row_indices_json, error_message
       FROM question_import_job_chunks
       WHERE job_id = ?1 AND chunk_index = ?2
       LIMIT 1`,
    )
    .bind(jobId, chunkIndex)
    .first<ImportChunkLedgerRow>();
}

async function recomputeAndPersistImportJobSummary(
  db: D1DatabaseLike,
  jobId: string,
  lastChunkIndex: number,
  nowIso: string,
  errorRecordJson?: string,
  beforeSummaryUpdateHook?: (info: {
    jobId: string;
    chunkIndex: number;
  }) => Promise<void> | void,
): Promise<ImportJobLedgerRow> {
  if (beforeSummaryUpdateHook) {
    await beforeSummaryUpdateHook({ jobId, chunkIndex: lastChunkIndex });
  }

  // Single atomic SQL UPDATE computing every aggregate directly from the live
  // `question_import_job_chunks` ledger at execution time. Independent Worker
  // isolates can never overwrite a newer summary with a stale JS snapshot.
  const updated = await db
    .prepare(
      `UPDATE question_import_jobs
       SET imported_count = COALESCE(
             (SELECT SUM(c.imported_count) FROM question_import_job_chunks c WHERE c.job_id = ?1),
             0
           ),
           skipped_invalid_count = COALESCE(
             (SELECT SUM(c.skipped_invalid_count) FROM question_import_job_chunks c WHERE c.job_id = ?1),
             0
           ),
           chunks_committed = COALESCE(
             (SELECT COUNT(*) FROM question_import_job_chunks c WHERE c.job_id = ?1 AND c.status = 'committed'),
             0
           ),
           committed_chunk_keys_json = COALESCE(
             (
               SELECT json_group_array(CAST(ordered.chunk_index AS TEXT))
               FROM (
                 SELECT c.chunk_index
                 FROM question_import_job_chunks c
                 WHERE c.job_id = ?1 AND c.status = 'committed'
                 ORDER BY c.chunk_index ASC
               ) ordered
             ),
             '[]'
           ),
           status = CASE
             WHEN COALESCE(
                    (SELECT COUNT(*) FROM question_import_job_chunks c WHERE c.job_id = ?1 AND c.status = 'committed'),
                    0
                  ) >= question_import_jobs.total_chunks
               AND COALESCE(
                    (SELECT COUNT(*) FROM question_import_job_chunks c WHERE c.job_id = ?1 AND c.status IN ('partial', 'failed', 'in_progress')),
                    0
                  ) = 0
               THEN 'completed'
             WHEN COALESCE(
                    (SELECT COUNT(*) FROM question_import_job_chunks c WHERE c.job_id = ?1 AND c.status = 'partial'),
                    0
                  ) > 0
               OR (
                 COALESCE(
                   (SELECT COUNT(*) FROM question_import_job_chunks c WHERE c.job_id = ?1 AND c.status = 'failed'),
                   0
                 ) > 0
                 AND COALESCE(
                   (SELECT SUM(c.imported_count) FROM question_import_job_chunks c WHERE c.job_id = ?1),
                   0
                 ) > 0
               )
               THEN 'partial'
             WHEN COALESCE(
                    (SELECT COUNT(*) FROM question_import_job_chunks c WHERE c.job_id = ?1 AND c.status = 'failed'),
                    0
                  ) > 0
               AND COALESCE(
                    (SELECT SUM(c.imported_count) FROM question_import_job_chunks c WHERE c.job_id = ?1),
                    0
                  ) = 0
               AND COALESCE(
                    (SELECT COUNT(*) FROM question_import_job_chunks c WHERE c.job_id = ?1 AND c.status = 'committed'),
                    0
                  ) = 0
               THEN 'failed'
             ELSE 'in_progress'
           END,
           last_chunk_index = CASE
             WHEN ?2 >= 0 AND ?2 > last_chunk_index THEN ?2
             ELSE last_chunk_index
           END,
           errors_json = CASE
             WHEN COALESCE(
                    (SELECT COUNT(*) FROM question_import_job_chunks c WHERE c.job_id = ?1 AND c.status = 'committed'),
                    0
                  ) >= question_import_jobs.total_chunks
               AND COALESCE(
                    (SELECT COUNT(*) FROM question_import_job_chunks c WHERE c.job_id = ?1 AND c.status IN ('partial', 'failed', 'in_progress')),
                    0
                  ) = 0
               THEN '[]'
             WHEN ?3 IS NOT NULL THEN ?3
             ELSE errors_json
           END,
           updated_at = CASE
             WHEN updated_at > ?4 THEN updated_at
             ELSE ?4
           END
       WHERE id = ?1
       RETURNING
         id, format, status, total_rows, imported_count, skipped_invalid_count,
         chunks_committed, total_chunks, last_chunk_index, committed_chunk_keys_json`,
    )
    .bind(jobId, lastChunkIndex, errorRecordJson ?? null, nowIso)
    .first<ImportJobLedgerRow>();

  if (!updated) {
    throw new ApiHttpError(500, 'INTERNAL_ERROR', 'Không thể đọc trạng thái job nhập câu hỏi.');
  }
  return updated;
}

export interface CommitQuestionsImportOptions {
  claimTtlMs?: number;
  maxWaitPolls?: number;
  pollIntervalMs?: number;
  nowMs?: () => number;
  beforeSubBatchHook?: (info: {
    jobId: string;
    chunkIndex: number;
    batchIndex: number;
    offset: number;
    claimToken: string;
    committedRowIndices: number[];
  }) => Promise<void> | void;
  afterSubBatchHook?: (info: {
    jobId: string;
    chunkIndex: number;
    batchIndex: number;
    offset: number;
    claimToken: string;
    committedRowIndices: number[];
  }) => Promise<void> | void;
  beforeFinalizeChunkHook?: (info: {
    jobId: string;
    chunkIndex: number;
    claimToken: string;
  }) => Promise<void> | void;
  beforeSummaryUpdateHook?: (info: {
    jobId: string;
    chunkIndex: number;
  }) => Promise<void> | void;
}

function createClaimSupersededError(params: {
  jobId: string;
  idempotencyKey?: string;
  chunkIndex: number;
}): ApiHttpError {
  return new ApiHttpError(
    409,
    'CONFLICT',
    'Phiên xử lý chunk import đã hết hạn hoặc bị thay thế bởi một yêu cầu khôi phục mới hơn.',
    {
      headers: { 'retry-after': '2' },
      details: {
        reason: 'CHUNK_CLAIM_SUPERSEDED',
        recoverable: true,
        importJobId: params.jobId,
        ...(params.idempotencyKey ? { idempotencyKey: params.idempotencyKey } : {}),
        chunkIndex: params.chunkIndex,
      },
    },
  );
}

export async function commitQuestionsImport(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  params: QuestionImportCommitInput,
  options?: CommitQuestionsImportOptions,
): Promise<QuestionImportCommitResult> {
  assertTeacherOrOwner(principal);

  const chunkIndex = params.chunkIndex ?? 0;
  const totalChunks = params.totalChunks ?? 1;
  if (
    !Number.isInteger(chunkIndex) ||
    chunkIndex < 0 ||
    !Number.isInteger(totalChunks) ||
    totalChunks < 1 ||
    chunkIndex >= totalChunks ||
    totalChunks > 200
  ) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Tham số phân đoạn import (chunkIndex / totalChunks) không hợp lệ.',
    );
  }

  const getNowMs = options?.nowMs ?? (() => Date.now());
  const claimTtlMs = options?.claimTtlMs ?? DEFAULT_IMPORT_CHUNK_CLAIM_TTL_MS;
  const maxWaitPolls = options?.maxWaitPolls ?? 10;
  const pollIntervalMs = options?.pollIntervalMs ?? 25;

  const trimmedIdempotencyKey = params.idempotencyKey?.trim() || undefined;
  const effectiveIdempotencyKey = trimmedIdempotencyKey ?? `single-${crypto.randomUUID()}`;
  const payloadSha256 = await computeQuestionImportChunkSha256({
    format: params.format,
    defaultTopicId: params.defaultTopicId,
    content: params.content,
  });

  // 1. Check durable job & chunk ledger FIRST so identical retries deduplicate cleanly
  //    and mismatched payloads on the same (idempotencyKey, chunkIndex) fail closed with 409 CONFLICT.
  let existingJob = trimmedIdempotencyKey
    ? await readImportJobRow(db, principal.userId, trimmedIdempotencyKey)
    : null;
  let existingChunk: ImportChunkLedgerRow | null = null;

  if (existingJob) {
    if (
      existingJob.format !== params.format ||
      existingJob.total_chunks !== totalChunks
    ) {
      throw new ApiHttpError(
        409,
        'CONFLICT',
        'Tham số job (format hoặc totalChunks) không khớp với idempotencyKey đã sử dụng trước đó.',
        {
          details: {
            reason: 'JOB_PARAMS_MISMATCH',
            importJobId: existingJob.id,
            idempotencyKey: trimmedIdempotencyKey,
            expectedFormat: existingJob.format,
            expectedTotalChunks: existingJob.total_chunks,
          },
        },
      );
    }

    existingChunk = await readImportChunkRow(db, existingJob.id, chunkIndex);
    if (existingChunk) {
      if (existingChunk.payload_sha256 !== payloadSha256) {
        throw new ApiHttpError(
          409,
          'CONFLICT',
          `Nội dung chunk ${chunkIndex + 1}/${totalChunks} không khớp với dữ liệu đã gửi trước đó cho cùng idempotencyKey. Tuyệt đối không thể dùng lại idempotencyKey + chunkIndex cho nội dung khác.`,
          {
            details: {
              reason: 'CHUNK_PAYLOAD_MISMATCH',
              importJobId: existingJob.id,
              idempotencyKey: trimmedIdempotencyKey,
              chunkIndex,
            },
          },
        );
      }

      if (existingChunk.status === 'committed') {
        return {
          format: existingJob.format,
          totalRows: existingJob.total_rows,
          importedCount: existingJob.imported_count,
          skippedInvalidCount: existingJob.skipped_invalid_count,
          chunksCommitted: existingJob.chunks_committed,
          importJobId: existingJob.id,
          idempotencyKey: trimmedIdempotencyKey,
          chunkIndex,
          chunkImportedCount: 0,
          totalChunks: existingJob.total_chunks,
          status: existingJob.status,
          deduplicated: true,
          partial: existingJob.status === 'partial',
        };
      }
    } else {
      const legacyCommittedKeys = JSON.parse(
        existingJob.committed_chunk_keys_json || '[]',
      ) as string[];
      if (legacyCommittedKeys.includes(String(chunkIndex))) {
        throw new ApiHttpError(
          409,
          'CONFLICT',
          'Chunk này đã được ghi trước migration 0004 nên không có hash đối chiếu nội dung; không thể tự động bỏ qua an toàn.',
          {
            details: {
              reason: 'LEGACY_CHUNK_HASH_UNAVAILABLE',
              importJobId: existingJob.id,
              idempotencyKey: trimmedIdempotencyKey,
              chunkIndex,
            },
          },
        );
      }
    }
  }

  // 2. Load authorization scope & existing external codes, validating chunk content
  const ctx = await loadQuestionImportValidationContext(db, principal);

  if (params.defaultTopicId && ctx.unauthorizedTopicIds.has(params.defaultTopicId.trim())) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Bạn không có quyền nhập câu hỏi vào chủ đề thuộc lớp do giảng viên khác phụ trách.',
    );
  }

  const buildPreviewExcludingCommittedRows = (committedRows: Set<number>) => {
    let effectiveExistingCodes = ctx.existingExternalCodes;
    if (committedRows.size > 0) {
      const rawPreviewForCodes = validateAndBuildQuestionImportPreview({
        format: params.format,
        content: params.content,
        defaultTopicId: params.defaultTopicId,
        topicsById: ctx.topicsById,
        existingExternalCodes: new Set<string>(),
      });
      const clonedCodes = new Set(ctx.existingExternalCodes);
      for (const row of rawPreviewForCodes.rows) {
        if (committedRows.has(row.rowNumber) && row.externalCode) {
          clonedCodes.delete(row.externalCode);
        }
      }
      effectiveExistingCodes = clonedCodes;
    }

    return validateAndBuildQuestionImportPreview({
      format: params.format,
      content: params.content,
      defaultTopicId: params.defaultTopicId,
      topicsById: ctx.topicsById,
      existingExternalCodes: effectiveExistingCodes,
    });
  };

  const initialPreviouslyCommittedRowIndices = new Set<number>(
    existingChunk && existingChunk.payload_sha256 === payloadSha256
      ? (JSON.parse(existingChunk.committed_row_indices_json || '[]') as number[])
      : [],
  );

  let preview = buildPreviewExcludingCommittedRows(initialPreviouslyCommittedRowIndices);

  if (preview.rows.some((r) => r.topicId && ctx.unauthorizedTopicIds.has(r.topicId))) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Tệp nhập chứa câu hỏi trỏ đến chủ đề ngoài phạm vi lớp bạn phụ trách.',
    );
  }

  let validRows = preview.rows.filter((r) => r.isValid && r.normalized);

  if (validRows.length === 0) {
    throw new ApiHttpError(
      422,
      'VALIDATION_ERROR',
      'Không có câu hỏi hợp lệ nào để nhập vào ngân hàng câu hỏi.',
      {
        details: {
          totalRows: preview.totalRows,
          invalidCount: preview.invalidCount,
        },
      },
    );
  }

  if (validRows.length > MAX_QUESTIONS_PER_COMMIT_REQUEST) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      `Mỗi lượt commit tối đa ${MAX_QUESTIONS_PER_COMMIT_REQUEST} câu hỏi để đảm bảo giới hạn D1 Worker. Vui lòng chia nhỏ thành nhiều chunk với idempotencyKey.`,
      {
        details: {
          maxQuestionsPerRequest: MAX_QUESTIONS_PER_COMMIT_REQUEST,
          receivedValidQuestions: validRows.length,
        },
      },
    );
  }

  const declaredTotalRows =
    typeof params.totalRows === 'number' &&
    Number.isInteger(params.totalRows) &&
    params.totalRows >= preview.totalRows
      ? params.totalRows
      : preview.totalRows;

  // 3. Race-safe upsert of parent question_import_jobs row (handles concurrent chunks for same idempotencyKey)
  const startNowIso = new Date(getNowMs()).toISOString();
  if (!existingJob) {
    const candidateJobId = `imp-${crypto.randomUUID()}`;
    await db
      .prepare(
        `INSERT INTO question_import_jobs (
           id, created_by_user_id, format, status, total_rows, imported_count, skipped_invalid_count,
           chunks_committed, total_chunks, last_chunk_index, idempotency_key, committed_chunk_keys_json,
           errors_json, created_at, updated_at
         )
         VALUES (?1, ?2, ?3, 'in_progress', ?4, 0, 0, 0, ?5, -1, ?6, '[]', '[]', ?7, ?7)
         ON CONFLICT (created_by_user_id, idempotency_key) DO NOTHING`,
      )
      .bind(
        candidateJobId,
        principal.userId,
        params.format,
        declaredTotalRows,
        totalChunks,
        effectiveIdempotencyKey,
        startNowIso,
      )
      .run();

    existingJob = await readImportJobRow(db, principal.userId, effectiveIdempotencyKey);
    if (!existingJob) {
      throw new ApiHttpError(500, 'INTERNAL_ERROR', 'Không thể khởi tạo phiên nhập câu hỏi.');
    }
    if (
      existingJob.format !== params.format ||
      existingJob.total_chunks !== totalChunks
    ) {
      throw new ApiHttpError(
        409,
        'CONFLICT',
        'Tham số job (format hoặc totalChunks) không khớp với idempotencyKey đã sử dụng trước đó.',
        {
          details: {
            reason: 'JOB_PARAMS_MISMATCH',
            importJobId: existingJob.id,
            idempotencyKey: trimmedIdempotencyKey,
          },
        },
      );
    }
  }

  const jobId = existingJob.id;

  // 4. Atomically claim (job_id, chunk_index) in question_import_job_chunks
  let activeClaimToken: string | null = null;
  let committedRowIndices: number[] = [];

  for (let poll = 0; poll <= maxWaitPolls; poll += 1) {
    const nowMs = getNowMs();
    const nowIso = new Date(nowMs).toISOString();
    const claimExpiresIso = new Date(nowMs + claimTtlMs).toISOString();
    const candidateClaimToken = crypto.randomUUID();
    const candidateChunkRowId = `impchk-${crypto.randomUUID()}`;

    // Attempt initial atomic insert claim
    const insertedRes = await db
      .prepare(
        `INSERT INTO question_import_job_chunks (
           id, job_id, chunk_index, payload_sha256, status, claim_token, claim_expires_at,
           total_rows, valid_rows_count, imported_count, skipped_invalid_count,
           committed_row_indices_json, error_message, created_at, updated_at
         )
         VALUES (?1, ?2, ?3, ?4, 'in_progress', ?5, ?6, ?7, ?8, 0, 0, '[]', NULL, ?9, ?9)
         ON CONFLICT (job_id, chunk_index) DO NOTHING
         RETURNING id, committed_row_indices_json`,
      )
      .bind(
        candidateChunkRowId,
        jobId,
        chunkIndex,
        payloadSha256,
        candidateClaimToken,
        claimExpiresIso,
        preview.totalRows,
        validRows.length,
        nowIso,
      )
      .all<{ id: string; committed_row_indices_json: string }>();

    if (insertedRes.results && insertedRes.results.length > 0) {
      activeClaimToken = candidateClaimToken;
      committedRowIndices = [];
      break;
    }

    // Row already exists: inspect hash and status
    const currentChunk = await readImportChunkRow(db, jobId, chunkIndex);
    if (!currentChunk) {
      continue;
    }

    if (currentChunk.payload_sha256 !== payloadSha256) {
      throw new ApiHttpError(
        409,
        'CONFLICT',
        `Nội dung chunk ${chunkIndex + 1}/${totalChunks} không khớp với dữ liệu đã gửi trước đó cho cùng idempotencyKey.`,
        {
          details: {
            reason: 'CHUNK_PAYLOAD_MISMATCH',
            importJobId: jobId,
            idempotencyKey: trimmedIdempotencyKey,
            chunkIndex,
          },
        },
      );
    }

    if (currentChunk.status === 'committed') {
      const freshJob = (await readImportJobRow(db, principal.userId, effectiveIdempotencyKey)) ?? existingJob;
      return {
        format: freshJob.format,
        totalRows: freshJob.total_rows,
        importedCount: freshJob.imported_count,
        skippedInvalidCount: freshJob.skipped_invalid_count,
        chunksCommitted: freshJob.chunks_committed,
        importJobId: freshJob.id,
        ...(trimmedIdempotencyKey ? { idempotencyKey: trimmedIdempotencyKey } : {}),
        chunkIndex,
        chunkImportedCount: 0,
        totalChunks: freshJob.total_chunks,
        status: freshJob.status,
        deduplicated: true,
        partial: freshJob.status === 'partial',
      };
    }

    // Reclaim if partial/failed OR expired in_progress claim
    const reclaimRes = await db
      .prepare(
        `UPDATE question_import_job_chunks
         SET status = 'in_progress',
             claim_token = ?4,
             claim_expires_at = ?5,
             updated_at = ?6
         WHERE job_id = ?1
           AND chunk_index = ?2
           AND payload_sha256 = ?3
           AND (
             status IN ('partial', 'failed')
             OR (
               status = 'in_progress'
               AND (claim_expires_at IS NULL OR claim_expires_at <= ?6)
             )
           )
         RETURNING id, committed_row_indices_json`,
      )
      .bind(jobId, chunkIndex, payloadSha256, candidateClaimToken, claimExpiresIso, nowIso)
      .all<{ id: string; committed_row_indices_json: string }>();

    if (reclaimRes.results && reclaimRes.results.length > 0) {
      activeClaimToken = candidateClaimToken;
      committedRowIndices = JSON.parse(
        reclaimRes.results[0].committed_row_indices_json || '[]',
      ) as number[];
      break;
    }

    if (poll < maxWaitPolls && pollIntervalMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  }

  if (!activeClaimToken) {
    const finalChunk = await readImportChunkRow(db, jobId, chunkIndex);
    if (finalChunk && finalChunk.payload_sha256 !== payloadSha256) {
      throw new ApiHttpError(
        409,
        'CONFLICT',
        `Nội dung chunk ${chunkIndex + 1}/${totalChunks} không khớp với dữ liệu đã gửi trước đó cho cùng idempotencyKey.`,
        {
          details: {
            reason: 'CHUNK_PAYLOAD_MISMATCH',
            importJobId: jobId,
            idempotencyKey: trimmedIdempotencyKey,
            chunkIndex,
          },
        },
      );
    }
    if (finalChunk && finalChunk.status === 'committed') {
      const freshJob = (await readImportJobRow(db, principal.userId, effectiveIdempotencyKey)) ?? existingJob;
      return {
        format: freshJob.format,
        totalRows: freshJob.total_rows,
        importedCount: freshJob.imported_count,
        skippedInvalidCount: freshJob.skipped_invalid_count,
        chunksCommitted: freshJob.chunks_committed,
        importJobId: freshJob.id,
        ...(trimmedIdempotencyKey ? { idempotencyKey: trimmedIdempotencyKey } : {}),
        chunkIndex,
        chunkImportedCount: 0,
        totalChunks: freshJob.total_chunks,
        status: freshJob.status,
        deduplicated: true,
        partial: freshJob.status === 'partial',
      };
    }

    throw new ApiHttpError(
      409,
      'CONFLICT',
      `Chunk ${chunkIndex + 1}/${totalChunks} đang được xử lý đồng thời bởi một yêu cầu khác, vui lòng thử lại sau giây lát.`,
      {
        headers: { 'retry-after': '2' },
        details: {
          reason: 'CHUNK_IN_PROGRESS',
          recoverable: true,
          importJobId: jobId,
          idempotencyKey: trimmedIdempotencyKey,
          chunkIndex,
        },
      },
    );
  }

  // 5. Filter out rows already durably committed in an earlier partial attempt of THIS chunk.
  //    If additional rows were committed between initial read and claim takeover, rebuild
  //    the in-memory preview excluding those rows' external_codes so skipped_invalid_count stays exact.
  const committedIndexSet = new Set<number>(committedRowIndices);
  if (
    committedIndexSet.size !== initialPreviouslyCommittedRowIndices.size ||
    committedRowIndices.some((idx) => !initialPreviouslyCommittedRowIndices.has(idx))
  ) {
    preview = buildPreviewExcludingCommittedRows(committedIndexSet);
    validRows = preview.rows.filter((r) => r.isValid && r.normalized);
  }
  const remainingValidRows = validRows.filter((r) => !committedIndexSet.has(r.rowNumber));

  const QUESTIONS_PER_SUB_BATCH = 8; // 8 * 5 (1 fenced question + 4 fenced options) + 1 fenced chunk progress & lease renewal update = 41 stmts in 1 atomic D1 batch
  let questionsCommittedInRequest = 0;

  try {
    let batchIndex = 0;
    for (let offset = 0; offset < remainingValidRows.length; offset += QUESTIONS_PER_SUB_BATCH) {
      if (options?.beforeSubBatchHook) {
        await options.beforeSubBatchHook({
          jobId,
          chunkIndex,
          batchIndex,
          offset,
          claimToken: activeClaimToken,
          committedRowIndices: Array.from(committedIndexSet).sort((a, b) => a - b),
        });
      }

      const batchRows = remainingValidRows.slice(offset, offset + QUESTIONS_PER_SUB_BATCH);
      const batchNowMs = getNowMs();
      const batchNowIso = new Date(batchNowMs).toISOString();
      const renewedExpiresIso = new Date(batchNowMs + claimTtlMs).toISOString();
      const stmts: D1PreparedStatement[] = [];
      const questionStmtIndices: number[] = [];
      const optionStmtIndices: number[] = [];
      let expectedOptionsCount = 0;

      const nextCommittedSet = new Set<number>(committedIndexSet);

      for (const row of batchRows) {
        const item = row.normalized!;
        const qId = `q-${crypto.randomUUID()}`;
        nextCommittedSet.add(row.rowNumber);

        // Lease-fenced INSERT: writes 0 rows if claim_token was superseded, chunk left
        // 'in_progress', payload_sha256 mismatched, or claim_expires_at already passed.
        questionStmtIndices.push(stmts.length);
        stmts.push(
          db
            .prepare(
              `INSERT INTO questions (
                 id, topic_id, difficulty, stem, correct_option_id, explanation,
                 status, version, external_code, created_by_user_id, created_at, updated_at
               )
               SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, ?9, ?10, ?10
               WHERE EXISTS (
                 SELECT 1
                 FROM question_import_job_chunks c
                 WHERE c.job_id = ?11
                   AND c.chunk_index = ?12
                   AND c.status = 'in_progress'
                   AND c.claim_token = ?13
                   AND c.payload_sha256 = ?14
                   AND (c.claim_expires_at IS NULL OR c.claim_expires_at > ?10)
               )
               RETURNING id`,
            )
            .bind(
              qId,
              item.topicId,
              item.difficulty,
              item.stem,
              item.correctOptionId,
              item.explanation,
              item.status,
              item.externalCode ?? null,
              principal.userId,
              batchNowIso,
              jobId,
              chunkIndex,
              activeClaimToken,
              payloadSha256,
            ),
        );

        item.options.forEach((opt, idx) => {
          expectedOptionsCount += 1;
          optionStmtIndices.push(stmts.length);
          stmts.push(
            db
              .prepare(
                `INSERT INTO question_options (question_id, option_id, option_text, sort_order)
                 SELECT ?1, ?2, ?3, ?4
                 WHERE EXISTS (
                   SELECT 1
                   FROM questions q
                   INNER JOIN question_import_job_chunks c
                     ON c.job_id = ?5
                    AND c.chunk_index = ?6
                    AND c.status = 'in_progress'
                    AND c.claim_token = ?7
                    AND c.payload_sha256 = ?8
                    AND (c.claim_expires_at IS NULL OR c.claim_expires_at > ?9)
                   WHERE q.id = ?1
                 )
                 RETURNING question_id`,
              )
              .bind(
                qId,
                opt.id,
                opt.text,
                idx + 1,
                jobId,
                chunkIndex,
                activeClaimToken,
                payloadSha256,
                batchNowIso,
              ),
          );
        });
      }

      const sortedNextCommitted = Array.from(nextCommittedSet).sort((a, b) => a - b);
      const ledgerStmtIndex = stmts.length;
      stmts.push(
        db
          .prepare(
            `UPDATE question_import_job_chunks
             SET committed_row_indices_json = ?4,
                 imported_count = ?5,
                 claim_expires_at = ?6,
                 updated_at = ?7
             WHERE job_id = ?1
               AND chunk_index = ?2
               AND status = 'in_progress'
               AND claim_token = ?3
               AND payload_sha256 = ?8
               AND (claim_expires_at IS NULL OR claim_expires_at > ?7)
             RETURNING id`,
          )
          .bind(
            jobId,
            chunkIndex,
            activeClaimToken,
            JSON.stringify(sortedNextCommitted),
            sortedNextCommitted.length,
            renewedExpiresIso,
            batchNowIso,
            payloadSha256,
          ),
      );

      const batchResults = await db.batch(stmts);
      const ledgerResult = batchResults[ledgerStmtIndex];
      const ledgerChanges =
        (ledgerResult?.results?.length ?? 0) > 0
          ? ledgerResult.results.length
          : Number(ledgerResult?.meta?.changes ?? 0);

      let insertedQuestionsCount = 0;
      for (const qStmtIdx of questionStmtIndices) {
        const res = batchResults[qStmtIdx];
        insertedQuestionsCount +=
          (res?.results?.length ?? 0) > 0 ? res.results.length : Number(res?.meta?.changes ?? 0);
      }

      let insertedOptionsCount = 0;
      for (const oStmtIdx of optionStmtIndices) {
        const res = batchResults[oStmtIdx];
        insertedOptionsCount +=
          (res?.results?.length ?? 0) > 0 ? res.results.length : Number(res?.meta?.changes ?? 0);
      }

      if (
        ledgerChanges !== 1 ||
        insertedQuestionsCount !== batchRows.length ||
        insertedOptionsCount !== expectedOptionsCount
      ) {
        // Because all INSERTs and the ledger UPDATE share the same SQL lease fence inside
        // one atomic D1 batch, a superseded/expired worker commits 0 questions, 0 options,
        // and 0 ledger changes, then aborts cleanly without touching summary or audit logs.
        throw createClaimSupersededError({
          jobId,
          idempotencyKey: trimmedIdempotencyKey,
          chunkIndex,
        });
      }

      for (const row of batchRows) {
        committedIndexSet.add(row.rowNumber);
      }
      questionsCommittedInRequest += batchRows.length;

      if (options?.afterSubBatchHook) {
        await options.afterSubBatchHook({
          jobId,
          chunkIndex,
          batchIndex,
          offset,
          claimToken: activeClaimToken,
          committedRowIndices: Array.from(committedIndexSet).sort((a, b) => a - b),
        });
      }
      batchIndex += 1;
    }
  } catch (err) {
    // If lease was superseded/expired, never overwrite chunk/job state or emit false audit logs.
    if (err instanceof ApiHttpError) {
      throw err;
    }

    const failNowIso = new Date(getNowMs()).toISOString();
    const partialErrorMsg =
      err instanceof Error ? err.message : 'Lỗi ghi lô câu hỏi vào D1.';
    const chunkTotalImported = committedIndexSet.size;
    const chunkNextStatus: 'partial' | 'failed' =
      chunkTotalImported > 0 ? 'partial' : 'failed';

    const failChunkRes = await db
      .prepare(
        `UPDATE question_import_job_chunks
         SET status = ?4,
             claim_token = NULL,
             claim_expires_at = NULL,
             error_message = ?5,
             updated_at = ?6
         WHERE job_id = ?1
           AND chunk_index = ?2
           AND status = 'in_progress'
           AND claim_token = ?3
         RETURNING id`,
      )
      .bind(jobId, chunkIndex, activeClaimToken, chunkNextStatus, partialErrorMsg, failNowIso)
      .all<{ id: string }>();

    // Only transition summary & write partial audit if THIS worker still owned the claim.
    if (!failChunkRes.results || failChunkRes.results.length === 0) {
      throw createClaimSupersededError({
        jobId,
        idempotencyKey: trimmedIdempotencyKey,
        chunkIndex,
      });
    }

    const errorRecordJson = JSON.stringify([
      {
        chunkIndex,
        committedInChunk: chunkTotalImported,
        committedInRequest: questionsCommittedInRequest,
        message: partialErrorMsg,
      },
    ]);
    const updatedJob = await recomputeAndPersistImportJobSummary(
      db,
      jobId,
      chunkIndex,
      failNowIso,
      errorRecordJson,
      options?.beforeSummaryUpdateHook,
    );

    await buildAuditLogStatement(db, {
      actorUserId: principal.userId,
      actorEmail: principal.email,
      action: 'QUESTION_IMPORT_PARTIAL',
      targetType: 'question',
      targetId: jobId,
      metadata: {
        importJobId: jobId,
        idempotencyKey: effectiveIdempotencyKey,
        chunkIndex,
        totalChunks,
        committedInRequest: questionsCommittedInRequest,
        committedInChunk: chunkTotalImported,
        totalImportedSoFar: updatedJob.imported_count,
        status: updatedJob.status,
      },
      createdAt: failNowIso,
    }).run();

    throw new ApiHttpError(
      409,
      'CONFLICT',
      `Nhập dữ liệu gián đoạn ở chunk ${chunkIndex + 1}/${totalChunks}. Đã ghi nhận ${questionsCommittedInRequest} câu hợp lệ trong lượt này (tổng ${chunkTotalImported} câu trong chunk).`,
      {
        details: {
          recoverable: true,
          importJobId: jobId,
          idempotencyKey: effectiveIdempotencyKey,
          chunkIndex,
          totalChunks,
          committedInRequest: questionsCommittedInRequest,
          committedInChunk: chunkTotalImported,
          totalImportedSoFar: updatedJob.imported_count,
          chunksCommitted: updatedJob.chunks_committed,
          status: updatedJob.status,
        },
      },
    );
  }

  // 6. Finalize chunk row as 'committed' under strict claim fence and recompute authoritative job totals
  if (options?.beforeFinalizeChunkHook) {
    await options.beforeFinalizeChunkHook({
      jobId,
      chunkIndex,
      claimToken: activeClaimToken,
    });
  }

  const doneNowIso = new Date(getNowMs()).toISOString();
  const finalizeChunkRes = await db
    .prepare(
      `UPDATE question_import_job_chunks
       SET status = 'committed',
           claim_token = NULL,
           claim_expires_at = NULL,
           skipped_invalid_count = ?4,
           error_message = NULL,
           updated_at = ?5
       WHERE job_id = ?1
         AND chunk_index = ?2
         AND status = 'in_progress'
         AND claim_token = ?3
         AND payload_sha256 = ?6
         AND (claim_expires_at IS NULL OR claim_expires_at > ?5)
       RETURNING id`,
    )
    .bind(jobId, chunkIndex, activeClaimToken, preview.invalidCount, doneNowIso, payloadSha256)
    .all<{ id: string }>();

  if (!finalizeChunkRes.results || finalizeChunkRes.results.length === 0) {
    throw createClaimSupersededError({
      jobId,
      idempotencyKey: trimmedIdempotencyKey,
      chunkIndex,
    });
  }

  const finalJob = await recomputeAndPersistImportJobSummary(
    db,
    jobId,
    chunkIndex,
    doneNowIso,
    undefined,
    options?.beforeSummaryUpdateHook,
  );

  await buildAuditLogStatement(db, {
    actorUserId: principal.userId,
    actorEmail: principal.email,
    action: 'QUESTION_IMPORTED_CSV_JSON',
    targetType: 'question',
    targetId: params.defaultTopicId ?? jobId,
    metadata: {
      importJobId: jobId,
      idempotencyKey: trimmedIdempotencyKey,
      payloadSha256,
      format: params.format,
      chunkIndex,
      totalChunks: finalJob.total_chunks,
      chunkImportedCount: questionsCommittedInRequest,
      importedCount: finalJob.imported_count,
      skippedInvalidCount: finalJob.skipped_invalid_count,
      chunksCommitted: finalJob.chunks_committed,
      status: finalJob.status,
    },
    createdAt: doneNowIso,
  }).run();

  return {
    format: finalJob.format,
    totalRows: finalJob.total_rows,
    importedCount: finalJob.imported_count,
    skippedInvalidCount: finalJob.skipped_invalid_count,
    chunksCommitted: finalJob.chunks_committed,
    importJobId: jobId,
    ...(trimmedIdempotencyKey ? { idempotencyKey: trimmedIdempotencyKey } : {}),
    chunkIndex,
    chunkImportedCount: questionsCommittedInRequest,
    totalChunks: finalJob.total_chunks,
    status: finalJob.status,
    deduplicated: false,
    partial: finalJob.status === 'partial',
  };
}

// ============================================================================
// SLICES 5–8: ATTEMPTS, FROZEN SNAPSHOT, MONOTONIC AUTOSAVE, SUBMIT & RESULTS
// ============================================================================

async function buildSanitizedActiveAttemptPayload(
  db: D1DatabaseLike,
  attemptRow: {
    id: string;
    user_id: string;
    topic_id: string;
    status: 'in_progress' | 'submitted';
    config_json: string;
    started_at: string;
    submitted_at: string | null;
  },
): Promise<ActiveAttemptPayload> {
  const [topicRow, itemsRes, responsesRes] = await Promise.all([
    db
      .prepare(
        `SELECT
           t.id,
           t.course_id,
           t.chapter_id,
           t.lesson_id,
           t.title,
           t.description,
           t.estimated_minutes,
           c.title AS course_title
         FROM topics t
         INNER JOIN courses c ON c.id = t.course_id
         WHERE t.id = ?1
         LIMIT 1`,
      )
      .bind(attemptRow.topic_id)
      .first<{
        id: string;
        course_id: string;
        chapter_id: string;
        lesson_id: string;
        title: string;
        description: string;
        estimated_minutes: number;
        course_title: string;
      }>(),
    db
      .prepare(
        `SELECT
           question_id,
           display_order,
           option_order_json,
           is_flagged,
           question_snapshot_json
         FROM attempt_items
         WHERE attempt_id = ?1
         ORDER BY display_order ASC`,
      )
      .bind(attemptRow.id)
      .all<{
        question_id: string;
        display_order: number;
        option_order_json: string;
        is_flagged: number;
        question_snapshot_json: string;
      }>(),
    db
      .prepare(
        `SELECT question_id, selected_option_id, revision, saved_at
         FROM attempt_responses
         WHERE attempt_id = ?1`,
      )
      .bind(attemptRow.id)
      .all<{
        question_id: string;
        selected_option_id: string | null;
        revision: number;
        saved_at: string;
      }>(),
  ]);

  if (!topicRow) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Không tìm thấy chủ đề của bài làm.');
  }

  const questionIds: string[] = [];
  const optionOrders: Record<string, string[]> = {};
  const flaggedQuestionIds: string[] = [];
  const sanitizedQuestions: StudentQuestionPayload[] = [];

  for (const item of itemsRes.results ?? []) {
    const snapshot = JSON.parse(item.question_snapshot_json) as FrozenQuestionSnapshot;
    const optionOrder = JSON.parse(item.option_order_json) as string[];

    questionIds.push(item.question_id);
    optionOrders[item.question_id] = optionOrder;
    if (item.is_flagged === 1) {
      flaggedQuestionIds.push(item.question_id);
    }

    const optById = new Map(snapshot.options.map((o) => [o.id, o]));
    const orderedOptions: QuestionOption[] = optionOrder
      .map((oid) => optById.get(oid))
      .filter((o): o is QuestionOption => Boolean(o))
      .map((o) => ({ id: o.id, text: o.text }));

    // Strictly sanitize: NO correctOptionId, NO explanation, NO question_snapshot_json
    sanitizedQuestions.push({
      id: snapshot.id,
      topicId: snapshot.topicId,
      difficulty: snapshot.difficulty,
      stem: snapshot.stem,
      options: orderedOptions.length === snapshot.options.length ? orderedOptions : snapshot.options.map((o) => ({ id: o.id, text: o.text })),
    });
  }

  const responses: Record<string, AttemptResponse> = {};
  for (const resp of responsesRes.results ?? []) {
    responses[resp.question_id] = {
      attemptId: attemptRow.id,
      questionId: resp.question_id,
      selectedOptionId: resp.selected_option_id,
      revision: resp.revision,
      savedAt: resp.saved_at,
    };
  }

  const config = JSON.parse(attemptRow.config_json) as QuizConfig;
  const attempt: Attempt = {
    id: attemptRow.id,
    userId: attemptRow.user_id,
    topicId: attemptRow.topic_id,
    questionIds,
    optionOrders,
    flaggedQuestionIds,
    config,
    status: attemptRow.status,
    startedAt: attemptRow.started_at,
    submittedAt: attemptRow.submitted_at,
  };

  return {
    attempt,
    topic: {
      id: topicRow.id,
      courseId: topicRow.course_id,
      chapterId: topicRow.chapter_id,
      lessonId: topicRow.lesson_id,
      title: topicRow.title,
      description: topicRow.description,
      estimatedMinutes: topicRow.estimated_minutes,
    },
    courseTitle: topicRow.course_title,
    questions: sanitizedQuestions,
    responses,
  };
}

export async function startPracticeAttempt(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  input: StartAttemptInput,
): Promise<ActiveAttemptPayload> {
  if (!input.topicId || !input.topicId.trim()) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Thiếu mã chủ đề (topicId).');
  }

  // Verify access to topic
  const topicRow = await db
    .prepare(
      `SELECT
         id,
         course_id,
         default_question_count,
         default_easy_ratio,
         default_medium_ratio,
         default_hard_ratio,
         default_pass_threshold_percent,
         is_published,
         is_archived
       FROM topics
       WHERE id = ?1
       LIMIT 1`,
    )
    .bind(input.topicId)
    .first<{
      id: string;
      course_id: string;
      default_question_count: number;
      default_easy_ratio: number;
      default_medium_ratio: number;
      default_hard_ratio: number;
      default_pass_threshold_percent: number;
      is_published: number;
      is_archived: number;
    }>();

  if (!topicRow || topicRow.is_archived === 1 || topicRow.is_published === 0) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Không tìm thấy chủ đề luyện tập.');
  }

  const accessibleCourses = await resolveAccessibleCourseIds(db, principal);
  if (!accessibleCourses.has(topicRow.course_id)) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Bạn chưa được cấp quyền truy cập khóa học/chủ đề này.',
    );
  }

  // Check existing in_progress attempt for this user + topic
  const existingInProgress = await db
    .prepare(
      `SELECT id, user_id, topic_id, status, config_json, started_at, submitted_at
       FROM attempts
       WHERE user_id = ?1
         AND topic_id = ?2
         AND status = 'in_progress'
         AND mode = 'practice'
       LIMIT 1`,
    )
    .bind(principal.userId, input.topicId)
    .first<{
      id: string;
      user_id: string;
      topic_id: string;
      status: 'in_progress' | 'submitted';
      config_json: string;
      started_at: string;
      submitted_at: string | null;
    }>();

  if (existingInProgress && !input.forceNew) {
    return buildSanitizedActiveAttemptPayload(db, existingInProgress);
  }

  if (existingInProgress && input.forceNew) {
    // Submit the previous in_progress attempt cleanly before starting a fresh one
    await submitPracticeAttempt(db, principal, existingInProgress.id);
  }

  // Load published questions + options for topic
  const [questionsRes, optionsRes] = await Promise.all([
    db
      .prepare(
        `SELECT id, topic_id, difficulty, stem, correct_option_id, explanation, version
         FROM questions
         WHERE topic_id = ?1
           AND status = 'published'`,
      )
      .bind(input.topicId)
      .all<{
        id: string;
        topic_id: string;
        difficulty: Difficulty;
        stem: string;
        correct_option_id: string;
        explanation: string;
        version: number;
      }>(),
    db
      .prepare(
        `SELECT qo.question_id, qo.option_id, qo.option_text
         FROM question_options qo
         INNER JOIN questions q ON q.id = qo.question_id
         WHERE q.topic_id = ?1
           AND q.status = 'published'
         ORDER BY qo.sort_order ASC`,
      )
      .bind(input.topicId)
      .all<{ question_id: string; option_id: string; option_text: string }>(),
  ]);

  const optionsByQuestion = new Map<string, QuestionOption[]>();
  for (const opt of optionsRes.results ?? []) {
    const arr = optionsByQuestion.get(opt.question_id) ?? [];
    arr.push({ id: opt.option_id, text: opt.option_text });
    optionsByQuestion.set(opt.question_id, arr);
  }

  const questionPool: Array<Question & { version: number }> = (questionsRes.results ?? []).map(
    (q) => ({
      id: q.id,
      topicId: q.topic_id,
      difficulty: q.difficulty,
      stem: q.stem,
      options: optionsByQuestion.get(q.id) ?? [],
      correctOptionId: q.correct_option_id,
      explanation: q.explanation,
      version: q.version,
    }),
  );

  const rawConfig = input.config as Record<string, unknown> | undefined;
  if (rawConfig !== undefined) {
    if (!rawConfig || typeof rawConfig !== 'object' || Array.isArray(rawConfig)) {
      throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Cấu hình bài luyện tập (config) không hợp lệ.');
    }
    if (
      'passThresholdPercent' in rawConfig &&
      rawConfig.passThresholdPercent !== undefined
    ) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        'Ngưỡng điểm đạt (passThresholdPercent) được kiểm soát bởi hệ thống và chủ đề, không cho phép ghi đè từ client.',
      );
    }
  }

  let boundedQuestionCount =
    topicRow.default_question_count || DEFAULT_QUIZ_CONFIG.questionCount;
  if (rawConfig && rawConfig.questionCount !== undefined) {
    const requestedCount = rawConfig.questionCount;
    if (
      typeof requestedCount !== 'number' ||
      !Number.isFinite(requestedCount) ||
      !Number.isInteger(requestedCount) ||
      requestedCount < 1 ||
      requestedCount > 50
    ) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        'Số lượng câu hỏi (questionCount) phải là số nguyên từ 1 đến 50.',
      );
    }
    boundedQuestionCount = requestedCount;
  }

  let finalRatios = {
    easy: topicRow.default_easy_ratio,
    medium: topicRow.default_medium_ratio,
    hard: topicRow.default_hard_ratio,
  };
  if (rawConfig && rawConfig.ratios !== undefined) {
    const reqRatios = rawConfig.ratios as Record<string, unknown> | null;
    if (
      !reqRatios ||
      typeof reqRatios !== 'object' ||
      Array.isArray(reqRatios) ||
      typeof reqRatios.easy !== 'number' ||
      typeof reqRatios.medium !== 'number' ||
      typeof reqRatios.hard !== 'number' ||
      !Number.isFinite(reqRatios.easy) ||
      !Number.isFinite(reqRatios.medium) ||
      !Number.isFinite(reqRatios.hard) ||
      !Number.isInteger(reqRatios.easy) ||
      !Number.isInteger(reqRatios.medium) ||
      !Number.isInteger(reqRatios.hard) ||
      reqRatios.easy < 0 ||
      reqRatios.medium < 0 ||
      reqRatios.hard < 0 ||
      reqRatios.easy + reqRatios.medium + reqRatios.hard !== 100
    ) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        'Tỷ lệ phân bố độ khó (ratios) phải gồm 3 số nguyên không âm (easy, medium, hard) có tổng đúng bằng 100.',
      );
    }
    finalRatios = {
      easy: reqRatios.easy,
      medium: reqRatios.medium,
      hard: reqRatios.hard,
    };
  }

  const config: QuizConfig = {
    questionCount: boundedQuestionCount,
    ratios: finalRatios,
    // Official institutional threshold comes STRICTLY from topics.default_pass_threshold_percent
    passThresholdPercent: topicRow.default_pass_threshold_percent,
  };

  let blueprint;
  try {
    blueprint = generateAttemptBlueprint(questionPool, config);
  } catch (err) {
    if (err instanceof InsufficientQuestionsError) {
      throw new ApiHttpError(409, 'INSUFFICIENT_QUESTIONS', err.message, {
        details: { shortages: err.shortages },
      });
    }
    throw err;
  }

  const poolById = new Map(questionPool.map((q) => [q.id, q]));
  const attemptId = `att-${crypto.randomUUID()}`;
  const nowIso = new Date().toISOString();
  const configJson = JSON.stringify(config);

  const batchStmts: D1PreparedStatement[] = [
    db
      .prepare(
        `INSERT INTO attempts (
           id, user_id, topic_id, exam_session_id, mode, status, config_json, started_at, expires_at, submitted_at
         )
         VALUES (?1, ?2, ?3, NULL, 'practice', 'in_progress', ?4, ?5, NULL, NULL)`,
      )
      .bind(attemptId, principal.userId, input.topicId, configJson, nowIso),
  ];

  blueprint.questionIds.forEach((qid, index) => {
    const q = poolById.get(qid)!;
    const frozenSnapshot: FrozenQuestionSnapshot = {
      id: q.id,
      topicId: q.topicId,
      version: q.version,
      difficulty: q.difficulty,
      stem: q.stem,
      options: q.options,
      correctOptionId: q.correctOptionId,
      explanation: q.explanation,
    };
    const optionOrder = blueprint.optionOrders[qid] ?? q.options.map((o) => o.id);

    batchStmts.push(
      db
        .prepare(
          `INSERT INTO attempt_items (
             attempt_id, question_id, display_order, question_version, option_order_json, is_flagged, question_snapshot_json
           )
           VALUES (?1, ?2, ?3, ?4, ?5, 0, ?6)`,
        )
        .bind(
          attemptId,
          qid,
          index + 1,
          q.version,
          JSON.stringify(optionOrder),
          JSON.stringify(frozenSnapshot),
        ),
    );
  });

  try {
    await db.batch(batchStmts);
  } catch {
    // Handle concurrent UNIQUE constraint race on UQ_attempts_active_practice gracefully
    const racedRow = await db
      .prepare(
        `SELECT id, user_id, topic_id, status, config_json, started_at, submitted_at
         FROM attempts
         WHERE user_id = ?1
           AND topic_id = ?2
           AND status = 'in_progress'
           AND mode = 'practice'
         LIMIT 1`,
      )
      .bind(principal.userId, input.topicId)
      .first<{
        id: string;
        user_id: string;
        topic_id: string;
        status: 'in_progress' | 'submitted';
        config_json: string;
        started_at: string;
        submitted_at: string | null;
      }>();

    if (racedRow) {
      return buildSanitizedActiveAttemptPayload(db, racedRow);
    }
    throw new ApiHttpError(500, 'INTERNAL_ERROR', 'Không thể khởi tạo bài làm mới.');
  }

  return buildSanitizedActiveAttemptPayload(db, {
    id: attemptId,
    user_id: principal.userId,
    topic_id: input.topicId,
    status: 'in_progress',
    config_json: configJson,
    started_at: nowIso,
    submitted_at: null,
  });
}

export async function getActiveAttemptForPrincipal(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  attemptId: string,
): Promise<ActiveAttemptPayload> {
  const attemptRow = await db
    .prepare(
      `SELECT id, user_id, topic_id, status, config_json, started_at, submitted_at
       FROM attempts
       WHERE id = ?1
       LIMIT 1`,
    )
    .bind(attemptId)
    .first<{
      id: string;
      user_id: string;
      topic_id: string;
      status: 'in_progress' | 'submitted';
      config_json: string;
      started_at: string;
      submitted_at: string | null;
    }>();

  if (!attemptRow) {
    throw new ApiHttpError(
      404,
      'NOT_FOUND',
      'Không tìm thấy bài làm.',
    );
  }

  if (attemptRow.user_id !== principal.userId) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Bạn không có quyền truy cập bài làm của sinh viên khác.',
    );
  }

  return buildSanitizedActiveAttemptPayload(db, attemptRow);
}

export async function saveAttemptResponseMonotonic(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  input: SaveResponseInput,
  options?: {
    beforeMutationHook?: () => Promise<void>;
  },
): Promise<SaveResponseResult> {
  if (
    typeof input.clientRevision !== 'number' ||
    !Number.isInteger(input.clientRevision) ||
    input.clientRevision < 1 ||
    input.clientRevision > 1_000_000_000
  ) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Số thứ tự phiên bản lưu bài (revision) phải là số nguyên dương hợp lệ.',
    );
  }

  const attemptRow = await db
    .prepare(
      `SELECT id, user_id, status, submission_started_at
       FROM attempts
       WHERE id = ?1
       LIMIT 1`,
    )
    .bind(input.attemptId)
    .first<{
      id: string;
      user_id: string;
      status: 'in_progress' | 'submitted';
      submission_started_at: string | null;
    }>();

  if (!attemptRow) {
    throw new ApiHttpError(
      404,
      'NOT_FOUND',
      'Không tìm thấy bài làm.',
    );
  }

  if (attemptRow.user_id !== principal.userId) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Bạn không có quyền chỉnh sửa bài làm của sinh viên khác.',
    );
  }

  if (attemptRow.status !== 'in_progress' || attemptRow.submission_started_at !== null) {
    throw new ApiHttpError(
      409,
      'ATTEMPT_NOT_IN_PROGRESS',
      'Bài làm đang được nộp hoặc đã hoàn tất, không thể thay đổi câu trả lời.',
    );
  }

  const itemRow = await db
    .prepare(
      `SELECT question_snapshot_json
       FROM attempt_items
       WHERE attempt_id = ?1
         AND question_id = ?2
       LIMIT 1`,
    )
    .bind(input.attemptId, input.questionId)
    .first<{ question_snapshot_json: string }>();

  if (!itemRow) {
    throw new ApiHttpError(
      400,
      'VALIDATION_ERROR',
      'Câu hỏi không thuộc bài làm hiện tại.',
    );
  }

  const snapshot = JSON.parse(itemRow.question_snapshot_json) as FrozenQuestionSnapshot;
  let canonicalSelectedOptionId: string | null = null;
  if (input.selectedOptionId !== null) {
    const matchedOpt = snapshot.options.find(
      (opt) => opt.id.toLowerCase() === input.selectedOptionId!.trim().toLowerCase(),
    );
    if (!matchedOpt) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        'Phương án lựa chọn không tồn tại trong câu hỏi đã đóng băng của bài làm.',
      );
    }
    canonicalSelectedOptionId = matchedOpt.id;
  }

  if (options?.beforeMutationHook) {
    await options.beforeMutationHook();
  }

  const nowIso = new Date().toISOString();

  // SQL-level finalization lock gate: refuses inserts AND updates if submission_started_at IS NOT NULL or status != 'in_progress'
  const upsertRes = await db
    .prepare(
      `INSERT INTO attempt_responses (
         attempt_id, question_id, selected_option_id, revision, saved_at
       )
       SELECT ?1, ?2, ?3, ?4, ?5
       FROM attempts a
       WHERE a.id = ?1
         AND a.user_id = ?6
         AND a.status = 'in_progress'
         AND a.submission_started_at IS NULL
       ON CONFLICT (attempt_id, question_id) DO UPDATE SET
         selected_option_id = excluded.selected_option_id,
         revision = excluded.revision,
         saved_at = excluded.saved_at
       WHERE excluded.revision > attempt_responses.revision
         AND EXISTS (
           SELECT 1 FROM attempts a2
           WHERE a2.id = ?1
             AND a2.user_id = ?6
             AND a2.status = 'in_progress'
             AND a2.submission_started_at IS NULL
         )`,
    )
    .bind(
      input.attemptId,
      input.questionId,
      canonicalSelectedOptionId,
      input.clientRevision,
      nowIso,
      principal.userId,
    )
    .run();

  const changesCount = Number(upsertRes.meta?.changes ?? 0);

  if (changesCount === 0) {
    const postAttempt = await db
      .prepare(
        `SELECT status, submission_started_at
         FROM attempts
         WHERE id = ?1 AND user_id = ?2
         LIMIT 1`,
      )
      .bind(input.attemptId, principal.userId)
      .first<{ status: 'in_progress' | 'submitted'; submission_started_at: string | null }>();

    if (
      !postAttempt ||
      postAttempt.status !== 'in_progress' ||
      postAttempt.submission_started_at !== null
    ) {
      throw new ApiHttpError(
        409,
        'ATTEMPT_NOT_IN_PROGRESS',
        'Bài làm đã khóa để nộp hoặc đã hoàn tất, câu trả lời gửi sau không được ghi nhận.',
      );
    }

    const storedAfter = await db
      .prepare(
        `SELECT selected_option_id, revision, saved_at
         FROM attempt_responses
         WHERE attempt_id = ?1 AND question_id = ?2
         LIMIT 1`,
      )
      .bind(input.attemptId, input.questionId)
      .first<{ selected_option_id: string | null; revision: number; saved_at: string }>();

    return {
      applied: false,
      stale: true,
      response: {
        attemptId: input.attemptId,
        questionId: input.questionId,
        selectedOptionId: storedAfter?.selected_option_id ?? null,
        revision: storedAfter?.revision ?? input.clientRevision,
        savedAt: storedAfter?.saved_at ?? nowIso,
      },
    };
  }

  return {
    applied: true,
    stale: false,
    response: {
      attemptId: input.attemptId,
      questionId: input.questionId,
      selectedOptionId: canonicalSelectedOptionId,
      revision: input.clientRevision,
      savedAt: nowIso,
    },
  };
}

export async function toggleAttemptQuestionFlag(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  attemptId: string,
  questionId: string,
  options?: {
    beforeMutationHook?: () => Promise<void>;
  },
): Promise<string[]> {
  const attemptRow = await db
    .prepare(
      `SELECT id, user_id, status, submission_started_at
       FROM attempts
       WHERE id = ?1
       LIMIT 1`,
    )
    .bind(attemptId)
    .first<{
      id: string;
      user_id: string;
      status: 'in_progress' | 'submitted';
      submission_started_at: string | null;
    }>();

  if (!attemptRow) {
    throw new ApiHttpError(
      404,
      'NOT_FOUND',
      'Không tìm thấy bài làm.',
    );
  }

  if (attemptRow.user_id !== principal.userId) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Bạn không có quyền chỉnh sửa bài làm của sinh viên khác.',
    );
  }

  if (attemptRow.status !== 'in_progress' || attemptRow.submission_started_at !== null) {
    throw new ApiHttpError(
      409,
      'ATTEMPT_NOT_IN_PROGRESS',
      'Bài làm đang được nộp hoặc đã hoàn tất, không thể thay đổi đánh dấu câu hỏi.',
    );
  }

  const itemExists = await db
    .prepare(
      `SELECT is_flagged
       FROM attempt_items
       WHERE attempt_id = ?1 AND question_id = ?2
       LIMIT 1`,
    )
    .bind(attemptId, questionId)
    .first<{ is_flagged: number }>();

  if (!itemExists) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Câu hỏi không thuộc bài làm hiện tại.');
  }

  if (options?.beforeMutationHook) {
    await options.beforeMutationHook();
  }

  const updateRes = await db
    .prepare(
      `UPDATE attempt_items
       SET is_flagged = CASE WHEN is_flagged = 1 THEN 0 ELSE 1 END
       WHERE attempt_id = ?1
         AND question_id = ?2
         AND EXISTS (
           SELECT 1 FROM attempts a
           WHERE a.id = ?1
             AND a.user_id = ?3
             AND a.status = 'in_progress'
             AND a.submission_started_at IS NULL
         )`,
    )
    .bind(attemptId, questionId, principal.userId)
    .run();

  if (Number(updateRes.meta?.changes ?? 0) === 0) {
    throw new ApiHttpError(
      409,
      'ATTEMPT_NOT_IN_PROGRESS',
      'Bài làm đã khóa để nộp hoặc đã hoàn tất, không thể cập nhật đánh dấu câu hỏi.',
    );
  }

  const flaggedRes = await db
    .prepare(
      `SELECT question_id
       FROM attempt_items
       WHERE attempt_id = ?1
         AND is_flagged = 1
       ORDER BY display_order ASC`,
    )
    .bind(attemptId)
    .all<{ question_id: string }>();

  return (flaggedRes.results ?? []).map((r) => r.question_id);
}

async function readStoredAttemptResultPayload(
  db: D1DatabaseLike,
  attemptId: string,
  userId: string,
): Promise<AttemptResultPayload | null> {
  const row = await db
    .prepare(
      `SELECT
         ar.attempt_id,
         ar.user_id,
         ar.topic_id,
         ar.total_questions,
         ar.correct_count,
         ar.incorrect_count,
         ar.unanswered_count,
         ar.score_percent,
         ar.pass_threshold_percent,
         ar.passed,
         ar.graded_items_json,
         ar.submitted_at,
         a.started_at,
         t.title AS topic_title,
         c.title AS course_title
       FROM attempt_results ar
       INNER JOIN attempts a ON a.id = ar.attempt_id
       INNER JOIN topics t ON t.id = ar.topic_id
       INNER JOIN courses c ON c.id = t.course_id
       WHERE ar.attempt_id = ?1
         AND ar.user_id = ?2
       LIMIT 1`,
    )
    .bind(attemptId, userId)
    .first<{
      attempt_id: string;
      user_id: string;
      topic_id: string;
      total_questions: number;
      correct_count: number;
      incorrect_count: number;
      unanswered_count: number;
      score_percent: number;
      pass_threshold_percent: number;
      passed: number;
      graded_items_json: string;
      submitted_at: string;
      started_at: string;
      topic_title: string;
      course_title: string;
    }>();

  if (!row) {
    return null;
  }

  return {
    attemptId: row.attempt_id,
    userId: row.user_id,
    topicId: row.topic_id,
    topicTitle: row.topic_title,
    courseTitle: row.course_title,
    totalQuestions: row.total_questions,
    correctCount: row.correct_count,
    incorrectCount: row.incorrect_count,
    unansweredCount: row.unanswered_count,
    scorePercent: row.score_percent,
    passThresholdPercent: row.pass_threshold_percent,
    passed: row.passed === 1,
    startedAt: row.started_at,
    submittedAt: row.submitted_at,
    items: JSON.parse(row.graded_items_json) as GradedQuestionItem[],
  };
}

export const DEFAULT_SUBMISSION_LEASE_TTL_MS = 30_000;

export async function submitPracticeAttemptWithOptions(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  attemptId: string,
  options?: {
    leaseTtlMs?: number;
    maxWaitPolls?: number;
    pollIntervalMs?: number;
    failAfterLeaseAcquire?: boolean;
    beforeFinalizeHook?: (leaseToken: string) => Promise<void>;
    nowMs?: () => number;
  },
): Promise<AttemptResultPayload> {
  const getNowMs = options?.nowMs ?? (() => Date.now());
  const leaseTtlMs = options?.leaseTtlMs ?? DEFAULT_SUBMISSION_LEASE_TTL_MS;
  const maxWaitPolls = options?.maxWaitPolls ?? 10;
  const pollIntervalMs = options?.pollIntervalMs ?? 25;

  const attemptMeta = await db
    .prepare(
      `SELECT
         a.id,
         a.user_id,
         a.topic_id,
         a.status,
         a.config_json,
         a.started_at,
         a.submitted_at,
         t.title AS topic_title,
         c.title AS course_title
       FROM attempts a
       INNER JOIN topics t ON t.id = a.topic_id
       INNER JOIN courses c ON c.id = t.course_id
       WHERE a.id = ?1
       LIMIT 1`,
    )
    .bind(attemptId)
    .first<{
      id: string;
      user_id: string;
      topic_id: string;
      status: 'in_progress' | 'submitted';
      config_json: string;
      started_at: string;
      submitted_at: string | null;
      topic_title: string;
      course_title: string;
    }>();

  if (!attemptMeta) {
    throw new ApiHttpError(
      404,
      'NOT_FOUND',
      'Không tìm thấy bài làm.',
    );
  }

  if (attemptMeta.user_id !== principal.userId) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Bạn không có quyền nộp bài làm của sinh viên khác.',
    );
  }

  if (attemptMeta.status === 'submitted') {
    const existingResult = await readStoredAttemptResultPayload(db, attemptId, principal.userId);
    if (existingResult) {
      return existingResult;
    }
  }

  // Acquire exclusive finalization lease BEFORE reading attempt_items/attempt_responses
  let acquiredLeaseToken: string | null = null;
  for (let poll = 0; poll <= maxWaitPolls; poll += 1) {
    const nowMs = getNowMs();
    const nowIso = new Date(nowMs).toISOString();
    const leaseExpiresIso = new Date(nowMs + leaseTtlMs).toISOString();
    const candidateToken = crypto.randomUUID();

    const claimRes = await db
      .prepare(
        `UPDATE attempts
         SET submission_started_at = COALESCE(submission_started_at, ?3),
             submission_lease_token = ?4,
             submission_lease_expires_at = ?5
         WHERE id = ?1
           AND user_id = ?2
           AND status = 'in_progress'
           AND (
             submission_started_at IS NULL
             OR submission_lease_expires_at IS NULL
             OR submission_lease_expires_at <= ?3
           )
         RETURNING id, submission_lease_token`,
      )
      .bind(attemptId, principal.userId, nowIso, candidateToken, leaseExpiresIso)
      .all<{ id: string; submission_lease_token: string }>();

    if (claimRes.results && claimRes.results.length > 0) {
      acquiredLeaseToken = candidateToken;
      break;
    }

    const existingResult = await readStoredAttemptResultPayload(db, attemptId, principal.userId);
    if (existingResult) {
      return existingResult;
    }

    if (poll < maxWaitPolls && pollIntervalMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, pollIntervalMs));
    }
  }

  if (!acquiredLeaseToken) {
    const lateResult = await readStoredAttemptResultPayload(db, attemptId, principal.userId);
    if (lateResult) {
      return lateResult;
    }
    const leaseTtlSeconds = Math.max(1, Math.ceil(leaseTtlMs / 1000));
    throw new ApiHttpError(
      409,
      'ATTEMPT_FINALIZING',
      `Bài làm đang được hệ thống chấm và hoàn tất, vui lòng thử lại sau vài giây (tự động khôi phục sau tối đa ${leaseTtlSeconds} giây nếu gặp gián đoạn).`,
      {
        headers: { 'retry-after': '3' },
        details: {
          leaseTtlSeconds,
          retryAfterSeconds: 3,
        },
      },
    );
  }

  if (options?.failAfterLeaseAcquire) {
    throw new Error('SIMULATED_FINALIZATION_CRASH_AFTER_LEASE');
  }

  // Lease is active and submission_started_at IS NOT NULL: no new responses/flags can write now.
  const [itemsRes, responsesRes] = await Promise.all([
    db
      .prepare(
        `SELECT
           question_id,
           display_order,
           option_order_json,
           is_flagged,
           question_snapshot_json
         FROM attempt_items
         WHERE attempt_id = ?1
         ORDER BY display_order ASC`,
      )
      .bind(attemptId)
      .all<{
        question_id: string;
        display_order: number;
        option_order_json: string;
        is_flagged: number;
        question_snapshot_json: string;
      }>(),
    db
      .prepare(
        `SELECT question_id, selected_option_id, revision, saved_at
         FROM attempt_responses
         WHERE attempt_id = ?1`,
      )
      .bind(attemptId)
      .all<{
        question_id: string;
        selected_option_id: string | null;
        revision: number;
        saved_at: string;
      }>(),
  ]);

  const questionIds: string[] = [];
  const optionOrders: Record<string, string[]> = {};
  const flaggedQuestionIds: string[] = [];
  const frozenQuestionBank: Question[] = [];

  for (const item of itemsRes.results ?? []) {
    const snap = JSON.parse(item.question_snapshot_json) as FrozenQuestionSnapshot;
    const optionOrder = JSON.parse(item.option_order_json) as string[];

    questionIds.push(item.question_id);
    optionOrders[item.question_id] = optionOrder;
    if (item.is_flagged === 1) {
      flaggedQuestionIds.push(item.question_id);
    }

    frozenQuestionBank.push({
      id: snap.id,
      topicId: snap.topicId,
      difficulty: snap.difficulty,
      stem: snap.stem,
      options: snap.options,
      correctOptionId: snap.correctOptionId,
      explanation: snap.explanation,
    });
  }

  const responses: AttemptResponse[] = (responsesRes.results ?? []).map((r) => ({
    attemptId,
    questionId: r.question_id,
    selectedOptionId: r.selected_option_id,
    revision: r.revision,
    savedAt: r.saved_at,
  }));

  const config = JSON.parse(attemptMeta.config_json) as QuizConfig;
  const submittedAt = new Date(getNowMs()).toISOString();

  const graded = gradeAttempt({
    attempt: {
      id: attemptMeta.id,
      userId: attemptMeta.user_id,
      topicId: attemptMeta.topic_id,
      questionIds,
      optionOrders,
      flaggedQuestionIds,
      config,
      status: 'in_progress',
      startedAt: attemptMeta.started_at,
      submittedAt: null,
    },
    topicTitle: attemptMeta.topic_title,
    courseTitle: attemptMeta.course_title,
    // Grade strictly against the frozen question snapshots, NEVER live mutable questions table
    questionBank: frozenQuestionBank,
    responses,
    submittedAt,
  });

  if (options?.beforeFinalizeHook) {
    await options.beforeFinalizeHook(acquiredLeaseToken);
  }

  // Conditional atomic transition guarded by submission_lease_token + status='in_progress'
  const [finalizeRes] = await db.batch([
    db
      .prepare(
        `UPDATE attempts
         SET status = 'submitted',
             submitted_at = ?3
         WHERE id = ?1
           AND user_id = ?2
           AND status = 'in_progress'
           AND submission_lease_token = ?4
         RETURNING id`,
      )
      .bind(attemptId, principal.userId, submittedAt, acquiredLeaseToken),
    db
      .prepare(
        `INSERT INTO attempt_results (
           attempt_id,
           user_id,
           topic_id,
           total_questions,
           correct_count,
           incorrect_count,
           unanswered_count,
           score_percent,
           pass_threshold_percent,
           passed,
           graded_items_json,
           submitted_at
         )
         SELECT ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12
         FROM attempts a
         WHERE a.id = ?1
           AND a.user_id = ?2
           AND a.status = 'submitted'
           AND a.submission_lease_token = ?13
         ON CONFLICT (attempt_id) DO NOTHING`,
      )
      .bind(
        attemptId,
        principal.userId,
        attemptMeta.topic_id,
        graded.totalQuestions,
        graded.correctCount,
        graded.incorrectCount,
        graded.unansweredCount,
        graded.scorePercent,
        graded.passThresholdPercent,
        graded.passed ? 1 : 0,
        JSON.stringify(graded.items),
        submittedAt,
        acquiredLeaseToken,
      ),
  ]);

  const storedResult = await readStoredAttemptResultPayload(db, attemptId, principal.userId);
  if (storedResult) {
    return storedResult;
  }

  if (!finalizeRes.results || finalizeRes.results.length === 0) {
    const leaseTtlSeconds = Math.max(1, Math.ceil(leaseTtlMs / 1000));
    throw new ApiHttpError(
      409,
      'ATTEMPT_FINALIZING',
      'Phiên nộp bài vừa bị thay thế bởi yêu cầu khôi phục mới hơn, vui lòng tải lại kết quả.',
      {
        headers: { 'retry-after': '2' },
        details: {
          leaseTtlSeconds,
          retryAfterSeconds: 2,
          reason: 'LEASE_TOKEN_SUPERSEDED',
        },
      },
    );
  }

  throw new ApiHttpError(500, 'INTERNAL_ERROR', 'Không thể lưu kết quả chấm điểm bài làm.');
}

export async function submitPracticeAttempt(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  attemptId: string,
): Promise<AttemptResultPayload> {
  return submitPracticeAttemptWithOptions(db, principal, attemptId);
}

export async function getAttemptResultForPrincipal(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
  attemptId: string,
): Promise<AttemptResultPayload> {
  const attemptRow = await db
    .prepare(
      `SELECT id, user_id, status
       FROM attempts
       WHERE id = ?1
       LIMIT 1`,
    )
    .bind(attemptId)
    .first<{ id: string; user_id: string; status: 'in_progress' | 'submitted' }>();

  if (!attemptRow) {
    throw new ApiHttpError(
      404,
      'NOT_FOUND',
      'Không tìm thấy kết quả bài làm.',
    );
  }

  if (attemptRow.user_id !== principal.userId) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Bạn không có quyền xem kết quả bài làm của sinh viên khác.',
    );
  }

  if (attemptRow.status !== 'submitted') {
    throw new ApiHttpError(
      409,
      'ATTEMPT_NOT_SUBMITTED',
      'Bài làm chưa được nộp nên chưa có kết quả chấm điểm.',
    );
  }

  const stored = await readStoredAttemptResultPayload(db, attemptId, principal.userId);
  if (!stored) {
    throw new ApiHttpError(404, 'NOT_FOUND', 'Không tìm thấy bản ghi kết quả chấm điểm.');
  }

  return stored;
}

export async function listAttemptHistoryForPrincipal(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
): Promise<AttemptHistoryRow[]> {
  const res = await db
    .prepare(
      `SELECT
         a.id AS attempt_id,
         a.user_id,
         a.topic_id,
         a.status,
         a.started_at,
         a.submitted_at,
         t.title AS topic_title,
         c.title AS course_title,
         (SELECT COUNT(*) FROM attempt_items ai WHERE ai.attempt_id = a.id) AS total_questions,
         (SELECT COUNT(*) FROM attempt_responses arsp WHERE arsp.attempt_id = a.id AND arsp.selected_option_id IS NOT NULL) AS answered_count,
         ar.correct_count,
         ar.score_percent,
         ar.passed
       FROM attempts a
       INNER JOIN topics t ON t.id = a.topic_id
       INNER JOIN courses c ON c.id = t.course_id
       LEFT JOIN attempt_results ar ON ar.attempt_id = a.id
       WHERE a.user_id = ?1
       ORDER BY a.started_at DESC
       LIMIT 100`,
    )
    .bind(principal.userId)
    .all<{
      attempt_id: string;
      user_id: string;
      topic_id: string;
      status: 'in_progress' | 'submitted';
      started_at: string;
      submitted_at: string | null;
      topic_title: string;
      course_title: string;
      total_questions: number;
      answered_count: number;
      correct_count: number | null;
      score_percent: number | null;
      passed: number | null;
    }>();

  return (res.results ?? []).map((row) => ({
    attemptId: row.attempt_id,
    userId: row.user_id,
    topicId: row.topic_id,
    topicTitle: row.topic_title,
    courseTitle: row.course_title,
    status: row.status,
    totalQuestions: Number(row.total_questions) || 0,
    answeredCount: Number(row.answered_count) || 0,
    correctCount:
      row.correct_count !== null && row.correct_count !== undefined
        ? Number(row.correct_count)
        : null,
    scorePercent:
      row.score_percent !== null && row.score_percent !== undefined
        ? Number(row.score_percent)
        : null,
    passed:
      row.passed !== null && row.passed !== undefined ? row.passed === 1 : null,
    startedAt: row.started_at,
    submittedAt: row.submitted_at,
  }));
}

export async function getStudentDashboardForPrincipal(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
): Promise<StudentDashboardSummary> {
  const [accessibleCourses, topics, historyRows] = await Promise.all([
    resolveAccessibleCourseIds(db, principal),
    listTopicsWithStatsForPrincipal(db, principal),
    listAttemptHistoryForPrincipal(db, principal),
  ]);

  const submittedRows = historyRows.filter(
    (r) => r.status === 'submitted' && r.scorePercent !== null,
  );
  const inProgressAttempts = historyRows.filter((r) => r.status === 'in_progress');
  const averageScorePercent =
    submittedRows.length > 0
      ? Math.round(
          submittedRows.reduce((acc, r) => acc + (r.scorePercent ?? 0), 0) /
            submittedRows.length,
        )
      : null;

  return {
    accessibleCoursesCount: accessibleCourses.size,
    accessibleTopicsCount: topics.length,
    completedAttemptsCount: submittedRows.length,
    averageScorePercent,
    inProgressAttempts,
    recentAttempts: historyRows.slice(0, 5),
    activeTopics: topics,
  };
}

export async function getTeacherDashboardForPrincipal(
  db: D1DatabaseLike,
  principal: VerifiedPrincipal,
): Promise<TeacherDashboardSummary> {
  assertTeacherOrOwner(principal);

  const [classes, allowlist, pendingReqs, topicsRes, attemptsStats] = await Promise.all([
    listClassesForPrincipal(db, principal),
    listAllowlistEntries(db, principal),
    listTeacherAccessRequestRecords(db, principal, 'pending'),
    db
      .prepare(`SELECT COUNT(*) AS cnt FROM topics WHERE is_archived = 0`)
      .first<{ cnt: number }>(),
    db
      .prepare(
        `SELECT
           COUNT(*) AS total_cnt,
           SUM(CASE WHEN status = 'submitted' THEN 1 ELSE 0 END) AS submitted_cnt
         FROM attempts`,
      )
      .first<{ total_cnt: number; submitted_cnt: number | null }>(),
  ]);

  const scopedClasses =
    principal.role === 'owner'
      ? classes.filter((c) => !c.isArchived)
      : classes.filter(
          (c) =>
            !c.isArchived &&
            (c.ownerTeacherId === principal.userId || principal.activeClassIds.includes(c.id)),
        );

  return {
    classesCount: scopedClasses.length,
    totalStudentsCount: allowlist.length,
    activeAccountsCount: allowlist.filter((a) => a.status === 'active').length,
    blockedAccountsCount: allowlist.filter((a) => a.status === 'blocked').length,
    pendingRequestsCount: pendingReqs.length,
    topicsCount: Number(topicsRes?.cnt) || 0,
    totalDemoAttemptsCount: Number(attemptsStats?.total_cnt) || 0,
    submittedDemoAttemptsCount: Number(attemptsStats?.submitted_cnt) || 0,
  };
}
