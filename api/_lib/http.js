import { adminAuth } from "./admin.js";

export class ApiError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

function setHeaders(response) {
  response.setHeader("Cache-Control", "no-store");
  response.setHeader("Content-Type", "application/json; charset=utf-8");
  response.setHeader("X-Content-Type-Options", "nosniff");
}

export async function authenticatedUid(request) {
  const authorization = String(request.headers.authorization || "");
  const match = authorization.match(/^Bearer\s+(.+)$/i);
  if (!match) throw new ApiError(401, "unauthenticated", "Authentication is required.");
  const auth = adminAuth();
  try {
    return (await auth.verifyIdToken(match[1])).uid;
  } catch {
    throw new ApiError(401, "unauthenticated", "Your DIMS session is invalid. Refresh and try again.");
  }
}

function requestBody(request) {
  if (!request.body) return {};
  if (typeof request.body === "object") return request.body;
  try { return JSON.parse(request.body); }
  catch { throw new ApiError(400, "invalid-argument", "The request body is invalid."); }
}

export function withApi(handler) {
  return async function dimsApi(request, response) {
    setHeaders(response);
    if (request.method !== "POST") {
      response.setHeader("Allow", "POST");
      return response.status(405).json({ error: { code: "method-not-allowed", message: "Use POST." } });
    }
    try {
      const uid = await authenticatedUid(request);
      const result = await handler({ uid, body: requestBody(request), request });
      return response.status(200).json(result ?? { ok: true });
    } catch (error) {
      if (error instanceof ApiError) {
        return response.status(error.status).json({ error: { code: error.code, message: error.message } });
      }
      console.error("Unhandled DIMS API error", { route: request.url, name: error?.name, message: error?.message });
      return response.status(500).json({ error: { code: "internal", message: "The DIMS server could not complete this request." } });
    }
  };
}
