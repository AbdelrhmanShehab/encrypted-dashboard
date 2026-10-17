import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../firebaseAdmin';
import { verifyAuth } from '../../../utils/authMiddleware';

export async function POST(request) {
  const authUser = await verifyAuth(request, ['admin', 'worker']);
  if (authUser instanceof NextResponse) return authUser;

  try {
    const productData = await request.json();
    const { title, category, price, cost, variants } = productData;

    // 1. Validate required fields
    if (!title || !title.trim()) {
      return NextResponse.json({ error: 'Product title is required' }, { status: 400 });
    }

    const trimmedTitle = title.trim();
    if (trimmedTitle.length < 3) {
      return NextResponse.json({ error: 'Product name must be at least 3 characters long' }, { status: 400 });
    }
    if (trimmedTitle.length > 150) {
      return NextResponse.json({ error: 'Product name must not exceed 150 characters' }, { status: 400 });
    }

    if (!category) {
      return NextResponse.json({ error: 'Product category is required' }, { status: 400 });
    }

    const db = getAdminDb();

    // Check for duplicate name
    const existingSnap = await db.collection('products').where('title', '==', trimmedTitle).get();
    if (!existingSnap.empty) {
      return NextResponse.json({ error: 'A product with this name already exists' }, { status: 400 });
    }

    // 2. Validate pricing
    if (!Number.isFinite(Number(price)) || Number(price) <= 0) {
      return NextResponse.json({ error: 'Selling price must be greater than 0' }, { status: 400 });
    }
    if (cost !== undefined && (!Number.isFinite(Number(cost)) || Number(cost) < 0)) {
      return NextResponse.json({ error: 'Cost price cannot be negative' }, { status: 400 });
    }

    // 3. Validate variants and stock
    let totalStock = 0;
    if (Array.isArray(variants)) {
      for (const variant of variants) {
        if (!variant.color || !variant.size) {
           return NextResponse.json({ error: 'Variant must have color and size' }, { status: 400 });
        }
        if (variant.stock !== undefined && Number(variant.stock) < 0) {
           return NextResponse.json({ error: 'Variant stock cannot be negative' }, { status: 400 });
        }
        totalStock += Number(variant.stock) || 0;
      }
    }


    const newProduct = {
      ...productData,
      title: title.trim(),
      price: Number(price),
      cost: Number(cost) || 0,
      totalStock,
      createdAt: new Date(),
      status: productData.status || 'active',
      isArchived: false,
    };

    const docRef = await db.collection('products').add(newProduct);

    // Logging
    if (authUser) {
      try {
        await db.collection('activity_logs').add({
          action: 'Created Product',
          details: `Created product: ${title} (${price} EGP)`,
          user: {
            uid: authUser.uid,
            email: authUser.email,
            name: authUser.name || "Admin",
          },
          timestamp: new Date()
        });
      } catch (logError) {
        console.error('❌ [API/Products] Logging failed:', logError);
      }
    }

    return NextResponse.json({ id: docRef.id, message: 'Product created successfully' }, { status: 201 });
  } catch (error) {
    console.error('❌ [API/Products] POST Error:', error);
    return NextResponse.json({ error: 'Failed to create product' }, { status: 500 });
  }
}
