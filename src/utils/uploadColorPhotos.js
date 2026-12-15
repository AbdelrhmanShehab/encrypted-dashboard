import { uploadCatalogImage } from './uploadCatalogImage';

export async function uploadColorPhotos(user, colors, photos) {
  const result = [];
  for (const color of colors) {
    const photo = photos[color.toLowerCase()];
    if (photo) result.push([color, typeof photo === 'string' ? photo : await uploadCatalogImage(user, photo, 'product')]);
  }
  return Object.fromEntries(result);
}
