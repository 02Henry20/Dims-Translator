importScripts("https://www.gstatic.com/firebasejs/11.10.0/firebase-app-compat.js");
importScripts("https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging-compat.js");

const CACHE_NAME = "dims-shell-v30";
const STATIC_ASSETS = [
  "./",
  "./index.html",
  "./styles.css?v=20260810-12",
  "./app.js?v=20260810-18",
  "./media-upload.js",
  "./config.js",
  "./firebase-client.js",
  "./profile.js",
  "./chat-service.js",
  "./notifications.js",
  "./translation-core.js",
  "./manifest.webmanifest",
  "./assets/icon-192.png",
  "./assets/icon-512.png",
  "./assets/apple-touch-icon.png"
];

firebase.initializeApp({
  apiKey: "AIzaSyDejSKtuapNSIyc5aKeS7oAdZSjdGP25uk",
  authDomain: "hatchdev-bb700.firebaseapp.com",
  projectId: "hatchdev-bb700",
  storageBucket: "hatchdev-bb700.firebasestorage.app",
  messagingSenderId: "702706919193",
  appId: "1:702706919193:web:bc860b5a20aef9773a4788"
});

async function handleBackgroundMessage(payload) {
  const data = payload.data || {};
  const windows = await clients.matchAll({ type: "window", includeUncontrolled: true });
  const visible = windows.find(client => client.visibilityState === "visible");
  if (visible) {
    visible.postMessage({ type: "DIMS_MESSAGE", ...data });
    return;
  }
  await self.registration.showNotification(data.title || "DIMS", {
    body: data.body || "New message",
    icon: "./assets/icon-192.png",
    badge: "./assets/icon-192.png",
    tag: data.messageId ? `dims-${data.messageId}` : "dims-message",
    data: { url: data.url || "./" }
  });
}

const messagingSupport = typeof firebase.messaging.isSupported === "function"
  ? firebase.messaging.isSupported()
  : true;
Promise.resolve(messagingSupport).then(supported => {
  if (supported) firebase.messaging().onBackgroundMessage(handleBackgroundMessage);
}).catch(error => console.warn("Firebase Messaging is unavailable in this service worker", error?.message));

self.addEventListener("notificationclick", event => {
  event.notification.close();
  const target = new URL(event.notification.data?.url || "./", self.location.origin).href;
  event.waitUntil(clients.matchAll({ type: "window", includeUncontrolled: true }).then(windows => {
    const existing = windows.find(client => new URL(client.url).origin === self.location.origin);
    if (existing) {
      existing.navigate?.(target);
      return existing.focus();
    }
    return clients.openWindow(target);
  }));
});

self.addEventListener("install", event => {
  event.waitUntil(caches.open(CACHE_NAME).then(cache => cache.addAll(STATIC_ASSETS)));
  self.skipWaiting();
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key)))));
  self.clients.claim();
});

self.addEventListener("fetch", event => {
  if (event.request.method !== "GET") return;
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(fetch(event.request).then(response => {
    if (response.ok) {
      const cacheCopy = response.clone();
      caches.open(CACHE_NAME).then(cache => cache.put(event.request, cacheCopy));
    }
    return response;
  }).catch(() => caches.match(event.request).then(cached => cached || caches.match("./index.html"))));
});
