import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizeVisitors } from '../src/utils/visitorAnalytics.js';

test('funnel counts ordered steps, cart rate is scoped to viewers and orders come from the server', () => {
  const now = 4_000_000;
  const session = (id, events, lastAt = 1) => ({ id, startedAt: 1, lastAt, device: 'mobile', events });
  const event = (kind, at, productId) => ({ kind, at, productId });
  const result = summarizeVisitors([
    session('complete', [event('visit', 1), event('product_view', 2, 'hoodie'), event('add_to_cart', 3, 'hoodie'), event('checkout_started', 4), event('order_placed', 5)]),
    session('direct', [event('visit', 1), event('add_to_cart', 2, 'hoodie')]),
    session('pending', [event('visit', 1), event('product_view', 3, 'hoodie'), event('checkout_started', 2)], now),
  ], [
    { status: 'delivered', items: [{ productId: 'hoodie', qty: 2, price: 100 }, { productId: 'hoodie', qty: 1, price: 90 }] },
    { status: 'pending', items: [] },
    { status: 'cancelled', items: [{ productId: 'hoodie', qty: 9, price: 100 }] },
    { status: 'delivered', isManual: true, items: [] },
  ], now);
  assert.deepEqual(result.funnel.map(step => step.count), [3, 2, 1, 1, 1]);
  assert.deepEqual(result.journeys.map(row => row.outcome), ['order placed', 'cart abandoned', 'active']);
  assert.deepEqual(result.products, [{ id: 'hoodie', views: 2, carts: 2, viewedCarts: 1, orders: 1, itemSales: 290 }]);
  assert.equal(result.ordersPlaced, 2);
});
