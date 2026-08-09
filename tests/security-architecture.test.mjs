import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);

test("frontend contains no OpenAI endpoint, secret, or manual auth form", async () => {
  const files = ["app.js", "index.html", "firebase-client.js", "chat-service.js", "config.js"];
  const source = (await Promise.all(files.map(file => readFile(new URL(file, root), "utf8")))).join("\n");
  assert.doesNotMatch(source, /api\.openai\.com/i);
  assert.doesNotMatch(source, /OPENAI_API_KEY/);
  assert.doesNotMatch(source, /signInWithEmailAndPassword|apiKeyInput|passwordInput/);
  assert.match(source, /signInAnonymously/);
  assert.doesNotMatch(source, /httpsCallable|getFunctions/);
  assert.match(source, /getIdToken/);
  assert.match(source, /\/api\/messages/);
});

test("Vercel backend verifies Firebase tokens and protects translation claims", async () => {
  const http = await readFile(new URL("api/_lib/http.js", root), "utf8");
  const service = await readFile(new URL("api/_lib/service.js", root), "utf8");
  assert.match(http, /verifyIdToken/);
  assert.match(http, /Bearer/);
  assert.match(service, /translationClaimId/);
  assert.match(service, /translationLeaseExpiresAt/);
  assert.match(service, /room\.participants\.includes\(uid\)/);
  assert.match(service, /resource-exhausted/);
  assert.match(service, /OPENAI_DAILY_TRANSLATION_LIMIT/);
  assert.match(service, /usageLimits\/openaiTranslationsDaily/);
});

test("rules isolate rooms, protect backend fields, and bind sender to auth", async () => {
  const rules = await readFile(new URL("firestore.rules", root), "utf8");
  assert.match(rules, /request\.auth\.uid in roomData\(roomId\)\.participants/);
  assert.match(rules, /senderUid == request\.auth\.uid/);
  assert.match(rules, /translationStatus == 'pending'/);
  assert.match(rules, /allow update: if false/);
  assert.match(rules, /resource\.data\.senderUid == request\.auth\.uid/);
  assert.match(rules, /match \/devices\/\{deviceId\}[\s\S]*allow read, write: if false/);
});

test("messages are created independently without a global sending lock", async () => {
  const source = await readFile(new URL("app.js", root), "utf8");
  assert.doesNotMatch(source, /state\.sending/);
  assert.match(source, /createMessage\(/);
  assert.match(source, /elements\.messageInput\.value = ""/);
  assert.match(source, /event\.target\.closest\("button"\)/);
});

test("page and service worker use the same Firebase project", async () => {
  const [config, worker] = await Promise.all([
    readFile(new URL("config.js", root), "utf8"),
    readFile(new URL("sw.js", root), "utf8")
  ]);
  const projectId = config.match(/projectId:\s*"([^"]+)"/)?.[1];
  assert.ok(projectId);
  assert.match(worker, new RegExp(`projectId:\\s*"${projectId}"`));
});
