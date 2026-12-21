// e2e/standin/catalogRows.js
// =============================================================================
// What the business sells and how it taxes it, as the server holds and sends
// them. Test infrastructure only.
//
// home.js builds these ONCE per stand-in (`who.products`, `who.taxPresets`);
// counter.js answers the product list and the tax-preset list from them,
// home.js the low-stock list, and commerce.js the sections and every change, so
// a product or preset changed on one page shows in the next list on another.
// A stand-in used alone builds its own with the same functions.
//
// A product is a BusinessProduct row (prisma/schema.prisma:3413): every column,
// no relations (services/businessProductService.js listProducts includes none),
// with `priceGhs` attached by the list (an exact 2dp string, or null when no
// cedi price is confirmed; never converted from USDC). Decimal columns
// (priceUsdc, totalRevenue, costPrice, costPriceGhs) are JSON NUMBERS (src/config/
// baseServices.js:13). `category` is the BusinessCategory enum, so food and
// drink are both FOOD_BEVERAGE. stockQty has no default since migration
// 20261207170000_retail_stock_release_and_untracked_default: a product is
// not tracked (null) until the owner counts it. outOfStockDisplay defaults to
// SHOW_SOLD_OUT (services/productStockDisplay.js).
// =============================================================================

import { daysAgo } from './kit.js';

const img = (hue) => `data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' width='160' height='160'><rect width='160' height='160' fill='hsl(${hue} 45% 82%)'/><circle cx='80' cy='80' r='46' fill='hsl(${hue} 55% 62%)'/></svg>`)}`;

/** A product row maker for one business: product(id, name, priceUsdc, extras). */
// services/productStockDisplay.js merchantStockFields: what the merchant's own product list adds.
export function merchantStockFields(stockQty, threshold) {
  const lowStockAt = Number.isInteger(threshold) && threshold > 0 ? threshold : 5;
  let stockLevel = 'UNTRACKED';
  if (stockQty !== null && stockQty !== undefined) stockLevel = stockQty <= 0 ? 'OUT' : stockQty <= lowStockAt ? 'LOW' : 'OK';
  return { stockLevel, lowStockAt };
}

export function productFactory({ bizId = 'biz-1', bizName = 'Chef Abby Kitchen' } = {}) {
  return (id, name, priceUsdc, over = {}) => ({
    id, businessProfileId: bizId, name, description: over.description ?? null, priceUsdc,
    imageUrls: over.hue === undefined ? [] : [img(over.hue)],
    category: over.category ?? 'FOOD_BEVERAGE', isActive: over.isActive ?? true,
    slug: `${bizName}-${name}`.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80),
    totalOrders: over.totalOrders ?? 0, totalRevenue: over.totalRevenue ?? 0,
    locationId: over.locationId ?? null, deliveryTerms: null, estimatedDelivery: null,
    catalogSectionId: over.section ?? null, isAvailable: over.isAvailable ?? true,
    preparationMins: over.prep ?? null, tags: over.tags ?? [],
    sku: over.sku ?? null, barcode: over.barcode ?? null, costPrice: over.costPrice ?? null,
    // The cedi cost (2026-12-08); an older row may have only the USDC costPrice.
    costPriceGhs: over.costPriceGhs ?? null,
    // Not tracked (null) unless the row is counted stock.
    stockQty: over.stockQty === undefined ? null : over.stockQty, lowStockThreshold: over.threshold ?? 5, supplierId: over.supplierId ?? null,
    ...merchantStockFields(over.stockQty === undefined ? null : over.stockQty, over.threshold ?? 5),
    outOfStockDisplay: over.outOfStockDisplay ?? 'SHOW_SOLD_OUT',
    calorieCount: over.calories ?? null, variants: over.variants ?? [], modifierGroups: over.modifierGroups ?? [],
    createdAt: daysAgo(over.age ?? 60), updatedAt: daysAgo(over.age ? over.age - 2 : 20),
  });
}

/** The business's products: the menu (p1..p11, p11 switched off) and its retail stock (r1..r8). */
export function buildProductRows({ empty = false, bizId = 'biz-1', bizName = 'Chef Abby Kitchen' } = {}) {
  if (empty) return [];
  const product = productFactory({ bizId, bizName });
  return [
    product('p1', 'Jollof rice with grilled chicken', 6.5, { hue: 18, section: 'sec-3', description: 'Smoky party jollof, grilled chicken thigh, shito and kelewele.', prep: 20, tags: ['POPULAR', 'SPICY'], calories: 780, totalOrders: 96, totalRevenue: 624, age: 90,
      variants: [{ name: 'Regular', priceDelta: 0 }, { name: 'Large', priceDelta: 2 }], modifierGroups: [{ name: 'Add-ons', maxSelection: 3, options: [{ name: 'Extra chicken', priceDelta: 2.5 }, { name: 'Fried egg', priceDelta: 0.8 }] }] }),
    product('p2', 'Waakye special', 5, { hue: 28, section: 'sec-1', description: 'Rice and beans with spaghetti, gari, egg and shito.', prep: 15, tags: ['POPULAR'], totalOrders: 71, totalRevenue: 355, age: 88 }),
    product('p3', 'Banku and tilapia', 8, { hue: 200, section: 'sec-3', description: 'Fermented corn and cassava banku, grilled tilapia, hot pepper.', prep: 30, tags: ['SPICY'], calories: 910, totalOrders: 52, totalRevenue: 416, age: 80 }),
    product('p4', 'Kelewele', 2, { hue: 40, section: 'sec-2', description: 'Spiced fried plantain.', prep: 10, tags: ['VEGAN', 'GLUTEN_FREE'], totalOrders: 64, totalRevenue: 128, age: 75 }),
    product('p5', 'Red red with plantain', 4.5, { hue: 8, section: 'sec-3', description: 'Black-eyed bean stew, fried ripe plantain, gari.', prep: 20, tags: ['VEGAN'], totalOrders: 33, totalRevenue: 148.5, age: 70 }),
    product('p6', 'Goat light soup', 7, { hue: 12, section: 'sec-3', description: 'Light pepper soup with goat meat and fufu.', prep: 35, tags: ['SPICY', 'NEW'], totalOrders: 18, totalRevenue: 126, isAvailable: false, age: 40 }),
    product('p7', 'Sobolo', 1.5, { hue: 330, section: 'sec-4', description: 'Chilled hibiscus drink with ginger and cloves.', prep: 2, tags: ['VEGAN', 'GLUTEN_FREE'], totalOrders: 88, totalRevenue: 132, age: 85 }),
    product('p8', 'Fresh pineapple juice', 2, { hue: 52, section: 'sec-4', prep: 5, tags: ['VEGAN'], totalOrders: 41, totalRevenue: 82, age: 60 }),
    product('p9', 'Bottled water', 0.8, { section: 'sec-4', prep: 1, totalOrders: 120, totalRevenue: 96, age: 85 }),
    product('p10', 'Bofrot (3 pieces)', 1.2, { hue: 36, section: 'sec-5', description: 'Golden doughnuts, dusted with sugar.', prep: 8, tags: ['NEW'], totalOrders: 27, totalRevenue: 32.4, age: 30 }),
    product('p11', 'Inactive: seasonal ofam stew tasting platter for two with all the trimmings', 14, { section: 'sec-3', isActive: false, isAvailable: false, totalOrders: 3, totalRevenue: 42, age: 120 }),
    // retail stock
    product('r1', 'Shea butter 250g', 9, { category: 'RETAIL', sku: 'SB-250', barcode: '6291003040017', costPrice: 4.2, costPriceGhs: 50.4, stockQty: 2, threshold: 5, supplierId: 'sup-1', age: 150 }),
    product('r2', 'Black soap', 3.5, { category: 'RETAIL', sku: 'BS-1', barcode: '6291003040024', costPrice: 1.4, costPriceGhs: 16.8, stockQty: 0, threshold: 5, supplierId: 'sup-1', age: 150 }),
    product('r3', 'Kente strip scarf', 24, { category: 'RETAIL', sku: 'KS-01', barcode: '6291003040031', costPrice: 11, costPriceGhs: 132, stockQty: 14, threshold: 4, supplierId: 'sup-2', age: 120 }),
    product('r4', 'Cocoa powder 500g', 7.5, { category: 'RETAIL', sku: 'CP-500', barcode: '6291003040048', costPrice: 3.6, costPriceGhs: 43.2, stockQty: 31, threshold: 10, supplierId: 'sup-3', age: 110 }),
    product('r5', 'Palm oil 1L', 4, { category: 'RETAIL', sku: 'PO-1L', costPrice: 2.1, costPriceGhs: 25.2, stockQty: 6, threshold: 8, supplierId: 'sup-3', age: 110 }),
    product('r6', 'Raffia market basket', 16, { category: 'RETAIL', sku: 'RB-02', barcode: '6291003040055', costPrice: 7, costPriceGhs: 84, stockQty: 9, threshold: 3, supplierId: 'sup-2', age: 100 }),
    product('r7', 'Krobo bead necklace', 12, { category: 'RETAIL', sku: 'BN-07', costPrice: 5.5, costPriceGhs: 66, stockQty: 22, threshold: 5, supplierId: 'sup-2', age: 100 }),
    product('r8', 'Dried hibiscus (sobolo) 250g', 3, { category: 'RETAIL', sku: 'DH-250', barcode: '6291003040062', costPrice: 1.3, stockQty: 40, threshold: 12, supplierId: 'sup-3', age: 90 }),
  ];
}

/**
 * The confirmed cedi price of each product (its current BusinessPrice row),
 * as services/businessPriceService.js pesewasToGhsString gives it. A product
 * not named here has none: its `priceGhs` is null.
 */
export const CEDI_PRICES = {
  p1: '95.00', p2: '70.00', p3: '120.00', p4: '25.50', p6: '105.00', p7: '18.00', p8: '22.00', p9: '8.00', p10: '15.00',
  // retail stock: r8 has none
  r1: '135.00', r2: '52.00', r3: '360.00', r4: '112.00', r5: '60.00', r6: '240.00', r7: '180.00',
};
// A price set through the server's routes (the row's own `priceGhs`) wins over the seeded one.
export const withCediPrice = (row) => ({ ...row, priceGhs: row.priceGhs !== undefined ? row.priceGhs : CEDI_PRICES[row.id] ?? null });

/**
 * GET /api/business/products, as services/businessProductService.js listProducts
 * answers it: `limit` defaults to 20 and is clamped to 1..50; `isActive` is
 * 'true' or 'false' (anything else is no filter); `locationId` keeps the
 * products of that branch and those of every branch (locationId null); newest
 * first by createdAt; `cursor` is the id of the last row of the page before
 * (Prisma's cursor with skip 1: an id that is not a product gives an empty page).
 * @param {Array<object>} rows @param {URLSearchParams} p
 * @returns {{ products: object[], hasMore: boolean, nextCursor: string|null }}
 */
export function listProducts(rows, p) {
  const take = Math.min(Math.max(parseInt(p.get('limit'), 10) || 20, 1), 50);
  const isActive = p.get('isActive') === 'true' ? true : p.get('isActive') === 'false' ? false : undefined;
  const locationId = p.get('locationId');
  const newestFirst = (a, c) => (a.createdAt < c.createdAt ? 1 : a.createdAt > c.createdAt ? -1 : (a.id < c.id ? 1 : -1));
  const scope = rows
    .filter((r) => (isActive === undefined || r.isActive === isActive) && (!locationId || r.locationId === null || r.locationId === locationId))
    .sort(newestFirst);
  let start = 0;
  const cursor = p.get('cursor');
  if (cursor) {
    const at = rows.find((r) => r.id === cursor);
    if (!at) return { products: [], hasMore: false, nextCursor: null };
    start = scope.filter((r) => newestFirst(r, at) <= 0).length;
  }
  const page = scope.slice(start, start + take + 1);
  const hasMore = page.length > take;
  const products = (hasMore ? page.slice(0, take) : page).map(withCediPrice);
  return { products, hasMore, nextCursor: hasMore ? products[products.length - 1].id : null };
}

/** Units set aside for app orders awaiting handover: already off stockQty, null for a product nobody counts. */
const SET_ASIDE = { r1: 3, r4: 12 };
export const reservedQtyOf = (row) => (!row || row.stockQty === null ? null : SET_ASIDE[row.id] ?? 0);

/** GET /api/business-os/retail/reserved-stock: every tracked product, with the stock figure the units belong to. */
export const reservedStock = (rows) => rows.filter((r) => r.stockQty !== null)
  .map((r) => ({ id: r.id, stockQty: r.stockQty, reservedQty: reservedQtyOf(r) }));

/**
 * GET /api/business-os/retail/low-stock (routes/businessOSRoutes.js:5165-5181):
 * active products with a stock count at or under their threshold (a threshold
 * of 0 or none counts as 5), with only the columns the route selects.
 */
export const lowStock = (rows) => rows
  .filter((r) => r.isActive && r.stockQty !== null && (r.stockQty || 0) <= (r.lowStockThreshold || 5))
  .map(({ id, name, sku, stockQty, lowStockThreshold, priceUsdc }) => ({ id, name, sku, stockQty, lowStockThreshold, priceUsdc, reservedQty: reservedQtyOf({ id, stockQty }) }));

/**
 * The business's tax presets (BusinessTaxPreset rows: `value` is a Decimal, so
 * a JSON number). `?tax=none` is a business with none.
 */
export function buildTaxPresets({ none = false, bizId = 'biz-1' } = {}) {
  if (none) return [];
  return [{ id: 'tax-1', businessProfileId: bizId, name: 'Levies', type: 'PERCENTAGE', value: 2.5, isDefault: true, createdAt: daysAgo(60), updatedAt: daysAgo(60) }];
}
