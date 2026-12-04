# Kiến trúc hệ thống TdyQuiz (ARCHITECTURE)

## 1. Nguyên tắc thiết kế cốt lõi

1. **Backend-agnostic Service Layer:** Toàn bộ trang và component React chỉ giao tiếp thông qua hai hợp đồng `IAuthService` (`src/services/interfaces/authService.ts`) và `IDataService` (`src/services/interfaces/dataService.ts`), được khởi tạo tập trung tại `src/services/serviceFactory.ts` và cung cấp qua `AppProviders`.
2. **Tách biệt Pure Business Logic:** Các quy tắc nghiệp vụ quan trọng được tách thành hàm thuần không phụ thuộc React hay LocalStorage:
   - `src/utils/email.ts`: chuẩn hóa email, kiểm tra trùng lặp, phân giải trạng thái truy cập, phân tích Bulk Add.
   - `src/utils/quiz.ts`: phân bổ câu hỏi theo tỷ lệ độ khó (largest-remainder), phát hiện thiếu câu hỏi, sinh đề không trùng lặp, bảo toàn thứ tự đáp án, lọc đáp án đúng khỏi `StudentQuestionPayload`.
   - `src/utils/scoring.ts`: kiểm soát revision nguyên dương đơn điệu (chống ghi đè bởi response cũ), tách biệt `incorrectCount` và `unansweredCount`, và đánh giá Đạt/Chưa đạt chính xác theo số nguyên (`100 * correctCount >= passThresholdPercent * totalQuestions`).
   - `src/utils/autosave.ts`: bộ điều phối `AutosaveCoordinator` quản lý debounce 350ms, bảo vệ race condition khi có request in-flight, giữ lại bản ghi lỗi để thử lưu lại và chỉ cho phép nộp bài khi `flushAll()` xác nhận mọi lựa chọn mới nhất đã được lưu thành công.
   - `src/utils/persistence.ts`: trừu tượng hóa `KeyValueStorage` có cơ chế fallback bộ nhớ khi `localStorage` bị hạn chế, bắt lỗi `QuotaExceededError` qua `StoragePersistenceError` và kết hợp validator theo từng key trong `MockDemoStore` để tránh mất dữ liệu chéo khi một key bị hỏng.
3. **Sẵn sàng chuyển sang Production:** Khi chuyển từ Demo sang backend thực tế (ví dụ Supabase hoặc Cloudflare D1), chỉ cần viết `SupabaseAuthService` và `SupabaseDataService` (hoặc `ApiDataService`) triển khai đúng 2 interface trên và chuyển đổi trong `serviceFactory.ts`, không cần viết lại UI.
4. **CI tối giản:** `.github/workflows/ci.yml` xác minh tự động `bun run lint`, `bun run test` và `bun run build` trên mọi push/PR tới `main`.

---

## 2. Cấu trúc thư mục hiện tại

```text
.github/workflows/ci.yml     # CI tối giản (lint + test + build với Bun)
src/
├── app/
│   ├── providers.tsx        # React Context quản lý phiên và inject services
│   └── router.tsx           # Định tuyến & Route Guard theo role/accessStatus
├── components/
│   ├── common/              # ConfirmDialog, Loading/Empty/Error/DemoModeBanner
│   └── layout/              # AppShell (Desktop sidebar + Mobile bottom nav + đồng bộ document.title)
├── data/seed/               # Fixture tách biệt khỏi UI (users, allowlist, courses, questions, attempts)
├── pages/                   # Màn hình Student, Login, Pending, 404 và teacher/*
├── services/
│   ├── interfaces/          # IAuthService, IDataService
│   ├── mock/                # MockDemoStore, MockAuthService, MockDataService
│   └── serviceFactory.ts    # Điểm chuyển đổi provider
├── types/domain.ts          # Toàn bộ domain models
└── utils/                   # Pure business logic (email, quiz, scoring, autosave, persistence)
tests/unit/                  # Unit & service tests (businessLogic, autosave, mockServices)
```

---

## 3. Ranh giới bảo mật (Security by Design)

| Ranh giới | Trong Demo MVP (Giai đoạn A) | Yêu cầu bắt buộc ở Production (Giai đoạn B) |
|---|---|---|
| **Authentication** | Mô phỏng chọn email qua `MockAuthService` | Xác thực Google OAuth/OIDC thực tế; lấy `email` và `email_verified` từ token đã ký phía server |
| **Authorization & Accept List** | Kiểm tra trong `MockDataService` + `ProtectedRoute` (kèm chặn tự nâng quyền `teacher`, chặn tự khóa tài khoản giảng viên, kiểm tra `classId` hợp lệ) | Enforce phía server bằng PostgreSQL RLS hoặc Worker API middleware; không bao giờ tin role/status client gửi lên |
| **Bảo vệ đáp án & giải thích** | Tách `StudentQuestionPayload` (không có `correctOptionId`, `explanation`) khỏi `Question` | Bảng `questions` không mở quyền `SELECT` cột đáp án cho role `student`; tạo attempt và chấm điểm bằng RPC `SECURITY DEFINER` hoặc backend endpoint |
| **Autosave & Concurrency** | `AutosaveCoordinator` (debounce 350ms, bảo vệ in-flight race, giữ failed writes và chặn nộp bài nếu flush thất bại) + `clientRevision > existing.revision` | Unique constraint `(attempt_id, question_id)` + conditional `UPDATE ... WHERE revision < incoming_revision` trong database |
| **Idempotent Submit** | Chặn double-submit ở UI (`submittingRef`) + trả về kết quả đã lưu nếu `status === 'submitted'` | Transaction + `SELECT ... FOR UPDATE` trên bảng `attempts`; nếu đã `submitted` trả về bản ghi kết quả đã chốt |
| **Tách biệt dữ liệu** | Lọc theo `attempt.userId === currentUser.id` và xác thực quyền sở hữu ở `getAttempt`, `saveResponse`, `toggleFlagQuestion`, `submitAttempt`, `getAttemptResult` | RLS policy `auth.uid() = user_id` cho mọi truy vấn `attempts`, `attempt_responses`, `attempt_results` |
