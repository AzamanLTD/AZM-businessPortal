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
import { stableJson } from './storefrontVersions';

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

// GET /api/storefront/:id/products keeps the default shelf to 50. Explicit
// published picks can additionally arrive under collectionProducts.
export const APP_CATALOGUE_LIMIT = 50;

export const paletteOf = (props) => (Object.hasOwn(PALETTES, props?.palette ?? '') ? PALETTES[props.palette] : null);
export const cardStyleOf = (props) => (CARD_STYLES.some((s) => s.value === props?.cardStyle) ? props.cardStyle : 'grid');

/** The recommended ids: text only, each once, at most MAX_PICKS. */
export function picksOf(props) {
  const ids = Array.isArray(props?.productIds) ? props.productIds : [];
  return [...new Set(ids.filter((id) => typeof id === 'string' && id))].slice(0, MAX_PICKS);
}

// Shared links resolve through the mobile collection reader. Keep both tile
// and product identifiers within the reader's accepted alphabet and size.
const shareId = id => typeof id === 'string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);

// A catalogue in default order is not a hand-picked collection. A duplicate
// tile ID anywhere on the page makes the target ambiguous, even across types.
function curatedTile(layout, tileId) {
  if (!Array.isArray(layout?.tiles)) return null;
  const matches = layout.tiles.filter(tile => tile?.id === tileId);
  const [tile] = matches;
  if (matches.length !== 1 || tile.widgetType !== 'product_grid' || tile.hidden === true
    || tile.visible === false || tile.enabled === false) return null;
  const ids = tile.props?.productIds;
  if (!Array.isArray(ids) || !ids.length || ids.length > MAX_PICKS || new Set(ids).size !== ids.length
    || !ids.every(shareId)) return null;
  return tile;
}

// A successful publication returns a layout row. Later reads return the
// public render with widget defaults merged into props. Check the selected
// tile against either snapshot, then verify a fresh public render on copy.
export function collectionLink(profile, layout, tileId, published) {
  const { id, bizId, category } = profile || {};
  if (!['RETAIL', 'FOOD_BEVERAGE'].includes(category) || !id || typeof bizId !== 'string'
    || !/^BIZ-[a-zA-Z0-9_-]+$/.test(bizId) || !shareId(tileId)
    || profile.storefrontDisabled || profile.isSuspended || profile.isPausedByOwner || profile.isPubliclyDiscoverable === false) return null;
  const selected = curatedTile(layout, tileId);
  if (!selected || !published || (published.status != null && published.status !== 'PUBLISHED')) return null;
  let live;
  if (published.layout) {
    const business = published.business;
    if (business?.bizId !== bizId || business.category !== category
      || (business.id != null && business.id !== id)
      || (published.businessProfileId != null && published.businessProfileId !== id)
      || business.isPausedByOwner || business.isSuspended || business.storefrontDisabled
      || business.isPubliclyDiscoverable === false) return null;
    live = curatedTile(published.layout, tileId);
  } else if (published.status === 'PUBLISHED' && published.businessProfileId === id) {
    live = curatedTile(published.layoutJson, tileId);
  }
  // Defaults may add keys that the editor never sent. A changed heading,
  // selection, order or other draft property must not advertise a stale link.
  if (!live || (selected.props.title ?? '') !== (live.props.title ?? '')
    || Object.keys(selected.props).some(key => stableJson(selected.props[key]) !== stableJson(live.props[key]))) return null;
  return 'https://azaman.tech/business/' + encodeURIComponent(bizId) + '?collection=' + encodeURIComponent(tileId) + '&v=1';
}

// Follow the reader’s first-row-wins rule when a product occurs in both
// parts of the response. Keep a mixed collection useful, but never advertise
// one made entirely of unavailable, sold-out or unrelated products.
export function hasPublicPick(props, catalogue, businessId) {
  const picks = new Set(picksOf(props));
  for (const group of [catalogue?.products, catalogue?.collectionProducts]) {
    if (!Array.isArray(group)) continue;
    for (const row of group) {
      if (!picks.delete(row?.id)) continue;
      if (row.isAvailable === true && row.isActive !== false && row.soldOut !== true
        && (row.businessProfileId == null || row.businessProfileId === businessId)) return true;
    }
  }
  return false;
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
  const picks = picksOf(props);
  if (picks.length === 0) {
    const max = Math.trunc(Number(props?.maxItems));
    return appCatalogue(products).slice(0, max >= 1 ? Math.min(max, 50) : 6);
  }
  const byId = new Map(products.filter(isOnSale).map((p) => [p.id, p]));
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
  if (!appCatalogue(products).some((p) => p.id === id)) return `Past the first ${APP_CATALOGUE_LIMIT} items. Check the published collection before sharing.`;
  return outOfStock(product) ? 'Sold out' : null;
}

export const isSoldOutForCustomers = outOfStock;

/** The confirmed cedi price, or words saying there is none: never 0, never converted. */
export function collectionPrice(product) {
  const ghs = toAmount(product?.priceGhs);
  return ghs !== null && ghs > 0 ? fmtGhs(ghs) : 'Price unavailable';
}
