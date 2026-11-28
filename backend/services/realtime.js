'use strict';

/**
 * Socket.io layer for KinMap collaboration.
 *
 * REST endpoints remain the only writers. Socket events are notifications and
 * presence signals: every join is re-authorized against Neon, so a client can
 * never listen to a tree it cannot read.
 */
const jwt = require('jsonwebtoken');
const { Server } = require('socket.io');

const repo = require('../repositories/NeonRepository');
const { canAccessTreeAsync, idOf } = require('../utils/access');
const { jwtSecret } = require('../utils/jwtSecret');

let io = null;
const roomUsers = new Map(); // treeId -> Map<socketId, { id, name, email }>

function allowedOrigins() {
  return String(process.env.FRONTEND_URL || 'http://localhost:5173')
    .split(',')
    .map((origin) => origin.trim())
    .filter(Boolean);
}

function userFromSocket(socket) {
  return {
    id: idOf(socket.data.user),
    name: socket.data.user?.name || 'Guest',
    email: socket.data.user?.email || '',
  };
}

function presenceFor(treeId) {
  return [...(roomUsers.get(String(treeId))?.values() || [])];
}

function broadcastPresence(treeId) {
  if (!io) return;
  io.to(`tree:${treeId}`).emit('tree:presence', {
    treeId: String(treeId),
    users: presenceFor(treeId),
    count: presenceFor(treeId).length,
  });
}

async function leaveTreeRoom(socket, treeId) {
  const key = String(treeId || '');
  if (!key || !socket.data.treeIds?.has(key)) return;
  socket.leave(`tree:${key}`);
  socket.data.treeIds.delete(key);
  roomUsers.get(key)?.delete(socket.id);
  if (!roomUsers.get(key)?.size) roomUsers.delete(key);
  broadcastPresence(key);
}

/** Attach Socket.io to the HTTP server. Safe to call once at startup. */
function initRealtime(server) {
  if (io) return io;

  io = new Server(server, {
    cors: {
      origin(origin, callback) {
        const origins = allowedOrigins();
        if (!origin || origins.includes('*') || origins.includes(origin)) return callback(null, true);
        return callback(new Error('Origin not allowed by CORS'));
      },
      credentials: true,
    },
    transports: ['websocket', 'polling'],
  });

  io.use(async (socket, next) => {
    try {
      const header = socket.handshake.headers.authorization || '';
      const token = socket.handshake.auth?.token || (header.startsWith('Bearer ') ? header.slice(7).trim() : null);
      if (!token) return next(new Error('Authentication required'));

      const decoded = jwt.verify(token, jwtSecret());
      const userId = decoded?.id || decoded?._id || decoded?.sub;
      // REST `protect` honours JWT revocation; sockets must do the same.
      if (decoded?.jti && await repo.isTokenRevoked(decoded.jti)) {
        return next(new Error('This session has been signed out'));
      }
      const user = userId ? await repo.findUserById(String(userId)) : null;
      if (!user || user.status !== 'active') return next(new Error('Invalid or expired authentication token'));

      socket.data.user = user;
      socket.data.userId = String(user.id);
      socket.data.jti = decoded?.jti ? String(decoded.jti) : null;
      socket.data.treeIds = new Set();
      socket.join(`user:${user.id}`);
      return next();
    } catch (error) {
      return next(new Error('Invalid or expired authentication token'));
    }
  });

  io.on('connection', (socket) => {
    const summary = userFromSocket(socket);

    socket.on('tree:join', async (payload = {}, ack) => {
      const treeId = payload?.treeId ? String(payload.treeId) : '';
      try {
        if (!treeId) throw new Error('treeId is required');
        const tree = await repo.getTree(treeId);
        if (!(await canAccessTreeAsync(socket.data.user, tree))) {
          throw new Error('You do not have access to this tree');
        }
        const room = `tree:${treeId}`;
        socket.join(room);
        socket.data.treeIds.add(treeId);
        if (!roomUsers.has(treeId)) roomUsers.set(treeId, new Map());
        roomUsers.get(treeId).set(socket.id, summary);
        broadcastPresence(treeId);
        ack?.({ ok: true, treeId, users: presenceFor(treeId) });
      } catch (error) {
        ack?.({ ok: false, message: error.message });
      }
    });

    socket.on('tree:leave', (payload = {}, ack) => {
      const treeId = String(payload?.treeId || '');
      leaveTreeRoom(socket, treeId);
      ack?.({ ok: true });
    });

    socket.on('cursor:move', (payload = {}) => {
      const treeId = String(payload?.treeId || '');
      if (!treeId || !socket.data.treeIds?.has(treeId)) return;
      socket.to(`tree:${treeId}`).emit('cursor:move', {
        treeId,
        user: summary,
        position: payload.position || null,
        nodeId: payload.nodeId || null,
        at: new Date().toISOString(),
      });
    });

    socket.on('disconnect', () => {
      for (const treeId of [...(socket.data.treeIds || [])]) leaveTreeRoom(socket, treeId);
    });
  });

  return io;
}

/** Emit an authoritative tree change to everyone viewing that tree. */
function emitTreeChanged(treeId, action, details = {}, options = {}) {
  if (!io || !treeId) return;
  const event = {
    treeId: String(treeId),
    action,
    details,
    actorId: options.actorId ? String(options.actorId) : null,
    at: new Date().toISOString(),
  };
  if (options.exceptSocketId) io.to(`tree:${treeId}`).except(options.exceptSocketId).emit('tree:changed', event);
  else io.to(`tree:${treeId}`).emit('tree:changed', event);
}

/**
 * Disconnect live sockets opened with a revoked JWT. Legacy tokens without a
 * `jti` cannot be matched here (REST cannot revoke them either).
 */
function disconnectRevokedToken(jti) {
  if (!io || !jti) return 0;
  let disconnected = 0;
  for (const socket of io.sockets.sockets.values()) {
    if (socket.data.jti === String(jti)) {
      socket.disconnect(true);
      disconnected++;
    }
  }
  return disconnected;
}

/** Force a user out of a tree room when their grant is removed. */
function revokeTreeAccess(treeId, userId) {
  if (!io || !treeId || !userId) return;
  for (const socket of io.sockets.sockets.values()) {
    if (idOf(socket.data.user) === String(userId)) leaveTreeRoom(socket, treeId);
  }
}

/** Emit a notification to one user's room (all their connected tabs). */
function emitUserEvent(userId, type, payload = {}) {
  if (!io || !userId) return;
  io.to(`user:${String(userId)}`).emit('user:event', {
    type,
    payload,
    at: new Date().toISOString(),
  });
}

function closeRealtime() {
  if (!io) return;
  io.close();
  io = null;
  roomUsers.clear();
}

/**
 * Disconnect every socket belonging to a user after a credential change.
 * `exceptJti` keeps the socket that made the password change connected.
 */
function disconnectUserSockets(userId, { exceptJti = null } = {}) {
  if (!io || !userId) return 0;
  let disconnected = 0;
  for (const socket of io.sockets.sockets.values()) {
    if (String(socket.data.userId || '') !== String(userId)) continue;
    if (exceptJti && socket.data.jti === String(exceptJti)) continue;
    socket.disconnect(true);
    disconnected++;
  }
  return disconnected;
}

const isRealtimeReady = () => Boolean(io);

module.exports = {
  initRealtime,
  emitTreeChanged,
  emitUserEvent,
  disconnectRevokedToken,
  disconnectUserSockets,
  revokeTreeAccess,
  closeRealtime,
  isRealtimeReady,
};
