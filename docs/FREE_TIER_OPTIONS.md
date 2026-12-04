# Nghiên cứu Chi tiết Hạn mức Free-Tier & Chính sách Dịch vụ (`FREE_TIER_OPTIONS`)

**Dự án:** TdyQuiz — Phase B.0 Production Discovery  
**Ngày xác minh nguồn chính thức:** `2026-12-04`  
**Mục tiêu chi phí nền tảng:** `$0 USD/tháng` (không tính chi phí đăng ký/gia hạn tên miền `tdy.io.vn`).  
**Nguyên tắc kiểm chứng:** Chỉ sử dụng tài liệu chính thức của Google Firebase, Cloudflare và Supabase; phân tích rõ yêu cầu thẻ thanh toán, yêu cầu bật Billing, hành vi khi vượt hạn mức và rủi ro phát sinh chi phí tự động.

> **Lưu ý:** Các thông số dưới đây được xác minh theo tài liệu chính thức tại ngày `2026-12-04`. Các nhà cung cấp đám mây có quyền thay đổi chính sách Free-tier trong tương lai; hệ thống không khẳng định miễn phí vô thời hạn và được thiết kế theo kiến trúc `IAuthService` / `IDataService` để có thể di chuyển khi cần.

---

## 1. Bảng Tổng hợp 10 Tiêu chí Bắt buộc theo Dịch vụ

### 1.1. Firebase Authentication (với Google Sign-In)

| STT | Hạng mục | Thông tin đã xác minh |
|---|---|---|
| 1 | **Tên gói (Plan)** | **Spark Plan (No-cost plan)** |
| 2 | **Giá** | **$0 USD / tháng** |
| 3 | **Hạn mức miễn phí (Free Quota)** | • **50.000 MAU** (Monthly Active Users) cho các nhà cung cấp đăng nhập tiêu chuẩn (Google, Email, Apple, v.v.).<br>• Nếu bật nâng cấp *Firebase Auth with Identity Platform* trên gói Spark: giới hạn **3.000 DAU** (Daily Active Users).<br>• Không bao gồm SMS/Phone Auth miễn phí trên gói Spark. |
| 4 | **Có cần thẻ thanh toán không?** | **Không.** Tạo project Firebase Spark và bật Google Sign-In hoàn toàn không yêu cầu nhập thẻ tín dụng. |
| 5 | **Có yêu cầu bật Billing không?** | **Không** đối với Google Sign-In, phát hành Firebase ID Token (JWT) và xác minh token qua JWKS công khai. *(Lưu ý: Nếu dùng Cloud Functions for Firebase hoặc Blocking Functions `beforeUserCreated`/`beforeUserSignedIn` do Firebase host thì **bắt buộc nâng cấp lên gói Blaze có bật Billing**).* |
| 6 | **Hành vi khi vượt quota** | Khi vượt giới hạn MAU/DAU hoặc quota request xác thực của gói Spark, Firebase từ chối cấp phiên đăng nhập mới (`auth/quota-exceeded`) cho tới kỳ reset tiếp theo; **không tự động chuyển sang gói trả phí**. |
| 7 | **Những tính năng bị giới hạn trên Spark** | • Không dùng được Cloud Functions for Firebase (Node.js triggers `onCreate`) trên gói Spark.<br>• Không dùng được Blocking Functions nếu không bật Identity Platform + Blaze.<br>• Không có Phone/SMS Auth trên Spark. |
| 8 | **Rủi ro tự động tính phí** | **0% (Không có)** khi giữ project ở gói **Spark Plan** (vì Google Cloud Billing chưa được gắn vào project). |
| 9 | **Link tài liệu chính thức** | • `https://firebase.google.com/pricing`<br>• `https://firebase.google.com/docs/auth/admin/verify-id-tokens`<br>• `https://firebase.google.com/docs/auth/admin/custom-claims` |
| 10 | **Ngày xác minh** | `2026-12-04` |

---

### 1.2. Cloudflare Workers & Workers Static Assets (`quiz.tdy.io.vn`)

| STT | Hạng mục | Thông tin đã xác minh |
|---|---|---|
| 1 | **Tên gói (Plan)** | **Workers Free Plan** |
| 2 | **Giá** | **$0 USD / tháng** |
| 3 | **Hạn mức miễn phí (Free Quota)** | • **Workers Static Assets:** **Không giới hạn (Unlimited)** số lượng request phục vụ tệp tĩnh (HTML, CSS, JS, ảnh) và **miễn phí 100% băng thông (egress)**; tối đa **20.000 tệp** và **25 MiB/tệp**.<br>• **Worker API Script Invocations:** **100.000 requests / ngày** (reset lúc `00:00 UTC`), thời gian CPU tối đa **10 ms CPU time / request**.<br>• **Subrequests (fetch ra ngoài, ví dụ tải Google JWKS):** tối đa 50 subrequests/request (khi cache JWKS thì hầu như 0 subrequest). |
| 4 | **Có cần thẻ thanh toán không?** | **Không.** Triển khai Workers Static Assets, Worker API và gắn Custom Domain trên zone Cloudflare đang quản lý không yêu cầu thẻ thanh toán cho gói Workers Free. |
| 5 | **Có yêu cầu bật Billing không?** | **Không** ở gói Workers Free. |
| 6 | **Hành vi khi vượt quota** | • Tệp tĩnh (giao diện React SPA) vẫn được phục vụ bình thường.<br>• Các lệnh gọi `/api/*` vượt quá 100.000 requests/ngày sẽ trả về lỗi giới hạn của Cloudflare cho đến khi reset lúc `00:00 UTC` ngày hôm sau. |
| 7 | **Những tính năng bị giới hạn** | • Giới hạn 10 ms CPU time mỗi invocation (rất dư cho xác minh chữ ký RS256 + truy vấn D1 vốn chỉ tốn ~0,5–2 ms CPU).<br>• Không chạy được tác vụ nền kéo dài nhiều phút. |
| 8 | **Rủi ro tự động tính phí** | **0% (Không có)** trên gói Workers Free — Cloudflare áp dụng cơ chế hard-cap theo ngày, không tự động nâng cấp lên gói Workers Paid ($5/tháng) nếu người dùng không chủ động mua. |
| 9 | **Link tài liệu chính thức** | • `https://developers.cloudflare.com/workers/platform/pricing/`<br>• `https://developers.cloudflare.com/workers/static-assets/pricing/`<br>• `https://developers.cloudflare.com/workers/platform/limits/` |
| 10 | **Ngày xác minh** | `2026-12-04` |

---

### 1.3. Cloudflare D1 (Serverless Relational SQL Database)

| STT | Hạng mục | Thông tin đã xác minh |
|---|---|---|
| 1 | **Tên gói (Plan)** | **Workers Free Plan (D1 Free Tier)** |
| 2 | **Giá** | **$0 USD / tháng** |
| 3 | **Hạn mức miễn phí (Free Quota)** | • **Rows Read (Số dòng quét đọc):** **5.000.000 dòng / ngày**.<br>• **Rows Written (Số dòng ghi/sửa/xóa):** **100.000 dòng / ngày**.<br>• **Dung lượng lưu trữ:** Tối đa **500 MB / database**, tối đa **10 databases** (tổng 5 GB trên tài khoản).<br>• **Time Travel (Phục hồi thời điểm):** Lưu lịch sử tự động **7 ngày** miễn phí. |
| 4 | **Có cần thẻ thanh toán không?** | **Không.** |
| 5 | **Có yêu cầu bật Billing không?** | **Không.** |
| 6 | **Hành vi khi vượt quota** | Khi vượt 5 triệu dòng đọc hoặc 100.000 dòng ghi trong ngày, các truy vấn D1 tiếp theo sẽ báo lỗi quota cho đến khi tự động reset vào `00:00 UTC`. Dữ liệu đã lưu được giữ nguyên vẹn. |
| 7 | **Những tính năng bị giới hạn** | • Tối đa 500 MB cho một database trên gói Free (đủ lưu hàng trăm nghìn lượt làm bài trắc nghiệm văn bản).<br>• Tối đa 50–1.000 queries mỗi Worker invocation; một D1 database xử lý tuần tự các truy vấn trên một luồng thực thi đơn lẻ (single-threaded durable object), đạt hàng trăm query ngắn/giây.<br>• *Lưu ý kỹ thuật:* `Rows read` tính theo số dòng mà SQLite phải **quét (scan)**, nên bắt buộc đánh Index đúng cột (`email`, `user_id`, `attempt_id`, `topic_id`) để tránh full-table scan làm hao quota. |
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
| 8 | **Rủi ro tự động tính phí** | **0%** phía Supabase Free, nhưng **có rủi ro/rào cản phải bật Billing (Blaze)** phía Firebase nếu dùng Cloud Functions để gán claim `role: 'authenticated'`. |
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
| 7 | **Những tính năng bị giới hạn** | • **Hạn mức rất thấp cho ứng dụng trắc nghiệm có Autosave:** 20.000 writes/ngày và 50.000 reads/ngày rất dễ chạm trần nếu lưu mỗi câu trả lời là 1 document (200 sinh viên × 5 bài luyện tập × 10 câu × 2 lần chọn = 20.000 writes/ngày → hết sạch quota ghi!).<br>• Không có Foreign Key, không có JOIN, khó thống kê điểm theo lớp/chủ đề. |
| 8 | **Rủi ro tự động tính phí** | **0%** khi ở gói Spark, nhưng **rủi ro gián đoạn dịch vụ (Outage do hết 20.000 writes/ngày) rất cao**. |
| 9 | **Link tài liệu chính thức** | • `https://firebase.google.com/pricing`<br>• `https://firebase.google.com/docs/firestore/quotas` |
| 10 | **Ngày xác minh** | `2026-12-04` |

---

## 2. Ước tính Tiêu thụ Quota Thực tế của TdyQuiz (Quy mô 500 Sinh viên / Ngày cao điểm)

Giả định một ngày ôn thi cao điểm có **500 sinh viên**, mỗi sinh viên làm **3 bài luyện tập** (tổng **1.500 lượt làm bài/ngày**, mỗi bài 10 câu, trung bình mỗi câu autosave 1,5 lần → 15 lần autosave/bài):

| Tác vụ | Tần suất / ngày | Tiêu thụ trên **Cloudflare Workers + D1 (Option A)** | Tiêu thụ trên **Firestore Spark (Option C)** |
|---|---|---|---|
| **Tải giao diện Web (`quiz.tdy.io.vn`)** | 5.000 lượt tải trang | **0** Worker quota (Static Assets miễn phí không giới hạn) | Phục vụ qua Workers Static Assets (0 Firestore quota) |
| **Đăng nhập & Tải Dashboard / Danh mục** | 1.500 phiên | ~3.000 Worker requests; ~30.000 D1 rows read (có Index) | ~15.000 Document reads (30% quota ngày) |
| **Bắt đầu bài làm (`startAttempt`)** | 1.500 bài | 1.500 Worker requests; ~35.000 D1 rows read; ~1.500 D1 rows written | ~30.000 Document reads (60% quota ngày); 1.500 writes |
| **Autosave câu trả lời (`saveResponse`)** | 22.500 lần lưu | 22.500 Worker requests; ~22.500 D1 rows read (tra theo PK `(attempt_id, question_id)`); **22.500 D1 rows written** | **22.500 Document writes (VƯỢT 112% QUOTA 20.000 WRITES/NGÀY → SẬP DỊCH VỤ)** |
| **Nộp bài & Chấm điểm (`submitAttempt`)** | 1.500 bài | 1.500 Worker requests; ~30.000 D1 rows read; ~3.000 D1 rows written | ~16.500 reads + 3.000 writes (Vượt cả Read lẫn Write quota) |
| **Tổng cộng ngày cao điểm (500 SV)** | **~28.500 API requests** | • Worker Requests: **28.500 / 100.000 (28,5%)**<br>• D1 Rows Read: **~117.500 / 5.000.000 (2,35%)**<br>• D1 Rows Written: **~27.000 / 100.000 (27%)**<br>👉 **An toàn tuyệt đối trong Free-tier!** | • Reads: **>61.500 / 50.000 (>123%)**<br>• Writes: **>27.000 / 20.000 (>135%)**<br>👉 **Vượt trần Free-tier ngay trong ngày cao điểm!** |

---

## 3. Kết luận từ Nghiên cứu Free-Tier

1. **Firebase Authentication Spark Plan** đáp ứng hoàn hảo yêu cầu Google Sign-In (cả Gmail cá nhân và Google Workspace) với hạn mức tới **50.000 MAU**, `$0/tháng`, không cần thẻ thanh toán.
2. Khi kết hợp với **Cloudflare Workers Static Assets + Cloudflare Worker API + Cloudflare D1**, hệ thống vận hành **100% ở mức $0/tháng**, không cần bật Firebase Blaze, không bị auto-pause sau 7 ngày như Supabase Free, có sẵn **D1 Time Travel 7 ngày** để khôi phục dữ liệu, và chịu tải tốt tới ~1.500–2.500 lượt làm bài đầy đủ mỗi ngày.
