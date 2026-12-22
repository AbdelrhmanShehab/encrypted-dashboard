import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../../firebaseAdmin';
import { verifyAuth } from '../../../../utils/authMiddleware';
import { validateManualOrderPayload } from '../../../../utils/businessOverviewUtils';

export async function POST(request) {
  const authUser = await verifyAuth(request, ['admin', 'worker']);
  if (authUser instanceof NextResponse) return authUser;

  try {
    const data = await request.json();
    const {
      orderNumber,
      client = {},
      items = [],
      item = null, // Backward compatibility
      quantity = 1,
      totalPrice = 0,
      totals = {},
      status = 'pending',
      source = 'manual',
      payment = {},
      note = '',
    } = data;

    // Build consolidated items list
    let orderItems = [];
    if (Array.isArray(items) && items.length > 0) {
      orderItems = items.map((it) => ({
        productId: it.productId || 'manual_item',
        variantId: it.variantId || 'default',
        title: it.title || 'Manual Item',
        qty: Number(it.qty) || 1,
        price: Number(it.price) || 0,
        cost: Number(it.cost) || 0,
        color: it.color || '',
        size: it.size || '',
        image: it.image || '',
        returnedQty: 0,
      }));
    } else if (item && (item.title || item.productId)) {
      orderItems = [
        {
          productId: item.productId || 'manual_item',
          variantId: item.variantId || 'default',
          title: item.title || 'Manual Item',
          qty: Number(quantity) || 1,
          price: (Number(totalPrice) || Number(item.price) || 0) / (Number(quantity) || 1),
          cost: Number(item.cost) || 0,
          color: item.color || '',
          size: item.size || '',
          image: item.image || '',
          returnedQty: 0,
        },
      ];
    } else {
      orderItems = [
        {
          productId: 'manual_custom',
          variantId: 'default',
          title: 'Custom Item',
          qty: Number(quantity) || 1,
          price: Number(totalPrice) || 0,
          cost: 0,
          returnedQty: 0,
        },
      ];
    }

    // Validate manual order payload
    const validation = validateManualOrderPayload({ client, items: orderItems });
    if (!validation.isValid) {
      return NextResponse.json({ error: validation.error }, { status: 400 });
    }

    const db = getAdminDb();
    const orderRef = db.collection('orders').doc();
    const orderId = orderRef.id;

    // Calculate totals
    const calculatedSubtotal = orderItems.reduce((sum, it) => sum + it.price * it.qty, 0);
    const shipping = Number(totals.shipping) || 0;
    const discount = Number(totals.discount) || 0;
    const grandTotal = totals.total != null ? Number(totals.total) : Math.max(0, calculatedSubtotal + shipping - discount);

    // Format customer & delivery info
    const trimmedName = client.name.trim();
    const nameParts = trimmedName.split(' ');
    const firstName = nameParts[0] || 'Customer';
    const lastName = nameParts.slice(1).join(' ') || '';
    const phone = validation.normalizedPhone;
    const email = client.email?.trim() || `${phone}@manual-client.com`;
    const city = client.city?.trim() || 'Cairo';
    const address = client.address?.trim() || '';

    // Payment info
    const paymentMethod = payment.method || (source === 'offline' ? 'cash' : 'online');
    const isPaid = Boolean(payment.paid || status === 'delivered');

    const newOrder = {
      orderNumber: orderNumber?.trim() || `ORD-M-${Math.floor(100000 + Math.random() * 900000)}`,
      customer: {
        id: client.id || null,
        name: trimmedName,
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
        subtotal: calculatedSubtotal,
        shipping,
        discount,
        total: grandTotal,
      },
      payment: {
        method: paymentMethod,
        paid: isPaid,
        fullyPaid: Boolean(payment.fullyPaid || status === 'delivered'),
        depositAmount: Number(payment.depositAmount) || 0,
      },
      status: status || 'pending',
      source: source || 'manual',
      isManual: true,
      note: note || '',
      createdAt: new Date(),
      updatedAt: new Date(),
      createdBy: authUser
        ? { uid: authUser.uid, email: authUser.email || '', name: authUser.displayName || authUser.name || 'Admin' }
        : null,
      isArchived: false,
    };

    // Atomic Stock Deduction and Order Creation via Transaction
    await db.runTransaction(async (transaction) => {
      // 1. Collect unique catalog product IDs
      const productIdsToFetch = [
        ...new Set(
          orderItems
            .filter((it) => it.productId && !it.productId.startsWith('manual_'))
            .map((it) => it.productId)
        ),
      ];

      const productDocs = {};
      for (const pId of productIdsToFetch) {
        const pRef = db.collection('products').doc(pId);
        const pSnap = await transaction.get(pRef);
        if (pSnap.exists) {
          productDocs[pId] = { ref: pRef, data: pSnap.data() };
        }
      }

      // 2. Validate and deduct stock for each order item
      for (let i = 0; i < orderItems.length; i++) {
        const it = orderItems[i];
        if (!it.productId || it.productId.startsWith('manual_')) continue;

        const productEntry = productDocs[it.productId];
        if (!productEntry) continue;

        const pData = productEntry.data;
        const variants = pData.variants || [];

        // Snapshot cost & image if available
        if (!it.cost && pData.cost != null) {
          orderItems[i].cost = Number(pData.cost) || 0;
        }
        if (!it.image && Array.isArray(pData.images) && pData.images[0]) {
          orderItems[i].image = pData.images[0];
        }

        // Match variant
        let variantFound = false;
        let matchedVariant = null;
        for (const v of variants) {
          if (v.id === it.variantId || (!it.variantId && variants.length === 1)) {
            variantFound = true;
            matchedVariant = v;
            if ((v.stock || 0) < it.qty) {
              throw new Error(
                `Insufficient stock for "${it.title}" (variant: ${v.color || ''} ${v.size || v.id}). Available: ${v.stock || 0}, requested: ${it.qty}`
              );
            }
            v.stock -= it.qty;
            // Explicitly record the deducted variantId on the order item for future cancellation restoration
            orderItems[i].variantId = v.id;
            break;
          }
        }

        if (!variantFound && variants.length > 0) {
          throw new Error(
            `Variant "${it.variantId || 'unspecified'}" not found for catalog product "${it.title}". A valid variant must be explicitly selected.`
          );
        }

        // Authoritatively snapshot catalog product fields
        const catTitle = pData.title || it.title || 'Product';
        const catColor = matchedVariant?.color || it.color || '';
        const catSize = matchedVariant?.size || it.size || '';
        const catVariant = matchedVariant?.name || [catColor, catSize].filter(Boolean).join(' / ') || matchedVariant?.id || '';
        const catSku = matchedVariant?.sku || pData.sku || it.sku || '';
        const catCategory = pData.category || it.category || '';
        const catCost = matchedVariant?.cost != null && Number(matchedVariant.cost) > 0
          ? Number(matchedVariant.cost)
          : (Number(pData.cost) || Number(it.cost) || 0);
        const catPrice = Number(it.price) || (matchedVariant?.price != null ? Number(matchedVariant.price) : Number(pData.price) || 0);
        const catImage = pData.colorImages?.[catColor.trim()] || matchedVariant?.image || (Array.isArray(pData.images) && pData.images[0]) || it.image || '';

        orderItems[i].title = catTitle;
        orderItems[i].productName = catTitle;
        orderItems[i].color = catColor;
        orderItems[i].size = catSize;
        orderItems[i].variant = catVariant;
        orderItems[i].sku = catSku;
        orderItems[i].category = catCategory;
        orderItems[i].cost = catCost;
        orderItems[i].price = catPrice;
        orderItems[i].image = catImage;
        orderItems[i].productImage = catImage;
        orderItems[i].qty = Number(it.qty) || 1;
        orderItems[i].quantity = orderItems[i].qty;
        orderItems[i].returnedQty = 0;
      }

      // Standardize non-catalog custom items
      for (let i = 0; i < orderItems.length; i++) {
        const it = orderItems[i];
        if (!it.productId || it.productId.startsWith('manual_')) {
          const customTitle = it.title || 'Custom Item';
          orderItems[i].title = customTitle;
          orderItems[i].productName = customTitle;
          orderItems[i].image = it.image || '';
          orderItems[i].productImage = it.image || '';
          orderItems[i].color = it.color || '';
          orderItems[i].size = it.size || '';
          orderItems[i].variant = [it.color, it.size].filter(Boolean).join(' / ') || 'Custom';
          orderItems[i].sku = it.sku || '';
          orderItems[i].category = it.category || 'Custom';
          orderItems[i].cost = Number(it.cost) || 0;
          orderItems[i].price = Number(it.price) || 0;
          orderItems[i].qty = Number(it.qty) || 1;
          orderItems[i].quantity = orderItems[i].qty;
          orderItems[i].returnedQty = 0;
        }
      }

      // 3. Write product updates
      for (const pId in productDocs) {
        const { ref, data } = productDocs[pId];
        const calculatedTotal = (data.variants || []).reduce(
          (sum, v) => sum + (Number(v.stock) || 0),
          0
        );
        transaction.update(ref, {
          variants: data.variants || [],
          totalStock: calculatedTotal,
        });
      }

      // 4. Create the order
      newOrder.items = orderItems;
      transaction.set(orderRef, newOrder);
    });

    // Activity log entry
    if (authUser) {
      try {
        await db.collection('activity_logs').add({
          action: 'Created Manual Order',
          details: `Added manual order ${newOrder.orderNumber} for ${trimmedName} (${grandTotal.toLocaleString()} EGP, ${orderItems.length} items, Source: ${source})`,
          user: {
            uid: authUser.uid,
            email: authUser.email || '',
            name: authUser.displayName || authUser.name || 'Admin',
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
      { error: error.message || 'Failed to create manual order' },
      { status: 500 }
    );
  }
}
