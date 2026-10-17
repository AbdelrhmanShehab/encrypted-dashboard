import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../firebaseAdmin';
import { verifyAuth } from '../../../utils/authMiddleware';
import { getRefundRows, validateRefundPayment } from '../../../utils/storeOperations';

export async function PATCH(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  const data = await request.json().catch(() => null);
  const invalid = validateRefundPayment(data);
  if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
  try {
    const db = getAdminDb();
    const orderRef = db.collection('orders').doc(data.orderId);
    await db.runTransaction(async transaction => {
      const snapshot = await transaction.get(orderRef);
      if (!snapshot.exists) throw new Error('Order not found');
      const order = { ...snapshot.data(), id: snapshot.id };
      if (!getRefundRows([order]).length) throw new Error('This order has no recorded returns');
      if (Number(order.refund?.amount || 0) > data.amount && data.note.trim().length < 3) throw new Error('Add a note explaining the reduction in the recorded refund amount');
      const refund = { status: data.status, amount: data.amount, method: data.method, note: data.note.trim(), updatedAt: new Date(), updatedBy: actor.uid };
      transaction.update(orderRef, { refund, updatedAt: new Date() });
      transaction.set(db.collection('refund_payment_history').doc(), { orderId: data.orderId, previous: order.refund || null, refund, user: actor, timestamp: new Date() });
    });
    return NextResponse.json({ message: 'Refund payment record saved. No money was transferred.' });
  } catch (error) {
    console.error('Refund payment record failed:', error.code || error.message);
    const known = ['Order not found', 'This order has no recorded returns', 'Add a note explaining the reduction in the recorded refund amount'];
    return NextResponse.json({ error: known.includes(error.message) ? error.message : 'Could not save the refund record' }, { status: known.includes(error.message) ? 400 : 500 });
  }
}
