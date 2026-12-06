# BÁO CÁO SẴN SÀNG GO-LIVE (`GO_LIVE_READINESS_REPORT`)

- **Ứng dụng:** TdyQuiz (`https://quiz.tdy.io.vn`)
- **Nhánh làm việc:** `main`
- **Latest Verified HEAD trên GitHub:** `dcf66bca98269a645af548aa5ea75cd4682add50` (`2026-12-06T06:20:41Z`) — GitHub Actions **Run `#23`** (`47617440623`): `Verify (ubuntu-latest)` **PASS**, `Verify (windows-latest)` **PASS**, `Browser E2E (ubuntu-24.04)` **PASS**. *(Ghi chú lịch sử: Run `#21` / `ec8c0c0` fail ở `browser-e2e` trên `ubuntu-26.04` và Run `#22` / `ab6d977` fail ở `verify:audit` trước `dist/` đã được xử lý triệt để và thay thế bởi Run `#23`.)*
- **Kiến trúc:** Firebase Auth (Spark) + Cloudflare Workers (`ASSETS` + Worker API) + Cloudflare D1 (`22` bảng + `7` triggers, migrations `0001`–`0004`)
- **Kết luận Tổng thể (Final Verdicts — Phase GL-45):**
  - **Repository / Main Branch:** **`READY FOR STAGING (CI GREEN ON MAIN)`** *(Cổng `G-11` đã **PASS** toàn phần tại Run `#23`; sau khi push bản vá GL-45 sẽ tự động chạy lại CI xác nhận trên HEAD mới nhất).*
  - **Public Production:** **`NO-GO FOR PUBLIC PRODUCTION UNTIL REAL STAGING GATES G-12..G-16 PASS`** *(bắt buộc hoàn tất tuần tự `G-12` → `G-20` tại `docs/GO_LIVE_RELEASE_GATES.md`).*

---

## 1. Bảng Trạng thái 15 Phân hệ Cốt lõi

| # | Phân hệ | Trạng thái | Ghi chú & Bằng chứng |
|---|---|---|---|
| 1 | **Xác thực Firebase JWT (11 fields / 10 checks)** | **READY** | `worker/auth/firebaseTokenVerifier.ts`, JWKS cache `Cache-Control` + rotation cooldown `30s` (`firebaseTokenVerifier.test.ts`). |
| 2 | **One-Time Owner Bootstrap & Session Read-Only** | **READY** | `GET /api/auth/session` 100% read-only; `POST /api/auth/bootstrap-owner` bắt buộc `{ "confirmBootstrap": true }` + atomic batch + trigger guard (`d1AuthIntegration.test.ts`, `gl43Hardening.test.ts`). |
| 3 | **Schema & Migrations D1 (`0001`–`0004`)** | **READY** | `22` bảng + `7` triggers, đường dẫn clean & upgrade xác minh qua `restore:drill:local` (`0` FK violations). |
| 4 | **Quản lý Lớp, Accept List & Access Request Concurrency** | **READY** | `decision_nonce` single-winner claim, `block_scope='global'`, bulk cap `500`, `revoke-sessions` (`phaseC0Hardening.test.ts`, `goLiveHardening.test.ts`). |
| 5 | **Ngân hàng Câu hỏi Scoped, GFM Table & Import Chunking + SQL Fencing** | **READY** | Option B teacher scope, CSV RFC 4180 + GFM Markdown Table an toàn XSS, chunk `<= 40`, SHA-256 verification, SQL lease fencing `30s` (`phaseC02ImportLease.test.ts`, `gfmTableImport.test.ts`). |
| 6 | **Sinh đề, Ẩn Đáp án & Server-Side Grading Policy** | **READY** | Đáp án ẩn khỏi `in_progress`, `passThresholdPercent` khóa theo `topics`, số nguyên chính xác (`d1BusinessIntegration.test.ts`). |
| 7 | **Finalization Lease (`30s`) & Idempotent Submit** | **READY** | `submission_lease_token` chống stale worker, `409 ATTEMPT_FINALIZING` + `Retry-After: 3` (`d1BusinessIntegration.test.ts`). |
| 8 | **Autosave `2000ms` + IndexedDB Offline Queue theo `userId`** | **READY** | `src/utils/autosave.ts` + `src/utils/autosaveQueue.ts` + `AttemptPage.tsx` + `providers.tsx` (`autosaveQueue.test.ts`, `tests/e2e/browserE2e.ts`). |
| 9 | **Rate Limiting Cô lập (`1001..1005` vs `2001..2005`), NAT-Safe & Fail-Closed `503`** | **READY** | Staging `2001..2005` tách biệt Production `1001..1005`; `/api/auth/session` & `/api/auth/bootstrap-owner` phân luồng 2 tầng (`unauth:<ip>` vs `user:<uid>`); thiếu binding khi `REQUIRE_RATE_LIMITS="true"` trả `503 RATE_LIMIT_UNAVAILABLE`; chỉ tin `cf-connecting-ip` (`gl43Hardening.test.ts`). |
| 10 | **HTTP Security Headers (`public/_headers`) & Same-Origin** | **READY** | `CSP`, `COOP: same-origin-allow-popups`, `HSTS: max-age=31536000`, `XFO: DENY`, `nosniff`, bắt buộc có `dist/_headers` (`verifyProductionBundle.ts`). |
| 11 | **Production & Staging Bundle Isolation + Fail-Closed Lockfile Audit** | **READY** | `build:staging` + `build:production` + `verify:bundle:production` (`0` sourcemaps, `0` sentinels kể cả `@grpc/grpc-js` & `firebase/firestore`) + `bun run verify:audit` ràng buộc chính xác `bun.lock` (`@grpc/grpc-js@1.9.16`). |
| 12 | **Local Concurrency & Restore Drill** | **READY (Local)** | `LOAD_TEST_STUDENTS=15/30/50 bun run load:test:local` (`0` errors) + `restore:drill:local` (`22` bảng, `7` triggers). |
| 13 | **Automated Reproducible Browser E2E (`bun run test:e2e`)** | **READY (CI Run #23 PASS + Local PASS)** | `tests/e2e/browserE2e.ts` đã **PASS** trên `ubuntu-24.04` tại Run `#23` (`47617440623`) và trên local: Demo Mode full attempt, Production Local Worker + D1 (Owner, Teacher, Active/Pending/Blocked), Zero-Bypass Dist Scan, Offline Queue & Mobile `390x844` (`0px` overflow); lưu ý biên Firebase Auth được stub trên trình duyệt và xác thực Google thật thực hiện ở `G-15`. |
| 14 | **CI/CD Workflow & Bộ Tài liệu Vận hành (`GO_LIVE_RELEASE_GATES.md`)** | **READY (`G-11` PASS AT RUN #23 / GL-45 SYNCED)** | Run `#23` (`47617440623`) trên `dcf66bc` đã **PASS** cả 3 job (`Verify ubuntu-latest`, `Verify windows-latest`, `Browser E2E ubuntu-24.04`). Phase `GL-45` đã đồng bộ contract `load:test:staging`, siết `verify:audit` với `bun.lock`, hiệu chỉnh lại công thức D1 import (`1.253` / `6.223`) và tài liệu song song Staging. |
| 15 | **Hạ tầng Remote (Firebase, D1 Remote, Staging Load 50/100/150, `quiz.tdy.io.vn`)** | **PENDING OPERATOR** | Thuộc thao tác triển khai trực tiếp của người vận hành theo các cổng `G-12` → `G-20` tại `docs/GO_LIVE_RELEASE_GATES.md` và `docs/QUESTION_BANK_100_STAGING_ACCEPTANCE.md`. |

---

## 2. Trả lời 13 Câu hỏi Thẩm định Go-Live

1. **Ứng dụng đã sẵn sàng chạy trên Domain `https://quiz.tdy.io.vn` chưa?**  
   **`READY FOR STAGING (CI GREEN ON MAIN)` / `NO-GO FOR PUBLIC PRODUCTION UNTIL REAL STAGING GATES G-12..G-16 PASS`.** Cổng `G-11` (Multi-OS CI + `Browser E2E (ubuntu-24.04)`) đã **PASS** tại Run `#23` (`47617440623` trên `dcf66bc`), mở đường cho người vận hành bắt đầu ngay việc cấp phát Staging (`G-12`..`G-14`), nhưng tuyệt đối không được cắt chuyển sang `quiz.tdy.io.vn` trước khi Staging (`G-15`..`G-16`) đạt chuẩn.
2. **Xác thực Firebase ID Token có lỗ hổng chấp nhận provider lạ hoặc email chưa xác minh không?**  
   **Không.** `firebaseTokenVerifier.ts` kiểm tra đủ `11` fields/parameters (`alg='RS256'`, `kid` qua JWKS, `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified===true`, `firebase.sign_in_provider==='google.com'`), tôn trọng `Cache-Control` và khóa `min_valid_auth_time`.
3. **Cơ chế One-Time Owner Bootstrap có nguy cơ race condition, thiếu xác nhận tường minh hoặc tự mở khóa tài khoản bị chặn không?**  
   **Không.** Đã tách `GET /api/auth/session` (read-only) khỏi `POST /api/auth/bootstrap-owner` (bắt buộc body JSON `{ "confirmBootstrap": true }`, trả `400 VALIDATION_ERROR` nếu thiếu hoặc khác `true`, bỏ qua mọi trường `userId`/`email`/`role` giả mạo), dùng chuỗi `db.batch()` kiểm tra `changes() = 1` + trigger `system_settings` + chặn tuyệt đối tài khoản `blocked`.
4. **Đáp án đúng và giải thích có thể bị lộ khi sinh viên đang làm bài không?**  
   **Không.** Ngân hàng câu hỏi Production không nằm trong bundle client (`verify:bundle:production` quét `0` sentinels); `POST /api/attempts` và `GET /api/attempts/:attemptId` chỉ trả `StudentQuestionPayload`; hàng đợi IndexedDB chỉ lưu lựa chọn (`selectedOptionId`), tuyệt đối không lưu đáp án đúng hay điểm.
5. **Sinh viên hoặc giảng viên có thể tự sửa `passThresholdPercent` hoặc thao tác vượt phạm vi lớp không?**  
   **Không.** `passThresholdPercent` chỉ lấy từ `topics.default_pass_threshold_percent` ở server (client gửi lên bị `400`); giảng viên bị ràng buộc phạm vi `classes.owner_teacher_id` ở cả Allowlist, duyệt `access_requests` (kể cả `overrideClassId`) và Question Bank (Option B).
6. **Autosave khi mất mạng tạm thời hoặc nhấn đúp Nộp bài có làm mất bài hay chấm sai không?**  
   **Không.** `AutosaveCoordinator` (debounce `2000ms`) kết hợp hàng đợi IndexedDB phân tách theo `userId`, kiểm soát revision đơn điệu ở cả SQL (`WHERE excluded.revision > attempt_responses.revision AND submission_started_at IS NULL`) và `POST /api/attempts/:attemptId/submit` dùng atomic finalization lease `30s`.
7. **Import câu hỏi hàng loạt có an toàn với giới hạn Cloudflare Worker/D1 và lỗi mạng giữa chừng không?**  
   **Có.** Client chia chunk `<= 40` câu/request gắn `idempotencyKey`; server tính SHA-256 `payload_sha256`, rào chặn từng sub-batch 8 câu bằng SQL lease fencing (`DEFAULT_IMPORT_CHUNK_CLAIM_TTL_MS = 30_000` ms), cập nhật job nguyên tử và phục hồi chính xác các dòng chưa ghi khi retry cùng nội dung (`409 CHUNK_PAYLOAD_MISMATCH` nếu đổi nội dung).
8. **Hệ thống có bị nghẽn `429` khi 30–150 sinh viên cùng Wi-Fi trường đăng nhập đồng thời, hoặc có rủi ro trộn bộ đếm Staging/Production không?**  
   **Không.** Phase `GL-43` đã tách hoàn toàn `namespace_id` của Staging (`2001`–`2005`) khỏi Production (`1001`–`1005`) (cưỡng chế qua `verify:config` & `verify:staging:config`), tách khóa `RL_AUTH` thành 2 tầng (`*-unauth:<ip>` cho request thiếu/sai token và `*:user:<firebaseUid>` cho token hợp lệ sau khi xác thực 1 lần duy nhất), chỉ tin header `cf-connecting-ip`, và fail-closed trả `503 RATE_LIMIT_UNAVAILABLE` nếu thiếu binding khi `REQUIRE_RATE_LIMITS="true"`.
9. **Hạn mức D1 Free Tier (`100.000` rows written/ngày, `5.000.000` rows read/ngày) và Workers Free (`100.000` req/ngày) có đủ cho 100 / 300 / 500 sinh viên/ngày không? *(ĐÃ ĐỐI SOÁT SQL THẬT TRONG `GL45-04` — `CALCULATED ESTIMATE — PENDING STAGING MEASUREMENT`)***  
   - **Workers Free (`100.000` req/ngày)** đủ ở mọi mức `100`–`500` SV/ngày (cao nhất ~`29%`).
   - **D1 Free (`100.000` rows written/ngày)** sau khi đối soát từng câu lệnh SQL & secondary-index writes (`67` rows/bài `10` Qs; `119` rows/bài `20` Qs normal; `1.253` rows cho import `100` câu hỏi và `6.223` rows cho import `500` câu hỏi): đủ an toàn cho **`100` SV/ngày** (`13,5%`–`40,3%`) và **`300` SV/ngày** với bài `10` Qs (`40,5%`); nhưng **`300` SV/ngày × `2` lượt × `20` Qs** (`71,7%`, hoặc **`77,9%`** nếu diễn ra cùng ngày import `500` câu) vượt ngưỡng cảnh báo `70%`, còn **`300` SV × `3` lượt × `20` Qs** (`107,4%`) hoặc **`500` SV × `2` lượt × `20` Qs** (`119,5%`) **vượt trần D1 Free**. Khi chạy quy mô lớn, cần nâng cấp gói **Workers Paid (`$5/tháng` mức thuê bao tối thiểu, gồm `50 triệu` rows written/tháng + `25 tỷ` rows read/tháng, vượt mức tính thêm theo bảng giá chính thức)** và đo xác nhận trên Staging tại `G-16` (`docs/PRODUCTION_MONITORING_RUNBOOK.md`).
10. **HTTP Security Headers (`CSP`, `COOP`, `HSTS`) có tương thích với Firebase Google Sign-In Popup không?**  
    **Có.** `public/_headers` cấu hình `Cross-Origin-Opener-Policy: same-origin-allow-popups`, whitelist đủ domain Firebase/Google Auth trong `CSP`, và giữ `Strict-Transport-Security: max-age=31536000`; `verify:bundle:production` bắt buộc `dist/_headers` tồn tại.
11. **Phụ thuộc `npm`/`bun` có lỗ hổng bảo mật mức High/Critical nào ảnh hưởng tới runtime không?**  
    **Không ảnh hưởng tới runtime, và đã được khóa bằng cổng fail-closed `bun run verify:audit`.** Hai advisory của `@grpc/grpc-js@1.9.16` (`vulnerable_versions: "<1.13.6"`, `GHSA-m9gg-hp2v-232j` mức `high`, `GHSA-f596-whhp-79r4` mức `low`, chuỗi phụ thuộc bắc cầu `firebase@13.4.0 > @firebase/firestore-compat@0.4.18 > @firebase/firestore@4.20.0 > @grpc/grpc-js@1.9.16`) được xác minh **0** import trong `src/`/`worker/` và **0** xuất hiện trong cả `dist/` lẫn bundle Worker sinh từ `wrangler deploy --dry-run`. Ngoài kiểm tra `bun audit --json` fail-closed và hạn `2027-03-05`, `GL45-03` còn ràng buộc chặt **đúng phiên bản `1.9.16` và chuỗi bắc cầu trong `bun.lock`** (tự động fail nếu lockfile nâng version hoặc đổi dependency path mà chưa rà soát lại).
12. **Demo Mode có còn hoạt động nguyên vẹn để giảng viên trình diễn hoặc kiểm thử UI không?**  
    **Có.** `bun run build:demo`, `MockAuthService`, `MockDataService`, `MockDemoStore`, seed data (kể cả bộ 35 câu Dịch tễ học có bảng GFM Markdown) và chức năng Reset Demo Data vẫn hoạt động độc lập hoàn toàn (`0` phụ thuộc backend) và được kiểm chứng tự động qua `bun run test:e2e`.
13. **Những việc nào bắt buộc người vận hành phải tự hoàn tất để chuyển từ `READY FOR STAGING` sang `PUBLIC PRODUCTION LIVE`?**  
    Hoàn tất danh sách 10 bước ở Mục 3 dưới đây và các cổng `G-12` → `G-20` tại `docs/GO_LIVE_RELEASE_GATES.md` (chi tiết phụ thuộc bộ 100 câu xem tại `docs/QUESTION_BANK_100_STAGING_ACCEPTANCE.md`).

---

## 3. Checklist Hành động Bắt buộc cho Người Vận hành (Operator Action List)

1. *(Đã xác nhận `G-11 = PASS` tại Run `#23` trên `dcf66bc`)* — Sau khi người vận hành commit & push các bản hoàn thiện `GL-45` lên `main`, xác nhận Run CI kế tiếp giữ vững trạng thái xanh toàn phần; đồng thời có thể bắt đầu ngay bước cấp phát Staging (`G-12` → `G-14`).
2. Tạo Firebase Staging Project (`G-12`), bật **Google Sign-In**, thêm chính xác hostname đầy đủ `<worker-name>.<account-subdomain>.workers.dev` (tuyệt đối không dùng wildcard `*.workers.dev`).
3. Tạo Cloudflare D1 Staging (`tdyquiz-staging`) & triển khai theo `docs/STAGING_DEPLOYMENT_RUNBOOK.md` (giữ `namespace_id` `2001`–`2005` và `REQUIRE_RATE_LIMITS="true"`), chạy `bun run d1:migrate:staging`, nạp `INITIAL_OWNER_EMAIL` và chạy `bun run deploy:staging` (`G-13`, `G-14`).
4. Đăng nhập Google thật trên Staging, hoàn tất Owner Bootstrap, nhập và nghiệm thu bộ **100 câu hỏi** do người vận hành cung cấp theo đúng 20 bước tại `docs/QUESTION_BANK_100_STAGING_ACCEPTANCE.md` (`G-15`).
5. Chuẩn bị file `.dev.vars.staging.tokens.json` chứa đủ `50` / `100` / `150` tài khoản test Staging độc lập, chạy `bun run load:test:staging` (`LOAD_TEST_TARGET=staging`, `LOAD_TEST_CONFIRM=STAGING_ONLY`, `LOAD_TEST_STAGING_TOKENS_FILE`) (`G-16`) và đo số `Rows Written` thực tế trên D1 Analytics Staging để đối chiếu với mô hình `GL45-04`.
6. Tạo Firebase Production (`quiz.tdy.io.vn`) và D1 Production (`tdyquiz-prod`), cấu hình `wrangler.production.jsonc` (`namespace_id` `1001`–`1005` và `REQUIRE_RATE_LIMITS="true"`), nạp Worker Secret `INITIAL_OWNER_EMAIL` (`G-17`, `G-18`).
7. Tạo `.env.production-app.local`, chạy `bun run verify:config` và `bun run d1:migrate:remote`.
8. Chạy `bun run build:production && bun run verify:bundle:production`, kiểm tra DNS `quiz.tdy.io.vn` không có `CNAME` xung đột rồi chạy `bunx wrangler deploy --config wrangler.production.jsonc`.
9. Kiểm tra `GET /api/health` (`200`), `GET /api/ready` (`200`), headers bảo mật trên `/login`, đăng nhập bằng `INITIAL_OWNER_EMAIL` để hoàn tất One-Time Owner Bootstrap.
10. Thiết lập Khóa học, Lớp học, Giảng viên, Accept List, nhập ~500 câu hỏi và xuất bản sao lưu `.sql` đầu tiên (`docs/PRODUCTION_BACKUP_RESTORE_RUNBOOK.md`) trước khi mở cho sinh viên.

