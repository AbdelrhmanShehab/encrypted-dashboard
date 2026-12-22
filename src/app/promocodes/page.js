"use client";
import { useEffect, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import RoleGuard from '../../components/RoleGuard';

export default function PromoCodesPage() {
  return <RoleGuard allowedRoles={['admin', 'worker']}><PromoCodes /></RoleGuard>;
}
function PromoCodes() {
  const { user } = useAuth();
  const [editing, setEditing] = useState(null), [products, setProducts] = useState([]), [categories, setCategories] = useState([]);
  const [reviewPercent, setReviewPercent] = useState(0), [reviewCode, setReviewCode] = useState('');
  const [codes, setCodes] = useState([]), [error, setError] = useState(''), [busy, setBusy] = useState(false);
  const [code, setCode] = useState(''), [discount, setDiscount] = useState(''), [expiry, setExpiry] = useState('');
  const [mode, setMode] = useState('unlimited'), [limit, setLimit] = useState(''), [type, setType] = useState('all'), [targetId, setTargetId] = useState('');
  async function api(method = 'GET', body) {
    const response = await fetch('/api/promocodes', { method, headers: { Authorization: 'Bearer ' + await user.getIdToken(), 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Request failed.');
    return data;
  }
  async function refresh() { const data = await api(); setCodes(data.codes); setProducts(data.products); setCategories(data.categories); setReviewPercent(data.reviewPercent); }
  useEffect(() => { if (user) refresh().catch(error => setError(error.message)); }, [user]);
  async function create(event) {
    event.preventDefault(); setBusy(true); setError('');
    try {
      await api(editing ? 'PATCH' : 'POST', { code: code.trim().toUpperCase(), discountPercentage: Number(discount), type, targetId, expiresAt: expiry ? new Date(expiry).toISOString() : null, maxUses: mode === 'once' ? 1 : mode === 'limited' ? Number(limit) : null });
      setCode(''); setEditing(null); await refresh();
    } catch (error) { setError(error.message); } finally { setBusy(false); }
  }
  async function createReviewCode() {
    setBusy(true); setError(''); setReviewCode('');
    const letters = 'ACDEFGHJKMNPQRTUVWXY34679';
    const next = 'REVIEW-' + Array.from(crypto.getRandomValues(new Uint32Array(6)), n => letters[n % letters.length]).join('');
    try {
      await api('POST', { code: next, discountPercentage: reviewPercent, type: 'all', maxUses: 1, expiresAt: null });
      setReviewCode(next); await refresh();
    } catch (error) { setError(error.message); } finally { setBusy(false); }
  }
  async function toggle(promo) {
    setBusy(true); setError('');
    try { await api('PATCH', { code: promo.code, isActive: !promo.isActive }); await refresh(); }
    catch (error) { setError(error.message); } finally { setBusy(false); }
  }
  async function remove(promo) {
    if (!window.confirm(`Remove promo code ${promo.code}? It will stop working for new orders. Past orders will keep their discount history.`)) return;
    setBusy(true); setError('');
    try {
      await api('DELETE', { code: promo.code });
      if (editing === promo.code) { setEditing(null); setCode(''); }
      await refresh();
    } catch (error) { setError(error.message); } finally { setBusy(false); }
  }
  const input = 'border rounded p-2 dark:bg-gray-800';
  return <main className="p-6 space-y-6 dark:text-white">
    <h1 className="text-2xl font-semibold">Promo codes</h1>
    <p>Discounts apply at checkout. Each completed order uses one redemption. Payment retries do not use another redemption. Cancelling an order does not restore a use.</p>
    <section className="max-w-xl space-y-3 rounded border p-4">
      <h2 className="text-lg font-semibold">Instagram review reward</h2>
      <p>Creates a code for one order only. Send it to the customer who reviewed you.</p>
      <button type="button" disabled={busy || !reviewPercent} onClick={createReviewCode} className="rounded bg-purple-600 p-3 text-white disabled:opacity-50">Create {reviewPercent || ''}% review code</button>
      {reviewCode && <p role="status">New code: <strong className="select-all font-mono text-lg">{reviewCode}</strong></p>}
    </section>
    <form onSubmit={create} className="grid gap-4 max-w-xl">
      <label>Code<input required pattern="[A-Za-z0-9][A-Za-z0-9_-]{2,39}" maxLength={40} disabled={!!editing} value={code} onChange={e => setCode(e.target.value.toUpperCase())} className={input + ' block w-full'} /></label>
      <label>Discount (%)<input required type="number" min="0.01" max="100" step="0.01" disabled={!!editing} value={discount} onChange={e => setDiscount(e.target.value)} className={input + ' block w-full'} /></label>
      <label>Applies to<select disabled={!!editing} value={type} onChange={e => setType(e.target.value)} className={input + ' block w-full'}><option value="all">All products</option><option value="product">Product</option><option value="category">Category</option></select></label>
      {type !== 'all' && <label>{type === 'product' ? 'Product' : 'Category'}<select required disabled={!!editing} value={targetId} onChange={e => setTargetId(e.target.value)} className={input + ' block w-full'}><option value="">Select...</option>{(type === 'product' ? products : categories).map(target => <option key={target.id} value={target.id}>{target.name}</option>)}</select></label>}
      <label>Valid until (your local time; leave empty for no expiry)<input type="datetime-local" value={expiry} onChange={e => setExpiry(e.target.value)} className={input + ' block w-full'} /></label>
      <label>Usage limit across all customers<select value={mode} onChange={e => setMode(e.target.value)} className={input + ' block w-full'}><option value="unlimited">Unlimited</option><option value="once">One order only</option><option value="limited">Limited number of orders</option></select></label>
      {mode === 'limited' && <label>Maximum orders<input required type="number" min="1" step="1" value={limit} onChange={e => setLimit(e.target.value)} className={input + ' block w-full'} /></label>}
      <button disabled={busy} className="bg-purple-600 text-white rounded p-3 disabled:opacity-50">{editing ? 'Save expiry and usage limit' : 'Create promo code'}</button>
      {editing && <button type="button" onClick={() => { setEditing(null); setCode(''); }}>Cancel edit</button>}
    </form>
    {error && <p role="alert" className="text-red-600">{error}</p>}
    <div className="overflow-x-auto"><table className="w-full text-left"><thead><tr>{['Code', 'Discount', 'Target', 'Uses', 'Expires', 'Status', 'Action'].map(label => <th key={label} className="p-3">{label}</th>)}</tr></thead><tbody>
      {codes.map(promo => <tr key={promo.code} className="border-t"><td className="p-3 font-mono">{promo.code}</td><td>{promo.discountPercentage}%</td><td>{promo.type}: {promo.targetId || 'all'}</td><td>{promo.usedCount || 0} / {promo.maxUses ?? 'Unlimited'}</td><td>{promo.expiresAt ? new Date(promo.expiresAt).toLocaleString() : 'No expiry'}</td><td>{!promo.isActive ? 'Disabled' : promo.expiresAt && Date.parse(promo.expiresAt) <= Date.now() ? 'Expired' : promo.maxUses != null && (promo.usedCount || 0) >= promo.maxUses ? 'Exhausted' : 'Active'}</td><td><button disabled={busy} className="border rounded p-2" onClick={() => {
        setEditing(promo.code); setCode(promo.code); setDiscount(String(promo.discountPercentage)); setType(promo.type); setTargetId(promo.targetId || '');
        setMode(promo.maxUses === 1 ? 'once' : promo.maxUses == null ? 'unlimited' : 'limited'); setLimit(String(promo.maxUses || ''));
        const date = promo.expiresAt ? new Date(promo.expiresAt) : null;
        setExpiry(date ? new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0,16) : '');
        window.scrollTo({ top: 0, behavior: 'smooth' });
      }}>Edit limits</button><button disabled={busy} onClick={() => toggle(promo)} className="border rounded p-2">{promo.isActive ? 'Disable' : 'Enable'}</button><button disabled={busy} onClick={() => remove(promo)} className="border border-red-300 text-red-600 rounded p-2 disabled:opacity-50">Remove</button></td></tr>)}
    </tbody></table></div>
  </main>;
}
