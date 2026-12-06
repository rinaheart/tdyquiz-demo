# BÁO CÁO TRIỂN KHAI PHASE GL-44 — CI BROWSER E2E FIX, RELEASE GATE REBASELINE, DEPENDENCY AUDIT FAIL-CLOSED & D1 CAPACITY MODEL CORRECTION

> **Phạm vi:** Repository `https://github.com/rinaheart/tdyquiz-demo` (branch `main`, baseline đã push trên GitHub trước GL-44: `ec8c0c019e15eb94dd0a8f57c52d68f26a954604`, GitHub Actions Run `#21`: `https://github.com/rinaheart/tdyquiz-demo/actions/runs/47606553206`).
> **Mục tiêu đích:** `TdyQuiz` — `https://quiz.tdy.io.vn`
> **Lưu ý đồng bộ sau GL-44 (`Run #23` & Phase `GL-45`):** Báo cáo này là bản ghi triển khai tại thời điểm hoàn thiện GL-44 trên local trước khi push. Sau khi push lên `main` (`dcf66bca98269a645af548aa5ea75cd4682add50`), **GitHub Actions Run `#23`** (`47617440623`) đã **PASS toàn phần** cả 3 job (`Verify ubuntu-latest`, `Verify windows-latest`, `Browser E2E ubuntu-24.04`), đưa cổng **`G-11` = PASS** và chuyển trạng thái `main` sang **`READY FOR STAGING (CI GREEN ON MAIN)`**. Các điều chỉnh tiếp theo xem tại **`docs/GL45_IMPLEMENTATION_REPORT.md`** và **`docs/GO_LIVE_RELEASE_GATES.md`**.
> **Trạng thái hiện hành (Phase GL-45 / Run `#23`):**
> - **Repository / Main Branch:** **`READY FOR STAGING (CI GREEN ON MAIN)`**
> - **Public Production:** **`NO-GO FOR PUBLIC PRODUCTION UNTIL REAL STAGING GATES G-12..G-16 PASS`**

---

## 1. Tóm tắt các hạng mục GL-44 (`GL44-01` → `GL44-07`)

| Hạng mục | Nội dung thực hiện | Tập tin chính | Trạng thái |
| :--- | :--- | :--- | :--- |
| **GL44-01** | Sửa job `Browser E2E` fail tại Run `#21` trên `ubuntu-26.04` bằng runner cố định `ubuntu-24.04`, cài `playwright-core@1.51.0` cô lập vào `/tmp/tdyquiz-pw` (`--no-save --no-package-lock`), chạy `./node_modules/.bin/playwright-core install chromium --with-deps`, xác minh `NODE_PATH` resolves đúng từ `/tmp/tdyquiz-pw/` trên cả `bun` và `tsx`, log phiên bản Chromium và bật `REQUIRE_ISOLATED_PLAYWRIGHT: "true"`. | `.github/workflows/ci.yml`, `tests/e2e/browserE2e.ts` | **FIXED & VERIFIED LOCALLY** *(chờ CI post-push `G-11`)* |
| **GL44-02** | Mở rộng Browser E2E (`tests/e2e/browserE2e.ts`) và `verifyProductionBundle.ts`: chặn thêm `__TEST_AUTH_BYPASS__`, `__TDYQUIZ_E2E__`, `seedFirebaseAuthUserInBrowser`; phủ luồng Demo Student full attempt (`/topic/topic-dth-test-table` → 2000ms autosave → reload → submit → `/result`), Production Blocked user screen (`Bị khóa (blocked)`), Teacher A console (`/teacher`, `/allowlist`, `/questions`), và công bố rõ `authBoundaryNotice` về giới hạn stub Firebase Auth trên trình duyệt. | `tests/e2e/browserE2e.ts`, `scripts/verifyProductionBundle.ts`, `src/pages/PendingAccessPage.tsx`, `src/app/providers.tsx` | **PASS (Verified Locally)** |
| **GL44-03** | Đồng bộ Release Gates & toàn bộ báo cáo Go-Live (`G-01..G-20`): tách rõ `G-11` = Multi-OS CI + Browser E2E (`FAIL / BLOCKED AT RUN #21 -> GL-44 FIX READY FOR PUSH`), `G-12..G-16` = Staging, `G-17..G-20` = Production; sửa version exception `@grpc/grpc-js@1.9.16` (`<1.13.6`); giữ `GL43_IMPLEMENTATION_REPORT.md` làm snapshot lịch sử có chú thích dẫn chiếu GL-44. | `docs/GO_LIVE_RELEASE_GATES.md`, `docs/GO_LIVE_READINESS_REPORT.md`, `docs/GO_LIVE_ACCEPTANCE_MATRIX.md`, `docs/GO_LIVE_HARDENING_REPORT.md`, `docs/GL43_IMPLEMENTATION_REPORT.md`, `docs/PRODUCTION_RELEASE_RUNBOOK.md`, `README.md` | **DONE** |
| **GL44-04** | Nâng cấp `scripts/verifyDependencyAudit.ts` lên cơ chế **fail-closed 5 lớp** dùng `bun audit --json` + quét esbuild Worker bundle thật qua `bun x wrangler deploy --dry-run --outdir <tmp>`. Bắt chặt empty stdout, lỗi mạng/stderr, `{}` kèm exit code ≠ 0, JSON/advisory thiếu GHSA, sai tên package, GHSA lạ, hoặc quá hạn `2027-03-05`. | `scripts/verifyDependencyAudit.ts`, `tests/unit/gl43Hardening.test.ts` | **PASS (Verified Locally)** |
| **GL44-05** | Tính lại toàn bộ mô hình chi phí D1 Free (`100.000` rows written/ngày) dựa trên SQL thực tế (`worker/repositories/businessRepository.ts`, `worker/auth/accountLifecycle.ts`) + **secondary/PK index writes** (`sqlite_autoindex` + `CREATE INDEX` từ `migrations/0001`–`0004`); tách biệt giới hạn Workers Free vs D1 Free; gắn nhãn `CALCULATED ESTIMATE — PENDING STAGING MEASUREMENT` và bổ sung quy trình đo thực tế trên Staging (`G-16`). | `docs/PRODUCTION_MONITORING_RUNBOOK.md` | **DONE** |
| **GL44-06** | Đảo thứ tự xử lý trong `POST /api/auth/bootstrap-owner` (`worker/auth/ownerBootstrap.ts`): `POST` → trích Bearer token (`401`) → `verifyIdToken` & `normalizeVerifiedIdentity` (`401` + `auth-bootstrap-unauth:<ip>`) → `enforceBootstrapRateLimit(auth-bootstrap:user:<uid>)` → **SAU ĐÓ MỚI** `readRequestBodyBytesWithLimit(131_072)` (`413`) → validate `{ confirmBootstrap: true }` (`400`). Bổ sung 6 kịch bản regression test trong `tests/unit/gl43Hardening.test.ts`. | `worker/auth/ownerBootstrap.ts`, `tests/unit/gl43Hardening.test.ts` | **PASS (`121/121`)** |
| **GL44-07** | Tạo tài liệu quy trình handoff & nghiệm thu bộ **100 câu hỏi** trên Staging (20 bước chuẩn bị → `preview`/`import` chia chunk `<= 40` câu → kiểm tra bảng GFM Markdown → Student làm bài → Autosave `2000ms` + offline queue → Chấm điểm → Review kết quả → Tiêu chí Fail/Reject). | `docs/QUESTION_BANK_100_STAGING_ACCEPTANCE.md` | **DONE** |

---

## 2. Nguyên nhân gốc rễ Run `#21` & Các lỗi thực tế phát hiện trong Phase GL-44

### 2.1. Nguyên nhân `Browser E2E` fail tại GitHub Actions Run `#21`
- Runner `ubuntu-latest` trên GitHub Actions đã nâng cấp lên **`ubuntu-26.04`**, dẫn đến bước `npx playwright-core install chromium --with-deps` gặp xung đột gói hệ thống và cơ chế phân giải module `playwright-core` không cô lập khi chạy dưới `bun` / `tsx`.
- **Khắc phục (`GL44-01`):**
  1. Cố định `runs-on: ubuntu-24.04` và đặt tên job `Browser E2E (ubuntu-24.04)`.
  2. Khởi tạo thư mục cô lập `/tmp/tdyquiz-pw`, cài pinned `playwright-core@1.51.0` (`--no-save --no-package-lock`), chạy trực tiếp `./node_modules/.bin/playwright-core install chromium --with-deps` (bỏ `npx` không pin).
  3. Xác nhận trước khi chạy E2E rằng cả `bun` và `bunx tsx` với `NODE_PATH=/tmp/tdyquiz-pw/node_modules` đều resolve đúng đường dẫn `/tmp/tdyquiz-pw/...` và in phiên bản Chromium thực thi.
  4. Khi `CI === 'true'` hoặc `REQUIRE_ISOLATED_PLAYWRIGHT === 'true'`, `tests/e2e/browserE2e.ts` cấm fallback sang global/system Chromium.

### 2.2. Lỗi thực tế trên Client phát hiện nhờ bộ E2E mở rộng (`GL44-02`)
Quá trình chạy thử `bun run test:e2e` với các kịch bản mới đã phát hiện và sửa **2 lỗi thật** trên ứng dụng:
1. **Unhandled Promise Rejection trên màn hình Blocked user (`src/pages/PendingAccessPage.tsx`):**
   - Trước GL-44, `useEffect` luôn gọi `Promise.all([dataService.listClasses(), dataService.getAccessRequestByEmail(session.email)])` ngay cả khi `session.status === 'blocked'` và **không có `.catch()`**. Khi Worker trả về HTTP `403` (`"Tài khoản của bạn đang bị khóa quyền truy cập."`), trình duyệt phát sinh `pageerror` (unhandled promise rejection).
   - **Đã sửa:** Short-circuit bỏ qua lời gọi `listClasses()` / `getAccessRequestByEmail()` khi `session.status === 'blocked'` và bổ sung `.catch(...)` xử lý lỗi hiển thị an toàn.
2. **Race condition xóa hàng đợi IndexedDB khi Đăng xuất (`src/app/providers.tsx`):**
   - Trước GL-44, `signOut()` gọi `setSession(null)` trước và chạy `void clearUserPendingResponses(currentUserId)` bất đồng bộ không `await`. Kết quả là React điều hướng về `/login` trước khi transaction xóa `tdyquiz_autosave_queue` trên IndexedDB kịp hoàn tất.
   - **Đã sửa:** Thực hiện `await clearUserPendingResponses(currentUserId)` và `await authService.signOut()` hoàn tất **trước khi** gọi `setSession(null)`.

### 2.3. Chuẩn hóa phân tích `verifyDependencyAudit.ts` (`GL44-04`) và khắc phục lỗi GitHub Actions Run `#22` (`ab6d977`)
- Phát hiện và xử lý 3 điểm quan trọng trong `scripts/verifyDependencyAudit.ts` & `.github/workflows/ci.yml`:
  1. **Nguyên nhân GitHub Actions Run `#22` (`47615266280`, commit `ab6d977`) fail ở Step 8 trên cả `ubuntu-latest` và `windows-latest` (khiến `Browser E2E` bị `skipped`):**
     - Trên CI, Step 8 (`bun run verify:audit`) chạy ngay sau `verify:config` và **trước** các bước `vite build` (Steps 12–14), nên thư mục `./dist` **chưa tồn tại** trên một `git checkout` sạch.
     - Khi `verifyGeneratedWorkerBundle()` gọi `wrangler deploy --dry-run` mà không truyền `--config`, Wrangler tự động nạp `wrangler.jsonc` ở thư mục gốc có khai báo `"assets": { "directory": "./dist" }` và thoát ngay với mã lỗi `1`: `The directory specified by the "assets.directory" field in your configuration file does not exist: .../dist`.
     - **Đã sửa:** `verifyGeneratedWorkerBundle()` tạo file cấu hình tạm thời cô lập `wrangler.audit.json` trong `tmpOutDir` (chỉ gồm `name`, `main`, `compatibility_date`, không có `assets.directory`), truyền `--config <tmpConfigPath>` và gọi trực tiếp `node_modules/wrangler/bin/wrangler.js` qua `process.execPath` để tương thích tuyệt đối cả Linux lẫn Windows ngay cả khi chưa có `dist/`. Đồng thời bổ sung chạy lại `bun run verify:audit` sau `bun run build:production` trong `.github/workflows/ci.yml` và thêm regression test khi không có `dist/` vào `tests/unit/gl43Hardening.test.ts`.
  2. **Chuẩn hóa mã GHSA (`normalizeGhsaId`):** `bun audit --json` trả về URL có suffix chữ thường (`GHSA-m9gg-hp2v-232j`), nên chuẩn hóa về dạng `GHSA-<lowercase>` để khớp chính xác khóa allowlist `ACCEPTED_UNUSED_TRANSITIVE_ADVISORIES`.
  3. **Loại bỏ false-positive metadata trong `dist/`:** `firebase/app` (`@firebase/app`) đăng ký metadata nội bộ `registerVersion("@firebase/firestore", "13.4.0")`. Đã kiểm tra chính xác các token SDK/gRPC thực sự (`@grpc/grpc-js`, `grpc-js`, `initializeFirestore`, `getFirestore`, `persistentLocalCache`, `FirestoreClient`, `['"]firebase/firestore['"]`), trong khi bundle Worker (`wrangler deploy --dry-run`) vẫn cấm tuyệt đối cả `@firebase/firestore`, `MockDemoStore` và `MockAuthService`.
  4. **Cô lập subshell cho bước provision Playwright trong `.github/workflows/ci.yml`:** Bọc `(cd /tmp/tdyquiz-pw && ...)` trong subshell để working directory giữ nguyên ở `$GITHUB_WORKSPACE` và dùng trực tiếp `./node_modules/.bin/tsx` thay vì `bunx tsx`.

---

## 3. Kết quả Fail-Closed Dependency Audit & Worker Bundle Scan (`GL44-04`)

Đầu ra thực tế khi chạy `bun run verify:audit` (cả khi chưa có `dist/` lẫn sau khi build `dist/`):
- **Lớp 1 — Lockfile (`bun audit --json`, fail-closed):**
  - `@grpc/grpc-js@1.9.16` (`<1.13.6`, transitive chain `firebase@13.4.0 > @firebase/firestore-compat@0.4.18 > @firebase/firestore@4.20.0 > @grpc/grpc-js@1.9.16`):
    - `GHSA-m9gg-hp2v-232j` (`high`) — risk-acceptance đến `2027-03-05`
    - `GHSA-f596-whhp-79r4` (`low`) — risk-acceptance đến `2027-03-05`
  - **0** advisory chưa phê duyệt, **0** advisory quá hạn.
- **Lớp 2 — Source imports (`src/` & `worker/`):** `PASS` (`0` import Firestore/gRPC).
- **Lớp 3 — Browser bundle (`dist/`):** `PASS` (`0` symbol Firestore SDK / gRPC runtime).
- **Lớp 4 — Generated Cloudflare Worker bundle (`wrangler deploy --dry-run --config <isolated>`):** `PASS` (`bundleFileCount: 1`, `totalBytes: 360.878`, `firestoreOrGrpcReferences: 0`).
- **Lớp 5 — Deployed Runtime:** `PENDING_OPERATOR` (xác minh sau deploy tại Staging `Gate G-14` và Production `Gate G-20`).

---

## 4. Tóm tắt hiệu chỉnh D1 Capacity Model & Owner Bootstrap (`GL44-05`, `GL44-06`)

### 4.1. Hiệu chỉnh D1 Capacity Model (`docs/PRODUCTION_MONITORING_RUNBOOK.md`)
Các con số sau gắn nhãn **`CALCULATED ESTIMATE — PENDING STAGING MEASUREMENT`** (bắt buộc đo đối chiếu thực tế trên Cloudflare D1 Analytics tại `Gate G-16`):

| Hoạt động | Base Table Rows Written | Index Writes (PK / Secondary Indexes) | Tổng D1 Rows Written / lượt |
| :--- | :---: | :---: | :---: |
| `GET /api/auth/session` (read-only) | `0` | `0` | **`0`** |
| `POST /api/auth/initialize` (user returning) | `1` (`UPDATE last_login_at`, cột không có index) | `0` | **`1`** |
| `POST /api/attempts/start` (`Q = 10` câu) | `1 + 10 = 11` (`attempts` + `attempt_items`) | `4 + 20 = 24` | **`35`** (`5 + 3Q`) |
| `POST /api/attempts/start` (`Q = 20` câu) | `1 + 20 = 21` | `4 + 40 = 44` | **`65`** (`5 + 3Q`) |
| `PUT .../responses` (`Q = 10`, normal `1.25×`) | `12.5` (`10` insert + `2.5` update) | `10` | **`~23`** |
| `PUT .../responses` (`Q = 20`, normal `1.25×`) | `25` (`20` insert + `5` update) | `20` | **`45`** |
| `POST .../submit` (không ghi `audit_logs`) | `3` (`attempts` + `attempt_results` + `clear lease`) | `6` | **`9`** |
| **Tổng 1 lượt bài `10` câu (normal `1.25×`)** | — | — | **`~67` rows** |
| **Tổng 1 lượt bài `20` câu (normal `1.25×`)** | — | — | **`~119` rows** |
| **Tổng 1 lượt bài `20` câu (đổi đáp án `2.0×`)** | — | — | **`~134` rows** |
| **Import 100 câu (3 chunks, chunk 40)** | `526` | `727` | **`1.253` rows** *(đã đối soát SQL thật trong `GL45-04`; xem `scripts/d1CapacityModel.ts`)* |

**Ngưỡng vận hành Free Tier (`100.000` rows written/ngày):**
- **`100` SV/ngày (`1–3` lượt, `10`–`20` câu):** `13,5% – 40,3%` hạn mức → **An toàn trên D1 Free**.
- **`300` SV/ngày × `2` lượt × `10` câu:** `~40,5%` → **An toàn**.
- **`300` SV/ngày × `2` lượt × `20` câu:** **`~71,7%`** → **Chạm ngưỡng cảnh báo `70%`**.
- **`300` SV/ngày × `3` lượt × `20` câu (`107,4%`)** hoặc **`500` SV/ngày × `2` lượt × `20` câu (`119,5%`)**: **VƯỢT TRẦN D1 FREE** → bắt buộc nâng cấp **Workers Paid (`$5/tháng`)** trước khi mở quy mô lớn.

### 4.2. Thứ tự xử lý `POST /api/auth/bootstrap-owner` (`GL44-06`)
Thứ tự thực thi mới trong `worker/auth/ownerBootstrap.ts`:
1. Kiểm tra method `POST` (`405` + `Allow: POST`).
2. Trích Bearer token (`401` + `auth-bootstrap-unauth:<ip>` rate limit).
3. `verifyIdToken` + `normalizeVerifiedIdentity` (`401` + `auth-bootstrap-unauth:<ip>` rate limit).
4. `enforceBootstrapRateLimit('auth-bootstrap:user:' + uid)` (`429` + `Retry-After: 60`).
5. **Chỉ sau khi qua bước 1–4** mới đọc stream body giới hạn `128 KiB` (`413 PAYLOAD_TOO_LARGE`).
6. Parse JSON và bắt buộc `{ confirmBootstrap: true }` (`400 VALIDATION_ERROR`).

---

## 5. Kết quả kiểm thử thực tế trên workspace sau các sửa đổi cuối (Phase 8)

| Lệnh kiểm thử | Kết quả quan sát thực tế |
| :--- | :--- |
| `bun run lint` | **PASS** (`tsc --noEmit`, `0` lỗi trên toàn bộ workspace) |
| `bun run verify:config` | **PASS** (Production config + cross-env rate-limit isolation) |
| `bun run verify:staging:config` | **PASS** (Staging config + cross-env rate-limit isolation) |
| `bun run verify:audit` | **PASS** (`5` lớp; `bun audit --json` fail-closed; Wrangler dry-run Worker `360.385` bytes, `0` Firestore/gRPC/Mock) |
| `bun run d1:migrate:local` | **PASS** (`migrations/0001`–`0004` đồng bộ trên local D1) |
| `bun run test` | **PASS — `121/121` tests** (`0` fail, `0` skipped, thời gian ~`81,2s`; bao gồm `GL44-04` và `GL44-06`) |
| `bun run restore:drill:local` | **PASS** (`22` tables, `7` triggers, `0` FK violations, upgrade `0003->0004` + immutability triggers verified) |
| `LOAD_TEST_STUDENTS=15 bun run load:test:local` | **PASS** (`120/120` requests, `0` errors, `0` duplicate results, `0` FK violations) |
| `LOAD_TEST_STUDENTS=50 bun run load:test:local` | **PASS** (`400/400` requests, `0` errors, `0` duplicate results, `0` FK violations) |
| `bun run build:staging && bun run verify:bundle:production` | **PASS** (`dist/_headers` có mặt, `0` `.map`, `0/38` sentinel violations) |
| `bun run build:production && bun run verify:bundle:production` | **PASS** (`dist/_headers` có mặt, `0` `.map`, `0/38` sentinel violations) |
| `bun run build:demo && bun run smoke:worker` | **PASS** (`/api/health` 200, `/api/auth/session` 401/405, `/api/auth/bootstrap-owner` 401/405, SPA + assets 200, process tree clean) |
| `bun run test:e2e` | **PASS** — Toàn bộ 5 suite (`A..E`: Demo full attempt, Production Worker + D1, IDOR/Scope/Pending/Blocked/RBAC, Autosave `2000ms` + IndexedDB offline queue + sign-out clear, Responsive Desktop `1440x900` & Mobile `390x844` `0px` overflow, `0` console/page errors) |

---

## 6. Trạng thái 20 Release Gates & Kết luận cuối cùng

- **Gates `G-01` → `G-10`:** **PASS (Verified Locally + Run `#23`)**.
- **Gate `G-11` (`Multi-OS CI + Browser E2E`):** **PASS** — đã được xác minh trên GitHub Actions Run `#23` (`47617440623`, commit `dcf66bca98269a645af548aa5ea75cd4682add50`). *(Trạng thái tại thời điểm viết GL-44 trước push từng là `FAIL AT RUN #21 -> READY FOR PUSH`).*
- **Gates `G-12` → `G-16` (Staging Remote):** **`PENDING OPERATOR`** — cấp phát Firebase/Cloudflare Staging, deploy Staging, kiểm tra live runtime, test Google Sign-In Popup thật, chạy quy trình `docs/QUESTION_BANK_100_STAGING_ACCEPTANCE.md` với 100 câu hỏi, chạy `bun run load:test:staging` (`50/100/150` CCU) và đo `rows_written` thực tế trên D1 Analytics.
- **Gates `G-17` → `G-20` (Production Remote):** **`PENDING OPERATOR / LOCKED`** — chỉ được mở sau khi `G-12..G-16` PASS toàn bộ.

### Kết luận chính thức (đã đồng bộ sang Run `#23` / GL-45)
- **Repository / Main Branch:** **`READY FOR STAGING (CI GREEN ON MAIN)`**
- **Public Production:** **`NO-GO FOR PUBLIC PRODUCTION UNTIL REAL STAGING GATES G-12..G-16 PASS`**
