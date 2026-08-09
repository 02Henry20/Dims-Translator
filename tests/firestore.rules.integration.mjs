import test, { after, before } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment
} from "@firebase/rules-unit-testing";
import {
  addDoc,
  collection,
  deleteDoc,
  doc,
  getDoc,
  serverTimestamp,
  setDoc,
  updateDoc
} from "firebase/firestore";

let environment;
const roomId = "room_test";

before(async () => {
  environment = await initializeTestEnvironment({
    projectId: "dims-rules-test",
    firestore: { rules: await readFile(new URL("../firestore.rules", import.meta.url), "utf8") }
  });
  await environment.withSecurityRulesDisabled(async context => {
    const db = context.firestore();
    await setDoc(doc(db, "users/a"), { uid: "a", publicId: "DIMS-AAAAAA", language: "en", roomId });
    await setDoc(doc(db, "users/b"), { uid: "b", publicId: "DIMS-BBBBBB", language: "ko", roomId });
    await setDoc(doc(db, `rooms/${roomId}`), {
      participants: ["a", "b"],
      languages: { a: "en", b: "ko" },
      active: true
    });
  });
});

after(async () => environment?.cleanup());

function pendingMessage(senderUid = "a") {
  return {
    senderUid,
    senderLanguage: "en",
    targetLanguage: "ko",
    sourceText: "Hello",
    translatedText: "",
    translationStatus: "pending",
    replyTo: null,
    clientCreatedAt: 1,
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp(),
    retryCount: 0
  };
}

test("only participants read rooms and messages", async () => {
  const participant = environment.authenticatedContext("a").firestore();
  const outsider = environment.authenticatedContext("c").firestore();
  await assertSucceeds(getDoc(doc(participant, `rooms/${roomId}`)));
  await assertFails(getDoc(doc(outsider, `rooms/${roomId}`)));
});

test("message creation binds sender and language to authenticated profile", async () => {
  const participant = environment.authenticatedContext("a").firestore();
  await assertSucceeds(addDoc(collection(participant, `rooms/${roomId}/messages`), pendingMessage()));
  await assertFails(addDoc(collection(participant, `rooms/${roomId}/messages`), pendingMessage("b")));
  await assertFails(addDoc(collection(participant, `rooms/${roomId}/messages`), { ...pendingMessage(), translatedText: "spoofed" }));
});

test("clients cannot change backend translation fields and only senders delete", async () => {
  let messageId;
  await environment.withSecurityRulesDisabled(async context => {
    const ref = await addDoc(collection(context.firestore(), `rooms/${roomId}/messages`), pendingMessage());
    messageId = ref.id;
  });
  const senderRef = doc(environment.authenticatedContext("a").firestore(), `rooms/${roomId}/messages/${messageId}`);
  const recipientRef = doc(environment.authenticatedContext("b").firestore(), `rooms/${roomId}/messages/${messageId}`);
  await assertFails(updateDoc(senderRef, { translatedText: "spoofed", translationStatus: "complete" }));
  await assertFails(deleteDoc(recipientRef));
  await assertSucceeds(deleteDoc(senderRef));
  assert.ok(messageId);
});

test("participants can update only their own read and typing state", async () => {
  const participant = environment.authenticatedContext("a").firestore();
  const otherParticipant = environment.authenticatedContext("b").firestore();
  const outsider = environment.authenticatedContext("c").firestore();
  const readRef = doc(participant, `rooms/${roomId}/reads/a`);
  const typingRef = doc(participant, `rooms/${roomId}/typing/a`);

  await assertSucceeds(setDoc(readRef, { uid: "a", lastReadMessageId: "message-1", readAt: serverTimestamp() }));
  await assertSucceeds(setDoc(typingRef, { uid: "a", isTyping: true, updatedAt: serverTimestamp() }));
  await assertSucceeds(getDoc(doc(otherParticipant, `rooms/${roomId}/reads/a`)));
  await assertFails(setDoc(doc(otherParticipant, `rooms/${roomId}/typing/a`), { uid: "b", isTyping: true, updatedAt: serverTimestamp() }));
  await assertFails(getDoc(doc(outsider, `rooms/${roomId}/reads/a`)));
});
