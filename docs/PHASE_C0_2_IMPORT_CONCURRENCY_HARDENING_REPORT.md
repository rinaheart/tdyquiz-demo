# Phase C.0.2 — Import Concurrency Hardening & Staging Identity Validation Report

- **Project:** TdyQuiz (`rinaheart/tdyquiz-demo`, branch `main`, target domain `https://quiz.tdy.io.vn`)
- **Report Date:** `2026-12-05`
- **Phase C.0.1 Baseline Commit:** `bbe70cf1a8123359c41bba166a1a9d99a751d4e1`
- **Phase C.0.1 GitHub Actions Verification:** Run #16 (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47497511081`) — **`ubuntu-latest` PASS** & **`windows-latest` PASS**
- **Phase C.0.2 Commit / CI Status:** **Unpushed local diff** *(CI for Phase C.0.2 has NOT run yet and must only be recorded after user commits & pushes)*
- **Architecture Decision (`ADR-001`):** Strictly unchanged — remains **`Proposed`**
- **Schema Integrity:** `0001_auth_core.sql`, `0002_business_schema.sql`, `0003_phase_c0_hardening.sql`, and `0004_question_import_chunk_idempotency.sql` **strictly untouched** (no migration `0005` required; **22 tables + 7 triggers** preserved)
- **Phase C.0.2 Verification Status:** **`VERIFIED_LOCAL_ONLY`**
- **Production Cutover Readiness:** **`NOT_READY`** *(remote staging load test, remote D1 migration, and production deployment have NOT been executed)*

---

## 1. Executive Summary

Phase C.0.2 closed four concrete concurrency, data-consistency, and security-validation gaps identified during source-code audit of commit `bbe70cf1a8123359c41bba166a1a9d99a751d4e1` without modifying any existing migrations (`0001`–`0004`), without expanding product scope, and without disturbing Demo Mode or Production bundle isolation:

| Priority | Workstream | Resolution Delivered | Verification Status |
|---|---|---|---|
| **P1** | **Question Import Lease Fencing** | Replaced unfenced `INSERT INTO questions` / `question_options` in `commitQuestionsImport()` with SQL-level `INSERT ... SELECT ... WHERE EXISTS (...) RETURNING ...` fenced on `(job_id, chunk_index, status='in_progress', claim_token, payload_sha256, claim_expires_at > now)`, added per-sub-batch lease renewal + `RETURNING`/`meta.changes` assertions, guarded `catch` & `finalize` paths, and added post-reclaim preview reconciliation. | **`VERIFIED_LOCAL_ONLY`** (`L8`, `L9` PASS on local Miniflare D1) |
| **P2** | **Atomic Job Summary Recomputation** | Replaced TypeScript read-compute-write (`SELECT` → loop → `UPDATE`) in `recomputeAndPersistImportJobSummary()` with a **single atomic SQL `UPDATE ... RETURNING`** aggregating live state from `question_import_job_chunks` directly in SQLite/D1. | **`VERIFIED_LOCAL_ONLY`** (`L10` deterministic interleaving barrier PASS) |
| **P2** | **Staging Runner Real Account Uniqueness** | Upgraded `scripts/loadTestStaging.ts` preflight to verify **all `CCU` tokens** via `POST /api/auth/initialize` (`status='active'`, non-empty `user.id`, strictly `CCU` distinct real `user.id`s) and `GET /api/topics` (every user can access target topic) **before** creating any attempt. | **`VERIFIED_LOCAL_ONLY`** (`Test D` PASS; `0` attempts started on refusal) |
| **P2** | **Exhaustive Token Redaction + 50/100/150 CCU Mock Coverage** | Hardened `sanitizeErrorMessage()`, `extractApiErrorSummary()`, `guardedFetchJson()`, `createGuardError()`, and `formatStagingCliError()` to redact tokens, URL-encoded tokens, `Bearer ...`, and JWTs on every HTTP/preflight/redirect/network/timeout/CLI path, and added full mock workload suites for **50, 100, and 150 CCU**. | **`VERIFIED_LOCAL_ONLY`** (`Test E` + 50/100/150 mock suites PASS; remote staging **NOT** run) |

---

## 2. Root Cause Analysis (Commit `bbe70cf`)

1. **Unfenced Question/Option Inserts During Lease Takeover (P1):**
   - In `worker/repositories/businessRepository.ts`, `commitQuestionsImport()` ran plain `INSERT INTO questions (...) VALUES (...)` and `INSERT INTO question_options (...) VALUES (...)` inside `db.batch()`, relying only on a trailing `UPDATE question_import_job_chunks ... WHERE claim_token = ?3`.
   - In SQLite/D1, an `UPDATE` matching `0` rows succeeds without raising an error and **does not roll back** prior `INSERT` statements in `db.batch()`. Consequently, if Worker A stalled past `DEFAULT_IMPORT_CHUNK_CLAIM_TTL_MS` (30s) and Worker B reclaimed the chunk with a new `claim_token`, Worker A waking up would still commit duplicate `questions` and `question_options` (especially when `external_code` is `NULL`).
   - Additionally, `catch (err)` ran `recomputeAndPersistImportJobSummary()` and wrote `QUESTION_IMPORT_PARTIAL` audit logs without verifying that `UPDATE question_import_job_chunks ... WHERE claim_token = ?3` actually matched a row.
2. **Non-Atomic Job Summary Read-Compute-Write Race (P2):**
   - `recomputeAndPersistImportJobSummary()` executed `SELECT` from `question_import_job_chunks`, summed counters in JavaScript, and ran a separate `UPDATE question_import_jobs`. When two chunks finalized concurrently across independent Worker isolates, an older isolate could overwrite a newer `'completed'` summary with its stale `'in_progress'` snapshot.
3. **Token-String Deduplication Instead of Real Account Uniqueness (P2):**
   - `scripts/loadTestStaging.ts` only checked `new Set(tokens)` (token strings) and probed `tokens[0]` during preflight. Multiple distinct JWTs belonging to the same Firebase user (or a `pending`/`blocked`/unauthorized account at index `#2..#ccu`) were not detected before workload execution started.
4. **Incomplete Token Redaction on Error Paths (P2):**
   - `guardedFetchJson()` returned raw `extractApiErrorSummary(parsed)` on HTTP non-2xx responses and raw redirect error strings without running `sanitizeErrorMessage()`. Preflight `StagingGuardError` messages and `main()` CLI error output could therefore leak a token if an upstream server reflected credentials in an error payload or `Location` header.

---

## 3. Import Lease Fencing Design (`worker/repositories/businessRepository.ts`)

Implemented purely at the SQLite/D1 statement level with **zero schema changes** (`0001`–`0004` untouched):

1. **Fenced Question Inserts (inside each atomic 8-row D1 `db.batch()`):**
   ```sql
   INSERT INTO questions (...)
   SELECT ?1, ..., ?10, ?10
   WHERE EXISTS (
     SELECT 1 FROM question_import_job_chunks c
     WHERE c.job_id = ?11 AND c.chunk_index = ?12
       AND c.status = 'in_progress'
       AND c.claim_token = ?13
       AND c.payload_sha256 = ?14
       AND (c.claim_expires_at IS NULL OR c.claim_expires_at > ?10)
   )
   RETURNING id
   ```
2. **Fenced Option Inserts (bound to BOTH parent question AND live chunk claim):**
   ```sql
   INSERT INTO question_options (question_id, option_id, option_text, sort_order)
   SELECT ?1, ?2, ?3, ?4
   WHERE EXISTS (
     SELECT 1 FROM questions q
     INNER JOIN question_import_job_chunks c
       ON c.job_id = ?5 AND c.chunk_index = ?6
      AND c.status = 'in_progress'
      AND c.claim_token = ?7
      AND c.payload_sha256 = ?8
      AND (c.claim_expires_at IS NULL OR c.claim_expires_at > ?9)
     WHERE q.id = ?1
   )
   RETURNING question_id
   ```
3. **Fenced Ledger Progress Update & Lease Renewal:**
   - The final statement of the same atomic `db.batch()` updates `committed_row_indices_json`, `imported_count`, and renews `claim_expires_at = now + DEFAULT_IMPORT_CHUNK_CLAIM_TTL_MS` (`30_000` ms) strictly under `WHERE job_id = ?1 AND chunk_index = ?2 AND status = 'in_progress' AND claim_token = ?3 AND payload_sha256 = ?8 AND (claim_expires_at IS NULL OR claim_expires_at > ?7) RETURNING id`.
   - Because all 41 statements execute in a single atomic D1 batch transaction on the primary, a superseded or expired worker produces **`0` questions, `0` options, and `0` ledger mutations** (a complete DB no-op).
4. **Strict Result & Error-Path Enforcement:**
   - Immediately after `db.batch()`, the worker verifies `ledgerChanges === 1`, `insertedQuestionsCount === batchRows.length`, and `insertedOptionsCount === expectedOptionsCount` via `RETURNING` / `meta.changes`; any mismatch throws recoverable `409 CONFLICT` (`reason: 'CHUNK_CLAIM_SUPERSEDED'`, `Retry-After: 2`).
   - In `catch (err)`, `ApiHttpError` is rethrown directly without mutating chunk/job state or writing audit logs; unexpected DB failures require `UPDATE ... WHERE status = 'in_progress' AND claim_token = ?3 RETURNING id` to return a row before updating job summary or writing `QUESTION_IMPORT_PARTIAL`.
   - Step 6 (`finalizeChunk`) enforces `status = 'in_progress' AND claim_token = ?3 AND payload_sha256 = ?6 AND (claim_expires_at IS NULL OR claim_expires_at > ?5) RETURNING id`; if 0 rows match, throws `409 CHUNK_CLAIM_SUPERSEDED` with `0` summary updates and `0` `QUESTION_IMPORTED_CSV_JSON` audit rows.
   - Post-reclaim in-memory preview reconciliation rebuilds `preview` excluding newly committed rows' `external_code`s if another worker committed sub-batches between the reclaimer's initial read and claim takeover, keeping `skipped_invalid_count` exact.

---

## 4. Atomic Job Summary Design (`recomputeAndPersistImportJobSummary`)

Replaced the two-step JavaScript `SELECT` → `UPDATE` with a **single atomic SQL `UPDATE question_import_jobs ... WHERE id = ?1 RETURNING ...`** statement (no in-memory isolate mutexes):

- `imported_count` = `COALESCE((SELECT SUM(c.imported_count) FROM question_import_job_chunks c WHERE c.job_id = ?1), 0)`
- `skipped_invalid_count` = `COALESCE((SELECT SUM(c.skipped_invalid_count) FROM question_import_job_chunks c WHERE c.job_id = ?1), 0)`
- `chunks_committed` = `COALESCE((SELECT COUNT(*) FROM question_import_job_chunks c WHERE c.job_id = ?1 AND c.status = 'committed'), 0)`
- `committed_chunk_keys_json` = `COALESCE((SELECT json_group_array(CAST(ordered.chunk_index AS TEXT)) FROM (SELECT c.chunk_index FROM question_import_job_chunks c WHERE c.job_id = ?1 AND c.status = 'committed' ORDER BY c.chunk_index ASC) ordered), '[]')`
- `status` transitions to `'completed'` **if and only if** `committed_count >= total_chunks` **AND** zero chunks have status in `('partial', 'failed', 'in_progress')`. Otherwise resolves deterministically to `'partial'`, `'failed'`, or `'in_progress'`.
- `last_chunk_index` and `updated_at` advance monotonically (`MAX`), and `errors_json` clears to `'[]'` once the live chunk state reaches `'completed'`.

Because every column is computed atomically inside SQLite at statement execution time from live `question_import_job_chunks` rows, an older Worker invocation completing its summary update *after* a newer invocation can never regress `status`, `imported_count`, `skipped_invalid_count`, or `chunks_committed`.

---

## 5. Stale-Worker Concurrency Test Results (`tests/unit/phaseC0Hardening.test.ts` — L9 & L10)

| Test | Scenario Verified Deterministically | Key Assertions | Result |
|---|---|---|---|
| **L9 — A1 (No `external_code`)** | Worker A commits rows 1..8, pauses in `afterSubBatchHook`; lease expires (`+30_000ms`); Worker B reclaims (`claimTokenB`) and pauses in `beforeSubBatchHook`; Worker A wakes up (with stale unexpired local clock) and runs sub-batch 2; then Worker B resumes and completes rows 9..12. | Worker A rejected (`409 CHUNK_CLAIM_SUPERSEDED`), wrote `0` questions, `0` options, `0` ledger changes, `0` audit logs; Worker B finished `4` remaining rows → exact `12` questions (`12` distinct stems), `48` options, `1` `QUESTION_IMPORTED_CSV_JSON` audit log; subsequent different-payload retry still returned `409 CHUNK_PAYLOAD_MISMATCH`. | **PASS** |
| **L9 — A2 (With `external_code` + option fence)** | Worker A commits rows 1..8, pauses; Worker B reclaims after 30s and completes chunk (`12/12`, `skippedInvalidCount: 0`); Worker A resumes; direct SQL test attempts fenced `INSERT INTO question_options` on Worker B's question `FENCE-EC-12` using Worker A's stale `claim_token`. | Worker A rejected (`409 CHUNK_CLAIM_SUPERSEDED`); direct stale option insert wrote `0` rows; final DB has `12` questions and `1` audit row. | **PASS** |
| **L9 — A3 (Stale finalize)** | Worker A commits all rows and pauses in `beforeFinalizeChunkHook`; lease expires; Worker B reclaims and finalizes (`chunkImportedCount: 0`, `importedCount: 2`); Worker A resumes. | Worker A rejected (`409 CHUNK_CLAIM_SUPERSEDED`); exact `2` questions and `1` audit log. | **PASS** |
| **L10 — Race 1 (2-chunk summary race)** | Flow A (Chunk 0) pauses in `beforeSummaryUpdateHook` when only 1 chunk is committed; Flow B (Chunk 1) finishes and updates job to `completed` (`imported_count: 4`, `chunks_committed: 2`); Flow A resumes and executes its summary update. | Final DB row AND Flow A result remain `status: 'completed'`, `imported_count: 4`, `chunks_committed: 2`, `committed_chunk_keys_json: '["0","1"]'`, `errors_json: '[]'`. | **PASS** |
| **L10 — Race 2 (3-chunk partial race)** | Chunk 1 fails partially (`8/10`); Chunk 0 pauses before summary update while Chunk 2 finishes; Chunk 0 resumes; Chunk 1 later recovers. | Job stays `'partial'` (`chunks_committed: 2`, `imported_count: 12`) across interleaved updates and only transitions to `'completed'` (`3/3`, `14` questions) after Chunk 1 recovers. | **PASS** |

---

## 6. Partial Recovery & Chunk Retry Test Results (`L7` & `L8`)

All existing and expanded chunk retry scenarios continue to **PASS** on local Miniflare D1:
- Identical `(idempotencyKey, chunkIndex)` retry → `201`, `deduplicated: true`, `chunkImportedCount: 0`, `0` duplicates, `0` extra audits.
- Conflicting payload on same `(idempotencyKey, chunkIndex)` → `409 CONFLICT` (`CHUNK_PAYLOAD_MISMATCH`), `0` writes.
- Mid-chunk partial failure (rows 1..8 committed, row 9 aborted via SQLite trigger) tested **both with and without `external_code`** → recoverable `409`, retry with different payload rejected (`CHUNK_PAYLOAD_MISMATCH`), retry with identical payload commits only rows 9..12 (`0` duplicates, `skippedInvalidCount: 0`).
- Retry after claim expiry → reclaims lease and resumes strictly from `committed_row_indices_json`.
- Concurrent retry on same chunk (`Promise.all`) & concurrent commits on different chunks of same job (`Promise.all`) → `0` duplicates, exact totals, single job row.

---

## 7. Staging Identity Validation (`scripts/loadTestStaging.ts` — Test D)

Before creating **any** practice attempt (`/api/attempts/start`), `runStagingLoadTest()` now executes a mandatory 4-stage preflight (with bounded concurrency `20`):

1. `GET /api/health` (`200`, `ok === true`).
2. `GET /api/ready` (`200`, `ready === true`).
3. `POST /api/auth/initialize` for **every single token (`1..CCU`)**:
   - Enforces `status === 'active'` (and `user.accessStatus === 'active'` when present).
   - Extracts real `user.id` from response contract (refuses with `STAGING_USER_ID_MISSING` if absent).
   - Enforces `firstAccountByUserId.size === config.ccu` (refuses with `DUPLICATE_STAGING_USER_ID` if any two distinct token strings resolve to the same `user.id`).
   - Never creates accounts, grants permissions, or bootstraps Owner.
4. `GET /api/topics` for **every single user (`1..CCU`)**:
   - Confirms every user can access `targetTopicId` and that published questions exist (refuses with `STAGING_TOPIC_ACCESS_DENIED` / `STAGING_QUESTIONS_NOT_READY` if any account lacks access).

**Test D Verification (`tests/unit/loadTestStaging.test.ts` — PASS, `0` attempts started on every refusal):**
- 50 distinct token strings resolving to 1 shared `user.id` → `REFUSED` (`DUPLICATE_STAGING_USER_ID`), `startAttemptCalls === 0`.
- 50 distinct token strings with 49 unique `user.id`s (2 sharing 1 ID) → `REFUSED` (`DUPLICATE_STAGING_USER_ID`), `startAttemptCalls === 0`.
- Account `#37` `pending` → `REFUSED` (`STAGING_ACCOUNT_NOT_READY`), `startAttemptCalls === 0`.
- Account `#49` `blocked` → `REFUSED` (`STAGING_ACCOUNT_NOT_READY`), `startAttemptCalls === 0`.
- Account `#42` missing target topic access → `REFUSED` (`STAGING_TOPIC_ACCESS_DENIED`), `startAttemptCalls === 0`.
- Account `#15` missing `user.id` in `/api/auth/initialize` response → `REFUSED` (`STAGING_USER_ID_MISSING`), `startAttemptCalls === 0`.
- 50 distinct tokens mapping to 50 distinct active `user.id`s with topic access → preflight `PASS`, `distinctUserIdsVerified === 50`, `startAttemptCalls === 50`.

---

## 8. Token Redaction Audit (`scripts/loadTestStaging.ts` — Test E)

Audited and sanitized **every** error and output path:
- `sanitizeErrorMessage()` redacts all exact token strings (sorted longest-first), `encodeURIComponent(token)` variants, `Bearer <credential>` patterns, and 3-segment JWT patterns (`eyJ...`).
- `extractApiErrorSummary()` sanitizes server JSON `error` / `error.message` and caps summary length to 240 characters before attaching to `HttpCallOutcome.errorMessage`.
- `guardedFetchJson()` sanitizes all error branches: `redirect` (`Location`), unexpected response origin, non-JSON parse failure, HTTP non-2xx error, `timeout`, and `network` errors.
- `createGuardError()` sanitizes both `StagingGuardError.message` and `guidance`.
- `formatStagingCliError()` + `extractTokensFromEnvForRedaction()` sanitize CLI `stderr` output even when config validation or unexpected exceptions occur; `main()` also sanitizes `stdout` JSON report output.

**Test E Verification (`tests/unit/loadTestStaging.test.ts` — PASS):**
Simulated synthetic JWT + synthetic bearer tokens intentionally reflected verbatim by mock server responses on `/api/auth/initialize`, `/api/topics`, workload `/api/attempts/:id/submit` (`500`), `302` redirect `Location` query string, network error throws, and unexpected CLI error formatting — **zero synthetic tokens appeared** in any thrown error, JSON report, or formatted CLI output.

---

## 9. 50 / 100 / 150 CCU Mock Workload Metrics (`tests/unit/loadTestStaging.test.ts`)

*Disclaimer: The metrics below are from **offline dependency-injected mock `fetch` tests** (`tests/unit/loadTestStaging.test.ts`, synthetic tokens only). They prove runner orchestration, identity validation, metric aggregation, and zero token leakage at 50/100/150 CCU — they are **NOT** remote Cloudflare staging latency measurements.*

| CCU Level | Distinct `user.id` Verified | Attempts Created | Attempts Submitted | Valid Results | Total Workload Requests | HTTP `200` / `201` | Failures / Data / FK Errors | Token Leaks | Mock Status | Remote Staging Status |
|---|---|---|---|---|---|---|---|---|---|---|
| **50 CCU** | `50` | `50` | `50` | `50` | `350` | `300` / `50` | `0` / `0` / `0` | `0` | **PASS** | **NOT EXECUTED** |
| **100 CCU** | `100` | `100` | `100` | `100` | `700` | `600` / `100` | `0` / `0` / `0` | `0` | **PASS** | **NOT EXECUTED** |
| **150 CCU** | `150` | `150` | `150` | `150` | `1050` | `900` / `150` | `0` / `0` / `0` | `0` | **PASS** | **NOT EXECUTED** |

*(Total execution time for all 6 suites in `tests/unit/loadTestStaging.test.ts`, including 50/100/150 mock workloads and timeout/error/redaction suites: `1095.37ms`, 6/6 PASS.)*

---

## 10. Migration Changes

**None required (`0` new migrations).**
- `migrations/0001_auth_core.sql` — untouched.
- `migrations/0002_business_schema.sql` — untouched.
- `migrations/0003_phase_c0_hardening.sql` — untouched.
- `migrations/0004_question_import_chunk_idempotency.sql` — untouched.
- SQLite/D1 schema remains **22 tables + 7 triggers** with `PRAGMA foreign_key_check = 0` verified in `restore:drill:local` (both clean `0001`–`0004` restore and upgrade paths `0001+0002 -> 0003 -> 0004` & `0001+0002+0003 -> 0004`).

---

## 11. Local Verification Matrix

All 11 local verification commands (plus fail-closed production build negative check) were executed on the final workspace state. Zero remote staging, remote migration, deploy, Cloudflare/Firebase write, or Git CLI commands were executed.

| # | Command | Exit Code | Status | Observed Evidence |
|---|---|---|---|---|
| 1 | `bun install --frozen-lockfile` | `0` | **PASS** | `Checked 342 installs across 474 packages (no changes)` |
| 2 | `bun run lint` | `0` | **PASS** | `tsc --noEmit` — `0` errors |
| 3 | `bun run verify:config` | `0` | **PASS** | All 6 checks `true` (`wranglerProductionTemplate`, `packageScripts`, `envExample`, `migration0003`, `migration0004`, `ciWorkflow`), `errors: []` |
| 4 | `bun run d1:migrate:local` | `0` | **PASS** | Local D1 up-to-date across `0001`–`0004` (`No migrations to apply!`) |
| 5 | `bun run test` | `0` | **PASS** | **93 total, 93 passed, 0 failed, 0 skipped** across 14 test files (incl. `L8`, `L9`, `L10`, `loadTestStaging.test.ts` 6/6, `productionServices.test.ts`, and Demo Mode services) |
| 6 | `bun run restore:drill:local` | `0` | **PASS** | `tableCount: 22`, `triggerCount: 7`, `foreignKeyViolations: 0`, `restoredStatements: 26`, `upgradePathVerified: true`, `upgradeFrom0003To0004Verified: true`, `snapshotVerified: true`, `immutabilityTriggersVerified: true` |
| 7a | `bun run build:production` *(without env — negative check)* | `1` | **PASS (Fail-closed)** | Rejected missing `VITE_FIREBASE_*` env vars before bundling |
| 7b | `bun run build:production` *(controlled CI dummy Firebase env)* | `0` | **PASS** | `1711 modules transformed`, `dist/assets/index-CUMIpmYm.js` (`852.39 kB`, `gzip: 223.85 kB`) |
| 8 | `bun run verify:bundle:production` | `0` | **PASS** | `checkedFiles: 3`, `sourceMapFilesCount: 0`, `sentinelCount: 31`, `violations: []` |
| 9 | `bun run build:demo` | `0` | **PASS** | `1716 modules transformed`, `dist/assets/index-2L3C98l5.js` (`963.61 kB`, `gzip: 252.74 kB`) — Demo Mode intact |
| 10 | `bun run smoke:worker` | `0` | **PASS** | `/api/health` 200, `/api/auth/session` 401/405, `/api/auth/bootstrap-owner` 401/405, unknown `/api/*` 404 JSON, `/login` + JS/CSS 200, `cleanup.stopped: true` |
| 11 | `bun run load:test:local` | `0` | **PASS** | `15` CCU local Miniflare smoke: `120` requests / `0` errors, `totalAttempts: 15`, `submittedAttempts: 15`, `resultsCount: 15`, `duplicateResultsCount: 0`, `foreignKeyViolations: 0` |

---

## 12. Remaining Risks

1. **Unpushed Phase C.0.2 Diff (CI Pending):** Phase C.0.2 changes are `VERIFIED_LOCAL_ONLY` on Linux in this IDE and have not yet been committed, pushed, or executed on GitHub Actions (`ubuntu-latest` + `windows-latest`).
2. **Remote Staging Load Telemetry Missing:** `bun run load:test:staging` has been verified against offline mocks at 50/100/150 CCU, **not** against real Cloudflare Workers + remote Cloudflare D1 + real Firebase Auth JWKS latency/throttling at 50/100/150 CCU.
3. **Production Infrastructure Not Yet Provisioned/Verified:** Firebase Auth authorized domain (`quiz.tdy.io.vn`), Cloudflare D1 production instance, `INITIAL_OWNER_EMAIL` secret, remote migrations (`0001`–`0004`), Custom Domain DNS/TLS (`quiz.tdy.io.vn`), and Owner bootstrap have not yet been executed.
4. **ADR-001 Remains `Proposed`:** Architecture decision sign-off remains open until the team accepts ADR-001.

---

## 13. Production Readiness Decision

- **Phase C.0.2 Code & Local Hardening Status:** **`VERIFIED_LOCAL_ONLY`**
- **Overall Production Cutover Decision:** **`NOT_READY`**

Production cutover MUST wait until the user completes:
1. Review, commit, and push Phase C.0.2 on `main` → verify GitHub Actions (`ubuntu-latest` + `windows-latest`) PASS.
2. Execute `bun run load:test:staging` against an allowlisted staging deployment with `50 / 100 / 150` distinct pre-provisioned staging student accounts and record real latency/error telemetry.
3. Complete Firebase & Cloudflare production provisioning, DNS/CNAME check on `quiz.tdy.io.vn`, `bun run d1:migrate:remote` (`0001`–`0004`), `wrangler deploy`, `/api/health` + `/api/ready` checks, and Owner bootstrap per `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`.

---

## 14. Modified & Created Files

### Modified
- `worker/repositories/businessRepository.ts` — SQL-level lease fencing (`INSERT ... SELECT ... WHERE EXISTS (...) RETURNING ...`) for `questions` and `question_options`, fenced ledger progress update + lease renewal + `RETURNING`/`meta.changes` verification, safe stale-worker `catch` & `finalize` paths, post-reclaim preview reconciliation, single-statement atomic SQL `recomputeAndPersistImportJobSummary()`, and optional test hooks.
- `scripts/loadTestStaging.ts` — Full preflight validation across all `CCU` tokens (`POST /api/auth/initialize` active status + distinct real `user.id` uniqueness + `GET /api/topics` per-account access) before creating any attempt; comprehensive token redaction across all HTTP, preflight, redirect, timeout, network, report, and CLI error paths; `distinctUserIdsVerified` report metric.
- `tests/unit/phaseC0Hardening.test.ts` — Added `L9` (Test A: deterministic stale-worker lease fencing with/without `external_code`, direct option fence, stale finalize) and `L10` (Test B: deterministic multi-chunk atomic summary race & partial-status non-regression).
- `tests/unit/loadTestStaging.test.ts` — Added `Test D` (real user ID uniqueness, pending/blocked/topic-denied/missing-ID refusals with `0` attempts created), `Test E` (exhaustive reflected-token redaction across all error paths & CLI formatting), and full `50 / 100 / 150` CCU mock workload suites.
- `docs/API_CONTRACT.md` — Synced `v1.1.2` Question Import SQL lease fencing & atomic job summary behavior.
- `docs/PRODUCTION_OPERATIONS_RUNBOOK.md` — Synced import lease fencing, atomic summary, staging real-identity preflight, token redaction, and mock vs remote staging status.
- `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md` — Synced Phase C.0.2 import fencing and staging preflight preparation notes.
- `docs/PHASE_C0_1_VERIFICATION_CLOSURE_REPORT.md` — Recorded pushed C.0.1 commit `bbe70cf1a8123359c41bba166a1a9d99a751d4e1` and GitHub Actions Run #16 (`47497511081`, Ubuntu + Windows PASS) as `VERIFIED_LOCAL_AND_CI`, and cross-referenced unpushed Phase C.0.2.

### Created
- `docs/PHASE_C0_2_IMPORT_CONCURRENCY_HARDENING_REPORT.md` — This Phase C.0.2 hardening and verification closure report.
