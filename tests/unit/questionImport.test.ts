import assert from 'node:assert/strict';
import test from 'node:test';
import { parseCsvMatrix } from '../../worker/utils/csvParser';
import {
  validateAndBuildQuestionImportPreview,
  type TopicLookupInfo,
} from '../../worker/services/questionImportService';

test('parseCsvMatrix handles UTF-8 BOM, CRLF, quoted commas, and escaped quotes', () => {
  const raw =
    '\uFEFFexternal_code,topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation\r\n' +
    'Q1,top-1,easy,"Câu hỏi có ""ngoặc kép"", và dấu phẩy","A, 1","B, 2","C, 3","D, 4",A,"Giải thích chuẩn"\r\n';

  const matrix = parseCsvMatrix(raw);
  assert.equal(matrix.length, 2);
  assert.equal(matrix[1][3], 'Câu hỏi có "ngoặc kép", và dấu phẩy');
  assert.equal(matrix[1][4], 'A, 1');
  assert.equal(matrix[1][8], 'A');
});

test('validateAndBuildQuestionImportPreview separates valid and invalid rows and detects duplicate external_code', () => {
  const topicsById = new Map<string, TopicLookupInfo>([
    ['top-1', { id: 'top-1', title: 'Topic 1' }],
  ]);
  const existingCodes = new Set<string>(['EXISTING-01']);

  const jsonPayload = JSON.stringify([
    {
      externalCode: 'NEW-01',
      topicId: 'top-1',
      difficulty: 'easy',
      stem: 'Câu hỏi hợp lệ số 1?',
      options: [
        { id: 'A', text: 'Đáp án A' },
        { id: 'B', text: 'Đáp án B' },
        { id: 'C', text: 'Đáp án C' },
        { id: 'D', text: 'Đáp án D' },
      ],
      correctOptionId: 'A',
      explanation: 'Giải thích 1',
    },
    {
      externalCode: 'EXISTING-01',
      topicId: 'top-missing',
      difficulty: 'invalid',
      stem: 'X',
      options: [{ id: 'A', text: 'Only 1' }],
      correctOptionId: 'Z',
      explanation: '',
    },
  ]);

  const preview = validateAndBuildQuestionImportPreview({
    format: 'json',
    content: jsonPayload,
    topicsById,
    existingExternalCodes: existingCodes,
  });

  assert.equal(preview.format, 'json');
  assert.equal(preview.totalRows, 2);
  assert.equal(preview.validCount, 1);
  assert.equal(preview.invalidCount, 1);
  assert.equal(preview.rows[0].isValid, true);
  assert.equal(preview.rows[1].isValid, false);
  assert.ok(preview.rows[1].errors.length >= 3);
});
