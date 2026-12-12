import { randomUUID } from 'node:crypto';
import { AwsClient } from 'aws4fetch';
import { NextResponse } from 'next/server';
import { verifyAuth } from '../../../utils/authMiddleware';
import { CATALOG_IMAGE_TYPES, MAX_CATALOG_IMAGE_BYTES } from '../../../utils/catalogImageLimits';

export const runtime = 'nodejs';

const prefixes = new Map([
  ['category', 'categories'],
  ['product', 'products'],
  ['mockup', 'products/mockups'],
]);

function matchesImageType(bytes, type) {
  switch (type) {
    case 'image/jpeg': return bytes.subarray(0, 3).equals(Buffer.from([255, 216, 255]));
    case 'image/png': return bytes.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]));
    case 'image/webp': return bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP';
    case 'image/gif': return ['GIF87a', 'GIF89a'].includes(bytes.toString('ascii', 0, 6));
    case 'image/avif': return bytes.toString('ascii', 4, 8) === 'ftyp' && ['avif', 'avis'].includes(bytes.toString('ascii', 8, 12));
    default: return false;
  }
}

async function readUpload(body) {
  if (!body) return Buffer.alloc(0);
  const reader = body.getReader();
  const chunks = [];
  let size = 0;
  try {
    while (true) {
      const { value, done } = await reader.read();
      if (done) return Buffer.concat(chunks, size);
      size += value.byteLength;
      if (size > MAX_CATALOG_IMAGE_BYTES) {
        await reader.cancel();
        return null;
      }
      chunks.push(value);
    }
  } finally {
    reader.releaseLock();
  }
}

function config() {
  const account = process.env.R2_ACCOUNT_ID?.trim();
  const bucket = process.env.R2_BUCKET_NAME?.trim();
  const accessKeyId = process.env.R2_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.R2_SECRET_ACCESS_KEY?.trim();
  let publicUrl;
  try { publicUrl = new URL(process.env.R2_PUBLIC_URL?.trim()); } catch { return null; }
  if (!/^[a-f0-9]{32}$/i.test(account || '') || !/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(bucket || '') ||
      !accessKeyId || !secretAccessKey || !publicUrl || publicUrl.protocol !== 'https:' || publicUrl.username || publicUrl.password ||
      publicUrl.port || publicUrl.pathname !== '/' || publicUrl.search || publicUrl.hash) return null;
  return { account, bucket, accessKeyId, secretAccessKey, origin: publicUrl.origin };
}

export async function POST(request) {
  const actor = await verifyAuth(request, ['admin', 'worker']);
  if (actor instanceof NextResponse) return actor;

  const prefix = prefixes.get(new URL(request.url).searchParams.get('kind'));
  if (!prefix) return NextResponse.json({ error: 'Invalid image category.' }, { status: 400 });

  const type = request.headers.get('Content-Type');
  if (!Object.hasOwn(CATALOG_IMAGE_TYPES, type)) {
    return NextResponse.json({ error: 'Choose a JPG, PNG, WebP, GIF or AVIF image.' }, { status: 415 });
  }
  if (Number(request.headers.get('Content-Length')) > MAX_CATALOG_IMAGE_BYTES) {
    return NextResponse.json({ error: 'Choose an image under 4 MiB.' }, { status: 413 });
  }

  const settings = config();
  if (!settings) {
    console.error('Cloudflare R2 configuration is missing or invalid.');
    return NextResponse.json({ error: 'Cloudflare image storage is not configured.' }, { status: 503 });
  }
  const bytes = await readUpload(request.body).catch(() => undefined);
  if (bytes === null) return NextResponse.json({ error: 'Choose an image under 4 MiB.' }, { status: 413 });
  if (!bytes || !matchesImageType(bytes, type)) {
    return NextResponse.json({ error: 'The file does not match the selected image format.' }, { status: 415 });
  }

  const key = prefix + '/' + randomUUID() + '.' + CATALOG_IMAGE_TYPES[type];
  const apiUrl = 'https://' + settings.account + '.r2.cloudflarestorage.com/' + settings.bucket + '/' + key;
  try {
    const client = new AwsClient({
      accessKeyId: settings.accessKeyId,
      secretAccessKey: settings.secretAccessKey,
      service: 's3',
      region: 'auto',
    });
    const upload = await client.sign(apiUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': type,
        'Content-Length': String(bytes.length),
        'Cache-Control': 'public, max-age=31536000, immutable',
      },
      body: bytes,
    });
    // Passing a Request can turn the signed body into a stream. Keep the actual PUT fixed-length.
    const stored = await fetch(upload.url, {
      method: upload.method,
      headers: upload.headers,
      body: bytes,
      redirect: 'error',
      signal: AbortSignal.timeout(20000),
    });
    if (stored.ok) {
      return NextResponse.json({ url: settings.origin + '/' + key }, { status: 201 });
    }
    console.error('Cloudflare R2 upload failed:', stored.status);
  } catch (error) {
    console.error('Cloudflare R2 upload failed:', error.name);
  }
  return NextResponse.json({ error: 'Cloudflare could not store the image. Try again.' }, { status: 502 });
}
