# SỔ TAY PHÁT HÀNH PRODUCTION (`PRODUCTION_RELEASE_RUNBOOK` — `quiz.tdy.io.vn`)

- **Tài liệu liên quan:** `docs/STAGING_DEPLOYMENT_RUNBOOK.md`, `docs/PRODUCTION_DEPLOYMENT_RUNBOOK.md`, `docs/PRODUCTION_BACKUP_RESTORE_RUNBOOK.md`.
- **Nguyên tắc:** Không chạy thao tác triển khai Production khi chưa hoàn tất Staging Verification và sao lưu D1 (nếu database Production đã tồn tại).

---

## 1. Danh mục Kiểm tra Trước Phát hành (Pre-Release Gate)

1. Toàn bộ CI trên `main` (**GitHub Actions Run `#23`**: `https://github.com/rinaheart/tdyquiz-demo/actions/runs/47617440623`, commit `dcf66bca98269a645af548aa5ea75cd4682add50`) đã đạt **PASS** trên cả `Verify (ubuntu-latest)`, `Verify (windows-latest)` và `Browser E2E (ubuntu-24.04)` (**`Gate G-11 = PASS`** trong `docs/GO_LIVE_RELEASE_GATES.md`):
   - `bun run lint` (`0` lỗi TypeScript)
   - `bun run verify:config` & `bun run verify:staging:config`
   - `bun run verify:audit` (fail-closed `bun audit --json` gắn đúng version `bun.lock` + quét Wrangler dry-run Worker bundle)
   - `bun run d1:migrate:local` & `bun run test`
   - `LOAD_TEST_STUDENTS=15 bun run load:test:local`
   - `bun run restore:drill:local`
   - `bun run build:staging && bun run verify:bundle:production`
   - `bun run build:production && bun run verify:bundle:production`
   - `bun run build:demo && bun run smoke:worker`
   - `bun run test:e2e` (`Browser E2E (ubuntu-24.04)`)
2. Môi trường **Staging** riêng biệt (`wrangler.staging.jsonc`) đã được triển khai (`G-12`–`G-15`), chạy `load:test:staging` ở mức tải mục tiêu (`50 / 100 / 150` CCU) (`G-16`), và xác nhận không có lỗi `5xx`/D1 overload.
3. Đã cấu hình đầy đủ Firebase Auth (**Google Sign-In**, Authorized Domain `quiz.tdy.io.vn`), D1 `tdyquiz-prod`, `wrangler.production.jsonc`, `.env.production-app.local`, và Worker secret `INITIAL_OWNER_EMAIL`.

---

## 2. Trình tự Cắt chuyển Phát hành (Cutover Sequence)

1. **Sao lưu D1 Production (nếu nâng cấp hệ thống đang chạy):**
   ```bash
   bunx wrangler d1 export tdyquiz-prod --remote \
     --output="./backups/pre-release-$(date +%Y%m%d-%H%M%S).sql" \
     --config wrangler.production.jsonc
   ```
2. **Kiểm tra cấu hình triển khai Production:**
   ```bash
   bun run verify:config
   ```
   *(Phải trả `"status": "PASS"` cho cả `wrangler.production.jsonc` và `public/_headers`).*
3. **Áp dụng D1 Migrations (`0001` → `0004`):**
   ```bash
   bunx wrangler d1 migrations list tdyquiz-prod --remote --config wrangler.production.jsonc
   bun run d1:migrate:remote
   ```
4. **Build Production Bundle & Quét Cô lập:**
   ```bash
   bun run build:production
   bun run verify:bundle:production
   ```
   *(Xác nhận `sourceMapFilesCount: 0`, `violations: []`, và `dist/_headers` đã tồn tại).*
5. **Deploy lên Custom Domain `https://quiz.tdy.io.vn`:**
   ```bash
   bunx wrangler deploy --config wrangler.production.jsonc
   ```

---

## 3. Kiểm tra Sau Phát hành (Post-Deploy Smoke Verification)

1. **Probe hệ thống:**
   ```bash
   curl -i https://quiz.tdy.io.vn/api/health
   curl -i https://quiz.tdy.io.vn/api/ready
   curl -sI https://quiz.tdy.io.vn/login
   ```
   - `/api/health` -> `200`, `{"ok":true}`.
   - `/api/ready` -> `200`, `"ready":true`, `"infrastructureReady":true`, `"presentTablesCount":22`, `"presentTriggersCount":7`, không chứa `missingTables`/`missingTriggers`.
   - `/login` -> Có đủ `X-Content-Type-Options: nosniff`, `X-Frame-Options: DENY`, `Cross-Origin-Opener-Policy: same-origin-allow-popups`, `Content-Security-Policy`, `Strict-Transport-Security: max-age=31536000`.
2. **Kiểm thử luồng thật trên trình duyệt (`https://quiz.tdy.io.vn/login`):**
   - Xác nhận không có banner `DEMO MODE`.
   - Đăng nhập bằng Google với tài khoản khớp `INITIAL_OWNER_EMAIL` và hoàn tất One-Time Owner Bootstrap (`/api/auth/bootstrap-owner`).
   - Thiết lập Khóa học, Lớp học, Giảng viên, Accept List, và nhập thử câu hỏi CSV/JSON.
   - Kiểm thử 1 tài khoản sinh viên mẫu: làm bài -> đợi `> 2000ms` thấy `Đã lưu` -> tải lại trang xác nhận còn lựa chọn -> nộp bài -> xem kết quả.

---

## 4. Tiêu chí & Quy trình Rollback

### Kích hoạt Rollback ngay khi có một trong các dấu hiệu:
- `/api/ready` trả `503` hoặc `/api/health` lỗi liên tục sau deploy.
- Tỷ lệ lỗi `5xx` vượt `> 1%` hoặc lỗi xác thực Google Sign-In hàng loạt do sai `FIREBASE_PROJECT_ID` / CSP / COOP.
- Phát hiện sai lệch dữ liệu chấm điểm hoặc hỏng quyền truy cập lớp học.

### Các bước Rollback:
1. **Rollback Worker Deployment (Code + Static Assets):**
   ```bash
   bunx wrangler deployments list --config wrangler.production.jsonc
   bunx wrangler rollback <PREVIOUS_VERSION_ID> --config wrangler.production.jsonc
   ```
2. **Rollback Database (nếu sự cố có thay đổi dữ liệu hoặc schema):**
   - Thực hiện theo `docs/PRODUCTION_BACKUP_RESTORE_RUNBOOK.md` (Mục 3 — D1 Time Travel hoặc Mục 4 — Restore từ file `pre-release-*.sql`).
3. Kiểm tra lại `/api/health`, `/api/ready` và nhật ký `wrangler tail`.

---

## 5. Khuyến nghị Quản trị Nhánh & Bảo vệ Phát hành (`GL45-06`)

- **Hiện trạng xác minh trên GitHub:** Nhánh `main` hiện có trạng thái **`protected: false`** (không bắt buộc check trạng thái hoặc chặn force-push ở cấp GitHub Branch Protection). Quy trình làm việc hiện tại của nhóm vận hành là thao tác trực tiếp trên `main`.
- **Khuyến nghị kiểm soát trước Production Go-Live *(không chặn việc triển khai Staging hiện tại)*:**
  1. **Giữ nguyên mô hình làm việc trên `main`** nhưng bật GitHub Branch Protection tối thiểu cho `main`:
     - Chặn force-push (`Allow force pushes: false`) và chặn xóa nhánh `main`.
     - Khai báo **Required status checks** bắt buộc 3 job CI:
       - `Verify (ubuntu-latest)`
       - `Verify (windows-latest)`
       - `Browser E2E (ubuntu-24.04)`
  2. **Giữ cổng triển khai thủ công (Manual Operator Gates):** Tiếp tục yêu cầu người vận hành tự chạy tường minh `d1:migrate:staging`, `deploy:staging`, `d1:migrate:remote` và `wrangler deploy --config wrangler.production.jsonc` cùng kiểm chứng `G-11` → `G-20`. **Tuyệt đối không bật tự động deploy lên Production (`quiz.tdy.io.vn`) mỗi khi push vào `main`.**
  3. **Bảo toàn bí mật ngoại biên:** Không lưu `wrangler.staging.jsonc`, `wrangler.production.jsonc`, `.env.production-app.local`, hay `.dev.vars.staging.tokens.json` vào Git hoặc GitHub Actions Secrets nếu chưa có chính sách Environment Approval riêng biệt.
