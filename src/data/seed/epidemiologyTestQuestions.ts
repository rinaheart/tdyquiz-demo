import type { Question } from "../../types/domain";

/**
 * Dedicated isolated test dataset (35 epidemiology & clinical research questions,
 * including 5 GFM table questions tagged "test-table") loaded under topic-dth-test-table.
 * Excluded automatically from production builds by vite.config.ts.
 */
export const EPIDEMIOLOGY_TEST_QUESTIONS: Question[] = [
  {
    "id": "q-dth-test-001",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B01-001",
    "difficulty": "easy",
    "stem": "Trong lịch sử dịch tễ học thế kỷ XIX, nhà khoa học nào đặt nền tảng cho dịch tễ học hiện đại qua nghiên cứu dịch tả ở Luân Đôn?",
    "options": [
      {
        "id": "A",
        "text": "John Snow"
      },
      {
        "id": "B",
        "text": "John Graunt"
      },
      {
        "id": "C",
        "text": "William Farr"
      },
      {
        "id": "D",
        "text": "John Last"
      }
    ],
    "correctOptionId": "A",
    "explanation": "Đúng (A): John Snow đặt nền tảng cho dịch tễ học hiện đại nhờ nghiên cứu dịch tả Luân Đôn chứng minh vai trò nguồn nước ô nhiễm. Sai: B - tiên phong dịch tễ học định lượng thế kỷ XVII; C - phát triển hệ thống đăng ký tử vong và khái niệm quần thể nguy cơ; D - tác giả định nghĩa dịch tễ học hiện đại phổ biến nhất. (Nguồn: Bài 1, Mục 1.1–1.2)",
    "tags": [
      "dai-cuong-dth",
      "lich-su-dth",
      "john-snow"
    ]
  },
  {
    "id": "q-dth-test-002",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B01-002",
    "difficulty": "easy",
    "stem": "Một trạm y tế xã triển khai chương trình đo huyết áp định kỳ cho toàn bộ người dân từ 40 tuổi trở lên chưa có triệu chứng để phát hiện sớm tăng huyết áp và can thiệp kịp thời. Hoạt động y tế công cộng này thuộc cấp độ dự phòng nào trong diễn biến tự nhiên của bệnh?",
    "options": [
      {
        "id": "A",
        "text": "Dự phòng cấp 0"
      },
      {
        "id": "B",
        "text": "Dự phòng cấp 1"
      },
      {
        "id": "C",
        "text": "Dự phòng cấp 2"
      },
      {
        "id": "D",
        "text": "Dự phòng cấp 3"
      }
    ],
    "correctOptionId": "C",
    "explanation": "Đúng (C): Dự phòng cấp 2 nhằm chủ động phát hiện bệnh ở giai đoạn tiền lâm sàng (chưa có triệu chứng) để can thiệp sớm. Sai: A - ngăn hình thành yếu tố nguy cơ ở cấp xã hội; B - ngăn khởi phát bệnh ở người khỏe mạnh có nguy cơ; D - quản lý biến chứng và phục hồi chức năng ở người đã mắc bệnh. (Nguồn: Bài 1, Mục 4.2.3)",
    "tags": [
      "du-phong-cap-2",
      "tam-soat",
      "tang-huyet-ap"
    ]
  },
  {
    "id": "q-dth-test-003",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B01-003",
    "difficulty": "medium",
    "stem": "Trong mô hình bánh nhân quả của Rothman, yếu tố luôn hiện diện trong mọi tổ hợp gây bệnh và nếu loại bỏ sẽ ngăn chặn hoàn toàn bệnh được gọi là gì?",
    "options": [
      {
        "id": "A",
        "text": "Nguyên nhân thành phần"
      },
      {
        "id": "B",
        "text": "Nguyên nhân cần thiết"
      },
      {
        "id": "C",
        "text": "Nguyên nhân đầy đủ"
      },
      {
        "id": "D",
        "text": "Nguyên nhân trực tiếp"
      }
    ],
    "correctOptionId": "B",
    "explanation": "Đúng (B): Nguyên nhân cần thiết là yếu tố thành phần hiện diện trong mọi tổ hợp nguyên nhân đầy đủ, loại bỏ nó sẽ ngăn chặn được bệnh. Sai: A - chỉ là một yếu tố riêng lẻ góp phần gây bệnh; C - là tập hợp nhiều yếu tố thành phần cùng tồn tại để chắc chắn gây bệnh; D - không thuộc ba thành phần của mô hình Rothman. (Nguồn: Bài 1, Mục 5.1.2)",
    "tags": [
      "banh-nhan-qua",
      "rothman",
      "can-nguyen"
    ]
  },
  {
    "id": "q-dth-test-004",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B02-001",
    "difficulty": "easy",
    "stem": "Đặc điểm cơ bản nào giúp phân biệt tỷ suất (rate) với tỷ lệ (proportion) khi đo lường các hiện tượng sức khỏe trong cộng đồng?",
    "options": [
      {
        "id": "A",
        "text": "Tử số bắt buộc nằm trọn trong mẫu số"
      },
      {
        "id": "B",
        "text": "Kết quả biểu thị dưới dạng phần trăm"
      },
      {
        "id": "C",
        "text": "Mẫu số chỉ tính trên tổng dân số chung"
      },
      {
        "id": "D",
        "text": "Mẫu số có tính đến yếu tố thời gian"
      }
    ],
    "correctOptionId": "D",
    "explanation": "Đúng (D): Tỷ suất đo tốc độ xảy ra sự kiện nên mẫu số tính đến tổng người-thời gian có nguy cơ. Sai: A - là đặc trưng của tỷ lệ, không bắt buộc ở tỷ suất; B - tỷ lệ thường biểu thị bằng phần trăm còn tỷ suất có đơn vị thời gian; C - mẫu số tỷ suất là người-thời gian có nguy cơ, không phải tổng dân số chung. (Nguồn: Bài 2, Mục 1.3–1.4)",
    "tags": [
      "chi-so-dth",
      "ty-suat",
      "ty-le"
    ]
  },
  {
    "id": "q-dth-test-005",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B02-002",
    "difficulty": "medium",
    "stem": "Một nghiên cứu theo dõi 22 điều dưỡng khỏe mạnh trong 2 năm để tính tốc độ mắc mới viêm da tiếp xúc. Kết quả có 4 người mắc mới sau đúng 1 năm theo dõi, còn 18 người theo dõi đủ 2 năm và không mắc bệnh. Tỷ suất mới mắc của bệnh này bằng bao nhiêu?",
    "options": [
      {
        "id": "A",
        "text": "0,09 ca/người-năm"
      },
      {
        "id": "B",
        "text": "0,10 ca/người-năm"
      },
      {
        "id": "C",
        "text": "0,18 ca/người-năm"
      },
      {
        "id": "D",
        "text": "0,20 ca/người-năm"
      }
    ],
    "correctOptionId": "B",
    "explanation": "Đúng (B): Tổng người-thời gian có nguy cơ là 4×1 + 18×2 = 40 người-năm; tỷ suất mới mắc I = 4/40 = 0,10 ca/người-năm. Sai: A - nhầm mẫu số thành 22×2 = 44 người-năm (4/44 ≈ 0,09); C - tính tỷ lệ tích lũy 4/22 ≈ 0,18 rồi gắn sai đơn vị; D - nhầm mẫu số thành 20 người-năm. (Nguồn: Bài 2, Mục 2.3)",
    "tags": [
      "ty-suat-moi-mac",
      "nguoi-thoi-gian",
      "tinh-toan"
    ]
  },
  {
    "id": "q-dth-test-006",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B02-003",
    "difficulty": "medium",
    "stem": "Tại một bếp ăn tập thể phục vụ 500 công nhân, xảy ra vụ ngộ độc thực phẩm cấp tính làm 80 người mắc bệnh và 4 người tử vong (tất cả ca bệnh đều đã có kết cục). Tỷ lệ tử vong ca bệnh (CFR) của vụ ngộ độc này bằng bao nhiêu?",
    "options": [
      {
        "id": "A",
        "text": "5,0%"
      },
      {
        "id": "B",
        "text": "8,0%"
      },
      {
        "id": "C",
        "text": "16,0%"
      },
      {
        "id": "D",
        "text": "20,0%"
      }
    ],
    "correctOptionId": "A",
    "explanation": "Đúng (A): CFR = (Số tử vong do bệnh / Tổng số mắc bệnh) × 100% = (4/80) × 100% = 5,0%. Sai: B - tính nhầm tỷ suất chết thô 4/500 = 0,8% thành 8,0%; C - tính nhầm tỷ lệ tấn công 80/500 = 16,0%; D - lấy ngược 80/4 = 20 rồi gắn ký hiệu phần trăm. (Nguồn: Bài 2, Mục 3.2)",
    "tags": [
      "cfr",
      "tu-vong-ca-benh",
      "ngo-doc"
    ]
  },
  {
    "id": "q-dth-test-007",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B02-004",
    "difficulty": "hard",
    "stem": "Báo cáo dịch tễ quý III tại một huyện ghi nhận 45 ca tay chân miệng ở nhóm 1–3 tuổi (dân số 15.000 trẻ) và 30 ca ở nhóm 4–5 tuổi (dân số 5.000 trẻ). Cán bộ phụ trách kết luận nhóm 1–3 tuổi có nguy cơ mắc bệnh lớn hơn vì chiếm 60% tổng số ca. Nhận định nào đánh giá chính xác nhất về kết luận trên?",
    "options": [
      {
        "id": "A",
        "text": "Đúng, vì số ca mắc tuyệt đối của nhóm 1–3 tuổi vượt trội hẳn"
      },
      {
        "id": "B",
        "text": "Đúng, vì tỷ trọng ca bệnh phản ánh trực tiếp tốc độ lây lan"
      },
      {
        "id": "C",
        "text": "Sai, vì tỷ lệ mắc thực tế ở nhóm 4–5 tuổi cao gấp đôi"
      },
      {
        "id": "D",
        "text": "Sai, vì cần so sánh hai nhóm bằng tỷ lệ tử vong ca bệnh"
      }
    ],
    "correctOptionId": "C",
    "explanation": "Đúng (C): Tỷ lệ mắc thực tế nhóm 1–3 tuổi là 45/15.000 = 0,30%, còn nhóm 4–5 tuổi là 30/5.000 = 0,60% (cao gấp đôi); dùng phân bố ca bệnh làm sai lệch đánh giá nguy cơ do sai mẫu số. Sai: A - chỉ dựa vào tần số tuyệt đối; B - tỷ trọng ca bệnh không phải tỷ lệ mắc theo dân số nguy cơ; D - CFR đo mức độ nặng chứ không đo nguy cơ mắc. (Nguồn: Bài 2, Mục 4.2)",
    "tags": [
      "sai-lam-ty-le",
      "mau-so-nguy-co",
      "danh-gia"
    ]
  },
  {
    "id": "q-dth-test-008",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B03-001",
    "difficulty": "easy",
    "stem": "Hiện tượng một bệnh truyền nhiễm tồn tại ổn định qua nhiều năm với tỷ lệ mắc thông thường trong một khu vực nhất định được phân loại là gì?",
    "options": [
      {
        "id": "A",
        "text": "Trường hợp tản phát"
      },
      {
        "id": "B",
        "text": "Dịch địa phương"
      },
      {
        "id": "C",
        "text": "Vụ dịch bùng phát"
      },
      {
        "id": "D",
        "text": "Đại dịch toàn cầu"
      }
    ],
    "correctOptionId": "B",
    "explanation": "Đúng (B): Dịch địa phương (endemic/bệnh lưu hành) là bệnh hiện diện thường xuyên, ổn định theo thời gian trong một vùng địa lý cố định. Sai: A - các ca bệnh riêng lẻ, không đều đặn; C - số ca mới tăng đột ngột vượt mức mong đợi; D - bệnh mới lan rộng qua nhiều quốc gia và châu lục. (Nguồn: Bài 3, Mục 2.2)",
    "tags": [
      "dich-dia-phuong",
      "phan-loai-dich",
      "endemic"
    ]
  },
  {
    "id": "q-dth-test-009",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B03-002",
    "difficulty": "medium",
    "stem": "Khi điều tra đợt bùng phát cúm tại một trường nội trú, cán bộ y tế vẽ biểu đồ số ca khởi phát theo ngày và ghi nhận đường cong dịch xuất hiện các đỉnh kế tiếp nhau với độ cao khác nhau. Hình dáng biểu đồ này gợi ý mô hình dịch nào?",
    "options": [
      {
        "id": "A",
        "text": "Phơi nhiễm cùng một nguồn chung trong thời gian ngắn"
      },
      {
        "id": "B",
        "text": "Phơi nhiễm kéo dài từ một nguồn nước bị ô nhiễm"
      },
      {
        "id": "C",
        "text": "Phơi nhiễm gián đoạn theo từng đợt từ một nguồn chung"
      },
      {
        "id": "D",
        "text": "Lây truyền liên tục từ người sang người trong cộng đồng"
      }
    ],
    "correctOptionId": "D",
    "explanation": "Đúng (D): Đường cong dịch có nhiều đỉnh liên tiếp cao thấp khác nhau là đặc trưng của dịch lây truyền từ người sang người. Sai: A - tạo đường lên dốc cao và đường xuống thoải; B - tạo đường cong hình cao nguyên; C - tạo đường cong hình dích dắc do gián đoạn nguồn lây. (Nguồn: Bài 3, Mục 3.3.1)",
    "tags": [
      "duong-cong-dich",
      "dieu-tra-dich",
      "mo-ta-thoi-gian"
    ]
  },
  {
    "id": "q-dth-test-010",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B03-003",
    "difficulty": "medium",
    "stem": "Trước tình hình ổ dịch sốt xuất huyết Dengue xuất hiện tại một tổ dân phố, trạm y tế phối hợp chính quyền địa phương tổ chức tổng vệ sinh môi trường, loại bỏ dụng cụ chứa nước đọng diệt lăng quăng và phun hóa chất diệt muỗi vằn. Biện pháp này tác động trực tiếp vào mắt xích nào của quá trình truyền nhiễm?",
    "options": [
      {
        "id": "A",
        "text": "Can thiệp vào đường truyền nhiễm"
      },
      {
        "id": "B",
        "text": "Can thiệp vào nguồn truyền nhiễm"
      },
      {
        "id": "C",
        "text": "Bảo vệ trực tiếp khối cảm thụ"
      },
      {
        "id": "D",
        "text": "Cách ly hoàn toàn người mang trùng"
      }
    ],
    "correctOptionId": "A",
    "explanation": "Đúng (A): Tiêu diệt véc-tơ truyền bệnh (muỗi, lăng quăng) là biện pháp tạo rào cản nhằm can thiệp vào đường truyền nhiễm. Sai: B - nhắm vào người bệnh, người mang trùng hoặc ổ chứa động vật; C - bảo vệ người lành bằng vắc-xin, thuốc dự phòng hoặc nâng cao đề kháng; D - thuộc nhóm can thiệp nguồn truyền nhiễm. (Nguồn: Bài 3, Mục 4.2)",
    "tags": [
      "xu-ly-dich",
      "duong-truyen-nhiem",
      "sot-xuat-huyet"
    ]
  },
  {
    "id": "q-dth-test-011",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B04-001",
    "difficulty": "medium",
    "stem": "Loại hình nghiên cứu nào đưa kết quả ứng dụng vào quy mô nhỏ hoặc thực địa để hoàn thiện và tăng tính khả thi trước khi áp dụng đại trà?",
    "options": [
      {
        "id": "A",
        "text": "Nghiên cứu cơ bản thuần túy"
      },
      {
        "id": "B",
        "text": "Nghiên cứu dự báo thăm dò"
      },
      {
        "id": "C",
        "text": "Nghiên cứu triển khai thử nghiệm"
      },
      {
        "id": "D",
        "text": "Nghiên cứu cơ bản định hướng"
      }
    ],
    "correctOptionId": "C",
    "explanation": "Đúng (C): Nghiên cứu triển khai - thử nghiệm (gồm phòng thí nghiệm, thí điểm, thực địa) đưa kết quả ứng dụng vào thực tiễn để hiệu chỉnh và tăng tính khả thi. Sai: A - chỉ khám phá quy luật tự nhiên chưa ứng dụng ngay; B - xác định xu thế phát triển tương lai; D - tạo nền tảng tri thức theo định hướng mục tiêu lớn. (Nguồn: Bài 4, Mục 1.4.3)",
    "tags": [
      "dai-cuong-nckh",
      "loai-hinh-nckh",
      "trien-khai"
    ]
  },
  {
    "id": "q-dth-test-012",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B04-002",
    "difficulty": "medium",
    "stem": "Trong đề tài đánh giá hiệu quả hạ áp của chế độ ăn giảm muối ở bệnh nhân tăng huyết áp tại bệnh viện, cụm từ 'hiệu quả hạ áp' là gì?",
    "options": [
      {
        "id": "A",
        "text": "Đối tượng nghiên cứu"
      },
      {
        "id": "B",
        "text": "Khách thể nghiên cứu"
      },
      {
        "id": "C",
        "text": "Phạm vi nghiên cứu"
      },
      {
        "id": "D",
        "text": "Mục đích nghiên cứu"
      }
    ],
    "correctOptionId": "A",
    "explanation": "Đúng (A): Đối tượng nghiên cứu là bản chất sự vật, hiện tượng hoặc quy luật cần làm sáng tỏ (hiệu quả hạ áp). Sai: B - khách thể nghiên cứu/đối tượng khảo sát là tập hợp cá thể mang đối tượng (bệnh nhân tăng huyết áp); C - là giới hạn không gian, thời gian và lĩnh vực; D - là kết quả định hướng cuối cùng. (Nguồn: Bài 4, Mục 2.2)",
    "tags": [
      "doi-tuong-nghien-cuu",
      "khach-the",
      "xay-dung-de-tai"
    ]
  },
  {
    "id": "q-dth-test-013",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B05-001",
    "difficulty": "easy",
    "stem": "Khi phân loại thiết kế nghiên cứu theo mức độ can thiệp, loại nghiên cứu nào chỉ ghi nhận thực trạng và sự kiện diễn ra mà không tác động lên đối tượng?",
    "options": [
      {
        "id": "A",
        "text": "Thử nghiệm lâm sàng"
      },
      {
        "id": "B",
        "text": "Thử nghiệm thực địa"
      },
      {
        "id": "C",
        "text": "Thử nghiệm cộng đồng"
      },
      {
        "id": "D",
        "text": "Nghiên cứu quan sát"
      }
    ],
    "correctOptionId": "D",
    "explanation": "Đúng (D): Trong nghiên cứu quan sát, nghiên cứu viên chỉ quan sát và ghi nhận đặc điểm, sự kiện mà không chủ động tác động đến đối tượng. Sai: A, B, C - đều là các dạng của nghiên cứu can thiệp, nơi nhà nghiên cứu chủ động chỉ định yếu tố phơi nhiễm hoặc can thiệp. (Nguồn: Bài 5, Mục 1.1.1)",
    "tags": [
      "thiet-ke-nghien-cuu",
      "quan-sat",
      "phan-loai"
    ]
  },
  {
    "id": "q-dth-test-014",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B05-002",
    "difficulty": "easy",
    "stem": "Vì sao nghiên cứu cắt ngang có hạn chế lớn nhất là chưa chứng minh được chắc chắn mối quan hệ nhân quả trong y học?",
    "options": [
      {
        "id": "A",
        "text": "Không tính được tỷ lệ hiện mắc của quần thể"
      },
      {
        "id": "B",
        "text": "Thu thập phơi nhiễm và bệnh tại cùng thời điểm"
      },
      {
        "id": "C",
        "text": "Thời gian theo dõi đối tượng kéo dài nhiều năm"
      },
      {
        "id": "D",
        "text": "Chỉ áp dụng được cho các bệnh truyền nhiễm hiếm"
      }
    ],
    "correctOptionId": "B",
    "explanation": "Đúng (B): Nghiên cứu cắt ngang đo lường đồng thời phơi nhiễm và kết cục tại một thời điểm nên không biết yếu tố nào xảy ra trước. Sai: A - nghiên cứu cắt ngang chính là nghiên cứu hiện mắc; C - đây là đặc điểm của nghiên cứu thuần tập tiến cứu; D - nghiên cứu cắt ngang phù hợp cho bệnh phổ biến. (Nguồn: Bài 5, Mục 1.1.3 & 2.1)",
    "tags": [
      "nghien-cuu-cat-ngang",
      "han-che",
      "nhan-qua"
    ]
  },
  {
    "id": "q-dth-test-015",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B05-003",
    "difficulty": "medium",
    "stem": "Một nghiên cứu bệnh - chứng khảo sát mối liên quan giữa tiếp xúc bụi nghề nghiệp và bệnh phổi tắc nghẽn mạn tính. Trong 50 ca bệnh có 30 người từng phơi nhiễm bụi; trong 30 ca chứng có 10 người từng phơi nhiễm bụi. Tỷ số chênh (OR) của nghiên cứu này bằng bao nhiêu?",
    "options": [
      {
        "id": "A",
        "text": "1,8"
      },
      {
        "id": "B",
        "text": "2,0"
      },
      {
        "id": "C",
        "text": "3,0"
      },
      {
        "id": "D",
        "text": "4,5"
      }
    ],
    "correctOptionId": "C",
    "explanation": "Đúng (C): Lập bảng 2×2 có a = 30, c = 20 (tổng 50 bệnh); b = 10, d = 20 (tổng 30 chứng); OR = (a×d)/(b×c) = (30×20)/(10×20) = 3,0. Sai: A - tính tỷ số tỷ lệ phơi nhiễm (30/50)/(10/30) = 1,8; B - lấy (30/10) trừ hoặc chia nhầm; D - nhầm công thức (a×c)/(b×d) hoặc đảo ô bảng 2×2. (Nguồn: Bài 5, Mục 2.2)",
    "tags": [
      "benh-chung",
      "ty-so-chenh",
      "or",
      "bang-2x2"
    ]
  },
  {
    "id": "q-dth-test-016",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B05-004",
    "difficulty": "medium",
    "stem": "Trong một nghiên cứu thuần tập theo dõi 5 năm về mối liên quan giữa thói quen ăn mặn và tăng huyết áp, nhóm ăn mặn gồm 100 người xuất hiện 20 ca mắc mới, còn nhóm ăn nhạt gồm 100 người xuất hiện 5 ca mắc mới. Nguy cơ tương đối (RR) của nhóm ăn mặn so với nhóm ăn nhạt là bao nhiêu?",
    "options": [
      {
        "id": "A",
        "text": "4,0"
      },
      {
        "id": "B",
        "text": "4,8"
      },
      {
        "id": "C",
        "text": "5,0"
      },
      {
        "id": "D",
        "text": "15,0"
      }
    ],
    "correctOptionId": "A",
    "explanation": "Đúng (A): RR = [a/(a+b)] / [c/(c+d)] = (20/100) / (5/100) = 0,20 / 0,05 = 4,0. Sai: B - tính nhầm theo công thức OR = (20×95)/(80×5) = 4,75 ≈ 4,8; C - lấy tổng số ca mắc 25 chia cho 5; D - lấy hiệu số 20% - 5% = 15% thay vì thương số. (Nguồn: Bài 5, Mục 2.3)",
    "tags": [
      "thuan-tap",
      "nguy-co-tuong-doi",
      "rr",
      "tinh-toan"
    ]
  },
  {
    "id": "q-dth-test-017",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B05-005",
    "difficulty": "medium",
    "stem": "Trong thử nghiệm lâm sàng ngẫu nhiên có đối chứng (RCT), việc phân bổ ngẫu nhiên đối tượng vào nhóm can thiệp và nhóm chứng nhằm mục tiêu chính nào?",
    "options": [
      {
        "id": "A",
        "text": "Giảm tối đa cỡ mẫu cần thu thập ban đầu"
      },
      {
        "id": "B",
        "text": "Rút ngắn thời gian theo dõi kết cục lâm sàng"
      },
      {
        "id": "C",
        "text": "Loại bỏ hoàn toàn tỷ lệ bỏ cuộc của bệnh nhân"
      },
      {
        "id": "D",
        "text": "Khống chế sai lệch lựa chọn có hệ thống"
      }
    ],
    "correctOptionId": "D",
    "explanation": "Đúng (D): Phân bổ ngẫu nhiên trong RCT giúp phân bố đều các đặc điểm giữa hai nhóm để khống chế sai lệch lựa chọn (sai số có hệ thống). Sai: A - không làm giảm yêu cầu cỡ mẫu; B - thời gian theo dõi phụ thuộc diễn biến bệnh; C - không ngăn được người tham gia rút lui giữa chừng. (Nguồn: Bài 5, Mục 2.4)",
    "tags": [
      "rct",
      "phan-bo-ngau-nhien",
      "sai-lech-lua-chon"
    ]
  },
  {
    "id": "q-dth-test-018",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B05-006",
    "difficulty": "medium",
    "stem": "Theo tháp bằng chứng y học dựa trên bằng chứng (EBM), loại hình nghiên cứu nào nằm ở đỉnh tháp với giá trị suy luận căn nguyên cao nhất?",
    "options": [
      {
        "id": "A",
        "text": "Nghiên cứu thuần tập"
      },
      {
        "id": "B",
        "text": "Tổng quan hệ thống"
      },
      {
        "id": "C",
        "text": "Nghiên cứu bệnh chứng"
      },
      {
        "id": "D",
        "text": "Nghiên cứu cắt ngang"
      }
    ],
    "correctOptionId": "B",
    "explanation": "Đúng (B): Theo Hình 5.7 (Tháp bằng chứng y học EBM), Tổng quan hệ thống nằm ở đỉnh tháp với chất lượng bằng chứng cao nhất. Sai: A - nằm ở tầng trung gian của thông tin chưa lọc; C - thấp hơn nghiên cứu thuần tập; D - thuộc nhóm quan sát mô tả/phân tích bậc thấp hơn. (Nguồn: Bài 5, Mục 2.6)",
    "tags": [
      "thap-bang-chung",
      "ebm",
      "tong-quan-he-thong"
    ]
  },
  {
    "id": "q-dth-test-019",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B05-007",
    "difficulty": "medium",
    "stem": "Một nhóm sinh viên áp dụng chọn mẫu ngẫu nhiên hệ thống trên danh sách 400 sinh viên (đánh số từ 1 đến 400) để chọn ra 40 người khảo sát. Sau khi tính khoảng cách chọn mẫu k, nhóm chọn ngẫu nhiên số bắt đầu r = 3. Số thứ tự của sinh viên thứ tư được đưa vào mẫu là bao nhiêu?",
    "options": [
      {
        "id": "A",
        "text": "23"
      },
      {
        "id": "B",
        "text": "30"
      },
      {
        "id": "C",
        "text": "33"
      },
      {
        "id": "D",
        "text": "43"
      }
    ],
    "correctOptionId": "C",
    "explanation": "Đúng (C): Khoảng cách mẫu k = N/n = 400/40 = 10; các đối tượng lần lượt là r, r+k, r+2k, r+3k nên người thứ tư là 3 + 3×10 = 33. Sai: A - tính nhầm thành người thứ ba (3 + 2×10 = 23); B - quên cộng số bắt đầu r (3×10 = 30); D - tính nhầm thành r + 4k = 43 (người thứ năm). (Nguồn: Bài 5, Mục 3.2.2)",
    "tags": [
      "chon-mau-he-thong",
      "khoang-mau-k",
      "tinh-toan"
    ]
  },
  {
    "id": "q-dth-test-020",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B05-008",
    "difficulty": "hard",
    "stem": "Một nhóm nghiên cứu muốn khảo sát hành vi tiêm chích an toàn và nhu cầu tiếp cận dịch vụ y tế của người sử dụng ma túy tại cộng đồng, đây là nhóm đối tượng nhạy cảm và không có danh sách khung mẫu sẵn có. Phương pháp chọn mẫu nào phù hợp nhất cho nghiên cứu khám phá này?",
    "options": [
      {
        "id": "A",
        "text": "Chọn mẫu bóng tuyết"
      },
      {
        "id": "B",
        "text": "Chọn mẫu ngẫu nhiên đơn"
      },
      {
        "id": "C",
        "text": "Chọn mẫu phân tầng"
      },
      {
        "id": "D",
        "text": "Chọn mẫu hệ thống"
      }
    ],
    "correctOptionId": "A",
    "explanation": "Đúng (A): Chọn mẫu bóng tuyết (snowball sampling) bắt đầu từ vài cá nhân ban đầu rồi nhờ họ giới thiệu thêm người cùng nhóm, phù hợp với nhóm khó tìm và nhạy cảm. Sai: B, C, D - đều là chọn mẫu xác suất đòi hỏi phải có danh sách khung chọn mẫu đầy đủ. (Nguồn: Bài 5, Mục 3.3)",
    "tags": [
      "chon-mau-khong-xac-suat",
      "bong-tuyet",
      "nhom-nhay-cam"
    ]
  },
  {
    "id": "q-dth-test-021",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B05-009",
    "difficulty": "hard",
    "stem": "Trong công thức tính cỡ mẫu ước lượng một tỷ lệ với độ chính xác tuyệt đối n = Z²·p(1–p)/d², nếu nhà nghiên cứu giữ nguyên mức ý nghĩa α và tỷ lệ ước đoán p nhưng muốn giảm mức sai số tuyệt đối d xuống còn một nửa so với dự kiến ban đầu, cỡ mẫu tối thiểu cần thu thập sẽ thay đổi như thế nào?",
    "options": [
      {
        "id": "A",
        "text": "Giảm xuống một nửa"
      },
      {
        "id": "B",
        "text": "Tăng lên gấp hai lần"
      },
      {
        "id": "C",
        "text": "Tăng lên gấp ba lần"
      },
      {
        "id": "D",
        "text": "Tăng lên gấp bốn lần"
      }
    ],
    "correctOptionId": "D",
    "explanation": "Đúng (D): Vì cỡ mẫu n tỷ lệ nghịch với bình phương sai số tuyệt đối (d²), khi giảm d đi 2 lần thì mẫu số giảm 4 lần nên n tăng gấp 4 lần. Sai: A - nhầm thành tỷ lệ thuận với d; B - quên bình phương ở mẫu số d²; C - ước lượng sai quy luật toán học của công thức. (Nguồn: Bài 5, Mục 4.2.1)",
    "tags": [
      "co-mau",
      "sai-so-tuyet-doi",
      "cong-thuc-ty-le"
    ]
  },
  {
    "id": "q-dth-test-022",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B05-010",
    "difficulty": "hard",
    "stem": "Năm 2026, một nhóm sinh viên khai thác hồ sơ khám sức khỏe định kỳ giai đoạn 2021–2025 của công nhân nhà máy dệt. Nhóm chia công nhân thành hai nhóm có và không tiếp xúc tiếng ồn vượt ngưỡng từ hồ sơ năm 2021, rồi đối chiếu hồ sơ đến năm 2025 để so sánh tỷ suất mới mắc giảm thính lực. Sinh viên kết luận đây là nghiên cứu bệnh - chứng vì dùng dữ liệu quá khứ. Đánh giá nào đúng nhất về thiết kế này?",
    "options": [
      {
        "id": "A",
        "text": "Là nghiên cứu bệnh - chứng vì toàn bộ số liệu đã thu thập từ trước"
      },
      {
        "id": "B",
        "text": "Là nghiên cứu thuần tập hồi cứu vì xuất phát từ phơi nhiễm đến bệnh"
      },
      {
        "id": "C",
        "text": "Là nghiên cứu cắt ngang vì khai thác hồ sơ trong cùng một thời điểm"
      },
      {
        "id": "D",
        "text": "Là thử nghiệm thực địa vì có so sánh hai nhóm công nhân nhà máy"
      }
    ],
    "correctOptionId": "B",
    "explanation": "Đúng (B): Dù dữ liệu có sẵn trong quá khứ, nghiên cứu xuất phát từ tình trạng phơi nhiễm (năm 2021) rồi theo dõi đến sự xuất hiện bệnh (năm 2025) nên là thuần tập hồi cứu/lịch sử. Sai: A - nhầm hướng thời gian hồi cứu với chiều đi từ bệnh về phơi nhiễm của bệnh-chứng; C - có theo dõi dọc 5 năm để tính mới mắc; D - không có sự can thiệp của nhà nghiên cứu. (Nguồn: Bài 5, Mục 2.3)",
    "tags": [
      "thuan-tap-hoi-cuu",
      "danh-gia-thiet-ke",
      "phan-biet"
    ]
  },
  {
    "id": "q-dth-test-023",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B06-001",
    "difficulty": "medium",
    "stem": "Yếu tố thứ ba vừa liên quan đến biến độc lập vừa liên quan đến biến phụ thuộc nhưng không nằm trong cơ chế tác động nhân quả gọi là gì?",
    "options": [
      {
        "id": "A",
        "text": "Biến định danh"
      },
      {
        "id": "B",
        "text": "Biến phụ thuộc"
      },
      {
        "id": "C",
        "text": "Biến gây nhiễu"
      },
      {
        "id": "D",
        "text": "Biến độc lập"
      }
    ],
    "correctOptionId": "C",
    "explanation": "Đúng (C): Biến gây nhiễu (yếu tố gây rối) liên quan đồng thời với cả biến độc lập và biến phụ thuộc nhưng không nằm trong cơ chế tác động trung gian. Sai: A - phân loại theo bản chất đo lường chứ không theo mối liên quan nhân quả; B - là biến kết cục (hậu quả); D - là biến nguyên nhân chính. (Nguồn: Bài 6, Mục 1.2.2)",
    "tags": [
      "bien-gay-nhieu",
      "phan-loai-bien",
      "phan-tich-du-lieu"
    ]
  },
  {
    "id": "q-dth-test-024",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B06-002",
    "difficulty": "easy",
    "stem": "Khi mô tả độ tập trung của một biến định lượng có nhiều giá trị ngoại lai bất thường, chỉ số nào ít bị ảnh hưởng nhất?",
    "options": [
      {
        "id": "A",
        "text": "Số trung vị"
      },
      {
        "id": "B",
        "text": "Trung bình cộng"
      },
      {
        "id": "C",
        "text": "Độ lệch chuẩn"
      },
      {
        "id": "D",
        "text": "Khoảng quan sát"
      }
    ],
    "correctOptionId": "A",
    "explanation": "Đúng (A): Trung vị (median) là giá trị nằm chính giữa dãy số đã sắp xếp nên ít bị ảnh hưởng bởi các giá trị ngoại lai. Sai: B - trung bình cộng rất nhạy với giá trị quá lớn hoặc quá nhỏ; C, D - độ lệch chuẩn và khoảng quan sát là các số đo độ phân tán, không phải độ tập trung và rất nhạy với ngoại lai. (Nguồn: Bài 6, Mục 3.2.1)",
    "tags": [
      "thong-ke-mo-ta",
      "trung-vi",
      "ngoai-lai"
    ]
  },
  {
    "id": "q-dth-test-025",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B06-003",
    "difficulty": "hard",
    "stem": "Một sinh viên lập bảng 2×2 so sánh tỷ lệ xét nghiệm dương tính giữa hai nhóm độc lập gồm tổng cộng 20 người (nhóm A có 1 dương tính và 9 âm tính; nhóm B có 8 dương tính và 2 âm tính). Khi kiểm tra điều kiện, có ô đạt tần số kỳ vọng E = 4,5. Kiểm định thống kê nào cần được lựa chọn?",
    "options": [
      {
        "id": "A",
        "text": "Kiểm định Chi bình phương"
      },
      {
        "id": "B",
        "text": "Kiểm định t ghép cặp"
      },
      {
        "id": "C",
        "text": "Kiểm định phân tích phương sai"
      },
      {
        "id": "D",
        "text": "Kiểm định chính xác Fisher"
      }
    ],
    "correctOptionId": "D",
    "explanation": "Đúng (D): Khi so sánh tỷ lệ ở bảng 2×2 mẫu nhỏ có ô tần số kỳ vọng E < 5 (ở đây E = 4,5), cần dùng kiểm định chính xác Fisher (Fisher's Exact Test). Sai: A - Chi bình phương yêu cầu tất cả các ô có E ≥ 5; B - dùng so sánh trung bình biến định lượng ghép cặp; C - ANOVA dùng so sánh trung bình từ 3 nhóm độc lập trở lên. (Nguồn: Bài 6, Mục 5.2.1)",
    "tags": [
      "kiem-dinh-thong-ke",
      "fisher-exact",
      "tan-so-ky-vong"
    ]
  },
  {
    "id": "q-dth-test-026",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B07-001",
    "difficulty": "easy",
    "stem": "Trong cấu trúc cơ bản của biểu đồ Gantt dùng để lập kế hoạch triển khai nghiên cứu, trục tung và trục hoành lần lượt biểu diễn yếu tố nào?",
    "options": [
      {
        "id": "A",
        "text": "Chi phí dự trù và danh sách nhân sự"
      },
      {
        "id": "B",
        "text": "Các nhiệm vụ và thời gian thực hiện"
      },
      {
        "id": "C",
        "text": "Thời gian thực hiện và các nhiệm vụ"
      },
      {
        "id": "D",
        "text": "Kết quả nghiên cứu và đơn vị phụ trách"
      }
    ],
    "correctOptionId": "B",
    "explanation": "Đúng (B): Trên biểu đồ Gantt, trục tung liệt kê các nhiệm vụ/hoạt động, còn trục hoành biểu diễn thời gian thực hiện (ngày/tuần/tháng). Sai: A - biểu đồ Gantt không biểu diễn trực tiếp chi phí; C - đảo ngược hai trục tọa độ; D - biểu đồ Gantt phục vụ quản lý tiến độ, không trình bày kết quả nghiên cứu. (Nguồn: Bài 7, Mục 2.1)",
    "tags": [
      "bieu-do-gantt",
      "lap-ke-hoach",
      "quan-ly-tien-do"
    ]
  },
  {
    "id": "q-dth-test-027",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B07-002",
    "difficulty": "hard",
    "stem": "Một nhóm sinh viên lập dự trù kinh phí khảo sát gồm khoản in 200 bộ phiếu (mỗi bộ 4 trang, đơn giá 500 đồng/trang) và các chi phí nhân công, đi lại khác hết 1.600.000 đồng. Nếu áp dụng mức dự phòng tối đa 10% trên tổng kinh phí tạm tính theo nguyên tắc lập dự trù, tổng kinh phí cuối cùng là bao nhiêu?",
    "options": [
      {
        "id": "A",
        "text": "2.000.000 đồng"
      },
      {
        "id": "B",
        "text": "2.100.000 đồng"
      },
      {
        "id": "C",
        "text": "2.200.000 đồng"
      },
      {
        "id": "D",
        "text": "2.400.000 đồng"
      }
    ],
    "correctOptionId": "C",
    "explanation": "Đúng (C): Chi phí in ấn = 200×4×500 = 400.000 đồng; tạm tính = 400.000 + 1.600.000 = 2.000.000 đồng; dự phòng 10% = 200.000 đồng; tổng cộng = 2.200.000 đồng. Sai: A - quên cộng khoản dự phòng 10%; B - chỉ cộng mức dự phòng 5% (100.000 đồng); D - tính nhầm chi phí in ấn hoặc cộng 20% dự phòng. (Nguồn: Bài 7, Mục 3.1–3.2)",
    "tags": [
      "du-tru-kinh-phi",
      "chi-phi-du-phong",
      "tinh-toan"
    ]
  },
  {
    "id": "q-dth-test-028",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B08-001",
    "difficulty": "easy",
    "stem": "Trong cấu trúc IMRAD của một bài báo khoa học y sinh, phần Kết quả (Results) đảm nhận chức năng cốt lõi nào sau đây?",
    "options": [
      {
        "id": "A",
        "text": "Trình bày khách quan dữ liệu thu được theo mục tiêu"
      },
      {
        "id": "B",
        "text": "Diễn giải ý nghĩa số liệu và so sánh y văn"
      },
      {
        "id": "C",
        "text": "Mô tả chi tiết thiết kế nghiên cứu và chọn mẫu"
      },
      {
        "id": "D",
        "text": "Nêu bật bối cảnh nghiên cứu và khoảng trống tri thức"
      }
    ],
    "correctOptionId": "A",
    "explanation": "Đúng (A): Phần Kết quả (Results) trình bày dữ liệu thu được một cách khách quan theo trình tự mục tiêu bằng văn bản, bảng, biểu đồ và không bàn luận. Sai: B - chức năng phần Bàn luận (Discussion); C - chức năng phần Phương pháp (Methods); D - chức năng phần Mở đầu (Introduction). (Nguồn: Bài 8, Mục 3)",
    "tags": [
      "imrad",
      "bai-bao-khoa-hoc",
      "ket-qua"
    ]
  },
  {
    "id": "q-dth-test-029",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B08-002",
    "difficulty": "medium",
    "stem": "Theo chuẩn trích dẫn Vancouver phổ biến trong lĩnh vực y sinh học, danh mục tài liệu tham khảo ở cuối bài viết được sắp xếp theo quy tắc nào?",
    "options": [
      {
        "id": "A",
        "text": "Xếp theo thứ tự bảng chữ cái của tên tác giả"
      },
      {
        "id": "B",
        "text": "Xếp theo năm xuất bản từ mới nhất đến cũ nhất"
      },
      {
        "id": "C",
        "text": "Xếp tách riêng nhóm tài liệu tiếng Việt và nước ngoài"
      },
      {
        "id": "D",
        "text": "Xếp theo thứ tự xuất hiện lần đầu trong văn bản"
      }
    ],
    "correctOptionId": "D",
    "explanation": "Đúng (D): Chuẩn trích dẫn Vancouver đánh số thứ tự trong ngoặc vuông [1] hoặc tròn (1) và liệt kê danh mục TLTK theo đúng thứ tự xuất hiện trong văn bản, không theo ABC. Sai: A - là quy tắc của APA/Harvard; B - không dùng thứ tự năm xuất bản; C - Vancouver gộp chung theo thứ tự trích dẫn. (Nguồn: Bài 8, Mục 4.2)",
    "tags": [
      "trich-dan",
      "vancouver",
      "tai-lieu-tham-khao"
    ]
  },
  {
    "id": "q-dth-test-030",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B08-003",
    "difficulty": "medium",
    "stem": "Khi dùng công cụ trí tuệ nhân tạo (AI) hỗ trợ biên tập hoặc tóm tắt tài liệu cho báo cáo khoa học, tác giả cần tuân thủ nguyên tắc nào?",
    "options": [
      {
        "id": "A",
        "text": "Liệt kê công cụ AI vào danh sách các đồng tác giả"
      },
      {
        "id": "B",
        "text": "Giữ kín việc sử dụng AI để tránh bị hội đồng loại"
      },
      {
        "id": "C",
        "text": "Nêu rõ sử dụng AI tại phần Phương pháp hoặc Lời cảm ơn"
      },
      {
        "id": "D",
        "text": "Chuyển toàn bộ trách nhiệm sai sót cho nhà phát triển AI"
      }
    ],
    "correctOptionId": "C",
    "explanation": "Đúng (C): Để đảm bảo tính minh bạch khi dùng AI hỗ trợ, tác giả cần ghi rõ trong phần Phương pháp hoặc Lời cảm ơn và tự chịu hoàn toàn trách nhiệm. Sai: A - AI không có ý thức hay tư cách pháp lý nên không được làm đồng tác giả; B - vi phạm nguyên tắc minh bạch; D - tác giả con người chịu trách nhiệm hoàn toàn. (Nguồn: Bài 8, Mục 4.3.3)",
    "tags": [
      "dao-duc-nghien-cuu",
      "tri-tue-nhan-tao",
      "liem-chinh"
    ]
  },
  {
    "id": "q-dth-test-031",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B02-101",
    "difficulty": "hard",
    "stem": "Bảng số liệu dưới đây thống kê số ca mắc sốt xuất huyết theo nhóm tuổi tại một địa phương (biết dân số nhóm 1–4 tuổi là 10.000 trẻ và nhóm 5–9 tuổi là 4.000 trẻ):\n\n| Nhóm tuổi | Số ca mắc | Tỷ lệ (%) |\n| :--- | :---: | :---: |\n| < 1 tuổi | 5 | 7,4 |\n| 1–4 tuổi | 30 | 44,1 |\n| 5–9 tuổi | 18 | 26,5 |\n| 10–14 tuổi | 10 | 14,7 |\n| ≥ 15 tuổi | 5 | 7,4 |\n| Tổng | 68 | 100,0 |\n\nMột học viên nhìn bảng và kết luận nhóm 1–4 tuổi có nguy cơ mắc bệnh lớn nhất. Nhận định nào đánh giá chính xác nhất về kết luận này?",
    "options": [
      {
        "id": "A",
        "text": "Đúng, vì nhóm 1–4 tuổi chiếm tỷ trọng ca bệnh lớn nhất"
      },
      {
        "id": "B",
        "text": "Đúng, vì số ca mắc tuyệt đối phản ánh đúng nguy cơ"
      },
      {
        "id": "C",
        "text": "Sai, vì tỷ lệ mắc thực tế ở nhóm 5–9 tuổi cao hơn"
      },
      {
        "id": "D",
        "text": "Sai, vì chưa tính tỷ lệ tử vong ca bệnh theo nhóm tuổi"
      }
    ],
    "correctOptionId": "C",
    "explanation": "Đúng (C): Tỷ lệ mắc thực tế nhóm 1–4 tuổi là 30/10.000 = 0,30%, thấp hơn nhóm 5–9 tuổi là 18/4.000 = 0,45%; dùng phân bố ca bệnh làm sai mẫu số quần thể nguy cơ. Sai: A - tỷ trọng 44,1% chỉ là phân bố ca bệnh; B - số ca tuyệt đối không tính đến quy mô dân số nhóm tuổi; D - CFR đo mức độ nặng chứ không đo nguy cơ mắc. (Nguồn: Bài 2, Mục 4.2, Bảng 2.2)",
    "tags": [
      "sai-lam-ty-le",
      "mau-so-nguy-co",
      "bang-so-lieu",
      "sot-xuat-huyet",
      "test-table"
    ]
  },
  {
    "id": "q-dth-test-032",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B05-101",
    "difficulty": "medium",
    "stem": "Một nghiên cứu thuần tập theo dõi 3.000 người hút thuốc lá và 5.000 người không hút thuốc lá (ban đầu đều chưa mắc bệnh tim mạch) để ghi nhận sự phát triển bệnh mạch vành, thu được bảng số liệu sau:\n\n| Phơi nhiễm | Mắc bệnh | Không mắc bệnh | Tổng |\n| :--- | :---: | :---: | :---: |\n| Hút thuốc lá | 84 | 2.916 | 3.000 |\n| Không hút thuốc lá | 87 | 4.913 | 5.000 |\n\nBiểu thức nào dưới đây dùng để tính nguy cơ tương đối (RR) của bệnh mạch vành ở nhóm hút thuốc so với nhóm không hút thuốc?",
    "options": [
      {
        "id": "A",
        "text": "(84 × 4.913) / (2.916 × 87)"
      },
      {
        "id": "B",
        "text": "(84 / 3.000) / (87 / 5.000)"
      },
      {
        "id": "C",
        "text": "(84 / 3.000) – (87 / 5.000)"
      },
      {
        "id": "D",
        "text": "(84 / 171) / (2.916 / 7.829)"
      }
    ],
    "correctOptionId": "B",
    "explanation": "Đúng (B): Trong nghiên cứu thuần tập, RR = [a/(a+b)] / [c/(c+d)] = (84/3.000) / (87/5.000). Sai: A - là công thức tính tỷ số chênh (OR = ad/bc) chứ không phải RR; C - tính hiệu số nguy cơ thay vì thương số nguy cơ tương đối; D - tính tỷ số theo tổng cột mắc bệnh và không mắc bệnh. (Nguồn: Bài 5, Mục 2.3)",
    "tags": [
      "thuan-tap",
      "nguy-co-tuong-doi",
      "rr",
      "bang-2x2",
      "test-table"
    ]
  },
  {
    "id": "q-dth-test-033",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B06-101",
    "difficulty": "medium",
    "stem": "Bảng phân bố tỷ lệ thiếu máu theo tình trạng lách ở 600 trẻ em vùng A năm 2025 được trình bày dưới đây:\n\n| Tình trạng lách | Thiếu máu n (%) | Không thiếu máu n (%) | Tổng |\n| :--- | :---: | :---: | :---: |\n| Bình thường | 191 (34,7%) | 360 (65,3%) | 551 |\n| Lách to độ 1 | 20 (87,0%) | 3 (13,0%) | 23 |\n| Lách to độ 2 | 23 (100,0%) | 0 (0,0%) | 23 |\n| Lách to độ 3 | 3 (100,0%) | 0 (0,0%) | 3 |\n| Tổng | 237 (39,5%) | 363 (60,5%) | 600 |\n\nKết luận mô tả nào phản ánh chính xác nhất mối liên hệ ban đầu rút ra từ bảng số liệu trên?",
    "options": [
      {
        "id": "A",
        "text": "Trẻ có lách bình thường chiếm tỷ lệ thiếu máu cao hơn nhóm lách to"
      },
      {
        "id": "B",
        "text": "Tỷ lệ thiếu máu chung toàn mẫu vượt quá một nửa tổng số trẻ khảo sát"
      },
      {
        "id": "C",
        "text": "Số ca thiếu máu tuyệt đối ở nhóm lách to độ 1 cao hơn nhóm bình thường"
      },
      {
        "id": "D",
        "text": "Tỷ lệ thiếu máu tăng rõ rệt ở nhóm trẻ có lách to từ độ 1 trở lên"
      }
    ],
    "correctOptionId": "D",
    "explanation": "Đúng (D): Tỷ lệ thiếu máu ở trẻ lách bình thường là 34,7%, tăng vọt lên 87,0% ở lách to độ 1 và đạt 100,0% ở độ 2–3, gợi ý mối liên hệ chặt giữa lách to và thiếu máu. Sai: A - nhầm số lượng tuyệt đối (191 ca) với tỷ lệ (34,7% < 87,0%–100%); B - tỷ lệ chung là 39,5% (< 50%); C - số ca nhóm độ 1 (20) ít hơn nhiều so với nhóm bình thường (191). (Nguồn: Bài 6, Mục 3.1, Bảng 6.2)",
    "tags": [
      "thong-ke-mo-ta",
      "bien-dinh-tinh",
      "bang-cheo",
      "thieu-mau",
      "test-table"
    ]
  },
  {
    "id": "q-dth-test-034",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B06-102",
    "difficulty": "medium",
    "stem": "Một nghiên cứu so sánh tỷ lệ tăng huyết áp (THA) giữa nam và nữ trưởng thành tại xã X (n = 200) bằng kiểm định Chi bình phương thu được bảng tần số quan sát sau:\n\n| Giới tính | Có THA | Không THA | Tổng |\n| :--- | :---: | :---: | :---: |\n| Nam | 45 | 35 | 80 |\n| Nữ | 30 | 90 | 120 |\n| Tổng | 75 | 125 | 200 |\n\nTheo công thức kiểm định Chi bình phương, tần số kỳ vọng (E) của ô (Nam, Có THA) bằng bao nhiêu?",
    "options": [
      {
        "id": "A",
        "text": "30,0"
      },
      {
        "id": "B",
        "text": "45,0"
      },
      {
        "id": "C",
        "text": "50,0"
      },
      {
        "id": "D",
        "text": "75,0"
      }
    ],
    "correctOptionId": "A",
    "explanation": "Đúng (A): Tần số kỳ vọng E = (Tổng hàng × Tổng cột) / Tổng chung = (80 × 75) / 200 = 30,0. Sai: B - là tần số kỳ vọng của ô (Nữ, Có THA) = (120×75)/200 = 45,0 hoặc nhầm tần số quan sát O = 45; C - là tần số kỳ vọng của ô (Nam, Không THA) = (80×125)/200 = 50,0; D - là tần số kỳ vọng của ô (Nữ, Không THA) = (120×125)/200 = 75,0. (Nguồn: Bài 6, Mục 5.2.1.3)",
    "tags": [
      "chi-binh-phuong",
      "tan-so-ky-vong",
      "bang-2x2",
      "tinh-toan",
      "test-table"
    ]
  },
  {
    "id": "q-dth-test-035",
    "topicId": "topic-dth-test-table",
    "externalCode": "DTH-B07-101",
    "difficulty": "hard",
    "stem": "Một nhóm nghiên cứu lập bảng dự trù kinh phí khảo sát tăng huyết áp tại cộng đồng gồm các hạng mục chính tóm tắt như sau:\n\n| Nhóm chi phí | Thành tiền (VNĐ) |\n| :--- | :---: |\n| A. Nhân công (điều tra viên, nhập liệu) | 4.750.000 |\n| B. Vật tư, văn phòng phẩm (in phiếu, báo cáo) | 750.000 |\n| C. Chi phí khác (đi lại, quà cảm ơn) | 4.000.000 |\n\nNếu nhóm áp dụng mức chi phí dự phòng 10% trên tổng kinh phí tạm tính theo đúng quy trình lập dự trù, tổng kinh phí cuối cùng là bao nhiêu?",
    "options": [
      {
        "id": "A",
        "text": "9.500.000 VNĐ"
      },
      {
        "id": "B",
        "text": "9.975.000 VNĐ"
      },
      {
        "id": "C",
        "text": "10.450.000 VNĐ"
      },
      {
        "id": "D",
        "text": "11.400.000 VNĐ"
      }
    ],
    "correctOptionId": "C",
    "explanation": "Đúng (C): Kinh phí tạm tính = 4.750.000 + 750.000 + 4.000.000 = 9.500.000 VNĐ; khoản dự phòng 10% = 950.000 VNĐ; tổng cộng = 10.450.000 VNĐ. Sai: A - quên cộng khoản dự phòng 10%; B - chỉ cộng mức dự phòng 5% (475.000 VNĐ); D - cộng nhầm mức dự phòng 20% (1.900.000 VNĐ). (Nguồn: Bài 7, Mục 3.2, Bảng 7.1)",
    "tags": [
      "du-tru-kinh-phi",
      "chi-phi-du-phong",
      "bang-so-lieu",
      "tinh-toan",
      "test-table"
    ]
  }
];
