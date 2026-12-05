import type { AccessStatus, UserRole } from '../../src/types/domain';
import { isValidEmail, normalizeEmail } from '../../src/utils/email';
import { ApiHttpError } from '../api/httpError';
import type { D1DatabaseLike } from '../auth/d1Types';
import {
  extractBearerToken,
  InvalidTokenError,
  normalizeVerifiedIdentity,
  type NormalizedTokenIdentity,
  type TokenVerifier,
  TokenVerifierInfrastructureError,
} from '../authSession';

export interface VerifiedPrincipal {
  userId: string;
  firebaseUid: string;
  email: string;
  storedProfileEmail: string;
  tokenEmail: string;
  emailMismatch: boolean;
  displayName: string;
  studentCode?: string;
  role: UserRole;
  accessStatus: AccessStatus;
  activeClassIds: string[];
  authTime: number;
}

export async function verifyBearerTokenIdentity(
  request: Request,
  tokenVerifier: TokenVerifier,
): Promise<NormalizedTokenIdentity> {
  const token = extractBearerToken(request.headers.get('authorization'));
  if (!token) {
    throw new ApiHttpError(
      401,
      'UNAUTHORIZED',
      'Thiếu mã xác thực Firebase ID Token hợp lệ.',
      { headers: { 'www-authenticate': 'Bearer' } },
    );
  }

  let rawIdentity;
  try {
    rawIdentity = await tokenVerifier.verifyIdToken(token);
  } catch (err) {
    if (err instanceof InvalidTokenError) {
      throw new ApiHttpError(
        401,
        'UNAUTHORIZED',
        'Phiên đăng nhập không hợp lệ, đã hết hạn hoặc đã bị thu hồi.',
        { headers: { 'www-authenticate': 'Bearer' } },
      );
    }
    if (err instanceof TokenVerifierInfrastructureError) {
      throw new ApiHttpError(
        500,
        'INTERNAL_ERROR',
        'Dịch vụ xác thực Firebase hiện chưa sẵn sàng.',
      );
    }
    throw new ApiHttpError(
      401,
      'UNAUTHORIZED',
      'Không thể xác thực Firebase ID Token.',
      { headers: { 'www-authenticate': 'Bearer' } },
    );
  }

  const normalized = normalizeVerifiedIdentity(rawIdentity);
  if (!normalized) {
    throw new ApiHttpError(
      401,
      'UNAUTHORIZED',
      'Thông tin xác thực Google chưa đầy đủ hoặc email chưa được xác minh.',
      { headers: { 'www-authenticate': 'Bearer' } },
    );
  }

  return normalized;
}

export async function authenticatePrincipal(
  request: Request,
  db: D1DatabaseLike,
  tokenVerifier: TokenVerifier,
  options?: {
    allowPending?: boolean;
  },
): Promise<VerifiedPrincipal> {
  const identity = await verifyBearerTokenIdentity(request, tokenVerifier);

  const row = await db
    .prepare(
      `SELECT
         u.id AS user_id,
         u.email AS user_email,
         u.display_name AS display_name,
         u.student_code AS student_code,
         u.system_role AS system_role,
         u.account_status AS account_status,
         u.min_valid_auth_time AS min_valid_auth_time,
         ui.provider AS identity_provider,
         ui.provider_email AS identity_provider_email,
         ui.email_verified AS identity_email_verified
       FROM user_identities ui
       INNER JOIN app_users u ON u.id = ui.user_id
       WHERE ui.firebase_uid = ?1
       LIMIT 1`,
    )
    .bind(identity.firebaseUid)
    .first<{
      user_id: string;
      user_email: string;
      display_name: string;
      student_code: string | null;
      system_role: UserRole;
      account_status: AccessStatus;
      min_valid_auth_time: number | null;
      identity_provider: string;
      identity_provider_email: string;
      identity_email_verified: number;
    }>();

  if (!row) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Tài khoản chưa được khởi tạo phiên làm việc (/api/auth/initialize).',
    );
  }

  const storedEmail = normalizeEmail(row.user_email);
  if (!isValidEmail(storedEmail)) {
    throw new ApiHttpError(500, 'INTERNAL_ERROR', 'Dữ liệu email tài khoản không hợp lệ.');
  }

  const rawProviderEmail =
    typeof row.identity_provider_email === 'string' ? row.identity_provider_email : '';
  const canonicalProviderEmail = normalizeEmail(rawProviderEmail);
  if (
    row.identity_provider !== 'google.com' ||
    row.identity_email_verified !== 1 ||
    !isValidEmail(canonicalProviderEmail) ||
    rawProviderEmail !== canonicalProviderEmail ||
    (canonicalProviderEmail !== storedEmail &&
      canonicalProviderEmail !== identity.normalizedEmail)
  ) {
    throw new ApiHttpError(
      409,
      'IDENTITY_CONFLICT',
      'Bản ghi liên kết định danh Firebase không hợp lệ hoặc có xung đột dữ liệu.',
    );
  }

  const emailMismatch = storedEmail !== identity.normalizedEmail;
  if (emailMismatch) {
    const conflict = await db
      .prepare(`SELECT id FROM app_users WHERE email = ?1 AND id != ?2 LIMIT 1`)
      .bind(identity.normalizedEmail, row.user_id)
      .first<{ id: string }>();
    if (conflict) {
      throw new ApiHttpError(
        409,
        'EMAIL_CONFLICT',
        'Email Google mới trùng với một tài khoản TdyQuiz khác.',
      );
    }
  }

  if (row.account_status === 'blocked') {
    throw new ApiHttpError(
      403,
      'ACCOUNT_BLOCKED',
      'Tài khoản của bạn đang bị khóa quyền truy cập.',
    );
  }

  if (
    row.min_valid_auth_time !== null &&
    row.min_valid_auth_time !== undefined &&
    identity.authTime < row.min_valid_auth_time
  ) {
    throw new ApiHttpError(
      401,
      'UNAUTHORIZED',
      'Phiên đăng nhập đã bị thu hồi, vui lòng đăng nhập lại.',
      { headers: { 'www-authenticate': 'Bearer' } },
    );
  }

  if (row.account_status !== 'active' && !options?.allowPending) {
    throw new ApiHttpError(
      403,
      'FORBIDDEN',
      'Tài khoản của bạn đang chờ giảng viên phê duyệt.',
    );
  }

  const membershipsRes = await db
    .prepare(
      `SELECT cm.class_id
       FROM class_memberships cm
       INNER JOIN classes c ON c.id = cm.class_id
       WHERE cm.user_id = ?1
         AND cm.membership_status = 'active'
         AND c.is_archived = 0
       ORDER BY cm.joined_at ASC`,
    )
    .bind(row.user_id)
    .all<{ class_id: string }>();

  const activeClassIds = (membershipsRes.results ?? []).map((r) => r.class_id);

  return {
    userId: row.user_id,
    firebaseUid: identity.firebaseUid,
    email: storedEmail,
    storedProfileEmail: storedEmail,
    tokenEmail: identity.normalizedEmail,
    emailMismatch,
    displayName: row.display_name,
    ...(row.student_code ? { studentCode: row.student_code } : {}),
    role: row.system_role,
    accessStatus: row.account_status,
    activeClassIds,
    authTime: identity.authTime,
  };
}
