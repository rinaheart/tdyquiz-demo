# BÁO CÁO HARDENING SẴN SÀNG GO-LIVE (`GO_LIVE_HARDENING_REPORT`)

- **Hệ thống:** TdyQuiz (`https://quiz.tdy.io.vn`)
- **Phạm vi:** Giai đoạn Go-Live Readiness Completion (Phase G1 → G4), Phase `GL-43`, `GL-44` & `GL-45` (Rebaseline Run `#23`, Canonical Staging Load Contract, Lockfile-Bound Dependency Audit & SQL-Reconciled D1 Capacity Model)
- **Kiến trúc:** Firebase Auth (Spark) + Cloudflare Workers (`ASSETS` + Worker API) + Cloudflare D1 (`22` bảng + `7` triggers, migrations `0001`–`0004`)
- **Ghi chú:** Không sửa đổi `migrations/0001`–`0004`; giữ `ADR-001` ở trạng thái `Proposed`; giữ nguyên độc lập Demo Mode.

---

## 1. Các Kiểm soát Bảo mật & Chịu tải Đã Bổ sung

### 1.1. Rate Limiting Cô lập Môi trường, NAT-Safe & Fail-Closed (`worker/api/rateLimit.ts`, `wrangler.*.jsonc.example`)
- Khai báo 5 Cloudflare Rate Limiting bindings (`[[ratelimits]]`, chu kỳ `period: 60` giây) với **`namespace_id` tách biệt hoàn toàn giữa Production và Staging** (được kiểm tra tự động qua `validateCrossEnvironmentRateLimitIsolation` trong `scripts/verifyDeploymentConfig.ts`):
  - `RL_AUTH` (Production `namespace_id: "1001"`, Staging `namespace_id: "2001"`, `limit: 30/60s`) — các endpoint `/api/auth/*`
  - `RL_ACCESS_REQUESTS` (Production `namespace_id: "1002"`, Staging `namespace_id: "2002"`, `limit: 10/60s`) — gửi yêu cầu truy cập
  - `RL_TEACHER_ADMIN` (Production `namespace_id: "1003"`, Staging `namespace_id: "2003"`, `limit: 60/60s`) — quản trị allowlist, lớp, owner, duyệt yêu cầu
  - `RL_QUESTION_IMPORT` (Production `namespace_id: "1004"`, Staging `namespace_id: "2004"`, `limit: 30/60s`) — preview & commit nhập câu hỏi
  - `RL_ATTEMPTS` (Production `namespace_id: "1005"`, Staging `namespace_id: "2005"`, `limit: 120/60s`) — tạo đề, autosave, flag, nộp bài
- **Chống nghẽn Wi-Fi/NAT lớp học trên `/api/auth/*` (`GL43-02`):**
  - Request thiếu Bearer token hoặc mang JWT không hợp lệ bị tính vào khóa theo IP (`auth-session-unauth:<ip>`, `auth-bootstrap-unauth:<ip>`, `auth-init-unauth:<ip>`, `auth-sync-unauth:<ip>`).
  - Request có Firebase ID Token hợp lệ được xác thực RS256 **đúng một lần duy nhất** rồi tính vào khóa cô lập theo từng người dùng (`auth-session:user:<firebaseUid>`, `auth-bootstrap:user:<firebaseUid>`, `auth-init:<firebaseUid>`, `auth-sync:<firebaseUid>`). Nhờ đó 50–150 sinh viên đăng nhập đồng thời sau cùng một địa chỉ IP NAT không làm nghẽn lẫn nhau (`50/50` `200 OK` trong `tests/unit/gl43Hardening.test.ts`).
- **Fail-Closed `503` khi thiếu binding ở Production/Staging (`GL43-03`, `GL43-04`):**
  - Cả `wrangler.production.jsonc.example` và `wrangler.staging.jsonc.example` đều bắt buộc có `"REQUIRE_RATE_LIMITS": "true"` trong `vars`.
  - Khi `REQUIRE_RATE_LIMITS="true"`, nếu bất kỳ binding `RL_*` nào bị thiếu ở runtime, Worker **không** rơi về bộ đếm bộ nhớ tạm mà dùng `createMissingRequiredRateLimitBinding` trả ngay HTTP `503 Service Unavailable` (`code: "RATE_LIMIT_UNAVAILABLE"`) và ghi log `[worker] RATE_LIMIT_BINDING_MISSING`.
  - Bộ đếm in-memory (`createInMemoryRateLimitBinding`) **chỉ** được phép dùng trong unit test hoặc Miniflare local khi `REQUIRE_RATE_LIMITS` không bật.
  - Hàm `resolveClientIpKey` chỉ đọc header `cf-connecting-ip` do Cloudflare Edge gắn, tuyệt đối không tin `x-forwarded-for` do client tự gửi.

### 1.2. Giới hạn Kích thước Body theo Luồng & Chuẩn hóa Contract Owner Bootstrap (`worker/api/requestBody.ts`, `worker/auth/ownerBootstrap.ts`)
- Bổ sung `readRequestBodyBytesWithLimit` và `enforceRequestBodyByteLimit` đọc stream từng chunk thay vì phụ thuộc đơn thuần vào `Content-Length` (chống giả mạo/thiếu header khi truyền chunked):
  - Endpoint JSON chuẩn (bao gồm `POST /api/auth/bootstrap-owner`): tối đa `128 KiB` (`131_072` bytes).
  - Endpoint import ngân hàng câu hỏi (`/api/teacher/questions/import/*`): tối đa `512 KiB` (`524_288` bytes).
- Vượt ngưỡng trả ngay `413 PAYLOAD_TOO_LARGE` với `Cache-Control: no-store`.
- **`POST /api/auth/bootstrap-owner` (`GL43-07` + `GL44-06`):** Kiểm tra phương thức `POST`, trích xuất Bearer token, xác thực JWT và áp dụng rate limit 2 tầng (`auth-bootstrap-unauth:<ip>` cho request chưa xác thực/sai token; `auth-bootstrap:user:<uid>` cho token hợp lệ) **trước khi** đọc stream body (`<= 128 KiB`), ngăn chặn kẻ tấn công chưa xác thực đẩy 128 KiB payload vào Worker trước khi bị chặn `401`/`429`. Sau đó mới giải mã JSON, bắt buộc `confirmBootstrap === true` (`400 VALIDATION_ERROR`), chuyển tiếp `displayName` tùy chọn và bỏ qua mọi trường `userId`/`email`/`role` giả mạo.

### 1.3. HTTP Security Headers cho Static Assets (`public/_headers`)
- Bổ sung `public/_headers` (tự động sao chép sang `dist/_headers` trong mọi lần build Staging/Production và được kiểm tra bắt buộc trong `scripts/verifyProductionBundle.ts`) áp dụng trên `/*`:
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`
  - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`
  - `Strict-Transport-Security: max-age=31536000` *(không gắn `includeSubDomains`/`preload` để bảo vệ các subdomain khác của `tdy.io.vn`)*
  - `Cross-Origin-Opener-Policy: same-origin-allow-popups` *(tương thích bắt buộc với Firebase `signInWithPopup`)*
  - `Content-Security-Policy` cho phép đúng các origin cần thiết của Google/Firebase Auth (`apis.google.com`, `www.gstatic.com`, `securetoken.googleapis.com`, `identitytoolkit.googleapis.com`, `www.googleapis.com`, `*.firebaseapp.com`, `accounts.google.com`, `*.googleusercontent.com`, `fonts.googleapis.com`, `fonts.gstatic.com`), khóa `frame-ancestors 'none'`, `object-src 'none'`, `base-uri 'self'`, `form-action 'self'`.

### 1.4. Giảm Thiểu Lộ Thông tin Probe (`/api/ready`) & Thu Hồi Phiên (`revoke-sessions`)
- `GET /api/ready` tách rõ `infrastructureReady` (22 bảng, 7 triggers, schema 0003/0004, `FIREBASE_PROJECT_ID`) và `applicationSetup` (`ownerConfigured`, `ownerBootstrapped`), giữ số đếm (`presentTablesCount`, `expectedTablesCount`, `presentTriggersCount`, `expectedTriggersCount`) và cờ boolean, **loại bỏ hoàn toàn** `missingTables` và `missingTriggers` khỏi payload công khai.
- Bổ sung endpoint `POST /api/owner/users/:userId/revoke-sessions` cho phép `owner` nâng `app_users.min_valid_auth_time` lên thời điểm hiện tại kèm ghi `audit_logs`, buộc mọi JWT cấp trước đó (`auth_time < min_valid_auth_time`) nhận `401` (`StaleAuthTimeError`) với độ trễ `0s`.

### 1.5. Frontend Resilience & Tối ưu D1 Free Quota (`src/utils/autosaveQueue.ts`, `src/pages/AttemptPage.tsx`, `src/pages/teacher/AllowlistPage.tsx`)
- Nâng debounce mặc định của `AutosaveCoordinator` từ `350ms` lên **`2000ms`** nhằm giảm mạnh số lượt ghi `attempt_responses` trên D1 Free Tier (`100.000` rows written/ngày), đồng thời giữ nguyên `flushQuestion` khi chuyển câu và `flushAll` trước khi nộp bài / `beforeunload` / `visibilitychange`.
- Bổ sung hàng đợi IndexedDB phân tách theo khóa phức hợp `userId::attemptId::questionId` (`src/utils/autosaveQueue.ts`) kèm dọn TTL 7 ngày (`AUTOSAVE_QUEUE_TTL_MS`), hòa giải revision đơn điệu (`reconcileAttemptResponsesWithQueue`), xóa tự động khi nộp bài thành công, chuyển tài khoản hoặc đăng xuất. Hàng đợi **không bao giờ** lưu `correctOptionId` hay điểm số.
- Giới hạn phía client `MAX_BULK_ALLOWLIST_EMAILS = 500` tại `src/pages/teacher/AllowlistPage.tsx` (khớp trần xử lý an toàn của API `/api/allowlist/bulk`).

---

## 2. Kết quả Kiểm chứng Tự động Sau Hardening (Bao gồm Phase GL-45 & Run `#23`)

| Hạng mục kiểm chứng | Lệnh thực thi | Kết quả |
|---|---|---|
| TypeScript strict check | `bun run lint` | **PASS (Run `#23` + Local, `0` lỗi)** |
| Deployment Config & Cross-Env Rate-Limit Isolation | `bun run verify:config && bun run verify:staging:config` | **PASS (Run `#23` + Local, `1001..1005` vs `2001..2005` disjoint)** |
| Dependency Advisory (`bun audit --json` + khóa `bun.lock`) & Wrangler Worker Bundle Guard | `bun run verify:audit` | **PASS (Run `#23` + Local, ràng buộc `@grpc/grpc-js@1.9.16` + chuỗi bắc cầu, `0` unaccepted/expired advisories)** |
| Unit + D1 Local Integration Tests | `bun run test` | **PASS (Run `#23` + Local; chi tiết số lượng test sau GL-45 tại `docs/GL45_IMPLEMENTATION_REPORT.md`)** |
| Local D1 Restore Drill | `bun run restore:drill:local` | **PASS (Run `#23` + Local, `22` bảng, `7` triggers, `0` FK violations)** |
| Miniflare Concurrency Load Smoke (`15 / 50` CCU) | `LOAD_TEST_STUDENTS={15,50} bun run load:test:local` | **PASS (Run `#23` + Local, `0` errors, `0` duplicate results, `0` FK errors)** |
| Staging & Production Bundle Isolation Scan | `bun run build:staging && bun run verify:bundle:production && bun run build:production && bun run verify:bundle:production` | **PASS (Run `#23` + Local, `0` sourcemaps, `0` sentinel violations, `dist/_headers` present)** |
| Worker Smoke Test | `bun run build:demo && bun run smoke:worker` | **PASS (Run `#23` + Local)** |
| Reproducible Automated Browser E2E Suite | `bun run test:e2e` | **PASS (Run `#23` `Browser E2E ubuntu-24.04` + Local; Demo + Production Local Worker/D1 + Security Invariants + Offline Queue + Mobile `390x844` `0px` overflow)** |

