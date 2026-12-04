# Nghiên cứu Chi tiết Hạn mức Free-Tier & Chính sách Dịch vụ (`FREE_TIER_OPTIONS`)

**Dự án:** TdyQuiz — Phase B.0.2 Architecture Review & Decision Finalization  
**Ngày xác minh nguồn chính thức:** `2026-12-04`  
**Quy mô triển khai MVP thực tế:** 1 môn học (~10 bài/chủ đề × ~50 câu = ~500 câu trắc nghiệm), ~10 lớp × ~30 sinh viên = **~300 sinh viên**.  
**Mục tiêu chi phí nền tảng:** `$0 USD/tháng` (không tính chi phí đăng ký/gia hạn tên miền `tdy.io.vn`).  
**Nguyên tắc kiểm chứng:** Chỉ sử dụng tài liệu chính thức của Google Firebase, Cloudflare và Supabase; phân biệt rõ từng chế độ dịch vụ, yêu cầu thẻ thanh toán, yêu cầu bật Billing, hành vi khi vượt hạn mức và rủi ro phát sinh chi phí tự động.

> **Lưu ý:** Các thông số dưới đây được xác minh theo tài liệu chính thức tại ngày `2026-12-04`. Các nhà cung cấp đám mây có thể cập nhật chính sách Free-tier theo thời gian; hệ thống không khẳng định miễn phí vô thời hạn và được thiết kế theo kiến trúc `IAuthService` / `IDataService` để có thể chuyển đổi khi cần.

---

## 1. Bảng Tổng hợp 10 Tiêu chí Bắt buộc theo Dịch vụ

### 1.1. Firebase Authentication (với Google Sign-In)

#### Phân biệt 3 Chế độ của Firebase Authentication (Bắt buộc làm rõ)

Theo tài liệu định giá chính thức của Firebase (`https://firebase.google.com/pricing`) và Google Cloud Identity Platform (`https://cloud.google.com/identity-platform/pricing`, `https://firebase.google.com/docs/auth/identity-platform`), hạn mức của Firebase Authentication phụ thuộc vào việc dự án có bật nâng cấp **Identity Platform** và có gắn **Billing (Blaze)** hay không:

| Chế độ cấu hình | Gói cước (Plan) | Cần thẻ / Billing? | Chính sách Quota cho Google Sign-In (Tier 1 Provider) | Khuyến nghị cho TdyQuiz MVP (~300 SV) |
|---|---|---|---|---|
| **1. Firebase Authentication thông thường (Standard / Legacy — chưa bật Identity Platform)** | **Spark Plan (No-cost)** | **Không** | **Miễn phí (No-cost)** cho Google Sign-In, Email/Password, Anonymous. **Không áp dụng hạn mức tính phí 50.000 MAU**; chỉ chịu các giới hạn vận hành chống lạm dụng (rate limits theo IP, tần suất tạo tài khoản và phát hành token theo `docs/auth/limits`). | **KHUYẾN NGHỊ SỬ DỤNG** (Không bấm nút *Upgrade to Identity Platform* trong Firebase Console). |
| **2. Firebase Authentication with Identity Platform trên gói Spark** | **Spark Plan (No-cost, instrumentless)** | **Không** | Khi đã bật nâng cấp *Identity Platform* nhưng không gắn thẻ thanh toán (instrumentless), hệ thống áp dụng trần cứng **3.000 DAU (Daily Active Users / ngày)** cho các nhà cung cấp Tier 1 (bao gồm Google Sign-In). | Vẫn dư cho quy mô ~300 SV của MVP, nhưng không cần bật nếu không dùng tính năng nâng cao của Identity Platform. |
| **3. Firebase Authentication with Identity Platform trên gói Blaze** | **Blaze Plan (Pay-as-you-go)** | **Có (Bắt buộc gắn Billing)** | Miễn phí **50.000 MAU / tháng** đầu tiên cho các nhà cung cấp Tier 1 (Google, Email/Password, Social, Anonymous). Vượt quá 50.000 MAU mới bắt đầu tính phí theo bậc thang (từ ~$0.0055/MAU). | Không cần thiết cho MVP vì yêu cầu gắn thẻ thanh toán/Billing. |

#### Bảng 10 Tiêu chí cho Firebase Authentication (Spark Plan)

| STT | Hạng mục | Thông tin đã xác minh |
|---|---|---|
| 1 | **Tên gói (Plan)** | **Spark Plan (No-cost plan)** |
| 2 | **Giá** | **$0 USD / tháng** |
| 3 | **Hạn mức miễn phí (Free Quota)** | • **Firebase Auth thông thường trên Spark:** Miễn phí cho Google Sign-In, chịu giới hạn chống lạm dụng theo thời gian thực (`docs/auth/limits`, ví dụ giới hạn số tài khoản tạo mới/IP/giờ và số request xác thực/phút).<br>• **Firebase Auth with Identity Platform trên Spark (instrumentless):** Trần cứng **3.000 DAU / ngày** cho Tier 1 providers.<br>• **Identity Platform trên Blaze (tham khảo):** Miễn phí **50.000 MAU / tháng** đầu tiên cho Tier 1 providers.<br>• *Lưu ý:* Phone/SMS Auth không còn miễn phí trên gói Spark. |
| 4 | **Có cần thẻ thanh toán không?** | **Không** khi ở gói Spark (cả chế độ thông thường lẫn chế độ Identity Platform instrumentless). |
| 5 | **Có yêu cầu bật Billing không?** | **Không** đối với Google Sign-In, phát hành Firebase ID Token (JWT) và xác minh token qua JWKS công khai. *(Lưu ý: Nếu dùng Cloud Functions for Firebase hoặc Blocking Functions `beforeUserCreated`/`beforeUserSignedIn` do Firebase host thì **bắt buộc nâng cấp lên gói Blaze có bật Billing**).* |
| 6 | **Hành vi khi vượt quota** | • Nếu vượt operational rate limits (trên Firebase Auth thông thường) hoặc vượt trần **3.000 DAU/ngày** (trên Identity Platform Spark), Firebase từ chối yêu cầu đăng nhập mới (`auth/quota-exceeded` hoặc `auth/too-many-requests`) cho tới kỳ reset tiếp theo; **không tự động chuyển sang gói trả phí**. |
| 7 | **Những tính năng bị giới hạn trên Spark** | • Không triển khai được Cloud Functions for Firebase (triggers `onCreate`) trên gói Spark.<br>• Không chạy được Blocking Functions nếu không bật Identity Platform + Blaze.<br>• Không có Phone/SMS Auth trên Spark. |
| 8 | **Rủi ro tự động tính phí** | **0% (Không có)** khi giữ project ở gói **Spark Plan** (vì Google Cloud Billing chưa được gắn vào project). |
| 9 | **Link tài liệu chính thức** | • `https://firebase.google.com/pricing`<br>• `https://firebase.google.com/docs/auth/limits`<br>• `https://firebase.google.com/docs/auth/identity-platform`<br>• `https://cloud.google.com/identity-platform/pricing`<br>• `https://firebase.google.com/docs/auth/admin/verify-id-tokens` |
| 10 | **Ngày xác minh** | `2026-12-04` |

---

### 1.2. Cloudflare Workers & Workers Static Assets (`quiz.tdy.io.vn`)

| STT | Hạng mục | Thông tin đã xác minh |
|---|---|---|
| 1 | **Tên gói (Plan)** | **Workers Free Plan** |
| 2 | **Giá** | **$0 USD / tháng** |
| 3 | **Hạn mức miễn phí (Free Quota)** | • **Workers Static Assets:** **Không giới hạn (Unlimited)** số lượng request phục vụ tệp tĩnh (HTML, CSS, JS, ảnh) và **miễn phí 100% băng thông (egress)**; tối đa **20.000 tệp** và **25 MiB/tệp**.<br>• **Worker API Script Invocations:** **100.000 requests / ngày** (reset lúc `00:00 UTC`), thời gian CPU tối đa **10 ms CPU time / request**.<br>• **Subrequests (fetch ra ngoài, ví dụ tải Google JWKS):** tối đa 50 subrequests/invocation trên gói Free (khi cache JWKS thì hầu như không tốn subrequest). |
| 4 | **Có cần thẻ thanh toán không?** | **Không.** Triển khai Workers Static Assets, Worker API và gắn Custom Domain trên zone Cloudflare đang quản lý không yêu cầu thẻ thanh toán cho gói Workers Free. |
| 5 | **Có yêu cầu bật Billing không?** | **Không** ở gói Workers Free. |
| 6 | **Hành vi khi vượt quota** | • Tệp tĩnh (giao diện React SPA) vẫn được phục vụ bình thường.<br>• Các lệnh gọi `/api/*` vượt quá 100.000 requests/ngày sẽ trả về lỗi giới hạn của Cloudflare cho đến khi reset lúc `00:00 UTC` ngày hôm sau. |
| 7 | **Những tính năng bị giới hạn** | • Giới hạn 10 ms CPU time mỗi invocation.<br>• Không chạy được tác vụ tính toán CPU nặng kéo dài. |
| 8 | **Rủi ro tự động tính phí** | **0% (Không có)** trên gói Workers Free — Cloudflare áp dụng cơ chế hard-cap theo ngày, không tự động nâng cấp lên gói Workers Paid ($5/tháng) nếu người dùng không chủ động mua. |
| 9 | **Link tài liệu chính thức** | • `https://developers.cloudflare.com/workers/platform/pricing/`<br>• `https://developers.cloudflare.com/workers/static-assets/pricing/`<br>• `https://developers.cloudflare.com/workers/platform/limits/` |
| 10 | **Ngày xác minh** | `2026-12-04` |

---

### 1.3. Cloudflare D1 (Serverless Relational SQL Database)

#### Phân loại Chi tiết Các Nhóm Giới hạn của Cloudflare D1

| Phân nhóm giới hạn | Thông số trên **Workers Free Plan ($0)** | Thông số trên **Workers Paid Plan ($5/tháng - Tham khảo)** | Ghi chú kỹ thuật chính thức |
|---|---|---|---|
| **1. Daily Usage Quota (Hạn mức sử dụng theo ngày)** | • **5.000.000 rows read / ngày**<br>• **100.000 rows written / ngày** | • 25 tỷ rows read / tháng đầu tiên<br>• 50 triệu rows written / tháng đầu tiên | Reset lúc `00:00 UTC`. `Rows read` tính theo số dòng mà SQLite phải **quét (scan)**, không chỉ số dòng trả về. |
| **2. Per-Database & Account Limits (Giới hạn dung lượng & số lượng)** | • **500 MB / database**<br>• **5 GB tổng dung lượng / tài khoản**<br>• Tối đa **10 databases / tài khoản**<br>• **7 ngày Time Travel** (Point-in-Time Recovery) | • **10 GB / database**<br>• 5 GB đầu miễn phí (tối đa 1 TB)<br>• 100.000 databases đầu miễn phí<br>• **30 ngày Time Travel** | Time Travel chỉ lưu lịch sử 7 ngày trên Free Plan; không thay thế cho bản sao lưu `.sql` dài hạn lưu độc lập ngoài D1. |
| **3. Per-Invocation Limits (Giới hạn trên mỗi lượt chạy Worker)** | • Tối đa **50 queries / Worker invocation** | • Tối đa **1.000 queries / Worker invocation** | Một lời gọi `db.batch([...])` chỉ tính là **1 query** vào giới hạn 50 queries/invocation này, bất kể bên trong có bao nhiêu câu lệnh SQL. |
| **4. Concurrency & Throughput (Đặc tính đồng thời & thông lượng)** | • Mỗi D1 database vận hành trên một **single-threaded Durable Object** (thực thi tuần tự từng câu lệnh SQL).<br>• Các truy vấn đến đồng thời sẽ được xếp hàng (queued); nếu hàng đợi quá tải sẽ trả lỗi `D1_ERROR: ... overloaded`. | • Kiến trúc single-threaded tương tự cho mỗi database chính (có thể bật Read Replication ở gói Paid). | Cloudflare không cung cấp cam kết SLA thông lượng cứng trên gói Free; thông lượng thực tế phụ thuộc vào thời gian chạy của từng query (query có Index ~1 ms sẽ xử lý được nhiều request/giây hơn query quét toàn bảng). Cần kiểm chứng bằng kế hoạch Load Test thực tế. |

#### Bảng 10 Tiêu chí cho Cloudflare D1

| STT | Hạng mục | Thông tin đã xác minh |
|---|---|---|
| 1 | **Tên gói (Plan)** | **Workers Free Plan (D1 Free Tier)** |
| 2 | **Giá** | **$0 USD / tháng** |
| 3 | **Hạn mức miễn phí (Free Quota)** | • **5.000.000 rows read / ngày** & **100.000 rows written / ngày**.<br>• **500 MB / database**, tối đa **10 databases**, tổng **5 GB / tài khoản**.<br>• **50 queries / Worker invocation** (Paid: 1.000 queries/invocation).<br>• **7 ngày Time Travel** miễn phí. |
| 4 | **Có cần thẻ thanh toán không?** | **Không.** |
| 5 | **Có yêu cầu bật Billing không?** | **Không.** |
| 6 | **Hành vi khi vượt quota** | Khi vượt 5 triệu dòng đọc hoặc 100.000 dòng ghi trong ngày (hoặc vượt 50 queries trong 1 invocation), các truy vấn D1 tiếp theo trả về lỗi quota cho đến khi reset vào `00:00 UTC`. Dữ liệu đã lưu được giữ nguyên vẹn. |
| 7 | **Những tính năng bị giới hạn** | • Tối đa 500 MB/DB và 50 queries/invocation trên gói Free.<br>• Thực thi tuần tự trên một luồng đơn lẻ cho mỗi database; bắt buộc đánh Index để tránh full-table scan và dùng `db.batch()` để gộp nhiều lệnh ghi. |
| 8 | **Rủi ro tự động tính phí** | **0% (Không có)** trên gói Workers Free. |
| 9 | **Link tài liệu chính thức** | • `https://developers.cloudflare.com/d1/platform/pricing/`<br>• `https://developers.cloudflare.com/d1/platform/limits/`<br>• `https://developers.cloudflare.com/d1/reference/time-travel/` |
| 10 | **Ngày xác minh** | `2026-12-04` |

---

### 1.4. Supabase PostgreSQL & Third-Party Auth (Phương án đối chiếu)

| STT | Hạng mục | Thông tin đã xác minh |
|---|---|---|
| 1 | **Tên gói (Plan)** | **Supabase Free Plan** |
| 2 | **Giá** | **$0 USD / tháng** |
| 3 | **Hạn mức miễn phí (Free Quota)** | • **Database:** **500 MB** PostgreSQL storage, CPU/RAM dùng chung.<br>• **Active Projects:** Tối đa **2 dự án đang hoạt động** trên mỗi tổ chức.<br>• **Auth / Third-Party Auth MAU:** **50.000 MAU / tháng** (dùng chung cho cả Supabase Auth và Third-Party Auth như Firebase).<br>• **Băng thông (Egress):** **5 GB** database egress + **5 GB** cached egress / tháng. |
| 4 | **Có cần thẻ thanh toán không?** | **Không.** |
| 5 | **Có yêu cầu bật Billing không?** | **Không** phía Supabase. **NHƯNG** để tích hợp Supabase Third-Party Auth với Firebase Auth theo cơ chế RLS chuẩn của Supabase, tài liệu chính thức của Supabase yêu cầu Firebase ID Token phải có custom claim `role: 'authenticated'`. Việc tự động gán custom claim này bằng Firebase Cloud Functions (`functions.auth.user().onCreate`) **yêu cầu nâng cấp Firebase lên gói Blaze (phải bật Billing & gắn thẻ thanh toán)**, trừ khi vận hành thêm một backend riêng giữ Firebase Service Account key để cấp claim. |
| 6 | **Hành vi khi vượt quota / Không hoạt động** | • **Auto-Pause:** Dự án Free **tự động bị tạm dừng (paused) sau 7 ngày không có lưu lượng hoạt động**, đòi hỏi quản trị viên vào Dashboard khôi phục thủ công (mất vài phút cold-start).<br>• Khi đầy 500 MB DB, database chuyển sang chế độ read-only. |
| 7 | **Những tính năng bị giới hạn** | • **Không có bản sao lưu tự động (No automatic daily backups)** và không có Point-in-Time Recovery trên gói Free (phải tự chạy `pg_dump`).<br>• Bị tạm dừng sau 7 ngày nghỉ lễ/nghỉ hè không có sinh viên truy cập. |
| 8 | **Rủi ro tự động tính phí** | **0%** phía Supabase Free, nhưng **có rào cản phải bật Billing (Blaze)** phía Firebase nếu dùng Cloud Functions để gán claim `role: 'authenticated'`. |
| 9 | **Link tài liệu chính thức** | • `https://supabase.com/pricing`<br>• `https://supabase.com/docs/guides/auth/third-party/firebase-auth`<br>• `https://supabase.com/docs/guides/platform/org-based-billing` |
| 10 | **Ngày xác minh** | `2026-12-04` |

---

### 1.5. Cloud Firestore — Firebase Spark Plan (Phương án đối chiếu)

| STT | Hạng mục | Thông tin đã xác minh |
|---|---|---|
| 1 | **Tên gói (Plan)** | **Firebase Spark Plan (Firestore No-cost)** |
| 2 | **Giá** | **$0 USD / tháng** |
| 3 | **Hạn mức miễn phí (Free Quota)** | • **Lưu trữ:** **1 GiB**.<br>• **Document Reads:** **50.000 lượt đọc / ngày**.<br>• **Document Writes:** **20.000 lượt ghi / ngày**.<br>• **Document Deletes:** **20.000 lượt xóa / ngày**.<br>• **Network Egress:** **10 GiB / tháng**. |
| 4 | **Có cần thẻ thanh toán không?** | **Không.** |
| 5 | **Có yêu cầu bật Billing không?** | **Không** nếu chỉ dùng Firestore trực tiếp từ client. **NHƯNG** vì Firestore không có Stored Procedures chạy phía server như SQL, để sinh đề ngẫu nhiên không lộ đáp án và chấm điểm phía server, bắt buộc phải có một lớp Backend (hoặc Cloud Functions đòi hỏi Blaze, hoặc Cloudflare Worker). |
| 6 | **Hành vi khi vượt quota** | Khi vượt 50.000 reads hoặc 20.000 writes trong ngày, toàn bộ thao tác đọc/ghi Firestore bị từ chối với lỗi `RESOURCE_EXHAUSTED` cho đến khi reset theo ngày (giờ Pacific Time). |
| 7 | **Những tính năng bị giới hạn** | • **Hạn mức 20.000 writes/ngày rất thấp cho ứng dụng trắc nghiệm có Autosave.**<br>• Không có Foreign Key, không có JOIN, khó thống kê điểm theo lớp/chủ đề. |
| 8 | **Rủi ro tự động tính phí** | **0%** khi ở gói Spark, nhưng **rủi ro gián đoạn dịch vụ (Outage do hết 20.000 writes/ngày) cao khi cả khóa cùng ôn thi**. |
| 9 | **Link tài liệu chính thức** | • `https://firebase.google.com/pricing`<br>• `https://firebase.google.com/docs/firestore/quotas` |
| 10 | **Ngày xác minh** | `2026-12-04` |

---

## 2. Ước tính Tiêu thụ Quota theo Quy mô Thực tế của TdyQuiz MVP (300 Sinh viên)

### 2.1. Thông số Quy mô Thực tế của MVP
- **Số môn học:** 1 môn học (`1 Course`).
- **Số bài / chủ đề:** ~10 bài (`10 Topics`), mỗi bài ~50 câu trắc nghiệm → tổng ngân hàng câu hỏi **~500 câu hỏi** (dung lượng lưu trữ trong D1 chỉ khoảng **< 2 MB**).
- **Số lớp & sinh viên:** ~10 lớp, mỗi lớp ~30 sinh viên → tổng cộng **~300 sinh viên**.

### 2.2. Kịch bản Ngày Cao điểm Ôn tập (300 Sinh viên cùng ôn tập trong ngày)
Giả định trong một ngày cao điểm trước kỳ thi, cả **300 sinh viên** đều đăng nhập và mỗi sinh viên làm **3 bài luyện tập** (tổng **900 lượt làm bài/ngày**, mỗi bài 10 câu, trung bình mỗi câu autosave 1,5 lần → 15 lần autosave/bài):

| Tác vụ | Tần suất / ngày (300 SV) | Tiêu thụ ước tính trên **Cloudflare Workers + D1 (Option A)** | Tiêu thụ ước tính trên **Firestore Spark (Option C)** |
|---|---|---|---|
| **Tải giao diện Web (`quiz.tdy.io.vn`)** | 3.000 lượt tải trang | **0** Worker quota (Static Assets miễn phí không giới hạn) | Phục vụ qua Workers Static Assets (0 Firestore quota) |
| **Đăng nhập & Tải Dashboard / Danh mục (1 môn, 10 bài)** | 900 phiên | ~1.800 Worker requests; ~18.000 D1 rows read (có Index) | ~9.000 Document reads (18% quota ngày) |
| **Bắt đầu bài làm (`startAttempt` từ 50 câu/bài)** | 900 bài | 900 Worker requests; ~45.000 D1 rows read (đọc 50 câu của bài theo Index `topic_id`); ~1.800 D1 rows written (`db.batch`) | ~45.000 Document reads (90% quota ngày); 900 writes |
| **Autosave câu trả lời (`saveResponse`)** | 13.500 lần lưu | 13.500 Worker requests; ~13.500 D1 rows read (PK lookup); **13.500 D1 rows written** | **13.500 Document writes (67,5% quota ngày)** |
| **Nộp bài & Chấm điểm (`submitAttempt`)** | 900 bài | 900 Worker requests; ~18.000 D1 rows read; ~1.800 D1 rows written | ~9.900 reads + 1.800 writes |
| **Tổng cộng ngày cao điểm (300 SV × 3 bài)** | **~17.100 API requests** | • Worker Requests: **~17.100 / 100.000 (17,1%)**<br>• D1 Rows Read: **~94.500 / 5.000.000 (1,89%)**<br>• D1 Rows Written: **~17.100 / 100.000 (17,1%)**<br>• Queries/Invocation: **2–6 queries / 50 giới hạn (4–12%)**<br>👉 **Dư ~83% hạn mức ngày; rất an toàn!** | • Reads: **~63.900 / 50.000 (127,8% — VƯỢT QUOTA)**<br>• Writes: **~16.200 / 20.000 (81% — Sát trần nguy hiểm)** |

> **Lưu ý quan trọng về Hiệu năng Đồng thời (Concurrency):** Các con số trên là ước tính **tổng dung lượng hạn mức theo ngày (daily quota)** dựa trên phép nhân số lượng truy vấn SQL. Khả năng chịu tải đồng thời theo thời gian thực (ví dụ 50–150 sinh viên cùng bấm nộp bài trong cùng một giây) không phải là cam kết SLA của gói Free và sẽ được kiểm chứng thực nghiệm theo **Kế hoạch Kiểm thử Hiệu năng (Performance Validation Plan)** trong `docs/PRODUCTION_ROADMAP.md`.
