# Yêu cầu Nghiệp vụ & Kỹ thuật Production — TdyQuiz (`PRODUCTION_REQUIREMENTS`)

**Dự án:** TdyQuiz  
**Giai đoạn:** Phase B.0 — Production Discovery & Architecture Decision  
**Base Commit tham chiếu:** `4107216ab191d368158c86ea61a36fff7b4c7ad7` (Demo MVP đã nghiệm thu Phase A.1)  
**Ngày lập báo cáo:** `2026-12-04`  
**Ràng buộc cố định:**
- **Authentication:** Firebase Authentication — Google Sign-In — Spark Free Plan (`$0/tháng`).
- **Hosting & Edge:** Cloudflare Workers (Workers Static Assets + Worker API nếu cần) trên tên miền `https://quiz.tdy.io.vn`.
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
3. **Điều phối Autosave & Chấm điểm Chính xác (`src/utils/autosave.ts`, `src/utils/scoring.ts`):**
   - `AutosaveCoordinator`: debounce 350ms, tăng `clientRevision` nguyên dương đơn điệu, chống race condition khi request cũ về trễ, giữ `failedWrites` để thử lưu lại và chặn nộp bài nếu `flushAll()` thất bại.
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

### 2.1. Mô hình Người dùng & Phân quyền (`User & Roles`)

Trong môi trường thực tế, hệ thống cần phân biệt 3 vai trò hệ thống (`system_role`):

1. **Owner / System Administrator (`owner`):**
   - Tài khoản quản trị cao nhất dùng để khởi tạo (bootstrap) hệ thống lần đầu.
   - Quyền hạn: tất cả quyền của Teacher, cộng thêm quyền **bổ nhiệm hoặc thu hồi quyền Teacher** cho email khác, quản lý danh mục khóa học cấp hệ thống và xem nhật ký kiểm toán (`audit_logs`).
   - **Cơ chế Bootstrap an toàn:** Định nghĩa email Owner ban đầu thông qua biến cấu hình môi trường phía server (`INITIAL_OWNER_EMAIL`, ví dụ email Google của giảng viên phụ trách chính) hoặc seed migration đầu tiên. Khi người dùng đăng nhập bằng Firebase Google Sign-In có `email_verified === true` khớp với `INITIAL_OWNER_EMAIL`, server tự động gắn `system_role = 'owner'` và `account_status = 'active'`.
2. **Giảng viên (`teacher`):**
   - Được Owner cấp quyền trong bảng `app_users` / `email_allowlist` (không có bất kỳ API nào cho phép người dùng tự đăng ký làm `teacher`).
   - Quản lý lớp học (`classes`), danh sách email được phép (`email_allowlist`), danh sách sinh viên trong lớp (`class_memberships`), phê duyệt/từ chối yêu cầu truy cập (`access_requests`), và quản lý ngân hàng câu hỏi/chủ đề được phân công.
   - **Phạm vi dữ liệu của Teacher:**
     - *Mặc định đề xuất cho Production MVP (Quy mô bộ môn / nhóm giảng viên nhỏ):* Các Teacher trong hệ thống cùng xem chung danh mục khóa học/ngân hàng câu hỏi của bộ môn, nhưng mỗi lớp (`classes`) có `owner_teacher_id` (và tùy chọn đồng giảng viên) để lọc rõ lớp mình phụ trách.
3. **Sinh viên (`student`):**
   - Vai trò mặc định cho mọi email không phải `owner`/`teacher`.
   - Không bao giờ được tự nâng cấp `system_role`.
   - Chỉ được truy cập học phần và làm bài khi có `account_status = 'active'` VÀ có ít nhất một bản ghi `class_memberships` đang `active`.

---

### 2.2. Quản lý Lớp học, Accept List & Chu kỳ Cấp quyền (`Accept List & Class Management`)

Mô hình Demo hiện tại gộp `AllowlistEntry` với một `classId` duy nhất cho mỗi email. Trong thực tế giảng dạy đại học/cao đẳng:
- Một sinh viên có thể học **nhiều lớp học phần** trong cùng học kỳ hoặc qua nhiều học kỳ (ví dụ vừa học *Phương pháp nghiên cứu*, vừa học *Sinh học đại cương*).
- Một sinh viên có thể được giảng viên A thêm trước vào lớp `YK24A`, sau đó xin vào thêm lớp chuyên đề `NCKH-2026`.

Do đó, thiết kế Production tách bạch 5 khái niệm:

| Khái niệm | Bảng dữ liệu tương ứng | Ý nghĩa nghiệp vụ |
|---|---|---|
| **1. External Identity** | `user_identities` (hoặc cột `firebase_uid` trên `app_users`) | Định danh từ Firebase Auth (`firebase_uid`, `provider = 'google.com'`, `email_verified`). |
| **2. Application User** | `app_users` | Hồ sơ người dùng nội bộ của TdyQuiz (`id` UUID nội bộ, `email` chuẩn hóa UNIQUE, `display_name`, `student_code`, `system_role`, `account_status`: `pending \| active \| blocked`). |
| **3. Pre-approved Email Allowlist** | `email_allowlist` | Danh sách email được giảng viên nhập trước theo từng lớp (`UNIQUE(email, class_id)`). Có thể tạo trước khi sinh viên đăng nhập Google lần đầu. |
| **4. Class Membership (Enrollment)** | `class_memberships` | Quan hệ N-N giữa `app_users` và `classes` (`UNIQUE(user_id, class_id)`), có `membership_status` (`active \| suspended`) và nguồn cấp (`allowlist_auto \| request_approved \| manual`). |
| **5. Access Request** | `access_requests` | Yêu cầu xin vào một lớp cụ thể (`email`, `user_id`, `requested_class_id`, `status`: `pending \| approved \| rejected`, `reviewed_by`, `reviewed_at`). |

#### Quy trình đối chiếu khi Sinh viên đăng nhập Google lần đầu:
1. Sinh viên đăng nhập Google qua Firebase Auth → Backend xác minh ID Token và kiểm tra `email_verified === true`.
2. Backend chuẩn hóa `email = normalizeEmail(token.email)`.
3. Tìm hoặc tạo bản ghi `app_users` gắn với `firebase_uid` và `email`.
4. Nếu `app_users.account_status === 'blocked'` → chặn toàn bộ API học tập và cả API gửi yêu cầu mới.
5. Nếu tìm thấy các dòng trong `email_allowlist` khớp `email` có `status = 'active'` chưa được ánh xạ sang `class_memberships`:
   - Tự động tạo bản ghi `class_memberships` cho các lớp đó.
   - Chuyển `app_users.account_status = 'active'`.
6. Nếu email chưa có trong `email_allowlist` và chưa có `class_memberships` nào `active` → trả trạng thái `unregistered` (hoặc `pending` nếu đã có `access_requests` đang chờ duyệt) để UI hiển thị trang `/pending`.

---

### 2.3. Quản lý Nội dung Học tập & Ngân hàng Câu hỏi (`Learning Content & Question Bank`)

Cấu trúc phân cấp 4 tầng đã kiểm chứng tốt trong Demo MVP và được giữ nguyên:
`Course (Khóa học / Học phần) → Chapter (Chương) → Lesson (Bài học) → Topic (Chủ đề luyện tập) → Question (Câu hỏi)`

#### Quyền hạn & Vòng đời Câu hỏi trong Production:
1. **Quyền xem của Sinh viên theo Lớp (`course_class_access`):**
   - Mỗi `Course` được gán cho một hoặc nhiều `Class` (bảng liên kết `course_classes(course_id, class_id)`). Sinh viên thuộc lớp nào chỉ nhìn thấy các khóa học được mở cho lớp đó.
2. **Quan hệ Câu hỏi — Chủ đề:**
   - Trong Production MVP đầu tiên, mỗi câu hỏi gắn trực tiếp với một `topic_id` (`1 Topic : N Questions`) để đơn giản hóa thống kê số lượng câu Dễ/Trung bình/Khó của chủ đề.
3. **Trạng thái & Versioning Câu hỏi (tránh làm hỏng lịch sử bài làm cũ):**
   - Không xóa cứng (`HARD DELETE`) câu hỏi đã từng xuất hiện trong bài làm của sinh viên.
   - Bảng `questions` có cột `status` (`draft | published | archived`) và `version` (số nguyên tăng dần).
   - Khi sinh đề mới (`startAttempt`), hệ thống chỉ lấy câu hỏi có `status = 'published'`.
   - Khi giảng viên sửa nội dung câu hỏi hoặc đáp án đúng của một câu đã có bài làm, hoặc hệ thống lưu snapshot nội dung câu/đáp án tại thời điểm chấm điểm vào `attempt_results`, hoặc tăng `version` để bài đã nộp không bị sai lệch kết quả lịch sử.
4. **Phạm vi CRUD Ngân hàng câu hỏi & Nhập Excel:**
   - **Production MVP (Phase B.1):**
     - Seed bộ câu hỏi chuẩn từ script quản trị có kiểm soát + Giao diện Giảng viên CRUD câu hỏi trực tiếp trên web (Tạo/Sửa/Ẩn `archived` câu hỏi, lọc theo Chủ đề & Độ khó) + Nhập hàng loạt câu hỏi qua tệp CSV/JSON hoặc mẫu bảng dán trực tiếp (tương tự Bulk Add Email) để không cần phụ thuộc thư viện parse `.xlsx` nặng phía server.
   - **Giai đoạn mở rộng (Phase B.2):**
     - Hỗ trợ import file `.xlsx` theo template chuẩn và xuất thống kê tỷ lệ trả lời đúng theo từng câu hỏi.

---

### 2.4. Chế độ Kiểm tra & Đánh giá (`Practice Mode` vs `Exam Mode`)

| Đặc điểm | Practice Mode (Luyện tập) | Exam Mode (Kiểm tra / Thi) |
|---|---|---|
| **Mục tiêu** | Sinh viên tự ôn tập kiến thức theo chủ đề | Đánh giá điểm số có kiểm soát thời gian & lượt làm |
| **Thời gian mở đề** | Mở liên tục cho sinh viên thuộc lớp được phép | Có `opens_at` và `closes_at` cố định theo lịch của lớp |
| **Giới hạn thời gian làm bài** | Không giới hạn (hoặc chỉ đếm thời gian tham khảo) | Có `duration_minutes` (server kiểm tra `now <= started_at + duration + grace_period`) |
| **Số lượt làm (`max_attempts`)** | Không giới hạn (làm lại sau khi đã nộp bài trước) | Giới hạn (thường `1` hoặc `2` lượt) |
| **Hiển thị đáp án & giải thích** | Hiển thị ngay sau khi nộp bài (`immediate`) | Theo cấu hình đề thi: ẩn hoàn toàn, hoặc chỉ mở sau khi `closes_at` kết thúc (`after_exam_close`) |
| **Phân阶段的 ưu tiên** | **Bắt buộc có ngay trong Production MVP (Phase B.1)** | **Đề xuất đưa vào Phase B.2** (nhưng thiết kế bảng `attempts` và `quiz_definitions` sẵn sàng từ đầu để không phải sửa schema) |

---

### 2.5. Yêu cầu Kỹ thuật cho Attempt, Autosave & Server-side Grading

1. **Sinh đề phía Server (`POST /api/attempts/start`):**
   - Nếu sinh viên đang có một bài `in_progress` của cùng `topic_id` (và `forceNew !== true`), trả về bài đang làm dở.
   - Server truy vấn danh sách câu hỏi `published` của `topic_id`, chạy thuật toán `allocateQuestionsByDifficulty` (30/50/20), kiểm tra thiếu câu hỏi (`InsufficientQuestionsError`), chọn ngẫu nhiên không trùng và sinh thứ tự phương án `optionOrders` cho từng câu.
   - Lưu cố định `attempt_items` (hoặc `question_ids_json` + `option_orders_json`) vào database trong một transaction.
   - Chỉ trả về `StudentQuestionPayload` (tuyệt đối không có `correct_option_id` và `explanation`).
2. **Autosave & Monotonic Revision (`PUT /api/attempts/:attemptId/responses`):**
   - Kiểm tra `attempt.user_id === currentUser.id` và `attempt.status === 'in_progress'`.
   - Kiểm tra `questionId` thuộc bài làm và `selectedOptionId` thuộc danh sách phương án của câu hỏi.
   - Thực thi câu lệnh cập nhật có điều kiện theo revision:
     - Chỉ ghi đè nếu chưa có dòng trả lời hoặc `incoming_revision > existing_revision`.
     - Nếu `incoming_revision <= existing_revision`, trả về `{ applied: false, stale: true, response: existing }` với HTTP 200 để client đồng bộ an toàn.
3. **Nộp bài Idempotent & Chấm điểm Server-side (`POST /api/attempts/:attemptId/submit`):**
   - Kiểm tra `attempt.user_id === currentUser.id`.
   - Nếu `attempt.status === 'submitted'`, đọc trực tiếp bản ghi `attempt_results` đã chốt và trả về ngay (idempotent 100%, không chấm lại, không tạo bản ghi lịch sử thứ hai).
   - Nếu đang `in_progress`, mở transaction:
     - Đọc toàn bộ `attempt_responses` đã lưu và đối chiếu với `questions.correct_option_id` trên server.
     - Tính chính xác:
       - `incorrect_count = total_questions - correct_count - unanswered_count`
       - `passed = (100 * correct_count >= pass_threshold_percent * total_questions)`
     - Lưu bản ghi kết quả kèm snapshot chi tiết từng câu vào `attempt_results` và cập nhật `attempts.status = 'submitted'`, `submitted_at = now()`.
4. **Nhật ký Kiểm toán (`audit_logs`):**
   - Ghi nhận mọi thao tác nhạy cảm: khởi tạo Owner, thêm/sửa/khóa/xóa Accept List, Bulk Add, duyệt/từ chối yêu cầu truy cập, thay đổi vai trò.

---

## 3. Các Giả định & Quyết định Nghiệp vụ Cần Người dùng Xác nhận

Trước khi chuyển sang Phase B.1 (viết SQL schema & backend API), người dùng cần chốt 6 quyết định sau:

| Mã | Câu hỏi quyết định | Đề xuất mặc định của Kiến trúc sư |
|---|---|---|
| **DEC-01** | **Email Owner khởi tạo hệ thống (`INITIAL_OWNER_EMAIL`)** là địa chỉ email Google nào? | Cấu hình qua biến môi trường Worker (`INITIAL_OWNER_EMAIL`), ví dụ email Google chính thức của Giảng viên chủ nhiệm dự án. |
| **DEC-02** | **Quan hệ Sinh viên – Lớp học:** Một sinh viên có thể tham gia nhiều lớp cùng lúc không? | **Có (`N-N` qua `class_memberships`)**; nhưng giao diện thêm nhanh Accept List vẫn cho phép chọn 1 lớp mục tiêu mỗi lần thao tác giống Demo MVP. |
| **DEC-03** | **Phạm vi truy cập Khóa học theo Lớp:** Các lớp dùng chung tất cả khóa học hay mỗi khóa học chỉ mở cho các lớp được chỉ định? | **Mỗi khóa học gán danh sách lớp được phép (`course_classes`)**, mặc định gán cho tất cả lớp hiện có nếu giảng viên không giới hạn riêng. |
| **DEC-04** | **Quản lý Ngân hàng câu hỏi trong bản Production đầu tiên:** Cần giao diện CRUD câu hỏi trên web ngay trong Phase B.1 hay dùng script seed/import từ file trước? | **Triển khai CRUD câu hỏi cơ bản + Bulk Import (CSV/JSON) cho Giảng viên ngay trong Phase B.1** để giảng viên tự chủ nội dung mà không cần sửa code. |
| **DEC-05** | **Chế độ Thi (`Exam Mode`):** Cần đưa vào ngay bản Production đầu tiên hay hoàn thiện `Practice Mode` trước? | **Ưu tiên đưa `Practice Mode` lên Production ở Phase B.1**, thiết kế sẵn các cột thời gian/lượt làm trên schema và mở `Exam Mode` ở Phase B.2. |
| **DEC-06** | **Quy mô vận hành kỳ vọng:** Số sinh viên hoạt động hàng tháng và số sinh viên làm bài đồng thời tối đa trong 1 khung giờ? | Thiết kế cho **100–1.000 sinh viên hoạt động/tháng** và **50–150 sinh viên làm bài đồng thời** (nằm gọn trong hạn mức Free-tier `$0/tháng`). |
