import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../../firebaseAdmin';
import { verifyAuth } from '../../../../utils/authMiddleware';
import { sendSpecialOfferEmail } from '../../../../utils/emailService';
import { createHash } from 'node:crypto';

export async function POST(request) {
  const actor = await verifyAuth(request, ['admin', 'worker']);
  if (actor instanceof NextResponse) return actor;
  const data = await request.json().catch(() => null);
  if (!data || typeof data.email !== 'string' || data.email.length > 254 || !/^[^\s@<>,;:"\\]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/.test(data.email) || typeof data.productId !== 'string' || !data.productId || data.productId.length > 150 || data.productId.includes('/') || typeof data.discount !== 'number' || !Number.isFinite(data.discount) || data.discount <= 0 || data.discount > 100 || (data.leadId != null && (typeof data.leadId !== 'string' || !data.leadId || data.leadId.length > 1000 || data.leadId.includes('/')))) {
    return NextResponse.json({ error: 'Invalid email, product, discount, or lead ID' }, { status: 400 });
  }
  try {
    const db = getAdminDb();
    const email = data.email.trim().toLowerCase();
    const leadRef = db.collection('leads').doc(data.leadId || `${data.email}_${data.productId}`);
    const [product, lead] = await Promise.all([db.collection('products').doc(data.productId).get(), leadRef.get()]);
    if (!product.exists || !lead.exists || String(lead.data().email).toLowerCase() !== email || lead.data().productId !== data.productId) {
      return NextResponse.json({ error: 'Matching product and lead required' }, { status: 400 });
    }
    const originalPrice = Number(product.data().price);
    if (!Number.isFinite(originalPrice) || originalPrice < 0) return NextResponse.json({ error: 'Invalid product price' }, { status: 400 });
    const newPrice = Math.round(originalPrice * (1 - data.discount / 100));
    // Firestore transactions enforce limits across server instances and concurrent calls.
    const now = Date.now();
    const recipientKey = createHash('sha256').update(email).digest('hex');
    const limits = [
      { id: 'offers-global', max: 100, window: 3600000 },
      { id: `offers-user-${actor.uid}`, max: 20, window: 3600000 },
      { id: `offers-recipient-${recipientKey}`, max: 1, window: 600000 },
    ];
    const permitted = await db.runTransaction(async transaction => {
      const refs = limits.map(limit => db.collection('_rateLimits').doc(limit.id));
      const snapshots = await Promise.all(refs.map(ref => transaction.get(ref)));
      const states = snapshots.map((snapshot, i) => {
        const previous = snapshot.data();
        return previous && previous.resetAt > now ? previous : { count: 0, resetAt: now + limits[i].window };
      });
      if (states.some((state, i) => state.count >= limits[i].max)) return false;
      states.forEach((state, i) => transaction.set(refs[i], { count: state.count + 1, resetAt: state.resetAt }));
      return true;
    });
    if (!permitted) return NextResponse.json({ error: 'Offer limit reached. Try again later.' }, { status: 429, headers: { 'Retry-After': '600' } });
    const escape = value => String(value).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]));
    const offer = db.collection('offers').doc();
    await offer.create({ name: offer.id, type: 'product', targetId: data.productId, targetName: product.data().title || 'Product', discountPercentage: data.discount, isPersonal: true, personalEmail: email, isActive: true, createdAt: new Date(), createdBy: actor.uid });
    try {
      await sendSpecialOfferEmail({ email, productName: escape(product.data().title || 'Product'), discount: data.discount, newPrice, originalPrice, couponCode: offer.id });
    } catch (error) {
      await offer.update({ isActive: false, deliveryFailed: true });
      throw error;
    }
    await leadRef.update({ status: 'offered', lastOffer: { offerId: offer.id, discount: data.discount, newPrice, originalPrice, sentAt: new Date() }, updatedAt: new Date() });
    await db.collection('activity_logs').add({ action: 'Sent Special Offer', user: actor, details: `Sent ${data.discount}% offer for ${data.productId}`, timestamp: new Date() });
    return NextResponse.json({ message: 'Offer sent successfully' });
  } catch (error) {
    console.error('Offer failed:', error.code || error.message);
    return NextResponse.json({ error: 'Failed to send offer' }, { status: 500 });
  }
}
