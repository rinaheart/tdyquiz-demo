# Báo cáo Hardening Bảo mật Auth Runtime & Hiệu chỉnh Owner Bootstrap — Phase B.1.1 (`PHASE_B1_1_AUTH_RUNTIME_HARDENING_REPORT`)

**Dự án:** TdyQuiz (`https://quiz.tdy.io.vn`)  
**Giai đoạn:** Phase B.1.1 — Auth Runtime Security Hardening & Owner Bootstrap Correction (Đã đồng bộ bổ sung tại Phase B.1.1.1)  
**Ngày báo cáo:** `2026-12-04`  
**Baseline trước Phase B.1.1 (Slice 1A):** Commit `4012ab3d228e97be484828732816433246ac2f55` (GitHub Actions **Run #9** — `https://github.com/rinaheart/tdyquiz-demo/actions/runs/47332608040` PASS trên `ubuntu-latest` và `windows-latest`)  
**Commit Phase B.1.1 trên GitHub `main`:** Commit `48d26eb3e8f59721421c87f1eb531d108c42f03a` (GitHub Actions **Run #10** — `https://github.com/rinaheart/tdyquiz-demo/actions/runs/47337797634` PASS trên cả `ubuntu-latest` và `windows-latest`)  
**Trạng thái:** Hoàn thành Hardening thực chất trên mã nguồn, kiểm thử tích hợp trên **Cloudflare D1 local** (17 kịch bản bảo mật `H1-01` → `H1-17` trong 10 test runner blocks của `tests/unit/d1AuthIntegration.test.ts`), xác minh CI đa nền tảng trên GitHub Actions Run #10, và hoàn thiện tính nhất quán trong Phase B.1.1.1 (`docs/PHASE_B1_1_1_CONSISTENCY_FIX_REPORT.md`). Frontend giữ nguyên 100% ở Demo Mode; Remote D1, Production deployment và Firebase project thật **chưa triển khai (`PENDING`)**; `ADR-001` giữ nguyên trạng thái `Proposed`.

---

## 1. Executive Summary

Gói công việc **Phase B.1.1** (cùng vòng tinh chỉnh tính nhất quán **Phase B.1.1.1**) thực hiện rà soát an ninh chuyên sâu và khắc phục triệt để các điểm chưa chặt trong tầng xác thực backend của Slice 1A:

1. **`GET /api/auth/session` Thuần Read-Only 100% (`worker/auth/d1AccountStateReader.ts`):** Loại bỏ toàn bộ thao tác ghi cơ sở dữ liệu (`INSERT`, `UPDATE`, `db.batch`) và loại bỏ lời gọi ngầm `maybeBootstrapInitialOwner` / `ensureInitialOwnerCandidate` khỏi `D1AccountStateReader`. Endpoint `GET /api/auth/session` hiện chỉ thực hiện các câu lệnh `SELECT` tham số hóa qua `.first()`.
2. **Tách Luồng One-Time Owner Bootstrap sang Endpoint Riêng `POST /api/auth/bootstrap-owner` (`worker/auth/ownerBootstrap.ts`, `worker/index.ts`):** Chỉ thực thi khi được gọi chủ đích qua HTTP `POST` kèm Firebase ID Token hợp lệ khớp chính xác `INITIAL_OWNER_EMAIL`.
3. **Bảo vệ Tính Toàn vẹn Định danh (`firebaseUid <-> app_users.id <-> email`):** Chặn mọi race condition và xung đột ánh xạ (Firebase UID đã thuộc user khác, email Owner đã gắn với Firebase UID khác, hai request đồng thời từ cùng UID hoặc hai UID khác nhau, candidate đang ở trạng thái `blocked`), đồng thời bổ sung điều kiện `EXISTS (SELECT 1 FROM user_identities ui WHERE ui.user_id = app_users.id AND ui.firebase_uid = ?4 AND ui.provider_email = ?2 AND ui.email_verified = 1)` ngay trong Statement 1 của batch nâng quyền Owner.
4. **Tuân thủ `Cache-Control: max-age` / `no-cache` / `no-store` & Cải tiến Xoay khóa JWKS (`worker/auth/firebaseTokenVerifier.ts`):** Loại bỏ ngưỡng kẹp dưới `minMaxAgeMs = 60s` để không bao giờ cache vượt quá `max-age` của upstream (hỗ trợ đúng `max-age=10`, `max-age=0`, `no-store`, và xử lý `no-cache` không phân biệt hoa/thường thành TTL `0` trong Phase B.1.1.1); cho phép làm mới JWKS tức thời ở lần xoay khóa đầu tiên sau khi nạp cache (kể cả khi `kid` mới đến trong lúc `cache-miss` ban đầu đang bay trên mạng) để token hợp lệ ký bằng khóa mới không bị từ chối oan, kết hợp `confirmedUnknownKids` và cooldown `30 giây` chống tấn công flood `kid` lạ.
5. **Đồng bộ Tuyệt đối Schema, Clock Tolerance (`30 giây`), HTTP Status Contract và Tài liệu:** Thống nhất tên cột thực tế trong `migrations/0001_auth_core.sql` (`app_users.email`, `user_identities.provider_email`, `user_identities.email_verified CHECK (= 1)`), clock tolerance `30 giây`, và contract HTTP `200` + `{"email":"...","status":"blocked","user":null}` (Option B — ẩn thông tin profile nội bộ cho tài khoản bị khóa) tại `GET /api/auth/session`.

---

## 2. Baseline Commit & Đối chiếu GitHub Actions CI

- **Branch duy nhất:** `main`
- **Baseline Commit của Slice 1A (trước Phase B.1.1):** `4012ab3d228e97be484828732816433246ac2f55` — **GitHub Actions Run #9** (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47332608040`) đạt **PASS** trên `ubuntu-latest` và `windows-latest`.
- **Commit của Phase B.1.1 trên GitHub `main`:** `48d26eb3e8f59721421c87f1eb531d108c42f03a` — **GitHub Actions Run #10** (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47337797634`) đạt **PASS** trên cả hai runner `ubuntu-latest` và `windows-latest`:
  - TypeScript check (`bun run lint`): **PASS**
  - Local D1 migration (`bun run d1:migrate:local`): **PASS**
  - Unit + Local D1 integration tests (`bun run test`): **PASS**
  - Production build (`bun run build`): **PASS**
  - Worker local smoke test (`bun run smoke:worker`): **PASS**

---

## 3. Danh sách Lỗi & Điểm Chưa Chặt Phát hiện từ Slice 1A

| Mã | Thành phần | Vấn đề phát hiện trong Slice 1A | Rủi ro / Hệ quả |
|---|---|---|---|
| **F-01** | `worker/auth/d1AccountStateReader.ts` & `worker/index.ts` | `GET /api/auth/session` truyền `initialOwnerEmail` vào `D1AccountStateReader`, cho phép `findByIdentity()` tự động chèn `user_identities`, gọi `ensureInitialOwnerCandidate()` và gọi `attemptOwnerBootstrap()`. | Vi phạm tính idempotent/read-only của HTTP `GET`; thao tác đọc phiên có side-effect ghi DB và nâng quyền Owner ngầm. |
| **F-02** | `worker/auth/ownerBootstrap.ts` | Chưa có endpoint `POST /api/auth/bootstrap-owner` riêng; `ensureInitialOwnerCandidate` dùng `INSERT ... ON CONFLICT (firebase_uid) DO NOTHING` mà chưa hậu kiểm chặt ánh xạ `(user_id, firebase_uid, email)`, và Statement 1 (`UPDATE app_users`) chưa kiểm tra `EXISTS (SELECT 1 FROM user_identities ...)` ngay trong SQL. | Nếu có 2 Firebase UID khác nhau hoặc pre-provisioned user chưa khớp identity, việc kiểm tra rời rạc có nguy cơ lệch trạng thái. |
| **F-03** | `worker/auth/firebaseTokenVerifier.ts` | `parseCacheControlMaxAgeMs()` kẹp cứng `minMaxAgeMs = 60.000 ms` (`Math.max(bounds.minMaxAgeMs, rawMs)`), và chưa xử lý directive `no-cache`. | Khi Google trả `max-age=10`, `max-age=0` hoặc `no-cache`, Worker vẫn ép cache hoặc dùng lại snapshot cũ mà không revalidate. |
| **F-04** | `worker/auth/firebaseTokenVerifier.ts` | Cooldown xoay khóa so sánh `nowMs - snapshot.fetchedAtMs >= 30s` tính từ cả lần tải cache định kỳ ban đầu, và trả `401` cho mọi `kid` lạ trong cửa sổ 30s đầu tiên. | Nếu Google xoay khóa ngay trong 30 giây đầu sau khi Worker vừa nạp cache lần đầu, token hợp lệ ký bằng khóa mới bị từ chối `401`; chưa phân biệt `kid` đã xác nhận không tồn tại với `kid` chưa thể kiểm tra do đang trong cooldown. |
| **F-05** | Tài liệu, Báo cáo & Blocked Response Contract | Một số đoạn mô tả nhắc tới tên cột cũ `email_normalized`, clock skew `60s`, hoặc mâu thuẫn giữa `user: null` và `user: {...}` cho tài khoản `blocked` tại endpoint session. | Cần thống nhất 100% giữa `migrations/0001_auth_core.sql` (`app_users.email`, `user_identities.provider_email`), `DEFAULT_CLOCK_TOLERANCE_SECONDS = 30` và `worker/authSession.ts` (`200` + `status: 'blocked', user: null` theo Option B). |

---

## 4. Các Thay đổi Đã Thực hiện trong Phase B.1.1 (và Tinh chỉnh Nhất quán B.1.1.1)

1. **`worker/auth/d1AccountStateReader.ts`:**
   - Xóa hoàn toàn các tùy chọn và hàm ghi dữ liệu (`initialOwnerEmail`, `enableOwnerCandidateAutoProvision`, `nowIso`, `idGenerator`, `maybeBootstrapInitialOwner`, `LINK_PREPROVISIONED_IDENTITY_SQL`).
   - Chỉ thực hiện tối đa 2 truy vấn `SELECT` qua `.first()` (`FIND_BY_FIREBASE_UID_SQL`, `CHECK_EMAIL_CONFLICT_SQL` hoặc `FIND_PREPROVISIONED_BY_EMAIL_SQL`).
   - Kiểm tra định dạng chuẩn hóa của cả `app_users.email` lẫn `user_identities.provider_email` trong khi bảo toàn chính sách cho phép thay đổi email trên cùng `firebase_uid` bất biến nếu không xung đột với tài khoản khác.
2. **`worker/auth/ownerBootstrap.ts`:**
   - Bổ sung điều kiện `EXISTS (SELECT 1 FROM user_identities ui WHERE ui.user_id = app_users.id AND ui.provider = 'google.com' AND ui.firebase_uid = ?4 AND ui.provider_email = ?2 AND ui.email_verified = 1)` vào `STATEMENT_1_CONDITIONAL_UPDATE_OWNER_SQL`.
   - Thiết kế lại `ensureInitialOwnerCandidate` với hàm hậu kiểm `verifyStrictIdentityBinding` và phân loại rõ các lý do từ chối: `ready`, `already_bootstrapped`, `email_mismatch`, `account_blocked`, `identity_conflict`, `not_eligible`.
   - Bổ sung hàm điều phối `executeOwnerBootstrap` và HTTP handler `createOwnerBootstrapHandler` cho `POST /api/auth/bootstrap-owner`.
3. **`worker/index.ts`:**
   - Khởi tạo `createD1AccountStateReader(env.DB)` thuần read-only cho `GET /api/auth/session`.
   - Đăng ký route `POST /api/auth/bootstrap-owner` qua `buildRuntimeOwnerBootstrapHandler`.
4. **`worker/auth/firebaseTokenVerifier.ts`:**
   - Loại bỏ `minMaxAgeMs` khỏi `parseCacheControlMaxAgeMs()`; tôn trọng chính xác `max-age` từ upstream (bao gồm `max-age=10`, `max-age=0`, `no-store` và `no-cache` → TTL `0`).
   - Tách riêng mốc `lastRotationRefreshAtMs` (chỉ tính cho các lần làm mới do gặp `kid` lạ), theo dõi `inFlightReason: 'cache-miss' | 'rotation'` và tập `confirmedUnknownKids` trên từng snapshot JWKS.
5. **`worker/authSession.ts`:**
   - Chuẩn hóa response của `GET /api/auth/session` theo **Option B cho tài khoản `blocked`**: trả HTTP `200 OK` với `{"email":"...","status":"blocked","user":null}` (loại bỏ profile nội bộ khỏi HTTP response khi tài khoản bị khóa, trong khi `D1AccountStateReader` nội bộ vẫn kiểm tra tính toàn vẹn của bản ghi `app_users`).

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
  │     │     ├── Kiểm tra toàn vẹn cột (bao gồm canonical format của u.email & ui.provider_email)
  │     │     ├── Kiểm tra min_valid_auth_time (authTime < min_valid_auth_time -> 401)
  │     │     ├── Nếu user.email !== normalizedEmail -> SELECT kiểm tra xung đột email trên app_users
  │     │     └── Trả 200 JSON:
  │     │           • status='active' | 'pending' -> { email, status, user }
  │     │           • status='blocked'            -> { email, status: 'blocked', user: null } (Option B)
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

1. **Tôn trọng `Cache-Control: max-age`, `no-store` và `no-cache` của Upstream:**
   - **Không đặt minimum TTL lớn hơn upstream:** Nếu Google trả `max-age=3600` → cache `3.600s`; `max-age=300` → cache `300s`; `max-age=60` → cache `60s`; `max-age=10` → cache đúng `10s`.
   - **`max-age=0`, `no-store` hoặc `no-cache` (không phân biệt hoa/thường):** Vì verifier không sử dụng conditional revalidation (`If-None-Match` / `If-Modified-Since`) trước khi tái sử dụng snapshot, `parseCacheControlMaxAgeMs()` trả `0` cho cả `no-store`, `no-cache` (kể cả khi đi kèm `max-age=3600`) và `max-age=0`; verifier chỉ dùng JWKS vừa tải cho các request đồng thời đang join cùng single-flight `inFlightFetch` và đặt `cachedSnapshot = null` để request kế tiếp tải lại JWKS mới.
   - **Giới hạn trần cục bộ (`maxMaxAgeMs = 6 giờ`):** Ngăn trường hợp header lớn bất thường giữ cache quá 6 giờ trong một isolate.
   - **Fallback TTL (`defaultMaxAgeMs = 10 phút`):** Chỉ áp dụng khi response không có header `Cache-Control` hoặc directive `max-age` bị lỗi cú pháp (`max-age=abc`, `max-age=-10`, v.v.).
   - **Không cache lỗi:** Mọi lỗi timeout, network, HTTP `!= 200`, JSON hỏng hoặc mảng `keys` rỗng đều ném `TokenVerifierInfrastructureError` trước khi cập nhật `cachedSnapshot`.
2. **Key Rotation Thông minh & Chống Flood `kid` Lạ:**
   - Tách biệt lần tải cache định kỳ (`reason = 'cache-miss'`) với lần làm mới do xoay khóa (`reason = 'rotation'`, ghi nhận vào `lastRotationRefreshAtMs`), đồng thời theo dõi `inFlightReason`.
   - Nếu một token mang `kid` vừa xoay vòng đến **ngay trong khi một request `cache-miss` trước đó đang bay trên mạng** (`joinedPreExistingCacheMiss === true`), sau khi request `cache-miss` đó hoàn tất mà chưa có `kid` mới, verifier cho phép chuyển sang nhánh kiểm tra rotation refresh có giới hạn (tối đa 1 lần single-flight rotation refresh mỗi chu kỳ cooldown `30 giây`) thay vì từ chối oan với `401`.
   - Khi cache còn hạn mà gặp `kid` chưa có trong `knownKids`:
     - Nếu `kid` đã nằm trong `snapshot.confirmedUnknownKids` (đã được kiểm tra trên bản JWKS mới nhất và xác nhận không tồn tại) → ném ngay `InvalidTokenError` (`401`) với **0 request mạng**.
     - Nếu chưa có lần làm mới xoay khóa nào trong vòng `cooldownDurationMs` (`30 giây`) hoặc đang có `inFlightFetch` với `inFlightReason === 'rotation'` → thực hiện **đúng 1 lần single-flight refresh** tới Google JWKS. Nếu khóa mới có mặt, xác minh thành công ngay lập tức; nếu vẫn không có, ghi `kid` vào `confirmedUnknownKids` và ném `InvalidTokenError` (`401`).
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

### 10.1. `GET /api/auth/session` (HTTP `200 OK` + Redact `user: null` cho `blocked` theo Option B trong Phase B.1.1.1)
- **HTTP Status:** Endpoint `/api/auth/session` là endpoint kiểm tra trạng thái phiên đăng nhập (session inspection) để ứng dụng SPA biết người dùng đã đăng nhập Firebase đang ở trạng thái `active`, `pending`, `blocked` hay `unregistered` và điều hướng tới màn hình tương ứng (`/student`, `/teacher`, hoặc `/pending`). Do đó endpoint trả HTTP `200 OK` cho cả 4 trạng thái đã xác thực token, trong khi các endpoint thực thi nghiệp vụ yêu cầu quyền `active` ở các Slice sau mới trả `403 Forbidden`.
- **Contract `user` payload cho `status: 'blocked'` (Chốt Option B tại Phase B.1.1.1):** Khi `status === 'blocked'`, `D1AccountStateReader` nội bộ vẫn đọc và kiểm tra tính toàn vẹn của dòng `app_users`, nhưng `createAuthSessionHandler` trong `worker/authSession.ts` **luôn đặt `user: null`** trong HTTP JSON response (`{"email":"...","status":"blocked","user":null}`). Điều này giúp giảm thiểu dữ liệu cá nhân/nội bộ trả về (`id`, `studentCode`, `role`, `classIds`) cho tài khoản đang bị khóa mà vẫn tương thích 100% với `ProtectedRoute` và `PendingAccessPage` ở frontend (vốn chỉ đọc `session.status === 'blocked'` và `session.email`).

| Tình huống | HTTP Status | Headers bắt buộc | Body JSON |
|---|---:|---|---|
| Thiếu/sai Bearer token, token hết hạn, sai chữ ký/claims, `auth_time < min_valid_auth_time` | `401` | `Cache-Control: no-store`, `WWW-Authenticate: Bearer` | `{"error":"Unauthorized"}` |
| Tài khoản chưa đăng ký trong hệ thống | `200` | `Cache-Control: no-store` | `{"email":"...","status":"unregistered","user":null}` |
| Tài khoản đang chờ duyệt (`pending`) | `200` | `Cache-Control: no-store` | `{"email":"...","status":"pending","user":{...}}` |
| Tài khoản đang bị khóa (`blocked` — **Option B**) | `200` | `Cache-Control: no-store` | `{"email":"...","status":"blocked","user":null}` |
| Tài khoản đang hoạt động (`active`) | `200` | `Cache-Control: no-store` | `{"email":"...","status":"active","user":{...}}` |
| Method khác `GET` (`HEAD`, `POST`, `OPTIONS`, ...) | `405` | `Cache-Control: no-store`, `Allow: GET` | `{"error":"Method Not Allowed"}` |
| Lỗi D1, dữ liệu DB không toàn vẹn, xung đột email/UID hoặc lỗi hạ tầng JWKS | `500` | `Cache-Control: no-store` | `{"error":"Internal Server Error"}` |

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
1. **`app_users.email`**: Lưu địa chỉ email hồ sơ người dùng đã chuẩn hóa (`CHECK (length(trim(email)) > 0 AND email = lower(trim(email)))`, `UNIQUE`). Không dùng tên cột `email_normalized`.
2. **`user_identities.provider_email`**: Lưu địa chỉ email đã xác minh từ Firebase ID Token tại thời điểm tạo liên kết (hoặc lần đồng bộ gần nhất) ở dạng chuẩn hóa (`CHECK (length(trim(provider_email)) > 0 AND provider_email = lower(trim(provider_email)))`).
3. **`user_identities.email_verified`**: Lưu kiểu `INTEGER NOT NULL CHECK (email_verified = 1)`.
4. **`system_settings`**: Lưu marker `key = 'owner_bootstrapped'` với `value_json` được kiểm tra bởi trigger `trg_system_settings_owner_bootstrap_guard` và khóa bất biến bởi 2 triggers `trg_system_settings_no_update_bootstrap_marker` & `trg_system_settings_no_delete_bootstrap_marker`.
5. **`audit_logs`**: Được bảo vệ append-only bởi 2 triggers `trg_audit_logs_no_update` & `trg_audit_logs_no_delete`.
6. **Phạm vi bảng:** 4 bảng auth core + 5 triggers đã triển khai trên D1 local; 16 bảng nghiệp vụ còn lại (trong tổng số 20 bảng) thuộc phạm vi Slices 2–9.

---

## 12. Kết quả Unit Tests (`tests/unit/*.test.ts`)

- `tests/unit/firebaseTokenVerifier.test.ts`: Kiểm chứng đầy đủ `parseCacheControlMaxAgeMs` (`no-cache`, `No-Cache`, `public, no-cache`, `public, max-age=3600, no-cache`, `no-store`, `max-age=3600`, `300`, `60`, `10`, `0`, thiếu header, header lỗi, vượt trần `6h`), runtime cache expiry với `max-age=10`, `max-age=0` và `no-cache`, single-flight deduplication khi cache hết hạn và khi gặp `kid` lạ đồng thời, xoay khóa thành công ngay ở `t = +5s` hoặc ngay trong lúc request `cache-miss` ban đầu đang bay trên mạng mà không bị lỗi `401` giả, cooldown 30s chặn flood `kid` lạ, và phân loại lỗi `401` vs `500`.
- `tests/unit/d1AccountStateReader.test.ts`: Kiểm chứng `D1AccountStateReader` bằng `createReadOnlyFakeD1` (ném lỗi nếu gọi `.run()` hoặc `.batch()`), chứng minh reader chỉ chạy `SELECT` tham số hóa và kiểm tra đầy đủ chính sách thay đổi email trên `firebase_uid` bất biến, `provider_email` lịch sử và xung đột UID/email.
- `tests/unit/authSession.test.ts` & `tests/unit/workerApi.test.ts`: Kiểm chứng đầy đủ contract HTTP của `/api/auth/session` (`GET` only, `status: 'blocked'` trả `user: null`) và `/api/auth/bootstrap-owner` (`POST` only).

---

## 13. Cấu trúc & Kết quả 17 Kịch bản Kiểm thử Tích hợp trên D1 Local (`tests/unit/d1AuthIntegration.test.ts`)

> **Phân biệt rõ số lượng Test Runner Cases và số lượng Kịch bản Nghiệp vụ/Bảo mật (D2):**
> - Trong tệp `tests/unit/d1AuthIntegration.test.ts`, bộ kiểm thử được tổ chức thành **10 khối `test(...)` độc lập của Node test runner (`node:test`)**.
> - Bên trong 10 khối `test(...)` này, có **17 kịch bản bảo mật & Owner Bootstrap được định danh tường minh từ `H1-01` đến `H1-17`** (cùng với khối kiểm thử schema/constraints `0001_auth_core.sql` và khối kiểm thử tích hợp end-to-end `GET /api/auth/session`).
> - Toàn bộ các bài kiểm thử này chạy trực tiếp trên **engine Cloudflare D1 local** (Miniflare D1 áp dụng `migrations/0001_auth_core.sql`), **không phải** trên Cloudflare D1 remote hay môi trường Production.

Bảng ánh xạ chính xác giữa **17 kịch bản `H1-01` → `H1-17`** và **10 khối `test(...)`** trong `tests/unit/d1AuthIntegration.test.ts`:

| Mã Kịch bản | Khối `test(...)` trong `tests/unit/d1AuthIntegration.test.ts` | Nội dung & Kết quả Kiểm chứng trên D1 Local |
|---|---|---|
| **H1-01** | Block #3: `H1-01, H1-02, H1-03 (Local D1)` | **First valid bootstrap:** Từ DB sạch, `POST /api/auth/bootstrap-owner` tạo candidate `student/pending`, liên kết `user_identities` và nâng lên `owner/active` (`200 bootstrapped`; `app_users=1, user_identities=1, system_settings=1, audit_logs=1, owners=1`). |
| **H1-02** | Block #3: `H1-01, H1-02, H1-03 (Local D1)` | **Wrong email:** Email không khớp `INITIAL_OWNER_EMAIL` → `409 email_mismatch` (`0` dòng trên cả 4 bảng). |
| **H1-03** | Block #3: `H1-01, H1-02, H1-03 (Local D1)` | **Unverified email:** `email_verified = false` → `401` tại HTTP endpoint và `not_eligible` tại service (`0` dòng trên cả 4 bảng). |
| **H1-04** | Block #4: `H1-04 & H1-05 (Local D1)` | **Firebase UID already linked to another user:** `firebaseUid` đã gắn với `student1@campus.edu.vn` → `409 identity_conflict` (không thay đổi bất kỳ bảng nào). |
| **H1-05** | Block #4: `H1-04 & H1-05 (Local D1)` | **Owner email already linked to another Firebase UID:** Bản ghi `app_users` của Owner email đã gắn với `uid-legit-owner`, request dùng `uid-impostor` → `409 identity_conflict`. |
| **H1-06** | Block #5: `H1-06, H1-07, H1-16 (Local D1)` | **Existing Owner:** Đã có một Owner trong `app_users` → `409 already_bootstrapped`. |
| **H1-07** | Block #5: `H1-06, H1-07, H1-16 (Local D1)` | **Existing marker:** Marker `'owner_bootstrapped'` đã tồn tại → `409 already_bootstrapped`. |
| **H1-08** | Block #6: `H1-08, H1-09, H1-10 (Local D1)` | **Target blocked:** Candidate có `account_status = 'blocked'` → `409 account_blocked` (giữ nguyên `blocked`, `user_identities=0, system_settings=0, audit_logs=0`). |
| **H1-09** | Block #6: `H1-08, H1-09, H1-10 (Local D1)` | **Target pending:** Candidate `student/pending` tạo sẵn được liên kết `user_identities` và nâng lên `owner/active` (`200 bootstrapped`). |
| **H1-10** | Block #6: `H1-08, H1-09, H1-10 (Local D1)` | **Target active:** Candidate `teacher/active` tạo sẵn được liên kết `user_identities` và nâng lên `owner/active` (`200 bootstrapped`). |
| **H1-11** | Block #7: `H1-11 & H1-12 (Local D1)` | **Concurrent same Firebase UID:** Hai request song song cùng UID trên DB sạch → 1 request `200 bootstrapped`, 1 request `409 already_bootstrapped` (`app_users=1, user_identities=1, system_settings=1, audit_logs=1, owners=1`). |
| **H1-12** | Block #7: `H1-11 & H1-12 (Local D1)` | **Concurrent different Firebase UID:** Hai request song song khác UID (`uid-diff-A` và `uid-diff-B`) cùng email Owner trên DB sạch → 1 request `200 bootstrapped`, 1 request `409 identity_conflict` (`app_users=1, user_identities=1, system_settings=1, audit_logs=1, owners=1`). |
| **H1-13** | Block #8: `H1-13 (Local D1)` | **Zero-row update:** Gọi `attemptOwnerBootstrap` khi target không tồn tại, chưa có `user_identities` hoặc đang `blocked` → cập nhật `0` dòng, `system_settings=0, audit_logs=0`. |
| **H1-14** | Block #9: `H1-14 & H1-15 (Local D1)` | **Marker trigger protection:** Triggers chặn chèn marker sai điều kiện, chặn `UPDATE` và chặn `DELETE` marker `'owner_bootstrapped'`. |
| **H1-15** | Block #9: `H1-14 & H1-15 (Local D1)` | **Audit append-only:** Triggers chặn `UPDATE` và `DELETE` trên `audit_logs`. |
| **H1-16** | Block #5: `H1-06, H1-07, H1-16 (Local D1)` | **No re-bootstrap after demotion:** Sau khi bootstrap, hạ quyền Owner xuống `'teacher'` rồi gọi lại `POST /api/auth/bootstrap-owner` → trả `409 already_bootstrapped`, tài khoản giữ nguyên role `'teacher'`. |
| **H1-17** | Block #2: `H1-17 (Local D1)` | **`GET /api/auth/session` has no write side effect:** Gọi `GET /api/auth/session` với token `INITIAL_OWNER_EMAIL` trên cả DB sạch và DB có candidate tạo sẵn → số dòng của cả 4 bảng trước và sau request hoàn toàn không đổi (`0` writes). |

*(Hai khối `test(...)` còn lại trong `tests/unit/d1AuthIntegration.test.ts` là Block #1 kiểm thử DDL/FK/UNIQUE/CHECK của `0001_auth_core.sql` và Block #10 kiểm thử end-to-end `GET /api/auth/session` cho `active`, `pending`, `blocked` (`user: null`), `unregistered`, `min_valid_auth_time`, và thay đổi email trên cùng `firebase_uid` / xung đột email).*

---

## 14. Kết quả Kiểm tra Local & GitHub Actions CI

- **Local Verification:**
  - `bun run lint`: **PASS** (0 lỗi TypeScript).
  - `bun run d1:migrate:local`: **PASS** (áp dụng trên SQLite/D1 local).
  - `bun run test`: **PASS** (toàn bộ unit tests + D1 local integration tests).
  - `bun run build`: **PASS** (`dist/` built).
  - `bun run smoke:worker`: **PASS** (`GET /api/health` 200, `HEAD /api/health` 200, `GET /api/auth/session` 401, `POST /api/auth/session` 405, `POST /api/auth/bootstrap-owner` 401, `GET /api/auth/bootstrap-owner` 405, navigate `/api/*` 404 JSON, `/login` + JS/CSS 200, process cleanup `{ stopped: true, verified: true }`).
- **GitHub Actions CI Verification:**
  - **Run #9 (`47332608040`):** PASS trên `ubuntu-latest` và `windows-latest` cho commit baseline Slice 1A (`4012ab3d228e97be484828732816433246ac2f55`).
  - **Run #10 (`47337797634`):** PASS trên `ubuntu-latest` và `windows-latest` cho commit Phase B.1.1 (`48d26eb3e8f59721421c87f1eb531d108c42f03a`).
- **Ranh giới các hạng mục chưa triển khai (`PENDING`):**
  - Cloudflare D1 remote instance: **Chưa tạo / Chưa migrate (`PENDING`)**.
  - Firebase Authentication project thật (`FIREBASE_PROJECT_ID`, `INITIAL_OWNER_EMAIL`): **Chưa cấu hình (`PENDING`)**.
  - Production deployment (`https://quiz.tdy.io.vn`): **Chưa triển khai (`PENDING`)**.
  - `ADR-001` status: **Vẫn ở trạng thái `Proposed`**.

---

## 15. Giới hạn Bảo mật Còn lại

1. **Xác minh JWT Stateless qua Google Public JWKS:** Không gọi Firebase Admin Revocation API trực tuyến trên mỗi request; việc thu hồi quyền tức thời được thực thi tại D1 thông qua `app_users.account_status = 'blocked'` và `app_users.min_valid_auth_time` (`auth_time < min_valid_auth_time` → `401`).
2. **Đồng bộ Email & Liên kết `user_identities` cho Sinh viên/Giảng viên thông thường:** Vì `GET /api/auth/session` là thuần read-only (`SELECT` only), endpoint này không tự động cập nhật `app_users.email` / `user_identities.provider_email` khi người dùng đổi email và không tự động chèn `user_identities` cho sinh viên/giảng viên thường. Việc ghi liên kết hoặc đồng bộ email sẽ được thực hiện qua một endpoint ghi có chủ đích ở Slice 1B / Slice 2 (trong khi Owner đầu tiên đã có `POST /api/auth/bootstrap-owner`).

---

## 16. Cấu hình Runtime Còn Thiếu (Do Người dùng Cung cấp khi Triển khai)

1. `FIREBASE_PROJECT_ID`: ID dự án Firebase Authentication thật (cấu hình trong `.dev.vars` khi thử token thật ở local hoặc Cloudflare Worker Variables khi deploy).
2. `INITIAL_OWNER_EMAIL`: Email Google đã xác minh của Owner đầu tiên (`DEC-01`).
3. Production D1 `database_id`: Thay cho UUID giữ chỗ `00000000-0000-0000-0000-000000000000` trong `wrangler.jsonc` khi khởi tạo D1 remote.

---

## 17. Danh sách Tệp Thêm mới & Sửa đổi trong Commit Phase B.1.1 (`48d26eb3e8f59721421c87f1eb531d108c42f03a`)

Tổng cộng trong commit `48d26eb3e8f59721421c87f1eb531d108c42f03a`: **16 tệp (1 tệp thêm mới + 15 tệp sửa đổi)**.

### Tệp thêm mới (1 tệp):
1. `docs/PHASE_B1_1_AUTH_RUNTIME_HARDENING_REPORT.md` — Báo cáo hardening kỹ thuật và nghiệm thu Phase B.1.1.

### Tệp sửa đổi (15 tệp):
1. `worker/auth/d1AccountStateReader.ts` — Refactor thành read-only adapter thuần túy (`SELECT` only).
2. `worker/auth/ownerBootstrap.ts` — Bổ sung `executeOwnerBootstrap`, `createOwnerBootstrapHandler` (`POST /api/auth/bootstrap-owner`), kiểm tra `EXISTS (SELECT 1 FROM user_identities ...)` trong Statement 1 và hậu kiểm `verifyStrictIdentityBinding`.
3. `worker/auth/firebaseTokenVerifier.ts` — Sửa `parseCacheControlMaxAgeMs` tôn trọng tuyệt đối `max-age` của upstream và cải tiến logic xoay khóa JWKS + cooldown.
4. `worker/index.ts` — Gỡ `initialOwnerEmail` khỏi `createD1AccountStateReader` và đăng ký route `POST /api/auth/bootstrap-owner`.
5. `tests/unit/d1AccountStateReader.test.ts` — Kiểm chứng read-only nghiêm ngặt bằng `createReadOnlyFakeD1`.
6. `tests/unit/firebaseTokenVerifier.test.ts` — Bổ sung các bài test `Cache-Control` (`3600`, `300`, `60`, `10`, `0`, `no-store`, malformed) và key rotation.
7. `tests/unit/d1AuthIntegration.test.ts` — Triển khai 17 kịch bản kiểm thử tích hợp trên D1 local (`H1-01` → `H1-17`) trong 10 khối test runner.
8. `tests/unit/workerApi.test.ts` — Bổ sung kiểm thử route `/api/auth/bootstrap-owner`.
9. `tests/smoke/workerSmoke.ts` — Bổ sung smoke test live HTTP cho `POST` và `GET /api/auth/bootstrap-owner`.
10. `README.md` — Cập nhật mô tả route `GET /api/auth/session` (read-only) và `POST /api/auth/bootstrap-owner`.
11. `docs/DATA_MODEL_PROPOSAL.md` — Đồng bộ mô tả luồng `POST /api/auth/bootstrap-owner` và Statement 1 có kiểm tra `user_identities`.
12. `docs/PRODUCTION_SECURITY_MODEL.md` — Đồng bộ thiết kế JWKS TTL, clock tolerance `30s`, `GET /api/auth/session` read-only và `POST /api/auth/bootstrap-owner`.
13. `docs/PRODUCTION_REQUIREMENTS.md` — Đồng bộ Mục 2.1 với `POST /api/auth/bootstrap-owner` và Statement 1.
14. `docs/PRODUCTION_ROADMAP.md` — Cập nhật tiến độ Slice 1 với kết quả hardening của Phase B.1.1.
15. `docs/SLICE_1A_AUTH_RUNTIME_REPORT.md` — Thêm ghi chú tham chiếu sang báo cáo Phase B.1.1 mà vẫn giữ nguyên nội dung lịch sử của Slice 1A.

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
| **B11-09** | JWKS Cache-Control: Không cache vượt quá upstream `max-age` | **PASS** | `parseCacheControlMaxAgeMs` tôn trọng `max-age=10`, `max-age=0`, `no-store`, `no-cache`; kiểm chứng trong `firebaseTokenVerifier.test.ts`. |
| **B11-10** | Key rotation: Có refresh và chống flood hợp lý | **PASS** | Làm mới single-flight ngay cho lần xoay khóa hợp lệ đầu tiên, nhớ `confirmedUnknownKids` và giới hạn cooldown 30s (`firebaseTokenVerifier.test.ts`). |
| **B11-11** | JWT clock tolerance: Source và documentation thống nhất | **PASS** | Thống nhất `30 giây` (`DEFAULT_CLOCK_TOLERANCE_SECONDS = 30`) cho `exp`, `iat`, `auth_time` trong code và toàn bộ tài liệu. |
| **B11-12** | Auth Session status: HTTP contract nhất quán | **PASS** | HTTP `200 OK` + `status: 'active'|'pending'|'blocked'|'unregistered'` (với `user: null` cho `blocked` theo Option B và `unregistered`), `401` khi token lỗi/stale, `405` khi sai method, `500` khi lỗi hạ tầng. |
| **B11-13** | Schema consistency: Migration, code, tests, docs khớp | **PASS** | Thống nhất `app_users.email`, `user_identities.provider_email`, `user_identities.email_verified = 1`, 4 bảng + 5 triggers. |
| **B11-14** | Security tests: Đủ regression tests bắt buộc | **PASS** | Đủ 17 kịch bản D1 local integration (`H1-01..17`) + JWKS cache/rotation tests + HTTP contract tests. |
| **B11-15** | D1 integration: Kiểm thử trên D1 local thật | **PASS** | Chạy trực tiếp trên Miniflare Cloudflare D1 local engine với `migrations/0001_auth_core.sql`. |
| **B11-16** | CI: Ubuntu + Windows PASS | **PASS** | **GitHub Actions Run #10** (`47337797634`) trên commit `48d26eb3e8f59721421c87f1eb531d108c42f03a` đã PASS trên cả `ubuntu-latest` và `windows-latest` (tiếp nối baseline Slice 1A tại Run #9 `47332608040`). |
| **B11-17** | Demo compatibility: Frontend không bị thay đổi | **PASS** | Không có bất kỳ thay đổi nào trong `src/**`. |
| **B11-18** | Documentation: Báo cáo đúng thực tế | **PASS** | Toàn bộ báo cáo và tài liệu phản ánh chính xác mã nguồn, kết quả kiểm thử local và GitHub CI Run #10. |

