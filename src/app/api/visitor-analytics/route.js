import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../firebaseAdmin';
import { verifyAuth } from '../../../utils/authMiddleware';
import { summarizeVisitors } from '../../../utils/visitorAnalytics';

const limit = 2000;
const dayMs = 24 * 60 * 60 * 1000;

export async function GET(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  const days = Number(new URL(request.url).searchParams.get('days') || 7);
  if (![7, 30].includes(days)) return NextResponse.json({ error: 'Invalid reporting period.' }, { status: 400 });

  try {
    const db = getAdminDb();
    const now = Date.now();
    const from = now - days * dayMs;
    const firstDay = Math.floor(now / dayMs) - days + 1;
    const [sessionRecords, orderRecords, catalog, dailyRecords] = await Promise.all([
      db.collection('visitorJourneys').where('startedAt', '>=', from).orderBy('startedAt', 'desc').limit(limit + 1).get(),
      db.collection('orders').where('createdAt', '>=', new Date(from)).orderBy('createdAt', 'desc')
        .select('items', 'isManual', 'source', 'isArchived', 'status').limit(limit + 1).get(),
      db.collection('products').select('title').get(),
      db.collection('visitorDailyCounts').where('day', '>=', firstDay)
        .select('page_view', 'product_view', 'add_to_cart', 'checkout_started').get(),
    ]);
    const sessions = sessionRecords.docs.slice(0, limit)
      .map(doc => ({ ...doc.data(), id: doc.id }))
      .filter(session => Array.isArray(session.events));
    const summary = summarizeVisitors(sessions, orderRecords.docs.slice(0, limit).map(doc => doc.data()), now);
    const totals = { page_view: 0, product_view: 0, add_to_cart: 0, checkout_started: 0 };
    for (const doc of dailyRecords.docs) {
      const counts = doc.data();
      for (const key of Object.keys(totals)) {
        if (Number.isSafeInteger(counts[key]) && counts[key] > 0) totals[key] += counts[key];
      }
    }
    const productNames = Object.fromEntries(catalog.docs.map(doc => [doc.id, doc.get('title') || doc.id]));
    const projectId = process.env.NEXT_PUBLIC_CLARITY_PROJECT_ID?.trim();
    return NextResponse.json({
      ...summary,
      totals,
      journeys: summary.journeys.slice(0, 150),
      journeyCount: summary.journeys.length,
      productNames,
      clarityUrl: /^[a-z0-9]{5,20}$/i.test(projectId || '') ? 'https://clarity.microsoft.com/projects/view/' + projectId + '/recordings' : null,
      limited: sessionRecords.size > limit || orderRecords.size > limit,
    }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Visitor Analytics could not load:', error.code);
    return NextResponse.json({ error: 'Could not load visitor analytics.' }, { status: 500 });
  }
}
