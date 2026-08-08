# DIMS

DIMS is a private, mobile-first conversation for one English speaker and one Korean speaker. Both phones share the same messages while each person writes and reads in their own language.

## How it works

- Sign into the same Firebase email/password account on both phones.
- Choose **English** on one phone and **한국어** on the other.
- Add an OpenAI API key locally on each phone. It is never stored in Firebase.
- Add a different translation-style preference for the English and Korean sides when needed.
- Messages appear in realtime through a Firestore listener. A message is stored first, then updated with its translation.
- Swipe a message to reply. Press and hold one of your own messages to delete it for everyone.

## Firebase setup

1. In Firebase Authentication, enable the **Email/Password** provider.
2. Create the shared user in Authentication, then use those credentials on both phones.
3. Create a Firestore database.
4. Merge and deploy [`firestore.rules`](./firestore.rules). The included rules allow the shared authenticated account to read, create, update, and delete its own DIMS messages.

This project uses the Firebase web configuration for `weight-track-app-e0e2c`. If that Firebase project already has other collections, merge the DIMS match block into the existing rules instead of replacing unrelated rules.

## Run locally

```powershell
npm run dev
```

Open `http://127.0.0.1:8080`. Firebase Auth requires this host to be present in Authentication → Settings → Authorized domains.

## Validate and build

```powershell
npm run check
```

The production-ready static output is written to `dist/`.

## OpenAI key note

This is a client-only personal app, so the OpenAI key is sent directly from the browser and saved only in that device's local storage. For a public or untrusted deployment, put the OpenAI request behind a server you control so users cannot inspect or reuse the key.
