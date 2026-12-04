# Báo cáo Hardening Bảo mật Auth Runtime & Hiệu chỉnh Owner Bootstrap — Phase B.1.1 (`PHASE_B1_1_AUTH_RUNTIME_HARDENING_REPORT`)

**Dự án:** TdyQuiz (`https://quiz.tdy.io.vn`)  
**Giai đoạn:** Phase B.1.1 — Auth Runtime Security Hardening & Owner Bootstrap Correction  
**Ngày báo cáo:** `2026-12-04`  
**Baseline đối chiếu:** Commit `4012ab3d228e97be484828732816433246ac2f55` (GitHub Actions Run #9 — `https://github.com/rinaheart/tdyquiz-demo/actions/runs/47332608040` PASS trên `ubuntu-latest` và `windows-latest`)  
**Trạng thái:** Hoàn thành Hardening thực chất trên mã nguồn, kiểm thử tích hợp D1 local (17 kịch bản bảo mật) và đồng bộ tài liệu. Frontend giữ nguyên 100% ở Demo Mode; `ADR-001` giữ nguyên trạng thái `Proposed`.

---

## 1. Executive Summary

Gói công việc **Phase B.1.1** thực hiện rà soát an ninh chuyên sâu và khắc phục triệt để các điểm chưa chặt trong tầng xác thực backend của Slice 1A:

1. **`GET /api/auth/session` Thuần Read-Only 100% (`worker/auth/d1AccountStateReader.ts`):** Loại bỏ toàn bộ thao tác ghi cơ sở dữ liệu (`INSERT`, `UPDATE`, `db.batch`) và loại bỏ lời gọi ngầm `maybeBootstrapInitialOwner` / `ensureInitialOwnerCandidate` khỏi `D1AccountStateReader`. Endpoint `GET /api/auth/session` hiện chỉ thực hiện các câu lệnh `SELECT` tham số hóa qua `.first()`.
2. **Tách Luồng One-Time Owner Bootstrap sang Endpoint Riêng `POST /api/auth/bootstrap-owner` (`worker/auth/ownerBootstrap.ts`, `worker/index.ts`):** Chỉ thực thi khi được gọi chủ đích qua HTTP `POST` kèm Firebase ID Token hợp lệ khớp chính xác `INITIAL_OWNER_EMAIL`.
3. **Bảo vệ Tính Toàn vẹn Định danh (`firebaseUid <-> app_users.id <-> email`):** Chặn mọi race condition và xung đột ánh xạ (Firebase UID đã thuộc user khác, email Owner đã gắn với Firebase UID khác, hai request đồng thời từ cùng UID hoặc hai UID khác nhau, candidate đang ở trạng thái `blocked`), đồng thời bổ sung điều kiện `EXISTS (SELECT 1 FROM user_identities ui WHERE ui.user_id = app_users.id AND ui.firebase_uid = ?4 AND ui.provider_email = ?2 AND ui.email_verified = 1)` ngay trong Statement 1 của batch nâng quyền Owner.
4. **Tuân thủ `Cache-Control: max-age` & Cải tiến Xoay khóa JWKS (`worker/auth/firebaseTokenVerifier.ts`):** Loại bỏ ngưỡng kẹp dưới `minMaxAgeMs = 60s` để không bao giờ cache vượt quá `max-age` của upstream (hỗ trợ đúng `max-age=10`, `max-age=0`, `no-store`); cho phép làm mới JWKS tức thời ở lần xoay khóa đầu tiên sau khi nạp cache để token hợp lệ ký bằng khóa mới không bị từ chối oan, kết hợp `confirmedUnknownKids` và cooldown `30 giây` chống tấn công flood `kid` lạ.
5. **Đồng bộ Tuyệt đối Schema, Clock Tolerance (`30 giây`), HTTP Status Contract và Tài liệu:** Thống nhất tên cột thực tế trong `migrations/0001_auth_core.sql` (`app_users.email`, `user_identities.provider_email`, `user_identities.email_verified CHECK (= 1)`), clock tolerance `30 giây`, và contract HTTP `200` + `status: 'blocked'` cho session inspection.

---

## 2. Baseline Commit & Đối chiếu CI

- **Branch duy nhất:** `main`
- **Baseline Commit:** `4012ab3d228e97be484828732816433246ac2f55`
- **GitHub Actions CI gần nhất:** **Run #9** (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47332608040`) — cả hai runner `ubuntu-latest` và `windows-latest` đều PASS toàn bộ pipeline (`lint`, `d1:migrate:local`, `test`, `build`, `smoke:worker`).

---

## 3. Danh sách Lỗi & Điểm Chưa Chặt Phát hiện từ Slice 1A

| Mã | Thành phần | Vấn đề phát hiện trong Slice 1A | Rủi ro / Hệ quả |
|---|---|---|---|
| **F-01** | `worker/auth/d1AccountStateReader.ts` & `worker/index.ts` | `GET /api/auth/session` truyền `initialOwnerEmail` vào `D1AccountStateReader`, cho phép `findByIdentity()` tự động chèn `user_identities`, gọi `ensureInitialOwnerCandidate()` và gọi `attemptOwnerBootstrap()`. | Vi phạm tính idempotent/read-only của HTTP `GET`; thao tác đọc phiên có side-effect ghi DB và nâng quyền Owner ngầm. |
| **F-02** | `worker/auth/ownerBootstrap.ts` | Chưa có endpoint `POST /api/auth/bootstrap-owner` riêng; `ensureInitialOwnerCandidate` dùng `INSERT ... ON CONFLICT (firebase_uid) DO NOTHING` mà chưa hậu kiểm chặt ánh xạ `(user_id, firebase_uid, email)`, và Statement 1 (`UPDATE app_users`) chưa kiểm tra `EXISTS (SELECT 1 FROM user_identities ...)` ngay trong SQL. | Nếu có 2 Firebase UID khác nhau hoặc pre-provisioned user chưa khớp identity, việc kiểm tra rời rạc có nguy cơ lệch trạng thái. |
| **F-03** | `worker/auth/firebaseTokenVerifier.ts` | `parseCacheControlMaxAgeMs()` kẹp cứng `minMaxAgeMs = 60.000 ms` (`Math.max(bounds.minMaxAgeMs, rawMs)`). | Khi Google trả `max-age=10` hoặc `max-age=0`, Worker vẫn ép cache 60 giây, vi phạm chỉ thị `Cache-Control` của upstream. |
| **F-04** | `worker/auth/firebaseTokenVerifier.ts` | Cooldown xoay khóa so sánh `nowMs - snapshot.fetchedAtMs >= 30s` tính từ cả lần tải cache định kỳ ban đầu, và trả `401` cho mọi `kid` lạ trong cửa sổ 30s đầu tiên. | Nếu Google xoay khóa ngay trong 30 giây đầu sau khi Worker vừa nạp cache lần đầu, token hợp lệ ký bằng khóa mới bị từ chối `401`; chưa phân biệt `kid` đã xác nhận không tồn tại với `kid` chưa thể kiểm tra do đang trong cooldown. |
| **F-05** | Tài liệu & Báo cáo | Một số đoạn mô tả nhắc tới tên cột cũ `email_normalized`, clock skew `60s`, hoặc `403` cho `blocked` tại endpoint session. | Mâu thuẫn giữa tài liệu với `migrations/0001_auth_core.sql` (`app_users.email`, `user_identities.provider_email`), `DEFAULT_CLOCK_TOLERANCE_SECONDS = 30` và `worker/authSession.ts` (`200` + `status: 'blocked'`). |

---

## 4. Các Thay đổi Đã Thực hiện trong Phase B.1.1

1. **`worker/auth/d1AccountStateReader.ts`:**
   - Xóa hoàn toàn các tùy chọn và hàm ghi dữ liệu (`initialOwnerEmail`, `enableOwnerCandidateAutoProvision`, `nowIso`, `idGenerator`, `maybeBootstrapInitialOwner`, `LINK_PREPROVISIONED_IDENTITY_SQL`).
   - Chỉ thực hiện tối đa 2 truy vấn `SELECT` qua `.first()` (`FIND_BY_FIREBASE_UID_SQL`, `CHECK_EMAIL_CONFLICT_SQL` hoặc `FIND_PREPROVISIONED_BY_EMAIL_SQL`).
2. **`worker/auth/ownerBootstrap.ts`:**
   - Bổ sung điều kiện `EXISTS (SELECT 1 FROM user_identities ui WHERE ui.user_id = app_users.id AND ui.provider = 'google.com' AND ui.firebase_uid = ?4 AND ui.provider_email = ?2 AND ui.email_verified = 1)` vào `STATEMENT_1_CONDITIONAL_UPDATE_OWNER_SQL`.
   - Thiết kế lại `ensureInitialOwnerCandidate` với hàm hậu kiểm `verifyStrictIdentityBinding` và phân loại rõ các lý do từ chối: `ready`, `already_bootstrapped`, `email_mismatch`, `account_blocked`, `identity_conflict`, `not_eligible`.
   - Bổ sung hàm điều phối `executeOwnerBootstrap` và HTTP handler `createOwnerBootstrapHandler` cho `POST /api/auth/bootstrap-owner`.
3. **`worker/index.ts`:**
   - Khởi tạo `createD1AccountStateReader(env.DB)` thuần read-only cho `GET /api/auth/session`.
   - Đăng ký route `POST /api/auth/bootstrap-owner` qua `buildRuntimeOwnerBootstrapHandler`.
4. **`worker/auth/firebaseTokenVerifier.ts`:**
   - Loại bỏ `minMaxAgeMs` khỏi `parseCacheControlMaxAgeMs()`; tôn trọng chính xác `max-age` từ upstream (bao gồm `max-age=10`, `max-age=0` và `no-store`).
   - Tách riêng mốc `lastRotationRefreshAtMs` (chỉ tính cho các lần làm mới do gặp `kid` lạ) và tập `confirmedUnknownKids` trên từng snapshot JWKS.

---

## 5. Thiết kế `GET /api/auth/session` Thuần Read-Only

```text
GET /api/auth/session
  │
  ├── 1. Kiểm tra HTTP Method === 'GET' (khác GET -> 405 + Allow: GET)
  ├── 2. Trích xuất & xác minh Firebase ID Token (11 fields/parameters qua 10 checks)
  ├── 3. Chuẩn hóa danh tính: { firebaseUid, normalizedEmail, emailVerified: true, authTime }
  ├── 4. SELECT user_identities LEFT JOIN app_users WHERE ui.firebase_uid = ?1
  │     ├── Nếu có dòng:
  │     │     ├── Kiểm tra toàn vẹn cột & min_valid_auth_time (authTime < min_valid_auth_time -> 401)
  │     │     ├── Nếu user.email !== normalizedEmail -> SELECT kiểm tra xung đột email trên app_users
  │     │     └── Trả 200 JSON { email, status: 'active'|'pending'|'blocked', user } (0 DB writes)
  │     └── Nếu chưa có trong user_identities:
  │           └── SELECT app_users LEFT JOIN user_identities WHERE u.email = ?1
  │                 ├── Không có dòng -> Trả 200 JSON { email, status: 'unregistered', user: null }
  │                 ├── Đã gắn với firebase_uid khác -> Fail-closed 500 (AUTH_PREPROVISIONED_USER_ALREADY_LINKED)
  │                 └── Chưa gắn firebase_uid -> Kiểm tra min_valid_auth_time & trả 200 JSON (0 DB writes)
```

- **Cam kết bất biến:** Không có bất kỳ lệnh `INSERT`, `UPDATE`, `DELETE` hay `db.batch()` nào trong `D1AccountStateReader`. Đã chứng minh bằng cả unit test (`createReadOnlyFakeD1` ném lỗi tức thì nếu `.run()` hoặc `.batch()` được gọi) lẫn integration test trên D1 local (`H1-17`).

---

## 6. Thiết kế Endpoint `POST /api/auth/bootstrap-owner`

- **Route:** `POST /api/auth/bootstrap-owner`
- **Mục đích duy nhất:** Thực hiện khởi tạo Owner đầu tiên một lần duy nhất cho tài khoản có email Google đã xác minh khớp với biến cấu hình server `env.INITIAL_OWNER_EMAIL`.
- **Luồng xử lý 7 bước:**
  1. **Method Guard:** Chỉ chấp nhận `POST` (mọi method khác trả `405 Method Not Allowed` + `Allow: POST` + `Cache-Control: no-store`).
  2. **Bearer Token Verification:** Xác minh Firebase ID Token qua `TokenVerifier` (thiếu/sai token hoặc `email_verified !== true` trả `401 Unauthorized` + `WWW-Authenticate: Bearer`).
  3. **Ignore Client Body/Query:** Bỏ qua hoàn toàn mọi `userId`, `targetUserId`, `email`, `role` do client gửi trong query string, custom headers hoặc JSON body.
  4. **Owner Email Match Guard:** Đối chiếu `normalizedIdentity.normalizedEmail === normalizeEmail(env.INITIAL_OWNER_EMAIL)`. Nếu không khớp, trả ngay HTTP `409` `{ "ok": false, "status": "email_mismatch" }` mà không chạm vào DB.
  5. **Identity Integrity & Candidate Provisioning (`ensureInitialOwnerCandidate`):** Kiểm tra xung đột UID/email, kiểm tra trạng thái `blocked`, kiểm tra `min_valid_auth_time`, kiểm tra hệ thống đã bootstrap chưa; tạo mới candidate (`system_role = 'student'`, `account_status = 'pending'`) hoặc liên kết an toàn candidate đã có kèm bước hậu kiểm `verifyStrictIdentityBinding`.
  6. **Atomic 3-Statement Owner Bootstrap Batch (`attemptOwnerBootstrap`):** Thực thi `db.batch([stmt1, stmt2, stmt3])` trong một transaction D1.
  7. **Response:** Trả HTTP `200` `{ "ok": true, "status": "bootstrapped" }` nếu cả 3 câu lệnh đều biến đổi đúng 1 dòng (`uLen === 1 && mLen === 1 && aLen === 1`); hoặc trả HTTP `409` `{ "ok": false, "status": "<reason>" }` cho các trường hợp no-op.

---

## 7. Chiến lược Bảo vệ Toàn vẹn Định danh (Identity Integrity Strategy)

| Trường hợp (Case) | Tình huống kiểm tra | Cơ chế bảo vệ trong SQL & Code | Kết quả trả về |
|---|---|---|---|
| **Case 1: Firebase UID đã thuộc user khác** | Token có `email === INITIAL_OWNER_EMAIL` nhưng `firebaseUid` đã gắn với một `app_users` khác trong `user_identities`. | Tra cứu `user_identities WHERE firebase_uid = ?1`; phát hiện `user_email !== configuredOwnerEmail`. | HTTP `409` `{"ok":false,"status":"identity_conflict"}` (0 dòng DB thay đổi). |
| **Case 2: Email Owner đã liên kết với Firebase UID khác** | Bản ghi `app_users` của `INITIAL_OWNER_EMAIL` đã có dòng `user_identities` với `existing_firebase_uid !== identity.firebaseUid`. | Kiểm tra `existing_firebase_uid !== firebaseUid` + ràng buộc `UQ_user_identities_user_provider UNIQUE (user_id, provider)` + hậu kiểm `verifyStrictIdentityBinding`. | HTTP `409` `{"ok":false,"status":"identity_conflict"}` (không ghi đè mapping). |
| **Case 3: Hai request bootstrap đồng thời (cùng Firebase UID)** | Chủ sở hữu gửi 2 request `POST /api/auth/bootstrap-owner` song song từ cùng tài khoản khi DB sạch. | Batch tạo candidate có `WHERE NOT EXISTS (...)`; batch bootstrap có `WHERE NOT EXISTS (owner) AND NOT EXISTS (marker)` kèm `changes() = 1`. | 1 request trả HTTP `200` `bootstrapped`, 1 request trả HTTP `409` `already_bootstrapped`. Đúng 1 Owner, 1 identity, 1 marker, 1 audit log. |
| **Case 4: Hai Firebase UID khác nhau cùng xác thực một email đồng thời** | Hai request đồng thời với `uid-A` và `uid-B` cùng mang `email === INITIAL_OWNER_EMAIL`. | Ràng buộc `UNIQUE (email)` trên `app_users`, `UNIQUE (user_id, provider)` trên `user_identities`, hậu kiểm `verifyStrictIdentityBinding` và mệnh đề `EXISTS (SELECT 1 FROM user_identities WHERE ui.firebase_uid = ?4 ...)` trong Statement 1. | Request thắng trả HTTP `200` `bootstrapped`; request thua bị chặn với HTTP `409` `identity_conflict`. |
| **Case 5: Candidate đã tồn tại và đang `blocked`** | Bản ghi `app_users` của `INITIAL_OWNER_EMAIL` có `account_status = 'blocked'`. | Chặn ngay tại `ensureInitialOwnerCandidate` (không gắn `user_identities`) và chặn tại Statement 1 (`account_status IN ('pending', 'active')`). | HTTP `409` `{"ok":false,"status":"account_blocked"}` (giữ nguyên `blocked`). |

---

## 8. Chiến lược JWKS Cache & Key Rotation (`worker/auth/firebaseTokenVerifier.ts`)

1. **Tôn trọng `Cache-Control: max-age` của Upstream:**
   - **Không đặt minimum TTL lớn hơn upstream:** Nếu Google trả `max-age=3600` → cache `3.600s`; `max-age=300` → cache `300s`; `max-age=60` → cache `60s`; `max-age=10` → cache đúng `10s`.
   - **`max-age=0` hoặc `no-store`:** `parseCacheControlMaxAgeMs()` trả `0`; verifier dùng JWKS vừa tải cho request hiện tại và đặt `cachedSnapshot = null` để không lưu cache cho request sau.
   - **Giới hạn trần cục bộ (`maxMaxAgeMs = 6 giờ`):** Ngăn trường hợp header異常 lớn giữ cache quá 6 giờ trong một isolate.
   - **Fallback TTL (`defaultMaxAgeMs = 10 phút`):** Chỉ áp dụng khi response không có header `Cache-Control` hoặc directive `max-age` bị lỗi cú pháp (`max-age=abc`, `max-age=-10`, v.v.).
   - **Không cache lỗi:** Mọi lỗi timeout, network, HTTP `!= 200`, JSON hỏng hoặc mảng `keys` rỗng đều ném `TokenVerifierInfrastructureError` trước khi cập nhật `cachedSnapshot`.
2. **Key Rotation Thông minh & Chống Flood `kid` Lạ:**
   - Tách biệt lần tải cache định kỳ (`reason = 'cache-miss'`) với lần làm mới do xoay khóa (`reason = 'rotation'`, ghi nhận vào `lastRotationRefreshAtMs`).
   - Khi cache còn hạn mà gặp `kid` chưa có trong `knownKids`:
     - Nếu `kid` đã nằm trong `snapshot.confirmedUnknownKids` (đã được kiểm tra trên bản JWKS mới nhất và xác nhận không tồn tại) → ném ngay `InvalidTokenError` (`401`) với **0 request mạng**.
     - Nếu chưa có lần làm mới xoay khóa nào trong vòng `cooldownDurationMs` (`30 giây`) (ví dụ Google vừa xoay khóa ngay sau khi Worker mới khởi động) hoặc đang có `inFlightFetch` → thực hiện **đúng 1 lần single-flight refresh** tới Google JWKS. Nếu khóa mới có mặt, xác minh thành công ngay lập tức; nếu vẫn không có, ghi `kid` vào `confirmedUnknownKids` và ném `InvalidTokenError` (`401`).
     - Nếu đã có một lần làm mới xoay khóa trong vòng `< 30 giây` trước đó và một request khác lại gửi thêm một `kid` lạ mới chưa được xác minh → từ chối gọi mạng và ném `TokenVerifierInfrastructureError` (`500` — chưa thể xác minh khóa do đang trong thời gian cooldown xoay khóa), vừa chặn đứng DoS flood vừa không báo sai lỗi `401` cho khóa chưa được kiểm tra.

---

## 9. Ma trận Kiểm tra JWT (11 Fields/Parameters qua 10 Validation Checks)

- **Clock Tolerance thống nhất:** `DEFAULT_CLOCK_TOLERANCE_SECONDS = 30`, `MAX_CLOCK_TOLERANCE_SECONDS = 30` (`30 giây`), áp dụng đồng nhất cho cả `exp`, `iat` và `auth_time`.
- **Phân loại chính xác 11 fields/parameters:**
  - **2 JOSE Header Parameters:** `alg`, `kid`.
  - **8 Top-Level JWT Payload Claims:** `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified`.
  - **1 Nested Field:** `firebase.sign_in_provider` (nằm trong top-level claim `firebase`).

| Check # | Nhóm | Tên Field / Parameter | Điều kiện bắt buộc | Khi thất bại |
|---|---|---|---|---|
| **1** | JOSE Header (1/2) | `alg` | `=== 'RS256'` | `InvalidTokenError` (`401`) |
| **2** | JOSE Header (2/2) | `kid` | Chuỗi khác rỗng, đã trim, khớp khóa trong Google Secure Token JWKS | `InvalidTokenError` (`401`) |
| **3** | Top-Level Claim (1/8) | `iss` | `=== 'https://securetoken.google.com/' + FIREBASE_PROJECT_ID` | `InvalidTokenError` (`401`) |
| **4** | Top-Level Claim (2/8) | `aud` | Chuỗi `=== FIREBASE_PROJECT_ID` | `InvalidTokenError` (`401`) |
| **5** | Top-Level Claim (3/8) | `exp` | Số nguyên, `exp > nowSeconds - 30` | `InvalidTokenError` (`401`, `'expired'`) |
| **6** | Top-Level Claim (4/8) | `iat` | Số nguyên dương, `iat <= nowSeconds + 30` | `InvalidTokenError` (`401`) |
| **7** | Top-Level Claim (5/8) | `auth_time` | Số nguyên dương, `auth_time <= nowSeconds + 30` và `auth_time <= iat + 30` | `InvalidTokenError` (`401`) |
| **8** | Top-Level Claim (6/8) | `sub` | Chuỗi khác rỗng, đã trim, độ dài `1..128` | `InvalidTokenError` (`401`) |
| **9** | Top-Level Claims (7–8/8) | `email` & `email_verified` | `email_verified === true` VÀ `isValidEmail(normalizeEmail(email))` | `InvalidTokenError` (`401`) |
| **10** | Nested Field (1/1) | `firebase.sign_in_provider` | `payload.firebase.sign_in_provider === 'google.com'` | `InvalidTokenError` (`401`, `'invalid-provider'`) |

---

## 10. Hợp đồng HTTP Status (`GET /api/auth/session` & `POST /api/auth/bootstrap-owner`)

### 10.1. `GET /api/auth/session` (Chọn Lựa chọn A — `200 OK` + `status` trong JSON)
Lý do chọn **Lựa chọn A**: Endpoint `/api/auth/session` là endpoint đọc trạng thái phiên/tài khoản (session inspection) để ứng dụng SPA biết người dùng đã đăng nhập Firebase đang ở trạng thái `active`, `pending`, `blocked` hay `unregistered` và điều hướng tới màn hình tương ứng (`/student`, `/teacher`, hoặc màn hình thông báo chờ duyệt / tài khoản bị khóa tại `/pending`). Các endpoint thực thi nghiệp vụ yêu cầu quyền `active` ở các Slice sau mới trả `403 Forbidden`.

| Tình huống | HTTP Status | Headers bắt buộc | Body JSON |
|---|---:|---|---|
| Thiếu/sai Bearer token, token hết hạn, sai chữ ký/claims, `auth_time < min_valid_auth_time` | `401` | `Cache-Control: no-store`, `WWW-Authenticate: Bearer` | `{"error":"Unauthorized"}` |
| Tài khoản chưa đăng ký trong hệ thống | `200` | `Cache-Control: no-store` | `{"email":"...","status":"unregistered","user":null}` |
| Tài khoản đang chờ duyệt (`pending`) | `200` | `Cache-Control: no-store` | `{"email":"...","status":"pending","user":{...}}` |
| Tài khoản đang bị khóa (`blocked`) | `200` | `Cache-Control: no-store` | `{"email":"...","status":"blocked","user":{...}}` |
| Tài khoản đang hoạt động (`active`) | `200` | `Cache-Control: no-store` | `{"email":"...","status":"active","user":{...}}` |
| Method khác `GET` (`HEAD`, `POST`, `OPTIONS`, ...) | `405` | `Cache-Control: no-store`, `Allow: GET` | `{"error":"Method Not Allowed"}` |
| Lỗi D1, dữ liệu DB không toàn vẹn hoặc lỗi hạ tầng JWKS | `500` | `Cache-Control: no-store` | `{"error":"Internal Server Error"}` |

### 10.2. `POST /api/auth/bootstrap-owner`

| Tình huống | HTTP Status | Headers bắt buộc | Body JSON |
|---|---:|---|---|
| Bootstrap Owner đầu tiên thành công | `200` | `Cache-Control: no-store` | `{"ok":true,"status":"bootstrapped"}` |
| Hệ thống đã có Owner hoặc đã có marker `'owner_bootstrapped'` | `409` | `Cache-Control: no-store` | `{"ok":false,"status":"already_bootstrapped"}` |
| Email trong token không khớp `INITIAL_OWNER_EMAIL` | `409` | `Cache-Control: no-store` | `{"ok":false,"status":"email_mismatch"}` |
| Tài khoản ứng viên đang có `account_status = 'blocked'` | `409` | `Cache-Control: no-store` | `{"ok":false,"status":"account_blocked"}` |
| Xung đột ánh xạ `firebase_uid` hoặc `email` giữa `user_identities` và `app_users` | `409` | `Cache-Control: no-store` | `{"ok":false,"status":"identity_conflict"}` |
| Chưa cấu hình `INITIAL_OWNER_EMAIL` hoặc không đủ điều kiện | `409` | `Cache-Control: no-store` | `{"ok":false,"status":"not_eligible"}` |
| Thiếu/sai Bearer token, `email_verified !== true`, `auth_time < min_valid_auth_time` | `401` | `Cache-Control: no-store`, `WWW-Authenticate: Bearer` | `{"error":"Unauthorized"}` |
| Method khác `POST` (`GET`, `HEAD`, `PUT`, `DELETE`, `PATCH`, `OPTIONS`) | `405` | `Cache-Control: no-store`, `Allow: POST` | `{"error":"Method Not Allowed"}` |
| Lỗi D1, thiếu `FIREBASE_PROJECT_ID` / `DB` hoặc lỗi hạ tầng JWKS | `500` | `Cache-Control: no-store` | `{"error":"Internal Server Error"}` |

---

## 11. Tính Nhất quán của Database Schema (`migrations/0001_auth_core.sql`)

Migration `migrations/0001_auth_core.sql` không cần thay đổi và đã đồng bộ 100% giữa SQL, TypeScript code, tests và tài liệu:
1. **`app_users.email`**: Lưu địa chỉ email đã chuẩn hóa (`CHECK (length(trim(email)) > 0 AND email = lower(trim(email)))`, `UNIQUE`). Không dùng tên cột `email_normalized`.
2. **`user_identities.provider_email`**: Lưu địa chỉ email đã xác minh từ Firebase ID Token ở dạng chuẩn hóa (`CHECK (length(trim(provider_email)) > 0 AND provider_email = lower(trim(provider_email)))`).
3. **`user_identities.email_verified`**: Lưu kiểu `INTEGER NOT NULL CHECK (email_verified = 1)`.
4. **`system_settings`**: Lưu marker `key = 'owner_bootstrapped'` với `value_json` được kiểm tra bởi trigger `trg_system_settings_owner_bootstrap_guard` và khóa bất biến bởi 2 triggers `trg_system_settings_no_update_bootstrap_marker` & `trg_system_settings_no_delete_bootstrap_marker`.
5. **`audit_logs`**: Được bảo vệ append-only bởi 2 triggers `trg_audit_logs_no_update` & `trg_audit_logs_no_delete`.
6. **Phạm vi bảng:** 4 bảng auth core + 5 triggers đã triển khai; 16 bảng nghiệp vụ còn lại (trong tổng số 20 bảng) thuộc phạm vi Slices 2–9.

---

## 12. Kết quả Unit Tests (`tests/unit/*.test.ts`)

- `tests/unit/firebaseTokenVerifier.test.ts`: Kiểm chứng đầy đủ `parseCacheControlMaxAgeMs` (`max-age=3600`, `300`, `60`, `10`, `0`, `no-store`, thiếu header, header lỗi, vượt trần `6h`), runtime cache expiry với `max-age=10` và `max-age=0`, single-flight deduplication khi cache hết hạn và khi gặp `kid` lạ đồng thời, xoay khóa thành công ngay ở `t = +5s` không bị lỗi `401` giả, cooldown 30s chặn flood `kid` lạ, và phân loại lỗi `401` vs `500`.
- `tests/unit/d1AccountStateReader.test.ts`: Kiểm chứng `D1AccountStateReader` bằng `createReadOnlyFakeD1` (ném lỗi nếu gọi `.run()` hoặc `.batch()`), chứng minh reader chỉ chạy `SELECT` tham số hóa.
- `tests/unit/authSession.test.ts` & `tests/unit/workerApi.test.ts`: Kiểm chứng đầy đủ contract HTTP của `/api/auth/session` (`GET` only) và `/api/auth/bootstrap-owner` (`POST` only).

---

## 13. Kết quả 17 Kịch bản Kiểm thử Tích hợp trên D1 Local (`tests/unit/d1AuthIntegration.test.ts`)

Toàn bộ **17 kịch bản bắt buộc (H1-01 → H1-17)** đều chạy trực tiếp trên engine Cloudflare D1 local (Miniflare D1 áp dụng `migrations/0001_auth_core.sql`) và kiểm tra số dòng thực tế của cả 4 bảng (`app_users`, `user_identities`, `system_settings`, `audit_logs`):

1. **H1-01 (First valid bootstrap):** Từ DB sạch, `POST /api/auth/bootstrap-owner` tạo candidate `student/pending`, liên kết `user_identities` và nâng lên `owner/active` (`200 bootstrapped`; `app_users=1, user_identities=1, system_settings=1, audit_logs=1, owners=1`).
2. **H1-02 (Wrong email):** Email không khớp `INITIAL_OWNER_EMAIL` → `409 email_mismatch` (`0` dòng trên cả 4 bảng).
3. **H1-03 (Unverified email):** `email_verified = false` → `401` tại HTTP endpoint và `not_eligible` tại service (`0` dòng trên cả 4 bảng).
4. **H1-04 (Firebase UID already linked to another user):** `firebaseUid` đã gắn với `student1@campus.edu.vn` → `409 identity_conflict` (không thay đổi bất kỳ bảng nào).
5. **H1-05 (Owner email already linked to another Firebase UID):** Bản ghi `app_users` của Owner email đã gắn với `uid-legit-owner`, request dùng `uid-impostor` → `409 identity_conflict`.
6. **H1-06 (Existing Owner):** Đã có một Owner trong `app_users` → `409 already_bootstrapped`.
7. **H1-07 (Existing marker):** Marker `'owner_bootstrapped'` đã tồn tại → `409 already_bootstrapped`.
8. **H1-08 (Target blocked):** Candidate có `account_status = 'blocked'` → `409 account_blocked` (giữ nguyên `blocked`, `user_identities=0, system_settings=0, audit_logs=0`).
9. **H1-09 (Target pending):** Candidate `student/pending` tạo sẵn được liên kết `user_identities` và nâng lên `owner/active` (`200 bootstrapped`).
10. **H1-10 (Target active):** Candidate `teacher/active` tạo sẵn được liên kết `user_identities` và nâng lên `owner/active` (`200 bootstrapped`).
11. **H1-11 (Concurrent same Firebase UID):** Hai request song song cùng UID trên DB sạch → 1 request `200 bootstrapped`, 1 request `409 already_bootstrapped` (`app_users=1, user_identities=1, system_settings=1, audit_logs=1, owners=1`).
12. **H1-12 (Concurrent different Firebase UID):** Hai request song song khác UID (`uid-diff-A` và `uid-diff-B`) cùng email Owner trên DB sạch → 1 request `200 bootstrapped`, 1 request `409 identity_conflict` (`app_users=1, user_identities=1, system_settings=1, audit_logs=1, owners=1`).
13. **H1-13 (Zero-row update):** Gọi `attemptOwnerBootstrap` khi target không tồn tại, chưa có `user_identities` hoặc đang `blocked` → cập nhật `0` dòng, `system_settings=0, audit_logs=0`.
14. **H1-14 (Marker trigger protection):** Triggers chặn chèn marker sai điều kiện, chặn `UPDATE` và chặn `DELETE` marker `'owner_bootstrapped'`.
15. **H1-15 (Audit append-only):** Triggers chặn `UPDATE` và `DELETE` trên `audit_logs`.
16. **H1-16 (No re-bootstrap after demotion):** Sau khi bootstrap, hạ quyền Owner xuống `'teacher'` rồi gọi lại `POST /api/auth/bootstrap-owner` → trả `409 already_bootstrapped`, tài khoản giữ nguyên role `'teacher'`.
17. **H1-17 (`GET /api/auth/session` has no write side effect):** Gọi `GET /api/auth/session` với token `INITIAL_OWNER_EMAIL` trên cả DB sạch và DB có candidate tạo sẵn → số dòng của cả 4 bảng trước và sau request hoàn toàn không đổi (`0` writes).

---

## 14. Kết quả Kiểm tra Local & CI

- `bun run lint`: **PASS** (0 lỗi TypeScript).
- `bun run d1:migrate:local`: **PASS** (14 commands applied).
- `bun run test`: **PASS** (toàn bộ unit tests + D1 local integration tests).
- `bun run build`: **PASS** (`dist/` built).
- `bun run smoke:worker`: **PASS** (`GET /api/health` 200, `HEAD /api/health` 200, `GET /api/auth/session` 401, `POST /api/auth/session` 405, `POST /api/auth/bootstrap-owner` 401, `GET /api/auth/bootstrap-owner` 405, navigate `/api/*` 404 JSON, `/login` + JS/CSS 200, process cleanup `{ stopped: true, verified: true }`).
- **GitHub Actions CI:** Run #9 (`47332608040`) đã PASS cho baseline `4012ab3d228e97be484828732816433246ac2f55`; lượt chạy CI cho commit Phase B.1.1 sẽ tự động kích hoạt khi người dùng push lên `main`.

---

## 15. Giới hạn Bảo mật Còn lại

1. **Xác minh JWT Stateless qua Google Public JWKS:** Không gọi Firebase Admin Revocation API trực tuyến trên mỗi request; việc thu hồi quyền tức thời được thực thi tại D1 thông qua `app_users.account_status = 'blocked'` và `app_users.min_valid_auth_time` (`auth_time < min_valid_auth_time` → `401`).
2. **Liên kết `user_identities` cho Sinh viên/Giảng viên thông thường:** Vì `GET /api/auth/session` đã chuyển sang thuần read-only, việc ghi liên kết `user_identities` lần đầu cho tài khoản Sinh viên/Giảng viên trong `email_allowlist` sẽ được thực hiện ở endpoint đồng bộ/đăng ký phiên trong Slice 1B / Slice 2 (trong khi Owner đầu tiên đã có `POST /api/auth/bootstrap-owner`).

---

## 16. Cấu hình Runtime Còn Thiếu (Do Người dùng Cung cấp khi Triển khai)

1. `FIREBASE_PROJECT_ID`: ID dự án Firebase Authentication thật (cấu hình trong `.dev.vars` khi thử token thật ở local hoặc Cloudflare Worker Variables khi deploy).
2. `INITIAL_OWNER_EMAIL`: Email Google đã xác minh của Owner đầu tiên (`DEC-01`).
3. Production D1 `database_id`: Thay cho UUID giữ chỗ `00000000-0000-0000-0000-000000000000` trong `wrangler.jsonc` khi khởi tạo D1 remote.

---

## 17. Danh sách Tệp Thêm mới & Sửa đổi trong Phase B.1.1

### Tệp thêm mới (1 tệp):
1. `docs/PHASE_B1_1_AUTH_RUNTIME_HARDENING_REPORT.md` — Báo cáo hardening kỹ thuật và nghiệm thu Phase B.1.1.

### Tệp sửa đổi (13 tệp):
1. `worker/auth/d1AccountStateReader.ts` — Refactor thành read-only adapter thuần túy (`SELECT` only).
2. `worker/auth/ownerBootstrap.ts` — Bổ sung `executeOwnerBootstrap`, `createOwnerBootstrapHandler` (`POST /api/auth/bootstrap-owner`), kiểm tra `EXISTS (SELECT 1 FROM user_identities ...)` trong Statement 1 và hậu kiểm `verifyStrictIdentityBinding`.
3. `worker/auth/firebaseTokenVerifier.ts` — Sửa `parseCacheControlMaxAgeMs` tôn trọng tuyệt đối `max-age` của upstream và cải tiến logic xoay khóa JWKS + cooldown.
4. `worker/index.ts` — Gỡ `initialOwnerEmail` khỏi `createD1AccountStateReader` và đăng ký route `POST /api/auth/bootstrap-owner`.
5. `tests/unit/d1AccountStateReader.test.ts` — Kiểm chứng read-only nghiêm ngặt bằng `createReadOnlyFakeD1`.
6. `tests/unit/firebaseTokenVerifier.test.ts` — Bổ sung đầy đủ các bài test `Cache-Control` (`3600`, `300`, `60`, `10`, `0`, `no-store`, malformed) và key rotation.
7. `tests/unit/d1AuthIntegration.test.ts` — Triển khai đủ 17 kịch bản kiểm thử tích hợp trên D1 local (`H1-01` → `H1-17`).
8. `tests/unit/workerApi.test.ts` — Bổ sung kiểm thử route `/api/auth/bootstrap-owner`.
9. `tests/smoke/workerSmoke.ts` — Bổ sung smoke test live HTTP cho `POST` và `GET /api/auth/bootstrap-owner`.
10. `README.md` — Cập nhật mô tả route `GET /api/auth/session` (read-only) và `POST /api/auth/bootstrap-owner`.
11. `docs/DATA_MODEL_PROPOSAL.md` — Đồng bộ mô tả luồng `POST /api/auth/bootstrap-owner` và Statement 1 có kiểm tra `user_identities`.
12. `docs/PRODUCTION_SECURITY_MODEL.md` — Đồng bộ thiết kế JWKS TTL, clock tolerance `30s`, `GET /api/auth/session` read-only và `POST /api/auth/bootstrap-owner`.
13. `docs/PRODUCTION_REQUIREMENTS.md`, `docs/PRODUCTION_ROADMAP.md`, `docs/SLICE_1A_AUTH_RUNTIME_REPORT.md` — Đồng bộ tham chiếu sang Phase B.1.1 để không còn mâu thuẫn lịch sử.

---

## 18. Ma trận Đánh giá Tiêu chí Nghiệm thu (`B11-01` → `B11-18`)

| ID | Điều kiện | Trạng thái | Bằng chứng xác minh |
|---|---|---|---|
| **B11-01** | GET session read-only: Không phát sinh bất kỳ DB write nào | **PASS** | `worker/auth/d1AccountStateReader.ts`, `tests/unit/d1AccountStateReader.test.ts`, `H1-17` trong `tests/unit/d1AuthIntegration.test.ts`. |
| **B11-02** | Owner Bootstrap riêng: Không còn bootstrap trong GET | **PASS** | Đã gỡ khỏi `d1AccountStateReader.ts`; tách sang `POST /api/auth/bootstrap-owner` trong `worker/index.ts`. |
| **B11-03** | Bootstrap authentication: Chỉ Firebase token hợp lệ được phép | **PASS** | `createOwnerBootstrapHandler` xác minh Bearer token qua `TokenVerifier`; kiểm chứng tại `H1-03`, `workerApi.test.ts`, `workerSmoke.ts`. |
| **B11-04** | Owner email guard: Khớp chính xác `INITIAL_OWNER_EMAIL` | **PASS** | Kiểm chứng tại `H1-01` và `H1-02` (`409 email_mismatch`). |
| **B11-05** | Identity integrity: Không thể bootstrap bằng UID đã thuộc user khác | **PASS** | Kiểm chứng tại `H1-04`, `H1-05` và `H1-12` (`409 identity_conflict`). |
| **B11-06** | Candidate provisioning: Candidate luôn bắt đầu `student/pending` | **PASS** | `ensureInitialOwnerCandidate` chèn `SELECT ?1, ?2, ?3, 'student', 'pending'`; Statement 1 nâng quyền có điều kiện. |
| **B11-07** | Concurrent bootstrap: Chỉ một Owner, marker và audit log | **PASS** | Kiểm chứng trên D1 local tại `H1-11` (cùng UID) và `H1-12` (khác UID). |
| **B11-08** | No re-bootstrap: Marker bảo vệ bất biến | **PASS** | Kiểm chứng tại `H1-07`, `H1-14`, `H1-16` (sau khi hạ quyền xuống `teacher` không thể re-bootstrap). |
| **B11-09** | JWKS Cache-Control: Không cache vượt quá upstream `max-age` | **PASS** | `parseCacheControlMaxAgeMs` tôn trọng `max-age=10`, `max-age=0`, `no-store`; kiểm chứng trong `firebaseTokenVerifier.test.ts`. |
| **B11-10** | Key rotation: Có refresh và chống flood hợp lý | **PASS** | Làm mới single-flight ngay cho lần xoay khóa hợp lệ đầu tiên, nhớ `confirmedUnknownKids` và giới hạn cooldown 30s (`firebaseTokenVerifier.test.ts`). |
| **B11-11** | JWT clock tolerance: Source và documentation thống nhất | **PASS** | Thống nhất `30 giây` (`DEFAULT_CLOCK_TOLERANCE_SECONDS = 30`) cho `exp`, `iat`, `auth_time` trong code và toàn bộ tài liệu. |
| **B11-12** | Auth Session status: HTTP contract nhất quán | **PASS** | Giữ Option A (`200 OK` + `status: 'active'|'pending'|'blocked'|'unregistered'`), `401` khi token lỗi/stale, `405` khi sai method, `500` khi lỗi hạ tầng. |
| **B11-13** | Schema consistency: Migration, code, tests, docs khớp | **PASS** | Thống nhất `app_users.email`, `user_identities.provider_email`, `user_identities.email_verified = 1`, 4 bảng + 5 triggers. |
| **B11-14** | Security tests: Đủ regression tests bắt buộc | **PASS** | Đủ 17 kịch bản D1 integration (`H1-01..17`) + JWKS cache/rotation tests + HTTP contract tests. |
| **B11-15** | D1 integration: Kiểm thử trên D1 local thật | **PASS** | Chạy trực tiếp trên Miniflare Cloudflare D1 engine với `migrations/0001_auth_core.sql`. |
| **B11-16** | CI: Ubuntu + Windows PASS | **PASS (Run #9 baseline & Linux local) / PENDING (Push B.1.1)** | Run #9 đã PASS trên cả Ubuntu & Windows; commit B.1.1 đã PASS toàn bộ bước CI trên local và sẵn sàng để người dùng push. |
| **B11-17** | Demo compatibility: Frontend không bị thay đổi | **PASS** | Không có bất kỳ thay đổi nào trong `src/**`. |
| **B11-18** | Documentation: Báo cáo đúng thực tế | **PASS** | Toàn bộ báo cáo và tài liệu phản ánh chính xác mã nguồn và kết quả kiểm thử. |
