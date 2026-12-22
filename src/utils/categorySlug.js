/** Keeps Arabic letters, so Arabic category names get a usable slug too. */
export function generateSlug(name) {
  return name.trim().toLowerCase().replace(/[^a-z0-9\u0600-\u06ff]+/g, '-').replace(/^-+|-+$/g, '');
}
