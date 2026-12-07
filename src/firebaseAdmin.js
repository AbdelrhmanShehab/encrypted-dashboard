import { getApps, initializeApp, cert } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import { getFirestore } from 'firebase-admin/firestore';

import { firebaseCredentialOptions, firebaseConfigurationError } from './utils/firebaseCredentials.js';

const initAdmin = () => {
  if (typeof window !== 'undefined') throw new Error('Firebase Admin is server-only');
  if (getApps().length > 0) return getApps()[0];
  const credentials = firebaseCredentialOptions(process.env);
  if (process.env.NEXT_PUBLIC_FIREBASE_PROJECT_ID !== credentials.projectId) {
    throw firebaseConfigurationError('project_mismatch');
  }
  let credential;
  try { credential = cert(credentials); }
  catch (error) { throw firebaseConfigurationError('certificate_configuration', error.code); }
  try { return initializeApp({ credential }); }
  catch (error) { throw firebaseConfigurationError('app_initialization', error.code); }
};

// Never fall back to unsigned JWT decoding or browser database credentials.
export const getAdminAuth = () => getAuth(initAdmin());
export const getAdminDb = () => getFirestore(initAdmin());
