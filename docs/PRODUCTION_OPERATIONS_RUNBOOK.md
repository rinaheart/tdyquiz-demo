# SỔ TAY VẬN HÀNH PRODUCTION (PRODUCTION OPERATIONS RUNBOOK)

Tài liệu này quy định quy trình vận hành hàng ngày, sao lưu – phục hồi dữ liệu Cloudflare D1, xử lý sự cố và quy trình thu hồi quyền truy cập cho hệ thống **TdyQuiz** tại `https://quiz.tdy.io.vn`.

---

## 1. Giám sát sức khỏe hệ thống

1. **Liveness Probe (`GET /api/health`):**
   - Kiểm tra Worker runtime phản hồi JSON `{"ok":true}` với mã `200`.
2. **Database Readiness Probe (`GET /api/ready`):**
   - Kiểm tra kết nối tới Cloudflare D1 và xác nhận đủ **22 bảng** (`system_settings`, `app_users`, `user_identities`, `audit_logs`, `classes`, `email_allowlist`, `class_memberships`, `access_requests`, `courses`, `course_classes`, `chapters`, `lessons`, `topics`, `questions`, `question_options`, `exam_sessions`, `attempts`, `attempt_items`, `attempt_responses`, `attempt_results`, `question_import_jobs`, `question_import_job_chunks`), đủ **7 SQLite triggers**, cột schema `0003`, bảng/cột schema `0004` (`schema0004`), `FIREBASE_PROJECT_ID`, và `ownerConfigured`.
   - Phản hồi `/api/ready` tách rõ `infrastructureReady` và `applicationSetup` (`ownerConfigured`, `ownerBootstrapped`), **không** xuất danh sách `missingTables`/`missingTriggers` ra public; nếu trả về `503`, đối chiếu `presentTablesCount`, `presentTriggersCount` và các cờ boolean trong `checks`.

---

## 2. Sao lưu & Phục hồi dữ liệu (Backup, Time Travel & Restore Drill)

### 2.1. Xuất bản sao lưu SQL từ D1 Production
Trước mỗi lần chạy migration mới hoặc trước mỗi đợt kiểm tra định kỳ:
```bash
bunx wrangler d1 export tdyquiz-prod --remote --output="./backups/tdyquiz-prod-$(date +%Y%m%d-%H%M%S).sql" --config wrangler.production.jsonc
```

### 2.2. Khôi phục bằng Cloudflare D1 Time Travel
Cloudflare D1 tự động lưu lịch sử điểm khôi phục (Point-in-Time Recovery):
1. Xem bookmark tại thời điểm trước khi xảy ra sự cố:
   ```bash
   bunx wrangler d1 time-travel info tdyquiz-prod --timestamp="2026-12-04T06:00:00Z" --config wrangler.production.jsonc
   ```
2. Khôi phục về bookmark đã chọn:
   ```bash
   bunx wrangler d1 time-travel restore tdyquiz-prod --bookmark="<BOOKMARK_ID>" --config wrangler.production.jsonc
   ```

### 2.3. Diễn tập sao lưu & phục hồi cục bộ và kiểm thử tải (`Restore Drill`, `Local Smoke` & `Staging Load Test`)
1. **Diễn tập sao lưu & phục hồi cục bộ (`bun run restore:drill:local`):**
   Xác minh toàn bộ **22 bảng**, **7 triggers**, cả hai lộ trình nâng cấp (`0001+0002 → 0003 → 0004` và `0001+0002+0003 → 0004`) và ràng buộc khóa ngoại (`PRAGMA foreign_key_check = 0`):
   ```bash
   bun run restore:drill:local
   ```
2. **Kiểm thử khói đồng thời cục bộ (`bun run load:test:local`):**
   Chạy trên Miniflare + D1 cục bộ trong-process (mặc định 15 SV) để kiểm tra tính toàn vẹn dữ liệu; **không thay thế** kiểm thử tải Staging:
   ```bash
   bun run load:test:local
   ```
3. **Kiểm thử tải trên môi trường Staging thực tế (`bun run load:test:staging` — KHÔNG chạy trong CI, KHÔNG bao giờ chạy lên Production):**
   - Hỗ trợ các mức tải: `LOAD_TEST_CCU=50`, `100`, hoặc `150`. *(Trạng thái hiện tại: cả 3 mức `50 / 100 / 150` CCU đã được kiểm chứng đầy đủ bằng mock workload tests ngoại tuyến trong `tests/unit/loadTestStaging.test.ts`; kiểm thử tải từ xa trên staging thực tế vẫn ở trạng thái **chưa thực thi**, chờ người vận hành chuẩn bị môi trường staging).*
   - Điều kiện bắt buộc: `LOAD_TEST_TARGET=staging`, `LOAD_TEST_BASE_URL` phải là HTTPS thuộc danh sách `LOAD_TEST_STAGING_ALLOWLIST` (từ chối tuyệt đối `quiz.tdy.io.vn`, `tdy.io.vn` và mọi subdomain `*.tdy.io.vn`), không cho phép redirect sang hostname khác, không tự bootstrap Owner hay tạo dữ liệu quản trị, và `LOAD_TEST_TOKENS_JSON` phải chứa đủ ít nhất `CCU` token của các **tài khoản test thực sự khác nhau** đã được cấp quyền vào lớp & chủ đề test trên staging.
   - **Preflight bắt buộc trước khi tạo bất kỳ bài làm nào (`/api/attempts/start`):**
     1. `GET /api/health` (`200`, `ok = true`) và `GET /api/ready` (`200`, `ready = true`).
     2. Gọi `POST /api/auth/initialize` cho **toàn bộ `CCU` token** (không chỉ token đầu tiên), xác nhận mọi tài khoản đều `status = 'active'`, phản hồi có `user.id` hợp lệ và **tất cả `CCU` token ánh xạ tới đúng `CCU` `user.id` khác nhau** (từ chối ngay `DUPLICATE_STAGING_USER_ID` nếu nhiều token thuộc cùng một tài khoản).
     3. Gọi `GET /api/topics` cho **toàn bộ `CCU` tài khoản**, xác nhận mọi tài khoản đều truy cập được chủ đề mục tiêu có đủ câu hỏi đã xuất bản (từ chối `STAGING_TOPIC_ACCESS_DENIED` trước workload nếu bất kỳ tài khoản nào thiếu quyền).
   - **Bảo mật redaction token toàn diện:** Mọi nhánh lỗi HTTP, preflight, redirect (`Location`), timeout, lỗi mạng, báo cáo JSON và thông báo CLI `stderr` đều được sanitize tự động (`sanitizeErrorMessage` / `formatStagingCliError`), không bao giờ làm rò rỉ token hay chuỗi JWT phản chiếu từ server.
   ```bash
   LOAD_TEST_TARGET=staging \
   LOAD_TEST_CCU=50 \
   LOAD_TEST_BASE_URL="https://staging-tdyquiz.example.workers.dev" \
   LOAD_TEST_STAGING_ALLOWLIST="staging-tdyquiz.example.workers.dev" \
   LOAD_TEST_TOPIC_ID="<STAGING_TEST_TOPIC_ID>" \
   LOAD_TEST_TOKENS_JSON='["<TEST_TOKEN_1>", "...50 distinct staging student tokens..."]' \
   bun run load:test:staging
   ```

---

## 3. Quy trình vận hành tài khoản & bảo mật

1. **Khóa tài khoản sinh viên vi phạm hoặc nghỉ học (`allowlist` vs `global` block):**
   - Giảng viên mở `/teacher/allowlist` chuyển trạng thái sang **Bị khóa (`blocked`)**: thu hồi membership của lớp đó (`membership_status = 'suspended'`), và chỉ chuyển `account_status = 'blocked'` (`block_scope = 'allowlist'`) nếu sinh viên không còn lớp nào đang `active`.
   - Owner có thể áp dụng khóa toàn cục (`block_scope = 'global'`) để nâng `min_valid_auth_time`, vô hiệu hóa tức thì mọi token đã cấp (`0s` lag) và **ngăn tuyệt đối việc mở khóa gián tiếp qua thao tác Allowlist**.
2. **Đồng bộ khi người dùng đổi địa chỉ email Google:**
   - Khi sinh viên/giảng viên đổi email trên cùng tài khoản Google (`firebase_uid` giữ nguyên), banner nhắc **"Email tài khoản Google đã thay đổi"** và nút **"Đồng bộ email Google mới"** (gọi `POST /api/auth/sync-profile`) xuất hiện ngay trên thanh `AppShell` (áp dụng cho cả tài khoản đã `active` mà không bị chuyển hướng mất nút).
   - Hệ thống kiểm tra chống trùng lặp email (`409 EMAIL_CONFLICT`) và ghi bản ghi `USER_EMAIL_SYNCHRONIZED` vào `audit_logs`.
3. **Tra cứu nhật ký kiểm toán (`audit_logs`):**
   ```bash
   bunx wrangler d1 execute tdyquiz-prod --remote --config wrangler.production.jsonc \
     --command "SELECT action, actor_user_id, target_type, target_id, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 50;"
   ```
4. **Cơ chế khôi phục khóa nộp bài (`Attempt Finalization Lease — TTL 30 giây`):**
   - Khi sinh viên nhấn nộp bài (`POST /api/attempts/:attemptId/submit`), Worker giữ khóa lease trong **`DEFAULT_SUBMISSION_LEASE_TTL_MS = 30_000` ms (30 giây)** và chặn mọi autosave/flag mới (`409 ATTEMPT_NOT_IN_PROGRESS`).
   - Nếu request submit thứ hai đến trong khi lease đang hoạt động, API trả về `409 ATTEMPT_FINALIZING` kèm header `Retry-After: 3` và hướng dẫn thử lại sau vài giây.
   - Nếu Worker invocation giữ lease bị gián đoạn giữa chừng (crash/timeout), sau tối đa **30 giây** khi `submission_lease_expires_at` hết hạn, lượt bấm nộp bài tiếp theo của sinh viên sẽ tự động thu hồi lease (`reclaim`) và hoàn tất chấm điểm an toàn (worker cũ bị vô hiệu hóa token sẽ không thể ghi đè `attempt_results`).

---

## 4. Quy trình nhập học liệu & câu hỏi an toàn

1. Sử dụng tệp mẫu tại `docs/templates/questions-template.csv` hoặc `docs/templates/questions-template.json`.
2. Giảng viên chỉ được phép xem/thêm/sửa/nhập câu hỏi cho các chủ đề nằm trong khóa học gắn với lớp do chính mình quản lý (Option B Scoped Question Bank; Owner có toàn quyền).
3. Tại trang `/teacher/questions`, nhấn **"Nhập từ CSV / JSON"** → chọn **"1. Xem trước & Kiểm tra hợp lệ"**.
4. Khi nhấn **"2. Nhập câu hỏi hợp lệ"**, client tự động chia nhỏ dữ liệu (tối đa tới ~500 câu) thành các chunk `<= 40` câu/request gắn `idempotencyKey` và ghi nhận tiến độ vào `question_import_jobs` + `question_import_job_chunks` (migration `0004`, kiểm chứng SHA-256 `payload_sha256` trên từng `(idempotencyKey, chunkIndex)`):
   - **Lease fencing ở cấp SQL (`DEFAULT_IMPORT_CHUNK_CLAIM_TTL_MS = 30_000` ms):** Mỗi sub-batch 8 câu rào chặn trực tiếp câu `INSERT INTO questions`, `INSERT INTO question_options` và `UPDATE question_import_job_chunks` bằng `claim_token` + `status = 'in_progress'` + `payload_sha256` + `claim_expires_at > now`, đồng thời gia hạn lease sau mỗi sub-batch. Nếu worker bị gián đoạn quá 30 giây và worker khôi phục chiếm lại lease (`reclaim`), worker cũ khi tỉnh dậy sẽ ghi `0` bản ghi và nhận `409 CONFLICT` (`CHUNK_CLAIM_SUPERSEDED`, `recoverable: true`) mà không làm hỏng ledger hay ghi trùng câu hỏi (kể cả khi không có `external_code`).
   - **Tổng hợp trạng thái job nguyên tử:** `question_import_jobs` được cập nhật bằng một câu lệnh SQL `UPDATE ... RETURNING` tổng hợp trực tiếp từ `question_import_job_chunks`, đảm bảo nhiều chunk hoàn tất đồng thời không thể ghi đè nhau bằng snapshot cũ và job chỉ chuyển `completed` khi toàn bộ chunk đã `committed`.
   - Retry cùng nội dung sẽ deduplicate an toàn hoặc phục hồi tiếp các dòng còn thiếu nhờ `committed_row_indices_json`; gửi lại cùng `(idempotencyKey, chunkIndex)` với **nội dung khác** bị từ chối bằng `409 CONFLICT` (`CHUNK_PAYLOAD_MISMATCH`) và client dừng ngay (không retry tự động).
5. Nhờ cơ chế đóng băng `question_snapshot_json` trên bảng `attempt_items`, việc giảng viên chỉnh sửa câu hỏi hoặc đáp án đúng trong ngân hàng câu hỏi **không bao giờ làm sai lệch** các bài làm đang diễn ra (`in_progress`) hoặc kết quả đã nộp (`attempt_results`).

---

## 5. Kiểm tra vận hành Custom Domain (`quiz.tdy.io.vn`)

1. Xác nhận zone `tdy.io.vn` đang hoạt động trong cùng tài khoản Cloudflare và **không** có bản ghi `CNAME` thủ công nào gây xung đột trên `quiz.tdy.io.vn`.
2. Đảm bảo tệp cấu hình triển khai giữ đúng khai báo Custom Domain `routes: [{ "pattern": "quiz.tdy.io.vn", "custom_domain": true }]` (không dùng wildcard `/*`, không trộn `zone_name`) để Cloudflare duy trì tự động hóa DNS và gia hạn chứng chỉ TLS.
3. Sau mỗi lần thay đổi cấu hình định tuyến, kiểm tra lại `curl -i https://quiz.tdy.io.vn/api/health`, `curl -i https://quiz.tdy.io.vn/api/ready` và truy cập trang `/login` trên trình duyệt.
