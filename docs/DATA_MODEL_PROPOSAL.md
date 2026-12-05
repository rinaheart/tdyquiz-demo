# Đề xuất Mô hình Dữ liệu Quan hệ & Chiến lược Sao lưu Production (`DATA_MODEL_PROPOSAL`)

**Dự án:** TdyQuiz — Phase B.0.2 / B.1 Slice 1A Logical Database Schema & Backup Strategy  
**Ngày cập nhật:** `2026-12-04`  
**Quy mô triển khai MVP thực tế:** 1 môn học (~10 bài/chủ đề × ~50 câu = ~500 câu hỏi), ~10 lớp × ~30 sinh viên = **~300 sinh viên**.  
**Phạm vi & Tiến độ Migration:** Thiết kế ban đầu **20 bảng** (`0001_auth_core.sql` + `0002_business_schema.sql`), sau đó mở rộng theo hướng forward-only trong **Phase C.0** (`migrations/0003_phase_c0_hardening.sql`) lên 21 bảng, và tiếp tục bổ sung bảng theo dõi hash nội dung từng chunk trong **Phase C.0.1** (`migrations/0004_question_import_chunk_idempotency.sql` — tuyệt đối giữ nguyên `0001`, `0002`, `0003` không chỉnh sửa) lên **22 bảng + 7 SQLite triggers** trên Cloudflare D1 (`question_import_jobs` là bảng thứ 21; `question_import_job_chunks` là bảng thứ 22).

---

## 1. Nguyên tắc Tinh gọn & Lựa chọn Bảng (Table Selection Rationale)

Chúng tôi rà soát toàn bộ các nhóm bảng ứng viên và chốt **20 bảng tổng cộng**, bao gồm:
- **19 bảng nghiệp vụ (Bảng 1 → Bảng 19):** Quản lý người dùng, định danh, lớp học, danh sách email được phép, yêu cầu truy cập, danh mục học tập 4 tầng, ngân hàng câu hỏi, phiên thi, lượt làm bài, kết quả chấm điểm và nhật ký kiểm toán (`audit_logs`).
- **1 bảng quản lý trạng thái hệ thống (`system_settings` — Bảng 0):** Lưu trạng thái cấu hình và cờ khởi tạo cấp toàn cục, đặc biệt phục vụ cơ chế **One-Time Owner Bootstrap**.

| Nhóm bảng xem xét | Số lượng bảng được chọn | Quyết định trong Logical Schema | Lý do kỹ thuật |
|---|---|---|---|
| `system_settings` (Bảng 0) | **1 bảng hệ thống** | **Bổ sung & Củng cố (B.0.1 / B.0.2)** | Lưu trạng thái hệ thống cấp toàn cục, đặc biệt là khóa đánh dấu `key = 'owner_bootstrapped'` đi kèm SQLite Triggers bảo vệ để cơ chế khởi tạo Owner chỉ chạy đúng 1 lần duy nhất khi `UPDATE app_users` thực sự thành công và không bao giờ tự động cấp lại quyền sau khi đã thu hồi. |
| `app_users`, `user_identities` (Bảng 1–2) | **2 bảng nghiệp vụ** | **Giữ cả 2** | Tách biệt hoàn toàn `app_users.id` (UUID nội bộ của TdyQuiz) khỏi `firebase_uid` (external identity). |
| `teacher_profiles` | **0 (Hợp nhất)** | **Không tách bảng riêng** | Thông tin hiển thị của giảng viên (`display_name`) đặt ngay trên `app_users` để tránh một phép `JOIN` thừa. |
| `classes`, `email_allowlist`, `class_memberships`, `access_requests` (Bảng 3–6) | **4 bảng nghiệp vụ** | **Giữ cả 4** | Phân tách rõ: Lớp học (`classes`, ~10 lớp trong MVP), Danh sách email duyệt trước theo lớp (`email_allowlist`), Thành viên chính thức N-N (`class_memberships`, ~30 SV/lớp), và Yêu cầu xin vào lớp (`access_requests`). |
| `courses`, `course_classes`, `chapters`, `lessons`, `topics` (Bảng 7–11) | **5 bảng nghiệp vụ** | **Giữ cả 5** | Giữ đúng phân cấp học tập 4 tầng (1 môn học → các chương → ~10 bài/chủ đề) và bảng nối `course_classes` (quyền truy cập môn học theo lớp). |
| `questions`, `question_options` (Bảng 12–13) | **2 bảng nghiệp vụ** | **Giữ cả 2** | Quản lý ~500 câu hỏi trắc nghiệm (~50 câu/bài) kèm cột `version` và `status` (`draft \| published \| archived`). Hỗ trợ nhập hàng loạt qua **CSV/JSON** trong Phase B.1 (`DEC-04`). |
| `question_versions`, `question_tags` | **0 (Hợp nhất / Trì hoãn)** | **Hợp nhất / Trì hoãn** | Dùng cột `questions.version` + lưu **snapshot câu hỏi/đáp án đã chấm** trong `attempt_results.graded_items_json`. Vừa giữ nguyên kết quả lịch sử bất biến vừa tiết kiệm 50% D1 Rows Read. |
| `quiz_definitions`, `quiz_rules`, `exam_sessions` (Bảng 14) | **1 bảng nghiệp vụ** | **Hợp nhất cấu hình Practice vào `topics` + giữ `exam_sessions` (Phase B.2)** | Trong Practice Mode, cấu hình mặc định (`default_question_count`, tỷ lệ `30/50/20`, `pass_threshold_percent = 80`) gắn trực tiếp trên `topics`. Bảng `exam_sessions` thiết kế sẵn cho Phase B.2. |
| `attempts`, `attempt_items`, `attempt_responses`, `attempt_results` (Bảng 15–18) | **4 bảng nghiệp vụ** | **Giữ cả 4** | Đảm bảo cố định thứ tự câu hỏi/đáp án (`attempt_items`), autosave đơn điệu (`attempt_responses`) và kết quả chấm điểm idempotent (`attempt_results`). |
| `audit_logs` (Bảng 19) | **1 bảng nghiệp vụ** | **Giữ (Append-Only)** | Lưu vết bắt buộc cho mọi thao tác quản trị và phân quyền, có trigger chặn `UPDATE`/`DELETE`. |
| **Tổng cộng** | **20 bảng tổng cộng** | **19 bảng nghiệp vụ (Bảng 1–19) + 1 bảng quản lý trạng thái hệ thống (`system_settings` — Bảng 0)** | Đầy đủ, chặt chẽ, không dư thừa bảng phụ. |

---

## 2. Sơ đồ Quan hệ Thực thể (Entity-Relationship Overview — 20 Bảng)

```text
[Bảng 0: system_settings] (key = 'owner_bootstrapped' -> One-Time Atomic Bootstrap Guard + Triggers)

[Bảng 1: app_users] 1 ──── N [Bảng 2: user_identities] (firebase_uid, provider='google.com')
     │
     ├──── N [Bảng 5: class_memberships] N ──── 1 [Bảng 3: classes (~10 lớp)]
     │                                                   │
     │                                                   ├──── N [Bảng 4: email_allowlist] (UNIQUE email + class_id)
     │                                                   ├──── N [Bảng 6: access_requests]
     │                                                   └──── N [Bảng 8: course_classes] N ──── 1 [Bảng 7: courses (1 môn học)]
     │                                                                                                    │
     │                                                                                              N [Bảng 9: chapters]
     │                                                                                                    │
     │                                                                                              N [Bảng 10: lessons]
     │                                                                                                    │
     │                                                                                              N [Bảng 11: topics (~10 bài)]
     │                                                                                                    │
     │                                                                                              N [Bảng 12: questions (~50 câu/bài)]
     │                                                                                                    │
     │                                                                                              N [Bảng 13: question_options]
     │
     ├──── N [Bảng 15: attempts] (FK tùy chọn -> [Bảng 14: exam_sessions])
     │            │
     │            ├──── N [Bảng 16: attempt_items]     (display_order, option_order_json)
     │            ├──── N [Bảng 17: attempt_responses] (PK: attempt_id + question_id, monotonic revision)
     │            └──── 1 [Bảng 18: attempt_results]   (1-1 idempotent result + graded_items_json snapshot)
     │
     └──── N [Bảng 19: audit_logs] (Append-only audit trail + BEFORE UPDATE/DELETE triggers)
```

---

## 3. Đặc tả Chi tiết Từng Bảng (Logical Schema Specification — 20 Bảng: Bảng 0 → Bảng 19)

### 3.0. Nhóm Cấu hình & Trạng thái Khởi tạo Hệ thống (`System State` — 1 Bảng)

#### Bảng 0: `system_settings`
Lưu các cờ trạng thái hệ thống toàn cục, đặc biệt phục vụ **One-Time Owner Bootstrap** không race condition.
- **Primary Key:** `key` (`TEXT`, ví dụ `'owner_bootstrapped'`)
- **Columns:**
  - `value_json` (`TEXT NOT NULL`) — Ví dụ: `'{"bootstrapped":true,"bootstrapped_user_id":"...","bootstrapped_email":"...","bootstrapped_at":"..."}'`.
  - `updated_at` (`TIMESTAMP / TEXT NOT NULL`)
- **Database Triggers Bảo vệ Bất biến Bootstrap trên `system_settings`:**
  1. `trg_system_settings_owner_bootstrap_guard` (`BEFORE INSERT ON system_settings WHEN NEW.key = 'owner_bootstrapped'`): Kiểm tra trong cùng transaction phải có đúng 1 dòng trong `app_users` khớp `(id = json_extract(NEW.value_json, '$.bootstrapped_user_id'), email = json_extract(NEW.value_json, '$.bootstrapped_email'), system_role = 'owner', account_status = 'active')` và tổng số `COUNT(*) FROM app_users WHERE system_role = 'owner'` bằng đúng `1`; nếu không thỏa mãn thì gọi `RAISE(ABORT, ...)` để rollback toàn bộ transaction.
  2. `trg_system_settings_no_delete_bootstrap_marker` (`BEFORE DELETE ON system_settings WHEN OLD.key = 'owner_bootstrapped'`): Gọi `RAISE(ABORT, 'owner_bootstrapped marker is immutable and cannot be deleted')`.
  3. `trg_system_settings_no_update_bootstrap_marker` (`BEFORE UPDATE ON system_settings WHEN OLD.key = 'owner_bootstrapped'`): Gọi `RAISE(ABORT, 'owner_bootstrapped marker is immutable and cannot be updated')`.
- **Quy tắc One-Time Atomic Bootstrap Không Race Condition (Đã sửa lỗi Zero-Row Update trong B.0.2 & Hardened tại `POST /api/auth/bootstrap-owner` trong Phase B.1.1):**
  - Tách biệt hoàn toàn khỏi `GET /api/auth/session` (vốn chỉ đọc `SELECT` 100%). Thao tác khởi tạo Owner chỉ chạy qua endpoint có chủ đích `POST /api/auth/bootstrap-owner`.
  - Không phụ thuộc vào preflight `SELECT` để đảm bảo tính đúng đắn và không giả định `UPDATE` 0 dòng sẽ tự rollback.
  - Khi người dùng gọi `POST /api/auth/bootstrap-owner` với Firebase ID Token hợp lệ (vượt qua đủ **10 validation checks** trên **11 fields/parameters: 2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field `firebase.sign_in_provider`**), khớp `normalizeEmail(token.email) === normalizeEmail(env.INITIAL_OWNER_EMAIL)` và đã vượt qua bước đối chiếu ràng buộc định danh nghiêm ngặt giữa `(user_id, email, firebase_uid)` trên `app_users` & `user_identities` (`account_status != 'blocked'`), Worker thực thi `env.DB.batch([stmt1, stmt2, stmt3])` theo đúng thứ tự:
    1. **Statement 1 (`Conditional UPDATE app_users`):**
       `UPDATE app_users SET system_role = 'owner', account_status = 'active', updated_at = ?3 WHERE id = ?1 AND email = ?2 AND account_status IN ('pending', 'active') AND EXISTS (SELECT 1 FROM user_identities ui WHERE ui.user_id = app_users.id AND ui.provider = 'google.com' AND ui.firebase_uid = ?4 AND ui.provider_email = ?2 AND ui.email_verified = 1) AND NOT EXISTS (SELECT 1 FROM app_users WHERE system_role = 'owner') AND NOT EXISTS (SELECT 1 FROM system_settings WHERE key = 'owner_bootstrapped') RETURNING id, email, system_role, account_status;`
    2. **Statement 2 (`Conditional INSERT INTO system_settings`):**
       `INSERT INTO system_settings (key, value_json, updated_at) SELECT 'owner_bootstrapped', json_object('bootstrapped', json('true'), 'bootstrapped_user_id', u.id, 'bootstrapped_email', u.email, 'bootstrapped_at', ?3), ?3 FROM app_users u WHERE u.id = ?1 AND u.email = ?2 AND u.system_role = 'owner' AND u.account_status = 'active' AND changes() = 1 RETURNING key, value_json, updated_at;`
       *(Chỉ chèn marker khi Statement 1 thực sự cập nhật đúng 1 dòng với `changes() = 1` và được kiểm chứng thêm bởi trigger `trg_system_settings_owner_bootstrap_guard`).*
    3. **Statement 3 (`Conditional INSERT INTO audit_logs`):**
       `INSERT INTO audit_logs (id, actor_user_id, actor_email, action, target_type, target_id, metadata_json, created_at) SELECT ?4, u.id, u.email, 'OWNER_BOOTSTRAPPED', 'system', 'owner_bootstrapped', s.value_json, ?3 FROM app_users u INNER JOIN system_settings s ON s.key = 'owner_bootstrapped' WHERE u.id = ?1 AND u.email = ?2 AND u.system_role = 'owner' AND u.account_status = 'active' AND json_extract(s.value_json, '$.bootstrapped_user_id') = u.id AND changes() = 1 RETURNING id, action, created_at;`
       *(Chỉ ghi nhật ký `OWNER_BOOTSTRAPPED` khi Statement 2 vừa chèn thành công marker với `changes() = 1`).*
  - **Cơ sở tham chiếu chính thức (Cloudflare D1 & SQLite):**
    - `https://developers.cloudflare.com/d1/worker-api/d1-database/` (`db.batch()` chạy các câu lệnh trong một SQLite transaction nguyên tử).
    - `https://developers.cloudflare.com/d1/sql-api/sql-statements/` (hỗ trợ `RETURNING`, `changes()`, triggers trên D1).
    - `https://www.sqlite.org/c3ref/changes.html` (`changes()` trả về số dòng bị sửa đổi bởi câu lệnh DML top-level hoàn tất liền trước trên cùng kết nối; các thay đổi bên trong thân trigger có ngữ cảnh riêng không làm lệch giá trị `changes()` ở cấp câu lệnh ngoài).
    - `https://www.sqlite.org/lang_createtrigger.html` (`BEFORE INSERT` trigger dùng `RAISE(ABORT, ...)` để hủy bỏ câu lệnh và rollback transaction trong `db.batch()` nếu bất biến bị vi phạm).
  - **Trạng thái kiểm chứng thực nghiệm (Phase B.1.1):** Một khi dòng `key = 'owner_bootstrapped'` đã tồn tại, cơ chế bootstrap không bao giờ kích hoạt lại nữa, kể cả khi quyền Owner của tài khoản ban đầu bị thu hồi về sau. Thiết kế SQL/Trigger này đã vượt qua **17 bài kiểm thử tích hợp & đồng thời trên engine Cloudflare D1 local** (`tests/unit/d1AuthIntegration.test.ts`); việc kiểm chứng trên Cloudflare D1 remote Production vẫn ở trạng thái `PENDING` cho tới khi người dùng phê duyệt `ADR-001` và cung cấp biến môi trường.

---

### 3.1. Nhóm Định danh & Người dùng (`Identity & Users`)

#### Bảng 1: `app_users`
Hồ sơ người dùng nội bộ của TdyQuiz.
- **Primary Key:** `id` (`UUID / TEXT`) — Định danh nội bộ duy nhất trong TdyQuiz.
- **Columns:**
  - `email` (`TEXT NOT NULL`) — Luôn lưu ở dạng chuẩn hóa `trim().toLowerCase()`.
  - `display_name` (`TEXT NOT NULL`)
  - `student_code` (`TEXT NULL`) — Mã sinh viên (ví dụ `YK24001`).
  - `system_role` (`TEXT NOT NULL`) — Enum: `'owner' | 'teacher' | 'student'` (mặc định `'student'`).
  - `account_status` (`TEXT NOT NULL`) — Enum: `'pending' | 'active' | 'blocked'` (mặc định `'pending'`).
  - `block_scope` (`TEXT NULL` — *Migration `0003`*) — Enum: `'global' | 'allowlist' | NULL`. Phân biệt khóa toàn cục bởi Owner (`'global'`, không thể bị mở khóa gián tiếp qua Allowlist) với khóa theo lớp (`'allowlist'`).
  - `min_valid_auth_time` (`INTEGER NULL`) — UNIX timestamp giây tùy chọn để buộc vô hiệu hóa mọi JWT có `auth_time < min_valid_auth_time`.
  - `created_at` (`TIMESTAMP / TEXT NOT NULL`)
  - `updated_at` (`TIMESTAMP / TEXT NOT NULL`)
  - `last_login_at` (`TIMESTAMP / TEXT NULL`)
- **Unique Constraints:**
  - `UQ_app_users_email UNIQUE (email)`
- **Indexes:**
  - `IDX_app_users_role_status (system_role, account_status)`
- **Delete / Archive Policy:** **Không bao giờ HARD DELETE** bản ghi `app_users` đã có bài làm; sử dụng `account_status = 'blocked'` để thu hồi quyền tức thời.

#### Bảng 2: `user_identities`
Ánh xạ giữa tài khoản Firebase Authentication và `app_users`.
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:**
  - `user_id` → `app_users(id)` (`ON DELETE CASCADE`)
- **Columns:**
  - `provider` (`TEXT NOT NULL`) — Mặc định `'google.com'`.
  - `firebase_uid` (`TEXT NOT NULL`) — Claim `sub` từ Firebase ID Token (**định danh chính bất biến — immutable primary identity**).
  - `provider_email` (`TEXT NOT NULL`) — Email đã xác minh tại thời điểm tạo liên kết định danh hoặc lần đồng bộ tường minh gần nhất (luôn lưu dạng chuẩn hóa `trim().toLowerCase()`).
  - `email_verified` (`BOOLEAN / INTEGER NOT NULL`) — Phải bằng `true / 1`.
  - `linked_at` (`TIMESTAMP / TEXT NOT NULL`)
- **Unique Constraints:**
  - `UQ_user_identities_firebase_uid UNIQUE (firebase_uid)`
  - `UQ_user_identities_user_provider UNIQUE (user_id, provider)`
- **Chính sách Định danh & Thay đổi Email khi `firebase_uid` Không Đổi (Chốt tại Phase B.1.1.1):**
  - `firebase_uid` là khóa định danh chính bất biến để phân giải `user_identities.firebase_uid -> app_users.id`.
  - Phân biệt rõ 3 giá trị email: (1) `user_identities.provider_email` là email đã xác minh tại thời điểm liên kết/đồng bộ gần nhất; (2) `app_users.email` là email hồ sơ tài khoản hiện hành trong TdyQuiz; và (3) `token.email` (`identity.normalizedEmail`) là email đã xác minh hiện tại trong Firebase ID Token.
  - Khi người dùng đã liên kết `firebase_uid` có email trên Google Workspace / Firebase thay đổi (`identity.normalizedEmail !== app_users.email`):
    - `GET /api/auth/session` là endpoint **chỉ đọc 100% (`SELECT` only)** nên không yêu cầu `ui.provider_email === identity.normalizedEmail` và **không tự động cập nhật** `app_users.email` hay `user_identities.provider_email` trong request `GET`.
    - Nếu email mới trong token chưa thuộc về bất kỳ bản ghi `app_users` nào khác (`SELECT id FROM app_users WHERE email = ?1 AND id != ?2`), phiên đăng nhập vẫn phân giải an toàn về đúng tài khoản `app_users` đã liên kết với `firebase_uid` đó.
    - Nếu email mới trong token đã thuộc về một `app_users` khác, hệ thống lập tức **fail-closed** (`AUTH_IDENTITY_EMAIL_CONFLICT` → HTTP `500`).
    - Ngược lại, một `firebase_uid` mới chưa liên kết không bao giờ được phép phân giải vào một `app_users` đã liên kết với `firebase_uid` khác (`AUTH_PREPROVISIONED_USER_ALREADY_LINKED` → HTTP `500`).
  - Việc đồng bộ/cập nhật `app_users.email` và `user_identities.provider_email` (hoặc tạo liên kết `user_identities` lần đầu cho sinh viên/giảng viên thường) phải được thực hiện qua một endpoint ghi có chủ đích riêng (ví dụ `POST /api/auth/sync-profile` / `POST /api/auth/link-identity`) ở Slice 1B / Slice 2.

---

### 3.2. Nhóm Lớp học, Accept List & Yêu cầu Truy cập (`Classes & Authorization`)

#### Bảng 3: `classes`
Danh sách lớp học / lớp học phần (~10 lớp trong MVP).
- **Primary Key:** `id` (`UUID / TEXT`, ví dụ `'cls-yk24a'`)
- **Foreign Keys:**
  - `owner_teacher_id` → `app_users(id)` (`ON DELETE RESTRICT`)
- **Columns:**
  - `code` (`TEXT NOT NULL`) — Mã lớp hiển thị (ví dụ `YK24A`).
  - `name` (`TEXT NOT NULL`)
  - `academic_year` (`TEXT NOT NULL`)
  - `description` (`TEXT NOT NULL`)
  - `is_archived` (`BOOLEAN / INTEGER NOT NULL DEFAULT 0`)
  - `created_at` (`TIMESTAMP / TEXT NOT NULL`)
- **Unique Constraints:**
  - `UQ_classes_code UNIQUE (code)`
- **Indexes:**
  - `IDX_classes_owner_teacher (owner_teacher_id, is_archived)`

#### Bảng 4: `email_allowlist`
Danh sách email được Giảng viên thêm trước (đơn lẻ hoặc Bulk Add) cho từng lớp, kể cả khi sinh viên chưa từng đăng nhập Google lần nào.
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:**
  - `class_id` → `classes(id)` (`ON DELETE CASCADE`)
  - `added_by_user_id` → `app_users(id)` (`ON DELETE SET NULL`)
- **Columns:**
  - `email` (`TEXT NOT NULL`) — Chuẩn hóa `trim().toLowerCase()`.
  - `display_name` (`TEXT NOT NULL`)
  - `student_code` (`TEXT NULL`)
  - `status` (`TEXT NOT NULL`) — Enum: `'active' | 'pending' | 'blocked'` (mặc định `'active'` khi giảng viên chủ động thêm).
  - `created_at` (`TIMESTAMP / TEXT NOT NULL`)
  - `approved_at` (`TIMESTAMP / TEXT NULL`)
- **Unique Constraints:**
  - `UQ_email_allowlist_email_class UNIQUE (email, class_id)` — Cho phép 1 email nằm trong Accept List của nhiều lớp khác nhau nhưng không bao giờ trùng 2 dòng trong cùng 1 lớp.
- **Indexes:**
  - `IDX_email_allowlist_email (email, status)`
  - `IDX_email_allowlist_class_status (class_id, status)`

#### Bảng 5: `class_memberships`
Quan hệ thành viên chính thức `N-N` giữa Sinh viên đã có tài khoản (`app_users`) và Lớp học (`classes`).
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:**
  - `user_id` → `app_users(id)` (`ON DELETE CASCADE`)
  - `class_id` → `classes(id)` (`ON DELETE CASCADE`)
  - `approved_by_user_id` → `app_users(id)` (`ON DELETE SET NULL`)
- **Columns:**
  - `membership_role` (`TEXT NOT NULL`) — `'student' | 'teaching_assistant' | 'teacher'`
  - `membership_status` (`TEXT NOT NULL`) — `'active' | 'suspended'`
  - `source` (`TEXT NOT NULL`) — `'allowlist_auto' | 'request_approved' | 'manual'`
  - `joined_at` (`TIMESTAMP / TEXT NOT NULL`)
- **Unique Constraints:**
  - `UQ_class_memberships_user_class UNIQUE (user_id, class_id)`
- **Indexes:**
  - `IDX_class_memberships_class_status (class_id, membership_status)`
  - `IDX_class_memberships_user_status (user_id, membership_status)`

#### Bảng 6: `access_requests`
Yêu cầu xin quyền truy cập lớp học của sinh viên chưa có trong Accept List của lớp đó.
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:**
  - `user_id` → `app_users(id)` (`ON DELETE CASCADE`)
  - `requested_class_id` → `classes(id)` (`ON DELETE CASCADE`)
  - `reviewed_by_user_id` → `app_users(id)` (`ON DELETE SET NULL`)
- **Columns:**
  - `email` (`TEXT NOT NULL`) — Lấy trực tiếp từ token đã xác minh, chuẩn hóa lowercase.
  - `display_name` (`TEXT NOT NULL`)
  - `student_code` (`TEXT NULL`)
  - `status` (`TEXT NOT NULL`) — Enum: `'pending' | 'approved' | 'rejected'`.
  - `student_note` (`TEXT NULL`)
  - `review_note` (`TEXT NULL`)
  - `created_at` (`TIMESTAMP / TEXT NOT NULL`)
  - `reviewed_at` (`TIMESTAMP / TEXT NULL`)
  - `decision_nonce` (`TEXT NULL` — *Migration `0003`*) — Mã nonce claim nguyên tử bảo đảm đúng 1 người thắng khi approve/reject đồng thời.
- **Indexes:**
  - `IDX_access_requests_status_created (status, created_at DESC)`
  - `IDX_access_requests_email_class (email, requested_class_id, status)`

---

### 3.3. Nhóm Nội dung Học tập & Ngân hàng Câu hỏi (`Catalog & Question Bank`)

#### Bảng 7: `courses`
Danh mục môn học (1 môn học trong MVP).
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:** `created_by_user_id` → `app_users(id)`
- **Columns:** `code` (`UNIQUE`), `title`, `description`, `instructor_name`, `is_published` (`BOOLEAN`), `created_at`, `updated_at`.

#### Bảng 8: `course_classes`
Phân quyền lớp nào được học môn học nào (`N-N`).
- **Primary Key:** `(course_id, class_id)`
- **Foreign Keys:**
  - `course_id` → `courses(id)` (`ON DELETE CASCADE`)
  - `class_id` → `classes(id)` (`ON DELETE CASCADE`)
- **Indexes:** `IDX_course_classes_class (class_id)`

#### Bảng 9: `chapters`
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:** `course_id` → `courses(id)` (`ON DELETE CASCADE`)
- **Columns:** `title`, `sort_order` (`INTEGER NOT NULL`), `created_at`.
- **Indexes:** `IDX_chapters_course_order (course_id, sort_order)`

#### Bảng 10: `lessons`
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:** `chapter_id` → `chapters(id)` (`ON DELETE CASCADE`)
- **Columns:** `title`, `summary`, `sort_order` (`INTEGER NOT NULL`), `created_at`.
- **Indexes:** `IDX_lessons_chapter_order (chapter_id, sort_order)`

#### Bảng 11: `topics`
Chủ đề / Bài luyện tập (~10 bài trong MVP) kèm cấu hình Practice mặc định.
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:**
  - `course_id` → `courses(id)` (`ON DELETE CASCADE`)
  - `chapter_id` → `chapters(id)` (`ON DELETE CASCADE`)
  - `lesson_id` → `lessons(id)` (`ON DELETE CASCADE`)
- **Columns:**
  - `title` (`TEXT NOT NULL`)
  - `description` (`TEXT NOT NULL`)
  - `estimated_minutes` (`INTEGER NOT NULL DEFAULT 15`)
  - `default_question_count` (`INTEGER NOT NULL DEFAULT 10`)
  - `default_easy_ratio` (`INTEGER NOT NULL DEFAULT 30`)
  - `default_medium_ratio` (`INTEGER NOT NULL DEFAULT 50`)
  - `default_hard_ratio` (`INTEGER NOT NULL DEFAULT 20`)
  - `default_pass_threshold_percent` (`INTEGER NOT NULL DEFAULT 80`)
  - `sort_order` (`INTEGER NOT NULL DEFAULT 1`)
  - `is_published` (`BOOLEAN / INTEGER NOT NULL DEFAULT 1`)
- **Indexes:** `IDX_topics_course_lesson (course_id, lesson_id, sort_order)`

#### Bảng 12: `questions` (Dữ liệu nhạy cảm — ~50 câu/bài, tổng ~500 câu trong MVP)
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:**
  - `topic_id` → `topics(id)` (`ON DELETE RESTRICT`)
  - `created_by_user_id` → `app_users(id)` (`ON DELETE SET NULL`)
- **Columns:**
  - `difficulty` (`TEXT NOT NULL`) — Enum: `'easy' | 'medium' | 'hard'`.
  - `stem` (`TEXT NOT NULL`) — Nội dung câu hỏi.
  - `correct_option_id` (`TEXT NOT NULL`) — ID phương án đúng (`'a' | 'b' | 'c' | 'd'`). **Tuyệt đối không trả về cho Student khi đang làm bài.**
  - `explanation` (`TEXT NOT NULL`) — Giải thích chi tiết tiếng Việt. **Tuyệt đối không trả về cho Student khi đang làm bài.**
  - `status` (`TEXT NOT NULL DEFAULT 'published'`) — Enum: `'draft' | 'published' | 'archived'`.
  - `version` (`INTEGER NOT NULL DEFAULT 1`) — Tăng lên khi giảng viên sửa nội dung/đáp án.
  - `external_code` (`TEXT NULL`) — Mã câu hỏi tùy chọn khi giảng viên import từ **CSV / JSON** (`DEC-04`).
  - `created_at`, `updated_at`
- **Indexes:**
  - `IDX_questions_topic_status_diff (topic_id, status, difficulty)` — Tối ưu hóa truy vấn đếm số câu theo độ khó và rút ngẫu nhiên từ ~50 câu của bài mà không phải quét toàn bảng 500 câu.

#### Bảng 13: `question_options`
Các lựa chọn trả lời của một câu hỏi.
- **Primary Key:** `(question_id, option_id)`
- **Foreign Keys:**
  - `question_id` → `questions(id)` (`ON DELETE CASCADE`)
- **Columns:**
  - `option_id` (`TEXT NOT NULL`) — `'a' | 'b' | 'c' | 'd'`.
  - `option_text` (`TEXT NOT NULL`)
  - `sort_order` (`INTEGER NOT NULL`)

---

### 3.4. Nhóm Lượt làm bài, Autosave, Chấm điểm & Thi (`Attempts, Grading & Exam`)

#### Bảng 14: `exam_sessions` (Dành cho Phase B.2 — Exam Mode)
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:**
  - `topic_id` → `topics(id)`
  - `class_id` → `classes(id)`
  - `created_by_user_id` → `app_users(id)`
- **Columns:** `title`, `mode` (`'exam'`), `question_count`, `easy_ratio`, `medium_ratio`, `hard_ratio`, `pass_threshold_percent`, `duration_minutes`, `max_attempts`, `opens_at`, `closes_at`, `review_policy` (`'immediate' | 'after_close' | 'summary_only'`), `status`.

#### Bảng 15: `attempts`
Phiên làm bài của sinh viên.
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:**
  - `user_id` → `app_users(id)` (`ON DELETE RESTRICT`)
  - `topic_id` → `topics(id)` (`ON DELETE RESTRICT`)
  - `exam_session_id` → `exam_sessions(id)` (`NULL` khi là Practice Mode)
- **Columns:**
  - `mode` (`TEXT NOT NULL DEFAULT 'practice'`) — `'practice' | 'exam'`.
  - `status` (`TEXT NOT NULL DEFAULT 'in_progress'`) — `'in_progress' | 'submitted'`.
  - `config_json` (`TEXT NOT NULL`) — Snapshot `{ questionCount, ratios, passThresholdPercent }`.
  - `started_at` (`TIMESTAMP / TEXT NOT NULL`)
  - `expires_at` (`TIMESTAMP / TEXT NULL`) — Dùng cho Exam Mode có giới hạn thời gian.
  - `submitted_at` (`TIMESTAMP / TEXT NULL`)
  - `submission_started_at` (`TEXT NULL` — *Migration `0003`*) — Mốc thời gian chiếm khóa finalization.
  - `submission_lease_token` (`TEXT NULL` — *Migration `0003`*) — Token định danh worker invocation đang chấm điểm.
  - `submission_lease_expires_at` (`TEXT NULL` — *Migration `0003`*) — Thời điểm hết hạn lease (30 giây) để phục hồi an toàn nếu worker crash giữa chừng.
- **Indexes & Constraints:**
  - `IDX_attempts_user_topic_status (user_id, topic_id, status)`
  - `IDX_attempts_user_started (user_id, started_at DESC)`
  - `IDX_attempts_finalization_lease (status, submission_started_at, submission_lease_expires_at)` (*Migration `0003`*)
  - *Partial Unique Index:*
    `CREATE UNIQUE INDEX UQ_attempts_active_practice ON attempts(user_id, topic_id) WHERE status = 'in_progress' AND mode = 'practice';`

#### Bảng 16: `attempt_items`
Lưu thứ tự câu hỏi cố định, thứ tự phương án cố định và trạng thái đánh dấu xem lại của từng câu trong một bài làm.
- **Primary Key:** `(attempt_id, question_id)`
- **Foreign Keys:**
  - `attempt_id` → `attempts(id)` (`ON DELETE CASCADE`)
  - `question_id` → `questions(id)` (`ON DELETE RESTRICT`)
- **Columns:**
  - `display_order` (`INTEGER NOT NULL`) — Thứ tự câu `1..N`.
  - `question_version` (`INTEGER NOT NULL`) — Phiên bản câu hỏi lúc sinh đề.
  - `option_order_json` (`TEXT NOT NULL`) — Ví dụ `'["c","a","d","b"]'`.
  - `is_flagged` (`BOOLEAN / INTEGER NOT NULL DEFAULT 0`)
- **Indexes:**
  - `IDX_attempt_items_order (attempt_id, display_order)`

#### Bảng 17: `attempt_responses`
Lưu lựa chọn autosave với revision tăng đơn điệu.
- **Primary Key:** `(attempt_id, question_id)`
- **Foreign Keys:**
  - `(attempt_id, question_id)` → `attempt_items(attempt_id, question_id)` (`ON DELETE CASCADE`)
- **Columns:**
  - `selected_option_id` (`TEXT NULL`)
  - `revision` (`INTEGER NOT NULL CHECK (revision >= 1)`)
  - `saved_at` (`TIMESTAMP / TEXT NOT NULL`)
- **Cơ chế Atomic Monotonic Upsert:**
  ```sql
  INSERT INTO attempt_responses (attempt_id, question_id, selected_option_id, revision, saved_at)
  VALUES (?1, ?2, ?3, ?4, ?5)
  ON CONFLICT (attempt_id, question_id) DO UPDATE SET
    selected_option_id = excluded.selected_option_id,
    revision = excluded.revision,
    saved_at = excluded.saved_at
  WHERE excluded.revision > attempt_responses.revision;
  ```

#### Bảng 18: `attempt_results`
Kết quả chấm điểm đã chốt bất biến (1-1 với `attempts` đã nộp).
- **Primary Key:** `attempt_id` (`UUID / TEXT`)
- **Foreign Keys:**
  - `attempt_id` → `attempts(id)` (`ON DELETE CASCADE`)
  - `user_id` → `app_users(id)` (`ON DELETE RESTRICT`)
  - `topic_id` → `topics(id)` (`ON DELETE RESTRICT`)
- **Columns:**
  - `total_questions` (`INTEGER NOT NULL`)
  - `correct_count` (`INTEGER NOT NULL`)
  - `incorrect_count` (`INTEGER NOT NULL`)
  - `unanswered_count` (`INTEGER NOT NULL`)
  - `score_percent` (`INTEGER NOT NULL`)
  - `pass_threshold_percent` (`INTEGER NOT NULL`)
  - `passed` (`BOOLEAN / INTEGER NOT NULL`)
  - `graded_items_json` (`TEXT NOT NULL`) — Snapshot đầy đủ `GradedQuestionItem[]` tại thời điểm nộp bài.
  - `submitted_at` (`TIMESTAMP / TEXT NOT NULL`)
- **Domain Check Constraint:**
  - `CHECK (correct_count + incorrect_count + unanswered_count = total_questions)`
- **Indexes:**
  - `IDX_attempt_results_user_submitted (user_id, submitted_at DESC)`
  - `IDX_attempt_results_topic (topic_id, submitted_at DESC)`

---

### 3.5. Nhóm Kiểm toán Hệ thống (`Append-Only Audit Trail`)

#### Bảng 19: `audit_logs`
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:**
  - `actor_user_id` → `app_users(id)` (`ON DELETE SET NULL`)
- **Columns:**
  - `actor_email` (`TEXT NOT NULL`)
  - `action` (`TEXT NOT NULL`) — Ví dụ: `'OWNER_BOOTSTRAPPED'`, `'ALLOWLIST_ADDED'`, `'ALLOWLIST_BULK_ADDED'`, `'ALLOWLIST_STATUS_CHANGED'`, `'ACCESS_REQUEST_APPROVED'`, `'ACCESS_REQUEST_REJECTED'`, `'USER_ROLE_CHANGED'`, `'QUESTION_CREATED'`, `'QUESTION_IMPORTED_CSV_JSON'`, `'QUESTION_ARCHIVED'`.
  - `target_type` (`TEXT NOT NULL`) — `'system' | 'user' | 'allowlist' | 'access_request' | 'class' | 'question'`.
  - `target_id` (`TEXT NOT NULL`)
  - `metadata_json` (`TEXT NULL`)
  - `created_at` (`TIMESTAMP / TEXT NOT NULL`)
- **Indexes:**
  - `IDX_audit_logs_created (created_at DESC)`
  - `IDX_audit_logs_actor (actor_user_id, created_at DESC)`
- **Cơ chế Bảo vệ Append-Only (API + Database Triggers):**
  - **Tầng API / Repository:** Chỉ tồn tại hàm `insertAuditLog` và `listAuditLogs`; không cung cấp bất kỳ phương thức cập nhật hay xóa nào.
  - **Tầng Database (SQLite Triggers):**
    - `CREATE TRIGGER trg_audit_logs_no_update BEFORE UPDATE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;`
    - `CREATE TRIGGER trg_audit_logs_no_delete BEFORE DELETE ON audit_logs BEGIN SELECT RAISE(ABORT, 'audit_logs is append-only'); END;`

---

### 3.6. Nhóm Theo dõi Nhập Câu hỏi Đa Chunk (`Phase C.0 — Migration 0003` & `Phase C.0.1 — Migration 0004`)

#### Bảng 20: `question_import_jobs` *(Bảng thứ 21 trong tổng 22 bảng D1 — Migration `0003`)*
Lưu trạng thái bền vững và nhật ký chống trùng (`UNIQUE (created_by_user_id, idempotency_key)`) cho các phiên nhập câu hỏi chia nhiều chunk (`<= 40` câu/request, tổng tới ~500 câu).
- **Columns:** `id`, `created_by_user_id`, `format` (`'csv' | 'json'`), `status` (`'in_progress' | 'completed' | 'partial' | 'failed'`), `total_rows`, `imported_count`, `skipped_invalid_count`, `chunks_committed`, `total_chunks`, `last_chunk_index`, `idempotency_key`, `committed_chunk_keys_json`, `errors_json`, `created_at`, `updated_at`.
- **Index:** `IDX_question_import_jobs_user_updated (created_by_user_id, updated_at DESC)`.

#### Bảng 21: `question_import_job_chunks` *(Bảng thứ 22 trong tổng 22 bảng D1 — Migration `0004`)*
Lưu hash SHA-256 chuẩn hóa (`payload_sha256`), lease claim và danh sách chỉ số dòng đã commit (`committed_row_indices_json`) theo từng `(job_id, chunk_index)` (`UNIQUE (job_id, chunk_index)`):
- **Foreign Keys:** `job_id` → `question_import_jobs(id)` (`ON DELETE CASCADE`).
- **Columns:** `id`, `job_id`, `chunk_index`, `payload_sha256`, `status` (`'in_progress' | 'committed' | 'partial' | 'failed'`), `claim_token`, `claim_expires_at`, `total_rows`, `valid_rows_count`, `imported_count`, `skipped_invalid_count`, `committed_row_indices_json`, `error_message`, `created_at`, `updated_at`.
- **Index:** `IDX_question_import_job_chunks_job_status (job_id, status, chunk_index)`.
- **Bảo đảm kỹ thuật:** Retry cùng `(idempotencyKey, chunkIndex)` + cùng `payload_sha256` sẽ deduplicate hoặc phục hồi sạch các dòng còn thiếu mà không tạo trùng (kể cả khi câu hỏi không có `external_code`); gửi payload khác trên cùng `(idempotencyKey, chunkIndex)` bị chặn bằng `409 CONFLICT` (`CHUNK_PAYLOAD_MISMATCH`).

---

## 4. Chiến lược Sao lưu & Phục hồi Dữ liệu (`Backup & Disaster Recovery Strategy`)

### 4.1. Phân biệt Rõ D1 Time Travel với Bản Sao lưu Dài hạn (Long-Term Backup)

| Tiêu chí | Cloudflare D1 Time Travel (Có sẵn trên Free Plan) | Bản sao lưu `.sql` Dài hạn & Độc lập (Off-site Backup) |
|---|---|---|
| **Bản chất** | Tính năng Point-in-Time Recovery (PITR) tự động ở tầng lưu trữ của Cloudflare D1. | File SQL dump hoàn chỉnh (schema + dữ liệu) được xuất ra ngoài hạ tầng D1. |
| **Thời gian lưu giữ** | **Chỉ 7 ngày gần nhất** trên gói Workers Free (30 ngày trên gói Paid). | Lưu giữ dài hạn theo học kỳ / năm học (ví dụ: 4 bản tuần + bản chốt mỗi đợt kiểm tra + bản cuối học kỳ). |
| **Phạm vi bảo vệ** | Khôi phục nhanh khi giảng viên/quản trị viên thao tác nhầm hoặc migration lỗi được phát hiện **trong vòng 7 ngày**. | Bảo vệ dữ liệu khi sự cố phát hiện **sau hơn 7 ngày**, khi cần tra cứu lịch sử học kỳ cũ, hoặc khi xảy ra sự cố ở cấp tài khoản Cloudflare. |
| **Nơi lưu trữ** | Nằm ngay bên trong dịch vụ Cloudflare D1. | Lưu trữ độc lập ngoài D1 (GitHub Private Repository Artifact được mã hóa, Google Drive của bộ môn, hoặc máy cục bộ của Owner). |

### 4.2. Chính sách Export Định kỳ & Lưu Bản sao Độc lập
1. **Công cụ Export Chính thức:** Sử dụng lệnh CLI chính thức của Cloudflare Wrangler:
   `wrangler d1 export <DB_NAME> --remote --output=backups/tdyquiz-backup-YYYY-MM-DD.sql`
2. **Lịch trình Tự động & Thủ công:**
   - **Định kỳ hàng tuần (Automated Weekly Export):** Chạy GitHub Actions workflow theo lịch `cron` (ví dụ Chủ nhật hàng tuần lúc 02:00 sáng giờ Việt Nam) gọi `wrangler d1 export`, nén `.sql.gz`, mã hóa bằng khóa bí mật (`gpg --symmetric`) và tải lên kho lưu trữ độc lập.
   - **Trước mỗi đợt thay đổi lớn (Pre-Migration / Pre-Exam Snapshot):** Chạy export bắt buộc ngay trước khi áp dụng schema migration mới hoặc ngay sau khi kết thúc một đợt kiểm tra của 10 lớp.
3. **Quy tắc Lưu giữ Độc lập (3-2-1 Retention Rule thu gọn cho MVP):**
   - Giữ tối thiểu **4 bản sao lưu tuần gần nhất**, **3 bản sao lưu tháng gần nhất** và **bản chốt kết thúc mỗi học kỳ** tại ít nhất 2 nơi độc lập với Cloudflare D1 (ví dụ: GitHub Actions Artifact/Release riêng tư + Google Drive của Owner).

### 4.3. Quy trình Phục hồi (Recovery Runbook)
- **Tình huống A — Sự cố dữ liệu mới xảy ra trong vòng < 7 ngày (Ví dụ xóa nhầm danh sách lớp):**
  1. Tạm bật chế độ bảo trì trên Worker (hoặc kiểm tra bookmark thời điểm trước sự cố bằng `wrangler d1 time-travel info <DB_NAME> --timestamp="..."`).
  2. Xuất một bản dump hiện tại ra file `.sql` để giữ lại dữ liệu phát sinh sau thời điểm sự cố nếu cần đối chiếu.
  3. Thực thi khôi phục tức thời: `wrangler d1 time-travel restore <DB_NAME> --timestamp="<ISO_TIMESTAMP>"`.
- **Tình huống B — Khôi phục từ bản sao lưu `.sql` dài hạn (> 7 ngày hoặc tạo mới trên môi trường khác):**
  1. Giải mã và giải nén file `tdyquiz-backup-YYYY-MM-DD.sql.gz`.
  2. Khởi tạo một D1 database mới (hoặc làm sạch database đích): `wrangler d1 create tdyquiz-prod-recovery`.
  3. Nhập toàn bộ schema và dữ liệu: `wrangler d1 execute tdyquiz-prod-recovery --remote --file=tdyquiz-backup-YYYY-MM-DD.sql`.
  4. Kiểm tra tính toàn vẹn rồi trỏ `database_id` trong `wrangler.jsonc` sang database vừa khôi phục.

### 4.4. Quy trình Kiểm thử Phục hồi Định kỳ (Restore Testing Drill)
Một bản sao lưu chưa từng được kiểm thử khôi phục thì chưa được coi là bản sao lưu tin cậy. Định kỳ **tối thiểu 1 lần trước khi bắt đầu học kỳ** (và sau lần deploy Production đầu tiên):
1. Lấy file backup `.sql` mới nhất từ kho lưu trữ độc lập.
2. Import vào một instance D1 local/staging hoàn toàn trống:
   `wrangler d1 execute tdyquiz-staging --local --file=latest-backup.sql`
3. Chạy script kiểm tra đối soát tự động:
   - Kiểm tra số lượng môn học (`1`), số lượng bài học (`~10`), số lượng câu hỏi (`~500`), số lượng lớp (`~10`), số lượng sinh viên (`~300`).
   - Kiểm tra bất biến trên `attempt_results`: `SELECT COUNT(*) FROM attempt_results WHERE correct_count + incorrect_count + unanswered_count != total_questions` phải bằng `0`.
   - Kiểm tra marker `'owner_bootstrapped'` trong `system_settings` và trigger append-only trên `audit_logs` vẫn hoạt động.
