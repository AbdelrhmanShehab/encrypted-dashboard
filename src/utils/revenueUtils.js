/**
 * revenueUtils.js
 * Centralized revenue calculation utility.
 * Supports three business perspectives:
 *   - Gross Revenue          : Product sales only (subtotal, excluding shipping paid to carrier)
 *   - Operational Revenue    : After product/item costs, before cash collection
 *   - Net Collected Revenue  : Only settled/collected money, after product costs
 *
 * Add future modes (Net Profit, Tax-adjusted, etc.) here without touching pages.
 */

/* ─── MODE CONSTANTS ────────────────────────────────────────────── */
export const REVENUE_MODES = {
  GROSS:         'gross',
  OPERATIONAL:   'operational',
  NET_COLLECTED: 'net_collected',
};

export const REVENUE_MODE_CONFIG = {
  [REVENUE_MODES.GROSS]: {
    label:       'Gross Revenue',
    shortLabel:  'Gross',
    icon:        '📊',
    color:       'indigo',
    description: 'Product sales revenue only (subtotal). Shipping fees are excluded as they belong to the carrier.',
  },
  [REVENUE_MODES.OPERATIONAL]: {
    label:       'Operational Revenue',
    shortLabel:  'Operational',
    icon:        '⚙️',
    color:       'amber',
    description: 'Product revenue after deducting item purchase costs.',
  },
  [REVENUE_MODES.NET_COLLECTED]: {
    label:       'Net Collected Revenue',
    shortLabel:  'Net Collected',
    icon:        '💵',
    color:       'emerald',
    description: 'Actual collected product revenue after costs and confirmed settlements only.',
  },
};

/* ─── PRIVATE HELPERS ───────────────────────────────────────────── */

function isValidOrder(order) {
  return order.status !== 'cancelled' && order.status !== 'payment_rejected';
}

/** Sum of item.cost * item.qty for all items in an order (0 if cost not set, fallback to productCostMap). */
function getOrderProductCosts(order, productCostMap = {}) {
  return (order.items || []).reduce(
    (sum, item) => {
      // First check if the item has cost embedded, else lookup in the productCostMap
      const itemCost = Number(item.cost) || Number(productCostMap[item.productId]) || 0;
      const effectiveQty = Math.max(0, (item.qty || 1) - (item.returnedQty || 0));
      return sum + itemCost * effectiveQty;
    },
    0
  );
}

/**
 * Actual money collected for a single order.
 *   Online : depositAmount + (fullyPaid ? remainder : 0)
 *   COD    : fullyPaid ? total : 0
 */
function getCollectedAmount(order) {
  const total    = order.totals?.total || 0;
  const isOnline = order.payment?.method === 'online';

  if (isOnline) {
    if (!order.payment?.paid) return 0;
    const dep = order.payment?.depositAmount || 0;
    const fin = order.payment?.fullyPaid ? Math.max(0, total - dep) : 0;
    return dep + fin;
  }
  // COD — only count when explicitly confirmed collected
  return order.payment?.fullyPaid ? total : 0;
}

/* ─── PUBLIC API ────────────────────────────────────────────────── */

/**
 * Revenue contribution of ONE order under the given mode.
 * Returns 0 for cancelled / payment_rejected orders in all modes.
 */
export function getOrderRevenue(order, mode, productCostMap = {}) {
  if (!isValidOrder(order)) return 0;

  // Subtotal = product sales only (shipping is paid to the carrier, not your profit)
  const subtotal     = order.totals?.subtotal || 0;
  const productCosts = getOrderProductCosts(order, productCostMap);

  switch (mode) {
    case REVENUE_MODES.GROSS:
      // Only product sales — shipping fees go to the shipping company, not to you
      return subtotal;

    case REVENUE_MODES.OPERATIONAL:
      // Product revenue minus per-item purchase costs (what you paid for stock)
      return Math.max(0, subtotal - productCosts);

    case REVENUE_MODES.NET_COLLECTED: {
      // Only product revenue from confirmed/collected payments, minus stock costs
      const collected = getCollectedAmount(order);
      if (collected === 0) return 0;
      // Remove shipping from collected amount before subtracting costs
      const shippingCost = order.totals?.shipping || 0;
      const collectedSubtotal = Math.max(0, collected - shippingCost);
      return Math.max(0, collectedSubtotal - productCosts);
    }

    default:
      return subtotal;
  }
}

/**
 * Sum revenue across an array of orders.
 */
export function calculateRevenue(orders, mode, productCostMap = {}) {
  return orders.reduce((sum, o) => sum + getOrderRevenue(o, mode, productCostMap), 0);
}

/**
 * Revenue grouped by product category, proportionally distributed.
 * @param {object} productCategoryMap  { productId: categoryString }
 */
export function calculateCategoryRevenue(orders, mode, productCategoryMap = {}) {
  const result = {};

  orders.forEach((order) => {
    const orderRevenue = getOrderRevenue(order, mode);
    if (orderRevenue === 0) return;

    const rawTotal = order.totals?.total || 0;
    const items    = order.items || [];

    items.forEach((item) => {
      const cat      = item.category || productCategoryMap[item.productId] || 'Other';
      const itemRaw  = (item.price || 0) * (item.qty || 1);
      const ratio    = rawTotal > 0 ? itemRaw / rawTotal : 1 / Math.max(items.length, 1);
      result[cat]    = (result[cat] || 0) + orderRevenue * ratio;
    });
  });

  return result;
}

/**
 * Top products by units sold with mode-adjusted revenue attribution.
 * Returns array of [title, { qty, revenue }] sorted by qty desc.
 */
export function calculateTopProducts(orders, mode, limit = 5) {
  const map = {};

  orders.forEach((order) => {
    const orderRevenue = getOrderRevenue(order, mode);
    const rawTotal     = order.totals?.total || 0;
    const items        = order.items || [];

    items.forEach((item) => {
      if (!item.title) return;
      if (!map[item.title]) map[item.title] = { qty: 0, revenue: 0 };
      map[item.title].qty += item.qty || 0;

      const itemRaw = (item.price || 0) * (item.qty || 1);
      const ratio   = rawTotal > 0 ? itemRaw / rawTotal : 1 / Math.max(items.length, 1);
      map[item.title].revenue += orderRevenue * ratio;
    });
  });

  return Object.entries(map)
    .sort((a, b) => b[1].qty - a[1].qty)
    .slice(0, limit);
}

/**
 * Daily/hourly revenue + order count trend arrays for chart rendering.
 * @param {Array}  orders    Already date-filtered orders (createdAt as Date objects).
 * @param {string} mode      Revenue mode.
 * @param {string} rangeType 'today' | '7d' | '30d' | 'all'
 */
export function calculateRevenueTrend(orders, mode, rangeType) {
  const now      = new Date();
  const dayCount = rangeType === 'today' ? 24 : rangeType === '7d' ? 7 : 30;

  const timeLabels   = [];
  const revenueTrend = [];
  const orderTrend   = [];

  for (let i = dayCount - 1; i >= 0; i--) {
    const d = new Date();
    if (rangeType === 'today') d.setHours(now.getHours() - i, 0, 0, 0);
    else d.setDate(now.getDate() - i);

    const label =
      rangeType === 'today'
        ? `${d.getHours()}:00`
        : d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
    timeLabels.push(label);

    const slot = orders.filter((o) => {
      const od = o.createdAt instanceof Date ? o.createdAt : new Date();
      if (rangeType === 'today')
        return od.getHours() === d.getHours() && od.getDate() === d.getDate();
      return od.getDate() === d.getDate() && od.getMonth() === d.getMonth();
    });

    revenueTrend.push(slot.reduce((sum, o) => sum + getOrderRevenue(o, mode), 0));
    orderTrend.push(slot.length);
  }

  return { timeLabels, revenueTrend, orderTrend };
}

/**
 * Revenue for a specific month key ("YYYY-MM") from a list of orders.
 * @param {Array}  orders  All orders (createdAt already as Date or Firestore Timestamp).
 * @param {string} monthKey  e.g. "2025-05"
 * @param {string} mode
 * @param {Function} getDateFn  (order) => Date
 */
export function calculateMonthRevenue(orders, monthKey, mode, getDateFn) {
  return orders
    .filter((o) => {
      const d = getDateFn(o);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
      return k === monthKey;
    })
    .reduce((sum, o) => sum + getOrderRevenue(o, mode), 0);
}
