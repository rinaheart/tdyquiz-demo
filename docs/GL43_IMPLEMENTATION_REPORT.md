# BÁO CÁO TRIỂN KHAI PHASE GL-43 (`GL43_IMPLEMENTATION_REPORT`) — HISTORICAL SNAPSHOT

> **Lưu ý Đồng bộ Lịch sử (`GL44-03`):** Tài liệu này là **snapshot lịch sử tại thời điểm kết thúc Phase GL-43**. Sau khi push lên nhánh `main`, GitHub Actions Run `#21` (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47606553206`) trên commit `ec8c0c019e15eb94dd0a8f57c52d68f26a954604` đã bị **FAIL** ở job `Browser E2E (ubuntu-latest)` do runner `ubuntu-26.04` không tương thích `playwright-core@1.51.0`. Các mục về CI Browser E2E, Dependency Audit fail-closed, Owner Bootstrap order và D1 Capacity Model đã được cập nhật và thay thế bởi **`docs/GL44_IMPLEMENTATION_REPORT.md`** và **`docs/GO_LIVE_RELEASE_GATES.md`**.

- **Dự án:** TdyQuiz (`https://quiz.tdy.io.vn`)
- **Repository:** `https://github.com/rinaheart/tdyquiz-demo` (Nhánh: `main`)
- **Baseline tại thời điểm GL-43:** Commit `5a416f3b9d4e894c62050d3dcb7abca5c167f5be` — GitHub Actions Run `#19` (`47514875395`, `ubuntu-latest` PASS & `windows-latest` PASS — chưa có `browser-e2e`).
- **Trạng thái Vòng đời Hiện tại (xem `docs/GO_LIVE_RELEASE_GATES.md`):** **`CONDITIONAL GO FOR STAGING PREPARATION`** / **`NO-GO FOR PUBLIC PRODUCTION UNTIL REAL STAGING GATES PASS`**.

---

## 1. Bảng Kiểm toán Đầu vào & Đóng Vấn đề (`GL43-01` → `GL43-10`)

| Mã | Vấn đề Phản biện Go-Live | Hiện trạng tại Baseline (`5a416f3`) | Giải pháp Đã Triển khai trong Phase GL-43 | Trạng thái |
|---|---|---|---|---|
| **GL43-01** | `wrangler.staging.jsonc.example` và `wrangler.production.jsonc.example` dùng chung `namespace_id` `1001`–`1005` trong cùng tài khoản Cloudflare | Chạy `load:test:staging` có nguy cơ trừ trực tiếp vào bộ đếm Rate Limit của Production `quiz.tdy.io.vn`. | Đổi `wrangler.staging.jsonc.example` sang dải `namespace_id` `"2001"`–`"2005"`, giữ Production ở `"1001"`–`"1005"`. Bổ sung `validateCrossEnvironmentRateLimitIsolation` trong `scripts/verifyDeploymentConfig.ts` từ chối mọi giao nhau giữa 2 môi trường. | **CLOSED & VERIFIED** |
| **GL43-02** | `GET /api/auth/session` áp dụng `RL_AUTH` (`30 req / 60s`) theo khóa `auth-session:<clientIp>` trước khi xác thực JWT | Khi 30–150 sinh viên trong cùng phòng học dùng chung 1 IP Wi-Fi/NAT đăng nhập đồng thời, người thứ 31 trở đi bị trả `429 RATE_LIMITED`. | Thiết kế Rate Limit 2 tầng tại `worker/authSession.ts` và `worker/auth/ownerBootstrap.ts`: request thiếu/sai Bearer token bị tính vào `*-unauth:<ip>`; request mang Firebase ID Token hợp lệ được xác thực RS256 **đúng 1 lần** và tính vào khóa cô lập `*:user:<firebaseUid>`. | **CLOSED & VERIFIED** |
| **GL43-03** | Tài liệu ghi bộ đếm in-memory chỉ dùng cho local/test nhưng `resolveRateLimitBindings` ở runtime vẫn tự rơi về `createInMemoryRateLimitBinding` nếu thiếu binding | Mâu thuẫn giữa tài liệu và runtime; nếu cấu hình thiếu binding trên Cloudflare thì Worker âm thầm dùng bộ nhớ cục bộ mỗi isolate thay vì cảnh báo lỗi cấu hình. | Thêm biến `REQUIRE_RATE_LIMITS: "true"` vào `vars` của cả `wrangler.production.jsonc.example` và `wrangler.staging.jsonc.example`. Khi `REQUIRE_RATE_LIMITS="true"` mà thiếu binding, `createMissingRequiredRateLimitBinding` trả ngay `503 RATE_LIMIT_UNAVAILABLE`. | **CLOSED & VERIFIED** |
| **GL43-04** | Chưa cưỡng chế `REQUIRE_RATE_LIMITS="true"` khi kiểm tra config và `resolveClientIpKey` còn đọc `x-forwarded-for` | Client có thể giả mạo header `x-forwarded-for` nếu đi qua đường không chuẩn hoặc xoay khóa IP của nhánh unauthenticated. | `resolveClientIpKey` tại `worker/api/rateLimit.ts` chỉ đọc `cf-connecting-ip` (không bao giờ tin `x-forwarded-for`); `scripts/verifyDeploymentConfig.ts` bắt buộc `vars.REQUIRE_RATE_LIMITS === "true"`. | **CLOSED & VERIFIED** |
| **GL43-05** | Browser E2E mới được thực hiện thủ công trong phiên kiểm toán, chưa có kịch bản tự động tái lập trong repo & CI | Người vận hành hoặc CI không thể chạy lại một lệnh duy nhất để chứng minh E2E trình duyệt cho cả Demo Mode và Production Local Worker + D1. | Tạo `tests/e2e/browserE2e.ts` (`bun run test:e2e`) chạy Chromium headless kiểm chứng toàn diện Demo Mode, Production Local Worker + D1 (5 vai trò), Security Invariants, Offline Queue & Mobile `390x844` (`0px` overflow), tích hợp vào job `browser-e2e` trong `.github/workflows/ci.yml`. | **CLOSED & VERIFIED** |
| **GL43-06** | Bước `bun audit --audit-level=high \|\| true` trên CI chỉ in log mà không chặn khi phát sinh lỗ hổng bảo mật mới | Nếu xuất hiện CVE/GHSA mới ngoài `@grpc/grpc-js` (transitive của `@firebase/firestore`), CI vẫn báo xanh. | Tạo `scripts/verifyDependencyAudit.ts` (`bun run verify:audit`) thay thế `\|\| true` trên CI: quét mã nguồn & `dist/` đảm bảo `0` import Firestore/gRPC, parse kết quả `bun audit` và fail ngay nếu có advisory lạ hoặc khi quá hạn rà soát (`2027-03-05`). | **CLOSED & VERIFIED** |
| **GL43-07** | `docs/API_CONTRACT.md` quy định `POST /api/auth/bootstrap-owner` nhận `{ "confirmBootstrap": true }` nhưng handler `ownerBootstrap.ts` chưa kiểm tra body | Bất kỳ POST hợp lệ nào có Bearer token của `INITIAL_OWNER_EMAIL` (kể cả body rỗng `{}`) đều kích hoạt bootstrap mà không cần cờ xác nhận tường minh. | `createOwnerBootstrapHandler` tại `worker/auth/ownerBootstrap.ts` đọc raw body bytes 1 lần (`<= 128 KiB`), bắt buộc JSON body có `confirmBootstrap === true` (trả `400 VALIDATION_ERROR` nếu thiếu hoặc khác `true`), chuyển tiếp `displayName` tùy chọn và bỏ qua mọi trường `userId`/`email`/`role` giả mạo. | **CLOSED & VERIFIED** |
| **GL43-08** | `.github/workflows/ci.yml` chỉ kiểm tra `bun run build:production`, chưa kiểm tra `bun run build:staging` | Lỗi cấu hình mode `staging-app` có thể lọt qua CI. | Bổ sung bước `Verify Staging Build & Bundle Isolation` (`bun run build:staging && bun run verify:bundle:production`) vào `.github/workflows/ci.yml` và bắt buộc `dist/_headers` tồn tại trong `scripts/verifyProductionBundle.ts`. | **CLOSED & VERIFIED** |
| **GL43-09** | Tài liệu còn ghi `PENDING CI`, hướng dẫn Firebase Authorized Domain còn viết `*.workers.dev`, và chưa tách bạch 20 cổng phát hành | Không phản ánh bằng chứng GitHub Actions Run `#19` đã PASS; Firebase Console không chấp nhận wildcard `*.workers.dev`. | Đồng bộ bằng chứng Run `#19` (`47514875395`) trên commit `5a416f3b9d4e894c62050d3dcb7abca5c167f5be`, sửa hướng dẫn thành tên miền đầy đủ `<worker-name>.<account-subdomain>.workers.dev`, và tạo `docs/GO_LIVE_RELEASE_GATES.md` định nghĩa 5 trạng thái & 20 cổng `G-01` → `G-20`. | **CLOSED & VERIFIED** |
| **GL43-10** | Đánh giá hạn mức D1 Free Tier mới ở mức ước lượng định tính, thiếu bảng công thức định lượng theo từng câu lệnh SQL thực tế | Khó xác định điểm chạm ngưỡng 70% / 85% khi quy mô tăng từ 100 lên 300 hoặc 500 sinh viên/ngày. | Lập bảng định lượng dựa trên đúng từng câu lệnh SQL trong `worker/repositories/businessRepository.ts` và tính toán chi tiết cho 3 kịch bản 100 / 300 / 500 sinh viên/ngày tại `docs/PRODUCTION_MONITORING_RUNBOOK.md` và Mục 6 bên dưới. | **CLOSED & VERIFIED** |

---

## 2. Thiết kế Rate-Limit Cô lập, NAT Burst Safety & Fail-Closed `503` (`GL43-01` → `GL43-04`)

### 2.1. Bảng Phân hoạch `namespace_id` Giữa Production và Staging

| Binding Name | Mục đích & Giới hạn (`period: 60s`) | Production `namespace_id` (`wrangler.production.jsonc.example`) | Staging `namespace_id` (`wrangler.staging.jsonc.example`) |
|---|---|---|---|
| `RL_AUTH` | Các endpoint `/api/auth/*` (`limit: 30 / 60s`) | `"1001"` | `"2001"` |
| `RL_ACCESS_REQUESTS` | Gửi yêu cầu truy cập (`limit: 10 / 60s`) | `"1002"` | `"2002"` |
| `RL_TEACHER_ADMIN` | Quản trị lớp, allowlist, owner, duyệt yêu cầu (`limit: 60 / 60s`) | `"1003"` | `"2003"` |
| `RL_QUESTION_IMPORT` | Preview & commit nhập ngân hàng câu hỏi (`limit: 30 / 60s`) | `"1004"` | `"2004"` |
| `RL_ATTEMPTS` | Sinh đề, autosave, flag, nộp bài (`limit: 120 / 60s`) | `"1005"` | `"2005"` |

- `scripts/verifyDeploymentConfig.ts` kiểm tra:
  1. Đủ 5 binding bắt buộc trong từng file.
  2. Mỗi `namespace_id` là chuỗi số nguyên dương (`/^[1-9]\d*$/`), không trùng lặp nội bộ.
  3. `vars.REQUIRE_RATE_LIMITS === "true"`.
  4. `validateCrossEnvironmentRateLimitIsolation`: tập hợp `namespace_id` của Staging và Production **giao nhau bằng rỗng (`∅`)**.

### 2.2. Cơ chế Rate Limit 2 Tầng An toàn NAT (`RL_AUTH`)
- **Nhánh chưa xác thực / token lỗi (`*-unauth:<ip>`):**
  - Nếu thiếu header `Authorization: Bearer <token>` hoặc `verifyIdToken` thất bại, request bị trừ vào khóa theo IP (`auth-session-unauth:<ip>`, `auth-bootstrap-unauth:<ip>`, `auth-init-unauth:<ip>`, `auth-sync-unauth:<ip>`).
  - Nếu vượt quá `30 req / 60s` từ một IP tấn công thăm dò token sai, Worker trả `429 RATE_LIMITED` kèm `Retry-After: 60` thay vì `401`.
- **Nhánh đã xác thực (`*:user:<firebaseUid>`):**
  - Khi JWT hợp lệ, `verifyIdToken` chỉ chạy **đúng 1 lần duy nhất**, sau đó bộ đếm `RL_AUTH` được tính trên khóa `auth-session:user:<firebaseUid>` (hoặc `auth-bootstrap:user:<firebaseUid>`).
  - Mỗi sinh viên có ngân sách `30 req / 60s` độc lập hoàn toàn với các sinh viên khác cùng địa chỉ IP `cf-connecting-ip`.
- **Bằng chứng kiểm thử đồng thời (`tests/unit/gl43Hardening.test.ts`):**
  - `50` sinh viên khác nhau (`uid-nat-01` .. `uid-nat-50`) gửi đồng thời `GET /api/auth/session` từ cùng một IP `cf-connecting-ip: 203.0.113.88` -> cả **`50/50` request trả về `200 OK`**.
  - Một UID duy nhất gửi `31` request liên tiếp -> `30` request đầu trả `200 OK`, request thứ `31` trả `429 RATE_LIMITED`.
  - `35` request token rác từ cùng IP `203.0.113.99` bị chặn `429` ở request thứ `31`, nhưng ngay sau đó một sinh viên hợp lệ trên chính IP `203.0.113.99` vẫn đăng nhập thành công (`200 OK`).

### 2.3. Fail-Closed `503 RATE_LIMIT_UNAVAILABLE`
- Khi `env.REQUIRE_RATE_LIMITS === "true"` (bắt buộc trên cả Staging và Production) mà bất kỳ binding `RL_*` nào bị thiếu ở runtime, `resolveRateLimitBindings` gắn sentinel `createMissingRequiredRateLimitBinding(bindingName)`.
- Mọi lời gọi `enforceRateLimit` trên binding bị thiếu trả về HTTP `503 Service Unavailable` (`{ "error": "...", "code": "RATE_LIMIT_UNAVAILABLE" }`) và ghi log `[worker] RATE_LIMIT_BINDING_MISSING`.

---

## 3. Cưỡng chế Contract `POST /api/auth/bootstrap-owner` (`GL43-07`)

- `worker/auth/ownerBootstrap.ts` (`createOwnerBootstrapHandler`):
  1. Đọc stream body một lần duy nhất qua `readRequestBodyBytesWithLimit(request, 131_072)` -> trả `413 PAYLOAD_TOO_LARGE` nếu vượt `128 KiB`.
  2. Kiểm tra Bearer token và áp dụng rate limit 2 tầng (`auth-bootstrap-unauth:<ip>` cho request thiếu/sai token; `auth-bootstrap:user:<uid>` cho token hợp lệ).
  3. Giải mã JSON từ buffer đã đọc và kiểm tra nghiêm ngặt `parsedBody.confirmBootstrap === true`. Nếu body rỗng, JSON lỗi, thiếu `confirmBootstrap`, hoặc `confirmBootstrap: false`, trả ngay `400 Bad Request` (`code: "VALIDATION_ERROR"`).
  4. Nếu có `displayName` hợp lệ (chuỗi khác rỗng sau `trim()`), chuyển tiếp xuống `executeOwnerBootstrap` để lưu vào `app_users.display_name`.
  5. Mọi trường nhạy cảm do client tự chèn (`userId`, `email`, `role`) bị bỏ qua hoàn toàn; định danh và email chỉ lấy từ Firebase ID Token đã xác thực RS256.

---

## 4. Bộ Kiểm thử Trình duyệt Tự động Có thể Tái lập (`GL43-05` — `bun run test:e2e`)

Tệp `tests/e2e/browserE2e.ts` khởi chạy Chromium headless qua `playwright-core` (không đưa bất kỳ backdoor hay nhánh mã test nào vào bundle `dist/`) và kiểm chứng tự động 4 nhóm kịch bản:

1. **Nhóm A — Demo Mode E2E (`bun run build:demo`):**
   - Kiểm tra banner Demo Mode, đăng nhập Sinh viên Active (`sv01@example.test`), mở đề thi có bảng số liệu GFM Markdown (`<table>`, `<thead>`, `<tbody>` hiển thị đúng, `0` lỗi XSS), chọn đáp án, nộp bài và xem kết quả + giải thích.
   - Kiểm tra tài khoản `pending` (`sv03@example.test`), `blocked` (`sv04@example.test`), luồng gửi yêu cầu truy cập của `newstudent@example.test`, đăng nhập Giảng viên (`teacher@example.test`), mở modal thêm hàng loạt (`<= 500` email), duyệt yêu cầu và Reset Demo Data.
2. **Nhóm B — Production Local Worker + Local D1 E2E (`bun run build:production`):**
   - Phục vụ trực tiếp gói `dist/` Production nguyên bản (đã qua `verify:bundle:production`) kèm toàn bộ 7 HTTP Security Headers từ `dist/_headers` và định tuyến `/api/*` vào `handleApiRequest` gắn Miniflare D1 local (22 bảng + 7 triggers).
   - Seed phiên Firebase Auth trực tiếp vào IndexedDB `firebaseLocalStorageDb` của trình duyệt và chặn biên mạng `identitytoolkit.googleapis.com` / `securetoken.googleapis.com` bằng Playwright route interception để giao tiếp với `FirebaseAuthService` thật.
   - Kiểm chứng đầy đủ 5 vai trò trên giao diện trình duyệt thật:
     - **Owner** (`owner@tdy.test`): thấy màn hình xác nhận One-Time Owner Bootstrap -> nhấn **"Xác nhận khởi tạo quyền Owner"** -> gọi `POST /api/auth/bootstrap-owner` với `{ "confirmBootstrap": true }` -> vào `/teacher`.
     - **Teacher** (`teacher1@tdy.test`): quản lý lớp được giao, nhập câu hỏi GFM Markdown table, duyệt yêu cầu truy cập.
     - **Active Student** (`sv.active@tdy.test`): vào `/dashboard`, tạo lượt làm bài mới, hiển thị bảng GFM Markdown trong câu hỏi, chọn đáp án, autosave, nộp bài và xem điểm số/giải thích.
     - **Pending Student** (`sv.pending@tdy.test`): chỉ thấy màn hình chờ phê duyệt `/pending`, gửi yêu cầu truy cập, không thể vào `/dashboard`.
     - **Blocked Student** (`sv.blocked@tdy.test`): bị khóa tại `/blocked`.
3. **Nhóm C — Bất biến Bảo mật & Hàng đợi Offline IndexedDB:**
   - Xác minh payload `GET /api/attempts/:attemptId` khi `in_progress` tuyệt đối không chứa `correctOptionId` hay `explanation`.
   - Xác minh hàng đợi IndexedDB `tdyquiz_autosave_queue_v1` không lưu `correctOptionId` hay điểm số, tự động đồng bộ lại khi mạng khôi phục + tải lại trang, và tự động xóa sạch các bản ghi của user khi đăng xuất (`clearAutosaveQueueForUser`).
   - Xác minh chống IDOR giữa 2 sinh viên (`404`/`403`), chống giảng viên truy cập lớp của giảng viên khác (`403`), và chống sinh viên/giảng viên gọi API `/api/owner/*` (`403`).
4. **Nhóm D — Kiểm tra Responsive Desktop & Mobile + Console/Page Error Gate:**
   - Kiểm tra cả khung nhìn Desktop (`1440x900`) và Mobile (`390x844`) trên các trang chính: `document.documentElement.scrollWidth <= window.innerWidth` (`0px` tràn ngang).
   - Xác nhận `0` uncaught `pageerror` và `0` console error.

---

## 5. Cổng Bảo mật Phụ thuộc Có Thời hạn Rà soát (`GL43-06` — `bun run verify:audit`)

| Mã Advisory | Gói bị ảnh hưởng | Mức độ | Đường dẫn phụ thuộc | Lý do Chấp nhận Tạm thời & Biện pháp Cô lập | Ngày hết hạn Rà soát (`expiresOn`) |
|---|---|---|---|---|---|
| `GHSA-m9gg-hp2v-232j` | `@grpc/grpc-js < 1.13.6` (trong `bun.lock`: `1.9.16`) | `high` | `firebase@13.4.0` -> `@firebase/firestore` -> `@grpc/grpc-js` | TdyQuiz chỉ import `firebase/app` và `firebase/auth`, không sử dụng Firestore hay gRPC. `scripts/verifyDependencyAudit.ts` và `scripts/verifyProductionBundle.ts` quét cả `src/`, `worker/`, `dist/`, và Worker bundle từ `wrangler --dry-run` xác nhận `0` tham chiếu tới `firebase/firestore` hay `@grpc/grpc-js`. | `2027-03-05` |
| `GHSA-f596-whhp-79r4` | `@grpc/grpc-js < 1.13.6` (trong `bun.lock`: `1.9.16`) | `low` | `firebase@13.4.0` -> `@firebase/firestore` -> `@grpc/grpc-js` | Như trên — mã gRPC thuộc gói con `@firebase/firestore` không bao giờ được nạp vào Worker hay bundle trình duyệt `dist/`. | `2027-03-05` |

- Lệnh `bun run verify:audit` đã thay thế `bun audit --audit-level=high || true` trong `.github/workflows/ci.yml` (và được gia cố sang `bun audit --json` fail-closed trong Phase `GL-44`). Bất kỳ GHSA mới nào ngoài 2 mã trên hoặc khi thời gian hệ thống vượt quá `2027-03-05` sẽ làm CI fail ngay lập tức.

---

## 6. Mô hình Định lượng Hạn mức Free Tier theo SQL Thực tế (`GL43-10`)

### 6.1. Chi phí D1 Rows Read / Written trên Từng Thao tác Nghiệp vụ (`worker/repositories/businessRepository.ts`)
Với một đề thi có **$Q$ câu hỏi** (mặc định $Q = 20$) và **$S$ lần lưu đáp án thực tế sau debounce `2000ms`** trên mỗi lượt làm bài:

| Thao tác API | D1 Rows Written | D1 Rows Read (ước tính) | Diễn giải câu lệnh SQL thực tế |
|---|---|---|---|
| Đăng nhập / Khởi tạo phiên (`GET /api/auth/session` + `POST /api/auth/initialize`) | `1` – `2` rows | `4` – `8` rows | Đọc `system_settings`, `app_users`, `student_email_allowlist`; cập nhật `last_seen_at` khi initialize. |
| Tạo lượt làm bài mới (`POST /api/attempts`) | $1 + Q$ rows | $10 + 3Q$ rows | `1` dòng `attempts` + $Q$ dòng `attempt_questions` (kèm đọc pool câu hỏi & options của chủ đề). |
| Autosave một câu trả lời (`PUT /api/attempts/:id/responses/:qid`) | `1` row | `3` rows | `INSERT INTO attempt_responses ... ON CONFLICT DO UPDATE WHERE excluded.revision > attempt_responses.revision` (nhờ debounce `2000ms`, số lần ghi thực tế $S \approx 1{,}15 \times Q$). |
| Nộp bài & Chấm điểm (`POST /api/attempts/:id/submit`) | $3 + Q$ rows | $4 + 2Q$ rows | `1` dòng claim finalization lease trên `attempts` + $Q$ dòng cập nhật `attempt_question_results` + `1` dòng `attempt_results` + `1` dòng hoàn tất `attempts`. |
| **Tổng cộng cho 1 lượt làm bài hoàn chỉnh ($Q = 20$, $S = 23$)** | **$47$ rows written / lượt** | **$\approx 183$ rows read / lượt** | Công thức tổng quát: $\text{Writes/attempt} = 4 + 2Q + S$; $\text{Reads/attempt} \approx 14 + 5Q + 3S$. |

### 6.2. Bảng Dự phóng Tải Ngày theo Quy mô 100 / 300 / 500 Sinh viên

| Quy mô Sinh viên Hoạt động / Ngày | Kịch bản Sử dụng ($Q = 20$, $S = 23$) | Tổng Lượt Làm bài / Ngày | Worker API Requests / Ngày (Trần Free: `100.000`) | D1 Rows Written / Ngày (Trần Free: `100.000`) | D1 Rows Read / Ngày (Trần Free: `5.000.000`) | Đánh giá So với Hạn mức Free Tier |
|---|---|---|---|---|---|---|
| **100 sinh viên/ngày** | Trung bình (`2` lượt/SV) | `200` lượt | `~6.000` req (`6,0%`) | `~12.300` rows (`12,3%`) | `~42.600` rows (`0,85%`) | **AN TOÀN (`< 15%` mọi chỉ số)** |
| **100 sinh viên/ngày** | Cao điểm ôn thi (`3` lượt/SV) | `300` lượt | `~8.700` req (`8,7%`) | `~18.450` rows (`18,5%`) | `~63.900` rows (`1,28%`) | **AN TOÀN (`< 20%` mọi chỉ số)** |
| **300 sinh viên/ngày (Mục tiêu MVP)** | Trung bình (`2` lượt/SV) | `600` lượt | `~18.000` req (`18,0%`) | `~36.900` rows (`36,9%`) | `~127.800` rows (`2,56%`) | **AN TOÀN (`~37%` D1 writes)** |
| **300 sinh viên/ngày (Mục tiêu MVP)** | Cao điểm ôn thi (`3` lượt/SV) | `900` lượt | `~26.100` req (`26,1%`) | `~55.350` rows (`55,4%`) | `~191.700` rows (`3,83%`) | **ĐỦ DÙNG (`~55%` D1 writes, dưới ngưỡng cảnh báo 70%)** |
| **500 sinh viên/ngày (Mở rộng)** | Trung bình (`2` lượt/SV) | `1.000` lượt | `~30.000` req (`30,0%`) | `~61.500` rows (`61,5%`) | `~213.000` rows (`4,26%`) | **CẦN GIÁM SÁT (`~62%` D1 writes)** |
| **500 sinh viên/ngày (Mở rộng)** | Cao điểm ôn thi (`3` lượt/SV) | `1.500` lượt | `~43.500` req (`43,5%`) | `~92.250` rows (`92,3%`) | `~319.500` rows (`6,39%`) | **SÁT TRẦN FREE TIER (`92,3%` D1 writes > ngưỡng 85% -> Cần chia ca thi hoặc nâng cấp Workers Paid $5/tháng)** |

---

## 7. Tổng hợp Bằng chứng Kiểm chứng Phase 11

| # | Lệnh Kiểm chứng | Kết quả Thực thi |
|---|---|---|
| 1 | `bun run lint` | **PASS (`0` lỗi TypeScript strict)** |
| 2 | `bun run verify:config && bun run verify:staging:config` | **PASS (Disjoint `namespace_id` `1001..1005` vs `2001..2005`, `REQUIRE_RATE_LIMITS="true"`, `public/_headers` hợp lệ)** |
| 3 | `bun run verify:audit` | **PASS (`0` unaccepted advisories, `0` expired exceptions, `0` Firestore/gRPC imports)** |
| 4 | `bun run d1:migrate:local` | **PASS (`0001`–`0004` applied)** |
| 5 | `bun run test` | **PASS (`119/119` unit & D1 local integration tests)** |
| 6 | `bun run restore:drill:local` | **PASS (`22` bảng, `7` triggers, `0` FK violations)** |
| 7 | `LOAD_TEST_STUDENTS={15,30,50} bun run load:test:local` | **PASS (`0` failed students, `0` duplicate results, `0` FK errors ở cả 3 mức 15, 30, 50 CCU)** |
| 8 | `bun run build:staging && bun run verify:bundle:production` | **PASS (`0` sourcemaps, `0` sentinel violations, `dist/_headers` tồn tại)** |
| 9 | `bun run build:production && bun run verify:bundle:production` | **PASS (`0` sourcemaps, `0` sentinel violations, `dist/_headers` tồn tại)** |
| 10 | `bun run build:demo && bun run smoke:worker` | **PASS (`health`, `ready`, `auth`, `404` JSON, SPA assets)** |
| 11 | `bun run test:e2e` | **PASS (Demo E2E + Production Local Worker/D1 E2E 5 vai trò + Security Invariants + Offline Queue + Desktop `1440x900` & Mobile `390x844` `0px` overflow)** |

---

## 8. Kết luận & Điều kiện Chuyển Trạng thái (Cập nhật bởi `GL-44`)

1. **Snapshot tại GL-43 đã bị thay thế bởi `docs/GL44_IMPLEMENTATION_REPORT.md`:** Run `#21` (`ec8c0c0`) fail ở job `browser-e2e` trên `ubuntu-26.04`, và các ước tính D1 ở Mục 6 bên trên đã được hiệu chỉnh để tính đủ **secondary-index writes** tại `docs/PRODUCTION_MONITORING_RUNBOOK.md` (`GL44-05`).
2. **Trạng thái Phát hành Chính thức Hiện tại:** **`CONDITIONAL GO FOR STAGING PREPARATION`** / **`NO-GO FOR PUBLIC PRODUCTION UNTIL REAL STAGING GATES PASS`** (chỉ chuyển sang `READY FOR STAGING` sau khi `G-11` PASS trên GitHub Actions với bản vá `GL-44`).
