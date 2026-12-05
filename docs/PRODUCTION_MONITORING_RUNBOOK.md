# SỔ TAY GIÁM SÁT & CẢNH BÁO PRODUCTION (`PRODUCTION_MONITORING_RUNBOOK`)

- **Mục tiêu:** Phát hiện sớm nghẽn hạn mức Free Tier Cloudflare Workers/D1, bất thường xác thực Firebase Auth, lỗi `429`/`413`/`5xx` và đảm bảo uptime trên `https://quiz.tdy.io.vn`.

---

## 1. Các Điểm Kiểm tra Sức khỏe (Health & Readiness Endpoints)

| Endpoint | Mục đích | Phản hồi Bình thường | Hành động khi Bất thường |
|---|---|---|---|
| `GET /api/health` | Liveness của Cloudflare Worker | `200`, `{"ok":true}` | Kiểm tra Worker deployment logs và trạng thái Custom Domain `quiz.tdy.io.vn`. |
| `GET /api/ready` | Readiness D1 (`22` bảng, `7` triggers, `0003`/`0004`, `FIREBASE_PROJECT_ID`, `ownerConfigured`) | `200`, `"ready":true`, `"infrastructureReady":true` | Nếu `503`: đối chiếu `checks`, `presentTablesCount` (`22`), `presentTriggersCount` (`7`) và `applicationSetup`. Chạy migration thiếu hoặc kiểm tra binding `DB`/`FIREBASE_PROJECT_ID`. |

---

## 2. Theo dõi Hạn mức Free Tier (Cloudflare Workers + D1 + Firebase Spark)

### 2.1. Ngưỡng theo dõi hàng ngày trên Cloudflare Dashboard
| Tài nguyên | Giới hạn Free Tier | Ngưỡng Cảnh báo Sớm (70%) | Biện pháp khi Chạm Ngưỡng |
|---|---|---|---|
| **D1 Rows Written / ngày** | `100.000` rows/ngày | `>= 70.000` rows/ngày | Kiểm tra autosave bất thường hoặc đợt import câu hỏi lặp lại; xem xét tạm tăng debounce hoặc giới hạn lượt nhập câu hỏi ngoài giờ cao điểm. |
| **D1 Rows Read / ngày** | `5.000.000` rows/ngày | `>= 3.500.000` rows/ngày | Kiểm tra log API có lượt gọi lặp `/api/catalog`, `/api/teacher/questions` hay polling bất thường không. |
| **D1 Storage** | `500 MB` / database | `>= 350 MB` | Kiểm tra dung lượng `audit_logs`, `attempt_results`; lưu trữ ngoại tuyến các học kỳ cũ nếu cần. |
| **Worker Requests / ngày** | `100.000` requests/ngày | `>= 70.000` requests/ngày | Lưu ý: Static Assets không tính vào API budget như request động nếu được cache đúng, nhưng vẫn giám sát tổng Worker invocations trong Dashboard. |
| **Firebase Auth Spark** | Standard Spark miễn phí (`$0`) | Bất thường spike đăng nhập / error `auth/*` | Kiểm tra **Firebase Console → Authentication → Usage** để phát hiện brute-force hoặc cấu hình Authorized Domains thiếu. |

---

## 3. Giám sát Logs Thời gian Thực & Phân loại Sự cố

### 3.1. Xem log trực tiếp từ Cloudflare Worker
```bash
bunx wrangler tail --config wrangler.production.jsonc
```
*(Lọc nhanh lỗi HTTP `>= 400` bằng `--status error` hoặc xem Cloudflare Dashboard → Workers & Pages → `tdyquiz-production` → Logs).*

### 3.2. Ma trận Triage Mã Lỗi Phổ biến
| Mã HTTP / Error Code | Nguyên nhân Chính | Mức độ | Xử lý Vận hành |
|---|---|---|---|
| `401` (`InvalidTokenError` / `StaleAuthTimeError`) | Token hết hạn (>1h), chưa verify email, hoặc tài khoản bị thu hồi phiên (`min_valid_auth_time`) | Thông thường / Bảo mật | Yêu cầu người dùng đăng xuất và đăng nhập lại bằng Google. Nếu nghi ngờ bị thu hồi phiên, kiểm tra `audit_logs`. |
| `413` (`PAYLOAD_TOO_LARGE`) | Client gửi payload JSON > `128 KiB` (hoặc > `512 KiB` khi import câu hỏi) | Bảo vệ | Hướng dẫn giảng viên chia nhỏ file CSV/JSON (client tự chia `<= 40` câu/request, tối đa ~500 câu). |
| `429` (`RATE_LIMITED`) | Vượt ngưỡng `[[ratelimits]]` (`RL_AUTH`: 30/60s, `RL_ACCESS_REQUESTS`: 10/60s, `RL_ATTEMPTS`: 120/60s, ...) | Điều tiết tải | Đọc header `Retry-After`; nếu xảy ra hàng loạt trong giờ kiểm tra lớp đông, xem lại hành vi retry của client hoặc IP chung mạng trường. |
| `409` (`CHUNK_PAYLOAD_MISMATCH` / `CHUNK_CLAIM_SUPERSEDED` / `ATTEMPT_FINALIZING`) | Retry import khác nội dung hoặc xung đột lease `30s` | Concurrency Fence | Với `CHUNK_CLAIM_SUPERSEDED` / `ATTEMPT_FINALIZING`: đợi `Retry-After` rồi thử lại. Với `CHUNK_PAYLOAD_MISMATCH`: tạo đợt import mới. |
| `500` (`TokenVerifierInfrastructureError` / D1 error) | Lỗi mạng tới Google JWKS endpoint, rotation cooldown `30s`, thiếu biến `FIREBASE_PROJECT_ID`, hoặc lỗi D1 | **Khẩn cấp** | Kiểm tra `wrangler tail`, `/api/ready`, và trạng thái Cloudflare Status / Google SecureToken JWKS. |
| `503` (`/api/ready`) | Thiếu bảng/trigger migration `0001`–`0004` hoặc thiếu `FIREBASE_PROJECT_ID` / `INITIAL_OWNER_EMAIL` | **Khẩn cấp** | Đối chiếu `checks` trong JSON trả về và hoàn tất bước còn thiếu trước khi mở cho sinh viên. |
