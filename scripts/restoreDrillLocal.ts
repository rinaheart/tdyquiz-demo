import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import type { D1DatabaseLike } from '../worker/auth/d1Types';

const MIGRATION_0001_PATH = path.resolve(
  process.cwd(),
  'migrations',
  '0001_auth_core.sql'
);
const MIGRATION_0002_PATH = path.resolve(
  process.cwd(),
  'migrations',
  '0002_business_schema.sql'
);

const EXPECTED_TABLES: readonly string[] = [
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
];

const EXPECTED_TRIGGERS: readonly string[] = [
  'trg_system_settings_owner_bootstrap_guard',
  'trg_system_settings_no_delete_bootstrap_marker',
  'trg_system_settings_no_update_bootstrap_marker',
  'trg_audit_logs_no_update',
  'trg_audit_logs_no_delete',
  'trg_attempt_results_no_update',
  'trg_attempt_results_no_delete',
];

// Foreign-key topological restore order:
// Notice app_users MUST precede system_settings so trg_system_settings_owner_bootstrap_guard succeeds!
const TABLE_RESTORE_ORDER: readonly string[] = [
  'app_users',
  'system_settings',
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
];

async function applyMigrationFile(
  db: D1DatabaseLike,
  filePath: string
): Promise<void> {
  const rawSql = fs.readFileSync(filePath, 'utf8');
  const statements = unstable_splitSqlQuery(rawSql)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (statements.length > 0) {
    await db.batch(statements.map((sql) => db.prepare(sql)));
  }
}

function toSqlLiteral(value: unknown): string {
  if (value === null || value === undefined) {
    return 'NULL';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`Non-finite numeric value in backup export: ${String(value)}`);
    }
    return String(value);
  }
  if (typeof value === 'boolean') {
    return value ? '1' : '0';
  }
  const str = String(value).replace(/'/g, "''");
  return `'${str}'`;
}

async function seedSourceDatabase(db: D1DatabaseLike): Promise<void> {
  const now = '2026-12-04T12:00:00.000Z';
  const ownerId = 'usr-owner-drill';
  const teacherId = 'usr-teacher-drill';
  const studentId = 'usr-student-drill';
  const classId = 'cls-drill-01';
  const courseId = 'crs-drill-01';
  const chapterId = 'chp-drill-01';
  const lessonId = 'les-drill-01';
  const topicId = 'top-drill-01';
  const questionId = 'q-drill-01';
  const attemptId = 'att-drill-01';

  const frozenSnapshot = {
    id: questionId,
    topicId,
    version: 1,
    difficulty: 'easy',
    stem: 'Chỉ số nào phản ánh lưu lượng thông khí phế nang phút?',
    options: [
      { id: 'A', text: 'VA = (VT - VD) × f' },
      { id: 'B', text: 'VA = VT × f' },
      { id: 'C', text: 'VA = TLC - RV' },
      { id: 'D', text: 'VA = FRC + VT' },
    ],
    correctOptionId: 'A',
    explanation: 'Thông khí phế nang bằng thể tích khí lưu thông trừ khoảng chết nhân tần số thở.',
  };

  const gradedItems = [
    {
      questionId,
      difficulty: 'easy',
      stem: frozenSnapshot.stem,
      options: frozenSnapshot.options,
      selectedOptionId: 'A',
      correctOptionId: 'A',
      isCorrect: true,
      explanation: frozenSnapshot.explanation,
      flagged: true,
    },
  ];

  await db.batch([
    db
      .prepare(
        `INSERT INTO app_users (id, email, display_name, student_code, system_role, account_status, min_valid_auth_time, created_at, updated_at, last_login_at)
         VALUES (?1, 'owner@drill.tdy.local', 'Owner Drill', NULL, 'owner', 'active', 1700000100, ?2, ?2, ?2)`
      )
      .bind(ownerId, now),
    db
      .prepare(
        `INSERT INTO system_settings (key, value_json, updated_at)
         VALUES ('owner_bootstrapped', ?1, ?2)`
      )
      .bind(
        JSON.stringify({
          bootstrapped: true,
          bootstrapped_user_id: ownerId,
          bootstrapped_email: 'owner@drill.tdy.local',
        }),
        now
      ),
    db
      .prepare(
        `INSERT INTO app_users (id, email, display_name, student_code, system_role, account_status, min_valid_auth_time, created_at, updated_at, last_login_at)
         VALUES (?1, 'teacher@drill.tdy.local', 'Giảng viên Drill', NULL, 'teacher', 'active', NULL, ?2, ?2, ?2)`
      )
      .bind(teacherId, now),
    db
      .prepare(
        `INSERT INTO app_users (id, email, display_name, student_code, system_role, account_status, min_valid_auth_time, created_at, updated_at, last_login_at)
         VALUES (?1, 'sv01@drill.tdy.local', 'Sinh viên Drill', 'YK26001', 'student', 'active', NULL, ?2, ?2, ?2)`
      )
      .bind(studentId, now),
    db
      .prepare(
        `INSERT INTO user_identities (id, user_id, provider, firebase_uid, provider_email, email_verified, linked_at)
         VALUES ('id-owner-1', ?1, 'google.com', 'fb-uid-owner-drill', 'owner@drill.tdy.local', 1, ?2)`
      )
      .bind(ownerId, now),
    db
      .prepare(
        `INSERT INTO audit_logs (id, actor_user_id, actor_email, action, target_type, target_id, metadata_json, created_at)
         VALUES ('aud-drill-1', ?1, 'owner@drill.tdy.local', 'OWNER_BOOTSTRAPPED', 'system', 'owner_bootstrapped', ?2, ?3)`
      )
      .bind(ownerId, JSON.stringify({ drill: true }), now),
    db
      .prepare(
        `INSERT INTO classes (id, code, name, academic_year, description, owner_teacher_id, is_archived, created_at, updated_at)
         VALUES (?1, 'DRILL-01', 'Lớp Diễn tập Sao lưu', '2026-2027', 'Lớp phục vụ restore drill', ?2, 0, ?3, ?3)`
      )
      .bind(classId, teacherId, now),
    db
      .prepare(
        `INSERT INTO email_allowlist (id, email, display_name, student_code, class_id, status, created_at, updated_at, approved_at, added_by_user_id)
         VALUES ('al-drill-1', 'sv01@drill.tdy.local', 'Sinh viên Drill', 'YK26001', ?1, 'active', ?2, ?2, ?2, ?3)`
      )
      .bind(classId, now, teacherId),
    db
      .prepare(
        `INSERT INTO class_memberships (id, user_id, class_id, membership_role, membership_status, source, joined_at, updated_at, approved_by_user_id)
         VALUES ('cm-drill-1', ?1, ?2, 'student', 'active', 'allowlist_auto', ?3, ?3, ?4)`
      )
      .bind(studentId, classId, now, teacherId),
    db
      .prepare(
        `INSERT INTO access_requests (id, user_id, email, display_name, student_code, requested_class_id, status, student_note, review_note, reviewed_by_user_id, created_at, reviewed_at)
         VALUES ('req-drill-1', ?1, 'sv01@drill.tdy.local', 'Sinh viên Drill', 'YK26001', ?2, 'approved', 'Xin vào lớp', 'OK', ?3, ?4, ?4)`
      )
      .bind(studentId, classId, teacherId, now),
    db
      .prepare(
        `INSERT INTO courses (id, code, title, description, instructor_name, is_published, is_archived, created_by_user_id, created_at, updated_at)
         VALUES (?1, 'SLH-DRILL', 'Sinh lý học Cơ bản', 'Khóa học mẫu', 'TS. Nguyễn A', 1, 0, ?2, ?3, ?3)`
      )
      .bind(courseId, ownerId, now),
    db
      .prepare(
        `INSERT INTO course_classes (course_id, class_id, created_at)
         VALUES (?1, ?2, ?3)`
      )
      .bind(courseId, classId, now),
    db
      .prepare(
        `INSERT INTO chapters (id, course_id, title, sort_order, created_at, updated_at)
         VALUES (?1, ?2, 'Chương 1: Hô hấp', 1, ?3, ?3)`
      )
      .bind(chapterId, courseId, now),
    db
      .prepare(
        `INSERT INTO lessons (id, chapter_id, title, summary, sort_order, created_at, updated_at)
         VALUES (?1, ?2, 'Bài 1: Thông khí phổi', 'Cơ chế thông khí', 1, ?3, ?3)`
      )
      .bind(lessonId, chapterId, now),
    db
      .prepare(
        `INSERT INTO topics (id, course_id, chapter_id, lesson_id, title, description, estimated_minutes, default_question_count, default_easy_ratio, default_medium_ratio, default_hard_ratio, default_pass_threshold_percent, sort_order, is_published, is_archived, created_at, updated_at)
         VALUES (?1, ?2, ?3, ?4, 'Chủ đề Thông khí phế nang', 'Ôn tập phế nang', 15, 1, 100, 0, 0, 80, 1, 1, 0, ?5, ?5)`
      )
      .bind(topicId, courseId, chapterId, lessonId, now),
    db
      .prepare(
        `INSERT INTO questions (id, topic_id, difficulty, stem, correct_option_id, explanation, status, version, external_code, created_by_user_id, created_at, updated_at)
         VALUES (?1, ?2, 'easy', ?3, 'A', ?4, 'published', 1, 'DRILL-Q-01', ?5, ?6, ?6)`
      )
      .bind(questionId, topicId, frozenSnapshot.stem, frozenSnapshot.explanation, teacherId, now),
    db
      .prepare(
        `INSERT INTO question_options (question_id, option_id, option_text, sort_order) VALUES (?1, 'A', 'VA = (VT - VD) × f', 1)`
      )
      .bind(questionId),
    db
      .prepare(
        `INSERT INTO question_options (question_id, option_id, option_text, sort_order) VALUES (?1, 'B', 'VA = VT × f', 2)`
      )
      .bind(questionId),
    db
      .prepare(
        `INSERT INTO question_options (question_id, option_id, option_text, sort_order) VALUES (?1, 'C', 'VA = TLC - RV', 3)`
      )
      .bind(questionId),
    db
      .prepare(
        `INSERT INTO question_options (question_id, option_id, option_text, sort_order) VALUES (?1, 'D', 'VA = FRC + VT', 4)`
      )
      .bind(questionId),
    db
      .prepare(
        `INSERT INTO attempts (id, user_id, topic_id, exam_session_id, mode, status, config_json, started_at, expires_at, submitted_at)
         VALUES (?1, ?2, ?3, NULL, 'practice', 'submitted', ?4, ?5, NULL, ?5)`
      )
      .bind(
        attemptId,
        studentId,
        topicId,
        JSON.stringify({
          questionCount: 1,
          ratios: { easy: 100, medium: 0, hard: 0 },
          passThresholdPercent: 80,
        }),
        now
      ),
    db
      .prepare(
        `INSERT INTO attempt_items (attempt_id, question_id, display_order, question_version, option_order_json, is_flagged, question_snapshot_json)
         VALUES (?1, ?2, 1, 1, ?3, 1, ?4)`
      )
      .bind(
        attemptId,
        questionId,
        JSON.stringify(['B', 'A', 'D', 'C']),
        JSON.stringify(frozenSnapshot)
      ),
    db
      .prepare(
        `INSERT INTO attempt_responses (attempt_id, question_id, selected_option_id, revision, saved_at)
         VALUES (?1, ?2, 'A', 2, ?3)`
      )
      .bind(attemptId, questionId, now),
    db
      .prepare(
        `INSERT INTO attempt_results (attempt_id, user_id, topic_id, total_questions, correct_count, incorrect_count, unanswered_count, score_percent, pass_threshold_percent, passed, graded_items_json, submitted_at)
         VALUES (?1, ?2, ?3, 1, 1, 0, 0, 100, 80, 1, ?4, ?5)`
      )
      .bind(attemptId, studentId, topicId, JSON.stringify(gradedItems), now),
  ]);
}

async function exportDataSqlFromDatabase(db: D1DatabaseLike): Promise<string> {
  const chunks: string[] = [];

  for (const tableName of TABLE_RESTORE_ORDER) {
    const res = await db
      .prepare(`SELECT * FROM ${tableName}`)
      .all<Record<string, unknown>>();
    const rows = res.results ?? [];
    for (const row of rows) {
      const cols = Object.keys(row);
      const colList = cols.map((c) => `"${c}"`).join(', ');
      const valList = cols.map((c) => toSqlLiteral(row[c])).join(', ');
      chunks.push(`INSERT INTO "${tableName}" (${colList}) VALUES (${valList});`);
    }
  }

  return chunks.join('\n');
}

async function collectRowCounts(db: D1DatabaseLike): Promise<Record<string, number>> {
  const counts: Record<string, number> = {};
  for (const tableName of EXPECTED_TABLES) {
    const row = await db
      .prepare(`SELECT COUNT(*) AS cnt FROM ${tableName}`)
      .first<{ cnt: number }>();
    counts[tableName] = Number(row?.cnt ?? 0);
  }
  return counts;
}

async function runRestoreDrill(): Promise<void> {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tdyquiz-restore-drill-'));
  const backupFilePath = path.join(tmpDir, 'tdyquiz-drill-backup.sql');

  const sourceMf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("source"); } }',
      d1Databases: { DB: `drill-src-${crypto.randomUUID()}` },
    })
  );

  const targetMf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("target"); } }',
      d1Databases: { DB: `drill-dst-${crypto.randomUUID()}` },
    })
  );

  try {
    const sourceDb = (await sourceMf.getD1Database('DB')) as unknown as D1DatabaseLike;
    const targetDb = (await targetMf.getD1Database('DB')) as unknown as D1DatabaseLike;

    // 1. Migrate & seed source database
    await applyMigrationFile(sourceDb, MIGRATION_0001_PATH);
    await applyMigrationFile(sourceDb, MIGRATION_0002_PATH);
    await seedSourceDatabase(sourceDb);

    // 2. Export backup SQL file to temp artifact
    const exportedSql = await exportDataSqlFromDatabase(sourceDb);
    fs.writeFileSync(backupFilePath, exportedSql, 'utf8');
    const sourceCounts = await collectRowCounts(sourceDb);

    // 3. Migrate clean target database & restore from exported SQL file
    await applyMigrationFile(targetDb, MIGRATION_0001_PATH);
    await applyMigrationFile(targetDb, MIGRATION_0002_PATH);

    const backupContent = fs.readFileSync(backupFilePath, 'utf8');
    const restoreStatements = unstable_splitSqlQuery(backupContent)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);
    assert.ok(restoreStatements.length > 0, 'Backup SQL must contain INSERT statements');
    await targetDb.batch(restoreStatements.map((sql) => targetDb.prepare(sql)));

    // 4. Verify schema completeness (20 tables + 7 triggers)
    const tablesRes = await targetDb
      .prepare(
        `SELECT name FROM sqlite_master
         WHERE type = 'table'
           AND name NOT LIKE 'sqlite_%'
           AND name NOT LIKE '_cf_%'
         ORDER BY name ASC`
      )
      .all<{ name: string }>();
    const targetTables = new Set((tablesRes.results ?? []).map((r) => r.name));
    for (const expectedTable of EXPECTED_TABLES) {
      assert.equal(
        targetTables.has(expectedTable),
        true,
        `Missing restored table: ${expectedTable}`
      );
    }

    const triggersRes = await targetDb
      .prepare(`SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name ASC`)
      .all<{ name: string }>();
    const targetTriggers = new Set((triggersRes.results ?? []).map((r) => r.name));
    for (const expectedTrigger of EXPECTED_TRIGGERS) {
      assert.equal(
        targetTriggers.has(expectedTrigger),
        true,
        `Missing restored trigger: ${expectedTrigger}`
      );
    }

    // 5. Verify PRAGMA foreign_key_check has 0 violations
    const fkRes = await targetDb
      .prepare(`PRAGMA foreign_key_check`)
      .all<Record<string, unknown>>();
    const fkViolations = fkRes.results ?? [];
    assert.equal(
      fkViolations.length,
      0,
      `Expected 0 FK violations, got: ${JSON.stringify(fkViolations)}`
    );

    // 6. Verify exact row count parity between source and restored DB
    const targetCounts = await collectRowCounts(targetDb);
    assert.deepEqual(targetCounts, sourceCounts);

    // 7. Verify frozen snapshot JSON preserved intact
    const snapshotRow = await targetDb
      .prepare(`SELECT question_snapshot_json FROM attempt_items WHERE attempt_id = 'att-drill-01'`)
      .first<{ question_snapshot_json: string }>();
    assert.ok(snapshotRow?.question_snapshot_json, 'Restored attempt_items snapshot missing');
    const parsedSnapshot = JSON.parse(snapshotRow.question_snapshot_json) as {
      correctOptionId?: string;
      stem?: string;
    };
    assert.equal(parsedSnapshot.correctOptionId, 'A');
    assert.ok((parsedSnapshot.stem ?? '').includes('phế nang'));

    // 8. Verify immutability triggers remain active after restore
    let auditUpdateBlocked = false;
    try {
      await targetDb
        .prepare(`UPDATE audit_logs SET action = 'TAMPERED' WHERE id = 'aud-drill-1'`)
        .run();
    } catch {
      auditUpdateBlocked = true;
    }
    assert.equal(auditUpdateBlocked, true, 'audit_logs UPDATE must be blocked after restore');

    let resultDeleteBlocked = false;
    try {
      await targetDb
        .prepare(`DELETE FROM attempt_results WHERE attempt_id = 'att-drill-01'`)
        .run();
    } catch {
      resultDeleteBlocked = true;
    }
    assert.equal(
      resultDeleteBlocked,
      true,
      'attempt_results DELETE must be blocked after restore'
    );

    console.log(
      JSON.stringify(
        {
          status: 'PASS',
          tableCount: EXPECTED_TABLES.length,
          triggerCount: EXPECTED_TRIGGERS.length,
          foreignKeyViolations: fkViolations.length,
          restoredStatements: restoreStatements.length,
          snapshotVerified: true,
          immutabilityTriggersVerified: true,
          rowCounts: targetCounts,
        },
        null,
        2
      )
    );
  } finally {
    await Promise.allSettled([sourceMf.dispose(), targetMf.dispose()]);
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runRestoreDrill().catch((error) => {
  console.error('Local D1 Restore Drill FAILED:', error);
  process.exit(1);
});
