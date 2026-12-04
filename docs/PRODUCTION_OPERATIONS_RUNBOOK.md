# SỔ TAY VẬN HÀNH PRODUCTION (PRODUCTION OPERATIONS RUNBOOK)

Tài liệu này quy định quy trình vận hành hàng ngày, sao lưu – phục hồi dữ liệu Cloudflare D1, xử lý sự cố và quy trình thu hồi quyền truy cập cho hệ thống **TdyQuiz** tại `https://quiz.tdy.io.vn`.

---

## 1. Giám sát sức khỏe hệ thống

1. **Liveness Probe (`GET /api/health`):**
   - Kiểm tra Worker runtime phản hồi JSON `{"ok":true}` với mã `200`.
2. **Database Readiness Probe (`GET /api/ready`):**
   - Kiểm tra kết nối tới Cloudflare D1 và xác nhận đủ **20 bảng** (`system_settings`, `app_users`, `user_identities`, `audit_logs`, `classes`, `email_allowlist`, `class_memberships`, `access_requests`, `courses`, `course_classes`, `chapters`, `lessons`, `topics`, `questions`, `question_options`, `exam_sessions`, `attempts`, `attempt_items`, `attempt_responses`, `attempt_results`).
   - Nếu trả về `503`, kiểm tra trường `missingTables` để biết migration nào chưa được áp dụng.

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

### 2.3. Diễn tập sao lưu & phục hồi cục bộ (Local Restore Drill)
Chạy lệnh diễn tập tự động để xác minh toàn bộ 20 bảng và ràng buộc khóa ngoại (`PRAGMA foreign_key_check`) hoạt động chính xác sau khi sao lưu & khôi phục:
```bash
bun run restore:drill:local
```

---

## 3. Quy trình vận hành tài khoản & bảo mật

1. **Khóa tài khoản sinh viên vi phạm hoặc nghỉ học:**
   - Giảng viên mở `/teacher/allowlist`, chuyển trạng thái tài khoản sang **Bị khóa (`blocked`)**.
   - Hệ thống tự động cập nhật `account_status = 'blocked'` và nâng `min_valid_auth_time` lên thời điểm hiện tại để vô hiệu hóa tức thì mọi Firebase ID Token đã cấp trước đó.
2. **Đồng bộ khi người dùng đổi địa chỉ email Google:**
   - Khi sinh viên/giảng viên đổi email trên cùng tài khoản Google (`firebase_uid` giữ nguyên), người dùng nhấn nút **"Đồng bộ email Google mới"** (gọi `POST /api/auth/sync-profile`).
   - Hệ thống kiểm tra chống trùng lặp email và ghi bản ghi `USER_EMAIL_SYNCHRONIZED` vào bảng `audit_logs`.
3. **Tra cứu nhật ký kiểm toán (`audit_logs`):**
   ```bash
   bunx wrangler d1 execute tdyquiz-prod --remote --config wrangler.production.jsonc \
     --command "SELECT action, actor_user_id, target_type, target_id, created_at FROM audit_logs ORDER BY created_at DESC LIMIT 50;"
   ```

---

## 4. Quy trình nhập học liệu & câu hỏi an toàn

1. Sử dụng tệp mẫu tại `docs/templates/questions-template.csv` hoặc `docs/templates/questions-template.json`.
2. Tại trang `/teacher/questions`, nhấn **"Nhập từ CSV / JSON"** → chọn **"1. Xem trước & Kiểm tra hợp lệ"**.
3. Chỉ khi toàn bộ dòng cần nhập đạt trạng thái **Hợp lệ**, nhấn **"2. Nhập câu hỏi hợp lệ"** để hệ thống ghi theo từng lô (`20` câu hỏi/lô) vào D1.
4. Nhờ cơ chế đóng băng `question_snapshot_json` trên bảng `attempt_items`, việc giảng viên chỉnh sửa câu hỏi hoặc đáp án đúng trong ngân hàng câu hỏi **không bao giờ làm sai lệch** các bài làm đang diễn ra (`in_progress`) hoặc kết quả đã nộp (`attempt_results`).
