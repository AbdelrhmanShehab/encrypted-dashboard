import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../firebaseAdmin';
import { verifyAuth } from '../../../utils/authMiddleware';
import { normalizeOffers } from '../../../utils/storeOffers';

export async function GET(request) {
  const actor = await verifyAuth(request, ['admin', 'worker']);
  if (actor instanceof NextResponse) return actor;
  const db = getAdminDb();
  const [snapshot, products, categories, offers] = await Promise.all([db.collection('offers').where('kind', '==', 'promo').get(), db.collection('products').get(), db.collection('categories').get(), db.collection('settings').doc('offers').get()]);
  return NextResponse.json({ reviewPercent: normalizeOffers(offers.data()).reviewReward.percent, codes: snapshot.docs.filter(doc => !doc.data().deletedAt).map(doc => ({ ...doc.data(), code: doc.id })), products: products.docs.map(doc => ({ id: doc.id, name: doc.data().title || doc.id })), categories: categories.docs.map(doc => ({ id: doc.data().slug || doc.id, name: doc.data().name || doc.id })) });
}

export async function POST(request) {
  const actor = await verifyAuth(request, ['admin', 'worker']);
  if (actor instanceof NextResponse) return actor;
  const body = await request.json().catch(() => null);
  if (!body || !/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(body.code || '') || !['all', 'product', 'category'].includes(body.type) || body.type !== 'all' && (typeof body.targetId !== 'string' || !body.targetId.trim() || body.targetId.length > 150 || body.targetId.includes('/')) || typeof body.discountPercentage !== 'number' || !Number.isFinite(body.discountPercentage) || body.discountPercentage <= 0 || body.discountPercentage > 100 || body.maxUses != null && (!Number.isSafeInteger(body.maxUses) || body.maxUses < 1) || body.expiresAt != null && (typeof body.expiresAt !== 'string' || !Number.isFinite(Date.parse(body.expiresAt)) || Date.parse(body.expiresAt) <= Date.now())) {
    return NextResponse.json({ error: 'Enter a valid code, discount, target, future expiry and usage limit.' }, { status: 400 });
  }
  try {
    await getAdminDb().collection('offers').doc(body.code).create({ kind: 'promo', name: body.code, type: body.type, targetId: body.type === 'all' ? null : body.targetId.trim(), discountPercentage: body.discountPercentage, maxUses: body.maxUses ?? null, usedCount: 0, expiresAt: body.expiresAt ?? null, isActive: true, createdBy: actor.uid, createdAt: new Date().toISOString() });
    return NextResponse.json({ success: true }, { status: 201 });
  } catch (error) {
    return NextResponse.json({ error: error.code === 6 || error.code === 'already-exists' ? 'This code already exists. Choose another code.' : 'Could not create promo code.' }, { status: error.code === 6 || error.code === 'already-exists' ? 409 : 500 });
  }
}

export async function PATCH(request) {
  const actor = await verifyAuth(request, ['admin', 'worker']);
  if (actor instanceof NextResponse) return actor;
  const body = await request.json().catch(() => null);
  if (!body || !/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(body.code || '') || body.isActive !== undefined && typeof body.isActive !== 'boolean' || body.maxUses !== undefined && body.maxUses !== null && (!Number.isSafeInteger(body.maxUses) || body.maxUses < 1) || body.expiresAt !== undefined && body.expiresAt !== null && (typeof body.expiresAt !== 'string' || !Number.isFinite(Date.parse(body.expiresAt)) || Date.parse(body.expiresAt) <= Date.now())) return NextResponse.json({ error: 'Invalid promo code update.' }, { status: 400 });
  try {
    await getAdminDb().runTransaction(async transaction => {
      const ref = getAdminDb().collection('offers').doc(body.code);
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists || snapshot.data().kind !== 'promo' || snapshot.data().deletedAt) throw new Error('Missing promo');
      if (body.maxUses != null && body.maxUses < (snapshot.data().usedCount || 0)) throw new Error('Limit below uses');
      const changes = {};
      for (const key of ['isActive', 'expiresAt', 'maxUses']) if (body[key] !== undefined) changes[key] = body[key];
      if (!Object.keys(changes).length) throw new Error('No changes');
      transaction.update(ref, changes);
    });
    return NextResponse.json({ success: true });
  } catch { return NextResponse.json({ error: 'Could not update promo code.' }, { status: 409 }); }
}

export async function DELETE(request) {
  const actor = await verifyAuth(request, ['admin', 'worker']);
  if (actor instanceof NextResponse) return actor;
  const body = await request.json().catch(() => null);
  if (!body || !/^[A-Z0-9][A-Z0-9_-]{2,39}$/.test(body.code || '')) return NextResponse.json({ error: 'Invalid promo code.' }, { status: 400 });
  try {
    const db = getAdminDb();
    const found = await db.runTransaction(async transaction => {
      const ref = db.collection('offers').doc(body.code);
      const snapshot = await transaction.get(ref);
      if (!snapshot.exists || snapshot.data().kind !== 'promo') return false;
      if (!snapshot.data().deletedAt) transaction.update(ref, { isActive: false, deletedAt: new Date().toISOString(), deletedBy: actor.uid });
      return true;
    });
    return found ? NextResponse.json({ success: true }) : NextResponse.json({ error: 'Promo code not found.' }, { status: 404 });
  } catch { return NextResponse.json({ error: 'Could not remove promo code. Please try again.' }, { status: 500 }); }
}
