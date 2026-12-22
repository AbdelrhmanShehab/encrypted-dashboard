"use client";

import { useState } from 'react';
import RoleGuard from '../../components/RoleGuard';
import { useAuth } from '../../context/AuthContext';
import useDashboardData from '../../hooks/useDashboardData';
import { dashboardRequest } from '../../utils/dashboardRequest';
import { timestampMs } from '../../utils/storeOperations';

const card = 'rounded-xl border border-gray-200 bg-white p-5 dark:border-gray-700 dark:bg-gray-900';
const button = 'rounded border border-gray-300 px-3 py-2 text-sm disabled:opacity-40 dark:border-gray-600';
const date = value => timestampMs(value) ? new Date(timestampMs(value)).toLocaleDateString('en-GB', { timeZone: 'Africa/Cairo' }) : 'Not recorded';

export default function FeedbackPage() {
  return <RoleGuard allowedRoles={['admin']}><Feedback /></RoleGuard>;
}

function Feedback() {
  const { user } = useAuth();
  const [revision, setRevision] = useState(0);
  const [reviews, reviewsLoading, reviewsError] = useDashboardData('/api/dashboard-data/reviews', { revision });
  const [products] = useDashboardData('/api/dashboard-data/product-names');
  const [subscribers, subscribersLoading, subscribersError] = useDashboardData('/api/dashboard-data/newsletter');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  const names = new Map(products?.docs.map(row => [row.id, row.data().title]));
  const emails = subscribers?.docs.map(row => ({ email: row.data().email || row.id, at: row.data().subscribedAt })) || [];

  async function remove(id) {
    if (!confirm('Delete this review from the store? This cannot be undone.')) return;
    setBusy(true); setMessage('');
    try {
      await dashboardRequest(user, '/api/reviews', { method: 'DELETE', body: JSON.stringify({ id }) });
      setRevision(value => value + 1);
    } catch (error) { setMessage(error.message); } finally { setBusy(false); }
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(emails.map(row => row.email).join('\n'));
      setMessage(emails.length + ' emails copied.');
    } catch { setMessage('Could not copy the emails.'); }
  }

  return <main className="mx-auto max-w-5xl space-y-5 p-4 text-gray-900 dark:text-white md:p-8">
    <h1 className="text-3xl font-bold">Reviews & newsletter</h1>
    {message && <p role="status">{message}</p>}
    <section className={card}>
      <h2 className="text-xl font-semibold">Product reviews</h2>
      {reviewsLoading && <p role="status">Loading reviews…</p>}
      {reviewsError && <p role="alert" className="text-red-600">{reviewsError.message}</p>}
      {reviews && !reviews.docs.length && <p className="mt-2 text-sm text-gray-500">No reviews yet.</p>}
      <ul className="divide-y dark:divide-gray-700">
        {reviews?.docs.map(row => {
          const review = row.data();
          return <li key={row.id} className="flex items-start justify-between gap-4 py-4">
            <div className="min-w-0">
              <p className="font-medium">{names.get(review.productId) || review.productId} · {review.rating}/5</p>
              <p className="text-xs text-gray-500">{review.userName} · {date(review.createdAt)}</p>
              <p dir="auto" className="mt-1 break-words text-sm">{review.comment}</p>
            </div>
            <button type="button" disabled={busy} onClick={() => remove(row.id)} className={button}>Delete</button>
          </li>;
        })}
      </ul>
    </section>
    <section className={card}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">Newsletter subscribers{subscribers ? ' (' + emails.length + ')' : ''}</h2>
        <button type="button" disabled={!emails.length} onClick={copy} className={button}>Copy all emails</button>
      </div>
      {subscribersLoading && <p role="status">Loading subscribers…</p>}
      {subscribersError && <p role="alert" className="text-red-600">{subscribersError.message}</p>}
      {subscribers && !emails.length && <p className="mt-2 text-sm text-gray-500">No subscribers yet.</p>}
      <ul className="mt-3 max-h-96 divide-y overflow-y-auto text-sm dark:divide-gray-700">
        {emails.map(row => <li key={row.email} className="flex justify-between gap-4 py-2"><span className="break-all">{row.email}</span><span className="shrink-0 text-gray-500">{date(row.at)}</span></li>)}
      </ul>
    </section>
  </main>;
}
