import { getApp, getApps, initializeApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

// In-memory Telegram verified session token (never stored in localStorage)
let telegramBearerToken: string | null = null;

export function setTelegramSessionToken(token: string | null) {
  telegramBearerToken = token;
}

export function getTelegramSessionToken(): string | null {
  return telegramBearerToken;
}

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);

export const logOut = async () => {
  telegramBearerToken = null;
  await signOut(auth);
};

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  try {
    const ref = localStorage.getItem('um_ref');
    if (ref && !headers.has('x-referral-code')) {
      headers.set('x-referral-code', ref);
    }
  } catch {
    // Ignore storage access errors
  }

  if (telegramBearerToken) {
    headers.set('Authorization', `Bearer ${telegramBearerToken}`);
    return fetch(input, { ...init, headers });
  }

  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('Authentication required');
  }
  const token = await user.getIdToken();
  headers.set('Authorization', `Bearer ${token}`);
  return fetch(input, { ...init, headers });
}
