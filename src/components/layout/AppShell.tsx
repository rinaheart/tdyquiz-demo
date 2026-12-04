import React, { useEffect } from 'react';
import {
  BookOpen,
  ClipboardCheck,
  Clock,
  FileSpreadsheet,
  LayoutDashboard,
  LogOut,
  Settings2,
  ShieldCheck,
  UserCheck,
} from 'lucide-react';
import { Link, NavLink, useNavigate } from 'react-router-dom';
import { useAppServices } from '../../app/providers';

interface NavItem {
  to: string;
  label: string;
  mobileLabel: string;
  icon: React.ComponentType<{ className?: string }>;
  end?: boolean;
  desktopOnly?: boolean;
}

const STUDENT_NAV: NavItem[] = [
  {
    to: '/student',
    label: 'Tổng quan',
    mobileLabel: 'Tổng quan',
    icon: LayoutDashboard,
    end: true,
  },
  {
    to: '/catalog',
    label: 'Khóa học & Chủ đề',
    mobileLabel: 'Khóa học',
    icon: BookOpen,
  },
  {
    to: '/history',
    label: 'Lịch sử làm bài',
    mobileLabel: 'Lịch sử',
    icon: Clock,
  },
];

const TEACHER_NAV: NavItem[] = [
  {
    to: '/teacher',
    label: 'Tổng quan',
    mobileLabel: 'Tổng quan',
    icon: LayoutDashboard,
    end: true,
  },
  {
    to: '/teacher/allowlist',
    label: 'Accept List',
    mobileLabel: 'Accept List',
    icon: ShieldCheck,
  },
  {
    to: '/teacher/requests',
    label: 'Yêu cầu chờ duyệt',
    mobileLabel: 'Chờ duyệt',
    icon: UserCheck,
  },
  {
    to: '/teacher/questions',
    label: 'Ngân hàng câu hỏi',
    mobileLabel: 'Câu hỏi',
    icon: FileSpreadsheet,
  },
  {
    to: '/teacher/setup',
    label: 'Thiết lập lớp & học phần',
    mobileLabel: 'Thiết lập',
    icon: Settings2,
  },
  {
    to: '/catalog',
    label: 'Xem khóa học',
    mobileLabel: 'Khóa học',
    icon: BookOpen,
    desktopOnly: true,
  },
];

interface AppShellProps {
  children: React.ReactNode;
  hideMobileNav?: boolean;
  pageTitle?: string;
}

export function AppShell({
  children,
  hideMobileNav = false,
  pageTitle,
}: AppShellProps) {
  const { user, isDemoMode, signOut } = useAppServices();
  const navigate = useNavigate();

  const isTeacher = user?.role === 'teacher' || user?.role === 'owner';
  const navItems = isTeacher ? TEACHER_NAV : STUDENT_NAV;
  const mobileNavItems = navItems.filter((item) => !item.desktopOnly);

  useEffect(() => {
    document.title = pageTitle
      ? `${pageTitle} — TdyQuiz`
      : 'TdyQuiz — Học tập & Kiểm tra trắc nghiệm';
  }, [pageTitle]);

  const handleSignOut = async () => {
    await signOut();
    navigate('/login', { replace: true });
  };

  const roleLabel =
    user?.role === 'owner'
      ? 'Owner'
      : user?.role === 'teacher'
        ? 'Giảng viên'
        : 'Sinh viên';

  return (
    <div className="min-h-screen bg-[#F6F8F7] text-[#172422] lg:flex">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:fixed lg:inset-y-0 lg:left-0 lg:z-30 lg:flex lg:w-64 lg:flex-col lg:border-r lg:border-[#DFE6E3] lg:bg-white">
        <div className="flex h-16 items-center gap-2.5 border-b border-[#DFE6E3] px-6">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#0B5D56] text-white">
            <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
          </div>
          <Link
            to={isTeacher ? '/teacher' : '/student'}
            className="text-lg font-bold tracking-tight text-[#172422] whitespace-nowrap"
          >
            TdyQuiz
          </Link>
        </div>

        <nav className="flex-1 space-y-1 px-3 py-5" aria-label="Điều hướng chính">
          {navItems.map((item) => {
            const Icon = item.icon;
            return (
              <NavLink
                key={item.to}
                to={item.to}
                end={item.end}
                className={({ isActive }) =>
                  `flex min-h-[44px] items-center gap-3 rounded-lg px-3 py-2 text-sm font-medium transition-colors whitespace-nowrap ${
                    isActive
                      ? 'bg-[#EBF5F3] text-[#0B5D56]'
                      : 'text-[#5A6B68] hover:bg-[#F6F8F7] hover:text-[#172422]'
                  }`
                }
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{item.label}</span>
              </NavLink>
            );
          })}
        </nav>

        <div className="border-t border-[#DFE6E3] p-4">
          <div className="mb-3">
            <p className="truncate text-sm font-semibold text-[#172422]">
              {user?.displayName ?? 'Tài khoản'}
            </p>
            <p className="truncate text-xs text-[#5A6B68]">{user?.email}</p>
            <p className="mt-1 text-xs text-[#5A6B68]">
              {roleLabel}
              {isDemoMode ? (
                <>
                  <span aria-hidden="true"> · </span>
                  Demo Mode
                </>
              ) : null}
            </p>
          </div>
          <button
            type="button"
            onClick={handleSignOut}
            className="flex min-h-[40px] w-full items-center justify-center gap-2 rounded-lg border border-[#DFE6E3] bg-white px-3 py-2 text-xs font-medium text-[#172422] transition-colors hover:bg-[#F6F8F7] focus-visible:outline-2 focus-visible:outline-[#0B5D56] whitespace-nowrap"
          >
            <LogOut className="h-3.5 w-3.5" aria-hidden="true" />
            Đăng xuất
          </button>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex min-h-screen flex-1 flex-col lg:pl-64">
        {/* Mobile Top Bar (52px — compact to stay under 15% aggregate sticky cap) */}
        <header className="sticky top-0 z-30 flex h-[52px] items-center justify-between gap-3 border-b border-[#DFE6E3] bg-white/95 px-4 backdrop-blur-sm lg:hidden">
          <Link
            to={isTeacher ? '/teacher' : '/student'}
            className="flex items-center gap-2 font-bold text-[#172422] whitespace-nowrap shrink-0"
          >
            <span className="flex h-7 w-7 items-center justify-center rounded-md bg-[#0B5D56] text-white">
              <ClipboardCheck className="h-4 w-4" aria-hidden="true" />
            </span>
            <span className="text-base tracking-tight">TdyQuiz</span>
          </Link>

          <button
            type="button"
            onClick={handleSignOut}
            aria-label="Đăng xuất"
            className="flex min-h-[40px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[#5A6B68] hover:bg-[#F6F8F7] hover:text-[#172422] whitespace-nowrap shrink-0"
          >
            <LogOut className="h-4 w-4" aria-hidden="true" />
            <span>Đăng xuất</span>
          </button>
        </header>

        <main
          className={`mx-auto w-full max-w-5xl flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8 ${
            hideMobileNav ? 'pb-24 lg:pb-10' : 'pb-20 lg:pb-10'
          }`}
        >
          {children}
        </main>
      </div>

      {/* Mobile Bottom Navigation (56px height; 52+56=108px = 12.8% of 844px mobile viewport) */}
      {!hideMobileNav ? (
        <nav
          aria-label="Điều hướng di động"
          className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#DFE6E3] bg-white/95 backdrop-blur-sm lg:hidden"
        >
          <div
            className={`grid h-14 items-center ${
              mobileNavItems.length === 5
                ? 'grid-cols-5'
                : mobileNavItems.length === 4
                  ? 'grid-cols-4'
                  : 'grid-cols-3'
            }`}
          >
            {mobileNavItems.map((item) => {
              const Icon = item.icon;
              return (
                <NavLink
                  key={item.to}
                  to={item.to}
                  end={item.end}
                  className={({ isActive }) =>
                    `flex h-full min-h-[44px] flex-col items-center justify-center gap-0.5 px-1 text-[11px] font-medium transition-colors ${
                      isActive ? 'text-[#0B5D56]' : 'text-[#5A6B68]'
                    }`
                  }
                >
                  <Icon className="h-5 w-5" aria-hidden="true" />
                  <span className="truncate max-w-full">{item.mobileLabel}</span>
                </NavLink>
              );
            })}
          </div>
        </nav>
      ) : null}
    </div>
  );
}
