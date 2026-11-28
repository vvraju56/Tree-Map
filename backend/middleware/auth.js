'use strict';

const crypto = require('node:crypto');
const jwt = require('jsonwebtoken');
const repo = require('../repositories/NeonRepository');
const { unauthorized, forbidden } = require('../utils/errors');
const { hasPermission } = require('../utils/access');
const { jwtSecret } = require('../utils/jwtSecret');
const { openSession, revokeTokenByJti } = require('../services/sessionSecurity');

const SECRET = jwtSecret;
const EXPIRES_IN = () => process.env.JWT_EXPIRES_IN || '7d';

/**
 * Sign a JWT and record its jti hash in Neon before returning it. A failed
 * ledger write fails closed: no usable token is issued for an untracked session.
 */
async function signToken(user) {
  const userId = String(user._id || user.id);
  const jti = crypto.randomUUID();
  const token = jwt.sign({ id: userId, role: user.role, jti }, SECRET(), {
    expiresIn: EXPIRES_IN(),
  });
  const decoded = jwt.decode(token);
  const expiresAt = decoded?.exp ? new Date(Number(decoded.exp) * 1000) : null;
  await openSession({ jti, userId, expiresAt });
  return token;
}

/** Idempotently persist the presented token's revocation (the logout path). */
async function revokeCurrentToken(req) {
  if (!req?.auth?.jti) return { applied: false, reason: 'legacy-token' };
  const expiresAt = Number(req.auth.exp) ? new Date(Number(req.auth.exp) * 1000) : null;
  return revokeTokenByJti({
    jti: req.auth.jti,
    userId: req.user?._id || req.user?.id || null,
    expiresAt,
  });
}

function readToken(req) {
  const header = req.headers.authorization || req.headers.Authorization || '';
  if (!header.startsWith('Bearer ')) return null;
  const token = header.slice(7).trim();
  return token || null;
}

/** Required JWT + live, active Neon user. Attaches a plain user object. */
async function protect(req, res, next) {
  try {
    const token = readToken(req);
    if (!token) return next(unauthorized('Please log in to continue'));

    const decoded = jwt.verify(token, SECRET());
    const userId = decoded && (decoded.id || decoded._id || decoded.sub);
    if (!userId) return next(unauthorized('Invalid authentication token'));
    if (decoded.jti && await repo.isTokenRevoked(decoded.jti)) {
      return next(unauthorized('This session has been signed out'));
    }

    const user = await repo.findUserById(String(userId));
    if (!user) return next(unauthorized('User account no longer exists'));
    if (user.status !== 'active') return next(unauthorized('This account is suspended'));

    req.user = user;
    req.auth = decoded;
    req.token = token;
    return next();
  } catch (error) {
    return next(unauthorized('Invalid or expired authentication token'));
  }
}

/** Same as `protect`, but a missing/invalid token is simply ignored. */
async function optionalAuth(req, _res, next) {
  try {
    const token = readToken(req);
    if (token) {
      const decoded = jwt.verify(token, SECRET());
      const userId = decoded && (decoded.id || decoded._id || decoded.sub);
      if (userId && !(decoded.jti && await repo.isTokenRevoked(decoded.jti))) {
        const user = await repo.findUserById(String(userId));
        if (user && user.status === 'active') req.user = user;
      }
    }
  } catch (_) {
    // Intentionally silent — public routes must work without a token.
  }
  return next();
}

function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (req.user.role === 'main_admin' || roles.includes(req.user.role)) return next();
    return next(forbidden('Your role cannot perform this action'));
  };
}

/**
 * Permission gate. main_admin bypasses everything; a normal user may use the
 * base permissions on their own data; admins additionally need explicit grants
 * for privileged keys (dictionary/admin/audit/settings).
 */
function requirePermission(key) {
  return (req, _res, next) => {
    if (!req.user) return next(unauthorized());
    if (hasPermission(req.user, key)) return next();
    return next(forbidden(`Missing required permission: ${key}`));
  };
}

const SENSITIVE_KEYS = new Set([
  'password', 'passwordhash', 'token', 'secret', 'apikey', 'credentials',
]);

/** Remove operator-shaped and sensitive keys from audit detail objects. */
function safeDetails(value, depth = 0) {
  if (depth > 4 || value === null || typeof value !== 'object') return value;
  if (Array.isArray(value)) return value.map((item) => safeDetails(item, depth + 1));
  const out = {};
  for (const [key, item] of Object.entries(value)) {
    if (key.startsWith('$') || key.includes('.') || SENSITIVE_KEYS.has(key.toLowerCase())) continue;
    out[key] = safeDetails(item, depth + 1);
  }
  return out;
}

/** Write one Neon activity row; never let logging break the primary request. */
async function writeAudit(userId, action, options = {}) {
  try {
    const id = userId && typeof userId === 'object' ? (userId._id || userId.id) : userId;
    await repo.appendActivity({
      userId: id ? String(id) : null,
      action,
      treeId: options.treeId || null,
      details: safeDetails(options.details || {}),
      ip: options.ip || '',
    });
  } catch (error) {
    console.warn('[kinmap][audit] failed to write log:', error.message);
  }
}

/**
 * Middleware that records successful (2xx) actions after the response finishes.
 * Usage: router.post('/x', protect, audit('person.created'), handler)
 */
function audit(action, detailsFn) {
  return (req, res, next) => {
    res.once('finish', () => {
      if (res.statusCode >= 400) return;
      let details = {};
      try {
        details = typeof detailsFn === 'function' ? detailsFn(req, res) : req.body || {};
        details = safeDetails(details || {});
      } catch (_) {
        details = {};
      }
      const treeId = req.params.id || req.params.treeId || req.body?.treeId || req.treeId || null;
      const ip = req.ip || req.socket?.remoteAddress || '';
      writeAudit(req.user?._id || req.user?.id, action, { treeId, details, ip });
    });
    next();
  };
}

module.exports = {
  protect,
  optionalAuth,
  requireRole,
  requirePermission,
  audit,
  writeAudit,
  signToken,
  readToken,
  revokeCurrentToken,
};
