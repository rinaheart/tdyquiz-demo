# MA TRẬN NGHIỆM THU GO-LIVE (`GO_LIVE_ACCEPTANCE_MATRIX` — `GL-01` → `GL-42`, `GL43-01` → `GL43-10`, `GL44-01` → `GL44-07` & `GL45-01` → `GL45-07`)

- **Phạm vi:** TdyQuiz Production MVP (`https://quiz.tdy.io.vn`)
- **Latest Verified HEAD trên GitHub:** `dcf66bca98269a645af548aa5ea75cd4682add50` — GitHub Actions **Run `#23`** (`47617440623`: `Verify ubuntu-latest` **PASS**, `Verify windows-latest` **PASS**, `Browser E2E ubuntu-24.04` **PASS**). *(Runs `#21` / `ec8c0c0` và `#22` / `ab6d977` là các sự cố lịch sử đã xử lý triệt để trước Run `#23`).*
- **Quy ước trạng thái trung thực:**
  - `PASS (Verified Locally)`: Đã kiểm chứng trực tiếp bằng mã nguồn + lệnh kiểm thử tự động/Miniflare/Chromium trên máy cục bộ.
  - `PASS (Run #23 + Local)`: Đã **PASS** trên GitHub Actions Run `#23` (`47617440623`, commit `dcf66bc`) và tiếp tục đạt trên máy cục bộ.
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
| **GL-29** | TypeScript strict (`bun run lint`) đạt `0` lỗi | `bun run lint` | **PASS (Run #23 + Local)** |
| **GL-30** | Toàn bộ Unit + D1 Local Integration Tests PASS | `bun run test` (chi tiết số test mới nhất xem tại `docs/GL45_IMPLEMENTATION_REPORT.md`) | **PASS (Run #23 + Local, GL-45 Extended)** |
| **GL-31** | Local D1 Restore Drill (`22` bảng, `7` triggers, `0` FK errors) | `bun run restore:drill:local` | **PASS (Run #23 + Local)** |
| **GL-32** | Local Miniflare concurrency checks (`15`, `50` CCU, `0` errors) | `LOAD_TEST_STUDENTS={15,50} bun run load:test:local` | **PASS (Run #23 + Local)** |
| **GL-33** | Worker HTTP Smoke Test (`health`, `ready`, `auth`, `404` JSON, SPA assets) | `bun run smoke:worker` | **PASS (Run #23 + Local)** |
| **GL-34** | Automated Browser E2E Demo flow (Desktop `1440x900` + Mobile `390x844` overflow `0px` + Full Attempt + Reset Demo) | `bun run test:e2e` (`tests/e2e/browserE2e.ts`) | **PASS (Run #23 + Local)** |
| **GL-35** | Automated Browser E2E Production Local Worker + D1 (Owner, Teacher, Active/Pending/Blocked, Zero-Bypass Dist, IDOR, Offline Queue) | `bun run test:e2e` (`tests/e2e/browserE2e.ts`) | **PASS (Run #23 + Local — Firebase Auth stubbed ở biên)** |
| **GL-36** | Fail-Closed Dependency Audit (`bun audit --json` + khóa `bun.lock` `@grpc/grpc-js@1.9.16` + Wrangler dry-run Worker scan, hạn `2027-03-05`) | `scripts/verifyDependencyAudit.ts`, `tests/unit/gl43Hardening.test.ts` | **PASS (Run #23 + Local, GL45-03 Hardened)** |
| **GL-37** | Đồng bộ CI workflow (`.github/workflows/ci.yml`) trên `ubuntu-latest` & `windows-latest` + `Browser E2E (ubuntu-24.04)` | **PASS toàn phần tại GitHub Actions Run `#23`** (`47617440623` trên `dcf66bc`) | **PASS (Run #23 — `G-11 = PASS`)** |
| **GL-38** | Tài liệu vận hành, cổng phát hành (`GO_LIVE_RELEASE_GATES.md`), mô hình tải đối soát SQL (`GL45-04`) & `ADR-001` giữ `Proposed` | `docs/GO_LIVE_RELEASE_GATES.md`, `docs/PRODUCTION_MONITORING_RUNBOOK.md`, `docs/GL45_IMPLEMENTATION_REPORT.md` | **PASS (Verified Locally)** |
| **GL-39** | Cấp phát Firebase Project thực tế + bật Google Sign-In + Authorized Domain `quiz.tdy.io.vn` & `<worker>.<subdomain>.workers.dev` | Chờ người vận hành thực hiện trên Firebase Console (`G-12`, `G-17`) | **PENDING OPERATOR (Remote)** |
| **GL-40** | Cấp phát D1 Staging/Production + chạy `d1:migrate:staging` & `d1:migrate:remote` + `INITIAL_OWNER_EMAIL` secret | Chờ người vận hành chạy bằng tài khoản Cloudflare thật (`G-13`, `G-14`, `G-18`) | **PENDING OPERATOR (Remote)** |
| **GL-41** | Triển khai Staging (`deploy:staging`), nghiệm thu 100 câu (`QUESTION_BANK_100_STAGING_ACCEPTANCE.md`) & `bun run load:test:staging` (`50/100/150` CCU) | Chờ người vận hành thực thi (`G-14`, `G-15`, `G-16`) | **PENDING OPERATOR (Remote)** |
| **GL-42** | Deploy Production lên `https://quiz.tdy.io.vn` + Bootstrap Owner + nhập ~500 câu hỏi & 10 lớp + backup `.sql` đầu tiên | Chờ người vận hành thực thi theo `docs/PRODUCTION_RELEASE_RUNBOOK.md` (`G-19`, `G-20`) | **PENDING OPERATOR (Remote)** |

---

## 2. Ma trận Đóng Phản biện Phase GL-43 (`GL43-01` → `GL43-10`) — Snapshot Lịch sử đã được GL-44/GL-45 Hiệu chỉnh

| Mã | Vấn đề Phản biện | Giải pháp & Bằng chứng Kiểm chứng | Trạng thái |
|---|---|---|---|
| **GL43-01** | Trùng `namespace_id` `1001`–`1005` giữa Staging và Production | Staging tách sang `2001`–`2005`, Production giữ `1001`–`1005`; `verifyDeploymentConfig.ts` từ chối mọi giao nhau giữa 2 môi trường (`gl43Hardening.test.ts`). | **PASS (Verified Locally)** |
| **GL43-02** | `GET /api/auth/session` dùng `RL_AUTH` (`30/60s`) theo IP gây `429` dưới Wi-Fi/NAT lớp học | Rate limit 2 tầng (`*-unauth:<ip>` vs `*:user:<firebaseUid>`). Test 50 UID đồng thời cùng IP đạt `50/50` `200 OK` (`gl43Hardening.test.ts`). | **PASS (Verified Locally)** |
| **GL43-03** | Tài liệu nói in-memory fallback chỉ dùng local nhưng runtime vẫn có thể rơi về in-memory nếu thiếu binding | `REQUIRE_RATE_LIMITS="true"` trong Staging & Production config; thiếu binding trả `503 RATE_LIMIT_UNAVAILABLE` (`gl43Hardening.test.ts`). | **PASS (Verified Locally)** |
| **GL43-04** | Chưa fail-closed khi thiếu rate-limit binding ở Production/Staging và cần khóa `x-forwarded-for` spoofing | `resolveClientIpKey` chỉ tin `cf-connecting-ip`; `verify:config` và `verify:staging:config` bắt buộc `vars.REQUIRE_RATE_LIMITS === "true"`. | **PASS (Verified Locally)** |
| **GL43-05** | Browser E2E mới dừng ở bằng chứng phiên thủ công, chưa có suite tự động tái lập trong repo & CI | Tạo `tests/e2e/browserE2e.ts` + job `browser-e2e`. *(Đã xử lý sự cố Run #21 trong `GL44-01` và PASS tại Run `#23`).* | **PASS (Run #23 + Local)** |
| **GL43-06** | `bun audit --audit-level=high` dùng `\|\| true` trên CI có thể che giấu lỗ hổng mới | Tạo `scripts/verifyDependencyAudit.ts`. *(Nâng cấp thêm trong `GL44-04` và siết khóa `bun.lock` trong `GL45-03`).* | **HARDENED IN GL44-04 & GL45-03** |
| **GL43-07** | Contract `POST /api/auth/bootstrap-owner` trong doc yêu cầu `{ confirmBootstrap: true }` nhưng handler chưa kiểm tra | Bắt buộc `confirmBootstrap === true` (`400`). *(Đã đảo thứ tự auth/rate-limit trước khi đọc body trong `GL44-06`).* | **HARDENED IN GL44-06** |
| **GL43-08** | CI mới kiểm tra `build:production`, chưa kiểm tra `build:staging` | Bổ sung `bun run build:staging && bun run verify:bundle:production` vào `.github/workflows/ci.yml`. | **PASS (Run #23 + Local)** |
| **GL43-09** | Báo cáo readiness/matrix còn ghi `PENDING CI` và hướng dẫn `*.workers.dev` chưa khớp Firebase Console | Sửa hướng dẫn `<worker-name>.<account-subdomain>.workers.dev`; rebaseline theo Run `#23` (`G-11 = PASS`) trong `GL45-01`. | **REBASELINED IN GL45-01** |
| **GL43-10** | Mô hình hạn mức D1 Free Tier cần bảng công thức định lượng theo từng câu lệnh SQL thực tế | Bổ sung secondary-index writes trong `GL44-05` và đối soát chính xác SQL `1.253` / `6.223` trong `GL45-04`. | **RECONCILED IN GL45-04** |

---

## 3. Ma trận Hoàn thiện Phase GL-44 (`GL44-01` → `GL44-07`)

| Mã | Hạng mục GL-44 | Giải pháp & Bằng chứng | Trạng thái |
|---|---|---|---|
| **GL44-01** | Sửa lỗi Browser E2E CI (`Run #21`) | Cố định `browser-e2e` sang `ubuntu-24.04`, dùng `./node_modules/.bin/playwright-core`, kiểm tra `NODE_PATH` dưới cả `bun` và `tsx`, log rõ phiên bản & đường dẫn Chromium, thêm `REQUIRE_ISOLATED_PLAYWRIGHT="true"`. | **PASS (Run #23 + Local)** |
| **GL44-02** | Kiểm toán & mở rộng E2E (`17` hạng mục) + Zero-Bypass | Bổ sung full attempt Demo Mode, màn hình Blocked & Teacher Production trên trình duyệt, quét zero-bypass `dist/`, ghi rõ ranh giới mock Firebase so với `G-15`. | **PASS (Run #23 + Local)** |
| **GL44-03** | Rebaseline cổng `G-01` → `G-20` & báo cáo phát hành | Chuẩn hóa 20 cổng phát hành & tách snapshot lịch sử *(đã được đồng bộ tiếp sang Run `#23` trong `GL45-01`)*. | **SUPERSEDED / UPDATED IN GL45-01** |
| **GL44-04** | Dependency Audit Fail-Closed (`bun audit --json`) + Wrangler Dry-Run | Từ chối empty/error/mismatch/unknown/expired; quét `wrangler deploy --dry-run` Worker bundle *(siết tiếp lockfile check trong `GL45-03`)*. | **PASS (Run #23 + Local, GL45-03 Hardened)** |
| **GL44-05** | Hiệu chỉnh mô hình D1 Free Tier kèm Secondary-Index Writes | Bảng tách `Base Table Rows` + `Secondary / PK Index Writes`, gắn nhãn `CALCULATED ESTIMATE — PENDING STAGING MEASUREMENT` *(đã đối soát SQL chính xác trong `GL45-04`)*. | **RECONCILED IN GL45-04** |
| **GL44-06** | Đảo thứ tự xử lý `POST /api/auth/bootstrap-owner` | Xác thực Bearer token & rate limit `RL_AUTH` **trước** `readRequestBodyBytesWithLimit` (`128 KiB`); bổ sung 6 kịch bản regression test. | **PASS (Run #23 + Local)** |
| **GL44-07** | Tài liệu nghiệm thu 100 câu hỏi Staging | Lập `docs/QUESTION_BANK_100_STAGING_ACCEPTANCE.md` gồm 20 checklist nghiệm thu + tiêu chí từ chối *(bổ sung luồng song song trong `GL45-05`)*. | **PASS (Verified Locally)** |

---

## 4. Ma trận Hoàn thiện Phase GL-45 (`GL45-01` → `GL45-07`)

| Mã | Hạng mục GL-45 | Giải pháp & Bằng chứng | Trạng thái |
|---|---|---|---|
| **GL45-01** | Rebaseline toàn bộ tài liệu Go-Live theo Run `#23` (`dcf66bc`) | Đồng bộ 5 trạng thái vòng đời & `G-01`..`G-11 = PASS`, giữ Run `#21`/`#22` làm sự cố lịch sử đã xử lý, giữ `G-12..G-16 = PENDING OPERATOR`, `G-17..G-20 = LOCKED`. | **PASS (Verified Locally)** |
| **GL45-02** | Sửa lệch contract `STAGING_DEPLOYMENT_RUNBOOK.md` ↔ `scripts/loadTestStaging.ts` | Thống nhất `LOAD_TEST_TARGET=staging`, `LOAD_TEST_CONFIRM=STAGING_ONLY`, `LOAD_TEST_BASE_URL`, `LOAD_TEST_STAGING_ALLOWLIST`, `LOAD_TEST_STAGING_TOKENS_FILE`; 0 request nếu guard lỗi, che token khỏi log, chặn file token trong `.gitignore`, khóa contract test. | **PASS (Verified Locally)** |
| **GL45-03** | Khóa ngoại lệ `@grpc/grpc-js` theo đúng `bun.lock` (`1.9.16` & chain) | `scripts/verifyDependencyAudit.ts` đọc `bun.lock`, kiểm tra đúng phiên bản `1.9.16` và chuỗi `firebase@13.4.0 > @firebase/firestore-compat@0.4.18 > @firebase/firestore@4.20.0 > @grpc/grpc-js@1.9.16`, fail-closed khi lệch version hoặc đứt chuỗi. | **PASS (Verified Locally)** |
| **GL45-04** | Đối soát công thức D1 Import (`1.253` / `6.223`) & giá Workers Paid (`$5/tháng`) | `scripts/d1CapacityModel.ts` + `tests/unit/d1CapacityModel.test.ts` khóa công thức `12N + 12C + B + 4` khớp `migrations/0001..0004` + `commitQuestionsImport`; đồng bộ `PRODUCTION_MONITORING_RUNBOOK.md`. | **PASS (Verified Locally)** |
| **GL45-05** | Tài liệu song song `G-12..G-14` vs phụ thuộc 100 câu (`G-15..G-16`) | Bổ sung bảng phụ thuộc luồng song song tại `docs/QUESTION_BANK_100_STAGING_ACCEPTANCE.md` (không bịa câu hỏi). | **PASS (Verified Locally)** |
| **GL45-06** | Khuyến nghị quản trị nhánh `main` (`protected: false`) & cổng deploy thủ công | Bổ sung Mục 5 tại `docs/PRODUCTION_RELEASE_RUNBOOK.md` (giữ mô hình 1 nhánh `main`, khuyến nghị required CI checks & no force push). | **PASS (Verified Locally)** |
| **GL45-07** | Kiểm thử toàn diện cục bộ & lập `docs/GL45_IMPLEMENTATION_REPORT.md` | Toàn bộ 15+ lệnh kiểm thử local (`lint`, `verify:*`, `audit`, `test`, `load:test`, `restore`, `builds`, `smoke`, `e2e`) được chạy lại sau chỉnh sửa cuối. | **PASS (Verified Locally)** |

