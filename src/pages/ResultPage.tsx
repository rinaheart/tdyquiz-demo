import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  RotateCcw,
  XCircle,
} from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { useAppServices } from '../app/providers';
import { MarkdownContent } from '../components/common/MarkdownContent';
import { ErrorState, LoadingState } from '../components/common/StateViews';
import { AppShell } from '../components/layout/AppShell';
import type { AttemptResultPayload } from '../types/domain';
import { formatDateTimeVi } from '../utils/format';
import { DIFFICULTY_LABELS } from '../utils/quiz';

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

type ReviewFilter = 'all' | 'correct' | 'incorrect' | 'unanswered';

export function ResultPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const { dataService } = useAppServices();

  const [result, setResult] = useState<AttemptResultPayload | null>(null);
  const [filter, setFilter] = useState<ReviewFilter>('all');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!attemptId) return;
    let active = true;
    dataService
      .getAttemptResult(attemptId)
      .then((data) => {
        if (active) setResult(data);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : 'Không thể tải kết quả bài làm.'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [attemptId, dataService]);

  const filteredItems = useMemo(() => {
    if (!result) return [];
    if (filter === 'correct') return result.items.filter((i) => i.isCorrect);
    if (filter === 'incorrect') {
      return result.items.filter(
        (i) => !i.isCorrect && i.selectedOptionId !== null
      );
    }
    if (filter === 'unanswered') {
      return result.items.filter((i) => i.selectedOptionId === null);
    }
    return result.items;
  }, [result, filter]);

  return (
    <AppShell pageTitle="Kết quả bài làm">
      <div className="space-y-6">
        <Link
          to="/history"
          className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-[#5A6B68] hover:text-[#172422]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Quay lại lịch sử làm bài
        </Link>

        {loading ? (
          <LoadingState label="Đang tải kết quả và lời giải..." />
        ) : error ? (
          <ErrorState message={error} />
        ) : result ? (
          <>
            {/* Result Summary Header */}
            <section className="rounded-xl border border-[#DFE6E3] bg-white p-6">
              <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs text-[#5A6B68]">
                    <span>{result.courseTitle}</span>
                    <span aria-hidden="true"> · </span>
                    <span>Nộp lúc {formatDateTimeVi(result.submittedAt)}</span>
                  </p>
                  <h1 className="mt-1 text-2xl font-bold tracking-tight text-[#172422]">
                    {result.topicTitle}
                  </h1>
                  <div className="mt-2.5 flex items-center gap-2 text-sm font-semibold">
                    {result.passed ? (
                      <>
                        <CheckCircle2
                          className="h-5 w-5 text-[#0B5D56]"
                          aria-hidden="true"
                        />
                        <span className="text-[#0B5D56]">
                          Đạt yêu cầu (ngưỡng {result.passThresholdPercent}%)
                        </span>
                      </>
                    ) : (
                      <>
                        <XCircle
                          className="h-5 w-5 text-[#B91C1C]"
                          aria-hidden="true"
                        />
                        <span className="text-[#B91C1C]">
                          Chưa đạt yêu cầu (cần tối thiểu{' '}
                          {result.passThresholdPercent}%)
                        </span>
                      </>
                    )}
                  </div>
                </div>

                <div className="flex items-baseline gap-1 sm:text-right">
                  <span
                    className={`font-mono text-4xl font-bold tabular-nums ${
                      result.passed ? 'text-[#0B5D56]' : 'text-[#B91C1C]'
                    }`}
                    data-testid="result-score"
                  >
                    {result.scorePercent}%
                  </span>
                </div>
              </div>

              <div className="mt-6 grid grid-cols-2 gap-3 border-t border-[#EBF0EE] pt-5 sm:grid-cols-4">
                <div>
                  <p className="text-xs text-[#5A6B68]">Tổng số câu</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#172422]">
                    {result.totalQuestions}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#5A6B68]">Số câu đúng</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#0B5D56]">
                    {result.correctCount}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#5A6B68]">Số câu sai</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#B91C1C]">
                    {result.incorrectCount}
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#5A6B68]">Chưa chọn đáp án</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#5A6B68]">
                    {result.unansweredCount}
                  </p>
                </div>
              </div>

              <div className="mt-6 flex flex-wrap gap-3">
                <Link
                  to={`/topic/${result.topicId}`}
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0B5D56] px-4 py-2 text-sm font-medium text-white hover:bg-[#084741]"
                >
                  <RotateCcw className="h-4 w-4" aria-hidden="true" />
                  Luyện tập lại chủ đề này
                </Link>
                <Link
                  to="/catalog"
                  className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#DFE6E3] bg-white px-4 py-2 text-sm font-medium text-[#172422] hover:bg-[#F6F8F7]"
                >
                  Chọn chủ đề khác
                </Link>
              </div>
            </section>

            {/* Detailed Question-by-Question Review */}
            <section className="space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <h2 className="text-lg font-semibold text-[#172422]">
                  Chi tiết đáp án và giải thích
                </h2>

                <div
                  className="flex flex-wrap items-center gap-1 rounded-lg bg-[#EBF0EE] p-1"
                  role="group"
                  aria-label="Lọc câu hỏi đã làm"
                >
                  <button
                    type="button"
                    onClick={() => setFilter('all')}
                    className={`min-h-[36px] rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                      filter === 'all'
                        ? 'bg-white text-[#172422] shadow-xs'
                        : 'text-[#5A6B68] hover:text-[#172422]'
                    }`}
                  >
                    Tất cả ({result.totalQuestions})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilter('correct')}
                    className={`min-h-[36px] rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                      filter === 'correct'
                        ? 'bg-white text-[#172422] shadow-xs'
                        : 'text-[#5A6B68] hover:text-[#172422]'
                    }`}
                  >
                    Đúng ({result.correctCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilter('incorrect')}
                    className={`min-h-[36px] rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                      filter === 'incorrect'
                        ? 'bg-white text-[#172422] shadow-xs'
                        : 'text-[#5A6B68] hover:text-[#172422]'
                    }`}
                  >
                    Sai ({result.incorrectCount})
                  </button>
                  {result.unansweredCount > 0 ? (
                    <button
                      type="button"
                      onClick={() => setFilter('unanswered')}
                      className={`min-h-[36px] rounded-md px-3 text-xs font-medium transition-colors whitespace-nowrap ${
                        filter === 'unanswered'
                          ? 'bg-white text-[#172422] shadow-xs'
                          : 'text-[#5A6B68] hover:text-[#172422]'
                      }`}
                    >
                      Bỏ trống ({result.unansweredCount})
                    </button>
                  ) : null}
                </div>
              </div>

              <div className="space-y-4">
                {filteredItems.map((item) => {
                  const originalIndex =
                    result.items.findIndex(
                      (orig) => orig.questionId === item.questionId
                    ) + 1;

                  return (
                    <article
                      key={item.questionId}
                      data-testid="result-question-card"
                      data-question-id={item.questionId}
                      className="min-w-0 rounded-xl border border-[#DFE6E3] bg-white p-5"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                        <span className="font-medium text-[#5A6B68] tabular-nums">
                          Câu {originalIndex} ·{' '}
                          {DIFFICULTY_LABELS[item.difficulty]}
                        </span>
                        <span
                          className={`inline-flex items-center gap-1 font-semibold ${
                            item.isCorrect
                              ? 'text-[#0B5D56]'
                              : 'text-[#B91C1C]'
                          }`}
                        >
                          {item.isCorrect ? (
                            <>
                              <CheckCircle2
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              Chính xác
                            </>
                          ) : (
                            <>
                              <XCircle
                                className="h-3.5 w-3.5"
                                aria-hidden="true"
                              />
                              {item.selectedOptionId === null
                                ? 'Chưa trả lời'
                                : 'Chưa chính xác'}
                            </>
                          )}
                        </span>
                      </div>

                      <div className="mt-2.5 text-sm font-medium leading-relaxed text-[#172422] sm:text-base">
                        <MarkdownContent content={item.stem} />
                      </div>

                      <div className="mt-4 space-y-2">
                        {item.options.map((option, optIdx) => {
                          const isCorrectOpt =
                            option.id === item.correctOptionId;
                          const isSelectedOpt =
                            option.id === item.selectedOptionId;
                          const letter =
                            OPTION_LETTERS[optIdx] ?? String(optIdx + 1);

                          let borderClass = 'border-[#EBF0EE] bg-white';
                          if (isCorrectOpt) {
                            borderClass = 'border-[#0B5D56] bg-[#EBF5F3]';
                          } else if (isSelectedOpt && !isCorrectOpt) {
                            borderClass = 'border-[#F5C6C6] bg-[#FEF2F2]';
                          }

                          return (
                            <div
                              key={option.id}
                              className={`flex items-start justify-between gap-3 rounded-lg border px-3.5 py-2.5 text-sm ${borderClass}`}
                            >
                              <div className="flex items-start gap-2.5">
                                <span className="mt-0.5 font-mono text-xs font-semibold text-[#5A6B68]">
                                  {letter}.
                                </span>
                                <span className="text-[#172422]">
                                  {option.text}
                                </span>
                              </div>
                              <span className="shrink-0 text-xs font-medium whitespace-nowrap">
                                {isCorrectOpt && isSelectedOpt ? (
                                  <span className="text-[#0B5D56]">
                                    Bạn chọn · Đáp án đúng
                                  </span>
                                ) : isCorrectOpt ? (
                                  <span className="text-[#0B5D56]">
                                    Đáp án đúng
                                  </span>
                                ) : isSelectedOpt ? (
                                  <span className="text-[#B91C1C]">
                                    Bạn chọn
                                  </span>
                                ) : null}
                              </span>
                            </div>
                          );
                        })}
                      </div>

                      <div className="mt-4 rounded-lg border border-[#DFE6E3] bg-[#F6F8F7] p-3.5 text-sm">
                        <p className="text-xs font-semibold text-[#172422]">
                          Giải thích đáp án
                        </p>
                        <div className="mt-1 leading-relaxed text-[#5A6B68]">
                          <MarkdownContent content={item.explanation} compact />
                        </div>
                      </div>
                    </article>
                  );
                })}
              </div>
            </section>
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
