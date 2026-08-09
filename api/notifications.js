import { withApi, ApiError } from "./_lib/http.js";
import { registerPushToken } from "./_lib/service.js";

export default withApi(async ({ uid, body }) => {
  if (body.action === "register") return registerPushToken(uid, body);
  throw new ApiError(400, "invalid-argument", "Unknown notification action.");
});

export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };
