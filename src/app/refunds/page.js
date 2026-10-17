"use client";
import { useMemo, useState } from 'react';
import Link from 'next/link';
import { collection } from 'firebase/firestore';
import { useCollection } from 'react-firebase-hooks/firestore';
import { db } from '../../firebaseConfig';
import RoleGuard from '../../components/RoleGuard';
import InfoTip from '../../components/InfoTip';
import RefundPaymentForm from '../../components/RefundPaymentForm';
import { getRefundRows, timestampMs } from '../../utils/storeOperations';

export default function RefundsPage() {
  return <RoleGuard allowedRoles={['admin', 'worker']}><Refunds /></RoleGuard>;
}
function Refunds() {
  const [snapshot, loading, error] = useCollection(collection(db, 'orders'));
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [paymentFilter, setPaymentFilter] = useState('all');
  const [selected, setSelected] = useState(null);
  const rows = useMemo(() => getRefundRows(snapshot?.docs.map(item => ({ ...item.data(), id: item.id })) || []), [snapshot]);
  const filtered = rows.filter(row => [row.customer, row.phone, row.email, row.title, row.orderId, row.orderNumber].join(' ').toLowerCase().includes(search.toLowerCase()) && (paymentFilter === 'all' || (paymentFilter === 'pending' ? ['pending', 'Not recorded'].includes(row.refundStatus) : row.refundStatus === paymentFilter)));
  const returnedUnits = filtered.reduce((sum, row) => sum + row.quantity, 0);
  const gross = filtered.reduce((sum, row) => sum + row.grossValue, 0);
  const pages = Math.max(1, Math.ceil(filtered.length / 20));
  const current = Math.min(page, pages);
  const money = value => Number(value || 0).toLocaleString('en-GB', { style: 'currency', currency: 'EGP' });
  return <main className="min-h-screen bg-slate-50 p-4 md:p-8 dark:bg-[#1a1b23] dark:text-white"><div className="mx-auto max-w-7xl space-y-6">
    <header><h1 className="text-3xl font-bold">Refunds &amp; returns<InfoTip label="Refunds and returns">A return means an item came back. A refund means money was paid back. This page shows both.</InfoTip></h1><p className="mt-2 text-sm text-slate-500">See returned items, customer details and the original order in one place.</p></header>
    <p className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">Returned item value is shown before discounts. It does not confirm money was refunded. Payment details appear only when recorded.</p>
    {error ? <p role="alert" className="text-rose-600">Returns could not load. Please refresh or check your access.</p> : loading ? <p role="status">Loading returns...</p> : <>
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">{[['Orders with returns', new Set(filtered.map(row => row.orderId)).size], ['Returned units', returnedUnits], ['Item value before discounts', money(gross)]].map(([label, value]) => <div key={label} className="rounded-2xl border bg-white p-5 dark:border-slate-700 dark:bg-slate-900"><p className="text-sm text-slate-500">{label}</p><p className="mt-2 text-2xl font-bold">{value}</p></div>)}</div>
    <select aria-label="Refund payment status" value={paymentFilter} onChange={event => { setPaymentFilter(event.target.value); setPage(1); }} className="rounded-xl border p-3 text-sm dark:bg-slate-900"><option value="all">All refund payments</option><option value="pending">Not paid / not recorded</option><option value="partial">Partially paid</option><option value="paid">Paid</option></select>
    <input aria-label="Search refunds" placeholder="Search customer, phone, product or order" value={search} onChange={event => { setSearch(event.target.value); setPage(1); }} className="w-full max-w-lg rounded-xl border p-3 text-sm dark:bg-slate-900" />
    <div className="overflow-x-auto rounded-2xl border bg-white dark:border-slate-700 dark:bg-slate-900"><table className="w-full text-left text-sm"><thead className="bg-slate-100 dark:bg-slate-800"><tr>{['Order', 'Customer', 'Returned item', 'Quantity', 'Item value', 'Refund payment', 'Details'].map(label => <th key={label} className="whitespace-nowrap p-4">{label}{label === "Item value" && <InfoTip label="Item value">The old price of the returned items, before discounts. This may be different from the money paid back.</InfoTip>}{label === "Refund payment" && <InfoTip label="Refund payment">Shows whether an admin has recorded money being paid back. Not recorded means we do not know yet.</InfoTip>}</th>)}</tr></thead><tbody>{filtered.slice((current - 1) * 20, current * 20).map(row => <tr key={row.id} className="border-t dark:border-slate-800"><td className="p-4"><Link href={`/orders?orderId=${encodeURIComponent(row.orderId)}`} className="font-semibold text-indigo-600 underline">{row.orderNumber}</Link></td><td className="p-4"><p>{row.customer}</p><p className="text-xs text-slate-500">{row.phone}</p></td><td className="p-4"><p>{row.title}</p><p className="text-xs text-slate-500">{[row.color, row.size].filter(Boolean).join(' / ')}</p></td><td className="p-4">{row.quantity}</td><td className="p-4">{money(row.grossValue)}</td><td className="p-4">{row.refundStatus}</td><td className="p-4"><button onClick={() => setSelected(row)} className="rounded-lg bg-indigo-50 px-3 py-2 text-indigo-700">View details</button></td></tr>)}{!filtered.length && <tr><td colSpan={7} className="p-12 text-center text-slate-500">No returned items found.</td></tr>}</tbody></table></div>
    <div className="flex justify-between text-sm"><p>Page {current} of {pages}</p><div className="flex gap-3"><button disabled={current === 1} onClick={() => setPage(current - 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">Previous</button><button disabled={current === pages} onClick={() => setPage(current + 1)} className="rounded-lg border px-3 py-2 disabled:opacity-40">Next</button></div></div>
    </>}
    {selected && <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4" onClick={() => setSelected(null)}><section role="dialog" aria-modal="true" aria-labelledby="refund-title" onClick={event => event.stopPropagation()} className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-2xl bg-white p-6 dark:bg-slate-900"><div className="flex justify-between gap-3"><h2 id="refund-title" className="text-xl font-bold">Return details</h2><button autoFocus onClick={() => setSelected(null)} className="rounded-lg border px-3 py-1">Close</button></div><dl className="mt-5 grid grid-cols-2 gap-3 text-sm">{[['Customer', selected.customer], ['Phone', selected.phone || 'Not recorded'], ['Email', selected.email || 'Not recorded'], ['Product', selected.title], ['Variant', [selected.color, selected.size].filter(Boolean).join(' / ') || 'Not recorded'], ['Quantity returned', selected.quantity], ['Original item value', money(selected.grossValue)], ['Order status', selected.status], ['Refund payment status', selected.refundStatus], ['Recorded total refunded for order', money(selected.refundAmount)], ['Refund method', selected.refundMethod], ['Notes', selected.note || 'Not recorded'], ['Order last updated', new Date(timestampMs(selected.updatedAt)).toLocaleString('en-GB')]].map(([label, value]) => <div key={label}><dt className="text-slate-500">{label}</dt><dd className="mt-1 break-words font-medium">{value}</dd></div>)}</dl><RefundPaymentForm key={selected.orderId} row={selected} onSaved={setSelected} /><Link href={`/orders?orderId=${encodeURIComponent(selected.orderId)}`} className="mt-6 inline-block rounded-xl bg-indigo-600 px-4 py-2 text-sm text-white">View original order</Link></section></div>}
  </div></main>;
}
