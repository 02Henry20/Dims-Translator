import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import {
  browserLocalPersistence,
  getAuth,
  getIdToken,
  onAuthStateChanged,
  setPersistence,
  signInAnonymously
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {
  enableIndexedDbPersistence,
  getFirestore
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import { firebaseConfig } from "./config.js";

export const firebaseApp = initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);

enableIndexedDbPersistence(db).catch(error => {
  if (!new Set(["failed-precondition", "unimplemented"]).has(error?.code)) {
    console.warn("Firestore offline persistence unavailable", error?.code);
  }
});

const BACKEND_ROUTES = {
  ensureProfile: ["/api/profile", "ensure"],
  updateProfile: ["/api/profile", "update"],
  pairWithDimsId: ["/api/pairing", "pair"],
  disconnectPairing: ["/api/pairing", "disconnect"],
  translateMessage: ["/api/messages", "translate"],
  retryTranslation: ["/api/messages", "retry"],
  registerPushToken: ["/api/notifications", "register"]
};

export async function callBackend(name, data = {}) {
  const route = BACKEND_ROUTES[name];
  if (!route) throw new Error(`Unknown DIMS backend operation: ${name}`);
  if (!auth.currentUser) throw Object.assign(new Error("Authentication is required."), { code: "functions/unauthenticated" });

  const execute = async forceRefresh => {
    const token = await getIdToken(auth.currentUser, forceRefresh);
    try {
      return await fetch(route[0], {
        method: "POST",
        headers: { "Authorization": `Bearer ${token}`, "Content-Type": "application/json" },
        body: JSON.stringify({ ...data, action: route[1] })
      });
    } catch {
      throw Object.assign(new Error("The DIMS server is unavailable. Check your connection and try again."), {
        code: "functions/unavailable"
      });
    }
  };

  let response = await execute(false);
  if (response.status === 401) response = await execute(true);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(payload?.error?.message || "The DIMS server could not complete this request.");
    error.code = `functions/${payload?.error?.code || "internal"}`;
    throw error;
  }
  return payload;
}

export async function ensureAnonymousUser() {
  await setPersistence(auth, browserLocalPersistence);
  if (auth.currentUser) return auth.currentUser;
  console.info("Creating anonymous DIMS identity");
  return (await signInAnonymously(auth)).user;
}

export function watchAuth(callback) {
  return onAuthStateChanged(auth, callback);
}
