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
  return "Notification" in window && "serviceWorker" in navigator && await isSupported();
}

export async function enableNotifications(onForegroundMessage) {
  if (!await notificationCapability()) throw new Error("Notifications are not supported on this device.");
  if (vapidPublicKey.startsWith("REPLACE_")) throw new Error("Web Push has not been configured yet.");
  const permission = await Notification.requestPermission();
  if (permission !== "granted") throw new Error("Notification permission was not granted.");
  const registration = await navigator.serviceWorker.ready;
  const messaging = getMessaging(firebaseApp);
  const token = await getToken(messaging, { vapidKey: vapidPublicKey, serviceWorkerRegistration: registration });
  if (!token) throw new Error("This device did not return a notification token.");
  await callBackend("registerPushToken", { token });
  foregroundUnsubscribe?.();
  foregroundUnsubscribe = onMessage(messaging, payload => onForegroundMessage?.(payload.data || {}));
  return true;
}
