import { NextResponse } from 'next/server';
import { getAdminAuth, getAdminDb } from '../firebaseAdmin';

const invalidSessionCodes = new Set([
  'auth/argument-error', 'auth/invalid-argument', 'auth/invalid-id-token',
  'auth/id-token-expired', 'auth/id-token-revoked', 'auth/user-disabled', 'auth/user-not-found',
]);

// Always read authoritative roles so demotions take effect immediately.
export async function verifyAuth(request, allowedRoles = ['admin', 'worker']) {
  const header = request.headers.get('Authorization');
  if (!header?.startsWith('Bearer ') || !header.slice(7).trim()) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  let decoded;
  try {
    decoded = await getAdminAuth().verifyIdToken(header.slice(7).trim(), true);
  } catch (error) {
    if (!invalidSessionCodes.has(error.code)) return authUnavailable(error);
    const expired = error.code === 'auth/id-token-expired';
    return NextResponse.json({
      error: expired ? 'Your session has expired. Please sign in again.' : 'Your session could not be verified. Please sign in again.',
      code: error.code,
    }, { status: 401 });
  }
  try {
    const snapshot = await getAdminDb().collection('users').doc(decoded.uid).get();
    const profile = snapshot.exists ? snapshot.data() : null;
    if (!profile || profile.status !== 'active' || !allowedRoles.includes(profile.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    return { uid: decoded.uid, email: decoded.email || '', name: profile.name || decoded.name || '', role: profile.role };
  } catch (error) {
    return authUnavailable(error);
  }
}

function authUnavailable(error) {
  console.error('Firebase authentication unavailable:', error.code || 'verification-error', error.configurationIssue || '', error.sdkCode || '');
  return NextResponse.json({
    error: 'The server could not verify your account. Please try again later.',
    code: 'auth/service-unavailable',
  }, { status: 503 });
}
