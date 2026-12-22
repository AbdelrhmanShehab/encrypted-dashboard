// IDs match the sections rendered by app/page.tsx in the storefront, in page order.
export const homeSections = [
  { id: 'hero', label: 'Main banner' },
  { id: 'collection', label: 'The collection (all products)' },
  { id: 'categories', label: 'Shop by category' },
  { id: 'brandSignal', label: 'The Encrypted Code' },
  { id: 'sleeveStory', label: 'How the sleeve message works' },
  { id: 'secretCards', label: 'Secret message ideas' },
  { id: 'services', label: 'Our services' },
  { id: 'newsletter', label: 'Newsletter sign-up' },
];
export function sectionVisibility(settings) {
  return Object.fromEntries(homeSections.map(({ id }) => [id, settings?.[id] !== false]));
}
