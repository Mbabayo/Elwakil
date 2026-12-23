import { initializeApp, getApps, getApp } from 'firebase/app';
import { getAuth, GoogleAuthProvider, signInWithPopup, signOut } from 'firebase/auth';
import firebaseConfig from '../../firebase-applet-config.json';

const app = getApps().length ? getApp() : initializeApp(firebaseConfig);
export const auth = getAuth(app);
export const googleAuthProvider = new GoogleAuthProvider();

let inMemoryPortalToken: string | null = null;
const portalListeners = new Set<() => void>();

export function setPortalToken(token: string | null) {
  inMemoryPortalToken = token;
  portalListeners.forEach((fn) => fn());
}

export function getPortalToken(): string | null {
  return inMemoryPortalToken;
}

export function subscribePortalAuth(listener: () => void): () => void {
  portalListeners.add(listener);
  return () => {
    portalListeners.delete(listener);
  };
}

export const signInWithGoogle = () => signInWithPopup(auth, googleAuthProvider);
export const logOut = async () => {
  inMemoryPortalToken = null;
  portalListeners.forEach((fn) => fn());
  if (auth.currentUser) {
    await signOut(auth);
  }
};

export async function getAuthHeader(): Promise<string> {
  if (inMemoryPortalToken) {
    return `Bearer ${inMemoryPortalToken}`;
  }
  await auth.authStateReady();
  const user = auth.currentUser;
  if (!user) {
    throw new Error('User must be signed in.');
  }
  const token = await user.getIdToken();
  return `Bearer ${token}`;
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const authorization = await getAuthHeader();
  const headers = new Headers(init.headers);
  headers.set('Authorization', authorization);
  if (typeof init.body === 'string' && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const method = (init.method ?? 'GET').toUpperCase();
  const isIdempotent = method === 'GET' || method === 'HEAD';

  try {
    return await fetch(input, { ...init, headers, credentials: 'same-origin' });
  } catch (err) {
    if (isIdempotent) {
      await new Promise((r) => setTimeout(r, 450));
      return fetch(input, { ...init, headers, credentials: 'same-origin' });
    }
    throw err;
  }
}

export async function authUpload(url: string, files: FileList | File[], schoolId?: number | null): Promise<Response> {
  const authorization = await getAuthHeader();
  const fd = new FormData();
  Array.from(files).forEach((file) => fd.append('files', file));
  const headers = new Headers();
  headers.set('Authorization', authorization);
  if (schoolId) headers.set('x-school-id', String(schoolId));
  return fetch(url, { method: 'POST', headers, body: fd, credentials: 'same-origin' });
}
