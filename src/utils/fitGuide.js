export class FitGuideError extends Error {}

export const FIT_FIELDS = [
  { key: 'minHeightCm', label: 'Min height (cm)', min: 100, max: 250 },
  { key: 'maxHeightCm', label: 'Max height (cm)', min: 100, max: 250 },
  { key: 'minWeightKg', label: 'Min weight (kg)', min: 25, max: 300 },
  { key: 'maxWeightKg', label: 'Max weight (kg)', min: 25, max: 300 },
];

export function fitSizes(variants) {
  return [...new Set((Array.isArray(variants) ? variants : []).flatMap(variant =>
    typeof variant?.size === 'string' && variant.size.trim() ? [variant.size.trim()] : []
  ))];
}

export function normalizeFitGuide(value, variants) {
  if (!Array.isArray(value) || value.length > 30) {
    throw new FitGuideError('Add measurements for up to 30 sizes.');
  }
  const sizes = new Set(fitSizes(variants));
  return value.map(row => {
    const size = typeof row?.size === 'string' ? row.size.trim() : '';
    if (!sizes.delete(size)) {
      throw new FitGuideError('Add only one size advisor range for each current product size.');
    }
    const range = { size };
    for (const { key, label, min, max } of FIT_FIELDS) {
      const number = row[key];
      if (!Number.isInteger(number) || number < min || number > max) {
        throw new FitGuideError(size + ': ' + label + ' must be a whole number between ' + min + ' and ' + max + '.');
      }
      range[key] = number;
    }
    if (range.minHeightCm > range.maxHeightCm || range.minWeightKg > range.maxWeightKg) {
      throw new FitGuideError(size + ': Minimum measurements must be at or below the maximum.');
    }
    return range;
  });
}

export function fitGuideDraft(value) {
  return Object.fromEntries((Array.isArray(value) ? value : [])
    .filter(row => typeof row?.size === 'string')
    .map(row => [row.size, row]));
}

export function fitGuideFromDraft(draft, variants) {
  const rows = fitSizes(variants).flatMap(size => {
    const values = FIT_FIELDS.map(({ key }) => draft[size]?.[key]);
    if (values.every(value => value === '' || value === undefined)) return [];
    return [{ size, ...Object.fromEntries(FIT_FIELDS.map(({ key }, index) => [key, Number(values[index])])) }];
  });
  return normalizeFitGuide(rows, variants);
}
