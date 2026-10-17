import { NextResponse } from 'next/server';
import { verifyAuth } from '../../../../utils/authMiddleware';
import { getAdminDb } from '../../../../firebaseAdmin';
import { archiveTracking } from '../../../../utils/archiveTracking';

export const maxDuration = 300;

export async function POST(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  const body = await request.json().catch(() => null);
  if (!body || !['carts', 'statistics'].includes(body.scope)) return NextResponse.json({ error: 'Choose carts or statistics' }, { status: 400 });
  try {
    return NextResponse.json(await archiveTracking(getAdminDb(), body.scope, actor));
  } catch (error) {
    console.error('Tracking archive failed:', error.code || error.message);
    return NextResponse.json({ error: 'Archive did not complete. Check the archive history before retrying.' }, { status: 500 });
  }
}
