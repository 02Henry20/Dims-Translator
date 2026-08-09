# DIMS

DIMS is a private, mobile-first chat for exactly one English speaker and one Korean speaker. Each phone silently receives an anonymous Firebase identity and a shareable public ID. Pair once, then reopen directly into the same realtime conversation.

## Architecture

- The static PWA uses Firebase Anonymous Auth, Firestore realtime listeners, offline persistence, and FCM Web Push.
- Callable Cloud Functions exclusively create profiles/public IDs, update preferences, pair/disconnect users, retry translations, and register private device tokens.
- A Firestore trigger independently claims each pending message, loads recent context, calls OpenAI, updates that same message, and notifies only the recipient.
- Firestore rules let clients read only their own profile and active room. Clients may create a strictly shaped `pending` message as themselves or delete their own message; backend fields cannot be changed by clients.

## Firestore data model

```text
users/{uid}                         private profile (owner-readable)
users/{uid}/devices/{tokenHash}     Admin SDK only; raw FCM token
publicIds/{DIMS-ID}                 Admin SDK only; public-ID → UID lookup
rooms/{deterministicRoomId}         exactly two UIDs, languages, active state
rooms/{roomId}/messages/{messageId} source, translation state, reply, timestamps
```

The old `dimsUsers/{uid}/messages` collection is unused. This v2 model intentionally starts clean; delete old prototype data before testing if it is no longer needed.

## One-time Firebase setup

1. Select the Firebase project and upgrade it to the Blaze plan (Cloud Functions and outbound OpenAI requests require billing).
2. Authentication → Sign-in method: enable **Anonymous**. Email/password is not used.
3. Create/enable Firestore in Native mode.
4. Cloud Messaging → Web configuration: create a Web Push certificate. Copy its public VAPID key into `vapidPublicKey` in [`config.js`](./config.js). This key is public and safe in the browser.
5. Ensure Cloud Messaging API, Cloud Functions, Cloud Build, Artifact Registry, and Secret Manager are enabled when Firebase prompts for them.
6. Authentication → Settings → Authorized domains: add each development/production hostname.
7. Install Firebase CLI and authenticate: `npm install`, then `npx firebase login` and `npx firebase use <project-id>`.

The Firebase web config in `config.js` and `sw.js` currently targets `weight-track-app-e0e2c`. If using a different project, replace the public web config in both files.

## Backend configuration and deployment

Install function dependencies and create the OpenAI secret:

```sh
npm --prefix functions install
npx firebase functions:secrets:set OPENAI_API_KEY
```

Set the server-only model parameter in `functions/.env.<project-id>`:

```dotenv
OPENAI_MODEL=gpt-5-mini
```

Do not prefix this with `VITE_` or place it in frontend files. Deploy the trusted backend and rules:

```sh
npx firebase deploy --only functions,firestore:rules,firestore:indexes
```

## Frontend development and deployment

```sh
npm run dev
npm run check
npx firebase deploy --only hosting
```

`npm run build` writes the static site to `dist/`. Cloud Functions are deliberately excluded from that browser bundle.

## Tests

```sh
npm test
npm run test:rules
npm run check
```

`test:rules` starts the Firestore emulator and verifies participant isolation, sender spoofing prevention, protected translation fields, and sender-only deletion. Backend unit tests cover public IDs, pairing, deterministic rooms, transitions/retry behavior, recent context, structured parsing, reply metadata, ordering, and notification recipient selection.

## Two-phone push test

1. Deploy functions, rules, and Hosting over HTTPS. iPhone/iPad Web Push requires installing the PWA to the Home Screen; Android Chrome can use the installed PWA or browser site.
2. Open DIMS on both phones, choose opposite languages, and exchange the displayed DIMS IDs to pair.
3. Open Settings on each phone and tap **Enable notifications**. Grant the OS/browser permission.
4. Put Phone B in the background, send from Phone A, and confirm B receives the translated preview. Tap it to focus/open DIMS.
5. Repeat in the other direction. Then keep B visibly open and send again: the app should show an in-app toast instead of a duplicate system notification.
6. Deny notification permission on one device and confirm realtime chat and translation still work normally.

For debugging, Cloud Functions logs include identity creation, pairing, message translation start/end/failure, push registration, and delivery counts. They never log the OpenAI secret or full provider error payloads.
