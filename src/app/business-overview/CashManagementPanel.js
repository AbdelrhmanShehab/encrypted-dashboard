"use client";
import { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../../context/AuthContext';
import InfoTip from '../../components/InfoTip';
import { CASH_ACCOUNTS, validCashAmount } from '../../utils/overviewFinance';
import { formatOverviewDate } from '../../utils/overviewDates';

const money = value => Number(value || 0).toLocaleString('en-EG', { maximumFractionDigits: 2 });
const inputClass = 'rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm dark:border-slate-600 dark:bg-slate-800';
const buttonClass = 'rounded-xl bg-indigo-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-50';

export default function CashManagementPanel({ balances, balanceError }) {
  const { user } = useAuth();
  const [selected, setSelected] = useState('cash');
  const [entries, setEntries] = useState([]);
  const [cursor, setCursor] = useState(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [amount, setAmount] = useState('');
  const [title, setTitle] = useState('');
  const [source, setSource] = useState('cash');
  const [balanceDraft, setBalanceDraft] = useState('');
  const [expectedBalance, setExpectedBalance] = useState(0);
  const [editing, setEditing] = useState(false);
  const [deleteId, setDeleteId] = useState(null);
  const requestKey = useRef(null);
  const writing = useRef(false);
  const fetching = useRef(false);
  const account = CASH_ACCOUNTS.find(item => item.key === selected);
  const api = useCallback(async (path, method = 'GET', body) => {
    if (!user) throw new Error('Please sign in again.');
    const token = await user.getIdToken();
    const response = await fetch(path, { method, cache: 'no-store', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, ...(body ? { body: JSON.stringify(body) } : {}) });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'Could not save. Please try again.');
    return data;
  }, [user]);
  const load = useCallback(async (next = null) => {
    if (fetching.current) return;
    fetching.current = true; setLoading(true);
    try {
      const data = await api('/api/finance/cash-entries' + (next ? '?cursor=' + encodeURIComponent(next) : ''));
      setEntries(previous => next ? [...new Map([...previous, ...data.entries].map(entry => [entry.id, entry])).values()] : data.entries);
      setCursor(data.nextCursor); setError('');
    } catch (error) { setError(error.message); }
    finally { fetching.current = false; setLoading(false); }
  }, [api]);
  useEffect(() => { if (user) load(); }, [user, load]);
  const choose = key => {
    if (writing.current) return;
    setSelected(key); setAmount(''); setTitle(''); setEditing(false); setDeleteId(null); setError(''); setMessage(''); requestKey.current = null;
  };
  const beginEdit = () => {
    setExpectedBalance(Number(balances[selected] || 0)); setBalanceDraft(String(balances[selected] || 0)); setEditing(true); setError(''); setMessage('');
  };
  const save = async event => {
    event.preventDefault();
    if (writing.current) return;
    writing.current = true; setBusy(true); setError(''); setMessage('');
    try {
      if (account) {
        await api('/api/finance/balances', 'POST', { account: selected, amount: validCashAmount(balanceDraft, true), expectedAmount: expectedBalance });
        setEditing(false); setMessage('Balance saved.');
      } else {
        const body = { kind: selected === 'outside' ? 'outside' : 'income', amount: validCashAmount(amount), ...(selected === 'outside' ? { title: title.trim() } : { source }) };
        // Keep the same ID after a network failure, even if Save is clicked again.
        const signature = JSON.stringify(body);
        if (!requestKey.current || requestKey.current.signature !== signature) requestKey.current = { signature, id: crypto.randomUUID() };
        await api('/api/finance/cash-entries', 'POST', { ...body, requestId: requestKey.current.id });
        requestKey.current = null; setAmount(''); setTitle('');
        setMessage(selected === 'outside' ? 'Money outside saved. Account balances are unchanged.' : 'New cash saved and added to the selected account.');
        await load();
      }
    } catch (error) { setError(error.message); }
    finally { writing.current = false; setBusy(false); }
  };
  const remove = async id => {
    if (writing.current) return;
    writing.current = true; setBusy(true); setError(''); setMessage('');
    try {
      await api('/api/finance/cash-entries', 'DELETE', { id });
      setEntries(previous => previous.filter(entry => entry.id !== id)); setDeleteId(null);
      setMessage('Entry removed from this list. Account balances are unchanged.');
    } catch (error) { setError(error.message); }
    finally { writing.current = false; setBusy(false); }
  };
  const rows = entries.filter(entry => !entry.isArchived && entry.kind === (selected === 'outside' ? 'outside' : 'income'));
  return <section id="cash-management" className="report-section scroll-mt-6 rounded-2xl border border-slate-200 bg-white p-6 shadow-xs dark:border-slate-800 dark:bg-slate-900">
    <h2 className="text-lg font-black">Overall cash flow &amp; liquid balances<InfoTip label="Cash and balances">Choose one of the six sections below. These are current balances and cash records. The sales date filter above does not change them.</InfoTip></h2>
    <p className="mt-1 text-sm text-slate-500">Choose an account to view its balance, or record money outside and new cash.</p>
    <div className="my-5 grid grid-cols-2 gap-3 lg:grid-cols-6">
      {[...CASH_ACCOUNTS, { key: 'outside', label: 'Money outside', help: 'A list of money held outside your accounts. Adding or deleting a row does not change any account balance.' }, { key: 'income', label: 'New cash', help: 'Record money added to an account. Choose where it goes: Cash, V Cash, Bank account or Shipping company. Saving increases that balance.' }].map(item => <div key={item.key} className={`rounded-xl border p-3 ${selected === item.key ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950' : 'border-slate-200 dark:border-slate-700'}`}>
        <div className="flex items-center justify-between gap-1"><button type="button" disabled={busy} aria-pressed={selected === item.key} onClick={() => choose(item.key)} className="flex-1 text-left text-sm font-bold disabled:opacity-50">{item.label}</button><InfoTip label={item.label}>{item.help}</InfoTip></div>
        {CASH_ACCOUNTS.some(a => a.key === item.key) && <p className="mt-2 text-lg font-black">{balanceError ? 'Unavailable' : money(balances[item.key]) + ' EGP'}</p>}
      </div>)}
    </div>
    {(error || balanceError) && <p role="alert" className="mb-3 rounded-xl bg-rose-50 p-3 text-sm text-rose-700">{error || 'Could not load balances. Refresh the page before changing an account.'}</p>}
    {message && <p role="status" className="mb-3 rounded-xl bg-emerald-50 p-3 text-sm text-emerald-800">{message}</p>}
    {account ? <div>
      <h3 className="font-bold">{account.label}<InfoTip label={account.label + ' balance'}>{account.help} Use Edit balance to enter the actual amount. Use New cash to add money and keep a record.</InfoTip></h3>
      <p className="my-3 text-3xl font-black">{balanceError ? 'Unavailable' : money(balances[selected]) + ' EGP'}</p>
      {editing ? <form onSubmit={save} className="flex flex-wrap items-end gap-3 no-print">
        <div><div className="flex items-center gap-1"><label className="mb-1 block text-sm" htmlFor="cash-balance">Actual balance (EGP)</label><InfoTip label="Actual balance (EGP)" /></div><input id="cash-balance" required type="number" min="0" max="1000000000" step="0.01" value={balanceDraft} onChange={event => setBalanceDraft(event.target.value)} className={inputClass} /></div>
        <InfoTip label="Edit balance">This replaces the balance with the amount you enter. It does not add to the old balance. Other accounts stay the same.</InfoTip>
        <button disabled={busy || !!balanceError} className={buttonClass}>Save balance</button><button type="button" disabled={busy} onClick={() => setEditing(false)} className="px-3 py-2 text-sm underline">Cancel</button>
      </form> : <button type="button" disabled={busy || !!balanceError} onClick={beginEdit} className={buttonClass + ' no-print'}>Edit balance</button>}
    </div> : <div>
      <div className="flex flex-wrap items-center justify-between gap-3"><h3 className="font-bold">{selected === 'outside' ? 'Money outside' : 'New cash'}<InfoTip label="Cash records">Entries are shown newest first. Refresh to check for updates from another admin. Load more to see older entries.</InfoTip></h3><button type="button" disabled={loading || busy} onClick={() => load()} className="text-sm underline no-print">{loading ? 'Loading...' : 'Refresh list'}</button></div>
      <form onSubmit={save} className="my-4 flex flex-wrap items-end gap-3 no-print">
        {selected === 'outside' && <div><div className="flex items-center gap-1"><label htmlFor="outside-title" className="mb-1 block text-sm">Title</label><InfoTip label="Title" /></div><input id="outside-title" required maxLength={160} placeholder="Example: Money with supplier" value={title} onChange={event => setTitle(event.target.value)} className={inputClass} /></div>}
        <div><div className="flex items-center gap-1"><label htmlFor="cash-entry-amount" className="mb-1 block text-sm">Amount (EGP)</label><InfoTip label="Amount (EGP)" /></div><input id="cash-entry-amount" required type="number" min="0.01" max="1000000000" step="0.01" value={amount} onChange={event => setAmount(event.target.value)} className={inputClass} /></div>
        {selected === 'income' && <div><div className="flex items-center gap-1"><label htmlFor="cash-entry-source" className="mb-1 block text-sm">Source / account receiving money</label><InfoTip label="Source / account receiving money" /></div><select id="cash-entry-source" value={source} onChange={event => setSource(event.target.value)} className={inputClass}>{CASH_ACCOUNTS.map(account => <option key={account.key} value={account.key}>{account.label}</option>)}</select></div>}
        <InfoTip label="Add cash entry" helpKey={selected === "outside" ? "Money outside" : "New cash"}>{selected === 'outside' ? 'Write what the money is for and how much. This only adds a row to this list.' : 'Enter the amount and choose the account receiving it. Example: 500 EGP and Bank account adds 500 EGP to the bank balance. Do not use this for transfers between your accounts.'}</InfoTip>
        <button className={buttonClass} disabled={busy || (selected === 'income' && !!balanceError)}>{busy ? 'Saving...' : selected === 'outside' ? 'Add money outside' : 'Add new cash'}</button>
      </form>
      <div className="overflow-x-auto"><table className="w-full text-left text-sm"><thead><tr className="border-b border-slate-200 dark:border-slate-700">
        {selected === 'outside' && <th className="p-3">Title<InfoTip label="Title">A short description of the money outside.</InfoTip></th>}
        <th className="p-3">Amount<InfoTip label="Amount">The recorded amount in Egyptian pounds.</InfoTip></th>
        <th className="p-3">{selected === 'outside' ? <>Delete<InfoTip label="Delete entry">Removes this entry from the active list. A record is kept for history. No account balance changes.</InfoTip></> : <>Source<InfoTip label="Source" helpKey="Source / account receiving money">The account that received this money when the entry was saved.</InfoTip></>}</th>
      </tr></thead><tbody>{rows.map(entry => <tr key={entry.id} className="border-b border-slate-100 dark:border-slate-800">
        {selected === 'outside' && <td className="p-3">{entry.title}</td>}<td className="p-3">{money(entry.amount)} EGP</td>
        <td className="p-3">{selected === 'outside' ? deleteId === entry.id ? <div className="flex flex-wrap gap-3"><span>Remove this entry?</span><button type="button" disabled={busy} onClick={() => remove(entry.id)} className="text-rose-600 underline">Yes, delete</button><button type="button" disabled={busy} onClick={() => setDeleteId(null)} className="underline">Cancel</button></div> : <button type="button" disabled={busy} onClick={() => setDeleteId(entry.id)} className="text-rose-600 underline no-print">Delete</button> : CASH_ACCOUNTS.find(account => account.key === entry.source)?.label || entry.source}<span className="block text-xs text-slate-400">{formatOverviewDate(entry.createdAt)}</span></td>
      </tr>)}{!rows.length && <tr><td colSpan={selected === 'outside' ? 3 : 2} className="p-6 text-center text-slate-500">{loading ? 'Loading entries...' : cursor ? 'No entries of this type on the loaded pages. Load more to check older records.' : 'No entries yet.'}</td></tr>}</tbody></table></div>
      {cursor && <button type="button" disabled={loading || busy} onClick={() => load(cursor)} className="mt-3 text-sm underline no-print">Load more</button>}
    </div>}
  </section>;
}
