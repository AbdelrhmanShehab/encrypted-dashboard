import { NextResponse } from 'next/server';
import { getAdminDb } from '../../../../../firebaseAdmin';
import { verifyAuth } from '../../../../../utils/authMiddleware';

export const runtime = 'nodejs';

const noStore = { 'Cache-Control': 'private, no-store' };
const mimeTypes = new Set(['image/png', 'image/jpeg', 'image/webp']);

export async function GET(request, { params }) {
  const actor = await verifyAuth(request, ['admin', 'worker']);
  if (actor instanceof NextResponse) return actor;
  const { id } = await params;
  const missing = () => NextResponse.json({ error: 'Payment receipt not found.' }, { status: 404, headers: noStore });
  if (!/^[a-zA-Z0-9_-]{1,150}$/.test(id || '')) return missing();

  try {
    const db = getAdminDb();
    const order = await db.collection('orders').doc(id).get();
    if (order.data()?.payment?.receiptUploaded !== true) return missing();
    const receipts = db.collection('paymentReceipts');
    const metadata = (await receipts.doc(id).get()).data();
    if (!metadata || !mimeTypes.has(metadata.contentType) || !Number.isInteger(metadata.chunks) ||
        metadata.chunks < 1 || metadata.chunks > 6 || !Number.isInteger(metadata.length) ||
        metadata.length < 1 || metadata.length > 3 * 1024 * 1024) return missing();

    const snapshots = await db.getAll(...Array.from({ length: metadata.chunks }, (_, index) => receipts.doc(id + '_' + index)));
    const chunks = snapshots.map(snapshot => snapshot.data()?.bytes);
    if (chunks.some(bytes => !Buffer.isBuffer(bytes) || !bytes.length || bytes.length > 512 * 1024)) return missing();
    const image = Buffer.concat(chunks);
    if (image.length !== metadata.length) return missing();

    return new Response(image, {
      headers: {
        ...noStore,
        'Content-Type': metadata.contentType,
        'Content-Length': String(image.length),
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (error) {
    console.error('Payment receipt read failed:', error.code || 'receipt-read-failed');
    return NextResponse.json({ error: 'Could not load the payment receipt.' }, { status: 500, headers: noStore });
  }
}
