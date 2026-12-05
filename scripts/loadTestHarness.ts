import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import type { D1DatabaseLike } from '../worker/auth/d1Types';
import type { TokenVerifier, VerifiedTokenIdentity } from '../worker/authSession';
import { handleApiRequest, type WorkerEnv } from '../worker/index';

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

function percentile(sorted: number[], p: number): number {
  if (sorted.length === 0) return 0;
  const idx = Math.min(
    sorted.length - 1,
    Math.max(0, Math.ceil((p / 100) * sorted.length) - 1),
  );
  return Math.round(sorted[idx] * 100) / 100;
}

function summarizeLatencies(samples: number[]): {
  count: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
} {
  const sorted = [...samples].sort((a, b) => a - b);
  return {
    count: sorted.length,
    p50Ms: percentile(sorted, 50),
    p95Ms: percentile(sorted, 95),
    p99Ms: percentile(sorted, 99),
    maxMs: sorted.length > 0 ? Math.round(sorted[sorted.length - 1] * 100) / 100 : 0,
  };
}

async function runLoadHarness(): Promise<void> {
  const concurrentStudents = Math.max(
    1,
    Number(process.env.LOAD_TEST_STUDENTS ?? 15),
  );
  const scenario = (process.env.LOAD_TEST_SCENARIO ?? 'P1').toUpperCase();

  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("load"); } }',
      d1Databases: { DB: `load-d1-${crypto.randomUUID()}` },
    }),
  );

  try {
    const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;
    await applySqlFile(db, MIGRATION_0001_PATH);
    await applySqlFile(db, MIGRATION_0002_PATH);
    await applySqlFile(db, MIGRATION_0003_PATH);
    await applySqlFile(db, MIGRATION_0004_PATH);

    const tokens = new Map<string, VerifiedTokenIdentity>();
    tokens.set('tok-owner', {
      uid: 'uid-owner',
      email: 'owner@load.tdy.local',
      emailVerified: true,
      authTime: 1_700_000_500,
    });

    for (let i = 1; i <= concurrentStudents; i += 1) {
      tokens.set(`tok-sv-${i}`, {
        uid: `uid-sv-${i}`,
        email: `sv${i}@load.tdy.local`,
        emailVerified: true,
        authTime: 1_700_000_500,
      });
    }

    const verifier: TokenVerifier = {
      async verifyIdToken(token: string) {
        const found = tokens.get(token);
        if (!found) throw new Error('Invalid token');
        return found;
      },
    };

    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: 'tdyquiz-load-test',
      INITIAL_OWNER_EMAIL: 'owner@load.tdy.local',
    };

    const latencies: Record<string, number[]> = {
      initialize: [],
      start: [],
      autosave: [],
      submit: [],
      approve: [],
    };
    let successCount = 0;
    let errorCount = 0;

    const callApi = async (
      pathname: string,
      options?: {
        method?: string;
        token?: string;
        body?: unknown;
        metricKey?: keyof typeof latencies;
      },
    ) => {
      const headers: Record<string, string> = {};
      if (options?.token) headers.authorization = `Bearer ${options.token}`;
      if (options?.body !== undefined) headers['content-type'] = 'application/json';
      const t0 = performance.now();
      const res = await handleApiRequest(
        new Request(`https://quiz.tdy.io.vn${pathname}`, {
          method: options?.method ?? 'GET',
          headers,
          body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
        }),
        env,
        { tokenVerifier: verifier, db },
      );
      const dt = performance.now() - t0;
      if (options?.metricKey) {
        latencies[options.metricKey].push(dt);
      }
      if (res.status >= 200 && res.status < 400) {
        successCount += 1;
      } else {
        errorCount += 1;
      }
      return {
        status: res.status,
        json: (await res.json()) as Record<string, unknown>,
      };
    };

    // Seed owner, class, course, topic, and 5 questions
    await callApi('/api/auth/bootstrap-owner', {
      method: 'POST',
      token: 'tok-owner',
      body: { confirmBootstrap: true },
    });
    const clsRes = await callApi('/api/classes', {
      method: 'POST',
      token: 'tok-owner',
      body: { code: 'LOAD-01', name: 'Load Test Class', academicYear: '2026-2027' },
    });
    const classId = (clsRes.json.class as { id: string }).id;

    const courseRes = await callApi('/api/owner/courses', {
      method: 'POST',
      token: 'tok-owner',
      body: { code: 'LOAD-C1', title: 'Load Course', classIds: [classId] },
    });
    const courseId = (courseRes.json.course as { id: string }).id;

    const chRes = await callApi('/api/owner/chapters', {
      method: 'POST',
      token: 'tok-owner',
      body: { courseId, title: 'Chapter 1' },
    });
    const chapterId = (chRes.json.chapter as { id: string }).id;

    const lesRes = await callApi('/api/owner/lessons', {
      method: 'POST',
      token: 'tok-owner',
      body: { chapterId, title: 'Lesson 1' },
    });
    const lessonId = (lesRes.json.lesson as { id: string }).id;

    const topRes = await callApi('/api/owner/topics', {
      method: 'POST',
      token: 'tok-owner',
      body: {
        courseId,
        chapterId,
        lessonId,
        title: 'Topic 1',
        defaultPassThresholdPercent: 60,
      },
    });
    const topicId = (topRes.json.topic as { id: string }).id;

    const csvRows = [
      'external_code,topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status',
      `LD-E1,${topicId},easy,"Easy 1?","A","B","C","D",A,"Exp",published`,
      `LD-E2,${topicId},easy,"Easy 2?","A","B","C","D",A,"Exp",published`,
      `LD-M1,${topicId},medium,"Med 1?","A","B","C","D",A,"Exp",published`,
      `LD-M2,${topicId},medium,"Med 2?","A","B","C","D",A,"Exp",published`,
      `LD-H1,${topicId},hard,"Hard 1?","A","B","C","D",A,"Exp",published`,
    ].join('\n');

    await callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'tok-owner',
      body: { format: 'csv', content: csvRows },
    });

    await callApi('/api/teacher/allowlist/bulk', {
      method: 'POST',
      token: 'tok-owner',
      body: {
        classId,
        rawEmails: Array.from(
          { length: concurrentStudents },
          (_, idx) => `sv${idx + 1}@load.tdy.local`,
        ),
      },
    });

    // Reset counters after setup so metrics reflect the benchmarked scenario
    successCount = 0;
    errorCount = 0;
    const startedAt = Date.now();

    if (scenario === 'P2') {
      // P2: Duplicate concurrent submit convergence
      await Promise.all(
        Array.from({ length: concurrentStudents }, async (_, idx) => {
          const token = `tok-sv-${idx + 1}`;
          await callApi('/api/auth/initialize', {
            method: 'POST',
            token,
            body: {},
            metricKey: 'initialize',
          });
          const attemptRes = await callApi('/api/attempts/start', {
            method: 'POST',
            token,
            body: {
              topicId,
              config: {
                questionCount: 5,
                ratios: { easy: 40, medium: 40, hard: 20 },
              },
            },
            metricKey: 'start',
          });
          assert.equal(attemptRes.status, 201);
          const attemptId = (attemptRes.json.attempt as { id: string }).id;
          const [subA, subB] = await Promise.all([
            callApi(`/api/attempts/${attemptId}/submit`, {
              method: 'POST',
              token,
              metricKey: 'submit',
            }),
            callApi(`/api/attempts/${attemptId}/submit`, {
              method: 'POST',
              token,
              metricKey: 'submit',
            }),
          ]);
          assert.equal(subA.status, 200);
          assert.equal(subB.status, 200);
        }),
      );
    } else if (scenario === 'P3') {
      // P3: Concurrent access request + competing approve waves
      tokens.set('tok-req', {
        uid: 'uid-req-race',
        email: 'race.student@load.tdy.local',
        emailVerified: true,
        authTime: 1_700_000_500,
      });
      await callApi('/api/auth/initialize', {
        method: 'POST',
        token: 'tok-req',
        body: { displayName: 'Race Student' },
        metricKey: 'initialize',
      });
      const reqRes = await callApi('/api/access-requests', {
        method: 'POST',
        token: 'tok-req',
        body: { displayName: 'Race Student', requestedClassId: classId },
      });
      const reqId = (reqRes.json.request as { id: string }).id;
      const approveWaves = await Promise.all(
        Array.from({ length: Math.min(concurrentStudents, 10) }, () =>
          callApi(`/api/owner/access-requests/${reqId}/approve`.replace('/owner', '/teacher'), {
            method: 'POST',
            token: 'tok-owner',
            body: { classId },
            metricKey: 'approve',
          }),
        ),
      );
      const winners = approveWaves.filter((r) => r.status === 200);
      assert.equal(winners.length, 1);
    } else {
      // P1 (Default): Concurrent End-to-End Student Practice Flow
      await Promise.all(
        Array.from({ length: concurrentStudents }, async (_, idx) => {
          const token = `tok-sv-${idx + 1}`;
          const init = await callApi('/api/auth/initialize', {
            method: 'POST',
            token,
            body: {},
            metricKey: 'initialize',
          });
          assert.equal(init.status, 200);
          assert.equal(init.json.status, 'active');

          const attemptRes = await callApi('/api/attempts/start', {
            method: 'POST',
            token,
            body: {
              topicId,
              config: {
                questionCount: 5,
                ratios: { easy: 40, medium: 40, hard: 20 },
              },
            },
            metricKey: 'start',
          });
          assert.equal(attemptRes.status, 201);
          const attemptId = (attemptRes.json.attempt as { id: string }).id;
          const questions = attemptRes.json.questions as Array<{ id: string }>;

          await Promise.all(
            questions.map((q, qIdx) =>
              callApi(`/api/attempts/${attemptId}/responses`, {
                method: 'PUT',
                token,
                body: {
                  questionId: q.id,
                  selectedOptionId: qIdx % 2 === 0 ? 'A' : 'B',
                  clientRevision: 1,
                },
                metricKey: 'autosave',
              }),
            ),
          );

          const submitRes = await callApi(`/api/attempts/${attemptId}/submit`, {
            method: 'POST',
            token,
            metricKey: 'submit',
          });
          assert.equal(submitRes.status, 200);
          assert.equal(submitRes.json.totalQuestions, 5);
        }),
      );
    }

    const elapsedMs = Date.now() - startedAt;

    // Post-run Data Integrity Verification
    const [attemptStats, resultCountRow, dupResultRow, fkRow] = await Promise.all([
      db
        .prepare(
          `SELECT
             COUNT(*) AS total_attempts,
             SUM(CASE WHEN status = 'submitted' THEN 1 ELSE 0 END) AS submitted_attempts
           FROM attempts`,
        )
        .first<{ total_attempts: number; submitted_attempts: number }>(),
      db
        .prepare(`SELECT COUNT(*) AS cnt FROM attempt_results`)
        .first<{ cnt: number }>(),
      db
        .prepare(
          `SELECT COUNT(*) AS dup_cnt FROM (
             SELECT attempt_id FROM attempt_results GROUP BY attempt_id HAVING COUNT(*) > 1
           )`,
        )
        .first<{ dup_cnt: number }>(),
      db.prepare(`PRAGMA foreign_key_check`).all<Record<string, unknown>>(),
    ]);

    const submittedAttempts = Number(attemptStats?.submitted_attempts ?? 0);
    const resultsCount = Number(resultCountRow?.cnt ?? 0);
    const duplicateResultsCount = Number(dupResultRow?.dup_cnt ?? 0);
    const fkViolations = (fkRow.results ?? []).length;

    assert.equal(resultsCount, submittedAttempts, 'Every submitted attempt must have 1 result');
    assert.equal(duplicateResultsCount, 0, 'Zero duplicate attempt_results allowed');
    assert.equal(fkViolations, 0, 'Zero foreign key violations allowed');

    console.log(
      JSON.stringify(
        {
          status: 'PASS',
          classification: 'LOCAL_MINIFLARE_CONCURRENCY_SMOKE',
          remoteStagingCcuStatus: 'PENDING_USER_STAGING_RUN',
          scenario,
          concurrentStudents,
          elapsedMs,
          successCount,
          errorCount,
          routeLatencyMs: {
            initialize: summarizeLatencies(latencies.initialize),
            start: summarizeLatencies(latencies.start),
            autosave: summarizeLatencies(latencies.autosave),
            submit: summarizeLatencies(latencies.submit),
            ...(latencies.approve.length > 0
              ? { approve: summarizeLatencies(latencies.approve) }
              : {}),
          },
          integrityChecks: {
            totalAttempts: Number(attemptStats?.total_attempts ?? 0),
            submittedAttempts,
            resultsCount,
            duplicateResultsCount,
            foreignKeyViolations: fkViolations,
          },
        },
        null,
        2,
      ),
    );
  } finally {
    await mf.dispose();
  }
}

runLoadHarness().catch((err) => {
  console.error('Local load harness FAILED:', err);
  process.exit(1);
});
