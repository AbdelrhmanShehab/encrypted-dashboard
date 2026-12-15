export class ColorImageError extends Error {}

export function productColors(variants) {
  const colors = new Map();
  for (const variant of Array.isArray(variants) ? variants : []) {
    const color = typeof variant?.color === 'string' ? variant.color.trim() : '';
    if (color && !colors.has(color.toLowerCase())) colors.set(color.toLowerCase(), color);
  }
  return [...colors.values()];
}

export function normalizeColorImages(value, variants) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ColorImageError('Color photos must map a product color to an image.');
  }
  const colors = new Map(productColors(variants).map(color => [color.toLowerCase(), color]));
  const photos = new Map();
  for (const [key, image] of Object.entries(value)) {
    const color = colors.get(key.trim().toLowerCase());
    const validPath = typeof image === 'string' && /^\/products\/[a-zA-Z0-9/_\-.]+$/.test(image) && !image.split('/').includes('..');
    const validRemote = typeof image === 'string' && /^https:\/\/[^\s]+$/i.test(image);
    if (!color || color.length > 100 || photos.has(color) || typeof image !== 'string' || image.length > 2048 || (!validPath && !validRemote)) {
      throw new ColorImageError('Each color photo must be a valid image for a current product color.');
    }
    photos.set(color, image);
  }
  return Object.fromEntries(photos);
}
