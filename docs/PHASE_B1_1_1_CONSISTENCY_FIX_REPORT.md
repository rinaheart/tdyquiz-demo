# Báo cáo Hoàn thiện Tính Nhất quán Auth Contract & Cache-Control — Phase B.1.1.1 (`PHASE_B1_1_1_CONSISTENCY_FIX_REPORT`)

**Dự án:** TdyQuiz (`https://quiz.tdy.io.vn`)  
**Giai đoạn:** Phase B.1.1.1 — Auth Contract & Cache-Control Consistency Fixes  
**Ngày báo cáo:** `2026-12-04`  
**Baseline Commit:** `48d26eb3e8f59721421c87f1eb531d108c42f03a` (nhánh `main`, **GitHub Actions Run #10** — `https://github.com/rinaheart/tdyquiz-demo/actions/runs/47337797634` PASS trên cả `ubuntu-latest` và `windows-latest`)  
**Trạng thái:** Hoàn thành toàn bộ 4 nhóm công việc corrective hardening (Nhóm A, B, C, D) và vượt qua 100% lệnh kiểm chứng local (`lint`, `d1:migrate:local`, `test`, `build`, `smoke:worker`). Frontend giữ nguyên 100% ở Demo Mode; chưa triển khai Slice 1B.

---

## 1. Executive Summary

Vòng **Phase B.1.1.1** thực hiện corrective hardening có trọng tâm ngay sau khi review trực tiếp commit `48d26eb3e8f59721421c87f1eb531d108c42f03a` trên GitHub:

1. **Nhóm A — Hoàn thiện xử lý `Cache-Control: no-cache` & Edge Case Xoay khóa JWKS (`worker/auth/firebaseTokenVerifier.ts`, `tests/unit/firebaseTokenVerifier.test.ts`):**
   - Bổ sung xử lý chỉ thị `no-cache` (không phân biệt chữ hoa/thường: `no-cache`, `No-Cache`, `public, no-cache`, `public, max-age=3600, no-cache`, `no-cache=...`) trả về **TTL = `0 ms`** vì bộ đệm JWKS hiện tại không thực hiện conditional revalidation (`If-None-Match` / `If-Modified-Since`) trước khi tái sử dụng snapshot.
   - Bổ sung theo dõi `inFlightReason: 'cache-miss' | 'rotation' | null` trong `createFirebaseTokenVerifier` để xử lý chính xác trường hợp một token dùng khóa vừa xoay vòng (`kid-B`) đến **ngay trong khi lần tải `cache-miss` ban đầu (do `kid-A` khởi tạo trước khi xoay khóa) đang bay trên mạng**: request `kid-B` sau khi join lần tải `cache-miss` đó được phép kích hoạt/join tối đa **1 lần single-flight rotation refresh** trong chu kỳ cooldown `30 giây`, tránh lỗi false `401` mà vẫn giữ nguyên giới hạn chống DoS.
2. **Nhóm B — Chốt & Chuẩn hóa Chính sách Email khi `firebase_uid` Không Đổi (`worker/auth/d1AccountStateReader.ts`, `worker/authSession.ts`, `docs/DATA_MODEL_PROPOSAL.md`, `docs/PRODUCTION_SECURITY_MODEL.md`):**
   - Khẳng định `user_identities.firebase_uid` là định danh chính bất biến (`immutable primary identity`).
   - Làm rõ ngữ nghĩa của `user_identities.provider_email` (email đã xác minh tại thời điểm tạo liên kết hoặc lần đồng bộ tường minh gần nhất) so với `app_users.email` (email hồ sơ tài khoản hiện hành) và `identity.normalizedEmail` (email đã xác minh trong Firebase ID Token hiện tại).
   - Bổ sung kiểm tra tính toàn vẹn định dạng chuẩn hóa của `byUidRow.identity_provider_email` trong `D1AccountStateReader` (từ chối dữ liệu DB hỏng với `AUTH_DB_INVALID_IDENTITY_ROW`), đồng thời giữ nguyên chính sách không bắt buộc `ui.provider_email === identity.normalizedEmail` trong request đọc `GET /api/auth/session` để hỗ trợ trường hợp người dùng đổi email trên cùng `firebase_uid` khi không có xung đột với `app_users` khác (`CHECK_EMAIL_CONFLICT_SQL`).
3. **Nhóm C — Thống nhất Contract Response cho Tài khoản `blocked` theo Option B (`worker/authSession.ts`, `tests/unit/authSession.test.ts`, `tests/unit/d1AuthIntegration.test.ts`):**
   - Qua kiểm tra trực tiếp `src/app/router.tsx` (`ProtectedRoute`, `RootRedirect`) và `src/pages/PendingAccessPage.tsx`, frontend khi gặp `session.status === 'blocked'` chỉ sử dụng `session.status` và `session.email` để hiển thị thông báo khóa tài khoản, hoàn toàn không đọc `session.user`.
   - Chốt **Option B** tại `createAuthSessionHandler` (`worker/authSession.ts` dòng 332–335): khi `accountState.status === 'blocked'`, HTTP response trả về status `200 OK` với body `{"email":"...","status":"blocked","user":null}` (ẩn toàn bộ thuộc tính profile nội bộ `id`, `studentCode`, `role`, `classIds`), trong khi `D1AccountStateReader` nội bộ vẫn trả `AccountStateRecord` đầy đủ để `isConsistentAccountState` kiểm chứng tính hợp lệ của bản ghi DB.
4. **Nhóm D — Đồng bộ Báo cáo Phase B.1.1 với Source, Test và GitHub Actions Run #10 (`docs/PHASE_B1_1_AUTH_RUNTIME_HARDENING_REPORT.md`):**
   - Cập nhật kết quả **GitHub Actions Run #10** (`47337797634` trên commit `48d26eb3e8f59721421c87f1eb531d108c42f03a`) đạt **PASS** trên cả `ubuntu-latest` và `windows-latest` (tiếp nối Run #9 `47332608040` của baseline Slice 1A `4012ab3d228e97be484828732816433246ac2f55`).
   - Phân biệt rõ số lượng khối test của Node test runner (**10 khối `test(...)`** trong `tests/unit/d1AuthIntegration.test.ts`, nằm trong tổng số **64 khối `test(...)`** toàn repo) với **17 kịch bản bảo mật D1 local được đánh mã `H1-01` → `H1-17`**.
   - Đồng bộ thống kê số lượng tệp của commit `48d26eb3e8f59721421c87f1eb531d108c42f03a` thành **16 tệp (1 tệp mới + 15 tệp sửa đổi)**, liệt kê tách biệt từng tệp từ 1 đến 15.

---

## 2. Baseline Commit & Trạng thái GitHub Actions CI

- **Repository:** `https://github.com/rinaheart/tdyquiz-demo`
- **Branch duy nhất:** `main`
- **Baseline Commit của Phase B.1.1.1:** `48d26eb3e8f59721421c87f1eb531d108c42f03a`
- **Trạng thái CI của Baseline Commit:** **GitHub Actions Run #10** (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47337797634`) — **PASS** trên cả `ubuntu-latest` và `windows-latest`:
  - `bun run lint` (TypeScript check): **PASS**
  - `bun run d1:migrate:local` (D1 migration): **PASS**
  - `bun run test` (Unit + Local D1 integration tests): **PASS**
  - `bun run build` (Production build): **PASS**
  - `bun run smoke:worker` (Worker local smoke test + process cleanup verification): **PASS**
- **Commit trước đó (Baseline của Phase B.1.1 / Slice 1A):** `4012ab3d228e97be484828732816433246ac2f55` — **GitHub Actions Run #9** (`https://github.com/rinaheart/tdyquiz-demo/actions/runs/47332608040`) — **PASS** trên cả `ubuntu-latest` và `windows-latest`.

---

## 3. Các Phát Hiện Từ Review Trực Tiếp Repository GitHub

| Mã phát hiện | Vị trí tệp trong Baseline `48d26eb3` | Nội dung phát hiện | Cách xử lý trong Phase B.1.1.1 |
|---|---|---|---|
| **R-01** | `worker/auth/firebaseTokenVerifier.ts` (`parseCacheControlMaxAgeMs`) | Đã xử lý `no-store`, `max-age=0` và `max-age` dương, nhưng khi gặp `Cache-Control: no-cache` (đơn lẻ) hoặc `public, max-age=3600, no-cache` thì chưa trả về TTL `0`. | Vì verifier không thực hiện conditional revalidation (`ETag` / `If-None-Match`) trước khi dùng lại snapshot, bổ sung kiểm tra `lower === 'no-cache' \|\| lower.startsWith('no-cache=')` trả về ngay `0` ms. |
| **R-02** | `worker/auth/firebaseTokenVerifier.ts` (`resolveKeyForKid` & `fetchAndCacheJwks`) | Nếu Request 2 mang `kid-B` (vừa xoay khóa) đến đúng lúc Request 1 (`kid-A`) đang thực hiện `fetchAndCacheJwks('cache-miss')` (khởi tạo trước khi Google xoay khóa), Request 2 join `inFlightFetch` của Request 1 và nhận về snapshot chỉ có `[kid-A]`, sau đó tại dòng 314 ném ngay `InvalidTokenError` (`401`) mà chưa được thử rotation refresh. | Bổ sung biến `inFlightReason: 'cache-miss' \| 'rotation' \| null` và cờ `joinedPreExistingCacheMiss`: chỉ khi request `kid` lạ join một `cache-miss` đã bay từ trước mà kết quả trả về không có `kid`, nó mới được chuyển sang bước kiểm tra `canRefreshForRotation` (tối đa 1 lần single-flight rotation refresh mỗi chu kỳ cooldown `30s`). |
| **R-03** | `worker/auth/d1AccountStateReader.ts` & Tài liệu | Code đã cho phép đổi email khi `firebase_uid` không đổi (miễn không trùng email của `app_users` khác), nhưng chưa kiểm tra định dạng canonical của `byUidRow.identity_provider_email` và tài liệu chưa giải thích rõ vai trò của `provider_email` so với `app_users.email` và token `email`. | Bổ sung kiểm tra `isValidEmail` + canonical lowercase cho `identity_provider_email` trong `d1AccountStateReader.ts`, cập nhật docstring và tài liệu kiến trúc (`DATA_MODEL_PROPOSAL.md`, `PRODUCTION_SECURITY_MODEL.md`) kèm kiểm thử tích hợp trên D1 local. |
| **R-04** | `worker/authSession.ts` vs Báo cáo hội thoại | Trong `worker/authSession.ts` dòng 318 (`user: accountState.status === 'unregistered' ? null : accountState.user`), tài khoản `blocked` vẫn trả full `user` profile trong HTTP response, trong khi báo cáo hội thoại ghi `status: 'blocked', user: null`. | Kiểm tra frontend (`src/app/router.tsx`, `src/pages/PendingAccessPage.tsx`) xác nhận UI không dùng `session.user` khi `status === 'blocked'`. Chốt **Option B** trong `worker/authSession.ts`: trả `user: null` cho cả `'unregistered'` và `'blocked'`, đồng bộ toàn bộ unit/integration tests và tài liệu. |
| **R-05** | `docs/PHASE_B1_1_AUTH_RUNTIME_HARDENING_REPORT.md` | Báo cáo tại thời điểm tạo commit `48d26eb3` chưa có kết quả Run #10 sau khi push, gộp 3 file cuối của mục 17 vào 1 dòng (ghi 13 tệp sửa đổi thay vì 15 tệp), và chưa tách rõ số khối `test(...)` của test runner (10 blocks) với 17 kịch bản `H1-01` → `H1-17`. | Cập nhật đầy đủ thông tin GitHub Actions Run #10 (`47337797634`), liệt kê tách biệt đủ 15 tệp sửa đổi + 1 tệp mới = 16 tệp, và bổ sung bảng ánh xạ rõ 17 kịch bản `H1-01..17` vào 10 khối `test(...)`. |

---

## 4. Quyết Định Chính Sách Email & `firebase_uid` (Nhóm B)

1. **`firebase_uid` là Khóa Định danh Chính Bất biến (`Immutable Primary Identity`):**
   - Mọi phiên đăng nhập đã liên kết được phân giải ưu tiên qua `user_identities.firebase_uid -> app_users.id` (`FIND_BY_FIREBASE_UID_SQL` trong `worker/auth/d1AccountStateReader.ts` dòng 72–91).
2. **Phân biệt rõ 3 trường Email trong hệ thống:**
   - `user_identities.provider_email`: Email đã xác minh từ Google tại thời điểm tạo liên kết định danh (`linked_at`) hoặc tại lần đồng bộ hồ sơ tường minh gần nhất.
   - `app_users.email`: Email hồ sơ người dùng hiện hành trong bảng `app_users` của TdyQuiz (có ràng buộc `UQ_app_users_email UNIQUE (email)`).
   - `identity.normalizedEmail`: Email đã xác minh hiện tại bên trong Firebase ID Token của request đang gọi (`payload.email` đã chuẩn hóa `trim().toLowerCase()`).
3. **Tại sao `D1AccountStateReader` không bắt buộc `ui.provider_email === identity.normalizedEmail` khi đọc phiên:**
   - Trong môi trường giáo dục dùng Google Workspace, một tài khoản Google (giữ nguyên `firebase_uid` / `sub`) có thể được quản trị viên trường đổi tên hộp thư hoặc alias email.
   - Vì `GET /api/auth/session` là **100% read-only (`SELECT` only)**, endpoint này tuyệt đối không thực hiện `UPDATE app_users` hay `UPDATE user_identities` trong lúc đọc phiên.
   - Nếu `D1AccountStateReader` ép điều kiện `ui.provider_email === identity.normalizedEmail`, người dùng hợp lệ vừa được đổi email trên cùng `firebase_uid` sẽ bị lỗi `500` ngay khi kiểm tra phiên.
   - Thay vào đó, `D1AccountStateReader` thực thi 3 chốt bảo vệ:
     1. Kiểm tra cả `u.email` lẫn `ui.provider_email` đang lưu trong D1 phải là chuỗi email hợp lệ ở dạng canonical lowercase (`worker/auth/d1AccountStateReader.ts` dòng 146–149 và 274–276). Nếu dữ liệu DB bị hỏng → fail-closed `AccountStateDataIntegrityError('AUTH_DB_INVALID_IDENTITY_ROW' | 'AUTH_DB_INVALID_USER_ROW')` → HTTP `500`.
     2. Nếu `validatedUser.email !== normalizedEmail`, thực thi truy vấn chỉ đọc `CHECK_EMAIL_CONFLICT_SQL` (`SELECT id FROM app_users WHERE email = ?1 AND id != ?2 LIMIT 1` tại dòng 93–99 & 300–312). Nếu email mới đã thuộc về một `app_users` khác → fail-closed `AccountStateDataIntegrityError('AUTH_IDENTITY_EMAIL_CONFLICT')` → HTTP `500`. Nếu không xung đột → trả về hồ sơ tài khoản đã liên kết mà không ghi vào DB.
     3. Nếu một `firebase_uid` mới (chưa có trong `user_identities`) gửi token mang email trùng với một `app_users` đã liên kết với một `firebase_uid` khác (`preProvisionedRow.existing_firebase_uid !== identity.firebaseUid` tại dòng 349–363) → fail-closed `AccountStateDataIntegrityError('AUTH_PREPROVISIONED_USER_ALREADY_LINKED')` → HTTP `500`, tuyệt đối không cho phép chiếm quyền hay đổi liên kết UID.
4. **Đề xuất cho Slice 1B / Slice 2 (Không triển khai trong Phase B.1.1.1):**
   - Khi triển khai luồng đăng nhập Production ở Slice 1B / Slice 2, bổ sung một endpoint ghi có chủ đích riêng (ví dụ `POST /api/auth/sync-profile` hoặc `POST /api/auth/link-identity`) để thực hiện: (a) liên kết `user_identities` lần đầu cho sinh viên/giảng viên trong `email_allowlist`; và (b) cập nhật có kiểm soát `app_users.email` + `user_identities.provider_email` kèm ghi `audit_logs` khi phát hiện người dùng đổi email hợp lệ trên cùng `firebase_uid`.

---

## 5. Quyết Định Contract Response Cho Tài Khoản `blocked` (Nhóm C)

- **Kiểm tra sự phụ thuộc của Frontend hiện tại (Read-only Audit trên `src/**`):**
  - `src/app/router.tsx` (dòng 73–75 và 98–100): `if (session.status !== 'active' || !session.user) { return <Navigate to="/pending" replace />; }` — mọi phiên có `status === 'blocked'` đều được chuyển hướng về `/pending` bất kể `session.user` là object hay `null`.
  - `src/pages/PendingAccessPage.tsx` (dòng 47–68 và 160–200): Khi `session.status === 'blocked'`, giao diện chỉ đọc `session.status === 'blocked'` và `session.email` để hiển thị khung cảnh báo *"Tài khoản đang bị khóa quyền truy cập"* kèm hai nút *"Kiểm tra lại trạng thái"* và *"Quay lại trang đăng nhập"*. Dòng 62 (`setDisplayName(session.user?.displayName ?? '')`) dùng optional chaining `?.` an toàn.
  - `src/services/mock/mockAuthService.ts`: Chạy hoàn toàn trên LocalStorage cho Demo Mode, không gọi `/api/auth/session`.
- **Quyết định chốt:** Chọn **Option B** cho `GET /api/auth/session`:
  ```json
  {
    "email": "sv04@example.test",
    "status": "blocked",
    "user": null
  }
  ```
- **Lý do kỹ thuật & bảo mật:**
  1. **Nguyên tắc tối thiểu hóa dữ liệu (Data Minimization):** Không trả về `id` nội bộ, `studentCode`, `role` hay `classIds` trong HTTP response cho một phiên đăng nhập của tài khoản đang bị khóa (`blocked`).
  2. **Bảo vệ tính toàn vẹn tầng DB:** `D1AccountStateReader.findByIdentity()` vẫn trả về `AccountStateRecord` nội bộ chứa `user` profile (`status: 'blocked', user: profile`) để `isConsistentAccountState()` trong `worker/authSession.ts` (dòng 258–277) kiểm chứng chặt chẽ rằng bản ghi trong DB hợp lệ và có `user.accessStatus === 'blocked'`; ngay sau bước kiểm chứng đó, `createAuthSessionHandler` (dòng 329–336) ẩn `user` thành `null` khi tạo `AuthSessionResponseBody`.
  3. **Bằng chứng kiểm thử:** `tests/unit/authSession.test.ts` (dòng 300–378) và `tests/unit/d1AuthIntegration.test.ts` (dòng 1149–1163).

---

## 6. Thay Đổi Chi Tiết Về JWKS `Cache-Control` (Nhóm A1)

Trong `worker/auth/firebaseTokenVerifier.ts` (`parseCacheControlMaxAgeMs`, dòng 70–127):

- **Quy tắc xử lý directive (không phân biệt chữ hoa/thường):**
  - Duyệt từng directive đã tách theo dấu phẩy `,` và `trim()`.
  - Nếu `lower === 'no-store' || lower === 'no-cache' || lower.startsWith('no-cache=')` → trả về ngay **`0` (TTL = 0 ms)**, bất kể trong header có đi kèm `max-age=3600` hay không.
  - Nếu `lower.startsWith('max-age=')` → kiểm tra chuỗi số nguyên không âm `/^\d+$/`:
    - `seconds === 0` → trả về **`0`**.
    - `seconds > 0` → trả về `Math.min(maxMaxAgeMs, seconds * 1000)` (giữ nguyên giá trị nhỏ hơn như `max-age=10` → `10.000 ms`, `max-age=300` → `300.000 ms`, và kẹp trần tối đa `6 giờ = 21.600.000 ms`).
    - Sai cú pháp (`max-age=abc`, `max-age=-10`, `max-age=12.5`, `max-age=`) → trả về fallback `defaultMaxAgeMs` (`10 phút = 600.000 ms`).
  - Nếu header vắng mặt (`null`, `''`) hoặc không có directive `max-age` / `no-store` / `no-cache` (ví dụ chỉ có `public, must-revalidate`) → trả về fallback `defaultMaxAgeMs` (`10 phút = 600.000 ms`).
- **Hành vi runtime khi `TTL = 0` (`no-cache`, `no-store`, `max-age=0`):**
  - Tại `fetchAndCacheJwks` (dòng 282): `cachedSnapshot = ttlMs > 0 ? snapshot : null;`.
  - Mọi request đồng thời đến trong cùng thời điểm khi `inFlightFetch` đang chạy đều dùng chung một Promise `inFlightFetch` duy nhất (single-flight deduplication).
  - Ngay sau khi `inFlightFetch` hoàn tất, vì `cachedSnapshot` là `null`, request tuần tự kế tiếp bắt buộc tải lại JWKS mới từ upstream.

---

## 7. Các Edge Case Xoay Khóa (`Key Rotation`) Đã Kiểm Tra & Củng Cố (Nhóm A2)

Trong `worker/auth/firebaseTokenVerifier.ts` (`fetchAndCacheJwks` & `resolveKeyForKid`, dòng 204–384):

| Edge Case | Diễn biến thực tế | Hành vi của `firebaseTokenVerifier.ts` | Bằng chứng Test |
|---|---|---|---|
| **1. Xoay khóa sau khi đã có snapshot trong cache (`t = +5s` sau initial load)** | Worker tải JWKS lần đầu ở `t = 0s` (`[keyA]`). Ở `t = +5s`, Google xoay khóa sang `[keyA, keyB]` và 2 request đồng thời dùng `keyB` gửi đến. | Vì `lastRotationRefreshAtMs` đang là `null` (tách biệt với `fetchedAtMs` của lần tải `cache-miss` ban đầu), cả 2 request gộp vào **1 lần single-flight rotation refresh** duy nhất (`fetchCount = 2`), cập nhật `lastRotationRefreshAtMs = t`, và xác minh thành công cả 2 token mà không bị false `401`. | `tests/unit/firebaseTokenVerifier.test.ts` (dòng 562–649) |
| **2. Xoay khóa đồng thời ngay trong khi `cache-miss` ban đầu đang bay trên mạng** | Request A (`keyA`) khởi tạo `fetchAndCacheJwks('cache-miss')` (Fetch #1). Trong khi Fetch #1 đang bay trên mạng, Google xoay khóa thêm `keyB` và 2 request B1, B2 (`keyB`) gửi đến. | B1 và B2 thấy `inFlightFetch !== null && inFlightReason === 'cache-miss'` nên ghi nhận `joinedPreExistingCacheMiss = true` và chờ Fetch #1. Khi Fetch #1 trả về `[keyA]` (chưa có `keyB`), vì B1 & B2 chỉ join một `cache-miss` khởi tạo trước khi `keyB` đến, chúng chuyển xuống nhánh kiểm tra `canRefreshForRotation`, gộp vào **đúng 1 lần single-flight rotation refresh** (Fetch #2 → `[keyA, keyB]`), xác minh thành công `200` cho cả A, B1, B2 và khóa cooldown `30s`! | `tests/unit/firebaseTokenVerifier.test.ts` (dòng 651–714) |
| **3. Cold cache nhận trực tiếp một `kid` giả không tồn tại** | Khi chưa có fetch nào đang chạy (`inFlightFetch === null`), một request gửi `kid: 'non-existent-kid'`. | `joinedPreExistingCacheMiss` là `false` (vì chính request này khởi tạo Fetch #1 *sau khi* token được gửi đến). Khi Fetch #1 trả về mà không có `'non-existent-kid'`, verifier ghi ngay vào `confirmedUnknownKids` và ném `InvalidTokenError` (`401`) chỉ với **1 lần fetch duy nhất** (không gọi Fetch #2 thừa). | `tests/unit/firebaseTokenVerifier.test.ts` (dòng 238–247) |
| **4. Lặp lại cùng một `kid` đã xác nhận không tồn tại trong thời gian cooldown** | Kẻ tấn công gửi liên tiếp token mang `'fake-kid-xyz'` đã bị xác nhận không có trên Google JWKS sau lần refresh. | Bị chặn ngay bởi `snapshot.confirmedUnknownKids.has(kid)` và trả `401 InvalidTokenError` với **0 request mạng**. | `tests/unit/firebaseTokenVerifier.test.ts` (dòng 635–642) |
| **5. Flood nhiều `kid` lạ khác nhau trong cửa sổ cooldown `30 giây`** | Trong vòng `< 30 giây` kể từ lần rotation refresh gần nhất (`lastRotationRefreshAtMs`), các token mang `kid` lạ mới tiếp tục gửi đến. | `canRefreshForRotation` là `false`; verifier không gọi mạng và ném `TokenVerifierInfrastructureError` (`500`), bảo vệ Worker tuyệt đối khỏi outbound DoS flood. | `tests/unit/firebaseTokenVerifier.test.ts` (dòng 613–621 & 706–713) |

---

## 8. Danh Sách File Tạo Mới & Sửa Đổi Trong Phase B.1.1.1

Không có bất kỳ tệp nào trong `src/**` hoặc `migrations/**` bị chỉnh sửa.

| STT | Đường dẫn File | Hành động | Tóm tắt thay đổi trong Phase B.1.1.1 |
|---:|---|---|---|
| 1 | `worker/auth/firebaseTokenVerifier.ts` | **Sửa đổi** | Bổ sung xử lý `no-cache` (case-insensitive → TTL `0`) trong `parseCacheControlMaxAgeMs()`; thêm `inFlightReason` và `joinedPreExistingCacheMiss` để xử lý xoay khóa đồng thời khi `cache-miss` đang in-flight mà không làm suy yếu single-flight hay cooldown `30s`. |
| 2 | `worker/auth/d1AccountStateReader.ts` | **Sửa đổi** | Kiểm tra tính hợp lệ canonical lowercase của `identity_provider_email` và cập nhật docstring làm rõ chính sách `firebase_uid` bất biến + `provider_email` khi đổi email. |
| 3 | `worker/authSession.ts` | **Sửa đổi** | Áp dụng Option B cho tài khoản `blocked` tại `GET /api/auth/session` (`user: null` khi `status === 'blocked' \| 'unregistered'`) và cập nhật docstring contract. |
| 4 | `tests/unit/firebaseTokenVerifier.test.ts` | **Sửa đổi** | Kiểm thử đủ 10 trường hợp `Cache-Control` (bao gồm `no-cache`, `No-Cache`, `public, no-cache`, `public, max-age=3600, no-cache`), kiểm thử runtime `no-cache` không tái sử dụng snapshot cũ, và thêm bài test xoay khóa đồng thời khi `cache-miss` đang in-flight. |
| 5 | `tests/unit/d1AccountStateReader.test.ts` | **Sửa đổi** | Mở rộng kiểm thử chính sách đổi email khi giữ nguyên `firebase_uid`, giữ `provider_email` lịch sử, xung đột email/UID và dữ liệu `provider_email` hỏng. |
| 6 | `tests/unit/authSession.test.ts` | **Sửa đổi** | Cập nhật assertion cho `status: 'blocked'` trả về `user: null` (Option B) trong khi `active` và `pending` vẫn trả về `user` profile. |
| 7 | `tests/unit/d1AuthIntegration.test.ts` | **Sửa đổi** | Cập nhật assertion `status: 'blocked', user: null` trên D1 local và bổ sung chuỗi kiểm thử thực tế trên D1 local cho các kịch bản đổi email / xung đột email / xung đột UID (Nhóm B3) với `0` DB writes. |
| 8 | `docs/PHASE_B1_1_AUTH_RUNTIME_HARDENING_REPORT.md` | **Sửa đổi** | Cập nhật bằng chứng GitHub Actions Run #10 (`47337797634` trên commit `48d26eb3e8f59721421c87f1eb531d108c42f03a`), bảng ánh xạ 17 kịch bản `H1-01..17` với 10 khối test runner, thống kê chính xác 16 tệp (1 mới + 15 sửa) và đồng bộ Option B cho `blocked`. |
| 9 | `docs/DATA_MODEL_PROPOSAL.md` | **Sửa đổi** | Làm rõ ý nghĩa `user_identities.provider_email` và chính sách thay đổi email trên `firebase_uid` bất biến tại Mục 3.1 (Bảng 2). |
| 10 | `docs/PRODUCTION_SECURITY_MODEL.md` | **Sửa đổi** | Đồng bộ Mục 2.3 (`no-cache` → TTL `0`, rotation during in-flight cache-miss) và Mục 2.4 (chính sách `firebase_uid` / `provider_email` + Option B `user: null` cho `blocked`). |
| 11 | `README.md` | **Sửa đổi** | Bổ sung liên kết tới `docs/PHASE_B1_1_1_CONSISTENCY_FIX_REPORT.md`. |
| 12 | `docs/PHASE_B1_1_1_CONSISTENCY_FIX_REPORT.md` | **Tạo mới** | Báo cáo nghiệm thu và bàn giao chi tiết của Phase B.1.1.1. |

---

## 9. Thống Kê Test Cases Bổ Sung & Tổng Số Test Toàn Repository

- **Tổng số khối test của Node Test Runner (`bun run test`):** **`64` test cases (`64 PASS, 0 FAIL, 0 SKIPPED`)** (tăng từ 63 lên 64 khối `test(...)`, đồng thời mở rộng nhiều sub-assertions trong các khối hiện có):
  1. `tests/unit/firebaseTokenVerifier.test.ts`: **9** khối `test(...)` (mở rộng test `parseCacheControlMaxAgeMs` lên đủ 10 nhóm directive, mở rộng test runtime `no-cache`, và thêm mới 1 khối `test(...)` chuyên biệt cho kịch bản xoay khóa `kid` đồng thời khi `cache-miss` ban đầu đang in-flight).
  2. `tests/unit/d1AccountStateReader.test.ts`: **5** khối `test(...)` (mở rộng kiểm thử `provider_email` lịch sử, đổi email không xung đột, đổi email có xung đột, khác UID cùng email, và `provider_email` sai định dạng).
  3. `tests/unit/authSession.test.ts`: **8** khối `test(...)` (cập nhật kiểm thử contract Option B `status: 'blocked', user: null`).
  4. `tests/unit/d1AuthIntegration.test.ts`: **10** khối `test(...)` chạy trực tiếp trên Cloudflare D1 local, bao phủ toàn bộ **17 kịch bản bảo mật `H1-01` → `H1-17`**, kiểm thử schema/triggers `0001_auth_core.sql`, kiểm thử Option B `status: 'blocked', user: null` và kiểm thử thực tế 3 kịch bản đổi email / xung đột UID trên D1 local.
  5. Các tệp test khác giữ nguyên 100% PASS: `tests/unit/workerApi.test.ts` (**7** tests), `tests/unit/workerSmokeCleanup.test.ts` (**5** tests), `tests/unit/email.test.ts`, `tests/unit/quiz.test.ts`, `tests/unit/scoring.test.ts`, `tests/unit/autosave.test.ts`, `tests/service/mockServices.test.ts` (tổng cộng **32** tests).

---

## 10. Kết Quả Thực Thi 5 Lệnh Verification Bắt Buộc

| STT | Lệnh thực thi | Exit Code | Kết quả chi tiết |
|---:|---|---:|---|
| 1 | `bun run lint` (`tsc --noEmit`) | **`0` (PASS)** | 0 lỗi TypeScript (`strict: true`). |
| 2 | `bun run d1:migrate:local` | **`0` (PASS)** | Migration `0001_auth_core.sql` hợp lệ và đã áp dụng sạch trên D1 local. |
| 3 | `bun run test` | **`0` (PASS)** | **64/64 test runner cases PASS** (`0` fail, `0` skipped). |
| 4 | `bun run build` (`vite build`) | **`0` (PASS)** | Build production bundle vào `dist/` thành công. |
| 5 | `bun run smoke:worker` | **`0` (PASS)** | Toàn bộ HTTP assertions (`/api/health` GET/HEAD 200, `/api/auth/session` GET 401 & POST 405, `/api/auth/bootstrap-owner` POST 401 & GET 405, `/api/*` navigate 404 JSON, `/login` 200 HTML, JS/CSS assets 200) và process cleanup (`stopped: true, verified: true`) đều PASS; `0` tiến trình `wrangler`/`workerd` sót lại. |

---

## 11. Các Giới Hạn Còn Lại & Phân Biệt Rõ Phạm Vi Đã Kiểm Chứng

1. **Đã kiểm chứng (Verified):**
   - Toàn bộ mã nguồn Worker Auth Foundation (`firebaseTokenVerifier.ts`, `d1AccountStateReader.ts`, `ownerBootstrap.ts`, `authSession.ts`, `worker/index.ts`) và schema `migrations/0001_auth_core.sql` trên **môi trường local và engine Cloudflare D1 local**.
   - Pipeline CI đa nền tảng (`ubuntu-latest` và `windows-latest`) trên GitHub Actions đã được xác nhận PASS tới commit `48d26eb3e8f59721421c87f1eb531d108c42f03a` (Run #10 `47337797634`). Bản vá Phase B.1.1.1 đã PASS 100% 5 lệnh kiểm chứng trên local và chờ người dùng đồng bộ/push lên nhánh `main`.
2. **Chưa triển khai (`PENDING` ở các giai đoạn tiếp theo):**
   - **Cloudflare D1 Remote / Production:** Chưa khởi tạo database D1 từ xa và chưa chạy migration trên D1 remote.
   - **Firebase Project thật:** Chưa cấu hình `FIREBASE_PROJECT_ID`, `INITIAL_OWNER_EMAIL` và Firebase Web SDK config trên môi trường thật.
   - **Endpoint đồng bộ Email / Liên kết `user_identities` cho người dùng thường:** `GET /api/auth/session` là thuần read-only, nên việc ghi liên kết `user_identities` lần đầu cho sinh viên/giảng viên thường hoặc đồng bộ thay đổi email vào DB sẽ được thực hiện ở endpoint ghi có chủ đích tại Slice 1B / Slice 2.
   - **Trạng thái `ADR-001`:** Vẫn giữ nguyên là **`Proposed`** cho tới khi người dùng phê duyệt chính thức.

---

## 12. Đánh Giá Trạng Thái Sẵn Sàng Chuyển Sang Slice 1B

- **Kết luận:** Tầng Backend Authentication Runtime & Owner Bootstrap trên Cloudflare Worker + D1 local đã **hoàn toàn nhất quán, chặt chẽ về mặt bảo mật và đủ điều kiện kỹ thuật để chuyển sang Slice 1B** (tích hợp Firebase Authentication ở frontend `src/services/production/*` và kết nối Firebase project / Cloudflare D1) ngay khi người dùng phê duyệt `ADR-001` và cung cấp cấu hình dự án Firebase.
