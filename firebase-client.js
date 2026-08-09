import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import {
  browserLocalPersistence,
  getAuth,
  onAuthStateChanged,
  setPersistence,
  signInAnonymously
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {
  enableIndexedDbPersistence,
  getFirestore
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-functions.js";
import { firebaseConfig } from "./config.js";

export const firebaseApp = initializeApp(firebaseConfig);
export const auth = getAuth(firebaseApp);
export const db = getFirestore(firebaseApp);
export const functions = getFunctions(firebaseApp);

enableIndexedDbPersistence(db).catch(error => {
  if (!new Set(["failed-precondition", "unimplemented"]).has(error?.code)) {
    console.warn("Firestore offline persistence unavailable", error?.code);
  }
});

export function callBackend(name, data = {}) {
  return httpsCallable(functions, name)(data).then(result => result.data);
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
