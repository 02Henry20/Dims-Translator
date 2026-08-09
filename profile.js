import { doc, onSnapshot } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import { callBackend, db } from "./firebase-client.js";

export async function ensureProfile() {
  return callBackend("ensureProfile");
}

export function watchProfile(uid, callback, onError) {
  return onSnapshot(doc(db, "users", uid), snapshot => {
    callback(snapshot.exists() ? { uid: snapshot.id, ...snapshot.data() } : null);
  }, onError);
}

export function saveProfile(language, translationPreference) {
  return callBackend("updateProfile", { language, translationPreference });
}

export function pairWithDimsId(dimsId, language, translationPreference = "") {
  return callBackend("pairWithDimsId", { dimsId, language, translationPreference });
}

export function disconnectPairing() {
  return callBackend("disconnectPairing");
}
