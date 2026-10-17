import { CashInputError } from '../../../../utils/overviewFinance';
import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../../firebaseAdmin';
import { verifyAuth } from '../../../../utils/authMiddleware';
import { addCashEntry, removeOutsideCash } from '../../../../utils/cashLedger';

export async function GET(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  try {
    const db = getAdminDb();
    const cursor = new URL(request.url).searchParams.get('cursor');
    let query = db.collection('cashflow_entries').orderBy('createdAt', 'desc');
    if (cursor) {
      if (!/^[a-zA-Z0-9-]{16,80}$/.test(cursor)) return NextResponse.json({ error: 'Invalid page.' }, { status: 400 });
      const snap = await db.collection('cashflow_entries').doc(cursor).get();
      if (!snap.exists) return NextResponse.json({ error: 'Page not found. Refresh the list.' }, { status: 400 });
      query = query.startAfter(snap);
    }
    const snaps = await query.limit(100).get();
    const entries = snaps.docs.map(snap => { const data = snap.data(); return { id: snap.id, kind: data.kind, amount: data.amount, title: data.title || '', source: data.source || '', isArchived: !!data.isArchived, createdAt: data.createdAt?.toDate?.().toISOString() || null }; });
    return NextResponse.json({ entries, nextCursor: snaps.size === 100 ? snaps.docs.at(-1).id : null }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { console.error('Cash entries read failed:', error); return NextResponse.json({ error: 'Could not load cash entries.' }, { status: 500 }); }
}
async function mutate(request, remove) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  let body;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  try {
    const result = remove ? await removeOutsideCash(getAdminDb(), body?.id, actor) : await addCashEntry(getAdminDb(), body, actor);
    return NextResponse.json(result);
  } catch (error) {
    // Domain validation errors are safe; infrastructure details stay on the server.
    if (error instanceof CashInputError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Cash entry update failed:', error);
    return NextResponse.json({ error: 'Could not save the entry. Please try again.' }, { status: 500 });
  }
}
export const POST = request => mutate(request, false);
export const DELETE = request => mutate(request, true);
