import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import { EPIDEMIOLOGY_TEST_QUESTIONS } from '../../src/data/seed/epidemiologyTestQuestions';
import { splitImportContentIntoChunks } from '../../src/services/production/apiDataService';
import {
  normalizeEscapedNewlines,
  parseCsvMatrix,
  parseSemicolonTags,
  splitCsvLogicalLines,
} from '../../src/utils/csvParser';
import {
  extractMarkdownTables,
  isSafeMarkdownHref,
  isSummaryTableRow,
  normalizeMarkdownInput,
  tokenizeGfmMarkdown,
} from '../../src/utils/markdown';
import type { D1DatabaseLike } from '../../worker/auth/d1Types';
import type { TokenVerifier, VerifiedTokenIdentity } from '../../worker/authSession';
import { handleApiRequest, type WorkerEnv } from '../../worker/index';
import { validateAndBuildQuestionImportPreview } from '../../worker/services/questionImportService';

const ATTACHED_CSV_PATH = path.resolve(
  process.cwd(),
  'public',
  'assets',
  'aistudio',
  '02_Ngan_Hang_v001_35cau_TestTable_0bf354da.csv',
);

const EXPECTED_TABLE_SPECS: Record<
  string,
  { dataRows: number; cols: number; hasTotalRow: boolean }
> = {
  'DTH-B02-101': { dataRows: 6, cols: 3, hasTotalRow: true },
  'DTH-B05-101': { dataRows: 2, cols: 4, hasTotalRow: false },
  'DTH-B06-101': { dataRows: 5, cols: 4, hasTotalRow: true },
  'DTH-B06-102': { dataRows: 3, cols: 4, hasTotalRow: true },
  'DTH-B07-101': { dataRows: 3, cols: 2, hasTotalRow: false },
};

function csvEscapeCell(value: string): string {
  if (/[",\r\n]/.test(value)) {
    return `"${value.replace(/"/g, '""')}"`;
  }
  return value;
}

function build18ColCsvFromSeed(mode: 'escaped-newline' | 'embedded-newline'): string {
  const headers = [
    'external_code',
    'question_text',
    'option_a',
    'option_b',
    'option_c',
    'option_d',
    'correct_option',
    'explanation',
    'difficulty',
    'topic',
    'tags',
    'item_rev',
    'unit_id',
    'obj_id',
    'bloom',
    'pool',
    'ever_public',
    'review_ok',
  ];

  const lines: string[] = ['\uFEFF' + headers.join(',')];
  for (const q of EPIDEMIOLOGY_TEST_QUESTIONS) {
    const stem =
      mode === 'escaped-newline'
        ? q.stem.replace(/\n/g, '\\n')
        : q.stem;
    const explanation =
      mode === 'escaped-newline'
        ? q.explanation.replace(/\n/g, '\\n')
        : q.explanation;
    const row = [
      q.externalCode ?? q.id,
      stem,
      q.options[0]?.text ?? '',
      q.options[1]?.text ?? '',
      q.options[2]?.text ?? '',
      q.options[3]?.text ?? '',
      q.correctOptionId,
      explanation,
      q.difficulty,
      'B01',
      (q.tags ?? []).join(';'),
      '1',
      'U1',
      'O1',
      'apply',
      'test',
      'false',
      'true',
    ];
    lines.push(row.map(csvEscapeCell).join(','));
  }
  return lines.join('\r\n');
}

test('RFC-4180 CSV parser handles UTF-8 BOM, escaped quotes, literal \\n and embedded real newlines', () => {
  const sample = [
    '\uFEFFexternal_code,question_text,option_a,option_b,option_c,option_d,correct_option,explanation,difficulty,topic,tags',
    'Q-EMB-1,"Câu hỏi có ""ngoặc kép"" và bảng:\n\n| Nhóm | Số ca |\n| :--- | ---: |\n| A | 10 |\n| Tổng | 10 |","PA 1","PA 2","PA 3","PA 4",A,"Giải thích dòng 1\nDòng 2",medium,B02,"tag-1;test-table;tag-2"',
    'Q-ESC-2,"Câu hỏi 1 dòng có \\n\\n| Cột 1 | Cột 2 |\\n| :--- | :---: |\\n| X | 5 |","PA 1","PA 2","PA 3","PA 4",B,"Giải thích \\n xuống dòng",easy,B01,"tag-a; tag-b"',
  ].join('\r\n');

  const matrix = parseCsvMatrix(sample);
  assert.equal(matrix.length, 3);
  assert.equal(matrix[0][0], 'external_code');
  assert.equal(matrix[1][0], 'Q-EMB-1');
  assert.ok(matrix[1][1].includes('"ngoặc kép"'));
  assert.ok(matrix[1][1].includes('\n| Nhóm | Số ca |\n'));

  const logicalLines = splitCsvLogicalLines(sample);
  assert.equal(logicalLines.length, 3);

  const chunked = splitImportContentIntoChunks('csv', sample, 1);
  assert.equal(chunked.totalRows, 2);
  assert.equal(chunked.chunks.length, 2);
  assert.equal(parseCsvMatrix(chunked.chunks[0]).length, 2);
  assert.equal(parseCsvMatrix(chunked.chunks[1]).length, 2);

  assert.deepEqual(parseSemicolonTags('tag-1; test-table ; tag-1 ; tag-2'), [
    'tag-1',
    'test-table',
    'tag-2',
  ]);
  assert.equal(normalizeEscapedNewlines('A\\n\\nB'), 'A\n\nB');
});

test('35 epidemiology test questions contain 5 valid GFM tables with exact dimensions and no leaked escapes', () => {
  assert.equal(EPIDEMIOLOGY_TEST_QUESTIONS.length, 35);

  const tableQuestions = EPIDEMIOLOGY_TEST_QUESTIONS.filter((q) =>
    (q.tags ?? []).includes('test-table'),
  );
  assert.equal(tableQuestions.length, 5);

  for (const q of EPIDEMIOLOGY_TEST_QUESTIONS) {
    assert.ok(!q.stem.includes('\\n'), `Literal \\n leaked in ${q.externalCode}`);
    assert.ok(!q.explanation.includes('\\n'), `Literal \\n leaked in explanation of ${q.externalCode}`);
    assert.equal(q.options.length, 4);
    assert.ok(['A', 'B', 'C', 'D'].includes(q.correctOptionId));
  }

  for (const [code, spec] of Object.entries(EXPECTED_TABLE_SPECS)) {
    const q = tableQuestions.find((item) => item.externalCode === code);
    assert.ok(q, `Missing table question ${code}`);
    const tables = extractMarkdownTables(q.stem);
    assert.equal(tables.length, 1, `${code} must parse exactly 1 GFM table`);
    const table = tables[0];
    assert.equal(table.headers.length, spec.cols, `${code} header columns mismatch`);
    assert.equal(table.rows.length, spec.dataRows, `${code} data rows mismatch`);
    for (const row of table.rows) {
      assert.equal(row.length, spec.cols, `${code} row column count mismatch`);
    }
    const tokens = tokenizeGfmMarkdown(q.stem);
    const nonTableTokens = tokens.filter((t) => t.type !== 'table' && t.type !== 'space');
    for (const t of nonTableTokens) {
      const rawText = 'text' in t && typeof t.text === 'string' ? t.text : '';
      assert.ok(!rawText.includes('| ---'), `Raw markdown table leaked in ${code}`);
    }
    const lastRow = table.rows[table.rows.length - 1].map((text) => ({ text }));
    assert.equal(isSummaryTableRow(lastRow), spec.hasTotalRow, `${code} summary row check`);
  }
});

test('GFM Markdown sanitizer neutralizes XSS payloads and unsafe link schemes while preserving Vietnamese text', () => {
  const payload =
    'Nghiên cứu p < 0.05 <script>alert("xss")</script> <img src=x onerror=alert(1)> [Bấm](javascript:alert(1)) [Tài liệu](https://tdy.io.vn)';
  const normalized = normalizeMarkdownInput(payload);
  assert.ok(!normalized.includes('<script>'));
  assert.ok(!normalized.includes('alert("xss")'));
  assert.ok(normalized.includes('p < 0.05'));

  const tokens = tokenizeGfmMarkdown(payload);
  const serialized = JSON.stringify(tokens);
  assert.ok(!serialized.includes('alert(\\"xss\\")'));

  assert.equal(isSafeMarkdownHref('https://tdy.io.vn'), true);
  assert.equal(isSafeMarkdownHref('http://example.org'), true);
  assert.equal(isSafeMarkdownHref('mailto:test@tdy.io.vn'), true);
  assert.equal(isSafeMarkdownHref('/catalog'), true);
  assert.equal(isSafeMarkdownHref('javascript:alert(1)'), false);
  assert.equal(isSafeMarkdownHref('data:text/html,<script>alert(1)</script>'), false);
  assert.equal(isSafeMarkdownHref('//evil.example'), false);
});

test('QuestionImportService validates 18-column CSV (both escaped \\n and real newline modes) and flat JSON', () => {
  const topicsById = new Map([['topic-dth-test-table', { id: 'topic-dth-test-table' }]]);

  for (const mode of ['escaped-newline', 'embedded-newline'] as const) {
    const csv = build18ColCsvFromSeed(mode);
    const preview = validateAndBuildQuestionImportPreview({
      format: 'csv',
      content: csv,
      defaultTopicId: 'topic-dth-test-table',
      topicsById,
      existingExternalCodes: new Set(),
    });
    assert.equal(preview.totalRows, 35, `Mode ${mode}: expected 35 rows`);
    assert.equal(preview.validCount, 35, `Mode ${mode}: expected 35 valid rows`);
    assert.equal(preview.invalidCount, 0);

    const b02 = preview.rows.find((r) => r.externalCode === 'DTH-B02-101');
    assert.ok(b02?.normalized);
    assert.equal(extractMarkdownTables(b02.normalized.stem).length, 1);
    assert.ok(b02.tags?.includes('test-table'));
  }

  // Flat JSON equivalent (using question_text, option_a..d, correct_option, topic, tags)
  const flatJson = JSON.stringify(
    EPIDEMIOLOGY_TEST_QUESTIONS.slice(0, 5).map((q) => ({
      external_code: q.externalCode,
      question_text: q.stem.replace(/\n/g, '\\n'),
      option_a: q.options[0].text,
      option_b: q.options[1].text,
      option_c: q.options[2].text,
      option_d: q.options[3].text,
      correct_option: q.correctOptionId,
      explanation: q.explanation,
      difficulty: q.difficulty,
      topic: 'B02',
      tags: (q.tags ?? []).join(';'),
    })),
  );

  const jsonPreview = validateAndBuildQuestionImportPreview({
    format: 'json',
    content: flatJson,
    defaultTopicId: 'topic-dth-test-table',
    topicsById,
    existingExternalCodes: new Set(),
  });
  assert.equal(jsonPreview.validCount, 5);
  assert.equal(jsonPreview.invalidCount, 0);
});

test('Local D1 end-to-end import of 35 epidemiology CSV rows, round-trip verification, and quiz grading', async () => {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("ok"); } }',
      d1Databases: { DB: `dth-35-d1-${crypto.randomUUID()}` },
    }),
  );

  try {
    const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;
    for (const mig of [
      '0001_auth_core.sql',
      '0002_business_schema.sql',
      '0003_phase_c0_hardening.sql',
      '0004_question_import_chunk_idempotency.sql',
    ]) {
      const rawSql = fs.readFileSync(path.resolve(process.cwd(), 'migrations', mig), 'utf8');
      const statements = unstable_splitSqlQuery(rawSql)
        .map((s) => s.trim())
        .filter((s) => s.length > 0);
      if (statements.length > 0) {
        await db.batch(statements.map((sql) => db.prepare(sql)));
      }
    }

    const tokens = new Map<string, VerifiedTokenIdentity>([
      [
        'owner-tok',
        { uid: 'uid-owner', email: 'owner@tdy.local', emailVerified: true, authTime: 1_700_000_500 },
      ],
      [
        'student-tok',
        { uid: 'uid-stu', email: 'sv.dth@tdy.local', emailVerified: true, authTime: 1_700_000_500 },
      ],
    ]);
    const verifier: TokenVerifier = {
      async verifyIdToken(token: string) {
        const id = tokens.get(token);
        if (!id) throw new Error('Invalid token');
        return id;
      },
    };
    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: 'tdyquiz-test-project',
      INITIAL_OWNER_EMAIL: 'owner@tdy.local',
    };

    const callApi = async (
      urlPath: string,
      opts?: { method?: string; token?: string; body?: unknown },
    ) => {
      const headers: Record<string, string> = {};
      if (opts?.token) headers.authorization = `Bearer ${opts.token}`;
      if (opts?.body !== undefined) headers['content-type'] = 'application/json';
      const req = new Request(`https://quiz.tdy.io.vn${urlPath}`, {
        method: opts?.method ?? 'GET',
        headers,
        body: opts?.body !== undefined ? JSON.stringify(opts.body) : undefined,
      });
      const res = await handleApiRequest(req, env, { tokenVerifier: verifier, db });
      return { status: res.status, json: (await res.json()) as Record<string, unknown> };
    };

    // Bootstrap owner, class, course hierarchy, and allowlisted student
    assert.equal(
      (
        await callApi('/api/auth/bootstrap-owner', {
          method: 'POST',
          token: 'owner-tok',
          body: { confirmBootstrap: true },
        })
      ).status,
      200,
    );
    const clsRes = await callApi('/api/classes', {
      method: 'POST',
      token: 'owner-tok',
      body: { code: 'DTH26', name: 'Dịch tễ học 2026', academicYear: '2026-2027' },
    });
    assert.equal(clsRes.status, 201);
    const classId = (clsRes.json.class as { id: string }).id;

    const courseRes = await callApi('/api/owner/courses', {
      method: 'POST',
      token: 'owner-tok',
      body: { code: 'DTH-TEST', title: 'Dịch tễ học Test', classIds: [classId] },
    });
    assert.equal(courseRes.status, 201);
    const courseId = (courseRes.json.course as { id: string }).id;

    const chapRes = await callApi('/api/owner/chapters', {
      method: 'POST',
      token: 'owner-tok',
      body: { courseId, title: 'Chương 1', order: 1 },
    });
    assert.equal(chapRes.status, 201);
    const chapterId = (chapRes.json.chapter as { id: string }).id;

    const lesRes = await callApi('/api/owner/lessons', {
      method: 'POST',
      token: 'owner-tok',
      body: { chapterId, title: 'Bài 1', order: 1 },
    });
    assert.equal(lesRes.status, 201);
    const lessonId = (lesRes.json.lesson as { id: string }).id;

    const topicRes = await callApi('/api/owner/topics', {
      method: 'POST',
      token: 'owner-tok',
      body: {
        courseId,
        chapterId,
        lessonId,
        title: 'Dịch tễ học 35 câu GFM',
        defaultQuestionCount: 35,
        defaultEasyRatio: 26,
        defaultMediumRatio: 51,
        defaultHardRatio: 23,
      },
    });
    assert.equal(topicRes.status, 201);
    const topicId = (topicRes.json.topic as { id: string }).id;

    // Use the literal attached CSV file if present locally; otherwise build equivalent 18-col BOM CSV
    const csvContent = fs.existsSync(ATTACHED_CSV_PATH)
      ? fs.readFileSync(ATTACHED_CSV_PATH, 'utf8')
      : build18ColCsvFromSeed('escaped-newline');

    // Preview + Commit via real Worker API
    const previewRes = await callApi('/api/teacher/questions/import/preview', {
      method: 'POST',
      token: 'owner-tok',
      body: { format: 'csv', content: csvContent, defaultTopicId: topicId },
    });
    assert.equal(previewRes.status, 200);
    assert.equal(previewRes.json.totalRows, 35);
    assert.equal(previewRes.json.validCount, 35);
    assert.equal(previewRes.json.invalidCount, 0);

    const commitRes = await callApi('/api/teacher/questions/import/commit', {
      method: 'POST',
      token: 'owner-tok',
      body: {
        format: 'csv',
        content: csvContent,
        defaultTopicId: topicId,
        idempotencyKey: 'dth-35-roundtrip-01',
        chunkIndex: 0,
        totalChunks: 1,
        totalRows: 35,
      },
    });
    assert.equal(commitRes.status, 201);
    assert.equal(commitRes.json.importedCount, 35);
    assert.equal(commitRes.json.skippedInvalidCount, 0);

    // Round-trip read back from D1
    const listRes = await callApi(`/api/teacher/questions?topicId=${encodeURIComponent(topicId)}`, {
      token: 'owner-tok',
    });
    assert.equal(listRes.status, 200);
    const storedQuestions = listRes.json.questions as Array<{
      id: string;
      externalCode?: string;
      stem: string;
      correctOptionId: string;
      explanation: string;
      options: Array<{ id: string; text: string }>;
    }>;
    assert.equal(storedQuestions.length, 35);

    for (const [code, spec] of Object.entries(EXPECTED_TABLE_SPECS)) {
      const found = storedQuestions.find((q) => q.externalCode === code);
      assert.ok(found, `Round-trip missing ${code}`);
      assert.ok(!found.stem.includes('\\n'), `Round-trip ${code} still contains literal \\n`);
      const tables = extractMarkdownTables(found.stem);
      assert.equal(tables.length, 1);
      assert.equal(tables[0].rows.length, spec.dataRows);
      assert.equal(tables[0].headers.length, spec.cols);
    }

    // Allowlist student & take a 35-question attempt (guarantees both normal and table questions)
    const allowRes = await callApi('/api/teacher/allowlist', {
      method: 'POST',
      token: 'owner-tok',
      body: {
        email: 'sv.dth@tdy.local',
        displayName: 'SV Dịch tễ',
        classId,
        role: 'student',
        status: 'active',
      },
    });
    assert.equal(allowRes.status, 201);

    const sessionRes = await callApi('/api/auth/initialize', {
      method: 'POST',
      token: 'student-tok',
      body: {},
    });
    assert.equal(sessionRes.status, 200);
    assert.equal(sessionRes.json.status, 'active');

    const startRes = await callApi('/api/attempts/start', {
      method: 'POST',
      token: 'student-tok',
      body: {
        topicId,
        config: { questionCount: 35, ratios: { easy: 26, medium: 51, hard: 23 } },
      },
    });
    assert.equal(startRes.status, 201);
    const attemptId = (startRes.json.attempt as { id: string }).id;
    const attemptQuestions = startRes.json.questions as Array<{
      id: string;
      stem: string;
      options: Array<{ id: string; text: string }>;
    }>;
    assert.equal(attemptQuestions.length, 35);

    const answerLookup = new Map(storedQuestions.map((q) => [q.id, q]));
    const tableAttemptQ = attemptQuestions.find(
      (q) => answerLookup.get(q.id)?.externalCode === 'DTH-B02-101',
    );
    const normalAttemptQ = attemptQuestions.find(
      (q) => answerLookup.get(q.id)?.externalCode === 'DTH-B01-001',
    );
    assert.ok(tableAttemptQ && normalAttemptQ);

    const tableCorrectOpt = answerLookup.get(tableAttemptQ.id)!.correctOptionId;
    const normalWrongOpt = ['A', 'B', 'C', 'D'].find(
      (opt) => opt !== answerLookup.get(normalAttemptQ.id)!.correctOptionId,
    )!;

    // Answer 1 table question correctly + 1 normal question incorrectly
    const save1 = await callApi(`/api/attempts/${encodeURIComponent(attemptId)}/responses`, {
      method: 'PUT',
      token: 'student-tok',
      body: {
        questionId: tableAttemptQ.id,
        selectedOptionId: tableCorrectOpt,
        clientRevision: 1,
      },
    });
    assert.equal(save1.status, 200);

    const save2 = await callApi(`/api/attempts/${encodeURIComponent(attemptId)}/responses`, {
      method: 'PUT',
      token: 'student-tok',
      body: {
        questionId: normalAttemptQ.id,
        selectedOptionId: normalWrongOpt,
        clientRevision: 1,
      },
    });
    assert.equal(save2.status, 200);

    const submitRes = await callApi(`/api/attempts/${encodeURIComponent(attemptId)}/submit`, {
      method: 'POST',
      token: 'student-tok',
      body: {},
    });
    assert.equal(submitRes.status, 200);
    assert.equal(submitRes.json.totalQuestions, 35);
    assert.equal(submitRes.json.correctCount, 1);
    assert.equal(submitRes.json.incorrectCount, 1);
    assert.equal(submitRes.json.unansweredCount, 33);
    assert.equal(submitRes.json.scorePercent, Math.round((1 / 35) * 100));

    const gradedItems = submitRes.json.items as Array<{
      questionId: string;
      isCorrect: boolean;
      explanation: string;
      stem: string;
    }>;
    const gradedTable = gradedItems.find((i) => i.questionId === tableAttemptQ.id)!;
    const gradedNormal = gradedItems.find((i) => i.questionId === normalAttemptQ.id)!;
    assert.equal(gradedTable.isCorrect, true);
    assert.equal(gradedNormal.isCorrect, false);
    assert.ok(gradedTable.explanation.length > 20);
    assert.ok(gradedNormal.explanation.length > 20);
    assert.equal(extractMarkdownTables(gradedTable.stem).length, 1);
  } finally {
    await mf.dispose();
  }
});
