'use client';

import { useEffect, useState } from 'react';

function ColorPhotoChoice({ color, photo, galleryImages, onChange, disabled }) {
  const [filePreview, setFilePreview] = useState('');
  useEffect(() => {
    if (!photo || typeof photo === 'string') {
      setFilePreview('');
      return;
    }
    const preview = URL.createObjectURL(photo);
    setFilePreview(preview);
    return () => URL.revokeObjectURL(preview);
  }, [photo]);

  const selected = galleryImages.find(image => image.value === photo)?.id || '';
  const preview = typeof photo === 'string' ? photo : filePreview;

  return (
    <div className="space-y-2 rounded-lg border border-gray-200 p-3 dark:border-gray-700">
      <label className="block text-sm font-medium">
        {color}
        <select value={selected} disabled={disabled} onChange={event => {
          const choice = galleryImages.find(image => image.id === event.target.value);
          onChange(choice?.value || null);
        }} className="mt-1 block w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-900">
          <option value="">Use main product photo</option>
          {galleryImages.map(image => <option key={image.id} value={image.id}>{image.label}</option>)}
        </select>
      </label>
      {preview && <img src={preview} alt={`${color} product photo`} className="h-20 w-20 rounded object-cover" />}
      {!galleryImages.length && <p className="text-xs text-gray-500">Add photos to the product gallery first.</p>}
      {photo && !selected && <p className="text-xs text-amber-600 dark:text-amber-400">This photo is no longer in the product gallery. Choose another or use the main photo.</p>}
    </div>
  );
}

export default function ColorPhotoFields({ colors, photos, setPhotos, galleryImages = [], disabled }) {
  if (!colors.length) return null;
  const update = (key, value) => setPhotos(previous => ({ ...previous, [key]: value }));

  return (
    <fieldset disabled={disabled} className="rounded-xl border border-gray-200 p-4 dark:border-gray-700">
      <legend className="px-2 font-semibold">Photos by color</legend>
      <p className="mb-3 text-sm text-gray-500 dark:text-gray-400">Choose an existing product photo for each color. Colors without a selection use the main product image.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        {colors.map(color => {
          const key = color.toLowerCase();
          const photo = photos[key];
          return (
            <ColorPhotoChoice key={key} color={color} photo={photo} galleryImages={galleryImages} onChange={value => update(key, value)} disabled={disabled} />
          );
        })}
      </div>
    </fieldset>
  );
}
