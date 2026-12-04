# Báo cáo Kiểm toán, Ổn định hóa & Nghiệm thu Demo MVP — Phase A.1 (`DEMO_QA_REPORT`)

**Dự án:** TdyQuiz — Demo MVP (Giai đoạn A.1)  
**Phạm vi:** Stabilize → Verify → Test → Accept (không đổi kiến trúc tổng thể, không kết nối Supabase/Firebase/Google OAuth thật/Cloudflare Production)  
**Trạng thái:** Đạt nghiệm thu kỹ thuật Demo MVP

---

## A. Baseline trước khi sửa (Phase 0)

### 1. Môi trường & Package Manager
- **Runtime / Package Manager:** `bun` (`/usr/local/bin/bun`) với lockfile duy nhất `bun.lock` (không tạo `package-lock.json` hay lockfile cạnh tranh).
- **Trạng thái Git của container làm việc:** Workspace container hiện tại không chứa thư mục `.git` (`git status` trả về `fatal: not a git repository`), nên chưa thể trực tiếp tạo nhánh git `fix/demo-mvp-stabilization` hay đẩy commit lên `https://github.com/rinaheart/tdyquiz-demo` từ bên trong môi trường này. Toàn bộ thay đổi mã nguồn, kiểm thử, CI và tài liệu đã được hoàn thiện trực tiếp trong workspace để người dùng tạo nhánh `fix/demo-mvp-stabilization` và commit khi đồng bộ về Git repository.

### 2. Kết quả kiểm tra Baseline (trước khi chỉnh sửa Phase A.1)
- `bun run lint` (`tsc --noEmit`): **PASS** (0 lỗi)
- `bun run test` (`tsx --test tests/unit/*.test.ts`): **PASS** (11/11 tests)
- `bun run build` (`vite build`): **PASS** (550ms)

---

## B. Các phát hiện từ Kiểm toán Nghiệp vụ & Mã nguồn (Findings)

| Mã | Mức độ | Tệp liên quan | Mô tả vấn đề & Nguyên nhân gốc | Trạng thái |
|---|---|---|---|---|
| **F-01** | **Critical** | `src/utils/scoring.ts`, `src/pages/ResultPage.tsx` | `incorrectCount` được tính bằng `totalQuestions - correctCount`, nên gộp cả câu bỏ trống (`unansweredCount`) vào câu sai, làm sai bất biến `correct + incorrect + unanswered = total`. Quyết định Đạt/Không đạt dùng `scorePercent >= passThresholdPercent` sau khi `Math.round`, gây sai số làm tròn ở biên (ví dụ 7/9 = 77,78% làm tròn 78% nhưng phải Không đạt nếu ngưỡng 78%). Tab `Sai` trên `ResultPage` cũng hiển thị lẫn câu bỏ trống. | **Đã sửa** |
| **F-02** | **Critical** | `src/pages/AttemptPage.tsx`, `src/utils/autosave.ts` | Khi autosave gặp lỗi, các lựa chọn lỗi có thể bị mất khỏi hàng đợi retry hoặc nộp bài vẫn tiếp tục khi chưa flush xong; response hoàn tất trễ (race condition in-flight) có thể ghi đè trạng thái hiển thị sang `Đã lưu` dù người dùng vừa chọn đáp án mới hơn; thiếu guard đồng bộ chống double-submit. | **Đã sửa** |
| **F-03** | **High** | `src/services/mock/mockDataService.ts` | `saveResponse` chưa kiểm tra `questionId` có thuộc `attempt.questionIds`, `selectedOptionId` có thuộc `question.options`, và `clientRevision` có phải số nguyên dương hay không. `toggleFlagQuestion` chưa kiểm tra `questionId` thuộc bài làm và lỗi toggle flag bị bỏ qua ở UI. | **Đã sửa** |
| **F-04** | **High** | `src/services/mock/mockDataService.ts` | `approveRequest` và `rejectRequest` chưa chặn xử lý lại yêu cầu không ở trạng thái `pending` (dễ dẫn tới double-approve hoặc re-reject). Ngoài ra, seed có `sv03@example.test` ở trạng thái `pending` trong cả `allowlist` lẫn `access_requests`: khi giảng viên từ chối `sv03`, dòng `pending` cũ vẫn còn kẹt trong `allowlist`. | **Đã sửa** |
| **F-05** | **High** | `src/services/mock/mockDataService.ts` | `classId` / `requestedClassId` chưa được kiểm tra tồn tại trong `SEED_CLASSES` ở `submitAccessRequest`, `addAllowlist`, `bulkAddAllowlist`, `updateAllowlist`, `approveRequest`. Ngoài ra chưa chặn nâng quyền tùy tiện lên `role: 'teacher'` hoặc giảng viên tự khóa/xóa chính mình. | **Đã sửa** |
| **F-06** | **Medium** | `src/utils/persistence.ts`, `src/services/mock/mockStore.ts` | `getBrowserStorage()` chưa bọc `try/catch` khi probe `localStorage` ở môi trường hạn chế; `writeStoredJson` chưa chuẩn hóa lỗi `QuotaExceededError` sang thông báo tiếng Việt rõ ràng; `MockDemoStore` chưa validate cấu trúc theo từng key độc lập để ngăn hỏng 1 key ảnh hưởng phần còn lại. | **Đã sửa** |
| **F-07** | **Low** | `package.json`, `src/components/layout/AppShell.tsx`, `src/components/common/StateViews.tsx` | Tên package còn là `"react-example"`; prop `pageTitle` của `AppShell` chưa đồng bộ `document.title`; thiếu workflow CI tối giản `.github/workflows/ci.yml`; banner `DEMO MODE` cần làm rõ thêm việc chưa xác thực tài khoản thật. | **Đã sửa** |

---

## C. Tóm tắt các bản sửa lỗi (Fixes Applied)

1. **Chấm điểm chính xác & Hiển thị kết quả (`src/utils/scoring.ts`, `src/pages/ResultPage.tsx`):**
   - Sửa `incorrectCount = totalQuestions - correctCount - unansweredCount`, bảo đảm tuyệt đối `correctCount + incorrectCount + unansweredCount === totalQuestions`.
   - Thêm hàm `isPassingScore(correctCount, totalQuestions, passThresholdPercent)` dùng phép so sánh số nguyên `100 * correctCount >= passThresholdPercent * totalQuestions` (khi `totalQuestions > 0`).
   - Bỏ qua `selectedOptionId` không thuộc `question.options` khi chấm điểm và bắt buộc `clientRevision` là số nguyên dương trong `applyResponseRevision`.
   - Tách bộ lọc `Sai` và `Bỏ trống (N)` trên `ResultPage` khớp hoàn toàn với các chỉ số tổng kết.
2. **Điều phối Autosave & Chặn Submit lỗi (`src/utils/autosave.ts`, `src/pages/AttemptPage.tsx`):**
   - Tách `AutosaveCoordinator` thuần để xử lý debounce 350ms, tăng revision đơn điệu, bảo vệ race condition khi request cũ hoàn tất sau lựa chọn mới, giữ lại `failedWrites` để retry và kiểm tra chặt `flushAll()` trước khi nộp.
   - Bổ sung `submittingRef` chống double-submit, chặn nộp bài khi `flushAll()` thất bại kèm thông báo tiếng Việt + nút **Thử lưu lại ngay**, và hiển thị lỗi khi đánh dấu xem lại thất bại.
3. **Củng cố Service Layer (`src/services/mock/mockDataService.ts`):**
   - Kiểm tra đầy đủ ownership, trạng thái `in_progress`, `questionId`, `selectedOptionId`, `clientRevision` cho `saveResponse` và `toggleFlagQuestion`.
   - Bắt buộc `requireValidClassId(classId)` cho mọi thao tác tạo/cập nhật yêu cầu, allowlist và phê duyệt.
   - Chỉ cho phép `approveRequest`/`rejectRequest` khi `status === 'pending'`; chặn duyệt tài khoản đang `blocked`; tự động dọn dòng `pending` tương ứng trong Accept List khi từ chối yêu cầu (`sv03@example.test`) và đồng bộ ngược khi giảng viên cập nhật Accept List.
   - Chặn tạo/nâng quyền `teacher` từ Accept List sinh viên và chặn giảng viên tự sửa email/khóa/xóa tài khoản đang đăng nhập.
4. **An toàn LocalStorage (`src/utils/persistence.ts`, `src/services/mock/mockStore.ts`):**
   - Probe `localStorage` an toàn kèm fallback bộ nhớ tạm trong phiên.
   - Thêm `StoragePersistenceError` báo lỗi tiếng Việt rõ ràng khi gặp `QuotaExceededError` hoặc lỗi ghi.
   - Thêm validator cấu trúc riêng cho từng key trong `MockDemoStore` để chỉ phục hồi key bị hỏng mà không xóa các key hợp lệ khác.
5. **Chuẩn hóa Package, UI & CI tối giản:**
   - Đổi `"name"` trong `package.json` từ `"react-example"` thành `"tdyquiz-demo"`.
   - Đồng bộ `document.title` với `pageTitle` trong `AppShell.tsx` và cập nhật rõ thông điệp `DemoModeBanner`.
   - Tạo `.github/workflows/ci.yml` chạy `bun install --frozen-lockfile`, `bun run lint`, `bun run test`, `bun run build`.

---

## D. Kết quả Kiểm thử (Testing Verification)

### 1. Kiểm thử tự động (sau khi hoàn thiện toàn bộ chỉnh sửa)
- **Unit & Service Tests (`bun run test`):** **PASS — 18/18 tests (0 fail, 572ms)** trên 3 bộ test:
  - `tests/unit/businessLogic.test.ts`: chuẩn hóa email, phát hiện trùng/Bulk Add, phân giải trạng thái, phân bổ độ khó 30/50/20, báo thiếu câu hỏi, thứ tự đáp án & ẩn đáp án đúng, monotonic positive revision, chấm điểm chính xác (10 câu 8/1/1 Đạt, 10 câu 7/2/1 Không đạt, biên làm tròn 7/9 với ngưỡng 78% Không đạt, 0 câu hợp lệ, bỏ trống toàn bộ & optionId không hợp lệ).
  - `tests/unit/autosave.test.ts`: debounce gộp nhiều lần chọn nhanh, giữ lại `failedWrites` và chặn `flushAll`/submit khi lưu lỗi, khôi phục khi retry thành công, bảo vệ in-flight race condition khi đổi đáp án lúc request cũ đang chạy.
  - `tests/unit/mockServices.test.ts`: resume qua reload + submit idempotency, cô lập dữ liệu SV01/SV02 & chặn endpoint giảng viên, luồng unregistered → pending → approve → active, chặn `questionId`/`optionId`/`clientRevision` sai và attempt của người khác, chặn double-approve/re-reject & đồng bộ allowlist khi từ chối `sv03`, kiểm tra `classId` hợp lệ + chặn tài khoản `blocked` gửi lại request + chặn nâng quyền `teacher`, khôi phục độc lập khi 1 key LocalStorage bị hỏng + `QuotaExceededError` + `Reset Demo Data`.
- **TypeScript Strict Check (`bun run lint`):** **PASS** (0 lỗi).
- **Production Build (`bun run build`):** **PASS** (537ms, bundle `dist/` tạo đầy đủ).

### 2. Kiểm thử trực tiếp trên trình duyệt (Playwright CLI / Chromium — `http://localhost:3000`)
- Kiểm tra trên Desktop (`1440×900`) và Mobile (`390×844`):
  - **0 console errors**, **0 uncaught page errors**, **0 horizontal overflow** ở 390px (`/login`, `/student`).
  - Xác nhận trực tiếp kịch bản giả lập `QuotaExceededError` trên LocalStorage trong lúc đang làm Câu 3: hiển thị banner lỗi + nút `Thử lưu lại`, **chặn nộp bài** khi còn lỗi ghi, sau khi khôi phục LocalStorage và bấm `Thử lưu lại ngay` → chuyển `Đã lưu` → nộp bài thành công và trang kết quả hiển thị chính xác `Tổng số câu: 10`, `Số câu đúng + Số câu sai + Chưa chọn đáp án = 10`, tab lọc `Bỏ trống (7)`.
  - Xác nhận đầy đủ các luồng **Test A → Test G** và **Reset Demo Data**.

---

## E. Vấn đề tồn đọng & Ranh giới Demo Mode (Remaining Issues)

1. **Ranh giới bảo mật của Demo Mode (theo đúng phạm vi Giai đoạn A):**
   - Google Sign-In là mô phỏng chọn email, chưa xác thực tài khoản Google thật.
   - Ngân hàng câu hỏi mẫu vẫn nằm trong client bundle (`src/data/seed/questions.ts`); việc ẩn đáp án và kiểm tra quyền ở `MockDataService` chỉ là mô phỏng nghiệp vụ và bắt buộc phải chuyển sang backend/RLS/RPC ở Giai đoạn B.
2. **Tài liệu `docs/FREE_TIER_OPTIONS.md`:** Chỉ là tài liệu nghiên cứu sơ bộ cho Giai đoạn B; chưa tự ý chọn hay tích hợp Supabase, Firebase hay Cloudflare Production.
3. **Môi trường Git container:** Container không có `.git` remote nên cần commit và đẩy nhánh `fix/demo-mvp-stabilization` từ bản đồng bộ Git cục bộ của người dùng; không tự merge vào `main` và không deploy production.
4. **Cảnh báo kích thước chunk Vite (không lỗi):** Bundle JS chính (~747 kB chưa nén / ~202 kB gzip) vượt ngưỡng cảnh báo mặc định 500 kB của Vite do gộp React + Router + Icons + Seed data; chấp nhận được ở mức Demo MVP và có thể tối ưu bằng route-level `React.lazy` ở giai đoạn sau.

---

## F. Checklist Nghiệm thu (Acceptance Checklist)

| Hạng mục | Kết quả |
|---|---|
| Test A — Sinh viên đã được duyệt làm bài, xem kết quả (`correct + incorrect + unanswered = total`, tab `Bỏ trống`) và lịch sử | **PASS** |
| Test B — Sinh viên chưa có trong Accept List gửi yêu cầu quyền truy cập → `pending` | **PASS** |
| Test C — Giảng viên duyệt `newstudent` → `active`, từ chối `sv03` → dọn sạch dòng `pending` trong Accept List, chặn duyệt/từ chối lại | **PASS** |
| Test D — Tài khoản bị khóa (`sv04`) bị chặn truy cập học tập và không thể vượt quyền bằng gửi lại yêu cầu | **PASS** |
| Test E — Autosave, khôi phục sau reload (đúng attempt/câu hỏi/thứ tự đáp án/cờ xem lại), chặn nộp bài khi lưu lỗi & retry thành công | **PASS** |
| Test F — Submit idempotency, chuyển hướng khi mở lại `/attempt/:id` đã nộp, cảnh báo thiếu câu hỏi ở chủ đề Đạo đức nghiên cứu | **PASS** |
| Test G — Tách biệt dữ liệu giữa SV01 và SV02, chặn sinh viên truy cập `/teacher` (403) | **PASS** |
| Reset Demo Data khôi phục đúng trạng thái seed ban đầu | **PASS** |
| Mobile-first Responsive (390px) không tràn ngang, banner `DEMO MODE` rõ ràng | **PASS** |
| Automated Checks: `bun run lint` + `bun run test` (18/18) + `bun run build` + `.github/workflows/ci.yml` | **PASS** |
