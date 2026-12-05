# Phase C.0.1 Verification Closure Report

- **Project:** TdyQuiz (`rinaheart/tdyquiz-demo`, branch `main`, target domain `https://quiz.tdy.io.vn`)
- **Report Date:** `2026-12-05`
- **Phase C.0 Baseline Commit:** `3b8de06028c99d73363b5a81c1d5e556514c3b9c` (GitHub Actions Run #15 `https://github.com/rinaheart/tdyquiz-demo/actions/runs/47488947146` — `ubuntu-latest` PASS & `windows-latest` PASS)
- **Phase C.0.1 Pushed Commit:** `bbe70cf1a8123359c41bba166a1a9d99a751d4e1`
- **Phase C.0.1 GitHub Actions Verification:** Run #16 (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47497511081`) — **`ubuntu-latest` PASS** & **`windows-latest` PASS**
- **Architecture Decision (`ADR-001`):** Strictly unchanged — remains **`Proposed`**
- **Schema Integrity:** `0001_auth_core.sql`, `0002_business_schema.sql`, and `0003_phase_c0_hardening.sql` strictly untouched; forward-only `0004_question_import_chunk_idempotency.sql` added (**22 tables + 7 triggers**)
- **Phase C.0.1 Final Status:** **`VERIFIED_LOCAL_AND_CI`** *(Commit `bbe70cf1a8123359c41bba166a1a9d99a751d4e1` passed both Ubuntu and Windows CI in Run #16; follow-up concurrency & staging-identity hardening is tracked in `docs/PHASE_C0_2_IMPORT_CONCURRENCY_HARDENING_REPORT.md`, which is currently unpushed `VERIFIED_LOCAL_ONLY`. Remote staging & production remain unexecuted/undeployed.)*

---

## 1. Executive Closure Summary

Phase C.0.1 closed all verification, runtime consistency, idempotency, and documentation discrepancies identified after Phase C.0 without expanding product scope or disturbing Demo Mode / Production bundle isolation:

| Workstream | Gap Audited | Resolution Delivered | Verification Evidence |
|---|---|---|---|
| **A — Staging Load Test Runner** | `scripts/loadTestStaging.ts` only checked env vars and printed `READY_FOR_STAGING_EXECUTION` without sending HTTP traffic. | Upgraded `scripts/loadTestStaging.ts` into a real, strictly guarded HTTPS staging load runner supporting **50 / 100 / 150 CCU** (never run in CI or during this task). | `tests/unit/loadTestStaging.test.ts` (4 suites / 15+ guard & mock-server scenarios PASS; zero real network calls, zero real tokens). |
| **B — Attempt Finalization Lease** | Source code used `DEFAULT_SUBMISSION_LEASE_TTL_MS = 15_000` while Phase C.0 docs stated 30 seconds. | Unified constant to **`30_000` ms (30s)** with `Retry-After: 3` + `details.leaseTtlSeconds = 30` and stale-worker `LEASE_TOKEN_SUPERSEDED` rejection. | `tests/unit/phaseC0Hardening.test.ts` (expanded L2 verifying 29.999s block, 30.000s reclaim, stale-worker rejection via `beforeFinalizeHook`, save/flag block, single result, crash recovery). |
| **C — Question Import Idempotency** | Docs referenced nonexistent `jobId`/`chunkKey` fields; backend deduplicated `(idempotencyKey, chunkIndex)` without checking payload content hash. | Added forward-only `migrations/0004_question_import_chunk_idempotency.sql` (`question_import_job_chunks`) enforcing server-computed canonical SHA-256 (`payload_sha256`), `409 CHUNK_PAYLOAD_MISMATCH` on modified payload, atomic concurrency claim, and duplicate-free partial recovery (`committed_row_indices_json`). | `tests/unit/phaseC0Hardening.test.ts` (L8 covering all 10 scenarios) + `tests/unit/productionServices.test.ts` (non-retry on `409 CHUNK_PAYLOAD_MISMATCH`) + `restore:drill:local` (clean + `0003 -> 0004` upgrade). |
| **D — Documentation Reconciliation** | Docs contained stale pre-push CI status, `21` tables count, `jobId`/`chunkKey` wording, and stub runner description. | Reconciled 8 docs (`PHASE_C0_FINAL_HARDENING_REPORT.md`, `API_CONTRACT.md`, `DATA_MODEL_PROPOSAL.md`, `MVP_COMPLETION_REPORT.md`, `PRODUCTION_SECURITY_MODEL.md`, `PRODUCTION_ROADMAP.md`, `PRODUCTION_DEPLOYMENT_RUNBOOK.md`, `PRODUCTION_OPERATIONS_RUNBOOK.md`) while keeping `ADR-001` as `Proposed`. | Cross-checked via `grep` across `docs/` and `bun run verify:config`. |
| **E — Custom Domain Operational Check** | Needed explicit Cloudflare Custom Domain operational checklist (zone ownership, conflicting CNAME removal, TLS/DNS auto-provisioning vs Worker Route). | Preserved `wrangler.production.jsonc.example` (`custom_domain: true`) untouched and added complete operational checklists in deployment & operations runbooks. | `bun run verify:config` (`wranglerProductionTemplate: true`) + `productionServices.test.ts` (`validateWranglerProductionConfig`). |
| **F — Local Verification & Closure Report** | Needed full clean-DB + upgrade-DB + test + bundle + smoke verification on final state. | Executed all 12 local verification commands (zero remote writes, zero staging/production traffic). | **89/89 tests PASS**, `22` tables / `7` triggers / `0` FK errors, `0` bundle violations. |

---

## 2. Workstream A — Staging Load Test Runner

### 2.1 Audit Finding
In Phase C.0, `scripts/loadTestStaging.ts` only validated environment variables and printed `READY_FOR_STAGING_EXECUTION` without executing any HTTP workload. All docs have been reconciled so it is never mislabeled prior to implementation.

### 2.2 Implementation (`scripts/loadTestStaging.ts`)
Implemented a real, guarded HTTPS staging load test runner supporting **`LOAD_TEST_CCU ∈ {50, 100, 150}`** with non-bypassable safety controls:
- **Target & Hostname Enforcement:**
  - Requires `LOAD_TEST_TARGET=staging` and a valid `https://` `LOAD_TEST_BASE_URL` (no default production URL).
  - Hostname MUST match `LOAD_TEST_STAGING_ALLOWLIST` explicitly.
  - Hard-blocks `quiz.tdy.io.vn`, `tdy.io.vn`, and **every subdomain `*.tdy.io.vn`** (in both base URL and allowlist).
  - Uses `redirect: 'manual'` on every `fetch` call and immediately fails on any `3xx` redirect to prevent cross-host redirection.
- **Token & Pre-Provisioned Data Hygiene:**
  - Parses `LOAD_TEST_TOKENS_JSON`, rejects malformed JSON, empty/non-string entries, duplicate tokens, or fewer than `CCU` distinct test accounts.
  - Never prints or logs Firebase ID tokens (sanitizes/redacts token strings from all error output).
  - Never bootstraps Owner, never creates classes/courses/topics/questions, and never runs in `.github/workflows/ci.yml` (enforced by `scripts/verifyDeploymentConfig.ts`).
- **Preflight Checks & Workload:**
  1. `GET /api/health` (`200`, `{"ok":true}`)
  2. `GET /api/ready` (`200`, `ready === true`)
  3. Validates pre-provisioned test user sessions (`POST /api/auth/initialize` expecting `status === 'active'`) and target staging topic (`GET /api/topics` with sufficient published questions). Refuses to execute with actionable setup guidance if staging data/accounts are missing.
  4. Executes concurrent student workflow per CCU (`POST /api/attempts/start` → sequential valid `PUT /api/attempts/:attemptId/responses` autosaves → `POST /api/attempts/:attemptId/submit` → result validation `totalQuestions`, `correct + incorrect + unanswered === totalQuestions`, `scorePercent`).
  5. Collects timeout (`AbortController`), network/HTTP error counts, HTTP status histogram, `p50`/`p95`/`p99`/`max` latency, total elapsed time, attempts created/submitted, valid results, and detectable data/FK error counts.

### 2.3 Runner Classification & Safety Boundary
| Command | Classification | Execution Status |
|---|---|---|
| `bun run load:test:local` | **Local Concurrency Smoke Test** (Miniflare + local D1, 15 in-process students) | **PASS** (Verified locally) |
| `bun run load:test:staging` | **Remote Staging Load Test Runner** (`50 / 100 / 150` CCU over HTTPS to allowlisted staging only) | **Unit-tested via mock fetch (`PASS`); remote staging execution `PENDING` user run** |
| Production (`quiz.tdy.io.vn`) | **Forbidden Load Test Target** (hard-blocked by `isForbiddenProductionHostname`) | **NEVER RUN** |

### 2.4 Unit Test Evidence (`tests/unit/loadTestStaging.test.ts`)
All 4 test groups (`100%` offline via dependency-injected mock `fetch`, synthetic non-real tokens `synthetic-staging-tok-*`) passed:
- Missing/invalid `LOAD_TEST_TARGET`, HTTP URL, malformed URL, non-allowlisted host, exact production host `quiz.tdy.io.vn`, apex `tdy.io.vn`, and subdomains (`staging.tdy.io.vn`).
- Malformed `LOAD_TEST_TOKENS_JSON`, empty/non-string tokens, duplicate tokens, insufficient token count for `50/100/150` CCU, and zero token leakage in errors/logs.
- Redirect (`302`) rejection, failed `/api/health`, unready `/api/ready` (`ready: false`), missing pre-provisioned topic/accounts refusal.
- Mock staging server 50 CCU full workload execution with complete metrics output + API error, FK-error detection, and timeout handling.

---

## 3. Workstream B — Attempt Finalization Lease Unification

### 3.1 Technical Decision: **`DEFAULT_SUBMISSION_LEASE_TTL_MS = 30_000` (30 Seconds)**
- **Rationale:** Matches the Phase C.0 architecture design, stays comfortably within Cloudflare Workers standard request wall-time limits under 100–150 CCU D1 serialization peaks (avoiding premature stale-worker takeover during legitimate slow D1 batches), while capping crash recovery wait to a bounded 30 seconds.
- **Synchronized Everywhere:**
  - Constant exported in `worker/repositories/businessRepository.ts`: `export const DEFAULT_SUBMISSION_LEASE_TTL_MS = 30_000;`
  - Error contract & retry guidance: `409 ATTEMPT_FINALIZING` includes HTTP header `Retry-After: 3`, `details.leaseTtlSeconds = 30`, and clear Vietnamese recovery message.
  - Stale-worker finalization guard: final `db.batch()` checks `WHERE ... AND submission_lease_token = ?4` on `attempts` and `WHERE ... AND a.status = 'submitted' AND a.submission_lease_token = ?13` on `attempt_results`; if superseded by a newer worker before completion, rejects with `409 ATTEMPT_FINALIZING` (`details.reason = 'LEASE_TOKEN_SUPERSEDED'`) without writing partial or duplicate results.
  - Updated in `docs/API_CONTRACT.md`, `docs/PRODUCTION_OPERATIONS_RUNBOOK.md`, `docs/DATA_MODEL_PROPOSAL.md`, and `docs/PHASE_C0_FINAL_HARDENING_REPORT.md`.

### 3.2 Proof Tests (`tests/unit/phaseC0Hardening.test.ts` — L2)
Verified with deterministic `nowMs` clock injection:
1. `DEFAULT_SUBMISSION_LEASE_TTL_MS === 30_000`.
2. Unexpired lease (`t0 + 29_999ms`, `maxWaitPolls: 0`): second submit cannot claim lease → `409 ATTEMPT_FINALIZING`, `Retry-After: 3`, `details.leaseTtlSeconds === 30`.
3. Expired lease (`t0 + 30_000ms`): concurrent retries reclaim lease and converge to one identical result.
4. Stale worker rejection (`beforeFinalizeHook`): Worker A claims at `t0`, pauses before finalize; Worker B reclaims at `t0 + 30_000ms`; when Worker A resumes, it writes `0` rows to `attempt_results`, leaves `attempts.status = 'in_progress'`, and rejects with `409 ATTEMPT_FINALIZING` (`LEASE_TOKEN_SUPERSEDED`); subsequent recovery worker produces the single authoritative `attempt_results` row.
5. Autosave (`PUT /responses`) and flag (`POST /flags`) both fail with `409 ATTEMPT_NOT_IN_PROGRESS` during active finalization lease and after crash before reclaim.
6. Repeated submits are idempotent (identical `submittedAt`, `scorePercent`) with exactly `1` `attempt_results` row.
7. Crash after claim (`failAfterLeaseAcquire: true`) recovers cleanly after 30s expiry.

---

## 4. Workstream C — Question Import Chunk Content-Hash Idempotency

### 4.1 Audit & Schema Design (Forward-Only Migration `0004`)
- `migrations/0001_auth_core.sql`, `migrations/0002_business_schema.sql`, and `migrations/0003_phase_c0_hardening.sql` were **not modified**.
- Created forward-only `migrations/0004_question_import_chunk_idempotency.sql` adding Table #22 `question_import_job_chunks`:
  - `UNIQUE (job_id, chunk_index)` with `FOREIGN KEY (job_id) REFERENCES question_import_jobs(id) ON DELETE CASCADE`
  - `payload_sha256 TEXT NOT NULL`: server-computed SHA-256 over canonical normalized chunk input (`format`, `defaultTopicId`, canonicalized row array)
  - `status IN ('in_progress', 'committed', 'partial', 'failed')`, `claim_token`, `claim_expires_at` for atomic concurrent chunk claim/reclaim
  - `committed_row_indices_json TEXT NOT NULL DEFAULT '[]'` updated atomically inside each 8-row sub-batch transaction so mid-chunk partial failure recovery skips already-committed rows cleanly **both with and without `external_code`**
  - Index: `IDX_question_import_job_chunks_job_status (job_id, status, chunk_index)`
- `GET /api/ready` (`worker/api/businessRoutes.ts` & `checkDatabaseReadiness`) now checks all **22 tables**, **7 triggers**, `schema0003`, and `schema0004`.
- Client (`src/services/production/apiDataService.ts`) never retries non-recoverable `409 CONFLICT` (`CHUNK_PAYLOAD_MISMATCH` / `JOB_PARAMS_MISMATCH`) and preserves structured `ApiClientError` when chunk 0 fails.

### 4.2 Proof Tests (`tests/unit/phaseC0Hardening.test.ts` — L8 & `tests/unit/productionServices.test.ts`)
All 10 required scenarios verified on local Miniflare D1:
1. Same `(idempotencyKey, chunkIndex)` + identical payload → `201`, `deduplicated: true`, `chunkImportedCount: 0`, 0 duplicate questions, 0 extra audit logs.
2. Same `(idempotencyKey, chunkIndex)` + **different payload** → `409 CONFLICT` (`reason: 'CHUNK_PAYLOAD_MISMATCH'`), 0 extra questions, 0 job drift, 0 extra audit logs.
3. Different `chunkIndex` on same `idempotencyKey` commits cleanly with accurate totals.
4. Concurrent retries (`Promise.all`) on same `(idempotencyKey, chunkIndex)` + same payload → 0 duplicates, exact `imported_count`, exactly 1 `QUESTION_IMPORTED_CSV_JSON` audit log.
5. Concurrent requests (`Promise.all`) on same `idempotencyKey` for different chunks (`0` & `1`) → 1 job row, both commit cleanly, exact totals (`status = 'completed'`, `chunks_committed = 2`).
6. Concurrent requests (`Promise.all`) on same `(idempotencyKey, chunkIndex)` + different payloads → strictly one winner (`201`) and one `409`, 0 mixed rows.
7. Mid-chunk partial failure (trigger on row 9 of 12) tested **both with `external_code` AND without `external_code`** → `409 CONFLICT` (`recoverable: true`, `committedInRequest: 8`); after dropping trigger, retry with SAME payload commits only rows 9..12 (`chunkImportedCount: 4`, `importedCount: 12`, total DB rows = `12`, `skippedInvalidCount: 0`, `status = 'completed'`); subsequent retry deduplicates cleanly.
8. Retry after partial failure with **different payload** → `409 CONFLICT` (`CHUNK_PAYLOAD_MISMATCH`).
9. Multi-chunk job (`totalChunks: 3`): chunk 0 committed, chunk 1 `partial`, chunk 2 committed → job status stays `'partial'` (`chunks_committed = 2`, never prematurely `'completed'`); after chunk 1 recovers → `'completed'`, `chunks_committed = 3`.
10. Job-level parameter mismatch (`totalChunks` altered) → `409 CONFLICT` (`JOB_PARAMS_MISMATCH`); cross-teacher topic import remains blocked with `403 FORBIDDEN`; `ApiDataService` fails in 1 request on `409 CHUNK_PAYLOAD_MISMATCH` without retrying.

---

## 5. Workstream D & E — Documentation Reconciliation & Custom Domain Checks

- **Reconciled Documentation (8 files):**
  - `docs/PHASE_C0_FINAL_HARDENING_REPORT.md`: recorded pushed commit `3b8de06028c99d73363b5a81c1d5e556514c3b9c`, GitHub Actions Run #15 (`47488947146`, Ubuntu + Windows PASS), removed inaccurate `jobId`/`chunkKey` mention, clarified Phase C.0 stub vs Phase C.0.1 guarded runner, cross-referenced this report.
  - `docs/API_CONTRACT.md`: updated to `v1.1.1` (`22` tables / `schema0004`, server-computed chunk SHA-256 contract, `30s` lease TTL + `Retry-After` + `LEASE_TOKEN_SUPERSEDED`).
  - `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md` & `docs/PRODUCTION_OPERATIONS_RUNBOOK.md`: updated for `0001`–`0004` (`22` tables + `7` triggers), 30s submission lease recovery, staging load test usage & boundaries, and **Workstream E Custom Domain operational checklist**:
    1. DNS zone `tdy.io.vn` must be Active and owned by the deploying Cloudflare account.
    2. Ensure no conflicting `CNAME` (or manual conflicting `A`/`AAAA`) record exists on `quiz.tdy.io.vn` before deploy.
    3. `routes: [{ "pattern": "quiz.tdy.io.vn", "custom_domain": true }]` lets Cloudflare auto-provision managed DNS and TLS certificates.
    4. Distinguished from standard Worker Route (`zone_name` / `quiz.tdy.io.vn/*`), which must NOT be mixed with `custom_domain: true`.
  - `docs/DATA_MODEL_PROPOSAL.md`, `docs/MVP_COMPLETION_REPORT.md`, `docs/PRODUCTION_SECURITY_MODEL.md`, `docs/PRODUCTION_ROADMAP.md`: updated table inventory to **22 D1 tables + 7 triggers** with exact migration `0004` column/index definitions.
- **Unchanged Protected Artifacts:**
  - `docs/ARCHITECTURE_DECISION_RECORD.md` (`ADR-001` remains **`Proposed`**).
  - `wrangler.production.jsonc.example` (`routes: [{ "pattern": "quiz.tdy.io.vn", "custom_domain": true }]` unchanged and verified by `bun run verify:config`).
  - `migrations/0001_auth_core.sql`, `migrations/0002_business_schema.sql`, `migrations/0003_phase_c0_hardening.sql` (strictly untouched).

---

## 6. Workstream F — Complete Local Verification Results

All local verification commands were executed on the final workspace state. No remote commands (`load:test:staging`, `d1:migrate:remote`, `wrangler deploy`, Firebase/Cloudflare remote writes, or Git CLI operations) were executed.

| # | Command | Exit Code | Status | Observed Counts / Key Evidence |
|---|---|---|---|---|
| 1 | `bun install --frozen-lockfile` | `0` | **PASS** | `Checked 342 installs across 474 packages (no changes)` |
| 2 | `bun run lint` | `0` | **PASS** | `tsc --noEmit` — `0` TypeScript errors |
| 3 | `bun run verify:config` | `0` | **PASS** | All 6 checks `true` (`wranglerProductionTemplate`, `packageScripts`, `envExample`, `migration0003`, `migration0004`, `ciWorkflow` incl. no `load:test:staging` in CI), `errors: []` |
| 4 | `bun run d1:migrate:local` | `0` | **PASS** | All 4 migrations applied cleanly: `0001` (14 cmds ✅), `0002` (38 cmds ✅), `0003` (9 cmds ✅), `0004` (3 cmds ✅) |
| 5 | `bun run test` | `0` | **PASS** | **89 total, 89 passed, 0 failed, 0 skipped** across 14 unit/D1 test files (incl. `loadTestStaging.test.ts`, expanded L2, new L8, `d1BusinessIntegration.test.ts`, `productionServices.test.ts`, and Demo services regression) |
| 6 | `bun run restore:drill:local` | `0` | **PASS** | `tableCount: 22`, `triggerCount: 7`, `foreignKeyViolations: 0`, `restoredStatements: 26`, `upgradePathVerified: true` (`0001+0002 -> 0003 -> 0004`), `upgradeFrom0003To0004Verified: true` (`0001+0002+0003 -> 0004`), `snapshotVerified: true`, `immutabilityTriggersVerified: true` |
| 7 | `bun run build:production` *(without env — negative check)* | `1` | **PASS (Fail-closed)** | Rejected missing `VITE_FIREBASE_*` env vars before bundling |
| 8 | `bun run build:production` *(CI dummy public Firebase env)* | `0` | **PASS** | `1711 modules transformed`, `dist/assets/index-Hq9JfNq6.js` (`852.38 kB`, `gzip: 223.82 kB`) |
| 9 | `bun run verify:bundle:production` | `0` | **PASS** | `checkedFiles: 3`, `sourceMapFilesCount: 0`, `sentinelCount: 31`, `violations: []` |
| 10 | `bun run build:demo` | `0` | **PASS** | `1716 modules transformed`, `dist/assets/index-2L3C98l5.js` (`963.61 kB`) — Demo Mode intact |
| 11 | `bun run smoke:worker` | `0` | **PASS** | `/api/health` 200, `/api/ready` verified `expectedTablesCount: 22` & `schema0004` boolean, `/api/auth/session` 401/405, unknown `/api/*` 404 JSON, `/login` + JS/CSS 200, `cleanup.stopped: true` |
| 12 | `bun run load:test:local` | `0` | **PASS** | `15` CCU local Miniflare smoke: `120` requests / `0` errors, `totalAttempts: 15`, `submittedAttempts: 15`, `resultsCount: 15`, `duplicateResultsCount: 0`, `foreignKeyViolations: 0` |

### Commands Intentionally NOT Executed
- `bun run load:test:staging` (remote staging execution remains `PENDING` user-provisioned staging environment & tokens)
- `bun run d1:migrate:remote` (remote Cloudflare D1 not touched)
- `bunx wrangler deploy --config wrangler.production.jsonc` (production not deployed)
- Any `git` / branch / commit / push / PR commands

---

## 7. Post-C.0.1 Verification Update & Remaining User Actions

- **Completed since initial C.0.1 report:** Commit `bbe70cf1a8123359c41bba166a1a9d99a751d4e1` was pushed to `main` and **PASSED** GitHub Actions Run #16 (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47497511081`) on both `ubuntu-latest` and `windows-latest`.
- **Follow-up Phase C.0.2:** SQL-level Question Import lease fencing, atomic SQL job summary recomputation, full preflight real user ID uniqueness & topic-access validation, exhaustive token redaction, and `50 / 100 / 150` CCU mock workload coverage are documented in `docs/PHASE_C0_2_IMPORT_CONCURRENCY_HARDENING_REPORT.md` (currently unpushed, `VERIFIED_LOCAL_ONLY`).
- **Remaining User Actions Before Production Cutover:**
  1. Review, commit, and push the Phase C.0.2 diff on `main` to verify GitHub Actions CI (`ubuntu-latest` + `windows-latest`).
  2. Provision Firebase Auth (`quiz.tdy.io.vn` authorized domain) and Cloudflare D1 + Worker Secrets (`INITIAL_OWNER_EMAIL`) per `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`.
  3. Verify Cloudflare DNS zone `tdy.io.vn` ownership and absence of conflicting `CNAME` records on `quiz.tdy.io.vn`, run `bun run d1:migrate:remote` (`0001`–`0004`), and deploy via `bunx wrangler deploy --config wrangler.production.jsonc`.
  4. Run `bun run load:test:staging` against an allowlisted staging deployment with `50 / 100 / 150` distinct pre-provisioned staging student accounts to record real remote staging latency and D1 telemetry.
