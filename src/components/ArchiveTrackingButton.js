"use client";
import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import Link from 'next/link';
import InfoTip from './InfoTip';

export default function ArchiveTrackingButton({ scope, onComplete }) {
  const { user, role } = useAuth();
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  if (role !== 'admin') return null;
  const reset = async () => {
    if (!window.confirm(scope === 'statistics' ? 'Archive current statistics and start a fresh reporting period? Export Excel first if needed. All old tracking data, orders and products will be preserved.' : 'Archive recorded carts and start a fresh view? All cart history, product-interest leads, orders and customers will be preserved.')) return;
    try {
      setBusy(true); setMessage('');
      const token = await user.getIdToken();
      const response = await fetch('/api/maintenance/archive', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ scope }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setMessage(`Archive complete. ${result.archived} records preserved. New activity will appear here.`);
      onComplete?.();
    } catch (error) { setMessage(error.message || 'Archive failed'); }
    finally { setBusy(false); }
  };
  return <div><button disabled={busy} onClick={reset} className="rounded-xl border border-slate-300 px-4 py-2 text-sm text-slate-700 dark:text-slate-200 disabled:opacity-50">{busy ? 'Archiving…' : scope === 'statistics' ? 'Archive & start fresh' : 'Archive recorded carts'}</button><InfoTip label="Archive and start fresh">Keep the old numbers in an archive and start a fresh view. Nothing is deleted. Orders and products stay as they are.</InfoTip><Link href="/tracking-archives" className="ml-3 text-xs text-indigo-600 underline">View archives</Link>{message && <p role="status" className="mt-2 text-sm">{message}</p>}</div>;
}
