import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../firebaseAdmin';
import { verifyAuth } from '../../../utils/authMiddleware';

/** Removes a storefront review and takes its rating out of the product's average. */
export async function DELETE(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  const body = await request.json().catch(() => null);
  if (typeof body?.id !== 'string' || !/^[a-zA-Z0-9_-]{1,150}$/.test(body.id)) {
    return NextResponse.json({ error: 'Invalid review.' }, { status: 400 });
  }
  try {
    const db = getAdminDb();
    const found = await db.runTransaction(async transaction => {
      const ref = db.collection('reviews').doc(body.id);
      const review = await transaction.get(ref);
      if (!review.exists) return false;
      const { productId, rating } = review.data();
      const productRef = db.collection('products').doc(productId);
      const product = await transaction.get(productRef);
      if (product.exists) {
        const count = Number(product.data().reviewCount) || 0;
        const average = Number(product.data().averageRating) || 0;
        const left = Math.max(0, count - 1);
        const total = average * count - Number(rating || 0);
        transaction.update(productRef, { reviewCount: left, averageRating: left ? Math.min(5, Math.max(0, total / left)) : 0 });
      }
      transaction.delete(ref);
      transaction.set(db.collection('activity_logs').doc(), {
        action: 'Deleted Review', details: 'Deleted a review of product ' + productId, user: actor, timestamp: new Date(),
      });
      return true;
    });
    return found ? NextResponse.json({ success: true }) : NextResponse.json({ error: 'Review not found.' }, { status: 404 });
  } catch (error) {
    console.error('Review removal failed:', error.code);
    return NextResponse.json({ error: 'Could not delete the review.' }, { status: 500 });
  }
}
