import { useEffect, useState } from 'react';
import { ArrowRight, PlayCircle } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAppServices } from '../app/providers';
import {
  DemoModeBanner,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../components/common/StateViews';
import { AppShell } from '../components/layout/AppShell';
import type { StudentDashboardSummary } from '../types/domain';
import { formatDateTimeVi } from '../utils/format';

export function StudentDashboardPage() {
  const { user, dataService } = useAppServices();
  const [summary, setSummary] = useState<StudentDashboardSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    dataService
      .getStudentDashboard()
      .then((data) => {
        if (active) setSummary(data);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Không thể tải bảng điều khiển.'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [dataService]);

  return (
    <AppShell pageTitle="Tổng quan học tập">
      <div className="space-y-6">
        <DemoModeBanner compact />

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <p className="text-xs font-medium text-[#5A6B68]">
              Xin chào, {user?.displayName}
              {user?.studentCode ? ` · ${user.studentCode}` : ''}
            </p>
            <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#172422]">
              Tổng quan học tập
            </h1>
          </div>
          <Link
            to="/catalog"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#0B5D56] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#084741] whitespace-nowrap shrink-0"
          >
            <span>Khám phá chủ đề</span>
            <ArrowRight className="h-4 w-4" aria-hidden="true" />
          </Link>
        </div>

        {loading ? (
          <LoadingState label="Đang tải số liệu học tập..." />
        ) : error ? (
          <ErrorState message={error} />
        ) : summary ? (
          <>
            {/* 4-column KPI strip */}
            <section
              aria-label="Thống kê học tập"
              className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4"
            >
              <div className="rounded-xl border border-[#DFE6E3] bg-white p-4 sm:p-5">
                <p className="text-xs text-[#5A6B68]">Khóa học được phép</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#172422]">
                  {summary.accessibleCoursesCount}
                </p>
              </div>
              <div className="rounded-xl border border-[#DFE6E3] bg-white p-4 sm:p-5">
                <p className="text-xs text-[#5A6B68]">Chủ đề có thể học</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#172422]">
                  {summary.accessibleTopicsCount}
                </p>
              </div>
              <div className="rounded-xl border border-[#DFE6E3] bg-white p-4 sm:p-5">
                <p className="text-xs text-[#5A6B68]">Bài đã hoàn thành</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#172422]">
                  {summary.completedAttemptsCount}
                </p>
              </div>
              <div className="rounded-xl border border-[#DFE6E3] bg-white p-4 sm:p-5">
                <p className="text-xs text-[#5A6B68]">Điểm trung bình</p>
                <p className="mt-2 font-mono text-2xl font-semibold tabular-nums text-[#0B5D56]">
                  {summary.averageScorePercent !== null
                    ? `${summary.averageScorePercent}%`
                    : '—'}
                </p>
              </div>
            </section>

            {/* In-progress attempts to resume */}
            {summary.inProgressAttempts.length > 0 ? (
              <section
                aria-labelledby="resume-heading"
                className="rounded-xl border border-[#C6E4DC] bg-[#EBF5F3] p-5"
              >
                <h2
                  id="resume-heading"
                  className="text-base font-semibold text-[#0B5D56]"
                >
                  Bài làm đang dang dở
                </h2>
                <div className="mt-3 space-y-2.5">
                  {summary.inProgressAttempts.map((item) => (
                    <div
                      key={item.attemptId}
                      className="flex flex-col gap-3 rounded-lg border border-[#D4E4E0] bg-white p-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold text-[#172422]">
                          {item.topicTitle}
                        </p>
                        <p className="mt-0.5 text-xs text-[#5A6B68]">
                          <span>{item.courseTitle}</span>
                          <span aria-hidden="true"> · </span>
                          <span className="tabular-nums">
                            Đã trả lời {item.answeredCount}/{item.totalQuestions}{' '}
                            câu
                          </span>
                          <span aria-hidden="true"> · </span>
                          <span>Bắt đầu {formatDateTimeVi(item.startedAt)}</span>
                        </p>
                      </div>
                      <Link
                        to={`/attempt/${item.attemptId}`}
                        className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#0B5D56] px-4 py-2 text-sm font-medium text-white hover:bg-[#084741] whitespace-nowrap shrink-0"
                      >
                        <PlayCircle className="h-4 w-4" aria-hidden="true" />
                        Tiếp tục làm bài
                      </Link>
                    </div>
                  ))}
                </div>
              </section>
            ) : null}

            {/* Two-column content: Learning Topics + Recent Attempts */}
            <div className="grid gap-6 lg:grid-cols-12">
              <section
                aria-labelledby="topics-heading"
                className="rounded-xl border border-[#DFE6E3] bg-white p-5 lg:col-span-7"
              >
                <div className="flex items-center justify-between border-b border-[#EBF0EE] pb-3.5">
                  <h2
                    id="topics-heading"
                    className="text-base font-semibold text-[#172422]"
                  >
                    Các chủ đề học tập
                  </h2>
                  <Link
                    to="/catalog"
                    className="text-xs font-medium text-[#0B5D56] hover:underline"
                  >
                    Xem toàn bộ danh mục
                  </Link>
                </div>

                <div className="divide-y divide-[#EBF0EE]">
                  {summary.activeTopics.map((topic) => (
                    <div
                      key={topic.id}
                      className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                    >
                      <div className="min-w-0 flex-1">
                        <p className="text-xs text-[#5A6B68]">
                          {topic.courseTitle}
                        </p>
                        <Link
                          to={`/topic/${topic.id}`}
                          className="mt-0.5 block text-sm font-semibold text-[#172422] hover:text-[#0B5D56]"
                        >
                          {topic.title}
                        </Link>
                        <p className="mt-1 text-xs text-[#5A6B68] tabular-nums">
                          <span>{topic.questionCounts.total} câu hỏi</span>
                          <span aria-hidden="true"> · </span>
                          <span>
                            {topic.isStudied ? 'Đã luyện tập' : 'Chưa học'}
                          </span>
                          {topic.bestScorePercent !== null ? (
                            <>
                              <span aria-hidden="true"> · </span>
                              <span className="font-medium text-[#0B5D56]">
                                Cao nhất {topic.bestScorePercent}%
                              </span>
                            </>
                          ) : null}
                        </p>
                      </div>
                      <Link
                        to={
                          topic.inProgressAttemptId
                            ? `/attempt/${topic.inProgressAttemptId}`
                            : `/topic/${topic.id}`
                        }
                        className="inline-flex min-h-[40px] items-center justify-center rounded-lg border border-[#DFE6E3] bg-white px-3.5 py-2 text-xs font-medium text-[#172422] transition-colors hover:bg-[#F6F8F7] whitespace-nowrap shrink-0"
                      >
                        {topic.inProgressAttemptId ? 'Tiếp tục' : 'Vào chủ đề'}
                      </Link>
                    </div>
                  ))}
                </div>
              </section>

              <section
                aria-labelledby="recent-heading"
                className="rounded-xl border border-[#DFE6E3] bg-white p-5 lg:col-span-5"
              >
                <div className="flex items-center justify-between border-b border-[#EBF0EE] pb-3.5">
                  <h2
                    id="recent-heading"
                    className="text-base font-semibold text-[#172422]"
                  >
                    Bài làm gần đây
                  </h2>
                  <Link
                    to="/history"
                    className="text-xs font-medium text-[#0B5D56] hover:underline"
                  >
                    Xem tất cả
                  </Link>
                </div>

                {summary.recentAttempts.length === 0 ? (
                  <div className="py-8 text-center">
                    <p className="text-sm text-[#5A6B68]">
                      Bạn chưa thực hiện bài trắc nghiệm nào.
                    </p>
                    <Link
                      to="/catalog"
                      className="mt-3 inline-flex min-h-[40px] items-center justify-center rounded-lg bg-[#0B5D56] px-4 py-2 text-xs font-medium text-white hover:bg-[#084741]"
                    >
                      Bắt đầu luyện tập
                    </Link>
                  </div>
                ) : (
                  <div className="divide-y divide-[#EBF0EE]">
                    {summary.recentAttempts.map((row) => (
                      <div
                        key={row.attemptId}
                        className="flex items-center justify-between gap-3 py-3.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-sm font-medium text-[#172422]">
                            {row.topicTitle}
                          </p>
                          <p className="mt-0.5 text-xs text-[#5A6B68] tabular-nums">
                            <span>{formatDateTimeVi(row.startedAt)}</span>
                            <span aria-hidden="true"> · </span>
                            {row.status === 'submitted' ? (
                              <span
                                className={
                                  row.passed
                                    ? 'font-medium text-[#0B5D56]'
                                    : 'font-medium text-[#B91C1C]'
                                }
                              >
                                {row.scorePercent}% (
                                {row.passed ? 'Đạt' : 'Chưa đạt'})
                              </span>
                            ) : (
                              <span className="font-medium text-[#B45309]">
                                Đang làm ({row.answeredCount}/
                                {row.totalQuestions})
                              </span>
                            )}
                          </p>
                        </div>
                        <Link
                          to={
                            row.status === 'submitted'
                              ? `/result/${row.attemptId}`
                              : `/attempt/${row.attemptId}`
                          }
                          className="text-xs font-medium text-[#0B5D56] hover:underline whitespace-nowrap shrink-0"
                        >
                          {row.status === 'submitted' ? 'Xem kết quả' : 'Tiếp tục'}
                        </Link>
                      </div>
                    ))}
                  </div>
                )}
              </section>
            </div>
          </>
        ) : (
          <EmptyState
            title="Chưa có dữ liệu học tập"
            description="Hãy chọn một chủ đề trong danh mục khóa học để bắt đầu."
          />
        )}
      </div>
    </AppShell>
  );
}
