import type {
  Difficulty,
  QuestionOption,
  QuestionStatus,
} from '../../src/types/domain';
import { ApiHttpError } from '../api/httpError';
import {
  normalizeEscapedNewlines,
  parseCsvMatrix,
  parseSemicolonTags,
} from '../utils/csvParser';

export interface TopicLookupInfo {
  id: string;
  title?: string;
}

export interface NormalizedImportQuestion {
  topicId: string;
  difficulty: Difficulty;
  stem: string;
  options: QuestionOption[];
  correctOptionId: string;
  explanation: string;
  status: QuestionStatus;
  externalCode?: string;
  tags?: string[];
}

export interface QuestionImportRowPreview {
  rowNumber: number;
  externalCode?: string;
  topicId?: string;
  difficulty?: string;
  stemPreview: string;
  tags?: string[];
  isValid: boolean;
  errors: string[];
  normalized?: NormalizedImportQuestion;
}

export interface QuestionImportValidationResult {
  format: 'csv' | 'json';
  totalRows: number;
  validCount: number;
  invalidCount: number;
  rows: QuestionImportRowPreview[];
}

function normalizeStatus(raw: unknown): QuestionStatus {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (val === 'draft' || val === 'archived' || val === 'published') {
    return val;
  }
  return 'published';
}

function normalizeDifficulty(raw: unknown): Difficulty | null {
  const val = typeof raw === 'string' ? raw.trim().toLowerCase() : '';
  if (val === 'easy' || val === 'medium' || val === 'hard') {
    return val;
  }
  return null;
}

function resolveImportTopicId(params: {
  explicitTopicId: string;
  topicCode: string;
  defaultTopicId?: string;
  topicsById: Map<string, TopicLookupInfo>;
}): string {
  if (params.explicitTopicId) {
    return params.explicitTopicId;
  }
  if (params.topicCode) {
    if (params.topicsById.has(params.topicCode)) {
      return params.topicCode;
    }
    if (params.defaultTopicId?.trim()) {
      return params.defaultTopicId.trim();
    }
    return params.topicCode;
  }
  return (params.defaultTopicId ?? '').trim();
}

function validateImportRecord(params: {
  rowNumber: number;
  topicId: string;
  rawDifficulty: string;
  stem: string;
  options: QuestionOption[];
  correctOptionId: string;
  explanation: string;
  status: QuestionStatus;
  externalCode?: string;
  tags?: string[];
  topicsById: Map<string, TopicLookupInfo>;
  existingExternalCodes: Set<string>;
  seenExternalCodesInBatch: Set<string>;
}): QuestionImportRowPreview {
  const errors: string[] = [];

  if (!params.topicId) {
    errors.push('Thiếu topic_id.');
  } else if (!params.topicsById.has(params.topicId)) {
    errors.push(`Không tìm thấy chủ đề "${params.topicId}".`);
  }

  const difficulty = normalizeDifficulty(params.rawDifficulty);
  if (!difficulty) {
    errors.push('Độ khó phải là easy, medium hoặc hard.');
  }

  if (!params.stem || params.stem.length < 3 || params.stem.length > 4000) {
    errors.push('Nội dung câu hỏi (stem) phải từ 3 đến 4000 ký tự.');
  }

  const allowedSbaIds = new Set(['A', 'B', 'C', 'D']);
  const seenOptionIds = new Set<string>();
  for (const opt of params.options) {
    const oid = opt.id.trim().toUpperCase();
    if (allowedSbaIds.has(oid) && !seenOptionIds.has(oid)) {
      seenOptionIds.add(oid);
    }
  }

  if (params.options.length !== 4 || seenOptionIds.size !== 4) {
    errors.push('Mỗi câu hỏi phải có đúng 4 phương án A, B, C, D không trùng lặp.');
  } else if (params.options.some((opt) => !opt.text || opt.text.length > 1000)) {
    errors.push('Tất cả 4 phương án A, B, C, D phải có nội dung (tối đa 1000 ký tự).');
  }

  const normalizedCorrect = params.correctOptionId.trim().toUpperCase();
  if (!normalizedCorrect || !seenOptionIds.has(normalizedCorrect)) {
    errors.push('correct_option_id phải khớp với một phương án (A, B, C hoặc D).');
  }

  if (!params.explanation || params.explanation.length > 4000) {
    errors.push('Giải thích đáp án (explanation) không được để trống và tối đa 4000 ký tự.');
  }

  if (params.externalCode) {
    if (params.externalCode.length > 80) {
      errors.push('Mã external_code không được vượt quá 80 ký tự.');
    } else if (params.existingExternalCodes.has(params.externalCode)) {
      errors.push(`Mã external_code "${params.externalCode}" đã tồn tại trong ngân hàng câu hỏi.`);
    } else if (params.seenExternalCodesInBatch.has(params.externalCode)) {
      errors.push(`Mã external_code "${params.externalCode}" bị trùng trong tệp nhập.`);
    }
  }

  const isValid = errors.length === 0;
  if (isValid && params.externalCode) {
    params.seenExternalCodesInBatch.add(params.externalCode);
  }

  const cleanTags = params.tags && params.tags.length > 0 ? params.tags : undefined;

  return {
    rowNumber: params.rowNumber,
    ...(params.externalCode ? { externalCode: params.externalCode } : {}),
    ...(params.topicId ? { topicId: params.topicId } : {}),
    ...(params.rawDifficulty ? { difficulty: params.rawDifficulty } : {}),
    stemPreview: params.stem.replace(/\s+/g, ' ').trim().slice(0, 100),
    ...(cleanTags ? { tags: cleanTags } : {}),
    isValid,
    errors,
    ...(isValid && difficulty
      ? {
          normalized: {
            topicId: params.topicId,
            difficulty,
            stem: params.stem,
            options: params.options.map((opt) => ({
              id: opt.id.toUpperCase(),
              text: opt.text,
            })),
            correctOptionId: normalizedCorrect,
            explanation: params.explanation,
            status: params.status,
            ...(params.externalCode ? { externalCode: params.externalCode } : {}),
            ...(cleanTags ? { tags: cleanTags } : {}),
          },
        }
      : {}),
  };
}

export function validateAndBuildQuestionImportPreview(params: {
  format: 'csv' | 'json';
  content: string;
  defaultTopicId?: string;
  topicsById: Map<string, TopicLookupInfo>;
  existingExternalCodes: Set<string>;
}): QuestionImportValidationResult {
  const trimmedContent = (params.content ?? '').trim();
  if (!trimmedContent) {
    throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Nội dung tệp nhập câu hỏi đang bị trống.');
  }

  const seenExternalCodesInBatch = new Set<string>();
  const rows: QuestionImportRowPreview[] = [];

  if (params.format === 'csv') {
    let matrix: string[][];
    try {
      matrix = parseCsvMatrix(trimmedContent);
    } catch (err) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        err instanceof Error ? err.message : 'Định dạng CSV không hợp lệ.',
      );
    }

    if (matrix.length < 2) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        'Tệp CSV cần ít nhất 1 dòng tiêu đề và 1 dòng dữ liệu câu hỏi.',
      );
    }

    const headers = matrix[0].map((h) => h.replace(/^\uFEFF/, '').trim().toLowerCase());
    for (let i = 1; i < matrix.length; i += 1) {
      const cells = matrix[i];
      const record: Record<string, string> = {};
      headers.forEach((header, idx) => {
        record[header] = (cells[idx] ?? '').trim();
      });

      const explicitTopicId = (record.topic_id || record.topicid || '').trim();
      const topicCode = (record.topic || '').trim();
      const topicId = resolveImportTopicId({
        explicitTopicId,
        topicCode,
        defaultTopicId: params.defaultTopicId,
        topicsById: params.topicsById,
      });
      const rawDifficulty = (record.difficulty || '').trim().toLowerCase();
      const stem = normalizeEscapedNewlines(
        record.stem || record.question_text || record.questiontext || '',
      ).trim();
      const options: QuestionOption[] = [
        { id: 'A', text: normalizeEscapedNewlines(record.option_a || record.optiona || '').trim() },
        { id: 'B', text: normalizeEscapedNewlines(record.option_b || record.optionb || '').trim() },
        { id: 'C', text: normalizeEscapedNewlines(record.option_c || record.optionc || '').trim() },
        { id: 'D', text: normalizeEscapedNewlines(record.option_d || record.optiond || '').trim() },
      ].filter((opt) => opt.text.length > 0);
      const correctOptionId = (
        record.correct_option_id ||
        record.correct_option ||
        record.correctoptionid ||
        record.correctoption ||
        ''
      )
        .trim()
        .toUpperCase();
      const explanation = normalizeEscapedNewlines(record.explanation || '').trim();
      const status = normalizeStatus(record.status);
      const externalCode = (record.external_code || record.externalcode || '').trim() || undefined;
      const tags = parseSemicolonTags(record.tags);

      rows.push(
        validateImportRecord({
          rowNumber: i,
          topicId,
          rawDifficulty,
          stem,
          options,
          correctOptionId,
          explanation,
          status,
          externalCode,
          tags,
          topicsById: params.topicsById,
          existingExternalCodes: params.existingExternalCodes,
          seenExternalCodesInBatch,
        }),
      );
    }
  } else {
    let parsed: unknown;
    try {
      parsed = JSON.parse(trimmedContent.replace(/^\uFEFF/, ''));
    } catch {
      throw new ApiHttpError(400, 'VALIDATION_ERROR', 'Nội dung JSON không đúng cú pháp.');
    }

    const items = Array.isArray(parsed)
      ? parsed
      : parsed &&
          typeof parsed === 'object' &&
          Array.isArray((parsed as { questions?: unknown[] }).questions)
        ? (parsed as { questions: unknown[] }).questions
        : null;

    if (!items || items.length === 0) {
      throw new ApiHttpError(
        400,
        'VALIDATION_ERROR',
        'Dữ liệu JSON phải là một mảng câu hỏi hoặc đối tượng { "questions": [...] } khác rỗng.',
      );
    }

    items.forEach((raw, idx) => {
      const rec = (raw ?? {}) as Record<string, unknown>;
      const explicitTopicId = String(rec.topicId ?? rec.topic_id ?? '').trim();
      const topicCode = String(rec.topic ?? '').trim();
      const topicId = resolveImportTopicId({
        explicitTopicId,
        topicCode,
        defaultTopicId: params.defaultTopicId,
        topicsById: params.topicsById,
      });
      const rawDifficulty = String(rec.difficulty ?? '').trim().toLowerCase();
      const stem = normalizeEscapedNewlines(
        String(rec.stem ?? rec.question_text ?? rec.questionText ?? ''),
      ).trim();

      let options: QuestionOption[] = [];
      if (Array.isArray(rec.options)) {
        options = rec.options
          .map((opt, optIdx) => {
            const obj = (opt ?? {}) as Record<string, unknown>;
            const fallbackId = ['A', 'B', 'C', 'D'][optIdx] ?? `O${optIdx + 1}`;
            return {
              id: String(obj.id ?? fallbackId).trim().toUpperCase(),
              text: normalizeEscapedNewlines(String(obj.text ?? '')).trim(),
            };
          })
          .filter((opt) => opt.id.length > 0);
      } else {
        options = [
          { id: 'A', text: normalizeEscapedNewlines(String(rec.option_a ?? rec.optionA ?? '')).trim() },
          { id: 'B', text: normalizeEscapedNewlines(String(rec.option_b ?? rec.optionB ?? '')).trim() },
          { id: 'C', text: normalizeEscapedNewlines(String(rec.option_c ?? rec.optionC ?? '')).trim() },
          { id: 'D', text: normalizeEscapedNewlines(String(rec.option_d ?? rec.optionD ?? '')).trim() },
        ].filter((opt) => opt.text.length > 0);
      }

      const correctOptionId = String(
        rec.correctOptionId ??
          rec.correct_option_id ??
          rec.correct_option ??
          rec.correctOption ??
          '',
      )
        .trim()
        .toUpperCase();
      const explanation = normalizeEscapedNewlines(String(rec.explanation ?? '')).trim();
      const status = normalizeStatus(rec.status);
      const rawCode = rec.externalCode ?? rec.external_code;
      const externalCode =
        rawCode !== undefined && rawCode !== null
          ? String(rawCode).trim() || undefined
          : undefined;
      const tags = parseSemicolonTags(rec.tags);

      rows.push(
        validateImportRecord({
          rowNumber: idx + 1,
          topicId,
          rawDifficulty,
          stem,
          options,
          correctOptionId,
          explanation,
          status,
          externalCode,
          tags,
          topicsById: params.topicsById,
          existingExternalCodes: params.existingExternalCodes,
          seenExternalCodesInBatch,
        }),
      );
    });
  }

  const validCount = rows.filter((r) => r.isValid).length;
  return {
    format: params.format,
    totalRows: rows.length,
    validCount,
    invalidCount: rows.length - validCount,
    rows,
  };
}
