# Báo cáo Hoàn thiện Tài liệu Cuối cùng — Phase B.0.2 (`PHASE_B0_2_REVIEW_REPORT`)

**Dự án:** TdyQuiz (`https://github.com/rinaheart/tdyquiz-demo`)  
**Giai đoạn:** Phase B.0.2 — Final Documentation Fixes (Documentation-Only)  
**Ngày hoàn thành:** `2026-12-04`  
**Kiến trúc mục tiêu đã thống nhất:**
- **Frontend:** React 19 + Vite 8 + TypeScript (`strict: true`)
- **Authentication:** Firebase Authentication — Google Sign-In — Standard Spark Plan (`$0/tháng`)
- **Backend API & Hosting:** Cloudflare Workers (Workers Static Assets + Worker API `/api/*`) tại `https://quiz.tdy.io.vn`
- **Database:** Cloudflare D1 (Serverless SQLite Relational DB — **20 bảng tổng cộng = 19 bảng nghiệp vụ + 1 bảng quản lý trạng thái hệ thống `system_settings`**)
- **Quy mô MVP:** 1 môn học (~10 bài/chủ đề × ~50 câu = **~500 câu hỏi**), ~10 lớp × ~30 sinh viên = **~300 sinh viên**.

---

## 1. Executive Summary (Tóm tắt Điều hành)

Phase B.0.2 là giai đoạn rà soát và hoàn thiện tài liệu cuối cùng (**Documentation-only**) nhằm giải quyết triệt để **3 sai lệch kỹ thuật** còn tồn tại sau đợt review Phase B.0.1, đồng thời thực hiện kiểm tra hồi quy (Regression Review) toàn bộ 9 tài liệu kiến trúc và `README.md` trước khi mở khóa sang Phase B.1 (Production Implementation):

1. **Loại bỏ triệt để lỗi Race Condition / Zero-Row Update trong One-Time Owner Bootstrap:** Thay thế trình tự `INSERT marker -> UPDATE user -> INSERT audit` của B.0.1 (vốn có thể để lại marker `'owner_bootstrapped'` và audit log giả khi `UPDATE` ảnh hưởng `0` dòng vì SQLite không tự rollback cho `UPDATE 0 rows`) bằng trình tự điều kiện dây chuyền trong cùng một transaction `env.DB.batch([stmt1, stmt2, stmt3])`: chạy `UPDATE app_users ... WHERE ... RETURNING ...` trước tiên (Statement 1), tiếp theo dùng `INSERT INTO system_settings ... SELECT ... WHERE ... AND changes() = 1` (Statement 2) và `INSERT INTO audit_logs ... SELECT ... WHERE ... AND changes() = 1` (Statement 3), kết hợp với 3 SQLite Triggers bảo vệ bất biến trên bảng `system_settings`.
2. **Chuẩn hóa số lượng bảng trong Data Model:** Kiểm kê đầy đủ từ Bảng 0 (`system_settings`) đến Bảng 19 (`audit_logs`) và đồng bộ cách diễn đạt chính xác trên toàn bộ tài liệu: **20 bảng tổng cộng = 19 bảng nghiệp vụ (Bảng 1–19) + 1 bảng quản lý trạng thái hệ thống (`system_settings` — Bảng 0)**.
3. **Chuẩn hóa thuật ngữ và số lượng JWT Fields/Parameters & Claims theo chuẩn RFC 7515 / RFC 7519:** Phân biệt chính xác **2 JOSE header parameters** (`alg`, `kid`) và **9 JWT payload claims** (`iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified`, `firebase.sign_in_provider`) — **tổng cộng 11 fields/parameters được kiểm tra**, được thực thi thông qua **10 điều kiện kiểm tra (10 validation checks)** (trong đó `email` và `email_verified` được kiểm tra đồng thời tại Check #9 — Verified Email Identity Check).

Toàn bộ source code (`src/`, `tests/`), cấu hình (`package.json`, `bun.lock`, `tsconfig.json`, `vite.config.ts`) được giữ nguyên tuyệt đối 100% (`tsc --noEmit` 0 lỗi, 18/18 unit tests PASS, production build PASS).

---

## 2. Danh sách Lỗi B.0.1 Đã Xử lý trong Phase B.0.2

| Mã lỗi | Hạng mục | Mô tả lỗi trong tài liệu B.0.1 | Giải pháp đã áp dụng trong B.0.2 | Các tệp đã cập nhật |
|---|---|---|---|---|
| **FIX-B02-01** | **Race Condition & Zero-Row Update trong One-Time Owner Bootstrap** | B.0.1 dựa vào preflight `SELECT` rồi chạy `db.batch()` theo thứ tự: `(1) INSERT marker 'owner_bootstrapped' -> (2) UPDATE app_users -> (3) INSERT audit_logs`. Trong SQLite/D1, một lệnh `UPDATE` hợp lệ nhưng ảnh hưởng `0` dòng (`changes() = 0`) không phát sinh lỗi SQL và không làm transaction rollback. Do đó, nếu `UPDATE app_users` ảnh hưởng `0` dòng (do tài khoản không hợp lệ, bị khóa `'blocked'`, hoặc có một Owner khác vừa xuất hiện đồng thời), thì marker `'owner_bootstrapped'` và bản ghi `audit_logs` vẫn được commit, khiến hệ thống bị khóa bootstrap vĩnh viễn mà không có Owner nào. | • Bỏ phụ thuộc vào preflight `SELECT` cho tính đúng đắn.<br>• Đảo thứ tự trong `db.batch([stmt1, stmt2, stmt3])`: chạy `UPDATE app_users` có đầy đủ điều kiện (`account_status IN ('pending', 'active')`, `NOT EXISTS(owner)`, `NOT EXISTS('owner_bootstrapped')`) kèm `RETURNING` ở **Statement 1**.<br>• **Statement 2** (`INSERT INTO system_settings ... SELECT ... WHERE ... AND changes() = 1`) và **Statement 3** (`INSERT INTO audit_logs ... SELECT ... WHERE ... AND changes() = 1`) chỉ chèn dòng khi câu lệnh liền trước thực sự biến đổi đúng 1 dòng.<br>• Bổ sung 3 SQLite Triggers trên `system_settings` (`trg_system_settings_owner_bootstrap_guard`, `no_delete`, `no_update`). | `PRODUCTION_SECURITY_MODEL.md`, `DATA_MODEL_PROPOSAL.md`, `PRODUCTION_REQUIREMENTS.md`, `ARCHITECTURE_OPTIONS.md`, `ARCHITECTURE_DECISION_RECORD.md`, `PRODUCTION_ROADMAP.md`, `PHASE_B0_1_REVIEW_REPORT.md` |
| **FIX-B02-02** | **Sai lệch số lượng bảng trong Data Model (19 vs 20 bảng)** | Sau khi bổ sung Bảng 0 (`system_settings`) trong B.0.1 bên cạnh Bảng 1–19 (các bảng nghiệp vụ, kết thúc ở Bảng 19 `audit_logs`), phần mở đầu của `DATA_MODEL_PROPOSAL.md` và `README.md` vẫn ghi tổng số là *"19 bảng"*. | • Kiểm kê lại toàn bộ danh sách 20 bảng từ Bảng 0 đến Bảng 19.<br>• Chuẩn hóa cách diễn đạt thống nhất trên mọi tài liệu: **20 bảng tổng cộng = 19 bảng nghiệp vụ (Bảng 1–19) + 1 bảng quản lý trạng thái hệ thống (`system_settings` — Bảng 0)**.<br>• Không thêm/bớt hay đổi tên bất kỳ bảng nào. | `DATA_MODEL_PROPOSAL.md`, `PRODUCTION_SECURITY_MODEL.md`, `ARCHITECTURE_OPTIONS.md`, `PRODUCTION_REQUIREMENTS.md`, `ARCHITECTURE_DECISION_RECORD.md`, `PRODUCTION_ROADMAP.md`, `PHASE_B0_1_REVIEW_REPORT.md`, `README.md` |
| **FIX-B02-03** | **Chưa chuẩn hóa thuật ngữ và số lượng JWT Header Parameters vs Payload Claims** | B.0.1 dùng cụm từ *"10 claims"* hoặc *"10 trường"* cho danh sách gồm `alg`, `kid` (ở Header) và `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified`, `firebase.sign_in_provider` (ở Payload — tổng cộng 11 fields/parameters), gọi chung cả header parameters lẫn payload claims là *"claims"*. | • Chuẩn hóa thuật ngữ theo RFC 7515 / RFC 7519:<br>  - **2 JOSE header parameters:** `alg`, `kid`.<br>  - **9 JWT payload claims:** `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified`, `firebase.sign_in_provider`.<br>  - **Tổng cộng 11 fields/parameters được kiểm tra**, được thực thi qua **10 điều kiện kiểm tra (10 validation checks)**, trong đó `email` và `email_verified` được nhóm thành Check #9 (Verified Email Identity Check). | `PRODUCTION_SECURITY_MODEL.md`, `ARCHITECTURE_OPTIONS.md`, `PRODUCTION_REQUIREMENTS.md`, `ARCHITECTURE_DECISION_RECORD.md`, `PRODUCTION_ROADMAP.md`, `PHASE_B0_1_REVIEW_REPORT.md`, `README.md` |

---

## 3. Thiết kế One-Time Owner Bootstrap Sau Chỉnh sửa (Chi tiết Kỹ thuật)

### 3.1. Điều kiện Trước Bootstrap (Pre-Bootstrap Conditions)
Quy trình bootstrap không có bất kỳ endpoint công khai nào để tự đăng ký, mà chỉ được đánh giá nội bộ trong luồng khởi tạo phiên xác thực (`GET /api/auth/session`) khi:
1. Firebase ID Token gửi lên đã vượt qua toàn bộ **10 Validation Checks (11 fields/parameters: 2 JOSE header parameters + 9 JWT payload claims)**.
2. Biến môi trường `env.INITIAL_OWNER_EMAIL` khác rỗng và `normalizeEmail(verifiedToken.email) === normalizeEmail(env.INITIAL_OWNER_EMAIL)`.
3. Hồ sơ người dùng đã được đồng bộ vào `app_users` (`id = ?1`, `email = ?2`). Nếu tài khoản đó đang có `account_status = 'blocked'`, hệ thống **tuyệt đối không tự động mở khóa và không nâng quyền Owner**.

### 3.2. Các Câu lệnh SQL, Trigger Bảo vệ và Thứ tự Thực hiện
Toàn bộ thao tác nâng quyền Owner, ghi marker `'owner_bootstrapped'` và ghi nhật ký `'OWNER_BOOTSTRAPPED'` được thực thi trong **một lời gọi `env.DB.batch([stmt1, stmt2, stmt3])` duy nhất** kết hợp với **SQLite Triggers trên bảng `system_settings`**:

1. **Statement 1 — Conditional `UPDATE app_users` (Chạy đầu tiên):**
   ```sql
   UPDATE app_users
   SET system_role = 'owner',
       account_status = 'active',
       updated_at = ?3
   WHERE id = ?1
     AND email = ?2
     AND account_status IN ('pending', 'active')
     AND NOT EXISTS (
       SELECT 1 FROM app_users WHERE system_role = 'owner'
     )
     AND NOT EXISTS (
       SELECT 1 FROM system_settings WHERE key = 'owner_bootstrapped'
     )
   RETURNING id, email, system_role, account_status;
   ```
2. **Statement 2 — Conditional `INSERT INTO system_settings` (Chỉ chèn khi Statement 1 cập nhật đúng 1 dòng):**
   ```sql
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
   ```
3. **Statement 3 — Conditional `INSERT INTO audit_logs` (Chỉ chèn khi Statement 2 vừa chèn đúng 1 dòng):**
   ```sql
   INSERT INTO audit_logs (
     id, actor_user_id, actor_email, action, target_type, target_id, metadata_json, created_at
   )
   SELECT
     ?4, u.id, u.email, 'OWNER_BOOTSTRAPPED', 'system', 'owner_bootstrapped', s.value_json, ?3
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
4. **Ba SQLite Triggers bảo vệ bất biến trên bảng `system_settings`:**
   - `trg_system_settings_owner_bootstrap_guard` (`BEFORE INSERT ON system_settings WHEN NEW.key = 'owner_bootstrapped'`): Kiểm tra trong cùng transaction phải tồn tại đúng 1 bản ghi `app_users` khớp `bootstrapped_user_id` + `bootstrapped_email` có `system_role = 'owner'` và `account_status = 'active'`, đồng thời tổng số `COUNT(*) FROM app_users WHERE system_role = 'owner'` phải bằng đúng `1`; nếu vi phạm thì gọi `RAISE(ABORT, ...)` để rollback toàn bộ transaction.
   - `trg_system_settings_no_delete_bootstrap_marker` (`BEFORE DELETE ON system_settings WHEN OLD.key = 'owner_bootstrapped'`): Gọi `RAISE(ABORT, ...)`.
   - `trg_system_settings_no_update_bootstrap_marker` (`BEFORE UPDATE ON system_settings WHEN OLD.key = 'owner_bootstrapped'`): Gọi `RAISE(ABORT, ...)`.

### 3.3. Cơ chế Bảo đảm Atomicity, Xác nhận Thành công & Xử lý Tình huống Biên
- **Bảo đảm Atomicity:** `env.DB.batch([stmt1, stmt2, stmt3])` chạy trong một SQLite transaction duy nhất trên D1. Nếu Statement 1 ảnh hưởng `0` dòng (`changes() = 0`), mệnh đề `WHERE ... AND u.system_role = 'owner' AND changes() = 1` ở Statement 2 trả về `0` dòng và chèn `0` dòng (`changes() = 0`), kéo theo Statement 3 cũng chèn `0` dòng — toàn bộ batch kết thúc dưới dạng **no-op nguyên tử (0 dòng thay đổi trên cả 3 bảng)**. Nếu có bất kỳ vi phạm bất biến nào kích hoạt `RAISE(ABORT, ...)` từ trigger hoặc lỗi khóa chính, D1 tự động rollback toàn bộ batch.
- **Cách xác định `UPDATE` thực sự thành công:** Worker kiểm tra kết quả trả về từ `RETURNING` của cả 3 câu lệnh: `updateRes.results.length === 1 && markerRes.results.length === 1 && auditRes.results.length === 1`.
- **Hành vi trên các kịch bản biên:**
  1. *Hai request đồng thời:* D1 xếp hàng tuần tự từng transaction; Request 1 nâng quyền Owner, tạo marker và ghi audit log (`1, 1, 1` dòng); Request 2 vào ngay sau thấy `NOT EXISTS` = FALSE ở Statement 1 nên cả 3 câu lệnh đều trả về `0` dòng (`0, 0, 0` dòng — no-op sạch, không lỗi 500, không ghi trùng audit log).
  2. *Đã tồn tại Owner khác:* Statement 1 thấy `NOT EXISTS (SELECT 1 FROM app_users WHERE system_role = 'owner')` = FALSE → `0` dòng được cập nhật, không tạo marker, không tạo audit log.
  3. *Tài khoản mục tiêu không hợp lệ hoặc đang bị khóa (`account_status = 'blocked'`):* Statement 1 thấy `account_status IN ('pending', 'active')` = FALSE → `0` dòng được cập nhật, tài khoản bị khóa không bao giờ tự động được kích hoạt lại, không tạo marker mồ côi.
  4. *Bootstrap thất bại giữa chừng:* Trigger hoặc constraint gọi `RAISE(ABORT, ...)` → D1 rollback toàn bộ batch.
  5. *Owner bị thu hồi quyền hoặc bị xóa về sau:* Marker `'owner_bootstrapped'` vẫn giữ nguyên trong `system_settings` (được bảo vệ bởi trigger `no_delete`/`no_update`), nên Statement 1 luôn thấy `NOT EXISTS (... 'owner_bootstrapped')` = FALSE → hệ thống không bao giờ tự động bootstrap lại.

---

## 4. Cơ sở Kỹ thuật và Nguồn Tham khảo Chính thức (Xác minh: `2026-12-04`)

1. **Cloudflare D1 Transactions & Batch Atomicity:** `https://developers.cloudflare.com/d1/sql-api/transactions/` & `https://developers.cloudflare.com/d1/worker-api/d1-database/#batch` — Xác nhận `db.batch([...])` thực thi tuần tự các câu lệnh trong một SQLite transaction và tự động rollback khi có câu lệnh gặp lỗi SQL/constraint/trigger `RAISE(ABORT, ...)`, nhưng một lệnh `UPDATE` khớp `0` dòng là câu lệnh thành công hợp lệ (không tự rollback).
2. **Cloudflare D1 SQL Statements (`RETURNING`, `changes()`, Triggers):** `https://developers.cloudflare.com/d1/sql-api/sql-statements/` & SQLite Built-in Scalar Functions (`changes()` trả về số dòng bị thay đổi bởi câu lệnh `INSERT`/`UPDATE`/`DELETE` hoàn tất ngay liền trước đó trên cùng kết nối cơ sở dữ liệu).
3. **Cloudflare D1 Limits & Time Travel:** `https://developers.cloudflare.com/d1/platform/limits/`, `https://developers.cloudflare.com/d1/platform/pricing/` & `https://developers.cloudflare.com/d1/reference/time-travel/`
4. **Firebase Verify ID Tokens & Pricing:** `https://firebase.google.com/docs/auth/admin/verify-id-tokens`, `https://firebase.google.com/pricing`, `https://firebase.google.com/docs/auth/limits` & `https://cloud.google.com/identity-platform/pricing`
5. **JOSE Header Parameters & JWT Claims Standards:** IETF RFC 7515 (JSON Web Signature — Section 4 JOSE Header) & IETF RFC 7519 (JSON Web Token — Section 4 JWT Claims).

---

## 5. Kết quả Rà soát Số lượng Bảng trong Data Model

Qua kiểm tra chi tiết từng bảng trong `docs/DATA_MODEL_PROPOSAL.md`, danh sách thực tế gồm chính xác **20 bảng tổng cộng**:

| STT Bảng | Tên Bảng | Phân nhóm | Loại bảng |
|---|---|---|---|
| **Bảng 0** | `system_settings` | 3.0. Trạng thái Hệ thống (`System State`) | **1 bảng quản lý trạng thái hệ thống** |
| **Bảng 1** | `app_users` | 3.1. Định danh & Người dùng | Bảng nghiệp vụ (1/19) |
| **Bảng 2** | `user_identities` | 3.1. Định danh & Người dùng | Bảng nghiệp vụ (2/19) |
| **Bảng 3** | `classes` | 3.2. Lớp học, Accept List & Yêu cầu truy cập | Bảng nghiệp vụ (3/19) |
| **Bảng 4** | `email_allowlist` | 3.2. Lớp học, Accept List & Yêu cầu truy cập | Bảng nghiệp vụ (4/19) |
| **Bảng 5** | `class_memberships` | 3.2. Lớp học, Accept List & Yêu cầu truy cập | Bảng nghiệp vụ (5/19) |
| **Bảng 6** | `access_requests` | 3.2. Lớp học, Accept List & Yêu cầu truy cập | Bảng nghiệp vụ (6/19) |
| **Bảng 7** | `courses` | 3.3. Nội dung Học tập & Ngân hàng Câu hỏi | Bảng nghiệp vụ (7/19) |
| **Bảng 8** | `course_classes` | 3.3. Nội dung Học tập & Ngân hàng Câu hỏi | Bảng nghiệp vụ (8/19) |
| **Bảng 9** | `chapters` | 3.3. Nội dung Học tập & Ngân hàng Câu hỏi | Bảng nghiệp vụ (9/19) |
| **Bảng 10** | `lessons` | 3.3. Nội dung Học tập & Ngân hàng Câu hỏi | Bảng nghiệp vụ (10/19) |
| **Bảng 11** | `topics` | 3.3. Nội dung Học tập & Ngân hàng Câu hỏi | Bảng nghiệp vụ (11/19) |
| **Bảng 12** | `questions` | 3.3. Nội dung Học tập & Ngân hàng Câu hỏi | Bảng nghiệp vụ (12/19) |
| **Bảng 13** | `question_options` | 3.3. Nội dung Học tập & Ngân hàng Câu hỏi | Bảng nghiệp vụ (13/19) |
| **Bảng 14** | `exam_sessions` | 3.4. Lượt làm bài, Autosave, Chấm điểm & Thi | Bảng nghiệp vụ (14/19) |
| **Bảng 15** | `attempts` | 3.4. Lượt làm bài, Autosave, Chấm điểm & Thi | Bảng nghiệp vụ (15/19) |
| **Bảng 16** | `attempt_items` | 3.4. Lượt làm bài, Autosave, Chấm điểm & Thi | Bảng nghiệp vụ (16/19) |
| **Bảng 17** | `attempt_responses` | 3.4. Lượt làm bài, Autosave, Chấm điểm & Thi | Bảng nghiệp vụ (17/19) |
| **Bảng 18** | `attempt_results` | 3.4. Lượt làm bài, Autosave, Chấm điểm & Thi | Bảng nghiệp vụ (18/19) |
| **Bảng 19** | `audit_logs` | 3.5. Kiểm toán Hệ thống (`Append-Only Audit Trail`) | Bảng nghiệp vụ (19/19) |

- **Tổng kết chuẩn hóa:** **20 bảng tổng cộng = 19 bảng nghiệp vụ (Bảng 1 → Bảng 19) + 1 bảng quản lý trạng thái hệ thống (`system_settings` — Bảng 0)**. Đã đồng bộ 100% trên toàn bộ tài liệu mà không thay đổi tên bảng hay cấu trúc dữ liệu.

---

## 6. Kết quả Rà soát & Chuẩn hóa Thuật ngữ JWT

Đã chuẩn hóa thống nhất trên toàn bộ tài liệu cách phân loại theo đúng chuẩn RFC 7515 (JWS) và RFC 7519 (JWT):

1. **2 JOSE Header Parameters:**
   - `alg` (`"RS256"`)
   - `kid` (khớp Key ID đang hoạt động tại Google SecureToken JWKS)
2. **9 JWT Payload Claims:**
   - `iss` (`https://securetoken.google.com/<FIREBASE_PROJECT_ID>`)
   - `aud` (`<FIREBASE_PROJECT_ID>`)
   - `exp` (thời điểm hết hạn ở tương lai, vòng đời 3.600 giây)
   - `iat` (thời điểm phát hành ở quá khứ)
   - `auth_time` (thời điểm đăng nhập thực tế ở quá khứ, `auth_time <= iat + clockSkew`)
   - `sub` (chuỗi Firebase UID khác rỗng, tối đa 128 ký tự)
   - `email` (chuỗi email hợp lệ sau chuẩn hóa lowercase)
   - `email_verified` (`true`)
   - `firebase.sign_in_provider` (`"google.com"`)
3. **Tổng số Fields/Parameters và Validation Checks:**
   - **Tổng cộng 11 fields/parameters được kiểm tra** (`2 JOSE header parameters + 9 JWT payload claims`).
   - Được tổ chức thành **10 điều kiện kiểm tra (10 validation checks)**, trong đó 2 payload claims `email` và `email_verified` được nhóm thành **Check #9 (Verified Email Identity Check)** vì chuỗi `email` chỉ có hiệu lực định danh khi đi kèm `email_verified === true` trong cùng một phép kiểm tra nguyên tử.

---

## 7. Kết quả Kiểm tra Hồi quy Toàn bộ Tài liệu (Documentation Regression Review)

| Nhóm kiểm tra | Nội dung đối soát trên cả 10 tệp Markdown (`README.md` + 9 tệp `docs/`) | Kết quả |
|---|---|---|
| **A. Kiến trúc** | • Nhất quán kiến trúc **Firebase Authentication (Standard Spark) + Cloudflare Workers (Static Assets + Worker API) + Cloudflare D1**.<br>• Phân biệt rõ Standard Firebase Auth trên Spark với Identity Platform trên Spark (3.000 DAU/ngày) và Blaze (50.000 MAU/tháng). | **PASS (100% Nhất quán)** |
| **B. Free-tier** | • Số liệu chính xác theo nguồn chính thức xác minh ngày `2026-12-04`: Workers Static Assets unlimited; Worker API 100k req/ngày; D1 5M rows read/ngày, 100k rows written/ngày, 500 MB/DB, 5 GB/account, 10 DBs, 7 ngày Time Travel, **50 queries/invocation trên Free** vs **1.000 trên Paid** (`db.batch()` tính là 1 query). | **PASS (100% Nhất quán)** |
| **C. Security** | • Xác minh đủ **11 fields/parameters (2 JOSE header parameters + 9 JWT payload claims) qua 10 validation checks**.<br>• Kiểm tra `app_users.account_status` trực tiếp từ D1 trên mỗi request (khắc phục giới hạn stateless 1h của JWT).<br>• One-Time Owner Bootstrap không race condition (`UPDATE app_users` trước → `INSERT system_settings` khi `changes() = 1` → `INSERT audit_logs` khi `changes() = 1` + SQLite Triggers).<br>• Append-only `audit_logs` ở cả API và SQLite Triggers.<br>• Parameterized queries cho giá trị dữ liệu + strict whitelisting cho định danh cột/sắp xếp.<br>• Same-origin CORS whitelist, HSTS `max-age=31536000` an toàn cho subdomain `quiz.tdy.io.vn`, và CSP đầy đủ. | **PASS (100% Nhất quán)** |
| **D. Database** | • Thống nhất **20 bảng tổng cộng = 19 bảng nghiệp vụ + 1 bảng quản lý trạng thái hệ thống (`system_settings`)**.<br>• Đầy đủ PK, FK, Unique Constraints, Partial Unique Index, Monotonic Upsert và Append-Only / Bootstrap Triggers. | **PASS (100% Nhất quán)** |
| **E. Roadmap & Performance** | • B.1 gồm Slices 1–8 (CRUD câu hỏi trên web + CSV/JSON import, Practice Mode cho ~10 bài); B.2 gồm Slices 9–10 (Exam Mode + tùy chọn `.xlsx`).<br>• Kế hoạch Load Test **50 / 100 / 150 CCU** giữ nguyên trạng thái `PENDING (Chưa chạy — sẽ thực hiện ở Phase B.1)`, không ghi nhận kết quả kiểm thử chưa thực hiện. | **PASS (100% Nhất quán)** |
| **F. Backup & Recovery** | • Tách biệt rõ **D1 Time Travel (7 ngày PITR)** với **SQL export dài hạn (`wrangler d1 export`)** lưu độc lập ngoài D1, kèm Recovery Runbook và quy trình diễn tập Restore Testing Drill trước khi vận hành chính thức. | **PASS (100% Nhất quán)** |

---

## 8. Danh sách File Thay đổi trong Phase B.0.2

Chỉ các tệp tài liệu Markdown trong phạm vi cho phép được cập nhật/tạo mới:

1. `docs/PRODUCTION_SECURITY_MODEL.md` — Cập nhật thiết kế chi tiết One-Time Owner Bootstrap không race condition (SQL 3 câu lệnh theo `changes() = 1` + 3 triggers trên `system_settings` + bảng phân tích 5 kịch bản biên), chuẩn hóa 11 fields/parameters (2 JOSE header parameters + 9 JWT payload claims qua 10 validation checks), và sơ đồ 20 bảng.
2. `docs/DATA_MODEL_PROPOSAL.md` — Chuẩn hóa tổng số **20 bảng tổng cộng = 19 bảng nghiệp vụ (Bảng 1–19) + 1 bảng quản lý trạng thái hệ thống (`system_settings` — Bảng 0)**, cập nhật sơ đồ ER 20 bảng và đặc tả Bảng 0 `system_settings`.
3. `docs/ARCHITECTURE_OPTIONS.md` — Chuẩn hóa bảng 11 fields/parameters của Firebase ID Token (2 JOSE header parameters + 9 JWT payload claims), sơ đồ 20 bảng D1 và mô tả One-Time Owner Bootstrap.
4. `docs/PRODUCTION_REQUIREMENTS.md` — Đồng bộ luồng One-Time Owner Bootstrap không race condition, thuật ngữ 11 fields/parameters của JWT và bảng quyết định `DEC-01`..`DEC-06`.
5. `docs/ARCHITECTURE_DECISION_RECORD.md` — Đồng bộ `ADR-001` lên bản hoàn thiện Phase B.0.2 (20 bảng, 11 fields/parameters JWT, One-Time Owner Bootstrap không race condition).
6. `docs/PRODUCTION_ROADMAP.md` — Đồng bộ Slice 1, chiến lược kiểm thử 20 bảng, checklist Release Gate và giữ nguyên bảng Load Test 50/100/150 CCU ở trạng thái `PENDING`.
7. `docs/FREE_TIER_OPTIONS.md` — Đồng bộ tiêu đề phiên bản Phase B.0.2.
8. `docs/PHASE_B0_1_REVIEW_REPORT.md` — Đồng bộ chú thích tham chiếu chéo sang bản vá cuối Phase B.0.2.
9. `README.md` — Cập nhật mục lục tài liệu Mục 6 để liên kết tới `docs/PHASE_B0_2_REVIEW_REPORT.md` và phản ánh đúng 20 bảng / 11 fields JWT.
10. `docs/PHASE_B0_2_REVIEW_REPORT.md` — **(Tạo mới)** Báo cáo hoàn thành và nghiệm thu Phase B.0.2.

---

## 9. Kết quả Kiểm tra Scope & Bảng Nghiệm thu Tiêu chí `B02-01` → `B02-10`

### 9.1. Kiểm tra Tuân thủ Phạm vi (Scope Control)
- Thay đổi trong `src/`: **0 tệp** (Giữ nguyên 100%).
- Thay đổi trong `tests/`: **0 tệp** (Giữ nguyên 100%).
- Thay đổi `package.json`, `bun.lock`, cấu hình build: **0 tệp** (Giữ nguyên 100%).
- Thêm SQL migration thực tế hoặc kết nối dịch vụ đám mây: **Không có** (Đúng quy định Documentation-only).
- Kiểm tra hồi quy kỹ thuật ứng dụng Demo MVP:
  - `bun run lint` (`tsc --noEmit`): **PASS (0 lỗi)**.
  - `bun run test` (`tsx --test tests/unit/*.test.ts`): **PASS (18/18 tests)**.
  - `bun run build` (`vite build`): **PASS**.

### 9.2. Bảng Đánh giá 10 Tiêu chí Nghiệm thu Phase B.0.2

| ID | Tiêu chí | Kết quả đạt được | Trạng thái |
|---|---|---|---|
| **B02-01** | **Owner Bootstrap** | Đã loại bỏ hoàn toàn race condition và lỗi zero-row `UPDATE`: `UPDATE app_users` có điều kiện chạy trước tiên; không bao giờ tạo marker `'owner_bootstrapped'` khi chưa có Owner hợp lệ. | **PASS** |
| **B02-02** | **Atomicity** | Marker `'owner_bootstrapped'`, `UPDATE app_users` và bản ghi `audit_logs` thực thi trong cùng 1 transaction `db.batch()` với điều kiện dây chuyền `changes() = 1` + trigger `trg_system_settings_owner_bootstrap_guard`. | **PASS** |
| **B02-03** | **Concurrency** | Đã mô tả và kiểm chứng đầy đủ logic thực thi tuần tự cho 2 request bootstrap đồng thời, trường hợp đã có Owner, tài khoản bị khóa `'blocked'`, lỗi giữa chừng và thu hồi quyền về sau. | **PASS** |
| **B02-04** | **Table count** | Tất cả tài liệu đã thống nhất chính xác: **20 bảng tổng cộng = 19 bảng nghiệp vụ (Bảng 1–19) + 1 bảng quản lý trạng thái hệ thống (`system_settings` — Bảng 0)**. | **PASS** |
| **B02-05** | **JWT terminology** | Phân biệt rõ **2 JOSE header parameters** (`alg`, `kid`) và **9 JWT payload claims** (`iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified`, `firebase.sign_in_provider`) = **11 fields/parameters** (thực thi qua 10 validation checks). | **PASS** |
| **B02-06** | **Documentation consistency** | Không còn bất kỳ mâu thuẫn nào giữa `README.md`, `ADR-001`, `PRODUCTION_SECURITY_MODEL.md`, `DATA_MODEL_PROPOSAL.md`, `ARCHITECTURE_OPTIONS.md`, `PRODUCTION_REQUIREMENTS.md`, `PRODUCTION_ROADMAP.md`, `FREE_TIER_OPTIONS.md` và các Review Reports. | **PASS** |
| **B02-07** | **Free-tier** | Toàn bộ số liệu Free-tier đều có nguồn chính thức xác minh ngày `2026-12-04`, không phát sinh số liệu suy diễn. | **PASS** |
| **B02-08** | **Roadmap** | Giữ nguyên phạm vi B.1 (Practice Mode, Web CRUD + CSV/JSON, Load Test 50/100/150 CCU ở trạng thái `PENDING`) và B.2 (Exam Mode, tùy chọn `.xlsx`). | **PASS** |
| **B02-09** | **Scope control** | Không có bất kỳ thay đổi nào đối với source code, dependency, lockfile hoặc migration. | **PASS** |
| **B02-10** | **Git hygiene** | Mọi thay đổi trong workspace chỉ nằm ở 10 tệp Markdown thuộc phạm vi tài liệu; báo cáo trung thực trạng thái `.git` của môi trường container ở Mục 10 dưới đây. | **PASS (Cần đồng bộ Git ngoài container)** |

---

## 10. Trạng thái Git Branch / Commit

- Qua kiểm tra thực tế tại thư mục gốc workspace (`/app/applet`) bằng lệnh `git status`, môi trường container hiện tại không chứa thư mục `.git` (`fatal: not a git repository (or any of the parent directories): .git`).
- Do đó, tuân thủ nghiêm ngặt quy định tại Mục 9 của đề bài: chúng tôi **không giả vờ đã tạo branch hay commit trong container**, mà đã hoàn tất chỉnh sửa sạch sẽ trên 10 tệp Markdown trong workspace.
- **Hướng dẫn đồng bộ lên GitHub repository (`rinaheart/tdyquiz-demo`):** Khi đồng bộ về máy cục bộ có `.git`, tạo branch `docs/phase-b0-2-final-fixes` và chỉ commit đúng 10 tệp Markdown liệt kê tại Mục 8 (`README.md` và 9 tệp trong `docs/`).

---

## 11. Các Vấn đề Còn Tồn tại (Open Items)

- **Không còn bất kỳ lỗi thiết kế, lỗi bảo mật hay mâu thuẫn tài liệu nào trong bộ tài liệu Phase B.0 / B.0.1 / B.0.2.**
- Các hạng mục thực nghiệm thuộc phạm vi **Phase B.1** (chưa thực hiện ở giai đoạn tài liệu B.0.2) tiếp tục được đánh dấu rõ là **`PENDING (Phase B.1)`**:
  1. Thực thi Load Test thực tế ở 3 mốc **50 / 100 / 150 CCU** trên Staging Worker + D1 (`docs/PRODUCTION_ROADMAP.md` — Mục 3.3).
  2. Thực thi diễn tập xuất backup `wrangler d1 export` và khôi phục thử nghiệm (`Restore Testing Drill`) trên instance D1 thực tế (`docs/DATA_MODEL_PROPOSAL.md` — Mục 4.4).

---

## 12. Kết luận Bắt buộc (Mandatory Conclusion)

- **Trạng thái nghiệm thu Phase B.0.2:** **`PASS`** (Hoàn thành 100% mục tiêu sửa lỗi tài liệu và kiểm tra hồi quy).
- **1. B.0.2 đã đủ điều kiện đóng hay chưa?**
  **ĐÃ ĐỦ ĐIỀU KIỆN ĐÓNG.** Cả 3 lỗi kỹ thuật (race condition/zero-row update trong One-Time Owner Bootstrap, số lượng 20 bảng trong Data Model, và thuật ngữ 2 JOSE header parameters + 9 JWT payload claims = 11 fields/parameters) đã được sửa triệt để và đồng bộ nhất quán trên toàn bộ 10 tệp tài liệu.
- **2. Có thể phê duyệt kiến trúc để chuyển sang Phase B.1 hay chưa?**
  **CÓ THỂ PHÊ DUYỆT NGAY ĐỂ CHUYỂN SANG PHASE B.1.** Bộ tài liệu kiến trúc, mô hình bảo mật, thiết kế 20 bảng dữ liệu quan hệ và lộ trình 10 lát cắt dọc đã hoàn chỉnh, chặt chẽ và sẵn sàng để viết D1 SQL migration cùng Cloudflare Worker API ở Phase B.1.
- **3. Những quyết định nào vẫn cần người dùng xác nhận khi bắt đầu Phase B.1?**
  Người dùng chỉ cần xác nhận bảng quyết định `ARCH-01` và `DEC-01` → `DEC-06` trong `docs/ARCHITECTURE_DECISION_RECORD.md` (đặc biệt là cung cấp giá trị cấu hình `FIREBASE_PROJECT_ID` và địa chỉ email Google dùng cho `INITIAL_OWNER_EMAIL` ở `DEC-01`).
- **4. Có rủi ro bảo mật hoặc thiết kế nào chưa giải quyết không?**
  **KHÔNG còn rủi ro thiết kế hay lỗ hổng logic nào chưa được giải quyết ở mức kiến trúc.** Rủi ro vận hành thực tế duy nhất còn lại là thông lượng hàng đợi của Cloudflare D1 single-threaded Durable Object dưới tải đồng thời cao (100–150 CCU), vốn đã có kế hoạch đo kiểm thực nghiệm (**Performance Validation Plan**) và 3 phương án giảm tải dự phòng sẵn sàng trong `docs/PRODUCTION_ROADMAP.md` (Mục 3.4).
