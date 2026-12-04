# Nghiên cứu & So sánh các Phương án Kiến trúc Production (`ARCHITECTURE_OPTIONS`)

**Dự án:** TdyQuiz — Phase B.0.2 Architecture & Security Documentation Finalization  
**Ngày cập nhật:** `2026-12-04`  
**Quy mô triển khai MVP thực tế:** 1 môn học (~10 bài/chủ đề × ~50 câu = ~500 câu hỏi), ~10 lớp × ~30 sinh viên = **~300 sinh viên**.  
**Ràng buộc cố định:**
- **Authentication:** Firebase Authentication — Google Sign-In — Spark Free Plan (`$0/tháng`).
- **Frontend Hosting & Domain:** Cloudflare Workers Static Assets tại `https://quiz.tdy.io.vn`.
- **Chi phí mục tiêu:** `$0 USD/tháng` (không yêu cầu nâng cấp gói trả phí để vận hành MVP).

---

## 1. Phân tích Chuyên sâu Tích hợp Firebase Authentication (Phase 2)

### 1.1. Quy trình 9 Bước Xác thực & Cấp quyền Chuẩn của TdyQuiz
1. **Google Sign-In:** Người dùng nhấn "Đăng nhập bằng Google" trên `https://quiz.tdy.io.vn`. Firebase Web SDK (`signInWithPopup` / `signInWithRedirect` với `GoogleAuthProvider`) thực hiện luồng OAuth 2.0 / OIDC với Google.
2. **Firebase tạo/cập nhật User:** Firebase Authentication ghi nhận tài khoản trong danh bạ Firebase project (hỗ trợ cả `@gmail.com` và Google Workspace).
3. **Client nhận Firebase ID Token:** Trình duyệt gọi `currentUser.getIdToken()` để lấy JWT ngắn hạn (thời hạn 1 giờ, tự động làm mới bằng Refresh Token) và đính kèm vào header `Authorization: Bearer <firebase_id_token>`.
4. **Backend xác minh chữ ký và đầy đủ 11 fields/parameters của ID Token (2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field `firebase.sign_in_provider` qua 10 validation checks):** Lớp Backend kiểm tra chữ ký `RS256` thông qua Google JWKS công khai cùng toàn bộ ràng buộc trên **2 JOSE header parameters** (`alg`, `kid`), **8 top-level JWT payload claims** (`iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified`) và **1 nested field** (`firebase.sign_in_provider`).
5. **Trích xuất Firebase UID và Verified Email:** Lấy `uid = payload.sub`, `email = normalizeEmail(payload.email)`, bắt buộc `payload.email_verified === true` và `payload.firebase?.sign_in_provider === 'google.com'`.
6. **Tra cứu hoặc tạo Application User (`app_users`):** Ánh xạ `firebase_uid` và `email` sang bản ghi người dùng nội bộ có `id` (UUID nội bộ của TdyQuiz). Nếu là lần đầu hệ thống khởi chạy và email khớp `INITIAL_OWNER_EMAIL`, thực thi cơ chế **One-Time Owner Bootstrap** không race condition (chạy `UPDATE app_users` có điều kiện trước, chỉ chèn marker `owner_bootstrapped` vào `system_settings` và ghi `audit_logs` khi `changes() = 1` kèm SQLite Trigger bảo vệ).
7. **Đối chiếu Accept List phía Server:** Kiểm tra bảng `email_allowlist` và `class_memberships`. Nếu email nằm trong `email_allowlist` có `status = 'active'`, tự động kích hoạt `app_users.account_status = 'active'` và tạo `class_memberships`.
8. **Xác định Vai trò (`owner | teacher | student`) và Trạng thái từ Database:** Vai trò và trạng thái hoạt động được đọc trực tiếp từ bảng `app_users` và `class_memberships` trong database trên mỗi request — tuyệt đối không tin bất kỳ tham số role nào do client gửi lên.
9. **Thực thi API theo quyền:** Cho phép hoặc từ chối (`401 Unauthorized` / `403 Forbidden`) thao tác tương ứng.

---

### 1.2. Phân biệt Chính xác Các Chế độ Định giá & Hạn mức của Firebase Authentication

Để tránh nhầm lẫn giữa các gói dịch vụ của Firebase, kiến trúc phân biệt rõ 3 chế độ theo tài liệu chính thức (`https://firebase.google.com/pricing`, `https://cloud.google.com/identity-platform/pricing`, xác minh ngày `2026-12-04`):

1. **Firebase Authentication thông thường trên gói Spark (Standard / Legacy — chưa bật Identity Platform):**
   - Miễn phí (`$0/tháng`, không cần thẻ tín dụng) cho Google Sign-In.
   - **Không áp dụng quota tính phí 50.000 MAU**; chỉ áp dụng các giới hạn vận hành chống lạm dụng (operational rate limits theo IP, số lượng tài khoản tạo mới và tần suất phát hành token theo `https://firebase.google.com/docs/auth/limits`).
   - **Đây là chế độ khuyến nghị cho TdyQuiz MVP** (không bấm nút *Upgrade to Identity Platform* trong Firebase Console).
2. **Firebase Authentication with Identity Platform trên gói Spark (No-cost, instrumentless):**
   - Nếu bật nâng cấp *Identity Platform* nhưng vẫn ở gói Spark (không gắn Billing), dự án bị giới hạn cứng ở mức **3.000 DAU (Daily Active Users / ngày)** cho các nhà cung cấp Tier 1 (bao gồm Google Sign-In).
3. **Firebase Authentication with Identity Platform trên gói Blaze (Pay-as-you-go, có gắn Billing):**
   - Yêu cầu gắn tài khoản Google Cloud Billing. Miễn phí **50.000 MAU / tháng** đầu tiên cho các nhà cung cấp Tier 1 (Google, Email/Password, Social, Anonymous); phần vượt quá 50.000 MAU mới tính phí theo bậc thang.

Với quy mô MVP của TdyQuiz (**~300 sinh viên** thuộc 10 lớp + giảng viên), lưu lượng đăng nhập thực tế nằm rất xa dưới mọi ngưỡng giới hạn trên và vận hành hoàn toàn ở mức **$0/tháng trên gói Spark**.

---

### 1.3. Cấu trúc Kỹ thuật của Firebase ID Token & Cơ chế Xác minh Không cần Admin SDK

Firebase ID Token là một JSON Web Token (JWT) ký bằng thuật toán **`RS256`**. Để chính xác tuyệt đối về mặt thuật ngữ chuẩn RFC 7515 / RFC 7519, Backend bắt buộc xác minh đầy đủ **11 fields/parameters** (gồm **2 JOSE header parameters**, **8 top-level JWT payload claims** và **1 nested field `firebase.sign_in_provider`**, được tổ chức thành **10 điều kiện kiểm tra / 10 validation checks**):

| STT Field | Tên Field / Parameter | Phân loại chuẩn RFC | Thuộc Điều kiện Kiểm tra (Validation Check) | Yêu cầu bắt buộc khi xác minh phía Server |
|---|---|---|---|---|
| 1 | `alg` | **JOSE Header Parameter (1/2)** | Check #1 | Phải bằng đúng `"RS256"` (chặn tấn công `alg: none` hoặc hạ cấp `HS256`). |
| 2 | `kid` | **JOSE Header Parameter (2/2)** | Check #2 | Chuỗi khác rỗng, phải khớp với một Key ID đang hoạt động trong bộ khóa công khai của Google SecureToken. |
| 3 | `iss` (Issuer) | **Top-Level JWT Payload Claim (1/8)** | Check #3 | Phải bằng chính xác `https://securetoken.google.com/<FIREBASE_PROJECT_ID>`. |
| 4 | `aud` (Audience) | **Top-Level JWT Payload Claim (2/8)** | Check #4 | Phải bằng chính xác `<FIREBASE_PROJECT_ID>`. |
| 5 | `exp` (Expiration) | **Top-Level JWT Payload Claim (3/8)** | Check #5 | Thời điểm hết hạn (UNIX timestamp giây) phải lớn hơn thời gian hiện tại của server (`now < exp`, cho phép sai số đồng hồ tối đa 30 giây). Mỗi ID token có vòng đời cố định **3.600 giây (1 giờ)**. |
| 6 | `iat` (Issued At) | **Top-Level JWT Payload Claim (4/8)** | Check #6 | Thời điểm cấp token phải ở trong quá khứ (`iat <= now + 30s`). |
| 7 | `auth_time` (Auth Time) | **Top-Level JWT Payload Claim (5/8)** | Check #7 | Số nguyên dương biểu thị thời điểm người dùng thực sự đăng nhập; bắt buộc ở trong quá khứ (`auth_time <= now + 30s` và `auth_time <= iat + 30s`). |
| 8 | `sub` (Subject) | **Top-Level JWT Payload Claim (6/8)** | Check #8 | Chuỗi khác rỗng (tối đa 128 ký tự), chính là **Firebase UID** duy nhất của người dùng. |
| 9 | `email` | **Top-Level JWT Payload Claim (7/8)** | Check #9 *(nhóm cùng `email_verified`)* | Chuỗi email khác rỗng, đúng định dạng sau khi chuẩn hóa `trim().toLowerCase()`. |
| 10 | `email_verified` | **Top-Level JWT Payload Claim (8/8)** | Check #9 *(nhóm cùng `email`)* | Phải bằng **`true`** (kiểm tra đồng thời cùng `email` để xác nhận định danh email Google hợp lệ). |
| 11 | `firebase.sign_in_provider` | **Nested Field (1/1 — bên trong object claim `firebase`)** | Check #10 | Phải bằng **`"google.com"`** (đảm bảo đúng chính sách chỉ chấp nhận đăng nhập Google; không gọi `firebase.sign_in_provider` là một top-level claim độc lập). |

#### Endpoint Khóa Công khai (Public Keys / JWKS) của Google:
- **Chuẩn JWK Set (dùng trực tiếp với `jose` `createRemoteJWKSet` trên Cloudflare Workers):**
  `https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com`
- **Chuẩn X.509 Certificate Dictionary:**
  `https://www.googleapis.com/robot/v1/metadata/x509/securetoken@system.gserviceaccount.com`
- **Cơ chế Cache:** Phản hồi HTTP từ Google có header `Cache-Control: public, max-age=...`. Cloudflare Worker cache bộ JWKS theo `max-age`, nên việc xác minh chữ ký RS256 diễn ra bằng Web Crypto API (`< 1 ms CPU`) mà **không cần Firebase Admin SDK hay Service Account Private Key**.

#### Giới hạn của Stateless Firebase ID Token & Cơ chế Khóa Tài khoản Tức thời:
- **Giới hạn tự nhiên của Firebase ID Token:** Vì ID Token là một stateless JWT có thời hạn **1 giờ**, kể cả khi một tài khoản bị vô hiệu hóa hoặc thu hồi refresh token trên Firebase, bản thân chữ ký số của ID Token đã cấp trước đó vẫn hợp lệ về mặt mật mã cho tới khi hết hạn `exp` (trừ khi gọi Firebase Admin SDK `verifyIdToken(token, true)` hoặc kiểm tra `tokensValidAfterTime` qua mạng).
- **Giải pháp triệt để của TdyQuiz trên Cloudflare Worker + D1:** TdyQuiz **không ủy thác trạng thái cấp quyền (`account_status`) cho JWT**. Sau khi xác minh chữ ký JWT, middleware của Worker luôn đọc trực tiếp `app_users.account_status` (`active | pending | blocked`) và `class_memberships.membership_status` từ Cloudflare D1 (chỉ tốn 1 dòng đọc theo Primary Key / Unique Index). Nhờ vậy, ngay giây phút Giảng viên bấm nút **Khóa tài khoản (`blocked`)** trên giao diện quản trị, mọi request `/api/*` tiếp theo của sinh viên đó bị chặn với `403 Forbidden` **ngay lập tức (độ trễ 0 giây)** dù Firebase ID Token trên trình duyệt của sinh viên vẫn còn hạn.

---

### 1.4. So sánh Hai Hướng Xác thực Firebase ở Tầng Backend

| Khía cạnh | Hướng A: Firebase Auth + Cloudflare Worker API | Hướng B: Firebase Auth + Supabase Third-Party Auth |
|---|---|---|
| **Cách xác minh JWT** | Worker dùng `jose` + Web Crypto xác minh chữ ký RS256 qua Google JWKS công khai và kiểm tra đủ **11 fields/parameters (2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field `firebase.sign_in_provider` qua 10 validation checks)**. | Supabase PostgREST tự xác minh chữ ký Firebase JWT khi đăng ký Firebase Project ID trong mục Third-Party Auth. |
| **Có cần Custom Claim `role: 'authenticated'` không?** | **KHÔNG CẦN.** Worker tự kiểm tra JWT hợp lệ rồi tra bảng `app_users` trong D1. | **BẮT BUỘC CẦN.** Theo tài liệu chính thức của Supabase (`guides/auth/third-party/firebase-auth`), nếu JWT không có claim `role: "authenticated"`, Postgres không chuyển sang role `authenticated` cho RLS. |
| **Cách cấp Custom Claim & Chi phí phát sinh** | Không dùng Custom Claims → **Không cần Firebase Admin SDK, không cần Cloud Functions, giữ nguyên gói Spark $0 (không cần thẻ tín dụng).** | Để tự động gắn `role: "authenticated"` khi user đăng nhập lần đầu, cách chuẩn của Supabase là dùng Firebase Cloud Function `functions.auth.user().onCreate`, vốn **bắt buộc nâng cấp Firebase lên gói Blaze (phải gắn thẻ thanh toán)**; hoặc phải tự dựng thêm một Worker/Server giữ Firebase Service Account Private Key để gọi Admin API `setCustomUserClaims` rồi bắt client `getIdToken(true)`. |
| **Ánh xạ Firebase UID → App UUID** | Bảng `app_users` có `id TEXT PRIMARY KEY` (UUID v4) và bảng `user_identities` có `firebase_uid TEXT UNIQUE`. | Trong Supabase RLS, `auth.uid()` không dùng được trực tiếp vì `sub` của Firebase không phải UUID chuẩn 128-bit; mọi policy RLS phải viết `(auth.jwt() ->> 'sub')` kết hợp subquery sang bảng `app_users`. |

---

## 2. Phân tích 3 Phương án Kiến trúc Backend & Database (Phase 3)

### Phương án A (Khuyến nghị ưu tiên) — Firebase Auth (Spark) + Cloudflare Workers Static Assets & Worker API + Cloudflare D1

```text
[Trình duyệt Sinh viên / Giảng viên (~300 SV, 10 lớp)]
   │  1. Đăng nhập Google qua Firebase Auth Web SDK (Spark Plan - $0)
   │  2. Tải SPA từ https://quiz.tdy.io.vn (Workers Static Assets - $0)
   │  3. Gọi https://quiz.tdy.io.vn/api/* kèm Authorization: Bearer <Firebase_ID_Token>
   ▼
[Cloudflare Worker API (Cùng Origin https://quiz.tdy.io.vn)]
   ├── Middleware 1: Xác minh Firebase JWT qua Google JWKS (11 fields/parameters: 2 JOSE header params [alg, kid] + 8 top-level payload claims [iss, aud, exp, iat, auth_time, sub, email, email_verified] + 1 nested field [firebase.sign_in_provider])
   ├── Middleware 2: Tra cứu thời gian thực app_users / system_settings (one-time bootstrap) / email_allowlist / class_memberships
   ├── Service Layer: Dùng chung pure functions từ src/utils/{email,quiz,scoring}.ts
   ▼
[Cloudflare D1 (Serverless SQLite Relational DB - 20 bảng tổng cộng = 19 nghiệp vụ + 1 system_settings)]
   ├── Bảng 0 (System): system_settings (key = 'owner_bootstrapped' + SQLite Triggers)
   ├── Bảng 1–6: app_users, user_identities, classes, email_allowlist, class_memberships, access_requests
   ├── Bảng 7–13: courses (1 môn), course_classes, chapters, lessons, topics (~10 bài), questions (~500 câu), question_options
   └── Bảng 14–19: exam_sessions, attempts, attempt_items, attempt_responses, attempt_results, audit_logs (append-only)
```

- **Đánh giá kỹ thuật & Giới hạn D1 cần nắm rõ:**
  - **Cùng một Origin (`https://quiz.tdy.io.vn`):** Frontend SPA (Static Assets) và Backend REST API (`/api/*`) chạy trên cùng một Cloudflare Worker project.
  - **Mô hình quan hệ đầy đủ trên D1:** Hỗ trợ `FOREIGN KEY`, `UNIQUE`, `INDEX`, Prepared Statements (parameterized queries) cho toàn bộ giá trị đầu vào, và atomic batch (`db.batch([...])`) cho `startAttempt`, `submitAttempt`, `approveRequest` và `oneTimeOwnerBootstrap`.
  - **Phân định rõ 4 nhóm giới hạn của Cloudflare D1 trên gói Free:**
    1. *Daily Usage Quota:* **5.000.000 rows read/ngày** và **100.000 rows written/ngày** (với ~300 SV của MVP chỉ dùng < 20% quota ngày cao điểm).
    2. *Per-Database & Account Limits:* **500 MB/database**, tối đa **10 databases** (tổng **5 GB/tài khoản**), **7 ngày Time Travel**. (1 môn học × 500 câu hỏi + lịch sử làm bài của 300 SV trong cả học kỳ chỉ tốn vài chục MB).
    3. *Per-Invocation Limits:* Tối đa **50 queries / Worker invocation** trên gói Free (**1.000 queries/invocation** trên gói Paid). Mỗi endpoint của TdyQuiz được thiết kế chỉ dùng **2–6 queries** (và gộp các lệnh ghi bằng `db.batch()`, vốn chỉ tính là **1 query**).
    4. *Concurrency & Throughput:* Mỗi D1 database chạy trên một single-threaded Durable Object. Các thông số chịu tải đồng thời (50 / 100 / 150 concurrent users) không được coi là cam kết SLA có sẵn mà sẽ được đo đạc thực tế qua **Kế hoạch Kiểm thử Hiệu năng (Performance Validation Plan)** trong `docs/PRODUCTION_ROADMAP.md`.

---

### Phương án B (Phương án thay thế 1) — Firebase Auth (Spark) + Cloudflare Workers Static Assets + Supabase PostgreSQL

```text
[Trình duyệt Sinh viên / Giảng viên]
   ├── 1. Tải SPA từ Cloudflare Workers Static Assets (quiz.tdy.io.vn)
   ├── 2. Đăng nhập Google qua Firebase Auth
   ├── 3. Gọi Endpoint phụ trợ để gán Custom Claim { role: 'authenticated' } + getIdToken(true)
   └── 4. Gọi Supabase PostgREST & RPC (https://<project>.supabase.co) kèm Firebase JWT
          ▼
[Supabase PostgreSQL + Third-Party Auth + RLS + PL/pgSQL RPC]
```

- **Đánh giá kỹ thuật:**
  - **Ưu điểm:** Có PostgreSQL đầy đủ và Row-Level Security (RLS) ở tầng engine cơ sở dữ liệu; có thể viết Stored Procedures (`SECURITY DEFINER`) cho `start_attempt` và `submit_attempt`.
  - **Nhược điểm lớn khi ghép với ràng buộc cố định Firebase Auth Spark:**
    1. **Ma sát Custom Claim `role: 'authenticated'`:** Việc dùng Firebase Auth làm Third-Party Auth trên Supabase bắt buộc token phải có claim `role: 'authenticated'`. Để giữ gói Spark `$0` không gắn thẻ tín dụng, vẫn phải triển khai một Cloudflare Worker giữ Firebase Service Account Private Key để gọi API gán custom claim cho mỗi user mới đăng nhập rồi bắt client refresh token.
    2. **Phải viết lại toàn bộ logic TypeScript sang SQL/PLpgSQL:** Các thuật toán phân bổ độ khó largest-remainder, xáo trộn phương án và chấm điểm trong `src/utils/quiz.ts` và `src/utils/scoring.ts` phải viết lại bằng PL/pgSQL nếu không muốn đặt một lớp API trung gian.
    3. **Auto-Pause 7 ngày & Không có Backup tự động:** Dự án Supabase Free tự động tạm dừng sau 7 ngày không có truy vấn và không có backup tự động trên gói Free.

---

### Phương án C (Phương án đối chiếu — Không khuyến nghị) — Firebase Auth (Spark) + Cloudflare Workers Static Assets + Cloud Firestore (Spark)

- **Đánh giá kỹ thuật:**
  - **Ưu điểm:** Cùng hệ sinh thái Firebase với Firebase Auth.
  - **Nhược điểm chí mạng đối với TdyQuiz:**
    1. **Không thể bảo vệ đáp án và chấm điểm server-side nếu chỉ dùng Firestore Spark thuần:** Firestore Security Rules không thể thực thi thuật toán chọn ngẫu nhiên 10 câu từ 50 câu của bài theo tỷ lệ 30/50/20 hay tự chấm điểm trên server. Nếu dùng Cloud Functions for Firebase thì bắt buộc nâng cấp lên gói Blaze (cần thẻ thanh toán).
    2. **Trần Quota 50.000 Reads / 20.000 Writes mỗi ngày rất thấp:** Ngay ở quy mô 300 sinh viên ôn tập cao điểm (900 bài làm/ngày), số lượt đọc 50 câu hỏi/bài đã vượt ngưỡng 50.000 reads/ngày của gói Spark.
    3. **Không có mô hình quan hệ:** Không có Foreign Key, không có JOIN cho cấu trúc lớp học, môn học, bài học, câu hỏi và kết quả.

---

## 3. Ma trận So sánh 10 Tiêu chí Bắt buộc

| Tiêu chí | Option A: Firebase Auth + Cloudflare Worker API + D1 (KHUYẾN NGHỊ) | Option B: Firebase Auth + Supabase PostgreSQL | Option C: Firebase Auth + Cloud Firestore Spark |
|---|---|---|---|
| **1. Authentication integration** | **Xuất sắc:** Worker xác minh trực tiếp Firebase JWT qua Google JWKS (đủ 11 fields/parameters = 2 JOSE header params + 8 top-level payload claims + 1 nested field `firebase.sign_in_provider`); không cần Custom Claims, không cần Service Account secret. | **Phức tạp:** Bắt buộc gán custom claim `role: 'authenticated'` vào Firebase JWT để RLS hoạt động; cần thêm backend hoặc Blaze Cloud Function. | **Tốt** cho Auth, nhưng thiếu tầng compute server-side miễn phí trên Spark. |
| **2. Relational data (FK, Transactions)** | **Rất tốt:** SQLite quan hệ chuẩn, hỗ trợ `FOREIGN KEY`, `UNIQUE`, `INDEX` và `db.batch()` atomic batching. | **Xuất sắc:** PostgreSQL đầy đủ, ACID transactions, constraints mạnh. | **Kém:** NoSQL Document, không có Foreign Key, không có JOIN. |
| **3. Authorization** | **Rất tốt:** Tập trung tại Worker Middleware + D1 lookup theo thời gian thực (khóa tài khoản có hiệu lực tức thì 0 giây). | **Rất tốt:** PostgreSQL RLS kết hợp `auth.jwt()->>'sub'`, nhưng cấu hình phức tạp hơn do Firebase `uid` không phải UUID. | **Trung bình:** Firestore Rules khó biểu diễn quan hệ N-N lớp học – môn học phức tạp. |
| **4. Question security (Không lộ đáp án)** | **Tuyệt đối:** Bảng `questions` (~500 câu) nằm trong D1 chỉ Worker đọc được; API `/api/attempts/start` chỉ trả `StudentQuestionPayload`. | **Tuyệt đối:** Dùng RLS chặn bảng `questions` và chỉ mở qua RPC `SECURITY DEFINER`. | **Kém trên Spark:** Không có Stored Procedure; nếu không thêm Worker/Blaze Function thì không thể chấm điểm bí mật. |
| **5. Autosave (Revision & Concurrency)** | **Xuất sắc:** `INSERT ... ON CONFLICT(attempt_id, question_id) DO UPDATE ... WHERE excluded.revision > attempt_responses.revision` với 100.000 writes/ngày. | **Xuất sắc:** Hỗ trợ `ON CONFLICT ... WHERE` tương tự trong PostgreSQL. | **Kém:** Chỉ có 20.000 writes/ngày trên Spark — dễ chạm trần khi sinh viên autosave. |
| **6. Submit (Idempotent)** | **Xuất sắc:** Kiểm tra `status = 'submitted'`; nếu đã nộp trả ngay `attempt_results` đã lưu. | **Xuất sắc:** Transaction `SELECT ... FOR UPDATE` trong RPC. | **Trung bình:** Cần Firestore transaction qua backend trung gian, tốn gấp đôi quota read/write. |
| **7. Performance (Quy mô MVP ~300 SV, 10 lớp)** | **Rất tốt (kèm kế hoạch Load Test 50/100/150 CCU):** Chạy tại Cloudflare Edge cùng domain `quiz.tdy.io.vn`; không bị auto-pause. | **Trung bình – Tốt:** Bị **auto-pause sau 7 ngày không hoạt động** (cold-start vài phút khi bật lại). | **Trung bình:** Nhanh cho tới khi chạm trần 50k reads / 20k writes mỗi ngày. |
| **8. Free-tier ($0, không cần nâng cấp)** | **Đạt 100%:** $0/tháng, không cần thẻ tín dụng ở cả Firebase Spark lẫn Cloudflare Free. | **Có điều kiện:** $0 trên Supabase nhưng vướng bài toán cấp custom claim Firebase và bị auto-pause 7 ngày. | **Không đạt thực tế:** Dễ vỡ quota 50k reads / 20k writes mỗi ngày và thiếu server compute trên Spark. |
| **9. Maintenance (Ít thành phần)** | **Tối ưu nhất:** Chỉ gồm **2 nhà cung cấp** đúng theo ràng buộc cố định (Firebase Auth + Cloudflare cho toàn bộ Static/API/D1/DNS), chung 1 codebase TypeScript. | **Phức tạp hơn:** Phải quản lý **3 nhà cung cấp** (Firebase + Cloudflare + Supabase) và 2 ngôn ngữ (TypeScript + PL/pgSQL). | **Phức tạp:** Phải gánh các workaround NoSQL và giới hạn quota. |
| **10. Portability (Dễ chuyển đổi)** | **Cao:** SQL chuẩn (`wrangler d1 export` ra file `.sql` tiêu chuẩn) và UI tách biệt hoàn toàn sau `IAuthService`/`IDataService`. | **Cao:** PostgreSQL chuẩn (`pg_dump`). | **Thấp:** Dữ liệu NoSQL và Firestore Rules khóa chặt vào Google Cloud. |

---

## 4. Kết luận So sánh Phương án

- **Phương án Ưu tiên Số 1 (Recommended):** **Option A — Firebase Authentication (Spark) + Cloudflare Workers (Static Assets + Worker API) + Cloudflare D1**.
- **Phương án Thay thế (Alternative 1):** **Option B — Firebase Authentication (Spark) + Cloudflare Workers Static Assets + Supabase PostgreSQL**.
- **Phương án Bị loại (Rejected):** **Option C — Cloud Firestore Spark**.
