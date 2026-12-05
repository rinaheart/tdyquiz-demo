import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import { ApiHttpError } from '../../worker/api/httpError';
import { initializeAccountSession } from '../../worker/auth/accountLifecycle';
import type { D1DatabaseLike } from '../../worker/auth/d1Types';
import type { TokenVerifier, VerifiedTokenIdentity } from '../../worker/authSession';
import { handleApiRequest, type WorkerEnv } from '../../worker/index';
import {
  authenticatePrincipal,
  type VerifiedPrincipal,
} from '../../worker/middleware/authMiddleware';
import {
  commitQuestionsImport,
  DEFAULT_IMPORT_CHUNK_CLAIM_TTL_MS,
  DEFAULT_SUBMISSION_LEASE_TTL_MS,
  saveAttemptResponseMonotonic,
  submitPracticeAttemptWithOptions,
  toggleAttemptQuestionFlag,
} from '../../worker/repositories/businessRepository';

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

interface TestHarness {
  db: D1DatabaseLike;
  env: WorkerEnv;
  tokens: Map<string, VerifiedTokenIdentity>;
  verifier: TokenVerifier;
  callApi: (
    pathAndQuery: string,
    options?: { method?: string; token?: string; body?: unknown },
  ) => Promise<{ status: number; json: Record<string, unknown> }>;
  dispose: () => Promise<void>;
}

async function createHardeningHarness(): Promise<TestHarness> {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("ok"); } }',
      d1Databases: { DB: `c0-d1-${crypto.randomUUID()}` },
    }),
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
          throw new Error('Invalid test token');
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
      options?: { method?: string; token?: string; body?: unknown },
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
        { tokenVerifier: verifier, db },
      );

      const text = await res.text();
      const json = text ? (JSON.parse(text) as Record<string, unknown>) : {};
      return { status: res.status, json };
    };

    return {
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
  authTime = 1_700_000_500,
): VerifiedTokenIdentity {
  return {
    uid,
    email: email.toLowerCase(),
    emailVerified: true,
    authTime,
  };
}

async function seedOwnerAndClasses(harness: TestHarness): Promise<{
  classAId: string;
  classBId: string;
  teacherAUserId: string;
  teacherBUserId: string;
  courseAId: string;
  courseBId: string;
  topicAId: string;
  topicBId: string;
}> {
  harness.tokens.set('tok-owner', makeIdentity('uid-owner', 'owner@tdy.local'));
  harness.tokens.set('tok-teacher-a', makeIdentity('uid-teacher-a', 'teachera@tdy.local'));
  harness.tokens.set('tok-teacher-b', makeIdentity('uid-teacher-b', 'teacherb@tdy.local'));

  const boot = await harness.callApi('/api/auth/bootstrap-owner', {
    method: 'POST',
    token: 'tok-owner',
    body: { confirmBootstrap: true, displayName: 'Owner' },
  });
  assert.equal(boot.status, 200);

  const clsARes = await harness.callApi('/api/classes', {
    method: 'POST',
    token: 'tok-owner',
    body: { code: 'CLSA', name: 'Lớp A', academicYear: '2026-2027' },
  });
  const clsBRes = await harness.callApi('/api/classes', {
    method: 'POST',
    token: 'tok-owner',
    body: { code: 'CLSB', name: 'Lớp B', academicYear: '2026-2027' },
  });
  const classAId = (clsARes.json.class as { id: string }).id;
  const classBId = (clsBRes.json.class as { id: string }).id;

  const taAssign = await harness.callApi('/api/owner/teachers', {
    method: 'POST',
    token: 'tok-owner',
    body: {
      email: 'teachera@tdy.local',
      displayName: 'Teacher A',
      assignClassIds: [classAId],
    },
  });
  const tbAssign = await harness.callApi('/api/owner/teachers', {
    method: 'POST',
    token: 'tok-owner',
    body: {
      email: 'teacherb@tdy.local',
      displayName: 'Teacher B',
      assignClassIds: [classBId],
    },
  });
  const teacherAUserId = (taAssign.json.teacher as { id: string }).id;
  const teacherBUserId = (tbAssign.json.teacher as { id: string }).id;

  await harness.callApi('/api/auth/initialize', { method: 'POST', token: 'tok-teacher-a', body: {} });
  await harness.callApi('/api/auth/initialize', { method: 'POST', token: 'tok-teacher-b', body: {} });

  // Course A -> Class A, Course B -> Class B
  const courseARes = await harness.callApi('/api/owner/courses', {
    method: 'POST',
    token: 'tok-owner',
    body: { code: 'CRSA', title: 'Môn A', classIds: [classAId] },
  });
  const courseBRes = await harness.callApi('/api/owner/courses', {
    method: 'POST',
    token: 'tok-owner',
    body: { code: 'CRSB', title: 'Môn B', classIds: [classBId] },
  });
  const courseAId = (courseARes.json.course as { id: string }).id;
  const courseBId = (courseBRes.json.course as { id: string }).id;

  const chapAId = ((await harness.callApi('/api/owner/chapters', {
    method: 'POST',
    token: 'tok-owner',
    body: { courseId: courseAId, title: 'Ch A', sortOrder: 1 },
  })).json.chapter as { id: string }).id;
  const chapBId = ((await harness.callApi('/api/owner/chapters', {
    method: 'POST',
    token: 'tok-owner',
    body: { courseId: courseBId, title: 'Ch B', sortOrder: 1 },
  })).json.chapter as { id: string }).id;

  const lesAId = ((await harness.callApi('/api/owner/lessons', {
    method: 'POST',
    token: 'tok-owner',
    body: { chapterId: chapAId, title: 'Les A', sortOrder: 1 },
  })).json.lesson as { id: string }).id;
  const lesBId = ((await harness.callApi('/api/owner/lessons', {
    method: 'POST',
    token: 'tok-owner',
    body: { chapterId: chapBId, title: 'Les B', sortOrder: 1 },
  })).json.lesson as { id: string }).id;

  const topicAId = ((await harness.callApi('/api/owner/topics', {
    method: 'POST',
    token: 'tok-owner',
    body: {
      courseId: courseAId,
      chapterId: chapAId,
      lessonId: lesAId,
      title: 'Topic A',
      defaultQuestionCount: 5,
      defaultEasyRatio: 40,
      defaultMediumRatio: 40,
      defaultHardRatio: 20,
      defaultPassThresholdPercent: 75,
    },
  })).json.topic as { id: string }).id;

  const topicBId = ((await harness.callApi('/api/owner/topics', {
    method: 'POST',
    token: 'tok-owner',
    body: {
      courseId: courseBId,
      chapterId: chapBId,
      lessonId: lesBId,
      title: 'Topic B',
      defaultQuestionCount: 5,
      defaultEasyRatio: 40,
      defaultMediumRatio: 40,
      defaultHardRatio: 20,
      defaultPassThresholdPercent: 60,
    },
  })).json.topic as { id: string }).id;

  return {
    classAId,
    classBId,
    teacherAUserId,
    teacherBUserId,
    courseAId,
    courseBId,
    topicAId,
    topicBId,
  };
}

async function seedPublishedQuestionsForTopic(
  harness: TestHarness,
  token: string,
  topicId: string,
): Promise<void> {
  const csv = [
    'external_code,topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status',
    `Q-${topicId}-E1,${topicId},easy,"Easy 1?","A ok","B","C","D",A,"Exp",published`,
    `Q-${topicId}-E2,${topicId},easy,"Easy 2?","A ok","B","C","D",A,"Exp",published`,
    `Q-${topicId}-M1,${topicId},medium,"Med 1?","A ok","B","C","D",A,"Exp",published`,
    `Q-${topicId}-M2,${topicId},medium,"Med 2?","A ok","B","C","D",A,"Exp",published`,
    `Q-${topicId}-H1,${topicId},hard,"Hard 1?","A ok","B","C","D",A,"Exp",published`,
  ].join('\n');

  const res = await harness.callApi('/api/teacher/questions/import/commit', {
    method: 'POST',
    token,
    body: { format: 'csv', content: csv, defaultTopicId: topicId },
  });
  assert.equal(res.status, 201);
}

// ============================================================================
// L1. ACCESS REQUEST CONCURRENCY & CLASS-SCOPE AUTHORIZATION
// ============================================================================
test('L1: Access Request concurrency (double-approve, double-reject, approve-vs-reject) & override class authorization', async () => {
  const harness = await createHardeningHarness();
  try {
    const { classAId, classBId, teacherAUserId } = await seedOwnerAndClasses(harness);

    harness.tokens.set('tok-sv1', makeIdentity('uid-sv1', 'sv1@tdy.local'));
    harness.tokens.set('tok-sv2', makeIdentity('uid-sv2', 'sv2@tdy.local'));
    harness.tokens.set('tok-sv3', makeIdentity('uid-sv3', 'sv3@tdy.local'));
    harness.tokens.set('tok-sv4', makeIdentity('uid-sv4', 'sv4@tdy.local'));

    await harness.callApi('/api/auth/initialize', { method: 'POST', token: 'tok-sv1', body: {} });
    await harness.callApi('/api/auth/initialize', { method: 'POST', token: 'tok-sv2', body: {} });
    await harness.callApi('/api/auth/initialize', { method: 'POST', token: 'tok-sv3', body: {} });
    await harness.callApi('/api/auth/initialize', { method: 'POST', token: 'tok-sv4', body: {} });

    // 1. Two simultaneous APPROVE calls -> 1 succeeds (200), 1 fails (409), zero duplicate side effects
    const r1 = ((await harness.callApi('/api/access-requests', {
      method: 'POST',
      token: 'tok-sv1',
      body: { displayName: 'SV 1', requestedClassId: classAId },
    })).json.request as { id: string }).id;

    const [app1, app2] = await Promise.all([
      harness.callApi(`/api/teacher/access-requests/${r1}/approve`, {
        method: 'POST',
        token: 'tok-teacher-a',
        body: { classId: classAId },
      }),
      harness.callApi(`/api/teacher/access-requests/${r1}/approve`, {
        method: 'POST',
        token: 'tok-teacher-a',
        body: { classId: classAId },
      }),
    ]);

    const appStatuses = [app1.status, app2.status].sort((a, b) => a - b);
    assert.deepEqual(appStatuses, [200, 409]);

    const memberships1 = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM class_memberships WHERE class_id = ?1`)
      .bind(classAId)
      .first<{ cnt: number }>();
    const allowlist1 = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM email_allowlist WHERE email = 'sv1@tdy.local'`)
      .first<{ cnt: number }>();
    const auditApp1 = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM audit_logs WHERE target_id = ?1 AND action = 'ACCESS_REQUEST_APPROVED'`)
      .bind(r1)
      .first<{ cnt: number }>();
    assert.equal(Number(memberships1?.cnt), 1);
    assert.equal(Number(allowlist1?.cnt), 1);
    assert.equal(Number(auditApp1?.cnt), 1);

    // 2. Two simultaneous REJECT calls -> 1 succeeds (200), 1 fails (409), exactly 1 audit log
    const r2 = ((await harness.callApi('/api/access-requests', {
      method: 'POST',
      token: 'tok-sv2',
      body: { displayName: 'SV 2', requestedClassId: classAId },
    })).json.request as { id: string }).id;

    const [rej1, rej2] = await Promise.all([
      harness.callApi(`/api/teacher/access-requests/${r2}/reject`, {
        method: 'POST',
        token: 'tok-teacher-a',
        body: {},
      }),
      harness.callApi(`/api/teacher/access-requests/${r2}/reject`, {
        method: 'POST',
        token: 'tok-teacher-a',
        body: {},
      }),
    ]);
    assert.deepEqual([rej1.status, rej2.status].sort((a, b) => a - b), [200, 409]);

    const auditRej2 = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM audit_logs WHERE target_id = ?1 AND action = 'ACCESS_REQUEST_REJECTED'`)
      .bind(r2)
      .first<{ cnt: number }>();
    assert.equal(Number(auditRej2?.cnt), 1);

    // 3. Concurrent APPROVE vs REJECT -> exactly one winner, deterministic state & exact single audit
    const r3 = ((await harness.callApi('/api/access-requests', {
      method: 'POST',
      token: 'tok-sv3',
      body: { displayName: 'SV 3', requestedClassId: classAId },
    })).json.request as { id: string }).id;

    const [raceApp, raceRej] = await Promise.all([
      harness.callApi(`/api/teacher/access-requests/${r3}/approve`, {
        method: 'POST',
        token: 'tok-teacher-a',
        body: { classId: classAId },
      }),
      harness.callApi(`/api/teacher/access-requests/${r3}/reject`, {
        method: 'POST',
        token: 'tok-teacher-a',
        body: {},
      }),
    ]);
    assert.deepEqual([raceApp.status, raceRej.status].sort((a, b) => a - b), [200, 409]);

    const r3Row = await harness.db
      .prepare(`SELECT status FROM access_requests WHERE id = ?1`)
      .bind(r3)
      .first<{ status: string }>();
    const r3Audits = await harness.db
      .prepare(`SELECT action FROM audit_logs WHERE target_id = ?1`)
      .bind(r3)
      .all<{ action: string }>();
    const sv3Allow = await harness.db
      .prepare(`SELECT status FROM email_allowlist WHERE email = 'sv3@tdy.local'`)
      .first<{ status: string }>();

    assert.equal(r3Audits.results?.length, 1);
    if (raceApp.status === 200) {
      assert.equal(r3Row?.status, 'approved');
      assert.equal(r3Audits.results?.[0].action, 'ACCESS_REQUEST_APPROVED');
      assert.equal(sv3Allow?.status, 'active');
    } else {
      assert.equal(r3Row?.status, 'rejected');
      assert.equal(r3Audits.results?.[0].action, 'ACCESS_REQUEST_REJECTED');
      assert.equal(sv3Allow, null);
    }

    // 4. Teacher A tries approving Class B request using overrideClassId = Class A -> 403 + 0 DB writes
    const r4 = ((await harness.callApi('/api/access-requests', {
      method: 'POST',
      token: 'tok-sv4',
      body: { displayName: 'SV 4', requestedClassId: classBId },
    })).json.request as { id: string }).id;

    const bypassRes = await harness.callApi(`/api/teacher/access-requests/${r4}/approve`, {
      method: 'POST',
      token: 'tok-teacher-a',
      body: { classId: classAId },
    });
    assert.equal(bypassRes.status, 403);

    const r4Row = await harness.db
      .prepare(`SELECT status, requested_class_id FROM access_requests WHERE id = ?1`)
      .bind(r4)
      .first<{ status: string; requested_class_id: string }>();
    const r4Audits = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM audit_logs WHERE target_id = ?1`)
      .bind(r4)
      .first<{ cnt: number }>();
    const sv4Allow = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM email_allowlist WHERE email = 'sv4@tdy.local'`)
      .first<{ cnt: number }>();
    assert.equal(r4Row?.status, 'pending');
    assert.equal(r4Row?.requested_class_id, classBId);
    assert.equal(Number(r4Audits?.cnt), 0);
    assert.equal(Number(sv4Allow?.cnt), 0);

    // 5. Assign Teacher A as manager of Class B as well -> overrideClassId B -> A succeeds with transfer metadata
    await harness.db
      .prepare(`UPDATE classes SET owner_teacher_id = ?2 WHERE id = ?1`)
      .bind(classBId, teacherAUserId)
      .run();

    const legitTransfer = await harness.callApi(`/api/teacher/access-requests/${r4}/approve`, {
      method: 'POST',
      token: 'tok-teacher-a',
      body: { classId: classAId },
    });
    assert.equal(legitTransfer.status, 200);
    assert.equal((legitTransfer.json.entry as { classId: string }).classId, classAId);

    const transferAudit = await harness.db
      .prepare(`SELECT metadata_json FROM audit_logs WHERE target_id = ?1 AND action = 'ACCESS_REQUEST_APPROVED'`)
      .bind(r4)
      .first<{ metadata_json: string }>();
    const parsedMeta = JSON.parse(transferAudit?.metadata_json ?? '{}') as Record<string, unknown>;
    assert.equal(parsedMeta.requestedClassId, classBId);
    assert.equal(parsedMeta.classId, classAId);
    assert.equal(parsedMeta.transferred, true);
  } finally {
    await harness.dispose();
  }
});

// ============================================================================
// L2. ATTEMPT FINALIZATION LEASE LOCK, INTERLEAVING & CRASH RECOVERY
// ============================================================================
test('L2: Attempt finalization lease lock, preflight/submit interleaving for save & flag, crash recovery & concurrent submit convergence', async () => {
  const harness = await createHardeningHarness();
  try {
    const { classAId, topicAId } = await seedOwnerAndClasses(harness);
    await seedPublishedQuestionsForTopic(harness, 'tok-teacher-a', topicAId);

    harness.tokens.set('tok-sv1', makeIdentity('uid-sv1', 'sv1@tdy.local'));
    await harness.callApi('/api/teacher/allowlist', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: { email: 'sv1@tdy.local', displayName: 'SV 1', classId: classAId },
    });
    await harness.callApi('/api/auth/initialize', { method: 'POST', token: 'tok-sv1', body: {} });

    const sv1Principal: VerifiedPrincipal = await authenticatePrincipal(
      new Request('https://quiz.tdy.io.vn/api/attempts/start', {
        headers: { authorization: 'Bearer tok-sv1' },
      }),
      harness.db,
      harness.verifier,
    );

    // Attempt #1: Test save/flag preflight-vs-submit interleaving + dual concurrent submits
    const start1 = await harness.callApi('/api/attempts/start', {
      method: 'POST',
      token: 'tok-sv1',
      body: { topicId: topicAId },
    });
    assert.equal(start1.status, 201);
    const attempt1Id = (start1.json.attempt as { id: string }).id;
    const qs1 = start1.json.questions as Array<{ id: string }>;

    // Pre-submit valid autosave on Q0 ('A', rev 2) and Q1 ('A', rev 1) with stale rev 1 rejected cleanly
    const saveQ0Rev2 = await harness.callApi(`/api/attempts/${attempt1Id}/responses`, {
      method: 'PUT',
      token: 'tok-sv1',
      body: { questionId: qs1[0].id, selectedOptionId: 'A', clientRevision: 2 },
    });
    assert.equal(saveQ0Rev2.status, 200);
    assert.equal(saveQ0Rev2.json.applied, true);

    const staleQ0Rev1 = await harness.callApi(`/api/attempts/${attempt1Id}/responses`, {
      method: 'PUT',
      token: 'tok-sv1',
      body: { questionId: qs1[0].id, selectedOptionId: 'B', clientRevision: 1 },
    });
    assert.equal(staleQ0Rev1.status, 200);
    assert.equal(staleQ0Rev1.json.applied, false);
    assert.equal(staleQ0Rev1.json.stale, true);

    // Flag preflight passes BEFORE submit lock, submit executes mid-flight inside hook, SQL gate blocks flag!
    await assert.rejects(
      () =>
        toggleAttemptQuestionFlag(harness.db, sv1Principal, attempt1Id, qs1[2].id, {
          beforeMutationHook: async () => {
            await harness.db
              .prepare(
                `UPDATE attempts
                 SET submission_started_at = '2026-12-05T01:00:00Z',
                     submission_lease_token = 'lease-flag-test',
                     submission_lease_expires_at = '2099-01-01T00:00:00Z'
                 WHERE id = ?1`,
              )
              .bind(attempt1Id)
              .run();
          },
        }),
      (err: unknown) =>
        err instanceof ApiHttpError &&
        err.status === 409 &&
        err.code === 'ATTEMPT_NOT_IN_PROGRESS',
    );

    // Verify flag remained 0 and reset lease for next save interleaving test
    const flagRow = await harness.db
      .prepare(`SELECT is_flagged FROM attempt_items WHERE attempt_id = ?1 AND question_id = ?2`)
      .bind(attempt1Id, qs1[2].id)
      .first<{ is_flagged: number }>();
    assert.equal(flagRow?.is_flagged, 0);

    await harness.db
      .prepare(
        `UPDATE attempts
         SET submission_started_at = NULL,
             submission_lease_token = NULL,
             submission_lease_expires_at = NULL
         WHERE id = ?1`,
      )
      .bind(attempt1Id)
      .run();

    // Save preflight passes BEFORE submit, full submit completes mid-flight inside hook -> SQL gate blocks save (409)!
    await assert.rejects(
      () =>
        saveAttemptResponseMonotonic(
          harness.db,
          sv1Principal,
          {
            attemptId: attempt1Id,
            questionId: qs1[1].id,
            selectedOptionId: 'A',
            clientRevision: 1,
          },
          {
            beforeMutationHook: async () => {
              const midSubmit = await harness.callApi(`/api/attempts/${attempt1Id}/submit`, {
                method: 'POST',
                token: 'tok-sv1',
              });
              assert.equal(midSubmit.status, 200);
            },
          },
        ),
      (err: unknown) =>
        err instanceof ApiHttpError &&
        err.status === 409 &&
        err.code === 'ATTEMPT_NOT_IN_PROGRESS',
    );

    // Verify zero writes occurred for qs1[1] and result graded ONLY qs1[0] (correctCount === 1)
    const lateRespRow = await harness.db
      .prepare(`SELECT * FROM attempt_responses WHERE attempt_id = ?1 AND question_id = ?2`)
      .bind(attempt1Id, qs1[1].id)
      .first();
    assert.equal(lateRespRow, null);

    const postSubmitFlag = await harness.callApi(`/api/attempts/${attempt1Id}/flags/${qs1[0].id}`, {
      method: 'POST',
      token: 'tok-sv1',
    });
    assert.equal(postSubmitFlag.status, 409);

    const resAfterSubmit = await harness.callApi(`/api/attempts/${attempt1Id}/result`, {
      token: 'tok-sv1',
    });
    assert.equal(resAfterSubmit.status, 200);
    assert.equal(resAfterSubmit.json.correctCount, 1);

    // Attempt #2: 30s Lease TTL verification (unexpired block, exact 30s expiry reclaim, stale worker rejection, crash recovery & concurrent submit convergence)
    assert.equal(DEFAULT_SUBMISSION_LEASE_TTL_MS, 30_000);

    const start2 = await harness.callApi('/api/attempts/start', {
      method: 'POST',
      token: 'tok-sv1',
      body: { topicId: topicAId, forceNew: true },
    });
    assert.equal(start2.status, 201);
    const attempt2Id = (start2.json.attempt as { id: string }).id;
    const qs2 = start2.json.questions as Array<{ id: string }>;

    await harness.callApi(`/api/attempts/${attempt2Id}/responses`, {
      method: 'PUT',
      token: 'tok-sv1',
      body: { questionId: qs2[0].id, selectedOptionId: 'A', clientRevision: 1 },
    });
    await harness.callApi(`/api/attempts/${attempt2Id}/responses`, {
      method: 'PUT',
      token: 'tok-sv1',
      body: { questionId: qs2[1].id, selectedOptionId: 'A', clientRevision: 1 },
    });

    const t0 = Date.parse('2026-12-05T10:00:00.000Z');

    // Simulate Worker crash right after acquiring lease at t0 (expires at t0 + 30_000ms)
    await assert.rejects(
      () =>
        submitPracticeAttemptWithOptions(harness.db, sv1Principal, attempt2Id, {
          failAfterLeaseAcquire: true,
          nowMs: () => t0,
        }),
      /SIMULATED_FINALIZATION_CRASH_AFTER_LEASE/,
    );

    // 1. While lease is unexpired (t0 + 29_999ms): second submit MUST NOT claim lease (409 ATTEMPT_FINALIZING + Retry-After)
    await assert.rejects(
      () =>
        submitPracticeAttemptWithOptions(harness.db, sv1Principal, attempt2Id, {
          maxWaitPolls: 0,
          nowMs: () => t0 + DEFAULT_SUBMISSION_LEASE_TTL_MS - 1,
        }),
      (err: unknown) =>
        err instanceof ApiHttpError &&
        err.status === 409 &&
        err.code === 'ATTEMPT_FINALIZING' &&
        err.headers?.['retry-after'] === '3' &&
        (err.details as Record<string, unknown> | undefined)?.leaseTtlSeconds === 30,
    );

    // 2. While lease is active (and after crash before reclaim), both autosave and flag remain blocked (409)
    const blockedSaveDuringLease = await harness.callApi(`/api/attempts/${attempt2Id}/responses`, {
      method: 'PUT',
      token: 'tok-sv1',
      body: { questionId: qs2[2].id, selectedOptionId: 'A', clientRevision: 1 },
    });
    assert.equal(blockedSaveDuringLease.status, 409);

    const blockedFlagDuringLease = await harness.callApi(
      `/api/attempts/${attempt2Id}/flags/${qs2[2].id}`,
      {
        method: 'POST',
        token: 'tok-sv1',
      },
    );
    assert.equal(blockedFlagDuringLease.status, 409);

    // 3. After exact 30_000ms expiry: two simultaneous retry submits reclaim and converge to 1 identical result
    const tExpired = t0 + DEFAULT_SUBMISSION_LEASE_TTL_MS;
    const [subA, subB] = await Promise.all([
      submitPracticeAttemptWithOptions(harness.db, sv1Principal, attempt2Id, {
        nowMs: () => tExpired,
      }),
      submitPracticeAttemptWithOptions(harness.db, sv1Principal, attempt2Id, {
        nowMs: () => tExpired,
      }),
    ]);
    assert.equal(subA.correctCount, 2);
    assert.equal(subB.correctCount, 2);
    assert.equal(subA.scorePercent, subB.scorePercent);
    assert.equal(subA.submittedAt, subB.submittedAt);

    // 4. Repeated idempotent submit returns exact same result and only 1 attempt_results row exists
    const repeatSubmit = await harness.callApi(`/api/attempts/${attempt2Id}/submit`, {
      method: 'POST',
      token: 'tok-sv1',
    });
    assert.equal(repeatSubmit.status, 200);
    assert.equal(repeatSubmit.json.submittedAt, subA.submittedAt);
    assert.equal(repeatSubmit.json.scorePercent, subA.scorePercent);

    const resultsCount = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM attempt_results WHERE attempt_id = ?1`)
      .bind(attempt2Id)
      .first<{ cnt: number }>();
    assert.equal(Number(resultsCount?.cnt), 1);

    // Attempt #3: Stale worker MUST NOT finalize after its lease token is superseded by a newer reclaim
    const start3 = await harness.callApi('/api/attempts/start', {
      method: 'POST',
      token: 'tok-sv1',
      body: { topicId: topicAId, forceNew: true },
    });
    assert.equal(start3.status, 201);
    const attempt3Id = (start3.json.attempt as { id: string }).id;
    const qs3 = start3.json.questions as Array<{ id: string }>;

    await harness.callApi(`/api/attempts/${attempt3Id}/responses`, {
      method: 'PUT',
      token: 'tok-sv1',
      body: { questionId: qs3[0].id, selectedOptionId: 'A', clientRevision: 1 },
    });

    let staleWorkerToken = '';
    await assert.rejects(
      () =>
        submitPracticeAttemptWithOptions(harness.db, sv1Principal, attempt3Id, {
          nowMs: () => t0,
          beforeFinalizeHook: async (leaseToken) => {
            staleWorkerToken = leaseToken;
            // Worker B reclaims the expired lease at t0 + 30_000ms (holding active lease tokenB)
            await assert.rejects(
              () =>
                submitPracticeAttemptWithOptions(harness.db, sv1Principal, attempt3Id, {
                  nowMs: () => t0 + DEFAULT_SUBMISSION_LEASE_TTL_MS,
                  failAfterLeaseAcquire: true,
                }),
              /SIMULATED_FINALIZATION_CRASH_AFTER_LEASE/,
            );
          },
        }),
      (err: unknown) =>
        err instanceof ApiHttpError &&
        err.status === 409 &&
        err.code === 'ATTEMPT_FINALIZING' &&
        (err.details as Record<string, unknown> | undefined)?.reason === 'LEASE_TOKEN_SUPERSEDED',
    );
    assert.ok(staleWorkerToken.length > 0);

    // Verify stale worker wrote ZERO attempt_results and attempt3 is still in_progress under Worker B's token
    const attempt3StateAfterStale = await harness.db
      .prepare(`SELECT status, submission_lease_token FROM attempts WHERE id = ?1`)
      .bind(attempt3Id)
      .first<{ status: string; submission_lease_token: string | null }>();
    assert.equal(attempt3StateAfterStale?.status, 'in_progress');
    assert.notEqual(attempt3StateAfterStale?.submission_lease_token, staleWorkerToken);

    const attempt3ResultsBeforeRecovery = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM attempt_results WHERE attempt_id = ?1`)
      .bind(attempt3Id)
      .first<{ cnt: number }>();
    assert.equal(Number(attempt3ResultsBeforeRecovery?.cnt), 0);

    // Recovery worker after Worker B's lease expires finalizes cleanly and produces exactly 1 result
    const recovered3 = await submitPracticeAttemptWithOptions(harness.db, sv1Principal, attempt3Id, {
      nowMs: () => t0 + DEFAULT_SUBMISSION_LEASE_TTL_MS * 2,
    });
    assert.equal(recovered3.correctCount, 1);

    const attempt3ResultsAfterRecovery = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM attempt_results WHERE attempt_id = ?1`)
      .bind(attempt3Id)
      .first<{ cnt: number }>();
    assert.equal(Number(attempt3ResultsAfterRecovery?.cnt), 1);
  } finally {
    await harness.dispose();
  }
});

// ============================================================================
// L3. ALLOWLIST & MEMBERSHIP RECONCILIATION + GLOBAL BLOCK PROTECTION
// ============================================================================
test('L3: Allowlist remove/email-change/class-move reconciliation, multi-class state & global block non-bypass', async () => {
  const harness = await createHardeningHarness();
  try {
    const { classAId, classBId, teacherAUserId } = await seedOwnerAndClasses(harness);

    // Give Teacher A ownership of both classes to test cross-class allowlist operations smoothly
    await harness.db
      .prepare(`UPDATE classes SET owner_teacher_id = ?2 WHERE id = ?1`)
      .bind(classBId, teacherAUserId)
      .run();

    harness.tokens.set('tok-sv1', makeIdentity('uid-sv1', 'sv1@tdy.local'));
    harness.tokens.set('tok-sv2', makeIdentity('uid-sv2', 'sv2@tdy.local'));

    // Enroll sv1 in Class A & initialize
    const allowA = await harness.callApi('/api/teacher/allowlist', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: { email: 'sv1@tdy.local', displayName: 'SV 1', classId: classAId },
    });
    assert.equal(allowA.status, 201);
    const allowAId = (allowA.json.entry as { id: string }).id;

    const initSv1 = await harness.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-sv1',
      body: {},
    });
    const sv1UserId = (initSv1.json.user as { id: string }).id;
    assert.deepEqual((initSv1.json.user as { classIds: string[] }).classIds, [classAId]);

    // Enroll sv1 in Class B too -> multi-class student
    const allowB = await harness.callApi('/api/teacher/allowlist', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: { email: 'sv1@tdy.local', displayName: 'SV 1', classId: classBId },
    });
    assert.equal(allowB.status, 201);
    const allowBId = (allowB.json.entry as { id: string }).id;

    // 1. Block Class A while Class B remains active -> account stays active for Class B
    await harness.callApi(`/api/teacher/allowlist/${allowAId}`, {
      method: 'PATCH',
      token: 'tok-teacher-a',
      body: { status: 'blocked' },
    });
    const sv1CatalogWithB = await harness.callApi('/api/catalog', { token: 'tok-sv1' });
    assert.equal(sv1CatalogWithB.status, 200);
    assert.deepEqual(
      (sv1CatalogWithB.json.courses as Array<{ code: string }>).map((c) => c.code),
      ['CRSB'],
    );

    // 2. Block final active Class B -> block_scope = 'allowlist', account blocked
    await harness.callApi(`/api/teacher/allowlist/${allowBId}`, {
      method: 'PATCH',
      token: 'tok-teacher-a',
      body: { status: 'blocked' },
    });
    const blockedState = await harness.db
      .prepare(`SELECT account_status, block_scope FROM app_users WHERE id = ?1`)
      .bind(sv1UserId)
      .first<{ account_status: string; block_scope: string }>();
    assert.equal(blockedState?.account_status, 'blocked');
    assert.equal(blockedState?.block_scope, 'allowlist');

    // 3. Unblock Class B allowlist reactivates allowlist-scoped block; Owner global block CANNOT be bypassed by allowlist unblock!
    await harness.callApi(`/api/teacher/allowlist/${allowBId}`, {
      method: 'PATCH',
      token: 'tok-teacher-a',
      body: { status: 'active' },
    });
    assert.equal((await harness.callApi('/api/catalog', { token: 'tok-sv1' })).status, 200);

    // Owner globally blocks sv1 -> block_scope = 'global'
    const globalBlockRes = await harness.callApi(`/api/owner/users/${sv1UserId}/block`, {
      method: 'POST',
      token: 'tok-owner',
      body: { blocked: true },
    });
    assert.equal(globalBlockRes.status, 200);

    // Teacher toggles allowlist entry to active -> MUST NOT override global block
    await harness.callApi(`/api/teacher/allowlist/${allowAId}`, {
      method: 'PATCH',
      token: 'tok-teacher-a',
      body: { status: 'active' },
    });
    const stillGloballyBlocked = await harness.callApi('/api/catalog', { token: 'tok-sv1' });
    assert.equal(stillGloballyBlocked.status, 403);

    // Owner explicitly unblocks sv1 -> active again
    await harness.callApi(`/api/owner/users/${sv1UserId}/block`, {
      method: 'POST',
      token: 'tok-owner',
      body: { blocked: false },
    });
    assert.equal((await harness.callApi('/api/catalog', { token: 'tok-sv1' })).status, 200);

    // 4. Move allowlist entry A -> B for sv2: old class suspended, new class active (no duplicate membership)
    const sv2Allow = await harness.callApi('/api/teacher/allowlist', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: { email: 'sv2@tdy.local', displayName: 'SV 2', classId: classAId },
    });
    const sv2AllowId = (sv2Allow.json.entry as { id: string }).id;
    const initSv2 = await harness.callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'tok-sv2',
      body: {},
    });
    const sv2UserId = (initSv2.json.user as { id: string }).id;

    await harness.callApi(`/api/teacher/allowlist/${sv2AllowId}`, {
      method: 'PATCH',
      token: 'tok-teacher-a',
      body: { classId: classBId },
    });
    const sv2Memberships = await harness.db
      .prepare(`SELECT class_id, membership_status FROM class_memberships WHERE user_id = ?1`)
      .bind(sv2UserId)
      .all<{ class_id: string; membership_status: string }>();
    const mapSv2 = new Map(sv2Memberships.results?.map((m) => [m.class_id, m.membership_status]));
    assert.equal(mapSv2.get(classAId), 'suspended');
    assert.equal(mapSv2.get(classBId), 'active');

    // 5. Update email sv2@tdy.local -> sv1@tdy.local reconciles old membership to suspended WITHOUT stealing UID
    await harness.callApi(`/api/teacher/allowlist/${sv2AllowId}`, {
      method: 'PATCH',
      token: 'tok-teacher-a',
      body: { email: 'sv2.alt@tdy.local' },
    });
    const sv2MemAfterEmail = await harness.db
      .prepare(`SELECT membership_status FROM class_memberships WHERE user_id = ?1 AND class_id = ?2`)
      .bind(sv2UserId, classBId)
      .first<{ membership_status: string }>();
    assert.equal(sv2MemAfterEmail?.membership_status, 'suspended');

    // 6. Remove allowlist suspends membership instead of deleting history
    await harness.callApi(`/api/teacher/allowlist/${allowBId}`, {
      method: 'DELETE',
      token: 'tok-teacher-a',
    });
    const sv1MemBAfterDelete = await harness.db
      .prepare(`SELECT membership_status FROM class_memberships WHERE user_id = ?1 AND class_id = ?2`)
      .bind(sv1UserId, classBId)
      .first<{ membership_status: string }>();
    assert.equal(sv1MemBAfterDelete?.membership_status, 'suspended');
  } finally {
    await harness.dispose();
  }
});

// ============================================================================
// L4. FIREBASE IDENTITY LINKING INTEGRITY
// ============================================================================
test('L4: Identity linking integrity (UID/email conflicts, concurrent first init, corrupted identity row & principal match)', async () => {
  const harness = await createHardeningHarness();
  try {
    await seedOwnerAndClasses(harness);
    const nowIso = '2026-12-05T00:00:00.000Z';

    // 1. Concurrent first-time initialization for same new UID/email converges cleanly to 1 user & 1 identity
    const sameNormalizedIdentity = {
      firebaseUid: 'uid-race-new',
      normalizedEmail: 'racenew@tdy.local',
      emailVerified: true as const,
      authTime: 1_700_001_000,
    };
    const sameVerifiedToken = makeIdentity('uid-race-new', 'racenew@tdy.local', 1_700_001_000);
    const [raceInit1, raceInit2] = await Promise.all([
      initializeAccountSession(harness.db, {
        identity: sameNormalizedIdentity,
        displayName: 'Race New',
      }),
      initializeAccountSession(harness.db, {
        identity: sameNormalizedIdentity,
        displayName: 'Race New',
      }),
    ]);
    assert.equal(raceInit1.status, 'unregistered');
    assert.equal(raceInit2.status, 'unregistered');

    const raceUsers = await harness.db
      .prepare(`SELECT id FROM app_users WHERE email = 'racenew@tdy.local'`)
      .all<{ id: string }>();
    const raceIdentities = await harness.db
      .prepare(`SELECT user_id FROM user_identities WHERE firebase_uid = 'uid-race-new'`)
      .all<{ user_id: string }>();
    assert.equal(raceUsers.results?.length, 1);
    assert.equal(raceIdentities.results?.length, 1);
    assert.equal(raceIdentities.results?.[0].user_id, raceUsers.results?.[0].id);

    // Authenticate principal resolves exact same userId
    harness.tokens.set('tok-race-new', sameVerifiedToken);
    const principal = await authenticatePrincipal(
      new Request('https://quiz.tdy.io.vn/api/access-requests/me', {
        headers: { authorization: 'Bearer tok-race-new' },
      }),
      harness.db,
      harness.verifier,
      { allowPending: true },
    );
    assert.equal(principal.userId, raceUsers.results?.[0].id);

    // 2. Different UID claiming same email fails closed with 409 EMAIL_CONFLICT
    await assert.rejects(
      () =>
        initializeAccountSession(harness.db, {
          identity: {
            firebaseUid: 'uid-attacker-other',
            normalizedEmail: 'racenew@tdy.local',
            emailVerified: true as const,
            authTime: 1_700_001_000,
          },
        }),
      (err: unknown) => err instanceof ApiHttpError && err.status === 409 && err.code === 'EMAIL_CONFLICT',
    );

    // 3. UID claiming email of a pre-provisioned user fails closed with 409 EMAIL_CONFLICT
    await harness.db
      .prepare(
        `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
         VALUES ('usr-preprov', 'preprov@tdy.local', 'Preprov', 'student', 'active', ?1, ?1)`,
      )
      .bind(nowIso)
      .run();

    // uid-race-new is ALREADY linked to racenew@tdy.local, cannot silently attach to preprov@tdy.local!
    await assert.rejects(
      () =>
        initializeAccountSession(harness.db, {
          identity: {
            firebaseUid: 'uid-race-new',
            normalizedEmail: 'preprov@tdy.local',
            emailVerified: true as const,
            authTime: 1_700_001_000,
          },
        }),
      (err: unknown) => err instanceof ApiHttpError && err.status === 409 && err.code === 'EMAIL_CONFLICT',
    );

    // 4. Corrupted user_identities row (provider_email mismatches both stored profile and token) fails closed 409 IDENTITY_CONFLICT in both initialize and middleware
    await harness.db
      .prepare(`UPDATE user_identities SET provider_email = 'rogue-third-email@tdy.local' WHERE firebase_uid = 'uid-race-new'`)
      .run();

    await assert.rejects(
      () => initializeAccountSession(harness.db, { identity: sameNormalizedIdentity }),
      (err: unknown) => err instanceof ApiHttpError && err.status === 409 && err.code === 'IDENTITY_CONFLICT',
    );
    await assert.rejects(
      () =>
        authenticatePrincipal(
          new Request('https://quiz.tdy.io.vn/api/catalog', {
            headers: { authorization: 'Bearer tok-race-new' },
          }),
          harness.db,
          harness.verifier,
        ),
      (err: unknown) => err instanceof ApiHttpError && err.status === 409 && err.code === 'IDENTITY_CONFLICT',
    );
  } finally {
    await harness.dispose();
  }
});

// ============================================================================
// L5. SERVER-CONTROLLED GRADING POLICY
// ============================================================================
test('L5: Server grading policy rejects passThresholdPercent override & invalid configs, and freezes topic threshold', async () => {
  const harness = await createHardeningHarness();
  try {
    const { classAId, topicAId } = await seedOwnerAndClasses(harness);
    await seedPublishedQuestionsForTopic(harness, 'tok-teacher-a', topicAId);

    harness.tokens.set('tok-sv1', makeIdentity('uid-sv1', 'sv1@tdy.local'));
    await harness.callApi('/api/teacher/allowlist', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: { email: 'sv1@tdy.local', displayName: 'SV 1', classId: classAId },
    });
    await harness.callApi('/api/auth/initialize', { method: 'POST', token: 'tok-sv1', body: {} });

    // 1. Client passThresholdPercent: 1 is strictly rejected (400 VALIDATION_ERROR)
    const badThreshold = await harness.callApi('/api/attempts/start', {
      method: 'POST',
      token: 'tok-sv1',
      body: {
        topicId: topicAId,
        config: {
          questionCount: 5,
          ratios: { easy: 40, medium: 40, hard: 20 },
          passThresholdPercent: 1,
        },
      },
    });
    assert.equal(badThreshold.status, 400);
    assert.equal((badThreshold.json.error as { code: string }).code, 'VALIDATION_ERROR');

    // 2. Malicious ratios (sum != 100 or float) or invalid questionCount rejected with 400
    const badRatios = await harness.callApi('/api/attempts/start', {
      method: 'POST',
      token: 'tok-sv1',
      body: {
        topicId: topicAId,
        config: { questionCount: 5, ratios: { easy: 50, medium: 30, hard: 10 } },
      },
    });
    assert.equal(badRatios.status, 400);

    const floatCount = await harness.callApi('/api/attempts/start', {
      method: 'POST',
      token: 'tok-sv1',
      body: {
        topicId: topicAId,
        config: { questionCount: 3.5, ratios: { easy: 40, medium: 40, hard: 20 } },
      },
    });
    assert.equal(floatCount.status, 400);

    // 3. Valid start inherits topic's defaultPassThresholdPercent (75%) and survives later topic edit
    const startRes = await harness.callApi('/api/attempts/start', {
      method: 'POST',
      token: 'tok-sv1',
      body: { topicId: topicAId },
    });
    assert.equal(startRes.status, 201);
    const attempt = startRes.json.attempt as {
      id: string;
      config: { passThresholdPercent: number };
    };
    assert.equal(attempt.config.passThresholdPercent, 75);

    // Answer 3/5 correctly = 60% (< 75% => FAIL)
    const qs = startRes.json.questions as Array<{ id: string }>;
    for (let i = 0; i < 3; i += 1) {
      await harness.callApi(`/api/attempts/${attempt.id}/responses`, {
        method: 'PUT',
        token: 'tok-sv1',
        body: { questionId: qs[i].id, selectedOptionId: 'A', clientRevision: 1 },
      });
    }

    // Mutate topic default_pass_threshold_percent down to 50 AFTER start
    await harness.db
      .prepare(`UPDATE topics SET default_pass_threshold_percent = 50 WHERE id = ?1`)
      .bind(topicAId)
      .run();

    const submitRes = await harness.callApi(`/api/attempts/${attempt.id}/submit`, {
      method: 'POST',
      token: 'tok-sv1',
    });
    assert.equal(submitRes.status, 200);
    assert.equal(submitRes.json.scorePercent, 60);
    assert.equal(submitRes.json.passThresholdPercent, 75);
    assert.equal(submitRes.json.passed, false);
  } finally {
    await harness.dispose();
  }
});

// ============================================================================
// L6. WORKSTREAM H — SCOPED TEACHER QUESTION BANK ISOLATION
// ============================================================================
test('L6: Scoped Teacher Question Bank (Option B) isolates Teacher A from Teacher B topics & questions', async () => {
  const harness = await createHardeningHarness();
  try {
    const { topicAId, topicBId } = await seedOwnerAndClasses(harness);
    await seedPublishedQuestionsForTopic(harness, 'tok-teacher-a', topicAId);
    await seedPublishedQuestionsForTopic(harness, 'tok-teacher-b', topicBId);

    // Teacher A list sees ONLY Course A questions
    const listA = await harness.callApi('/api/teacher/questions', { token: 'tok-teacher-a' });
    assert.equal(listA.status, 200);
    const qListA = listA.json.questions as Array<{ id: string; topicId: string }>;
    assert.equal(qListA.length, 5);
    assert.equal(qListA.every((q) => q.topicId === topicAId), true);

    const listB = await harness.callApi('/api/teacher/questions', { token: 'tok-teacher-b' });
    assert.equal(listB.status, 200);
    const qListB = listB.json.questions as Array<{ id: string; topicId: string }>;
    assert.equal(qListB.length, 5);
    const qBId = qListB[0].id;

    // Cross-teacher GET, CREATE, PATCH, PUBLISH, ARCHIVE, PREVIEW, COMMIT all return 403 FORBIDDEN
    assert.equal(
      (await harness.callApi(`/api/teacher/questions/${qBId}`, { token: 'tok-teacher-a' })).status,
      403,
    );
    assert.equal(
      (
        await harness.callApi('/api/teacher/questions', {
          method: 'POST',
          token: 'tok-teacher-a',
          body: {
            topicId: topicBId,
            difficulty: 'easy',
            stem: 'Cross teacher create?',
            options: [
              { id: 'A', text: 'A' },
              { id: 'B', text: 'B' },
              { id: 'C', text: 'C' },
              { id: 'D', text: 'D' },
            ],
            correctOptionId: 'A',
            explanation: 'Exp',
          },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await harness.callApi(`/api/teacher/questions/${qBId}`, {
          method: 'PATCH',
          token: 'tok-teacher-a',
          body: { stem: 'Tampered stem' },
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await harness.callApi(`/api/teacher/questions/${qBId}/publish`, {
          method: 'POST',
          token: 'tok-teacher-a',
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await harness.callApi(`/api/teacher/questions/${qBId}/archive`, {
          method: 'POST',
          token: 'tok-teacher-a',
        })
      ).status,
      403,
    );
    assert.equal(
      (
        await harness.callApi('/api/teacher/questions/import/preview', {
          method: 'POST',
          token: 'tok-teacher-a',
          body: {
            format: 'csv',
            defaultTopicId: topicBId,
            content:
              'external_code,topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status\n' +
              `QX,${topicBId},easy,"Cross preview?",A,B,C,D,A,Exp,published`,
          },
        })
      ).status,
      403,
    );

    // Owner has full cross-course question access (10 total)
    const ownerList = await harness.callApi('/api/teacher/questions', { token: 'tok-owner' });
    assert.equal(ownerList.status, 200);
    assert.equal((ownerList.json.questions as unknown[]).length, 10);
  } finally {
    await harness.dispose();
  }
});

// ============================================================================
// L7. IMPORT BATCH BUDGET, 500-QUESTION CHUNKED IMPORT, IDEMPOTENCY & PARTIAL RECEIPT
// ============================================================================
test('L7: Import max 40/request enforcement, 500-row chunked flow, retry idempotency & partial failure receipt', async () => {
  const harness = await createHardeningHarness();
  try {
    const { topicAId } = await seedOwnerAndClasses(harness);

    const header =
      'external_code,topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status';
    const makeRow = (n: number) =>
      `Q500-${n},${topicAId},easy,"Câu hỏi import 500 số ${n}?",A,B,C,D,A,"Giải thích ${n}",published`;

    // 1. Over-budget request (41 rows in single POST) rejected with 400 VALIDATION_ERROR
    const rows41 = [header, ...Array.from({ length: 41 }, (_, i) => makeRow(i + 1))].join('\n');
    const overBudgetRes = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: { format: 'csv', content: rows41, defaultTopicId: topicAId },
    });
    assert.equal(overBudgetRes.status, 400);

    // 2. 500-question chunked commit across 13 requests sharing idempotencyKey
    const idempotencyKey = `job-${crypto.randomUUID()}`;
    const totalChunks = 13; // 12*40 + 20 = 500
    let lastResult: Record<string, unknown> = {};

    for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
      const start = chunkIndex * 40 + 1;
      const end = Math.min(500, start + 39);
      const chunkRows = [header];
      for (let n = start; n <= end; n += 1) {
        chunkRows.push(makeRow(n));
      }
      const res = await harness.callApi('/api/teacher/questions/import/commit', {
        method: 'POST',
        token: 'tok-teacher-a',
        body: {
          format: 'csv',
          content: chunkRows.join('\n'),
          defaultTopicId: topicAId,
          idempotencyKey,
          chunkIndex,
          totalChunks,
          totalRows: 500,
        },
      });
      assert.equal(res.status, 201);
      lastResult = res.json;
    }

    assert.equal(lastResult.status, 'completed');
    assert.equal(lastResult.importedCount, 500);

    // Retry chunk 0 with same idempotencyKey -> deduplicated: true and ZERO duplicate questions
    const chunk0RetryRows = [header, ...Array.from({ length: 40 }, (_, i) => makeRow(i + 1))].join('\n');
    const retryRes = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: chunk0RetryRows,
        defaultTopicId: topicAId,
        idempotencyKey,
        chunkIndex: 0,
        totalChunks,
        totalRows: 500,
      },
    });
    assert.equal(retryRes.status, 201);
    assert.equal(retryRes.json.deduplicated, true);
    assert.equal(retryRes.json.chunkImportedCount, 0);

    const qCount = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM questions WHERE topic_id = ?1`)
      .bind(topicAId)
      .first<{ cnt: number }>();
    assert.equal(Number(qCount?.cnt), 500);

    const importAudits = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM audit_logs WHERE action = 'QUESTION_IMPORTED_CSV_JSON'`)
      .first<{ cnt: number }>();
    assert.equal(Number(importAudits?.cnt), 13);

    // 3. Simulated mid-chunk batch failure persists recoverable partial receipt & returns 409 CONFLICT
    const partialIdempKey = `partial-${crypto.randomUUID()}`;
    const failingRows = [header];
    for (let n = 1; n <= 12; n += 1) {
      // Force duplicate primary/external_code inside second sub-batch (rows 9..12) by duplicating external_code?
      // preview validates batch-level unique external_code, so we pre-insert external_code AFTER preview via custom trigger on 9th insert:
      failingRows.push(
        `QPART-${n},${topicAId},easy,"Partial câu ${n}?",A,B,C,D,A,"Exp",published`,
      );
    }

    // Add a temporary SQLite trigger to abort ONLY the second sub-batch when QPART-9 inserts
    await harness.db
      .prepare(
        `CREATE TRIGGER trg_test_abort_qpart9
         BEFORE INSERT ON questions
         WHEN NEW.external_code = 'QPART-9'
         BEGIN
           SELECT RAISE(ABORT, 'SIMULATED_D1_BATCH_FAILURE');
         END;`,
      )
      .run();

    const partialRes = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: failingRows.join('\n'),
        defaultTopicId: topicAId,
        idempotencyKey: partialIdempKey,
        chunkIndex: 0,
        totalChunks: 1,
        totalRows: 12,
      },
    });
    assert.equal(partialRes.status, 409);
    const errDetails = (partialRes.json.error as { details?: Record<string, unknown> }).details ?? {};
    assert.equal(errDetails.recoverable, true);
    assert.equal(errDetails.committedInRequest, 8);

    const partialJob = await harness.db
      .prepare(`SELECT status, imported_count FROM question_import_jobs WHERE idempotency_key = ?1`)
      .bind(partialIdempKey)
      .first<{ status: string; imported_count: number }>();
    assert.equal(partialJob?.status, 'partial');
    assert.equal(partialJob?.imported_count, 8);
  } finally {
    await harness.dispose();
  }
});

// ============================================================================
// L8. WORKSTREAM C — CHUNK CONTENT HASH IDEMPOTENCY, CONCURRENCY & PARTIAL RECOVERY
// ============================================================================
test('L8: Question Import chunk SHA-256 verification, payload mismatch 409, concurrency races, partial recovery (with/without external_code) & multi-chunk status', async () => {
  const harness = await createHardeningHarness();
  try {
    const { topicAId, topicBId } = await seedOwnerAndClasses(harness);

    const header =
      'external_code,topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status';
    const makeRow = (prefix: string, n: number, withExternalCode = true) =>
      `${withExternalCode ? `${prefix}-${n}` : ''},${topicAId},easy,"Stem ${prefix} #${n}?",A,B,C,D,A,"Exp ${prefix} ${n}",published`;

    // ------------------------------------------------------------------------
    // 1 & 2 & 3. Same (idempotencyKey, chunkIndex):
    //   - identical payload -> deduplicated: true, 0 duplicates, 0 extra audit
    //   - different payload -> 409 CONFLICT (CHUNK_PAYLOAD_MISMATCH), 0 writes
    //   - different chunkIndex -> commits cleanly with accurate totals
    // ------------------------------------------------------------------------
    const key1 = `idem-hash-${crypto.randomUUID()}`;
    const chunk0A = [header, makeRow('H1', 1), makeRow('H1', 2)].join('\n');
    const chunk0Different = [header, makeRow('H1-DIFF', 1), makeRow('H1-DIFF', 2)].join('\n');
    const chunk1A = [header, makeRow('H1', 3), makeRow('H1', 4)].join('\n');

    const c0First = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: chunk0A,
        defaultTopicId: topicAId,
        idempotencyKey: key1,
        chunkIndex: 0,
        totalChunks: 2,
        totalRows: 4,
      },
    });
    assert.equal(c0First.status, 201);
    assert.equal(c0First.json.deduplicated, false);
    assert.equal(c0First.json.chunkImportedCount, 2);
    assert.equal(c0First.json.importedCount, 2);
    assert.equal(c0First.json.status, 'in_progress');
    const job1Id = String(c0First.json.importJobId);

    const auditsAfterFirst = await harness.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM audit_logs WHERE json_extract(metadata_json, '$.importJobId') = ?1 AND action = 'QUESTION_IMPORTED_CSV_JSON'`,
      )
      .bind(job1Id)
      .first<{ cnt: number }>();
    assert.equal(Number(auditsAfterFirst?.cnt), 1);

    // Identical retry => deduplicated
    const c0RetrySame = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: chunk0A,
        defaultTopicId: topicAId,
        idempotencyKey: key1,
        chunkIndex: 0,
        totalChunks: 2,
        totalRows: 4,
      },
    });
    assert.equal(c0RetrySame.status, 201);
    assert.equal(c0RetrySame.json.deduplicated, true);
    assert.equal(c0RetrySame.json.chunkImportedCount, 0);
    assert.equal(c0RetrySame.json.importedCount, 2);

    // Different payload on same (idempotencyKey, chunkIndex=0) => 409 CHUNK_PAYLOAD_MISMATCH!
    const c0RetryDiff = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: chunk0Different,
        defaultTopicId: topicAId,
        idempotencyKey: key1,
        chunkIndex: 0,
        totalChunks: 2,
        totalRows: 4,
      },
    });
    assert.equal(c0RetryDiff.status, 409);
    const diffErr = c0RetryDiff.json.error as { code: string; details?: Record<string, unknown> };
    assert.equal(diffErr.code, 'CONFLICT');
    assert.equal(diffErr.details?.reason, 'CHUNK_PAYLOAD_MISMATCH');

    // Verify 0 extra questions, 0 job drift, 0 extra audit logs
    const qAfterMismatch = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM questions WHERE topic_id = ?1`)
      .bind(topicAId)
      .first<{ cnt: number }>();
    const auditsAfterMismatch = await harness.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM audit_logs WHERE json_extract(metadata_json, '$.importJobId') = ?1 AND action = 'QUESTION_IMPORTED_CSV_JSON'`,
      )
      .bind(job1Id)
      .first<{ cnt: number }>();
    assert.equal(Number(qAfterMismatch?.cnt), 2);
    assert.equal(Number(auditsAfterMismatch?.cnt), 1);

    // Different chunkIndex (chunk 1) commits cleanly & completes job
    const c1Commit = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: chunk1A,
        defaultTopicId: topicAId,
        idempotencyKey: key1,
        chunkIndex: 1,
        totalChunks: 2,
        totalRows: 4,
      },
    });
    assert.equal(c1Commit.status, 201);
    assert.equal(c1Commit.json.deduplicated, false);
    assert.equal(c1Commit.json.importedCount, 4);
    assert.equal(c1Commit.json.chunksCommitted, 2);
    assert.equal(c1Commit.json.status, 'completed');

    // Job-level parameter mismatch (format or totalChunks changed) => 409 JOB_PARAMS_MISMATCH
    const badTotalChunks = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: chunk1A,
        defaultTopicId: topicAId,
        idempotencyKey: key1,
        chunkIndex: 1,
        totalChunks: 3,
        totalRows: 4,
      },
    });
    assert.equal(badTotalChunks.status, 409);
    assert.equal(
      ((badTotalChunks.json.error as { details?: Record<string, unknown> }).details ?? {}).reason,
      'JOB_PARAMS_MISMATCH',
    );

    // Unauthorized cross-teacher topic still returns 403 FORBIDDEN
    const crossTeacherCommit = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: `${header}\nXB-1,${topicBId},easy,"Cross topic?",A,B,C,D,A,"Exp",published`,
        defaultTopicId: topicBId,
        idempotencyKey: `idem-forbid-${crypto.randomUUID()}`,
        chunkIndex: 0,
        totalChunks: 1,
      },
    });
    assert.equal(crossTeacherCommit.status, 403);

    // ------------------------------------------------------------------------
    // 4. Concurrent retries of SAME (idempotencyKey, chunkIndex) + SAME payload
    // ------------------------------------------------------------------------
    const keyRaceSame = `idem-race-same-${crypto.randomUUID()}`;
    const raceSameContent = [header, makeRow('RS', 1), makeRow('RS', 2), makeRow('RS', 3)].join('\n');
    const [raceSame1, raceSame2] = await Promise.all([
      harness.callApi('/api/teacher/questions/import/commit', {
        method: 'POST',
        token: 'tok-teacher-a',
        body: {
          format: 'csv',
          content: raceSameContent,
          defaultTopicId: topicAId,
          idempotencyKey: keyRaceSame,
          chunkIndex: 0,
          totalChunks: 1,
          totalRows: 3,
        },
      }),
      harness.callApi('/api/teacher/questions/import/commit', {
        method: 'POST',
        token: 'tok-teacher-a',
        body: {
          format: 'csv',
          content: raceSameContent,
          defaultTopicId: topicAId,
          idempotencyKey: keyRaceSame,
          chunkIndex: 0,
          totalChunks: 1,
          totalRows: 3,
        },
      }),
    ]);
    // Both may succeed (one committed, one deduplicated) OR loser may get recoverable 409 CHUNK_IN_PROGRESS
    assert.equal([201, 409].includes(raceSame1.status), true);
    assert.equal([201, 409].includes(raceSame2.status), true);
    assert.equal(raceSame1.status === 201 || raceSame2.status === 201, true);

    const raceSameJob = await harness.db
      .prepare(`SELECT id, status, imported_count FROM question_import_jobs WHERE idempotency_key = ?1`)
      .bind(keyRaceSame)
      .first<{ id: string; status: string; imported_count: number }>();
    assert.equal(raceSameJob?.status, 'completed');
    assert.equal(Number(raceSameJob?.imported_count), 3);

    const raceSameQs = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM questions WHERE external_code LIKE 'RS-%'`)
      .first<{ cnt: number }>();
    assert.equal(Number(raceSameQs?.cnt), 3);

    const raceSameAudits = await harness.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM audit_logs WHERE json_extract(metadata_json, '$.importJobId') = ?1 AND action = 'QUESTION_IMPORTED_CSV_JSON'`,
      )
      .bind(raceSameJob!.id)
      .first<{ cnt: number }>();
    assert.equal(Number(raceSameAudits?.cnt), 1);

    // ------------------------------------------------------------------------
    // 5. Concurrent requests on SAME idempotencyKey for DIFFERENT chunks (0 & 1)
    // ------------------------------------------------------------------------
    const keyRaceDiffChunks = `idem-race-chunks-${crypto.randomUUID()}`;
    const dc0 = [header, makeRow('DC0', 1), makeRow('DC0', 2)].join('\n');
    const dc1 = [header, makeRow('DC1', 1), makeRow('DC1', 2)].join('\n');
    const [dcRes0, dcRes1] = await Promise.all([
      harness.callApi('/api/teacher/questions/import/commit', {
        method: 'POST',
        token: 'tok-teacher-a',
        body: {
          format: 'csv',
          content: dc0,
          defaultTopicId: topicAId,
          idempotencyKey: keyRaceDiffChunks,
          chunkIndex: 0,
          totalChunks: 2,
          totalRows: 4,
        },
      }),
      harness.callApi('/api/teacher/questions/import/commit', {
        method: 'POST',
        token: 'tok-teacher-a',
        body: {
          format: 'csv',
          content: dc1,
          defaultTopicId: topicAId,
          idempotencyKey: keyRaceDiffChunks,
          chunkIndex: 1,
          totalChunks: 2,
          totalRows: 4,
        },
      }),
    ]);
    assert.equal(dcRes0.status, 201);
    assert.equal(dcRes1.status, 201);

    const dcJobs = await harness.db
      .prepare(`SELECT status, imported_count, chunks_committed FROM question_import_jobs WHERE idempotency_key = ?1`)
      .bind(keyRaceDiffChunks)
      .all<{ status: string; imported_count: number; chunks_committed: number }>();
    assert.equal(dcJobs.results?.length, 1);
    assert.equal(dcJobs.results?.[0].status, 'completed');
    assert.equal(Number(dcJobs.results?.[0].imported_count), 4);
    assert.equal(Number(dcJobs.results?.[0].chunks_committed), 2);

    // ------------------------------------------------------------------------
    // 6. Concurrent requests on SAME (idempotencyKey, chunkIndex) with DIFFERENT payloads
    // ------------------------------------------------------------------------
    const keyRaceMismatch = `idem-race-mismatch-${crypto.randomUUID()}`;
    const mmPayloadA = [header, makeRow('MMA', 1), makeRow('MMA', 2)].join('\n');
    const mmPayloadB = [header, makeRow('MMB', 1), makeRow('MMB', 2)].join('\n');
    const [mmResA, mmResB] = await Promise.all([
      harness.callApi('/api/teacher/questions/import/commit', {
        method: 'POST',
        token: 'tok-teacher-a',
        body: {
          format: 'csv',
          content: mmPayloadA,
          defaultTopicId: topicAId,
          idempotencyKey: keyRaceMismatch,
          chunkIndex: 0,
          totalChunks: 1,
          totalRows: 2,
        },
      }),
      harness.callApi('/api/teacher/questions/import/commit', {
        method: 'POST',
        token: 'tok-teacher-a',
        body: {
          format: 'csv',
          content: mmPayloadB,
          defaultTopicId: topicAId,
          idempotencyKey: keyRaceMismatch,
          chunkIndex: 0,
          totalChunks: 1,
          totalRows: 2,
        },
      }),
    ]);
    assert.deepEqual([mmResA.status, mmResB.status].sort((a, b) => a - b), [201, 409]);

    const mmCountA = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM questions WHERE external_code LIKE 'MMA-%'`)
      .first<{ cnt: number }>();
    const mmCountB = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM questions WHERE external_code LIKE 'MMB-%'`)
      .first<{ cnt: number }>();
    // Strictly one payload won, zero mixed rows
    assert.equal(Number(mmCountA?.cnt) + Number(mmCountB?.cnt), 2);
    assert.equal(Number(mmCountA?.cnt) === 2 || Number(mmCountB?.cnt) === 2, true);

    // ------------------------------------------------------------------------
    // 7a & 8. Mid-chunk partial failure (WITH external_code) ->
    //   - retry with DIFFERENT payload => 409 CHUNK_PAYLOAD_MISMATCH
    //   - drop trigger -> retry with SAME payload => recovers rows 9..12, 0 duplicates,
    //     skippedInvalidCount = 0, job completed, accurate audit logs
    //   - retry again => deduplicated: true
    // ------------------------------------------------------------------------
    const keyPartWithCode = `idem-part-code-${crypto.randomUUID()}`;
    const partCodeContent = [
      header,
      ...Array.from({ length: 12 }, (_, idx) => makeRow('PCODE', idx + 1, true)),
    ].join('\n');
    const partCodeDiffContent = [
      header,
      ...Array.from({ length: 12 }, (_, idx) => makeRow('PCODE-ALT', idx + 1, true)),
    ].join('\n');

    await harness.db
      .prepare(
        `CREATE TRIGGER trg_abort_pcode9
         BEFORE INSERT ON questions
         WHEN NEW.external_code = 'PCODE-9'
         BEGIN
           SELECT RAISE(ABORT, 'SIMULATED_MID_CHUNK_FAIL_PCODE9');
         END;`,
      )
      .run();

    const partCodeFail = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: partCodeContent,
        defaultTopicId: topicAId,
        idempotencyKey: keyPartWithCode,
        chunkIndex: 0,
        totalChunks: 1,
        totalRows: 12,
      },
    });
    assert.equal(partCodeFail.status, 409);
    const pcodeDetails = (partCodeFail.json.error as { details?: Record<string, unknown> }).details ?? {};
    assert.equal(pcodeDetails.recoverable, true);
    assert.equal(pcodeDetails.committedInRequest, 8);

    // Retry partial chunk with DIFFERENT payload -> 409 CHUNK_PAYLOAD_MISMATCH
    const partCodeMismatch = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: partCodeDiffContent,
        defaultTopicId: topicAId,
        idempotencyKey: keyPartWithCode,
        chunkIndex: 0,
        totalChunks: 1,
        totalRows: 12,
      },
    });
    assert.equal(partCodeMismatch.status, 409);
    assert.equal(
      ((partCodeMismatch.json.error as { details?: Record<string, unknown> }).details ?? {}).reason,
      'CHUNK_PAYLOAD_MISMATCH',
    );

    // Drop trigger and retry with SAME payload -> recovers cleanly (4 remaining rows)
    await harness.db.prepare(`DROP TRIGGER trg_abort_pcode9`).run();

    const partCodeRecover = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: partCodeContent,
        defaultTopicId: topicAId,
        idempotencyKey: keyPartWithCode,
        chunkIndex: 0,
        totalChunks: 1,
        totalRows: 12,
      },
    });
    assert.equal(partCodeRecover.status, 201);
    assert.equal(partCodeRecover.json.deduplicated, false);
    assert.equal(partCodeRecover.json.chunkImportedCount, 4);
    assert.equal(partCodeRecover.json.importedCount, 12);
    assert.equal(partCodeRecover.json.skippedInvalidCount, 0);
    assert.equal(partCodeRecover.json.status, 'completed');

    const pcodeQs = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM questions WHERE external_code LIKE 'PCODE-%'`)
      .first<{ cnt: number }>();
    assert.equal(Number(pcodeQs?.cnt), 12);

    // Subsequent retry after recovery => deduplicated: true
    const partCodeDedup = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: partCodeContent,
        defaultTopicId: topicAId,
        idempotencyKey: keyPartWithCode,
        chunkIndex: 0,
        totalChunks: 1,
        totalRows: 12,
      },
    });
    assert.equal(partCodeDedup.status, 201);
    assert.equal(partCodeDedup.json.deduplicated, true);
    assert.equal(partCodeDedup.json.chunkImportedCount, 0);

    // ------------------------------------------------------------------------
    // 7b. Mid-chunk partial failure WITHOUT external_code ->
    //     committed_row_indices_json prevents duplicating rows 1..8 on retry!
    // ------------------------------------------------------------------------
    const keyPartNoCode = `idem-part-nocode-${crypto.randomUUID()}`;
    const partNoCodeContent = [
      header,
      ...Array.from({ length: 12 }, (_, idx) => makeRow('PNOCODE', idx + 1, false)),
    ].join('\n');

    await harness.db
      .prepare(
        `CREATE TRIGGER trg_abort_pnocode9
         BEFORE INSERT ON questions
         WHEN NEW.stem = 'Stem PNOCODE #9?'
         BEGIN
           SELECT RAISE(ABORT, 'SIMULATED_MID_CHUNK_FAIL_PNOCODE9');
         END;`,
      )
      .run();

    const partNoCodeFail = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: partNoCodeContent,
        defaultTopicId: topicAId,
        idempotencyKey: keyPartNoCode,
        chunkIndex: 0,
        totalChunks: 1,
        totalRows: 12,
      },
    });
    assert.equal(partNoCodeFail.status, 409);
    assert.equal(
      ((partNoCodeFail.json.error as { details?: Record<string, unknown> }).details ?? {})
        .committedInRequest,
      8,
    );

    await harness.db.prepare(`DROP TRIGGER trg_abort_pnocode9`).run();

    const partNoCodeRecover = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: partNoCodeContent,
        defaultTopicId: topicAId,
        idempotencyKey: keyPartNoCode,
        chunkIndex: 0,
        totalChunks: 1,
        totalRows: 12,
      },
    });
    assert.equal(partNoCodeRecover.status, 201);
    assert.equal(partNoCodeRecover.json.chunkImportedCount, 4);
    assert.equal(partNoCodeRecover.json.importedCount, 12);
    assert.equal(partNoCodeRecover.json.status, 'completed');

    const pnocodeQs = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM questions WHERE stem LIKE 'Stem PNOCODE #%'`)
      .first<{ cnt: number }>();
    assert.equal(Number(pnocodeQs?.cnt), 12);

    // ------------------------------------------------------------------------
    // 9. Multi-chunk job (totalChunks = 3): chunk 0 ok, chunk 1 partial, chunk 2 ok
    //    -> Job MUST stay 'partial' (NEVER 'completed') until chunk 1 recovers!
    // ------------------------------------------------------------------------
    const keyMulti = `idem-multi-partial-${crypto.randomUUID()}`;
    const mChunk0 = [header, makeRow('MC0', 1), makeRow('MC0', 2)].join('\n');
    const mChunk1 = [
      header,
      ...Array.from({ length: 10 }, (_, idx) => makeRow('MC1', idx + 1, true)),
    ].join('\n');
    const mChunk2 = [header, makeRow('MC2', 1), makeRow('MC2', 2)].join('\n');

    await harness.db
      .prepare(
        `CREATE TRIGGER trg_abort_mc1_9
         BEFORE INSERT ON questions
         WHEN NEW.external_code = 'MC1-9'
         BEGIN
           SELECT RAISE(ABORT, 'SIMULATED_MULTI_CHUNK1_FAIL');
         END;`,
      )
      .run();

    const mc0Res = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: mChunk0,
        defaultTopicId: topicAId,
        idempotencyKey: keyMulti,
        chunkIndex: 0,
        totalChunks: 3,
        totalRows: 14,
      },
    });
    assert.equal(mc0Res.status, 201);

    const mc1FailRes = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: mChunk1,
        defaultTopicId: topicAId,
        idempotencyKey: keyMulti,
        chunkIndex: 1,
        totalChunks: 3,
        totalRows: 14,
      },
    });
    assert.equal(mc1FailRes.status, 409);

    // Now commit final chunk index (2 of 3) while chunk 1 is still 'partial'!
    const mc2Res = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: mChunk2,
        defaultTopicId: topicAId,
        idempotencyKey: keyMulti,
        chunkIndex: 2,
        totalChunks: 3,
        totalRows: 14,
      },
    });
    assert.equal(mc2Res.status, 201);
    assert.equal(mc2Res.json.status, 'partial');
    assert.equal(mc2Res.json.chunksCommitted, 2);
    assert.equal(mc2Res.json.importedCount, 12); // 2 + 8 + 2

    // Drop trigger & recover chunk 1 -> job now transitions to 'completed' with 3/3 chunks and 14 questions
    await harness.db.prepare(`DROP TRIGGER trg_abort_mc1_9`).run();
    const mc1RecoverRes = await harness.callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-teacher-a',
      body: {
        format: 'csv',
        content: mChunk1,
        defaultTopicId: topicAId,
        idempotencyKey: keyMulti,
        chunkIndex: 1,
        totalChunks: 3,
        totalRows: 14,
      },
    });
    assert.equal(mc1RecoverRes.status, 201);
    assert.equal(mc1RecoverRes.json.status, 'completed');
    assert.equal(mc1RecoverRes.json.chunksCommitted, 3);
    assert.equal(mc1RecoverRes.json.importedCount, 14);
  } finally {
    await harness.dispose();
  }
});

// ============================================================================
// L9. PHASE C.0.2 (TEST A) — STALE IMPORT WORKER LEASE FENCING
// ============================================================================
test('L9: Stale import worker cannot insert questions/options, update ledger, finalize chunk, or overwrite summary after lease expiry & takeover (with and without external_code)', async () => {
  const harness = await createHardeningHarness();
  try {
    const { topicAId } = await seedOwnerAndClasses(harness);

    const teacherPrincipal: VerifiedPrincipal = await authenticatePrincipal(
      new Request('https://quiz.tdy.io.vn/api/teacher/questions/import/commit', {
        headers: { authorization: 'Bearer tok-teacher-a' },
      }),
      harness.db,
      harness.verifier,
    );

    const header =
      'external_code,topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status';
    const makeRow = (prefix: string, n: number, withExternalCode: boolean) =>
      `${withExternalCode ? `${prefix}-${n}` : ''},${topicAId},easy,"Stem ${prefix} #${n}?",A,B,C,D,A,"Exp ${prefix} ${n}",published`;

    // ------------------------------------------------------------------------
    // Scenario A1: NO external_code, deterministic takeover while Worker B is active
    //   1. Worker A claims chunk, writes sub-batch 1 (rows 1..8), pauses.
    //   2. Lease expires (+DEFAULT_IMPORT_CHUNK_CLAIM_TTL_MS = 30_000ms).
    //   3. Worker B reclaims chunk (new claim_token) and pauses before sub-batch 2.
    //   4. Worker A resumes (even with stale un-expired local clock!) -> SQL fence blocks
    //      ALL question INSERTs, option INSERTs, ledger UPDATEs, and finalize!
    //   5. Worker B resumes and finishes rows 9..12 cleanly -> exactly 12 questions,
    //      48 options, 1 audit log, accurate job summary, 0 duplicates.
    //   6. Retry with different payload STILL returns 409 CHUNK_PAYLOAD_MISMATCH.
    // ------------------------------------------------------------------------
    const t0 = 1_765_000_000_000;
    const keyNoCode = `idem-fence-nocode-${crypto.randomUUID()}`;
    const csvNoCode = [
      header,
      ...Array.from({ length: 12 }, (_, idx) => makeRow('FENCE-NC', idx + 1, false)),
    ].join('\n');

    let workerAClaimToken = '';
    let workerAJobId = '';
    let workerAPausedResolve!: () => void;
    const workerAPaused = new Promise<void>((resolve) => {
      workerAPausedResolve = resolve;
    });
    let releaseWorkerA!: () => void;
    const workerAGate = new Promise<void>((resolve) => {
      releaseWorkerA = resolve;
    });

    const workerAPromise = commitQuestionsImport(
      harness.db,
      teacherPrincipal,
      {
        format: 'csv',
        content: csvNoCode,
        defaultTopicId: topicAId,
        idempotencyKey: keyNoCode,
        chunkIndex: 0,
        totalChunks: 1,
        totalRows: 12,
      },
      {
        // Keep Worker A's local clock intentionally inside the original 30s TTL even after wake-up
        // to prove SQL claim_token fencing rejects Worker A regardless of local clock skew!
        nowMs: () => t0 + 5_000,
        maxWaitPolls: 0,
        afterSubBatchHook: async (info) => {
          if (info.batchIndex === 0) {
            workerAClaimToken = info.claimToken;
            workerAJobId = info.jobId;
            workerAPausedResolve();
            await workerAGate;
          }
        },
      },
    );

    await workerAPaused;
    assert.ok(workerAClaimToken);
    assert.ok(workerAJobId);

    // Verify sub-batch 1 committed exactly 8 questions & 32 options
    const qAfterBatch1 = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM questions WHERE stem LIKE 'Stem FENCE-NC #%'`)
      .first<{ cnt: number }>();
    const optAfterBatch1 = await harness.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM question_options qo
         INNER JOIN questions q ON q.id = qo.question_id
         WHERE q.stem LIKE 'Stem FENCE-NC #%'`,
      )
      .first<{ cnt: number }>();
    assert.equal(Number(qAfterBatch1?.cnt), 8);
    assert.equal(Number(optAfterBatch1?.cnt), 32);

    // Worker B reclaims after lease expires (t0 + 5_000 + 30_000 = t0 + 35_000)
    const tAfterExpiry = t0 + 5_000 + DEFAULT_IMPORT_CHUNK_CLAIM_TTL_MS;
    let workerBClaimToken = '';
    let workerBReclaimedResolve!: () => void;
    const workerBReclaimed = new Promise<void>((resolve) => {
      workerBReclaimedResolve = resolve;
    });
    let releaseWorkerB!: () => void;
    const workerBGate = new Promise<void>((resolve) => {
      releaseWorkerB = resolve;
    });

    const workerBPromise = commitQuestionsImport(
      harness.db,
      teacherPrincipal,
      {
        format: 'csv',
        content: csvNoCode,
        defaultTopicId: topicAId,
        idempotencyKey: keyNoCode,
        chunkIndex: 0,
        totalChunks: 1,
        totalRows: 12,
      },
      {
        nowMs: () => tAfterExpiry,
        maxWaitPolls: 0,
        beforeSubBatchHook: async (info) => {
          workerBClaimToken = info.claimToken;
          assert.deepEqual(info.committedRowIndices, [1, 2, 3, 4, 5, 6, 7, 8]);
          workerBReclaimedResolve();
          await workerBGate;
        },
      },
    );

    await workerBReclaimed;
    assert.ok(workerBClaimToken);
    assert.notEqual(workerBClaimToken, workerAClaimToken);

    // NOW resume stale Worker A while Worker B holds the active claim!
    releaseWorkerA();
    await assert.rejects(
      () => workerAPromise,
      (err: unknown) => {
        assert.ok(err instanceof ApiHttpError);
        assert.equal(err.status, 409);
        assert.equal(err.code, 'CONFLICT');
        const details = err.details as Record<string, unknown> | undefined;
        assert.equal(details?.reason, 'CHUNK_CLAIM_SUPERSEDED');
        assert.equal(details?.recoverable, true);
        return true;
      },
    );

    // CRITICAL ASSERTIONS RIGHT AFTER STALE WORKER A RAN:
    //   - 0 new questions written (still 8)
    //   - 0 new options written (still 32)
    //   - chunk ledger untouched (still 'in_progress', still owned by Worker B, still [1..8])
    //   - job summary NOT finalized (still 'in_progress')
    //   - 0 audit logs written by stale Worker A
    const qAfterStaleA = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM questions WHERE stem LIKE 'Stem FENCE-NC #%'`)
      .first<{ cnt: number }>();
    const optAfterStaleA = await harness.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM question_options qo
         INNER JOIN questions q ON q.id = qo.question_id
         WHERE q.stem LIKE 'Stem FENCE-NC #%'`,
      )
      .first<{ cnt: number }>();
    const chunkAfterStaleA = await harness.db
      .prepare(
        `SELECT status, claim_token, imported_count, committed_row_indices_json
         FROM question_import_job_chunks
         WHERE job_id = ?1 AND chunk_index = 0`,
      )
      .bind(workerAJobId)
      .first<{
        status: string;
        claim_token: string;
        imported_count: number;
        committed_row_indices_json: string;
      }>();
    const jobAfterStaleA = await harness.db
      .prepare(`SELECT status, imported_count, chunks_committed FROM question_import_jobs WHERE id = ?1`)
      .bind(workerAJobId)
      .first<{ status: string; imported_count: number; chunks_committed: number }>();
    const auditsAfterStaleA = await harness.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM audit_logs WHERE json_extract(metadata_json, '$.importJobId') = ?1`,
      )
      .bind(workerAJobId)
      .first<{ cnt: number }>();

    assert.equal(Number(qAfterStaleA?.cnt), 8);
    assert.equal(Number(optAfterStaleA?.cnt), 32);
    assert.equal(chunkAfterStaleA?.status, 'in_progress');
    assert.equal(chunkAfterStaleA?.claim_token, workerBClaimToken);
    assert.equal(Number(chunkAfterStaleA?.imported_count), 8);
    assert.equal(chunkAfterStaleA?.committed_row_indices_json, '[1,2,3,4,5,6,7,8]');
    assert.equal(jobAfterStaleA?.status, 'in_progress');
    assert.equal(Number(auditsAfterStaleA?.cnt), 0);

    // NOW release Worker B -> completes rows 9..12 cleanly!
    releaseWorkerB();
    const workerBResult = await workerBPromise;
    assert.equal(workerBResult.deduplicated, false);
    assert.equal(workerBResult.chunkImportedCount, 4);
    assert.equal(workerBResult.importedCount, 12);
    assert.equal(workerBResult.skippedInvalidCount, 0);
    assert.equal(workerBResult.chunksCommitted, 1);
    assert.equal(workerBResult.status, 'completed');

    // Final DB invariants (0 duplicates even with NULL external_code!)
    const finalQs = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt, COUNT(DISTINCT stem) AS distinct_stems FROM questions WHERE stem LIKE 'Stem FENCE-NC #%'`)
      .first<{ cnt: number; distinct_stems: number }>();
    const finalOpts = await harness.db
      .prepare(
        `SELECT COUNT(*) AS cnt
         FROM question_options qo
         INNER JOIN questions q ON q.id = qo.question_id
         WHERE q.stem LIKE 'Stem FENCE-NC #%'`,
      )
      .first<{ cnt: number }>();
    const finalAudits = await harness.db
      .prepare(
        `SELECT action, COUNT(*) AS cnt
         FROM audit_logs
         WHERE json_extract(metadata_json, '$.importJobId') = ?1
         GROUP BY action`,
      )
      .bind(workerAJobId)
      .all<{ action: string; cnt: number }>();

    assert.equal(Number(finalQs?.cnt), 12);
    assert.equal(Number(finalQs?.distinct_stems), 12);
    assert.equal(Number(finalOpts?.cnt), 48);
    assert.equal(finalAudits.results?.length, 1);
    assert.equal(finalAudits.results?.[0].action, 'QUESTION_IMPORTED_CSV_JSON');
    assert.equal(Number(finalAudits.results?.[0].cnt), 1);

    // Retry with DIFFERENT payload on the same chunk still returns 409 CHUNK_PAYLOAD_MISMATCH
    const diffCsvNoCode = [
      header,
      ...Array.from({ length: 12 }, (_, idx) => makeRow('FENCE-NC-DIFF', idx + 1, false)),
    ].join('\n');
    await assert.rejects(
      () =>
        commitQuestionsImport(harness.db, teacherPrincipal, {
          format: 'csv',
          content: diffCsvNoCode,
          defaultTopicId: topicAId,
          idempotencyKey: keyNoCode,
          chunkIndex: 0,
          totalChunks: 1,
          totalRows: 12,
        }),
      (err: unknown) => {
        assert.ok(err instanceof ApiHttpError);
        assert.equal(err.status, 409);
        const details = err.details as Record<string, unknown> | undefined;
        assert.equal(details?.reason, 'CHUNK_PAYLOAD_MISMATCH');
        return true;
      },
    );

    // ------------------------------------------------------------------------
    // Scenario A2: WITH external_code, Worker A wakes up AFTER Worker B completed
    //   + Direct SQL check that stale claim_token cannot insert options even on a
    //     question created by Worker B
    // ------------------------------------------------------------------------
    const keyWithCode = `idem-fence-code-${crypto.randomUUID()}`;
    const csvWithCode = [
      header,
      ...Array.from({ length: 12 }, (_, idx) => makeRow('FENCE-EC', idx + 1, true)),
    ].join('\n');

    let w2PausedResolve!: () => void;
    const w2Paused = new Promise<void>((resolve) => {
      w2PausedResolve = resolve;
    });
    let releaseW2!: () => void;
    const w2Gate = new Promise<void>((resolve) => {
      releaseW2 = resolve;
    });
    let w2JobId = '';
    let w2StaleToken = '';

    const w2APromise = commitQuestionsImport(
      harness.db,
      teacherPrincipal,
      {
        format: 'csv',
        content: csvWithCode,
        defaultTopicId: topicAId,
        idempotencyKey: keyWithCode,
        chunkIndex: 0,
        totalChunks: 1,
        totalRows: 12,
      },
      {
        nowMs: () => t0,
        maxWaitPolls: 0,
        afterSubBatchHook: async (info) => {
          if (info.batchIndex === 0) {
            w2JobId = info.jobId;
            w2StaleToken = info.claimToken;
            w2PausedResolve();
            await w2Gate;
          }
        },
      },
    );

    await w2Paused;

    // Worker B reclaims after 30s and completes end-to-end
    const w2BRes = await commitQuestionsImport(
      harness.db,
      teacherPrincipal,
      {
        format: 'csv',
        content: csvWithCode,
        defaultTopicId: topicAId,
        idempotencyKey: keyWithCode,
        chunkIndex: 0,
        totalChunks: 1,
        totalRows: 12,
      },
      {
        nowMs: () => t0 + DEFAULT_IMPORT_CHUNK_CLAIM_TTL_MS,
        maxWaitPolls: 0,
      },
    );
    assert.equal(w2BRes.status, 'completed');
    assert.equal(w2BRes.chunkImportedCount, 4);
    assert.equal(w2BRes.importedCount, 12);
    assert.equal(w2BRes.skippedInvalidCount, 0);

    // Release stale Worker A -> must fail closed with 409 CHUNK_CLAIM_SUPERSEDED, 0 extra writes
    releaseW2();
    await assert.rejects(
      () => w2APromise,
      (err: unknown) => {
        assert.ok(err instanceof ApiHttpError);
        assert.equal(err.status, 409);
        assert.equal((err.details as Record<string, unknown> | undefined)?.reason, 'CHUNK_CLAIM_SUPERSEDED');
        return true;
      },
    );

    // Verify stale claim_token cannot insert a stray option onto a question created by Worker B
    const workerBQuestion = await harness.db
      .prepare(`SELECT id FROM questions WHERE external_code = 'FENCE-EC-12' LIMIT 1`)
      .first<{ id: string }>();
    assert.ok(workerBQuestion?.id);
    const staleOptAttempt = await harness.db
      .prepare(
        `INSERT INTO question_options (question_id, option_id, option_text, sort_order)
         SELECT ?1, 'E', 'Stale Option', 5
         WHERE EXISTS (
           SELECT 1
           FROM questions q
           INNER JOIN question_import_job_chunks c
             ON c.job_id = ?2
            AND c.chunk_index = 0
            AND c.status = 'in_progress'
            AND c.claim_token = ?3
           WHERE q.id = ?1
         )
         RETURNING question_id`,
      )
      .bind(workerBQuestion.id, w2JobId, w2StaleToken)
      .all<{ question_id: string }>();
    assert.equal(staleOptAttempt.results?.length ?? 0, 0);

    const ecFinalCount = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM questions WHERE external_code LIKE 'FENCE-EC-%'`)
      .first<{ cnt: number }>();
    const ecAudits = await harness.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM audit_logs WHERE json_extract(metadata_json, '$.importJobId') = ?1 AND action = 'QUESTION_IMPORTED_CSV_JSON'`,
      )
      .bind(w2JobId)
      .first<{ cnt: number }>();
    assert.equal(Number(ecFinalCount?.cnt), 12);
    assert.equal(Number(ecAudits?.cnt), 1);

    // ------------------------------------------------------------------------
    // Scenario A3: Worker A pauses right before finalize (all rows committed),
    //   lease expires, Worker B reclaims & finalizes -> Worker A cannot finalize
    // ------------------------------------------------------------------------
    const keyBeforeFin = `idem-fence-fin-${crypto.randomUUID()}`;
    const csvBeforeFin = [header, makeRow('FENCE-FIN', 1, false), makeRow('FENCE-FIN', 2, false)].join('\n');
    let finPausedResolve!: () => void;
    const finPaused = new Promise<void>((resolve) => {
      finPausedResolve = resolve;
    });
    let releaseFinA!: () => void;
    const finAGate = new Promise<void>((resolve) => {
      releaseFinA = resolve;
    });

    const finAPromise = commitQuestionsImport(
      harness.db,
      teacherPrincipal,
      {
        format: 'csv',
        content: csvBeforeFin,
        defaultTopicId: topicAId,
        idempotencyKey: keyBeforeFin,
        chunkIndex: 0,
        totalChunks: 1,
        totalRows: 2,
      },
      {
        nowMs: () => t0,
        maxWaitPolls: 0,
        beforeFinalizeChunkHook: async () => {
          finPausedResolve();
          await finAGate;
        },
      },
    );

    await finPaused;

    const finBRes = await commitQuestionsImport(
      harness.db,
      teacherPrincipal,
      {
        format: 'csv',
        content: csvBeforeFin,
        defaultTopicId: topicAId,
        idempotencyKey: keyBeforeFin,
        chunkIndex: 0,
        totalChunks: 1,
        totalRows: 2,
      },
      {
        nowMs: () => t0 + DEFAULT_IMPORT_CHUNK_CLAIM_TTL_MS,
        maxWaitPolls: 0,
      },
    );
    assert.equal(finBRes.status, 'completed');
    assert.equal(finBRes.chunkImportedCount, 0); // all 2 rows were already durably committed
    assert.equal(finBRes.importedCount, 2);

    releaseFinA();
    await assert.rejects(
      () => finAPromise,
      (err: unknown) =>
        err instanceof ApiHttpError &&
        err.status === 409 &&
        (err.details as Record<string, unknown> | undefined)?.reason === 'CHUNK_CLAIM_SUPERSEDED',
    );

    const finQs = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM questions WHERE stem LIKE 'Stem FENCE-FIN #%'`)
      .first<{ cnt: number }>();
    const finAudits = await harness.db
      .prepare(
        `SELECT COUNT(*) AS cnt FROM audit_logs WHERE json_extract(metadata_json, '$.importJobId') = ?1 AND action = 'QUESTION_IMPORTED_CSV_JSON'`,
      )
      .bind(finBRes.importJobId)
      .first<{ cnt: number }>();
    assert.equal(Number(finQs?.cnt), 2);
    assert.equal(Number(finAudits?.cnt), 1);
  } finally {
    await harness.dispose();
  }
});

// ============================================================================
// L10. PHASE C.0.2 (TEST B) — ATOMIC JOB SUMMARY RECOMPUTATION RACE
// ============================================================================
test('L10: Atomic SQL job summary recomputation prevents stale snapshot overwrite under deterministic multi-chunk interleaving', async () => {
  const harness = await createHardeningHarness();
  try {
    const { topicAId } = await seedOwnerAndClasses(harness);

    const teacherPrincipal: VerifiedPrincipal = await authenticatePrincipal(
      new Request('https://quiz.tdy.io.vn/api/teacher/questions/import/commit', {
        headers: { authorization: 'Bearer tok-teacher-a' },
      }),
      harness.db,
      harness.verifier,
    );

    const header =
      'external_code,topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status';
    const makeRow = (prefix: string, n: number) =>
      `${prefix}-${n},${topicAId},easy,"Stem ${prefix} #${n}?",A,B,C,D,A,"Exp ${prefix} ${n}",published`;

    // ------------------------------------------------------------------------
    // Race 1: 2-chunk job where Flow A (chunk 0) pauses right before summary UPDATE,
    //   Flow B (chunk 1) commits & updates summary to 'completed' (4 imported, 2 chunks),
    //   then Flow A resumes and executes its atomic summary UPDATE.
    //   Final summary MUST remain 'completed', imported_count=4, chunks_committed=2!
    // ------------------------------------------------------------------------
    const keyRace = `idem-summary-race-${crypto.randomUUID()}`;
    const c0Csv = [header, makeRow('SR0', 1), makeRow('SR0', 2)].join('\n');
    const c1Csv = [header, makeRow('SR1', 1), makeRow('SR1', 2)].join('\n');

    let flowAPausedResolve!: () => void;
    const flowAPaused = new Promise<void>((resolve) => {
      flowAPausedResolve = resolve;
    });
    let releaseFlowA!: () => void;
    const flowAGate = new Promise<void>((resolve) => {
      releaseFlowA = resolve;
    });

    let raceJobId = '';
    const flowAPromise = commitQuestionsImport(
      harness.db,
      teacherPrincipal,
      {
        format: 'csv',
        content: c0Csv,
        defaultTopicId: topicAId,
        idempotencyKey: keyRace,
        chunkIndex: 0,
        totalChunks: 2,
        totalRows: 4,
      },
      {
        nowMs: () => 1_765_100_000_000,
        beforeSummaryUpdateHook: async (info) => {
          raceJobId = info.jobId;
          // At this exact moment, only chunk 0 is committed in question_import_job_chunks
          const midCount = await harness.db
            .prepare(
              `SELECT COUNT(*) AS cnt FROM question_import_job_chunks WHERE job_id = ?1 AND status = 'committed'`,
            )
            .bind(info.jobId)
            .first<{ cnt: number }>();
          assert.equal(Number(midCount?.cnt), 1);
          flowAPausedResolve();
          await flowAGate;
        },
      },
    );

    await flowAPaused;
    assert.ok(raceJobId);

    // While Flow A is paused before summary UPDATE, Flow B finishes chunk 1 & updates summary!
    const flowBResult = await commitQuestionsImport(
      harness.db,
      teacherPrincipal,
      {
        format: 'csv',
        content: c1Csv,
        defaultTopicId: topicAId,
        idempotencyKey: keyRace,
        chunkIndex: 1,
        totalChunks: 2,
        totalRows: 4,
      },
      {
        nowMs: () => 1_765_100_001_000,
      },
    );
    assert.equal(flowBResult.status, 'completed');
    assert.equal(flowBResult.importedCount, 4);
    assert.equal(flowBResult.chunksCommitted, 2);

    // NOW release Flow A -> Flow A's atomic SQL UPDATE runs AFTER Flow B!
    releaseFlowA();
    const flowAResult = await flowAPromise;

    // Neither Flow A nor the persisted DB row may revert to stale snapshot (1 chunk / in_progress)!
    assert.equal(flowAResult.status, 'completed');
    assert.equal(flowAResult.importedCount, 4);
    assert.equal(flowAResult.chunksCommitted, 2);

    const persistedJob = await harness.db
      .prepare(
        `SELECT status, imported_count, skipped_invalid_count, chunks_committed, committed_chunk_keys_json, last_chunk_index, errors_json
         FROM question_import_jobs
         WHERE id = ?1`,
      )
      .bind(raceJobId)
      .first<{
        status: string;
        imported_count: number;
        skipped_invalid_count: number;
        chunks_committed: number;
        committed_chunk_keys_json: string;
        last_chunk_index: number;
        errors_json: string;
      }>();

    assert.equal(persistedJob?.status, 'completed');
    assert.equal(Number(persistedJob?.imported_count), 4);
    assert.equal(Number(persistedJob?.skipped_invalid_count), 0);
    assert.equal(Number(persistedJob?.chunks_committed), 2);
    assert.equal(persistedJob?.committed_chunk_keys_json, '["0","1"]');
    assert.equal(Number(persistedJob?.last_chunk_index), 1);
    assert.equal(persistedJob?.errors_json, '[]');

    // ------------------------------------------------------------------------
    // Race 2: 3-chunk job where chunk 1 is 'partial' and chunks 0 & 2 interleave
    //   -> job MUST NEVER become 'completed' while any chunk is partial/in_progress/failed!
    // ------------------------------------------------------------------------
    const keyRacePartial = `idem-summary-partial-${crypto.randomUUID()}`;
    const p0Csv = [header, makeRow('SP0', 1), makeRow('SP0', 2)].join('\n');
    const p1Csv = [
      header,
      ...Array.from({ length: 10 }, (_, idx) => makeRow('SP1', idx + 1)),
    ].join('\n');
    const p2Csv = [header, makeRow('SP2', 1), makeRow('SP2', 2)].join('\n');

    await harness.db
      .prepare(
        `CREATE TRIGGER trg_abort_sp1_9
         BEFORE INSERT ON questions
         WHEN NEW.external_code = 'SP1-9'
         BEGIN
           SELECT RAISE(ABORT, 'SIMULATED_SUMMARY_RACE_PARTIAL');
         END;`,
      )
      .run();

    // Chunk 1 fails partially after committing 8 of 10 rows
    await assert.rejects(
      () =>
        commitQuestionsImport(harness.db, teacherPrincipal, {
          format: 'csv',
          content: p1Csv,
          defaultTopicId: topicAId,
          idempotencyKey: keyRacePartial,
          chunkIndex: 1,
          totalChunks: 3,
          totalRows: 14,
        }),
      (err: unknown) => err instanceof ApiHttpError && err.status === 409,
    );

    // Chunk 0 pauses before summary update while Chunk 2 finishes
    let p0PausedResolve!: () => void;
    const p0Paused = new Promise<void>((resolve) => {
      p0PausedResolve = resolve;
    });
    let releaseP0!: () => void;
    const p0Gate = new Promise<void>((resolve) => {
      releaseP0 = resolve;
    });

    const p0Promise = commitQuestionsImport(
      harness.db,
      teacherPrincipal,
      {
        format: 'csv',
        content: p0Csv,
        defaultTopicId: topicAId,
        idempotencyKey: keyRacePartial,
        chunkIndex: 0,
        totalChunks: 3,
        totalRows: 14,
      },
      {
        beforeSummaryUpdateHook: async () => {
          p0PausedResolve();
          await p0Gate;
        },
      },
    );
    await p0Paused;

    const p2Res = await commitQuestionsImport(harness.db, teacherPrincipal, {
      format: 'csv',
      content: p2Csv,
      defaultTopicId: topicAId,
      idempotencyKey: keyRacePartial,
      chunkIndex: 2,
      totalChunks: 3,
      totalRows: 14,
    });
    assert.equal(p2Res.status, 'partial');
    assert.equal(p2Res.chunksCommitted, 2);
    assert.equal(p2Res.importedCount, 12);

    releaseP0();
    const p0Res = await p0Promise;
    assert.equal(p0Res.status, 'partial');
    assert.equal(p0Res.chunksCommitted, 2);
    assert.equal(p0Res.importedCount, 12);

    // Now drop trigger and recover chunk 1 -> transitions cleanly to 'completed'
    await harness.db.prepare(`DROP TRIGGER trg_abort_sp1_9`).run();
    const p1Recover = await commitQuestionsImport(harness.db, teacherPrincipal, {
      format: 'csv',
      content: p1Csv,
      defaultTopicId: topicAId,
      idempotencyKey: keyRacePartial,
      chunkIndex: 1,
      totalChunks: 3,
      totalRows: 14,
    });
    assert.equal(p1Recover.status, 'completed');
    assert.equal(p1Recover.chunksCommitted, 3);
    assert.equal(p1Recover.importedCount, 14);
  } finally {
    await harness.dispose();
  }
});
