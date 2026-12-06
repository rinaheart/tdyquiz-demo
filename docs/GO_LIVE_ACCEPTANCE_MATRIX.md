# MA TRẬN NGHIỆM THU GO-LIVE (`GO_LIVE_ACCEPTANCE_MATRIX` — `GL-01` → `GL-42` & `GL43-01` → `GL43-10`)

- **Phạm vi:** TdyQuiz Production MVP (`https://quiz.tdy.io.vn`)
- **Baseline GitHub Actions đã xác minh:** Run `#19` (`47514875395`) trên commit `5a416f3b9d4e894c62050d3dcb7abca5c167f5be` (`ubuntu-latest` PASS, `windows-latest` PASS).
- **Quy ước trạng thái trung thực:**
  - `PASS (Verified Locally)`: Đã kiểm chứng trực tiếp bằng mã nguồn + lệnh kiểm thử tự động/Miniflare/Chromium trên máy cục bộ.
  - `PASS (Run #19 Baseline) / READY FOR PUSH (GL-43)`: Đã PASS trên GitHub Actions Run `#19` cho baseline `5a416f3` và các bổ sung Phase `GL-43` đã PASS toàn bộ ở local, sẵn sàng cho lần push kế tiếp.
  - `PENDING OPERATOR (Remote)`: Thao tác hạ tầng/biến thật/tải từ xa trên Firebase hoặc Cloudflare Staging/Production do người vận hành thực hiện.

---

## 1. Ma trận Kiểm soát Nền tảng (`GL-01` → `GL-42`)

| Mã | Hạng mục Yêu cầu / Kiểm soát | Bằng chứng Mã nguồn / Kiểm thử / Tài liệu | Trạng thái |
|---|---|---|---|
| **GL-01** | Baseline audit & danh sách kiểm soát đầu vào | `docs/GO_LIVE_BASELINE_AUDIT.md` | **PASS (Verified Locally)** |
| **GL-02** | Xác minh Firebase ID Token (11 fields / 10 checks RS256 JWKS) | `worker/auth/firebaseTokenVerifier.ts`, `tests/unit/firebaseTokenVerifier.test.ts` | **PASS (Verified Locally)** |
| **GL-03** | Tách `GET /api/auth/session` read-only & `POST /api/auth/bootstrap-owner` write-intent (`confirmBootstrap: true`) | `worker/authSession.ts`, `worker/auth/ownerBootstrap.ts`, `tests/unit/d1AuthIntegration.test.ts`, `tests/unit/gl43Hardening.test.ts` | **PASS (Verified Locally)** |
| **GL-04** | Race-free One-Time Owner Bootstrap + SQLite trigger bảo vệ `system_settings` | `migrations/0001_auth_core.sql`, `tests/unit/d1AuthIntegration.test.ts` (`H1-01`..`H1-17`) | **PASS (Verified Locally)** |
| **GL-05** | `audit_logs` append-only ở cả Repository & SQLite Trigger | `migrations/0001_auth_core.sql`, `tests/unit/d1AuthIntegration.test.ts` | **PASS (Verified Locally)** |
| **GL-06** | Schema D1 đầy đủ 22 bảng + 7 triggers (`0001`–`0004`, không sửa `0001`–`0004`) | `migrations/0001..0004`, `scripts/restoreDrillLocal.ts` | **PASS (Verified Locally)** |
| **GL-07** | Option B Scoped Teacher Question Bank (giảng viên chỉ quản lý topic thuộc lớp mình) | `worker/repositories/businessRepository.ts`, `tests/unit/d1BusinessIntegration.test.ts` | **PASS (Verified Locally)** |
| **GL-08** | Answer key isolation (`correctOptionId`/`explanation` không gửi trong `in_progress`) | `worker/repositories/businessRepository.ts`, `tests/unit/d1BusinessIntegration.test.ts`, `tests/e2e/browserE2e.ts` | **PASS (Verified Locally)** |
| **GL-09** | Server-controlled grading policy (`passThresholdPercent` chỉ lấy từ `topics`) | `worker/api/businessRoutes.ts`, `tests/unit/goLiveHardening.test.ts` | **PASS (Verified Locally)** |
| **GL-10** | Atomic finalization lease (`30s`) + reclaim + chống stale worker ghi đè | `worker/repositories/businessRepository.ts`, `tests/unit/d1BusinessIntegration.test.ts` | **PASS (Verified Locally)** |
| **GL-11** | Access request approval atomic `decision_nonce` + scope guard (`overrideClassId`) | `worker/repositories/businessRepository.ts`, `tests/unit/phaseC0Hardening.test.ts` | **PASS (Verified Locally)** |
| **GL-12** | Allowlist reconciliation + `block_scope = 'global'` không thể mở khóa gián tiếp | `worker/repositories/businessRepository.ts`, `tests/unit/phaseC0Hardening.test.ts` | **PASS (Verified Locally)** |
| **GL-13** | Question import chunking (`<= 40` câu/req) + SHA-256 + SQL lease fencing (`30s`) + GFM Table | `worker/services/questionImportService.ts`, `tests/unit/phaseC02ImportLease.test.ts`, `tests/unit/gfmTableImport.test.ts` | **PASS (Verified Locally)** |
| **GL-14** | Cloudflare `[[ratelimits]]` 5 bindings tách biệt `namespace_id` (`1001..1005` Prod vs `2001..2005` Staging) | `worker/api/rateLimit.ts`, `wrangler.*.jsonc.example`, `scripts/verifyDeploymentConfig.ts`, `tests/unit/gl43Hardening.test.ts` | **PASS (Verified Locally)** |
| **GL-15** | Phản hồi `429` kèm header `Retry-After`, fail-closed `503` khi thiếu binding bắt buộc & map UI tiếng Việt | `worker/api/rateLimit.ts`, `src/services/production/apiClient.ts`, `tests/unit/gl43Hardening.test.ts` | **PASS (Verified Locally)** |
| **GL-16** | Streaming request body byte limit (`128 KiB` chuẩn / `512 KiB` import -> `413`) | `worker/api/requestBody.ts`, `worker/index.ts`, `tests/unit/goLiveHardening.test.ts` | **PASS (Verified Locally)** |
| **GL-17** | Bảo vệ `POST /api/auth/bootstrap-owner` trả `413` khi vượt `128 KiB`, giữ `401` khi thiếu token, bắt buộc `confirmBootstrap: true` (`400`) | `worker/auth/ownerBootstrap.ts`, `tests/unit/goLiveHardening.test.ts`, `tests/unit/gl43Hardening.test.ts` | **PASS (Verified Locally)** |
| **GL-18** | `/api/ready` tách `infrastructureReady` + `applicationSetup`, ẩn `missingTables`/`missingTriggers` | `worker/index.ts`, `tests/unit/d1BusinessIntegration.test.ts`, `tests/smoke/workerSmoke.ts` | **PASS (Verified Locally)** |
| **GL-19** | `POST /api/owner/users/:userId/revoke-sessions` nâng `min_valid_auth_time` (`0s` lag) | `worker/api/businessRoutes.ts`, `tests/unit/goLiveHardening.test.ts` | **PASS (Verified Locally)** |
| **GL-20** | Bulk allowlist giới hạn `<= 500` email cả ở server (`400`) lẫn client (`AllowlistPage`) | `worker/api/businessRoutes.ts`, `src/pages/teacher/AllowlistPage.tsx`, `tests/unit/goLiveHardening.test.ts` | **PASS (Verified Locally)** |
| **GL-21** | HTTP Security Headers (`public/_headers` -> `dist/_headers`) kèm COOP popup-safe & HSTS chuẩn | `public/_headers`, `scripts/verifyDeploymentConfig.ts`, `scripts/verifyProductionBundle.ts` | **PASS (Verified Locally)** |
| **GL-22** | Autosave debounce `2000ms` bảo vệ hạn mức D1 Free (`100k` rows written/ngày) | `src/utils/autosave.ts`, `src/pages/AttemptPage.tsx`, `tests/unit/autosave.test.ts` | **PASS (Verified Locally)** |
| **GL-23** | Hàng đợi IndexedDB phân tách theo `userId` + TTL 7 ngày + reconciliation khi reload | `src/utils/autosaveQueue.ts`, `src/pages/AttemptPage.tsx`, `tests/unit/autosaveQueue.test.ts`, `tests/e2e/browserE2e.ts` | **PASS (Verified Locally)** |
| **GL-24** | Dọn hàng đợi offline khi đăng xuất / đổi user (`providers.tsx`) & không lưu đáp án/điểm | `src/app/providers.tsx`, `src/utils/autosaveQueue.ts`, `tests/e2e/browserE2e.ts` | **PASS (Verified Locally)** |
| **GL-25** | Chuẩn hóa lỗi Firebase Popup (`popup-blocked`, `popup-closed-by-user`) & `409` bootstrap | `src/services/production/firebaseAuthService.ts`, `src/services/production/apiClient.ts` | **PASS (Verified Locally)** |
| **GL-26** | Template Staging cô lập (`wrangler.staging.jsonc.example`, `build:staging`, `verify:staging:config`) | `wrangler.staging.jsonc.example`, `vite.config.ts`, `scripts/verifyDeploymentConfig.ts` | **PASS (Verified Locally)** |
| **GL-27** | Production & Staging bundle cô lập hoàn toàn khỏi Demo/Seed/Mock/Firestore/gRPC (`0` sourcemaps, `0` sentinels) | `vite.config.ts`, `scripts/verifyProductionBundle.ts` | **PASS (Verified Locally)** |
| **GL-28** | Demo Mode độc lập (`MockAuthService`, `MockDataService`, `MockDemoStore`, Reset Demo Data) | `bun run build:demo && bun run test && bun run test:e2e` | **PASS (Verified Locally)** |
| **GL-29** | TypeScript strict (`bun run lint`) đạt `0` lỗi | `bun run lint` | **PASS (Verified Locally)** |
| **GL-30** | Toàn bộ Unit + D1 Local Integration Tests (`119/119`) PASS | `bun run test` (`119/119`) | **PASS (Verified Locally)** |
| **GL-31** | Local D1 Restore Drill (`22` bảng, `7` triggers, `0` FK errors) | `bun run restore:drill:local` | **PASS (Verified Locally)** |
| **GL-32** | Local Miniflare concurrency checks (`15`, `30`, `50` CCU, `0` errors) | `LOAD_TEST_STUDENTS={15,30,50} bun run load:test:local` | **PASS (Verified Locally)** |
| **GL-33** | Worker HTTP Smoke Test (`health`, `ready`, `auth`, `404` JSON, SPA assets) | `bun run smoke:worker` | **PASS (Verified Locally)** |
| **GL-34** | Automated Browser E2E Demo flow (Desktop `1440x900` + Mobile `390x844` overflow `0px` + GFM Table + Reset Demo) | `bun run test:e2e` (`tests/e2e/browserE2e.ts`) | **PASS (Verified Locally)** |
| **GL-35** | Automated Browser E2E Production Local Worker + D1 (Owner, Teacher, Active/Pending/Blocked Student, IDOR, Offline Queue) | `bun run test:e2e` (`tests/e2e/browserE2e.ts`) | **PASS (Verified Locally)** |
| **GL-36** | Automated Dependency Advisory Gate (`bun run verify:audit`) kèm ngày hết hạn rà soát `2027-03-05` | `scripts/verifyDependencyAudit.ts`, `tests/unit/gl43Hardening.test.ts` | **PASS (Verified Locally)** |
| **GL-37** | Đồng bộ CI workflow (`.github/workflows/ci.yml`) trên `ubuntu-latest` & `windows-latest` + `browser-e2e` | Run `#19` (`47514875395`) PASS trên `5a416f3`; `.github/workflows/ci.yml` cập nhật cho `GL-43` | **PASS (Run #19 Baseline) / READY FOR PUSH (GL-43)** |
| **GL-38** | Tài liệu vận hành, cổng phát hành (`GO_LIVE_RELEASE_GATES.md`), mô hình tải SQL & `ADR-001` giữ `Proposed` | `docs/GO_LIVE_RELEASE_GATES.md`, `docs/GL43_IMPLEMENTATION_REPORT.md` | **PASS (Verified Locally)** |
| **GL-39** | Cấp phát Firebase Project thực tế + bật Google Sign-In + Authorized Domain `quiz.tdy.io.vn` & `<worker>.<subdomain>.workers.dev` | Chờ người vận hành thực hiện trên Firebase Console (`G-13`) | **PENDING OPERATOR (Remote)** |
| **GL-40** | Cấp phát D1 Staging/Production + chạy `d1:migrate:staging` & `d1:migrate:remote` + `INITIAL_OWNER_EMAIL` secret | Chờ người vận hành chạy bằng tài khoản Cloudflare thật (`G-13`, `G-17`) | **PENDING OPERATOR (Remote)** |
| **GL-41** | Triển khai Staging (`deploy:staging`) & chạy `bun run load:test:staging` (`50/100/150` CCU thật) + E2E trình duyệt Staging | Chờ người vận hành thực thi theo `docs/STAGING_DEPLOYMENT_RUNBOOK.md` (`G-14`, `G-15`, `G-16`) | **PENDING OPERATOR (Remote)** |
| **GL-42** | Deploy Production lên `https://quiz.tdy.io.vn` + Bootstrap Owner + nhập ~500 câu hỏi & 10 lớp + backup `.sql` đầu tiên | Chờ người vận hành thực thi theo `docs/PRODUCTION_RELEASE_RUNBOOK.md` (`G-18`, `G-19`, `G-20`) | **PENDING OPERATOR (Remote)** |

---

## 2. Ma trận Đóng Phản biện Phase GL-43 (`GL43-01` → `GL43-10`)

| Mã | Vấn đề Phản biện | Giải pháp & Bằng chứng Kiểm chứng | Trạng thái |
|---|---|---|---|
| **GL43-01** | Trùng `namespace_id` `1001`–`1005` giữa Staging và Production | Staging tách sang `2001`–`2005`, Production giữ `1001`–`1005`; `verifyDeploymentConfig.ts` từ chối mọi giao nhau giữa 2 môi trường (`gl43Hardening.test.ts`). | **PASS (Verified Locally)** |
| **GL43-02** | `GET /api/auth/session` dùng `RL_AUTH` (`30/60s`) theo IP gây `429` dưới Wi-Fi/NAT lớp học | Rate limit 2 tầng: thiếu/sai token tính vào `auth-session-unauth:<ip>`; token hợp lệ xác minh 1 lần duy nhất và tính vào `auth-session:user:<firebaseUid>`. Test 50 UID đồng thời cùng IP đạt `50/50` `200 OK` (`gl43Hardening.test.ts`). | **PASS (Verified Locally)** |
| **GL43-03** | Tài liệu nói in-memory fallback chỉ dùng local nhưng runtime vẫn có thể rơi về in-memory nếu thiếu binding | Thêm `REQUIRE_RATE_LIMITS="true"` trong cả Staging & Production config; khi thiếu binding bắt buộc, `createMissingRequiredRateLimitBinding` trả `503 RATE_LIMIT_UNAVAILABLE` (fail-closed) (`gl43Hardening.test.ts`). | **PASS (Verified Locally)** |
| **GL43-04** | Chưa fail-closed khi thiếu rate-limit binding ở Production/Staging và cần khóa `x-forwarded-for` spoofing | `resolveClientIpKey` chỉ tin `cf-connecting-ip`; `verify:config` và `verify:staging:config` bắt buộc `vars.REQUIRE_RATE_LIMITS === "true"` (`gl43Hardening.test.ts`). | **PASS (Verified Locally)** |
| **GL43-05** | Browser E2E mới dừng ở bằng chứng phiên thủ công, chưa có suite tự động tái lập trong repo & CI | Tạo `tests/e2e/browserE2e.ts` (`bun run test:e2e`) chạy Chromium headless cho cả Demo Mode và Production Local Worker + D1 (5 vai trò, IDOR, Offline Queue, Mobile `390x844`) + job `browser-e2e` trong `.github/workflows/ci.yml`. | **PASS (Verified Locally)** |
| **GL43-06** | `bun audit --audit-level=high` dùng `\|\| true` trên CI có thể che giấu lỗ hổng mới | Tạo `scripts/verifyDependencyAudit.ts` (`bun run verify:audit`), thay `\|\| true` trên CI, quét `0` import Firestore/gRPC trong `src/`/`worker/`/`dist/` và chặn mọi advisory ngoài danh sách hoặc quá hạn `2027-03-05`. | **PASS (Verified Locally)** |
| **GL43-07** | Contract `POST /api/auth/bootstrap-owner` trong doc yêu cầu `{ confirmBootstrap: true }` nhưng handler chưa kiểm tra | `worker/auth/ownerBootstrap.ts` đọc stream body tối đa `128 KiB` 1 lần, bắt buộc `confirmBootstrap === true` (trả `400 VALIDATION_ERROR` nếu thiếu/sai), chuyển tiếp `displayName` tùy chọn và bỏ qua mọi trường `userId`/`email`/`role` giả mạo (`gl43Hardening.test.ts`). | **PASS (Verified Locally)** |
| **GL43-08** | CI mới kiểm tra `build:production`, chưa kiểm tra `build:staging` | Bổ sung bước `Verify Staging Build & Bundle Isolation` (`bun run build:staging && bun run verify:bundle:production`) vào `.github/workflows/ci.yml`. | **PASS (Verified Locally)** |
| **GL43-09** | Báo cáo readiness/matrix còn ghi `PENDING CI` và hướng dẫn `*.workers.dev` chưa khớp Firebase Console | Đồng bộ bằng chứng GitHub Actions Run `#19` (`47514875395`) trên commit `5a416f3b9d4e894c62050d3dcb7abca5c167f5be`, đổi hướng dẫn sang tên miền đầy đủ `<worker-name>.<account-subdomain>.workers.dev`, và lập `docs/GO_LIVE_RELEASE_GATES.md`. | **PASS (Verified Locally)** |
| **GL43-10** | Mô hình hạn mức D1 Free Tier cần bảng công thức định lượng theo từng câu lệnh SQL thực tế | Bổ sung bảng định lượng chi tiết theo đúng SQL trong `businessRepository.ts` và kịch bản 100 / 300 / 500 sinh viên/ngày tại `docs/PRODUCTION_MONITORING_RUNBOOK.md` & `docs/GL43_IMPLEMENTATION_REPORT.md`. | **PASS (Verified Locally)** |

