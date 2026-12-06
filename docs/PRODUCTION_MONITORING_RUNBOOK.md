# SỔ TAY GIÁM SÁT & CẢNH BÁO PRODUCTION (`PRODUCTION_MONITORING_RUNBOOK`)

- **Mục tiêu:** Phát hiện sớm nghẽn hạn mức Free Tier Cloudflare Workers/D1, bất thường xác thực Firebase Auth, lỗi `429`/`413`/`5xx` và đảm bảo uptime trên `https://quiz.tdy.io.vn`.

---

## 1. Các Điểm Kiểm tra Sức khỏe (Health & Readiness Endpoints)

| Endpoint | Mục đích | Phản hồi Bình thường | Hành động khi Bất thường |
|---|---|---|---|
| `GET /api/health` | Liveness của Cloudflare Worker | `200`, `{"ok":true}` | Kiểm tra Worker deployment logs và trạng thái Custom Domain `quiz.tdy.io.vn`. |
| `GET /api/ready` | Readiness D1 (`22` bảng, `7` triggers, `0003`/`0004`, `FIREBASE_PROJECT_ID`, `ownerConfigured`) | `200`, `"ready":true`, `"infrastructureReady":true` | Nếu `503`: đối chiếu `checks`, `presentTablesCount` (`22`), `presentTriggersCount` (`7`) và `applicationSetup`. Chạy migration thiếu hoặc kiểm tra binding `DB`/`FIREBASE_PROJECT_ID`. |

---

## 2. Mô hình Dung lượng Free Tier Kèm Secondary-Index Writes (`GL44-05`) & Ngưỡng Cảnh báo

> **Trạng thái Nhãn Số liệu:** **`CALCULATED ESTIMATE — PENDING STAGING MEASUREMENT`**  
> Mọi con số dưới đây được tính toán tĩnh từ schema D1 `migrations/0001`–`0004` (`22` bảng + `7` triggers) và SQL thực tế trong `worker/`, **đã cộng đầy đủ ghi bảng gốc (`base table rows`) lẫn ghi chỉ mục phụ / khóa chính (`sqlite_autoindex` & `CREATE INDEX`)**. Số liệu `meta.rows_written` thực tế từ Cloudflare D1 engine trên mạng Staging phải được đo trực tiếp khi chạy cổng `G-16` (`bun run load:test:staging`).

### 2.1. Hạn mức Chính thức Tách Biệt: Cloudflare Workers Free vs. Cloudflare D1 Free
| Dịch vụ | Tài nguyên | Giới hạn Gói Free | Ngưỡng Cảnh báo Sớm (70%) | Hành động khi Chạm Ngưỡng |
|---|---|---|---|---|
| **Cloudflare Workers Free** | **Requests / ngày** | `100.000` requests/ngày | `>= 70.000` requests/ngày | Static Assets (`ASSETS`) không tiêu tốn Worker request trừ các đường dẫn `run_worker_first` (`/api/*`, `/api`). |
| **Cloudflare Workers Free** | **CPU Time / invocation** | `10 ms` CPU time / request | Theo dõi `exceededCpu` trong `wrangler tail` | Chunk import giới hạn `<= 40` câu/request (sub-batch 8 câu) và `128 KiB`/`512 KiB` streaming body guard. |
| **Cloudflare D1 Free** | **Rows Written / ngày** | **`100.000` rows written/ngày** | **`>= 70.000` rows written/ngày** | **Điểm nghẽn chính của gói Free.** Theo dõi D1 Analytics (`rows_written`), giới hạn số câu/lượt hoặc nâng lên **Workers Paid (tối thiểu `$5/tháng`, gồm `50 triệu` rows written/tháng & `25 tỷ` rows read/tháng đầu tiên; phần vượt tính phí riêng)** trước khi đạt `>= 300` SV thi `2–3` lượt × `20` câu/ngày. |
| **Cloudflare D1 Free** | **Rows Read / ngày** | `5.000.000` rows read/ngày | `>= 3.500.000` rows read/ngày | Kiểm tra log xem có polling lặp bất thường vào `/api/catalog` hoặc `/api/teacher/questions` không. |
| **Cloudflare D1 Free** | **Database Storage** | `500 MB` / DB (`5 GB` tổng tài khoản Free) | `>= 350 MB` / DB | Xuất `.sql` và dọn dữ liệu lưu trữ các học kỳ cũ nếu `attempt_items` / `attempt_results` phình lớn. |
| **Firebase Auth Spark** | **Google Sign-In** | Standard Spark miễn phí (`$0`) | Spike lỗi `auth/*` | Kiểm tra **Firebase Console → Authentication → Usage** và Authorized Domains (`quiz.tdy.io.vn`). |

### 2.2. Kiểm toán Ghi D1 Theo Từng Lệnh SQL (`Base Table Rows` + `Secondary / PK Index Writes`)

*(Nguyên tắc SQLite/D1: Bảng rowid có `PRIMARY KEY (TEXT)` luôn tạo thêm `sqlite_autoindex_*`. Một `INSERT` ghi `1 base row + N index entries`; một `UPDATE` ghi `1 base row + K index entries` cho mỗi index có cột bị thay đổi hoặc bị tác động bởi partial index predicate. Toàn bộ công thức được khóa kiểm thử trong `scripts/d1CapacityModel.ts` & `tests/unit/d1CapacityModel.test.ts`.)*

| Thao tác Nghiệp vụ & Endpoint | Base Table Rows Written | Secondary / PK Index Writes | Tổng Rows Written Ước tính | Bằng chứng Mã nguồn & Schema (`migrations/0001`–`0004` + `worker/`) |
|---|---|---|---|---|
| **1a. Kiểm tra phiên (`GET /api/auth/session`)** | `0` | `0` | **`0`** | `worker/auth/d1AccountStateReader.ts`: 100% `SELECT` read-only. |
| **1b. Khởi tạo phiên tài khoản đã liên kết (`POST /api/auth/initialize`)** | `1` | `0` | **`1`** | `worker/auth/accountLifecycle.ts` (line 326): `UPDATE app_users SET last_login_at = ? WHERE id = ?` (cột `last_login_at` không thuộc index nào). *(Lần đăng nhập tạo user mới hoàn toàn tốn ~`9`–`14` rows do insert `app_users` + `user_identities` + `class_memberships`, chỉ xảy ra 1 lần mỗi SV).* |
| **2. Tải Dashboard & Danh mục (`GET /api/student/dashboard`, `/api/catalog`, `/api/topics/:id`)** | `0` | `0` | **`0`** | `worker/repositories/businessRepository.ts`: chỉ thực thi `SELECT`. |
| **3. Bắt đầu lượt làm bài $Q$ câu (`POST /api/attempts/start`)** | `1 + Q` | `4 + 2Q` | **`5 + 3Q`**<br>(`Q=10`: **`35`**)<br>(`Q=20`: **`65`**) | `businessRepository.ts` (lines 5253–5298, **không ghi `audit_logs`**):<br>• `1` `INSERT attempts`: `1` base + `4` index (`PK`, `UQ_attempts_active_practice`, `IDX_attempts_user_started`, `IDX_attempts_finalization_lease`).<br>• $Q$ `INSERT attempt_items`: $Q \times$ (`1` base + `2` index: `PK(attempt_id, question_id)` autoindex + `IDX_attempt_items_order`).<br>*(Nếu resume lượt `in_progress` hiện có: `0` rows written).* |
| **4a. Autosave câu trả lời lần đầu (`PUT /api/attempts/:id/responses`, $Q$ câu)** | `Q` | `Q` | **`2Q`**<br>(`Q=10`: **`20`**)<br>(`Q=20`: **`40`**) | `businessRepository.ts` (lines 5488–5515): `INSERT INTO attempt_responses` ghi `1` base + `1` `PK(attempt_id, question_id)` autoindex mỗi câu. |
| **4b. Autosave khi đổi đáp án sau debounce `2000ms` (`ON CONFLICT DO UPDATE`)** | $R - Q$ | `0` | **`R - Q`**<br>(Bình thường `1,25×`: +`3`..`5`;<br>Đổi nhiều `2,0×`: +`10`..`20`) | `businessRepository.ts` (lines 5495–5505): `DO UPDATE SET selected_option_id, revision, saved_at` không sửa cột khóa chính `(attempt_id, question_id)` và không có index phụ trên `attempt_responses`. *(Flag câu hỏi `POST .../flag` ghi `1` base + `0` index = `1` row/lần).* |
| **5. Nộp bài & Chấm điểm (`POST /api/attempts/:id/submit`)** | `3` | `6` | **`9`** | `businessRepository.ts` (lines 5830–6048, **không ghi `audit_logs`**):<br>• Claim lease `UPDATE attempts`: `1` base + `1` index (`IDX_attempts_finalization_lease`).<br>• Finalize `UPDATE attempts` (`status='submitted'`): `1` base + `2` index (xóa entry partial `UQ_attempts_active_practice` + cập nhật `IDX_attempts_finalization_lease`).<br>• `INSERT attempt_results`: `1` base + `3` index (`PK`, `IDX_attempt_results_user_submitted`, `IDX_attempt_results_user_topic`). |
| **6. Xem kết quả & giải thích (`GET /api/attempts/:id/result`)** | `0` | `0` | **`0`** | `readStoredAttemptResultPayload`: 100% `SELECT`. |
| **7. Import ngân hàng câu hỏi ($N$ câu có `external_code`, `4` options, chunk $\le 40 \Rightarrow C = \lceil N/40 \rceil$, sub-batch $8 \Rightarrow B = \lceil N/8 \rceil$)** | `5N + 4C + B + 1`<br>(`N=100`: `526`;<br>`N=500`: `2.616`) | `7N + 8C + 3`<br>(`N=100`: `727`;<br>`N=500`: `3.607`) | **`12N + 12C + B + 4`**<br>(`N=100`: **`1.253`**)<br>(`N=500`: **`6.223`**) | `businessRepository.ts` (`commitQuestionsImport`):<br>• `N` câu (`5N` base + `7N` index = `12N`): `1` `questions` (+`3` idx: `PK`, `UQ_external_code`, `IDX_questions_topic_status_diff`) + `4` `question_options` (+`4` `PK`).<br>• `1` job `INSERT question_import_jobs` (`1` base + `3` idx = `4`).<br>• `C` chunks (`4C` base + `8C` idx = `12C`): claim `INSERT chunk` (`1+3`), finalize `UPDATE chunk.status` (`1+1`), summary `UPDATE job.updated_at` (`1+1`), `INSERT audit_logs` (`1+3`).<br>• `B` sub-batches (`B` base + `0` idx): progress/lease `UPDATE question_import_job_chunks` (cột không index).<br>*(Kiểm chứng thực địa bằng Miniflare D1 ở `100` câu cho tổng `db.batch` đúng **`1.213`** = `12N + B`, cộng `40` rows ledger/job/audit ngoài batch = **`1.253`**).* |

**Tổng hợp Chi phí cho 1 Lượt làm bài Hoàn chỉnh (chưa tính login `1` row/SV):**
- **$Q = 10$ câu, đổi đáp án bình thường ($R = 13$, `1,25×`):** `35 + 23 + 9 = 67` rows written (`27` base + `40` index writes; `16` Worker requests).
- **$Q = 20$ câu, đổi đáp án bình thường ($R = 25$, `1,25×`):** `65 + 45 + 9 = 119` rows written (`49` base + `70` index writes; `28` Worker requests).
- **$Q = 20$ câu, đổi đáp án nhiều ($R = 40$, `2,0×`):** `65 + 60 + 9 = 134` rows written (`64` base + `70` index writes; `43` Worker requests).

### 2.3. Ma trận Dự phóng Tải Hàng ngày (100 / 300 / 500 Sinh viên/ngày — Có Tính Index Writes)

| Kịch bản Quy mô & Tần suất | Tổng Lượt / ngày | Worker API Requests / ngày (Trần Free: `100.000`) | D1 Rows Written / ngày (Trần Free: `100.000`) | % Trần D1 Writes | Đánh giá So với Gói Free (`CALCULATED ESTIMATE`) |
|---|---|---|---|---|---|
| **`100` SV/ngày** · `2` lượt × `10` Qs (normal `1,25×`) | `200` | `~3.400` (`3,4%`) | **`~13.500`** | `13,5%` | **AN TOÀN CAO** |
| **`100` SV/ngày** · `2` lượt × `20` Qs (normal `1,25×`) | `200` | `~5.800` (`5,8%`) | **`~23.900`** | `23,9%` | **AN TOÀN** |
| **`100` SV/ngày** · `3` lượt × `20` Qs (high change `2,0×`) | `300` | `~13.100` (`13,1%`) | **`~40.300`** | `40,3%` | **AN TOÀN** (dưới ngưỡng 70%) |
| **`300` SV/ngày (MVP)** · `2` lượt × `10` Qs (normal `1,25×`) | `600` | `~10.200` (`10,2%`) | **`~40.500`** | `40,5%` | **AN TOÀN** (dư `~59,5%` cho import câu hỏi) |
| **`300` SV/ngày (MVP)** · `2` lượt × `20` Qs (normal `1,25×`) | `600` | `~17.400` (`17,4%`) | **`~71.700`** | **`71,7%`** | **CHẠM NGƯỠNG CẢNH BÁO 70%** (nếu thêm import `500` câu `+6.223` -> `77.923` ≈ `77,9%`) |
| **`300` SV/ngày (MVP)** · `2` lượt × `20` Qs (high change `2,0×`) | `600` | `~26.400` (`26,4%`) | **`~80.700`** | **`80,7%`** | **BIÊN MỎNG** (tránh chạy import lớn trong ngày thi) |
| **`300` SV/ngày (MVP)** · `3` lượt × `20` Qs (normal `1,25×`) | `900` | `~25.800` (`25,8%`) | **`~107.400`** | **`107,4%`** | **VƯỢT TRẦN D1 FREE** -> Bắt buộc giảm còn `10–15` câu/lượt hoặc nâng lên **Workers Paid (`$5/tháng`, gồm `50M` rows written/tháng; vượt tính phí riêng)** |
| **`500` SV/ngày** · `1` lượt × `20` Qs hoặc `2` lượt × `10` Qs | `500–1.000` | `~15.000–17.000` | **`~60.000–67.500`** | `60%–67,5%` | **KHẢ THI CẬN NGƯỠNG** (chỉ khi giữ `<= 20` câu làm bài/SV/ngày) |
| **`500` SV/ngày** · `2` lượt × `20` Qs (normal `1,25×`) | `1.000` | `~29.000` (`29,0%`) | **`~119.500`** | **`119,5%`** | **KHÔNG ĐỦ TRÊN D1 FREE** -> **BẮT BUỘC NÂNG LÊN WORKERS PAID (`$5/tháng`, gồm `50M` rows written/tháng; vượt tính phí riêng)** |

> **Kết luận Vận hành Hạn mức Free Tier:**
> - **Workers Free (`100.000` req/ngày)** không phải điểm nghẽn ở cả `100`–`500` SV/ngày (mức cao nhất chỉ ~`29%`).
> - **D1 Free (`100.000` rows written/ngày)** đủ an toàn cho `100` SV/ngày mọi cấu hình và `300` SV/ngày với `10` câu/lượt (`40,5%`), nhưng chạm ngưỡng cảnh báo `71,7%` khi `300` SV làm `2` lượt × `20` câu/ngày và **vượt trần** ở `300` SV × `3` lượt × `20` câu (`107,4%`) hoặc `500` SV × `2` lượt × `20` câu (`119,5%`).
> - Với các đợt **Import `100` câu (`1.253` rows: `526` base + `727` index)** hoặc **`500` câu (`6.223` rows: `2.616` base + `3.607` index)**, giảng viên nên thực hiện **trước ngày thi chính thức** để không cộng dồn vào đỉnh ghi của sinh viên.
> - **Lưu ý gói Workers Paid (`$5/tháng`):** Khi nâng cấp, `$5/tháng` là **mức thuê bao tối thiểu hàng tháng** (đã bao gồm **`50 triệu` rows written/tháng**, **`25 tỷ` rows read/tháng** và **`5 GB` lưu trữ**); lưu lượng vượt ngưỡng tháng đó mới bị tính phí overage riêng theo biểu giá Cloudflare D1.

### 2.4. Quy trình Đo Kiểm Định lượng Trên Staging (`Gate G-16`)
Để thay thế nhãn `CALCULATED ESTIMATE — PENDING STAGING MEASUREMENT` bằng số liệu đo thật từ Cloudflare D1 engine:
1. Trước khi chạy `bun run load:test:staging` (mức `50`, `100`, `150` CCU), ghi nhận mốc **`Rows Written` hiện tại trong ngày** tại **Cloudflare Dashboard → Storage & Databases → D1 → `tdyquiz-staging` → Metrics**.
2. Thực hiện lần lượt 3 lượt đo tách biệt (hoặc ghi nhận `wrangler d1 insights tdyquiz-staging` / D1 Analytics sau mỗi lần):
   - Nhập `100` câu hỏi qua `/teacher/questions` (`3` chunks `40+40+20`) và đo chênh lệch `rows_written` thực tế (**kỳ vọng `1.253 ± 15%` rows**).
   - Chạy `LOAD_TEST_CCU=50`, `100`, `150` với `bun run load:test:staging` (theo hợp đồng chuẩn tại `docs/STAGING_DEPLOYMENT_RUNBOOK.md`), đo tổng `rows_written` phát sinh chia cho tổng số lượt làm bài hoàn tất.
3. Đối chiếu `observed_rows_written_per_attempt` với dự phóng `67` (`Q=10`) / `119` (`Q=20`). Nếu chênh lệch `> +15%` do hành vi tối ưu B-tree nội bộ của D1 hoặc tỷ lệ retry/autosave, cập nhật lại ngưỡng cảnh báo `70%` và quyết định bật **Workers Paid (`$5/tháng`, gồm `50M` rows written/tháng)** trước khi mở rộng lên `300–500` sinh viên/ngày.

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
