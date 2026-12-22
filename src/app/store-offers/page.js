"use client";

import { useEffect, useState } from 'react';
import Link from 'next/link';
import RoleGuard from '../../components/RoleGuard';
import { useAuth } from '../../context/AuthContext';
import { dashboardRequest } from '../../utils/dashboardRequest';

const input = 'mt-1 block w-full rounded border border-gray-300 bg-transparent p-2 dark:border-gray-600';

export default function StoreOffersPage() {
  return <RoleGuard allowedRoles={['admin']}><StoreOffers /></RoleGuard>;
}

function Offer({ title, description, enabled, onToggle, children }) {
  return <section className="space-y-4 rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-900">
    <label className="flex cursor-pointer items-center justify-between gap-4">
      <span className="text-lg font-semibold">{title}</span>
      <span className="flex items-center gap-3 text-sm">{enabled ? 'On' : 'Off'}<input type="checkbox" role="switch" checked={enabled} onChange={event => onToggle(event.target.checked)} className="h-5 w-5" /></span>
    </label>
    <p className="text-sm text-gray-500 dark:text-gray-400">{description}</p>
    {children}
  </section>;
}

function StoreOffers() {
  const { user } = useAuth();
  const [form, setForm] = useState(null);
  const [highest, setHighest] = useState(0);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState({ error: '', saved: false });

  useEffect(() => {
    if (!user) return;
    dashboardRequest(user, '/api/store-offers')
      .then(data => { setForm(data.offers); setHighest(data.highestDiscount); })
      .catch(error => setStatus({ error: error.message, saved: false }));
  }, [user]);

  const change = (offer, values) => {
    setForm(previous => ({ ...previous, [offer]: { ...previous[offer], ...values } }));
    setStatus({ error: '', saved: false });
  };

  async function save(event) {
    event.preventDefault();
    setBusy(true); setStatus({ error: '', saved: false });
    try {
      const data = await dashboardRequest(user, '/api/store-offers', { method: 'PUT', body: JSON.stringify({
        freeShipping: { ...form.freeShipping, min: Number(form.freeShipping.min) },
        reviewReward: { ...form.reviewReward, percent: Number(form.reviewReward.percent), instagramUrl: form.reviewReward.instagramUrl.trim() },
        saleBanner: { ...form.saleBanner, percent: Number(form.saleBanner.percent) },
      }) });
      setForm(data.offers); setStatus({ error: '', saved: true });
    } catch (error) { setStatus({ error: error.message, saved: false }); } finally { setBusy(false); }
  }

  const banner = Math.min(Number(form?.saleBanner.percent) || 0, highest);
  return <main className="mx-auto max-w-3xl space-y-5 p-4 text-gray-900 dark:text-white md:p-8">
    <h1 className="text-3xl font-bold">Store offers</h1>
    {!form && !status.error && <p role="status">Loading offers…</p>}
    {form && <form onSubmit={save} className="space-y-5">
      <Offer title="Free shipping" enabled={form.freeShipping.enabled} onToggle={enabled => change('freeShipping', { enabled })}
        description="Shipping is free when the products total, after discounts, reaches this amount. The cart shows how much is left to add.">
        <label className="block text-sm">Order amount (EGP)<input type="number" min="1" step="1" required={form.freeShipping.enabled} value={form.freeShipping.min || ''} onChange={event => change('freeShipping', { min: event.target.value })} className={input} /></label>
      </Offer>
      <Offer title="Instagram review reward" enabled={form.reviewReward.enabled} onToggle={enabled => change('reviewReward', { enabled })}
        description="Shown on the homepage, after an order and in the customer's order list. When a review arrives, create a code and send it in your reply.">
        <label className="block text-sm">Discount on the next order (%)<input type="number" min="1" max="100" step="1" required value={form.reviewReward.percent} onChange={event => change('reviewReward', { percent: event.target.value })} className={input} /></label>
        <label className="block text-sm">Instagram link<input type="url" placeholder="https://www.instagram.com/your-page" value={form.reviewReward.instagramUrl} onChange={event => change('reviewReward', { instagramUrl: event.target.value })} className={input} /></label>
        <Link href="/promocodes" className="inline-block text-sm text-indigo-600 underline dark:text-indigo-300">Create a review code</Link>
      </Offer>
      <Offer title="Homepage discount banner" enabled={form.saleBanner.enabled} onToggle={enabled => change('saleBanner', { enabled })}
        description="The “Up to % off” line on the homepage. It never shows more than the best real discount in your store.">
        <label className="block text-sm">Up to (%)<input type="number" min="1" max="100" step="1" required value={form.saleBanner.percent} onChange={event => change('saleBanner', { percent: event.target.value })} className={input} /></label>
        <p className="text-sm font-medium">Best real discount in stock: {highest}%. {!form.saleBanner.enabled ? 'The banner is off.' : banner ? 'Customers will see “Up to ' + banner + '% off”.' : 'The banner stays hidden until a product has a discount.'}</p>
      </Offer>
      {status.error && <p role="alert" className="text-red-600">{status.error}</p>}
      {status.saved && <p role="status" className="text-green-700 dark:text-green-400">Saved. The store uses the new offers now.</p>}
      <button disabled={busy} className="rounded bg-black px-5 py-3 text-white disabled:opacity-50 dark:bg-[#00f23a] dark:text-black">{busy ? 'Saving…' : 'Save offers'}</button>
    </form>}
    {!form && status.error && <p role="alert" className="text-red-600">{status.error}</p>}
  </main>;
}
