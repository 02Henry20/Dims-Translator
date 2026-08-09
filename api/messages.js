import { withApi, ApiError } from "./_lib/http.js";
import { editMessage, processTranslation, reactToMessage } from "./_lib/service.js";

export default withApi(async ({ uid, body }) => {
  if (body.action === "translate") return processTranslation(uid, body, false);
  if (body.action === "retry") return processTranslation(uid, body, true);
  if (body.action === "edit") return editMessage(uid, body);
  if (body.action === "react") return reactToMessage(uid, body);
  throw new ApiError(400, "invalid-argument", "Unknown message action.");
});

export const config = { api: { bodyParser: { sizeLimit: "16kb" } } };
