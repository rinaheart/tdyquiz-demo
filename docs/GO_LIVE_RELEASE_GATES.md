# CỔNG KIỂM SOÁT PHÁT HÀNH GO-LIVE (`GO_LIVE_RELEASE_GATES`)

- **Ứng dụng:** TdyQuiz (`https://quiz.tdy.io.vn`)
- **Nhánh:** `main`
- **Baseline GitHub đã xác minh gần nhất:** Commit `5a416f3b9d4e894c62050d3dcb7abca5c167f5be` (GitHub Actions Run #19 — PASS trên cả `ubuntu-latest` và `windows-latest`)
- **Phiên bản cổng phát hành:** Phase GL-43 (Rate-Limit Isolation, Auth Burst Safety, Release Evidence Sync & Final Staging Preparation)
- **Trạng thái Vòng đời Hiện tại:** **`READY FOR STAGING — CONDITIONAL GO`** / **`NO-GO FOR PUBLIC PRODUCTION UNTIL REAL STAGING GATES PASS`**

---

## 1. Năm Trạng thái Vòng đời Phát hành (5 Release Lifecycle States)

Để tránh nhầm lẫn giữa "mã nguồn đã sẵn sàng trong kho lưu trữ" và "hệ thống đã sẵn sàng mở cho sinh viên trên tên miền thật", TdyQuiz định nghĩa 5 trạng thái tách biệt:

| # | Trạng thái Vòng đời | Định nghĩa & Điều kiện Đạt | Trạng thái Hiện tại |
|---|---|---|---|
| 1 | **`REPOSITORY READY`** | Toàn bộ mã nguồn, migrations `0001`–`0004` (`22` bảng + `7` triggers), unit/integration tests, restore drill local, load smoke local, bundle isolation scan, dependency audit guard và bộ kiểm thử trình duyệt tự động (`test:e2e`) đều PASS trên máy cục bộ. | **ĐẠT (ACHIEVED)** |
| 2 | **`READY FOR STAGING`** | Đạt `REPOSITORY READY`, hai mẫu cấu hình `wrangler.staging.jsonc.example` (`namespace_id: 2001..2005`) và `wrangler.production.jsonc.example` (`namespace_id: 1001..1005`) tách biệt hoàn toàn, `REQUIRE_RATE_LIMITS="true"` fail-closed (`503`), và tài liệu vận hành Staging đã đồng bộ để người vận hành cấp phát hạ tầng Staging. | **ĐẠT (CURRENT STATE — CONDITIONAL GO FOR STAGING)** |
| 3 | **`STAGING VERIFIED`** | Người vận hành đã cấp phát Firebase Staging + Cloudflare D1/Worker Staging thật, chạy `d1:migrate:staging`, xác thực Google Sign-In Popup thật trên `<worker-name>.<account-subdomain>.workers.dev`, và vượt qua kiểm thử tải từ xa `50 / 100 / 150 CCU` (`bun run load:test:staging`). | **CHỜ NGƯỜI VẬN HÀNH (PENDING OPERATOR)** |
| 4 | **`READY FOR PRODUCTION DEPLOYMENT`** | Đạt `STAGING VERIFIED`, đã tạo Firebase Production + D1 Production (`tdyquiz-prod`), cấu hình `INITIAL_OWNER_EMAIL` secret, chạy `d1:migrate:remote`, kiểm tra DNS `quiz.tdy.io.vn` không có `CNAME` xung đột và xuất bản sao lưu `.sql` trước phát hành. | **CHỜ NGƯỜI VẬN HÀNH (BLOCKED BY STAGING VERIFIED)** |
| 5 | **`PRODUCTION LIVE`** | Worker đã deploy lên Custom Domain `https://quiz.tdy.io.vn`, `/api/health` & `/api/ready` trả `200`, `_headers` hoạt động, One-Time Owner Bootstrap hoàn tất, đã thiết lập lớp/khóa học/ngân hàng câu hỏi và xuất bản sao lưu `.sql` khởi tạo. | **CHỜ NGƯỜI VẬN HÀNH (NOT LIVE)** |

---

## 2. Bảng 20 Cổng Kiểm soát Phát hành (20 Go-Live Release Gates)

| Gate ID | Tên Cổng Kiểm soát (Gate Name) | Lệnh Kiểm chứng / Quy trình Nghiệm thu | Phụ trách (Owner) | Trạng thái Hiện tại | Chặn Staging? | Chặn Production? |
|---|---|---|---|---|---|---|
| **G-01** | **TypeScript Strict Typecheck** | `bun run lint` (`0` lỗi trên `src/`, `worker/`, `scripts/`, `tests/`) | Repo / CI | **PASS** | Có | Có |
| **G-02** | **Unit, Service & Local D1 Integration Suite** | `bun run test` (bao gồm `gl43Hardening.test.ts` & `gfmTableImport.test.ts`) | Repo / CI | **PASS** | Có | Có |
| **G-03** | **Deployment Config & Secret Hygiene Validation** | `bun run verify:config && bun run verify:staging:config` | Repo / CI | **PASS** | Có | Có |
| **G-04** | **Rate-Limit Namespace Isolation & Fail-Closed Guard** | Kiểm tra `1001..1005` (Production) tách biệt `2001..2005` (Staging) và `REQUIRE_RATE_LIMITS="true"` trả `503` khi thiếu binding | Repo / CI | **PASS** | Có | Có |
| **G-05** | **Local D1 Migration & Export/Restore Drill** | `bun run d1:migrate:local && bun run restore:drill:local` (`22` bảng, `7` triggers, `0` FK errors) | Repo / CI | **PASS** | Có | Có |
| **G-06** | **Local Miniflare Concurrency Smoke (`15/30/50 CCU`)** | `LOAD_TEST_STUDENTS={15,30,50} bun run load:test:local` (`0` errors, `0` duplicate results) | Repo / CI | **PASS** | Có | Có |
| **G-07** | **Staging & Production Bundle Isolation + `dist/_headers`** | `bun run build:staging && bun run verify:bundle:production && bun run build:production && bun run verify:bundle:production` | Repo / CI | **PASS** | Có | Có |
| **G-08** | **Local Worker HTTP Contract Smoke** | `bun run build:demo && bun run smoke:worker` | Repo / CI | **PASS** | Có | Có |
| **G-09** | **Automated Reproducible Browser E2E Suite** | `bun run test:e2e` (Demo Mode + Production Local Worker + Security Invariants + Offline IndexedDB Autosave + Responsive `1440x900` & `390x844`) | Repo / CI | **PASS** | Có | Có |
| **G-10** | **Dependency Advisory & Zero Runtime gRPC Exposure** | `bun run verify:audit` (`0` lỗ hổng runtime; `@grpc/grpc-js` transitive không được import/bundle, có hạn rà soát `2027-03-05`) | Repo / CI | **PASS** | Có | Có |
| **G-11** | **GitHub Actions Multi-OS CI + Browser E2E Job** | Baseline `5a416f3b9d4e894c62050d3dcb7abca5c167f5be` đã PASS ở Run #19 (`ubuntu-latest` + `windows-latest`); người vận hành push bản vá GL-43 lên `main` để xác nhận Run kế tiếp | Operator + CI | **BASELINE RUN #19 PASS / GL-43 READY FOR PUSH** | Có | Có |
| **G-12** | **Cấp phát Firebase Staging & Exact Authorized Domain** | Tạo Firebase Project Staging riêng, bật Google Sign-In, thêm đúng `<worker-name>.<account-subdomain>.workers.dev` (không dùng wildcard `*.workers.dev`) | Operator | **PENDING OPERATOR** | Không (Bước thực thi Staging) | Có |
| **G-13** | **Cấp phát Cloudflare D1 Staging & Remote Migration** | `bunx wrangler d1 create tdyquiz-staging` + `bun run d1:migrate:staging` (`22` bảng + `7` triggers trên remote Staging) | Operator | **PENDING OPERATOR** | Không (Bước thực thi Staging) | Có |
| **G-14** | **Deploy Worker Staging & Cấu hình `INITIAL_OWNER_EMAIL`** | `bunx wrangler secret put INITIAL_OWNER_EMAIL --config wrangler.staging.jsonc` + `bun run deploy:staging` + kiểm tra `/api/ready` trả `200` | Operator | **PENDING OPERATOR** | Không (Bước thực thi Staging) | Có |
| **G-15** | **Staging Owner Bootstrap & Real Google Popup E2E** | Đăng nhập Google thật trên URL Staging, hoàn tất Owner Bootstrap (`confirmBootstrap: true`), tạo lớp/khóa học, nhập 35 câu Dịch tễ học (có bảng GFM), làm bài & nộp bài trên trình duyệt thật | Operator | **PENDING OPERATOR** | Không | Có |
| **G-16** | **Remote Staging Load Test (`50 / 100 / 150 CCU`)** | Chạy `bun run load:test:staging` ở 3 mức `50`, `100`, `150` tài khoản độc lập; đạt toàn bộ ngưỡng `0` lỗi `5xx`, `0` lỗi `429` sai trên cùng IP NAT, `p95` trong ngưỡng Mục 3 | Operator | **PENDING OPERATOR** | Không | **CÓ (BẮT BUỘC)** |
| **G-17** | **Cấp phát Firebase Production (`quiz.tdy.io.vn`)** | Tạo Firebase Project Production riêng, bật Google Sign-In, thêm đúng `quiz.tdy.io.vn` vào Authorized Domains, tạo `.env.production-app.local` | Operator | **PENDING OPERATOR** | Không | **CÓ (BẮT BUỘC)** |
| **G-18** | **Cấp phát D1 Production & Remote Migration** | `bunx wrangler d1 create tdyquiz-prod` + điền `wrangler.production.jsonc` + `bun run verify:config` + `bun run d1:migrate:remote` | Operator | **PENDING OPERATOR** | Không | **CÓ (BẮT BUỘC)** |
| **G-19** | **Deploy Worker Production lên Custom Domain `quiz.tdy.io.vn`** | Kiểm tra DNS `tdy.io.vn` không có `CNAME` xung đột trên `quiz.tdy.io.vn`, đặt secret `INITIAL_OWNER_EMAIL`, chạy `bunx wrangler deploy --config wrangler.production.jsonc` | Operator | **PENDING OPERATOR** | Không | **CÓ (BẮT BUỘC)** |
| **G-20** | **Nghiệm thu Production Sau Cutover & Sao lưu `.sql` Đầu tiên** | Kiểm tra `/api/health` (`200`), `/api/ready` (`200`), headers bảo mật trên `/login`, hoàn tất One-Time Owner Bootstrap, nhập ngân hàng câu hỏi và chạy `wrangler d1 export --remote` | Operator | **PENDING OPERATOR** | Không | **CÓ (BẮT BUỘC)** |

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
5. **Tiêu thụ hạn mức D1 Free Tier trong bài tải:** Tổng số dòng ghi (`rows written`) của toàn bộ đợt kiểm thử `50 + 100 + 150 CCU` (`300` lượt làm bài × ~10 câu) phải nằm dưới `15.000` rows written (`< 15%` hạn mức `100.000` rows/ngày của D1 Free).
