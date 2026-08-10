import {
  getMessaging,
  getToken,
  isSupported,
  onMessage
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-messaging.js";
import { firebaseApp, callBackend } from "./firebase-client.js";
import { vapidPublicKey } from "./config.js";

let foregroundUnsubscribe = null;

export async function notificationCapability() {
  if (!("Notification" in window) || !("serviceWorker" in navigator)) return false;
  try { return await isSupported(); }
  catch { return false; }
}

function attachForegroundListener(messaging, onForegroundMessage) {
  foregroundUnsubscribe?.();
  foregroundUnsubscribe = onMessage(messaging, payload => onForegroundMessage?.(payload.data || {}));
}

async function registerCurrentDevice(onForegroundMessage) {
  const registration = await navigator.serviceWorker.ready;
  if (!registration?.active) throw new Error("Notifications are still starting. Please try again.");
  const messaging = getMessaging(firebaseApp);
  const token = await getToken(messaging, { vapidKey: vapidPublicKey, serviceWorkerRegistration: registration });
  if (!token) throw new Error("This device did not return a notification token.");
  await callBackend("registerPushToken", { token });
  attachForegroundListener(messaging, onForegroundMessage);
  return { permission: "granted", ready: true };
}

function assertConfigured() {
  if (vapidPublicKey.startsWith("REPLACE_")) throw new Error("Web Push has not been configured yet.");
}

export async function restoreNotifications(onForegroundMessage) {
  if (!await notificationCapability()) return { permission: "unsupported", ready: false };
  if (Notification.permission !== "granted") return { permission: Notification.permission, ready: false };
  assertConfigured();
  return registerCurrentDevice(onForegroundMessage);
}

export async function enableNotifications(onForegroundMessage) {
  if (!await notificationCapability()) throw new Error("Notifications are not supported on this device.");
  assertConfigured();
  const permission = Notification.permission === "granted"
    ? "granted"
    : await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Notification permission was not granted.");
  return registerCurrentDevice(onForegroundMessage);
}
