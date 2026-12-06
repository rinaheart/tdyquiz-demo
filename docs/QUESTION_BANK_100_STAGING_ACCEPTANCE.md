# QUY TRÌNH BÀN GIAO & NGHIỆM THU NGÂN HÀNG 100 CÂU HỎI TRÊN STAGING (`QUESTION_BANK_100_STAGING_ACCEPTANCE`)

- **Mục đích:** Tài liệu chuẩn bị và quy trình nghiệm thu bắt buộc dành cho Chủ hệ thống (`Owner`) / Giảng viên (`Teacher`) và Kỹ sư QA khi nạp bộ ngân hàng **100 câu hỏi thật** vào môi trường **Staging** (`Gate G-15` trong `docs/GO_LIVE_RELEASE_GATES.md`), trước khi chạy tải từ xa (`Gate G-16`) và trước khi cho phép triển khai lên Production (`https://quiz.tdy.io.vn`).
- **Nguyên tắc:** Không bịa đặt nội dung câu hỏi mẫu trong tài liệu này; chỉ quy định chuẩn định dạng, cấu trúc schema, giới hạn payload, quy trình kiểm tra thực địa trên Staging và tiêu chí nghiệm thu định lượng.

---

## Phần A — Chuẩn Đầu vào & Định dạng Tệp 100 Câu hỏi (`CSV` / `JSON`)

### 1. Định dạng hỗ trợ và Giới hạn kích thước
- **Định dạng được hỗ trợ chính thức:**
  - **CSV (RFC 4180):** Mã hóa `UTF-8` (hỗ trợ cả UTF-8 có BOM hoặc không BOM), hỗ trợ dấu ngoặc kép escape `""`, hỗ trợ cả ký tự `\n` tường minh lẫn xuống dòng thật bên trong ô (ví dụ bảng Markdown nhiều dòng).
  - **JSON:** Mảng đối tượng JSON chuẩn UTF-8.
- **Phân đoạn tự động từ giao diện (`/teacher/questions`):**
  - Client tự chia tối đa **`40` câu / request chunk** (với 100 câu = **`3` chunks**: `40 + 40 + 20`), gắn `idempotencyKey`, gửi kèm `chunkIndex` và `totalChunks`.
  - Server giới hạn body tối đa **`512 KiB` / request** (`PAYLOAD_TOO_LARGE` `413` nếu vượt ngưỡng) và xử lý mỗi sub-batch `8` câu bằng SQL lease fencing (`30s`) qua `migrations/0004_question_import_chunk_idempotency.sql`.

### 2. Schema Cột CSV & Trường JSON Bắt buộc
- **Tối thiểu 11 cột chuẩn đầu vào** (tương thích cả bộ mở rộng 18 cột khi tách 11 cột cốt lõi; cột `tags` phân tách bằng dấu `;`):
  1. `external_code` — Mã định danh duy nhất toàn cục trên bảng `questions` (ví dụ `DTH-B01-001`; khuyến nghị luôn điền và chuẩn hóa viết hoa/gạch nối để tránh trùng lặp).
  2. `question_text` (hoặc `stem`) — Nội dung câu hỏi (hỗ trợ GFM Markdown, bao gồm bảng số liệu 2×2 / N×M).
  3. `option_a` — Phương án A (không rỗng).
  4. `option_b` — Phương án B (không rỗng).
  5. `option_c` — Phương án C (không rỗng).
  6. `option_d` — Phương án D (không rỗng).
  7. `correct_option` — Chỉ nhận giá trị hợp lệ `A`, `B`, `C`, hoặc `D`.
  8. `explanation` — Giải thích đáp án đúng (bắt buộc không rỗng theo ràng buộc `CHECK (length(trim(explanation)) > 0)`).
  9. `difficulty` — Chỉ nhận `easy`, `medium`, hoặc `hard` (hoặc ánh xạ chuẩn hóa từ `de`/`trung_binh`/`kho`).
  10. `topic` — Tên hoặc ID chủ đề đích đã tồn tại thuộc lớp do Giảng viên quản lý (hoặc chọn chủ đề đích khi import trên UI).
  11. `tags` — Nhãn phân loại cách nhau bởi `;` (tùy chọn).

### 3. Quy tắc Chuẩn hóa Dữ liệu Trước khi Import
- Không để trùng `external_code` trong cùng tệp hoặc trùng với câu hỏi đã có trên DB đích (`UQ_questions_external_code`).
- Mọi bảng số liệu GFM Markdown phải đủ dòng tiêu đề, dòng phân cách `| --- | --- |` và số cột đồng nhất trên mọi dòng; không chèn HTML thô (`<script>`, `on*=`, `javascript:`) vì bộ renderer sẽ escape/khử hoàn toàn.
- Chia đúng tỷ lệ độ khó dự kiến cho chủ đề (phù hợp với `default_easy_ratio + default_medium_ratio + default_hard_ratio = 100` của `topics`).

---

## Luồng Thực thi Song song & Phụ thuộc Bộ 100 Câu hỏi (`GL45-05`)

Người vận hành có thể cấp phát và kiểm thử hạ tầng Staging **ngay lập tức** (`G-11` đã **PASS** tại Run `#23`) mà không phải chờ hoàn thiện xong toàn bộ 100 câu hỏi, theo bảng phụ thuộc sau:

| Hoạt động Staging | Cần sẵn bộ `100` câu hỏi? | Ghi chú Vận hành |
|---|---|---|
| **1. Tạo Firebase Project Staging (`G-12`)** | **Không** | Thực hiện độc lập ngay trên Firebase Console (thêm exact `<worker>.<sub >.workers.dev`, không dùng `*.workers.dev`). |
| **2. Tạo Cloudflare D1 Staging & chạy migration `0001..0004` (`G-13`)** | **Không** | Chạy `wrangler d1 create` và `bun run d1:migrate:staging`. |
| **3. Đặt `INITIAL_OWNER_EMAIL` & deploy Worker Staging (`G-14`)** | **Không** | Chạy `bun run verify:staging:config`, `build:staging`, `deploy:staging` và kiểm tra `/api/health`, `/api/ready`. |
| **4. One-Time Owner Bootstrap (`/login`)** | **Không** | Đăng nhập Google thật bằng `INITIAL_OWNER_EMAIL` với `{ "confirmBootstrap": true }`. |
| **5. Khởi tạo cấu trúc Khóa, Lớp học & phân quyền Giảng viên** | **Không** | Tạo lớp `STG-CLS-01`, khóa học, chương, bài học và gán giảng viên qua `/teacher/setup`. |
| **6. Kiểm thử Accept List & duyệt yêu cầu truy cập** | **Không** | Nạp danh sách email sinh viên thử nghiệm (bao gồm chuẩn bị `50/100/150` tài khoản test). |
| **7. Smoke kiểm thử luồng thi thử quy mô nhỏ / Pilot** | **Không** | Có thể thử trước luồng làm bài, autosave `2000ms` & chống lộ đáp án với tập câu hỏi mẫu nhỏ trên Staging (nếu chỉ thử smoke hạ tầng). |
| **8. Nghiệm thu chính thức 20 bước Ngân hàng câu hỏi (`Gate G-15`)** | **CÓ (BẮT BUỘC)** | Bắt buộc nạp đủ `100` câu thật qua 3 chunks (`40 + 40 + 20`), kiểm tra UTF-8, bảng GFM, idempotency và đo `rows_written` D1 (`dự kiến 1.253 rows`). |
| **9. Chạy Remote Staging Load Test `50 / 100 / 150 CCU` (`Gate G-16`)** | **CÓ (BẮT BUỘC)** | Bắt buộc chạy trên topic đã xuất bản đủ `100` câu hỏi để kiểm tra trộn đề, snapshot và đo `rows_written` thực tế. |
| **10. Mở khóa chuyển sang Production (`Gates G-17`..`G-20`)** | **CÓ (BẮT BUỘC)** | Bị chặn hoàn toàn (`NO-GO`) cho tới khi cả `G-15` và `G-16` đạt PASS. |

---

## Phần B — Quy trình 20 Bước Chuẩn bị, Nạp & Nghiệm thu trên Staging (`Gate G-15`)

| # | Hạng mục Kiểm tra / Thao tác | Tiêu chí Đạt (Acceptance Criteria) | Trạng thái |
|---|---|---|---|
| **1** | **Xác nhận `G-11`..`G-14` đã đạt** | CI mới nhất trên `main` (`Run #23`, `dcf66bc`) PASS (`G-11` **PASS**); Firebase Staging có đúng `<worker-name>.<account-subdomain>.workers.dev` (không dùng `*.workers.dev`); `/api/ready` trả `200` (`22` bảng, `7` triggers). | **G-11 PASS / G-12..14 Chờ Operator** |
| **2** | **Hoàn tất One-Time Owner Bootstrap** | Đăng nhập Google thật bằng `INITIAL_OWNER_EMAIL` trên URL Staging, xác nhận màn hình bootstrap gửi `{ "confirmBootstrap": true }` và vào được `/teacher`. | [ ] Chờ Staging |
| **3** | **Khởi tạo Cấu trúc Lớp & Khóa học Thử nghiệm** | Tạo tối thiểu `1` lớp thử nghiệm (ví dụ `STG-CLS-01`), `1` khóa học gắn lớp đó, `1` chương, `1` bài học và các `topics` đích (đặt rõ `default_question_count` & `default_pass_threshold_percent`). | [ ] Chờ Staging |
| **4** | **Phân quyền Giảng viên Theo Lớp (Option B)** | Gán `1` tài khoản Google giảng viên phụ trách đúng lớp `STG-CLS-01` qua `/teacher/setup`; xác nhận giảng viên thấy đúng topic thuộc lớp mình. | [ ] Chờ Staging |
| **5** | **Kiểm tra Tệp 100 Câu hỏi Cục bộ Trước Khi Upload** | Rà soát tệp CSV/JSON có đủ `100` dòng hợp lệ, UTF-8 sạch (không lỗi font tiếng Việt), không trùng `external_code`, đủ 4 phương án A/B/C/D và `explanation` không rỗng. | [ ] Chờ Staging |
| **6** | **Kiểm tra Chỉ số D1 Baseline Trước Đợt Import** | Ghi nhận tổng `Rows Written` hiện tại của `tdyquiz-staging` trên Cloudflare Dashboard → D1 Metrics để đối chiếu chi phí import 100 câu (**`1.253` rows** = `526` base + `727` index, `CALCULATED ESTIMATE — PENDING STAGING MEASUREMENT`). | [ ] Chờ Staging |
| **7** | **Chạy Dry-Run Preview (`/teacher/questions`)** | Tải tệp 100 câu vào chức năng Import -> Preview; xác nhận hiển thị đúng tổng `100` câu hợp lệ, `0` lỗi parse, và xem trước bảng GFM (nếu có câu chứa bảng). | [ ] Chờ Staging |
| **8** | **Xác nhận Chia Chunk `40 + 40 + 20` & Trạng thái Xuất bản** | Chọn chủ đề đích thuộc phạm vi lớp `STG-CLS-01`, chọn trạng thái mục tiêu (`published` hoặc `draft` rồi publish), bắt đầu Commit Import. | [ ] Chờ Staging |
| **9** | **Kiểm chứng Tiến trình Commit 3 Chunks & `question_import_jobs`** | Cả 3 chunks hoàn tất trả `200`, job chuyển trạng thái `completed`, `importedCount === 100`, `skippedInvalidCount === 0`, `chunksCommitted === 3`. | [ ] Chờ Staging |
| **10** | **Kiểm chứng Idempotency & Chống Trùng Lặp Dữ Liệu** | Nếu thử retry lại đúng cùng `idempotencyKey` + payload (hoặc kiểm tra DB sau import): tổng số câu thuộc topic đích vẫn đúng **`100`**, không thành `200`, `0` lỗi trùng `external_code`. | [ ] Chờ Staging |
| **11** | **Kiểm tra Hiển thị Bảng Số liệu GFM & Tiếng Việt Trên UI** | Mở danh sách câu hỏi tại `/teacher/questions` trên Desktop (`1440px`) và Mobile (`390px`), kiểm tra câu hỏi dài và câu có bảng Markdown render đúng `<table>`, có thanh cuộn ngang nội bộ trên mobile, `0px` tràn trang. | [ ] Chờ Staging |
| **12** | **Đo Chi phí D1 `rows_written` Thực tế Sau Import** | Đối chiếu số `Rows Written` tăng thêm trên Cloudflare D1 Metrics của `tdyquiz-staging` cho 100 câu so với ước tính tĩnh **`1.253` rows** (`526` base + `727` index, `CALCULATED ESTIMATE`, sai số chấp nhận `±15%`). | [ ] Chờ Staging |
| **13** | **Cấp quyền Sinh viên Test qua Accept List** | Thêm tài khoản Google sinh viên test (và danh sách `50/100/150` token chuẩn bị cho `G-16`) vào lớp `STG-CLS-01` ở trạng thái `active`. | [ ] Chờ Staging |
| **14** | **Kiểm thử Luồng Sinh viên Làm Bài Thật (`Google Sign-In Popup`)** | Sinh viên đăng nhập Google thật trên Staging -> vào `/topic/:id` -> bấm **Bắt đầu làm bài** -> kiểm tra sinh đề đủ tỷ lệ độ khó và tổng câu hỏi. | [ ] Chờ Staging |
| **15** | **Xác minh Không Lộ Đáp án Khi Đang Làm Bài (`Network Tab`)** | Mở DevTools → Network trên `POST /api/attempts/start` & `GET /api/attempts/:id`: payload JSON tuyệt đối không chứa `correctOptionId` hoặc `explanation`. | [ ] Chờ Staging |
| **16** | **Kiểm thử Debounce Autosave `2000ms` & Reload Khôi phục** | Chọn đáp án -> chờ `> 2 giây` thấy trạng thái `Đã lưu` -> tải lại trang (`F5`) -> xác nhận lựa chọn đã lưu từ D1 Staging vẫn giữ nguyên. | [ ] Chờ Staging |
| **17** | **Kiểm thử Hàng đợi Offline IndexedDB & Đồng bộ Lại** | Bật chế độ Offline trong DevTools -> đổi đáp án -> khôi phục mạng & reload -> xác nhận đáp án mới được đồng bộ lên D1 Staging, không mất dữ liệu. | [ ] Chờ Staging |
| **18** | **Kiểm thử Nộp bài, Chấm điểm Server-Side & Xem Giải thích** | Bấm **Nộp bài** -> xác nhận -> kiểm tra chuyển sang `/result/:attemptId`, điểm số và `passed` khớp `default_pass_threshold_percent` của topic, giải thích & bảng GFM hiển thị đúng. | [ ] Chờ Staging |
| **19** | **Kiểm tra Cách ly Bảo mật Trên Staging (Pending, Blocked, IDOR, Teacher Scope)** | Xác nhận tài khoản `pending`/`blocked` nhận `403` trên `/api/catalog`; sinh viên B không đọc được bài của sinh viên A (`403`); giảng viên lớp A không sửa được câu hỏi lớp khác (`403`). | [ ] Chờ Staging |
| **20** | **Sao lưu Thử & Chốt Nghiệm thu Chuyển sang Load Test `G-16`** | Chạy `bunx wrangler d1 export tdyquiz-staging --remote` xác nhận backup sạch; ghi biên bản xác nhận toàn bộ `100` câu hỏi hợp lệ trên Staging để mở khóa chạy `G-16` (`50 / 100 / 150 CCU`). | [ ] Chờ Staging |

---

## Phần C — Tiêu chí Từ chối (Fail / Reject Criteria)

Đợt nghiệm thu 100 câu hỏi trên Staging bị đánh dấu **KHÔNG ĐẠT (REJECTED)** và **cấm chuyển sang Production (`G-17`..`G-20`)** nếu xảy ra bất kỳ lỗi nào sau đây:
1. Tổng số câu hỏi thực tế trong topic đích sau import khác `100` (bị mất câu hoặc nhân đôi câu khi retry chunk).
2. Có bất kỳ lỗi font UTF-8, vỡ cột bảng GFM Markdown, hoặc rò rỉ HTML chưa escape.
3. Sinh viên đang làm bài thấy trường `correctOptionId` hoặc `explanation` trong Network response hoặc trong IndexedDB.
4. Có bất kỳ phản hồi `500`/`503` hoặc sai lệch chấm điểm khi nộp bài.
5. Chi phí `rows_written` thực đo trên D1 cho 100 câu vượt quá giả định dung lượng khiến kịch bản lớp học mục tiêu vượt trần `100.000` rows/ngày mà chưa có quyết định nâng gói hoặc giới hạn cấu hình đề.
