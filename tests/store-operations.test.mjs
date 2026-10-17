import test from 'node:test';
import assert from 'node:assert/strict';
import { buildProductStatistics, buildPurchaseIndex, categoryForProduct, DAY_MS, getRefundRows, isActiveCart, isOpenLead, leadHasOrder, leadIntent, timestampMs, validateRefundPayment } from '../src/utils/storeOperations.js';
import { customerKeyForOrder } from '../src/utils/customerIdentity.js';
import { productReportXml } from '../src/utils/productReport.js';
import { archiveTracking } from '../src/utils/archiveTracking.js';

test('timestamps accept Firestore, Date and ISO values', () => {
  assert.equal(timestampMs({ seconds: 12 }), 12000);
  assert.equal(timestampMs({ toMillis: () => 12000 }), 12000);
  assert.equal(timestampMs(new Date(12000)), 12000);
  assert.equal(timestampMs('bad'), 0);
});
test('carts expire at 24 hours, ignore conversions, and respect reset boundaries', () => {
  const now = Date.now();
  const lead = { status: 'pending', lastActivity: 'add_to_cart', updatedAt: new Date(now - 1000) };
  assert.equal(isActiveCart(lead, now), true);
  assert.equal(isActiveCart({ ...lead, updatedAt: new Date(now - DAY_MS - 1) }, now), false);
  assert.equal(isActiveCart({ ...lead, status: 'converted' }, now), false);
  assert.equal(isActiveCart(lead, now, now - 500), false);
  assert.equal(isActiveCart({ ...lead, lastCartAt: new Date(now - DAY_MS - 1) }, now), false);
  assert.equal(leadIntent({ lastActivity: 'product_view' }), 'view');
  assert.equal(leadIntent({ lastActivity: 'click' }), 'view');
  assert.equal(isOpenLead({ status: 'offered' }), true);
});
test('deleted categories are not revived from product metadata', () => {
  const categories = [{ id: 'cat-1', name: 'T-Shirts', slug: 't-shirts' }];
  for (const value of ['cat-1', 'T-Shirts', 't-shirts']) assert.equal(categoryForProduct({ category: value }, categories)?.id, 'cat-1');
  assert.equal(categoryForProduct({ category: 'deleted-category' }, categories), null);
  assert.equal(categoryForProduct({ category: 't-shirts' }, []), null);
});
test('completed checkouts stop appearing as abandoned carts even when old lead status was not updated', () => {
  const now = Date.now();
  const lead = { email: 'BUYER@example.com', productId: 'p', lastActivity: 'cart', updatedAt: new Date(now - 1000) };
  const index = buildPurchaseIndex([{ id: 'o', status: 'pending', createdAt: new Date(now), contact: { email: 'buyer@example.com' }, items: [{ productId: 'p', qty: 1 }] }]);
  assert.equal(leadHasOrder(lead, index), true);
  assert.equal(isActiveCart(lead, now, 0, index), false);
  assert.equal(leadHasOrder({ ...lead, updatedAt: new Date(now + 1000) }, index), false);
});
test('new-period engagement joins by product ID without overwriting archived counters', () => {
  const rows = buildProductStatistics([{ id: 'p' }], [], [{ id: 'p', isArchived: true, views: 999 }, { id: 'p__1000', productId: 'p', periodStartMs: 1000, views: 2 }], 1000);
  assert.equal(rows.length, 1); assert.equal(rows[0].views, 2);
});
test('customer links use the same phone/email hierarchy and keep unidentified buyers separate', () => {
  assert.equal(customerKeyForOrder({ id: 'a', delivery: { phone: '+20 1012345678' } }), customerKeyForOrder({ id: 'b', customer: { phone: '01012345678' } }));
  assert.equal(customerKeyForOrder({ id: 'a', contact: { email: 'BUYER@example.com' } }), 'email:buyer@example.com');
  assert.equal(customerKeyForOrder({ id: 'a', contact: { email: 'guest@unknown.com' } }), 'order:a');
});
test('statistics use exact product IDs, delivered units after returns and proportional discounts', () => {
  const products = [{ id: 'a', title: 'Same name' }, { id: 'b', title: 'Same name' }];
  const order = { id: 'o1', status: 'delivered', createdAt: new Date(), totals: { discount: 30, shipping: 99 }, items: [
    { productId: 'a', price: 100, qty: 3, returnedQty: 1 },
    { productId: 'b', price: 100, qty: 1 },
  ] };
  const rows = buildProductStatistics(products, [order, { ...order, id: 'cancelled', status: 'cancelled' }], [{ id: 'a', purchases: 999, revenue: 99999, clicks: 10 }]);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map(row => [row.id, row.units, row.revenue, row.orderCount]), [['a', 2, 180, 1], ['b', 1, 90, 1]]);
  assert.equal(rows[0].clicks, 10);
});
test('one order with multiple variants is counted once for the product', () => {
  const rows = buildProductStatistics([], [{ id: 'o', status: 'delivered', items: [{ productId: 'p', title: 'Archived', qty: 1, price: 50 }, { productId: 'p', qty: 2, price: 50 }] }], []);
  assert.equal(rows[0].units, 3); assert.equal(rows[0].orderCount, 1); assert.equal(rows[0].revenue, 150);
});
test('the pending-orders switch matches the 500 versus 900 EGP example', () => {
  const orders = Array.from({ length: 10 }, (_, i) => ({ id: String(i), status: i < 6 ? 'delivered' : 'pending', items: [{ productId: 'p', qty: 1, returnedQty: i === 0 ? 1 : 0, price: 100 }] }));
  assert.equal(buildProductStatistics([], orders, [])[0].revenue, 500);
  assert.equal(buildProductStatistics([], orders, [], 0, 'active')[0].revenue, 900);
});
test('refund payment validation rejects invalid amounts and incomplete payment records', () => {
  const data = { orderId: 'order', status: 'paid', amount: 100.5, method: 'cash', note: '' };
  assert.equal(validateRefundPayment(data), null);
  for (const change of [{ amount: -1 }, { amount: NaN }, { amount: 1.001 }, { method: 'not_recorded' }, { status: 'pending', amount: 100 }, { orderId: '../other' }]) assert.ok(validateRefundPayment({ ...data, ...change }));
});
test('archived engagement and cart records stay out of the working views', () => {
  assert.equal(isOpenLead({ isArchived: true, status: 'pending' }), false);
  assert.equal(buildProductStatistics([{ id: 'p' }], [], [{ id: 'p', isArchived: true, views: 999 }])[0].views, 0);
});
test('reset statistics exclude historic sales and unversioned legacy engagement', () => {
  const resetAt = 10000;
  const rows = buildProductStatistics([{ id: 'p' }], [{ id: 'old', status: 'delivered', createdAt: new Date(9000), items: [{ productId: 'p', qty: 1, price: 100 }] }], [{ id: 'p', clicks: 999, updatedAt: new Date(11000) }], resetAt);
  assert.equal(rows[0].units, 0); assert.equal(rows[0].clicks, 0);
  assert.equal(buildProductStatistics([{ id: 'p' }], [], [{ id: 'p', clicks: 2, periodStartMs: resetAt }], resetAt)[0].clicks, 2);
});
test('refunds show actual returned quantities and do not claim payment was sent', () => {
  const rows = getRefundRows([{ id: 'order', customer: { name: 'Buyer' }, items: [{ title: 'Shirt', qty: 2, returnedQty: 1, price: 100 }, { title: 'Other', qty: 1, returnedQty: 0 }] }]);
  assert.equal(rows.length, 1); assert.equal(rows[0].quantity, 1); assert.equal(rows[0].grossValue, 100);
  assert.equal(rows[0].refundStatus, 'Not recorded');
});
test('Excel report exports filtered rows with safe XML and precise labels', () => {
  const xml = productReportXml([{ id: 'a', title: 'A & <B>', category: 'Shirts', views: 3, clicks: 2, cartAdds: 1, units: 1, orderCount: 1, revenue: 90.25 }], 'Since reset');
  assert.ok(xml.includes('A &amp; &lt;B&gt;')); assert.ok(xml.includes('90.25'));
  assert.ok(xml.includes('Since reset')); assert.ok(xml.includes('Not additive'));
});

function fakeDb(seed) {
  const records = new Map(Object.entries(seed)); let sequence = 0;
  const db = { collection(name) {
    const col = { id: name, doc(id = 'run-' + ++sequence) {
      const key = name + '/' + id;
      const ref = { id, collection: sub => db.collection(key + '/' + sub), async set(data, options) { records.set(key, options?.merge ? { ...records.get(key), ...data } : data); }, async update(data) { records.set(key, { ...records.get(key), ...data }); }, async get() { return { id, ref, exists: records.has(key), data: () => records.get(key) }; }, _key: key };
      return ref;
    }, async add(data) { return col.doc().set(data); }, orderBy() { return { limit(size) {
      let after = '';
      return { startAfter(snapshot) { after = snapshot.id; return this; }, async get() {
        const keys = [...records.keys()].filter(key => key.startsWith(name + '/') && key.slice(name.length + 1).indexOf('/') < 0 && key.slice(name.length + 1) > after).sort().slice(0, size);
        const docs = await Promise.all(keys.map(key => col.doc(key.slice(name.length + 1)).get()));
        return { docs, size: docs.length };
      } };
    } }; } };
    return col;
  }, async runTransaction(callback) { return callback({ get: ref => ref.get(), set: (ref, value) => records.set(ref._key, value), update: (ref, value) => records.set(ref._key, { ...records.get(ref._key), ...value }), delete: ref => { throw new Error('Tracking archiving must never delete records'); } }); } };
  return { db, records };
}
test('cart archive preserves records and keeps interests and sales unchanged', async () => {
  const { db, records } = fakeDb({ 'leads/cart': { lastActivity: 'cart' }, 'leads/interest': { lastActivity: 'view' }, 'orders/real-sale': { status: 'delivered' }, 'products/p': { stock: 5 } });
  const result = await archiveTracking(db, 'carts', { uid: 'admin' });
  assert.equal(result.archived, 1); assert.equal(records.get('leads/cart').isArchived, true); assert.equal(records.has('leads/interest'), true);
  assert.equal(records.has('orders/real-sale'), true); assert.equal(records.has('products/p'), true);
  assert.ok([...records.keys()].some(key => key.includes('/documents/cart')));
});
test('statistics archive paginates beyond 100 records without deleting any source data', async () => {
  const seed = { 'products/p': { title: 'Keep' } };
  for (let index = 0; index < 205; index++) seed['productStats/' + index.toString().padStart(3, '0')] = { clicks: 20 };
  const { db, records } = fakeDb(seed);
  const result = await archiveTracking(db, 'statistics', { uid: 'admin' });
  assert.equal(result.archived, 205); assert.equal(records.has('products/p'), true);
  assert.equal([...records.keys()].filter(key => key.startsWith('productStats/')).length, 205);
  assert.equal([...records.keys()].filter(key => key.includes('/documents/')).length, 205);
});
