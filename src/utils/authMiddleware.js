import { NextResponse } from 'next/server';
import { getAdminAuth, getAdminDb } from '../firebaseAdmin';

/**
 * Extracts and verifies the Firebase ID Token from the Authorization header.
 * @param {Request} request 
 * @returns {Promise<{ uid: string, email?: string, name?: string, role?: string } | NextResponse>} Returns the decoded user object, or a NextResponse error.
 */
export async function verifyAuth(request) {
  const authHeader = request.headers.get('Authorization');
  
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    return NextResponse.json({ error: 'Missing or invalid Authorization header' }, { status: 401 });
  }

  const token = authHeader.split('Bearer ')[1];

  try {
    const auth = getAdminAuth();
    const decodedToken = await auth.verifyIdToken(token);
    
    let role = decodedToken.role;
    if (!role) {
      try {
        const db = getAdminDb();
        const userDoc = await db.collection('users').doc(decodedToken.uid).get();
        if (userDoc.exists) {
          role = userDoc.data().role;
        }
      } catch (err) {
        console.error('Error fetching role from Firestore in verifyAuth', err);
      }
    }
    
    return {
      uid: decodedToken.uid,
      email: decodedToken.email,
      name: decodedToken.name || decodedToken.email?.split('@')[0],
      role: role || 'user', // Defaults to 'user' if not found
      raw: decodedToken
    };
  } catch (error) {
    console.error('❌ [Auth Middleware] Token verification failed:', error.message);
    const isExpired = error.code === 'auth/id-token-expired' || error.message?.includes('expired');
    return NextResponse.json({ 
      error: isExpired ? 'Unauthorized: Token expired' : 'Unauthorized: Invalid token',
      code: error.code || (isExpired ? 'auth/id-token-expired' : 'auth/invalid-token')
    }, { status: 401 });
  }
}
