"use client";
import InfoTip from '../../components/InfoTip';

const money = value => Number(value || 0).toLocaleString('en-EG', { maximumFractionDigits: 2 });
export function SummaryCard({ label, value, help, note }) {
  return <div className="kpi-card rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
    <div className="flex items-center justify-between gap-2 text-sm font-bold text-slate-600 dark:text-slate-300"><span>{label}</span><InfoTip label={label}>{help}</InfoTip></div>
    <p className="mt-2 text-2xl font-black text-indigo-700 dark:text-indigo-300">{money(value)} <span className="text-xs font-normal">EGP</span></p>
    {note && <p className="mt-1 text-xs text-slate-500">{note}</p>}
  </div>;
}
export default function FinancialSummary({ summary, items }) {
  const missingCostQty = items.reduce((sum, item) => sum + item.missingCostQty, 0);
  const breakdown = items.flatMap(item => item.profitBreakdown.map((row, index) => ({ ...row, name: item.itemName, key: item.id + ':' + index })));
  return <section className="report-section">
    <h2 className="mb-3 text-lg font-black">Executive Business Summary<InfoTip label="Executive Business Summary">These totals use orders placed in the dates you selected. Pending, confirmed, shipped and delivered orders count. Cancelled and rejected orders do not count in sales or profit. These are sales figures, not money received.</InfoTip></h2>
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-5 kpi-grid">
      <SummaryCard label="Net item profit" value={summary.totalProfit} help="For each product: selling price minus cost price, multiplied by pieces kept after returns. Example: 3 x (400 - 250) = 450 EGP. Business expenses, shipping and order discounts are not deducted from this item margin." note="Selling price - cost price, for each piece kept" />
      <SummaryCard label="Revenue / Gross sales" value={summary.totalRevenue} help="All product selling prices multiplied by ordered pieces. Shipping is excluded. This is before returns and order discounts. Cancelled and rejected orders are excluded." note="Product sales before returns and discounts" />
      <SummaryCard label="Expenses before refunds" value={summary.totalExpenses} help="The business expenses recorded for these dates. Customer refunds are shown separately. Example: expenses 1,000 EGP means this card shows 1,000 EGP." note="Recorded business expenses" />
      <SummaryCard label="Refunds" value={summary.totalRefunds} help="The selling value of returned pieces in these orders. Example: 2 returned pieces at 100 EGP = 200 EGP. This is return value; check the Refunds page to see whether the customer has been paid." note="Returned product value" />
      <SummaryCard label="Expenses after refunds" value={summary.expensesAfterRefunds} help="Business expenses plus customer return value. Example: 1,000 EGP expenses + 200 EGP refunds = 1,200 EGP. This total is shown for comparison; refunds are not subtracted twice elsewhere." note="Business expenses + refunds" />
    </div>
    <details className="mt-3 rounded-xl border border-slate-200 bg-white p-4 dark:border-slate-800 dark:bg-slate-900">
      <summary className="cursor-pointer font-bold text-sm">See net item profit calculation</summary>
      <div className="mt-2"><InfoTip label="Profit breakdown">Each line groups pieces sold at the same price and cost. If a product's price or cost changed, it appears on more than one line. Old order prices are used even if a product was removed.</InfoTip><span className="text-xs text-slate-500">Quantity x profit per piece = total profit (EGP)</span></div>
      <ul className="mt-3 space-y-2 text-sm">{breakdown.map(row => <li key={row.key}><strong>{row.name}</strong>: {money(row.qty)} &times; {money(row.unitProfit)} = <strong>{money(row.total)} EGP</strong><span className="ml-2 text-xs text-slate-500">({money(row.price)} selling price - {money(row.cost)} cost)</span></li>)}</ul>
      {!breakdown.length && <p className="mt-2 text-sm text-slate-500">No profit to show for these dates.</p>}
      {missingCostQty > 0 && <p role="status" className="mt-3 text-sm text-amber-700">Cost is missing for {missingCostQty} pieces. Their profit is left out so it is not counted as free stock.</p>}
    </details>
    <div className="mt-3 flex flex-wrap gap-4 text-sm text-slate-600 dark:text-slate-300">
      <span>Orders: <strong>{summary.totalOrders}</strong><InfoTip label="Orders">All orders placed in these dates, including cancelled orders.</InfoTip></span>
      <span>Delivered: <strong>{summary.deliveredOrders}</strong><InfoTip label="Delivered">Orders in these dates with delivered status.</InfoTip></span>
      <span>Cancelled / rejected: <strong>{summary.cancelledOrders}</strong><InfoTip label="Cancelled / rejected">Orders excluded from sales and profit.</InfoTip></span>
    </div>
  </section>;
}

export function RevenueReconciliation({ metrics }) {
  return <section className="report-section rounded-2xl border border-slate-200 bg-white p-6 dark:border-slate-800 dark:bg-slate-900">
    <h2 className="text-lg font-black">Sales after returns and expenses<InfoTip label="Sales calculation">Gross sales minus return value, order discounts and business expenses. Shipping and product costs are not included in this calculation. It is not a bank balance or final profit.</InfoTip></h2>
    <p className="my-3 text-sm text-slate-500">Website: {money(metrics.websiteRevenue)} EGP<InfoTip label="Website sales">Gross product sales from website orders, before returns and discounts. Shipping is excluded.</InfoTip> Manual / Instagram: {money(metrics.manualRevenue)} EGP<InfoTip label="Manual sales">Gross product sales from manual, Instagram, WhatsApp and offline orders. Shipping is excluded.</InfoTip></p>
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5">
      <SummaryCard label="Gross sales" value={metrics.revenueBeforeRefunds} help="Product price x ordered pieces. No shipping. Before returns and order discounts." />
      <SummaryCard label="Less: refunds" value={metrics.refunds} help="Returned pieces x selling price. Deducted once from gross sales." />
      <SummaryCard label="Less: discounts" value={metrics.discounts} help="Order discounts on the pieces kept. The discount cannot exceed their value." />
      <SummaryCard label="Less: expenses" value={metrics.totalExpenses} help="Recorded business expenses. Refunds are separate, so this amount does not include them again." />
      <SummaryCard label="Sales after deductions" value={metrics.revenueAfterExpenses} help="Gross sales - refunds - discounts - business expenses. Product costs are not deducted here. This is not final profit or available cash." />
    </div>
  </section>;
}
