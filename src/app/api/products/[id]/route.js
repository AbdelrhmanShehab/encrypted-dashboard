import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../../firebaseAdmin';
import { verifyAuth } from '../../../../utils/authMiddleware';

export async function PATCH(request, { params }) {
  const authUser = await verifyAuth(request, ['admin', 'worker']);
  if (authUser instanceof NextResponse) return authUser;

  try {
    const resolvedParams = await params;
    const productId = resolvedParams?.id;
    if (!productId) {
      return NextResponse.json({ error: 'Product ID is required' }, { status: 400 });
    }

    const updates = await request.json();
    const { title, category, price, cost, variants } = updates;

    // 1. Validate required fields (if provided)
    if (title !== undefined) {
      if (!title.trim()) {
        return NextResponse.json({ error: 'Product title cannot be empty' }, { status: 400 });
      }
      const trimmedTitle = title.trim();
      if (trimmedTitle.length < 3) {
        return NextResponse.json({ error: 'Product name must be at least 3 characters long' }, { status: 400 });
      }
      if (trimmedTitle.length > 150) {
        return NextResponse.json({ error: 'Product name must not exceed 150 characters' }, { status: 400 });
      }
    }
    if (category !== undefined && !category) {
      return NextResponse.json({ error: 'Product category cannot be empty' }, { status: 400 });
    }

    // 2. Validate pricing (if provided)
    if (price !== undefined && Number(price) <= 0) {
      return NextResponse.json({ error: 'Selling price must be greater than 0' }, { status: 400 });
    }
    if (cost !== undefined && Number(cost) < 0) {
      return NextResponse.json({ error: 'Cost price cannot be negative' }, { status: 400 });
    }

    // 3. Validate variants and calculate totalStock (if variants provided)
    let totalStock = undefined;
    if (variants !== undefined) {
      if (!Array.isArray(variants)) {
         return NextResponse.json({ error: 'Variants must be an array' }, { status: 400 });
      }
      totalStock = 0;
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

    const db = getAdminDb();
    const productRef = db.collection('products').doc(productId);
    
    const finalUpdates = {
      ...updates,
      updatedAt: new Date(),
    };

    if (title !== undefined) {
      const trimmedTitle = title.trim();
      const existingSnap = await db.collection('products').where('title', '==', trimmedTitle).get();
      if (!existingSnap.empty) {
        const isDuplicate = existingSnap.docs.some(doc => doc.id !== productId);
        if (isDuplicate) {
          return NextResponse.json({ error: 'A product with this name already exists' }, { status: 400 });
        }
      }
      finalUpdates.title = trimmedTitle;
    }
    if (price !== undefined) finalUpdates.price = Number(price);
    if (cost !== undefined) finalUpdates.cost = Number(cost);
    if (totalStock !== undefined) finalUpdates.totalStock = totalStock;

    await productRef.update(finalUpdates);

    // Logging
    if (authUser) {
      try {
        await db.collection('activity_logs').add({
          action: 'Updated Product',
          details: `Updated product ${productId}`,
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

    return NextResponse.json({ message: 'Product updated successfully' });
  } catch (error) {
    console.error('❌ [API/Products] PATCH Error:', error);
    return NextResponse.json({ error: 'Failed to update product' }, { status: 500 });
  }
}

export async function DELETE(request, { params }) {
  const authUser = await verifyAuth(request, ['admin', 'worker']);
  if (authUser instanceof NextResponse) return authUser;

  try {
    const resolvedParams = await params;
    const productId = resolvedParams?.id;
    if (!productId) {
      return NextResponse.json({ error: 'Product ID is required' }, { status: 400 });
    }

    const db = getAdminDb();
    const productRef = db.collection('products').doc(productId);
    
    // Soft delete (archive)
    await productRef.update({ 
      isArchived: true, 
      status: 'archived',
      archivedAt: new Date() 
    });

    if (authUser) {
      try {
        await db.collection('activity_logs').add({
          action: 'Archived Product',
          details: `Archived product ${productId}`,
          user: {
            uid: authUser.uid,
            email: authUser.email,
            name: authUser.name || "Admin",
          },
          timestamp: new Date()
        });
      } catch (logError) {
        console.error('❌ [API/Products] Logging deletion failed:', logError);
      }
    }

    return NextResponse.json({ message: 'Product archived successfully' });
  } catch (error) {
    console.error('❌ [API/Products] DELETE Error:', error);
    return NextResponse.json({ error: 'Failed to archive product' }, { status: 500 });
  }
}
