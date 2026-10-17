import { NextResponse } from 'next/server';
import { verifyAuth } from '../../../../utils/authMiddleware';
import { getAdminDb } from '../../../../firebaseAdmin';

export async function GET(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  const params = new URL(request.url).searchParams;
  const id = params.get('id');
  const cursor = params.get('cursor');
  if ([id, cursor].some(value => value && (value.includes('/') || value.length > 1500))) return NextResponse.json({ error: 'Invalid archive or cursor' }, { status: 400 });
  try {
    const archives = getAdminDb().collection('tracking_archives');
    if (!id) {
      let query = archives.orderBy('startedAt', 'desc').limit(30);
      if (cursor) {
        const previous = await archives.doc(cursor).get();
        if (!previous.exists) return NextResponse.json({ error: 'Archive cursor not found' }, { status: 400 });
        query = query.startAfter(previous);
      }
      const page = await query.get();
      return NextResponse.json({ archives: page.docs.map(item => { const data = item.data(); return { id: item.id, scope: data.scope, status: data.status, archived: data.archived || 0, startedAt: data.startedAt?.toDate?.().toISOString() || null }; }), nextCursor: page.size === 30 ? page.docs[page.size - 1].id : null });
    }
    const archive = archives.doc(id);
    if (!(await archive.get()).exists) return NextResponse.json({ error: 'Archive not found' }, { status: 404 });
    let query = archive.collection('documents').orderBy('__name__').limit(100);
    if (cursor) query = query.startAfter(cursor);
    const page = await query.get();
    return NextResponse.json({ documents: page.docs.map(item => ({ id: item.id, ...item.data() })), nextCursor: page.size === 100 ? page.docs[page.size - 1].id : null });
  } catch (error) {
    console.error('Archive read failed:', error.code || error.message);
    return NextResponse.json({ error: 'Could not load archives' }, { status: 500 });
  }
}
