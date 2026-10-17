export class CashInputError extends Error { constructor(message, status = 400) { super(message); this.status = status; } }
export const CASH_ACCOUNTS = [
  { key: 'cash', label: 'Cash', help: 'Cash you have in hand.' },
  { key: 'vodafoneCash', label: 'V Cash', help: 'Money in your Vodafone Cash wallet.' },
  { key: 'bankAccount', label: 'Bank account', help: 'Money in your bank account.' },
  { key: 'shippingCompany', label: 'Shipping company', help: 'Money the shipping company holds for you. Update it when you receive a payment.' },
];
export const roundMoney = value => Math.round((value + Number.EPSILON) * 100) / 100;
export const activeOverviewOrder = order => !['cancelled', 'payment_rejected'].includes(order.status);
const amount = value => Number.isFinite(Number(value)) ? Number(value) : 0;
export function overviewItem(item, product = {}) {
  const qty = Math.max(0, amount(item.qty ?? 1));
  const returned = Math.min(qty, Math.max(0, amount(item.returnedQty)));
  const price = amount(item.price ?? product.price);
  const costKnown = item.cost != null || product.cost != null;
  const cost = amount(item.cost ?? product.cost);
  return { qty, returned, netQty: qty - returned, price, cost, costKnown, unitProfit: price - cost };
}
export function overviewSales(orders = [], expenses = []) {
  let websiteRevenue = 0, manualRevenue = 0, refunds = 0, discounts = 0;
  for (const order of orders) {
    if (!activeOverviewOrder(order)) continue;
    let gross = 0, returned = 0;
    for (const item of order.items || []) {
      const line = overviewItem(item);
      gross += line.qty * line.price;
      returned += line.returned * line.price;
    }
    const isManual = order.isManual || ['manual', 'instagram', 'whatsapp', 'offline'].includes(order.source);
    if (isManual) manualRevenue += gross; else websiteRevenue += gross;
    refunds += returned;
    // Returns already reduce the stored subtotal. Rebuild from original quantities,
    // then subtract returns once and cap the remaining discount as checkout does.
    discounts += Math.min(Math.max(0, gross - returned), Math.max(0, amount(order.totals?.discount)));
  }
  const totalExpenses = expenses.reduce((sum, exp) => sum + amount(exp.cost), 0);
  const revenueBeforeRefunds = websiteRevenue + manualRevenue;
  const revenueAfterRefunds = revenueBeforeRefunds - refunds - discounts;
  return Object.fromEntries(Object.entries({ websiteRevenue, manualRevenue, revenueBeforeRefunds, refunds, discounts, revenueAfterRefunds, totalExpenses, expensesAfterRefunds: totalExpenses + refunds, revenueAfterExpenses: revenueAfterRefunds - totalExpenses }).map(([key, value]) => [key, roundMoney(value)]));
}
export function validCashAmount(value, allowZero = false) {
  if (typeof value !== 'number' && typeof value !== 'string') throw new CashInputError('Enter a valid amount.');
  if (typeof value === 'string' && !/^\d+(\.\d{1,2})?$/.test(value.trim())) throw new CashInputError('Use a positive amount with up to two decimal places.');
  const n = Number(value);
  if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0) || n > 1000000000 || Math.abs(n * 100 - Math.round(n * 100)) > 0.00001) throw new CashInputError('Enter an amount between ' + (allowZero ? '0' : '0.01') + ' and 1,000,000,000 EGP.');
  return roundMoney(n);
}
export function validateCashEntry(body) {
  if (!body || !['outside', 'income'].includes(body.kind)) throw new CashInputError('Choose money outside or new cash.');
  if (typeof body.requestId !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(body.requestId)) throw new CashInputError('Invalid request. Refresh and try again.');
  const value = { kind: body.kind, amount: validCashAmount(body.amount) };
  if (body.kind === 'outside') {
    if (typeof body.title !== 'string' || !body.title.trim() || body.title.trim().length > 160) throw new CashInputError('Enter a title of up to 160 characters.');
    value.title = body.title.trim();
  } else {
    if (!CASH_ACCOUNTS.some(account => account.key === body.source)) throw new CashInputError('Choose a cash account.');
    value.source = body.source;
  }
  return value;
}
