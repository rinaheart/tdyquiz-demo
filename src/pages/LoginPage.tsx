import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  ClipboardCheck,
  LogOut,
  RotateCcw,
  Shield,
  ShieldCheck,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAppServices } from '../app/providers';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { DemoModeBanner } from '../components/common/StateViews';
import { DEMO_QUICK_ACCOUNTS } from '../data/seed/users';
import type { AuthSession } from '../types/domain';
import { isValidEmail, normalizeEmail } from '../utils/email';

function getLandingPath(session: AuthSession): string | null {
  if (session.status === 'owner_bootstrap_required') {
    return null;
  }
  if (session.status === 'active' && session.user) {
    return session.user.role === 'teacher' || session.user.role === 'owner'
      ? '/teacher'
      : '/student';
  }
  return '/pending';
}

function getStatusAccent(
  statusType: 'teacher' | 'active' | 'pending' | 'blocked' | 'unregistered'
): string {
  switch (statusType) {
    case 'teacher':
    case 'active':
      return 'text-[#0B5D56]';
    case 'pending':
      return 'text-[#B45309]';
    case 'blocked':
      return 'text-[#B91C1C]';
    case 'unregistered':
      return 'text-[#5A6B68]';
  }
}

const IS_PRODUCTION_BUILD = import.meta.env.VITE_APP_MODE === 'production';

export function LoginPage() {
  const {
    isDemoMode,
    session,
    signInDemo,
    signInWithGoogle,
    bootstrapOwner,
    signOut,
    resetDemoData,
  } = useAppServices();
  const showDemoUi = !IS_PRODUCTION_BUILD && isDemoMode;
  const navigate = useNavigate();

  const [customEmail, setCustomEmail] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busyEmail, setBusyEmail] = useState<string | null>(null);
  const [busyGoogle, setBusyGoogle] = useState(false);
  const [busyBootstrap, setBusyBootstrap] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetting, setResetting] = useState(false);
  const [resetNotice, setResetNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!session) return;
    const landing = getLandingPath(session);
    if (landing) {
      navigate(landing, { replace: true });
    }
  }, [session, navigate]);

  const performDemoSignIn = async (rawEmail: string) => {
    setError(null);
    setResetNotice(null);
    const normalized = normalizeEmail(rawEmail);
    if (!normalized) {
      setError('Vui lòng nhập địa chỉ email để đăng nhập mô phỏng.');
      return;
    }
    if (!isValidEmail(normalized)) {
      setError(
        'Định dạng email chưa hợp lệ (ví dụ: ten@gmail.com hoặc sv@campus.edu.vn).'
      );
      return;
    }

    try {
      setBusyEmail(normalized);
      const nextSession = await signInDemo(normalized);
      const landing = getLandingPath(nextSession);
      if (landing) {
        navigate(landing, { replace: true });
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể đăng nhập. Vui lòng thử lại.'
      );
    } finally {
      setBusyEmail(null);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    try {
      setBusyGoogle(true);
      const nextSession = await signInWithGoogle();
      const landing = getLandingPath(nextSession);
      if (landing) {
        navigate(landing, { replace: true });
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể đăng nhập bằng Google. Vui lòng thử lại.'
      );
    } finally {
      setBusyGoogle(false);
    }
  };

  const handleConfirmBootstrapOwner = async () => {
    setError(null);
    try {
      setBusyBootstrap(true);
      const nextSession = await bootstrapOwner();
      const landing = getLandingPath(nextSession);
      if (landing) {
        navigate(landing, { replace: true });
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể khởi tạo quyền Owner. Vui lòng thử lại.'
      );
    } finally {
      setBusyBootstrap(false);
    }
  };

  const handleSubmitCustom = (e: React.FormEvent) => {
    e.preventDefault();
    void performDemoSignIn(customEmail);
  };

  const handleConfirmReset = async () => {
    setResetting(true);
    try {
      await resetDemoData();
      setResetOpen(false);
      setResetNotice('Đã khôi phục toàn bộ dữ liệu demo về trạng thái ban đầu.');
    } finally {
      setResetting(false);
    }
  };

  const handleSignOut = async () => {
    setError(null);
    await signOut();
  };

  return (
    <div className="min-h-screen bg-[#F6F8F7] text-[#172422]">
      <div className="mx-auto max-w-6xl px-4 py-8 sm:px-6 lg:px-8 lg:py-12">
        <DemoModeBanner />

        <div className="mt-8 grid gap-8 lg:grid-cols-12 lg:items-start">
          {/* Left Column: Academic Intro & Security Boundary Explanation */}
          <section className="lg:col-span-5 lg:pr-4">
            <div className="flex items-center gap-3">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#0B5D56] text-white">
                <ClipboardCheck className="h-6 w-6" aria-hidden="true" />
              </div>
              <div>
                <h1 className="text-2xl font-bold tracking-tight text-[#172422]">
                  TdyQuiz
                </h1>
                <p className="text-xs text-[#5A6B68]">
                  Hệ thống học tập & kiểm tra trắc nghiệm trực tuyến
                </p>
              </div>
            </div>

            <h2 className="mt-6 text-2xl font-semibold leading-snug text-[#172422] sm:text-3xl">
              Ôn tập chủ động, kiểm soát quyền truy cập theo lớp học
            </h2>

            <p className="mt-4 text-sm leading-relaxed text-[#5A6B68] sm:text-base">
              TdyQuiz tách biệt rõ ràng giữa xác thực tài khoản Google và phân
              quyền học tập thông qua danh sách Accept List do giảng viên quản
              lý. Hỗ trợ cả Gmail và tài khoản Google Workspace của nhà trường.
            </p>

            <div className="mt-6 space-y-4 border-t border-[#DFE6E3] pt-6">
              <div>
                <h3 className="text-sm font-semibold text-[#172422]">
                  1. Xác thực (Authentication)
                </h3>
                <p className="mt-1 text-sm text-[#5A6B68]">
                  {showDemoUi
                    ? 'Định danh người dùng qua địa chỉ email Google. Ở bản Demo, bước này được mô phỏng bằng chọn tài khoản hoặc nhập email.'
                    : 'Xác thực an toàn bằng tài khoản Google thông qua Firebase Authentication.'}
                </p>
              </div>
              <div>
                <h3 className="text-sm font-semibold text-[#172422]">
                  2. Phân quyền (Authorization)
                </h3>
                <p className="mt-1 text-sm text-[#5A6B68]">
                  Có tài khoản Google không đồng nghĩa được vào học. Sinh viên
                  cần nằm trong Accept List ở trạng thái hoạt động, hoặc gửi yêu
                  cầu để giảng viên duyệt.
                </p>
              </div>
              <div className="flex items-start gap-2.5 rounded-lg border border-[#DFE6E3] bg-white p-3.5 text-xs text-[#5A6B68]">
                <Shield
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#0B5D56]"
                  aria-hidden="true"
                />
                <span>
                  {showDemoUi
                    ? 'Không lưu mật khẩu, không dùng Google OAuth thật. Dữ liệu làm bài, autosave và danh sách duyệt được lưu cục bộ để kiểm thử nghiệp vụ.'
                    : 'Không lưu mật khẩu trên máy chủ. Điểm số, đáp án và nhật ký làm bài được chấm và lưu trữ bảo mật trên Cloudflare D1.'}
                </span>
              </div>
            </div>

            {showDemoUi ? (
              <div className="mt-6">
                <button
                  type="button"
                  onClick={() => setResetOpen(true)}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-[#DFE6E3] bg-white px-3.5 py-2 text-xs font-medium text-[#5A6B68] transition-colors hover:bg-[#F6F8F7] hover:text-[#172422] focus-visible:outline-2 focus-visible:outline-[#0B5D56]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  Khôi phục dữ liệu Demo mặc định
                </button>
                {resetNotice ? (
                  <p
                    className="mt-2 text-xs font-medium text-[#0B5D56]"
                    role="status"
                  >
                    {resetNotice}
                  </p>
                ) : null}
              </div>
            ) : null}
          </section>

          {/* Right Column */}
          <section className="lg:col-span-7">
            {!showDemoUi ? (
              <div className="rounded-xl border border-[#DFE6E3] bg-white p-6 sm:p-8">
                {session?.status === 'owner_bootstrap_required' ? (
                  <div>
                    <div className="flex items-start gap-3">
                      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#EBF5F3] text-[#0B5D56]">
                        <ShieldCheck className="h-5 w-5" aria-hidden="true" />
                      </div>
                      <div>
                        <h2 className="text-lg font-semibold text-[#172422]">
                          Khởi tạo tài khoản Chủ hệ thống (Owner)
                        </h2>
                        <p className="mt-1 text-sm text-[#5A6B68]">
                          Tài khoản{' '}
                          <span className="font-mono font-medium text-[#172422]">
                            {session.email}
                          </span>{' '}
                          khớp với cấu hình{' '}
                          <code className="font-mono text-xs">INITIAL_OWNER_EMAIL</code>{' '}
                          và hệ thống chưa có Owner. Vui lòng xác nhận để kích hoạt
                          quyền quản trị cao nhất.
                        </p>
                      </div>
                    </div>

                    {error ? (
                      <div
                        className="mt-4 flex items-start gap-2 rounded-lg border border-[#F5C6C6] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]"
                        role="alert"
                      >
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{error}</span>
                      </div>
                    ) : null}

                    <div className="mt-6 flex flex-wrap gap-3">
                      <button
                        type="button"
                        disabled={busyBootstrap}
                        onClick={() => void handleConfirmBootstrapOwner()}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#0B5D56] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#084741] disabled:opacity-60"
                      >
                        <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                        <span>
                          {busyBootstrap
                            ? 'Đang khởi tạo...'
                            : 'Xác nhận khởi tạo quyền Owner'}
                        </span>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleSignOut()}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg border border-[#DFE6E3] bg-white px-4 py-2.5 text-sm font-medium text-[#172422] hover:bg-[#F6F8F7]"
                      >
                        <LogOut className="h-4 w-4" aria-hidden="true" />
                        <span>Đăng xuất</span>
                      </button>
                    </div>
                  </div>
                ) : (
                  <div>
                    <div className="border-b border-[#DFE6E3] pb-5">
                      <h2 className="text-lg font-semibold text-[#172422]">
                        Đăng nhập hệ thống TdyQuiz
                      </h2>
                      <p className="mt-1 text-sm text-[#5A6B68]">
                        Sử dụng tài khoản Google (Gmail hoặc Google Workspace của
                        trường) để xác thực và kiểm tra quyền truy cập lớp học.
                      </p>
                    </div>

                    {error ? (
                      <div
                        className="mt-5 flex items-start gap-2 rounded-lg border border-[#F5C6C6] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]"
                        role="alert"
                      >
                        <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{error}</span>
                      </div>
                    ) : null}

                    <div className="mt-6">
                      <button
                        type="button"
                        disabled={busyGoogle}
                        onClick={() => void handleGoogleSignIn()}
                        className="inline-flex min-h-[48px] w-full items-center justify-center gap-2.5 rounded-lg bg-[#0B5D56] px-5 py-3 text-sm font-semibold text-white transition-colors hover:bg-[#084741] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B5D56] disabled:opacity-60"
                      >
                        <span>
                          {busyGoogle
                            ? 'Đang mở cửa sổ đăng nhập Google...'
                            : 'Đăng nhập bằng Google'}
                        </span>
                        <ArrowRight className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : (
              <div className="rounded-xl border border-[#DFE6E3] bg-white p-6 sm:p-8">
                <div className="border-b border-[#DFE6E3] pb-5">
                  <h2 className="text-lg font-semibold text-[#172422]">
                    Đăng nhập Google (Mô phỏng)
                  </h2>
                  <p className="mt-1 text-sm text-[#5A6B68]">
                    Chọn một tài khoản mẫu bên dưới hoặc nhập email bất kỳ để kiểm
                    tra trạng thái truy cập.
                  </p>
                </div>

                {/* Custom Email Form */}
                <form onSubmit={handleSubmitCustom} className="mt-5" noValidate>
                  <label
                    htmlFor="demo-email-input"
                    className="block text-sm font-medium text-[#172422]"
                  >
                    Nhập email tài khoản Google / Google Workspace
                  </label>
                  <div className="mt-2 flex flex-col gap-2.5 sm:flex-row">
                    <input
                      id="demo-email-input"
                      type="email"
                      value={customEmail}
                      onChange={(e) => setCustomEmail(e.target.value)}
                      placeholder="ten@gmail.com hoặc sv@campus.edu.vn"
                      autoComplete="email"
                      className="min-h-[44px] flex-1 rounded-lg border border-[#DFE6E3] bg-white px-3.5 py-2 text-sm text-[#172422] placeholder:text-[#8A9996] focus:border-[#0B5D56] focus:outline-none focus:ring-2 focus:ring-[#0B5D56]/20"
                    />
                    <button
                      type="submit"
                      disabled={busyEmail !== null}
                      className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#0B5D56] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#084741] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B5D56] disabled:opacity-60 whitespace-nowrap shrink-0"
                    >
                      <span>Tiếp tục với Google (Demo)</span>
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>

                  {error ? (
                    <div
                      className="mt-3 flex items-start gap-2 rounded-lg border border-[#F5C6C6] bg-[#FEF2F2] px-3.5 py-2.5 text-xs text-[#991B1B]"
                      role="alert"
                    >
                      <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{error}</span>
                    </div>
                  ) : null}
                </form>

                {/* Quick Demo Account Selection */}
                <div className="mt-7">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-semibold text-[#172422]">
                      Tài khoản kiểm thử nhanh
                    </h3>
                    <span className="text-xs text-[#5A6B68]">
                      Chạm để đăng nhập ngay
                    </span>
                  </div>

                  <div className="mt-3 divide-y divide-[#EBF0EE] rounded-lg border border-[#DFE6E3]">
                    {DEMO_QUICK_ACCOUNTS.map((account) => {
                      const isBusy = busyEmail === account.email;
                      return (
                        <button
                          key={account.email}
                          type="button"
                          disabled={busyEmail !== null}
                          onClick={() => void performDemoSignIn(account.email)}
                          className="flex min-h-[56px] w-full items-center justify-between gap-4 px-4 py-3.5 text-left transition-colors hover:bg-[#F6F8F7] focus-visible:outline-2 focus-visible:outline-inset focus-visible:outline-[#0B5D56] disabled:opacity-60"
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                              <span className="text-sm font-semibold text-[#172422]">
                                {account.label}
                              </span>
                              <span className="font-mono text-xs text-[#5A6B68]">
                                {account.email}
                              </span>
                            </div>
                            <p className="mt-0.5 text-xs text-[#5A6B68]">
                              <span>{account.roleLabel}</span>
                              <span aria-hidden="true"> · </span>
                              <span
                                className={`font-medium ${getStatusAccent(
                                  account.statusType
                                )}`}
                              >
                                {account.statusLabel}
                              </span>
                              <span aria-hidden="true"> — </span>
                              <span>{account.description}</span>
                            </p>
                          </div>
                          <ArrowRight
                            className={`h-4 w-4 shrink-0 text-[#5A6B68] ${
                              isBusy ? 'opacity-30' : ''
                            }`}
                            aria-hidden="true"
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            )}
          </section>
        </div>
      </div>

      {showDemoUi ? (
        <ConfirmDialog
          open={resetOpen}
          title="Khôi phục dữ liệu Demo?"
          description="Toàn bộ tài khoản đã thêm, yêu cầu truy cập, bài làm và lịch sử lưu trong LocalStorage sẽ quay về dữ liệu mẫu ban đầu."
          confirmLabel="Khôi phục dữ liệu"
          tone="danger"
          busy={resetting}
          onConfirm={() => void handleConfirmReset()}
          onCancel={() => setResetOpen(false)}
        />
      ) : null}
    </div>
  );
}
