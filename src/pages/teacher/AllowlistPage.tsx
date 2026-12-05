import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Edit3,
  ListPlus,
  Lock,
  Plus,
  Search,
  Trash2,
  Unlock,
  X,
} from 'lucide-react';
import { useAppServices } from '../../app/providers';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../components/common/StateViews';
import { AppShell } from '../../components/layout/AppShell';
import type {
  AccessStatus,
  AllowlistEntry,
  DemoClass,
} from '../../types/domain';
import { parseBulkEmails } from '../../utils/email';
import { formatDateTimeVi, getAccessStatusLabel } from '../../utils/format';

const MAX_BULK_ALLOWLIST_EMAILS = 500;

export function AllowlistPage() {
  const { user, dataService } = useAppServices();
  const [entries, setEntries] = useState<AllowlistEntry[]>([]);
  const [classes, setClasses] = useState<DemoClass[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [searchQuery, setSearchQuery] = useState('');
  const [classFilter, setClassFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | AccessStatus>('all');

  // Single Add / Edit Modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingEntry, setEditingEntry] = useState<AllowlistEntry | null>(null);
  const [formEmail, setFormEmail] = useState('');
  const [formName, setFormName] = useState('');
  const [formCode, setFormCode] = useState('');
  const [formClassId, setFormClassId] = useState('');
  const [formStatus, setFormStatus] = useState<AccessStatus>('active');
  const [formError, setFormError] = useState<string | null>(null);
  const [savingForm, setSavingForm] = useState(false);

  // Bulk Add Modal state
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkRawText, setBulkRawText] = useState('');
  const [bulkClassId, setBulkClassId] = useState('');
  const [bulkBusy, setBulkBusy] = useState(false);

  // Delete confirmation state
  const [deleteTarget, setDeleteTarget] = useState<AllowlistEntry | null>(null);
  const [deleting, setDeleting] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [allowlist, classList] = await Promise.all([
        dataService.listAllowlist(),
        dataService.listClasses(),
      ]);
      setEntries(allowlist);
      setClasses(classList);
      setBulkClassId((prev) => prev || classList[0]?.id || '');
      setFormClassId((prev) => prev || classList[0]?.id || '');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể tải danh sách Accept List.'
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

  const filteredEntries = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return entries.filter((entry) => {
      if (classFilter !== 'all' && entry.classId !== classFilter) return false;
      if (statusFilter !== 'all' && entry.status !== statusFilter) return false;
      if (!query) return true;
      return (
        entry.email.toLowerCase().includes(query) ||
        entry.displayName.toLowerCase().includes(query) ||
        (entry.studentCode ?? '').toLowerCase().includes(query)
      );
    });
  }, [entries, searchQuery, classFilter, statusFilter]);

  const bulkPreview = useMemo(
    () => parseBulkEmails(bulkRawText, entries),
    [bulkRawText, entries]
  );

  const openAddModal = () => {
    setEditingEntry(null);
    setFormEmail('');
    setFormName('');
    setFormCode('');
    setFormClassId(classes[0]?.id ?? '');
    setFormStatus('active');
    setFormError(null);
    setFormOpen(true);
  };

  const openEditModal = (entry: AllowlistEntry) => {
    setEditingEntry(entry);
    setFormEmail(entry.email);
    setFormName(entry.displayName);
    setFormCode(entry.studentCode ?? '');
    setFormClassId(entry.classId);
    setFormStatus(entry.status);
    setFormError(null);
    setFormOpen(true);
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    if (!formEmail.trim()) {
      setFormError('Vui lòng nhập email.');
      return;
    }
    if (!formName.trim()) {
      setFormError('Vui lòng nhập họ tên.');
      return;
    }

    try {
      setSavingForm(true);
      if (editingEntry) {
        await dataService.updateAllowlist(editingEntry.id, {
          email: formEmail,
          displayName: formName,
          studentCode: formCode,
          classId: formClassId,
          status: formStatus,
        });
        setFeedback(`Đã cập nhật thông tin cho ${formEmail.trim().toLowerCase()}.`);
      } else {
        await dataService.addAllowlist({
          email: formEmail,
          displayName: formName,
          studentCode: formCode || undefined,
          classId: formClassId,
          role: 'student',
          status: formStatus,
        });
        setFeedback(`Đã thêm ${formEmail.trim().toLowerCase()} vào Accept List.`);
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Không thể lưu bản ghi.'
      );
    } finally {
      setSavingForm(false);
    }
  };

  const handleToggleBlock = async (entry: AllowlistEntry) => {
    setFeedback(null);
    setError(null);
    const nextStatus: AccessStatus =
      entry.status === 'blocked' ? 'active' : 'blocked';
    try {
      await dataService.updateAllowlist(entry.id, { status: nextStatus });
      setFeedback(
        nextStatus === 'blocked'
          ? `Đã khóa quyền truy cập tài khoản ${entry.email}.`
          : `Đã kích hoạt lại tài khoản ${entry.email}.`
      );
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể thay đổi trạng thái tài khoản.'
      );
    }
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await dataService.removeAllowlist(deleteTarget.id);
      setFeedback(`Đã xóa ${deleteTarget.email} khỏi Accept List.`);
      setDeleteTarget(null);
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể xóa tài khoản.'
      );
    } finally {
      setDeleting(false);
    }
  };

  const bulkExceedsLimit =
    bulkPreview.validEmails.length > MAX_BULK_ALLOWLIST_EMAILS;

  const handleConfirmBulkAdd = async () => {
    if (
      bulkPreview.validEmails.length === 0 ||
      bulkExceedsLimit ||
      !bulkClassId
    ) {
      return;
    }
    setBulkBusy(true);
    try {
      const result = await dataService.bulkAddAllowlist(
        bulkPreview.validEmails,
        bulkClassId
      );
      setFeedback(
        `Đã thêm ${result.added.length} email hợp lệ vào lớp ${
          classMap.get(bulkClassId)?.code ?? bulkClassId
        }.`
      );
      setBulkRawText('');
      setBulkOpen(false);
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể thêm danh sách email.'
      );
    } finally {
      setBulkBusy(false);
    }
  };

  return (
    <AppShell pageTitle="Accept List">
      <div className="space-y-6">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div className="max-w-xl">
            <h1 className="text-2xl font-bold tracking-tight text-[#172422]">
              Quản lý Accept List
            </h1>
            <p className="mt-1 text-sm text-[#5A6B68]">
              Email được chuẩn hóa (trim + lowercase) trước khi kiểm tra trùng
              lặp. Hỗ trợ Gmail và Google Workspace.
            </p>
          </div>

          <div className="flex shrink-0 flex-wrap gap-2 sm:flex-nowrap">
            <button
              type="button"
              onClick={() => {
                setBulkRawText('');
                setBulkOpen(true);
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#DFE6E3] bg-white px-4 py-2 text-sm font-medium text-[#172422] hover:bg-[#F6F8F7] whitespace-nowrap"
            >
              <ListPlus className="h-4 w-4" aria-hidden="true" />
              Thêm nhiều email
            </button>
            <button
              type="button"
              onClick={openAddModal}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0B5D56] px-4 py-2 text-sm font-medium text-white hover:bg-[#084741] whitespace-nowrap"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Thêm email
            </button>
          </div>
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

        {/* Search & Filter Controls */}
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1 lg:max-w-sm">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5A6B68]"
              aria-hidden="true"
            />
            <label htmlFor="allowlist-search" className="sr-only">
              Tìm theo email, họ tên hoặc mã sinh viên
            </label>
            <input
              id="allowlist-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm email, họ tên, mã sinh viên..."
              className="min-h-[42px] w-full rounded-lg border border-[#DFE6E3] bg-white pl-9 pr-3 text-sm text-[#172422] focus:border-[#0B5D56] focus:outline-none focus:ring-2 focus:ring-[#0B5D56]/20"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <label htmlFor="allowlist-class-filter" className="sr-only">
              Lọc theo lớp
            </label>
            <select
              id="allowlist-class-filter"
              value={classFilter}
              onChange={(e) => setClassFilter(e.target.value)}
              className="min-h-[42px] rounded-lg border border-[#DFE6E3] bg-white px-3 text-sm text-[#172422] focus:border-[#0B5D56] focus:outline-none"
            >
              <option value="all">Tất cả lớp</option>
              {classes.map((cls) => (
                <option key={cls.id} value={cls.id}>
                  {cls.code} — {cls.name}
                </option>
              ))}
            </select>

            <div
              className="flex items-center gap-1 rounded-lg bg-[#EBF0EE] p-1"
              role="group"
              aria-label="Lọc theo trạng thái tài khoản"
            >
              {(
                [
                  ['all', 'Tất cả'],
                  ['active', 'Hoạt động'],
                  ['pending', 'Chờ duyệt'],
                  ['blocked', 'Bị khóa'],
                ] as const
              ).map(([val, label]) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setStatusFilter(val)}
                  className={`min-h-[34px] rounded-md px-2.5 text-xs font-medium transition-colors whitespace-nowrap ${
                    statusFilter === val
                      ? 'bg-white text-[#172422] shadow-xs'
                      : 'text-[#5A6B68] hover:text-[#172422]'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
        </div>

        {loading ? (
          <LoadingState label="Đang tải danh sách Accept List..." />
        ) : filteredEntries.length === 0 ? (
          <EmptyState
            title="Không có tài khoản nào khớp bộ lọc"
            description="Thử xóa từ khóa tìm kiếm hoặc thêm email sinh viên mới vào danh sách."
          />
        ) : (
          <div className="overflow-hidden rounded-xl border border-[#DFE6E3] bg-white">
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left text-sm">
                <thead>
                  <tr className="border-b border-[#DFE6E3] bg-[#F6F8F7] text-xs font-semibold text-[#5A6B68]">
                    <th className="px-5 py-3">Tài khoản</th>
                    <th className="px-4 py-3">Lớp / Mã SV</th>
                    <th className="px-4 py-3">Vai trò</th>
                    <th className="px-4 py-3">Trạng thái</th>
                    <th className="px-4 py-3">Duyệt lúc</th>
                    <th className="px-5 py-3 text-right">Thao tác</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EBF0EE]">
                  {filteredEntries.map((entry) => {
                    const isSelf = entry.email === user?.email;
                    const cls = classMap.get(entry.classId);
                    return (
                      <tr
                        key={entry.id}
                        className="transition-colors hover:bg-[#F6F8F7]/60"
                      >
                        <td className="px-5 py-3.5">
                          <p className="font-medium text-[#172422]">
                            {entry.displayName}
                          </p>
                          <p className="font-mono text-xs text-[#5A6B68]">
                            {entry.email}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-[#172422]">
                          <p className="font-medium">
                            {cls?.code ?? entry.classId}
                          </p>
                          <p className="font-mono text-[#5A6B68]">
                            {entry.studentCode ?? '—'}
                          </p>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-[#5A6B68]">
                          {entry.role === 'teacher' ? 'Giảng viên' : 'Sinh viên'}
                        </td>
                        <td className="px-4 py-3.5 text-xs font-semibold">
                          <span
                            className={
                              entry.status === 'active'
                                ? 'text-[#0B5D56]'
                                : entry.status === 'pending'
                                  ? 'text-[#B45309]'
                                  : 'text-[#B91C1C]'
                            }
                          >
                            {getAccessStatusLabel(entry.status)}
                          </span>
                        </td>
                        <td className="px-4 py-3.5 text-xs text-[#5A6B68] tabular-nums">
                          <p>{formatDateTimeVi(entry.approvedAt)}</p>
                          {entry.approvedBy ? (
                            <p className="truncate max-w-[160px] text-[11px]">
                              {entry.approvedBy}
                            </p>
                          ) : null}
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(entry)}
                              aria-label={`Sửa ${entry.email}`}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#5A6B68] hover:bg-[#EBF0EE] hover:text-[#172422]"
                            >
                              <Edit3 className="h-4 w-4" />
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => void handleToggleBlock(entry)}
                              aria-label={
                                entry.status === 'blocked'
                                  ? `Kích hoạt lại ${entry.email}`
                                  : `Khóa ${entry.email}`
                              }
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#5A6B68] hover:bg-[#EBF0EE] hover:text-[#172422] disabled:opacity-30"
                            >
                              {entry.status === 'blocked' ? (
                                <Unlock className="h-4 w-4 text-[#0B5D56]" />
                              ) : (
                                <Lock className="h-4 w-4 text-[#B45309]" />
                              )}
                            </button>
                            <button
                              type="button"
                              disabled={isSelf}
                              onClick={() => setDeleteTarget(entry)}
                              aria-label={`Xóa ${entry.email}`}
                              className="inline-flex h-9 w-9 items-center justify-center rounded-lg text-[#5A6B68] hover:bg-[#FEF2F2] hover:text-[#B91C1C] disabled:opacity-30"
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile List */}
            <div className="divide-y divide-[#EBF0EE] md:hidden">
              {filteredEntries.map((entry) => {
                const isSelf = entry.email === user?.email;
                const cls = classMap.get(entry.classId);
                return (
                  <div key={entry.id} className="p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-semibold text-[#172422]">
                          {entry.displayName}
                        </p>
                        <p className="truncate font-mono text-xs text-[#5A6B68]">
                          {entry.email}
                        </p>
                      </div>
                      <span
                        className={`text-xs font-semibold whitespace-nowrap ${
                          entry.status === 'active'
                            ? 'text-[#0B5D56]'
                            : entry.status === 'pending'
                              ? 'text-[#B45309]'
                              : 'text-[#B91C1C]'
                        }`}
                      >
                        {getAccessStatusLabel(entry.status)}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-[#5A6B68]">
                      {cls?.code ?? entry.classId}
                      {entry.studentCode ? ` · ${entry.studentCode}` : ''} ·{' '}
                      {entry.role === 'teacher' ? 'Giảng viên' : 'Sinh viên'}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={() => openEditModal(entry)}
                        className="min-h-[38px] rounded-lg border border-[#DFE6E3] px-3 text-xs font-medium text-[#172422]"
                      >
                        Sửa
                      </button>
                      {!isSelf ? (
                        <>
                          <button
                            type="button"
                            onClick={() => void handleToggleBlock(entry)}
                            className="min-h-[38px] rounded-lg border border-[#DFE6E3] px-3 text-xs font-medium text-[#172422]"
                          >
                            {entry.status === 'blocked'
                              ? 'Kích hoạt lại'
                              : 'Khóa'}
                          </button>
                          <button
                            type="button"
                            onClick={() => setDeleteTarget(entry)}
                            className="min-h-[38px] rounded-lg border border-[#F5C6C6] px-3 text-xs font-medium text-[#B91C1C]"
                          >
                            Xóa
                          </button>
                        </>
                      ) : null}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>

      {/* Add / Edit Modal */}
      {formOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#172422]/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="allowlist-form-title"
        >
          <div className="w-full max-w-md rounded-xl border border-[#DFE6E3] bg-white p-6 shadow-lg">
            <div className="flex items-center justify-between">
              <h2
                id="allowlist-form-title"
                className="text-lg font-semibold text-[#172422]"
              >
                {editingEntry ? 'Chỉnh sửa tài khoản' : 'Thêm email vào Accept List'}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                aria-label="Đóng biểu mẫu"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#5A6B68] hover:bg-[#F6F8F7]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveForm(e)}
              className="mt-4 space-y-3.5"
              noValidate
            >
              <div>
                <label
                  htmlFor="al-email"
                  className="block text-xs font-medium text-[#172422]"
                >
                  Email Google / Google Workspace *
                </label>
                <input
                  id="al-email"
                  type="email"
                  required
                  value={formEmail}
                  onChange={(e) => setFormEmail(e.target.value)}
                  placeholder="sinhvien@campus.edu.vn"
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] px-3 text-sm text-[#172422]"
                />
              </div>

              <div>
                <label
                  htmlFor="al-name"
                  className="block text-xs font-medium text-[#172422]"
                >
                  Họ và tên *
                </label>
                <input
                  id="al-name"
                  type="text"
                  required
                  value={formName}
                  onChange={(e) => setFormName(e.target.value)}
                  placeholder="Nguyễn Văn An"
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] px-3 text-sm text-[#172422]"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label
                    htmlFor="al-class"
                    className="block text-xs font-medium text-[#172422]"
                  >
                    Lớp
                  </label>
                  <select
                    id="al-class"
                    value={formClassId}
                    onChange={(e) => setFormClassId(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 text-sm text-[#172422]"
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
                    htmlFor="al-code"
                    className="block text-xs font-medium text-[#172422]"
                  >
                    Mã sinh viên
                  </label>
                  <input
                    id="al-code"
                    type="text"
                    value={formCode}
                    onChange={(e) => setFormCode(e.target.value)}
                    placeholder="YK24088"
                    className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] px-3 font-mono text-sm text-[#172422]"
                  />
                </div>
              </div>

              <div>
                <label
                  htmlFor="al-status"
                  className="block text-xs font-medium text-[#172422]"
                >
                  Trạng thái truy cập
                </label>
                <select
                  id="al-status"
                  value={formStatus}
                  onChange={(e) => setFormStatus(e.target.value as AccessStatus)}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 text-sm text-[#172422]"
                >
                  <option value="active">Đang hoạt động (active)</option>
                  <option value="pending">Chờ duyệt (pending)</option>
                  <option value="blocked">Bị khóa (blocked)</option>
                </select>
              </div>

              {formError ? (
                <div
                  className="flex items-start gap-2 rounded-lg border border-[#F5C6C6] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
                  role="alert"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              ) : null}

              <div className="flex justify-end gap-2 pt-3">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="min-h-[42px] rounded-lg border border-[#DFE6E3] bg-white px-4 text-sm font-medium text-[#172422]"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingForm}
                  className="min-h-[42px] rounded-lg bg-[#0B5D56] px-4 text-sm font-medium text-white hover:bg-[#084741] disabled:opacity-50"
                >
                  {savingForm ? 'Đang lưu...' : 'Lưu thông tin'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Bulk Add Modal */}
      {bulkOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#172422]/45 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-add-title"
        >
          <div className="w-full max-w-lg rounded-xl border border-[#DFE6E3] bg-white p-6 shadow-lg">
            <div className="flex items-center justify-between">
              <h2
                id="bulk-add-title"
                className="text-lg font-semibold text-[#172422]"
              >
                Thêm nhiều email cùng lúc (Bulk Add)
              </h2>
              <button
                type="button"
                onClick={() => setBulkOpen(false)}
                aria-label="Đóng hộp thoại thêm nhiều email"
                className="flex h-9 w-9 items-center justify-center rounded-lg text-[#5A6B68] hover:bg-[#F6F8F7]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 space-y-4">
              <div>
                <label
                  htmlFor="bulk-class"
                  className="block text-xs font-medium text-[#172422]"
                >
                  Gán vào lớp
                </label>
                <select
                  id="bulk-class"
                  value={bulkClassId}
                  onChange={(e) => setBulkClassId(e.target.value)}
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 text-sm text-[#172422]"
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
                  htmlFor="bulk-emails-textarea"
                  className="block text-xs font-medium text-[#172422]"
                >
                  Danh sách email (mỗi dòng một email)
                </label>
                <textarea
                  id="bulk-emails-textarea"
                  rows={6}
                  value={bulkRawText}
                  onChange={(e) => setBulkRawText(e.target.value)}
                  placeholder={
                    'sv10@campus.edu.vn\nsv11@gmail.com\nSV12@Example.test'
                  }
                  className="mt-1 w-full rounded-lg border border-[#DFE6E3] p-3 font-mono text-xs text-[#172422] focus:border-[#0B5D56] focus:outline-none"
                />
              </div>

              {/* Validation & Duplicate Preview */}
              <div className="rounded-lg border border-[#DFE6E3] bg-[#F6F8F7] p-3.5 text-xs tabular-nums">
                <p className="font-semibold text-[#172422]">
                  Kết quả kiểm tra trước khi thêm:
                </p>
                <div className="mt-2 grid grid-cols-3 gap-2">
                  <div>
                    <p className="text-[#5A6B68]">Hợp lệ sẽ thêm</p>
                    <p className="mt-0.5 font-mono text-base font-semibold text-[#0B5D56]">
                      {bulkPreview.validEmails.length}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#5A6B68]">Trùng lặp bỏ qua</p>
                    <p className="mt-0.5 font-mono text-base font-semibold text-[#B45309]">
                      {bulkPreview.duplicateInInput.length +
                        bulkPreview.duplicateInAllowlist.length}
                    </p>
                  </div>
                  <div>
                    <p className="text-[#5A6B68]">Không hợp lệ</p>
                    <p className="mt-0.5 font-mono text-base font-semibold text-[#B91C1C]">
                      {bulkPreview.invalidLines.length}
                    </p>
                  </div>
                </div>

                {bulkPreview.invalidLines.length > 0 ? (
                  <p className="mt-2 text-[#B91C1C]">
                    Dòng sai định dạng: {bulkPreview.invalidLines.join(', ')}
                  </p>
                ) : null}
                {bulkPreview.duplicateInAllowlist.length > 0 ? (
                  <p className="mt-1 text-[#B45309]">
                    Đã có trong Accept List:{' '}
                    {bulkPreview.duplicateInAllowlist.join(', ')}
                  </p>
                ) : null}
                {bulkExceedsLimit ? (
                  <p className="mt-2 font-medium text-[#B91C1C]" role="alert">
                    Mỗi lần thêm tối đa {MAX_BULK_ALLOWLIST_EMAILS} email (hiện có{' '}
                    {bulkPreview.validEmails.length} email hợp lệ). Vui lòng chia nhỏ
                    danh sách trước khi gửi.
                  </p>
                ) : null}
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setBulkOpen(false)}
                  className="min-h-[42px] rounded-lg border border-[#DFE6E3] bg-white px-4 text-sm font-medium text-[#172422]"
                >
                  Hủy
                </button>
                <button
                  type="button"
                  disabled={
                    bulkPreview.validEmails.length === 0 ||
                    bulkExceedsLimit ||
                    bulkBusy
                  }
                  onClick={() => void handleConfirmBulkAdd()}
                  className="min-h-[42px] rounded-lg bg-[#0B5D56] px-4 text-sm font-medium text-white hover:bg-[#084741] disabled:opacity-50"
                >
                  {bulkBusy
                    ? 'Đang thêm...'
                    : `Xác nhận thêm (${bulkPreview.validEmails.length} email)`}
                </button>
              </div>
            </div>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Xóa tài khoản khỏi Accept List?"
        description={
          deleteTarget
            ? `Email ${deleteTarget.email} sẽ bị gỡ khỏi danh sách được phép truy cập. Người dùng sẽ không còn quyền vào khu vực học tập.`
            : ''
        }
        confirmLabel="Xác nhận xóa"
        tone="danger"
        busy={deleting}
        onConfirm={() => void handleConfirmDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </AppShell>
  );
}
