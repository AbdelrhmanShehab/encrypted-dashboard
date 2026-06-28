import { NextResponse } from 'next/server';
import { getAdminAuth } from '../firebaseAdmin';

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
    
    return {
      uid: decodedToken.uid,
      email: decodedToken.email,
      name: decodedToken.name || decodedToken.email?.split('@')[0],
      role: decodedToken.role || 'user', // Defaults to 'user' if no custom claims are set
      raw: decodedToken
    };
  } catch (error) {
    console.error('❌ [Auth Middleware] Token verification failed:', error.message);
    return NextResponse.json({ error: 'Unauthorized: Invalid token' }, { status: 401 });
  }
}
