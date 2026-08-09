import { initializeApp } from "firebase-admin/app";
import { FieldValue, getFirestore, Timestamp } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";
import { HttpsError, onCall } from "firebase-functions/v2/https";
import { onDocumentCreated, onDocumentUpdated } from "firebase-functions/v2/firestore";
import { defineSecret, defineString } from "firebase-functions/params";
import OpenAI from "openai";
import {
  buildTranslationRequest,
  deterministicRoomId,
  generateDimsId,
  normalizeDimsId,
  parseTranslationResponse,
  selectNotificationRecipient,
  validatePairing
} from "./core.js";
import crypto from "node:crypto";

initializeApp();
const db = getFirestore();
const OPENAI_API_KEY = defineSecret("OPENAI_API_KEY");
const OPENAI_MODEL = defineString("OPENAI_MODEL", { default: "gpt-5-mini" });

function requireUid(request) {
  if (!request.auth?.uid) throw new HttpsError("unauthenticated", "Authentication is required.");
  return request.auth.uid;
}

function publicProfile(profile) {
  return {
    publicId: profile.publicId,
    language: profile.language || null,
    roomId: profile.roomId || null,
    partnerUid: profile.partnerUid || null
  };
}

export const ensureProfile = onCall(async request => {
  const uid = requireUid(request);
  const userRef = db.doc(`users/${uid}`);
  const existing = await userRef.get();
  if (existing.exists) return publicProfile(existing.data());

  for (let attempt = 0; attempt < 8; attempt += 1) {
    const publicId = generateDimsId();
    const idRef = db.doc(`publicIds/${publicId}`);
    try {
      await db.runTransaction(async transaction => {
        const [user, claimedId] = await Promise.all([transaction.get(userRef), transaction.get(idRef)]);
        if (user.exists) return;
        if (claimedId.exists) throw new Error("id-collision");
        transaction.create(idRef, { uid, createdAt: FieldValue.serverTimestamp() });
        transaction.create(userRef, {
          uid,
          publicId,
          language: null,
          roomId: null,
          partnerUid: null,
          translationPreference: "",
          createdAt: FieldValue.serverTimestamp(),
          updatedAt: FieldValue.serverTimestamp()
        });
      });
      const created = await userRef.get();
      console.info("DIMS profile ready", { uid, publicId: created.data().publicId });
      return publicProfile(created.data());
    } catch (error) {
      if (error?.message !== "id-collision") throw error;
    }
  }
  throw new HttpsError("resource-exhausted", "Could not allocate a DIMS ID. Please try again.");
});

export const updateProfile = onCall(async request => {
  const uid = requireUid(request);
  const language = request.data?.language;
  const preference = String(request.data?.translationPreference || "").trim().slice(0, 600);
  if (!new Set(["en", "ko"]).has(language)) throw new HttpsError("invalid-argument", "Choose English or Korean.");
  const ref = db.doc(`users/${uid}`);
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new HttpsError("failed-precondition", "Create the profile first.");
    const profile = snapshot.data();
    if (profile.roomId && profile.language !== language) {
      throw new HttpsError("failed-precondition", "Disconnect before changing language.");
    }
    transaction.update(ref, { language, translationPreference: preference, updatedAt: FieldValue.serverTimestamp() });
  });
  return { ok: true };
});

const PAIRING_ERRORS = {
  "not-found": ["not-found", "That DIMS ID was not found."],
  self: ["invalid-argument", "You cannot connect to your own DIMS ID."],
  "language-required": ["failed-precondition", "Both people must choose a language first."],
  "same-language": ["failed-precondition", "DIMS pairs one English speaker with one Korean speaker."],
  "already-paired": ["already-exists", "One of these DIMS IDs is already paired."]
};

export const pairWithDimsId = onCall(async request => {
  const uid = requireUid(request);
  const dimsId = normalizeDimsId(request.data?.dimsId);
  if (!dimsId) throw new HttpsError("invalid-argument", "Enter a valid DIMS ID.");
  const currentRef = db.doc(`users/${uid}`);
  const mappingRef = db.doc(`publicIds/${dimsId}`);

  const roomId = await db.runTransaction(async transaction => {
    const [currentSnapshot, mappingSnapshot] = await Promise.all([
      transaction.get(currentRef), transaction.get(mappingRef)
    ]);
    if (!currentSnapshot.exists) throw new HttpsError("failed-precondition", "Create the profile first.");
    if (!mappingSnapshot.exists) throw new HttpsError("not-found", "That DIMS ID was not found.");
    const partnerUid = mappingSnapshot.data().uid;
    const partnerRef = db.doc(`users/${partnerUid}`);
    const partnerSnapshot = await transaction.get(partnerRef);
    const current = currentSnapshot.data();
    const partner = partnerSnapshot.exists ? partnerSnapshot.data() : null;
    const id = deterministicRoomId(uid, partnerUid);
    if (current.roomId === id && partner?.roomId === id
        && current.partnerUid === partnerUid && partner.partnerUid === uid) {
      return id;
    }
    const validation = validatePairing(current, partner);
    if (!validation.ok) {
      const [code, message] = PAIRING_ERRORS[validation.code];
      throw new HttpsError(code, message);
    }

    const participants = [uid, partnerUid].sort();
    transaction.set(db.doc(`rooms/${id}`), {
      participants,
      languages: { [uid]: current.language, [partnerUid]: partner.language },
      active: true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    transaction.update(currentRef, { roomId: id, partnerUid, pairedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    transaction.update(partnerRef, { roomId: id, partnerUid: uid, pairedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    return id;
  });
  console.info("DIMS pairing complete", { uid, roomId });
  return { roomId };
});

export const disconnectPairing = onCall(async request => {
  const uid = requireUid(request);
  const userRef = db.doc(`users/${uid}`);
  await db.runTransaction(async transaction => {
    const userSnapshot = await transaction.get(userRef);
    if (!userSnapshot.exists || !userSnapshot.data().roomId) return;
    const { roomId, partnerUid } = userSnapshot.data();
    const roomRef = db.doc(`rooms/${roomId}`);
    const roomSnapshot = await transaction.get(roomRef);
    if (!roomSnapshot.exists || !roomSnapshot.data().participants.includes(uid)) {
      throw new HttpsError("permission-denied", "You are not a participant in this room.");
    }
    transaction.update(roomRef, { active: false, disconnectedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    transaction.update(userRef, { roomId: null, partnerUid: null, updatedAt: FieldValue.serverTimestamp() });
    if (partnerUid) transaction.update(db.doc(`users/${partnerUid}`), { roomId: null, partnerUid: null, updatedAt: FieldValue.serverTimestamp() });
  });
  return { ok: true };
});

export const retryTranslation = onCall(async request => {
  const uid = requireUid(request);
  const roomId = String(request.data?.roomId || "");
  const messageId = String(request.data?.messageId || "");
  if (!roomId || !messageId) throw new HttpsError("invalid-argument", "Message information is missing.");
  const roomRef = db.doc(`rooms/${roomId}`);
  const messageRef = roomRef.collection("messages").doc(messageId);
  await db.runTransaction(async transaction => {
    const [roomSnapshot, messageSnapshot] = await Promise.all([transaction.get(roomRef), transaction.get(messageRef)]);
    if (!roomSnapshot.exists || !roomSnapshot.data().active || !roomSnapshot.data().participants.includes(uid)) {
      throw new HttpsError("permission-denied", "You cannot retry this message.");
    }
    if (!messageSnapshot.exists) throw new HttpsError("not-found", "Message not found.");
    if (messageSnapshot.data().translationStatus === "complete") return;
    if (messageSnapshot.data().translationStatus !== "error") {
      throw new HttpsError("failed-precondition", "Translation is already in progress.");
    }
    transaction.update(messageRef, {
      translationStatus: "pending",
      error: null,
      retryCount: FieldValue.increment(1),
      updatedAt: FieldValue.serverTimestamp()
    });
  });
  return { ok: true };
});

export const registerPushToken = onCall(async request => {
  const uid = requireUid(request);
  const token = String(request.data?.token || "");
  if (token.length < 32 || token.length > 4096) throw new HttpsError("invalid-argument", "Invalid notification token.");
  const deviceId = crypto.createHash("sha256").update(token).digest("hex");
  await db.doc(`users/${uid}/devices/${deviceId}`).set({
    token,
    platform: "web",
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });
  console.info("Push token registered", { uid, deviceId });
  return { ok: true };
});

async function sendNotification({ room, roomId, messageId, message, translatedText }) {
  const recipientUid = selectNotificationRecipient(room.participants, message.senderUid);
  if (!recipientUid) return;
  const devices = await db.collection(`users/${recipientUid}/devices`).get();
  if (devices.empty) return;
  const tokens = devices.docs.map(item => item.data().token).filter(Boolean);
  if (!tokens.length) return;
  const body = translatedText || "New message";
  const response = await getMessaging().sendEachForMulticast({
    tokens,
    data: { title: "DIMS", body: body.slice(0, 180), roomId, messageId, url: `/?room=${encodeURIComponent(roomId)}` },
    webpush: { fcmOptions: { link: `/?room=${encodeURIComponent(roomId)}` } }
  });
  const invalid = new Set(["messaging/registration-token-not-registered", "messaging/invalid-registration-token"]);
  await Promise.all(response.responses.map((result, index) => {
    if (!result.error || !invalid.has(result.error.code)) return null;
    return devices.docs[index]?.ref.delete();
  }));
  console.info("Notification delivery attempted", { recipientUid, successCount: response.successCount, failureCount: response.failureCount });
}

async function processPendingMessage(snapshot) {
  if (!snapshot.exists) return;
  const messageRef = snapshot.ref;
  const roomRef = messageRef.parent.parent;
  let claimed = false;
  await db.runTransaction(async transaction => {
    const current = await transaction.get(messageRef);
    if (!current.exists || current.data().translationStatus !== "pending") return;
    claimed = true;
    transaction.update(messageRef, {
      translationStatus: "translating",
      translationStartedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
  });
  if (!claimed) return;

  const message = (await messageRef.get()).data();
  const roomSnapshot = await roomRef.get();
  const room = roomSnapshot.data();
  if (!roomSnapshot.exists || !room.active || !room.participants.includes(message.senderUid)
      || room.languages[message.senderUid] !== message.senderLanguage
      || room.languages[recipientUid] !== message.targetLanguage
      || room.languages[message.senderUid] === message.targetLanguage) {
    await messageRef.update({ translationStatus: "error", error: { code: "invalid-message", message: "Message validation failed." }, updatedAt: FieldValue.serverTimestamp() });
    return;
  }

  const recipientUid = selectNotificationRecipient(room.participants, message.senderUid);
  try {
    console.info("Translation started", { roomId: roomRef.id, messageId: messageRef.id, senderUid: message.senderUid });
    const [contextSnapshot, recipientSnapshot] = await Promise.all([
      messageRef.parent.orderBy("createdAt", "desc").limit(10).get(),
      db.doc(`users/${recipientUid}`).get()
    ]);
    const context = contextSnapshot.docs
      .filter(item => item.id !== messageRef.id)
      .map(item => item.data())
      .reverse();
    const client = new OpenAI({ apiKey: OPENAI_API_KEY.value() });
    const request = buildTranslationRequest({
      text: message.sourceText,
      messages: context,
      model: OPENAI_MODEL.value(),
      sourceLanguage: message.senderLanguage,
      replyTo: message.replyTo,
      targetPreference: recipientSnapshot.data()?.translationPreference
    });
    const response = await Promise.race([
      client.responses.create(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error("translation-timeout")), 45000))
    ]);
    const translatedText = parseTranslationResponse(response);
    await messageRef.update({
      translatedText,
      translationStatus: "complete",
      translatedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
      error: null
    });
    await sendNotification({ room, roomId: roomRef.id, messageId: messageRef.id, message, translatedText });
    await messageRef.update({ notificationSentAt: FieldValue.serverTimestamp() });
    console.info("Translation completed", { roomId: roomRef.id, messageId: messageRef.id });
  } catch (error) {
    const code = error?.message === "translation-timeout" ? "timeout" : "translation-failed";
    console.error("Translation failed", { roomId: roomRef.id, messageId: messageRef.id, code, status: error?.status });
    await messageRef.update({
      translationStatus: "error",
      error: { code, message: code === "timeout" ? "Translation timed out." : "Translation is temporarily unavailable." },
      updatedAt: FieldValue.serverTimestamp()
    });
    try {
      await sendNotification({ room, roomId: roomRef.id, messageId: messageRef.id, message, translatedText: "" });
      await messageRef.update({ notificationSentAt: FieldValue.serverTimestamp() });
    } catch (notificationError) {
      console.error("Fallback notification failed", { roomId: roomRef.id, messageId: messageRef.id, code: notificationError?.code });
    }
  }
}

export const translateNewMessage = onDocumentCreated({
  document: "rooms/{roomId}/messages/{messageId}",
  secrets: [OPENAI_API_KEY],
  timeoutSeconds: 120,
  memory: "256MiB"
}, event => processPendingMessage(event.data));

export const translateRetriedMessage = onDocumentUpdated({
  document: "rooms/{roomId}/messages/{messageId}",
  secrets: [OPENAI_API_KEY],
  timeoutSeconds: 120,
  memory: "256MiB"
}, event => {
  const before = event.data.before.data();
  const after = event.data.after.data();
  if (before.translationStatus === "error" && after.translationStatus === "pending") {
    return processPendingMessage(event.data.after);
  }
  return null;
});
