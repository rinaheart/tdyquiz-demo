import { useEffect, useMemo, useState } from 'react';
import { ArrowRight, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import { useAppServices } from '../app/providers';
import {
  EmptyState,
  ErrorState,
  LoadingState,
} from '../components/common/StateViews';
import { AppShell } from '../components/layout/AppShell';
import type { Course, TopicWithStats } from '../types/domain';

export function CatalogPage() {
  const { dataService } = useAppServices();
  const [courses, setCourses] = useState<Course[]>([]);
  const [topics, setTopics] = useState<TopicWithStats[]>([]);
  const [selectedCourseId, setSelectedCourseId] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    Promise.all([dataService.listCatalog(), dataService.listTopics()])
      .then(([courseList, topicList]) => {
        if (!active) return;
        setCourses(courseList);
        setTopics(topicList);
      })
      .catch((err) => {
        if (active) {
          setError(
            err instanceof Error
              ? err.message
              : 'Không thể tải danh mục khóa học.'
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

  const topicStatsMap = useMemo(
    () => new Map(topics.map((t) => [t.id, t])),
    [topics]
  );

  const filteredCourses = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return courses
      .filter((course) =>
        selectedCourseId === 'all' ? true : course.id === selectedCourseId
      )
      .map((course) => {
        if (!query) return course;
        const matchedChapters = course.chapters
          .map((chapter) => ({
            ...chapter,
            lessons: chapter.lessons
              .map((lesson) => ({
                ...lesson,
                topics: lesson.topics.filter(
                  (topic) =>
                    topic.title.toLowerCase().includes(query) ||
                    topic.description.toLowerCase().includes(query) ||
                    course.title.toLowerCase().includes(query)
                ),
              }))
              .filter((lesson) => lesson.topics.length > 0),
          }))
          .filter((chapter) => chapter.lessons.length > 0);

        return {
          ...course,
          chapters: matchedChapters,
        };
      })
      .filter((course) => course.chapters.length > 0);
  }, [courses, selectedCourseId, searchQuery]);

  return (
    <AppShell pageTitle="Khóa học & Chủ đề">
      <div className="space-y-6">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-[#172422]">
            Danh mục khóa học
          </h1>
          <p className="mt-1 text-sm text-[#5A6B68]">
            Cấu trúc phân cấp: Khóa học → Chương → Bài học → Chủ đề luyện tập.
          </p>
        </div>

        {/* Search & Course Filter Bar */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            className="flex flex-wrap items-center gap-1 rounded-lg bg-[#EBF0EE] p-1"
            role="group"
            aria-label="Lọc theo khóa học"
          >
            <button
              type="button"
              onClick={() => setSelectedCourseId('all')}
              className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                selectedCourseId === 'all'
                  ? 'bg-white text-[#172422] shadow-xs'
                  : 'text-[#5A6B68] hover:text-[#172422]'
              }`}
            >
              Tất cả khóa học
            </button>
            {courses.map((course) => (
              <button
                key={course.id}
                type="button"
                onClick={() => setSelectedCourseId(course.id)}
                className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap ${
                  selectedCourseId === course.id
                    ? 'bg-white text-[#172422] shadow-xs'
                    : 'text-[#5A6B68] hover:text-[#172422]'
                }`}
              >
                {course.code}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-[#5A6B68]"
              aria-hidden="true"
            />
            <label htmlFor="catalog-search" className="sr-only">
              Tìm chủ đề
            </label>
            <input
              id="catalog-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Tìm tên chủ đề..."
              className="min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white pl-9 pr-3 text-sm text-[#172422] placeholder:text-[#8A9996] focus:border-[#0B5D56] focus:outline-none focus:ring-2 focus:ring-[#0B5D56]/20"
            />
          </div>
        </div>

        {loading ? (
          <LoadingState label="Đang tải danh mục khóa học..." />
        ) : error ? (
          <ErrorState message={error} />
        ) : filteredCourses.length === 0 ? (
          <EmptyState
            title="Không tìm thấy chủ đề phù hợp"
            description="Hãy thử từ khóa khác hoặc chuyển về bộ lọc Tất cả khóa học."
            action={
              <button
                type="button"
                onClick={() => {
                  setSelectedCourseId('all');
                  setSearchQuery('');
                }}
                className="min-h-[40px] rounded-lg border border-[#DFE6E3] bg-white px-4 py-2 text-xs font-medium text-[#172422] hover:bg-[#F6F8F7]"
              >
                Xóa bộ lọc
              </button>
            }
          />
        ) : (
          <div className="space-y-6">
            {filteredCourses.map((course) => (
              <section
                key={course.id}
                className="rounded-xl border border-[#DFE6E3] bg-white p-5 sm:p-6"
              >
                <div className="border-b border-[#EBF0EE] pb-4">
                  <p className="text-xs text-[#5A6B68]">
                    <span className="font-mono font-medium text-[#0B5D56]">
                      {course.code}
                    </span>
                    <span aria-hidden="true"> · </span>
                    <span>Giảng viên: {course.instructorName}</span>
                  </p>
                  <h2 className="mt-1 text-lg font-semibold text-[#172422]">
                    {course.title}
                  </h2>
                  <p className="mt-1 text-sm text-[#5A6B68]">
                    {course.description}
                  </p>
                </div>

                <div className="mt-5 space-y-6">
                  {course.chapters.map((chapter) => (
                    <div key={chapter.id}>
                      <h3 className="text-sm font-semibold text-[#172422]">
                        {chapter.title}
                      </h3>

                      <div className="mt-3 space-y-4">
                        {chapter.lessons.map((lesson) => (
                          <div
                            key={lesson.id}
                            className="border-t border-[#EBF0EE] pt-3"
                          >
                            <p className="text-xs font-medium text-[#5A6B68]">
                              {lesson.title}
                            </p>

                            <div className="mt-2.5 divide-y divide-[#EBF0EE]">
                              {lesson.topics.map((topic) => {
                                const stats = topicStatsMap.get(topic.id);
                                return (
                                  <div
                                    key={topic.id}
                                    className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-center sm:justify-between"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <Link
                                        to={`/topic/${topic.id}`}
                                        className="text-base font-semibold text-[#172422] hover:text-[#0B5D56]"
                                      >
                                        {topic.title}
                                      </Link>
                                      <p className="mt-1 text-sm text-[#5A6B68]">
                                        {topic.description}
                                      </p>
                                      {stats ? (
                                        <p className="mt-2 text-xs text-[#5A6B68] tabular-nums">
                                          <span>
                                            {stats.questionCounts.total} câu (
                                            {stats.questionCounts.easy} Dễ /{' '}
                                            {stats.questionCounts.medium} TB /{' '}
                                            {stats.questionCounts.hard} Khó)
                                          </span>
                                          <span aria-hidden="true"> · </span>
                                          <span
                                            className={
                                              stats.isStudied
                                                ? 'font-medium text-[#0B5D56]'
                                                : ''
                                            }
                                          >
                                            {stats.isStudied
                                              ? `Đã học (${stats.completedAttemptsCount} lần nộp)`
                                              : 'Chưa học'}
                                          </span>
                                          {stats.bestScorePercent !== null ? (
                                            <>
                                              <span aria-hidden="true"> · </span>
                                              <span className="font-medium text-[#172422]">
                                                Điểm cao nhất:{' '}
                                                {stats.bestScorePercent}%
                                              </span>
                                            </>
                                          ) : null}
                                        </p>
                                      ) : null}
                                    </div>

                                    <div className="flex shrink-0 items-center gap-2">
                                      <Link
                                        to={`/topic/${topic.id}`}
                                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-[#0B5D56] px-4 py-2 text-sm font-medium text-white transition-colors hover:bg-[#084741] whitespace-nowrap"
                                      >
                                        <span>
                                          {stats?.inProgressAttemptId
                                            ? 'Tiếp tục / Cấu hình'
                                            : 'Luyện tập'}
                                        </span>
                                        <ArrowRight
                                          className="h-4 w-4"
                                          aria-hidden="true"
                                        />
                                      </Link>
                                    </div>
                                  </div>
                                );
                              })}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>
    </AppShell>
  );
}
