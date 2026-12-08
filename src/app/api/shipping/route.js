import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../firebaseAdmin';
import { verifyAuth } from '../../../utils/authMiddleware';

export async function GET(request) {
  const actor = await verifyAuth(request, ['admin', 'worker']);
  if (actor instanceof NextResponse) return actor;
  try {
    const cities = await getAdminDb().collection('cities').select('fee').get();
    return NextResponse.json(cities.docs.map(city => ({ id: city.id, fee: city.get('fee') })), { headers: { 'Cache-Control': 'no-store' } });
  } catch (error) {
    console.error('Shipping fees read failed:', error.code);
    return NextResponse.json({ error: 'Could not load shipping fees' }, { status: 500 });
  }
}

async function changeCity(request, remove) {
  const actor = await verifyAuth(request, ['admin']);
  if (actor instanceof NextResponse) return actor;
  const body = await request.json().catch(() => null);
  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  if (!id || id === '.' || id === '..' || id.includes('/') || /^__.*__$/.test(id) || Buffer.byteLength(id) > 1500) {
    return NextResponse.json({ error: 'Invalid city name' }, { status: 400 });
  }
  if (!remove && (!Number.isFinite(body.fee) || body.fee < 0)) {
    return NextResponse.json({ error: 'Invalid shipping fee' }, { status: 400 });
  }
  try {
    const city = getAdminDb().collection('cities').doc(id);
    if (remove) await city.delete();
    else await city.set({ fee: body.fee, updatedAt: new Date() }, { merge: true });
    return NextResponse.json({ id });
  } catch (error) {
    console.error('Shipping fee update failed:', error.code);
    return NextResponse.json({ error: 'Could not update shipping fee' }, { status: 500 });
  }
}

export async function PUT(request) {
  return changeCity(request, false);
}

export async function DELETE(request) {
  return changeCity(request, true);
}
