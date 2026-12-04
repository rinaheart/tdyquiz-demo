# HỢP ĐỒNG API HỆ THỐNG TDYQUIZ (CLOUDFLARE WORKER + D1)

- **Phiên bản:** `1.0.0` (Production MVP — Slices 1A, 1B, 2–8)
- **Kiến trúc phục vụ:** Same-origin Cloudflare Worker (`/api/*`) kết hợp Static Assets (`ASSETS`).
- **Xác thực:** `Authorization: Bearer <FIREBASE_ID_TOKEN>` (RS256 JWT xác thực qua Google SecureToken JWKS).
- **Bảo mật HTTP Headers trên mọi phản hồi `/api/*`:**
  - `Content-Type: application/json; charset=utf-8`
  - `Cache-Control: no-store`
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`

---

## 1. Cấu trúc lỗi chuẩn hóa

- Các endpoint nền tảng Slice 1A (`/api/auth/session`, `/api/auth/bootstrap-owner`) giữ nguyên định dạng tương thích ngược:
  ```json
  { "error": "Unauthorized" }
  ```
- Tất cả các endpoint nghiệp vụ Slices 1B & 2–8 trả về cấu trúc lỗi có mã định danh rõ ràng:
  ```json
  {
    "error": {
      "code": "INSUFFICIENT_QUESTIONS",
      "message": "Ngân hàng câu hỏi của chủ đề chưa đủ số lượng theo cấu hình độ khó.",
      "details": {
        "shortages": [{ "difficulty": "hard", "required": 2, "available": 1 }]
      }
    }
  }
  ```

---

## 2. Danh mục Endpoint

### 2.1. Health & Readiness
| Phương thức | Đường dẫn | Quyền yêu cầu | Mô tả |
| --- | --- | --- | --- |
| `GET`, `HEAD` | `/api/health` | Công khai | Kiểm tra tiến trình Worker (`200 OK`, `{"ok":true}`). |
| `GET` | `/api/ready` | Công khai | Kiểm tra sự tồn tại của toàn bộ **20 bảng D1** (`0001_auth_core.sql` + `0002_business_schema.sql`). Trả về `200` khi đủ 20 bảng, `503` khi thiếu bảng. |

### 2.2. Xác thực & Vòng đời Tài khoản (Slice 1A & Slice 1B)
| Phương thức | Đường dẫn | Quyền yêu cầu | Mô tả |
| --- | --- | --- | --- |
| `GET` | `/api/auth/session` | Firebase ID Token | Truy vấn trạng thái phiên hiện tại (100% read-only trên D1), bao gồm `classIds` từ `class_memberships` đang hoạt động. |
| `POST` | `/api/auth/bootstrap-owner` | Firebase ID Token (`INITIAL_OWNER_EMAIL`) | Khởi tạo Owner đầu tiên một lần duy nhất (`confirmBootstrap: true`). |
| `POST` | `/api/auth/initialize` | Firebase ID Token | Khởi tạo/đồng bộ tài khoản sau khi đăng nhập Google: phát hiện `owner_bootstrap_required`, liên kết `user_identities`, đồng bộ `email_allowlist` sang `class_memberships`, không bao giờ tự mở khóa tài khoản `blocked`. |
| `POST` | `/api/auth/sync-profile` | Firebase ID Token | Đồng bộ địa chỉ email mới khi người dùng đổi email Google trên cùng `firebase_uid` (kiểm tra chống trùng email và ghi `USER_EMAIL_SYNCHRONIZED` vào `audit_logs`). |

### 2.3. Quản lý Lớp học, Accept List & Yêu cầu Truy cập (Slice 2)
| Phương thức | Đường dẫn | Quyền yêu cầu | Mô tả |
| --- | --- | --- | --- |
| `GET` | `/api/classes` | Đã đăng nhập | Danh sách các lớp học phần đang hoạt động (`is_archived = 0`). |
| `POST` | `/api/classes` | `teacher` / `owner` | Tạo lớp học phần mới. |
| `PATCH` | `/api/classes/:classId` | `teacher` / `owner` | Cập nhật thông tin lớp học phần. |
| `POST` | `/api/classes/:classId/archive` | `teacher` / `owner` | Lưu trữ lớp học phần (`is_archived = 1`). |
| `GET` | `/api/owner/teachers` | `owner` | Danh sách tài khoản Giảng viên & Owner. |
| `POST` | `/api/owner/teachers` | `owner` | Cấp quyền `teacher` hoặc thu hồi về `student` và gán phụ trách lớp. |
| `GET` | `/api/allowlist` | `teacher` / `owner` | Danh sách Accept List sinh viên. |
| `POST` | `/api/allowlist` | `teacher` / `owner` | Thêm một sinh viên vào Accept List (đồng thời đồng bộ `class_memberships` nếu tài khoản đã tồn tại). |
| `POST` | `/api/allowlist/bulk` | `teacher` / `owner` | Thêm hàng loạt email sinh viên vào lớp học (Bulk Add). |
| `PATCH` | `/api/allowlist/:id` | `teacher` / `owner` | Cập nhật trạng thái (`active`/`blocked`), lớp hoặc thông tin sinh viên; tự động nâng `min_valid_auth_time` khi khóa tài khoản. |
| `DELETE` | `/api/allowlist/:id` | `teacher` / `owner` | Xóa mục khỏi Accept List và thu hồi `class_memberships` tương ứng. |
| `GET` | `/api/access-requests/me` | Đã đăng nhập | Xem yêu cầu truy cập gần nhất của chính người dùng đang đăng nhập. |
| `POST` | `/api/access-requests` | Đã đăng nhập | Sinh viên gửi hoặc cập nhật yêu cầu xin vào lớp học (`status = 'pending'`). |
| `GET` | `/api/access-requests` | `teacher` / `owner` | Danh sách yêu cầu truy cập (hỗ trợ `?status=pending`). |
| `POST` | `/api/access-requests/:id/approve` | `teacher` / `owner` | Phê duyệt yêu cầu truy cập nguyên tử với kiểm tra `WHERE status = 'pending'` chống duyệt trùng (`409 REQUEST_ALREADY_REVIEWED`). |
| `POST` | `/api/access-requests/:id/reject` | `teacher` / `owner` | Từ chối yêu cầu truy cập nguyên tử (`WHERE status = 'pending'`). |

### 2.4. Danh mục Khóa học & Chủ đề theo Lớp (Slice 3)
| Phương thức | Đường dẫn | Quyền yêu cầu | Mô tả |
| --- | --- | --- | --- |
| `GET` | `/api/catalog` | `active` (`student`/`teacher`/`owner`) | Danh sách khóa học, chương, bài học và chủ đề được phân quyền theo `course_classes` của sinh viên. |
| `GET` | `/api/topics` | `active` | Danh sách chủ đề kèm thống kê số lượng câu hỏi `published` theo từng độ khó (`GROUP BY topic_id, difficulty`) và điểm cao nhất của sinh viên. |
| `GET` | `/api/topics/:topicId` | `active` | Chi tiết một chủ đề kèm kiểm tra quyền truy cập lớp học (`403 TOPIC_FORBIDDEN` nếu lớp của sinh viên không được gán khóa học). |
| `POST` | `/api/owner/courses` | `teacher` / `owner` | Tạo khóa học mới và gán danh sách lớp được phép học. |
| `PUT` | `/api/owner/courses/:courseId/classes` | `teacher` / `owner` | Cập nhật danh sách lớp được phép học khóa học. |
| `POST` | `/api/owner/chapters` | `teacher` / `owner` | Tạo chương học mới trong khóa học. |
| `POST` | `/api/owner/lessons` | `teacher` / `owner` | Tạo bài học mới trong chương. |
| `POST` | `/api/owner/topics` | `teacher` / `owner` | Tạo chủ đề trắc nghiệm mới trong bài học. |

### 2.5. Ngân hàng Câu hỏi & Nhập CSV/JSON (Slice 4)
| Phương thức | Đường dẫn | Quyền yêu cầu | Mô tả |
| --- | --- | --- | --- |
| `GET` | `/api/teacher/questions` | `teacher` / `owner` | Danh sách câu hỏi kèm đầy đủ phương án, đáp án đúng, giải thích, phiên bản (`version`) và trạng thái (`draft`/`published`/`archived`). Hỗ trợ lọc `topicId`, `difficulty`, `status`, `search`. |
| `POST` | `/api/teacher/questions` | `teacher` / `owner` | Tạo câu hỏi mới kèm 2–6 phương án lựa chọn. |
| `PATCH` | `/api/teacher/questions/:questionId` | `teacher` / `owner` | Cập nhật câu hỏi, tự động tăng `version = version + 1`. |
| `POST` | `/api/teacher/questions/:questionId/publish` | `teacher` / `owner` | Xuất bản câu hỏi sau khi kiểm tra tính toàn vẹn của đáp án đúng. |
| `POST` | `/api/teacher/questions/:questionId/archive` | `teacher` / `owner` | Lưu trữ câu hỏi (`status = 'archived'`). |
| `POST` | `/api/teacher/questions/import/preview` | `teacher` / `owner` | Phân tích cú pháp CSV (RFC-4180) hoặc JSON và trả về bảng kiểm tra hợp lệ từng dòng mà chưa ghi vào D1. |
| `POST` | `/api/teacher/questions/import/commit` | `teacher` / `owner` | Ghi các câu hỏi hợp lệ vào D1 theo từng lô an toàn (`20` câu hỏi/lô `db.batch`) và ghi nhật ký `QUESTION_IMPORT_COMMITTED`. |

### 2.6. Làm bài, Autosave, Chấm điểm & Thống kê (Slices 5–8)
| Phương thức | Đường dẫn | Quyền yêu cầu | Mô tả |
| --- | --- | --- | --- |
| `POST` | `/api/attempts` | `active` | Bắt đầu hoặc tiếp tục bài làm đang dở (`in_progress`). Khi tạo bài mới, hệ thống rút câu hỏi theo tỷ lệ độ khó và đóng băng bản chụp câu hỏi (`question_snapshot_json`) vào `attempt_items`. |
| `GET` | `/api/attempts/:attemptId` | Chủ sở hữu bài làm | Tải dữ liệu bài làm đang diễn ra. **Tuyệt đối không trả về `correctOptionId` hoặc `explanation`.** |
| `PUT` | `/api/attempts/:attemptId/responses/:questionId` | Chủ sở hữu bài làm | Lưu tự động câu trả lời với kiểm soát đơn điệu `clientRevision > current.revision` (trả về `{ applied, stale, response }`). |
| `POST` | `/api/attempts/:attemptId/flags/:questionId` | Chủ sở hữu bài làm | Đánh dấu / bỏ đánh dấu câu hỏi cần xem lại. |
| `POST` | `/api/attempts/:attemptId/submit` | Chủ sở hữu bài làm | Nộp bài và chấm điểm nguyên tử ở phía máy chủ dựa trên `question_snapshot_json` đã đóng băng lúc bắt đầu làm bài. Idempotent khi gọi lặp lại. |
| `GET` | `/api/results/:attemptId` | Chủ sở hữu hoặc `teacher`/`owner` | Xem kết quả chi tiết, đáp án đúng và giải thích sau khi bài làm đã nộp. |
| `GET` | `/api/history` | `active` | Lịch sử các lượt làm bài của người dùng hiện tại. |
| `GET` | `/api/dashboard/student` | `active` | Số liệu tổng quan học tập của sinh viên. |
| `GET` | `/api/dashboard/teacher` | `teacher` / `owner` | Số liệu tổng quan quản trị lớp học của giảng viên. |
