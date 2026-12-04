"use client";
import InfoTip from "../../components/InfoTip";

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { useAuth } from '../../context/AuthContext';
import RoleGuard from '../../components/RoleGuard';

export default function TrackingArchivesPage() { return <RoleGuard allowedRoles={['admin']}><Archives /></RoleGuard>; }
function Archives() {
  const { user } = useAuth();
  const [rows, setRows] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [downloading, setDownloading] = useState('');
  const read = useCallback(async query => {
    const token = await user.getIdToken();
    const response = await fetch('/api/maintenance/archives' + query, { headers: { Authorization: `Bearer ${token}` } });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error || 'Could not load archives');
    return result;
  }, [user]);
  const load = useCallback(async next => {
    try { setBusy(true); setError(''); const result = await read(next ? '?cursor=' + encodeURIComponent(next) : ''); setRows(previous => next ? [...previous, ...result.archives] : result.archives); setCursor(result.nextCursor); }
    catch (error) { setError(error.message); } finally { setBusy(false); }
  }, [read]);
  useEffect(() => { if (user) load(); }, [user, load]);
  const download = async row => {
    try {
      setDownloading(row.id); setError('');
      const documents = []; let next;
      do { const result = await read('?id=' + encodeURIComponent(row.id) + (next ? '&cursor=' + encodeURIComponent(next) : '')); documents.push(...result.documents); next = result.nextCursor; } while (next);
      const url = URL.createObjectURL(new Blob([JSON.stringify({ archive: row, documents }, null, 2)], { type: 'application/json' }));
      const link = document.createElement('a'); link.href = url; link.download = row.scope + '-archive-' + row.id + '.json'; document.body.appendChild(link); link.click(); link.remove(); setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) { setError(error.message); } finally { setDownloading(''); }
  };
  return <main className="min-h-screen bg-slate-50 p-4 md:p-8 dark:bg-[#0a0a0a] dark:text-white"><div className="mx-auto max-w-5xl space-y-6"><header><h1 className="text-3xl font-bold">Archived tracking data<InfoTip label="Archived tracking data" /></h1><p className="mt-2 text-sm text-slate-500">Old cart and statistics records are preserved here. Downloads contain the original data.</p></header><div className="flex gap-4 text-sm text-indigo-600"><Link href="/product-stats" className="underline">Product statistics</Link><Link href="/dashboard" className="underline">Dashboard</Link></div>{error && <p role="alert" className="text-rose-600">{error}</p>}<div className="overflow-x-auto rounded-2xl border bg-white dark:bg-slate-900"><table className="w-full text-left text-sm"><thead><tr>{['Archived on', 'Data', 'Records', 'Status', 'Download'].map(label => <th key={label} className="p-4">{label}<InfoTip label={label} /></th>)}</tr></thead><tbody>{rows.map(row => <tr key={row.id} className="border-t dark:border-slate-700"><td className="p-4">{row.startedAt ? new Date(row.startedAt).toLocaleString('en-GB') : 'Not recorded'}</td><td className="p-4">{row.scope === 'carts' ? 'Cart history' : 'Product statistics'}</td><td className="p-4">{row.archived}</td><td className="p-4">{row.status}</td><td className="p-4"><button disabled={!!downloading} onClick={() => download(row)} className="rounded-lg bg-indigo-50 px-3 py-2 text-indigo-700 disabled:opacity-40">{downloading === row.id ? 'Preparing...' : 'Download archive'}</button></td></tr>)}{!busy && !rows.length && <tr><td colSpan={5} className="p-10 text-center text-slate-500">No archives yet.</td></tr>}</tbody></table></div>{busy && <p role="status">Loading archives...</p>}{cursor && <button disabled={busy} onClick={() => load(cursor)} className="rounded-xl border px-4 py-2">Load older archives</button>}</div></main>;
}
