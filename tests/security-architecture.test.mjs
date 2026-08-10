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

test("message delivery uses a live listener with Android-safe recovery instead of polling", async () => {
  const [client, chat, app] = await Promise.all([
    readFile(new URL("firebase-client.js", root), "utf8"),
    readFile(new URL("chat-service.js", root), "utf8"),
    readFile(new URL("app.js", root), "utf8")
  ]);
  assert.match(client, /initializeFirestore\(firebaseApp, \{\s*experimentalAutoDetectLongPolling: true/);
  assert.match(chat, /fromCache: snapshot\.metadata\.fromCache/);
  assert.match(app, /function scheduleMessageListenerRecovery/);
  assert.match(app, /state\.messageRecoveryAttempts >= 2/);
  assert.match(app, /document\.visibilityState !== "visible"/);
  assert.match(app, /if \(!fromCache\) nudgeTranslations\(messages\)/);
  assert.doesNotMatch(app, /setInterval\([^)]*fetch/);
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
  assert.doesNotMatch(service, /OPENAI_DAILY_TRANSLATION_LIMIT/);
  assert.doesNotMatch(service, /usageLimits\/openaiTranslationsDaily/);
});

test("media stays private, room-scoped, and voice processing remains server-side", async () => {
  const [upload, media, client, app, page, styles] = await Promise.all([
    readFile(new URL("api/media-upload.js", root), "utf8"),
    readFile(new URL("api/media.js", root), "utf8"),
    readFile(new URL("media-upload-source.js", root), "utf8"),
    readFile(new URL("app.js", root), "utf8"),
    readFile(new URL("index.html", root), "utf8"),
    readFile(new URL("styles.css", root), "utf8")
  ]);
  assert.match(upload, /authenticatedUid/);
  assert.match(upload, /room\.data\(\)\.participants\?\.includes\(uid\)/);
  assert.match(upload, /maximumSizeInBytes: MAX_BYTES/);
  assert.match(upload, /voice: \["audio\/\*", "video\/webm"\]/);
  assert.match(client, /access: "private"/);
  assert.match(media, /get\(pathname, \{ access: "private" \}\)/);
  assert.match(media, /gpt-4o-mini-transcribe/);
  assert.match(media, /processTranslation/);
  assert.doesNotMatch(client, /OPENAI_API_KEY|BLOB_READ_WRITE_TOKEN/);
  assert.match(app, /mediaLoads: new Map\(\)/);
  assert.match(app, /container\.classList\.remove\("message-media-loading"/);
  assert.match(app, /function createPendingMediaRow\(pending\)/);
  assert.match(app, /onProgress: event => updateOutgoingMediaProgress/);
  assert.match(app, /function voiceContentType\(value\)/);
  assert.match(app, /sendRecordingButton/);
  assert.match(app, /message\.type === "voice" && message\.transcriptionStatus !== "complete"\) continue/);
  assert.match(page, /class="emoji-keyboard"/);
  assert.match(app, /EMOJI_CATEGORIES/);
  assert.match(app, /korean: \{ icon: "ㅎ", label: "한국식 표현"/);
  assert.match(app, /items\.emojis\.some\(emoji => emoji\.toLowerCase\(\)\.includes\(normalized\)\)/);
  assert.match(styles, /\.emoji-grid\.korean-expressions/);
  assert.match(styles, /\.pending-upload-progress \{ position: relative;/);
  assert.match(styles, /--motion-standard: 220ms/);
  assert.match(styles, /\.reply-composer\.visible/);
  assert.match(styles, /\.emoji-keyboard\.visible/);
  assert.match(styles, /@keyframes message-in/);
  assert.match(app, /function revealMotionElement\(element\)/);
  assert.match(app, /seenMessageIds: new Set\(\)/);
  assert.match(app, /composerResizeAnimation = elements\.messageInput\.animate/);
  assert.match(app, /composerVoiceAnimation = elements\.recordVoiceButton\.animate/);
  assert.match(styles, /#attachmentBackdrop \{ z-index: 15; background: transparent; \}/);
  assert.match(styles, /\.attachment-sheet \{ position: fixed; z-index: 16/);
  assert.match(page, /connect-src 'self' https:\/\/vercel\.com/);
  assert.match(page, /script-src 'self' https:\/\/www\.gstatic\.com https:\/\/apis\.google\.com/);
});

test("rules isolate rooms, protect backend fields, and bind sender to auth", async () => {
  const rules = await readFile(new URL("firestore.rules", root), "utf8");
  assert.match(rules, /request\.auth\.uid in roomData\(roomId\)\.participants/);
  assert.match(rules, /senderUid == request\.auth\.uid/);
  assert.match(rules, /translationStatus == 'pending'/);
  assert.match(rules, /allow update: if false/);
  assert.match(rules, /resource\.data\.senderUid == request\.auth\.uid/);
  assert.match(rules, /match \/devices\/\{deviceId\}[\s\S]*allow read, write: if false/);
  assert.match(rules, /match \/reads\/\{uid\}/);
  assert.match(rules, /match \/typing\/\{uid\}/);
});

test("messages are created independently without a global sending lock", async () => {
  const source = await readFile(new URL("app.js", root), "utf8");
  assert.doesNotMatch(source, /state\.sending/);
  assert.match(source, /createMessage\(/);
  assert.match(source, /elements\.messageInput\.value = ""/);
  assert.match(source, /event\.target\.closest\("button"\)/);
  assert.match(source, /function beginEdit\(message\)/);
  assert.doesNotMatch(source, /window\.prompt\("Edit message"/);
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

test("push registration preserves the Firebase installation and repairs its visible state", async () => {
  const [notifications, app] = await Promise.all([
    readFile(new URL("notifications.js", root), "utf8"),
    readFile(new URL("app.js", root), "utf8")
  ]);
  assert.doesNotMatch(notifications, /deleteInstallations|getInstallationToken|getInstallations/);
  assert.match(notifications, /export async function restoreNotifications/);
  assert.match(notifications, /serviceWorkerRegistration: registration/);
  assert.match(notifications, /Notification\.permission === "granted"/);
  assert.match(app, /function syncNotifications/);
  assert.match(app, /Repair notifications/);
  assert.match(app, /FCM Registration API/);
  assert.match(app, /controllerchange/);
});

test("startup splash is animated, accessible, and dismissed by application readiness", async () => {
  const [page, styles, app] = await Promise.all([
    readFile(new URL("index.html", root), "utf8"),
    readFile(new URL("styles.css", root), "utf8"),
    readFile(new URL("app.js", root), "utf8")
  ]);
  assert.match(page, /id="splashScreen"[^>]*role="status"/);
  assert.match(styles, /@keyframes splash-connect/);
  assert.match(styles, /prefers-reduced-motion: reduce/);
  assert.match(app, /function dismissSplash\(\)/);
});

test("one-to-one chat conveniences stay scoped to the current device and room", async () => {
  const [page, app] = await Promise.all([
    readFile(new URL("index.html", root), "utf8"),
    readFile(new URL("app.js", root), "utf8")
  ]);
  assert.match(page, /id="jumpToLatestButton"/);
  assert.match(page, /id="messageActionCopy"/);
  assert.match(page, /id="messageActionDetails"/);
  assert.match(page, /id="partnerNickname"/);
  assert.match(app, /dims:\$\{kind\}:\$\{state\.user\.uid\}:\$\{roomId\}/);
  assert.match(app, /function persistDraft/);
  assert.match(app, /function jumpToRepliedMessage\(messageId\)/);
  assert.match(app, /scrollIntoView\(\{ behavior: reducedMotion \? "auto" : "smooth", block: "center" \}\)/);
  assert.match(app, /quote\.setAttribute\("aria-label", "Jump to replied message"\)/);
});
