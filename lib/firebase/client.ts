'use client';

import { initializeApp, getApps, getApp, type FirebaseApp } from 'firebase/app';
import {
  getAuth,
  createUserWithEmailAndPassword,
  signInWithEmailAndPassword,
  signOut,
  sendEmailVerification,
  sendPasswordResetEmail,
  updateProfile,
  onIdTokenChanged,
  EmailAuthProvider,
  reauthenticateWithCredential,
  type Auth,
  type User,
} from 'firebase/auth';
import { isFirebaseClientConfigured } from '@/lib/env';

let cachedApp: FirebaseApp | null = null;
let cachedAuth: Auth | null = null;

function cleanVal(val?: string): string | undefined {
  const cleaned = (val || '').replace(/^["']|["']$/g, '').trim();
  return cleaned || undefined;
}

function getFirebaseConfig() {
  const projectId = cleanVal(process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID);
  const authDomain =
    cleanVal(process.env.NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN) ||
    (projectId ? `${projectId}.firebaseapp.com` : undefined);
  const storageBucket =
    cleanVal(process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET) ||
    (projectId ? `${projectId}.firebasestorage.app` : undefined);

  return {
    apiKey: cleanVal(process.env.NEXT_PUBLIC_FIREBASE_API_KEY),
    authDomain,
    projectId,
    storageBucket,
    messagingSenderId: cleanVal(process.env.NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID),
    appId: cleanVal(process.env.NEXT_PUBLIC_FIREBASE_APP_ID),
  };
}

export function getFirebaseAuth(): Auth | null {
  if (typeof window === 'undefined') return null;
  if (!isFirebaseClientConfigured()) return null;

  if (!cachedApp) {
    cachedApp = getApps().length > 0 ? getApp() : initializeApp(getFirebaseConfig());
  }
  if (!cachedAuth) {
    cachedAuth = getAuth(cachedApp);
  }
  return cachedAuth;
}

export async function getFirebaseIdToken(forceRefresh = false): Promise<string | null> {
  const auth = getFirebaseAuth();
  if (!auth?.currentUser) return null;
  try {
    return await auth.currentUser.getIdToken(forceRefresh);
  } catch {
    return null;
  }
}

export async function registerWithEmail(params: {
  email: string;
  password: string;
  fullName: string;
}) {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error('Sign-in service is currently unavailable. Please contact an administrator.');
  }
  const cred = await createUserWithEmailAndPassword(auth, params.email, params.password);
  if (params.fullName.trim()) {
    await updateProfile(cred.user, { displayName: params.fullName.trim() });
  }
  await sendEmailVerification(cred.user);
  return cred.user;
}

export async function loginWithEmail(email: string, password: string) {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error('Sign-in service is currently unavailable. Please contact an administrator.');
  }
  const cred = await signInWithEmailAndPassword(auth, email, password);
  return cred.user;
}

export async function logoutFirebase() {
  const auth = getFirebaseAuth();
  if (!auth) return;
  await signOut(auth);
}

export async function resendVerificationEmail() {
  const auth = getFirebaseAuth();
  if (!auth?.currentUser) {
    throw new Error('No active user session found.');
  }
  await sendEmailVerification(auth.currentUser);
}

export async function reloadCurrentUser(): Promise<User | null> {
  const auth = getFirebaseAuth();
  if (!auth?.currentUser) return null;
  await auth.currentUser.reload();
  await auth.currentUser.getIdToken(true);
  return auth.currentUser;
}

export async function sendPasswordReset(email: string) {
  const auth = getFirebaseAuth();
  if (!auth) {
    throw new Error('Sign-in service is currently unavailable. Please contact an administrator.');
  }
  await sendPasswordResetEmail(auth, email);
}

export function subscribeToAuthToken(callback: (user: User | null) => void) {
  const auth = getFirebaseAuth();
  if (!auth) {
    callback(null);
    return () => {};
  }
  return onIdTokenChanged(auth, callback);
}

export async function reauthenticateCurrentUserWithPassword(password: string): Promise<string> {
  const auth = getFirebaseAuth();
  const user = auth?.currentUser;
  if (!user || !user.email) {
    throw new Error('No active email/password session found. Please sign in again.');
  }
  const credential = EmailAuthProvider.credential(user.email, password);
  await reauthenticateWithCredential(user, credential);
  return await user.getIdToken(true);
}
