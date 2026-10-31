import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../firebaseAdmin';
import { verifyAuth } from '../../../utils/authMiddleware';
import { homeSections, sectionVisibility } from '../../../utils/home-sections';

export async function GET(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  try {
    const snapshot = await getAdminDb().collection('settings').doc('homepage').get();
    return NextResponse.json({ sections: sectionVisibility(snapshot.data()?.sections) });
  } catch { return NextResponse.json({ error: 'Could not load homepage sections.' }, { status: 500 }); }
}
export async function PATCH(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  const body = await request.json().catch(() => null);
  if (!body || !homeSections.some(section => section.id === body.section) || typeof body.visible !== 'boolean') return NextResponse.json({ error: 'Invalid section or visibility.' }, { status: 400 });
  try {
    await getAdminDb().collection('settings').doc('homepage').set({ sections: { [body.section]: body.visible }, updatedAt: new Date().toISOString(), updatedBy: actor.uid }, { merge: true });
    return NextResponse.json({ success: true });
  } catch { return NextResponse.json({ error: 'Could not save visibility. Please try again.' }, { status: 500 }); }
}
