export function normalizeLanguage(language) {
  return language === "ko" ? "ko" : "en";
}

export function otherLanguage(language) {
  return normalizeLanguage(language) === "ko" ? "en" : "ko";
}

export function messageTextForLanguage(message, language) {
  return message?.senderLanguage === normalizeLanguage(language)
    ? String(message?.sourceText || "")
    : String(message?.translatedText || "");
}

export function replyTextForLanguage(replyTo, language) {
  if (!replyTo) return "";
  return normalizeLanguage(language) === "ko"
    ? String(replyTo.koText || "")
    : String(replyTo.enText || "");
}

export function replySnapshot(message) {
  if (!message) return null;
  const source = String(message.sourceText || "");
  const translated = String(message.translatedText || "");
  return {
    id: String(message.id || ""),
    senderUid: String(message.senderUid || ""),
    senderLanguage: normalizeLanguage(message.senderLanguage),
    enText: message.senderLanguage === "en" ? source : translated,
    koText: message.senderLanguage === "ko" ? source : translated
  };
}

export function compareMessages(a, b) {
  const time = value => value?.createdAt?.toMillis?.() ?? value?.clientCreatedAt ?? 0;
  return time(a) - time(b) || String(a?.id || "").localeCompare(String(b?.id || ""));
}

export function canRetryTranslation(message) {
  return message?.translationStatus === "error";
}

export function isMessageRead(messages, messageId, lastReadMessageId) {
  const messageIndex = messages.findIndex(message => message.id === messageId);
  const readIndex = messages.findIndex(message => message.id === lastReadMessageId);
  return messageIndex >= 0 && readIndex >= messageIndex;
}

export function unreadMessagesAfter(messages, lastSeenMessageId, currentUid) {
  const lastSeenIndex = messages.findIndex(message => message.id === lastSeenMessageId);
  return messages.slice(lastSeenIndex + 1).filter(message =>
    message.senderUid !== currentUid && message.translationStatus === "complete"
  );
}
