import { ensureAnonymousUser } from "./firebase-client.js";
import {
  createMessage,
  deleteMessage as removeMessage,
  requestTranslation,
  retryTranslation,
  watchMessages
} from "./chat-service.js";
import { disconnectPairing, ensureProfile, pairWithDimsId, saveProfile, watchProfile } from "./profile.js";
import { enableNotifications, notificationCapability } from "./notifications.js";
import {
  canRetryTranslation,
  messageTextForLanguage,
  replySnapshot,
  replyTextForLanguage
} from "./translation-core.js";

const SIDE_LABELS = { en: "English", ko: "한국어" };
const elements = Object.fromEntries([
  "syncLabel", "chat", "connectionGate", "ownDimsId", "copyDimsIdButton", "pairingForm", "partnerDimsId",
  "connectButton", "pairingMessage", "emptyChat", "messageList", "composerForm", "messageInput", "sendButton",
  "replyComposer", "replyComposerLabel", "replyComposerText", "cancelReplyButton", "settingsButton", "settingsBackdrop",
  "settingsSheet", "closeSettingsButton", "settingsDimsId", "settingsCopyIdButton", "translationPreference",
  "saveSettingsButton", "enableNotificationsButton", "notificationMessage", "disconnectButton", "installButton", "toast"
].map(id => [id, document.querySelector(`#${id}`)]));
elements.onboardingLanguages = [...document.querySelectorAll('input[name="onboardingLanguage"]')];
elements.settingsLanguages = [...document.querySelectorAll('input[name="settingsLanguage"]')];

const state = {
  user: null,
  profile: null,
  messages: [],
  unsubscribeProfile: null,
  unsubscribeMessages: null,
  subscribedRoomId: null,
  replyTo: null,
  toastTimer: null,
  installPrompt: null,
  lastSnapshotAt: 0,
  onlineRetried: new Set(),
  retryingMessages: new Set(),
  translationNudges: new Map()
};

function nudgeTranslations(messages = state.messages) {
  const roomId = state.profile?.roomId;
  if (!roomId || !navigator.onLine) return;
  const now = Date.now();
  for (const message of messages) {
    const needsTranslation = new Set(["pending", "translating"]).has(message.translationStatus);
    const needsNotification = message.translationStatus === "complete"
      && new Set(["pending", "sending"]).has(message.notificationStatus);
    if (message.localPending || (!needsTranslation && !needsNotification)) continue;
    const lastNudge = state.translationNudges.get(message.id) || 0;
    if (now - lastNudge < 30000) continue;
    state.translationNudges.set(message.id, now);
    requestTranslation(roomId, message.id).catch(error => {
      console.warn("Translation request failed", { messageId: message.id, code: error?.code });
    });
  }
}

function showToast(message) {
  window.clearTimeout(state.toastTimer);
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  requestAnimationFrame(() => elements.toast.classList.add("visible"));
  state.toastTimer = window.setTimeout(() => {
    elements.toast.classList.remove("visible");
    window.setTimeout(() => { elements.toast.hidden = true; }, 180);
  }, 3000);
}

function friendlyError(error, fallback = "Something went wrong. Please try again.") {
  const message = String(error?.message || "").replace(/^Firebase:\s*/i, "").replace(/\s*\(functions\/[\w-]+\)\.?$/, "");
  if (error?.code === "functions/unavailable") return "DIMS could not reach the server. Check your connection.";
  if (error?.code === "permission-denied") return "This action is not allowed.";
  return message || fallback;
}

function selected(inputs) {
  return inputs.find(input => input.checked)?.value || null;
}

function applyProfile() {
  const profile = state.profile;
  const dimsId = profile?.publicId || "Creating…";
  elements.ownDimsId.textContent = dimsId;
  elements.settingsDimsId.textContent = dimsId;
  for (const input of [...elements.onboardingLanguages, ...elements.settingsLanguages]) {
    input.checked = input.value === profile?.language;
  }
  elements.settingsLanguages.forEach(input => { input.disabled = Boolean(profile?.roomId); });
  elements.translationPreference.value = profile?.translationPreference || "";
  elements.disconnectButton.hidden = !profile?.roomId;
  elements.connectionGate.hidden = Boolean(profile?.roomId);
  elements.messageList.hidden = !profile?.roomId;
  elements.emptyChat.hidden = !profile?.roomId || state.messages.length > 0;
  updateComposer();
  updateSyncLabel();
  if (profile?.roomId !== state.subscribedRoomId) subscribeToRoom(profile?.roomId);
}

function updateComposer() {
  const language = state.profile?.language;
  elements.messageInput.placeholder = state.profile?.roomId
    ? (language === "ko" ? "한국어 메시지" : "Message in English")
    : "Connect to start chatting";
  elements.messageInput.lang = language || "en";
  elements.messageInput.disabled = !state.profile?.roomId;
  elements.sendButton.disabled = !state.profile?.roomId || !elements.messageInput.value.trim();
  elements.messageInput.style.height = "auto";
  elements.messageInput.style.height = `${Math.min(elements.messageInput.scrollHeight, 128)}px`;
}

function updateSyncLabel() {
  if (!state.user || !state.profile) elements.syncLabel.textContent = "Connecting…";
  else if (!navigator.onLine) elements.syncLabel.textContent = "Offline · changes will sync";
  else if (!state.profile.roomId) elements.syncLabel.textContent = `Ready · ${SIDE_LABELS[state.profile.language] || "choose a language"}`;
  else elements.syncLabel.textContent = `Connected · ${SIDE_LABELS[state.profile.language]}`;
}

function messageDate(message) {
  const serverDate = message.createdAt?.toDate?.();
  return serverDate instanceof Date ? serverDate : new Date(message.clientCreatedAt || Date.now());
}

function formatDay(date) {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(date);
}

function renderReplyComposer() {
  if (!state.replyTo) {
    elements.replyComposer.hidden = true;
    elements.replyComposerText.textContent = "";
    return;
  }
  elements.replyComposer.hidden = false;
  elements.replyComposerLabel.textContent = state.replyTo.senderUid === state.user?.uid ? "You" : "Reply";
  elements.replyComposerText.textContent = replyTextForLanguage(state.replyTo, state.profile?.language) || "Message";
}

function setReplyTarget(message) {
  state.replyTo = replySnapshot(message);
  renderReplyComposer();
  elements.messageInput.focus();
}

async function handleDelete(message) {
  if (message.senderUid !== state.user?.uid || !state.profile?.roomId) return;
  if (!window.confirm("Delete this message for everyone?")) return;
  try {
    await removeMessage(state.profile.roomId, message.id);
    if (state.replyTo?.id === message.id) state.replyTo = null;
    renderReplyComposer();
    showToast("Message deleted.");
  } catch (error) {
    console.error("Message deletion failed", error?.code);
    showToast(friendlyError(error, "Could not delete the message."));
  }
}

function attachGestures(row, bubble, message) {
  const own = message.senderUid === state.user?.uid;
  const direction = own ? -1 : 1;
  let pointerId = null;
  let startX = 0;
  let startY = 0;
  let offset = 0;
  let horizontal = false;
  let holdTimer = null;
  let holdTriggered = false;
  const clearHold = () => { window.clearTimeout(holdTimer); holdTimer = null; };
  const reset = shouldReply => {
    clearHold();
    if (shouldReply) setReplyTarget(message);
    row.classList.remove("reply-ready");
    bubble.classList.remove("swiping");
    bubble.style.removeProperty("--swipe-x");
    pointerId = null;
    offset = 0;
    horizontal = false;
    holdTriggered = false;
  };
  bubble.addEventListener("pointerdown", event => {
    if (event.target.closest("button")) return;
    if (event.pointerType === "mouse" && event.button !== 0) return;
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    bubble.setPointerCapture?.(pointerId);
    if (own) holdTimer = window.setTimeout(() => {
      holdTriggered = true;
      navigator.vibrate?.(14);
      handleDelete(message);
    }, 650);
  });
  bubble.addEventListener("pointermove", event => {
    if (event.pointerId !== pointerId) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (Math.abs(dx) >= 7 || Math.abs(dy) >= 7) clearHold();
    if (!horizontal && Math.abs(dx) < 7 && Math.abs(dy) < 7) return;
    horizontal ||= dx * direction > 0 && Math.abs(dx) > Math.abs(dy);
    if (!horizontal) return;
    event.preventDefault();
    offset = direction * Math.min(Math.max(dx * direction * 0.65, 0), 76);
    bubble.classList.add("swiping");
    bubble.style.setProperty("--swipe-x", `${offset}px`);
    row.classList.toggle("reply-ready", Math.abs(offset) >= 52);
  });
  bubble.addEventListener("pointerup", event => { if (event.pointerId === pointerId) reset(!holdTriggered && Math.abs(offset) >= 52); });
  bubble.addEventListener("pointercancel", () => reset(false));
  bubble.addEventListener("keydown", event => {
    if (event.target.closest("button")) return;
    if (event.key === "Enter" || event.key === " ") { event.preventDefault(); setReplyTarget(message); }
    if (own && event.key === "Delete") { event.preventDefault(); handleDelete(message); }
  });
  bubble.addEventListener("contextmenu", event => { if (own) { event.preventDefault(); handleDelete(message); } });
}

function createMessageRow(message) {
  const own = message.senderUid === state.user?.uid;
  const status = message.translationStatus || "pending";
  const retrying = state.retryingMessages.has(message.id)
    || (status === "translating" && Number(message.retryCount || 0) > 0);
  const row = document.createElement("article");
  row.className = `message-row ${own ? "own" : "incoming"}`;
  row.dataset.messageId = message.id;
  const indicator = document.createElement("span");
  indicator.className = "reply-swipe-indicator";
  indicator.textContent = "↩";
  indicator.setAttribute("aria-hidden", "true");
  const bubble = document.createElement("div");
  bubble.className = `message-bubble ${status}`;
  bubble.tabIndex = 0;
  bubble.setAttribute("aria-label", `${own ? "Swipe left" : "Swipe right"} or press Enter to reply${own ? ". Hold to delete." : ""}`);

  if (message.replyTo) {
    const quote = document.createElement("div");
    quote.className = "message-reply-quote";
    const label = document.createElement("strong");
    label.textContent = message.replyTo.senderUid === state.user?.uid ? "You" : "Reply";
    const text = document.createElement("span");
    text.textContent = replyTextForLanguage(message.replyTo, state.profile?.language) || "Message";
    quote.append(label, text);
    bubble.append(quote);
  }

  const body = document.createElement("p");
  body.className = "message-body";
  const visible = messageTextForLanguage(message, state.profile?.language);
  if (!visible && !own && new Set(["pending", "translating"]).has(status)) {
    body.textContent = "Translating…";
    body.classList.add("translation-pending");
  } else if (!visible && !own && status === "error") {
    body.textContent = "Translation unavailable";
    body.classList.add("translation-error");
  } else body.textContent = visible;
  bubble.append(body);

  if (retrying) {
    const retryStatus = document.createElement("span");
    retryStatus.className = "translation-retry-status";
    retryStatus.setAttribute("role", "status");
    retryStatus.textContent = "Retrying translation…";
    bubble.append(retryStatus);
  }

  if (canRetryTranslation(message) && !retrying) {
    const retry = document.createElement("button");
    retry.className = "translation-retry";
    retry.type = "button";
    retry.textContent = "Retry translation";
    retry.addEventListener("click", async event => {
      event.stopPropagation();
      state.retryingMessages.add(message.id);
      renderMessages();
      try { await retryTranslation(state.profile.roomId, message.id); }
      catch (error) { showToast(friendlyError(error, "Could not retry translation.")); }
      finally {
        state.retryingMessages.delete(message.id);
        renderMessages();
      }
    });
    bubble.append(retry);
  }

  const meta = document.createElement("div");
  meta.className = "message-meta";
  const time = document.createElement("time");
  const date = messageDate(message);
  time.dateTime = date.toISOString();
  time.textContent = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
  meta.append(time);
  if (own) {
    const mark = document.createElement("span");
    mark.className = `delivery-status ${status}`;
    mark.textContent = message.localPending ? "○" : status === "complete" ? "✓✓" : status === "error" ? "!" : "✓";
    meta.append(mark);
  }
  bubble.append(meta);
  row.append(indicator, bubble);
  attachGestures(row, bubble, message);
  return row;
}

function renderMessages() {
  elements.messageList.replaceChildren();
  const visibleMessages = state.messages.filter(message => {
    if (message.senderUid === state.user?.uid) return true;
    return !new Set(["pending", "translating"]).has(message.translationStatus);
  });
  let previousDay = "";
  for (const message of visibleMessages) {
    const date = messageDate(message);
    const day = date.toDateString();
    if (day !== previousDay) {
      const separator = document.createElement("div");
      separator.className = "date-separator";
      separator.textContent = formatDay(date);
      elements.messageList.append(separator);
      previousDay = day;
    }
    elements.messageList.append(createMessageRow(message));
  }
  elements.emptyChat.hidden = !state.profile?.roomId || visibleMessages.length > 0;
  renderReplyComposer();
  requestAnimationFrame(() => { elements.chat.scrollTop = elements.chat.scrollHeight; });
}

function subscribeToRoom(roomId) {
  state.unsubscribeMessages?.();
  state.unsubscribeMessages = null;
  state.subscribedRoomId = roomId || null;
  state.messages = [];
  state.translationNudges.clear();
  renderMessages();
  if (!roomId) return;
  state.unsubscribeMessages = watchMessages(roomId, messages => {
    state.messages = messages;
    state.lastSnapshotAt = Date.now();
    renderMessages();
    updateSyncLabel();
    nudgeTranslations(messages);
  }, error => {
    console.error("Message sync failed", error?.code);
    elements.syncLabel.textContent = "Sync unavailable";
    showToast("Could not sync messages. Check your connection.");
  });
}

async function copyDimsId() {
  if (!state.profile?.publicId) return;
  try { await navigator.clipboard.writeText(state.profile.publicId); showToast("DIMS ID copied."); }
  catch { showToast(`Your DIMS ID is ${state.profile.publicId}`); }
}

function openSettings() {
  applyProfile();
  elements.settingsBackdrop.hidden = false;
  elements.settingsSheet.hidden = false;
  requestAnimationFrame(() => {
    elements.settingsBackdrop.classList.add("visible");
    elements.settingsSheet.classList.add("visible");
  });
  document.body.classList.add("sheet-open");
}

function closeSettings() {
  elements.settingsBackdrop.classList.remove("visible");
  elements.settingsSheet.classList.remove("visible");
  document.body.classList.remove("sheet-open");
  window.setTimeout(() => { elements.settingsBackdrop.hidden = true; elements.settingsSheet.hidden = true; }, 220);
}

elements.pairingForm.addEventListener("submit", async event => {
  event.preventDefault();
  const language = selected(elements.onboardingLanguages);
  const dimsId = elements.partnerDimsId.value.trim();
  if (!language) { elements.pairingMessage.textContent = "Choose English or Korean."; return; }
  if (!dimsId) { elements.pairingMessage.textContent = "Enter the other person's DIMS ID."; return; }
  elements.connectButton.disabled = true;
  elements.connectButton.textContent = "Connecting…";
  elements.pairingMessage.textContent = "";
  try {
    await pairWithDimsId(dimsId, language, state.profile?.translationPreference || "");
    elements.partnerDimsId.value = "";
    showToast("Connected. You can start chatting.");
  } catch (error) {
    console.error("Pairing failed", error?.code);
    elements.pairingMessage.textContent = friendlyError(error, "Could not connect those DIMS IDs.");
  } finally {
    elements.connectButton.disabled = false;
    elements.connectButton.textContent = "Connect";
  }
});

elements.composerForm.addEventListener("submit", async event => {
  event.preventDefault();
  const sourceText = elements.messageInput.value.trim();
  if (!sourceText || !state.user || !state.profile?.roomId) return;
  const replyTo = state.replyTo;
  elements.messageInput.value = "";
  state.replyTo = null;
  renderReplyComposer();
  updateComposer();
  try {
    const roomId = state.profile.roomId;
    const messageId = await createMessage({ roomId, uid: state.user.uid, language: state.profile.language, sourceText, replyTo });
    state.translationNudges.set(messageId, Date.now());
    requestTranslation(roomId, messageId).catch(error => {
      state.translationNudges.delete(messageId);
      console.warn("Immediate translation request failed", { messageId, code: error?.code });
    });
    console.info("Message submitted", { roomId, messageId });
  } catch (error) {
    console.error("Message submission failed", error?.code);
    if (!elements.messageInput.value) elements.messageInput.value = sourceText;
    updateComposer();
    showToast(navigator.onLine ? friendlyError(error, "Could not send the message.") : "Message kept in the composer until you're online.");
  }
  elements.messageInput.focus();
});

elements.saveSettingsButton.addEventListener("click", async () => {
  const language = selected(elements.settingsLanguages);
  if (!language) { showToast("Choose English or Korean."); return; }
  elements.saveSettingsButton.disabled = true;
  try {
    await saveProfile(language, elements.translationPreference.value);
    closeSettings();
    showToast("Settings saved.");
  } catch (error) { showToast(friendlyError(error, "Could not save settings.")); }
  finally { elements.saveSettingsButton.disabled = false; }
});

elements.disconnectButton.addEventListener("click", async () => {
  if (!window.confirm("Disconnect this pairing? Both people will return to the connection screen.")) return;
  elements.disconnectButton.disabled = true;
  try { await disconnectPairing(); closeSettings(); showToast("Pairing disconnected."); }
  catch (error) { showToast(friendlyError(error, "Could not disconnect.")); }
  finally { elements.disconnectButton.disabled = false; }
});

elements.enableNotificationsButton.addEventListener("click", async () => {
  elements.notificationMessage.textContent = "";
  elements.enableNotificationsButton.disabled = true;
  try {
    await enableNotifications(data => {
      if (document.visibilityState === "visible") showToast(data.body || "New message");
    });
    elements.notificationMessage.textContent = "Notifications are enabled on this device.";
    elements.enableNotificationsButton.textContent = "Notifications enabled";
  } catch (error) {
    console.warn("Push registration failed", error?.message);
    elements.notificationMessage.textContent = friendlyError(error, "Could not enable notifications.");
  } finally { elements.enableNotificationsButton.disabled = false; }
});

elements.settingsButton.addEventListener("click", openSettings);
elements.closeSettingsButton.addEventListener("click", closeSettings);
elements.settingsBackdrop.addEventListener("click", closeSettings);
elements.copyDimsIdButton.addEventListener("click", copyDimsId);
elements.settingsCopyIdButton.addEventListener("click", copyDimsId);
elements.cancelReplyButton.addEventListener("click", () => { state.replyTo = null; renderReplyComposer(); });
elements.messageInput.addEventListener("input", updateComposer);
elements.messageInput.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) { event.preventDefault(); elements.composerForm.requestSubmit(); }
});
elements.partnerDimsId.addEventListener("input", () => {
  const compact = elements.partnerDimsId.value.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^DIMS/, "").slice(0, 6);
  elements.partnerDimsId.value = compact ? `DIMS-${compact}` : "";
});

window.addEventListener("online", () => {
  updateSyncLabel();
  nudgeTranslations();
  for (const message of state.messages.filter(canRetryTranslation)) {
    if (state.onlineRetried.has(message.id)) continue;
    state.onlineRetried.add(message.id);
    retryTranslation(state.profile.roomId, message.id).catch(() => state.onlineRetried.delete(message.id));
  }
});
window.addEventListener("offline", updateSyncLabel);
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  state.installPrompt = event;
  elements.installButton.hidden = false;
});
elements.installButton.addEventListener("click", async () => {
  if (!state.installPrompt) return;
  await state.installPrompt.prompt();
  state.installPrompt = null;
  elements.installButton.hidden = true;
});

async function registerServiceWorker() {
  if (!("serviceWorker" in navigator)) return;
  try {
    const registration = await navigator.serviceWorker.register("./sw.js", { updateViaCache: "none" });
    registration.update();
    navigator.serviceWorker.addEventListener("message", event => {
      if (event.data?.type === "DIMS_MESSAGE" && document.visibilityState === "visible") showToast(event.data.body || "New message");
    });
  } catch (error) { console.warn("Service worker registration failed", error); }
}

async function start() {
  registerServiceWorker();
  try {
    state.user = await ensureAnonymousUser();
    await ensureProfile();
    state.unsubscribeProfile = watchProfile(state.user.uid, profile => {
      state.profile = profile;
      applyProfile();
    }, error => {
      console.error("Profile sync failed", error?.code);
      showToast("Could not load your DIMS profile.");
    });
    if (!await notificationCapability()) {
      elements.enableNotificationsButton.hidden = true;
    } else if (Notification.permission === "granted") {
      enableNotifications(data => {
        if (document.visibilityState === "visible") showToast(data.body || "New message");
      }).then(() => {
        elements.enableNotificationsButton.textContent = "Notifications enabled";
      }).catch(error => console.warn("Push token refresh failed", error?.message));
    }
  } catch (error) {
    console.error("DIMS startup failed", error?.code);
    elements.syncLabel.textContent = "Connection unavailable";
    elements.pairingMessage.textContent = friendlyError(error, "Could not start DIMS. Check Firebase setup and your connection.");
  }
}

updateComposer();
renderReplyComposer();
updateSyncLabel();
start();

window.setInterval(() => nudgeTranslations(), 30000);
