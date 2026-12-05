import type { Course } from '../../types/domain';

export const SEED_COURSES: Course[] = [
  {
    id: 'course-research',
    code: 'PPNC-101',
    title: 'Phương pháp nghiên cứu cơ bản',
    description:
      'Trang bị kiến thức nền tảng về quy trình nghiên cứu khoa học, xác định biến số, thiết kế nghiên cứu và đạo đức học thuật.',
    instructorName: 'TS. Trần Minh Quân',
    allowedClassIds: ['cls-yk24a', 'cls-yk24b', 'cls-dd25a'],
    chapters: [
      {
        id: 'chap-res-1',
        title: 'Chương 1: Tổng quan nghiên cứu',
        order: 1,
        lessons: [
          {
            id: 'les-res-1-1',
            title: 'Bài 1: Khái niệm và quy trình nghiên cứu',
            summary:
              'Phân loại biến số, đặt giả thuyết và lựa chọn thiết kế nghiên cứu phù hợp với câu hỏi nghiên cứu.',
            topics: [
              {
                id: 'topic-vars-design',
                courseId: 'course-research',
                chapterId: 'chap-res-1',
                lessonId: 'les-res-1-1',
                title: 'Biến số và thiết kế nghiên cứu',
                description:
                  'Nhận diện biến độc lập, biến phụ thuộc, biến gây nhiễu và các loại thiết kế mô tả, phân tích, can thiệp.',
                estimatedMinutes: 12,
              },
            ],
          },
          {
            id: 'les-res-1-2',
            title: 'Bài 2: Chuẩn mực đạo đức và trích dẫn',
            summary:
              'Nguyên tắc chấp thuận tham gia nghiên cứu, bảo mật dữ liệu và trích dẫn tài liệu tham khảo (ngân hàng mẫu chưa đủ câu khó để kiểm thử cảnh báo).',
            topics: [
              {
                id: 'topic-research-ethics',
                courseId: 'course-research',
                chapterId: 'chap-res-1',
                lessonId: 'les-res-1-2',
                title: 'Đạo đức nghiên cứu và trích dẫn khoa học',
                description:
                  'Chủ đề mẫu gồm 8 câu hỏi (4 Dễ, 3 Trung bình, 1 Khó) dùng để kiểm thử cảnh báo thiếu câu hỏi theo tỷ lệ 30/50/20.',
                estimatedMinutes: 10,
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'course-informatics',
    code: 'THUD-102',
    title: 'Tin học ứng dụng',
    description:
      'Kỹ năng tổ chức, làm sạch, tổng hợp dữ liệu bảng tính và sử dụng công cụ số an toàn trong học tập đại học.',
    instructorName: 'ThS. Nguyễn Hải Đăng',
    allowedClassIds: ['cls-yk24a', 'cls-yk24b', 'cls-dd25a'],
    chapters: [
      {
        id: 'chap-inf-1',
        title: 'Chương 1: Quản trị và xử lý dữ liệu bảng tính',
        order: 1,
        lessons: [
          {
            id: 'les-inf-1-1',
            title: 'Bài 1: Hàm thống kê, tra cứu và làm sạch dữ liệu',
            summary:
              'Vận dụng tham chiếu tuyệt đối, hàm điều kiện, Pivot Table và chuẩn hóa định dạng bảng tính.',
            topics: [
              {
                id: 'topic-excel-data',
                courseId: 'course-informatics',
                chapterId: 'chap-inf-1',
                lessonId: 'les-inf-1-1',
                title: 'Xử lý và phân tích dữ liệu bảng tính',
                description:
                  'Thực hành các hàm tra cứu, thống kê có điều kiện, kiểm tra hợp lệ dữ liệu và tổng hợp bảng chéo.',
                estimatedMinutes: 15,
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'course-biology',
    code: 'SHCB-103',
    title: 'Sinh học cơ bản',
    description:
      'Cấu trúc siêu hiển vi của tế bào nhân thực, vận chuyển qua màng sinh chất và cơ chế chuyển hóa năng lượng.',
    instructorName: 'TS. Trần Minh Quân',
    allowedClassIds: ['cls-yk24a', 'cls-yk24b', 'cls-dd25a'],
    chapters: [
      {
        id: 'chap-bio-1',
        title: 'Chương 1: Sinh học tế bào',
        order: 1,
        lessons: [
          {
            id: 'les-bio-1-1',
            title: 'Bài 1: Màng sinh chất, bào quan và năng lượng tế bào',
            summary:
              'Phân biệt các bào quan chủ chốt, cơ chế khuếch tán – vận chuyển chủ động và chu trình hô hấp tế bào.',
            topics: [
              {
                id: 'topic-cell-bio',
                courseId: 'course-biology',
                chapterId: 'chap-bio-1',
                lessonId: 'les-bio-1-1',
                title: 'Cấu trúc tế bào và trao đổi chất',
                description:
                  'Ôn tập chức năng bào quan, cấu tạo màng phospholipid, thẩm thấu, ATP và các giai đoạn hô hấp tế bào.',
                estimatedMinutes: 12,
              },
            ],
          },
        ],
      },
    ],
  },
  {
    id: 'course-epidemiology-test',
    code: 'DTH-TEST',
    title: 'Dịch tễ học & Thực hành NCKH (Bộ kiểm thử GFM)',
    description:
      'Bộ đề kiểm thử độc lập gồm 35 câu hỏi Dịch tễ học & Thực hành NCKH (kèm 5 câu bảng số liệu GFM Markdown tag test-table), tách riêng để không ảnh hưởng dữ liệu học phần cũ.',
    instructorName: 'TS. Trần Minh Quân',
    allowedClassIds: ['cls-yk24a', 'cls-yk24b', 'cls-dd25a'],
    chapters: [
      {
        id: 'chap-dth-test-1',
        title: 'Chương kiểm thử: Ngân hàng 35 câu Dịch tễ học & NCKH',
        order: 1,
        lessons: [
          {
            id: 'les-dth-test-1-1',
            title: 'Bài kiểm thử: 35 câu mẫu & Bảng số liệu GFM',
            summary:
              'Gồm 9 câu Dễ, 18 câu Trung bình, 8 câu Khó (trong đó 5 câu gắn tag test-table chứa bảng số liệu 6×3, 2×4, 5×4, 3×4, 3×2).',
            topics: [
              {
                id: 'topic-dth-test-table',
                courseId: 'course-epidemiology-test',
                chapterId: 'chap-dth-test-1',
                lessonId: 'les-dth-test-1-1',
                title: 'Dịch tễ học & NCKH — Bộ kiểm thử 35 câu (GFM Table)',
                description:
                  'Chủ đề kiểm thử tách biệt chứa đủ 35 câu hỏi mẫu từ tệp CSV 18 cột, bao gồm 5 câu có bảng số liệu GFM Markdown.',
                estimatedMinutes: 25,
                defaultQuestionCount: 10,
                defaultRatios: { easy: 30, medium: 50, hard: 20 },
                defaultPassThresholdPercent: 70,
              },
            ],
          },
        ],
      },
    ],
  },
];
