import { getApps, initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

import { firebaseCredentialOptions } from './utils/firebaseCredentials.js';

const initAdmin = () => {
  if (typeof window !== 'undefined') throw new Error('Firebase Admin is server-only');
  if (getApps().length > 0) return getApps()[0];
  const credentials = firebaseCredentialOptions(process.env);
  try { return initializeApp({ credential: cert(credentials) }); }
  catch { throw Object.assign(new Error('Firebase Admin credentials are invalid'), { code: 'STORE_FIREBASE_CONFIGURATION' }); }
};

// Never fall back to unsigned JWT decoding or browser database credentials.
export const getAdminAuth = () => getAuth(initAdmin());
export const getAdminDb = () => getFirestore(initAdmin());
