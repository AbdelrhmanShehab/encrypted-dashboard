"use client";
import useDashboardData from "../../hooks/useDashboardData";
import { useMemo, useState } from 'react';
import { collection } from 'firebase/firestore';
import { useCollection } from 'react-firebase-hooks/firestore';
import { db } from '../../firebaseConfig';
import RoleGuard from '../../components/RoleGuard';
import InfoTip from '../../components/InfoTip';
import ArchiveTrackingButton from '../../components/ArchiveTrackingButton';
import { buildProductStatistics, timestampMs } from '../../utils/storeOperations';
import { downloadProductReport } from '../../utils/productReport';

export default function ProductStatsPage() {
  return <RoleGuard allowedRoles={['admin']}><Statistics /></RoleGuard>;
}
function Statistics() {
  const [products, productsLoading, productsError] = useCollection(collection(db, 'products'));
  const [orders, ordersLoading, ordersError] = useCollection(collection(db, 'orders'));
  const [events, eventsLoading, eventsError] = useDashboardData("/api/dashboard-data/product-stats", { interval: 120000 });
  const [trackingData, trackingLoading, trackingError] = useDashboardData("/api/dashboard-data/tracking", { interval: 120000 });
  const tracking = trackingData?.docs[0];
  const [search, setSearch] = useState('');
  const [salesMode, setSalesMode] = useState('delivered');
  const [category, setCategory] = useState('all');
  const [sort, setSort] = useState('revenue');
  const [page, setPage] = useState(1);
  const resetAt = timestampMs(tracking?.data()?.productStatsResetAt);
  const rows = useMemo(() => buildProductStatistics(
    products?.docs.map(item => ({ ...item.data(), id: item.id })) || [],
    orders?.docs.map(item => ({ ...item.data(), id: item.id })) || [],
    events?.docs.map(item => ({ ...item.data(), id: item.id })) || [], resetAt, salesMode), [products, orders, events, resetAt, salesMode]);
  const categories = [...new Set(rows.map(row => row.category))].sort();
  const filtered = useMemo(() => rows.filter(row => (category === 'all' || row.category === category) && (row.title + ' ' + row.id).toLowerCase().includes(search.toLowerCase())).sort((a, b) => sort === 'title' ? a.title.localeCompare(b.title) : b[sort] - a[sort] || a.title.localeCompare(b.title)), [rows, category, search, sort]);
  const totals = filtered.reduce((sum, row) => ({ views: sum.views + row.views, clicks: sum.clicks + row.clicks, carts: sum.carts + row.cartAdds, units: sum.units + row.units, revenue: sum.revenue + row.revenue }), { views: 0, clicks: 0, carts: 0, units: 0, revenue: 0 });
  const period = (salesMode === 'active' ? 'Including pending orders - ' : 'Delivered sales - ') + (resetAt ? 'Orders placed since ' + new Date(resetAt).toLocaleString('en-GB') : 'All time');
  const pages = Math.max(1, Math.ceil(filtered.length / 20));
  const current = Math.min(page, pages);
  const error = productsError || ordersError || eventsError || trackingError;
  const loading = productsLoading || ordersLoading || eventsLoading || trackingLoading;
  return <main className="min-h-screen bg-slate-50 p-4 md:p-8 dark:bg-[#0a0a0a] dark:text-white"><div className="mx-auto max-w-7xl space-y-6">
    <header className="flex flex-wrap items-start justify-between gap-4"><div><h1 className="text-3xl font-bold">Product statistics<InfoTip label="Product statistics">See which products people look at and buy. These numbers update when new data arrives.</InfoTip></h1><p className="mt-2 text-sm text-slate-500">{period} | Updates live</p></div><div className="flex flex-wrap gap-3"><button disabled={loading || !!error} onClick={() => downloadProductReport(filtered, period, salesMode)} className="rounded-xl bg-emerald-600 px-4 py-2 text-sm font-semibold text-white disabled:opacity-50">Export Excel</button><InfoTip label="Export Excel">Download the products and numbers shown here. Your search, filters and pending-orders switch are included.</InfoTip><ArchiveTrackingButton scope="statistics" /></div></header>
    <p className="rounded-xl border border-indigo-100 bg-indigo-50 p-4 text-sm text-indigo-900">{salesMode === "delivered" ? "Sales come from delivered orders" : "Figures include pending, confirmed, shipped and delivered orders"}, after returns and discounts, excluding shipping. Views, clicks and cart additions are recorded events, not unique customers. Products stay separate by ID.</p>
    {error ? <p role="alert" className="rounded-xl bg-rose-50 p-4 text-rose-700">Statistics could not load. Please refresh or check your access. No totals are shown until all sources load.</p> : loading ? <p role="status">Loading statistics...</p> : <>
    <div className="grid grid-cols-2 gap-3 md:grid-cols-5">{[['Views', totals.views], ['Clicks', totals.clicks], ['Cart additions', totals.carts], [salesMode === 'active' ? 'Units including pending' : 'Delivered units', totals.units], ['Product revenue (EGP)', totals.revenue]].map(([label, value]) => <div key={label} className="rounded-2xl border border-slate-200 bg-white p-4 dark:border-slate-700 dark:bg-slate-900"><p className="text-sm text-slate-500">{label}<InfoTip label={label}>{label === "Views" ? "Product page visits. Repeated opens in the same browser session on the same day count once." : label === "Clicks" ? "Product clicks. Repeated clicks in the same browser session on the same day count once." : label === "Cart additions" ? "How many times products were added to a cart. This does not mean they were bought." : label.toLowerCase().includes("units") ? "How many items are in the selected orders, after returned items are taken out." : "Product sales after discounts and returns. Delivery fees are not included. The switch above controls whether pending orders count."}</InfoTip></p><p className="mt-2 text-2xl font-bold">{value.toLocaleString('en-GB', { maximumFractionDigits: 2 })}</p></div>)}</div>
    <div className="flex flex-wrap items-center gap-3"><label className="flex items-center gap-2 rounded-xl border bg-white p-3 text-sm dark:bg-slate-900"><input type="checkbox" checked={salesMode === "active"} onChange={event => { setSalesMode(event.target.checked ? "active" : "delivered"); setPage(1); }} />Include pending orders</label><InfoTip label="Include pending orders">Turn this on to include orders that are not delivered yet. Turn it off to see delivered sales only. Returned items are left out.</InfoTip><input aria-label="Search products" placeholder="Search product or ID" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} className="rounded-xl border bg-white p-3 text-sm dark:bg-slate-900" /><select aria-label="Category" value={category} onChange={event => { setCategory(event.target.value); setPage(1); }} className="rounded-xl border bg-white p-3 text-sm dark:bg-slate-900"><option value="all">All categories</option>{categories.map(value => <option key={value}>{value}</option>)}</select><select aria-label="Sort statistics" value={sort} onChange={event => { setSort(event.target.value); setPage(1); }} className="rounded-xl border bg-white p-3 text-sm dark:bg-slate-900"><option value="revenue">Highest revenue</option><option value="units">Most units</option><option value="views">Most views</option><option value="clicks">Most clicks</option><option value="cartAdds">Most cart additions</option><option value="title">Name A-Z</option></select></div>
    <div className="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-900"><table className="w-full text-left text-sm"><thead className="bg-slate-100 dark:bg-slate-800"><tr>{['Product', 'Category', 'Views', 'Clicks', 'Cart additions', salesMode === 'active' ? 'Units including pending' : 'Delivered units', 'Orders containing product', 'Revenue (EGP)'].map(label => <th key={label} className="whitespace-nowrap p-4">{label}{label === "Orders containing product" && <InfoTip label="Orders containing product">How many orders contain this product. An order with three of the same item still counts as one order.</InfoTip>}</th>)}</tr></thead><tbody>{filtered.slice((current - 1) * 20, current * 20).map(row => <tr key={row.id} className="border-t border-slate-100 dark:border-slate-800"><td className="p-4"><p className="font-semibold">{row.title}</p><p className="text-xs text-slate-500">{row.id}</p></td><td className="p-4">{row.category}</td>{['views', 'clicks', 'cartAdds', 'units', 'orderCount', 'revenue'].map(key => <td key={key} className="p-4 tabular-nums">{row[key].toLocaleString('en-GB', { maximumFractionDigits: 2 })}</td>)}</tr>)}{!filtered.length && <tr><td colSpan={8} className="p-12 text-center text-slate-500">No products match your filters.</td></tr>}</tbody></table></div>
    <div className="flex items-center justify-between text-sm"><p>{filtered.length} products | Page {current} of {pages}</p><div className="flex gap-3"><button disabled={current <= 1} onClick={() => setPage(current - 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">Previous</button><button disabled={current >= pages} onClick={() => setPage(current + 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">Next</button></div></div>
    </>}
  </div></main>;
}
