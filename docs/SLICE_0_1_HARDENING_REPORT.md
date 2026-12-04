# Báo cáo Hardening Slice 0 & Chuẩn hóa Contract Slice 1 (`SLICE_0_1_HARDENING_REPORT`)

**Dự án:** TdyQuiz (`quiz.tdy.io.vn`)  
**Ngày lập báo cáo IDE ban đầu:** `2026-12-04` (trước khi push commit `09c8252b10cfd8b83dd70a44b93a5483eff8dba9`)  
**Cập nhật hậu kiểm sau khi push & chạy CI:** Commit `09c8252b10cfd8b83dd70a44b93a5483eff8dba9` đã được push lên `main` và hoàn tất **GitHub Actions Run #8** (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47327799211`) với kết quả **PASS** trên cả `ubuntu-latest` và `windows-latest`.  
**Trạng thái Checkpoint:** Hoàn tất vòng Hardening Slice 0 & Contract Auth Session Slice 1 (đã nghiệm thu CI đa nền tảng ở Run #8 trước khi bước sang Slice 1A).

---

## 1. Repository Baseline

- **Nhánh tham chiếu:** `main` (từ nền tảng Slice 0 `5b87adc32dc5801603b5bf4015fdbded7e4a8f3c` và vòng chuẩn bị Slice 1 trước đó).
- **Trạng thái workspace thực thi:** Thư mục `/app/applet` là snapshot mã nguồn (không có `.git` trong sandbox); toàn bộ thay đổi được thực hiện trực tiếp trên workspace mà không `git init`, `commit`, `push` hay `deploy`.
- **Trạng thái kiến trúc & phạm vi được bảo toàn:**
  - `src/*` (bao gồm `src/services/serviceFactory.ts`, `MockAuthService`, `MockDataService`, `MockDemoStore`) giữ nguyên 100%, không bật `VITE_APP_MODE=production`.
  - `worker/index.ts` và `wrangler.jsonc` giữ nguyên; route `/api/auth/session` **chưa đăng ký** vào `worker/index.ts`.
  - Chưa cài Firebase SDK, chưa tạo D1 adapter hoặc SQL migration, chưa triển khai Owner Bootstrap thực tế.
  - Trạng thái `ADR-001-PRODUCTION-STACK` vẫn giữ là **Proposed**.

---

## 2. Files Changed

| Tệp | Hành động | Vai trò trong vòng Hardening |
|---|---|---|
| `tests/smoke/workerProcess.ts` | **Thêm mới** | Tách logic thuần cho `resolveLocalWranglerBin`, `quoteWindowsCmdArg`, `buildWindowsCmdLine`, `buildWranglerSpawnSpec`, `killProcessTree`, `isProcessOrGroupAlive` và `stopProcessTree` để tái sử dụng và unit-test được. |
| `tests/smoke/workerSmoke.ts` | **Cập nhật** | Sử dụng `workerProcess.ts`, giữ `cleanup` idempotent bằng shared promise trong `finally` và signal handler, và **assert bắt buộc** `cleanupStatus.stopped && cleanupStatus.verified` (không chỉ log). |
| `tests/unit/workerSmokeProcess.test.ts` | **Thêm mới** | Unit test cho phân giải binary cục bộ, quoting `cmd.exe` với đường dẫn có dấu cách, từ chối ký tự nguy hiểm, và kiểm chứng dọn dẹp process tree (gồm tiến trình con thực trên POSIX + mô phỏng lỗi `taskkill` trên Windows). |
| `worker/authSession.ts` | **Cập nhật** | Chuẩn hóa email bằng `normalizeEmail` trước khi gọi `AccountStateReader.findByIdentity(NormalizedTokenIdentity)`, siết contract HTTP chỉ nhận `GET` (`405` + `Allow: GET`), bổ sung `TokenVerifierInfrastructureError`, và kiểm tra tính nhất quán bản ghi `AccountStateRecord`. |
| `tests/unit/authSession.test.ts` | **Cập nhật** | Sửa fixture nhất quán theo từng người dùng (`sv01`, `sv03`, `sv04`, `new.student`), bổ sung test email viết hoa/khoảng trắng, ưu tiên `firebaseUid`, bỏ qua email client gửi, mapping sai/không nhất quán, phân biệt `401` vs `500`, và kiểm tra `HEAD`/`POST` trả `405` + `Allow: GET`. |
| `.github/workflows/ci.yml` | **Cập nhật** | Mở rộng CI sang matrix 2 hệ điều hành (`ubuntu-latest`, `windows-latest`) với `actions/setup-node@v4` (Node 22) và `oven-sh/setup-bun@v2`, chạy đầy đủ `lint`, `test`, `build`, `smoke:worker`. |
| `docs/PRODUCTION_SECURITY_MODEL.md` | **Cập nhật nhẹ** | Đồng bộ contract `TokenVerifier` (`InvalidTokenError` → `401` vs lỗi hạ tầng Firebase/JWKS → `500`) và chốt `/api/auth/session` chỉ chấp nhận `GET` (`Allow: GET` khi `405`). |
| `docs/SLICE_0_1_HARDENING_REPORT.md` | **Thêm mới** | Báo cáo nghiệm thu vòng hardening hiện tại. |

---

## 3. Windows Spawn Fix

- **Vấn đề trước đó:** Trên Windows (`process.platform === 'win32'`), `resolveLocalWranglerBin()` chọn `node_modules\.bin\wrangler.cmd` nhưng gọi `spawn(wranglerBin, ...)` trực tiếp. Theo đặc tả `node:child_process` trên Node.js hiện đại (bản vá `EINVAL` cho `.cmd`/`.bat`), các tệp batch không thể spawn trực tiếp nếu không qua `cmd.exe`.
- **Giải pháp đã triển khai (`tests/smoke/workerProcess.ts`):**
  1. **`resolveLocalWranglerBin()`:** Trên Windows ưu tiên kiểm tra theo thứ tự cục bộ (không tải từ mạng):
     - `node_modules\.bin\wrangler.cmd` (`kind: 'win32-cmd'`)
     - `node_modules\.bin\wrangler.exe` (`kind: 'win32-exe'`, shim của Bun trên Windows nếu không tạo `.cmd`)
     - `node_modules\wrangler\bin\wrangler.js` (`kind: 'win32-js'`, fallback chạy qua `process.execPath`)
     - Trên POSIX giữ nguyên `node_modules/.bin/wrangler`.
  2. **Không dùng `shell: true` tùy tiện:** Tất cả biến thể `buildWranglerSpawnSpec()` luôn đặt `shell: false`.
  3. **Gọi `cmd.exe` an toàn với `windowsVerbatimArguments: true` cho `.cmd`:**
     - Gọi `env.ComSpec || 'cmd.exe'` với đối số `['/d', '/s', '/c', wrappedCmdLine]` và `windowsHide: true`, `windowsVerbatimArguments: true`.
     - `quoteWindowsCmdArg()` và `buildWindowsCmdLine()` từ chối mọi ký tự điều khiển/mở rộng biến môi trường nguy hiểm (`\0`, `\r`, `\n`, `"`, `%`, `!`), tự động bọc `"..."` cho đường dẫn hoặc đối số chứa dấu cách và metacharacter (`& | < > ( ) ^ ; ,`), sau đó bọc lớp ngoặc kép ngoài cùng `"..."` để cờ `/s` của `cmd.exe` bóc đúng cặp ngoặc ngoài cùng và giữ nguyên ngoặc kép cho đường dẫn repository có dấu cách (ví dụ `C:\Users\Giang Vien\TdyQuiz Workspace (MVP)\repo\node_modules\.bin\wrangler.cmd`).
  4. **Không có dữ liệu do người dùng kiểm soát trong command string:** `port` được kiểm tra chặt là số nguyên `1..65535` lấy từ `getFreePort()`, các cờ `wrangler dev` là hằng số cố định, và `SMOKE_BASE_URL` không bao giờ đi vào `spawn()`.

---

## 4. Process Cleanup Design

- **POSIX (`ubuntu-latest` / Linux):**
  - Spawn với `detached: true` để Wrangler làm process group leader (`pgid = proc.pid`).
  - `stopProcessTree()` gửi `SIGTERM` tới toàn bộ nhóm tiến trình `-pid`, chờ `graceTimeoutMs` (2.500ms), nâng cấp `SIGKILL` tới `-pid` nếu chưa thoát, sau đó tiếp tục poll `isProcessOrGroupAlive(-pid)` (`process.kill(-pid, 0)`) tối đa 1.500ms tới khi nhận `ESRCH`.
  - Chỉ trả `stopped: true, verified: true` khi đồng thời thỏa: tiến trình cha có `exitCode !== null || signalCode !== null`, `isProcessOrGroupAlive(pid) === false`, và `isProcessOrGroupAlive(-pid) === false`.
  - **Giới hạn đã xác định:** Nếu có tiến trình cháu tự gọi `setsid()` tách sang process group khác, `-pgid` sẽ không quản lý được tiến trình đã tách session; trong kiến trúc chuẩn của `wrangler dev`, tiến trình con `workerd` kế thừa cùng process group.

- **Windows (`windows-latest`):**
  - Không dùng `proc.kill()` đơn lẻ vì chỉ dừng `cmd.exe` và có thể bỏ sót `node.exe` (`wrangler`) hoặc `workerd.exe`.
  - `stopProcessTree()` gọi trực tiếp `taskkill.exe /PID <pid> /T /F` (`shell: false`, `windowsHide: true`, timeout 5.000ms) để kết thúc toàn bộ cây tiến trình từ `cmd.exe` → `wrangler` → `workerd.exe`.
  - Kiểm tra kết quả xác minh:
    1. Mã thoát của `taskkill` phải là `0` (đã diệt cây) hoặc `128` (tiến trình không còn tồn tại).
    2. Chờ sự kiện `exit` của tiến trình cha và kiểm tra `isProcessOrGroupAlive(pid) === false` (`ESRCH`).
    3. Nếu `taskkill` lỗi hoặc timeout (ví dụ mã khác `0`/`128`), fallback gửi `proc.kill('SIGKILL')` nhưng **trả về `stopped: false, verified: false`** kèm thông tin chẩn đoán nếu chưa xác minh được cây tiến trình đã dừng.
  - **Giới hạn đã xác định:** `taskkill /T` diệt các tiến trình con hiện còn liên kết cha-con trong cây của `pid`; nếu một tiến trình trung gian chết trước lúc `taskkill` chạy làm `workerd.exe` bị reparent thì `taskkill /PID <pid> /T` sẽ không thấy tiến trình con mồ côi đó (trong thực tế chạy `cmd.exe /c` → `wrangler` → `workerd.exe`, `cmd.exe` và `wrangler` giữ nguyên quan hệ cha-con trong suốt vòng đời `wrangler dev`).

- **Xử lý lỗi & Signal:**
  - `cleanup()` dùng chung một `cleanupPromise` (idempotent), **không bao giờ trả `{ stopped: true }` giả** khi tiến trình chưa được kiểm chứng đã dừng.
  - Bắt trọn 4 kịch bản: lỗi `spawn` (`proc.once('error')`), startup timeout (`waitForHealth`), smoke assertion thất bại (giữ `primaryError` và chạy cleanup trong `finally`), và `SIGINT`/`SIGTERM` (chờ `cleanup()` hoàn tất và thoát lỗi `1` nếu cleanup thất bại).
  - Smoke test **assert bắt buộc** `cleanupStatus.stopped && cleanupStatus.verified === true` trước khi in kết quả PASS, đồng thời kiểm tra lại `finalCleanup` trong `finally`.

---

## 5. Cross-Platform Test Results

- **Phân biệt rõ tiến trình thời gian (Chronological Audit Trail):**
  1. **Tại thời điểm lập báo cáo IDE ban đầu (trước khi push):** Bộ kiểm thử (`lint`, `test` 37/37, `build`, `smoke:worker`) chỉ mới được thực thi trực tiếp trên môi trường Linux sandbox; tại thời điểm đó Windows native smoke test chưa được chạy trong sandbox.
  2. **Tại thời điểm push commit:** Người dùng review và push commit `09c8252b10cfd8b83dd70a44b93a5483eff8dba9` lên nhánh `main` của repository `https://github.com/rinaheart/tdyquiz-demo`.
  3. **Tại thời điểm GitHub Actions Run #8 hoàn tất (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47327799211`):** Cả hai runner trong matrix đều đã thực thi thực tế và đạt **PASS 100%**:
     - **`ubuntu-latest`:** **PASS** (`TypeScript check`: PASS, `Run unit tests`: **37/37 PASS**, `Production build`: PASS, `Worker local smoke test`: PASS kèm xác minh POSIX process-group cleanup).
     - **`windows-latest`:** **PASS** (`TypeScript check`: PASS, `Run unit tests`: **37/37 PASS**, `Production build`: PASS, `Worker local smoke test`: PASS kèm xác minh khởi chạy `wrangler.cmd` qua `cmd.exe /d /s /c` và dọn dẹp cây tiến trình Windows bằng `taskkill.exe /PID <pid> /T /F`).
- **Đánh giá tương thích Wrangler/Miniflare trên Windows (đã được xác nhận thực nghiệm ở Run #8):**
  - `wrangler@4.171.0` (`miniflare@5.20261201.0-beta` + `workerd@1.20261201.1` / `@cloudflare/workerd-windows-64`) vận hành ổn định trên `windows-latest`, phục vụ đúng cả `/api/health`, `/api/*` 404 JSON ở chế độ `Sec-Fetch-Mode: navigate`, SPA fallback `/login` và tài nguyên tĩnh JS/CSS, đồng thời thu hồi sạch tiến trình sau khi kết thúc smoke test.

---

## 6. Email Normalization Contract

- **Hợp đồng mới giữa Handler và `AccountStateReader` (`worker/authSession.ts`):**
  1. Handler trích xuất `token` chỉ từ `Authorization: Bearer ...`; hoàn toàn **không đọc và không tin** email từ query string, body hoặc custom header phía client.
  2. Sau khi `tokenVerifier.verifyIdToken(token)` trả `VerifiedTokenIdentity`, handler gọi `normalizeVerifiedIdentity()` sử dụng hàm dùng chung `normalizeEmail` & `isValidEmail` từ `src/utils/email.ts`:
     - Cắt khoảng trắng và lowercase (`trim().toLowerCase()`) tạo `normalizedEmail`.
     - Kiểm tra `firebaseUid` khác rỗng (`1..128` ký tự), `emailVerified === true`, `isValidEmail(normalizedEmail) === true`, `authTime > 0`.
     - Nếu không đạt → trả `401 Unauthorized` ngay, không gọi `AccountStateReader`.
  3. Truyền `NormalizedTokenIdentity` (`{ firebaseUid, normalizedEmail, emailVerified: true, authTime }`) vào `accountStateReader.findByIdentity(identity)`.
- **Rà soát Test Fixtures (`sv01` vs `sv03/sv04`) & Quan hệ `firebase_uid` ↔ `app_users`:**
  - **Phát hiện trước đây:** Trong bản `tests/unit/authSession.test.ts` cũ, 1 fixture token (`uid: 'firebase-uid-123'`, `email: 'sv01@example.test'`) được tái sử dụng cho cả 4 nhánh nhưng nhánh `pending` và `blocked` lại trả hồ sơ `usr-sv03` (`sv03@example.test`) và `usr-sv04` (`sv04@example.test`). Đây là **dữ liệu test không nhất quán do tái sử dụng biến fixture**, đã được sửa lại thành 4 cặp định danh/hồ sơ khớp thực tế (`sv01`, `sv03`, `sv04`, `new.student`).
  - **Giải thích mô hình `firebase_uid` và `app_users` theo `DATA_MODEL_PROPOSAL.md`:**
    - Bảng `user_identities` lưu `firebase_uid` (`UNIQUE`) ánh xạ sang `app_users.id` (UUID nội bộ). `firebase_uid` là định danh ổn định bất biến từ Google/Firebase Auth, còn `app_users.email` lưu email chuẩn hóa (`UNIQUE`).
    - Nếu người dùng đổi bí danh/email Google Workspace mà vẫn giữ nguyên `firebase_uid`, `AccountStateReader` phải **ưu tiên tra cứu theo `firebase_uid` trước** rồi mới đối chiếu/đồng bộ `normalizedEmail` (kiểm tra xung đột `UQ_app_users_email`).
    - Do đó handler **không tự áp đặt điều kiện `user.email === normalizedEmail` để từ chối cứng** nếu `AccountStateReader` đã ánh xạ hợp lệ theo `firebaseUid`; tuy nhiên handler vẫn kiểm tra chặt tính nhất quán cấu trúc/trạng thái (`active` bắt buộc có `user`, `unregistered` bắt buộc `user === null`, `user.accessStatus === accountState.status`, `user.id` và `user.role` hợp lệ) và fail-closed về `500` nếu dữ liệu DB lỗi hoặc `AccountStateReader` ném lỗi xung đột ánh xạ.

---

## 7. Firebase TokenVerifier Error Contract

- **Phân biệt hai nhóm lỗi rõ ràng (`worker/authSession.ts` & `docs/PRODUCTION_SECURITY_MODEL.md`):**
  1. **Lỗi xác thực token (`InvalidTokenError` → HTTP `401 Unauthorized`):**
     - Bao gồm các lý do `InvalidTokenErrorReason`: `'malformed'`, `'expired'`, `'revoked'`, `'invalid-claims'`, `'unverified-email'`, `'invalid-provider'`.
     - Kèm header `WWW-Authenticate: Bearer`, `Cache-Control: no-store`, body cố định `{ "error": "Unauthorized" }` và **không gọi `AccountStateReader`**.
  2. **Lỗi hạ tầng / dịch vụ Firebase (`TokenVerifierInfrastructureError` hoặc `Error` không phải `InvalidTokenError` → HTTP `500 Internal Server Error`):**
     - Bao gồm lỗi mạng/timeout/HTTP `5xx` khi tải Google JWKS, thiếu `FIREBASE_PROJECT_ID`, hoặc lỗi hệ thống nội bộ.
     - Kèm `Cache-Control: no-store`, body cố định `{ "error": "Internal Server Error" }`.
- **Chống rò rỉ dữ liệu nhạy cảm:** Cả `401` lẫn `500` tuyệt đối không trả raw JWT, biến môi trường/secret, hay `error.message` trong response.

---

## 8. HTTP Method Contract

- Chốt dứt khoát **`/api/auth/session` chỉ hỗ trợ HTTP `GET`**:
  - Handler từ chối mọi method khác `GET` (bao gồm `HEAD`, `POST`, `PUT`, `DELETE`, `PATCH`, `OPTIONS`) với mã **`405 Method Not Allowed`**, header **`Allow: GET`**, **`Cache-Control: no-store`**, body `{ "error": "Method Not Allowed" }`, và không gọi `tokenVerifier` hay `accountStateReader`.
  - Đã đồng bộ trong `worker/authSession.ts`, `tests/unit/authSession.test.ts` và `docs/PRODUCTION_SECURITY_MODEL.md`.

---

## 9. Test / Build / CI Results

### Đã chạy thực tế trên Linux trong phiên này:
- `bun run lint` (`tsc --noEmit`): **PASS** (0 lỗi).
- `bun run test` (`tsx --test tests/unit/*.test.ts`): **PASS — 37/37** test cases (`0` fail).
  - Trong đó `tests/unit/workerSmokeProcess.test.ts` (5 tests) đã kiểm chứng thực tế trên Linux việc dọn dẹp tiến trình cha + tiến trình con bằng process group (`ESRCH` sau `stopProcessTree`), và `tests/unit/authSession.test.ts` (9 tests) đã kiểm chứng đầy đủ contract email normalization, error taxonomy và `GET`-only.
- `bun run build` (`vite build`): **PASS**.
- `bun run smoke:worker` (trên Linux với `wrangler dev --local` tại `http://127.0.0.1:57425`): **PASS**.
  - `GET /api/health` → `200`, `application/json; charset=utf-8`, `{"ok":true}`
  - `HEAD /api/health` → `200`, `application/json; charset=utf-8`, body rỗng (`0` bytes)
  - `GET /api`, `GET /api/`, `GET /api/non-existent-route` (`Sec-Fetch-Mode: navigate`) → `404`, `application/json; charset=utf-8`, `{"error":"Not Found"}`
  - `GET /login` → `200`, `text/html; charset=utf-8`
  - Built JS & CSS assets → `200` (`text/javascript` & `text/css`)
  - Cleanup assertion: `{ "stopped": true, "verified": true, "strategy": "posix-process-group", "exitCode": 143, "signalCode": null }`
- Kiểm tra tiến trình tồn dư sau smoke test bằng `pgrep -af "[w]rangler|[w]orkerd"`: `NO_LEFTOVER_WORKER_PROCESSES`.

### 9.2. Kết quả trên GitHub Actions sau khi push commit `09c8252b10cfd8b83dd70a44b93a5483eff8dba9` (Run #8):
- **Tham chiếu:** `https://github.com/rinaheart/tdyquiz-demo/actions/runs/47327799211`
- **`ubuntu-latest`:** **PASS** (TypeScript check PASS · Unit tests **37/37 PASS** · Production build PASS · Worker local smoke test PASS).
- **`windows-latest`:** **PASS** (TypeScript check PASS · Unit tests **37/37 PASS** · Production build PASS · Worker local smoke test PASS).

---

## 10. Remaining PENDING Items (Tại thời điểm kết thúc Checkpoint Slice 0/1 Hardening trước Slice 1A)

- *(Đã hoàn tất ở Run #8)* Nghiệm thu `.github/workflows/ci.yml` trên cả hai nhánh matrix **`ubuntu-latest`** và **`windows-latest`** tại commit `09c8252b10cfd8b83dd70a44b93a5483eff8dba9`.
- Phê duyệt `ADR-001-PRODUCTION-STACK` (vẫn giữ trạng thái `Proposed`) và cung cấp cấu hình thực tế `FIREBASE_PROJECT_ID` / `INITIAL_OWNER_EMAIL` khi triển khai môi trường thực.
- Các hạng mục sẽ được giải quyết tiếp trong **Phase B.1 / Slice 1A** và các slice sau: triển khai `firebaseTokenVerifier` dùng `jose`, migration D1 `0001_auth_core.sql` (4 bảng core + triggers), `d1AccountStateReader`, `ownerBootstrap` kèm kiểm thử tích hợp trên D1 local, và đăng ký route `GET /api/auth/session` vào `worker/index.ts`. Các bài Load Test (50/100/150 CCU) và Backup/Restore Drill tiếp tục ở trạng thái `PENDING`.
