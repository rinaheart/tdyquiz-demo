import { useCallback, useEffect, useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  RotateCcw,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAppServices } from '../../app/providers';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import {
  DemoModeBanner,
  ErrorState,
  LoadingState,
} from '../../components/common/StateViews';
import { AppShell } from '../../components/layout/AppShell';
import type { DemoClass, TeacherDashboardSummary } from '../../types/domain';

export function TeacherDashboardPage() {
  const { user, dataService, resetDemoData } = useAppServices();
  const [summary, setSummary] = useState<TeacherDashboardSummary | null>(null);
  const [classes, setClasses] = useState<DemoClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [dashboardData, classList] = await Promise.all([
        dataService.getTeacherDashboard(),
        dataService.listClasses(),
      ]);
      setSummary(dashboardData);
      setClasses(classList);
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể tải dữ liệu bảng quản trị.'
      );
    } finally {
      setLoading(false);
    }
  }, [dataService]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const handleConfirmReset = async () => {
    setResetting(true);
    try {
      await resetDemoData();
      setResetOpen(false);
      setNotice('Đã khôi phục toàn bộ dữ liệu Demo về trạng thái gốc.');
      await loadData();
    } finally {
      setResetting(false);
    }
  };

  return (
    <AppShell pageTitle="Quản trị Giảng viên">
      <div className="space-y-6">
        <DemoModeBanner compact />

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-medium text-[#5A6B68]">
              {user?.displayName} · Giảng viên
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#172422]">
              Tổng quan quản trị lớp học
            </h1>
          </div>

          <button
            type="button"
            onClick={() => setResetOpen(true)}
            className="inline-flex min-h-[42px] items-center justify-center gap-2 rounded-lg border border-[#DFE6E3] bg-white px-4 py-2 text-xs font-medium text-[#172422] transition-colors hover:bg-[#F6F8F7] whitespace-nowrap shrink-0"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
            Reset Demo Data
          </button>
        </div>

        {notice ? (
          <div
            className="flex items-center gap-2 rounded-lg border border-[#C6E4DC] bg-[#EBF5F3] px-4 py-3 text-sm text-[#0B5D56]"
            role="status"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
        ) : null}

        {loading ? (
          <LoadingState label="Đang tải thống kê giảng dạy..." />
        ) : error ? (
          <ErrorState message={error} />
        ) : summary ? (
          <>
            {/* 6 Overview Metric Cards */}
            <section
              aria-label="Chỉ số tổng quan"
              className="grid grid-cols-2 gap-3 sm:grid-cols-3 sm:gap-4"
            >
              <div className="rounded-xl border border-[#DFE6E3] bg-white p-4 sm:p-5">
                <p className="text-xs text-[#5A6B68]">Số lớp demo</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#172422]">
                  {summary.classesCount}
                </p>
              </div>
              <div className="rounded-xl border border-[#DFE6E3] bg-white p-4 sm:p-5">
                <p className="text-xs text-[#5A6B68]">Tổng tài khoản sinh viên</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#172422]">
                  {summary.totalStudentsCount}
                </p>
              </div>
              <div className="rounded-xl border border-[#DFE6E3] bg-white p-4 sm:p-5">
                <p className="text-xs text-[#5A6B68]">Tài khoản đã duyệt</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#0B5D56]">
                  {summary.activeAccountsCount}
                </p>
              </div>
              <div className="rounded-xl border border-[#DFE6E3] bg-white p-4 sm:p-5">
                <p className="text-xs text-[#5A6B68]">Yêu cầu đang chờ duyệt</p>
                <p
                  className={`mt-2 font-mono text-2xl font-semibold tabular-nums ${
                    summary.pendingRequestsCount > 0
                      ? 'text-[#B45309]'
                      : 'text-[#172422]'
                  }`}
                >
                  {summary.pendingRequestsCount}
                </p>
              </div>
              <div className="rounded-xl border border-[#DFE6E3] bg-white p-4 sm:p-5">
                <p className="text-xs text-[#5A6B68]">Số chủ đề</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#172422]">
                  {summary.topicsCount}
                </p>
              </div>
              <div className="rounded-xl border border-[#DFE6E3] bg-white p-4 sm:p-5">
                <p className="text-xs text-[#5A6B68]">Số bài làm demo</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#172422]">
                  {summary.totalDemoAttemptsCount}
                </p>
              </div>
            </section>

            {/* Primary Teacher Actions */}
            <section className="grid gap-4 md:grid-cols-2">
              <div className="flex flex-col justify-between rounded-xl border border-[#DFE6E3] bg-white p-5 sm:p-6">
                <div>
                  <div className="flex items-center gap-2 text-[#0B5D56]">
                    <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                    <h2 className="text-base font-semibold text-[#172422]">
                      Quản lý Accept List
                    </h2>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-[#5A6B68]">
                    Thêm trước từng email hoặc dán danh sách nhiều email cùng
                    lúc (Bulk Add), chỉnh sửa lớp, khóa hoặc kích hoạt lại tài
                    khoản sinh viên.
                  </p>
                </div>
                <div className="mt-5">
                  <Link
                    to="/teacher/allowlist"
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0B5D56] px-4 py-2 text-sm font-medium text-white hover:bg-[#084741]"
                  >
                    <span>Mở Accept List</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </div>
              </div>

              <div className="flex flex-col justify-between rounded-xl border border-[#DFE6E3] bg-white p-5 sm:p-6">
                <div>
                  <div className="flex items-center gap-2 text-[#B45309]">
                    <UserCheck className="h-5 w-5" aria-hidden="true" />
                    <h2 className="text-base font-semibold text-[#172422]">
                      Yêu cầu truy cập chờ duyệt ({summary.pendingRequestsCount})
                    </h2>
                  </div>
                  <p className="mt-2 text-sm leading-relaxed text-[#5A6B68]">
                    Kiểm tra email, mã sinh viên và lớp do sinh viên gửi lên.
                    Chấp nhận để chuyển trạng thái sang hoạt động hoặc từ chối
                    yêu cầu không hợp lệ.
                  </p>
                </div>
                <div className="mt-5">
                  <Link
                    to="/teacher/requests"
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#DFE6E3] bg-white px-4 py-2 text-sm font-medium text-[#172422] hover:bg-[#F6F8F7]"
                  >
                    <span>Xem yêu cầu chờ duyệt</span>
                    <ArrowRight className="h-4 w-4" aria-hidden="true" />
                  </Link>
                </div>
              </div>
            </section>

            {/* Classes List */}
            <section className="rounded-xl border border-[#DFE6E3] bg-white p-5 sm:p-6">
              <h2 className="text-base font-semibold text-[#172422]">
                Danh sách lớp học phần (Demo)
              </h2>
              <div className="mt-4 divide-y divide-[#EBF0EE]">
                {classes.map((cls) => (
                  <div
                    key={cls.id}
                    className="flex flex-col gap-1 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div>
                      <p className="text-sm font-semibold text-[#172422]">
                        <span className="font-mono text-[#0B5D56]">
                          {cls.code}
                        </span>
                        <span aria-hidden="true"> — </span>
                        <span>{cls.name}</span>
                      </p>
                      <p className="mt-0.5 text-xs text-[#5A6B68]">
                        {cls.description}
                      </p>
                    </div>
                    <span className="text-xs text-[#5A6B68] tabular-nums whitespace-nowrap">
                      Năm học {cls.academicYear}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          </>
        ) : null}
      </div>

      <ConfirmDialog
        open={resetOpen}
        title="Xác nhận Reset Demo Data?"
        description="Thao tác này khôi phục Accept List, yêu cầu truy cập, bài làm và lịch sử về bộ dữ liệu mẫu ban đầu. Các thay đổi bạn vừa tạo sẽ bị xóa."
        confirmLabel="Khôi phục dữ liệu mẫu"
        tone="danger"
        busy={resetting}
        onConfirm={() => void handleConfirmReset()}
        onCancel={() => setResetOpen(false)}
      />
    </AppShell>
  );
}
