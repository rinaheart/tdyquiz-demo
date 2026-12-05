# Yêu cầu Nghiệp vụ & Kỹ thuật Production — TdyQuiz (`PRODUCTION_REQUIREMENTS`)

**Dự án:** TdyQuiz  
**Giai đoạn:** Phase B.0.2 — Final Documentation & Security Architecture Fixes  
**Base Commit tham chiếu:** `4107216ab191d368158c86ea61a36fff7b4c7ad7` (Demo MVP đã nghiệm thu Phase A.1)  
**Ngày cập nhật:** `2026-12-04`  
**Quy mô triển khai Production MVP thực tế:**
- **Nội dung học tập:** **1 môn học (1 Course)**, gồm khoảng **10 bài / chủ đề (10 Lessons/Topics)**, mỗi bài khoảng **50 câu trắc nghiệm** (tổng ngân hàng khoảng **~500 câu hỏi**).
- **Quy mô lớp & sinh viên:** Khoảng **10 lớp**, mỗi lớp khoảng **30 sinh viên** (tổng cộng khoảng **~300 sinh viên**).
**Ràng buộc cố định:**
- **Authentication:** Firebase Authentication — Google Sign-In — Spark Free Plan (`$0/tháng`).
- **Hosting & Edge:** Cloudflare Workers (Workers Static Assets + Worker API) trên tên miền `https://quiz.tdy.io.vn`.
- **Chi phí nền tảng:** `$0 USD/tháng` trong hạn mức Free-tier (không tính phí duy trì domain `tdy.io.vn`, không yêu cầu nâng cấp gói trả phí để vận hành MVP).

---

## 1. Kiểm toán Hiện trạng Repository Demo MVP (Phase 0 Audit)

### 1.1. Những chức năng đã hoàn thiện ở mức UI & Pure Logic
1. **Chuẩn hóa & Kiểm tra Email (`src/utils/email.ts`):**
   - Chuẩn hóa `trim().toLowerCase()`, hỗ trợ cả `@gmail.com` lẫn Google Workspace (`@campus.edu.vn`, v.v.).
   - Phân tích Bulk Add (tách dòng, phát hiện trùng trong input, trùng với Accept List hiện có, lọc dòng sai cú pháp).
2. **Thuật toán Sinh đề & Phân bổ Độ khó (`src/utils/quiz.ts`):**
   - Phân bổ số câu theo tỷ lệ độ khó (`allocateQuestionsByDifficulty`, mặc định `30% Dễ / 50% Trung bình / 20% Khó`) bằng thuật toán largest-remainder.
   - Phát hiện thiếu câu hỏi theo từng bậc độ khó (`detectQuestionShortages`) mà không tự ý thay đổi tỷ lệ.
   - Sinh danh sách câu hỏi không trùng và cố định thứ tự đáp án `optionOrders[questionId]`.
   - Tách `StudentQuestionPayload` (loại bỏ `correctOptionId` và `explanation`).
3. **Điều phối Autosave & Chấm điểm Chính xác (`src/utils/autosave.ts`, `src/utils/autosaveQueue.ts`, `src/utils/scoring.ts`):**
   - `AutosaveCoordinator`: debounce `2000ms` (nâng từ `350ms` để bảo vệ hạn mức D1 Free), tăng `clientRevision` nguyên dương đơn điệu, chống race condition khi request cũ về trễ, kết hợp hàng đợi IndexedDB phân tách theo `userId`, giữ `failedWrites` để thử lưu lại và chặn nộp bài nếu `flushAll()` thất bại.
   - `gradeAttempt` & `isPassingScore`: bảo đảm bất biến `correctCount + incorrectCount + unansweredCount === totalQuestions`; xét Đạt/Chưa đạt bằng phép nhân số nguyên `100 * correctCount >= passThresholdPercent * totalQuestions` (không bị sai số làm tròn).
4. **Giao diện Người dùng & Hợp đồng Dịch vụ (`src/pages/*`, `src/services/interfaces/*`):**
   - Kiến trúc UI tách biệt hoàn toàn khỏi nguồn dữ liệu thông qua `IAuthService` và `IDataService` được cấp phát tại `src/services/serviceFactory.ts`.
   - Đầy đủ màn hình Sinh viên (`/student`, `/catalog`, `/topic/:topicId`, `/attempt/:attemptId`, `/result/:attemptId`, `/history`), màn hình Chờ duyệt/Bị khóa (`/pending`), và màn hình Giảng viên (`/teacher`, `/teacher/allowlist`, `/teacher/requests`).

### 1.2. Những chức năng đang mô phỏng (Không phải bảo mật thực tế)
1. **Xác thực (`MockAuthService`):** Cho phép chọn nhanh hoặc gõ bất kỳ email nào mà không xác minh chữ ký số Google/Firebase ID Token.
2. **Lưu trữ (`MockDemoStore` + `LocalStorage`):** Toàn bộ dữ liệu nằm trên trình duyệt cá nhân của từng máy (`tdyquiz:demo:v1:*`). Giảng viên duyệt trên máy A không đồng bộ sang máy B của sinh viên.
3. **Ngân hàng câu hỏi (`src/data/seed/questions.ts`):** Dù `StudentQuestionPayload` đã ẩn đáp án trên UI, toàn bộ mảng `SEED_QUESTIONS` kèm `correctOptionId` vẫn nằm trong bundle JavaScript tải về trình duyệt.
4. **Kiểm soát quyền (`MockDataService` + `ProtectedRoute`):** Chạy trên trình duyệt của người dùng, chỉ có giá trị trình diễn luồng UX.

### 1.3. Phân loại Thành phần khi chuyển sang Production

| Nhóm thành phần | Tệp / Module hiện tại | Hướng xử lý ở Production |
|---|---|---|
| **Tái sử dụng trực tiếp ở Frontend** | `src/pages/*`, `src/components/*`, `src/app/router.tsx`, `src/utils/autosave.ts`, `src/utils/format.ts` | Giữ nguyên UI/UX; chỉ bổ sung màn hình CRUD câu hỏi khi mở slice quản trị nội dung. |
| **Tái sử dụng ở cả Client & Server (Shared Logic)** | `src/types/domain.ts`, `src/utils/email.ts`, `src/utils/quiz.ts`, `src/utils/scoring.ts` | Dùng lại hàm thuần (`allocateQuestionsByDifficulty`, `applyResponseRevision`, `isPassingScore`, `normalizeEmail`) ngay trong Cloudflare Worker API để đồng nhất logic 100%. |
| **Giữ nguyên cho Demo Mode** | `src/services/mock/*`, `src/data/seed/*` | Giữ nguyên để chạy local test, CI và chế độ Demo (`VITE_APP_MODE=demo`). |
| **Bắt buộc chuyển sang Server / Database** | Xác minh Firebase ID Token, tra cứu Accept List, ngân hàng câu hỏi (`questions`), sinh đề (`startAttempt`), lưu bài (`saveResponse`), chấm điểm (`submitAttempt`), phê duyệt yêu cầu (`approveRequest`) | Triển khai tại Backend API + Database; tuyệt đối không gửi `correctOptionId` hoặc `explanation` xuống client trước khi `attempt.status === 'submitted'`. |

---

## 2. Khám phá Yêu cầu Nghiệp vụ Production (Phase 1 Discovery)

### 2.1. Mô hình Người dùng, Phân quyền & Cơ chế One-Time Owner Bootstrap (`User & Roles`)

Trong môi trường thực tế, hệ thống phân biệt 3 vai trò hệ thống (`system_role`):

1. **Owner / System Administrator (`owner`):**
   - Tài khoản quản trị cao nhất dùng để khởi tạo (bootstrap) hệ thống lần đầu.
   - Quyền hạn: tất cả quyền của Teacher, cộng thêm quyền **bổ nhiệm hoặc thu hồi quyền Teacher/Owner** cho email khác, quản lý danh mục môn học cấp hệ thống và xem nhật ký kiểm toán (`audit_logs`).
   - **Cơ chế One-Time Owner Bootstrap Không Race Condition (Đã củng cố trong Phase B.0.2 & Tách Riêng sang `POST /api/auth/bootstrap-owner` trong Phase B.1.1):**
     - Định nghĩa email Owner khởi tạo qua biến môi trường phía server (`INITIAL_OWNER_EMAIL`).
     - Database có bảng quản lý trạng thái hệ thống `system_settings` (Bảng 0 trong tổng số 20 bảng) lưu khóa đánh dấu `key = 'owner_bootstrapped'` kèm SQLite Triggers bảo vệ bất biến.
     - Không đặt side effect ghi dữ liệu hay tự động bootstrap bên trong `GET /api/auth/session` (vốn chỉ đọc `SELECT` 100%). Thao tác khởi tạo Owner được thực hiện có chủ đích tại endpoint `POST /api/auth/bootstrap-owner`.
     - Không phụ thuộc vào preflight `SELECT` và không dựa vào giả định "`UPDATE` ảnh hưởng 0 dòng sẽ tự rollback".
     - Khi người dùng gọi `POST /api/auth/bootstrap-owner` với Firebase ID Token hợp lệ (vượt qua đủ **10 validation checks trên 11 fields/parameters**) và `normalizeEmail(token.email) === normalizeEmail(env.INITIAL_OWNER_EMAIL)`:
       - Sau khi kiểm tra toàn vẹn định danh và chuẩn bị ứng viên hợp lệ trong `app_users` + `user_identities`, hệ thống thực thi một `db.batch([stmt1, stmt2, stmt3])` nguyên tử theo thứ tự nghiêm ngặt:
         1. **Statement 1 (`Conditional UPDATE app_users`):** Cập nhật `system_role = 'owner', account_status = 'active'` với mệnh đề `WHERE id = ?1 AND email = ?2 AND account_status IN ('pending', 'active') AND EXISTS (SELECT 1 FROM user_identities ui WHERE ui.user_id = app_users.id AND ui.provider = 'google.com' AND ui.firebase_uid = ?4 AND ui.provider_email = ?2 AND ui.email_verified = 1) AND NOT EXISTS (SELECT 1 FROM app_users WHERE system_role = 'owner') AND NOT EXISTS (SELECT 1 FROM system_settings WHERE key = 'owner_bootstrapped') RETURNING id, email, system_role, account_status`. (Không tự động mở khóa nếu tài khoản đang bị `'blocked'`).
         2. **Statement 2 (`Conditional INSERT INTO system_settings`):** Chèn marker `'owner_bootstrapped'` qua `INSERT INTO system_settings ... SELECT ... FROM app_users u WHERE u.id = ?1 AND u.system_role = 'owner' AND u.account_status = 'active' AND changes() = 1 RETURNING key` (chỉ tạo marker khi Statement 1 thực sự cập nhật đúng 1 dòng, đồng thời được kiểm chứng bởi trigger `trg_system_settings_owner_bootstrap_guard`).
         3. **Statement 3 (`Conditional INSERT INTO audit_logs`):** Ghi bản ghi `OWNER_BOOTSTRAPPED` vào `audit_logs` qua `INSERT INTO audit_logs ... SELECT ... FROM app_users u INNER JOIN system_settings s ON s.key = 'owner_bootstrapped' WHERE u.id = ?1 AND u.system_role = 'owner' AND changes() = 1 RETURNING id` (chỉ ghi audit log khi Statement 2 thực sự vừa tạo marker).
     - **Chống tự động cấp lại quyền sau khi đã thu hồi:** Một khi marker `owner_bootstrapped` đã tồn tại trong `system_settings`, cơ chế bootstrap từ `INITIAL_OWNER_EMAIL` bị **vô hiệu hóa vĩnh viễn**. Nếu về sau quyền Owner được chuyển cho người khác và tài khoản ban đầu bị hạ xuống `teacher`/`student` hoặc bị khóa, việc gọi lại `POST /api/auth/bootstrap-owner` bằng `INITIAL_OWNER_EMAIL` sẽ trả về `409 Conflict` (`status: 'already_bootstrapped'`) và **không bao giờ tự động cấp lại quyền Owner**.
     - **Không có API công khai tự đăng ký Owner cho người dùng bất kỳ:** Chỉ email đã xác minh khớp chính xác với biến môi trường `env.INITIAL_OWNER_EMAIL` và chưa từng bootstrap mới có thể kích hoạt `POST /api/auth/bootstrap-owner` đúng 1 lần duy nhất.
2. **Giảng viên (`teacher`):**
   - Được Owner cấp quyền trong bảng `app_users` (không có bất kỳ API nào cho phép người dùng tự nâng quyền lên `teacher`).
   - Quản lý lớp học (`classes`, khoảng 10 lớp trong MVP), danh sách email được phép (`email_allowlist`), danh sách sinh viên trong lớp (`class_memberships`, ~30 SV/lớp), phê duyệt/từ chối yêu cầu truy cập (`access_requests`), và quản lý ngân hàng câu hỏi (~500 câu của môn học).
3. **Sinh viên (`student`):**
   - Vai trò mặc định cho mọi email không phải `owner`/`teacher`.
   - Không bao giờ được tự nâng cấp `system_role`.
   - Chỉ được truy cập môn học và làm bài khi có `account_status = 'active'` VÀ có ít nhất một bản ghi `class_memberships` đang `active`.

---

### 2.2. Quản lý Lớp học, Accept List & Chu kỳ Cấp quyền (`Accept List & Class Management`)

Với quy mô MVP **~10 lớp × ~30 sinh viên/lớp (~300 sinh viên)** cùng học **1 môn học**, nhưng cần sẵn sàng cho trường hợp một sinh viên chuyển lớp hoặc tham gia nhiều lớp chuyên đề, thiết kế Production tách bạch 5 khái niệm:

| Khái niệm | Bảng dữ liệu tương ứng | Ý nghĩa nghiệp vụ |
|---|---|---|
| **1. External Identity** | `user_identities` | Định danh từ Firebase Auth (`firebase_uid`, `provider = 'google.com'`, `email_verified`). |
| **2. Application User** | `app_users` | Hồ sơ người dùng nội bộ của TdyQuiz (`id` UUID nội bộ, `email` chuẩn hóa UNIQUE, `display_name`, `student_code`, `system_role`, `account_status`: `pending \| active \| blocked`). |
| **3. Pre-approved Email Allowlist** | `email_allowlist` | Danh sách email được giảng viên nhập trước theo từng lớp (`UNIQUE(email, class_id)`). Có thể tạo trước khi sinh viên đăng nhập Google lần đầu. |
| **4. Class Membership (Enrollment)** | `class_memberships` | Quan hệ N-N giữa `app_users` và `classes` (`UNIQUE(user_id, class_id)`), có `membership_status` (`active \| suspended`) và nguồn cấp (`allowlist_auto \| request_approved \| manual`). |
| **5. Access Request** | `access_requests` | Yêu cầu xin vào một lớp cụ thể (`email`, `user_id`, `requested_class_id`, `status`: `pending \| approved \| rejected`, `reviewed_by`, `reviewed_at`). |

#### Quy trình đối chiếu khi Sinh viên đăng nhập Google:
1. Sinh viên đăng nhập Google qua Firebase Auth → Backend xác minh ID Token đầy đủ **11 fields/parameters** (**2 JOSE header parameters**: `alg`, `kid`; **8 top-level JWT payload claims**: `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified === true`; và **1 nested field**: `firebase.sign_in_provider === 'google.com'`) thông qua 10 validation checks.
2. Backend chuẩn hóa `email = normalizeEmail(token.email)`.
3. Tìm hoặc tạo bản ghi `app_users` và `user_identities` gắn với `firebase_uid` và `email`.
4. Nếu `app_users.account_status === 'blocked'` → chặn toàn bộ API học tập và cả API gửi yêu cầu mới.
5. Nếu tìm thấy các dòng trong `email_allowlist` khớp `email` có `status = 'active'` chưa được ánh xạ sang `class_memberships`:
   - Tự động tạo bản ghi `class_memberships` cho các lớp đó.
   - Chuyển `app_users.account_status = 'active'`.
6. Nếu email chưa có trong `email_allowlist` và chưa có `class_memberships` nào `active` → trả trạng thái `unregistered` (hoặc `pending` nếu đã có `access_requests` đang chờ duyệt) để UI hiển thị trang `/pending`.

---

### 2.3. Quản lý Nội dung Học tập & Ngân hàng Câu hỏi (`Learning Content & Question Bank`)

Cấu trúc phân cấp 4 tầng đã kiểm chứng tốt trong Demo MVP và giữ nguyên cho môn học MVP:
`Course (1 Môn học) → Chapter (Chương) → Lesson / Topic (~10 Bài học / Chủ đề luyện tập) → Question (~50 Câu hỏi / Bài, tổng ~500 câu)`

#### Quyền hạn & Vòng đời Câu hỏi trong Production:
1. **Quyền xem của Sinh viên theo Lớp (`course_classes`):**
   - Môn học được gán cho 10 lớp trong bảng `course_classes(course_id, class_id)`. Sinh viên thuộc lớp nào chỉ nhìn thấy môn học được mở cho lớp đó.
2. **Quan hệ Câu hỏi — Chủ đề:**
   - Trong Production MVP (Phase B.1), mỗi câu hỏi gắn trực tiếp với một `topic_id` (`1 Topic : ~50 Questions`) để thống kê tức thời số câu Dễ/Trung bình/Khó của từng bài.
3. **Trạng thái & Versioning Câu hỏi (bảo toàn lịch sử bài làm):**
   - Không xóa cứng (`HARD DELETE`) câu hỏi đã từng xuất hiện trong bài làm của sinh viên.
   - Bảng `questions` có cột `status` (`draft | published | archived`) và `version` (số nguyên tăng dần).
   - Khi sinh đề mới (`startAttempt`), hệ thống chỉ lấy câu hỏi có `status = 'published'`.
   - Khi nộp bài, hệ thống lưu snapshot chi tiết câu hỏi và đáp án đã chấm vào `attempt_results.graded_items_json`, đồng thời tăng `questions.version` khi giảng viên chỉnh sửa câu hỏi để bài đã nộp không bao giờ bị sai lệch kết quả lịch sử.
4. **Phạm vi CRUD Ngân hàng câu hỏi & Nhập dữ liệu (`DEC-04` — Đã đồng bộ thống nhất):**
   - **Production MVP (Phase B.1):**
     - Giao diện Giảng viên CRUD câu hỏi trực tiếp trên web (Tạo, Sửa, Ẩn/Lưu trữ `archived`, lọc theo Bài/Chủ đề & Độ khó).
     - Nhập hàng loạt câu hỏi qua định dạng **CSV / JSON** (hoặc dán bảng văn bản theo mẫu chuẩn trên trình duyệt để kiểm tra lỗi từng dòng trước khi gửi API).
     - **Không đưa tính năng đọc trực tiếp tệp `.xlsx` vào Phase B.1** (tránh thêm thư viện parse Excel nặng và phức tạp hóa xử lý file nhị phân ở giai đoạn MVP khi quy mô chỉ có 1 môn × 10 bài × 50 câu = 500 câu, hoàn toàn có thể xuất từ Excel sang CSV UTF-8 trong 1 thao tác).
   - **Giai đoạn mở rộng (Phase B.2):**
     - Chỉ bổ sung parser `.xlsx` trực tiếp nếu sau khi vận hành B.1 giảng viên có nhu cầu nghiệp vụ đặc thù (ví dụ file Excel nhiều sheet phức tạp không tiện lưu CSV).

---

### 2.4. Chế độ Kiểm tra & Đánh giá (`Practice Mode` vs `Exam Mode`)

| Đặc điểm | Practice Mode (Luyện tập) | Exam Mode (Kiểm tra / Thi) |
|---|---|---|
| **Mục tiêu** | Sinh viên tự ôn tập kiến thức trên 10 bài của môn học | Đánh giá điểm số có kiểm soát thời gian & lượt làm theo lớp |
| **Thời gian mở đề** | Mở liên tục cho sinh viên thuộc 10 lớp được phép | Có `opens_at` và `closes_at` cố định theo lịch của từng lớp |
| **Giới hạn thời gian làm bài** | Không giới hạn (hoặc chỉ đếm thời gian tham khảo) | Có `duration_minutes` (server kiểm tra `now <= expires_at + grace_period`) |
| **Số lượt làm (`max_attempts`)** | Không giới hạn (làm lại sau khi đã nộp bài trước) | Giới hạn (thường `1` hoặc `2` lượt) |
| **Hiển thị đáp án & giải thích** | Hiển thị ngay sau khi nộp bài (`immediate`) | Theo cấu hình đề thi: ẩn hoàn toàn, hoặc chỉ mở sau khi `closes_at` kết thúc (`after_close`) |
| **Phân giai đoạn ưu tiên** | **Bắt buộc có ngay trong Production MVP (Phase B.1)** | **Đưa vào Phase B.2** (nhưng thiết kế bảng `attempts` và `exam_sessions` sẵn sàng từ đầu để không phải sửa schema) |

---

### 2.5. Yêu cầu Kỹ thuật cho Attempt, Autosave & Server-side Grading

1. **Sinh đề phía Server (`POST /api/attempts/start`):**
   - Nếu sinh viên đang có một bài `in_progress` của cùng `topic_id` (và `forceNew !== true`), trả về bài đang làm dở.
   - Server truy vấn danh sách câu hỏi `published` của `topic_id` (~50 câu), chạy thuật toán `allocateQuestionsByDifficulty` (30/50/20), kiểm tra thiếu câu hỏi (`InsufficientQuestionsError`), chọn ngẫu nhiên không trùng và sinh thứ tự phương án `optionOrders` cho từng câu.
   - Lưu cố định `attempts` và `attempt_items` vào database trong một atomic batch (`db.batch([...])` — chỉ tính là 1 query đối với giới hạn 50 queries/invocation của D1 Free).
   - Chỉ trả về `StudentQuestionPayload` (tuyệt đối không có `correct_option_id` và `explanation`).
2. **Autosave & Monotonic Revision (`PUT /api/attempts/:attemptId/responses`):**
   - Kiểm tra `attempt.user_id === currentUser.id` và `attempt.status === 'in_progress'`.
   - Kiểm tra `questionId` thuộc bài làm và `selectedOptionId` thuộc danh sách phương án của câu hỏi.
   - Thực thi câu lệnh cập nhật có điều kiện theo revision (`ON CONFLICT (attempt_id, question_id) DO UPDATE ... WHERE excluded.revision > attempt_responses.revision`).
3. **Nộp bài Idempotent & Chấm điểm Server-side (`POST /api/attempts/:attemptId/submit`):**
   - Kiểm tra `attempt.user_id === currentUser.id`.
   - Nếu `attempt.status === 'submitted'`, đọc trực tiếp bản ghi `attempt_results` đã chốt và trả về ngay (idempotent 100%).
   - Nếu đang `in_progress`, đọc các câu trả lời đã lưu, chấm điểm trên server (`incorrect_count = total_questions - correct_count - unanswered_count`, `passed = (100 * correct_count >= pass_threshold_percent * total_questions)`), và thực thi `db.batch` cập nhật `attempts.status = 'submitted'` cùng chèn `attempt_results`.
4. **Nhật ký Kiểm toán Append-Only (`audit_logs`):**
   - Ghi nhận mọi thao tác nhạy cảm: khởi tạo Owner một lần, thêm/sửa/khóa/xóa Accept List, Bulk Add, duyệt/từ chối yêu cầu truy cập, thay đổi vai trò, thêm/sửa/ẩn câu hỏi.
   - Bắt buộc thực thi chính sách **append-only** (chỉ cho phép `INSERT`, cấm `UPDATE` và `DELETE` ở cả tầng API/Repository lẫn Database Trigger).

---

## 3. Các Giả định & Quyết định Nghiệp vụ Cần Người dùng Phê duyệt

Trước khi chuyển sang Phase B.1 (viết SQL schema & backend API), người dùng cần xác nhận bảng quyết định đã được chuẩn hóa theo quy mô thực tế (1 môn, ~10 bài × ~50 câu, ~10 lớp × ~30 SV; 20 bảng dữ liệu = 19 bảng nghiệp vụ + 1 bảng `system_settings`):

| Mã | Câu hỏi quyết định | Đề xuất mặc định của Kiến trúc sư (Đã đồng bộ Phase B.0.2) |
|---|---|---|
| **DEC-01** | **Email Owner khởi tạo hệ thống (`INITIAL_OWNER_EMAIL`)** là địa chỉ email Google nào? | Cấu hình qua biến môi trường Worker (`INITIAL_OWNER_EMAIL`) kết hợp cơ chế **One-Time Owner Bootstrap không race condition** (chạy `UPDATE app_users` có điều kiện trước, chỉ chèn marker `owner_bootstrapped` vào `system_settings` và ghi `audit_logs` khi `changes() = 1` kèm SQLite Trigger bảo vệ). |
| **DEC-02** | **Quan hệ Sinh viên – Lớp học:** Một sinh viên có thể tham gia nhiều lớp không? | **Có (`N-N` qua `class_memberships`)** để hỗ trợ chuyển lớp hoặc học nhiều lớp; giao diện thêm nhanh Accept List vẫn cho phép chọn 1 lớp mục tiêu mỗi lần thao tác (trong ~10 lớp của MVP). |
| **DEC-03** | **Phạm vi truy cập Môn học theo Lớp:** Môn học mở cho lớp nào? | **Sử dụng bảng `course_classes(course_id, class_id)`** gán môn học MVP cho 10 lớp được phép truy cập. |
| **DEC-04** | **Quản lý Ngân hàng câu hỏi (~500 câu) trong Phase B.1:** | **Chốt triển khai giao diện CRUD câu hỏi trên web + Nhập hàng loạt qua định dạng CSV / JSON trong Phase B.1.** Chuyển tính năng đọc trực tiếp tệp `.xlsx` sang Phase B.2 (trừ khi giảng viên có lý do nghiệp vụ bắt buộc). |
| **DEC-05** | **Chế độ Thi (`Exam Mode`):** Cần đưa vào ngay Phase B.1 hay hoàn thiện `Practice Mode` trước? | **Ưu tiên đưa `Practice Mode` cho 10 bài học lên Production ở Phase B.1**, thiết kế sẵn schema `exam_sessions` và mở `Exam Mode` ở Phase B.2. |
| **DEC-06** | **Quy mô vận hành & Kiểm chứng hiệu năng:** | Quy mô mục tiêu ban đầu là **~300 sinh viên (10 lớp × 30 SV)** và **1 môn học (~10 bài × ~50 câu = ~500 câu)**. Thực hiện **Kế hoạch Kiểm thử Hiệu năng (50 / 100 / 150 concurrent users)** ở Phase B.1 trước khi mở chính thức. |
