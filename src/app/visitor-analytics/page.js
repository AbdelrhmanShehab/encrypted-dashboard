"use client";

import { useEffect, useState } from 'react';
import RoleGuard from '../../components/RoleGuard';
import { useAuth } from '../../context/AuthContext';
import { dashboardRequest } from '../../utils/dashboardRequest';

const labels = {
  visit: 'Visited store',
  product_view: 'Viewed product',
  add_to_cart: 'Added to cart',
  checkout_started: 'Started checkout',
  order_placed: 'Placed order',
};
const format = new Intl.NumberFormat('en-EG');
const money = new Intl.NumberFormat('en-EG', { style: 'currency', currency: 'EGP' });
const time = new Intl.DateTimeFormat('en-EG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Cairo' });
const card = 'rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-900';
const select = 'rounded border border-gray-300 bg-transparent p-2 dark:border-gray-600';

export default function VisitorAnalyticsPage() {
  return <RoleGuard allowedRoles={['admin']}><VisitorAnalytics /></RoleGuard>;
}

function VisitorAnalytics() {
  const { user } = useAuth();
  const [days, setDays] = useState(7);
  const [outcome, setOutcome] = useState('');
  const [device, setDevice] = useState('');
  const [product, setProduct] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [state, setState] = useState({ data: null, error: '' });

  useEffect(() => {
    if (!user) return;
    const controller = new AbortController();
    setState({ data: null, error: '' });
    dashboardRequest(user, '/api/visitor-analytics?days=' + days, { signal: controller.signal }).then(data => {
      if (!controller.signal.aborted) setState({ data, error: '' });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ data: null, error: error.message });
    });
    return () => controller.abort();
  }, [user, days, refresh]);

  const { data, error } = state;
  const name = id => Object.hasOwn(data.productNames, id) ? data.productNames[id] : id;
  const journeys = data?.journeys.filter(row =>
    (!outcome || row.outcome === outcome) && (!device || row.device === device) &&
    (!product || row.timeline.some(event => event.productId === product))) || [];

  return (
    <main className="mx-auto max-w-7xl space-y-5 p-4 text-gray-900 dark:text-white md:p-8">
      <header className="flex flex-wrap items-center justify-between gap-3">
        <div><h1 className="text-3xl font-bold">Visitor Analytics</h1><p className="mt-1 text-sm text-gray-500">Follow shopping journeys and find where visitors leave.</p></div>
        <div className="flex gap-2">
          <select aria-label="Reporting period" value={days} onChange={event => setDays(Number(event.target.value))} className={select}>
            <option value={7}>Last 7 days</option><option value={30}>Last 30 days</option>
          </select>
          <button className={select} onClick={() => setRefresh(value => value + 1)}>Refresh</button>
        </div>
      </header>
      {error && <p role="alert" className="text-red-600">{error}</p>}
      {!data && !error && <p role="status">Loading visitor analytics…</p>}
      {data && <>
        {data.limited && <p role="status" className="text-amber-700 dark:text-amber-300">This report reached its 2,000-record limit. Totals cover the latest records only.</p>}
        <section className={card}>
          <h2 className="text-xl font-semibold">Store activity</h2>
          <p className="mt-1 text-sm text-gray-500">Anonymous event totals across all visitors, grouped by UTC calendar day. Repeat actions count separately.</p>
          <dl className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {Object.entries({ page_view: "Shopping page views", product_view: "Product views", add_to_cart: "Cart additions", checkout_started: "Checkout starts" }).map(([key, label]) => (
              <div key={key} className="rounded border border-gray-200 p-3 dark:border-gray-700">
                <dt className="text-sm text-gray-500">{label}</dt>
                <dd className="text-2xl font-bold">{format.format(data.totals[key])}</dd>
              </div>
            ))}
          </dl>
        </section>
        <section className={card}>
          <h2 className="text-xl font-semibold">Sales funnel</h2>
          <p className="mt-1 text-sm text-gray-500">Consenting sessions completing steps in order. Storefront orders recorded independently: <strong>{format.format(data.ordersPlaced)}</strong>.</p>
          <ol className="mt-4 grid gap-3 md:grid-cols-5">
            {data.funnel.map(({ kind, count }, i) => {
              const prior = data.funnel[i - 1]?.count;
              const percent = data.funnel[0].count ? Math.round(count * 100 / data.funnel[0].count) : 0;
              return <li key={kind} className="rounded border border-gray-200 p-3 dark:border-gray-700">
                <div className="text-sm">{labels[kind]}</div><div className="text-2xl font-bold">{format.format(count)}</div>
                <progress className="w-full accent-indigo-600" max="100" value={percent} aria-label={labels[kind] + ' share of visits'} />
                {i > 0 && <p className="text-xs text-gray-500">{prior ? Math.round((prior - count) * 100 / prior) + '% drop-off' : '—'}</p>}
              </li>;
            })}
          </ol>
        </section>
        <section className={card}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-xl font-semibold">Visitor sessions</h2>
            {data.clarityUrl && <a href={data.clarityUrl} target="_blank" rel="noreferrer" className="text-sm text-indigo-600 underline dark:text-indigo-300">Open Clarity recordings</a>}
          </div>
          <p className="mt-1 text-sm text-gray-500">Showing up to 150 recent sessions. Abandonment is marked after 30 minutes without activity.</p>
          {data.clarityUrl && <p className="text-sm text-gray-500">In Clarity, filter the custom tag <code>visitor_session</code> by the session ID below. A replay may be unavailable.</p>}
          <div className="my-4 flex flex-wrap gap-2">
            <select aria-label="Session outcome" className={select} value={outcome} onChange={event => setOutcome(event.target.value)}>
              <option value="">All outcomes</option>{['active', 'browsed', 'cart abandoned', 'checkout abandoned', 'order placed'].map(value => <option key={value}>{value}</option>)}
            </select>
            <select aria-label="Session device" className={select} value={device} onChange={event => setDevice(event.target.value)}>
              <option value="">All devices</option><option value="mobile">Mobile / touch</option><option value="desktop">Desktop</option>
            </select>
            <select aria-label="Session product" className={select} value={product} onChange={event => setProduct(event.target.value)}>
              <option value="">All products</option>{data.products.filter(row => row.views || row.carts).map(row => <option key={row.id} value={row.id}>{name(row.id)}</option>)}
            </select>
          </div>
          {!journeys.length && <p className="text-sm text-gray-500">No matching sessions in this period.</p>}
          <div className="divide-y dark:divide-gray-700">
            {journeys.map(row => <details key={row.id} className="py-3">
              <summary className="cursor-pointer text-sm capitalize">{row.outcome} · {row.device} · {time.format(row.startedAt)}</summary>
              <p className="my-2 break-all font-mono text-xs text-gray-500">{row.id}</p>
              <ol className="space-y-1 text-sm">{row.timeline.map((event, index) => <li key={index}>{time.format(event.at)} · {labels[event.kind]}{event.productId ? ' · ' + name(event.productId) : event.page ? ' · ' + event.page : ''}</li>)}</ol>
            </details>)}
          </div>
        </section>
        <section className={card}>
          <h2 className="text-xl font-semibold">Product performance</h2>
          <p className="mt-1 text-sm text-gray-500">Views and carts are unique tracked sessions. Item sales are before refunds and order-level discounts.</p>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-start text-sm">
              <thead><tr className="border-b text-left dark:border-gray-700">
                {['Product', 'Views', 'Added to cart', 'Cart rate', 'Orders', 'Item sales'].map(label => <th key={label} className="p-2" scope="col">{label}</th>)}
              </tr></thead>
              <tbody>{data.products.map(row => <tr key={row.id} className="border-b dark:border-gray-700">
                <th scope="row" className="p-2 text-left font-medium">{name(row.id)}</th>
                <td className="p-2">{format.format(row.views)}</td><td className="p-2">{format.format(row.carts)}</td>
                <td className="p-2">{row.views ? Math.round(row.viewedCarts * 100 / row.views) + '%' : '—'}</td>
                <td className="p-2">{format.format(row.orders)}</td><td className="p-2">{money.format(row.itemSales)}</td>
              </tr>)}</tbody>
            </table>
          </div>
        </section>
      </>}
    </main>
  );
}
