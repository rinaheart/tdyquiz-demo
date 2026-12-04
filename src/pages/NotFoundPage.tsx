import { Link } from 'react-router-dom';
import { useAppServices } from '../app/providers';

export function NotFoundPage() {
  const { session } = useAppServices();

  const homePath =
    session?.status === 'active' && session.user
      ? session.user.role === 'teacher'
        ? '/teacher'
        : '/student'
      : '/login';

  return (
    <div className="flex min-h-screen items-center justify-center bg-[#F6F8F7] px-4 text-[#172422]">
      <div className="w-full max-w-md rounded-xl border border-[#DFE6E3] bg-white p-8 text-center">
        <p className="font-mono text-sm font-semibold text-[#0B5D56]">404</p>
        <h1 className="mt-2 text-xl font-bold text-[#172422]">
          Không tìm thấy trang yêu cầu
        </h1>
        <p className="mt-2 text-sm text-[#5A6B68]">
          Đường dẫn bạn truy cập không tồn tại hoặc đã bị thay đổi trong phiên
          bản TdyQuiz Demo MVP.
        </p>
        <div className="mt-6">
          <Link
            to={homePath}
            className="inline-flex min-h-[44px] items-center justify-center rounded-lg bg-[#0B5D56] px-5 py-2.5 text-sm font-medium text-white hover:bg-[#084741]"
          >
            Quay về trang chính
          </Link>
        </div>
      </div>
    </div>
  );
}
