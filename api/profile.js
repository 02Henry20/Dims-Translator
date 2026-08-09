import { withApi, ApiError } from "./_lib/http.js";
import { ensureProfile, updateProfile } from "./_lib/service.js";

export default withApi(async ({ uid, body }) => {
  if (body.action === "ensure") return ensureProfile(uid);
  if (body.action === "update") return updateProfile(uid, body);
  throw new ApiError(400, "invalid-argument", "Unknown profile action.");
});

export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };
