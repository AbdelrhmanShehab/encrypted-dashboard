'use client';

import { CATALOG_IMAGE_ACCEPT } from '../utils/catalogImageLimits';

export default function ColorPhotoFields({ colors, photos, setPhotos, disabled }) {
  if (!colors.length) return null;
  const update = (key, value) => setPhotos(previous => ({ ...previous, [key]: value }));

  return (
    <fieldset disabled={disabled} className="rounded-xl border border-gray-200 p-4 dark:border-gray-700">
      <legend className="px-2 font-semibold">Photos by color</legend>
      <p className="mb-3 text-sm text-gray-500 dark:text-gray-400">Upload one photo per color. Colors without a photo use the main product image.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {colors.map(color => {
          const key = color.toLowerCase();
          const photo = photos[key];
          return (
            <div key={key} className="space-y-2 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
              {typeof photo === 'string' && photo && (
                <img src={photo} alt={color + ' product photo'} className="h-20 w-20 rounded object-cover" />
              )}
              <label className="block text-sm font-medium">
                {color}
                <input type="file" accept={CATALOG_IMAGE_ACCEPT} className="mt-1 block w-full text-sm"
                  onChange={event => {
                    const file = event.target.files?.[0];
                    if (file) update(key, file);
                    event.target.value = '';
                  }} />
              </label>
              {photo && typeof photo !== 'string' && <p className="break-all text-xs text-gray-500">{photo.name}</p>}
              {photo && <button type="button" onClick={() => update(key, null)} className="text-sm text-red-700 underline dark:text-red-300">Remove color photo</button>}
            </div>
          );
        })}
      </div>
    </fieldset>
  );
}
