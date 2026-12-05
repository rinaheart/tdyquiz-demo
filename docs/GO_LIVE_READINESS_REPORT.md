# BÁO CÁO SẴN SÀNG GO-LIVE (`GO_LIVE_READINESS_REPORT`)

- **Ứng dụng:** TdyQuiz (`https://quiz.tdy.io.vn`)
- **Nhánh làm việc:** `main`
- **Kiến trúc:** Firebase Auth (Spark) + Cloudflare Workers (`ASSETS` + Worker API) + Cloudflare D1 (`22` bảng + `7` triggers, migrations `0001`–`0004`)
- **Kết luận Tổng thể (Final Verdict):** **`CONDITIONAL GO`**
  *(Toàn bộ mã nguồn, lớp bảo mật, cấu hình mẫu Production/Staging, kiểm thử đơn vị/tích hợp D1 local, kiểm thử chịu tải cục bộ Miniflare, kiểm thử trình duyệt thực tế và bộ tài liệu vận hành đã hoàn tất ở mức sẵn sàng triển khai. Chưa chuyển sang `GO` tuyệt đối vì các thao tác cấp phát tài nguyên từ xa trên Firebase/Cloudflare, migration remote, kiểm thử tải Staging từ xa `50/100/150 CCU`, và cấu hình secret thật là thao tác bắt buộc thuộc về người vận hành).*

---

## 1. Bảng Trạng thái 15 Phân hệ Cốt lõi

| # | Phân hệ | Trạng thái | Ghi chú & Bằng chứng |
|---|---|---|---|
| 1 | **Xác thực Firebase JWT (11 fields / 10 checks)** | **READY** | `worker/auth/firebaseTokenVerifier.ts`, JWKS cache `Cache-Control` + rotation cooldown `30s` (`firebaseTokenVerifier.test.ts`). |
| 2 | **One-Time Owner Bootstrap & Session Read-Only** | **READY** | `GET /api/auth/session` 100% read-only; `POST /api/auth/bootstrap-owner` atomic batch + trigger guard (`d1AuthIntegration.test.ts`). |
| 3 | **Schema & Migrations D1 (`0001`–`0004`)** | **READY** | `22` bảng + `7` triggers, đường dẫn clean & upgrade xác minh qua `restore:drill:local` (`0` FK violations). |
| 4 | **Quản lý Lớp, Accept List & Access Request Concurrency** | **READY** | `decision_nonce` single-winner claim, `block_scope='global'`, bulk cap `500`, `revoke-sessions` (`phaseC0Hardening.test.ts`, `goLiveHardening.test.ts`). |
| 5 | **Ngân hàng Câu hỏi Scoped & Import Chunking + SQL Fencing** | **READY** | Option B teacher scope, chunk `<= 40`, SHA-256 verification, SQL lease fencing `30s` (`phaseC02ImportLease.test.ts`). |
| 6 | **Sinh đề, Ẩn Đáp án & Server-Side Grading Policy** | **READY** | Đáp án ẩn khỏi `in_progress`, `passThresholdPercent` khóa theo `topics`, số nguyên chính xác (`d1BusinessIntegration.test.ts`). |
| 7 | **Finalization Lease (`30s`) & Idempotent Submit** | **READY** | `submission_lease_token` chống stale worker, `409 ATTEMPT_FINALIZING` + `Retry-After: 3` (`d1BusinessIntegration.test.ts`). |
| 8 | **Autosave `2000ms` + IndexedDB Offline Queue theo `userId`** | **READY** | `src/utils/autosave.ts` + `src/utils/autosaveQueue.ts` + `AttemptPage.tsx` + `providers.tsx` (`autosaveQueue.test.ts`). |
| 9 | **Rate Limiting (`[[ratelimits]]`) & Streaming `413` Body Guard** | **READY** | 5 Cloudflare bindings + fallback Miniflare/test + `128 KiB`/`512 KiB` streaming guard (`rateLimit.ts`, `requestBody.ts`, `goLiveHardening.test.ts`). |
| 10 | **HTTP Security Headers (`public/_headers`) & Same-Origin** | **READY** | `CSP`, `COOP: same-origin-allow-popups`, `HSTS: max-age=31536000`, `XFO: DENY`, `nosniff`, kiểm chứng qua `wrangler dev --local` + Chromium. |
| 11 | **Production Bundle Isolation & Demo Mode Independence** | **READY** | `build:production` + `verify:bundle:production` (`0` sourcemaps, `0` sentinels); `build:demo` giữ nguyên 100% Mock + Reset Demo Data. |
| 12 | **Local Concurrency & Restore Drill** | **READY (Local)** | `LOAD_TEST_STUDENTS=15/30/50 bun run load:test:local` (`0` errors) + `restore:drill:local` (`22` bảng, `7` triggers). |
| 13 | **Browser E2E & Responsive Mobile (`playwright-cli`)** | **READY (Local)** | Verified Desktop `1440x900` & Mobile `390x844` (`0` overflow, `0` console/page errors) cho cả Demo E2E và Production Worker local. |
| 14 | **CI/CD Workflow & Bộ Tài liệu Vận hành** | **CONDITIONAL (Pending Push)** | `.github/workflows/ci.yml` đã cập nhật; cần push lên GitHub để xác nhận CI Run trên `ubuntu-latest` & `windows-latest`. |
| 15 | **Hạ tầng Remote (Firebase, D1 Remote, Staging Load 50/100/150, `quiz.tdy.io.vn`)** | **PENDING OPERATOR** | Thuộc thao tác triển khai trực tiếp của người vận hành bằng tài khoản Firebase & Cloudflare thật. |

---

## 2. Trả lời 13 Câu hỏi Thẩm định Go-Live

1. **Ứng dụng đã sẵn sàng chạy trên Domain `https://quiz.tdy.io.vn` chưa?**  
   **Sẵn sàng có điều kiện (`CONDITIONAL GO`).** Toàn bộ mã nguồn Frontend, Worker API, `public/_headers`, cấu hình Custom Domain (`custom_domain: true`), kiểm thử local và tài liệu vận hành đã hoàn thiện; chỉ còn các bước cấp phát tài nguyên thật trên Firebase/Cloudflare của người vận hành.
2. **Xác thực Firebase ID Token có lỗ hổng chấp nhận provider lạ hoặc email chưa xác minh không?**  
   **Không.** `firebaseTokenVerifier.ts` kiểm tra đủ `11` fields/parameters (`alg='RS256'`, `kid` qua JWKS, `iss`, `aud`, `exp`, `iat`, `auth_time`, `sub`, `email`, `email_verified===true`, `firebase.sign_in_provider==='google.com'`), tôn trọng `Cache-Control` và khóa `min_valid_auth_time`.
3. **Cơ chế One-Time Owner Bootstrap có nguy cơ race condition hoặc tự mở khóa tài khoản bị chặn không?**  
   **Không.** Đã tách `GET /api/auth/session` (read-only) khỏi `POST /api/auth/bootstrap-owner` (write-intent), dùng chuỗi `db.batch()` kiểm tra `changes() = 1` + trigger `system_settings` + chặn tuyệt đối tài khoản `blocked` và không bao giờ cấp lại Owner sau khi thu hồi.
4. **Đáp án đúng và giải thích có thể bị lộ khi sinh viên đang làm bài không?**  
   **Không.** Ngân hàng câu hỏi Production không nằm trong bundle client (`verify:bundle:production` quét `0` sentinels); `POST /api/attempts` và `GET /api/attempts/:attemptId` chỉ trả `StudentQuestionPayload`; hàng đợi IndexedDB chỉ lưu lựa chọn (`selectedOptionId`), tuyệt đối không lưu đáp án đúng hay điểm.
5. **Sinh viên hoặc giảng viên có thể tự sửa `passThresholdPercent` hoặc thao tác vượt phạm vi lớp không?**  
   **Không.** `passThresholdPercent` chỉ lấy từ `topics.default_pass_threshold_percent` ở server (client gửi lên bị `400`); giảng viên bị ràng buộc phạm vi `classes.owner_teacher_id` ở cả Allowlist, duyệt `access_requests` (kể cả `overrideClassId`) và Question Bank (Option B).
6. **Autosave khi mất mạng tạm thời hoặc nhấn đúp Nộp bài có làm mất bài hay chấm sai không?**  
   **Không.** `AutosaveCoordinator` (debounce `2000ms`) kết hợp hàng đợi IndexedDB phân tách theo `userId`, kiểm soát revision đơn điệu ở cả SQL (`WHERE excluded.revision > attempt_responses.revision AND submission_started_at IS NULL`) và `POST /api/attempts/:attemptId/submit` dùng atomic finalization lease `30s`.
7. **Import câu hỏi hàng loạt có an toàn với giới hạn Cloudflare Worker/D1 và lỗi mạng giữa chừng không?**  
   **Có.** Client chia chunk `<= 40` câu/request gắn `idempotencyKey`; server tính SHA-256 `payload_sha256`, rào chặn từng sub-batch 8 câu bằng SQL lease fencing (`DEFAULT_IMPORT_CHUNK_CLAIM_TTL_MS = 30_000` ms), cập nhật job nguyên tử và phục hồi chính xác các dòng chưa ghi khi retry cùng nội dung (`409 CHUNK_PAYLOAD_MISMATCH` nếu đổi nội dung).
8. **Hệ thống có bảo vệ chống spam API và payload quá khổ trên Free Tier không?**  
   **Có.** Áp dụng 5 Cloudflare Rate Limiting bindings (`[[ratelimits]]`) + fallback local trả `429 Retry-After` và streaming request body limit `128 KiB` / `512 KiB` trả `413 PAYLOAD_TOO_LARGE` trên mọi đường ghi JSON (bao gồm `POST /api/auth/bootstrap-owner`).
9. **Hạn mức D1 Free Tier (`100.000` rows written/ngày) có đủ cho ~300 sinh viên không?**  
   **Đủ trong điều kiện sử dụng học tập bình thường.** Việc nâng autosave debounce lên `2000ms` giúp giảm đáng kể số lượt ghi lặp lại khi đổi đáp án nhanh; ngày cao điểm ~900 lượt làm bài vẫn nằm dưới ngưỡng Free Tier, kèm quy trình giám sát ở `docs/PRODUCTION_MONITORING_RUNBOOK.md`.
10. **HTTP Security Headers (`CSP`, `COOP`, `HSTS`) có tương thích với Firebase Google Sign-In Popup không?**  
    **Có.** `public/_headers` cấu hình `Cross-Origin-Opener-Policy: same-origin-allow-popups`, whitelist đủ domain Firebase/Google Auth trong `CSP`, và giữ `Strict-Transport-Security: max-age=31536000` (không ép `includeSubDomains`/`preload`); đã kiểm chứng thực tế qua `wrangler dev --local` và Chromium headless (`0` lỗi console).
11. **Phụ thuộc `npm`/`bun` có lỗ hổng bảo mật mức High/Critical nào ảnh hưởng tới runtime không?**  
    `bun audit --audit-level=high` báo 1 advisory mức `high` trên `@grpc/grpc-js@1.9.16` (phụ thuộc bắc cầu của `@firebase/firestore` bên trong gói `firebase@13.4.0`). TdyQuiz chỉ sử dụng `firebase/app` và `firebase/auth`, không import Firestore/gRPC, và quá trình bundle Vite tree-shaking loại bỏ hoàn toàn `@firebase/firestore` / `@grpc/grpc-js` khỏi `dist/`. Bước `bun audit` được cấu hình advisory trên CI để tiếp tục theo dõi khi upstream cập nhật.
12. **Demo Mode có còn hoạt động nguyên vẹn để giảng viên trình diễn hoặc kiểm thử UI không?**  
    **Có.** `bun run build:demo`, `MockAuthService`, `MockDataService`, `MockDemoStore`, seed data và chức năng Reset Demo Data vẫn hoạt động độc lập hoàn toàn (`0` phụ thuộc backend) và được kiểm chứng qua E2E Playwright (`0` lỗi console/mobile overflow).
13. **Những việc nào bắt buộc người vận hành phải tự hoàn tất để chuyển từ `CONDITIONAL GO` sang Live Production?**  
    Hoàn tất danh sách 10 bước ở Mục 3 dưới đây (không AI hay kịch bản local nào được phép tự thực thi thay).

---

## 3. Checklist Hành động Bắt buộc cho Người Vận hành (Operator Action List)

1. Commit & push nhánh `main` lên GitHub để xác nhận CI Run mới (`ubuntu-latest` + `windows-latest`) đạt PASS.
2. Tạo Firebase Project, bật **Google Sign-In**, thêm Authorized Domain `quiz.tdy.io.vn` (và `*.workers.dev` nếu test staging).
3. Tạo Cloudflare D1 Staging (`tdyquiz-staging`) & triển khai theo `docs/STAGING_DEPLOYMENT_RUNBOOK.md`, chạy `bun run d1:migrate:staging`.
4. Tạo đủ `50` / `100` / `150` tài khoản test Staging độc lập và chạy `bun run load:test:staging` để nghiệm thu tải thực tế trên mạng Cloudflare.
5. Tạo Cloudflare D1 Production (`tdyquiz-prod`), sao chép `wrangler.production.jsonc.example` thành `wrangler.production.jsonc`, điền `database_id` và `FIREBASE_PROJECT_ID`.
6. Thiết lập Worker Secret `INITIAL_OWNER_EMAIL` bằng `bunx wrangler secret put INITIAL_OWNER_EMAIL --config wrangler.production.jsonc`.
7. Tạo `.env.production-app.local` với 6 biến Firebase Web App công khai, chạy `bun run verify:config` và `bun run d1:migrate:remote`.
8. Chạy `bun run build:production && bun run verify:bundle:production`, kiểm tra DNS `quiz.tdy.io.vn` không có `CNAME` xung đột rồi chạy `bunx wrangler deploy --config wrangler.production.jsonc`.
9. Kiểm tra `GET /api/health` (`200`), `GET /api/ready` (`200`), headers bảo mật trên `/login`, đăng nhập bằng `INITIAL_OWNER_EMAIL` để hoàn tất One-Time Owner Bootstrap.
10. Thiết lập Khóa học, Lớp học, Giảng viên, Accept List, nhập ~500 câu hỏi và xuất bản sao lưu `.sql` đầu tiên (`docs/PRODUCTION_BACKUP_RESTORE_RUNBOOK.md`) trước khi mở cho sinh viên.
