"use client";
import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import RoleGuard from '../../components/RoleGuard';
import { homeSections } from '../../utils/home-sections';
export default function HomepagePage() {
  return <RoleGuard allowedRoles={['admin']}><HomepageSettings /></RoleGuard>;
}
function HomepageSettings() {
  const { user } = useAuth();
  const [sections, setSections] = useState(null), [busy, setBusy] = useState(false), [error, setError] = useState(''), [message, setMessage] = useState('');
  async function api(method = 'GET', body) {
    const response = await fetch('/api/homepage', { method, cache: 'no-store', headers: { Authorization: 'Bearer ' + await user.getIdToken(), 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await response.json(); if (!response.ok) throw new Error(data.error || 'Request failed.'); return data;
  }
  useEffect(() => { if (user) api().then(data => setSections(data.sections)).catch(error => setError(error.message)); }, [user]);
  async function toggle(section, visible) {
    setBusy(true); setError(''); setMessage('');
    try { await api('PATCH', { section: section.id, visible }); setSections(previous => ({ ...previous, [section.id]: visible })); setMessage(`${section.label} is now ${visible ? 'visible' : 'hidden'}.`); }
    catch (error) { setError(error.message); } finally { setBusy(false); }
  }
  return <main className="p-6 max-w-3xl space-y-6 dark:text-white">
    <h1 className="text-2xl font-semibold">Homepage sections</h1>
    <p>Show or hide each section on the store homepage. Changes save immediately and appear when customers refresh the homepage.</p>
    {error && <p role="alert" className="text-red-600">{error}</p>}
    {message && <p role="status" className="text-green-700">{message}</p>}
    {!sections ? <p>Loading sections…</p> : <div className="divide-y rounded border">{homeSections.map(section => <label key={section.id} className="flex justify-between items-center gap-4 p-4 cursor-pointer">
      <span>{section.label}</span><span className="flex items-center gap-3"><span>{sections[section.id] ? 'Visible' : 'Hidden'}</span><input type="checkbox" role="switch" aria-label={section.label} checked={sections[section.id]} disabled={busy} onChange={event => toggle(section, event.target.checked)} className="w-5 h-5" /></span>
    </label>)}</div>}
  </main>;
}
