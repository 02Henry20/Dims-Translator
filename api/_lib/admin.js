import { cert, getApp, getApps, initializeApp } from "firebase-admin/app";
import { getAuth } from "firebase-admin/auth";
import { getFirestore } from "firebase-admin/firestore";
import { getMessaging } from "firebase-admin/messaging";

function serviceAccount() {
  const encoded = process.env.FIREBASE_SERVICE_ACCOUNT_BASE64;
  if (!encoded) throw new Error("FIREBASE_SERVICE_ACCOUNT_BASE64 is not configured.");
  try {
    const parsed = JSON.parse(Buffer.from(encoded, "base64").toString("utf8"));
    if (!parsed.project_id || !parsed.client_email || !parsed.private_key) throw new Error("Missing service-account fields.");
    return parsed;
  } catch (error) {
    throw new Error(`FIREBASE_SERVICE_ACCOUNT_BASE64 is invalid: ${error.message}`);
  }
}

export function adminApp() {
  if (getApps().length) return getApp();
  const account = serviceAccount();
  return initializeApp({ credential: cert(account), projectId: account.project_id });
}

export function adminAuth() {
  return getAuth(adminApp());
}

export function adminDb() {
  return getFirestore(adminApp());
}

export function adminMessaging() {
  return getMessaging(adminApp());
}
