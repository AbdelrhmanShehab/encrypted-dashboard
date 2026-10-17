export const DAY_MS = 24 * 60 * 60 * 1000;

export function timestampMs(value) {
  if (!value) return 0;
  if (typeof value.toMillis === 'function') return value.toMillis();
  if (typeof value.toDate === 'function') return value.toDate().getTime();
  if (typeof value.seconds === 'number') return value.seconds * 1000;
  const result = new Date(value).getTime();
  return Number.isFinite(result) ? result : 0;
}

export function leadIntent(lead) {
  const activity = String(lead.lastActivity || lead.event || lead.intent || '').toLowerCase();
  if (['cart', 'add_to_cart', 'cart_add', 'abandoned', 'abandoned_cart'].includes(activity)) return 'cart';
  if (['view', 'click', 'product_view', 'product_interest'].includes(activity)) return 'view';
  return 'unknown';
}

export function isOpenLead(lead) {
  return !lead.isArchived && !['converted', 'purchased', 'completed', 'expired', 'dismissed'].includes(lead.status);
}

export function isActiveCart(lead, now = Date.now(), resetAt = 0, purchaseIndex = new Map()) {
  const updated = timestampMs(lead.lastCartAt || lead.updatedAt);
  return isOpenLead(lead) && !leadHasOrder(lead, purchaseIndex) && leadIntent(lead) === 'cart' && updated > 0 && updated >= Math.max(now - DAY_MS, resetAt) && updated <= now;
}

export function buildPurchaseIndex(orders) {
  const index = new Map();
  for (const order of orders) {
    if (['cancelled', 'payment_rejected'].includes(order.status)) continue;
    const emails = [order.contact?.email, order.customer?.email, order.delivery?.email].filter(Boolean).map(email => String(email).trim().toLowerCase());
    for (const item of order.items || []) for (const email of emails) {
      const key = email + ':' + item.productId;
      index.set(key, Math.max(index.get(key) || 0, timestampMs(order.createdAt)));
    }
  }
  return index;
}

export function leadHasOrder(lead, index) {
  const key = String(lead.email || '').trim().toLowerCase() + ':' + lead.productId;
  return index.has(key) && index.get(key) >= timestampMs(lead.lastCartAt || lead.updatedAt);
}

export function categoryForProduct(product, categories) {
  const value = String(product.category || '').trim().toLowerCase();
  return categories.find(category => [category.id, category.slug, category.name].some(key => key && String(key).trim().toLowerCase() === value)) || null;
}

export function buildProductStatistics(products, orders, engagement, resetAt = 0, salesMode = 'delivered') {
  const rows = new Map(products.map(product => [product.id, {
    id: product.id, title: product.title || 'Unnamed product', category: product.category || 'Uncategorized',
    image: product.images?.[0] || product.image || '/images/product-default.svg',
    clicks: 0, views: 0, cartAdds: 0, units: 0, orderCount: 0, revenue: 0,
  }]));
  for (const stats of engagement) {
    if (stats.isArchived) continue;
    // Legacy counters cannot be assigned to a post-reset reporting period.
    if (resetAt && stats.periodStartMs !== resetAt) continue;
    const productId = stats.productId || stats.id;
    if (!rows.has(productId)) rows.set(productId, { id: productId, title: stats.title || 'Removed product', category: 'Uncategorized', image: '/images/product-default.svg', clicks: 0, views: 0, cartAdds: 0, units: 0, orderCount: 0, revenue: 0 });
    const row = rows.get(productId);
    for (const key of ['clicks', 'views', 'cartAdds']) row[key] += Math.max(0, Number(stats[key]) || 0);
  }
  for (const order of orders) {
    const included = salesMode === 'active' ? ['pending', 'confirmed', 'shipped', 'delivered'].includes(order.status) : order.status === 'delivered';
    if (!included || timestampMs(order.createdAt) < resetAt) continue;
    const orderProducts = new Set();
    const lines = (order.items || []).map(item => ({ item, qty: Math.max(0, (Number(item.qty) || 0) - (Number(item.returnedQty) || 0)) }));
    const remainingSubtotal = lines.reduce((sum, { item, qty }) => sum + qty * Math.max(0, Number(item.price) || 0), 0);
    const discount = Math.min(remainingSubtotal, Math.max(0, Number(order.totals?.discount) || 0));
    for (const { item, qty } of lines) {
      if (!item.productId || qty === 0) continue;
      if (!rows.has(item.productId)) rows.set(item.productId, { id: item.productId, title: item.title || 'Removed product', category: item.category || 'Uncategorized', image: item.image || '/images/product-default.svg', clicks: 0, views: 0, cartAdds: 0, units: 0, orderCount: 0, revenue: 0 });
      const row = rows.get(item.productId);
      const gross = qty * Math.max(0, Number(item.price) || 0);
      row.units += qty;
      row.revenue += gross - (remainingSubtotal ? discount * gross / remainingSubtotal : 0);
      orderProducts.add(item.productId);
    }
    orderProducts.forEach(id => { rows.get(id).orderCount++; });
  }
  return [...rows.values()].map(row => ({ ...row, revenue: Math.round(row.revenue * 100) / 100 }));
}

export function getRefundRows(orders) {
  return orders.flatMap(order => (order.items || []).flatMap((item, index) => {
    const quantity = Math.min(Math.max(0, Number(item.qty) || 0), Math.max(0, Number(item.returnedQty) || 0));
    if (!quantity) return [];
    return [{ id: `${order.id}-${index}`, orderId: order.id, orderNumber: order.orderNumber || order.id.slice(0, 8),
      customer: `${order.delivery?.firstName || ''} ${order.delivery?.lastName || ''}`.trim() || order.customer?.name || 'Guest',
      email: order.contact?.email || order.customer?.email || '', phone: order.delivery?.phone || order.customer?.phone || '',
      title: item.title || 'Product', color: item.color || '', size: item.size || '', quantity,
      grossValue: quantity * (Number(item.price) || 0), status: order.status,
      updatedAt: order.updatedAt || order.createdAt, refundStatus: order.refund?.status || 'Not recorded',
      refundAmount: Number(order.refund?.amount) || 0,
      refundMethod: order.refund?.method || 'Not recorded', note: order.refund?.note || '' }];
  })).sort((a, b) => timestampMs(b.updatedAt) - timestampMs(a.updatedAt));
}

export function validateRefundPayment(data) {
  if (!data || typeof data.orderId !== 'string' || !data.orderId || data.orderId.includes('/') || data.orderId.length > 1500) return 'Choose a valid order';
  if (!['pending', 'partial', 'paid'].includes(data.status)) return 'Choose a refund payment status';
  if (typeof data.amount !== 'number' || !Number.isFinite(data.amount) || data.amount < 0 || Math.abs(data.amount * 100 - Math.round(data.amount * 100)) > 0.00001) return 'Enter a valid amount with at most two decimal places';
  if (data.status !== 'pending' && data.amount <= 0) return 'Enter the total amount already refunded';
  if (data.status === 'pending' && data.amount !== 0) return 'Use Partially paid or Paid when a payment has been made';
  if (!['cash', 'vodafone_cash', 'instapay', 'bank_transfer', 'other', 'not_recorded'].includes(data.method)) return 'Choose a refund method';
  if (data.status !== 'pending' && data.method === 'not_recorded') return 'Choose how the refund was paid';
  if (typeof data.note !== 'string' || data.note.length > 1000) return 'Notes must be at most 1000 characters';
  return null;
}
