import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../firebaseAdmin';
import { verifyAuth } from '../../../utils/authMiddleware';

function generateSlug(name) {
  return name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/(^-|-$)+/g, '');
}

export async function GET(request) {
  const actor = await verifyAuth(request, ['admin', 'worker']);
  if (actor instanceof NextResponse) return actor;
  try {
    const snapshot = await getAdminDb().collection('categories').select('name', 'slug', 'image').get();
    return NextResponse.json(snapshot.docs.map(doc => ({ ...doc.data(), id: doc.id })), {
      headers: { 'Cache-Control': 'no-store' },
    });
  } catch (error) {
    console.error('Could not list categories:', error.code);
    return NextResponse.json({ error: 'Could not load categories' }, { status: 500 });
  }
}

export async function POST(request) {
  const authUser = await verifyAuth(request, ['admin', 'worker']);
  if (authUser instanceof NextResponse) return authUser;

  try {
    const { name, image } = await request.json();

    if (!name || !name.trim()) {
      return NextResponse.json({ error: 'Category name is required' }, { status: 400 });
    }

    if (/[^\u0600-\u06FFa-zA-Z0-9\s\-_]/.test(name)) {
      return NextResponse.json({ error: 'Category name contains invalid characters' }, { status: 400 });
    }

    const db = getAdminDb();
    const slug = generateSlug(name);

    // Prevent duplicates
    const existingSnap = await db.collection('categories').where('slug', '==', slug).get();
    if (!existingSnap.empty) {
      return NextResponse.json({ error: 'A category with this name already exists' }, { status: 400 });
    }

    const newCategory = {
      name: name.trim(),
      slug,
      image: image || '',
      createdAt: new Date()
    };

    const docRef = await db.collection('categories').add(newCategory);

    if (authUser) {
      try {
        await db.collection('activity_logs').add({
          action: 'Created Category',
          details: `Created category: ${name}`,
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

    return NextResponse.json({ id: docRef.id, message: 'Category created successfully', category: newCategory }, { status: 201 });
  } catch (error) {
    console.error('❌ [API/Categories] POST Error:', error);
    return NextResponse.json({ error: 'Failed to create category' }, { status: 500 });
  }
}
