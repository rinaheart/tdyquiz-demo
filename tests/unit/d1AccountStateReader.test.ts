import assert from 'node:assert/strict';
import test from 'node:test';
import {
  AccountStateDataIntegrityError,
  createD1AccountStateReader,
  type AccountStateErrorCode,
} from '../../worker/auth/d1AccountStateReader';
import type {
  D1DatabaseLike,
  D1PreparedStatement,
  D1Result,
} from '../../worker/auth/d1Types';
import {
  StaleAuthTimeError,
  type NormalizedTokenIdentity,
} from '../../worker/authSession';

interface RecordedQuery {
  sql: string;
  boundValues: unknown[];
}

/**
 * Fake D1 harness for D1AccountStateReader unit tests.
 * Throws immediately if `.run()` or `.batch()` is ever called, proving
 * that D1AccountStateReader is 100% read-only.
 */
function createReadOnlyFakeD1(handlers: {
  onFirst?: (sql: string, boundValues: unknown[]) => unknown | Promise<unknown>;
}): { db: D1DatabaseLike; queries: RecordedQuery[] } {
  const queries: RecordedQuery[] = [];

  const db: D1DatabaseLike = {
    prepare(sql: string): D1PreparedStatement {
      let boundValues: unknown[] = [];
      const stmt: D1PreparedStatement = {
        bind(...values: unknown[]) {
          boundValues = values;
          return stmt;
        },
        async first<T = Record<string, unknown>>() {
          assert.match(
            sql.trim(),
            /^SELECT\b/i,
            `D1AccountStateReader must only prepare SELECT queries, got: ${sql}`,
          );
          queries.push({ sql, boundValues });
          const res = await handlers.onFirst?.(sql, boundValues);
          return (res ?? null) as T | null;
        },
        async all<T = Record<string, unknown>>() {
          throw new Error('D1AccountStateReader should use .first() for single-row lookups') as unknown as D1Result<T>;
        },
        async run<T = Record<string, unknown>>() {
          throw new Error(
            `READ_ONLY_VIOLATION: D1AccountStateReader called .run() with SQL: ${sql}`,
          ) as unknown as D1Result<T>;
        },
      };
      return stmt;
    },
    async batch() {
      throw new Error('READ_ONLY_VIOLATION: D1AccountStateReader must never call db.batch()');
    },
  };

  return { db, queries };
}

function sampleIdentity(overrides?: Partial<NormalizedTokenIdentity>): NormalizedTokenIdentity {
  return {
    firebaseUid: 'firebase-uid-sv01',
    normalizedEmail: 'sv01@example.test',
    emailVerified: true,
    authTime: 1_700_000_500,
    ...overrides,
  };
}

function sampleJoinedRow(overrides?: Record<string, unknown>): Record<string, unknown> {
  return {
    identity_id: 'id-link-1',
    identity_user_id: 'usr-sv01',
    identity_provider: 'google.com',
    identity_firebase_uid: 'firebase-uid-sv01',
    identity_provider_email: 'sv01@example.test',
    identity_email_verified: 1,
    user_id: 'usr-sv01',
    user_email: 'sv01@example.test',
    user_display_name: 'Nguyễn Thảo Linh',
    user_student_code: 'YK24001',
    user_system_role: 'student',
    user_account_status: 'active',
    user_min_valid_auth_time: null,
    ...overrides,
  };
}

test('Resolves linked UID for active, pending, and blocked accounts with parameterized SELECT queries only', async () => {
  for (const status of ['active', 'pending', 'blocked'] as const) {
    const { db, queries } = createReadOnlyFakeD1({
      onFirst: (sql) => {
        if (sql.includes('FROM user_identities ui')) {
          return sampleJoinedRow({ user_account_status: status });
        }
        return null;
      },
    });

    const reader = createD1AccountStateReader(db);
    const identity = sampleIdentity();
    const record = await reader.findByIdentity(identity);

    assert.equal(record.status, status);
    assert.ok(record.user);
    assert.equal(record.user.id, 'usr-sv01');
    assert.equal(record.user.accessStatus, status);
    assert.deepEqual(record.user.classIds, []);

    assert.equal(queries.length, 1);
    assert.equal(queries[0].sql.includes(identity.firebaseUid), false);
    assert.deepEqual(queries[0].boundValues, [identity.firebaseUid]);
  }
});

test('Read-only resolution of pre-provisioned app_users without inserting user_identities or mutating roles/status, and unregistered when absent', async () => {
  // 1. Unknown user -> unregistered (2 SELECT queries: user_identities then app_users, 0 writes)
  const { db: emptyDb, queries: emptyQueries } = createReadOnlyFakeD1({
    onFirst: () => null,
  });
  const emptyReader = createD1AccountStateReader(emptyDb);
  const unreg = await emptyReader.findByIdentity(
    sampleIdentity({ normalizedEmail: 'unknown@example.test' }),
  );
  assert.deepEqual(unreg, { status: 'unregistered', user: null });
  assert.equal(emptyQueries.length, 2);

  // 2. Pre-provisioned blocked student -> resolves read-only as blocked student without inserting into user_identities
  const { db: blockedDb, queries: blockedQueries } = createReadOnlyFakeD1({
    onFirst: (sql) => {
      if (sql.includes('FROM user_identities ui')) {
        return null;
      }
      if (sql.includes('FROM app_users u')) {
        return {
          user_id: 'usr-blocked-1',
          user_email: 'blocked@example.test',
          user_display_name: 'Blocked Student',
          user_student_code: null,
          user_system_role: 'student',
          user_account_status: 'blocked',
          user_min_valid_auth_time: null,
          existing_firebase_uid: null,
        };
      }
      return null;
    },
  });

  const blockedReader = createD1AccountStateReader(blockedDb);
  const blockedRecord = await blockedReader.findByIdentity(
    sampleIdentity({ normalizedEmail: 'blocked@example.test' }),
  );
  assert.equal(blockedRecord.status, 'blocked');
  assert.equal(blockedRecord.user?.role, 'student');
  assert.equal(blockedRecord.user?.accessStatus, 'blocked');
  // Strictly 2 SELECT queries (1 by firebase_uid, 1 by email) and 0 INSERTs
  assert.equal(blockedQueries.length, 2);
});

test('Supports email change when firebaseUid is unchanged and detects email conflict fail-closed', async () => {
  // 1. Email changed in token, no conflict in app_users -> resolves by firebaseUid without mutating DB email
  const { db: noConflictDb } = createReadOnlyFakeD1({
    onFirst: (sql) => {
      if (sql.includes('FROM user_identities ui')) {
        return sampleJoinedRow({
          user_id: 'usr-stable-1',
          user_email: 'old.email@campus.edu.vn',
        });
      }
      if (sql.includes('WHERE email = ?1')) {
        return null; // No other user has new.email@campus.edu.vn
      }
      return null;
    },
  });

  const noConflictReader = createD1AccountStateReader(noConflictDb);
  const resolved = await noConflictReader.findByIdentity(
    sampleIdentity({ normalizedEmail: 'new.email@campus.edu.vn' }),
  );
  assert.equal(resolved.status, 'active');
  assert.equal(resolved.user?.id, 'usr-stable-1');
  assert.equal(resolved.user?.email, 'old.email@campus.edu.vn');

  // 2. Email changed in token, but another app_users row already owns new.email@campus.edu.vn -> fail-closed
  const loggedCodes: AccountStateErrorCode[] = [];
  const { db: conflictDb } = createReadOnlyFakeD1({
    onFirst: (sql) => {
      if (sql.includes('FROM user_identities ui')) {
        return sampleJoinedRow({
          user_id: 'usr-stable-1',
          user_email: 'old.email@campus.edu.vn',
        });
      }
      if (sql.includes('WHERE email = ?1')) {
        return { id: 'usr-other-2' };
      }
      return null;
    },
  });

  const conflictReader = createD1AccountStateReader(conflictDb, {
    logger: (code) => loggedCodes.push(code),
  });

  await assert.rejects(
    () =>
      conflictReader.findByIdentity(
        sampleIdentity({ normalizedEmail: 'new.email@campus.edu.vn' }),
      ),
    (err: unknown) =>
      err instanceof AccountStateDataIntegrityError &&
      err.code === 'AUTH_IDENTITY_EMAIL_CONFLICT',
  );
  assert.deepEqual(loggedCodes, ['AUTH_IDENTITY_EMAIL_CONFLICT']);

  // 3. Unlinked UID attempts to resolve a pre-provisioned email already linked to a different firebase_uid
  const { db: preLinkedConflictDb } = createReadOnlyFakeD1({
    onFirst: (sql) => {
      if (sql.includes('FROM user_identities ui')) return null;
      if (sql.includes('FROM app_users u')) {
        return {
          user_id: 'usr-sv01',
          user_email: 'sv01@example.test',
          user_display_name: 'SV01',
          user_student_code: null,
          user_system_role: 'student',
          user_account_status: 'active',
          user_min_valid_auth_time: null,
          existing_firebase_uid: 'different-firebase-uid-999',
        };
      }
      return null;
    },
  });

  const preLinkedReader = createD1AccountStateReader(preLinkedConflictDb, {
    logger: (code) => loggedCodes.push(code),
  });
  await assert.rejects(
    () => preLinkedReader.findByIdentity(sampleIdentity()),
    (err: unknown) =>
      err instanceof AccountStateDataIntegrityError &&
      err.code === 'AUTH_PREPROVISIONED_USER_ALREADY_LINKED',
  );
});

test('Enforces min_valid_auth_time strictly against authTime (null, equal, greater, smaller, and invalid DB value)', async () => {
  const threshold = 1_700_000_500;

  for (const testCase of [
    { label: 'null min_valid_auth_time', minVal: null, authTime: threshold - 100, outcome: 'ok' },
    { label: 'authTime === min_valid_auth_time', minVal: threshold, authTime: threshold, outcome: 'ok' },
    { label: 'authTime > min_valid_auth_time', minVal: threshold, authTime: threshold + 1, outcome: 'ok' },
    { label: 'authTime < min_valid_auth_time', minVal: threshold, authTime: threshold - 1, outcome: 'stale' },
    { label: 'invalid negative DB min_valid_auth_time', minVal: -10, authTime: threshold, outcome: 'corrupt' },
    { label: 'invalid string DB min_valid_auth_time', minVal: '1700000500', authTime: threshold, outcome: 'corrupt' },
  ] as const) {
    const { db } = createReadOnlyFakeD1({
      onFirst: () => sampleJoinedRow({ user_min_valid_auth_time: testCase.minVal }),
    });
    const reader = createD1AccountStateReader(db, { logger: () => {} });

    if (testCase.outcome === 'ok') {
      const res = await reader.findByIdentity(sampleIdentity({ authTime: testCase.authTime }));
      assert.equal(res.status, 'active', testCase.label);
    } else if (testCase.outcome === 'stale') {
      await assert.rejects(
        () => reader.findByIdentity(sampleIdentity({ authTime: testCase.authTime })),
        (err: unknown) => err instanceof StaleAuthTimeError && err.reason === 'revoked',
        testCase.label,
      );
    } else {
      await assert.rejects(
        () => reader.findByIdentity(sampleIdentity({ authTime: testCase.authTime })),
        (err: unknown) =>
          err instanceof AccountStateDataIntegrityError &&
          err.code === 'AUTH_DB_INVALID_MIN_VALID_AUTH_TIME',
        testCase.label,
      );
    }
  }
});

test('Fails closed when database returns missing or corrupt user/identity columns', async () => {
  const corruptRows = [
    sampleJoinedRow({ user_id: null }), // orphan user_identities
    sampleJoinedRow({ user_display_name: '' }), // missing display_name
    sampleJoinedRow({ user_system_role: 'admin' }), // invalid role
    sampleJoinedRow({ user_account_status: 'suspended' }), // invalid status
    sampleJoinedRow({ user_email: 'UPPERCASE@EXAMPLE.TEST' }), // unnormalized DB email
    sampleJoinedRow({ identity_provider: 'password' }), // invalid provider
  ];

  for (const row of corruptRows) {
    const { db } = createReadOnlyFakeD1({
      onFirst: () => row,
    });
    const reader = createD1AccountStateReader(db, { logger: () => {} });
    await assert.rejects(
      () => reader.findByIdentity(sampleIdentity()),
      (err: unknown) => err instanceof AccountStateDataIntegrityError,
    );
  }
});
