import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../../firebaseAdmin';
import { verifyAuth } from '../../../../utils/authMiddleware';
import { generateSlug } from '../../../../utils/categorySlug';

export async function PATCH(request, { params }) {
  const authUser = await verifyAuth(request, ['admin', 'worker']);
  if (authUser instanceof NextResponse) return authUser;

  try {
    const resolvedParams = await params;
    const categoryId = resolvedParams?.id;
    if (!categoryId) {
      return NextResponse.json({ error: 'Category ID is required' }, { status: 400 });
    }

    const updates = await request.json();
    const { name, image } = updates;

    if (name !== undefined) {
      if (!name.trim()) {
        return NextResponse.json({ error: 'Category name cannot be empty' }, { status: 400 });
      }
      if (/[^\u0600-\u06FFa-zA-Z0-9\s\-_]/.test(name)) {
        return NextResponse.json({ error: 'Category name contains invalid characters' }, { status: 400 });
      }
    }

    const db = getAdminDb();
    const catRef = db.collection('categories').doc(categoryId);
    
    const finalUpdates = { updatedAt: new Date() };

    if (name !== undefined) {
      const current = await catRef.get();
      if (!current.exists) return NextResponse.json({ error: 'Category not found' }, { status: 404 });
      // Products, offers, promo codes and store links refer to the slug, so a rename keeps it.
      const slug = current.data().slug || current.data().name || generateSlug(name);

      // Check for duplicate name in other categories
      const existingSnap = await db.collection('categories').where('name', '==', name.trim()).get();
      if (!existingSnap.empty) {
        const isDuplicate = existingSnap.docs.some(doc => doc.id !== categoryId);
        if (isDuplicate) {
          return NextResponse.json({ error: 'A category with this name already exists' }, { status: 400 });
        }
      }

      finalUpdates.name = name.trim();
      finalUpdates.slug = slug;
    }

    if (image !== undefined) {
      finalUpdates.image = image;
    }

    await catRef.update(finalUpdates);

    if (authUser) {
      try {
        await db.collection('activity_logs').add({
          action: 'Updated Category',
          details: `Updated category ${categoryId}`,
          user: {
            uid: authUser.uid,
            email: authUser.email,
            name: authUser.name || "Admin",
          },
          timestamp: new Date()
        });
      } catch (logError) {
        console.error('❌ [API/Categories] Logging failed:', logError);
      }
    }

    return NextResponse.json({ message: 'Category updated successfully' });
  } catch (error) {
    console.error('❌ [API/Categories] PATCH Error:', error);
    return NextResponse.json({ error: 'Failed to update category' }, { status: 500 });
  }
}

export async function DELETE(request, { params }) {
  const authUser = await verifyAuth(request, ['admin', 'worker']);
  if (authUser instanceof NextResponse) return authUser;

  try {
    const resolvedParams = await params;
    const categoryId = resolvedParams?.id;
    if (!categoryId) {
      return NextResponse.json({ error: 'Category ID is required' }, { status: 400 });
    }

    const db = getAdminDb();
    const catRef = db.collection('categories').doc(categoryId);
    
    await catRef.delete();

    if (authUser) {
      try {
        await db.collection('activity_logs').add({
          action: 'Deleted Category',
          details: `Deleted category ${categoryId}`,
          user: {
            uid: authUser.uid,
            email: authUser.email,
            name: authUser.name || "Admin",
          },
          timestamp: new Date()
        });
      } catch (logError) {
        console.error('❌ [API/Categories] Logging deletion failed:', logError);
      }
    }

    return NextResponse.json({ message: 'Category deleted successfully' });
  } catch (error) {
    console.error('❌ [API/Categories] DELETE Error:', error);
    return NextResponse.json({ error: 'Failed to delete category' }, { status: 500 });
  }
}
