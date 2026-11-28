import { io } from 'socket.io-client';
import { AUTH_KEY } from './api';

let socket = null;
let connectedToken = null;

function storedToken() {
  try {
    const raw = localStorage.getItem(AUTH_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed?.state?.token || parsed?.token || null;
  } catch {
    return null;
  }
}

function socketOrigin() {
  const explicit = import.meta.env.VITE_SOCKET_URL;
  if (explicit) return explicit;
  const apiUrl = import.meta.env.VITE_API_URL;
  if (apiUrl && /^https?:\/\//i.test(apiUrl)) return new URL(apiUrl).origin;
  return window.location.origin;
}

/** Singleton authenticated socket. Safe to call from multiple components. */
export function connectSocket(token = null) {
  const nextToken = token || storedToken();
  if (!nextToken) return null;

  if (socket && connectedToken === nextToken) {
    if (!socket.connected) socket.connect();
    return socket;
  }
  if (socket) disconnectSocket();

  socket = io(socketOrigin(), {
    auth: { token: nextToken },
    transports: ['websocket', 'polling'],
    reconnection: true,
    reconnectionDelay: 800,
    timeout: 8000,
  });
  connectedToken = nextToken;
  return socket;
}

export function disconnectSocket() {
  if (!socket) return;
  socket.removeAllListeners();
  socket.disconnect();
  socket = null;
  connectedToken = null;
}

export function getSocket() {
  return socket;
}

export function joinTree(treeId) {
  const active = socket || connectSocket();
  if (!active || !treeId) return;
  active.emit('tree:join', { treeId: String(treeId) });
}

export function leaveTree(treeId) {
  if (!socket || !treeId) return;
  socket.emit('tree:leave', { treeId: String(treeId) });
}

export function onTreeChanged(handler) {
  if (!socket) return () => {};
  const listener = (event) => handler?.(event);
  socket.on('tree:changed', listener);
  return () => socket?.off('tree:changed', listener);
}

export function onTreePresence(handler) {
  if (!socket) return () => {};
  const listener = (event) => handler?.(event);
  socket.on('tree:presence', listener);
  return () => socket?.off('tree:presence', listener);
}

export function onUserEvent(handler) {
  if (!socket) return () => {};
  const listener = (event) => handler?.(event);
  socket.on('user:event', listener);
  return () => socket?.off('user:event', listener);
}

export function sendCursor(treeId, position, nodeId = null) {
  if (!socket?.connected || !treeId) return;
  socket.emit('cursor:move', { treeId: String(treeId), position, nodeId });
}

export function onCursorMove(handler) {
  if (!socket) return () => {};
  const listener = (event) => handler?.(event);
  socket.on('cursor:move', listener);
  return () => socket?.off('cursor:move', listener);
}
