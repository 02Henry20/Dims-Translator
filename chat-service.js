import {
  collection,
  deleteDoc,
  doc,
  documentId,
  limitToLast,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import { callBackend, db } from "./firebase-client.js";
import { compareMessages } from "./translation-core.js";

export function watchMessages(roomId, callback, onError) {
  const messages = collection(db, "rooms", roomId, "messages");
  const ordered = query(messages, orderBy("createdAt", "asc"), orderBy(documentId(), "asc"), limitToLast(300));
  return onSnapshot(ordered, { includeMetadataChanges: true }, snapshot => {
    callback(snapshot.docs.map(item => ({
      id: item.id,
      ...item.data(),
      localPending: item.metadata.hasPendingWrites
    })).sort(compareMessages));
  }, onError);
}

export async function createMessage({ roomId, uid, language, sourceText, replyTo }) {
  const ref = doc(collection(db, "rooms", roomId, "messages"));
  await setDoc(ref, {
    senderUid: uid,
    senderLanguage: language,
    targetLanguage: language === "en" ? "ko" : "en",
    sourceText,
    translatedText: "",
    translationStatus: "pending",
    replyTo: replyTo || null,
    clientCreatedAt: Date.now(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    retryCount: 0
  });
  return ref.id;
}

export function deleteMessage(roomId, messageId) {
  return deleteDoc(doc(db, "rooms", roomId, "messages", messageId));
}

export function retryTranslation(roomId, messageId) {
  return callBackend("retryTranslation", { roomId, messageId });
}

export function requestTranslation(roomId, messageId) {
  return callBackend("translateMessage", { roomId, messageId });
}
