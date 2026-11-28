'use strict';

/**
 * Firebase integration: Google/ID-token verification, Storage for photos,
 * Cloud Messaging for notifications. Firebase is NOT a tree database.
 *
 * All functions are safe no-ops when credentials are absent so local
 * development and CI continue to work with email/password JWT auth.
 */
const crypto = require('node:crypto');

let admin = null;
let auth = null;
let storage = null;
let messaging = null;
let configured = false;
let initError = null;

function isFirebaseConfigured() {
  return configured;
}

function initializeFirebase() {
  if (admin || initError) return { configured, error: initError?.message };
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY;
  if (!projectId || !clientEmail || !privateKey) {
    console.warn('[kinmap][firebase] not configured — Google auth, Storage and FCM disabled');
    return { configured: false };
  }
  try {
    // firebase-admin is an optional dependency; load lazily.
    admin = require('firebase-admin');
    if (!admin.apps.length) {
      admin.initializeApp({
        credential: admin.credential.cert({
          projectId,
          clientEmail,
          privateKey: privateKey.replace(/\\n/g, '\n'),
        }),
        ...(process.env.FIREBASE_STORAGE_BUCKET ? { storageBucket: process.env.FIREBASE_STORAGE_BUCKET } : {}),
      });
    }
    auth = admin.auth();
    if (process.env.FIREBASE_STORAGE_BUCKET) storage = admin.storage();
    try { messaging = admin.messaging(); } catch { messaging = null; }
    configured = true;
    console.log('[kinmap][firebase] initialized');
    return { configured: true };
  } catch (err) {
    initError = err;
    console.warn(`[kinmap][firebase] initialization failed: ${err.message}`);
    return { configured: false, error: err.message };
  }
}

async function verifyIdToken(idToken) {
  initializeFirebase();
  if (!configured) throw new Error('Firebase authentication is not configured');
  return auth.verifyIdToken(idToken, true);
}

/**
 * Resolve a verified Firebase identity to a KinMap user.
 * `findOrCreateByFirebase` is injected by the auth controller so this module
 * has no dependency on the repository (avoids circular imports).
 */
async function resolveFirebaseUser(decoded, findOrCreateByFirebase) {
  return findOrCreateByFirebase({
    firebaseUid: decoded.uid,
    email: decoded.email,
    name: decoded.name || decoded.email?.split('@')[0] || 'KinMap user',
    photoUrl: decoded.picture || null,
  });
}

async function uploadPhoto(buffer, { folder = 'profiles', contentType = 'image/jpeg', fileName } = {}) {
  initializeFirebase();
  if (!configured || !storage) return null;
  const name = fileName || `${crypto.randomUUID()}`;
  const path = `${folder}/${name}`;
  const bucket = storage.bucket();
  const file = bucket.file(path);
  await file.save(buffer, {
    contentType,
    metadata: { cacheControl: 'public, max-age=31536000' },
  });
  await file.makePublic();
  return `https://storage.googleapis.com/${bucket.name}/${path}`;
}

async function deletePhoto(publicUrl) {
  initializeFirebase();
  if (!configured || !storage || !publicUrl) return false;
  const match = publicUrl.match(/\/([^/]+\/[^/?]+)$/);
  if (!match) return false;
  try {
    await storage.bucket().file(match[1]).delete();
    return true;
  } catch {
    return false;
  }
}

async function sendPush({ token, uid, title, body, data = {} }) {
  initializeFirebase();
  if (!configured || !messaging) return { sent: false, reason: 'FCM not configured' };
  try {
    const message = { notification: { title, body }, data, ...(token ? { token } : { topic: `user-${uid}` }) };
    const id = await messaging.send(message);
    return { sent: true, id };
  } catch (err) {
    return { sent: false, error: err.message };
  }
}

/** True only when Admin SDK and a Storage bucket are both available. */
function isStorageConfigured() {
  initializeFirebase();
  return Boolean(configured && storage);
}

module.exports = {
  initializeFirebase, isFirebaseConfigured, isStorageConfigured, verifyIdToken,
  resolveFirebaseUser, uploadPhoto, deletePhoto, sendPush,
};
