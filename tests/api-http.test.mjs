import test from "node:test";
import assert from "node:assert/strict";
import profileHandler from "../api/profile.js";

function responseRecorder() {
  return {
    statusCode: 200,
    headers: {},
    payload: null,
    setHeader(name, value) { this.headers[name] = value; },
    status(code) { this.statusCode = code; return this; },
    json(payload) { this.payload = payload; return this; }
  };
}

test("API rejects non-POST requests before touching credentials", async () => {
  const response = responseRecorder();
  await profileHandler({ method: "GET", headers: {}, url: "/api/profile" }, response);
  assert.equal(response.statusCode, 405);
  assert.equal(response.payload.error.code, "method-not-allowed");
  assert.equal(response.headers["Cache-Control"], "no-store");
});

test("API requires a Firebase bearer token", async () => {
  const response = responseRecorder();
  await profileHandler({ method: "POST", headers: {}, body: { action: "ensure" }, url: "/api/profile" }, response);
  assert.equal(response.statusCode, 401);
  assert.equal(response.payload.error.code, "unauthenticated");
});
