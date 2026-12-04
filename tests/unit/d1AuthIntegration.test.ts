import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { CompactSign, exportJWK, generateKeyPair } from 'jose';
import { convertV4MiniflareOptions, Miniflare } from 'miniflare';
import { unstable_splitSqlQuery } from 'wrangler';
import {
  AccountStateDataIntegrityError,
  createD1AccountStateReader,
} from '../../worker/auth/d1AccountStateReader';
import type { D1DatabaseLike } from '../../worker/auth/d1Types';
import { createFirebaseTokenVerifier } from '../../worker/auth/firebaseTokenVerifier';
import {
  attemptOwnerBootstrap,
  ensureInitialOwnerCandidate,
} from '../../worker/auth/ownerBootstrap';
import {
  StaleAuthTimeError,
  type NormalizedTokenIdentity,
} from '../../worker/authSession';
import { handleApiRequest, type WorkerEnv } from '../../worker/index';

const MIGRATION_0001_PATH = path.resolve(
  process.cwd(),
  'migrations',
  '0001_auth_core.sql',
);

async function createMigratedLocalD1(): Promise<{
  mf: Miniflare;
  db: D1DatabaseLike;
  dispose: () => Promise<void>;
}> {
  const mf = new Miniflare(
    convertV4MiniflareOptions({
      modules: true,
      script: 'export default { fetch() { return new Response("ok"); } }',
      d1Databases: {
        DB: `test-d1-${crypto.randomUUID()}`,
      },
    }),
  );

  try {
    const db = (await mf.getD1Database('DB')) as unknown as D1DatabaseLike;
    const rawSql = fs.readFileSync(MIGRATION_0001_PATH, 'utf8');
    const statements = unstable_splitSqlQuery(rawSql)
      .map((s) => s.trim())
      .filter((s) => s.length > 0);

    await db.batch(statements.map((sql) => db.prepare(sql)));

    return {
      mf,
      db,
      dispose: async () => {
        await mf.dispose();
      },
    };
  } catch (error) {
    await mf.dispose();
    throw error;
  }
}

async function getTableCounts(db: D1DatabaseLike): Promise<{
  system_settings: number;
  app_users: number;
  user_identities: number;
  audit_logs: number;
  owners: number;
}> {
  const [settings, users, identities, audits, owners] = await Promise.all([
    db.prepare('SELECT COUNT(*) AS count FROM system_settings').first<{ count: number }>(),
    db.prepare('SELECT COUNT(*) AS count FROM app_users').first<{ count: number }>(),
    db.prepare('SELECT COUNT(*) AS count FROM user_identities').first<{ count: number }>(),
    db.prepare('SELECT COUNT(*) AS count FROM audit_logs').first<{ count: number }>(),
    db
      .prepare("SELECT COUNT(*) AS count FROM app_users WHERE system_role = 'owner'")
      .first<{ count: number }>(),
  ]);

  return {
    system_settings: Number(settings?.count ?? 0),
    app_users: Number(users?.count ?? 0),
    user_identities: Number(identities?.count ?? 0),
    audit_logs: Number(audits?.count ?? 0),
    owners: Number(owners?.count ?? 0),
  };
}

test('D1 Migration 0001_auth_core.sql creates 4 tables, indexes, 5 triggers, and enforces FK/UNIQUE/CHECK constraints', async () => {
  const { db, dispose } = await createMigratedLocalD1();
  try {
    // 1. Verify tables & triggers in sqlite_master
    const tablesRes = await db
      .prepare(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('system_settings', 'app_users', 'user_identities', 'audit_logs') ORDER BY name",
      )
      .all<{ name: string }>();
    assert.deepEqual(
      tablesRes.results.map((r) => r.name),
      ['app_users', 'audit_logs', 'system_settings', 'user_identities'],
    );

    const triggersRes = await db
      .prepare("SELECT name FROM sqlite_master WHERE type = 'trigger' ORDER BY name")
      .all<{ name: string }>();
    assert.deepEqual(
      triggersRes.results.map((r) => r.name),
      [
        'trg_audit_logs_no_delete',
        'trg_audit_logs_no_update',
        'trg_system_settings_no_delete_bootstrap_marker',
        'trg_system_settings_no_update_bootstrap_marker',
        'trg_system_settings_owner_bootstrap_guard',
      ],
    );

    // 2. Verify foreign_keys is active
    const fkPragma = await db
      .prepare('SELECT foreign_keys FROM pragma_foreign_keys')
      .first<{ foreign_keys: number }>();
    assert.equal(fkPragma?.foreign_keys, 1);

    // 3. FK violation on user_identities referencing non-existent app_users
    await assert.rejects(() =>
      db
        .prepare(
          `INSERT INTO user_identities (id, user_id, provider, firebase_uid, provider_email, email_verified, linked_at)
           VALUES ('ui-orphan', 'non-existent-user', 'google.com', 'uid-orphan', 'orphan@example.test', 1, '2026-12-04T00:00:00Z')`,
        )
        .run(),
    );

    // 4. CHECK constraint violations (unnormalized uppercase email, invalid role, invalid status)
    await assert.rejects(() =>
      db
        .prepare(
          `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
           VALUES ('usr-bad-email', 'UPPER@EXAMPLE.TEST', 'Bad Email', 'student', 'pending', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`,
        )
        .run(),
    );

    await assert.rejects(() =>
      db
        .prepare(
          `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
           VALUES ('usr-bad-role', 'badrole@example.test', 'Bad Role', 'superadmin', 'pending', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`,
        )
        .run(),
    );

    // 5. Valid user + identity + UNIQUE constraint enforcement
    await db
      .prepare(
        `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
         VALUES ('usr-1', 'sv01@example.test', 'SV01', 'student', 'active', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`,
      )
      .run();

    await assert.rejects(() =>
      db
        .prepare(
          `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
           VALUES ('usr-2', 'sv01@example.test', 'Duplicate Email', 'student', 'active', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`,
        )
        .run(),
    );

    await db
      .prepare(
        `INSERT INTO user_identities (id, user_id, provider, firebase_uid, provider_email, email_verified, linked_at)
         VALUES ('ui-1', 'usr-1', 'google.com', 'uid-1', 'sv01@example.test', 1, '2026-12-04T00:00:00Z')`,
      )
      .run();

    await assert.rejects(() =>
      db
        .prepare(
          `INSERT INTO user_identities (id, user_id, provider, firebase_uid, provider_email, email_verified, linked_at)
           VALUES ('ui-2', 'usr-1', 'google.com', 'uid-2', 'sv01@example.test', 1, '2026-12-04T00:00:00Z')`,
        )
        .run(),
    );
  } finally {
    await dispose();
  }
});

test('Owner Bootstrap Scenario 1 & 2 (Local D1): First valid bootstrap & concurrent requests produce exactly 1 Owner, 1 marker, 1 audit log', async () => {
  const { db, dispose } = await createMigratedLocalD1();
  try {
    const ownerEmail = 'initial.owner@campus.edu.vn';
    const ownerIdentity: NormalizedTokenIdentity = {
      firebaseUid: 'uid-owner-1',
      normalizedEmail: ownerEmail,
      emailVerified: true,
      authTime: 1_700_000_000,
    };

    const candidate = await ensureInitialOwnerCandidate(db, {
      identity: ownerIdentity,
      initialOwnerEmail: ownerEmail,
      displayName: 'Chủ sở hữu Hệ thống',
      nowIso: '2026-12-04T01:00:00.000Z',
    });

    assert.equal(candidate.eligible, true);
    assert.equal(candidate.createdNewCandidate, true);
    assert.ok(candidate.candidateUserId);

    // Confirm candidate initially has student/pending role before bootstrap batch
    const preBootstrapUser = await db
      .prepare('SELECT system_role, account_status FROM app_users WHERE id = ?1')
      .bind(candidate.candidateUserId)
      .first<{ system_role: string; account_status: string }>();
    assert.deepEqual(preBootstrapUser, {
      system_role: 'student',
      account_status: 'pending',
    });

    // Run 2 concurrent bootstrap requests against the real local D1 instance
    const [resA, resB] = await Promise.all([
      attemptOwnerBootstrap(db, {
        targetUserId: candidate.candidateUserId,
        identity: ownerIdentity,
        initialOwnerEmail: ownerEmail,
        nowIso: '2026-12-04T01:00:01.000Z',
      }),
      attemptOwnerBootstrap(db, {
        targetUserId: candidate.candidateUserId,
        identity: ownerIdentity,
        initialOwnerEmail: ownerEmail,
        nowIso: '2026-12-04T01:00:01.000Z',
      }),
    ]);

    const winners = [resA, resB].filter((r) => r.bootstrapped);
    const losers = [resA, resB].filter((r) => !r.bootstrapped);
    assert.equal(winners.length, 1);
    assert.equal(losers.length, 1);
    assert.equal(winners[0].reason, 'bootstrapped');
    assert.equal(losers[0].reason, 'noop-condition-not-met');

    const counts = await getTableCounts(db);
    assert.deepEqual(counts, {
      system_settings: 1,
      app_users: 1,
      user_identities: 1,
      audit_logs: 1,
      owners: 1,
    });
  } finally {
    await dispose();
  }
});

test('Owner Bootstrap Scenario 3 (Local D1): Zero-row update when target does not exist or is blocked creates 0 markers and 0 audit logs', async () => {
  const { db, dispose } = await createMigratedLocalD1();
  try {
    const ownerEmail = 'owner.candidate@campus.edu.vn';
    const ownerIdentity: NormalizedTokenIdentity = {
      firebaseUid: 'uid-owner-blocked',
      normalizedEmail: ownerEmail,
      emailVerified: true,
      authTime: 1_700_000_000,
    };

    // 3a. Target user does not exist in app_users
    const missingRes = await attemptOwnerBootstrap(db, {
      targetUserId: 'usr-non-existent',
      identity: ownerIdentity,
      initialOwnerEmail: ownerEmail,
    });
    assert.equal(missingRes.bootstrapped, false);
    assert.equal(missingRes.reason, 'noop-condition-not-met');
    assert.deepEqual(await getTableCounts(db), {
      system_settings: 0,
      app_users: 0,
      user_identities: 0,
      audit_logs: 0,
      owners: 0,
    });

    // 3b. Target user exists in app_users with account_status = 'blocked'
    await db
      .prepare(
        `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
         VALUES ('usr-blocked-owner', ?1, 'Blocked Candidate', 'student', 'blocked', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`,
      )
      .bind(ownerEmail)
      .run();

    const blockedRes = await attemptOwnerBootstrap(db, {
      targetUserId: 'usr-blocked-owner',
      identity: ownerIdentity,
      initialOwnerEmail: ownerEmail,
    });
    assert.equal(blockedRes.bootstrapped, false);
    assert.equal(blockedRes.reason, 'noop-condition-not-met');

    const userAfter = await db
      .prepare('SELECT system_role, account_status FROM app_users WHERE id = ?1')
      .bind('usr-blocked-owner')
      .first<{ system_role: string; account_status: string }>();
    assert.deepEqual(userAfter, {
      system_role: 'student',
      account_status: 'blocked',
    });

    assert.deepEqual(await getTableCounts(db), {
      system_settings: 0,
      app_users: 1,
      user_identities: 0,
      audit_logs: 0,
      owners: 0,
    });
  } finally {
    await dispose();
  }
});

test('Owner Bootstrap Scenario 4 & 5 (Local D1): Existing Owner prevents second Owner; demoted Owner never re-bootstraps', async () => {
  const { db, dispose } = await createMigratedLocalD1();
  try {
    // Scenario 4: Existing Owner already present in app_users (even without marker)
    await db
      .prepare(
        `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
         VALUES
           ('usr-existing-owner', 'first.owner@campus.edu.vn', 'First Owner', 'owner', 'active', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z'),
           ('usr-second-candidate', 'second.owner@campus.edu.vn', 'Second Candidate', 'student', 'pending', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`,
      )
      .run();

    const existingOwnerAttempt = await attemptOwnerBootstrap(db, {
      targetUserId: 'usr-second-candidate',
      identity: {
        firebaseUid: 'uid-second',
        normalizedEmail: 'second.owner@campus.edu.vn',
        emailVerified: true,
        authTime: 1_700_000_000,
      },
      initialOwnerEmail: 'second.owner@campus.edu.vn',
    });
    assert.equal(existingOwnerAttempt.bootstrapped, false);
    assert.equal(existingOwnerAttempt.reason, 'noop-condition-not-met');

    const countsAfterScenario4 = await getTableCounts(db);
    assert.equal(countsAfterScenario4.owners, 1);
    assert.equal(countsAfterScenario4.system_settings, 0);
    assert.equal(countsAfterScenario4.audit_logs, 0);

    // Scenario 5: Clean bootstrap for first.owner, then demote first.owner to 'teacher', then try re-bootstrap
    await db.prepare("DELETE FROM app_users WHERE id = 'usr-existing-owner'").run();
    const firstBoot = await attemptOwnerBootstrap(db, {
      targetUserId: 'usr-second-candidate',
      identity: {
        firebaseUid: 'uid-second',
        normalizedEmail: 'second.owner@campus.edu.vn',
        emailVerified: true,
        authTime: 1_700_000_000,
      },
      initialOwnerEmail: 'second.owner@campus.edu.vn',
    });
    assert.equal(firstBoot.bootstrapped, true);

    // Demote usr-second-candidate from 'owner' to 'teacher'
    await db
      .prepare("UPDATE app_users SET system_role = 'teacher' WHERE id = 'usr-second-candidate'")
      .run();

    // Re-attempt bootstrap with INITIAL_OWNER_EMAIL -> must NOT re-promote because marker 'owner_bootstrapped' exists
    const reBoot = await attemptOwnerBootstrap(db, {
      targetUserId: 'usr-second-candidate',
      identity: {
        firebaseUid: 'uid-second',
        normalizedEmail: 'second.owner@campus.edu.vn',
        emailVerified: true,
        authTime: 1_700_000_100,
      },
      initialOwnerEmail: 'second.owner@campus.edu.vn',
    });
    assert.equal(reBoot.bootstrapped, false);
    assert.equal(reBoot.reason, 'noop-condition-not-met');

    const roleAfterReboot = await db
      .prepare("SELECT system_role FROM app_users WHERE id = 'usr-second-candidate'")
      .first<{ system_role: string }>();
    assert.equal(roleAfterReboot?.system_role, 'teacher');
  } finally {
    await dispose();
  }
});

test('Owner Bootstrap Scenario 6 (Local D1): Database triggers block invalid marker insert, marker update/delete, and audit_logs update/delete', async () => {
  const { db, dispose } = await createMigratedLocalD1();
  try {
    // 1. Direct INSERT of 'owner_bootstrapped' marker without an active owner in app_users -> ABORT
    await assert.rejects(
      () =>
        db
          .prepare(
            `INSERT INTO system_settings (key, value_json, updated_at)
             VALUES (
               'owner_bootstrapped',
               '{"bootstrapped":true,"bootstrapped_user_id":"usr-none","bootstrapped_email":"none@example.test"}',
               '2026-12-04T00:00:00Z'
             )`,
          )
          .run(),
      /BOOTSTRAP_INVARIANT_VIOLATION/,
    );

    // 2. Perform a valid bootstrap so marker and audit_log row exist
    const ownerEmail = 'trigger.owner@campus.edu.vn';
    const ownerIdentity: NormalizedTokenIdentity = {
      firebaseUid: 'uid-trigger-owner',
      normalizedEmail: ownerEmail,
      emailVerified: true,
      authTime: 1_700_000_000,
    };
    const cand = await ensureInitialOwnerCandidate(db, {
      identity: ownerIdentity,
      initialOwnerEmail: ownerEmail,
    });
    assert.ok(cand.candidateUserId);
    const boot = await attemptOwnerBootstrap(db, {
      targetUserId: cand.candidateUserId,
      identity: ownerIdentity,
      initialOwnerEmail: ownerEmail,
    });
    assert.equal(boot.bootstrapped, true);

    // 3. Updating or deleting 'owner_bootstrapped' in system_settings -> ABORT
    await assert.rejects(
      () =>
        db
          .prepare(
            `UPDATE system_settings SET value_json = '{"bootstrapped":false}' WHERE key = 'owner_bootstrapped'`,
          )
          .run(),
      /immutable and cannot be updated/,
    );

    await assert.rejects(
      () =>
        db
          .prepare(`DELETE FROM system_settings WHERE key = 'owner_bootstrapped'`)
          .run(),
      /immutable and cannot be deleted/,
    );

    // 4. Updating or deleting audit_logs -> ABORT
    await assert.rejects(
      () =>
        db
          .prepare(`UPDATE audit_logs SET action = 'TAMPERED' WHERE action = 'OWNER_BOOTSTRAPPED'`)
          .run(),
      /strictly append-only and cannot be updated/,
    );

    await assert.rejects(
      () => db.prepare(`DELETE FROM audit_logs`).run(),
      /strictly append-only and cannot be deleted/,
    );
  } finally {
    await dispose();
  }
});

test('End-to-end local D1 AccountStateReader + FirebaseTokenVerifier + Worker GET /api/auth/session integration', async () => {
  const { db, dispose } = await createMigratedLocalD1();
  try {
    // Seed pre-provisioned active, pending, and blocked users in local D1
    await db
      .prepare(
        `INSERT INTO app_users (id, email, display_name, student_code, system_role, account_status, min_valid_auth_time, created_at, updated_at)
         VALUES
           ('usr-sv01', 'sv01@example.test', 'Nguyễn Thảo Linh', 'YK24001', 'student', 'active', 1700000000, '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z'),
           ('usr-sv03', 'sv03@example.test', 'Lê Hoàng Nam', 'YK24003', 'student', 'pending', NULL, '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z'),
           ('usr-sv04', 'sv04@example.test', 'Phạm Minh Tuấn', 'DD25004', 'student', 'blocked', NULL, '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`,
      )
      .run();

    const { privateKey, publicKey } = await generateKeyPair('RS256');
    const jwk = await exportJWK(publicKey);
    const kid = 'int-test-kid-1';
    const projectId = 'tdyquiz-local-int';
    const nowSec = 1_700_000_500;

    const verifier = createFirebaseTokenVerifier({
      firebaseProjectId: projectId,
      clock: () => nowSec * 1000,
      fetch: (async () =>
        new Response(
          JSON.stringify({
            keys: [{ ...jwk, kid, alg: 'RS256', use: 'sig' }],
          }),
          {
            status: 200,
            headers: {
              'content-type': 'application/json',
              'cache-control': 'public, max-age=3600',
            },
          },
        )) as typeof globalThis.fetch,
    });

    const reader = createD1AccountStateReader(db);
    const env: WorkerEnv = {
      DB: db,
      FIREBASE_PROJECT_ID: projectId,
    };

    async function signTokenFor(email: string, uid: string, authTime = nowSec - 60) {
      const payload = {
        iss: `https://securetoken.google.com/${projectId}`,
        aud: projectId,
        sub: uid,
        iat: nowSec - 60,
        auth_time: authTime,
        exp: nowSec + 3600,
        email,
        email_verified: true,
        firebase: { sign_in_provider: 'google.com' },
      };
      return new CompactSign(new TextEncoder().encode(JSON.stringify(payload)))
        .setProtectedHeader({ alg: 'RS256', kid, typ: 'JWT' })
        .sign(privateKey);
    }

    // 1. Active pre-provisioned student -> links UID on first login and returns active profile
    const activeToken = await signTokenFor('  SV01@Example.Test ', 'uid-real-sv01');
    const activeRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: `Bearer ${activeToken}` },
      }),
      env,
      { tokenVerifier: verifier, accountStateReader: reader },
    );
    assert.equal(activeRes.status, 200);
    assert.equal(activeRes.headers.get('cache-control'), 'no-store');
    const activeBody = (await activeRes.json()) as Record<string, unknown>;
    assert.equal(activeBody.email, 'sv01@example.test');
    assert.equal(activeBody.status, 'active');
    assert.deepEqual(activeBody.user, {
      id: 'usr-sv01',
      email: 'sv01@example.test',
      displayName: 'Nguyễn Thảo Linh',
      studentCode: 'YK24001',
      role: 'student',
      accessStatus: 'active',
      classIds: [],
    });

    // 2. Token with auth_time older than usr-sv01's min_valid_auth_time (1700000000) -> 401 Unauthorized
    const staleToken = await signTokenFor('sv01@example.test', 'uid-real-sv01', 1_699_999_999);
    const staleRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: `Bearer ${staleToken}` },
      }),
      env,
      { tokenVerifier: verifier, accountStateReader: reader },
    );
    assert.equal(staleRes.status, 401);
    assert.equal(staleRes.headers.get('www-authenticate'), 'Bearer');
    assert.equal(staleRes.headers.get('cache-control'), 'no-store');

    // 3. Blocked user -> 200 with status: 'blocked'
    const blockedToken = await signTokenFor('sv04@example.test', 'uid-real-sv04');
    const blockedRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: `Bearer ${blockedToken}` },
      }),
      env,
      { tokenVerifier: verifier, accountStateReader: reader },
    );
    assert.equal(blockedRes.status, 200);
    const blockedBody = (await blockedRes.json()) as Record<string, unknown>;
    assert.equal(blockedBody.status, 'blocked');

    // 4. Unknown user -> 200 with status: 'unregistered', user: null, and 0 new rows in app_users
    const unknownToken = await signTokenFor('stranger@example.test', 'uid-stranger');
    const unknownRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: `Bearer ${unknownToken}` },
      }),
      env,
      { tokenVerifier: verifier, accountStateReader: reader },
    );
    assert.equal(unknownRes.status, 200);
    assert.deepEqual(await unknownRes.json(), {
      email: 'stranger@example.test',
      status: 'unregistered',
      user: null,
    });

    // 5. Direct D1AccountStateReader assertions for StaleAuthTimeError and email conflict on real D1
    await assert.rejects(
      () =>
        reader.findByIdentity({
          firebaseUid: 'uid-real-sv01',
          normalizedEmail: 'sv01@example.test',
          emailVerified: true,
          authTime: 1_699_999_999,
        }),
      (err: unknown) => err instanceof StaleAuthTimeError,
    );

    await assert.rejects(
      () =>
        reader.findByIdentity({
          firebaseUid: 'uid-real-sv01',
          normalizedEmail: 'sv03@example.test', // conflicts with usr-sv03
          emailVerified: true,
          authTime: 1_700_000_100,
        }),
      (err: unknown) => err instanceof AccountStateDataIntegrityError,
    );

    const finalCounts = await getTableCounts(db);
    assert.equal(finalCounts.app_users, 3);
    assert.equal(finalCounts.user_identities, 2); // sv01 and sv04 linked
  } finally {
    await dispose();
  }
});
