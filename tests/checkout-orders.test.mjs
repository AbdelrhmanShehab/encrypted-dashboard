import test from 'node:test';
import assert from 'node:assert/strict';
import { createCheckout } from '../src/utils/checkoutService.js';
import { checkoutErrors, sanitizeCheckout } from '../src/utils/checkoutValidation.js';
import { updateOrder } from '../src/utils/orderUpdates.js';
import { orderFinancials } from '../src/utils/orderFinancials.js';
import { getOrderRevenue, REVENUE_MODES, calculateCategoryRevenue } from '../src/utils/revenueUtils.js';
import { readCompletePages } from '../src/utils/completePagination.js';

const input = () => ({ items: [{ productId: 'shirt', variantId: 'small', qty: 2 }], delivery: { firstName: 'Test', lastName: 'Buyer', phone: '01012345678', secondPhone: '01112345678', address: '10 Main Street', apartment: '2', city: 'Cairo' }, contact: { email: 'buyer@example.com' }, payment: { method: 'cod' } });
function database() {
  const states = new Map([
    ['products/shirt', { title: 'Shirt', price: 100, cost: 60, variants: [{ id: 'small', stock: 10, price: 100, cost: 0 }, { id: 'large', stock: 20 }] }],
    ['cities/Cairo', { fee: 30 }],
  ]);
  let sequence = 0, commits = 0, queue = Promise.resolve();
  const db = {
    collection(name) { return { doc(id = 'generated-' + ++sequence) { return { id, path: name + '/' + id }; } }; },
    runTransaction(callback) {
      const operation = queue.then(async () => {
        const writes = [];
        const result = await callback({
          async get(ref) { assert.equal(writes.length, 0, 'All reads precede writes'); const value = states.get(ref.path); return { exists: states.has(ref.path), data: () => structuredClone(value) }; },
          set(ref, value) { writes.push(() => states.set(ref.path, structuredClone(value))); },
          update(ref, value) { writes.push(() => { const data = structuredClone(states.get(ref.path)); for (const [key, val] of Object.entries(value)) { const keys = key.split('.'); let target = data; while (keys.length > 1) { const k = keys.shift(); target[k] ||= {}; target = target[k]; } target[keys[0]] = structuredClone(val); } states.set(ref.path, data); }); },
        });
        writes.forEach(write => write()); commits++; return result;
      });
      queue = operation.catch(() => {}); return operation;
    },
  };
  return { db, states, get commits() { return commits; } };
}
test('checkout rejects missing/malformed contact and delivery fields, quantities and variant IDs', () => {
  for (const email of ['', ' ', 'person@', 'person@example', 'x\n@example.com']) {
    const body = input(); body.contact.email = email; assert.ok(checkoutErrors(body).email); assert.throws(() => sanitizeCheckout(body));
  }
  for (const qty of [0, -1, 1.5, '2', Infinity, 10001]) { const body = input(); body.items[0].qty = qty; assert.ok(checkoutErrors(body).items); }
  const body = input(); body.delivery.firstName = ' '; body.delivery.phone = '01912345678'; body.items[0].variantId = '../bad';
  assert.ok(checkoutErrors(body).firstName); assert.ok(checkoutErrors(body).phone); assert.ok(checkoutErrors(body).items);
});
test('server ignores forged price, shipping, discounts, status, payment flags and identity', async () => {
  const { db, states } = database(); const body = input();
  Object.assign(body, { status: 'delivered', userId: 'victim', isManual: true, totals: { shipping: 0, discount: 200, total: 0 } });
  Object.assign(body.items[0], { price: 1, cost: -100, returnedQty: 2 }); Object.assign(body.payment, { paid: true, fullyPaid: true, depositAmount: 999 });
  const result = await createCheckout(db, body, 'checkout-reference-123', { uid: 'buyer', email: 'buyer@example.com', email_verified: true });
  const saved = states.get('orders/' + result.orderId);
  assert.equal(saved.status, 'pending'); assert.equal(saved.userId, 'buyer'); assert.equal(saved.isManual, false);
  assert.deepEqual(saved.totals, { subtotal: 200, discount: 0, shipping: 30, total: 230 });
  assert.equal(saved.payment.paid, false); assert.equal(saved.payment.fullyPaid, false); assert.equal(saved.items[0].cost, 0);
  assert.equal(states.get('products/shirt').variants[0].stock, 8);
});
test('checkout atomically aggregates multiple variants and repeated variant lines', async () => {
  const { db, states } = database(); const body = input(); body.items.push({ productId: 'shirt', variantId: 'large', qty: 3 }, { productId: 'shirt', variantId: 'small', qty: 1 });
  await createCheckout(db, body, 'multi-variant-reference');
  assert.deepEqual(states.get('products/shirt').variants.map(v => v.stock), [7, 17]);
  assert.equal(states.get('products/shirt').totalStock, 24);
});
test('missing cities, invalid variants and insufficient aggregated stock leave no writes', async () => {
  for (const mutate of [body => { body.delivery.city = 'Unknown'; }, body => { body.items[0].variantId = 'missing'; }, body => { body.items.push({ productId: 'shirt', variantId: 'small', qty: 10 }); }]) {
    const h = database(), body = input(); mutate(body);
    await assert.rejects(createCheckout(h.db, body, 'invalid-reference-123'));
    assert.equal(h.commits, 0); assert.equal(h.states.size, 2); assert.equal(h.states.get('products/shirt').variants[0].stock, 10);
  }
});
test('checkout retries, including concurrent requests, return one order without another deduction', async () => {
  const { db, states } = database();
  const results = await Promise.all([createCheckout(db, input(), 'idempotent-reference'), createCheckout(db, input(), 'idempotent-reference')]);
  assert.equal(results[0].orderId, results[1].orderId); assert.equal(results[1].duplicate, true);
  assert.equal([...states.keys()].filter(key => key.startsWith('orders/')).length, 1);
  assert.equal(states.get('products/shirt').variants[0].stock, 8);
  const changed = input(); changed.items[0].qty = 3;
  await assert.rejects(createCheckout(db, changed, 'idempotent-reference'), { status: 409 });
});
test('discounts require an active server offer and personal offers require verified identity', async () => {
  const { db, states } = database(), body = input(); body.couponCode = 'SAVE';
  states.set('offers/SAVE', { isActive: false, type: 'all', discountPercentage: 50 });
  await assert.rejects(createCheckout(db, body, 'disabled-offer-reference'));
  states.set('offers/SAVE', { isActive: true, type: 'all', discountPercentage: 10, isPersonal: true, personalEmail: 'buyer@example.com' });
  await assert.rejects(createCheckout(db, body, 'personal-offer-reference'));
  const result = await createCheckout(db, body, 'valid-offer-reference', { uid: 'buyer', email: 'buyer@example.com', email_verified: true });
  assert.equal(result.order.totals.discount, 20); assert.equal(result.order.totals.total, 210);
});
test('cancellation restores only outstanding quantities and every variant once; repeat is harmless', async () => {
  const { db, states } = database();
  states.set('orders/order', { status: 'confirmed', items: [{ productId: 'shirt', variantId: 'small', qty: 5, returnedQty: 2 }, { productId: 'shirt', variantId: 'large', qty: 4, returnedQty: 1 }] });
  await updateOrder(db, { orderId: 'order', status: 'cancelled' }); await updateOrder(db, { orderId: 'order', status: 'cancelled' });
  assert.deepEqual(states.get('products/shirt').variants.map(v => v.stock), [13, 23]);
  assert.equal(states.get('products/shirt').totalStock, 36);
});
test('returns distinguish identical variant IDs on different products and reject ambiguous legacy keys', async () => {
  const { db, states } = database();
  states.set('products/other', { variants: [{ id: 'small', stock: 4 }] });
  states.set('orders/order', { status: 'delivered', items: [{ productId: 'shirt', variantId: 'small', qty: 3, price: 100 }, { productId: 'other', variantId: 'small', qty: 2, price: 200 }], totals: { subtotal: 700, shipping: 30, total: 730 } });
  await assert.rejects(updateOrder(db, { orderId: 'order', action: 'partial_return', returns: { small: 1 } }));
  await updateOrder(db, { orderId: 'order', action: 'partial_return', returns: { 'line:0': 1, 'line:1': 2 } });
  assert.equal(states.get('products/shirt').variants[0].stock, 11); assert.equal(states.get('products/other').variants[0].stock, 6);
  assert.equal(states.get('orders/order').totals.total, 230);
});
test('status and payment validation blocks terminal changes and payment rejection bypasses', async () => {
  for (const [status, change] of [['shipped', { status: 'cancelled' }], ['delivered', { paymentPaid: false }], ['confirmed', { status: 'shipped', paymentPaid: false }], ['cancelled', { status: 'pending' }], ['pending', { status: 'delivered' }], ['pending', { paymentPaid: 'true' }]]) {
    const { db, states } = database(); states.set('orders/order', { status, items: [] });
    await assert.rejects(updateOrder(db, { orderId: 'order', ...change })); assert.equal(states.get('orders/order').status, status);
  }
});
test('shared financial formulas rebuild returns once, preserve losses and distinguish cash from sales', () => {
  const order = { status: 'delivered', items: [{ productId: 'p', qty: 3, returnedQty: 1, price: 100, cost: 150 }], totals: { subtotal: 200, total: 210, shipping: 30, discount: 20 }, payment: { fullyPaid: true }, refund: { status: 'paid', amount: 100 } };
  const values = orderFinancials(order);
  assert.equal(values.grossSales, 300); assert.equal(values.returns, 100); assert.equal(values.netSales, 180); assert.equal(values.profit, -120);
  assert.equal(values.receivedCash, 310); assert.equal(values.collectedCash, 210); assert.equal(values.estimatedCollections, true);
  assert.equal(getOrderRevenue(order, REVENUE_MODES.GROSS), 300); assert.equal(getOrderRevenue(order, REVENUE_MODES.OPERATIONAL), -120);
  assert.equal(Object.values(calculateCategoryRevenue([order], REVENUE_MODES.GROSS)).reduce((sum, n) => sum + n, 0), 300);
  assert.ok(orderFinancials({ ...order, totals: { ...order.totals, subtotal: 100 } }).issues.includes('subtotal_mismatch'));
});
test('report pagination reads beyond 1000 rows, fails closed on any page failure and supports cancellation', async () => {
  const rows = Array.from({ length: 1503 }, (_, i) => ({ id: String(i) })); let pages = 0;
  const complete = await readCompletePages(async cursor => { pages++; const start = cursor ? Number(cursor) : 0; return { docs: rows.slice(start, start + 500), nextCursor: start + 500 < rows.length ? String(start + 500) : null }; });
  assert.equal(complete.docs.length, 1503); assert.equal(pages, 4);
  await assert.rejects(readCompletePages(async cursor => { if (cursor) throw new Error('network'); return { docs: rows.slice(0, 500), nextCursor: '500' }; }));
  assert.equal(await readCompletePages(async () => { throw new Error('must not read'); }, () => {}, () => true), null);
});

test('missing internal cost does not block a valid purchase or invent a zero cost', async () => {
  const { db, states } = database();
  const product = states.get('products/shirt'); delete product.cost; delete product.variants[0].cost;
  const result = await createCheckout(db, input(), 'missing-cost-reference');
  assert.equal(result.order.items[0].cost, null);
  assert.ok(orderFinancials(result.order).issues.includes('missing_cost'));
  assert.equal(orderFinancials(result.order).profit, 0);
});

test('rejecting payment does not erase historical cash received before a cancellation', async () => {
  const { db, states } = database();
  states.set('orders/order', { status: 'confirmed', items: [{ productId: 'shirt', variantId: 'small', qty: 1, price: 100, cost: 60 }], totals: { subtotal: 100, total: 130, shipping: 30 }, payment: { paid: true, fullyPaid: false, depositAmount: 50 } });
  await updateOrder(db, { orderId: 'order', paymentPaid: false });
  const financials = orderFinancials(states.get('orders/order'));
  assert.equal(financials.grossSales, 0); assert.equal(financials.receivedCash, 50); assert.equal(financials.collectedCash, 50);
  assert.ok(financials.issues.includes('legacy_collection_estimate'));
});
test('only a customized-hoodie deposit must be verified before a cash order is confirmed', async () => {
  const place = payment => { const h = database(); h.states.set('orders/order', { status: 'pending', items: [], totals: { total: 980 }, payment: { method: 'cod', paid: false, ...payment } }); return h; };
  const regular = place({ depositType: 'none', depositAmount: 0 });
  await assert.rejects(updateOrder(regular.db, { orderId: 'order', paymentPaid: true }), /no deposit/);
  await updateOrder(regular.db, { orderId: 'order', status: 'confirmed' });
  assert.equal(regular.states.get('orders/order').status, 'confirmed');
  const custom = place({ depositType: 'deposit', depositAmount: 190, depositPercent: 20 });
  await assert.rejects(updateOrder(custom.db, { orderId: 'order', status: 'confirmed' }), /deposit before confirming/);
  await updateOrder(custom.db, { orderId: 'order', paymentPaid: true });
  assert.equal(custom.states.get('orders/order').payment.collectedAmount, 190);
  await updateOrder(custom.db, { orderId: 'order', status: 'confirmed' });
  assert.equal(custom.states.get('orders/order').status, 'confirmed');
});
