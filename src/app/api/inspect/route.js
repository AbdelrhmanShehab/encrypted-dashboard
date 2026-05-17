import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../firebaseAdmin';

export async function GET() {
  try {
    const db = getAdminDb();
    
    // 1. Fetch 3 products
    const productsSnap = await db.collection('products').limit(5).get();
    const products = [];
    productsSnap.forEach(doc => {
      products.push({ id: doc.id, ...doc.data() });
    });

    // 2. Fetch 3 orders
    const ordersSnap = await db.collection('orders').limit(5).get();
    const orders = [];
    ordersSnap.forEach(doc => {
      orders.push({ id: doc.id, ...doc.data() });
    });

    return NextResponse.json({
      products,
      orders
    });
  } catch (error) {
    return NextResponse.json({ 
      error: error.message, 
      stack: error.stack 
    }, { status: 500 });
  }
}
