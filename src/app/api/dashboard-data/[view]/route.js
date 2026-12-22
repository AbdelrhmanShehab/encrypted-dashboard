import { NextResponse } from 'next/server';
import { FieldPath } from 'firebase-admin/firestore';
import { getAdminDb } from '../../../../firebaseAdmin';
import { verifyAuth } from '../../../../utils/authMiddleware';
import { DAY_MS } from '../../../../utils/storeOperations';

const staff = ['admin', 'worker'];
const admin = ['admin'];
const views = new Map([
  ['activity', [admin, db => db.collection('activity_logs').orderBy('timestamp', 'desc').limit(100)]],
  ['analytics-users', [admin, db => db.collection('users').select('createdAt')]],
  ['leads', [admin, db => db.collection('leads').orderBy('updatedAt', 'desc')]],
  ['reviews', [admin, db => db.collection('reviews').orderBy('createdAt', 'desc').limit(500)]],
  ['newsletter', [admin, db => db.collection('newsletter').orderBy('subscribedAt', 'desc')]],
  ['product-names', [admin, db => db.collection('products').select('title')]],
  ['product-stats', [admin, db => db.collection('productStats')]],
  ['tracking', [staff, db => db.collection('settings').where(FieldPath.documentId(), '==', 'tracking').select('cartsResetAt', 'productStatsResetAt')]],
  ['presence', [staff, db => db.collection('activePresence').where('lastActive', '>=', new Date(Date.now() - 120000)).limit(500).select('lastActive', 'email', 'path', 'sessionId')]],
  ['recent-carts', [staff, db => db.collection('leads').where('updatedAt', '>=', new Date(Date.now() - DAY_MS)).orderBy('updatedAt', 'desc').select('updatedAt', 'lastCartAt', 'email', 'name', 'sessionId', 'productId', 'intent', 'status', 'event', 'lastActivity', 'isArchived')]],
  ['expenses', [admin, (db, cursor) => {
    const page = db.collection('expenses').orderBy(FieldPath.documentId()).limit(500);
    return cursor ? page.startAfter(cursor) : page;
  }]],
]);

export async function GET(request, { params }) {
  const { view } = await params;
  const config = views.get(view);
  if (!config) return NextResponse.json({ error: 'Unknown dashboard view' }, { status: 404 });
  const [roles, buildQuery] = config;
  const actor = await verifyAuth(request, roles);
  if (actor instanceof NextResponse) return actor;
  const cursor = request.nextUrl.searchParams.get('cursor');
  if (cursor !== null && (view !== 'expenses' || !cursor || cursor.includes('/') || Buffer.byteLength(cursor) > 1500)) {
    return NextResponse.json({ error: 'Invalid cursor' }, { status: 400 });
  }
  try {
    const snapshot = await buildQuery(getAdminDb(), cursor).get();
    const docs = snapshot.docs.map(doc => ({ id: doc.id, data: doc.data() }));
    const nextCursor = view === 'expenses' && docs.length === 500 ? docs.at(-1).id : null;
    return NextResponse.json({ docs, nextCursor }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Dashboard view failed:', view, error.code);
    return NextResponse.json({ error: 'Could not load dashboard data' }, { status: 500 });
  }
}
