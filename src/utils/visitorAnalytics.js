export const funnelSteps = ['visit', 'product_view', 'add_to_cart', 'checkout_started', 'order_placed'];
const inactivityMs = 30 * 60 * 1000;

export function summarizeVisitors(sessions, orders, now) {
  const funnel = funnelSteps.map(kind => ({ kind, count: 0 }));
  const products = new Map();
  const product = id => {
    if (!products.has(id)) products.set(id, { id, views: 0, carts: 0, viewedCarts: 0, orders: 0, itemSales: 0 });
    return products.get(id);
  };
  const journeys = sessions.map(({ id, startedAt, lastAt, device, events }) => {
    let step = 0;
    const viewed = new Set();
    const added = new Set();
    const timeline = [...events].sort((a, b) => a.at - b.at);
    for (const event of timeline) {
      if (event.kind === funnelSteps[step]) funnel[step++].count++;
      if (event.productId && event.kind === 'product_view') viewed.add(event.productId);
      if (event.productId && event.kind === 'add_to_cart') added.add(event.productId);
    }
    for (const key of viewed) product(key).views++;
    for (const key of added) {
      const row = product(key);
      row.carts++;
      if (viewed.has(key)) row.viewedCarts++;
    }
    const kinds = new Set(timeline.map(event => event.kind));
    const outcome = kinds.has('order_placed') ? 'order placed'
      : now - lastAt < inactivityMs ? 'active'
      : kinds.has('checkout_started') ? 'checkout abandoned'
      : kinds.has('add_to_cart') ? 'cart abandoned' : 'browsed';
    return { id, startedAt, lastAt, device, outcome, timeline: timeline.map(({ kind, page, productId, at }) => ({ kind, page, productId, at })) };
  });
  let ordersPlaced = 0;
  for (const order of orders) {
    if (order.isManual || order.source === 'manual' || order.isArchived ||
      ['cancelled', 'payment_rejected'].includes(order.status)) continue;
    ordersPlaced++;
    const counted = new Set();
    for (const item of order.items || []) {
      if (typeof item.productId !== 'string' || !item.productId) continue;
      const row = product(item.productId);
      if (!counted.has(item.productId)) row.orders++;
      counted.add(item.productId);
      const amount = Number(item.qty) * Number(item.price);
      if (Number.isFinite(amount) && amount >= 0) row.itemSales += amount;
    }
  }
  return { funnel, journeys, products: [...products.values()].sort((a, b) => b.views - a.views || b.orders - a.orders), ordersPlaced };
}
