# Nghiên cứu Kiến trúc Production Free-Tier-Only (GIAI ĐOẠN B)

**Ngày xác minh tài liệu chính thức:** 03/12/2026  
**Mục tiêu vận hành:** Chi phí nền tảng **$0 USD/tháng** trong giới hạn Free-tier (chưa tính chi phí đăng ký/gia hạn tên miền `tdy.io.vn`).  
**Trạng thái:** Báo cáo đánh giá — **CHƯA triển khai dịch vụ thực tế**, chờ người dùng nghiệm thu Demo MVP và phê duyệt phương án.

---

## 1. Đánh giá Authentication (Google / Google Workspace Sign-In)

| Tiêu chí | A. Supabase Auth + Google OAuth | B. Firebase Authentication (Spark) + Google Sign-In | C. Google Identity Services (GIS) + Custom Worker Backend |
|---|---|---|---|
| **Tên gói & Giá** | Free Plan — **$0/tháng** (Miễn phí có giới hạn) | Spark Plan — **$0/tháng** (Miễn phí có giới hạn) | Google Cloud OAuth Client + Cloudflare Workers Free — **$0/tháng** |
| **Hạn mức Free** | **50.000 MAU/tháng** | Không giới hạn cứng MAU cho Social/Google Sign-In tiêu chuẩn (50.000 MAU nếu bật Identity Platform nâng cao) | Workers Free: **100.000 requests/ngày**, CPU 10ms/request |
| **Cần thẻ thanh toán?** | Không | Không (nâng cấp Blaze mới cần thẻ) | Không (Cloudflare Free không cần thẻ) |
| **Xác minh email & Google UID** | Tự động xác minh qua Google OAuth, cung cấp `auth.users.id` (UUID) và `email` | Tự động qua Google Sign-In, cung cấp Firebase `uid` và `email_verified` | Phải tự xác minh chữ ký JWT ID token của Google (JWKS) và tự quản lý session/refresh token |
| **Tích hợp Allowlist & Phân quyền** | Rất gọn: nối trực tiếp `auth.uid()` / `auth.jwt()->>'email'` vào PostgreSQL RLS & RPC | Tách rời với DB nếu không dùng Firestore; nếu dùng Custom Claims hoặc Blocking Functions trên Firebase thì **cần Blaze (trả phí/gắn thẻ)** | Linh hoạt hoàn toàn trong Worker + D1, nhưng phải tự viết và bảo trì toàn bộ vòng đời session/cookie/CSRF |
| **Hậu quả vượt quota / Giới hạn** | Ngừng phục vụ/giới hạn khi vượt MAU; dự án Free **tự tạm dừng (pause) sau 7 ngày không hoạt động** | Cắt dịch vụ theo ngày/tháng nếu vượt quota; **không có Cloud Functions miễn phí trên Spark** | Workers dừng trả về lỗi giới hạn tới 00:00 UTC hôm sau |
| **Nguồn tài liệu chính thức** | `https://supabase.com/pricing`, `https://supabase.com/docs/guides/auth` | `https://firebase.google.com/pricing`, `https://firebase.google.com/docs/auth` | `https://developers.google.com/identity`, `https://developers.cloudflare.com/workers/platform/pricing/` |

**Nhận xét:**
- **Supabase Auth** cân bằng tốt nhất vì kết hợp trực tiếp danh tính Google với PostgreSQL RLS và RPC miễn phí mà không cần viết code xác minh OAuth hay duy trì máy chủ session riêng.
- **Firebase Auth (Spark)** rất mạnh về hạn mức đăng nhập, nhưng việc chặn/duyệt tài khoản bằng Cloud Functions hoặc Blocking Functions yêu cầu nâng cấp sang gói Blaze (phải gắn thẻ thanh toán), không phù hợp mục tiêu Free-tier không gắn thẻ.

---

## 2. Đánh giá Database & Backend Logic

| Tiêu chí | Supabase PostgreSQL (Free) | Cloudflare D1 + Workers (Free) | Cloud Firestore (Spark — tham khảo) |
|---|---|---|---|
| **Tên gói & Giá** | Free Plan — **$0/tháng** (tối đa 2 project hoạt động) | Workers Free Plan — **$0/tháng** | Spark Plan — **$0/tháng** |
| **Hạn mức Free** | **500 MB** database, **5 GB** database egress + **5 GB** cached egress/tháng | **500 MB**/DB (tối đa 10 DB, 5 GB tổng), **5 triệu rows read/ngày**, **100.000 rows written/ngày**, 100.000 Worker req/ngày | **1 GiB** lưu trữ, **50.000 reads/ngày**, **20.000 writes/ngày**, **20.000 deletes/ngày**, 10 GiB egress/tháng |
| **Mô hình quan hệ & Toàn vẹn** | **PostgreSQL đầy đủ**: Foreign Key, Unique Constraint, ACID Transaction | **SQLite serverless**: Foreign Key, Transaction, nhưng hạn chế concurrency ghi cao & giới hạn 50 query/invocation | NoSQL Document (không có JOIN/FK chuẩn, khó báo cáo bảng điểm phức tạp) |
| **Bảo vệ đáp án & Chấm điểm server-side** | **Xuất sắc**: PostgreSQL **RLS** + **RPC Stored Procedures** (`SECURITY DEFINER`) miễn phí 100% — chấm điểm, sinh đề, chống trùng, idempotent submit chạy ngay trong DB | **Tốt**: Viết REST API trên Cloudflare Worker đọc bảng `questions` và chấm điểm server-side | **Hạn chế trên Spark**: Firestore Security Rules bảo vệ được đọc/ghi document, nhưng **không chạy được logic sinh đề ngẫu nhiên hay chấm điểm bảo mật** nếu không có Cloud Functions (cần Blaze) |
| **Backup & Khôi phục** | Free plan không có automatic daily backups (cần tự export định kỳ bằng `pg_dump`) | D1 Time Travel miễn phí giữ lịch sử **7 ngày** | Không có backup tự động trên Spark |
| **Cơ chế tạm dừng / Vượt quota** | **Tự tạm dừng sau 7 ngày không có truy vấn** (bật lại thủ công trong dashboard, không mất dữ liệu); không tự tính tiền | Dừng thực thi query D1 khi chạm hạn mức ngày, tự reset lúc **00:00 UTC**; không tự tính tiền | Dừng thao tác Firestore khi chạm hạn mức ngày; không tự tính tiền |
| **Cần thẻ thanh toán?** | Không | Không | Không |
| **Nguồn tài liệu chính thức** | `https://supabase.com/pricing`, `https://supabase.com/docs/guides/database/postgres/row-level-security` | `https://developers.cloudflare.com/d1/platform/pricing/`, `https://developers.cloudflare.com/d1/platform/limits/` | `https://firebase.google.com/docs/firestore/quotas` |

---

## 3. Đánh giá Static Hosting cho `quiz.tdy.io.vn`

| Tiêu chí | Cloudflare Workers Static Assets (Khuyến nghị của Cloudflare hiện tại) | Cloudflare Pages (Free) |
|---|---|---|
| **Tên gói & Giá** | Free Plan — **$0/tháng** (Miễn phí hoàn toàn cho static assets) | Free Plan — **$0/tháng** (Miễn phí hoàn toàn trong hạn mức build) |
| **Request & Băng thông Static** | **Không giới hạn** request và băng thông cho tệp tĩnh (HTML/CSS/JS) | **Không giới hạn** request và băng thông |
| **Giới hạn tệp & Build** | Tối đa 20.000 tệp/phiên bản, 25 MiB/tệp; Workers Builds kết nối GitHub | Tối đa 20.000 tệp, 25 MiB/tệp, **500 builds/tháng** |
| **Custom Domain & HTTPS** | Hỗ trợ đầy đủ `quiz.tdy.io.vn`, SSL/TLS tự động miễn phí | Hỗ trợ đầy đủ `quiz.tdy.io.vn`, SSL/TLS tự động miễn phí |
| **SPA Routing (`/* -> index.html`)** | Cấu hình đơn giản qua `assets.not_found_handling = "single-page-application"` trong `wrangler.jsonc` | Tự động hỗ trợ SPA fallback khi không có `404.html` |
| **Cần thẻ thanh toán?** | Không | Không |
| **Nguồn tài liệu chính thức** | `https://developers.cloudflare.com/workers/static-assets/pricing/`, `https://developers.cloudflare.com/workers/static-assets/limits/` | `https://developers.cloudflare.com/pages/platform/limits/` |

*Lưu ý:* Cloudflare hiện định hướng hợp nhất tính năng static hosting vào **Workers Static Assets**, đồng thời Cloudflare Pages vẫn duy trì hoạt động ổn định. Cả hai đều miễn phí $0/tháng cho SPA React/Vite.

---

## 4. Đề xuất kiến trúc Production (Final Recommendation)

### Phương án ưu tiên (Recommended): **Cloudflare Workers Static Assets + Supabase (Auth + PostgreSQL + RLS + RPC)**

- **Chi phí ước tính:** **$0 USD/tháng** trong Free-tier (chưa tính gia hạn tên miền `tdy.io.vn`).
- **Lý do chọn:** Ít thành phần nhất, không cần vận hành backend server riêng, bảo vệ đáp án tuyệt đối bằng PostgreSQL RLS + RPC, hỗ trợ Foreign Key/Transaction chuẩn cho Accept List, Attempt, Revision và Idempotent Submit.

#### Sơ đồ kiến trúc & Ranh giới tin cậy

```text
[Trình duyệt SV / GV] --HTTPS--> [Cloudflare Workers Static Assets (quiz.tdy.io.vn)]
         |                                (Phục vụ SPA React/Vite, không chứa secret)
         |
         | 1. Google OAuth Sign-In (JWT Session)
         | 2. Gọi Supabase PostgREST / RPC với Bearer JWT
         v
=================== RANH GIỚI TIN CẬY (TRUST BOUNDARY) ===================
[Supabase Auth]  <--->  [Supabase PostgreSQL + RLS + RPC SECURITY DEFINER]
                         - Bảng allowlist & access_requests (chỉ Teacher sửa)
                         - Bảng questions (ẩn cột correct_option_id & explanation khỏi Student)
                         - RPC start_attempt(topic_id, config) -> trả StudentQuestionPayload
                         - RPC save_response(attempt_id, question_id, option_id, revision)
                         - RPC submit_attempt(attempt_id) -> transaction + idempotent grading
```

#### Cấu trúc bảng PostgreSQL đề xuất (chưa tạo migration trong Giai đoạn A)
- `classes (id, code, name, academic_year)`
- `allowlist_entries (id, email UNIQUE normalized, display_name, student_code, class_id FK, role, status, created_at, approved_at, approved_by)`
- `access_requests (id, email, display_name, student_code, requested_class_id FK, status, created_at, reviewed_at, reviewed_by, note)`
- `courses`, `chapters`, `lessons`, `topics`
- `questions (id, topic_id FK, difficulty, stem, options_json, correct_option_id, explanation)` — **RLS chặn Student đọc trực tiếp**
- `attempts (id, user_id, topic_id FK, question_ids_json, option_orders_json, flagged_ids_json, config_json, status, started_at, submitted_at)`
- `attempt_responses (attempt_id FK, question_id FK, selected_option_id, revision, saved_at, PRIMARY KEY (attempt_id, question_id))`
- `attempt_results (attempt_id PK/FK, user_id, score_percent, correct_count, total_questions, passed, detail_json, submitted_at)`

#### Quy trình Google Sign-In & Accept List phía Server
1. Người dùng đăng nhập Google qua Supabase Auth (`email` đã xác minh từ Google).
2. Mọi truy vấn và RPC kiểm tra hàm SQL `is_active_member()` đối chiếu `lower(trim(auth.jwt()->>'email'))` với bảng `allowlist_entries` có `status = 'active'`.
3. Nếu email chưa có hoặc `pending`/`blocked`, RLS từ chối mọi bảng học tập; chỉ cho phép `INSERT` vào `access_requests` với đúng email trong JWT của chính mình.
4. Giảng viên có bản ghi `role = 'teacher' AND status = 'active'` mới được phép gọi RPC `approve_access_request` / sửa `allowlist_entries`.

#### Giới hạn & Rủi ro cần lưu ý
- **Supabase Free tự pause sau 7 ngày không hoạt động:** Cần có lưu ý vận hành (mở lại trong dashboard khi nghỉ học kỳ, hoặc cân nhắc nâng cấp nếu trường cần SLA 24/7 không gián đoạn).
- **Backup thủ công:** Cần lên lịch xuất `pg_dump` định kỳ (ví dụ qua GitHub Actions miễn phí) trước các đợt thi lớn.
- **Không khẳng định miễn phí vô thời hạn:** Các hạn mức Free-tier có thể thay đổi theo chính sách nhà cung cấp tại thời điểm triển khai.

---

### Hai phương án thay thế

1. **Phương án thay thế 1: Cloudflare Workers Static Assets + Cloudflare Workers API + Cloudflare D1 + Google OAuth (OIDC)**
   - *Ưu điểm:* Không bị auto-pause sau 7 ngày, có D1 Time Travel 7 ngày miễn phí, toàn bộ hạ tầng nằm gọn trên một tài khoản Cloudflare (chung nơi quản lý DNS `quiz.tdy.io.vn`).
   - *Nhược điểm:* Phải tự triển khai luồng Google OAuth callback, JWT/Cookie session management, phân quyền và toàn bộ REST endpoints trên Worker — tăng độ phức tạp code và gánh nặng bảo mật so với Supabase Auth.

2. **Phương án thay thế 2: Cloudflare Pages/Workers Static Assets + Firebase Auth (Spark) + Cloudflare Worker API + Cloudflare D1**
   - *Ưu điểm:* Tận dụng Firebase Auth Spark miễn phí (xác thực Google nhanh, ổn định, không tự pause) kết hợp Cloudflare Worker xác minh Firebase ID Token để đọc/ghi D1 và chấm điểm an toàn mà không cần mở gói Firebase Blaze.
   - *Nhược điểm:* Phải quản lý hai nhà cung cấp song song (Firebase cho Auth + Cloudflare cho DB/API/Hosting) và viết lớp trung gian xác minh Firebase JWT trên Worker.

---

## 5. Lộ trình chuyển từ Demo MVP sang Production (Sau khi người dùng phê duyệt)

1. **Bước 1 — Chốt phương án:** Người dùng nghiệm thu Demo MVP và xác nhận chọn Phương án ưu tiên (Supabase + Cloudflare) hoặc phương án thay thế.
2. **Bước 2 — Thiết lập môi trường Production:** Tạo dự án Supabase, cấu hình Google Cloud OAuth Client (Authorized redirect URI), cấu hình DNS CNAME/Workers custom domain cho `quiz.tdy.io.vn`.
3. **Bước 3 — Triển khai Schema, RLS & RPC:** Viết SQL migration, bật RLS cho 100% bảng, viết RPC `start_attempt`, `save_response`, `submit_attempt`, `approve_request` kèm kiểm thử bảo mật RLS.
4. **Bước 4 — Thay thế Provider tại `serviceFactory.ts`:** Cài đặt `@supabase/supabase-js`, viết `SupabaseAuthService` và `SupabaseDataService` theo đúng `IAuthService`/`IDataService`, bật biến môi trường `VITE_DATA_PROVIDER=supabase` (giữ chế độ `mock` cho phát triển local).
5. **Bước 5 — Nghiệm thu Production & Chạy thử nghiệm 1 lớp:** Kiểm thử lại toàn bộ Test A–G trên dữ liệu thật và kiểm tra bảo mật Network tab (xác nhận payload bài đang làm không chứa đáp án đúng).
