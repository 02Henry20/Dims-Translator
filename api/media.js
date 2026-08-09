import { del, get, head } from "@vercel/blob";
import { FieldValue } from "firebase-admin/firestore";
import OpenAI, { toFile } from "openai";
import { adminDb } from "./_lib/admin.js";
import { ApiError, authenticatedUid, withApi } from "./_lib/http.js";
import { processTranslation } from "./_lib/service.js";

const KINDS = new Set(["image", "audio", "file", "voice"]);

async function conversation(uid, roomId) {
  const ref = adminDb().doc(`rooms/${roomId}`);
  const snapshot = await ref.get();
  const room = snapshot.data();
  if (!snapshot.exists || !room.active || !room.participants?.includes(uid)) {
    throw new ApiError(403, "permission-denied", "You cannot access this conversation.");
  }
  return { ref, room };
}

function cleanFileName(value) {
  return String(value || "Attachment").replace(/[\u0000-\u001f/\\]/g, "_").slice(0, 160) || "Attachment";
}

async function createMedia(uid, body) {
  const roomId = String(body.roomId || "");
  const pathname = String(body.pathname || "");
  const kind = String(body.kind || "");
  const { ref: roomRef, room } = await conversation(uid, roomId);
  if (!KINDS.has(kind) || !pathname.startsWith(`rooms/${roomId}/${uid}/`)) {
    throw new ApiError(400, "invalid-argument", "The media details are invalid.");
  }
  const blob = await head(pathname, { access: "private" }).catch(() => null);
  if (!blob || blob.size > 10 * 1024 * 1024) throw new ApiError(400, "invalid-argument", "The uploaded file is invalid or too large.");
  const profile = await adminDb().doc(`users/${uid}`).get();
  const senderLanguage = profile.data()?.language;
  const targetLanguage = senderLanguage === "en" ? "ko" : "en";
  if (!senderLanguage || room.languages?.[uid] !== senderLanguage) throw new ApiError(409, "failed-precondition", "Your conversation language is not ready.");
  const labels = { image: "📷 Photo", audio: "🎵 Audio", file: "📎 File", voice: "🎙 Voice note" };
  const messageRef = roomRef.collection("messages").doc();
  const fileName = cleanFileName(body.fileName);
  const isVoice = kind === "voice";
  await messageRef.set({
    senderUid: uid,
    senderLanguage,
    targetLanguage,
    type: kind,
    sourceText: isVoice ? "" : labels[kind],
    translatedText: isVoice ? "" : labels[kind],
    transcriptionStatus: isVoice ? "pending" : null,
    translationStatus: isVoice ? "pending" : "complete",
    notificationStatus: "pending",
    media: {
      pathname,
      contentType: blob.contentType,
      size: blob.size,
      fileName,
      durationMs: Math.max(0, Math.min(120000, Number(body.durationMs) || 0))
    },
    replyTo: body.replyTo || null,
    clientCreatedAt: Date.now(),
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
    retryCount: 0
  });
  return { ok: true, messageId: messageRef.id, needsProcessing: isVoice };
}

async function processVoice(uid, body) {
  const roomId = String(body.roomId || "");
  const messageId = String(body.messageId || "");
  await conversation(uid, roomId);
  const ref = adminDb().doc(`rooms/${roomId}/messages/${messageId}`);
  let pathname = "";
  let fileName = "voice-note.webm";
  let contentType = "audio/webm";
  let claimed = false;
  let currentStatus = "pending";
  await adminDb().runTransaction(async transaction => {
    const snapshot = await transaction.get(ref);
    const message = snapshot.data();
    if (!snapshot.exists || message.type !== "voice") throw new ApiError(404, "not-found", "Voice note not found.");
    currentStatus = message.transcriptionStatus;
    if (currentStatus === "complete" || currentStatus === "transcribing") return;
    pathname = message.media?.pathname || "";
    fileName = message.media?.fileName || fileName;
    contentType = message.media?.contentType || contentType;
    claimed = true;
    transaction.update(ref, { transcriptionStatus: "transcribing", updatedAt: FieldValue.serverTimestamp(), error: null });
  });
  if (!claimed) {
    if (currentStatus === "complete") return processTranslation(uid, { roomId, messageId }, false);
    return { ok: true, status: "transcribing" };
  }
  try {
    if (!process.env.OPENAI_API_KEY) throw new Error("openai-not-configured");
    const media = await get(pathname, { access: "private" });
    if (media.statusCode !== 200) throw new Error("media-unavailable");
    const bytes = Buffer.from(await new Response(media.stream).arrayBuffer());
    const client = new OpenAI({ apiKey: process.env.OPENAI_API_KEY });
    const transcription = await client.audio.transcriptions.create({
      file: await toFile(bytes, fileName, { type: contentType }),
      model: process.env.OPENAI_TRANSCRIPTION_MODEL || "gpt-4o-mini-transcribe"
    });
    const sourceText = String(transcription.text || "").trim();
    if (!sourceText) throw new Error("empty-transcription");
    await ref.update({
      sourceText,
      transcriptionStatus: "complete",
      translationStatus: "pending",
      updatedAt: FieldValue.serverTimestamp(),
      error: null
    });
    return processTranslation(uid, { roomId, messageId }, false);
  } catch (error) {
    console.error("Voice note transcription failed", { roomId, messageId, message: error?.message });
    await ref.update({
      transcriptionStatus: "error",
      translationStatus: "error",
      error: { code: "transcription-failed", message: "Voice note transcription is temporarily unavailable." },
      updatedAt: FieldValue.serverTimestamp()
    });
    throw new ApiError(error?.message === "openai-not-configured" ? 503 : 502, "transcription-failed", "Voice note transcription is temporarily unavailable.");
  }
}

async function deleteMedia(uid, body) {
  const roomId = String(body.roomId || "");
  const messageId = String(body.messageId || "");
  await conversation(uid, roomId);
  const ref = adminDb().doc(`rooms/${roomId}/messages/${messageId}`);
  const snapshot = await ref.get();
  const message = snapshot.data();
  if (!snapshot.exists || message.senderUid !== uid) throw new ApiError(403, "permission-denied", "Only the sender can delete this message.");
  await ref.delete();
  if (message.media?.pathname) await del(message.media.pathname).catch(error => console.warn("Media cleanup failed", { messageId, message: error?.message }));
  return { ok: true };
}

const post = withApi(async ({ uid, body }) => {
  if (body.action === "create") return createMedia(uid, body);
  if (body.action === "process") return processVoice(uid, body);
  if (body.action === "delete") return deleteMedia(uid, body);
  throw new ApiError(400, "invalid-argument", "Unknown media action.");
});

export default async function media(request, response) {
  if (request.method === "POST") return post(request, response);
  response.setHeader("Cache-Control", "private, max-age=300");
  response.setHeader("X-Content-Type-Options", "nosniff");
  try {
    const uid = await authenticatedUid(request);
    const roomId = String(request.query?.roomId || "");
    const messageId = String(request.query?.messageId || "");
    await conversation(uid, roomId);
    const snapshot = await adminDb().doc(`rooms/${roomId}/messages/${messageId}`).get();
    const message = snapshot.data();
    if (!snapshot.exists || !message.media?.pathname) throw new ApiError(404, "not-found", "Media not found.");
    const result = await get(message.media.pathname, { access: "private" });
    if (result.statusCode !== 200) throw new ApiError(404, "not-found", "Media not found.");
    const bytes = Buffer.from(await new Response(result.stream).arrayBuffer());
    const disposition = message.type === "file" ? "attachment" : "inline";
    response.setHeader("Content-Type", result.blob.contentType || "application/octet-stream");
    response.setHeader("Content-Length", String(bytes.length));
    response.setHeader("Content-Disposition", `${disposition}; filename*=UTF-8''${encodeURIComponent(message.media.fileName || "attachment")}`);
    return response.status(200).end(bytes);
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 500;
    return response.status(status).json({ error: { code: error?.code || "internal", message: error instanceof ApiError ? error.message : "Could not load this media." } });
  }
}

export const config = { api: { bodyParser: { sizeLimit: "32kb" } } };
