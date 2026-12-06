import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Ban,
  CheckCircle2,
  ClipboardCheck,
  Clock,
  LogOut,
  RefreshCw,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAppServices } from '../app/providers';
import { DemoModeBanner, LoadingState } from '../components/common/StateViews';
import type { AccessRequest, DemoClass } from '../types/domain';
import { formatDateTimeVi } from '../utils/format';

export function PendingAccessPage() {
  const {
    isDemoMode,
    session,
    dataService,
    refreshSession,
    syncProfileEmail,
    signOut,
  } = useAppServices();
  const navigate = useNavigate();

  const [classes, setClasses] = useState<DemoClass[]>([]);
  const [existingRequest, setExistingRequest] = useState<AccessRequest | null>(
    null
  );
  const [loading, setLoading] = useState(true);

  const [displayName, setDisplayName] = useState('');
  const [studentCode, setStudentCode] = useState('');
  const [selectedClassId, setSelectedClassId] = useState('');
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [syncingEmail, setSyncingEmail] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [successMessage, setSuccessMessage] = useState<string | null>(null);

  useEffect(() => {
    if (!session || session.status === 'owner_bootstrap_required') {
      navigate('/login', { replace: true });
      return;
    }
    if (session.status === 'active' && session.user) {
      navigate(
        session.user.role === 'teacher' || session.user.role === 'owner'
          ? '/teacher'
          : '/student',
        { replace: true }
      );
      return;
    }

    if (session.status === 'blocked') {
      setLoading(false);
      return;
    }

    let active = true;
    Promise.all([
      dataService.listClasses(),
      dataService.getAccessRequestByEmail(session.email),
    ])
      .then(([clsList, req]) => {
        if (!active) return;
        setClasses(clsList);
        setExistingRequest(req);
        if (req) {
          setDisplayName(req.displayName);
          setStudentCode(req.studentCode ?? '');
          setSelectedClassId(req.requestedClassId);
          setNote(req.note ?? '');
        } else {
          setDisplayName(session.user?.displayName ?? '');
          setSelectedClassId(clsList[0]?.id ?? '');
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : 'Không thể tải thông tin lớp và trạng thái yêu cầu truy cập.',
        );
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [session, dataService, navigate]);

  if (!session || session.status === 'owner_bootstrap_required') {
    return null;
  }

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSuccessMessage(null);

    if (displayName.trim().length < 2) {
      setError('Vui lòng nhập họ và tên đầy đủ (tối thiểu 2 ký tự).');
      return;
    }
    if (!selectedClassId) {
      setError('Vui lòng chọn lớp học.');
      return;
    }

    try {
      setSubmitting(true);
      const created = await dataService.submitAccessRequest({
        email: session.email,
        displayName,
        studentCode: studentCode || undefined,
        requestedClassId: selectedClassId,
        note: note || undefined,
      });
      setExistingRequest(created);
      await refreshSession();
      setSuccessMessage(
        'Đã gửi yêu cầu cấp quyền truy cập. Vui lòng chờ giảng viên phê duyệt.'
      );
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể gửi yêu cầu truy cập.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleRefresh = async () => {
    const next = await refreshSession();
    if (next && next.status === 'active' && next.user) {
      navigate(
        next.user.role === 'teacher' || next.user.role === 'owner'
          ? '/teacher'
          : '/student',
        { replace: true }
      );
    }
  };

  const handleSyncEmail = async () => {
    setError(null);
    setSuccessMessage(null);
    try {
      setSyncingEmail(true);
      const next = await syncProfileEmail();
      if (next && next.status === 'active' && next.user) {
        navigate(
          next.user.role === 'teacher' || next.user.role === 'owner'
            ? '/teacher'
            : '/student',
          { replace: true }
        );
      } else {
        setSuccessMessage('Đã đồng bộ email tài khoản Google mới.');
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể đồng bộ email mới cho tài khoản.'
      );
    } finally {
      setSyncingEmail(false);
    }
  };

  const handleSignOut = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  const classMap = new Map(classes.map((c) => [c.id, c]));

  return (
    <div className="min-h-screen bg-[#F6F8F7] text-[#172422]">
      <header className="border-b border-[#DFE6E3] bg-white">
        <div className="mx-auto flex h-16 max-w-3xl items-center justify-between px-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0B5D56] text-white">
              <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
            </div>
            <span className="text-lg font-bold tracking-tight">TdyQuiz</span>
          </div>
          <button
            type="button"
            onClick={() => void handleSignOut()}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#DFE6E3] bg-white px-3.5 py-2 text-xs font-medium text-[#172422] hover:bg-[#F6F8F7]"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Đổi tài khoản
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-3xl px-4 py-8 sm:px-6">
        <DemoModeBanner compact />

        {session.emailMismatch && session.tokenEmail ? (
          <div
            className="mt-4 flex flex-col gap-3 rounded-xl border border-[#FDE68A] bg-[#FFFBEB] p-4 text-sm text-[#92400E] sm:flex-row sm:items-center sm:justify-between"
            role="status"
          >
            <p>
              Email trên token Google (
              <span className="font-mono font-medium">{session.tokenEmail}</span>)
              khác với email hồ sơ hiện tại (
              <span className="font-mono font-medium">{session.email}</span>).
            </p>
            <button
              type="button"
              disabled={syncingEmail}
              onClick={() => void handleSyncEmail()}
              className="inline-flex min-h-[40px] shrink-0 items-center justify-center rounded-lg bg-[#B45309] px-3.5 py-2 text-xs font-medium text-white hover:bg-[#92400E] disabled:opacity-60"
            >
              {syncingEmail ? 'Đang đồng bộ...' : 'Đồng bộ email Google mới'}
            </button>
          </div>
        ) : null}

        {loading ? (
          <div className="mt-6">
            <LoadingState label="Đang kiểm tra trạng thái truy cập..." />
          </div>
        ) : session.status === 'blocked' ? (
          <section className="mt-6 rounded-xl border border-[#F5C6C6] bg-white p-6 sm:p-8">
            <div className="flex items-start gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[#FEF2F2] text-[#B91C1C]">
                <Ban className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="text-xl font-semibold text-[#7F1D1D]">
                  Tài khoản đang bị khóa quyền truy cập
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-[#5A6B68]">
                  Email{' '}
                  <span className="font-mono font-medium text-[#172422]">
                    {session.email}
                  </span>{' '}
                  hiện có trạng thái{' '}
                  <strong className="text-[#B91C1C]">Bị khóa (blocked)</strong>{' '}
                  trong Accept List. Bạn không thể truy cập khóa học, ngân hàng
                  câu hỏi hoặc lịch sử làm bài cho đến khi giảng viên kích hoạt
                  lại.
                </p>

                <div className="mt-6 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => void handleRefresh()}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#DFE6E3] bg-white px-4 py-2 text-sm font-medium text-[#172422] hover:bg-[#F6F8F7]"
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    Kiểm tra lại trạng thái
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0B5D56] px-4 py-2 text-sm font-medium text-white hover:bg-[#084741]"
                  >
                    Quay lại trang đăng nhập
                  </button>
                </div>
              </div>
            </div>
          </section>
        ) : session.status === 'pending' ? (
          <section className="mt-6 rounded-xl border border-[#DFE6E3] bg-white p-6 sm:p-8">
            <div className="flex items-start gap-4">
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-lg bg-[#FEF3C7] text-[#B45309]">
                <Clock className="h-6 w-6" aria-hidden="true" />
              </div>
              <div className="min-w-0 flex-1">
                <h1 className="text-xl font-semibold text-[#172422]">
                  Tài khoản đang chờ giảng viên phê duyệt
                </h1>
                <p className="mt-2 text-sm leading-relaxed text-[#5A6B68]">
                  Email{' '}
                  <span className="font-mono font-medium text-[#172422]">
                    {session.email}
                  </span>{' '}
                  đã được ghi nhận với trạng thái{' '}
                  <strong className="text-[#B45309]">Chờ duyệt (pending)</strong>.
                  Sau khi giảng viên chấp nhận trong mục Yêu cầu chờ duyệt, bạn
                  có thể truy cập đầy đủ các khóa học được phân công.
                </p>

                {successMessage ? (
                  <div
                    className="mt-4 flex items-center gap-2 rounded-lg border border-[#C6E4DC] bg-[#EBF5F3] px-3.5 py-2.5 text-sm text-[#0B5D56]"
                    role="status"
                  >
                    <CheckCircle2 className="h-4 w-4 shrink-0" />
                    <span>{successMessage}</span>
                  </div>
                ) : null}

                {existingRequest ? (
                  <dl className="mt-5 grid gap-3 rounded-lg border border-[#DFE6E3] bg-[#F6F8F7] p-4 text-sm sm:grid-cols-2">
                    <div>
                      <dt className="text-xs text-[#5A6B68]">Họ và tên</dt>
                      <dd className="mt-0.5 font-medium text-[#172422]">
                        {existingRequest.displayName}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-[#5A6B68]">Lớp đăng ký</dt>
                      <dd className="mt-0.5 font-medium text-[#172422]">
                        {classMap.get(existingRequest.requestedClassId)?.code ??
                          existingRequest.requestedClassId}{' '}
                        —{' '}
                        {classMap.get(existingRequest.requestedClassId)?.name ??
                          ''}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-[#5A6B68]">Mã sinh viên</dt>
                      <dd className="mt-0.5 font-mono text-[#172422]">
                        {existingRequest.studentCode ?? 'Không cung cấp'}
                      </dd>
                    </div>
                    <div>
                      <dt className="text-xs text-[#5A6B68]">Thời điểm gửi</dt>
                      <dd className="mt-0.5 tabular-nums text-[#172422]">
                        {formatDateTimeVi(existingRequest.createdAt)}
                      </dd>
                    </div>
                  </dl>
                ) : null}

                <div className="mt-6 flex flex-wrap gap-3">
                  <button
                    type="button"
                    onClick={() => void handleRefresh()}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0B5D56] px-4 py-2 text-sm font-medium text-white hover:bg-[#084741]"
                  >
                    <RefreshCw className="h-4 w-4" aria-hidden="true" />
                    Kiểm tra trạng thái duyệt
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleSignOut()}
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#DFE6E3] bg-white px-4 py-2 text-sm font-medium text-[#172422] hover:bg-[#F6F8F7]"
                  >
                    {isDemoMode
                      ? 'Đăng xuất để thử tài khoản Giảng viên'
                      : 'Đăng xuất để đổi tài khoản'}
                  </button>
                </div>
              </div>
            </div>
          </section>
        ) : (
          /* Unregistered Email -> Access Request Form */
          <section className="mt-6 rounded-xl border border-[#DFE6E3] bg-white p-6 sm:p-8">
            <h1 className="text-xl font-semibold text-[#172422]">
              Email chưa có trong danh sách truy cập
            </h1>
            <p className="mt-2 text-sm leading-relaxed text-[#5A6B68]">
              {isDemoMode
                ? 'Bạn đang đăng nhập mô phỏng bằng '
                : 'Bạn đang đăng nhập bằng tài khoản Google '}
              <span className="font-mono font-medium text-[#172422]">
                {session.email}
              </span>
              . Email này chưa nằm trong Accept List của lớp. Hãy điền thông tin
              bên dưới để gửi yêu cầu truy cập tới giảng viên.
            </p>

            {existingRequest?.status === 'rejected' ? (
              <div
                className="mt-4 flex items-start gap-2.5 rounded-lg border border-[#F5C6C6] bg-[#FEF2F2] p-3.5 text-sm text-[#991B1B]"
                role="alert"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>
                  Yêu cầu trước đó của bạn đã bị từ chối lúc{' '}
                  {formatDateTimeVi(existingRequest.reviewedAt)}. Bạn có thể cập
                  nhật thông tin lớp và gửi lại yêu cầu mới.
                </span>
              </div>
            ) : null}

            <form
              onSubmit={(e) => void handleSubmitRequest(e)}
              className="mt-6 space-y-4"
              noValidate
            >
              <div>
                <label
                  htmlFor="req-fullname"
                  className="block text-sm font-medium text-[#172422]"
                >
                  Họ và tên <span className="text-[#B91C1C]">*</span>
                </label>
                <input
                  id="req-fullname"
                  type="text"
                  required
                  value={displayName}
                  onChange={(e) => setDisplayName(e.target.value)}
                  placeholder="Nguyễn Minh Khôi"
                  className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3.5 py-2 text-sm text-[#172422] focus:border-[#0B5D56] focus:outline-none focus:ring-2 focus:ring-[#0B5D56]/20"
                />
              </div>

              <div className="grid gap-4 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="req-class"
                    className="block text-sm font-medium text-[#172422]"
                  >
                    Lớp học <span className="text-[#B91C1C]">*</span>
                  </label>
                  <select
                    id="req-class"
                    value={selectedClassId}
                    onChange={(e) => setSelectedClassId(e.target.value)}
                    className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3.5 py-2 text-sm text-[#172422] focus:border-[#0B5D56] focus:outline-none focus:ring-2 focus:ring-[#0B5D56]/20"
                  >
                    {classes.map((cls) => (
                      <option key={cls.id} value={cls.id}>
                        {cls.code} — {cls.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label
                    htmlFor="req-student-code"
                    className="block text-sm font-medium text-[#172422]"
                  >
                    Mã sinh viên (không bắt buộc)
                  </label>
                  <input
                    id="req-student-code"
                    type="text"
                    value={studentCode}
                    onChange={(e) => setStudentCode(e.target.value)}
                    placeholder="Ví dụ: YK24099"
                    className="mt-1.5 min-h-[44px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3.5 py-2 font-mono text-sm text-[#172422] focus:border-[#0B5D56] focus:outline-none focus:ring-2 focus:ring-[#0B5D56]/20"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="req-note"
                  className="block text-sm font-medium text-[#172422]"
                >
                  Ghi chú cho giảng viên (không bắt buộc)
                </label>
                <textarea
                  id="req-note"
                  rows={3}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Ví dụ: Em học nhóm thực hành chiều thứ Tư..."
                  className="mt-1.5 w-full rounded-lg border border-[#DFE6E3] bg-white px-3.5 py-2 text-sm text-[#172422] focus:border-[#0B5D56] focus:outline-none focus:ring-2 focus:ring-[#0B5D56]/20"
                />
              </div>

              {error ? (
                <div
                  className="flex items-start gap-2 rounded-lg border border-[#F5C6C6] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]"
                  role="alert"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{error}</span>
                </div>
              ) : null}

              <div className="flex flex-wrap items-center gap-3 pt-2">
                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#0B5D56] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#084741] disabled:opacity-60"
                >
                  {submitting
                    ? 'Đang gửi yêu cầu...'
                    : 'Gửi yêu cầu quyền truy cập'}
                </button>
                <button
                  type="button"
                  onClick={() => void handleSignOut()}
                  className="inline-flex min-h-[44px] items-center justify-center rounded-lg border border-[#DFE6E3] bg-white px-4 py-2.5 text-sm font-medium text-[#172422] hover:bg-[#F6F8F7]"
                >
                  Hủy & Quay lại
                </button>
              </div>
            </form>
          </section>
        )}
      </main>
    </div>
  );
}
