import test from "node:test";
import assert from "node:assert/strict";
import {
  buildTranslationRequest,
  detectLocalLanguage,
  extractOutputText,
  formatRecentContext,
  getApiErrorMessage,
  parseTranslationResponse
} from "../translation-core.js";

test("detects Korean and English locally", () => {
  assert.equal(detectLocalLanguage("오늘 만나서 반가웠어요!"), "ko");
  assert.equal(detectLocalLanguage("It was lovely meeting you."), "en");
  assert.equal(detectLocalLanguage("123 🎉"), "unknown");
});

test("uses only completed recent turns for context", () => {
  const messages = Array.from({ length: 8 }, (_, index) => ({
    status: index === 1 ? "error" : "complete",
    sourceLanguage: "en",
    targetLanguage: "ko",
    sourceText: `source ${index}`,
    translatedText: `target ${index}`
  }));
  const context = formatRecentContext(messages, 3);
  assert.doesNotMatch(context, /source 3/);
  assert.match(context, /source 7/);
});

test("builds a stateless structured Responses API request", () => {
  const body = buildTranslationRequest({ text: "Hello", model: "gpt-test" });
  assert.equal(body.model, "gpt-test");
  assert.equal(body.store, false);
  assert.match(body.input, /CURRENT_MESSAGE\nHello/);
  assert.equal(body.text.format.type, "json_schema");
  assert.equal(body.text.format.strict, true);
});

test("extracts and parses structured output", () => {
  const structured = JSON.stringify({
    source_language: "en",
    target_language: "ko",
    translation: "안녕하세요!",
    tone: "friendly-polite",
    nuance_note: "따뜻하고 자연스러운 인사예요."
  });
  const response = { output: [{ type: "message", content: [{ type: "output_text", text: structured }] }] };
  assert.equal(extractOutputText(response), structured);
  assert.deepEqual(parseTranslationResponse(response), {
    sourceLanguage: "en",
    targetLanguage: "ko",
    translatedText: "안녕하세요!",
    tone: "friendly-polite",
    nuanceNote: "따뜻하고 자연스러운 인사예요."
  });
});

test("turns common API statuses into useful messages", () => {
  assert.match(getApiErrorMessage(401, {}), /key/i);
  assert.match(getApiErrorMessage(429, {}), /budget/i);
  assert.equal(getApiErrorMessage(400, { error: { message: "Model unavailable" } }), "Model unavailable");
});
