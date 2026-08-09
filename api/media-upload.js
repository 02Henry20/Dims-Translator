import { handleUpload } from "@vercel/blob/client";
import { adminDb } from "./_lib/admin.js";
import { ApiError, authenticatedUid } from "./_lib/http.js";

const MAX_BYTES = 10 * 1024 * 1024;
const CONTENT_TYPES = {
  image: ["image/jpeg", "image/png", "image/webp", "image/gif"],
  audio: ["audio/*"],
  voice: ["audio/*", "video/webm"],
  file: [
    "application/pdf", "text/plain", "text/csv", "application/zip",
    "application/msword", "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    "application/vnd.ms-excel", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    "application/vnd.ms-powerpoint", "application/vnd.openxmlformats-officedocument.presentationml.presentation"
  ]
};

function payload(value) {
  try { return JSON.parse(value || "{}"); }
  catch { throw new ApiError(400, "invalid-argument", "The upload details are invalid."); }
}

export default async function mediaUpload(request, response) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  if (request.method !== "POST") return response.status(405).json({ error: { code: "method-not-allowed", message: "Use POST." } });
  try {
    const uid = await authenticatedUid(request);
    const result = await handleUpload({
      request,
      body: request.body,
      onBeforeGenerateToken: async (pathname, clientPayload) => {
        const details = payload(clientPayload);
        const roomId = String(details.roomId || "");
        const kind = String(details.kind || "");
        if (!CONTENT_TYPES[kind] || !pathname.startsWith(`rooms/${roomId}/${uid}/`)) {
          throw new ApiError(400, "invalid-argument", "The upload destination is invalid.");
        }
        const room = await adminDb().doc(`rooms/${roomId}`).get();
        if (!room.exists || !room.data().active || !room.data().participants?.includes(uid)) {
          throw new ApiError(403, "permission-denied", "You cannot upload to this conversation.");
        }
        return {
          allowedContentTypes: CONTENT_TYPES[kind],
          maximumSizeInBytes: MAX_BYTES,
          addRandomSuffix: true,
          cacheControlMaxAge: 60,
          tokenPayload: JSON.stringify({ uid, roomId, kind })
        };
      }
    });
    return response.status(200).json(result);
  } catch (error) {
    const status = error instanceof ApiError ? error.status : 500;
    console.error("Media upload authorization failed", { status, code: error?.code, message: error?.message });
    return response.status(status).json({ error: { code: error?.code || "internal", message: error instanceof ApiError ? error.message : "Could not authorize this upload." } });
  }
}

export const config = { api: { bodyParser: { sizeLimit: "64kb" } } };
