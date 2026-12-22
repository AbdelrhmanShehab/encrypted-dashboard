import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../firebaseAdmin';
import { verifyAuth } from '../../../utils/authMiddleware';
import { highestDiscount, normalizeOffers, offersError } from '../../../utils/storeOffers';

export async function GET(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  try {
    const db = getAdminDb();
    const [saved, products] = await Promise.all([db.collection('settings').doc('offers').get(), db.collection('products').get()]);
    return NextResponse.json({ offers: normalizeOffers(saved.data()), highestDiscount: highestDiscount(products.docs.map(doc => doc.data())) }, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Store offers read failed:', error.code);
    return NextResponse.json({ error: 'Could not load the store offers.' }, { status: 500 });
  }
}

export async function PUT(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  const body = await request.json().catch(() => null);
  const invalid = offersError(body);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  try {
    const db = getAdminDb();
    const offers = normalizeOffers(body);
    await db.collection('settings').doc('offers').set({ ...offers, updatedAt: new Date(), updatedBy: actor.uid });
    await db.collection('activity_logs').add({ action: 'Updated Store Offers', details: 'Free shipping, review reward and homepage discount', user: actor, timestamp: new Date() }).catch(error => console.error('Offer log failed:', error.code));
    return NextResponse.json({ offers });
  } catch (error) {
    console.error('Store offers update failed:', error.code);
    return NextResponse.json({ error: 'Could not save the store offers.' }, { status: 500 });
  }
}
