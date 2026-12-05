import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Archive,
  BookOpen,
  CheckCircle2,
  Edit3,
  FolderPlus,
  Layers,
  Plus,
  Users,
  X,
} from 'lucide-react';
import { useAppServices } from '../../app/providers';
import { ConfirmDialog } from '../../components/common/ConfirmDialog';
import {
  DemoModeBanner,
  ErrorState,
  LoadingState,
} from '../../components/common/StateViews';
import { AppShell } from '../../components/layout/AppShell';
import type {
  Course,
  DemoClass,
  TeacherAccountSummary,
} from '../../types/domain';

type SetupTab = 'classes' | 'teachers' | 'curriculum';

export function OwnerSetupPage() {
  const { user, dataService } = useAppServices();
  const isOwner = user?.role === 'owner';

  const [activeTab, setActiveTab] = useState<SetupTab>('classes');
  const [classes, setClasses] = useState<DemoClass[]>([]);
  const [teachers, setTeachers] = useState<TeacherAccountSummary[]>([]);
  const [courses, setCourses] = useState<Course[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Class create / edit state
  const [classModalOpen, setClassModalOpen] = useState(false);
  const [editingClass, setEditingClass] = useState<DemoClass | null>(null);
  const [clsCode, setClsCode] = useState('');
  const [clsName, setClsName] = useState('');
  const [clsYear, setClsYear] = useState('2026-2027');
  const [clsDesc, setClsDesc] = useState('');
  const [clsSaving, setClsSaving] = useState(false);
  const [clsFormError, setClsFormError] = useState<string | null>(null);
  const [archiveTarget, setArchiveTarget] = useState<DemoClass | null>(null);
  const [archiving, setArchiving] = useState(false);

  // Teacher assign state (Owner only)
  const [teacherEmail, setTeacherEmail] = useState('');
  const [teacherName, setTeacherName] = useState('');
  const [teacherRole, setTeacherRole] = useState<'teacher' | 'student'>('teacher');
  const [teacherClassIds, setTeacherClassIds] = useState<string[]>([]);
  const [assigningTeacher, setAssigningTeacher] = useState(false);

  // Course / Chapter / Lesson / Topic state
  const [courseCode, setCourseCode] = useState('');
  const [courseTitle, setCourseTitle] = useState('');
  const [courseInstructor, setCourseInstructor] = useState('');
  const [courseDesc, setCourseDesc] = useState('');
  const [courseClassIds, setCourseClassIds] = useState<string[]>([]);
  const [creatingCourse, setCreatingCourse] = useState(false);

  const [selectedCourseId, setSelectedCourseId] = useState('');
  const [selectedChapterId, setSelectedChapterId] = useState('');
  const [selectedLessonId, setSelectedLessonId] = useState('');

  const [chapterTitle, setChapterTitle] = useState('');
  const [lessonTitle, setLessonTitle] = useState('');
  const [lessonSummary, setLessonSummary] = useState('');
  const [topicTitle, setTopicTitle] = useState('');
  const [topicDesc, setTopicDesc] = useState('');
  const [topicMinutes, setTopicMinutes] = useState(15);
  const [savingCurriculum, setSavingCurriculum] = useState(false);

  // Course class-mapping inline editor
  const [mappingCourseId, setMappingCourseId] = useState('');
  const [mappingClassIds, setMappingClassIds] = useState<string[]>([]);
  const [savingMappings, setSavingMappings] = useState(false);

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [classList, courseList, teacherList] = await Promise.all([
        dataService.listClasses(),
        dataService.listCatalog(),
        isOwner
          ? dataService.listTeachers().catch(() => [])
          : Promise.resolve<TeacherAccountSummary[]>([]),
      ]);
      setClasses(classList);
      setCourses(courseList);
      setTeachers(teacherList);

      const firstCourse = courseList[0];
      setSelectedCourseId((prev) =>
        courseList.some((c) => c.id === prev) ? prev : firstCourse?.id ?? ''
      );
      setMappingCourseId((prev) =>
        courseList.some((c) => c.id === prev) ? prev : firstCourse?.id ?? ''
      );
      if (firstCourse) {
        setMappingClassIds((prev) =>
          prev.length > 0 ? prev : firstCourse.allowedClassIds
        );
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể tải dữ liệu thiết lập lớp học và học phần.'
      );
    } finally {
      setLoading(false);
    }
  }, [dataService, isOwner]);

  useEffect(() => {
    void loadData();
  }, [loadData]);

  const activeCourse = useMemo(
    () => courses.find((c) => c.id === selectedCourseId) ?? null,
    [courses, selectedCourseId]
  );

  const availableChapters = useMemo(
    () => activeCourse?.chapters ?? [],
    [activeCourse]
  );

  useEffect(() => {
    if (!availableChapters.some((ch) => ch.id === selectedChapterId)) {
      setSelectedChapterId(availableChapters[0]?.id ?? '');
    }
  }, [availableChapters, selectedChapterId]);

  const activeChapter = useMemo(
    () => availableChapters.find((ch) => ch.id === selectedChapterId) ?? null,
    [availableChapters, selectedChapterId]
  );

  const availableLessons = useMemo(
    () => activeChapter?.lessons ?? [],
    [activeChapter]
  );

  useEffect(() => {
    if (!availableLessons.some((l) => l.id === selectedLessonId)) {
      setSelectedLessonId(availableLessons[0]?.id ?? '');
    }
  }, [availableLessons, selectedLessonId]);

  useEffect(() => {
    const target = courses.find((c) => c.id === mappingCourseId);
    if (target) {
      setMappingClassIds(target.allowedClassIds);
    }
  }, [courses, mappingCourseId]);

  const openCreateClass = () => {
    setEditingClass(null);
    setClsCode('');
    setClsName('');
    setClsYear('2026-2027');
    setClsDesc('');
    setClsFormError(null);
    setClassModalOpen(true);
  };

  const openEditClass = (cls: DemoClass) => {
    setEditingClass(cls);
    setClsCode(cls.code);
    setClsName(cls.name);
    setClsYear(cls.academicYear);
    setClsDesc(cls.description);
    setClsFormError(null);
    setClassModalOpen(true);
  };

  const handleSaveClass = async (e: React.FormEvent) => {
    e.preventDefault();
    setClsFormError(null);
    setNotice(null);
    if (!clsCode.trim() || !clsName.trim() || !clsYear.trim()) {
      setClsFormError('Vui lòng nhập đầy đủ mã lớp, tên lớp và năm học.');
      return;
    }
    try {
      setClsSaving(true);
      if (editingClass) {
        await dataService.updateClass(editingClass.id, {
          code: clsCode,
          name: clsName,
          academicYear: clsYear,
          description: clsDesc,
        });
        setNotice(`Đã cập nhật lớp học phần ${clsCode.trim().toUpperCase()}.`);
      } else {
        await dataService.createClass({
          code: clsCode,
          name: clsName,
          academicYear: clsYear,
          description: clsDesc,
        });
        setNotice(`Đã tạo lớp học phần ${clsCode.trim().toUpperCase()}.`);
      }
      setClassModalOpen(false);
      await loadData();
    } catch (err) {
      setClsFormError(
        err instanceof Error ? err.message : 'Không thể lưu thông tin lớp học.'
      );
    } finally {
      setClsSaving(false);
    }
  };

  const handleConfirmArchiveClass = async () => {
    if (!archiveTarget) return;
    try {
      setArchiving(true);
      await dataService.archiveClass(archiveTarget.id);
      setNotice(`Đã lưu trữ lớp ${archiveTarget.code}.`);
      setArchiveTarget(null);
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể lưu trữ lớp học phần.'
      );
    } finally {
      setArchiving(false);
    }
  };

  const toggleSelection = (
    list: string[],
    id: string,
    setter: (next: string[]) => void
  ) => {
    setter(
      list.includes(id) ? list.filter((item) => item !== id) : [...list, id]
    );
  };

  const handleAssignTeacher = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setError(null);
    if (!teacherEmail.trim()) {
      setError('Vui lòng nhập email giảng viên.');
      return;
    }
    try {
      setAssigningTeacher(true);
      const saved = await dataService.assignTeacher({
        email: teacherEmail,
        displayName: teacherName.trim() || undefined,
        role: teacherRole,
        assignClassIds: teacherRole === 'teacher' ? teacherClassIds : [],
      });
      setNotice(
        saved.role === 'teacher'
          ? `Đã cấp quyền giảng viên và phân lớp cho ${saved.email}.`
          : `Đã chuyển vai trò tài khoản ${saved.email} về sinh viên.`
      );
      setTeacherEmail('');
      setTeacherName('');
      setTeacherClassIds([]);
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể phân quyền giảng viên.'
      );
    } finally {
      setAssigningTeacher(false);
    }
  };

  const handleCreateCourse = async (e: React.FormEvent) => {
    e.preventDefault();
    setNotice(null);
    setError(null);
    if (!courseCode.trim() || !courseTitle.trim()) {
      setError('Vui lòng nhập mã học phần và tên học phần.');
      return;
    }
    try {
      setCreatingCourse(true);
      const created = await dataService.createCourse({
        code: courseCode,
        title: courseTitle,
        instructorName: courseInstructor.trim() || user?.displayName,
        description: courseDesc.trim(),
        classIds: courseClassIds,
      });
      setNotice(`Đã tạo học phần ${created.code} — ${created.title}.`);
      setCourseCode('');
      setCourseTitle('');
      setCourseInstructor('');
      setCourseDesc('');
      setCourseClassIds([]);
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'Không thể tạo học phần mới.'
      );
    } finally {
      setCreatingCourse(false);
    }
  };

  const handleSaveCourseClasses = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!mappingCourseId) return;
    setNotice(null);
    setError(null);
    try {
      setSavingMappings(true);
      await dataService.setCourseClasses(mappingCourseId, mappingClassIds);
      setNotice('Đã cập nhật danh sách lớp được phép học học phần.');
      await loadData();
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'Không thể cập nhật phân quyền lớp cho học phần.'
      );
    } finally {
      setSavingMappings(false);
    }
  };

  const handleCreateChapter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourseId || !chapterTitle.trim()) return;
    setNotice(null);
    setError(null);
    try {
      setSavingCurriculum(true);
      await dataService.createChapter({
        courseId: selectedCourseId,
        title: chapterTitle,
        order: availableChapters.length + 1,
      });
      setChapterTitle('');
      setNotice('Đã thêm chương học mới.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo chương học.');
    } finally {
      setSavingCurriculum(false);
    }
  };

  const handleCreateLesson = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedChapterId || !lessonTitle.trim()) return;
    setNotice(null);
    setError(null);
    try {
      setSavingCurriculum(true);
      await dataService.createLesson({
        chapterId: selectedChapterId,
        title: lessonTitle,
        summary: lessonSummary.trim(),
        order: availableLessons.length + 1,
      });
      setLessonTitle('');
      setLessonSummary('');
      setNotice('Đã thêm bài học mới.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo bài học.');
    } finally {
      setSavingCurriculum(false);
    }
  };

  const handleCreateTopic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCourseId || !selectedChapterId || !selectedLessonId || !topicTitle.trim()) {
      return;
    }
    setNotice(null);
    setError(null);
    try {
      setSavingCurriculum(true);
      await dataService.createTopic({
        courseId: selectedCourseId,
        chapterId: selectedChapterId,
        lessonId: selectedLessonId,
        title: topicTitle,
        description: topicDesc.trim(),
        estimatedMinutes: Number(topicMinutes) || 15,
      });
      setTopicTitle('');
      setTopicDesc('');
      setNotice('Đã tạo chủ đề ôn tập mới.');
      await loadData();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Không thể tạo chủ đề.');
    } finally {
      setSavingCurriculum(false);
    }
  };

  return (
    <AppShell pageTitle="Thiết lập lớp học & học phần">
      <div className="space-y-6">
        <DemoModeBanner compact />

        <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#172422]">
              Thiết lập lớp học & học phần
            </h1>
            <p className="mt-1 text-sm text-[#5A6B68]">
              Quản lý danh sách lớp học phần, phân công giảng viên và cấu trúc
              Khóa học — Chương — Bài học — Chủ đề.
            </p>
          </div>
          {activeTab === 'classes' ? (
            <button
              type="button"
              onClick={openCreateClass}
              className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-[#0B5D56] px-4 py-2 text-sm font-medium text-white hover:bg-[#084741] whitespace-nowrap shrink-0"
            >
              <Plus className="h-4 w-4" aria-hidden="true" />
              Tạo lớp học phần
            </button>
          ) : null}
        </div>

        {/* Navigation Tabs */}
        <div
          className="flex flex-wrap gap-2 border-b border-[#DFE6E3] pb-3"
          role="tablist"
          aria-label="Khu vực thiết lập"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'classes'}
            onClick={() => setActiveTab('classes')}
            className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === 'classes'
                ? 'bg-[#0B5D56] text-white'
                : 'border border-[#DFE6E3] bg-white text-[#5A6B68] hover:text-[#172422]'
            }`}
          >
            <Layers className="h-4 w-4" aria-hidden="true" />
            Lớp học phần ({classes.length})
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'curriculum'}
            onClick={() => setActiveTab('curriculum')}
            className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
              activeTab === 'curriculum'
                ? 'bg-[#0B5D56] text-white'
                : 'border border-[#DFE6E3] bg-white text-[#5A6B68] hover:text-[#172422]'
            }`}
          >
            <BookOpen className="h-4 w-4" aria-hidden="true" />
            Học phần & Chủ đề ({courses.length})
          </button>
          {isOwner ? (
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === 'teachers'}
              onClick={() => setActiveTab('teachers')}
              className={`inline-flex min-h-[42px] items-center gap-2 rounded-lg px-4 py-2 text-sm font-medium transition-colors ${
                activeTab === 'teachers'
                  ? 'bg-[#0B5D56] text-white'
                  : 'border border-[#DFE6E3] bg-white text-[#5A6B68] hover:text-[#172422]'
              }`}
            >
              <Users className="h-4 w-4" aria-hidden="true" />
              Giảng viên (Owner)
            </button>
          ) : null}
        </div>

        {notice ? (
          <div
            className="flex items-center gap-2 rounded-lg border border-[#C6E4DC] bg-[#EBF5F3] px-4 py-3 text-sm text-[#0B5D56]"
            role="status"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{notice}</span>
          </div>
        ) : null}

        {error ? (
          <div
            className="flex items-start gap-2 rounded-lg border border-[#F5C6C6] bg-[#FEF2F2] px-4 py-3 text-sm text-[#991B1B]"
            role="alert"
          >
            <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <span>{error}</span>
          </div>
        ) : null}

        {loading ? (
          <LoadingState label="Đang tải cấu hình lớp học và học phần..." />
        ) : activeTab === 'classes' ? (
          <section className="rounded-xl border border-[#DFE6E3] bg-white p-5 sm:p-6">
            <h2 className="text-base font-semibold text-[#172422]">
              Danh sách lớp học phần
            </h2>
            {classes.length === 0 ? (
              <p className="mt-4 text-sm text-[#5A6B68]">
                Chưa có lớp học phần nào. Nhấn "Tạo lớp học phần" để khởi tạo.
              </p>
            ) : (
              <div className="mt-4 divide-y divide-[#EBF0EE]">
                {classes.map((cls) => (
                  <div
                    key={cls.id}
                    className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="rounded-md bg-[#EBF5F3] px-2 py-0.5 font-mono text-xs font-semibold text-[#0B5D56]">
                          {cls.code}
                        </span>
                        <h3 className="text-sm font-semibold text-[#172422]">
                          {cls.name}
                        </h3>
                        <span className="text-xs text-[#5A6B68] tabular-nums">
                          · Năm học {cls.academicYear}
                        </span>
                      </div>
                      {cls.description ? (
                        <p className="mt-1 text-xs text-[#5A6B68]">
                          {cls.description}
                        </p>
                      ) : null}
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEditClass(cls)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#DFE6E3] bg-white px-3 py-1.5 text-xs font-medium text-[#172422] hover:bg-[#F6F8F7]"
                      >
                        <Edit3 className="h-3.5 w-3.5" aria-hidden="true" />
                        Sửa
                      </button>
                      <button
                        type="button"
                        onClick={() => setArchiveTarget(cls)}
                        className="inline-flex min-h-[38px] items-center gap-1.5 rounded-lg border border-[#F5C6C6] bg-white px-3 py-1.5 text-xs font-medium text-[#B91C1C] hover:bg-[#FEF2F2]"
                      >
                        <Archive className="h-3.5 w-3.5" aria-hidden="true" />
                        Lưu trữ
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        ) : activeTab === 'teachers' && isOwner ? (
          <div className="grid gap-6 lg:grid-cols-12">
            <section className="rounded-xl border border-[#DFE6E3] bg-white p-5 sm:p-6 lg:col-span-5">
              <h2 className="text-base font-semibold text-[#172422]">
                Phân quyền Giảng viên (Owner)
              </h2>
              <p className="mt-1 text-xs text-[#5A6B68]">
                Cấp quyền giảng viên theo email và chọn các lớp được phép quản
                lý Accept List / Yêu cầu truy cập.
              </p>
              <form
                onSubmit={(e) => void handleAssignTeacher(e)}
                className="mt-4 space-y-4"
              >
                <div>
                  <label
                    htmlFor="teacher-email"
                    className="block text-xs font-medium text-[#172422]"
                  >
                    Email Google của giảng viên *
                  </label>
                  <input
                    id="teacher-email"
                    type="email"
                    required
                    value={teacherEmail}
                    onChange={(e) => setTeacherEmail(e.target.value)}
                    placeholder="gv.nguyen@campus.edu.vn"
                    className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="teacher-name"
                    className="block text-xs font-medium text-[#172422]"
                  >
                    Họ và tên hiển thị
                  </label>
                  <input
                    id="teacher-name"
                    type="text"
                    value={teacherName}
                    onChange={(e) => setTeacherName(e.target.value)}
                    placeholder="TS. Nguyễn Văn A"
                    className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                  />
                </div>
                <div>
                  <label
                    htmlFor="teacher-role"
                    className="block text-xs font-medium text-[#172422]"
                  >
                    Vai trò hệ thống
                  </label>
                  <select
                    id="teacher-role"
                    value={teacherRole}
                    onChange={(e) =>
                      setTeacherRole(
                        e.target.value === 'student' ? 'student' : 'teacher'
                      )
                    }
                    className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                  >
                    <option value="teacher">Giảng viên (Teacher)</option>
                    <option value="student">Thu hồi về Sinh viên (Student)</option>
                  </select>
                </div>

                {teacherRole === 'teacher' ? (
                  <div>
                    <p className="text-xs font-medium text-[#172422]">
                      Phân công lớp phụ trách
                    </p>
                    <div className="mt-2 max-h-40 space-y-1.5 overflow-y-auto rounded-lg border border-[#DFE6E3] p-2.5">
                      {classes.map((cls) => (
                        <label
                          key={cls.id}
                          className="flex cursor-pointer items-center gap-2 text-xs text-[#172422]"
                        >
                          <input
                            type="checkbox"
                            checked={teacherClassIds.includes(cls.id)}
                            onChange={() =>
                              toggleSelection(
                                teacherClassIds,
                                cls.id,
                                setTeacherClassIds
                              )
                            }
                            className="h-4 w-4 rounded border-[#DFE6E3] text-[#0B5D56]"
                          />
                          <span className="font-mono font-semibold text-[#0B5D56]">
                            {cls.code}
                          </span>
                          <span className="truncate">{cls.name}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                ) : null}

                <button
                  type="submit"
                  disabled={assigningTeacher}
                  className="inline-flex min-h-[44px] w-full items-center justify-center rounded-lg bg-[#0B5D56] px-4 py-2 text-sm font-medium text-white hover:bg-[#084741] disabled:opacity-60"
                >
                  {assigningTeacher
                    ? 'Đang cập nhật quyền...'
                    : 'Lưu phân quyền'}
                </button>
              </form>
            </section>

            <section className="rounded-xl border border-[#DFE6E3] bg-white p-5 sm:p-6 lg:col-span-7">
              <h2 className="text-base font-semibold text-[#172422]">
                Tài khoản Giảng viên & Owner
              </h2>
              <div className="mt-4 divide-y divide-[#EBF0EE]">
                {teachers.map((t) => (
                  <div key={t.id} className="py-3.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div>
                        <p className="text-sm font-semibold text-[#172422]">
                          {t.displayName}
                        </p>
                        <p className="font-mono text-xs text-[#5A6B68]">
                          {t.email}
                        </p>
                      </div>
                      <span className="rounded-full bg-[#EBF5F3] px-2.5 py-0.5 text-xs font-medium text-[#0B5D56]">
                        {t.role === 'owner' ? 'Owner' : 'Giảng viên'}
                      </span>
                    </div>
                    <p className="mt-1.5 text-xs text-[#5A6B68]">
                      Lớp phụ trách:{' '}
                      {t.assignedClassIds.length > 0
                        ? t.assignedClassIds
                            .map(
                              (id) =>
                                classes.find((c) => c.id === id)?.code ?? id
                            )
                            .join(', ')
                        : 'Chưa gán lớp riêng'}
                    </p>
                  </div>
                ))}
              </div>
            </section>
          </div>
        ) : (
          <div className="space-y-6">
            {/* 1. Create Course + Course Class Mappings */}
            <div className="grid gap-6 lg:grid-cols-2">
              <section className="rounded-xl border border-[#DFE6E3] bg-white p-5 sm:p-6">
                <h2 className="text-base font-semibold text-[#172422]">
                  Tạo học phần mới
                </h2>
                <form
                  onSubmit={(e) => void handleCreateCourse(e)}
                  className="mt-4 space-y-3.5"
                >
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <label className="block text-xs font-medium text-[#172422]">
                        Mã học phần *
                      </label>
                      <input
                        type="text"
                        required
                        value={courseCode}
                        onChange={(e) => setCourseCode(e.target.value)}
                        placeholder="SLH-2026"
                        className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] px-3 py-2 font-mono text-sm uppercase focus:border-[#0B5D56] focus:outline-none"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-[#172422]">
                        Giảng viên phụ trách
                      </label>
                      <input
                        type="text"
                        value={courseInstructor}
                        onChange={(e) => setCourseInstructor(e.target.value)}
                        placeholder={user?.displayName ?? 'TS. Nguyễn Văn A'}
                        className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                      />
                    </div>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#172422]">
                      Tên học phần *
                    </label>
                    <input
                      type="text"
                      required
                      value={courseTitle}
                      onChange={(e) => setCourseTitle(e.target.value)}
                      placeholder="Sinh lý học Y khoa"
                      className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-[#172422]">
                      Mô tả ngắn
                    </label>
                    <input
                      type="text"
                      value={courseDesc}
                      onChange={(e) => setCourseDesc(e.target.value)}
                      placeholder="Nội dung cốt lõi dành cho sinh viên Y khoa"
                      className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                    />
                  </div>
                  <div>
                    <p className="text-xs font-medium text-[#172422]">
                      Lớp được phép truy cập học phần
                    </p>
                    <div className="mt-1.5 flex flex-wrap gap-3 rounded-lg border border-[#DFE6E3] p-2.5">
                      {classes.map((cls) => (
                        <label
                          key={cls.id}
                          className="flex cursor-pointer items-center gap-1.5 text-xs"
                        >
                          <input
                            type="checkbox"
                            checked={courseClassIds.includes(cls.id)}
                            onChange={() =>
                              toggleSelection(
                                courseClassIds,
                                cls.id,
                                setCourseClassIds
                              )
                            }
                            className="h-4 w-4 rounded border-[#DFE6E3] text-[#0B5D56]"
                          />
                          <span className="font-mono">{cls.code}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={creatingCourse}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-lg bg-[#0B5D56] px-4 py-2 text-sm font-medium text-white hover:bg-[#084741] disabled:opacity-60"
                  >
                    <FolderPlus className="h-4 w-4" aria-hidden="true" />
                    {creatingCourse ? 'Đang tạo...' : 'Tạo học phần'}
                  </button>
                </form>
              </section>

              <section className="rounded-xl border border-[#DFE6E3] bg-white p-5 sm:p-6">
                <h2 className="text-base font-semibold text-[#172422]">
                  Phân quyền lớp cho học phần hiện có
                </h2>
                <form
                  onSubmit={(e) => void handleSaveCourseClasses(e)}
                  className="mt-4 space-y-4"
                >
                  <div>
                    <label className="block text-xs font-medium text-[#172422]">
                      Chọn học phần
                    </label>
                    <select
                      value={mappingCourseId}
                      onChange={(e) => setMappingCourseId(e.target.value)}
                      className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                    >
                      {courses.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.code} — {c.title}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <p className="text-xs font-medium text-[#172422]">
                      Các lớp được phép học
                    </p>
                    <div className="mt-2 space-y-2 rounded-lg border border-[#DFE6E3] p-3">
                      {classes.map((cls) => (
                        <label
                          key={cls.id}
                          className="flex cursor-pointer items-center gap-2 text-xs text-[#172422]"
                        >
                          <input
                            type="checkbox"
                            checked={mappingClassIds.includes(cls.id)}
                            onChange={() =>
                              toggleSelection(
                                mappingClassIds,
                                cls.id,
                                setMappingClassIds
                              )
                            }
                            className="h-4 w-4 rounded border-[#DFE6E3] text-[#0B5D56]"
                          />
                          <span className="font-mono font-semibold text-[#0B5D56]">
                            {cls.code}
                          </span>
                          <span>{cls.name}</span>
                        </label>
                      ))}
                    </div>
                  </div>
                  <button
                    type="submit"
                    disabled={savingMappings || !mappingCourseId}
                    className="inline-flex min-h-[42px] items-center rounded-lg border border-[#0B5D56] bg-white px-4 py-2 text-sm font-medium text-[#0B5D56] hover:bg-[#EBF5F3] disabled:opacity-50"
                  >
                    {savingMappings ? 'Đang lưu...' : 'Cập nhật phân quyền lớp'}
                  </button>
                </form>
              </section>
            </div>

            {/* 2. Hierarchy Builder: Chapter -> Lesson -> Topic */}
            <section className="rounded-xl border border-[#DFE6E3] bg-white p-5 sm:p-6">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h2 className="text-base font-semibold text-[#172422]">
                    Xây dựng cây nội dung: Chương — Bài học — Chủ đề
                  </h2>
                  <p className="mt-0.5 text-xs text-[#5A6B68]">
                    Chọn học phần bên dưới để thêm Chương, Bài học và Chủ đề
                    trắc nghiệm mới.
                  </p>
                </div>
                <select
                  value={selectedCourseId}
                  onChange={(e) => setSelectedCourseId(e.target.value)}
                  className="min-h-[42px] rounded-lg border border-[#DFE6E3] bg-white px-3 py-2 text-sm font-medium focus:border-[#0B5D56] focus:outline-none"
                >
                  {courses.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.code} — {c.title}
                    </option>
                  ))}
                </select>
              </div>

              <div className="mt-5 grid gap-5 lg:grid-cols-3">
                {/* Chapter Form */}
                <form
                  onSubmit={(e) => void handleCreateChapter(e)}
                  className="space-y-3 rounded-lg border border-[#DFE6E3] bg-[#F6F8F7] p-4"
                >
                  <h3 className="text-sm font-semibold text-[#172422]">
                    1. Thêm Chương học
                  </h3>
                  <input
                    type="text"
                    required
                    value={chapterTitle}
                    onChange={(e) => setChapterTitle(e.target.value)}
                    placeholder="Ví dụ: Chương 1: Sinh lý Hô hấp"
                    className="min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={savingCurriculum || !selectedCourseId}
                    className="inline-flex min-h-[40px] w-full items-center justify-center rounded-lg bg-[#0B5D56] px-3 py-2 text-xs font-medium text-white hover:bg-[#084741] disabled:opacity-50"
                  >
                    Thêm Chương
                  </button>
                </form>

                {/* Lesson Form */}
                <form
                  onSubmit={(e) => void handleCreateLesson(e)}
                  className="space-y-3 rounded-lg border border-[#DFE6E3] bg-[#F6F8F7] p-4"
                >
                  <h3 className="text-sm font-semibold text-[#172422]">
                    2. Thêm Bài học
                  </h3>
                  <select
                    value={selectedChapterId}
                    onChange={(e) => setSelectedChapterId(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-2 text-xs focus:border-[#0B5D56] focus:outline-none"
                  >
                    {availableChapters.length === 0 ? (
                      <option value="">(Chưa có chương nào)</option>
                    ) : (
                      availableChapters.map((ch) => (
                        <option key={ch.id} value={ch.id}>
                          {ch.title}
                        </option>
                      ))
                    )}
                  </select>
                  <input
                    type="text"
                    required
                    value={lessonTitle}
                    onChange={(e) => setLessonTitle(e.target.value)}
                    placeholder="Tên bài học..."
                    className="min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                  />
                  <input
                    type="text"
                    value={lessonSummary}
                    onChange={(e) => setLessonSummary(e.target.value)}
                    placeholder="Tóm tắt ngắn (tùy chọn)"
                    className="min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-2 text-xs focus:border-[#0B5D56] focus:outline-none"
                  />
                  <button
                    type="submit"
                    disabled={savingCurriculum || !selectedChapterId}
                    className="inline-flex min-h-[40px] w-full items-center justify-center rounded-lg bg-[#0B5D56] px-3 py-2 text-xs font-medium text-white hover:bg-[#084741] disabled:opacity-50"
                  >
                    Thêm Bài học
                  </button>
                </form>

                {/* Topic Form */}
                <form
                  onSubmit={(e) => void handleCreateTopic(e)}
                  className="space-y-3 rounded-lg border border-[#DFE6E3] bg-[#F6F8F7] p-4"
                >
                  <h3 className="text-sm font-semibold text-[#172422]">
                    3. Thêm Chủ đề Trắc nghiệm
                  </h3>
                  <select
                    value={selectedLessonId}
                    onChange={(e) => setSelectedLessonId(e.target.value)}
                    className="min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-2 text-xs focus:border-[#0B5D56] focus:outline-none"
                  >
                    {availableLessons.length === 0 ? (
                      <option value="">(Chưa có bài học nào)</option>
                    ) : (
                      availableLessons.map((les) => (
                        <option key={les.id} value={les.id}>
                          {les.title}
                        </option>
                      ))
                    )}
                  </select>
                  <input
                    type="text"
                    required
                    value={topicTitle}
                    onChange={(e) => setTopicTitle(e.target.value)}
                    placeholder="Tên chủ đề..."
                    className="min-h-[40px] w-full rounded-lg border border-[#DFE6E3] bg-white px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                  />
                  <div className="flex gap-2">
                    <input
                      type="text"
                      value={topicDesc}
                      onChange={(e) => setTopicDesc(e.target.value)}
                      placeholder="Mô tả..."
                      className="min-h-[40px] flex-1 rounded-lg border border-[#DFE6E3] bg-white px-3 py-2 text-xs focus:border-[#0B5D56] focus:outline-none"
                    />
                    <input
                      type="number"
                      min={1}
                      max={180}
                      value={topicMinutes}
                      onChange={(e) => setTopicMinutes(Number(e.target.value))}
                      title="Thời gian ước tính (phút)"
                      className="min-h-[40px] w-20 rounded-lg border border-[#DFE6E3] bg-white px-2 py-2 text-xs font-mono focus:border-[#0B5D56] focus:outline-none"
                    />
                  </div>
                  <button
                    type="submit"
                    disabled={savingCurriculum || !selectedLessonId}
                    className="inline-flex min-h-[40px] w-full items-center justify-center rounded-lg bg-[#0B5D56] px-3 py-2 text-xs font-medium text-white hover:bg-[#084741] disabled:opacity-50"
                  >
                    Thêm Chủ đề
                  </button>
                </form>
              </div>
            </section>
          </div>
        )}
      </div>

      {/* Create / Edit Class Modal */}
      {classModalOpen ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md rounded-xl border border-[#DFE6E3] bg-white p-6">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-semibold text-[#172422]">
                {editingClass ? 'Chỉnh sửa lớp học phần' : 'Tạo lớp học phần mới'}
              </h2>
              <button
                type="button"
                onClick={() => setClassModalOpen(false)}
                className="rounded-lg p-1.5 text-[#5A6B68] hover:bg-[#F6F8F7]"
                aria-label="Đóng"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form
              onSubmit={(e) => void handleSaveClass(e)}
              className="mt-4 space-y-4"
            >
              <div>
                <label className="block text-xs font-medium text-[#172422]">
                  Mã lớp *
                </label>
                <input
                  type="text"
                  required
                  value={clsCode}
                  onChange={(e) => setClsCode(e.target.value)}
                  placeholder="YK26A"
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] px-3 py-2 font-mono text-sm uppercase focus:border-[#0B5D56] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172422]">
                  Tên lớp học phần *
                </label>
                <input
                  type="text"
                  required
                  value={clsName}
                  onChange={(e) => setClsName(e.target.value)}
                  placeholder="Y khoa K26 - Nhóm A"
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172422]">
                  Năm học *
                </label>
                <input
                  type="text"
                  required
                  value={clsYear}
                  onChange={(e) => setClsYear(e.target.value)}
                  placeholder="2026-2027"
                  className="mt-1 min-h-[42px] w-full rounded-lg border border-[#DFE6E3] px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[#172422]">
                  Mô tả
                </label>
                <textarea
                  rows={2}
                  value={clsDesc}
                  onChange={(e) => setClsDesc(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-[#DFE6E3] px-3 py-2 text-sm focus:border-[#0B5D56] focus:outline-none"
                />
              </div>
              {clsFormError ? (
                <ErrorState message={clsFormError} />
              ) : null}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setClassModalOpen(false)}
                  className="inline-flex min-h-[42px] items-center rounded-lg border border-[#DFE6E3] px-4 py-2 text-sm font-medium text-[#172422] hover:bg-[#F6F8F7]"
                >
                  Hủy
                </button>
                <button
                  type="submit"
                  disabled={clsSaving}
                  className="inline-flex min-h-[42px] items-center rounded-lg bg-[#0B5D56] px-4 py-2 text-sm font-medium text-white hover:bg-[#084741] disabled:opacity-60"
                >
                  {clsSaving ? 'Đang lưu...' : 'Lưu lớp học'}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}

      <ConfirmDialog
        open={archiveTarget !== null}
        title="Xác nhận lưu trữ lớp học?"
        description={
          archiveTarget
            ? `Lớp "${archiveTarget.code} — ${archiveTarget.name}" sẽ ngừng hiển thị với sinh viên mới.`
            : ''
        }
        confirmLabel="Lưu trữ lớp"
        tone="danger"
        busy={archiving}
        onConfirm={() => void handleConfirmArchiveClass()}
        onCancel={() => setArchiveTarget(null)}
      />
    </AppShell>
  );
}
