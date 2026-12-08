import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../firebaseAdmin';
import { verifyAuth } from '../../../utils/authMiddleware';

export async function GET(request) {
  const actor = await verifyAuth(request, ['admin', 'worker']);
  if (actor instanceof NextResponse) return actor;
  try {
    const snapshot = await getAdminDb().collection('offers').orderBy('createdAt', 'desc').get();
    const offers = snapshot.docs.filter(doc => doc.get('kind') !== 'promo').map(doc => ({
      id: doc.id,
      name: doc.get('name'),
      type: doc.get('type'),
      targetName: doc.get('targetName'),
      discountPercentage: doc.get('discountPercentage'),
      isActive: doc.get('isActive'),
      createdAt: doc.get('createdAt')?.toDate?.().toISOString() ?? doc.get('createdAt'),
    }));
    return NextResponse.json(offers, { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Catalogue offers read failed:', error.code);
    return NextResponse.json({ error: 'Could not load offers' }, { status: 500 });
  }
}

function validId(value) {
  return typeof value === 'string' && value.trim() === value && value.length > 0 &&
    value !== '.' && value !== '..' && !value.includes('/') && !/^__.*__$/.test(value) &&
    Buffer.byteLength(value) <= 1500;
}

async function changeOffer(request, remove) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  const body = await request.json().catch(() => null);
  const name = typeof body?.name === 'string' ? body.name.trim() : '';
  const type = body?.type;
  const targetId = body?.targetId;
  const discount = body?.discountPercentage;
  if (remove ? !validId(body?.id) : (
    !name || name.length > 200 || !['all', 'product', 'category'].includes(type) ||
    (type !== 'all' && !validId(targetId)) || !Number.isFinite(discount) || discount <= 0 || discount > 100
  )) {
    return NextResponse.json({ error: 'Invalid offer' }, { status: 400 });
  }

  try {
    const db = getAdminDb();
    const offers = db.collection('offers');
    const products = db.collection('products');
    const offer = remove ? offers.doc(body.id) : offers.doc();
    const result = await db.runTransaction(async transaction => {
      const existing = remove ? await transaction.get(offer) : null;
      if (remove && (!existing.exists || existing.get('kind') === 'promo')) {
        return { status: 404, error: 'Catalogue offer not found' };
      }
      const target = !remove && type === 'product' ? await transaction.get(products.doc(targetId)) : null;
      if (target && !target.exists) return { status: 404, error: 'Product not found' };
      const filter = remove ? products.where('offerId', '==', offer.id)
        : type === 'category' ? products.where('category', '==', targetId) : products;
      const matches = target ? [target] : (await transaction.get(filter.limit(499))).docs;
      // Reserve two writes for the offer and its audit record.
      if (matches.length > 498) return { status: 409, error: 'Offer affects too many products for one transaction' };

      const prices = matches.map(product => Number(product.get('originalPrice') ?? product.get('price')));
      if (prices.some(price => !Number.isFinite(price) || price < 0)) {
        return { status: 409, error: 'A matching product has an invalid price' };
      }
      matches.forEach((product, index) => {
        const price = prices[index];
        transaction.update(product.ref, remove
          ? { price, originalPrice: null, offerId: null }
          : { price: Math.round(price * (1 - discount / 100)), originalPrice: price, offerId: offer.id });
      });
      if (remove) transaction.delete(offer);
      else transaction.create(offer, {
        name, type, targetId: type === 'all' ? null : targetId, discountPercentage: discount,
        targetName: target ? target.get('title') || targetId : type === 'category' ? targetId : '',
        isActive: true, isPersonal: false, personalEmail: null, createdAt: new Date(),
      });
      transaction.create(db.collection('activity_logs').doc(), {
        action: remove ? 'Offer Removed' : 'Offer Created',
        details: (remove ? existing.get('name') || offer.id : name) + ' (' + matches.length + ' products)',
        user: actor, timestamp: new Date(),
      });
      return { status: remove ? 200 : 201, id: offer.id };
    });
    const { status, ...payload } = result;
    return NextResponse.json(payload, { status });
  } catch (error) {
    console.error('Catalogue offer update failed:', error.code);
    return NextResponse.json({ error: 'Could not update offer' }, { status: 500 });
  }
}

export async function POST(request) {
  return changeOffer(request, false);
}

export async function DELETE(request) {
  return changeOffer(request, true);
}
