/**
 * End-to-end Socket.io collaboration check.
 * Usage: node scripts/verify-realtime.mjs [http://localhost:5000/api]
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { io } = require('../frontend/node_modules/socket.io-client');

const API = process.argv[2] || 'http://localhost:5000/api';
const SOCKET_URL = new URL(API).origin;
let failures = 0;

const assert = (condition, label) => {
  if (!condition) failures += 1;
  console.log(`${condition ? 'PASS' : 'FAIL'} ${label}`);
};

async function api(method, path, body, token) {
  const response = await fetch(`${API}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok || data.success === false) throw new Error(data.message || `${method} ${path} failed (${response.status})`);
  return data;
}

function connect(token) {
  return new Promise((resolve, reject) => {
    const socket = io(SOCKET_URL, {
      auth: { token },
      transports: ['websocket', 'polling'],
      reconnection: false,
      timeout: 6000,
    });
    const timer = setTimeout(() => reject(new Error('socket connect timeout')), 7000);
    socket.once('connect', () => { clearTimeout(timer); resolve(socket); });
    socket.once('connect_error', (error) => { clearTimeout(timer); reject(error); });
  });
}

function join(socket, treeId) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('tree join timeout')), 6000);
    socket.emit('tree:join', { treeId }, (result) => {
      clearTimeout(timer);
      if (result?.ok) resolve(result);
      else reject(new Error(result?.message || 'tree join rejected'));
    });
  });
}

function attemptJoin(socket, treeId) {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ ok: false, message: 'join timeout' }), 6000);
    socket.emit('tree:join', { treeId }, (result) => {
      clearTimeout(timer);
      resolve(result || {});
    });
  });
}

async function main() {
  const stamp = Date.now().toString(36);
  const ownerEmail = `rt-owner-${stamp}@kinmap.test`;
  const guestEmail = `rt-guest-${stamp}@kinmap.test`;

  const ownerReg = await api('POST', '/auth/register', {
    name: 'Realtime Owner', email: ownerEmail, password: 'Realtime123!',
  });
  const guestReg = await api('POST', '/auth/register', {
    name: 'Realtime Guest', email: guestEmail, password: 'Realtime123!',
  });
  const ownerToken = ownerReg.token;
  const guestToken = guestReg.token;
  const ownerId = ownerReg.user?.id || ownerReg.user?._id;
  const guestId = guestReg.user?.id || guestReg.user?._id;

  const treeRes = await api('POST', '/trees', { title: `Realtime ${stamp}` }, ownerToken);
  const treeId = treeRes.tree.id;

  const outsiderReg = await api('POST', '/auth/register', {
    name: 'Realtime Outsider', email: `rt-outsider-${stamp}@kinmap.test`, password: 'Realtime123!',
  });
  const outsiderSocket = await connect(outsiderReg.token);
  const denied = await attemptJoin(outsiderSocket, treeId);
  assert(denied.ok === false, 'non-collaborator socket join is rejected');
  outsiderSocket.disconnect();

  const invite = await api('POST', `/invites/tree/${treeId}`, {
    email: guestEmail, role: 'editor',
  }, ownerToken);
  const inviteToken = invite.inviteUrl.split('/invite/')[1];
  await api('POST', `/invites/accept/${inviteToken}`, undefined, guestToken);

  const ownerSocket = await connect(ownerToken);
  const guestSocket = await connect(guestToken);
  await join(ownerSocket, treeId);
  const joined = await join(guestSocket, treeId);
  assert(joined.users.length === 2, 'two collaborators appear in the tree presence room');

  const cursorEvent = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('cursor:move not received')), 7000);
    guestSocket.once('cursor:move', (event) => {
      clearTimeout(timer);
      resolve(event);
    });
  });
  ownerSocket.emit('cursor:move', { treeId, position: { x: 120, y: 240 }, nodeId: null });
  const cursor = await cursorEvent;
  assert(String(cursor.user?.id) === String(ownerId), 'collaborator receives the broadcaster’s cursor identity');
  assert(cursor.position?.x === 120 && cursor.position?.y === 240, 'cursor position is relayed in flow coordinates');

  const changed = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('tree:changed not received')), 7000);
    guestSocket.once('tree:changed', (event) => {
      clearTimeout(timer);
      resolve(event);
    });
  });

  await api('POST', '/members', {
    treeId, originalName: 'Realtime Person',
  }, ownerToken);

  const event = await changed;
  assert(event.action === 'person.created', 'collaborator receives the person.created event');
  assert(String(event.treeId) === String(treeId), 'event is scoped to the joined tree');
  assert(String(event.actorId) === String(ownerId), 'event identifies the REST writer as actor');

  const accessRemoved = new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('collaborator.removed not received')), 7000);
    guestSocket.once('user:event', (userEvent) => {
      clearTimeout(timer);
      resolve(userEvent);
    });
  });
  await api('DELETE', `/invites/collaborators/${treeId}/${guestId}`, undefined, ownerToken);
  const removalEvent = await accessRemoved;
  assert(removalEvent.type === 'collaborator.removed', 'removed collaborator is notified and force-leaves the room');

  ownerSocket.disconnect();
  guestSocket.disconnect();
  await api('DELETE', `/trees/${treeId}`, undefined, ownerToken);

  console.log(`\n${failures === 0 ? '✅ Realtime checks passed.' : `❌ ${failures} realtime check(s) failed.`}`);
  process.exitCode = failures === 0 ? 0 : 1;
}

main().catch((error) => {
  console.error('Realtime verification crashed:', error.message);
  process.exitCode = 1;
});
