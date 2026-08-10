import { backendAuthToken, ensureAnonymousUser, fetchBackendMedia } from "./firebase-client.js";
import { uploadConversationMedia } from "./media-upload.js";
import {
  createMediaMessage,
  createMessage,
  deleteMediaMessage,
  deleteMessage as removeMessage,
  editMessage,
  markRoomRead,
  processVoiceNote,
  reactToMessage,
  requestTranslation,
  retryTranslation,
  setTyping,
  watchPartnerRead,
  watchPartnerTyping,
  watchMessages
} from "./chat-service.js";
import { disconnectPairing, ensureProfile, pairWithDimsId, saveProfile, watchProfile } from "./profile.js";
import { enableNotifications, notificationCapability, restoreNotifications } from "./notifications.js";
import {
  canRetryTranslation,
  isMessageRead,
  messageTextForLanguage,
  replySnapshot,
  replyTextForLanguage,
  unreadMessagesAfter
} from "./translation-core.js";

const SIDE_LABELS = { en: "English", ko: "한국어" };
const elements = Object.fromEntries([
  "syncLabel", "chatTitle", "chat", "connectionGate", "ownDimsId", "copyDimsIdButton", "pairingForm", "partnerDimsId",
  "connectButton", "pairingMessage", "emptyChat", "messageList", "composerForm", "messageInput", "sendButton",
  "replyComposer", "replyComposerLabel", "replyComposerText", "cancelReplyButton", "settingsButton", "settingsBackdrop",
  "settingsSheet", "closeSettingsButton", "settingsDimsId", "settingsCopyIdButton", "translationPreference",
  "saveSettingsButton", "enableNotificationsButton", "notificationMessage", "disconnectButton", "installButton", "toast", "splashScreen",
  "partnerNicknameSection", "partnerNickname", "jumpToLatestButton", "jumpToLatestLabel",
  "messageActionsBackdrop", "messageActions", "messageActionReply", "messageActionCopy", "messageActionDetails",
  "messageActionEdit", "messageActionDelete", "closeMessageActions", "messageDetailsBackdrop", "messageDetailsSheet",
  "messageDetailsContent", "closeMessageDetails",
  "attachmentButton", "emojiButton", "recordVoiceButton", "emojiPicker", "emojiSearch", "emojiCategoryTabs", "emojiGrid", "attachmentBackdrop", "attachmentSheet",
  "closeAttachmentSheet", "galleryInput", "cameraInput", "audioInput", "fileInput",
  "voiceRecorder", "recordingTime", "recordingLabel", "cancelRecordingButton", "stopRecordingButton", "sendRecordingButton",
  "voicePreview", "voicePreviewAudio", "discardVoiceButton", "sendVoiceButton"
].map(id => [id, document.querySelector(`#${id}`)]));
elements.onboardingLanguages = [...document.querySelectorAll('input[name="onboardingLanguage"]')];
elements.settingsLanguages = [...document.querySelectorAll('input[name="settingsLanguage"]')];

const state = {
  user: null,
  profile: null,
  messages: [],
  unsubscribeProfile: null,
  unsubscribeMessages: null,
  unsubscribePartnerRead: null,
  unsubscribePartnerTyping: null,
  subscribedRoomId: null,
  subscribedPresenceKey: null,
  partnerReadMessageId: null,
  partnerReadAt: null,
  partnerNickname: "",
  partnerTyping: false,
  partnerTypingTimer: null,
  typingTimer: null,
  typingLastSentAt: 0,
  lastMarkedReadMessageId: null,
  actionMessage: null,
  replyTo: null,
  editingMessage: null,
  composerBeforeEdit: "",
  toastTimer: null,
  installPrompt: null,
  lastSnapshotAt: 0,
  onlineRetried: new Set(),
  retryingMessages: new Set(),
  translationNudges: new Map(),
  splashStartedAt: performance.now(),
  splashDismissQueued: false,
  messagesInitialized: false,
  messageConnection: "connecting",
  messageListenerStartedAt: 0,
  messageLastServerSnapshotAt: 0,
  messageRecoveryTimer: null,
  messageRecoveryAttempts: 0,
  messageListenerGeneration: 0,
  unreadStartMessageId: null,
  unreadCount: 0,
  mediaUrls: new Map(),
  mediaLoads: new Map(),
  mediaRecorder: null,
  mediaStream: null,
  recordingChunks: [],
  recordingStartedAt: 0,
  recordingTimer: null,
  voiceDraft: null,
  mediaUploadActive: false,
  audioPlayback: new Map(),
  emojiCategory: "smileys",
  outgoingMedia: null,
  seenMessageIds: new Set(),
  composerHasText: false,
  composerResizeAnimation: null,
  composerVoiceAnimation: null,
  notificationsReady: false,
  notificationSyncing: false
};

const EMOJI_CATEGORIES = {
  recent: { icon: "◷", label: "Recent", emojis: [] },
  korean: { icon: "ㅎ", label: "한국식 표현", emojis: [
    "ㅋㅋㅋ", "ㅋㅋㅋㅋㅋㅋ", "ㅎㅎ", "ㅎㅎㅎ", "ㅠㅠ", "ㅜㅜ", "ㅠ_ㅠ", "ㅇㅇ", "ㄹㅇ", "ㄴㄴ", "헐", "헉", "대박", "아이고", "감사합니다 🙇", "잘자요 🌙",
    "(˶ᵔ ᵕ ᵔ˶)", "ദ്ദി˶˃ ᵕ ˂˶)", "ᕕ( ᐛ )ᕗ", "ᐠ( ᐛ )ᐟ", "(๑˃̵ᴗ˂̵)و", "(╥﹏╥)", "(｡•́︿•̀｡)", "ʕ•ᴥ•ʔ", "ᕙ( •̀ ᗜ •́ )ᕗ", "(˵ •̀ ᴗ - ˵ ) ✧", "(づ｡◕‿‿◕｡)づ", "(ﾉ◕ヮ◕)ﾉ*:･ﾟ✧", "( ˶ˆᗜˆ˵ )", "(｡•̀ᴗ-)✧"
  ] },
  smileys: { icon: "☺", label: "Smileys", emojis: ["😀","😃","😄","😁","😆","😅","😂","🤣","😊","😇","🙂","🙃","😉","😌","😍","🥰","😘","😗","😙","😚","😋","😛","😝","😜","🤪","🤨","🧐","🤓","😎","🥳","😏","😒","😞","😔","😟","😕","🙁","☹️","😣","😖","😫","😩","🥺","😢","😭","😤","😠","😡","🤬","🤯","😳","🥵","🥶","😱","😨","😰","😥","🤗","🤔","🫣","🤭","🫢","🫡","🤫","🫠","😶","😐","😑","😬","🙄","😯","😦","😧","😮","😲","🥱","😴","🤤","😪","😵","🤐","🤢","🤮","🤧","😷","🤒","🤕"] },
  people: { icon: "☝", label: "People", emojis: ["👋","🤚","🖐️","✋","🖖","👌","🤌","🤏","✌️","🤞","🫰","🤟","🤘","🤙","👈","👉","👆","👇","☝️","👍","👎","✊","👊","🤛","🤜","👏","🙌","🫶","👐","🤲","🤝","🙏","✍️","💅","🤳","💪","🦾","🦵","🦶","👂","👃","🧠","🫀","🫁","🦷","👀","👁️","👅","👄","🫦","👶","🧒","👦","👧","🧑","👱","👨","🧔","👩","🧓","👴","👵"] },
  animals: { icon: "♞", label: "Animals", emojis: ["🐶","🐱","🐭","🐹","🐰","🦊","🐻","🐼","🐻‍❄️","🐨","🐯","🦁","🐮","🐷","🐸","🐵","🙈","🙉","🙊","🐒","🐔","🐧","🐦","🐤","🦆","🦅","🦉","🦇","🐺","🐗","🐴","🦄","🐝","🪱","🐛","🦋","🐌","🐞","🐜","🪰","🪲","🪳","🕷️","🦂","🐢","🐍","🦎","🐙","🦑","🦐","🦞","🦀","🐠","🐟","🐡","🐬","🐳","🦈","🐊","🐅","🐆","🦓","🦍","🦧","🐘","🦛","🦏","🐪","🦒","🦘","🦬","🐃","🐑","🦙","🐐","🦌","🐕","🐈","🪶"] },
  food: { icon: "♨", label: "Food", emojis: ["🍏","🍎","🍐","🍊","🍋","🍌","🍉","🍇","🍓","🫐","🍈","🍒","🍑","🥭","🍍","🥥","🥝","🍅","🍆","🥑","🥦","🥬","🥒","🌶️","🫑","🌽","🥕","🫒","🧄","🧅","🥔","🍠","🥐","🥯","🍞","🥖","🥨","🧀","🥚","🍳","🥞","🧇","🥓","🥩","🍗","🍖","🌭","🍔","🍟","🍕","🫓","🥪","🌮","🌯","🫔","🥗","🍝","🍜","🍲","🍛","🍣","🍱","🥟","🍤","🍙","🍚","🍦","🍩","🍪","🎂","🍰","🧁","🍫","🍬","☕","🧋","🍺","🍷"] },
  activities: { icon: "⚽", label: "Activities", emojis: ["⚽","🏀","🏈","⚾","🥎","🎾","🏐","🏉","🥏","🎱","🪀","🏓","🏸","🏒","🏑","🥍","🏏","🪃","🥅","⛳","🪁","🏹","🎣","🤿","🥊","🥋","🎽","🛹","🛼","🛷","⛸️","🥌","🎿","⛷️","🏂","🪂","🏋️","🤸","🤺","⛹️","🏌️","🏄","🚣","🏊","⛹️","🚴","🏆","🥇","🥈","🥉","🎭","🎨","🎬","🎤","🎧","🎼","🎹","🥁","🎷","🎺","🎸","🎻","🎲","♟️","🎯","🎳","🎮","🧩"] },
  travel: { icon: "✈", label: "Travel", emojis: ["🚗","🚕","🚙","🚌","🚎","🏎️","🚓","🚑","🚒","🚐","🛻","🚚","🚛","🚜","🛵","🏍️","🛺","🚲","🛴","🚨","🚔","🚍","🚘","🚖","🚡","🚠","🚟","🚃","🚋","🚞","🚝","🚄","🚅","🚈","🚂","✈️","🛫","🛬","🛩️","🚀","🛸","🚁","⛵","🚤","🛥️","🛳️","⛴️","🚢","⚓","⛽","🚧","🚦","🗺️","🗿","🗽","🗼","🏰","🏯","🏟️","🎡","🎢","⛲","⛺","🏠","🏢","🏥","🏫","🏖️","🏝️","🏜️","🌋","⛰️"] },
  objects: { icon: "⌁", label: "Objects", emojis: ["⌚","📱","💻","⌨️","🖥️","🖨️","🖱️","🕹️","🗜️","💽","💾","💿","📀","📷","📸","📹","🎥","📞","☎️","📺","📻","🎙️","⏰","⌛","🔋","🔌","💡","🔦","🕯️","🧯","🛢️","💸","💵","💳","💎","⚖️","🧰","🔧","🔨","⚒️","🛠️","⛏️","🔩","⚙️","⛓️","🧲","🔫","💣","🧨","🪓","🔪","🗡️","🛡️","🚬","⚰️","🔮","📿","💈","🧿","🪬","💊","💉","🩹","🩺","🚪","🛏️","🛋️","🚿","🧸","🎁","🎈","🎉","🎊","✉️","📦","📚","✏️","🔒","🔑"] },
  symbols: { icon: "♥", label: "Symbols", emojis: ["❤️","🧡","💛","💚","💙","💜","🖤","🤍","🤎","💔","❣️","💕","💞","💓","💗","💖","💘","💝","💟","☮️","✝️","☪️","🕉️","☸️","✡️","🔯","🕎","☯️","☦️","🛐","⛎","♈","♉","♊","♋","♌","♍","♎","♏","♐","♑","♒","♓","🆔","⚛️","☢️","☣️","📴","📳","🈶","🈚","🈸","🈺","🈷️","✴️","🆚","💮","🉐","㊙️","㊗️","🈴","🈵","🈹","🈲","🅰️","🅱️","🆎","🆑","⭕","❌","❗","❓","‼️","💯","♻️","✅","❎","➕","➖","➗","✨","🔥"] },
  flags: { icon: "⚑", label: "Flags", emojis: ["🏳️","🏴","🏁","🚩","🏳️‍🌈","🏳️‍⚧️","🇺🇳","🇰🇷","🇺🇸","🇬🇧","🇯🇵","🇨🇳","🇨🇦","🇦🇺","🇳🇿","🇫🇷","🇩🇪","🇮🇹","🇪🇸","🇵🇹","🇮🇳","🇧🇷","🇲🇽","🇿🇦","🇳🇬","🇬🇭","🇰🇪","🇪🇬","🇦🇪","🇸🇦","🇸🇬","🇵🇭","🇹🇭","🇻🇳","🇮🇩","🇲🇾","🇹🇷","🇬🇷","🇳🇱","🇸🇪","🇳🇴","🇩🇰","🇫🇮","🇮🇪","🇨🇭","🇦🇹","🇵🇱","🇺🇦"] }
};

const EMOJI_SEARCH = {
  happy: ["😀","😃","😄","😁","😊","🥰","🥳"], laugh: ["😂","🤣","😆"], love: ["❤️","🧡","💛","💚","💙","💜","💕","💖","😍","🥰","😘"],
  sad: ["😞","😔","🙁","☹️","😢","😭","🥺"], angry: ["😤","😠","😡","🤬"], hello: ["👋","🤚","🖐️"], yes: ["👍","👌","✅","💯"], no: ["👎","❌","🙅"],
  thanks: ["🙏","🙌","🫶"], party: ["🎉","🎊","🥳","🎂"], fire: ["🔥"], food: EMOJI_CATEGORIES.food.emojis, animal: EMOJI_CATEGORIES.animals.emojis,
  sport: EMOJI_CATEGORIES.activities.emojis, travel: EMOJI_CATEGORIES.travel.emojis, flag: EMOJI_CATEGORIES.flags.emojis
};

function localValue(key) {
  try { return window.localStorage.getItem(key) || ""; }
  catch { return ""; }
}

function setLocalValue(key, value) {
  try {
    if (value) window.localStorage.setItem(key, value);
    else window.localStorage.removeItem(key);
  } catch { /* Local storage is optional. */ }
}

function roomStorageKey(kind, roomId = state.profile?.roomId) {
  return roomId && state.user ? `dims:${kind}:${state.user.uid}:${roomId}` : "";
}

function nicknameStorageKey(partnerUid = state.profile?.partnerUid) {
  return partnerUid && state.user ? `dims:nickname:${state.user.uid}:${partnerUid}` : "";
}

function persistDraft(roomId = state.profile?.roomId) {
  if (state.editingMessage) return;
  const key = roomStorageKey("draft", roomId);
  if (key) setLocalValue(key, elements.messageInput.value);
}

function loadDraft(roomId) {
  const key = roomStorageKey("draft", roomId);
  elements.messageInput.value = key ? localValue(key) : "";
  updateComposer();
}

function savePartnerNickname() {
  const nickname = elements.partnerNickname.value.trim().slice(0, 40);
  const key = nicknameStorageKey();
  if (key) setLocalValue(key, nickname);
  state.partnerNickname = nickname;
  elements.chatTitle.textContent = nickname || "DIMS";
}

function nudgeTranslations(messages = state.messages) {
  const roomId = state.profile?.roomId;
  if (!roomId || !navigator.onLine) return;
  const now = Date.now();
  for (const message of messages) {
    const needsVoiceProcessing = message.type === "voice" && message.transcriptionStatus !== "complete"
      && new Set(["pending", "transcribing"]).has(message.transcriptionStatus);
    const needsTranslation = new Set(["pending", "translating"]).has(message.translationStatus);
    const needsNotification = message.translationStatus === "complete"
      && new Set(["pending", "sending"]).has(message.notificationStatus);
    if (message.localPending || (!needsVoiceProcessing && !needsTranslation && !needsNotification)) continue;
    const lastNudge = state.translationNudges.get(message.id) || 0;
    if (now - lastNudge < 30000) continue;
    state.translationNudges.set(message.id, now);
    const operation = needsVoiceProcessing ? processVoiceNote(roomId, message.id) : requestTranslation(roomId, message.id);
    operation.catch(error => {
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

function revealMotionElement(element) {
  if (!element) return;
  window.clearTimeout(element.motionTimer);
  element.hidden = false;
  requestAnimationFrame(() => element.classList.add("visible"));
}

function concealMotionElement(element, duration = 220, afterHide) {
  if (!element || element.hidden) {
    afterHide?.();
    return;
  }
  window.clearTimeout(element.motionTimer);
  element.classList.remove("visible");
  element.motionTimer = window.setTimeout(() => {
    element.hidden = true;
    afterHide?.();
  }, duration);
}

function jumpToRepliedMessage(messageId) {
  const targetRow = [...elements.messageList.querySelectorAll(".message-row")]
    .find(row => row.dataset.messageId === messageId);
  const targetBubble = targetRow?.querySelector(".message-bubble");
  if (!targetBubble) {
    showToast("The original message is outside the loaded chat history.");
    return;
  }
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  targetBubble.classList.remove("reply-highlight");
  targetBubble.getBoundingClientRect();
  targetBubble.classList.add("reply-highlight");
  targetRow.scrollIntoView({ behavior: reducedMotion ? "auto" : "smooth", block: "center" });
  navigator.vibrate?.(8);
  window.setTimeout(() => targetBubble.classList.remove("reply-highlight"), reducedMotion ? 500 : 1600);
}

function dismissSplash() {
  if (!elements.splashScreen || state.splashDismissQueued) return;
  state.splashDismissQueued = true;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  const minimumDisplay = reducedMotion ? 0 : 1050;
  const delay = Math.max(0, minimumDisplay - (performance.now() - state.splashStartedAt));
  window.setTimeout(() => {
    elements.splashScreen.classList.add("leaving");
    elements.splashScreen.setAttribute("aria-hidden", "true");
    window.setTimeout(() => { elements.splashScreen.hidden = true; }, reducedMotion ? 20 : 500);
  }, delay);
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
  const nicknameKey = nicknameStorageKey(profile?.partnerUid);
  state.partnerNickname = nicknameKey ? localValue(nicknameKey) : "";
  elements.chatTitle.textContent = state.partnerNickname || "DIMS";
  elements.partnerNicknameSection.hidden = !profile?.roomId;
  elements.partnerNickname.value = state.partnerNickname;
  elements.disconnectButton.hidden = !profile?.roomId;
  elements.connectionGate.hidden = Boolean(profile?.roomId);
  elements.messageList.hidden = !profile?.roomId;
  elements.emptyChat.hidden = !profile?.roomId || state.messages.length > 0;
  updateComposer();
  updateSyncLabel();
  if (profile?.roomId !== state.subscribedRoomId) subscribeToRoom(profile?.roomId);
  subscribeToPresence(profile?.roomId, profile?.partnerUid);
}

function updateComposer() {
  const language = state.profile?.language;
  elements.messageInput.placeholder = state.profile?.roomId
    ? (language === "ko" ? "한국어 메시지" : "Message in English")
    : "Connect to start chatting";
  elements.messageInput.lang = language || "en";
  elements.messageInput.disabled = !state.profile?.roomId;
  elements.sendButton.disabled = !state.profile?.roomId || !elements.messageInput.value.trim();
  for (const button of [elements.attachmentButton, elements.emojiButton, elements.recordVoiceButton]) {
    button.disabled = !state.profile?.roomId || state.mediaUploadActive;
  }
  const hasText = Boolean(elements.messageInput.value.trim() || state.editingMessage);
  const composerStateChanged = hasText !== state.composerHasText;
  elements.composerForm.classList.toggle("has-text", hasText);
  elements.recordVoiceButton.setAttribute("aria-hidden", String(hasText));
  elements.recordVoiceButton.tabIndex = hasText ? -1 : 0;
  const previousHeight = elements.messageInput.getBoundingClientRect().height;
  state.composerResizeAnimation?.cancel();
  elements.messageInput.style.height = "auto";
  const nextHeight = Math.min(elements.messageInput.scrollHeight, 128);
  elements.messageInput.style.height = `${nextHeight}px`;
  const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reducedMotion && Math.abs(previousHeight - nextHeight) > 1) {
    state.composerResizeAnimation = elements.messageInput.animate([
      { height: `${previousHeight}px` },
      { height: `${nextHeight}px` }
    ], { duration: 190, easing: "cubic-bezier(0.4, 0, 0.2, 1)" });
  }
  if (composerStateChanged && !reducedMotion) {
    state.composerVoiceAnimation?.cancel();
    state.composerVoiceAnimation = elements.recordVoiceButton.animate(hasText ? [
      { opacity: 1, transform: "translateX(0) scale(1)" },
      { opacity: 0, transform: "translateX(10px) scale(.7)" }
    ] : [
      { opacity: 0, transform: "translateX(10px) scale(.7)" },
      { opacity: 1, transform: "translateX(0) scale(1)" }
    ], { duration: 220, easing: "cubic-bezier(0, 0, 0.2, 1)" });
  }
  state.composerHasText = hasText;
}

function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

function closeAttachmentSheet() {
  elements.attachmentBackdrop.classList.remove("visible");
  concealMotionElement(elements.attachmentSheet, 240);
  concealMotionElement(elements.attachmentBackdrop, 220);
}

function openAttachmentSheet() {
  if (!state.profile?.roomId || state.mediaUploadActive) return;
  closeEmojiKeyboard();
  revealMotionElement(elements.attachmentBackdrop);
  revealMotionElement(elements.attachmentSheet);
}

async function compressImage(file) {
  if (!file.type.match(/^image\/(jpeg|png|webp)$/) || file.size < 700000) return file;
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, 1600 / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext("2d").drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  const type = file.type === "image/png" ? "image/png" : "image/jpeg";
  const blob = await new Promise(resolve => canvas.toBlob(resolve, type, 0.84));
  return blob && blob.size < file.size ? new File([blob], file.name, { type }) : file;
}

async function sendMedia(file, kind, durationMs = 0) {
  if (!file || !state.user || !state.profile?.roomId || state.mediaUploadActive) return;
  if (file.size > 10 * 1024 * 1024) { showToast("Attachments must be 10 MB or smaller."); return; }
  state.mediaUploadActive = true;
  updateComposer();
  let outgoingId = "";
  let completed = false;
  try {
    const roomId = state.profile.roomId;
    const prepared = kind === "image" ? await compressImage(file) : file;
    outgoingId = crypto.randomUUID();
    state.outgoingMedia = {
      id: outgoingId,
      kind,
      fileName: prepared.name,
      size: prepared.size,
      progress: 0,
      status: "uploading",
      createdAt: new Date(),
      previewUrl: kind === "image" ? URL.createObjectURL(prepared) : ""
    };
    renderMessages("bottom");
    const token = await backendAuthToken();
    const blob = await uploadConversationMedia({
      file: prepared, roomId, uid: state.user.uid, kind, token,
      onProgress: event => updateOutgoingMediaProgress(outgoingId, event.percentage || 0)
    });
    const result = await createMediaMessage({
      roomId, kind, pathname: blob.pathname, fileName: prepared.name, durationMs,
      replyTo: state.replyTo
    });
    completed = true;
    if (state.outgoingMedia?.id === outgoingId) {
      state.outgoingMedia.progress = 100;
      state.outgoingMedia.status = "sent";
      renderMessages("bottom");
      window.setTimeout(() => clearOutgoingMedia(outgoingId), 650);
    }
    state.replyTo = null;
    renderReplyComposer();
    if (result.needsProcessing) {
      state.translationNudges.set(result.messageId, Date.now());
      processVoiceNote(roomId, result.messageId).catch(error => {
        state.translationNudges.delete(result.messageId);
        console.warn("Voice note processing failed", { messageId: result.messageId, code: error?.code });
      });
    } else {
      requestTranslation(roomId, result.messageId).catch(error => console.warn("Media notification failed", error?.code));
    }
  } catch (error) {
    console.error("Media send failed", error);
    if (state.outgoingMedia?.id === outgoingId) {
      state.outgoingMedia.status = "error";
      renderMessages("bottom");
      window.setTimeout(() => clearOutgoingMedia(outgoingId), 1800);
    }
    showToast(friendlyError(error, "Could not send that attachment."));
  } finally {
    state.mediaUploadActive = false;
    if (!completed && !outgoingId) clearOutgoingMedia();
    updateComposer();
    elements.messageInput.focus({ preventScroll: true });
  }
}

function updateOutgoingMediaProgress(id, percentage) {
  if (state.outgoingMedia?.id !== id) return;
  state.outgoingMedia.progress = Math.max(0, Math.min(100, Math.round(percentage)));
  const pending = elements.messageList.querySelector(`[data-pending-media-id="${id}"]`);
  pending?.style.setProperty("--send-progress", `${state.outgoingMedia.progress * 3.6}deg`);
  const label = pending?.querySelector(".pending-upload-label");
  if (label) label.textContent = `${state.outgoingMedia.progress}%`;
}

function clearOutgoingMedia(id = state.outgoingMedia?.id) {
  if (!state.outgoingMedia || state.outgoingMedia.id !== id) return;
  if (state.outgoingMedia.previewUrl) URL.revokeObjectURL(state.outgoingMedia.previewUrl);
  state.outgoingMedia = null;
  renderMessages("bottom");
}

function createPendingMediaRow(pending) {
  const row = document.createElement("article");
  row.className = "message-row own pending-media-row";
  row.dataset.pendingMediaId = pending.id;
  row.setAttribute("role", "status");
  row.setAttribute("aria-label", pending.status === "error" ? "Attachment failed to send" : pending.status === "sent" ? "Attachment sent" : `Sending attachment, ${pending.progress} percent`);
  row.style.setProperty("--send-progress", `${pending.progress * 3.6}deg`);
  const bubble = document.createElement("div");
  bubble.className = `message-bubble has-media pending-upload-bubble pending-${pending.kind}`;
  if (pending.kind === "image" && pending.previewUrl) {
    const preview = document.createElement("img");
    preview.className = "pending-media-preview";
    preview.src = pending.previewUrl;
    preview.alt = "Photo being sent";
    bubble.append(preview);
  } else {
    const card = document.createElement("div");
    card.className = "pending-media-card";
    const icon = document.createElement("span");
    icon.textContent = pending.kind === "voice" ? "🎙" : pending.kind === "audio" ? "♫" : "⌑";
    const copy = document.createElement("span");
    const name = document.createElement("strong");
    const size = document.createElement("small");
    name.textContent = pending.kind === "voice" ? "Voice note" : pending.fileName;
    size.textContent = formatBytes(pending.size);
    copy.append(name, size);
    card.append(icon, copy);
    bubble.append(card);
  }
  const overlay = document.createElement("div");
  overlay.className = `pending-upload-overlay ${pending.status}`;
  const progress = document.createElement("span");
  progress.className = "pending-upload-progress";
  const progressLabel = document.createElement("b");
  progressLabel.className = "pending-upload-label";
  progressLabel.textContent = pending.status === "sent" ? "✓" : pending.status === "error" ? "!" : `${pending.progress}%`;
  progress.append(progressLabel);
  overlay.append(progress);
  if (pending.kind === "image") bubble.append(overlay);
  else cardWithOverlay(bubble, overlay);
  const meta = document.createElement("div");
  meta.className = "message-meta pending-media-meta";
  const time = document.createElement("time");
  time.textContent = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(pending.createdAt);
  const status = document.createElement("span");
  status.className = "delivery-status";
  status.textContent = pending.status === "sent" ? "✓" : pending.status === "error" ? "!" : "◷";
  meta.append(time, status);
  bubble.append(meta);
  row.append(bubble);
  return row;
}

function cardWithOverlay(bubble, overlay) {
  overlay.classList.add("pending-card-progress");
  bubble.append(overlay);
}

async function loadMessageMedia(message, container) {
  if (state.mediaUrls.has(message.id)) return renderLoadedMedia(message, container, state.mediaUrls.get(message.id));
  let load = state.mediaLoads.get(message.id);
  if (!load) {
    load = fetchBackendMedia(state.profile.roomId, message.id).then(blob => {
      const url = URL.createObjectURL(blob);
      state.mediaUrls.set(message.id, url);
      return url;
    });
    state.mediaLoads.set(message.id, load);
  }
  try {
    const url = await load;
    if (container.isConnected) renderLoadedMedia(message, container, url);
  } catch {
    if (container.isConnected) {
      container.classList.remove("message-media-loading");
      container.classList.add("message-media-error");
      container.textContent = "Attachment unavailable";
    }
  } finally {
    if (state.mediaLoads.get(message.id) === load) state.mediaLoads.delete(message.id);
  }
}

function renderLoadedMedia(message, container, url) {
  container.replaceChildren();
  container.classList.remove("message-media-loading", "message-media-error");
  if (message.type === "image") {
    const image = document.createElement("img");
    image.src = url;
    image.alt = message.media?.fileName || "Shared photo";
    image.loading = "lazy";
    image.addEventListener("click", event => { event.stopPropagation(); window.open(url, "_blank", "noopener"); });
    container.append(image);
  } else if (message.type === "audio" || message.type === "voice") {
    container.classList.add("message-audio");
    const audio = document.createElement("audio");
    audio.src = url;
    audio.controls = true;
    audio.preload = "metadata";
    audio.dataset.messageId = message.id;
    const playButton = document.createElement("button");
    playButton.type = "button";
    playButton.className = "audio-play-button";
    playButton.setAttribute("aria-label", "Play audio");
    playButton.textContent = "▶";
    const track = document.createElement("span");
    track.className = "audio-track";
    track.innerHTML = "<i></i>";
    const time = document.createElement("small");
    time.className = "audio-time";
    const updateAudioTime = () => {
      const duration = audio.duration || (message.media?.durationMs || 0) / 1000;
      time.textContent = `${formatDuration(audio.currentTime)} / ${formatDuration(duration)}`;
    };
    updateAudioTime();
    audio.addEventListener("loadedmetadata", () => {
      const playback = state.audioPlayback.get(message.id);
      updateAudioTime();
      if (playback) {
        audio.currentTime = Math.min(playback.currentTime || 0, audio.duration || 0);
        if (playback.playing) audio.play().catch(() => {});
      }
    }, { once: true });
    const remember = () => {
      state.audioPlayback.set(message.id, { currentTime: audio.currentTime, playing: !audio.paused });
      container.style.setProperty("--audio-progress", `${audio.duration ? (audio.currentTime / audio.duration) * 100 : 0}%`);
      updateAudioTime();
      playButton.textContent = audio.paused ? "▶" : "Ⅱ";
      playButton.setAttribute("aria-label", audio.paused ? "Play audio" : "Pause audio");
    };
    audio.addEventListener("timeupdate", remember);
    audio.addEventListener("play", remember);
    audio.addEventListener("pause", remember);
    audio.addEventListener("ended", remember);
    audio.addEventListener("pointerdown", event => event.stopPropagation());
    playButton.addEventListener("click", event => {
      event.stopPropagation();
      if (audio.paused) audio.play().catch(() => showToast("Could not play this audio."));
      else audio.pause();
    });
    track.addEventListener("click", event => {
      event.stopPropagation();
      if (!audio.duration) return;
      const bounds = track.getBoundingClientRect();
      audio.currentTime = Math.max(0, Math.min(audio.duration, ((event.clientX - bounds.left) / bounds.width) * audio.duration));
    });
    container.append(audio, playButton, track, time);
  } else {
    const button = document.createElement("button");
    button.className = "media-file";
    button.type = "button";
    button.innerHTML = `<span class="media-file-icon">⌑</span><span><strong></strong><small></small></span>`;
    button.querySelector("strong").textContent = message.media?.fileName || "Attachment";
    button.querySelector("small").textContent = formatBytes(Number(message.media?.size) || 0);
    button.addEventListener("click", event => {
      event.stopPropagation();
      const link = document.createElement("a"); link.href = url; link.download = message.media?.fileName || "attachment"; link.click();
    });
    container.append(button);
  }
}

function formatDuration(seconds) {
  const safe = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(safe / 60)}:${String(safe % 60).padStart(2, "0")}`;
}

function updateSyncLabel() {
  if (!state.user || !state.profile) elements.syncLabel.textContent = "Connecting…";
  else if (!navigator.onLine) elements.syncLabel.textContent = "Offline · changes will sync";
  else if (!state.profile.roomId) elements.syncLabel.textContent = `Ready · ${SIDE_LABELS[state.profile.language] || "choose a language"}`;
  else if (state.messageConnection !== "live") elements.syncLabel.textContent = "Reconnecting…";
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
  if (state.editingMessage) {
    elements.replyComposerLabel.textContent = "Editing message";
    elements.replyComposerText.textContent = state.editingMessage.sourceText || "Message";
    revealMotionElement(elements.replyComposer);
    return;
  }
  if (!state.replyTo) {
    concealMotionElement(elements.replyComposer, 190, () => { elements.replyComposerText.textContent = ""; });
    return;
  }
  elements.replyComposerLabel.textContent = state.replyTo.senderUid === state.user?.uid ? "You" : "Reply";
  elements.replyComposerText.textContent = replyTextForLanguage(state.replyTo, state.profile?.language) || "Message";
  revealMotionElement(elements.replyComposer);
}

function cancelEditing() {
  if (!state.editingMessage) return;
  const previousDraft = state.composerBeforeEdit;
  state.editingMessage = null;
  state.composerBeforeEdit = "";
  elements.messageInput.value = previousDraft;
  persistDraft();
  renderReplyComposer();
  updateComposer();
}

function setReplyTarget(message) {
  cancelEditing();
  state.replyTo = replySnapshot(message);
  renderReplyComposer();
  elements.messageInput.focus();
}

function closeMessageActions() {
  concealMotionElement(elements.messageActionsBackdrop, 220);
  concealMotionElement(elements.messageActions, 240, () => { state.actionMessage = null; });
}

function openMessageActions(message) {
  window.getSelection()?.removeAllRanges();
  state.actionMessage = message;
  const own = message.senderUid === state.user?.uid;
  elements.messageActionEdit.hidden = !own || Boolean(message.media);
  elements.messageActionDelete.hidden = !own;
  for (const button of elements.messageActions.querySelectorAll("[data-reaction]")) {
    button.setAttribute("aria-pressed", String(message.reactions?.[state.user?.uid] === button.dataset.reaction));
  }
  revealMotionElement(elements.messageActionsBackdrop);
  revealMotionElement(elements.messageActions);
}

function beginEdit(message) {
  if (message.senderUid !== state.user?.uid || !state.profile?.roomId) return;
  if (!state.editingMessage) state.composerBeforeEdit = elements.messageInput.value;
  state.editingMessage = message;
  state.replyTo = null;
  elements.messageInput.value = message.sourceText || "";
  renderReplyComposer();
  updateComposer();
  elements.messageInput.focus();
  elements.messageInput.setSelectionRange(elements.messageInput.value.length, elements.messageInput.value.length);
  const revealComposer = () => elements.composerForm.scrollIntoView({ block: "nearest" });
  const viewport = window.visualViewport;
  viewport?.addEventListener("resize", revealComposer, { once: true });
  requestAnimationFrame(revealComposer);
  window.setTimeout(() => {
    viewport?.removeEventListener("resize", revealComposer);
    revealComposer();
  }, 300);
}

async function handleReaction(message, emoji) {
  if (!state.profile?.roomId) return;
  const selectedEmoji = message.reactions?.[state.user?.uid] === emoji ? "" : emoji;
  try {
    await reactToMessage(state.profile.roomId, message.id, selectedEmoji);
  } catch (error) {
    console.error("Message reaction failed", error?.code);
    showToast(friendlyError(error, "Could not add the reaction."));
  }
}

function latestReadableMessage() {
  return [...state.messages].reverse().find(message =>
    message.senderUid !== state.user?.uid && message.translationStatus === "complete"
  );
}

function displayableMessages(messages = state.messages) {
  return messages.filter(message => {
    if (message.senderUid === state.user?.uid) return true;
    return !new Set(["pending", "translating"]).has(message.translationStatus);
  });
}

function isNearChatBottom() {
  return elements.chat.scrollHeight - elements.chat.scrollTop - elements.chat.clientHeight < 72;
}

function updateJumpButton() {
  const show = Boolean(state.profile?.roomId) && !isNearChatBottom();
  elements.jumpToLatestButton.hidden = !show;
  elements.jumpToLatestLabel.textContent = state.unreadCount > 0 ? `${state.unreadCount} new` : "Latest";
}

function clearUnreadMarker() {
  state.unreadStartMessageId = null;
  state.unreadCount = 0;
  elements.messageList.querySelector(".unread-divider")?.remove();
  updateJumpButton();
}

function initializeUnread(messages) {
  const key = roomStorageKey("last-seen");
  const lastSeenId = key ? localValue(key) : "";
  const candidates = unreadMessagesAfter(messages, lastSeenId, state.user?.uid);
  state.unreadStartMessageId = candidates[0]?.id || null;
  state.unreadCount = candidates.length;
}

function markLatestIncomingRead() {
  if (document.visibilityState !== "visible" || !state.profile?.roomId || !state.user || !isNearChatBottom()) return;
  const message = latestReadableMessage();
  if (!message || message.id === state.lastMarkedReadMessageId) return;
  state.lastMarkedReadMessageId = message.id;
  const seenKey = roomStorageKey("last-seen");
  if (seenKey) setLocalValue(seenKey, message.id);
  clearUnreadMarker();
  markRoomRead(state.profile.roomId, state.user.uid, message.id).catch(error => {
    state.lastMarkedReadMessageId = null;
    console.warn("Read receipt update failed", error?.code);
  });
}

function sendTypingState(isTyping) {
  if (!state.profile?.roomId || !state.user) return;
  if (isTyping && Date.now() - state.typingLastSentAt < 1500) return;
  state.typingLastSentAt = isTyping ? Date.now() : 0;
  setTyping(state.profile.roomId, state.user.uid, isTyping).catch(error => {
    console.warn("Typing state update failed", error?.code);
  });
}

function handleTypingInput() {
  updateComposer();
  persistDraft();
  window.clearTimeout(state.typingTimer);
  if (!elements.messageInput.value.trim()) { sendTypingState(false); return; }
  sendTypingState(true);
  state.typingTimer = window.setTimeout(() => sendTypingState(false), 2500);
}

async function handleDelete(message) {
  if (message.senderUid !== state.user?.uid || !state.profile?.roomId) return;
  if (!window.confirm("Delete this message for everyone?")) return;
  try {
    await (message.media ? deleteMediaMessage(state.profile.roomId, message.id) : removeMessage(state.profile.roomId, message.id));
    const mediaUrl = state.mediaUrls.get(message.id);
    if (mediaUrl) URL.revokeObjectURL(mediaUrl);
    state.mediaUrls.delete(message.id);
    if (state.replyTo?.id === message.id) state.replyTo = null;
    if (state.editingMessage?.id === message.id) cancelEditing();
    renderReplyComposer();
    showToast("Message deleted.");
  } catch (error) {
    console.error("Message deletion failed", error?.code);
    showToast(friendlyError(error, "Could not delete the message."));
  }
}

function attachGestures(row, bubble, message) {
  const holdMoveTolerance = 14;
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
    holdTimer = window.setTimeout(() => {
      holdTriggered = true;
      navigator.vibrate?.(14);
      openMessageActions(message);
    }, 480);
  });
  bubble.addEventListener("pointermove", event => {
    if (event.pointerId !== pointerId) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (Math.hypot(dx, dy) >= holdMoveTolerance) clearHold();
    if (!horizontal && Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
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
  bubble.addEventListener("contextmenu", event => { event.preventDefault(); openMessageActions(message); });
}

function createMessageRow(message) {
  const own = message.senderUid === state.user?.uid;
  const status = message.translationStatus || "pending";
  const retrying = state.retryingMessages.has(message.id)
    || (status === "translating" && Number(message.retryCount || 0) > 0);
  const row = document.createElement("article");
  row.className = `message-row ${own ? "own" : "incoming"}`;
  if (!state.seenMessageIds.has(message.id)) row.classList.add("message-enter");
  state.seenMessageIds.add(message.id);
  row.dataset.messageId = message.id;
  const indicator = document.createElement("span");
  indicator.className = "reply-swipe-indicator";
  indicator.textContent = "↩";
  indicator.setAttribute("aria-hidden", "true");
  const bubble = document.createElement("div");
  bubble.className = `message-bubble ${status}`;
  bubble.tabIndex = 0;
  bubble.setAttribute("aria-label", `${own ? "Swipe left" : "Swipe right"} or press Enter to reply. Hold for message options.`);

  if (message.replyTo) {
    const quote = document.createElement("button");
    quote.type = "button";
    quote.className = "message-reply-quote";
    quote.setAttribute("aria-label", "Jump to replied message");
    const label = document.createElement("strong");
    label.textContent = message.replyTo.senderUid === state.user?.uid ? "You" : "Reply";
    const text = document.createElement("span");
    text.textContent = replyTextForLanguage(message.replyTo, state.profile?.language) || "Message";
    quote.append(label, text);
    quote.addEventListener("click", event => {
      event.stopPropagation();
      jumpToRepliedMessage(message.replyTo.id);
    });
    bubble.append(quote);
  }

  if (message.media) {
    bubble.classList.add("has-media", `media-${message.type}`);
    const media = document.createElement("div");
    media.className = "message-media message-media-loading";
    media.textContent = message.type === "voice" ? "Loading voice note…" : "Loading attachment…";
    bubble.append(media);
    loadMessageMedia(message, media);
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
  if (message.type === "voice" && visible) {
    const label = document.createElement("small");
    label.className = "voice-transcript-label";
    label.textContent = message.senderLanguage === state.profile?.language ? "Transcript" : "Translated transcript";
    bubble.append(label);
  }
  if (!message.media || message.type === "voice") bubble.append(body);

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
      try {
        if (message.type === "voice" && message.transcriptionStatus !== "complete") await processVoiceNote(state.profile.roomId, message.id);
        else await retryTranslation(state.profile.roomId, message.id);
      }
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
  if (message.editedAt) {
    const edited = document.createElement("span");
    edited.className = "edited-label";
    edited.textContent = "Edited";
    meta.append(edited);
  }
  if (own) {
    const mark = document.createElement("span");
    mark.className = `delivery-status ${status}`;
    const read = status === "complete" && isMessageRead(state.messages, message.id, state.partnerReadMessageId);
    if (read) mark.classList.add("read");
    mark.textContent = message.localPending ? "○" : status === "complete" ? "✓✓" : status === "error" ? "!" : "✓";
    meta.append(mark);
  }
  bubble.append(meta);
  const reactionCounts = Object.values(message.reactions || {}).reduce((counts, emoji) => {
    counts[emoji] = (counts[emoji] || 0) + 1;
    return counts;
  }, {});
  if (Object.keys(reactionCounts).length) {
    const reactions = document.createElement("div");
    reactions.className = "message-reactions";
    for (const [emoji, count] of Object.entries(reactionCounts)) {
      const reaction = document.createElement("span");
      reaction.className = "message-reaction";
      reaction.textContent = `${emoji}${count > 1 ? ` ${count}` : ""}`;
      reactions.append(reaction);
    }
    bubble.append(reactions);
  }
  row.append(indicator, bubble);
  attachGestures(row, bubble, message);
  return row;
}

function renderMessages(scrollMode = "preserve") {
  for (const audio of elements.messageList.querySelectorAll("audio[data-message-id]")) {
    state.audioPlayback.set(audio.dataset.messageId, { currentTime: audio.currentTime, playing: !audio.paused });
  }
  elements.messageList.replaceChildren();
  const visibleMessages = displayableMessages();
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
    if (message.id === state.unreadStartMessageId) {
      const unread = document.createElement("div");
      unread.className = "unread-divider";
      unread.innerHTML = "<span>New messages</span>";
      elements.messageList.append(unread);
    }
    elements.messageList.append(createMessageRow(message));
  }
  if (state.outgoingMedia) elements.messageList.append(createPendingMediaRow(state.outgoingMedia));
  if (state.partnerTyping) {
    const typing = document.createElement("div");
    typing.className = "typing-bubble";
    typing.setAttribute("role", "status");
    typing.setAttribute("aria-label", "The other person is typing");
    typing.innerHTML = "<span></span><span></span><span></span>";
    elements.messageList.append(typing);
  }
  elements.emptyChat.hidden = !state.profile?.roomId || visibleMessages.length > 0 || Boolean(state.outgoingMedia);
  renderReplyComposer();
  requestAnimationFrame(() => {
    if (scrollMode === "bottom") elements.chat.scrollTop = elements.chat.scrollHeight;
    if (scrollMode === "unread") elements.messageList.querySelector(".unread-divider")?.scrollIntoView({ block: "start" });
    updateJumpButton();
    if (scrollMode === "bottom") markLatestIncomingRead();
  });
}

function subscribeToRoom(roomId) {
  if (state.subscribedRoomId) persistDraft(state.subscribedRoomId);
  for (const url of state.mediaUrls.values()) URL.revokeObjectURL(url);
  state.mediaUrls.clear();
  state.mediaLoads.clear();
  state.audioPlayback.clear();
  state.unsubscribeMessages?.();
  state.unsubscribeMessages = null;
  window.clearTimeout(state.messageRecoveryTimer);
  state.messageRecoveryTimer = null;
  state.messageListenerGeneration += 1;
  state.messageRecoveryAttempts = 0;
  state.messageConnection = roomId ? "connecting" : "idle";
  state.messageListenerStartedAt = 0;
  state.messageLastServerSnapshotAt = 0;
  state.subscribedRoomId = roomId || null;
  state.messages = [];
  state.editingMessage = null;
  state.composerBeforeEdit = "";
  state.lastMarkedReadMessageId = null;
  state.messagesInitialized = false;
  state.seenMessageIds.clear();
  state.unreadStartMessageId = null;
  state.unreadCount = 0;
  state.translationNudges.clear();
  loadDraft(roomId);
  renderMessages();
  if (!roomId) return;
  startRoomMessageListener(roomId);
}

function clearMessageRecoveryTimer() {
  window.clearTimeout(state.messageRecoveryTimer);
  state.messageRecoveryTimer = null;
}

function scheduleMessageListenerRecovery(delay = state.messageRecoveryAttempts ? 30000 : 12000) {
  if (state.messageRecoveryTimer || !state.profile?.roomId || !navigator.onLine || document.visibilityState !== "visible") return;
  state.messageRecoveryTimer = window.setTimeout(() => {
    state.messageRecoveryTimer = null;
    if (!state.profile?.roomId || !navigator.onLine || document.visibilityState !== "visible" || state.messageConnection === "live") return;
    if (state.messageRecoveryAttempts >= 2) return;
    state.messageRecoveryAttempts += 1;
    state.messageConnection = "reconnecting";
    updateSyncLabel();
    startRoomMessageListener(state.profile.roomId);
  }, delay);
}

function recoverMessageListenerWhenStale() {
  const age = Date.now() - state.messageListenerStartedAt;
  if (state.messageConnection !== "live" && age >= 12000) scheduleMessageListenerRecovery(0);
}

function startRoomMessageListener(roomId) {
  state.unsubscribeMessages?.();
  state.unsubscribeMessages = null;
  const generation = ++state.messageListenerGeneration;
  state.messageConnection = "reconnecting";
  state.messageListenerStartedAt = Date.now();
  updateSyncLabel();
  state.unsubscribeMessages = watchMessages(roomId, (messages, metadata = {}) => {
    if (generation !== state.messageListenerGeneration || roomId !== state.profile?.roomId) return;
    const fromCache = Boolean(metadata.fromCache);
    state.messageConnection = fromCache ? "reconnecting" : "live";
    if (fromCache) scheduleMessageListenerRecovery();
    else {
      state.messageLastServerSnapshotAt = Date.now();
      state.messageRecoveryAttempts = 0;
      clearMessageRecoveryTimer();
    }
    if (!state.messagesInitialized) messages.forEach(message => state.seenMessageIds.add(message.id));
    const wasNearBottom = !state.messagesInitialized || isNearChatBottom();
    const previousIncoming = new Set(state.messages.filter(message =>
      message.senderUid !== state.user?.uid && message.translationStatus === "complete"
    ).map(message => message.id));
    state.messages = messages;
    state.lastSnapshotAt = Date.now();
    if (!state.messagesInitialized) initializeUnread(messages);
    else if (!wasNearBottom && !state.unreadStartMessageId) {
      const newIncoming = messages.filter(message =>
        !previousIncoming.has(message.id) && message.senderUid !== state.user?.uid && message.translationStatus === "complete"
      );
      state.unreadStartMessageId = newIncoming[0]?.id || null;
      state.unreadCount = newIncoming.length;
    } else if (!wasNearBottom && state.unreadStartMessageId) {
      const start = messages.findIndex(message => message.id === state.unreadStartMessageId);
      state.unreadCount = messages.slice(Math.max(0, start)).filter(message =>
        message.senderUid !== state.user?.uid && message.translationStatus === "complete"
      ).length;
    }
    const firstRender = !state.messagesInitialized;
    state.messagesInitialized = true;
    renderMessages(firstRender && state.unreadStartMessageId ? "unread" : wasNearBottom ? "bottom" : "preserve");
    if (wasNearBottom && !state.unreadStartMessageId) markLatestIncomingRead();
    updateSyncLabel();
    if (!fromCache) nudgeTranslations(messages);
  }, error => {
    console.error("Message sync failed", error?.code);
    if (generation !== state.messageListenerGeneration) return;
    state.messageConnection = "reconnecting";
    updateSyncLabel();
    if (new Set(["permission-denied", "unauthenticated"]).has(error?.code)) {
      elements.syncLabel.textContent = "Sync unavailable";
      showToast("Could not sync messages. Check your connection.");
      return;
    }
    scheduleMessageListenerRecovery(5000);
  });
}

function subscribeToPresence(roomId, partnerUid) {
  const key = roomId && partnerUid ? `${roomId}:${partnerUid}` : null;
  if (key === state.subscribedPresenceKey) return;
  state.unsubscribePartnerRead?.();
  state.unsubscribePartnerTyping?.();
  window.clearTimeout(state.partnerTypingTimer);
  state.unsubscribePartnerRead = null;
  state.unsubscribePartnerTyping = null;
  state.subscribedPresenceKey = key;
  state.partnerReadMessageId = null;
  state.partnerReadAt = null;
  state.partnerTyping = false;
  renderMessages();
  if (!key) return;
  state.unsubscribePartnerRead = watchPartnerRead(roomId, partnerUid, receipt => {
    state.partnerReadMessageId = receipt?.lastReadMessageId || null;
    state.partnerReadAt = receipt?.readAt || null;
    renderMessages();
  }, error => console.warn("Read receipt sync failed", error?.code));
  state.unsubscribePartnerTyping = watchPartnerTyping(roomId, partnerUid, typing => {
    window.clearTimeout(state.partnerTypingTimer);
    const age = Date.now() - (typing?.updatedAt?.toMillis?.() || 0);
    state.partnerTyping = Boolean(typing?.isTyping) && age < 6000;
    renderMessages();
    if (state.partnerTyping) {
      state.partnerTypingTimer = window.setTimeout(() => {
        state.partnerTyping = false;
        renderMessages();
      }, Math.max(250, 6000 - age));
    }
  }, error => console.warn("Typing state sync failed", error?.code));
}

async function copyDimsId() {
  if (!state.profile?.publicId) return;
  try { await navigator.clipboard.writeText(state.profile.publicId); showToast("DIMS ID copied."); }
  catch { showToast(`Your DIMS ID is ${state.profile.publicId}`); }
}

async function copyMessage(message) {
  const text = messageTextForLanguage(message, state.profile?.language) || message.sourceText || "";
  if (!text) return;
  try {
    await navigator.clipboard.writeText(text);
    showToast("Message copied.");
  } catch {
    showToast("Could not copy the message.");
  }
}

function detailRow(label, value) {
  const row = document.createElement("dl");
  row.className = "message-detail-row";
  const term = document.createElement("dt");
  const detail = document.createElement("dd");
  term.textContent = label;
  detail.textContent = value;
  row.append(term, detail);
  return row;
}

function messageStatusLabel(message) {
  if (message.senderUid !== state.user?.uid) return "Received";
  if (message.localPending) return "Sending";
  if (message.translationStatus === "error") return "Failed";
  if (isMessageRead(state.messages, message.id, state.partnerReadMessageId)) return "Read";
  if (message.translationStatus === "complete") return "Delivered";
  return "Sent · translating";
}

function openMessageDetails(message) {
  const own = message.senderUid === state.user?.uid;
  const sentAt = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium", timeStyle: "medium"
  }).format(messageDate(message));
  const originalLanguage = SIDE_LABELS[message.senderLanguage] || message.senderLanguage;
  const translatedLanguage = SIDE_LABELS[message.targetLanguage] || message.targetLanguage;
  elements.messageDetailsContent.replaceChildren(
    detailRow("Sender", own ? "You" : state.partnerNickname || "Your partner"),
    detailRow("Status", messageStatusLabel(message)),
    detailRow("Sent", sentAt),
    detailRow(`Original · ${originalLanguage}`, message.sourceText || "—"),
    detailRow(`Translation · ${translatedLanguage}`, message.translatedText || "Not available yet")
  );
  if (message.editedAt?.toDate?.()) {
    elements.messageDetailsContent.append(detailRow("Edited", new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium", timeStyle: "medium"
    }).format(message.editedAt.toDate())));
  }
  if (own && message.id === state.partnerReadMessageId && state.partnerReadAt?.toDate?.()) {
    elements.messageDetailsContent.append(detailRow("Read", new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium", timeStyle: "medium"
    }).format(state.partnerReadAt.toDate())));
  }
  revealMotionElement(elements.messageDetailsBackdrop);
  revealMotionElement(elements.messageDetailsSheet);
}

function closeMessageDetails() {
  concealMotionElement(elements.messageDetailsBackdrop, 240);
  concealMotionElement(elements.messageDetailsSheet, 280);
}

function openSettings() {
  applyProfile();
  revealMotionElement(elements.settingsBackdrop);
  revealMotionElement(elements.settingsSheet);
  document.body.classList.add("sheet-open");
}

function closeSettings() {
  concealMotionElement(elements.settingsBackdrop, 240);
  concealMotionElement(elements.settingsSheet, 280);
  document.body.classList.remove("sheet-open");
}

function discardVoiceDraft() {
  if (state.voiceDraft?.url) URL.revokeObjectURL(state.voiceDraft.url);
  state.voiceDraft = null;
  elements.voicePreviewAudio.removeAttribute("src");
  elements.voicePreview.hidden = true;
}

function stopRecording(discard = false, send = false) {
  if (!state.mediaRecorder || state.mediaRecorder.state === "inactive") return;
  state.mediaRecorder.datasetDiscard = String(discard);
  state.mediaRecorder.datasetSend = String(send);
  state.mediaRecorder.stop();
}

function voiceContentType(value) {
  const type = String(value || "").split(";")[0].toLowerCase();
  if (type === "video/webm" || type === "application/webm") return "audio/webm";
  if (type === "video/mp4") return "audio/mp4";
  return type.startsWith("audio/") ? type : "audio/webm";
}

async function startVoiceRecording() {
  if (!state.profile?.roomId || !navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
    showToast("Voice recording is not supported on this device.");
    return;
  }
  discardVoiceDraft();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
    const supported = ["audio/webm;codecs=opus", "audio/mp4", "audio/webm"].find(type => MediaRecorder.isTypeSupported(type));
    const recorder = new MediaRecorder(stream, supported ? { mimeType: supported } : undefined);
    state.mediaStream = stream;
    state.mediaRecorder = recorder;
    state.recordingChunks = [];
    state.recordingStartedAt = Date.now();
    recorder.addEventListener("dataavailable", event => { if (event.data.size) state.recordingChunks.push(event.data); });
    recorder.addEventListener("stop", () => {
      window.clearInterval(state.recordingTimer);
      state.mediaStream?.getTracks().forEach(track => track.stop());
      elements.voiceRecorder.hidden = true;
      const discard = recorder.datasetDiscard === "true";
      const send = recorder.datasetSend === "true";
      const durationMs = Math.min(120000, Date.now() - state.recordingStartedAt);
      if (!discard && state.recordingChunks.length) {
        const type = voiceContentType(recorder.mimeType || state.recordingChunks[0].type);
        const extension = type.includes("mp4") ? "m4a" : type.includes("ogg") ? "ogg" : "webm";
        const blob = new Blob(state.recordingChunks, { type });
        const file = new File([blob], `voice-note-${Date.now()}.${extension}`, { type });
        if (send) {
          sendMedia(file, "voice", durationMs);
        } else {
          const url = URL.createObjectURL(blob);
          state.voiceDraft = { file, durationMs, url };
          elements.voicePreviewAudio.src = url;
          elements.voicePreview.hidden = false;
        }
      }
      state.mediaRecorder = null;
      state.mediaStream = null;
    });
    recorder.start(250);
    closeEmojiKeyboard();
    elements.voiceRecorder.hidden = false;
    elements.recordingTime.textContent = "0:00";
    state.recordingTimer = window.setInterval(() => {
      const seconds = Math.floor((Date.now() - state.recordingStartedAt) / 1000);
      elements.recordingTime.textContent = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
      if (seconds >= 120) stopRecording(false);
    }, 250);
  } catch (error) {
    console.warn("Microphone unavailable", error?.name);
    showToast(error?.name === "NotAllowedError" ? "Allow microphone access to record a voice note." : "Could not start voice recording.");
  }
}

function insertEmoji(emoji) {
  const input = elements.messageInput;
  const start = input.selectionStart ?? input.value.length;
  const end = input.selectionEnd ?? start;
  input.setRangeText(emoji, start, end, "end");
  handleTypingInput();
  const recent = [emoji, ...recentEmojis().filter(item => item !== emoji)].slice(0, 28);
  setLocalValue("dims:recent-emojis", JSON.stringify(recent));
  EMOJI_CATEGORIES.recent.emojis = recent;
  if (state.emojiCategory === "recent") renderEmojiGrid();
}

function recentEmojis() {
  try { return JSON.parse(localValue("dims:recent-emojis") || "[]").filter(Boolean).slice(0, 28); }
  catch { return []; }
}

function emojiSearchResults(query) {
  const normalized = query.trim().toLowerCase();
  if (!normalized) return EMOJI_CATEGORIES[state.emojiCategory]?.emojis || [];
  const results = [];
  for (const [key, items] of Object.entries(EMOJI_CATEGORIES)) {
    if (key.includes(normalized) || items.label.toLowerCase().includes(normalized) || items.emojis.some(emoji => emoji.toLowerCase().includes(normalized))) results.push(...items.emojis);
  }
  for (const [keyword, emojis] of Object.entries(EMOJI_SEARCH)) {
    if (keyword.includes(normalized) || normalized.includes(keyword)) results.push(...emojis);
  }
  return [...new Set(results)];
}

function renderEmojiGrid() {
  const emojis = emojiSearchResults(elements.emojiSearch.value);
  elements.emojiGrid.classList.toggle("korean-expressions", state.emojiCategory === "korean");
  elements.emojiGrid.replaceChildren();
  if (!emojis.length) {
    const empty = document.createElement("p");
    empty.className = "emoji-empty";
    empty.textContent = "No emojis found";
    elements.emojiGrid.append(empty);
    return;
  }
  const fragment = document.createDocumentFragment();
  for (const emoji of emojis) {
    const button = document.createElement("button");
    button.type = "button";
    if (state.emojiCategory === "korean") button.className = "korean-expression";
    button.textContent = emoji;
    button.setAttribute("role", "option");
    button.setAttribute("aria-label", `Insert ${emoji}`);
    button.addEventListener("click", () => insertEmoji(emoji));
    fragment.append(button);
  }
  elements.emojiGrid.append(fragment);
}

function selectEmojiCategory(key) {
  state.emojiCategory = key;
  elements.emojiSearch.value = "";
  for (const button of elements.emojiCategoryTabs.querySelectorAll("button")) {
    button.classList.toggle("active", button.dataset.category === key);
    button.setAttribute("aria-pressed", String(button.dataset.category === key));
  }
  renderEmojiGrid();
  elements.emojiGrid.scrollTop = 0;
}

function openEmojiKeyboard() {
  if (!state.profile?.roomId) return;
  closeAttachmentSheet();
  elements.messageInput.blur();
  revealMotionElement(elements.emojiPicker);
  elements.emojiButton.setAttribute("aria-pressed", "true");
  document.body.classList.add("emoji-open");
  EMOJI_CATEGORIES.recent.emojis = recentEmojis();
  if (state.emojiCategory === "recent" && !EMOJI_CATEGORIES.recent.emojis.length) state.emojiCategory = "smileys";
  selectEmojiCategory(state.emojiCategory);
  requestAnimationFrame(() => { elements.chat.scrollTop = elements.chat.scrollHeight; });
}

function closeEmojiKeyboard() {
  concealMotionElement(elements.emojiPicker, 260);
  elements.emojiButton.setAttribute("aria-pressed", "false");
  document.body.classList.remove("emoji-open");
}

EMOJI_CATEGORIES.recent.emojis = recentEmojis();
for (const [key, category] of Object.entries(EMOJI_CATEGORIES)) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.category = key;
  button.textContent = category.icon;
  button.setAttribute("aria-label", category.label);
  button.setAttribute("aria-pressed", "false");
  button.addEventListener("click", () => selectEmojiCategory(key));
  elements.emojiCategoryTabs.append(button);
}
renderEmojiGrid();
elements.emojiSearch.addEventListener("input", renderEmojiGrid);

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
  if (state.editingMessage) {
    const message = state.editingMessage;
    if (sourceText === message.sourceText) {
      cancelEditing();
      elements.messageInput.focus({ preventScroll: true });
      showToast("No changes made.");
      return;
    }
    window.clearTimeout(state.typingTimer);
    sendTypingState(false);
    elements.sendButton.disabled = true;
    elements.messageInput.focus({ preventScroll: true });
    try {
      await editMessage(state.profile.roomId, message.id, sourceText);
      cancelEditing();
      showToast("Message edited.");
    } catch (error) {
      console.error("Message edit failed", error?.code);
      showToast(friendlyError(error, "Could not edit the message."));
    } finally {
      updateComposer();
    }
    return;
  }
  const replyTo = state.replyTo;
  elements.messageInput.value = "";
  persistDraft();
  window.clearTimeout(state.typingTimer);
  sendTypingState(false);
  state.replyTo = null;
  renderReplyComposer();
  updateComposer();
  if (elements.emojiPicker.hidden) elements.messageInput.focus({ preventScroll: true });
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
    persistDraft();
    updateComposer();
    showToast(navigator.onLine ? friendlyError(error, "Could not send the message.") : "Message kept in the composer until you're online.");
  }
});

elements.saveSettingsButton.addEventListener("click", async () => {
  const language = selected(elements.settingsLanguages);
  if (!language) { showToast("Choose English or Korean."); return; }
  elements.saveSettingsButton.disabled = true;
  savePartnerNickname();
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

function handleForegroundNotification(data) {
  if (document.visibilityState === "visible") showToast(data.body || "New message");
}

function notificationErrorMessage(error) {
  const message = String(error?.message || "");
  if (/token-subscribe-failed|authentication credential|FCM Registration API/i.test(message)) {
    return "Push setup needs attention. Enable the FCM Registration API for this Firebase project, then tap Repair notifications.";
  }
  return friendlyError(error, "Could not register this device for notifications.");
}

function renderNotificationState({ error } = {}) {
  const button = elements.enableNotificationsButton;
  if (!button) return;
  if (!("Notification" in window) || button.hidden) return;
  if (Notification.permission === "denied") {
    state.notificationsReady = false;
    button.textContent = "Notifications blocked";
    button.disabled = true;
    elements.notificationMessage.textContent = "Allow notifications for this site in your browser settings, then reopen DIMS.";
    return;
  }
  if (state.notificationsReady) {
    button.textContent = "Notifications enabled";
    button.disabled = false;
    elements.notificationMessage.textContent = "Notifications are enabled on this device.";
    return;
  }
  button.textContent = error ? "Repair notifications" : "Enable notifications";
  button.disabled = false;
  elements.notificationMessage.textContent = error ? notificationErrorMessage(error) : "Enable notifications so new messages reach you when DIMS is closed.";
}

async function syncNotifications({ requestPermission = false } = {}) {
  if (state.notificationSyncing) return;
  if (!await notificationCapability()) {
    elements.enableNotificationsButton.hidden = true;
    return;
  }
  elements.enableNotificationsButton.hidden = false;
  if (!requestPermission && Notification.permission !== "granted") {
    renderNotificationState();
    return;
  }
  state.notificationSyncing = true;
  elements.enableNotificationsButton.disabled = true;
  try {
    const result = requestPermission
      ? await enableNotifications(handleForegroundNotification)
      : await restoreNotifications(handleForegroundNotification);
    state.notificationsReady = result.ready;
    renderNotificationState();
  } catch (error) {
    state.notificationsReady = false;
    console.warn("Push registration failed", error?.message);
    renderNotificationState({ error });
  } finally {
    state.notificationSyncing = false;
    if (!state.notificationsReady && Notification.permission !== "denied") elements.enableNotificationsButton.disabled = false;
  }
}

elements.enableNotificationsButton.addEventListener("click", () => syncNotifications({ requestPermission: true }));

elements.settingsButton.addEventListener("click", openSettings);
elements.closeSettingsButton.addEventListener("click", closeSettings);
elements.settingsBackdrop.addEventListener("click", closeSettings);
elements.copyDimsIdButton.addEventListener("click", copyDimsId);
elements.settingsCopyIdButton.addEventListener("click", copyDimsId);
elements.cancelReplyButton.addEventListener("click", () => {
  if (state.editingMessage) cancelEditing();
  else { state.replyTo = null; renderReplyComposer(); }
  elements.messageInput.focus({ preventScroll: true });
});
elements.messageInput.addEventListener("input", handleTypingInput);
elements.messageInput.addEventListener("focus", closeEmojiKeyboard);
elements.messageInput.addEventListener("blur", () => sendTypingState(false));
elements.sendButton.addEventListener("pointerdown", event => event.preventDefault());
elements.attachmentButton.addEventListener("click", openAttachmentSheet);
elements.attachmentBackdrop.addEventListener("click", closeAttachmentSheet);
elements.closeAttachmentSheet.addEventListener("click", closeAttachmentSheet);
elements.emojiButton.addEventListener("click", () => {
  if (elements.emojiPicker.hidden) openEmojiKeyboard();
  else {
    closeEmojiKeyboard();
    elements.messageInput.focus({ preventScroll: true });
  }
});
elements.recordVoiceButton.addEventListener("click", startVoiceRecording);
elements.cancelRecordingButton.addEventListener("click", () => stopRecording(true));
elements.stopRecordingButton.addEventListener("click", () => stopRecording(false));
elements.sendRecordingButton.addEventListener("click", () => stopRecording(false, true));
elements.discardVoiceButton.addEventListener("click", discardVoiceDraft);
elements.sendVoiceButton.addEventListener("click", async () => {
  const draft = state.voiceDraft;
  if (!draft) return;
  discardVoiceDraft();
  await sendMedia(draft.file, "voice", draft.durationMs);
});
const attachmentInputs = {
  gallery: [elements.galleryInput, "image"], camera: [elements.cameraInput, "image"],
  audio: [elements.audioInput, "audio"], file: [elements.fileInput, "file"]
};
for (const button of elements.attachmentSheet.querySelectorAll("[data-attachment]")) {
  button.addEventListener("click", () => {
    const [input] = attachmentInputs[button.dataset.attachment];
    closeAttachmentSheet();
    input.click();
  });
}
for (const [input, kind] of Object.values(attachmentInputs)) {
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    input.value = "";
    if (file) sendMedia(file, kind);
  });
}
elements.partnerDimsId.addEventListener("input", () => {
  const compact = elements.partnerDimsId.value.toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^DIMS/, "").slice(0, 6);
  elements.partnerDimsId.value = compact ? `DIMS-${compact}` : "";
});

elements.messageActionsBackdrop.addEventListener("click", closeMessageActions);
elements.closeMessageActions.addEventListener("click", closeMessageActions);
elements.messageActionReply.addEventListener("click", () => {
  const message = state.actionMessage;
  closeMessageActions();
  if (message) setReplyTarget(message);
});
elements.messageActionCopy.addEventListener("click", () => {
  const message = state.actionMessage;
  closeMessageActions();
  if (message) copyMessage(message);
});
elements.messageActionDetails.addEventListener("click", () => {
  const message = state.actionMessage;
  closeMessageActions();
  if (message) openMessageDetails(message);
});
elements.messageActionEdit.addEventListener("click", () => {
  const message = state.actionMessage;
  closeMessageActions();
  if (message) beginEdit(message);
});
elements.messageActionDelete.addEventListener("click", () => {
  const message = state.actionMessage;
  closeMessageActions();
  if (message) handleDelete(message);
});
for (const button of elements.messageActions.querySelectorAll("[data-reaction]")) {
  button.addEventListener("click", () => {
    const message = state.actionMessage;
    closeMessageActions();
    if (message) handleReaction(message, button.dataset.reaction);
  });
}
elements.messageDetailsBackdrop.addEventListener("click", closeMessageDetails);
elements.closeMessageDetails.addEventListener("click", closeMessageDetails);
elements.jumpToLatestButton.addEventListener("click", () => {
  elements.chat.scrollTo({ top: elements.chat.scrollHeight, behavior: "smooth" });
});
elements.chat.addEventListener("scroll", () => {
  updateJumpButton();
  if (isNearChatBottom()) markLatestIncomingRead();
}, { passive: true });
document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (!elements.attachmentSheet.hidden) closeAttachmentSheet();
  else if (!elements.messageDetailsSheet.hidden) closeMessageDetails();
  else if (!elements.messageActions.hidden) closeMessageActions();
});
document.addEventListener("visibilitychange", () => {
  if (document.visibilityState === "visible") {
    markLatestIncomingRead();
    recoverMessageListenerWhenStale();
    if (!state.notificationsReady) syncNotifications();
  }
  else sendTypingState(false);
});
window.addEventListener("beforeunload", () => {
  state.mediaStream?.getTracks().forEach(track => track.stop());
  for (const url of state.mediaUrls.values()) URL.revokeObjectURL(url);
});

window.addEventListener("online", () => {
  updateSyncLabel();
  recoverMessageListenerWhenStale();
  if (!state.notificationsReady) syncNotifications();
  nudgeTranslations();
  for (const message of state.messages.filter(canRetryTranslation)) {
    if (message.type === "voice" && message.transcriptionStatus !== "complete") continue;
    if (state.onlineRetried.has(message.id)) continue;
    state.onlineRetried.add(message.id);
    const retry = retryTranslation(state.profile.roomId, message.id);
    retry.catch(() => state.onlineRetried.delete(message.id));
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
    navigator.serviceWorker.addEventListener("controllerchange", () => {
      state.notificationsReady = false;
      syncNotifications();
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
      dismissSplash();
    }, error => {
      console.error("Profile sync failed", error?.code);
      showToast("Could not load your DIMS profile.");
      dismissSplash();
    });
    syncNotifications();
  } catch (error) {
    console.error("DIMS startup failed", error?.code);
    elements.syncLabel.textContent = "Connection unavailable";
    elements.pairingMessage.textContent = friendlyError(error, "Could not start DIMS. Check Firebase setup and your connection.");
    dismissSplash();
  }
}

updateComposer();
renderReplyComposer();
updateSyncLabel();
start();
window.setTimeout(dismissSplash, 4500);

window.setInterval(() => nudgeTranslations(), 30000);
