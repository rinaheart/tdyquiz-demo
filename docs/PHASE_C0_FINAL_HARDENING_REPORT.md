# Phase C.0 Final Security & Data-Consistency Hardening Report

- **Project:** TdyQuiz (`tdyquiz-demo`, target domain `https://quiz.tdy.io.vn`)
- **Report Date:** `2026-12-04`
- **Architecture:** Firebase Authentication (Google Sign-In, Spark) + Cloudflare Workers (Static Assets + API Worker) + Cloudflare D1 (`ADR-001` remains **`Proposed`**)
- **Overall Phase C.0 Status:** **`IMPLEMENTATION_COMPLETE_LOCAL_VERIFIED`**

---

## 1. Baseline Reference

- **GitHub Repository:** `https://github.com/rinaheart/tdyquiz-demo` (branch `main`)
- **Pre-C.0 Baseline Commit:** `c552c1a54135437c4b74d8bea1f6b146d428a3b5` (GitHub Actions Run #14: `47465286126`)
- **Pushed Phase C.0 Commit:** `3b8de06028c99d73363b5a81c1d5e556514c3b9c`
- **Post-Push Phase C.0 CI Verification:** GitHub Actions Run #15 (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47488947146`) — **`ubuntu-latest` PASS** & **`windows-latest` PASS**.
- **Phase C.0.1 Follow-Up Closure:** Remaining verification and consistency gaps identified after Run #15 (full guarded staging load runner, 30s lease TTL code/doc unification, migration `0004` chunk SHA-256 idempotency, Custom Domain operational checks, and documentation reconciliation) are documented in [`docs/PHASE_C0_1_VERIFICATION_CLOSURE_REPORT.md`](PHASE_C0_1_VERIFICATION_CLOSURE_REPORT.md).

---

## 2. Findings and Severity

| ID | Workstream | Finding Summary | Severity | Resolution Status |
|---|---|---|---|---|
| **F-01** | **A — Access Request Concurrency** | Multi-statement batch approval/rejection could let concurrent requests collide or let a teacher approve via `overrideClassId` outside their managed classes. | **P1 (High)** | Fixed & D1-tested |
| **F-02** | **B — Attempt Finalization TOCTOU** | `saveAttemptResponseMonotonic` / `toggleAttemptQuestionFlag` only checked `attempts.status` in a preflight `SELECT`, leaving a TOCTOU window during `submitPracticeAttempt` before marking `submitted`. | **P1 (Critical)** | Fixed & D1-tested |
| **F-03** | **C — Allowlist / Membership Reconciliation** | Removing or modifying an allowlist entry (`email` or `classId`) did not revoke prior `class_memberships`, and allowlist reactivation could obscure global block policy. | **P1 (High)** | Fixed & D1-tested |
| **F-04** | **D — Identity Linking Integrity** | Pre-provisioned linking used `ON CONFLICT DO NOTHING` without verifying the persisted `user_identities` row, and concurrent first-time initializations risked race failures. | **P1 (Critical)** | Fixed & D1-tested |
| **F-05** | **E — Server Grading Policy Override** | `startPracticeAttempt` accepted client-supplied `config.passThresholdPercent`, allowing learners to lower passing criteria arbitrarily. | **P1 (High)** | Fixed & D1-tested |
| **F-06** | **F — Deployment Config Mismatches** | `vite build --mode production-app` mismatch with `.env.production.local`, wildcard `/*` route vs Cloudflare Custom Domain claim, `INITIAL_OWNER_EMAIL` in `vars` vs Worker Secret docs, and missing Firebase build fail-fast checks. | **P1 (High)** | Fixed & verified |
| **F-07** | **G — Readiness & Auth Lifecycle** | `/api/ready` omitted `0003` checks, trigger counts, and `INITIAL_OWNER_EMAIL` readiness gating before bootstrap; `FirebaseAuthService` unsubscribed after initial callback; active `emailMismatch` users were redirected away from `/login`. | **P1 (High)** | Fixed & tested |
| **F-08** | **H — Question Bank Teacher Scope** | Question CRUD/import routes checked `assertTeacherOrOwner()` without scoping teachers to courses mapped to their managed classes (`Option B`). | **P1 (High)** | Fixed & D1-tested |
| **F-09** | **I — Import Budget & Partial Commit** | Importing up to ~500 questions in one request risked D1 Free per-invocation query limits and partial commits without durable progress/idempotency tracking. | **P1 (High)** | Fixed & D1-tested |
| **F-10** | **J — Load Test Honesty** | Miniflare harness defaulted to 15 local students; needed clear separation from staging 50/100/150 CCU verification (`PENDING`). | **P2 (Medium)** | Fixed & classified |
| **F-11** | **K — Bundle Sentinel Coverage** | Production `LoginPage` / `TeacherDashboardPage` still emitted Demo Reset UI string literals because checks relied on runtime helper instead of compile-time `import.meta.env.VITE_APP_MODE`. | **P1 (High)** | Fixed & verified (`0` violations) |

---

## 3. Root Cause Summary

1. **TOCTOU & Non-Atomic Pre-Checks:** Preflight JavaScript checks on D1 state (`access_requests`, `attempts`, `user_identities`) occurred separately from final SQL mutations under concurrent Worker invocations.
2. **Incomplete Lifecycle Reconciliation:** Deleting or changing `email_allowlist` rows mutated only the target row without reconciling historical `class_memberships`, while global blocks vs class-scoped blocks were stored indistinguishably.
3. **Trust & Authorization Leakage:** `passThresholdPercent` trusted client input; teacher question queries omitted `course_classes ⋈ classes.owner_teacher_id`; bulk imports lacked per-request capping and durable job receipts.
4. **Configuration & Bundle Dead-Code Elimination:** Vite custom mode `production-app` reads `.env.production-app.local`, whereas docs referenced `.env.production.local`; React Demo UI checked runtime `isDemoMode`, preventing Rolldown from eliminating Demo Reset literals from `dist/`.

---

## 4. Fixes Applied

- **Migration `migrations/0003_phase_c0_hardening.sql`:** Forward-only schema hardening preserving `0001_auth_core.sql` and `0002_business_schema.sql` untouched.
- **Worker Backend (`worker/`):**
  - `worker/repositories/businessRepository.ts`:
    - Single-winner `decision_nonce` claim protocol for access request approve/reject + teacher `overrideClassId` authorization + audit-only-on-win.
    - Attempt finalization lease lock (`submission_started_at`, `submission_lease_token`, `submission_lease_expires_at` 30s TTL) + crash recovery + SQL-level `status = 'in_progress' AND submission_started_at IS NULL` guards inside `saveAttemptResponseMonotonic` and `toggleAttemptQuestionFlag`.
    - Allowlist remove/email-change/class-move reconciliation (`membership_status = 'suspended'`), `block_scope` (`'global' | 'allowlist'`), and `setUserGlobalBlockStatus`.
    - Server-only `passThresholdPercent` from `topics.default_pass_threshold_percent` (`400 VALIDATION_ERROR` on client override; strict ratio/count validation).
    - Option B **Scoped Teacher Question Bank** filtering and mutation checks on list/get/create/update/publish/archive/import (`course_classes` ⋈ `classes WHERE owner_teacher_id = ?`).
    - Safe `MAX_QUESTIONS_PER_COMMIT_REQUEST = 40` budget + durable `question_import_jobs` chunk idempotency, retry deduplication, and explicit partial receipts.
    - `checkDatabaseReadiness` extended to verify all 21 tables, 7 triggers, `schema0003` columns, and `owner_bootstrapped`.
  - `worker/api/businessRoutes.ts` & `worker/api/httpError.ts`:
    - Added `'IDENTITY_CONFLICT'` and `'ATTEMPT_FINALIZING'` error codes, `schema0003` / `ownerConfigured` boolean readiness checks in `GET /api/ready`, and `/api/owner/users/:userId/block-scope` route.
  - `worker/auth/accountLifecycle.ts` & `worker/middleware/authMiddleware.ts`:
    - Replaced silent `ON CONFLICT DO NOTHING` with explicit `INSERT` + unique constraint race convergence + `verifyPersistedIdentityLinkForUser` fail-closed `409 IDENTITY_CONFLICT` / `409 EMAIL_CONFLICT` checks; blocked users cannot self-unblock.
- **Frontend & Build Isolation (`src/`, `vite.config.ts`):**
  - `src/services/production/firebaseAuthService.ts` & `src/app/providers.tsx`: Persistent `onAuthStateChanged` subscription supporting cross-tab signout, UID switch, token refresh, and stale async init cancellation.
  - `src/components/layout/AppShell.tsx`: Persistent email mismatch banner + deliberate **"Đồng bộ email Google mới"** (`POST /api/auth/sync-profile`) accessible to active users without redirecting away, plus explicit `EMAIL_CONFLICT` feedback.
  - `src/services/production/apiDataService.ts` & `src/pages/teacher/QuestionBankPage.tsx`: Sequential `<= 40`-row client chunking up to 500 questions with shared `idempotencyKey`, per-chunk retry recovery, and partial failure display.
  - `src/services/mock/mockDataService.ts` & `src/pages/TopicPage.tsx`: Reject client `passThresholdPercent` override consistently in Demo Mode too, without disturbing Demo workflow independence.
  - `src/components/common/StateViews.tsx`, `src/pages/LoginPage.tsx`, `src/pages/teacher/TeacherDashboardPage.tsx`, `vite.config.ts`: Direct compile-time `import.meta.env.VITE_APP_MODE === 'production'` gating so Rolldown eliminates Demo Reset UI strings from production assets, alongside mandatory non-placeholder `VITE_FIREBASE_*` build validation (bypassable in CI only via explicit `VITE_ALLOW_CI_DUMMY_FIREBASE=true`).
- **Config, CI & Scripts:**
  - Standardized Option A (`--mode production-app` + `.env.production-app.local`), Custom Domain `routes: [{ "pattern": "quiz.tdy.io.vn", "custom_domain": true }]`, `FIREBASE_PROJECT_ID` in `vars`, and `INITIAL_OWNER_EMAIL` strictly as a Worker Secret.
  - Added `scripts/verifyDeploymentConfig.ts` (`bun run verify:config`), upgraded `scripts/restoreDrillLocal.ts` (21 tables + 7 triggers + upgrade path from `0001+0002` to `0003`), expanded `scripts/verifyProductionBundle.ts` (31 sentinels + source-map check), classified `scripts/loadTestHarness.ts` as `load:test:local`, and created guarded `scripts/loadTestStaging.ts` (`load:test:staging`, defaults refused unless staging allowlisted).

---

## 5. Database Changes (Migration `0003`)

- **`migrations/0001_auth_core.sql`:** Unmodified (4 tables, 5 triggers).
- **`migrations/0002_business_schema.sql`:** Unmodified (16 tables, 2 triggers).
- **`migrations/0003_phase_c0_hardening.sql` (forward-only):**
  - `attempts`: Added `submission_started_at TEXT NULL`, `submission_lease_token TEXT NULL`, `submission_lease_expires_at TEXT NULL`, and index `IDX_attempts_finalization_lease (status, submission_started_at, submission_lease_expires_at)`.
  - `access_requests`: Added `decision_nonce TEXT NULL`.
  - `app_users`: Added `block_scope TEXT NULL CHECK (block_scope IS NULL OR block_scope IN ('global', 'allowlist'))`.
  - `question_import_jobs` *(Table #21)*: Durable import progress and idempotency ledger (`UNIQUE (created_by_user_id, idempotency_key)` + `IDX_question_import_jobs_user_updated`).
- **Total Verified Local Schema:** **21 tables + 7 triggers** (`PRAGMA foreign_key_check`: 0 violations).

---

## 6. Updated API Contract Summary

- **`GET /api/ready`:** Returns booleans for `db`, `schemaTables` (21), `schemaTriggers` (7), `schema0003`, `firebaseProjectId`, `initialOwnerEmail`, `ownerBootstrapped`, and `ownerConfigured` (`ownerBootstrapped || initialOwnerEmail`) without exposing email values or secrets.
- **`POST /api/access-requests/:id/approve` & `reject`:** Atomic `decision_nonce` lease-and-claim (`409 REQUEST_ALREADY_REVIEWED`), enforces teacher class scope including `overrideClassId` (`403 FORBIDDEN`).
- **`PATCH / DELETE /api/allowlist/:id` & `POST /api/owner/users/:userId/block-scope`:** Reconciles `class_memberships` (`suspended`) and enforces `block_scope = 'global'` non-bypass.
- **`/api/teacher/questions/**`:** Enforces Option B Scoped Teacher Question Bank (`403 FORBIDDEN` outside teacher's assigned classes' courses).
- **`POST /api/teacher/questions/import/commit`:** Max **40 questions/request** (`400 VALIDATION_ERROR` above cap); supports `idempotencyKey`, `chunkIndex`, `totalChunks`, `totalRows`, durable partial receipts, and truthful audit counts *(reconciled in Phase C.0.1: server computes canonical SHA-256 `payload_sha256` per `(idempotencyKey, chunkIndex)` in migration `0004` `question_import_job_chunks` — no separate `jobId`/`chunkKey` request fields are used)*.
- **`POST /api/attempts` & `PUT /responses` & `POST /flags` & `POST /submit`:** Rejects client `passThresholdPercent` (`400 VALIDATION_ERROR`); late response/flag writes return `409 ATTEMPT_NOT_IN_PROGRESS`; concurrent active finalization returns `409 ATTEMPT_FINALIZING`.

---

## 7. Concurrency Behavior

1. **Access Requests:** Concurrent `approve`+`approve`, `reject`+`reject`, and `approve`+`reject` claim a unique `decision_nonce` conditionally (`WHERE id = ? AND status = 'pending' AND decision_nonce IS NULL`) inside `db.batch()`, guaranteeing at most one winner, exact membership/allowlist reconciliation, and exactly 1 audit log row.
2. **Attempt Finalization Lease:** `submitPracticeAttempt` claims `(submission_started_at, submission_lease_token, submission_lease_expires_at)` before reading committed `attempt_responses`. Any concurrent save/flag mutation passing JS preflight fails in SQL (`AND submission_started_at IS NULL`) and returns `409 ATTEMPT_NOT_IN_PROGRESS`. Expired leases (`> 30s`) can be reclaimed cleanly on retry, while completed results converge idempotently to the single row in `attempt_results`.

---

## 8. Authorization Behavior

- Teachers can only manage classes where `owner_teacher_id = principal.userId`, access requests targeting their classes (including `overrideClassId`), and questions whose `topic_id` belongs to a course mapped to at least one of their managed classes (`Option B`).
- `owner` retains global visibility across all classes, courses, topics, questions, teacher assignments, and `global` block management.
- `email_allowlist` modifications reconcile prior email/class memberships to `suspended` instead of hard-deleting history and cannot clear `block_scope = 'global'`.

---

## 9. Identity Integrity

- Pre-provisioned linking inserts into `user_identities` explicitly and catches SQLite unique constraint errors only for concurrent same-UID recovery; then executes `verifyPersistedIdentityLinkForUser` before emitting any session.
- Cross-UID or corrupted `user_identities` links fail closed with `409 IDENTITY_CONFLICT` / `409 EMAIL_CONFLICT` in both `initializeAccountSession` and `authenticatePrincipal`.
- `FirebaseAuthService.subscribeAuthState` maintains a live `onAuthStateChanged` listener across tabs, and `AppShell` surfaces `emailMismatch` + `syncProfileEmail` directly to active users.

---

## 10. Grading Policy

- `topics.default_pass_threshold_percent` is the sole authoritative source for `passThresholdPercent` on new attempts, frozen into `attempts.config_json` and `attempt_results.pass_threshold_percent`.
- Client-supplied `config.passThresholdPercent` overrides are rejected (`400 VALIDATION_ERROR`) in both Worker API and `MockDataService`.
- Subsequent edits to `topics.default_pass_threshold_percent` or `questions` do not affect already-started or submitted attempts because `attempt_items.question_snapshot_json` and `attempts.config_json` are immutable snapshots.

---

## 11. Deployment Configuration Changes

- **Vite Production Mode (Option A):** `bun run build:production` (`vite build --mode production-app`) reads `.env.production-app.local` and requires non-placeholder `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`, and `VITE_FIREBASE_APP_ID` (CI dummy config permitted only when `VITE_ALLOW_CI_DUMMY_FIREBASE=true`).
- **Cloudflare Custom Domain:** `wrangler.production.jsonc.example` uses `"routes": [{ "pattern": "quiz.tdy.io.vn", "custom_domain": true }]` with `assets.run_worker_first: ["/api/*", "/api"]` and `not_found_handling: "single-page-application"`, without wildcard `/*` route or `zone_name` mixing.
- **Vars vs Secrets:** `FIREBASE_PROJECT_ID` sits in `vars` (public identifier); `INITIAL_OWNER_EMAIL` is configured strictly as a Worker Secret via `bunx wrangler secret put INITIAL_OWNER_EMAIL --config wrangler.production.jsonc`.
- **Bun Policy:** All package and Wrangler CLI commands standardized to `bun` / `bunx wrangler`.

---

## 12. Load Test Classification

| Command | Environment | Classification | Target | Status |
|---|---|---|---|---|
| `bun run load:test:local` | Local Miniflare + D1 (`scripts/loadTestHarness.ts`) | **Local Concurrency Smoke Test** (in-process, default 15 concurrent users) | In-memory Miniflare harness | **PASS (Verified locally)** |
| `bun run load:test:staging` | Remote Staging (`scripts/loadTestStaging.ts`) | **Guarded Staging Load Test Runner** (in Phase C.0 was config-guard stub; upgraded in Phase C.0.1 to real HTTPS 50/100/150 CCU runner with strict allowlist & `tdy.io.vn` production refusal) | Staging URL only (refuses production) | **`PENDING` (Not executed)** |

---

## 13. Test Evidence Summary

- **Full Suite (`bun run test`):** Executed across 13 test files (`tests/unit/*.test.ts`), covering Auth/JWT verification, D1 Auth integration (`0001`), Business D1 integration (`0001+0002+0003`), Question Import, Worker API, Cross-platform Wrangler Process handling, Production Services/Config validation, Demo Services regression, and **Phase C.0 Hardening L1–L7 (`tests/unit/phaseC0Hardening.test.ts`)**.
- **Result:** **83 total, 83 passed, 0 failed, 0 skipped.**

---

## 14. Local Verification Command Results

| # | Command | Exit Code | Status | Counts (Total / Fail / Skip) | Key Observed Output |
|---|---|---|---|---|---|
| 1 | `bun install --frozen-lockfile` | `0` | **PASS** | N/A | `Checked 342 installs across 474 packages (no changes)` |
| 2 | `bun run lint` | `0` | **PASS** | 0 TS errors | `tsc --noEmit` completed cleanly |
| 3 | `bun run verify:config` | `0` | **PASS** | 5 config checks passed | `wranglerProductionTemplate`, `packageScripts`, `envExample`, `migration0003`, `ciWorkflow`: all `true`, `errors: []` |
| 4 | `bun run d1:migrate:local` | `0` | **PASS** | 3 migrations applied | `0001_auth_core.sql` (14 cmds ✅), `0002_business_schema.sql` (38 cmds ✅), `0003_phase_c0_hardening.sql` (9 cmds ✅) |
| 5 | `bun run test` | `0` | **PASS** | `83` tests / `0` fail / `0` skip | All 83 tests incl. L1–L7 Miniflare D1 suites passed |
| 6 | `bun run restore:drill:local` | `0` | **PASS** | `21` tables, `7` triggers, `0` FK errors | `restoredStatements: 25`, `upgradePathVerified: true`, `snapshotVerified: true`, `immutabilityTriggersVerified: true` |
| 7 | `bun run build:production` *(without env — negative check)* | `1` | **PASS (Expected fail-closed)** | N/A | Rejected missing Firebase env variables cleanly before bundling |
| 8 | `bun run build:production` *(CI dummy env)* | `0` | **PASS** | Built `dist/` (3 assets) | `dist/assets/index-BQROOESE.js` (`852.08 kB`, `gzip: 223.73 kB`) |
| 9 | `bun run verify:bundle:production` | `0` | **PASS** | `3` files scanned, `31` sentinels, `0` violations | `sourceMapFilesCount: 0`, `violations: []` (static sentinel scan) |
| 10 | `bun run build:demo` | `0` | **PASS** | Built `dist/` (demo mode) | `1716 modules transformed`, `dist/assets/index-Dn9PfRHD.js` (`963.32 kB`) |
| 11 | `bun run smoke:worker` | `0` | **PASS** | All HTTP/process checks passed | `/api/health` 200, `/api/auth/session` 401/405, unknown `/api/*` 404, SPA `/login` + JS/CSS 200, `stopped: true` |
| 12 | `bun run load:test:local` | `0` | **PASS** | `120` requests / `0` errors (`15` CCU) | `totalAttempts: 15`, `submittedAttempts: 15`, `resultsCount: 15`, `duplicateResultsCount: 0`, `foreignKeyViolations: 0` |

---

## 15. Remaining External Dependencies (User Actions Required)

1. **GitHub Actions CI Status:** Phase C.0 commit `3b8de06028c99d73363b5a81c1d5e556514c3b9c` **PASSED** GitHub Actions Run #15 (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47488947146`) on both `ubuntu-latest` and `windows-latest`. *(Subsequent Phase C.0.1 local changes remain unpushed until the user commits and pushes; see `docs/PHASE_C0_1_VERIFICATION_CLOSURE_REPORT.md`.)*
2. **Firebase Console Provisioning:** Configure Google Sign-In, Authorized Domain (`quiz.tdy.io.vn`), and obtain Web App `VITE_FIREBASE_*` config. *(Remote Firebase not tested).*
3. **Cloudflare D1 & Secrets Provisioning:** Run `bunx wrangler d1 create tdyquiz-prod`, populate `wrangler.production.jsonc` (`database_id`, `FIREBASE_PROJECT_ID` in `vars`), set secret via `bunx wrangler secret put INITIAL_OWNER_EMAIL --config wrangler.production.jsonc`, and run `bun run d1:migrate:remote` (migrations `0001`–`0004`). *(Remote D1 not tested).*
4. **Production Frontend Env & Worker Deploy:** Populate `.env.production-app.local`, run `bun run build:production && bun run verify:bundle:production`, verify Cloudflare DNS zone ownership for `tdy.io.vn` with no conflicting `CNAME` on `quiz.tdy.io.vn`, then run `bunx wrangler deploy --config wrangler.production.jsonc`. *(Cloudflare Custom Domain & Production not deployed).*
5. **Post-Deploy & Staging Benchmarks:** Verify live `GET /api/health`, `GET /api/ready`, perform One-Time Owner Bootstrap at `https://quiz.tdy.io.vn/login`, and execute `bun run load:test:staging` against a dedicated staging environment for real 50/100/150 CCU numbers. *(Staging load test not executed).*

---

## 16. Deployment Readiness Status Matrix & Decision

| Category | Status | Evidence |
|---|---|---|
| Access Request concurrency & class auth | **PASS** | `tests/unit/phaseC0Hardening.test.ts` (L1) |
| Attempt finalization lease & recovery | **PASS** | `tests/unit/phaseC0Hardening.test.ts` (L2 — 30s TTL unified in Phase C.0.1) |
| Allowlist reconciliation & global block | **PASS** | `tests/unit/phaseC0Hardening.test.ts` (L3) |
| Identity integrity & session sync | **PASS** | `tests/unit/phaseC0Hardening.test.ts` (L4), `d1AuthIntegration.test.ts` |
| Server-controlled grading policy | **PASS** | `tests/unit/phaseC0Hardening.test.ts` (L5), `productionServices.test.ts` |
| Scoped Teacher Question Bank (Option B) | **PASS** | `tests/unit/phaseC0Hardening.test.ts` (L6) |
| Chunked import budget (`<=40`) & idempotency | **PASS** | `tests/unit/phaseC0Hardening.test.ts` (L7 + L8 SHA-256 chunk verification in Phase C.0.1) |
| Firebase frontend auth & bundle isolation | **PASS** | `productionServices.test.ts`, `verify:bundle:production` (`0` violations) |
| Wrangler & Vite deployment config | **PASS** | `bun run verify:config`, negative/positive `build:production` checks |
| Local D1 migration & restore drill | **PASS** | `bun run d1:migrate:local`, `bun run restore:drill:local` (21 tables in C.0; 22 tables in C.0.1) |
| Worker smoke & local concurrency smoke | **PASS** | `bun run smoke:worker`, `bun run load:test:local` |
| Ubuntu & Windows GitHub CI (Phase C.0 commit `3b8de060`) | **PASS** | GitHub Actions Run #15 (`47488947146`) — Ubuntu + Windows PASS |
| Remote Firebase / Remote D1 / Custom Domain | **PENDING** | Not run (external credentials & Cloudflare provisioning required) |
| Staging Load Test (50/100/150 CCU) | **PENDING** | Not executed (`scripts/loadTestStaging.ts` implemented & unit-tested in Phase C.0.1) |
| Production Deployment (`quiz.tdy.io.vn`) | **PENDING** | Not deployed |

### Final Readiness Decision (Phase C.0 Baseline): **`PHASE_C0_CI_VERIFIED_PENDING_REMOTE_DEPLOY`**
Phase C.0 commit `3b8de06028c99d73363b5a81c1d5e556514c3b9c` passed GitHub Actions Run #15 across Ubuntu and Windows. Subsequent verification closure refinements (Phase C.0.1) are tracked in `docs/PHASE_C0_1_VERIFICATION_CLOSURE_REPORT.md`. External remote provisioning, staging execution, and production cutover remain for the user to perform.
