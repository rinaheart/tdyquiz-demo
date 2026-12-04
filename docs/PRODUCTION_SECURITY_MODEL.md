# Mô hình Bảo mật & Ranh giới Tin cậy Production (`PRODUCTION_SECURITY_MODEL`)

**Dự án:** TdyQuiz — Phase B.0 Security Architecture  
**Ngày lập báo cáo:** `2026-12-04`  
**Kiến trúc tham chiếu:** Firebase Authentication (Spark) + Cloudflare Workers (Static Assets + Worker API) + Relational Database (Cloudflare D1 / PostgreSQL) trên `https://quiz.tdy.io.vn`.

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
   2. JWT Verification: Xác minh chữ ký RS256 qua Google JWKS + iss + aud + exp + iat
   3. Identity Check: Bắt buộc email_verified == true & sign_in_provider == 'google.com'
   4. Database Identity Resolution: Ánh xạ (firebase_uid, normalized_email) -> app_users.id
   5. Real-time Access & Role Guard:
      - Đọc system_role ('owner' | 'teacher' | 'student') và account_status từ Database
      - Kiểm tra email_allowlist & class_memberships
   6. Ownership & Domain Invariant Guard:
      - Chặn IDOR (attempt.user_id == verifiedUser.id)
      - Chặn lộ đáp án (chỉ xuất StudentQuestionPayload khi attempt.status == 'in_progress')
        |
        | Prepared Statements (Parameterized SQL) / Transactions
        v
=================== RANH GIỚI TIN CẬY SỐ 2 (DATA TRUST BOUNDARY) ================
  [Database Layer (Cloudflare D1 / PostgreSQL)]
        |
        +-- app_users & user_identities (UUID nội bộ <-> Firebase UID)
        +-- classes & class_memberships (Phân quyền lớp học N-N)
        +-- email_allowlist & access_requests (Danh sách duyệt & yêu cầu chờ)
        +-- courses / chapters / lessons / topics (Danh mục học tập)
        +-- questions & question_options (Ngân hàng câu hỏi + correct_option_id bí mật)
        +-- attempts & attempt_items (Đề bài đã khóa thứ tự câu & phương án)
        +-- attempt_responses (Lưu câu trả lời với monotonic revision)
        +-- attempt_results (Kết quả chấm điểm đã chốt idempotent)
        +-- audit_logs (Nhật ký bất biến cho mọi thao tác quản trị nhạy cảm)
================================================================================
```

### So sánh Ranh giới Tin cậy giữa các Phương án Kiến trúc

1. **Trong Phương án A (Firebase Auth + Cloudflare Worker API + D1):**
   - **Database D1 hoàn toàn không mở kết nối ra Internet công cộng.** Chỉ duy nhất Cloudflare Worker của dự án thông qua binding nội bộ `env.DB` mới có thể gửi truy vấn tới D1.
   - Trình duyệt của sinh viên hay giảng viên không có bất kỳ URL, API key hay đường truyền trực tiếp nào tới D1. Mọi yêu cầu bắt buộc đi qua cổng kiểm soát tập trung tại Cloudflare Worker API.
2. **Trong Phương án B (Firebase Auth + Supabase PostgreSQL):**
   - Supabase PostgREST mở endpoint trực tiếp ra Internet đi kèm `SUPABASE_ANON_KEY` công khai trên trình duyệt.
   - Ranh giới bảo mật phụ thuộc hoàn toàn vào việc **100% bảng phải bật Row-Level Security (RLS)**, mọi Firebase JWT phải được gắn custom claim `role: 'authenticated'`, và bảng `questions` phải bị khóa quyền `SELECT` đối với sinh viên (chỉ truy cập qua các hàm RPC `SECURITY DEFINER`). Chỉ cần quên bật RLS trên 1 bảng hoặc viết sai điều kiện policy là lộ dữ liệu.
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
  - Bắt buộc kiểm tra `payload.email_verified === true` và `payload.firebase?.sign_in_provider === 'google.com'`.

### 2.3. Xác minh JWT Đầy đủ (`iss`, `aud`, `signature`, `exp`, `alg`)
- **Kiểm soát:** Sử dụng thư viện chuẩn `jose` (`jwtVerify` + `createRemoteJWKSet`) trên Cloudflare Worker với cấu hình cứng:
  - `algorithms: ['RS256']`
  - `issuer: 'https://securetoken.google.com/' + env.FIREBASE_PROJECT_ID`
  - `audience: env.FIREBASE_PROJECT_ID`
  - Kiểm tra `exp > now`, `iat <= now`, `sub` khác rỗng.
  - Nếu bất kỳ điều kiện nào sai: trả về ngay `401 Unauthorized` và không chạm vào database.

### 2.4. Bảo vệ Tuyệt đối Đáp án & Giải thích (`Question & Answer Key Protection`)
- **Rủi ro:** Sinh viên mở DevTools → tab Network để xem response JSON khi tải bài trắc nghiệm nhằm tìm `correctOptionId` hoặc `explanation`.
- **Kiểm soát:**
  - Ngân hàng câu hỏi (`SEED_QUESTIONS` của Production) chỉ nằm trong database phía server, tách khỏi frontend bundle.
  - Khi sinh đề (`POST /api/attempts/start`) hoặc tải lại bài đang làm (`GET /api/attempts/:id`), truy vấn SQL của sinh viên chỉ chiếu (project) các cột `id, topic_id, difficulty, stem, options_json` (tạo thành `StudentQuestionPayload`). Cột `correct_option_id` và `explanation` **không bao giờ xuất hiện trong bộ nhớ kết quả trả về cho client** khi `attempt.status === 'in_progress'`.
  - Chỉ sau khi giao dịch `POST /api/attempts/:id/submit` chuyển trạng thái bài làm sang `submitted` (không thể sửa đáp án được nữa), API `GET /api/attempts/:id/result` mới trả về `AttemptResultPayload` có đáp án đúng và giải thích.

### 2.5. Cô lập Dữ liệu Sinh viên & Chống IDOR (`Insecure Direct Object Reference`)
- **Rủi ro:** Sinh viên A đoán hoặc thay `attemptId` của Sinh viên B vào URL `/api/attempts/:attemptId`, `/api/attempts/:attemptId/responses`, `/api/attempts/:attemptId/submit`, hoặc `/api/attempts/:attemptId/result`.
- **Kiểm soát:**
  - Sử dụng **UUID v4 ngẫu nhiên 128-bit** (`crypto.randomUUID()`) cho toàn bộ `attempt_id`, `user_id`, `request_id` (không dùng số tự tăng `1, 2, 3` dễ đoán).
  - Mọi truy vấn đọc/ghi bài làm đều gắn điều kiện bắt buộc `WHERE id = ?1 AND user_id = ?2` (với `?2` là `verifiedUser.id` lấy từ token). Nếu không khớp, trả về `403 Forbidden` hoặc `404 Not Found`.

### 2.6. Giới hạn Quyền hạn của Giảng viên (`Teacher Scope & Privilege Boundaries`)
- **Kiểm soát:**
  - Giảng viên (`system_role = 'teacher'`) chỉ được phép thêm/sửa/xóa các dòng trong `email_allowlist` và `class_memberships` với vai trò mục tiêu là `'student'`.
  - Chỉ duy nhất tài khoản **`owner`** (`system_role = 'owner'`) mới có quyền thăng cấp một người dùng lên `'teacher'` hoặc thu hồi quyền `'teacher'`.
  - Không giảng viên hoặc owner nào được phép tự khóa (`blocked`) hoặc tự hạ quyền chính tài khoản đang đăng nhập của mình.
  - Khi phân quyền theo lớp được bật, Teacher chỉ chỉnh sửa được `email_allowlist`, `access_requests` và `class_memberships` của các lớp mà Teacher đó làm chủ nhiệm hoặc được gán quyền quản lý (`class_teachers`).

### 2.7. Cơ chế Khởi tạo Owner An toàn (`Secure Owner Bootstrap`)
- **Kiểm soát:**
  - Không tạo bất kỳ trang web hay API công khai nào kiểu `/api/setup-admin` cho phép người đầu tiên bấm vào trở thành Owner.
  - Địa chỉ email của Owner duy nhất ban đầu được cấu hình qua biến môi trường phía server `INITIAL_OWNER_EMAIL` trong cấu hình Cloudflare Worker (hoặc seed migration ban đầu).
  - Khi và chỉ khi người dùng đăng nhập qua Google có `email_verified === true` và `normalizeEmail(token.email) === normalizeEmail(env.INITIAL_OWNER_EMAIL)`, hệ thống mới gán `system_role = 'owner'` và ghi một bản ghi vào `audit_logs`.

### 2.8. Không lưu Secret ở Frontend & Không lưu Private Key trong GitHub
- **Kiểm soát:**
  - Frontend Vite (`VITE_*`) chỉ chứa các thông số định danh công khai của Firebase Web App (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`). Theo thiết kế của Google Firebase, các biến này là định danh dự án phía client, không phải khóa bí mật quản trị.
  - Vì Phương án A xác minh Firebase JWT qua Google Public JWKS và truy cập D1 qua Cloudflare Worker Binding (`env.DB`), hệ thống **không cần tạo hay lưu trữ Firebase Service Account Private Key** ở bất kỳ đâu!
  - Mọi thông tin nhạy cảm phục vụ CI/CD (nếu dùng GitHub Actions deploy tự động) phải lưu trong **GitHub Encrypted Secrets**, tuyệt đối không commit vào `.env` hay mã nguồn.

### 2.9. Chính sách CORS, Security Headers & Bảo vệ Thượng nguồn
- **Kiểm soát:**
  - Vì cả Frontend SPA và Worker API `/api/*` đều phục vụ từ cùng một origin `https://quiz.tdy.io.vn`, các request trong Production là **Same-Origin**.
  - Đối với preflight `OPTIONS` hoặc môi trường phát triển, Worker chỉ cho phép `Access-Control-Allow-Origin` khớp danh sách trắng nghiêm ngặt (`https://quiz.tdy.io.vn` và `http://localhost:3000` khi chạy local dev), không bao giờ dùng `*` cho API có xác thực.
  - Thiết lập các HTTP Security Headers trên phản hồi của Worker:
    - `Strict-Transport-Security: max-age=31536000; includeSubDomains; preload`
    - `X-Content-Type-Options: nosniff`
    - `X-Frame-Options: DENY`
    - `Referrer-Policy: strict-origin-when-cross-origin`

### 2.10. Chống Replay, Race Condition & Gian lận khi Làm bài / Nộp bài
- **Kiểm soát:**
  - **Monotonic Revision trên Server:** Bảng `attempt_responses` có khóa chính `(attempt_id, question_id)` và cột `revision INTEGER NOT NULL`. Câu lệnh SQL chỉ cập nhật khi `excluded.revision > attempt_responses.revision`, loại bỏ hoàn toàn lỗi gói tin mạng đến trễ ghi đè đáp án mới.
  - **Khóa cứng sau khi Nộp (`Submit Finality`):** Mọi thao tác `saveResponse` và `toggleFlagQuestion` đều kiểm tra `WHERE attempt_id = ? AND status = 'in_progress'`. Ngay khi `submitAttempt` hoàn tất trong transaction, mọi gói tin autosave đến muộn hoặc cố tình gửi lại đều bị từ chối.
  - **Chống tạo nhiều bài làm song song:** Ràng buộc partial unique index (hoặc kiểm tra trong transaction) đảm bảo mỗi `(user_id, topic_id)` chỉ có tối đa **1 bài làm ở trạng thái `in_progress`** tại một thời điểm.

---

## 3. Bảng Phân tích Mối đe dọa (STRIDE Threat Model)

| Mã | Mối đe dọa (Threat) | Phân loại | Biện pháp giảm thiểu trong Kiến trúc Đề xuất |
|---|---|---|---|
| **T-01** | Giả mạo danh tính hoặc dùng email chưa xác minh để khớp Accept List | **Spoofing** | Chỉ chấp nhận Firebase ID Token ký bằng `RS256` từ Google SecureToken với `email_verified === true` và `sign_in_provider === 'google.com'`. |
| **T-02** | Sửa đổi gói tin autosave hoặc gửi gói tin cũ đè đáp án mới | **Tampering** | Kiểm tra quyền sở hữu `attempt.user_id`, kiểm tra `option_id` thuộc câu hỏi, và enforce `incoming_revision > existing_revision` ngay trong câu lệnh SQL. |
| **T-03** | Chối bỏ hành vi duyệt/xóa sinh viên hoặc thay đổi quyền | **Repudiation** | Ghi nhận mọi thao tác của Owner/Teacher vào bảng `audit_logs` kèm `actor_user_id`, `actor_email`, `action`, `target_type`, `target_id`, `payload_json`, `created_at`. |
| **T-04** | Trích xuất đáp án đúng từ bundle JS hoặc từ API khi đang làm bài | **Information Disclosure** | Xóa ngân hàng câu hỏi Production khỏi frontend bundle; API `startAttempt`/`getAttempt` chỉ chiếu các cột của `StudentQuestionPayload`. |
| **T-05** | Xem kết quả hoặc sửa bài làm của sinh viên khác qua `attemptId` (IDOR) | **Information Disclosure / Tampering** | Dùng UUID v4 kết hợp kiểm tra `attempt.user_id === verifiedUser.id` trên mọi endpoint. |
| **T-06** | Làm cạn kiệt hạn mức Free-tier (100k Worker req/ngày hoặc 100k D1 writes/ngày) | **Denial of Service** | Static Assets miễn phí không giới hạn gánh toàn bộ tải giao diện; debounce autosave 350ms ở client; cấu hình Cloudflare WAF Rate Limiting rule miễn phí cho đường dẫn `/api/*`; đánh Index đầy đủ để mỗi query D1 chỉ đọc số dòng tối thiểu. |
| **T-07** | Sinh viên tự nâng quyền lên `teacher`/`owner` hoặc tài khoản `blocked` cố gửi request spam | **Elevation of Privilege** | Chỉ `owner` mới được gán role `teacher`; tài khoản có `account_status = 'blocked'` bị chặn ngay ở middleware trước khi chạm vào API tạo yêu cầu hay làm bài. |
