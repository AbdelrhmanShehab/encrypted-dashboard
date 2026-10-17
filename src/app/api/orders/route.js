import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../firebaseAdmin';
import { sendOrderConfirmationEmail, sendOrderStatusUpdateEmail, sendPaymentConfirmationEmail } from '../../../utils/emailService';
import { verifyAuth } from '../../../utils/authMiddleware';

export async function POST(request) {
  try {
    const orderData = await request.json();
    const db = getAdminDb();
    
    const orderRef = db.collection('orders').doc();
    const orderId = orderRef.id;

    // Pre-validate client totals and inputs for malformed/negative values (S18)
    if (orderData.totals) {
      if (orderData.totals.shipping !== undefined) {
        const s = Number(orderData.totals.shipping);
        if (isNaN(s) || !Number.isFinite(s) || s < 0) {
          return NextResponse.json({ error: 'Invalid shipping amount' }, { status: 400 });
        }
      }
      if (orderData.totals.discount !== undefined) {
        const d = Number(orderData.totals.discount);
        if (isNaN(d) || !Number.isFinite(d) || d < 0) {
          return NextResponse.json({ error: 'Invalid discount amount' }, { status: 400 });
        }
      }
      if (orderData.totals.subtotal !== undefined) {
        const sub = Number(orderData.totals.subtotal);
        if (isNaN(sub) || !Number.isFinite(sub) || sub < 0) {
          return NextResponse.json({ error: 'Invalid subtotal amount' }, { status: 400 });
        }
      }
      if (orderData.totals.total !== undefined) {
        const tot = Number(orderData.totals.total);
        if (isNaN(tot) || !Number.isFinite(tot) || tot < 0) {
          return NextResponse.json({ error: 'Invalid total amount' }, { status: 400 });
        }
      }
    }

    const items = orderData.items;
    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: 'Order must contain at least one item' }, { status: 400 });
    }

    for (const item of items) {
      if (!item.productId || typeof item.productId !== 'string') {
        return NextResponse.json({ error: 'Invalid productId' }, { status: 400 });
      }
      if (!item.variantId || typeof item.variantId !== 'string') {
        return NextResponse.json({ error: 'Invalid variantId' }, { status: 400 });
      }
      if (typeof item.qty !== 'number' || !Number.isInteger(item.qty) || isNaN(item.qty) || !Number.isFinite(item.qty) || item.qty <= 0) {
        return NextResponse.json({ error: 'Item quantity must be a positive integer' }, { status: 400 });
      }
      if (item.qty > 10000) {
        return NextResponse.json({ error: 'Item quantity exceeds maximum allowable limit' }, { status: 400 });
      }
    }

    const destinationCity = (
      orderData.delivery?.city ||
      orderData.customer?.city ||
      orderData.shippingAddress?.city ||
      orderData.city ||
      ''
    ).toString().trim();

    // Use a transaction for stock deduction, authoritative pricing, shipping & discount validation
    await db.runTransaction(async (transaction) => {
      const productDocs = {};

      // 1a. Read all products first
      for (const item of items) {
        if (!productDocs[item.productId]) {
          const pRef = db.collection('products').doc(item.productId);
          const pSnap = await transaction.get(pRef);
          if (pSnap.exists) {
            productDocs[item.productId] = { ref: pRef, data: pSnap.data() };
          }
        }
      }

      // 1b. Server-Side Shipping: Lookup authoritative shipping from 'cities'
      let authoritativeShipping = 0;
      if (destinationCity) {
        const cityRef = db.collection('cities').doc(destinationCity);
        const citySnap = await transaction.get(cityRef);
        if (citySnap.exists) {
          authoritativeShipping = Number(citySnap.data().fee) || 0;
        } else {
          // Check case-insensitive match
          const allCitiesSnap = await transaction.get(db.collection('cities'));
          const matchedDoc = allCitiesSnap.docs.find(d => d.id.trim().toLowerCase() === destinationCity.toLowerCase());
          if (matchedDoc) {
            authoritativeShipping = Number(matchedDoc.data().fee) || 0;
          }
        }
      }

      // 1c. Server-Side Discount: Validate coupon against 'offers' if provided
      const couponIdentifier = (
        orderData.couponCode ||
        orderData.coupon ||
        orderData.promoCode ||
        orderData.offerId ||
        (typeof orderData.offer === 'string' ? orderData.offer : orderData.offer?.id || orderData.offer?.code || '')
      ).toString().trim();

      let offerData = null;
      if (couponIdentifier) {
        const offerRef = db.collection('offers').doc(couponIdentifier);
        const offerSnap = await transaction.get(offerRef);
        if (offerSnap.exists) {
          offerData = offerSnap.data();
        } else {
          const offersQuerySnap = await transaction.get(
            db.collection('offers').where('name', '==', couponIdentifier).limit(1)
          );
          if (!offersQuerySnap.empty) {
            offerData = offersQuerySnap.docs[0].data();
          } else {
            throw new Error(`Invalid or nonexistent coupon code: "${couponIdentifier}"`);
          }
        }
      }

      // 2. Validate stock and build authoritative items
      let calculatedSubtotal = 0;
      const sanitizedItems = [];

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        const product = productDocs[item.productId];
        if (!product) {
          throw new Error(`Product ${item.productId} not found`);
        }

        let variantFound = false;
        let matchedVariant = null;
        const variants = product.data.variants || [];
        
        for (let v of variants) {
          if (v.id === item.variantId) {
            variantFound = true;
            matchedVariant = v;
            if ((v.stock || 0) < item.qty) {
              throw new Error(`Insufficient stock for ${product.data.title || item.title || item.productId}`);
            }
            v.stock -= item.qty; // Deduct stock
            break;
          }
        }

        if (!variantFound) {
          throw new Error(`Variant ${item.variantId} not found in product ${item.productId}`);
        }

        // Authoritative pricing & cost: server values only
        const authoritativePrice = matchedVariant?.price != null && Number(matchedVariant.price) > 0
          ? Number(matchedVariant.price)
          : Number(product.data.price) || 0;

        const authoritativeCost = matchedVariant?.cost != null && Number(matchedVariant.cost) > 0
          ? Number(matchedVariant.cost)
          : Number(product.data.cost) || 0;

        const authoritativeTitle = product.data.title || item.title || 'Product';
        const authoritativeColor = matchedVariant?.color || item.color || '';
        const authoritativeSize = matchedVariant?.size || item.size || '';
        const authoritativeVariant = matchedVariant?.name || [authoritativeColor, authoritativeSize].filter(Boolean).join(' / ') || matchedVariant?.id || '';
        const authoritativeSku = matchedVariant?.sku || product.data.sku || '';
        const authoritativeCategory = product.data.category || '';
        const authoritativeImage = matchedVariant?.image || product.data.images?.[0] || item.image || '';

        calculatedSubtotal += authoritativePrice * item.qty;

        sanitizedItems.push({
          productId: item.productId,
          variantId: item.variantId,
          qty: item.qty,
          quantity: item.qty,
          title: authoritativeTitle,
          productName: authoritativeTitle,
          color: authoritativeColor,
          size: authoritativeSize,
          variant: authoritativeVariant,
          sku: authoritativeSku,
          category: authoritativeCategory,
          price: authoritativePrice,
          cost: authoritativeCost,
          image: authoritativeImage,
          productImage: authoritativeImage,
          returnedQty: 0
        });
      }

      // 2b. Authoritative Discount calculation
      let authoritativeDiscount = 0;
      if (offerData) {
        if (offerData.isActive === false) {
          throw new Error(`Coupon "${couponIdentifier}" is no longer active.`);
        }
        if (offerData.expiresAt && new Date(offerData.expiresAt) < new Date()) {
          throw new Error(`Coupon "${couponIdentifier}" has expired.`);
        }
        if (offerData.isPersonal && offerData.personalEmail) {
          const customerEmail = (orderData.contact?.email || orderData.customer?.email || orderData.delivery?.email || '').trim().toLowerCase();
          if (customerEmail !== offerData.personalEmail.trim().toLowerCase()) {
            throw new Error(`Coupon "${couponIdentifier}" is not valid for this customer account.`);
          }
        }

        if (offerData.type === 'all') {
          authoritativeDiscount = Math.round((calculatedSubtotal * Number(offerData.discountPercentage || 0)) / 100);
        } else if (offerData.type === 'product') {
          const eligibleSubtotal = sanitizedItems
            .filter(it => it.productId === offerData.targetId)
            .reduce((sum, it) => sum + (it.price * it.qty), 0);
          if (eligibleSubtotal === 0) {
            throw new Error(`Coupon "${couponIdentifier}" does not apply to any products in this order.`);
          }
          authoritativeDiscount = Math.round((eligibleSubtotal * Number(offerData.discountPercentage || 0)) / 100);
        } else if (offerData.type === 'category') {
          const eligibleSubtotal = sanitizedItems
            .filter(it => productDocs[it.productId]?.data?.category === offerData.targetId)
            .reduce((sum, it) => sum + (it.price * it.qty), 0);
          if (eligibleSubtotal === 0) {
            throw new Error(`Coupon "${couponIdentifier}" does not apply to any products in this category.`);
          }
          authoritativeDiscount = Math.round((eligibleSubtotal * Number(offerData.discountPercentage || 0)) / 100);
        } else if (offerData.fixedAmount) {
          authoritativeDiscount = Math.min(calculatedSubtotal, Number(offerData.fixedAmount) || 0);
        }
        authoritativeDiscount = Math.max(0, Math.min(calculatedSubtotal, authoritativeDiscount));
      }

      const authoritativeTotal = Math.max(0, calculatedSubtotal - authoritativeDiscount + authoritativeShipping);

      // 3. Perform all product writes with totalStock invariant
      for (const pId in productDocs) {
        const { ref, data } = productDocs[pId];
        const calculatedTotalStock = (data.variants || []).reduce(
          (sum, v) => sum + (Number(v.stock) || 0),
          0
        );
        transaction.update(ref, {
          variants: data.variants,
          totalStock: calculatedTotalStock,
        });
      }

      // 4. Construct sanitized order object (NEVER spread raw orderData)
      const clientPayment = orderData.payment || {};
      const orderToSave = {
        id: orderId,
        isManual: false,
        source: 'storefront',
        status: 'pending', // Server-controlled initial status
        isArchived: false,
        items: sanitizedItems,
        totals: {
          subtotal: calculatedSubtotal,
          shipping: authoritativeShipping,
          discount: authoritativeDiscount,
          total: authoritativeTotal,
        },
        payment: {
          method: clientPayment.method === 'online' ? 'online' : 'cod',
          paid: false,       // Server-controlled: public checkout cannot set true
          fullyPaid: false,  // Server-controlled
          verified: false,   // Server-controlled
          paymentPhotoUrl: typeof clientPayment.paymentPhotoUrl === 'string' ? clientPayment.paymentPhotoUrl : null,
          referenceNumber: typeof clientPayment.referenceNumber === 'string' ? clientPayment.referenceNumber : null,
        },
        customer: {
          name: (orderData.customer?.name || (orderData.delivery?.firstName ? `${orderData.delivery.firstName} ${orderData.delivery.lastName || ''}`.trim() : '') || orderData.contact?.name || '').toString().trim(),
          email: (orderData.customer?.email || orderData.contact?.email || orderData.delivery?.email || '').toString().trim(),
          phone: (orderData.customer?.phone || orderData.delivery?.phone || orderData.contact?.phone || '').toString().trim(),
          altPhone: (orderData.customer?.altPhone || orderData.delivery?.secondPhone || '').toString().trim(),
          address: (orderData.customer?.address || orderData.delivery?.address || '').toString().trim(),
          city: destinationCity,
          governorate: (orderData.customer?.governorate || orderData.delivery?.government || '').toString().trim(),
          notes: (orderData.customer?.notes || orderData.notes || '').toString().trim(),
        },
        delivery: {
          firstName: (orderData.delivery?.firstName || orderData.customer?.name?.split(' ')[0] || '').toString().trim(),
          lastName: (orderData.delivery?.lastName || orderData.customer?.name?.split(' ').slice(1).join(' ') || '').toString().trim(),
          phone: (orderData.delivery?.phone || orderData.customer?.phone || orderData.contact?.phone || '').toString().trim(),
          secondPhone: (orderData.delivery?.secondPhone || orderData.customer?.altPhone || '').toString().trim(),
          address: (orderData.delivery?.address || orderData.customer?.address || '').toString().trim(),
          apartment: (orderData.delivery?.apartment || '').toString().trim(),
          city: destinationCity,
          government: (orderData.delivery?.government || orderData.customer?.governorate || '').toString().trim(),
        },
        contact: {
          email: (orderData.contact?.email || orderData.customer?.email || '').toString().trim(),
          phone: (orderData.contact?.phone || orderData.delivery?.phone || orderData.customer?.phone || '').toString().trim(),
        },
        notes: (orderData.notes || orderData.customer?.notes || '').toString().trim(),
        createdAt: new Date(),
        updatedAt: new Date()
      };

      if (couponIdentifier && offerData) {
        orderToSave.coupon = {
          code: couponIdentifier,
          name: offerData.name || couponIdentifier,
          discountPercentage: offerData.discountPercentage || 0,
          discountAmount: authoritativeDiscount
        };
      }

      transaction.set(orderRef, orderToSave);
      
      // Store on request object to send email after transaction
      orderData.finalOrderForEmail = orderToSave;
    });

    // Send confirmation email
    if (orderData.finalOrderForEmail) {
      try {
        await sendOrderConfirmationEmail({ id: orderId, ...orderData.finalOrderForEmail });
      } catch (emailError) {
        console.error('📧 [API/Orders] Failed to send confirmation email:', emailError);
      }
    }

    // Clear leads for this customer and products
    const email = orderData.contact?.email || orderData.customer?.email;
    if (email) {
      try {
        const items = orderData.items || [];
        for (const item of items) {
          if (item.productId) {
            await db.collection('leads').doc(`${email}_${item.productId}`).set({
              status: 'converted',
              updatedAt: new Date()
            }, { merge: true });
          }
        }
      } catch (leadError) {
        console.error('❌ [API/Orders] Failed to clear leads:', leadError);
      }
    }

    return NextResponse.json({
      message: 'Order created successfully',
      orderId: orderId
    }, { status: 201 });

  } catch (error) {
    console.error('❌ [API/Orders] POST Error:', error);
    return NextResponse.json({ error: error.message || 'Failed to create order' }, { status: 500 });
  }
}

export async function PATCH(request) {
  const authUser = await verifyAuth(request, ['admin', 'worker']);
  if (authUser instanceof NextResponse) return authUser;

  try {
    const { orderId, status, paymentPaid, paymentFullyPaid, message, action, returns } = await request.json();

    if (!orderId) {
      return NextResponse.json({ error: 'Missing orderId' }, { status: 400 });
    }

    const db = getAdminDb();
    const orderRef = db.collection('orders').doc(orderId);
    
    let orderDataSnapshot = null;
    const messages = [];

    await db.runTransaction(async (transaction) => {
      const orderSnap = await transaction.get(orderRef);
      if (!orderSnap.exists) {
        throw new Error('Order not found');
      }

      const orderData = orderSnap.data();
      orderDataSnapshot = orderData; // store for emails/logs outside transaction
      const updates = { updatedAt: new Date() };

      // Handle Partial Return
      if (action === 'partial_return' && returns) {
        if (!['shipped', 'delivered'].includes(orderData.status)) {
          throw new Error(`Cannot process partial return for order with status "${orderData.status}". Only shipped or delivered orders are eligible for returns.`);
        }

        if (typeof returns !== 'object' || returns === null) {
          throw new Error('Invalid returns payload.');
        }

        // Validate all entries are non-negative integers
        let hasPositiveReturn = false;
        for (const [vId, rawQty] of Object.entries(returns)) {
          const numQ = Number(rawQty);
          if (isNaN(numQ) || !Number.isInteger(numQ) || numQ < 0) {
            throw new Error(`Invalid return quantity for variant "${vId}". Quantity must be a non-negative integer.`);
          }
          if (numQ > 0) hasPositiveReturn = true;
        }

        if (!hasPositiveReturn) {
          throw new Error('No items selected for return.');
        }

        const items = orderData.items || [];
        let newSubtotal = 0;
        let returnOccurred = false;
        const productUpdates = {}; 

        for (let i = 0; i < items.length; i++) {
          const item = items[i];
          const retQty = Number(returns[item.variantId]) || 0;
          
          if (retQty > 0) {
            const currentReturned = item.returnedQty || 0;
            const maxReturnable = item.qty - currentReturned;
            
            if (retQty > maxReturnable) {
               throw new Error(`Cannot return ${retQty} of ${item.title}. Max returnable is ${maxReturnable}`);
            }
            
            items[i].returnedQty = currentReturned + retQty;
            returnOccurred = true;

            if (item.productId && item.variantId) {
              if (!productUpdates[item.productId]) {
                const pSnap = await transaction.get(db.collection('products').doc(item.productId));
                if (pSnap.exists) productUpdates[item.productId] = pSnap.data();
              }
              const pData = productUpdates[item.productId];
              if (pData) {
                pData.variants = (pData.variants || []).map(v => 
                  v.id === item.variantId ? { ...v, stock: (v.stock || 0) + retQty } : v
                );
              }
            }
          }
          
          const effectiveQty = item.qty - (items[i].returnedQty || 0);
          newSubtotal += item.price * effectiveQty;
        }

        if (returnOccurred) {
          updates.items = items;
          const discount = orderData.totals?.discount || 0;
          const shipping = orderData.totals?.shipping || 0;
          updates['totals.subtotal'] = newSubtotal;
          updates['totals.total'] = Math.max(0, newSubtotal + shipping - discount);
          
          messages.push('Processed partial return and restored stock');

          for (const [pId, pData] of Object.entries(productUpdates)) {
            if (pData) {
               pData.totalStock = pData.variants.reduce((sum, v) => sum + (v.stock || 0), 0);
               transaction.update(db.collection('products').doc(pId), {
                 variants: pData.variants,
                 totalStock: pData.totalStock
               });
            }
          }
        }
      }

      // Determine target status (either explicitly requested or triggered by payment rejection)
      let targetStatus = status;
      if (paymentPaid === false && !targetStatus) {
        targetStatus = 'cancelled';
      }

      // STATE MACHINE TRANSITION VALIDATION
      const ALLOWED_TRANSITIONS = {
        pending: ['confirmed', 'cancelled'],
        confirmed: ['shipped', 'cancelled'],
        shipped: ['delivered'], // shipped -> cancelled blocked per Section 9
        delivered: [],          // terminal state per Section 10
        cancelled: [],          // terminal state per Section 11
        payment_rejected: []
      };

      if (targetStatus && targetStatus !== orderData.status) {
        // 1. Terminal state protections
        if (orderData.status === 'delivered') {
          throw new Error('Cannot change status of a delivered order. Delivered is a terminal state; returns must use the returns workflow.');
        }

        if (orderData.status === 'cancelled' || orderData.status === 'payment_rejected') {
          throw new Error('Cannot reopen a cancelled order through the status API.');
        }

        if (orderData.status === 'shipped' && targetStatus === 'cancelled') {
          throw new Error('Cannot cancel an order that has already shipped. Goods are in transit with the courier; a dedicated return-to-stock workflow is required.');
        }

        // 2. Validate allowed transitions
        const allowed = ALLOWED_TRANSITIONS[orderData.status] || [];
        if (!allowed.includes(targetStatus)) {
          throw new Error(`Invalid order status transition from "${orderData.status}" to "${targetStatus}".`);
        }

        // 3. Confirmation validation (online payment deposit required before confirmation)
        if (targetStatus === 'confirmed') {
          const isOnline = orderData.payment?.method === 'online';
          const isAlreadyPaid = !!orderData.payment?.paid;
          const isPayingNow = paymentPaid === true;
          if (isOnline && !orderData.isManual && !isAlreadyPaid && !isPayingNow) {
            throw new Error('Cannot confirm online payment order without verifying deposit first.');
          }
        }

        // STOCK RESTORATION: NON-CANCELLED (pending or confirmed) -> CANCELLED
        if (targetStatus === 'cancelled' && orderData.status !== 'cancelled') {
          const items = orderData.items || [];

          // 1. Group quantities to restore by productId and variantId
          const restoreMap = {};
          for (const item of items) {
            if (!item.productId || !item.variantId) continue;
            const qty = Number(item.qty) || 0;
            const effectiveQty = Math.max(0, qty - (Number(item.returnedQty) || 0));
            if (effectiveQty <= 0) continue;

            if (!restoreMap[item.productId]) {
              restoreMap[item.productId] = {};
            }
            restoreMap[item.productId][item.variantId] =
              (restoreMap[item.productId][item.variantId] || 0) + effectiveQty;
          }

          // 2. Read each affected product ONCE inside the transaction
          const productSnaps = {};
          for (const pId of Object.keys(restoreMap)) {
            const pRef = db.collection('products').doc(pId);
            const pSnap = await transaction.get(pRef);
            if (pSnap.exists) {
              productSnaps[pId] = { ref: pRef, data: pSnap.data() };
            }
          }

          // 3. Apply variant quantity restorations to in-memory array and write ONE update per product
          for (const [pId, variantQtyMap] of Object.entries(restoreMap)) {
            const entry = productSnaps[pId];
            if (!entry) continue;

            const existingVariants = Array.isArray(entry.data.variants) ? entry.data.variants : [];
            const updatedVariants = existingVariants.map((v) => {
              const addQty = variantQtyMap[v.id];
              if (addQty && addQty > 0) {
                return {
                  ...v,
                  stock: (Number(v.stock) || 0) + addQty,
                };
              }
              return v;
            });

            const totalStock = updatedVariants.reduce((sum, v) => sum + (Number(v.stock) || 0), 0);
            transaction.update(entry.ref, {
              variants: updatedVariants,
              totalStock,
            });
          }
        }

        updates.status = targetStatus;
        if (!messages.includes(`Status updated to ${targetStatus}`)) {
          messages.push(`Status updated to ${targetStatus}`);
        }

        // If order is confirmed, clear related leads
        if (targetStatus === 'confirmed') {
          const email = orderData.contact?.email || orderData.customer?.email;
          if (email) {
            const items = orderData.items || [];
            for (const item of items) {
              if (item.productId) {
                transaction.set(db.collection('leads').doc(`${email}_${item.productId}`), {
                  status: 'converted',
                  updatedAt: new Date(),
                }, { merge: true });
              }
            }
          }
        }

        // COD AUTOMATION: Automatically mark as fully paid when delivered
        if (targetStatus === 'delivered' && orderData.payment?.method !== 'online') {
          updates['payment.fullyPaid'] = true;
          updates['payment.paid'] = true;
          updates['payment.paidAt'] = new Date();
          updates['payment.fullyPaidAt'] = new Date();
          if (!messages.includes('Auto-collected Cash on Delivery')) {
            messages.push('Auto-collected Cash on Delivery');
          }
        }
      }

      // Handle Payment Update
      if (paymentPaid !== undefined) {
        updates['payment.paid'] = paymentPaid;

        if (paymentPaid === true) {
          updates['payment.paidAt'] = new Date();
          if (!messages.includes('Payment marked as paid')) messages.push(`Payment marked as paid`);
        } else {
          if (!messages.includes('Payment rejected')) messages.push(`Payment rejected`);
          // Ensure order status is cancelled if not already updated
          updates.status = 'cancelled';
        }
      }

      if (paymentFullyPaid !== undefined) {
        updates['payment.fullyPaid'] = paymentFullyPaid;
        if (paymentFullyPaid === true) {
          updates['payment.paid'] = true;
          updates['payment.paidAt'] = new Date();
          updates['payment.fullyPaidAt'] = new Date();
          if (!messages.includes('Total amount collected')) messages.push(`Total amount collected`);
        }
      }

      transaction.update(orderRef, updates);
    });

    const orderData = orderDataSnapshot;
    const finalEffectiveStatus = updatesStatus(orderData, status, paymentPaid);

    // Send emails outside transaction
    if (paymentPaid === true) {
      try {
        await sendPaymentConfirmationEmail({ id: orderId, ...orderData });
      } catch (emailError) {
        console.error('📧 [API/Orders] Failed to send payment confirmation email:', emailError);
      }
    } else if (paymentPaid === false) {
      try {
        await sendOrderStatusUpdateEmail({ id: orderId, ...orderData, status: 'cancelled', message });
      } catch (emailError) {
        console.error('📧 [API/Orders] Failed to send payment rejection email:', emailError);
      }
    }

    if (status && status !== orderData.status && (paymentPaid === undefined || paymentPaid === true)) {
      try {
        await sendOrderStatusUpdateEmail({ id: orderId, ...orderData, status, message });
      } catch (emailError) {
        console.error('📧 [API/Orders] Failed to send status update email:', emailError);
      }
    }

    // Activity Logging
    if (authUser) {
      try {
        let actionStr = status ? 'Updated Order Status' : 'Updated Payment Status';
        let detailStr = status
          ? `Changed order #${orderId.slice(0, 6).toUpperCase()} status to ${status}`
          : `Marked order #${orderId.slice(0, 6).toUpperCase()} as ${paymentPaid ? 'paid' : 'unpaid'}`;

        if (action === 'partial_return') {
          actionStr = 'Partial Return';
          detailStr = `Processed partial return for order #${orderId.slice(0, 6).toUpperCase()}`;
        }

        await db.collection('activity_logs').add({
          action: actionStr,
          details: detailStr,
          user: {
            uid: authUser.uid,
            email: authUser.email,
            name: authUser.name || "Admin",
          },
          timestamp: new Date(),
          changes: status ? { status: { from: orderData.status, to: status } } : null,
        });
      } catch (logError) {
        console.error('❌ [API/Orders] Logging failed:', logError);
      }
    }

    return NextResponse.json({ message: messages.join('. ') });

  } catch (error) {
    console.error('❌ [API/Orders] PATCH Error:', error);
    return NextResponse.json({ error: error.message || 'Failed to update order' }, { status: 500 });
  }
}

function updatesStatus(orderData, status, paymentPaid) {
  if (status) return status;
  if (paymentPaid === false) return 'cancelled';
  return orderData?.status || 'pending';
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
