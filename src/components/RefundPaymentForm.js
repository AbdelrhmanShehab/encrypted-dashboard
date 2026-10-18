"use client";
import { useState } from 'react';
import { useAuth } from '../context/AuthContext';
import InfoTip from './InfoTip';

export default function RefundPaymentForm({ row, onSaved }) {
  const { user, role } = useAuth();
  const [status, setStatus] = useState(['pending', 'partial', 'paid'].includes(row.refundStatus) ? row.refundStatus : 'pending');
  const [amount, setAmount] = useState(row.refundAmount || 0);
  const [method, setMethod] = useState(['cash', 'vodafone_cash', 'instapay', 'bank_transfer', 'other'].includes(row.refundMethod) ? row.refundMethod : 'not_recorded');
  const [note, setNote] = useState(row.note || '');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  if (role !== 'admin') return null;
  const save = async event => {
    event.preventDefault();
    try {
      setBusy(true); setMessage('');
      const token = await user.getIdToken();
      const response = await fetch('/api/refunds', { method: 'PATCH', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ orderId: row.orderId, status, amount: Number(amount), method, note }) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error);
      setMessage(result.message);
      onSaved?.({ ...row, refundStatus: status, refundAmount: Number(amount), refundMethod: method, note });
    } catch (error) { setMessage(error.message || 'Could not save refund'); }
    finally { setBusy(false); }
  };
  const input = 'mt-1 w-full rounded-lg border p-2 dark:bg-slate-800';
  return <form onSubmit={save} className="mt-6 space-y-3 border-t pt-4 text-sm"><h3 className="font-bold">Record refund payment<InfoTip label="Record refund payment">Save a note of money you already paid back. This button does not send money.</InfoTip></h3><p className="text-xs text-slate-500">This records the total refunded for the entire order, across all returned items. It does not send money. Edits are kept in payment history.</p><div><label htmlFor="refund-payment-status">Payment status</label><InfoTip label="Payment status" helpKey="Refund payment">Choose Not paid yet, Partially paid, or Paid. Paid means you finished paying the refund.</InfoTip><select id="refund-payment-status" className={input} value={status} onChange={event => { setStatus(event.target.value); if (event.target.value === 'pending') setAmount(0); }}><option value="pending">Not paid yet</option><option value="partial">Partially paid</option><option value="paid">Paid</option></select></div><div><label htmlFor="refund-payment-amount">Total already refunded (EGP)</label><InfoTip label="Total already refunded">Enter all money paid back for this order so far. If you paid 100, then another 50, enter 150.</InfoTip><input id="refund-payment-amount" type="number" min="0" step="0.01" required disabled={status === 'pending'} value={amount} onChange={event => setAmount(event.target.value)} className={input} /></div><label className="block">Payment method<select className={input} value={method} onChange={event => setMethod(event.target.value)}><option value="not_recorded">Choose method</option><option value="cash">Cash</option><option value="vodafone_cash">Vodafone Cash</option><option value="instapay">InstaPay</option><option value="bank_transfer">Bank transfer</option><option value="other">Other</option></select></label><div className="flex items-center gap-1"><label className="block">Notes or payment reference<textarea maxLength={1000} value={note} onChange={event => setNote(event.target.value)} className={input} /></label><InfoTip label="Notes or payment reference" /></div><button disabled={busy} className="rounded-xl bg-indigo-600 px-4 py-2 font-semibold text-white disabled:opacity-50">{busy ? 'Saving...' : 'Save payment record'}</button>{message && <p role="status">{message}</p>}</form>;
}
