import { NextResponse } from 'next/server';
import { ColorImageError, normalizeColorImages } from '../../../utils/colorImages';
import { FitGuideError, normalizeFitGuide } from '../../../utils/fitGuide';
import { getAdminDb } from '../../../firebaseAdmin';
import { verifyAuth } from '../../../utils/authMiddleware';

export async function POST(request) {
  const authUser = await verifyAuth(request, ['admin', 'worker']);
  if (authUser instanceof NextResponse) return authUser;

  try {
    const productData = await request.json();
    const { title, category, price, cost, variants } = productData;
    delete productData.stylingSlot;
    delete productData.colorMockups;
    const customizable = productData.customizable === true;
    if (customizable && (!Array.isArray(variants) || !variants.length ||
        variants.some(variant => !["Neon green", "Neon pink"].includes(variant?.color)))) {
      return NextResponse.json({ error: 'Use Neon green or Neon pink variants for the encrypted hoodie.' }, { status: 400 });
    }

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
        // The storefront only sells variants whose stock is a whole number.
        const stock = Number(variant.stock ?? 0);
        if (!Number.isInteger(stock) || stock < 0) {
           return NextResponse.json({ error: 'Variant stock must be a whole number, zero or more' }, { status: 400 });
        }
        variant.stock = stock;
        totalStock += stock;
      }
    }


    const newProduct = {
      ...productData,
      ...(productData.fitGuide === undefined ? {} : { fitGuide: normalizeFitGuide(productData.fitGuide, variants) }),
      ...(productData.colorImages === undefined ? {} : { colorImages: normalizeColorImages(productData.colorImages, Array.isArray(variants) ? variants : []) }),
      title: title.trim(),
      customizable,
      price: Number(price),
      cost: Number(cost) || 0,
      totalStock,
      createdAt: new Date(),
      status: productData.status || 'active',
      isArchived: false,
    };

    const products = db.collection('products');
    const docRef = customizable ? products.doc('encrypted-hoodie') : await products.add(newProduct);
    if (customizable) await docRef.create(newProduct);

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
    if (error instanceof ColorImageError || error instanceof FitGuideError) return NextResponse.json({ error: error.message }, { status: 400 });
    if (error.code === 6 || error.code === 'already-exists') {
      return NextResponse.json({ error: 'The custom encrypted hoodie already exists. Edit it from Products.' }, { status: 409 });
    }
    console.error('❌ [API/Products] POST Error:', error);
    return NextResponse.json({ error: 'Failed to create product' }, { status: 500 });
  }
}
