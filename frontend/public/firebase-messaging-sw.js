/* Service worker for Firebase Cloud Messaging.
   The web config is passed as query parameters when the worker is registered
   from services/firebase.js, so no secrets need to be checked in here. */
/* global importScripts, firebase */
importScripts('https://www.gstatic.com/firebasejs/12.0.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/12.0.0/firebase-messaging-compat.js');

const params = new URLSearchParams(self.location.search);
const injected = self.KINMAP_FIREBASE_CONFIG || {};
const read = (key) => params.get(key) || injected[key] || '';

const config = {
  apiKey: read('apiKey'),
  authDomain: read('authDomain'),
  projectId: read('projectId'),
  storageBucket: read('storageBucket'),
  messagingSenderId: read('messagingSenderId'),
  appId: read('appId'),
};

if (typeof firebase !== 'undefined' && config.apiKey && config.messagingSenderId && config.appId) {
  try {
    firebase.initializeApp(config);
    const messaging = firebase.messaging();

    messaging.onBackgroundMessage((payload) => {
      const notification = payload.notification || {};
      const title = notification.title || 'KinMap notification';
      const options = {
        body: notification.body || '',
        icon: notification.icon || '/favicon.svg',
        badge: notification.badge || '/favicon.svg',
        tag: 'kinmap-notification',
        data: payload.data || {},
      };
      self.registration.showNotification(title, options);
    });
  } catch {
    // Messaging stays a no-op when the worker config is incomplete.
  }
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  const target = event.notification.data?.url || '/dashboard';
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((clients) => {
      const existing = clients.find((client) => new URL(client.url).origin === self.location.origin);
      if (existing) {
        existing.focus();
        if (existing.navigate) return existing.navigate(target);
        return undefined;
      }
      return self.clients.openWindow(target);
    })
  );
});
