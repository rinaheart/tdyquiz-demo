# Báo cáo Triển khai & Nghiệm thu Phase B.1 / Slice 1A (`SLICE_1A_AUTH_RUNTIME_REPORT`)

**Dự án:** TdyQuiz (`https://quiz.tdy.io.vn`)  
**Giai đoạn:** Phase B.1 / Slice 1A — Firebase Authentication Runtime + Cloudflare D1 Auth Foundation  
**Ngày báo cáo:** `2026-12-04`  
**Trạng thái:** Hoàn thành Backend Authentication Foundation & Kiểm thử Tích hợp Local D1 (Frontend giữ nguyên 100% ở Demo Mode; chưa kết nối Firebase Project hoặc Cloudflare D1 từ xa).

> **Cập nhật Phase B.1.1 (`docs/PHASE_B1_1_AUTH_RUNTIME_HARDENING_REPORT.md`):** Báo cáo này được lưu giữ nguyên vẹn làm hồ sơ lịch sử của Slice 1A. Trong vòng hardening **Phase B.1.1** ngay sau đó, các điểm sau đã được nâng cấp: (1) `GET /api/auth/session` và `D1AccountStateReader` trở thành **read-only 100%** (`SELECT` only, không gọi `INSERT` hay bootstrap); (2) luồng One-Time Owner Bootstrap được tách sang endpoint riêng **`POST /api/auth/bootstrap-owner`** với kiểm tra `EXISTS (SELECT 1 FROM user_identities ...)` ngay trong Statement 1; và (3) `parseCacheControlMaxAgeMs()` trong `firebaseTokenVerifier.ts` bỏ sàn `60s` giả tạo và cho phép làm mới JWKS ngay lần xoay khóa `kid` đầu tiên sau khi tải cache định kỳ. Xem chi tiết tại [`docs/PHASE_B1_1_AUTH_RUNTIME_HARDENING_REPORT.md`](PHASE_B1_1_AUTH_RUNTIME_HARDENING_REPORT.md).

---

## 1. Executive Summary

Gói công việc **Phase B.1 / Slice 1A** đã hoàn thiện tầng nền tảng xác thực và cơ sở dữ liệu phía backend (Cloudflare Worker + Cloudflare D1 local) cho TdyQuiz mà không làm gián đoạn hay thay đổi giao diện React SPA ở chế độ Demo Mode:

1. **Firebase ID Token Verifier thực tế (`worker/auth/firebaseTokenVerifier.ts`):** Sử dụng thư viện `jose` (`6.2.19`) để xác minh chữ ký `RS256` từ nguồn public key Google Secure Token JWKS và kiểm tra đầy đủ **11 fields/parameters** (**2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field `firebase.sign_in_provider`**) qua **10 validation checks**, có bộ đệm JWKS theo `Cache-Control: max-age`, gộp request đồng thời (single-flight) và xoay khóa (`kid` rotation) có bảo vệ cooldown.
2. **D1 Authentication Core Schema (`migrations/0001_auth_core.sql`):** Tạo 4 bảng cốt lõi (`system_settings`, `app_users`, `user_identities`, `audit_logs`), các ràng buộc `FOREIGN KEY`, `UNIQUE`, `CHECK`, các chỉ mục tối ưu và **5 SQLite triggers** bảo vệ bất biến One-Time Owner Bootstrap và tính chất append-only của `audit_logs`.
3. **D1 AccountStateReader (`worker/auth/d1AccountStateReader.ts`):** Phân giải danh tính ưu tiên theo `firebase_uid` bất biến (`user_identities.firebase_uid -> app_users.id`), hỗ trợ liên kết lần đầu cho tài khoản `app_users` đã pre-provision mà không tự nâng quyền hay tự mở khóa tài khoản `blocked`, kiểm tra chặt `min_valid_auth_time` (ném `StaleAuthTimeError` → HTTP `401`), và fail-closed khi phát hiện xung đột email/UID.
4. **One-Time Owner Bootstrap (`worker/auth/ownerBootstrap.ts`):** Triển khai chuỗi 3 câu lệnh `db.batch()` nguyên tử theo đúng thiết kế Phase B.0.2 (Statement 1 `Conditional UPDATE app_users` → Statement 2 `Conditional INSERT system_settings WHERE changes() = 1` → Statement 3 `Conditional INSERT audit_logs WHERE changes() = 1`).
5. **Tích hợp Route `GET /api/auth/session` (`worker/index.ts`):** Đăng ký route chính thức vào Worker API kèm cache `TokenVerifier` cấp isolate và xử lý fail-closed khi thiếu biến cấu hình runtime.
6. **Kiểm thử & Nghiệm thu Local:** Đạt **57/57** bài kiểm thử tự động (`bun run test`, bao gồm bộ kiểm thử tích hợp thực tế trên engine Cloudflare D1 local `tests/unit/d1AuthIntegration.test.ts`), `bun run lint` PASS, `bun run d1:migrate:local` PASS, `bun run build` PASS, `bun run smoke:worker` PASS, và `bun audit` 0 lỗ hổng.

---

## 2. Baseline Commit & Trạng thái Repository

- **Branch duy nhất:** `main`
- **Baseline GitHub đối chiếu:** Commit `09c8252b10cfd8b83dd70a44b93a5483eff8dba9`
- **Kết quả CI gần nhất trên GitHub trước Slice 1A:** **GitHub Actions Run #8** (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47327799211`) — cả `ubuntu-latest` và `windows-latest` đều đạt **PASS** (`37/37` unit tests trên mỗi runner, TypeScript check PASS, Production build PASS, Worker local smoke test PASS).
- **Đối chiếu workspace hiện tại:**
  - Workspace Google AI Studio đồng bộ hoàn toàn với nội dung mã nguồn của baseline `09c8252b10cfd8b83dd70a44b93a5483eff8dba9`.
  - Môi trường sandbox không có thư mục `.git`; mọi thay đổi của Slice 1A được thực hiện trực tiếp trên các tệp hiện có theo quy tắc không `git init`, không commit, không push và không deploy.
  - Trạng thái `ADR-001-PRODUCTION-STACK` vẫn giữ nguyên là **`Proposed`** (chưa chuyển sang `Accepted`).

---

## 3. Architecture Overview sau Triển khai Slice 1A

```text
[Client / Browser]
  ├── Non-API routes (/login, /student, /assets/*)
  │     └──> Cloudflare Workers Static Assets (env.ASSETS -> dist/)
  │          (Frontend React SPA vẫn chạy 100% ở VITE_APP_MODE=demo với Mock Services)
  │
  └── API routes (/api, /api/*) -> run_worker_first trong wrangler.jsonc
        ├── GET | HEAD /api/health  ──> 200 JSON {"ok":true} (Cache-Control: no-store)
        ├── GET /api/auth/session   ──> createAuthSessionHandler (worker/authSession.ts)
        │     ├── 1. Method Guard: Chỉ nhận GET (khác GET -> 405 + Allow: GET)
        │     ├── 2. Bearer Guard: extractBearerToken (thiếu/sai cú pháp -> 401 + WWW-Authenticate: Bearer)
        │     ├── 3. TokenVerifier: createFirebaseTokenVerifier (worker/auth/firebaseTokenVerifier.ts)
        │     │      - Xác minh chữ ký RS256 qua Google Secure Token JWKS + jose
        │     │      - Kiểm tra đủ 11 fields/parameters qua 10 validation checks
        │     │      - InvalidTokenError -> 401 | TokenVerifierInfrastructureError -> 500
        │     ├── 4. Identity Normalization: normalizeVerifiedIdentity (worker/authSession.ts)
        │     └── 5. AccountStateReader: createD1AccountStateReader (worker/auth/d1AccountStateReader.ts)
        │            - Tra cứu user_identities.firebase_uid -> app_users.id trên D1 (env.DB)
        │            - Kiểm tra min_valid_auth_time (StaleAuthTimeError -> 401)
        │            - Liên kết app_users đã pre-provision (nếu khớp normalizedEmail)
        │            - Tùy chọn kích hoạt attemptOwnerBootstrap (worker/auth/ownerBootstrap.ts)
        │            - Trả 200 JSON { email, status: 'active'|'pending'|'blocked'|'unregistered', user }
        └── Unknown /api/*          ──> 404 JSON {"error":"Not Found"} (không bao giờ trả SPA HTML)
```

---

## 4. Firebase TokenVerifier (`worker/auth/firebaseTokenVerifier.ts`)

- **Factory:** `createFirebaseTokenVerifier(options: FirebaseTokenVerifierOptions): TokenVerifier`
- **Các tham số hỗ trợ Dependency Injection cho runtime & kiểm thử:**
  - `firebaseProjectId`: ID dự án Firebase lấy từ `env.FIREBASE_PROJECT_ID` (không hardcode; nếu thiếu hoặc sai định dạng sẽ ném `TokenVerifierInfrastructureError` → HTTP `500`).
  - `jwksUrl`: Mặc định cố định tại `GOOGLE_SECURETOKEN_JWKS_URL`.
  - `fetch`: Hàm HTTP fetch (mặc định `globalThis.fetch`, có thể inject mock trong unit test).
  - `clock`: Hàm trả thời gian hiện tại (ms) (mặc định `() => Date.now()`, cho phép kiểm thử tất định `exp`, `iat`, `auth_time`, TTL và cooldown).
  - `timeoutMs`: Thời gian chờ tối đa khi tải JWKS (mặc định `5.000 ms`).
  - `clockToleranceSeconds`: Độ lệch đồng hồ tối đa (mặc định và trần tối đa `30 giây`).
  - `cacheOptions`: Cấu hình `defaultMaxAgeMs`, `minMaxAgeMs`, `maxMaxAgeMs`, `cooldownDurationMs`.
- **Bảo mật Header:** Bộ xác thực tuyệt đối không đọc `jku`, `x5u` hay `jwk` từ JWT header do client gửi lên để tải khóa.

---

## 5. Chiến lược JOSE / JWKS Cache & Key Rotation

### 5.1. Kiểm chứng thực tế hành vi của `jose@6.2.19`
Qua kiểm tra trực tiếp mã nguồn `node_modules/jose/dist/webapi/jwks/remote.js` của `jose@6.2.19`:
1. `createRemoteJWKSet` mặc định của `jose` **không đọc** header HTTP `Cache-Control: max-age` từ phản hồi của Google mà chỉ dùng hằng số `cacheMaxAge` tĩnh (mặc định 600.000 ms = 10 phút).
2. Trên môi trường Cloudflare Workers (`isCloudflareWorkers()`), `createRemoteJWKSet` của `jose` xóa biến `pendingFetch` (`pendingFetch = void 0`), làm mất khả năng gộp request đồng thời và dùng trực tiếp `Date.now()` khiến việc kiểm thử thời gian không tất định.

### 5.2. Thiết kế Bộ đệm JWKS trong `worker/auth/firebaseTokenVerifier.ts`
Để khắc phục hai điểm trên mà vẫn sử dụng hoàn toàn động cơ mật mã chuẩn của `jose` (`createLocalJWKSet` + `jwtVerify`):
- **Endpoint chuẩn JWK Set:** Sử dụng đúng endpoint JWK Set tiêu chuẩn `https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com` (trả về `{ keys: [{ kty, alg, use, kid, n, e }, ...] }`, không nhầm với endpoint X.509 certificate map).
- **Phân tích `Cache-Control: max-age`:** Hàm `parseCacheControlMaxAgeMs()` đọc `max-age=<seconds>` từ header phản hồi và kẹp trong biên an toàn `[minMaxAgeMs = 60s, maxMaxAgeMs = 6h]`, với giá trị dự phòng `defaultMaxAgeMs = 10 phút` khi không có header.
- **Isolate-level Cache & Single-Flight:**
  - Trong `worker/index.ts`, mỗi `FIREBASE_PROJECT_ID` hợp lệ được giữ một instance `TokenVerifier` trong `isolateVerifierCache` ở phạm vi Worker isolate.
  - Khi cache chưa có hoặc đã hết hạn, biến `inFlightFetch` gộp mọi lời gọi đồng thời vào cùng một Promise tải JWKS duy nhất.
- **Key Rotation & Chống DoS bằng `kid` giả:**
  - Bộ đệm lưu tập hợp `knownKids: Set<string>`.
  - Khi gặp một token có `kid` chưa nằm trong `knownKids` trong lúc cache vẫn còn hạn:
    - Nếu thời gian kể từ lần tải JWKS gần nhất `>= cooldownDurationMs` (`30 giây`), verifier thực hiện **đúng 1 lần tải lại JWKS** để đón khóa mới vừa được Google xoay vòng.
    - Nếu đang nằm trong cửa sổ cooldown (`< 30 giây`), verifier từ chối ngay với `InvalidTokenError` (`401`) mà **không gọi mạng**, ngăn chặn hoàn toàn kẻ tấn công gửi hàng loạt `kid` ngẫu nhiên để gây bão request ra ngoài Worker.

---

## 6. Bảng Đối chiếu 10 Validation Checks (11 Fields/Parameters) của JWT

| Check # | Phân loại RFC 7515 / 7519 | Tên Field / Parameter | Quy tắc Kiểm tra trong `firebaseTokenVerifier.ts` | Mã lỗi khi vi phạm |
|---|---|---|---|---|
| **Check 1** | JOSE Header Parameter (1/2) | `alg` | `protectedHeader.alg === 'RS256'` (kèm `algorithms: ['RS256']` trong `jwtVerify`). | `InvalidTokenError` (`401`) |
| **Check 2** | JOSE Header Parameter (2/2) | `kid` | Chuỗi khác rỗng, không có khoảng trắng thừa đầu/cuối, khớp khóa công khai trong Google JWKS. | `InvalidTokenError` (`401`) |
| **Check 3** | Top-Level Payload Claim (1/8) | `iss` | Bằng chính xác `https://securetoken.google.com/${firebaseProjectId}`. | `InvalidTokenError` (`401`) |
| **Check 4** | Top-Level Payload Claim (2/8) | `aud` | Kiểu chuỗi (`typeof payload.aud === 'string'`), bằng chính xác `${firebaseProjectId}`. | `InvalidTokenError` (`401`) |
| **Check 5** | Top-Level Payload Claim (3/8) | `exp` | Số nguyên UNIX timestamp (giây), `exp > nowSeconds - clockToleranceSeconds` (`<= 30s`). | `InvalidTokenError` (`401`, `reason: 'expired'`) |
| **Check 6** | Top-Level Payload Claim (4/8) | `iat` | Số nguyên dương UNIX timestamp (giây), `iat <= nowSeconds + clockToleranceSeconds`. | `InvalidTokenError` (`401`) |
| **Check 7** | Top-Level Payload Claim (5/8) | `auth_time` | Bắt buộc tồn tại, số nguyên dương UNIX timestamp (giây), `auth_time <= nowSeconds + tolerance` và `auth_time <= iat + tolerance`. | `InvalidTokenError` (`401`) |
| **Check 8** | Top-Level Payload Claim (6/8) | `sub` | Chuỗi khác rỗng, đã trim, độ dài `1..128` ký tự (Firebase UID). | `InvalidTokenError` (`401`) |
| **Check 9** | Top-Level Payload Claims (7–8/8) | `email` & `email_verified` | Kiểm tra nguyên tử: `payload.email_verified === true` VÀ `typeof payload.email === 'string' && isValidEmail(normalizeEmail(payload.email))`. | `InvalidTokenError` (`401`, `unverified-email` / `invalid-claims`) |
| **Check 10** | Nested Field (1/1) | `firebase.sign_in_provider` | `payload.firebase` là object phẳng và `payload.firebase.sign_in_provider === 'google.com'`. | `InvalidTokenError` (`401`, `reason: 'invalid-provider'`) |

---

## 7. Error Taxonomy (`401` vs `500`)

| Tình huống lỗi | Lớp Error được ném | HTTP Status | Headers bắt buộc | Body JSON |
|---|---|---|---|---|
| Thiếu hoặc sai cú pháp `Authorization: Bearer <token>` | Trả trực tiếp tại handler | `401 Unauthorized` | `WWW-Authenticate: Bearer`, `Cache-Control: no-store` | `{"error":"Unauthorized"}` |
| Token sai định dạng JWS/JWT, sai `alg`, thiếu/sai `kid`, chữ ký RS256 không khớp | `InvalidTokenError` | `401 Unauthorized` | `WWW-Authenticate: Bearer`, `Cache-Control: no-store` | `{"error":"Unauthorized"}` |
| Token hết hạn (`exp`), `iat`/`auth_time` ở tương lai, sai `iss`/`aud`/`sub`/`email`, `email_verified !== true`, `sign_in_provider !== 'google.com'` | `InvalidTokenError` | `401 Unauthorized` | `WWW-Authenticate: Bearer`, `Cache-Control: no-store` | `{"error":"Unauthorized"}` |
| Token có `auth_time < app_users.min_valid_auth_time` trong D1 | `StaleAuthTimeError` (`extends InvalidTokenError`) | `401 Unauthorized` | `WWW-Authenticate: Bearer`, `Cache-Control: no-store` | `{"error":"Unauthorized"}` |
| Timeout, lỗi mạng/DNS hoặc HTTP `5xx` khi tải Google JWKS; JWKS trả JSON lỗi/rỗng | `TokenVerifierInfrastructureError` | `500 Internal Server Error` | `Cache-Control: no-store` | `{"error":"Internal Server Error"}` |
| Thiếu `FIREBASE_PROJECT_ID`, thiếu binding `env.DB`, lỗi truy vấn D1 hoặc dữ liệu DB vi phạm bất biến (`AccountStateDataIntegrityError`) | `TokenVerifierInfrastructureError` / `AccountStateDataIntegrityError` | `500 Internal Server Error` | `Cache-Control: no-store` | `{"error":"Internal Server Error"}` |
| HTTP Method khác `GET` (`HEAD`, `POST`, `PUT`, `DELETE`, `PATCH`, `OPTIONS`) | Trả trực tiếp tại handler | `405 Method Not Allowed` | `Allow: GET`, `Cache-Control: no-store` | `{"error":"Method Not Allowed"}` |

---

## 8. D1 Authentication Schema (`migrations/0001_auth_core.sql`)

Migration đầu tiên `migrations/0001_auth_core.sql` chỉ triển khai đúng **4 bảng cốt lõi của Authentication Foundation** (16 bảng nghiệp vụ còn lại thuộc Slices 2–9):

1. **`system_settings` (Bảng 0):**
   - Cột: `key TEXT PRIMARY KEY`, `value_json TEXT NOT NULL CHECK (json_valid(value_json) = 1)`, `updated_at TEXT NOT NULL`.
   - Triggers:
     - `trg_system_settings_owner_bootstrap_guard` (`BEFORE INSERT WHEN NEW.key = 'owner_bootstrapped'`): Kiểm tra JSON hợp lệ, tài khoản mục tiêu tồn tại trong `app_users` với đúng `(id, email)`, có `system_role = 'owner'`, `account_status = 'active'` và tổng số Owner trong `app_users` bằng đúng `1`; nếu sai gọi `RAISE(ABORT, ...)`.
     - `trg_system_settings_no_delete_bootstrap_marker` (`BEFORE DELETE WHEN OLD.key = 'owner_bootstrapped'`): Chặn xóa vĩnh viễn.
     - `trg_system_settings_no_update_bootstrap_marker` (`BEFORE UPDATE WHEN OLD.key = 'owner_bootstrapped' OR NEW.key = 'owner_bootstrapped'`): Chặn cập nhật hoặc đổi tên key khác thành `'owner_bootstrapped'`.
2. **`app_users` (Bảng 1):**
   - Cột: `id`, `email` (`UNIQUE`, bắt buộc chuẩn hóa `email = lower(trim(email))`), `display_name`, `student_code`, `system_role` (`CHECK IN ('owner','teacher','student')`), `account_status` (`CHECK IN ('pending','active','blocked')`), `min_valid_auth_time` (`INTEGER NULL CHECK > 0`), `created_at`, `updated_at`, `last_login_at`.
   - Index: `IDX_app_users_role_status (system_role, account_status)`.
3. **`user_identities` (Bảng 2):**
   - Cột: `id`, `user_id` (`FK -> app_users(id) ON DELETE CASCADE`), `provider` (`CHECK = 'google.com'`), `firebase_uid` (`UNIQUE`, `length <= 128`), `provider_email` (chuẩn hóa lowercase), `email_verified` (`CHECK = 1`), `linked_at`.
   - Unique Constraints: `UQ_user_identities_firebase_uid UNIQUE (firebase_uid)`, `UQ_user_identities_user_provider UNIQUE (user_id, provider)`.
4. **`audit_logs` (Bảng 19):**
   - Cột: `id`, `actor_user_id` (`FK -> app_users(id) ON DELETE SET NULL`), `actor_email`, `action`, `target_type` (`CHECK IN ('system','user','allowlist','access_request','class','question')`), `target_id`, `metadata_json`, `created_at`.
   - Indexes: `IDX_audit_logs_created (created_at DESC)`, `IDX_audit_logs_actor (actor_user_id, created_at DESC)`.
   - Triggers: `trg_audit_logs_no_update` và `trg_audit_logs_no_delete` chặn tuyệt đối mọi thao tác `UPDATE` / `DELETE` bằng `RAISE(ABORT, ...)`.

---

## 9. D1 AccountStateReader (`worker/auth/d1AccountStateReader.ts`)

- **Ưu tiên tra cứu theo `firebaseUid`:**
  - Truy vấn `user_identities` JOIN `app_users` theo `ui.firebase_uid = ?1`.
  - Nếu tìm thấy `user_identities` nhưng bản ghi `app_users` mồ côi hoặc dữ liệu cột không hợp lệ → fail-closed (`AccountStateDataIntegrityError` → HTTP `500`).
  - Nếu email trong token đã thay đổi so với `app_users.email` nhưng `firebase_uid` giữ nguyên: kiểm tra xem email mới có đang thuộc về một `app_users.id` khác hay không (`SELECT id FROM app_users WHERE email = ?1 AND id != ?2`). Nếu không xung đột, cho phép phân giải theo `firebase_uid` mà không tự ý ghi đè email trong DB; nếu xung đột với tài khoản khác, fail-closed với mã lỗi `AUTH_IDENTITY_EMAIL_CONFLICT`.
- **Liên kết tài khoản `app_users` đã pre-provision (khi `firebase_uid` chưa có trong `user_identities`):**
  - Chỉ tìm trong `app_users` theo `email = ?1` khớp chính xác với `identity.normalizedEmail` đã xác minh từ token.
  - Nếu bản ghi `app_users` đó đã được liên kết với một `firebase_uid` khác → fail-closed (`AUTH_PREPROVISIONED_USER_ALREADY_LINKED`).
  - Nếu hợp lệ và chưa liên kết → chèn bản ghi `user_identities`, giữ nguyên `system_role` và `account_status` hiện có (không bao giờ tự nâng quyền `teacher`/`owner` và không bao giờ tự kích hoạt tài khoản `blocked`).
  - Nếu không có bản ghi `app_users` nào khớp → trả về `{ status: 'unregistered', user: null }`, không tự tạo tài khoản rác.
- **Kiểm tra `min_valid_auth_time`:**
  - So sánh `identity.authTime < user.minValidAuthTime` (dùng đúng `auth_time`, không dùng `iat`). Nếu nhỏ hơn ngưỡng → ném `StaleAuthTimeError` (HTTP `401`). Nếu giá trị lưu trong DB bị hỏng (âm, không phải số nguyên) → fail-closed (HTTP `500`).
- **Giá trị `classIds` ở Slice 1A:**
  - Trả `classIds: []` vì bảng `classes` và `class_memberships` thuộc phạm vi Slice 2.

---

## 10. One-Time Owner Bootstrap (`worker/auth/ownerBootstrap.ts`)

- **Chuỗi 3 câu lệnh nguyên tử trong `attemptOwnerBootstrap(db, input)` (`db.batch([stmt1, stmt2, stmt3])`):**
  1. **Statement 1 (`Conditional UPDATE app_users`):** Chỉ nâng quyền `SET system_role = 'owner', account_status = 'active'` khi `id = ?1 AND email = ?2 AND account_status IN ('pending', 'active') AND NOT EXISTS (SELECT 1 FROM app_users WHERE system_role = 'owner') AND NOT EXISTS (SELECT 1 FROM system_settings WHERE key = 'owner_bootstrapped') RETURNING ...`.
  2. **Statement 2 (`Conditional INSERT INTO system_settings`):** Chỉ chèn marker `'owner_bootstrapped'` khi `u.system_role = 'owner' AND u.account_status = 'active' AND changes() = 1 RETURNING ...` (được kiểm chứng thêm bởi trigger `trg_system_settings_owner_bootstrap_guard`).
  3. **Statement 3 (`Conditional INSERT INTO audit_logs`):** Chỉ ghi `OWNER_BOOTSTRAPPED` khi `INNER JOIN system_settings s ON s.key = 'owner_bootstrapped'` khớp `u.id` và `changes() = 1 RETURNING ...`.
- **Xử lý No-op an toàn:** Khi marker đã tồn tại, đã có Owner khác, tài khoản mục tiêu không tồn tại hoặc đang `blocked`, hoặc request thua cuộc đua đồng thời (concurrency race), cả 3 câu lệnh đều trả về `0` dòng (`uLen === 0 && mLen === 0 && aLen === 0`) và hàm trả về `{ bootstrapped: false, reason: 'noop-condition-not-met' }` mà không gây lỗi `500`.
- **Cơ chế tạo Candidate (`ensureInitialOwnerCandidate`):**
  - Chỉ chạy khi token đã xác minh (`emailVerified === true`) và khớp chính xác với `INITIAL_OWNER_EMAIL`.
  - Candidate mới tạo luôn có `system_role = 'student'`, `account_status = 'pending'` (không bao giờ tạo thẳng với quyền `owner`), không tự mở khóa tài khoản `blocked`, và chỉ tạo khi hệ thống chưa có Owner và chưa có marker `'owner_bootstrapped'`.
  - **Lưu ý phạm vi & phụ thuộc cấu hình (`DEC-01`):** Trong `worker/index.ts`, `D1AccountStateReader` mặc định chỉ nâng quyền cho candidate đã tồn tại trong `app_users` (hoặc khi bật cờ `enableOwnerCandidateAutoProvision` cùng biến môi trường `INITIAL_OWNER_EMAIL`). Việc kích hoạt chính thức trên môi trường thực tế phụ thuộc vào quyết định `DEC-01` và cấu hình biến môi trường `INITIAL_OWNER_EMAIL` của người dùng.

---

## 11. HTTP API Contract (`GET /api/auth/session`)

- **Route:** `GET /api/auth/session` (đã đăng ký trong `worker/index.ts`).
- **Method:** Chỉ nhận `GET`. Mọi method khác (`HEAD`, `POST`, `PUT`, `DELETE`, `PATCH`, `OPTIONS`) trả `405 Method Not Allowed` với header `Allow: GET` và `Cache-Control: no-store`.
- **Headers phản hồi luôn có:**
  - `Content-Type: application/json; charset=utf-8`
  - `Cache-Control: no-store`
  - `WWW-Authenticate: Bearer` (trên mọi phản hồi `401`)
- **Cấu trúc Body JSON khi `200 OK`:**
  ```json
  {
    "email": "sv01@example.test",
    "status": "active",
    "user": {
      "id": "usr-sv01",
      "email": "sv01@example.test",
      "displayName": "Nguyễn Thảo Linh",
      "studentCode": "YK24001",
      "role": "student",
      "accessStatus": "active",
      "classIds": []
    }
  }
  ```
  *(Khi `status === "unregistered"`, trường `user` luôn bằng `null`)*.

---

## 12. Security Review & Các Giới hạn Bảo mật Hiện tại

### Các chốt chặn bảo mật đã kiểm chứng:
1. **Không tin dữ liệu từ client:** Không đọc email hay role từ query string, body hoặc custom header; chỉ trích xuất danh tính từ Firebase ID Token đã xác minh chữ ký số RS256.
2. **100% Parameterized SQL Queries:** Tất cả truy vấn trong `d1AccountStateReader.ts` và `ownerBootstrap.ts` đều sử dụng `db.prepare(...).bind(...)` với tham số vị trí `?1, ?2...`.
3. **Không rò rỉ thông tin nội bộ:** Mọi lỗi `401` và `500` đều trả thông điệp cố định (`{"error":"Unauthorized"}` hoặc `{"error":"Internal Server Error"}`), không chứa raw JWT, tên biến môi trường hay thông báo lỗi SQLite/D1.
4. **Không có secret trong mã nguồn / Git:** `.gitignore` chặn `.dev.vars*` (trừ `.dev.vars.example`); `wrangler.jsonc` chỉ dùng UUID placeholder `00000000-0000-0000-0000-000000000000` cho local D1.
5. **Kiểm toán phụ thuộc (`bun audit`):** Đã chạy `bun audit` sau khi thêm `jose@6.2.19` — **0 lỗ hổng** trên 340 gói.

### Giới hạn bảo mật cần lưu ý (Theo Mục C7):
- **Không kiểm tra Firebase Token Revocation API trực tuyến trên mỗi request:** Xác minh JWT bằng Google Public JWKS là cơ chế stateless, không tự động gọi mạng tới Firebase Auth backend để kiểm tra `checkRevoked: true`. Để bù đắp hoàn toàn trên Cloudflare D1:
  - Quyền truy cập ứng dụng được cắt tức thời (0 giây độ trễ) qua cột `app_users.account_status = 'blocked'`.
  - Các token phát hành trước thời điểm thu hồi phiên của một người dùng được vô hiệu hóa ngay qua cột `app_users.min_valid_auth_time` (`auth_time < min_valid_auth_time` → `401 Unauthorized`).

---

## 13. Kết quả Unit Tests (`bun run test`)

Tổng số bài kiểm thử trong toàn bộ test suite: **57/57 PASS** (`0` fail):
- `tests/unit/firebaseTokenVerifier.test.ts` (**6 test suites / 22+ kịch bản con**): Kiểm tra token hợp lệ, sai `alg`, thiếu `kid`, `kid` không tồn tại, chữ ký sai, bỏ qua `jku`/`x5u` độc hại, `exp` hết hạn, `iat` tương lai, `auth_time` thiếu/tương lai/`> iat`, sai `iss`/`aud`, `sub` rỗng/khoảng trắng/`> 128` ký tự, `email` sai, `email_verified: false`, thiếu `firebase` object, `sign_in_provider !== 'google.com'`, single-flight JWKS cache, key rotation sau cooldown, và lỗi hạ tầng JWKS (`timeout`, `HTTP 503`, `empty keys`).
- `tests/unit/d1AccountStateReader.test.ts` (**5 test suites**): Kiểm tra phân giải theo UID (`active`, `pending`, `blocked`), liên kết tài khoản `app_users` pre-provision lần đầu, đổi email giữ nguyên UID, phát hiện xung đột email/UID fail-closed, kiểm tra mọi nhánh `min_valid_auth_time` (`null`, `=`, `>`, `<`, giá trị DB lỗi), dữ liệu cột DB hỏng, và kiểm chứng 100% parameterized SQL bindings.
- `tests/unit/authSession.test.ts` (**8 test suites**): Kiểm tra `extractBearerToken`, `401` khi thiếu/sai header hoặc `InvalidTokenError`, `401` khi `StaleAuthTimeError` (`min_valid_auth_time`), chuẩn hóa email, phân giải 4 trạng thái, ưu tiên `firebaseUid`, `500` khi dữ liệu không nhất quán hoặc lỗi hạ tầng, và `405` (`Allow: GET`) cho mọi method khác `GET`.
- `tests/unit/workerApi.test.ts` (**6 test suites**): Kiểm tra `isApiPath`, `/api/health`, `/api/auth/session` trên `worker.fetch` (`401`, `405`, `500` fail-closed khi thiếu cấu hình runtime), `/api/*` 404 JSON và SPA fallback.
- `tests/unit/workerSmokeProcess.test.ts` (**5 test suites**): Kiểm tra phân giải binary Wrangler local, quoting `cmd.exe` trên Windows và dọn dẹp process tree.
- `tests/unit/autosave.test.ts`, `tests/unit/businessLogic.test.ts`, `tests/unit/services.test.ts` (**18 test suites**): Toàn bộ kiểm thử Demo MVP cũ tiếp tục PASS 100%.

---

## 14. Kết quả Kiểm thử Tích hợp D1 Local (`tests/unit/d1AuthIntegration.test.ts` & `bun run d1:migrate:local`)

Đã kiểm thử thực tế trên engine Cloudflare D1 local (quaทั้ง `wrangler d1 migrations apply tdyquiz-local-dev --local` và `Miniflare` D1 instance cô lập cho từng bài test):

1. **CLI Migration (`bun run d1:migrate:local`):** Thực thi thành công 14 câu lệnh SQL trong `migrations/0001_auth_core.sql` (`status: ✅`).
2. **Kiểm tra cấu trúc & ràng buộc (`Test 1`):** Xác nhận đủ 4 bảng, 5 triggers, `PRAGMA foreign_keys = 1`, chặn khóa ngoại mồ côi, chặn trùng `UNIQUE (email)` / `UNIQUE (firebase_uid)` / `UNIQUE (user_id, provider)`, và chặn vi phạm `CHECK` (`email` viết hoa chưa chuẩn hóa, `system_role` lạ).
3. **Owner Bootstrap Scenario 1 & 2 (First Bootstrap & Concurrency Race — `Test 2`):** Chạy `Promise.all` hai request bootstrap đồng thời trên cùng instance D1 local → đúng **1 request thắng** (`bootstrapped: true`), **1 request thua thực thi no-op sạch** (`bootstrapped: false, reason: 'noop-condition-not-met'`); đối chiếu số dòng thực tế trong DB: `owners = 1`, `system_settings = 1`, `audit_logs = 1`, `app_users = 1`, `user_identities = 1`.
4. **Owner Bootstrap Scenario 3 (Zero-Row Update — `Test 3`):** Khi target user không tồn tại hoặc đang có `account_status = 'blocked'`, Statement 1 cập nhật `0` dòng, tài khoản `blocked` vẫn giữ nguyên `blocked`/`student`, `system_settings = 0`, `audit_logs = 0`.
5. **Owner Bootstrap Scenario 4 & 5 (Existing Owner & No Re-Bootstrap After Demotion — `Test 4`):** Khi đã có Owner khác, không tạo Owner thứ hai; sau khi đã bootstrap mà hạ quyền Owner ban đầu xuống `'teacher'`, gọi bootstrap lại với `INITIAL_OWNER_EMAIL` không bao giờ tự cấp lại quyền `'owner'`.
6. **Owner Bootstrap Scenario 6 (Database Trigger Protection — `Test 5`):** Thử chèn trực tiếp marker `'owner_bootstrapped'` khi chưa có active owner bị chặn bởi `BOOTSTRAP_INVARIANT_VIOLATION`; thử `UPDATE` hoặc `DELETE` marker `'owner_bootstrapped'` bị trigger chặn; thử `UPDATE` hoặc `DELETE` dòng trong `audit_logs` bị trigger chặn.
7. **End-to-End Pipeline (`Test 6`):** Ký JWT RS256 thật bằng `jose` → gọi `handleApiRequest` (`GET /api/auth/session`) → `FirebaseTokenVerifier` → `D1AccountStateReader` → D1 local: kiểm chứng đầy đủ luồng `active`, `blocked`, `unregistered`, `min_valid_auth_time` (`401`) và phát hiện xung đột email.

---

## 15. Kết quả Smoke Test & CI

- **Local Verification (trên Linux hiện tại):**
  - `bun run lint`: **PASS**
  - `bun run d1:migrate:local`: **PASS**
  - `bun run test`: **PASS (57/57)**
  - `bun run build`: **PASS**
  - `bun run smoke:worker`: **PASS** (`GET /api/health` → `200`, `HEAD /api/health` → `200`, `GET /api/auth/session` không token → `401` + `Cache-Control: no-store` + `WWW-Authenticate: Bearer`, `POST /api/auth/session` → `405` + `Allow: GET`, `GET /api` / `/api/` / `/api/non-existent-route` với `Sec-Fetch-Mode: navigate` → `404` JSON, `GET /login` → `200` HTML, JS/CSS assets → `200`, `cleanup: { stopped: true, verified: true }`, không còn tiến trình `wrangler`/`workerd` tồn dư).
- **Trạng thái GitHub Actions CI cho Slice 1A:**
  - Baseline commit `09c8252b10cfd8b83dd70a44b93a5483eff8dba9` đã **PASS** trên cả `ubuntu-latest` và `windows-latest` tại **Run #8**.
  - Workflow `.github/workflows/ci.yml` đã được cập nhật thêm bước `bun run d1:migrate:local` cùng `57` bài test mới của Slice 1A; lượt chạy GitHub Actions cho commit Slice 1A sẽ thực thi sau khi người dùng review và push lên `main`.

---

## 16. Danh sách Tệp Thêm mới & Sửa đổi trong Slice 1A

### Tệp thêm mới (7 tệp):
1. `worker/auth/firebaseTokenVerifier.ts` — Bộ xác thực Firebase ID Token RS256 dùng `jose` + JWKS cache & rotation.
2. `worker/auth/d1Types.ts` — Định nghĩa kiểu TypeScript tinh gọn cho Cloudflare D1 binding (`D1DatabaseLike`, `D1PreparedStatement`, `D1Result`).
3. `worker/auth/d1AccountStateReader.ts` — Triển khai `AccountStateReader` trên Cloudflare D1.
4. `worker/auth/ownerBootstrap.ts` — Triển khai dịch vụ One-Time Owner Bootstrap nguyên tử qua `db.batch()`.
5. `migrations/0001_auth_core.sql` — Migration D1 đầu tiên (4 bảng auth core + 5 triggers).
6. `.dev.vars.example` — Tệp mẫu cấu hình biến môi trường local cho Worker (`FIREBASE_PROJECT_ID`, `INITIAL_OWNER_EMAIL`).
7. Các tệp kiểm thử & báo cáo mới:
   - `tests/unit/firebaseTokenVerifier.test.ts`
   - `tests/unit/d1AccountStateReader.test.ts`
   - `tests/unit/d1AuthIntegration.test.ts`
   - `docs/SLICE_1A_AUTH_RUNTIME_REPORT.md`

### Tệp cập nhật (13 tệp):
1. `package.json` — Thêm dependency `jose@^6.2.19` và script `"d1:migrate:local"`.
2. `bun.lock` — Cập nhật lockfile tương ứng với `jose@6.2.19`.
3. `.gitignore` — Bổ sung `.dev.vars*` và `!.dev.vars.example`.
4. `wrangler.jsonc` — Khai báo binding `d1_databases` local/test (`binding: "DB"`, `database_name: "tdyquiz-local-dev"`, placeholder `database_id: "00000000-0000-0000-0000-000000000000"`, `migrations_dir: "./migrations"`).
5. `worker/authSession.ts` — Bổ sung `StaleAuthTimeError` (`extends InvalidTokenError`) và bắt `InvalidTokenError` từ `accountStateReader.findByIdentity` để trả HTTP `401`.
6. `worker/index.ts` — Mở rộng `WorkerEnv` (`DB`, `FIREBASE_PROJECT_ID`, `INITIAL_OWNER_EMAIL`), thêm isolate cache cho `TokenVerifier`, và đăng ký route `GET /api/auth/session`.
7. `tests/unit/authSession.test.ts` — Bổ sung unit test cho `StaleAuthTimeError` (`401`).
8. `tests/unit/workerApi.test.ts` — Bổ sung unit test cho route `/api/auth/session` trên `worker.fetch`.
9. `tests/smoke/workerSmoke.ts` — Bổ sung kiểm tra HTTP `GET /api/auth/session` (`401`) và `POST /api/auth/session` (`405`) trên tiến trình Wrangler local thật.
10. `.github/workflows/ci.yml` — Thêm bước `Verify local D1 migration` (`bun run d1:migrate:local`) trên cả `ubuntu-latest` và `windows-latest`.
11. `README.md` — Cập nhật hướng dẫn chạy local D1 migration, smoke test và tài liệu Slice 1A.
12. `docs/SLICE_0_1_HARDENING_REPORT.md` — Cập nhật kết quả thực tế của GitHub Actions Run #8 (`ubuntu-latest` PASS, `windows-latest` PASS) với mốc thời gian tách biệt rõ ràng.
13. `docs/PRODUCTION_SECURITY_MODEL.md`, `docs/DATA_MODEL_PROPOSAL.md`, `docs/PRODUCTION_ROADMAP.md` — Đồng bộ tài liệu với kết quả triển khai và kiểm thử D1 local của Slice 1A.

---

## 17. Các Biến Cấu hình Cần Người dùng Cung cấp ở Bước Tiếp theo

Để kết nối với Firebase Project thật và kích hoạt Owner Bootstrap trên môi trường thực ở các bước tiếp theo (Slice 1B / Staging & Production), người dùng cần phê duyệt `ADR-001` (`ARCH-01`, `DEC-01`) và cung cấp qua `.dev.vars` (khi chạy local) hoặc Cloudflare Worker Secrets / Variables (khi deploy):

1. `FIREBASE_PROJECT_ID` — Project ID của dự án Firebase Authentication (dùng để kiểm tra `iss` và `aud` của Firebase ID Token).
2. `INITIAL_OWNER_EMAIL` — Địa chỉ email Google đã xác minh của Owner khởi tạo hệ thống lần đầu (`DEC-01`).
3. Khi chuyển sang **Slice 1B (Frontend Firebase Web SDK Integration)**, cần thêm các biến public config của Firebase Web App: `VITE_FIREBASE_API_KEY`, `VITE_FIREBASE_AUTH_DOMAIN`, `VITE_FIREBASE_PROJECT_ID`.

---

## 18. Bảng Đánh giá Tiêu chí Nghiệm thu Slice 1A (Acceptance Criteria) & Các Hạng mục `PENDING`

| ID | Điều kiện | Trạng thái | Bằng chứng xác minh |
|---|---|---|---|
| **S1A-01** | Firebase TokenVerifier: Xác minh chữ ký RS256 và toàn bộ claims | **PASS** | `worker/auth/firebaseTokenVerifier.ts` + `tests/unit/firebaseTokenVerifier.test.ts` (kiểm tra đủ 11 fields/parameters qua 10 checks). |
| **S1A-02** | JWKS cache: Không fetch key ở mọi request; có rotation handling | **PASS** | Cache theo `Cache-Control: max-age`, single-flight deduplication, unknown-`kid` rotation có cooldown 30s (`tests/unit/firebaseTokenVerifier.test.ts`). |
| **S1A-03** | Error taxonomy: 401 và 500 được phân loại đúng | **PASS** | `InvalidTokenError` & `StaleAuthTimeError` → `401`; `TokenVerifierInfrastructureError` & lỗi DB → `500`. |
| **S1A-04** | D1 migration: 4 bảng auth core tạo thành công trên local D1 | **PASS** | `migrations/0001_auth_core.sql` chạy thành công qua `bun run d1:migrate:local` và `tests/unit/d1AuthIntegration.test.ts`. |
| **S1A-05** | D1 constraints: UNIQUE/FK/CHECK hoạt động | **PASS** | Kiểm chứng thực tế trên D1 local trong `tests/unit/d1AuthIntegration.test.ts`. |
| **S1A-06** | D1 triggers: Bootstrap guard và audit append-only hoạt động | **PASS** | Cả 5 triggers (`trg_system_settings_*` và `trg_audit_logs_*`) chặn vi phạm bằng `RAISE(ABORT, ...)` trên D1 local. |
| **S1A-07** | AccountStateReader: Resolve UID và account status đúng | **PASS** | `worker/auth/d1AccountStateReader.ts` + unit tests & D1 local integration tests. |
| **S1A-08** | Identity security: Không tin email/role từ request | **PASS** | Chỉ dùng `firebaseUid` và `normalizedEmail` từ token đã xác minh chữ ký số. |
| **S1A-09** | `min_valid_auth_time`: Kiểm tra đúng `auth_time` | **PASS** | Kiểm tra đầy đủ `null`, `<`, `=`, `>`, và giá trị DB lỗi trên cả unit test và D1 local. |
| **S1A-10** | Owner Bootstrap: Atomic batch hoạt động đúng, không race | **PASS (Local D1)** | `worker/auth/ownerBootstrap.ts` thực thi chuỗi 3 câu lệnh `db.batch()` nguyên tử với `changes() = 1`. *(Kích hoạt trên Production còn chờ `DEC-01` / `INITIAL_OWNER_EMAIL`)*. |
| **S1A-11** | Bootstrap integration: Đủ các test concurrency/zero-row/existing owner | **PASS (Local D1)** | Đủ 6 kịch bản tích hợp trên D1 local trong `tests/unit/d1AuthIntegration.test.ts`. |
| **S1A-12** | API route: `GET /api/auth/session` được Worker xử lý | **PASS** | Đã đăng ký trong `worker/index.ts`, kiểm chứng qua `workerApi.test.ts`, `d1AuthIntegration.test.ts` và `workerSmoke.ts`. |
| **S1A-13** | No-store: Không cache response session | **PASS** | Mọi phản hồi `200`, `401`, `405`, `500` của `/api/auth/session` đều có `Cache-Control: no-store`. |
| **S1A-14** | Demo compatibility: Demo Mode vẫn hoạt động như trước | **PASS** | Không sửa đổi `src/*`; toàn bộ 18 unit/service tests của Demo Mode và `vite build` đều PASS. |
| **S1A-15** | Security: Không lộ token, secret hoặc lỗi nội bộ | **PASS** | Đã kiểm chứng qua unit tests, integration tests và `bun audit` (0 lỗ hổng). |
| **S1A-16** | CI: Ubuntu và Windows đều PASS | **PASS (Linux local & Run #8 baseline) / PENDING (Push Slice 1A)** | Baseline `09c8252` đã PASS trên cả `ubuntu-latest` và `windows-latest` ở Run #8; code Slice 1A đã PASS trên Linux local và sẵn sàng để push chạy GitHub Actions Run tiếp theo. |
| **S1A-17** | Documentation: Báo cáo khớp code và test thực tế | **PASS** | Bộ tài liệu và báo cáo phản ánh trung thực 100% kết quả thực tế. |

---

## 19. Kết luận Nghiệm thu Slice 1A

1. **Slice 1A đã hoàn thành đến mức nào?**
   - Hoàn thành 100% phạm vi **Backend Authentication Foundation & Local D1 Verification** (`FirebaseTokenVerifier`, migration `0001_auth_core.sql` cho 4 bảng + 5 triggers, `D1AccountStateReader`, `OwnerBootstrap` và route `GET /api/auth/session`).
2. **Đã đăng ký route Auth Session trong Worker chưa?**
   - **ĐÃ ĐĂNG KÝ.** Route `GET /api/auth/session` đã hoạt động trong `worker/index.ts` và đã được kiểm chứng trên cả unit test, local D1 integration test lẫn `bun run smoke:worker`.
3. **Owner Bootstrap đã được kiểm thử thực tế trên D1 local chưa?**
   - **ĐÃ KIỂM THỬ THỰC TẾ TRÊN D1 LOCAL.** Toàn bộ 6 kịch bản (first valid bootstrap, concurrent requests race, zero-row update khi target thiếu hoặc `blocked`, existing owner guard, no re-bootstrap sau khi hạ quyền, và 5 triggers bảo vệ) đã chạy PASS trên engine Cloudflare D1 local.
4. **Còn cần `FIREBASE_PROJECT_ID` và `INITIAL_OWNER_EMAIL` ở bước nào?**
   - Cần khi cấu hình `.dev.vars` để thử nghiệm đăng nhập bằng Firebase ID Token thật và trước khi triển khai Slice 1B (kết nối Firebase Web SDK ở frontend & chạy trên môi trường Cloudflare Worker / D1 thật).
5. **Có thể chuyển sang bước Firebase Web SDK / Frontend Auth Integration (Slice 1B) chưa?**
   - Về mặt kỹ thuật backend, nền tảng Slice 1A đã sẵn sàng. Sau khi bạn push commit Slice 1A để xác nhận CI Run mới trên GitHub Actions (`ubuntu-latest` & `windows-latest`) và cung cấp/phê duyệt cấu hình Firebase Project (`FIREBASE_PROJECT_ID`, `INITIAL_OWNER_EMAIL`), dự án có thể chuyển ngay sang bước tích hợp Firebase Web SDK ở frontend (Slice 1B).
