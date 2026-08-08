import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTranslationRequest,
  extractOutputText,
  formatRecentContext,
  getApiErrorMessage,
  messageTextForSide,
  normalizeSide,
  otherSide,
  parseTranslationResponse,
  replyTextForSide
} from "../translation-core.js";

test("normalizes sides and selects the opposite language", () => {
  assert.equal(normalizeSide("ko"), "ko");
  assert.equal(normalizeSide("anything"), "en");
  assert.equal(otherSide("en"), "ko");
  assert.equal(otherSide("ko"), "en");
});

test("shows each message in the device language", () => {
  const message = { senderSide: "ko", sourceText: "안녕!", translatedText: "Hey!" };
  assert.equal(messageTextForSide(message, "ko"), "안녕!");
  assert.equal(messageTextForSide(message, "en"), "Hey!");
  assert.equal(replyTextForSide({ enText: "Yes", koText: "응" }, "ko"), "응");
});

test("uses only completed recent turns for context", () => {
  const messages = Array.from({ length: 10 }, (_, index) => ({
    status: index === 1 ? "error" : "complete",
    senderSide: index % 2 ? "ko" : "en",
    sourceText: `source ${index}`,
    translatedText: `target ${index}`
  }));

  const context = formatRecentContext(messages, 3);
  assert.doesNotMatch(context, /source 6/);
  assert.match(context, /source 7/);
  assert.match(context, /source 9/);
  assert.match(context, /English:/);
  assert.match(context, /Korean:/);
});

test("builds a fixed-direction structured translation request", () => {
  const body = buildTranslationRequest({
    text: "곧 도착해!",
    sourceLanguage: "ko",
    model: "gpt-test",
    replyTo: { enText: "Where are you?", koText: "어디야?" },
    additionalInstructions: "Make it playful and affectionate."
  });

  assert.equal(body.model, "gpt-test");
  assert.equal(body.store, false);
  assert.match(body.instructions, /from Korean into English/);
  assert.match(body.instructions, /Never answer it/);
  assert.match(body.input, /REPLYING_TO/);
  assert.match(body.input, /SIDE_STYLE_PREFERENCE/);
  assert.match(body.input, /playful and affectionate/);
  assert.match(body.input, /곧 도착해!/);
  assert.deepEqual(body.text.format.schema.required, ["translation"]);
  assert.equal(body.text.format.schema.additionalProperties, false);
});

test("extracts and parses Responses API output", () => {
  const response = { output: [{ content: [{ text: "{\"translation\":\"Be right there!\"}" }] }] };
  assert.equal(extractOutputText(response), "{\"translation\":\"Be right there!\"}");
  assert.deepEqual(parseTranslationResponse(response), { translatedText: "Be right there!" });
});

test("gives useful API errors", () => {
  assert.match(getApiErrorMessage(401, {}), /key/i);
  assert.match(getApiErrorMessage(429, {}), /limit|busy/i);
  assert.equal(getApiErrorMessage(400, { error: { message: "Bad input" } }), "Bad input");
});
