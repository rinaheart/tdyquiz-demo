# Mô hình Bảo mật & Ranh giới Tin cậy Production (`PRODUCTION_SECURITY_MODEL`)

**Dự án:** TdyQuiz — Phase B.0.1 Security Architecture Review  
**Ngày cập nhật:** `2026-12-04`  
**Kiến trúc tham chiếu:** Firebase Authentication (Spark) + Cloudflare Workers (Static Assets + Worker API) + Cloudflare D1 trên `https://quiz.tdy.io.vn`.  
**Quy mô MVP mục tiêu:** 1 môn học (~10 bài × ~50 câu = ~500 câu hỏi), ~10 lớp × ~30 sinh viên = ~300 sinh viên.

---

## 1. Sơ đồ Ranh giới Tin cậy Tổng thể (Trust Boundary Diagram)

```text
================================================================================
  VÙNG KHÔNG TIN CẬY (UNTRUSTED CLIENT ZONE — Trình duyệt Sinh viên / Giảng viên)
================================================================================
  [Mobile / Desktop Browser]
   - Hiển thị giao diện React SPA (tải từ https://quiz.tdy.io.vn)
   - Thực hiện Google Sign-In qua Firebase Web SDK (chỉ giữ Public Firebase Config)
   - Nhận Firebase ID Token (RS256 JWT) và gửi trong header Authorization: Bearer
   - KHÔNG có quyền tự khai role, KHÔNG nhận answer key khi đang làm bài
        |
        | HTTPS (TLS 1.3 - Cloudflare Edge tại quiz.tdy.io.vn)
        v
  [Cloudflare Workers Static Assets]
   - Phục vụ bundle HTML / CSS / JS tĩnh (không chứa bất kỳ secret hay câu hỏi nào)
        |
        | Các request /api/* kèm Header: Authorization: Bearer <Firebase_ID_Token>
        v
==================== RANH GIỚI TIN CẬY SỐ 1 (API TRUST BOUNDARY) ================
  [Backend API / Authorization Layer (Cloudflare Worker API)]
   1. CORS & Origin Guard: Chỉ chấp nhận origin https://quiz.tdy.io.vn (và localhost khi dev)
   2. JWT Verification (Đủ 10 trường):
      alg ('RS256'), kid (khớp Google JWKS), iss, aud, exp, iat, auth_time, sub,
      email_verified (true), firebase.sign_in_provider ('google.com')
   3. Database Identity & One-Time Bootstrap Resolution:
      - Ánh xạ (firebase_uid, normalized_email) -> app_users.id
      - Kiểm tra one-time bootstrap marker ('owner_bootstrapped') trong system_settings
   4. Real-time Access & Role Guard (Khắc phục giới hạn stateless 1h của JWT):
      - Đọc trực tiếp system_role ('owner' | 'teacher' | 'student') và account_status
        ('active' | 'pending' | 'blocked') từ D1 trên mỗi request
      - Kiểm tra email_allowlist & class_memberships
   5. Ownership & Domain Invariant Guard:
      - Chặn IDOR (attempt.user_id == verifiedUser.id)
      - Chặn lộ đáp án (chỉ xuất StudentQuestionPayload khi attempt.status == 'in_progress')
   6. Append-Only Audit Enforcement:
      - Chỉ cung cấp hàm INSERT cho audit_logs, cấm tuyệt đối UPDATE / DELETE
        |
        | Parameterized Prepared Statements + Strict Identifier Whitelisting
        v
=================== RANH GIỚI TIN CẬY SỐ 2 (DATA TRUST BOUNDARY) ================
  [Database Layer (Cloudflare D1)]
        |
        +-- system_settings (Lưu one-time marker 'owner_bootstrapped')
        +-- app_users & user_identities (UUID nội bộ <-> Firebase UID)
        +-- classes & class_memberships (Phân quyền lớp học N-N cho ~10 lớp)
        +-- email_allowlist & access_requests (Danh sách duyệt & yêu cầu chờ)
        +-- courses / chapters / lessons / topics (1 môn học, ~10 bài)
        +-- questions & question_options (~500 câu hỏi + correct_option_id bí mật)
        +-- attempts & attempt_items (Đề bài đã khóa thứ tự câu & phương án)
        +-- attempt_responses (Lưu câu trả lời với monotonic revision)
        +-- attempt_results (Kết quả chấm điểm đã chốt idempotent)
        +-- audit_logs (Nhật ký append-only có trigger bảo vệ chống UPDATE/DELETE)
================================================================================
```

### So sánh Ranh giới Tin cậy giữa các Phương án Kiến trúc

1. **Trong Phương án A (Firebase Auth + Cloudflare Worker API + D1):**
   - **Database D1 hoàn toàn không mở kết nối ra Internet công cộng.** Chỉ duy nhất Cloudflare Worker của dự án thông qua binding nội bộ `env.DB` mới có thể gửi truy vấn tới D1.
   - Trình duyệt của sinh viên hay giảng viên không có bất kỳ URL, API key hay đường truyền trực tiếp nào tới D1. Mọi yêu cầu bắt buộc đi qua cổng kiểm soát tập trung tại Cloudflare Worker API.
2. **Trong Phương án B (Firebase Auth + Supabase PostgreSQL):**
   - Supabase PostgREST mở endpoint trực tiếp ra Internet đi kèm `SUPABASE_ANON_KEY` công khai trên trình duyệt.
   - Ranh giới bảo mật phụ thuộc vào việc **100% bảng phải bật Row-Level Security (RLS)**, mọi Firebase JWT phải được gắn custom claim `role: 'authenticated'`, và bảng `questions` phải bị khóa quyền `SELECT` đối với sinh viên (chỉ truy cập qua các hàm RPC `SECURITY DEFINER`).
3. **Trong Phương án C (Firebase Auth + Firestore Spark):**
   - Trình duyệt kết nối trực tiếp tới Firestore qua Security Rules. Vì Firestore không có Stored Procedures trên gói Spark, ranh giới bảo vệ đáp án và chấm điểm không thể khép kín nếu không dựng thêm một lớp backend như Phương án A.

---

## 2. Mười Hai (12) Nguyên tắc Bảo mật Bắt buộc & Biện pháp Thực thi

### 2.1. Client không được tự khai Role
- **Rủi ro:** Người dùng chỉnh sửa payload JSON gửi lên server (`role: "teacher"` hoặc `role: "owner"`) hoặc sửa dữ liệu trong `localStorage` để mở khóa màn hình Giảng viên.
- **Kiểm soát:**
  - Server **bỏ qua hoàn toàn** mọi trường `role` hoặc `status` từ client gửi lên trong các API của sinh viên.
  - Trên mỗi request `/api/*`, middleware đọc trực tiếp `system_role` và `account_status` từ bảng `app_users` bằng `firebase_uid` đã xác thực.
  - Route guard trên React (`ProtectedRoute`) chỉ mang tính chất điều hướng giao diện (UX); mọi dữ liệu giảng viên (`/api/teacher/*`) đều bị chặn ở tầng server với mã `403 Forbidden` nếu `verifiedUser.systemRole` không phải `'teacher'` hoặc `'owner'`.

### 2.2. Email phải lấy từ Token đã xác minh (Không nhận email tự nhập)
- **Rủi ro:** Trong Demo Mode, `signInDemo(email)` nhận chuỗi email do client truyền lên. Nếu giữ bất kỳ endpoint nào nhận email từ request body để xác định danh tính ở Production, kẻ tấn công có thể mạo danh giảng viên hoặc sinh viên khác.
- **Kiểm soát:**
  - Ở Production, xóa bỏ hoàn toàn cơ chế đăng nhập bằng email tự nhập trên API.
  - Địa chỉ email của người dùng hiện tại **chỉ được trích xuất duy nhất từ claim `payload.email` bên trong Firebase ID Token đã xác minh chữ ký số**, và luôn được chuẩn hóa `normalizeEmail(payload.email)` (`trim().toLowerCase()`).

### 2.3. Xác minh JWT Đầy đủ 10 Trường (`alg`, `kid`, `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email_verified`, `firebase.sign_in_provider`)
- **Kiểm soát:** Sử dụng thư viện chuẩn `jose` (`jwtVerify` + `createRemoteJWKSet`) trên Cloudflare Worker kết hợp hàm kiểm tra claims hậu xác minh chữ ký. Một token chỉ được coi là hợp lệ khi thỏa mãn **đồng thời cả 10 điều kiện**:
  1. **Header `alg`:** Phải bằng chính xác `"RS256"` (từ chối mọi thuật toán khác).
  2. **Header `kid`:** Chuỗi khác rỗng, khớp với một khóa công khai đang hoạt động tại endpoint Google JWKS (`https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com`).
  3. **Payload `iss` (Issuer):** Phải bằng chính xác `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`.
  4. **Payload `aud` (Audience):** Phải bằng chính xác `${env.FIREBASE_PROJECT_ID}`.
  5. **Payload `exp` (Expiration Time):** Số nguyên UNIX timestamp (giây); phải ở tương lai (`exp > now - clockSkewSeconds`, với `clockSkewSeconds <= 30`).
  6. **Payload `iat` (Issued At):** Số nguyên UNIX timestamp (giây); phải ở quá khứ (`iat <= now + clockSkewSeconds`).
  7. **Payload `auth_time` (Authentication Time):** Số nguyên dương UNIX timestamp (giây) ghi nhận thời điểm người dùng thực sự đăng nhập; bắt buộc phải có mặt, nằm trong quá khứ (`typeof payload.auth_time === 'number' && payload.auth_time > 0 && payload.auth_time <= now + clockSkewSeconds && payload.auth_time <= payload.iat + clockSkewSeconds`).
  8. **Payload `sub` (Subject / Firebase UID):** Chuỗi khác rỗng (`typeof payload.sub === 'string' && payload.sub.trim().length > 0 && payload.sub.length <= 128`).
  9. **Payload `email_verified` & `email`:** `payload.email_verified === true` và `typeof payload.email === 'string' && isValidEmail(normalizeEmail(payload.email))`.
  10. **Payload `firebase.sign_in_provider`:** `payload.firebase?.sign_in_provider === 'google.com'` (chặn mọi phương thức đăng nhập ngoài Google).
  - Nếu bất kỳ điều kiện nào trong 10 điều kiện trên không thỏa mãn: trả về ngay `401 Unauthorized` và không truy cập database.

### 2.4. Giới hạn của Firebase ID Token & Cơ chế Khóa Tài khoản / Thu hồi Quyền Tức thời
- **Bản chất giới hạn của Firebase ID Token:**
  - Firebase ID Token là một **stateless JWT có vòng đời 1 giờ (3.600 giây)**.
  - Khi một token đã được phát hành xuống trình duyệt, chữ ký mật mã của nó vẫn hợp lệ cho tới thời điểm `exp`. Trên gói Spark (khi không gọi Firebase Admin Revocation API qua mạng trên mỗi request), bản thân việc kiểm tra chữ ký JWT qua JWKS **không tự biết** tài khoản đó vừa bị giảng viên khóa hay vừa bị xóa khỏi lớp cách đây 5 giây.
- **Cơ chế Khóa Tài khoản Tức thời của TdyQuiz (Real-time D1 Authorization Check):**
  - TdyQuiz chỉ sử dụng Firebase ID Token để trả lời câu hỏi **Authentication** (*"Người dùng này sở hữu `firebase_uid` và `email` Google đã xác minh nào?"*), hoàn toàn **không lưu `role` hay `account_status` vào trong JWT claims**.
  - Ở bước **Authorization** trên mỗi request `/api/*`, Worker luôn thực hiện truy vấn nhẹ theo khóa chính/unique index vào bảng `app_users` (và `class_memberships` khi truy cập học phần):
    - Nếu `app_users.account_status === 'blocked'` (hoặc `'pending'`), middleware lập tức trả về `403 Forbidden` kèm mã lỗi `ACCOUNT_BLOCKED` để giao diện chuyển ngay người dùng về trang `/pending` — **có hiệu lực tức thời (0 giây độ trễ)** mà không cần chờ ID Token hết hạn 1 giờ.
    - Nếu cần buộc đăng xuất toàn bộ phiên cũ sau một sự cố bảo mật, bảng `app_users` hỗ trợ thêm cột tùy chọn `min_valid_auth_time INTEGER`: nếu `payload.auth_time < app_users.min_valid_auth_time`, Worker từ chối token cũ với `401 Unauthorized` và yêu cầu đăng nhập lại.

### 2.5. Cơ chế Khởi tạo Owner Một lần Duy nhất (`One-Time Secure Owner Bootstrap`)
- **Rủi ro cần phòng tránh:**
  1. Nếu tạo API công khai `/api/bootstrap-owner` không kiểm soát, kẻ tấn công có thể chiếm quyền Owner.
  2. Nếu chỉ kiểm tra điều kiện đơn giản `if (token.email === env.INITIAL_OWNER_EMAIL) setRole('owner')` trên mỗi lần đăng nhập, thì trong trường hợp sau này tài khoản `INITIAL_OWNER_EMAIL` đã chuyển giao quyền Owner cho người khác và bị thu hồi quyền (hoặc bị khóa), chỉ cần người đó đăng nhập lại là hệ thống lại tự động cấp quyền Owner trái phép!
- **Thiết kế One-Time Bootstrap có Atomic Guard & Audit Log:**
  1. **Không có API công khai tự đăng ký Owner:** Quy trình kiểm tra chỉ chạy nội bộ bên trong luồng khởi tạo phiên đăng nhập (`GET /api/auth/session`) khi và chỉ khi `normalizeEmail(verifiedToken.email) === normalizeEmail(env.INITIAL_OWNER_EMAIL)`.
  2. **Bảng Trạng thái Hệ thống (`system_settings`):** Lưu khóa `'owner_bootstrapped'`.
  3. **Điều kiện Kép (Double Guard):** Việc bootstrap chỉ được kích hoạt khi:
     - Chưa tồn tại dòng `key = 'owner_bootstrapped'` trong bảng `system_settings`, **VÀ**
     - Chưa tồn tại bất kỳ bản ghi nào trong `app_users` có `system_role = 'owner'`.
  4. **Thực thi Nguyên tử (`db.batch` Atomic Transaction):**
     - Câu lệnh 1: `INSERT INTO system_settings (key, value_json, updated_at) VALUES ('owner_bootstrapped', json_object('bootstrapped_user_id', ?1, 'bootstrapped_email', ?2, 'bootstrapped_at', ?3), ?3)` — Nhờ `PRIMARY KEY (key)`, nếu có 2 request đồng thời, câu lệnh của request thứ hai sẽ thất bại do vi phạm khóa chính và toàn bộ batch bị rollback.
     - Câu lệnh 2: Cập nhật `app_users` của người dùng đó thành `system_role = 'owner'`, `account_status = 'active'` (chỉ khi `(SELECT COUNT(*) FROM app_users WHERE system_role = 'owner') = 0`).
     - Câu lệnh 3: Chèn bản ghi kiểm toán `action = 'OWNER_BOOTSTRAPPED'` vào bảng `audit_logs`.
  5. **Không bao giờ tự cấp lại sau khi đã thu hồi:** Một khi dòng `'owner_bootstrapped'` đã được ghi vào `system_settings`, nhánh code bootstrap sẽ không bao giờ chạy lại nữa. Mọi thay đổi quyền Owner về sau phải thực hiện qua thao tác quản trị có ghi `audit_logs` và luôn bảo đảm hệ thống còn ít nhất 1 Owner đang `active`.

### 2.6. Bảo vệ Tuyệt đối Đáp án & Giải thích (`Question & Answer Key Protection`)
- **Kiểm soát:**
  - Ngân hàng ~500 câu hỏi của môn học chỉ nằm trong bảng `questions` trên Cloudflare D1, tách khỏi frontend bundle.
  - Khi sinh đề (`POST /api/attempts/start`) hoặc tải lại bài đang làm (`GET /api/attempts/:id`), truy vấn SQL dành cho sinh viên chỉ lấy các cột `id, topic_id, difficulty, stem` và các phương án trả lời (`StudentQuestionPayload`). Cột `correct_option_id` và `explanation` **không bao giờ được đưa vào payload trả về cho client** khi `attempt.status === 'in_progress'`.
  - Chỉ sau khi `POST /api/attempts/:id/submit` chuyển trạng thái bài làm sang `submitted`, API `GET /api/attempts/:id/result` mới trả về `AttemptResultPayload` có đáp án đúng và giải thích.

### 2.7. Phòng chống SQL Injection Chính xác (Parameterized Queries + Whitelisting)
- **Nguyên tắc kỹ thuật chuẩn xác:**
  - Prepared Statements (parameterized queries dạng `db.prepare('SELECT ... WHERE id = ?1 AND user_id = ?2').bind(id, userId)`) bảo vệ hiệu quả cho **các vị trí tham số giá trị dữ liệu (data values)** vì bộ máy SQLite tách biệt cấu trúc câu lệnh SQL khỏi giá trị tham số.
  - Tuy nhiên, không tuyên bố chủ quan rằng *"Prepared Statements chống SQL Injection 100% trong mọi trường hợp"*, bởi vì Prepared Statements không thể tham số hóa các định danh cấu trúc như tên bảng, tên cột `ORDER BY`, hay từ khóa hướng sắp xếp `ASC / DESC`.
  - **Quy tắc bắt buộc trong Worker API:**
    1. 100% giá trị dữ liệu đầu vào phải đi qua `.bind(...)` của Prepared Statements.
    2. Tuyệt đối cấm nối chuỗi hay dùng template literal (`` `... ${userInput} ...` ``) để ghép dữ liệu của người dùng vào câu lệnh SQL.
    3. Ở bất kỳ nơi nào có lọc/sắp xếp động, bắt buộc ánh xạ qua một **hằng số Whitelist cố định** (ví dụ `const ALLOWED_SORT = { created_at: 'created_at DESC', email: 'email ASC' } as const`), nếu không khớp key trong whitelist thì dùng giá trị mặc định.

### 2.8. Cô lập Dữ liệu Sinh viên & Chống IDOR (`Insecure Direct Object Reference`)
- **Kiểm soát:**
  - Sử dụng **UUID v4 ngẫu nhiên 128-bit** (`crypto.randomUUID()`) cho toàn bộ `attempt_id`, `user_id`, `request_id`.
  - Mọi truy vấn đọc/ghi bài làm đều gắn điều kiện bắt buộc `WHERE id = ?1 AND user_id = ?2` (với `?2` là `verifiedUser.id` lấy từ token). Nếu không khớp, trả về `403 Forbidden` hoặc `404 Not Found`.

### 2.9. Quy định Append-Only Nghiêm ngặt cho `audit_logs` ở cả Tầng API và Database
- **Kiểm soát 2 lớp:**
  1. **Ở tầng API & Repository:** Module `auditLogRepository` chỉ xuất duy nhất hàm `insertAuditLog(...)` (và hàm `listAuditLogs(...)` chỉ dành cho `system_role === 'owner'`). Tuyệt đối không viết bất kỳ hàm hay API endpoint nào thực hiện `UPDATE`, `DELETE`, hay `TRUNCATE` trên bảng `audit_logs`.
  2. **Ở tầng Database Schema (SQLite Triggers trên D1):** Cài đặt 2 trigger bảo vệ trực tiếp trong schema migration của D1 để chặn mọi lệnh `UPDATE` hoặc `DELETE` vô tình trên bảng `audit_logs`:
     - `BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit_logs table is strictly append-only'); END;`
     - `BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit_logs table is strictly append-only'); END;`

### 2.10. Giới hạn Quyền hạn của Giảng viên (`Teacher Scope & Privilege Boundaries`)
- **Kiểm soát:**
  - Giảng viên (`system_role = 'teacher'`) chỉ được phép thêm/sửa/xóa các dòng trong `email_allowlist` và `class_memberships` với vai trò mục tiêu là `'student'`.
  - Chỉ duy nhất tài khoản **`owner`** (`system_role = 'owner'`) mới có quyền bổ nhiệm một người dùng lên `'teacher'` hoặc thu hồi quyền `'teacher'`.
  - Không giảng viên hoặc owner nào được phép tự khóa (`blocked`) hoặc tự hạ quyền chính tài khoản đang đăng nhập của mình.

### 2.11. Không lưu Secret ở Frontend & Không lưu Private Key trong GitHub
- **Kiểm soát:**
  - Frontend Vite (`VITE_*`) chỉ chứa các thông số định danh công khai của Firebase Web App (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`).
  - Vì Phương án A xác minh Firebase JWT qua Google Public JWKS và truy cập D1 qua Cloudflare Worker Binding (`env.DB`), hệ thống **không cần tạo hay lưu trữ Firebase Service Account Private Key**.

### 2.12. Rà soát HSTS, Content-Security-Policy (CSP), CORS & Các HTTP Security Headers
- **Chính sách CORS:**
  - Trong Production, cả SPA và Worker API `/api/*` đều chạy cùng origin `https://quiz.tdy.io.vn` (Same-Origin).
  - Với request có header `Origin`, Worker chỉ phản hồi `Access-Control-Allow-Origin` theo danh sách trắng chính xác (`https://quiz.tdy.io.vn`, và `http://localhost:3000` khi chạy local dev), kèm `Vary: Origin`. Tuyệt đối không dùng `*` cho các route `/api/*`.
- **Rà soát HSTS (`Strict-Transport-Security`) và Security Headers:**
  - **Lưu ý quan trọng về HSTS trên subdomain `quiz.tdy.io.vn`:** Không mặc định gắn cờ `includeSubDomains; preload` từ phản hồi của `quiz.tdy.io.vn` nếu chưa xác nhận toàn bộ domain gốc `tdy.io.vn` và mọi subdomain khác cũng sẵn sàng bắt buộc HTTPS vĩnh viễn. Cấu hình chuẩn, an toàn cho `quiz.tdy.io.vn` là:
    - `Strict-Transport-Security: max-age=31536000` *(chỉ thêm `; includeSubDomains` khi chủ sở hữu domain `tdy.io.vn` xác nhận không có dịch vụ HTTP nội bộ nào dưới các subdomain con)*.
  - **Các HTTP Security Headers bắt buộc khác:**
    - `X-Content-Type-Options: nosniff`
    - `X-Frame-Options: DENY`
    - `Referrer-Policy: strict-origin-when-cross-origin`
    - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`
    - `Content-Security-Policy`: Giới hạn `default-src 'self'`; cho phép `script-src 'self' https://apis.google.com https://www.gstatic.com`; `connect-src 'self' https://securetoken.googleapis.com https://identitytoolkit.googleapis.com https://www.googleapis.com`; `frame-src 'self' https://*.firebaseapp.com https://accounts.google.com`; `frame-ancestors 'none'`; `object-src 'none'`; `base-uri 'self'`.

---

## 3. Bảng Phân tích Mối đe dọa (STRIDE Threat Model)

| Mã | Mối đe dọa (Threat) | Phân loại | Biện pháp giảm thiểu trong Kiến trúc Đề xuất |
|---|---|---|---|
| **T-01** | Giả mạo danh tính hoặc dùng email chưa xác minh để khớp Accept List | **Spoofing** | Xác minh đầy đủ 10 trường của Firebase ID Token (`alg`, `kid`, `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email_verified === true`, `sign_in_provider === 'google.com'`). |
| **T-02** | Sửa đổi gói tin autosave hoặc gửi gói tin cũ đè đáp án mới | **Tampering** | Kiểm tra quyền sở hữu `attempt.user_id`, kiểm tra `option_id` thuộc câu hỏi, và enforce `incoming_revision > existing_revision` ngay trong câu lệnh SQL. |
| **T-03** | Chối bỏ hoặc xóa dấu vết duyệt/xóa sinh viên, thay đổi quyền | **Repudiation** | Bảng `audit_logs` thực thi chính sách **append-only** ở cả tầng API/Repository (chỉ có `INSERT`) và tầng Database (SQLite `BEFORE UPDATE` / `BEFORE DELETE` triggers chặn sửa/xóa). |
| **T-04** | Trích xuất đáp án đúng từ bundle JS hoặc từ API khi đang làm bài | **Information Disclosure** | Xóa ngân hàng ~500 câu hỏi Production khỏi frontend bundle; API `startAttempt`/`getAttempt` chỉ chiếu các cột của `StudentQuestionPayload`. |
| **T-05** | Xem kết quả hoặc sửa bài làm của sinh viên khác qua `attemptId` (IDOR) | **Information Disclosure / Tampering** | Dùng UUID v4 kết hợp kiểm tra `attempt.user_id === verifiedUser.id` trên mọi endpoint. |
| **T-06** | Tài khoản đã bị khóa (`blocked`) tiếp tục dùng JWT còn hạn 1 giờ hoặc email `INITIAL_OWNER_EMAIL` đã bị thu hồi quyền tự kích hoạt lại Owner | **Elevation of Privilege / Broken Access Control** | Tra cứu trực tiếp `app_users.account_status` trong D1 trên mỗi request (chặn tức thì 0 giây); khóa bootstrap vĩnh viễn bằng one-time marker `'owner_bootstrapped'` trong bảng `system_settings`. |
| **T-07** | Làm cạn kiệt hạn mức Free-tier (100k Worker req/ngày hoặc 100k D1 writes/ngày) | **Denial of Service** | Static Assets miễn phí không giới hạn gánh toàn bộ tải giao diện; debounce autosave 350ms ở client; cấu hình Cloudflare WAF Rate Limiting rule cho `/api/*`; đánh Index đầy đủ để mỗi query D1 chỉ quét số dòng tối thiểu. |
