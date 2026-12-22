// Copied to the dashboard (src/utils/storeOffers.js) so both apps read settings/offers the same way.
const percent = value => Number.isInteger(value) && value >= 1 && value <= 100;
const instagram = value => typeof value === 'string' && /^https:\/\/(www\.)?(instagram\.com|ig\.me)\/[^\s"'<>]+$/i.test(value) && value.length <= 200;

/** Offers with safe defaults for anything missing or invalid.
 * @param {any} data */
export function normalizeOffers(data) {
  const { freeShipping, reviewReward, saleBanner } = data || {};
  const min = Number(freeShipping?.min);
  const validMin = Number.isFinite(min) && min > 0 && min <= 1000000;
  return {
    freeShipping: { enabled: freeShipping?.enabled === true && validMin, min: validMin ? min : 0 },
    reviewReward: {
      enabled: reviewReward?.enabled !== false,
      percent: percent(reviewReward?.percent) ? reviewReward.percent : 10,
      instagramUrl: instagram(reviewReward?.instagramUrl) ? reviewReward.instagramUrl : '',
    },
    saleBanner: { enabled: saleBanner?.enabled !== false, percent: percent(saleBanner?.percent) ? saleBanner.percent : 45 },
  };
}

/** Message for the dashboard form, or '' when the offers can be saved.
 * @param {any} data */
export function offersError(data) {
  const { freeShipping, reviewReward, saleBanner } = data || {};
  if ([freeShipping, reviewReward, saleBanner].some(offer => typeof offer?.enabled !== 'boolean')) return 'Invalid offers.';
  if (freeShipping.enabled && !(typeof freeShipping.min === 'number' && freeShipping.min > 0 && freeShipping.min <= 1000000)) return 'Enter the order amount for free shipping.';
  if (!percent(reviewReward.percent)) return 'Enter a review discount from 1 to 100.';
  if (reviewReward.instagramUrl && !instagram(reviewReward.instagramUrl)) return 'Enter a link that starts with https://www.instagram.com/';
  if (!percent(saleBanner.percent)) return 'Enter a homepage discount from 1 to 100.';
  return '';
}

/** Highest real discount among products on sale that a customer can buy now, in percent.
 * @param {Array<any>} products */
export function highestDiscount(products) {
  return products.reduce((highest, product) => {
    const { price, originalPrice, variants } = product;
    if (product.isArchived || product.isActive === false || (product.status && product.status !== 'active')) return highest;
    if (typeof price !== 'number' || typeof originalPrice !== 'number' || originalPrice <= price || price < 0) return highest;
    if (!Array.isArray(variants) || !variants.some(variant => variant?.stock > 0)) return highest;
    return Math.max(highest, Math.round((1 - price / originalPrice) * 100));
  }, 0);
}

/** @param {{enabled: boolean, min: number}} freeShipping @param {number} amount Products total after discounts. */
export function hasFreeShipping(freeShipping, amount) { return freeShipping.enabled && amount >= freeShipping.min; }
