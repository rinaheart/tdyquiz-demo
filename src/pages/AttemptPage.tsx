import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  ChevronLeft,
  ChevronRight,
  CloudCheck,
  Flag,
  Grid,
  Loader2,
  RefreshCw,
  Send,
  X,
} from 'lucide-react';
import { useNavigate, useParams } from 'react-router-dom';
import { useAppServices } from '../app/providers';
import { ConfirmDialog } from '../components/common/ConfirmDialog';
import { MarkdownContent } from '../components/common/MarkdownContent';
import { ErrorState, LoadingState } from '../components/common/StateViews';
import { AppShell } from '../components/layout/AppShell';
import type { ActiveAttemptPayload } from '../types/domain';
import {
  AutosaveCoordinator,
  type AutosaveSnapshot,
} from '../utils/autosave';
import {
  clearAttemptPendingResponses,
  dequeuePendingKeys,
  dequeuePendingResponse,
  enqueuePendingResponse,
  listPendingResponsesForAttempt,
  purgeStalePendingResponses,
  reconcileAttemptResponsesWithQueue,
} from '../utils/autosaveQueue';
import { DIFFICULTY_LABELS } from '../utils/quiz';

const OPTION_LETTERS = ['A', 'B', 'C', 'D', 'E', 'F'];

export function AttemptPage() {
  const { attemptId } = useParams<{ attemptId: string }>();
  const { user, dataService } = useAppServices();
  const navigate = useNavigate();

  const [payload, setPayload] = useState<ActiveAttemptPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [currentIndex, setCurrentIndex] = useState(0);
  const [selections, setSelections] = useState<Record<string, string | null>>(
    {}
  );
  const [flaggedIds, setFlaggedIds] = useState<string[]>([]);
  const [autosave, setAutosave] = useState<AutosaveSnapshot>({
    status: 'saved',
    errorMessage: null,
    pendingCount: 0,
    failedQuestionIds: [],
  });
  const [flagError, setFlagError] = useState<string | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);

  const [submitOpen, setSubmitOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const coordinatorRef = useRef<AutosaveCoordinator | null>(null);
  const submittingRef = useRef<boolean>(false);

  useEffect(() => {
    if (!attemptId) return;
    let active = true;

    coordinatorRef.current?.dispose();
    coordinatorRef.current = null;
    setLoading(true);
    setError(null);

    const currentUserId = user?.id ?? '';
    void purgeStalePendingResponses();

    Promise.all([
      dataService.getAttempt(attemptId),
      currentUserId
        ? listPendingResponsesForAttempt(currentUserId, attemptId)
        : Promise.resolve([]),
    ])
      .then(([data, queuedItems]) => {
        if (!active) return;
        if (data.attempt.status === 'submitted') {
          if (currentUserId) {
            void clearAttemptPendingResponses(currentUserId, data.attempt.id);
          }
          navigate(`/result/${data.attempt.id}`, { replace: true });
          return;
        }
        setPayload(data);
        const reconciled = reconcileAttemptResponsesWithQueue(
          data.questions.map((q) => q.id),
          data.responses,
          queuedItems,
        );
        if (reconciled.staleKeysToRemove.length > 0) {
          void dequeuePendingKeys(reconciled.staleKeysToRemove);
        }
        setSelections(reconciled.mergedSelections);
        setFlaggedIds(data.attempt.flaggedQuestionIds);

        const coordinator = new AutosaveCoordinator({
          attemptId: data.attempt.id,
          initialRevisions: reconciled.initialRevisions,
          saveFn: async (input) => {
            const res = await dataService.saveResponse(input);
            if (currentUserId) {
              void dequeuePendingResponse(
                currentUserId,
                input.attemptId,
                input.questionId,
              );
            }
            return res;
          },
          debounceMs: 2000,
          onStateChange: (snapshot) => {
            if (active) {
              setAutosave(snapshot);
            }
          },
        });
        coordinatorRef.current = coordinator;
        for (const pendingItem of reconciled.pendingSyncItems) {
          const nextRev = coordinator.scheduleSave(
            pendingItem.questionId,
            pendingItem.selectedOptionId,
          );
          if (currentUserId) {
            void enqueuePendingResponse({
              userId: currentUserId,
              attemptId: data.attempt.id,
              questionId: pendingItem.questionId,
              selectedOptionId: pendingItem.selectedOptionId,
              clientRevision: nextRev,
            });
          }
        }
        setAutosave(coordinator.getSnapshot());
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : 'Không thể tải bài làm hiện tại.'
          );
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
      const coord = coordinatorRef.current;
      coordinatorRef.current = null;
      if (coord) {
        if (coord.hasUnsavedChanges()) {
          void coord.flushAndDispose();
        } else {
          coord.dispose();
        }
      }
    };
  }, [attemptId, dataService, navigate, user?.id]);

  useEffect(() => {
    const flushIfNeeded = () => {
      const coordinator = coordinatorRef.current;
      if (!coordinator || submittingRef.current) return;
      if (coordinator.hasUnsavedChanges()) {
        void coordinator.flushAll();
      }
    };

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushIfNeeded();
      }
    };

    const handlePageHide = () => {
      flushIfNeeded();
    };

    const handleBeforeUnload = (event: BeforeUnloadEvent) => {
      const coordinator = coordinatorRef.current;
      if (!coordinator || submittingRef.current) return;
      if (coordinator.hasUnsavedChanges()) {
        void coordinator.flushAll();
        event.preventDefault();
        event.returnValue = '';
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener('beforeunload', handleBeforeUnload);
    };
  }, []);

  const handleRetrySave = useCallback(async () => {
    const coordinator = coordinatorRef.current;
    if (!coordinator) return;
    setSubmitError(null);
    const result = await coordinator.flushAll();
    if (!result.ok && result.errorMessage) {
      setSubmitError(result.errorMessage);
    }
  }, []);

  const handleSelectOption = (questionId: string, optionId: string) => {
    const coordinator = coordinatorRef.current;
    if (!payload || !coordinator || submittingRef.current) return;

    // Immediate optimistic UI update
    setSelections((prev) => ({
      ...prev,
      [questionId]: optionId,
    }));
    setSubmitError(null);

    // Debounced monotonic persistence through coordinator + user-scoped local queue
    const nextRevision = coordinator.scheduleSave(questionId, optionId);
    if (user?.id) {
      void enqueuePendingResponse({
        userId: user.id,
        attemptId: payload.attempt.id,
        questionId,
        selectedOptionId: optionId,
        clientRevision: nextRevision,
      });
    }
  };

  const handleNavigateToQuestion = useCallback(
    (nextIndex: number) => {
      if (!payload) return;
      const clamped = Math.max(
        0,
        Math.min(payload.questions.length - 1, nextIndex)
      );
      if (clamped === currentIndex) return;
      const leavingQuestion = payload.questions[currentIndex];
      if (leavingQuestion && coordinatorRef.current && !submittingRef.current) {
        void coordinatorRef.current.flushQuestion(leavingQuestion.id);
      }
      setCurrentIndex(clamped);
    },
    [payload, currentIndex]
  );

  const handleToggleFlag = async (questionId: string) => {
    if (!payload || submittingRef.current) return;
    setFlagError(null);
    try {
      const updated = await dataService.toggleFlagQuestion(
        payload.attempt.id,
        questionId
      );
      setFlaggedIds(updated);
    } catch (err) {
      setFlagError(
        err instanceof Error
          ? err.message
          : 'Không thể cập nhật đánh dấu xem lại.'
      );
    }
  };

  const handleOpenSubmitDialog = () => {
    setSubmitError(null);
    setSubmitOpen(true);
  };

  const handleConfirmSubmit = async () => {
    const coordinator = coordinatorRef.current;
    if (!payload || !coordinator || submittingRef.current) return;

    submittingRef.current = true;
    setSubmitting(true);
    setSubmitError(null);

    try {
      // Must confirm ALL pending/failed writes succeed before submitting
      const flushResult = await coordinator.flushAll();
      if (!flushResult.ok) {
        setSubmitError(
          flushResult.errorMessage ??
            'Chưa thể nộp bài vì một số câu trả lời chưa được lưu thành công. Hãy nhấn "Thử lưu lại" rồi nộp lại.'
        );
        return;
      }

      await dataService.submitAttempt(payload.attempt.id);
      if (user?.id) {
        void clearAttemptPendingResponses(user.id, payload.attempt.id);
      }
      navigate(`/result/${payload.attempt.id}`, { replace: true });
    } catch (err) {
      setSubmitError(
        err instanceof Error
          ? err.message
          : 'Không thể nộp bài. Vui lòng thử lại.'
      );
    } finally {
      submittingRef.current = false;
      setSubmitting(false);
    }
  };

  const currentQuestion = payload?.questions[currentIndex] ?? null;

  const answeredCount = useMemo(() => {
    if (!payload) return 0;
    return payload.questions.filter((q) => selections[q.id] != null).length;
  }, [payload, selections]);

  const progressPercent = payload
    ? Math.round((answeredCount / Math.max(1, payload.questions.length)) * 100)
    : 0;

  return (
    <AppShell hideMobileNav pageTitle={payload?.topic.title ?? 'Làm bài'}>
      {loading ? (
        <LoadingState label="Đang khôi phục bài làm..." />
      ) : error ? (
        <ErrorState
          message={error}
          action={
            <button
              type="button"
              onClick={() => navigate('/catalog')}
              className="min-h-[40px] rounded-lg bg-[#0B5D56] px-4 py-2 text-xs font-medium text-white hover:bg-[#084741]"
            >
              Về danh mục khóa học
            </button>
          }
        />
      ) : payload && currentQuestion ? (
        <div className="space-y-5">
          {/* Header summary bar */}
          <div className="rounded-xl border border-[#DFE6E3] bg-white p-4 sm:p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="text-xs text-[#5A6B68]">{payload.courseTitle}</p>
                <h1 className="mt-0.5 text-lg font-semibold text-[#172422]">
                  {payload.topic.title}
                </h1>
              </div>

              <div className="flex items-center gap-3">
                {/* Autosave status */}
                <div
                  className="flex items-center gap-1.5 text-xs font-medium"
                  role="status"
                  aria-live="polite"
                  data-testid="autosave-status"
                >
                  {autosave.status === 'saving' ? (
                    <>
                      <Loader2
                        className="h-3.5 w-3.5 animate-spin text-[#B45309]"
                        aria-hidden="true"
                      />
                      <span className="text-[#B45309]">Đang lưu...</span>
                    </>
                  ) : autosave.status === 'error' ? (
                    <button
                      type="button"
                      onClick={() => void handleRetrySave()}
                      className="inline-flex min-h-[32px] items-center gap-1 rounded-md border border-[#F5C6C6] bg-[#FEF2F2] px-2.5 text-[#B91C1C] hover:bg-[#FEE2E2]"
                    >
                      <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Lỗi lưu · Thử lưu lại</span>
                    </button>
                  ) : (
                    <>
                      <CloudCheck
                        className="h-4 w-4 text-[#0B5D56]"
                        aria-hidden="true"
                      />
                      <span className="text-[#0B5D56]">Đã lưu</span>
                    </>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setDrawerOpen(true)}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#DFE6E3] bg-white px-3 text-xs font-medium text-[#172422] hover:bg-[#F6F8F7] lg:hidden"
                >
                  <Grid className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Danh sách câu</span>
                </button>
              </div>
            </div>

            {/* Progress bar */}
            <div className="mt-4">
              <div className="flex items-center justify-between text-xs text-[#5A6B68] tabular-nums">
                <span>
                  Câu{' '}
                  <strong className="font-semibold text-[#172422]">
                    {currentIndex + 1} / {payload.questions.length}
                  </strong>
                </span>
                <span>
                  Đã trả lời {answeredCount}/{payload.questions.length} (
                  {progressPercent}%)
                  {flaggedIds.length > 0
                    ? ` · Đánh dấu ${flaggedIds.length}`
                    : ''}
                </span>
              </div>
              <div
                className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#EBF0EE]"
                role="progressbar"
                aria-valuenow={progressPercent}
                aria-valuemin={0}
                aria-valuemax={100}
                aria-label="Tiến độ trả lời câu hỏi"
              >
                <div
                  className="h-full rounded-full bg-[#0B5D56] transition-all duration-200"
                  style={{ width: `${progressPercent}%` }}
                />
              </div>
            </div>

            {autosave.errorMessage ? (
              <div
                className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F5C6C6] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
                role="alert"
              >
                <span className="flex items-center gap-1.5">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {autosave.errorMessage}
                </span>
                <button
                  type="button"
                  onClick={() => void handleRetrySave()}
                  className="font-semibold underline whitespace-nowrap"
                >
                  Thử lưu lại
                </button>
              </div>
            ) : null}

            {flagError ? (
              <p className="mt-2 text-xs text-[#B91C1C]" role="alert">
                {flagError}
              </p>
            ) : null}
          </div>

          {/* Two-column desktop layout: Question stage + Navigator panel */}
          <div className="grid gap-6 lg:grid-cols-12 lg:items-start">
            {/* Active Question Card */}
            <section
              aria-labelledby="active-question-stem"
              className="min-w-0 rounded-xl border border-[#DFE6E3] bg-white p-5 sm:p-6 lg:col-span-8"
              data-testid="question-card"
              data-question-id={currentQuestion.id}
            >
              <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EBF0EE] pb-3.5">
                <p className="text-xs font-medium text-[#5A6B68] tabular-nums">
                  <span>Câu {currentIndex + 1}</span>
                  <span aria-hidden="true"> · </span>
                  <span>
                    Mức độ: {DIFFICULTY_LABELS[currentQuestion.difficulty]}
                  </span>
                </p>

                <button
                  type="button"
                  onClick={() => void handleToggleFlag(currentQuestion.id)}
                  aria-pressed={flaggedIds.includes(currentQuestion.id)}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border px-3 text-xs font-medium transition-colors ${
                    flaggedIds.includes(currentQuestion.id)
                      ? 'border-[#D97706] bg-[#FEF3C7] text-[#92400E]'
                      : 'border-[#DFE6E3] bg-white text-[#5A6B68] hover:bg-[#F6F8F7] hover:text-[#172422]'
                  }`}
                >
                  <Flag className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {flaggedIds.includes(currentQuestion.id)
                      ? 'Đã đánh dấu xem lại'
                      : 'Đánh dấu xem lại'}
                  </span>
                </button>
              </div>

              <div
                id="active-question-stem"
                className="mt-5 text-base font-medium leading-relaxed text-[#172422] sm:text-lg"
              >
                <MarkdownContent content={currentQuestion.stem} />
              </div>

              <div
                className="mt-5 space-y-2.5"
                role="radiogroup"
                aria-labelledby="active-question-stem"
              >
                {currentQuestion.options.map((option, optIdx) => {
                  const isSelected =
                    selections[currentQuestion.id] === option.id;
                  const letter = OPTION_LETTERS[optIdx] ?? String(optIdx + 1);
                  return (
                    <button
                      key={option.id}
                      type="button"
                      role="radio"
                      aria-checked={isSelected}
                      data-option-id={option.id}
                      onClick={() =>
                        handleSelectOption(currentQuestion.id, option.id)
                      }
                      className={`flex min-h-[54px] w-full items-start gap-3.5 rounded-xl border px-4 py-3.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#0B5D56] ${
                        isSelected
                          ? 'border-[#0B5D56] bg-[#EBF5F3] text-[#172422]'
                          : 'border-[#DFE6E3] bg-white text-[#172422] hover:bg-[#F6F8F7]'
                      }`}
                    >
                      <span
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-md font-mono text-xs font-semibold ${
                          isSelected
                            ? 'bg-[#0B5D56] text-white'
                            : 'border border-[#DFE6E3] bg-[#F6F8F7] text-[#5A6B68]'
                        }`}
                      >
                        {letter}
                      </span>
                      <span className="flex-1 text-sm leading-relaxed sm:text-base">
                        {option.text}
                      </span>
                      {isSelected ? (
                        <Check
                          className="mt-1 h-4 w-4 shrink-0 text-[#0B5D56]"
                          aria-hidden="true"
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>

              {/* Desktop prev/next footer inside question card */}
              <div className="mt-6 hidden items-center justify-between border-t border-[#EBF0EE] pt-5 lg:flex">
                <button
                  type="button"
                  disabled={currentIndex === 0}
                  onClick={() => handleNavigateToQuestion(currentIndex - 1)}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-[#DFE6E3] bg-white px-4 py-2 text-sm font-medium text-[#172422] hover:bg-[#F6F8F7] disabled:cursor-not-allowed disabled:opacity-40"
                >
                  <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                  Câu trước
                </button>

                <div className="flex items-center gap-2.5">
                  {currentIndex < payload.questions.length - 1 ? (
                    <button
                      type="button"
                      onClick={() => handleNavigateToQuestion(currentIndex + 1)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg bg-[#0B5D56] px-5 py-2 text-sm font-medium text-white hover:bg-[#084741]"
                    >
                      Câu sau
                      <ChevronRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleOpenSubmitDialog}
                      className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0B5D56] px-5 py-2 text-sm font-medium text-white hover:bg-[#084741]"
                    >
                      <Send className="h-4 w-4" aria-hidden="true" />
                      Nộp bài
                    </button>
                  )}
                </div>
              </div>
            </section>

            {/* Desktop Question Navigator Sidebar */}
            <aside className="hidden rounded-xl border border-[#DFE6E3] bg-white p-5 lg:col-span-4 lg:block">
              <h2 className="text-sm font-semibold text-[#172422]">
                Danh sách câu hỏi
              </h2>
              <p className="mt-1 text-xs text-[#5A6B68]">
                Chọn số câu để chuyển nhanh. Đáp án và giải thích chỉ hiển thị
                sau khi nộp bài.
              </p>

              <div className="mt-4 grid grid-cols-5 gap-2">
                {payload.questions.map((q, idx) => {
                  const answered = selections[q.id] != null;
                  const flagged = flaggedIds.includes(q.id);
                  const isCurrent = idx === currentIndex;
                  return (
                    <button
                      key={q.id}
                      type="button"
                      onClick={() => handleNavigateToQuestion(idx)}
                      aria-label={`Câu ${idx + 1}${answered ? ', đã trả lời' : ', chưa trả lời'}${flagged ? ', đã đánh dấu' : ''}`}
                      className={`relative flex h-10 items-center justify-center rounded-lg border font-mono text-xs font-semibold tabular-nums transition-colors ${
                        isCurrent
                          ? 'border-[#0B5D56] bg-[#0B5D56] text-white'
                          : answered
                            ? 'border-[#C6E4DC] bg-[#EBF5F3] text-[#0B5D56]'
                            : 'border-[#DFE6E3] bg-white text-[#5A6B68] hover:bg-[#F6F8F7]'
                      }`}
                    >
                      {idx + 1}
                      {flagged ? (
                        <span
                          className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[#D97706]"
                          aria-hidden="true"
                        />
                      ) : null}
                    </button>
                  );
                })}
              </div>

              <div className="mt-4 flex flex-wrap gap-x-4 gap-y-1 text-xs text-[#5A6B68]">
                <span>Đã trả lời: {answeredCount}</span>
                <span>
                  Chưa trả lời: {payload.questions.length - answeredCount}
                </span>
                <span>Xem lại: {flaggedIds.length}</span>
              </div>

              <button
                type="button"
                onClick={handleOpenSubmitDialog}
                className="mt-5 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-lg bg-[#0B5D56] px-4 py-2.5 text-sm font-medium text-white transition-colors hover:bg-[#084741]"
              >
                <Send className="h-4 w-4" aria-hidden="true" />
                Nộp bài ({answeredCount}/{payload.questions.length})
              </button>
            </aside>
          </div>

          {/* Mobile Sticky Thumb Navigation Bar (56px height) */}
          <div className="fixed bottom-0 left-0 right-0 z-30 border-t border-[#DFE6E3] bg-white/95 px-4 py-2 backdrop-blur-sm lg:hidden">
            <div className="mx-auto flex max-w-xl items-center justify-between gap-2">
              <button
                type="button"
                disabled={currentIndex === 0}
                onClick={() => handleNavigateToQuestion(currentIndex - 1)}
                aria-label="Câu trước"
                className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg border border-[#DFE6E3] bg-white px-3 text-xs font-medium text-[#172422] disabled:opacity-40 whitespace-nowrap"
              >
                <ChevronLeft className="h-4 w-4" aria-hidden="true" />
                Trước
              </button>

              <button
                type="button"
                onClick={handleOpenSubmitDialog}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-lg border border-[#0B5D56] bg-[#EBF5F3] px-3 text-xs font-semibold text-[#0B5D56] whitespace-nowrap"
              >
                <Send className="h-3.5 w-3.5" aria-hidden="true" />
                Nộp bài ({answeredCount}/{payload.questions.length})
              </button>

              <button
                type="button"
                disabled={currentIndex >= payload.questions.length - 1}
                onClick={() => handleNavigateToQuestion(currentIndex + 1)}
                aria-label="Câu sau"
                className="inline-flex min-h-[44px] items-center justify-center gap-1 rounded-lg bg-[#0B5D56] px-3 text-xs font-medium text-white disabled:opacity-40 whitespace-nowrap"
              >
                Sau
                <ChevronRight className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </div>

          {/* Mobile Question Navigator Sheet */}
          {drawerOpen ? (
            <div
              className="fixed inset-0 z-50 flex items-end bg-[#172422]/45 lg:hidden"
              role="dialog"
              aria-modal="true"
              aria-label="Danh sách câu hỏi"
            >
              <div className="w-full rounded-t-2xl border-t border-[#DFE6E3] bg-white p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-base font-semibold text-[#172422]">
                    Danh sách câu hỏi
                  </h2>
                  <button
                    type="button"
                    onClick={() => setDrawerOpen(false)}
                    aria-label="Đóng danh sách câu hỏi"
                    className="flex h-10 w-10 items-center justify-center rounded-lg text-[#5A6B68] hover:bg-[#F6F8F7]"
                  >
                    <X className="h-5 w-5" />
                  </button>
                </div>

                <div className="mt-4 grid grid-cols-5 gap-2">
                  {payload.questions.map((q, idx) => {
                    const answered = selections[q.id] != null;
                    const flagged = flaggedIds.includes(q.id);
                    const isCurrent = idx === currentIndex;
                    return (
                      <button
                        key={q.id}
                        type="button"
                        onClick={() => {
                          handleNavigateToQuestion(idx);
                          setDrawerOpen(false);
                        }}
                        className={`relative flex h-11 items-center justify-center rounded-lg border font-mono text-sm font-semibold tabular-nums ${
                          isCurrent
                            ? 'border-[#0B5D56] bg-[#0B5D56] text-white'
                            : answered
                              ? 'border-[#C6E4DC] bg-[#EBF5F3] text-[#0B5D56]'
                              : 'border-[#DFE6E3] bg-white text-[#5A6B68]'
                        }`}
                      >
                        {idx + 1}
                        {flagged ? (
                          <span
                            className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-[#D97706]"
                            aria-hidden="true"
                          />
                        ) : null}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          ) : null}

          <ConfirmDialog
            open={submitOpen}
            title="Xác nhận nộp bài?"
            description={
              answeredCount < payload.questions.length
                ? `Bạn mới trả lời ${answeredCount}/${payload.questions.length} câu (còn ${payload.questions.length - answeredCount} câu chưa chọn). Sau khi nộp bài sẽ không thể chỉnh sửa đáp án.`
                : `Bạn đã trả lời đủ ${answeredCount}/${payload.questions.length} câu. Xác nhận nộp bài để chấm điểm và xem giải thích chi tiết.`
            }
            confirmLabel="Xác nhận nộp bài"
            busy={submitting}
            onConfirm={() => void handleConfirmSubmit()}
            onCancel={() => {
              if (!submitting) {
                setSubmitOpen(false);
              }
            }}
          >
            {submitError || autosave.failedQuestionIds.length > 0 ? (
              <div
                className="rounded-lg border border-[#F5C6C6] bg-[#FEF2F2] p-3 text-xs text-[#991B1B]"
                role="alert"
              >
                <p>
                  {submitError ??
                    'Có câu trả lời chưa được lưu thành công. Hệ thống sẽ thử lưu lại trước khi nộp; nếu vẫn lỗi, bài làm sẽ chưa được nộp.'}
                </p>
                <button
                  type="button"
                  onClick={() => void handleRetrySave()}
                  className="mt-2 inline-flex items-center gap-1 font-semibold underline"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  Thử lưu lại ngay
                </button>
              </div>
            ) : null}
          </ConfirmDialog>
        </div>
      ) : null}
    </AppShell>
  );
}
