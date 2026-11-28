/**
 * QA phase 13 — Firebase Storage/FCM honesty checks against the running API.
 *
 * Nothing is mocked: photo endpoints, FCM registration and notification
 * bookkeeping all use the live backend and Neon. Hosted Firebase verification
 * is explicitly skipped unless real credentials are present.
 */
import { createHash } from 'node:crypto';

import {
  api, check, skip, info, finish, close, wait, STAMP,
  registerUser, loginUser, createTree, deleteTree, addMember,
  pgOne, pgCount, ADMIN_EMAIL, ADMIN_PASSWORD,
} from './lib.mjs';

// 8-byte PNG signature: below parseImageDataUrl's 16-byte floor.
const TINY_IMAGE = 'data:image/png;base64,iVBORw0KGgo=';
// Valid 1x1 PNG with correct magic bytes.
const VALID_IMAGE = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/l5sAAAAASUVORK5CYII=';

const trees = [];
const userIds = [];
let ownerToken = null;
let observerToken = null;
let adminToken = null;

const brief = (value) => {
  try { return String(JSON.stringify(value)).slice(0, 800); } catch { return String(value).slice(0, 800); }
};

async function waitForRow(sql, params, predicate, label, timeout = 8000) {
  const deadline = Date.now() + timeout;
  while (Date.now() < deadline) {
    const row = await pgOne(sql, params);
    if (row && predicate(row)) return row;
    await wait(150);
  }
  check(`STORAGE-WAIT-${label}`, `authoritative delivery row appears (${label})`, false, {
    expected: 'matching notification_deliveries row',
    actual: 'timed out',
  });
  return null;
}

async function ensureAdmin() {
  if (adminToken) return adminToken;
  const result = await loginUser(ADMIN_EMAIL, ADMIN_PASSWORD);
  adminToken = result.token;
  return adminToken;
}

async function cleanup() {
  for (const treeId of trees.splice(0)) {
    try { if (ownerToken) await deleteTree(ownerToken, treeId); } catch { /* best effort */ }
  }
  try {
    const token = await ensureAdmin();
    for (const userId of userIds.splice(0)) {
      try { await api(`/admin/users/${userId}`, { method: 'DELETE', token }); } catch { /* best effort */ }
    }
  } catch { /* admin cleanup is best effort */ }
}

async function main() {
  info('phase', '13 storage/FCM');
  const health = await api('/health');
  const firebaseState = health.data?.databases?.firebase;
  const firebaseDisabled = firebaseState === 'disabled';
  check('STORAGE-001', 'health reports Firebase state honestly for this deployment',
    health.status === 200 && typeof firebaseState === 'string'
      && ['disabled', 'configured'].includes(firebaseState), {
        expected: 'health.databases.firebase is a known string state',
        actual: `HTTP ${health.status}, firebase=${firebaseState}`,
        evidence: brief(health.data?.databases),
      });

  const owner = await registerUser('p13-owner');
  ownerToken = owner.token;
  const ownerId = String(owner.user.id);
  userIds.push(ownerId);

  const tree = await createTree(ownerToken, `Qa13 Storage ${STAMP}`);
  trees.push(tree.id);

  const tiny = await api('/auth/photo', { method: 'POST', token: ownerToken, body: { dataUrl: TINY_IMAGE } });
  const invalidMagic = await api('/auth/photo', {
    method: 'POST', token: ownerToken,
    body: { dataUrl: 'data:image/png;base64,AAAAAAAAAAAAAAAAAAAA' },
  });
  check('STORAGE-002', 'POST /auth/photo with tiny/invalid image returns 400 before any Storage check',
    tiny.status === 400 && invalidMagic.status === 400
      && /small|match|data url/i.test(`${tiny.data?.message} ${invalidMagic.data?.message}`), {
        expected: 'HTTP 400 validation error for both fixtures',
        actual: `tiny=${tiny.status} (${tiny.data?.message}), invalid=${invalidMagic.status} (${invalidMagic.data?.message})`,
      });

  const avatarBefore = await pgOne('SELECT avatar_url FROM user_profiles WHERE user_id = $1', [ownerId]);
  if (firebaseDisabled) {
    const validProfilePhoto = await api('/auth/photo', {
      method: 'POST', token: ownerToken, body: { dataUrl: VALID_IMAGE },
    });
    const avatarAfter = await pgOne('SELECT avatar_url FROM user_profiles WHERE user_id = $1', [ownerId]);
    check('STORAGE-003', 'valid POST /auth/photo returns honest 501 when Storage is unconfigured and leaves avatar unchanged',
      validProfilePhoto.status === 501 && validProfilePhoto.data?.success === false
        && /Firebase Storage is not configured/i.test(String(validProfilePhoto.data?.message || ''))
        && (avatarAfter?.avatar_url || null) === (avatarBefore?.avatar_url || null), {
          expected: 'HTTP 501 honest failure, user_profiles.avatar_url unchanged',
          actual: `HTTP ${validProfilePhoto.status} (${validProfilePhoto.data?.message}), avatar=${brief(avatarAfter?.avatar_url)}`,
        });
  } else {
    skip('STORAGE-003', 'Firebase Storage is configured on this API; local unconfigured 501 path cannot be exercised');
  }

  const person = await addMember(ownerToken, tree.id, { originalName: `Qa13 Person ${STAMP}` });
  const memberAuditBefore = await pgCount(
    'SELECT count(*)::int AS n FROM activity_logs WHERE tree_id = $1 AND action IN ($2,$3)',
    [tree.id, 'person.photo_uploaded', 'person.photo_removed']
  );
  const personBefore = await pgOne('SELECT photo_url FROM people WHERE id = $1', [person.id]);
  if (firebaseDisabled) {
    const memberPhoto = await api(`/members/${person.id}/photo`, {
      method: 'POST', token: ownerToken, body: { dataUrl: VALID_IMAGE },
    });
    const memberAuditAfter = await pgCount(
      'SELECT count(*)::int AS n FROM activity_logs WHERE tree_id = $1 AND action IN ($2,$3)',
      [tree.id, 'person.photo_uploaded', 'person.photo_removed']
    );
    const personAfter = await pgOne('SELECT photo_url FROM people WHERE id = $1', [person.id]);
    check('STORAGE-004', 'valid POST /members/:id/photo returns honest 501 when disabled and writes no audit row',
      memberPhoto.status === 501 && memberPhoto.data?.success === false
        && /Firebase Storage is not configured/i.test(String(memberPhoto.data?.message || ''))
        && memberAuditAfter === memberAuditBefore
        && (personAfter?.photo_url || null) === (personBefore?.photo_url || null), {
          expected: 'HTTP 501, no photo audit rows, people.photo_url unchanged',
          actual: `HTTP ${memberPhoto.status}, audits=${memberAuditBefore}→${memberAuditAfter}, photo=${brief(personAfter?.photo_url)}`,
        });
  } else {
    skip('STORAGE-004', 'Firebase Storage is configured on this API; local unconfigured 501 path cannot be exercised');
  }

  const observer = await registerUser('p13-observer');
  observerToken = observer.token;
  const observerEmail = observer.email;
  const observerId = String(observer.user.id);
  userIds.push(observerId);
  const deliveryWindowStart = new Date(Date.now() - 2000);

  const invite = await api(`/invites/tree/${tree.id}`, {
    method: 'POST', token: ownerToken,
    body: { email: observerEmail, role: 'viewer' },
  });
  const rawInvite = String(invite.data?.inviteUrl || '').split('/invite/')[1];
  check('STORAGE-SETUP', 'notification observer invitation created', invite.status === 201 && Boolean(rawInvite), {
    expected: 'HTTP 201 invite with a tokenized URL',
    actual: `HTTP ${invite.status}, token=${rawInvite ? 'present' : 'missing'}`,
  });
  if (rawInvite) {
    const accepted = await api(`/invites/accept/${rawInvite}`, { method: 'POST', token: observerToken });
    check('STORAGE-SETUP-ACCEPT', 'observer accepts the invitation', accepted.status === 200, {
      expected: 'HTTP 200',
      actual: `HTTP ${accepted.status}`,
    });
  }

  await addMember(ownerToken, tree.id, { originalName: `Qa13 Notify Without Token ${STAMP}` });
  const skippedRow = await waitForRow(
    `SELECT status, reason, event_type FROM notification_deliveries
       WHERE user_id = $1 AND created_at >= $2 AND event_type = $3
       ORDER BY created_at DESC LIMIT 1`,
    [observerId, deliveryWindowStart, 'person.created'],
    (row) => row.status === 'skipped' && /no-device-token/.test(String(row.reason || '')),
    'no-device-token'
  );
  check('STORAGE-006', 'notification with no FCM token is recorded as skipped/no-device-token',
    Boolean(skippedRow), {
      expected: 'status=skipped, reason contains no-device-token',
      actual: brief(skippedRow),
    });

  const deviceToken = `device-${STAMP}`;
  const fcm = await api('/auth/fcm-token', {
    method: 'POST', token: observerToken, body: { token: deviceToken, platform: 'web' },
  });
  const deviceRow = await pgOne(
    'SELECT token_hash FROM device_tokens WHERE user_id = $1 AND token_hash = $2',
    [observerId, createHash('sha256').update(deviceToken).digest('hex')]
  );
  check('STORAGE-005', 'FCM token registration succeeds without Firebase configured',
    fcm.status === 200 && fcm.data?.success === true && Number(fcm.data?.tokenCount) >= 1
      && Boolean(deviceRow), {
        expected: 'HTTP 200, tokenCount >= 1, hashed device token in Neon',
        actual: `HTTP ${fcm.status}, tokenCount=${fcm.data?.tokenCount}, row=${Boolean(deviceRow)}`,
      });

  if (firebaseDisabled) {
    await addMember(ownerToken, tree.id, { originalName: `Qa13 Notify With Token ${STAMP}` });
    const failedRow = await waitForRow(
      `SELECT status, reason, event_type FROM notification_deliveries
         WHERE user_id = $1 AND created_at >= $2 AND event_type = $3
         ORDER BY created_at DESC LIMIT 1`,
      [observerId, deliveryWindowStart, 'person.created'],
      (row) => row.status === 'failed' && /FCM not configured/i.test(String(row.reason || '')),
      'fcm-disabled-failure'
    );
    const sentCount = await pgCount(
      "SELECT count(*)::int AS n FROM notification_deliveries WHERE user_id = $1 AND created_at >= $2 AND status = 'sent'",
      [observerId, deliveryWindowStart]
    );
    check('STORAGE-007', 'token + disabled Firebase records failed and never records status=sent',
      Boolean(failedRow) && sentCount === 0, {
        expected: 'status=failed with FCM-not-configured reason; zero sent rows',
        actual: `${brief(failedRow)}, sentRows=${sentCount}`,
      });
  } else {
    skip('STORAGE-007', 'Firebase/FCM is configured on this API; disabled-provider failure path cannot be exercised');
  }

  const hostedCredentials = ['FIREBASE_PROJECT_ID', 'FIREBASE_CLIENT_EMAIL', 'FIREBASE_PRIVATE_KEY']
    .filter((key) => Boolean(process.env[key]));
  if (hostedCredentials.length === 0) {
    skip('STORAGE-008', 'BLOCKED: no real Firebase service-account credentials (FIREBASE_PROJECT_ID/FIREBASE_CLIENT_EMAIL/FIREBASE_PRIVATE_KEY) are available; hosted Firebase Auth, Storage and FCM cannot be verified');
  } else {
    skip('STORAGE-008', `BLOCKED: hosted Firebase verification requires live project access and a real device token; only ${hostedCredentials.join(', ')} are present in this process`);
  }
}

try {
  await main();
} catch (error) {
  check('STORAGE-CRASH', 'phase 13 completed without an unhandled exception', false, {
    expected: 'no exception',
    actual: error?.stack || String(error),
  });
} finally {
  await cleanup();
  await close();
  finish('phase-13-storage-fcm');
}
