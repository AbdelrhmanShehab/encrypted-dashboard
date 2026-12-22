import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../firebaseAdmin';
import { verifyAuth } from '../../../utils/authMiddleware';
import { generateSlug } from '../../../utils/categorySlug';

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
    const baseSlug = generateSlug(name);
    let slug = baseSlug;

    if (!baseSlug) return NextResponse.json({ error: 'Category name needs at least one letter or number' }, { status: 400 });

    // Prevent duplicates
    const existing = (await db.collection('categories').select('name', 'slug').get()).docs.map(doc => doc.data());
    if (existing.some(category => generateSlug(String(category.name || '')) === baseSlug)) {
      return NextResponse.json({ error: 'A category with this name already exists' }, { status: 400 });
    }
    // A renamed category keeps its old slug, so that slug may be taken by another name.
    for (let n = 2; existing.some(category => category.slug === slug); n++) slug = baseSlug + '-' + n;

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
