// Monetary views derive from order item snapshots, never from a subtotal that
// may already have been reduced by returns. Historical records stay untouched.
export const money = value => Math.round((value + Number.EPSILON) * 100) / 100;
const numeric = value => Number.isFinite(Number(value)) ? Number(value) : 0;
export function financialLine(item, product = {}) {
  const qty = Math.max(0, numeric(item.qty ?? item.quantity ?? 1));
  const returned = Math.min(qty, Math.max(0, numeric(item.returnedQty)));
  const price = numeric(item.price ?? product.price);
  const rawCost = item.cost ?? product.cost;
  const costKnown = rawCost != null && Number.isFinite(Number(rawCost));
  const cost = costKnown ? Number(rawCost) : 0;
  return { qty, returned, netQty: qty - returned, price, cost, costKnown, unitProfit: price - cost };
}
export function orderFinancials(order, productCostMap = {}) {
  const valid = !['cancelled', 'payment_rejected'].includes(order.status);
  const lines = (order.items || []).map(item => financialLine(item, { cost: productCostMap[item.productId] }));
  const originalGross = money(lines.reduce((sum, line) => sum + line.qty * line.price, 0));
  const returnValue = money(lines.reduce((sum, line) => sum + line.returned * line.price, 0));
  const keptGross = money(originalGross - returnValue);
  const shipping = Math.max(0, numeric(order.originalTotals?.shipping ?? order.totals?.shipping));
  const originalDiscount = Math.min(originalGross, Math.max(0, numeric(order.originalTotals?.discount ?? order.totals?.discount)));
  const remainingDiscount = Math.min(keptGross, originalDiscount);
  const productCosts = money(lines.reduce((sum, line) => sum + (line.costKnown ? line.netQty * line.cost : 0), 0));
  const missingCostQty = lines.reduce((sum, line) => sum + (line.costKnown ? 0 : line.netQty), 0);
  const originalBilled = money(Math.max(0, originalGross - originalDiscount) + shipping);
  const netSales = money(keptGross - remainingDiscount);
  const expectedTotal = money(netSales + shipping);
  const payment = order.payment || {};
  const wasPaid = payment.paid || payment.wasPaidBeforeCancellation;
  const wasFullyPaid = payment.fullyPaid || payment.wasFullyPaidBeforeCancellation;
  const explicitCollected = payment.collectedAmount != null && Number.isFinite(Number(payment.collectedAmount));
  const receivedCash = money(explicitCollected ? Math.max(0, numeric(payment.collectedAmount)) : wasFullyPaid ? originalBilled : wasPaid ? Math.max(0, numeric(payment.depositAmount)) : 0);
  const refundsPaid = ['partial', 'paid'].includes(order.refund?.status) ? Math.max(0, numeric(order.refund.amount)) : 0;
  const collectedCash = money(receivedCash - refundsPaid);
  // Allocate shipping to collected money proportionally, so a small deposit is
  // not treated as if the entire shipping fee had already been collected.
  const collectedProductCash = money(receivedCash * (originalBilled ? (originalGross - originalDiscount) / originalBilled : 0) - refundsPaid);
  const issues = [];
  if (missingCostQty) issues.push('missing_cost');
  if ((order.items || []).some(item => item.cost == null && productCostMap[item.productId] != null)) issues.push('current_cost_estimate');
  if (!explicitCollected && (wasPaid || wasFullyPaid)) issues.push('legacy_collection_estimate');
  if (order.totals?.subtotal != null && Math.abs(numeric(order.totals.subtotal) - keptGross) > 0.01) issues.push('subtotal_mismatch');
  if (order.totals?.total != null && Math.abs(numeric(order.totals.total) - expectedTotal) > 0.01) issues.push('total_mismatch');
  const itemMargin = money(lines.reduce((sum, line) => sum + (line.costKnown ? line.netQty * line.unitProfit : 0), 0));
  return { lines, valid, grossSales: valid ? originalGross : 0, returns: valid ? returnValue : 0, discounts: valid ? remainingDiscount : 0, netSales: valid ? netSales : 0,
    productCosts: valid ? productCosts : 0, itemMargin: valid ? itemMargin : 0, profit: valid ? money(lines.reduce((sum, line) => sum + (line.costKnown ? line.netQty * line.price : 0), 0) * (keptGross ? netSales / keptGross : 0) - productCosts) : 0,
    shipping, expectedTotal, originalBilled, receivedCash, refundsPaid, collectedCash, collectedProductCash,
    outstandingCash: money(Math.max(0, originalBilled - receivedCash)), missingCostQty, estimatedCollections: !explicitCollected && receivedCash > 0, issues };
}
export function expenseAmount(expense) { return numeric(expense.cost); }
