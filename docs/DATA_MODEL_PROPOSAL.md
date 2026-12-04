# Đề xuất Mô hình Dữ liệu Quan hệ Production (`DATA_MODEL_PROPOSAL`)

**Dự án:** TdyQuiz — Phase B.0 Logical Database Schema  
**Ngày lập báo cáo:** `2026-12-04`  
**Phạm vi:** Thiết kế ở mức **Logical Relational Schema** (tương thích hoàn toàn với cả Cloudflare D1 / SQLite và PostgreSQL; **chưa viết file SQL migration** trong Phase B.0).

---

## 1. Nguyên tắc Tinh gọn & Lựa chọn Bảng (Table Selection Rationale)

Theo yêu cầu mục 10, chúng tôi rà soát toàn bộ 24 nhóm bảng ứng viên và chỉ giữ lại **17 bảng thực sự cần thiết** cho nghiệp vụ Production MVP + mở rộng Exam Mode, đồng thời loại bỏ hoặc hợp nhất các bảng dư thừa để tránh over-engineering và giảm số dòng đọc (`Rows Read`) trên Free-tier:

| Nhóm bảng xem xét | Quyết định trong Logical Schema | Lý do kỹ thuật |
|---|---|---|
| `app_users`, `user_identities` | **Giữ cả 2** | Tách biệt hoàn toàn `app_users.id` (UUID nội bộ của TdyQuiz) khỏi `firebase_uid` (external identity). Nếu một người dùng cần liên kết lại provider hoặc đổi hệ thống Auth trong tương lai, khóa ngoại ở toàn bộ bảng bài làm vẫn giữ nguyên. |
| `teacher_profiles` | **Không tách bảng riêng** | Thông tin hiển thị của giảng viên (`display_name`, `department_note`) đặt ngay trên `app_users` để tránh một phép `JOIN` thừa trên mỗi truy vấn. |
| `classes`, `class_memberships`, `email_allowlist`, `access_requests` | **Giữ cả 4** | Phân tách rõ: Lớp học (`classes`), Danh sách email duyệt trước theo lớp (`email_allowlist`), Thành viên chính thức N-N (`class_memberships`), và Yêu cầu xin vào lớp (`access_requests`). |
| `courses`, `chapters`, `lessons`, `topics`, `course_classes` | **Giữ cả 5** | Giữ đúng phân cấp học tập 4 tầng đã kiểm chứng ở Demo MVP và thêm bảng nối `course_classes` (quyền truy cập khóa học theo lớp). *(Bảng `enrollments` riêng không cần thiết vì quyền học được suy ra trực tiếp từ `class_memberships` ⋈ `course_classes`).* |
| `questions`, `question_options` | **Giữ cả 2** | Tách `question_options` thành bảng con chuẩn hóa hoặc cột JSON có kiểm soát kèm cột `version` và `status` (`draft \| published \| archived`) ngay trên `questions`. |
| `question_versions`, `question_tags` | **Hợp nhất / Trì hoãn** | Thay vì tạo bảng `question_versions` riêng làm tăng gấp đôi số dòng đọc khi sinh đề, dùng cột `questions.version` + lưu **snapshot câu hỏi/đáp án đã chấm** trong `attempt_results`. Điều này vừa giữ nguyên kết quả lịch sử bất biến vừa tiết kiệm 50% D1 Rows Read. |
| `quiz_definitions`, `quiz_rules`, `exam_sessions` | **Hợp nhất thành `quiz_configs` (trên `topics`) + `exam_sessions` (Phase B.2)** | Trong Practice Mode, cấu hình mặc định (`question_count`, `easy_ratio`, `medium_ratio`, `hard_ratio`, `pass_threshold_percent`) gắn trực tiếp trên `topics`. Bảng `exam_sessions` được thiết kế sẵn cho Phase B.2 (Exam Mode). |
| `attempts`, `attempt_items`, `attempt_responses`, `attempt_results` | **Giữ cả 4** | Đảm bảo cố định thứ tự câu hỏi/đáp án (`attempt_items`), autosave đơn điệu (`attempt_responses`) và kết quả chấm điểm idempotent (`attempt_results`). |
| `audit_logs` | **Giữ** | Lưu vết bắt buộc cho mọi thao tác quản trị và phân quyền. |

---

## 2. Sơ đồ Quan hệ Thực thể (Entity-Relationship Overview)

```text
[app_users] 1 ──── N [user_identities] (firebase_uid, provider='google.com')
     │
     ├──── N [class_memberships] N ──── 1 [classes]
     │                                        │
     │                                        ├──── N [email_allowlist] (UNIQUE email + class_id)
     │                                        ├──── N [access_requests]
     │                                        └──── N [course_classes] N ──── 1 [courses]
     │                                                                              │
     │                                                                        1 [chapters]
     │                                                                              │
     │                                                                        1 [lessons]
     │                                                                              │
     │                                                                        1 [topics]
     │                                                                              │
     │                                                                        N [questions]
     │                                                                              │
     │                                                                        N [question_options]
     │
     └──── N [attempts] 1 ──── N [attempt_items] (question_order, option_order_json)
                 │
                 ├──── N [attempt_responses] (PK: attempt_id + question_id, monotonic revision)
                 └──── 1 [attempt_results]   (1-1 idempotent result + graded_items_snapshot_json)
```

---

## 3. Đặc tả Chi tiết Từng Bảng (Logical Schema Specification)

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
  - `created_at` (`TIMESTAMP / TEXT NOT NULL`)
  - `updated_at` (`TIMESTAMP / TEXT NOT NULL`)
  - `last_login_at` (`TIMESTAMP / TEXT NULL`)
- **Unique Constraints:**
  - `UQ_app_users_email UNIQUE (email)`
- **Indexes:**
  - `IDX_app_users_role_status (system_role, account_status)`
- **Delete / Archive Policy:** **Không bao giờ HARD DELETE** bản ghi `app_users` đã có bài làm; sử dụng `account_status = 'blocked'` để thu hồi quyền.

#### Bảng 2: `user_identities`
Ánh xạ giữa tài khoản Firebase Authentication và `app_users`.
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:**
  - `user_id` → `app_users(id)` (`ON DELETE CASCADE`)
- **Columns:**
  - `provider` (`TEXT NOT NULL`) — Mặc định `'google.com'`.
  - `firebase_uid` (`TEXT NOT NULL`) — Claim `sub` từ Firebase ID Token.
  - `provider_email` (`TEXT NOT NULL`) — Email đã xác minh từ token.
  - `email_verified` (`BOOLEAN / INTEGER NOT NULL`) — Phải bằng `true / 1`.
  - `linked_at` (`TIMESTAMP / TEXT NOT NULL`)
- **Unique Constraints:**
  - `UQ_user_identities_firebase_uid UNIQUE (firebase_uid)`
  - `UQ_user_identities_user_provider UNIQUE (user_id, provider)`

---

### 3.2. Nhóm Lớp học, Accept List & Yêu cầu Truy cập (`Classes & Authorization`)

#### Bảng 3: `classes`
Danh sách lớp học / lớp học phần.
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
- **Indexes:**
  - `IDX_access_requests_status_created (status, created_at DESC)`
  - `IDX_access_requests_email_class (email, requested_class_id, status)`

---

### 3.3. Nhóm Nội dung Học tập & Ngân hàng Câu hỏi (`Catalog & Question Bank`)

#### Bảng 7: `courses`
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:** `created_by_user_id` → `app_users(id)`
- **Columns:** `code` (`UNIQUE`), `title`, `description`, `instructor_name`, `is_published` (`BOOLEAN`), `created_at`, `updated_at`.

#### Bảng 8: `course_classes`
Phân quyền lớp nào được học khóa học nào (`N-N`).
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
Chủ đề luyện tập kèm cấu hình Practice mặc định.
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

#### Bảng 12: `questions` (Dữ liệu nhạy cảm — Chỉ Server & Teacher được đọc đáp án)
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:**
  - `topic_id` → `topics(id)` (`ON DELETE RESTRICT`)
  - `created_by_user_id` → `app_users(id)` (`ON DELETE SET NULL`)
- **Columns:**
  - `difficulty` (`TEXT NOT NULL`) — Enum: `'easy' | 'medium' | 'hard'`.
  - `stem` (`TEXT NOT NULL`) — Nội dung câu hỏi.
  - `correct_option_id` (`TEXT NOT NULL`) — ID phương án đúng (ví dụ `'a'`, `'b'`, `'c'`, `'d'`). **Tuyệt đối không trả về cho Student khi đang làm bài.**
  - `explanation` (`TEXT NOT NULL`) — Giải thích chi tiết tiếng Việt. **Tuyệt đối không trả về cho Student khi đang làm bài.**
  - `status` (`TEXT NOT NULL DEFAULT 'published'`) — Enum: `'draft' | 'published' | 'archived'`.
  - `version` (`INTEGER NOT NULL DEFAULT 1`) — Tăng lên khi giảng viên sửa nội dung/đáp án.
  - `created_at`, `updated_at`
- **Indexes:**
  - `IDX_questions_topic_status_diff (topic_id, status, difficulty)` — Tối ưu hóa truy vấn đếm số câu theo độ khó và rút ngẫu nhiên câu hỏi mà không phải quét toàn bảng.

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
- **Indexes & Constraints:**
  - `IDX_attempts_user_topic_status (user_id, topic_id, status)`
  - `IDX_attempts_user_started (user_id, started_at DESC)`
  - *Partial Unique Index (cả SQLite/D1 và PostgreSQL đều hỗ trợ):*
    `CREATE UNIQUE INDEX UQ_attempts_active_practice ON attempts(user_id, topic_id) WHERE status = 'in_progress' AND mode = 'practice';`
    *(Đảm bảo ở cấp độ Database mỗi sinh viên chỉ có tối đa 1 bài Practice đang làm dở trên mỗi chủ đề).*

#### Bảng 16: `attempt_items` (hoặc lưu kết hợp trên `attempts` + `attempt_responses`)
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
- **Cơ chế Atomic Monotonic Upsert (Hỗ trợ trên cả D1 SQLite và PostgreSQL):**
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
  - `graded_items_json` (`TEXT NOT NULL`) — Snapshot đầy đủ `GradedQuestionItem[]` tại thời điểm nộp bài để đảm bảo xem lại kết quả chỉ tốn **1 dòng đọc duy nhất (1 Row Read)** và không bao giờ bị sai lệch nếu sau này giảng viên sửa câu hỏi.
  - `submitted_at` (`TIMESTAMP / TEXT NOT NULL`)
- **Domain Check Constraint:**
  - `CHECK (correct_count + incorrect_count + unanswered_count = total_questions)`
- **Indexes:**
  - `IDX_attempt_results_user_submitted (user_id, submitted_at DESC)`
  - `IDX_attempt_results_topic (topic_id, submitted_at DESC)`

---

### 3.5. Nhóm Kiểm toán Hệ thống (`Audit Trail`)

#### Bảng 19: `audit_logs`
- **Primary Key:** `id` (`UUID / TEXT`)
- **Foreign Keys:**
  - `actor_user_id` → `app_users(id)` (`ON DELETE SET NULL`)
- **Columns:**
  - `actor_email` (`TEXT NOT NULL`)
  - `action` (`TEXT NOT NULL`) — Ví dụ: `'OWNER_BOOTSTRAPPED'`, `'ALLOWLIST_ADDED'`, `'ALLOWLIST_BULK_ADDED'`, `'ALLOWLIST_STATUS_CHANGED'`, `'ACCESS_REQUEST_APPROVED'`, `'ACCESS_REQUEST_REJECTED'`, `'USER_ROLE_CHANGED'`, `'QUESTION_CREATED'`, `'QUESTION_ARCHIVED'`.
  - `target_type` (`TEXT NOT NULL`) — `'user' | 'allowlist' | 'access_request' | 'class' | 'question'`.
  - `target_id` (`TEXT NOT NULL`)
  - `metadata_json` (`TEXT NULL`)
  - `created_at` (`TIMESTAMP / TEXT NOT NULL`)
- **Indexes:**
  - `IDX_audit_logs_created (created_at DESC)`
  - `IDX_audit_logs_actor (actor_user_id, created_at DESC)`
- **Delete Policy:** **Append-only** (không cho phép sửa hoặc xóa qua ứng dụng).
