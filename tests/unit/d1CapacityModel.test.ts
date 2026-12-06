import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  D1_FREE_DAILY_ROWS_WRITTEN_LIMIT,
  estimateAttemptRowsWritten,
  estimateQuestionImportRowsWritten,
  WORKERS_PAID_PLAN_INFO,
} from '../../scripts/d1CapacityModel';

test('GL45-04: Reconciled D1 import & attempt write arithmetic matches actual SQL + index schema and stays synced across runbooks', () => {
  // 1. Attempt arithmetic (base + PK/secondary index writes)
  const q10 = estimateAttemptRowsWritten({ questionCount: 10, totalResponseSaves: 13 });
  assert.equal(q10.baseRowsWritten, 27);
  assert.equal(q10.indexRowsWritten, 40);
  assert.equal(q10.totalRowsWritten, 67);
  assert.equal(q10.workerRequests, 16);

  const q20Normal = estimateAttemptRowsWritten({ questionCount: 20, totalResponseSaves: 25 });
  assert.equal(q20Normal.baseRowsWritten, 49);
  assert.equal(q20Normal.indexRowsWritten, 70);
  assert.equal(q20Normal.totalRowsWritten, 119);
  assert.equal(q20Normal.workerRequests, 28);

  const q20High = estimateAttemptRowsWritten({ questionCount: 20, totalResponseSaves: 40 });
  assert.equal(q20High.baseRowsWritten, 64);
  assert.equal(q20High.indexRowsWritten, 70);
  assert.equal(q20High.totalRowsWritten, 134);
  assert.equal(q20High.workerRequests, 43);

  // 2. Question import exact SQL arithmetic (N=100 & N=500)
  //    Base = 5N + 4C + B + 1; Index = 7N + 8C + 3; Total = 12N + 12C + B + 4
  const import100 = estimateQuestionImportRowsWritten({ questionCount: 100 });
  assert.equal(import100.chunkCount, 3);
  assert.equal(import100.subBatchCount, 13);
  assert.equal(import100.baseRowsWritten, 526);
  assert.equal(import100.indexRowsWritten, 727);
  assert.equal(import100.totalRowsWritten, 1253);
  assert.equal(import100.subBatchBatchRowsWritten, 1213);

  const import500 = estimateQuestionImportRowsWritten({ questionCount: 500 });
  assert.equal(import500.chunkCount, 13);
  assert.equal(import500.subBatchCount, 63);
  assert.equal(import500.baseRowsWritten, 2616);
  assert.equal(import500.indexRowsWritten, 3607);
  assert.equal(import500.totalRowsWritten, 6223);

  // 3. Daily projection check for 300 SV * 2 * 20 Qs + 500 import -> 77,923 (~77.9% of 100,000)
  const daily300x2x20 = 300 * (2 * q20Normal.totalRowsWritten + 1);
  assert.equal(daily300x2x20, 71700);
  assert.equal(daily300x2x20 + import500.totalRowsWritten, 77923);
  assert.equal(
    Math.round(((daily300x2x20 + import500.totalRowsWritten) / D1_FREE_DAILY_ROWS_WRITTEN_LIMIT) * 100),
    78,
  );

  // 4. Verify Workers Paid baseline constants & no drifted ~1.255 / ~6.270 prose across runbooks
  assert.equal(WORKERS_PAID_PLAN_INFO.minimumMonthlyUsd, 5);
  assert.equal(WORKERS_PAID_PLAN_INFO.includedMonthlyRowsWritten, 50_000_000);
  assert.equal(WORKERS_PAID_PLAN_INFO.includedMonthlyRowsRead, 25_000_000_000);
  assert.equal(WORKERS_PAID_PLAN_INFO.overagesBilledSeparately, true);

  const docsToCheck = [
    'docs/PRODUCTION_MONITORING_RUNBOOK.md',
    'docs/GL44_IMPLEMENTATION_REPORT.md',
    'docs/QUESTION_BANK_100_STAGING_ACCEPTANCE.md',
  ];
  for (const relPath of docsToCheck) {
    const content = fs.readFileSync(path.resolve(process.cwd(), relPath), 'utf-8');
    assert.equal(
      /1[.,]255|6[.,]270/.test(content),
      false,
      `Found drifted import arithmetic (~1.255 or ~6.270) in ${relPath}`,
    );
  }
});
