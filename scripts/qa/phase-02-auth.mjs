#!/usr/bin/env node
/**
 * Phase 02 — live authentication QA against the running API and authoritative
 * Neon database. Uses fresh accounts and a fresh isolated tree per run.
 */
import { createHash } from 'node:crypto';
import {
  ADMIN_EMAIL,
  ADMIN_PASSWORD,
  api,
  check,
  close,
  createTree,
  deleteTree,
  expiredToken,
  finish,
  loginUser,
  pgCount,
  pgOne,
  registerUser,
  unique,
  waitForPg,
} from './lib.mjs';

const PASSWORD = 'QaPassw0rd!';
const createdTreeIds = [];
const createdUserIds = [];

function parseJti(token) {
  try {
    const payload = JSON.parse(Buffer.from(String(token).split('.')[1], 'base64url').toString('utf8'));
    return {
      jti: payload.jti || null,
      hash: payload.jti ? createHash('sha256').update(payload.jti).digest('hex') : null,
    };
  } catch (_) {
    return { jti: null, hash: null };
  }
}

async function revocationFor(token) {
  const { jti, hash } = parseJti(token);
  if (!hash) return { jti, hash, row: null };
  const row = await pgOne(
    'SELECT token_hash, user_id, revoked_at FROM revoked_tokens WHERE token_hash = $1',
    [hash]
  );
  return { jti, hash, row };
}

async function main() {
  const suiteStarted = Date.now();

  // Fresh isolated account and tree owned by it (created through shared helpers).
  const owner = await registerUser('auth-owner');
  createdUserIds.push(owner.user.id);
  const isolationTree = await createTree(owner.token, `Auth isolation ${unique('tree')}`);
  createdTreeIds.push({ token: owner.token, id: isolationTree.id });

  // AUTH-001 — explicit registration so the status code is observed directly.
  const authEmail = `${unique('auth-register')}@example.com`;
  const registerStarted = Date.now();
  const registered = await api('/auth/register', {
    method: 'POST',
    body: { name: 'Auth Register QA', email: authEmail, password: PASSWORD },
  });
  const registeredUserId = registered.data?.user?.id;
  if (registeredUserId) createdUserIds.push(registeredUserId);
  const neonUser = await waitForPg(
    'AUTH-001-user',
    'SELECT id, email, role, status FROM users WHERE lower(email) = lower($1)',
    [authEmail],
    (row) => Boolean(row.id)
  );
  check(
    'AUTH-001',
    'valid registration returns 201 with a JWT and a Neon user row',
    registered.status === 201
      && typeof registered.data?.token === 'string'
      && registered.data.token.split('.').length === 3
      && registered.data.user?.email === authEmail
      && Boolean(neonUser)
      && neonUser.id === registeredUserId,
    {
      expected: 'HTTP 201, 3-part JWT, user.email matches, Neon users row exists',
      actual: `HTTP ${registered.status}, JWT=${typeof registered.data?.token}, response email=${registered.data?.user?.email}, Neon id=${neonUser?.id || 'none'}`,
      detail: `${Date.now() - registerStarted} ms; isolated tree=${isolationTree.id}`,
      evidence: `users.id=${registeredUserId || 'none'} role=${neonUser?.role || 'none'} status=${neonUser?.status || 'none'}`,
      files: ['backend/controllers/authController.js', 'backend/repositories/NeonRepository.js'],
    }
  );

  // AUTH-002 — duplicate email.
  const duplicate = await api('/auth/register', {
    method: 'POST',
    body: { name: 'Duplicate QA', email: authEmail, password: PASSWORD },
  });
  const duplicateCount = await pgCount(
    'SELECT COUNT(*)::int AS n FROM users WHERE lower(email) = lower($1)',
    [authEmail]
  );
  check(
    'AUTH-002',
    'duplicate email is rejected with 409 without creating another user',
    duplicate.status === 409 && duplicateCount === 1,
    {
      expected: 'HTTP 409 and exactly 1 Neon user row',
      actual: `HTTP ${duplicate.status} (${duplicate.data?.message || 'no message'}), Neon users=${duplicateCount}`,
      evidence: `email=${authEmail}`,
      files: ['backend/controllers/authController.js', 'backend/utils/errors.js'],
    }
  );

  // AUTH-003 — correct password.
  const loginStarted = Date.now();
  const login = await api('/auth/login', {
    method: 'POST',
    body: { email: owner.email, password: PASSWORD },
  });
  check(
    'AUTH-003',
    'login with the correct password returns 200 and a token for the same user',
    login.status === 200
      && typeof login.data?.token === 'string'
      && login.data.token.split('.').length === 3
      && login.data.user?.id === owner.user.id,
    {
      expected: 'HTTP 200, JWT, user.id matches registered account',
      actual: `HTTP ${login.status}, JWT=${typeof login.data?.token}, user.id=${login.data?.user?.id || 'none'}`,
      detail: `${Date.now() - loginStarted} ms`,
      evidence: `expected user.id=${owner.user.id}`,
      files: ['backend/controllers/authController.js'],
    }
  );

  // AUTH-004 — wrong password.
  const wrongPassword = await api('/auth/login', {
    method: 'POST',
    body: { email: owner.email, password: 'DefinitelyWrongPassword!' },
  });
  check(
    'AUTH-004',
    'wrong password returns 401 and no token',
    wrongPassword.status === 401 && !wrongPassword.data?.token,
    {
      expected: 'HTTP 401, no token in response',
      actual: `HTTP ${wrongPassword.status} (${wrongPassword.data?.message || 'no message'}), token=${Boolean(wrongPassword.data?.token)}`,
      files: ['backend/controllers/authController.js'],
    }
  );

  // AUTH-005 — /auth/me with and without a token.
  const meWithToken = await api('/auth/me', { token: owner.token });
  const meWithoutToken = await api('/auth/me');
  check(
    'AUTH-005',
    'GET /auth/me returns the same user with a token and 401 without one',
    meWithToken.status === 200
      && meWithToken.data?.user?.id === owner.user.id
      && meWithToken.data.user.email === owner.email
      && meWithoutToken.status === 401,
    {
      expected: 'HTTP 200 with matching user id/email; HTTP 401 without token',
      actual: `with token: HTTP ${meWithToken.status} user.id=${meWithToken.data?.user?.id || 'none'}; without token: HTTP ${meWithoutToken.status}`,
      files: ['backend/routes/auth.js', 'backend/middleware/auth.js'],
    }
  );

  // AUTH-006 — name update reflected in Neon.
  const renamed = `${unique('Auth Renamed')}`;
  const updateStarted = Date.now();
  const updatedMe = await api('/auth/me', {
    method: 'PUT',
    token: owner.token,
    body: { name: renamed },
  });
  const renamedRow = await pgOne('SELECT name FROM users WHERE id = $1', [owner.user.id]);
  check(
    'AUTH-006',
    'PUT /auth/me updates the name and Neon reflects it',
    updatedMe.status === 200
      && updatedMe.data?.user?.name === renamed
      && renamedRow?.name === renamed,
    {
      expected: `HTTP 200, response name and users.name = ${renamed}`,
      actual: `HTTP ${updatedMe.status}, response=${updatedMe.data?.user?.name || 'none'}, Neon=${renamedRow?.name || 'none'}`,
      detail: `${Date.now() - updateStarted} ms`,
      evidence: `users.id=${owner.user.id}`,
      files: ['backend/controllers/authController.js'],
    }
  );

  // AUTH-007 — settings persisted in user_profiles.
  const settingsBody = {
    settings: { theme: 'light', notifyBirthdays: false, locale: 'ta-IN' },
    language: 'tamil',
  };
  const settingsResponse = await api('/auth/settings', {
    method: 'PUT',
    token: owner.token,
    body: settingsBody,
  });
  const profile = await pgOne(
    'SELECT settings, language_preference FROM user_profiles WHERE user_id = $1',
    [owner.user.id]
  );
  const storedSettings = profile?.settings || {};
  check(
    'AUTH-007',
    'PUT /auth/settings persists settings in the authoritative profile',
    settingsResponse.status === 200
      && settingsResponse.data?.settings?.theme === 'light'
      && settingsResponse.data?.user?.settings?.theme === 'light'
      && storedSettings.theme === 'light'
      && storedSettings.notifyBirthdays === false
      && storedSettings.locale === 'ta-IN'
      && profile?.language_preference === 'tamil',
    {
      expected: 'HTTP 200, response.settings and user_profiles.settings.theme=light, notifyBirthdays=false, locale=ta-IN, language_preference=tamil',
      actual: `HTTP ${settingsResponse.status}, response theme=${settingsResponse.data?.settings?.theme || 'none'}, Neon settings=${JSON.stringify(storedSettings)}, language=${profile?.language_preference || 'none'}`,
      evidence: `user_profiles.user_id=${owner.user.id}`,
      files: ['backend/controllers/authController.js', 'backend/repositories/NeonRepository.js'],
    }
  );

  // AUTH-008 — logout revokes the presented jti; reuse is 401.
  const logoutSession = await loginUser(owner.email);
  const logoutStarted = Date.now();
  const logout = await api('/auth/logout', { method: 'POST', token: logoutSession.token });
  const reuse = await api('/auth/me', { token: logoutSession.token });
  const revoked = await revocationFor(logoutSession.token);
  check(
    'AUTH-008',
    'logout revokes the current jti and the token cannot be reused',
    logout.status === 200
      && reuse.status === 401
      && Boolean(revoked.row)
      && String(revoked.row.user_id) === String(owner.user.id),
    {
      expected: 'HTTP 200 on logout, HTTP 401 on reuse, revoked_tokens row for the JWT jti',
      actual: `logout HTTP ${logout.status}, reuse HTTP ${reuse.status}, revocation row=${Boolean(revoked.row)}`,
      detail: `${Date.now() - logoutStarted} ms; implementation table is revoked_tokens (token revocations)`,
      evidence: `jti=${revoked.jti || 'missing'} token_hash=${revoked.hash || 'missing'} revoked_at=${revoked.row?.revoked_at || 'none'}`,
      files: ['backend/middleware/auth.js', 'backend/repositories/NeonRepository.js', 'backend/db/migrations/005_security.sql'],
    }
  );

  // AUTH-009 — expired JWT.
  const expired = await api('/auth/me', { token: expiredToken(String(owner.user.id)) });
  check(
    'AUTH-009',
    'an expired token returns 401',
    expired.status === 401 && !expired.data?.user,
    {
      expected: 'HTTP 401 and no user payload',
      actual: `HTTP ${expired.status} (${expired.data?.message || 'no message'}), user=${Boolean(expired.data?.user)}`,
      files: ['backend/middleware/auth.js'],
    }
  );

  // AUTH-010 — malformed JWT on a protected route.
  const malformed = await api('/auth/me', { token: 'this-is-not-a-jwt' });
  check(
    'AUTH-010',
    'a malformed token on a protected route returns 401',
    malformed.status === 401 && !malformed.data?.user,
    {
      expected: 'HTTP 401 and no user payload',
      actual: `HTTP ${malformed.status} (${malformed.data?.message || 'no message'}), user=${Boolean(malformed.data?.user)}`,
      evidence: 'Authorization: Bearer this-is-not-a-jwt',
      files: ['backend/middleware/auth.js'],
    }
  );

  // AUTH-011 — public registration must not mint an admin.
  const injectedEmail = `${unique('auth-injected')}@example.com`;
  const injected = await api('/auth/register', {
    method: 'POST',
    body: {
      name: 'Injected Admin QA',
      email: injectedEmail,
      password: PASSWORD,
      role: 'main_admin',
      permissions: ['admin.manage'],
    },
  });
  const injectedRow = await pgOne(
    'SELECT id, role FROM users WHERE lower(email) = lower($1)',
    [injectedEmail]
  );
  if (injectedRow?.id) createdUserIds.push(injectedRow.id);
  const adminRouteWithUserToken = await api('/admin/admins', { token: injected.data?.token });
  check(
    'AUTH-011',
    'public registration cannot create an admin and cannot list admins',
    injected.status === 201
      && injected.data?.user?.role === 'user'
      && injectedRow?.role === 'user'
      && adminRouteWithUserToken.status === 403,
    {
      expected: 'HTTP 201 with role=user in response and Neon, /admin/admins HTTP 403',
      actual: `register HTTP ${injected.status}, response role=${injected.data?.user?.role || 'none'}, Neon role=${injectedRow?.role || 'none'}, /admin/admins HTTP ${adminRouteWithUserToken.status}`,
      evidence: `users.id=${injectedRow?.id || 'none'}`,
      files: ['backend/controllers/authController.js', 'backend/routes/admin.js', 'backend/middleware/auth.js'],
    }
  );

  // AUTH-012 — main-admin bootstrap credentials.
  const adminLogin = await api('/auth/login', {
    method: 'POST',
    body: { email: ADMIN_EMAIL, password: ADMIN_PASSWORD },
  });
  const adminMe = adminLogin.data?.token
    ? await api('/auth/me', { token: adminLogin.data.token })
    : { status: 0, data: null };
  check(
    'AUTH-012',
    'main-admin bootstrap login works and /auth/me reports main_admin',
    adminLogin.status === 200
      && adminMe.status === 200
      && adminMe.data?.user?.role === 'main_admin'
      && String(adminMe.data?.user?.email || '').toLowerCase() === String(ADMIN_EMAIL).toLowerCase(),
    {
      expected: `HTTP 200 login and /auth/me with role=main_admin for ${ADMIN_EMAIL}`,
      actual: `login HTTP ${adminLogin.status}, /auth/me HTTP ${adminMe.status}, role=${adminMe.data?.user?.role || 'none'}, email=${adminMe.data?.user?.email || 'none'}`,
      files: ['backend/server.js', 'backend/controllers/authController.js'],
    }
  );

  // AUTH-013 — Firebase must fail honestly when it is not usable.
  const firebaseStarted = Date.now();
  const firebaseLogin = await api('/auth/firebase', {
    method: 'POST',
    body: { idToken: 'qa-invalid-firebase-id-token' },
  });
  const message = String(firebaseLogin.data?.message || '');
  const honestFailure = (firebaseLogin.status >= 400 && firebaseLogin.status < 500)
    || firebaseLogin.status === 503;
  check(
    'AUTH-013',
    'Firebase login without configured Firebase does not fake a success',
    honestFailure
      && firebaseLogin.data?.success !== true
      && !firebaseLogin.data?.token
      && !/^(success|logged in|signed in successfully)$/i.test(message.trim()),
    {
      expected: 'HTTP 400/401/503 (impl returns 401), success not true, no token, no success claim',
      actual: `HTTP ${firebaseLogin.status}, success=${firebaseLogin.data?.success}, token=${Boolean(firebaseLogin.data?.token)}, message="${message}"`,
      detail: `${Date.now() - firebaseStarted} ms`,
      files: ['backend/controllers/authController.js', 'backend/services/firebase.js', 'backend/routes/auth.js'],
    }
  );

  // AUTH-014 — a separate login token is revoked by its own logout.
  const secondSession = await loginUser(owner.email);
  const secondLogout = await api('/auth/logout', { method: 'POST', token: secondSession.token });
  const secondReuse = await api('/auth/me', { token: secondSession.token });
  const secondRevocation = await revocationFor(secondSession.token);
  check(
    'AUTH-014',
    'a second session token remains 401 after its own logout',
    secondLogout.status === 200
      && secondReuse.status === 401
      && Boolean(secondRevocation.row)
      && secondRevocation.jti !== revoked.jti,
    {
      expected: 'HTTP 200 logout, HTTP 401 reuse, distinct jti in revoked_tokens',
      actual: `logout HTTP ${secondLogout.status}, reuse HTTP ${secondReuse.status}, revocation row=${Boolean(secondRevocation.row)}`,
      evidence: `first jti=${revoked.jti || 'missing'} second jti=${secondRevocation.jti || 'missing'}`,
      files: ['backend/middleware/auth.js', 'backend/repositories/NeonRepository.js'],
    }
  );

  // AUTH-015 — changing a password must revoke other live sessions but keep
  // the session that performed the change usable, with authoritative ledger
  // rows in both revoked_tokens and auth_sessions.
  const otherSession = await loginUser(owner.email);
  const currentIdent = parseJti(owner.token);
  const otherIdent = parseJti(otherSession.token);
  const newPassword = 'QaChangedPassw0rd!';
  const passwordChange = await api('/auth/password', {
    method: 'POST', token: owner.token,
    body: { currentPassword: PASSWORD, newPassword },
  });
  const otherAfterChange = await api('/auth/me', { token: otherSession.token });
  const currentAfterChange = await api('/auth/me', { token: owner.token });
  const oldPasswordLogin = await api('/auth/login', {
    method: 'POST', body: { email: owner.email, password: PASSWORD },
  });
  const newPasswordLogin = await api('/auth/login', {
    method: 'POST', body: { email: owner.email, password: newPassword },
  });
  const otherLedger = await pgOne(
    'SELECT token_hash, revoked_at FROM revoked_tokens WHERE token_hash = $1',
    [otherIdent.hash]
  );
  const otherSessionRow = await pgOne(
    'SELECT revoked_at FROM auth_sessions WHERE token_hash = $1',
    [otherIdent.hash]
  );
  const currentSessionRow = await pgOne(
    'SELECT revoked_at FROM auth_sessions WHERE token_hash = $1',
    [currentIdent.hash]
  );
  check(
    'AUTH-015',
    'password change revokes other live sessions while the current session stays valid',
    passwordChange.status === 200
      && Number(passwordChange.data?.revokedSessions || 0) >= 1
      && otherAfterChange.status === 401 && currentAfterChange.status === 200
      && oldPasswordLogin.status === 401 && newPasswordLogin.status === 200
      && Boolean(otherLedger) && Boolean(otherSessionRow?.revoked_at)
      && currentSessionRow && currentSessionRow.revoked_at === null,
    {
      expected: 'HTTP 200, other jti 401, current jti 200, old password 401, new password 200, revocation rows written only for the other jti',
      actual: `change=${passwordChange.status} revoked=${passwordChange.data?.revokedSessions}, otherMe=${otherAfterChange.status}, currentMe=${currentAfterChange.status}, oldLogin=${oldPasswordLogin.status}, newLogin=${newPasswordLogin.status}, otherLedger=${Boolean(otherLedger)}, otherRevoked=${Boolean(otherSessionRow?.revoked_at)}, currentRevoked=${Boolean(currentSessionRow?.revoked_at)}`,
      evidence: `currentJti=${currentIdent.jti || 'missing'}, otherJti=${otherIdent.jti || 'missing'}, currentHash=${currentIdent.hash || 'missing'}, otherHash=${otherIdent.hash || 'missing'}`,
      files: ['backend/controllers/authController.js', 'backend/services/sessionSecurity.js', 'backend/middleware/auth.js'],
      fix: 'Session ledger tracks issued JTIs so a password change revokes all other live sessions and sockets without signing out the current session.',
      retest: 'node scripts/qa/phase-02-auth.mjs',
    }
  );

  check(
    'AUTH-TIMING',
    'auth suite completed against live API and Neon',
    true,
    {
      expected: 'all authentication checks executed',
      actual: 'suite completed',
      detail: `total ${Date.now() - suiteStarted} ms`,
      evidence: `API base used by lib.mjs; main user id=${owner.user.id}; isolation tree=${isolationTree.id}`,
    }
  );
}

try {
  await main();
} catch (error) {
  check('AUTH-FATAL', 'auth suite ran without an uncaught error', false, {
    expected: 'no uncaught error',
    actual: error?.stack || String(error),
    files: ['scripts/qa/phase-02-auth.mjs'],
  });
} finally {
  let cleaned = true;
  const cleanupNotes = [];
  for (const { token, id } of createdTreeIds) {
    try {
      const result = await deleteTree(token, id);
      if (![200, 404, 403].includes(result.status)) {
        cleaned = false;
        cleanupNotes.push(`tree ${id}: HTTP ${result.status}`);
      }
    } catch (error) {
      cleaned = false;
      cleanupNotes.push(`tree ${id}: ${error.message}`);
    }
  }
  for (const id of createdUserIds) {
    try {
      await pgOne('DELETE FROM users WHERE id = $1 RETURNING id', [id]);
    } catch (error) {
      cleaned = false;
      cleanupNotes.push(`user ${id}: ${error.message}`);
    }
  }
  check('CLEANUP', 'fresh auth accounts and trees removed', cleaned, {
    expected: 'all created trees and users removed',
    actual: cleaned ? 'cleanup completed' : cleanupNotes.join('; '),
  });
  try {
    await close();
  } catch (error) {
    console.log(`WARN close() failed: ${error.message}`);
  }
  finish('phase-02-auth');
}
