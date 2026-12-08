/**
 * The menu and the catalogue as the server holds them: what the Products page
 * knows, with no screen in it.
 *
 *   - Who may read and who may change what (the server's exact keys; the
 *     server is the authority, these only decide what the page asks and shows).
 *   - The shapes the server answers in: sections come as { sections }, stock
 *     as { items }, recipes as { products: [{ id, ingredients }] }, sold-out
 *     items as { items } of product rows. A shape this page does not know is a
 *     failure, never an empty list.
 *   - The product form, and the body the server takes for it.
 *   - Reordering sections and the bulk price change, as plain arithmetic.
 *
 * Money: `priceUsdc` is USDC; `priceGhs` is the server's exact cedi string
 * (null when it has no confirmed cedi price). They are shown side by side and
 * never converted into one another.
 */
import { toNumber } from './commerceMoney';

// ── Rights (services/businessActor, routes/businessOSRoutes.js) ─────────────
/** Reading products and sections: businessProductController PRODUCT_READ, catalogSectionController SECTION_READ. */
export const MENU_READ = ['restaurant.menu.view', 'restaurant.menu.manage', 'retail.view', 'retail.manage'];
/** Creating, changing and deactivating products and sections. */
export const MENU_WORK = ['restaurant.menu.manage', 'retail.manage'];
/** GET /restaurant/86ed-items: this key and no other. */
export const SOLD_OUT_READ = 'restaurant.menu.view';
/** POST /restaurant/toggle-86: this key and no other. */
export const SOLD_OUT_WORK = 'restaurant.menu.manage';
/** GET /restaurant/inventory and /restaurant/recipes. */
export const STOCK_READ = 'restaurant.inventory.view';
/** Linking and unlinking a recipe's ingredients. */
export const STOCK_WORK = 'restaurant.inventory.manage';
/** GET /api/business/locations. */
export const LOCATION_READ = ['locations.manage', 'restaurant.tables.manage', 'reservations.view', 'reservations.manage'];

/** Every cache key this page owns starts here, so it never meets another page's data under a shared name. */
export const QUERY = 'products-page';

// ── What the server accepts ─────────────────────────────────────────────────
/** BusinessCategory as businessProductService accepts it (the enum also has HOSPITALITY, which the service refuses). */
export const CATEGORIES = [
  { value: 'FOOD_BEVERAGE', label: 'Food & Beverage' },
  { value: 'RETAIL', label: 'Retail' },
  { value: 'FREELANCE_SERVICES', label: 'Freelance Services' },
  { value: 'TECHNOLOGY', label: 'Technology' },
  { value: 'REAL_ESTATE', label: 'Real Estate' },
  { value: 'EDUCATION', label: 'Education' },
  { value: 'HEALTH_WELLNESS', label: 'Health & Wellness' },
  { value: 'ENTERTAINMENT', label: 'Entertainment' },
  { value: 'LOGISTICS', label: 'Logistics' },
  { value: 'FINANCIAL_SERVICES', label: 'Financial Services' },
  { value: 'OTHER', label: 'Other' },
];

/** The tags the menu knows by name; a product may carry others (the column is a free list). */
export const TAGS = [
  { value: 'SPICY', label: 'Spicy' },
  { value: 'VEGAN', label: 'Vegan' },
  { value: 'GLUTEN_FREE', label: 'Gluten-free' },
  { value: 'POPULAR', label: 'Popular' },
  { value: 'NEW', label: 'New' },
];

export const MAX_IMAGES = 5;
export const PAGE_SIZE = 50;   // the server's cap per page
export const MAX_PAGES = 12;   // 600 products: a bound, said out loud when it is reached

/** "FOOD_BEVERAGE" as words. */
export const titled = (value) => String(value || '').toLowerCase().replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
export const categoryLabel = (value) => (value ? (CATEGORIES.find((c) => c.value === value)?.label || titled(value)) : '');
export const tagLabel = (value) => TAGS.find((t) => t.value === value)?.label || titled(value);

/** A list the server may have sent as a list or as JSON text; anything else is none. */
export function asList(value) {
  if (Array.isArray(value)) return value;
  if (typeof value === 'string' && value.trim().startsWith('[')) {
    try { const parsed = JSON.parse(value); return Array.isArray(parsed) ? parsed : []; } catch { return []; }
  }
  return [];
}

/** "18", "0.25", "1,250.5": a quantity, without padding zeros. */
export function fmtQuantity(value) {
  const n = toNumber(value);
  return n === null ? '—' : n.toLocaleString('en-US', { maximumFractionDigits: 4 });
}

// ── Reading the server's answers ────────────────────────────────────────────
const listOf = (answer, key, what) => {
  if (!answer || !Array.isArray(answer[key])) throw new Error(`The ${what} came back in a shape this page does not know.`);
  return answer[key];
};

/** GET /api/business/catalog/sections answers { success, sections: [{ ...section, products }] }. */
export const readSections = (answer) => listOf(answer, 'sections', 'menu sections');
/** GET /restaurant/86ed-items answers { success, items } of product rows. */
export const readSoldOut = (answer) => listOf(answer, 'items', 'sold-out list');
/** GET /restaurant/inventory answers { success, items } (currentStock, minimumStock, costPerUnit in cedis, unit). */
export const readInventory = (answer) => listOf(answer, 'items', 'stock list');
/** GET /restaurant/recipes answers { success, products: [{ id, ingredients }] }: a map from product id to its ingredients. */
export function readRecipes(answer) {
  const map = {};
  for (const row of listOf(answer, 'products', 'recipes')) map[row.id] = Array.isArray(row.ingredients) ? row.ingredients : [];
  return map;
}

/**
 * Every product, page after page (the server gives 50 at a time, newest first),
 * up to a bound. `complete` is false when the bound was reached with more still
 * on the server, and the page says so.
 */
export async function walkProducts(list, params = {}, { pages = MAX_PAGES } = {}) {
  const products = [];
  let cursor;
  for (let page = 0; page < pages; page += 1) {
    const answer = await list({ limit: String(PAGE_SIZE), ...params, ...(cursor ? { cursor } : {}) });
    if (!answer || !Array.isArray(answer.products)) throw new Error('The product list came back in a shape this page does not know.');
    products.push(...answer.products);
    if (!answer.hasMore || !answer.nextCursor) return { products, complete: true };
    cursor = answer.nextCursor;
  }
  return { products, complete: false };
}

// ── Sections ────────────────────────────────────────────────────────────────
export const sortedSections = (sections) => [...(sections || [])]
  .sort((a, b) => (a.displayOrder || 0) - (b.displayOrder || 0) || String(a.name).localeCompare(String(b.name)));

/**
 * The whole section order after moving one shown section up or down past its
 * shown neighbour (the list may be one branch's): the two swap places in the
 * full order, everything else stays. Null when it cannot move.
 */
export function arrangedOrder(all, shown, id, direction) {
  const full = sortedSections(all).map((s) => s.id);
  const visible = sortedSections(shown).map((s) => s.id);
  const at = visible.indexOf(id);
  const to = direction === 'up' ? at - 1 : at + 1;
  if (at < 0 || to < 0 || to >= visible.length) return null;
  const a = full.indexOf(visible[at]);
  const b = full.indexOf(visible[to]);
  [full[a], full[b]] = [full[b], full[a]];
  return full;
}

/** The whole section order after dragging one section onto another's place. Null when nothing moves. */
export function draggedOrder(all, fromId, toId) {
  const full = sortedSections(all).map((s) => s.id);
  const from = full.indexOf(fromId);
  const to = full.indexOf(toId);
  if (from < 0 || to < 0 || from === to) return null;
  full.splice(from, 1);
  full.splice(to, 0, fromId);
  return full;
}

/** The server ignores ?locationId on sections, so the branch filter is made here: a section for every branch, or for this one. */
export const sectionsInBranch = (sections, locationId) => (locationId
  ? sections.filter((s) => !s.locationId || s.locationId === locationId)
  : sections);

/**
 * Moving a section one place. The changes to make, as { id, to } (a new
 * displayOrder): when every section has its own order, the two swap values;
 * when any share an order (new sections default to 0) the whole list is
 * numbered by position, so the result is the order the person sees.
 */
export function reorderSections(sections, id, direction) {
  const list = sortedSections(sections);
  const at = list.findIndex((s) => s.id === id);
  const to = direction === 'up' ? at - 1 : at + 1;
  if (at < 0 || to < 0 || to >= list.length) return [];
  const orders = list.map((s) => s.displayOrder || 0);
  if (new Set(orders).size === orders.length) {
    return [{ id: list[at].id, to: orders[to] }, { id: list[to].id, to: orders[at] }];
  }
  const next = [...list];
  [next[at], next[to]] = [next[to], next[at]];
  return next.map((s, i) => ({ id: s.id, to: i + 1 })).filter((change, i) => change.to !== (next[i].displayOrder || 0));
}

// ── Sold out ────────────────────────────────────────────────────────────────
/** The ids the server lists as sold out (86'd). */
export const soldOutSet = (items) => new Set((items || []).map((p) => p.id));
/** A product is sold out when its own row says it is not available, or the sold-out list names it. */
export const isSoldOut = (product, ids) => product.isAvailable === false || Boolean(ids && ids.has(product.id));
/** 'inactive' (taken off the menu), 'soldout', or 'onsale'. */
export const statusOf = (product, ids) => (product.isActive === false ? 'inactive' : isSoldOut(product, ids) ? 'soldout' : 'onsale');

export const NO_SECTION = '__none__';
export function filterProducts(products, { sectionId = '', status = 'all', search = '', ids } = {}) {
  const q = search.trim().toLowerCase();
  return products.filter((p) => {
    if (sectionId === NO_SECTION && p.catalogSectionId) return false;
    if (sectionId && sectionId !== NO_SECTION && p.catalogSectionId !== sectionId) return false;
    if (status !== 'all' && statusOf(p, ids) !== status) return false;
    return !q || String(p.name || '').toLowerCase().includes(q) || String(p.description || '').toLowerCase().includes(q);
  });
}

// ── Bulk price change (USDC only) ───────────────────────────────────────────
/**
 * What a percentage change does to the USDC prices of one section's items:
 * [{ product, from, to }], to the cent, half up, never below one cent. Cedi
 * prices are separate rows on the server and are not touched.
 */
export function bulkPlan(products, sectionId, percent) {
  const delta = Number(percent);
  if (!sectionId) return { error: 'Choose the section to change.' };
  if (percent === '' || !Number.isFinite(delta) || delta === 0) return { error: 'Give the percentage to change by, for example 5 or -10.' };
  if (delta <= -100) return { error: 'A price cannot fall by 100% or more.' };
  const rows = products
    .filter((p) => p.catalogSectionId === sectionId)
    .map((product) => {
      const from = toNumber(product.priceUsdc);
      // price × (100 + percent) is the new price in cents; the epsilon keeps 682.5 from being read as 682.4999…
      const to = from === null ? null : Math.max(0.01, Math.round(from * (100 + delta) + 1e-9) / 100);
      return { product, from, to };
    })
    .filter((r) => r.to !== null && r.to !== r.from);
  return { rows, delta };
}

// ── The product form ────────────────────────────────────────────────────────
export const BLANK_FORM = {
  name: '', description: '', priceUsdc: '', category: 'FOOD_BEVERAGE', catalogSectionId: '', locationId: '',
  preparationMins: '', calorieCount: '', tags: [], deliveryTerms: '', estimatedDelivery: '',
  imageUrls: [], variants: [], modifierGroups: [], isActive: true,
};

const text = (value) => (value == null ? '' : String(value));

/** The form for a product (or a blank one); a number reads back without the server's padding zeros. */
export function formFrom(product, { locationId = '' } = {}) {
  if (!product) return { ...BLANK_FORM, locationId };
  const price = toNumber(product.priceUsdc);
  return {
    name: text(product.name), description: text(product.description), priceUsdc: price === null ? '' : String(price),
    category: text(product.category), catalogSectionId: text(product.catalogSectionId), locationId: text(product.locationId),
    preparationMins: text(product.preparationMins), calorieCount: text(product.calorieCount),
    tags: asList(product.tags).map(String), deliveryTerms: text(product.deliveryTerms), estimatedDelivery: text(product.estimatedDelivery),
    imageUrls: asList(product.imageUrls).filter((u) => typeof u === 'string'),
    variants: asList(product.variants).map((v) => ({ name: text(v?.name ?? v?.label), priceDelta: text(v?.priceDelta ?? 0) })),
    modifierGroups: asList(product.modifierGroups).map((g) => ({
      name: text(g?.name), maxSelection: text(g?.maxSelection ?? g?.max ?? 1),
      options: asList(g?.options).map((o) => ({ name: text(o?.name), priceDelta: text(o?.priceDelta ?? o?.price ?? 0) })),
    })),
    isActive: product.isActive !== false,
  };
}

const wholeNumber = (value, label) => {
  const raw = String(value ?? '').trim();
  if (raw === '') return { value: null };
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 0 || n > 100000) return { error: `${label} must be a whole number from 0 to 100,000.` };
  return { value: n };
};

/**
 * The body the server takes for this form, or { error } in the words the person
 * needs. Rows left blank are dropped; a half-filled row is an error, not a guess.
 * `sectionsKnown` / `locationsKnown` say whether the lists those two fields
 * choose from were loaded: when they were not, the field is left out of the
 * body, so a change of nothing is not sent as "no section" or "all branches".
 */
export function productBody(form, { product = null, sectionsKnown = true, locationsKnown = true } = {}) {
  const name = form.name.trim();
  if (name.length < 2 || name.length > 200) return { error: 'Give the item a name of 2 to 200 characters.' };
  const price = toNumber(form.priceUsdc);
  if (price === null || price <= 0) return { error: 'The price in USDC must be more than 0.' };
  if (form.description.length > 1000) return { error: 'The description can be 1,000 characters at most.' };
  if (form.deliveryTerms.length > 1000) return { error: 'Delivery terms can be 1,000 characters at most.' };
  if (form.estimatedDelivery.length > 120) return { error: 'The estimated delivery can be 120 characters at most.' };
  const prep = wholeNumber(form.preparationMins, 'Preparation time');
  if (prep.error) return { error: prep.error };
  const calories = wholeNumber(form.calorieCount, 'Calories');
  if (calories.error) return { error: calories.error };

  const variants = [];
  for (const [i, row] of form.variants.entries()) {
    const label = String(row.name || '').trim();
    const delta = toNumber(row.priceDelta) ?? 0;
    if (!label) {
      if (delta !== 0) return { error: `Name size or type ${i + 1}, or remove it.` };
      continue;
    }
    if (label.length > 100) return { error: `Size or type ${i + 1} has a name over 100 characters.` };
    variants.push({ name: label, priceDelta: delta });
  }
  if (variants.length > 30) return { error: 'An item can have 30 sizes or types at most.' };

  const modifierGroups = [];
  for (const [i, group] of form.modifierGroups.entries()) {
    const label = String(group.name || '').trim();
    const options = [];
    for (const [k, option] of (group.options || []).entries()) {
      const optionName = String(option.name || '').trim();
      const delta = toNumber(option.priceDelta) ?? 0;
      if (!optionName) {
        if (delta !== 0) return { error: `Name choice ${k + 1} of group ${i + 1}, or remove it.` };
        continue;
      }
      if (optionName.length > 100) return { error: `A choice in group ${i + 1} has a name over 100 characters.` };
      options.push({ name: optionName, priceDelta: delta });
    }
    if (!label) {
      if (options.length) return { error: `Name add-on group ${i + 1}, or remove it.` };
      continue;
    }
    if (label.length > 100) return { error: `Add-on group ${i + 1} has a name over 100 characters.` };
    const max = Number(String(group.maxSelection ?? '1').trim() || '1');
    if (!Number.isInteger(max) || max < 1 || max > 20) return { error: `"${label}" can allow 1 to 20 choices.` };
    if (options.length > 30) return { error: `"${label}" can have 30 choices at most.` };
    modifierGroups.push({ name: label, maxSelection: max, options });
  }
  if (modifierGroups.length > 20) return { error: 'An item can have 20 add-on groups at most.' };

  const editing = Boolean(product);
  const body = {
    name, priceUsdc: price, description: form.description.trim(),
    imageUrls: form.imageUrls, tags: form.tags,
    preparationMins: prep.value, calorieCount: calories.value,
    variants, modifierGroups,
    deliveryTerms: form.deliveryTerms.trim(), estimatedDelivery: form.estimatedDelivery.trim(),
  };
  if (sectionsKnown) body.catalogSectionId = form.catalogSectionId || null;
  if (locationsKnown) body.locationId = form.locationId || null;
  if (editing) {
    // The enum also has HOSPITALITY, which the server will not take back: send a category only when it changed.
    if (form.category !== text(product.category)) body.category = form.category || null;
    body.isActive = form.isActive;
  } else if (form.category) {
    body.category = form.category;
  }
  return { body };
}

/** A copy of a product for POST /api/business/products: only the fields the server reads, nothing it computed. */
export function duplicateBody(product) {
  const body = {
    name: `${product.name} (Copy)`.slice(0, 200), priceUsdc: toNumber(product.priceUsdc),
    description: product.description || undefined, imageUrls: asList(product.imageUrls),
    tags: asList(product.tags), variants: asList(product.variants), modifierGroups: asList(product.modifierGroups),
    catalogSectionId: product.catalogSectionId || undefined, locationId: product.locationId || undefined,
    preparationMins: product.preparationMins ?? undefined, calorieCount: product.calorieCount ?? undefined,
    deliveryTerms: product.deliveryTerms || undefined, estimatedDelivery: product.estimatedDelivery || undefined,
  };
  if (CATEGORIES.some((c) => c.value === product.category)) body.category = product.category;
  return body;
}

// ── Recipe ingredients ──────────────────────────────────────────────────────
/** Ingredient rows from the server's links (quantities as text, for the inputs). */
export const rowsFrom = (ingredients) => (ingredients || []).map((ing, i) => ({
  key: `have-${ing.inventoryItemId || i}`, inventoryItemId: ing.inventoryItemId, quantityRequired: text(ing.quantityRequired),
}));

/** The server takes a positive quantity with at most 8 decimal places. */
export const validQuantity = (value) => {
  const n = toNumber(value);
  return n !== null && n > 0 && Math.abs(n * 1e8 - Math.round(n * 1e8)) <= 1e-6;
};

/** What is wrong with the ingredient rows, or null. A row with neither item nor quantity is a blank row and is ignored. */
export function ingredientProblem(rows) {
  const seen = new Set();
  for (const row of rows) {
    const blankQuantity = String(row.quantityRequired ?? '').trim() === '';
    if (!row.inventoryItemId && blankQuantity) continue;
    if (!row.inventoryItemId) return 'Choose the stock item for each ingredient, or remove the row.';
    if (blankQuantity || !validQuantity(row.quantityRequired)) return 'Each ingredient needs a quantity above 0, with at most 8 decimal places.';
    if (seen.has(row.inventoryItemId)) return 'The same stock item is linked twice. Combine the quantities into one row.';
    seen.add(row.inventoryItemId);
  }
  return null;
}

/** What to send to turn the recipe the server holds into the rows: links to write (new or changed) and items to unlink. */
export function recipeChanges(existing, rows) {
  const want = new Map(rows.filter((r) => r.inventoryItemId && validQuantity(r.quantityRequired)).map((r) => [r.inventoryItemId, Number(r.quantityRequired)]));
  const have = new Map((existing || []).map((e) => [e.inventoryItemId, toNumber(e.quantityRequired)]));
  return {
    link: [...want].filter(([id, qty]) => have.get(id) !== qty).map(([inventoryItemId, quantityRequired]) => ({ inventoryItemId, quantityRequired })),
    unlink: [...have.keys()].filter((id) => !want.has(id)),
  };
}

/** The cost of one serving in cedis, from the stock list's costPerUnit; null when any chosen item has no cost. */
export function servingCostGhs(rows, items) {
  let total = 0;
  let any = false;
  for (const row of rows) {
    if (!row.inventoryItemId || !validQuantity(row.quantityRequired)) continue;
    const cost = toNumber(items.find((i) => i.id === row.inventoryItemId)?.costPerUnit);
    if (cost === null) return null;
    total += Number(row.quantityRequired) * cost;
    any = true;
  }
  return any ? Math.round(total * 100) / 100 : null;
}
