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

    // Use a transaction for stock deduction and cost snapshotting
    await db.runTransaction(async (transaction) => {
      const items = orderData.items || [];
      const productDocs = {};

      // 1. Read all products first
      for (const item of items) {
        if (!item.productId) continue;
        if (!productDocs[item.productId]) {
          const pRef = db.collection('products').doc(item.productId);
          const pSnap = await transaction.get(pRef);
          if (pSnap.exists) {
            productDocs[item.productId] = { ref: pRef, data: pSnap.data() };
          }
        }
      }

      // 2. Validate stock, calculate totals, and prepare updates
      let calculatedSubtotal = 0;

      for (let i = 0; i < items.length; i++) {
        const item = items[i];
        if (!item.productId || !item.variantId) continue;

        if (!Number.isInteger(item.qty) || item.qty <= 0) {
          throw new Error(`Invalid quantity for ${item.title}`);
        }

        const product = productDocs[item.productId];
        if (!product) {
          throw new Error(`Product ${item.productId} not found`);
        }

        let variantFound = false;
        const variants = product.data.variants || [];
        
        for (let v of variants) {
          if (v.id === item.variantId) {
            variantFound = true;
            if ((v.stock || 0) < item.qty) {
              throw new Error(`Insufficient stock for ${item.title}`);
            }
            v.stock -= item.qty; // Deduct stock
            product.data.totalStock = (product.data.totalStock || 0) - item.qty;
            break;
          }
        }

        if (!variantFound) {
          throw new Error(`Variant ${item.variantId} not found in product ${item.productId}`);
        }

        // Snapshot cost and fix price to server value
        items[i].cost = Number(product.data.cost) || 0;
        items[i].price = Number(product.data.price) || 0;
        calculatedSubtotal += items[i].price * item.qty;
      }

      // 2b. Validate Financial Totals
      const clientTotals = orderData.totals || {};
      const clientShipping = Number(clientTotals.shipping) || 0;
      const clientDiscount = Number(clientTotals.discount) || 0;
      
      if (clientShipping < 0 || clientDiscount < 0) {
        throw new Error("Invalid shipping or discount amount");
      }
      
      const expectedTotal = Math.max(0, calculatedSubtotal + clientShipping - clientDiscount);
      const clientTotal = Number(clientTotals.total) || 0;

      if (Math.abs(expectedTotal - clientTotal) > 0.01) {
        throw new Error(`Total mismatch. Server calculated: ${expectedTotal}, Client sent: ${clientTotal}`);
      }

      orderData.totals = {
        subtotal: calculatedSubtotal,
        shipping: clientShipping,
        discount: clientDiscount,
        total: expectedTotal
      };

      // 3. Perform all writes
      for (const pId in productDocs) {
        const { ref, data } = productDocs[pId];
        transaction.update(ref, {
          variants: data.variants,
          totalStock: data.totalStock
        });
      }

      const orderWithTimestamp = {
        ...orderData,
        items, // updated items with cost snapshot
        createdAt: new Date(),
        updatedAt: new Date(),
        status: orderData.status || 'pending',
        isArchived: false
      };

      transaction.set(orderRef, orderWithTimestamp);
      
      // Store on request object to send email after transaction
      orderData.finalOrderForEmail = orderWithTimestamp;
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

      // Handle Status Update
      if (status && status !== orderData.status) {
        // Validation: Prevent editing delivered orders unless admin
        if (orderData.status === 'delivered' && status !== 'delivered') {
          if (!authUser || authUser.role !== 'admin') {
             throw new Error('Cannot change status of a delivered order. Admin authorization required.');
          }
        }

        // STOCK LOGIC: IF ANY -> CANCELLED (Restore stock)
        if (status === "cancelled" && orderData.status !== "cancelled") {
          const items = orderData.items || [];

          // --- PASS 1: Read all product snapshots FIRST (no writes yet) ---
          const productSnaps = {};
          for (const item of items) {
            if (!item.productId || !item.variantId) continue;
            if (!productSnaps[item.productId]) {
              const productRef = db.collection('products').doc(item.productId);
              const productSnap = await transaction.get(productRef);
              if (productSnap.exists) {
                productSnaps[item.productId] = { ref: productRef, data: productSnap.data() };
              }
            }
          }

          // --- PASS 2: Compute updates and write ---
          for (const item of items) {
            if (!item.productId || !item.variantId) continue;
            const entry = productSnaps[item.productId];
            if (!entry) continue;
            const updatedVariants = (entry.data.variants || []).map((v) =>
              v.id === item.variantId ? { ...v, stock: (v.stock || 0) + item.qty } : v
            );
            transaction.update(entry.ref, {
              variants: updatedVariants,
              totalStock: updatedVariants.reduce((sum, v) => sum + (v.stock || 0), 0)
            });
          }
        }

        // STOCK LOGIC: IF CANCELLED -> ANY (EXCEPT CANCELLED) (Deduct stock again)
        if (orderData.status === "cancelled" && status !== "cancelled") {
          const items = orderData.items || [];

          // --- PASS 1: Read all product snapshots FIRST (no writes yet) ---
          const productSnaps = {};
          for (const item of items) {
            if (!item.productId || !item.variantId) continue;
            if (!productSnaps[item.productId]) {
              const productRef = db.collection('products').doc(item.productId);
              const productSnap = await transaction.get(productRef);
              if (productSnap.exists) {
                productSnaps[item.productId] = { ref: productRef, data: productSnap.data() };
              }
            }
          }

          // --- PASS 2: Compute updates and write ---
          for (const item of items) {
            if (!item.productId || !item.variantId) continue;
            const entry = productSnaps[item.productId];
            if (!entry) continue;
            const updatedVariants = (entry.data.variants || []).map((v) =>
              v.id === item.variantId
                ? { ...v, stock: Math.max(0, (v.stock || 0) - item.qty) }
                : v
            );
            transaction.update(entry.ref, {
              variants: updatedVariants,
              totalStock: updatedVariants.reduce((sum, v) => sum + (v.stock || 0), 0)
            });
          }
        }

        updates.status = status;
        if (!messages.includes(`Status updated to ${status}`)) messages.push(`Status updated to ${status}`);

        // If order is confirmed, clear related leads
        if (status === 'confirmed') {
          const email = orderData.contact?.email || orderData.customer?.email;
          if (email) {
            const items = orderData.items || [];
            for (const item of items) {
              if (item.productId) {
                transaction.set(db.collection('leads').doc(`${email}_${item.productId}`), {
                  status: 'converted',
                  updatedAt: new Date()
                }, { merge: true });
              }
            }
          }
        }

        // COD AUTOMATION: Automatically mark as fully paid when delivered
        if (status === 'delivered' && orderData.payment?.method !== 'online') {
          updates['payment.fullyPaid'] = true;
          updates['payment.paid'] = true;
          updates['payment.paidAt'] = new Date();
          updates['payment.fullyPaidAt'] = new Date();
          if (!messages.includes('Auto-collected Cash on Delivery')) messages.push('Auto-collected Cash on Delivery');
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
          if (!status || status !== 'cancelled') {
            updates.status = 'cancelled';
          }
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
          changes: status ? { status: { from: orderData.status, to: status } } : null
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

export async function DELETE(request) {
  const authUser = await verifyAuth(request, ['admin', 'worker']);
  if (authUser instanceof NextResponse) return authUser;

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
    if (orderData.status === 'delivered') {
      return NextResponse.json({ error: 'Cannot delete a delivered order. Financial records are completed.' }, { status: 403 });
    }

    // Permanent delete as requested by the frontend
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
