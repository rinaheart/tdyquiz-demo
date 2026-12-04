# TdyQuiz — Demo MVP (Giai đoạn A)

Ứng dụng web giảng dạy, học tập và kiểm tra trắc nghiệm **TdyQuiz** (giao diện Tiếng Việt, thiết kế Mobile-first · Responsive), xây dựng theo chiến lược **Demo-first · Backend-agnostic · Free-tier-only**.

- **Domain mục tiêu (Production):** `https://quiz.tdy.io.vn`
- **Giai đoạn hiện tại:** Giai đoạn A — Demo MVP hoạt động hoàn toàn trên trình duyệt bằng `MockAuthService`, `MockDataService` và `LocalStorage` (không yêu cầu Supabase, Firebase, Google OAuth Client, Backend server hay API key).

---

## 1. Công nghệ sử dụng

- **Frontend:** React 19, TypeScript (`strict: true`), Vite 8
- **Styling:** Tailwind CSS v4 (Font `Be Vietnam Pro` + `JetBrains Mono`)
- **Routing:** React Router v7 (`react-router-dom`)
- **Icons:** `lucide-react`
- **Persistence (Demo):** LocalStorage có namespace và version (`tdyquiz:demo:v1:*`)
- **Testing:** Node Test Runner (`node:test`) chạy qua `tsx` cho unit/service tests

---

## 2. Cài đặt & Chạy Local

Dự án sử dụng **Bun** làm package manager chính đi kèm lockfile duy nhất `bun.lock` (package name: `tdyquiz-demo`).

```bash
# Cài đặt dependencies theo lockfile
bun install --frozen-lockfile

# Chạy môi trường phát triển (cổng 3000)
bun run dev

# Kiểm tra TypeScript (strict)
bun run lint

# Chạy toàn bộ unit, service & local D1 integration tests
bun run test

# Áp dụng migration 0001_auth_core.sql lên Cloudflare D1 local
bun run d1:migrate:local

# Build bản production
bun run build

# Chạy Worker local phục vụ Static Assets (dist/) + Worker API (/api/*)
bun run dev:worker

# Chạy smoke test HTTP tự động trên Worker local (yêu cầu đã chạy bun run build)
bun run smoke:worker
```

> **Cảnh báo (Slice 0, Slice 1A & Phase B.1.1 — Frontend vẫn ở Demo Mode):** Khi chạy frontend hoặc Worker local (`http://localhost:8787`), giao diện React SPA vẫn đang chạy **Demo Mode** (`MockAuthService`, `MockDataService`, `LocalStorage` và đăng nhập mock). Slice 1A và Phase B.1.1 đã hoàn thiện **Backend Authentication Foundation & Runtime Security Hardening** (`worker/auth/firebaseTokenVerifier.ts`, `migrations/0001_auth_core.sql`, `worker/auth/d1AccountStateReader.ts` **read-only 100%**, `worker/auth/ownerBootstrap.ts` với route riêng `POST /api/auth/bootstrap-owner` và route kiểm tra phiên `GET /api/auth/session`), nhưng chưa chuyển frontend sang Production Mode và chưa kết nối Firebase project hay Cloudflare D1 từ xa.

### Kiểm chứng Worker Local, Static Assets & Auth Routes (Slice 0 + Slice 1A + Phase B.1.1)

Sau khi chạy `bun run build`, `bun run d1:migrate:local` và mở `bun run dev:worker` ở một terminal (mặc định tại `http://localhost:8787`, có thể cấu hình biến môi trường local qua `.dev.vars` sao chép từ `.dev.vars.example`), bạn có thể kiểm tra trực tiếp các hành vi routing hoặc chạy `bun run smoke:worker` (tự khởi tạo và xác minh dọn dẹp tiến trình `wrangler dev`):

1. **`GET /api/health` & `HEAD /api/health`** → HTTP `200`, `Content-Type: application/json; charset=utf-8`, body `{"ok":true}` (hoặc rỗng với `HEAD`):
   ```bash
   curl -i http://localhost:8787/api/health
   ```
2. **`GET /api/auth/session` (Read-Only 100%)** → Chỉ chấp nhận HTTP `GET` (`POST`/`HEAD`/`OPTIONS` trả `405` kèm `Allow: GET`) và chỉ thực hiện truy vấn `SELECT` trên D1 (tuyệt đối không có side effect ghi dữ liệu hay tự động bootstrap); thiếu hoặc sai Bearer token trả `401 Unauthorized` kèm `WWW-Authenticate: Bearer` và `Cache-Control: no-store`:
   ```bash
   curl -i http://localhost:8787/api/auth/session
   ```
3. **`POST /api/auth/bootstrap-owner` (Dedicated One-Time Owner Bootstrap)** → Chỉ chấp nhận HTTP `POST` (`GET`/`HEAD`/`OPTIONS` trả `405` kèm `Allow: POST`); thiếu hoặc sai Bearer token trả `401 Unauthorized` kèm `WWW-Authenticate: Bearer` và `Cache-Control: no-store`; thực thi khởi tạo Owner một lần duy nhất an toàn (`200` khi vừa bootstrap thành công, `409 Conflict` khi không đủ điều kiện hoặc đã bootstrap):
   ```bash
   curl -i -X POST http://localhost:8787/api/auth/bootstrap-owner
   ```
4. **`GET /api/<unknown>`** → HTTP `404`, `Content-Type: application/json; charset=utf-8` (`{"error":"Not Found"}`), không bao giờ trả `index.html` kể cả ở chế độ `Sec-Fetch-Mode: navigate`:
   ```bash
   curl -i http://localhost:8787/api/unknown-route
   ```
5. **Static Assets & SPA fallback (`/login` và JS/CSS trong `dist/`)** → `/login` trả HTTP `200` `text/html`, các tệp `/assets/*.js` và `/assets/*.css` trả HTTP `200` với đúng `Content-Type` (`text/javascript` / `text/css`):
   ```bash
   curl -i http://localhost:8787/login
   ```

Workflow CI đa nền tảng tại `.github/workflows/ci.yml` (`ubuntu-latest` và `windows-latest`, `fail-fast: false`) tự động chạy `bun run lint`, `bun run d1:migrate:local`, `bun run test`, `bun run build`, và `bun run smoke:worker` cho mọi `push` và `pull_request` vào nhánh `main`.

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



