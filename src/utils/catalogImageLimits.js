export const MAX_CATALOG_IMAGE_BYTES = 4 * 1024 * 1024;
export const CATALOG_IMAGE_TYPES = Object.freeze({
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'image/gif': 'gif',
  'image/avif': 'avif',
});
export const CATALOG_IMAGE_ACCEPT = Object.keys(CATALOG_IMAGE_TYPES).join(',');
