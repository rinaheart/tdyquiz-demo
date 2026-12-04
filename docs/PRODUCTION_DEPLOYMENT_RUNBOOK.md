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
   - `d1_databases[0].database_id`: Điền UUID trả về từ lệnh `wrangler d1 create tdyquiz-prod`.
   - `vars.FIREBASE_PROJECT_ID`: Điền mã dự án Firebase thật.
   - `vars.INITIAL_OWNER_EMAIL`: Điền địa chỉ email Google của Owner đầu tiên (chữ thường).

---

## 4. Áp dụng Migration D1 (`0001` + `0002`)

1. Kiểm tra danh sách migration chờ áp dụng trên D1 Production:
   ```bash
   bunx wrangler d1 migrations list tdyquiz-prod --remote --config wrangler.production.jsonc
   ```
2. Áp dụng cả hai migration (`0001_auth_core.sql` và `0002_business_schema.sql` — tổng cộng **20 bảng**):
   ```bash
   bun run d1:migrate:remote
   ```

---

## 5. Build Frontend ở chế độ Production & Kiểm tra cô lập Bundle

1. Tạo tệp `.env.production.local` với cấu hình Firebase Web SDK thật:
   ```dotenv
   VITE_APP_MODE=production
   VITE_FIREBASE_API_KEY=AIza...
   VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
   VITE_FIREBASE_PROJECT_ID=your-project
   VITE_FIREBASE_APP_ID=1:123456789:web:abcdef
   ```
2. Chạy lệnh build Production và quét kiểm tra không rò rỉ dữ liệu mẫu Demo:
   ```bash
   bun run build:production
   bun run verify:bundle:production
   ```
   Lệnh `verify:bundle:production` phải trả về `"passed": true` và `"violations": []`.

---

## 6. Deploy lên Cloudflare Workers (`quiz.tdy.io.vn`)

1. Triển khai Worker cùng gói tài nguyên tĩnh `dist/`:
   ```bash
   bunx wrangler deploy --config wrangler.production.jsonc
   ```
2. Cloudflare sẽ tự động gắn Custom Domain `quiz.tdy.io.vn` theo cấu hình `routes` trong `wrangler.production.jsonc` và cấp chứng chỉ TLS.

---

## 7. Kiểm tra sau triển khai & Khởi tạo Owner đầu tiên

1. Kiểm tra tiến trình Worker:
   ```bash
   curl -i https://quiz.tdy.io.vn/api/health
   ```
   Kỳ vọng: `HTTP/2 200`, `{"ok":true}`.
2. Kiểm tra trạng thái sẵn sàng của 20 bảng D1:
   ```bash
   curl -i https://quiz.tdy.io.vn/api/ready
   ```
   Kỳ vọng: `HTTP/2 200`, `{"ok":true,"ready":true,"presentTablesCount":20,"expectedTablesCount":20,"missingTables":[]}`.
3. Mở trình duyệt truy cập `https://quiz.tdy.io.vn/login`:
   - Đăng nhập bằng tài khoản Google trùng với `INITIAL_OWNER_EMAIL`.
   - Hệ thống hiển thị màn hình xác nhận **"Khởi tạo tài khoản Owner hệ thống"**.
   - Nhấn **"Xác nhận khởi tạo quyền Owner"** để hoàn tất bootstrap một lần duy nhất.
   - Truy cập `/teacher/setup` để tạo Lớp học phần, phân quyền Giảng viên, tạo Khóa học/Chương/Bài/Chủ đề và truy cập `/teacher/questions` để nhập ngân hàng câu hỏi từ CSV/JSON.
