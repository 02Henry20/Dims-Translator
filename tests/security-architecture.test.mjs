import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const root = new URL("../", import.meta.url);

test("frontend contains no OpenAI endpoint, bearer token, or manual auth form", async () => {
  const files = ["app.js", "index.html", "firebase-client.js", "chat-service.js", "config.js"];
  const source = (await Promise.all(files.map(file => readFile(new URL(file, root), "utf8")))).join("\n");
  assert.doesNotMatch(source, /api\.openai\.com/i);
  assert.doesNotMatch(source, /OPENAI_API_KEY/);
  assert.doesNotMatch(source, /signInWithEmailAndPassword|apiKeyInput|passwordInput/);
  assert.match(source, /signInAnonymously/);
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
});
