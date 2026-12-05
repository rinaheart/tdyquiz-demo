import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import type { D1DatabaseLike } from '../../worker/auth/d1Types';
import type { TokenVerifier, VerifiedTokenIdentity } from '../../worker/authSession';
import { handleApiRequest, type WorkerEnv } from '../../worker/index';

const MIGRATION_0001_PATH = path.resolve(process.cwd(), 'migrations', '0001_auth_core.sql');
const MIGRATION_0002_PATH = path.resolve(process.cwd(), 'migrations', '0002_business_schema.sql');
const MIGRATION_0003_PATH = path.resolve(process.cwd(), 'migrations', '0003_phase_c0_hardening.sql');
const MIGRATION_0004_PATH = path.resolve(process.cwd(), 'migrations', '0004_question_import_chunk_idempotency.sql');

async function applySqlFile(db: D1DatabaseLike, filePath: string): Promise<void> {
  const raw = fs.readFileSync(filePath, 'utf8');
  const statements = unstable_splitSqlQuery(raw)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (statements.length > 0) {
    await db.batch(statements.map((sql) => db.prepare(sql)));
  }
}

async function createBusinessD1Harness(): Promise<{
  mf: Miniflare;
  db: D1DatabaseLike;
  env: WorkerEnv;
  tokens: Map<string, VerifiedTokenIdentity>;
  verifier: TokenVerifier;
  callApi: (
    pathAndQuery: string,
    options?: { method?: string; token?: string; body?: unknown }
  ) => Promise<{ status: number; json: Record<string, unknown> }>;
  dispose: () => Promise<void>;
}> {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("ok"); } }',
      d1Databases: { DB: `biz-d1-${crypto.randomUUID()}` },
    })
  );

  try {
    const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;
    await applySqlFile(db, MIGRATION_0001_PATH);
    await applySqlFile(db, MIGRATION_0002_PATH);
    await applySqlFile(db, MIGRATION_0003_PATH);
    await applySqlFile(db, MIGRATION_0004_PATH);

    const tokens = new Map<string, VerifiedTokenIdentity>();
    const verifier: TokenVerifier = {
      async verifyIdToken(token: string) {
        const identity = tokens.get(token);
        if (!identity) {
          throw new Error('Invalid mock token');
        }
        return identity;
      },
    };

    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: 'tdyquiz-test-project',
      INITIAL_OWNER_EMAIL: 'owner@tdy.local',
    };

    const callApi = async (
      pathAndQuery: string,
      options?: { method?: string; token?: string; body?: unknown }
    ) => {
      const headers: Record<string, string> = {};
      if (options?.token) {
        headers.authorization = `Bearer ${options.token}`;
      }
      let bodyText: string | undefined;
      if (options?.body !== undefined) {
        headers['content-type'] = 'application/json';
        bodyText = JSON.stringify(options.body);
      }

      const res = await handleApiRequest(
        new Request(`https://quiz.tdy.io.vn${pathAndQuery}`, {
          method: options?.method ?? 'GET',
          headers,
          body: bodyText,
        }),
        env,
        { tokenVerifier: verifier, db }
      );

      const text = await res.text();
      const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      return { status: res.status, json };
    };

    return {
      mf,
      db,
      env,
      tokens,
      verifier,
      callApi,
      dispose: async () => {
        await mf.dispose();
      },
    };
  } catch (err) {
    await mf.dispose();
    throw err;
  }
}

function makeIdentity(
  uid: string,
  email: string,
  authTime = 1_700_000_500
): VerifiedTokenIdentity {
  return {
    uid,
    email: email.toLowerCase(),
    emailVerified: true,
    authTime,
  };
}

test('GET /api/ready verifies all 22 D1 tables, 7 triggers, 0003/0004 schemas, and owner config without leaking secrets', async () => {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("ok"); } }',
      d1Databases: { DB: `ready-d1-${crypto.randomUUID()}` },
    })
  );

  try {
    const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;
    await applySqlFile(db, MIGRATION_0001_PATH);

    // 1. Only 0001 applied -> 503 not_ready (4 of 22 tables)
    const partialRes = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/ready', { method: 'GET' }),
      {
        DB: db,
        FIREBASE_PROJECT_ID: 'tdyquiz-test-project',
        INITIAL_OWNER_EMAIL: 'owner@tdy.local',
      }
    );
    assert.equal(partialRes.status, 503);
    const partialJson = (await partialRes.json()) as Record<string, unknown>;
    assert.equal(partialJson.ready, false);
    assert.equal(partialJson.infrastructureReady, false);
    assert.equal(partialJson.presentTablesCount, 4);
    assert.equal(partialJson.expectedTablesCount, 22);
    assert.equal(partialJson.missingTables, undefined);
    assert.equal(partialJson.missingTriggers, undefined);

    // 2. Apply 0002 without 0003/0004 -> 503 not_ready (20 of 22 tables, schema0003: false, schema0004: false)
    await applySqlFile(db, MIGRATION_0002_PATH);
    const pre0003Res = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/ready', { method: 'GET' }),
      {
        DB: db,
        FIREBASE_PROJECT_ID: 'tdyquiz-test-project',
        INITIAL_OWNER_EMAIL: 'owner@tdy.local',
      }
    );
    assert.equal(pre0003Res.status, 503);
    const pre0003Json = (await pre0003Res.json()) as {
      ready: boolean;
      presentTablesCount: number;
      checks: Record<string, boolean>;
    };
    assert.equal(pre0003Json.ready, false);
    assert.equal(pre0003Json.presentTablesCount, 20);
    assert.equal(pre0003Json.checks.schema0003, false);
    assert.equal(pre0003Json.checks.schema0004, false);

    // 3. Apply 0003 without 0004 -> 503 not_ready (21 of 22 tables, schema0003: true, schema0004: false)
    await applySqlFile(db, MIGRATION_0003_PATH);
    const pre0004Res = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/ready', { method: 'GET' }),
      {
        DB: db,
        FIREBASE_PROJECT_ID: 'tdyquiz-test-project',
        INITIAL_OWNER_EMAIL: 'owner@tdy.local',
      }
    );
    assert.equal(pre0004Res.status, 503);
    const pre0004Json = (await pre0004Res.json()) as {
      ready: boolean;
      presentTablesCount: number;
      checks: Record<string, boolean>;
    };
    assert.equal(pre0004Json.ready, false);
    assert.equal(pre0004Json.presentTablesCount, 21);
    assert.equal(pre0004Json.checks.schema0003, true);
    assert.equal(pre0004Json.checks.schema0004, false);

    // 4. Apply 0004, missing INITIAL_OWNER_EMAIL before bootstrap -> 503 not_ready
    await applySqlFile(db, MIGRATION_0004_PATH);
    const missingOwnerCfgRes = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/ready', { method: 'GET' }),
      {
        DB: db,
        FIREBASE_PROJECT_ID: 'tdyquiz-test-project',
      }
    );
    assert.equal(missingOwnerCfgRes.status, 503);
    const missingOwnerCfgJson = (await missingOwnerCfgRes.json()) as {
      ready: boolean;
      checks: Record<string, boolean>;
    };
    assert.equal(missingOwnerCfgJson.ready, false);
    assert.equal(missingOwnerCfgJson.checks.ownerConfigured, false);

    // 5. All migrations + FIREBASE_PROJECT_ID + INITIAL_OWNER_EMAIL -> 200 ready (22 tables, 7 triggers)
    const readyRes = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/ready', { method: 'GET' }),
      {
        DB: db,
        FIREBASE_PROJECT_ID: 'tdyquiz-test-project',
        INITIAL_OWNER_EMAIL: 'owner@tdy.local',
      }
    );
    assert.equal(readyRes.status, 200);
    const readyText = await readyRes.text();
    assert.equal(readyText.includes('owner@tdy.local'), false);
    const readyJson = JSON.parse(readyText) as {
      ok: boolean;
      ready: boolean;
      infrastructureReady: boolean;
      applicationSetup: { ownerConfigured: boolean; ownerBootstrapped: boolean };
      presentTablesCount: number;
      expectedTablesCount: number;
      missingTables?: unknown;
      presentTriggersCount: number;
      expectedTriggersCount: number;
      missingTriggers?: unknown;
      checks: Record<string, boolean>;
    };
    assert.equal(readyJson.ok, true);
    assert.equal(readyJson.ready, true);
    assert.equal(readyJson.infrastructureReady, true);
    assert.deepEqual(readyJson.applicationSetup, {
      ownerConfigured: true,
      ownerBootstrapped: false,
    });
    assert.equal(readyJson.presentTablesCount, 22);
    assert.equal(readyJson.expectedTablesCount, 22);
    assert.equal(readyJson.missingTables, undefined);
    assert.equal(readyJson.presentTriggersCount, 7);
    assert.equal(readyJson.expectedTriggersCount, 7);
    assert.equal(readyJson.missingTriggers, undefined);
    assert.equal(readyJson.checks.schema0003, true);
    assert.equal(readyJson.checks.schema0004, true);
    assert.equal(readyJson.checks.ownerConfigured, true);

    // 5. After owner bootstrap in DB, /api/ready stays 200 even if INITIAL_OWNER_EMAIL is omitted
    await db
      .prepare(
        `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
         VALUES ('owner-bootstrapped-1', 'owner@tdy.local', 'Owner', 'owner', 'active', '2026-12-05T00:00:00Z', '2026-12-05T00:00:00Z')`
      )
      .run();
    await db
      .prepare(
        `INSERT INTO system_settings (key, value_json, updated_at)
         VALUES ('owner_bootstrapped', '{"bootstrapped":true,"bootstrapped_user_id":"owner-bootstrapped-1","bootstrapped_email":"owner@tdy.local"}', '2026-12-05T00:00:00Z')`
      )
      .run();
    const afterBootstrapRes = await handleApiRequest(
      new Request('https://quiz.tdy.io.vn/api/ready', { method: 'GET' }),
      {
        DB: db,
        FIREBASE_PROJECT_ID: 'tdyquiz-test-project',
      }
    );
    assert.equal(afterBootstrapRes.status, 200);
    const afterBootstrapJson = (await afterBootstrapRes.json()) as {
      ready: boolean;
      checks: Record<string, boolean>;
    };
    assert.equal(afterBootstrapJson.ready, true);
    assert.equal(afterBootstrapJson.checks.ownerBootstrapped, true);
    assert.equal(afterBootstrapJson.checks.ownerConfigured, true);
  } finally {
    await mf.dispose();
  }
});

test('Slice 1B Account Lifecycle: owner_bootstrap_required, explicit bootstrap, blocked non-bypass, and email sync', async () => {
  const harness = await createBusinessD1Harness();
  try {
    harness.tokens.set('tok-owner', makeIdentity('uid-owner', 'owner@tdy.local'));
    harness.tokens.set('tok-blocked', makeIdentity('uid-blocked', 'blocked@tdy.local'));
    harness.tokens.set('tok-sv1', makeIdentity('uid-sv1', 'sv1@tdy.local'));
    harness.tokens.set('tok-sv1-renamed', makeIdentity('uid-sv1', 'sv1.new@tdy.local'));

    // 1. Pre-seed a blocked user in app_users
    await harness.db
      .prepare(
        `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
         VALUES ('usr-blocked', 'blocked@tdy.local', 'Blocked User', 'student', 'blocked', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`
      )
      .run();

    // 2. INITIAL_OWNER_EMAIL calling /api/auth/initialize MUST return owner_bootstrap_required without auto-promoting
    const initOwner = await harness.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-owner',
      body: { displayName: 'Chủ hệ thống' },
    });
    assert.equal(initOwner.status, 200);
    assert.equal(initOwner.json.status, 'owner_bootstrap_required');
    assert.equal(initOwner.json.user, null);

    // Confirm app_users does NOT contain owner yet
    const ownerRowBefore = await harness.db
      .prepare(`SELECT id FROM app_users WHERE system_role = 'owner'`)
      .first<{ id: string }>();
    assert.equal(ownerRowBefore, null);

    // 3. Explicit POST /api/auth/bootstrap-owner activates owner
    const bootRes = await harness.callApi('/api/auth/bootstrap-owner', {
      method: 'POST',
      token: 'tok-owner',
      body: { confirmBootstrap: true, displayName: 'Chủ hệ thống' },
    });
    assert.equal(bootRes.status, 200);
    assert.equal(bootRes.json.ok, true);
    assert.equal(bootRes.json.status, 'bootstrapped');

    const initOwnerAfter = await harness.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-owner',
      body: {},
    });
    assert.equal(initOwnerAfter.status, 200);
    assert.equal(initOwnerAfter.json.status, 'active');
    assert.equal((initOwnerAfter.json.user as { role: string }).role, 'owner');

    // 4. Blocked user cannot self-unblock via /api/auth/initialize
    const blockedRes = await harness.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-blocked',
      body: {},
    });
    assert.equal(blockedRes.status, 200);
    assert.equal(blockedRes.json.status, 'blocked');
    assert.equal(blockedRes.json.user, null);

    // 5. Email change on immutable firebase_uid + /api/auth/sync-profile
    const initSv1 = await harness.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-sv1',
      body: { displayName: 'Sinh viên 1' },
    });
    assert.equal(initSv1.status, 200);
    assert.equal(initSv1.json.status, 'unregistered');

    const mismatchInit = await harness.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-sv1-renamed',
      body: {},
    });
    assert.equal(mismatchInit.status, 200);
    assert.equal(mismatchInit.json.emailMismatch, true);
    assert.equal(mismatchInit.json.storedProfileEmail, 'sv1@tdy.local');

    const syncRes = await harness.callApi('/api/auth/sync-profile', {
      method: 'POST',
      token: 'tok-sv1-renamed',
      body: {},
    });
    assert.equal(syncRes.status, 200);
    assert.equal(syncRes.json.synchronizedEmail, 'sv1.new@tdy.local');
    assert.equal(syncRes.json.updated, true);
  } finally {
    await harness.dispose();
  }
});

test('Slices 2–8 End-to-End D1 Flow: Classes, Allowlist, Access Requests, Course Isolation, Question Bank CRUD/Import, Frozen Snapshot Grading & IDOR', async () => {
  const harness = await createBusinessD1Harness();
  try {
    harness.tokens.set('tok-owner', makeIdentity('uid-owner', 'owner@tdy.local'));
    harness.tokens.set('tok-teacher', makeIdentity('uid-teacher', 'teacher@tdy.local'));
    harness.tokens.set('tok-sv1', makeIdentity('uid-sv1', 'sv1@tdy.local'));
    harness.tokens.set('tok-sv2', makeIdentity('uid-sv2', 'sv2@tdy.local'));
    harness.tokens.set('tok-sv3', makeIdentity('uid-sv3', 'sv3@tdy.local'));

    // --- Setup Owner ---
    const boot = await harness.callApi('/api/auth/bootstrap-owner', {
      method: 'POST',
      token: 'tok-owner',
      body: { confirmBootstrap: true },
    });
    assert.equal(boot.status, 200);

    // --- Slice 2: Classes & Teacher Assignment ---
    const clsARes = await harness.callApi('/api/classes', {
      method: 'POST',
      token: 'tok-owner',
      body: {
        code: 'YK26A',
        name: 'Y khoa K26 - Nhóm A',
        academicYear: '2026-2027',
        description: 'Lớp A',
      },
    });
    assert.equal(clsARes.status, 201);
    const classAId = (clsARes.json.class as { id: string }).id;

    const clsBRes = await harness.callApi('/api/classes', {
      method: 'POST',
      token: 'tok-owner',
      body: {
        code: 'YK26B',
        name: 'Y khoa K26 - Nhóm B',
        academicYear: '2026-2027',
        description: 'Lớp B',
      },
    });
    assert.equal(clsBRes.status, 201);
    const classBId = (clsBRes.json.class as { id: string }).id;

    // Owner assigns teacher@tdy.local to class A
    const assignTeacherRes = await harness.callApi('/api/owner/teachers', {
      method: 'POST',
      token: 'tok-owner',
      body: {
        email: 'teacher@tdy.local',
        displayName: 'BS. Giảng viên',
        assignClassIds: [classAId, classBId],
      },
    });
    assert.equal(assignTeacherRes.status, 200);

    const teacherInit = await harness.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-teacher',
      body: {},
    });
    assert.equal(teacherInit.status, 200);
    assert.equal((teacherInit.json.user as { role: string }).role, 'teacher');

    // Teacher bulk-adds sv1 & sv3 to class A (sv2 will go through access request to class B)
    const bulkAddRes = await harness.callApi('/api/teacher/allowlist/bulk', {
      method: 'POST',
      token: 'tok-teacher',
      body: {
        classId: classAId,
        rawEmails: ['sv1@tdy.local', 'sv3@tdy.local'],
      },
    });
    assert.equal(bulkAddRes.status, 200);
    assert.equal((bulkAddRes.json.added as unknown[]).length, 2);

    // sv1 initializes -> auto active + enrolled in class A
    const sv1Init = await harness.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-sv1',
      body: { displayName: 'Nguyễn Văn Một' },
    });
    assert.equal(sv1Init.status, 200);
    assert.equal(sv1Init.json.status, 'active');
    assert.deepEqual((sv1Init.json.user as { classIds: string[] }).classIds, [classAId]);

    // sv3 initializes -> active in class A (used for IDOR checks)
    const sv3Init = await harness.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-sv3',
      body: { displayName: 'Trần Văn Ba' },
    });
    assert.equal(sv3Init.status, 200);
    assert.equal(sv3Init.json.status, 'active');

    // sv1 (student) is blocked from teacher endpoints -> 403
    const sv1TeacherTry = await harness.callApi('/api/teacher/allowlist', {
      method: 'GET',
      token: 'tok-sv1',
    });
    assert.equal(sv1TeacherTry.status, 403);

    // sv2 (unregistered) submits access request to class B, Teacher approves
    const sv2Init = await harness.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-sv2',
      body: { displayName: 'Lê Thị Hai' },
    });
    assert.equal(sv2Init.json.status, 'unregistered');

    const reqCreate = await harness.callApi('/api/access-requests', {
      method: 'POST',
      token: 'tok-sv2',
      body: {
        displayName: 'Lê Thị Hai',
        studentCode: 'YK26002',
        requestedClassId: classBId,
        note: 'Em xin vào lớp B',
      },
    });
    assert.equal(reqCreate.status, 201);
    const reqId = (reqCreate.json.request as { id: string }).id;

    const approveRes = await harness.callApi(`/api/teacher/access-requests/${reqId}/approve`, {
      method: 'POST',
      token: 'tok-teacher',
      body: { classId: classBId },
    });
    assert.equal(approveRes.status, 200);
    const sv2AllowlistId = (approveRes.json.entry as { id: string }).id;

    // Second approve on same request MUST fail with 409 REQUEST_ALREADY_REVIEWED
    const doubleApproveRes = await harness.callApi(
      `/api/teacher/access-requests/${reqId}/approve`,
      {
        method: 'POST',
        token: 'tok-teacher',
        body: { classId: classBId },
      }
    );
    assert.equal(doubleApproveRes.status, 409);

    // sv2 refreshes initialize -> active in class B
    const sv2ActiveInit = await harness.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-sv2',
      body: {},
    });
    assert.equal(sv2ActiveInit.json.status, 'active');

    // --- Slice 3 & 4: Course assigned ONLY to class A + Topic + Question Bank CRUD & CSV Import ---
    const courseRes = await harness.callApi('/api/owner/courses', {
      method: 'POST',
      token: 'tok-owner',
      body: {
        code: 'SLH-2026',
        title: 'Sinh lý học 1',
        instructorName: 'BS. Giảng viên',
        description: 'Học phần thử nghiệm',
        classIds: [classAId],
      },
    });
    assert.equal(courseRes.status, 201);
    const courseId = (courseRes.json.course as { id: string }).id;

    const chapRes = await harness.callApi('/api/owner/chapters', {
      method: 'POST',
      token: 'tok-owner',
      body: { courseId, title: 'Chương 1: Hô hấp', sortOrder: 1 },
    });
    assert.equal(chapRes.status, 201);
    const chapterId = (chapRes.json.chapter as { id: string }).id;

    const lessonRes = await harness.callApi('/api/owner/lessons', {
      method: 'POST',
      token: 'tok-owner',
      body: { chapterId, title: 'Bài 1: Phế nang', summary: 'Trao đổi khí', sortOrder: 1 },
    });
    assert.equal(lessonRes.status, 201);
    const lessonId = (lessonRes.json.lesson as { id: string }).id;

    const topicRes = await harness.callApi('/api/owner/topics', {
      method: 'POST',
      token: 'tok-owner',
      body: {
        courseId,
        chapterId,
        lessonId,
        title: 'Chủ đề Khí máu',
        description: 'Phân áp khí',
        estimatedMinutes: 15,
        defaultQuestionCount: 5,
        defaultEasyRatio: 40,
        defaultMediumRatio: 40,
        defaultHardRatio: 20,
        defaultPassThresholdPercent: 60,
        sortOrder: 1,
      },
    });
    assert.equal(topicRes.status, 201);
    const topicId = (topicRes.json.topic as { id: string }).id;

    // Class visibility check: sv1 (class A) sees the course, sv2 (class B) does NOT!
    const sv1Catalog = await harness.callApi('/api/catalog', { token: 'tok-sv1' });
    assert.equal(sv1Catalog.status, 200);
    assert.equal((sv1Catalog.json.courses as unknown[]).length, 1);

    const sv2Catalog = await harness.callApi('/api/catalog', { token: 'tok-sv2' });
    assert.equal(sv2Catalog.status, 200);
    assert.equal((sv2Catalog.json.courses as unknown[]).length, 0);

    const sv2TopicDenied = await harness.callApi(`/api/topics/${topicId}`, { token: 'tok-sv2' });
    assert.equal(sv2TopicDenied.status, 403);

    // Block sv2 in allowlist -> immediate revocation (0s latency with same token!)
    const blockSv2 = await harness.callApi(`/api/teacher/allowlist/${sv2AllowlistId}`, {
      method: 'PATCH',
      token: 'tok-teacher',
      body: { status: 'blocked' },
    });
    assert.equal(blockSv2.status, 200);

    const sv2AfterBlock = await harness.callApi('/api/catalog', { token: 'tok-sv2' });
    assert.equal(sv2AfterBlock.status === 401 || sv2AfterBlock.status === 403, true);

    // CSV Question Import Preview + Commit (10 questions: 4 easy, 4 medium, 2 hard)
    const csvLines = [
      'external_code,topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status',
      `Q-E1,${topicId},easy,"Câu hỏi dễ 1?","Đáp án A chuẩn","Phương án B","Phương án C","Phương án D",A,"Giải thích E1",published`,
      `Q-E2,${topicId},easy,"Câu hỏi dễ 2?","Đáp án A chuẩn","Phương án B","Phương án C","Phương án D",A,"Giải thích E2",published`,
      `Q-E3,${topicId},easy,"Câu hỏi dễ 3?","Đáp án A chuẩn","Phương án B","Phương án C","Phương án D",A,"Giải thích E3",published`,
      `Q-M1,${topicId},medium,"Câu hỏi TB 1?","Đáp án A chuẩn","Phương án B","Phương án C","Phương án D",A,"Giải thích M1",published`,
      `Q-M2,${topicId},medium,"Câu hỏi TB 2?","Đáp án A chuẩn","Phương án B","Phương án C","Phương án D",A,"Giải thích M2",published`,
      `Q-M3,${topicId},medium,"Câu hỏi TB 3?","Đáp án A chuẩn","Phương án B","Phương án C","Phương án D",A,"Giải thích M3",published`,
      `Q-H1,${topicId},hard,"Câu hỏi khó 1?","Đáp án A chuẩn","Phương án B","Phương án C","Phương án D",A,"Giải thích H1",published`,
      `Q-H2,${topicId},hard,"Câu hỏi khó 2?","Đáp án A chuẩn","Phương án B","Phương án C","Phương án D",A,"Giải thích H2",published`,
    ];
    const csvContent = csvLines.join('\n');

    const previewRes = await harness.callApi('/api/teacher/questions/import/preview', {
      method: 'POST',
      token: 'tok-teacher',
      body: { format: 'csv', content: csvContent, defaultTopicId: topicId },
    });
    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.json.validCount, 8);
    assert.equal(previewRes.json.invalidCount, 0);

    const commitRes = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher',
      body: { format: 'csv', content: csvContent, defaultTopicId: topicId },
    });
    assert.equal(commitRes.status, 201);
    assert.equal(commitRes.json.importedCount, 8);

    // Teacher creates a draft question then publishes & archives another
    const createDraftRes = await harness.callApi('/api/teacher/questions', {
      method: 'POST',
      token: 'tok-teacher',
      body: {
        topicId,
        difficulty: 'easy',
        stem: 'Câu hỏi nháp rồi lưu trữ?',
        options: [
          { id: 'A', text: 'A đúng' },
          { id: 'B', text: 'B sai' },
          { id: 'C', text: 'C sai' },
          { id: 'D', text: 'D sai' },
        ],
        correctOptionId: 'A',
        explanation: 'Giải thích nháp',
        status: 'draft',
      },
    });
    assert.equal(createDraftRes.status, 201);
    const draftId = (createDraftRes.json.question as { id: string }).id;

    const pubRes = await harness.callApi(`/api/teacher/questions/${draftId}/publish`, {
      method: 'POST',
      token: 'tok-teacher',
    });
    assert.equal(pubRes.status, 200);
    assert.equal((pubRes.json.question as { status: string }).status, 'published');

    const archRes = await harness.callApi(`/api/teacher/questions/${draftId}/archive`, {
      method: 'POST',
      token: 'tok-teacher',
    });
    assert.equal(archRes.status, 200);
    assert.equal((archRes.json.question as { status: string }).status, 'archived');

    // --- Slices 5–8: Attempt Start, Sanitized Payload, Monotonic Autosave, Flag, Frozen Snapshot, Submit & IDOR ---
    const startRes = await harness.callApi('/api/attempts/start', {
      method: 'POST',
      token: 'tok-sv1',
      body: {
        topicId,
        config: {
          questionCount: 5,
          ratios: { easy: 40, medium: 40, hard: 20 },
        },
      },
    });
    assert.equal(startRes.status, 201);
    const attemptObj = startRes.json.attempt as { id: string; status: string; questionIds: string[] };
    const questionsPayload = startRes.json.questions as Array<Record<string, unknown>>;
    assert.equal(attemptObj.status, 'in_progress');
    assert.equal(questionsPayload.length, 5);

    // Ensure sanitized student payload NEVER includes correctOptionId or explanation!
    for (const qItem of questionsPayload) {
      assert.equal('correctOptionId' in qItem, false);
      assert.equal('explanation' in qItem, false);
    }

    const q0Id = String(questionsPayload[0].id);
    const q1Id = String(questionsPayload[1].id);
    const q2Id = String(questionsPayload[2].id);

    // Monotonic Autosave: revision 2 succeeds, then stale revision 1 is ignored!
    const saveRev2 = await harness.callApi(`/api/attempts/${attemptObj.id}/responses`, {
      method: 'PUT',
      token: 'tok-sv1',
      body: { questionId: q0Id, selectedOptionId: 'A', clientRevision: 2 },
    });
    assert.equal(saveRev2.status, 200);
    assert.equal(saveRev2.json.applied, true);

    const saveStaleRev1 = await harness.callApi(`/api/attempts/${attemptObj.id}/responses`, {
      method: 'PUT',
      token: 'tok-sv1',
      body: { questionId: q0Id, selectedOptionId: 'B', clientRevision: 1 },
    });
    assert.equal(saveStaleRev1.status, 200);
    assert.equal(saveStaleRev1.json.applied, false);
    assert.equal(saveStaleRev1.json.stale, true);
    assert.equal(
      (saveStaleRev1.json.response as { selectedOptionId: string }).selectedOptionId,
      'A'
    );

    // Answer q1 correctly ('A'), q2 incorrectly ('B'), leave q3 & q4 unanswered
    await harness.callApi(`/api/attempts/${attemptObj.id}/responses`, {
      method: 'PUT',
      token: 'tok-sv1',
      body: { questionId: q1Id, selectedOptionId: 'A', clientRevision: 1 },
    });
    await harness.callApi(`/api/attempts/${attemptObj.id}/responses`, {
      method: 'PUT',
      token: 'tok-sv1',
      body: { questionId: q2Id, selectedOptionId: 'B', clientRevision: 1 },
    });

    // Toggle flag on q0Id
    const flagRes = await harness.callApi(`/api/attempts/${attemptObj.id}/flags/${q0Id}`, {
      method: 'POST',
      token: 'tok-sv1',
    });
    assert.equal(flagRes.status, 200);
    assert.deepEqual(flagRes.json.flaggedQuestionIds, [q0Id]);

    // IDOR check: sv3 (active in same class A) cannot read/mutate/submit sv1's attempt -> 403!
    const idorGet = await harness.callApi(`/api/attempts/${attemptObj.id}`, { token: 'tok-sv3' });
    assert.equal(idorGet.status, 403);
    const idorPut = await harness.callApi(`/api/attempts/${attemptObj.id}/responses`, {
      method: 'PUT',
      token: 'tok-sv3',
      body: { questionId: q0Id, selectedOptionId: 'C', clientRevision: 99 },
    });
    assert.equal(idorPut.status, 403);
    const idorSubmit = await harness.callApi(`/api/attempts/${attemptObj.id}/submit`, {
      method: 'POST',
      token: 'tok-sv3',
    });
    assert.equal(idorSubmit.status, 403);

    // FROZEN SNAPSHOT TEST:
    // Teacher modifies q0Id's stem AND changes correctOptionId from 'A' -> 'D' BEFORE sv1 submits!
    const patchQuestionRes = await harness.callApi(`/api/teacher/questions/${q0Id}`, {
      method: 'PATCH',
      token: 'tok-teacher',
      body: {
        stem: 'Câu hỏi đã bị giảng viên sửa sau khi sinh viên bắt đầu làm bài!',
        correctOptionId: 'D',
        explanation: 'Đáp án mới sau khi sửa ngân hàng',
      },
    });
    assert.equal(patchQuestionRes.status, 200);

    // Reloading in-progress attempt still shows original frozen stem!
    const activeReload = await harness.callApi(`/api/attempts/${attemptObj.id}`, {
      token: 'tok-sv1',
    });
    assert.equal(activeReload.status, 200);
    const reloadedQ0 = (activeReload.json.questions as Array<{ id: string; stem: string }>).find(
      (q) => q.id === q0Id
    );
    assert.ok(reloadedQ0);
    assert.equal(reloadedQ0.stem.includes('bị giảng viên sửa'), false);

    // Submit attempt -> graded strictly against FROZEN snapshot where q0Id correctOptionId === 'A'!
    const submitRes = await harness.callApi(`/api/attempts/${attemptObj.id}/submit`, {
      method: 'POST',
      token: 'tok-sv1',
    });
    assert.equal(submitRes.status, 200);
    assert.equal(submitRes.json.totalQuestions, 5);
    assert.equal(submitRes.json.correctCount, 2); // q0 ('A') and q1 ('A') both counted correct against frozen snapshot!
    assert.equal(submitRes.json.incorrectCount, 1); // q2 ('B')
    assert.equal(submitRes.json.unansweredCount, 2); // q3, q4
    assert.equal(submitRes.json.scorePercent, 40);
    assert.equal(submitRes.json.passed, false);

    const gradedItems = submitRes.json.items as Array<{
      questionId: string;
      correctOptionId: string;
      isCorrect: boolean;
      stem: string;
    }>;
    const gradedQ0 = gradedItems.find((item) => item.questionId === q0Id);
    assert.ok(gradedQ0);
    assert.equal(gradedQ0.correctOptionId, 'A');
    assert.equal(gradedQ0.isCorrect, true);
    assert.equal(gradedQ0.stem.includes('bị giảng viên sửa'), false);

    // Idempotent second submit returns identical result
    const secondSubmitRes = await harness.callApi(`/api/attempts/${attemptObj.id}/submit`, {
      method: 'POST',
      token: 'tok-sv1',
    });
    assert.equal(secondSubmitRes.status, 200);
    assert.equal(secondSubmitRes.json.correctCount, 2);

    // IDOR on result endpoint -> 403
    const idorResult = await harness.callApi(`/api/attempts/${attemptObj.id}/result`, {
      token: 'tok-sv3',
    });
    assert.equal(idorResult.status, 403);

    // History isolation: sv1 sees 1 submitted attempt, sv3 sees 0
    const sv1History = await harness.callApi('/api/attempts/history', { token: 'tok-sv1' });
    assert.equal(sv1History.status, 200);
    assert.equal((sv1History.json.attempts as unknown[]).length, 1);

    const sv3History = await harness.callApi('/api/attempts/history', { token: 'tok-sv3' });
    assert.equal(sv3History.status, 200);
    assert.equal((sv3History.json.attempts as unknown[]).length, 0);
  } finally {
    await harness.dispose();
  }
});
