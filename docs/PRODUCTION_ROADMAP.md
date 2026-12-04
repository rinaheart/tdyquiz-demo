# Lộ trình Chuyển đổi từ Demo MVP sang Production (`PRODUCTION_ROADMAP`)

**Dự án:** TdyQuiz — Phase B.0 Migration Strategy & Vertical Slices  
**Ngày lập báo cáo:** `2026-12-04`  
**Kiến trúc mục tiêu:** Firebase Authentication (Spark) + Cloudflare Workers (Static Assets + Worker API) + Cloudflare D1 trên `https://quiz.tdy.io.vn`.  
**Trạng thái:** Kế hoạch triển khai theo từng lát cắt dọc (**Vertical Slices**) — **CHƯA triển khai code trong Phase B.0**.

---

## 1. Chiến lược Chuyển đổi Không Phá vỡ Demo MVP (Non-Disruptive Migration Strategy)

Để bảo đảm bản Demo MVP hiện có luôn chạy độc lập phục vụ trình diễn offline, kiểm thử UI nhanh và chạy CI mà không phụ thuộc kết nối mạng:

1. **Giữ nguyên 100% `MockAuthService`, `MockDataService`, `MockDemoStore` và `src/data/seed/*`:**
   - Không xóa, không làm hỏng bất kỳ tính năng hay bộ unit test nào của Demo Mode.
2. **Bảo toàn Hợp đồng Giao diện (`IAuthService` & `IDataService`):**
   - Toàn bộ các trang React trong `src/pages/*` tiếp tục chỉ gọi qua `useAppServices()` (`authService` và `dataService`), tuyệt đối không gọi trực tiếp Firebase SDK hay `fetch('/api/...')` bên trong component UI.
3. **Bổ sung Bộ Adapter Production Độc lập (`src/services/production/*`):**
   - `FirebaseAuthService` triển khai `IAuthService`: bọc Firebase Web SDK (`signInWithPopup` với `GoogleAuthProvider`), tự động lấy `idToken` và gọi `GET /api/auth/session` để phân giải trạng thái `active | pending | blocked | unregistered` từ server.
   - `ApiDataService` triển khai `IDataService`: thực hiện các lời gọi REST `/api/*` kèm header `Authorization: Bearer <firebase_id_token>`.
4. **Chuyển đổi Linh hoạt qua Cấu hình tại `src/services/serviceFactory.ts`:**
   - Dựa trên biến môi trường build-time `VITE_APP_MODE`:
     - `VITE_APP_MODE=demo` (mặc định khi phát triển local và chạy unit test): khởi tạo `MockAuthService` + `MockDataService`, hiển thị `DemoModeBanner`.
     - `VITE_APP_MODE=production` (khi build bản Production cho `quiz.tdy.io.vn`): khởi tạo `FirebaseAuthService` + `ApiDataService`, ẩn `DemoModeBanner`.
5. **Tách biệt Hoàn toàn Dữ liệu Seed Production và Dữ liệu Demo:**
   - Bộ seed Demo (`sv01@example.test`, `teacher@example.test`) chỉ dùng cho `MockDemoStore` và môi trường kiểm thử.
   - Môi trường Production D1 khởi tạo bằng schema sạch, tài khoản Owner thực tế (`INITIAL_OWNER_EMAIL`), danh sách lớp thật và bộ ngân hàng câu hỏi học thuật được giảng viên kiểm duyệt.

---

## 2. Lộ trình 10 Lát cắt Dọc (Vertical Slices)

Mỗi Vertical Slice được thiết kế khép kín từ **Database Schema → Worker API Endpoint → Service Adapter → Kiểm thử Tự động** và chỉ mở sang slice tiếp theo khi slice trước đã vượt qua kiểm thử.

### Giai đoạn B.1 — Production MVP Cốt lõi (Slices 1 → 8)

#### Slice 1: Firebase Authentication + User Bootstrap (`/api/auth/*`)
- **Mục tiêu:** Đăng nhập Google thật qua Firebase Auth, xác minh RS256 JWT bằng Google JWKS trên Cloudflare Worker, khởi tạo bảng `app_users` & `user_identities`, và tự động bootstrap tài khoản `INITIAL_OWNER_EMAIL` thành `system_role = 'owner'`.
- **Phụ thuộc:** Người dùng phê duyệt ADR-001 và cung cấp `FIREBASE_PROJECT_ID` + `INITIAL_OWNER_EMAIL`.
- **Kiểm thử nghiệm thu:**
  - Token giả, hết hạn, sai `aud`/`iss` hoặc `email_verified = false` bị chặn với `401 Unauthorized`.
  - Email khớp `INITIAL_OWNER_EMAIL` nhận đúng role `owner` và ghi `audit_logs`.

#### Slice 2: Accept List + Class Membership & Access Requests (`/api/classes`, `/api/teacher/allowlist`, `/api/access-requests`)
- **Mục tiêu:** Đưa toàn bộ luồng quản lý lớp học, thêm đơn lẻ / Bulk Add email vào `email_allowlist`, tự động ánh xạ sang `class_memberships` khi sinh viên đăng nhập, gửi yêu cầu truy cập và Giảng viên duyệt/từ chối/khóa tài khoản lên Cloudflare D1.
- **Phụ thuộc:** Slice 1.
- **Kiểm thử nghiệm thu:**
  - Sinh viên trong `email_allowlist` đăng nhập lần đầu tự động chuyển sang `active` và vào đúng lớp.
  - Sinh viên chưa có trong danh sách gửi yêu cầu → `pending` → Teacher duyệt → `active`.
  - Tài khoản `blocked` bị thu hồi quyền ngay lập tức trên request tiếp theo (độ trễ 0 giây).

#### Slice 3: Course / Chapter / Lesson / Topic Catalog (`/api/catalog`, `/api/topics`)
- **Mục tiêu:** Phục vụ danh mục học tập 4 cấp từ D1 có kiểm tra quyền theo lớp (`class_memberships` ⋈ `course_classes`) và thống kê số lượng câu hỏi `published` theo độ khó của từng chủ đề.
- **Phụ thuộc:** Slice 2.
- **Kiểm thử nghiệm thu:** Sinh viên chỉ xem được các khóa học được mở cho lớp của mình.

#### Slice 4: Teacher Question Bank Management (`/api/teacher/questions`)
- **Mục tiêu:** Cung cấp API và màn hình cho Giảng viên/Owner tạo, chỉnh sửa, lưu trữ (`archived`) và nhập hàng loạt (CSV/JSON) câu hỏi trắc nghiệm vào bảng `questions` & `question_options` kèm đánh số `version`.
- **Phụ thuộc:** Slice 3.
- **Kiểm thử nghiệm thu:** Sinh viên gọi `/api/teacher/questions` bị chặn `403 Forbidden`; câu hỏi ở trạng thái `draft` hoặc `archived` không được đưa vào đề thi mới.

#### Slice 5: Server-Side Attempt Creation + Sanitized Student Payload (`POST /api/attempts/start`, `GET /api/attempts/:id`)
- **Mục tiêu:** Sinh đề luyện tập phía server bằng thuật toán `allocateQuestionsByDifficulty` (30/50/20), kiểm tra thiếu câu hỏi (`InsufficientQuestionsError`), cố định thứ tự câu hỏi và thứ tự phương án vào `attempts` & `attempt_items` trong một D1 transaction, và chỉ trả về `StudentQuestionPayload`.
- **Phụ thuộc:** Slice 3, Slice 4.
- **Kiểm thử nghiệm thu:**
  - Kiểm tra gói tin JSON trả về không chứa `correctOptionId` hay `explanation`.
  - Nếu đã có bài `in_progress` cùng chủ đề, tự động khôi phục đúng bài đó (partial unique index `UQ_attempts_active_practice`).

#### Slice 6: Monotonic Autosave + Flag + Reload Resume (`PUT /api/attempts/:id/responses`, `POST /api/attempts/:id/flag`)
- **Mục tiêu:** Kết nối `AutosaveCoordinator` ở client với câu lệnh `INSERT ... ON CONFLICT DO UPDATE WHERE excluded.revision > attempt_responses.revision` trên D1; hỗ trợ đánh dấu câu hỏi và khôi phục hoàn chỉnh sau khi F5 hoặc đổi thiết bị.
- **Phụ thuộc:** Slice 5.
- **Kiểm thử nghiệm thu:**
  - Gói tin có `clientRevision` thấp hơn hoặc bằng `revision` hiện có trả về `{ applied: false, stale: true }` mà không ghi đè đáp án mới.
  - Khi mất mạng hoặc lỗi server, `AutosaveCoordinator` giữ lại `failedWrites` và chặn nộp bài cho tới khi retry thành công.

#### Slice 7: Idempotent Server-Side Submit & Grading (`POST /api/attempts/:id/submit`)
- **Mục tiêu:** Chấm điểm hoàn toàn trên Cloudflare Worker dựa trên `questions.correct_option_id` trong D1; áp dụng công thức chính xác `incorrect = total - correct - unanswered` và `100 * correct >= threshold * total`; chốt snapshot vào `attempt_results` và khóa `attempts.status = 'submitted'`.
- **Phụ thuộc:** Slice 6.
- **Kiểm thử nghiệm thu:**
  - Gọi `submit` nhiều lần liên tiếp cho cùng `attemptId` trả về cùng một `AttemptResultPayload` mà không tạo bản ghi trùng lặp.
  - Mọi lệnh `saveResponse` hoặc `toggleFlag` sau khi `submitted` đều bị từ chối.

#### Slice 8: Result Review & Isolated Student History (`GET /api/attempts/:id/result`, `GET /api/attempts/history`)
- **Mục tiêu:** Hiển thị kết quả chi tiết kèm giải thích tiếng Việt từ snapshot `attempt_results.graded_items_json` (chỉ tốn 1 D1 Row Read) và danh sách lịch sử làm bài cô lập chặt theo `verifiedUser.id`.
- **Phụ thuộc:** Slice 7.
- **Kiểm thử nghiệm thu:** Sinh viên B truy cập `attemptId` của Sinh viên A nhận `403 Forbidden` (chống IDOR 100%).

---

### Giai đoạn B.2 — Mở rộng Kiểm tra Tập trung & Vận hành (Slices 9 → 10)

#### Slice 9: Exam Mode (`exam_sessions`)
- **Mục tiêu:** Hỗ trợ đề kiểm tra theo lịch mở/đóng (`opens_at`, `closes_at`), giới hạn thời gian làm bài (`duration_minutes` + `expires_at`), giới hạn số lượt làm (`max_attempts`) và chính sách công bố đáp án (`after_close`).
- **Phụ thuộc:** Slice 8.

#### Slice 10: Audit Trail UI & Operational Monitoring (`/api/owner/audit-logs`)
- **Mục tiêu:** Màn hình tra cứu `audit_logs` dành cho Owner, công cụ xuất sao lưu dữ liệu lớp học/kết quả ra CSV/JSON và theo dõi ngưỡng sử dụng quota D1 hàng ngày.
- **Phụ thuộc:** Slice 2, Slice 8.

---

## 3. Chiến lược Kiểm thử & Tiêu chí Phát hành Production (Test Strategy & Release Criteria)

### 3.1. Ba Tầng Kiểm thử Bắt buộc
1. **Unit Tests (`tests/unit/*.test.ts`):** Kiểm thử toàn bộ pure functions (`email`, `quiz`, `scoring`, `autosave`, JWT claim validator) không phụ thuộc mạng.
2. **Worker API & D1 Integration Tests:** Chạy kiểm thử tích hợp trên SQLite/D1 local cho toàn bộ ràng buộc khóa ngoại, partial unique index, monotonic revision upsert, idempotent submit và chống IDOR.
3. **End-to-End Browser Verification (Playwright):** Kiểm thử toàn bộ kịch bản **Test A → Test G** trên giao diện thật và xác minh tab Network không rò rỉ đáp án khi đang làm bài.

### 3.2. Checklist Nghiệm thu Trước khi Mở Domain `https://quiz.tdy.io.vn` (Release Gate)
- [ ] `bun run lint`, `bun run test`, `bun run build` đạt 100% trên CI.
- [ ] Demo Mode (`VITE_APP_MODE=demo`) vẫn hoạt động độc lập, không bị ảnh hưởng bởi mã nguồn Production.
- [ ] Đăng nhập Google qua Firebase Auth chỉ chấp nhận token hợp lệ có `email_verified === true`.
- [ ] Kiểm tra bảo mật Network payload: `POST /api/attempts/start` và `GET /api/attempts/:id` tuyệt đối không chứa `correctOptionId` hay `explanation`.
- [ ] Kiểm tra IDOR: User A không thể đọc/sửa/nộp `attemptId` của User B.
- [ ] Kiểm tra D1 `EXPLAIN QUERY PLAN` cho các truy vấn chính: 100% sử dụng Index, không có full-table scan.
- [ ] Cài đặt Custom Domain `quiz.tdy.io.vn` trên Cloudflare Workers với HTTPS bắt buộc và CORS giới hạn đúng origin.
