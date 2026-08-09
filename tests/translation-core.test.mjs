import test from "node:test";
import assert from "node:assert/strict";
import {
  canRetryTranslation,
  compareMessages,
  messageTextForLanguage,
  normalizeLanguage,
  otherLanguage,
  replySnapshot,
  replyTextForLanguage
} from "../translation-core.js";

test("normalizes the two supported languages", () => {
  assert.equal(normalizeLanguage("ko"), "ko");
  assert.equal(normalizeLanguage("anything"), "en");
  assert.equal(otherLanguage("en"), "ko");
  assert.equal(otherLanguage("ko"), "en");
});

test("shows source text to the sender and translated text to the recipient", () => {
  const message = { senderLanguage: "ko", sourceText: "안녕!", translatedText: "Hey!" };
  assert.equal(messageTextForLanguage(message, "ko"), "안녕!");
  assert.equal(messageTextForLanguage(message, "en"), "Hey!");
});

test("reply snapshots preserve both languages and authenticated sender identity", () => {
  const snapshot = replySnapshot({ id: "m1", senderUid: "user-a", senderLanguage: "en", sourceText: "Yes", translatedText: "응" });
  assert.deepEqual(snapshot, { id: "m1", senderUid: "user-a", senderLanguage: "en", enText: "Yes", koText: "응" });
  assert.equal(replyTextForLanguage(snapshot, "ko"), "응");
});

test("server time and message ID produce deterministic ordering", () => {
  const timestamp = milliseconds => ({ toMillis: () => milliseconds });
  const messages = [
    { id: "b", createdAt: timestamp(100) },
    { id: "c", createdAt: timestamp(90) },
    { id: "a", createdAt: timestamp(100) }
  ].sort(compareMessages);
  assert.deepEqual(messages.map(item => item.id), ["c", "a", "b"]);
});

test("only failed translations expose retry", () => {
  assert.equal(canRetryTranslation({ translationStatus: "error" }), true);
  assert.equal(canRetryTranslation({ translationStatus: "pending" }), false);
  assert.equal(canRetryTranslation({ translationStatus: "complete" }), false);
});
