# HƯỚNG DẪN TRIỂN KHAI STAGING (STAGING DEPLOYMENT RUNBOOK)

Tài liệu này hướng dẫn người vận hành tự cấp phát và kiểm thử môi trường **Staging** hoàn toàn tách biệt với Production (`quiz.tdy.io.vn`), sử dụng tên miền tạm Cloudflare Workers (`https://<worker>.<account-subdomain>.workers.dev`).

- **Điều kiện tiên quyết (`Gate G-11`):** **PASS** trên GitHub Actions Run `#23` (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47617440623`, commit `dcf66bca98269a645af548aa5ea75cd4682add50`). Repository ở trạng thái **`READY FOR STAGING`**.
- **Quy trình nghiệm thu ngân hàng câu hỏi (`Gate G-15`):** Thực hiện song song hoặc tiếp nối theo [`docs/QUESTION_BANK_100_STAGING_ACCEPTANCE.md`](QUESTION_BANK_100_STAGING_ACCEPTANCE.md) trước khi khóa tải 100 câu trên `G-16`.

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

### 5.1. Smoke Test Hạ tầng & Thiết lập Dữ liệu Ban đầu
1. Kiểm tra health & readiness trên URL Staging (`https://<worker-name>.<account-subdomain>.workers.dev`):
   ```bash
   curl -i https://<worker-name>.<account-subdomain>.workers.dev/api/health
   curl -i https://<worker-name>.<account-subdomain>.workers.dev/api/ready
   ```
   Kỳ vọng `/api/ready` trả `HTTP/2 200` với `"infrastructureReady": true`, `"presentTablesCount": 22`, `"presentTriggersCount": 7`.
2. Truy cập `/login` trên Staging, đăng nhập Google thật bằng `INITIAL_OWNER_EMAIL` để xác nhận **Owner Bootstrap** (`confirmBootstrap: true`), tạo khóa học/lớp học mẫu và nghiệm thu bộ 100 câu hỏi theo [`docs/QUESTION_BANK_100_STAGING_ACCEPTANCE.md`](QUESTION_BANK_100_STAGING_ACCEPTANCE.md) (`Gate G-15`).

### 5.2. Chuẩn bị Tệp Token Cục bộ & Hợp đồng Biến Môi trường (`scripts/loadTestStaging.ts`)
1. Tạo tối thiểu `50` / `100` / `150` tài khoản sinh viên Staging **độc lập về `user.id`**, ở trạng thái `active`, đã thuộc lớp học gắn với `LOAD_TEST_TOPIC_ID`.
2. Lưu danh sách Firebase Staging ID tokens vào tệp JSON cục bộ **được `.gitignore` bảo vệ** tại `.dev.vars.staging.tokens.json` (hoặc `.staging-tokens.json`; tuyệt đối **không** commit lên Git và **không** truyền danh sách token thô qua lịch sử shell):
   ```json
   [
     "<STAGING_STUDENT_1_ID_TOKEN>",
     "<STAGING_STUDENT_2_ID_TOKEN>"
   ]
   ```
   *(Cảnh báo bảo mật: xóa `.dev.vars.staging.tokens.json` ngay sau khi hoàn tất phiên kiểm thử tải `G-16`).*
3. Bộ biến môi trường chuẩn duy nhất của `scripts/loadTestStaging.ts`:
   - `LOAD_TEST_TARGET=staging` *(bắt buộc đúng giá trị `staging`)*
   - `LOAD_TEST_CONFIRM=STAGING_ONLY` *(bắt buộc xác nhận tường minh; script từ chối nếu thiếu hoặc khác `STAGING_ONLY`)*
   - `LOAD_TEST_BASE_URL=https://<worker-name>.<account-subdomain>.workers.dev` *(bắt buộc HTTPS, cấm tuyệt đối `quiz.tdy.io.vn`, `tdy.io.vn` và mọi `*.tdy.io.vn`)*
   - `LOAD_TEST_STAGING_ALLOWLIST=<worker-name>.<account-subdomain>.workers.dev` *(bắt buộc khớp hostname đích)*
   - `LOAD_TEST_STAGING_TOKENS_FILE=.dev.vars.staging.tokens.json` *(đường dẫn tệp JSON chứa `>= LOAD_TEST_CCU` token độc lập)*
   - `LOAD_TEST_CCU=50` *(chỉ nhận `50`, `100`, hoặc `150`)*
   - `LOAD_TEST_TOPIC_ID=<STAGING_TOPIC_ID>` *(ID chủ đề đã xuất bản bộ câu hỏi nghiệm thu)*
   - `LOAD_TEST_TIMEOUT_MS=10000` *(mặc định `10000` ms)*
   - `LOAD_TEST_MAX_AUTOSAVES=5` *(số lượt autosave mỗi bài thử: `1..10`, mặc định `5`)*

### 5.3. Lệnh Chạy Lần lượt `50 / 100 / 150 CCU` & Lưu Báo cáo Kết quả
*(Lưu thư mục báo cáo đầu ra vào `./backups/` — đã nằm trong `.gitignore` — trước khi ghi nhận D1 `Rows Written` thực tế theo Mục 2.4 của [`docs/PRODUCTION_MONITORING_RUNBOOK.md`](PRODUCTION_MONITORING_RUNBOOK.md)).*

**Mức 1 — `50 CCU`:**
```bash
mkdir -p backups
LOAD_TEST_TARGET=staging \
LOAD_TEST_CONFIRM=STAGING_ONLY \
LOAD_TEST_BASE_URL=https://<worker-name>.<account-subdomain>.workers.dev \
LOAD_TEST_STAGING_ALLOWLIST=<worker-name>.<account-subdomain>.workers.dev \
LOAD_TEST_STAGING_TOKENS_FILE=.dev.vars.staging.tokens.json \
LOAD_TEST_TOPIC_ID=<STAGING_TOPIC_ID> \
LOAD_TEST_TIMEOUT_MS=10000 \
LOAD_TEST_MAX_AUTOSAVES=5 \
LOAD_TEST_CCU=50 \
bun run load:test:staging | tee backups/staging-load-50ccu.json
```

**Mức 2 — `100 CCU`:**
```bash
LOAD_TEST_TARGET=staging \
LOAD_TEST_CONFIRM=STAGING_ONLY \
LOAD_TEST_BASE_URL=https://<worker-name>.<account-subdomain>.workers.dev \
LOAD_TEST_STAGING_ALLOWLIST=<worker-name>.<account-subdomain>.workers.dev \
LOAD_TEST_STAGING_TOKENS_FILE=.dev.vars.staging.tokens.json \
LOAD_TEST_TOPIC_ID=<STAGING_TOPIC_ID> \
LOAD_TEST_TIMEOUT_MS=10000 \
LOAD_TEST_MAX_AUTOSAVES=5 \
LOAD_TEST_CCU=100 \
bun run load:test:staging | tee backups/staging-load-100ccu.json
```

**Mức 3 — `150 CCU`:**
```bash
LOAD_TEST_TARGET=staging \
LOAD_TEST_CONFIRM=STAGING_ONLY \
LOAD_TEST_BASE_URL=https://<worker-name>.<account-subdomain>.workers.dev \
LOAD_TEST_STAGING_ALLOWLIST=<worker-name>.<account-subdomain>.workers.dev \
LOAD_TEST_STAGING_TOKENS_FILE=.dev.vars.staging.tokens.json \
LOAD_TEST_TOPIC_ID=<STAGING_TOPIC_ID> \
LOAD_TEST_TIMEOUT_MS=10000 \
LOAD_TEST_MAX_AUTOSAVES=5 \
LOAD_TEST_CCU=150 \
bun run load:test:staging | tee backups/staging-load-150ccu.json
```

### 5.4. So sánh Ngưỡng Nghiệm thu Định lượng Bắt buộc (`Gate G-16`)
Đối chiếu trực tiếp JSON trong `backups/staging-load-{50,100,150}ccu.json` với `docs/GO_LIVE_RELEASE_GATES.md` (Mục 3). Chỉ đánh dấu `G-16 PASS` khi **cả 3 mức** đạt đồng thời:
- `status === "PASS"`, `failureCount === 0`, `timeoutErrors === 0`, `networkErrors === 0`, `dataIntegrityErrors === 0`, `foreignKeyErrorCount === 0`.
- `distinctUserIdsVerified === ccu`, `attemptsCreated === ccu`, `attemptsSubmitted === ccu`, `validResultsCount === ccu`.
- `0` lỗi `5xx`, `0` lỗi `429` giả trên `/api/auth/initialize` hoặc `/api/auth/session` khi chạy đồng thời từ cùng IP.
- So sánh độ trễ `p95` thực đo trong `stepLatencyMs` với ngưỡng trần:
  - `GET /api/auth/session`: `p95 <= 400 ms` *(kiểm tra đồng thời trong smoke/browser hoặc burst test cùng NAT IP)*
  - `stepLatencyMs.start.p95Ms`: `<= 800 ms` (`POST /api/attempts/start`)
  - `stepLatencyMs.autosave.p95Ms`: `<= 450 ms` (`PUT /api/attempts/:id/responses`)
  - `stepLatencyMs.submit.p95Ms`: `<= 900 ms` (`POST /api/attempts/:id/submit`)
  - `stepLatencyMs.result.p95Ms`: `<= 450 ms` (`GET /api/results/:attemptId` / `GET /api/attempts/:id/result`)
- Ghi nhận `Rows Written` thực tế trên D1 Staging Metrics để thay nhãn `CALCULATED ESTIMATE` trước khi xét Production (`G-17`..`G-20`).
