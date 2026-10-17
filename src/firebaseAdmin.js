import { getApps, initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

const initAdmin = () => {
  if (typeof window !== 'undefined') throw new Error('Firebase Admin is server-only');
  if (getApps().length > 0) return getApps()[0];
  const projectId = process.env.FIREBASE_PROJECT_ID;
  const clientEmail = process.env.FIREBASE_CLIENT_EMAIL;
  const privateKey = process.env.FIREBASE_PRIVATE_KEY?.replace(/^"|"$/g, '').replace(/\\n/g, '\n');
  if (!projectId || !clientEmail || !privateKey) {
    throw new Error('Missing Firebase Admin credentials. Configure FIREBASE_PROJECT_ID, FIREBASE_CLIENT_EMAIL and FIREBASE_PRIVATE_KEY.');
  }
  return initializeApp({ credential: cert({ projectId, clientEmail, privateKey }) });
};

// Never fall back to unsigned JWT decoding or browser database credentials.
export const getAdminAuth = () => getAuth(initAdmin());
export const getAdminDb = () => getFirestore(initAdmin());
