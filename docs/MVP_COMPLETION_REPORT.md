# MVP Completion Report — TDYQuiz Production MVP (Slices 1B & 2–8)

## 1. Executive Summary
This report documents the completion of the **TDYQuiz Production MVP** across **Slice 1B** and **Slices 2–8**, building on top of the verified **Slice 1A / Phase B.1.1.1** auth and identity foundation.

The application supports two strict runtime modes:
- **Demo Mode (`VITE_APP_MODE=demo`)**: Preserves 100% of the zero-cloud classroom demo using `MockAuthService`, `MockDataService`, `MockDemoStore`, and `src/data/seed/**`, including `DemoModeBanner` and `Reset Demo Data`.
- **Production Mode (`VITE_APP_MODE=production`)**: Full-stack cloud architecture using **Firebase Authentication** (Google Sign-In with verified email enforcement), same-origin **Cloudflare Workers** (`/api/*`), and **Cloudflare D1** (**20 tables total**: 4 core tables in `0001_auth_core.sql` + 16 business tables in `0002_business_schema.sql`), with build-time bundle isolation verified at **0 violations**.

---

## 2. Completed Slices & Workstreams Matrix

| Slice | Scope | Key Artifacts | Verification Status |
|---|---|---|---|
| **Slice 1A (Baseline)** | Firebase RS256 JWT verification (11 fields / 10 checks), JWKS cache & rotation, `0001_auth_core.sql` (4 tables + 5 triggers), `GET /api/auth/session`, `POST /api/auth/bootstrap-owner` | `worker/auth/**`, `migrations/0001_auth_core.sql` | PASS (Preserved 100%) |
| **Slice 1B** | Production auth middleware, `POST /api/auth/initialize`, `POST /api/auth/sync-profile` (`/api/auth/sync-email`), audit logs | `worker/api/httpError.ts`, `worker/middleware/authMiddleware.ts`, `worker/auth/accountLifecycle.ts` | PASS |
| **Slice 2** | Business schema (`0002_business_schema.sql`, 16 tables = 20 total + 2 immutability triggers), Classes CRUD, Owner teacher assignment (`/api/owner/teachers`), Allowlist CRUD + Bulk Add, Access Requests approve/reject | `migrations/0002_business_schema.sql`, `worker/repositories/businessRepository.ts`, `worker/api/businessRoutes.ts` | PASS (`bun run d1:migrate:local`, `d1BusinessIntegration.test.ts`) |
| **Slice 3** | Catalog, Chapters, Lessons, Topics & Class-isolated visibility (`class_memberships` ⋈ `course_classes`), plus Vite production bundle isolation plugin & `FirebaseAuthService`/`ApiDataService` | `src/services/production/**`, `src/services/serviceFactory.ts`, `vite.config.ts` | PASS (`bun run verify:bundle:production`) |
| **Slice 4** | Teacher Question Bank CRUD (`/api/teacher/questions`), publish/archive lifecycle, CSV/JSON parser & import preview/commit, Teacher Question Bank UI (`/teacher/questions`) & Owner Setup UI (`/teacher/setup`) | `worker/utils/csvParser.ts`, `worker/services/questionImportService.ts`, `src/pages/teacher/QuestionBankPage.tsx`, `src/pages/teacher/OwnerSetupPage.tsx` | PASS (`questionImport.test.ts`, `d1BusinessIntegration.test.ts`) |
| **Slices 5–8** | Practice Attempt creation with frozen `attempt_items.question_snapshot_json`, sanitized student payloads, monotonic autosave (`PUT /api/attempts/:attemptId/responses`), flagging, idempotent grading against frozen snapshots (`POST /api/attempts/:attemptId/submit`), isolated history, restore drill & load test harness | `worker/repositories/businessRepository.ts`, `scripts/restoreDrillLocal.ts`, `scripts/loadTestHarness.ts`, `tests/unit/d1BusinessIntegration.test.ts` | PASS |
| **Docs & Ops** | API Contract, Production Deployment Runbook, Production Operations Runbook, `.dev.vars.example`, `wrangler.production.jsonc.example`, incident/rollback templates | `docs/API_CONTRACT.md`, `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`, `docs/PRODUCTION_OPERATIONS_RUNBOOK.md`, `docs/templates/**` | PASS |

---

## 3. Database Schema Inventory (20 D1 Tables + 7 Triggers)

### 3.1 Migration `0001_auth_core.sql` (4 Core Tables + 5 Triggers — Untouched)
1. `system_settings`
2. `app_users`
3. `user_identities`
4. `audit_logs`

### 3.2 Migration `0002_business_schema.sql` (16 Business Tables + 2 Triggers)
5. `classes`
6. `email_allowlist`
7. `class_memberships`
8. `access_requests`
9. `courses`
10. `course_classes`
11. `chapters`
12. `lessons`
13. `topics`
14. `questions`
15. `question_options`
16. `exam_sessions`
17. `attempts`
18. `attempt_items`
19. `attempt_responses`
20. `attempt_results`

---

## 4. Key Architectural Invariants Verified

1. **Strict Build-Time Bundle Isolation**:
   - `bun run build:production` sets `VITE_APP_MODE=production` and uses `tdyquiz-production-bundle-isolation` in `vite.config.ts` to stub out `src/services/mock/**` and `src/data/seed/**`.
   - `bun run verify:bundle:production` scans `dist/` and confirms **0 violations** across forbidden demo emails (`teacher@example.test`, `sv01@example.test`, etc.), seed question IDs (`q-res-e1`, etc.), seed class IDs (`cls-yk24a`, etc.), and LocalStorage demo keys.

2. **Frozen Question Snapshots (`attempt_items.question_snapshot_json`)**:
   - `POST /api/attempts/start` (and `/api/attempts`) snapshots each sampled question's stem, options, difficulty, `correctOptionId`, and explanation into `attempt_items.question_snapshot_json`.
   - Active payloads (`POST /api/attempts/start` and `GET /api/attempts/:attemptId`) strip `correctOptionId` and `explanation` so answers never reach the client before submission.
   - Editing a question later in the Question Bank (`PATCH /api/teacher/questions/:questionId`) does not alter in-progress attempts or post-submit grading because `submitPracticeAttempt` grades strictly against `attempt_items.question_snapshot_json`.

3. **Monotonic Autosave & IDOR Protection**:
   - `PUT /api/attempts/:attemptId/responses` executes atomic `INSERT ... ON CONFLICT DO UPDATE WHERE excluded.revision > attempt_responses.revision` and reports stale updates cleanly (`applied: false, stale: true`).
   - All student attempt endpoints (`GET /api/attempts/:attemptId`, `PUT .../responses`, `POST .../flag`, `POST /api/attempts/:attemptId/submit`, `GET .../result`) enforce `attempt.user_id === principal.userId` (`403 Forbidden` on cross-student access).

4. **One-Time Owner Bootstrap & Instant Revocation**:
   - `POST /api/auth/initialize` returns `status: 'owner_bootstrap_required'` (without auto-promoting) until the `INITIAL_OWNER_EMAIL` explicitly confirms via `POST /api/auth/bootstrap-owner`.
   - Blocking a user sets `account_status = 'blocked'` and bumps `min_valid_auth_time`, revoking active sessions immediately (`0s` lag) without waiting for Firebase 1-hour JWT expiration.

---

## 5. Production Cutover Readiness (`https://quiz.tdy.io.vn`)
All code, migrations, bundle verification, local D1 restore drill, unit/integration suites, templates, and runbooks are complete and verified locally. Remote deployment requires user-supplied Cloudflare and Firebase project identifiers as documented in `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`.
