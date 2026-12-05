import React from 'react';
import { AlertCircle, Info, Inbox } from 'lucide-react';
import { resolveAppRuntimeMode } from '../../services/serviceFactory';

export function DemoModeBanner({ compact = false }: { compact?: boolean }) {
  if (import.meta.env.VITE_APP_MODE === 'production' || resolveAppRuntimeMode() !== 'demo') {
    return null;
  }

  return (
    <div
      className={`flex items-start gap-2.5 rounded-lg border border-[#D4E4E0] bg-[#EBF5F3] text-[#0B5D56] ${
        compact ? 'px-3 py-2 text-xs' : 'px-4 py-3 text-sm'
      }`}
      role="status"
    >
      <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <p className="leading-snug">
        <strong className="font-semibold">DEMO MODE</strong> — Google Sign-In
        đang được mô phỏng, chưa xác thực tài khoản thật. Dữ liệu lưu cục bộ
        trên trình duyệt (LocalStorage).
      </p>
    </div>
  );
}

export function LoadingState({ label = 'Đang tải dữ liệu...' }: { label?: string }) {
  return (
    <div
      className="flex min-h-[220px] flex-col items-center justify-center rounded-xl border border-[#DFE6E3] bg-white p-8 text-center"
      role="status"
      aria-live="polite"
    >
      <div className="h-7 w-7 animate-spin rounded-full border-2 border-[#DFE6E3] border-t-[#0B5D56]" />
      <p className="mt-3 text-sm text-[#5A6B68]">{label}</p>
    </div>
  );
}

export function ErrorState({
  title = 'Không thể tải dữ liệu',
  message,
  action,
}: {
  title?: string;
  message: string;
  action?: React.ReactNode;
}) {
  return (
    <div
      className="rounded-xl border border-[#F5C6C6] bg-[#FEF2F2] p-6"
      role="alert"
    >
      <div className="flex items-start gap-3">
        <AlertCircle className="mt-0.5 h-5 w-5 shrink-0 text-[#B91C1C]" />
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold text-[#7F1D1D]">{title}</h3>
          <p className="mt-1 text-sm leading-relaxed text-[#991B1B]">
            {message}
          </p>
          {action ? <div className="mt-4">{action}</div> : null}
        </div>
      </div>
    </div>
  );
}

export function EmptyState({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center rounded-xl border border-[#DFE6E3] bg-white px-6 py-12 text-center">
      <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-[#F6F8F7] text-[#5A6B68]">
        <Inbox className="h-5 w-5" aria-hidden="true" />
      </div>
      <h3 className="mt-4 text-base font-semibold text-[#172422]">{title}</h3>
      <p className="mt-1 max-w-md text-sm text-[#5A6B68]">{description}</p>
      {action ? <div className="mt-5">{action}</div> : null}
    </div>
  );
}
