import { NextResponse } from 'next/server';
import { ColorImageError, normalizeColorImages } from '../../../../utils/colorImages';
import { FitGuideError, fitSizes, normalizeFitGuide } from '../../../../utils/fitGuide';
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
    delete updates.customizable;
    delete updates.stylingSlot;
    delete updates.colorMockups;
    if (productId === 'encrypted-hoodie' && Array.isArray(variants) &&
        variants.some(variant => !["Neon green", "Neon pink"].includes(variant?.color))) {
      return NextResponse.json({ error: 'Use Neon green or Neon pink variants for the encrypted hoodie.' }, { status: 400 });
    }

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
    if (price !== undefined && (!Number.isFinite(Number(price)) || Number(price) <= 0)) {
      return NextResponse.json({ error: 'Selling price must be greater than 0' }, { status: 400 });
    }
    if (cost !== undefined && (!Number.isFinite(Number(cost)) || Number(cost) < 0)) {
      return NextResponse.json({ error: 'Cost price cannot be negative' }, { status: 400 });
    }

    // 3. Validate variants and calculate totalStock (only if variants are explicitly provided)
    let cleanedVariants = undefined;
    let totalStock = undefined;

    if (variants !== undefined) {
      if (!Array.isArray(variants) || variants.length === 0) {
        return NextResponse.json({ error: 'At least one variant is required when updating inventory' }, { status: 400 });
      }
      cleanedVariants = [];
      totalStock = 0;
      for (const variant of variants) {
        if (!variant.color || !variant.size) {
          return NextResponse.json({ error: 'Variant must have color and size' }, { status: 400 });
        }
        const parsedStock = parseInt(variant.stock);
        if (isNaN(parsedStock) || parsedStock < 0) {
          return NextResponse.json({ error: 'Variant stock cannot be negative or invalid' }, { status: 400 });
        }
        const colorClean = String(variant.color).trim();
        const sizeClean = String(variant.size).trim();
        const vid = variant.id || `${colorClean}-${sizeClean}`.toLowerCase().replace(/\s/g, "");

        cleanedVariants.push({
          ...variant,
          color: colorClean,
          size: sizeClean,
          id: vid,
          stock: parsedStock,
        });
        totalStock += parsedStock;
      }
    }

    const db = getAdminDb();
    const productRef = db.collection('products').doc(productId);
    if (updates.originalPrice != null) {
      const current = await productRef.get();
      const salePrice = Number(price ?? current.data()?.price);
      if (!Number.isFinite(Number(updates.originalPrice)) || Number(updates.originalPrice) < salePrice) {
        return NextResponse.json({ error: 'Original price must be at least the sale price, or left blank' }, { status: 400 });
      }
      updates.originalPrice = Number(updates.originalPrice);
    }
    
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

    if (cleanedVariants !== undefined) {
      finalUpdates.variants = cleanedVariants;
      finalUpdates.totalStock = totalStock;
    } else {
      // Ensure we do NOT overwrite variants or totalStock when only metadata is updated
      delete finalUpdates.variants;
      delete finalUpdates.totalStock;
    }

    if (cleanedVariants !== undefined || updates.colorImages !== undefined || updates.fitGuide !== undefined) {
      await db.runTransaction(async (transaction) => {
        const pSnap = await transaction.get(productRef);
        if (!pSnap.exists) {
          throw new Error('Product not found');
        }
        const current = pSnap.data();
        const nextVariants = cleanedVariants ?? current.variants;
        const colorImages = updates.colorImages === undefined ? {} : {
          colorImages: normalizeColorImages(updates.colorImages, nextVariants),
        };
        const fitUpdates = {};
        if (updates.fitGuide !== undefined) {
          fitUpdates.fitGuide = normalizeFitGuide(updates.fitGuide, nextVariants);
        } else if (cleanedVariants !== undefined && Array.isArray(current.fitGuide)) {
          const sizes = new Set(fitSizes(nextVariants));
          fitUpdates.fitGuide = current.fitGuide.filter(row => sizes.has(row?.size));
        }
        transaction.update(productRef, { ...finalUpdates, ...colorImages, ...fitUpdates });
      });
    } else {
      await productRef.update(finalUpdates);
    }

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
    if (error instanceof ColorImageError || error instanceof FitGuideError) return NextResponse.json({ error: error.message }, { status: 400 });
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
    const productSnap = await productRef.get();
    
    if (!productSnap.exists) {
      return NextResponse.json({ error: 'Product not found' }, { status: 404 });
    }

    const productData = productSnap.data();

    // Permanent delete: permanently delete the document from products collection
    await productRef.delete();

    if (authUser) {
      try {
        await db.collection('activity_logs').add({
          action: 'Deleted Product',
          details: `Permanently deleted product "${productData?.title || productId}" (${productId})`,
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

    return NextResponse.json({ message: 'Product permanently deleted successfully' });
  } catch (error) {
    console.error('❌ [API/Products] DELETE Error:', error);
    return NextResponse.json({ error: 'Failed to delete product' }, { status: 500 });
  }
}
