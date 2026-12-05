# Lộ trình Chuyển đổi sang Production & Kế hoạch Kiểm thử Hiệu năng (`PRODUCTION_ROADMAP`)

**Dự án:** TdyQuiz — Phase B.0.2 Migration Strategy, Vertical Slices & Performance Validation Plan  
**Ngày cập nhật:** `2026-12-04`  
**Kiến trúc mục tiêu:** Firebase Authentication (Spark) + Cloudflare Workers (Static Assets + Worker API) + Cloudflare D1 (22 bảng tổng cộng theo `0001` + `0002` + `0003` + `0004_question_import_chunk_idempotency.sql` trên `https://quiz.tdy.io.vn`).  
**Quy mô MVP thực tế:** 1 môn học (~10 bài × ~50 câu = ~500 câu hỏi), ~10 lớp × ~30 sinh viên = **~300 sinh viên**.  
**Trạng thái:** Phase C.0 đã vượt qua CI Run #15 (`3b8de060`); Phase C.0.1 hoàn thiện runner kiểm thử tải staging an toàn (`scripts/loadTestStaging.ts`, hỗ trợ 50/100/150 CCU, đã unit-test bằng mock fetch) và kiểm chứng D1 local; việc thực thi tải thực tế trên Staging/Remote giữ nguyên trạng thái **`PENDING`**.

---

## 1. Chiến lược Chuyển đổi Không Phá vỡ Demo MVP (Non-Disruptive Migration Strategy)

1. **Giữ nguyên 100% `MockAuthService`, `MockDataService`, `MockDemoStore` và `src/data/seed/*`:**
   - Không xóa, không làm hỏng bất kỳ tính năng hay bộ unit test nào của Demo Mode.
2. **Bảo toàn Hợp đồng Giao diện (`IAuthService` & `IDataService`):**
   - Toàn bộ các trang React trong `src/pages/*` tiếp tục chỉ gọi qua `useAppServices()` (`authService` và `dataService`), tuyệt đối không gọi trực tiếp Firebase SDK hay `fetch('/api/...')` bên trong component UI.
3. **Bổ sung Bộ Adapter Production Độc lập (`src/services/production/*`):**
   - `FirebaseAuthService` triển khai `IAuthService`: bọc Firebase Web SDK (`signInWithPopup` với `GoogleAuthProvider`), tự động lấy `idToken` và gọi `GET /api/auth/session` để phân giải trạng thái `active | pending | blocked | unregistered` từ server.
   - `ApiDataService` triển khai `IDataService`: thực hiện các lời gọi REST `/api/*` kèm header `Authorization: Bearer <firebase_id_token>`.
4. **Chuyển đổi Linh hoạt qua Cấu hình tại `src/services/serviceFactory.ts`:**
   - `VITE_APP_MODE=demo` (mặc định khi phát triển local và chạy unit test): khởi tạo `MockAuthService` + `MockDataService`, hiển thị `DemoModeBanner`.
   - `VITE_APP_MODE=production` (khi build bản Production cho `quiz.tdy.io.vn`): khởi tạo `FirebaseAuthService` + `ApiDataService`, ẩn `DemoModeBanner`.
5. **Tách biệt Hoàn toàn Dữ liệu Seed Production và Dữ liệu Demo:**
   - Bộ seed Demo (`sv01@example.test`, `teacher@example.test`) chỉ dùng cho `MockDemoStore` và môi trường kiểm thử.
   - Môi trường Production D1 khởi tạo bằng schema sạch (20 bảng tổng cộng = 19 bảng nghiệp vụ + 1 bảng `system_settings`), tài khoản Owner thực tế (`INITIAL_OWNER_EMAIL` qua cơ chế One-Time Bootstrap không race condition), danh sách ~10 lớp thật và bộ ~500 câu hỏi của môn học.

---

## 2. Lộ trình 10 Lát cắt Dọc (Vertical Slices)

### Giai đoạn B.1 — Production MVP Cốt lõi (Slices 1 → 8)

#### Slice 1: Firebase Authentication (11-Field / 10-Check JWT Verification) + Race-Free One-Time Owner Bootstrap (`/api/auth/*`)
- **Mục tiêu:** Đăng nhập Google thật qua Firebase Auth, xác minh RS256 JWT bằng Google JWKS trên Cloudflare Worker với đầy đủ **11 fields/parameters** (**2 JOSE header parameters**: `alg`, `kid`; **8 top-level JWT payload claims**: `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified`; và **1 nested field**: `firebase.sign_in_provider`) qua 10 validation checks; khởi tạo bảng `system_settings` (kèm SQLite triggers bảo vệ bất biến bootstrap), `app_users`, `user_identities`, `audit_logs` (kèm SQLite triggers append-only); và thực thi **One-Time Owner Bootstrap không race condition** cho `INITIAL_OWNER_EMAIL` (chạy `UPDATE app_users` có điều kiện trước, chỉ chèn `system_settings.key = 'owner_bootstrapped'` và `audit_logs` khi `changes() = 1`).
- **Tiến độ triển khai (Cập nhật Slice 1A & Phase B.1.1 — `2026-12-04`):**
  - **Đã hoàn thành ở Slice 1A & Phase B.1.1 (Backend Auth Foundation, Runtime Security Hardening & Local D1 Verification):**
    - `worker/auth/firebaseTokenVerifier.ts` (xác minh chữ ký RS256 và đủ 11 fields/parameters qua 10 checks bằng `jose`, JWKS cache tôn trọng đúng `Cache-Control: max-age` từ `0s` đến `6h` không áp sàn `60s`, single-flight deduplication, làm mới ngay lần xoay khóa `kid` đầu tiên không gây false `401` kèm bảo vệ cooldown `30s`).
    - `migrations/0001_auth_core.sql` (4 bảng core: `system_settings`, `app_users`, `user_identities`, `audit_logs` + 5 SQLite triggers bảo vệ bất biến bootstrap và append-only audit logs).
    - `worker/auth/d1AccountStateReader.ts` (**chỉ đọc 100% — `SELECT` only**, ưu tiên `firebase_uid`, phân giải `app_users` đã pre-provision mà không ghi vào DB trong `GET /api/auth/session`, kiểm tra `min_valid_auth_time` trả `401` qua `StaleAuthTimeError`, fail-closed khi xung đột email/UID).
    - `worker/auth/ownerBootstrap.ts` (kiểm tra toàn vẹn định danh `user_identities`, chuỗi 3 câu lệnh `db.batch()` nguyên tử có `EXISTS (SELECT 1 FROM user_identities ...)` trong Statement 1) + đăng ký 2 route tách biệt `GET /api/auth/session` (read-only) và `POST /api/auth/bootstrap-owner` (write-intent) trong `worker/index.ts`.
    - Đã vượt qua toàn bộ unit tests và **17 bài kiểm thử tích hợp trên Cloudflare D1 local** (`H1-01` → `H1-17` trong `tests/unit/d1AuthIntegration.test.ts`).
  - **Còn chờ ở Slice 1B (Frontend Integration & Production Provisioning — `PENDING`):**
    - Người dùng phê duyệt `ADR-001` (`ARCH-01`, `DEC-01` → `DEC-06`) và cung cấp biến môi trường runtime `FIREBASE_PROJECT_ID`, `INITIAL_OWNER_EMAIL` cùng cấu hình Firebase Web App công khai.
    - Tích hợp `FirebaseAuthService` ở frontend (`src/services/production/*`) và kiểm thử trên môi trường Cloudflare D1 remote / Firebase project thật.
- **Kiểm thử nghiệm thu bắt buộc ở Phase B.1 (Đã PASS trên Local D1 ở Slice 1A; chờ chạy trên Remote Staging khi có cấu hình):**
  - **JWT Validator Tests (PASS — `tests/unit/firebaseTokenVerifier.test.ts`):** Token giả, hết hạn, thiếu/sai `auth_time`, sai `aud`/`iss`, sai `kid`/`alg`, `firebase.sign_in_provider !== 'google.com'`, thiếu/sai `email` hoặc `email_verified = false` bị chặn với `401 Unauthorized`.
  - **Owner Bootstrap Test 1 (First Valid Bootstrap — PASS trên Local D1):** Email khớp `INITIAL_OWNER_EMAIL` nhận đúng role `owner` trong lần đầu tiên, ghi `system_settings('owner_bootstrapped')` và `audit_logs('OWNER_BOOTSTRAPPED')` (`changes = 1` trên cả 3 bảng).
  - **Owner Bootstrap Test 2 (Concurrent Requests A & B — PASS trên Local D1):** Hai request bootstrap đồng thời chỉ tạo đúng 1 Owner, 1 marker `'owner_bootstrapped'` và 1 dòng `audit_logs('OWNER_BOOTSTRAPPED')`; request thứ hai thực thi no-op sạch (`0` dòng thay đổi) mà không gây lỗi 500.
  - **Owner Bootstrap Test 3 (Zero-Row Update / Blocked or Invalid Target Account — PASS trên Local D1):** Khi bản ghi `app_users` mục tiêu không tồn tại hoặc đang ở trạng thái `account_status = 'blocked'`, Statement 1 cập nhật `0` dòng; tuyệt đối không tự mở khóa tài khoản `blocked`, không tạo marker `'owner_bootstrapped'` mồ côi và không ghi audit log giả.
  - **Owner Bootstrap Test 4 (Existing Owner Guard — PASS trên Local D1):** Khi trong `app_users` đã có một Owner khác, bootstrap không nâng quyền thêm Owner thứ hai và không ghi đè marker.
  - **Owner Bootstrap Test 5 (No Re-Bootstrap After Demotion/Revocation & Trigger Protection — PASS trên Local D1):** Sau khi marker `'owner_bootstrapped'` đã tồn tại, nếu quyền Owner của tài khoản ban đầu bị thu hồi/hạ quyền trong DB, đăng nhập lại bằng `INITIAL_OWNER_EMAIL` **không bao giờ tự động cấp lại quyền Owner**; thử chèn sai hoặc xóa/sửa marker `'owner_bootstrapped'` trực tiếp bị SQLite triggers trên `system_settings` chặn với `RAISE(ABORT, ...)`.
  - **Audit Log Append-Only Test (PASS trên Local D1):** Thử chạy lệnh `UPDATE` hoặc `DELETE` trên `audit_logs` bị SQLite trigger chặn ngay lập tức.

#### Slice 2: Accept List + Class Membership (~10 lớp × ~30 SV) & Access Requests (`/api/classes`, `/api/teacher/allowlist`, `/api/access-requests`)
- **Mục tiêu:** Đưa toàn bộ luồng quản lý ~10 lớp học, thêm đơn lẻ / Bulk Add email vào `email_allowlist`, tự động ánh xạ sang `class_memberships` khi sinh viên đăng nhập, gửi yêu cầu truy cập và Giảng viên duyệt/từ chối/khóa tài khoản lên Cloudflare D1.
- **Phụ thuộc:** Slice 1.
- **Kiểm thử nghiệm thu:**
  - Sinh viên trong `email_allowlist` đăng nhập lần đầu tự động chuyển sang `active` và vào đúng lớp.
  - Tài khoản bị chuyển sang `blocked` bị thu hồi quyền ngay lập tức trên request tiếp theo (độ trễ 0 giây dù Firebase ID Token vẫn còn hạn 1 giờ).

#### Slice 3: Course (1 Môn) / Chapter / Lesson / Topic (~10 Bài) Catalog (`/api/catalog`, `/api/topics`)
- **Mục tiêu:** Phục vụ danh mục học tập của môn học từ D1 có kiểm tra quyền theo lớp (`class_memberships` ⋈ `course_classes`) và thống kê số lượng câu hỏi `published` theo độ khó của từng bài.
- **Phụ thuộc:** Slice 2.

#### Slice 4: Teacher Question Bank Management — CRUD & CSV/JSON Import (~500 câu) (`/api/teacher/questions`)
- **Mục tiêu (`DEC-04`):** Cung cấp API và màn hình cho Giảng viên/Owner tạo, chỉnh sửa, lưu trữ (`archived`) và **nhập hàng loạt qua định dạng CSV / JSON** cho ~500 câu hỏi trắc nghiệm (~50 câu/bài) vào bảng `questions` & `question_options` kèm đánh số `version`. *(Định dạng `.xlsx` để ở Phase B.2 trừ khi có yêu cầu nghiệp vụ bắt buộc).*
- **Phụ thuộc:** Slice 3.
- **Kiểm thử nghiệm thu:** Sinh viên gọi `/api/teacher/questions` bị chặn `403 Forbidden`; import CSV/JSON 50 câu/bài thông qua `db.batch()` hoàn tất trong 1 invocation mà không vượt giới hạn 50 queries/invocation của D1 Free.

#### Slice 5: Server-Side Attempt Creation + Sanitized Student Payload (`POST /api/attempts/start`, `GET /api/attempts/:id`)
- **Mục tiêu:** Sinh đề luyện tập phía server từ ~50 câu của bài bằng thuật toán `allocateQuestionsByDifficulty` (30/50/20), kiểm tra thiếu câu hỏi (`InsufficientQuestionsError`), cố định thứ tự câu hỏi và thứ tự phương án vào `attempts` & `attempt_items` trong một `db.batch()`, và chỉ trả về `StudentQuestionPayload`.
- **Phụ thuộc:** Slice 3, Slice 4.

#### Slice 6: Monotonic Autosave + Flag + Reload Resume (`PUT /api/attempts/:id/responses`, `POST /api/attempts/:id/flag`)
- **Mục tiêu:** Kết nối `AutosaveCoordinator` ở client với câu lệnh `INSERT ... ON CONFLICT DO UPDATE WHERE excluded.revision > attempt_responses.revision` trên D1; hỗ trợ đánh dấu câu hỏi và khôi phục hoàn chỉnh sau khi F5 hoặc đổi thiết bị.
- **Phụ thuộc:** Slice 5.

#### Slice 7: Idempotent Server-Side Submit & Grading (`POST /api/attempts/:id/submit`)
- **Mục tiêu:** Chấm điểm hoàn toàn trên Cloudflare Worker dựa trên `questions.correct_option_id` trong D1; áp dụng công thức chính xác `incorrect = total - correct - unanswered` và `100 * correct >= threshold * total`; chốt snapshot vào `attempt_results` và khóa `attempts.status = 'submitted'`.
- **Phụ thuộc:** Slice 6.

#### Slice 8: Result Review, Isolated Student History & Backup Automation (`GET /api/attempts/:id/result`, `GET /api/attempts/history`)
- **Mục tiêu:** Hiển thị kết quả chi tiết kèm giải thích tiếng Việt từ snapshot `attempt_results.graded_items_json` (chỉ tốn 1 D1 Row Read), lịch sử làm bài cô lập chặt theo `verifiedUser.id`, và thiết lập script sao lưu định kỳ `wrangler d1 export` + diễn tập khôi phục (Restore Drill).
- **Phụ thuộc:** Slice 7.

---

### Giai đoạn B.2 — Mở rộng Kiểm tra Tập trung, Import `.xlsx` & Vận hành (Slices 9 → 10)

#### Slice 9: Exam Mode (`exam_sessions`) & Tùy chọn Import `.xlsx`
- **Mục tiêu:** Hỗ trợ đề kiểm tra theo lịch mở/đóng (`opens_at`, `closes_at`), giới hạn thời gian làm bài (`duration_minutes` + `expires_at`), giới hạn số lượt làm (`max_attempts`), chính sách công bố đáp án (`after_close`), và bổ sung tiện ích đọc trực tiếp file `.xlsx` nếu giảng viên yêu cầu.
- **Phụ thuộc:** Slice 8 + Kết quả kiểm thử hiệu năng ở Mục 3 đạt ngưỡng an toàn.

#### Slice 10: Audit Trail UI & Operational Monitoring (`/api/owner/audit-logs`)
- **Mục tiêu:** Màn hình tra cứu `audit_logs` dành cho Owner, công cụ xuất sao lưu dữ liệu lớp học/kết quả ra CSV/JSON và theo dõi ngưỡng sử dụng quota D1 hàng ngày.
- **Phụ thuộc:** Slice 2, Slice 8.

---

## 3. Kế hoạch Kiểm thử Hiệu năng & Chịu tải Đồng thời (`Performance Validation Plan`)

> **Phân loại & Nguyên tắc trung thực kỹ thuật:**
> - **`bun run load:test:local` (`scripts/loadTestHarness.ts`):** Là bài **kiểm thử khói đồng thời cục bộ trên Miniflare + D1 local** (mặc định 15 SV chạy các pha P1 Start / P2 Autosave / P3 Submit đồng thời trong-process) nhằm xác minh tính đúng đắn dữ liệu (không trùng result, không sai lệch snapshot). Kết quả local **không đại diện cho sức chịu tải mạng/Cloudflare edge thực tế**.
> - **`bun run load:test:staging` (`scripts/loadTestStaging.ts`):** Harness kiểm thử tải cho **môi trường Staging thực tế**, bị khóa an toàn mặc định (yêu cầu `LOAD_TEST_TARGET=staging` và `LOAD_TEST_BASE_URL` thuộc danh sách staging allowlist rõ ràng, không chạy lên production, không lưu token trong Git).
> - Do đó, toàn bộ bảng số liệu **50 / 100 / 150 CCU** dưới đây vẫn giữ trạng thái **`PENDING`** cho tới khi người dùng chạy kiểm thử trên môi trường Staging Worker + D1 remote thực tế.

### 3.1. Bối cảnh Quy mô Kiểm thử
- Tổng quy mô: **~10 lớp × ~30 sinh viên = ~300 sinh viên**, **1 môn học (~10 bài × ~50 câu = ~500 câu)**.
- Các mốc đồng thời cần kiểm chứng:
   - **Mốc 1 — `50 Concurrent Users (50 CCU)`:** Tương ứng ~1,5–2 lớp cùng làm bài trắc nghiệm tại cùng một thời điểm.
   - **Mốc 2 — `100 Concurrent Users (100 CCU)`:** Tương ứng ~3–4 lớp cùng làm bài đồng thời.
   - **Mốc 3 — `150 Concurrent Users (150 CCU)`:** Tương ứng ~5 lớp (một nửa tổng số sinh viên toàn khóa) cùng ôn tập/kiểm tra đồng thời.

### 3.2. Ba Kịch bản Kiểm thử Đồng thời Bắt buộc (Workload Scenarios)

1. **Kịch bản P1 — Khởi tạo Đề Đồng thời (`Concurrent Start Attempt Burst`):**
   - `N` sinh viên (`N ∈ {50, 100, 150}`) cùng gửi `POST /api/attempts/start` cho 1 bài học (rút ngẫu nhiên 10 câu từ 50 câu theo tỷ lệ 3/5/2 và ghi `attempts` + `attempt_items` qua `db.batch`) trong cửa sổ thời gian **5–10 giây**.
2. **Kịch bản P2 — Autosave Đồng thời Liên tục (`Sustained Concurrent Autosave`):**
   - `N` sinh viên đang làm bài cùng chọn đáp án với tần suất thực tế (mỗi sinh viên chọn 1 câu sau mỗi **8–15 giây**, có debounce `2000ms` ở client), tạo luồng `PUT /api/attempts/:id/responses` liên tục trong **5 phút** kèm các đợt burst khi nhiều sinh viên chuyển câu cùng lúc.
3. **Kịch bản P3 — Nộp bài & Chấm điểm Đồng thời (`Concurrent Submit Burst`):**
   - `N` sinh viên cùng bấm `POST /api/attempts/:id/submit` trong cửa sổ thời gian **5–10 giây** (kịch bản khắc nghiệt nhất thường gặp khi hết giờ làm bài trên lớp).

### 3.3. Bộ Chỉ số Đo đạc Bắt buộc (Mandatory Metrics Table)

Bảng dưới đây là mẫu thu thập số liệu bắt buộc khi chạy công cụ kiểm thử tải (`k6` hoặc script Node/Bun benchmark) trên môi trường Staging Worker + D1 trong Phase B.1. **Hiện tại tất cả ô kết quả được đánh dấu `PENDING (Chưa chạy)`:**

| Kịch bản | Mốc tải (CCU) | Tổng Worker Requests | D1 `rows_read` | D1 `rows_written` | Queries / Invocation (Max <= 50) | Độ trễ `p50` (ms) | Độ trễ `p95` (ms) | Độ trễ `p99` (ms) | Tỷ lệ lỗi `Error Rate` (%) | Số lỗi `D1 Overloaded / Queue Timeout` | Trạng thái đo thực tế |
|---|---|---|---|---|---|---|---|---|---|---|---|
| **P1: Start Attempt Burst** | 50 CCU | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | **Chưa chạy (Phase B.1)** |
| **P1: Start Attempt Burst** | 100 CCU | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | **Chưa chạy (Phase B.1)** |
| **P1: Start Attempt Burst** | 150 CCU | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | **Chưa chạy (Phase B.1)** |
| **P2: Concurrent Autosave** | 50 CCU | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | **Chưa chạy (Phase B.1)** |
| **P2: Concurrent Autosave** | 100 CCU | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | **Chưa chạy (Phase B.1)** |
| **P2: Concurrent Autosave** | 150 CCU | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | **Chưa chạy (Phase B.1)** |
| **P3: Submit Attempt Burst** | 50 CCU | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | **Chưa chạy (Phase B.1)** |
| **P3: Submit Attempt Burst** | 100 CCU | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | **Chưa chạy (Phase B.1)** |
| **P3: Submit Attempt Burst** | 150 CCU | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | *PENDING* | **Chưa chạy (Phase B.1)** |

### 3.4. Ngưỡng Chấp nhận (Pass/Fail Thresholds) & Phương án Xử lý nếu Nghẽn ở 100–150 CCU
- **Tiêu chí Đạt (Pass Criteria):**
  - `Error Rate` = **0%** (hoặc 100% lỗi tạm thời được `AutosaveCoordinator` ở client tự động retry thành công với backoff mà không mất bất kỳ câu trả lời nào).
  - Số lỗi `D1 Overloaded` không hồi phục = **0**.
  - Số queries trên mỗi Worker invocation <= **10 queries** (an toàn tuyệt đối dưới trần **50 queries/invocation** của gói Free).
  - Độ trễ `p95` cho `saveResponse` <= **400 ms**; độ trễ `p95` cho `startAttempt` và `submitAttempt` <= **1.200 ms**.
- **Biện pháp tối ưu nếu phát hiện nghẽn hàng đợi D1 ở mốc 150 CCU:**
  1. Gộp danh sách `question_ids_json` và `option_orders_json` ngay trên dòng `attempts` để `startAttempt` chỉ cần **1 câu lệnh `INSERT` duy nhất** thay vì chèn 10 dòng `attempt_items`.
  2. Điều chỉnh thời gian debounce autosave (hiện đã đặt mặc định `2000ms`) kèm exponential backoff jitter khi nhận HTTP `429 / 503`.
  3. Cache danh mục môn học/bài học và bộ 50 câu hỏi nội bộ của từng bài trong bộ nhớ Worker / Cloudflare Cache API (TTL 60–300 giây) để thao tác `startAttempt` và `submitAttempt` **không phải đọc bảng `questions` từ D1**, giảm >80% tải đọc trên D1 trong giờ cao điểm.

---

## 4. Chiến lược Kiểm thử Chức năng & Tiêu chí Phát hành Production (Release Gate)

### 4.1. Ba Tầng Kiểm thử Bắt buộc
1. **Unit Tests (`tests/unit/*.test.ts`):** Kiểm thử toàn bộ pure functions (`email`, `quiz`, `scoring`, `autosave`, 11-field / 10-check JWT validator) không phụ thuộc mạng.
2. **Worker API & D1 Integration Tests:** Chạy kiểm thử tích hợp trên SQLite/D1 local cho toàn bộ **22 bảng + 7 triggers** (`0001`–`0004`), ràng buộc khóa ngoại, partial unique index, 5 kịch bản tích hợp của race-free one-time owner bootstrap (`system_settings`), append-only `audit_logs` triggers, monotonic revision upsert, idempotent submit, SQL import lease fencing và chống IDOR.
3. **End-to-End Browser Verification (Playwright) & Load Test (50/100/150 CCU):** Kiểm thử toàn bộ kịch bản **Test A → Test G** trên giao diện thật, kiểm tra Restore Drill từ file backup `.sql`, và ghi nhận số liệu thực tế vào bảng Mục 3.3.

### 4.2. Checklist Nghiệm thu Trước khi Mở Domain `https://quiz.tdy.io.vn` (Release Gate)
- [ ] `bun run lint`, `bun run test`, `bun run build` đạt 100% trên CI.
- [ ] Demo Mode (`VITE_APP_MODE=demo`) vẫn hoạt động độc lập, không bị ảnh hưởng bởi mã nguồn Production.
- [ ] Xác minh Firebase ID Token kiểm tra đủ **11 fields/parameters** (**2 JOSE header parameters**: `alg`, `kid`; **8 top-level JWT payload claims**: `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified`; và **1 nested field**: `firebase.sign_in_provider`) qua 10 validation checks.
- [ ] One-Time Owner Bootstrap không race condition: chạy `UPDATE app_users` có điều kiện trước, chỉ chèn `system_settings('owner_bootstrapped')` và `audit_logs('OWNER_BOOTSTRAPPED')` khi `changes() = 1` (kèm trigger bảo vệ trên `system_settings`), vượt qua đủ 5 bài kiểm thử tích hợp ở Slice 1.
- [ ] Bảng `audit_logs` thực thi nghiêm ngặt append-only ở cả API lẫn SQLite Trigger.
- [ ] Kiểm tra bảo mật Network payload: `POST /api/attempts/start` và `GET /api/attempts/:id` tuyệt đối không chứa `correctOptionId` hay `explanation`.
- [ ] Kiểm tra D1 `EXPLAIN QUERY PLAN` cho mọi truy vấn: 100% sử dụng Index, số queries/invocation << 50.
- [ ] Hoàn thành diễn tập `wrangler d1 export` và Restore Drill trên môi trường staging.
- [ ] Hoàn thành chạy Load Test ở 3 mốc 50 / 100 / 150 CCU và điền kết quả đo thực tế vào báo cáo nghiệm thu.
