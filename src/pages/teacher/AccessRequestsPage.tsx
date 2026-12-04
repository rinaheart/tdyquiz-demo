import { useCallback, useEffect, useMemo, useState } from 'react';
import { Check, CheckCircle2, X } from 'lucide-react';
import { useAppServices } from '../../app/providers';
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../components/common/StateViews';
import { AppShell } from '../../components/layout/AppShell';
import type {
  AccessRequest,
  AccessRequestStatus,
  DemoClass,
} from '../../types/domain';
import { formatDateTimeVi } from '../../utils/format';

export function AccessRequestsPage() {
  const { dataService } = useAppServices();
  const [requests, setRequests] = useState<AccessRequest[]>([]);
  const [classes, setClasses] = useState<DemoClass[]>([]);
  const [statusFilter, setStatusFilter] = useState<
    'pending' | 'all' | AccessRequestStatus
  >('pending');
  const [classSelections, setClassSelections] = useState<
    Record<string, string>
  >({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [allReqs, classList] = await Promise.all([
        dataService.listAllRequests(),
        dataService.listClasses(),
      ]);
      setRequests(allReqs);
      setClasses(classList);
      setClassSelections((prev) => {
        const next = { ...prev };
        for (const req of allReqs) {
          if (!next[req.id]) {
            next[req.id] = req.requestedClassId || classList[0]?.id || '';
          }
        }
        return next;
      });
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể tải danh sách yêu cầu truy cập.'
      );
    } finally {
      setLoading(false);
    }
  }, [dataService]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const classMap = useMemo(
    () => new Map(classes.map((c) => [c.id, c])),
    [classes]
  );

  const filteredRequests = useMemo(() => {
    if (statusFilter === 'all') return requests;
    return requests.filter((r) => r.status === statusFilter);
  }, [requests, statusFilter]);

  const pendingCount = useMemo(
    () => requests.filter((r) => r.status === 'pending').length,
    [requests]
  );

  const handleApprove = async (req: AccessRequest) => {
    setBusyId(req.id);
    setError(null);
    setFeedback(null);
    try {
      const assignedClass = classSelections[req.id] || req.requestedClassId;
      await dataService.approveRequest(req.id, assignedClass);
      setFeedback(
        `Đã chấp nhận ${req.email} và gán vào lớp ${
          classMap.get(assignedClass)?.code ?? assignedClass
        }.`
      );
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể duyệt yêu cầu.'
      );
    } finally {
      setBusyId(null);
    }
  };

  const handleReject = async (req: AccessRequest) => {
    setBusyId(req.id);
    setError(null);
    setFeedback(null);
    try {
      await dataService.rejectRequest(req.id);
      setFeedback(`Đã từ chối yêu cầu truy cập của ${req.email}.`);
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể từ chối yêu cầu.'
      );
    } finally {
      setBusyId(null);
    }
  };

  return (
    <AppShell pageTitle="Yêu cầu chờ duyệt">
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#172422]">
            Yêu cầu quyền truy cập
          </h1>
          <p className="mt-1 text-sm text-[#5A6B68]">
            Kiểm tra thông tin sinh viên đăng ký trước, chọn lớp phù hợp và phê
            duyệt để kích hoạt tài khoản.
          </p>
        </div>

        {feedback ? (
          <div
            className="flex items-center gap-2 rounded-lg border border-[#C6E4DC] bg-[#EBF5F3] px-4 py-3 text-sm text-[#0B5D56]"
            role="status"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{feedback}</span>
          </div>
        ) : null}

        {error ? <ErrorState message={error} /> : null}

        <div
          className="inline-flex items-center gap-1 rounded-lg bg-[#EBF0EE] p-1"
          role="group"
          aria-label="Lọc trạng thái yêu cầu"
        >
          {(
            [
              ['pending', `Chờ duyệt (${pendingCount})`],
              ['approved', 'Đã duyệt'],
              ['rejected', 'Đã từ chối'],
              ['all', 'Tất cả'],
            ] as const
          ).map(([val, label]) => (
            <button
              key={val}
              type="button"
              onClick={() => setStatusFilter(val)}
              className={`min-h-[36px] rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                statusFilter === val
                  ? 'bg-white text-[#172422] shadow-xs'
                  : 'text-[#5A6B68] hover:text-[#172422]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {loading ? (
          <LoadingState label="Đang tải danh sách yêu cầu..." />
        ) : filteredRequests.length === 0 ? (
          <EmptyState
            title="Không có yêu cầu nào trong mục này"
            description={
              statusFilter === 'pending'
                ? 'Tất cả yêu cầu đăng ký quyền truy cập đã được xử lý.'
                : 'Chưa có dữ liệu yêu cầu tương ứng với bộ lọc đã chọn.'
            }
          />
        ) : (
          <div className="space-y-3">
            {filteredRequests.map((req) => {
              const isPending = req.status === 'pending';
              const isBusy = busyId === req.id;
              const selectedClass =
                classSelections[req.id] ?? req.requestedClassId;

              return (
                <article
                  key={req.id}
                  className="rounded-xl border border-[#DFE6E3] bg-white p-5"
                >
                  <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-baseline gap-x-2.5 gap-y-0.5">
                        <h2 className="text-base font-semibold text-[#172422]">
                          {req.displayName}
                        </h2>
                        <span className="font-mono text-xs text-[#5A6B68]">
                          {req.email}
                        </span>
                      </div>

                      <p className="mt-1 text-xs text-[#5A6B68] tabular-nums">
                        <span>
                          Mã SV: {req.studentCode ?? 'Không cung cấp'}
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span>
                          Gửi lúc {formatDateTimeVi(req.createdAt)}
                        </span>
                        <span aria-hidden="true"> · </span>
                        <span
                          className={`font-semibold ${
                            req.status === 'approved'
                              ? 'text-[#0B5D56]'
                              : req.status === 'rejected'
                                ? 'text-[#B91C1C]'
                                : 'text-[#B45309]'
                          }`}
                        >
                          {req.status === 'pending'
                            ? 'Đang chờ duyệt'
                            : req.status === 'approved'
                              ? `Đã duyệt (${formatDateTimeVi(req.reviewedAt)})`
                              : `Đã từ chối (${formatDateTimeVi(req.reviewedAt)})`}
                        </span>
                      </p>

                      {req.note ? (
                        <p className="mt-2 rounded-lg bg-[#F6F8F7] px-3 py-2 text-xs text-[#5A6B68]">
                          Ghi chú: {req.note}
                        </p>
                      ) : null}
                    </div>

                    {isPending ? (
                      <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center">
                        <div>
                          <label
                            htmlFor={`assign-class-${req.id}`}
                            className="sr-only"
                          >
                            Gán lớp cho {req.email}
                          </label>
                          <select
                            id={`assign-class-${req.id}`}
                            value={selectedClass}
                            disabled={isBusy}
                            onChange={(e) =>
                              setClassSelections((prev) => ({
                                ...prev,
                                [req.id]: e.target.value,
                              }))
                            }
                            className="min-h-[42px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 text-xs font-medium text-[#172422] sm:w-44"
                          >
                            {classes.map((cls) => (
                              <option key={cls.id} value={cls.id}>
                                {cls.code} — {cls.name}
                              </option>
                            ))}
                          </select>
                        </div>

                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleApprove(req)}
                            aria-label={`Chấp nhận ${req.email}`}
                            className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#0B5D56] px-4 text-xs font-medium text-white hover:bg-[#084741] disabled:opacity-50 whitespace-nowrap sm:flex-none"
                          >
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                            Chấp nhận
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => void handleReject(req)}
                            aria-label={`Từ chối ${req.email}`}
                            className="inline-flex min-h-[42px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#F5C6C6] bg-white px-4 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2] disabled:opacity-50 whitespace-nowrap sm:flex-none"
                          >
                            <X className="h-3.5 w-3.5" aria-hidden="true" />
                            Từ chối
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="text-xs text-[#5A6B68]">
                        Lớp:{' '}
                        <span className="font-medium text-[#172422]">
                          {classMap.get(req.requestedClassId)?.code ??
                            req.requestedClassId}
                        </span>
                        {req.reviewedBy ? (
                          <p className="mt-0.5">Người xử lý: {req.reviewedBy}</p>
                        ) : null}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>
    </AppShell>
  );
}
