import { updateOrder } from '../../../utils/orderUpdates.js';
import { createCheckout } from '../../../utils/checkoutService.js';
import { CheckoutError } from '../../../utils/checkoutValidation.js';
import { NextResponse } from 'next/server';
import { getAdminDb, getAdminAuth } from '../../../firebaseAdmin';
import { sendOrderConfirmationEmail, sendOrderStatusUpdateEmail, sendPaymentConfirmationEmail } from '../../../utils/emailService';
import { verifyAuth } from '../../../utils/authMiddleware';

export async function POST(request) {
  let body;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid checkout details.' }, { status: 400 }); }
  try {
    let identity = null;
    const header = request.headers.get('Authorization');
    if (header) {
      try { identity = await getAdminAuth().verifyIdToken(header.replace(/^Bearer /, ''), true); }
      catch { return NextResponse.json({ error: 'Please sign in again.' }, { status: 401 }); }
    }
    const result = await createCheckout(getAdminDb(), body, request.headers.get('Idempotency-Key'), identity);
    if (!result.duplicate) {
      try { await sendOrderConfirmationEmail(result.order); } catch (error) { console.error('Order email failed:', error.code || 'send-error'); }
    }
    return NextResponse.json({ orderId: result.orderId, duplicate: result.duplicate }, { status: result.duplicate ? 200 : 201 });
  } catch (error) {
    if (error instanceof CheckoutError) return NextResponse.json({ error: error.message, fields: error.fields }, { status: error.status });
    console.error('Checkout creation failed:', error.code || 'server-error');
    return NextResponse.json({ error: 'Could not place your order. Please try again using the same checkout reference.' }, { status: 500 });
  }
}

export async function PATCH(request) {
  const actor = await verifyAuth(request, ['admin', 'worker']);
  if (actor instanceof NextResponse) return actor;
  let body;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  try {
    const result = await updateOrder(getAdminDb(), body);
    if (result.status !== result.before.status) {
      try { await sendOrderStatusUpdateEmail({ ...result.before, id: body.orderId, status: result.status }); } catch (error) { console.error('Status email failed:', error.code || 'send-error'); }
    }
    if (body.paymentPaid === true && !result.before.payment?.paid) {
      try { await sendPaymentConfirmationEmail({ ...result.before, id: body.orderId }); } catch (error) { console.error('Payment email failed:', error.code || 'send-error'); }
    }
    try { await getAdminDb().collection('activity_logs').add({ action: body.action === 'partial_return' ? 'Partial Return' : 'Updated Order', details: result.messages.join('. '), user: { uid: actor.uid, email: actor.email || '' }, timestamp: new Date(), orderId: body.orderId }); } catch (error) { console.error('Order audit failed:', error.code || 'log-error'); }
    return NextResponse.json({ message: result.messages.join('. ') || 'Order saved.' });
  } catch (error) {
    if (error instanceof CheckoutError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Order update failed:', error.code || 'server-error');
    return NextResponse.json({ error: 'Could not update the order.' }, { status: 500 });
  }
}

export async function DELETE(request) {
  const authUser = await verifyAuth(request, ['admin', 'worker']);
  if (authUser instanceof NextResponse) return authUser;

  // Authorization check: Admin only
  if (!authUser || authUser.role !== 'admin') {
    return NextResponse.json(
      { error: 'Forbidden: Admin authorization required to delete orders' },
      { status: 403 }
    );
  }

  try {
    const { orderId } = await request.json();

    if (!orderId) {
      return NextResponse.json({ error: 'Missing orderId' }, { status: 400 });
    }

    const db = getAdminDb();
    const orderRef = db.collection('orders').doc(orderId);
    const orderSnap = await orderRef.get();

    if (!orderSnap.exists) {
      return NextResponse.json({ error: 'Order not found' }, { status: 404 });
    }

    const orderData = orderSnap.data();

    // Protect delivered orders
    if (orderData.status === 'delivered') {
      return NextResponse.json(
        { error: 'Cannot delete a delivered order. Financial records are completed.' },
        { status: 403 }
      );
    }

    // Protect active orders (pending, confirmed, shipped) so inventory history is not lost
    if (['pending', 'confirmed', 'shipped'].includes(orderData.status)) {
      return NextResponse.json(
        {
          error: `Cannot delete active order with status '${orderData.status}'. Please cancel the order first so inventory is safely restored.`,
        },
        { status: 400 }
      );
    }

    // Permanent delete only permitted for cancelled or payment_rejected orders (inventory already restored)
    await orderRef.delete();

    // Log Activity
    if (authUser) {
      try {
        await db.collection('activity_logs').add({
          action: 'Deleted Order',
          details: `Permanently deleted order #${orderId.slice(0, 6).toUpperCase()}.`,
          user: {
            uid: authUser.uid,
            email: authUser.email,
            name: authUser.name || "Admin",
          },
          timestamp: new Date()
        });
      } catch (logError) {
        console.error('❌ [API/Orders] Logging deletion failed:', logError);
      }
    }

    return NextResponse.json({ message: 'Order archived successfully' });

  } catch (error) {
    console.error('❌ [API/Orders] DELETE Error:', error);
    return NextResponse.json({ error: 'Failed to archive order' }, { status: 500 });
  }
}
