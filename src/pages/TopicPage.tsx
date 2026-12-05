import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Play,
  PlayCircle,
  SlidersHorizontal,
} from 'lucide-react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useAppServices } from '../app/providers';
import { ErrorState, LoadingState } from '../components/common/StateViews';
import { AppShell } from '../components/layout/AppShell';
import type {
  Difficulty,
  StartAttemptConfigInput,
  TopicWithStats,
} from '../types/domain';
import {
  DEFAULT_QUIZ_CONFIG,
  DIFFICULTY_LABELS,
  DIFFICULTY_ORDER,
  allocateQuestionsByDifficulty,
} from '../utils/quiz';

export function TopicPage() {
  const { topicId } = useParams<{ topicId: string }>();
  const { dataService } = useAppServices();
  const navigate = useNavigate();

  const [topic, setTopic] = useState<TopicWithStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [questionCount, setQuestionCount] = useState<number>(
    DEFAULT_QUIZ_CONFIG.questionCount
  );
  const [ratios, setRatios] = useState<Record<Difficulty, number>>({
    ...DEFAULT_QUIZ_CONFIG.ratios,
  });
  const [showConfigEditor, setShowConfigEditor] = useState(false);
  const [starting, setStarting] = useState(false);
  const [startError, setStartError] = useState<string | null>(null);

  useEffect(() => {
    if (!topicId) return;
    let active = true;
    dataService
      .getTopicById(topicId)
      .then((found) => {
        if (!active) return;
        if (!found) {
          setError('Không tìm thấy chủ đề này trong danh mục.');
        } else {
          setTopic(found);
          setQuestionCount(
            found.defaultQuestionCount ?? DEFAULT_QUIZ_CONFIG.questionCount,
          );
          setRatios({
            easy:
              found.defaultRatios?.easy ?? DEFAULT_QUIZ_CONFIG.ratios.easy,
            medium:
              found.defaultRatios?.medium ?? DEFAULT_QUIZ_CONFIG.ratios.medium,
            hard:
              found.defaultRatios?.hard ?? DEFAULT_QUIZ_CONFIG.ratios.hard,
          });
        }
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error ? err.message : 'Không thể tải chủ đề.'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [topicId, dataService]);

  const ratioSum = ratios.easy + ratios.medium + ratios.hard;

  const { allocation, shortages, configError } = useMemo(() => {
    if (!topic) {
      return {
        allocation: null,
        shortages: [],
        configError: null as string | null,
      };
    }

    try {
      const alloc = allocateQuestionsByDifficulty(questionCount, ratios);
      const missing = DIFFICULTY_ORDER.map((difficulty) => ({
        difficulty,
        required: alloc[difficulty],
        available: topic.questionCounts[difficulty],
      })).filter((item) => item.available < item.required);

      return { allocation: alloc, shortages: missing, configError: null };
    } catch (err) {
      return {
        allocation: null,
        shortages: [],
        configError:
          err instanceof Error ? err.message : 'Cấu hình đề chưa hợp lệ.',
      };
    }
  }, [topic, questionCount, ratios]);

  const handleRatioChange = (difficulty: Difficulty, raw: string) => {
    const parsed = Number(raw);
    const safe = Number.isFinite(parsed)
      ? Math.max(0, Math.min(100, Math.round(parsed)))
      : 0;
    setRatios((prev) => ({
      ...prev,
      [difficulty]: safe,
    }));
  };

  const handleStartPractice = async (forceNew: boolean) => {
    if (!topic) return;
    setStartError(null);
    try {
      setStarting(true);
      const config: StartAttemptConfigInput = {
        questionCount,
        ratios,
      };
      const payload = await dataService.startAttempt({
        topicId: topic.id,
        config,
        forceNew,
      });
      navigate(`/attempt/${payload.attempt.id}`);
    } catch (err) {
      setStartError(
        err instanceof Error ? err.message : 'Không thể khởi tạo bài làm.'
      );
    } finally {
      setStarting(false);
    }
  };

  const canStartNew =
    !starting &&
    !configError &&
    shortages.length === 0 &&
    allocation !== null;

  return (
    <AppShell pageTitle="Cấu hình luyện tập">
      <div className="space-y-6">
        <Link
          to="/catalog"
          className="inline-flex min-h-[40px] items-center gap-1.5 text-sm font-medium text-[#5A6B68] hover:text-[#172422]"
        >
          <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          Quay lại danh mục khóa học
        </Link>

        {loading ? (
          <LoadingState label="Đang tải thông tin chủ đề..." />
        ) : error ? (
          <ErrorState message={error} />
        ) : topic ? (
          <>
            <section className="rounded-xl border border-[#DFE6E3] bg-white p-6">
              <p className="text-xs text-[#5A6B68]">
                <span>{topic.courseTitle}</span>
                <span aria-hidden="true"> / </span>
                <span>{topic.chapterTitle}</span>
                <span aria-hidden="true"> / </span>
                <span>{topic.lessonTitle}</span>
              </p>
              <h1 className="mt-2 text-2xl font-bold tracking-tight text-[#172422]">
                {topic.title}
              </h1>
              <p className="mt-2 text-sm leading-relaxed text-[#5A6B68]">
                {topic.description}
              </p>

              {/* Question bank overview */}
              <div className="mt-6 grid grid-cols-2 gap-3 border-t border-[#EBF0EE] pt-5 sm:grid-cols-4">
                <div>
                  <p className="text-xs text-[#5A6B68]">Tổng ngân hàng</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#172422]">
                    {topic.questionCounts.total} câu
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#5A6B68]">Mức độ Dễ</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#172422]">
                    {topic.questionCounts.easy} câu
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#5A6B68]">Mức độ Trung bình</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#172422]">
                    {topic.questionCounts.medium} câu
                  </p>
                </div>
                <div>
                  <p className="text-xs text-[#5A6B68]">Mức độ Khó</p>
                  <p className="mt-1 font-mono text-lg font-semibold tabular-nums text-[#172422]">
                    {topic.questionCounts.hard} câu
                  </p>
                </div>
              </div>
            </section>

            {/* Resume in-progress attempt banner if one exists */}
            {topic.inProgressAttemptId ? (
              <section className="flex flex-col gap-4 rounded-xl border border-[#C6E4DC] bg-[#EBF5F3] p-5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-semibold text-[#0B5D56]">
                    Bạn có bài luyện tập đang làm dở ở chủ đề này
                  </h2>
                  <p className="mt-1 text-sm text-[#3A5A56]">
                    Tiếp tục sẽ khôi phục nguyên vẹn danh sách câu hỏi, thứ tự
                    đáp án và các lựa chọn đã lưu.
                  </p>
                </div>
                <Link
                  to={`/attempt/${topic.inProgressAttemptId}`}
                  className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#0B5D56] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#084741] whitespace-nowrap shrink-0"
                >
                  <PlayCircle className="h-4 w-4" aria-hidden="true" />
                  Tiếp tục bài đang làm
                </Link>
              </section>
            ) : null}

            {/* Practice Quiz Configuration */}
            <section className="rounded-xl border border-[#DFE6E3] bg-white p-6">
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EBF0EE] pb-4">
                <div>
                  <h2 className="text-base font-semibold text-[#172422]">
                    Cấu hình bài luyện tập (Chế độ Practice)
                  </h2>
                  <p className="mt-0.5 text-xs text-[#5A6B68]">
                    Mặc định{' '}
                    {topic.defaultQuestionCount ?? DEFAULT_QUIZ_CONFIG.questionCount}{' '}
                    câu · Trắc nghiệm 4 lựa chọn · Ngưỡng đạt chuẩn hệ thống{' '}
                    {topic.defaultPassThresholdPercent ??
                      DEFAULT_QUIZ_CONFIG.passThresholdPercent}
                    %
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowConfigEditor((v) => !v)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-[#DFE6E3] bg-white px-3 py-1.5 text-xs font-medium text-[#172422] hover:bg-[#F6F8F7]"
                >
                  <SlidersHorizontal className="h-3.5 w-3.5" aria-hidden="true" />
                  {showConfigEditor ? 'Ẩn tùy chỉnh tỷ lệ' : 'Tùy chỉnh tỷ lệ'}
                </button>
              </div>

              {showConfigEditor ? (
                <div className="mt-4 rounded-lg border border-[#DFE6E3] bg-[#F6F8F7] p-4">
                  <div className="grid gap-4 sm:grid-cols-4">
                    <div>
                      <label
                        htmlFor="cfg-total"
                        className="block text-xs font-medium text-[#172422]"
                      >
                        Số câu hỏi
                      </label>
                      <input
                        id="cfg-total"
                        type="number"
                        min={1}
                        max={Math.max(30, topic.questionCounts.total)}
                        value={questionCount}
                        onChange={(e) => {
                          const maxCount = Math.max(30, topic.questionCounts.total);
                          setQuestionCount(
                            Math.max(1, Math.min(maxCount, Number(e.target.value) || 1))
                          );
                        }}
                        className="mt-1 min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 font-mono text-sm tabular-nums text-[#172422]"
                      />
                    </div>
                    {DIFFICULTY_ORDER.map((diff) => (
                      <div key={diff}>
                        <label
                          htmlFor={`cfg-ratio-${diff}`}
                          className="block text-xs font-medium text-[#172422]"
                        >
                          {DIFFICULTY_LABELS[diff]} (%)
                        </label>
                        <input
                          id={`cfg-ratio-${diff}`}
                          type="number"
                          min={0}
                          max={100}
                          value={ratios[diff]}
                          onChange={(e) =>
                            handleRatioChange(diff, e.target.value)
                          }
                          className="mt-1 min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 font-mono text-sm tabular-nums text-[#172422]"
                        />
                      </div>
                    ))}
                  </div>
                  <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <span
                      className={
                        ratioSum === 100
                          ? 'text-[#0B5D56] font-medium'
                          : 'text-[#B91C1C] font-medium'
                      }
                    >
                      Tổng tỷ lệ hiện tại: {ratioSum}% (yêu cầu 100%)
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setQuestionCount(DEFAULT_QUIZ_CONFIG.questionCount);
                        setRatios({ ...DEFAULT_QUIZ_CONFIG.ratios });
                      }}
                      className="font-medium text-[#0B5D56] hover:underline"
                    >
                      Đặt lại mặc định (10 câu · 30/50/20)
                    </button>
                  </div>
                </div>
              ) : null}

              {/* Planned distribution summary */}
              {allocation ? (
                <div className="mt-5 grid gap-3 sm:grid-cols-3">
                  {DIFFICULTY_ORDER.map((diff) => {
                    const required = allocation[diff];
                    const available = topic.questionCounts[diff];
                    const lacking = available < required;
                    return (
                      <div
                        key={diff}
                        className={`rounded-lg border p-3.5 ${
                          lacking
                            ? 'border-[#F5C6C6] bg-[#FEF2F2]'
                            : 'border-[#DFE6E3] bg-[#F6F8F7]'
                        }`}
                      >
                        <p className="text-xs text-[#5A6B68]">
                          {DIFFICULTY_LABELS[diff]} ({ratios[diff]}%)
                        </p>
                        <p className="mt-1 font-mono text-base font-semibold tabular-nums text-[#172422]">
                          Cần {required} câu{' '}
                          <span className="text-xs font-normal text-[#5A6B68]">
                            / có {available}
                          </span>
                        </p>
                      </div>
                    );
                  })}
                </div>
              ) : null}

              {configError ? (
                <div
                  className="mt-4 rounded-lg border border-[#F5C6C6] bg-[#FEF2F2] p-3.5 text-sm text-[#991B1B]"
                  role="alert"
                >
                  {configError}
                </div>
              ) : null}

              {/* Explicit shortage warning without silently changing ratios */}
              {shortages.length > 0 ? (
                <div
                  className="mt-4 rounded-lg border border-[#F5C6C6] bg-[#FEF2F2] p-4"
                  role="alert"
                >
                  <div className="flex items-start gap-3">
                    <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-[#B91C1C]" />
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-semibold text-[#7F1D1D]">
                        Không đủ câu hỏi để sinh đề theo cấu hình hiện tại
                      </h3>
                      <p className="mt-1 text-xs text-[#991B1B]">
                        Hệ thống không tự ý thay đổi tỷ lệ độ khó. Vui lòng điều
                        chỉnh cấu hình hoặc đợi giảng viên bổ sung câu hỏi:
                      </p>
                      <ul className="mt-2.5 space-y-1 text-xs font-medium text-[#7F1D1D] tabular-nums">
                        {shortages.map((s) => (
                          <li key={s.difficulty}>
                            • Nhóm {DIFFICULTY_LABELS[s.difficulty]}: cần{' '}
                            {s.required} câu, hiện có {s.available} câu (thiếu{' '}
                            {s.required - s.available} câu)
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>
                </div>
              ) : null}

              {startError ? (
                <div
                  className="mt-4 rounded-lg border border-[#F5C6C6] bg-[#FEF2F2] p-3.5 text-sm text-[#991B1B]"
                  role="alert"
                >
                  {startError}
                </div>
              ) : null}

              <div className="mt-6 flex flex-wrap items-center gap-3">
                <button
                  type="button"
                  disabled={!canStartNew}
                  onClick={() =>
                    void handleStartPractice(Boolean(topic.inProgressAttemptId))
                  }
                  className="inline-flex min-h-[46px] items-center justify-center gap-2 rounded-lg bg-[#0B5D56] px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#084741] disabled:cursor-not-allowed disabled:opacity-50"
                >
                  <Play className="h-4 w-4" aria-hidden="true" />
                  <span>
                    {starting
                      ? 'Đang tạo đề...'
                      : topic.inProgressAttemptId
                        ? `Tạo bài mới (${questionCount} câu)`
                        : `Bắt đầu làm bài (${questionCount} câu)`}
                  </span>
                </button>
              </div>
            </section>
          </>
        ) : null}
      </div>
    </AppShell>
  );
}
