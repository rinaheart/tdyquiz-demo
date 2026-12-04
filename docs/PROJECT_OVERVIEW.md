# Tổng quan dự án TdyQuiz (PROJECT OVERVIEW)

**Tên dự án:** TdyQuiz  
**Chiến lược:** Demo-first · Backend-agnostic · Free-tier-only  
**Ngôn ngữ giao diện:** Tiếng Việt  
**Domain mục tiêu:** `https://quiz.tdy.io.vn`

---

## 1. Mục tiêu sản phẩm

TdyQuiz hỗ trợ giảng viên tổ chức ôn tập trắc nghiệm theo khóa học/chủ đề và kiểm soát chặt chẽ sinh viên được phép truy cập thông qua cơ chế **Accept List** gắn với địa chỉ email tài khoản Google (bao gồm cả Gmail `@gmail.com` và Google Workspace như `@campus.edu.vn`).

## 2. Phạm vi đã hoàn thiện trong Giai đoạn A (Demo MVP)

- **Mô phỏng đăng nhập Google:** Chọn tài khoản demo hoặc nhập email tùy chỉnh, chuẩn hóa email (trim + lowercase), phân định trạng thái `active`, `pending`, `blocked`, `unregistered`.
- **Luồng sinh viên:**
  - Tổng quan học tập (lấy động từ `IDataService`).
  - Danh mục phân cấp `Course → Chapter → Lesson → Topic`.
  - Cấu hình bài luyện tập Practice mặc định 10 câu theo tỷ lệ độ khó `30% Dễ / 50% Trung bình / 20% Khó` (3 / 5 / 2), phát hiện thiếu câu hỏi minh bạch mà không tự ý đổi tỷ lệ.
  - Trình làm bài Quiz Runner tối ưu di động: tiến độ, đánh dấu xem lại, autosave có debounce + revision tăng dần đơn điệu, khôi phục chính xác attempt/thứ tự câu/thứ tự đáp án sau reload.
  - Nộp bài có xác nhận, hàm chấm điểm idempotent, ngưỡng đạt mặc định 80%, xem lại đáp án và giải thích tiếng Việt sau khi nộp.
  - Lịch sử làm bài có bộ lọc và tách biệt theo từng tài khoản sinh viên.
- **Luồng giảng viên:**
  - Tổng quan lớp học, số sinh viên, yêu cầu chờ duyệt, bài làm demo.
  - Quản lý Accept List: tìm kiếm, lọc theo lớp/trạng thái, thêm đơn lẻ, thêm hàng loạt (Bulk Add có kiểm tra trùng/lỗi), chỉnh sửa, khóa/kích hoạt lại, xóa.
  - Duyệt yêu cầu truy cập: gán lớp, chấp nhận hoặc từ chối có ghi nhận thời điểm và người duyệt.
  - Chức năng **Reset Demo Data** có hộp thoại xác nhận.

## 3. Các giả định chưa xác nhận (cần thống nhất trước Giai đoạn Production)

1. **Quy mô lớp và số lượng sinh viên đồng thời:** Giả định ban đầu ở mức 1–10 lớp, ~100–1.000 sinh viên hoạt động hàng tháng (phù hợp hoàn toàn trong Free-tier). Nếu tổ chức thi tập trung hàng nghìn sinh viên cùng phút, cần đánh giá lại giới hạn kết nối đồng thời.
2. **Quyền xem khóa học theo lớp:** Hiện tại cả 3 khóa học mẫu đều mở cho cả 3 lớp demo (`YK24A`, `YK24B`, `DD25A`). Ở Production, cần xác nhận giảng viên có muốn phân tách khóa học riêng cho từng lớp hay dùng chung theo học phần.
3. **Ngân hàng câu hỏi của Giảng viên:** Giai đoạn A tập trung vào luồng quản trị Accept List và sinh viên làm bài trên bộ câu hỏi seed sẵn. Chức năng CRUD câu hỏi (nhập/sửa/import Excel câu hỏi) chưa nằm trong phạm vi Demo MVP và nên được lên kế hoạch cho giai đoạn tiếp theo.
4. **Thông báo email:** Trong MVP chưa tích hợp gửi email tự động khi giảng viên duyệt/từ chối yêu cầu.
5. **Chính sách làm nhiều lần (Practice vs Exam):** MVP mới hỗ trợ chế độ Practice (cho phép làm lại sau khi nộp). Chế độ Exam có giới hạn thời gian/số lượt làm cần thiết kế riêng khi triển khai Production.
