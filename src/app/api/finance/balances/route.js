import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../../firebaseAdmin';
import { verifyAuth } from '../../../../utils/authMiddleware';

export async function GET(request) {
  const authUser = await verifyAuth(request, ['admin']);
  if (authUser instanceof NextResponse) return authUser;

  try {
    const db = getAdminDb();
    const docSnap = await db.collection('settings').doc('cashflowBalances').get();

    if (!docSnap.exists) {
      return NextResponse.json({
        cash: 0,
        vodafoneCash: 0,
        instaPay: 0,
        updatedAt: null,
      });
    }

    return NextResponse.json(docSnap.data());
  } catch (error) {
    console.error('❌ [API/Finance/Balances] GET Error:', error);
    return NextResponse.json(
      { error: 'Failed to fetch balances', details: error.message },
      { status: 500 }
    );
  }
}

export async function POST(request) {
  const authUser = await verifyAuth(request, ['admin']);
  if (authUser instanceof NextResponse) return authUser;

  try {
    const { cash = 0, vodafoneCash = 0, instaPay = 0 } = await request.json();

    const db = getAdminDb();
    const balanceRef = db.collection('settings').doc('cashflowBalances');

    const updatePayload = {
      cash: Number(cash) || 0,
      vodafoneCash: Number(vodafoneCash) || 0,
      instaPay: Number(instaPay) || 0,
      updatedAt: new Date(),
      updatedBy: authUser
        ? { uid: authUser.uid, email: authUser.email || '', name: authUser.name || 'Admin' }
        : null,
    };

    await balanceRef.set(updatePayload, { merge: true });

    // Activity logging
    if (authUser) {
      try {
        const totalLiquid = (Number(cash) || 0) + (Number(vodafoneCash) || 0) + (Number(instaPay) || 0);
        await db.collection('activity_logs').add({
          action: 'Updated Cash Balances',
          details: `Updated balances: Cash (${cash} EGP), Vodafone Cash (${vodafoneCash} EGP), InstaPay (${instaPay} EGP). Total: ${totalLiquid} EGP`,
          user: {
            uid: authUser.uid,
            email: authUser.email || '',
            name: authUser.name || 'Admin',
          },
          timestamp: new Date(),
        });
      } catch (logErr) {
        console.error('❌ [API/Finance/Balances] Logging error:', logErr);
      }
    }

    return NextResponse.json({
      message: 'Cashflow balances updated successfully',
      ...updatePayload,
    });
  } catch (error) {
    console.error('❌ [API/Finance/Balances] POST Error:', error);
    return NextResponse.json(
      { error: 'Failed to update balances', details: error.message },
      { status: 500 }
    );
  }
}
