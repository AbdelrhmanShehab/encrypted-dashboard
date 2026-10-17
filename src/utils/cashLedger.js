import { validCashAmount, validateCashEntry, roundMoney, CASH_ACCOUNTS, CashInputError } from './overviewFinance.js';

export async function addCashEntry(db, body, actor, now = new Date()) {
  const entry = validateCashEntry(body);
  const ref = db.collection('cashflow_entries').doc(body.requestId);
  const balanceRef = db.collection('settings').doc('cashflowBalances');
  return db.runTransaction(async transaction => {
    const existing = await transaction.get(ref);
    if (existing.exists) {
      const saved = existing.data();
      if (saved.createdBy !== actor.uid || ['kind', 'amount', 'title', 'source'].some(key => saved[key] !== entry[key])) throw new CashInputError('This request was already used. Refresh and try again.', 409);
      return { id: ref.id, duplicate: true };
    }
    let nextBalance;
    if (entry.kind === 'income') {
      const balances = await transaction.get(balanceRef);
      const current = validCashAmount(balances.data()?.[entry.source] ?? 0, true);
      nextBalance = validCashAmount(roundMoney(current + entry.amount), true);
    }
    transaction.set(ref, { ...entry, createdAt: now, createdBy: actor.uid, isArchived: false });
    if (entry.kind === 'income') transaction.set(balanceRef, { [entry.source]: nextBalance, updatedAt: now, updatedBy: { uid: actor.uid, email: actor.email || '' } }, { merge: true });
    return { id: ref.id, duplicate: false };
  });
}

export async function removeOutsideCash(db, id, actor, now = new Date()) {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9-]{16,80}$/.test(id)) throw new CashInputError('Choose a valid entry.');
  const ref = db.collection('cashflow_entries').doc(id);
  return db.runTransaction(async transaction => {
    const snap = await transaction.get(ref);
    if (!snap.exists) throw new CashInputError('Entry not found.', 404);
    if (snap.data().kind !== 'outside') throw new CashInputError('Only money outside entries can be removed.');
    // Keep the financial record for audit; hide it from the active table.
    if (!snap.data().isArchived) transaction.update(ref, { isArchived: true, archivedAt: now, archivedBy: actor.uid });
    return { id };
  });
}

export async function updateCashBalance(db, body, actor, now = new Date()) {
  if (!CASH_ACCOUNTS.some(account => account.key === body?.account)) throw new CashInputError('Choose an account.');
  const value = validCashAmount(body.amount, true);
  const expected = validCashAmount(body.expectedAmount, true);
  const ref = db.collection('settings').doc('cashflowBalances');
  const audit = db.collection('activity_logs').doc();
  return db.runTransaction(async transaction => {
    const snap = await transaction.get(ref);
    const current = validCashAmount(snap.data()?.[body.account] ?? 0, true);
    if (current !== expected) throw new CashInputError('This balance changed. Refresh it before saving again.', 409);
    transaction.set(ref, { [body.account]: value, updatedAt: now, updatedBy: { uid: actor.uid, email: actor.email || '' } }, { merge: true });
    transaction.set(audit, { action: 'Updated cash balance', account: body.account, before: current, after: value, user: { uid: actor.uid, email: actor.email || '' }, timestamp: now });
    return { account: body.account, amount: value };
  });
}
