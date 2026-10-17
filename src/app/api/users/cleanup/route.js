import { NextResponse } from 'next/server';
import { getAdminAuth, getAdminDb } from '../../../../firebaseAdmin';
import { verifyAuth } from '../../../../utils/authMiddleware';
import { listAllAuthUsers } from '../../../../utils/userAdministration';

export async function POST(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  const data = await request.json().catch(() => null);
  if (!data || (data.preview !== undefined && typeof data.preview !== 'boolean')) return NextResponse.json({ error: 'Expected JSON with optional preview boolean' }, { status: 400 });
  const preview = data.preview !== false;
  if (!preview && (!Array.isArray(data.uids) || data.uids.length > 200 || data.uids.some(uid => typeof uid !== 'string' || !uid || uid.includes('/')))) return NextResponse.json({ error: 'Provide up to 200 reviewed candidate uids' }, { status: 400 });
  try {
    const auth = getAdminAuth();
    const db = getAdminDb();
    const existing = new Set((await listAllAuthUsers(auth)).map(user => user.uid));
    const candidates = [];
    let cursor;
    do {
      let query = db.collection('users').orderBy('__name__').limit(200);
      if (cursor) query = query.startAfter(cursor);
      const page = await query.get();
      page.docs.forEach(doc => { if (!existing.has(doc.id)) candidates.push(doc.id); });
      cursor = page.size === 200 ? page.docs[page.docs.length - 1] : null;
    } while (cursor);
    if (preview) return NextResponse.json({ preview: true, candidateCount: candidates.length, uids: candidates, removedCount: 0 });
    const candidateSet = new Set(candidates);
    const removed = [];
    const batch = db.batch();
    for (const uid of new Set(data.uids)) {
      if (!candidateSet.has(uid) || uid === actor.uid) continue;
      try { await auth.getUser(uid); continue; }
      catch (error) { if (error.code !== 'auth/user-not-found') throw error; }
      const ref = db.collection('users').doc(uid);
      const snapshot = await ref.get();
      if (snapshot.exists) {
        batch.delete(ref, { lastUpdateTime: snapshot.updateTime });
        removed.push(uid);
      }
    }
    if (removed.length) await batch.commit();
    await db.collection('activity_logs').add({ action: 'Cleaned orphan users', user: actor, uids: removed, timestamp: new Date() });
    return NextResponse.json({ preview: false, removedCount: removed.length });
  } catch (error) {
    console.error('User cleanup failed:', error.code || error.message);
    return NextResponse.json({ error: 'Cleanup failed; rerun preview before retrying' }, { status: 500 });
  }
}
