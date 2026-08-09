# DIMS

DIMS is a private mobile-first chat for exactly one English speaker and one Korean speaker. It uses Firebase Spark for anonymous identity, realtime Firestore data, offline persistence, and FCM; Vercel Hobby hosts the vanilla PWA, trusted Node.js API, and private media; OpenAI performs server-side translation and voice-note transcription.

## Architecture

```text
Browser (Vercel static PWA)
  ├─ Firebase Anonymous Auth
  ├─ Firestore realtime/offline message UI
  └─ Authenticated same-origin /api calls

Vercel Node Functions
  ├─ verify Firebase ID token
  ├─ create profile/public DIMS ID
  ├─ pair/disconnect users transactionally
  ├─ claim/translate/retry messages idempotently
  ├─ authorize private Vercel Blob uploads/downloads
  ├─ transcribe and translate voice notes
  └─ register tokens and send FCM notifications
```

Messages are created directly in Firestore as `pending`, so they render immediately and can queue offline. Once Firestore confirms a pending write, either participant asks `/api/messages` to process it. A claim ID and expiring lease prevent duplicate translations and recover interrupted Vercel invocations.

## Firestore data

```text
users/{uid}                         owner-readable private profile
users/{uid}/devices/{tokenHash}     Admin SDK only; FCM token
publicIds/{DIMS-ID}                 Admin SDK only; public-ID lookup
rooms/{roomId}                      exactly two participants/languages
rooms/{roomId}/messages/{messageId} source, reply, translation state/timestamps
rateLimits/{uid_minute}             Admin SDK only; OpenAI abuse protection
```

If the Firebase project is shared with another app, merge `firestore.rules` with that app's existing rules before deployment. Deploying a rules file replaces the database's whole ruleset.

## Required configuration

Firebase Console:

1. Enable Authentication → Anonymous.
2. Create Firestore in Native mode and remain on Spark.
3. Add the Vercel hostname under Authentication → Authorized domains.
4. For push, generate a Cloud Messaging Web Push certificate and place its public VAPID key in `config.js`.

The public Firebase Web config must match in both `config.js` and `sw.js`.

Vercel environment variables:

```dotenv
FIREBASE_SERVICE_ACCOUNT_BASE64=<base64 of dedicated service-account JSON>
OPENAI_API_KEY=<server-only OpenAI key>
OPENAI_MODEL=gpt-4.1-mini
OPENAI_TRANSCRIPTION_MODEL=gpt-4o-mini-transcribe
BLOB_READ_WRITE_TOKEN=<added automatically when the Blob store is connected>
```

Add the OpenAI and Firebase values to both `production` and `development`. Connect the private `dims-media` Blob store to both environments so Vercel adds its token automatically. Never use a `VITE_` prefix, commit `.env.local`, or put these values in browser code.

```sh
npx vercel env add FIREBASE_SERVICE_ACCOUNT_BASE64 production
npx vercel env add OPENAI_API_KEY production
npx vercel env add OPENAI_MODEL production
npx vercel env add OPENAI_TRANSCRIPTION_MODEL production
npx vercel env add FIREBASE_SERVICE_ACCOUNT_BASE64 development
npx vercel env add OPENAI_API_KEY development
npx vercel env add OPENAI_MODEL development
npx vercel env add OPENAI_TRANSCRIPTION_MODEL development
npx vercel env pull .env.local --environment=development
```

## Local development

```sh
npm install
npx vercel link
npx vercel env pull .env.local --environment=development
npx vercel dev --listen 8080
```

Open `http://localhost:8080`. This starts both the frontend and the `/api` functions. Run that Vercel command directly—Vercel CLI rejects being launched from an npm `dev` script. `npm run dev:frontend` is only for frontend work and does not provide the API.

## Validate and deploy

Deploy only Firestore configuration to Firebase—never Functions or Hosting:

```sh
npm run check
npx firebase deploy --only firestore:rules,firestore:indexes
```

Deploy the complete app and API to Vercel:

```sh
npx vercel deploy
npx vercel deploy --prod
```

The Vercel Hobby plan is intended for personal/non-commercial projects. If its included allowance is exhausted, availability can pause; Firebase Spark rejects over-quota operations rather than switching this project to Blaze. OpenAI remains the paid usage component.

## Tests

```sh
npm test
npm run check
npm run test:rules
```

The rule integration suite requires Java for the Firestore emulator. Unit and architecture tests cover public IDs, pairing, deterministic rooms, translation parsing/context, claim leases, retry decisions, API method/auth rejection, browser secret isolation, sender authorization assumptions, ordering, replies, and Firebase configuration parity.

## Two-phone push test

1. Deploy Firestore rules and Vercel production.
2. Install/open the HTTPS Vercel URL on both phones. iOS Web Push requires adding the PWA to the Home Screen.
3. Choose opposite languages and pair using the displayed DIMS IDs.
4. Enable notifications in Settings on both devices.
5. Background Phone B and send from Phone A. Verify the translated preview and notification click.
6. Keep B visible and send again; DIMS should show an in-app toast without a duplicate system notification.
