importScripts('https://www.gstatic.com/firebasejs/10.0.0/firebase-app-compat.js');
importScripts('https://www.gstatic.com/firebasejs/10.0.0/firebase-messaging-compat.js');

const config = Object.fromEntries(new URL(self.location.href).searchParams);
if (config.apiKey && config.projectId && config.appId && config.messagingSenderId) {
  firebase.initializeApp(config);
  firebase.messaging().onBackgroundMessage((payload) => {
    if (!payload.notification) return;
    return self.registration.showNotification(payload.notification.title || "Encrypted", {
      body: payload.notification.body,
      tag: "order-notification",
    });
  });
}

self.addEventListener('notificationclick', (event) => {
  event.notification.close();
  event.waitUntil(
    clients.openWindow('/orders')
  );
});
