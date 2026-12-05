# Mô hình Bảo mật & Ranh giới Tin cậy Production (`PRODUCTION_SECURITY_MODEL`)

**Dự án:** TdyQuiz — Phase B.0.2 Final Security & Architecture Documentation Fixes  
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
   1. Same-Origin Architecture & Streaming Body Guard: Phục vụ cùng origin trên `https://quiz.tdy.io.vn` (không cấp `Access-Control-Allow-Origin` cross-origin); mọi body JSON > `128 KiB` (hoặc `512 KiB` cho import) bị ngắt ngay với `413 PAYLOAD_TOO_LARGE` và điều tiết tần suất qua `[[ratelimits]]`.
   2. JWT Verification (11 fields/parameters = 2 JOSE header params + 8 top-level JWT payload claims
      + 1 nested field firebase.sign_in_provider, thực thi qua 10 validation checks):
      - JOSE Header Parameters (2): alg ('RS256'), kid (khớp Google JWKS)
      - Top-level JWT Payload Claims (8): iss, aud, exp, iat, auth_time, sub, email, email_verified (true)
      - Nested Field trong claim `firebase` (1): firebase.sign_in_provider ('google.com')
   3. Database Identity & One-Time Bootstrap Resolution:
      - Ánh xạ (firebase_uid, normalized_email) -> app_users.id
      - Thực thi One-Time Owner Bootstrap không race condition (Conditional UPDATE trước,
        Conditional INSERT marker & audit_logs theo changes() = 1 + SQLite Trigger Guard)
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
  [Database Layer (Cloudflare D1 — 22 bảng tổng cộng = 20 bảng trong 0001+0002 + bảng question_import_jobs & cột hardening trong 0003 + bảng question_import_job_chunks trong 0004)]
        |
        +-- Bảng 0 (1 bảng quản lý trạng thái hệ thống):
        |     system_settings (Lưu one-time marker 'owner_bootstrapped' + Trigger Guard)
        +-- Bảng 1–21 (21 bảng nghiệp vụ & vận hành):
              1-2.   app_users (kèm block_scope) & user_identities (UUID nội bộ <-> Firebase UID)
              3-6.   classes, email_allowlist, class_memberships, access_requests (kèm decision_nonce)
              7-11.  courses, course_classes, chapters, lessons, topics (passThresholdPercent server-only)
              12-13. questions & question_options (~500 câu + correct_option_id bí mật; Option B Scoped cho Teacher)
              14-18. exam_sessions, attempts (kèm finalization lease 30s), attempt_items, attempt_responses, attempt_results
              19.    audit_logs (Nhật ký append-only có trigger bảo vệ chống UPDATE/DELETE)
              20-21. question_import_jobs & question_import_job_chunks (Import đa chunk bền vững + kiểm chứng SHA-256 chống sai lệch payload khi retry)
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

### 2.3. Xác minh Đầy đủ 11 Fields/Parameters của JWT (2 JOSE Header Parameters + 8 Top-Level JWT Payload Claims + 1 Nested Field `firebase.sign_in_provider` — 10 Validation Checks)
- **Chuẩn hóa thuật ngữ kỹ thuật (RFC 7515 / RFC 7519):**
  - Theo chuẩn JSON Web Signature (RFC 7515) và JSON Web Token (RFC 7519), các thuộc tính trong phần Header của token là **JOSE Header Parameters**, các thuộc tính cấp cao nhất trong phần Payload là **Top-Level JWT Payload Claims**, còn thuộc tính con nằm bên trong object claim `firebase` là **Nested Field**.
  - Do đó, quy trình xác minh Firebase ID Token của TdyQuiz kiểm tra tổng cộng **11 fields/parameters**, được phân loại chính xác như sau:
    - **2 JOSE Header Parameters:** `alg`, `kid`.
    - **8 Top-Level JWT Payload Claims:** `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified`.
    - **1 Nested Field** (nằm trong top-level object claim `firebase`): `firebase.sign_in_provider` *(không gọi `firebase.sign_in_provider` là một top-level JWT claim độc lập)*.
  - Khi triển khai trong bộ xác thực (validator), **11 fields/parameters** này được kiểm tra qua **10 điều kiện kiểm tra (10 Validation Checks)**, trong đó 2 top-level payload claims `email` và `email_verified` được gom chung vào **Điều kiện kiểm tra số 9 (Verified Email Identity Check)** vì địa chỉ `email` chỉ có giá trị định danh trong TdyQuiz khi đi kèm trạng thái `email_verified === true` trong cùng một phép kiểm tra bất biến.
- **Danh sách 10 Điều kiện Kiểm tra (10 Validation Checks trên 11 Fields/Parameters):**
  Sử dụng thư viện chuẩn `jose` (`jwtVerify` + `createRemoteJWKSet`) trên Cloudflare Worker kết hợp hàm kiểm tra hậu xác minh chữ ký. Một token chỉ được coi là hợp lệ khi thỏa mãn **đồng thời cả 10 điều kiện kiểm tra** (bao phủ đủ 2 JOSE header parameters, 8 top-level JWT payload claims và 1 nested field):
  1. **Check 1 — JOSE Header Parameter `alg`:** Phải bằng chính xác `"RS256"` (từ chối mọi thuật toán khác như `none` hoặc `HS256`).
  2. **Check 2 — JOSE Header Parameter `kid`:** Chuỗi khác rỗng, khớp với một khóa công khai đang hoạt động tại endpoint Google JWKS (`https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com`).
  3. **Check 3 — Top-Level JWT Payload Claim `iss` (Issuer):** Phải bằng chính xác `https://securetoken.google.com/${env.FIREBASE_PROJECT_ID}`.
  4. **Check 4 — Top-Level JWT Payload Claim `aud` (Audience):** Phải bằng chính xác `${env.FIREBASE_PROJECT_ID}`.
  5. **Check 5 — Top-Level JWT Payload Claim `exp` (Expiration Time):** Số nguyên UNIX timestamp (giây); phải ở tương lai (`exp > now - clockSkewSeconds`, với `clockSkewSeconds <= 30`).
  6. **Check 6 — Top-Level JWT Payload Claim `iat` (Issued At):** Số nguyên UNIX timestamp (giây); phải ở quá khứ (`iat <= now + clockSkewSeconds`).
  7. **Check 7 — Top-Level JWT Payload Claim `auth_time` (Authentication Time):** Số nguyên dương UNIX timestamp (giây) ghi nhận thời điểm người dùng thực sự đăng nhập; bắt buộc phải có mặt và nằm trong quá khứ (`typeof payload.auth_time === 'number' && payload.auth_time > 0 && payload.auth_time <= now + clockSkewSeconds && payload.auth_time <= payload.iat + clockSkewSeconds`).
  8. **Check 8 — Top-Level JWT Payload Claim `sub` (Subject / Firebase UID):** Chuỗi khác rỗng (`typeof payload.sub === 'string' && payload.sub.trim().length > 0 && payload.sub.length <= 128`).
  9. **Check 9 — Hai Top-Level JWT Payload Claims `email` & `email_verified` (Verified Email Identity Check):** Kiểm tra đồng thời hai top-level claims: `payload.email_verified === true` VÀ `typeof payload.email === 'string' && isValidEmail(normalizeEmail(payload.email))`. *(Lý do nhóm thành 1 điều kiện kiểm tra: trong mô hình bảo mật TdyQuiz, một claim `email` chưa xác minh hoặc một cờ `email_verified = true` nhưng thiếu chuỗi `email` hợp lệ đều vô nghĩa về mặt định danh; hai claims này tạo thành một cặp điều kiện nguyên tử duy nhất).*
  10. **Check 10 — Nested Field `firebase.sign_in_provider` (bên trong object claim `firebase`):** `payload.firebase?.sign_in_provider === 'google.com'` (chặn mọi phương thức đăng nhập ngoài Google).
  - **Chiến lược JWKS Cache & Key Rotation trong `worker/auth/firebaseTokenVerifier.ts` (đã kiểm chứng trên `jose@6.2.19` & Hardened trong Phase B.1.1 / B.1.1.1):**
    - Qua kiểm toán mã nguồn `jose@6.2.19` (`node_modules/jose/dist/webapi/jwks/remote.js`), hàm `createRemoteJWKSet` mặc định của thư viện chỉ dùng `cacheMaxAge` tĩnh (10 phút), không đọc `Cache-Control: max-age` từ HTTP response header và tắt deduplication `pendingFetch` trên Cloudflare Workers.
    - Do đó, `createFirebaseTokenVerifier` sử dụng `createLocalJWKSet` + `jwtVerify` của `jose` kết hợp tầng quản lý cache JWKS theo Worker isolate:
      - Tự động phân tích `Cache-Control` từ endpoint `https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com`: tôn trọng chính xác `max-age=<seconds>` từ `0` giây trở lên (bao gồm `max-age=10`, `max-age=0`), xử lý cả `no-store` lẫn `no-cache` (không phân biệt hoa/thường, kể cả khi đi kèm `max-age=3600`) thành **TTL `0`** vì verifier không dùng cơ chế conditional revalidation trước khi tái sử dụng snapshot, **tuyệt đối không áp đặt sàn 60 giây** cao hơn `max-age` của upstream, chỉ kẹp trần tối đa `6 giờ` (`maxMaxAgeMs`) và dùng fallback `10 phút` (`defaultMaxAgeMs`) duy nhất khi header `Cache-Control` vắng mặt hoặc sai cú pháp.
      - Gộp các request đồng thời bằng single-flight promise (`inFlightFetch` kèm theo dõi `inFlightReason: 'cache-miss' | 'rotation'`).
      - Tách riêng thời điểm `lastRotationRefreshAtMs` khỏi lần tải cache định kỳ ban đầu: lần đầu tiên gặp một `kid` mới chưa có trong `knownKids` (kể cả khi `kid` mới đến ngay trong lúc một request `cache-miss` trước đó đang bay trên mạng hoặc vừa tải xong ở `t = +5s`), verifier cho phép thực hiện tối đa 1 lần làm mới JWKS qua single-flight để không từ chối nhầm (`401`) token hợp lệ dùng khóa mới; nếu sau khi làm mới mà `kid` vẫn không tồn tại trên Google JWKS, `kid` đó được ghi vào `confirmedUnknownKids` của snapshot để trả ngay `401 InvalidTokenError`; mọi `kid` lạ khác xuất hiện trong thời gian `30 giây` cooldown kể từ lần rotation refresh gần nhất sẽ bị chặn gọi mạng và ném `TokenVerifierInfrastructureError` (`500`).
    - Không bao giờ đọc các header `jku`, `x5u` hay `jwk` từ token do client gửi lên.
  - **Phân loại lỗi TokenVerifier (Error Boundary Contract):**
    - Nếu token vi phạm bất kỳ điều kiện nào trong 10 validation checks (malformed, hết hạn `exp`, bị thu hồi theo `min_valid_auth_time`, sai `iss`/`aud`/`kid`/`alg`, thiếu/sai `email` hoặc `email_verified !== true`, sai `sign_in_provider`) → ném `InvalidTokenError` (hoặc lớp con `StaleAuthTimeError`) → Worker trả ngay `401 Unauthorized` (`WWW-Authenticate: Bearer`, `Cache-Control: no-store`).
    - Nếu gặp lỗi hạ tầng hoặc lỗi dịch vụ Firebase/JWKS (mạng/DNS/timeout tới Google JWKS endpoint, HTTP `5xx`, JWKS payload lỗi, không thể xác minh `kid` chưa cache do đang trong cửa sổ rotation cooldown, thiếu cấu hình `env.FIREBASE_PROJECT_ID`, lỗi D1) → ném `TokenVerifierInfrastructureError` (hoặc lỗi hệ thống) → Worker trả `500 Internal Server Error` (`Cache-Control: no-store`).
    - Tuyệt đối không đưa bearer token, biến môi trường/secret hay thông điệp lỗi nội bộ vào HTTP response.

### 2.4. Giới hạn của Firebase ID Token, Chính sách Định danh `firebase_uid` / Email & Cơ chế Khóa Tài khoản Tức thời
- **Bản chất giới hạn của Firebase ID Token (Stateless JWT vs Server-Side Revocation):**
  - Firebase ID Token là một **stateless JWT có vòng đời 1 giờ (3.600 giây)**.
  - Việc xác minh chữ ký RS256 bằng Google Public JWKS **không tự động chứng minh token chưa bị thu hồi trên máy chủ Firebase Auth** (trong Firebase Admin SDK, `verifyIdToken(token, true)` với `checkRevoked: true` đòi hỏi thêm một lời gọi mạng tới Firebase Auth backend và tra cứu `tokensValidAfterTime`). Hệ thống **không tuyên bố** đã kiểm tra trạng thái revocation trực tiếp từ máy chủ Firebase Auth trên mỗi request.
- **Cơ chế Khóa Tài khoản, Phân giải Định danh & Vô hiệu hóa Phiên Cũ trên Cloudflare D1 (`worker/auth/d1AccountStateReader.ts` & `worker/authSession.ts`):**
  - TdyQuiz chỉ sử dụng Firebase ID Token để xác thực danh tính (`firebase_uid`, `normalized_email`, `email_verified === true`, `auth_time`), hoàn toàn **không lưu `role` hay `account_status` vào trong JWT claims**.
  - Trên mỗi request `GET /api/auth/session`, `D1AccountStateReader` là **tầng chỉ đọc 100% (`SELECT` only — tuyệt đối không thực hiện `INSERT`, `UPDATE`, `DELETE` hay tự động bootstrap)**, tra cứu trực tiếp bảng `user_identities` và `app_users` trên D1:
    1. **Khóa định danh chính bất biến (`firebase_uid`) & Chính sách thay đổi email (`provider_email` vs `app_users.email` vs token `email`):**
       - `user_identities.firebase_uid` là định danh chính bất biến; `user_identities.provider_email` ghi nhận email đã xác minh tại thời điểm liên kết (hoặc lần đồng bộ tường minh gần nhất).
       - Khi `firebase_uid` không đổi nhưng email trong Firebase ID Token thay đổi (`identity.normalizedEmail !== app_users.email`), `D1AccountStateReader` kiểm tra xem email mới có thuộc về một `app_users` khác hay không (`CHECK_EMAIL_CONFLICT_SQL`): nếu không xung đột thì vẫn phân giải về tài khoản đã liên kết mà không ghi vào DB trong `GET`; nếu xung đột với tài khoản khác thì fail-closed (`AUTH_IDENTITY_EMAIL_CONFLICT` → HTTP `500`).
       - Một `firebase_uid` khác chưa liên kết tuyệt đối không được phân giải vào bản ghi `app_users` đã gắn với một `firebase_uid` khác (`AUTH_PREPROVISIONED_USER_ALREADY_LINKED` → HTTP `500`).
    2. **Cắt quyền theo thời điểm đăng nhập (`app_users.min_valid_auth_time`):** Nếu `app_users.min_valid_auth_time` khác `NULL`, mọi token có `payload.auth_time < app_users.min_valid_auth_time` bị ném `StaleAuthTimeError` (lớp con của `InvalidTokenError`, `reason = 'revoked'`) và trả về ngay `401 Unauthorized` (`WWW-Authenticate: Bearer`). So sánh luôn dùng `auth_time` (thời điểm người dùng xác thực thực sự), không dùng nhầm `iat`.
    3. **Khóa tài khoản tức thời (`app_users.account_status === 'blocked'` — Contract Option B):** `GET /api/auth/session` trả về HTTP `200 OK` với `{"email":"...","status":"blocked","user":null}` (ẩn toàn bộ thông tin profile nội bộ như `id`, `studentCode`, `role`, `classIds` khi tài khoản bị khóa, trong khi UI `/pending` vẫn nhận đúng `status: 'blocked'` và `email` để hiển thị màn hình thông báo bị khóa với độ trễ **0 giây**, còn mọi API nghiệp vụ yêu cầu quyền `active` sẽ chặn bằng `403 Forbidden`).

### 2.5. Cơ chế Khởi tạo Owner Một lần Duy nhất (`One-Time Secure Owner Bootstrap` — Đã Xử lý Triệt để Race Condition trong Phase B.0.2 & Tách Riêng sang `POST /api/auth/bootstrap-owner` trong Phase B.1.1)

#### 2.5.1. Tại sao thiết kế thứ tự câu lệnh của B.0.1 có lỗi Race Condition / Zero-Row Update?
Trong bản B.0.1 trước đây, quy trình bootstrap thực hiện preflight `SELECT` rồi chạy `db.batch()` theo thứ tự: `(1) INSERT marker 'owner_bootstrapped' -> (2) UPDATE app_users SET system_role = 'owner' -> (3) INSERT audit_logs`.
- **Cơ sở kỹ thuật từ tài liệu chính thức Cloudflare D1 & SQLite (`https://developers.cloudflare.com/d1/sql-api/transactions/`, `https://developers.cloudflare.com/d1/worker-api/d1-database/`):**
  - `env.DB.batch([...])` thực thi tuần tự các câu lệnh bên trong một SQLite transaction duy nhất và tự động rollback toàn bộ batch **chỉ khi có một câu lệnh phát sinh lỗi runtime hoặc vi phạm ràng buộc SQL** (`UNIQUE`, `PRIMARY KEY`, `CHECK`, `FOREIGN KEY`, `NOT NULL`, hoặc `RAISE(ABORT, ...)` từ trigger).
  - Trong SQLite/D1, một câu lệnh `UPDATE` hợp lệ về cú pháp nhưng **ảnh hưởng 0 dòng (`changes() = 0`) KHÔNG phải là lỗi SQL và KHÔNG kích hoạt rollback tự động**.
  - Do đó, nếu thực hiện `INSERT INTO system_settings` trước, rồi câu lệnh `UPDATE app_users` vì bất kỳ lý do gì ảnh hưởng 0 dòng (ví dụ: bản ghi `app_users` mục tiêu chưa tồn tại hoặc đang ở trạng thái `'blocked'`, hoặc một Owner khác vừa được tạo giữa bước preflight `SELECT` và `db.batch()`), thì `db.batch()` **vẫn commit thành công cả marker `'owner_bootstrapped'` lẫn bản ghi `audit_logs` giả**, khiến hệ thống rơi vào trạng thái bị khóa vĩnh viễn: đã có marker `'owner_bootstrapped'` nhưng không có bất kỳ Owner hợp lệ nào trong `app_users`.

#### 2.5.2. Nguyên tắc Thiết kế Lại trong Phase B.0.2 & Hardening trong Phase B.1.1
Thiết kế loại bỏ hoàn toàn side effect khỏi `GET /api/auth/session`, đặt toàn bộ luồng ghi tại `POST /api/auth/bootstrap-owner`, và loại bỏ giả định "UPDATE 0 dòng tự rollback" bằng **3 lớp bảo vệ đồng thời trong cùng một transaction**:
1. **Đảo thứ tự thực thi trong `db.batch()`:** Câu lệnh `UPDATE app_users` có điều kiện đầy đủ (bao gồm `EXISTS (SELECT 1 FROM user_identities ...)`) chạy **đầu tiên** (Statement 1).
2. **Ràng buộc điều kiện dây chuyền bằng `INSERT INTO ... SELECT ... WHERE ... AND changes() = 1`:** Câu lệnh tạo marker `'owner_bootstrapped'` (Statement 2) và câu lệnh ghi `audit_logs` (Statement 3) không dùng `INSERT ... VALUES` vô điều kiện, mà dùng `INSERT INTO ... SELECT ...` chỉ chèn dòng khi câu lệnh ngay trước đó thực sự biến đổi đúng 1 dòng (`changes() = 1`) VÀ trạng thái dữ liệu trong transaction khớp tuyệt đối.
3. **Cốt thép ở tầng Schema bằng SQLite Trigger (`BEFORE INSERT` & `BEFORE DELETE/UPDATE` trên `system_settings`):** Ngăn chặn ở cấp độ engine cơ sở dữ liệu mọi khả năng chèn marker `'owner_bootstrapped'` khi chưa có đúng 1 Owner đang `active` khớp `bootstrapped_user_id` trong bảng `app_users`.

#### 2.5.3. Điều kiện Trước Bootstrap tại `POST /api/auth/bootstrap-owner` (Pre-Bootstrap Conditions)
Quy trình bootstrap chỉ được thực thi khi gọi trực tiếp endpoint có chủ đích **`POST /api/auth/bootstrap-owner`** (chỉ chấp nhận HTTP `POST`, trả về `405 Method Not Allowed` với header `Allow: POST` cho `GET`/`HEAD` và các method khác) khi thỏa mãn tất cả điều kiện đầu vào:
1. Request có Firebase ID Token đã vượt qua toàn bộ **10 Validation Checks (11 fields/parameters)** ở Mục 2.3.
2. Biến môi trường `env.INITIAL_OWNER_EMAIL` đã được cấu hình hợp lệ trên Worker (nếu thiếu hoặc sai cú pháp sẽ fail-closed `500 Internal Server Error`), và `normalizeEmail(verifiedToken.email) === normalizeEmail(env.INITIAL_OWNER_EMAIL)` (nếu không khớp trả `409 Conflict` với `status: 'email_mismatch'`).
3. Hệ thống chưa có Owner và chưa có marker `'owner_bootstrapped'` (nếu đã có trả `409 Conflict` với `status: 'already_bootstrapped'`).
4. Hồ sơ ứng viên Owner (`ensureInitialOwnerCandidate`) được đối chiếu nghiêm ngặt giữa `app_users` và `user_identities` cho bộ ba `(user_id, normalizedEmail, firebaseUid)`:
   - Nếu `firebaseUid` đã liên kết với một `app_users` khác hoặc `normalizedEmail` đã liên kết với một `firebase_uid` khác → trả `409 Conflict` với `status: 'identity_conflict'` (tuyệt đối không ghi đè).
   - Nếu bản ghi `app_users` của email đó đang có `account_status = 'blocked'` → trả `409 Conflict` với `status: 'account_blocked'` (**tuyệt đối không tự động mở khóa hay nâng quyền Owner**).
   - Nếu chưa có bản ghi nào, tạo ứng viên `app_users` (`system_role = 'student'`, `account_status = 'pending'`) + `user_identities` liên kết chặt `(user_id, 'google.com', firebase_uid, normalized_email, email_verified = 1)`.

#### 2.5.4. Các Câu lệnh SQL, Trigger Bảo vệ và Thứ tự Thực hiện trong `db.batch()`

**A. Ràng buộc Schema & Triggers bảo vệ trên bảng `system_settings` (khai báo trong schema D1):**
```sql
-- 1. Trigger chặn việc chèn marker 'owner_bootstrapped' nếu trong cùng transaction
--    tài khoản mục tiêu chưa thực sự là Owner đang 'active' hoặc tổng số Owner khác 1.
CREATE TRIGGER trg_system_settings_owner_bootstrap_guard
BEFORE INSERT ON system_settings
WHEN NEW.key = 'owner_bootstrapped'
BEGIN
  SELECT CASE
    WHEN (
      SELECT COUNT(*)
      FROM app_users
      WHERE id = json_extract(NEW.value_json, '$.bootstrapped_user_id')
        AND email = json_extract(NEW.value_json, '$.bootstrapped_email')
        AND system_role = 'owner'
        AND account_status = 'active'
    ) != 1
    THEN RAISE(ABORT, 'BOOTSTRAP_INVARIANT_VIOLATION: target user is not an active owner')
    WHEN (
      SELECT COUNT(*)
      FROM app_users
      WHERE system_role = 'owner'
    ) != 1
    THEN RAISE(ABORT, 'BOOTSTRAP_INVARIANT_VIOLATION: total owner count must be exactly 1')
  END;
END;

-- 2. Trigger bảo vệ tính bất biến (immutability) của marker 'owner_bootstrapped'
--    sau khi đã tạo: cấm xóa hoặc sửa key này trong vận hành thông thường.
CREATE TRIGGER trg_system_settings_no_delete_bootstrap_marker
BEFORE DELETE ON system_settings
WHEN OLD.key = 'owner_bootstrapped'
BEGIN
  SELECT RAISE(ABORT, 'owner_bootstrapped marker is immutable and cannot be deleted');
END;

CREATE TRIGGER trg_system_settings_no_update_bootstrap_marker
BEFORE UPDATE ON system_settings
WHEN OLD.key = 'owner_bootstrapped'
BEGIN
  SELECT RAISE(ABORT, 'owner_bootstrapped marker is immutable and cannot be updated');
END;
```

**B. Ba câu lệnh thực thi tuần tự trong một lời gọi `env.DB.batch([stmt1, stmt2, stmt3])` duy nhất:**

Tham số truyền vào batch:
- `?1` = `targetUserId` (`app_users.id` của người dùng đang đăng nhập)
- `?2` = `normalizedEmail` (`normalizeEmail(verifiedToken.email)`, đã khớp `normalizeEmail(env.INITIAL_OWNER_EMAIL)`)
- `?3` = `nowIso` (chuỗi thời gian ISO-8601 hiện tại của server)
- `?4` (trong Statement 1) = `firebaseUid` (`verifiedToken.uid`) / `?4` (trong Statement 3) = `auditLogId` (`crypto.randomUUID()`)

```sql
-- ============================================================================
-- STATEMENT 1: Nâng quyền tài khoản mục tiêu thành Owner CÓ ĐIỀU KIỆN
-- ============================================================================
-- Chỉ cập nhật đúng 1 dòng khi:
--   (a) Tài khoản mục tiêu tồn tại với đúng id (?1) và email (?2)
--   (b) Tài khoản không bị khóa (account_status IN ('pending', 'active'))
--   (c) Đã có liên kết định danh khớp tuyệt đối (user_id, 'google.com', firebase_uid=?4, provider_email=?2, email_verified=1)
--   (d) Chưa tồn tại bất kỳ Owner nào trong bảng app_users
--   (e) Chưa tồn tại marker 'owner_bootstrapped' trong bảng system_settings
UPDATE app_users
SET system_role = 'owner',
    account_status = 'active',
    updated_at = ?3
WHERE id = ?1
  AND email = ?2
  AND account_status IN ('pending', 'active')
  AND EXISTS (
    SELECT 1
    FROM user_identities ui
    WHERE ui.user_id = app_users.id
      AND ui.provider = 'google.com'
      AND ui.firebase_uid = ?4
      AND ui.provider_email = ?2
      AND ui.email_verified = 1
  )
  AND NOT EXISTS (
    SELECT 1 FROM app_users WHERE system_role = 'owner'
  )
  AND NOT EXISTS (
    SELECT 1 FROM system_settings WHERE key = 'owner_bootstrapped'
  )
RETURNING id, email, system_role, account_status;

-- ============================================================================
-- STATEMENT 2: Chỉ tạo marker 'owner_bootstrapped' NẾU Statement 1 vừa cập nhật 1 dòng
-- ============================================================================
-- Trong SQLite/D1, hàm changes() bên trong mệnh đề SELECT của Statement 2 trả về
-- số dòng bị thay đổi bởi câu lệnh DML ngay liền trước đó trên cùng kết nối (Statement 1).
-- Nếu Statement 1 cập nhật 0 dòng -> changes() = 0 VÀ u.system_role = 'owner' là FALSE
-- -> SELECT trả về 0 dòng -> Statement 2 không chèn bất kỳ dòng nào vào system_settings.
INSERT INTO system_settings (key, value_json, updated_at)
SELECT
  'owner_bootstrapped',
  json_object(
    'bootstrapped', json('true'),
    'bootstrapped_user_id', u.id,
    'bootstrapped_email', u.email,
    'bootstrapped_at', ?3
  ),
  ?3
FROM app_users u
WHERE u.id = ?1
  AND u.email = ?2
  AND u.system_role = 'owner'
  AND u.account_status = 'active'
  AND changes() = 1
RETURNING key, value_json, updated_at;

-- ============================================================================
-- STATEMENT 3: Chỉ ghi audit_logs 'OWNER_BOOTSTRAPPED' NẾU Statement 2 vừa chèn 1 dòng
-- ============================================================================
-- Lúc này changes() trong mệnh đề SELECT của Statement 3 phản ánh số dòng vừa được
-- Statement 2 chèn vào system_settings (bằng 1 nếu và chỉ nếu Statement 2 vừa chèn
-- thành công marker 'owner_bootstrapped'; bằng 0 nếu Statement 2 không chèn dòng nào).
INSERT INTO audit_logs (
  id,
  actor_user_id,
  actor_email,
  action,
  target_type,
  target_id,
  metadata_json,
  created_at
)
SELECT
  ?4,
  u.id,
  u.email,
  'OWNER_BOOTSTRAPPED',
  'system',
  'owner_bootstrapped',
  s.value_json,
  ?3
FROM app_users u
INNER JOIN system_settings s
  ON s.key = 'owner_bootstrapped'
WHERE u.id = ?1
  AND u.email = ?2
  AND u.system_role = 'owner'
  AND u.account_status = 'active'
  AND json_extract(s.value_json, '$.bootstrapped_user_id') = u.id
  AND changes() = 1
RETURNING id, action, created_at;
```

#### 2.5.5. Cơ chế Bảo đảm Atomicity, Ngữ nghĩa `changes()` với Trigger & Cách Xác định Bootstrap Thực sự Thành công
1. **Bảo đảm Atomicity & Ngữ nghĩa `changes()` theo tài liệu chính thức SQLite / D1:**
   - Theo tài liệu chính thức của Cloudflare D1 (`https://developers.cloudflare.com/d1/worker-api/d1-database/#batch`, `https://developers.cloudflare.com/d1/sql-api/sql-statements/`) và SQLite (`https://www.sqlite.org/c3ref/changes.html`, `https://www.sqlite.org/lang_createtrigger.html`):
     - `await env.DB.batch([stmt1, stmt2, stmt3])` gửi cả 3 câu lệnh tới D1 và thực thi chúng tuần tự trong **một SQLite transaction duy nhất**.
     - Hàm SQL `changes()` (tương ứng `sqlite3_changes()`) trả về số dòng bị thay đổi bởi câu lệnh DML cấp cao nhất (`INSERT`, `UPDATE`, `DELETE`) vừa hoàn tất ngay liền trước đó trên cùng kết nối. Theo đặc tả `sqlite3_changes()` và `CREATE TRIGGER` của SQLite, các câu lệnh thực thi bên trong thân trigger có ngữ cảnh `changes()` cô lập riêng và không làm sai lệch giá trị `changes()` của câu lệnh cấp cao nhất sau khi trigger kết thúc; hơn nữa, trigger `trg_system_settings_owner_bootstrap_guard` (`BEFORE INSERT`) chỉ chạy câu lệnh kiểm tra `SELECT CASE ... RAISE(ABORT, ...)` (không chứa DML) và chỉ kích hoạt *sau khi* mệnh đề `SELECT ... WHERE changes() = 1` của Statement 2 đã đánh giá xong `changes() = 1` từ Statement 1.
   - Nếu cả 3 câu lệnh đều thỏa điều kiện, cả 3 thay đổi (`app_users`, `system_settings`, `audit_logs`) cùng được commit.
   - Nếu Statement 1 ảnh hưởng `0` dòng (`changes() = 0`), thì nhờ mệnh đề `WHERE ... AND u.system_role = 'owner' AND changes() = 1`, cả Statement 2 và Statement 3 đều chọn `0` dòng và chèn `0` dòng — toàn bộ batch kết thúc dưới dạng **no-op nguyên tử (0 dòng thay đổi trên cả 3 bảng)**, hoàn toàn không phụ thuộc vào việc `UPDATE 0 rows` có ném lỗi hay không.
   - Nếu có bất kỳ vi phạm bất biến nào (ví dụ lỗi khóa chính `PRIMARY KEY (key)` trên `system_settings` hoặc `RAISE(ABORT, ...)` từ trigger `trg_system_settings_owner_bootstrap_guard`), SQLite tự động rollback toàn bộ transaction.
2. **Cách Worker xác định `UPDATE` và Bootstrap thực sự thành công:**
   - Worker nhận mảng kết quả `const [updateRes, markerRes, auditRes] = await env.DB.batch([stmt1, stmt2, stmt3])`.
   - Quá trình bootstrap được xác nhận là **vừa kích hoạt thành công trong request này** khi và chỉ khi:
     `updateRes.results.length === 1 && markerRes.results.length === 1 && auditRes.results.length === 1` (đồng thời `updateRes.meta.changes === 1`, `markerRes.meta.changes === 1`, `auditRes.meta.changes === 1`).
   - Nếu cả 3 mảng `results` đều có độ dài `0` (`length === 0`), nghĩa là hệ thống đã được bootstrap từ trước (hoặc tài khoản không đủ điều kiện) và batch vừa chạy là một **no-op an toàn**; Worker chỉ cần đọc bản ghi `app_users` hiện tại để trả về thông tin phiên đăng nhập thực tế.
   - Nếu xảy ra bất kỳ trạng thái lệch nào (không thể xảy ra theo đặc tả SQLite nhờ điều kiện dây chuyền và trigger, nhưng vẫn kiểm tra phòng thủ ở tầng ứng dụng: ví dụ `updateRes.results.length !== markerRes.results.length`), Worker lập tức ghi log cảnh báo nghiêm trọng và trả lỗi `500 Internal Server Error`.

#### 2.5.6. Phân tích Thiết kế Logic & Kết quả Kiểm thử Tích hợp D1 Local (Verified on Local D1 in Phase B.1 / Slice 1A)

> **Cập nhật trạng thái thực nghiệm (Slice 1A):** Toàn bộ 5 kịch bản biên & đồng thời dưới đây (cùng kịch bản thứ 6 kiểm tra trực tiếp 5 SQLite triggers bảo vệ `system_settings` và `audit_logs`) **đã được triển khai trong `migrations/0001_auth_core.sql` + `worker/auth/ownerBootstrap.ts` và vượt qua kiểm thử tích hợp trên engine Cloudflare D1 local (`tests/unit/d1AuthIntegration.test.ts`)**. Việc chạy trên Cloudflare D1 remote Production vẫn ở trạng thái `PENDING` cho tới khi người dùng phê duyệt `ADR-001` / `DEC-01` và cung cấp `FIREBASE_PROJECT_ID`, `INITIAL_OWNER_EMAIL`.

| Kịch bản | Trạng thái đầu vào | Diễn biến thực thi theo thiết kế trong D1 Transaction (`db.batch`) | Kết quả kỳ vọng (Sẽ kiểm thử tích hợp ở Phase B.1) |
|---|---|---|---|
| **1. Hai request bootstrap đồng thời (Concurrent Requests A & B)** | Chủ sở hữu mở 2 tab hoặc nhấp đúp đăng nhập cùng lúc khi hệ thống mới tinh. | D1 thực thi tuần tự từng transaction trên single-threaded Durable Object:<br>• **Request A (vào trước):** Stmt 1 cập nhật 1 dòng (`system_role='owner'`, `changes()=1`) → Stmt 2 chèn 1 dòng `'owner_bootstrapped'` (`changes()=1`) → Stmt 3 chèn 1 dòng `audit_logs`. Commit thành công.<br>• **Request B (vào ngay sau):** Stmt 1 thấy `NOT EXISTS (... owner)` = FALSE và `NOT EXISTS (... 'owner_bootstrapped')` = FALSE → Stmt 1 cập nhật **0 dòng** (`changes()=0`). Stmt 2 thấy `changes()=1` là FALSE → chèn **0 dòng** (không bị lỗi trùng PK). Stmt 3 thấy `changes()=1` là FALSE → chèn **0 dòng**. | • Có đúng **1 Owner**.<br>• Có đúng **1 marker `'owner_bootstrapped'`**.<br>• Có đúng **1 bản ghi `OWNER_BOOTSTRAPPED` trong `audit_logs`**.<br>• Cả 2 tab của người dùng đều nhận phiên đăng nhập Owner hợp lệ, không tab nào bị lỗi 500. |
| **2. Đã tồn tại một Owner khác (hoặc một Owner khác vừa được tạo gần như đồng thời)** | Trong `app_users` đã có 1 tài khoản mang `system_role = 'owner'`. | • Stmt 1 kiểm tra `NOT EXISTS (SELECT 1 FROM app_users WHERE system_role = 'owner')` → kết quả **FALSE** → Stmt 1 cập nhật **0 dòng** (`changes()=0`).<br>• Stmt 2 kiểm tra `u.system_role = 'owner'` (FALSE đối với user đang xét) và `changes() = 1` (FALSE) → chèn **0 dòng**.<br>• Stmt 3 kiểm tra `changes() = 1` (FALSE) → chèn **0 dòng**. | • Tài khoản mục tiêu **không** được nâng quyền.<br>• Không tạo marker giả, không tạo audit log giả. |
| **3. Tài khoản mục tiêu không hợp lệ (chưa tồn tại hoặc đang bị khóa `account_status = 'blocked'`)** | Bản ghi `app_users` không khớp `(id, email)` hoặc có `account_status = 'blocked'`. | • Stmt 1 kiểm tra `WHERE id = ?1 AND email = ?2 AND account_status IN ('pending', 'active')` → kết quả **FALSE** → Stmt 1 cập nhật **0 dòng** (`changes()=0`).<br>• Stmt 2 thấy `u.system_role = 'owner'` = FALSE và `changes() = 1` = FALSE → chèn **0 dòng**.<br>• Stmt 3 thấy `changes() = 1` = FALSE → chèn **0 dòng**. | • Tài khoản bị khóa **tuyệt đối không bị tự động mở khóa hay nâng quyền**.<br>• Không để lại marker `'owner_bootstrapped'` mồ côi.<br>• Hệ thống vẫn cho phép bootstrap hợp lệ sau khi quản trị viên xử lý đúng tài khoản. |
| **4. Bootstrap thất bại giữa chừng do lỗi constraint / trigger** | Giả sử có lỗi runtime hoặc vi phạm trigger `trg_system_settings_owner_bootstrap_guard`. | • Trigger hoặc SQLite constraint ném lỗi `ABORT`.<br>• D1 tự động **ROLLBACK toàn bộ `db.batch()`** (bao gồm cả Stmt 1). | • Không có thay đổi nào được lưu trên cả `app_users`, `system_settings` và `audit_logs`. |
| **5. Owner ban đầu bị thu hồi quyền hoặc bị xóa về sau** | Marker `'owner_bootstrapped'` đã tồn tại trong `system_settings`; tài khoản `INITIAL_OWNER_EMAIL` đã bị hạ xuống `'teacher'`/`'student'` hoặc `'blocked'`. | • Khi `INITIAL_OWNER_EMAIL` đăng nhập lại, Stmt 1 thấy `NOT EXISTS (SELECT 1 FROM system_settings WHERE key = 'owner_bootstrapped')` = **FALSE** → cập nhật **0 dòng**.<br>• Stmt 2 và Stmt 3 đều chèn **0 dòng**.<br>• Marker `'owner_bootstrapped'` được bảo vệ bởi `trg_system_settings_no_delete_bootstrap_marker`. | • **Không bao giờ tự động cấp lại quyền Owner** sau khi đã thu hồi.<br>• Nếu xảy ra sự cố mất toàn bộ Owner, việc khôi phục bắt buộc thực hiện qua quy trình Break-Glass Recovery riêng được phê duyệt trên D1 CLI kèm ghi `audit_logs`. |

---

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

### 2.10. Giới hạn Quyền hạn của Giảng viên (`Teacher Scope & Privilege Boundaries` — Option B Scoped Question Bank)
- **Kiểm soát:**
  - Giảng viên (`system_role = 'teacher'`) chỉ được phép quản lý các lớp có `classes.owner_teacher_id = principal.userId` (`allowlist`, `class_memberships`, và duyệt/từ chối `access_requests` kể cả khi truyền `overrideClassId`).
  - **Option B — Scoped Teacher Question Bank:** Giảng viên chỉ được phép xem, tạo, sửa, xuất bản, lưu trữ hoặc import câu hỏi vào các `topic_id` nằm trong khóa học có gán ít nhất một lớp mình quản lý (`course_classes` ⋈ `classes WHERE owner_teacher_id = principal.userId`). Thao tác vượt phạm vi trả ngay `403 FORBIDDEN`.
  - Khi thao tác trên `email_allowlist`, giảng viên chỉ tác động tới vai trò `'student'` và chỉ đồng bộ `class_memberships` của lớp tương ứng; nếu tài khoản có `block_scope = 'global'`, thao tác allowlist **tuyệt đối không thể mở khóa tài khoản đó**.
  - Chỉ duy nhất tài khoản **`owner`** (`system_role = 'owner'`) mới có quyền bổ nhiệm/thu hồi `'teacher'`, áp đặt/gỡ `block_scope = 'global'`, và truy cập toàn bộ ngân hàng câu hỏi vượt phạm vi từng lớp.
  - Không giảng viên hoặc owner nào được phép tự khóa (`blocked`) hoặc tự hạ quyền chính tài khoản đang đăng nhập của mình.

### 2.11. Không lưu Secret ở Frontend & Không lưu Private Key trong GitHub
- **Kiểm soát:**
  - Frontend Vite (`VITE_*`) chỉ chứa các thông số định danh công khai của Firebase Web App (`VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`).
  - Vì Phương án A xác minh Firebase JWT qua Google Public JWKS và truy cập D1 qua Cloudflare Worker Binding (`env.DB`), hệ thống **không cần tạo hay lưu trữ Firebase Service Account Private Key**.

### 2.12. Rà soát HSTS, Content-Security-Policy (CSP), COOP, Same-Origin & HTTP Security Headers (`public/_headers`)
- **Chính sách Same-Origin (Không mở CORS cross-origin):**
  - Trong Production, cả SPA và Worker API `/api/*` đều chạy cùng origin `https://quiz.tdy.io.vn` (Same-Origin thông qua `assets.run_worker_first: ["/api/*", "/api"]`).
  - Worker API không trả header `Access-Control-Allow-Origin` (không cấp phép cross-origin cho trang web bên ngoài), kết hợp cùng cơ chế Bearer Token (`Authorization: Bearer <FIREBASE_ID_TOKEN>`) để loại bỏ bề mặt CSRF.
- **Rà soát HSTS (`Strict-Transport-Security`), COOP và Security Headers (được cấu hình thực tế tại `public/_headers` → `dist/_headers`):**
  - **Lưu ý quan trọng về HSTS trên subdomain `quiz.tdy.io.vn`:** Không gắn cờ `includeSubDomains; preload` từ phản hồi của `quiz.tdy.io.vn` để tránh khóa HTTP trên các subdomain khác của `tdy.io.vn` nếu có. Cấu hình thực thi là:
    - `Strict-Transport-Security: max-age=31536000`
  - **Hỗ trợ Firebase Popup (`signInWithPopup`):**
    - `Cross-Origin-Opener-Policy: same-origin-allow-popups` *(cho phép cửa sổ bật lên Google Sign-In giao tiếp đóng cửa sổ an toàn mà không chặn `window.closed`)*.
  - **Các HTTP Security Headers bắt buộc khác (trên cả `public/_headers` cho Static Assets và phản hồi JSON của `/api/*`):**
    - `X-Content-Type-Options: nosniff`
    - `X-Frame-Options: DENY`
    - `Referrer-Policy: strict-origin-when-cross-origin`
    - `Permissions-Policy: camera=(), microphone=(), geolocation=(), payment=()`
    - `Content-Security-Policy`: Giới hạn `default-src 'self'`; `script-src 'self' https://apis.google.com https://www.gstatic.com`; `style-src 'self' 'unsafe-inline' https://fonts.googleapis.com`; `font-src 'self' https://fonts.gstatic.com data:`; `img-src 'self' data: https://*.googleusercontent.com https://www.gstatic.com`; `connect-src 'self' https://securetoken.googleapis.com https://identitytoolkit.googleapis.com https://www.googleapis.com https://apis.google.com https://*.firebaseapp.com https://accounts.google.com`; `frame-src 'self' https://*.firebaseapp.com https://accounts.google.com https://apis.google.com`; `frame-ancestors 'none'`; `object-src 'none'`; `base-uri 'self'`; `form-action 'self'`.

---

## 3. Bảng Phân tích Mối đe dọa (STRIDE Threat Model)

| Mã | Mối đe dọa (Threat) | Phân loại | Biện pháp giảm thiểu trong Kiến trúc Đề xuất |
|---|---|---|---|
| **T-01** | Giả mạo danh tính hoặc dùng email chưa xác minh để khớp Accept List | **Spoofing** | Xác minh đầy đủ **11 fields/parameters** của Firebase ID Token (**2 JOSE header parameters**: `alg`, `kid`; **8 top-level JWT payload claims**: `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified === true`; và **1 nested field**: `firebase.sign_in_provider === 'google.com'`) qua 10 validation checks. |
| **T-02** | Sửa đổi gói tin autosave hoặc gửi gói tin cũ đè đáp án mới | **Tampering** | Kiểm tra quyền sở hữu `attempt.user_id`, kiểm tra `option_id` thuộc câu hỏi, và enforce `incoming_revision > existing_revision` ngay trong câu lệnh SQL. |
| **T-03** | Chối bỏ hoặc xóa dấu vết duyệt/xóa sinh viên, thay đổi quyền | **Repudiation** | Bảng `audit_logs` thực thi chính sách **append-only** ở cả tầng API/Repository (chỉ có `INSERT`) và tầng Database (SQLite `BEFORE UPDATE` / `BEFORE DELETE` triggers chặn sửa/xóa). |
| **T-04** | Trích xuất đáp án đúng từ bundle JS hoặc từ API khi đang làm bài | **Information Disclosure** | Xóa ngân hàng ~500 câu hỏi Production khỏi frontend bundle; API `startAttempt`/`getAttempt` chỉ chiếu các cột của `StudentQuestionPayload`. |
| **T-05** | Xem kết quả hoặc sửa bài làm của sinh viên khác qua `attemptId` (IDOR) | **Information Disclosure / Tampering** | Dùng UUID v4 kết hợp kiểm tra `attempt.user_id === verifiedUser.id` trên mọi endpoint. |
| **T-06** | Tài khoản đã bị khóa (`blocked`) tiếp tục dùng JWT còn hạn 1 giờ hoặc email `INITIAL_OWNER_EMAIL` đã bị thu hồi quyền tự kích hoạt lại Owner | **Elevation of Privilege / Broken Access Control** | Tra cứu trực tiếp `app_users.account_status` trong D1 trên mỗi request (chặn tức thì 0 giây); khóa bootstrap vĩnh viễn bằng one-time marker `'owner_bootstrapped'` trong bảng `system_settings` (chỉ được chèn sau khi `UPDATE app_users` thực sự thành công với `changes() = 1` và được bảo vệ bởi SQLite trigger). |
| **T-07** | Làm cạn kiệt hạn mức Free-tier (100k Worker req/ngày hoặc 100k D1 writes/ngày) | **Denial of Service** | Static Assets miễn phí không giới hạn gánh toàn bộ tải giao diện; debounce autosave **2000ms** kết hợp hàng đợi IndexedDB theo `userId`; kích hoạt 5 Cloudflare Rate Limiting bindings (`[[ratelimits]]`: `RL_AUTH`, `RL_ACCESS_REQUESTS`, `RL_TEACHER_ADMIN`, `RL_QUESTION_IMPORT`, `RL_ATTEMPTS`) kèm giới hạn body streaming `413`; đánh Index đầy đủ để mỗi query D1 chỉ quét số dòng tối thiểu. |
