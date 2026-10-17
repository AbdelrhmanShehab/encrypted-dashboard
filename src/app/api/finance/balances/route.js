import { CashInputError } from '../../../../utils/overviewFinance';
import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../../firebaseAdmin';
import { verifyAuth } from '../../../../utils/authMiddleware';
import { updateCashBalance } from '../../../../utils/cashLedger';
import { CASH_ACCOUNTS } from '../../../../utils/overviewFinance';

export async function GET(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  try {
    const snap = await getAdminDb().collection('settings').doc('cashflowBalances').get();
    const data = snap.data() || {};
    return NextResponse.json(Object.fromEntries(CASH_ACCOUNTS.map(account => [account.key, data[account.key] ?? 0])), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) { console.error('Balances read failed:', error); return NextResponse.json({ error: 'Could not load balances.' }, { status: 500 }); }
}
export async function POST(request) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  let body;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Invalid request.' }, { status: 400 }); }
  try { return NextResponse.json(await updateCashBalance(getAdminDb(), body, actor)); }
  catch (error) {
    if (error instanceof CashInputError) return NextResponse.json({ error: error.message }, { status: error.status });
    console.error('Balance update failed:', error); return NextResponse.json({ error: 'Could not update the balance.' }, { status: 500 });
  }
}
