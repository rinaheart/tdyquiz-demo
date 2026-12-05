# SỔ TAY SAO LƯU & PHỤC HỒI D1 PRODUCTION (`PRODUCTION_BACKUP_RESTORE_RUNBOOK`)

- **Cơ sở dữ liệu mục tiêu:** Cloudflare D1 `tdyquiz-prod` (`22` bảng + `7` triggers, migrations `0001`–`0004`)
- **Cấu hình cục bộ:** `wrangler.production.jsonc` (không commit lên Git; tạo từ `wrangler.production.jsonc.example`)
- **Mục tiêu khôi phục tham khảo (MVP Free Tier):**
  - **RPO (Point-in-Time qua D1 Time Travel):** Mức phút / từng bookmark giao dịch trong cửa sổ lưu giữ của Cloudflare D1 (tối đa 7 ngày trên gói Workers Free).
  - **RPO (Bản xuất `.sql` dài hạn):** Theo chu kỳ xuất thủ công/tự động (khuyến nghị: trước mỗi lần migrate/deploy và tối thiểu 1 lần/tuần vào thư mục `backups/` đã `.gitignore` + lưu bản sao ngoại tuyến).
  - **RTO (Mục tiêu thời gian khôi phục):** `< 15 phút` cho rollback Time Travel; `< 30 phút` cho phục hồi từ file `.sql` đã xuất.

---

## 1. Chiến lược Sao lưu 2 Tầng

| Tầng | Cơ chế | Phạm vi giữ | Mục đích |
|---|---|---|---|
| **Tầng 1 (Tức thời)** | **Cloudflare D1 Time Travel** | 7 ngày gần nhất (Workers Free) | Khôi phục nhanh khi xóa nhầm, nhập sai dữ liệu hoặc lỗi logic mới phát sinh trong tuần. |
| **Tầng 2 (Dài hạn)** | **`wrangler d1 export --remote`** | Lưu trữ ngoài Cloudflare (ngoại tuyến / kho lưu trữ riêng có mã hóa) | Lưu vết qua nhiều học kỳ, phục vụ đối chiếu kiểm toán và bảo vệ trước sự cố vượt quá 7 ngày. |

---

## 2. Quy trình Sao lưu Thủ công (`Export .sql`)

Chạy **bắt buộc** trước mỗi đợt: (a) chạy migration D1 mới, (b) nhập hàng loạt ngân hàng câu hỏi quy mô lớn, hoặc (c) định kỳ cuối tuần trong học kỳ:

```bash
mkdir -p backups
bunx wrangler d1 export tdyquiz-prod \
  --remote \
  --output="./backups/tdyquiz-prod-$(date +%Y%m%d-%H%M%S).sql" \
  --config wrangler.production.jsonc
```

- Thư mục `backups/*.sql` đã được đưa vào `.gitignore` — tuyệt đối **không** commit hoặc push dữ liệu người dùng thật lên Git.
- Kiểm tra nhanh kích thước file vừa xuất (> 0 bytes) và sao lưu thêm một bản ra ổ lưu trữ riêng được kiểm soát quyền truy cập.

---

## 3. Quy trình Phục hồi qua D1 Time Travel (Sự cố <= 7 ngày)

1. Xác định mốc thời gian trước khi sự cố xảy ra (UTC ISO-8601) và lấy bookmark:
   ```bash
   bunx wrangler d1 time-travel info tdyquiz-prod \
     --timestamp="2026-12-05T04:00:00Z" \
     --config wrangler.production.jsonc
   ```
2. Xuất một bản chụp hiện trạng hiện tại trước khi ghi đè (`pre-restore snapshot`) để có thể hoàn tác nếu chọn nhầm bookmark:
   ```bash
   bunx wrangler d1 export tdyquiz-prod \
     --remote \
     --output="./backups/pre-restore-$(date +%Y%m%d-%H%M%S).sql" \
     --config wrangler.production.jsonc
   ```
3. Thực thi khôi phục về bookmark đã xác minh:
   ```bash
   bunx wrangler d1 time-travel restore tdyquiz-prod \
     --bookmark="<BOOKMARK_ID>" \
     --config wrangler.production.jsonc
   ```
4. Kiểm tra lại sau phục hồi (`Post-Restore Verification`):
   - `curl -i https://quiz.tdy.io.vn/api/ready` phải trả `200 OK`, `presentTablesCount: 22`, `presentTriggersCount: 7`.
   - Kiểm tra toàn vẹn khóa ngoại và số dòng quan trọng:
     ```bash
     bunx wrangler d1 execute tdyquiz-prod --remote --config wrangler.production.jsonc \
       --command "PRAGMA foreign_key_check; SELECT COUNT(*) AS users FROM app_users; SELECT COUNT(*) AS attempts FROM attempts;"
     ```

---

## 4. Quy trình Diễn tập & Phục hồi từ File `.sql`

### 4.1. Diễn tập tự động trên D1 Local (Không ảnh hưởng Remote)
```bash
bun run restore:drill:local
```
Kiểm chứng đồng thời:
- Đường nâng cấp `0001+0002 -> 0003 -> 0004` và `0001+0002+0003 -> 0004`.
- Đủ **22 bảng**, **7 SQLite triggers**, `0` vi phạm `PRAGMA foreign_key_check`.
- Trigger bảo vệ `system_settings` (`owner_bootstrapped` bất biến) và `audit_logs` (append-only) hoạt động sau khi restore.

### 4.2. Phục hồi trên D1 Remote từ File `.sql` (Khi sự cố > 7 ngày hoặc tạo DB mới)
1. Tạo database D1 mới (tránh ghi đè mù lên DB đang hỏng trước khi kiểm chứng):
   ```bash
   bunx wrangler d1 create tdyquiz-prod-restored
   ```
2. Nạp bản sao lưu `.sql` vào DB mới:
   ```bash
   bunx wrangler d1 execute tdyquiz-prod-restored \
     --remote \
     --file="./backups/<BACKUP_FILE>.sql"
   ```
3. Kiểm tra `PRAGMA foreign_key_check;` và số lượng bảng (`22`), triggers (`7`) trên DB mới.
4. Cập nhật `database_name` / `database_id` trong `wrangler.production.jsonc` và chạy `bunx wrangler deploy --config wrangler.production.jsonc`.
5. Kiểm tra `/api/ready`, `/api/health` và đăng nhập kiểm chứng một lượt trên `https://quiz.tdy.io.vn`.
