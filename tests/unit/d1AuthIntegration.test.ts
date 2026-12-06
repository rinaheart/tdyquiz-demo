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
  executeOwnerBootstrap,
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

async function createLocalJwtTestHarness(db: D1DatabaseLike, initialOwnerEmail?: string) {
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

  const env: WorkerEnv = {
    DB: db,
    FIREBASE_PROJECT_ID: projectId,
    INITIAL_OWNER_EMAIL: initialOwnerEmail,
  };

  async function signToken(params: {
    email: string;
    uid: string;
    emailVerified?: boolean;
    authTime?: number;
  }) {
    const payload = {
      iss: `https://securetoken.google.com/${projectId}`,
      aud: projectId,
      sub: params.uid,
      iat: nowSec - 60,
      auth_time: params.authTime ?? nowSec - 60,
      exp: nowSec + 3600,
      email: params.email,
      email_verified: params.emailVerified ?? true,
      firebase: { sign_in_provider: 'google.com' },
    };
    return new CompactSign(new TextEncoder().encode(JSON.stringify(payload)))
      .setProtectedHeader({ alg: 'RS256', kid, typ: 'JWT' })
      .sign(privateKey);
  }

  return { verifier, env, signToken, nowSec };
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

    // 4. CHECK constraint violations (unnormalized uppercase email, invalid role)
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

test('H1-17 (Local D1): GET /api/auth/session is strictly read-only and has zero write side effects (even for INITIAL_OWNER_EMAIL)', async () => {
  const { db, dispose } = await createMigratedLocalD1();
  try {
    const ownerEmail = 'initial.owner@campus.edu.vn';
    const { verifier, env, signToken } = await createLocalJwtTestHarness(db, ownerEmail);

    const ownerToken = await signToken({
      email: '  Initial.Owner@Campus.Edu.VN ',
      uid: 'uid-owner-readonly-check',
    });

    // 1. Clean DB: GET /api/auth/session with INITIAL_OWNER_EMAIL returns 200 unregistered and writes 0 rows
    const countsBeforeClean = await getTableCounts(db);
    assert.deepEqual(countsBeforeClean, {
      system_settings: 0,
      app_users: 0,
      user_identities: 0,
      audit_logs: 0,
      owners: 0,
    });

    const cleanRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: `Bearer ${ownerToken}` },
      }),
      env,
      { tokenVerifier: verifier },
    );
    assert.equal(cleanRes.status, 200);
    assert.equal(cleanRes.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await cleanRes.json(), {
      email: ownerEmail,
      status: 'unregistered',
      user: null,
    });

    const countsAfterClean = await getTableCounts(db);
    assert.deepEqual(countsAfterClean, {
      system_settings: 0,
      app_users: 0,
      user_identities: 0,
      audit_logs: 0,
      owners: 0,
    });

    // 2. Pre-provisioned student/pending candidate matching INITIAL_OWNER_EMAIL:
    // GET /api/auth/session returns 200 pending, does NOT link user_identities, does NOT promote to owner,
    // does NOT insert system_settings, and does NOT insert audit_logs!
    await db
      .prepare(
        `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
         VALUES ('usr-pre-owner', ?1, 'Pre Owner Candidate', 'student', 'pending', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`,
      )
      .bind(ownerEmail)
      .run();

    const preSeededRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: `Bearer ${ownerToken}` },
      }),
      env,
      { tokenVerifier: verifier },
    );
    assert.equal(preSeededRes.status, 200);
    const preSeededBody = (await preSeededRes.json()) as Record<string, unknown>;
    assert.equal(preSeededBody.status, 'pending');
    assert.deepEqual(preSeededBody.user, {
      id: 'usr-pre-owner',
      email: ownerEmail,
      displayName: 'Pre Owner Candidate',
      role: 'student',
      accessStatus: 'pending',
      classIds: [],
    });

    const countsAfterPreSeeded = await getTableCounts(db);
    assert.deepEqual(countsAfterPreSeeded, {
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

test('H1-01, H1-02, H1-03 (Local D1): First valid bootstrap from clean DB, wrong email rejection, and unverified email rejection', async () => {
  const { db, dispose } = await createMigratedLocalD1();
  try {
    const ownerEmail = 'initial.owner@campus.edu.vn';
    const { verifier, env, signToken } = await createLocalJwtTestHarness(db, ownerEmail);

    // H1-03: Unverified email -> 401 at endpoint & 'not_eligible' at service level, 0 DB writes
    const unverifiedToken = await signToken({
      email: ownerEmail,
      uid: 'uid-owner-unverified',
      emailVerified: false,
    });
    const unverifiedHttpRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: { authorization: `Bearer ${unverifiedToken}` },
      }),
      env,
      { tokenVerifier: verifier },
    );
    assert.equal(unverifiedHttpRes.status, 401);
    assert.equal(unverifiedHttpRes.headers.get('cache-control'), 'no-store');

    const unverifiedServiceRes = await executeOwnerBootstrap(db, {
      identity: {
        firebaseUid: 'uid-owner-unverified',
        normalizedEmail: ownerEmail,
        emailVerified: false as unknown as true,
        authTime: 1_700_000_000,
      },
      initialOwnerEmail: ownerEmail,
    });
    assert.equal(unverifiedServiceRes.bootstrapped, false);
    assert.equal(unverifiedServiceRes.status, 'not_eligible');
    assert.deepEqual(await getTableCounts(db), {
      system_settings: 0,
      app_users: 0,
      user_identities: 0,
      audit_logs: 0,
      owners: 0,
    });

    // H1-02: Wrong email -> 409 email_mismatch, 0 DB writes
    const wrongEmailToken = await signToken({
      email: 'someone.else@campus.edu.vn',
      uid: 'uid-someone-else',
    });
    const wrongEmailRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${wrongEmailToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ confirmBootstrap: true }),
      }),
      env,
      { tokenVerifier: verifier },
    );
    assert.equal(wrongEmailRes.status, 409);
    assert.equal(wrongEmailRes.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await wrongEmailRes.json(), {
      ok: false,
      status: 'email_mismatch',
    });
    assert.deepEqual(await getTableCounts(db), {
      system_settings: 0,
      app_users: 0,
      user_identities: 0,
      audit_logs: 0,
      owners: 0,
    });

    // H1-01: First valid bootstrap from clean DB -> 200 bootstrapped, 1 row in each of the 4 tables
    const validOwnerToken = await signToken({
      email: '  Initial.Owner@Campus.Edu.VN ',
      uid: 'uid-owner-1',
    });
    const validRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/bootstrap-owner?email=spoofed@example.test', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${validOwnerToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          confirmBootstrap: true,
          userId: 'attacker-supplied-id',
          targetUserId: 'attacker-target-id',
          role: 'owner',
        }),
      }),
      env,
      { tokenVerifier: verifier },
    );
    assert.equal(validRes.status, 200);
    assert.equal(validRes.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await validRes.json(), {
      ok: true,
      status: 'bootstrapped',
    });

    const countsAfter = await getTableCounts(db);
    assert.deepEqual(countsAfter, {
      system_settings: 1,
      app_users: 1,
      user_identities: 1,
      audit_logs: 1,
      owners: 1,
    });

    // Verify client-supplied userId/targetUserId were ignored and user is active owner
    const ownerRow = await db
      .prepare('SELECT id, email, system_role, account_status FROM app_users LIMIT 1')
      .first<{ id: string; email: string; system_role: string; account_status: string }>();
    assert.ok(ownerRow);
    assert.notEqual(ownerRow.id, 'attacker-supplied-id');
    assert.notEqual(ownerRow.id, 'attacker-target-id');
    assert.equal(ownerRow.email, ownerEmail);
    assert.equal(ownerRow.system_role, 'owner');
    assert.equal(ownerRow.account_status, 'active');

    // Subsequent GET /api/auth/session now reads the bootstrapped active owner profile cleanly
    const sessionAfterRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: `Bearer ${validOwnerToken}` },
      }),
      env,
      { tokenVerifier: verifier },
    );
    assert.equal(sessionAfterRes.status, 200);
    const sessionBody = (await sessionAfterRes.json()) as Record<string, unknown>;
    assert.equal(sessionBody.status, 'active');
    assert.equal((sessionBody.user as { role: string }).role, 'owner');
  } finally {
    await dispose();
  }
});

test('H1-04 & H1-05 (Local D1): Rejects bootstrap on identity conflicts (Firebase UID linked to another user, or Owner email linked to another Firebase UID)', async () => {
  const { db, dispose } = await createMigratedLocalD1();
  try {
    const ownerEmail = 'initial.owner@campus.edu.vn';
    const { verifier, env, signToken } = await createLocalJwtTestHarness(db, ownerEmail);

    // Seed an existing regular student ('usr-student-1', 'student1@campus.edu.vn') linked to 'uid-already-used'
    // and a pre-provisioned owner candidate ('usr-owner-cand', ownerEmail) linked to 'uid-legit-owner'
    await db
      .prepare(
        `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
         VALUES
           ('usr-student-1', 'student1@campus.edu.vn', 'Student 1', 'student', 'active', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z'),
           ('usr-owner-cand', ?1, 'Owner Candidate', 'student', 'pending', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`,
      )
      .bind(ownerEmail)
      .run();

    await db
      .prepare(
        `INSERT INTO user_identities (id, user_id, provider, firebase_uid, provider_email, email_verified, linked_at)
         VALUES
           ('ui-student-1', 'usr-student-1', 'google.com', 'uid-already-used', 'student1@campus.edu.vn', 1, '2026-12-04T00:00:00Z'),
           ('ui-owner-cand', 'usr-owner-cand', 'google.com', 'uid-legit-owner', ?1, 1, '2026-12-04T00:00:00Z')`,
      )
      .bind(ownerEmail)
      .run();

    // H1-04 (Case 1): Token claims email === INITIAL_OWNER_EMAIL, but sub === 'uid-already-used' (linked to usr-student-1)
    const uidConflictToken = await signToken({
      email: ownerEmail,
      uid: 'uid-already-used',
    });
    const uidConflictRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${uidConflictToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ confirmBootstrap: true }),
      }),
      env,
      { tokenVerifier: verifier },
    );
    assert.equal(uidConflictRes.status, 409);
    assert.deepEqual(await uidConflictRes.json(), {
      ok: false,
      status: 'identity_conflict',
    });

    // H1-05 (Case 2): Token claims email === INITIAL_OWNER_EMAIL with a brand-new 'uid-impostor',
    // while usr-owner-cand is already bound to 'uid-legit-owner'
    const emailConflictToken = await signToken({
      email: ownerEmail,
      uid: 'uid-impostor',
    });
    const emailConflictRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${emailConflictToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ confirmBootstrap: true }),
      }),
      env,
      { tokenVerifier: verifier },
    );
    assert.equal(emailConflictRes.status, 409);
    assert.deepEqual(await emailConflictRes.json(), {
      ok: false,
      status: 'identity_conflict',
    });

    // Verify zero mutations occurred on any table
    const counts = await getTableCounts(db);
    assert.deepEqual(counts, {
      system_settings: 0,
      app_users: 2,
      user_identities: 2,
      audit_logs: 0,
      owners: 0,
    });
  } finally {
    await dispose();
  }
});

test('H1-06, H1-07, H1-16 (Local D1): Existing Owner, Existing Marker, and No Re-bootstrap After Demotion', async () => {
  const { db, dispose } = await createMigratedLocalD1();
  try {
    const ownerEmail = 'initial.owner@campus.edu.vn';
    const { verifier, env, signToken } = await createLocalJwtTestHarness(db, ownerEmail);

    // H1-06: Existing Owner in app_users (even without marker) blocks bootstrap of INITIAL_OWNER_EMAIL
    await db
      .prepare(
        `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
         VALUES ('usr-other-owner', 'other.owner@campus.edu.vn', 'Other Owner', 'owner', 'active', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`,
      )
      .run();

    const ownerToken = await signToken({
      email: ownerEmail,
      uid: 'uid-owner-1',
    });

    const existingOwnerRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${ownerToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ confirmBootstrap: true }),
      }),
      env,
      { tokenVerifier: verifier },
    );
    assert.equal(existingOwnerRes.status, 409);
    assert.deepEqual(await existingOwnerRes.json(), {
      ok: false,
      status: 'already_bootstrapped',
    });
    assert.deepEqual(await getTableCounts(db), {
      system_settings: 0,
      app_users: 1,
      user_identities: 0,
      audit_logs: 0,
      owners: 1,
    });

    // Remove the other owner, perform valid bootstrap for INITIAL_OWNER_EMAIL
    await db.prepare("DELETE FROM app_users WHERE id = 'usr-other-owner'").run();
    const firstBootRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${ownerToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ confirmBootstrap: true }),
      }),
      env,
      { tokenVerifier: verifier },
    );
    assert.equal(firstBootRes.status, 200);
    assert.deepEqual(await firstBootRes.json(), {
      ok: true,
      status: 'bootstrapped',
    });

    // H1-07: Existing marker blocks duplicate bootstrap -> 409 already_bootstrapped, 0 extra audit logs
    const secondBootRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${ownerToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ confirmBootstrap: true }),
      }),
      env,
      { tokenVerifier: verifier },
    );
    assert.equal(secondBootRes.status, 409);
    assert.deepEqual(await secondBootRes.json(), {
      ok: false,
      status: 'already_bootstrapped',
    });
    assert.deepEqual(await getTableCounts(db), {
      system_settings: 1,
      app_users: 1,
      user_identities: 1,
      audit_logs: 1,
      owners: 1,
    });

    // H1-16: Demote the bootstrapped Owner to 'teacher', then attempt re-bootstrap -> MUST NOT re-promote
    await db
      .prepare("UPDATE app_users SET system_role = 'teacher' WHERE email = ?1")
      .bind(ownerEmail)
      .run();

    const afterDemotionRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/bootstrap-owner', {
        method: 'POST',
        headers: {
          authorization: `Bearer ${ownerToken}`,
          'content-type': 'application/json',
        },
        body: JSON.stringify({ confirmBootstrap: true }),
      }),
      env,
      { tokenVerifier: verifier },
    );
    assert.equal(afterDemotionRes.status, 409);
    assert.deepEqual(await afterDemotionRes.json(), {
      ok: false,
      status: 'already_bootstrapped',
    });

    const roleAfterDemotion = await db
      .prepare('SELECT system_role FROM app_users WHERE email = ?1')
      .bind(ownerEmail)
      .first<{ system_role: string }>();
    assert.equal(roleAfterDemotion?.system_role, 'teacher');
    assert.deepEqual(await getTableCounts(db), {
      system_settings: 1,
      app_users: 1,
      user_identities: 1,
      audit_logs: 1,
      owners: 0,
    });
  } finally {
    await dispose();
  }
});

test('H1-08, H1-09, H1-10 (Local D1): Target blocked is rejected; pre-existing pending and active candidates bootstrap cleanly', async () => {
  // 1. H1-08: Target blocked
  {
    const { db, dispose } = await createMigratedLocalD1();
    try {
      const ownerEmail = 'blocked.owner@campus.edu.vn';
      const { verifier, env, signToken } = await createLocalJwtTestHarness(db, ownerEmail);

      await db
        .prepare(
          `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
           VALUES ('usr-blocked', ?1, 'Blocked Candidate', 'student', 'blocked', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`,
        )
        .bind(ownerEmail)
        .run();

      const token = await signToken({ email: ownerEmail, uid: 'uid-blocked-owner' });
      const res = await handleApiRequest(
        new Request('http://localhost:8787/api/auth/bootstrap-owner', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ confirmBootstrap: true }),
        }),
        env,
        { tokenVerifier: verifier },
      );
      assert.equal(res.status, 409);
      assert.deepEqual(await res.json(), {
        ok: false,
        status: 'account_blocked',
      });

      const userRow = await db
        .prepare('SELECT system_role, account_status FROM app_users WHERE id = ?1')
        .bind('usr-blocked')
        .first<{ system_role: string; account_status: string }>();
      assert.deepEqual(userRow, { system_role: 'student', account_status: 'blocked' });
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
  }

  // 2. H1-09: Target pending (pre-existing unlinked student/pending row)
  {
    const { db, dispose } = await createMigratedLocalD1();
    try {
      const ownerEmail = 'pending.owner@campus.edu.vn';
      const { verifier, env, signToken } = await createLocalJwtTestHarness(db, ownerEmail);

      await db
        .prepare(
          `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
           VALUES ('usr-pending', ?1, 'Pending Candidate', 'student', 'pending', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`,
        )
        .bind(ownerEmail)
        .run();

      const token = await signToken({ email: ownerEmail, uid: 'uid-pending-owner' });
      const res = await handleApiRequest(
        new Request('http://localhost:8787/api/auth/bootstrap-owner', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ confirmBootstrap: true }),
        }),
        env,
        { tokenVerifier: verifier },
      );
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), {
        ok: true,
        status: 'bootstrapped',
      });
      assert.deepEqual(await getTableCounts(db), {
        system_settings: 1,
        app_users: 1,
        user_identities: 1,
        audit_logs: 1,
        owners: 1,
      });
    } finally {
      await dispose();
    }
  }

  // 3. H1-10: Target active (pre-existing unlinked teacher/active row)
  {
    const { db, dispose } = await createMigratedLocalD1();
    try {
      const ownerEmail = 'active.teacher@campus.edu.vn';
      const { verifier, env, signToken } = await createLocalJwtTestHarness(db, ownerEmail);

      await db
        .prepare(
          `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
           VALUES ('usr-active-teacher', ?1, 'Active Teacher Candidate', 'teacher', 'active', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`,
        )
        .bind(ownerEmail)
        .run();

      const token = await signToken({ email: ownerEmail, uid: 'uid-active-teacher' });
      const res = await handleApiRequest(
        new Request('http://localhost:8787/api/auth/bootstrap-owner', {
          method: 'POST',
          headers: {
            authorization: `Bearer ${token}`,
            'content-type': 'application/json',
          },
          body: JSON.stringify({ confirmBootstrap: true }),
        }),
        env,
        { tokenVerifier: verifier },
      );
      assert.equal(res.status, 200);
      assert.deepEqual(await res.json(), {
        ok: true,
        status: 'bootstrapped',
      });
      assert.deepEqual(await getTableCounts(db), {
        system_settings: 1,
        app_users: 1,
        user_identities: 1,
        audit_logs: 1,
        owners: 1,
      });
    } finally {
      await dispose();
    }
  }
});

test('H1-11 & H1-12 (Local D1): Concurrent bootstrap requests (same Firebase UID and different Firebase UIDs) produce exactly 1 Owner, 1 identity, 1 marker, 1 audit log', async () => {
  // 1. H1-11: Concurrent same Firebase UID from clean D1
  {
    const { db, dispose } = await createMigratedLocalD1();
    try {
      const ownerEmail = 'concurrent.same@campus.edu.vn';
      const { verifier, env, signToken } = await createLocalJwtTestHarness(db, ownerEmail);
      const token = await signToken({ email: ownerEmail, uid: 'uid-same-concurrent' });

      const [resA, resB] = await Promise.all([
        handleApiRequest(
          new Request('http://localhost:8787/api/auth/bootstrap-owner', {
            method: 'POST',
            headers: {
              authorization: `Bearer ${token}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify({ confirmBootstrap: true }),
          }),
          env,
          { tokenVerifier: verifier },
        ),
        handleApiRequest(
          new Request('http://localhost:8787/api/auth/bootstrap-owner', {
            method: 'POST',
            headers: {
              authorization: `Bearer ${token}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify({ confirmBootstrap: true }),
          }),
          env,
          { tokenVerifier: verifier },
        ),
      ]);

      const bodies = await Promise.all([
        resA.json() as Promise<{ ok: boolean; status: string }>,
        resB.json() as Promise<{ ok: boolean; status: string }>,
      ]);
      const statuses = [resA.status, resB.status].sort();
      assert.deepEqual(statuses, [200, 409]);

      const winners = bodies.filter((b) => b.status === 'bootstrapped');
      const losers = bodies.filter((b) => b.status === 'already_bootstrapped');
      assert.equal(winners.length, 1);
      assert.equal(losers.length, 1);

      assert.deepEqual(await getTableCounts(db), {
        system_settings: 1,
        app_users: 1,
        user_identities: 1,
        audit_logs: 1,
        owners: 1,
      });
    } finally {
      await dispose();
    }
  }

  // 2. H1-12: Concurrent different Firebase UIDs claiming the same INITIAL_OWNER_EMAIL
  {
    const { db, dispose } = await createMigratedLocalD1();
    try {
      const ownerEmail = 'concurrent.diff@campus.edu.vn';
      const { verifier, env, signToken } = await createLocalJwtTestHarness(db, ownerEmail);
      const tokenUidA = await signToken({ email: ownerEmail, uid: 'uid-diff-A' });
      const tokenUidB = await signToken({ email: ownerEmail, uid: 'uid-diff-B' });

      const [resA, resB] = await Promise.all([
        handleApiRequest(
          new Request('http://localhost:8787/api/auth/bootstrap-owner', {
            method: 'POST',
            headers: {
              authorization: `Bearer ${tokenUidA}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify({ confirmBootstrap: true }),
          }),
          env,
          { tokenVerifier: verifier },
        ),
        handleApiRequest(
          new Request('http://localhost:8787/api/auth/bootstrap-owner', {
            method: 'POST',
            headers: {
              authorization: `Bearer ${tokenUidB}`,
              'content-type': 'application/json',
            },
            body: JSON.stringify({ confirmBootstrap: true }),
          }),
          env,
          { tokenVerifier: verifier },
        ),
      ]);

      const bodies = await Promise.all([
        resA.json() as Promise<{ ok: boolean; status: string }>,
        resB.json() as Promise<{ ok: boolean; status: string }>,
      ]);
      const statuses = [resA.status, resB.status].sort();
      assert.deepEqual(statuses, [200, 409]);

      const winners = bodies.filter((b) => b.status === 'bootstrapped');
      const losers = bodies.filter((b) => b.status === 'identity_conflict');
      assert.equal(winners.length, 1);
      assert.equal(losers.length, 1);

      assert.deepEqual(await getTableCounts(db), {
        system_settings: 1,
        app_users: 1,
        user_identities: 1,
        audit_logs: 1,
        owners: 1,
      });
    } finally {
      await dispose();
    }
  }
});

test('H1-13 (Local D1): Zero-row update when target does not exist, lacks verified identity link, or is blocked creates 0 markers and 0 audit logs', async () => {
  const { db, dispose } = await createMigratedLocalD1();
  try {
    const ownerEmail = 'owner.candidate@campus.edu.vn';
    const ownerIdentity: NormalizedTokenIdentity = {
      firebaseUid: 'uid-owner-zero-row',
      normalizedEmail: ownerEmail,
      emailVerified: true,
      authTime: 1_700_000_000,
    };

    // 1. Target user does not exist in app_users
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

    // 2. Target user exists as pending student, but has NO matching user_identities row -> 0-row update!
    await db
      .prepare(
        `INSERT INTO app_users (id, email, display_name, system_role, account_status, created_at, updated_at)
         VALUES ('usr-unlinked-owner', ?1, 'Unlinked Candidate', 'student', 'pending', '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`,
      )
      .bind(ownerEmail)
      .run();

    const unlinkedRes = await attemptOwnerBootstrap(db, {
      targetUserId: 'usr-unlinked-owner',
      identity: ownerIdentity,
      initialOwnerEmail: ownerEmail,
    });
    assert.equal(unlinkedRes.bootstrapped, false);
    assert.equal(unlinkedRes.reason, 'noop-condition-not-met');
    assert.deepEqual(await getTableCounts(db), {
      system_settings: 0,
      app_users: 1,
      user_identities: 0,
      audit_logs: 0,
      owners: 0,
    });

    // 3. Target user is blocked (even with user_identities linked) -> 0-row update!
    await db
      .prepare("UPDATE app_users SET account_status = 'blocked' WHERE id = 'usr-unlinked-owner'")
      .run();
    await db
      .prepare(
        `INSERT INTO user_identities (id, user_id, provider, firebase_uid, provider_email, email_verified, linked_at)
         VALUES ('ui-blocked', 'usr-unlinked-owner', 'google.com', ?1, ?2, 1, '2026-12-04T00:00:00Z')`,
      )
      .bind(ownerIdentity.firebaseUid, ownerEmail)
      .run();

    const blockedRes = await attemptOwnerBootstrap(db, {
      targetUserId: 'usr-unlinked-owner',
      identity: ownerIdentity,
      initialOwnerEmail: ownerEmail,
    });
    assert.equal(blockedRes.bootstrapped, false);
    assert.equal(blockedRes.reason, 'noop-condition-not-met');

    assert.deepEqual(await getTableCounts(db), {
      system_settings: 0,
      app_users: 1,
      user_identities: 1,
      audit_logs: 0,
      owners: 0,
    });
  } finally {
    await dispose();
  }
});

test('H1-14 & H1-15 (Local D1): Database triggers block invalid marker insert, marker update/delete, and audit_logs update/delete', async () => {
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
    const boot = await executeOwnerBootstrap(db, {
      identity: {
        firebaseUid: 'uid-trigger-owner',
        normalizedEmail: ownerEmail,
        emailVerified: true,
        authTime: 1_700_000_000,
      },
      initialOwnerEmail: ownerEmail,
    });
    assert.equal(boot.bootstrapped, true);
    assert.equal(boot.status, 'bootstrapped');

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

test('End-to-end local D1 read-only AccountStateReader + FirebaseTokenVerifier + Worker GET /api/auth/session integration', async () => {
  const { db, dispose } = await createMigratedLocalD1();
  try {
    // Seed active, pending, and blocked users in local D1 (sv01 linked in user_identities, sv03 and sv04 pre-provisioned)
    await db
      .prepare(
        `INSERT INTO app_users (id, email, display_name, student_code, system_role, account_status, min_valid_auth_time, created_at, updated_at)
         VALUES
           ('usr-sv01', 'sv01@example.test', 'Nguyễn Thảo Linh', 'YK24001', 'student', 'active', 1700000000, '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z'),
           ('usr-sv03', 'sv03@example.test', 'Lê Hoàng Nam', 'YK24003', 'student', 'pending', NULL, '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z'),
           ('usr-sv04', 'sv04@example.test', 'Phạm Minh Tuấn', 'DD25004', 'student', 'blocked', NULL, '2026-12-04T00:00:00Z', '2026-12-04T00:00:00Z')`,
      )
      .run();

    await db
      .prepare(
        `INSERT INTO user_identities (id, user_id, provider, firebase_uid, provider_email, email_verified, linked_at)
         VALUES ('ui-sv01', 'usr-sv01', 'google.com', 'uid-real-sv01', 'sv01@example.test', 1, '2026-12-04T00:00:00Z')`,
      )
      .run();

    const { verifier, env, signToken } = await createLocalJwtTestHarness(db);
    const reader = createD1AccountStateReader(db);

    const countsBeforeAllGets = await getTableCounts(db);
    assert.deepEqual(countsBeforeAllGets, {
      system_settings: 0,
      app_users: 3,
      user_identities: 1,
      audit_logs: 0,
      owners: 0,
    });

    // 1. Active linked student -> 200 active
    const activeToken = await signToken({ email: '  SV01@Example.Test ', uid: 'uid-real-sv01' });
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
    const staleToken = await signToken({
      email: 'sv01@example.test',
      uid: 'uid-real-sv01',
      authTime: 1_699_999_999,
    });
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

    // 3. Pending pre-provisioned user -> 200 with status: 'pending' (read-only, does not write user_identities)
    const pendingToken = await signToken({ email: 'sv03@example.test', uid: 'uid-real-sv03' });
    const pendingRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: `Bearer ${pendingToken}` },
      }),
      env,
      { tokenVerifier: verifier, accountStateReader: reader },
    );
    assert.equal(pendingRes.status, 200);
    const pendingBody = (await pendingRes.json()) as Record<string, unknown>;
    assert.equal(pendingBody.status, 'pending');

    // 4. Blocked pre-provisioned user -> 200 with status: 'blocked', user: null (Option B blocked session contract)
    const blockedToken = await signToken({ email: 'sv04@example.test', uid: 'uid-real-sv04' });
    const blockedRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: `Bearer ${blockedToken}` },
      }),
      env,
      { tokenVerifier: verifier, accountStateReader: reader },
    );
    assert.equal(blockedRes.status, 200);
    assert.deepEqual(await blockedRes.json(), {
      email: 'sv04@example.test',
      status: 'blocked',
      user: null,
    });

    // 5. Unknown user -> 200 with status: 'unregistered', user: null
    const unknownToken = await signToken({ email: 'stranger@example.test', uid: 'uid-stranger' });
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

    // 6. Group B3 on real local D1:
    // (a) Same UID ('uid-real-sv01'), email changed in token ('sv01.renamed@example.test'), no conflict in app_users
    // -> resolves usr-sv01 cleanly with 200 active and does NOT mutate app_users.email or user_identities.provider_email
    const renamedNoConflictToken = await signToken({
      email: '  SV01.Renamed@Example.Test ',
      uid: 'uid-real-sv01',
    });
    const renamedRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: `Bearer ${renamedNoConflictToken}` },
      }),
      env,
      { tokenVerifier: verifier, accountStateReader: reader },
    );
    assert.equal(renamedRes.status, 200);
    const renamedBody = (await renamedRes.json()) as Record<string, unknown>;
    assert.equal(renamedBody.email, 'sv01.renamed@example.test');
    assert.equal(renamedBody.status, 'active');
    assert.equal((renamedBody.user as { id: string }).id, 'usr-sv01');
    assert.equal((renamedBody.user as { email: string }).email, 'sv01@example.test');

    const storedAfterRenameGet = await db
      .prepare(
        `SELECT u.email AS user_email, ui.provider_email AS provider_email
         FROM app_users u
         INNER JOIN user_identities ui ON ui.user_id = u.id
         WHERE u.id = 'usr-sv01'`,
      )
      .first<{ user_email: string; provider_email: string }>();
    assert.deepEqual(storedAfterRenameGet, {
      user_email: 'sv01@example.test',
      provider_email: 'sv01@example.test',
    });

    // (b) Same UID ('uid-real-sv01'), email changed in token to 'sv03@example.test' (owned by usr-sv03)
    // -> fails closed with HTTP 500
    const renamedConflictToken = await signToken({
      email: 'sv03@example.test',
      uid: 'uid-real-sv01',
    });
    const renamedConflictRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: `Bearer ${renamedConflictToken}` },
      }),
      env,
      { tokenVerifier: verifier, accountStateReader: reader },
    );
    assert.equal(renamedConflictRes.status, 500);

    // (c) Different UID ('uid-impostor-sv01'), same email ('sv01@example.test' already linked to 'uid-real-sv01')
    // -> fails closed with HTTP 500 and never resolves into usr-sv01
    const differentUidSameEmailToken = await signToken({
      email: 'sv01@example.test',
      uid: 'uid-impostor-sv01',
    });
    const differentUidRes = await handleApiRequest(
      new Request('http://localhost:8787/api/auth/session', {
        method: 'GET',
        headers: { authorization: `Bearer ${differentUidSameEmailToken}` },
      }),
      env,
      { tokenVerifier: verifier, accountStateReader: reader },
    );
    assert.equal(differentUidRes.status, 500);

    // 7. Direct D1AccountStateReader assertions for StaleAuthTimeError and email conflict on real D1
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

    // Confirm all GET /api/auth/session requests performed 0 writes to D1
    const countsAfterAllGets = await getTableCounts(db);
    assert.deepEqual(countsAfterAllGets, countsBeforeAllGets);
  } finally {
    await dispose();
  }
});
