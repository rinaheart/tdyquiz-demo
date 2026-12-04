# Hồ sơ Quyết định Kiến trúc — Phase B.0 (`ARCHITECTURE_DECISION_RECORD`)

**Mã ADR:** `ADR-001-PRODUCTION-STACK`  
**Tiêu đề:** Lựa chọn Kiến trúc Production Free-Tier-Only cho TdyQuiz (`quiz.tdy.io.vn`)  
**Ngày lập:** `2026-12-04`  
**Trạng thái:** **Proposed (Đề xuất — Chờ Người dùng Phê duyệt trước khi triển khai Phase B.1)**  
**Base Commit tham chiếu:** `4107216ab191d368158c86ea61a36fff7b4c7ad7`

---

## 1. Bối cảnh & Ràng buộc Cố định (Context & Fixed Constraints)

TdyQuiz đã hoàn thành và nghiệm thu kỹ thuật bản **Demo MVP (Phase A & A.1)** chạy trên trình duyệt với `IAuthService` và `IDataService`. Để chuyển sang vận hành thực tế cho giảng viên và sinh viên mà không phát sinh chi phí hạ tầng hàng tháng, kiến trúc Production phải tuân thủ 3 ràng buộc cố định đã được xác lập:

1. **Authentication cố định:** Sử dụng **Firebase Authentication — Google Sign-In — Spark Free Plan** (chỉ chấp nhận tài khoản Google/Gmail và Google Workspace đã xác minh email; không dùng Supabase Auth làm phương án chính; không dùng email/password).
2. **Hosting & Domain cố định:** Triển khai trên **Cloudflare Workers** với tên miền `https://quiz.tdy.io.vn` (ưu tiên Workers Static Assets cho React/Vite SPA và Cloudflare Worker API nếu cần backend).
3. **Chi phí cố định:** **$0 USD/tháng** trong giới hạn Free-tier (không tính phí duy trì domain `tdy.io.vn`, không yêu cầu nâng cấp gói trả phí hay gắn thẻ tín dụng để vận hành MVP).

---

## 2. Quyết định Kiến trúc Đề xuất (Recommended Decision)

Chúng tôi khuyến nghị chọn **Phương án A (Option A)** làm kiến trúc Production chính thức cho TdyQuiz:

> **Firebase Authentication (Spark Plan) + Cloudflare Workers Static Assets (`quiz.tdy.io.vn`) + Cloudflare Worker API (`/api/*`) + Cloudflare D1 (Serverless Relational SQLite Database).**

### Tại sao Phương án A là lựa chọn tối ưu nhất?

1. **Tương thích hoàn hảo 100% với Firebase Auth Spark mà không cần gói Blaze trả phí:**
   - Cloudflare Worker xác minh trực tiếp chữ ký `RS256` của Firebase ID Token qua bộ khóa công khai Google JWKS (`https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com`).
   - Không cần dùng Firebase Cloud Functions hay Blocking Functions (vốn bắt buộc nâng cấp lên gói Blaze trả phí).
   - Không cần gán Custom Claims (`role: 'authenticated'`), không cần tạo hay lưu trữ Firebase Service Account Private Key.
2. **Không bị tạm dừng dịch vụ (No 7-Day Auto-Pause) & Có sẵn Time Travel Backup 7 ngày:**
   - Khác với Supabase Free tự động pause sau 7 ngày không có truy vấn và không có backup tự động, Cloudflare Workers + D1 luôn sẵn sàng 24/7 (`scale-to-zero` tức thời) và tích hợp sẵn **D1 Time Travel 7 ngày** miễn phí.
3. **Ranh giới bảo mật khép kín và đơn giản nhất:**
   - Database D1 hoàn toàn không mở cổng kết nối ra Internet; chỉ Cloudflare Worker qua binding nội bộ `env.DB` mới truy cập được.
   - Frontend SPA và Backend API `/api/*` chạy trên **cùng một origin `https://quiz.tdy.io.vn`**, loại bỏ hoàn toàn độ phức tạp CORS giữa nhiều domain.
4. **Tái sử dụng 100% Pure TypeScript Logic đã kiểm thử ở Phase A.1:**
   - Toàn bộ hàm `allocateQuestionsByDifficulty`, `detectQuestionShortages`, `generateAttemptBlueprint`, `applyResponseRevision`, `gradeAttempt`, `isPassingScore`, `normalizeEmail` trong `src/utils/` chạy trực tiếp trên Cloudflare Worker mà không phải viết lại sang PL/pgSQL.

---

## 3. Các Phương án Thay thế hoặc Bị loại (Alternatives & Rejected Options)

### 3.1. Phương án B (Phương án dự phòng): Firebase Auth (Spark) + Cloudflare Workers Static Assets + Supabase PostgreSQL
- **Lý do không chọn làm phương án ưu tiên:**
  - Khi đã cố định dùng **Firebase Auth** thay vì Supabase Auth, việc kết nối vào Supabase PostgreSQL qua *Supabase Third-Party Auth* đòi hỏi mỗi Firebase ID Token phải có custom claim `role: 'authenticated'` để PostgreSQL RLS nhận diện đúng role.
  - Để tự động gắn custom claim này cho sinh viên mới đăng nhập mà không nâng cấp Firebase lên gói Blaze, hệ thống vẫn phải dựng thêm một Cloudflare Worker giữ Firebase Service Account Private Key để gọi Admin API `setCustomUserClaims`, làm kiến trúc bị đội lên **3 nhà cung cấp (Firebase + Cloudflare + Supabase)**.
  - Ngoài ra, dự án Supabase Free bị **tự động pause sau 7 ngày không hoạt động** và không có backup tự động trên gói Free.
- **Khi nào mới nên dùng Phương án B:** Chỉ khi trong tương lai hệ thống cần các tính năng SQL phân tích rất nặng đặc thù của PostgreSQL và đội ngũ chấp nhận vận hành thêm luồng cấp custom claim cũng như xử lý auto-pause.

### 3.2. Phương án C (Bị loại — Rejected): Firebase Auth (Spark) + Cloud Firestore (Spark)
- **Lý do loại bỏ:**
  - **Không đủ quota ghi cho Autosave:** Hạn mức **20.000 document writes/ngày** của Firestore Spark sẽ bị vượt ngay khi có ~500 sinh viên làm 3 bài luyện tập/ngày với cơ chế autosave từng câu.
  - **Thiếu Server Compute miễn phí trên Spark để bảo vệ đáp án:** Firestore Security Rules không thể tự bốc ngẫu nhiên 10 câu hỏi theo tỷ lệ 30/50/20 hay chấm điểm phía server; nếu dùng Cloud Functions for Firebase thì bắt buộc nâng cấp lên gói Blaze có gắn thẻ thanh toán.
  - **Mô hình NoSQL không phù hợp:** Dữ liệu của TdyQuiz có tính quan hệ chặt chẽ (`Class ↔ Membership ↔ Course ↔ Topic ↔ Question ↔ Attempt ↔ Response`).

---

## 4. Đánh đổi Kỹ thuật (Trade-offs) của Phương án Khuyến nghị (Option A)

| Đánh đổi | Tác động | Biện pháp kiểm soát |
|---|---|---|
| **Không có PostgreSQL RLS ở tầng DB Engine** | Quyền truy cập dữ liệu do Cloudflare Worker API kiểm soát thay vì policy trong DB engine. | Tập trung toàn bộ kiểm tra xác thực/phân quyền tại Worker Middleware + bắt buộc mọi hàm Repository của sinh viên nhận `verifiedUser.id` làm tham số bắt buộc (`WHERE user_id = ?`). |
| **Giới hạn 5.000.000 D1 Rows Read / ngày** | SQLite tính `Rows Read` theo số dòng quét (scanned rows). Nếu quên đánh Index, một truy vấn quét toàn bảng sẽ tiêu tốn nhiều quota. | Đánh Index đầy đủ cho mọi khóa ngoại và cột lọc (`email`, `user_id`, `topic_id`, `attempt_id`, `status`) như đã thiết kế trong `docs/DATA_MODEL_PROPOSAL.md`, và lưu snapshot kết quả chấm điểm vào `attempt_results.graded_items_json` để xem kết quả chỉ đọc đúng 1 dòng. |
| **Giới hạn 500 MB mỗi D1 Database trên Free Plan** | Không phù hợp để lưu ảnh/tệp đính kèm dung lượng lớn trực tiếp dưới dạng BLOB trong D1. | D1 chỉ lưu dữ liệu văn bản và JSON cấu trúc (500 MB lưu được >250.000 lượt làm bài đầy đủ). |

---

## 5. Trả lời Trực tiếp 7 Câu hỏi Quyết định Bắt buộc (Section 13)

### Câu 1: Firebase Authentication Spark có đáp ứng Google Sign-In của TdyQuiz không?
**CÓ, ĐÁP ỨNG HOÀN TOÀN.** Gói Spark miễn phí `$0/tháng` (không cần thẻ thanh toán) hỗ trợ tới **50.000 MAU** cho Google Sign-In, chấp nhận cả Gmail cá nhân (`@gmail.com`) lẫn tài khoản Google Workspace của trường (`@campus.edu.vn`), và cung cấp Firebase ID Token (`RS256` JWT) chứa `sub` (Firebase UID), `email`, `email_verified` và `firebase.sign_in_provider = "google.com"`.

### Câu 2: Firebase Auth + Cloudflare Worker API + D1 có phải phương án đơn giản nhất không?
**CÓ.** Khi đã cố định dùng Firebase Auth và Cloudflare Workers (`quiz.tdy.io.vn`), đây là kiến trúc gọn nhất: chỉ gồm **2 nền tảng** (Firebase cho Auth + Cloudflare cho toàn bộ Static Hosting, API, Database D1 và DNS), chung một ngôn ngữ TypeScript, không cần Custom Claims, không cần Firebase Service Account Private Key, và không cần nâng cấp gói Blaze.

### Câu 3: Firebase Auth + Supabase PostgreSQL có lợi thế đủ lớn để chấp nhận thêm độ phức tạp không?
**KHÔNG ở giai đoạn Production MVP.** Dù PostgreSQL và RLS rất mạnh khi đi cùng *Supabase Auth*, nhưng khi ghép với *Firebase Auth*, yêu cầu bắt buộc về custom claim `role: 'authenticated'`, việc không dùng được trực tiếp `auth.uid()` cho Firebase UID (không phải UUID), việc phải quản lý 3 nhà cung cấp cùng lúc và cơ chế auto-pause sau 7 ngày khiến độ phức tạp vận hành vượt xa lợi ích mang lại.

### Câu 4: Firestore có thực sự phù hợp với dữ liệu quan hệ của TdyQuiz không?
**KHÔNG.** TdyQuiz có cấu trúc quan hệ phân tầng rõ rệt và yêu cầu bất biến dữ liệu cao (monotonic revision upsert, ràng buộc duy nhất một bài đang làm dở mỗi chủ đề, thống kê theo lớp/khóa học). Hơn nữa, trần 20.000 writes/ngày của Firestore Spark quá thấp cho tính năng autosave câu trả lời trắc nghiệm.

### Câu 5: Phương án nào có ranh giới bảo mật tốt nhất với chi phí $0?
**Phương án A (Firebase Auth Spark + Cloudflare Worker API + Cloudflare D1).** Trong mô hình này, database D1 hoàn toàn ẩn sau Cloudflare Worker (không có public endpoint hay public anon key ra ngoài Internet), việc xác minh token dựa trên khóa công khai Google JWKS (không có private key nào có nguy cơ lộ lọt), và mọi kiểm tra trạng thái tài khoản (`active | pending | blocked`) diễn ra theo thời gian thực ngay trong D1 trên từng request.

### Câu 6: Phương án nào dễ bảo trì nhất?
**Phương án A.** Toàn bộ Frontend, Shared Business Logic (`src/utils/email.ts`, `quiz.ts`, `scoring.ts`), Backend API và Unit Tests nằm trong cùng một repository TypeScript, chạy cùng một lệnh kiểm thử `bun run test` và triển khai lên cùng một dự án Cloudflare Worker tại `quiz.tdy.io.vn`.

### Câu 7: Những quyết định nghiệp vụ nào phải chốt trước khi thiết kế SQL?
Người dùng cần xác nhận **6 quyết định (`DEC-01` → `DEC-06`)** dưới đây trước khi bắt đầu Phase B.1.

---

## 6. Bảng Quyết định Cần Người dùng Phê duyệt để Chuyển sang Phase B.1

| Mã | Hạng mục cần phê duyệt | Phương án đề xuất chốt |
|---|---|---|
| **ARCH-01** | **Kiến trúc Backend & Database chính thức** | Chốt **Phương án A**: Firebase Auth (Spark) + Cloudflare Workers (Static Assets + Worker API) + Cloudflare D1. |
| **DEC-01** | **Email Owner khởi tạo hệ thống (`INITIAL_OWNER_EMAIL`)** | Cung cấp địa chỉ email Google của Owner đầu tiên để cấu hình biến môi trường `INITIAL_OWNER_EMAIL`. |
| **DEC-02** | **Quan hệ Sinh viên – Lớp học** | Cho phép 1 sinh viên tham gia nhiều lớp (`N-N` qua `class_memberships` và `UNIQUE(email, class_id)` trên `email_allowlist`). |
| **DEC-03** | **Phân quyền Khóa học theo Lớp** | Sử dụng bảng `course_classes(course_id, class_id)` để gán khóa học cho các lớp được phép. |
| **DEC-04** | **Quản trị Ngân hàng câu hỏi trong Phase B.1** | Bao gồm giao diện CRUD câu hỏi cho Giảng viên + nhập nhanh hàng loạt (CSV/JSON) bên cạnh bộ câu hỏi seed. |
| **DEC-05** | **Phạm vi Chế độ làm bài trong Phase B.1** | Triển khai đầy đủ **Practice Mode** trong Phase B.1; chuẩn bị sẵn schema để mở **Exam Mode** ở Phase B.2. |
| **DEC-06** | **Quy mô mục tiêu ban đầu** | 100–1.000 sinh viên hoạt động/tháng, 50–150 sinh viên đồng thời trong hạn mức Free-tier `$0/tháng`. |
