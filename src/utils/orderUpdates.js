import { CheckoutError, validDocumentId } from './checkoutValidation.js';
import { hasDeposit } from './paymentTerms.js';
const transitions = { pending: ['confirmed', 'cancelled'], confirmed: ['shipped', 'cancelled'], shipped: ['delivered'], delivered: [], cancelled: [], payment_rejected: [] };
export async function updateOrder(db, input, now = new Date()) {
  if (!validDocumentId(input?.orderId)) throw new CheckoutError('Choose a valid order.');
  for (const field of ['paymentPaid', 'paymentFullyPaid']) if (input[field] !== undefined && typeof input[field] !== 'boolean') throw new CheckoutError('Payment flags must be true or false.');
  if (input.paymentPaid === false && (input.paymentFullyPaid === true || input.status && input.status !== 'cancelled')) throw new CheckoutError('Payment rejection must cancel the order.');
  if (input.action && input.action !== 'partial_return') throw new CheckoutError('Unknown order action.');
  if (input.action && (input.status || input.paymentPaid !== undefined || input.paymentFullyPaid !== undefined)) throw new CheckoutError('Process returns separately from status or payment changes.');
  const ref = db.collection('orders').doc(input.orderId);
  return db.runTransaction(async transaction => {
    const snap = await transaction.get(ref);
    if (!snap.exists) throw new CheckoutError('Order not found.', 404);
    const before = snap.data(), items = (before.items || []).map(item => ({ ...item }));
    const target = input.status || (input.paymentPaid === false ? 'cancelled' : before.status);
    if (target !== before.status && !(transitions[before.status] || []).includes(target)) throw new CheckoutError('This order cannot move from ' + before.status + ' to ' + target + '.', 409);
    if (['cancelled', 'payment_rejected'].includes(before.status) && (input.paymentPaid === true || input.paymentFullyPaid === true)) throw new CheckoutError('A cancelled order cannot be marked as paid.', 409);
    if (input.paymentPaid === false && ['shipped', 'delivered'].includes(before.status)) throw new CheckoutError('Use the returns workflow for shipped or delivered orders.', 409);
    if (input.paymentFullyPaid === false && before.payment?.fullyPaid) throw new CheckoutError('Collected payments cannot be undone here. Use the refund workflow.', 409);
    if (target === 'confirmed' && before.payment?.method === 'online' && !before.payment?.paid && input.paymentPaid !== true && input.paymentFullyPaid !== true) throw new CheckoutError('Verify the online payment before confirming.', 409);
    if (target === 'confirmed' && target !== before.status && hasDeposit(before) && !before.payment.paid && input.paymentPaid !== true && input.paymentFullyPaid !== true) throw new CheckoutError('Verify the customized hoodie deposit before confirming.', 409);
    if (input.paymentPaid === true && before.payment?.depositType === 'none') throw new CheckoutError('This order has no deposit. Its cash is recorded when it is delivered.', 409);
    const adjustments = new Map();
    const add = (item, qty) => {
      if (!qty || !item.productId || item.productId.startsWith('manual_')) return;
      if (!validDocumentId(item.productId) || !validDocumentId(item.variantId)) throw new CheckoutError('Order has an invalid stock reference.', 409);
      if (!adjustments.has(item.productId)) adjustments.set(item.productId, new Map());
      const variants = adjustments.get(item.productId);
      variants.set(item.variantId, (variants.get(item.variantId) || 0) + qty);
    };
    const updates = { updatedAt: now }, messages = [];
    if (input.action === 'partial_return') {
      if (!['shipped', 'delivered'].includes(before.status)) throw new CheckoutError('Only shipped or delivered orders can have returns.', 409);
      if (!input.returns || typeof input.returns !== 'object' || Array.isArray(input.returns)) throw new CheckoutError('Choose items to return.');
      let count = 0;
      for (const [key, qty] of Object.entries(input.returns)) {
        if (!Number.isInteger(qty) || qty < 0) throw new CheckoutError('Return quantities must be whole numbers.');
        const indexes = key.startsWith('line:') ? [Number(key.slice(5))].filter(i => Number.isInteger(i) && items[i]) : items.flatMap((item, i) => item.variantId === key ? [i] : []);
        if (indexes.length !== 1) throw new CheckoutError('Select the exact order line to return.');
        const item = items[indexes[0]], original = Number(item.qty), returned = Number(item.returnedQty || 0);
        if (!Number.isInteger(original) || !Number.isInteger(returned) || qty > original - returned) throw new CheckoutError('Return quantity exceeds the pieces still with the customer.', 409);
        item.returnedQty = returned + qty; add(item, qty); count += qty;
      }
      if (!count) throw new CheckoutError('Choose at least one piece to return.');
      const subtotal = items.reduce((sum, item) => sum + Math.max(0, Number(item.qty) - Number(item.returnedQty || 0)) * Number(item.price || 0), 0);
      updates.items = items;
      const originalSubtotal = items.reduce((sum, item) => sum + Number(item.qty) * Number(item.price || 0), 0);
      updates.originalTotals = before.originalTotals || { ...before.totals, subtotal: originalSubtotal, total: Math.max(0, originalSubtotal - Number(before.totals?.discount || 0)) + Number(before.totals?.shipping || 0) };
      updates['totals.subtotal'] = subtotal;
      updates['totals.total'] = Math.max(0, subtotal - Math.min(subtotal, Number(before.totals?.discount || 0))) + Number(before.totals?.shipping || 0);
      messages.push('Return saved and outstanding stock restored');
    }
    if (target === 'cancelled' && target !== before.status) {
      for (const item of items) add(item, Math.max(0, Number(item.qty || 0) - Number(item.returnedQty || 0)));
    }
    // Read every affected product before any writes and apply all variants once.
    const products = [];
    const skipped = [];
    for (const [id, changes] of adjustments) {
      const productRef = db.collection('products').doc(id), productSnap = await transaction.get(productRef);
      if (!productSnap.exists) { skipped.push(id); continue; }
      const variants = (productSnap.data().variants || []).map(variant => ({ ...variant }));
      for (const [variantId, quantity] of changes) {
        const variant = variants.find(variant => variant.id === variantId);
        if (!variant || !Number.isInteger(Number(variant.stock)) || Number(variant.stock) < 0) throw new CheckoutError('A stock variant has changed. Check this product before continuing.', 409);
        variant.stock = Number(variant.stock) + quantity;
      }
      products.push({ ref: productRef, variants });
    }
    if (skipped.length) updates.stockRestorationSkipped = skipped;
    if (target !== before.status) { updates.status = target; messages.push('Status updated to ' + target); }
    const autoCollected = target === 'delivered' && before.status !== 'delivered' && before.payment?.method !== 'online';
    if (input.paymentPaid === false && before.payment?.paid) updates['payment.wasPaidBeforeCancellation'] = true;
    if (input.paymentPaid === false && before.payment?.fullyPaid) updates['payment.wasFullyPaidBeforeCancellation'] = true;
    if (input.paymentPaid !== undefined) { updates['payment.paid'] = input.paymentPaid; if (input.paymentPaid) updates['payment.paidAt'] = before.payment?.paidAt || now; }
    if (input.paymentFullyPaid !== undefined) updates['payment.fullyPaid'] = input.paymentFullyPaid;
    if (input.paymentFullyPaid === true || autoCollected) {
      updates['payment.paid'] = true; updates['payment.fullyPaid'] = true;
      updates['payment.paidAt'] = before.payment?.paidAt || now; updates['payment.fullyPaidAt'] = before.payment?.fullyPaidAt || now;
      updates['payment.collectedAmount'] = Number(before.payment?.collectedAmount ?? before.totals?.total ?? 0);
      if (!before.payment?.fullyPaid) updates['payment.collectedAmount'] = Number(before.totals?.total || 0);
    } else if (input.paymentPaid === true && !before.payment?.fullyPaid) updates['payment.collectedAmount'] = Number(before.payment?.depositAmount || 0);
    for (const product of products) transaction.update(product.ref, { variants: product.variants, totalStock: product.variants.reduce((sum, variant) => sum + Number(variant.stock || 0), 0) });
    transaction.update(ref, updates);
    return { before, status: target, messages, updates };
  });
}
