# Hướng dẫn trải nghiệm & Kiểm thử Demo (DEMO GUIDE)

## 1. Khởi chạy nhanh

```bash
bun install --frozen-lockfile
bun run dev
```

Mở trình duyệt tại `http://localhost:3000`. Hệ thống sẽ tự điều hướng tới `/login` với thanh thông báo **DEMO MODE — Google Sign-In đang được mô phỏng, chưa xác thực tài khoản thật**.

---

## 2. Kịch bản kiểm thử luồng nghiệp vụ (Test A – Test G)

### Test A — Sinh viên đã được duyệt làm bài và xem kết quả
1. Tại `/login`, chọn **Sinh viên đã được duyệt (SV01)** (`sv01@example.test`).
2. Xác nhận trang `/student` hiển thị số khóa học, số chủ đề, bài đã hoàn thành và điểm trung bình mẫu.
3. Mở **Khóa học & Chủ đề** (`/catalog`) → chọn chủ đề **Biến số và thiết kế nghiên cứu**.
4. Nhấn **Bắt đầu làm bài (10 câu)** → kiểm tra đề gồm 10 câu (không trùng lặp, không hiển thị đáp án đúng hay giải thích).
5. Chọn đáp án cho một số câu hỏi (có thể để trống ít nhất 1 câu để kiểm tra tách biệt **Sai** và **Bỏ trống**), nhấn **Nộp bài** và xác nhận trong hộp thoại.
6. Xác nhận chuyển tới `/result/:attemptId`: hiển thị điểm phần trăm, trạng thái Đạt/Chưa đạt (so sánh chính xác `100 * correctCount >= passThresholdPercent * totalQuestions`), bảo đảm `Số câu đúng + Số câu sai + Bỏ trống = Tổng số câu`, bộ lọc **Tất cả / Đúng / Sai / Bỏ trống**, đáp án đã chọn, đáp án đúng và giải thích tiếng Việt.
7. Mở **Lịch sử làm bài** (`/history`) và xác nhận bài vừa nộp đã xuất hiện.

### Test B — Sinh viên chưa có trong Accept List gửi yêu cầu truy cập
1. Đăng xuất → chọn `newstudent@example.test` tại `/login`.
2. Hệ thống chuyển tới `/pending` hiển thị biểu mẫu yêu cầu quyền truy cập.
3. Nhập Họ tên, chọn Lớp (ví dụ `YK24A`) và nhấn **Gửi yêu cầu quyền truy cập**.
4. Xác nhận trạng thái chuyển sang **Chờ duyệt (`pending`)** và không thể truy cập `/student` hay `/catalog`.

### Test C — Giảng viên duyệt / từ chối sinh viên mới
1. Đăng xuất → đăng nhập bằng **Giảng viên Demo** (`teacher@example.test`).
2. Vào **Yêu cầu chờ duyệt** (`/teacher/requests`).
3. Tìm yêu cầu của `newstudent@example.test`, chọn lớp và nhấn **Chấp nhận** (hệ thống chỉ cho phép duyệt/từ chối yêu cầu đang ở trạng thái `pending`).
4. Đăng xuất → đăng nhập lại bằng `newstudent@example.test`.
5. Xác nhận tài khoản chuyển sang **Đang hoạt động (`active`)** và vào thẳng `/student`.

### Test D — Tài khoản bị khóa không thể học
1. Đăng nhập bằng `sv04@example.test` (hoặc khóa một tài khoản bất kỳ từ `/teacher/allowlist`).
2. Xác nhận màn hình báo **Tài khoản đang bị khóa quyền truy cập**.
3. Thử truy cập trực tiếp `/student` hoặc `/catalog` → bị chặn và chuyển về `/pending`. Tài khoản bị khóa cũng không thể vượt quyền bằng cách gửi lại yêu cầu truy cập mới.

### Test E — Autosave, xử lý lỗi lưu và khôi phục sau Reload
1. Đăng nhập `sv01@example.test`, mở chủ đề **Cấu trúc tế bào và trao đổi chất**, nhấn **Bắt đầu làm bài (10 câu)**.
2. Ghi lại URL `/attempt/<attemptId>`, nội dung Câu 1 và thứ tự các đáp án A/B/C/D.
3. Chọn một đáp án, đánh dấu xem lại, đợi trạng thái chuyển từ **Đang lưu...** sang **Đã lưu**.
4. Tải lại trang (F5 / Reload).
5. Xác nhận giữ nguyên đúng `<attemptId>`, đúng câu hỏi, đúng thứ tự đáp án và đáp án đã chọn cùng trạng thái đánh dấu được khôi phục nguyên vẹn.
6. *Kiểm thử lỗi lưu (tùy chọn):* Nếu LocalStorage gặp lỗi khi ghi, giao diện giữ lại đáp án chưa lưu, hiển thị nút **Thử lưu lại ngay** và **chặn nộp bài** cho tới khi toàn bộ câu trả lời được lưu thành công.

### Test F — Submit Idempotency & Kiểm thử thiếu câu hỏi
- Trong bài đã nộp (`/result/:attemptId`), nếu quay lại URL `/attempt/:attemptId`, hệ thống tự chuyển hướng về `/result/:attemptId` và không cho chỉnh sửa. Hàm `submitAttempt` được kiểm chứng idempotent trong unit test (`tests/unit/mockServices.test.ts`).
- Để kiểm thử cảnh báo thiếu câu hỏi: vào chủ đề **Đạo đức nghiên cứu và trích dẫn khoa học** (`/topic/topic-research-ethics`). Ngân hàng chỉ có 4 Dễ / 3 Trung bình / 1 Khó so với yêu cầu 3 / 5 / 2 → giao diện hiển thị rõ nhóm thiếu, số câu cần và hiện có, không tự ý đổi tỷ lệ.

### Test G — Tách biệt dữ liệu giữa các sinh viên
1. Đăng xuất `sv01@example.test`, đăng nhập `sv02@example.test`.
2. Mở `/history` → xác nhận chỉ thấy bài làm của SV02, không lộ lịch sử của SV01.
3. Thử mở `/teacher` bằng tài khoản sinh viên → hiển thị màn hình 403 Không có quyền truy cập.

---

## 3. Chạy kiểm thử tự động

```bash
bun run lint
bun run test
bun run build
```
