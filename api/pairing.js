import { withApi, ApiError } from "./_lib/http.js";
import { disconnectPairing, pairWithDimsId } from "./_lib/service.js";

export default withApi(async ({ uid, body }) => {
  if (body.action === "pair") return pairWithDimsId(uid, body);
  if (body.action === "disconnect") return disconnectPairing(uid);
  throw new ApiError(400, "invalid-argument", "Unknown pairing action.");
});

export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };
