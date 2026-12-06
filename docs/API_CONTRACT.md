# HỢP ĐỒNG API HỆ THỐNG TDYQUIZ (CLOUDFLARE WORKER + D1)

- **Phiên bản:** `1.3.0` (Phase GL-43 — Rate-Limit Isolation, Auth NAT Burst Safety, Fail-Closed Bindings & Bootstrap Contract Sync)
- **Kiến trúc phục vụ:** Same-origin Cloudflare Worker (`/api/*`) kết hợp Static Assets (`ASSETS` kèm `public/_headers`).
- **Xác thực:** `Authorization: Bearer <FIREBASE_ID_TOKEN>` (RS256 JWT xác thực qua Google SecureToken JWKS).
- **Bảo vệ Kích thước Payload (Streaming `413 PAYLOAD_TOO_LARGE`):** Mọi request ghi JSON chuẩn (bao gồm `POST /api/auth/bootstrap-owner`) bị giới hạn ở `128 KiB` (`131_072` bytes); riêng endpoint nhập câu hỏi (`/api/teacher/questions/import/*`) có giới hạn `512 KiB` (`524_288` bytes). Vượt ngưỡng trả `413` với mã `PAYLOAD_TOO_LARGE`.
- **Rate Limiting (`[[ratelimits]]` — `429 RATE_LIMITED` + `Retry-After` & Fail-Closed `503 RATE_LIMIT_UNAVAILABLE`):**
  - Tích hợp 5 Cloudflare Rate Limiting bindings chu kỳ `60s` (bộ đếm xấp xỉ theo từng PoP — per-PoP approximate counters) với dải `namespace_id` **tách biệt hoàn toàn** giữa Production (`1001`–`1005`) và Staging (`2001`–`2005`): `RL_AUTH` (`30/60s`), `RL_ACCESS_REQUESTS` (`10/60s`), `RL_TEACHER_ADMIN` (`60/60s`), `RL_QUESTION_IMPORT` (`30/60s`), `RL_ATTEMPTS` (`120/60s`).
  - **Fail-Closed trên Staging & Production (`REQUIRE_RATE_LIMITS: "true"`):** Nếu bất kỳ binding bắt buộc nào bị thiếu trong runtime khi `REQUIRE_RATE_LIMITS="true"`, Worker lập tức từ chối yêu cầu ở chế độ fail-closed với HTTP `503` (`error.code = "RATE_LIMIT_UNAVAILABLE"`) và ghi mã log an toàn `[worker] RATE_LIMIT_BINDING_MISSING`. Chỉ ở chế độ phát triển/unit test cục bộ (khi `REQUIRE_RATE_LIMITS` không bật `"true"` và không truyền mock binding), việc bỏ qua binding mới được phép để hỗ trợ chạy thử cục bộ.
  - **An toàn NAT Lớp học trên `RL_AUTH` (`GL43-02`):** Các endpoint xác thực (`/api/auth/session`, `/api/auth/bootstrap-owner`, `/api/auth/initialize`, `/api/auth/sync-profile`) phân tách 2 tầng khóa: request thiếu hoặc sai Bearer token bị tính vào khóa IP tiền xác thực (`auth-*-unauth:<cf-connecting-ip>`), trong khi request có Firebase ID Token hợp lệ chỉ xác minh chữ ký **đúng 1 lần** và tính vào khóa riêng theo từng người dùng (`auth-*:user:<firebaseUid>`). Nhờ đó 50+ sinh viên dùng chung một IP NAT của trường không bao giờ chặn chéo (`429`) lẫn nhau.
- **Bảo mật HTTP Headers trên mọi phản hồi `/api/*`:**
  - `Content-Type: application/json; charset=utf-8`
  - `Cache-Control: no-store`
  - `X-Content-Type-Options: nosniff`
  - `X-Frame-Options: DENY`
  - `Referrer-Policy: strict-origin-when-cross-origin`

---

## 1. Cấu trúc lỗi chuẩn hóa

- Các endpoint nền tảng Slice 1A (`/api/auth/session`, `/api/auth/bootstrap-owner`) giữ nguyên định dạng tương thích ngược cho `401`/`405`/`409`:
  ```json
  { "error": "Unauthorized" }
  ```
- Tất cả các lỗi kiểm soát payload (`400 VALIDATION_ERROR`, `413 PAYLOAD_TOO_LARGE`, `429 RATE_LIMITED`, `503 RATE_LIMIT_UNAVAILABLE`) và các endpoint nghiệp vụ Slices 1B & 2–8 trả về cấu trúc lỗi có mã định danh rõ ràng:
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
| `GET` | `/api/ready` | Công khai | Kiểm tra kết nối D1, đủ **22 bảng D1** (`0001` + `0002` + `0003` + `0004`), **7 triggers**, cột schema `0003` & `0004`, `FIREBASE_PROJECT_ID` và `ownerConfigured`. Chỉ trả các trường tổng quan an toàn (`infrastructureReady`, `applicationSetup: { ownerConfigured, ownerBootstrapped }`, `presentTablesCount`, `presentTriggersCount`, `checks`) và **không** xuất `missingTables` / `missingTriggers` ra công khai. Trả về `200` khi sẵn sàng, `503` khi thiếu. |

### 2.2. Xác thực & Vòng đời Tài khoản (Slice 1A & Slice 1B)
| Phương thức | Đường dẫn | Quyền yêu cầu | Mô tả |
| --- | --- | --- | --- |
| `GET` | `/api/auth/session` | Firebase ID Token | Truy vấn trạng thái phiên hiện tại (100% read-only trên D1), bao gồm `classIds` từ `class_memberships` đang hoạt động. Xác minh token 1 lần và giới hạn tần suất theo `auth-session:user:<firebaseUid>` (request thiếu/sai token bị giới hạn riêng theo `auth-session-unauth:<ip>`). |
| `POST` | `/api/auth/bootstrap-owner` | Firebase ID Token (`INITIAL_OWNER_EMAIL`) | Khởi tạo Owner đầu tiên một lần duy nhất. Đọc body stream một lần duy nhất (giới hạn `128 KiB` -> `413 PAYLOAD_TOO_LARGE`), **bắt buộc có JSON `{ "confirmBootstrap": true }`** (thiếu hoặc khác `true` trả `400 VALIDATION_ERROR`), cho phép truyền tùy chọn `displayName` và bỏ qua mọi trường định danh do client tự gửi (`userId`, `email`, `role`). |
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
| `POST` | `/api/allowlist/bulk` | `teacher` / `owner` | Thêm hàng loạt email sinh viên vào lớp học (Bulk Add, tối đa `500` email mỗi request; vượt giới hạn trả `400 VALIDATION_ERROR`). |
| `PATCH` | `/api/allowlist/:id` | `teacher` / `owner` | Cập nhật trạng thái (`active`/`blocked`), lớp hoặc email; tự động đối soát/thu hồi `class_memberships` của email/lớp cũ (`membership_status = 'suspended'`), nâng `min_valid_auth_time` khi khóa và **không bao giờ tự mở khóa tài khoản có `block_scope = 'global'`**; `POST /api/owner/users/:userId/block-scope` quản lý khóa toàn cục và `POST /api/owner/users/:userId/revoke-sessions` thu hồi phiên tức thời qua `min_valid_auth_time` bởi `owner`. |
| `DELETE` | `/api/allowlist/:id` | `teacher` / `owner` | Xóa mục khỏi Accept List, chuyển `class_memberships` tương ứng sang `suspended` (bảo toàn lịch sử) và đồng bộ trạng thái tài khoản nếu không còn lớp hoạt động. |
| `GET` | `/api/access-requests/me` | Đã đăng nhập | Xem yêu cầu truy cập gần nhất của chính người dùng đang đăng nhập. |
| `POST` | `/api/access-requests` | Đã đăng nhập | Sinh viên gửi hoặc cập nhật yêu cầu xin vào lớp học (`status = 'pending'`). |
| `GET` | `/api/access-requests` | `teacher` / `owner` | Danh sách yêu cầu truy cập (hỗ trợ `?status=pending`, giảng viên chỉ thấy yêu cầu thuộc các lớp mình quản lý). |
| `POST` | `/api/access-requests/:id/approve` | `teacher` / `owner` | Phê duyệt yêu cầu truy cập nguyên tử với single-winner `decision_nonce` lease-and-claim; kiểm tra quyền quản lý lớp mục tiêu kể cả khi có `overrideClassId` (`403 FORBIDDEN`), trả `409 REQUEST_ALREADY_REVIEWED` khi tranh chấp đồng thời. |
| `POST` | `/api/access-requests/:id/reject` | `teacher` / `owner` | Từ chối yêu cầu truy cập nguyên tử với `decision_nonce` claim (`409 REQUEST_ALREADY_REVIEWED` khi đã xử lý). |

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
| `GET` | `/api/teacher/questions` | `teacher` / `owner` | Danh sách câu hỏi (Option B Scoped: `teacher` chỉ xem được câu hỏi thuộc khóa học gắn với các lớp mình quản lý qua `classes.owner_teacher_id`; `owner` xem toàn bộ). Hỗ trợ lọc `topicId`, `difficulty`, `status`, `search`. |
| `POST` | `/api/teacher/questions` | `teacher` / `owner` | Tạo câu hỏi mới (2–6 phương án) sau khi kiểm tra quyền phạm vi `topicId`. |
| `PATCH` | `/api/teacher/questions/:questionId` | `teacher` / `owner` | Cập nhật câu hỏi trong phạm vi quản lý, tự động tăng `version = version + 1`. |
| `POST` | `/api/teacher/questions/:questionId/publish` | `teacher` / `owner` | Xuất bản câu hỏi trong phạm vi quản lý sau khi kiểm tra tính toàn vẹn của đáp án đúng. |
| `POST` | `/api/teacher/questions/:questionId/archive` | `teacher` / `owner` | Lưu trữ câu hỏi (`status = 'archived'`) trong phạm vi quản lý. |
| `POST` | `/api/teacher/questions/import/preview` | `teacher` / `owner` | Phân tích cú pháp CSV (RFC-4180) hoặc JSON và kiểm tra quyền `topicId` của từng dòng mà chưa ghi vào D1. |
| `POST` | `/api/teacher/questions/import/commit` | `teacher` / `owner` | Ghi câu hỏi hợp lệ vào D1 với trần **`MAX_QUESTIONS_PER_COMMIT_REQUEST = 40` câu/request** (`400 VALIDATION_ERROR` nếu vượt quá). Client chia nhỏ tối đa ~500 câu thành các chunk `<= 40` kèm `idempotencyKey`, `chunkIndex`, `totalChunks`, `totalRows`. Server tự tính SHA-256 chuẩn hóa (`payload_sha256`) và lưu trên `question_import_job_chunks` (migration `0004`): retry cùng `(idempotencyKey, chunkIndex)` với nội dung giống hệt sẽ deduplicate (`deduplicated: true`, `chunkImportedCount: 0`, không thêm bản ghi hay audit log); nếu nội dung khác trả ngay **`409 CONFLICT`** (`details.reason = 'CHUNK_PAYLOAD_MISMATCH'`, `recoverable: false`). Mọi câu lệnh ghi `questions`, `question_options` và cập nhật tiến độ `question_import_job_chunks` trong từng sub-batch 8 câu đều được rào chặn ở cấp SQL (`INSERT ... SELECT ... WHERE EXISTS` kiểm tra `job_id`, `chunk_index`, `status = 'in_progress'`, `claim_token`, `payload_sha256`, `claim_expires_at > now`, gia hạn lease `DEFAULT_IMPORT_CHUNK_CLAIM_TTL_MS = 30_000` ms mỗi sub-batch và kiểm tra `RETURNING` / `meta.changes`). Worker mất claim không thể chèn câu hỏi/phương án, cập nhật ledger, finalize chunk, ghi audit log hay ghi đè tổng hợp job và trả về **`409 CONFLICT`** (`details.reason = 'CHUNK_CLAIM_SUPERSEDED'`, `recoverable: true`, `Retry-After: 2`). Tiến độ `question_import_jobs` được tính lại bằng **một câu lệnh `UPDATE ... RETURNING` nguyên tử** tổng hợp trực tiếp từ `question_import_job_chunks` nên không thể bị ghi đè bởi snapshot cũ khi nhiều chunk hoàn tất đồng thời; nếu chunk lỗi giữa chừng (`partial`), retry cùng nội dung phục hồi các dòng chưa ghi nhờ `committed_row_indices_json` mà không tạo trùng (kể cả khi không có `external_code`). |

### 2.6. Làm bài, Autosave, Chấm điểm & Thống kê (Slices 5–8)
| Phương thức | Đường dẫn | Quyền yêu cầu | Mô tả |
| --- | --- | --- | --- |
| `POST` | `/api/attempts` | `active` | Bắt đầu hoặc tiếp tục bài làm đang dở (`in_progress`). Ngưỡng đạt `passThresholdPercent` **luôn lấy từ `topics.default_pass_threshold_percent` ở server** — mọi `config.passThresholdPercent` từ client bị từ chối với `400 VALIDATION_ERROR`. Đóng băng `question_snapshot_json` vào `attempt_items`. |
| `GET` | `/api/attempts/:attemptId` | Chủ sở hữu bài làm | Tải dữ liệu bài làm đang diễn ra. **Tuyệt đối không trả về `correctOptionId` hoặc `explanation`.** |
| `PUT` | `/api/attempts/:attemptId/responses/:questionId` | Chủ sở hữu bài làm | Lưu tự động câu trả lời đơn điệu có guard ở cấp SQL (`WHERE excluded.revision > attempt_responses.revision AND EXISTS (... attempts.status = 'in_progress' AND submission_started_at IS NULL)`). Trả `409 ATTEMPT_NOT_IN_PROGRESS` nếu bài đang chốt/đã nộp. |
| `POST` | `/api/attempts/:attemptId/flags/:questionId` | Chủ sở hữu bài làm | Đánh dấu / bỏ đánh dấu câu hỏi với guard SQL `status = 'in_progress' AND submission_started_at IS NULL` (`409 ATTEMPT_NOT_IN_PROGRESS` nếu đã khóa nộp). |
| `POST` | `/api/attempts/:attemptId/submit` | Chủ sở hữu bài làm | Chiếm khóa finalization nguyên tử (`submission_started_at`, `submission_lease_token`, `submission_lease_expires_at` với **`DEFAULT_SUBMISSION_LEASE_TTL_MS = 30_000` ms / 30 giây** kèm reclaim tự động khi lease hết hạn), đọc responses đã cam kết trước khóa, chấm điểm trên `question_snapshot_json` và lưu đúng 1 dòng `attempt_results`. Worker cũ có token đã bị thay thế không thể finalize (`409 ATTEMPT_FINALIZING`, `details.reason = 'LEASE_TOKEN_SUPERSEDED'`). Idempotent khi gọi lại; nếu worker khác đang giữ lease còn hiệu lực trả `409 ATTEMPT_FINALIZING` kèm header `Retry-After: 3` và `details.leaseTtlSeconds = 30`. |
| `GET` | `/api/results/:attemptId` | Chủ sở hữu hoặc `teacher`/`owner` | Xem kết quả chi tiết, đáp án đúng và giải thích sau khi bài làm đã nộp. |
| `GET` | `/api/history` | `active` | Lịch sử các lượt làm bài của người dùng hiện tại. |
| `GET` | `/api/dashboard/student` | `active` | Số liệu tổng quan học tập của sinh viên. |
| `GET` | `/api/dashboard/teacher` | `teacher` / `owner` | Số liệu tổng quan quản trị lớp học của giảng viên. |
