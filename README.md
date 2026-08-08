# DIMS

DIMS is a mobile-first Korean ↔ English conversation translator. It detects the language of each message, translates into the other language with OpenAI, and preserves conversational tone, politeness, and nuance.

## Features

- Automatic Korean/English detection
- Context-aware translation using a small window of recent turns
- Color-coded originals and translations
- Copy, text-to-speech, marking, and a full-screen handoff view
- Optional on-device conversation history
- Installable PWA with an offline app shell

## Run locally

```powershell
npm run dev
```

Then open `http://127.0.0.1:8080`.

## Validate

```powershell
npm run check
```

## API key note

This personal browser-only app stores the key in the current browser's local storage and sends requests directly to OpenAI. The key is never committed to this repository. OpenAI recommends keeping API keys on a backend rather than in client-side apps; use a dedicated, budget-limited key and remove it from shared or lost devices.
