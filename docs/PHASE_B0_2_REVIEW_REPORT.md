# Báo cáo Hoàn thiện Tài liệu Cuối cùng & Đánh giá Sẵn sàng Phase B.1 — Phase B.0.2 (`PHASE_B0_2_REVIEW_REPORT`)

**Dự án:** TdyQuiz (`https://github.com/rinaheart/tdyquiz-demo`)  
**Giai đoạn:** Phase B.0.2 — Final Documentation Fixes & Phase B.1 Readiness Review (Documentation-Only)  
**Ngày hoàn thành:** `2026-12-04`  
**Kiến trúc mục tiêu đã thống nhất:**
- **Frontend:** React 19 + Vite 8 + TypeScript (`strict: true`)
- **Authentication:** Firebase Authentication — Google Sign-In — Standard Spark Plan (`$0/tháng`)
- **Backend API & Hosting:** Cloudflare Workers (Workers Static Assets + Worker API `/api/*`) tại `https://quiz.tdy.io.vn`
- **Database:** Cloudflare D1 (Serverless SQLite Relational DB — **20 bảng tổng cộng = 19 bảng nghiệp vụ + 1 bảng quản lý trạng thái hệ thống `system_settings`**)
- **Quy mô MVP:** 1 môn học (~10 bài/chủ đề × ~50 câu = **~500 câu hỏi**), ~10 lớp × ~30 sinh viên = **~300 sinh viên**.

---

## 1. Executive Summary (Tóm tắt Điều hành)

Phase B.0.2 là giai đoạn rà soát và hoàn thiện tài liệu cuối cùng (**Documentation-only**) nhằm giải quyết triệt để các sai lệch kỹ thuật còn tồn tại sau đợt review Phase B.0.1, đồng thời thực hiện vòng rà soát cuối cùng (**Final Review & Phase B.1 Readiness**) trên toàn bộ 9 tài liệu kiến trúc và `README.md` trước khi mở khóa sang Phase B.1 (Production Implementation):

1. **Loại bỏ triệt để lỗi Race Condition / Zero-Row Update trong One-Time Owner Bootstrap:** Thay thế trình tự `INSERT marker -> UPDATE user -> INSERT audit` của B.0.1 (vốn có thể để lại marker `'owner_bootstrapped'` và audit log giả khi `UPDATE` ảnh hưởng `0` dòng vì SQLite không tự rollback cho `UPDATE 0 rows`) bằng trình tự điều kiện dây chuyền trong cùng một transaction `env.DB.batch([stmt1, stmt2, stmt3])`: chạy `UPDATE app_users ... WHERE ... RETURNING ...` trước tiên (Statement 1), tiếp theo dùng `INSERT INTO system_settings ... SELECT ... WHERE ... AND changes() = 1` (Statement 2) và `INSERT INTO audit_logs ... SELECT ... WHERE ... AND changes() = 1` (Statement 3), kết hợp với 3 SQLite Triggers bảo vệ bất biến trên bảng `system_settings`.
2. **Chuẩn hóa số lượng bảng trong Data Model:** Kiểm kê đầy đủ từ Bảng 0 (`system_settings`) đến Bảng 19 (`audit_logs`) và đồng bộ cách diễn đạt chính xác trên toàn bộ tài liệu: **20 bảng tổng cộng = 19 bảng nghiệp vụ (Bảng 1–19) + 1 bảng quản lý trạng thái hệ thống (`system_settings` — Bảng 0)**.
3. **Chuẩn hóa chính xác thuật ngữ cấu trúc JWT theo chuẩn RFC 7515 / RFC 7519 & Firebase ID Token:** Không gọi `firebase.sign_in_provider` là một top-level JWT claim độc lập. Phân loại chính xác thành:
   - **2 JOSE header parameters:** `alg`, `kid`.
   - **8 top-level JWT payload claims:** `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified`.
   - **1 nested field:** `firebase.sign_in_provider` (trường lồng bên trong top-level object claim `firebase`).
   - **Tổng cộng 11 fields/parameters được kiểm tra**, được thực thi thông qua **10 điều kiện kiểm tra (10 validation checks)** (trong đó `email` và `email_verified` được kiểm tra đồng thời tại Check #9 — Verified Email Identity Check).
4. **Phân định minh bạch giữa Thiết kế Đã Rà soát (Phase B.0.2) và Kiểm thử Thực nghiệm (`PENDING` cho Phase B.1):** Phân biệt rõ thiết kế logic SQL/Trigger của Owner Bootstrap và kiến trúc D1 đã được kiểm chứng ở mức đặc tả tài liệu với các bài kiểm thử tích hợp/đồng thời trên instance D1 thực tế (**Owner Bootstrap Integration & Concurrency Tests**) và bài kiểm thử tải (**Load Test 50 / 100 / 150 CCU**) hiện ở trạng thái **`PENDING`** và bắt buộc thực thi trong Phase B.1.

Toàn bộ source code (`src/`, `tests/`), cấu hình (`package.json`, `bun.lock`, `tsconfig.json`, `vite.config.ts`) được giữ nguyên tuyệt đối 100% (`tsc --noEmit` 0 lỗi, 18/18 unit tests PASS, production build PASS).

---

## 2. Danh sách Lỗi Đã Xử lý & Tinh chỉnh trong Phase B.0.2

| Mã lỗi | Hạng mục | Mô tả vấn đề trước khi hoàn thiện B.0.2 | Giải pháp đã áp dụng & Chuẩn hóa trong B.0.2 | Các tệp đã cập nhật |
|---|---|---|---|---|
| **FIX-B02-01** | **Race Condition & Zero-Row Update trong One-Time Owner Bootstrap** | B.0.1 dựa vào preflight `SELECT` rồi chạy `db.batch()` theo thứ tự: `(1) INSERT marker 'owner_bootstrapped' -> (2) UPDATE app_users -> (3) INSERT audit_logs`. Trong SQLite/D1, một lệnh `UPDATE` hợp lệ nhưng ảnh hưởng `0` dòng (`changes() = 0`) không phát sinh lỗi SQL và không làm transaction rollback. Do đó, nếu `UPDATE app_users` ảnh hưởng `0` dòng (do tài khoản không hợp lệ, bị khóa `'blocked'`, hoặc có một Owner khác vừa xuất hiện đồng thời), thì marker `'owner_bootstrapped'` và bản ghi `audit_logs` vẫn được commit, khiến hệ thống bị khóa bootstrap vĩnh viễn mà không có Owner nào. | • Bỏ phụ thuộc vào preflight `SELECT` cho tính đúng đắn.<br>• Đảo thứ tự trong `db.batch([stmt1, stmt2, stmt3])`: chạy `UPDATE app_users` có đầy đủ điều kiện (`account_status IN ('pending', 'active')`, `NOT EXISTS(owner)`, `NOT EXISTS('owner_bootstrapped')`) kèm `RETURNING` ở **Statement 1**.<br>• **Statement 2** (`INSERT INTO system_settings ... SELECT ... WHERE ... AND changes() = 1`) và **Statement 3** (`INSERT INTO audit_logs ... SELECT ... WHERE ... AND changes() = 1`) chỉ chèn dòng khi câu lệnh liền trước thực sự biến đổi đúng 1 dòng.<br>• Bổ sung 3 SQLite Triggers trên `system_settings` (`trg_system_settings_owner_bootstrap_guard`, `no_delete`, `no_update`). | `PRODUCTION_SECURITY_MODEL.md`, `DATA_MODEL_PROPOSAL.md`, `PRODUCTION_REQUIREMENTS.md`, `ARCHITECTURE_OPTIONS.md`, `ARCHITECTURE_DECISION_RECORD.md`, `PRODUCTION_ROADMAP.md`, `PHASE_B0_1_REVIEW_REPORT.md` |
| **FIX-B02-02** | **Sai lệch số lượng bảng trong Data Model (19 vs 20 bảng)** | Sau khi bổ sung Bảng 0 (`system_settings`) trong B.0.1 bên cạnh Bảng 1–19 (các bảng nghiệp vụ, kết thúc ở Bảng 19 `audit_logs`), phần mở đầu của `DATA_MODEL_PROPOSAL.md` và `README.md` vẫn ghi tổng số là *"19 bảng"*. | • Kiểm kê lại toàn bộ danh sách 20 bảng từ Bảng 0 đến Bảng 19.<br>• Chuẩn hóa cách diễn đạt thống nhất trên mọi tài liệu: **20 bảng tổng cộng = 19 bảng nghiệp vụ (Bảng 1–19) + 1 bảng quản lý trạng thái hệ thống (`system_settings` — Bảng 0)**.<br>• Không thêm/bớt hay đổi tên bất kỳ bảng nào. | `DATA_MODEL_PROPOSAL.md`, `PRODUCTION_SECURITY_MODEL.md`, `ARCHITECTURE_OPTIONS.md`, `PRODUCTION_REQUIREMENTS.md`, `ARCHITECTURE_DECISION_RECORD.md`, `PRODUCTION_ROADMAP.md`, `PHASE_B0_1_REVIEW_REPORT.md`, `README.md` |
| **FIX-B02-03** | **Chuẩn hóa thuật ngữ JOSE Header Parameters, Top-Level JWT Payload Claims & Nested Field `firebase.sign_in_provider`** | B.0.1 dùng cụm từ *"10 claims"*, sau đó bản nháp đầu B.0.2 gọi gộp `firebase.sign_in_provider` chung vào *"9 JWT payload claims"* như thể nó là một top-level claim độc lập. Trong cấu trúc JSON thực tế của Firebase ID Token, `firebase` mới là top-level object claim còn `firebase.sign_in_provider` là một nested field bên trong `firebase`. | • Chuẩn hóa thuật ngữ chính xác tuyệt đối trên toàn bộ tài liệu:<br>  - **2 JOSE header parameters:** `alg`, `kid`.<br>  - **8 top-level JWT payload claims:** `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified`.<br>  - **1 nested field:** `firebase.sign_in_provider` (bên trong object claim `firebase`).<br>  - **Tổng cộng 11 fields/parameters được kiểm tra**, được thực thi qua **10 điều kiện kiểm tra (10 validation checks)**, trong đó `email` và `email_verified` được nhóm thành Check #9 (Verified Email Identity Check). | `PRODUCTION_SECURITY_MODEL.md`, `ARCHITECTURE_OPTIONS.md`, `PRODUCTION_REQUIREMENTS.md`, `ARCHITECTURE_DECISION_RECORD.md`, `PRODUCTION_ROADMAP.md`, `DATA_MODEL_PROPOSAL.md`, `PHASE_B0_1_REVIEW_REPORT.md`, `PHASE_B0_2_REVIEW_REPORT.md`, `README.md` |

---

## 3. Rà soát Thiết kế One-Time Owner Bootstrap (Chi tiết Kỹ thuật & Đối chiếu 8 Tiêu chí)

### 3.1. Điều kiện Trước Bootstrap (Pre-Bootstrap Conditions)
Quy trình bootstrap không có bất kỳ endpoint công khai nào để tự đăng ký, mà chỉ được đánh giá nội bộ trong luồng khởi tạo phiên xác thực (`GET /api/auth/session`) khi:
1. Firebase ID Token gửi lên đã vượt qua toàn bộ **10 Validation Checks (11 fields/parameters: 2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field `firebase.sign_in_provider`)**.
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
2. **Statement 2 — Conditional `INSERT INTO system_settings` (Chỉ chèn khi Statement 1 cập nhật đúng 1 dòng với `changes() = 1`):**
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
3. **Statement 3 — Conditional `INSERT INTO audit_logs` (Chỉ chèn khi Statement 2 vừa chèn đúng 1 dòng với `changes() = 1`):**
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

### 3.3. Bảng Đối chiếu 8 Tiêu chí Kỹ thuật của Owner Bootstrap

| STT | Tiêu chí rà soát | Kết quả đối chiếu thiết kế | Trạng thái |
|---|---|---|---|
| **1** | `UPDATE` có điều kiện chạy trước | **Statement 1** luôn là `UPDATE app_users ... WHERE id = ?1 AND email = ?2 AND account_status IN ('pending', 'active') AND NOT EXISTS (... owner) AND NOT EXISTS (... 'owner_bootstrapped') RETURNING ...`. | **ĐẠT (Verified in Design)** |
| **2** | `changes() = 1` kiểm soát marker `INSERT` | **Statement 2** sử dụng `INSERT INTO system_settings ... SELECT ... FROM app_users u WHERE u.id = ?1 AND u.email = ?2 AND u.system_role = 'owner' AND u.account_status = 'active' AND changes() = 1`. Theo `sqlite.org/c3ref/changes.html`, `changes()` trả về số dòng thay đổi bởi câu lệnh DML top-level liền trước (Statement 1). Nếu Statement 1 cập nhật `0` dòng (`changes() = 0`), Statement 2 không trả về dòng nào từ `SELECT` và không chèn marker. | **ĐẠT (Verified in Design)** |
| **3** | `changes() = 1` kiểm soát audit `INSERT` | **Statement 3** sử dụng `INSERT INTO audit_logs ... SELECT ... FROM app_users u INNER JOIN system_settings s ... WHERE ... AND changes() = 1`. Theo `sqlite.org/c3ref/changes.html`, các câu lệnh bên trong thân trigger `trg_system_settings_owner_bootstrap_guard` (vốn chỉ là `SELECT CASE ...` và ngay cả khi trigger có DML thì SQLite cũng cô lập ngữ cảnh `changes()` của trigger) không làm thay đổi giá trị `changes() = 1` của Statement 2. Nếu Statement 2 chèn `0` dòng (`changes() = 0`), Statement 3 cũng chèn `0` dòng. | **ĐẠT (Verified in Design)** |
| **4** | Trigger bảo vệ marker | Bảng `system_settings` có 3 triggers: `trg_system_settings_owner_bootstrap_guard` (`BEFORE INSERT`), `trg_system_settings_no_delete_bootstrap_marker` (`BEFORE DELETE`) và `trg_system_settings_no_update_bootstrap_marker` (`BEFORE UPDATE`). Theo `sqlite.org/lang_createtrigger.html`, `RAISE(ABORT, ...)` hủy bỏ câu lệnh vi phạm và làm transaction `db.batch()` của D1 rollback hoàn toàn. | **ĐẠT (Verified in Design)** |
| **5** | D1 batch transaction atomicity | Theo `developers.cloudflare.com/d1/worker-api/d1-database/`, `env.DB.batch([stmt1, stmt2, stmt3])` chạy tuần tự cả 3 câu lệnh trong cùng một SQLite transaction. Mọi lỗi SQL, lỗi khóa chính `PRIMARY KEY (key)` hoặc `RAISE(ABORT, ...)` đều rollback toàn bộ batch. | **ĐẠT (Verified in Design)** |
| **6** | Không phụ thuộc vào zero-row `UPDATE` rollback | Khi Statement 1 cập nhật `0` dòng, thiết kế không trông chờ SQLite tự rollback, mà dùng dây chuyền `u.system_role = 'owner' AND changes() = 1` ở Statement 2 và Statement 3 để biến toàn bộ batch thành một **no-op nguyên tử (`0, 0, 0` dòng thay đổi)**. | **ĐẠT (Verified in Design)** |
| **7** | Không tự động mở khóa tài khoản `'blocked'` | Mệnh đề `WHERE` của Statement 1 bắt buộc `account_status IN ('pending', 'active')`. Tài khoản đang có `account_status = 'blocked'` sẽ khiến Statement 1 trả về `0` dòng (`changes() = 0`), không được nâng quyền và không được mở khóa. | **ĐẠT (Verified in Design)** |
| **8** | Không bootstrap lại sau khi marker đã tồn tại | Một khi dòng `key = 'owner_bootstrapped'` đã tồn tại trong `system_settings`, mệnh đề `AND NOT EXISTS (SELECT 1 FROM system_settings WHERE key = 'owner_bootstrapped')` ở Statement 1 luôn là `FALSE` và các trigger `no_delete`/`no_update` ngăn xóa/sửa marker. Kể cả khi quyền Owner ban đầu bị thu hồi về sau, hệ thống không bao giờ tự động bootstrap lại. | **ĐẠT (Verified in Design)** |

### 3.4. Phân biệt Rõ Ranh giới: Thiết kế Logic Đã Rà soát (B.0.2) vs. Kiểm thử Thực nghiệm trên D1 (`PENDING` cho B.1)
- **Những gì ĐÃ được xác minh trong Phase B.0.2:** Tính đúng đắn về mặt logic SQL, ngữ nghĩa của hàm `changes()` và `BEFORE INSERT/UPDATE/DELETE` triggers theo tài liệu chính thức của SQLite và Cloudflare D1.
- **Những gì CHƯA được thực thi trong Phase B.0.2 (`PENDING`):** Vì Phase B.0.2 là giai đoạn **Documentation-only** (chưa tạo D1 database, chưa viết SQL migration và chưa viết Worker code), chúng tôi **chưa chạy kiểm thử tích hợp hay kiểm thử đồng thời (concurrency tests) trên instance D1 thực tế**. Toàn bộ bài kiểm thử thực nghiệm cho Owner Bootstrap được liệt kê rõ làm hạng mục bắt buộc trong **Phase B.1 (Slice 1)** tại Mục 11 dưới đây.

---

## 4. Cơ sở Kỹ thuật và Nguồn Tham khảo Chính thức (Xác minh: `2026-12-04`)

1. **Cloudflare D1 Worker API (`db.batch` Transaction Atomicity):** `https://developers.cloudflare.com/d1/worker-api/d1-database/` & `https://developers.cloudflare.com/d1/sql-api/transactions/` — Xác nhận `db.batch([...])` thực thi tuần tự các câu lệnh trong một SQLite transaction và tự động rollback khi có câu lệnh gặp lỗi SQL/constraint/trigger `RAISE(ABORT, ...)`, nhưng một lệnh `UPDATE` khớp `0` dòng là câu lệnh thành công hợp lệ (không tự rollback).
2. **Cloudflare D1 SQL Statements (`RETURNING`, `changes()`, Triggers):** `https://developers.cloudflare.com/d1/sql-api/sql-statements/`
3. **SQLite `changes()` Function Semantics:** `https://www.sqlite.org/c3ref/changes.html` — Xác nhận `changes()` trả về số dòng bị sửa đổi bởi câu lệnh `INSERT`, `UPDATE` hoặc `DELETE` hoàn tất ngay liền trước trên cùng kết nối cơ sở dữ liệu, và các thay đổi bên trong trigger có ngữ cảnh `changes()` riêng không làm sai lệch `changes()` của câu lệnh top-level bên ngoài.
4. **SQLite `CREATE TRIGGER` & `RAISE(ABORT, ...)` Semantics:** `https://www.sqlite.org/lang_createtrigger.html` — Xác nhận ngữ nghĩa `BEFORE INSERT / UPDATE / DELETE` triggers và cơ chế `RAISE(ABORT, ...)` khôi phục mọi thay đổi của câu lệnh hiện tại và hủy bỏ transaction đang mở.
5. **Cloudflare D1 Limits & Time Travel:** `https://developers.cloudflare.com/d1/platform/limits/`, `https://developers.cloudflare.com/d1/platform/pricing/` & `https://developers.cloudflare.com/d1/reference/time-travel/`
6. **Firebase Verify ID Tokens & Pricing:** `https://firebase.google.com/docs/auth/admin/verify-id-tokens`, `https://firebase.google.com/pricing`, `https://firebase.google.com/docs/auth/limits` & `https://cloud.google.com/identity-platform/pricing`
7. **JOSE Header Parameters & JWT Claims Standards:** IETF RFC 7515 (JSON Web Signature — Section 4 JOSE Header) & IETF RFC 7519 (JSON Web Token — Section 4 JWT Claims).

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

Đã rà soát toàn bộ các tệp Markdown có nội dung JWT và chuẩn hóa thống nhất theo đúng chuẩn RFC 7515 (JWS), RFC 7519 (JWT) và cấu trúc JSON của Firebase ID Token:

1. **2 JOSE Header Parameters:**
   - `alg` (`"RS256"`)
   - `kid` (khớp Key ID đang hoạt động tại Google SecureToken JWKS)
2. **8 Top-Level JWT Payload Claims:**
   - `iss` (`https://securetoken.google.com/<FIREBASE_PROJECT_ID>`)
   - `aud` (`<FIREBASE_PROJECT_ID>`)
   - `exp` (thời điểm hết hạn ở tương lai, vòng đời 3.600 giây)
   - `iat` (thời điểm phát hành ở quá khứ)
   - `auth_time` (thời điểm đăng nhập thực tế ở quá khứ, `auth_time <= iat + clockSkew`)
   - `sub` (chuỗi Firebase UID khác rỗng, tối đa 128 ký tự)
   - `email` (chuỗi email hợp lệ sau chuẩn hóa lowercase)
   - `email_verified` (`true`)
3. **1 Nested Field (bên trong top-level object claim `firebase`):**
   - `firebase.sign_in_provider` (`"google.com"`) — Tuyệt đối không gọi `firebase.sign_in_provider` là một top-level JWT claim độc lập.
4. **Tổng số Fields/Parameters và Validation Checks:**
   - **Tổng cộng 11 fields/parameters được kiểm tra** (`2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field firebase.sign_in_provider`).
   - Được tổ chức thành **10 điều kiện kiểm tra (10 validation checks)**, trong đó 2 top-level payload claims `email` và `email_verified` được nhóm thành **Check #9 (Verified Email Identity Check)** vì chuỗi `email` chỉ có hiệu lực định danh khi đi kèm `email_verified === true` trong cùng một phép kiểm tra nguyên tử.

---

## 7. Kết quả Kiểm tra Hồi quy Toàn bộ Tài liệu (Documentation Regression Review)

| Nhóm kiểm tra | Nội dung đối soát trên cả 10 tệp Markdown (`README.md` + 9 tệp `docs/`) | Kết quả |
|---|---|---|
| **A. Kiến trúc** | • Nhất quán kiến trúc **Firebase Authentication (Standard Spark) + Cloudflare Workers (Static Assets + Worker API) + Cloudflare D1**.<br>• Phân biệt rõ Standard Firebase Auth trên Spark với Identity Platform trên Spark (3.000 DAU/ngày) và Blaze (50.000 MAU/tháng). | **PASS (100% Nhất quán)** |
| **B. Free-tier** | • Số liệu chính xác theo nguồn chính thức xác minh ngày `2026-12-04`: Workers Static Assets unlimited; Worker API 100k req/ngày; D1 5M rows read/ngày, 100k rows written/ngày, 500 MB/DB, 5 GB/account, 10 DBs, 7 ngày Time Travel, **50 queries/invocation trên Free** vs **1.000 trên Paid** (`db.batch()` tính là 1 query). | **PASS (100% Nhất quán)** |
| **C. Security & JWT Terminology** | • Xác minh đủ **11 fields/parameters (2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field `firebase.sign_in_provider`) qua 10 validation checks**.<br>• Kiểm tra `app_users.account_status` trực tiếp từ D1 trên mỗi request (khắc phục giới hạn stateless 1h của JWT).<br>• One-Time Owner Bootstrap không race condition (`UPDATE app_users` trước → `INSERT system_settings` khi `changes() = 1` → `INSERT audit_logs` khi `changes() = 1` + SQLite Triggers), dẫn chiếu đầy đủ tài liệu Cloudflare D1 và SQLite (`c3ref/changes.html`, `lang_createtrigger.html`).<br>• Append-only `audit_logs` ở cả API và SQLite Triggers.<br>• Parameterized queries cho giá trị dữ liệu + strict whitelisting cho định danh cột/sắp xếp.<br>• Same-origin CORS whitelist, HSTS `max-age=31536000` an toàn cho subdomain `quiz.tdy.io.vn`, và CSP đầy đủ. | **PASS (100% Nhất quán)** |
| **D. Database** | • Thống nhất **20 bảng tổng cộng = 19 bảng nghiệp vụ + 1 bảng quản lý trạng thái hệ thống (`system_settings`)**.<br>• Đầy đủ PK, FK, Unique Constraints, Partial Unique Index, Monotonic Upsert và Append-Only / Bootstrap Triggers. | **PASS (100% Nhất quán)** |
| **E. Roadmap, Integration Tests & Performance** | • B.1 gồm Slices 1–8 (CRUD câu hỏi trên web + CSV/JSON import, Practice Mode cho ~10 bài); B.2 gồm Slices 9–10 (Exam Mode + tùy chọn `.xlsx`).<br>• Bổ sung danh mục 5 bài kiểm thử tích hợp/đồng thời bắt buộc cho Owner Bootstrap trong Phase B.1 (trạng thái `PENDING`).<br>• Kế hoạch Load Test **50 / 100 / 150 CCU** giữ nguyên trạng thái `PENDING (Chưa chạy — sẽ thực hiện ở Phase B.1)`, không ghi nhận kết quả kiểm thử chưa thực hiện. | **PASS (100% Nhất quán)** |
| **F. Backup & Recovery** | • Tách biệt rõ **D1 Time Travel (7 ngày PITR)** với **SQL export dài hạn (`wrangler d1 export`)** lưu độc lập ngoài D1, kèm Recovery Runbook và quy trình diễn tập Restore Testing Drill trước khi vận hành chính thức. | **PASS (100% Nhất quán)** |

---

## 8. Danh sách File Đã Kiểm tra và Cập nhật trong Phase B.0.2

Chỉ các tệp tài liệu Markdown trong phạm vi cho phép được cập nhật:

1. `docs/PRODUCTION_SECURITY_MODEL.md` — Chuẩn hóa 11 fields/parameters (`2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field firebase.sign_in_provider` qua 10 validation checks), bổ sung nguồn tham chiếu chính thức SQLite (`c3ref/changes.html`, `lang_createtrigger.html`) cho One-Time Owner Bootstrap và làm rõ ranh giới giữa thiết kế đã rà soát với kiểm thử thực nghiệm `PENDING` trên D1 ở Phase B.1.
2. `docs/DATA_MODEL_PROPOSAL.md` — Chuẩn hóa tổng số **20 bảng tổng cộng = 19 bảng nghiệp vụ (Bảng 1–19) + 1 bảng quản lý trạng thái hệ thống (`system_settings` — Bảng 0)**, cập nhật thuật ngữ JWT, bổ sung nguồn tham chiếu SQLite chính thức và ghi chú kiểm thử tích hợp/đồng thời `PENDING` cho Phase B.1 tại Mục 3.0.
3. `docs/ARCHITECTURE_OPTIONS.md` — Chuẩn hóa bảng 11 fields/parameters của Firebase ID Token (ghi rõ từng dòng `Top-Level JWT Payload Claim (1/8..8/8)` và `Nested Field (1/1 — bên trong object claim firebase)` cho `firebase.sign_in_provider`), sơ đồ 20 bảng D1 và mô tả One-Time Owner Bootstrap.
4. `docs/PRODUCTION_REQUIREMENTS.md` — Đồng bộ luồng One-Time Owner Bootstrap không race condition, thuật ngữ `2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field firebase.sign_in_provider` và bảng quyết định `DEC-01`..`DEC-06`.
5. `docs/ARCHITECTURE_DECISION_RECORD.md` — Đồng bộ `ADR-001` với thuật ngữ chuẩn `2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field firebase.sign_in_provider` (11 fields/parameters qua 10 validation checks), 20 bảng dữ liệu và One-Time Owner Bootstrap không race condition.
6. `docs/PRODUCTION_ROADMAP.md` — Đồng bộ Slice 1 và Mục 4.1–4.2 với thuật ngữ JWT chuẩn, bổ sung 5 bài kiểm thử tích hợp/đồng thời bắt buộc cho Owner Bootstrap trong Phase B.1 và giữ nguyên bảng Load Test 50/100/150 CCU ở trạng thái `PENDING`.
7. `docs/FREE_TIER_OPTIONS.md` — Đã kiểm tra và xác nhận đồng bộ phiên bản Phase B.0.2.
8. `docs/PHASE_B0_1_REVIEW_REPORT.md` — Đồng bộ thuật ngữ `2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field firebase.sign_in_provider` và bổ sung liên kết tài liệu SQLite chính thức.
9. `README.md` — Cập nhật mục lục tài liệu Mục 6 để phản ánh chính xác `2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field firebase.sign_in_provider = 11 fields/parameters` qua 10 validation checks.
10. `docs/PHASE_B0_2_REVIEW_REPORT.md` — Cập nhật báo cáo rà soát cuối cùng Phase B.0.2 & đánh giá điều kiện sẵn sàng cho Phase B.1.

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
| **B02-01** | **Owner Bootstrap** | Thiết kế SQL/Trigger đã loại bỏ lỗi zero-row `UPDATE`: `UPDATE app_users` có điều kiện chạy trước tiên; không tạo marker `'owner_bootstrapped'` khi chưa có Owner hợp lệ. Kiểm thử thực nghiệm trên D1 được chuyển giao rõ sang Phase B.1 (`PENDING`). | **PASS (Design Verified / Runtime Tests Pending in B.1)** |
| **B02-02** | **Atomicity** | Marker `'owner_bootstrapped'`, `UPDATE app_users` và bản ghi `audit_logs` thực thi trong cùng 1 transaction `db.batch()` với điều kiện dây chuyền `changes() = 1` + trigger `trg_system_settings_owner_bootstrap_guard`. | **PASS** |
| **B02-03** | **Concurrency** | Đã phân tích logic thực thi tuần tự trên D1 cho 2 request đồng thời, trường hợp đã có Owner, tài khoản bị khóa `'blocked'`, lỗi giữa chừng và thu hồi quyền về sau; đồng thời định nghĩa bộ test tích hợp bắt buộc cho Phase B.1. | **PASS (Design Verified / Concurrency Tests Pending in B.1)** |
| **B02-04** | **Table count** | Tất cả tài liệu đã thống nhất chính xác: **20 bảng tổng cộng = 19 bảng nghiệp vụ (Bảng 1–19) + 1 bảng quản lý trạng thái hệ thống (`system_settings` — Bảng 0)**. | **PASS** |
| **B02-05** | **JWT terminology** | Phân biệt chính xác **2 JOSE header parameters** (`alg`, `kid`), **8 top-level JWT payload claims** (`iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified`) và **1 nested field** (`firebase.sign_in_provider` bên trong object claim `firebase`) = **11 fields/parameters** (thực thi qua **10 validation checks**). | **PASS** |
| **B02-06** | **Documentation consistency** | Không còn bất kỳ mâu thuẫn nào giữa `README.md`, `ADR-001`, `PRODUCTION_SECURITY_MODEL.md`, `DATA_MODEL_PROPOSAL.md`, `ARCHITECTURE_OPTIONS.md`, `PRODUCTION_REQUIREMENTS.md`, `PRODUCTION_ROADMAP.md`, `FREE_TIER_OPTIONS.md` và các Review Reports. | **PASS** |
| **B02-07** | **Free-tier** | Toàn bộ số liệu Free-tier đều có nguồn chính thức xác minh ngày `2026-12-04`, không phát sinh số liệu suy diễn. | **PASS** |
| **B02-08** | **Roadmap** | Giữ nguyên phạm vi B.1 (Practice Mode, Web CRUD + CSV/JSON, Load Test 50/100/150 CCU ở trạng thái `PENDING`) và B.2 (Exam Mode, tùy chọn `.xlsx`). | **PASS** |
| **B02-09** | **Scope control** | Không có bất kỳ thay đổi nào đối với source code, dependency, lockfile hoặc migration. | **PASS** |
| **B02-10** | **Git hygiene** | Mọi thay đổi trong workspace chỉ nằm ở các tệp Markdown thuộc phạm vi tài liệu; báo cáo trung thực trạng thái `.git` của môi trường container ở Mục 10 dưới đây. | **PASS (Cần đồng bộ Git ngoài container)** |

---

## 10. Trạng thái Git Branch / Commit

- Qua kiểm tra thực tế tại thư mục gốc workspace (`/app/applet`) bằng lệnh `git status`, môi trường container hiện tại không chứa thư mục `.git` (`fatal: not a git repository (or any of the parent directories): .git`).
- Do đó, tuân thủ nghiêm ngặt quy định không giả định `.git` tồn tại: chúng tôi báo cáo trung thực trạng thái workspace và chỉ chỉnh sửa đúng các tệp Markdown tài liệu được phép.
- **Hướng dẫn đồng bộ lên GitHub repository (`rinaheart/tdyquiz-demo`):** Khi đồng bộ về môi trường máy cục bộ có `.git` (trên nhánh `docs/phase-b0-2-final-fixes` sau commit `7907b43897e1abb05df6e147f89eb2cf0a03bea8`), chỉ stage và commit các tệp Markdown trong `README.md` và `docs/`.

---

## 11. Các Hạng mục Chuyển giao Bắt buộc sang Phase B.1 (Carry-Over & Mandatory Verification Items)

Để phân biệt minh bạch giữa **thiết kế kiến trúc/logic đã được rà soát xong ở Phase B.0.2** và **các kiểm chứng thực nghiệm chưa chạy (`PENDING`)**, các hạng mục sau đây được chuyển giao bắt buộc sang **Phase B.1**:

1. **Bộ Kiểm thử Tích hợp & Đồng thời cho One-Time Owner Bootstrap trên Cloudflare D1 (`PENDING — Bắt buộc tại Phase B.1 Slice 1`):**
   - `TEST-OB-01 (First valid owner bootstrap):` Tài khoản khớp `INITIAL_OWNER_EMAIL` có trạng thái `'pending'` hoặc `'active'` đăng nhập lần đầu khi chưa có Owner và chưa có marker `'owner_bootstrapped'` → nâng quyền thành `system_role = 'owner', account_status = 'active'`, chèn đúng 1 dòng `'owner_bootstrapped'` vào `system_settings` và 1 dòng `'OWNER_BOOTSTRAPPED'` vào `audit_logs` (`1, 1, 1` dòng).
   - `TEST-OB-02 (Concurrent bootstrap attempts):` Gửi đồng thời nhiều request bootstrap cho cùng `INITIAL_OWNER_EMAIL` trên instance D1 → chỉ đúng 1 transaction đầu tiên thực hiện nâng quyền và ghi marker/audit (`1, 1, 1` dòng); các transaction đến sau kết thúc dưới dạng no-op nguyên tử (`0, 0, 0` dòng), không lỗi 500 và không tạo bản ghi audit trùng.
   - `TEST-OB-03 (Target user is 'blocked' or missing):` Khi tài khoản khớp `INITIAL_OWNER_EMAIL` đang có `account_status = 'blocked'` (hoặc chưa tồn tại bản ghi `app_users`) → Statement 1 cập nhật `0` dòng (`changes() = 0`), tuyệt đối không mở khóa tài khoản `'blocked'`, không chèn marker `'owner_bootstrapped'` mồ côi và không ghi `audit_logs`.
   - `TEST-OB-04 (No re-bootstrap after owner revocation):` Sau khi đã bootstrap thành công, giả lập thu hồi quyền Owner của tài khoản ban đầu (`system_role = 'teacher'` hoặc `'student'`) rồi đăng nhập lại bằng `INITIAL_OWNER_EMAIL` → marker `'owner_bootstrapped'` vẫn tồn tại (và các trigger `no_delete` / `no_update` chặn mọi thao tác xóa/sửa marker), hệ thống không bao giờ tự động nâng quyền Owner lại.
   - `TEST-OB-05 (Trigger invariant enforcement):` Thử chèn trực tiếp dòng `key = 'owner_bootstrapped'` vào `system_settings` khi không có Owner tương ứng trong `app_users` → trigger `trg_system_settings_owner_bootstrap_guard` kích hoạt `RAISE(ABORT, ...)` và rollback transaction.
2. **Thực thi Kế hoạch Kiểm thử Tải Thực nghiệm (`Performance Validation Plan — PENDING tại Phase B.1`):**
   - Đo kiểm thực tế ở 3 mốc **50 / 100 / 150 CCU** trên Staging Worker + D1 cho 3 kịch bản (`Start Attempt Burst`, `Concurrent Autosave`, `Submit Attempt Burst`) theo ma trận tại `docs/PRODUCTION_ROADMAP.md` (Mục 3.3).
3. **Diễn tập Sao lưu & Phục hồi Thực tế (`Backup Export & Restore Drill — PENDING tại Phase B.1`):**
   - Thực thi `wrangler d1 export` ra tệp `.sql` độc lập và kiểm thử khôi phục trên staging D1 database theo quy trình tại `docs/DATA_MODEL_PROPOSAL.md` (Mục 4.4).

---

## 12. Kết luận Bắt buộc (Mandatory Conclusion)

- **Trạng thái rà soát cuối cùng Phase B.0.2:** **`CLOSED / PASS`** (Hoàn thành 100% mục tiêu chuẩn hóa tài liệu và kiểm tra hồi quy).
- **1. B.0.2 đã đủ điều kiện đóng (`CLOSED`) hay chưa?**
  **ĐÃ ĐỦ ĐIỀU KIỆN ĐÓNG (`CLOSED`).** Toàn bộ các điểm cần chuẩn hóa về thuật ngữ cấu trúc JWT (`2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field firebase.sign_in_provider = 11 fields/parameters across 10 validation checks`), thiết kế SQL/Trigger của One-Time Owner Bootstrap kèm nguồn tham chiếu chính thức của Cloudflare D1 & SQLite, và số lượng 20 bảng dữ liệu đã được đồng bộ nhất quán trên cả 10 tệp Markdown.
- **2. Có thể chuyển sang Phase B.1 hay chưa?**
  **SẴN SÀNG CHUYỂN SANG PHASE B.1 KHI NGƯỜI DÙNG PHÊ DUYỆT.** Bộ tài liệu kiến trúc, mô hình bảo mật, thiết kế 20 bảng dữ liệu quan hệ và lộ trình 10 lát cắt dọc đã đầy đủ cơ sở kỹ thuật để bắt đầu viết D1 SQL migration và Cloudflare Worker API ở Phase B.1.
- **3. Những quyết định nào vẫn cần người dùng xác nhận khi bắt đầu Phase B.1?**
  Người dùng chỉ cần xác nhận bảng quyết định `ARCH-01` và `DEC-01` → `DEC-06` trong `docs/ARCHITECTURE_DECISION_RECORD.md` (đặc biệt là cung cấp giá trị `FIREBASE_PROJECT_ID` và địa chỉ email Google dùng cho `INITIAL_OWNER_EMAIL` ở `DEC-01`).
- **4. Đánh giá rủi ro còn lại (Architectural vs. Runtime/Operational Risks):**
  - **Ở mức tài liệu kiến trúc & thiết kế logic (Phase B.0.2):** Các mâu thuẫn tài liệu và lỗ hổng logic trong thiết kế cũ (như lỗi zero-row `UPDATE` trong Owner Bootstrap hay cách gọi chưa chuẩn đối với nested field `firebase.sign_in_provider`) đã được giải quyết hoàn toàn.
  - **Ở mức thực thi & vận hành thực tế (sẽ kiểm chứng tại Phase B.1):** Các rủi ro thực nghiệm — bao gồm hành vi thực thi đồng thời của D1 batch/triggers trên môi trường Cloudflare Workers thực tế, thông lượng hàng đợi của Cloudflare D1 single-threaded Durable Object ở mức tải 100–150 CCU, và quy trình khôi phục từ bản sao lưu `.sql` — chưa được loại bỏ bằng tài liệu mà bắt buộc phải được xác minh thông qua bộ **Owner Bootstrap Integration Tests**, **Load Test 50/100/150 CCU** và **Restore Testing Drill** trong Phase B.1.
