# BÁO CÁO SẴN SÀNG GO-LIVE (`GO_LIVE_READINESS_REPORT`)

- **Ứng dụng:** TdyQuiz (`https://quiz.tdy.io.vn`)
- **Nhánh làm việc:** `main` (Baseline đã xác minh trên GitHub Actions Run `#19` — `47514875395`: commit `5a416f3b9d4e894c62050d3dcb7abca5c167f5be`, `ubuntu-latest` PASS & `windows-latest` PASS; bổ sung toàn bộ bản vá Phase `GL-43`)
- **Kiến trúc:** Firebase Auth (Spark) + Cloudflare Workers (`ASSETS` + Worker API) + Cloudflare D1 (`22` bảng + `7` triggers, migrations `0001`–`0004`)
- **Kết luận Tổng thể (Final Verdicts):**
  - **`READY FOR STAGING — CONDITIONAL GO`**
  - **`NO-GO FOR PUBLIC PRODUCTION UNTIL REAL STAGING GATES PASS`**
  *(Toàn bộ mã nguồn, cô lập `namespace_id` Rate Limit giữa Staging `2001..2005` và Production `1001..1005`, NAT-safe per-UID `/api/auth/session` rate limiting, fail-closed `503` khi thiếu binding bắt buộc, `confirmBootstrap: true` trên Owner Bootstrap, bộ kiểm thử đơn vị/tích hợp D1 local, kiểm thử trình duyệt tự động có thể tái lập `bun run test:e2e`, và bộ tài liệu vận hành đã hoàn tất. Chưa được phép mở `PUBLIC PRODUCTION LIVE` cho tới khi người vận hành cấp phát hạ tầng Staging/Production thật và vượt qua đầy đủ các cổng `G-13` → `G-20` trong `docs/GO_LIVE_RELEASE_GATES.md`).*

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
| 11 | **Production & Staging Bundle Isolation + Dependency Guard** | **READY** | `build:staging` + `build:production` + `verify:bundle:production` (`0` sourcemaps, `0` sentinels kể cả `@grpc/grpc-js` & `firebase/firestore`) + `bun run verify:audit`. |
| 12 | **Local Concurrency & Restore Drill** | **READY (Local)** | `LOAD_TEST_STUDENTS=15/30/50 bun run load:test:local` (`0` errors) + `restore:drill:local` (`22` bảng, `7` triggers). |
| 13 | **Automated Reproducible Browser E2E (`bun run test:e2e`)** | **READY (Local & CI)** | `tests/e2e/browserE2e.ts` kiểm chứng tự động Demo Mode, Production Local Worker + D1 (5 vai trò), Security Invariants, Offline Queue & Mobile `390x844` (`0px` overflow). |
| 14 | **CI/CD Workflow & Bộ Tài liệu Vận hành (`GO_LIVE_RELEASE_GATES.md`)** | **READY (Baseline Run #19 PASS; GL-43 Ready for Push)** | Run `#19` (`47514875395`) đã PASS trên `5a416f3b9d4e894c62050d3dcb7abca5c167f5be`; `.github/workflows/ci.yml` đã tích hợp thêm `verify:audit`, `build:staging` và job `browser-e2e`. |
| 15 | **Hạ tầng Remote (Firebase, D1 Remote, Staging Load 50/100/150, `quiz.tdy.io.vn`)** | **PENDING OPERATOR** | Thuộc thao tác triển khai trực tiếp của người vận hành theo 20 cổng `G-01` → `G-20` tại `docs/GO_LIVE_RELEASE_GATES.md`. |

---

## 2. Trả lời 13 Câu hỏi Thẩm định Go-Live

1. **Ứng dụng đã sẵn sàng chạy trên Domain `https://quiz.tdy.io.vn` chưa?**  
   **`READY FOR STAGING — CONDITIONAL GO` / `NO-GO FOR PUBLIC PRODUCTION UNTIL REAL STAGING GATES PASS`.** Toàn bộ mã nguồn Frontend, Worker API, `public/_headers`, cấu hình Custom Domain (`custom_domain: true`), kiểm thử local/E2E và tài liệu vận hành đã hoàn thiện; người vận hành cần thực thi tuần tự các cổng Staging (`G-13`..`G-16`) trước khi mở Production (`G-17`..`G-20`).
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
9. **Hạn mức D1 Free Tier (`100.000` rows written/ngày, `5.000.000` rows read/ngày) và Workers Free (`100.000` req/ngày) có đủ cho 100 / 300 / 500 sinh viên/ngày không?**  
   **Đủ cho quy mô 100 – 300 sinh viên/ngày (36,9% – 55,4% D1 writes ở 300 SV).** Ở quy mô **500 sinh viên/ngày**, kịch bản trung bình (~61,5% D1 writes) vẫn trong hạn mức nhưng kịch bản cao điểm (3 lượt làm bài × 20 câu = 1.500 lượt/ngày) sẽ chạm ~**92,3%** ngân sách D1 writes/ngày, nên bắt buộc theo dõi sát hoặc nâng lên Workers Paid ($5/tháng) theo mô hình định lượng tại `docs/PRODUCTION_MONITORING_RUNBOOK.md`.
10. **HTTP Security Headers (`CSP`, `COOP`, `HSTS`) có tương thích với Firebase Google Sign-In Popup không?**  
    **Có.** `public/_headers` cấu hình `Cross-Origin-Opener-Policy: same-origin-allow-popups`, whitelist đủ domain Firebase/Google Auth trong `CSP`, và giữ `Strict-Transport-Security: max-age=31536000`; `verify:bundle:production` bắt buộc `dist/_headers` tồn tại.
11. **Phụ thuộc `npm`/`bun` có lỗ hổng bảo mật mức High/Critical nào ảnh hưởng tới runtime không?**  
    **Không ảnh hưởng tới runtime, và đã được khóa bằng cổng CI tự động `bun run verify:audit`.** Hai advisory của `@grpc/grpc-js@1.9.15` (`GHSA-m9gg-hp2v-232j` mức `high`, `GHSA-f596-whhp-79r4` mức `low`, phụ thuộc bắc cầu của `@firebase/firestore`) được xác minh là không bao giờ được import trong `src/`/`worker/` và bị loại bỏ 100% khỏi `dist/`. Bất kỳ advisory mới nào hoặc khi quá hạn rà soát (`2027-03-05`) sẽ làm `bun run verify:audit` fail ngay trên CI.
12. **Demo Mode có còn hoạt động nguyên vẹn để giảng viên trình diễn hoặc kiểm thử UI không?**  
    **Có.** `bun run build:demo`, `MockAuthService`, `MockDataService`, `MockDemoStore`, seed data (kể cả bộ 35 câu Dịch tễ học có bảng GFM Markdown) và chức năng Reset Demo Data vẫn hoạt động độc lập hoàn toàn (`0` phụ thuộc backend) và được kiểm chứng tự động qua `bun run test:e2e`.
13. **Những việc nào bắt buộc người vận hành phải tự hoàn tất để chuyển từ `READY FOR STAGING — CONDITIONAL GO` sang `PUBLIC PRODUCTION LIVE`?**  
    Hoàn tất danh sách 10 bước ở Mục 3 dưới đây và 20 cổng kiểm soát tại `docs/GO_LIVE_RELEASE_GATES.md`.

---

## 3. Checklist Hành động Bắt buộc cho Người Vận hành (Operator Action List)

1. Commit & push các thay đổi Phase `GL-43` lên nhánh `main` trên GitHub để xác nhận CI Run mới (`ubuntu-latest`, `windows-latest`, và job `browser-e2e`) đạt PASS.
2. Tạo Firebase Project, bật **Google Sign-In**, thêm Authorized Domain `quiz.tdy.io.vn` và tên miền đầy đủ `<worker-name>.<account-subdomain>.workers.dev` (ví dụ `tdyquiz-staging.<subdomain>.workers.dev`; **không** nhập ký tự đại diện `*.workers.dev` vì Firebase Console không hỗ trợ wildcard).
3. Tạo Cloudflare D1 Staging (`tdyquiz-staging`) & triển khai theo `docs/STAGING_DEPLOYMENT_RUNBOOK.md` (giữ `namespace_id` `2001`–`2005` và `REQUIRE_RATE_LIMITS="true"`), chạy `bun run d1:migrate:staging`.
4. Tạo đủ `50` / `100` / `150` tài khoản test Staging độc lập và chạy `bun run load:test:staging` để nghiệm thu các ngưỡng định lượng p95 tại `docs/GO_LIVE_RELEASE_GATES.md` (`G-15`, `G-16`).
5. Tạo Cloudflare D1 Production (`tdyquiz-prod`), sao chép `wrangler.production.jsonc.example` thành `wrangler.production.jsonc` (giữ `namespace_id` `1001`–`1005` và `REQUIRE_RATE_LIMITS="true"`), điền `database_id` và `FIREBASE_PROJECT_ID`.
6. Thiết lập Worker Secret `INITIAL_OWNER_EMAIL` bằng `bunx wrangler secret put INITIAL_OWNER_EMAIL --config wrangler.production.jsonc`.
7. Tạo `.env.production-app.local` với 6 biến Firebase Web App công khai, chạy `bun run verify:config` và `bun run d1:migrate:remote`.
8. Chạy `bun run build:production && bun run verify:bundle:production`, kiểm tra DNS `quiz.tdy.io.vn` không có `CNAME` xung đột rồi chạy `bunx wrangler deploy --config wrangler.production.jsonc`.
9. Kiểm tra `GET /api/health` (`200`), `GET /api/ready` (`200`), headers bảo mật trên `/login`, đăng nhập bằng `INITIAL_OWNER_EMAIL` để hoàn tất One-Time Owner Bootstrap.
10. Thiết lập Khóa học, Lớp học, Giảng viên, Accept List, nhập ~500 câu hỏi và xuất bản sao lưu `.sql` đầu tiên (`docs/PRODUCTION_BACKUP_RESTORE_RUNBOOK.md`) trước khi mở cho sinh viên.

