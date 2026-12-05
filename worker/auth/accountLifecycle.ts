import type {
  AccessStatus,
  AppUser,
  AuthResolutionStatus,
  UserRole,
} from '../../src/types/domain';
import { normalizeEmail } from '../../src/utils/email';
import { ApiHttpError } from '../api/httpError';
import type { D1DatabaseLike, D1PreparedStatement } from '../auth/d1Types';
import type { NormalizedTokenIdentity } from '../authSession';
import { buildAuditLogStatement } from '../repositories/businessRepository';

export interface InitializeAccountResult {
  ok: true;
  status: AuthResolutionStatus;
  email: string;
  tokenEmail: string;
  storedProfileEmail?: string;
  emailMismatch?: boolean;
  user: AppUser | null;
}

export interface SyncProfileEmailResult {
  ok: true;
  updated: boolean;
  synchronizedEmail: string;
  previousEmail: string;
  status: AuthResolutionStatus;
  user: AppUser | null;
}

async function readActiveClassIdsForUser(
  db: D1DatabaseLike,
  userId: string,
): Promise<string[]> {
  const res = await db
    .prepare(
      `SELECT cm.class_id
       FROM class_memberships cm
       INNER JOIN classes c ON c.id = cm.class_id
       WHERE cm.user_id = ?1
         AND cm.membership_status = 'active'
         AND c.is_archived = 0
       ORDER BY cm.joined_at ASC`,
    )
    .bind(userId)
    .all<{ class_id: string }>();

  return (res.results ?? []).map((r) => r.class_id);
}

async function syncAllowlistEntriesToUser(
  db: D1DatabaseLike,
  params: {
    userId: string;
    email: string;
    currentStatus: AccessStatus;
    systemRole: UserRole;
    nowIso: string;
  },
): Promise<AccessStatus> {
  if (params.currentStatus === 'blocked') {
    // Blocked accounts can NEVER self-unblock via /api/auth/initialize
    return 'blocked';
  }

  const allowRowsRes = await db
    .prepare(
      `SELECT id, class_id, status, display_name, student_code, added_by_user_id
       FROM email_allowlist
       WHERE email = ?1`,
    )
    .bind(params.email)
    .all<{
      id: string;
      class_id: string;
      status: AccessStatus;
      display_name: string;
      student_code: string | null;
      added_by_user_id: string | null;
    }>();

  const allowRows = allowRowsRes.results ?? [];
  const activeAllowRows = allowRows.filter((r) => r.status === 'active');
  const blockedAllowRows = allowRows.filter((r) => r.status === 'blocked');

  const stmts: D1PreparedStatement[] = [];
  let nextStatus: AccessStatus = params.currentStatus;

  for (const row of activeAllowRows) {
    stmts.push(
      db
        .prepare(
          `INSERT INTO class_memberships (
             id, user_id, class_id, membership_role, membership_status, source, joined_at, updated_at, approved_by_user_id
           )
           VALUES (?1, ?2, ?3, 'student', 'active', 'allowlist_auto', ?4, ?4, ?5)
           ON CONFLICT (user_id, class_id) DO UPDATE SET
             membership_status = 'active',
             updated_at = excluded.updated_at,
             approved_by_user_id = COALESCE(excluded.approved_by_user_id, class_memberships.approved_by_user_id)`,
        )
        .bind(
          crypto.randomUUID(),
          params.userId,
          row.class_id,
          params.nowIso,
          row.added_by_user_id ?? null,
        ),
    );
  }

  for (const row of blockedAllowRows) {
    stmts.push(
      db
        .prepare(
          `UPDATE class_memberships
           SET membership_status = 'suspended',
               updated_at = ?3
           WHERE user_id = ?1 AND class_id = ?2`,
        )
        .bind(params.userId, row.class_id, params.nowIso),
    );
  }

  if (activeAllowRows.length > 0 && params.currentStatus === 'pending') {
    nextStatus = 'active';
    const firstActive = activeAllowRows[0];
    stmts.push(
      db
        .prepare(
          `UPDATE app_users
           SET account_status = 'active',
               display_name = CASE
                 WHEN length(trim(display_name)) > 0 THEN display_name
                 ELSE ?2
               END,
               student_code = COALESCE(student_code, ?3),
               updated_at = ?4
           WHERE id = ?1 AND account_status = 'pending'`,
        )
        .bind(
          params.userId,
          firstActive.display_name,
          firstActive.student_code,
          params.nowIso,
        ),
    );
  } else if (
    allowRows.length > 0 &&
    activeAllowRows.length === 0 &&
    blockedAllowRows.length > 0 &&
    params.systemRole === 'student'
  ) {
    const otherActive = await db
      .prepare(
        `SELECT 1 AS has_other
         FROM class_memberships cm
         INNER JOIN classes c ON c.id = cm.class_id
         WHERE cm.user_id = ?1
           AND cm.membership_status = 'active'
           AND c.is_archived = 0
         LIMIT 1`,
      )
      .bind(params.userId)
      .first<{ has_other: number }>();

    if (!otherActive) {
      nextStatus = 'blocked';
      stmts.push(
        db
          .prepare(
            `UPDATE app_users
             SET account_status = 'blocked',
                 updated_at = ?2
             WHERE id = ?1 AND system_role = 'student'`,
          )
          .bind(params.userId, params.nowIso),
      );
    }
  }

  stmts.push(
    db
      .prepare(`UPDATE app_users SET last_login_at = ?2 WHERE id = ?1`)
      .bind(params.userId, params.nowIso),
  );

  if (stmts.length > 0) {
    await db.batch(stmts);
  }

  return nextStatus;
}

async function resolvePendingOrUnregisteredStatus(
  db: D1DatabaseLike,
  userId: string,
  email: string,
  accountStatus: AccessStatus,
): Promise<AuthResolutionStatus> {
  if (accountStatus === 'active' || accountStatus === 'blocked') {
    return accountStatus;
  }

  const hasRequestOrAllowlist = await db
    .prepare(
      `SELECT
         (SELECT 1 FROM access_requests WHERE user_id = ?1 LIMIT 1) AS has_req,
         (SELECT 1 FROM email_allowlist WHERE email = ?2 LIMIT 1) AS has_allow`,
    )
    .bind(userId, email)
    .first<{ has_req: number | null; has_allow: number | null }>();

  if (hasRequestOrAllowlist?.has_req || hasRequestOrAllowlist?.has_allow) {
    return 'pending';
  }
  return 'unregistered';
}

export async function initializeAccountSession(
  db: D1DatabaseLike,
  params: {
    identity: NormalizedTokenIdentity;
    initialOwnerEmail?: string;
    displayName?: string;
  },
): Promise<InitializeAccountResult> {
  const { identity } = params;
  const normalizedInitialOwner = params.initialOwnerEmail?.trim()
    ? normalizeEmail(params.initialOwnerEmail)
    : null;
  const nowIso = new Date().toISOString();

  // Check system bootstrap marker first (never auto-promote INITIAL_OWNER_EMAIL!)
  const bootstrapState = await db
    .prepare(
      `SELECT
         EXISTS (SELECT 1 FROM system_settings WHERE key = 'owner_bootstrapped') AS has_marker,
         EXISTS (SELECT 1 FROM app_users WHERE system_role = 'owner') AS has_owner`,
    )
    .first<{ has_marker: number; has_owner: number }>();

  const isBootstrapped =
    Number(bootstrapState?.has_marker ?? 0) === 1 ||
    Number(bootstrapState?.has_owner ?? 0) === 1;

  // 1. Lookup by immutable firebase_uid
  const byUid = await db
    .prepare(
      `SELECT
         u.id,
         u.email,
         u.display_name,
         u.student_code,
         u.system_role,
         u.account_status,
         u.min_valid_auth_time
       FROM user_identities ui
       INNER JOIN app_users u ON u.id = ui.user_id
       WHERE ui.firebase_uid = ?1
       LIMIT 1`,
    )
    .bind(identity.firebaseUid)
    .first<{
      id: string;
      email: string;
      display_name: string;
      student_code: string | null;
      system_role: UserRole;
      account_status: AccessStatus;
      min_valid_auth_time: number | null;
    }>();

  if (byUid) {
    if (
      byUid.min_valid_auth_time !== null &&
      byUid.min_valid_auth_time !== undefined &&
      identity.authTime < byUid.min_valid_auth_time
    ) {
      throw new ApiHttpError(
        401,
        'UNAUTHORIZED',
        'Phiên đăng nhập đã bị thu hồi, vui lòng đăng nhập lại.',
      );
    }

    const storedEmail = normalizeEmail(byUid.email);
    const emailMismatch = storedEmail !== identity.normalizedEmail;
    if (emailMismatch) {
      const conflict = await db
        .prepare(`SELECT id FROM app_users WHERE email = ?1 AND id != ?2 LIMIT 1`)
        .bind(identity.normalizedEmail, byUid.id)
        .first<{ id: string }>();
      if (conflict) {
        throw new ApiHttpError(
          409,
          'EMAIL_CONFLICT',
          'Email Google hiện tại đang trùng với một tài khoản khác trong hệ thống.',
        );
      }
    }

    if (
      !isBootstrapped &&
      normalizedInitialOwner &&
      identity.normalizedEmail === normalizedInitialOwner &&
      byUid.account_status !== 'blocked'
    ) {
      return {
        ok: true,
        status: 'owner_bootstrap_required',
        email: identity.normalizedEmail,
        tokenEmail: identity.normalizedEmail,
        ...(emailMismatch ? { storedProfileEmail: storedEmail, emailMismatch: true } : {}),
        user: null,
      };
    }

    const effectiveStatus = await syncAllowlistEntriesToUser(db, {
      userId: byUid.id,
      email: storedEmail,
      currentStatus: byUid.account_status,
      systemRole: byUid.system_role,
      nowIso,
    });

    const resolutionStatus = await resolvePendingOrUnregisteredStatus(
      db,
      byUid.id,
      storedEmail,
      effectiveStatus,
    );

    if (resolutionStatus === 'blocked' || resolutionStatus === 'unregistered') {
      return {
        ok: true,
        status: resolutionStatus,
        email: storedEmail,
        tokenEmail: identity.normalizedEmail,
        ...(emailMismatch ? { storedProfileEmail: storedEmail, emailMismatch: true } : {}),
        user: null,
      };
    }

    const refreshedRow = await db
      .prepare(
        `SELECT id, email, display_name, student_code, system_role, account_status
         FROM app_users WHERE id = ?1 LIMIT 1`,
      )
      .bind(byUid.id)
      .first<{
        id: string;
        email: string;
        display_name: string;
        student_code: string | null;
        system_role: UserRole;
        account_status: AccessStatus;
      }>();

    const classIds = await readActiveClassIdsForUser(db, byUid.id);
    const userRow = refreshedRow ?? byUid;

    return {
      ok: true,
      status: resolutionStatus,
      email: userRow.email,
      tokenEmail: identity.normalizedEmail,
      ...(emailMismatch ? { storedProfileEmail: userRow.email, emailMismatch: true } : {}),
      user: {
        id: userRow.id,
        email: userRow.email,
        displayName: userRow.display_name,
        ...(userRow.student_code ? { studentCode: userRow.student_code } : {}),
        role: userRow.system_role,
        accessStatus: userRow.account_status,
        classIds,
      },
    };
  }

  // 2. Pre-provisioned app_users lookup by normalizedEmail
  const byEmail = await db
    .prepare(
      `SELECT
         u.id,
         u.email,
         u.display_name,
         u.student_code,
         u.system_role,
         u.account_status,
         u.min_valid_auth_time,
         ui.firebase_uid AS existing_firebase_uid
       FROM app_users u
       LEFT JOIN user_identities ui
         ON ui.user_id = u.id AND ui.provider = 'google.com'
       WHERE u.email = ?1
       LIMIT 1`,
    )
    .bind(identity.normalizedEmail)
    .first<{
      id: string;
      email: string;
      display_name: string;
      student_code: string | null;
      system_role: UserRole;
      account_status: AccessStatus;
      min_valid_auth_time: number | null;
      existing_firebase_uid: string | null;
    }>();

  if (byEmail) {
    if (
      byEmail.min_valid_auth_time !== null &&
      byEmail.min_valid_auth_time !== undefined &&
      identity.authTime < byEmail.min_valid_auth_time
    ) {
      throw new ApiHttpError(
        401,
        'UNAUTHORIZED',
        'Phiên đăng nhập đã bị thu hồi, vui lòng đăng nhập lại.',
      );
    }

    if (
      byEmail.existing_firebase_uid &&
      byEmail.existing_firebase_uid !== identity.firebaseUid
    ) {
      throw new ApiHttpError(
        409,
        'EMAIL_CONFLICT',
        'Email này đã được liên kết với một tài khoản Google khác.',
      );
    }

    // Never auto-unblock or link identities for a blocked account
    if (byEmail.account_status === 'blocked') {
      return {
        ok: true,
        status: 'blocked',
        email: identity.normalizedEmail,
        tokenEmail: identity.normalizedEmail,
        user: null,
      };
    }

    if (
      !isBootstrapped &&
      normalizedInitialOwner &&
      identity.normalizedEmail === normalizedInitialOwner
    ) {
      return {
        ok: true,
        status: 'owner_bootstrap_required',
        email: identity.normalizedEmail,
        tokenEmail: identity.normalizedEmail,
        user: null,
      };
    }

    if (!byEmail.existing_firebase_uid) {
      await db
        .prepare(
          `INSERT INTO user_identities (
             id, user_id, provider, firebase_uid, provider_email, email_verified, linked_at
           )
           VALUES (?1, ?2, 'google.com', ?3, ?4, 1, ?5)
           ON CONFLICT (firebase_uid) DO NOTHING`,
        )
        .bind(
          crypto.randomUUID(),
          byEmail.id,
          identity.firebaseUid,
          identity.normalizedEmail,
          nowIso,
        )
        .run();
    }

    const effectiveStatus = await syncAllowlistEntriesToUser(db, {
      userId: byEmail.id,
      email: byEmail.email,
      currentStatus: byEmail.account_status,
      systemRole: byEmail.system_role,
      nowIso,
    });

    const resolutionStatus = await resolvePendingOrUnregisteredStatus(
      db,
      byEmail.id,
      byEmail.email,
      effectiveStatus,
    );

    if (resolutionStatus === 'blocked' || resolutionStatus === 'unregistered') {
      return {
        ok: true,
        status: resolutionStatus,
        email: byEmail.email,
        tokenEmail: identity.normalizedEmail,
        user: null,
      };
    }

    const classIds = await readActiveClassIdsForUser(db, byEmail.id);
    return {
      ok: true,
      status: resolutionStatus,
      email: byEmail.email,
      tokenEmail: identity.normalizedEmail,
      user: {
        id: byEmail.id,
        email: byEmail.email,
        displayName: byEmail.display_name,
        ...(byEmail.student_code ? { studentCode: byEmail.student_code } : {}),
        role: byEmail.system_role,
        accessStatus: effectiveStatus,
        classIds,
      },
    };
  }

  // 3. Brand new authenticated Google user
  if (
    !isBootstrapped &&
    normalizedInitialOwner &&
    identity.normalizedEmail === normalizedInitialOwner
  ) {
    // Explicit bootstrap required; do NOT auto-promote or create owner yet
    return {
      ok: true,
      status: 'owner_bootstrap_required',
      email: identity.normalizedEmail,
      tokenEmail: identity.normalizedEmail,
      user: null,
    };
  }

  const newUserId = crypto.randomUUID();
  const displayName =
    params.displayName && params.displayName.trim().length > 0
      ? params.displayName.trim()
      : identity.normalizedEmail.split('@')[0] || 'Sinh viên';

  await db.batch([
    db
      .prepare(
        `INSERT INTO app_users (
           id, email, display_name, system_role, account_status, created_at, updated_at, last_login_at
         )
         VALUES (?1, ?2, ?3, 'student', 'pending', ?4, ?4, ?4)`,
      )
      .bind(newUserId, identity.normalizedEmail, displayName, nowIso),
    db
      .prepare(
        `INSERT INTO user_identities (
           id, user_id, provider, firebase_uid, provider_email, email_verified, linked_at
         )
         VALUES (?1, ?2, 'google.com', ?3, ?4, 1, ?5)`,
      )
      .bind(
        crypto.randomUUID(),
        newUserId,
        identity.firebaseUid,
        identity.normalizedEmail,
        nowIso,
      ),
  ]);

  const effectiveStatus = await syncAllowlistEntriesToUser(db, {
    userId: newUserId,
    email: identity.normalizedEmail,
    currentStatus: 'pending',
    systemRole: 'student',
    nowIso,
  });

  const resolutionStatus = await resolvePendingOrUnregisteredStatus(
    db,
    newUserId,
    identity.normalizedEmail,
    effectiveStatus,
  );

  if (resolutionStatus === 'blocked' || resolutionStatus === 'unregistered') {
    return {
      ok: true,
      status: resolutionStatus,
      email: identity.normalizedEmail,
      tokenEmail: identity.normalizedEmail,
      user: null,
    };
  }

  const classIds = await readActiveClassIdsForUser(db, newUserId);
  return {
    ok: true,
    status: resolutionStatus,
    email: identity.normalizedEmail,
    tokenEmail: identity.normalizedEmail,
    user: {
      id: newUserId,
      email: identity.normalizedEmail,
      displayName,
      role: 'student',
      accessStatus: effectiveStatus,
      classIds,
    },
  };
}

export async function synchronizeAccountEmail(
  db: D1DatabaseLike,
  identity: NormalizedTokenIdentity,
): Promise<SyncProfileEmailResult> {
  const row = await db
    .prepare(
      `SELECT
         u.id,
         u.email,
         u.display_name,
         u.student_code,
         u.system_role,
         u.account_status,
         u.min_valid_auth_time
       FROM user_identities ui
       INNER JOIN app_users u ON u.id = ui.user_id
       WHERE ui.firebase_uid = ?1
       LIMIT 1`,
    )
    .bind(identity.firebaseUid)
    .first<{
      id: string;
      email: string;
      display_name: string;
      student_code: string | null;
      system_role: UserRole;
      account_status: AccessStatus;
      min_valid_auth_time: number | null;
    }>();

  if (!row) {
    throw new ApiHttpError(
      404,
      'NOT_FOUND',
      'Không tìm thấy hồ sơ tài khoản được liên kết với phiên Google hiện tại.',
    );
  }

  if (
    row.min_valid_auth_time !== null &&
    row.min_valid_auth_time !== undefined &&
    identity.authTime < row.min_valid_auth_time
  ) {
    throw new ApiHttpError(401, 'UNAUTHORIZED', 'Phiên đăng nhập đã bị thu hồi.');
  }

  const previousEmail = normalizeEmail(row.email);
  const nextEmail = identity.normalizedEmail;

  if (previousEmail === nextEmail) {
    const classIds = await readActiveClassIdsForUser(db, row.id);
    const resolutionStatus = await resolvePendingOrUnregisteredStatus(
      db,
      row.id,
      previousEmail,
      row.account_status,
    );
    return {
      ok: true,
      updated: false,
      synchronizedEmail: previousEmail,
      previousEmail,
      status: resolutionStatus,
      user:
        resolutionStatus === 'blocked' || resolutionStatus === 'unregistered'
          ? null
          : {
              id: row.id,
              email: previousEmail,
              displayName: row.display_name,
              ...(row.student_code ? { studentCode: row.student_code } : {}),
              role: row.system_role,
              accessStatus: row.account_status,
              classIds,
            },
    };
  }

  const collision = await db
    .prepare(`SELECT id FROM app_users WHERE email = ?1 AND id != ?2 LIMIT 1`)
    .bind(nextEmail, row.id)
    .first<{ id: string }>();

  if (collision) {
    throw new ApiHttpError(
      409,
      'EMAIL_CONFLICT',
      `Email mới "${nextEmail}" đã thuộc về một tài khoản khác.`,
    );
  }

  const nowIso = new Date().toISOString();
  await db.batch([
    db
      .prepare(`UPDATE app_users SET email = ?2, updated_at = ?3 WHERE id = ?1`)
      .bind(row.id, nextEmail, nowIso),
    db
      .prepare(
        `UPDATE user_identities SET provider_email = ?2 WHERE firebase_uid = ?1`,
      )
      .bind(identity.firebaseUid, nextEmail),
    db
      .prepare(
        `UPDATE access_requests SET email = ?2 WHERE user_id = ?1`,
      )
      .bind(row.id, nextEmail),
    buildAuditLogStatement(db, {
      actorUserId: row.id,
      actorEmail: nextEmail,
      action: 'USER_EMAIL_SYNCHRONIZED',
      targetType: 'user',
      targetId: row.id,
      metadata: {
        previousEmail,
        synchronizedEmail: nextEmail,
      },
      createdAt: nowIso,
    }),
  ]);

  const effectiveStatus = await syncAllowlistEntriesToUser(db, {
    userId: row.id,
    email: nextEmail,
    currentStatus: row.account_status,
    systemRole: row.system_role,
    nowIso,
  });

  const resolutionStatus = await resolvePendingOrUnregisteredStatus(
    db,
    row.id,
    nextEmail,
    effectiveStatus,
  );
  const classIds = await readActiveClassIdsForUser(db, row.id);

  return {
    ok: true,
    updated: true,
    synchronizedEmail: nextEmail,
    previousEmail,
    status: resolutionStatus,
    user:
      resolutionStatus === 'blocked' || resolutionStatus === 'unregistered'
        ? null
        : {
            id: row.id,
            email: nextEmail,
            displayName: row.display_name,
            ...(row.student_code ? { studentCode: row.student_code } : {}),
            role: row.system_role,
            accessStatus: effectiveStatus,
            classIds,
          },
  };
}
