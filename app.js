import {
  DEFAULT_MODEL,
  buildTranslationRequest,
  detectLocalLanguage,
  getApiErrorMessage,
  parseTranslationResponse
} from "./translation-core.js";

const SETTINGS_KEY = "dims.settings.v1";
const HISTORY_KEY = "dims.history.v1";
const API_URL = "https://api.openai.com/v1/responses";

const defaults = {
  apiKey: "",
  model: DEFAULT_MODEL,
  saveHistory: true
};

const state = {
  settings: loadJson(SETTINGS_KEY, defaults),
  messages: [],
  sending: false,
  toastTimer: null,
  installPrompt: null,
  presentationMessage: null,
  recognition: null
};

state.settings = { ...defaults, ...state.settings };
state.messages = state.settings.saveHistory ? loadJson(HISTORY_KEY, []) : [];
if (!Array.isArray(state.messages)) state.messages = [];

const elements = {
  topbar: document.querySelector(".topbar"),
  conversation: document.getElementById("conversation"),
  welcome: document.getElementById("welcome"),
  messageList: document.getElementById("messageList"),
  connectionPill: document.getElementById("connectionPill"),
  connectionLabel: document.getElementById("connectionLabel"),
  settingsButton: document.getElementById("settingsButton"),
  composerForm: document.getElementById("composerForm"),
  messageInput: document.getElementById("messageInput"),
  sendButton: document.getElementById("sendButton"),
  detectedLanguage: document.getElementById("detectedLanguage"),
  micButton: document.getElementById("micButton"),
  settingsBackdrop: document.getElementById("settingsBackdrop"),
  settingsSheet: document.getElementById("settingsSheet"),
  closeSettingsButton: document.getElementById("closeSettingsButton"),
  settingsForm: document.getElementById("settingsForm"),
  apiKeyInput: document.getElementById("apiKeyInput"),
  toggleKeyButton: document.getElementById("toggleKeyButton"),
  modelSelect: document.getElementById("modelSelect"),
  saveHistoryToggle: document.getElementById("saveHistoryToggle"),
  clearConversationButton: document.getElementById("clearConversationButton"),
  removeKeyButton: document.getElementById("removeKeyButton"),
  installButton: document.getElementById("installButton"),
  presentation: document.getElementById("presentation"),
  presentationLanguage: document.getElementById("presentationLanguage"),
  presentationText: document.getElementById("presentationText"),
  presentationSpeakButton: document.getElementById("presentationSpeakButton"),
  closePresentationButton: document.getElementById("closePresentationButton"),
  toast: document.getElementById("toast")
};

function loadJson(key, fallback) {
  try {
    const value = localStorage.getItem(key);
    return value ? JSON.parse(value) : structuredClone(fallback);
  } catch {
    return structuredClone(fallback);
  }
}

function saveSettings() {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(state.settings));
}

function persistHistory() {
  if (state.settings.saveHistory) {
    const completed = state.messages.filter(message => message.status === "complete").slice(-100);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(completed));
  } else {
    localStorage.removeItem(HISTORY_KEY);
  }
}

function uid() {
  return globalThis.crypto?.randomUUID?.() || `message-${Date.now()}-${Math.random().toString(16).slice(2)}`;
}

function languageName(language) {
  return language === "ko" ? "Korean · 한국어" : "English · 영어";
}

function formatTime(value) {
  try {
    return new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(new Date(value));
  } catch {
    return "Now";
  }
}

function setConnection(mode, label) {
  elements.connectionPill.className = `connection-pill ${mode || ""}`.trim();
  elements.connectionLabel.textContent = label;
}

function updateConnectionStatus() {
  if (!navigator.onLine) return setConnection("error", "Offline");
  if (state.sending) return setConnection("working", "Translating");
  if (state.settings.apiKey) return setConnection("ready", "Ready");
  setConnection("", "Add API key");
}

function updateComposerState() {
  const text = elements.messageInput.value.trim();
  elements.sendButton.disabled = !text || state.sending;
  elements.sendButton.classList.toggle("loading", state.sending);

  const detected = detectLocalLanguage(text);
  elements.detectedLanguage.className = "detected-language";
  const label = elements.detectedLanguage.querySelector("span:last-child");
  if (detected === "ko") {
    elements.detectedLanguage.classList.add("korean");
    label.textContent = "Korean detected → English";
  } else if (detected === "en") {
    elements.detectedLanguage.classList.add("english");
    label.textContent = "English detected → Korean";
  } else {
    label.textContent = "Auto-detecting English or Korean";
  }
}

function resizeComposer() {
  elements.messageInput.style.height = "auto";
  elements.messageInput.style.height = `${Math.min(elements.messageInput.scrollHeight, 138)}px`;
}

function textElement(tag, className, text) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = text;
  return element;
}

function makeMeta(language, timestamp, translated = false) {
  const meta = document.createElement("div");
  meta.className = "message-meta";
  meta.append(
    textElement("span", "language-label", languageName(language)),
    textElement("time", "", translated ? "Translation" : formatTime(timestamp))
  );
  return meta;
}

function createMessageCard(message) {
  const guessedSource = message.sourceLanguage || detectLocalLanguage(message.sourceText) || "en";
  const guessedTarget = guessedSource === "ko" ? "en" : "ko";
  const sourceLanguage = message.sourceLanguage || guessedSource;
  const targetLanguage = message.targetLanguage || guessedTarget;

  const article = document.createElement("article");
  article.className = `message-card source-${sourceLanguage}`;
  article.dataset.messageId = message.id;
  if (message.marked) article.classList.add("marked");
  if (message.status === "pending") article.classList.add("pending-card");
  if (message.status === "error") article.classList.add("error-card");

  const original = document.createElement("div");
  original.className = "message-block original";
  original.append(makeMeta(sourceLanguage, message.createdAt), textElement("p", "message-text", message.sourceText));
  article.append(original);

  const translation = document.createElement("div");
  translation.className = "message-block translation";
  translation.append(makeMeta(targetLanguage, message.createdAt, true));

  if (message.status === "pending") {
    const pending = document.createElement("div");
    pending.className = "pending-lines";
    pending.setAttribute("aria-label", "Translation in progress");
    pending.append(document.createElement("span"), document.createElement("span"));
    translation.append(pending);
  } else if (message.status === "error") {
    translation.append(textElement("p", "error-text", message.error || "Translation failed."));
    const retry = textElement("button", "retry-button", "Try this translation again");
    retry.type = "button";
    retry.dataset.action = "retry";
    translation.append(retry);
  } else {
    translation.append(textElement("p", "message-text", message.translatedText));
    if (message.tone || message.nuanceNote) {
      const toneLine = document.createElement("p");
      toneLine.className = "tone-line";
      const prefix = document.createElement("strong");
      prefix.textContent = message.tone || "Nuance";
      toneLine.append(prefix);
      if (message.nuanceNote) toneLine.append(document.createTextNode(` · ${message.nuanceNote}`));
      translation.append(toneLine);
    }
  }
  article.append(translation);

  if (message.status === "complete") {
    const actions = document.createElement("div");
    actions.className = "message-actions";
    actions.append(
      makeAction("copy", "Copy"),
      makeAction("speak", "Speak"),
      makeAction("present", "Show"),
      makeAction("mark", message.marked ? "Marked" : "Mark", message.marked ? "marked" : "")
    );
    article.append(actions);
  }

  return article;
}

function makeAction(action, label, extraClass = "") {
  const button = textElement("button", `message-action ${extraClass}`.trim(), label);
  button.type = "button";
  button.dataset.action = action;
  return button;
}

function renderMessages() {
  elements.messageList.replaceChildren(...state.messages.map(createMessageCard));
  elements.welcome.hidden = state.messages.length > 0;
}

function scrollToLatest() {
  requestAnimationFrame(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: "smooth" }));
}

async function requestTranslation(message) {
  const response = await fetch(API_URL, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${state.settings.apiKey}`
    },
    body: JSON.stringify(buildTranslationRequest({
      text: message.sourceText,
      messages: state.messages.filter(item => item.id !== message.id),
      model: state.settings.model
    }))
  });

  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(getApiErrorMessage(response.status, payload));
  return parseTranslationResponse(payload);
}

async function translateMessage(message) {
  if (state.sending) return;
  state.sending = true;
  message.status = "pending";
  delete message.error;
  updateConnectionStatus();
  updateComposerState();
  renderMessages();
  scrollToLatest();

  try {
    const result = await requestTranslation(message);
    Object.assign(message, result, { status: "complete" });
    persistHistory();
    showToast(`${languageName(result.sourceLanguage).split(" · ")[0]} → ${languageName(result.targetLanguage).split(" · ")[0]}`);
  } catch (error) {
    message.status = "error";
    message.error = error instanceof TypeError
      ? "The API could not be reached. Check your internet connection and browser permissions."
      : error.message;
    setConnection("error", "Needs attention");
  } finally {
    state.sending = false;
    renderMessages();
    updateConnectionStatus();
    updateComposerState();
    scrollToLatest();
  }
}

async function submitCurrentMessage() {
  const sourceText = elements.messageInput.value.trim();
  if (!sourceText || state.sending) return;

  if (!state.settings.apiKey) {
    showToast("Add your OpenAI API key first.");
    openSettings();
    return;
  }

  const message = {
    id: uid(),
    sourceText,
    sourceLanguage: detectLocalLanguage(sourceText) === "ko" ? "ko" : "en",
    status: "pending",
    marked: false,
    createdAt: new Date().toISOString()
  };

  state.messages.push(message);
  elements.messageInput.value = "";
  resizeComposer();
  updateComposerState();
  await translateMessage(message);
}

function openSettings() {
  elements.apiKeyInput.value = state.settings.apiKey;
  elements.modelSelect.value = state.settings.model;
  elements.saveHistoryToggle.checked = state.settings.saveHistory;
  elements.apiKeyInput.type = "password";
  elements.toggleKeyButton.textContent = "Show";
  elements.toggleKeyButton.setAttribute("aria-label", "Show API key");
  elements.settingsBackdrop.hidden = false;
  elements.settingsSheet.hidden = false;
  document.body.classList.add("modal-open");
  requestAnimationFrame(() => elements.apiKeyInput.focus());
}

function closeSettings() {
  elements.settingsBackdrop.hidden = true;
  elements.settingsSheet.hidden = true;
  document.body.classList.remove("modal-open");
  elements.settingsButton.focus();
}

function openPresentation(message) {
  state.presentationMessage = message;
  elements.presentation.className = `presentation ${message.targetLanguage === "en" ? "english" : "korean"}`;
  elements.presentationLanguage.textContent = languageName(message.targetLanguage);
  elements.presentationText.textContent = message.translatedText;
  elements.presentation.hidden = false;
  document.body.classList.add("modal-open");
  elements.closePresentationButton.focus();
}

function closePresentation() {
  state.presentationMessage = null;
  elements.presentation.hidden = true;
  document.body.classList.remove("modal-open");
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const helper = document.createElement("textarea");
    helper.value = text;
    helper.style.position = "fixed";
    helper.style.opacity = "0";
    document.body.append(helper);
    helper.select();
    document.execCommand("copy");
    helper.remove();
  }
  showToast("Translation copied.");
}

function speakText(text, language) {
  if (!("speechSynthesis" in window)) {
    showToast("Speech is not supported by this browser.");
    return;
  }

  window.speechSynthesis.cancel();
  const utterance = new SpeechSynthesisUtterance(text);
  utterance.lang = language === "ko" ? "ko-KR" : "en-US";
  const voice = window.speechSynthesis.getVoices().find(item => item.lang.toLowerCase().startsWith(language));
  if (voice) utterance.voice = voice;
  utterance.rate = 0.94;
  window.speechSynthesis.speak(utterance);
}

function showToast(message) {
  clearTimeout(state.toastTimer);
  elements.toast.textContent = message;
  elements.toast.hidden = false;
  state.toastTimer = setTimeout(() => { elements.toast.hidden = true; }, 2600);
}

function setupSpeechRecognition() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) return;

  elements.micButton.hidden = false;
  state.recognition = new Recognition();
  state.recognition.continuous = false;
  state.recognition.interimResults = false;

  state.recognition.addEventListener("result", event => {
    const transcript = event.results?.[0]?.[0]?.transcript || "";
    elements.messageInput.value = [elements.messageInput.value.trim(), transcript].filter(Boolean).join(" ");
    resizeComposer();
    updateComposerState();
  });

  state.recognition.addEventListener("end", () => elements.micButton.classList.remove("listening"));
  state.recognition.addEventListener("error", event => {
    elements.micButton.classList.remove("listening");
    if (event.error !== "aborted") showToast("Voice input could not start.");
  });
}

elements.composerForm.addEventListener("submit", event => {
  event.preventDefault();
  submitCurrentMessage();
});

elements.messageInput.addEventListener("input", () => {
  resizeComposer();
  updateComposerState();
});

elements.messageInput.addEventListener("keydown", event => {
  if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
    event.preventDefault();
    submitCurrentMessage();
  }
});

elements.settingsButton.addEventListener("click", openSettings);
elements.closeSettingsButton.addEventListener("click", closeSettings);
elements.settingsBackdrop.addEventListener("click", closeSettings);

elements.settingsForm.addEventListener("submit", event => {
  event.preventDefault();
  state.settings = {
    apiKey: elements.apiKeyInput.value.trim(),
    model: elements.modelSelect.value,
    saveHistory: elements.saveHistoryToggle.checked
  };
  saveSettings();
  persistHistory();
  updateConnectionStatus();
  closeSettings();
  showToast(state.settings.apiKey ? "Settings saved. Ready to translate." : "Settings saved. Add a key when you are ready.");
});

elements.toggleKeyButton.addEventListener("click", () => {
  const reveal = elements.apiKeyInput.type === "password";
  elements.apiKeyInput.type = reveal ? "text" : "password";
  elements.toggleKeyButton.textContent = reveal ? "Hide" : "Show";
  elements.toggleKeyButton.setAttribute("aria-label", reveal ? "Hide API key" : "Show API key");
});

elements.clearConversationButton.addEventListener("click", () => {
  if (state.messages.length && !window.confirm("Clear every translation on this device?")) return;
  state.messages = [];
  localStorage.removeItem(HISTORY_KEY);
  renderMessages();
  closeSettings();
  showToast("Conversation cleared.");
});

elements.removeKeyButton.addEventListener("click", () => {
  state.settings.apiKey = "";
  elements.apiKeyInput.value = "";
  saveSettings();
  updateConnectionStatus();
  showToast("Saved API key removed.");
});

elements.messageList.addEventListener("click", event => {
  const button = event.target.closest("[data-action]");
  const card = event.target.closest("[data-message-id]");
  if (!button || !card) return;
  const message = state.messages.find(item => item.id === card.dataset.messageId);
  if (!message) return;

  const { action } = button.dataset;
  if (action === "copy") copyText(message.translatedText);
  if (action === "speak") speakText(message.translatedText, message.targetLanguage);
  if (action === "present") openPresentation(message);
  if (action === "mark") {
    message.marked = !message.marked;
    persistHistory();
    renderMessages();
  }
  if (action === "retry") translateMessage(message);
});

elements.welcome.addEventListener("click", event => {
  const sample = event.target.closest("[data-sample]");
  if (!sample) return;
  elements.messageInput.value = sample.dataset.sample;
  resizeComposer();
  updateComposerState();
  elements.messageInput.focus();
});

elements.micButton.addEventListener("click", () => {
  if (!state.recognition) return;
  if (elements.micButton.classList.contains("listening")) {
    state.recognition.abort();
    return;
  }
  const detected = detectLocalLanguage(elements.messageInput.value);
  state.recognition.lang = detected === "ko" || (detected === "unknown" && navigator.language.toLowerCase().startsWith("ko")) ? "ko-KR" : "en-US";
  elements.micButton.classList.add("listening");
  state.recognition.start();
});

elements.closePresentationButton.addEventListener("click", closePresentation);
elements.presentation.addEventListener("click", event => {
  if (event.target === elements.presentation || event.target.matches("small")) closePresentation();
});
elements.presentationSpeakButton.addEventListener("click", event => {
  event.stopPropagation();
  if (state.presentationMessage) speakText(state.presentationMessage.translatedText, state.presentationMessage.targetLanguage);
});

elements.installButton.addEventListener("click", async () => {
  if (!state.installPrompt) return;
  state.installPrompt.prompt();
  await state.installPrompt.userChoice;
  state.installPrompt = null;
  elements.installButton.hidden = true;
});

document.addEventListener("keydown", event => {
  if (event.key !== "Escape") return;
  if (!elements.presentation.hidden) closePresentation();
  else if (!elements.settingsSheet.hidden) closeSettings();
});

window.addEventListener("scroll", () => elements.topbar.classList.toggle("scrolled", window.scrollY > 5), { passive: true });
window.addEventListener("online", updateConnectionStatus);
window.addEventListener("offline", updateConnectionStatus);
window.addEventListener("beforeinstallprompt", event => {
  event.preventDefault();
  state.installPrompt = event;
  elements.installButton.hidden = false;
});

if ("serviceWorker" in navigator) {
  window.addEventListener("load", () => navigator.serviceWorker.register("./sw.js").catch(() => {}));
}

renderMessages();
resizeComposer();
updateComposerState();
updateConnectionStatus();
setupSpeechRecognition();
