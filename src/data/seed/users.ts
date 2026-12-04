import type { DemoClass } from '../../types/domain';

export const SEED_CLASSES: DemoClass[] = [
  {
    id: 'cls-yk24a',
    code: 'YK24A',
    name: 'Y khoa K24 — Nhóm A',
    academicYear: '2026–2027',
    description: 'Lớp chính quy học phần Phương pháp nghiên cứu và Sinh học cơ bản.',
  },
  {
    id: 'cls-yk24b',
    code: 'YK24B',
    name: 'Y khoa K24 — Nhóm B',
    academicYear: '2026–2027',
    description: 'Lớp thực hành Tin học ứng dụng và Phương pháp nghiên cứu.',
  },
  {
    id: 'cls-dd25a',
    code: 'DD25A',
    name: 'Điều dưỡng K25 — Nhóm A',
    academicYear: '2026–2027',
    description: 'Lớp đại cương học phần Sinh học cơ bản và Tin học ứng dụng.',
  },
];

export interface DemoQuickAccount {
  email: string;
  label: string;
  roleLabel: string;
  statusLabel: string;
  description: string;
  statusType: 'teacher' | 'active' | 'pending' | 'blocked' | 'unregistered';
}

export const DEMO_QUICK_ACCOUNTS: DemoQuickAccount[] = [
  {
    email: 'teacher@example.test',
    label: 'Giảng viên Demo',
    roleLabel: 'Giảng viên',
    statusLabel: 'Đang hoạt động',
    description: 'Quản lý Accept List, duyệt yêu cầu truy cập và theo dõi lớp.',
    statusType: 'teacher',
  },
  {
    email: 'sv01@example.test',
    label: 'Sinh viên đã được duyệt (SV01)',
    roleLabel: 'Sinh viên · YK24A',
    statusLabel: 'Đã duyệt',
    description: 'Có lịch sử làm bài mẫu, đầy đủ quyền học tập và làm trắc nghiệm.',
    statusType: 'active',
  },
  {
    email: 'sv02@example.test',
    label: 'Sinh viên đã được duyệt (SV02)',
    roleLabel: 'Sinh viên · YK24B',
    statusLabel: 'Đã duyệt',
    description: 'Dùng để kiểm tra tách biệt lịch sử giữa hai tài khoản sinh viên.',
    statusType: 'active',
  },
  {
    email: 'sv03@example.test',
    label: 'Sinh viên đang chờ duyệt (SV03)',
    roleLabel: 'Sinh viên · YK24A',
    statusLabel: 'Chờ duyệt',
    description: 'Đã gửi yêu cầu truy cập, chưa thể vào khu vực học tập.',
    statusType: 'pending',
  },
  {
    email: 'sv04@example.test',
    label: 'Sinh viên bị khóa (SV04)',
    roleLabel: 'Sinh viên · DD25A',
    statusLabel: 'Bị khóa',
    description: 'Tài khoản bị tạm khóa quyền truy cập từ bảng quản trị giảng viên.',
    statusType: 'blocked',
  },
  {
    email: 'newstudent@example.test',
    label: 'Sinh viên chưa có trong Accept List',
    roleLabel: 'Chưa đăng ký',
    statusLabel: 'Chưa cấp quyền',
    description: 'Kiểm thử luồng gửi yêu cầu truy cập mới và chờ giảng viên phê duyệt.',
    statusType: 'unregistered',
  },
];
