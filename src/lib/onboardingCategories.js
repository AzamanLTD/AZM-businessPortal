/**
 * The kinds of business a new business can register as: the five verticals.
 * Real Estate is not offered; businesses that already have it keep working
 * (see getBusinessType in businessTypes.js).
 */
export const ONBOARDING_CATEGORIES = [
  { value: 'FOOD_BEVERAGE', label: 'Restaurants and food' },
  { value: 'RETAIL', label: 'Shops and retail' },
  { value: 'HOSPITALITY', label: 'Hotels and stays' },
  { value: 'LOGISTICS', label: 'Transit and transport' },
  { value: 'FUEL', label: 'Fuel station' },
];

export const CATEGORY_PLACEHOLDER = { value: '', label: 'Select your business type' };

/**
 * The words to show when registering fails. A server that does not know the
 * Fuel category yet refuses it; say so plainly instead of showing a raw
 * validation error.
 */
export function registerErrorMessage(error, category) {
  const raw = String(error?.message || '').trim();
  if (category === 'FUEL') {
    const refused = error?.statusCode === 400 || error?.statusCode === 422 || /enum|category|invalid|FUEL/i.test(raw);
    if (refused) return 'Fuel stations cannot be registered just yet. Please try again soon, or contact support.';
  }
  return raw || 'Could not create your business. Please try again.';
}
