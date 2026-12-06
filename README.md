# TdyQuiz — Hệ thống Học tập & Kiểm tra Trắc nghiệm (`https://quiz.tdy.io.vn`)

Ứng dụng web giảng dạy, học tập và kiểm tra trắc nghiệm **TdyQuiz** (giao diện Tiếng Việt, thiết kế Mobile-first · Responsive, hỗ trợ bảng số liệu GFM Markdown an toàn XSS), vận hành song song ở **Demo Mode** (100% trình duyệt) và **Staging / Production Mode** trên **Firebase Authentication (Spark) + Cloudflare Workers + Cloudflare D1**.

- **Domain mục tiêu (Production):** `https://quiz.tdy.io.vn`
- **Trạng thái phát hành hiện tại (Phase GL-45 — `main` @ `dcf66bc`, CI Run `#23`):**
  - **Repository / Main Branch:** **`READY FOR STAGING (CI GREEN ON MAIN)`** *(Cổng `G-11` đã **PASS** toàn phần trên GitHub Actions Run `#23`: `Verify ubuntu-latest`, `Verify windows-latest`, `Browser E2E ubuntu-24.04`)*
  - **Public Production:** **`NO-GO FOR PUBLIC PRODUCTION UNTIL REAL STAGING GATES G-12..G-16 PASS`**

---

## 1. Công nghệ sử dụng

- **Frontend:** React 19, TypeScript (`strict: true`), Vite 8
- **Styling:** Tailwind CSS v4 (Font `Be Vietnam Pro` + `JetBrains Mono`)
- **Routing:** React Router v7 (`react-router-dom`)
- **Icons:** `lucide-react`
- **Backend & Persistence (Production/Staging):** Cloudflare Workers + Workers Static Assets + Cloudflare D1 (`22` bảng + `7` triggers qua migrations `0001`–`0004`) + Cloudflare Native Rate Limiting (`[[ratelimits]]`)
- **Persistence (Demo):** LocalStorage có namespace và version (`tdyquiz:demo:v1:*`)
- **Testing:** Node Test Runner (`node:test`) chạy qua `tsx` + Miniflare D1 local + Reproducible Headless Chromium E2E (`playwright-core`)

---

## 2. Cài đặt & Chạy Local

Dự án sử dụng **Bun** làm package manager chính đi kèm lockfile duy nhất `bun.lock` (package name: `tdyquiz-demo`).

```bash
# Cài đặt dependencies theo lockfile
bun install --frozen-lockfile

# Chạy môi trường phát triển Demo (cổng 3000)
bun run dev

# Kiểm tra TypeScript (strict)
bun run lint

# Kiểm tra hợp lệ các mẫu cấu hình triển khai & cô lập namespace_id Rate Limit (1001..1005 vs 2001..2005)
bun run verify:config
bun run verify:staging:config

# Kiểm tra cổng bảo mật phụ thuộc (0 unaccepted/expired advisories, 0 Firestore/gRPC imports)
bun run verify:audit

# Áp dụng migrations (0001 + 0002 + 0003 + 0004) lên Cloudflare D1 local
bun run d1:migrate:local

# Chạy toàn bộ unit, service & local D1 integration tests
bun run test

# Diễn tập Export/Restore D1 local (22 bảng + 7 triggers + FK check)
bun run restore:drill:local

# Kiểm thử khói đồng thời cục bộ trên Miniflare (Local Concurrency Smoke)
bun run load:test:local

# Build Staging / Production Mode và quét cô lập bundle (0 sourcemaps, 0 sentinels, dist/_headers tồn tại)
bun run build:staging
bun run verify:bundle:production
bun run build:production
bun run verify:bundle:production

# Build Demo Mode (VITE_APP_MODE=demo) và chạy smoke test Worker local
bun run build:demo
bun run smoke:worker

# Chạy bộ kiểm thử trình duyệt E2E tự động có thể tái lập (Demo Mode + Production Local Worker/D1)
bun run test:e2e
```

> **Các chế độ chạy song song (`VITE_APP_MODE`):**
> - **Demo Mode (`VITE_APP_MODE=demo`, `bun run build:demo`):** Hoạt động hoàn toàn trên trình duyệt qua `MockAuthService`, `MockDataService`, `MockDemoStore` và bộ dữ liệu mẫu `src/data/seed/**` (bao gồm 35 câu Dịch tễ học có bảng số liệu GFM Markdown), hiển thị `DemoModeBanner` và nút `Reset Demo Data`.
> - **Staging Mode (`--mode staging-app`, `bun run build:staging`):** Dựng bundle production cô lập (yêu cầu `.env.staging-app.local`) để triển khai lên Worker staging riêng (`wrangler.staging.jsonc.example`, `namespace_id` `2001`–`2005`, `REQUIRE_RATE_LIMITS="true"`) tách biệt hoàn toàn với `quiz.tdy.io.vn`.
> - **Production Mode (`VITE_APP_MODE=production`, `bun run build:production` / `--mode production-app`):** Yêu cầu cấu hình Firebase Web App công khai tại `.env.production-app.local` (hoặc biến CI tường minh khi build kiểm thử), sử dụng `FirebaseAuthService` + `ApiDataService` (autosave debounce `2000ms` + hàng đợi IndexedDB phân tách theo `userId`) gọi cùng origin `/api/*` trên Cloudflare Workers & Cloudflare D1 (**22 bảng + 7 triggers** qua `0001` + `0002` + `0003` + `0004`, `namespace_id` `1001`–`1005`, `REQUIRE_RATE_LIMITS="true"`), đồng thời plugin Vite tự động loại bỏ hoàn toàn mã mock/seed khỏi bundle `dist/`.

### Tài liệu Triển khai, Go-Live & Vận hành Production (`https://quiz.tdy.io.vn`)
- [`docs/GL45_IMPLEMENTATION_REPORT.md`](docs/GL45_IMPLEMENTATION_REPORT.md) — **Báo cáo Hoàn thiện Phase GL-45** (Rebaseline theo Run `#23` / `dcf66bc`, đồng bộ contract `load:test:staging`, ràng buộc chính xác `bun.lock` `@grpc/grpc-js@1.9.16`, đối soát công thức D1 `1.253`/`6.223` & Workers Paid `$5/tháng`, luồng song song `G-12..G-14` vs `100` câu hỏi, và khuyến nghị bảo vệ nhánh `main`).
- [`docs/GL44_IMPLEMENTATION_REPORT.md`](docs/GL44_IMPLEMENTATION_REPORT.md) — Báo cáo Hoàn thiện Phase GL-44 (Khắc phục CI Browser E2E `ubuntu-24.04`, `bun audit --json` Fail-Closed + Wrangler dry-run Worker scan, Bootstrap Request Ordering & Nghiệm thu 100 câu hỏi Staging).
- [`docs/QUESTION_BANK_100_STAGING_ACCEPTANCE.md`](docs/QUESTION_BANK_100_STAGING_ACCEPTANCE.md) — **Quy trình Bàn giao, Luồng Song song & 20 Bước Nghiệm thu Ngân hàng 100 Câu hỏi Trên Staging (`Gate G-15`)**.
- [`docs/GL43_IMPLEMENTATION_REPORT.md`](docs/GL43_IMPLEMENTATION_REPORT.md) — Báo cáo Phase GL-43 (Snapshot lịch sử về Rate-Limit Isolation, NAT Burst Safety 50 UID cùng IP & Fail-Closed `503`).
- [`docs/GO_LIVE_RELEASE_GATES.md`](docs/GO_LIVE_RELEASE_GATES.md) — **20 Cổng Kiểm soát Phát hành (`G-01` → `G-20`)**, 5 trạng thái vòng đời phát hành và ngưỡng nghiệm thu định lượng p95 cho Staging Load Test (`50 / 100 / 150` CCU).
- [`docs/GO_LIVE_READINESS_REPORT.md`](docs/GO_LIVE_READINESS_REPORT.md) — **Báo cáo Sẵn sàng Go-Live**, bảng trạng thái 15 phân hệ và checklist thao tác cho người vận hành.
- [`docs/GO_LIVE_HARDENING_REPORT.md`](docs/GO_LIVE_HARDENING_REPORT.md) — Báo cáo Hardening Go-Live (Rate Limiting `[[ratelimits]]`, Streaming `413` Body Limits, HTTP Security Headers `public/_headers`, IndexedDB Offline Queue & Fail-Closed Production Guards).
- [`docs/GO_LIVE_ACCEPTANCE_MATRIX.md`](docs/GO_LIVE_ACCEPTANCE_MATRIX.md) — Ma trận nghiệm thu `GL-01` → `GL-42`, `GL43-01` → `GL43-10`, `GL44-01` → `GL44-07` và `GL45-01` → `GL45-07`.
- [`docs/STAGING_DEPLOYMENT_RUNBOOK.md`](docs/STAGING_DEPLOYMENT_RUNBOOK.md) — Hướng dẫn cấp phát môi trường Staging tách biệt và chạy `load:test:staging` theo đúng hợp đồng biến môi trường chuẩn hóa.
- [`docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`](docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md) — Hướng dẫn cấu hình Cloudflare D1, Firebase Auth và triển khai lên `https://quiz.tdy.io.vn`.
- [`docs/PRODUCTION_RELEASE_RUNBOOK.md`](docs/PRODUCTION_RELEASE_RUNBOOK.md) — Quy trình cắt chuyển phát hành (Cutover), Smoke Check, Rollback và Khuyến nghị Bảo vệ Nhánh `main` cho `quiz.tdy.io.vn`.
- [`docs/PRODUCTION_BACKUP_RESTORE_RUNBOOK.md`](docs/PRODUCTION_BACKUP_RESTORE_RUNBOOK.md) — Quy trình sao lưu & phục hồi 2 tầng (D1 Time Travel + `wrangler d1 export --remote`).
- [`docs/PRODUCTION_MONITORING_RUNBOOK.md`](docs/PRODUCTION_MONITORING_RUNBOOK.md) — Quy trình giám sát Workers, mô hình định lượng hạn mức D1 Free Tier **đối soát SQL thật & secondary-index writes** (`scripts/d1CapacityModel.ts`) và xử lý cảnh báo `429`/`413`/`503`/`5xx`.
- [`docs/PRODUCTION_OPERATIONS_RUNBOOK.md`](docs/PRODUCTION_OPERATIONS_RUNBOOK.md) — Sổ tay vận hành hàng ngày và thu hồi quyền truy cập.
- [`docs/API_CONTRACT.md`](docs/API_CONTRACT.md) — Đặc tả API backend `/api/*`.
- [`docs/PHASE_C0_FINAL_HARDENING_REPORT.md`](docs/PHASE_C0_FINAL_HARDENING_REPORT.md), [`docs/PHASE_C0_1_VERIFICATION_CLOSURE_REPORT.md`](docs/PHASE_C0_1_VERIFICATION_CLOSURE_REPORT.md), [`docs/PHASE_C0_2_IMPORT_CONCURRENCY_HARDENING_REPORT.md`](docs/PHASE_C0_2_IMPORT_CONCURRENCY_HARDENING_REPORT.md) — Chuỗi báo cáo hardening Phase C.0 → C.0.2.

Workflow CI đa nền tảng tại `.github/workflows/ci.yml` (`Verify ubuntu-latest` và `Verify windows-latest`, `fail-fast: false`) cộng với job `Browser E2E (ubuntu-24.04)` — đã xác nhận **PASS toàn phần tại Run `#23`** (`47617440623` trên `dcf66bc`) — tự động chạy `bun run lint`, `bun run verify:config`, `bun run verify:staging:config`, `bun run verify:audit` (ràng buộc đúng version `bun.lock`), `bun run d1:migrate:local`, `bun run test`, `LOAD_TEST_STUDENTS=15 bun run load:test:local`, `bun run restore:drill:local`, `bun run build:staging && bun run verify:bundle:production`, `bun run build:production && bun run verify:bundle:production`, `bun run build:demo && bun run smoke:worker`, và `bun run test:e2e` cho mọi `push` và `pull_request` vào nhánh `main`.

---

## 3. Tài khoản Demo mặc định

| Email | Vai trò | Trạng thái | Mục đích kiểm thử |
|---|---|---|---|
| `teacher@example.test` | Giảng viên | `active` | Quản lý Accept List, thêm hàng loạt, duyệt yêu cầu, Reset Demo Data |
| `sv01@example.test` | Sinh viên (`YK24A`) | `active` | Đầy đủ quyền học tập, làm bài, autosave, reload, xem lịch sử mẫu |
| `sv02@example.test` | Sinh viên (`YK24B`) | `active` | Kiểm tra tách biệt lịch sử giữa hai sinh viên |
| `sv03@example.test` | Sinh viên (`YK24A`) | `pending` | Kiểm tra màn hình chờ giảng viên phê duyệt |
| `sv04@example.test` | Sinh viên (`DD25A`) | `blocked` | Kiểm tra màn hình tài khoản bị khóa |
| `newstudent@example.test` | Chưa có trong Accept List | `unregistered` | Kiểm tra luồng gửi yêu cầu quyền truy cập mới rồi để Giảng viên duyệt |

---

## 4. Khôi phục dữ liệu Demo (Reset Demo Data)

Bạn có thể nhấn nút **Reset Demo Data** (có hộp thoại xác nhận) tại:
- Trang Đăng nhập (`/login`)
- Trang Tổng quan Giảng viên (`/teacher`)

Chức năng này khôi phục toàn bộ Accept List, danh sách yêu cầu, các bài làm (attempts), câu trả lời đã lưu và lịch sử về trạng thái mẫu ban đầu.

---

## 5. Giới hạn bảo mật của Demo Mode & Các phần chưa tích hợp

> **Lưu ý quan trọng:** Đây là bản **Demo MVP** nhằm kiểm thử luồng nghiệp vụ và trải nghiệm người dùng.

1. **Không phải xác thực Google thật:** Đăng nhập Google đang được mô phỏng qua chọn email; hệ thống không xác minh danh tính Google, không lưu mật khẩu thật và không lưu Google OAuth token.
2. **Bảo vệ đáp án ở mức mô phỏng:** Tuy `StudentQuestionPayload` đã tách `correctOptionId` và `explanation` ra khỏi payload gửi lên UI khi đang làm bài, toàn bộ ngân hàng câu hỏi mẫu vẫn nằm trong bundle client (`src/data/seed/questions.ts`). Trong phiên bản Production, ngân hàng câu hỏi và chấm điểm bắt buộc phải nằm phía server/RPC.
3. **Phân quyền ở mức client:** Route guard và kiểm tra role/accessStatus trong `MockDataService` chỉ mô phỏng hành vi nghiệp vụ. Phiên bản Production bắt buộc enforce bằng RLS/Backend authorization.
4. **Chưa tích hợp Production:** Chưa kết nối Supabase, Firebase, Cloudflare D1, Google OAuth Client hay DNS production `quiz.tdy.io.vn`. Xem chi tiết đánh giá và lộ trình chuyển đổi trong thư mục `docs/`.

---

## 6. Tài liệu kèm theo

### Tài liệu Demo MVP (Giai đoạn A & A.1)
- [`docs/PROJECT_OVERVIEW.md`](docs/PROJECT_OVERVIEW.md) — Tổng quan dự án, phạm vi MVP và các giả định.
- [`docs/DEMO_GUIDE.md`](docs/DEMO_GUIDE.md) — Kịch bản trình diễn & hướng dẫn kiểm thử A–G.
- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md) — Kiến trúc hiện tại (Backend-agnostic service layer) và ranh giới bảo mật.
- [`docs/DATA_MODEL.md`](docs/DATA_MODEL.md) — Mô hình dữ liệu domain và khóa LocalStorage.
- [`docs/DEMO_QA_REPORT.md`](docs/DEMO_QA_REPORT.md) — Báo cáo kiểm toán, ổn định hóa & nghiệm thu Phase A.1.

### Tài liệu Nghiên cứu, Rà soát & Thiết kế Kiến trúc Production (Giai đoạn B.0, B.0.1 & B.0.2)
- [`docs/PHASE_B0_2_REVIEW_REPORT.md`](docs/PHASE_B0_2_REVIEW_REPORT.md) — **Báo cáo hoàn thiện tài liệu cuối cùng Phase B.0.2** (xử lý triệt để race condition / zero-row update trong One-Time Owner Bootstrap, chuẩn hóa tổng số **20 bảng** = 19 bảng nghiệp vụ + 1 bảng `system_settings`, chuẩn hóa thuật ngữ JWT gồm **2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field `firebase.sign_in_provider` = 11 fields/parameters** qua 10 validation checks, và phân tách rõ thiết kế đã rà soát với các kiểm thử thực nghiệm `PENDING` cho Phase B.1).
- [`docs/PHASE_B0_1_REVIEW_REPORT.md`](docs/PHASE_B0_1_REVIEW_REPORT.md) — Báo cáo rà soát & chuẩn hóa kiến trúc Phase B.0.1 (định giá Firebase Auth Spark vs Identity Platform, 4 nhóm giới hạn Cloudflare D1, nguồn xác minh chính thức và kế hoạch kiểm thử tải).
- [`docs/PRODUCTION_REQUIREMENTS.md`](docs/PRODUCTION_REQUIREMENTS.md) — Kiểm toán repository hiện tại, yêu cầu nghiệp vụ Production (quy mô MVP: 1 môn học, ~10 bài × ~50 câu = ~500 câu, ~10 lớp × ~30 SV = ~300 SV) và các quyết định cần chốt.
- [`docs/ARCHITECTURE_OPTIONS.md`](docs/ARCHITECTURE_OPTIONS.md) — Phân tích tích hợp Firebase Auth Spark (phân biệt rõ Standard Spark vs Identity Platform Spark 3.000 DAU vs Blaze 50.000 MAU), bảng 11 fields/parameters của Firebase ID Token (2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field `firebase.sign_in_provider`) và so sánh 3 phương án Backend/Database.
- [`docs/PRODUCTION_SECURITY_MODEL.md`](docs/PRODUCTION_SECURITY_MODEL.md) — Sơ đồ ranh giới tin cậy, kiểm tra đủ 11 fields/parameters của JWT (2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field `firebase.sign_in_provider` qua 10 validation checks), cơ chế One-Time Owner Bootstrap không race condition, append-only `audit_logs`, và rà soát HSTS/CSP.
- [`docs/DATA_MODEL_PROPOSAL.md`](docs/DATA_MODEL_PROPOSAL.md) — Thiết kế Logical Relational Schema (**20 bảng tổng cộng = 19 bảng nghiệp vụ + 1 bảng quản lý trạng thái hệ thống `system_settings`**), cơ chế monotonic upsert và chiến lược Sao lưu & Phục hồi 2 tầng (D1 Time Travel 7 ngày + Export `.sql` dài hạn).
- [`docs/ARCHITECTURE_DECISION_RECORD.md`](docs/ARCHITECTURE_DECISION_RECORD.md) — Hồ sơ quyết định kiến trúc (`ADR-001`) đã chuẩn hóa và trả lời trực tiếp 7 câu hỏi quyết định.
- [`docs/PRODUCTION_ROADMAP.md`](docs/PRODUCTION_ROADMAP.md) — Chiến lược chuyển đổi bảo toàn Demo Mode, lộ trình 10 Vertical Slices và **Kế hoạch Kiểm thử Hiệu năng (50 / 100 / 150 concurrent users — trạng thái `PENDING`)**.
- [`docs/FREE_TIER_OPTIONS.md`](docs/FREE_TIER_OPTIONS.md) — Nghiên cứu hạn mức Free-tier từ nguồn chính thức (xác minh ngày `2026-12-04`) và bài toán tải cho quy mô ~300 sinh viên.

### Tài liệu Triển khai & Kiểm thử Backend Foundation (Giai đoạn B.1 — Slice 0, Slice 1A, Phase B.1.1 & Phase B.1.1.1)
- [`docs/SLICE_0_1_HARDENING_REPORT.md`](docs/SLICE_0_1_HARDENING_REPORT.md) — Báo cáo Hardening Slice 0 (Windows `cmd.exe` spawn, xác minh dọn dẹp tiến trình `taskkill` / POSIX process group, kết quả GitHub Actions Run #8 PASS trên cả Ubuntu & Windows) và chuẩn hóa contract Auth Session.
- [`docs/SLICE_1A_AUTH_RUNTIME_REPORT.md`](docs/SLICE_1A_AUTH_RUNTIME_REPORT.md) — Báo cáo triển khai & nghiệm thu Phase B.1 / Slice 1A (Firebase ID Token Verifier dùng `jose`, JWKS cache & key rotation, migration D1 `0001_auth_core.sql` cho 4 bảng core + 5 triggers, `D1AccountStateReader`, `OwnerBootstrap` kèm bộ kiểm thử tích hợp trên D1 local).
- [`docs/PHASE_B1_1_AUTH_RUNTIME_HARDENING_REPORT.md`](docs/PHASE_B1_1_AUTH_RUNTIME_HARDENING_REPORT.md) — Báo cáo Hardening Bảo mật Runtime Xác thực & Chuẩn hóa Owner Bootstrap (Phase B.1.1, đã xác minh CI trên GitHub Actions Run #10 tại commit `48d26eb3e8f59721421c87f1eb531d108c42f03a`).
- [`docs/PHASE_B1_1_1_CONSISTENCY_FIX_REPORT.md`](docs/PHASE_B1_1_1_CONSISTENCY_FIX_REPORT.md) — **Báo cáo Hoàn thiện Tính Nhất quán Auth Contract & Cache-Control (Phase B.1.1.1)** (bổ sung xử lý `Cache-Control: no-cache` → TTL `0`, xử lý xoay khóa `kid` đồng thời khi đang tải `cache-miss` ban đầu, chốt chính sách thay đổi email trên `firebase_uid` bất biến & ngữ nghĩa `provider_email`, thống nhất contract Option B `status: 'blocked', user: null` cho `GET /api/auth/session`, và đồng bộ toàn bộ bằng chứng kiểm thử với GitHub Actions Run #10).



