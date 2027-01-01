'use client';

import { FIT_FIELDS, fitSizes } from '../utils/fitGuide';

export default function FitGuideFields({ variants, draft, onChange, disabled }) {
  const sizes = fitSizes(variants);
  return (
    <details className="mt-6 rounded-xl border border-gray-200 p-4 dark:border-gray-700">
      <summary className="cursor-pointer font-semibold">Size advisor</summary>
      <p className="mb-3 mt-2 text-sm text-gray-600 dark:text-gray-300">
        Add the body height and weight range you recommend for each size. Fill all four fields for any size you include. Clear every row to hide the advisor.
      </p>
      {!sizes.length && <p className="text-sm text-gray-600 dark:text-gray-300">Add product variants to set their fit ranges.</p>}
      <fieldset disabled={disabled} className="space-y-3">
        {sizes.map(size => (
          <div key={size} role="group" aria-label={size + ' fit range'} className="rounded-lg border border-gray-200 p-3 dark:border-gray-700">
            <p className="mb-2 text-sm font-bold">{size}</p>
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {FIT_FIELDS.map(({ key, label, min, max }) => (
                <label key={key} className="block text-xs font-medium">
                  {label}
                  <input type="number" min={min} max={max} step={1} value={draft[size]?.[key] ?? ''}
                    onChange={event => onChange(size, key, event.target.value)}
                    className="mt-1 w-full rounded-lg border border-gray-200 bg-white px-2 py-2 text-sm dark:border-gray-700 dark:bg-gray-900" />
                </label>
              ))}
            </div>
          </div>
        ))}
      </fieldset>
    </details>
  );
}
