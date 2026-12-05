import type { Question } from '../../types/domain';
import { EPIDEMIOLOGY_TEST_QUESTIONS } from './epidemiologyTestQuestions';

export const SEED_QUESTIONS: Question[] = [
  // =========================================================================
  // TOPIC 1: topic-vars-design (22 câu: 7 Easy, 10 Medium, 5 Hard)
  // =========================================================================
  {
    id: 'q-res-01',
    topicId: 'topic-vars-design',
    difficulty: 'easy',
    stem: 'Trong một nghiên cứu đánh giá ảnh hưởng của thời lượng ngủ đến điểm kiểm tra, "điểm kiểm tra" là loại biến nào?',
    options: [
      { id: 'a', text: 'Biến độc lập' },
      { id: 'b', text: 'Biến phụ thuộc' },
      { id: 'c', text: 'Biến định danh' },
      { id: 'd', text: 'Biến hằng số' },
    ],
    correctOptionId: 'b',
    explanation:
      'Biến phụ thuộc (outcome variable) là kết quả được đo lường để xem xét sự thay đổi dưới tác động của biến độc lập (thời lượng ngủ).',
  },
  {
    id: 'q-res-02',
    topicId: 'topic-vars-design',
    difficulty: 'easy',
    stem: 'Nhóm máu theo hệ ABO (A, B, AB, O) thuộc loại thang đo nào sau đây?',
    options: [
      { id: 'a', text: 'Thang đo định danh (Nominal)' },
      { id: 'b', text: 'Thang đo thứ bậc (Ordinal)' },
      { id: 'c', text: 'Thang đo khoảng (Interval)' },
      { id: 'd', text: 'Thang đo tỷ lệ (Ratio)' },
    ],
    correctOptionId: 'a',
    explanation:
      'Nhóm máu ABO chỉ phân loại đối tượng thành các nhóm riêng biệt không có thứ tự lớn bé nên thuộc thang đo định danh.',
  },
  {
    id: 'q-res-03',
    topicId: 'topic-vars-design',
    difficulty: 'easy',
    stem: 'Biến số "mức độ đau" được phân loại thành Không đau, Đau nhẹ, Đau vừa, Đau nặng thuộc loại biến nào?',
    options: [
      { id: 'a', text: 'Biến định lượng liên tục' },
      { id: 'b', text: 'Biến định tính thứ bậc (Ordinal)' },
      { id: 'c', text: 'Biến nhị phân' },
      { id: 'd', text: 'Biến định lượng rời rạc' },
    ],
    correctOptionId: 'b',
    explanation:
      'Các mức độ đau có sự sắp xếp theo thứ tự tăng dần nhưng khoảng cách giữa các mức không đồng đều tuyệt đối, do đó là biến định tính thứ bậc.',
  },
  {
    id: 'q-res-04',
    topicId: 'topic-vars-design',
    difficulty: 'easy',
    stem: 'Thiết kế nghiên cứu nào mô tả tỷ lệ hiện mắc của một bệnh tại một thời điểm duy nhất?',
    options: [
      { id: 'a', text: 'Nghiên cứu cắt ngang (Cross-sectional)' },
      { id: 'b', text: 'Nghiên cứu thuần tập tương lai (Prospective cohort)' },
      { id: 'c', text: 'Thử nghiệm lâm sàng ngẫu nhiên có đối chứng (RCT)' },
      { id: 'd', text: 'Nghiên cứu bệnh - chứng (Case-control)' },
    ],
    correctOptionId: 'a',
    explanation:
      'Nghiên cứu cắt ngang thu thập dữ liệu về yếu tố phơi nhiễm và tình trạng bệnh tại cùng một thời điểm, thích hợp ước lượng tỷ lệ hiện mắc (prevalence).',
  },
  {
    id: 'q-res-05',
    topicId: 'topic-vars-design',
    difficulty: 'easy',
    stem: 'Số lần khám bệnh trong năm của một bệnh nhân (0, 1, 2, 3...) là ví dụ của loại biến nào?',
    options: [
      { id: 'a', text: 'Biến định lượng rời rạc' },
      { id: 'b', text: 'Biến định lượng liên tục' },
      { id: 'c', text: 'Biến định danh' },
      { id: 'd', text: 'Biến nhị phân' },
    ],
    correctOptionId: 'a',
    explanation:
      'Số lần khám bệnh nhận các giá trị nguyên đếm được, không có giá trị thập phân giữa hai số nguyên liên tiếp nên là biến định lượng rời rạc.',
  },
  {
    id: 'q-res-06',
    topicId: 'topic-vars-design',
    difficulty: 'easy',
    stem: 'Trong nghiên cứu khoa học, giả thuyết không (H0) thường phát biểu điều gì?',
    options: [
      { id: 'a', text: 'Không có sự khác biệt hoặc không có mối liên quan giữa các biến đang xét' },
      { id: 'b', text: 'Chắc chắn có mối quan hệ nhân quả trực tiếp' },
      { id: 'c', text: 'Mẫu nghiên cứu không đủ kích thước' },
      { id: 'd', text: 'Phương pháp đo lường có sai số hệ thống' },
    ],
    correctOptionId: 'a',
    explanation:
      'Giả thuyết không (H0) giả định không tồn tại hiệu ứng, sự khác biệt hay mối liên quan trong quần thể; kiểm định thống kê đánh giá bằng chứng để bác bỏ H0.',
  },
  {
    id: 'q-res-07',
    topicId: 'topic-vars-design',
    difficulty: 'easy',
    stem: 'Chiều cao (tính bằng cm) và cân nặng (tính bằng kg) thuộc loại biến số nào?',
    options: [
      { id: 'a', text: 'Biến định tính nhị giá' },
      { id: 'b', text: 'Biến định lượng liên tục' },
      { id: 'c', text: 'Biến định danh' },
      { id: 'd', text: 'Biến thứ bậc' },
    ],
    correctOptionId: 'b',
    explanation:
      'Chiều cao và cân nặng có thể nhận vô số giá trị trong một khoảng đo tùy theo độ chính xác của dụng cụ đo nên là biến định lượng liên tục.',
  },
  {
    id: 'q-res-08',
    topicId: 'topic-vars-design',
    difficulty: 'medium',
    stem: 'Đặc điểm cốt lõi phân biệt nghiên cứu thử nghiệm (Experimental) với nghiên cứu quan sát (Observational) là gì?',
    options: [
      { id: 'a', text: 'Nhà nghiên cứu chủ động phân bổ can thiệp cho đối tượng' },
      { id: 'b', text: 'Cỡ mẫu của nghiên cứu thử nghiệm luôn lớn hơn 1.000 người' },
      { id: 'c', text: 'Nghiên cứu quan sát không bao giờ sử dụng bảng câu hỏi' },
      { id: 'd', text: 'Nghiên cứu thử nghiệm không cần nhóm chứng' },
    ],
    correctOptionId: 'a',
    explanation:
      'Trong nghiên cứu thử nghiệm, nhà nghiên cứu chủ động chỉ định yếu tố can thiệp/phơi nhiễm, còn trong nghiên cứu quan sát chỉ ghi nhận phơi nhiễm tự nhiên.',
  },
  {
    id: 'q-res-09',
    topicId: 'topic-vars-design',
    difficulty: 'medium',
    stem: 'Một nghiên cứu bắt đầu từ hai nhóm: nhóm có bệnh phổi mạn tính và nhóm không bệnh, sau đó hỏi ngược về tiền sử hút thuốc lá. Đây là thiết kế nào?',
    options: [
      { id: 'a', text: 'Nghiên cứu thuần tập tương lai' },
      { id: 'b', text: 'Nghiên cứu bệnh - chứng (Case-control)' },
      { id: 'c', text: 'Nghiên cứu cắt ngang mô tả' },
      { id: 'd', text: 'Thử nghiệm cộng đồng' },
    ],
    correctOptionId: 'b',
    explanation:
      'Nghiên cứu bệnh - chứng chọn đối tượng dựa trên tình trạng kết cục (bệnh/không bệnh) rồi hồi cứu lại yếu tố phơi nhiễm trong quá khứ.',
  },
  {
    id: 'q-res-10',
    topicId: 'topic-vars-design',
    difficulty: 'medium',
    stem: 'Biến gây nhiễu (Confounding variable) cần thỏa mãn đồng thời điều kiện nào sau đây?',
    options: [
      { id: 'a', text: 'Liên quan đến cả yếu tố phơi nhiễm và kết cục, nhưng không nằm trên chuỗi nhân quả trung gian' },
      { id: 'b', text: 'Chỉ liên quan đến kết cục và độc lập hoàn toàn với phơi nhiễm' },
      { id: 'c', text: 'Là hậu quả trực tiếp do yếu tố phơi nhiễm gây ra' },
      { id: 'd', text: 'Chỉ xuất hiện trong nghiên cứu định tính' },
    ],
    correctOptionId: 'a',
    explanation:
      'Biến gây nhiễu vừa liên hệ với phơi nhiễm, vừa là yếu tố nguy cơ của kết cục và không phải là bước trung gian trong cơ chế nhân quả.',
  },
  {
    id: 'q-res-11',
    topicId: 'topic-vars-design',
    difficulty: 'medium',
    stem: 'Mục đích chính của phân nhóm ngẫu nhiên (Randomization) trong thử nghiệm lâm sàng ngẫu nhiên có đối chứng (RCT) là gì?',
    options: [
      { id: 'a', text: 'Loại bỏ hoàn toàn nhu cầu theo dõi đối tượng' },
      { id: 'b', text: 'Phân bố cân bằng các yếu tố gây nhiễu đã biết và chưa biết giữa các nhóm' },
      { id: 'c', text: 'Đảm bảo tất cả bệnh nhân đều nhận thuốc mới' },
      { id: 'd', text: 'Giảm chi phí thu thập số liệu về 0' },
    ],
    correctOptionId: 'b',
    explanation:
      'Phân nhóm ngẫu nhiên giúp các nhóm can thiệp và đối chứng tương đồng nhau về các đặc điểm nền và yếu tố gây nhiễu tiềm ẩn.',
  },
  {
    id: 'q-res-12',
    topicId: 'topic-vars-design',
    difficulty: 'medium',
    stem: 'Trong nghiên cứu bệnh - chứng, thước đo kết hợp phổ biến nhất được sử dụng để ước lượng mối liên quan là gì?',
    options: [
      { id: 'a', text: 'Tỷ suất chênh (Odds Ratio - OR)' },
      { id: 'b', text: 'Nguy cơ quy thuộc quần thể (PAR)' },
      { id: 'c', text: 'Tỷ suất mới mắc tích lũy (Cumulative Incidence)' },
      { id: 'd', text: 'Số ca cần điều trị (NNT)' },
    ],
    correctOptionId: 'a',
    explanation:
      'Do nghiên cứu bệnh - chứng không theo dõi quần thể nguy cơ theo thời gian nên không tính trực tiếp được tỷ suất mới mắc, mà sử dụng Odds Ratio (OR).',
  },
  {
    id: 'q-res-13',
    topicId: 'topic-vars-design',
    difficulty: 'medium',
    stem: 'Hạn chế lớn nhất của nghiên cứu cắt ngang khi muốn kết luận mối quan hệ nhân quả là gì?',
    options: [
      { id: 'a', text: 'Không xác định rõ trình tự thời gian giữa phơi nhiễm và kết cục' },
      { id: 'b', text: 'Thời gian tiến hành luôn kéo dài trên 10 năm' },
      { id: 'c', text: 'Không thể áp dụng cho biến định lượng' },
      { id: 'd', text: 'Chi phí luôn cao hơn thử nghiệm lâm sàng' },
    ],
    correctOptionId: 'a',
    explanation:
      'Vì phơi nhiễm và kết cục được đo cùng lúc, nghiên cứu cắt ngang khó chứng minh phơi nhiễm xuất hiện trước kết cục.',
  },
  {
    id: 'q-res-14',
    topicId: 'topic-vars-design',
    difficulty: 'medium',
    stem: 'Kỹ thuật "làm mù đôi" (Double-blinding) trong thử nghiệm lâm sàng có nghĩa là gì?',
    options: [
      { id: 'a', text: 'Cả người tham gia và người đánh giá/điều trị trực tiếp đều không biết nhóm phân bổ' },
      { id: 'b', text: 'Chỉ nhà thống kê không biết mục tiêu nghiên cứu' },
      { id: 'c', text: 'Bệnh nhân không được thông báo về quyền rút lui khỏi nghiên cứu' },
      { id: 'd', text: 'Nghiên cứu tiến hành song song ở hai bệnh viện' },
    ],
    correctOptionId: 'a',
    explanation:
      'Làm mù đôi giúp hạn chế sai số thông tin và hiệu ứng kỳ vọng từ cả phía người tham gia lẫn người đánh giá kết cục.',
  },
  {
    id: 'q-res-15',
    topicId: 'topic-vars-design',
    difficulty: 'medium',
    stem: 'Thiết kế nghiên cứu quan sát nào phù hợp nhất để nghiên cứu các bệnh rất hiếm gặp?',
    options: [
      { id: 'a', text: 'Nghiên cứu bệnh - chứng (Case-control)' },
      { id: 'b', text: 'Nghiên cứu thuần tập tương lai trên cộng đồng chung' },
      { id: 'c', text: 'Nghiên cứu cắt ngang mẫu nhỏ' },
      { id: 'd', text: 'Thử nghiệm can thiệp cộng đồng' },
    ],
    correctOptionId: 'a',
    explanation:
      'Nghiên cứu bệnh - chứng bắt đầu từ các ca bệnh đã được chẩn đoán nên tiết kiệm thời gian và cỡ mẫu khi nghiên cứu bệnh hiếm.',
  },
  {
    id: 'q-res-16',
    topicId: 'topic-vars-design',
    difficulty: 'medium',
    stem: 'Khi bệnh nhân mắc bệnh có xu hướng nhớ kỹ hơn về các phơi nhiễm trong quá khứ so với nhóm chứng khỏe mạnh, loại sai số nào đang xảy ra?',
    options: [
      { id: 'a', text: 'Sai số nhớ lại (Recall bias)' },
      { id: 'b', text: 'Sai số mất dấu theo dõi (Attrition bias)' },
      { id: 'c', text: 'Sai số chọn mẫu ngẫu nhiên' },
      { id: 'd', text: 'Sai số công bố (Publication bias)' },
    ],
    correctOptionId: 'a',
    explanation:
      'Recall bias là một dạng sai số thông tin hay gặp trong nghiên cứu bệnh - chứng khi mức độ chính xác của trí nhớ khác nhau giữa nhóm bệnh và nhóm chứng.',
  },
  {
    id: 'q-res-17',
    topicId: 'topic-vars-design',
    difficulty: 'medium',
    stem: 'Giá trị của độ tin cậy (Reliability) trong đo lường khoa học phản ánh điều gì?',
    options: [
      { id: 'a', text: 'Mức độ nhất quán, lặp lại của kết quả khi đo nhiều lần trong điều kiện tương đương' },
      { id: 'b', text: 'Mức độ đo đúng bản chất khái niệm cần đo' },
      { id: 'c', text: 'Tốc độ nhập liệu của điều tra viên' },
      { id: 'd', text: 'Tỷ lệ phản hồi của bảng hỏi' },
    ],
    correctOptionId: 'a',
    explanation:
      'Độ tin cậy (Reliability) đánh giá tính ổn định và nhất quán của phép đo, khác với giá trị/độ chính xác (Validity) là mức độ đo đúng cái cần đo.',
  },
  {
    id: 'q-res-18',
    topicId: 'topic-vars-design',
    difficulty: 'hard',
    stem: 'Trong phân tích dữ liệu thử nghiệm lâm sàng ngẫu nhiên (RCT), nguyên tắc "Intention-to-Treat" (ITT) yêu cầu điều gì?',
    options: [
      { id: 'a', text: 'Phân tích tất cả đối tượng theo đúng nhóm ban đầu họ được phân bổ ngẫu nhiên, bất kể mức độ tuân thủ thực tế' },
      { id: 'b', text: 'Chỉ phân tích những bệnh nhân uống đủ 100% liều thuốc' },
      { id: 'c', text: 'Chuyển những bệnh nhân không tuân thủ sang nhóm chứng để phân tích' },
      { id: 'd', text: 'Loại bỏ toàn bộ bệnh nhân có tác dụng phụ trước khi tính p-value' },
    ],
    correctOptionId: 'a',
    explanation:
      'Phân tích theo nguyên tắc Intention-to-Treat giúp bảo toàn lợi ích cân bằng của quá trình phân nhóm ngẫu nhiên và phản ánh hiệu quả thực tế ngoài lâm sàng.',
  },
  {
    id: 'q-res-19',
    topicId: 'topic-vars-design',
    difficulty: 'hard',
    stem: 'Vì sao KHÔNG nên hiệu chỉnh (adjust) theo một biến trung gian (Mediator) khi mục tiêu là ước lượng tác động toàn phần (Total effect) của phơi nhiễm lên kết cục?',
    options: [
      { id: 'a', text: 'Vì hiệu chỉnh biến trung gian sẽ chặn một phần đường nhân quả và làm sai lệch ước lượng tác động toàn phần' },
      { id: 'b', text: 'Vì biến trung gian luôn là biến định danh không đưa vào hồi quy được' },
      { id: 'c', text: 'Vì phần mềm thống kê không cho phép thêm quá 2 biến vào mô hình' },
      { id: 'd', text: 'Vì biến trung gian luôn làm tăng p-value lên trên 0,5' },
    ],
    correctOptionId: 'a',
    explanation:
      'Biến trung gian nằm trên con đường nhân quả từ phơi nhiễm đến kết cục; việc hiệu chỉnh nó sẽ loại bỏ hiệu ứng gián tiếp, gây thiên lệch (overadjustment bias).',
  },
  {
    id: 'q-res-20',
    topicId: 'topic-vars-design',
    difficulty: 'hard',
    stem: 'Phân biệt chính xác giữa "Hiệu chỉnh biến gây nhiễu" và "Tương tác / Thay đổi hiệu ứng (Effect modification)" là gì?',
    options: [
      { id: 'a', text: 'Gây nhiễu là sai lệch cần loại bỏ; thay đổi hiệu ứng là hiện tượng sinh học/thực tế cần mô tả riêng theo từng tầng' },
      { id: 'b', text: 'Cả hai đều là sai số đo lường do cân đo không chuẩn' },
      { id: 'c', text: 'Thay đổi hiệu ứng luôn bị loại bỏ hoàn toàn bằng phân nhóm ngẫu nhiên' },
      { id: 'd', text: 'Gây nhiễu chỉ xảy ra với biến liên tục, còn thay đổi hiệu ứng chỉ xảy ra với biến nhị phân' },
    ],
    correctOptionId: 'a',
    explanation:
      'Confounding là nhiễu cần kiểm soát, trong khi Effect modification phản ánh tác động của phơi nhiễm thực sự khác nhau giữa các phân nhóm (ví dụ theo giới tính hoặc tuổi) nên cần báo cáo theo từng tầng.',
  },
  {
    id: 'q-res-21',
    topicId: 'topic-vars-design',
    difficulty: 'hard',
    stem: 'Trong nghiên cứu thuần tập (Cohort) kéo dài 5 năm, nếu nhóm phơi nhiễm bị mất dấu theo dõi nhiều hơn hẳn ở những người có tình trạng sức khỏe xấu, nguy cơ lớn nhất là gì?',
    options: [
      { id: 'a', text: 'Sai số chọn do mất dấu theo dõi khác biệt (Differential loss to follow-up) làm ước lượng nguy cơ bị sai lệch' },
      { id: 'b', text: 'Tăng tính giá trị ngoại suy của nghiên cứu' },
      { id: 'c', text: 'Chuyển nghiên cứu thuần tập thành thử nghiệm mù đôi' },
      { id: 'd', text: 'Giảm sai số loại I về 0' },
    ],
    correctOptionId: 'a',
    explanation:
      'Mất dấu theo dõi có liên quan đồng thời đến cả phơi nhiễm và nguy cơ xảy ra kết cục tạo ra sai số chọn nghiêm trọng, thường làm đánh giá thấp nguy cơ thực ở nhóm phơi nhiễm.',
  },
  {
    id: 'q-res-22',
    topicId: 'topic-vars-design',
    difficulty: 'hard',
    stem: 'Một nghiên cứu dùng tỷ lệ tử vong tại bệnh viện chuyên khoa tuyến cuối để suy ra tỷ lệ tử vong của toàn bộ cộng đồng đang mắc sai số nào rõ rệt nhất?',
    options: [
      { id: 'a', text: 'Sai số chọn bệnh viện (Berkson / Referral bias) làm giảm giá trị ngoại suy' },
      { id: 'b', text: 'Sai số đo lường do công cụ thiếu độ tin cậy' },
      { id: 'c', text: 'Hiệu ứng Hawthorne do bệnh nhân thay đổi hành vi' },
      { id: 'd', text: 'Sai số làm tròn thập phân' },
    ],
    correctOptionId: 'a',
    explanation:
      'Bệnh nhân tại bệnh viện tuyến cuối thường nặng hơn mặt bằng chung cộng đồng, dẫn tới sai số chọn và hạn chế khả năng suy rộng (external validity).',
  },

  // =========================================================================
  // TOPIC 2: topic-excel-data (22 câu: 7 Easy, 10 Medium, 5 Hard)
  // =========================================================================
  {
    id: 'q-inf-01',
    topicId: 'topic-excel-data',
    difficulty: 'easy',
    stem: 'Trong bảng tính (Excel / Google Sheets), ký hiệu nào dùng để cố định cả cột và dòng cho một địa chỉ ô (tham chiếu tuyệt đối)?',
    options: [
      { id: 'a', text: '$A$1' },
      { id: 'b', text: 'A$1' },
      { id: 'c', text: '#A#1' },
      { id: 'd', text: '@A@1' },
    ],
    correctOptionId: 'a',
    explanation:
      'Dấu $ đặt trước cả chữ cái cột và số dòng ($A$1) giúp giữ nguyên tham chiếu khi sao chép công thức sang các ô khác.',
  },
  {
    id: 'q-inf-02',
    topicId: 'topic-excel-data',
    difficulty: 'easy',
    stem: 'Hàm nào dùng để tính trung bình cộng của một vùng dữ liệu số trong bảng tính?',
    options: [
      { id: 'a', text: 'AVERAGE' },
      { id: 'b', text: 'COUNT' },
      { id: 'c', text: 'MEDIAN' },
      { id: 'd', text: 'SUM' },
    ],
    correctOptionId: 'a',
    explanation:
      'AVERAGE tính trung bình cộng của các giá trị số trong vùng chọn; MEDIAN tính trung vị còn COUNT đếm ô chứa số.',
  },
  {
    id: 'q-inf-03',
    topicId: 'topic-excel-data',
    difficulty: 'easy',
    stem: 'Hàm TRIM("  Nguyễn   Văn   A  ") trả về kết quả nào?',
    options: [
      { id: 'a', text: '"Nguyễn Văn A"' },
      { id: 'b', text: '"NguyễnVănA"' },
      { id: 'c', text: '"  Nguyễn Văn A"' },
      { id: 'd', text: 'Lỗi #VALUE!' },
    ],
    correctOptionId: 'a',
    explanation:
      'Hàm TRIM loại bỏ khoảng trắng thừa ở đầu, cuối chuỗi và rút gọn nhiều khoảng trắng liên tiếp giữa các từ thành một khoảng trắng duy nhất.',
  },
  {
    id: 'q-inf-04',
    topicId: 'topic-excel-data',
    difficulty: 'easy',
    stem: 'Sự khác biệt cơ bản giữa hàm COUNT và hàm COUNTA là gì?',
    options: [
      { id: 'a', text: 'COUNT chỉ đếm ô chứa giá trị số; COUNTA đếm mọi ô không trống' },
      { id: 'b', text: 'COUNT đếm chuỗi văn bản; COUNTA chỉ đếm ngày tháng' },
      { id: 'c', text: 'COUNT đếm ô rỗng; COUNTA đếm ô chứa công thức lỗi' },
      { id: 'd', text: 'Hai hàm cho kết quả hoàn toàn giống nhau trong mọi trường hợp' },
    ],
    correctOptionId: 'a',
    explanation:
      'COUNT chỉ tính các ô có kiểu dữ liệu số (bao gồm ngày tháng dạng số), còn COUNTA đếm tất cả các ô không rỗng kể cả văn bản.',
  },
  {
    id: 'q-inf-05',
    topicId: 'topic-excel-data',
    difficulty: 'easy',
    stem: 'Lỗi #DIV/0! xuất hiện trong ô bảng tính khi nào?',
    options: [
      { id: 'a', text: 'Công thức thực hiện phép chia cho 0 hoặc cho ô đang rỗng' },
      { id: 'b', text: 'Độ rộng cột quá nhỏ để hiển thị số' },
      { id: 'c', text: 'Tên hàm bị gõ sai chính tả' },
      { id: 'd', text: 'Hàm tra cứu không tìm thấy giá trị khớp' },
    ],
    correctOptionId: 'a',
    explanation:
      '#DIV/0! là lỗi chia cho 0 (hoặc tham chiếu đến ô trống có giá trị tính toán bằng 0).',
  },
  {
    id: 'q-inf-06',
    topicId: 'topic-excel-data',
    difficulty: 'easy',
    stem: 'Tính năng Data Validation (Xác thực dữ liệu) trong bảng tính chủ yếu dùng để làm gì?',
    options: [
      { id: 'a', text: 'Giới hạn loại dữ liệu hoặc danh sách giá trị hợp lệ được phép nhập vào ô' },
      { id: 'b', text: 'Tự động vẽ biểu đồ tròn từ bảng số liệu' },
      { id: 'c', text: 'Mã hóa tệp bảng tính bằng mật khẩu RSA' },
      { id: 'd', text: 'Tăng tốc độ mở tệp lớn' },
    ],
    correctOptionId: 'a',
    explanation:
      'Data Validation giúp kiểm soát chất lượng nhập liệu ngay từ đầu (ví dụ: chỉ cho nhập điểm từ 0 đến 10 hoặc chọn mã lớp từ danh sách).',
  },
  {
    id: 'q-inf-07',
    topicId: 'topic-excel-data',
    difficulty: 'easy',
    stem: 'Công cụ nào giúp tổng hợp, nhóm và tạo bảng chéo nhanh từ hàng nghìn dòng dữ liệu thô mà không cần viết nhiều công thức thủ công?',
    options: [
      { id: 'a', text: 'Pivot Table' },
      { id: 'b', text: 'Freeze Panes' },
      { id: 'c', text: 'Conditional Formatting' },
      { id: 'd', text: 'Find & Replace' },
    ],
    correctOptionId: 'a',
    explanation:
      'Pivot Table cho phép kéo thả các trường dữ liệu để nhóm, đếm, tính tổng, tính trung bình và tạo bảng chéo linh hoạt.',
  },
  {
    id: 'q-inf-08',
    topicId: 'topic-excel-data',
    difficulty: 'medium',
    stem: 'Khi dùng hàm VLOOKUP(lookup_value, table_array, col_index_num, FALSE), tham số FALSE mang ý nghĩa gì?',
    options: [
      { id: 'a', text: 'Yêu cầu tìm kiếm khớp chính xác hoàn toàn (Exact match)' },
      { id: 'b', text: 'Cho phép tìm kiếm từ phải sang trái' },
      { id: 'c', text: 'Bỏ qua lỗi #N/A và tự trả về 0' },
      { id: 'd', text: 'Sắp xếp lại bảng nguồn theo thứ tự giảm dần' },
    ],
    correctOptionId: 'a',
    explanation:
      'Tham số cuối bằng FALSE (hoặc 0) buộc VLOOKUP tìm chính xác giá trị khóa thay vì dò gần đúng.',
  },
  {
    id: 'q-inf-09',
    topicId: 'topic-excel-data',
    difficulty: 'medium',
    stem: 'Ưu điểm nổi bật của cặp hàm INDEX + MATCH hoặc XLOOKUP so với VLOOKUP truyền thống là gì?',
    options: [
      { id: 'a', text: 'Có thể tra cứu linh hoạt khi cột trả về nằm bên trái cột khóa và không bị hỏng khi chèn thêm cột' },
      { id: 'b', text: 'Không cần chỉ định vùng dữ liệu tra cứu' },
      { id: 'c', text: 'Chỉ hoạt động với dữ liệu kiểu số nguyên' },
      { id: 'd', text: 'Tự động xóa các dòng bị trùng trong bảng gốc' },
    ],
    correctOptionId: 'a',
    explanation:
      'VLOOKUP bắt buộc cột khóa nằm ngoài cùng bên trái và phụ thuộc chỉ số cột cố định, còn INDEX/MATCH hoặc XLOOKUP tra cứu hai chiều và bền vững khi cấu trúc cột thay đổi.',
  },
  {
    id: 'q-inf-10',
    topicId: 'topic-excel-data',
    difficulty: 'medium',
    stem: 'Để đếm số sinh viên thuộc lớp "YK24A" VÀ có điểm >= 8, hàm nào phù hợp nhất?',
    options: [
      { id: 'a', text: 'COUNTIFS' },
      { id: 'b', text: 'COUNTIF' },
      { id: 'c', text: 'SUMIF' },
      { id: 'd', text: 'COUNTA' },
    ],
    correctOptionId: 'a',
    explanation:
      'COUNTIFS hỗ trợ đếm theo nhiều điều kiện đồng thời (AND), trong khi COUNTIF chỉ nhận một cặp vùng – điều kiện.',
  },
  {
    id: 'q-inf-11',
    topicId: 'topic-excel-data',
    difficulty: 'medium',
    stem: 'Vì sao khi nhập danh sách mã sinh viên bắt đầu bằng số 0 (ví dụ "00124") vào bảng tính mà không định dạng Text, số 0 ở đầu bị mất?',
    options: [
      { id: 'a', text: 'Bảng tính tự diễn giải chuỗi toàn chữ số là kiểu số (Number) nên lược bỏ số 0 vô nghĩa ở đầu' },
      { id: 'b', text: 'Tệp bị lỗi phông chữ tiếng Việt' },
      { id: 'c', text: 'Ô vượt quá giới hạn 5 ký tự' },
      { id: 'd', text: 'Do chế độ AutoSave làm tròn số' },
    ],
    correctOptionId: 'a',
    explanation:
      'Để giữ nguyên số 0 ở đầu cho mã định danh hoặc số điện thoại, cần định dạng ô là Text hoặc thêm dấu nháy đơn (\') trước giá trị.',
  },
  {
    id: 'q-inf-12',
    topicId: 'topic-excel-data',
    difficulty: 'medium',
    stem: 'Khi xử lý tệp CSV xuất từ hệ thống có chứa tiếng Việt có dấu, lỗi hiển thị chữ bị vỡ (mojibake) thường do nguyên nhân nào?',
    options: [
      { id: 'a', text: 'Mở tệp UTF-8 bằng bảng mã không tương thích (như Windows-1252/ANSI) thay vì chọn UTF-8 khi nhập dữ liệu' },
      { id: 'b', text: 'Số lượng cột vượt quá 10 cột' },
      { id: 'c', text: 'Dấu phẩy bị thay bằng dấu cách' },
      { id: 'd', text: 'Máy tính không kết nối Internet' },
    ],
    correctOptionId: 'a',
    explanation:
      'CSV là tệp văn bản thuần; nếu không chỉ định mã hóa UTF-8 (hoặc UTF-8 BOM), phần mềm bảng tính có thể đọc nhầm bảng mã và làm hỏng dấu tiếng Việt.',
  },
  {
    id: 'q-inf-13',
    topicId: 'topic-excel-data',
    difficulty: 'medium',
    stem: 'Hàm IFERROR(VLOOKUP(...), "Chưa có dữ liệu") có tác dụng gì?',
    options: [
      { id: 'a', text: 'Trả về chuỗi "Chưa có dữ liệu" nếu công thức VLOOKUP phát sinh bất kỳ lỗi nào như #N/A' },
      { id: 'b', text: 'Tự động sửa lỗi chính tả trong bảng tra cứu' },
      { id: 'c', text: 'Bỏ qua giá trị 0 trong phép tính trung bình' },
      { id: 'd', text: 'Xóa các dòng có lỗi khỏi bảng tính' },
    ],
    correctOptionId: 'a',
    explanation:
      'IFERROR bọc biểu thức và thay thế mã lỗi bằng giá trị dự phòng thân thiện, giúp báo cáo sạch sẽ và không làm lan truyền lỗi sang các công thức tổng hợp.',
  },
  {
    id: 'q-inf-14',
    topicId: 'topic-excel-data',
    difficulty: 'medium',
    stem: 'Trong tổ chức bảng dữ liệu sạch (Tidy data) phục vụ phân tích thống kê, quy tắc nào sau đây là ĐÚNG?',
    options: [
      { id: 'a', text: 'Mỗi cột là một biến số, mỗi hàng là một quan sát và không gộp ô (Merge cells) trong vùng dữ liệu thô' },
      { id: 'b', text: 'Nên gộp ô tiêu đề nhiều tầng và chèn dòng tổng phụ xen giữa dữ liệu thô' },
      { id: 'c', text: 'Lưu cả đơn vị đo (như "65 kg") chung với con số trong cùng một ô để dễ tính trung bình' },
      { id: 'd', text: 'Dùng màu nền ô để phân nhóm thay vì tạo cột phân loại riêng' },
    ],
    correctOptionId: 'a',
    explanation:
      'Dữ liệu dạng Tidy (1 biến/cột, 1 quan sát/hàng, không gộp ô, tách giá trị số khỏi đơn vị) giúp Pivot Table và các phần mềm thống kê đọc chính xác.',
  },
  {
    id: 'q-inf-15',
    topicId: 'topic-excel-data',
    difficulty: 'medium',
    stem: 'Khi so sánh hai cột email để phát hiện trùng lặp, vì sao cần kết hợp hàm LOWER và TRIM trước khi đối chiếu?',
    options: [
      { id: 'a', text: 'Để chuẩn hóa chữ hoa/thường và loại bỏ khoảng trắng thừa ở đầu/cuối tránh bỏ sót bản ghi trùng' },
      { id: 'b', text: 'Để tự động gửi email xác minh tới người dùng' },
      { id: 'c', text: 'Để chuyển đổi email thành địa chỉ IP' },
      { id: 'd', text: 'Để tách tên miền khỏi phần tên người dùng' },
    ],
    correctOptionId: 'a',
    explanation:
      'Hai chuỗi "SV01@Example.test " và "sv01@example.test" đại diện cùng một email nhưng dễ bị so sánh lệch nếu không trim khoảng trắng và chuyển về chữ thường.',
  },
  {
    id: 'q-inf-16',
    topicId: 'topic-excel-data',
    difficulty: 'medium',
    stem: 'Công thức =SUMIFS(C2:C100, A2:A100, "YK24A", B2:B100, ">0") thực hiện việc gì?',
    options: [
      { id: 'a', text: 'Tính tổng cột C cho các dòng đồng thời có cột A bằng "YK24A" và cột B lớn hơn 0' },
      { id: 'b', text: 'Tính tổng cột A khi cột C bằng "YK24A"' },
      { id: 'c', text: 'Đếm số dòng có cột C lớn hơn 0' },
      { id: 'd', text: 'Tính trung bình cột C theo từng lớp' },
    ],
    correctOptionId: 'a',
    explanation:
      'Trong SUMIFS, đối số đầu tiên luôn là vùng cần tính tổng (sum_range), theo sau là các cặp vùng điều kiện và điều kiện.',
  },
  {
    id: 'q-inf-17',
    topicId: 'topic-excel-data',
    difficulty: 'medium',
    stem: 'Loại biểu đồ nào thích hợp nhất để biểu diễn xu hướng thay đổi của một chỉ số liên tục theo thời gian (ví dụ điểm trung bình qua 12 tuần)?',
    options: [
      { id: 'a', text: 'Biểu đồ đường (Line chart)' },
      { id: 'b', text: 'Biểu đồ tròn (Pie chart)' },
      { id: 'c', text: 'Biểu đồ radar' },
      { id: 'd', text: 'Biểu đồ hình phễu (Funnel chart)' },
    ],
    correctOptionId: 'a',
    explanation:
      'Biểu đồ đường nhấn mạnh diễn biến liên tục và xu hướng tăng/giảm theo trục thời gian, trong khi biểu đồ tròn chỉ phù hợp biểu diễn tỷ trọng tại một thời điểm.',
  },
  {
    id: 'q-inf-18',
    topicId: 'topic-excel-data',
    difficulty: 'hard',
    stem: 'Khi bảng điểm có một vài giá trị ngoại lai cực đoan (outliers rất thấp do bỏ thi = 0), chỉ số vị trí nào phản ánh mức điểm điển hình của lớp ổn định hơn?',
    options: [
      { id: 'a', text: 'Trung vị (MEDIAN) kết hợp khoảng tứ phân vị (IQR)' },
      { id: 'b', text: 'Trung bình cộng (AVERAGE) kết hợp khoảng biến thiên (MAX - MIN)' },
      { id: 'c', text: 'Tổng điểm (SUM)' },
      { id: 'd', text: 'Phương sai mẫu (VAR.S)' },
    ],
    correctOptionId: 'a',
    explanation:
      'Trung vị và IQR ít chịu ảnh hưởng bởi các giá trị ngoại lai cực đoan hơn hẳn so với trung bình cộng và độ lệch chuẩn.',
  },
  {
    id: 'q-inf-19',
    topicId: 'topic-excel-data',
    difficulty: 'hard',
    stem: 'Rủi ro bảo mật nào có thể phát sinh nếu xuất dữ liệu người dùng nhập tự do (như tên bắt đầu bằng "=", "+", "-", "@") thẳng ra tệp CSV để mở bằng Excel?',
    options: [
      { id: 'a', text: 'CSV / Formula Injection khiến phần mềm bảng tính diễn giải ô văn bản thành công thức thực thi' },
      { id: 'b', text: 'Tệp CSV tự động chuyển thành tệp PDF' },
      { id: 'c', text: 'Mất hoàn toàn dòng tiêu đề của bảng' },
      { id: 'd', text: 'Không thể sắp xếp lại các cột trong Excel' },
    ],
    correctOptionId: 'a',
    explanation:
      'CSV Injection xảy ra khi dữ liệu chưa được vô hiệu hóa ký tự mở đầu công thức (=, +, -, @), khiến bảng tính cố thực thi công thức khi người quản trị mở tệp.',
  },
  {
    id: 'q-inf-20',
    topicId: 'topic-excel-data',
    difficulty: 'hard',
    stem: 'Khi sao chép công thức =B$2*$A3 từ ô C3 sang ô E5 (dịch sang phải 2 cột và xuống dưới 2 hàng), công thức tại E5 trở thành gì?',
    options: [
      { id: 'a', text: '=D$2*$A5' },
      { id: 'b', text: '=B$4*$C5' },
      { id: 'c', text: '=D$4*$C5' },
      { id: 'd', text: '=B$2*$A3' },
    ],
    correctOptionId: 'a',
    explanation:
      'Trong B$2, cột B là tương đối (dịch +2 cột thành D) còn hàng 2 cố định ($2). Trong $A3, cột A cố định ($A) còn hàng 3 tương đối (dịch +2 hàng thành 5). Kết quả là =D$2*$A5.',
  },
  {
    id: 'q-inf-21',
    topicId: 'topic-excel-data',
    difficulty: 'hard',
    stem: 'Hàm VLOOKUP vẫn trả về #N/A dù mắt thường thấy mã sinh viên "24001" xuất hiện trong cả hai bảng. Nguyên nhân kỹ thuật thường gặp nhất là gì?',
    options: [
      { id: 'a', text: 'Một bên lưu kiểu Number (24001) còn bên kia lưu kiểu Text ("24001") hoặc có khoảng trắng ẩn' },
      { id: 'b', text: 'Phông chữ ở hai cột khác nhau' },
      { id: 'c', text: 'Hai bảng nằm trên hai trang tính khác nhau' },
      { id: 'd', text: 'Cột mã sinh viên có căn lề trái' },
    ],
    correctOptionId: 'a',
    explanation:
      'VLOOKUP phân biệt kiểu dữ liệu Number và Text, cũng như ký tự trắng ẩn (space, NBSP), dẫn đến không khớp chính xác dù nhìn bên ngoài giống hệt nhau.',
  },
  {
    id: 'q-inf-22',
    topicId: 'topic-excel-data',
    difficulty: 'hard',
    stem: 'Trong phân tích dữ liệu lớn trên bảng tính, vì sao lạm dụng quá nhiều hàm "volatile" (như INDIRECT, OFFSET, NOW) trong hàng chục nghìn ô lại gây chậm nghiêm trọng?',
    options: [
      { id: 'a', text: 'Các hàm volatile buộc tính toán lại toàn bộ cây phụ thuộc mỗi khi bất kỳ ô nào trong sổ làm việc thay đổi' },
      { id: 'b', text: 'Các hàm này luôn gửi dữ liệu qua mạng để tính trên máy chủ' },
      { id: 'c', text: 'Các hàm này tự động chuyển đổi định dạng tệp sang XML nén' },
      { id: 'd', text: 'Các hàm này không tương thích với tham chiếu tuyệt đối' },
    ],
    correctOptionId: 'a',
    explanation:
      'Hàm volatile luôn bị đánh dấu cần tính lại ở mỗi lần cập nhật bất kỳ ô nào, làm tăng đột biến tải CPU so với hàm không volatile như INDEX.',
  },

  // =========================================================================
  // TOPIC 3: topic-cell-bio (22 câu: 7 Easy, 10 Medium, 5 Hard)
  // =========================================================================
  {
    id: 'q-bio-01',
    topicId: 'topic-cell-bio',
    difficulty: 'easy',
    stem: 'Bào quan nào được xem là trung tâm sản xuất phần lớn năng lượng ATP cho tế bào nhân thực thông qua hô hấp hiếu khí?',
    options: [
      { id: 'a', text: 'Ti thể (Mitochondria)' },
      { id: 'b', text: 'Bộ máy Golgi' },
      { id: 'c', text: 'Lysosome' },
      { id: 'd', text: 'Trung thể' },
    ],
    correctOptionId: 'a',
    explanation:
      'Ti thể là nơi diễn ra chu trình Krebs và chuỗi chuyền electron – phosphoryl hóa oxy hóa, tạo phần lớn ATP cho tế bào nhân thực.',
  },
  {
    id: 'q-bio-02',
    topicId: 'topic-cell-bio',
    difficulty: 'easy',
    stem: 'Thành phần cấu trúc cơ bản tạo nên khung kép của màng sinh chất là gì?',
    options: [
      { id: 'a', text: 'Lớp kép phospholipid' },
      { id: 'b', text: 'Chuỗi cellulose tinh khiết' },
      { id: 'c', text: 'Mạng lưới glycogen' },
      { id: 'd', text: 'Các phân tử DNA mạch kép' },
    ],
    correctOptionId: 'a',
    explanation:
      'Màng sinh chất có cấu trúc khảm lỏng với nền tảng là lớp kép phospholipid (đầu ưa nước hướng ra ngoài và vào bào tương, đuôi kỵ nước quay vào nhau).',
  },
  {
    id: 'q-bio-03',
    topicId: 'topic-cell-bio',
    difficulty: 'easy',
    stem: 'Ribosome thực hiện chức năng sinh học chính nào trong tế bào?',
    options: [
      { id: 'a', text: 'Tổng hợp chuỗi polypeptide (dịch mã tạo protein)' },
      { id: 'b', text: 'Phân hủy bào quan già cỗi' },
      { id: 'c', text: 'Nhân đôi DNA trong nhân' },
      { id: 'd', text: 'Dự trữ tinh bột' },
    ],
    correctOptionId: 'a',
    explanation:
      'Ribosome đọc mã di truyền trên mRNA và lắp ghép các amino acid tương ứng thành chuỗi polypeptide.',
  },
  {
    id: 'q-bio-04',
    topicId: 'topic-cell-bio',
    difficulty: 'easy',
    stem: 'Sự khuếch tán của các phân tử nước qua màng bán thấm từ nơi có thế nước cao (nhược trương) sang nơi có thế nước thấp (ưu trương) gọi là gì?',
    options: [
      { id: 'a', text: 'Thẩm thấu (Osmosis)' },
      { id: 'b', text: 'Thực bào (Phagocytosis)' },
      { id: 'c', text: 'Xuất bào (Exocytosis)' },
      { id: 'd', text: 'Vận chuyển chủ động sơ cấp' },
    ],
    correctOptionId: 'a',
    explanation:
      'Thẩm thấu là hình thức vận chuyển thụ động đặc thù của nước qua màng bán thấm theo gradient thế nước, không tiêu tốn ATP.',
  },
  {
    id: 'q-bio-05',
    topicId: 'topic-cell-bio',
    difficulty: 'easy',
    stem: 'Bào quan nào chứa nhiều enzyme thủy phân hoạt động mạnh ở môi trường acid (pH ~4,5–5) để tiêu hóa nội bào?',
    options: [
      { id: 'a', text: 'Lysosome' },
      { id: 'b', text: 'Lưới nội chất trơn' },
      { id: 'c', text: 'Nhân con' },
      { id: 'd', text: 'Ribosome tự do' },
    ],
    correctOptionId: 'a',
    explanation:
      'Lysosome chứa các enzyme thủy phân acid giúp phân giải đại phân tử, vi sinh vật thực bào và các bào quan hư hỏng (tự thực).',
  },
  {
    id: 'q-bio-06',
    topicId: 'topic-cell-bio',
    difficulty: 'easy',
    stem: 'Giai đoạn đường phân (Glycolysis) trong hô hấp tế bào diễn ra ở vị trí nào?',
    options: [
      { id: 'a', text: 'Bào tương (Cytosol)' },
      { id: 'b', text: 'Chất nền ti thể' },
      { id: 'c', text: 'Màng trong ti thể' },
      { id: 'd', text: 'Trong lòng bộ máy Golgi' },
    ],
    correctOptionId: 'a',
    explanation:
      'Đường phân xảy ra trong bào tương, phân giải 1 phân tử glucose thành 2 phân tử pyruvate mà không cần oxy trực tiếp.',
  },
  {
    id: 'q-bio-07',
    topicId: 'topic-cell-bio',
    difficulty: 'easy',
    stem: 'Điểm khác biệt cơ bản giữa tế bào nhân sơ (Prokaryote) và tế bào nhân thực (Eukaryote) là gì?',
    options: [
      { id: 'a', text: 'Tế bào nhân sơ không có màng nhân bao bọc vật chất di truyền và không có bào quan có màng' },
      { id: 'b', text: 'Tế bào nhân sơ không có ribosome' },
      { id: 'c', text: 'Tế bào nhân sơ không có màng sinh chất' },
      { id: 'd', text: 'Tế bào nhân thực không có DNA' },
    ],
    correctOptionId: 'a',
    explanation:
      'Tế bào nhân sơ có DNA nằm ở vùng nhân chưa có màng bao và thiếu hệ thống bào quan có màng, nhưng vẫn có màng sinh chất và ribosome 70S.',
  },
  {
    id: 'q-bio-08',
    topicId: 'topic-cell-bio',
    difficulty: 'medium',
    stem: 'Điều gì xảy ra khi đặt tế bào hồng cầu người vào dung dịch muối NaCl ưu trương (nồng độ cao hơn 0,9%)?',
    options: [
      { id: 'a', text: 'Nước di chuyển từ trong tế bào ra ngoài khiến hồng cầu bị co nhăn lại' },
      { id: 'b', text: 'Nước ồ ạt đi vào trong làm hồng cầu trương phồng và vỡ (tan máu)' },
      { id: 'c', text: 'Thể tích hồng cầu không thay đổi' },
      { id: 'd', text: 'Hồng cầu thực hiện nguyên phân ngay lập tức' },
    ],
    correctOptionId: 'a',
    explanation:
      'Trong môi trường ưu trương, nồng độ chất tan bên ngoài cao hơn bên trong nên nước thẩm thấu ra ngoài, gây hiện tượng teo/co nhăn hồng cầu.',
  },
  {
    id: 'q-bio-09',
    topicId: 'topic-cell-bio',
    difficulty: 'medium',
    stem: 'Bơm Na+/K+-ATPase trên màng tế bào động vật vận chuyển các ion theo tỷ lệ và chiều nào cho mỗi phân tử ATP thủy phân?',
    options: [
      { id: 'a', text: 'Đưa 3 ion Na+ ra ngoài tế bào và đưa 2 ion K+ vào trong tế bào' },
      { id: 'b', text: 'Đưa 2 ion Na+ vào trong và 3 ion K+ ra ngoài' },
      { id: 'c', text: 'Đưa 3 ion Na+ và 2 ion K+ cùng vào trong tế bào' },
      { id: 'd', text: 'Khuếch tán thụ động Na+ và K+ theo chiều gradient nồng độ' },
    ],
    correctOptionId: 'a',
    explanation:
      'Bơm Na+/K+-ATPase vận chuyển chủ động ngược chiều gradient nồng độ: 3 Na+ ra ngoài và 2 K+ vào trong, góp phần duy trì điện thế màng nghỉ.',
  },
  {
    id: 'q-bio-10',
    topicId: 'topic-cell-bio',
    difficulty: 'medium',
    stem: 'Lưới nội chất hạt (RER) và bộ máy Golgi phối hợp chặt chẽ nhất trong quá trình nào sau đây?',
    options: [
      { id: 'a', text: 'Tổng hợp, biến đổi (gắn đường/gấp cuộn), phân loại và đóng gói protein tiết hoặc protein màng' },
      { id: 'b', text: 'Tổng hợp ATP qua chuỗi chuyền electron' },
      { id: 'c', text: 'Phân ly nhiễm sắc thể ở kỳ sau nguyên phân' },
      { id: 'd', text: 'Quang hợp tạo glucose' },
    ],
    correctOptionId: 'a',
    explanation:
      'Protein tiết được tổng hợp tại lưới nội chất hạt, vận chuyển qua túi tiết sang bộ máy Golgi để hoàn thiện cấu trúc và phân phối tới đích.',
  },
  {
    id: 'q-bio-11',
    topicId: 'topic-cell-bio',
    difficulty: 'medium',
    stem: 'Vai trò chính của cholesterol nằm xen kẽ trong lớp kép phospholipid của màng tế bào động vật là gì?',
    options: [
      { id: 'a', text: 'Điều hòa tính lỏng (đệm độ nhớt) giúp màng ổn định trước biến động nhiệt độ' },
      { id: 'b', text: 'Tạo kênh dẫn truyền trực tiếp cho các phân tử protein lớn' },
      { id: 'c', text: 'Xúc tác trực tiếp phản ứng thủy phân ATP' },
      { id: 'd', text: 'Lưu trữ thông tin di truyền' },
    ],
    correctOptionId: 'a',
    explanation:
      'Cholesterol ngăn các đuôi acid béo xếp quá chặt ở nhiệt độ thấp và hạn chế sự chuyển động quá mức của phospholipid ở nhiệt độ cao.',
  },
  {
    id: 'q-bio-12',
    topicId: 'topic-cell-bio',
    difficulty: 'medium',
    stem: 'Trong hô hấp hiếu khí, chất nhận electron cuối cùng ở chuỗi chuyền electron trên màng trong ti thể là phân tử nào?',
    options: [
      { id: 'a', text: 'Oxy phân tử (O2)' },
      { id: 'b', text: 'CO2' },
      { id: 'c', text: 'Pyruvate' },
      { id: 'd', text: 'NAD+' },
    ],
    correctOptionId: 'a',
    explanation:
      'O2 nhận electron và proton H+ ở phức hợp IV để tạo thành H2O; nếu thiếu O2, toàn bộ chuỗi chuyền electron bị đình trệ.',
  },
  {
    id: 'q-bio-13',
    topicId: 'topic-cell-bio',
    difficulty: 'medium',
    stem: 'Lưới nội chất trơn (SER) phát triển rất mạnh ở tế bào gan chủ yếu để đảm nhiệm chức năng nào?',
    options: [
      { id: 'a', text: 'Tổng hợp lipid, chuyển hóa carbohydrate và giải độc thuốc/độc chất' },
      { id: 'b', text: 'Tổng hợp kháng thể tiết ra máu' },
      { id: 'c', text: 'Thực hiện quang phân ly nước' },
      { id: 'd', text: 'Tạo thoi phân bào' },
    ],
    correctOptionId: 'a',
    explanation:
      'Tế bào gan giàu lưới nội chất trơn chứa hệ enzyme (như họ cytochrome P450) giúp chuyển hóa lipid và khử độc các hợp chất ngoại sinh.',
  },
  {
    id: 'q-bio-14',
    topicId: 'topic-cell-bio',
    difficulty: 'medium',
    stem: 'Sự khác nhau giữa khuếch tán tăng cường (Facilitated diffusion) và vận chuyển chủ động là gì?',
    options: [
      { id: 'a', text: 'Khuếch tán tăng cường đi xuôi chiều gradient và không tốn ATP; vận chuyển chủ động đi ngược gradient và cần năng lượng' },
      { id: 'b', text: 'Khuếch tán tăng cường không cần protein màng' },
      { id: 'c', text: 'Vận chuyển chủ động chỉ áp dụng cho phân tử khí O2 và CO2' },
      { id: 'd', text: 'Khuếch tán tăng cường luôn đi ngược chiều gradient nồng độ' },
    ],
    correctOptionId: 'a',
    explanation:
      'Cả hai đều sử dụng protein vận chuyển trên màng, nhưng khuếch tán tăng cường là quá trình thụ động xuôi gradient, còn vận chuyển chủ động cần năng lượng (trực tiếp từ ATP hoặc gradient ion).',
  },
  {
    id: 'q-bio-15',
    topicId: 'topic-cell-bio',
    difficulty: 'medium',
    stem: 'Trong điều kiện thiếu oxy (lên men lactic ở cơ xương vận động mạnh), mục đích sinh hóa trực tiếp của việc chuyển pyruvate thành lactate là gì?',
    options: [
      { id: 'a', text: 'Tái tạo NAD+ từ NADH để quá trình đường phân tiếp tục duy trì sản xuất ATP' },
      { id: 'b', text: 'Tạo thêm 32 phân tử ATP trực tiếp trong phản ứng khử pyruvate' },
      { id: 'c', text: 'Hoạt hóa chu trình Krebs không cần ti thể' },
      { id: 'd', text: 'Phân giải trực tiếp acid béo trong bào tương' },
    ],
    correctOptionId: 'a',
    explanation:
      'Đường phân cần NAD+ làm chất nhận electron; lên men lactic oxy hóa NADH thành NAD+ giúp đường phân không bị tắc nghẽn khi thiếu oxy.',
  },
  {
    id: 'q-bio-16',
    topicId: 'topic-cell-bio',
    difficulty: 'medium',
    stem: 'Bào quan nào dưới đây có chứa DNA vòng riêng và ribosome 70S tương tự vi khuẩn?',
    options: [
      { id: 'a', text: 'Ti thể và lục lạp' },
      { id: 'b', text: 'Lysosome và peroxisome' },
      { id: 'c', text: 'Bộ máy Golgi và không bào' },
      { id: 'd', text: 'Lưới nội chất hạt và nhân con' },
    ],
    correctOptionId: 'a',
    explanation:
      'Ti thể (và lục lạp ở thực vật) có DNA vòng và ribosome 70S — đây là bằng chứng quan trọng ủng hộ thuyết nội cộng sinh (Endosymbiotic theory).',
  },
  {
    id: 'q-bio-17',
    topicId: 'topic-cell-bio',
    difficulty: 'medium',
    stem: 'Khung xương tế bào (Cytoskeleton) gồm ba hệ thống sợi chính nào?',
    options: [
      { id: 'a', text: 'Vi sợi (actin), sợi trung gian và vi ống (tubulin)' },
      { id: 'b', text: 'Collagen, elastin và keratin ngoại bào' },
      { id: 'c', text: 'Cellulose, chitin và peptidoglycan' },
      { id: 'd', text: 'Myosin, hemoglobin và albumin' },
    ],
    correctOptionId: 'a',
    explanation:
      'Khung xương tế bào nhân thực gồm vi sợi actin, sợi trung gian và vi ống giúp duy trì hình dạng, vận chuyển nội bào và phân chia tế bào.',
  },
  {
    id: 'q-bio-18',
    topicId: 'topic-cell-bio',
    difficulty: 'hard',
    stem: 'Nếu một chất hóa học làm tăng tính thấm tự do của màng trong ti thể đối với ion H+ (chất tách cặp / uncoupler), hệ quả sinh lý trực tiếp là gì?',
    options: [
      { id: 'a', text: 'Gradient proton bị triệt tiêu, tổng hợp ATP qua ATP synthase giảm mạnh trong khi năng lượng tỏa ra dưới dạng nhiệt và tiêu thụ O2 tăng' },
      { id: 'b', text: 'Tổng hợp ATP tăng gấp đôi nhờ H+ đi nhanh hơn qua lớp lipid' },
      { id: 'c', text: 'Chuỗi chuyền electron lập tức dừng hoàn toàn và không tiêu thụ O2' },
      { id: 'd', text: 'Đường phân bị ức chế hoàn toàn do thừa ATP' },
    ],
    correctOptionId: 'a',
    explanation:
      'Chất tách cặp cho phép H+ quay lại chất nền ti thể không qua ATP synthase, làm mất lực động proton (chemiosmosis); chuỗi chuyền electron chạy nhanh để bù nhưng năng lượng giải phóng thành nhiệt thay vì ATP.',
  },
  {
    id: 'q-bio-19',
    topicId: 'topic-cell-bio',
    difficulty: 'hard',
    stem: 'Cơ chế hấp thu glucose từ lòng ruột non vào tế bào biểu mô ruột qua protein đồng vận chuyển SGLT1 (Na+-glucose symporter) thuộc dạng vận chuyển nào?',
    options: [
      { id: 'a', text: 'Vận chuyển chủ động thứ cấp tận dụng gradient Na+ do bơm Na+/K+-ATPase ở màng đáy bên tạo ra' },
      { id: 'b', text: 'Khuếch tán đơn giản trực tiếp qua lớp kép lipid' },
      { id: 'c', text: 'Vận chuyển chủ động sơ cấp thủy phân trực tiếp ATP tại SGLT1' },
      { id: 'd', text: 'Ẩm bào qua túi phủ clathrin' },
    ],
    correctOptionId: 'a',
    explanation:
      'SGLT1 không tự thủy phân ATP mà mượn thế năng của gradient Na+ (được duy trì nhờ bơm Na+/K+-ATPase) để kéo glucose ngược chiều nồng độ vào tế bào.',
  },
  {
    id: 'q-bio-20',
    topicId: 'topic-cell-bio',
    difficulty: 'hard',
    stem: 'Một enzyme bị ức chế cạnh tranh (Competitive inhibition) bởi chất X. Khi tăng nồng độ cơ chất lên rất cao so với chất X, động học phản ứng thay đổi như thế nào?',
    options: [
      { id: 'a', text: 'Vận tốc tối đa (Vmax) có thể đạt lại như ban đầu, nhưng hằng số Km biểu kiến tăng lên' },
      { id: 'b', text: 'Vmax giảm mạnh không hồi phục còn Km giữ nguyên' },
      { id: 'c', text: 'Cả Vmax và Km đều giảm một nửa' },
      { id: 'd', text: 'Enzyme bị biến tính hoàn toàn không còn hoạt tính' },
    ],
    correctOptionId: 'a',
    explanation:
      'Chất ức chế cạnh tranh tranh giành trung tâm hoạt động với cơ chất; nồng độ cơ chất cao có thể lấn át chất ức chế để đạt lại Vmax, nhưng cần nhiều cơ chất hơn để đạt 1/2 Vmax nên Km tăng.',
  },
  {
    id: 'q-bio-21',
    topicId: 'topic-cell-bio',
    difficulty: 'hard',
    stem: 'Nếu một lysosome đơn lẻ bị vỡ trong bào tương tế bào bình thường (pH ~7,2), vì sao tế bào thường không bị tự tiêu hủy ngay lập tức?',
    options: [
      { id: 'a', text: 'Các enzyme thủy phân của lysosome cần môi trường acid (~pH 5) nên hoạt tính giảm rất mạnh ở pH trung tính của bào tương' },
      { id: 'b', text: 'Bào tương không chứa bất kỳ protein hay lipid nào làm cơ chất' },
      { id: 'c', text: 'Các enzyme lysosome chỉ hoạt động khi có ánh sáng' },
      { id: 'd', text: 'Ti thể lập tức tiêu hóa toàn bộ enzyme đó trong 1 giây' },
    ],
    correctOptionId: 'a',
    explanation:
      'Tính phụ thuộc pH acid của các hydrolase là cơ chế bảo vệ tự nhiên giúp giảm thiểu tổn thương nếu một số ít lysosome bị rò rỉ vào bào tương có pH ~7,2.',
  },
  {
    id: 'q-bio-22',
    topicId: 'topic-cell-bio',
    difficulty: 'hard',
    stem: 'Tại sao quá trình vận chuyển một protein tiết đi qua con đường RER → Golgi → Màng sinh chất yêu cầu tín hiệu nhận diện (Signal peptide) ở đầu N?',
    options: [
      { id: 'a', text: 'Để phức hợp nhận diện tín hiệu (SRP) dẫn ribosome gắn vào màng lưới nội chất hạt và đưa chuỗi polypeptide vào lòng RER' },
      { id: 'b', text: 'Để protein đi thẳng vào chất nền ti thể thay vì vào bào tương' },
      { id: 'c', text: 'Để gắn chặt protein vào phân tử DNA trong nhân' },
      { id: 'd', text: 'Để chuyển đổi protein thành phospholipid màng' },
    ],
    correctOptionId: 'a',
    explanation:
      'Đoạn peptide tín hiệu đầu N gắn với SRP giúp định hướng ribosome đến kênh translocon trên màng RER, khởi đầu con đường bài tiết (secretory pathway).',
  },

  // =========================================================================
  // TOPIC 4: topic-research-ethics (8 câu: 4 Easy, 3 Medium, 1 Hard)
  // Cố ý thiếu câu Medium & Hard cho cấu hình mặc định 10 câu (3/5/2) để test cảnh báo thiếu câu hỏi!
  // =========================================================================
  {
    id: 'q-eth-01',
    topicId: 'topic-research-ethics',
    difficulty: 'easy',
    stem: 'Nguyên tắc "Chấp thuận tham gia sau khi được giải thích đầy đủ" (Informed Consent) đòi hỏi điều nào sau đây?',
    options: [
      { id: 'a', text: 'Người tham gia được thông tin rõ mục tiêu, lợi ích, nguy cơ và tự nguyện đồng ý, có quyền rút lui bất cứ lúc nào' },
      { id: 'b', text: 'Chỉ cần lãnh đạo cơ sở ký thay cho toàn bộ đối tượng' },
      { id: 'c', text: 'Người tham gia không được rút lui sau khi đã ký tên' },
      { id: 'd', text: 'Không cần giải thích nguy cơ nếu nghiên cứu miễn phí' },
    ],
    correctOptionId: 'a',
    explanation:
      'Informed Consent bảo đảm quyền tự chủ của đối tượng nghiên cứu dựa trên sự hiểu biết đầy đủ và tự nguyện.',
  },
  {
    id: 'q-eth-02',
    topicId: 'topic-research-ethics',
    difficulty: 'easy',
    stem: 'Hành vi sao chép nguyên văn đoạn viết hoặc ý tưởng của tác giả khác mà không trích dẫn nguồn được gọi là gì?',
    options: [
      { id: 'a', text: 'Đạo văn (Plagiarism)' },
      { id: 'b', text: 'Bình duyệt đồng cấp (Peer review)' },
      { id: 'c', text: 'Phân tích gộp (Meta-analysis)' },
      { id: 'd', text: 'Trích dẫn thứ cấp' },
    ],
    correctOptionId: 'a',
    explanation:
      'Đạo văn là một trong ba hành vi vi phạm nghiêm trọng nhất trong liêm chính khoa học (bên cạnh bịa đặt số liệu và làm giả số liệu).',
  },
  {
    id: 'q-eth-03',
    topicId: 'topic-research-ethics',
    difficulty: 'easy',
    stem: 'Biện pháp nào giúp bảo vệ quyền riêng tư của người tham gia khi lưu trữ tệp dữ liệu nghiên cứu?',
    options: [
      { id: 'a', text: 'Mã hóa ẩn danh (de-identification) và tách riêng bảng liên kết thông tin định danh cá nhân' },
      { id: 'b', text: 'Đặt tên tệp theo số căn cước công dân của đối tượng' },
      { id: 'c', text: 'Chia sẻ công khai toàn bộ họ tên và số điện thoại lên phụ lục bài báo' },
      { id: 'd', text: 'Lưu mật khẩu ngay trên dòng đầu tiên của bảng Excel' },
    ],
    correctOptionId: 'a',
    explanation:
      'Thay thế thông tin nhận dạng trực tiếp bằng mã nghiên cứu và kiểm soát quyền truy cập bảng khóa giúp giảm thiểu rủi ro lộ lọt thông tin cá nhân.',
  },
  {
    id: 'q-eth-04',
    topicId: 'topic-research-ethics',
    difficulty: 'easy',
    stem: 'Báo cáo Belmont (Belmont Report) nêu lên ba nguyên tắc đạo đức nền tảng nào trong nghiên cứu trên đối tượng con người?',
    options: [
      { id: 'a', text: 'Tôn trọng con người, Hướng thiện (Beneficence) và Công bằng (Justice)' },
      { id: 'b', text: 'Tốc độ, Chi phí thấp và Công bố sớm' },
      { id: 'c', text: 'Bí mật thương mại, Độc quyền sáng chế và Cạnh tranh' },
      { id: 'd', text: 'Ngẫu nhiên hóa, Làm mù và Phân tầng' },
    ],
    correctOptionId: 'a',
    explanation:
      'Ba nguyên tắc kinh điển của Báo cáo Belmont là Respect for Persons, Beneficence và Justice.',
  },
  {
    id: 'q-eth-05',
    topicId: 'topic-research-ethics',
    difficulty: 'medium',
    stem: 'Sự khác biệt giữa "Bịa đặt số liệu" (Fabrication) và "Làm giả/Xuyên tạc số liệu" (Falsification) là gì?',
    options: [
      { id: 'a', text: 'Bịa đặt là tạo ra dữ liệu không hề có; làm giả là chỉnh sửa, cắt xén hoặc bỏ bớt dữ liệu thật để bóp méo kết quả' },
      { id: 'b', text: 'Hai thuật ngữ hoàn toàn đồng nghĩa với đạo văn' },
      { id: 'c', text: 'Làm giả chỉ áp dụng cho hình ảnh minh họa, không áp dụng cho số liệu bảng' },
      { id: 'd', text: 'Bịa đặt được chấp nhận nếu mẫu nghiên cứu bị thiếu' },
    ],
    correctOptionId: 'a',
    explanation:
      'Fabrication tạo mới kết quả không tồn tại; Falsification thao túng quy trình hoặc thay đổi/loại bỏ dữ liệu thực để nghiên cứu không còn trung thực.',
  },
  {
    id: 'q-eth-06',
    topicId: 'topic-research-ethics',
    difficulty: 'medium',
    stem: 'Trong nghiên cứu y sinh, xung đột lợi ích (Conflict of Interest) cần được xử lý tối thiểu bằng bước nào khi công bố bài báo?',
    options: [
      { id: 'a', text: 'Công khai minh bạch mọi nguồn tài trợ và mối liên hệ tài chính/phi tài chính có thể ảnh hưởng tính khách quan' },
      { id: 'b', text: 'Giữ kín tên nhà tài trợ để người đọc không chú ý' },
      { id: 'c', text: 'Chỉ công khai nếu kết quả nghiên cứu không có ý nghĩa thống kê' },
      { id: 'd', text: 'Chuyển tên tác giả chính sang một người khác' },
    ],
    correctOptionId: 'a',
    explanation:
      'Minh bạch hóa xung đột lợi ích giúp ban biên tập, phản biện và độc giả đánh giá khách quan mức độ tin cậy của kết quả nghiên cứu.',
  },
  {
    id: 'q-eth-07',
    topicId: 'topic-research-ethics',
    difficulty: 'medium',
    stem: 'Khi sử dụng lại một đoạn văn do chính mình đã công bố trong bài báo trước mà không trích dẫn rõ ràng, hành vi đó có thể bị xem là gì?',
    options: [
      { id: 'a', text: 'Tự đạo văn (Self-plagiarism / Text recycling không minh bạch)' },
      { id: 'b', text: 'Hoàn toàn không cần trích dẫn vì là tác giả cũ' },
      { id: 'c', text: 'Chuẩn mực bắt buộc của phong cách APA' },
      { id: 'd', text: 'Bình duyệt mở' },
    ],
    correctOptionId: 'a',
    explanation:
      'Ngay cả với công trình trước của chính mình, việc tái sử dụng nội dung đáng kể mà không trích dẫn hoặc giải trình vi phạm chuẩn mực xuất bản khoa học.',
  },
  {
    id: 'q-eth-08',
    topicId: 'topic-research-ethics',
    difficulty: 'hard',
    stem: 'Vì sao việc đăng ký đề cương thử nghiệm lâm sàng công khai trước khi thu nhận bệnh nhân (Pre-registration) có ý nghĩa quan trọng về đạo đức và phương pháp?',
    options: [
      { id: 'a', text: 'Ngăn chặn báo cáo kết cục chọn lọc (selective outcome reporting), hạn chế p-hacking và giảm thiên lệch công bố' },
      { id: 'b', text: 'Miễn trừ hoàn toàn yêu cầu thông qua Hội đồng Đạo đức (IRB/IEC)' },
      { id: 'c', text: 'Tự động đảm bảo bài báo được đăng trên tạp chí quốc tế' },
      { id: 'd', text: 'Cho phép thay đổi tiêu chí đánh giá chính sau khi đã xem kết quả thống kê' },
    ],
    correctOptionId: 'a',
    explanation:
      'Đăng ký trước đề cương giúp cố định mục tiêu, tiêu chí đánh giá chính và kế hoạch phân tích trước khi nhìn thấy dữ liệu, tăng tính minh bạch và khả năng tái lập.',
  },
  ...EPIDEMIOLOGY_TEST_QUESTIONS,
];
