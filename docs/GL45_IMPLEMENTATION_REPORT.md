# BÁO CÁO TRIỂN KHAI PHASE GL-45 — CI REBASELINE (`RUN #23`), STAGING LOAD-TEST CONTRACT, LOCKFILE-BOUND DEPENDENCY AUDIT & D1 CAPACITY RECONCILIATION

> **Ứng dụng:** TdyQuiz (`https://quiz.tdy.io.vn`)
> **Repository / Nhánh:** `https://github.com/rinaheart/tdyquiz-demo` (`main`)
> **Latest Verified GitHub HEAD (trước chỉnh sửa cục bộ GL-45):** `dcf66bca98269a645af548aa5ea75cd4682add50` (`2026-12-06T06:20:41Z`)
> **GitHub Actions Run Mới Nhất (#23):** `https://github.com/rinaheart/tdyquiz-demo/actions/runs/47617440623`
> **Kết luận Vòng đời Phát hành (Phase GL-45):**
> - **Repository / Main Branch:** **`READY FOR STAGING — CI GREEN ON MAIN`** *(Cổng `G-11` đã **PASS** toàn phần tại Run `#23` trên `dcf66bc`)*
> - **Staging Execution (`G-12` → `G-16`):** **`PENDING OPERATOR`** *(`G-12..G-14` có thể triển khai ngay lập tức; `G-15` và `G-16` cuối cùng phụ thuộc bộ 100 câu hỏi từ người vận hành)*
> - **Public Production (`https://quiz.tdy.io.vn`):** **`NO-GO UNTIL REAL STAGING GATES G-12..G-16 PASS`**

---

## 1. Rebaseline Trạng thái GitHub `main` & Bằng chứng GitHub Actions Run `#23` (`GL45-01`)

Toàn bộ tài liệu Go-Live (`GO_LIVE_RELEASE_GATES.md`, `GO_LIVE_READINESS_REPORT.md`, `GO_LIVE_ACCEPTANCE_MATRIX.md`, `GO_LIVE_HARDENING_REPORT.md`, `GL44_IMPLEMENTATION_REPORT.md`, `GL43_IMPLEMENTATION_REPORT.md`, `STAGING_DEPLOYMENT_RUNBOOK.md`, `PRODUCTION_RELEASE_RUNBOOK.md`, `README.md`) đã được đồng bộ với trạng thái thực tế trên GitHub:

- **Commit `main` đã xác minh trên GitHub:** `dcf66bca98269a645af548aa5ea75cd4682add50` (`2026-12-06T06:20:41Z`, `protected: false`).
- **GitHub Actions Run `#23`** (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47617440623`):
  - `Verify (ubuntu-latest)` (`.../job/145980687790`): **PASS** (`2026-12-06T06:22:08Z`)
  - `Verify (windows-latest)` (`.../job/145980687963`): **PASS** (`2026-12-06T06:23:17Z`)
  - `Browser E2E (ubuntu-24.04)` (`.../job/145981362964`): **PASS** (`2026-12-06T06:24:26Z`)
- **Cổng `G-11` (`Multi-OS CI + Browser E2E`):** **PASS** (đã loại bỏ hoàn toàn các trạng thái lỗi thời `"chờ push GL-44"` hoặc `"G-11 bị chặn"`).
- **5 Trạng thái Vòng đời Hiện hành:**
  1. `REPOSITORY READY (LOCAL VERIFIED)`: **ĐẠT (`ACHIEVED`)**
  2. `READY FOR STAGING (CI GREEN ON MAIN)`: **ĐẠT (`ACHIEVED` — Run `#23`)**
  3. `STAGING VERIFIED`: **CHỜ NGƯỜI VẬN HÀNH (`PENDING OPERATOR`)**
  4. `READY FOR PRODUCTION DEPLOYMENT`: **BỊ CHẶN (`BLOCKED BY STAGING G-12..G-16`)**
  5. `PRODUCTION LIVE`: **CHƯA TRIỂN KHAI (`NOT LIVE`)**

---

## 2. Sự cố Lịch sử Đã Được Giải quyết (Historical Resolved Incidents)

- **GitHub Actions Run `#21` (`47606553206`, commit `ec8c0c019e15eb94dd0a8f57c52d68f26a954604`):** `Browser E2E (ubuntu-latest)` từng **FAIL** ở bước cài Playwright do runner `ubuntu-latest` ánh xạ sang `ubuntu-26.04` không tương thích `playwright-core@1.51.0`. Đã xử lý triệt để trong `GL44-01` bằng cố định `ubuntu-24.04` + `/tmp/tdyquiz-pw`.
- **GitHub Actions Run `#22` (`47615266280`, commit `ab6d977`):** Step 8 `bun run verify:audit` từng **FAIL** trên checkout sạch (chưa có `./dist`) do `wrangler deploy --dry-run` đọc `wrangler.jsonc` gốc có `assets.directory`. Đã xử lý triệt để bằng file cấu hình tạm cô lập trong `verifyDependencyAudit.ts`.
- Cả hai sự cố trên hiện chỉ được giữ lại như ghi chú lịch sử và **đã được xác nhận PASS toàn phần tại Run `#23`** (`dcf66bc`).

---

## 3. Đồng bộ Hợp đồng Staging Load Test (`STAGING_DEPLOYMENT_RUNBOOK.md` ↔ `scripts/loadTestStaging.ts`, `GL45-02`)

Đã thống nhất **một hợp đồng biến môi trường chuẩn duy nhất** giữa tài liệu hướng dẫn và runner thực thi `scripts/loadTestStaging.ts`:

| Biến Môi trường Chuẩn (`CANONICAL_STAGING_LOAD_TEST_ENV_VARS`) | Bắt buộc | Quy tắc Kiểm tra An toàn (`0` HTTP Request nếu Vi phạm) |
|---|---|---|
| `LOAD_TEST_TARGET` | Có | Phải đúng giá trị `staging` |
| `LOAD_TEST_CONFIRM` | Có | Phải đúng giá trị `STAGING_ONLY` (`MISSING_CONFIRM` / `INVALID_CONFIRM`) |
| `LOAD_TEST_BASE_URL` | Có | Bắt buộc `https://...`, từ chối tuyệt đối `quiz.tdy.io.vn` và mọi `*.tdy.io.vn` |
| `LOAD_TEST_STAGING_ALLOWLIST` | Có | Host của `LOAD_TEST_BASE_URL` (và mọi redirect nếu có) bắt buộc nằm trong allowlist |
| `LOAD_TEST_STAGING_TOKENS_FILE` | Có *(hoặc fallback `LOAD_TEST_TOKENS_JSON`)* | Đọc file JSON UTF-8 cục bộ; từ chối nếu file thiếu/lỗi/rỗng/trùng token/thiếu so với `LOAD_TEST_CCU` hoặc đặt đồng thời cả `TOKENS_FILE` lẫn `TOKENS_JSON`; che token trong mọi log/lỗi (`extractTokensFromEnvForRedaction`) |
| `LOAD_TEST_CCU` | Tùy chọn | Mặc định `50`; hỗ trợ kiểm thử tải `50`, `100`, `150` CCU |
| `LOAD_TEST_TOPIC_ID` | Tùy chọn | Mặc định `topic-staging-load`; xác nhận tồn tại ở preflight |
| `LOAD_TEST_TIMEOUT_MS` | Tùy chọn | Mặc định `15000` ms |
| `LOAD_TEST_MAX_AUTOSAVES` | Tùy chọn | Mặc định `5` |

- **Bảo vệ git hygiene (`.gitignore`):** Đã bổ sung `.staging-tokens*`, `*.staging-tokens.json`, `staging-tokens*.json` (cùng với `.dev.vars.*` / `.dev.vars.staging`) để không bao giờ commit nhầm file token Staging.
- **Kiểm chứng tự động (`tests/unit/loadTestStaging.test.ts`):** Đã bổ sung kịch bản `'GL45-02'` xác minh guard `LOAD_TEST_CONFIRM`, đọc & từ chối file token lỗi/trùng/thiếu, cam kết `0` request HTTP khi guard fail, che token trên stdout/stderr, chạy giả lập `50/100/150` CCU qua `LOAD_TEST_STAGING_TOKENS_FILE`, kiểm tra `.gitignore`, và khóa hợp đồng với `docs/STAGING_DEPLOYMENT_RUNBOOK.md` (cấm tuyệt đối tái xuất hiện các tên biến lệch cũ `LOAD_TEST_STAGING_URL`, `LOAD_TEST_STAGING_CCU`, `LOAD_TEST_STAGING_TOPIC_ID`, `LOAD_TEST_STAGING_CONFIRM`).

---

## 4. Khóa Ngoại lệ `@grpc/grpc-js` theo Đúng Version & Chuỗi Bắc cầu `bun.lock` (`GL45-03`)

`scripts/verifyDependencyAudit.ts` đã được nâng cấp đọc và phân tích trực tiếp `bun.lock` (`parseBunLockInventory` / `readBunLockInventory` hỗ trợ JSONC trailing commas):

- Hai advisory `GHSA-m9gg-hp2v-232j` (`high`) và `GHSA-f596-whhp-79r4` (`low`) hiện được ràng buộc đồng thời 5 điều kiện trong `verifyAcceptedAdvisoryAgainstLockfile`:
  1. Đúng package `@grpc/grpc-js`.
  2. Đúng một trong hai mã `GHSA` đã đánh giá và chưa quá hạn rà soát `2027-03-05`.
  3. **Đúng phiên bản đã khóa trong `bun.lock`: `@grpc/grpc-js@1.9.16`** (mọi sự trôi phiên bản như `1.9.17` hoặc thiếu `bun.lock` đều **fail closed**).
  4. **Đúng toàn bộ chuỗi phụ thuộc bắc cầu trong `bun.lock`:** `firebase@13.4.0 > @firebase/firestore-compat@0.4.18 > @firebase/firestore@4.20.0 > @grpc/grpc-js@1.9.16` (xác minh từng node và từng cạnh phụ thuộc trong workspace/packages).
  5. Kết hợp `0` tham chiếu trong `src/` + `worker/` + `dist/` + generated Worker bundle (`wrangler deploy --dry-run`: `1` file, `360.878` bytes, `0` Firestore/gRPC references).
- Đã kiểm chứng cả kịch bản thật với `bun.lock` hiện tại lẫn các kịch bản lỗi tổng hợp (version drift `1.9.17`, thiếu `@grpc/grpc-js`, đứt chuỗi `firebase@13.5.0`, thiếu thư mục `bun.lock`) trong `tests/unit/gl43Hardening.test.ts`.

---

## 5. Đối soát Công thức Hạn mức D1 với SQL Thật & Giá Workers Paid (`GL45-04`)

Đã kiểm tra trực tiếp `migrations/0001`–`0004` (`22` bảng + `7` triggers) và SQL trong `worker/repositories/businessRepository.ts`, đóng gói thành module kiểm thử `scripts/d1CapacityModel.ts` và `tests/unit/d1CapacityModel.test.ts`:

- **Công thức Import Ngân hàng Câu hỏi (`commitQuestionsImport`):**
  Với $N$ câu hỏi (có `external_code`, `4` options), $C = \lceil N/40 \rceil$ chunks và $B = \lceil N/8 \rceil$ sub-batches:
  - **Base Table Rows:** `5N + 4C + B + 1` → $N = 100$: **`526`**; $N = 500$: **`2.616`**.
  - **PK & Secondary Index Writes:** `7N + 8C + 3` → $N = 100$: **`727`**; $N = 500$: **`3.607`**.
  - **Tổng D1 Rows Written:** **`12N + 12C + B + 4`** → $N = 100$: **`1.253` rows** *(trong đó `1.213` rows = `12N + B` đã được kiểm chứng trực tiếp bằng `meta.rows_written` trên Miniflare D1 `db.batch`, cộng `40` rows ledger/job/audit ngoài batch)*; $N = 500$: **`6.223` rows**.
- **Chi phí 1 lượt làm bài (sửa lỗi cộng Base/Index dòng `Q=10` từ `24/43` → `27/40`):**
  - `Q = 10` (`R = 13`): **`67` rows** (`27` base + `40` index; `16` Worker req).
  - `Q = 20` (`R = 25`): **`119` rows** (`49` base + `70` index; `28` Worker req).
  - `Q = 20` (`R = 40`): **`134` rows** (`64` base + `70` index; `43` Worker req).
- **Dự phóng `300 SV × 2 lượt × 20 Qs + import 500 câu`:** `71.700 + 6.223 = 77.923` rows (**`~77,9%`** trần `100.000` rows/ngày của D1 Free).
- **Nhãn số liệu bắt buộc:** Toàn bộ dự phóng giữ nguyên **`CALCULATED ESTIMATE — PENDING STAGING MEASUREMENT`** cho tới khi đo thực tế tại Cổng `G-16`.
- **Làm rõ giá Cloudflare Workers Paid:** **`$5/tháng`** là **mức thuê bao tối thiểu hàng tháng** (gồm **`50 triệu` rows written/tháng**, **`25 tỷ` rows read/tháng** và **`5 GB` lưu trữ**; phần vượt ngưỡng được tính phí overage riêng theo bảng giá chính thức).

---

## 6. Luồng Vận hành Song song Staging vs. Bộ 100 Câu hỏi (`GL45-05`) & Quản trị Nhánh (`GL45-06`)

- **Bảng phụ thuộc song song (`docs/QUESTION_BANK_100_STAGING_ACCEPTANCE.md`):**
  - Người vận hành có thể thực hiện **ngay lập tức** Cổng `G-12` (Firebase Staging + Exact Authorized Domain), `G-13` (D1 Staging + migrations `0001`–`0004`), `G-14` (Deploy Staging Worker + `/api/health` + `/api/ready`), Bootstrap Owner thật, và smoke test `50 CCU` trên topic thử nghiệm có sẵn — **không cần đợi** bộ 100 câu hỏi.
  - Bộ 100 câu hỏi thật chỉ chặn **Cổng `G-15`** (nghiệm thu import chunk `<= 40` + GFM tables + 20 bước) và bước chốt cuối **Cổng `G-16`** (`50/100/150` CCU nhắm vào topic 100 câu hỏi & đo D1 `rows_written` thực tế).
- **Khuyến nghị quản trị nhánh `main` (`docs/PRODUCTION_RELEASE_RUNBOOK.md`, Mục 5):**
  - Ghi nhận hiện trạng live GitHub API: `main` đang ở trạng thái **`protected: false`**.
  - Giữ mô hình làm việc trên **1 nhánh `main`**; khuyến nghị người vận hành bật **Branch Protection / Ruleset** tối thiểu (`Require status checks to pass before merging` cho `Verify (ubuntu-latest)`, `Verify (windows-latest)`, `Browser E2E (ubuntu-24.04)`, chặn `force push` và chặn xóa nhánh), và duy trì kiểm soát deploy Production thủ công sau `G-11`..`G-18`.

---

## 7. Kết quả Kiểm chứng Thực tế Trên Máy Cục bộ Sau Toàn bộ Chỉnh sửa GL-45

| # | Lệnh Kiểm chứng | Kết quả Quan sát Thực tế |
|---|---|---|
| 1 | `bun run lint` (`tsc --noEmit`) | **PASS** (`0` lỗi trên `src/`, `worker/`, `scripts/`, `tests/`) |
| 2 | `bun run verify:config` | **PASS** (`production` config + `1001..1005` disjoint với Staging + `public/_headers`) |
| 3 | `bun run verify:staging:config` | **PASS** (`staging` config + `2001..2005` disjoint với Production + `public/_headers`) |
| 4 | `bun run verify:audit` *(khi chưa có `./dist`)* | **PASS** (`lockfileVersion: "1.9.16"`, `transitiveChainVerified: true`, `0` Firestore/gRPC ở `src/`/`worker/`, Wrangler `--dry-run` Worker `360.878` bytes) |
| 5 | `bun run d1:migrate:local` | **PASS** (`migrations/0001`–`0004` đã áp dụng đầy đủ trên local D1) |
| 6 | `bun run test` | **PASS — `124/124` tests** (`0` fail, `0` skipped, ~`80,6s`; gồm `GL45-02`, `GL45-03`, `GL45-04`) |
| 7 | `bun run restore:drill:local` | **PASS** (`22` tables, `7` triggers, `0` FK violations, upgrade `0003->0004` + immutability triggers verified) |
| 8 | `LOAD_TEST_STUDENTS=15 bun run load:test:local` | **PASS** (`120/120` requests, `0` errors, `0` duplicate results, `0` FK violations) |
| 9 | `LOAD_TEST_STUDENTS=50 bun run load:test:local` | **PASS** (`400/400` requests, `0` errors, `0` duplicate results, `0` FK violations) |
| 10 | `bun run build:staging && bun run verify:bundle:production` | **PASS** (`dist/_headers` có mặt, `0` `.map`, `0/38` sentinel violations) |
| 11 | `bun run build:production && bun run verify:bundle:production` | **PASS** (`dist/_headers` có mặt, `0` `.map`, `0/38` sentinel violations) |
| 12 | `bun run verify:audit` *(khi đã có `./dist`)* | **PASS** (đủ cả lớp `browserBundle: PASS (0 Firestore/gRPC tokens in dist/)`) |
| 13 | `bun run build:demo && bun run smoke:worker` | **PASS** (`/api/health` 200, `/api/auth/session` 401/405, `/api/auth/bootstrap-owner` 401/405, SPA + assets 200, process tree clean) |
| 14 | `bun run test:e2e` | **PASS** (`Suite A..E`: Demo Mode + Production Local Worker/D1 + Security Invariants + `2000ms` Autosave/IndexedDB + Desktop `1440x900` & Mobile `390x844` `0px` overflow, `0` console/page errors) |
| 15 | Kiểm tra bất biến ràng buộc | `migrations/0001`–`0004` nguyên vẹn (không thêm `0005`), `ADR-001` giữ `Proposed`, Demo Mode hoạt động độc lập, không có secret/token thật hoặc thao tác remote nào được thực thi |

---

## 8. Trạng thái 20 Release Gates & Kết luận Cuối cùng

| Nhóm Gate | Trạng thái Hiện tại | Ghi chú Vận hành |
|---|---|---|
| **`G-01` → `G-10`** | **PASS (Run `#23` + Local, GL-45 Hardened)** | Bao gồm test unit/integration `124/124`, `verify:audit` khóa `bun.lock` `1.9.16`, mô hình D1 `1.253`/`6.223`, và contract `load:test:staging`. |
| **`G-11`** | **PASS (`Run #23` — `47617440623` trên `dcf66bc`)** | Toàn bộ `Verify (ubuntu-latest)`, `Verify (windows-latest)`, và `Browser E2E (ubuntu-24.04)` đều PASS. Sau khi operator commit & push `GL-45`, CI sẽ tự xác minh lại trên HEAD mới nhất. |
| **`G-12` → `G-14`** | **`PENDING OPERATOR` (Có thể làm ngay)** | Cấp phát Firebase Staging + Exact Authorized Domain, D1 Staging + `d1:migrate:staging`, Deploy Staging Worker + `/api/health` + `/api/ready`. |
| **`G-15` → `G-16`** | **`PENDING OPERATOR` (Cần bộ 100 câu cho bước chốt)** | Nghiệm thu 100 câu (`QUESTION_BANK_100_STAGING_ACCEPTANCE.md`), chạy `bun run load:test:staging` (`50/100/150` CCU) và đo `rows_written` thực tế trên D1 Analytics. |
| **`G-17` → `G-20`** | **`PENDING OPERATOR / LOCKED BY G-12..G-16`** | Triển khai Firebase Production, D1 Production, DNS `quiz.tdy.io.vn`, Cutover & Sao lưu `.sql` đầu tiên chỉ được phép sau khi Staging PASS toàn phần. |

### Phán quyết Phát hành Chính thức (Final Verdicts)
- **Repository / Main Branch:** **`READY FOR STAGING — CI GREEN ON MAIN`** (`G-11 PASS` trên `dcf66bc`)
- **Staging Execution:** **`PENDING OPERATOR`** (`G-12..G-14` sẵn sàng thực thi ngay; `G-15` và `G-16` cuối cùng phụ thuộc bộ 100 câu hỏi)
- **Public Production (`https://quiz.tdy.io.vn`):** **`NO-GO UNTIL REAL STAGING GATES G-12..G-16 PASS`**
