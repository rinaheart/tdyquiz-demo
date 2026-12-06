# CỔNG KIỂM SOÁT PHÁT HÀNH GO-LIVE (`GO_LIVE_RELEASE_GATES`)

- **Ứng dụng:** TdyQuiz (`https://quiz.tdy.io.vn`)
- **Repository / Nhánh:** `https://github.com/rinaheart/tdyquiz-demo` (`main`)
- **Latest Verified HEAD trên GitHub:** `dcf66bca98269a645af548aa5ea75cd4682add50` (`2026-12-06T06:20:41Z`)
- **GitHub Actions Run mới nhất (#23):** `https://github.com/rinaheart/tdyquiz-demo/actions/runs/47617440623`
  - `Verify (ubuntu-latest)` (`.../job/145980687790`): **PASS** (`2026-12-06T06:22:08Z`)
  - `Verify (windows-latest)` (`.../job/145980687963`): **PASS** (`2026-12-06T06:23:17Z`)
  - `Browser E2E (ubuntu-24.04)` (`.../job/145981362964`): **PASS** (`2026-12-06T06:24:26Z`)
- **Phiên bản cổng phát hành hiện tại:** Phase **GL-45** (Rebaseline Go-Live Docs theo Run #23, Đồng bộ Contract `load:test:staging`, Khóa chính xác version `bun.lock` trong `verify:audit`, Đối soát công thức D1 Import với SQL thật & Chuẩn bị vận hành 100 câu hỏi Staging)
- **Kết luận Phát hành Chính thức (Final Verdicts):**
  - **Repository / Main Branch:** **`READY FOR STAGING (CI GREEN ON MAIN)`** *(Cổng `G-11` đã **PASS** toàn phần tại Run `#23` trên `dcf66bc`).*
  - **Public Production:** **`NO-GO FOR PUBLIC PRODUCTION UNTIL REAL STAGING GATES G-12..G-16 PASS`** *(bắt buộc người vận hành hoàn tất tuần tự `G-12` → `G-20`).*

---

## 1. Năm Trạng thái Vòng đời Phát hành (5 Release Lifecycle States)

Để phân tách trung thực giữa "mã nguồn đạt kiểm thử trên máy cục bộ", "CI GitHub Actions đã xanh toàn phần trên `main`", và "hạ tầng thật đã sẵn sàng mở cho sinh viên", TdyQuiz sử dụng 5 trạng thái nối tiếp sau:

| # | Trạng thái Vòng đời | Định nghĩa & Điều kiện Bắt buộc | Trạng thái Hiện tại (Phase GL-45) |
|---|---|---|---|
| 1 | **`REPOSITORY READY (LOCAL VERIFIED)`** | Toàn bộ mã nguồn, migrations `0001`–`0004` (`22` bảng + `7` triggers), unit/integration tests, restore drill local, load smoke local, bundle isolation scan, fail-closed dependency & Wrangler dry-run Worker audit (`verify:audit`), và bộ kiểm thử trình duyệt tự động (`test:e2e`) PASS trên máy cục bộ. | **ĐẠT (`ACHIEVED`)** |
| 2 | **`READY FOR STAGING (CI GREEN ON MAIN)`** | Đạt trạng thái (1) **VÀ** cổng `G-11` (GitHub Actions `Verify ubuntu-latest` + `Verify windows-latest` + `Browser E2E ubuntu-24.04`) đạt **PASS** trên commit mới nhất trên nhánh `main`. | **ĐẠT (`ACHIEVED` — `G-11 PASS` TẠI RUN `#23` TRÊN `dcf66bc`)** *(sau khi push GL-45, người vận hành chỉ giữ CI xanh lại trên HEAD mới nhất)* |
| 3 | **`STAGING VERIFIED`** | Đạt (2) và người vận hành hoàn tất `G-12` → `G-16`: Firebase Staging riêng, D1 Staging migration `0001`–`0004`, Deploy Staging Worker, Google Sign-In Popup thật + Owner Bootstrap + nghiệm thu 100 câu hỏi (`docs/QUESTION_BANK_100_STAGING_ACCEPTANCE.md`), đo `rows_written` thực tế và vượt qua tải từ xa `50 / 100 / 150 CCU`. | **CHỜ NGƯỜI VẬN HÀNH (`PENDING OPERATOR` — `G-12..G-14` có thể chạy ngay; `G-15` & `G-16` cuối cần bộ 100 câu)** |
| 4 | **`READY FOR PRODUCTION DEPLOYMENT`** | Đạt `STAGING VERIFIED`, đã tạo Firebase Production + D1 Production (`tdyquiz-prod`), cấu hình `INITIAL_OWNER_EMAIL` secret, chạy `d1:migrate:remote`, kiểm tra DNS `quiz.tdy.io.vn` không có `CNAME` xung đột, và hoàn tất bước `G-17` → `G-18`. | **BỊ CHẶN (`BLOCKED BY STAGING G-12..G-16`)** |
| 5 | **`PRODUCTION LIVE`** | Worker đã deploy lên Custom Domain `https://quiz.tdy.io.vn`, `/api/health` & `/api/ready` trả `200`, `_headers` hoạt động, One-Time Owner Bootstrap hoàn tất, đã nhập ngân hàng câu hỏi và xuất bản sao lưu `.sql` khởi tạo (`G-19` → `G-20`). | **CHƯA TRIỂN KHAI (`NOT LIVE`)** |

> **Ghi chú Lịch sử Sự cố CI Đã Xử lý (Historical Resolved Incidents):**
> - **Run `#21` (`47606553206`, commit `ec8c0c019e15eb94dd0a8f57c52d68f26a954604`):** `Browser E2E (ubuntu-latest)` từng FAIL do runner `ubuntu-latest` chuyển sang `ubuntu-26.04` không tương thích bước provision Playwright (`playwright-core@1.51.0`). Đã khắc phục bằng cố định `ubuntu-24.04` + `/tmp/tdyquiz-pw`.
> - **Run `#22` (`47615266280`, commit `ab6d977`):** `verify:audit` ở Step 8 từng FAIL trước khi có thư mục `dist/` vì `wrangler deploy --dry-run` đọc `wrangler.jsonc` gốc. Đã khắc phục bằng file config tạm cô lập không chứa `assets.directory`.
> - Cả hai sự cố lịch sử trên đã được **giải quyết triệt để và xác nhận PASS toàn phần** tại **Run `#23` (`47617440623`, commit `dcf66bca98269a645af548aa5ea75cd4682add50`)**.

---

## 2. Bảng 20 Cổng Kiểm soát Phát hành Chuẩn hóa (`G-01` → `G-20`)

| Gate ID | Tên Cổng Kiểm soát (Gate Name) | Lệnh Kiểm chứng / Quy trình Nghiệm thu | Phụ trách (Owner) | Trạng thái Hiện tại (Phase GL-45) | Chặn Staging? | Chặn Production? |
|---|---|---|---|---|---|---|
| **G-01** | **TypeScript Strict Typecheck** | `bun run lint` (`0` lỗi trên `src/`, `worker/`, `scripts/`, `tests/`) | Repo / CI | **PASS (Run #23 + Local)** | Có | Có |
| **G-02** | **Unit, Service & Local D1 Integration Suite** | `bun run test` (bao gồm `gl43Hardening.test.ts`, `gfmTableImport.test.ts`, `phaseC02ImportLease.test.ts`, `loadTestStaging.test.ts`, `d1CapacityModel.test.ts`) | Repo / CI | **PASS (Run #23 + Local)** | Có | Có |
| **G-03** | **Deployment Config & Secret Hygiene Validation** | `bun run verify:config && bun run verify:staging:config` | Repo / CI | **PASS (Run #23 + Local)** | Có | Có |
| **G-04** | **Rate-Limit Namespace Isolation & Fail-Closed Guard** | `1001..1005` (Production) tách biệt `2001..2005` (Staging); `REQUIRE_RATE_LIMITS="true"` trả `503` khi thiếu binding | Repo / CI | **PASS (Run #23 + Local)** | Có | Có |
| **G-05** | **Local D1 Migration & Export/Restore Drill** | `bun run d1:migrate:local && bun run restore:drill:local` (`22` bảng, `7` triggers, `0` FK errors) | Repo / CI | **PASS (Run #23 + Local)** | Có | Có |
| **G-06** | **Local Miniflare Concurrency Smoke (`15/30/50 CCU`)** | `LOAD_TEST_STUDENTS={15,30,50} bun run load:test:local` (`0` errors, `0` duplicate results) | Repo / CI | **PASS (Run #23 + Local)** | Có | Có |
| **G-07** | **Staging & Production Bundle Isolation + `dist/_headers`** | `bun run build:staging && bun run verify:bundle:production && bun run build:production && bun run verify:bundle:production` | Repo / CI | **PASS (Run #23 + Local)** | Có | Có |
| **G-08** | **Local Worker HTTP Contract Smoke** | `bun run build:demo && bun run smoke:worker` | Repo / CI | **PASS (Run #23 + Local)** | Có | Có |
| **G-09** | **Automated Reproducible Browser E2E Suite (Local)** | `bun run test:e2e` (Demo Mode full attempt + Production Local Worker 5 vai trò + Zero-Bypass Dist Scan + Offline Queue + Desktop/Mobile `0px` overflow) | Repo / CI | **PASS (Run #23 + Local — Firebase Auth stubbed ở biên trình duyệt)** | Có | Có |
| **G-10** | **Fail-Closed Dependency Audit & Generated Worker Scan** | `bun run verify:audit` (`bun audit --json` fail-closed + ràng buộc chính xác `bun.lock` `@grpc/grpc-js@1.9.16` & chuỗi bắc cầu + 0 Firestore/gRPC imports trong `src/`, `worker/`, `dist/`, và Wrangler `--dry-run` Worker bundle; hạn rà soát: `2027-03-05`) | Repo / CI | **PASS (Run #23 + Local, GL-45 Hardened)** | Có | Có |
| **G-11** | **GitHub Actions Multi-OS CI + Browser E2E Job** | `.github/workflows/ci.yml`: `Verify (ubuntu-latest)` + `Verify (windows-latest)` + `Browser E2E (ubuntu-24.04)` trên HEAD mới nhất trên `main` | Operator + CI | **PASS (Run #23 — `47617440623` trên `dcf66bc`)** *(tái xác minh tự động khi push bản vá GL-45)* | **CÓ (BẮT BUỘC)** | **CÓ (BẮT BUỘC)** |
| **G-12** | **Cấp phát Firebase Staging & Exact Authorized Domain** | Tạo Firebase Project Staging riêng, bật Google Sign-In, thêm đúng `<worker-name>.<account-subdomain>.workers.dev` (tuyệt đối không dùng wildcard `*.workers.dev`) | Operator | **PENDING OPERATOR (Sẵn sàng thực hiện ngay)** | Không (Bước thực thi Staging) | **CÓ (BẮT BUỘC)** |
| **G-13** | **Cấp phát Cloudflare D1 Staging & Remote Migration** | `bunx wrangler d1 create tdyquiz-staging` + điền `wrangler.staging.jsonc` + `bun run d1:migrate:staging` (`22` bảng + `7` triggers trên D1 Staging thật) | Operator | **PENDING OPERATOR** | Không (Bước thực thi Staging) | **CÓ (BẮT BUỘC)** |
| **G-14** | **Deploy Worker Staging, Secret & Runtime Smoke** | `bunx wrangler secret put INITIAL_OWNER_EMAIL --config wrangler.staging.jsonc` + `bun run deploy:staging` + kiểm tra `/api/health`, `/api/ready` (`200`), `_headers`, và trạng thái deployed runtime | Operator | **PENDING OPERATOR** | Không (Bước thực thi Staging) | **CÓ (BẮT BUỘC)** |
| **G-15** | **Real Google Sign-In, Owner Bootstrap & Nghiệm thu 100 Câu hỏi Staging** | Đăng nhập Google Popup thật trên URL Staging, hoàn tất Owner Bootstrap (`confirmBootstrap: true`), thực hiện đủ 20 bước tại `docs/QUESTION_BANK_100_STAGING_ACCEPTANCE.md`, đo chi phí `rows_written` import 100 câu (`1.253` rows dự kiến) | Operator | **PENDING OPERATOR (Phụ thuộc bộ 100 câu từ Operator)** | Không | **CÓ (BẮT BUỘC)** |
| **G-16** | **Remote Staging Load Test (`50 / 100 / 150 CCU`) & Đo D1 Writes Thực tế** | Chạy `bun run load:test:staging` (khớp contract `LOAD_TEST_TARGET=staging`, `LOAD_TEST_CONFIRM=STAGING_ONLY`, `LOAD_TEST_STAGING_TOKENS_FILE`) ở 3 mức `50`, `100`, `150` tài khoản độc lập trên mạng Cloudflare thật; đối chiếu `rows_written` thực đo trên D1 Analytics với dự phóng `GL45-04` (`67`/`119` rows/bài, `1.253` rows import 100 câu) | Operator | **PENDING OPERATOR (Smoke 50 CCU có thể chạy với bộ đề hiện có; G-16 cuối dùng topic 100 câu)** | Không | **CÓ (BẮT BUỘC)** |
| **G-17** | **Cấp phát Firebase Production (`quiz.tdy.io.vn`)** | Tạo Firebase Project Production riêng, bật Google Sign-In, thêm đúng `quiz.tdy.io.vn` vào Authorized Domains, tạo `.env.production-app.local` | Operator | **PENDING OPERATOR (LOCKED BY G-12..G-16)** | Không | **CÓ (BẮT BUỘC)** |
| **G-18** | **Cấp phát D1 Production & Remote Migration** | `bunx wrangler d1 create tdyquiz-prod` + điền `wrangler.production.jsonc` (`namespace_id` `1001..1005`) + `bun run verify:config` + `bun run d1:migrate:remote` | Operator | **PENDING OPERATOR (LOCKED BY G-12..G-16)** | Không | **CÓ (BẮT BUỘC)** |
| **G-19** | **Deploy Worker Production lên Custom Domain `quiz.tdy.io.vn`** | Kiểm tra DNS `tdy.io.vn` không có `CNAME` xung đột trên `quiz.tdy.io.vn`, đặt secret `INITIAL_OWNER_EMAIL`, chạy `bun run build:production && bun run verify:bundle:production && bunx wrangler deploy --config wrangler.production.jsonc` | Operator | **PENDING OPERATOR (LOCKED BY G-12..G-16)** | Không | **CÓ (BẮT BUỘC)** |
| **G-20** | **Nghiệm thu Production Sau Cutover & Sao lưu `.sql` Đầu tiên** | Kiểm tra `/api/health` (`200`), `/api/ready` (`200`), headers bảo mật trên `/login`, hoàn tất One-Time Owner Bootstrap, nhập ngân hàng câu hỏi và chạy `wrangler d1 export --remote` | Operator | **PENDING OPERATOR (LOCKED BY G-12..G-16)** | Không | **CÓ (BẮT BUỘC)** |

---

## 3. Ngưỡng Nghiệm thu Định lượng Bắt buộc cho Cổng `G-16` (Staging Load Test `50 / 100 / 150 CCU`)

Trước khi chuyển từ `STAGING VERIFIED` sang `READY FOR PRODUCTION DEPLOYMENT`, kết quả chạy `bun run load:test:staging` trên mạng Cloudflare thật ở các mức `50`, `100` và `150` CCU phải thỏa mãn đồng thời các tiêu chí định lượng sau:

1. **Tỷ lệ lỗi máy chủ (`5xx`):** `0%` (`0` phản hồi `500`/`502`/`503`/`504`).
2. **Toàn vẹn chấm điểm & chống trùng lặp:** Đúng `1` bản ghi `attempt_results` cho mỗi `attempt_id` đã nộp; `0` vi phạm khóa ngoại (`PRAGMA foreign_key_check`).
3. **An toàn NAT cùng IP (`GL43-02`):** `0` phản hồi `429` sai (`false-positive 429`) trên `GET /api/auth/session` hoặc `POST /api/auth/initialize` khi `50`–`150` sinh viên có `firebase_uid` độc lập đăng nhập đồng thời từ cùng một địa chỉ IP trường học.
4. **Ngưỡng độ trễ `p95` trên Cloudflare Edge:**
   - `GET /api/auth/session`: `p95 <= 400 ms`
   - `POST /api/attempts/start` (sinh đề + đóng băng snapshot): `p95 <= 800 ms`
   - `PUT /api/attempts/:id/responses` (autosave đơn điệu): `p95 <= 450 ms`
   - `POST /api/attempts/:id/submit` (finalization lease + chấm điểm): `p95 <= 900 ms`
   - `GET /api/attempts/:id/result`: `p95 <= 450 ms`
5. **Đo Kiểm Định lượng Hạn mức D1 Free Tier (`GL45-04` — Bao gồm Secondary Indexes & Đối soát SQL Thật):**
   - Áp dụng mô hình tính đã đối soát với SQL thực tế (`67` rows/bài `10` câu, `119` rows/bài `20` câu normal, `1.253` rows cho import `100` câu hỏi gồm `526` base + `727` index, **`CALCULATED ESTIMATE — PENDING STAGING MEASUREMENT`**): toàn đợt tải thử nghiệm `50 + 100 + 150` CCU (`300` lượt làm bài × `10` câu) cộng phiên nạp `100` câu hỏi tiêu thụ dự kiến khoảng **`~21.353` rows written** (`~21,4%` hạn mức `100.000` rows/ngày của D1 Free).
   - Người vận hành **bắt buộc ghi nhận số `Rows Written` thực đo trên Cloudflare D1 Analytics của `tdyquiz-staging`** (theo Mục 2.4 của `docs/PRODUCTION_MONITORING_RUNBOOK.md`) để xác nhận chi phí thực tế trước khi chốt gói **Workers Free vs. Workers Paid (`$5/tháng` mức thuê bao tối thiểu, gồm `50 triệu` rows written/tháng + `25 tỷ` rows read/tháng, vượt mức tính thêm theo bảng giá chính thức)** cho `G-17`..`G-20`.
