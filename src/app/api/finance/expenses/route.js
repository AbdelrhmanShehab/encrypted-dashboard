import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../../firebaseAdmin';
import { verifyAuth } from '../../../../utils/authMiddleware';

export async function POST(request) {
  const authUser = await verifyAuth(request, ['admin']);
  if (authUser instanceof NextResponse) return authUser;

  try {
    const { title, category, cost, date, note } = await request.json();

    if (!title || !category || cost == null || !date) {
      return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
    }

    if (Number(cost) <= 0) {
      return NextResponse.json({ error: 'Cost must be greater than 0' }, { status: 400 });
    }

    const db = getAdminDb();
    const docRef = await db.collection('expenses').add({
      title,
      category,
      cost: Number(cost),
      date,
      note: note || '',
      createdAt: new Date(),
      createdBy: authUser ? { uid: authUser.uid, email: authUser.email || '' } : null,
    });

    if (authUser) {
      try {
        await db.collection('activity_logs').add({
          action: 'Added Expense',
          details: `Added new expense: ${title} (${cost} EGP)`,
          user: {
            uid: authUser.uid,
            email: authUser.email,
            name: authUser.name || "Admin",
          },
          timestamp: new Date()
        });
      } catch (logError) {
        console.error('❌ [API/Finance/Expenses] Logging failed:', logError);
      }
    }

    return NextResponse.json({ id: docRef.id, message: 'Expense created' }, { status: 201 });
  } catch (error) {
    console.error('❌ [API/Finance/Expenses] POST Error:', error);
    return NextResponse.json({ 
      error: 'Failed to create expense',
      details: error.message 
    }, { status: 500 });
  }
}

export async function DELETE(request) {
  const authUser = await verifyAuth(request, ['admin']);
  if (authUser instanceof NextResponse) return authUser;

  try {
    const { id } = await request.json();

    if (!id) {
      return NextResponse.json({ error: 'Missing expense id' }, { status: 400 });
    }

    const db = getAdminDb();
    const expenseSnap = await db.collection('expenses').doc(id).get();
    const expenseData = expenseSnap.exists ? expenseSnap.data() : null;

    await db.collection('expenses').doc(id).delete();

    if (authUser || expenseData) {
      try {
        await db.collection('activity_logs').add({
          action: 'Deleted Expense',
          details: `Deleted expense: ${expenseData?.title || id}`,
          user: authUser ? {
            uid: authUser.uid,
            email: authUser.email,
            name: authUser.name || "Admin",
          } : { uid: 'system', name: 'Unknown' },
          timestamp: new Date()
        });
      } catch (logError) {
        console.error('❌ [API/Finance/Expenses] Logging failed:', logError);
      }
    }

    return NextResponse.json({ message: 'Expense deleted' });
  } catch (error) {
    console.error('❌ [API/Finance/Expenses] DELETE Error:', error);
    return NextResponse.json({ 
      error: 'Failed to delete expense',
      details: error.message
    }, { status: 500 });
  }
}
