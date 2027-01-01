export async function uploadColorPhotos(user, colors, photos, galleryFiles = [], galleryUrls = []) {
  const result = [];
  for (const color of colors) {
    const photo = photos[color.toLowerCase()];
    if (typeof photo === 'string' && photo) {
      result.push([color, photo]);
    } else if (photo) {
      const index = galleryFiles.indexOf(photo);
      const existingUrl = index >= 0 ? galleryUrls[index] : '';
      if (!existingUrl) throw new Error(`Choose an existing product photo for ${color}.`);
      result.push([color, existingUrl]);
    }
  }
  return Object.fromEntries(result);
}
