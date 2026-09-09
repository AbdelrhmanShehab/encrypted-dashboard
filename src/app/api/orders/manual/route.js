import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../../firebaseAdmin';
import { verifyAuth } from '../../../../utils/authMiddleware';

export async function POST(request) {
  const authUser = await verifyAuth(request);
  if (authUser instanceof NextResponse) return authUser;

  try {
    const data = await request.json();
    const {
      orderNumber,
      client = {},
      item = {},
      items = [],
      quantity = 1,
      totalPrice = 0,
      status = 'pending',
      source = 'manual',
      note = '',
    } = data;

    const db = getAdminDb();
    const orderRef = db.collection('orders').doc();
    const orderId = orderRef.id;

    // Consolidate items list
    let orderItems = [];
    if (items && items.length > 0) {
      orderItems = items;
    } else if (item && (item.title || item.productId)) {
      orderItems = [
        {
          productId: item.productId || 'manual_item',
          variantId: item.variantId || 'default',
          title: item.title || 'Manual Item',
          qty: Number(quantity) || 1,
          price: Number(totalPrice) / (Number(quantity) || 1),
          cost: Number(item.cost) || 0,
          returnedQty: 0,
        },
      ];
    } else {
      orderItems = [
        {
          productId: 'manual_custom',
          variantId: 'default',
          title: 'Custom Order',
          qty: Number(quantity) || 1,
          price: Number(totalPrice) / (Number(quantity) || 1),
          cost: 0,
          returnedQty: 0,
        },
      ];
    }

    // Format client & delivery info
    const firstName = client.name ? client.name.split(' ')[0] : 'Customer';
    const lastName = client.name ? client.name.split(' ').slice(1).join(' ') : '';
    const phone = client.phone || '';
    const email = client.email || `${phone || orderId.slice(0, 6)}@manual-client.com`;
    const city = client.city || 'Cairo';
    const address = client.address || '';

    const newOrder = {
      orderNumber: orderNumber || `ORD-M-${Math.floor(100000 + Math.random() * 900000)}`,
      customer: {
        id: client.id || null,
        name: client.name || 'Customer',
        email,
        phone,
      },
      delivery: {
        firstName,
        lastName,
        phone,
        city,
        address,
      },
      contact: {
        email,
        phone,
      },
      items: orderItems,
      totals: {
        subtotal: Number(totalPrice) || 0,
        shipping: 0,
        discount: 0,
        total: Number(totalPrice) || 0,
      },
      payment: {
        method: source === 'offline' ? 'cash' : 'online',
        paid: status === 'delivered',
        fullyPaid: status === 'delivered',
        depositAmount: 0,
      },
      status: status || 'pending',
      source: source || 'manual',
      isManual: true,
      note: note || '',
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: authUser ? { uid: authUser.uid, email: authUser.email || '', name: authUser.name || 'Admin' } : null,
      isArchived: false,
    };

    // If item links to a real product, deduct stock gracefully
    if (orderItems.length > 0) {
      for (const it of orderItems) {
        if (it.productId && it.productId !== 'manual_item' && it.productId !== 'manual_custom') {
          try {
            const pRef = db.collection('products').doc(it.productId);
            const pSnap = await pRef.get();
            if (pSnap.exists) {
              const pData = pSnap.data();
              const variants = pData.variants || [];
              let updatedVariants = false;
              variants.forEach((v) => {
                if (v.id === it.variantId || (!it.variantId && variants.length === 1)) {
                  v.stock = Math.max(0, (v.stock || 0) - (it.qty || 1));
                  updatedVariants = true;
                }
              });
              if (updatedVariants) {
                const totalStock = variants.reduce((s, v) => s + (v.stock || 0), 0);
                await pRef.update({ variants, totalStock });
              }
            }
          } catch (stockErr) {
            console.warn('⚠️ [API/Orders/Manual] Stock deduction warning:', stockErr.message);
          }
        }
      }
    }

    await orderRef.set(newOrder);

    // Activity logging
    if (authUser) {
      try {
        await db.collection('activity_logs').add({
          action: 'Created Manual Order',
          details: `Added manual order ${newOrder.orderNumber} for ${client.name || 'Client'} (${totalPrice} EGP, Source: ${source})`,
          user: {
            uid: authUser.uid,
            email: authUser.email || '',
            name: authUser.name || 'Admin',
          },
          timestamp: new Date(),
        });
      } catch (logErr) {
        console.error('❌ [API/Orders/Manual] Logging error:', logErr);
      }
    }

    return NextResponse.json(
      {
        id: orderId,
        orderNumber: newOrder.orderNumber,
        message: 'Manual order created successfully',
      },
      { status: 201 }
    );
  } catch (error) {
    console.error('❌ [API/Orders/Manual] POST Error:', error);
    return NextResponse.json(
      { error: 'Failed to create manual order', details: error.message },
      { status: 500 }
    );
  }
}
