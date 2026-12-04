# Mô hình dữ liệu & Lưu trữ Demo (DATA MODEL)

## 1. Các thực thể cốt lõi (`src/types/domain.ts`)

### Phân tách Role và AccessStatus
- `UserRole`: `'teacher' | 'student'`
- `AccessStatus`: `'pending' | 'active' | 'blocked'`
- `AuthResolutionStatus`: `AccessStatus | 'unregistered'`

Hai thuộc tính này luôn tách rời nhau: một sinh viên có thể có `role = 'student'` và `accessStatus = 'blocked'` mà không làm mất thông tin vai trò.

### Thực thể tài khoản & Accept List
- **`DemoClass`**: `id`, `code`, `name`, `academicYear`, `description`.
- **`AllowlistEntry`**: `id`, `email` (đã chuẩn hóa lowercase + trim), `displayName`, `studentCode?`, `classId`, `role`, `status`, `createdAt`, `approvedAt`, `approvedBy`.
- **`AccessRequest`**: `id`, `email`, `displayName`, `studentCode?`, `requestedClassId`, `status` (`pending | approved | rejected`), `createdAt`, `reviewedAt`, `reviewedBy`, `note?`.

### Thực thể nội dung học tập (4 cấp)
`Course` → `Chapter` → `Lesson` → `Topic`.

### Thực thể ngân hàng câu hỏi & bài làm (tách 3 mức payload)
1. **`Question` (Bank nội bộ):** chứa `correctOptionId` và `explanation`.
2. **`StudentQuestionPayload` (Đang làm bài):** chỉ chứa `id`, `topicId`, `difficulty`, `stem`, `options` (đã sắp xếp theo `attempt.optionOrders[questionId]`). Không chứa đáp án đúng hay giải thích.
3. **`AttemptResultPayload` (Sau khi nộp):** chứa `totalQuestions`, `correctCount`, `incorrectCount`, `unansweredCount`, `scorePercent`, `passThresholdPercent`, `passed`, và danh sách `GradedQuestionItem` kèm `selectedOptionId`, `correctOptionId`, `explanation`.

### Thực thể Attempt & Autosave Response
- **`Attempt`**: lưu cố định `questionIds: string[]`, `optionOrders: Record<string, string[]>`, `flaggedQuestionIds: string[]`, `config: QuizConfig`, `status` (`in_progress | submitted`), `startedAt`, `submittedAt`.
- **`AttemptResponse`**: lưu `attemptId`, `questionId`, `selectedOptionId`, `revision` (tăng đơn điệu), `savedAt`.

---

## 2. Persistence trong Demo MVP (LocalStorage)

Tất cả khóa đều có namespace và version `tdyquiz:demo:v1:*`:

| Key | Nội dung lưu trữ |
|---|---|
| `tdyquiz:demo:v1:auth` | Phiên đăng nhập mô phỏng hiện tại (`email`, `status`, `user`, `signedInAt`) — không chứa mật khẩu hay Google token |
| `tdyquiz:demo:v1:allowlist` | Danh sách Accept List hiện hành |
| `tdyquiz:demo:v1:requests` | Danh sách yêu cầu truy cập (pending / approved / rejected) |
| `tdyquiz:demo:v1:attempts` | Danh sách bài làm (đang làm và đã nộp), lưu cố định thứ tự câu hỏi và đáp án |
| `tdyquiz:demo:v1:responses` | Các lựa chọn autosave kèm số `revision` |
| `tdyquiz:demo:v1:history` | Kết quả chấm điểm đã chốt của các bài đã nộp |

Khi dữ liệu trong LocalStorage bị thiếu hoặc JSON hỏng, `readStoredJson` tự động quay về bộ seed hợp lệ mà không làm sập ứng dụng.
