# Hồ sơ Quyết định Kiến trúc — Phase B.0.2 (`ARCHITECTURE_DECISION_RECORD`)

**Mã ADR:** `ADR-001-PRODUCTION-STACK` (Bản hoàn thiện Phase B.0.2)  
**Tiêu đề:** Lựa chọn Kiến trúc Production Free-Tier-Only cho TdyQuiz (`quiz.tdy.io.vn`)  
**Ngày cập nhật:** `2026-12-04`  
**Trạng thái:** **Proposed (Đã hoàn thiện rà soát kỹ thuật Phase B.0.2 — Chờ Người dùng Phê duyệt để chuyển sang Phase B.1)**  
**Base Commit tham chiếu:** `4107216ab191d368158c86ea61a36fff7b4c7ad7`

---

## 1. Bối cảnh, Quy mô Thực tế & Ràng buộc Cố định (Context, Scale & Fixed Constraints)

### 1.1. Quy mô Triển khai Thực tế của TdyQuiz Production MVP
- **Nội dung học tập:** **1 môn học (1 Course)**, gồm khoảng **10 bài / chủ đề (10 Topics)**, mỗi bài khoảng **50 câu trắc nghiệm** (tổng ngân hàng khoảng **~500 câu hỏi**).
- **Quy mô lớp & sinh viên:** Khoảng **10 lớp**, mỗi lớp khoảng **30 sinh viên** (tổng cộng khoảng **~300 sinh viên**).
- **Mô hình dữ liệu quan hệ:** **20 bảng tổng cộng**, gồm **19 bảng nghiệp vụ** (Bảng 1 → Bảng 19) và **1 bảng quản lý trạng thái hệ thống** (`system_settings` — Bảng 0).

### 1.2. Ba Ràng buộc Hạ tầng Cố định
1. **Authentication cố định:** Sử dụng **Firebase Authentication — Google Sign-In — Spark Free Plan** (chỉ chấp nhận tài khoản Google/Gmail và Google Workspace đã xác minh email; không dùng Supabase Auth làm phương án chính; không dùng email/password).
2. **Hosting & Domain cố định:** Triển khai trên **Cloudflare Workers** với tên miền `https://quiz.tdy.io.vn` (Workers Static Assets cho React/Vite SPA và Cloudflare Worker API cho backend).
3. **Chi phí cố định:** **$0 USD/tháng** trong giới hạn Free-tier (không tính phí duy trì domain `tdy.io.vn`, không yêu cầu nâng cấp gói trả phí hay gắn thẻ tín dụng để vận hành MVP).

---

## 2. Quyết định Kiến trúc Đề xuất (Recommended Decision)

Chúng tôi giữ nguyên và củng cố **Phương án A (Option A)** làm kiến trúc Production chính thức cho TdyQuiz:

> **Firebase Authentication (Standard Spark Plan — chưa bật Identity Platform) + Cloudflare Workers Static Assets (`quiz.tdy.io.vn`) + Cloudflare Worker API (`/api/*`) + Cloudflare D1 (Serverless Relational SQLite Database — 20 bảng tổng cộng = 19 bảng nghiệp vụ + 1 bảng `system_settings`).**

### Tại sao Phương án A phù hợp nhất với quy mô 1 môn / 10 bài / 500 câu / 300 sinh viên?

1. **Tương thích 100% với Firebase Auth Spark mà không cần gói Blaze trả phí:**
   - Khi giữ dự án ở chế độ **Firebase Authentication thông thường trên gói Spark** (không bật nâng cấp *Identity Platform*), Google Sign-In hoàn toàn miễn phí (`$0/tháng`, không cần thẻ tín dụng, chỉ chịu operational rate limits chống lạm dụng). Kể cả trong trường hợp dự án bật *Identity Platform* trên gói Spark (giới hạn 3.000 DAU/ngày), quy mô **~300 sinh viên** của TdyQuiz chỉ sử dụng tối đa ~10% trần DAU này.
   - Cloudflare Worker xác minh trực tiếp chữ ký `RS256` và đầy đủ **11 fields/parameters** (**2 JOSE header parameters**: `alg`, `kid`; **8 top-level JWT payload claims**: `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified`; và **1 nested field**: `firebase.sign_in_provider`) của Firebase ID Token qua bộ khóa công khai Google JWKS thông qua 10 điều kiện kiểm tra (10 validation checks).
   - Không cần dùng Firebase Cloud Functions hay Blocking Functions, không cần Custom Claims (`role: 'authenticated'`), và không cần lưu trữ Firebase Service Account Private Key.
2. **Dư dả Hạn mức trên Cloudflare Workers + D1 Free Tier cho 300 Sinh viên & 500 Câu hỏi:**
   - **Dung lượng lưu trữ:** 1 môn học với 500 câu hỏi và toàn bộ lịch sử làm bài của 300 sinh viên trên 20 bảng trong cả học kỳ chỉ chiếm **< 20 MB**, tức chưa tới **4%** giới hạn `500 MB/database` của D1 Free.
   - **Hạn mức đọc/ghi hàng ngày:** Ngày cao điểm cả 300 sinh viên cùng làm 3 bài luyện tập (900 bài/ngày) chỉ tiêu thụ khoảng **~94.500 rows read / 5.000.000 (< 2%)** và **~17.100 rows written / 100.000 (~17%)**.
   - **Giới hạn Per-Invocation (50 queries/invocation trên Free):** Mỗi request API của TdyQuiz chỉ sử dụng **2–6 queries** nhờ gộp các thao tác ghi vào `db.batch([...])` (mỗi `db.batch` chỉ tính là 1 query).
3. **Không bị tạm dừng dịch vụ (No 7-Day Auto-Pause) & Có chiến lược Sao lưu 2 tầng:**
   - Khác với Supabase Free tự động pause sau 7 ngày không có truy vấn, Cloudflare Workers + D1 luôn sẵn sàng 24/7.
   - Kết hợp **D1 Time Travel (7 ngày PITR)** cho sự cố tức thời và **Định kỳ Export `.sql` (`wrangler d1 export`)** lưu độc lập ngoài D1 cho sao lưu dài hạn.
4. **Ranh giới bảo mật khép kín, khắc phục độ trễ 1 giờ của Stateless JWT & One-Time Bootstrap không Race Condition:**
   - Database D1 hoàn toàn ẩn sau Worker binding `env.DB`.
   - Worker kiểm tra `app_users.account_status` trực tiếp trong D1 trên mỗi request nên thao tác khóa tài khoản (`blocked`) có hiệu lực tức thời (0 giây độ trễ).
   - Cơ chế **One-Time Owner Bootstrap** thực thi `UPDATE app_users` có điều kiện trước tiên, chỉ chèn marker `'owner_bootstrapped'` vào `system_settings` và ghi `audit_logs` khi `changes() = 1` (kèm SQLite Trigger bảo vệ trên `system_settings` và append-only triggers trên `audit_logs`), loại bỏ hoàn toàn lỗi race condition / zero-row update.

---

## 3. Các Phương án Thay thế hoặc Bị loại (Alternatives & Rejected Options)

### 3.1. Phương án B (Phương án dự phòng): Firebase Auth (Spark) + Cloudflare Workers Static Assets + Supabase PostgreSQL
- **Lý do không chọn làm phương án ưu tiên:**
  - *Supabase Third-Party Auth* cho Firebase đòi hỏi mỗi Firebase ID Token phải có custom claim `role: 'authenticated'` để PostgreSQL RLS nhận diện đúng role. Việc tự động gắn claim này đòi hỏi hoặc nâng cấp Firebase lên gói Blaze (để chạy Cloud Function `onCreate`), hoặc phải dựng thêm một Cloudflare Worker giữ Firebase Service Account Private Key để gọi Admin API `setCustomUserClaims`, làm hệ thống phình lên **3 nhà cung cấp (Firebase + Cloudflare + Supabase)**.
  - Dự án Supabase Free bị **tự động pause sau 7 ngày không hoạt động** và không có backup tự động trên gói Free.

### 3.2. Phương án C (Bị loại — Rejected): Firebase Auth (Spark) + Cloud Firestore (Spark)
- **Lý do loại bỏ:**
  - Trần **50.000 document reads/ngày** và **20.000 document writes/ngày** của Firestore Spark bị vượt hoặc sát trần ngay khi 300 sinh viên ôn tập cao điểm (đọc 50 câu hỏi/bài × 900 bài = 45.000 reads, cộng thêm dashboard và chấm điểm là vượt 50.000 reads/ngày).
  - Firestore Security Rules không thể tự bốc ngẫu nhiên 10 câu từ 50 câu theo tỷ lệ 30/50/20 hay chấm điểm bí mật phía server nếu không có backend trung gian hoặc Cloud Functions (Blaze).

---

## 4. Đánh đổi Kỹ thuật (Trade-offs) & Biện pháp Kiểm soát của Phương án A

| Đánh đổi | Tác động | Biện pháp kiểm soát trong Thiết kế |
|---|---|---|
| **Không có PostgreSQL RLS ở tầng DB Engine** | Quyền truy cập dữ liệu do Cloudflare Worker API kiểm soát thay vì policy trong DB engine. | Tập trung toàn bộ kiểm tra xác thực/phân quyền tại Worker Middleware + bắt buộc mọi hàm Repository của sinh viên nhận `verifiedUser.id` làm tham số bắt buộc (`WHERE user_id = ?`). |
| **Kiến trúc Single-Threaded của D1 Database** | Mỗi D1 database xử lý tuần tự các câu lệnh SQL; nếu có hàng trăm sinh viên bấm cùng một giây, các truy vấn sẽ xếp hàng (queue). | Thiết kế mọi truy vấn có Index tối ưu (~1 ms), dùng `db.batch()`, và **bắt buộc thực hiện Kế hoạch Kiểm thử Hiệu năng (50 / 100 / 150 concurrent users)** ở Phase B.1 trước khi golive (không tuyên bố thông lượng khi chưa đo thực tế). |
| **D1 Time Travel trên gói Free chỉ giữ 7 ngày** | Time Travel không bảo vệ được các sự cố phát hiện muộn sau 7 ngày hoặc nhu cầu lưu trữ kết quả qua nhiều học kỳ. | Thiết lập quy trình `wrangler d1 export` định kỳ hàng tuần và trước/sau mỗi đợt kiểm tra để lưu file `.sql` đã mã hóa tại kho lưu trữ độc lập ngoài D1, kèm diễn tập restore định kỳ. |

---

## 5. Trả lời Trực tiếp 7 Câu hỏi Quyết định Bắt buộc (Section 13)

1. **Firebase Authentication Spark có đáp ứng Google Sign-In của TdyQuiz không?**
   **CÓ.** Trên gói Spark (`$0/tháng`, không cần thẻ thanh toán), Firebase Authentication thông thường hỗ trợ Google Sign-In miễn phí (chỉ chịu operational rate limits chống lạm dụng); kể cả khi bật *Identity Platform* trên Spark (giới hạn 3.000 DAU/ngày) hay trên Blaze (miễn phí 50.000 MAU/tháng đầu tiên), quy mô **~300 sinh viên** của TdyQuiz đều nằm hoàn toàn trong vùng miễn phí.
2. **Firebase Auth + Cloudflare Worker API + D1 có phải phương án đơn giản nhất không?**
   **CÓ.** Chỉ gồm 2 nhà cung cấp theo đúng ràng buộc cố định (Firebase cho Auth + Cloudflare cho Static Assets, Worker API, D1 và DNS `quiz.tdy.io.vn`), chung một codebase TypeScript, không cần Custom Claims và không cần Service Account Private Key.
3. **Firebase Auth + Supabase PostgreSQL có lợi thế đủ lớn để chấp nhận thêm độ phức tạp không?**
   **KHÔNG đối với quy mô MVP (1 môn, 10 bài, 500 câu, 300 SV).** Việc phải gánh thêm luồng cấp custom claim `role: 'authenticated'`, quản lý 3 nhà cung cấp và xử lý auto-pause 7 ngày là không cần thiết.
4. **Firestore có thực sự phù hợp với dữ liệu quan hệ của TdyQuiz không?**
   **KHÔNG.** Dữ liệu quan hệ chặt chẽ (20 bảng) và hạn mức 50.000 reads / 20.000 writes mỗi ngày trên gói Spark không phù hợp cho bài toán rút câu hỏi theo độ khó và autosave liên tục.
5. **Phương án nào có ranh giới bảo mật tốt nhất với chi phí $0?**
   **Phương án A.** Database D1 hoàn toàn không lộ endpoint ra Internet; xác minh JWT đầy đủ **11 fields/parameters (2 JOSE header parameters + 8 top-level JWT payload claims + 1 nested field `firebase.sign_in_provider`)** qua Google JWKS; khóa tài khoản có hiệu lực tức thời (0 giây); bootstrap Owner một lần duy nhất không race condition qua `system_settings`; và `audit_logs` được bảo vệ append-only bằng cả API lẫn SQLite Trigger.
6. **Phương án nào dễ bảo trì nhất?**
   **Phương án A.** Tái sử dụng trực tiếp các hàm thuần TypeScript (`src/utils/email.ts`, `quiz.ts`, `scoring.ts`) giữa Frontend và Worker API, cùng một quy trình test và build.
7. **Những quyết định nghiệp vụ nào phải chốt trước khi thiết kế SQL?**
   Xem bảng 7 quyết định (`ARCH-01` và `DEC-01` → `DEC-06`) đã được chuẩn hóa dưới đây.

---

## 6. Bảng Quyết định Cần Người dùng Phê duyệt để Chuyển sang Phase B.1

| Mã | Hạng mục cần phê duyệt | Phương án đề xuất chốt (Đã cập nhật theo Phase B.0.2) |
|---|---|---|
| **ARCH-01** | **Kiến trúc Backend & Database chính thức** | Chốt **Phương án A**: Firebase Auth (Standard Spark) + Cloudflare Workers (Static Assets + Worker API) + Cloudflare D1 (20 bảng tổng cộng = 19 bảng nghiệp vụ + 1 bảng `system_settings`). |
| **DEC-01** | **Email Owner khởi tạo hệ thống (`INITIAL_OWNER_EMAIL`)** | Cung cấp địa chỉ email Google của Owner đầu tiên; thực thi cơ chế **One-Time Owner Bootstrap không race condition** (chạy `UPDATE app_users` có điều kiện trước, chỉ chèn marker `'owner_bootstrapped'` vào `system_settings` và ghi `audit_logs` khi `changes() = 1` kèm SQLite Trigger bảo vệ). |
| **DEC-02** | **Quan hệ Sinh viên – Lớp học (~10 lớp × ~30 SV)** | Cho phép quan hệ `N-N` qua `class_memberships` và `UNIQUE(email, class_id)` trên `email_allowlist`. |
| **DEC-03** | **Phân quyền Môn học (1 môn) theo Lớp (~10 lớp)** | Sử dụng bảng `course_classes(course_id, class_id)` để gán môn học cho 10 lớp được phép. |
| **DEC-04** | **Quản trị Ngân hàng câu hỏi (~500 câu) trong Phase B.1** | **Chốt giao diện CRUD câu hỏi trên web + Nhập hàng loạt qua CSV / JSON trong Phase B.1.** Định dạng `.xlsx` chuyển sang Phase B.2 (chỉ đưa vào B.1 nếu có lý do nghiệp vụ bắt buộc). |
| **DEC-05** | **Phạm vi Chế độ làm bài trong Phase B.1** | Triển khai đầy đủ **Practice Mode** cho ~10 bài học trong Phase B.1; chuẩn bị sẵn schema `exam_sessions` để mở **Exam Mode** ở Phase B.2. |
| **DEC-06** | **Quy mô mục tiêu & Kiểm thử hiệu năng thực tế** | Quy mô MVP: **1 môn học, ~10 bài × ~50 câu (~500 câu), ~10 lớp × ~30 SV (~300 SV)**. Thực thi **Performance Validation Plan (50 / 100 / 150 concurrent users)** ở Phase B.1 để đo số liệu thực tế trước khi golive. |
