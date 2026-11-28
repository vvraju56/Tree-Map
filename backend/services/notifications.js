'use strict';

/**
 * Firebase Cloud Messaging fan-out for KinMap events.
 *
 * Device tokens live in Neon-backed user profiles. Every attempt — delivered,
 * skipped, or failed — is written back to Neon so the UI never claims a push
 * was sent when Firebase is unconfigured or delivery failed.
 */
const repo = require('../repositories/NeonRepository');
const firebase = require('./firebase');
const { idOf } = require('../utils/access');

const stringifyData = (data = {}) => Object.fromEntries(
  Object.entries(data).map(([key, value]) => [key, String(value)])
);

async function record(userId, eventType, title, body, data, status, reason) {
  try {
    await repo.appendNotificationDelivery({
      userId, eventType, title, body, data, status, reason,
    });
  } catch (error) {
    console.warn('[kinmap][notifications] delivery log failed:', error.message);
  }
}

async function notifyUser(userId, { title, body, data = {}, eventType = 'notification' } = {}) {
  const recipientId = idOf(userId);
  if (!recipientId) return { sent: false, reason: 'no-recipient' };

  let tokens = [];
  try {
    const [deviceTokens, profile] = await Promise.all([
      repo.listDeviceTokens(recipientId),
      repo.getUserProfile(recipientId),
    ]);
    // Normalized tokens are canonical; the JSON array is only a legacy fallback.
    tokens = (deviceTokens.length ? deviceTokens : (profile?.settings?.fcmTokens || []))
      .filter(Boolean).map(String);
  } catch (error) {
    await record(recipientId, eventType, title, body, data, 'failed', `Token lookup failed: ${error.message}`);
    return { sent: false, reason: 'token-lookup-failed', error: error.message };
  }

  if (!tokens.length) {
    await record(recipientId, eventType, title, body, data, 'skipped', 'no-device-token');
    return { sent: false, reason: 'no-device-token' };
  }

  const results = await Promise.all(tokens.map((token) => firebase.sendPush({
    token,
    title,
    body,
    data: stringifyData(data),
  })));

  const succeeded = results.filter((result) => result.sent);
  const failures = results.filter((result) => !result.sent);
  await record(
    recipientId, eventType, title, body, data,
    succeeded.length ? 'sent' : 'failed',
    failures.map((result) => result.error || result.reason).filter(Boolean).join('; ') || null
  );
  return { sent: succeeded.length > 0, results };
}

async function notifyUsers(userIds, options) {
  const unique = [...new Set((userIds || []).filter(Boolean).map((id) => idOf(id)))];
  const results = await Promise.all(unique.map((userId) => notifyUser(userId, options)));
  return {
    recipients: unique.length,
    delivered: results.filter((result) => result.sent).length,
    results,
  };
}

/** Notify the tree owner and collaborators, excluding the acting user. */
async function notifyTreeParticipants(treeId, options = {}) {
  try {
    const tree = await repo.getTree(treeId);
    if (!tree) return { recipients: 0, delivered: 0 };
    const collaborators = await repo.listTreeCollaborators(idOf(tree));
    const ids = [idOf(tree.owner), ...collaborators.map((user) => user.id)]
      .filter((id) => id && String(id) !== String(options.excludeUserId || ''));
    return notifyUsers(ids, options);
  } catch (error) {
    console.warn('[kinmap][notifications] participant lookup failed:', error.message);
    return { recipients: 0, delivered: 0, error: error.message };
  }
}

module.exports = { notifyUser, notifyUsers, notifyTreeParticipants };
