import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateItemMetrics, calculateClientMetrics, normalizeOrderForOverview, calculateRevenueMetrics, businessOverviewXml } from '../src/utils/businessOverviewUtils.js';
import { overviewDay, overviewTimestamp, matchesOverviewDate, formatOverviewDate } from '../src/utils/overviewDates.js';
import { validCashAmount } from '../src/utils/overviewFinance.js';
import { addCashEntry, removeOutsideCash, updateCashBalance } from '../src/utils/cashLedger.js';

const actor = { uid: 'admin', email: 'admin@example.com' };
function fakeDb() {
  const states = new Map([['settings/cashflowBalances', { bankAccount: 100, cash: 20, instaPay: 77 }]]);
  let sequence = 0;
  const db = {
    collection(name) { return { doc(id = 'auto-' + ++sequence) { return { id, path: name + '/' + id }; } }; },
    async runTransaction(callback) {
      const writes = [];
      const result = await callback({
        async get(ref) { assert.equal(writes.length, 0, 'Firestore reads must precede writes'); return { exists: states.has(ref.path), data: () => states.get(ref.path) }; },
        set(ref, data, options) { writes.push(() => states.set(ref.path, options?.merge ? { ...states.get(ref.path), ...data } : data)); },
        update(ref, data) { writes.push(() => states.set(ref.path, { ...states.get(ref.path), ...data })); },
      });
      for (const write of writes) write();
      return result;
    },
  };
  return { db, states };
}
const order = (overrides = {}) => ({ id: 'order-1', status: 'delivered', createdAt: '2026-10-17T10:00:00Z', delivery: { phone: '01012345678' }, items: [{ productId: 'p1', title: 'Shirt', qty: 3, price: 400, cost: 250 }], totals: { total: 1220, shipping: 20 }, ...overrides });

test('profit uses historical price minus cost: 3 x 150 = 450, even for removed products', () => {
  const [item] = calculateItemMetrics([], [order()]);
  assert.equal(item.profit, 450); assert.equal(item.total, 1200); assert.equal(item.isHistorical, true);
  assert.deepEqual(item.profitBreakdown, [{ qty: 3, price: 400, cost: 250, unitProfit: 150, total: 450 }]);
  const [changed] = calculateItemMetrics([{ id: 'p1', price: 900, cost: 800 }], [order()]);
  assert.equal(changed.profit, 450); assert.equal(changed.total, 1200);
});
test('profit preserves losses and explicit zero costs, omits unknown costs and separates price changes', () => {
  const [item] = calculateItemMetrics([], [order({ items: [
    { productId: 'p1', qty: 2, returnedQty: 1, price: 100, cost: 150 },
    { productId: 'p1', qty: 1, price: 200, cost: 0 },
    { productId: 'p1', qty: 1, price: 300 },
  ] })]);
  assert.equal(item.profit, 150); assert.equal(item.missingCostQty, 1); assert.equal(item.profitBreakdown.length, 2);
  assert.equal(normalizeOrderForOverview(order({ items: [{ productId: 'p1', qty: 1, price: 20, cost: 0 }] }), { p1: 90 }).profit, 20);
  assert.equal(normalizeOrderForOverview(order({ items: [{ qty: 1, price: 100, cost: 150 }] })).profit, -50);
});
test('gross sales excludes shipping, expenses after refunds adds refunds, and returned totals are not deducted twice', () => {
  const metrics = calculateRevenueMetrics([order({ items: [{ productId: 'p1', qty: 3, returnedQty: 1, price: 200, cost: 100 }], totals: { subtotal: 400, shipping: 20, total: 420 } })], [{ cost: 1000 }]);
  assert.equal(metrics.revenueBeforeRefunds, 600);
  assert.equal(metrics.refunds, 200); assert.equal(metrics.revenueAfterRefunds, 400);
  assert.equal(metrics.totalExpenses, 1000); assert.equal(metrics.expensesAfterRefunds, 1200);
  assert.equal(metrics.revenueAfterExpenses, -600);
  assert.equal(calculateRevenueMetrics([order({ items: [{ qty: 1, price: 100 }], totals: { total: 120, shipping: 20 } })]).revenueBeforeRefunds, 100);
});
test('reconciliation handles discounts, manual sales and excludes rejected or cancelled orders', () => {
  const metrics = calculateRevenueMetrics([order({ source: 'instagram', totals: { discount: 50 } }), order({ status: 'cancelled' }), order({ status: 'payment_rejected' })]);
  assert.equal(metrics.manualRevenue, 1200); assert.equal(metrics.websiteRevenue, 0); assert.equal(metrics.revenueAfterRefunds, 1150);
  const returned = calculateRevenueMetrics([order({ items: [{ qty: 1, returnedQty: 1, price: 100 }], totals: { discount: 20 } })]);
  assert.equal(returned.revenueAfterRefunds, 0); assert.equal(returned.discounts, 0);
});
test('client first and last dates are independent of input order and normalized phone grouping', () => {
  const old = order({ id: 'old', createdAt: { seconds: 100 } });
  const recent = order({ id: 'recent', createdAt: { toMillis: () => 300000 }, delivery: { phone: '+20 1012345678' } });
  for (const orders of [[recent, old], [old, recent]]) {
    const clients = calculateClientMetrics(orders);
    assert.equal(clients.length, 1); assert.equal(overviewTimestamp(clients[0].lastOrderDate), 300000); assert.equal(overviewTimestamp(clients[0].firstOrderDate), 100000);
  }
});
test('Egypt date filters include local midnight, inclusive date ranges and exclude missing dates', () => {
  const now = Date.parse('2026-10-17T08:00:00Z');
  assert.equal(overviewDay('2026-10-16T22:00:00Z'), '2026-10-17');
  assert.equal(matchesOverviewDate('2026-10-16T22:00:00Z', 'today', {}, now), true);
  assert.equal(matchesOverviewDate('2026-10-11', '7days', {}, now), true);
  assert.equal(matchesOverviewDate('2026-10-10', '7days', {}, now), false);
  assert.equal(matchesOverviewDate(null, 'today', {}, now), false);
  assert.equal(matchesOverviewDate('bad', '30days', {}, now), false);
  assert.equal(matchesOverviewDate('2026-10-17', 'custom', { start: '2026-10-17', end: '2026-10-17' }, now), true);
  assert.equal(formatOverviewDate(null), 'Date unavailable');
});
test('new cash increases only its source account and retries do not credit twice', async () => {
  const { db, states } = fakeDb();
  const body = { kind: 'income', source: 'bankAccount', amount: '500.25', requestId: 'request-1234567890' };
  await addCashEntry(db, body, actor); await addCashEntry(db, body, actor);
  assert.equal(states.get('settings/cashflowBalances').bankAccount, 600.25);
  assert.equal(states.get('settings/cashflowBalances').cash, 20);
  assert.equal(states.get('settings/cashflowBalances').instaPay, 77);
  assert.equal(states.get('cashflow_entries/request-1234567890').amount, 500.25);
  await assert.rejects(addCashEntry(db, { ...body, amount: 5 }, actor), { status: 409 });
});
test('money outside never changes balances and delete retains an archived audit record', async () => {
  const { db, states } = fakeDb(); const initial = { ...states.get('settings/cashflowBalances') };
  const id = 'outside-123456789';
  await addCashEntry(db, { kind: 'outside', title: 'Supplier', amount: 90, requestId: id }, actor);
  await removeOutsideCash(db, id, actor); await removeOutsideCash(db, id, actor);
  assert.deepEqual(states.get('settings/cashflowBalances'), initial);
  assert.equal(states.get('cashflow_entries/' + id).title, 'Supplier');
  assert.equal(states.get('cashflow_entries/' + id).isArchived, true);
  assert.equal(states.get('cashflow_entries/' + id).archivedBy, actor.uid);
});
test('balance edits are partial, audited, and reject stale edits or deleting new cash', async () => {
  const { db, states } = fakeDb();
  await updateCashBalance(db, { account: 'bankAccount', amount: 900, expectedAmount: 100 }, actor);
  assert.equal(states.get('settings/cashflowBalances').cash, 20);
  assert.ok([...states.keys()].some(key => key.startsWith('activity_logs/')));
  await assert.rejects(updateCashBalance(db, { account: 'bankAccount', amount: 50, expectedAmount: 100 }, actor), { status: 409 });
  assert.equal(states.get('settings/cashflowBalances').bankAccount, 900);
  await addCashEntry(db, { kind: 'income', source: 'cash', amount: 1, requestId: 'income-1234567890' }, actor);
  await assert.rejects(removeOutsideCash(db, 'income-1234567890', actor));
});
test('cash rejects invalid amounts, unknown accounts and malformed input without writes', async () => {
  for (const value of [null, '', NaN, Infinity, -1, 0, true, [], {}, '1e3', '1.001', 0.001]) assert.throws(() => validCashAmount(value));
  assert.equal(validCashAmount('0', true), 0);
  const { db, states } = fakeDb();
  await assert.rejects(addCashEntry(db, { kind: 'income', source: 'instaPay', amount: 1, requestId: 'invalid-123456789' }, actor));
  await assert.rejects(addCashEntry(db, null, actor));
  await assert.rejects(updateCashBalance(db, {}, actor));
  assert.equal(states.size, 1);
});
test('Excel includes matching expenses, profit and Cairo dates, and removes retired cash figures', () => {
  const input = order();
  const xml = businessOverviewXml({ summary: { totalProfit: 450 }, revenues: calculateRevenueMetrics([input], [{ cost: 1000 }]), clients: calculateClientMetrics([input]), orders: [normalizeOrderForOverview(input)], cashflow: { bankAccount: 500 } });
  assert.match(xml, /Expenses After Refunds/); assert.match(xml, /Latest Order \(Cairo\)/); assert.match(xml, /Order Date \(Cairo\)/); assert.match(xml, /17 Oct 2026/);
  assert.doesNotMatch(xml, /InstaPay|Total Liquid Cash Flow/);
});
