import crypto from "node:crypto";
import { FieldValue, Timestamp } from "firebase-admin/firestore";
import OpenAI from "openai";
import { adminDb, adminMessaging } from "./admin.js";
import { ApiError } from "./http.js";
import {
  buildTranslationRequest,
  deterministicRoomId,
  generateDimsId,
  normalizeDimsId,
  parseTranslationResponse,
  selectNotificationRecipient,
  translationClaimDecision,
  validatePairing
} from "./core.js";

function publicProfile(profile) {
  return {
    publicId: profile.publicId,
    language: profile.language || null,
    roomId: profile.roomId || null,
    partnerUid: profile.partnerUid || null
  };
}

export async function ensureProfile(uid) {
  const db = adminDb();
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
  throw new ApiError(503, "resource-exhausted", "Could not allocate a DIMS ID. Please try again.");
}

export async function updateProfile(uid, data) {
  const language = data?.language;
  const preference = String(data?.translationPreference || "").trim().slice(0, 600);
  if (!new Set(["en", "ko"]).has(language)) throw new ApiError(400, "invalid-argument", "Choose English or Korean.");
  const db = adminDb();
  const ref = db.doc(`users/${uid}`);
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    if (!snapshot.exists) throw new ApiError(409, "failed-precondition", "Create the profile first.");
    const profile = snapshot.data();
    if (profile.roomId && profile.language !== language) {
      throw new ApiError(409, "failed-precondition", "Disconnect before changing language.");
    }
    transaction.update(ref, { language, translationPreference: preference, updatedAt: FieldValue.serverTimestamp() });
  });
  return { ok: true };
}

const PAIRING_ERRORS = {
  "not-found": [404, "not-found", "That DIMS ID was not found."],
  self: [400, "invalid-argument", "You cannot connect to your own DIMS ID."],
  "language-required": [409, "failed-precondition", "Both people must choose a language first."],
  "same-language": [409, "failed-precondition", "DIMS pairs one English speaker with one Korean speaker."],
  "already-paired": [409, "already-exists", "One of these DIMS IDs is already paired."]
};

export async function pairWithDimsId(uid, data) {
  const dimsId = normalizeDimsId(data?.dimsId);
  const language = data?.language;
  const preference = String(data?.translationPreference || "").trim().slice(0, 600);
  if (!dimsId) throw new ApiError(400, "invalid-argument", "Enter a valid DIMS ID.");
  if (!new Set(["en", "ko"]).has(language)) throw new ApiError(400, "invalid-argument", "Choose English or Korean.");
  await enforceRateLimit(uid, "pair", 20);
  const db = adminDb();
  const currentRef = db.doc(`users/${uid}`);
  const mappingRef = db.doc(`publicIds/${dimsId}`);
  const roomId = await db.runTransaction(async transaction => {
    const [currentSnapshot, mappingSnapshot] = await Promise.all([transaction.get(currentRef), transaction.get(mappingRef)]);
    if (!currentSnapshot.exists) throw new ApiError(409, "failed-precondition", "Create the profile first.");
    if (!mappingSnapshot.exists) throw new ApiError(404, "not-found", "That DIMS ID was not found.");
    const partnerUid = mappingSnapshot.data().uid;
    const partnerRef = db.doc(`users/${partnerUid}`);
    const partnerSnapshot = await transaction.get(partnerRef);
    const current = { ...currentSnapshot.data(), language };
    const partner = partnerSnapshot.exists ? partnerSnapshot.data() : null;
    const id = deterministicRoomId(uid, partnerUid);
    if (current.roomId === id && partner?.roomId === id
        && current.partnerUid === partnerUid && partner.partnerUid === uid) return id;
    const validation = validatePairing(current, partner);
    if (!validation.ok) {
      const [status, code, message] = PAIRING_ERRORS[validation.code];
      throw new ApiError(status, code, message);
    }
    const partnerLanguage = partner.language || (language === "en" ? "ko" : "en");
    const participants = [uid, partnerUid].sort();
    transaction.set(db.doc(`rooms/${id}`), {
      participants,
      languages: { [uid]: language, [partnerUid]: partnerLanguage },
      active: true,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    }, { merge: true });
    transaction.update(currentRef, {
      language,
      translationPreference: preference,
      roomId: id,
      partnerUid,
      pairedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    transaction.update(partnerRef, {
      language: partnerLanguage,
      roomId: id,
      partnerUid: uid,
      pairedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
    return id;
  });
  console.info("DIMS pairing complete", { uid, roomId });
  return { roomId };
}

export async function disconnectPairing(uid) {
  const db = adminDb();
  const userRef = db.doc(`users/${uid}`);
  await db.runTransaction(async transaction => {
    const userSnapshot = await transaction.get(userRef);
    if (!userSnapshot.exists || !userSnapshot.data().roomId) return;
    const { roomId, partnerUid } = userSnapshot.data();
    const roomRef = db.doc(`rooms/${roomId}`);
    const roomSnapshot = await transaction.get(roomRef);
    if (!roomSnapshot.exists || !roomSnapshot.data().participants.includes(uid)) {
      throw new ApiError(403, "permission-denied", "You are not a participant in this room.");
    }
    transaction.update(roomRef, { active: false, disconnectedAt: FieldValue.serverTimestamp(), updatedAt: FieldValue.serverTimestamp() });
    transaction.update(userRef, { roomId: null, partnerUid: null, updatedAt: FieldValue.serverTimestamp() });
    if (partnerUid) transaction.update(db.doc(`users/${partnerUid}`), { roomId: null, partnerUid: null, updatedAt: FieldValue.serverTimestamp() });
  });
  return { ok: true };
}

export async function registerPushToken(uid, data) {
  const token = String(data?.token || "");
  if (token.length < 32 || token.length > 4096) throw new ApiError(400, "invalid-argument", "Invalid notification token.");
  const deviceId = crypto.createHash("sha256").update(token).digest("hex");
  await adminDb().doc(`users/${uid}/devices/${deviceId}`).set({
    token,
    platform: "web",
    updatedAt: FieldValue.serverTimestamp()
  }, { merge: true });
  console.info("Push token registered", { uid, deviceId });
  return { ok: true };
}

async function sendNotification({ room, roomId, messageId, message, translatedText }) {
  const recipientUid = selectNotificationRecipient(room.participants, message.senderUid);
  if (!recipientUid) return;
  const devices = await adminDb().collection(`users/${recipientUid}/devices`).get();
  const entries = devices.docs.map(item => ({ ref: item.ref, token: item.data().token })).filter(item => item.token);
  if (!entries.length) return;
  const body = translatedText || "New message";
  const response = await adminMessaging().sendEachForMulticast({
    tokens: entries.map(item => item.token),
    data: { title: "DIMS", body: body.slice(0, 180), roomId, messageId, url: `/?room=${encodeURIComponent(roomId)}` }
  });
  const invalid = new Set(["messaging/registration-token-not-registered", "messaging/invalid-registration-token"]);
  await Promise.all(response.responses.map((result, index) => {
    if (!result.error || !invalid.has(result.error.code)) return null;
    return entries[index].ref.delete();
  }));
  console.info("Notification delivery attempted", { recipientUid, successCount: response.successCount, failureCount: response.failureCount });
}

function messageCoordinates(data) {
  const roomId = String(data?.roomId || "");
  const messageId = String(data?.messageId || "");
  if (!roomId || roomId.length > 80 || !messageId || messageId.length > 128) {
    throw new ApiError(400, "invalid-argument", "Message information is missing.");
  }
  return { roomId, messageId };
}

const MESSAGE_REACTIONS = new Set(["❤️", "👍", "😂", "😮", "😢", "🙏"]);

async function editableMessage(uid, data, operation) {
  const { roomId, messageId } = messageCoordinates(data);
  const db = adminDb();
  const roomRef = db.doc(`rooms/${roomId}`);
  const messageRef = roomRef.collection("messages").doc(messageId);
  await db.runTransaction(async transaction => {
    const [roomSnapshot, messageSnapshot] = await Promise.all([transaction.get(roomRef), transaction.get(messageRef)]);
    const room = roomSnapshot.data();
    if (!roomSnapshot.exists || !room.active || !room.participants.includes(uid)) {
      throw new ApiError(403, "permission-denied", "You cannot change this message.");
    }
    if (!messageSnapshot.exists) throw new ApiError(404, "not-found", "Message not found.");
    await operation({ transaction, messageRef, message: messageSnapshot.data() });
  });
  return { roomId, messageId };
}

export async function editMessage(uid, data) {
  const sourceText = String(data?.sourceText || "").trim();
  if (!sourceText || sourceText.length > 4000) {
    throw new ApiError(400, "invalid-argument", "Message text must be between 1 and 4,000 characters.");
  }
  const coordinates = await editableMessage(uid, data, ({ transaction, messageRef, message }) => {
    if (message.senderUid !== uid) throw new ApiError(403, "permission-denied", "Only the sender can edit this message.");
    if (message.sourceText === sourceText) return;
    transaction.update(messageRef, {
      sourceText,
      translatedText: "",
      translationStatus: "pending",
      translationStartedAt: FieldValue.delete(),
      translationClaimId: FieldValue.delete(),
      translationLeaseExpiresAt: FieldValue.delete(),
      translatedAt: FieldValue.delete(),
      error: null,
      retryCount: 0,
      editedAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp()
    });
  });
  return processTranslation(uid, coordinates, false);
}

export async function reactToMessage(uid, data) {
  const emoji = String(data?.emoji || "");
  if (emoji && !MESSAGE_REACTIONS.has(emoji)) {
    throw new ApiError(400, "invalid-argument", "That reaction is not supported.");
  }
  await editableMessage(uid, data, ({ transaction, messageRef, message }) => {
    const reactions = { ...(message.reactions || {}) };
    if (emoji) reactions[uid] = emoji;
    else delete reactions[uid];
    transaction.update(messageRef, { reactions, updatedAt: FieldValue.serverTimestamp() });
  });
  return { ok: true };
}

async function enforceRateLimit(uid, bucket, limit) {
  const db = adminDb();
  const now = Date.now();
  const ref = db.doc(`rateLimits/${bucket}_${uid}`);
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    const existing = snapshot.data() || {};
    const inWindow = Number(existing.windowStartedAt || 0) > now - 60000;
    const count = inWindow ? Number(existing.count || 0) : 0;
    if (count >= limit) throw new ApiError(429, "resource-exhausted", "Too many requests. Wait a minute and try again.");
    transaction.set(ref, { uid, bucket, count: count + 1, windowStartedAt: inWindow ? existing.windowStartedAt : now, updatedAt: FieldValue.serverTimestamp() });
  });
}

export async function processTranslation(uid, data, retry = false) {
  const { roomId, messageId } = messageCoordinates(data);
  const db = adminDb();
  const roomRef = db.doc(`rooms/${roomId}`);
  const messageRef = roomRef.collection("messages").doc(messageId);
  let claimed = false;
  let currentStatus = "pending";
  const claimId = crypto.randomUUID();
  const now = Timestamp.now();
  const leaseExpiresAt = Timestamp.fromMillis(now.toMillis() + 55000);
  await db.runTransaction(async transaction => {
    const [roomSnapshot, messageSnapshot] = await Promise.all([transaction.get(roomRef), transaction.get(messageRef)]);
    const room = roomSnapshot.data();
    if (!roomSnapshot.exists || !room.active || !room.participants.includes(uid)) {
      throw new ApiError(403, "permission-denied", "You cannot process this message.");
    }
    if (!messageSnapshot.exists) throw new ApiError(404, "not-found", "Message not found.");
    const currentMessage = messageSnapshot.data();
    currentStatus = currentMessage.translationStatus;
    const decision = translationClaimDecision(currentMessage, { retry, nowMs: now.toMillis() });
    if (decision === "claim" && retry) {
      transaction.update(messageRef, {
        translationStatus: "translating",
        translationStartedAt: FieldValue.serverTimestamp(),
        translationClaimId: claimId,
        translationLeaseExpiresAt: leaseExpiresAt,
        updatedAt: FieldValue.serverTimestamp(),
        error: null,
        retryCount: FieldValue.increment(1)
      });
      claimed = true;
      return;
    }
    if (decision === "busy" && retry) {
      throw new ApiError(409, "failed-precondition", "Translation is already in progress.");
    }
    if (decision !== "claim") return;
    transaction.update(messageRef, {
      translationStatus: "translating",
      translationStartedAt: FieldValue.serverTimestamp(),
      translationClaimId: claimId,
      translationLeaseExpiresAt: leaseExpiresAt,
      updatedAt: FieldValue.serverTimestamp()
    });
    claimed = true;
  });
  if (!claimed) {
    if (currentStatus === "complete") return deliverCompletedNotification(uid, roomRef, messageRef);
    return { ok: true, status: currentStatus };
  }
  try {
    await enforceRateLimit(uid, "translate", 30);
  } catch (error) {
    await finishTranslationClaim(messageRef, claimId, {
      translationStatus: "error",
      error: { code: "resource-exhausted", message: error?.message || "Translation usage limit reached." }
    });
    throw error;
  }

  const [messageSnapshot, roomSnapshot] = await Promise.all([messageRef.get(), roomRef.get()]);
  const message = messageSnapshot.data();
  const room = roomSnapshot.data();
  const recipientUid = selectNotificationRecipient(room?.participants || [], message?.senderUid);
  const valid = roomSnapshot.exists && room.active && room.participants.includes(message.senderUid)
    && recipientUid
    && room.languages[message.senderUid] === message.senderLanguage
    && room.languages[recipientUid] === message.targetLanguage
    && message.senderLanguage !== message.targetLanguage;
  if (!valid) {
    await finishTranslationClaim(messageRef, claimId, {
      translationStatus: "error", error: { code: "invalid-message", message: "Message validation failed." }
    });
    throw new ApiError(400, "invalid-message", "Message validation failed.");
  }

  let translatedText;
  try {
    if (!process.env.OPENAI_API_KEY) throw new Error("openai-not-configured");
    console.info("Translation started", { roomId, messageId, senderUid: message.senderUid });
    const [contextSnapshot, recipientSnapshot] = await Promise.all([
      messageRef.parent.orderBy("createdAt", "desc").limit(4).get(),
      db.doc(`users/${recipientUid}`).get()
    ]);
    const context = contextSnapshot.docs.filter(item => item.id !== messageId).map(item => item.data()).reverse();
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const request = buildTranslationRequest({
      text: message.sourceText,
      messages: context,
      model: process.env.OPENAI_MODEL || "gpt-4.1-mini",
      sourceLanguage: message.senderLanguage,
      replyTo: message.replyTo,
      targetPreference: recipientSnapshot.data()?.translationPreference
    });
    const response = await Promise.race([
      client.responses.create(request),
      new Promise((_, reject) => setTimeout(() => reject(new Error("translation-timeout")), 45000))
    ]);
    translatedText = parseTranslationResponse(response);
    const finished = await finishTranslationClaim(messageRef, claimId, {
      translatedText,
      translationStatus: "complete",
      translatedAt: FieldValue.serverTimestamp(),
      notificationStatus: message.notificationSentAt ? "sent" : "pending",
      error: null
    });
    if (!finished) return { ok: true, status: "superseded" };
    console.info("Translation completed", { roomId, messageId });
  } catch (error) {
    const code = error?.message === "translation-timeout" ? "timeout"
      : error?.message === "openai-not-configured" ? "configuration-error" : "translation-failed";
    console.error("Translation failed", { roomId, messageId, code, status: error?.status });
    const failed = await finishTranslationClaim(messageRef, claimId, {
      translationStatus: "error",
      error: { code, message: code === "timeout" ? "Translation timed out." : "Translation is temporarily unavailable." }
    });
    if (!failed) return { ok: true, status: "superseded" };
    try {
      if (!message.notificationSentAt) {
        await sendNotification({ room, roomId, messageId, message, translatedText: "" });
        await messageRef.update({ notificationSentAt: FieldValue.serverTimestamp() });
      }
    } catch (notificationError) {
      console.error("Fallback notification failed", { roomId, messageId, code: notificationError?.code });
    }
    throw new ApiError(code === "configuration-error" ? 503 : 502, code, "Translation is temporarily unavailable.");
  }

  return deliverCompletedNotification(uid, roomRef, messageRef);
}

async function finishTranslationClaim(messageRef, claimId, values) {
  const db = adminDb();
  let finished = false;
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(messageRef);
    if (!snapshot.exists || snapshot.data().translationClaimId !== claimId) return;
    finished = true;
    transaction.update(messageRef, {
      ...values,
      translationClaimId: FieldValue.delete(),
      translationLeaseExpiresAt: FieldValue.delete(),
      updatedAt: FieldValue.serverTimestamp()
    });
  });
  return finished;
}

async function deliverCompletedNotification(uid, roomRef, messageRef) {
  const db = adminDb();
  const claimId = crypto.randomUUID();
  const now = Timestamp.now();
  const leaseExpiresAt = Timestamp.fromMillis(now.toMillis() + 55000);
  let claimed = false;
  await db.runTransaction(async transaction => {
    const [roomSnapshot, messageSnapshot] = await Promise.all([transaction.get(roomRef), transaction.get(messageRef)]);
    const room = roomSnapshot.data();
    const message = messageSnapshot.data();
    if (!roomSnapshot.exists || !room.active || !room.participants.includes(uid)) {
      throw new ApiError(403, "permission-denied", "You cannot process this notification.");
    }
    if (!messageSnapshot.exists || message.translationStatus !== "complete") return;
    if (message.notificationSentAt || message.notificationStatus === "sent") return;
    const leaseEnd = message.notificationLeaseExpiresAt?.toMillis?.();
    if (message.notificationStatus === "sending" && leaseEnd && leaseEnd > now.toMillis()) return;
    claimed = true;
    transaction.update(messageRef, {
      notificationStatus: "sending",
      notificationClaimId: claimId,
      notificationLeaseExpiresAt: leaseExpiresAt,
      updatedAt: FieldValue.serverTimestamp()
    });
  });
  if (!claimed) return { ok: true, status: "complete" };

  const [roomSnapshot, messageSnapshot] = await Promise.all([roomRef.get(), messageRef.get()]);
  const room = roomSnapshot.data();
  const message = messageSnapshot.data();
  try {
    await sendNotification({
      room,
      roomId: roomRef.id,
      messageId: messageRef.id,
      message,
      translatedText: message.translatedText
    });
    await finishNotificationClaim(messageRef, claimId, "sent");
  } catch (error) {
    await finishNotificationClaim(messageRef, claimId, "pending");
    console.error("Notification failed after translation", { roomId: roomRef.id, messageId: messageRef.id, code: error?.code });
  }
  return { ok: true, status: "complete" };
}

async function finishNotificationClaim(messageRef, claimId, status) {
  const db = adminDb();
  await db.runTransaction(async transaction => {
    const snapshot = await transaction.get(messageRef);
    if (!snapshot.exists || snapshot.data().notificationClaimId !== claimId) return;
    transaction.update(messageRef, {
      notificationStatus: status,
      notificationClaimId: FieldValue.delete(),
      notificationLeaseExpiresAt: FieldValue.delete(),
      ...(status === "sent" ? { notificationSentAt: FieldValue.serverTimestamp() } : {}),
      updatedAt: FieldValue.serverTimestamp()
    });
  });
}
