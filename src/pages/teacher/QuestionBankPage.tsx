import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  CheckCircle2,
  Edit3,
  FileSpreadsheet,
  Plus,
  Search,
  Send,
  Upload,
  X,
} from 'lucide-react';
import { useAppServices } from '../../app/providers';
import { MarkdownContent } from '../../components/common/MarkdownContent';
import {
  DemoModeBanner,
  EmptyState,
  ErrorState,
  LoadingState,
} from '../../components/common/StateViews';
import { AppShell } from '../../components/layout/AppShell';
import type {
  Difficulty,
  ManagedQuestion,
  QuestionImportPreview,
  QuestionOption,
  QuestionStatus,
  TopicWithStats,
} from '../../types/domain';
import { formatDifficultyLabel } from '../../utils/format';

function getQuestionStatusBadge(status: QuestionStatus): {
  label: string;
  className: string;
} {
  switch (status) {
    case 'published':
      return {
        label: 'Đã xuất bản',
        className: 'bg-[#EBF5F3] text-[#0B5D56]',
      };
    case 'draft':
      return {
        label: 'Bản nháp',
        className: 'bg-[#FEF3C7] text-[#B45309]',
      };
    case 'archived':
      return {
        label: 'Đã lưu trữ',
        className: 'bg-[#F3F4F6] text-[#4B5563]',
      };
  }
}

export function QuestionBankPage() {
  const { dataService } = useAppServices();

  const [questions, setQuestions] = useState<ManagedQuestion[]>([]);
  const [topics, setTopics] = useState<TopicWithStats[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Filters
  const [topicFilter, setTopicFilter] = useState('all');
  const [difficultyFilter, setDifficultyFilter] = useState<'all' | Difficulty>('all');
  const [statusFilter, setStatusFilter] = useState<'all' | QuestionStatus>('all');
  const [searchQuery, setSearchQuery] = useState('');

  // Create / Edit modal state
  const [formOpen, setFormOpen] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<ManagedQuestion | null>(null);
  const [qTopicId, setQTopicId] = useState('');
  const [qDifficulty, setQDifficulty] = useState<Difficulty>('easy');
  const [qStem, setQStem] = useState('');
  const [optA, setOptA] = useState('');
  const [optB, setOptB] = useState('');
  const [optC, setOptC] = useState('');
  const [optD, setOptD] = useState('');
  const [qCorrectId, setQCorrectId] = useState('A');
  const [qExplanation, setQExplanation] = useState('');
  const [qStatus, setQStatus] = useState<QuestionStatus>('published');
  const [qExternalCode, setQExternalCode] = useState('');
  const [savingForm, setSavingForm] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Import modal state
  const [importOpen, setImportOpen] = useState(false);
  const [importFormat, setImportFormat] = useState<'csv' | 'json'>('csv');
  const [importDefaultTopicId, setImportDefaultTopicId] = useState('');
  const [importContent, setImportContent] = useState('');
  const [previewResult, setPreviewResult] = useState<QuestionImportPreview | null>(null);
  const [importError, setImportError] = useState<string | null>(null);
  const [previewing, setPreviewing] = useState(false);
  const [committing, setCommitting] = useState(false);
  const [importProgress, setImportProgress] = useState<string | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [topicList, questionList] = await Promise.all([
        dataService.listTopics(),
        dataService.listTeacherQuestions({
          topicId: topicFilter !== 'all' ? topicFilter : undefined,
          difficulty: difficultyFilter !== 'all' ? difficultyFilter : undefined,
          status: statusFilter !== 'all' ? statusFilter : undefined,
          search: searchQuery.trim() || undefined,
        }),
      ]);
      setTopics(topicList);
      setQuestions(questionList);
      setQTopicId((prev) => prev || topicList[0]?.id || '');
      setImportDefaultTopicId((prev) => prev || topicList[0]?.id || '');
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể tải ngân hàng câu hỏi.'
      );
    } finally {
      setLoading(false);
    }
  }, [dataService, topicFilter, difficultyFilter, statusFilter, searchQuery]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const topicMap = useMemo(
    () => new Map(topics.map((t) => [t.id, t])),
    [topics]
  );

  const openCreateModal = () => {
    setEditingQuestion(null);
    setQTopicId(topicFilter !== 'all' ? topicFilter : topics[0]?.id ?? '');
    setQDifficulty('easy');
    setQStem('');
    setOptA('');
    setOptB('');
    setOptC('');
    setOptD('');
    setQCorrectId('A');
    setQExplanation('');
    setQStatus('published');
    setQExternalCode('');
    setFormError(null);
    setFormOpen(true);
  };

  const openEditModal = (q: ManagedQuestion) => {
    setEditingQuestion(q);
    setQTopicId(q.topicId);
    setQDifficulty(q.difficulty);
    setQStem(q.stem);
    setOptA(q.options.find((o) => o.id.toUpperCase() === 'A')?.text ?? q.options[0]?.text ?? '');
    setOptB(q.options.find((o) => o.id.toUpperCase() === 'B')?.text ?? q.options[1]?.text ?? '');
    setOptC(q.options.find((o) => o.id.toUpperCase() === 'C')?.text ?? q.options[2]?.text ?? '');
    setOptD(q.options.find((o) => o.id.toUpperCase() === 'D')?.text ?? q.options[3]?.text ?? '');
    setQCorrectId(q.correctOptionId.toUpperCase());
    setQExplanation(q.explanation);
    setQStatus(q.status);
    setQExternalCode(q.externalCode ?? '');
    setFormError(null);
    setFormOpen(true);
  };

  const handleSaveQuestion = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);
    setNotice(null);

    const options: QuestionOption[] = [
      { id: 'A', text: optA.trim() },
      { id: 'B', text: optB.trim() },
      { id: 'C', text: optC.trim() },
      { id: 'D', text: optD.trim() },
    ];

    if (!qTopicId || !qStem.trim() || options.some((o) => !o.text) || !qExplanation.trim()) {
      setFormError('Vui lòng điền đầy đủ chủ đề, câu hỏi, 4 phương án A-D và giải thích.');
      return;
    }

    try {
      setSavingForm(true);
      if (editingQuestion) {
        const updated = await dataService.updateQuestion(editingQuestion.id, {
          topicId: qTopicId,
          difficulty: qDifficulty,
          stem: qStem.trim(),
          options,
          correctOptionId: qCorrectId,
          explanation: qExplanation.trim(),
          status: qStatus,
          externalCode: qExternalCode.trim() || undefined,
        });
        setNotice(`Đã cập nhật câu hỏi (phiên bản v${updated.version}).`);
      } else {
        await dataService.createQuestion({
          topicId: qTopicId,
          difficulty: qDifficulty,
          stem: qStem.trim(),
          options,
          correctOptionId: qCorrectId,
          explanation: qExplanation.trim(),
          status: qStatus,
          externalCode: qExternalCode.trim() || undefined,
        });
        setNotice('Đã tạo câu hỏi mới vào ngân hàng câu hỏi.');
      }
      setFormOpen(false);
      await loadData();
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : 'Không thể lưu câu hỏi.'
      );
    } finally {
      setSavingForm(false);
    }
  };

  const handlePublish = async (id: string) => {
    setNotice(null);
    try {
      await dataService.publishQuestion(id);
      setNotice('Đã xuất bản câu hỏi.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể xuất bản câu hỏi.');
    }
  };

  const handleArchive = async (id: string) => {
    setNotice(null);
    try {
      await dataService.archiveQuestion(id);
      setNotice('Đã lưu trữ câu hỏi.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể lưu trữ câu hỏi.');
    }
  };

  const insertSampleTemplate = (format: 'csv' | 'json') => {
    const sampleTopic = topics[0]?.id ?? 'topic-1';
    setImportFormat(format);
    setPreviewResult(null);
    setImportError(null);
    if (format === 'csv') {
      setImportContent(
        [
          'external_code,topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status',
          `SAMPLE-01,${sampleTopic},easy,"Thành phần nào chiếm tỷ lệ áp suất riêng phần cao nhất trong không khí khô?","Nitơ (~78%)","Oxy (~21%)","CO2 (~0.04%)","Argon (~0.93%)",A,"Nitơ chiếm khoảng 78% thể tích khí quyển khô.",published`,
        ].join('\n')
      );
    } else {
      setImportContent(
        JSON.stringify(
          [
            {
              externalCode: 'SAMPLE-JSON-01',
              topicId: sampleTopic,
              difficulty: 'medium',
              stem: 'Cấu trúc nào thực hiện trực tiếp trao đổi khí qua màng hô hấp?',
              options: [
                { id: 'A', text: 'Khí quản' },
                { id: 'B', text: 'Phế quản gốc' },
                { id: 'C', text: 'Phế nang' },
                { id: 'D', text: 'Thanh quản' },
              ],
              correctOptionId: 'C',
              explanation: 'Trao đổi khí xảy ra tại màng phế nang - mao mạch.',
              status: 'published',
            },
          ],
          null,
          2
        )
      );
    }
  };

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setImportFormat(file.name.toLowerCase().endsWith('.json') ? 'json' : 'csv');
    setImportContent(text);
    setPreviewResult(null);
    setImportError(null);
  };

  const handlePreviewImport = async () => {
    setImportError(null);
    if (!importContent.trim()) {
      setImportError('Vui lòng dán nội dung hoặc chọn tệp CSV/JSON.');
      return;
    }
    try {
      setPreviewing(true);
      const result = await dataService.previewQuestionImport({
        format: importFormat,
        content: importContent,
        ...(importDefaultTopicId ? { defaultTopicId: importDefaultTopicId } : {}),
      });
      setPreviewResult(result);
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Không thể phân tích nội dung nhập.'
      );
    } finally {
      setPreviewing(false);
    }
  };

  const handleCommitImport = async () => {
    setImportError(null);
    setImportProgress(null);
    try {
      setCommitting(true);
      const idempotencyKey = crypto.randomUUID();
      const res = await dataService.commitQuestionImport(
        {
          format: importFormat,
          content: importContent,
          ...(importDefaultTopicId ? { defaultTopicId: importDefaultTopicId } : {}),
          idempotencyKey,
        },
        {
          onProgress: (p) => {
            setImportProgress(
              `Đang nhập phần ${p.chunkIndex}/${p.totalChunks} (${p.importedSoFar} câu đã ghi)...`,
            );
          },
        },
      );
      setImportOpen(false);
      setPreviewResult(null);
      setImportProgress(null);
      setImportContent('');
      setNotice(
        `Đã nhập thành công ${res.importedCount}/${res.totalRows} câu hỏi (${res.skippedInvalidCount} dòng lỗi bị bỏ qua).`
      );
      await loadData();
    } catch (err) {
      setImportError(
        err instanceof Error ? err.message : 'Không thể nhập dữ liệu vào ngân hàng câu hỏi.'
      );
    } finally {
      setCommitting(false);
    }
  };

  return (
    <AppShell pageTitle="Ngân hàng câu hỏi">
      <div className="space-y-6">
        <DemoModeBanner compact />

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#172422]">
              Ngân hàng câu hỏi & Nhập CSV/JSON
            </h1>
            <p className="mt-1 text-sm text-[#5A6B68]">
              Quản lý câu hỏi theo chủ đề, độ khó, trạng thái xuất bản và nhập
              hàng loạt qua CSV hoặc JSON.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setImportError(null);
                setPreviewResult(null);
                setImportDefaultTopicId(
                  topicFilter !== 'all' ? topicFilter : topics[0]?.id ?? '',
                );
                setImportOpen(true);
              }}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg border border-[#DFE6E3] bg-white px-4 py-2 text-sm font-medium text-[#172422] hover:bg-[#F6F8F7]"
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              Nhập CSV / JSON
            </button>
            <button
              type="button"
              onClick={openCreateModal}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-[#0B5D56] px-4 py-2 text-sm font-medium text-white hover:bg-[#084741]"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Tạo câu hỏi mới
            </button>
          </div>
        </div>

        {/* Filter Bar */}
        <section className="grid gap-3 rounded-xl border border-[#DFE6E3] bg-white p-4 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <label className="block text-xs font-medium text-[#5A6B68]">
              Chủ đề
            </label>
            <select
              value={topicFilter}
              onChange={(e) => setTopicFilter(e.target.value)}
              className="mt-1 min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-1.5 text-sm focus:border-[#0B5D56] focus:outline-none"
            >
              <option value="all">Tất cả chủ đề</option>
              {topics.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#5A6B68]">
              Độ khó
            </label>
            <select
              value={difficultyFilter}
              onChange={(e) =>
                setDifficultyFilter(e.target.value as 'all' | Difficulty)
              }
              className="mt-1 min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-1.5 text-sm focus:border-[#0B5D56] focus:outline-none"
            >
              <option value="all">Tất cả độ khó</option>
              <option value="easy">Dễ (Easy)</option>
              <option value="medium">Trung bình (Medium)</option>
              <option value="hard">Khó (Hard)</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#5A6B68]">
              Trạng thái
            </label>
            <select
              value={statusFilter}
              onChange={(e) =>
                setStatusFilter(e.target.value as 'all' | QuestionStatus)
              }
              className="mt-1 min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-1.5 text-sm focus:border-[#0B5D56] focus:outline-none"
            >
              <option value="all">Tất cả trạng thái</option>
              <option value="published">Đã xuất bản</option>
              <option value="draft">Bản nháp</option>
              <option value="archived">Đã lưu trữ</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-[#5A6B68]">
              Tìm kiếm câu hỏi / mã
            </label>
            <div className="relative mt-1">
              <Search
                className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#8A9996]"
                aria-hidden="true"
              />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Tìm nội dung hoặc external_code..."
                className="min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white pl-9 pr-3 py-1.5 text-sm focus:border-[#0B5D56] focus:outline-none"
              />
            </div>
          </div>
        </section>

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
          <LoadingState label="Đang tải danh sách câu hỏi..." />
        ) : error ? (
          <ErrorState message={error} />
        ) : questions.length === 0 ? (
          <EmptyState
            title="Chưa có câu hỏi phù hợp"
            description="Thử điều chỉnh bộ lọc hoặc nhấn 'Tạo câu hỏi mới' / 'Nhập CSV / JSON' để bổ sung vào ngân hàng."
          />
        ) : (
          <div className="space-y-4">
            {questions.map((q) => {
              const badge = getQuestionStatusBadge(q.status);
              const topic = topicMap.get(q.topicId);
              return (
                <article
                  key={q.id}
                  data-testid="bank-question-card"
                  data-external-code={q.externalCode ?? ''}
                  className="min-w-0 rounded-xl border border-[#DFE6E3] bg-white p-5"
                >
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      <span
                        className={`rounded-full px-2.5 py-0.5 font-medium ${badge.className}`}
                      >
                        {badge.label}
                      </span>
                      <span className="rounded-full bg-[#F6F8F7] px-2.5 py-0.5 font-medium text-[#172422]">
                        {formatDifficultyLabel(q.difficulty)}
                      </span>
                      <span className="font-mono text-[#5A6B68]">
                        v{q.version}
                      </span>
                      {q.externalCode ? (
                        <span className="rounded bg-[#F6F8F7] px-2 py-0.5 font-mono text-[#5A6B68]">
                          {q.externalCode}
                        </span>
                      ) : null}
                      {topic ? (
                        <span className="text-[#5A6B68]">· {topic.title}</span>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditModal(q)}
                        className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#DFE6E3] bg-white px-3 py-1.5 text-xs font-medium text-[#172422] hover:bg-[#F6F8F7]"
                      >
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        Sửa
                      </button>
                      {q.status !== 'published' ? (
                        <button
                          type="button"
                          onClick={() => void handlePublish(q.id)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#0B5D56] bg-white px-3 py-1.5 text-xs font-medium text-[#0B5D56] hover:bg-[#EBF5F3]"
                        >
                          <Send className="h-3.5 w-3.5" aria-hidden="true" />
                          Xuất bản
                        </button>
                      ) : null}
                      {q.status !== 'archived' ? (
                        <button
                          type="button"
                          onClick={() => void handleArchive(q.id)}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg border border-[#DFE6E3] bg-white px-3 py-1.5 text-xs font-medium text-[#5A6B68] hover:bg-[#F6F8F7]"
                        >
                          <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                          Lưu trữ
                        </button>
                      ) : null}
                    </div>
                  </div>

                  <div className="mt-3 text-sm font-medium text-[#172422]">
                    <MarkdownContent content={q.stem} compact />
                  </div>

                  {q.tags && q.tags.length > 0 ? (
                    <div className="mt-2.5 flex flex-wrap gap-1.5">
                      {q.tags.map((tag) => (
                        <span
                          key={tag}
                          className={`rounded border px-2 py-0.5 font-mono text-[11px] ${
                            tag === 'test-table'
                              ? 'border-[#C6E4DC] bg-[#EBF5F3] font-medium text-[#0B5D56]'
                              : 'border-[#EBF0EE] bg-[#F6F8F7] text-[#5A6B68]'
                          }`}
                        >
                          #{tag}
                        </span>
                      ))}
                    </div>
                  ) : null}

                  <ul className="mt-3 grid gap-2 sm:grid-cols-2">
                    {q.options.map((opt) => {
                      const isCorrect =
                        opt.id.toUpperCase() === q.correctOptionId.toUpperCase();
                      return (
                        <li
                          key={opt.id}
                          className={`rounded-lg border px-3 py-2 text-xs ${
                            isCorrect
                              ? 'border-[#0B5D56] bg-[#EBF5F3] font-medium text-[#0B5D56]'
                              : 'border-[#EBF0EE] bg-[#F6F8F7] text-[#5A6B68]'
                          }`}
                        >
                          <span className="font-mono font-semibold">
                            {opt.id}.
                          </span>{' '}
                          {opt.text}
                        </li>
                      );
                    })}
                  </ul>

                  <div className="mt-3 text-xs text-[#5A6B68]">
                    <p className="font-semibold text-[#172422]">Giải thích:</p>
                    <div className="mt-0.5">
                      <MarkdownContent content={q.explanation} compact />
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </div>

      {/* Create / Edit Question Modal */}
      {formOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-xl border border-[#DFE6E3] bg-white p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-[#172422]">
                {editingQuestion ? 'Chỉnh sửa câu hỏi' : 'Tạo câu hỏi mới'}
              </h2>
              <button
                type="button"
                onClick={() => setFormOpen(false)}
                className="rounded-lg p-1.5 text-[#5A6B68] hover:bg-[#F6F8F7]"
                aria-label="Đóng"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveQuestion(e)}
              className="mt-4 space-y-4"
            >
              <div className="grid gap-3 sm:grid-cols-3">
                <div className="sm:col-span-2">
                  <label className="block text-xs font-medium text-[#172422]">
                    Chủ đề *
                  </label>
                  <select
                    value={qTopicId}
                    onChange={(e) => setQTopicId(e.target.value)}
                    className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                  >
                    {topics.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.title}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#172422]">
                    Độ khó *
                  </label>
                  <select
                    value={qDifficulty}
                    onChange={(e) => setQDifficulty(e.target.value as Difficulty)}
                    className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                  >
                    <option value="easy">Dễ (Easy)</option>
                    <option value="medium">Trung bình (Medium)</option>
                    <option value="hard">Khó (Hard)</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#172422]">
                  Nội dung câu hỏi (Stem) *
                </label>
                <textarea
                  rows={3}
                  required
                  value={qStem}
                  onChange={(e) => setQStem(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#DFE6E3] px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div>
                  <label className="block text-xs font-medium text-[#172422]">
                    Phương án A *
                  </label>
                  <input
                    type="text"
                    required
                    value={optA}
                    onChange={(e) => setOptA(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-[#DFE6E3] px-3 py-1.5 text-sm focus:border-[#0B5D56] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#172422]">
                    Phương án B *
                  </label>
                  <input
                    type="text"
                    required
                    value={optB}
                    onChange={(e) => setOptB(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-[#DFE6E3] px-3 py-1.5 text-sm focus:border-[#0B5D56] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#172422]">
                    Phương án C *
                  </label>
                  <input
                    type="text"
                    required
                    value={optC}
                    onChange={(e) => setOptC(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-[#DFE6E3] px-3 py-1.5 text-sm focus:border-[#0B5D56] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#172422]">
                    Phương án D *
                  </label>
                  <input
                    type="text"
                    required
                    value={optD}
                    onChange={(e) => setOptD(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-[#DFE6E3] px-3 py-1.5 text-sm focus:border-[#0B5D56] focus:outline-none"
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-medium text-[#172422]">
                    Đáp án đúng *
                  </label>
                  <select
                    value={qCorrectId}
                    onChange={(e) => setQCorrectId(e.target.value)}
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-1.5 text-sm focus:border-[#0B5D56] focus:outline-none"
                  >
                    <option value="A">A</option>
                    <option value="B">B</option>
                    <option value="C">C</option>
                    <option value="D">D</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#172422]">
                    Trạng thái
                  </label>
                  <select
                    value={qStatus}
                    onChange={(e) =>
                      setQStatus(e.target.value as QuestionStatus)
                    }
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-1.5 text-sm focus:border-[#0B5D56] focus:outline-none"
                  >
                    <option value="published">Xuất bản ngay</option>
                    <option value="draft">Lưu bản nháp</option>
                    <option value="archived">Lưu trữ</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs font-medium text-[#172422]">
                    Mã định danh (tùy chọn)
                  </label>
                  <input
                    type="text"
                    value={qExternalCode}
                    onChange={(e) => setQExternalCode(e.target.value)}
                    placeholder="VD: RESP-001"
                    className="mt-1 min-h-[40px] w-full rounded-lg border border-[#DFE6E3] px-3 py-1.5 font-mono text-sm focus:border-[#0B5D56] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-[#172422]">
                  Giải thích đáp án *
                </label>
                <textarea
                  rows={2}
                  required
                  value={qExplanation}
                  onChange={(e) => setQExplanation(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#DFE6E3] px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                />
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

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setFormOpen(false)}
                  className="inline-flex min-h-[42px] items-center rounded-lg border border-[#DFE6E3] px-4 py-2 text-sm font-medium text-[#172422] hover:bg-[#F6F8F7]"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={savingForm}
                  className="inline-flex min-h-[42px] items-center rounded-lg bg-[#0B5D56] px-4 py-2 text-sm font-medium text-white hover:bg-[#084741] disabled:opacity-60"
                >
                  {savingForm ? 'Đang lưu...' : 'Lưu câu hỏi'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      {/* Bulk CSV / JSON Import Modal */}
      {importOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-xl border border-[#DFE6E3] bg-white p-6">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <FileSpreadsheet className="h-5 w-5 text-[#0B5D56]" />
                <h2 className="text-lg font-semibold text-[#172422]">
                  Nhập câu hỏi hàng loạt (CSV / JSON)
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="rounded-lg p-1.5 text-[#5A6B68] hover:bg-[#F6F8F7]"
                aria-label="Đóng"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => {
                    setImportFormat('csv');
                    setPreviewResult(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                    importFormat === 'csv'
                      ? 'bg-[#0B5D56] text-white'
                      : 'border border-[#DFE6E3] bg-white text-[#5A6B68]'
                  }`}
                >
                  Định dạng CSV
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setImportFormat('json');
                    setPreviewResult(null);
                  }}
                  className={`rounded-lg px-3 py-1.5 text-xs font-medium ${
                    importFormat === 'json'
                      ? 'bg-[#0B5D56] text-white'
                      : 'border border-[#DFE6E3] bg-white text-[#5A6B68]'
                  }`}
                >
                  Định dạng JSON
                </button>
                <button
                  type="button"
                  onClick={() => insertSampleTemplate(importFormat)}
                  className="rounded-lg border border-[#DFE6E3] px-3 py-1.5 text-xs font-medium text-[#172422] hover:bg-[#F6F8F7]"
                >
                  Chèn mẫu {importFormat.toUpperCase()}
                </button>
              </div>

              <label className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg border border-[#DFE6E3] bg-white px-3 py-1.5 text-xs font-medium text-[#172422] hover:bg-[#F6F8F7]">
                <Upload className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Chọn tệp .csv / .json</span>
                <input
                  type="file"
                  accept=".csv,.json,text/csv,application/json"
                  onChange={(e) => void handleFileUpload(e)}
                  className="hidden"
                />
              </label>
            </div>

            <div className="mt-3">
              <label
                htmlFor="import-default-topic"
                className="block text-xs font-medium text-[#172422]"
              >
                Chủ đề mặc định (dùng khi tệp không có cột topic_id khớp trực tiếp)
              </label>
              <select
                id="import-default-topic"
                value={importDefaultTopicId}
                onChange={(e) => {
                  setImportDefaultTopicId(e.target.value);
                  setPreviewResult(null);
                }}
                className="mt-1 min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-1.5 text-sm focus:border-[#0B5D56] focus:outline-none"
              >
                <option value="">-- Yêu cầu tệp chỉ định topic_id --</option>
                {topics.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.title} ({t.id})
                  </option>
                ))}
              </select>
            </div>

            <textarea
              rows={8}
              value={importContent}
              onChange={(e) => {
                setImportContent(e.target.value);
                setPreviewResult(null);
              }}
              placeholder={
                importFormat === 'csv'
                  ? 'external_code,topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status (hoặc mẫu 18 cột có question_text, correct_option, topic, tags)'
                  : '[{"topicId":"...","difficulty":"easy","stem":"...","options":[...],"correctOptionId":"A","explanation":"..."}]'
              }
              className="mt-3 w-full rounded-lg border border-[#DFE6E3] bg-[#F6F8F7] p-3 font-mono text-xs text-[#172422] focus:border-[#0B5D56] focus:bg-white focus:outline-none"
            />

            <p className="mt-2 text-xs text-[#5A6B68]">
              Hỗ trợ chuẩn RFC-4180 (UTF-8 BOM, ngoặc kép escape &quot;&quot;, cả
              ký tự \n tường minh lẫn xuống dòng trong ô), bảng số liệu GFM
              Markdown và tự động chia lô tối đa 40 câu kèm khóa idempotency.
            </p>

            {importProgress ? (
              <div
                className="mt-3 rounded-lg border border-[#C6E4DC] bg-[#EBF5F3] px-3 py-2 text-xs font-medium text-[#0B5D56]"
                role="status"
              >
                {importProgress}
              </div>
            ) : null}

            {importError ? (
              <div
                className="mt-3 flex items-start gap-2 rounded-lg border border-[#F5C6C6] bg-[#FEF2F2] px-3 py-2 text-xs text-[#991B1B]"
                role="alert"
              >
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{importError}</span>
              </div>
            ) : null}

            {previewResult ? (
              <div className="mt-4 rounded-lg border border-[#DFE6E3] bg-[#F6F8F7] p-4">
                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-[#172422]">
                    Kết quả kiểm tra ({previewResult.totalRows} dòng)
                  </span>
                  <div className="flex items-center gap-3">
                    <span className="font-medium text-[#0B5D56]">
                      Hợp lệ: {previewResult.validCount}
                    </span>
                    <span className="font-medium text-[#B91C1C]">
                      Lỗi: {previewResult.invalidCount}
                    </span>
                  </div>
                </div>
                <div className="mt-3 max-h-48 space-y-2 overflow-y-auto">
                  {previewResult.rows.map((row) => (
                    <div
                      key={row.rowNumber}
                      className={`rounded-md border px-3 py-2 text-xs ${
                        row.isValid
                          ? 'border-[#C6E4DC] bg-white text-[#172422]'
                          : 'border-[#F5C6C6] bg-[#FEF2F2] text-[#991B1B]'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2 font-medium">
                        <span>
                          Dòng {row.rowNumber}
                          {row.externalCode ? ` [${row.externalCode}]` : ''}:{' '}
                          {row.stemPreview || '(Trống)'}
                        </span>
                        <span>{row.isValid ? 'Hợp lệ' : 'Lỗi'}</span>
                      </div>
                      {row.errors.length > 0 ? (
                        <p className="mt-1 text-[11px]">
                          {row.errors.join(' · ')}
                        </p>
                      ) : null}
                    </div>
                  ))}
                </div>
              </div>
            ) : null}

            <div className="mt-5 flex flex-wrap justify-end gap-2">
              <button
                type="button"
                onClick={() => setImportOpen(false)}
                className="inline-flex min-h-[42px] items-center rounded-lg border border-[#DFE6E3] px-4 py-2 text-sm font-medium text-[#172422] hover:bg-[#F6F8F7]"
              >
                Đóng
              </button>
              <button
                type="button"
                disabled={previewing}
                onClick={() => void handlePreviewImport()}
                className="inline-flex min-h-[42px] items-center rounded-lg border border-[#0B5D56] bg-white px-4 py-2 text-sm font-medium text-[#0B5D56] hover:bg-[#EBF5F3] disabled:opacity-50"
              >
                {previewing ? 'Đang kiểm tra...' : 'Xem trước & Kiểm tra'}
              </button>
              <button
                type="button"
                disabled={
                  committing ||
                  !previewResult ||
                  previewResult.validCount === 0
                }
                onClick={() => void handleCommitImport()}
                className="inline-flex min-h-[42px] items-center rounded-lg bg-[#0B5D56] px-4 py-2 text-sm font-medium text-white hover:bg-[#084741] disabled:opacity-50"
              >
                {committing
                  ? 'Đang nhập câu hỏi...'
                  : `Nhập ${previewResult?.validCount ?? 0} câu hợp lệ`}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </AppShell>
  );
}
