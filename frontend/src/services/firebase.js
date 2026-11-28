import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup } from 'firebase/auth';
import { getMessaging, getToken, onMessage } from 'firebase/messaging';
import { getStorage, ref, uploadBytes, getDownloadURL } from 'firebase/storage';

const config = {
  apiKey: import.meta.env.VITE_FIREBASE_API_KEY,
  authDomain: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: import.meta.env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: import.meta.env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: import.meta.env.VITE_FIREBASE_APP_ID,
};

const vapidKey = import.meta.env.VITE_FIREBASE_VAPID_KEY;

export const isFirebaseConfigured = Boolean(config.apiKey && config.authDomain && config.projectId && config.appId);
export const isFirebaseStorageConfigured = Boolean(isFirebaseConfigured && config.storageBucket);
export const isFirebaseMessagingConfigured = Boolean(
  isFirebaseConfigured && config.messagingSenderId && vapidKey &&
  typeof window !== 'undefined' && 'serviceWorker' in navigator
);

let auth = null;
let messaging = null;

function getFirebaseApp() {
  if (!isFirebaseConfigured) return null;
  try { return getApps().length ? getApp() : initializeApp(config); } catch { return null; }
}

function getFirebaseAuth() {
  if (!isFirebaseConfigured) return null;
  if (!auth) {
    const app = getFirebaseApp();
    if (!app) return null;
    auth = getAuth(app);
  }
  return auth;
}

/** Returns the Firebase Messaging instance, or null when unavailable. */
export function getFirebaseMessaging() {
  if (typeof window === 'undefined' || !('serviceWorker' in navigator)) return null;
  if (!isFirebaseConfigured || !config.messagingSenderId) return null;
  if (messaging) return messaging;
  try {
    const app = getFirebaseApp();
    messaging = app ? getMessaging(app) : null;
  } catch {
    messaging = null;
  }
  return messaging;
}

async function ensureMessagingWorker() {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  const base = import.meta.env.BASE_URL || '/';
  const params = new URLSearchParams();
  Object.entries(config).forEach(([key, value]) => { if (value) params.set(key, String(value)); });
  try {
    await navigator.serviceWorker.register(`${base}firebase-messaging-sw.js?${params.toString()}`, { scope: base });
    await navigator.serviceWorker.ready;
    return true;
  } catch {
    return false;
  }
}

/** Requests permission (when needed) and returns an FCM device token. */
export async function requestFcmToken() {
  const instance = getFirebaseMessaging();
  if (!instance) throw new Error('Push notifications are not configured for this deployment');
  if (!vapidKey) throw new Error('A Firebase VAPID key is required for push notifications');
  if (typeof Notification !== 'undefined' && Notification.permission !== 'granted') {
    const permission = await Notification.requestPermission();
    if (permission !== 'granted') throw new Error('Notification permission denied');
  }
  await ensureMessagingWorker();
  return getToken(instance, { vapidKey });
}

/** Subscribes to messages received while the app is open. Returns an unsubscribe fn. */
export function onForegroundMessage(callback) {
  if (typeof callback !== 'function') return () => {};
  const instance = getFirebaseMessaging();
  if (!instance) return () => {};
  try {
    return onMessage(instance, callback);
  } catch {
    return () => {};
  }
}

/** Uploads an image to Firebase Storage at profiles/{uid}/… and returns its URL. */
export async function uploadProfilePhoto(file) {
  if (!file || typeof file === 'string') throw new Error('Choose an image file to upload');
  if (!isFirebaseStorageConfigured) throw new Error('Firebase Storage is not configured for this deployment');
  const app = getFirebaseApp();
  const uid = getFirebaseAuth()?.currentUser?.uid;
  if (!app || !uid) throw new Error('Sign in with Firebase to upload a profile photo');
  const safeName = String(file.name || 'avatar').replace(/[^a-zA-Z0-9._-]/g, '_').slice(-60);
  const fileRef = ref(getStorage(app), `profiles/${uid}/${Date.now()}-${safeName}`);
  await uploadBytes(fileRef, file, { contentType: file.type || 'application/octet-stream' });
  return getDownloadURL(fileRef);
}

/** Signs in with Google and returns a Firebase ID token for POST /api/auth/firebase. */
export async function signInWithGoogle() {
  const firebaseAuth = getFirebaseAuth();
  if (!firebaseAuth) throw new Error('Google sign-in is not configured for this deployment');
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const credential = await signInWithPopup(firebaseAuth, provider);
  const idToken = await credential.user.getIdToken();
  return {
    idToken,
    user: {
      name: credential.user.displayName || credential.user.email?.split('@')[0] || 'KinMap user',
      email: credential.user.email,
      photoURL: credential.user.photoURL,
    },
  };
}

export async function signOutFirebase() {
  const firebaseAuth = getFirebaseAuth();
  if (firebaseAuth) await firebaseAuth.signOut();
}

export default {
  isFirebaseConfigured,
  isFirebaseStorageConfigured,
  isFirebaseMessagingConfigured,
  getFirebaseMessaging,
  requestFcmToken,
  onForegroundMessage,
  uploadProfilePhoto,
  signInWithGoogle,
  signOutFirebase,
};
