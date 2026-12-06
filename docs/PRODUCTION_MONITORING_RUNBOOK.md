# SỔ TAY GIÁM SÁT & CẢNH BÁO PRODUCTION (`PRODUCTION_MONITORING_RUNBOOK`)

- **Mục tiêu:** Phát hiện sớm nghẽn hạn mức Free Tier Cloudflare Workers/D1, bất thường xác thực Firebase Auth, lỗi `429`/`413`/`5xx` và đảm bảo uptime trên `https://quiz.tdy.io.vn`.

---

## 1. Các Điểm Kiểm tra Sức khỏe (Health & Readiness Endpoints)

| Endpoint | Mục đích | Phản hồi Bình thường | Hành động khi Bất thường |
|---|---|---|---|
| `GET /api/health` | Liveness của Cloudflare Worker | `200`, `{"ok":true}` | Kiểm tra Worker deployment logs và trạng thái Custom Domain `quiz.tdy.io.vn`. |
| `GET /api/ready` | Readiness D1 (`22` bảng, `7` triggers, `0003`/`0004`, `FIREBASE_PROJECT_ID`, `ownerConfigured`) | `200`, `"ready":true`, `"infrastructureReady":true` | Nếu `503`: đối chiếu `checks`, `presentTablesCount` (`22`), `presentTriggersCount` (`7`) và `applicationSetup`. Chạy migration thiếu hoặc kiểm tra binding `DB`/`FIREBASE_PROJECT_ID`. |

---

## 2. Mô hình Dung lượng Free Tier theo Câu lệnh SQL (`GL43-10`) & Ngưỡng Cảnh báo

### 2.1. Hạn mức Cloudflare Workers Free & D1 Free Chính thức
| Tài nguyên | Giới hạn Gói Free | Ngưỡng Cảnh báo Sớm (70%) | Hành động khi Chạm Ngưỡng |
|---|---|---|---|
| **D1 Rows Written / ngày** | `100.000` rows/ngày | `>= 70.000` rows/ngày | Kiểm tra đợt import câu hỏi lặp lại hoặc retry autosave bất thường; thực hiện import câu hỏi ngoài ngày thi cao điểm. |
| **D1 Rows Read / ngày** | `5.000.000` rows/ngày | `>= 3.500.000` rows/ngày | Kiểm tra log API xem có polling `/api/catalog` hoặc `/api/teacher/questions` lặp bất thường không. |
| **D1 Storage** | `5 GB` tổng tài khoản (tối đa `500 MB` / database trên Free; khuyến nghị giữ `< 350 MB` / DB) | `>= 350 MB` | Kiểm tra dung lượng `audit_logs`, `attempt_items` (`question_snapshot_json`), `attempt_results`; xuất `.sql` lưu trữ các học kỳ cũ. |
| **Workers Requests / ngày** | `100.000` requests/ngày (`10 ms` CPU time / invocation) | `>= 70.000` requests/ngày | Static Assets (`ASSETS`) phục vụ trực tiếp từ tầng asset không tiêu tốn Worker script invocation trừ các đường dẫn `run_worker_first` (`/api/*`, `/api`). |
| **Firebase Auth Spark** | Standard Spark miễn phí (`$0`) | Spike lỗi `auth/*` | Kiểm tra **Firebase Console → Authentication → Usage** và cấu hình Authorized Domains (`quiz.tdy.io.vn`). |

### 2.2. Định lượng Chi phí D1 SQL trên Mỗi Thao tác Nghiệp vụ (Bài làm `20` câu, Debounce `2000ms`)
| Thao tác Nghiệp vụ | Số Request Worker | Các bảng D1 tham gia (SQL thực tế trong `businessRepository.ts`) | Dòng đọc D1 (`Rows Read` ước tính) | Dòng ghi D1 (`Rows Written` thực tế) |
|---|---|---|---|---|
| **1. Đăng nhập & Khởi tạo phiên** (`POST /api/auth/initialize` + `GET /api/auth/session`) | `2` | `user_identities`, `app_users`, `email_allowlist`, `class_memberships`, `system_settings` | ~`12` rows | `0` rows (đã liên kết) hoặc `2`–`3` rows (lần đầu liên kết allowlist) |
| **2. Tải Dashboard & Danh mục chủ đề** (`GET /api/student/dashboard` + `GET /api/catalog` + `GET /api/topics/:id`) | `3` | `class_memberships`, `course_classes`, `courses`, `chapters`, `lessons`, `topics`, `questions` (`GROUP BY`), `attempts`, `attempt_results` | ~`180` rows | `0` rows |
| **3. Bắt đầu lượt làm bài `20` câu** (`POST /api/attempts/start`) | `1` | Đọc `topics`, `questions`, `question_options`; Ghi `1` dòng `attempts` + `20` dòng `attempt_items` (đóng băng `question_snapshot_json`) + `1` dòng `audit_logs` | ~`120` rows | **`22` rows** (`1 + 20 + 1`) |
| **4. Autosave `20` câu trả lời** (`PUT /api/attempts/:id/responses`, debounce `2000ms`, hệ số đổi đáp án `1,25×` = `25` lượt lưu) | `25` | Kiểm tra `attempts` + `attempt_items`; Upsert đơn điệu `attempt_responses` (`1` row written / lần lưu) | ~`75` rows (`3 × 25`) | **`25` rows** (`1 × 25`) |
| **5. Nộp bài & Chấm điểm** (`POST /api/attempts/:id/submit`) | `1` | Claim lease trên `attempts` (`1` write) + đọc `20` `attempt_items` & `20` `attempt_responses` + ghi `1` dòng `attempt_results` + cập nhật `attempts.status='submitted'` (`1` write) + `1` dòng `audit_logs` | ~`45` rows | **`4` rows** (`1 + 1 + 1 + 1`) |
| **6. Xem kết quả & giải thích** (`GET /api/attempts/:id/result`) | `1` | Đọc `attempts`, `attempt_results`, `attempt_items`, `attempt_responses` | ~`42` rows | `0` rows |
| **Tổng cộng cho 1 lượt làm bài hoàn chỉnh (`20` câu)** | **`33` req** | — | **~`474` rows read** | **~`51` rows written** |

### 2.3. Bảng Dự phóng Tải Hàng ngày (100 / 300 / 500 Sinh viên/ngày) & Biên An toàn Free Tier
*(Giả định mỗi sinh viên thực hiện trung bình **`2` lượt làm bài `20` câu/ngày** = `66` Worker API requests, ~`948` D1 rows read, ~`102` D1 rows written/sinh viên/ngày):*

| Kịch bản Quy mô | Tổng Lượt làm bài / ngày | Worker API Requests / ngày (Trần Free: `100.000`) | D1 Rows Read / ngày (Trần Free: `5.000.000`) | D1 Rows Written / ngày (Trần Free: `100.000`) | Đánh giá So với Free Tier |
|---|---|---|---|---|---|
| **`100` sinh viên / ngày** (`2` bài/SV) | `200` bài | **~`6.600` req** (`6,6%`) | **~`94.800` rows** (`1,9%`) | **~`10.200` rows** (`10,2%`) | **An toàn rất cao** (dư `~89,8%` quota ghi). |
| **`300` sinh viên / ngày — Mục tiêu MVP** (`2` bài/SV) | `600` bài | **~`19.800` req** (`19,8%`) | **~`284.400` rows** (`5,7%`) | **~`30.600` rows** (`30,6%`) | **An toàn trong chuẩn MVP** (dư `~69,4%` quota ghi; chịu được cả ngày thi cao điểm `3` bài/SV = `~45.900` rows written). |
| **`500` sinh viên / ngày — Mở rộng** (`2` bài/SV) | `1.000` bài | **~`33.000` req** (`33,0%`) | **~`474.000` rows** (`9,5%`) | **~`51.000` rows** (`51,0%`) | **Khả thi ở mức `<= 2` bài/SV/ngày**; nếu thi đồng loạt `>= 3` bài/SV/ngày (`~76.500` rows written) sẽ chạm ngưỡng cảnh báo `70%` và cần nâng lên gói Workers Paid (`$5/tháng`). |

> **Lưu ý về Khuếch đại Ghi khi Nhập Ngân hàng Câu hỏi (`Question Import Write Amplification`):**
> Mỗi câu hỏi SBA `4` phương án khi commit qua `POST /api/teacher/questions/import/commit` ghi `1` dòng `questions` + `4` dòng `question_options` = `5` rows, cộng thêm cập nhật ledger `question_import_job_chunks` theo từng sub-batch `8` câu, tổng hợp `question_import_jobs` và `audit_logs` (~`6` rows written/câu). Như vậy một đợt nhập **`500` câu hỏi** tiêu tốn chỉ khoảng **`~3.000` rows written** (`3%` hạn mức ngày), hoàn toàn an toàn ngay cả khi chạy cùng ngày với `300` sinh viên làm bài.

---

## 3. Giám sát Logs Thời gian Thực & Phân loại Sự cố

### 3.1. Xem log trực tiếp từ Cloudflare Worker
```bash
bunx wrangler tail --config wrangler.production.jsonc
```
*(Lọc nhanh lỗi HTTP `>= 400` bằng `--status error` hoặc xem Cloudflare Dashboard → Workers & Pages → `tdyquiz-production` → Logs).*

### 3.2. Ma trận Triage Mã Lỗi Phổ biến
| Mã HTTP / Error Code | Nguyên nhân Chính | Mức độ | Xử lý Vận hành |
|---|---|---|---|
| `401` (`InvalidTokenError` / `StaleAuthTimeError`) | Token hết hạn (>1h), chưa verify email, hoặc tài khoản bị thu hồi phiên (`min_valid_auth_time`) | Thông thường / Bảo mật | Yêu cầu người dùng đăng xuất và đăng nhập lại bằng Google. Nếu nghi ngờ bị thu hồi phiên, kiểm tra `audit_logs`. |
| `400` (`VALIDATION_ERROR` trên `/api/auth/bootstrap-owner`) | Request khởi tạo Owner thiếu trường JSON `confirmBootstrap: true` | Bảo vệ Hợp đồng | Thực hiện khởi tạo từ giao diện `/login` chính thức hoặc gửi đúng payload `{ "confirmBootstrap": true }`. |
| `413` (`PAYLOAD_TOO_LARGE`) | Client gửi payload JSON > `128 KiB` (hoặc > `512 KiB` khi import câu hỏi) | Bảo vệ | Hướng dẫn giảng viên chia nhỏ file CSV/JSON (client tự chia `<= 40` câu/request, tối đa ~500 câu). |
| `429` (`RATE_LIMITED`) | Vượt ngưỡng `[[ratelimits]]` (`RL_AUTH`: 30/60s theo `firebase_uid` hoặc theo IP cho request chưa xác thực; `RL_ACCESS_REQUESTS`: 10/60s; `RL_ATTEMPTS`: 120/60s) | Điều tiết tải | Đọc header `Retry-After`. Nhờ cơ chế tách khóa `auth-session:user:<firebaseUid>` (`GL43-02`), 50+ sinh viên đã đăng nhập cùng IP NAT trường học không chặn chéo nhau; `429` chỉ xảy ra khi một tài khoản đơn lẻ hoặc một IP chưa xác thực gửi flood vượt ngưỡng. |
| `409` (`CHUNK_PAYLOAD_MISMATCH` / `CHUNK_CLAIM_SUPERSEDED` / `ATTEMPT_FINALIZING`) | Retry import khác nội dung hoặc xung đột lease `30s` | Concurrency Fence | Với `CHUNK_CLAIM_SUPERSEDED` / `ATTEMPT_FINALIZING`: đợi `Retry-After` rồi thử lại. Với `CHUNK_PAYLOAD_MISMATCH`: tạo đợt import mới. |
| `500` (`TokenVerifierInfrastructureError` / D1 error) | Lỗi mạng tới Google JWKS endpoint, rotation cooldown `30s`, thiếu biến `FIREBASE_PROJECT_ID`, hoặc lỗi D1 | **Khẩn cấp** | Kiểm tra `wrangler tail`, `/api/ready`, và trạng thái Cloudflare Status / Google SecureToken JWKS. |
| `503` (`RATE_LIMIT_UNAVAILABLE` — Log `[worker] RATE_LIMIT_BINDING_MISSING`) | `REQUIRE_RATE_LIMITS="true"` nhưng thiếu một trong 5 binding `[[ratelimits]]` (`RL_AUTH`, `RL_ACCESS_REQUESTS`, `RL_TEACHER_ADMIN`, `RL_QUESTION_IMPORT`, `RL_ATTEMPTS`) trong `wrangler.*.jsonc` | **Khẩn cấp (Fail-Closed)** | Chạy `bun run verify:config` (hoặc `verify:staging:config`), bổ sung đầy đủ 5 mục `ratelimits` vào file cấu hình Wrangler và deploy lại. |
| `503` (`/api/ready`) | Thiếu bảng/trigger migration `0001`–`0004` hoặc thiếu `FIREBASE_PROJECT_ID` / `INITIAL_OWNER_EMAIL` | **Khẩn cấp** | Đối chiếu `checks` trong JSON trả về và hoàn tất bước còn thiếu trước khi mở cho sinh viên. |
