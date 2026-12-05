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

async function applySqlFile(db: D1DatabaseLike, filePath: string): Promise<void> {
  const raw = fs.readFileSync(filePath, 'utf8');
  const statements = unstable_splitSqlQuery(raw)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
  if (statements.length > 0) {
    await db.batch(statements.map((sql) => db.prepare(sql)));
  }
}

async function runLoadHarness(): Promise<void> {
  const concurrentStudents = Number(process.env.LOAD_TEST_STUDENTS ?? 15);
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("load"); } }',
      d1Databases: { DB: `load-d1-${crypto.randomUUID()}` },
    })
  );

  try {
    const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;
    await applySqlFile(db, MIGRATION_0001_PATH);
    await applySqlFile(db, MIGRATION_0002_PATH);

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

    const callApi = async (
      pathname: string,
      options?: { method?: string; token?: string; body?: unknown }
    ) => {
      const headers: Record<string, string> = {};
      if (options?.token) headers.authorization = `Bearer ${options.token}`;
      if (options?.body !== undefined) headers['content-type'] = 'application/json';
      const res = await handleApiRequest(
        new Request(`https://quiz.tdy.io.vn${pathname}`, {
          method: options?.method ?? 'GET',
          headers,
          body: options?.body !== undefined ? JSON.stringify(options.body) : undefined,
        }),
        env,
        { tokenVerifier: verifier, db }
      );
      return {
        status: res.status,
        json: (await res.json()) as Record<string, unknown>,
      };
    };

    // Setup owner, class, course, topic, and 6 questions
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
      body: { courseId, chapterId, lessonId, title: 'Topic 1' },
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
        rawEmails: Array.from({ length: concurrentStudents }, (_, idx) => `sv${idx + 1}@load.tdy.local`),
      },
    });

    const startedAt = Date.now();
    await Promise.all(
      Array.from({ length: concurrentStudents }, async (_, idx) => {
        const token = `tok-sv-${idx + 1}`;
        const init = await callApi('/api/auth/initialize', {
          method: 'POST',
          token,
          body: {},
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
              passThresholdPercent: 60,
            },
          },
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
            })
          )
        );

        const submitRes = await callApi(`/api/attempts/${attemptId}/submit`, {
          method: 'POST',
          token,
        });
        assert.equal(submitRes.status, 200);
        assert.equal(submitRes.json.totalQuestions, 5);
      })
    );

    const elapsedMs = Date.now() - startedAt;
    console.log(
      JSON.stringify(
        {
          status: 'PASS',
          concurrentStudents,
          elapsedMs,
        },
        null,
        2
      )
    );
  } finally {
    await mf.dispose();
  }
}

runLoadHarness().catch((err) => {
  console.error('Load test harness FAILED:', err);
  process.exit(1);
});
