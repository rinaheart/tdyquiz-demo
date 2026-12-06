# HƯỚNG DẪN TRIỂN KHAI STAGING (STAGING DEPLOYMENT RUNBOOK)

Tài liệu này hướng dẫn người vận hành tự cấp phát và kiểm thử môi trường **Staging** hoàn toàn tách biệt với Production (`quiz.tdy.io.vn`), sử dụng tên miền tạm Cloudflare Workers (`https://<worker>.workers.dev`).

---

## 1. Nguyên tắc cách ly môi trường (Bắt buộc)

1. Staging **bắt buộc** dùng **Firebase Project riêng** và **Cloudflare D1 Database riêng** (`tdyquiz-staging`), tuyệt đối không dùng chung D1 hoặc Firebase với Production.
2. Cấu hình `wrangler.staging.jsonc` bật `"workers_dev": true` và **không** khai báo bất kỳ `routes` nào trỏ về `quiz.tdy.io.vn` hoặc `*.tdy.io.vn`.
3. **Cô lập Rate-Limit Namespace (`GL43-01`):** Cloudflare Rate Limiting dùng chung `namespace_id` trên toàn tài khoản Cloudflare. Vì vậy `wrangler.staging.jsonc` bắt buộc giữ dải `namespace_id` **`"2001"`–`"2005"`** (tách biệt hoàn toàn với dải `"1001"`–`"1005"` của Production) kèm `"REQUIRE_RATE_LIMITS": "true"`. Lệnh `bun run verify:staging:config` sẽ tự động chặn nếu phát hiện bất kỳ trùng lặp `namespace_id` nào với Production.
4. Mọi bí mật (`INITIAL_OWNER_EMAIL`) được lưu qua `wrangler secret put` cho `--config wrangler.staging.jsonc`, không ghi vào `vars`, `.env.example`, hay repository.

---

## 2. Thiết lập Firebase Project cho Staging

1. Tạo một Firebase Project riêng (ví dụ: `tdyquiz-staging`) và bật **Firebase Authentication → Sign-in method → Google**.
2. Trong **Authentication → Settings → Authorized domains**, thêm **chính xác hostname đầy đủ** của Worker Staging theo định dạng `<worker-name>.<account-subdomain>.workers.dev` (ví dụ: `tdyquiz-staging.my-campus.workers.dev`) và `localhost`.
   > **Cảnh báo bảo mật quan trọng:** Tuyệt đối **KHÔNG** nhập wildcard `*.workers.dev` hoặc `workers.dev` vào Firebase Authorized Domains (Firebase không hỗ trợ ủy quyền an toàn theo wildcard domain chia sẻ công cộng, và chỉ hostname cụ thể của Worker Staging mới được phép thực hiện OAuth redirect/popup).
3. Lấy 6 cấu hình Web App công khai của dự án Staging và điền vào tệp cục bộ `.env.staging-app.local` (tệp này đã nằm trong `.gitignore`):

```dotenv
VITE_APP_MODE=production
VITE_FIREBASE_API_KEY=<STAGING_FIREBASE_WEB_API_KEY>
VITE_FIREBASE_AUTH_DOMAIN=<STAGING_PROJECT_ID>.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=<STAGING_PROJECT_ID>
VITE_FIREBASE_STORAGE_BUCKET=<STAGING_PROJECT_ID>.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=<STAGING_MESSAGING_SENDER_ID>
VITE_FIREBASE_APP_ID=<STAGING_APP_ID>
```

---

## 3. Tạo D1 Database Staging & Cấu hình Wrangler

1. Tạo D1 database riêng cho Staging:
   ```bash
   bunx wrangler d1 create tdyquiz-staging
   ```
2. Tạo file cấu hình cục bộ từ mẫu:
   ```bash
   cp wrangler.staging.jsonc.example wrangler.staging.jsonc
   ```
3. Điền 2 giá trị thật vào `wrangler.staging.jsonc` (giữ nguyên `"REQUIRE_RATE_LIMITS": "true"` và dải `namespace_id` `"2001"`–`"2005"`):
   - `vars.FIREBASE_PROJECT_ID`: mã Firebase Project Staging.
   - `d1_databases[0].database_id`: UUID của D1 database `tdyquiz-staging` vừa tạo.
4. Nạp Worker secret cho tài khoản Owner thử nghiệm trên Staging:
   ```bash
   bunx wrangler secret put INITIAL_OWNER_EMAIL --config wrangler.staging.jsonc
   ```
5. Kiểm tra hợp lệ toàn bộ cấu hình Staging, security headers và cô lập `namespace_id` giữa Staging & Production trước khi migration/deploy:
   ```bash
   bun run verify:staging:config
   ```

---

## 4. Áp dụng Migration D1 (`0001`–`0004`), Build & Deploy Staging

1. Áp dụng 4 file migration (`22 bảng + 7 triggers`) lên D1 Staging từ xa:
   ```bash
   bun run d1:migrate:staging
   ```
2. Build gói giao diện Staging ở chế độ Production isolation và quét kiểm tra:
   ```bash
   bun run build:staging
   bun run verify:bundle:production
   ```
   Xác nhận `dist/_headers` tồn tại (`"distHeadersPresent": true`) và `verify:bundle:production` trả về `"status": "PASS"`.
3. Triển khai Worker Staging lên `workers.dev`:
   ```bash
   bun run deploy:staging
   ```

---

## 5. Smoke Test & Load Test trên Staging (`50 / 100 / 150 CCU`)

1. Kiểm tra health & readiness trên URL Staging (`https://tdyquiz-staging.<account-subdomain>.workers.dev`):
   ```bash
   curl -i https://tdyquiz-staging.<account-subdomain>.workers.dev/api/health
   curl -i https://tdyquiz-staging.<account-subdomain>.workers.dev/api/ready
   ```
   Kỳ vọng `/api/ready` trả `HTTP/2 200` với `"infrastructureReady": true`, `"presentTablesCount": 22`, `"presentTriggersCount": 7`.
2. Truy cập `/login` trên Staging, đăng nhập Google bằng `INITIAL_OWNER_EMAIL` để xác nhận **Owner Bootstrap** (`confirmBootstrap: true`), tạo khóa học/lớp học mẫu và nhập câu hỏi từ `/teacher/questions`.
3. Chuẩn bị file danh sách sinh viên test Staging (`LOAD_TEST_STAGING_TOKENS_FILE` với tối thiểu `50` / `100` / `150` tài khoản độc lập về `user.id`, trạng thái `active`, đã có quyền vào chủ đề mục tiêu), khai báo `LOAD_TEST_STAGING_ALLOWLIST` chỉ chứa hostname Staging, rồi chạy:
   ```bash
   LOAD_TEST_STAGING_URL=https://tdyquiz-staging.<account-subdomain>.workers.dev \
   LOAD_TEST_STAGING_ALLOWLIST=tdyquiz-staging.<account-subdomain>.workers.dev \
   LOAD_TEST_STAGING_TOPIC_ID=<TOPIC_ID> \
   LOAD_TEST_STAGING_TOKENS_FILE=.dev.vars.staging \
   LOAD_TEST_STAGING_CONFIRM=STAGING_ONLY \
   LOAD_TEST_STAGING_CCU=50 \
   bun run load:test:staging
   ```
4. **Ngưỡng Nghiệm thu Định lượng Bắt buộc (`Gate G-16` trong `docs/GO_LIVE_RELEASE_GATES.md`):**
   Lặp lại với `LOAD_TEST_STAGING_CCU=100` và `150`. Chỉ chuyển sang triển khai Production khi cả 3 mức đều đạt:
   - `0` lỗi `5xx`, `0` lỗi `429` sai khi nhiều sinh viên cùng IP NAT truy cập `/api/auth/session`.
   - Đúng `1` dòng `attempt_results` cho mỗi lượt nộp bài (`0` bản ghi trùng).
   - Độ trễ `p95`: `GET /api/auth/session <= 400 ms`, `POST /api/attempts/start <= 800 ms`, `PUT /api/attempts/:id/responses <= 450 ms`, `POST /api/attempts/:id/submit <= 900 ms`, `GET /api/attempts/:id/result <= 450 ms`.
