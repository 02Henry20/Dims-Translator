import { upload } from "@vercel/blob/client";

function safeName(name) {
  return String(name || "attachment").replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(-120) || "attachment";
}

export function uploadConversationMedia({ file, roomId, uid, kind, token, onProgress }) {
  const pathname = `rooms/${roomId}/${uid}/${safeName(file.name)}`;
  return upload(pathname, file, {
    access: "private",
    handleUploadUrl: "/api/media-upload",
    headers: { Authorization: `Bearer ${token}` },
    clientPayload: JSON.stringify({ roomId, kind }),
    onUploadProgress: onProgress
  });
}
