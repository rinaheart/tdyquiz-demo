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
  saveAttemptResponseMonotonic,
  submitPracticeAttemptWithOptions,
  toggleAttemptQuestionFlag,
} from '../../worker/repositories/businessRepository';

const MIGRATION_0001_PATH = path.resolve(process.cwd(), 'migrations', '0001_auth_core.sql');
const MIGRATION_0002_PATH = path.resolve(process.cwd(), 'migrations', '0002_business_schema.sql');
const MIGRATION_0003_PATH = path.resolve(process.cwd(), 'migrations', '0003_phase_c0_hardening.sql');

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

    // Attempt #2: Crash after lease acquisition + expired-lease recovery + simultaneous dual submit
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

    // Simulate Worker crash right after acquiring lease
    await assert.rejects(
      () =>
        submitPracticeAttemptWithOptions(harness.db, sv1Principal, attempt2Id, {
          failAfterLeaseAcquire: true,
        }),
      /SIMULATED_FINALIZATION_CRASH_AFTER_LEASE/,
    );

    // While lease is active, autosaves & flags remain blocked (409)
    const blockedSaveDuringLease = await harness.callApi(`/api/attempts/${attempt2Id}/responses`, {
      method: 'PUT',
      token: 'tok-sv1',
      body: { questionId: qs2[2].id, selectedOptionId: 'A', clientRevision: 1 },
    });
    assert.equal(blockedSaveDuringLease.status, 409);

    // Simulate lease TTL expiry -> two simultaneous retry submits converge to 1 identical result
    await harness.db
      .prepare(`UPDATE attempts SET submission_lease_expires_at = '2020-01-01T00:00:00.000Z' WHERE id = ?1`)
      .bind(attempt2Id)
      .run();

    const [subA, subB] = await Promise.all([
      harness.callApi(`/api/attempts/${attempt2Id}/submit`, { method: 'POST', token: 'tok-sv1' }),
      harness.callApi(`/api/attempts/${attempt2Id}/submit`, { method: 'POST', token: 'tok-sv1' }),
    ]);
    assert.equal(subA.status, 200);
    assert.equal(subB.status, 200);
    assert.equal(subA.json.correctCount, 2);
    assert.equal(subB.json.correctCount, 2);
    assert.equal(subA.json.submittedAt, subB.json.submittedAt);

    const resultsCount = await harness.db
      .prepare(`SELECT COUNT(*) AS cnt FROM attempt_results WHERE attempt_id = ?1`)
      .bind(attempt2Id)
      .first<{ cnt: number }>();
    assert.equal(Number(resultsCount?.cnt), 1);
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
