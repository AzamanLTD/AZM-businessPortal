// src/lib/storefrontCollection.js
// =============================================================================
// A product collection on the storefront (the `product_grid` section): its
// colours, its card layout and the items a business recommends.
//
// These are saved in the section's own props, so they travel with the layout
// through save, publish, history and restore:
//
//   title       the heading; blank shows none
//   palette     'clay' | 'forest'; absent or anything else: the store's theme
//   cardStyle   'grid' | 'feature' | 'compact'; absent: 'grid'
//   productIds  the recommended items, in order; empty: the catalogue's order
//
// Only ids are kept. Names, prices, photos and stock are read from the
// catalogue each time, here and in the app, so a collection never shows an old
// price. The app reads the same props with the same rules in
// lib/storefront/widgets/product_grid_widget.dart; change the two together.
// =============================================================================

import { fmtGhs, toAmount } from './cedi';

export const MAX_PICKS = 12;
export const MAX_HEADING = 42;

/** `ink` is written on `wash` (the upper tone); cards are `paper`, in `text`. */
export const PALETTES = Object.freeze({
  clay: Object.freeze({ label: 'Clay', ink: '#823c28', wash: '#f5ded0', paper: '#faf9f5', text: '#202c2a' }),
  forest: Object.freeze({ label: 'Forest', ink: '#154d46', wash: '#dceee8', paper: '#faf9f5', text: '#202c2a' }),
});

export const CARD_STYLES = Object.freeze([
  { value: 'grid', label: 'Grid' },
  { value: 'feature', label: 'Feature' },
  { value: 'compact', label: 'Compact' },
]);

// GET /api/storefront/:id/products answers 50 items unless asked for more, and
// the app does not ask for more. An item after that never reaches the app.
export const APP_CATALOGUE_LIMIT = 50;

export const paletteOf = (props) => (Object.hasOwn(PALETTES, props?.palette ?? '') ? PALETTES[props.palette] : null);
export const cardStyleOf = (props) => (CARD_STYLES.some((s) => s.value === props?.cardStyle) ? props.cardStyle : 'grid');

/** The recommended ids: text only, each once, at most MAX_PICKS. */
export function picksOf(props) {
  const ids = Array.isArray(props?.productIds) ? props.productIds : [];
  return [...new Set(ids.filter((id) => typeof id === 'string' && id))].slice(0, MAX_PICKS);
}

const outOfStock = (p) => p.stockQty !== null && p.stockQty !== undefined && Number(p.stockQty) <= 0;
export const isOnSale = (p) => p.isActive !== false && p.isAvailable !== false && !(p.outOfStockDisplay === 'HIDE' && outOfStock(p));

/** What the app is sent, in the order it is sent (routes/storefrontRoutes.js, GET /:id/products). */
export function appCatalogue(products = []) {
  const section = (p) => p.catalogSectionId ?? null;
  return products.filter(isOnSale).sort((a, b) => {
    if (section(a) !== section(b)) {
      if (section(a) === null) return 1;
      if (section(b) === null) return -1;
      return section(a) < section(b) ? -1 : 1;
    }
    return String(a.name).localeCompare(String(b.name));
  }).slice(0, APP_CATALOGUE_LIMIT);
}

/** The products a customer sees in this collection now. */
export function collectionProducts(props, products = []) {
  const shelf = appCatalogue(products);
  const picks = picksOf(props);
  if (picks.length === 0) {
    const max = Math.trunc(Number(props?.maxItems));
    return shelf.slice(0, max >= 1 ? Math.min(max, 50) : 6);
  }
  const byId = new Map(shelf.map((p) => [p.id, p]));
  return picks.map((id) => byId.get(id)).filter(Boolean);
}

/**
 * Why a recommended item needs the merchant's attention, or null when
 * customers see it as normal. `complete` is false when only part of the
 * catalogue was read: an item not in it is then unknown, not gone.
 */
export function pickNote(id, products = [], complete = true) {
  const product = products.find((p) => p.id === id);
  if (!product) return complete ? 'No longer in your catalogue' : 'Could not be checked';
  if (!isOnSale(product)) return 'Not on sale, so customers do not see it';
  if (!appCatalogue(products).some((p) => p.id === id)) return `Past the first ${APP_CATALOGUE_LIMIT} items the app loads, so customers do not see it here`;
  return outOfStock(product) ? 'Sold out' : null;
}

export const isSoldOutForCustomers = outOfStock;

/** The confirmed cedi price, or words saying there is none: never 0, never converted. */
export function collectionPrice(product) {
  const ghs = toAmount(product?.priceGhs);
  return ghs !== null && ghs > 0 ? fmtGhs(ghs) : 'Price unavailable';
}
