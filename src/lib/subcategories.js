/**
 * What a product is ("Shoes", "Rice and noodles"), for customers who browse
 * across shops. The list, its order and the suggestions are the server's
 * (routes/businessOSSubcategoryRoutes.js):
 *
 *   GET  /api/business-os/subcategories
 *        { businessCategory, categories: [{ category, subcategories: [{ id, label, description, icon }] }] }
 *   GET  /api/business-os/products/subcategories/suggest?name=&sectionId=&category=
 *        { suggestion: { id, label, from } | null }
 *   GET  /api/business-os/products/unsorted?limit=&cursor=
 *        { total, products: [{ id, name, category, imageUrl, section, suggestion }], nextCursor }
 *   POST /api/business-os/products/subcategories { items: [{ productId, subcategory }] }
 *        { saved: [{ productId, subcategory }], skipped: [productId] }
 *
 * A suggestion is only that: nothing is saved until a person confirms it.
 *
 * A server from before subcategories answers 404. Then the portal says nothing
 * about them (`null` here); any other failure is a failure and is shown as one.
 */

/** The server takes at most this many in one request. */
export const SORT_MAX = 200;

const strange = (what) => new Error(`${what} came back in a shape this page does not know.`);

async function unlessMissing(ask) {
  try { return await ask(); } catch (err) {
    if (err?.statusCode === 404) return null;
    throw err;
  }
}

/** { businessCategory, byCategory: { RETAIL: [{ id, label }] } }, or null when the server has no subcategories. */
export async function readChoices(api) {
  const answer = await unlessMissing(() => api.subcategories());
  if (answer === null) return null;
  if (!Array.isArray(answer?.categories)) throw strange('The subcategories');
  return {
    businessCategory: answer.businessCategory || null,
    byCategory: Object.fromEntries(answer.categories.map((c) => [c.category, Array.isArray(c.subcategories) ? c.subcategories : []])),
  };
}

/** One page of the products with no subcategory, or null when the server has none to give. */
export async function readUnsorted(api, cursor) {
  const answer = await unlessMissing(() => api.unsorted(cursor ? { cursor } : {}));
  if (answer === null) return null;
  if (!Array.isArray(answer?.products) || !Number.isFinite(answer.total)) throw strange('The products with no subcategory');
  return answer;
}

/** What may be chosen for a product of this category ('' is the business's own). */
export const choicesFor = (choices, category) => (choices ? choices.byCategory[category || choices.businessCategory] || [] : []);

/** Options for a Select, keeping a value the list no longer has rather than dropping it. */
export function subcategoryOptions(list, value, none) {
  const options = [{ value: '', label: none }, ...list.map((s) => ({ value: s.id, label: s.label }))];
  if (value && !list.some((s) => s.id === value)) options.push({ value, label: 'One that is not listed' });
  return options;
}

/**
 * Saves the chosen ones, SORT_MAX at a time. Each request is all or nothing;
 * after one is refused the rest are not sent. Counts only what the server said.
 */
export async function saveSorted(api, items) {
  const out = { saved: 0, skipped: 0, error: null };
  for (let at = 0; at < items.length; at += SORT_MAX) {
    try {
      const answer = await api.setSubcategories(items.slice(at, at + SORT_MAX));
      if (!Array.isArray(answer?.saved)) throw strange('The answer');
      out.saved += answer.saved.length;
      out.skipped += Array.isArray(answer.skipped) ? answer.skipped.length : 0;
    } catch (err) { out.error = err; break; }
  }
  return out;
}
