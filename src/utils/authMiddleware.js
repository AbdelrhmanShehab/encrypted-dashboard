import { NextResponse } from 'next/server';
import { getAdminAuth, getAdminDb } from '../firebaseAdmin';

// Always read authoritative roles so demotions take effect immediately.
export async function verifyAuth(request, allowedRoles = ['admin', 'worker']) {
  const header = request.headers.get('Authorization');
  if (!header?.startsWith('Bearer ') || !header.slice(7).trim()) return NextResponse.json({ error: 'Authentication required' }, { status: 401 });
  try {
    const decoded = await getAdminAuth().verifyIdToken(header.slice(7).trim(), true);
    const snapshot = await getAdminDb().collection('users').doc(decoded.uid).get();
    const profile = snapshot.exists ? snapshot.data() : null;
    if (!profile || profile.status === 'inactive' || !allowedRoles.includes(profile.role)) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
    return { uid: decoded.uid, email: decoded.email || '', name: profile.name || decoded.name || '', role: profile.role };
  } catch (error) {
    console.error('Authentication failed:', error.code || 'verification-error');
    const isExpired = error.code === 'auth/id-token-expired';
    return NextResponse.json({
      error: isExpired ? 'Unauthorized: Token expired' : 'Authentication failed',
      code: error.code?.startsWith('auth/') ? error.code : 'auth/invalid-token',
    }, { status: 401 });
  }
}
