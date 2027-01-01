import imageCompression from 'browser-image-compression';
import { dashboardRequest } from './dashboardRequest';
import { CATALOG_IMAGE_TYPES, MAX_CATALOG_IMAGE_BYTES } from './catalogImageLimits';

export async function uploadCatalogImage(user, file, kind) {
  if (!Object.hasOwn(CATALOG_IMAGE_TYPES, file.type)) {
    throw new Error('Choose a JPG, PNG, WebP, GIF or AVIF image.');
  }

  let image = file;
  // Preserve original product photos, animated files, and AVIF files.
  if (kind === 'category' && file.size > MAX_CATALOG_IMAGE_BYTES && ['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
    image = await imageCompression(file, { maxSizeMB: 3.5, maxWidthOrHeight: 2500 });
  }
  if (!image.size || image.size > MAX_CATALOG_IMAGE_BYTES) {
    throw new Error(kind === 'product' ? 'Choose a product photo up to 4 MiB. Product photos are uploaded at original quality.' : 'Choose an image up to 4 MiB.');
  }

  const { url } = await dashboardRequest(user, '/api/catalog-images?kind=' + encodeURIComponent(kind), {
    method: 'POST',
    headers: { 'Content-Type': image.type },
    body: image,
  });
  return url;
}
