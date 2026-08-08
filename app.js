import { initializeApp } from "https://www.gstatic.com/firebasejs/11.10.0/firebase-app.js";
import {
  browserLocalPersistence,
  getAuth,
  onAuthStateChanged,
  setPersistence,
  signInWithEmailAndPassword,
  signOut
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-auth.js";
import {
  collection,
  deleteDoc,
  doc,
  getFirestore,
  limitToLast,
  onSnapshot,
  orderBy,
  query,
  serverTimestamp,
  setDoc,
  updateDoc
} from "https://www.gstatic.com/firebasejs/11.10.0/firebase-firestore.js";
import {
  DEFAULT_MODEL,
  buildTranslationRequest,
  getApiErrorMessage,
  messageTextForSide,
  normalizeSide,
  parseTranslationResponse,
  replyTextForSide
} from "./translation-core.js";

const firebaseConfig = {
  apiKey: "AIzaSyCJHwDxf-IZYu08gUkMk5HIns1jHKrLA3w",
  authDomain: "weight-track-app-e0e2c.firebaseapp.com",
  projectId: "weight-track-app-e0e2c",
  storageBucket: "weight-track-app-e0e2c.firebasestorage.app",
  messagingSenderId: "511648794081",
  appId: "1:511648794081:web:76f53d64259bbef23cbea0"
};

const SETTINGS_KEY = "dims.settings.v2";
const LEGACY_SETTINGS_KEY = "dims.settings.v1";
const OPENAI_ENDPOINT = "https://api.openai.com/v1/responses";
const SIDE_LABELS = { en: "English", ko: "한국어" };

const firebaseApp = initializeApp(firebaseConfig);
const auth = getAuth(firebaseApp);
const db = getFirestore(firebaseApp);

const elements = {
  syncLabel: document.querySelector("#syncLabel"),
  chat: document.querySelector("#chat"),
  connectionGate: document.querySelector("#connectionGate"),
  openConnectionButton: document.querySelector("#openConnectionButton"),
  emptyChat: document.querySelector("#emptyChat"),
  messageList: document.querySelector("#messageList"),
  composerForm: document.querySelector("#composerForm"),
  messageInput: document.querySelector("#messageInput"),
  sendButton: document.querySelector("#sendButton"),
  replyComposer: document.querySelector("#replyComposer"),
  replyComposerLabel: document.querySelector("#replyComposerLabel"),
  replyComposerText: document.querySelector("#replyComposerText"),
  cancelReplyButton: document.querySelector("#cancelReplyButton"),
  settingsButton: document.querySelector("#settingsButton"),
  settingsBackdrop: document.querySelector("#settingsBackdrop"),
  settingsSheet: document.querySelector("#settingsSheet"),
  closeSettingsButton: document.querySelector("#closeSettingsButton"),
  sideInputs: [...document.querySelectorAll('input[name="side"]')],
  accountState: document.querySelector("#accountState"),
  loginForm: document.querySelector("#loginForm"),
  emailInput: document.querySelector("#emailInput"),
  passwordInput: document.querySelector("#passwordInput"),
  loginButton: document.querySelector("#loginButton"),
  loginMessage: document.querySelector("#loginMessage"),
  signedInRow: document.querySelector("#signedInRow"),
  signedInEmail: document.querySelector("#signedInEmail"),
  signOutButton: document.querySelector("#signOutButton"),
  apiKeyInput: document.querySelector("#apiKeyInput"),
  toggleKeyButton: document.querySelector("#toggleKeyButton"),
  modelSelect: document.querySelector("#modelSelect"),
  englishInstructions: document.querySelector("#englishInstructions"),
  koreanInstructions: document.querySelector("#koreanInstructions"),
  saveSettingsButton: document.querySelector("#saveSettingsButton"),
  installButton: document.querySelector("#installButton"),
  toast: document.querySelector("#toast")
};

const state = {
  settings: loadSettings(),
  user: null,
  messages: [],
  unsubscribeMessages: null,
  sending: false,
  replyTo: null,
  lastSnapshotAt: 0,
  toastTimer: null,
  installPrompt: null,
  hasRenderedMessages: false,
  deletedMessageIds: new Set()
};

function loadSettings() {
  const defaults = {
    side: "en",
    apiKey: "",
    model: DEFAULT_MODEL,
    additionalInstructions: { en: "", ko: "" }
  };
  try {
    const current = JSON.parse(localStorage.getItem(SETTINGS_KEY) || "null");
    const legacy = JSON.parse(localStorage.getItem(LEGACY_SETTINGS_KEY) || "null");
    const saved = current || legacy || {};
    return {
      side: normalizeSide(saved.side),
      apiKey: typeof saved.apiKey === "string" ? saved.apiKey.trim() : "",
      model: typeof saved.model === "string" && saved.model ? saved.model : DEFAULT_MODEL,
      additionalInstructions: {
        en: typeof saved.additionalInstructions?.en === "string" ? saved.additionalInstructions.en.trim() : "",
        ko: typeof saved.additionalInstructions?.ko === "string" ? saved.additionalInstructions.ko.trim() : ""
      }
    };
  } catch {
    return defaults;
  }
}

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
}

function selectedSide() {
  return normalizeSide(elements.sideInputs.find(input => input.checked)?.value);
}

function applySettingsToForm() {
  elements.sideInputs.forEach(input => {
    input.checked = input.value === state.settings.side;
  });
  elements.apiKeyInput.value = state.settings.apiKey;
  elements.modelSelect.value = state.settings.model;
  elements.englishInstructions.value = state.settings.additionalInstructions.en;
  elements.koreanInstructions.value = state.settings.additionalInstructions.ko;
}

function updateComposer() {
  const sideName = state.settings.side === "ko" ? "한국어 메시지" : "Message in English";
  elements.messageInput.placeholder = state.user ? sideName : "Connect to start chatting";
  elements.messageInput.lang = state.settings.side;
  elements.messageInput.disabled = !state.user;
  elements.sendButton.disabled = !state.user || state.sending || !elements.messageInput.value.trim();
  autoSizeComposer();
}

function autoSizeComposer() {
  elements.messageInput.style.height = "auto";
  elements.messageInput.style.height = `${Math.min(elements.messageInput.scrollHeight, 128)}px`;
}

function openSettings() {
  applySettingsToForm();
  renderAccount();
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
  window.setTimeout(() => {
    elements.settingsBackdrop.hidden = true;
    elements.settingsSheet.hidden = true;
  }, 220);
}

function showToast(message) {
  window.clearTimeout(state.toastTimer);
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  requestAnimationFrame(() => elements.toast.classList.add("visible"));
  state.toastTimer = window.setTimeout(() => {
    elements.toast.classList.remove("visible");
    window.setTimeout(() => {
      elements.toast.hidden = true;
    }, 180);
  }, 2600);
}

function friendlyAuthError(error) {
  const messages = {
    "auth/invalid-credential": "Email or password is incorrect.",
    "auth/invalid-email": "Enter a valid email address.",
    "auth/too-many-requests": "Too many attempts. Try again later.",
    "auth/network-request-failed": "Could not reach Firebase. Check your connection.",
    "auth/user-disabled": "This account has been disabled."
  };
  return messages[error?.code] || "Could not sign in. Check Firebase setup and try again.";
}

function renderAccount() {
  const signedIn = Boolean(state.user);
  elements.accountState.textContent = signedIn ? "CONNECTED" : "OFFLINE";
  elements.accountState.classList.toggle("connected", signedIn);
  elements.loginForm.hidden = signedIn;
  elements.signedInRow.hidden = !signedIn;
  elements.signedInEmail.textContent = state.user?.email || "Connected account";
}

function updateConnectionView() {
  const connected = Boolean(state.user);
  elements.connectionGate.hidden = connected;
  elements.messageList.hidden = !connected;
  elements.emptyChat.hidden = !connected || state.messages.length > 0;
  updateComposer();
}

function updateSyncLabel() {
  if (!state.user) {
    elements.syncLabel.textContent = "Not connected";
    return;
  }

  const side = SIDE_LABELS[state.settings.side];
  if (!navigator.onLine) {
    elements.syncLabel.textContent = `Offline · ${side} side`;
  } else if (state.lastSnapshotAt && Date.now() - state.lastSnapshotAt < 2100) {
    elements.syncLabel.textContent = `Synced · ${side} side`;
  } else {
    elements.syncLabel.textContent = `Connected · ${side} side`;
  }
}

function messageDate(message) {
  const firestoreDate = message.createdAt?.toDate?.();
  return firestoreDate instanceof Date ? firestoreDate : new Date(message.clientCreatedAt || Date.now());
}

function formatDay(date) {
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return "Today";
  if (date.toDateString() === yesterday.toDateString()) return "Yesterday";
  return new Intl.DateTimeFormat(undefined, { month: "short", day: "numeric", year: "numeric" }).format(date);
}

function makeReplySnapshot(message) {
  if (!message) return null;
  return message.senderSide === "ko"
    ? {
        id: message.id,
        senderSide: "ko",
        koText: String(message.sourceText || ""),
        enText: String(message.translatedText || "")
      }
    : {
        id: message.id,
        senderSide: "en",
        enText: String(message.sourceText || ""),
        koText: String(message.translatedText || "")
      };
}

function setReplyTarget(message) {
  state.replyTo = makeReplySnapshot(message);
  renderReplyComposer();
  elements.messageInput.focus();
}

function renderReplyComposer() {
  if (!state.replyTo) {
    elements.replyComposer.hidden = true;
    elements.replyComposerText.textContent = "";
    return;
  }

  elements.replyComposer.hidden = false;
  elements.replyComposerLabel.textContent = state.replyTo.senderSide === state.settings.side ? "You" : "Reply";
  elements.replyComposerText.textContent = replyTextForSide(state.replyTo, state.settings.side) || "Message";
}

function statusMark(message, own) {
  if (!own) return "";
  if (message.status === "error") return "!";
  if (message.status === "complete") return "✓✓";
  return "✓";
}

function canDeleteMessage(message) {
  return Boolean(state.user && message?.senderSide === state.settings.side);
}

async function deleteMessage(message) {
  if (!canDeleteMessage(message)) return;
  if (!window.confirm("Delete this message for everyone?")) return;

  state.deletedMessageIds.add(message.id);
  try {
    await deleteDoc(doc(db, "dimsUsers", state.user.uid, "messages", message.id));
    if (state.replyTo?.id === message.id) {
      state.replyTo = null;
      renderReplyComposer();
    }
    showToast("Message deleted.");
  } catch (error) {
    state.deletedMessageIds.delete(message.id);
    console.error("Could not delete message", error);
    showToast("Could not delete the message.");
  }
}

function attachSwipeToReply(row, bubble, message) {
  const direction = message.senderSide === state.settings.side ? -1 : 1;
  const canDelete = canDeleteMessage(message);
  let pointerId = null;
  let startX = 0;
  let startY = 0;
  let offset = 0;
  let horizontal = false;
  let holdTimer = null;
  let holdTriggered = false;

  const clearHold = () => {
    if (holdTimer) window.clearTimeout(holdTimer);
    holdTimer = null;
  };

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
    if (event.pointerType === "mouse" && event.button !== 0) return;
    pointerId = event.pointerId;
    startX = event.clientX;
    startY = event.clientY;
    bubble.setPointerCapture?.(pointerId);
    if (canDelete) {
      holdTimer = window.setTimeout(() => {
        holdTimer = null;
        holdTriggered = true;
        navigator.vibrate?.(14);
        deleteMessage(message);
      }, 650);
    }
  });

  bubble.addEventListener("pointermove", event => {
    if (event.pointerId !== pointerId) return;
    const dx = event.clientX - startX;
    const dy = event.clientY - startY;
    if (Math.abs(dx) >= 7 || Math.abs(dy) >= 7) clearHold();
    if (!horizontal && Math.abs(dx) < 7 && Math.abs(dy) < 7) return;
    horizontal = horizontal || (dx * direction > 0 && Math.abs(dx) > Math.abs(dy));
    if (!horizontal) return;
    event.preventDefault();
    offset = direction * Math.min(Math.max(dx * direction * 0.65, 0), 76);
    bubble.classList.add("swiping");
    bubble.style.setProperty("--swipe-x", `${offset}px`);
    row.classList.toggle("reply-ready", Math.abs(offset) >= 52);
  });

  bubble.addEventListener("pointerup", event => {
    if (event.pointerId === pointerId) reset(!holdTriggered && Math.abs(offset) >= 52);
  });
  bubble.addEventListener("pointercancel", () => reset(false));
  bubble.addEventListener("keydown", event => {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      setReplyTarget(message);
    }
    if (canDelete && event.key === "Delete") {
      event.preventDefault();
      deleteMessage(message);
    }
  });
  bubble.addEventListener("contextmenu", event => {
    if (!canDelete) return;
    event.preventDefault();
    deleteMessage(message);
  });
}

function createMessageRow(message) {
  const own = message.senderSide === state.settings.side;
  const row = document.createElement("article");
  row.className = `message-row ${own ? "own" : "incoming"}`;
  row.dataset.messageId = message.id;

  const swipeIndicator = document.createElement("span");
  swipeIndicator.className = "reply-swipe-indicator";
  swipeIndicator.textContent = "↩";
  swipeIndicator.setAttribute("aria-hidden", "true");

  const bubble = document.createElement("div");
  bubble.className = `message-bubble ${message.status || "pending"}`;
  bubble.tabIndex = 0;
  bubble.setAttribute(
    "aria-label",
    `${own ? "Swipe left" : "Swipe right"} or press Enter to reply${own ? ". Hold to delete for everyone." : ""}`
  );

  if (message.replyTo) {
    const quote = document.createElement("div");
    quote.className = "message-reply-quote";
    const quoteLabel = document.createElement("strong");
    quoteLabel.textContent = message.replyTo.senderSide === state.settings.side ? "You" : "Reply";
    const quoteText = document.createElement("span");
    quoteText.textContent = replyTextForSide(message.replyTo, state.settings.side) || "Message";
    quote.append(quoteLabel, quoteText);
    bubble.append(quote);
  }

  const body = document.createElement("p");
  body.className = "message-body";
  const visibleText = messageTextForSide(message, state.settings.side);
  if (!visibleText && !own && message.status === "pending") {
    body.textContent = "Translating…";
    body.classList.add("translation-pending");
  } else if (!visibleText && !own && message.status === "error") {
    body.textContent = "Translation unavailable";
    body.classList.add("translation-error");
  } else {
    body.textContent = visibleText;
  }

  const meta = document.createElement("div");
  meta.className = "message-meta";
  const time = document.createElement("time");
  const date = messageDate(message);
  time.dateTime = date.toISOString();
  time.textContent = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(date);
  meta.append(time);
  const mark = statusMark(message, own);
  if (mark) {
    const status = document.createElement("span");
    status.className = `delivery-status ${message.status || "pending"}`;
    status.textContent = mark;
    meta.append(status);
  }

  bubble.append(body, meta);
  row.append(swipeIndicator, bubble);
  attachSwipeToReply(row, bubble, message);
  return row;
}

function renderMessages() {
  elements.messageList.replaceChildren();
  let previousDay = "";

  state.messages.forEach(message => {
    const date = messageDate(message);
    const dayKey = date.toDateString();
    if (dayKey !== previousDay) {
      const separator = document.createElement("div");
      separator.className = "date-separator";
      separator.textContent = formatDay(date);
      elements.messageList.append(separator);
      previousDay = dayKey;
    }
    elements.messageList.append(createMessageRow(message));
  });

  elements.emptyChat.hidden = !state.user || state.messages.length > 0;
  renderReplyComposer();
  requestAnimationFrame(() => {
    elements.chat.scrollTop = elements.chat.scrollHeight;
    state.hasRenderedMessages = true;
  });
}

function stopMessageSubscription() {
  state.unsubscribeMessages?.();
  state.unsubscribeMessages = null;
  state.messages = [];
  state.lastSnapshotAt = 0;
  state.replyTo = null;
  state.hasRenderedMessages = false;
  renderMessages();
}

function subscribeToMessages(user) {
  stopMessageSubscription();
  const messagesRef = collection(db, "dimsUsers", user.uid, "messages");
  const messagesQuery = query(messagesRef, orderBy("clientCreatedAt", "asc"), limitToLast(300));

  state.unsubscribeMessages = onSnapshot(
    messagesQuery,
    { includeMetadataChanges: true },
    snapshot => {
      state.messages = snapshot.docs.map(item => ({ id: item.id, ...item.data() }));
      state.lastSnapshotAt = Date.now();
      renderMessages();
      updateConnectionView();
      updateSyncLabel();
    },
    error => {
      console.error("Firestore listener failed", error);
      elements.syncLabel.textContent = "Sync unavailable";
      showToast("Could not sync messages. Check your Firestore rules.");
    }
  );
}

async function requestTranslation(text, replyTo) {
  const body = buildTranslationRequest({
    text,
    messages: state.messages,
    model: state.settings.model,
    sourceLanguage: state.settings.side,
    replyTo,
    additionalInstructions: state.settings.additionalInstructions[state.settings.side]
  });
  const response = await fetch(OPENAI_ENDPOINT, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${state.settings.apiKey}`
    },
    body: JSON.stringify(body)
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(getApiErrorMessage(response.status, payload));
  return parseTranslationResponse(payload);
}

async function sendMessage(event) {
  event.preventDefault();
  const sourceText = elements.messageInput.value.trim();
  if (!sourceText || state.sending) return;
  if (!state.user) {
    openSettings();
    return;
  }
  if (!state.settings.apiKey) {
    openSettings();
    showToast("Add an OpenAI API key on this phone first.");
    return;
  }

  state.sending = true;
  updateComposer();
  const replyTo = state.replyTo;
  const messageRef = doc(collection(db, "dimsUsers", state.user.uid, "messages"));
  const baseMessage = {
    senderSide: state.settings.side,
    sourceText,
    translatedText: "",
    status: "pending",
    replyTo,
    clientCreatedAt: Date.now(),
    createdAt: serverTimestamp(),
    updatedAt: serverTimestamp()
  };

  try {
    const createPromise = setDoc(messageRef, baseMessage);
    elements.messageInput.value = "";
    state.replyTo = null;
    renderReplyComposer();
    updateComposer();
    await createPromise;

    const result = await requestTranslation(sourceText, replyTo);
    if (state.deletedMessageIds.has(messageRef.id)) return;
    await updateDoc(messageRef, {
      translatedText: result.translatedText,
      status: "complete",
      updatedAt: serverTimestamp()
    });
  } catch (error) {
    if (state.deletedMessageIds.has(messageRef.id)) return;
    console.error("Message failed", error);
    try {
      await updateDoc(messageRef, {
        status: "error",
        updatedAt: serverTimestamp()
      });
    } catch (syncError) {
      console.error("Could not update failed message", syncError);
    }
    showToast(error?.message || "Could not send the message.");
  } finally {
    state.sending = false;
    updateComposer();
    elements.messageInput.focus();
  }
}

async function handleLogin(event) {
  event.preventDefault();
  elements.loginMessage.textContent = "";
  elements.loginButton.disabled = true;
  elements.loginButton.textContent = "Signing in…";
  try {
    await setPersistence(auth, browserLocalPersistence);
    await signInWithEmailAndPassword(auth, elements.emailInput.value.trim(), elements.passwordInput.value);
    elements.passwordInput.value = "";
    elements.loginMessage.textContent = "Connected.";
  } catch (error) {
    elements.loginMessage.textContent = friendlyAuthError(error);
  } finally {
    elements.loginButton.disabled = false;
    elements.loginButton.textContent = "Sign in";
  }
}

async function handleSignOut() {
  try {
    await signOut(auth);
    closeSettings();
  } catch {
    showToast("Could not sign out. Try again.");
  }
}

function handleSaveSettings() {
  state.settings = {
    side: selectedSide(),
    apiKey: elements.apiKeyInput.value.trim(),
    model: elements.modelSelect.value || DEFAULT_MODEL,
    additionalInstructions: {
      en: elements.englishInstructions.value.trim(),
      ko: elements.koreanInstructions.value.trim()
    }
  };
  saveSettings();
  renderMessages();
  updateComposer();
  updateSyncLabel();
  closeSettings();
  showToast(`${SIDE_LABELS[state.settings.side]} side saved on this phone.`);
}

elements.settingsButton.addEventListener("click", openSettings);
elements.openConnectionButton.addEventListener("click", openSettings);
elements.closeSettingsButton.addEventListener("click", closeSettings);
elements.settingsBackdrop.addEventListener("click", closeSettings);
elements.loginForm.addEventListener("submit", handleLogin);
elements.signOutButton.addEventListener("click", handleSignOut);
elements.saveSettingsButton.addEventListener("click", handleSaveSettings);
elements.composerForm.addEventListener("submit", sendMessage);
elements.cancelReplyButton.addEventListener("click", () => {
  state.replyTo = null;
  renderReplyComposer();
});
elements.messageInput.addEventListener("input", updateComposer);
elements.messageInput.addEventListener("keydown", event => {
  if (event.key === "Enter" && !event.shiftKey && !event.isComposing) {
    event.preventDefault();
    elements.composerForm.requestSubmit();
  }
});
elements.toggleKeyButton.addEventListener("click", () => {
  const reveal = elements.apiKeyInput.type === "password";
  elements.apiKeyInput.type = reveal ? "text" : "password";
  elements.toggleKeyButton.textContent = reveal ? "Hide" : "Show";
  elements.toggleKeyButton.setAttribute("aria-label", reveal ? "Hide API key" : "Show API key");
});
window.addEventListener("online", updateSyncLabel);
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

setPersistence(auth, browserLocalPersistence).catch(error => {
  console.warn("Could not set Firebase persistence", error);
});

onAuthStateChanged(auth, user => {
  state.user = user;
  renderAccount();
  updateConnectionView();
  updateSyncLabel();
  if (user) subscribeToMessages(user);
  else stopMessageSubscription();
});

window.setInterval(updateSyncLabel, 500);

if ("serviceWorker" in navigator) {
  navigator.serviceWorker.addEventListener("controllerchange", () => {
    window.location.reload();
  });
  window.addEventListener("load", () => {
    navigator.serviceWorker
      .register("./sw.js", { updateViaCache: "none" })
      .then(registration => registration.update())
      .catch(error => {
        console.warn("Service worker registration failed", error);
      });
  });
}

applySettingsToForm();
renderAccount();
updateConnectionView();
renderReplyComposer();
updateSyncLabel();
