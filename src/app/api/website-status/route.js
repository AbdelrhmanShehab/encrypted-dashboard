import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../firebaseAdmin';
import { verifyAuth } from '../../../utils/authMiddleware';

async function website(request, update) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  try {
    const ref = getAdminDb().collection('settings').doc('website');
    if (update) {
      const body = await request.json().catch(() => null);
      if (typeof body?.isActive !== 'boolean') return NextResponse.json({ error: 'Invalid website status' }, { status: 400 });
      await ref.set({ isActive: body.isActive }, { merge: true });
      return NextResponse.json({ isActive: body.isActive });
    }
    const snapshot = await ref.get();
    return NextResponse.json({ isActive: snapshot.data()?.isActive ?? true }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Website status failed:', error.code);
    return NextResponse.json({ error: 'Could not access website status' }, { status: 500 });
  }
}

export async function GET(request) {
  return website(request, false);
}

export async function PATCH(request) {
  return website(request, true);
}
