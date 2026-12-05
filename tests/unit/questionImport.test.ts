import assert from 'node:assert/strict';
import test from 'node:test';
import {
  CLIENT_MAX_IMPORT_ROWS_PER_CHUNK,
  splitImportContentIntoChunks,
} from '../../src/services/production/apiDataService';
import { createServices } from '../../src/services/serviceFactory';
import { createMemoryStorage } from '../../src/utils/persistence';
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

test('CSV import preserves UTF-8 Vietnamese text, BOM on first header (raw or quoted), multiline quoted stem/explanation, and long COURSE-CLO-BLOOM-SEQ external_code', () => {
  const topicsById = new Map<string, TopicLookupInfo>([
    ['top-rmp201', { id: 'top-rmp201', title: 'Nghiên cứu khoa học Y học' }],
  ]);
  const existingCodes = new Set<string>(['RMP201-CLO1-REM-EXISTING-0001']);

  const csvWithBomAndMultiline =
    '\uFEFF"external_code",topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status\r\n' +
    'RMP201-CLO2-APP-001,top-rmp201,medium,"Bệnh nhân nam 54 tuổi, tiền sử tăng huyết áp.\r\nThiết kế nghiên cứu nào phù hợp nhất để đánh giá hiệu quả thuốc mới, có đối chứng?","Nghiên cứu mô tả cắt ngang","Thử nghiệm lâm sàng ngẫu nhiên có đối chứng (RCT)","Nghiên cứu bệnh - chứng","Báo cáo ca bệnh",B,"RCT giúp kiểm soát yếu tố gây nhiễu, giảm sai số chọn.\nĐây là mức bằng chứng cao trong y học chứng cứ.",published\r\n' +
    'RMP201-CLO3-ANA-LONG-SEQUENCE-CODE-0002,top-rmp201,hard,"Trong phân tích hồi quy logistic, giá trị ""OR = 2,5 (KTC 95%: 1,4 - 4,2)"" có ý nghĩa gì?","Không có ý nghĩa thống kê","Yếu tố phơi nhiễm làm tăng nguy cơ bệnh","Yếu tố phơi nhiễm có tác dụng bảo vệ","Cỡ mẫu chưa đủ để kết luận",B,"Khoảng tin cậy 95% không chứa 1,0 và OR > 1 chứng tỏ tăng nguy cơ có ý nghĩa thống kê.",draft\r\n' +
    'RMP201-CLO2-APP-001,top-rmp201,easy,"Câu trùng mã trong cùng tệp?","A1","B1","C1","D1",A,"Giải thích",published\r\n' +
    'RMP201-CLO1-REM-EXISTING-0001,top-rmp201,easy,"Câu trùng mã đã có trong D1?","A1","B1","C1","D1",A,"Giải thích",published\r\n';

  const preview = validateAndBuildQuestionImportPreview({
    format: 'csv',
    content: csvWithBomAndMultiline,
    topicsById,
    existingExternalCodes: existingCodes,
  });

  assert.equal(preview.totalRows, 4);
  assert.equal(preview.validCount, 2);
  assert.equal(preview.invalidCount, 2);

  assert.equal(preview.rows[0].isValid, true);
  assert.equal(preview.rows[0].externalCode, 'RMP201-CLO2-APP-001');
  assert.equal(
    preview.rows[0].normalized?.stem,
    'Bệnh nhân nam 54 tuổi, tiền sử tăng huyết áp.\r\nThiết kế nghiên cứu nào phù hợp nhất để đánh giá hiệu quả thuốc mới, có đối chứng?',
  );
  assert.equal(
    preview.rows[0].normalized?.explanation,
    'RCT giúp kiểm soát yếu tố gây nhiễu, giảm sai số chọn.\nĐây là mức bằng chứng cao trong y học chứng cứ.',
  );

  assert.equal(preview.rows[1].isValid, true);
  assert.equal(
    preview.rows[1].externalCode,
    'RMP201-CLO3-ANA-LONG-SEQUENCE-CODE-0002',
  );
  assert.equal(
    preview.rows[1].normalized?.stem,
    'Trong phân tích hồi quy logistic, giá trị "OR = 2,5 (KTC 95%: 1,4 - 4,2)" có ý nghĩa gì?',
  );

  assert.equal(preview.rows[2].isValid, false);
  assert.match(preview.rows[2].errors[0] ?? '', /bị trùng trong tệp nhập/);
  assert.equal(preview.rows[3].isValid, false);
  assert.match(preview.rows[3].errors[0] ?? '', /đã tồn tại/);

  // Also test UTF-8 BOM inside quoted header cell (e.g. Excel/tool anomaly)
  const quotedBomCsv =
    '"\uFEFFexternal_code",topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status\n' +
    'RMP201-CLO4-EVA-009,top-rmp201,easy,"Câu hỏi kiểm tra BOM trong dấu ngoặc kép?","Phương án A","Phương án B","Phương án C","Phương án D",C,"Giải thích đầy đủ.",published\n';
  const quotedBomPreview = validateAndBuildQuestionImportPreview({
    format: 'csv',
    content: quotedBomCsv,
    topicsById,
    existingExternalCodes: new Set<string>(),
  });
  assert.equal(quotedBomPreview.validCount, 1);
  assert.equal(quotedBomPreview.rows[0].externalCode, 'RMP201-CLO4-EVA-009');
});

test('500-question SBA 4-option batch in both UTF-8 BOM CSV and UTF-8 BOM JSON chunks cleanly and validates 500/500 rows', () => {
  const topicsById = new Map<string, TopicLookupInfo>([
    ['top-sba-500', { id: 'top-sba-500', title: 'Ngân hàng 500 câu SBA' }],
  ]);

  const header =
    '\uFEFFexternal_code,topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status';
  const csvLines = [header];
  const jsonQuestions: Array<Record<string, unknown>> = [];

  for (let i = 1; i <= 500; i += 1) {
    const seq = String(i).padStart(3, '0');
    const code = `RMP201-CLO${(i % 4) + 1}-APP-${seq}`;
    const diff = i % 3 === 0 ? 'hard' : i % 2 === 0 ? 'medium' : 'easy';
    const stem = `Tình huống lâm sàng số ${i}, bệnh nhân nhập viện.\nChỉ số nào cần theo dõi đầu tiên?`;
    const explanation = `Giải thích câu ${i}: đánh giá theo thứ tự ABCDE, ưu tiên hô hấp.\nTham chiếu giáo trình Y khoa.`;
    csvLines.push(
      `${code},top-sba-500,${diff},"${stem}","Đáp án A, câu ${i}","Đáp án B, câu ${i}","Đáp án C, câu ${i}","Đáp án D, câu ${i}",B,"${explanation}",published`,
    );
    jsonQuestions.push({
      externalCode: code,
      topicId: 'top-sba-500',
      difficulty: diff,
      stem,
      options: [
        { id: 'A', text: `Đáp án A, câu ${i}` },
        { id: 'B', text: `Đáp án B, câu ${i}` },
        { id: 'C', text: `Đáp án C, câu ${i}` },
        { id: 'D', text: `Đáp án D, câu ${i}` },
      ],
      correctOptionId: 'B',
      explanation,
      status: 'published',
    });
  }

  const csv500 = csvLines.join('\r\n');
  const csvChunks = splitImportContentIntoChunks('csv', csv500, CLIENT_MAX_IMPORT_ROWS_PER_CHUNK);
  assert.equal(csvChunks.totalRows, 500);
  assert.equal(csvChunks.chunks.length, 13);

  const seenCsvCodes = new Set<string>();
  let totalValidCsv = 0;
  for (const chunk of csvChunks.chunks) {
    const res = validateAndBuildQuestionImportPreview({
      format: 'csv',
      content: chunk,
      topicsById,
      existingExternalCodes: seenCsvCodes,
    });
    assert.equal(res.invalidCount, 0);
    totalValidCsv += res.validCount;
    for (const row of res.rows) {
      assert.ok(row.externalCode?.startsWith('RMP201-CLO'));
      if (row.externalCode) seenCsvCodes.add(row.externalCode);
    }
  }
  assert.equal(totalValidCsv, 500);
  assert.equal(seenCsvCodes.size, 500);

  const jsonWithBom = `\uFEFF${JSON.stringify({ questions: jsonQuestions })}`;
  const jsonChunks = splitImportContentIntoChunks('json', jsonWithBom, CLIENT_MAX_IMPORT_ROWS_PER_CHUNK);
  assert.equal(jsonChunks.totalRows, 500);
  assert.equal(jsonChunks.chunks.length, 13);

  const seenJsonCodes = new Set<string>();
  let totalValidJson = 0;
  for (const chunk of jsonChunks.chunks) {
    const res = validateAndBuildQuestionImportPreview({
      format: 'json',
      content: chunk,
      topicsById,
      existingExternalCodes: seenJsonCodes,
    });
    assert.equal(res.invalidCount, 0);
    totalValidJson += res.validCount;
    for (const row of res.rows) {
      if (row.externalCode) seenJsonCodes.add(row.externalCode);
    }
  }
  assert.equal(totalValidJson, 500);
  assert.equal(seenJsonCodes.size, 500);
});

test('Demo Mode MockDataService.previewQuestionImport supports UTF-8 BOM CSV with multiline quoted fields and unique external_code validation', async () => {
  const { authService, dataService } = createServices({ storage: createMemoryStorage() });
  await authService.signInDemo('teacher@example.test');

  const csv =
    '\uFEFFexternal_code,topic_id,difficulty,stem,option_a,option_b,option_c,option_d,correct_option_id,explanation,status\r\n' +
    'RMP201-CLO2-APP-001,topic-cell-bio,medium,"Bệnh nhân nam 40 tuổi, đau ngực.\nChỉ định cận lâm sàng đầu tay là gì?","Điện tâm đồ (ECG)","Nội soi dạ dày","Siêu âm bụng","Chụp X-quang khớp",A,"ECG 12 chuyển đạo cần đo trong 10 phút đầu,\nđể loại trừ hội chứng vành cấp.",published\r\n' +
    'RMP201-CLO2-APP-001,topic-cell-bio,easy,"Câu trùng mã external_code?","A1","B1","C1","D1",A,"Giải thích.",published\r\n';

  const preview = await dataService.previewQuestionImport({
    format: 'csv',
    content: csv,
  });

  assert.equal(preview.totalRows, 2);
  assert.equal(preview.validCount, 1);
  assert.equal(preview.invalidCount, 1);
  assert.equal(preview.rows[0].externalCode, 'RMP201-CLO2-APP-001');
  assert.equal(preview.rows[0].isValid, true);
  assert.equal(preview.rows[1].isValid, false);
  assert.match(preview.rows[1].errors[0] ?? '', /bị trùng/);
});
