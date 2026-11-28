'use strict';

const bcrypt = require('bcryptjs');
const repo = require('../repositories/NeonRepository');
const firebase = require('../services/firebase');
const { signToken, writeAudit, revokeCurrentToken } = require('../middleware/auth');
const { serializeUser, idOf } = require('../utils/access');
const { conflict, unauthorized, badRequest, notFound } = require('../utils/errors');
const {
  parseImageDataUrl, isKinMapPhotoUrl, assertPhotoUrl,
} = require('../utils/imageUpload');
const { disconnectRevokedToken, disconnectUserSockets } = require('../services/realtime');
const { revokeAllUserSessions } = require('../services/sessionSecurity');

/**
 * Neon's user mapper intentionally omits password_hash. Read it separately for
 * credential checks, while still using the repository for the user object.
 */
async function userWithPasswordHash(user) {
  if (!user) return null;
  if (user.passwordHash) return user;
  if (typeof repo.query !== 'function') return user;
  const { rows } = await repo.query('SELECT password_hash FROM users WHERE id = $1', [user.id]);
  return { ...user, passwordHash: rows[0]?.password_hash || null };
}

async function findOrCreateFirebaseUser({ firebaseUid, email, name, photoUrl }) {
  if (!firebaseUid || !email) throw unauthorized('Firebase account is missing a UID or email');

  let user = await repo.findUserByFirebaseUid(firebaseUid);
  if (!user) {
    const existing = await repo.findUserByEmail(email);
    if (existing) {
      // Link an existing email/password account to its verified Firebase UID.
      user = existing.firebaseUid
        ? existing
        : await repo.updateUser(existing.id, { firebase_uid: firebaseUid });
    } else {
      user = await repo.createUser({
        name: name || email.split('@')[0],
        email,
        firebaseUid,
        role: 'user',
        status: 'active',
        profile: photoUrl ? { avatarUrl: photoUrl, photoUrl } : {},
      });
    }
  }
  if (!user) throw unauthorized('Unable to resolve Firebase user');
  if (user.status !== 'active') throw unauthorized('This account is suspended');
  return user;
}

exports.register = async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = req.body.password;

  if (await repo.findUserByEmail(email)) throw conflict('An account with this email already exists');

  const passwordHash = await bcrypt.hash(String(password || ''), 12);
  const user = await repo.createUser({
    name, email, passwordHash, role: 'user', status: 'active', profile: {},
  });
  const token = await signToken(user);
  await writeAudit(user.id, 'user.registered', { ip: req.ip, details: { email } });

  res.status(201).json({ success: true, token, user: serializeUser(user) });
};

exports.login = async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();
  const found = await repo.findUserByEmail(email);
  if (!found) throw unauthorized('Invalid email or password');

  const user = await userWithPasswordHash(found);
  if (!user.passwordHash) throw unauthorized('Invalid email or password');

  const matches = await bcrypt.compare(String(req.body.password || ''), user.passwordHash);
  if (!matches) throw unauthorized('Invalid email or password');
  if (user.status !== 'active') throw unauthorized('This account is suspended');

  const token = await signToken(user);
  await writeAudit(user.id, 'user.logged_in', { ip: req.ip, details: { email } });
  res.json({ success: true, token, user: serializeUser(user) });
};

exports.me = async (req, res) => {
  if (!req.user) throw unauthorized();
  res.json({ success: true, user: serializeUser(req.user) });
};

exports.logout = async (req, res) => {
  const jti = req.auth?.jti;
  await revokeCurrentToken(req);
  disconnectRevokedToken(jti);
  await writeAudit(req.user?._id || req.user?.id, 'user.logged_out', { ip: req.ip });
  res.json({ success: true, message: 'Logged out successfully' });
};

async function currentProfile(userId) {
  const profile = await repo.getUserProfile(userId);
  return profile || null;
}

function serializeAccount(user, profile) {
  return {
    ...serializeUser(user),
    avatar: profile?.avatarUrl || serializeUser(user).avatar || '',
    settings: profile?.settings || {},
  };
}

async function saveFcmToken(userId, token, platform = null) {
  const profile = await currentProfile(userId);
  const settings = { ...(profile?.settings || {}) };
  if (token === null || token === false) {
    await repo.clearDeviceTokens(userId);
    settings.fcmTokens = [];
  } else {
    await repo.upsertDeviceToken({ userId, token: String(token), platform });
    settings.fcmTokens = (await repo.listDeviceTokens(userId)).slice(-10);
  }
  await repo.updateUserProfile(userId, { settings });
  return settings;
}

/** PUT /api/auth/me — name, email and avatar/profile photo. */
exports.updateMe = async (req, res) => {
  const userId = idOf(req.user);
  const patch = {};
  if (req.body.name !== undefined) {
    const name = String(req.body.name).trim();
    if (name.length < 2) throw badRequest('Name must be at least 2 characters');
    patch.name = name;
  }
  if (req.body.email !== undefined) {
    const email = String(req.body.email).trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw badRequest('A valid email is required');
    const existing = await repo.findUserByEmail(email);
    if (existing && String(existing.id) !== String(userId)) throw conflict('Email is already in use');
    patch.email = email;
  }

  const avatar = req.body.avatarUrl ?? req.body.photoUrl ?? req.body.avatar;
  if (avatar !== undefined) {
    const avatarUrl = assertPhotoUrl(avatar, 'avatar');
    await repo.updateUserProfile(userId, { avatarUrl: avatarUrl ? String(avatarUrl) : null });
  }
  let user = await repo.findUserById(userId);
  if (Object.keys(patch).length) user = await repo.updateUser(userId, patch);
  if (!user) throw notFound('User not found');
  await writeAudit(userId, 'user.profile_updated', { ip: req.ip, details: { fields: Object.keys({ ...patch, ...(avatar !== undefined ? { avatar: 1 } : {}) }) } });
  const profile = await currentProfile(userId);
  res.json({ success: true, user: serializeAccount(user, profile), profile });
};

/** PUT /api/auth/settings — language, theme, preferences and FCM registration. */
exports.updateSettings = async (req, res) => {
  const userId = idOf(req.user);
  const profile = await currentProfile(userId);
  const settings = {
    ...(profile?.settings || {}),
    ...(req.body.settings && typeof req.body.settings === 'object' && !Array.isArray(req.body.settings)
      ? req.body.settings : {}),
  };
  if (req.body.theme !== undefined) settings.theme = String(req.body.theme);
  if (req.body.fcmToken !== undefined) {
    const platform = req.body.platform || req.headers['x-device-platform'] || null;
    const saved = await saveFcmToken(userId, req.body.fcmToken, platform);
    Object.assign(settings, saved);
  }
  const language = req.body.language !== undefined ? String(req.body.language) : undefined;
  await repo.updateUserProfile(userId, {
    settings,
    ...(language ? { languagePreference: language } : {}),
  });
  const user = await repo.findUserById(userId);
  await writeAudit(userId, 'user.settings_updated', { ip: req.ip, details: { keys: Object.keys(settings) } });
  res.json({
    success: true,
    user: serializeAccount(user, await currentProfile(userId)),
    settings,
  });
};

/** POST /api/auth/fcm-token — register or remove a device token for push alerts. */
exports.registerFcmToken = async (req, res) => {
  const token = req.body?.token ?? req.body?.fcmToken;
  if (typeof token !== 'string' || !token.trim()) throw badRequest('A device token is required');
  const platform = req.body.platform || req.headers['x-device-platform'] || null;
  const settings = await saveFcmToken(idOf(req.user), token.trim(), platform);
  res.json({ success: true, settings, tokenCount: (settings.fcmTokens || []).length });
};

/** POST /api/auth/password — change a password for email/password accounts. */
exports.changePassword = async (req, res) => {
  const userId = idOf(req.user);
  const user = await userWithPasswordHash(await repo.findUserById(userId));
  if (!user?.passwordHash) throw badRequest('This account uses external sign-in and has no KinMap password');
  const matches = await bcrypt.compare(String(req.body.currentPassword || ''), user.passwordHash);
  if (!matches) throw unauthorized('Current password is incorrect');
  const next = String(req.body.newPassword || '');
  if (next.length < 8) throw badRequest('New password must be at least 8 characters');

  // Revoke first so a ledger/write failure can never leave a changed password
  // with old sessions still valid. The current jti stays usable so the UI can
  // continue; live sockets using any other jti are dropped after the update.
  const currentJti = req.auth?.jti || null;
  const revocation = await revokeAllUserSessions(userId, { exceptJti: currentJti });
  await repo.updateUser(userId, { password_hash: await bcrypt.hash(next, 12) });
  disconnectUserSockets(userId, { exceptJti: currentJti });

  await writeAudit(userId, 'user.password_changed', {
    ip: req.ip,
    details: { revokedSessions: revocation.revoked },
  });
  res.json({
    success: true,
    message: currentJti
      ? `Password changed; ${revocation.revoked} other session(s) signed out`
      : 'Password changed; all sessions signed out',
    revokedSessions: revocation.revoked,
  });
};

/** POST /api/auth/photo — store a validated base64 image in Firebase Storage. */
exports.uploadPhoto = async (req, res) => {
  const userId = idOf(req.user);
  let image;
  try {
    image = parseImageDataUrl(req.body?.dataUrl);
  } catch (error) {
    throw badRequest(error.message);
  }

  const url = await firebase.uploadPhoto(image.buffer, {
    folder: 'profiles',
    contentType: image.contentType,
    fileName: `${userId}-${Date.now()}.${image.extension}`,
  });
  if (!url) {
    return res.status(501).json({
      success: false,
      message: 'Firebase Storage is not configured for this deployment',
    });
  }

  const previous = await currentProfile(userId);
  await repo.updateUserProfile(userId, { avatarUrl: url });
  if (isKinMapPhotoUrl(previous?.avatarUrl)) {
    firebase.deletePhoto(previous.avatarUrl).catch(() => {});
  }
  await writeAudit(userId, 'user.photo_uploaded', { ip: req.ip });
  const user = await repo.findUserById(userId);
  res.json({ success: true, user: serializeAccount(user, await currentProfile(userId)), url });
};

exports.firebaseLogin = async (req, res) => {
  firebase.initializeFirebase();

  const idToken = String(req.body?.idToken || '').trim();
  if (!idToken) throw unauthorized('A Firebase ID token is required');

  let decoded;
  try {
    decoded = await firebase.verifyIdToken(idToken);
  } catch (error) {
    if (/not configured/i.test(String(error?.message || ''))) {
      throw unauthorized('Firebase authentication is not configured');
    }
    throw unauthorized('Invalid or expired Firebase ID token');
  }
  if (decoded.email_verified !== true) {
    throw unauthorized('Verify your email address with Google before signing in');
  }

  const user = await firebase.resolveFirebaseUser(decoded, findOrCreateFirebaseUser);
  const token = await signToken(user);
  await writeAudit(user.id, 'user.firebase_login', { ip: req.ip, details: { email: user.email } });
  res.json({ success: true, token, user: serializeUser(user) });
};
