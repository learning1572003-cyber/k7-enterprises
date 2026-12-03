import { initializeApp, getApps } from 'firebase/app';
import type { FirebaseApp } from 'firebase/app';
import { getAuth } from 'firebase/auth';
import type { Auth } from 'firebase/auth';
import { getFirestore } from 'firebase/firestore';
import type { Firestore } from 'firebase/firestore';
import { getStorage } from 'firebase/storage';
import type { FirebaseStorage } from 'firebase/storage';
import { getFunctions } from 'firebase/functions';
import type { Functions } from 'firebase/functions';

const env: Record<string, string | undefined> =
  typeof import.meta !== 'undefined' && (import.meta as any).env ? (import.meta as any).env : {};

// Public Firebase Web App configuration for k7-enterprise (overridable via VITE_FIREBASE_* env vars)
const firebaseConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY || 'AIzaSyCn09wBmW7M7Sh5pOc1rdmfQlKMTJYXWq8',
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN || 'k7-enterprise.firebaseapp.com',
  projectId: env.VITE_FIREBASE_PROJECT_ID || 'k7-enterprise',
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET || 'k7-enterprise.firebasestorage.app',
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID || '155042827877',
  appId: env.VITE_FIREBASE_APP_ID || '1:155042827877:web:869c5e4458a3ca67f0008c',
  measurementId: env.VITE_FIREBASE_MEASUREMENT_ID || 'G-ZS0XXLC1M2'
};

let app: FirebaseApp;
let auth: Auth | null = null;
let db: Firestore | null = null;
let storage: FirebaseStorage | null = null;
let functions: Functions | null = null;
let isLiveFirebase = false;

const isBrowserRuntime = typeof window !== 'undefined';

try {
  if (getApps().length === 0) {
    app = initializeApp(firebaseConfig);
  } else {
    app = getApps()[0];
  }

  // Activate live Firebase in browser builds (or when explicit VITE_FIREBASE_API_KEY is supplied)
  const hasValidApiKey = Boolean(firebaseConfig.apiKey) && !firebaseConfig.apiKey.includes('Demo');
  const shouldConnectLive = hasValidApiKey && (isBrowserRuntime || Boolean(env.VITE_FIREBASE_API_KEY));

  if (shouldConnectLive) {
    auth = getAuth(app);
    db = getFirestore(app);
    storage = getStorage(app);
    functions = getFunctions(app, 'us-central1');
    isLiveFirebase = true;
    console.log('[K7 Enterprise] Connected to production Cloud Firestore & Firebase Auth');
  } else {
    // Graceful offline reactive store mode (e.g. headless Node test runner)
    console.log('[K7 Enterprise] Operating in Local High-Fidelity Reactive Mode (Zero latency & complete offline support)');
  }
} catch (error) {
  console.warn('[K7 Enterprise] Firebase init caught exception, falling back to local storage engine:', error);
}

export { app, auth, db, storage, functions, isLiveFirebase, firebaseConfig };
