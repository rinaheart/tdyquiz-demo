# Báo cáo Rà soát & Hoàn thiện Kiến trúc — Phase B.0.1 (`PHASE_B0_1_REVIEW_REPORT`)

**Dự án:** TdyQuiz (`rinaheart/tdyquiz-demo`)  
**Giai đoạn:** Phase B.0.1 — Architecture Review & Decision Finalization  
**Ngày hoàn thành rà soát:** `2026-12-04`  
**Quy mô triển khai MVP đã chuẩn hóa:** 1 môn học (~10 bài/chủ đề × ~50 câu trắc nghiệm = **~500 câu hỏi**), ~10 lớp × ~30 sinh viên = **~300 sinh viên**.  
**Kiến trúc mục tiêu giữ nguyên:** Firebase Authentication (Standard Spark Plan) + Cloudflare Workers Static Assets & Worker API + Cloudflare D1 tại `https://quiz.tdy.io.vn` với chi phí nền tảng mục tiêu `$0 USD/tháng`.

---

## 1. Các Sai lệch / Điểm Chưa Chính xác Đã Phát hiện trong Tài liệu Phase B.0

Qua rà soát kỹ thuật đối chiếu với tài liệu chính thức của nhà cung cấp và yêu cầu bảo mật/vận hành Production, chúng tôi đã phát hiện và xử lý **7 nhóm vấn đề**:

| Mã | Hạng mục rà soát | Sai lệch / Thiếu sót trong bản B.0 trước đây | Tệp bị ảnh hưởng |
|---|---|---|---|
| **REV-01** | **Định giá & Quota Firebase Authentication** | Bản B.0 ghi gộp *"50.000 MAU"* như hạn mức mặc định của Firebase Authentication thông thường trên gói Spark mà chưa tách biệt rõ 3 chế độ: (1) Firebase Auth thông thường trên Spark (miễn phí, không áp dụng quota 50.000 MAU, chỉ chịu operational rate limits); (2) Firebase Auth with Identity Platform trên Spark (giới hạn cứng **3.000 DAU/ngày** cho Tier 1 providers khi không gắn thẻ/instrumentless); và (3) Identity Platform trên Blaze (miễn phí **50.000 MAU/tháng** đầu tiên cho Tier 1 providers). | `FREE_TIER_OPTIONS.md`, `ARCHITECTURE_OPTIONS.md`, `ARCHITECTURE_DECISION_RECORD.md` |
| **REV-02** | **Giới hạn của Cloudflare D1 & Cam kết Hiệu năng** | Bản B.0 chưa tách bạch rõ 4 nhóm giới hạn (Daily usage quota, Per-database limits, Per-invocation limits, Concurrency/Throughput); viết chung *"50–1.000 queries mỗi Worker invocation"* thay vì ghi rõ **50 queries/invocation trên Free Plan** và **1.000 queries/invocation trên Paid Plan**; đồng thời nêu ước tính chịu tải đồng thời như một kết luận có sẵn khi chưa chạy load test thực tế. | `FREE_TIER_OPTIONS.md`, `ARCHITECTURE_OPTIONS.md`, `ARCHITECTURE_DECISION_RECORD.md`, `PRODUCTION_ROADMAP.md` |
| **REV-03** | **Cơ chế Khởi tạo Owner (`Owner Bootstrap`)** | Bản B.0 mô tả gắn `system_role = 'owner'` mỗi khi email đăng nhập khớp `INITIAL_OWNER_EMAIL`, dẫn tới rủi ro: nếu về sau quyền Owner của email ban đầu bị thu hồi, người đó chỉ cần đăng nhập lại là hệ thống tự động cấp lại quyền Owner. Thiếu bảng lưu one-time bootstrap marker và atomic transaction guard. | `PRODUCTION_REQUIREMENTS.md`, `PRODUCTION_SECURITY_MODEL.md`, `DATA_MODEL_PROPOSAL.md`, `PRODUCTION_ROADMAP.md` |
| **REV-04** | **Mô hình Bảo mật (SQLi, JWT `auth_time`, Stateless JWT, Append-Only Audit, HSTS)** | • Dùng câu chữ tuyệt đối *"Prepared Statements chống SQL Injection 100%"* (chưa lưu ý rằng Prepared Statements chỉ tham số hóa giá trị dữ liệu, không tham số hóa định danh cột/bảng động).<br>• Bảng kiểm tra JWT trong `PRODUCTION_SECURITY_MODEL.md` chưa liệt kê tường minh `auth_time` cùng đủ 10 trường bắt buộc.<br>• Chưa giải thích rõ giới hạn stateless 1 giờ của Firebase ID Token và cách D1 lookup thời gian thực khắc phục độ trễ khóa tài khoản.<br>• `audit_logs` mới ghi chú append-only ở mức khái niệm, chưa quy định cấm `UPDATE/DELETE` ở tầng API/Repository kèm SQLite Triggers.<br>• Header HSTS gắn cứng `includeSubDomains; preload` trên subdomain `quiz.tdy.io.vn` có thể ảnh hưởng các subdomain khác của `tdy.io.vn`. | `PRODUCTION_SECURITY_MODEL.md`, `ARCHITECTURE_OPTIONS.md`, `DATA_MODEL_PROPOSAL.md` |
| **REV-05** | **Sao lưu & Phục hồi (`Backup & Recovery`)** | Bản B.0 chủ yếu dựa vào **D1 Time Travel (7 ngày)** mà chưa phân biệt rõ Time Travel (khôi phục ngắn hạn 7 ngày trên cùng hạ tầng D1) với **Backup dài hạn lưu độc lập ngoài D1** (`wrangler d1 export`), chưa có quy trình phục hồi (Recovery Runbook) và diễn tập kiểm thử restore (Restore Drill). | `DATA_MODEL_PROPOSAL.md`, `ARCHITECTURE_DECISION_RECORD.md`, `PRODUCTION_ROADMAP.md` |
| **REV-06** | **Tính Nhất quán Phạm vi (`DEC-04` & Quy mô MVP)** | Cần đồng bộ thống nhất quy mô thực tế của MVP (**1 môn học, ~10 bài × ~50 câu = ~500 câu, ~10 lớp × ~30 SV = ~300 SV**) và chốt thống nhất `DEC-04` giữa tất cả tài liệu: **Phase B.1 dùng CRUD trên web + nhập hàng loạt qua CSV/JSON**; định dạng `.xlsx` chuyển sang Phase B.2 trừ khi có yêu cầu nghiệp vụ bắt buộc. | Toàn bộ 7 tệp trong `docs/` |
| **REV-07** | **Kế hoạch Kiểm thử Hiệu năng (`Performance Validation Plan`)** | Thiếu kế hoạch kiểm thử tải thực nghiệm ở 3 mốc **50 / 100 / 150 concurrent users** cho 3 kịch bản (`startAttempt`, `saveResponse`, `submitAttempt`) với bộ chỉ số bắt buộc (`rows_read`, `rows_written`, Worker requests, `error_rate`, `p50/p95/p99 latency`, `D1 overloaded errors`). | `PRODUCTION_ROADMAP.md`, `FREE_TIER_OPTIONS.md`, `ARCHITECTURE_DECISION_RECORD.md` |

---

## 2. Tóm tắt Chi tiết Các Nội dung Đã Chỉnh sửa & Hoàn thiện

1. **Chuẩn hóa Định giá Firebase Authentication (Section 1.1):**
   - Lập bảng phân biệt rõ 3 chế độ trong `docs/FREE_TIER_OPTIONS.md`, `docs/ARCHITECTURE_OPTIONS.md`, và `docs/ARCHITECTURE_DECISION_RECORD.md`:
     - *Firebase Authentication thông thường trên Spark:* Miễn phí (`$0`), không áp dụng quota 50.000 MAU, chỉ áp dụng operational rate limits (`https://firebase.google.com/docs/auth/limits`). Khuyến nghị không bấm nâng cấp lên Identity Platform.
     - *Firebase Authentication with Identity Platform trên Spark (instrumentless):* Giới hạn cứng **3.000 DAU/ngày** cho Tier 1 providers.
     - *Firebase Authentication with Identity Platform trên Blaze (có gắn Billing):* Miễn phí **50.000 MAU/tháng** đầu tiên cho Tier 1 providers.
2. **Chuẩn hóa Giới hạn Cloudflare D1 & Tách Bạch Ước tính với Cam kết (Section 1.2):**
   - Chuẩn hóa bảng quota thành 4 nhóm rõ ràng:
     - *Daily usage quota:* `5.000.000 rows read/ngày`, `100.000 rows written/ngày`.
     - *Per-database & account limits:* `500 MB/database`, `5 GB/tài khoản`, `10 databases`, `7 ngày Time Travel`.
     - *Per-invocation limits:* **`50 queries/Worker invocation` trên gói Workers Free**; **`1.000 queries/Worker invocation` trên gói Workers Paid** (1 lệnh `db.batch()` tính là 1 query).
     - *Concurrency & Throughput:* Nêu rõ kiến trúc single-threaded Durable Object cho mỗi D1 database và chuyển mọi đánh giá chịu tải đồng thời sang **Performance Validation Plan**.
   - Tính toán lại bài toán tiêu thụ quota ngày cao điểm theo đúng quy mô **300 sinh viên (10 lớp × 30 SV), 1 môn học, 10 bài × 50 câu (500 câu)**: ngày cao điểm 900 lượt làm bài chỉ dùng **~17,1% Worker requests**, **~1,89% D1 rows read** và **~17,1% D1 rows written**.
3. **Thiết kế Cơ chế One-Time Owner Bootstrap (Section 1.3):**
   - Bổ sung bảng `system_settings` (`key PRIMARY KEY, value_json, updated_at`) vào `docs/DATA_MODEL_PROPOSAL.md`.
   - Quy định rõ: chỉ thực thi bootstrap trong một `db.batch()` nguyên tử khi **chưa có dòng `key = 'owner_bootstrapped'` trong `system_settings` VÀ chưa có bất kỳ Owner nào trong `app_users`**.
   - Ghi nhận `OWNER_BOOTSTRAPPED` vào `audit_logs` trong cùng batch.
   - Sau khi marker `'owner_bootstrapped'` đã tồn tại, hệ thống **không bao giờ tự động cấp lại quyền Owner** cho `INITIAL_OWNER_EMAIL` nếu quyền đó đã bị thu hồi hoặc chuyển giao.
4. **Củng cố Mô hình Bảo mật (Section 1.4):**
   - Loại bỏ câu chữ *"chống SQL Injection 100%"*; quy định rõ việc kết hợp **Parameterized Prepared Statements** cho giá trị dữ liệu với **Strict Whitelisting** cho mọi định danh sắp xếp/lọc động và cấm nối chuỗi SQL.
   - Chuẩn hóa danh sách kiểm tra **10 trường JWT bắt buộc**: `alg`, `kid`, `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email_verified`, và `firebase.sign_in_provider`.
   - Giải thích rõ giới hạn stateless 1 giờ của Firebase ID Token và cơ chế kiểm tra `app_users.account_status` + `min_valid_auth_time` trực tiếp trong D1 trên mỗi request (giúp khóa tài khoản có hiệu lực tức thời 0 giây).
   - Thiết lập bảo vệ **append-only 2 lớp** cho `audit_logs`: tầng API/Repository chỉ có `INSERT` và tầng D1 SQLite có `BEFORE UPDATE` / `BEFORE DELETE` triggers gọi `RAISE(ABORT, ...)`.
   - Rà soát HSTS (`Strict-Transport-Security: max-age=31536000` không tự ý ép `includeSubDomains; preload` lên toàn domain gốc nếu chưa xác nhận) và bổ sung `Content-Security-Policy`, `Permissions-Policy`, `X-Content-Type-Options`, `X-Frame-Options`, `Referrer-Policy`.
5. **Bổ sung Chiến lược Sao lưu Dài hạn & Phục hồi (Section 1.5):**
   - Thêm Mục 4 đầy đủ trong `docs/DATA_MODEL_PROPOSAL.md`: phân biệt D1 Time Travel (7 ngày PITR) với bản sao lưu `.sql` dài hạn qua `wrangler d1 export`, chính sách lưu bản sao độc lập ngoài D1, quy trình phục hồi (Recovery Runbook cho sự cố < 7 ngày và > 7 ngày), và quy trình diễn tập kiểm thử khôi phục (Restore Testing Drill).
6. **Đồng bộ Phạm vi `DEC-04` & Kế hoạch Kiểm thử Hiệu năng (Section 1.6 & Section 2):**
   - Đồng bộ `DEC-04` trên cả 4 tài liệu (`PRODUCTION_REQUIREMENTS.md`, `ARCHITECTURE_DECISION_RECORD.md`, `DATA_MODEL_PROPOSAL.md`, `PRODUCTION_ROADMAP.md`): **Chốt CSV/JSON cho Phase B.1**, chuyển `.xlsx` sang Phase B.2.
   - Bổ sung Mục 3 **Performance Validation Plan** trong `docs/PRODUCTION_ROADMAP.md` với ma trận kiểm thử **50 / 100 / 150 concurrent users** trên 3 kịch bản (`Start Attempt Burst`, `Concurrent Autosave`, `Submit Attempt Burst`) và bảng chỉ số đánh dấu rõ `PENDING (Chưa chạy — sẽ đo thực tế ở Phase B.1)`.

---

## 3. Danh mục Nguồn Tài liệu Chính thức Đã Xác minh (Ngày xác minh: `2026-12-04`)

1. **Firebase Pricing (Spark vs Blaze):** `https://firebase.google.com/pricing`
2. **Firebase Authentication Limits (Operational Rate Limits):** `https://firebase.google.com/docs/auth/limits`
3. **Firebase Authentication with Identity Platform (3.000 DAU Spark vs 50.000 MAU Blaze):** `https://firebase.google.com/docs/auth/identity-platform` & `https://cloud.google.com/identity-platform/pricing`
4. **Firebase Verify ID Tokens (Header & Payload Claims כולל `auth_time`, JWKS):** `https://firebase.google.com/docs/auth/admin/verify-id-tokens`
5. **Cloudflare Workers Pricing & Limits:** `https://developers.cloudflare.com/workers/platform/pricing/` & `https://developers.cloudflare.com/workers/platform/limits/`
6. **Cloudflare Workers Static Assets Pricing:** `https://developers.cloudflare.com/workers/static-assets/pricing/`
7. **Cloudflare D1 Pricing & Limits (5M reads/day, 100k writes/day, 500MB/DB, 50 queries/invocation Free vs 1.000 Paid):** `https://developers.cloudflare.com/d1/platform/pricing/` & `https://developers.cloudflare.com/d1/platform/limits/`
8. **Cloudflare D1 Time Travel & Export:** `https://developers.cloudflare.com/d1/reference/time-travel/` & `https://developers.cloudflare.com/d1/reference/database-commands/`
9. **Supabase Pricing & Third-Party Auth (Firebase):** `https://supabase.com/pricing` & `https://supabase.com/docs/guides/auth/third-party/firebase-auth`

---

## 4. Các Quyết định Vẫn Cần Người dùng Phê duyệt Trước khi Sang Phase B.1

Để bắt đầu Phase B.1 (viết SQL migration cho D1 và xây dựng Cloudflare Worker API), người dùng chỉ cần xác nhận bảng quyết định cuối cùng sau:

| Mã | Quyết định cần chốt | Giá trị đề xuất mặc định |
|---|---|---|
| **ARCH-01** | Phê duyệt kiến trúc **Firebase Auth (Standard Spark) + Cloudflare Workers (Static Assets + Worker API) + Cloudflare D1** | Đồng ý (Option A). |
| **DEC-01** | Địa chỉ email Google chính thức dùng cho `INITIAL_OWNER_EMAIL` (One-Time Owner Bootstrap) | Người dùng cung cấp email khi cấu hình biến môi trường Phase B.1. |
| **DEC-02** | Cho phép quan hệ `N-N` Sinh viên – Lớp học qua `class_memberships` (hỗ trợ ~10 lớp × ~30 SV) | Đồng ý. |
| **DEC-03** | Phân quyền môn học (1 môn học trong MVP) cho 10 lớp qua bảng `course_classes` | Đồng ý. |
| **DEC-04** | Chốt phạm vi quản trị ngân hàng câu hỏi (~500 câu) trong Phase B.1 là **Web CRUD + Import CSV/JSON** (để `.xlsx` sang Phase B.2) | Đồng ý. |
| **DEC-05** | Triển khai **Practice Mode** cho ~10 bài học trong Phase B.1; mở **Exam Mode** ở Phase B.2 | Đồng ý. |
| **DEC-06** | Thực hiện **Performance Validation Plan (50 / 100 / 150 CCU)** trên môi trường staging ở Phase B.1 trước khi mở chính thức | Đồng ý. |

---

## 5. Xác nhận Tuân thủ Phạm vi Nghiêm ngặt (Strict Scope & Git Status)

- **Không thay đổi mã nguồn ứng dụng:** Toàn bộ tệp trong `src/` và `tests/` được giữ nguyên 100%.
- **Không thay đổi dependencies hay lockfile:** `package.json` và `bun.lock` không thay đổi; không cài đặt thêm bất kỳ package nào.
- **Không tạo tài nguyên đám mây hay secrets:** Chưa tạo Firebase project, Cloudflare Worker, D1 database, SQL migration hay tệp `.env`.
- **Trạng thái Git của môi trường:** Workspace container hiện tại không có thư mục `.git` (`fatal: not a git repository`), nên chưa thể tạo branch `docs/phase-b0-1-architecture-review` hay commit trực tiếp từ container. Người dùng có thể đồng bộ 9 tệp Markdown đã cập nhật/tạo mới dưới đây sang nhánh `docs/phase-b0-1-architecture-review` trên repository cục bộ:
  1. `docs/PRODUCTION_REQUIREMENTS.md` (Đã cập nhật)
  2. `docs/ARCHITECTURE_OPTIONS.md` (Đã cập nhật)
  3. `docs/PRODUCTION_SECURITY_MODEL.md` (Đã cập nhật)
  4. `docs/DATA_MODEL_PROPOSAL.md` (Đã cập nhật)
  5. `docs/ARCHITECTURE_DECISION_RECORD.md` (Đã cập nhật)
  6. `docs/PRODUCTION_ROADMAP.md` (Đã cập nhật)
  7. `docs/FREE_TIER_OPTIONS.md` (Đã cập nhật)
  8. `docs/PHASE_B0_1_REVIEW_REPORT.md` (Tạo mới)
  9. `README.md` (Đã cập nhật mục lục tài liệu)

---

## 6. Đánh giá Điều kiện Chuyển sang Phase B.1 (Readiness Assessment)

**KẾT LUẬN: ĐỦ ĐIỀU KIỆN CHUYỂN SANG PHASE B.1 (READY FOR PHASE B.1 UPON USER APPROVAL).**

Toàn bộ các điểm chưa chính xác về hạn mức Free-tier, cơ chế khởi tạo Owner một lần, kiểm tra đầy đủ 10 claims JWT, chính sách append-only cho nhật ký kiểm toán, chiến lược sao lưu dài hạn ngoài D1 Time Travel, sự đồng bộ phạm vi CSV/JSON cho ngân hàng ~500 câu hỏi và kế hoạch kiểm thử chịu tải 50/100/150 CCU cho ~300 sinh viên đã được chuẩn hóa chặt chẽ và nhất quán trên toàn bộ bộ tài liệu kiến trúc. Ngay khi người dùng xác nhận bảng quyết định ở Mục 4, đội ngũ kỹ thuật có thể bắt đầu triển khai Slice 1 của Phase B.1.
