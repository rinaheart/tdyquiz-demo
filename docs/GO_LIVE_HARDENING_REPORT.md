# BÁO CÁO HARDENING SẴN SÀNG GO-LIVE (`GO_LIVE_HARDENING_REPORT`)

- **Hệ thống:** TdyQuiz (`https://quiz.tdy.io.vn`)
- **Phạm vi:** Giai đoạn Go-Live Readiness Completion (Phase G1 → G4) kế tiếp Phase C.0.2 & Pre-Go-Live Hardening
- **Kiến trúc:** Firebase Auth (Spark) + Cloudflare Workers (`ASSETS` + Worker API) + Cloudflare D1 (`22` bảng + `7` triggers, migrations `0001`–`0004`)
- **Ghi chú:** Không sửa đổi `migrations/0001`–`0004`; giữ `ADR-001` ở trạng thái `Proposed`; giữ nguyên độc lập Demo Mode.

---

## 1. Các Kiểm soát Bảo mật & Chịu tải Đã Bổ sung

### 1.1. Rate Limiting Tích hợp Cloudflare Native (`worker/api/rateLimit.ts`, `wrangler.*.jsonc.example`)
- Khai báo 5 Cloudflare Rate Limiting bindings (`[[ratelimits]]`, chu kỳ `period: 60` giây) trong cả `wrangler.production.jsonc.example` và `wrangler.staging.jsonc.example`:
  - `RL_AUTH` (`namespace_id: 1001`, `limit: 30/60s`) — các endpoint `/api/auth/*`
  - `RL_ACCESS_REQUESTS` (`namespace_id: 1002`, `limit: 10/60s`) — gửi yêu cầu truy cập
  - `RL_TEACHER_ADMIN` (`namespace_id: 1003`, `limit: 60/60s`) — quản trị allowlist, lớp, owner, duyệt yêu cầu
  - `RL_QUESTION_IMPORT` (`namespace_id: 1004`, `limit: 30/60s`) — preview & commit nhập câu hỏi
  - `RL_ATTEMPTS` (`namespace_id: 1005`, `limit: 120/60s`) — tạo đề, autosave, flag, nộp bài
- Kết hợp fallback bộ đếm in-memory theo cửa sổ trượt trên môi trường Miniflare/test local khi binding Cloudflare chưa được cấp phát, trả `429 RATE_LIMITED` kèm header `Retry-After` chuẩn HTTP và hiển thị thông báo tiếng Việt thân thiện ở `src/services/production/apiClient.ts`.

### 1.2. Giới hạn Kích thước Body theo Luồng (`worker/api/requestBody.ts`, `worker/index.ts`, `worker/api/businessRoutes.ts`)
- Bổ sung `readRequestBodyBytesWithLimit` và `enforceRequestBodyByteLimit` đọc stream từng chunk thay vì phụ thuộc đơn thuần vào `Content-Length` (chống giả mạo/thiếu header khi truyền chunked):
  - Endpoint JSON chuẩn (bao gồm `POST /api/auth/bootstrap-owner`): tối đa `128 KiB` (`131_072` bytes).
  - Endpoint import ngân hàng câu hỏi (`/api/teacher/questions/import/*`): tối đa `512 KiB` (`524_288` bytes).
- Vượt ngưỡng trả ngay `413 PAYLOAD_TOO_LARGE` với `Cache-Control: no-store`.
- Vẫn giữ đúng trình tự fail-closed: request không có token hợp lệ tới `POST /api/auth/bootstrap-owner` trả `401 Unauthorized` trước khi parse JSON nghiệp vụ, nhưng vẫn chặn body quá khổ ở tầng bảo vệ kích thước.

### 1.3. HTTP Security Headers cho Static Assets (`public/_headers`)
- Bổ sung `public/_headers` (tự động sao chép sang `dist/_headers` trong mọi lần build Staging/Production) áp dụng trên `/*`:
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`
  - `Strict-Transport-Security: max-age=31536000` *(không gắn `includeSubDomains`/`preload` để bảo vệ các subdomain khác của `tdy.io.vn`)*
  - `Cross-Origin-Opener-Policy: same-origin-allow-popups` *(tương thích bắt buộc với Firebase `signInWithPopup`)*
  - `Content-Security-Policy` cho phép đúng các origin cần thiết của Google/Firebase Auth (`apis.google.com`, `www.gstatic.com`, `securetoken.googleapis.com`, `identitytoolkit.googleapis.com`, `www.googleapis.com`, `*.firebaseapp.com`, `accounts.google.com`, `*.googleusercontent.com`, `fonts.googleapis.com`, `fonts.gstatic.com`), khóa `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`.
- Đã kiểm chứng thực tế qua `wrangler dev --local` (`curl -I http://127.0.0.1:8789/login` trả đủ toàn bộ 7 security headers và `playwright-cli` ghi nhận `0` console/CSP/COOP errors).

### 1.4. Giảm Thiểu Lộ Thông tin Probe (`/api/ready`) & Thu Hồi Phiên (`revoke-sessions`)
- `GET /api/ready` tách rõ `infrastructureReady` (22 bảng, 7 triggers, schema 0003/0004, `FIREBASE_PROJECT_ID`) và `applicationSetup` (`ownerConfigured`, `ownerBootstrapped`), giữ số đếm (`presentTablesCount`, `expectedTablesCount`, `presentTriggersCount`, `expectedTriggersCount`) và cờ boolean, **loại bỏ hoàn toàn** `missingTables` và `missingTriggers` khỏi payload công khai.
- Bổ sung endpoint `POST /api/owner/users/:userId/revoke-sessions` cho phép `owner` nâng `app_users.min_valid_auth_time` lên thời điểm hiện tại kèm ghi `audit_logs`, buộc mọi JWT cấp trước đó (`auth_time < min_valid_auth_time`) nhận `401` (`StaleAuthTimeError`) với độ trễ `0s`.

### 1.5. Frontend Resilience & Tối ưu D1 Free Quota (`src/utils/autosaveQueue.ts`, `src/pages/AttemptPage.tsx`, `src/pages/teacher/AllowlistPage.tsx`)
- Nâng debounce mặc định của `AutosaveCoordinator` từ `350ms` lên **`2000ms`** nhằm giảm mạnh số lượt ghi `attempt_responses` trên D1 Free Tier (`100.000` rows written/ngày), đồng thời giữ nguyên `flushQuestion` khi chuyển câu và `flushAll` trước khi nộp bài / `beforeunload` / `visibilitychange`.
- Bổ sung hàng đợi IndexedDB phân tách theo khóa phức hợp `userId::attemptId::questionId` (`src/utils/autosaveQueue.ts`) kèm dọn TTL 7 ngày (`AUTOSAVE_QUEUE_TTL_MS`), hòa giải revision đơn điệu (`reconcileAttemptResponsesWithQueue`), xóa tự động khi nộp bài thành công, chuyển tài khoản hoặc đăng xuất. Hàng đợi **không bao giờ** lưu `correctOptionId` hay điểm số.
- Giới hạn phía client `MAX_BULK_ALLOWLIST_EMAILS = 500` tại `src/pages/teacher/AllowlistPage.tsx` (khớp trần xử lý an toàn của API `/api/allowlist/bulk`).
- Chuẩn hóa thông báo lỗi tiếng Việt rõ ràng trong `apiClient.ts` và `firebaseAuthService.ts` cho các mã `429` (`Retry-After`), `413`, `401` phiên bị thu hồi, `auth/popup-blocked`, `auth/popup-closed-by-user`, và `409` khi bootstrap Owner.

---

## 2. Kết quả Kiểm chứng Tự động Sau Hardening

| Hạng mục kiểm chứng | Lệnh thực thi | Kết quả |
|---|---|---|
| TypeScript strict check | `bun run lint` | **PASS (0 lỗi)** |
| Unit + D1 Local Integration Tests | `bun run test` | **PASS (108/108 tests)** |
| Deployment Config Verification | `bun run verify:config && bun run verify:staging:config` | **PASS** |
| Local D1 Restore Drill | `bun run restore:drill:local` | **PASS (22 bảng, 7 triggers, 0 FK violations)** |
| Miniflare Concurrency Load Smoke (`15 / 30 / 50` CCU) | `LOAD_TEST_STUDENTS={15,30,50} bun run load:test:local` | **PASS (0 errors, 0 duplicate results, 0 FK errors)** |
| Production Bundle & Isolation Scan | `bun run build:production && bun run verify:bundle:production` | **PASS (0 sourcemaps, 0 sentinel violations)** |
| Worker Smoke Test | `bun run build:demo && bun run smoke:worker` | **PASS** |
| Browser E2E Demo + Production Local Assets (`playwright-cli`) | Chrome headless trên `http://localhost:3000` & `http://127.0.0.1:8789` | **PASS (0 console/page errors, 0 mobile overflow)** |
