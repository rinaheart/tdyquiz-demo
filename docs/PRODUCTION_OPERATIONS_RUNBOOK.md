# SỔ TAY VẬN HÀNH PRODUCTION (PRODUCTION OPERATIONS RUNBOOK)

Tài liệu này quy định quy trình vận hành hàng ngày, sao lưu – phục hồi dữ liệu Cloudflare D1, xử lý sự cố và quy trình thu hồi quyền truy cập cho hệ thống **TdyQuiz** tại `https://quiz.tdy.io.vn`.

---

## 1. Giám sát sức khỏe hệ thống

1. **Liveness Probe (`GET /api/health`):**
   - Kiểm tra Worker runtime phản hồi JSON `{"ok":true}` với mã `200`.
2. **Database Readiness Probe (`GET /api/ready`):**
   - Kiểm tra kết nối tới Cloudflare D1 và xác nhận đủ **21 bảng** (`system_settings`, `app_users`, `user_identities`, `audit_logs`, `classes`, `email_allowlist`, `class_memberships`, `access_requests`, `courses`, `course_classes`, `chapters`, `lessons`, `topics`, `questions`, `question_options`, `exam_sessions`, `attempts`, `attempt_items`, `attempt_responses`, `attempt_results`, `question_import_jobs`), đủ **7 SQLite triggers**, cột schema `0003`, `FIREBASE_PROJECT_ID`, và `ownerConfigured`.
   - Nếu trả về `503`, kiểm tra `missingTables`, `missingTriggers` hoặc các cờ boolean trong `checks`.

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

### 2.3. Diễn tập sao lưu & phục hồi cục bộ và kiểm thử tải (`Restore Drill` & `Load Smoke`)
Chạy lệnh diễn tập tự động để xác minh toàn bộ 21 bảng, 7 triggers, cột migration `0003` và ràng buộc khóa ngoại (`PRAGMA foreign_key_check`) sau khi sao lưu & khôi phục:
```bash
bun run restore:drill:local
```
Để kiểm thử đồng thời cục bộ trên Miniflare (`load:test:local`) hoặc kiểm thử trên môi trường staging có kiểm soát (`load:test:staging`, mặc định `PENDING` cho đến khi người dùng cung cấp staging URL & test tokens):
```bash
bun run load:test:local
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

---

## 4. Quy trình nhập học liệu & câu hỏi an toàn

1. Sử dụng tệp mẫu tại `docs/templates/questions-template.csv` hoặc `docs/templates/questions-template.json`.
2. Giảng viên chỉ được phép xem/thêm/sửa/nhập câu hỏi cho các chủ đề nằm trong khóa học gắn với lớp do chính mình quản lý (Option B Scoped Question Bank; Owner có toàn quyền).
3. Tại trang `/teacher/questions`, nhấn **"Nhập từ CSV / JSON"** → chọn **"1. Xem trước & Kiểm tra hợp lệ"**.
4. Khi nhấn **"2. Nhập câu hỏi hợp lệ"**, client tự động chia nhỏ dữ liệu (tối đa tới ~500 câu) thành các chunk `<= 40` câu/request gắn `idempotencyKey` và ghi nhận tiến độ vào `question_import_jobs` (hỗ trợ retry an toàn không tạo câu hỏi trùng và xuất biên nhận partial minh bạch nếu có chunk lỗi).
5. Nhờ cơ chế đóng băng `question_snapshot_json` trên bảng `attempt_items`, việc giảng viên chỉnh sửa câu hỏi hoặc đáp án đúng trong ngân hàng câu hỏi **không bao giờ làm sai lệch** các bài làm đang diễn ra (`in_progress`) hoặc kết quả đã nộp (`attempt_results`).
