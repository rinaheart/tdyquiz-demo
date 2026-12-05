# MA TRẬN NGHIỆM THU GO-LIVE (`GO_LIVE_ACCEPTANCE_MATRIX` — `GL-01` → `GL-42`)

- **Phạm vi:** TdyQuiz Production MVP (`https://quiz.tdy.io.vn`)
- **Quy ước trạng thái trung thực:**
  - `PASS (Verified Locally)`: Đã kiểm chứng trực tiếp bằng mã nguồn + lệnh kiểm thử tự động/Miniflare/Chromium trên máy cục bộ.
  - `PENDING CI`: Đã cập nhật `.github/workflows/ci.yml`, chờ người vận hành commit & push lên `main` để GitHub Actions Run mới xác nhận.
  - `PENDING OPERATOR (Remote)`: Thao tác hạ tầng/biến thật/tải từ xa trên Firebase hoặc Cloudflare Staging/Production do người vận hành thực hiện.

---

| Mã | Hạng mục Yêu cầu / Kiểm soát | Bằng chứng Mã nguồn / Kiểm thử / Tài liệu | Trạng thái |
|---|---|---|---|
| **GL-01** | Baseline audit & danh sách kiểm soát đầu vào | `docs/GO_LIVE_BASELINE_AUDIT.md` | **PASS (Verified Locally)** |
| **GL-02** | Xác minh Firebase ID Token (11 fields / 10 checks RS256 JWKS) | `worker/auth/firebaseTokenVerifier.ts`, `tests/unit/firebaseTokenVerifier.test.ts` | **PASS (Verified Locally)** |
| **GL-03** | Tách `GET /api/auth/session` read-only & `POST /api/auth/bootstrap-owner` write-intent | `worker/authSession.ts`, `worker/auth/ownerBootstrap.ts`, `tests/unit/d1AuthIntegration.test.ts` | **PASS (Verified Locally)** |
| **GL-04** | Race-free One-Time Owner Bootstrap + SQLite trigger bảo vệ `system_settings` | `migrations/0001_auth_core.sql`, `tests/unit/d1AuthIntegration.test.ts` (`H1-01`..`H1-17`) | **PASS (Verified Locally)** |
| **GL-05** | `audit_logs` append-only ở cả Repository & SQLite Trigger | `migrations/0001_auth_core.sql`, `tests/unit/d1AuthIntegration.test.ts` | **PASS (Verified Locally)** |
| **GL-06** | Schema D1 đầy đủ 22 bảng + 7 triggers (`0001`–`0004`, không sửa `0001`–`0004`) | `migrations/0001..0004`, `scripts/restoreDrillLocal.ts` | **PASS (Verified Locally)** |
| **GL-07** | Option B Scoped Teacher Question Bank (giảng viên chỉ quản lý topic thuộc lớp mình) | `worker/repositories/businessRepository.ts`, `tests/unit/d1BusinessIntegration.test.ts` | **PASS (Verified Locally)** |
| **GL-08** | Answer key isolation (`correctOptionId`/`explanation` không gửi trong `in_progress`) | `worker/repositories/businessRepository.ts`, `tests/unit/d1BusinessIntegration.test.ts` | **PASS (Verified Locally)** |
| **GL-09** | Server-controlled grading policy (`passThresholdPercent` chỉ lấy từ `topics`) | `worker/api/businessRoutes.ts`, `tests/unit/goLiveHardening.test.ts` | **PASS (Verified Locally)** |
| **GL-10** | Atomic finalization lease (`30s`) + reclaim + chống stale worker ghi đè | `worker/repositories/businessRepository.ts`, `tests/unit/d1BusinessIntegration.test.ts` | **PASS (Verified Locally)** |
| **GL-11** | Access request approval atomic `decision_nonce` + scope guard (`overrideClassId`) | `worker/repositories/businessRepository.ts`, `tests/unit/phaseC0Hardening.test.ts` | **PASS (Verified Locally)** |
| **GL-12** | Allowlist reconciliation + `block_scope = 'global'` không thể mở khóa gián tiếp | `worker/repositories/businessRepository.ts`, `tests/unit/phaseC0Hardening.test.ts` | **PASS (Verified Locally)** |
| **GL-13** | Question import chunking (`<= 40` câu/req) + SHA-256 + SQL lease fencing (`30s`) | `worker/services/questionImportService.ts`, `tests/unit/phaseC02ImportLease.test.ts` | **PASS (Verified Locally)** |
| **GL-14** | Cloudflare `[[ratelimits]]` 5 bindings (`RL_AUTH`, `RL_ACCESS_REQUESTS`, `RL_TEACHER_ADMIN`, `RL_QUESTION_IMPORT`, `RL_ATTEMPTS`) | `worker/api/rateLimit.ts`, `wrangler.production.jsonc.example`, `tests/unit/goLiveHardening.test.ts` | **PASS (Verified Locally)** |
| **GL-15** | Phản hồi `429` kèm header `Retry-After` & map thông báo UI tiếng Việt | `worker/api/rateLimit.ts`, `src/services/production/apiClient.ts`, `tests/unit/goLiveHardening.test.ts` | **PASS (Verified Locally)** |
| **GL-16** | Streaming request body byte limit (`128 KiB` chuẩn / `512 KiB` import -> `413`) | `worker/api/requestBody.ts`, `worker/index.ts`, `tests/unit/goLiveHardening.test.ts` | **PASS (Verified Locally)** |
| **GL-17** | Bảo vệ `POST /api/auth/bootstrap-owner` trả `413` khi vượt `128 KiB`, giữ `401` khi thiếu token | `worker/index.ts`, `tests/unit/goLiveHardening.test.ts` | **PASS (Verified Locally)** |
| **GL-18** | `/api/ready` tách `infrastructureReady` + `applicationSetup`, ẩn `missingTables`/`missingTriggers` | `worker/index.ts`, `tests/unit/d1BusinessIntegration.test.ts`, `tests/smoke/workerSmoke.ts` | **PASS (Verified Locally)** |
| **GL-19** | `POST /api/owner/users/:userId/revoke-sessions` nâng `min_valid_auth_time` (`0s` lag) | `worker/api/businessRoutes.ts`, `tests/unit/goLiveHardening.test.ts` | **PASS (Verified Locally)** |
| **GL-20** | Bulk allowlist giới hạn `<= 500` email cả ở server (`400`) lẫn client (`AllowlistPage`) | `worker/api/businessRoutes.ts`, `src/pages/teacher/AllowlistPage.tsx`, `tests/unit/goLiveHardening.test.ts` | **PASS (Verified Locally)** |
| **GL-21** | HTTP Security Headers (`public/_headers` -> `dist/_headers`) kèm COOP popup-safe & HSTS chuẩn | `public/_headers`, `scripts/verifyDeploymentConfig.ts`, `wrangler dev --local` header check | **PASS (Verified Locally)** |
| **GL-22** | Autosave debounce `2000ms` bảo vệ hạn mức D1 Free (`100k` rows written/ngày) | `src/utils/autosave.ts`, `src/pages/AttemptPage.tsx`, `tests/unit/autosave.test.ts` | **PASS (Verified Locally)** |
| **GL-23** | Hàng đợi IndexedDB phân tách theo `userId` + TTL 7 ngày + reconciliation khi reload | `src/utils/autosaveQueue.ts`, `src/pages/AttemptPage.tsx`, `tests/unit/autosaveQueue.test.ts` | **PASS (Verified Locally)** |
| **GL-24** | Dọn hàng đợi offline khi đăng xuất / đổi user (`providers.tsx`) & không lưu đáp án/điểm | `src/app/providers.tsx`, `src/utils/autosaveQueue.ts` | **PASS (Verified Locally)** |
| **GL-25** | Chuẩn hóa lỗi Firebase Popup (`popup-blocked`, `popup-closed-by-user`) & `409` bootstrap | `src/services/production/firebaseAuthService.ts`, `src/services/production/apiClient.ts` | **PASS (Verified Locally)** |
| **GL-26** | Template Staging cô lập (`wrangler.staging.jsonc.example`, `build:staging`, `verify:staging:config`) | `wrangler.staging.jsonc.example`, `vite.config.ts`, `scripts/verifyDeploymentConfig.ts` | **PASS (Verified Locally)** |
| **GL-27** | Production bundle cô lập hoàn toàn khỏi Demo/Seed/Mock (`0` sourcemaps, `0` sentinels) | `vite.config.ts`, `scripts/verifyProductionBundle.ts` | **PASS (Verified Locally)** |
| **GL-28** | Demo Mode độc lập (`MockAuthService`, `MockDataService`, `MockDemoStore`, Reset Demo Data) | `bun run build:demo && bun run test` | **PASS (Verified Locally)** |
| **GL-29** | TypeScript strict (`bun run lint`) đạt `0` lỗi | `bun run lint` | **PASS (Verified Locally)** |
| **GL-30** | Toàn bộ Unit + D1 Local Integration Tests (`108/108`) PASS | `bun run test` (`108/108`) | **PASS (Verified Locally)** |
| **GL-31** | Local D1 Restore Drill (`22` bảng, `7` triggers, `0` FK errors) | `bun run restore:drill:local` | **PASS (Verified Locally)** |
| **GL-32** | Local Miniflare concurrency checks (`15`, `30`, `50` CCU, `0` errors) | `LOAD_TEST_STUDENTS={15,30,50} bun run load:test:local` | **PASS (Verified Locally)** |
| **GL-33** | Worker HTTP Smoke Test (`health`, `ready`, `auth`, `404` JSON, SPA assets) | `bun run smoke:worker` | **PASS (Verified Locally)** |
| **GL-34** | Browser E2E Demo flow (Desktop `1440x900` + Mobile `390x844` overflow `0px` + Teacher bulk modal) | Chromium `playwright-cli` (`0` console/page errors) | **PASS (Verified Locally)** |
| **GL-35** | Browser Production build local (`wrangler dev --local` `/login` + `_headers`, zero `DEMO MODE`) | Chromium `playwright-cli` (`0` console/CSP/COOP errors) | **PASS (Verified Locally)** |
| **GL-36** | Audit dependencies (`bun audit --audit-level=high`) | Phát hiện 1 high transitive chưa dùng ở runtime (`@grpc/grpc-js@1.9.16` trong `@firebase/firestore`); Vite tree-shake loại bỏ hoàn toàn khỏi `dist/` | **ADVISORY DOCUMENTED** |
| **GL-37** | Đồng bộ CI workflow (`.github/workflows/ci.yml`) trên `ubuntu-latest` & `windows-latest` | `.github/workflows/ci.yml` đã cập nhật; cần push lên GitHub để xác nhận Run mới | **PENDING CI (Push Required)** |
| **GL-38** | Tài liệu vận hành, sao lưu, giám sát, phát hành & `ADR-001` giữ `Proposed` | `docs/STAGING_*`, `PRODUCTION_*`, `GO_LIVE_*` | **PASS (Verified Locally)** |
| **GL-39** | Cấp phát Firebase Project thực tế + bật Google Sign-In + Authorized Domain `quiz.tdy.io.vn` | Chờ người vận hành thực hiện trên Firebase Console | **PENDING OPERATOR (Remote)** |
| **GL-40** | Cấp phát D1 Staging/Production + chạy `d1:migrate:staging` & `d1:migrate:remote` + `INITIAL_OWNER_EMAIL` secret | Chờ người vận hành chạy bằng tài khoản Cloudflare thật | **PENDING OPERATOR (Remote)** |
| **GL-41** | Triển khai Staging (`deploy:staging`) & chạy `bun run load:test:staging` (`50/100/150` CCU thật) | Chờ người vận hành thực thi theo `docs/STAGING_DEPLOYMENT_RUNBOOK.md` | **PENDING OPERATOR (Remote)** |
| **GL-42** | Deploy Production lên `https://quiz.tdy.io.vn` + Bootstrap Owner + nhập ~500 câu hỏi & 10 lớp | Chờ người vận hành thực thi theo `docs/PRODUCTION_RELEASE_RUNBOOK.md` | **PENDING OPERATOR (Remote)** |
