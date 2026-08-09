import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTranslationRequest,
  canTransitionTranslation,
  deterministicRoomId,
  formatRecentContext,
  generateDimsId,
  normalizeDimsId,
  parseTranslationResponse,
  selectNotificationRecipient,
  translationClaimDecision,
  validatePairing
} from "../api/_lib/core.js";

test("public IDs are human-readable, normalized, and do not expose UIDs", () => {
  const ids = new Set(Array.from({ length: 2000 }, () => generateDimsId()));
  assert.equal(ids.size, 2000);
  for (const id of ids) assert.match(id, /^DIMS-[23456789A-HJ-NP-Z]{6}$/);
  assert.equal(normalizeDimsId("dims 7k4p9q"), "DIMS-7K4P9Q");
  assert.equal(normalizeDimsId("bad"), "");
});

test("room creation is deterministic under simultaneous pairing", () => {
  assert.equal(deterministicRoomId("uid-b", "uid-a"), deterministicRoomId("uid-a", "uid-b"));
  assert.notEqual(deterministicRoomId("uid-a", "uid-b"), deterministicRoomId("uid-a", "uid-c"));
});

test("pairing accepts only an English/Korean unpaired pair", () => {
  const en = { uid: "a", language: "en", roomId: null };
  const ko = { uid: "b", language: "ko", roomId: null };
  assert.deepEqual(validatePairing(en, ko), { ok: true });
  assert.deepEqual(validatePairing(en, { ...ko, language: null }), { ok: true });
  assert.equal(validatePairing(en, { ...ko, uid: "a" }).code, "self");
  assert.equal(validatePairing(en, { ...ko, language: "en" }).code, "same-language");
  assert.equal(validatePairing({ ...en, roomId: "r" }, ko).code, "already-paired");
});

test("translation claims reject duplicates and reclaim expired leases", () => {
  const timestamp = value => ({ toMillis: () => value });
  assert.equal(translationClaimDecision({ translationStatus: "pending" }), "claim");
  assert.equal(translationClaimDecision({ translationStatus: "translating", translationLeaseExpiresAt: timestamp(200) }, { nowMs: 100 }), "busy");
  assert.equal(translationClaimDecision({ translationStatus: "translating", translationLeaseExpiresAt: timestamp(50) }, { nowMs: 100 }), "claim");
  assert.equal(translationClaimDecision({ translationStatus: "translating" }, { nowMs: 100 }), "claim");
  assert.equal(translationClaimDecision({ translationStatus: "error" }, { retry: true }), "claim");
  assert.equal(translationClaimDecision({ translationStatus: "complete" }, { retry: true }), "complete");
});

test("translation transitions remain explicit", () => {
  assert.equal(canTransitionTranslation("pending", "translating"), true);
  assert.equal(canTransitionTranslation("translating", "complete"), true);
  assert.equal(canTransitionTranslation("error", "pending"), true);
  assert.equal(canTransitionTranslation("complete", "translating"), false);
});

test("context includes only recent completed messages", () => {
  const messages = Array.from({ length: 10 }, (_, index) => ({
    translationStatus: index === 8 ? "error" : "complete",
    senderLanguage: index % 2 ? "ko" : "en",
    sourceText: `source ${index}`,
    translatedText: `target ${index}`
  }));
  const context = formatRecentContext(messages, 3);
  assert.doesNotMatch(context, /source 5/);
  assert.doesNotMatch(context, /source 8/);
  assert.match(context, /source 9/);
});

test("translation requests preserve context, reply, preference, and strict parsing", () => {
  const request = buildTranslationRequest({
    text: "곧 도착해! 😂",
    model: "gpt-test",
    sourceLanguage: "ko",
    replyTo: { enText: "Where are you?", koText: "어디야?" },
    targetPreference: "Warm and casual."
  });
  assert.equal(request.model, "gpt-test");
  assert.match(request.instructions, /from Korean into English/);
  assert.match(request.instructions, /Never answer it/);
  assert.match(request.input, /REPLYING_TO/);
  assert.match(request.input, /Warm and casual/);
  assert.equal(parseTranslationResponse({ output_text: "{\"translation\":\"Almost there! 😂\"}" }), "Almost there! 😂");
  assert.throws(() => parseTranslationResponse({ output_text: "not json" }), /unreadable/);
});

test("notifications select only the other room participant", () => {
  assert.equal(selectNotificationRecipient(["a", "b"], "a"), "b");
  assert.equal(selectNotificationRecipient(["a", "b"], "b"), "a");
});
