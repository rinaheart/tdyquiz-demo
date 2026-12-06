# HƯỚNG DẪN TRIỂN KHAI PRODUCTION (DEPLOYMENT RUNBOOK — `quiz.tdy.io.vn`)

Tài liệu này hướng dẫn từng bước triển khai **TdyQuiz Production MVP** lên hạ tầng **Firebase Authentication + Cloudflare Workers + Cloudflare D1** tại tên miền `https://quiz.tdy.io.vn`.

---

## 1. Điều kiện tiên quyết

1. **Tài khoản Cloudflare** quản lý zone DNS `tdy.io.vn`, có quyền tạo Cloudflare Workers và Cloudflare D1.
2. **Dự án Firebase** đã bật **Firebase Authentication** với nhà cung cấp **Google Sign-In**.
3. Máy trạm triển khai đã cài đặt:
   - Node.js `v22+`
   - Bun `1.2+`
   - Wrangler CLI (`bunx wrangler --version`) đã đăng nhập (`bunx wrangler login`).

---

## 2. Cấu hình Firebase Authentication

1. Truy cập **Firebase Console** → **Authentication** → **Sign-in method** → Bật **Google**.
2. Vào **Authentication** → **Settings** → **Authorized domains**, thêm:
   - `quiz.tdy.io.vn`
   - `localhost` (phục vụ kiểm thử cục bộ khi cần)
3. Vào **Project settings** → **General** → **Your apps** (Web App), ghi nhận 4 giá trị cấu hình công khai:
   - `apiKey` (`VITE_FIREBASE_API_KEY`)
   - `authDomain` (`VITE_FIREBASE_AUTH_DOMAIN`)
   - `projectId` (`VITE_FIREBASE_PROJECT_ID` & Worker `FIREBASE_PROJECT_ID`)
   - `appId` (`VITE_FIREBASE_APP_ID`)

---

## 3. Khởi tạo Cloudflare D1 Production Database

1. Tạo cơ sở dữ liệu D1 Production:
   ```bash
   bunx wrangler d1 create tdyquiz-prod
   ```
2. Sao chép tệp mẫu `wrangler.production.jsonc.example` thành `wrangler.production.jsonc`:
   ```bash
   cp wrangler.production.jsonc.example wrangler.production.jsonc
   ```
   *(Lưu ý: `wrangler.production.jsonc` đã được đưa vào `.gitignore` để không vô tình commit UUID thật hoặc email nội bộ lên Git).*
3. Cập nhật các trường trong `wrangler.production.jsonc`:
   - `routes`: giữ nguyên cơ chế **Cloudflare Custom Domain** (`{"pattern": "quiz.tdy.io.vn", "custom_domain": true}`). Tuyệt đối **không** dùng wildcard `quiz.tdy.io.vn/*` hay trộn thêm `zone_name` vì Worker Route thông thường **không** tự động tạo Cloudflare Custom Domain hay bản ghi DNS.
   - `d1_databases[0].database_id`: Điền UUID trả về từ lệnh `bunx wrangler d1 create tdyquiz-prod`.
   - `vars.FIREBASE_PROJECT_ID`: Điền mã dự án Firebase thật *(là định danh công khai, không phải secret; tuyệt đối **không** đặt `INITIAL_OWNER_EMAIL` trong `vars`)*.
   - `vars.REQUIRE_RATE_LIMITS`: Giữ nguyên `"true"` (bắt buộc để Worker fail-closed `503` nếu thiếu binding `[[ratelimits]]`).
   - `ratelimits`: Giữ nguyên 5 binding Production với dải `namespace_id` **`"1001"`–`"1005"`** (tách biệt hoàn toàn với dải `"2001"`–`"2005"` của Staging để tải thử nghiệm trên Staging không bao giờ trừ vào bộ đếm của `quiz.tdy.io.vn`).
4. Cấu hình **`INITIAL_OWNER_EMAIL` như Worker Secret** (không lưu trong file config):
   ```bash
   bunx wrangler secret put INITIAL_OWNER_EMAIL --config wrangler.production.jsonc
   ```
   *(Nhập địa chỉ email Google của Owner đầu tiên khi được hỏi)*.
5. Kiểm tra hợp lệ cấu hình và tính tách biệt `namespace_id` trước khi tiếp tục:
   ```bash
   bun run verify:config
   ```

---

## 4. Áp dụng Migration D1 (`0001` + `0002` + `0003` + `0004`)

1. Kiểm tra danh sách migration chờ áp dụng trên D1 Production:
   ```bash
   bunx wrangler d1 migrations list tdyquiz-prod --remote --config wrangler.production.jsonc
   ```
2. Áp dụng đầy đủ cả bốn migration (`0001_auth_core.sql`, `0002_business_schema.sql`, `0003_phase_c0_hardening.sql`, và `0004_question_import_chunk_idempotency.sql` — tổng cộng **22 bảng + 7 triggers**):
   ```bash
   bun run d1:migrate:remote
   ```

---

## 5. Build Frontend ở chế độ Production & Kiểm tra cô lập Bundle

1. Tạo tệp `.env.production-app.local` *(bắt buộc khớp `--mode production-app` của `bun run build:production`; tệp này đã được bỏ qua trong `.gitignore`)* với đầy đủ 6 tham số Firebase Web App công khai:
   ```dotenv
   VITE_APP_MODE=production
   VITE_FIREBASE_API_KEY=AIza...
   VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
   VITE_FIREBASE_PROJECT_ID=your-project
   VITE_FIREBASE_STORAGE_BUCKET=your-project.firebasestorage.app
   VITE_FIREBASE_MESSAGING_SENDER_ID=123456789012
   VITE_FIREBASE_APP_ID=1:123456789012:web:abcdef
   ```
   *(Lưu ý: Quá trình build Production sẽ từ chối tức thì nếu thiếu bất kỳ biến nào hoặc phát hiện giá trị placeholder, trừ khi chạy trong CI với `VITE_ALLOW_CI_DUMMY_FIREBASE=true`).*
2. Chạy lệnh build Production và quét kiểm tra các mẫu sentinel Demo/Seed:
   ```bash
   bun run build:production
   bun run verify:bundle:production
   ```
   Lệnh `verify:bundle:production` phải trả về `"passed": true` và `"violations": []`.

---

## 6. Deploy lên Cloudflare Workers Custom Domain (`quiz.tdy.io.vn`)

### 6.1. Điều kiện tiên quyết bắt buộc cho Custom Domain (`custom_domain: true`)
Trước khi chạy `wrangler deploy`, người vận hành phải kiểm tra đủ 4 điều kiện sau trên Cloudflare Dashboard:
1. **Quyền sở hữu zone DNS:** Zone DNS `tdy.io.vn` phải ở trạng thái **Active** và thuộc chính tài khoản Cloudflare đang chạy `bunx wrangler deploy`.
2. **Không tồn tại bản ghi `CNAME` xung đột trên `quiz.tdy.io.vn`:** Mở **DNS → Records** của zone `tdy.io.vn` và đảm bảo **không** có bản ghi `CNAME` (hoặc `A`/`AAAA` thủ công xung đột) đang gắn cho hostname `quiz.tdy.io.vn`. Nếu có bản ghi cũ, xóa trước khi deploy để Cloudflare cấp phát bản ghi Custom Domain sạch.
3. **Cấp phát DNS & TLS tự động:** Cấu hình trong `wrangler.production.jsonc` (`"routes": [{ "pattern": "quiz.tdy.io.vn", "custom_domain": true }]`) hướng dẫn Cloudflare **tự động tạo bản ghi DNS quản trị nội bộ và tự động cấp phát chứng chỉ TLS** cho Worker.
4. **Phân biệt với Worker Route thông thường:** Khác với Worker Route kiểu cũ (`{ "pattern": "quiz.tdy.io.vn/*", "zone_name": "tdy.io.vn" }` vốn yêu cầu người dùng tự tạo sẵn bản ghi DNS proxied và không tự tạo Custom Domain origin), **tuyệt đối không** thêm wildcard `/*` hay trường `zone_name` vào mục `custom_domain: true`.

### 6.2. Triển khai Worker & Static Assets
1. Triển khai Worker cùng gói tài nguyên tĩnh `dist/`:
   ```bash
   bunx wrangler deploy --config wrangler.production.jsonc
   ```
2. Xác nhận trong **Workers & Pages → `tdyquiz` → Settings → Domains & Routes** rằng `quiz.tdy.io.vn` hiển thị trạng thái **Active** với loại **Custom Domain**, đồng thời `/api/*`, `/api` chạy Worker-first và mọi đường dẫn SPA còn lại fallback về `index.html` (`not_found_handling: "single-page-application"`).

---

## 7. Kiểm tra sau triển khai & Khởi tạo Owner đầu tiên

1. Kiểm tra tiến trình Worker:
   ```bash
   curl -i https://quiz.tdy.io.vn/api/health
   ```
   Kỳ vọng: `HTTP/2 200`, `{"ok":true}`.
2. Kiểm tra trạng thái sẵn sàng của 22 bảng D1, 7 triggers, schema `0003`, schema `0004`, `FIREBASE_PROJECT_ID` và `ownerConfigured`:
   ```bash
   curl -i https://quiz.tdy.io.vn/api/ready
   ```
   Kỳ vọng: `HTTP/2 200` kèm `"ready":true`, `"infrastructureReady":true`, `"applicationSetup":{"ownerConfigured":true,"ownerBootstrapped":false}`, `"presentTablesCount":22`, `"presentTriggersCount":7`, `"checks":{"schema0003":true,"schema0004":true,"firebaseProjectId":true,"ownerConfigured":true,...}` (endpoint này chủ động không trả `missingTables`/`missingTriggers`).
   Đồng thời kiểm tra header bảo mật trên tài nguyên tĩnh từ `public/_headers` (`curl -sI https://quiz.tdy.io.vn/login`) phải có `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Content-Security-Policy` và `Strict-Transport-Security: max-age=31536000`.
3. Mở trình duyệt truy cập `https://quiz.tdy.io.vn/login`:
   - Đăng nhập bằng tài khoản Google trùng với `INITIAL_OWNER_EMAIL` (Worker Secret).
   - Hệ thống hiển thị màn hình xác nhận **"Khởi tạo tài khoản Owner hệ thống"**.
   - Nhấn **"Xác nhận khởi tạo quyền Owner"** để hoàn tất bootstrap một lần duy nhất.
   - Truy cập `/teacher/setup` để tạo Lớp học phần, phân quyền Giảng viên, tạo Khóa học/Chương/Bài/Chủ đề và truy cập `/teacher/questions` để nhập ngân hàng câu hỏi từ CSV/JSON (client tự chia nhỏ tối đa 40 câu/request, hỗ trợ tới ~500 câu, có SQL lease fencing và tổng hợp trạng thái job nguyên tử).
4. **Kiểm thử tải Staging trước khi mở rộng người dùng (tách biệt hoàn toàn với Production):**
   - Trước khi đưa vào vận hành quy mô lớp học thật, chạy `bun run load:test:staging` (mức `50 / 100 / 150` CCU) lên một môi trường **Staging riêng biệt** trong `LOAD_TEST_STAGING_ALLOWLIST` (tuyệt đối không trỏ tới `quiz.tdy.io.vn` hay bất kỳ subdomain `*.tdy.io.vn` nào).
   - Chuẩn bị đủ `CCU` tài khoản sinh viên test **độc lập nhau về `user.id`** (tất cả đều `active` và có quyền truy cập vào chủ đề mục tiêu trên staging); runner sẽ từ chối chạy ngay ở pha preflight trước khi tạo bất kỳ bài làm nào nếu phát hiện tài khoản trùng `user.id`, tài khoản `pending`/`blocked` hoặc thiếu quyền truy cập chủ đề. *(Lưu ý: các mức `50 / 100 / 150` CCU hiện mới được chứng minh qua mock workload tests ngoại tuyến; kiểm thử tải staging từ xa vẫn cần người vận hành chạy thủ công sau khi cấp phát staging).*
