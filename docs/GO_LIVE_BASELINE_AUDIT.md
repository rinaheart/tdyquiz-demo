# TdyQuiz MVP — Go-Live Baseline Audit (Phase G0)

**Ngày kiểm toán:** 2026-12-05  
**Repository:** `rinaheart/tdyquiz-demo` (`main`, baseline sau Phase C.0.2 & Pre-Go-Live Polish)  
**Target Production Domain:** `https://quiz.tdy.io.vn`  
**Stack:** Cloudflare Workers + Cloudflare Workers Assets (`dist/`) + Cloudflare D1 (SQLite) + Firebase Auth (Google Sign-In, Spark Free Tier) + React 19 + Vite 6 + TypeScript + Tailwind CSS v4.

---

## 1. Architecture & Runtime Boundary Map

```text
Browser (SPA React/Vite tại quiz.tdy.io.vn)
  ├── Static Assets: Cloudflare Workers Assets (`public/_headers` -> `dist/_headers`)
  ├── Client Auth: Firebase Auth SDK (Google Popup + JWT ID Token)
  └── API Calls: same-origin `/api/*` với `Authorization: Bearer <Firebase ID Token>`
        │
        ▼
Cloudflare Worker (`worker/index.ts`)
  ├── Pre-auth: `/api/health`, `/api/ready`, `/api/auth/*`
  ├── Auth Middleware (`worker/middleware/authMiddleware.ts`)
  │     └── Verify Firebase RSA-256 JWT (JWKS cache theo isolate, strict sub/aud/iss/email_verified)
  │     └── Lookup `user_identities.firebase_uid -> app_users` + `min_valid_auth_time` + `account_status`
  ├── Rate Limit Guard (native Cloudflare `[[ratelimits]]` bindings: `RL_AUTH`, `RL_ACCESS_REQUESTS`, `RL_TEACHER_ADMIN`, `RL_QUESTION_IMPORT`, `RL_ATTEMPTS`)
  └── Business Router (`worker/api/businessRoutes.ts`) -> Repository (`worker/repositories/businessRepository.ts`) -> Cloudflare D1 (`DB`)
```

**Isolation giữa Demo Mode và Production Mode:**
- `src/services/serviceFactory.ts` đọc `import.meta.env.VITE_APP_MODE` (`demo` mặc định khi dev, `production` qua `vite build --mode production-app`).
- `scripts/verifyProductionBundle.ts` quét `dist/` sau `build:production` để bảo đảm **0 dấu vết** của `MockAuthService`, `MockDataService`, `MockDemoStore`, `seed/`, `DEMO_QUICK_ACCOUNTS` hoặc chuỗi `Tài khoản kiểm thử nhanh` trong bundle Production.

---

## 2. Database Schema & Migrations Inventory

Tổng cộng **4 migrations** (`0001`–`0004`), **22 bảng ứng dụng** và **7 triggers bảo vệ toàn vẹn**:

| Migration | Nội dung chính | Bảng / Trigger trọng yếu | Trạng thái |
|---|---|---|---|
| `0001_auth_core.sql` | Auth & System Ledger | `app_users`, `user_identities`, `system_settings`, `audit_logs` + 5 triggers | Đã khóa (Immutable) |
| `0002_business_schema.sql` | Classes, Catalog, Quiz, Results | `classes`, `email_allowlist`, `class_memberships`, `access_requests`, `courses`, `course_classes`, `chapters`, `lessons`, `topics`, `questions`, `question_options`, `exam_sessions`, `attempts`, `attempt_items`, `attempt_responses`, `attempt_results` + 2 triggers | Đã khóa (Immutable) |
| `0003_phase_c0_hardening.sql` | Concurrency & Hardening | `question_import_jobs`, `attempt.submission_lease_*`, `access_requests.decision_nonce`, `app_users.block_scope` | Đã khóa (Immutable) |
| `0004_question_import_chunk_idempotency.sql` | Chunk Import Idempotency & Fencing | `question_import_job_chunks` (`payload_sha256`, `claim_token`, `claim_expires_at`, `committed_row_indices_json`) | Đã khóa (Immutable) |

*(Không thêm `0005` trong đợt Go-Live Readiness; `docs/ARCHITECTURE_DECISION_RECORD.md` (`ADR-001`) giữ trạng thái `Proposed`.)*

---

## 3. API Endpoint & RBAC Inventory

| Group | Endpoint | Method | Access Control | Ghi chú trạng thái G0 |
|---|---|---|---|---|
| Health & Readiness | `/api/health` | GET, HEAD | Public | Trả `{ ok: true }` |
| Health & Readiness | `/api/ready` | GET | Public | G0: Cần tách `infrastructureReady` / `applicationSetup` & bỏ lộ mảng tên bảng/trigger nội bộ |
| Auth | `/api/auth/session` | GET | Bearer Token (Read-only) | Không ghi D1; check `min_valid_auth_time` |
| Auth | `/api/auth/bootstrap-owner` | POST | Bearer Token + `INITIAL_OWNER_EMAIL` + `confirmBootstrap` | Atomic single-winner; giữ exact JSON `{ ok, status }` |
| Auth | `/api/auth/initialize` | POST | Bearer Token | Link `user_identities` / auto-activate theo allowlist |
| Auth | `/api/auth/sync-profile` / `sync-email` | POST | Bearer Token | Đồng bộ email Google mới khi đổi alias |
| Classes | `/api/classes`, `/api/teacher/classes` | GET, POST | `allowPending` (GET) / Teacher+Owner (POST) | Teacher chỉ sửa lớp `owner_teacher_id` của mình |
| Classes | `/api/classes/:id`, `/archive` | PATCH, POST | Class owner teacher / Owner | Audit log đầy đủ |
| Owner Admin | `/api/owner/teachers` | GET, POST | Owner / Teacher (GET) | Owner gán/thu hồi teacher |
| Owner Admin | `/api/owner/users/:userId/block` | POST | Owner only | G0: Chưa cập nhật `min_valid_auth_time`; chưa có endpoint `/revoke-sessions` |
| Owner Content | `/api/owner/courses`, `/courses/:id/classes`, `/chapters`, `/lessons`, `/topics` | POST, PUT | Owner / Scoped Teacher | RBAC theo lớp phụ trách |
| Allowlist | `/api/teacher/allowlist`, `/bulk`, `/:id` | GET, POST, PATCH, DELETE | Teacher (scoped) / Owner | G0: Thiếu giới hạn 500 email cho `/bulk` |
| Access Requests | `/api/access-requests`, `/me`, `/teacher/access-requests`, `/approve`, `/reject` | GET, POST | Student (`allowPending`) / Teacher (scoped) | Atomic `decision_nonce` guard |
| Catalog & Dashboards | `/api/catalog`, `/api/topics`, `/api/topics/:id`, `/api/student/dashboard`, `/api/teacher/dashboard` | GET | Active scoped user | Ẩn `correctOptionId` & `explanation` khỏi student payload |
| Questions & Import | `/api/teacher/questions`, `/:id`, `/publish`, `/archive`, `/import/preview`, `/import/commit` | GET, POST, PATCH | Teacher (scoped) / Owner | Chunk fencing (`claim_token`), max 40 câu/chunk |
| Attempts & Results | `/api/attempts/start`, `/history`, `/:id`, `/:id/responses`, `/:id/flags/:qId`, `/:id/submit`, `/:id/result` | GET, POST, PUT | Student sở hữu attempt | Monotonic revision, frozen snapshot grading, lease finalization |

---

## 4. Test Coverage Baseline

Kho kiểm thử hiện có **14 tệp test** trong `tests/unit/` và `tests/smoke/workerSmoke.ts`:
- `authSession.test.ts`, `d1AccountStateReader.test.ts`, `firebaseTokenVerifier.test.ts`, `d1AuthIntegration.test.ts`
- `autosave.test.ts`, `businessLogic.test.ts`, `productionServices.test.ts`, `mockServices.test.ts`
- `questionImport.test.ts`, `d1BusinessIntegration.test.ts`, `phaseC0Hardening.test.ts`
- `workerApi.test.ts`, `workerSmokeProcess.test.ts`, `loadTestStaging.test.ts`
- Harnesses & Scripts: `scripts/loadTestHarness.ts`, `scripts/loadTestStaging.ts`, `scripts/verifyDeploymentConfig.ts`, `scripts/verifyProductionBundle.ts`.

---

## 5. Danh sách Gaps phát hiện tại Phase G0 (Cần xử lý ở G1–G5)

### P0 — Bảo mật & Sẵn sàng vận hành bắt buộc
1. **Payload Size Limits (`413 PAYLOAD_TOO_LARGE`):** `readJsonBody()` dùng `request.text()` không giới hạn byte stream -> cần đọc stream theo `128 KiB` (default) và `512 KiB` (import preview/commit), không tin `Content-Length` giả mạo.
2. **Rate Limiting thực thi:** Worker chưa cấu hình bindings `[[ratelimits]]` (`RL_AUTH`, `RL_ACCESS_REQUESTS`, `RL_TEACHER_ADMIN`, `RL_QUESTION_IMPORT`, `RL_ATTEMPTS`) và chưa trả `429 RATE_LIMIT_EXCEEDED` kèm `Retry-After`.
3. **Session Revocation Workflow:** Đã có cột & cơ chế kiểm tra `min_valid_auth_time`, nhưng chưa có endpoint `POST /api/owner/users/:userId/revoke-sessions` và chưa cập nhật `min_valid_auth_time` khi khóa tài khoản toàn cục.
4. **Browser Security Headers (`public/_headers`):** Chưa tồn tại `public/_headers` (CSP tương thích Google Fonts & Firebase Popup, `COOP: same-origin-allow-popups`, `X-Frame-Options: DENY`, `nosniff`, `HSTS`).
5. **Public `/api/ready` Exposure:** Trả thẳng danh sách `missingTables` / `missingTriggers` ra public; cần chuẩn hóa tách `infrastructureReady` & `applicationSetup`, chỉ giữ số đếm/boolean.

### P1 — Độ bền dữ liệu, Validation & Staging Readiness
6. **Client Offline Autosave Resilience:** Cần bổ sung hàng đợi IndexedDB theo user/attempt (`src/utils/autosaveQueue.ts`, TTL 7 ngày, xóa khi sign-out/đổi user/nộp bài) để tránh mất lựa chọn khi reload trang trong lúc mất mạng.
7. **Input Validation Guards:** Thiếu chặn số lượng email bulk allowlist (`> 500`), thiếu ràng buộc tập option SBA chuẩn (`A/B/C/D`) và max length trường text ở một số điểm CRUD/import.
8. **Staging Environment Config & Runbook:** Thiếu `wrangler.staging.jsonc.example`, script `verify:staging:config`, `d1:migrate:staging`, `deploy:staging` và `docs/STAGING_DEPLOYMENT_RUNBOOK.md`.
9. **Frontend Error Mapping:** Cần ánh xạ mã `409` (`bootstrap-owner`), `401` (session bị thu hồi), `413`, `429` thành thông báo tiếng Việt rõ ràng ở `apiClient`, `FirebaseAuthService`, `LoginPage`, `AllowlistPage`.

### P2 — Đồng bộ Tài liệu & CI
10. **Documentation & CI Drift:**
    - `README.md` còn ghi mốc cũ `Demo MVP (Giai đoạn A)`, `21 bảng`, `0001–0003`.
    - `docs/PRODUCTION_SECURITY_MODEL.md` còn nhắc `CORS & Origin Guard` (thực tế chạy same-origin Assets) và thông số `350ms` debounce cũ (hiện đã nâng lên `2000ms`).
    - `docs/PRODUCTION_REQUIREMENTS.md` & `docs/PRODUCTION_ROADMAP.md` còn ghi `350ms` và mốc bảng cũ.
    - CI chưa chạy `verify:staging:config`, local load test smoke và security dependency audit.
