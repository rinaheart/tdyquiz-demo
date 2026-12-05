-- ============================================================================
-- TdyQuiz Production MVP — Business & LMS Assessment Schema
-- Migration: 0002_business_schema.sql
-- Scope: 16 Business Tables (20 total with 0001_auth_core.sql) +
--        Indexes, Partial Unique Constraints & Append-Only Result Triggers
-- ============================================================================

PRAGMA foreign_keys = ON;

-- ----------------------------------------------------------------------------
-- Table 3: classes
-- ----------------------------------------------------------------------------
CREATE TABLE classes (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  code TEXT NOT NULL CHECK (length(trim(code)) > 0),
  name TEXT NOT NULL CHECK (length(trim(name)) > 0),
  academic_year TEXT NOT NULL CHECK (length(trim(academic_year)) > 0),
  description TEXT NOT NULL DEFAULT '',
  owner_teacher_id TEXT NULL,
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
  created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
  updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
  CONSTRAINT UQ_classes_code UNIQUE (code),
  CONSTRAINT FK_classes_owner_teacher FOREIGN KEY (owner_teacher_id) REFERENCES app_users(id) ON DELETE SET NULL
);

CREATE INDEX IDX_classes_owner_archived ON classes (owner_teacher_id, is_archived);

-- ----------------------------------------------------------------------------
-- Table 4: email_allowlist
-- ----------------------------------------------------------------------------
CREATE TABLE email_allowlist (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  email TEXT NOT NULL CHECK (length(trim(email)) > 0 AND email = lower(trim(email))),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
  student_code TEXT NULL,
  class_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('pending', 'active', 'blocked')),
  created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
  updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
  approved_at TEXT NULL,
  added_by_user_id TEXT NULL,
  CONSTRAINT UQ_email_allowlist_email_class UNIQUE (email, class_id),
  CONSTRAINT FK_email_allowlist_class FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
  CONSTRAINT FK_email_allowlist_added_by FOREIGN KEY (added_by_user_id) REFERENCES app_users(id) ON DELETE SET NULL
);

CREATE INDEX IDX_email_allowlist_class_status ON email_allowlist (class_id, status);
CREATE INDEX IDX_email_allowlist_email ON email_allowlist (email);

-- ----------------------------------------------------------------------------
-- Table 5: class_memberships
-- ----------------------------------------------------------------------------
CREATE TABLE class_memberships (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  user_id TEXT NOT NULL,
  class_id TEXT NOT NULL,
  membership_role TEXT NOT NULL DEFAULT 'student' CHECK (membership_role IN ('student', 'teacher')),
  membership_status TEXT NOT NULL DEFAULT 'active' CHECK (membership_status IN ('active', 'suspended')),
  source TEXT NOT NULL DEFAULT 'allowlist_auto' CHECK (source IN ('allowlist_auto', 'request_approved', 'teacher_assigned')),
  joined_at TEXT NOT NULL CHECK (length(trim(joined_at)) > 0),
  updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
  approved_by_user_id TEXT NULL,
  CONSTRAINT UQ_class_memberships_user_class UNIQUE (user_id, class_id),
  CONSTRAINT FK_class_memberships_user FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE CASCADE,
  CONSTRAINT FK_class_memberships_class FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE,
  CONSTRAINT FK_class_memberships_approved_by FOREIGN KEY (approved_by_user_id) REFERENCES app_users(id) ON DELETE SET NULL
);

CREATE INDEX IDX_class_memberships_user_status ON class_memberships (user_id, membership_status);
CREATE INDEX IDX_class_memberships_class_status ON class_memberships (class_id, membership_status);

-- ----------------------------------------------------------------------------
-- Table 6: access_requests
-- ----------------------------------------------------------------------------
CREATE TABLE access_requests (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  user_id TEXT NOT NULL,
  email TEXT NOT NULL CHECK (length(trim(email)) > 0 AND email = lower(trim(email))),
  display_name TEXT NOT NULL CHECK (length(trim(display_name)) > 0),
  student_code TEXT NULL,
  requested_class_id TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  student_note TEXT NULL,
  review_note TEXT NULL,
  reviewed_by_user_id TEXT NULL,
  created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
  reviewed_at TEXT NULL,
  CONSTRAINT FK_access_requests_user FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE CASCADE,
  CONSTRAINT FK_access_requests_class FOREIGN KEY (requested_class_id) REFERENCES classes(id) ON DELETE CASCADE,
  CONSTRAINT FK_access_requests_reviewer FOREIGN KEY (reviewed_by_user_id) REFERENCES app_users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX UQ_access_requests_pending_user_class
  ON access_requests (user_id, requested_class_id)
  WHERE status = 'pending';
CREATE INDEX IDX_access_requests_status_created ON access_requests (status, created_at DESC);

-- ----------------------------------------------------------------------------
-- Table 7: courses
-- ----------------------------------------------------------------------------
CREATE TABLE courses (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  code TEXT NOT NULL CHECK (length(trim(code)) > 0),
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description TEXT NOT NULL DEFAULT '',
  instructor_name TEXT NOT NULL DEFAULT '',
  is_published INTEGER NOT NULL DEFAULT 1 CHECK (is_published IN (0, 1)),
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
  created_by_user_id TEXT NULL,
  created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
  updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
  CONSTRAINT UQ_courses_code UNIQUE (code),
  CONSTRAINT FK_courses_created_by FOREIGN KEY (created_by_user_id) REFERENCES app_users(id) ON DELETE SET NULL
);

-- ----------------------------------------------------------------------------
-- Table 8: course_classes
-- ----------------------------------------------------------------------------
CREATE TABLE course_classes (
  course_id TEXT NOT NULL,
  class_id TEXT NOT NULL,
  created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
  PRIMARY KEY (course_id, class_id),
  CONSTRAINT FK_course_classes_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
  CONSTRAINT FK_course_classes_class FOREIGN KEY (class_id) REFERENCES classes(id) ON DELETE CASCADE
);

CREATE INDEX IDX_course_classes_class ON course_classes (class_id, course_id);

-- ----------------------------------------------------------------------------
-- Table 9: chapters
-- ----------------------------------------------------------------------------
CREATE TABLE chapters (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  course_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  sort_order INTEGER NOT NULL DEFAULT 1 CHECK (sort_order >= 1),
  created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
  updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
  CONSTRAINT FK_chapters_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE
);

CREATE INDEX IDX_chapters_course_order ON chapters (course_id, sort_order ASC);

-- ----------------------------------------------------------------------------
-- Table 10: lessons
-- ----------------------------------------------------------------------------
CREATE TABLE lessons (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  chapter_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  summary TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 1 CHECK (sort_order >= 1),
  created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
  updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
  CONSTRAINT FK_lessons_chapter FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE
);

CREATE INDEX IDX_lessons_chapter_order ON lessons (chapter_id, sort_order ASC);

-- ----------------------------------------------------------------------------
-- Table 11: topics
-- ----------------------------------------------------------------------------
CREATE TABLE topics (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  course_id TEXT NOT NULL,
  chapter_id TEXT NOT NULL,
  lesson_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  description TEXT NOT NULL DEFAULT '',
  estimated_minutes INTEGER NOT NULL DEFAULT 15 CHECK (estimated_minutes >= 1),
  default_question_count INTEGER NOT NULL DEFAULT 10 CHECK (default_question_count >= 1 AND default_question_count <= 50),
  default_easy_ratio INTEGER NOT NULL DEFAULT 30 CHECK (default_easy_ratio >= 0 AND default_easy_ratio <= 100),
  default_medium_ratio INTEGER NOT NULL DEFAULT 50 CHECK (default_medium_ratio >= 0 AND default_medium_ratio <= 100),
  default_hard_ratio INTEGER NOT NULL DEFAULT 20 CHECK (default_hard_ratio >= 0 AND default_hard_ratio <= 100),
  default_pass_threshold_percent INTEGER NOT NULL DEFAULT 80 CHECK (default_pass_threshold_percent >= 1 AND default_pass_threshold_percent <= 100),
  sort_order INTEGER NOT NULL DEFAULT 1 CHECK (sort_order >= 1),
  is_published INTEGER NOT NULL DEFAULT 1 CHECK (is_published IN (0, 1)),
  is_archived INTEGER NOT NULL DEFAULT 0 CHECK (is_archived IN (0, 1)),
  created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
  updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
  CHECK (default_easy_ratio + default_medium_ratio + default_hard_ratio = 100),
  CONSTRAINT FK_topics_course FOREIGN KEY (course_id) REFERENCES courses(id) ON DELETE CASCADE,
  CONSTRAINT FK_topics_chapter FOREIGN KEY (chapter_id) REFERENCES chapters(id) ON DELETE CASCADE,
  CONSTRAINT FK_topics_lesson FOREIGN KEY (lesson_id) REFERENCES lessons(id) ON DELETE CASCADE
);

CREATE INDEX IDX_topics_course_lesson ON topics (course_id, lesson_id, sort_order ASC);

-- ----------------------------------------------------------------------------
-- Table 12: questions
-- ----------------------------------------------------------------------------
CREATE TABLE questions (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  topic_id TEXT NOT NULL,
  difficulty TEXT NOT NULL CHECK (difficulty IN ('easy', 'medium', 'hard')),
  stem TEXT NOT NULL CHECK (length(trim(stem)) > 0),
  correct_option_id TEXT NOT NULL CHECK (length(trim(correct_option_id)) > 0),
  explanation TEXT NOT NULL CHECK (length(trim(explanation)) > 0),
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
  version INTEGER NOT NULL DEFAULT 1 CHECK (version >= 1),
  external_code TEXT NULL,
  created_by_user_id TEXT NULL,
  created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
  updated_at TEXT NOT NULL CHECK (length(trim(updated_at)) > 0),
  CONSTRAINT FK_questions_topic FOREIGN KEY (topic_id) REFERENCES topics(id) ON DELETE CASCADE,
  CONSTRAINT FK_questions_created_by FOREIGN KEY (created_by_user_id) REFERENCES app_users(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX UQ_questions_external_code
  ON questions (external_code)
  WHERE external_code IS NOT NULL AND length(trim(external_code)) > 0;
CREATE INDEX IDX_questions_topic_status_diff ON questions (topic_id, status, difficulty);

-- ----------------------------------------------------------------------------
-- Table 13: question_options
-- ----------------------------------------------------------------------------
CREATE TABLE question_options (
  question_id TEXT NOT NULL,
  option_id TEXT NOT NULL CHECK (length(trim(option_id)) > 0),
  option_text TEXT NOT NULL CHECK (length(trim(option_text)) > 0),
  sort_order INTEGER NOT NULL CHECK (sort_order >= 1),
  PRIMARY KEY (question_id, option_id),
  CONSTRAINT FK_question_options_question FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE CASCADE
);

-- ----------------------------------------------------------------------------
-- Table 14: exam_sessions
-- ----------------------------------------------------------------------------
CREATE TABLE exam_sessions (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  topic_id TEXT NOT NULL,
  title TEXT NOT NULL CHECK (length(trim(title)) > 0),
  access_code TEXT NULL,
  starts_at TEXT NULL,
  ends_at TEXT NULL,
  duration_minutes INTEGER NULL CHECK (duration_minutes IS NULL OR duration_minutes >= 1),
  created_by_user_id TEXT NULL,
  created_at TEXT NOT NULL CHECK (length(trim(created_at)) > 0),
  CONSTRAINT FK_exam_sessions_topic FOREIGN KEY (topic_id) REFERENCES topics(id) ON DELETE CASCADE,
  CONSTRAINT FK_exam_sessions_created_by FOREIGN KEY (created_by_user_id) REFERENCES app_users(id) ON DELETE SET NULL
);

-- ----------------------------------------------------------------------------
-- Table 15: attempts
-- ----------------------------------------------------------------------------
CREATE TABLE attempts (
  id TEXT PRIMARY KEY CHECK (length(trim(id)) > 0),
  user_id TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  exam_session_id TEXT NULL,
  mode TEXT NOT NULL DEFAULT 'practice' CHECK (mode IN ('practice', 'exam')),
  status TEXT NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'submitted')),
  config_json TEXT NOT NULL CHECK (json_valid(config_json) = 1),
  started_at TEXT NOT NULL CHECK (length(trim(started_at)) > 0),
  expires_at TEXT NULL,
  submitted_at TEXT NULL,
  CONSTRAINT FK_attempts_user FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE CASCADE,
  CONSTRAINT FK_attempts_topic FOREIGN KEY (topic_id) REFERENCES topics(id) ON DELETE CASCADE,
  CONSTRAINT FK_attempts_exam_session FOREIGN KEY (exam_session_id) REFERENCES exam_sessions(id) ON DELETE SET NULL
);

CREATE UNIQUE INDEX UQ_attempts_active_practice
  ON attempts (user_id, topic_id)
  WHERE mode = 'practice' AND status = 'in_progress';
CREATE INDEX IDX_attempts_user_started ON attempts (user_id, started_at DESC);

-- ----------------------------------------------------------------------------
-- Table 16: attempt_items
-- Preserves deterministic option ordering & frozen question snapshot per attempt
-- ----------------------------------------------------------------------------
CREATE TABLE attempt_items (
  attempt_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  display_order INTEGER NOT NULL CHECK (display_order >= 1),
  question_version INTEGER NOT NULL DEFAULT 1 CHECK (question_version >= 1),
  option_order_json TEXT NOT NULL CHECK (json_valid(option_order_json) = 1),
  is_flagged INTEGER NOT NULL DEFAULT 0 CHECK (is_flagged IN (0, 1)),
  question_snapshot_json TEXT NOT NULL CHECK (json_valid(question_snapshot_json) = 1),
  PRIMARY KEY (attempt_id, question_id),
  CONSTRAINT FK_attempt_items_attempt FOREIGN KEY (attempt_id) REFERENCES attempts(id) ON DELETE CASCADE,
  CONSTRAINT FK_attempt_items_question FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE RESTRICT
);

CREATE INDEX IDX_attempt_items_order ON attempt_items (attempt_id, display_order ASC);

-- ----------------------------------------------------------------------------
-- Table 17: attempt_responses
-- Monotonic autosave revisions per (attempt_id, question_id)
-- ----------------------------------------------------------------------------
CREATE TABLE attempt_responses (
  attempt_id TEXT NOT NULL,
  question_id TEXT NOT NULL,
  selected_option_id TEXT NULL,
  revision INTEGER NOT NULL CHECK (revision >= 1),
  saved_at TEXT NOT NULL CHECK (length(trim(saved_at)) > 0),
  PRIMARY KEY (attempt_id, question_id),
  CONSTRAINT FK_attempt_responses_attempt FOREIGN KEY (attempt_id) REFERENCES attempts(id) ON DELETE CASCADE,
  CONSTRAINT FK_attempt_responses_question FOREIGN KEY (question_id) REFERENCES questions(id) ON DELETE RESTRICT
);

-- ----------------------------------------------------------------------------
-- Table 18: attempt_results
-- Strictly append-only immutable graded attempt records
-- ----------------------------------------------------------------------------
CREATE TABLE attempt_results (
  attempt_id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  topic_id TEXT NOT NULL,
  total_questions INTEGER NOT NULL CHECK (total_questions >= 0),
  correct_count INTEGER NOT NULL CHECK (correct_count >= 0),
  incorrect_count INTEGER NOT NULL CHECK (incorrect_count >= 0),
  unanswered_count INTEGER NOT NULL CHECK (unanswered_count >= 0),
  score_percent REAL NOT NULL CHECK (score_percent >= 0 AND score_percent <= 100),
  pass_threshold_percent INTEGER NOT NULL CHECK (pass_threshold_percent >= 1 AND pass_threshold_percent <= 100),
  passed INTEGER NOT NULL CHECK (passed IN (0, 1)),
  graded_items_json TEXT NOT NULL CHECK (json_valid(graded_items_json) = 1),
  submitted_at TEXT NOT NULL CHECK (length(trim(submitted_at)) > 0),
  CONSTRAINT FK_attempt_results_attempt FOREIGN KEY (attempt_id) REFERENCES attempts(id) ON DELETE CASCADE,
  CONSTRAINT FK_attempt_results_user FOREIGN KEY (user_id) REFERENCES app_users(id) ON DELETE CASCADE,
  CONSTRAINT FK_attempt_results_topic FOREIGN KEY (topic_id) REFERENCES topics(id) ON DELETE RESTRICT
);

CREATE INDEX IDX_attempt_results_user_submitted ON attempt_results (user_id, submitted_at DESC);
CREATE INDEX IDX_attempt_results_user_topic ON attempt_results (user_id, topic_id);

-- ----------------------------------------------------------------------------
-- Triggers: Strictly Append-Only Attempt Results Protection
-- ----------------------------------------------------------------------------
CREATE TRIGGER trg_attempt_results_no_update
BEFORE UPDATE ON attempt_results
BEGIN
  SELECT RAISE(ABORT, 'attempt_results table is strictly append-only and cannot be updated');
END;

CREATE TRIGGER trg_attempt_results_no_delete
BEFORE DELETE ON attempt_results
BEGIN
  SELECT RAISE(ABORT, 'attempt_results table is strictly append-only and cannot be deleted');
END;
